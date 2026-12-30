#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// TWO WRITE IN ONE PLACE, AND NEITHER HAS HEARD OF THE OTHER. One value stands, the same for both; the person whose value does not is told, and nobody else is
// (dash/src/sync/clash.ts, docs/dash-collab.md §6.9g).
//
//   node scripts/test-dash-clash.ts
//
// Two whole sessions against the real relay code. One of them is away while both write; or neither is, and the second has seen what the first wrote.
// The notice itself, its buttons and what it says are in test-dash-sheetsync-browser.mjs.

const { Win, sharedBook, settle, until, Relay } = await import('./lib/dash-live-room.ts') as any
Relay.unlimited = true; const warn = console.warn; console.warn = () => {}
type W = any; type Act = (w: W) => void
const J = JSON.stringify, cell = (col: string, rids: number[], v: unknown[]): Act => (w) => w.commit({ op: 'setCells', sheet: 't', col, rids, v }), cv = (cells: any): Act => (w) => w.commit({ op: 'setCanvasCells', sheet: 'g', cells }), name = (n: string): Act => (w) => w.commit({ op: 'setColumn', sheet: 't', col: 'b', patch: { name: n } })
let failed = 0
const ok = (c: boolean, m: string, more?: unknown): void => { if (!c) failed++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}${c ? '' : ` ${J(more)}`}`) }
const see = (w: W): string => { const t = w.doc.sheets.find((s: any) => s.id === 't'); return J([t.columns[1].name, t.data.b, Object.entries(w.doc.sheets.find((s: any) => s.id === 'g').cells).sort().map(([k, c]: any) => [k, Object.entries(c).sort()])]) }
/** [what, the one, the other, of how many places one of the two is told, what each of the two had written there, as text] */
const CASES: Array<[string, Act, Act, number, string[], string[]]> = [
  ['a value each in a dataset', cell('b', [2], [21]), cell('b', [2], [22]), 1, ['21'], ['22']],
  ['the same value', cell('b', [2], [21]), cell('b', [2], [21]), 0, [], []],
  ['one empties the cell, the other writes in it', cell('b', [2], [null]), cell('b', [2], [22]), 1, [''], ['22']],
  ['a pasted block over a value', cell('b', [1, 2, 3], [101, 102, 103]), cell('b', [2], [22]), 1, ['102'], ['22']],
  ['two pasted blocks', cell('b', [1, 2, 3], [101, 102, 103]), cell('b', [1, 2, 3], [201, 202, 103]), 2, ['101', '102'], ['201', '202']],
  ['a value each in a spreadsheet', cv({ A1: { v: 'one' } }), cv({ A1: { v: 'two' } }), 1, ['one'], ['two']],
  ['a formula and a value', cv({ B1: { f: '=1+1' } }), cv({ B1: { v: 5 } }), 1, ['=1+1'], ['5']],
  ['two names of a column', name('Amount'), name('Sum'), 1, ['Amount'], ['Sum']],
  ['a value, and one that is taken back', cell('b', [2], [21]), (w) => { cell('b', [2], [22])(w); w.store.undo() }, 0, [], []],
  ['a value each in other cells', cell('b', [1], [21]), cell('b', [2], [22]), 0, [], []],
  ['a value, and a look', cv({ A1: { v: 'one' } }), cv({ A1: { v: 'base', bold: true } }), 0, [], []],
]
const pair = async (): Promise<[W, W]> => { const F = await sharedBook(), w = (): W => { const x: any = new Win(F); x.told = []; x.session.onClash = (l: any) => x.told.push(l); x.join(); return x }, a = w(), b = w(); await until(() => [a, b].every((x) => x.tr.status === 'open' && !x.tr.inReplay), 4000); await settle(250); return [a, b] }
const same = (x: string[], y: string[]): boolean => J([...x].sort()) === J([...y].sort())
for (const [what, x, y, n, ofA, ofB] of CASES) {
  { const [a, b] = await pair(); b.leave(); x(a); y(b); await settle(150); b.join(); await until(() => see(a) === see(b), 3000); await settle(250); a.session.clashNow(); b.session.clashNow(); a.session.clashNow()
    const l = [a, b].map((w) => w.told.flat().map((c: any) => c.yours)), one = a.told.length + b.told.length
    ok(see(a) === see(b) && (n === 0 ? one === 0 : one === 1 && (same(l[0], ofA) || same(l[1], ofB))), `${what}, one of them away: ${n ? `one of the two is told, once, of ${n === 1 ? 'the place' : `${n} places`}` : 'nobody is told'}`, [l, see(a), see(b)]); a.close(); b.close() }
  { const [a, b] = await pair(); x(a); await until(() => see(a) === see(b), 3000); await settle(100); y(b); await until(() => see(a) === see(b), 3000); await settle(150); a.session.clashNow(); b.session.clashNow(); ok(!a.told.length && !b.told.length, `${what}, and the second has seen the first: nobody is told`, [a.told, b.told]); a.close(); b.close() }
}
// what they had written goes back as an edit that has seen the other: it stands, and nobody is told again
{ const [a, b] = await pair(); b.leave(); cell('b', [2], [21])(a); cell('b', [2], [22])(b); await settle(100); b.join(); await until(() => see(a) === see(b), 3000); await settle(250); a.session.clashNow(); b.session.clashNow()
  const w = a.told.length ? a : b, [c] = w.told[0]; cell(c.col, [c.rid], [c.back])(w); await until(() => see(a) === see(b), 3000); await settle(150); a.session.clashNow(); b.session.clashNow(); const v = a.doc.sheets.find((s: any) => s.id === 't').data.b.v[1]
  ok(see(a) === see(b) && v === c.back && a.told.length + b.told.length === 1, 'put back: it stands for both, and nobody is told again', [v, c, a.told, b.told]); a.close(); b.close() }
// …also over a file that was saved and opened again before it was heard (a cell of a dataset)
{ const [a, b] = await pair(); b.leave(); a.commit({ op: 'setTitle', title: 'x' }); cell('b', [1], [5])(a); cell('b', [2], [23])(a); cell('b', [2], [22])(b); const f = b.file(); b.close(); const b2: any = new Win(f); b2.told = []; b2.session.onClash = (l: any) => b2.told.push(l); b2.join(); await until(() => see(a) === see(b2), 3000); await settle(250); b2.session.clashNow(); a.session.clashNow()
  ok(J(b2.told.flat().map((c: any) => [c.yours, c.theirs])) === '[["22","23"]]' && !a.told.length, 'written, saved, closed and opened again: told all the same', [b2.told, a.told]); a.close(); b2.close() }
console.warn = warn
console.log(`\n${failed ? `${failed} FAILED` : 'ok'}`)
process.exit(failed ? 1 : 0)
