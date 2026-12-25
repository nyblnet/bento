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
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
