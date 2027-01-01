// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHOEVER NOTES HOW OLD A VALUE IS HAS THAT VALUE, or marks it as missing (docs/dash-collab.md §6.9d).
//
// The rig hears every edit that any window makes, and so knows which value belongs to which age. `wrong(w)` looks at one
// window, whenever it is asked: each cell of a dataset that is shown, of which an age is noted, holds the value of that
// age, unless it is known to be missing (`gaps`) and asked for. The same for each half of a correction, of which none is shown either
// that is older than its row, its column or its dataset as they are: whoever puts one of these in again puts it in without them. Compared as text, and as what the text says: a column's type may have been changed since.

import { SyncSession } from './dash-live-room.ts'

// (a text that was written before the column's type was changed is read by the new one; a build from before that has no such function)
const { readBack = (v: unknown): unknown => v, optionsIn = (): string[] => [] } = await import('../../dash/src/import.ts') as any
const { rowLabel } = await import('../../dash/src/links.ts') as any
const { APPEARANCE_FIELDS = [] } = await import('../../dash/src/model.ts') as any, LOOKS = new Set(['format', 'note', ...APPEARANCE_FIELDS])
const half = (x: any, looks: boolean): string => JSON.stringify(Object.entries(x ?? {}).filter(([k, v]) => v !== undefined && LOOKS.has(k) === looks).sort())
const READ_AS = ['number', 'percent', 'bool', 'date']
const NS = '\u001f'
type Reg = [number, string]
const newer = (x: Reg, y: Reg | undefined): boolean => !y || x[0] > y[0] || (x[0] === y[0] && x[1] > y[1])

export class Ages {
  private said = new Map<string, unknown>()
  /** …and what the records are called that it links to */
  private names = new Map<string, unknown>()
  /** how old a value was that an edit wrote, and what stands instead of one that was taken back, for whoever has heard of that */
  private from = new Map<string, string>()
  private instead = new Map<string, { v: unknown; from: string; a: string; s: number; names?: any }>()
  /** cells that show the name of such a record as text */
  renamed = new Set<string>()
  private at = (sh: string, rid: number, col: string, r: Reg): string => `${sh}${NS}${rid}${NS}${col}${NS}${r[0]}${NS}${r[1]}`
  constructor() {
    const me = this, was = (SyncSession as any).prototype.remember
    ;(SyncSession as any).prototype.remember = function (ops: any[], ...x: any[]) { me.learn(ops); return was.call(this, ops, ...x) }
  }
  forget(): void { this.renamed.clear(); this.said.clear(); this.names.clear(); this.from.clear(); this.instead.clear() }
  learn(ops: any[]): void {
    for (const o of ops) {
      const r: Reg = [o.l, o.a]
      for (const [c, x] of Object.entries(o.names ?? {}) as any) for (const rid of o.rids) this.names.set(this.at(o.sh, rid, c, r), x)
      if (o.op === 'cell' && o.from) {
        const each = (l: any[]): Reg[] => l.flatMap(([n, x, a]) => Array.from({ length: n }, (): Reg => [x, a])), old = each(o.from), back = each(o.back ?? [])
        o.rids.forEach((rid: number, i: number) => { const at = (x: Reg): string => this.at(o.sh, rid, o.col, x); this.from.set(at(r), at(old[i])); if (back[i]) this.instead.set(at(back[i]), { v: o.v[i] ?? null, from: at(old[i]), a: o.a, s: o.s, names: o.names?.[o.col] }) })
      }
      if (o.op === 'cell') o.rids.forEach((rid: number, i: number) => this.said.set(this.at(o.sh, rid, o.col, r), o.v[i] ?? null))
      else if (o.op === 'ovr') o.keys.forEach((k: string, i: number) => { const c = k.slice(0, k.indexOf(':')), rid = Number(k.slice(c.length + 1)); for (const [m, h] of [[1, 'o'], [2, 'q']] as const) if (o.m[i] & m) this.said.set(this.at(o.sh, rid, `${h}${NS}${c}`, r), half(o.v[i], h === 'q')) })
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
        for (const c of t.columns) for (const h of ['o', 'q']) {
          const k = `${h}${NS}${c.id}`, r: Reg | undefined = regs?.[k], gap = s.gaps[n]?.[k], is = half(t.cells?.[`${c.id}:${rid}`], h === 'q')
          const since = [b, s.births[`c${NS}${t.id}${NS}${c.id}`], sb].find((x) => x && (!r || !newer(r, x)))
          if (since) { if (is !== '[]') return `row ${rid}, ${c.id}: the correction ${is} of ${r?.join('.')} is shown, though its row, column or dataset is of ${since.join('.')}`; continue }
          if (!r || (gap && !newer(r, gap))) continue
          const want = this.said.get(this.at(t.id, rid, k, r))
          if (want !== undefined && want !== is) return `row ${rid}, ${c.id}: the correction ${is} is shown, though what is noted is of ${r.join('.')}, and that is ${want}`
        }
        for (const c of t.columns) {
          const k = `v${NS}${c.id}`, d = t.data[c.id], cb = s.births[`c${NS}${t.id}${NS}${c.id}`]
          let age: Reg | undefined = regs?.[k]
          if (b && s.rnamed[n]?.includes(c.id) && newer(b, age)) age = b
          const gap = s.gaps[n]?.[k]
          if (!d || !age || (gap && !newer(age, gap)) || (cb && !newer(age, cb)) || (sb && !newer(age, sb))) continue
          const id = this.at(t.id, rid, c.id, age)
          if (!this.said.has(id)) continue
          const v = (d.enc === 'dict' ? d.dict[d.idx[i]] : d.v?.[i]) ?? null; let want = this.said.get(id) ?? null, named: any
          for (let e = this.instead.get(this.from.get(id) ?? ''), k = 0; e && (s.vv[e.a] ?? 0) >= e.s && k < 50; e = this.instead.get(e.from), k++) { want = e.v; named = (e as any).names } // (with the names that the undo says)
          // (a list in a column that is none by now: the choices, or what its records are called, without the ones that were deleted since)
          // (an edit from a file that was saved while the record was deleted says no name: then it is called what it is called now)
          const x: any = named ?? this.names.get(id), now = (q: number): string => { const z = w.doc.sheets.find((y: any) => y.id === x.to), at = z?.rids?.flatMap(([a, n]: any) => Array.from({ length: n }, (_, j) => a + j)).indexOf(q) ?? -1; return at < 0 ? '' : rowLabel(z, q) }, called = (q: number): string => x.of?.[q] ?? now(q)
          // (deleted at the moment it was linked to, back, and called something else since, or nothing (another column gives the names now): docs/dash-release.md. Some say the one name, some the other.)
          // (not one that was deleted after the edit: that has no name for anybody. And an empty cell only where there is no name now, or the edit knew of none: one was deleted, and another had not got one yet.)
          const back = (q: number): boolean => { const l = [`s${NS}${x.to}`, `r${NS}${x.to}${NS}${q}`]; return w.doc.sheets.some((y: any) => y.id === x.to) && !l.some((m) => s.dead(m) || (s.tombs[m] && newer(s.tombs[m], age))) && l.some((m) => s.tombs[m]) && now(q) !== x.of?.[q] }
          if (Array.isArray(want) && x?.to !== undefined && !(Array.isArray(v) && typeof v[0] === 'number') && want.some(back) && (v !== null || want.every((q: number) => !now(q)) || want.every((q: number) => !x.of?.[q]))) { this.renamed.add(`${t.id} ${c.id}:${rid}`); continue }
          const text = Array.isArray(want) && (x || want.every((q) => typeof q === 'string')) ? (x?.to === undefined ? want : want.flatMap((q: number) => (called(q) && !(s.hidden(x.to) || [`s${NS}${x.to}`, `r${NS}${x.to}${NS}${q}`].some((m) => s.dead(m) || (s.tombs[m] && newer(s.tombs[m], age)))) ? [called(q)] : []))).join(', ') : undefined
          // (a text among choices is the choices that it says)
          const is = (y: unknown): boolean => String(v) === String(y) || (c.kind === 'multi' && Array.isArray(v) && String(v) === String(optionsIn(y))) || READ_AS.some((q) => String(readBack(y, q)) === String(v))
          if (!is(want) && !(text !== undefined && (text === '' ? v === null : is(text)))) return `row ${rid}, ${c.id}: ${JSON.stringify(v)}, though what is noted is of ${age.join('.')}, and that is ${JSON.stringify(want)}`
        }
      }
    }
    return null
  }
}
