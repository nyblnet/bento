#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A damaged value costs that value, never the space (spaces/src/sound.ts), in node: what is left out, that it is named,
// and that a sound file and a file of a later version are read as they are.
//
//   node scripts/test-spaces.mjs sound
import { parseDoc } from '../spaces/src/model.ts'
import { fullDoc } from './lib/spaces-full-doc.mjs'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const read = (d: unknown): any => parseDoc(JSON.stringify(d))
const S = (x: unknown): string => JSON.stringify(x)
const at = (d: any, path: string): any => path.split('.').reduce((o, k) => o?.[k], d)
const put = (path: string, v: unknown): any => { const d = fullDoc() as any, p = path.split('.'), k = p.pop()!; (p.length ? at(d, p.join('.')) : d)[k] = v; return d }

const plain = read(fullDoc())
ok(plain.ok && !plain.left && !plain.repaired.length, 'a sound space with every field: nothing left out')

// each: where, what stands there, what it is afterwards
const cases: Array<[string, unknown, unknown]> = [
  ['pages.0.blocks.0.html', { a: 1 }, undefined], ['pages.0.blocks.0.html', ['x'], undefined], ['pages.0.blocks.0.html', 5, '5'],
  ['pages.0.blocks.0.comments', { length: 'x' }, undefined], ['pages.0.blocks.0.comments', 5, undefined], ['pages.0.blocks.0.comments.0.replies', 'x', undefined],
  ['pages.0.comments', 5, undefined], ['pages.0.icon', ['x'], undefined], ['pages.0.title', { a: 1 }, 'Untitled'], ['fonts', 'x', undefined],
  ['fields', 'x', undefined], ['fields.0.options', 'x', undefined], ['fields.0.options.1.label', ['x'], undefined], ['assets.pic', 5, '5'], ['types.task.fields', {}, undefined],
  ['templates', 5, undefined], ['templates.0.icon', {}, undefined], ['templates.0.blocks.0.html', {}, undefined], ['footnotes.1', [1], undefined],
]
const bad = cases.filter(([path, v, want]) => {
  const r = read(put(path, v))
  return !r.ok || S(at(r.doc, path)) !== S(want) || (typeof v === 'number' && want === String(v) ? !!r.left : r.left?.length !== 1 || r.left[0].at !== path)
})
ok(!bad.length, `${cases.length} damaged values: each is left out, or written out as text, and named with its place${bad.length ? `: not ${S(bad)} ${S(read(put(bad[0][0], bad[0][1])).left)}` : ''}`)
{
  const d = put('pages.0.blocks.0.comments', [null, { id: 'c', author: 'A', at: '', text: 'stays' }, 'x']), r = read(d)
  ok(S(r.left.map((l: any) => l.at)) === '["pages.0.blocks.0.comments.0","pages.0.blocks.0.comments.2"]' && r.doc.pages[0].blocks[0].comments.length === 1, 'of a list, only the entries that are none')
  const p = read(put('pages.0.blocks', 'x'))
  ok(p.left.length === 1 && p.doc.pages.length === plain.doc.pages.length && p.doc.pages[0].title === 'Home', 'a page whose lines are damaged keeps its place and its name')
  const m = read(put('pages.1', 5))
  ok(m.ok && m.left[0].at === 'pages.1' && m.doc.pages.length === plain.doc.pages.length && m.doc.pages[2].id === 'work', 'a page that is none leaves an empty one: the others stay where they are')
  const rest = read(put('pages.0.blocks.0.html', {}))
  const without = (x: any): string => S({ ...x, pages: x.pages.map((pg: any, i: number) => (i ? pg : { ...pg, blocks: pg.blocks.slice(1) })) })
  ok(without(rest.doc) === without(plain.doc), 'and everything else is exactly as it was')
  const words = put('pages.0.blocks.0.type', 'kind-of-2031') as any; words.pages[2].blocks[0].layout = 'spiral'; words.something = { new: [1] }
  const w = read(words)
  ok(!w.left && w.doc.pages[0].blocks[0].type === 'kind-of-2031' && w.doc.pages[2].blocks[0].layout === 'spiral' && S(w.doc.something) === '{"new":[1]}', 'words and fields of a later build are no damage')
  const l = read({ ...put('pages.0.blocks.0.html', { new: 1 }), policy: 'later' })
  ok(l.frozen === 'policy' && l.left.length === 1, 'a file of a later version opens too, and the place is named')
  const n = read(put('pages.0.blocks.0.html', null))
  ok(!n.left && !('html' in n.doc.pages[0].blocks[0]), 'nothing at all, written as null, is no damage')
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
