#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// An edit that arrives before the place it was made in is not lost.
//
//   node --no-warnings scripts/test-early-edits.ts
//
// Ann takes a new box from Cem's snapshot and types in it. Ben gets her edit first and the box
// afterwards, from Cem, who has not seen what she typed. Ben's copy showed an empty box, and the
// next letter he typed replaced her text for everybody; another value she set was never shown.
const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
let checks = 0, failures = 0
const ok = (c: unknown, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))
for (const app of ['slides', 'type']) {
  const { SyncState } = await import(`../${app}/src/sync/crdt.ts`) as any, flat = app === 'type', key = flat ? 'text' : 'html'
  const open = (name: string) => { const c = { st: new SyncState(name), doc: (flat ? { title: 'd', body: [] } : { title: 'd', theme: {}, slides: [{ id: 's', background: '#fff', notes: '', elements: [] }] }) as any }; c.st.adopt(c.doc); return c }
  type C = ReturnType<typeof open>
  const items = (c: C): any[] => (flat ? c.doc.body : c.doc.slides[0].elements)
  const edit = (c: C, f: () => void) => { const was = copy(c.doc); f(); return copy(c.st.diff(was, c.doc, { text: true })) as any[] }
  const merge = (from: C, to: C) => to.st.mergeSnapshot(to.doc, copy(from.doc), copy(from.st.toJSON()))
  const [ann, ben, cem] = ['a', 'b', 'c'].map(open)
  const made = edit(cem, () => items(cem).push(flat ? { id: 'n', kind: 'para', text: 'x' } : { id: 'n', type: 'text', html: 'x' }))
  merge(cem, ann)
  const first = edit(ann, () => { items(ann)[0][key] = 'x first' }), other = edit(ann, () => { items(ann)[0].mark = 7 })
  // the edits that follow the first do not carry the text they start from
  const more = edit(ann, () => { items(ann)[0][key] = 'x first, more' })
  ben.st.apply(ben.doc, copy([...first, ...other])); merge(cem, ben)
  ok(items(ben)[0][key] === 'x first', `${app}: the text shows in the box that came later (“${items(ben)[0][key]}”)`)
  const next = edit(ben, () => { items(ben)[0][key] += ' ben' })
  for (const c of [ann, ben, cem]) c.st.apply(c.doc, copy([...made, ...first, ...other, ...more, ...next]))
  ok([ann, ben, cem].every((c) => items(c)[0][key] === items(ann)[0][key] && /first/.test(items(c)[0][key]) && /, more/.test(items(c)[0][key]) && /ben/.test(items(c)[0][key])), `${app}: and stays when somebody types there (“${items(ben)[0][key]}”)`)
  ok([ann, ben, cem].every((c) => items(c)[0].mark === 7), `${app}: so does another value set there (${items(ben)[0].mark})`)
  // an edit without its start text waits for the snapshot that has it
  const [dan, eva] = ['d', 'e'].map(open)
  merge(ann, dan)
  const last = edit(dan, () => { items(dan)[0][key] += ' LAST' })
  eva.st.apply(eva.doc, copy(last)); merge(ann, eva)
  ok(items(eva)[0][key] === items(dan)[0][key], `${app}: an edit that waited for a snapshot is in the text it brought (“${items(eva)[0][key]}”)`)
}
{
  // what waits is in the state: saved, sent and opened again, also an edit after a gap
  const { SyncState } = await import('../slides/src/sync/crdt.ts') as any, Older = (await import('./lib/sync-baseline-frozen.ts') as any).SyncState
  const base = () => ({ title: 'd', theme: {}, slides: [{ id: 's', background: '#fff', notes: '', elements: [{ id: 'o', type: 'text', html: 'old' }] }] }) as any
  const open = (name: string, E = SyncState) => { const c = { st: new E(name), doc: base() }; c.st.adopt(c.doc); return c }
  const edit = (c: any, f: (d: any) => void) => { const was = copy(c.doc); f(c.doc); return copy(c.st.diff(was, c.doc, { text: true })) as any[] }
  const again = (c: any, name: string, E = SyncState) => { const n = { st: E.fromJSON(name, copy(c.st.toJSON())), doc: copy(c.doc) }; n.st.adopt(n.doc); return n }
  const texts = (c: any) => c.doc.slides[0].elements.map((e: any) => e.html).join('|')
  const ann = open('a'), els = (d: any) => d.slides[0].elements
  const box = edit(ann, (d) => { els(d).push({ id: 'n', type: 'text', html: 'box' }) })
  const later = again(ann, 'a2') // Ann saved and opened the file again: the box is not among the edits of that copy
  const typed = edit(later, (d) => { els(d)[1].html = 'box one' }), more = edit(later, (d) => { els(d)[1].html = 'box one two' })
  const ben = open('b'); ben.st.apply(ben.doc, copy(typed)); ben.st.apply(ben.doc, copy(more))
  const waits = copy(ben.st.toJSON())
  let c = again(ben, 'c'); c = again(c, 'c2') // twice through a file
  const dan = open('d'); dan.st.mergeSnapshot(dan.doc, copy(c.doc), copy(c.st.toJSON())) // and through a snapshot
  ok(ben.st.toJSON().wait?.length === 2 && JSON.stringify(c.st.toJSON().wait) === JSON.stringify(ben.st.toJSON().wait), 'edits that wait are in the state, once each, however often it is saved')
  for (const x of [ben, c, dan]) { x.st.apply(x.doc, copy(box)); x.st.apply(x.doc, copy([...typed, ...more])) }
  ok([ben, c, dan].every((x) => texts(x) === 'old|box one two') && !dan.st.toJSON().wait, `the box comes: they are in it (“${texts(dan)}”), and nothing waits any more`)
  const eva = open('e'); eva.st.apply(eva.doc, copy([...box, ...more])) // the one between is missing
  const fay = again(eva, 'f'); fay.st.apply(fay.doc, copy(typed))
  ok(texts(eva) === 'old|box' && texts(fay) === 'old|box one two', `nor is an edit lost that came before the one it follows (“${texts(fay)}”)`)
  const gus = open('g'); gus.st.apply(gus.doc, copy(box)); gus.st.apply(gus.doc, copy(typed).map((o: any) => ({ ...o, el: 's\u001fgone' })))
  gus.st.apply(gus.doc, [{ a: 'z', s: 1, l: 99, op: 'del', kind: 'element', id: 's\u001fgone' }])
  ok(!JSON.stringify(gus.st.toJSON()).includes(' one'), 'what waits for something deleted is not kept')
  const old = open('h', Older); old.st.mergeSnapshot(old.doc, base(), copy(waits))
  ok(texts(old) === 'old' && texts({ doc: base(), st: Older.fromJSON('i', copy(waits)) }) === 'old', 'an older version opens and merges such a state')
  const junk = open('j'); for (const wait of [7, [null, 1, {}, { a: '__proto__', s: 1, l: 1, op: 'txt', el: 'x' }, { a: 'q', s: 1, l: 1, op: 'set', k: '__proto__', v: {} }]]) { SyncState.fromJSON('k', { ...copy(waits), wait }); junk.st.mergeSnapshot(junk.doc, base(), { ...copy(waits), wait }) }
  ok(texts(junk) === 'old', 'and junk there does no harm')
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
