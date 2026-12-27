// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// EVERY PLACE IN A WORKBOOK THAT HOLDS A SPREADSHEET'S ADDRESS, in one list.
//
// Rows and columns are put in and taken out (gridshift.ts), and live editing names lines
// by identity instead of by place (sync/codec.ts). Both have to find every address there
// is, and one that is missed is a wrong number that looks right: so both ask this file,
// and nothing else rewrites an address for a moved line.
//
// A field that holds an address and is not here is the fault to fear, so `SHEET_FIELDS`
// names every field of a sheet with what it holds, and test-dash-addresses.ts fails when
// the source writes one that is not named.

import { formatRef, formatSpan, mapRefs, qualify, REF_ERR, type RefUnit } from './a1.ts'
import type { DefinedName, Sheet } from './model.ts'
import { MAX_LINES, type AxisName } from './sync/lines.ts'
import { fromRel, isRel, mapRel, toRel, type At } from './relform.ts'

/** How one reading of the addresses answers. What a line becomes is up to the reader:
 *  another place, or its identity. `lost` counts what could not be said in full: an
 *  address whose line is gone, a range that lost an end. */
export interface Reader {
  lost: number
  /** it answers with identities: nothing may be joined or dropped on their account */
  ids?: true
  /** a formula, or a reference by itself: `=SUM(B2:B9)`, `B2:C4,E5`, `1:2` */
  text(src: string, self: string): string
  /** an expression in the column language, about the columns of dataset `on`; `but`: words that are something else */
  column?(src: string, on: string, but?: ReadonlySet<string>): string
  /** the dataset that a derived one is made from */
  from?(sheet: string): string | undefined
  span(sheet: string, axis: AxisName, lo: number, hi: number): [number, number] | null
  /** these lines and no others: what is put in among them later is not one of them */
  lines(sheet: string, axis: AxisName, lo: number, hi: number): Array<[number, number]>
  /** …and of the records that lie in these rows in this column, where a list was sorted (sync/order.ts) */
  records?(sheet: string, col: number, lo: number, hi: number): Array<[number, number]>
  /** something that sits at a line and is not gone with it */
  near(sheet: string, axis: AxisName, i: number): number
  /** a count of lines from the top, `n` > 0 */
  upto(sheet: string, axis: AxisName, n: number): number
  /** does this reader change nothing on this sheet? */
  still(sheet: string): boolean
}

/** What each field of a sheet holds. `address`: `mapProp` reads it. */
export const SHEET_FIELDS: Readonly<Record<string, 'address' | 'none' | 'cells' | 'sizes'>> = {
  // a spreadsheet's
  cells: 'cells', cols: 'sizes', rows: 'sizes',
  merges: 'address', validations: 'address', protectedRanges: 'address', rowOutline: 'address', colOutline: 'address',
  pageSetup: 'address', frozen: 'address', 'chartAt:': 'address', 'chartData:': 'address', filter: 'address', 'filterBy:': 'address', 'cfRule:': 'address',
  // a dataset's: the columns that an expression names. `formula:` is no field: it stands for `Column.formula`,
  // by the column's id (`formulaKey`).
  condfmt: 'address', steps: 'address', 'formula:': 'address',
  // a table's place on one
  placed: 'address',
  // where they are kept in a file (sync/session.ts)
  lines: 'none',
  id: 'none', name: 'none', kind: 'none', comments: 'none', protect: 'none', 'chart:': 'none', tabColor: 'none', hidden: 'none',
  // a dataset's: rows and columns by identity already
  columns: 'none', rids: 'none', nextRid: 'none', data: 'none', source: 'none', totals: 'none',
  excelState: 'none', tableName: 'none', tableViews: 'none', view: 'none', views: 'none', filters: 'none', sort: 'none', from: 'none', query: 'none', pivot: 'address', derived: 'none',
}
/**
 * WHAT A REFERENCE POINTS TO, for every way to write one and every place it can stand (docs/dash-collab.md §6.9c).
 *
 * `identity`: the sheet, the row and the column themselves. Whoever renames, inserts or deletes at the same
 * moment, for everybody it says the same cells, and it is whole again when a row that it lost is back.
 * `text`: the words as they stand. They go along with what the same person does; what two people do at the
 * same moment changes nothing in them.
 * test-dash-addresses.ts tries each one, and fails when the model has a field with text in it that is not here.
 */
export const REFERENCES: Readonly<Record<string, { by: 'identity' | 'text' | 'none'; why: string }>> = {
  // the ways to write one
  'B5': { by: 'identity', why: 'a cell of this sheet' },
  '$B$5': { by: 'identity', why: 'the $ says what filling down does, not which cell it is' },
  'B5:B7': { by: 'identity', why: 'both ends, and it is cut short while one of them is deleted' },
  'B:B': { by: 'identity', why: 'a whole column: the column; it has no last row' },
  '5:5': { by: 'identity', why: 'a whole row' },
  'B5:B1048576': { by: 'identity', why: 'to the last row, which stays the last one while rows are put in; a row deleted makes it one shorter, as in Excel, and it is read as far as the sheet goes' },
  'O!B5': { by: 'identity', why: 'the sheet too, whatever it is called' },
  'O!B5:O!B7': { by: 'identity', why: 'the sheet named at both ends is one range, and stays written so' },
  'B5#': { by: 'identity', why: 'what spills from a cell, by that cell' },
  '#REF!': { by: 'identity', why: 'what is gone, for as long as it may come back' },
  'Costs!B5': { by: 'text', why: 'there is no sheet of that name yet; the next edit of somebody who has one ties it (crdt.ts `bind`)' },
  'TaxRate': { by: 'text', why: 'a name is a word; what it stands for is by identity (names)' },
  'Sales[Amount]': { by: 'identity', why: 'the dataset and the column, whatever they are called; `#REF!` while one of them is deleted' },
  'T!A5': { by: 'text', why: 'the fifth row of a dataset, whichever that is: it is sorted and filtered, and its cells have no address' },
  '[1]Jan!B2': { by: 'text', why: 'another workbook' },
  // where they stand
  'cell.f': { by: 'identity', why: 'a formula in a spreadsheet' }, 'cell.xlsxF': { by: 'identity', why: 'Excel’s own formula, kept beside a value' }, 'cell.xlsxArray': { by: 'identity', why: 'the block it filled' }, 'cell.hereF': { by: 'identity', why: 'what dash would work out instead' },
  'over.f': { by: 'identity', why: 'a formula in one cell of a dataset' },
  'DashDoc.rand': { by: 'none', why: 'a number from F9' },
  'DashDoc.fits': { by: 'none', why: 'a time, in files' },
  'DefinedName.ref': { by: 'identity', why: 'and it stays, as #REF!, when all of it is deleted' }, 'DefinedName.xlsx': { by: 'identity', why: 'the same as Excel wrote it' },
  'sheet.merges': { by: 'identity', why: 'both corners' }, 'sheet.validations': { by: 'identity', why: 'the cells, and the formula of the rule' }, 'sheet.protectedRanges': { by: 'identity', why: 'the cells' },
  'sheet.rowOutline': { by: 'identity', why: 'groups by both ends, hidden rows one by one' }, 'sheet.colOutline': { by: 'identity', why: 'the same for columns' }, 'sheet.pageSetup': { by: 'identity', why: 'print area, and rows and columns on every page' },
  'sheet.filter': { by: 'identity', why: 'the range that is filtered' }, 'sheet.filterBy:': { by: 'identity', why: 'the column, and the rows that its condition hid, one by one' },
  'sheet.cfRule:': { by: 'identity', why: 'the cells that a conditional format is about, and what its formula names with a $; what it names without one is a distance from the cell (relform.ts)' },
  'sheet.pivot': { by: 'identity', why: 'the cells of a spreadsheet that a pivot is made from, and the column that each of its fields is; one from a dataset has ids only' },
  'sheet.frozen': { by: 'identity', why: 'the last row and column that stay' }, 'sheet.chartAt:': { by: 'identity', why: 'the cell it sits on' }, 'sheet.chartData:': { by: 'identity', why: 'what it is drawn from' }, 'sheet.placed': { by: 'identity', why: 'the cell a table begins at' },
  'Column.formula': { by: 'identity', why: 'the columns of its own dataset that it names' }, 'Column.format': { by: 'none', why: 'a pattern' }, 'Column.seen': { by: 'none', why: 'a pattern' }, 'Column.parsed': { by: 'none', why: 'a pattern' },
  'Column.to': { by: 'identity', why: 'a dataset by its id' }, 'Column.via': { by: 'identity', why: 'a column by its id' }, 'Column.field': { by: 'identity', why: 'a column by its id' },
  'TableSheet.from': { by: 'identity', why: 'a sheet by its id' }, 'TableSheet.steps': { by: 'identity', why: 'the columns of the dataset it is made from that a filter or a new column names, up to a grouping or a join; after that, and in a query (SQL), the words' }, 'TableSheet.totals': { by: 'text', why: 'the same' }, 'TableSheet.condfmt': { by: 'identity', why: 'columns by their ids; a rule’s own expression names them by identity too' },
  'TableView.by': { by: 'identity', why: 'a column by its id' }, 'TableView.cover': { by: 'identity', why: 'a column by its id' },
  'Measure.expr': { by: 'text', why: 'an expression about the columns of its dataset' }, 'Measure.grain': { by: 'identity', why: 'a sheet by its id' },
  'Tile.bind': { by: 'identity', why: 'a sheet and columns by their ids' }, 'OpenChart.sheet': { by: 'identity', why: 'a sheet by its id' }, 'OpenChart.binding': { by: 'identity', why: 'columns by their ids' },
  'StoryStep.sheet': { by: 'identity', why: 'a sheet by its id' }, 'StoryStep.chart': { by: 'identity', why: 'columns by their ids' }, 'StoryStep.viz': { by: 'identity', why: 'columns by their ids' },
  'Comment.anchor': { by: 'identity', why: 'a column and a row by their ids' }, 'DataRule.formula': { by: 'identity', why: 'see validations; in a dataset it is about its own columns' }, 'RangeValidation.ref': { by: 'identity', why: 'see validations' },
}
export const formulaKey = (col: string): string => `formula:${col}`
/** the field of a sheet that a key means, a column's formula too */
export function readField(s: object, key: string): unknown {
  if (!key.startsWith('formula:')) return (s as Record<string, unknown>)[key]
  return (s as { columns?: Array<{ id: string; formula?: string }> }).columns?.find((c) => c.id === key.slice(8))?.formula
}
export function writeField(s: object, key: string, v: unknown): void {
  const at = key.startsWith('formula:') ? (s as { columns?: Array<{ id: string }> }).columns?.find((c) => c.id === key.slice(8)) : s, k = at === s ? key : 'formula'
  if (at) if (v === undefined) delete (at as Record<string, unknown>)[k]; else (at as Record<string, unknown>)[k] = v
}
/** the field a key is, `chartAt:x3` being `chartAt:` */
export const fieldOf = (key: string): string => key.slice(0, key.indexOf(':') + 1) || key

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isN = (v: unknown): v is number => (typeof v === 'number' ? Number.isInteger(v) && v >= 0 : typeof v === 'string')

/** The formulas of a cell or a correction. The same object when nothing changed. */
export function mapCell<T extends object>(cell: T, self: string, m: Reader): T {
  let out: Record<string, unknown> | null = null
  for (const k of CELL_FIELDS) {
    const v = (cell as Record<string, unknown>)[k]
    if (typeof v !== 'string') continue
    const n = m.text(v, self)
    if (n !== v) (out ??= { ...cell } as Record<string, unknown>)[k] = n
  }
  return (out ?? cell) as T
}
/** `f` the formula, `xlsxF` Excel's own words for one, `xlsxArray` the block it filled */
export const CELL_FIELDS = ['f', 'xlsxF', 'xlsxArray', 'hereF'] as const

/** a list of areas, less those that are gone */
const areas = (ref: string): string => (ref.includes(REF_ERR) ? ref.split(',').filter((p) => p.trim() !== REF_ERR).join(',') || REF_ERR : ref)

/** The value of one field of a sheet, read. The same value when nothing changed, and
 *  undefined when nothing is left of it. `sheet` is the sheet it is on. */
export function mapProp(sheet: string, key: string, v: unknown, m: Reader): unknown {
  if (SHEET_FIELDS[fieldOf(key)] !== 'address') return v
  const same = JSON.stringify(v)
  const next = read(sheet, key, v, m)
  return JSON.stringify(next) === same ? v : next
}

/** the first cell of a list of areas */
const first = (ref: string): At => { let at: At = { row: 0, col: 0 }, had = false; mapRefs(ref, (u) => { if (!had) { had = true; at = { row: u.to ? Math.min(u.from.row, u.to.row) : u.from.row, col: u.to ? Math.min(u.from.col, u.to.col) : u.from.col } } return u.text }); return at }
/** in a rule of a column this is what it is about, whatever a column is called (condfmt.ts) */
const VALUE: ReadonlySet<string> = new Set(['value'])
function read(sheet: string, key: string, v: unknown, m: Reader): unknown {
  const list = (f: (e: Record<string, unknown>) => unknown): unknown => {
    if (!Array.isArray(v)) return v
    const out = v.map((e) => (isObj(e) ? f(e) : e)).filter((e) => e !== null)
    return out.length || !v.length ? out : undefined
  }
  const ref = (s: string, on = sheet): string => (m.ids ? m.text(s, on) : areas(m.text(s, on)))
  switch (fieldOf(key)) {
    case 'formula:': return typeof v === 'string' && m.column ? m.column(v, sheet) : v
    case 'condfmt': return isObj(v) && m.column ? Object.fromEntries(Object.entries(v).map(([c, l]) => [c, Array.isArray(l) ? l.map((r) => (isObj(r) && typeof r.expr === 'string' ? { ...r, expr: m.column!(r.expr, sheet, VALUE) } : r)) : l])) : v
    case 'steps': {
      const on = m.from?.(sheet)
      if (on === undefined || !m.column) return v
      // (what an earlier step made is called what it says, and after a grouping or a join the columns are others)
      const made = new Set<string>()
      let ours = true
      const say = (x: unknown): string => (ours ? m.column!(x as string, on, made) : x as string)
      return list((e) => {
        const to = { ...e, ...(typeof e.where === 'string' ? { where: say(e.where) } : {}), ...(e.op === 'derive' && typeof e.expr === 'string' ? { expr: say(e.expr) } : {}) }
        if (e.op === 'derive' || e.op === 'split') for (const x of e.op === 'derive' ? [e.name, e.col] : Array.isArray(e.into) ? e.into.flatMap((c) => (isObj(c) ? [c.name, c.id] : [])) : []) made.add(String(x).toLowerCase())
        else if (!['import', 'filter', 'sort', 'limit', 'type'].includes(String(e.op))) ours = false
        return to
      })
    }
    case 'merges': return list((e) => {
      if (!isN(e.r0) || !isN(e.r1) || !isN(e.c0) || !isN(e.c1)) return e
      const r = m.span(sheet, 'row', e.r0, e.r1), c = m.span(sheet, 'col', e.c0, e.c1)
      // down to one cell it merges nothing, and Excel drops it too
      if (!r || !c || (r[0] === r[1] && c[0] === c[1])) { m.lost++; return null }
      return { ...e, r0: r[0], r1: r[1], c0: c[0], c1: c[1] }
    })
    case 'validations': return list((e) => {
      const to = typeof e.ref === 'string' ? ref(e.ref) : e.ref
      if (to === REF_ERR && e.ref !== REF_ERR) return null
      const rule = isObj(e.rule) && typeof e.rule.formula === 'string' ? { ...e.rule, formula: m.text(e.rule.formula, sheet) } : e.rule
      return { ...e, ...(e.ref === undefined ? {} : { ref: to }), ...(e.rule === undefined ? {} : { rule }) }
    })
    case 'protectedRanges': return list((e) => {
      const to = typeof e.ref === 'string' ? ref(e.ref) : e.ref
      return to === REF_ERR && e.ref !== REF_ERR ? null : { ...e, ...(e.ref === undefined ? {} : { ref: to }) }
    })
    case 'rowOutline': case 'colOutline': {
      if (!isObj(v)) return v
      const axis: AxisName = key === 'rowOutline' ? 'row' : 'col', out: Record<string, unknown> = { ...v }
      for (const k of ['levels', 'hidden']) {
        if (!Array.isArray(v[k])) continue
        const runs = (k === 'hidden' ? apart(v[k] as unknown[], axis) : v[k] as unknown[]).flatMap((e) => {
          if (!Array.isArray(e) || !isN(e[0]) || !isN(e[1])) return [e]
          // (a row put in among hidden ones shows; one put into a group is in it)
          if (k === 'hidden') return m.lines(sheet, axis, e[0], e[1]) as unknown[]
          const s = m.span(sheet, axis, e[0], e[1])
          return s ? [[...s, ...e.slice(2)]] : []
        })
        // (in order: those of deleted rows were written after the rest)
        const one = m.ids ? runs : joined(k === 'hidden' ? runs.sort((x, y) => (Array.isArray(x) && Array.isArray(y) ? x[0] - y[0] : 0)) : runs)
        if (k === 'levels' && one.length < runs.length) m.lost++ // (that they were two, for when a row comes back between them)
        if (runs.length) out[k] = one; else delete out[k]
      }
      if (Array.isArray(v.collapsed)) {
        const c = v.collapsed.flatMap((i) => (isN(i) ? m.span(sheet, axis, i, i)?.slice(0, 1) ?? [] : [i]))
        if (c.length) out.collapsed = c; else delete out.collapsed
      }
      return Object.keys(out).length ? out : undefined
    }
    case 'cfRule:': {
      if (!isObj(v) || typeof v.ref !== 'string') return v
      const to = ref(v.ref)
      if (to === REF_ERR && v.ref !== REF_ERR) return undefined
      const f = isObj(v.rule) ? v.rule.f : undefined, form = typeof f === 'string' ? toRel(f, first(v.ref)) : isRel(f) ? f : null
      if (!form) return { ...v, ref: to }
      const moved = mapRel(form, (axis, lo, hi) => { const s = m.span(sheet, axis, lo, hi); if (!s) m.lost++; return s })
      return { ...v, ref: to, rule: { ...(v.rule as object), f: m.ids ? moved : fromRel(moved, first(to)) } }
    }
    case 'filter': {
      if (!isObj(v) || typeof v.ref !== 'string') return v
      const { ref: _, ...rest } = v, to = m.text(v.ref, sheet)
      return to === REF_ERR && v.ref !== REF_ERR ? rest : { ...v, ref: to } // (all of it deleted: no filter)
    }
    case 'filterBy:': {
      if (!isObj(v) || !isN(v.c)) return v
      const c = m.span(sheet, 'col', v.c, v.c)
      if (!c) return undefined
      return { ...v, c: c[0], ...(Array.isArray(v.hidden) ? { hidden: hiddenLines(v.hidden, sheet, 'row', m, v.c) } : {}) }
    }
    case 'pageSetup': {
      if (!isObj(v)) return v
      const out: Record<string, unknown> = { ...v }
      for (const k of ['printArea', 'titleRows', 'titleCols']) {
        if (typeof v[k] !== 'string') continue
        const to = ref(v[k])
        if (to === REF_ERR && v[k] !== REF_ERR) delete out[k]; else out[k] = to
      }
      return Object.keys(out).length ? out : undefined
    }
    case 'frozen': {
      if (!isObj(v)) return v
      const out: Record<string, unknown> = { ...v }
      for (const [k, axis] of [['rows', 'row'], ['cols', 'col']] as const) if (isN(v[k]) && v[k] !== 0) out[k] = m.upto(sheet, axis, v[k])
      return !out.rows && !out.cols && Object.keys(out).every((k) => k === 'rows' || k === 'cols') ? undefined : out
    }
    case 'chartAt:': {
      if (!isObj(v) || !isN(v.r) || !isN(v.c)) return v
      const was = m.lost, r = m.near(sheet, 'row', v.r), noRow = m.lost > was, c = m.near(sheet, 'col', v.c), noCol = m.lost > was + (noRow ? 1 : 0)
      // its own row is gone: it goes to the top of what is there now
      return { ...v, r, c, ...(noRow && 'dy' in v ? { dy: 0 } : {}), ...(noCol && 'dx' in v ? { dx: 0 } : {}) }
    }
    case 'chartData:': {
      if (!isObj(v) || !Array.isArray(v.series)) return v
      const on = typeof v.on === 'string' ? v.on : sheet
      return {
        ...v, ...(typeof v.cats === 'string' ? { cats: ref(v.cats, on) } : {}),
        series: v.series.map((s) => (isObj(s) ? { ...s, ...(typeof s.values === 'string' ? { values: ref(s.values, on) } : {}), ...(typeof s.name === 'string' ? { name: ref(s.name, on) } : {}) } : s)),
      }
    }
    case 'pivot': {
      const c = isObj(v) ? v.cells : undefined
      if (!isObj(v) || !isObj(c) || typeof c.ref !== 'string' || typeof v.from !== 'string') return v
      return { ...v, cells: { ...c, ref: ref(c.ref, v.from), ...(isObj(c.cols) ? { cols: Object.fromEntries(Object.entries(c.cols).map(([k, x]) => [k, typeof x === 'string' ? ref(x, v.from as string) : x])) } : {}) } }
    }
    case 'placed':
      return isObj(v) && typeof v.on === 'string' && isN(v.r) && isN(v.c) ? { ...v, r: m.near(v.on, 'row', v.r), c: m.near(v.on, 'col', v.c) } : v
    default: return v
  }
}
/** rows that are hidden, one by one: a row put in among them shows, and one that is gone is hidden again when it is back.
 *  `col`: what a condition on this column hid are its records, and they stay hidden wherever somebody's sort takes them */
function hiddenLines(runs: unknown[], sheet: string, axis: AxisName, m: Reader, col?: number): unknown[] {
  runs = apart(runs, axis)
  const to = runs.flatMap((e) => (Array.isArray(e) && isN(e[0]) && isN(e[1]) ? (col !== undefined && m.records ? m.records(sheet, col, e[0], e[1]) : m.lines(sheet, axis, e[0], e[1])) as unknown[] : [e]))
  const many = (l: unknown[]): number => l.reduce((n: number, e) => (Array.isArray(e) && typeof e[0] === 'number' && typeof e[1] === 'number' ? n + e[1] - e[0] + 1 : n), 0)
  if (!m.ids && many(to) < many(runs)) m.lost++
  return m.ids ? to : joined(to.sort((x, y) => (Array.isArray(x) && Array.isArray(y) ? x[0] - y[0] : 0)))
}
/** Runs that lie over each other or far past the end of the sheet, which dash never writes, are made what they say: 100,000 times
 *  the whole sheet is gone through once. (A line of the sheet keeps its number, so with rows deleted the last ones are past the end.) */
function apart(runs: unknown[], axis: AxisName): unknown[] {
  const far = 2 * MAX_LINES[axis]
  const at = (e: unknown): e is [number, number] => Array.isArray(e) && typeof e[0] === 'number' && typeof e[1] === 'number' && isN(e[0]) && isN(e[1])
  let end = -1
  if (runs.every((e) => { if (!at(e)) return true; const ok = e[0] > end && e[1] < far; end = Math.max(end, e[1]); return ok })) return runs
  const out: Array<[number, number]> = []
  for (const [a, to] of runs.filter(at).sort((x, y) => x[0] - y[0])) { const b = Math.min(to, far - 1), p = out[out.length - 1]; if (a > b) continue; if (p && a <= p[1]) p[1] = Math.max(p[1], b); else out.push([a, b]) }
  return [...out, ...runs.filter((e) => !at(e))] // (a line that somebody has put in goes by a name of its own)
}
/** neighbouring runs that say the same are one, which is how an outline is written */
function joined(runs: unknown[]): unknown[] {
  const out: unknown[] = []
  for (const r of runs) {
    const p = out[out.length - 1]
    if (Array.isArray(p) && Array.isArray(r) && typeof p[1] === 'number' && p[1] + 1 === r[0] && JSON.stringify(p.slice(2)) === JSON.stringify(r.slice(2))) out[out.length - 1] = [p[0], ...r.slice(1)]
    else out.push(r)
  }
  return out
}

/** A defined name. An unqualified one belongs to no sheet and stays. */
export function mapName(d: DefinedName, m: Reader): DefinedName {
  if (!isObj(d)) return d
  const f = (s: unknown): unknown => (typeof s === 'string' ? m.text(s, '') : s)
  const ref = f(d.ref), now = f(d.xlsx?.now), was = f(d.xlsx?.was)
  if (ref === d.ref && now === d.xlsx?.now && was === d.xlsx?.was) return d
  return { ...d, ...(d.ref === undefined ? {} : { ref: ref as string }), ...(d.xlsx ? { xlsx: { ...d.xlsx, now: now as string, was: was as string } } : {}) }
}

/** the name of a sheet, or '' */
export type SheetNames = { id(name: string): string | undefined; name(id: string): string | undefined
  /** all of it in one text, for `same` (sync/crdt.ts `owners`) */
  said?: string; same?(o: SheetNames): boolean
  /** by the name in small letters: the sheet, and what it is called when it is shown */
  all?: ReadonlyMap<string, readonly [id: string, name: string | undefined]>
  /** …or one that is deleted, which a step from before may mean (`id` does not know it) */
  gone?(name: string): string | undefined
  /** is it another kind of sheet than a spreadsheet? */
  flat?(id: string): boolean
  /** the dataset that a word before `[…]` means, and the word for one that is shown */
  table?(word: string): string | undefined
  word?(id: string): string | undefined
  words?: ReadonlyMap<string, string>; flats?: readonly string[]
  columns?(id: string): ColumnNames | undefined
  from?(id: string): string | undefined }
/** the columns of a dataset: which one a word means, and what it is called */
export interface ColumnNames { at(word: string): string | undefined; name(id: string): string | undefined; readonly said: string }
export function sheetNames(sheets: ReadonlyArray<Pick<Sheet, 'id' | 'name'>>): SheetNames {
  let byName: Map<string, string> | undefined, byId: Map<string, string> | undefined
  const read = (): void => { // when somebody asks: most never do
    byName = new Map()
    byId = new Map()
    for (const s of sheets) {
      const k = String(s.name).toLowerCase()
      if (!byName.has(k)) byName.set(k, s.id)
      if (!byId.has(s.id)) byId.set(s.id, s.name) // (a list may go on with the names they had before)
    }
  }
  return { id: (n) => { if (!byName) read(); return byName!.get(n.toLowerCase()) }, name: (id) => { if (!byId) read(); return byId!.get(id) } }
}

/** One reference with its corners moved; null when nothing is left of it. */
export function moveUnit(u: RefUnit, span: (axis: AxisName, lo: number, hi: number) => [number, number] | null): string | null {
  if (!u.to) {
    const r = span('row', u.from.row, u.from.row), c = r && span('col', u.from.col, u.from.col)
    return r && c ? qualify(u.sheet, formatRef({ ...u.from, row: r[0], col: c[0] })) : null
  }
  const go = (axis: AxisName, a: number, b: number): [number, number] | null => {
    const s = span(axis, Math.min(a, b), Math.max(a, b))
    return s && a > b ? [s[1], s[0]] : s
  }
  // a whole column has no last row to move
  const r = u.whole === 'col' ? [u.from.row, u.to.row] as const : go('row', u.from.row, u.to.row)
  const c = u.whole === 'row' ? [u.from.col, u.to.col] as const : go('col', u.from.col, u.to.col)
  if (!r || !c) return null
  return qualify(u.sheet, formatSpan({ ...u.from, row: r[0], col: c[0] }, { ...u.to, row: r[1], col: c[1] }, u.whole), u.to.twice)
}

/** A row or column insert (`count` > 0) or delete, as a reader: what each address becomes. */
export function shiftReader(sheet: string, axis: AxisName, at: number, count: number, names: SheetNames): Reader {
  const end = MAX_LINES[axis], gone = count < 0 ? -count : 0
  const m: Reader = {
    lost: 0,
    still: (s) => s !== sheet,
    span(s, ax, lo, hi) {
      // (the whole width of a sheet stays it)
      if (s !== sheet || ax !== axis || (lo === 0 && hi === end - 1)) return [lo, hi]
      if (!gone) {
        const a = lo >= at ? lo + count : lo, b = hi >= at ? hi + count : hi
        // (…and it is all of it now, which its text would go on saying whatever comes)
        if (b >= end || (a === 0 && b === end - 1)) m.lost++
        return a >= end ? null : [a, Math.min(b, end - 1)]
      }
      const inLo = lo >= at && lo < at + gone, inHi = hi >= at && hi < at + gone
      if (inLo || inHi) m.lost++
      const a = inLo ? at : lo >= at ? lo - gone : lo, b = inHi ? at - 1 : hi >= at ? hi - gone : hi
      return a <= b ? [a, b] : null
    },
    lines(s, ax, lo, hi) {
      const r = m.span(s, ax, lo, hi)
      return !r ? [] : s === sheet && ax === axis && !gone && lo < at && hi >= at && !(lo === 0 && hi === end - 1) ? [[lo, at - 1], ...(at + count < end ? [[at + count, r[1]] as [number, number]] : [])] : [r]
    },
    near(s, ax, i) {
      if (s !== sheet || ax !== axis || i < at) return i
      if (gone) { if (i < at + gone) { m.lost++; return at } return i - gone }
      if (i + count >= end) m.lost++
      return Math.min(i + count, end - 1)
    },
    upto(s, ax, n) {
      if (s !== sheet || ax !== axis || n <= at) return n
      if (!gone) return Math.min(n + count, end)
      if (n <= at + gone) m.lost++
      return n - Math.min(gone, n - at)
    },
    text(src, self) {
      // nearly every formula in a large workbook: nothing to move, and no walk
      if (self !== sheet && src.indexOf('!') < 0) return src
      return mapRefs(src, (u) => {
        if ((u.sheet === undefined ? self : names.id(u.sheet)) !== sheet) return u.text
        if (u.whole && u.whole !== axis) return u.text
        const lo = axis === 'row' ? Math.max(u.from.row, u.to?.row ?? 0) : Math.max(u.from.col, u.to?.col ?? 0)
        if (lo < at) return u.text
        const to = moveUnit(u, (ax, a, b) => m.span(sheet, ax, a, b))
        if (to === null) m.lost++
        return to ?? REF_ERR
      })
    },
  }
  return m
}
