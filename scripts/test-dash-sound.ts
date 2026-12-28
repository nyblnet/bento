#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A DAMAGED VALUE COSTS THAT VALUE, AND NEVER THE FILE (dash/src/sound.ts, called where a file is read).
//
//   node scripts/test-dash-sound.ts        (Node >= 23.6 strips types natively)
//
// 1. nothing is changed in a sound file, and a word of a later version is no damage;
// 2. each damaged value goes by itself, is named, and what stands beside it stays;
// 3. data is never left without its column;
// 4. the types and totals of a file are looked up among ours only ("constructor" is a type nobody has);
// 5. a file of a later version (policy) is left as it is.
// The browser half, every place of the format with six kinds of value: test-dash-values-browser.mjs.

import { registerHooks } from 'node:module'

registerHooks({ load: (url, context, next) => (url.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : next(url, context)) })
const { parseDoc } = await import('../dash/src/model.ts')
const { makeSound } = await import('../dash/src/sound.ts')
const { TYPE_LABEL, AGG_SHORT, AGG_WORD } = await import('../dash/src/format.ts')
const { fullDoc } = await import('./lib/dash-full-doc.mjs')

let checks = 0, failures = 0
const eq = (got: unknown, want: unknown, m: string): void => { checks++; const [a, b] = [JSON.stringify(got), JSON.stringify(want)]; if (a !== b) failures++; console.log(`  ${a === b ? 'ok  ' : 'FAIL'}  ${m}${a === b ? '' : `\n          got  ${a?.slice(0, 300)}\n          want ${b?.slice(0, 300)}`}`) }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any
const read = (change: (d: Any) => void): { d: Any; said: string[] } => { const d = fullDoc() as Any; change(d); const r = parseDoc(JSON.stringify(d)) as Any; return { d: r.doc, said: (r.repairs ?? []).filter((x: Any) => x.what === 'damaged').map((x: Any) => x.id) } }
const sheet = (d: Any, id: string): Any => d.sheets.find((s: Any) => s.id === id)

console.log('a sound file')
{
  const d = fullDoc() as Any, before = JSON.stringify(d)
  eq([makeSound(d), JSON.stringify(d) === before], [null, true], 'nothing is left out, and not one letter is different')
  const r = read((x) => { sheet(x, 'd').columns[0].type = 'later'; sheet(x, 'd').columns[0].more = { a: 1 }; x.story.steps[0].later = [1]; sheet(x, 'd').totals.n = 'later' })
  eq([r.said, sheet(r.d, 'd').columns[0].type, sheet(r.d, 'd').columns[0].more, r.d.story.steps[0].later, sheet(r.d, 'd').totals.n], [[], 'later', { a: 1 }, [1], 'later'], 'words and fields of a later version stay')
}

console.log('\none value, by itself')
for (const [at, change, look, want] of [
  ['title', (d: Any) => { d.title = { a: 1 } }, (d: Any) => [typeof d.title, d.sheets.length], ['string', (fullDoc() as Any).sheets.length]],
  ['views.0.tiles', (d: Any) => { d.views[0].tiles = 'x' }, (d: Any) => [d.views[0].name, d.views[0].tiles], [(fullDoc() as Any).views[0].name, []]],
  ['story.steps.0.filters', (d: Any) => { d.story.steps[0].filters = 'x' }, (d: Any) => [d.story.steps.length, d.story.steps[0].filters], [(fullDoc() as Any).story.steps.length, undefined]],
  ['chart.binding.series', (d: Any) => { d.chart.binding.series = 'x' }, (d: Any) => d.chart.binding.x, (fullDoc() as Any).chart.binding.x],
] as Array<[string, (d: Any) => void, (d: Any) => unknown, unknown]>) { const r = read(change); eq([r.said, look(r.d)], [[at], want], `${at}: named, and the rest is here`) }

console.log('\ndata keeps a column')
{
  const full = sheet(fullDoc() as Any, 'd')
  const one = read((d) => { sheet(d, 'd').columns[1] = 'x' }), s = sheet(one.d, 'd')
  eq([s.columns.length, s.columns.at(-1).id, s.columns.at(-1).type, s.data[full.columns[1].id].v ?? null], [full.columns.length, full.columns[1].id, 'text', full.data[full.columns[1].id].v ?? null], 'one entry is a word: a plain column at the end has its data')
  const all = read((d) => { sheet(d, 'd').columns = 'x' }), a = sheet(all.d, 'd')
  eq([a.columns.map((c: Any) => c.id).sort(), Object.keys(a.data).sort()], [Object.keys(full.data).sort(), Object.keys(full.data).sort()], 'the whole list is a word: every column with data is here')
  const swap = parseDoc(JSON.stringify({ format: 'bento/dash', version: 1, docId: 'x', title: 'x', sheets: [{ id: 's', name: 'S', kind: 'table', rids: [[1, 2]], steps: [], columns: [{ name: 'Price' }, { name: 'Qty' }], data: { qty: { enc: 'raw', v: [1, 2] }, price: { enc: 'raw', v: [900, 800] } } }] })) as Any, w = swap.doc.sheets[0]
  eq(w.columns.map((c: Any) => [c.name, w.data[c.id]?.v[0] ?? null]), [['Price', null], ['Qty', null], ['qty', 1], ['price', 900]], 'columns without ids: no values under a name that may not be theirs; the values have columns named as their keys')
  const two = read((d) => { const c = sheet(d, 'd').columns; delete c[0].id; delete c[1].id }), v = sheet(two.d, 'd')
  eq([v.columns.filter((c: Any) => ['t', 'n'].includes(c.id)).map((c: Any) => c.name), two.said], [['t', 'n'], ['sheets.1.columns.0.id', 'sheets.1.columns.1.id']], 'whose values are whose cannot be told: they get columns of their own, named as their keys')
  for (const [what, x] of [['null', null], ['no values', { enc: 'raw' }], ['no words', { enc: 'dict', dict: null, idx: [0] }]] as const) { const e = read((d) => { sheet(d, 'd').data.n = x }); eq([e.said, sheet(e.d, 'd').data.n], [['sheets.1.data.n'], { enc: 'raw', v: [] }], `a column's values are ${what}: that column is empty`) }
  const many = read((d) => { sheet(d, 'd').rids = [[1, 50_000_000]] })
  eq([many.said, sheet(many.d, 'd').rids], [['sheets.1.rids'], [[1, 4]]], 'fifty million rows without a value are as many as there are values')
{ const f = { format: 'bento/dash', version: 1, docId: 'f', title: 'f', sheets: [{ id: 's', name: 'S', kind: 'table', steps: [], rids: [[1, 60_000]], columns: [{ id: 'a', name: 'A', type: 'number', formula: '1+1' }], data: {} }] }, r = parseDoc(JSON.stringify(f)) as Any; eq([r.repairs, r.doc.sheets[0].rids], [[], [[1, 60_000]]], 'sixty thousand rows of a formula column only are sound') }
  for (const [what, x] of [['a word for a number', [[1, 'two']]], ['nothing for it', [[1, null]]], ['no runs', [1, 2]], ['less than nothing', [[1, -3]]], ['one good and one not', [[1, 1], [2, '1 row']]]] as const) { const e = read((d) => { sheet(d, 'd').rids = x }); eq([e.said, sheet(e.d, 'd').rids], [['sheets.1.rids'], [[1, 4]]], `the rows are counted by ${what}: as many as there are values, and that is said`) }
  eq(sheet(read((d) => { delete sheet(d, 'd').rids }).d, 'd').rids, [[1, 4]], 'and so many without a list of rows')
  const bare = read((d) => { sheet(d, 'd').columns[1].id = ['x'] }), b = sheet(bare.d, 'd').columns[1]
  eq([bare.said, b], [['sheets.1.columns.1.id'], { ...full.columns[1], id: b.id }], 'an entry whose id is no word gets a new one, and nobody else\'s values')
  const num = read((d) => { const s = sheet(d, 'd'); s.columns[1].id = 7; s.data['7'] = s.data.n; delete s.data.n }), c = sheet(num.d, 'd')
  eq([c.columns.at(-1).id, c.data['7'].v], ['7', full.data.n.v], 'a number for an id: its values have a column')
}

console.log('\na sheet without its kind')
{
  const r = read((d) => { for (const s of d.sheets) s.kind = { a: 1 } }), was = (fullDoc() as Any).sheets.map((s: Any) => s.kind)
  eq([r.said, r.d.sheets.map((s: Any) => s.kind)], [was.map((_: Any, i: number) => `sheets.${i}.kind`), was], 'is told by what it has')
  eq(read((d) => { d.sheets[1] = 'x' }).said, ['sheets.1'], 'a sheet that is a word is named')
}

console.log('\nopened, saved, and opened again')
{
  const r = read((d) => { d.title = { a: 1 }; d.later = { x: [1] }; const s = sheet(d, 'd'); s.later = 'y'; s.columns[1].type = 'later'; s.columns[1].laterOption = { z: 1 }; d.sheets.push({ id: 'l', name: 'L', kind: 'later', parts: [1, { a: 2 }] }) })
  const again = parseDoc(JSON.stringify(r.d)) as Any, s = sheet(again.doc, 'd')
  eq([r.said, (again.repairs ?? []).filter((x: Any) => x.what === 'damaged')], [['title'], []], 'what is left out is said the first time, and there is nothing more to say')
  eq([again.doc.later, s.later, s.columns[1].type, s.columns[1].laterOption, sheet(again.doc, 'l')], [{ x: [1] }, 'y', 'later', { z: 1 }, { id: 'l', name: 'L', kind: 'later', parts: [1, { a: 2 }] }], 'fields, types and whole sheets of a later version are in the saved file as they were')
}

console.log('\ncells and names')
{
  const r = read((d) => { Object.assign(d.sheets[0].cells, { K1: 5, K2: 'text', K3: [1], K4: { v: 1, format: 7 }, K5: null }) }), c = r.d.sheets[0].cells
  eq([r.said, c.K1, c.K2, c.K3, c.K4, 'K5' in c], [['sheets.0.cells.K3', 'sheets.0.cells.K4.format'], { v: 5 }, { v: 'text' }, undefined, { v: 1 }, false], 'a bare value is a cell; what is none is named')
  eq(read((d) => { delete d.sheets[0].name; d.sheets[1].name = 'Sheet 1' }).d.sheets.slice(0, 2).map((x: Any) => x.name), ['Sheet 2', 'Sheet 1'], 'a sheet without a name gets one that nobody has')
  eq([read((d) => { d.title = 2025 }).said, read((d) => { d.title = 2025 }).d.title, read((d) => { delete d.title }).d.title], [[], '2025', ''], 'a number for a title is that number; no title is an empty one')
  const n = read((d) => { const c = sheet(d, 'd').comments; c[0].replies = ['a word', 7]; c.push('note') }), c2 = sheet(n.d, 'd').comments
  eq([n.said, c2[0].replies.map((x: Any) => x.text), c2.at(-1).text], [['sheets.1.comments.0.replies.1'], ['a word'], 'note'], 'a bare text among the comments or replies is one that says that')
}

console.log('\na sheet of a later kind')
{
  const l = { id: 'l', name: 'L', kind: 'timeline', cells: [1, 2], totals: 3, comments: { a: 1 }, columns: ['a', 'b'], data: { a: 1 } }, r = read((d) => { d.sheets.push(l) })
  eq([r.said, sheet(r.d, 'l')], [[], l], 'is held as it is, whatever is in it')
}

console.log('\nwhat was changed is known, in every place of the format')
{
  const { formsOf, named, places, replaced } = await import('./lib/values-walk.mjs'), { leftOut } = await import('../dash/src/sound.ts')
  const all = places(fullDoc(), ['format', 'version', 'docId', 'sheets']), unsaid: string[] = []
  let n = 0, asked = 0
  for (const [form, v] of Object.entries(formsOf('x'))) for (const p of all) {
    const d = JSON.parse(JSON.stringify(replaced(fullDoc(), [p], v))), was = JSON.stringify(d), left = makeSound(d); n++
    if (left) asked++
    if ((left !== null) !== (JSON.stringify(d) !== was)) unsaid.push(`${named(p)}, ${form}`)
  }
  eq(unsaid.slice(0, 5), [], `${n} files with one value each: whether anything was changed is told truly for each (${asked} were)`)
  const d = fullDoc() as Any; d.story = 'x'; d.collab = { room: 'r', sync: { v: 5 } }
  const shut = parseDoc(JSON.stringify(d)) as Any
  eq([shut.frozen, shut.repairs.map((r: Any) => r.id)], ['shared', ['story']], 'shared, with a sync state, and changed: it is only shown')
  delete d.collab.sync; eq((parseDoc(JSON.stringify(d)) as Any).frozen, undefined, 'without a state there is nothing it could lose')
  d.story = undefined; d.collab.sync = { v: 5 }; eq([(parseDoc(JSON.stringify(d)) as Any).frozen, leftOut((parseDoc(JSON.stringify(d)) as Any).doc)], [undefined, null], 'and with a state and no damage it opens as ever')
}

console.log('\nchanged in another way')
{
  const { leftOut } = await import('../dash/src/sound.ts'), of = (change: (d: Any) => void): unknown => { const d = fullDoc() as Any; change(d); return leftOut((parseDoc(JSON.stringify(d)) as Any).doc) }
  eq([of((d) => { sheet(d, 'd').columns[1].id = 'a"b' }), of((d) => { d.sheets[1].id = d.sheets[0].id }), of(() => undefined), of((d) => { delete d.docId }), of((d) => { delete d.title; d.sheets[0].cells.K1 = 5 })], [[], [], null, null, null], 'an id that had to be another one counts as changed, too; one that was only given does not, nor a bare value that is a cell now')
}

console.log('\nour own words only')
eq(['constructor', 'toString', '__proto__', 'valueOf'].flatMap((w) => [TYPE_LABEL, AGG_SHORT, AGG_WORD].map((t) => (t as Any)[w] === undefined)).every(Boolean), true, 'the word of every object is no type and no total of ours')

console.log('\na file of a later version')
{
  const { fileCopy, savingFor } = await import('../dash/src/saving.ts'), d = fullDoc() as Any; d.policy = 'later'; d.chart.binding.series = 'x'; d.title = { a: 1 }; d.views[0].tiles = 'x'
  const r = parseDoc(JSON.stringify(d)) as Any
  const store = { doc: r.doc } as Any; savingFor(store).letter = JSON.stringify(d)
  eq([r.repairs, typeof r.doc.title, r.doc.views[0].tiles, fileCopy(store)], [[], 'string', [], d], 'is shown without what does not fit, and is saved to the letter as it was')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
