// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Incremental recalculation: an edit recomputes what depends on it, and nothing
// else.
//
// WHY. `recalcWorkbook` evaluates every formula in the workbook. That is the
// right definition and the wrong cost: measured in a real build, a sheet of
// 275k cells took 2.3 s from keystroke to repaint and a sheet of 550k never
// opened. The edit changed one number; the recalculation re-read all of them.
//
// THE FULL RECALCULATION STAYS, AS THE ORACLE AND THE FALLBACK. Everything
// here answers the question "what would `recalcWorkbook` say about the edited
// document?" without asking it, and wherever that answer cannot be reasoned
// about precisely, it ASKS IT. A fallback costs time; a wrong answer is a
// number in a cell that looks like every other number. The rig
// (scripts/test-dash-recalc.ts) runs both over seeded edit sequences and holds
// every value, cycle and spill to be identical.
//
// WHAT GOES INCREMENTAL: a cell written on a spreadsheet sheet — typing,
// paste, fill, clear, undo and redo of those, and a collaborator's cell edit —
// on a sheet with no table placed on it, that does not change how many columns
// the sheet has, and does not touch an array result (a spill or a blocked one).
//
// WHAT FALLS BACK TO THE FULL RECALCULATION: anything else. A structural edit,
// a sheet added, removed or renamed, a defined name changed, any edit to a
// dataset, a placement, a loaded or restored document, a collaborator's
// snapshot, an edit inside or onto an array result, a formula that starts or
// stops producing one, and a document whose spills never settled.
//
// THE GRAPH, and the one subtle thing about it. A formula's dependencies are
// the rectangles it NAMES, not the cells it currently reads: `SUM(A1:A1000)`
// over ten filled rows reads ten cells, and typing into A500 must still reach
// it (`formulaReach`). A range is clipped to how far its columns reach, so a
// column whose last row moves dirties every range over that column too. Names
// are expanded before scanning, structured references desugared, and a formula
// that calls NOW() or TODAY() — or reads a dataset whose calculated columns
// might — is re-evaluated on every edit, because its answer is the document's
// modified time.
//
// CYCLES keep their meaning: a formula that cannot be ordered, or that waits on
// one that cannot, reads `#CYCLE!` exactly as the full pass says.

import type { Cell, Vec } from './formula.ts'
import {
  _internals, liveCanvasSource, formulaReach, refTarget, runWorkbook, splitNode,
  workbookFrame, workbookNode, workbookSources,
  type ArrayAttempt, type CellRecalc, type FormulaNode, type LiveCanvasSource,
  type SheetSource, type SpillClaim,
} from './cellformula.ts'
import type { CanvasSheet, DashDoc, TableSheet } from './model.ts'
import type { CellChange } from './store.ts'

/** Rows per bucket of the range index. */
const BLOCK_SHIFT = 6
/** A range wider than this, or over more buckets than BIG_BUCKETS, is scanned
 *  instead of bucketed — `A1:XFD60` must not cost a million map entries. */
const WIDE_COLS = 64
const BIG_BUCKETS = 4096

interface RangeDep { node: string; at: number; r0: number; c0: number; r1: number; c1: number }
interface Reg { points: string[]; ranges: RangeDep[]; wide: RangeDep[]; keys: string[]; cols: string[] }

/**
 * Who reads a position: single references by position, ranges by column and
 * row block. Reverse edges only — the forward ones are recomputed by
 * `needsOf` when a formula is ordered, so they can never go stale.
 */
class DepIndex {
  private points = new Map<string, Set<string>>()
  private blocks = new Map<string, Set<RangeDep>>()
  private byCol = new Map<string, Set<RangeDep>>()
  private wide = new Map<number, Set<RangeDep>>()
  private regs = new Map<string, Reg>()
  readonly volatile = new Set<string>()

  add(node: string, refs: Array<{ at: number; r0: number; c0: number; r1: number; c1: number; range: boolean }>, volatile: boolean): void {
    const reg: Reg = { points: [], ranges: [], wide: [], keys: [], cols: [] }
    for (const r of refs) {
      if (!r.range) {
        const p = workbookNode(r.at, r.r0, r.c0)
        let set = this.points.get(p)
        if (!set) { set = new Set(); this.points.set(p, set) }
        set.add(node)
        reg.points.push(p)
        continue
      }
      const dep: RangeDep = { node, at: r.at, r0: r.r0, c0: r.c0, r1: r.r1, c1: r.c1 }
      const width = r.c1 - r.c0 + 1
      const blocks = (r.r1 >> BLOCK_SHIFT) - (r.r0 >> BLOCK_SHIFT) + 1
      if (width > WIDE_COLS || width * blocks > BIG_BUCKETS) {
        let set = this.wide.get(r.at)
        if (!set) { set = new Set(); this.wide.set(r.at, set) }
        set.add(dep)
        reg.wide.push(dep)
        continue
      }
      reg.ranges.push(dep)
      for (let c = r.c0; c <= r.c1; c++) {
        const ck = `${r.at}|${c}`
        let cs = this.byCol.get(ck)
        if (!cs) { cs = new Set(); this.byCol.set(ck, cs) }
        cs.add(dep)
        reg.cols.push(ck)
        for (let b = r.r0 >> BLOCK_SHIFT; b <= r.r1 >> BLOCK_SHIFT; b++) {
          const bk = `${ck}|${b}`
          let bs = this.blocks.get(bk)
          if (!bs) { bs = new Set(); this.blocks.set(bk, bs) }
          bs.add(dep)
          reg.keys.push(bk)
        }
      }
    }
    if (volatile) this.volatile.add(node)
    this.regs.set(node, reg)
  }

  remove(node: string): void {
    const reg = this.regs.get(node)
    this.volatile.delete(node)
    if (!reg) return
    this.regs.delete(node)
    for (const p of reg.points) this.points.get(p)?.delete(node)
    for (const dep of reg.ranges) {
      for (const k of reg.keys) this.blocks.get(k)?.delete(dep)
      for (const k of reg.cols) this.byCol.get(k)?.delete(dep)
    }
    for (const dep of reg.wide) this.wide.get(dep.at)?.delete(dep)
  }

  /** Every formula that names position (at, row, col). */
  readers(at: number, row: number, col: number, visit: (node: string) => void): void {
    for (const n of this.points.get(workbookNode(at, row, col)) ?? []) visit(n)
    for (const d of this.blocks.get(`${at}|${col}|${row >> BLOCK_SHIFT}`) ?? []) {
      if (row >= d.r0 && row <= d.r1) visit(d.node)
    }
    for (const d of this.wide.get(at) ?? []) {
      if (row >= d.r0 && row <= d.r1 && col >= d.c0 && col <= d.c1) visit(d.node)
    }
  }

  /** Every formula with a range over column `col` — its clip reads the column's reach. */
  onColumn(at: number, col: number, visit: (node: string) => void): void {
    for (const d of this.byCol.get(`${at}|${col}`) ?? []) visit(d.node)
    for (const d of this.wide.get(at) ?? []) {
      if (col >= d.c0 && col <= d.c1) visit(d.node)
    }
  }
}

/** A position written since the last recalculation. */
export interface Edit { at: number; row: number; col: number }

/** Why an update could not be done incrementally. */
export type Fallback = { fallback: string }

/**
 * The workbook's computed state, kept between edits.
 *
 * `full` computes it from nothing (it IS `recalcWorkbook`, keeping what it
 * learned); `update` brings it up to date after a set of cell edits, or says
 * why it cannot and leaves the caller to call `full`.
 *
 * The per-sheet results are UPDATED IN PLACE: the `values` map a caller holds
 * is the live one, so an incremental edit costs what it changed and not a copy
 * of every value. `order` lists what the LAST call evaluated — everything after
 * `full`, the re-evaluated dependents after `update` — which is how the rig
 * proves an edit did not quietly recompute the world.
 */
export class WorkbookCalc {
  private sheets: SheetSource[] = []
  private byName = new Map<string, number>()
  private keyed: string[] = []
  private now: string | undefined
  private formulas = new Map<string, FormulaNode>()
  private values = new Map<string, Cell>()
  private claims = new Map<string, SpillClaim>()
  private unsettled = new Set<string>()
  private arrays: ArrayAttempt[] = []
  private anchors = new Set<string>()
  private idx = new DepIndex()
  private sensitive: boolean[] = []
  private out = new Map<string, CellRecalc>()
  /** null = incremental updates are possible; otherwise why not */
  private refuse: string | null = 'nothing computed yet'

  full(sheets: SheetSource[], now: string | undefined, sensitive: boolean[] = []): Map<string, CellRecalc> {
    const run = runWorkbook(sheets, now)
    this.sheets = sheets
    this.byName = run.byName
    this.keyed = sheets.map((s) => s.id ?? s.name)
    this.now = now
    this.formulas = run.formulas
    this.values = run.values
    this.claims = run.claims
    this.unsettled = new Set(run.cycles)
    this.arrays = run.arrays
    this.anchors = new Set(run.arrays.map((a) => a.k))
    this.sensitive = sensitive
    this.out = run.out
    this.idx = new DepIndex()
    for (const [k, f] of run.formulas) this.register(k, f)
    this.refuse = !run.settled ? 'a spill never settled'
      : new Set(this.keyed).size !== this.keyed.length ? 'two sheets share a key'
        : null
    return run.out
  }

  private register(k: string, f: FormulaNode): void {
    const reach = formulaReach(f.src, this.sheets[f.at]?.names)
    const refs: Array<{ at: number; r0: number; c0: number; r1: number; c1: number; range: boolean }> = []
    let volatile = reach.volatile || !!this.sensitive[f.at]
    for (const r of reach.refs) {
      const at = refTarget(this.byName, r, f.at)
      if (at < 0) continue
      if (this.sensitive[at]) volatile = true
      refs.push({ at, r0: r.r0, c0: r.c0, r1: r.r1, c1: r.c1, range: r.range })
    }
    this.idx.add(k, refs, volatile)
  }

  update(
    sheets: SheetSource[],
    edits: Edit[],
    reachCols: Array<{ at: number; col: number }>,
    now: string | undefined,
  ): Map<string, CellRecalc> | Fallback {
    if (this.refuse) return { fallback: this.refuse }
    if (sheets.length !== this.sheets.length ||
      sheets.some((s, i) => s.name !== this.sheets[i].name || (s.id ?? s.name) !== this.keyed[i])) {
      return { fallback: 'the sheets changed' }
    }
    // From here on the state is being changed. A fallback below leaves it
    // half-updated, which is safe only because a fallback is always followed
    // by `full`, which replaces all of it — so mark it unusable until then.
    this.refuse = 'an update fell back'
    this.sheets = sheets
    const { formulas, values, idx } = this
    const frame = workbookFrame(sheets, this.byName, now, this.claims, values, formulas)

    const dirty = new Set<string>()
    const removed: string[] = []
    for (const e of edits) {
      for (const a of this.arrays) {
        if (a.at === e.at && e.row >= a.row && e.row < a.row + a.rows && e.col >= a.col && e.col < a.col + a.cols) {
          return { fallback: 'an edit inside an array result' }
        }
      }
      const k = workbookNode(e.at, e.row, e.col)
      const s = sheets[e.at]
      const raw = s.source.formulaAt(e.row, e.col)
      idx.remove(k)
      if (raw !== undefined) {
        const f: FormulaNode = { at: e.at, row: e.row, col: e.col, src: s.structured ? s.structured(raw, e.row) : raw }
        formulas.set(k, f)
        this.register(k, f)
        dirty.add(k)
      } else if (formulas.has(k)) {
        formulas.delete(k)
        values.delete(k)
        this.unsettled.delete(k)
        removed.push(k)
      }
      idx.readers(e.at, e.row, e.col, (n) => dirty.add(n))
    }
    for (const { at, col } of reachCols) idx.onColumn(at, col, (n) => dirty.add(n))
    if (now !== this.now) for (const n of idx.volatile) dirty.add(n)

    // Everything downstream of what changed.
    const work = [...dirty]
    while (work.length) {
      const k = work.pop()!
      if (this.anchors.has(k)) return { fallback: 'an array result depends on the edit' }
      const f = formulas.get(k)
      if (!f) continue
      idx.readers(f.at, f.row, f.col, (n) => {
        if (!dirty.has(n)) { dirty.add(n); work.push(n) }
      })
    }

    // Kahn over the dirty nodes. A clean node has its value already; a clean
    // node that never settled (a cycle, or downstream of one) never will, and
    // neither will anything that waits on it — exactly as in the full pass.
    //
    // The edges come from the REVERSE index, not from re-binding each formula:
    // between formula cells the rectangle a formula names and the cells it
    // reads are the same edge (see `formulaReach`), and re-binding a total
    // over 20,000 rows just to learn that it waits on one cell is most of the
    // cost of the edit. A spill anchor would be the exception — it owns cells
    // it is not stored in — and an anchor in the dirty set fell back above.
    const left = new Map<string, number>()
    const feeds = new Map<string, string[]>()
    const queue: string[] = []
    const stuck = new Set<string>()
    for (const k of dirty) if (formulas.has(k)) left.set(k, 0)
    for (const k of left.keys()) {
      const f = formulas.get(k)!
      const seen = new Set<string>()
      idx.readers(f.at, f.row, f.col, (r) => {
        if (seen.has(r) || !left.has(r)) return
        seen.add(r)
        if (r === k) { stuck.add(k); return }
        left.set(r, left.get(r)! + 1)
        let list = feeds.get(k)
        if (!list) { list = []; feeds.set(k, list) }
        list.push(r)
      })
    }
    for (const u of this.unsettled) {
      if (left.has(u)) continue
      const f = formulas.get(u)
      if (f) idx.readers(f.at, f.row, f.col, (r) => { if (left.has(r)) stuck.add(r) })
    }
    for (const [k, n] of left) if (n === 0 && !stuck.has(k)) queue.push(k)

    const evaluated: string[] = []
    for (let i = 0; i < queue.length; i++) {
      const k = queue[i]
      const f = formulas.get(k)!
      const res = frame.evaluate(f)
      if (res.cells && sheets[f.at]?.source.spill) return { fallback: 'an edit produced an array result' }
      values.set(k, res.value)
      evaluated.push(k)
      for (const d of feeds.get(k) ?? []) {
        const rem = left.get(d)! - 1
        left.set(d, rem)
        if (rem === 0 && !stuck.has(d)) queue.push(d)
      }
    }

    // Write back, per sheet, in the keys callers read.
    const done = new Set(evaluated)
    const cyclesOn = new Set<number>()
    for (const out of this.out.values()) out.order = []
    for (const k of dirty) {
      if (!formulas.has(k) || done.has(k)) continue
      values.set(k, _internals.ERR_CYCLE())
      if (!this.unsettled.has(k)) { this.unsettled.add(k); cyclesOn.add(splitNode(k).at) }
    }
    for (const k of evaluated) {
      const { at, key } = splitNode(k)
      if (this.unsettled.delete(k)) cyclesOn.add(at)
      const out = this.out.get(this.keyed[at])!
      out.values.set(key, values.get(k)!)
      out.order.push(key)
    }
    for (const k of dirty) {
      if (!formulas.has(k) || done.has(k)) continue
      const { at, key } = splitNode(k)
      this.out.get(this.keyed[at])!.values.set(key, values.get(k)!)
    }
    for (const k of removed) {
      const { at, key } = splitNode(k)
      this.out.get(this.keyed[at])!.values.delete(key)
      cyclesOn.add(at)
    }
    for (const at of cyclesOn) {
      const out = this.out.get(this.keyed[at])!
      out.cycles = [...this.unsettled].filter((k) => splitNode(k).at === at).map((k) => splitNode(k).key)
    }
    this.now = now
    this.refuse = null
    return this.out
  }
}

// --- the store's side ----------------------------------------------------------

/** What LiveRecalc needs of a store: the document, and what changed in it. */
export interface ChangeSource {
  doc: DashDoc
  changeSeq: number
  changesSince(seq: number): CellChange[] | null
}

/** The sheet list and the names, which no cell edit can change. */
function signature(doc: DashDoc): string {
  const parts: string[] = [String(doc.sheets.length)]
  for (const s of doc.sheets) {
    parts.push(s.id, s.name, s.kind,
      s.kind === 'table' ? JSON.stringify((s as TableSheet).placed ?? null) : '')
  }
  parts.push(JSON.stringify(doc.names ?? null))
  return parts.join('\u001f')
}

/**
 * A workbook's cell results, kept current against a store.
 *
 * Ask `results()` (or `sheet(id)`) whenever a value is needed. Unchanged since
 * the last question ⇒ the same answer, free; changed only by cell edits it can
 * follow ⇒ an incremental update; anything else ⇒ the full recalculation.
 * `last` says which happened and why, for the rigs and the measurements.
 */
export class LiveRecalc {
  private calc = new WorkbookCalc()
  private out: Map<string, CellRecalc> | null = null
  private seq = -1
  private doc: DashDoc | null = null
  private now: string | undefined
  private sig = ''
  private live = new Map<string, LiveCanvasSource>()
  last: { mode: 'cached' | 'incremental' | 'full'; why?: string; evaluated: number } = {
    mode: 'full', evaluated: 0,
  }

  private store: ChangeSource
  /** A table sheet's already-computed column formulas, when the caller has them. */
  private own?: (sheet: TableSheet) => Map<string, Vec> | undefined

  constructor(store: ChangeSource, own?: (sheet: TableSheet) => Map<string, Vec> | undefined) {
    this.store = store
    this.own = own
  }

  results(): Map<string, CellRecalc> {
    const st = this.store
    const doc = st.doc
    if (this.out && doc === this.doc && st.changeSeq === this.seq && doc.modified === this.now) {
      this.last = { mode: 'cached', evaluated: 0 }
      return this.out
    }
    const sig = signature(doc)
    let why: string | undefined
    if (!this.out) why = 'first recalculation'
    else if (doc !== this.doc) why = 'a different document'
    else if (sig !== this.sig) why = 'the sheets or names changed'
    let changes: CellChange[] | null = null
    if (!why) {
      changes = st.changesSince(this.seq)
      if (!changes) why = 'a change that is not a cell edit'
    }
    if (!why) {
      const r = this.incremental(doc, changes!)
      if ('fallback' in r) why = r.fallback
      else { this.out = r; this.last = { mode: 'incremental', evaluated: this.count(r) } }
    }
    if (why) {
      this.out = this.full(doc)
      this.last = { mode: 'full', why, evaluated: this.count(this.out) }
    }
    this.seq = st.changeSeq
    this.doc = doc
    this.now = doc.modified
    this.sig = sig
    return this.out!
  }

  /** One sheet's results — empty when the sheet computes nothing. */
  sheet(id: string): CellRecalc {
    return this.results().get(id) ?? { values: new Map(), cycles: [], order: [], spills: new Map() }
  }

  /** How far a live spreadsheet sheet reaches, without walking its cells. */
  extent(id: string): { rows: number; cols: number } | undefined {
    const s = this.live.get(id)
    return s ? { rows: s.rows, cols: s.cols } : undefined
  }

  private count(r: Map<string, CellRecalc>): number {
    let n = 0
    for (const v of r.values()) n += v.order.length
    return n
  }

  private sources(doc: DashDoc): SheetSource[] {
    return workbookSources(doc, this.own, (cv: CanvasSheet) => this.live.get(cv.id))
  }

  private full(doc: DashDoc): Map<string, CellRecalc> {
    this.live.clear()
    for (const s of doc.sheets) {
      if (s.kind === 'canvas') this.live.set(s.id, liveCanvasSource(s as CanvasSheet))
    }
    const sources = this.sources(doc)
    // A sheet whose cells may change with the CLOCK: a dataset with a
    // calculated column (which may call NOW or TODAY), or a grid with a table
    // placed on it (which reads those columns). A formula on or into one is
    // re-evaluated on every edit, as the full pass would.
    const sensitive = doc.sheets.map((s, i) =>
      s.kind === 'table' ? (s as TableSheet).columns.some((c) => c.formula)
        : s.kind === 'canvas' ? sources[i]?.source !== this.live.get(s.id)
          : false)
    return this.calc.full(sources, doc.modified, sensitive)
  }

  private incremental(doc: DashDoc, changes: CellChange[]): Map<string, CellRecalc> | Fallback {
    const at = new Map(doc.sheets.map((s, i) => [s.id, i] as const))
    const touched = new Set<string>()
    const edits: Edit[] = []
    for (const c of changes) {
      const i = at.get(c.sheet)
      const s = i === undefined ? undefined : doc.sheets[i]
      if (!s || s.kind !== 'canvas') return { fallback: 'an edit to a sheet that is not a grid' }
      const src = this.live.get(s.id)
      if (!src) return { fallback: 'a grid with no live source' }
      const cell = (s as CanvasSheet).cells[c.key]
      const p = src.set(c.key, cell ?? undefined)
      if (p === 'ambiguous') return { fallback: 'a cell stored under two keys' }
      touched.add(s.id)
      if (p) edits.push({ at: i!, row: p.row, col: p.col })
    }
    const reachCols: Array<{ at: number; col: number }> = []
    for (const id of touched) {
      const moved = this.live.get(id)!.settle()
      if (moved.cols) return { fallback: 'the sheet gained or lost a column' }
      for (const col of moved.reach) reachCols.push({ at: at.get(id)!, col })
    }
    const sources = this.sources(doc)
    for (const id of touched) {
      if (sources[at.get(id)!]?.source !== this.live.get(id)) return { fallback: 'a table is placed on this grid' }
    }
    const seen = new Set<string>()
    const unique = edits.filter((e) => {
      const k = workbookNode(e.at, e.row, e.col)
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    return this.calc.update(sources, unique, reachCols, doc.modified)
  }
}
