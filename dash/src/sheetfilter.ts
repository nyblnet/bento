// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A FILTER ON A SPREADSHEET, for everybody (DECISIONS 2026-12-26). A dataset has its own (filter.ts, store.order).
//
// THE FORMAT. Optional fields of a spreadsheet:
//
//     filter?: { ref?: 'A1:F200', n: 1 }          the range, its first row being the headers
//     'filterBy:<id>'?: { n: 1, c: 2, where: {op…}, hidden: [[4, 9], [12, 12]] }
//
// One field for each filtered column: its condition TOGETHER WITH the rows that it hid when it was applied. A row
// is hidden when any column hides it. So two people who filter by different columns at the same moment both have
// their way, and no merge can make a condition and its rows disagree. `c` and `hidden` are 0-based and inclusive, as
// in `merges` and `rowOutline`; they go along with their column and rows (addresses.ts).
//
// WHAT IS STORED COUNTS. Rows are worked out when somebody applies a filter, as in Excel, and not at every edit:
// everybody hides the same rows, whatever their language or clock, and none goes away under the person who types in
// it. "Apply again" works them out anew. Rows hidden by hand are another field (outline.ts), and stay it.
//
// `n` says which filter a condition belongs to. Taking a filter off leaves the number behind, so a condition that
// somebody set at that moment belongs to nothing: off wins. Two for one column (set at the same moment): the one
// whose id comes later counts for everybody, and the other is there again when that one is undone.
//
// ADDITIVE (PLATFORM §3): an older dash shows every row and keeps the fields. Readers check on every read and never
// repair what is stored.

import { formatRef, parseRange, rewriteFormulaRefs } from './a1.ts'
import { buildOrder, fromPredicate, toPredicate, type Predicate } from './filter.ts'
import { mergesOf } from './merge.ts'
import type { CanvasCell, CanvasSheet, DashDoc, StoredPredicate } from './model.ts'
import { outlineOf, runAt, type Runs } from './outline.ts'
import type { Patch } from './store.ts'

export const FILTER = 'filter', FILTER_BY = 'filterBy:'
/** What is filtered: headers in row `r0`, the rows after it to `r1`. */
export interface FilterBox { r0: number; c0: number; r1: number; c1: number }
/** `old`: its rows show because a dash without filters had changed the workbook. */
export interface ColumnCondition { key: string; c: number; where: StoredPredicate; hidden: Runs; old?: true }
export interface SheetFilter extends FilterBox { n: number; by: ColumnCondition[] }

type Fields = Record<string, unknown>
const isObj = (v: unknown): v is Fields => !!v && typeof v === 'object' && !Array.isArray(v)
const isN = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
/** Who may only read can filter for themselves: other fields for this sheet, on this screen. They are in no file and no edit. */
const own = new WeakMap<object, Fields>()
const fields = (sheet: Pick<CanvasSheet, 'cells'>): Fields => own.get(sheet) ?? (sheet as unknown as Fields)
const numberOf = (sheet: Fields): number => { const f = sheet[FILTER]; return isObj(f) && isN(f.n) ? f.n : 0 }

/** The last reading, by what it was read from: the grid asks for every row that it draws. */
const READ = new WeakMap<object, { of: unknown[]; filter: SheetFilter | null; hidden: Runs; all: Runs }>()
const NONE: Runs = []

function read(sheet: Pick<CanvasSheet, 'cells'>): { filter: SheetFilter | null; hidden: Runs; all: Runs } {
  const s = fields(sheet), keys = isObj(s[FILTER]) ? Object.keys(s).filter((k) => k.startsWith(FILTER_BY)) : [], byHand = outlineOf(sheet as CanvasSheet, 'rows').hidden
  if (!isObj(s[FILTER])) return { filter: null, hidden: NONE, all: byHand }
  const of = [s[FILTER], byHand, ...keys.flatMap((k) => [k, s[k]])], had = READ.get(sheet)
  if (had && had.of.length === of.length && had.of.every((v, i) => v === of[i])) return had
  keys.sort()
  const f = s[FILTER], n = numberOf(s), r = typeof f.ref === 'string' ? parseRange(f.ref) : null
  let filter: SheetFilter | null = null
  if (r && r.to.row >= r.from.row && r.to.col >= r.from.col) {
    const by = new Map<number, ColumnCondition>()
    for (const key of keys) {
      const e = s[key]
      if (!isObj(e) || e.n !== n || !isN(e.c) || e.c < r.from.col || e.c > r.to.col || !isObj(e.where)) continue
      by.set(e.c, { key, c: e.c, where: e.where as StoredPredicate, hidden: inside(outlineOf({ rowOutline: { hidden: e.hidden as Array<[number, number]> } }, 'rows').hidden, r.from.row + 1, r.to.row), ...(e.old === 1 ? { old: true as const } : {}) })
    }
    filter = { r0: r.from.row, c0: r.from.col, r1: r.to.row, c1: r.to.col, n, by: [...by.values()].sort((a, b) => a.c - b.c) }
  }
  const hidden = filter ? together(filter.by.map((b) => b.hidden)) : NONE
  const got = { of, filter, hidden, all: together([byHand, hidden]) }
  READ.set(sheet, got)
  return got
}
const inside = (runs: Runs, lo: number, hi: number): Runs => (runs.every(([a, b]) => a >= lo && b <= hi) ? runs : runs.flatMap(([a, b, l]): Runs => (b < lo || a > hi ? [] : [[Math.max(a, lo), Math.min(b, hi), l]])))
/** Every row that one of them has. */
function together(lists: Runs[]): Runs {
  const some = lists.filter((l) => l.length)
  if (some.length < 2) return some[0] ?? NONE
  const out: Runs = []
  for (const [a, b] of some.flat().sort((x, y) => x[0] - y[0])) {
    const p = out[out.length - 1]
    if (p && a <= p[1] + 1) p[1] = Math.max(p[1], b); else out.push([a, b, 1])
  }
  return out
}

/** The filter on this spreadsheet, or null. Never throws. Not to be written to. */
export const filterOf = (sheet: Pick<CanvasSheet, 'cells'>): SheetFilter | null => read(sheet).filter
/** The rows that the filter hides. */
export const filteredOut = (sheet: Pick<CanvasSheet, 'cells'>): Runs => read(sheet).hidden
/** The rows that do not show: hidden by hand, folded away in a group, or filtered out. */
export const hiddenRows = (sheet: Pick<CanvasSheet, 'cells'> | undefined): Runs => (sheet ? read(sheet).all : NONE)
/** Is this a field of a filter? */
export const isFilterKey = (k: string): boolean => k === FILTER || k.startsWith(FILTER_BY)

/** This reader's own filter on this sheet, or null for the author's. */
export const ownFilter = (sheet: object): Fields | null => own.get(sheet) ?? null
export function setOwnFilter(sheet: object, f: Fields | null): void { if (f) own.set(sheet, f); else own.delete(sheet); READ.delete(sheet) }
/** The fields after an edit of a filter, for somebody who may not make one. */
export function filterAfter(sheet: CanvasSheet, p: Patch): Fields {
  const out = Object.fromEntries(Object.entries(fields(sheet)).filter(([k]) => isFilterKey(k)))
  if (p.op === 'setSheetProps') { Object.assign(out, p.props); for (const k of p.drop ?? []) delete out[k] }
  return out
}

// --- edits: each is one patch, so one undo, or null when there is nothing to do ------------

/** What a cell shows, worked out where it is a formula (the caller has it, calc.ts). */
export type ValueAt = (row: number, col: number) => unknown

const say = (sheet: CanvasSheet, props: Fields, drop: string[]): Patch => ({ op: 'setSheetProps', sheet: sheet.id, props, ...(drop.length ? { drop } : {}) })
const stored = (runs: Runs): Array<[number, number]> => runs.map(([a, b]) => [a, b])
const refOf = (b: FilterBox): string => `${formatRef({ row: b.r0, col: b.c0, absRow: false, absCol: false })}:${formatRef({ row: b.r1, col: b.c1, absRow: false, absCol: false })}`
const conditions = (sheet: CanvasSheet): string[] => Object.keys(fields(sheet)).filter((k) => k.startsWith(FILTER_BY))

/** Rows written right below the range since: they are in it when it is applied, as in Excel. */
function grown(sheet: CanvasSheet, b: FilterBox): number {
  const rows = new Set<number>()
  for (const [k, c] of Object.entries(sheet.cells)) {
    const m = /^([A-Z]{1,3})([1-9]\d*)$/.exec(k)
    if (!m || !c || (c.v === undefined && c.f === undefined) || Number(m[2]) - 1 <= b.r1) continue
    let col = 0
    for (const x of m[1]) col = col * 26 + x.charCodeAt(0) - 64
    if (col - 1 >= b.c0 && col - 1 <= b.c1) rows.add(Number(m[2]) - 1)
  }
  let r1 = b.r1
  while (rows.has(r1 + 1)) r1++
  return r1
}

/** the last row with a cell in it, or -1 */
function lastWritten(sheet: Pick<CanvasSheet, 'cells'>): number {
  let end = 0
  for (const k of Object.keys(sheet.cells)) { const r = Number(/\d+$/.exec(k)?.[0]); if (r > end) end = r }
  return end - 1
}

/** The rows of the range that a condition hides now. One that this build does not know hides what it hid. */
function out(sheet: CanvasSheet, b: FilterBox, c: number, where: StoredPredicate, valueAt: ValueAt, was: Runs = NONE): Runs {
  const pred = toPredicate(where)
  if (!pred) return was
  // (a filter on whole columns: below the last cell that is written they are all alike, so one of them is asked)
  const n = Math.min(b.r1, Math.max(b.r0 + 1, lastWritten(sheet) + 1)) - b.r0, keep = new Uint8Array(Math.max(0, n)), runs: Runs = []
  for (const i of buildOrder(n, (_c, i) => valueAt(b.r0 + 1 + i, c), [{ col: 'c', pred }], [])) keep[i] = 1
  for (let i = 0; i < n; i++) {
    if (keep[i]) continue
    const p = runs[runs.length - 1], row = b.r0 + 1 + i
    if (p && p[1] === row - 1) p[1] = row; else runs.push([row, row, 1])
  }
  // (the row after the last one that is written was among them: the rest is as it is)
  if (b.r0 + n < b.r1 && !keep[n - 1]) runs[runs.length - 1][1] = b.r1
  return runs
}

/** Filter this range from now on: headers in its first row, every row shows. */
export function planFilterOn(sheet: CanvasSheet, box: FilterBox): Patch {
  return say(sheet, { [FILTER]: { ref: refOf(box), n: numberOf(fields(sheet)) + 1 } }, conditions(sheet))
}
/** Take the filter off: every row shows that is not hidden by hand. */
export function planFilterOff(sheet: CanvasSheet): Patch | null {
  return filterOf(sheet) ? say(sheet, { [FILTER]: { n: numberOf(fields(sheet)) } }, conditions(sheet)) : null
}

/** Higher than every one that is here: who knew of a condition comes after it, whatever the clock of a computer says. Of two
 *  that did not know of each other, chance decides, for everybody the same. */
function newId(sheet: CanvasSheet): string {
  const last = conditions(sheet).reduce((n, k) => { const m = /^([0-9a-z]{4})-/.exec(k.slice(FILTER_BY.length)); return m ? Math.max(n, parseInt(m[1], 36)) : n }, 0)
  return `${Math.min(last + 1, 36 ** 4 - 1).toString(36).padStart(4, '0')}-${Math.random().toString(36).slice(2, 9)}`
}

// --- who wrote this file last? -------------------------------------------------------------
// A dash that does not know filters keeps the fields and moves nothing in them: after it has put a row in, others
// would be hidden. So a file with a filter says when it was last changed by one that does (`DashDoc.fits`, in files
// only). Changed since, or not said at all: nobody can tell whether the rows are still the ones that were hidden.

const filtered = (doc: DashDoc): CanvasSheet[] => doc.sheets.filter((s): s is CanvasSheet => s.kind === 'canvas' && filteredOut(s).length > 0)
/** …into a copy that is about to be written. */
export function stampFits(doc: DashDoc): void { if (filtered(doc).length) doc.fits = doc.modified ?? ''; else delete doc.fits }
/** On opening a file: the edits that show every row where that is so; the conditions stay. */
export function planUnfit(doc: DashDoc): Patch[] {
  return doc.fits === (doc.modified ?? '') ? [] : filtered(doc).map((s) => say(s, Object.fromEntries(filterOf(s)!.by.map((b) => [b.key, { ...(fields(s)[b.key] as Fields), hidden: [], old: 1 }])), []))
}
/** …and in a workbook that takes the place of this one, before it is there: a backup, a version from the history, a file. One
 *  made here says nothing about it (`fits` is only in what is written), and is as it is. */
export function showUnfit(doc: DashDoc): void {
  if (doc.fits === undefined) return
  for (const p of planUnfit(doc)) if (p.op === 'setSheetProps') Object.assign(doc.sheets.find((s) => s.id === p.sheet)!, p.props)
  delete doc.fits
}

/** Show only the rows whose cell in this column is so; `null` takes the column's condition away. */
export function planCondition(sheet: CanvasSheet, c: number, pred: Predicate | null, valueAt: ValueAt): Patch | null {
  const f = filterOf(sheet)
  if (!f || c < f.c0 || c > f.c1) return null
  // (one of two that were set at the same moment, too)
  const drop = conditions(sheet).filter((k) => isObj(fields(sheet)[k]) && (fields(sheet)[k] as Fields).c === c)
  if (!pred) return drop.length ? say(sheet, {}, drop) : null
  const box = { ...f, r1: grown(sheet, f) }, where = fromPredicate(pred)
  return say(sheet, { ...(box.r1 > f.r1 ? { [FILTER]: { ...(fields(sheet)[FILTER] as Fields), ref: refOf(box) } } : {}), [`${FILTER_BY}${newId(sheet)}`]: { n: f.n, c, where, hidden: stored(out(sheet, box, c, where, valueAt)) } }, drop)
}

/** Every condition once more, on what the cells say now. Null when the same rows are hidden. */
export function planReapply(sheet: CanvasSheet, valueAt: ValueAt): Patch | null {
  const f = filterOf(sheet)
  if (!f?.by.length) return null
  const box = { ...f, r1: grown(sheet, f) }, props: Fields = box.r1 > f.r1 ? { [FILTER]: { ...(fields(sheet)[FILTER] as Fields), ref: refOf(box) } } : {}
  for (const b of f.by) {
    const now = out(sheet, box, b.c, b.where, valueAt, b.hidden)
    if (b.old || JSON.stringify(now) !== JSON.stringify(b.hidden)) { const { old: _, ...rest } = fields(sheet)[b.key] as Fields; props[b.key] = { ...rest, hidden: stored(now) } }
  }
  return Object.keys(props).length ? say(sheet, props, []) : null
}

/** Let this row show, for everybody, whatever its conditions say, until the filter is applied again. */
export function planShowRow(sheet: CanvasSheet, row: number): Patch | null {
  const f = filterOf(sheet), props: Fields = {}
  for (const b of f?.by ?? []) if (runAt(b.hidden, row)) props[b.key] = { ...(fields(sheet)[b.key] as Fields), hidden: stored(b.hidden.flatMap(([a, z, l]): Runs => (row < a || row > z ? [[a, z, l]] : [...(row > a ? [[a, row - 1, l] as Runs[number]] : []), ...(row < z ? [[row + 1, z, l] as Runs[number]] : [])]))) }
  return Object.keys(props).length ? say(sheet, props, []) : null
}

// --- editing with rows filtered out --------------------------------------------------------
// As in Excel: copying, clearing, filling, colouring and deleting rows leave alone what a FILTER hides. Pasting a block goes
// into the rows as they lie, and says how many cells do not show. (Rows hidden by hand or folded away are in all of it.)

/** The rows from `top` to `bottom` that the filter does not hide, as blocks. */
export function unfiltered(sheet: Pick<CanvasSheet, 'cells'>, top: number, bottom: number): Array<[number, number]> {
  const all: Array<[number, number]> = []
  let at = top
  for (const [a, b] of filteredOut(sheet)) {
    if (b < at) continue
    if (a > bottom) break
    if (a > at) all.push([at, a - 1])
    at = b + 1
  }
  if (at <= bottom) all.push([at, bottom])
  return all
}
/** How many rows of the range there are, and how many of them show. */
export function countShown(sheet: Pick<CanvasSheet, 'cells'>): { shown: number; all: number } | null {
  const f = filterOf(sheet)
  if (!f) return null
  const all = Math.min(f.r1, lastWritten(sheet)) - f.r0, out = filteredOut(sheet).reduce((n, [a, b]) => n + Math.max(0, Math.min(b, f.r0 + all) - a + 1), 0)
  return { shown: Math.max(0, all - out), all: Math.max(0, all) }
}

export type SortRefusal = 'merged' | 'table' | 'spill' | null
/**
 * Sort the rows of the range that SHOW by one column: the cells of each go to another row that shows, and hidden rows, by
 * whatever they are hidden, stay where they are (Excel). A formula goes along as if it were copied there. `null`: they are
 * in this order already.
 */
export function planSort(sheet: CanvasSheet, c: number, dir: 'asc' | 'desc', valueAt: ValueAt, blocked?: (box: FilterBox) => SortRefusal): { patch: Patch | null; refusal: SortRefusal } {
  const f = filterOf(sheet), hid = hiddenRows(sheet)
  if (!f || c < f.c0 || c > f.c1) return { patch: null, refusal: null }
  const box = { ...f, r1: grown(sheet, f) }
  if (mergesOf(sheet).some((m) => m.r1 > box.r0 && m.r0 <= box.r1 && m.c1 >= box.c0 && m.c0 <= box.c1)) return { patch: null, refusal: 'merged' }
  const why = blocked?.(box)
  if (why) return { patch: null, refusal: why }
  const rows: number[] = []
  for (let r = box.r0 + 1, end = Math.min(box.r1, lastWritten(sheet)); r <= end; r++) if (!runAt(hid, r)) rows.push(r)
  const order = buildOrder(rows.length, (_c, i) => valueAt(rows[i], c), [], [{ col: 'c', dir }]), cells: Record<string, CanvasCell | null> = {}
  order.forEach((from, to) => {
    if (from === to) return
    for (let k = box.c0; k <= box.c1; k++) {
      const key = nameOf(rows[to], k), cell = sheet.cells[nameOf(rows[from], k)]
      if (cell) cells[key] = typeof cell.f === 'string' ? { ...cell, f: moved(cell.f, rows[to] - rows[from]) } : { ...cell }
      else if (sheet.cells[key]) cells[key] = null
    }
  })
  if (!Object.keys(cells).length) return { patch: null, refusal: null }
  return { patch: { op: 'setCanvasCells', sheet: sheet.id, cells }, refusal: null }
}
const moved = (f: string, by: number): string => (f.startsWith('=') ? `=${rewriteFormulaRefs(f.slice(1), by, 0)}` : f)
const nameOf = (row: number, col: number): string => formatRef({ row, col, absRow: false, absCol: false })
