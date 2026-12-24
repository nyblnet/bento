// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Addresses to identities and back (lines.ts). Design: docs/dash-collab.md §6.9.
//
// What an edit says travels, and is kept (registers, stash, log), in identities; the
// document has places. On a sheet nobody ever put a line into or took one out of the two
// are the same text, and nothing here does anything.
//
// WHAT A DELETE CUT SHORT. `=SUM(A1:A3)` with row 3 deleted reads `=SUM(A1:A2)`, and the
// text no longer says that it once ended at row 3. Another copy may put a row between 2
// and 3 at that same moment, and has it inside the range. So for an address that lost
// something the state keeps the identities it had (`Lost`), and what the document shows is
// worked out from those: the same on every copy, whichever edit it heard of first.

import { formatRef, formatSpan, mapRefs, parseRef, qualify, REF_ERR, type RefUnit } from '../a1.ts'
import type { DefinedName, Sheet } from '../model.ts'
import { CELL_FIELDS, SHEET_FIELDS, fieldOf, mapCell, mapName, mapProp, type Reader, type SheetNames } from '../addresses.ts'
import { MAX_LINES, isLineId, lineId, splitId, type Axis, type AxisName, type LineId, type LineRun, Lines } from './lines.ts'

/** one reference by identity: [sheet ('' = the formula's own), corner, corner, whole] */
type Corner = [LineId, LineId, number] // row, column, 1 = $row + 2 = $column
export type Canon = [string, Corner, (Corner | 0)?, ('row' | 'col')?]
/** which references of a formula, counted from the left, `#REF!` too, and what they are */
export type Lost = Array<[number, Canon]>
/** of one cell or correction, per field */
export type LostCell = Partial<Record<typeof CELL_FIELDS[number], Lost>>

const FLAT = new Lines()
const MARK = '\u0001'
/** Before a name in place of a sheet's id: no sheet had that name when it was written. It stays the
 *  name for everybody, whatever is called that later, until somebody's edit says which it is
 *  (crdt.ts `bind`). No id begins with this (model.ts `isSafeId`). */
export const LOOSE = '\u0002'
/** stands where a reference of the list goes */
const HERE = REF_ERR
const isCorner = (c: unknown): c is Corner => Array.isArray(c) && isLineId(c[0]) && isLineId(c[1]) && Number.isInteger(c[2])
const isCanon = (c: unknown): c is Canon => Array.isArray(c) && typeof c[0] === 'string' && isCorner(c[1]) && (!c[2] || isCorner(c[2])) && (!c[3] || c[3] === 'row' || c[3] === 'col')
export const isLost = (v: unknown): v is Lost => Array.isArray(v) && v.every((x) => Array.isArray(x) && Number.isInteger(x[0]) && isCanon(x[1]))

/** may a field say a sheet's name? Only the formula of a rule does; the rest are places on their own sheet */
const names = (key: string, v: unknown, mark: string): boolean => key === 'validations' && !!v && JSON.stringify(v).includes(mark)
export class Codec {
  private readonly lines: Lines
  readonly names: SheetNames
  constructor(lines: Lines, names: SheetNames) { this.lines = lines; this.names = names }

  get plain(): boolean { return this.lines.plain }
  /** A dataset's rows are its own business (rowcol.ts): an address into one is a plain place. Lines a
   *  sheet of that name had put in while it was a spreadsheet do not count. */
  axis(sheet: string, a: AxisName): Axis { return this.names.flat?.(sheet) ? FLAT.of('', a) : this.lines.of(sheet, a) }
  private moved(sheet: string): boolean { return !this.names.flat?.(sheet) && this.lines.moved(sheet) }
  private on(u: RefUnit, self: string): string | undefined { return u.sheet === undefined ? self : this.names.id(u.sheet) }

  private canon(u: RefUnit, self: string): Canon {
    const on = this.on(u, self) ?? LOOSE + u.sheet!, r = this.axis(on, 'row'), c = this.axis(on, 'col')
    const full = (ax: AxisName): boolean => !!u.to && Math.min(ax === 'row' ? u.from.row : u.from.col, ax === 'row' ? u.to.row : u.to.col) === 0
      && Math.max(ax === 'row' ? u.from.row : u.from.col, ax === 'row' ? u.to.row : u.to.col) === MAX_LINES[ax] - 1
    const fr = full('row'), fc = full('col')
    const corner = (x: RefUnit['from']): Corner => [fr ? x.row : r.at(x.row), fc ? x.col : c.at(x.col), (x.absRow ? 1 : 0) + (x.absCol ? 2 : 0) + (x.twice ? 4 : 0)]
    return [u.sheet === undefined ? '' : on, corner(u.from), ...(u.to ? [corner(u.to), ...(u.whole ? [u.whole] as const : [])] as [Corner, ('row' | 'col')?] : [])] as Canon
  }

  /** a formula in identities; `kept`: what is known of it that the text no longer says */
  encText(src: string, self: string, kept?: Lost): string {
    // (which sheet, and not what it is called: somebody may be giving that name to another)
    if (src.indexOf('!') < 0 && !this.moved(self) && !kept) return src
    const list: Lost = []
    let i = -1
    const err = (text: string): string => { if (text === REF_ERR) { i++; const k = kept?.find((x) => x[0] === i); if (k) { list.push(k); return HERE } } return text }
    const out = mapRefs(src, (u) => {
      i++
      const k = kept?.find((x) => x[0] === i)
      if (k) { list.push(k); return HERE }
      const on = this.on(u, self)
      if (on === undefined) { list.push([i, this.canon(u, self)]); return HERE }
      if (u.sheet === undefined && !this.moved(on)) return u.text
      const c = this.canon(u, self), at = (x: Corner): boolean => typeof x[0] === 'number' && typeof x[1] === 'number' && x[0] < MAX_LINES.row && x[1] < MAX_LINES.col
      if (!at(c[1]) || (c[2] && !at(c[2])) || c[0]) { list.push([i, c]); return HERE }
      const ref = (x: Corner): RefUnit['from'] => ({ row: x[0] as number, col: x[1] as number, absRow: !!(x[2] & 1), absCol: !!(x[2] & 2), ...(x[2] & 4 ? { twice: true as const } : {}) })
      return qualify(u.sheet, c[2] ? formatSpan(ref(c[1]), ref(c[2]), u.whole) : formatRef(ref(c[1])), !!u.to?.twice)
    }, err)
    return list.length ? MARK + JSON.stringify([out, list]) : out
  }

  /** what a reference says now, and whether all of it is there */
  private show(c: Canon, self: string): { text: string; whole: boolean } {
    const on = c[0] || self, loose = c[0][0] === LOOSE, name = loose ? c[0].slice(1) : c[0] ? this.names.name(c[0]) : undefined
    if (c[0] && name === undefined) return { text: REF_ERR, whole: false } // kept: the sheet may come back
    const r = this.axis(on, 'row'), k = this.axis(on, 'col')
    let whole = !loose
    const sp = (x: Axis, a: LineId, b: LineId, one: boolean): [number, number] | null => {
      if ((a === 0 && b === x.max - 1) || (b === 0 && a === x.max - 1)) return [a as number, b as number]
      const p = x.pos(a), q = one ? p : x.pos(b)
      // (all of it, at the moment: written so it would mean all of it whatever comes and goes)
      if (p >= 0 && q >= 0) { if (!one && Math.min(p, q) === 0 && Math.max(p, q) === x.max - 1) whole = false; return [p, q] }
      whole = false
      if (one) return null
      const s = x.span(a, b)
      return s && this.backwards(x, a, b) ? [s[1], s[0]] : s
    }
    const [f, t, w] = [c[1], c[2] || undefined, c[3]]
    const rows = w === 'col' ? [0, MAX_LINES.row - 1] : sp(r, f[0], t ? t[0] : f[0], !t)
    const cols = w === 'row' ? [0, MAX_LINES.col - 1] : sp(k, f[1], t ? t[1] : f[1], !t)
    if (!rows || !cols) return { text: REF_ERR, whole }
    const at = (i: 0 | 1, x: Corner): RefUnit['from'] => ({ row: rows[i], col: cols[i], absRow: !!(x[2] & 1), absCol: !!(x[2] & 2), ...(x[2] & 4 ? { twice: true as const } : {}) })
    return { text: qualify(name, t ? formatSpan(at(0, f), at(1, t), w) : formatRef(at(0, f)), !!t && !!(t[2] & 4)), whole }
  }
  /** (a range written from its far end keeps the way it was written) */
  private backwards(x: Axis, a: LineId, b: LineId): boolean { return x.near(a) > x.near(b) }

  /** Text in identities, with every reference in the list: one way to say it, whatever its
   *  sheet is called now. */
  spelled(src: string, self: string): string {
    if (src[0] === MARK) return src
    const list: Lost = []
    let i = -1
    const c = (x: RefUnit['from']): Corner => [x.row, x.col, (x.absRow ? 1 : 0) + (x.absCol ? 2 : 0) + (x.twice ? 4 : 0)]
    const out = mapRefs(src, (u) => {
      i++
      const on = this.on(u, self) ?? LOOSE + u.sheet!
      list.push([i, [u.sheet === undefined ? '' : on, c(u.from), ...(u.to ? [c(u.to), ...(u.whole ? [u.whole] as const : [])] as [Corner, ('row' | 'col')?] : [])] as Canon])
      return HERE
    }, (e) => { if (e === REF_ERR) i++; return e })
    return list.length ? MARK + JSON.stringify([out, list]) : out
  }

  /** …and back, as places. `lost` is what the text cannot say, or empty. */
  decText(src: string, self: string): { text: string; lost: Lost } {
    const lost: Lost = []
    let kept: Lost = [], body = src
    if (src[0] === MARK) {
      try {
        const [b, l] = JSON.parse(src.slice(1)) as [unknown, unknown]
        if (typeof b === 'string' && isLost(l)) { body = b; kept = l } else return { text: '', lost }
      } catch { return { text: '', lost } }
    } else if (this.lines.plain || (src.indexOf('!') < 0 && !this.moved(self))) return { text: src, lost }
    let i = -1
    const put = (c: Canon): string => {
      const s = this.show(c, self)
      if (!s.whole) lost.push([i, c])
      return s.text
    }
    const said = new Map(kept)
    const text = mapRefs(body, (u) => {
      i++
      const k = said.get(i)
      if (k) return put(k)
      const on = this.on(u, self)
      if (on === undefined || !this.moved(on)) return u.text
      const c = (x: RefUnit['from']): Corner => [x.row, x.col, (x.absRow ? 1 : 0) + (x.absCol ? 2 : 0) + (x.twice ? 4 : 0)]
      return put([u.sheet === undefined ? '' : on, c(u.from), ...(u.to ? [c(u.to), ...(u.whole ? [u.whole] as const : [])] as [Corner, ('row' | 'col')?] : [])] as Canon)
    }, (e) => { if (e !== REF_ERR) return e; i++; const k = said.get(i); return k ? put(k) : e })
    return { text, lost }
  }

  /** A text of this document as it is by `to`: `to.decText(this.encText(src))`, in one pass. */
  retext(to: Codec, src: string, self: string, kept?: Lost): { text: string; lost: Lost } {
    const lost: Lost = [], said = kept?.length ? new Map(kept) : null, here = this.moved(self)
    if (src.indexOf('!') < 0 && !here && !said) return { text: src, lost }
    let i = -1
    const put = (c: Canon): string => { const s = to.show(c, self); if (!s.whole) lost.push([i, c]); return s.text }
    const text = mapRefs(src, (u) => {
      i++
      const k = said?.get(i)
      return k ? put(k) : u.sheet === undefined && !here ? u.text : put(this.canon(u, self))
    }, (e) => { if (e !== REF_ERR) return e; i++; const k = said?.get(i); return k ? put(k) : e })
    return { text, lost }
  }
  /** …of a whole cell */
  recell<T extends object>(to: Codec, cell: T, self: string, kept?: LostCell): { cell: T; lost?: LostCell } {
    let lost: LostCell | undefined, out: Record<string, unknown> | undefined
    for (const k of CELL_FIELDS) {
      const v = (cell as Record<string, unknown>)[k]
      if (typeof v !== 'string') continue
      const d = this.retext(to, v, self, kept?.[k])
      if (d.text !== v) (out ??= { ...cell } as Record<string, unknown>)[k] = d.text
      if (d.lost.length) (lost ??= {})[k] = d.lost
    }
    return { cell: (out ?? cell) as T, ...(lost ? { lost } : {}) }
  }

  // --- whole cells, fields and names ----------------------------------------

  private encoder(): Reader {
    const n = (v: unknown): v is number => typeof v === 'number'
    return {
      lost: 0, ids: true, still: () => false,
      text: (s, self) => this.encText(s, self),
      span: (sh, a, lo, hi) => (n(lo) && n(hi) ? (lo === 0 && hi === MAX_LINES[a] - 1 ? [lo, hi] : [this.axis(sh, a).at(lo), this.axis(sh, a).at(hi)] as unknown as [number, number]) : [lo, hi]),
      // a run by its first and last line, both of one source
      lines: (sh, a, lo, hi) => this.axis(sh, a).runs(lo, hi - lo + 1).map(([id, k]) => { const [src, i] = splitId(id); return [id, lineId(src, i + k - 1)] as unknown as [number, number] }),
      near: (sh, a, i) => (n(i) ? this.axis(sh, a).at(i) as number : i),
      // the last line it takes in; a line of the sheet's own is written as the count it was
      upto: (sh, a, k) => { const id = n(k) ? this.axis(sh, a).at(k - 1) : k; return (typeof id === 'number' ? id + 1 : id) as number },
    }
  }
  private decoder(gone?: LineRun[]): Reader {
    const m: Reader = {
      lost: 0, still: () => false,
      text: (s, self) => { const d = this.decText(s, self); m.lost += d.lost.length; return d.text },
      span: (sh, a, lo, hi) => {
        if (!isLineId(lo) || !isLineId(hi) || (lo === 0 && hi === MAX_LINES[a] - 1)) return [lo, hi]
        const x = this.axis(sh, a), p = x.pos(lo), q = x.pos(hi)
        if (p >= 0 && q >= 0) return [p, q]
        m.lost++
        return x.span(lo, hi)
      },
      lines: (sh, a, lo, hi) => {
        if (!isLineId(lo) || !isLineId(hi)) return [[lo, hi]]
        const [s, i] = splitId(lo), [e, j] = splitId(hi)
        if (s !== e || j < i) return []
        const out = this.axis(sh, a).places(lo, j - i + 1)
        // the ones that are not there now: kept line by line, not with the field (crdt.ts `hid`)
        if (out.reduce((k, [p, q]) => k + q - p + 1, 0) < j - i + 1) gone?.push([lo, j - i + 1])
        return out
      },
      near: (sh, a, i) => { if (!isLineId(i)) return i; const x = this.axis(sh, a); if (x.pos(i) < 0) m.lost++; return x.near(i) },
      upto: (sh, a, i) => { const id: LineId = typeof i === 'number' ? i - 1 : i; if (!isLineId(id)) return i; const x = this.axis(sh, a); if (x.pos(id) < 0) m.lost++; return x.upto(id) },
    }
    return m
  }

  /** every reference of a cell's formulas, whole ones too: what a cut one was among them */
  allOf(cell: object, self: string, had?: LostCell): LostCell {
    const out: LostCell = {}
    for (const f of CELL_FIELDS) {
      const src = (cell as Record<string, unknown>)[f]
      if (typeof src !== 'string') continue
      const list: Lost = []
      let i = -1
      const old = (): boolean => { const k = had?.[f]?.find((x) => x[0] === i); if (k) list.push(k); return !!k }
      mapRefs(src, (u) => { i++; if (!old() && this.on(u, self) !== undefined) list.push([i, this.canon(u, self)]); return u.text }, (e) => { if (e === REF_ERR) { i++; old() } return e })
      if (list.length) out[f] = list
    }
    return out
  }
  encCell<T extends object>(cell: T, self: string, kept?: LostCell): T {
    if (!kept) return mapCell(cell, self, this.encoder())
    const out = { ...cell } as Record<string, unknown>
    for (const k of CELL_FIELDS) if (typeof out[k] === 'string') out[k] = this.encText(out[k] as string, self, kept[k])
    return out as T
  }
  decCell<T extends object>(cell: T, self: string): { cell: T; lost?: LostCell } {
    let lost: LostCell | undefined, out: Record<string, unknown> | undefined
    for (const k of CELL_FIELDS) {
      const v = (cell as Record<string, unknown>)[k]
      if (typeof v !== 'string') continue
      const d = this.decText(v, self)
      if (d.text !== v) (out ??= { ...cell } as Record<string, unknown>)[k] = d.text
      if (d.lost.length) (lost ??= {})[k] = d.lost
    }
    return { cell: (out ?? cell) as T, ...(lost ? { lost } : {}) }
  }
  encProp(sheet: string, key: string, v: unknown): unknown { return this.lines.plain && !names(key, v, '!') ? v : mapProp(sheet, key, v, this.encoder()) }
  /** `gone`: takes the hidden lines that are not all there */
  decProp(sheet: string, key: string, v: unknown, gone?: LineRun[]): { v: unknown; lost: boolean } {
    if (this.lines.plain && !names(key, v, '\\u0001')) return { v, lost: false }
    const m = this.decoder(gone), out = mapProp(sheet, key, v, m)
    return { v: out, lost: m.lost > 0 }
  }
  encName(v: unknown): unknown { return !v || typeof v !== 'object' ? v : mapName(v as DefinedName, this.encoder()) }
  decName(v: unknown): { v: unknown; lost: boolean } {
    if (!v || typeof v !== 'object' || (this.lines.plain && !JSON.stringify(v).includes('\\u0001'))) return { v, lost: false }
    const m = this.decoder(), out = mapName(v as DefinedName, m)
    return { v: out, lost: m.lost > 0 }
  }

  // --- a whole sheet --------------------------------------------------------

  /** `kept(key)`: what is known of a cell (`g␟B7` style keys are the caller's), a correction or a field */
  encSheet<T extends Sheet>(s: T, kept: (kind: 'cell' | 'over' | 'prop', key: string, v: unknown) => unknown): T {
    const out = { ...s } as Record<string, unknown>
    if (s.kind === 'canvas') {
      out.cells = Object.fromEntries(Object.entries(s.cells ?? {}).map(([k, c]) => { const id = this.key(s.id, k); return [id, kept('cell', id, c)] }))
      for (const [f, a] of [['cols', 'w'], ['rows', 'h']] as const) if (s[f]) out[f] = Object.fromEntries(Object.entries(s[f]).map(([k, v]) => [this.sizeKey(s.id, a + k).slice(1), v]))
    } else if (s.kind === 'table' && s.cells) out.cells = Object.fromEntries(Object.entries(s.cells).map(([k, c]) => [k, kept('over', k, c)]))
    for (const k of Object.keys(out)) if (SHEET_FIELDS[fieldOf(k)] === 'address') out[k] = kept('prop', k, out[k])
    return out as unknown as T
  }
  decSheet<T extends Sheet>(s: T, gone?: (key: string) => LineRun[]): { sheet: T; lost: Array<['cell' | 'over' | 'prop', string, unknown]> } {
    const lost: Array<['cell' | 'over' | 'prop', string, unknown]> = []
    if (this.lines.plain && !Object.values((s as { cells?: Record<string, object> }).cells ?? {}).some((c) => c && CELL_FIELDS.some((f) => (c as Record<string, unknown>)[f]?.toString()[0] === MARK))) return { sheet: s, lost }
    const out = { ...s } as Record<string, unknown>
    if (s.kind === 'canvas' || s.kind === 'table') {
      const cells: Record<string, unknown> = {}
      for (const [k, c] of Object.entries((s.cells ?? {}) as Record<string, object>)) {
        const at = s.kind === 'canvas' ? this.addr(s.id, k) : k
        if (at === null) continue
        const d = c && typeof c === 'object' ? this.decCell(c, s.id) : { cell: c }
        cells[at] = d.cell
        if ('lost' in d && d.lost) lost.push([s.kind === 'canvas' ? 'cell' : 'over', k, d.lost])
      }
      if (s.cells) out.cells = cells
    }
    if (s.kind === 'canvas') for (const [f, a] of [['cols', 'w'], ['rows', 'h']] as const) {
      if (!s[f]) continue
      const to = Object.entries(s[f]).flatMap(([k, v]) => { const x = this.sizeAt(s.id, a + k); return x === null ? [] : [[x.slice(1), v] as const] })
      if (to.length) out[f] = Object.fromEntries(to); else delete out[f]
    }
    for (const k of Object.keys(out)) {
      if (SHEET_FIELDS[fieldOf(k)] !== 'address') continue
      const v = out[k], d = this.decProp(s.id, k, v, gone?.(k))
      if (d.v === undefined) delete out[k]; else out[k] = d.v
      if (d.lost) lost.push(['prop', k, v])
    }
    return { sheet: out as unknown as T, lost }
  }

  // --- cell keys ------------------------------------------------------------
  // `B7` while both its lines are the sheet's own; else `<row>|<column>`, 0-based.

  key(sheet: string, a1: string): string {
    if (!this.moved(sheet)) return a1
    const r = parseRef(a1)
    if (!r) return a1
    return keyOf(this.axis(sheet, 'row').at(r.row), this.axis(sheet, 'col').at(r.col))
  }
  /** the address, or null: its row or column is not there now */
  addr(sheet: string, key: string): string | null {
    if (!this.moved(sheet)) return key.indexOf('|') < 0 ? key : null
    const id = idsOf(key)
    if (!id) return key
    const row = this.axis(sheet, 'row').pos(id[0]), col = this.axis(sheet, 'col').pos(id[1])
    return row < 0 || col < 0 ? null : formatRef({ row, col, absRow: false, absCol: false })
  }
  /** `wC`, `h4`: a width or a height */
  sizeKey(sheet: string, k: string): string {
    if (!this.moved(sheet)) return k
    if (k[0] === 'w') { const r = parseRef(`${k.slice(1)}1`); return r ? sizeOf('w', this.axis(sheet, 'col').at(r.col)) : k }
    const i = Number(k.slice(1)) - 1
    return i >= 0 && Number.isInteger(i) ? sizeOf('h', this.axis(sheet, 'row').at(i)) : k
  }
  sizeAt(sheet: string, k: string): string | null {
    const id = sizeLine(k)
    if (id === null) return k
    const p = this.axis(sheet, k[0] === 'w' ? 'col' : 'row').pos(id)
    return p < 0 ? null : k[0] === 'w' ? `w${formatRef({ row: 0, col: p, absRow: false, absCol: false }).slice(0, -1)}` : `h${p + 1}`
  }
}

export const keyOf = (row: LineId, col: LineId): string => (typeof row === 'number' && typeof col === 'number' && row < MAX_LINES.row && col < MAX_LINES.col
  ? formatRef({ row, col, absRow: false, absCol: false }) : `${row}|${col}`)
/** the two lines of a cell key, or null when it is none */
export function idsOf(key: string): [LineId, LineId] | null {
  const i = key.indexOf('|')
  if (i < 0) { const r = parseRef(key); return r ? [r.row, r.col] : null }
  const id = (s: string): LineId => (/^\d+$/.test(s) ? Number(s) : s)
  const r = id(key.slice(0, i)), c = id(key.slice(i + 1))
  return isLineId(r) && isLineId(c) ? [r, c] : null
}
const sizeOf = (a: 'w' | 'h', id: LineId): string => (typeof id === 'string' || id >= MAX_LINES[a === 'w' ? 'col' : 'row'] ? `${a}|${id}` : a === 'w' ? `w${formatRef({ row: 0, col: id, absRow: false, absCol: false }).slice(0, -1)}` : `h${id + 1}`)
/** the line a size key is about */
export function sizeLine(k: string): LineId | null {
  if (k[1] === '|') { const id = /^\d+$/.test(k.slice(2)) ? Number(k.slice(2)) : k.slice(2); return isLineId(id) ? id : null }
  if (k[0] === 'w') { const r = parseRef(`${k.slice(1)}1`); return r ? r.col : null }
  const i = Number(k.slice(1)) - 1
  return Number.isInteger(i) && i >= 0 ? i : null
}

/** Every block a value in identities names: what has to have arrived before it can be read. */
export function blocksIn(v: unknown, out: Set<string> = new Set()): Set<string> {
  if (typeof v === 'string') {
    if (v[0] === MARK) { try { blocksIn(JSON.parse(v.slice(1)), out) } catch { /* not one */ } } else if (v.length < 180) {
      for (const s of v.split('|')) if (typeof s === 'string' && isLineId(s)) out.add(s.slice(0, s.lastIndexOf('.')))
    }
  } else if (Array.isArray(v)) for (const x of v) blocksIn(x, out)
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k.includes('|')) blocksIn(k, out); blocksIn(x, out) }
  return out
}
