// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHOEVER NOTES HOW OLD A VALUE IS HAS THAT VALUE, or marks it as missing (docs/dash-collab.md §6.9d).
//
// The rig hears every edit that any window makes, and so knows which value belongs to which age. `wrong(w)` looks at one
// window, whenever it is asked: each cell of a dataset that is shown, of which an age is noted, holds the value of that
// age, unless it is known to be missing (`gaps`) and asked for. Compared as text: a column's type may have been changed since.

import { SyncSession } from './dash-live-room.ts'

const NS = '\u001f'
type Reg = [number, string]
const newer = (x: Reg, y: Reg | undefined): boolean => !y || x[0] > y[0] || (x[0] === y[0] && x[1] > y[1])

export class Ages {
  private said = new Map<string, unknown>()
  private at = (sh: string, rid: number, col: string, r: Reg): string => `${sh}${NS}${rid}${NS}${col}${NS}${r[0]}${NS}${r[1]}`
  constructor() {
    const me = this, was = (SyncSession as any).prototype.remember
    ;(SyncSession as any).prototype.remember = function (ops: any[], ...x: any[]) { me.learn(ops); return was.call(this, ops, ...x) }
  }
  forget(): void { this.said.clear() }
  learn(ops: any[]): void {
    for (const o of ops) {
      const r: Reg = [o.l, o.a]
      if (o.op === 'cell') o.rids.forEach((rid: number, i: number) => this.said.set(this.at(o.sh, rid, o.col, r), o.v[i] ?? null))
      else if (o.op === 'rins') for (const [c, v] of Object.entries(o.vals ?? {}) as any) o.rids.forEach((rid: number, i: number) => this.said.set(this.at(o.sh, rid, c, r), v[i] ?? null))
    }
  }
  /** the first cell of which that is not so */
  wrong(w: any): string | null {
    const s = w.session.state
    for (const t of w.doc.sheets) {
      if (t.kind !== 'table') continue
      const rids: number[] = t.rids.flatMap(([a, n]: any) => Array.from({ length: n }, (_, i) => a + i)), sb = s.births[`s${NS}${t.id}`]
      for (const [i, rid] of rids.entries()) {
        const n = `r${NS}${t.id}${NS}${rid}`, regs = s.regs[n], b = s.births[n]
        if (!regs && !b) continue
        for (const c of t.columns) {
          const k = `v${NS}${c.id}`, d = t.data[c.id], cb = s.births[`c${NS}${t.id}${NS}${c.id}`]
          let age: Reg | undefined = regs?.[k]
          if (b && s.rnamed[n]?.includes(c.id) && newer(b, age)) age = b
          const gap = s.gaps[n]?.[k]
          if (!d || !age || (gap && !newer(age, gap)) || (cb && !newer(age, cb)) || (sb && !newer(age, sb))) continue
          const id = this.at(t.id, rid, c.id, age)
          if (!this.said.has(id)) continue
          const v = (d.enc === 'dict' ? d.dict[d.idx[i]] : d.v?.[i]) ?? null, want = this.said.get(id) ?? null
          if (String(v) !== String(want)) return `row ${rid}, ${c.id}: ${JSON.stringify(v)}, though what is noted is of ${age.join('.')}, and that is ${JSON.stringify(want)}`
        }
      }
    }
    return null
  }
  /** a text that spells a number in a column of numbers. (Only for a rig that never writes one there itself.) */
  textAmongNumbers(w: any): string | null {
    for (const t of w.doc.sheets) if (t.kind === 'table') for (const c of t.columns) {
      const d = t.data[c.id], bad = ['number', 'money', 'percent'].includes(c.type) ? (d?.enc === 'dict' ? d.dict : d?.v ?? []).find((v: unknown) => typeof v === 'string' && v !== '' && String(Number(v)) === v) : undefined
      if (bad !== undefined) return `${c.id}: the text ${JSON.stringify(bad)} in a column of numbers`
    }
    return null
  }
}
