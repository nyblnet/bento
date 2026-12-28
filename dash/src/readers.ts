// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHO READS A CELL. For an edit (cellformula.ts `Kept`): the formulas that have to be worked out again, in the order in
// which they need each other. A formula is known by the places it was WRITTEN with (`A:A`, and not the part of it that
// holds something now), so a value typed below the last one is found too.

/** sheet position, first row, first column, last row, last column; `range`: written as one, though it is one cell (`A9:A9`) */
export type Box = readonly [at: number, r0: number, c0: number, r1: number, c1: number, range?: 1]
/** `cut`: how much of it is given to a formula, as a range is cut to the cells there are. A cell far OUTSIDE it can change that. */
interface Range { box: Box; readers: Set<string>; cut: string }
const single = (b: Box): boolean => !b[5] && b[1] === b[3] && b[2] === b[4]
type Step = string | Range

const ROWS = 1 << 20
/** a range over more columns than this is kept once for its sheet, and not once for each */
const WIDE = 24
/** so much waiting on each other is no less work than all of it */
const MAX_EDGES = 3_000_000

export class Readers {
  private readonly cells = new Map<string, Set<string>>()
  private readonly ranges = new Map<string, Range>()
  /** ranges by sheet and column (-1: of many columns), in the parts of a halved and halved list of rows: a row lies in
   *  twenty of them, and a range is made of at most forty */
  private readonly parts = new Map<string, Map<number, Set<Range>>>()
  private readonly of = new Map<string, Box[]>()
  private readonly key: (at: number, row: number, col: number) => string
  private cut: (b: Box) => string
  constructor(key: (at: number, row: number, col: number) => string, cut: (b: Box) => string) { this.key = key; this.cut = cut }
  /** The ranges of which another part is given to formulas now than when this was last asked: their formulas. */
  recut(cut = this.cut): Set<string> {
    this.cut = cut
    const out = new Set<string>()
    for (const r of this.ranges.values()) { const c = cut(r.box); if (c !== r.cut) { r.cut = c; for (const f of r.readers) out.add(f) } }
    return out
  }

  /** what a formula reads, in place of what it read before */
  set(f: string, boxes: Box[]): void {
    this.drop(f)
    if (!boxes.length) return
    this.of.set(f, boxes)
    for (const b of boxes) {
      if (single(b)) { const k = this.key(b[0], b[1], b[2]), s = this.cells.get(k); if (s) s.add(f); else this.cells.set(k, new Set([f])); continue }
      const id = b.join()
      let r = this.ranges.get(id)
      if (!r) { r = { box: b, readers: new Set(), cut: this.cut(b) }; this.ranges.set(id, r); this.each(b, (m, n) => { const s = m.get(n); if (s) s.add(r!); else m.set(n, new Set([r!])) }) }
      r.readers.add(f)
    }
  }
  boxes(f: string): readonly Box[] { return this.of.get(f) ?? [] }
  drop(f: string): void {
    for (const b of this.of.get(f) ?? []) {
      if (single(b)) { const k = this.key(b[0], b[1], b[2]), s = this.cells.get(k); s?.delete(f); if (s && !s.size) this.cells.delete(k); continue }
      const id = b.join(), r = this.ranges.get(id)
      if (!r) continue
      r.readers.delete(f)
      if (r.readers.size) continue
      this.ranges.delete(id)
      this.each(b, (m, n) => { const s = m.get(n); s?.delete(r); if (s && !s.size) m.delete(n) })
    }
    this.of.delete(f)
  }
  private each(b: Box, fn: (m: Map<number, Set<Range>>, n: number) => void): void {
    const wide = b[4] - b[2] >= WIDE
    for (let c = wide ? -1 : b[2]; c <= (wide ? -1 : b[4]); c++) {
      const k = `${b[0]}:${c}`
      let m = this.parts.get(k)
      if (!m) this.parts.set(k, (m = new Map()))
      for (let l = Math.max(0, b[1]) + ROWS, r = Math.min(ROWS - 1, b[3]) + ROWS + 1; l < r; l >>= 1, r >>= 1) { if (l & 1) fn(m, l++); if (r & 1) fn(m, --r) }
    }
  }
  /** does any formula read this cell? */
  read(k: string, p: { at: number; row: number; col: number }): boolean {
    if (this.cells.has(k)) return true
    if (!this.parts.has(`${p.at}:${p.col}`) && !this.parts.has(`${p.at}:-1`)) return false
    let any = false
    this.at(p.at, p.row, p.col, () => { any = true })
    return any
  }
  private at(at: number, row: number, col: number, fn: (r: Range) => void): void {
    for (const c of [col, -1]) {
      const m = this.parts.get(`${at}:${c}`)
      if (m) for (let n = row + ROWS; n; n >>= 1) for (const r of m.get(n) ?? []) if (c >= 0 || (col >= r.box[2] && col <= r.box[4])) fn(r)
    }
  }

  /**
   * Everything that `from` may change, each step after all it needs. `work` says of a formula whether it came to something
   * else (`hot`: something it reads did), and null when this cannot be done for some of the workbook only.
   * False: work out all of it. A circle is one reason, as whatever hangs on it has to say so.
   */
  run(from: ReadonlyArray<{ k: string; at: number; row: number; col: number }>, place: (k: string) => { at: number; row: number; col: number }, work: (k: string, hot: boolean) => boolean | null): boolean {
    const next = new Map<Step, Step[]>(), left = new Map<Step, number>(), stack: Step[] = []
    let edges = 0
    const see = (x: Step): void => { if (!next.has(x)) { next.set(x, []); left.set(x, left.get(x) ?? 0); stack.push(x) } }
    for (const f of from) see(f.k)
    while (stack.length) {
      const x = stack.pop()!, to = next.get(x)!
      const add = (y: Step): void => { to.push(y); left.set(y, (left.get(y) ?? 0) + 1); edges++; see(y) }
      if (typeof x !== 'string') for (const f of x.readers) add(f)
      else { const p = place(x); for (const f of this.cells.get(x) ?? []) add(f); this.at(p.at, p.row, p.col, add) }
      if (edges > MAX_EDGES) return false
    }
    const queue: Step[] = [], hot = new Set<Step>()
    for (const [x, n] of left) if (!n) queue.push(x)
    for (let i = 0; i < queue.length; i++) {
      const x = queue[i], news = typeof x === 'string' ? work(x, hot.has(x)) : hot.has(x)
      if (news === null) return false
      for (const y of next.get(x)!) { if (news) hot.add(y); const n = left.get(y)! - 1; left.set(y, n); if (!n) queue.push(y) }
    }
    return queue.length === next.size
  }
}
