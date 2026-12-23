#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT GOES BETWEEN TWO COLUMNS (OR TABS) ADDED AT ONE SPOT STAYS THERE FOR EVERYONE.
//
//   node scripts/test-dash-sync-order.ts
//   SEEDS=20000 node scripts/test-dash-sync-order.ts
//
// Two people add a column at the same place: both get the same order key, and
// everybody sorts the two by id. No key fits between them, so a third one put in
// between was there on its author's screen only. The kernel's twin of this is
// scripts/test-sync-sibling-order.ts. Rows cannot tie: each copy adds its own suffix.

import { DashSync } from '../dash/src/sync/crdt.ts'
import type { Op } from '../dash/src/sync/crdt.ts'
import { applyPatch } from '../dash/src/store.ts'
import type { Patch } from '../dash/src/store.ts'
import type { DashDoc } from '../dash/src/model.ts'
import { SyncSession, Win, copy, local, settle, sharedBook, until } from './lib/dash-live-room.ts'
void SyncSession

let checks = 0, failures = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const base = (): DashDoc => ({ format: 'bento/dash', version: 1, docId: 'd', title: 'T', sheets: ['p', 'q'].map((id) => ({
  id, name: id, kind: 'table', rids: [[1, 1]], columns: ['p', 'q'].map((c) => ({ id: c, name: c, type: 'text' })), data: { p: { enc: 'raw', v: ['1'] }, q: { enc: 'raw', v: ['2'] } }, steps: [],
})) }) as unknown as DashDoc
class R {
  doc = base(); state: DashSync; a: string
  constructor(a: string) { this.a = a; this.state = new DashSync(a); this.state.adopt(this.doc) }
  /** session.ts's order of things */
  do(p: Patch): Op[] {
    const ops = this.state.local(this.doc, [p]); applyPatch(this.doc, p)
    ops.push(...((this.state as unknown as { untie?: (d: DashDoc) => Op[] }).untie?.(this.doc) ?? []))
    this.state.settle(this.doc)
    return copy(ops)
  }
  take(ops: Op[]) { this.state.apply(this.doc, copy(ops)) }
  get cols() { return (this.doc.sheets.find((s) => s.id === 'p') as unknown as { columns: Array<{ id: string }> }).columns.map((c) => c.id).join(' ') }
  get tabs() { return this.doc.sheets.map((s) => s.id).join(' ') }
}
const col = (id: string, at: number): Patch => ({ op: 'addColumn', sheet: 'p', at, column: { id, name: id, type: 'text' }, data: { enc: 'raw', v: [id] } }) as Patch
const tab = (id: string, at: number): Patch => ({ op: 'setSheet', id, at, sheet: { id, name: id, kind: 'canvas', cells: {} } }) as unknown as Patch
const kinds = [
  ['columns', col, (r: R) => r.cols, (r: R, o: string[]): Patch => { void r; return { op: 'reorderColumns', sheet: 'p', order: o } }],
  ['tabs', tab, (r: R) => r.tabs, (r: R, o: string[]): Patch => { void r; return { op: 'reorderSheets', order: o } }],
] as const

for (const [name, add, see, move] of kinds) {
  console.log(`\n${name}`)
  const tied = () => { const A = new R('A'), B = new R('B'), x = A.do(add('x', 1)), y = B.do(add('y', 1)); A.take(y); B.take(x); return [A, B] as const }
  {
    const [A, B] = tied()
    ok(see(A) === 'p x y q' && see(B) === see(A), `control: two added at one spot (${see(A)})`)
    B.take(A.do(add('m', 2)))
    ok(see(A) === 'p x m y q' && see(B) === see(A), `one added in between is in between for both: ${see(A)} for its author, ${see(B)} for the other`)
    A.take(B.do(add('n', 3)))
    ok(see(A) === 'p x m n y q' && see(B) === see(A), `and so is another, from the other person (${see(A)} | ${see(B)})`)
  }
  {
    const [A, B] = tied()
    B.take(A.do(move(A, ['p', 'x', 'q', 'y'])))
    ok(see(A) === 'p x q y' && see(B) === see(A), `one moved in between: ${see(A)} for its author, ${see(B)} for the other`)
  }
  {
    // somebody drags the tied one away at the same moment: a real move wins
    const [A, B] = tied()
    const drag = B.do(move(B, ['y', 'p', 'x', 'q'])), put = A.do(add('m', 2))
    A.take(drag); B.take(put)
    ok(see(A) === see(B) && see(A).startsWith('y p'), `somebody drags the second of the two away at the same moment, and it stays where they put it (${see(A)} | ${see(B)})`)
    const C = new R('C')
    ok(see(C) === 'p q', 'control: a third copy starts as they did')
  }
  {
    const all = Array.from({ length: 30 }, (_, i) => new R(`a${i}`)), first = all.map((r, i) => r.do(add(`c${String(i).padStart(2, '0')}`, 1)))
    all.forEach((r, i) => first.forEach((o, j) => { if (i !== j) r.take(o) }))
    const put = all[0].do(add('mid', 16)); all.slice(1).forEach((r) => r.take(put))
    const want = see(all[0])
    ok(all.every((r) => see(r) === want) && want.split(' ')[16] === 'mid', 'thirty people at one spot, and one more in the middle')
  }
  {
    const A = new R('A')
    ok(A.do(add('x', 1)).length <= 2 && A.do({ op: 'setTitle', title: 't' }).length === 1, 'an ordinary edit sends nothing more')
  }
}

console.log('\nrandom')
{
  const SEEDS = Number(process.env.SEEDS ?? 3000)
  let bad = 0, wrong = 0, ties = 0
  for (let seed = 1; seed <= SEEDS; seed++) {
    let t = seed * 7919
    const rnd = () => { t += 0x6d2b79f5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296 }
    const rs = ['A', 'B', 'C'].map((a) => new R(a)), box: Op[][][] = rs.map(() => [])
    for (let i = 0; i < 30; i++) {
      const k = Math.floor(rnd() * 3), r = rs[k]
      if (rnd() < 0.5) { const o = box[k].shift(); if (o) r.take(o); continue }
      const [name, add, see, move] = kinds[rnd() < 0.7 ? 0 : 1], list = see(r).split(' ')
      if (name === 'columns' && !list[0]) continue
      const d = rnd()
      let ops: Op[]
      if (d < 0.5) ops = r.do(add(`${r.a.toLowerCase()}${i}`, Math.floor(rnd() * (list.length + 1))))
      else if (d < 0.85) { const x = list.splice(Math.floor(rnd() * list.length), 1)[0]; list.splice(Math.floor(rnd() * (list.length + 1)), 0, x); ops = r.do(move(r, list)) }
      else if (name === 'columns' && list.length > 1) ops = r.do({ op: 'removeColumn', sheet: 'p', col: list[Math.floor(rnd() * list.length)] })
      else continue
      const pos = (r.state as unknown as { pos: Record<string, { o: string }> }).pos
      const key = r.doc.sheets.map((s) => pos[`s\u001f${s.id}`].o + ' ' + s.id), kc = r.cols.split(' ').filter(Boolean).map((c) => pos[`c\u001fp\u001f${c}`].o + ' ' + c)
      if ([key, kc].some((l) => l.some((x, n) => n > 0 && x < l[n - 1]))) wrong++
      ties += new Set(kc.map((x) => x.split(' ')[0])).size < kc.length ? 1 : 0
      box.forEach((b, n) => { if (n !== k) b.push(ops) })
    }
    box.forEach((b, n) => b.splice(0).forEach((o) => rs[n].take(o)))
    if (new Set(rs.map((r) => `${r.cols}|${r.tabs}`)).size > 1) bad++
  }
  ok(ties > SEEDS / 10, `control: people did add at one spot (${ties} times)`)
  ok(bad === 0, `${SEEDS} random runs of three people: everybody ends with one order (${bad} did not)`)
  ok(wrong === 0, `and no screen shows an order its keys do not give (${wrong} edits left one)`)
}

console.log('\nin the app’s own session')
{
  local.tabs = true
  const b = await sharedBook(); b.collab.on = false
  const A: any = new Win(b), B: any = new Win(b); await settle(20)
  const c = (w: any) => w.doc.sheets.find((s: any) => s.id === 't').columns.map((x: any) => x.id).join(' ')
  const put = (w: any, id: string, at: number) => w.commit({ op: 'addColumn', sheet: 't', at, column: { id, name: id, type: 'text' }, data: { enc: 'raw', v: [1, 2, 3, 4] } })
  put(A, 'x', 1); put(B, 'y', 1); await until(() => c(A) === c(B), 400)
  put(A, 'm', 2); await settle(40)
  ok(c(A) === 'a x m y b c' && c(B) === c(A), `two windows (${c(A)} | ${c(B)})`)
  A.store.undo(); await settle(40)
  ok(c(A) === 'a x y b c' && c(B) === c(A), 'and undoing it')
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
