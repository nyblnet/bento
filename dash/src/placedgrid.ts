// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A table placed on a grid, as the GRID draws and edits it.
//
// docs/dash-unified.md, build order 2: "rendering placed tables inside a grid".
// placement.ts says where a table is; placedsource.ts says what a formula reads
// there. This module answers the grid's two remaining questions, with no DOM so
// a node rig can hold every answer:
//
//   1. WHAT DOES THIS CELL SHOW? `placedHit` names the table, the part (header,
//      data row, totals) and the column under a grid cell. The VALUE comes from
//      the same overlay formulas read (`overlaySource`), so the number in the
//      cell and the number `=E5` reads are one computation, never two.
//   2. WHERE DOES A WRITE GO? Into the TABLE. `routeCanvasWrite` splits any
//      canvas write — typing, paste, fill, Delete — so the cells inside a
//      table's rectangle become `setCells` on the table, coerced by the
//      column's type exactly as a dataset cell is, and the grid's own cells
//      hidden underneath are never touched. A write that lands on a header or
//      totals cell, or on a calculated column, is dropped rather than written
//      somewhere nobody can see.
//
// THE HIDDEN CELLS ARE KEPT. Nothing here deletes a canvas cell under a table:
// moving the table away shows them again (docs/dash-unified.md, Collisions).

import type { CanvasCell, CanvasSheet, CellOverride, Column, ColumnType, DashDoc, TableSheet } from './model.ts'
import type { Patch } from './store.ts'
import { readHours, showsHours } from './format.ts'
import { formatRef, parseRef } from './a1.ts'
import { holdsContent, withoutContent } from './canvascell.ts'
export { holdsContent, withoutContent } from './canvascell.ts'
import { contains, overlaps, placedOn, tableRect, tableRows, type Judged, type Rect } from './placement.ts'
import { overlaySource } from './placedsource.ts'
import { columnVectors, tableCellSource, type CellSource } from './cellformula.ts'
import { recalc, type Vec } from './formula.ts'

/** What a grid cell inside a placed table is. `ri` is the STORED row index. */
export interface PlacedHit {
  judged: Judged
  part: 'header' | 'row' | 'totals'
  /** stored row index for `row`, else -1 */
  ri: number
  /** column index in `table.columns` (every column, as A1 counts them) */
  ci: number
  col: Column | undefined
}

/** The table under (r, c), from a list already judged for this grid. */
export function placedHit(list: readonly Judged[], r: number, c: number): PlacedHit | null {
  for (const j of list) {
    if (!contains(j.rect, r, c)) continue
    const ci = c - j.rect.c0
    const n = tableRows(j.table)
    const dr = r - j.rect.r0
    const part = dr === 0 ? 'header' : dr - 1 < n ? 'row' : 'totals'
    return { judged: j, part, ri: part === 'row' ? dr - 1 : -1, ci, col: j.table.columns[ci] }
  }
  return null
}

/** Zebra banding by STORED row: row 1 plain, row 2 banded, as Excel's styles. */
export const banded = (ri: number): boolean => ri % 2 === 1

/** rid of stored row `ri` — the run-length walk store.ts's rows use. */
export function ridOf(t: TableSheet, ri: number): number {
  let i = 0
  for (const [start, count] of t.rids) {
    if (ri < i + count) return start + (ri - i)
    i += count
  }
  return -1
}

/** Why a write into a placed cell is not taken, or null when it is. */
export type PlacedRefusal = 'header' | 'totals' | 'computed' | 'formula' | 'gone'

/**
 * A value typed into a placed cell → the table patch, or why not.
 *
 * `coerce` is grid.ts's `coerceForColumn`, handed in (as find.ts does) so this
 * module stays loadable by a node rig. A formula is refused: a table's formulas
 * belong to the whole column (Excel turns one typed into a table cell into a
 * calculated column), and a per-cell override would be evaluated in the
 * table's own coordinates — placedsource.ts's KNOWN LIMIT — so `=A1` typed at
 * E5 would quietly mean something other than what the author pointed at.
 */
export function placedTextPatch(
  hit: PlacedHit, text: string, coerce: (text: string, type: ColumnType) => unknown,
): { patches: Patch[] } | { refused: PlacedRefusal } {
  const t = hit.judged.table
  const col = hit.col
  if (hit.part === 'header' && col && text.trim() && !text.trim().startsWith('=')) {
    // the heading of a column is its name, and typing over it is a new one, as in Excel
    const others = new Set(t.columns.filter((c) => c.id !== col.id).map((c) => c.name.trim().toLowerCase())), asked = text.trim()
    let name = asked
    for (let i = 2; others.has(name.toLowerCase()); i++) name = `${asked} ${i}`
    return { patches: name === col.name ? [] : [{ op: 'setColumn', sheet: t.id, col: col.id, patch: { name } }] }
  }
  if (hit.part !== 'row') return { refused: hit.part }
  if (!col) return { refused: 'gone' }
  if (text.trim().startsWith('=') && text.trim().length > 1) return { refused: col.formula ? 'computed' : 'formula' }
  const rid = ridOf(t, hit.ri)
  if (rid < 0) return { refused: 'gone' }
  const v = plainNumber(col, text) ?? coerce(text, col.type)
  return { patches: [...valuePatches(t, col, rid, v), ...widened(t, col, [v])] }
}

/** What is typed in this column is this number, where its type alone does not say so. Hours, where it shows hours. And a column that dash called text or a day by its first value (`seen`) holds a number that is typed there later as a number, or it would be
 *  missing in a sum. Only one that is shown as it was typed: `007` stays text. */
export const plainNumber = (col: Pick<Column, 'type' | 'seen' | 'format'>, text: string): number | undefined => { const s = text.trim(), hours = col.type === 'number' && showsHours(col.format) ? readHours(s) : null; return hours !== null ? hours : typeof col.seen === 'string' && (col.type === 'text' || col.type === 'date') && s !== '' && Number.isFinite(Number(s)) && String(Number(s)) === s ? Number(s) : undefined }
/** Is it a sign, digits and a sign, to which a decimal can be added? (`0.00E+00`, `mm:ss.0`, `# ?/?` and a format of several parts are not) */
export const plainDigits = (format: string): boolean => /^[^0#?;[\]:/E]*[#0,]*0(?:\.0+)?[^0#?;[\]:/E]*$/.test(format.replace(/\[\$[^\]]*\]|"[^"]*"/g, ''))
/** `$#,##0` with so many decimals */
export const withDecimals = (format: string, dp: number): string => format.replace(/0(?:\.0+)?(?=[^0#]*$)/, dp ? `0.${'0'.repeat(dp)}` : '0')
const decimalsIn = (format: string): number => /0\.(0+)(?=[^0#]*$)/.exec(format)?.[1].length ?? 0
/** the decimals that these numbers need to be seen, six at most */
export function decimalsOf(l: readonly unknown[], format: string): number {
  let dp = 0
  for (const v of l) if (typeof v === 'number' && Number.isFinite(v)) { const [, frac = ''] = Number((format.includes('%') ? v * 100 : v).toPrecision(12)).toFixed(6).split('.'); dp = Math.max(dp, frac.replace(/0+$/, '').length) }
  // (`$6.50`, and not `$6.5`, nor `$6.5033`)
  return dp && /[$€£¥₹]/.test(format) ? 2 : dp
}
/** A format that dash took from the first values of a new column (`seen`, growth.ts) gets the decimals that a later one needs. One that
 *  somebody chose stays. */
export function widened(t: TableSheet, col: Column, l: readonly unknown[]): Patch[] {
  const f = col.format
  if (typeof f !== 'string' || !f || col.seen !== f || !plainDigits(f)) return []
  const dp = decimalsOf(l, f)
  if (dp <= decimalsIn(f)) return []
  const format = withDecimals(f, dp)
  return [{ op: 'setColumn', sheet: t.id, col: col.id, patch: { format, seen: format } }]
}

/**
 * The patches that put a typed value in one cell of a dataset. In a calculated column it is
 * an exception for that cell, as in an Excel table; emptied, the cell is calculated again.
 */
export function valuePatches(t: TableSheet, col: Column, rid: number, v: unknown): Patch[] {
  const key = `${col.id}:${rid}`, had = t.cells?.[key], held = holdsContent(had), rest = held ? withoutContent(had) : had ?? null
  const own = (next: CellOverride | null): Patch => ({ op: 'setOverrides', sheet: t.id, keys: [key], v: [next], dropEmpty: true })
  if (col.formula) return v === null || v === undefined || v === '' ? (held ? [own(rest)] : []) : [own({ ...rest, v })]
  const cell: Patch = { op: 'setCells', sheet: t.id, col: col.id, rids: [rid], v: [v] }
  return held ? [cell, own(rest)] : [cell]
}

/**
 * Split a canvas write into what stays on the grid and what goes to tables.
 *
 * Paste, fill and Delete all arrive as `setCanvasCells`. Without this, every
 * one of them inside a table's rectangle would write the HIDDEN grid cell under
 * it: the table would not change, and a value nobody can see would land in the
 * file. Inside a data cell the value goes to the table (a formula or a
 * calculated column is skipped, as above); on a header or totals cell it is
 * dropped. Outside every table the write is untouched.
 */
export function routeCanvasWrite(
  list: readonly Judged[], cells: Record<string, CanvasCell | null>,
  coerce: (text: string, type: ColumnType) => unknown,
): { canvas: Record<string, CanvasCell | null>; patches: Patch[]; dropped: number } {
  if (!list.length) return { canvas: cells, patches: [], dropped: 0 }
  const canvas: Record<string, CanvasCell | null> = {}
  const byCol = new Map<string, { sheet: string; col: string; rids: number[]; v: unknown[] }>()
  let dropped = 0
  const own: Patch[] = []
  for (const [key, cell] of Object.entries(cells)) {
    const p = parseRef(key)
    const hit = p ? placedHit(list, p.row, p.col) : null
    if (!hit) { canvas[key] = cell; continue }
    const col = hit.col
    const rid = hit.part === 'row' ? ridOf(hit.judged.table, hit.ri) : -1
    const raw = cell && 'v' in cell ? cell.v : null
    // (a note comes along with what is pasted, also where the value cannot stay)
    const had = col && rid >= 0 ? hit.judged.table.cells?.[`${col.id}:${rid}`] : undefined, note = typeof cell?.note === 'string' && cell.note && cell.note !== had?.note ? { note: cell.note } : null
    const keep = (rest: CellOverride | null | undefined): void => { own.push({ op: 'setOverrides', sheet: hit.judged.table.id, keys: [`${col!.id}:${rid}`], v: [note ? { ...rest, ...note } : rest ?? null], dropEmpty: true }) }
    if (!col || rid < 0) { dropped++; continue }
    if (typeof cell?.f === 'string') { dropped++; if (note) keep(had); continue }
    // Emptied, a value typed over a calculated cell goes and the cell is calculated again.
    const empty = raw === null || raw === undefined || raw === ''
    if (col.formula && !(empty && holdsContent(had))) { dropped++; if (note) keep(had); continue }
    if (holdsContent(had) || note) keep(withoutContent(had))
    if (col.formula) continue
    // A value that is already of the column's kind is kept as it is; text is
    // read the way typing it would be.
    const v = raw === null || raw === undefined || raw === '' ? null
      : typeof raw === 'number' && (col.type === 'number' || col.type === 'money' || col.type === 'percent') ? raw
        : typeof raw === 'boolean' && col.type === 'bool' ? raw
          : plainNumber(col, String(raw)) ?? coerce(String(raw), col.type)
    const k = `${hit.judged.table.id}\u0000${col.id}`
    const e = byCol.get(k) ?? { sheet: hit.judged.table.id, col: col.id, rids: [], v: [] }
    e.rids.push(rid); e.v.push(v)
    byCol.set(k, e)
  }
  const patches: Patch[] = [...byCol.values()].map((e) => ({ op: 'setCells', sheet: e.sheet, col: e.col, rids: e.rids, v: e.v }))
  const wide = [...byCol.values()].flatMap((e) => { const t = list.find((j) => j.table.id === e.sheet)!.table, c = t.columns.find((x) => x.id === e.col)!; return widened(t, c, e.v) })
  return { canvas, patches: [...patches, ...own, ...wide], dropped }
}

/**
 * Route canvas patches built OUTSIDE the grid — Paste Special, Text to
 * Columns, the Cell panel's number format and appearance, ⌘B — the way
 * `writeCanvas` routes its own.
 *
 * Every `setCanvasCells` on grid `canvasId` is split. `how: 'content'` sends a
 * value that lands in a table's data cell to the TABLE (`routeCanvasWrite`);
 * `how: 'look'` writes appearance or a number format, which a placed cell does
 * not take per cell — its look is the table's banding and its column's format
 * — so a key inside a table is dropped. Either way the grid cell hidden under
 * a table is never written: a write nobody can see is the defect this exists
 * to close. Other patches pass through untouched, in order.
 */
export function routeCanvasPatches(
  list: readonly Judged[], canvasId: string, patches: readonly Patch[], how: 'content' | 'look',
  coerce: (text: string, type: ColumnType) => unknown,
): { patches: Patch[]; dropped: number } {
  if (!list.length) return { patches: [...patches], dropped: 0 }
  const out: Patch[] = []
  let dropped = 0
  for (const p of patches) {
    if (p.op !== 'setCanvasCells' || p.sheet !== canvasId) { out.push(p); continue }
    if (how === 'look') {
      const canvas: Record<string, CanvasCell | null> = {}
      for (const [key, cell] of Object.entries(p.cells)) {
        const at = parseRef(key)
        if (at && placedHit(list, at.row, at.col)) { dropped++; continue }
        canvas[key] = cell
      }
      if (Object.keys(canvas).length) out.push({ ...p, cells: canvas })
      continue
    }
    const r = routeCanvasWrite(list, p.cells, coerce)
    dropped += r.dropped
    if (Object.keys(r.canvas).length) out.push({ ...p, cells: r.canvas })
    out.push(...r.patches)
  }
  return { patches: out, dropped }
}

/** Every honoured table on this grid — the list the paint and the writes share. */
export const placedList = (doc: DashDoc, canvasId: string): Judged[] => placedOn(doc, canvasId)

/**
 * What each cell of every placed table SHOWS, as a position-in-the-grid read:
 * the header's names, the stored or computed values, the totals.
 *
 * The overlay formulas read through (placedsource.ts), laid over an EMPTY
 * grid — so the cell and `=E5` can never disagree, and the grid's own hidden
 * cells cannot leak through a table's hole. Each table's calculated columns are
 * evaluated at most once, and only when a painted cell asks.
 */
export function placedReader(
  list: readonly Judged[], now?: string,
  /** every computed column of a table: links' names, lookups and rollups too (links.ts) */
  columnsOf: (t: TableSheet) => Map<string, Vec> = (tb) => recalc(tb, now).values,
): CellSource['valueAt'] {
  const empty: CellSource = { rows: 0, cols: 0, formulaAt: () => undefined, valueAt: () => null, formulaCells: () => [] }
  const reads = list.map((j) => {
    let memo: { v: Map<string, Vec> | undefined } | null = null
    const comp = (): Map<string, Vec> | undefined => {
      if (!memo) memo = { v: j.table.columns.some((c) => c.formula || c.kind) || Object.keys(j.table.cells ?? {}).length ? columnsOf(j.table) : undefined }
      return memo.v
    }
    return { judged: j, source: tableCellSource(j.table, comp, () => (col, row) => comp()?.get(col)?.[row]), vectors: () => columnVectors(j.table, comp) }
  })
  return overlaySource(empty, reads).valueAt
}

/** One past the last row and column any placed table covers. */
export function placedExtent(list: readonly Judged[]): { rows: number; cols: number } {
  let rows = 0
  let cols = 0
  for (const j of list) {
    rows = Math.max(rows, j.rect.r1 + 1)
    cols = Math.max(cols, j.rect.c1 + 1)
  }
  return { rows, cols }
}

// --- making one ---------------------------------------------------------------

/** "Table1", "Table2" — Excel's names, unique among every sheet name in the
 *  workbook without case (a structured ref `table1[A]` does not see case). */
export function newTableName(doc: DashDoc): string {
  const taken = new Set(doc.sheets.map((s) => s.name.toLowerCase()))
  for (let i = 1; ; i++) if (!taken.has(`table${i}`)) return `Table${i}`
}

/** A name a structured reference can spell: a letter or `_`, then letters,
 *  digits, `_` or `.`, unique in the workbook. Excel's rule for table names. */
export function tableNameProblem(doc: DashDoc, name: string, self?: string): 'invalid' | 'taken' | null {
  if (!/^[A-Za-z_\\][A-Za-z0-9_.]{0,254}$/.test(name)) return 'invalid'
  // A name that is also a cell address (`AB12`) or R1C1 would be ambiguous.
  if (parseRef(name) || /^(?:r\d*(?:c\d*)?|c\d*)$/i.test(name)) return 'invalid'
  const low = name.toLowerCase()
  return doc.sheets.some((s) => s.id !== self && (s.name.toLowerCase() === low || (s.kind === 'table' && (s as TableSheet).tableName?.toLowerCase() === low))) ? 'taken' : null
}

export interface NewTableSpec {
  /** column names and types; default `Column1..` as text */
  columns?: Array<{ name: string; type?: ColumnType }>
  /** width when `columns` is not given */
  cols?: number
  /** data rows; default 1, as Excel's new empty table */
  rows?: number
  name?: string
  /** an optional totals row, `{ "<column name>": 'sum' }` */
  totals?: Record<string, 'sum' | 'avg' | 'count' | 'min' | 'max'>
  /** row data by column name, for the scripting surface */
  data?: Record<string, unknown[]>
}

export type NewTableProblem = 'no-host' | 'overlap' | 'name-invalid' | 'name-taken' | 'bad-anchor' | 'bad-size'

/**
 * A new, empty table placed with its header at (r, c) on grid `on`.
 *
 * Refused — never adjusted — when the host is not a grid, the anchor is not a
 * cell, or the rectangle would overlap a table already there (placement.ts
 * would refuse to draw it, and the table would appear as a tab instead, which
 * is not what was asked).
 */
export function newPlacedTable(
  doc: DashDoc, id: string, on: string, r: number, c: number, spec: NewTableSpec = {},
): { table: TableSheet } | { problem: NewTableProblem } {
  const host = doc.sheets.find((s) => s.id === on)
  if (!host || host.kind !== 'canvas') return { problem: 'no-host' }
  if (!Number.isInteger(r) || !Number.isInteger(c) || r < 0 || c < 0) return { problem: 'bad-anchor' }
  const specCols = spec.columns?.length
    ? spec.columns
    : Array.from({ length: Math.max(1, Math.min(spec.cols ?? 1, 200)) }, (_, i) => ({ name: `Column${i + 1}`, type: 'text' as ColumnType }))
  const rows = spec.rows ?? 1
  if (!Number.isInteger(rows) || rows < 1 || rows > 1_000_000 || specCols.length > 16_384) return { problem: 'bad-size' }
  const name = spec.name ?? newTableName(doc)
  const np = tableNameProblem(doc, name)
  if (np) return { problem: np === 'taken' ? 'name-taken' : 'name-invalid' }
  // Column names unique without case, as a structured ref reads them.
  const seen = new Set<string>()
  const columns: Column[] = specCols.map((sc, i) => {
    let nm = String(sc.name || `Column${i + 1}`)
    for (let k = 2; seen.has(nm.toLowerCase()); k++) nm = `${sc.name || 'Column'}${k}`
    seen.add(nm.toLowerCase())
    return { id: `${id}-c${i + 1}`, name: nm, type: sc.type ?? 'text' }
  })
  const data: TableSheet['data'] = {}
  for (const col of columns) {
    const given = spec.data?.[col.name]
    data[col.id] = { enc: 'raw', v: Array.from({ length: rows }, (_, i) => cellValue(given?.[i])) }
  }
  const totals: NonNullable<TableSheet['totals']> = {}
  for (const [cn, op] of Object.entries(spec.totals ?? {})) {
    const col = columns.find((x) => x.name.toLowerCase() === cn.toLowerCase())
    if (col) totals[col.id] = op
  }
  const table: TableSheet = {
    id, name, kind: 'table',
    rids: [[1, rows]],
    nextRid: rows + 1,
    columns,
    data,
    ...(Object.keys(totals).length ? { totals } : {}),
    steps: [{ op: 'import', from: 'created in dash', at: doc.modified ?? new Date(0).toISOString(), rows: 0, note: 'A new table placed on a grid.' }],
    placed: { on, r, c },
  } as TableSheet
  const rect = tableRect(table, { r, c })
  if (placedOn(doc, on).some((j) => overlaps(j.rect, rect))) return { problem: 'overlap' }
  return { table }
}

/** How many of the grid's own cells a rectangle would hide (kept, not deleted). */
export const coveredCells = (s: CanvasSheet, rect: Rect): number => coveredKeys(s, rect).length
export function coveredKeys(s: CanvasSheet, rect: Rect): string[] {
  const out: string[] = []
  for (const k in s.cells) {
    const p = parseRef(k)
    const cell = s.cells[k]
    if (!p || !contains(rect, p.row, p.col)) continue
    if (cell && (cell.f !== undefined || ('v' in cell && cell.v !== null && cell.v !== ''))) out.push(k)
  }
  return out
}

/** A1 of a rectangle, for messages: "C3:E5". */
export const rectA1 = (r: Rect): string =>
  `${formatRef({ row: r.r0, col: r.c0, absRow: false, absCol: false })}:${formatRef({ row: r.r1, col: r.c1, absRow: false, absCol: false })}`

/** A scripted value as a table can store it: a string, a finite number, a
 *  boolean, or blank. Anything else (an object, NaN) is blank, never coerced. */
function cellValue(v: unknown): string | number | boolean | null {
  if (typeof v === 'string' || typeof v === 'boolean') return v
  if (typeof v === 'number' && Number.isFinite(v)) return v
  return null
}
