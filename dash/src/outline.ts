// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// GROUP ROWS AND COLUMNS — Excel's Data ▸ Group / Outline, on the spreadsheet
// kind.
//
// THE FORMAT. Two optional sheet fields on `CanvasSheet`, one per axis:
//
//     rowOutline?: { levels?: [first, last, level][], hidden?: [first, last][],
//                    collapsed?: number[] }
//     colOutline?: (the same, over columns)
//
// Indices are 0-based and inclusive — the grid's own row and column numbers,
// as `merges` spells them. `levels` and `hidden` are RUN-LENGTH: grouping a
// hundred thousand rows is one entry, not a hundred thousand. `level` is 1..7
// (Excel's limit; absent = 0). `collapsed` is the list of SUMMARY indices — the
// row just below / the column just right of a collapsed group — which is
// exactly where Excel's own `collapsed="1"` attribute sits, so the xlsx codec at
// the foot of this file is a straight copy both ways.
//
// WHY THE COLLAPSED LIST IS STORED AT ALL. What the reader SEES is `hidden`;
// the +/− button is "+" when its whole group is hidden. But expanding an outer
// group must leave an inner group that was collapsed still collapsed — which
// "all hidden" cannot tell apart once the outer group has hidden everything.
// Excel keeps the flag for the same reason.
//
// ADDITIVE (PLATFORM §3). Absent means no outline. An older dash ignores both
// fields — it shows every row, the collapsed ones included, which loses
// nothing — and round-trips them untouched through the open index signature.
// Readers validate on every read and never repair the stored value; writers
// spread the stored object so an unknown key a newer build adds survives.
//
// SYNC. Written through `setSheetProps`, so each axis is ONE last-writer-wins
// register per sheet — the bargain `merges`, `validations` and `condfmt` make.
// Two people grouping ROWS of one sheet at the same instant keep one outline;
// rows against columns never collide. No new patch op and no crdt.ts change.
//
// EVERY FUNCTION HERE IS A PATCH FACTORY, as rowcol.ts's are: it reads a sheet
// and returns what the store should commit, or `null` when there is nothing to
// do. The store's inverse is the undo.

import type { CanvasSheet } from './model.ts'
import type { Patch } from './store.ts'

export type Axis = 'rows' | 'cols'

/** Excel's nesting limit — "outline levels: 8" in its spec counts level 0. */
export const MAX_LEVEL = 7
const LIMIT: Record<Axis, number> = { rows: 1_048_576, cols: 16_384 }
const FIELD: Record<Axis, 'rowOutline' | 'colOutline'> = { rows: 'rowOutline', cols: 'colOutline' }

export interface Outline {
  levels?: Array<[number, number, number]>
  hidden?: Array<[number, number]>
  collapsed?: number[]
  [extra: string]: unknown
}

/** One group: a maximal span whose level is at least `level`. */
export interface Group { level: number; first: number; last: number }

/** A run list with a value per run — the one shape every operation below uses. */
export type Runs = Array<[number, number, number]>

const isIdx = (v: unknown, axis: Axis): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < LIMIT[axis]

// --- reading ----------------------------------------------------------------

/**
 * Sorted, disjoint, merged. Overlaps are resolved by the EARLIER entry (the
 * same rule `mergesOf` keeps), so a hostile file cannot make two readers
 * disagree about which level a row has.
 */
function normalize(runs: Runs): Runs {
  const sorted = runs.filter((r) => r[2] > 0 && r[0] <= r[1]).map((r) => [...r] as [number, number, number])
  sorted.sort((a, b) => a[0] - b[0])
  const out: Runs = []
  for (const r of sorted) {
    const prev = out[out.length - 1]
    if (prev && r[0] <= prev[1]) {
      if (r[1] <= prev[1]) continue
      r[0] = prev[1] + 1
    }
    if (prev && prev[1] + 1 === r[0] && prev[2] === r[2]) prev[1] = r[1]
    else out.push(r)
  }
  return out
}

function readRuns(raw: unknown, axis: Axis, withLevel: boolean): Runs {
  if (!Array.isArray(raw)) return []
  const out: Runs = []
  for (const e of raw) {
    if (!Array.isArray(e)) continue
    const [a, b] = e
    if (!isIdx(a, axis) || !isIdx(b, axis) || b < a) continue
    if (withLevel) {
      const l = e[2]
      if (typeof l !== 'number' || !Number.isInteger(l) || l < 1 || l > MAX_LEVEL) continue
      out.push([a, b, l])
    } else out.push([a, b, 1])
  }
  return normalize(out)
}

/** One axis's validated outline. Shared between readers: never write to it. */
export interface OutlineState { levels: Runs; hidden: Runs; collapsed: Set<number> }

/**
 * The last reading of each stored outline. Validating means sorting every run,
 * and the grid asks once per COLUMN on every scroll: 8,000 runs took 18 s a
 * paint. An outline is written whole (`setSheetProps`), so the stored object's
 * identity, and its three lists', says whether the reading still stands.
 */
const READ = new WeakMap<object, { of: unknown[]; axis: Axis; state: OutlineState }>()

/** The validated outline of one axis. Never throws, never repairs the stored value. */
export function outlineOf(sheet: Pick<CanvasSheet, 'rowOutline' | 'colOutline'> | undefined, axis: Axis): OutlineState {
  const raw = (sheet as Record<string, unknown> | undefined)?.[FIELD[axis]] as Outline | undefined
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { levels: [], hidden: [], collapsed: new Set() }
  const of = [raw.levels, raw.hidden, raw.collapsed]
  const had = READ.get(raw)
  if (had && had.axis === axis && had.of.every((v, i) => v === of[i])) return had.state
  const collapsed = new Set<number>()
  if (Array.isArray(raw.collapsed)) for (const v of raw.collapsed) if (isIdx(v, axis)) collapsed.add(v)
  const state: OutlineState = {
    levels: readRuns(raw.levels, axis, true),
    hidden: readRuns(raw.hidden, axis, false),
    collapsed,
  }
  READ.set(raw, { of, axis, state })
  return state
}

/** The value of `runs` at `i` (0 where no run covers it). Binary search. */
export function runAt(runs: Runs, i: number): number {
  let lo = 0
  let hi = runs.length
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (runs[m][1] < i) lo = m + 1
    else hi = m
  }
  return lo < runs.length && runs[lo][0] <= i ? runs[lo][2] : 0
}

/**
 * The first index at or past `i`, going `d`, that no run covers — or -1 when
 * the runs reach the end of the axis. One step per run, not per row.
 */
export function visibleFrom(runs: Runs, i: number, d: 1 | -1, axis: Axis): number {
  let lo = 0
  let hi = runs.length
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (runs[m][1] < i) lo = m + 1
    else hi = m
  }
  let at = i
  for (let k = lo; k >= 0 && k < runs.length && runs[k][0] <= at && at <= runs[k][1]; k += d) {
    at = d > 0 ? runs[k][1] + 1 : runs[k][0] - 1
  }
  return at < 0 || at >= LIMIT[axis] ? -1 : at
}

/** How many indexes from 0 it takes to show `n` visible ones. */
export function spanShowing(runs: Runs, n: number, axis: Axis): number {
  let end = n
  for (const [a, b] of runs) {
    if (a >= end) break
    end += b - a + 1
  }
  return Math.min(LIMIT[axis], end)
}

/** Is index `i` of this axis hidden? */
export const isHidden = (sheet: CanvasSheet | undefined, axis: Axis, i: number): boolean =>
  runAt(outlineOf(sheet, axis).hidden, i) > 0

/** The deepest level on this axis — 0 when there is no outline. */
export const maxLevel = (levels: Runs): number => levels.reduce((m, r) => Math.max(m, r[2]), 0)

/**
 * Every group, outermost first: for each level L, the maximal spans whose
 * level is at least L. Two adjacent level-1 groups that touch are ONE group —
 * Excel draws them as one bracket too; a gap row is what separates them.
 */
export function groupsOf(levels: Runs): Group[] {
  const out: Group[] = []
  const top = maxLevel(levels)
  for (let L = 1; L <= top; L++) {
    let cur: Group | null = null
    for (const [a, b, v] of levels) {
      if (v < L) { if (cur) { out.push(cur); cur = null } continue }
      if (cur && cur.last + 1 === a) cur.last = b
      else { if (cur) out.push(cur); cur = { level: L, first: a, last: b } }
    }
    if (cur) out.push(cur)
  }
  return out
}

/** Is every index of the span hidden? */
function allHidden(hidden: Runs, a: number, b: number): boolean {
  let i = a
  for (const [x, y] of hidden) {
    if (y < i) continue
    if (x > i) return false
    i = y + 1
    if (i > b) return true
  }
  return i > b
}

/** A group is shown collapsed when every row (column) of it is hidden. */
export const isCollapsed = (hidden: Runs, g: Group): boolean => allHidden(hidden, g.first, g.last)

// --- run arithmetic -----------------------------------------------------------

/** Rewrite `runs` over [a, b] with `fn(old) → new`. Everything outside is kept. */
function paint(runs: Runs, a: number, b: number, fn: (v: number) => number): Runs {
  const cuts = new Set<number>([a, b + 1])
  for (const [x, y] of runs) { cuts.add(x); cuts.add(y + 1) }
  const pts = [...cuts].sort((p, q) => p - q)
  const out: Runs = []
  for (let k = 0; k + 1 < pts.length; k++) {
    const x = pts[k]
    const y = pts[k + 1] - 1
    const old = runAt(runs, x)
    const v = x >= a && y <= b ? fn(old) : old
    if (v > 0) out.push([x, y, v])
  }
  return normalize(out)
}

// --- writing ----------------------------------------------------------------

interface State { levels: Runs; hidden: Runs; collapsed: Set<number> }

/**
 * The patch that stores `next` for this axis, or null if nothing changed.
 * Keeps every key it does not know (spread first), and drops the field outright
 * when the outline is empty — absent and `{}` say the same thing, and only one
 * of them is the file before anybody grouped anything.
 */
function write(sheet: CanvasSheet, axis: Axis, next: State): Patch | null {
  const field = FIELD[axis]
  const raw = (sheet as Record<string, unknown>)[field]
  const base: Record<string, unknown> = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {}
  // tidy: a collapsed flag only means something under a group that is hidden
  const groups = groupsOf(next.levels)
  const keep = [...next.collapsed].filter((s) =>
    groups.some((g) => g.last + 1 === s && isCollapsed(next.hidden, g))).sort((p, q) => p - q)
  delete base.levels; delete base.hidden; delete base.collapsed
  if (next.levels.length) base.levels = next.levels.map((r) => [r[0], r[1], r[2]])
  if (next.hidden.length) base.hidden = next.hidden.map((r) => [r[0], r[1]])
  if (keep.length) base.collapsed = keep
  const empty = !Object.keys(base).length
  if (raw === undefined) return empty ? null : { op: 'setSheetProps', sheet: sheet.id, props: { [field]: base } }
  if (JSON.stringify(base) === JSON.stringify(raw)) return null
  if (empty) return { op: 'setSheetProps', sheet: sheet.id, props: {}, drop: [field] }
  return { op: 'setSheetProps', sheet: sheet.id, props: { [field]: base } }
}

/** Why a group gesture did nothing — a sentence the caller translates. */
export type OutlineRefusal = 'too-deep' | 'not-grouped' | null

/**
 * Data ▸ Group over [first, last]: every index in the span goes one level
 * deeper. Refuses (Excel does too) when any of them is already at level 7.
 */
export function planGroup(sheet: CanvasSheet, axis: Axis, first: number, last: number):
  { patch: Patch | null; refusal: OutlineRefusal } {
  const [a, b] = span(axis, first, last)
  const st = outlineOf(sheet, axis)
  if (st.levels.some(([x, y, v]) => y >= a && x <= b && v >= MAX_LEVEL)) return { patch: null, refusal: 'too-deep' }
  const levels = paint(st.levels, a, b, (v) => v + 1)
  return { patch: write(sheet, axis, { ...st, levels }), refusal: null }
}

/**
 * Data ▸ Ungroup over [first, last]: every index in the span comes up a level.
 * What was hidden by a collapse inside the span is SHOWN — Excel unhides an
 * ungrouped collapsed group rather than leaving rows nobody can reach.
 */
export function planUngroup(sheet: CanvasSheet, axis: Axis, first: number, last: number):
  { patch: Patch | null; refusal: OutlineRefusal } {
  const [a, b] = span(axis, first, last)
  const st = outlineOf(sheet, axis)
  if (!st.levels.some(([x, y]) => y >= a && x <= b)) return { patch: null, refusal: 'not-grouped' }
  const levels = paint(st.levels, a, b, (v) => Math.max(0, v - 1))
  let hidden = st.hidden
  for (const [x, y] of st.levels) {
    const lo = Math.max(x, a)
    const hi = Math.min(y, b)
    if (lo <= hi) hidden = paint(hidden, lo, hi, () => 0)
  }
  return { patch: write(sheet, axis, { levels, hidden, collapsed: st.collapsed }), refusal: null }
}

/** Hide the rows (columns) of a span, grouped or not: Excel's Hide. Null when it would
 *  leave none to see, or they are hidden already. */
export function planHide(sheet: CanvasSheet, axis: Axis, blocks: Array<[number, number]>): Patch | null {
  const had = outlineOf(sheet, axis).hidden
  const hide = blocks.map(([a, b]) => span(axis, a, b)).filter(([a, b]) => !(a === 0 && b === LIMIT[axis] - 1) && !had.some(([x, y]) => x <= a && y >= b))
  return hide.length ? { op: 'hideLines', sheet: sheet.id, axis: axis === 'rows' ? 'row' : 'col', hide } : null
}
export function hiddenAt(sheet: CanvasSheet, axis: Axis, first: number, last: number): Array<[number, number]> {
  const [a, b] = span(axis, first, last)
  return outlineOf(sheet, axis).hidden.filter(([x, y]) => y >= a - 1 && x <= b + 1).map(([x, y]) => [x, y])
}
/** …and show them. A group that is all shown again is open. */
export function planUnhide(sheet: CanvasSheet, axis: Axis, blocks: Array<[number, number]>): Patch | null {
  const runs = blocks.flatMap(([a, b]) => hiddenAt(sheet, axis, a, b))
  return runs.length ? { op: 'hideLines', sheet: sheet.id, axis: axis === 'rows' ? 'row' : 'col', show: runs } : null
}

/**
 * Hiding and showing rows is ONE EDIT PER ROW in a live workbook, so that two people who
 * hide different rows at the same moment both have their way; the field in the file is
 * the same one. Groups stay one list (the header says why).
 */
export interface HideLines { op: 'hideLines'; sheet: string; axis: 'row' | 'col'; hide?: Array<[number, number]>; show?: Array<[number, number]> }

/** Paint `hide` and `show` onto the sheet; returns what takes back exactly what changed. */
export function applyHide(sheet: CanvasSheet, p: Pick<HideLines, 'axis' | 'hide' | 'show'>): HideLines {
  const axis: Axis = p.axis === 'row' ? 'rows' : 'cols', field = FIELD[axis]
  const was = outlineOf(sheet, axis).hidden, back: HideLines = { op: 'hideLines', sheet: sheet.id, axis: p.axis }
  const good = (l?: Array<[number, number]>): Runs => normalize((l ?? []).filter(([a, b]) => isIdx(a, axis) && isIdx(b, axis) && a <= b).map(([a, b]) => [a, b, 1]))
  const hide = good(p.hide), show = good(p.show), list: Runs = []
  const cuts = [...new Set([was, hide, show].flatMap((l) => l.flatMap(([a, b]) => [a, b + 1])))].sort((a, b) => a - b)
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i], b = cuts[i + 1] - 1, old = runAt(was, a), v = runAt(show, a) ? 0 : runAt(hide, a) || old
    if (v) list.push([a, b, 1])
    if (v !== old) (v ? (back.show ??= []) : (back.hide ??= [])).push([a, b])
  }
  const now = normalize(list)
  if (!back.hide && !back.show) return back
  const raw = (sheet as Record<string, unknown>)[field]
  const next: Record<string, unknown> = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {}
  if (now.length) next.hidden = now.map((r) => [r[0], r[1]]); else delete next.hidden
  if (Object.keys(next).length) (sheet as Record<string, unknown>)[field] = next
  else delete (sheet as Record<string, unknown>)[field]
  return back
}

/** Collapse one group: hide it, flag its summary. */
export function planCollapse(sheet: CanvasSheet, axis: Axis, g: Group): Patch | null {
  const st = outlineOf(sheet, axis)
  const hidden = paint(st.hidden, g.first, g.last, () => 1)
  const collapsed = new Set(st.collapsed).add(g.last + 1)
  return write(sheet, axis, { levels: st.levels, hidden, collapsed })
}

/**
 * Expand one group: show it — except any group nested inside it that is
 * itself collapsed, which stays collapsed, as it does in Excel.
 */
export function planExpand(sheet: CanvasSheet, axis: Axis, g: Group): Patch | null {
  const st = outlineOf(sheet, axis)
  const collapsed = new Set(st.collapsed)
  collapsed.delete(g.last + 1)
  let hidden = paint(st.hidden, g.first, g.last, () => 0)
  for (const inner of groupsOf(st.levels)) {
    if (inner.level <= g.level || inner.first < g.first || inner.last > g.last) continue
    if (inner.last === g.last) continue // shares the summary: one flag, now cleared
    if (collapsed.has(inner.last + 1)) hidden = paint(hidden, inner.first, inner.last, () => 1)
  }
  return write(sheet, axis, { levels: st.levels, hidden, collapsed })
}

/** The +/− button: collapse an open group, expand a closed one. */
export function planToggle(sheet: CanvasSheet, axis: Axis, g: Group): Patch | null {
  const st = outlineOf(sheet, axis)
  return isCollapsed(st.hidden, g) ? planExpand(sheet, axis, g) : planCollapse(sheet, axis, g)
}

/**
 * The level buttons 1 2 3 …: show every index whose level is below `n`, hide
 * every one at `n` or deeper. `n = max + 1` shows everything. Rows hidden
 * OUTSIDE any group are left as they are.
 */
export function planShowLevel(sheet: CanvasSheet, axis: Axis, n: number): Patch | null {
  const st = outlineOf(sheet, axis)
  let hidden = st.hidden
  for (const [x, y, v] of st.levels) hidden = paint(hidden, x, y, () => (v >= n ? 1 : 0))
  const collapsed = new Set<number>()
  const summaries = new Set(groupsOf(st.levels).map((g) => g.last + 1))
  for (const s of st.collapsed) if (!summaries.has(s)) collapsed.add(s)
  for (const g of groupsOf(st.levels)) if (g.level >= n) collapsed.add(g.last + 1)
  return write(sheet, axis, { levels: st.levels, hidden, collapsed })
}

function span(axis: Axis, first: number, last: number): [number, number] {
  const lo = Math.max(0, Math.min(first, last))
  const hi = Math.min(LIMIT[axis] - 1, Math.max(first, last))
  return [lo, hi]
}

// --- structure: insert and delete --------------------------------------------

/**
 * The outline after inserting (`count > 0`) or deleting (`count < 0`) indices
 * at `at` on this axis — Excel's rule, for whatever inserts or deletes canvas
 * rows and columns (PR #1135's `gridshift.ts shiftCanvas` must call it, once
 * per axis it shifts, and commit the result with `setSheetProps`, as it must
 * `merge.ts shiftMerges`).
 *
 *   insert: everything at or after `at` moves down; an insert strictly INSIDE
 *           a run (after its first index) grows it — the new rows take the
 *           level of the row above them, as Excel's inserted rows do.
 *   delete: [at, at − count − 1] goes; runs are clipped and close up; a
 *           collapsed flag on a deleted summary goes with it.
 *
 * Takes and returns the RAW stored value so a caller can write it straight
 * back; unknown keys are kept. Returns `undefined` for "no outline left".
 */
export function shiftOutline(raw: unknown, axis: Axis, at: number, count: number): Outline | undefined {
  const st = outlineOf({ [FIELD[axis]]: raw } as unknown as CanvasSheet, axis)
  const shiftRuns = (runs: Runs): Runs => {
    const out: Runs = []
    for (const [a, b, v] of runs) {
      if (count > 0) {
        if (b < at) out.push([a, b, v])
        else if (a >= at) out.push([a + count, b + count, v])
        else out.push([a, b + count, v]) // a < at <= b: grows
      } else {
        const d0 = at
        const d1 = at - count - 1
        const n = -count
        if (b < d0) out.push([a, b, v])
        else if (a > d1) out.push([a - n, b - n, v])
        else {
          const keepA = a < d0 ? a : d0
          const keepB = b > d1 ? b - n : d0 - 1
          if (keepB >= keepA) out.push([keepA, keepB, v])
        }
      }
    }
    return normalize(out.filter(([a]) => a < LIMIT[axis]).map(([a, b, v]) => [a, Math.min(b, LIMIT[axis] - 1), v]))
  }
  const collapsed: number[] = []
  for (const s of st.collapsed) {
    if (count > 0) collapsed.push(s >= at ? s + count : s)
    else if (s < at) collapsed.push(s)
    else if (s > at - count - 1) collapsed.push(s + count)
  }
  const base: Record<string, unknown> = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {}
  delete base.levels; delete base.hidden; delete base.collapsed
  const levels = shiftRuns(st.levels)
  const hidden = shiftRuns(st.hidden)
  if (levels.length) base.levels = levels
  if (hidden.length) base.hidden = hidden.map(([a, b]) => [a, b])
  const valid = collapsed.filter((c) => c >= 0 && c < LIMIT[axis]).sort((p, q) => p - q)
  if (valid.length) base.collapsed = valid
  return Object.keys(base).length ? (base as Outline) : undefined
}

// --- .xlsx -------------------------------------------------------------------
//
// THE CODEC, BOTH WAYS. Excel writes the outline as attributes: `<row r="5"
// outlineLevel="1" hidden="1">`, `<row r="6" collapsed="1">`, `<col min="2"
// max="4" outlineLevel="1" hidden="1">`, and the deepest levels on
// `<sheetFormatPr outlineLevelRow outlineLevelCol>` (ECMA-376 Part 1 §18.3.1.73,
// §18.3.1.13, §18.3.1.81). Today an .xlsx worksheet lands as a DATASET and
// export writes datasets only, so these are what the spreadsheet-kind .xlsx
// path (PR #1259) calls — held by scripts/test-dash-outline.ts until then.

/** One `<row>` or `<col>` as read: 0-based index range plus the three attributes. */
export interface XlsxOutlineEntry { first: number; last: number; level?: number; hidden?: boolean; collapsed?: boolean }

/** Attributes read from a file → the stored outline (or undefined for none). */
export function outlineFromXlsx(axis: Axis, entries: readonly XlsxOutlineEntry[]): Outline | undefined {
  const levels: Runs = []
  const hidden: Runs = []
  const collapsed: number[] = []
  for (const e of entries) {
    if (!isIdx(e.first, axis) || !isIdx(e.last, axis) || e.last < e.first) continue
    const l = Math.trunc(Number(e.level ?? 0))
    if (l >= 1) levels.push([e.first, e.last, Math.min(MAX_LEVEL, l)])
    if (e.hidden) hidden.push([e.first, e.last, 1])
    if (e.collapsed) for (let i = e.first; i <= e.last && collapsed.length < 10_000; i++) collapsed.push(i)
  }
  const out: Outline = {}
  const lv = normalize(levels)
  const hd = normalize(hidden)
  if (lv.length) out.levels = lv
  if (hd.length) out.hidden = hd.map(([a, b]) => [a, b])
  if (collapsed.length) out.collapsed = [...new Set(collapsed)].sort((p, q) => p - q)
  return Object.keys(out).length ? out : undefined
}

/**
 * The stored outline → entries to write, one per maximal span of identical
 * attributes, 0-based. A writer turns each into `<row r=…>` (one per index) or
 * `<col min max>` and adds `outlineLevel`/`hidden`/`collapsed` attributes.
 */
export function outlineToXlsx(sheet: CanvasSheet, axis: Axis): XlsxOutlineEntry[] {
  const st = outlineOf(sheet, axis)
  const cuts = new Set<number>()
  for (const [a, b] of [...st.levels, ...st.hidden]) { cuts.add(a); cuts.add(b + 1) }
  for (const s of st.collapsed) { cuts.add(s); cuts.add(s + 1) }
  const pts = [...cuts].sort((p, q) => p - q)
  const out: XlsxOutlineEntry[] = []
  for (let k = 0; k + 1 < pts.length; k++) {
    const first = pts[k]
    const last = pts[k + 1] - 1
    const level = runAt(st.levels, first)
    const hid = runAt(st.hidden, first) > 0
    const col = st.collapsed.has(first)
    if (!level && !hid && !col) continue
    out.push({ first, last, ...(level ? { level } : {}), ...(hid ? { hidden: true } : {}), ...(col ? { collapsed: true } : {}) })
  }
  return out
}

/** The attribute string for one entry — `outlineLevel="2" hidden="1" collapsed="1"`. */
export const outlineAttrs = (e: XlsxOutlineEntry): string =>
  (e.level ? ` outlineLevel="${e.level}"` : '') + (e.hidden ? ' hidden="1"' : '') + (e.collapsed ? ' collapsed="1"' : '')

/** `<sheetFormatPr>`'s outline attributes — empty when there is no outline. */
export function sheetFormatPrOutline(sheet: CanvasSheet): string {
  const r = maxLevel(outlineOf(sheet, 'rows').levels)
  const c = maxLevel(outlineOf(sheet, 'cols').levels)
  return (r ? ` outlineLevelRow="${r}"` : '') + (c ? ` outlineLevelCol="${c}"` : '')
}
