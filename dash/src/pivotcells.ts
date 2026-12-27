// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A PIVOT STRAIGHT FROM THE CELLS OF A SPREADSHEET. The range is read as a dataset each time the pivot is worked out, and nothing of it
// is kept: a number that changes in a cell is another one in the pivot.
//
// THE FORMAT. One more object in the pivot's spec, whose `from` is then the spreadsheet:
//
//     pivot: { from: 'g', cells: { ref: 'A1:D90', cols: { c1: 'A:A', c3: 'C:C' }, head: false? }, rows: ['c1'], … }
//
// The fields are ids, as in every pivot, and `cols` says which column of the sheet each one is. So a field is the column itself: it is
// the same one when columns are put in or moved, by two people at once too (addresses.ts), and when somebody gives it another heading;
// in Excel, where a field is its heading, that empties the pivot. A column that no edit of the pivot has seen yet has no id, and goes by
// `+D` until one has (`pinned`). An older dash says that the sheet is not there, and keeps all of it.

import { REF_ERR, colToLetters, parseRef } from './a1.ts'
import { boxText, boxesOf, type Box } from './cellrules.ts'
import { cellKey } from './cellformula.ts'
import { readTemporal } from './datetime.ts'
import { isErr } from './formula.ts'
import { t } from './i18n.ts'
import type { CanvasCell, CanvasSheet, Column, DashDoc, TableSheet } from './model.ts'
import { readCell } from './store.ts'
import { matchKey } from './filter.ts'
import { cellKeyOf, timeFormat, defaultPivot, readPivotSpec, type PivotSpec } from './pivot.ts'
import type { Patch } from './store.ts'

export interface PivotCells { ref: string; cols: Record<string, string>; head?: false; /** the headings that its fields had when another range was typed, for when one of them is there again */ names?: Record<string, string> }
/** The cells as a dataset, `said`: what to know about their headings. */
export interface CellSource { sheet: TableSheet; box: Box; said: string[]; /** the row of each record */ rows: number[]; /** how a sum of a column is shown, where that is known */ formats: ReadonlyMap<string, string> }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
/** The cells that this pivot is made from; null when it is made from a dataset. */
export function pivotCells(spec: PivotSpec): PivotCells | null {
  const c = spec.cells
  if (!isObj(c) || typeof c.ref !== 'string') return null
  return { ref: c.ref, cols: isObj(c.cols) ? Object.fromEntries(Object.entries(c.cols).filter((e): e is [string, string] => typeof e[1] === 'string')) : {}, ...(c.head === false ? { head: false as const } : {}), ...(isObj(c.names) ? { names: Object.fromEntries(Object.entries(c.names).filter((e): e is [string, string] => typeof e[1] === 'string')) } : {}) }
}
/** the column that a field is, or null when it is deleted */
const columnOf = (ref: string): number | null => { const m = ref === REF_ERR ? null : /^\$?([A-Z]{1,3}):/i.exec(ref), p = m && parseRef(`${m[1]}1`); return p ? p.col : null }

const blank = (v: unknown): boolean => v === null || v === undefined || (typeof v === 'string' && v.trim() === '')
/** more than this is no list that somebody summarises, and would be written out cell by cell */
const MOST = { cols: 1000, cells: 6_000_000 }

/** `computed`: what the sheet's formulas come to (calc.ts). `tables`: what lies on the sheet. Null when none of the cells are there any more. */
export function cellSource(cv: CanvasSheet, c: PivotCells, computed?: ReadonlyMap<string, unknown>, tables: ReadonlyArray<{ name: string; r0: number; c0: number; r1: number; c1: number }> = []): CellSource | null {
  const box = boxesOf(c.ref)[0]
  if (!box) return null
  // only what is filled: a range can be whole columns
  const rows = new Map<number, Map<number, unknown>>(), used = new Set<number>()
  const put = (row: number, col: number, v: unknown): void => { if (row < box.top || row > box.bottom || col < box.left || col > box.right || blank(v)) return; let l = rows.get(row); if (!l) rows.set(row, l = new Map()); l.set(col, v); used.add(col) }
  for (const k in cv.cells) { const x = cv.cells[k], p = x ? parseRef(k) : null; if (p) put(p.row, p.col, x.f === undefined ? x.v : computed?.get(cellKey(p.row, p.col))) }
  if (computed) for (const [k, v] of computed) { const [col, row] = k.split(',').map(Number); if (!rows.get(row)?.has(col)) put(row, col, v) } // (what a formula spills)

  const under = tables.filter((x) => x.r0 <= box.bottom && x.r1 >= box.top && x.c0 <= box.right && x.c1 >= box.left)
  const said: string[] = under.length ? [t('A table lies on these cells, and what it holds is not in this pivot: {names}. Select a cell of it to make a pivot from it.', { names: under.slice(0, 8).map((x) => x.name).join(', ') })] : [], head = c.head !== false, names = head ? rows.get(box.top) : undefined
  if (head) rows.delete(box.top)
  // the columns of the range; of whole rows only those with something in them
  const wide = box.right - box.left + 1 > 200, all = wide ? [...used].sort((a, b) => a - b) : Array.from({ length: box.right - box.left + 1 }, (_, i) => box.left + i)
  let cols = all.slice(0, MOST.cols), order = [...rows.keys()].sort((a, b) => a - b)
  if (cols.length < all.length || cols.length * order.length > MOST.cells) { const n = Math.floor(MOST.cells / Math.max(1, cols.length)); said.push(t('These are more cells than a pivot reads. The first {rows} rows and {cols} columns are in it.', { rows: Math.min(n, order.length), cols: cols.length })); order = order.slice(0, n) }

  const ids = new Map<number, string>()
  for (const [id, ref] of Object.entries(c.cols)) { const at = columnOf(ref); if (at !== null && !ids.has(at)) ids.set(at, id) }
  const taken = new Set<string>(), none: string[] = [], twice: string[] = []
  const nameOf = (col: number): string => {
    const own = names?.get(col), said = blank(own) ? '' : String(isErr(own) ? own : own).trim(), base = said || t('Column {letter}', { letter: colToLetters(col) })
    if (head && !said) none.push(colToLetters(col))
    let name = base
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n})`
    if (name !== base) twice.push(name)
    taken.add(name.toLowerCase())
    return name
  }
  const columns: Column[] = [], data: TableSheet['data'] = {}, formats = new Map<string, string>()
  for (const col of cols) {
    const id = ids.get(col) ?? `+${colToLetters(col)}`, v = order.map((r) => (rows.get(r)!.get(col) ?? null) as string | number | boolean | null)
    let numbers = 0, hours = 0, exact = false, late = false, days = 0, bools = 0, there = 0
    const looks = new Set<string | undefined>(), look = (r: number): string | undefined => (cv.cells[`${colToLetters(col)}${r + 1}`] as CanvasCell | undefined)?.format, hour = (f: unknown): boolean => typeof f === 'string' && timeFormat(f)
    order.forEach((r, i) => { const x = v[i]; if (x === null) return; there++; if (typeof x === 'number') numbers++; else if (typeof x === 'boolean') bools++; else if (typeof x === 'string' && x.charCodeAt(0) < 58) { const d = readTemporal(x); if (d?.kind === 'time') { numbers++; hours++; exact ||= /:\d+:/.test(x) } else if (d) { days++; late ||= d.days % 1 !== 0 } } if (typeof x === 'number' && hour(look(r))) hours++; if (looks.size < 2) looks.add(look(r)) })
    // the format of the column: one that all its cells have. For its sums there is one also where they have not: typed hours and worked out
    // ones are hours all the same, and a day that is typed has none
    const all = [...looks], format = all.length === 1 && all[0] ? all[0] : undefined
    const sums = format ?? (hours && hours === numbers && !days ? (exact ? 'h:mm:ss' : 'h:mm') : days && !numbers ? (late ? 'yyyy-mm-dd hh:mm' : 'yyyy-mm-dd') : undefined)
    if (sums) formats.set(id, sums)
    // (half numbers or more is a column of numbers, and half days one of days: a dash or a word among them is no reason to count it)
    columns.push({ id, name: nameOf(col), type: numbers && numbers * 2 >= there ? 'number' : days && days * 2 >= there ? 'date' : bools && bools === there ? 'bool' : 'text', ...(typeof format === 'string' && format ? { format } : {}) })
    data[id] = { enc: 'raw', v }
  }
  // (only of the columns that have something in them; an empty one beside the list is no news)
  const lone = none.filter((l) => used.has(parseRef(`${l}1`)!.col))
  if (!head) said.push(t('The first row is read as data, not as headings.'))
  else if (!names?.size) said.push(t('The first row of these cells is empty, so the columns go by their letters.'))
  else if (lone.length) said.push(t('No heading: {columns}. They go by their letters.', { columns: lone.slice(0, 8).join(', ') + (lone.length > 8 ? '…' : '') }))
  if (twice.length) said.push(t('The same heading more than once: {names}.', { names: twice.slice(0, 8).join(', ') + (twice.length > 8 ? '…' : '') }))
  return { sheet: { id: cv.id, name: cv.name, kind: 'table', columns, rids: order.length ? [[1, order.length]] : [], data, steps: [] } as unknown as TableSheet, box, said, rows: order, formats }
}

/** The spec with other names for its columns. */
function renamed(spec: PivotSpec, id: (v: string) => string): PivotSpec {
  const by = <T,>(v: T): T => (isObj(v) && typeof v.col === 'string' ? { ...v, col: id(v.col) } : v)
  const opts = isObj(spec.fieldOpts) ? Object.fromEntries(Object.entries(spec.fieldOpts).map(([k, o]) => [id(k), isObj(o) ? { ...o, ...(isObj(o.sort) ? { sort: { ...o.sort, ...(o.sort.by ? { by: by(o.sort.by) } : {}) } } : {}), ...(isObj(o.top) ? { top: { ...o.top, ...(o.top.by ? { by: by(o.top.by) } : {}) } } : {}) } : o])) : undefined
  return {
    ...spec, rows: spec.rows.map(id), cols: spec.cols.map(id),
    values: spec.values.map((v) => ({ ...by(v), ...(isObj(v.showAs) && typeof v.showAs.base === 'string' ? { showAs: { ...v.showAs, base: id(v.showAs.base) } } : {}) })),
    ...(Array.isArray(spec.filters) ? { filters: spec.filters.map(by) } : {}), ...(opts ? { fieldOpts: opts } : {}),
  } as PivotSpec
}
const usedBy = (s: PivotSpec): Set<string> => new Set([...s.rows, ...s.cols, ...s.values.map((v) => v.col), ...(s.filters ?? []).map((f) => f?.col), ...Object.keys(isObj(s.fieldOpts) ? s.fieldOpts : {})].filter((x) => typeof x === 'string'))

/** The spec as it is written: every field that it names has an id, and every id its column. */
export function pinned(spec: PivotSpec, source: TableSheet): PivotSpec {
  const c = pivotCells(spec)
  if (!c) return spec
  // (a field that has no column at the moment keeps its name)
  const cols = { ...c.cols }, to = new Map<string, string>(), held = new Set([...usedBy(spec), ...Object.keys(c.names ?? {})])
  let n = 0
  for (const x of source.columns) if (x.id.startsWith('+')) { do n++; while (Object.hasOwn(cols, `c${n}`) || held.has(`c${n}`)); cols[`c${n}`] = `${x.id.slice(1)}:${x.id.slice(1)}`; to.set(x.id, `c${n}`) }
  const out = renamed(spec, (v) => to.get(v) ?? v)
  // only the columns that are used: the others get theirs when they are
  const used = usedBy(out)
  for (const v of to.values()) if (!used.has(v)) delete cols[v]
  return { ...out, cells: { ...(spec.cells as object), ref: c.ref, cols } }
}

/** The first pivot of these cells: the sum of the first amounts by the first things that come more than once, as a dataset's; or else how
 *  often each thing in the first column is there. */
export function firstPivot(src: CellSource, ref: string, head: boolean): PivotSpec | null {
  const { sheet } = src, l = (id: string): unknown[] => (sheet.data[id] as { v: unknown[] }).v, some = sheet.columns.find((c) => l(c.id).some((v) => v !== null))
  if (!some) return null
  // (1, 2, 3 … counts the lines, and nobody wants the sum of that)
  const counts = (c: Column): boolean => { const v = l(c.id); return c === sheet.columns[0] && v.length > 2 && v.every((x, i) => typeof x === 'number' && Number.isInteger(x) && (i === 0 || x === (v[i - 1] as number) + 1)) }
  // (…nor of shares, when there is anything else)
  const year = (c: Column): boolean => { const v = l(c.id).filter((x) => x !== null); return c.type === 'number' && v.every((x) => typeof x === 'number' && Number.isInteger(x) && x >= 1900 && x <= 2100) }
  const filled = sheet.columns.filter((c) => l(c.id).some((v) => v !== null)), sums = filled.filter((c) => c.type === 'number' && !counts(c) && !year(c)), whole = sums.filter((c) => !/%/.test(c.format ?? ''))
  // the first one that is an amount: not a time of day, when there is anything else, and not the number of an order or a code, which never comes again
  const name = (c: Column): boolean => /^(no|nr|id|code|key|sku|zip|plz|n[º°])\.?$|\S\s+(no|nr|id|code|number|nummer)\.?$|#$/i.test(c.name.trim()) && new Set(l(c.id)).size === l(c.id).length
  const clock = (c: Column): boolean => { const f = src.formats.get(c.id); return !!f && timeFormat(f) }, good = whole.filter((c) => !name(c)), amounts = good.filter((c) => !clock(c))
  // (…or comes again, in the lines of one order: the first column, whole numbers without a format, each of them as long as the others)
  const number = (c: Column): boolean => { const v = l(c.id).filter((x) => x !== null); return c === filled[0] && !c.format && v.every((x) => typeof x === 'number' && Number.isInteger(x) && x >= 100 && String(x).length === String(v[0]).length) }
  const sum = amounts.find((c) => !number(c)) ?? amounts[0] ?? good.at(-1) ?? sums.find((c) => !name(c)), from = { ...sheet, columns: filled.filter((c) => c.type !== 'number' || c === sum) }, distinct = (id: string): number => new Set(l(id).map((v) => String(v).trim().toLowerCase())).size
  const spec = defaultPivot(from, distinct), again = filled.find((c) => c.type !== 'number' && distinct(c.id) < l(c.id).length) ?? some
  const base = spec ?? { from: sheet.id, rows: [again.id], cols: [], values: [{ col: again.id, fn: 'count' as const }] }
  return pinned({ ...base, cells: { ref, cols: {}, ...(head ? {} : { head: false }) } }, sheet)
}

/** What a field is called whose column is not among the cells. */
export const lostName = (spec: PivotSpec) => (id: string): string | undefined => { const c = pivotCells(spec), at = columnOf(c?.cols[id] ?? REF_ERR), had = c?.names && Object.hasOwn(c.names, id) ? c.names[id].slice(0, 80) : undefined; return had ? had : at === null ? (pivotCells(spec) ? t('a deleted column') : undefined) : t('Column {letter}', { letter: colToLetters(at) }) }

/** The row that has the headings of a list in which one cell was picked: not a title above them, one line or more, which has fewer cells than
 *  there are columns. Sure enough only when a full row of words stands over numbers or days; else it is the first one. */
export function headingRow(b: Box, at: (row: number, col: number) => unknown): number {
  const cols = Array.from({ length: b.right - b.left + 1 }, (_, i) => b.left + i), full = (r: number): boolean => cols.every((c) => !blank(at(r, c)))
  // (of two columns a line with one cell can as well be a list whose second heading is missing, and the next line its first record)
  if (cols.length < 3) return b.top
  for (let r = b.top; r <= Math.min(b.top + 4, b.bottom - 1); r++) {
    if (!full(r)) continue
    if (r === b.top || !cols.every((c) => { const v = at(r, c); return typeof v === 'string' && !readTemporal(v) })) return b.top
    const under = Array.from({ length: Math.min(20, b.bottom - r) }, (_, i) => r + 1 + i)
    return cols.some((c) => under.filter((q) => { const v = at(q, c); return typeof v === 'number' || (typeof v === 'string' && !!readTemporal(v)) }).length * 2 > under.length) ? r : b.top
  }
  return b.top
}

/** How many cells of the sums are errors, which are in none of them. */
export function errorsIn(sheet: TableSheet, spec: PivotSpec, rows: readonly number[]): string | null {
  let n = 0
  for (const id of new Set(spec.values.filter((v) => v.fn !== 'count' && v.fn !== 'countDistinct').map((v) => v.col))) { const v = (sheet.data[id] as { v?: unknown[] } | undefined)?.v ?? []; for (const r of rows) if (isErr(v[r])) n++ }
  return n ? t('Cells with an error, which are in no total: {n}.', { n }) : null
}

/** Other cells for the same pivot. A field goes to the column with its heading there; without one it stays its column, if that is among them,
 *  or is the one at the same place in the range. `read`: the cells at a range. */
export function repointed(spec: PivotSpec, from: string, ref: string, read: (s: PivotSpec) => CellSource | null): PivotSpec {
  const c = pivotCells(spec)!, was = read(spec), next = { ...spec, from, cells: { ...(spec.cells as object), ref } } as PivotSpec, now = read({ ...next, cells: { ref, cols: {}, ...(c.head === false ? { head: false } : {}) } } as PivotSpec)
  if (!now) return next
  const cols = { ...c.cols }, old = boxesOf(c.ref)[0], taken = new Set<number>(), left: Array<[string, number]> = []
  const at = (x: { id: string }): number => columnOf(`${x.id.slice(1)}:`) as number
  const names: Record<string, string> = {}
  for (const id of usedBy(spec)) {
    const p = columnOf(c.cols[id] ?? REF_ERR), name = c.head === false ? undefined : was?.sheet.columns.find((x) => x.id === id)?.name ?? (c.names && Object.hasOwn(c.names, id) ? c.names[id] : undefined), own = name === undefined || name === t('Column {letter}', { letter: p === null ? '' : colToLetters(p) }) ? undefined : now.sheet.columns.find((x) => x.name.toLowerCase() === name.toLowerCase())
    if (name !== undefined) names[id] = name
    if (own) { cols[id] = colRef(at(own)); taken.add(at(own)) } else if (p !== null) left.push([id, p])
  }
  // (no heading is known there, and it is as wide as before: another place for the same list)
  const moved = !taken.size && !!old && old.right - old.left === now.box.right - now.box.left
  for (const [id, p] of left) {
    const inside = !moved && from === spec.from && p >= now.box.left && p <= now.box.right, to = inside ? p : old ? p - old.left + now.box.left : p
    if (to <= now.box.right && to >= now.box.left && !taken.has(to)) { cols[id] = colRef(to); taken.add(to) } else if (from !== spec.from || (p >= now.box.left && p <= now.box.right)) delete cols[id] // (no column twice: it is said that it has none)
  }
  // (what is not used is found by where it is, when it is)
  const used = usedBy(spec)
  return { ...next, cells: { ...(next.cells as object), cols: Object.fromEntries(Object.entries(cols).filter(([id]) => used.has(id))), ...(Object.keys(names).length ? { names } : {}) } } as PivotSpec
}
const colRef = (c: number): string => `${colToLetters(c)}:${colToLetters(c)}`

type Doc = Pick<DashDoc, 'sheets'>
/** the pivots that are made from cells of this sheet, and whether any cell outside `but` in their range is filled */
function* made(doc: Doc, on: string, but: Box): Generator<{ sheet: string; spec: PivotSpec; box: Box; alone: boolean }> {
  const host = doc.sheets.find((s) => s.id === on)
  if (host?.kind !== 'canvas') return
  for (const s of doc.sheets) {
    const spec = s.kind === 'pivot' ? readPivotSpec(s) : null, box = spec?.from === on ? boxesOf(pivotCells(spec)?.ref)[0] : undefined
    if (!spec || !box) continue
    let alone = true
    for (const k in host.cells) { const x = host.cells[k], p = x && (x.f !== undefined || !blank(x.v)) ? parseRef(k) : null; if (p && p.row >= box.top && p.row <= box.bottom && p.col >= box.left && p.col <= box.right && !(p.row >= but.top && p.row <= but.bottom && p.col >= but.left && p.col <= but.right)) { alone = false; break } }
    yield { sheet: s.id, spec, box, alone }
  }
}
const write = (sheet: string, pivot: PivotSpec): Patch => ({ op: 'setSheetProps', sheet, props: { pivot } }) as Patch
/** The lists of a pivot's filters with every value of the table that they let through so far, by `key`: what is one value in cells is not
 *  always one in a table, nor the other way round (007 and 7; 0.1+0.2 and 0.3). */
function widened(filters: PivotSpec['filters'], key: (v: unknown) => string, valuesOf: (col: string) => ReadonlyArray<unknown>): PivotSpec['filters'] {
  return Array.isArray(filters) ? filters.map((f) => {
    const p = f?.pred as { op?: unknown; values?: unknown } | undefined, d = p?.op === 'isOneOf' && Array.isArray(p.values) ? valuesOf(f.col) : []
    if (!p || !d.length) return f
    const want = new Set((p.values as unknown[]).map(key)), all = [...p.values as unknown[]], had = new Set(all.map((v) => `${typeof v} ${String(v)}`))
    for (const v of d) { const k = `${typeof v} ${String(v)}`; if (v !== null && v !== undefined && !isErr(v) && !had.has(k) && want.has(key(v))) { had.add(k); all.push(v) } }
    return { ...f, pred: { ...p, values: all } } as typeof f
  }) : undefined
}
const stored = (table: TableSheet, col: string): unknown[] => { const d = table.data[col], n = d ? table.rids.reduce((k, [, c]) => k + c, 0) : 0; return Array.from({ length: n }, (_, r) => readCell(d, r)) }
/** The cells of a pivot are a table now: the pivot is made from that, with all that somebody has set. */
export function pivotsToTable(doc: Doc, on: string, box: Box, table: TableSheet, computed?: ReadonlyMap<string, unknown>): Patch[] {
  const out: Patch[] = []
  for (const { sheet, spec, alone, box: b } of made(doc, on, box)) {
    const c = pivotCells(spec)!, id = (x: string): string | undefined => { const at = columnOf(c.cols[x] ?? REF_ERR); return at === null ? undefined : table.columns[at - box.left]?.id }
    if (!alone || (b.top !== box.top && b.bottom !== 1_048_575) || [...usedBy(spec)].some((x) => !id(x))) continue
    const { cells: _, ...rest } = renamed(spec, (x) => id(x) ?? x)
    // (what the cells had, and what the table made of it)
    const src = spec.filters?.length ? cellSource(doc.sheets.find((s) => s.id === on) as CanvasSheet, c, computed)?.sheet : undefined, was = (col: string): unknown[] => { const old = Object.keys(c.cols).find((x) => id(x) === col); return old ? (src?.data[old] as { v?: unknown[] } | undefined)?.v ?? [] : [] }
    const filters = widened(rest.filters as PivotSpec['filters'], cellKeyOf, (col) => [...was(col), ...stored(table, col)])
    out.push(write(sheet, { ...rest, ...(filters ? { filters } : {}), from: table.id } as PivotSpec))
  }
  return out
}
/** A table is cells again: a pivot that is made from it is made from those, its fields under the names that they have. */
export function pivotsToCells(doc: Doc, table: TableSheet, on: string, at: { r: number; c: number }, rows: number, computed?: ReadonlyMap<string, readonly unknown[]>): Patch[] {
  const last = at.c + table.columns.length - 1, ref = boxText({ top: at.r, left: at.c, bottom: at.r + rows, right: last })
  return doc.sheets.flatMap((s) => {
    const spec = s.kind === 'pivot' ? readPivotSpec(s) : null
    if (!spec || spec.from !== table.id || pivotCells(spec)) return []
    const used = usedBy(spec), cols = Object.fromEntries(table.columns.flatMap((c, i) => (used.has(c.id) ? [[c.id, colRef(at.c + i)]] : [])))
    const filters = widened(spec.filters, matchKey, (col) => computed?.get(col) ?? stored(table, col))
    return [write(s.id, { ...spec, ...(filters ? { filters } : {}), from: on, cells: { ref, cols } } as PivotSpec)]
  })
}
/** Cells that were cut are pasted elsewhere: a pivot that is made from them goes along. `block`: where they were. */
export function pivotsMoved(doc: Doc, on: string, block: Box, to: { sheet: string; row: number; col: number }): Patch[] {
  const out: Patch[] = [], dr = to.row - block.top, dc = to.col - block.left
  for (const { sheet, spec, box: b, alone } of made(doc, on, block)) {
    const c = pivotCells(spec)!, whole = b.top === 0 && b.bottom === 1_048_575, go = (n: number, d: number, most: number): number => Math.min(most, Math.max(0, n + d))
    if (!alone || b.left < block.left || b.right > block.right || b.top > block.bottom || b.bottom < block.top || (!whole && b.top < block.top)) continue
    const ref = boxText({ top: whole ? 0 : go(b.top, dr, 1_048_575), bottom: whole ? b.bottom : go(b.bottom, dr, 1_048_575), left: go(b.left, dc, 16_383), right: go(b.right, dc, 16_383) })
    out.push(write(sheet, { ...spec, from: to.sheet, cells: { ...(spec.cells as object), ref, cols: Object.fromEntries(Object.entries(c.cols).map(([k, v]) => { const at = columnOf(v); return [k, at === null ? v : colRef(go(at, dc, 16_383))] })) } } as PivotSpec))
  }
  return out
}
/** The text of a range for a pivot: one area, as it is written. */
export const pivotRef = (b: Box): string => boxText(b)
