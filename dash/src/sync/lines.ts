// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHICH row, and not WHERE it is: identities for a spreadsheet's rows and columns.
// Design: docs/dash-collab.md §6.9.
//
// A spreadsheet's file says "B7". That is a place, and an insert above it makes it
// another cell. So the live-editing state names a cell by its row's and column's
// identity, and every copy works out the place.
//
// - The lines a sheet began with are their own numbers, 0-based and without end: they
//   cost nothing.
// - An insert is a BLOCK of n lines "after line X". Its lines are `<block>.<k>`.
// - A deleted line stays in the order, dead, so everybody agrees where it was; undoing
//   the delete makes the same line live again. Of a delete and an undelete the later
//   wins (lamport, then name), as everywhere in this engine.
//
// THE ORDER IS A TREE (an RGA): after line X come the blocks put after X, the latest
// first, then the line that always followed X. Somebody who saw a block and inserted at
// the same spot has a later clock and lands in front of it, as they saw it; two who did
// not see each other are in the same order everywhere, and neither block is cut up.
//
// An axis is never changed in place: `with…` gives a new one, so whoever holds an old one
// (a formula's old frame, an undo step) can still ask it.

import { MAX_L } from './limits.ts'
import { isUnsafeKey } from './safekey.ts'
import { groupOf, groupsIn, meantIn, meantJSON, NOTHING, orderJSON, readMeant, readOrder, seatsOf, type Known, type MeantJSON, type OrderJSON, type Seats } from './order.ts'

export type LineId = number | string
/** `n` lines from `id` on, of one source: the sheet's own lines, or one block */
export type LineRun = [LineId, number]
export type AxisName = 'row' | 'col'
export interface Block { id: string; n: number; after: LineId; l: number; a: string
  /** The deleted lines it was put beside: its author knew that they were gone. A first entry
   *  of no lines, ['b.0', 0], stands for all that block b was put beside: rows put in one
   *  after another beside the same hundred deleted ones say those once. */
  beside?: LineRun[] }
type Stamp = readonly [number, string]
/** What is known of lines `from`..`to` of a source, beyond their being there: the last
 *  delete and the last undelete, each by itself. Of the two the later one stands. */
interface Mark { from: number; to: number; off?: Stamp; on?: Stamp }
/** a delete: [first line, lines, clock, name] */
export type Off = [LineId, number, number, string]
/** a stretch of one source, in the order of the sheet */
interface Stretch { src: string; from: number; to: number; dead?: Mark; pos: number; block?: Block; i: number }

export const MAX_LINES: Record<AxisName, number> = { row: 1_048_576, col: 16_384 }
/** A sheet's own lines go on past its end: when some are deleted the ones after them come
 *  into view, and those have to have names too. */
export const OWN_LINES: Record<AxisName, number> = { row: 1024 * MAX_LINES.row, col: 1024 * MAX_LINES.col }
/** before the first line */
export const TOP: LineId = -1
const OWN = ''

/** the source of a line and its number in it */
export function splitId(id: LineId): [string, number] {
  if (typeof id === 'number') return [OWN, id]
  const i = id.lastIndexOf('.')
  return [id.slice(0, i), Number(id.slice(i + 1))]
}
export const lineId = (src: string, k: number): LineId => (src === OWN ? k : `${src}.${k}`)
export const isLineId = (v: unknown): v is LineId => (typeof v === 'number'
  ? Number.isSafeInteger(v) && v >= 0 && v < OWN_LINES.row
  : typeof v === 'string' && v.length < 80 && /^[\w-]+\.\d{1,15}\.\d{1,7}$/.test(v) && !isUnsafeKey(v))
export const isBlockId = (v: unknown): v is string => typeof v === 'string' && v.length < 72 && /^[\w-]+\.\d{1,15}$/.test(v) && !isUnsafeKey(v)
const newer = (x: Stamp | undefined, y: Stamp | undefined): boolean => !!x && (!y || x[0] > y[0] || (x[0] === y[0] && x[1] > y[1]))
/** two lists of marks, each in order and without overlaps, as one */
function laid(known: readonly Mark[], words: readonly Mark[]): Mark[] {
  const out: Mark[] = [], eq = (x?: Stamp, y?: Stamp): boolean => x?.[0] === y?.[0] && x?.[1] === y?.[1]
  const add = (from: number, to: number, x?: Mark, y?: Mark): void => {
    const off = newer(y?.off, x?.off) ? y!.off : x?.off, on = newer(y?.on, x?.on) ? y!.on : x?.on, p = out[out.length - 1]
    if (p && p.to + 1 === from && eq(p.off, off) && eq(p.on, on)) p.to = to // neighbours that say the same are one
    else out.push({ from, to, ...(off ? { off } : {}), ...(on ? { on } : {}) })
  }
  let i = 0, j = 0, at = 0
  while (i < known.length || j < words.length) {
    const x = known[i], y = words[j]
    if (x && x.to < at) { i++; continue }
    if (y && y.to < at) { j++; continue }
    const fx = x ? Math.max(x.from, at) : Infinity, fy = y ? Math.max(y.from, at) : Infinity, from = Math.min(fx, fy)
    const inX = fx === from, inY = fy === from
    const to = Math.min(inX ? x.to : fx - 1, inY ? y.to : fy - 1)
    add(from, to, inX ? x : undefined, inY ? y : undefined)
    at = to + 1
  }
  return out
}
/** Was the deleted line there again while the block was? `l`: when that was put in, knowing the
 *  line was gone; `back`: when it came back itself. Then a range over the line has had it inside. */
const wasBack = (m: Mark, l: number, back: number): boolean => !!m.on && m.on[0] > l && !(m.off && back > m.off[0])
/** A list of lines by source, for looking up. A list is never changed once it is a block's. */
const looked = new WeakMap<readonly LineRun[], Map<string, Array<[number, number]>>>()
function bySource(x: readonly LineRun[]): Map<string, Array<[number, number]>> {
  const had = looked.get(x)
  if (had) return had
  const m = new Map<string, Array<[number, number]>>()
  for (const [id, n] of x) { const [src, k] = splitId(id); (m.get(src) ?? m.set(src, []).get(src)!).push([k, k + n]) }
  // (in order and without overlaps, which another's list need not be)
  for (const [src, l] of m) {
    if (l.length < 2) continue
    const out: Array<[number, number]> = []
    for (const [f, t] of l.sort((p, q) => p[0] - q[0])) { const p = out[out.length - 1]; if (p && f <= p[1]) p[1] = Math.max(p[1], t); else out.push([f, t]) }
    m.set(src, out)
  }
  looked.set(x, m)
  return m
}
/** the first of these that ends after `k` */
const firstAfter = (l: ReadonlyArray<[number, number]>, k: number): number => { let lo = 0, hi = l.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (l[mid][1] <= k) lo = mid + 1; else hi = mid } return lo }
/** is this line one of these? */
export const holds = (x: readonly LineRun[], id: LineId): boolean => { const [src, k] = splitId(id), l = bySource(x).get(src), e = l?.[firstAfter(l, k)]; return !!e && e[0] <= k }
/** the lines that are in both */
export function both(x: readonly LineRun[], y: readonly LineRun[]): readonly LineRun[] {
  if (x === y) return x
  const out: LineRun[] = [], by = bySource(y)
  for (const [a, n] of x) {
    const [src, k] = splitId(a), l = by.get(src)
    if (l) for (let i = firstAfter(l, k); i < l.length && l[i][0] < k + n; i++) out.push([lineId(src, Math.max(k, l[i][0])), Math.min(k + n, l[i][1]) - Math.max(k, l[i][0])])
  }
  return out
}
const lines = (x: readonly LineRun[]): number => { let n = 0; for (const l of bySource(x).values()) for (const [f, t] of l) n += t - f; return n }
/** How many blocks may say "beside what that one is beside", one after another. */
const CHAIN = 32
const said = new WeakMap<Block, readonly [readonly LineRun[], number]>()
const isDead = (m: Mark | undefined): boolean => !!m && newer(m.off, m.on)

export interface AxisJSON {
  /** [block, lines, after, clock, beside?] */
  ins?: Array<[string, number, LineId, number, LineRun[]?]>
  /** deleted: [first line, lines, clock, name, step?]. `step`: each next line has a clock
   *  that much higher, which is how rows deleted one after another stay one entry */
  del?: Array<[LineId, number, number, string, number?]>
  /** brought back, the same way */
  back?: Array<[LineId, number, number, string, number?]>
}
/** `o`: the order somebody sorted a list into, `d`: what deletes meant (order.ts) */
export interface SheetLinesJSON { r?: AxisJSON; c?: AxisJSON; o?: OrderJSON; d?: MeantJSON }
export type LinesJSON = Record<string, SheetLinesJSON>

/** The rows, or the columns, of one spreadsheet. */
export class Axis {
  readonly max: number
  readonly blocks: ReadonlyMap<string, Block>
  private readonly marks: ReadonlyMap<string, readonly Mark[]>
  private order_: Stretch[] | null = null
  private bySrc_: Map<string, Stretch[]> | null = null

  constructor(max: number, blocks: ReadonlyMap<string, Block> = new Map(), marks: ReadonlyMap<string, readonly Mark[]> = new Map()) {
    this.max = max; this.blocks = blocks; this.marks = marks
  }

  get plain(): boolean { return !this.blocks.size && !this.marks.size }
  /** is this line one we have heard of? */
  has(id: LineId): boolean {
    if (typeof id === 'number') return id >= 0 && id < 1024 * this.max
    const [src, k] = splitId(id), b = this.blocks.get(src)
    return !!b && k < b.n
  }

  withBlock(b: Block): Axis { return this.withBlocks([b]) }
  withBlocks(list: readonly Block[]): Axis {
    const m = new Map(this.blocks)
    for (const b of list) if (!m.has(b.id)) m.set(b.id, b)
    return m.size === this.blocks.size ? this : new Axis(this.max, m, this.marks)
  }

  /** A word on some lines; an earlier one than is known changes nothing. */
  withMark(src: string, from: number, to: number, dead: boolean, l: number, a: string): Axis {
    return this.withWords(new Map([[src, [{ from, to, ...(dead ? { off: [l, a] as Stamp } : { on: [l, a] as Stamp }) }]]]))
  }
  withRuns(runs: readonly LineRun[], dead: boolean, l: number, a: string): Axis {
    const by = new Map<string, Mark[]>(), w: Stamp = [l, a]
    for (const [id, n] of runs) {
      const [src, k] = splitId(id)
      ;(by.get(src) ?? by.set(src, []).get(src)!).push({ from: k, to: k + n - 1, ...(dead ? { off: w } : { on: w }) })
    }
    return this.withWords(by)
  }
  /** …and everything another copy has heard of them */
  withAll(from: Axis): Axis { return this.withWords(new Map([...from.marks].map(([src, ms]) => [src, [...ms]]))) }
  /** a run, cut where lines that are there meet lines that are not */
  parts([id, n]: LineRun): Array<{ run: LineRun; live: boolean }> {
    const [src, k0] = splitId(id), out: Array<{ run: LineRun; live: boolean }> = []
    for (let k = k0; k < k0 + n;) {
      const s = this.stretch(lineId(src, k))?.[0]
      if (!s) break
      const to = Math.min(k0 + n - 1, s.to)
      out.push({ run: [lineId(src, k), to - k + 1], live: !s.dead })
      k = to + 1
    }
    return out
  }
  /** Any number of words at once, in one pass over what is known. */
  private withWords(by: ReadonlyMap<string, Mark[]>): Axis {
    const marks = new Map(this.marks)
    for (const [src, words] of by) {
      let known = marks.get(src) ?? []
      words.sort((x, y) => x.from - y.from || x.to - y.to)
      // (words that lie over each other take a pass each)
      for (let rest = words; rest.length;) {
        const now: Mark[] = [], later: Mark[] = []
        for (const w of rest) if (now.length && now[now.length - 1].to >= w.from) later.push(w); else now.push(w)
        known = laid(known, now)
        rest = later
      }
      marks.set(src, known)
    }
    return new Axis(this.max, this.blocks, marks)
  }

  private markAt(src: string, k: number): Mark | undefined {
    const ms = this.marks.get(src)
    if (!ms) return undefined
    let lo = 0, hi = ms.length - 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, m = ms[mid]
      if (k < m.from) hi = mid - 1; else if (k > m.to) lo = mid + 1; else return m
    }
    return undefined
  }
  /** every stretch, dead ones too, in the order of the sheet */
  private order(): Stretch[] {
    if (this.order_) return this.order_
    const kids = new Map<string, Map<number, Block[]>>()
    for (const b of this.blocks.values()) {
      const [src, k] = b.after === TOP ? [OWN, -1] : splitId(b.after)
      const m = kids.get(src) ?? kids.set(src, new Map()).get(src)!
      const l = m.get(k)
      if (l) l.push(b); else m.set(k, [b])
    }
    for (const m of kids.values()) for (const l of m.values()) l.sort((x, y) => y.l - x.l || (x.a < y.a ? 1 : x.a > y.a ? -1 : x.id < y.id ? 1 : -1))
    const out: Stretch[] = []
    let pos = 0
    const lay = (src: string, from: number, to: number, block?: Block): void => {
      const ms = this.marks.get(src) ?? []
      // the first mark that can reach `from`
      let lo = 0, hi = ms.length
      while (lo < hi) { const mid = (lo + hi) >> 1; if (ms[mid].to < from) lo = mid + 1; else hi = mid }
      let at = from
      const push = (f: number, t: number, dead?: Mark): void => {
        if (f > t) return
        out.push({ src, from: f, to: t, pos, i: out.length, ...(dead ? { dead } : {}), ...(block ? { block } : {}) })
        if (!dead) pos += t - f + 1
      }
      for (let i = lo; i < ms.length && ms[i].from <= to; i++) {
        const f = Math.max(ms[i].from, from), t = Math.min(ms[i].to, to)
        if (isDead(ms[i])) { push(at, f - 1); push(f, t, ms[i]); at = t + 1 }
      }
      push(at, to)
    }
    // Not recursive: each insert after the last one's last line is a level deeper.
    interface Job { src: string; at: number; end: number; block?: Block; cuts: number[]; i: number; kids: Map<number, Block[]> }
    const job = (src: string, end: number, block?: Block): Job => {
      const k = kids.get(src) ?? new Map<number, Block[]>()
      return { src, at: 0, end, block, cuts: [...k.keys()].filter((c) => c <= end).sort((x, y) => x - y), i: 0, kids: k }
    }
    const stack: Job[] = [job(OWN, 1024 * this.max - 1)]
    const waiting: Array<Block[]> = []
    while (stack.length) {
      const j = stack[stack.length - 1]
      const queue = waiting[stack.length - 1]
      if (queue?.length) { const b = queue.shift()!; stack.push(job(b.id, b.n - 1, b)); continue }
      if (j.i < j.cuts.length) {
        const c = j.cuts[j.i++]
        if (c >= j.at) { lay(j.src, j.at, c, j.block); j.at = c + 1 }
        waiting[stack.length - 1] = [...j.kids.get(c)!]
        continue
      }
      lay(j.src, j.at, j.end, j.block)
      stack.pop()
      waiting.length = stack.length
    }
    return (this.order_ = out)
  }

  private bySrc(): Map<string, Stretch[]> {
    if (this.bySrc_) return this.bySrc_
    const m = new Map<string, Stretch[]>()
    // (one source's stretches come in their own order)
    for (const s of this.order()) { const l = m.get(s.src); if (l) l.push(s); else m.set(s.src, [s]) }
    return (this.bySrc_ = m)
  }
  private stretch(id: LineId): [Stretch, number] | null {
    const [src, k] = splitId(id), l = this.bySrc().get(src)
    if (!l) return null
    let lo = 0, hi = l.length - 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, s = l[mid]
      if (k < s.from) hi = mid - 1; else if (k > s.to) lo = mid + 1; else return [s, k]
    }
    return null
  }

  /** the line at a place */
  at(pos: number): LineId {
    if (this.plain) return pos
    const o = this.order()
    let lo = this.last(pos)
    while (lo > 0 && o[lo].dead) lo--
    const s = o[lo]
    return lineId(s.src, s.from + pos - s.pos)
  }
  /** where a line is; -1 when it is deleted, unknown, or past the end of the sheet */
  pos(id: LineId): number {
    if (this.plain) return typeof id === 'number' && id >= 0 && id < this.max ? id : -1
    const hit = this.stretch(id)
    if (!hit || hit[0].dead) return -1
    const p = hit[0].pos + hit[1] - hit[0].from
    return p < this.max ? p : -1
  }
  /** how many lines of its own stretch there are from this one on, itself counted */
  rest(id: LineId): number {
    const hit = this.plain ? null : this.stretch(id)
    return hit ? hit[0].to - hit[1] + 1 : 1
  }
  /** past the end of the sheet, but not deleted */
  off(id: LineId): boolean {
    const hit = this.plain ? null : this.stretch(id)
    return !!hit && !hit[0].dead && hit[0].pos + hit[1] - hit[0].from >= this.max
  }

  /** how many live lines come before this one, itself not counted */
  private before(id: LineId): number | null {
    const hit = this.stretch(id)
    return hit && (hit[0].dead ? hit[0].pos : hit[0].pos + hit[1] - hit[0].from)
  }
  /** Where something that sits AT a line goes: with it, else to what is now in its place. */
  near(id: LineId): number {
    const p = this.pos(id)
    return p >= 0 ? p : Math.min(this.before(id) ?? 0, this.max - 1)
  }

  /**
   * The places a range between two lines covers now, or null when none is left. An end
   * whose line is deleted moves in to the next live one, as Excel shrinks a range, but
   * NOT onto a line somebody put beside the deleted one knowing it was gone: for them the
   * range had already ended.
   */
  span(first: LineId, last: LineId): [number, number] | null {
    if (this.plain) return typeof first === 'number' && typeof last === 'number' ? [Math.min(first, last), Math.max(first, last)] : null
    const a = this.stretch(first), b = this.stretch(last)
    if (!a || !b) return null
    const pa = this.before(first)!, pb = this.before(last)!
    if (pa > pb || (pa === pb && a[0].i > b[0].i)) return this.span(last, first)
    let lo = pa, hi = b[0].dead ? pb - 1 : pb
    const o = this.order()
    const knew = (s: Stretch, id: LineId, m: Mark): boolean => {
      return !!s.block?.beside && holds(this.beside(s.block)[0], id) && !wasBack(m, s.block.l, this.returned(s))
    }
    if (a[0].dead) for (let i = a[0].i + 1, m = a[0].dead; i < o.length && lo <= hi; i++) {
      if (o[i].dead) continue
      if (!knew(o[i], first, m)) break
      lo = o[i].pos + o[i].to - o[i].from + 1
    }
    if (b[0].dead) for (let i = b[0].i - 1, m = b[0].dead; i >= 0 && lo <= hi; i--) {
      if (o[i].dead) continue
      if (!knew(o[i], last, m)) break
      hi = o[i].pos - 1
    }
    hi = Math.min(hi, this.max - 1)
    return lo <= hi ? [lo, hi] : null
  }

  /** where the lines of one run are now, in the order of the sheet */
  places(id: LineId, n: number): Array<[number, number]> {
    const [src, k] = splitId(id), out: Array<[number, number]> = []
    const add = (lo: number, hi: number): void => { hi = Math.min(hi, this.max - 1); const p = out[out.length - 1]; if (lo > hi) return; if (p && p[1] + 1 === lo) p[1] = hi; else out.push([lo, hi]) }
    if (this.plain) { if (src === OWN) add(k, k + n - 1); return out }
    for (const s of this.bySrc().get(src) ?? []) if (!s.dead && s.to >= k && s.from < k + n) add(s.pos + Math.max(k, s.from) - s.from, s.pos + Math.min(k + n - 1, s.to) - s.from)
    return out
  }

  /** those of a run that are not there now */
  gone(id: LineId, n: number): LineRun[] {
    const [src, k] = splitId(id), out: LineRun[] = []
    for (const [f, m] of this.dead()) {
      const [s, i] = splitId(f), from = Math.max(i, k), to = Math.min(i + m, k + n)
      if (s === src && from < to) out.push([lineId(src, from), to - from])
    }
    return out
  }

  /** What was said of lines and when, for a state that keeps something else than deletes:
   *  each run with the later word on it. */
  *words(): Iterable<{ id: LineId; n: number; on: boolean; at: Stamp }> {
    for (const [src, ms] of this.marks) for (const m of ms) yield { id: lineId(src, m.from), n: m.to - m.from + 1, on: isDead(m), at: (isDead(m) ? m.off : m.on)! }
  }

  /** how many live lines there are up to this one */
  upto(id: LineId): number { return (this.before(id) ?? 0) + (this.pos(id) >= 0 ? 1 : 0) }

  /** `count` places from `pos` on, as lines */
  runs(pos: number, count: number): LineRun[] {
    const out: LineRun[] = []
    for (let p = pos; p < pos + count;) {
      const id = this.at(p), [src, k] = splitId(id)
      const hit = this.plain ? null : this.stretch(id)
      if (!this.plain && !hit) break // (past the last line there is)
      const s = hit?.[0]
      const n = Math.min(pos + count - p, s ? s.to - k + 1 : Infinity)
      const last = out[out.length - 1]
      if (last && splitId(last[0])[0] === src && splitId(last[0])[1] + last[1] === k) last[1] += n
      else out.push([id, n])
      p += n
    }
    return out
  }

  /** A block put in so that its first line is at `pos`, by somebody who sees this. */
  blockAt(pos: number, n: number, id: string, l: number, a: string): Block {
    const after = pos > 0 ? this.at(pos - 1) : TOP
    // The deleted lines whose ranges have ended, for somebody who sees this, before `pos`:
    // those right here, and those behind lines that were put beside them knowing the same.
    // (Two rows put in one after the other where the last row of a total was deleted: the
    // second goes in front of the first, and is no more in the total than that one.)
    const beside: LineRun[] = [], o = this.stretches(), at = pos > 0 ? this.stretch(after) : null
    /** what every live line passed so far knew was gone, and the clock of the earliest */
    let common: readonly LineRun[] | null = null, like: [Block, readonly LineRun[]] | null = null
    const since: Array<[number, number]> = []
    const most = (s: Stretch): void => { const its = s.block?.beside && this.beside(s.block)[0]; if (its && its.length > Math.max(1, like?.[1].length ?? 0)) like = [s.block!, its] }
    const pass = (s: Stretch): boolean => {
      const its = s.block?.beside ? this.beside(s.block)[0] : []
      most(s)
      common = common ? both(common, its) : its
      const l = s.block?.l ?? 0, back = this.returned(s)
      if (!since.some(([x, y]) => x <= l && y <= back)) since.push([l, back])
      return common.length > 0
    }
    let i = at ? at[0].i + 1 : 0
    if (!this.plain && (!at || at[1] === at[0].to || pass(at[0]))) for (; i < o.length && beside.length < 5000; i++) {
      const s = o[i]
      if (!s.dead) { if (!pass(s)) break; continue }
      const m = s.dead
      most(s)
      if (since.some(([x, y]) => wasBack(m, x, y))) continue
      const run: LineRun = [lineId(s.src, s.from), s.to - s.from + 1]
      for (const r of common ? both([run], common) : [run]) {
        const p = beside[beside.length - 1], [src, k] = splitId(r[0]), [ps, pk] = p ? splitId(p[0]) : ['', 0]
        if (p && ps === src && pk + p[1] === k) p[1] += r[1]; else beside.push([r[0], r[1]])
      }
    }
    return { id, n, after, l, a, ...(beside.length ? { beside: this.short(beside, like, l) } : {}) }
  }
  /** …said by way of a block that knew most of them */
  private short(all: LineRun[], like: [Block, readonly LineRun[]] | null, l: number): LineRun[] {
    if (!like || like[0].l >= l || this.beside(like[0])[1] >= CHAIN || lines(both(like[1], all)) < lines(like[1])) return all
    const rest: LineRun[] = [], by = bySource(like[1])
    for (const [id, n] of all) {
      const [src, k] = splitId(id), l = by.get(src) ?? []
      let at = k
      for (let i = firstAfter(l, k); i < l.length && l[i][0] < k + n; i++) { if (l[i][0] > at) rest.push([lineId(src, at), l[i][0] - at]); at = Math.max(at, l[i][1]) }
      if (at < k + n) rest.push([lineId(src, at), k + n - at])
    }
    const b = like[0].beside!
    return !rest.length && b.length === 1 && b[0][1] === 0 ? b : [[lineId(like[0].id, 0), 0], ...rest]
  }
  /** what a block was put beside, in full, and over how many others that is said */
  private beside(b: Block): readonly [readonly LineRun[], number] {
    const had = said.get(b)
    if (had) return had
    let out: LineRun[] = [], n = 0
    for (let c: Block | undefined = b; c?.beside;) {
      const first: LineRun = c.beside[0]
      if (!first || first[1] !== 0) { if (n && !out.length) { const r = [c.beside, n] as const; said.set(b, r); return r } out = out.concat(c.beside); break }
      out = out.concat(c.beside.slice(1))
      const next: Block | undefined = this.blocks.get(splitId(first[0])[0])
      if (++n > CHAIN || (next && next.l >= c.l)) break
      if (!next) return [out, n] // (not here yet)
      c = next
    }
    const r = [out, n] as const
    said.set(b, r)
    return r
  }
  /** when the first of these live lines came back, if all were gone once (an undone insert, made again); else 0 */
  private returned(s: Stretch): number {
    let at = s.from, first = Infinity
    for (const m of this.marks.get(s.src) ?? []) {
      if (m.to < at) continue
      if (m.from > at || !m.on) return 0
      first = Math.min(first, m.on[0])
      at = m.to + 1
      if (at > s.to) return first
    }
    return 0
  }
  /** the last stretch that begins at `pos` or before */
  private last(pos: number): number {
    const o = this.order()
    let lo = 0, hi = o.length - 1
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (o[mid].pos <= pos) lo = mid; else hi = mid - 1 }
    return lo
  }

  /** The runs among `runs` that this word is news for, each piece in one state now (`live`)
   *  and one after it (`will`). */
  affected(runs: readonly LineRun[], dead: boolean, l: number, a: string): Array<{ src: string; from: number; to: number; live: boolean; will: boolean }> {
    const out: Array<{ src: string; from: number; to: number; live: boolean; will: boolean }> = [], w: Stamp = [l, a]
    for (const [id, n] of runs) {
      const [src, k0] = splitId(id)
      const end = Math.min(k0 + n - 1, src === OWN ? 1024 * this.max - 1 : (this.blocks.get(src)?.n ?? 0) - 1)
      for (let k = k0; k <= end;) {
        const s = this.stretch(lineId(src, k))![0], m = this.markAt(src, k)
        const to = Math.min(end, s.to, m ? m.to : end)
        // (a stretch of live lines may hold marks that say "back")
        const next = m ? to : Math.min(to, this.nextMark(src, k) - 1)
        if (newer(w, dead ? m?.off : m?.on)) out.push({ src, from: k, to: next, live: !s.dead, will: dead ? !newer(w, m?.on) : newer(w, m?.off) })
        k = next + 1
      }
    }
    return out
  }
  private nextMark(src: string, k: number): number {
    const ms = this.marks.get(src) ?? []
    let lo = 0, hi = ms.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (ms[mid].from > k) hi = mid; else lo = mid + 1 }
    return lo < ms.length ? ms[lo].from : Infinity
  }

  /** the deletes of these lines by others than `me`, each as it was said: [first line, lines, clock, name] */
  offBy(runs: readonly LineRun[], me: string): Off[] {
    const out: Off[] = []
    for (const [id, n] of runs) {
      const [src, k] = splitId(id)
      for (let at = k; at < k + n;) {
        const m = this.markAt(src, at), to = Math.min(k + n - 1, m ? m.to : Math.min(k + n, this.nextMark(src, at)) - 1)
        if (m?.off && m.off[1] !== me) out.push([lineId(src, at), to - at + 1, m.off[0], m.off[1]])
        at = to + 1
      }
    }
    return out
  }
  /** deleted, whoever put it there */
  isDead(id: LineId): boolean { const [src, k] = splitId(id); return isDead(this.markAt(src, k)) }
  /** when it was deleted last, and by whom */
  offAt(id: LineId): Stamp | undefined { const [src, k] = splitId(id); return this.markAt(src, k)?.off }
  /** a number for each line, deleted ones too, in the order of the sheet; -1: not heard of */
  rank(id: LineId): number {
    if (this.plain) return typeof id === 'number' ? id : -1
    const hit = this.stretch(id)
    return hit ? hit[0].i * 2 ** 31 + hit[1] - hit[0].from : -1
  }
  /** has anybody ever deleted this line? */
  wasOff(id: LineId): boolean { const [src, k] = splitId(id); return !!this.markAt(src, k)?.off }
  /** every line that is deleted now */
  dead(): LineRun[] {
    const out: LineRun[] = []
    for (const [src, ms] of this.marks) for (const m of ms) {
      if (!isDead(m)) continue
      const p = out[out.length - 1], q = p && splitId(p[0])
      if (q && q[0] === src && q[1] + p[1] === m.from) p[1] += m.to - m.from + 1
      else out.push([lineId(src, m.from), m.to - m.from + 1])
    }
    return out
  }

  toJSON(): AxisJSON {
    const out: AxisJSON = {}
    if (this.blocks.size) out.ins = [...this.blocks.values()].sort((x, y) => (x.id < y.id ? -1 : 1)).map((b) => (b.beside ? [b.id, b.n, b.after, b.l, b.beside] : [b.id, b.n, b.after, b.l]))
    for (const [src, ms] of [...this.marks].sort(([x], [y]) => (x < y ? -1 : 1))) for (const [name, f] of [['del', 'off'], ['back', 'on']] as const) for (const m of ms) {
      const w = m[f]
      if (!w) continue
      const list = (out[name] ??= []), n = m.to - m.from + 1, p = list[list.length - 1]
      if (p && p[3] === w[1]) {
        const [ps, pk] = splitId(p[0]), step = p[4] ?? (p[1] === 1 ? w[0] - p[2] : 0)
        if (ps === src && pk + p[1] === m.from) {
          if (!p[4] && p[2] === w[0]) { p[1] += n; continue }
          if (n === 1 && step > 0 && p[2] + step * p[1] === w[0]) { p[1]++; p[4] = step; continue }
        }
      }
      list.push([lineId(src, m.from), n, w[0], w[1]])
    }
    return out
  }

  /** `who` made a block is in its name, up to the last dot. */
  static fromJSON(axis: AxisName, j: AxisJSON | undefined): Axis {
    let x = new Axis(MAX_LINES[axis], new Map((j?.ins ?? []).map(([id, n, after, l, beside]) => [id, { id, n, after, l, a: id.slice(0, id.lastIndexOf('.')), ...(beside ? { beside } : {}) }])))
    for (const [f, list] of [['off', j?.del], ['on', j?.back]] as const) {
      const by = new Map<string, Mark[]>()
      for (const [id, n, l, a, step] of list ?? []) {
        const [src, k] = splitId(id), to = by.get(src) ?? by.set(src, []).get(src)!
        if (!step) to.push({ from: k, to: k + n - 1, [f]: [l, a] })
        else for (let i = 0; i < n; i++) to.push({ from: k + i, to: k + i, [f]: [l + i * step, a] })
      }
      if (by.size) x = x.withWords(by)
    }
    return x
  }

  /** the latest clock in it: whoever takes it over goes on from there */
  get clock(): number {
    let l = 0
    for (const b of this.blocks.values()) l = Math.max(l, b.l)
    for (const ms of this.marks.values()) for (const m of ms) l = Math.max(l, m.off?.[0] ?? 0, m.on?.[0] ?? 0)
    return l
  }

  /** What is on screen here and what is there, as deletes and then inserts, by place. */
  stepsTo(next: Axis): Array<{ at: number; count: number }> {
    if (this === next) return []
    const lost: Array<{ at: number; count: number }> = [], come: Array<{ at: number; count: number }> = []
    const walk = (x: Axis, y: Axis, to: Array<{ at: number; count: number }>): void => {
      for (const s of x.stretches()) if (!s.dead && s.pos < this.max) for (const [f, t] of y.missing(s.src, s.from, s.to)) {
        const at = s.pos + f - s.from, p = to[to.length - 1]
        if (at >= this.max) break
        if (p && p.at + p.count === at) p.count += t - f + 1; else to.push({ at, count: t - f + 1 })
      }
    }
    walk(this, next, lost)
    walk(next, this, come)
    return [...lost.reverse().map((s) => ({ at: s.at, count: -s.count })), ...come]
  }
  private stretches(): Stretch[] { return this.plain ? [{ src: OWN, from: 0, to: 1024 * this.max - 1, pos: 0, i: 0 }] : this.order() }
  /** the parts of a run that are not there */
  private missing(src: string, from: number, to: number): Array<[number, number]> {
    if (this.plain) return src === OWN ? [] : [[from, to]]
    const out: Array<[number, number]> = []
    let at = from
    for (const s of this.bySrc().get(src) ?? []) {
      if (s.to < at || s.dead) continue
      if (s.from > to) break
      if (s.from > at) out.push([at, s.from - 1])
      at = s.to + 1
    }
    if (at <= to) out.push([at, to])
    return out
  }

  /** everything the other knows, as steps that lead there from here */
  *news_(from: Axis, all = false): Iterable<{ block: Block } | { run: LineRun; dead: boolean; l: number; a: string }> {
    if (!all) for (const b of from.blocks.values()) if (!this.blocks.has(b.id)) yield { block: b }
    for (const [src, ms] of from.marks) for (const m of ms) for (const [w, dead] of [[m.on, false], [m.off, true]] as const) if (w) yield { run: [lineId(src, m.from), m.to - m.from + 1], dead, l: w[0], a: w[1] }
  }
}

const NO_SEATS: Seats = { groups: [], left: 0 }
const knownIn = (j: SheetLinesJSON): Known | null => { const order = j.o ? readOrder(j.o) : null, meant = j.d ? readMeant(j.d) : null; return order || meant?.size ? { ...(order ? { order } : {}), meant: meant ?? new Map() } : null }
const NONE: Record<AxisName, Axis> = { row: new Axis(MAX_LINES.row), col: new Axis(MAX_LINES.col) }

/** Every spreadsheet's rows and columns. Not changed in place either. */
export class Lines {
  private readonly m: ReadonlyMap<string, Axis>
  /** which record lies in which row, where somebody has sorted (order.ts) */
  private readonly o: ReadonlyMap<string, Known>
  /** …as it showed at some moment, whatever the rest says */
  private readonly held: ReadonlyMap<string, Seats>
  constructor(m: ReadonlyMap<string, Axis> = new Map(), o: ReadonlyMap<string, Known> = new Map(), held: ReadonlyMap<string, Seats> = new Map()) { this.m = m; this.o = o; this.held = held }
  get plain(): boolean { return !this.m.size && !this.o.size }
  known(sheet: string): Known { return this.o.get(sheet) ?? NOTHING }
  private readonly seats_ = new Map<string, Seats>()
  seats(sheet: string): Seats {
    if (!this.o.has(sheet) && !this.held.has(sheet)) return NO_SEATS
    let s = this.held.get(sheet) ?? this.seats_.get(sheet)
    if (!s) this.seats_.set(sheet, s = seatsOf(this.known(sheet), this.of(sheet, 'row'), this.of(sheet, 'col')))
    return s
  }
  /** the records and rows of the columns that this one is among */
  private readonly groups_ = new Map<string, Map<LineId, Seats['groups'][number] | undefined>>()
  private group(sheet: string, col: LineId): Seats['groups'][number] | undefined {
    const s = this.seats(sheet)
    if (!s.groups.length) return undefined
    let m = this.groups_.get(sheet)
    if (!m) this.groups_.set(sheet, m = new Map())
    if (!m.has(col)) m.set(col, groupOf(s.groups, this.of(sheet, 'col'), col))
    return m.get(col)
  }
  /** the record that lies in this row */
  recordAt(sheet: string, row: LineId, col: LineId): LineId { return this.group(sheet, col)?.from.get(row) ?? row }
  /** the row that this record lies in; null: it is deleted */
  rowOf(sheet: string, rec: LineId, col: LineId): LineId | null { const g = this.group(sheet, col); return !g ? rec : g.gone?.has(rec) ? null : g.to.get(rec) ?? rec }
  /** the records in a row as somebody sees it, where they are not the row's own */
  meantBy(sheet: string, row: LineId): Array<[LineId, LineId, LineId]> { return this.seats(sheet).groups.flatMap((g) => { const r = g.from.get(row); return r === undefined || r === row ? [] : [[g.c[0], g.c[1], r] as [LineId, LineId, LineId]] }) }
  /** …and in a row that is deleted: those that went with it */
  meantWith(sheet: string, row: LineId): Array<[LineId, LineId, LineId]> { const k = this.known(sheet), rows = this.of(sheet, 'row'), cols = this.of(sheet, 'col'); return groupsIn(k, rows, cols).map((g) => [g.c[0], g.c[1], meantIn(k, rows, cols, g, row)]) }
  sorted(sheet: string): boolean { return this.seats(sheet).groups.length > 0 }
  withKnown(sheet: string, k: Known): Lines { return k === this.known(sheet) ? this : new Lines(this.m, new Map(this.o).set(sheet, k), this.held) }
  /** …and as it showed then, until `freed` */
  holding(sheet: string, s: Seats): Lines { return new Lines(this.m, this.o, new Map(this.held).set(sheet, s)) }
  freed(sheet: string): Lines { if (!this.held.has(sheet)) return this; const h = new Map(this.held); h.delete(sheet); return new Lines(this.m, this.o, h) }
  get holds(): string[] { return [...this.held.keys()] }
  of(sheet: string, axis: AxisName): Axis { return this.m.get(`${axis[0]}${sheet}`) ?? NONE[axis] }
  /** has a row or column of this sheet ever been put in or taken out? */
  moved(sheet: string): boolean { return this.m.has(`r${sheet}`) || this.m.has(`c${sheet}`) || this.o.has(sheet) }
  with(sheet: string, axis: AxisName, x: Axis): Lines { return new Lines(new Map(this.m).set(`${axis[0]}${sheet}`, x), this.o, this.held) }
  /** …with one sheet's as a file or a peer has them */
  having(sheet: string, j: SheetLinesJSON): Lines {
    const m = new Map(this.m), o = new Map(this.o), k = knownIn(j)
    if (k) o.set(sheet, k); else o.delete(sheet)
    for (const [a, axis] of [['r', 'row'], ['c', 'col']] as const) if (j[a]) m.set(`${a}${sheet}`, Axis.fromJSON(axis, j[a])); else m.delete(`${a}${sheet}`)
    return new Lines(m, o)
  }
  sheetJSON(s: string): SheetLinesJSON {
    const r = this.of(s, 'row').toJSON(), c = this.of(s, 'col').toJSON(), k = this.known(s)
    return { ...(Object.keys(r).length ? { r } : {}), ...(Object.keys(c).length ? { c } : {}), ...(k.order ? { o: orderJSON(k.order) } : {}), ...(k.meant.size ? { d: meantJSON(k.meant) } : {}) }
  }
  get clock(): number { let l = 0; for (const x of this.m.values()) l = Math.max(l, x.clock); for (const k of this.o.values()) { l = Math.max(l, k.order?.at[0] ?? 0); for (const s of k.meant.values()) l = Math.max(l, s.at[0]) } return l }
  sheets(): string[] { return [...new Set([...[...this.m.keys()].map((k) => k.slice(1)), ...this.o.keys()])] }

  toJSON(): LinesJSON {
    const out: LinesJSON = {}
    for (const s of this.sheets().sort()) out[s] = this.sheetJSON(s)
    return out
  }
  static fromJSON(j: LinesJSON | undefined): Lines {
    const m = new Map<string, Axis>(), o = new Map<string, Known>()
    for (const [s, x] of Object.entries(j ?? {})) {
      const k = knownIn(x)
      if (k) o.set(s, k)
      if (x.r) m.set(`r${s}`, Axis.fromJSON('row', x.r))
      if (x.c) m.set(`c${s}`, Axis.fromJSON('col', x.c))
    }
    return new Lines(m, o)
  }
}

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const clock = (v: unknown): boolean => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= MAX_L
const count = (v: unknown): boolean => Number.isSafeInteger(v) && (v as number) > 0 && (v as number) <= OWN_LINES.row
/** do any two of these share a line? What dash writes never does, and each layer costs a pass */
export function overlap(runs: readonly (readonly unknown[])[]): boolean {
  const all = runs.filter((r) => isLineId(r[0])).map((r) => { const [src, k] = splitId(r[0] as LineId); return [src, k, k + Number(r[1])] as const })
    .sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] - y[1]))
  return all.some((r, i) => i > 0 && all[i - 1][0] === r[0] && all[i - 1][2] > r[1])
}
export const isRuns = (v: unknown): v is LineRun[] => Array.isArray(v) && v.length <= 50_000 && v.every((x) => Array.isArray(x) && isLineId(x[0]) && count(x[1]))
/** …of which the first may stand for those of a block */
export const isBeside = (v: unknown): v is LineRun[] => (Array.isArray(v) && Array.isArray(v[0]) && v[0][1] === 0 && typeof v[0][0] === 'string' && isLineId(v[0][0]) ? isRuns(v.slice(1)) : isRuns(v))
/** What one sheet's file or a peer says of its lines: is it that at all, and does it hang together?
 *  `words`: something said of lines (which are hidden), not the lines themselves. */
export function readLines(v: unknown, words = false): SheetLinesJSON | null {
  if (!obj(v)) return null
  for (const k of ['r', 'c']) {
    const x = v[k]
    if (x === undefined) continue
    if (!obj(x)) return null
    const ins = x.ins ?? []
    if (!Array.isArray(ins) || ins.length > 200_000) return null
    const size = new Map<string, number>()
    for (const b of ins) {
      if (!Array.isArray(b) || !isBlockId(b[0]) || !count(b[1]) || !(b[2] === TOP || isLineId(b[2])) || !clock(b[3]) || (b[4] !== undefined && !isBeside(b[4])) || size.has(b[0])) return null
      size.set(b[0], b[1] as number)
    }
    const known = (id: LineId, n: number): boolean => { const [s, i] = splitId(id); return s === OWN || words ? i + n <= OWN_LINES[k === 'r' ? 'row' : 'col'] : i + n <= (size.get(s) ?? 0) }
    // a block hangs on an earlier one, so that they cannot hang on each other in a ring
    const when = new Map(ins.map((b) => [b[0] as string, b[3] as number]))
    for (const b of ins) if (b[2] !== TOP && (!known(b[2] as LineId, 1) || (typeof b[2] === 'string' && when.get(splitId(b[2])[0])! >= (b[3] as number)))) return null
    for (const list of [x.del ?? [], x.back ?? []]) {
      if (!Array.isArray(list) || list.length > 200_000) return null
      let steps = 0
      if (!Array.isArray(list) || list.some((m) => !Array.isArray(m)) || overlap(list as LineRun[])) return null
      for (const m of list) if (!Array.isArray(m) || !isLineId(m[0]) || !count(m[1]) || !clock(m[2]) || typeof m[3] !== 'string' || isUnsafeKey(m[3]) || !known(m[0], m[1] as number)
        || (m[4] !== undefined && (!clock(m[4]) || (steps += m[1] as number) > 200_000 || !clock((m[2] as number) + (m[1] as number) * (m[4] as number))))) return null
    }
  }
  if (!words && ((v.o !== undefined && !(readOrder(v.o) && clock((v.o as unknown[])[0]))) || (v.d !== undefined && !readMeant(v.d)))) return null
  return { ...(obj(v.r) ? { r: v.r as AxisJSON } : {}), ...(obj(v.c) ? { c: v.c as AxisJSON } : {}), ...(words || v.o === undefined ? {} : { o: v.o as OrderJSON }), ...(words || v.d === undefined ? {} : { d: v.d as MeantJSON }) }
}
