// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Inserting and deleting rows and columns on a grid — Excel's most basic edit.
//
// docs/dash-unified.md. Begun in #1135. Everything has to move TOGETHER, in one undo
// step, or the workbook is wrong in a way that looks right: the cells and their sizes,
// every formula and name in the workbook that points at the grid, and whatever else
// holds one of its addresses: merges, validation, protected ranges, groups, the freeze
// line, the print area, charts, tables placed on it. addresses.ts is the list of those,
// and one patch (`shiftCanvas`) moves them all, so that the edit is one small thing to
// undo and one small message to everybody else (sync/crdt.ts: `lin`, `lst`).

import { colToLetters, formatRef, lettersToCol } from './a1.ts'
import { mapCell, mapName, mapProp, sheetNames, shiftReader } from './addresses.ts'
import { shiftSheetFormulas } from './cellformula.ts'
import { APPEARANCE_FIELDS, type CanvasCell, type CanvasSheet, type CellOverride, type DashDoc, type DefinedName, type TableSheet } from './model.ts'
import { contains, judgePlacements, hasTotals, tableRows, type Judged, type Rect } from './placement.ts'
import { deleteColumn, deleteRowsAt, insertRowsAt } from './rowcol.ts'
import { shiftCharts } from './sheetchart.ts'
import { applyPatch, type Patch } from './store.ts'
import { MAX_LINES, type AxisName, type LineRun } from './sync/lines.ts'
import type { Meant } from './sync/order.ts'
import { t } from './i18n.ts'

/** What a shift could not carry in full, as it was: undo puts it back. `key` is a cell's
 *  address before the shift, `<col>:<rid>`, a field of the sheet, or a name. */
export type Cut =
  | { k: 'cell'; sheet: string; key: string; was: CanvasCell }
  | { k: 'over'; sheet: string; key: string; was: CellOverride }
  | { k: 'prop'; sheet: string; key: string; was: unknown }
  | { k: 'name'; key: string; was: DefinedName }

export interface CanvasShift {
  op: 'shiftCanvas'
  sheet: string
  axis: AxisName
  /** 0-based index of the first row/column inserted or removed */
  at: number
  /** positive inserts, negative deletes */
  count: number
  /** cells to put back after an insert — what undoing a delete carries */
  restore?: Record<string, CanvasCell>
  /** sizes to put back, keyed as `cols`/`rows` are */
  restoreSizes?: { cols?: Record<string, number>; rows?: Record<string, number> }
  /** what the shift being undone cut short */
  cuts?: Cut[]
  /** live editing: which lines these are (sync/crdt.ts puts it here). On an insert, lines
   *  that come BACK; without it they are new. */
  ids?: LineRun[]
  /** live editing: the records of a sorted list that are deleted with these rows, where they are not those that lie there (sync/order.ts) */
  recs?: Array<[LineRun[0], Meant]>
  /** live editing: what this step says was in lines that somebody has moved since, by register */
  away?: Record<string, unknown>
  /** this takes back a delete */
  gone?: boolean
  /** this takes back an insert: rows somebody else has filled since stay */
  undoes?: boolean
}

const key = (row: number, col: number): string => formatRef({ row, col, absRow: false, absCol: false })

const A1 = /^([A-Z]+)(\d+)$/
function posOf(k: string): { row: number; col: number } | null {
  const a1 = A1.exec(k)
  return a1 ? { row: Number(a1[2]) - 1, col: lettersToCol(a1[1]) } : null
}

/** what the last shifts applied cut short, for the live-editing state (it notes them) */
const CUTS = new WeakMap<object, Cut[]>()
export const cutsOf = (p: CanvasShift): Cut[] => CUTS.get(p) ?? []

/** Apply a shift to the whole workbook IN PLACE; returns the patch that undoes it.
 *  `pushed`: cells an insert moved past the end of the sheet go there and are lost here. */
export function applyCanvasShift(doc: DashDoc, p: CanvasShift, names = sheetNames(doc.sheets)): CanvasShift {
  // (undefined: the sheet is deleted, for now. What points into it moves all the same.)
  const sheet = doc.sheets.find((s) => s.id === p.sheet) as CanvasSheet | undefined
  const m = shiftReader(p.sheet, p.axis, p.at, p.count, names)
  const row = p.axis === 'row', end = MAX_LINES[p.axis]
  const cuts: Cut[] = [], removed: Record<string, CanvasCell> = {}
  const delTo = p.at - p.count - 1 // inclusive, for count < 0

  for (const s of doc.sheets) {
    const own = s.id === p.sheet
    const cells = (s as { cells?: Record<string, CanvasCell> }).cells
    if (own) {
      const moved: Record<string, CanvasCell> = {}
      for (const k in cells) {
        const cell = cells[k], pos = posOf(k)
        if (!pos) { moved[k] = cell; continue }
        const i = row ? pos.row : pos.col
        if (p.count < 0 && i >= p.at && i <= delTo) { removed[k] = cell; continue }
        const to = i >= p.at ? i + p.count : i
        if (to >= end) { removed[k] = cell; continue }
        m.lost = 0
        const next = cell && typeof cell === 'object' ? mapCell(cell, s.id, m) : cell
        if (m.lost) cuts.push({ k: 'cell', sheet: s.id, key: k, was: cell })
        moved[to === i ? k : row ? key(to, pos.col) : key(pos.row, to)] = next
      }
      sheet!.cells = moved
    } else if (cells && (s.kind === 'canvas' || s.kind === 'table')) {
      for (const k in cells) {
        const cell = cells[k]
        if (!cell || typeof cell !== 'object') continue
        m.lost = 0
        const next = mapCell(cell, s.id, m)
        // (a range to the edge of the sheet is cut short by an insert and says the same)
        if (m.lost) cuts.push({ k: s.kind === 'canvas' ? 'cell' : 'over', sheet: s.id, key: k, was: cell } as Cut)
        if (next === cell) continue
        cells[k] = next
      }
    }
    const rec = s as unknown as Record<string, unknown>
    for (const k of Object.keys(rec)) {
      const v = rec[k]
      if (!v || typeof v !== 'object') continue
      m.lost = 0
      const next = mapProp(s.id, k, v, m)
      if (m.lost) cuts.push({ k: 'prop', sheet: s.id, key: k, was: v })
      if (next === v) continue
      if (next === undefined) delete rec[k]; else rec[k] = next
    }
  }
  if (doc.names) {
    let next: Record<string, DefinedName> | null = null
    for (const k of Object.keys(doc.names)) {
      m.lost = 0
      const d = mapName(doc.names[k], m)
      if (m.lost) cuts.push({ k: 'name', key: k, was: doc.names[k] })
      if (d === doc.names[k]) continue
      ;(next ??= { ...doc.names })[k] = d
    }
    if (next) doc.names = next
  }

  // Sizes: `cols` keyed by letters, `rows` by the 1-based row number.
  const sizes = row ? 'rows' : 'cols'
  const removedSizes: Record<string, number> = {}
  const bag = sheet?.[sizes]
  if (sheet && (bag || p.restoreSizes?.[sizes])) {
    const next: Record<string, number> = {}
    for (const [k, v] of Object.entries(bag ?? {})) {
      const i = row ? Number(k) - 1 : lettersToCol(k)
      if (!(i >= 0)) { next[k] = v; continue }
      const to = i >= p.at ? i + p.count : i
      if ((p.count < 0 && i >= p.at && i <= delTo) || to >= end) { removedSizes[k] = v; continue }
      next[row ? String(to + 1) : colToLetters(to)] = v
    }
    Object.assign(next, p.restoreSizes?.[sizes])
    if (Object.keys(next).length) sheet[sizes] = next
    else delete sheet[sizes]
  }

  if (sheet) for (const [k, cell] of Object.entries(p.restore ?? {})) sheet.cells[k] = cell
  if (sheet) delete sheet.lines // said again by whoever keeps count of them (sync/crdt.ts)
  if (p.cuts) putBack(doc, p.cuts)
  CUTS.set(p, cuts)
  return {
    op: 'shiftCanvas', sheet: p.sheet, axis: p.axis, at: p.at, count: -p.count,
    ...(p.ids ? { ids: p.ids } : {}), ...(p.count > 0 && p.recs ? { recs: p.recs } : {}), ...(p.count > 0 ? (p.gone ? {} : { undoes: true }) : p.undoes ? {} : { gone: true }),
    ...(Object.keys(removed).length ? { restore: removed } : {}),
    ...(Object.keys(removedSizes).length ? { restoreSizes: { [sizes]: removedSizes } } : {}),
    ...(cuts.length ? { cuts } : {}),
  }
}

function putBack(doc: DashDoc, cuts: Cut[]): void {
  if (cuts.some((c) => c.k === 'name')) doc.names = { ...doc.names }
  for (const c of cuts) {
    if (c.k === 'name') { doc.names![c.key] = c.was; continue }
    const s = doc.sheets.find((x) => x.id === c.sheet) as unknown as Record<string, unknown> | undefined
    if (!s) continue
    if (c.k === 'prop') s[c.key] = c.was
    else (s.cells as Record<string, unknown> | undefined)![c.key] = c.was
  }
}

export type ShiftPlan = { ok: true; patches: Patch[]; said: string[] } | { ok: false; message: string }

const free = (names: Set<string>, base: string): string => {
  let n = 1
  while (names.has(`${base} ${n}`.toLowerCase())) n++
  return `${base} ${n}`
}

/**
 * Everything one row/column insert or delete on grid `sheetId` must change, as one list
 * of patches to commit as ONE step, or the reason it cannot be done.
 *
 * THROUGH A PLACED TABLE it is Excel's rule: a row inserted between its rows is a row of
 * the table too, and a row deleted through it takes the table's row along; the same for
 * columns. A table that is wholly inside what is deleted goes off the grid and stays a
 * sheet of its own, and that is said.
 */
export function planShift(doc: DashDoc, sheetId: string, axis: AxisName, at: number, count: number): ShiftPlan {
  const grid = doc.sheets.find((s) => s.id === sheetId)
  const no = (message: string): ShiftPlan => ({ ok: false, message })
  if (!grid || grid.kind !== 'canvas' || !Number.isInteger(at) || !Number.isInteger(count) || !count || at < 0 || at >= MAX_LINES[axis]) return no(t('Rows and columns can be inserted on a sheet.'))
  if (count < 0) count = Math.max(count, at - MAX_LINES[axis])
  const last = at - count - 1 // of a delete
  const row = axis === 'row'

  if (count > 0) {
    // Excel refuses too: what is in the last ones would be pushed off the sheet
    const limit = MAX_LINES[axis] - count
    const full = count > MAX_LINES[axis] - at || Object.keys(grid.cells).some((k) => { const q = posOf(k); return q !== null && (row ? q.row : q.col) >= limit })
    if (full) return no(row ? t('There is no room: the last rows of the sheet are not empty. Clear them first.') : t('There is no room: the last columns of the sheet are not empty. Clear them first.'))
  }

  const along = (r: Rect): [number, number] => (row ? [r.r0, r.r1] : [r.c0, r.c1])
  const placed = [...judgePlacements(doc).honoured.values()].filter((j) => j.at.on === sheetId)
  const cut = placed.filter((j) => {
    const [lo, hi] = along(j.rect)
    return count > 0 ? at > lo && at <= hi : at <= hi && last >= lo && !(at <= lo && last >= hi)
  })
  const named = (s: string, j: Judged): string => s.replace('{name}', j.table.name)
  if (cut.length > 1) return no(t('That would cut through two tables, “{a}” and “{b}”. Change one table at a time.').replace('{a}', cut[0].table.name).replace('{b}', cut[1].table.name))
  // an array formula fills its cells together: Excel does not let one be cut either
  for (const [k, cell] of Object.entries(grid.cells)) {
    const box = typeof cell?.xlsxArray === 'string' ? /^\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)$/.exec(cell.xlsxArray) : null
    if (!box || cell.f !== undefined) continue
    const [lo, hi] = row ? [Number(box[2]) - 1, Number(box[4]) - 1] : [lettersToCol(box[1]), lettersToCol(box[3])]
    if (count > 0 ? at > lo && at <= hi : at <= hi && last >= lo && !(at <= lo && last >= hi)) return no(t('That would cut through the array formula in {cell}. Change or clear it first.').replace('{cell}', k))
  }

  const patches: Patch[] = [], said: string[] = []
  const shift: CanvasShift = { op: 'shiftCanvas', sheet: sheetId, axis, at, count }
  for (const j of placed) {
    const [lo, hi] = along(j.rect)
    if (count < 0 && at <= lo && last >= hi) {
      patches.push({ op: 'setSheetProps', sheet: j.table.id, props: {}, drop: ['placed'] })
      said.push(named(t('The table “{name}” is off this sheet and has a tab of its own now, with its data.'), j))
    }
  }
  patches.push(shift, ...likeBefore(grid, axis, at, count))
  if (!cut.length) return { ok: true, patches, said }

  const j = cut[0], tb = j.table, [lo, hi] = along(j.rect)
  const fixed = (tb.steps ?? []).length > 0 || (tb as { from?: unknown }).from !== undefined || (tb as { query?: unknown }).query !== undefined
  if (fixed) return no(named(t('The rows of the table “{name}” are calculated, so none can be put in or taken out here.'), j))
  let mine: Patch[]
  let from = 0, n = 0 // of the table's own rows or columns
  try {
    if (row) {
      const rows = tableRows(tb), first = lo + 1
      if (count < 0 && at <= lo) return no(named(t('That would delete the heading of the table “{name}” but not the table. Delete all of its rows, or start below the heading.'), j))
      if (count < 0 && hasTotals(tb) && last >= hi && at < hi) return no(named(t('That would delete the totals row of the table “{name}”. Turn the totals off, or leave that row out.'), j))
      if (count < 0 && hasTotals(tb) && at === hi) return no(named(t('That would delete the totals row of the table “{name}”. Turn the totals off, or leave that row out.'), j))
      from = at - first
      n = count > 0 ? count : -Math.min(-count, rows - from)
      mine = count > 0 ? insertRowsAt(tb, from, count) : deleteRowsAt(tb, from, -n)
    } else {
      from = at - lo
      if (count > 0) {
        const taken = new Set(tb.columns.map((c) => c.name.toLowerCase())), ids = new Set(tb.columns.map((c) => c.id))
        mine = []
        n = count
        for (let i = 0; i < count; i++) {
          const name = free(taken, t('Column'))
          taken.add(name.toLowerCase())
          let id = `c${ids.size + 1}`
          while (ids.has(id)) id = `${id}x`
          id += Math.random().toString(36).slice(2, 6) // two people may each add one
          ids.add(id)
          mine.push({ op: 'addColumn', sheet: tb.id, column: { id, name, type: 'text' }, at: from + i })
        }
      } else {
        const a = Math.max(from, 0), b = Math.min(last, hi) - lo
        mine = tb.columns.slice(a, b + 1).reverse().flatMap((c) => deleteColumn(tb, c.id))
        from = a
        n = -(b - a + 1)
      }
    }
  } catch (err) { return no(String((err as Error).message)) }

  // The anchor stays where it is unless the delete begins before the table (columns only).
  // Formulas that name the TABLE's own rows move by the same count, after the shift.
  const after = { ...doc, sheets: JSON.parse(JSON.stringify(doc.sheets)), names: JSON.parse(JSON.stringify(doc.names ?? {})) } as DashDoc
  for (const p of patches) applyPatch(after, JSON.parse(JSON.stringify(p)) as Patch)
  return { ok: true, patches: [...patches, ...mine, ...shiftTableRefs(after, tb, axis, from, n)], said }
}

/** Excel's "format same as above": new rows look like the one above them, new columns
 *  like the one to their left, and are as wide. */
function likeBefore(grid: CanvasSheet, axis: AxisName, at: number, count: number): Patch[] {
  if (count < 0 || at < 1) return []
  const row = axis === 'row', cells: Record<string, CanvasCell> = {}
  let n = 0
  for (const [k, c] of Object.entries(grid.cells)) {
    const p = posOf(k)
    if (!p || (row ? p.row : p.col) !== at - 1) continue
    const look = Object.fromEntries(Object.entries(c).filter(([f, v]) => v !== undefined && (f === 'format' || (APPEARANCE_FIELDS as readonly string[]).includes(f))))
    if (!Object.keys(look).length) continue
    if ((n += count) > 20_000) return [] // a sheet formatted from end to end: nothing rather than half
    for (let i = 0; i < count; i++) cells[row ? key(at + i, p.col) : key(p.row, at + i)] = { ...look }
  }
  const w = row ? undefined : grid.cols?.[colToLetters(at - 1)]
  return [
    ...(n ? [{ op: 'setCanvasCells', sheet: grid.id, cells } as Patch] : []),
    ...(w === undefined ? [] : [{ op: 'setCanvasSizes', sheet: grid.id, cols: Object.fromEntries(Array.from({ length: Math.min(count, 200) }, (_, i) => [colToLetters(at + i), w])) } as Patch]),
  ]
}

/** What inserting or deleting rows or columns of a DATASET owes everything that names its
 *  cells by address (`=Sales!D5`). */
export function shiftTableRefs(doc: DashDoc, on: Pick<TableSheet, 'id' | 'name'>, axis: AxisName, at: number, count: number): Patch[] {
  const out: Patch[] = []
  for (const s of doc.sheets) {
    const cells = (s as { cells?: Record<string, { f?: unknown }> }).cells
    if (!cells) continue
    const pairs: Array<[string, string]> = []
    for (const k in cells) { const f = cells[k]?.f; if (typeof f === 'string') pairs.push([k, f]) }
    const moved = shiftSheetFormulas(pairs, axis, at, count, { on: on.name, self: s.name })
    if (!moved.length) continue
    if (s.kind === 'canvas') {
      const next: Record<string, CanvasCell> = {}
      for (const [k, f] of moved) next[k] = withFormula(cells[k] as CanvasCell, f)
      out.push({ op: 'setCanvasCells', sheet: s.id, cells: next })
    } else {
      out.push({ op: 'setOverrides', sheet: s.id, keys: moved.map(([k]) => k), v: moved.map(([k, f]) => withFormula(cells[k] as CellOverride, f)) })
    }
  }
  const m = shiftReader(on.id, axis, at, count, sheetNames(doc.sheets)), below = axis === 'row' ? shiftReader(on.id, axis, at + 1, count, sheetNames(doc.sheets)) : m
  let names: Record<string, DefinedName> | null = null
  for (const [k, d] of Object.entries(doc.names ?? {})) {
    const next = mapName(d, m)
    // what Excel had counts the headings as a row, so everything in it is one further down
    const was = d.xlsx && typeof d.xlsx.was === 'string' ? below.text(d.xlsx.was, '') : undefined
    if (next.ref === d.ref && was === d.xlsx?.was) continue
    ;(names ??= { ...doc.names })[k] = next.xlsx && was !== undefined ? { ...next, xlsx: { ...next.xlsx, was } } : next
  }
  if (names) out.push({ op: 'setDocProps', props: { names } })
  out.push(...shiftCharts(doc, on.id, axis, at, count))
  return out
}
/** the "Excel had" mark stands for as long as the two are the same text */
const withFormula = <T extends { f?: unknown; xlsxF?: unknown }>(c: T, f: string): T => ({ ...c, f, ...(c.xlsxF !== undefined && c.xlsxF === c.f ? { xlsxF: f } : {}) })

/**
 * The patches that make room for table `tableId` to grow by `rows` rows.
 *
 * Empty when the rows below the table are free across its columns. Otherwise
 * WHOLE sheet rows are inserted below it, so everything underneath moves down
 * as a unit and every reference moves with it by the ordinary insert rules —
 * rather than shifting only the cells under the table's columns, which splits
 * ranges that straddle the table's edge.
 */
export function roomToGrow(doc: DashDoc, tableId: string, rows: number): Patch[] {
  const j = judgePlacements(doc).honoured.get(tableId)
  if (!j || rows <= 0) return []
  const grid = doc.sheets.find((s) => s.id === j.at.on) as CanvasSheet
  const below = { r0: j.rect.r1 + 1, r1: j.rect.r1 + rows, c0: j.rect.c0, c1: j.rect.c1 }
  const busyCell = Object.keys(grid.cells).some((k) => {
    const pos = posOf(k)
    return pos && contains(below, pos.row, pos.col)
  })
  const busyTable = [...judgePlacements(doc).honoured.values()].some((o) =>
    o.table.id !== tableId && o.at.on === j.at.on && !(o.rect.r1 < below.r0 || o.rect.r0 > below.r1 || o.rect.c1 < below.c0 || o.rect.c0 > below.c1))
  if (!busyCell && !busyTable) return []
  const plan = planShift(doc, j.at.on, 'row', j.rect.r1 + 1, rows)
  return plan.ok ? plan.patches : []
}
