// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Goal Seek — Excel's Data ▸ What-If Analysis ▸ Goal Seek, with no DOM.
//
// THE QUESTION. "Set cell B1 to 49 by changing cell A1": find the number that,
// typed into A1, makes the formula in B1 compute 49.
//
// WHAT EXCEL DOES, and so what this does:
//
//   · THE SET CELL MUST HOLD A FORMULA ("Cell must contain a formula.") and
//     the changing cell must hold a VALUE, not a formula ("Cell must contain a
//     value."). An empty changing cell is allowed and starts from 0.
//   · IT STARTS FROM WHAT IS IN THE CELL. A quadratic has two roots and the
//     one found is the one nearer the start — x² = 49 from 1 is 7, from -1 is
//     -7 — exactly as in Excel.
//   · ITS DEFAULTS ARE EXCEL'S ITERATION SETTINGS: at most 100 iterations, and
//     done when the formula is within 0.001 of the target ("Maximum Change").
//   · IT SAYS WHETHER IT FOUND ONE. "Goal Seeking with Cell B1 found a
//     solution." or "…may not have found a solution.", with the target value
//     and the value the formula now computes. OK keeps it, Cancel restores.
//
// HOW IT SOLVES. Secant steps from the starting value (Newton with a numeric
// slope), which is what converges in two or three evaluations on the loan and
// rate questions people actually ask. The moment two evaluations straddle the
// target, the root is BRACKETED and every later step stays inside the bracket,
// falling back to bisection whenever the secant step leaves it or stops making
// progress — so a bracketed root is always found. A flat stretch widens the
// step; an error (a #DIV/0!, a #NUM! from SQRT of a negative) walks back
// toward the last good point.
//
// NOTHING IS WRITTEN WHILE IT SEARCHES. Each candidate is evaluated against a
// SCRATCH copy of the document in which only the changing cell differs, through
// the same workbook recalculation the grid paints with (cellformula.ts's
// `workbookSources` + `recalcWorkbook`). No patch is committed per iteration —
// a collaborator sees nothing, the undo stack sees nothing — and the one write
// is the caller's, made only when the reader presses OK, as one patch. And
// only the formulas the set cell reads are recomputed per candidate — see
// `goalEvaluator` — so a search costs about two full recalculations, not a
// hundred.

import { mapRefs, parseRef, formatRef, type RangeRef } from './a1.ts'
import {
  cellKey, expandNames, formulaBody, recalcWorkbook, workbookSources,
  type CellSource, type SheetSource,
} from './cellformula.ts'
import { viewerDecimal } from './format.ts'
import { readEntryNumber } from './import.ts'
import { isErr, type Cell, type Fix, type Vec } from './formula.ts'
import { computedColumns } from './links.ts'
import { placedHit, placedList } from './placedgrid.ts'
import type { CanvasCell, CanvasSheet, DashDoc, TableSheet } from './model.ts'
import { t } from './i18n.ts'

/** Excel's defaults: File ▸ Options ▸ Formulas ▸ Maximum Iterations / Change. */
export const GOAL_MAX_ITER = 100
export const GOAL_TOLERANCE = 0.001

export interface SolveOptions {
  maxIter?: number
  tol?: number
}

export interface SolveResult {
  /** |f(x) - target| <= tol */
  found: boolean
  /** the best input seen: the solution when `found`, the closest try otherwise */
  x: number
  /** what the formula computes at `x` (NaN when it errors there) */
  value: number
  /** how many times the formula was evaluated, the start included */
  iterations: number
}

/**
 * Find x near `x0` with f(x) within `tol` of `target`.
 *
 * `f` returns NaN for anything that is not a number (an error, text, a blank
 * the formula turns into text). Pure: no document, no DOM — the rig drives it
 * with plain functions as well as through a workbook.
 */
export function solve(
  f: (x: number) => number,
  target: number,
  x0: number,
  opts: SolveOptions = {},
): SolveResult {
  const maxIter = Math.max(1, opts.maxIter ?? GOAL_MAX_ITER)
  const tol = opts.tol ?? GOAL_TOLERANCE
  let iterations = 0
  const g = (x: number): number => {
    iterations++
    const v = f(x)
    return Number.isFinite(v) ? v - target : NaN
  }
  if (!Number.isFinite(x0)) x0 = 0

  let best = { x: x0, y: g(x0) }
  const done = (): SolveResult => ({
    found: Number.isFinite(best.y) && Math.abs(best.y) <= tol,
    x: best.x,
    value: Number.isFinite(best.y) ? best.y + target : NaN,
    iterations,
  })
  if (Number.isFinite(best.y) && Math.abs(best.y) <= tol) return done()

  const consider = (x: number, y: number) => {
    if (!Number.isFinite(y)) return
    if (!Number.isFinite(best.y) || Math.abs(y) < Math.abs(best.y)) best = { x, y }
  }

  // The two most recent good points the secant runs through.
  let p0 = best                            // may be NaN at the start; see below
  // The first step: 1% of the start, or 0.01 from zero — Excel's own first
  // perturbation is of that order, and it keeps a cell of millions from
  // being probed a hundredth of a unit away.
  let step = x0 === 0 ? 0.01 : Math.abs(x0) * 0.01
  let p1 = { x: x0 + step, y: g(x0 + step) }
  consider(p1.x, p1.y)
  // An error at the start (or at the first probe): walk the other way and
  // smaller until something computes.
  while ((!Number.isFinite(p0.y) || !Number.isFinite(p1.y)) && iterations < maxIter) {
    if (!Number.isFinite(p0.y) && Number.isFinite(p1.y)) {
      // keep p1, find a second good point beside it
      step = -step
      p0 = { x: p1.x + step, y: g(p1.x + step) }
      consider(p0.x, p0.y)
      if (!Number.isFinite(p0.y)) step /= 2
      continue
    }
    if (!Number.isFinite(p1.y)) {
      // alternate sides and WIDEN: SQRT(A1) from -5 finds 0 and beyond
      step = -step * 2
      p1 = { x: x0 + step, y: g(x0 + step) }
      consider(p1.x, p1.y)
      continue
    }
  }
  if (best.y !== best.y || Math.abs(best.y) <= tol) return done()

  type P = { x: number; y: number }
  /** a sign change between two good points: the root is in [lo, hi] */
  const br: { lo: P | null; hi: P | null } = { lo: null, hi: null }
  const bracket = (a: P, b: P) => {
    if (!Number.isFinite(a.y) || !Number.isFinite(b.y)) return
    if ((a.y < 0) === (b.y < 0)) return
    const [n, q] = a.y < 0 ? [a, b] : [b, a]
    // the TIGHTEST bracket seen so far
    if (!br.lo || !br.hi || Math.abs(q.x - n.x) < Math.abs(br.hi.x - br.lo.x)) { br.lo = n; br.hi = q }
  }
  bracket(p0, p1)

  let prevSize = Infinity
  while (iterations < maxIter && Math.abs(best.y) > tol) {
    let x: number
    const sec = p1.y !== p0.y && p1.x !== p0.x
      ? p1.x - p1.y * (p1.x - p0.x) / (p1.y - p0.y)
      : NaN
    if (br.lo && br.hi) {
      // BRACKETED: the secant step when it lands inside the bracket and the
      // bracket is still shrinking quickly, bisection otherwise — so the
      // bracket at least halves every second step and a bracketed root is
      // always found.
      const size = Math.abs(br.hi.x - br.lo.x)
      const stalled = size > prevSize * 0.75
      prevSize = size
      const a = Math.min(br.lo.x, br.hi.x)
      const b = Math.max(br.lo.x, br.hi.x)
      const mid = (br.lo.x + br.hi.x) / 2
      x = Number.isFinite(sec) && sec > a && sec < b && !stalled ? sec : mid
      if (x === a || x === b) break          // as small as a double gets
    } else if (Number.isFinite(sec)) {
      x = sec
      // Never leap further than 100× the last move: a near-flat secant on a
      // curve would otherwise throw the next try to 1e15 and spend the rest
      // of the budget walking back.
      const cap = 100 * Math.max(Math.abs(p1.x - p0.x), Math.abs(p1.x) * 1e-9, 1e-12)
      if (Math.abs(x - p1.x) > cap) x = p1.x + Math.sign(x - p1.x) * cap
    } else {
      // FLAT: the formula did not move. Widen the probe, alternating sides,
      // so a formula that does depend on the cell somewhere is found — and one
      // that does not runs out its iterations and says so.
      const move = Math.max(Math.abs(p1.x - p0.x), 0.01) * 2
      x = p1.x + (iterations % 2 ? move : -move)
    }
    let y = g(x)
    // An error at the candidate: back off toward the last good point.
    for (let back = 0; !Number.isFinite(y) && iterations < maxIter && back < 30; back++) {
      x = (x + p1.x) / 2
      y = g(x)
    }
    if (!Number.isFinite(y)) break
    consider(x, y)
    const next = { x, y }
    bracket(p1, next)
    if (br.lo) bracket(br.lo, next)
    if (br.hi) bracket(br.hi, next)
    p0 = p1
    p1 = next
  }
  // POLISH. Within tolerance is Excel's stop, but a secant step or two more
  // costs nothing and turns 6.99997 into 7.0000000001 — the answer a reader
  // expects to see in the cell. Kept only while it keeps getting closer.
  for (let k = 0; k < 4 && iterations < maxIter && Math.abs(best.y) > 0; k++) {
    if (p1.y === p0.y || p1.x === p0.x) break
    const x = p1.x - p1.y * (p1.x - p0.x) / (p1.y - p0.y)
    if (!Number.isFinite(x) || x === p1.x) break
    const y = g(x)
    if (!Number.isFinite(y) || Math.abs(y) >= Math.abs(best.y)) break
    consider(x, y)
    p0 = p1
    p1 = { x, y }
  }
  return done()
}

// --- through a document -------------------------------------------------------

/** Why the dialog refuses, in Excel's words where Excel has them. */
export type GoalProblem =
  | 'set-ref' | 'change-ref' | 'set-formula' | 'change-value' | 'change-number' | 'change-table' | 'to-value'

export function goalProblemText(p: GoalProblem): string {
  switch (p) {
    case 'set-ref': return t('Set cell must be a single cell reference, such as B1.')
    case 'change-ref': return t('By changing cell must be a single cell reference, such as A1.')
    case 'set-formula': return t('Cell must contain a formula.')
    case 'change-value': return t('Cell must contain a value.')
    case 'change-number': return t('The changing cell holds text. Goal Seek needs a number or an empty cell.')
    case 'change-table': return t('The changing cell is in a table. Goal Seek changes a cell of the spreadsheet itself.')
    case 'to-value': return t('To value must be a number.')
  }
}

export interface GoalRequest {
  /** the spreadsheet the two cells are on */
  sheetId: string
  /** "B1", "$B$1" — on that sheet */
  setCell: string
  /** the target, as typed */
  toValue: string | number
  /** "A1", "$A$1" — on that sheet */
  changingCell: string
}

export interface GoalOutcome extends SolveResult {
  /** the canonical A1 of each cell */
  setCell: string
  changingCell: string
  target: number
  /** the changing cell's stored number before the search (0 when it was empty) */
  start: number
  /**
   * The ONE patch's cell map that keeps the answer: the changing cell as it
   * was, every appearance field included, with only its value replaced.
   */
  cells: Record<string, CanvasCell>
}

/** A single A1 reference, `$` allowed, nothing else (no range, no sheet). */
function oneCell(s: string): { row: number; col: number } | null {
  const r = parseRef(s.trim().toUpperCase())
  return r ? { row: r.row, col: r.col } : null
}

/** The stored number a constant cell holds, null for text, 0 for empty. */
function storedNumber(cell: CanvasCell | undefined): number | null {
  const v = cell?.v
  if (v === undefined || v === null || v === '') return 0
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'boolean') return null
  if (typeof v === 'string') {
    const n = Number(v.trim())
    return v.trim() !== '' && Number.isFinite(n) ? n : null
  }
  return null
}

/**
 * A typed target, read the way a cell entry is read: in the viewer's own
 * decimal separator (`0,5` is a half in German, not five), with grouping,
 * a sign, a percent (`50%` is 0.5) or a currency symbol allowed. Never by
 * stripping commas, which turned `12,75` into 1275 and solved for it.
 */
export function parseTarget(v: string | number, prefer: '.' | ',' = viewerDecimal()): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const s = v.trim()
  if (s === '') return null
  const r = readEntryNumber(s, { prefer })
  return r && Number.isFinite(r.n) ? r.n : null
}

/**
 * A function from "what the changing cell holds" to "what the set cell
 * computes". Exported for the rig.
 *
 * `live` is how many formulas each candidate recomputes, and `full` whether
 * that is every formula in the workbook (the fallback) or only the set cell's
 * precedents (the normal case).
 */
export interface GoalEvaluator {
  (x: number): Cell
  live: number
  full: boolean
}

/**
 * ONLY WHAT THE SET CELL READS IS RECOMPUTED, as Excel recalculates only the
 * cells that depend on the changing one. A workbook of twenty thousand formulas
 * and a Goal Seek on `=A1^2` used to recompute all twenty thousand a hundred
 * times over, synchronously, and lock the page for a minute.
 *
 * So the workbook is computed ONCE, and the set cell's PRECEDENT CONE — the
 * formulas it reads, the formulas they read, and so on, a spill's anchor
 * standing in for every cell it covers — is found by walking the references
 * each formula writes (names expanded and structured references desugared
 * first, exactly as the engine does). Every other formula is FROZEN at its
 * computed value: nothing the set cell reads can change because of it, so its
 * value is irrelevant to the answer. Each candidate then runs the SAME
 * `recalcWorkbook` over sources that hold only the cone's formulas.
 *
 * This is an optimisation, and `goalSeek` treats it as one: the answer it
 * reports is re-checked against a full recalculation, and on any difference the
 * whole search is re-run the slow way. `full` forces that slow way.
 */
export function goalEvaluator(
  doc: DashDoc,
  sheetId: string,
  set: { row: number; col: number },
  change: { row: number; col: number },
  opts: { full?: boolean } = {},
): GoalEvaluator {
  const changeKey = formatRef({ ...change, absRow: false, absCol: false })
  // A dataset's column formulas read only its own columns, so nothing the
  // search changes can reach them: computed ONCE, not per candidate.
  const memo = new Map<string, Map<string, Vec> | undefined>()
  const computed = (tb: TableSheet, fix?: Fix): Map<string, Vec> | undefined => {
    if (fix) return computedColumns(doc, tb, fix)
    if (!memo.has(tb.id)) {
      memo.set(tb.id, tb.columns.some((c) => c.formula || c.kind) ? computedColumns(doc, tb) : undefined)
    }
    return memo.get(tb.id)
  }
  const at = cellKey(set.row, set.col)
  if (opts.full) {
    let live = 0
    const fullEv = ((x: number): Cell => {
      const sheets = doc.sheets.map((s) => {
        if (s.id !== sheetId) return s
        const cv = s as CanvasSheet
        const was = cv.cells[changeKey]
        return { ...cv, cells: { ...cv.cells, [changeKey]: { ...(was ?? {}), v: x } } }
      })
      const scratch = { ...doc, sheets } as DashDoc
      const srcs = workbookSources(scratch, computed)
      if (!live) for (const s of srcs) live += formulaList(s.source).length
      const rc = recalcWorkbook(srcs, doc.modified).get(sheetId)
      const v = rc?.values.get(at)
      return v === undefined ? null : v
    }) as GoalEvaluator
    Object.defineProperty(fullEv, 'live', { get: () => live })
    fullEv.full = true
    return fullEv
  }

  const sources = workbookSources(doc, computed)
  const base = recalcWorkbook(sources, doc.modified)
  const self = sources.findIndex((s) => (s.id ?? s.name) === sheetId)
  const byName = new Map<string, number>()
  sources.forEach((s, i) => {
    const k = s.name.toLowerCase()
    if (!byName.has(k)) byName.set(k, i)
  })
  // every sheet's formulas, by position, and its spill anchors with their boxes
  const formulas = sources.map((s) => {
    const m = new Map<string, { row: number; col: number; src: string }>()
    for (const f of formulaList(s.source)) m.set(cellKey(f.row, f.col), f)
    return m
  })
  const resultOf = (i: number) => base.get(sources[i]!.id ?? sources[i]!.name)
  const anchors = sources.map((_, i) => {
    const out = new Map<string, { row: number; col: number; rows: number; cols: number }>()
    for (const claim of resultOf(i)?.spills.values() ?? []) {
      if (out.has(claim.anchor)) continue
      const p = keyPos(claim.anchor)
      if (p) out.set(claim.anchor, { ...p, rows: claim.rows, cols: claim.cols })
    }
    return out
  })

  // THE CONE: a breadth-first walk back from the set cell.
  const cone = sources.map(() => new Set<string>())
  const queue: Array<[number, string]> = []
  const add = (i: number, k: string) => {
    if (cone[i]!.has(k) || !formulas[i]!.has(k)) return
    cone[i]!.add(k)
    queue.push([i, k])
  }
  add(self, at)
  while (queue.length) {
    const [i, k] = queue.shift()!
    const f = formulas[i]!.get(k)!
    const s = sources[i]!
    let text = s.structured ? s.structured(f.src, f.row) : f.src
    text = expandNames(formulaBody(text), s.names).expr
    mapRefs(text, (u) => {
      const j = u.sheet === undefined ? i : byName.get(u.sheet.toLowerCase()) ?? -1
      if (j < 0) return u.text
      const to = u.to ?? u.from
      const r0 = Math.min(u.from.row, to.row)
      const r1 = Math.max(u.from.row, to.row)
      const c0 = Math.min(u.from.col, to.col)
      const c1 = Math.max(u.from.col, to.col)
      if (r0 === r1 && c0 === c1) add(j, cellKey(r0, c0))
      else {
        for (const [fk, g] of formulas[j]!) {
          if (g.row >= r0 && g.row <= r1 && g.col >= c0 && g.col <= c1) add(j, fk)
        }
      }
      // a spill read through any cell it covers reads its anchor
      for (const [ak, a] of anchors[j]!) {
        if (a.row <= r1 && a.row + a.rows - 1 >= r0 && a.col <= c1 && a.col + a.cols - 1 >= c0) add(j, ak)
      }
      return u.text
    })
  }

  // FROZEN: every other formula's value, and every cell its spill covers.
  let live = 0
  const wrapped: SheetSource[] = sources.map((s, i) => {
    const mine = cone[i]!
    live += mine.size
    const coneList = [...mine].map((k) => formulas[i]!.get(k)!)
    const r = resultOf(i)
    const frozen = new Map<string, Cell>()
    let rows = s.source.rows
    let cols = s.source.cols
    const reach = (row: number, col: number) => {
      if (row + 1 > rows) rows = row + 1
      if (col + 1 > cols) cols = col + 1
    }
    for (const k of formulas[i]!.keys()) {
      if (!mine.has(k)) frozen.set(k, r?.values.get(k) ?? null)
    }
    for (const [k, claim] of r?.spills ?? []) {
      if (mine.has(claim.anchor) || frozen.has(k)) continue
      frozen.set(k, r?.values.get(k) ?? null)
      const p = keyPos(k)
      if (p) reach(p.row, p.col)
    }
    const isChange = i === self
    if (isChange) reach(change.row, change.col)
    const farRows = rows
    const farCols = cols
    const baseClip = (q: RangeRef): RangeRef | null => {
      if (s.source.clipRange) return s.source.clipRange(q)
      const c0 = Math.min(q.from.col, q.to.col)
      const r0 = Math.min(q.from.row, q.to.row)
      if (c0 < 0 || r0 < 0 || c0 >= s.source.cols || r0 >= s.source.rows) return null
      return {
        from: q.from,
        to: {
          ...q.to,
          col: Math.min(Math.max(q.from.col, q.to.col), s.source.cols - 1),
          row: Math.min(Math.max(q.from.row, q.to.row), s.source.rows - 1),
        },
      }
    }
    const extended = farRows > s.source.rows || farCols > s.source.cols || frozen.size > 0 || isChange
    const source: CellSource = {
      rows: farRows,
      cols: farCols,
      spill: s.source.spill,
      unavailable: s.source.unavailable,
      formulaAt: (row, col) => {
        const k = cellKey(row, col)
        return mine.has(k) ? formulas[i]!.get(k)!.src : undefined
      },
      valueAt: (row, col) => {
        if (isChange && row === change.row && col === change.col) return current
        const k = cellKey(row, col)
        if (frozen.has(k)) return frozen.get(k)!
        if (row >= s.source.rows || col >= s.source.cols) return null
        return s.source.valueAt(row, col)
      },
      formulaCells: () => coneList,
      // The tail of a range reaches the frozen spills and the changing cell
      // even where nothing is stored — the head never moves (see CellSource).
      clipRange: (q) => {
        const b = baseClip(q)
        if (!extended) return b
        const c0 = Math.min(q.from.col, q.to.col)
        const c1 = Math.max(q.from.col, q.to.col)
        const r0 = Math.min(q.from.row, q.to.row)
        const r1 = Math.max(q.from.row, q.to.row)
        if (c0 < 0 || r0 < 0) return b
        const lastRow = Math.min(r1, farRows - 1)
        const lastCol = Math.min(c1, farCols - 1)
        if (lastRow < r0 || lastCol < c0) return b
        const abs = { absCol: false, absRow: false }
        if (b === null) return { from: { col: c0, row: r0, ...abs }, to: { col: lastCol, row: lastRow, ...abs } }
        return {
          from: b.from,
          to: { col: Math.max(b.to.col, lastCol), row: Math.max(b.to.row, lastRow), ...abs },
        }
      },
    }
    return { ...s, source }
  })
  let current: Cell = 0
  const ev = ((x: number): Cell => {
    current = x
    const rc = recalcWorkbook(wrapped, doc.modified).get(sheetId)
    const v = rc?.values.get(at)
    return v === undefined ? null : v
  }) as GoalEvaluator
  ev.live = live
  ev.full = false
  return ev
}

/** Every formula a source holds — from its own index when it keeps one. */
function formulaList(src: CellSource): Array<{ row: number; col: number; src: string }> {
  if (src.formulaCells) return [...src.formulaCells()]
  const out: Array<{ row: number; col: number; src: string }> = []
  for (let r = 0; r < src.rows; r++) {
    for (let c = 0; c < src.cols; c++) {
      const f = src.formulaAt(r, c)
      if (f !== undefined) out.push({ row: r, col: c, src: f })
    }
  }
  return out
}

/** `col,row` back to a position. */
function keyPos(k: string): { row: number; col: number } | null {
  const i = k.indexOf(',')
  if (i < 0) return null
  const col = Number(k.slice(0, i))
  const row = Number(k.slice(i + 1))
  return Number.isInteger(col) && Number.isInteger(row) ? { row, col } : null
}

/** Two computed values are the same answer: identical, or the same error. */
const sameCell = (a: Cell, b: Cell): boolean =>
  Object.is(a, b) || (isErr(a) && isErr(b) && String(a) === String(b))

const asNumber = (v: Cell): number =>
  typeof v === 'number' && !isErr(v) ? v : NaN

/**
 * Validate the request the way Excel's dialog does, then search.
 *
 * Returns the problem (for the dialog to show beside the field) or the
 * outcome. Writes nothing — `outcome.cells` is what OK commits.
 */
export function goalSeek(
  doc: DashDoc,
  req: GoalRequest,
  opts: SolveOptions = {},
): { problem: GoalProblem } | { outcome: GoalOutcome } {
  const sheet = doc.sheets.find((s) => s.id === req.sheetId)
  if (!sheet || sheet.kind !== 'canvas') return { problem: 'set-ref' }
  const cv = sheet as CanvasSheet
  const set = oneCell(req.setCell)
  if (!set) return { problem: 'set-ref' }
  const setKey = formatRef({ ...set, absRow: false, absCol: false })
  const setCellObj = cv.cells[setKey]
  // A formula is what `f` holds — the same test the engine's source uses.
  const f = setCellObj?.f
  // Under a placed table a cell is kept but not shown: neither one the search
  // may write nor one whose answer anybody could see.
  const tables = placedList(doc, cv.id)
  if (typeof f !== 'string' || f.trim() === '' || placedHit(tables, set.row, set.col)) {
    return { problem: 'set-formula' }
  }
  const target = parseTarget(req.toValue)
  if (target === null) return { problem: 'to-value' }
  const change = oneCell(req.changingCell)
  if (!change) return { problem: 'change-ref' }
  if (placedHit(tables, change.row, change.col)) return { problem: 'change-table' }
  const changeKey = formatRef({ ...change, absRow: false, absCol: false })
  const was = cv.cells[changeKey]
  if (typeof was?.f === 'string' && was.f.trim() !== '') return { problem: 'change-value' }
  const start = storedNumber(was)
  if (start === null) return { problem: 'change-number' }

  const ev = goalEvaluator(doc, req.sheetId, set, change)
  let r = solve((x) => asNumber(ev(x)), target, start, opts)
  // The cone is an optimisation; the answer is not taken on trust. One full
  // recalculation at the answer, and on any disagreement the search is run
  // again the slow way, so a case the cone walk missed costs time, never a
  // wrong number.
  const full = goalEvaluator(doc, req.sheetId, set, change, { full: true })
  if (!sameCell(full(r.x), ev(r.x))) {
    r = solve((x) => asNumber(full(x)), target, start, opts)
  }
  // A found solution is kept as computed. A miss keeps the CLOSEST try —
  // or the start, untouched, when no try was closer — so Cancel and OK on a
  // miss differ only when the search actually got somewhere.
  return {
    outcome: {
      ...r,
      setCell: setKey,
      changingCell: changeKey,
      target,
      start,
      cells: { [changeKey]: { ...(was ?? {}), v: r.x } },
    },
  }
}

/** The status line, in Excel's words. */
export function goalStatusText(o: Pick<GoalOutcome, 'found' | 'setCell'>): string {
  return o.found
    ? t('Goal Seeking with Cell {cell} found a solution.', { cell: o.setCell })
    : t('Goal Seeking with Cell {cell} may not have found a solution.', { cell: o.setCell })
}
