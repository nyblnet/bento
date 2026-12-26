// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Charts drawn from a spreadsheet's CELLS: which cells, how they are read, where the
// chart sits. No DOM; the drawing is chart.ts's, the gestures are sheetchartui.ts's.
//
// THREE FIELDS PER CHART, on the sheet it sits on, each named with the chart's id:
//
//   chart:<id>      what it looks like: chart.ts's binding without its columns
//   chartData:<id>  the cells, as Excel keeps them: one reference per series, one for
//                   the labels. `on` = another sheet's id. Or `{ table }`, a table
//                   placed on the sheet, whose columns the look then names
//   chartAt:<id>    the cell its corner is in, the offset from it, and its size, in px
//
// Fields, not one list, because a sheet's fields are what the sync engine merges:
// two people adding charts keep both, and one can move a chart while the other
// retitles it. An older build keeps fields it does not know.
//
// THE NUMBERS ARE NEVER STORED. They are read from the cells at every draw, so a
// chart cannot be out of date. Cells that are gone leave `#REF!` in the reference and
// the chart says so; what is not a number is a gap, never a zero.

import { colToLetters, parseRef, REF_ERR, shiftRefsForInsert } from './a1.ts'
import { bindingFromSelection, dayOf, type ChartBinding } from './chart.ts'
import { isTemporalPattern } from './datetime.ts'
import { canvasShown } from './canvascell.ts'
import type { CanvasCell, CanvasSheet, Column, DashDoc, Sheet, TableSheet } from './model.ts'
import { outlineOf, runAt, type Runs } from './outline.ts'
import { hiddenRows } from './sheetfilter.ts'
import { readCell, type Patch } from './store.ts'
import { isUnsafeKey } from './sync/safekey.ts'
import { t } from './i18n.ts'

export interface Box { top: number; left: number; bottom: number; right: number }

export interface SeriesRef {
  id: string
  /** the cells of the numbers: `B2:B9`, or several, `B2:B4,B7:B9` */
  values: string
  /** the cell its name is in… */
  name?: string
  /** …or the name itself */
  text?: string
}
export interface CellsData { on?: string; cats?: string; series: SeriesRef[] }
export type ChartData = CellsData | { table: string }
export interface ChartAt { r: number; c: number; dx: number; dy: number; w: number; h: number }
/** `x` and `series` only beside `{ table }` */
export type ChartLook = Partial<ChartBinding> & Pick<ChartBinding, 'kind'>
export interface SheetChart { id: string; look: ChartLook; data: ChartData; at: ChartAt }

const LOOK = 'chart:', DATA = 'chartData:', AT = 'chartAt:'
export const DEFAULT_SIZE = { w: 480, h: 288 } // Excel's 5 by 3 inches
export const MIN_SIZE = { w: 120, h: 80 }
const MAX_PX = 4000
const MAX_SERIES = 255
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v) && !isUnsafeKey(v)
const num = (v: unknown, lo: number, hi: number, or: number): number =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or)

export const isTableData = (d: ChartData): d is { table: string } => 'table' in d

/** A file is untrusted: what is not a chart is not drawn, and is left in the file. */
function readData(v: unknown): ChartData | null {
  if (!isObj(v)) return null
  if (typeof v.table === 'string') return { table: v.table }
  if (!Array.isArray(v.series)) return null
  const series: SeriesRef[] = [], seen = new Set<string>()
  for (const s of v.series.slice(0, MAX_SERIES)) {
    if (!isObj(s) || !isId(s.id) || seen.has(s.id) || typeof s.values !== 'string') continue
    seen.add(s.id)
    series.push({ id: s.id, values: s.values, ...(typeof s.name === 'string' ? { name: s.name } : {}), ...(typeof s.text === 'string' ? { text: s.text } : {}) })
  }
  return { series, ...(typeof v.cats === 'string' ? { cats: v.cats } : {}), ...(typeof v.on === 'string' ? { on: v.on } : {}) }
}

/** The look with only what can be drawn and written: a title that was a number stopped
 *  every Excel export. */
function readLook(v: Record<string, unknown>): ChartLook {
  const out = { ...v } as Record<string, unknown>
  for (const [k, ok] of [['title', (x: unknown) => typeof x === 'string'], ['variant', (x: unknown) => typeof x === 'string'], ['legend', (x: unknown) => typeof x === 'boolean'], ['x', (x: unknown) => typeof x === 'string'], ['colors', isObj], ['seriesType', isObj], ['xl', isObj]] as const) if (k in out && !ok(out[k])) delete out[k]
  for (const k of ['series', 'secondary']) if (k in out) out[k] = Array.isArray(out[k]) ? (out[k] as unknown[]).filter((x) => typeof x === 'string').slice(0, MAX_SERIES) : []
  return out as unknown as ChartLook
}
/** more on one sheet is not a workbook anybody made */
const MAX_CHARTS = 500

/** The charts on a sheet, in a fixed order, so every copy stacks them alike. */
export function chartsOn(sheet: Sheet | undefined): SheetChart[] {
  if (!sheet || sheet.kind !== 'canvas') return []
  const s = sheet as unknown as Record<string, unknown>
  const out: SheetChart[] = []
  for (const k of Object.keys(s)) {
    if (!k.startsWith(LOOK)) continue
    const id = k.slice(LOOK.length), look = s[k], data = readData(s[DATA + id])
    if (!isId(id) || !isObj(look) || typeof look.kind !== 'string' || !data) continue
    const at = isObj(s[AT + id]) ? s[AT + id] as Record<string, unknown> : {}
    out.push({
      id, look: readLook(look), data,
      at: {
        r: Math.floor(num(at.r, 0, 1048575, 0)), c: Math.floor(num(at.c, 0, 16383, 0)),
        dx: num(at.dx, 0, MAX_PX, 0), dy: num(at.dy, 0, MAX_PX, 0),
        w: num(at.w, MIN_SIZE.w, MAX_PX, DEFAULT_SIZE.w), h: num(at.h, MIN_SIZE.h, MAX_PX, DEFAULT_SIZE.h),
      },
    })
  }
  const z = (c: SheetChart): number => num((c.look as { z?: unknown }).z, 0, 1e9, 0)
  return out.sort((a, b) => z(a) - z(b) || (a.id < b.id ? -1 : 1)).slice(0, MAX_CHARTS)
}

export const mintChartId = (): string => Math.random().toString(36).slice(2, 10)

/** Write any of a chart's three parts. */
export function putChart(sheet: string, id: string, p: { look?: ChartLook; data?: ChartData; at?: ChartAt }): Patch {
  const props: Record<string, unknown> = {}
  if (p.look) props[LOOK + id] = p.look
  if (p.data) props[DATA + id] = p.data
  if (p.at) props[AT + id] = p.at
  return { op: 'setSheetProps', sheet, props }
}
export function dropChart(sheet: CanvasSheet, id: string): Patch {
  return { op: 'setSheetProps', sheet: sheet.id, props: {}, drop: [LOOK, DATA, AT].map((k) => k + id).filter((k) => k in sheet) }
}

// --- references --------------------------------------------------------------

/** Excel's last row and column. */
export const LAST_ROW = 1048575
const LAST_COL = 16383

/** The boxes of a reference, or null when any of it is not one (`#REF!`). */
export function boxesOf(ref: string | undefined): Box[] | null {
  if (!ref) return null
  const out: Box[] = []
  for (const part of ref.replace(/\$/g, '').split(',')) {
    const w = /^([A-Z]{1,3}):([A-Z]{1,3})$/.exec(part.trim()), h = /^(\d{1,7}):(\d{1,7})$/.exec(part.trim())
    if (w || h) { // whole columns, whole rows
      const p = parseRef(w ? `${w[1]}1` : `A${h![1]}`), q = parseRef(w ? `${w[2]}1048576` : `XFD${h![2]}`)
      if (!p || !q) return null
      out.push({ top: Math.min(p.row, q.row), bottom: Math.max(p.row, q.row), left: Math.min(p.col, q.col), right: Math.max(p.col, q.col) })
      continue
    }
    const [a, b, more] = part.trim().split(':')
    const p = parseRef(a), q = b === undefined ? p : parseRef(b)
    if (!p || !q || more !== undefined) return null
    out.push({ top: Math.min(p.row, q.row), bottom: Math.max(p.row, q.row), left: Math.min(p.col, q.col), right: Math.max(p.col, q.col) })
  }
  return out.length ? out : null
}
const cellRef = (r: number, c: number): string => `${colToLetters(c)}${r + 1}`
export const boxRef = (b: Box): string => (b.top === b.bottom && b.left === b.right ? cellRef(b.top, b.left) : `${cellRef(b.top, b.left)}:${cellRef(b.bottom, b.right)}`)

/** `[1,2,3,7]` as runs. */
function runs(list: number[]): Array<[number, number]> {
  const out: Array<[number, number]> = []
  for (const i of list) {
    const last = out[out.length - 1]
    if (last && last[1] === i - 1) last[1] = i; else out.push([i, i])
  }
  return out
}

// --- reading a selection, by Excel's rules -----------------------------------

/** What is in a cell: `value` as the reader sees it computed, `cell` for its format. */
export interface CellReader { value(r: number, c: number): unknown; cell(r: number, c: number): CanvasCell | undefined }

/** The cells of a chart as rows and columns, and what the first of each is. */
export interface Layout {
  rows: number[]
  cols: number[]
  /** the first row / column names the series or labels the points */
  head: boolean
  /** how many: Region and City together label a point */
  labels: number
  /** each ROW is a series (Excel's "Switch Row/Column") */
  byRow: boolean
}

const MAX_LEVELS = 5
const blank = (v: unknown): boolean => v === null || v === undefined || v === ''
const isNum = (rd: CellReader, r: number, c: number): boolean =>
  typeof rd.value(r, c) === 'number' && !isTemporalPattern(rd.cell(r, c)?.format)

/**
 * What a selection says, as Excel reads it:
 *  - a first row of words or dates (blanks aside) names the columns; a first column of
 *    them labels the rows; and an EMPTY top-left corner says both, whatever they hold
 *    (years are numbers);
 *  - the longer way is the points: more columns than rows makes each row a series.
 */
export function readLayout(rows: number[], cols: number[], rd: CellReader): Layout {
  const words = (cells: Array<[number, number]>): boolean => cells.some(([r, c]) => !blank(rd.value(r, c))) && !cells.some(([r, c]) => isNum(rd, r, c))
  const top = cols.map((c): [number, number] => [rows[0], c]), left = rows.map((r): [number, number] => [r, cols[0]])
  const corner = rows.length > 1 && cols.length > 1 && blank(rd.value(rows[0], cols[0]))
  const full = (cells: Array<[number, number]>): boolean => cells.every(([r, c]) => !blank(rd.value(r, c)))
  let head = rows.length > 1 && (words(cols.length > 1 ? top.slice(1) : top) || (corner && full(top.slice(1))))
  const under = (c: number): Array<[number, number]> => (rows.length > 1 ? rows.slice(1) : rows).map((r) => [r, c])
  let labels = cols.length > 1 && (words(under(cols[0])) || (corner && full(left.slice(1)))) ? 1 : 0
  while (labels && labels < cols.length - 1 && labels < MAX_LEVELS && words(under(cols[labels])) && cols.slice(labels + 1).some((c) => under(c).some(([r]) => isNum(rd, r, c)))) labels++
  // words all through: nothing to plot either way, so read it as numbers to come
  if (head && rows.length === 1) head = false
  const n = rows.length - (head ? 1 : 0), m = cols.length - labels
  return { rows, cols, head, labels, byRow: m > n }
}

/**
 * The rows and columns of a selection: one box, or several that share their rows or
 * their columns (Ctrl+click). Null when they are not one shape. Clipped to `used`, so
 * a whole column is as long as the sheet.
 */
export function gridOf(boxes: Box[], used: { rows: number; cols: number }): { rows: number[]; cols: number[] } | null {
  const span = (a: number, b: number): number[] => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i)
  const cut = boxes.map((b) => ({ ...b, bottom: Math.max(b.top, Math.min(b.bottom, used.rows - 1)), right: Math.max(b.left, Math.min(b.right, used.cols - 1)) }))
  if (!cut.length) return null
  const uniq = (l: number[]): number[] => [...new Set(l)].sort((a, b) => a - b)
  const one = cut[0]
  if (cut.every((b) => b.top === one.top && b.bottom === one.bottom)) return { rows: span(one.top, one.bottom), cols: uniq(cut.flatMap((b) => span(b.left, b.right))) }
  if (cut.every((b) => b.left === one.left && b.right === one.right)) return { rows: uniq(cut.flatMap((b) => span(b.top, b.bottom))), cols: span(one.left, one.right) }
  return null
}

/** The references of a layout. `was` lends the series their ids, so colours stay. */
export function dataOf(l: Layout, was?: CellsData): CellsData {
  const rows = l.head ? l.rows.slice(1) : l.rows, cols = l.cols.slice(l.labels), lab = l.cols.slice(0, l.labels)
  const across = (r: number, list: number[]): string => runs(list).map(([a, b]) => boxRef({ top: r, bottom: r, left: a, right: b })).join(',')
  const down = (c: number, list: number[]): string => runs(list).map(([a, b]) => boxRef({ top: a, bottom: b, left: c, right: c })).join(',')
  const ids = new Map(was?.series.map((s) => [s.values, s.id]))
  const taken = new Set<string>()
  const id = (values: string, i: number): string => {
    let k = ids.get(values) ?? was?.series[i]?.id ?? `s${i + 1}`
    for (let j = i + 1; taken.has(k); j++) k = `s${j + 1}`
    taken.add(k)
    return k
  }
  const lines = (l.byRow ? rows : cols).slice(0, MAX_SERIES)
  const series = lines.map((x, i): SeriesRef => {
    const values = l.byRow ? across(x, cols) : down(x, rows)
    const name = l.byRow ? (l.labels ? across(x, lab) : undefined) : (l.head ? cellRef(l.rows[0], x) : undefined)
    return { id: id(values, i), values, ...(name ? { name } : {}) }
  })
  const cats = l.byRow ? (l.head ? across(l.rows[0], cols) : undefined) : (l.labels ? runs(rows).map(([a, b]) => boxRef({ top: a, bottom: b, left: lab[0], right: lab[lab.length - 1] })).join(',') : undefined)
  return { ...(was?.on ? { on: was.on } : {}), ...(cats ? { cats } : {}), series }
}

/** The layout references came from, or null when they are not one (an imported chart
 *  may take each series from anywhere). Worked out from the corners: a series can be a
 *  million cells long. */
export function layoutOf(d: CellsData): Layout | null {
  type Lines = { line: number[]; along: Array<[number, number]> }
  const lines = (ref: string | undefined, byRow: boolean): Lines | null => {
    const b = boxesOf(ref)
    if (!b) return null
    const L = b.map((x) => (byRow ? [x.top, x.bottom] : [x.left, x.right])), A = b.map((x): [number, number] => (byRow ? [x.left, x.right] : [x.top, x.bottom]))
    if (L.some((x) => x[0] !== L[0][0] || x[1] !== L[0][1]) || L[0][1] - L[0][0] > MAX_LEVELS || A.some((x, i) => i && x[0] <= A[i - 1][1])) return null
    return { line: Array.from({ length: L[0][1] - L[0][0] + 1 }, (_, i) => L[0][0] + i), along: A }
  }
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
  if (!d.series.length || d.series.some((x) => x.text !== undefined)) return null
  for (const byRow of [false, true]) {
    const v = d.series.map((x) => lines(x.values, byRow))
    if (v.some((x) => !x || x.line.length !== 1 || !same(x.along, v[0]!.along))) continue
    const at = v.map((x) => x!.line[0]), along = v[0]!.along
    if (at.some((x, i) => i && x <= at[i - 1])) continue
    const cats = d.cats ? lines(d.cats, byRow) : null
    if (d.cats && (!cats || !same(cats.along, along) || cats.line[cats.line.length - 1] >= at[0] || (byRow && cats.line.length > 1))) continue
    const names = d.series.map((x) => (x.name ? lines(x.name, byRow) : null)), named = names.some(Boolean)
    if (named && !names.every((n, i) => n && n.line.length === 1 && n.line[0] === at[i] && same(n.along, names[0]!.along) && n.along.length === 1 && n.along[0][1] < along[0][0] && (byRow || n.along[0][0] === n.along[0][1]))) continue
    const pts = along.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i))
    const head = named ? Array.from({ length: names[0]!.along[0][1] - names[0]!.along[0][0] + 1 }, (_, i) => names[0]!.along[0][0] + i) : []
    const P = [...head, ...pts], L = [...(cats?.line ?? []), ...at]
    return byRow ? { rows: L, cols: P, head: !!cats, labels: head.length, byRow } : { rows: P, cols: L, head: named, labels: cats?.line.length ?? 0, byRow }
  }
  return null
}

/** The cells of a chart in one line: `A1:D9`. */
export function rangeText(l: Layout): string {
  return runs(l.cols).flatMap(([a, b]) => runs(l.rows).map(([c, d]) => boxRef({ top: c, bottom: d, left: a, right: b }))).join(', ')
}

// --- what is drawn -----------------------------------------------------------

/** Cells of one chart that are read; a chart of more says so instead. */
const MAX_CELLS = 1_000_000
/** …and of all the charts of one sheet */
export const SHEET_CELLS = 5_000_000
/** Points of one series: every row there is. */
const MAX_POINTS = 1_048_576
/** Points that are drawn; more are thinned, keeping each stretch's highest and lowest. */
const DRAWN = 600
const MAX_SLICES = 200

export interface ChartView {
  sheet: TableSheet
  bind: ChartBinding
  /** what the reader has to be told, above the plot */
  notes: string[]
  /** nothing true can be drawn */
  dead: boolean
}

/** Every visible cell of a reference, in order; what a closed group hides is not
 *  drawn, as in Excel. */
function* walk(boxes: Box[], hid: { rows: Runs; cols: Runs }): Generator<[number, number]> {
  let n = 0
  for (const b of boxes) for (let r = b.top; r <= b.bottom; r++) for (let c = b.left; c <= b.right; c++) {
    if (++n > MAX_POINTS) return
    if (!runAt(hid.rows, r) && !runAt(hid.cols, c)) yield [r, c]
  }
}

/** A chart of cells as the sheet and binding chart.ts draws. `source` is the sheet the
 *  cells are on; absent when it has been deleted. */
export function viewOf(ch: SheetChart, data: CellsData, source: { sheet: Sheet; rd: CellReader; used?: { rows: number; cols: number } } | null, budget: { left: number } = { left: MAX_CELLS }): ChartView {
  const notes: string[] = []
  const gone = (): ChartView => ({ sheet: { id: ch.id, name: '', kind: 'table', rids: [], columns: [], data: {}, steps: [] }, bind: { x: 'x', series: [], kind: 'bar' }, notes, dead: true })
  if (!source) { notes.push(t('The sheet this chart was drawn from has been deleted.')); return gone() }
  const { sheet, rd } = source
  // No further than the sheet is filled: `B:B` is as long as its numbers. The labels are
  // cut at the same place, so that each stays with its point.
  const end = source.used ?? { rows: Infinity, cols: Infinity }
  const inUse = (ref: string | undefined): Box[] | null => {
    const b = boxesOf(ref)
    return b && b.map((x) => ({ ...x, bottom: Math.max(x.top, Math.min(x.bottom, end.rows - 1)), right: Math.max(x.left, Math.min(x.right, end.cols - 1)) }))
  }
  const size = (b: Box[] | null): number => (b ?? []).reduce((n, x) => n + (x.bottom - x.top + 1) * (x.right - x.left + 1), 0)
  const all = data.series.reduce((n, x) => n + size(inUse(x.values)), 0)
  if (all > Math.min(MAX_CELLS, budget.left)) { notes.push(t('This chart takes {n} cells, more than can be drawn. Choose fewer.', { n: all.toLocaleString() })); return gone() }
  budget.left -= all
  const hid = sheet.kind === 'canvas'
    ? { rows: hiddenRows(sheet as CanvasSheet), cols: outlineOf(sheet as CanvasSheet, 'cols').hidden } : { rows: [] as Runs, cols: [] as Runs }
  const text = (r: number, c: number): string => { const v = rd.value(r, c); return blank(v) ? '' : canvasShown(rd.cell(r, c), v) }

  /** a name or a label in several cells reads as one: “North Oslo” */
  const line = (cells: Array<[number, number]>): string => cells.map(([r, c]) => text(r, c)).filter(Boolean).join(' ')
  const cols: Array<{ s: SeriesRef; name: string; v: Array<number | null>; fmt?: string }> = []
  const lost: string[] = []
  let odd = 0
  data.series.forEach((s, i) => {
    const nameAt = boxesOf(s.name)
    const name = s.text ?? ((nameAt && size(nameAt) <= 16 ? line([...walk(nameAt, hid)]) : '') || t('Series {n}', { n: i + 1 }))
    const boxes = inUse(s.values)
    if (!boxes) { lost.push(name); return }
    const v: Array<number | null> = []
    let fmt: string | undefined
    for (const [r, c] of walk(boxes, hid)) {
      const x = rd.value(r, c)
      if (typeof x === 'number' && Number.isFinite(x)) { v.push(x); fmt ??= rd.cell(r, c)?.format } else { v.push(null); if (!blank(x)) odd++ }
    }
    cols.push({ s, name, v, fmt })
  })
  if (lost.length) notes.push(t('The cells of {names} have been deleted, so it is not drawn.', { names: lost.join(', ') }))
  if (!cols.length) { if (!lost.length) notes.push(t('This chart has no cells to draw.')); return gone() }
  const n = Math.max(...cols.map((c) => c.v.length))
  if (!cols.some((c) => c.v.some((x) => x !== null))) { notes.push(t('There are no numbers in {range} to draw.', { range: cols.map((c) => c.s.values).slice(0, 3).join(', ') })); return gone() }

  const catBoxes = inUse(data.cats)
  if (data.cats && !catBoxes) notes.push(t('The cells with the labels have been deleted. The points are numbered instead.'))
  const scatter = ch.look.kind === 'scatter'
  // Several columns of labels beside a column of numbers: one label a row, and what is
  // left empty under Region means the Region above it.
  const v0 = inUse(cols[0].s.values)![0], upright = v0.bottom - v0.top >= v0.right - v0.left
  const deep = catBoxes ? (upright ? catBoxes[0].right - catBoxes[0].left : catBoxes[0].bottom - catBoxes[0].top) + 1 : 1
  const along = (catBoxes ?? []).reduce((k, b) => k + (upright ? b.bottom - b.top : b.right - b.left) + 1, 0)
  const levels = deep > 1 && (along > 1 || n === 1) ? Math.min(deep, MAX_LEVELS) : 1, skip = levels > 1 ? deep - levels : 0
  const catCells: Array<Array<[number, number]>> = []
  // (no more of them than there are points)
  if (catBoxes && levels === 1) for (const c of walk(catBoxes, hid)) { if (catCells.length >= n) break; catCells.push([c]) }
  else if (catBoxes) {
    const held: Array<[number, number] | undefined> = []
    for (const b of catBoxes) for (let i = upright ? b.top : b.left; i <= (upright ? b.bottom : b.right) && catCells.length < n; i++) {
      const row = Array.from({ length: levels }, (_, k): [number, number] => (upright ? [i, b.left + skip + k] : [b.top + skip + k, i]))
      row.forEach((c, k) => { if (k === levels - 1 || !blank(rd.value(c[0], c[1]))) { held[k] = c; for (let m = k + 1; m < levels - 1; m++) held[m] = undefined } })
      // (a Region whose own row is folded away still names the rows below it)
      if (runAt(upright ? hid.rows : hid.cols, i)) continue
      catCells.push(held.filter((c): c is [number, number] => !!c))
    }
  }
  // a date typed in Excel is a number with a date's format
  const dated = ([r, c]: [number, number]): boolean => { const f = rd.cell(r, c)?.format, v = rd.value(r, c); return !!f && isTemporalPattern(f) && /[dy]/i.test(f) && typeof v === 'number' && v > 0 && v < 2_958_466 }
  const xs: Array<string | number> = Array.from({ length: n }, (_, i) => {
    const at = catCells[i]
    if (!at) return catBoxes ? '' : i + 1
    const v = rd.value(at[0][0], at[0][1])
    if (scatter && typeof v === 'number' && dated(at[0])) return new Date(Math.round((v - 25569) * 1440) * 60_000).toISOString().slice(0, 16)
    return scatter && (typeof v === 'number' || dayOf(v) !== null) ? v as string | number : line(at)
  })
  const isX = (x: string | number): boolean => typeof x === 'number' || x === ''
  const numeric = scatter && xs.some((x) => x !== '') && (xs.every(isX) || xs.every((x) => x === '' || dayOf(x) !== null))
  // (Excel: an x that is not all numbers is 1, 2, 3…)
  if (scatter && data.cats && catBoxes && !numeric) notes.push(t('The cells for the horizontal axis are not all numbers, so the points are at 1, 2, 3…'))

  let keep = Array.from({ length: n }, (_, i) => i)
  if (ch.look.kind === 'pie') {
    if (cols[0].v.filter((x) => x !== null).length > MAX_SLICES) { notes.push(t('{n} slices are too many for a pie. Choose another type.', { n })); return gone() }
  } else if (n > DRAWN) {
    keep = thin(cols.map((c) => c.v), n)
    notes.push(t('{n} points, drawn as {k}: the highest and lowest of each stretch.', { n: n.toLocaleString(), k: keep.length }))
  }
  if (odd) notes.push(odd === 1 ? t('1 cell is not a number and is left out.') : t('{n} cells are not numbers and are left out.', { n: odd }))

  const columns: Column[] = [{ id: 'x', name: '', type: numeric ? 'number' : 'text' } as Column]
  const store: TableSheet['data'] = { x: { enc: 'raw', v: keep.map((i) => (scatter && !numeric ? i + 1 : xs[i])) } as never }
  for (const c of cols) {
    const pct = !!c.fmt && /%/.test(c.fmt)
    columns.push({ id: c.s.id, name: c.name, type: pct ? 'percent' : 'number', ...(c.fmt && !isTemporalPattern(c.fmt) ? { format: c.fmt } : {}) } as Column)
    store[c.s.id] = { enc: 'raw', v: keep.map((i) => c.v[i] ?? null) } as never
  }
  if (scatter) columns[0].type = 'number'
  return {
    sheet: { id: ch.id, name: sheet.name, kind: 'table', rids: [[1, keep.length]], columns, data: store, steps: [] },
    // a line through words is what a person who picked Line over months wants
    bind: { ...ch.look, x: 'x', series: cols.map((c) => c.s.id), aggregate: 'none', allowLine: true } as ChartBinding,
    notes, dead: false,
  }
}

/** The rows to draw of `n`: in each stretch, where a series is highest and lowest. */
function thin(series: Array<Array<number | null>>, n: number): number[] {
  // every series has its say, so the more of them, the longer the stretches
  const step = n / Math.max(20, DRAWN / 2 / Math.max(1, series.length / 2)), out = new Set<number>([0, n - 1])
  for (let k = 0; k < n; k += step) {
    const a = Math.floor(k), b = Math.min(n, Math.floor(k + step))
    for (const v of series) {
      let lo = -1, hi = -1
      for (let i = a; i < b; i++) {
        const x = v[i]
        if (x === null || x === undefined) continue
        if (lo < 0 || x < v[lo]!) lo = i
        if (hi < 0 || x > v[hi]!) hi = i
      }
      if (lo >= 0) { out.add(lo); out.add(hi) }
    }
  }
  return [...out].sort((a, b) => a - b)
}

// --- making one --------------------------------------------------------------

export type MakeProblem = 'shape' | 'empty'

/** A chart of the selection, below-right of it as Excel puts one. */
export function newChart(boxes: Box[], used: { rows: number; cols: number }, rd: CellReader): { look: ChartLook; data: CellsData; layout: Layout; cut: number } | { problem: MakeProblem } {
  const g = gridOf(boxes, used)
  if (!g) return { problem: 'shape' }
  let some = false
  for (const r of g.rows) { for (const c of g.cols) if (typeof rd.value(r, c) === 'number') { some = true; break } if (some) break }
  if (!some) return { problem: 'empty' }
  const layout = readLayout(g.rows, g.cols, rd)
  const data = dataOf(layout), lines = layout.byRow ? layout.rows.length - (layout.head ? 1 : 0) : layout.cols.length - layout.labels
  return { look: { kind: 'bar' }, data, layout, cut: lines - data.series.length }
}

/** The same of columns of a table placed on the sheet: it follows the table's rows. */
export function newTableChart(table: TableSheet, cols: string[]): { look: ChartLook; data: ChartData } | null {
  const b = bindingFromSelection(table, cols)
  return b ? { look: b, data: { table: table.id } } : null
}

// --- rows and columns put in and taken out -----------------------------------

const shiftRef = (ref: string, axis: 'row' | 'col', at: number, count: number): string => {
  const last = axis === 'row' ? LAST_ROW : LAST_COL
  const live = ref.split(',').flatMap((p) => {
    const was = boxesOf(p)?.[0], to = shiftRefsForInsert(p.trim(), axis, at, count)
    if (!was) return to.includes(REF_ERR) ? [] : [to]
    // a whole column stays one: it must neither end past the last row nor above it
    if (axis === 'row' ? was.top === 0 && was.bottom >= last : was.left === 0 && was.right >= last) return [p.trim()]
    const b = boxesOf(to)?.[0]
    if (!b || (axis === 'row' ? b.top : b.left) > last) return []
    return b.bottom > LAST_ROW || b.right > LAST_COL ? [boxRef({ ...b, bottom: Math.min(b.bottom, LAST_ROW), right: Math.min(b.right, LAST_COL) })] : [to]
  })
  return live.length ? live.join(',') : REF_ERR
}

/**
 * The patches a spreadsheet's inserted (or, `count` negative, deleted) rows or columns
 * owe every chart in the workbook: the cells they are drawn from, and, on that sheet,
 * where they sit. A dataset's are inserted by the grid, which calls this beside its
 * formulas (`shiftFormulas`); a spreadsheet's by nothing yet.
 */
export function shiftCharts(doc: DashDoc, sheetId: string, axis: 'row' | 'col', at: number, count: number): Patch[] {
  const out: Patch[] = []
  for (const s of doc.sheets) {
    for (const ch of chartsOn(s)) {
      const p: { data?: ChartData; at?: ChartAt } = {}
      if (!isTableData(ch.data) && (ch.data.on ?? s.id) === sheetId) {
        const d = ch.data
        const next: CellsData = {
          ...d, ...(d.cats ? { cats: shiftRef(d.cats, axis, at, count) } : {}),
          series: d.series.map((x) => ({ ...x, values: shiftRef(x.values, axis, at, count), ...(x.name ? { name: shiftRef(x.name, axis, at, count) } : {}) })),
        }
        if (JSON.stringify(next) !== JSON.stringify(d)) p.data = next
      }
      if (s.id === sheetId) {
        const k = axis === 'row' ? 'r' : 'c', v = ch.at[k]
        const to = count > 0 ? (v >= at ? v + count : v) : v < at ? v : v >= at - count ? v + count : at
        if (to !== v) p.at = { ...ch.at, [k]: to, ...(count < 0 && v < at - count ? { [axis === 'row' ? 'dy' : 'dx']: 0 } : {}) }
      }
      if (p.data || p.at) out.push(putChart(s.id, ch.id, p))
    }
  }
  return out
}

/**
 * A dataset's columns as a chart takes them, when cells of it are all of some columns:
 * then the chart is of the COLUMNS and follows them wherever rows and columns go. Null
 * for a part of it, which stays cells.
 */
export function asColumns(table: TableSheet, data: CellsData, look: ChartLook): { look: ChartLook; data: ChartData } | null {
  const n = table.rids.reduce((k, [, c]) => k + c, 0)
  const col = (ref: string | undefined): string | null => {
    const b = boxesOf(ref)
    return b?.length === 1 && b[0].left === b[0].right && b[0].top === 0 && b[0].bottom >= n - 1 ? table.columns[b[0].left]?.id ?? null : null
  }
  const series = data.series.map((s) => col(s.values)), x = col(data.cats)
  if (!n || !x || series.some((s) => !s || s === x) || new Set(series).size !== series.length) return null
  const to = new Map(data.series.map((s, i) => [s.id, series[i]!]))
  const keyed = (m: unknown): Record<string, unknown> => Object.fromEntries(Object.entries((m ?? {}) as object).filter(([k]) => to.has(k)).map(([k, v]) => [to.get(k)!, v]))
  return {
    data: { table: table.id },
    look: {
      ...look, x, series: series as string[], aggregate: 'none', allowLine: true, ...(look.colors ? { colors: keyed(look.colors) as Record<string, string> } : {}),
      ...(look.seriesType ? { seriesType: keyed(look.seriesType) as Record<string, 'bar' | 'line'> } : {}), ...(look.secondary ? { secondary: look.secondary.map((k) => to.get(k)!).filter(Boolean) } : {}),
    },
  }
}

/**
 * A dataset turns back into cells of `host`, its header at (r, c): the charts drawn from
 * it go on, from those cells. `summed`: those whose bars were totals by label, which
 * cells cannot say; each row is a bar of its own now.
 */
export function chartsToCells(doc: DashDoc, table: TableSheet, host: string, r: number, c: number): { patches: Patch[]; summed: string[] } {
  const patches: Patch[] = [], summed: string[] = [], n = table.rids.reduce((k, [, x]) => k + x, 0)
  // only labels that occur twice were ever added up (calculated ones: nobody knows here)
  const repeats = (x: string): boolean => { const col = table.columns.find((q) => q.id === x), v = Array.from({ length: n }, (_, i) => readCell(table.data[x], i)); return !!col?.formula || !!col?.kind || new Set(v).size < n }
  for (const s of doc.sheets) for (const ch of chartsOn(s)) {
    const away = s.id === host ? {} : { on: host }
    if (isTableData(ch.data)) {
      if (ch.data.table !== table.id || !Array.isArray(ch.look.series)) continue
      const at = (id: string): number => table.columns.findIndex((x) => x.id === id), down = (id: string): string => boxRef({ top: r + 1, bottom: r + n, left: c + at(id), right: c + at(id) })
      const { x, series, aggregate, allowLine: _l, ...look } = ch.look, have = series.filter((id) => at(id) >= 0)
      if (!n || !have.length) continue
      if (aggregate && aggregate !== 'none' && x !== undefined && repeats(x)) summed.push(typeof look.title === 'string' ? look.title : table.name)
      patches.push(putChart(s.id, ch.id, { look: { ...look, kind: look.kind }, data: { ...away, ...(x && at(x) >= 0 ? { cats: down(x) } : {}), series: have.map((id) => ({ id: isId(id) ? id : `s${at(id) + 1}`, values: down(id), name: cellRef(r, c + at(id)) })) } }))
    } else if (ch.data.on === table.id) {
      const move = (ref: string): string => boxesOf(ref)?.map((b) => boxRef({ top: b.top + r + 1, bottom: Math.min(1048575, b.bottom + r + 1), left: b.left + c, right: b.right + c })).join(',') ?? ref
      const { on: _on, ...d } = ch.data
      patches.push(putChart(s.id, ch.id, { data: { ...d, ...away, ...(d.cats ? { cats: move(d.cats) } : {}), series: d.series.map((q) => ({ ...q, values: move(q.values), ...(q.name ? { name: move(q.name) } : {}) })) } }))
    }
  }
  return { patches, summed }
}
