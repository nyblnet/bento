#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A value says which one it stands on, and that changes nothing else.
//
//   node --no-warnings scripts/test-sync-replaced.ts      (SEEDS=400 for more)
//
// Two people who are apart both write one value, and one of the two stands. Whether the writer of the one that stands had seen
// the other is what a copy must know before it puts anything back, so each `set` carries `pr`, the stamp of the newest value of somebody else's that its writer had,
// and the state keeps it beside the value's own stamp (kernel/src/sync/crdt.ts). Held here: it is right; every copy orders and
// says the same as without it; an engine as in the files already out there (lib/sync-baseline-frozen.ts) reads such edits,
// whole copies and files, agrees, and hands on what it was given; and what is no stamp, or newer than the value, is left out.
import { mulberry32, baseDoc, randomMutation, stable } from './lib/sync-fixtures.ts'
const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { SyncState, elKey } = await import('../slides/src/sync/crdt.ts') as any
const { SyncState: Before } = await import('./lib/sync-baseline-frozen.ts') as any
const { SyncState: Spaces } = await import('../spaces/src/sync/crdt.ts') as any

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const J = JSON.stringify, C = <T>(v: T): T => JSON.parse(J(v))
const SEEDS = Number(process.env.SEEDS ?? 60), PREV = { text: true, places: true, prev: true }

/** One copy: its document, its engine, and what it has sent. */
class Copy {
  doc: any; st: any; log: any[] = []; Engine: any; actor: string
  constructor(actor: string, doc: any, Engine: any = SyncState) { this.actor = actor; this.doc = C(doc); this.Engine = Engine; this.st = new Engine(actor); this.st.adopt(this.doc) }
  edit(f: (d: any) => void): any[] { const was = C(this.doc); f(this.doc); const ops = C(this.st.diff(was, this.doc, PREV)); this.log.push(...ops); return ops }
  hear(ops: any[]): void { this.st.apply(this.doc, C(ops)) }
  /** saved, closed and opened, perhaps by another version */
  reopen(Engine: any = this.Engine): void { const j = C(this.st.toJSON()); this.doc = C(this.doc); this.Engine = Engine; this.st = Engine.fromJSON(this.actor, j); this.st.adopt(this.doc) }
  whole(): [any, any] { return [C(this.doc), C(this.st.toJSON())] }
  reg(k: string): any { return this.st.regs[k] }
}
const table = (): any => ({ format: 'bento/slides', version: 1, title: 'T', docId: 'd', slides: [{ id: 's', notes: '', elements: [{ id: 'e', type: 'table', rows: [1] }] }] })
const E = elKey('s', 'e'), rows = (n: number) => (d: any): void => { d.slides[0].elements[0].rows = [n] }

console.log('\nwhat it says\n')
{
  const a = new Copy('aa', table()), b = new Copy('bb', table())
  const [x] = a.edit(rows(2)), [y] = a.edit(rows(3))
  ok(J(x.pr) === '[0,""]' && J(y.pr) === '[0,""]', `a value never written stands under the first, and under the second of the same person's (${J(x.pr)}, ${J(y.pr)})`)
  ok(J(Object.keys(x)) === '["a","s","l","op","sl","el","k","v","pr"]', 'at the end of the edit, which is otherwise as it was')
  ok(J(a.reg(`${E} rows`)) === J([y.l, 'aa', [0, '']]), 'and beside the stamp of the value')
  b.hear([x]); const [z] = b.edit(rows(9))
  ok(J(z.pr) === J([x.l, 'aa']), 'somebody who has heard only the first says so')
  const [z2] = b.edit(rows(10)); ok(J(z2.pr) === J(z.pr), 'and again with their next')
  b.hear([y]); a.hear([z, z2])
  ok(J(a.doc) === J(b.doc) && J(a.reg(`${E} rows`)) === J(b.reg(`${E} rows`)), `both keep the same one, with what it replaced (${J(a.reg(`${E} rows`))})`)
  const [t] = a.edit((d) => { d.title = 'U' }), [n] = a.edit((d) => { d.slides[0].notes = 'n' }), [p] = a.edit((d) => { d.assets = { k: 'data:,x' } })
  ok([t, n, p].every((o) => J(o.pr) === '[0,""]'), 'a value of the document, of a slide, and one of a map alike')
  const [ins] = a.edit((d) => { d.slides[0].elements.push({ id: 'f', type: 'table', rows: [1] }) }).filter((o: any) => o.op === 'ins')
  const [f] = a.edit((d) => { d.slides[0].elements[1].rows = [2] })
  b.hear([t, n, p, ins]); const [q] = b.edit((d) => { d.slides[0].elements[1].rows = [2] })
  ok(J(q.pr) === J([ins.l, 'aa']) && J(f.pr) === J([ins.l, 'aa']) && !('pr' in ins), 'a value that came with its element was written when the element was')
  const quiet = new Copy('cc', table()), was = C(quiet.doc); rows(2)(quiet.doc)
  ok(!/"pr"/.test(J(quiet.st.diff(was, quiet.doc, { text: true, places: true }))) && quiet.reg(`${E} rows`).length === 2, 'an engine that is not asked says nothing')
}

console.log('\nwhat is no such stamp\n')
for (const [name, pr] of [['a word', 'x'], ['a number', 7], ['null', null], ['an empty list', []], ['newer than the value', [99, 'zz']], ['the value itself', [5, 'zz']], ['a clock that is no number', ['5', 'a']], ['a writer that is no name', [1, {}]], ['negative', [-1, 'a']]] as Array<[string, unknown]>) {
  const b = new Copy('bb', table()), op = { a: 'zz', s: 1, l: 5, op: 'set', sl: 's', el: E, k: 'rows', v: [4], pr }
  b.hear([op])
  const c = new Copy('cc', table()), [d, j] = b.whole(); j.regs[`${E} rows`] = [5, 'zz', pr]; c.st.mergeSnapshot(c.doc, d, j)
  const e = SyncState.fromJSON('ee', C(j))
  ok([b.reg(`${E} rows`), c.reg(`${E} rows`), e.regs[`${E} rows`]].every((r) => J(r) === '[5,"zz"]') && J(b.doc.slides[0].elements[0].rows) === '[4]' && J(c.doc) === J(b.doc), `${name}: left out, the value stands (an edit, a whole copy, a file)`)
}
{
  const b = new Copy('bb', table()); b.hear([{ a: 'zz', s: 1, l: 5, op: 'set', sl: 's', el: E, k: 'rows', v: [4], pr: [2, 'yy', [1, 'xx'], 'more'] }])
  ok(J(b.reg(`${E} rows`)) === '[5,"zz",[2,"yy"]]', 'only the stamp itself is kept, nothing that hangs on it')
}

console.log('\nwhat the parts of a value are called (nm)\n')
{
  const nm = ['r1 r2', 'c1'], op = (x: unknown, pr: unknown = [2, 'yy']): any => ({ a: 'zz', s: 1, l: 5, op: 'set', sl: 's', el: E, k: 'rows', v: [4], pr, nm: x })
  const b = new Copy('bb', table()); b.hear([op(nm)])
  ok(J(b.reg(`${E} rows`)) === J([5, 'zz', [2, 'yy'], nm]) && J(b.doc.slides[0].elements[0]) === '{"id":"e","type":"table","rows":[4]}', 'kept behind what it stands on, and not in the document')
  for (const [name, bad] of [['a word', 'x'], ['numbers', [1, 2]], ['a list of lists', [['a'], ['b']]], ['an object', { 0: 'a' }], ['null', null]] as Array<[string, unknown]>) {
    const c = new Copy('cc', table()); c.hear([op(bad)]); const d = new Copy('dd', table()), [doc, j] = b.whole(); j.regs[`${E} rows`] = [5, 'zz', [2, 'yy'], bad]; d.st.mergeSnapshot(d.doc, doc, j)
    ok([c, d].every((k) => J(k.reg(`${E} rows`)) === '[5,"zz",[2,"yy"]]' && J(k.doc) === J(b.doc)), `${name}: left out, the value and its stamp stand`)
  }
  const lone = new Copy('cc', table()); lone.hear([op(nm, null)]); ok(lone.reg(`${E} rows`).length === 2, 'names without what the value stands on: left out as well')
  const old = new Copy('oo', table(), Before), next = new Copy('nn', table()); old.st.mergeSnapshot(old.doc, ...b.whole()); old.reopen(); next.st.mergeSnapshot(next.doc, ...old.whole())
  ok(J(next.reg(`${E} rows`)) === J(b.reg(`${E} rows`)) && J(next.doc) === J(b.doc), 'through a copy on the engine before this one, by whole copies and a file: still there')
  const heard = new Copy('hh', table(), Before); heard.hear([op(nm)]); ok(J(heard.doc) === J(b.doc) && heard.reg(`${E} rows`).length === 2, 'heard there as an edit: the value is right, the names are not kept')
}

console.log('\nthrough a copy on the engine before this one\n')
{
  const a = new Copy('aa', table()), old = new Copy('bb', table(), Before), c = new Copy('cc', table())
  a.edit(rows(2)); const [y] = a.edit(rows(3)), want = J(a.reg(`${E} rows`))
  old.st.mergeSnapshot(old.doc, ...a.whole()); old.reopen()
  ok(J(old.reg(`${E} rows`)) === want, 'taken in as a whole copy, saved and opened there: still beside the value')
  c.st.mergeSnapshot(c.doc, ...old.whole()); ok(J(c.reg(`${E} rows`)) === want && J(c.doc) === J(a.doc), 'and given to a third')
  const old2 = new Copy('dd', table(), Before); old2.hear(a.log)
  ok(J(old2.reg(`${E} rows`)) === J([y.l, 'aa']) && J(old2.doc) === J(a.doc), 'heard as edits: the value is right, what it replaced is not kept there')
  const f = new Copy('ff', table()); f.st.mergeSnapshot(f.doc, ...old2.whole()); f.st.mergeSnapshot(f.doc, ...a.whole())
  ok(J(f.reg(`${E} rows`)) === want, 'who got the value from there learns it from the next copy that knows')
  old2.edit(rows(7)); a.hear(old2.log); ok(a.reg(`${E} rows`).length === 2 && J(a.doc) === J(old2.doc), 'what is written there does not say, and is taken as it is')
}

console.log('\na node deleted on one copy and there on the other, and a whole copy between them\n')
{
  // A deletes it and puts it back; B, who has the deletion only, hears what C writes in it since; then B's whole copy comes to A
  const el = (d: any): any => d.slides[0].elements
  const a = new Copy('aa', table()), b = new Copy('bb', table()), c = new Copy('cc', table()), node = C(el(a.doc)[0])
  const gone = a.edit((d) => { el(d).splice(0, 1) }), back = a.edit((d) => { el(d).push(C(node)) })
  b.hear(gone); c.hear([...gone, ...back]); b.hear(c.edit(rows(8)))
  a.st.mergeSnapshot(a.doc, ...b.whole()); b.hear(back)
  ok(J(el(a.doc)[0]?.rows) === '[8]' && J(a.doc) === J(c.doc) && J(b.doc) === J(c.doc), `written since it was put back: there on all three (${J(el(a.doc)[0]?.rows)})`)
  // the same the other way: C takes a value out while B has the node deleted, B learns that from C's whole copy, and then the node is back
  const x = new Copy('aa', table()), y = new Copy('bb', table()), z = new Copy('cc', table())
  const del = y.edit((d) => { el(d).splice(0, 1) }), out = [...x.edit((d) => { el(d).splice(0, 1) }), ...x.edit((d) => { el(d).push(C(node)) })]
  for (let i = 0; i < 9; i++) z.edit(rows(i)); const cut = z.edit((d) => { delete el(d)[0].rows })
  y.st.mergeSnapshot(y.doc, ...z.whole()); y.hear(out); for (const k of [x, z]) k.hear([...del, ...out, ...cut]); x.hear(z.log)
  ok(!('rows' in el(y.doc)[0]) && J(x.doc) === J(y.doc) && J(z.doc) === J(y.doc), `taken out while it was deleted here: out on all three (${J([x, y, z].map((k) => el(k.doc)[0]?.rows ?? null))})`)
}

console.log('\nat random: rooms of the new, of both, and of the new without it\n')
/** Three copies edit at random and hear each other late, by edits, whole copies and files; then all is heard. */
function room(seed: number, engines: any[], opts: any): { docs: string[]; regs: string[]; said: number } {
  const rnd = mulberry32(seed * 7919 + 3), base = baseDoc(), names = { actor: 'n', counter: 0 }, all = engines.map((e, i) => new Copy(['ann', 'bob', 'cem'][i], base, e))
  const heard = all.map(() => all.map(() => 0))
  const tell = (i: number, j: number): void => { all[j].hear(all[i].log.slice(heard[j][i])); heard[j][i] = all[i].log.length }
  for (let step = 0; step < 40; step++) {
    const i = Math.floor(rnd() * 3), c = all[i], was = C(c.doc), k = rnd()
    if (k < 0.75) { randomMutation(names, mulberry32(seed * 1e4 + step))(c.doc); const ops = C(c.st.diff(was, c.doc, opts)); c.log.push(...ops) }
    else if (k < 0.85) c.reopen()
    else { const j = (i + 1 + Math.floor(rnd() * 2)) % 3; if (rnd() < 0.7) tell(i, j); else all[j].st.mergeSnapshot(all[j].doc, ...c.whole()) }
  }
  for (let r = 0; r < 3; r++) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (i !== j) tell(i, j)
  for (let r = 0; r < 2; r++) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (i !== j) all[j].st.mergeSnapshot(all[j].doc, ...all[i].whole())
  return { docs: all.map((c) => stable(c.doc)), regs: all.map((c) => stable(Object.fromEntries(Object.entries(c.st.regs).map(([k, r]: any) => [k, [r[0], r[1]]])))), said: all.reduce((n, c) => n + c.log.filter((o) => o.pr).length, 0) }
}
{
  let apart = 0, other = 0, mixed = 0, said = 0
  for (let s = 1; s <= SEEDS; s++) {
    const plain = room(s, [SyncState, SyncState, SyncState], { text: true, places: true }), now = room(s, [SyncState, SyncState, SyncState], PREV)
    said += now.said
    if (new Set(now.docs).size > 1 || new Set(now.regs).size > 1) apart++
    if (J(now.docs) !== J(plain.docs) || J(now.regs) !== J(plain.regs)) other++
    const was = room(s, [SyncState, Before, SyncState], { text: true }), both = room(s, [SyncState, Before, SyncState], { text: true, prev: true })
    if (J(both.docs) !== J(was.docs) || J(both.regs) !== J(was.regs)) mixed++
  }
  ok(said > SEEDS * 5, `${SEEDS} rooms, ${said} edits that say what they replaced`)
  ok(!apart, `all three copies say the same in the end (${apart} do not)`)
  ok(!other, `and the same as without it, value for value and stamp for stamp (${other} do not)`)
  ok(!mixed, `with a copy on the engine before in the room: the same as in such a room today (${mixed} not)`)
}

console.log('\nspaces\n')
{
  const doc = { format: 'bento/spaces', version: 1, title: 't', docId: 'd', pages: [{ id: 'p', title: 'P', blocks: [{ id: 'b', type: 'table', rows: [['a']] }] }] }
  const a = new Copy('aa', doc, Spaces), [x] = a.edit((d) => { d.pages[0].blocks[0].rows = [['b']] }), [y] = a.edit((d) => { d.pages[0].title = 'Q' })
  ok(J(x.pr) === '[0,""]' && J(y.pr) === '[0,""]', 'a table and the title of a page say it, too')
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
