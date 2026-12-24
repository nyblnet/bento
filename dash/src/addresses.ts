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

/** How one reading of the addresses answers. What a line becomes is up to the reader:
 *  another place, or its identity. `lost` counts what could not be said in full: an
 *  address whose line is gone, a range that lost an end. */
export interface Reader {
  lost: number
  /** it answers with identities: nothing may be joined or dropped on their account */
  ids?: true
  /** a formula, or a reference by itself: `=SUM(B2:B9)`, `B2:C4,E5`, `1:2` */
  text(src: string, self: string): string
  span(sheet: string, axis: AxisName, lo: number, hi: number): [number, number] | null
  /** these lines and no others: what is put in among them later is not one of them */
  lines(sheet: string, axis: AxisName, lo: number, hi: number): Array<[number, number]>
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
  pageSetup: 'address', frozen: 'address', 'chartAt:': 'address', 'chartData:': 'address',
  // a table's place on one
  placed: 'address',
  // where they are kept in a file (sync/session.ts)
  lines: 'none',
  id: 'none', name: 'none', kind: 'none', comments: 'none', protect: 'none', 'chart:': 'none', tabColor: 'none', hidden: 'none',
  // a dataset's: rows and columns by identity already
  columns: 'none', rids: 'none', nextRid: 'none', data: 'none', steps: 'none', source: 'none', totals: 'none', condfmt: 'none',
  tableName: 'none', tableViews: 'none', view: 'none', views: 'none', filters: 'none', sort: 'none', from: 'none', query: 'none', pivot: 'none', derived: 'none',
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

function read(sheet: string, key: string, v: unknown, m: Reader): unknown {
  const list = (f: (e: Record<string, unknown>) => unknown): unknown => {
    if (!Array.isArray(v)) return v
    const out = v.map((e) => (isObj(e) ? f(e) : e)).filter((e) => e !== null)
    return out.length || !v.length ? out : undefined
  }
  const ref = (s: string, on = sheet): string => (m.ids ? m.text(s, on) : areas(m.text(s, on)))
  switch (fieldOf(key)) {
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
        const runs = (v[k] as unknown[]).flatMap((e) => {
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
    case 'placed':
      return isObj(v) && typeof v.on === 'string' && isN(v.r) && isN(v.c) ? { ...v, r: m.near(v.on, 'row', v.r), c: m.near(v.on, 'col', v.c) } : v
    default: return v
  }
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
export type SheetNames = { id(name: string): string | undefined; name(id: string): string | undefined }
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
  return qualify(u.sheet, formatSpan({ ...u.from, row: r[0], col: c[0] }, { ...u.to, row: r[1], col: c[1] }, u.whole))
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
        if (b >= end) m.lost++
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
