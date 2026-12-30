// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * TWO PEOPLE WROTE IN ONE PLACE, AND NEITHER HAD HEARD OF THE OTHER (docs/dash-collab.md §6.9g).
 *
 * One of the two values stands, the same in every copy, by a rule that asks no clock. So the person whose value does not stand is told: what they had written,
 * and what is there. Whoever has seen a value and writes over it does that on purpose, and then nobody is told; an edit says whose value it took the place of (`saw`).
 *
 * Each window looks after what its own person wrote. For cells of datasets that is what `DashSync` keeps anyway (`ownWritten`), also over a saved file; what they wrote in
 * spreadsheets, and the names of columns, is known while the window is open.
 */
import { writtenAt, type Op, type Reg } from './crdt.ts'

/** a cell of a dataset, a cell of a spreadsheet (`key`), or the name of a column */
export interface Place { sheet: string; col?: string; rid?: number; key?: string }
export interface Clash extends Place { yours: string; theirs: string; /** what they had written, to put it back; not where it is a formula, whose references may have moved */ back?: unknown }
/** what this needs to know of the workbook */
export interface Seen {
  /** what this person wrote in datasets: where, what, its stamp and the number of the edit */
  ownWritten(): Iterable<Place & { v: unknown; r: Reg; s: number }>
  /** what is in a place now, and how old it is; undefined where the place is gone */
  nowAt(p: Place): { v: unknown; f?: string; r: Reg | undefined } | undefined
}
const idOf = (p: Place): string => JSON.stringify([p.sheet, p.key ?? null, p.col ?? null, p.rid ?? null])
const same = (r: Reg | undefined, q: Reg): boolean => !!r && r[0] === q[0] && r[1].split('!')[0] === q[1].split('!')[0]
const newer = (r: Reg, q: Reg): boolean => r[0] > q[0] || (r[0] === q[0] && r[1] > q[1])
export const text = (v: unknown): string => (v === null || v === undefined ? '' : Array.isArray(v) ? v.join(', ') : String(v))
const KEPT = 2000
/** of a version that was put back, or of its undo (restore.ts `restoreActor`) */
const version = (o: Op): boolean => o.a.startsWith('000')

export class Clashes {
  private seen: () => Seen
  private me: () => string
  private wrote = new Map<string, Place & { v: unknown; f?: string; r: Reg; s: number; read?: true }>()
  private due = new Map<string, Reg>()
  /** (a clash is told once) */
  private told = new Set<string>()
  /** columns that were brought back, and what who did it had heard of: their cells come along, and may take the place of what somebody wrote there meanwhile */
  private brought = new Map<string, Record<string, number>>()
  /** (…with the whole sheet: the stamp of what stood there may be left) */
  private replaced = new Set<string>()
  constructor(seen: () => Seen, me: () => string) { this.seen = seen; this.me = me }

  /** edits of this person, before the store has them… */
  local(ops: readonly Op[]): void {
    for (const o of ops) {
      const put = (p: Place, v: unknown): void => { const id = idOf(p); this.wrote.delete(id); if (!o.from) this.wrote.set(id, { ...p, v, r: [o.l, o.a], s: o.s }) }
      if (o.op === 'cvc' && !o.at) o.keys.forEach((key, i) => { if (o.m[i] & 1) put({ sheet: o.sh, key }, null) })
      else if (o.op === 'set' && o.k === 'name' && o.n?.[0] === 'c') { const [, sheet, col] = o.n.split('\u001f'); put({ sheet, col }, o.v) }
    }
    for (const id of this.wrote.keys()) { if (this.wrote.size <= KEPT) break; this.wrote.delete(id) }
  }
  /** …and after */
  wroteNow(): void { for (const w of [...this.wrote.values()].reverse()) { if (w.key === undefined) continue; if (w.read) break; const x = this.seen().nowAt(w); w.v = x?.v; w.f = x?.f; w.read = true } }

  private all(): Map<string, Place & { v: unknown; f?: string; r: Reg; s: number }> { const m = new Map<string, Place & { v: unknown; f?: string; r: Reg; s: number }>(this.wrote); for (const w of this.seen().ownWritten()) m.set(idOf(w), w); return m }
  /** Edits that came (`own`: that this person made, by putting a version back: they know what goes). True if one of them may have taken the place of something of this person's. */
  heard(ops: readonly Op[], own = false): boolean {
    for (const o of ops) if (o.op === 'ins' && o.hv && o.n?.[0] === 'c') { this.brought.delete(o.n); this.brought.set(o.n, o.hv); if (this.brought.size > KEPT) this.brought.delete(this.brought.keys().next().value!) }
    const along = (o: Op): Record<string, number> | undefined => (o.op === 'cell' && o.from ? this.brought.get(`c\u001f${o.sh}\u001f${o.col}`) : undefined)
    const l = ops.filter((o) => o.a !== this.me() && !o.re && (!o.from || along(o)) && (o.op === 'cell' ? !o.on || version(o) : o.op === 'cvc' ? !o.at : o.op === 'set' && o.k === 'name'))
    const whole = ops.flatMap((o) => (o.a !== this.me() && o.op === 'ins' && o.hv && o.n?.[0] === 's' ? [{ sheet: o.n.slice(2), at: [o.l, o.a] as Reg, hv: o.hv }] : []))
    if (!l.length && !whole.length) return false
    const all = this.all(); if (!all.size) return false
    // (a sheet that is put in over one that is there takes the place of all that was in it)
    for (const o of whole) for (const [id, w] of all) if (w.sheet === o.sheet && newer(o.at, w.r) && w.s > (o.hv[w.r[1]] ?? 0) && !this.told.has(`${id} ${w.r}`)) { if (own) { this.told.add(`${id} ${w.r}`); continue } this.due.set(id, w.r); this.replaced.add(`${id} ${w.r}`) }
    for (const o of l) {
      // (`saw` goes along with the cells, once: an edit may have any number of both)
      const hv = along(o), runs = o.saw ?? []; let run = 0, end = runs[0]?.[0] ?? 0
      // (a version that changes a column's kind says of each value whose it was: `on`. If that is somebody else's, newer, and not heard of here, it takes the place of what is here)
      const made = o.op === 'cell' && o.on ? writtenAt({ ...o, from: o.on }, o.rids.length) : null
      const each = (p: Place, i: number): void => {
        while (run < runs.length && i >= end) end += runs[++run]?.[0] ?? 0
        const saw: Reg | undefined = run < runs.length ? [runs[run][1], runs[run][2]] : undefined
        const id = idOf(p), w = all.get(id)
        if (!w || !newer(made ? made[i] ?? [0, ''] : [o.l, o.a], w.r) || (made && same(made[i], [made[i][0], w.r[1]])) || (hv && w.s <= (hv[w.r[1]] ?? 0))) return
        if (own || same(saw, w.r)) { this.told.add(`${id} ${w.r}`); this.due.delete(id) } else if (!this.told.has(`${id} ${w.r}`)) this.due.set(id, w.r)
      }
      if (o.op === 'cell') o.rids.forEach((rid, i) => each({ sheet: o.sh, col: o.col, rid }, i))
      else if (o.op === 'cvc') o.keys.forEach((key, i) => { if (o.m[i] & 1) each({ sheet: o.sh, key }, i) })
      else if (o.op === 'set' && o.n?.[0] === 'c') { const [, sheet, col] = o.n.split('\u001f'); each({ sheet, col }, 0) }
    }
    return this.due.size > 0
  }
  /** What this person wrote and stands now: asked before a state comes of somebody who had heard as far as `had` when they wrote what is new in it… */
  stood(had: Record<string, number>): Array<[string, Reg]> { return [...this.all()].filter(([id, w]) => w.s > (had[w.r[1]] ?? 0) && !this.told.has(`${id} ${w.r}`) && same(this.seen().nowAt(w)?.r, w.r)).map(([id, w]) => [id, w.r]) }
  /** …and after it */
  fell(l: Array<[string, Reg]>): boolean { for (const [id, r] of l) { this.due.set(id, r); this.replaced.add(`${id} ${r}`) } return this.due.size > 0 }
  /** A state came, of somebody who had heard so far (`vv`): what they had not heard of, they have not seen */
  state(vv: Record<string, number>): boolean { for (const [id, w] of this.all()) if (w.s > (vv[w.r[1]] ?? 0) && !this.told.has(`${id} ${w.r}`)) this.due.set(id, w.r); return this.due.size > 0 }
  /** What this person has to be told now. (Asked a moment later: what an undo or a file brought is put right by itself.) */
  take(): Clash[] {
    const all = this.all(), out: Clash[] = []
    for (const [id, r] of this.due) {
      const w = all.get(id), x = w && this.seen().nowAt(w)
      if (!w || !x || !same(w.r, r) || (same(x.r, r) && !(this.replaced.has(`${id} ${r}`) && x.f === undefined && text(x.v) === ''))) continue // (it stands, or its place is empty)
      this.told.add(`${id} ${r}`)
      const yours = w.f ?? text(w.v), theirs = x.f ?? text(x.v)
      // (a link's numbers are records: a link to record 3 is not the text “3”)
      const records = (v: unknown): boolean => Array.isArray(v) && v.some((y) => typeof y === 'number')
      if (yours === theirs && records(w.v) === records(x.v)) continue
      out.push({ sheet: w.sheet, ...(w.key !== undefined ? { key: w.key } : { col: w.col, ...(w.rid !== undefined ? { rid: w.rid } : {}) }), yours: yours.slice(0, 80), theirs: theirs.slice(0, 80), ...(w.f === undefined ? { back: w.v ?? null } : {}) })
    }
    this.due.clear(); this.replaced.clear()
    for (const t of this.told) { if (this.told.size <= 2 * KEPT) break; this.told.delete(t) }
    return out
  }
}
