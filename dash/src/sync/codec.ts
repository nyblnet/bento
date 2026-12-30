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

import { formatRef, formatSpan, mapAll, parseRange, parseRef, qualify, REF_ERR, type RefUnit } from '../a1.ts'
import { columnInTable, columnWord, tableWord } from '../colnames.ts'
import { mapSpec } from '../structured.ts'
import { bindingSpans } from '../xlfn.ts'
import type { DefinedName, Sheet } from '../model.ts'
import { CELL_FIELDS, SHEET_FIELDS, fieldOf, formulaKey, mapCell, mapName, mapProp, type Reader, type SheetNames } from '../addresses.ts'
import { MAX_LINES, isLineId, lineId, splitId, type Axis, type AxisName, type LineId, type LineRun, Lines } from './lines.ts'

/** one reference by identity: [sheet ('' = the formula's own), corner, corner, whole] */
type Corner = [LineId, LineId, number] // row, column, 1 = $row + 2 = $column + 4 = the sheet said twice + 8 = that row, whatever lies in it
/** The cell that a formula is in, where a sort has put it into another row than its record's own. A reference to its own row, `B3` in
 *  row 3, is one to its record, and says the row it lies in. */
export interface Own { rec: LineId; row: LineId; on: string }
type Place = [string, Corner, (Corner | 0)?, ('row' | 'col')?]
/** …or columns: [dataset, the text between the brackets with each column as `COL` id `COL`], and in a formula of
 *  the dataset itself ['', one of them]. With `LOOSE`: a word that was no dataset, or no column, when it was written. */
type Named = [string, string]
export type Canon = Place | Named
/** which references of a formula, counted from the left (what may name something is counted: a place, `#REF!`,
 *  `Sales[…]`, a word, a `[name]`), and what they are */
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
const COL = '\u0003', COLS = /\u0003([^\u0003]*)\u0003/g
const isCanon = (c: unknown): c is Canon => Array.isArray(c) && typeof c[0] === 'string' && (typeof c[1] === 'string' ? c.length === 2 && c[1].length < 4000 && (c[1].includes(COL) || c[1][0] === LOOSE) : isPlace(c))
const isPlace = (c: unknown[]): boolean => isCorner(c[1]) && (!c[2] || isCorner(c[2])) && (!c[3] || c[3] === 'row' || c[3] === 'col')
export const isLost = (v: unknown): v is Lost => Array.isArray(v) && v.every((x) => Array.isArray(x) && Number.isInteger(x[0]) && isCanon(x[1]))

/** may a field say a sheet's name? Only the formula of a rule does; the rest are places on their own sheet */
const names = (key: string, v: unknown): boolean => (key === 'validations' && !!v && /[![]/.test(JSON.stringify(v).slice(1))) || byColumn(key)
/** fields with expressions about columns */
const byColumn = (key: string): boolean => key === 'condfmt' || key === 'steps' || key.startsWith('formula:')
export class Codec {
  readonly lines: Lines
  readonly names: SheetNames
  constructor(lines: Lines, names: SheetNames) { this.lines = lines; this.names = names }

  get plain(): boolean { return this.lines.plain }
  /** A dataset's rows are its own business (rowcol.ts): an address into one is a plain place. Lines a
   *  sheet of that name had put in while it was a spreadsheet do not count. */
  axis(sheet: string, a: AxisName): Axis { return this.names.flat?.(sheet) ? FLAT.of('', a) : this.lines.of(sheet, a) }
  private moved(sheet: string): boolean { return !this.names.flat?.(sheet) && this.lines.moved(sheet) }
  /** …was a list on it sorted? */
  private ordered(sheet: string): boolean { return !this.names.flat?.(sheet) && this.lines.sorted(sheet) }
  /** does a formula on this sheet name columns by a word? */
  private worded(self: string): boolean { return !!this.names.columns?.(self) }
  /** Each thing that a formula may name, in its turn. `column`: the column language, which has no places. */
  private each(src: string, self: string, to: { ref(u: RefUnit, i: number): string; err(i: number): string; /** `loose`: not all of it is known here */
    named(c: Named | null, text: string, i: number, loose: boolean): string }, column = false, but?: ReadonlySet<string>): string {
    let i = -1
    const own = this.names.columns?.(self), spans = own ? bindingSpans(src) : [], word = (w: string, text: string, at = -1): string => {
      // (what LET or LAMBDA calls something is that, whatever a column is called)
      if (spans.length && spans.some((s) => s.from <= at && at < s.to && s.name === w.toLowerCase())) return to.named(null, text, ++i, true)
      const id = but?.has(w.toLowerCase()) ? undefined : own?.at(w)
      if (id !== undefined) return to.named(['', COL + id + COL], text, ++i, false)
      return to.named(own && !/^(?:true|false)$/i.test(w) && !but?.has(w.toLowerCase()) ? ['', LOOSE + text] : null, text, ++i, true)
    }
    return mapAll(src, {
      ref: (u) => (column && u.sheet === undefined && !u.to ? word(u.text, u.text) : to.ref(u, ++i)),
      err: (e) => (e === REF_ERR ? to.err(++i) : e),
      struct: (t, spec, text) => {
        const id = this.names.table?.(t), cols = id === undefined ? undefined : this.names.columns?.(id)
        let any = false, loose = !cols
        const c = mapSpec(spec, (n, _w, was) => { const x = cols?.at(n); if (x === undefined) { loose = true; return COL + LOOSE + was + COL } any = true; return COL + x + COL })
        // (`Sales[[Price]]` is `Sales[Price]`, and is written so)
        return to.named([id ?? LOOSE + t, any ? c.replace(/^\[(\u0003[^\u0003\u0002]*\u0003)\]$/, '$1') : c.includes(COL) ? c : COL + COL + c], text, ++i, loose)
      },
      word,
    })
  }
  /** the words of a formula that are no columns: a name, or what LET calls something */
  private busy(src: string, self: string, column: boolean, but?: ReadonlySet<string>, all = false, kept?: Lost): ReadonlySet<string> {
    const out = new Set<string>(but)
    for (const [, c] of kept ?? []) if (typeof c[1] === 'string' && c[1][0] === LOOSE) out.add(c[1].slice(1).replace(/^\[|\]$/g, '').toLowerCase())
    this.each(src, self, { ref: (u) => u.text, err: () => REF_ERR, named: (_c, text, _i, loose) => { if (loose || all) out.add(text.replace(/^\[|\]$/g, '').toLowerCase()); return text } }, column, but)
    return out
  }
  private on(u: RefUnit, self: string): string | undefined { return u.sheet === undefined ? self : this.names.id(u.sheet) }

  /** …of the cell under this key, or nothing */
  own(sheet: string, key: string | undefined): Own | undefined {
    if (key === undefined || !this.ordered(sheet)) return undefined
    const id = idsOf(key), row = id && this.lines.rowOf(sheet, id[0], id[1])
    return !id || row === null || row === id[0] ? undefined : { rec: id[0], row, on: sheet }
  }

  private canon(u: RefUnit, self: string, own?: Own): Place {
    const on = this.on(u, self) ?? LOOSE + u.sheet!, r = this.axis(on, 'row'), c = this.axis(on, 'col')
    const full = (ax: AxisName): boolean => !!u.to && Math.min(ax === 'row' ? u.from.row : u.from.col, ax === 'row' ? u.to.row : u.to.col) === 0
      && Math.max(ax === 'row' ? u.from.row : u.from.col, ax === 'row' ? u.to.row : u.to.col) === MAX_LINES[ax] - 1
    const fr = full('row'), fc = full('col')
    const corner = (x: RefUnit['from']): Corner => {
      const k = (x.absRow ? 1 : 0) + (x.absCol ? 2 : 0) + (x.twice ? 4 : 0), row = fr ? x.row : r.at(x.row), col = fc ? x.col : c.at(x.col)
      return own && !fr && !x.absRow && on === own.on ? (row === own.row ? [own.rec, col, k] : row === own.rec ? [row, col, k + 8] : [row, col, k]) : [row, col, k]
    }
    return [u.sheet === undefined ? '' : on, corner(u.from), ...(u.to ? [corner(u.to), ...(u.whole ? [u.whole] as const : [])] as [Corner, ('row' | 'col')?] : [])] as Place
  }

  /** a formula in identities; `kept`: what is known of it that the text no longer says */
  encText(src: string, self: string, kept?: Lost, column = false, but?: ReadonlySet<string>, own?: Own): string {
    // (which sheet, and not what it is called: somebody may be giving that name to another)
    if (src.indexOf('!') < 0 && src.indexOf('[') < 0 && !this.moved(self) && !kept && !this.worded(self)) return src
    const list: Lost = []
    const had = (i: number): boolean => { const k = kept?.find((x) => x[0] === i); if (k) list.push(k); return !!k }
    const out = this.each(src, self, {
      ref: (u, i) => {
        if (had(i)) return HERE
        const on = this.on(u, self)
        if (on === undefined) { list.push([i, this.canon(u, self)]); return HERE }
        if (u.sheet === undefined && !this.moved(on)) return u.text
        const c = this.canon(u, self, own), at = (x: Corner): boolean => x[2] < 8 && typeof x[0] === 'number' && typeof x[1] === 'number' && x[0] < MAX_LINES.row && x[1] < MAX_LINES.col
        if (!at(c[1]) || (c[2] && !at(c[2])) || c[0]) { list.push([i, c]); return HERE }
        const ref = (x: Corner): RefUnit['from'] => ({ row: x[0] as number, col: x[1] as number, absRow: !!(x[2] & 1), absCol: !!(x[2] & 2), ...(x[2] & 4 ? { twice: true as const } : {}) })
        return qualify(u.sheet, c[2] ? formatSpan(ref(c[1]), ref(c[2]), u.whole) : formatRef(ref(c[1])), !!u.to?.twice)
      },
      err: (i) => { had(i); return HERE },
      named: (c, text, i) => { if (had(i)) return HERE; if (!c) return text; list.push([i, c]); return HERE },
    }, column, but)
    return list.length ? MARK + JSON.stringify([out, list]) : out
  }

  /** what a reference says now, and whether all of it is there */
  private show(c: Canon, self: string, busy: () => ReadonlySet<string>, own?: Own): { text: string; whole: boolean } {
    if (typeof c[1] === 'string') return this.showNamed(c as Named, self, busy)
    const s = this.showPlace(own ? this.seated(c as Place, self, own) : c as Place, self)
    return this.alike(c as Place, self, own) ? { text: s.text, whole: false } : s
  }
  private showNamed([on, spec]: Named, self: string, busy: () => ReadonlySet<string>): { text: string; whole: boolean } {
    if (!on && spec[0] === LOOSE) return { text: spec.slice(1), whole: false }
    const cols = this.names.columns?.(on || self), gone = { text: REF_ERR, whole: false } // kept: it may come back
    if (!cols && on[0] !== LOOSE) return gone
    let there = true, whole = on[0] !== LOOSE
    const name = (id: string): void => { if (cols?.name(id) === undefined) there = false }
    if (!on) { const id = spec.slice(1, -1); name(id); return there ? { text: columnWord(id, cols!, busy()), whole } : gone }
    const word = on[0] === LOOSE ? tableWord(on.slice(1)) : this.names.word?.(on)
    if (word === undefined) return gone
    const text = spec.startsWith(COL + COL) ? spec.slice(2) : mapSpec(spec, (_n, where, was) => was.replace(COLS, (_, id) => { if (id[0] === LOOSE) { whole = false; return id.slice(1) } name(id); return there ? columnInTable(id, cols!, where) : '' }))
    return there ? { text: `${word}[${text}]`, whole } : gone
  }
  /** Does it say a place that the cell's own record lies in by now? The text reads the same as one to its own row, and cannot tell. */
  private alike(c: Place, self: string, own?: Own): boolean {
    if (c[3] === 'col' || (own && (c[0] || self) !== own.on)) return false
    return [c[1], c[2]].some((k) => !!k && !(k[2] & 1) && (own ? !(k[2] & 8) && k[0] === own.row : !!(k[2] & 8)))
  }
  /** What is known of a cell but for the places that its text says as well (`alike`): a formula that is typed there anew means what it says. */
  unlike(kept: LostCell, self: string, key?: string): LostCell | undefined {
    const own = this.own(self, key), out: LostCell = {}
    for (const f of CELL_FIELDS) {
      const l = kept[f]?.filter(([, c]) => typeof c[1] === 'string' || !this.alike(c as Place, self, own) || !this.showPlace(own ? this.seated(c as Place, self, own) : c as Place, self).whole)
      if (l?.length) out[f] = l
    }
    return Object.keys(out).length ? out : undefined
  }
  /** a reference as the cell has it that is in another row now */
  private seated(c: Place, self: string, own: Own): Place {
    if ((c[0] || self) !== own.on || c[3] === 'col') return c
    const x = (k: Corner): Corner => (k[2] & 9 || k[0] !== own.rec ? k : [own.row, k[1], k[2]])
    return (c[2] ? [c[0], x(c[1]), x(c[2]), ...(c[3] ? [c[3]] : [])] : [c[0], x(c[1])]) as Place
  }
  private showPlace(c: Place, self: string): { text: string; whole: boolean } {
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

  /** the two ends of a range in identities, as rows and columns */
  corners(src: string): [[LineId, LineId], [LineId, LineId]] | null {
    if (src[0] !== MARK) { const r = parseRange(src); return r && [[r.from.row, r.from.col], [r.to.row, r.to.col]] }
    try { const l = (JSON.parse(src.slice(1)) as unknown[])[1]; const c = isLost(l) ? l[0]?.[1] : undefined; return c && typeof c[1] !== 'string' && c[2] ? [[c[1][0], c[1][1]], [(c[2] as Corner)[0], (c[2] as Corner)[1]]] : null } catch { return null }
  }
  /** Text in identities, with every reference in the list: one way to say it, whatever its
   *  sheet is called now. */
  spelled(src: string, self: string): string {
    if (src[0] === MARK) return src
    const list: Lost = []
    const c = (x: RefUnit['from']): Corner => [x.row, x.col, (x.absRow ? 1 : 0) + (x.absCol ? 2 : 0) + (x.twice ? 4 : 0)]
    const out = this.each(src, self, {
      ref: (u, i) => {
        const on = this.on(u, self) ?? LOOSE + u.sheet!
        list.push([i, [u.sheet === undefined ? '' : on, c(u.from), ...(u.to ? [c(u.to), ...(u.whole ? [u.whole] as const : [])] as [Corner, ('row' | 'col')?] : [])] as Place])
        return HERE
      },
      err: () => REF_ERR, named: (n, text, i) => { if (!n) return text; list.push([i, n]); return HERE },
    })
    return list.length ? MARK + JSON.stringify([out, list]) : out
  }

  /** …and back, as places. `lost` is what the text cannot say, or empty. */
  decText(src: string, self: string, column = false, but?: ReadonlySet<string>, own?: Own): { text: string; lost: Lost } {
    const lost: Lost = []
    let kept: Lost = [], body = src
    if (src[0] === MARK) {
      try {
        const [b, l] = JSON.parse(src.slice(1)) as [unknown, unknown]
        if (typeof b === 'string' && isLost(l)) { body = b; kept = l } else return { text: '', lost }
      } catch { return { text: '', lost } }
    } else if (this.lines.plain || (src.indexOf('!') < 0 && !this.moved(self))) return { text: src, lost }
    let words: ReadonlySet<string> | undefined
    const busy = (): ReadonlySet<string> => (words ??= this.busy(body, self, column, but, true, kept))
    const put = (i: number, c: Canon): string => { const s = this.show(c, self, busy, own); if (!s.whole) lost.push([i, c]); return s.text }
    const said = new Map(kept)
    const text = this.each(body, self, {
      ref: (u, i) => {
        const k = said.get(i)
        if (k) return put(i, k)
        const on = this.on(u, self)
        if (on === undefined || !this.moved(on)) return u.text
        const c = (x: RefUnit['from']): Corner => [x.row, x.col, (x.absRow ? 1 : 0) + (x.absCol ? 2 : 0) + (x.twice ? 4 : 0)]
        return put(i, [u.sheet === undefined ? '' : on, c(u.from), ...(u.to ? [c(u.to), ...(u.whole ? [u.whole] as const : [])] as [Corner, ('row' | 'col')?] : [])] as Place)
      },
      err: (i) => { const k = said.get(i); return k ? put(i, k) : REF_ERR },
      named: (_c, t) => t,
    }, column, but)
    return { text, lost }
  }

  /** A text of this document as it is by `to`: `to.decText(this.encText(src))`, in one pass.
   *  `only`: just the datasets and the columns; the places are said by `to` already. */
  retext(to: Codec, src: string, self: string, kept?: Lost, column = false, but?: ReadonlySet<string>, only = false, own?: Own, then?: Own): { text: string; lost: Lost } {
    const lost: Lost = [], said = kept?.length ? new Map(kept) : null, here = this.moved(self)
    if (src.indexOf('!') < 0 && src.indexOf('[') < 0 && !here && !said && !this.worded(self)) return { text: src, lost }
    let words: ReadonlySet<string> | undefined
    const busy = (): ReadonlySet<string> => (words ??= this.busy(src, self, column, but, false, kept))
    const put = (i: number, c: Canon): string => { const s = to.show(c, self, busy, then); if (!s.whole) lost.push([i, c]); return s.text }
    const text = this.each(src, self, {
      ref: (u, i) => { const k = said?.get(i); return k ? put(i, k) : only || (u.sheet === undefined && !here) ? u.text : put(i, this.canon(u, self, own)) },
      err: (i) => { const k = said?.get(i); return k ? put(i, k) : REF_ERR },
      named: (c, t, i) => { const k = said?.get(i) ?? c; return k ? put(i, k) : t },
    }, column, but)
    return { text, lost }
  }
  /** Was something in this (of a cell, or any value with formulas in it) a name of nothing when it was written, and
   *  is one of something now? */
  binds(lost: unknown, self: string, off?: (sheet: string) => boolean): boolean {
    if (typeof lost === 'string') {
      if (lost[0] !== MARK || lost.indexOf('\\u0002') < 0) return false
      try { return this.binds((JSON.parse(lost.slice(1)) as unknown[])[1], self, off) } catch { return false }
    }
    if (!Array.isArray(lost) || !isLost(lost)) return !!lost && typeof lost === 'object' && Object.values(lost).some((v) => this.binds(v, self, off))
    return lost.some(([, c]) => {
      const [on, x] = c, loose = on[0] === LOOSE
      if (typeof x !== 'string') { const id = loose ? this.names.id(on.slice(1)) : undefined; return id !== undefined && this.names.name(id) !== undefined && !off?.(id) }
      if (loose) { const id = this.names.table?.(on.slice(1)); return id !== undefined && !off?.(id) }
      const cols = this.names.columns?.(on || self)
      if (x[0] === LOOSE) return cols?.at(x.slice(1).replace(/^\[|\]$/g, '')) !== undefined
      let is = false
      x.replace(COLS, (m, id: string) => { if (id[0] === LOOSE && cols?.at(id.slice(1).replace(/^\[|\]$/g, '').replace(/'(['[\]#@])/g, '$1')) !== undefined) is = true; return m })
      return is
    })
  }
  /** …without those, so that the text says what they are */
  unbound(lost: Lost): Lost { return lost.filter(([, c]) => (typeof c[1] === 'string' ? !JSON.stringify(c).includes('\\u0002') || this.show(c, '', () => new Set()).text === REF_ERR : c[0][0] !== LOOSE || this.names.name(this.names.id(c[0].slice(1)) ?? '') === undefined)) }
  /** Does it say a dataset or a column that there is here, and not by `to`? */
  formerly(to: Codec, src: string, self: string): boolean {
    if (src.indexOf('[') < 0 && !this.worded(self)) return false
    let is = false
    const has = (cx: Codec): boolean[] => { const l: boolean[] = []; cx.each(src, self, { ref: (u) => u.text, err: () => REF_ERR, named: (_c, t, _i, loose) => { l.push(!loose); return t } }); return l }
    const now = has(to)
    has(this).forEach((x, i) => { if (x && !now[i]) is = true })
    return is
  }
  /** …of a whole cell */
  recell<T extends object>(to: Codec, cell: T, self: string, kept?: LostCell, key?: string): { cell: T; lost?: LostCell } {
    const own = this.own(self, key), then = to.own(self, key)
    let lost: LostCell | undefined, out: Record<string, unknown> | undefined
    for (const k of CELL_FIELDS) {
      const v = (cell as Record<string, unknown>)[k]
      if (typeof v !== 'string') continue
      const d = this.retext(to, v, self, kept?.[k], false, undefined, false, own, then)
      if (d.text !== v) (out ??= { ...cell } as Record<string, unknown>)[k] = d.text
      if (d.lost.length) (lost ??= {})[k] = d.lost
    }
    return { cell: (out ?? cell) as T, ...(lost ? { lost } : {}) }
  }

  // --- whole cells, fields and names ----------------------------------------

  private encoder(own?: Own): Reader {
    const n = (v: unknown): v is number => typeof v === 'number'
    return {
      lost: 0, ids: true, still: () => false,
      text: (s, self) => this.encText(s, self, undefined, false, undefined, own),
      column: (s, on, but) => this.encText(s, on, undefined, true, but), from: this.names.from,
      span: (sh, a, lo, hi) => (n(lo) && n(hi) ? (lo === 0 && hi === MAX_LINES[a] - 1 ? [lo, hi] : [this.axis(sh, a).at(lo), this.axis(sh, a).at(hi)] as unknown as [number, number]) : [lo, hi]),
      // a run by its first and last line, both of one source
      lines: (sh, a, lo, hi) => this.axis(sh, a).runs(lo, hi - lo + 1).map(([id, k]) => { const [src, i] = splitId(id); return [id, lineId(src, i + k - 1)] as unknown as [number, number] }),
      records: (sh, col, lo, hi) => {
        if (!this.ordered(sh)) return this.encoder().lines(sh, 'row', lo, hi)
        const x = this.axis(sh, 'row'), c = this.axis(sh, 'col').at(col), out: Array<[LineId, LineId]> = []
        let had: [string, number] | undefined
        for (const [id, k] of x.runs(lo, hi - lo + 1)) {
          const [src, f] = splitId(id)
          for (let i = 0; i < k; i++) { const r = this.lines.recordAt(sh, lineId(src, f + i), c), s = splitId(r); if (had && had[0] === s[0] && had[1] + 1 === s[1]) out[out.length - 1][1] = r; else out.push([r, r]); had = s }
        }
        return out as unknown as Array<[number, number]>
      },
      near: (sh, a, i) => (n(i) ? this.axis(sh, a).at(i) as number : i),
      // the last line it takes in; a line of the sheet's own is written as the count it was
      upto: (sh, a, k) => { const id = n(k) ? this.axis(sh, a).at(k - 1) : k; return (typeof id === 'number' ? id + 1 : id) as number },
    }
  }
  /** `gone`: takes the lines that are not there; 'field': the field itself remembers them, as it does any place */
  private decoder(gone?: LineRun[] | 'field'): Reader {
    const m: Reader = {
      lost: 0, still: () => false,
      text: (s, self) => { const d = this.decText(s, self); m.lost += d.lost.length; return d.text },
      column: (s, on, but) => { const d = this.decText(s, on, true, but); m.lost += d.lost.length; return d.text }, from: this.names.from,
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
        if (out.reduce((k, [p, q]) => k + q - p + 1, 0) < j - i + 1) { if (gone === 'field') m.lost++; else gone?.push([lo, j - i + 1]) }
        return out
      },
      records: (sh, col, lo, hi) => {
        if (!this.ordered(sh) || !isLineId(lo) || !isLineId(hi) || !isLineId(col)) return m.lines(sh, 'row', lo, hi)
        const x = this.axis(sh, 'row'), [src, i] = splitId(lo), [e, j] = splitId(hi), out: Array<[number, number]> = []
        if (src !== e || j < i || j - i >= MAX_LINES.row) return []
        for (let k = i; k <= j; k++) { const row = this.lines.rowOf(sh, lineId(src, k), col), p = row === null ? -1 : x.pos(row); if (p < 0) { if (gone === 'field') m.lost++ } else out.push([p, p]) }
        return out
      },
      near: (sh, a, i) => { if (!isLineId(i)) return i; const x = this.axis(sh, a); if (x.pos(i) < 0) m.lost++; return x.near(i) },
      upto: (sh, a, i) => { const id: LineId = typeof i === 'number' ? i - 1 : i; if (!isLineId(id)) return i; const x = this.axis(sh, a); if (x.pos(id) < 0) m.lost++; return x.upto(id) },
    }
    return m
  }

  /** every reference of a cell's formulas, whole ones too: what a cut one was among them */
  allOf(cell: object, self: string, had?: LostCell, key?: string): LostCell {
    const out: LostCell = {}, own = this.own(self, key)
    for (const f of CELL_FIELDS) {
      const src = (cell as Record<string, unknown>)[f]
      if (typeof src !== 'string') continue
      const list: Lost = []
      const old = (i: number): boolean => { const k = had?.[f]?.find((x) => x[0] === i); if (k) list.push(k); return !!k }
      this.each(src, self, { ref: (u, i) => { if (!old(i) && this.on(u, self) !== undefined) list.push([i, this.canon(u, self, own)]); return u.text }, err: (i) => { old(i); return REF_ERR }, named: (c, t, i) => { if (!old(i) && c) list.push([i, c]); return t } })
      if (list.length) out[f] = list
    }
    return out
  }
  encCell<T extends object>(cell: T, self: string, kept?: LostCell, key?: string): T {
    const own = this.own(self, key)
    if (!kept) return mapCell(cell, self, this.encoder(own))
    const out = { ...cell } as Record<string, unknown>
    for (const k of CELL_FIELDS) if (typeof out[k] === 'string') out[k] = this.encText(out[k] as string, self, kept[k], false, undefined, own)
    return out as T
  }
  decCell<T extends object>(cell: T, self: string, key?: string): { cell: T; lost?: LostCell } {
    const own = this.own(self, key)
    let lost: LostCell | undefined, out: Record<string, unknown> | undefined
    for (const k of CELL_FIELDS) {
      const v = (cell as Record<string, unknown>)[k]
      if (typeof v !== 'string') continue
      const d = this.decText(v, self, false, undefined, own)
      if (d.text !== v) (out ??= { ...cell } as Record<string, unknown>)[k] = d.text
      if (d.lost.length) (lost ??= {})[k] = d.lost
    }
    return { cell: (out ?? cell) as T, ...(lost ? { lost } : {}) }
  }
  encProp(sheet: string, key: string, v: unknown): unknown { return this.lines.plain && !names(key, v) ? v : mapProp(sheet, key, v, this.encoder()) }
  /** `gone`: takes the hidden lines that are not all there */
  decProp(sheet: string, key: string, v: unknown, gone?: LineRun[]): { v: unknown; lost: boolean } {
    if (this.lines.plain && !names(key, v)) return { v, lost: false }
    const m = this.decoder(key.startsWith('filterBy:') ? 'field' : gone), out = mapProp(sheet, key, v, m)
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
    if (s.kind === 'table' && s.columns.some((c) => c.formula)) out.columns = s.columns.map((c) => (c.formula ? { ...c, formula: kept('prop', formulaKey(c.id), c.formula) } : c))
    return out as unknown as T
  }
  decSheet<T extends Sheet>(s: T, gone?: (key: string) => LineRun[]): { sheet: T; lost: Array<['cell' | 'over' | 'prop', string, unknown]> } {
    const lost: Array<['cell' | 'over' | 'prop', string, unknown]> = []
    if (this.lines.plain && s.kind === 'canvas' && !Object.keys(s).some((k) => names(k, (s as unknown as Record<string, unknown>)[k])) && !Object.values((s as { cells?: Record<string, object> }).cells ?? {}).some((c) => c && CELL_FIELDS.some((f) => (c as Record<string, unknown>)[f]?.toString()[0] === MARK))) return { sheet: s, lost }
    const out = { ...s } as Record<string, unknown>
    if (s.kind === 'canvas' || s.kind === 'table') {
      const cells: Record<string, unknown> = {}
      for (const [k, c] of Object.entries((s.cells ?? {}) as Record<string, object>)) {
        const at = s.kind === 'canvas' ? this.addr(s.id, k) : k
        if (at === null) continue
        const d = c && typeof c === 'object' ? this.decCell(c, s.id, s.kind === 'canvas' ? k : undefined) : { cell: c }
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
    if (s.kind === 'table' && s.columns.some((c) => c.formula)) out.columns = s.columns.map((c) => {
      if (!c.formula) return c
      const d = this.decProp(s.id, formulaKey(c.id), c.formula)
      if (d.lost) lost.push(['prop', formulaKey(c.id), c.formula])
      return { ...c, formula: d.v as string }
    })
    return { sheet: out as unknown as T, lost }
  }

  // --- cell keys ------------------------------------------------------------
  // `B7` while both its lines are the sheet's own; else `<row>|<column>`, 0-based.

  key(sheet: string, a1: string): string {
    if (!this.moved(sheet)) return a1
    const r = parseRef(a1)
    if (!r) return a1
    const col = this.axis(sheet, 'col').at(r.col)
    return keyOf(this.lines.recordAt(sheet, this.axis(sheet, 'row').at(r.row), col), col)
  }
  /** the address, or null: its row or column is not there now */
  /** Is the column of this cell there? (Where the cell is not, its row or its column is gone.) */
  colHere(sheet: string, key: string): boolean { const id = idsOf(key); return !!id && this.axis(sheet, 'col').pos(id[1]) >= 0 }
  addr(sheet: string, key: string): string | null {
    if (!this.moved(sheet)) return key.indexOf('|') < 0 ? key : null
    const id = idsOf(key)
    if (!id) return key
    const line = this.lines.rowOf(sheet, id[0], id[1])
    if (line === null) return null
    const row = this.axis(sheet, 'row').pos(line), col = this.axis(sheet, 'col').pos(id[1])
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
