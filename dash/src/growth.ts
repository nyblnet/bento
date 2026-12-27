// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A TABLE ON A SPREADSHEET GROWS when somebody writes right below it or right beside it, as in Excel (DECISIONS 2026-12-26).
//
// `grow` says which rows or columns an edit of cells adds to which table. Only into rows and columns that are empty as
// far as the table goes, so nothing ever has to move; anything else is a loose cell, as before.
//
// WHAT A TABLE GROWS OVER. In a live workbook somebody else may have written in a cell that the table reaches when both
// are together. It was no part of the table, and nobody makes it one: a note would be a record, and a number would go
// into a sum. It is kept and does not show; `covered` finds it, and the screen names it until somebody says what to do.

import { parseRef } from './a1.ts'
import { canvasShown, holdsContent } from './canvascell.ts'
import { APPEARANCE_FIELDS, type CanvasCell, type CanvasSheet, type Column, type ColumnData, type ColumnType, type DashDoc, type TableSheet } from './model.ts'
import { protectionHits } from './protect.ts'
import { mergeAt, mergesOf } from './merge.ts'
import { rulesDown } from './cellrules.ts'
import { decimalsOf, plainDigits, plainNumber, widened, withDecimals } from './placedgrid.ts'
import { runAt } from './outline.ts'
import { filterOf, hiddenRows } from './sheetfilter.ts'
import { readTemporal } from './datetime.ts'
import { isGeneral, typedNumber } from './format.ts'
import { t } from './i18n.ts'
import { hasTotals, placedOn, tableRows, type Judged } from './placement.ts'
import { deleteColumn, deleteRowsAt, insertRowsAt } from './rowcol.ts'
import { readCell, type Patch } from './store.ts'

export type Coerce = (text: string, type: ColumnType) => unknown
type Cells = Record<string, CanvasCell | null>
const LAST_ROW = (1 << 20) - 1, LAST_COL = 16_383
const canvas = (doc: DashDoc, id: string): CanvasSheet | undefined => doc.sheets.find((s): s is CanvasSheet => s.id === id && s.kind === 'canvas')
/** Are its rows its own, and not worked out from something else? */
const plain = (t: TableSheet): boolean => !(t.steps ?? []).length && (t as { from?: unknown }).from === undefined && (t as { query?: unknown }).query === undefined && !Object.values(t.data).some((d) => d.enc === 'pack')
const says = (c: CanvasCell | null | undefined): c is CanvasCell => !!c && holdsContent(c)

const YES_NO = /^(?:y|yes|true|1|✓|n|no|false|0|✗)$/i
/** What a cell's value is in this column; undefined when the column cannot hold it, or would not show it. */
function valueIn(col: Column | undefined, c: CanvasCell, coerce: Coerce): unknown {
  if (!col || col.formula || (typeof c.f === 'string' && c.f !== '')) return undefined
  const v = c.v
  if (v === null || v === undefined || v === '' || typeof v === 'object') return undefined
  // (a link, a lookup, tags and the like hold other things than text; a rating and a duration, numbers)
  if (col.kind === 'rating' || col.kind === 'duration') return typeof v === 'number' ? v : undefined
  if (col.kind && !['url', 'email', 'phone'].includes(col.kind)) return undefined
  if (col.type === 'bool') return typeof v === 'boolean' ? v : YES_NO.test(String(v).trim()) ? coerce(String(v), 'bool') : undefined
  if (typeof v === 'number' && (col.type === 'number' || col.type === 'money' || col.type === 'percent')) return v
  return plainNumber(col, String(v)) ?? coerce(String(v), col.type)
}
/** `lines`: a value for each column, by row. The rows are put in at the end. */
function rowsOf(t: TableSheet, lines: ReadonlyArray<ReadonlyMap<string, unknown>>): { patches: Patch[]; rids: number[] } | null {
  const [ins] = insertRowsAt(t, tableRows(t), lines.length)
  if (ins?.op !== 'insertRows') return null
  const values: Record<string, unknown[]> = {}
  for (const c of t.columns) if (lines.some((l) => l.has(c.id))) values[c.id] = lines.map((l) => l.get(c.id) ?? null)
  return { patches: [{ ...ins, values }], rids: ins.rids }
}

/** …the rows or the columns that were added to one table, and the cells that they were; `heads`: where somebody wrote their names */
export interface GrownPart { table: TableSheet; rids: number[]; cols: Column[]; heads: Record<string, { key: string; cell: CanvasCell }>; keys: string[]; /** what each cell became */ made: Record<string, unknown> }
export interface Grown { patches: Patch[]; parts: GrownPart[] }
/** `may`: does the column take this value? `full`: does this place show something that no cell says (a spilled formula)? */
export interface GrowRules { may?: (col: Column, v: unknown) => boolean; full?: (row: number, col: number) => boolean }
/** `cells` written on this sheet, with the rows that they add to the tables right above them; null when they add none.
 *  `typed`: what somebody typed in the one cell, as they typed it (`007` is text in a column of text). */
export function growDown(doc: DashDoc, sheet: string, cells: Cells, coerce: Coerce, typed?: string, { may = () => true, full }: GrowRules = {}): Grown | null {
  const s = canvas(doc, sheet), list = s ? placedOn(doc, sheet) : []
  if (!s || !list.length) return null
  const at = new Map<number, Map<number, [string, CanvasCell]>>(), gone = new Set<string>(), parts: GrownPart[] = [], patches: Patch[] = []
  for (const [key, c] of Object.entries(cells)) { const p = says(c) ? parseRef(key) : null; if (p) (at.get(p.row) ?? at.set(p.row, new Map()).get(p.row)!).set(p.col, [key, c!]) }
  for (const j of list) {
    const { c0, c1, r1 } = j.rect
    if (hasTotals(j.table) || !plain(j.table)) continue
    const lines: Array<Map<string, unknown>> = [], used: string[] = [], made: Record<string, unknown> = {}
    for (let r = r1 + 1; r <= LAST_ROW; r++) {
      const here = [...at.get(r) ?? []].filter(([c]) => c >= c0 && c <= c1)
      if (!here.length || occupied(s, list, j, r, full)) break
      const line = new Map<string, unknown>()
      let fits = false, no = false
      for (const [c, [key, cell]] of here) {
        const col = j.table.columns[c - c0], v = valueIn(col, typed === undefined || cell.f !== undefined ? cell : { v: typed }, coerce)
        // (a calculated column fills itself; a formula of a cell's own is nothing that a table takes: then none of this row is)
        if (v === undefined) { if (!col?.formula || (typeof cell.f === 'string' && here.length === 1)) no = true; continue }
        if (!may(col!, v) || cell.note) { no = true; continue } // (a row of a table takes the value alone: what has a note stays a cell)
        line.set(col!.id, v); made[key] = v; fits = true
      }
      if (no || !fits) break
      lines.push(line); used.push(...here.map(([, [key]]) => key))
    }
    const rows = lines.length ? rowsOf(j.table, lines) : null
    // (a protected table does not grow, and what is written beside it stays there)
    if (!rows || protectionHits(doc, rows.patches).length || shut(doc, s, used)) continue
    for (const k of used) gone.add(k)
    patches.push(...rows.patches, ...j.table.columns.flatMap((c) => widened(j.table, c, lines.map((l) => l.get(c.id))))); parts.push({ table: j.table, rids: rows.rids, cols: [], heads: {}, keys: used, made })
  }
  if (!parts.length) return null
  const rest = Object.fromEntries(Object.entries(cells).filter(([k]) => !gone.has(k)))
  return { patches: [...(Object.keys(rest).length ? [{ op: 'setCanvasCells', sheet, cells: rest } as Patch] : []), ...patches], parts }
}
/** …or below them, or else beside them. */
export function grow(doc: DashDoc, sheet: string, cells: Cells, coerce: Coerce, typed?: string, rules: GrowRules = {}): Grown | null {
  const down = growDown(doc, sheet, cells, coerce, typed, rules), s = down && canvas(doc, sheet)
  if (s) for (const x of down.parts) { const j = placedOn(doc, sheet).find((y) => y.table.id === x.table.id); if (j) down.patches.push(...looksDown(doc, s, j, x.rids.length)) }
  return down ?? growRight(doc, sheet, cells, rules)
}

/** What these cells are together, as a column. Their values stay what they are: a number among words is still added up. */
function kindOf(l: readonly CanvasCell[]): { type: ColumnType; format?: string } {
  const one = l.every((c) => c.format === l[0].format) ? l[0].format : undefined, numbers = l.filter((c) => typeof c.v === 'number')
  if (numbers.length && numbers.length * 2 >= l.length) {
    // (`$5` and `$6.50` are both dollars)
    const f = numbers.map((c) => c.format ?? ''), base = withDecimals(f[0], 0), same = !!f[0] && plainDigits(f[0]) && f.every((x) => withDecimals(x, 0) === base)
    return { type: 'number', ...(same ? { format: withDecimals(f[0], Math.max(...f.map((x) => /0\.(0+)(?=[^0#]*$)/.exec(x)?.[1].length ?? 0), decimalsOf(numbers.map((c) => c.v), f[0]))) } : one ? { format: one } : {}) }
  }
  if (l.every((c) => typeof c.v === 'boolean')) return { type: 'bool' }
  if (l.every((c) => typeof c.v === 'string' && !!c.format && !!readTemporal(c.v))) return { type: 'date', ...(one ? { format: one } : {}) }
  return { type: 'text' }
}
/** The name of a new column that nobody has named: `Qtr 3` after `Qtr 1` and `Qtr 2`, as in Excel. */
export function nextName(columns: readonly Column[], taken: ReadonlySet<string>): string {
  const [a, b] = columns.slice(-2).map((c) => /^(.*?)(\d{1,9})$/.exec(c.name))
  if (a && b && a[1] === b[1] && Number(b[2]) === Number(a[2]) + 1) { const name = `${b[1]}${Number(b[2]) + 1}`; if (!taken.has(name.toLowerCase())) return name }
  let n = 1
  while (taken.has(`${t('Column')} ${n}`.toLowerCase())) n++
  return `${t('Column')} ${n}`
}

/** Are these cells where nobody but their owner may write? Then they are written, or refused, as cells. */
const shut = (doc: DashDoc, s: CanvasSheet, keys: readonly string[]): boolean => protectionHits(doc, [{ op: 'setCanvasCells', sheet: s.id, cells: Object.fromEntries(keys.map((k) => [k, { v: 0 }])) }]).length > 0
/** the text that a heading shows; '' for none */
const titleOf = (c: CanvasCell | null | undefined): string => (c && c.f === undefined && ['string', 'number', 'boolean'].includes(typeof c.v) ? (typeof c.v === 'number' && isGeneral({ type: 'number', format: c.format }) ? typedNumber(c.v) : canvasShown(c, c.v)).trim() : '')

/** `cells` written on this sheet, with the columns that they add to a table right beside them. A heading by itself adds none: with
 *  the first value below it is known what the column holds, and the heading, which lies there by then, is its name. */
export function growRight(doc: DashDoc, sheet: string, cells: Cells, { full }: GrowRules = {}): Grown | null {
  const s = canvas(doc, sheet), list = s ? placedOn(doc, sheet) : []
  if (!s || !list.length) return null
  const at = new Map<number, Map<number, [string, CanvasCell]>>(), merged = mergesOf(s), filter = filterOf(s)
  for (const [key, c] of Object.entries(cells)) { const p = says(c) ? parseRef(key) : null; if (p) (at.get(p.col) ?? at.set(p.col, new Map()).get(p.col)!).set(p.row, [key, c!]) }
  for (const j of list) {
    const { r0, r1, c1 } = j.rect, n = tableRows(j.table)
    if (!plain(j.table) || !n) continue
    const cols: Array<{ column: Column; data: unknown[] }> = [], used: string[] = [], made: Record<string, unknown> = {}, heads: GrownPart['heads'] = {}, clear: Cells = {}, taken = new Set(j.table.columns.map((c) => c.name.trim().toLowerCase())), ids = new Set(j.table.columns.map((c) => c.id))
    for (let c = c1 + 1; c <= LAST_COL; c++) {
      const here = at.get(c)
      // (a block that is taller than the table, or begins above it, is something else)
      if (!here || here.has(r0 - 1) || here.has(r1 + 1)) break
      const body = [...here].filter(([r]) => r > r0 && r <= r0 + n), headKey = nameAt(r0, c), head = here.get(r0)?.[1] ?? s.cells[headKey]
      if (!body.length || here.size !== body.length + (here.has(r0) ? 1 : 0) || body.some(([, [, x]]) => x.f !== undefined || !['string', 'number', 'boolean'].includes(typeof x.v) || x.note) || (says(head) && !titleOf(head)) || head?.note) break
      let free = !list.some((x) => x !== j && c >= x.rect.c0 && c <= x.rect.c1 && r0 <= x.rect.r1 && r1 >= x.rect.r0) && !(filter && c >= filter.c0 && c <= filter.c1 && r0 <= filter.r1 && r1 >= filter.r0)
      for (let r = r0; free && r <= r1; r++) if ((merged.length && mergeAt(merged, r, c)) || full?.(r, c) || s.cells[nameAt(r, c)]?.note || (r > r0 && says(s.cells[nameAt(r, c)]))) free = false
      if (!free) break
      const { type, format } = kindOf(body.map(([, [, x]]) => x)), columns = [...j.table.columns, ...cols.map((x) => x.column)]
      let name = titleOf(head) || nextName(columns, taken)
      for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${titleOf(head) || t('Column')} ${i}`
      taken.add(name.toLowerCase())
      let id = `c${ids.size + 1}`
      while (ids.has(id)) id += 'x'
      id += Math.random().toString(36).slice(2, 6) // (two people may each add one)
      ids.add(id)
      const data: unknown[] = Array.from({ length: n }, () => null)
      for (const [r, [key, x]] of body) { data[r - r0 - 1] = x.v; made[key] = x.v; used.push(key) }
      if (says(head)) { heads[id] = { key: headKey, cell: head }; if (here.has(r0)) used.push(headKey); else clear[headKey] = null }
      cols.push({ column: { id, name, type, ...(format ? { format, seen: format } : type === 'text' ? { seen: type } : {}) }, data })
    }
    if (!cols.length) continue
    const patches: Patch[] = cols.map(({ column, data }, i) => ({ op: 'addColumn', sheet: j.table.id, column, at: j.table.columns.length + i, data: { enc: 'raw', v: data } as ColumnData }))
    if (protectionHits(doc, patches).length || shut(doc, s, [...used, ...Object.keys(clear)])) continue
    const gone = new Set(used), loose = { ...Object.fromEntries(Object.entries(cells).filter(([k]) => !gone.has(k))), ...clear }
    return { patches: [...(Object.keys(loose).length ? [{ op: 'setCanvasCells', sheet, cells: loose } as Patch] : []), ...patches], parts: [{ table: j.table, rids: [], cols: cols.map((c) => c.column), heads, keys: used, made }] }
  }
  return null
}

const letters = (c: number): string => { let s = ''; for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s }
const nameAt = (r: number, c: number): string => letters(c) + (r + 1)

/** …and the conditional formats of the sheet that are about its columns are about the new rows too */
function looksDown(doc: DashDoc, s: CanvasSheet, j: Judged, n: number): Patch[] {
  const rows = tableRows(j.table), top = j.rect.r0 + 1, props = rows ? rulesDown(s, { top, bottom: top + rows - 1, left: j.rect.c0, right: j.rect.c1 }, n) : {}, p: Patch = { op: 'setSheetProps', sheet: s.id, props }
  return Object.keys(props).length && !protectionHits(doc, [p]).length ? [p] : []
}
/** An empty row at the end of this table (Tab in its last cell), or null when there is no room for one, or it would not show. */
export function rowAtEnd(doc: DashDoc, sheet: string, table: string, { full }: GrowRules = {}): Patch[] | null {
  const s = canvas(doc, sheet), list = placedOn(doc, sheet), j = list.find((x) => x.table.id === table)
  if (!s || !j || !plain(j.table) || j.rect.r1 >= LAST_ROW || runAt(hiddenRows(s), j.rect.r1 + 1) || occupied(s, list, j, j.rect.r1 + 1, full)) return null
  const p = rowsOf(j.table, [new Map()])?.patches
  return p && !protectionHits(doc, p).length ? [...p, ...looksDown(doc, s, j, 1)] : null
}

/** The last rows of a table as cells of the sheet again, where they lie, with all that is in them by now; null when these are not its
 *  last ones any more, or a cell cannot be one. `was`: the cells that they were, and what became
 *  of each: where that is still in the table, the cell is as it was (a day, and not its text). */
export function outOfTable(doc: DashDoc, sheet: string, part: Pick<GrownPart, 'table' | 'rids'> & Partial<GrownPart>, was: Record<string, { cell: CanvasCell | null; made: unknown }> = {}): Patch[] | null {
  const { table, rids } = part
  if (part.cols?.length) return columnsOut(doc, sheet, part.table.id, part.cols, part.heads ?? {}, was)
  const s = canvas(doc, sheet), j = placedOn(doc, sheet).find((x) => x.table.id === table.id), n = rids.length
  if (!s || !j || hasTotals(j.table) || !plain(j.table)) return null
  const all = j.table.rids.flatMap(([a, k]) => Array.from({ length: k }, (_, i) => a + i)), from = all.length - n
  if (from < 0 || rids.some((r, i) => all[from + i] !== r)) return null
  const cells: Cells = {}
  for (let i = 0; i < n; i++) for (const [c, col] of j.table.columns.entries()) {
    const key = nameAt(j.rect.r0 + 1 + from + i, j.rect.c0 + c), own = j.table.cells?.[`${col.id}:${rids[i]}`]
    if (says(s.cells[key]) || own?.f !== undefined || (col.kind && !['url', 'email', 'phone', 'rating', 'duration'].includes(col.kind) && readCell(j.table.data[col.id], from + i) != null)) return null
    const v = own && holdsContent(own) ? own.v : col.formula ? null : readCell(j.table.data[col.id], from + i)
    if (v !== null && v !== undefined) cells[key] = was[key]?.cell && was[key].made === v ? { ...was[key].cell, ...looks(own) } : { ...looks(own), v } as CanvasCell
    else if (Object.keys(looks(own)).length) cells[key] = looks(own) as unknown as CanvasCell
  }
  return [...deleteRowsAt(j.table, from, n), ...(Object.keys(cells).length ? [{ op: 'setCanvasCells', sheet, cells } as Patch] : [])]
}

/** what a cell of a table has besides its value */
const looks = (own: object | undefined): Record<string, unknown> => Object.fromEntries(Object.entries(own ?? {}).filter(([k, v]) => v !== undefined && (k === 'note' || k === 'format' || (APPEARANCE_FIELDS as readonly string[]).includes(k))))
function columnsOut(doc: DashDoc, sheet: string, table: string, cols: readonly Column[], heads: GrownPart['heads'], was: Record<string, { cell: CanvasCell | null; made: unknown }>): Patch[] | null {
  const s = canvas(doc, sheet), j = placedOn(doc, sheet).find((x) => x.table.id === table)
  if (!s || !j || !plain(j.table)) return null
  const from = j.table.columns.length - cols.length, cells: Cells = {}, all = j.table.rids.flatMap(([a, k]) => Array.from({ length: k }, (_, i) => a + i))
  if (from < 1 || cols.some((c, i) => j.table.columns[from + i].id !== c.id)) return null
  for (const [i, { id }] of cols.entries()) {
    const col = j.table.columns[from + i], c = j.rect.c0 + from + i, put = (r: number, v: unknown, own?: object): boolean => {
      const key = nameAt(r, c)
      if (says(s.cells[key])) return false
      if (v !== null && v !== undefined) cells[key] = was[key]?.cell && was[key].made === v ? { ...was[key].cell, ...looks(own) } : { ...(col.format && r > j.rect.r0 ? { format: col.format } : {}), ...looks(own), v } as CanvasCell
      else if (Object.keys(looks(own)).length) cells[key] = looks(own) as unknown as CanvasCell
      return true
    }
    if (col.formula || col.kind) return null
    // (a name that dash made up is none that somebody wrote)
    if (!put(j.rect.r0, heads[id] || col.name !== cols[i].name ? col.name : null)) return null
    for (let r = 0; r < all.length; r++) { const own = j.table.cells?.[`${id}:${all[r]}`]; if (own?.f !== undefined || !put(j.rect.r0 + 1 + r, own && holdsContent(own) ? own.v : readCell(j.table.data[id], r), own)) return null }
  }
  return [...cols.flatMap((c) => deleteColumn(j.table, c.id)), ...(Object.keys(cells).length ? [{ op: 'setCanvasCells', sheet, cells } as Patch] : [])]
}

/** Is there anything in this row, as wide as the table? */
function occupied(s: CanvasSheet, list: readonly Judged[], j: Judged, r: number, full?: (row: number, col: number) => boolean): boolean {
  if (list.some((x) => x !== j && r >= x.rect.r0 && r <= x.rect.r1 && x.rect.c0 <= j.rect.c1 && x.rect.c1 >= j.rect.c0)) return true
  const merged = mergesOf(s), f = filterOf(s)
  // (a list with a filter of its own is another list)
  if (f && r >= f.r0 && r <= f.r1 && f.c0 <= j.rect.c1 && f.c1 >= j.rect.c0) return true
  for (let c = j.rect.c0; c <= j.rect.c1; c++) if (s.cells[nameAt(r, c)]?.note || (merged.length && mergeAt(merged, r, c)) || says(s.cells[nameAt(r, c)]) || full?.(r, c)) return true
  return false
}

/** The cells under a table, below it: as they lie to each other, with an empty row between, so that it can still grow. */
export function putBelow(doc: DashDoc, sheet: string, table: string): { patch: Patch; at: { row: number; col: number } } | null {
  const s = canvas(doc, sheet), list = placedOn(doc, sheet), x = covered(doc, sheet).find((q) => q.table.id === table)
  if (!s || !x) return null
  const all = x.keys.map((k) => ({ k, ...parseRef(k)! })), top = Math.min(...all.map((p) => p.row)), end = Math.max(...all.map((p) => p.row)), mine = new Set(x.keys)
  for (let by = x.rect.r1 + 2 - top, tries = 0; tries < 10_000 && end + by <= LAST_ROW; by++, tries++) {
    if (all.some((p) => { const k = nameAt(p.row + by, p.col); return (says(s.cells[k]) && !mine.has(k)) || list.some((j) => p.row + by >= j.rect.r0 && p.row + by <= j.rect.r1 && p.col >= j.rect.c0 && p.col <= j.rect.c1) })) continue
    const first = all.reduce((a, b) => (b.row < a.row || (b.row === a.row && b.col < a.col) ? b : a))
    return { patch: { op: 'setCanvasCells', sheet, cells: { ...Object.fromEntries(all.map((p) => [p.k, null])), ...Object.fromEntries(all.map((p) => [nameAt(p.row + by, p.col), s.cells[p.k]])) } }, at: { row: first.row + by, col: first.col } }
  }
  return null
}

export interface CoveredCells { table: TableSheet; rect: Judged['rect']; keys: string[] }
/** The cells of a sheet that say something and lie under a table, by table. */
export function covered(doc: DashDoc, sheet: string): CoveredCells[] {
  const s = canvas(doc, sheet), out = new Map<string, CoveredCells>()
  const list = s ? placedOn(doc, sheet) : []
  // (whichever is less to go through: this is asked after every edit)
  const area = list.reduce((n, { rect: r }) => n + (r.r1 - r.r0 + 1) * (r.c1 - r.c0 + 1), 0)
  if (!area) return []
  let cells = 0
  for (const _ in s!.cells) if (++cells > area) break
  const keys = cells > area ? list.flatMap(({ rect: r }) => Array.from({ length: r.r1 - r.r0 + 1 }, (_, i) => Array.from({ length: r.c1 - r.c0 + 1 }, (_x, k) => nameAt(r.r0 + i, r.c0 + k))).flat()) : Object.keys(s!.cells)
  for (const k of keys) {
    // (a note on an empty cell is something that somebody wrote, too)
    const cell = s!.cells[k] as CanvasCell | undefined
    if (!says(cell) && !(cell as CanvasCell | undefined)?.note) continue
    const p = parseRef(k), j = p && list.find((x) => p.row >= x.rect.r0 && p.row <= x.rect.r1 && p.col >= x.rect.c0 && p.col <= x.rect.c1)
    if (!j) continue
    const had = out.get(j.table.id)
    if (had) had.keys.push(k); else out.set(j.table.id, { table: j.table, rect: j.rect, keys: [k] })
  }
  return [...out.values()]
}

