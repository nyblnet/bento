// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * WHAT WAS TAKEN BACK BY WHO WROTE IT, and what stands there instead (docs/dash-collab.md §6.9g).
 *
 * An undo is remembered as one thing: which rows of which column, of which stamp, and the edit that took them back. Never cell by cell with a limit of so many
 * cells: two undos of 19,000 cells are more than 20,000, each copy forgot others of them first, and the copies stayed different. The limits are a number of
 * undos and, against a damaged or hostile file, of cells in all; the oldest undo is forgotten as a whole.
 */
import type { Reg, CellOp } from './crdt.ts'
import type { Val } from './value.ts'

export const UNDOS_KEPT = 20_000, UNDONE_CELLS = 2_000_000
/** `x`: what stands there instead; without it only that the value was taken back is known. `by`: the edit that says so */
export interface Instead { x?: Val; o: Reg; by: [string, number, number] }
/** the rows of one undo that were of one stamp (`w`), ascending; `i`: where each of them is in the edit; `o`: how old what stands there is */
export interface Undo { sh: string; col: string; w: Reg; rids: readonly number[]; op?: CellOp; i?: readonly number[]; o?: readonly Reg[] }
const keyOf = (sh: string, col: string, w: Reg): string => `${sh}\u001f${col}\u001f${w[0]},${w[1]}`
const place = (l: readonly number[], x: number): number => { let a = 0, b = l.length - 1; while (a <= b) { const m = (a + b) >> 1; if (l[m] === x) return m; if (l[m] < x) a = m + 1; else b = m - 1 } return -1 }

export class Undone {
  private at = new Map<string, Undo[]>()
  /** in the order in which they were heard */
  private all = new Set<Undo>()
  private cells = 0
  private read: (op: CellOp, i: number) => Val
  constructor(read: (op: CellOp, i: number) => Val) { this.read = read }
  get size(): number { return this.all.size }
  has(sh: string, col: string, rid: number, w: Reg): boolean { return !!this.at.get(keyOf(sh, col, w))?.some((u) => place(u.rids, rid) >= 0) }
  get(sh: string, col: string, rid: number, w: Reg): Instead | undefined {
    let bare: Instead | undefined
    for (const u of this.at.get(keyOf(sh, col, w)) ?? []) {
      const p = place(u.rids, rid)
      if (p < 0) continue
      if (u.op) return { x: this.read(u.op, u.i![p]), o: u.o![p], by: [u.op.a, u.op.s, u.op.l] }
      bare ??= { o: [0, ''], by: ['', 0, 0] }
    }
    return bare
  }
  /** (what is known already is not kept twice: every state says it again) */
  private add(u: Undo): void {
    const key = keyOf(u.sh, u.col, u.w), l = this.at.get(key) ?? []
    if (l.length) {
      const known = l.filter((y) => y.op || !u.op), on = u.rids.flatMap((rid, p) => (known.some((y) => place(y.rids, rid) >= 0) ? [] : [p]))
      if (!on.length) return
      if (on.length < u.rids.length) u = { ...u, rids: on.map((p) => u.rids[p]), ...(u.op ? { i: on.map((p) => u.i![p]), o: on.map((p) => u.o![p]) } : {}) }
    }
    this.at.set(key, [...l, u]); this.all.add(u); this.cells += u.rids.length
    for (const old of this.all) {
      if ((this.all.size <= UNDOS_KEPT && this.cells <= UNDONE_CELLS) || this.all.size < 2) break
      const k = keyOf(old.sh, old.col, old.w), rest = this.at.get(k)!.filter((y) => y !== old)
      this.all.delete(old); this.cells -= old.rids.length; if (rest.length) this.at.set(k, rest); else this.at.delete(k)
    }
  }
  /** an undo, with the stamp of what it takes back in each cell (`w`) and how old what it puts there is (`o`) */
  undo(op: CellOp, w: readonly Reg[], o: readonly Reg[]): void {
    const by = new Map<string, Array<[number, number]>>(), own = structuredClone(op); let was: Reg | undefined
    const age = o.map((r) => (was && was[0] === r[0] && was[1] === r[1] ? was : (was = r)))
    // (nobody takes back what another person wrote)
    op.rids.forEach((rid, i) => { if (w[i][1] === op.a) { const k = `${w[i]}`; (by.get(k) ?? by.set(k, []).get(k)!).push([rid, i]) } })
    for (const l of by.values()) { l.sort((x, y) => x[0] - y[0]); this.add({ sh: op.sh, col: op.col, w: w[l[0][1]], rids: l.map((x) => x[0]), op: own, i: l.map((x) => x[1]), o: l.map((x) => age[x[1]]) }) }
  }
  /** …of which only that it was is known */
  only(sh: string, col: string, w: Reg, rids: readonly number[]): void { this.add({ sh, col, w, rids: [...new Set(rids)].sort((x, y) => x - y) }) }
  join(x: Undone): void { for (const u of x.all) this.add(u) }
  [Symbol.iterator](): IterableIterator<Undo> { return this.all.values() }
}
