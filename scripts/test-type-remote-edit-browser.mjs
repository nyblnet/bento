#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type: writing while somebody else writes. Real keys, in two windows of one file.
//   npm run build:single --prefix type && node scripts/test-type-remote-edit-browser.mjs
//
// The fault this holds: every edit by the other person redrew the page, my cursor went
// to the first letter of the document, and what I typed next landed there. So each row
// asks one thing of the text, in BOTH windows: is every letter there once, in the order
// it was typed, in the paragraph where the cursor was?
//
// The two windows share one origin, so they sync over the same-machine channel; no
// relay, no network. Longer cases are in test-type-remote-edit-more-browser.mjs.
import { openPair, rig } from './lib/type-pair.mjs'

const { ok, done, run } = rig()
const { A, B, close, errors, para, body, put, sel, same, hold, release, flush, settle } = await openPair([
  ...['above', 'one', 'two', 'three', 'four', 'gone', 'sugg'].map((x) => ({ id: x, text: `Paragraph ${x} has some words in it.` })),
])
const text = async (p, id) => (await body(p)).find((b) => b.id === id)?.text
const both = async (id) => { await settle(); return [await text(A, id), await text(B, id)] }
/** Type `s`, with pauses that are never even. */
const type = async (p, s, seed = 3) => { for (let i = 0; i < s.length; i++) { await p.keyboard.type(s[i]); await p.waitForTimeout((seed * (i + 5) * 37) % 55) } }

await run('different paragraphs, taking turns', async () => {
  await put(A, 'one', 9); await put(B, 'three', 9)
  await type(A, 'abc'); await settle()
  const c = await sel(B)
  ok(c.id === 'three' && c.at === 9 && c.focused, `their edit leaves my cursor where it was (${c.id}:${c.at})`)
  await type(B, 'xyz'); await settle(); await type(A, 'def'); await settle(); await type(B, 'uvw')
  const one = await both('one'), three = await both('three')
  ok(one.every((t) => t === 'Paragraphabcdef one has some words in it.'), `every letter of theirs, in order, in their paragraph (${one[0]})`)
  ok(three.every((t) => t === 'Paragraphxyzuvw three has some words in it.'), `every letter of mine, in order, in mine (${three[0]})`)
})

await run('both at once', async () => {
  await put(A, 'two', 9); await put(B, 'four', 9)
  await Promise.all([type(A, 'abcdefghijklmnopqrst', 3), type(B, 'ABCDEFGHIJKLMNOPQRST', 7)])
  const two = await both('two'), four = await both('four'), first = await both('above')
  ok(two.every((t) => t === 'Paragraphabcdefghijklmnopqrst two has some words in it.'), `20 letters of the one (${two[1].slice(0, 34)})`)
  ok(four.every((t) => t === 'ParagraphABCDEFGHIJKLMNOPQRST four has some words in it.'), `20 letters of the other (${four[0].slice(0, 34)})`)
  ok(first.every((t) => t === 'Paragraph above has some words in it.'), 'and none at the top of the document')
})

await run('the same paragraph', async () => {
  await put(A, 'above', 9); await put(B, 'above', 37)
  await Promise.all([type(A, 'abcdefghij', 5), type(B, 'KLMNOPQRST', 9)])
  const t = await both('above')
  ok(t.every((x) => x === 'Paragraphabcdefghij above has some words in it.KLMNOPQRST'), `each where they were (${t[1]})`)
  await put(A, 'one', 0); await put(B, 'one', 0)
  await Promise.all([type(A, 'abcdefghij', 5), type(B, 'KLMNOPQRST', 9)])
  const u = await both('one'), s = u[0].slice(0, 20)
  ok(u[0] === u[1] && s.replace(/[A-Z]/g, '') === 'abcdefghij' && s.replace(/[a-z]/g, '') === 'KLMNOPQRST', `the same spot: both words whole and in order (${s})`)
})

await run('paragraphs made and removed above me', async () => {
  await put(A, 'above', 0); await put(B, 'four', 9)
  const go = (async () => { for (let i = 0; i < 4; i++) { await A.keyboard.press('Enter'); await A.waitForTimeout(60); await A.keyboard.press('Backspace'); await A.waitForTimeout(40) } await A.keyboard.press('Enter') })()
  await Promise.all([go, type(B, 'abcdefghijklmnop', 11)])
  const t = await both('four')
  ok(t.every((x) => x.startsWith('Paragraphabcdefghijklmnop')), `my line is whole (${t[1].slice(0, 30)})`)
  ok(await same(), 'and both windows hold the same document')
})

await run('my paragraph split, then joined again', async () => {
  const at = (await text(B, 'three')).length - 6
  await put(A, 'three', 15); await put(B, 'three', at)
  await A.keyboard.press('Enter'); await settle()
  let c = await sel(B)
  ok(c.id !== 'three' && c.at === at - 15, `split before me: my cursor went with the words around it (${c.id === 'three' ? 'three' : 'the new one'}:${c.at})`)
  await type(B, 'abc'); await settle()
  await put(A, c.id, 0); await A.keyboard.press('Backspace'); await settle()
  c = await sel(B)
  ok(c.id === 'three' && c.at === at + 3, `joined again: and came back with them (${c.id}:${c.at})`)
  await type(B, 'def')
  const t = await both('three')
  ok(t.every((x) => x === 'Paragraphxyzuvw three has some words abcdefin it.'), `nothing I typed went astray (${t[0]})`)
})

await run('undo', async () => {
  await put(A, 'two', 0); await type(A, 'mine '); await settle()
  await put(B, 'two', (await text(B, 'two')).length); await type(B, ' theirs'); await settle()
  await A.keyboard.press('ControlOrMeta+z')
  const t = await both('two')
  ok(t.every((x) => x.endsWith(' theirs') && !x.startsWith('mine')), `takes back what I typed, and not what they did (${t[0]})`)
})

// On a busy machine `selectionchange` comes only after several letters. Held back here altogether.
await run('typed before the page is told where the cursor is', async () => {
  const late = (on) => B.evaluate((on) => { window.__eat = on ? 'selectionchange' : '' }, on)
  await put(B, 'one', 0); await B.waitForTimeout(100); await late(true)
  await put(B, 'gone', 9); await B.keyboard.type(' KEEPME'); await settle()
  await A.evaluate(() => { window.bento.store.commit((d) => { d.body = d.body.filter((b) => b.id !== 'gone') }); window.bento.editor.render() }); await settle()
  const kept = await Promise.all([A, B].map(async (p) => (await body(p)).filter((b) => b.text.includes('KEEPME')).length))
  ok(kept.join() === '1,1', `the paragraph is deleted by the other: what I had just typed in it stays (${kept})`)

  for (const p of [A, B]) await p.evaluate(() => { window.bento.store.commit((d) => { d.track = true }) })
  await late(false); await put(B, 'one', 0); await settle(); await late(true)
  await put(A, 'sugg', 9); await put(B, 'sugg', 36); await hold(A); await hold(B)
  await B.keyboard.type('XYZ'); await flush(B)
  for (const c of 'abcde') { await A.keyboard.type(c); await flush(A) } // theirs is the later value, made without my letters
  await release(A); await release(B); await settle(); await A.waitForTimeout(400); await settle()
  const marked = await Promise.all([A, B].map(async (p) => { const b = (await body(p)).find((x) => x.id === 'sugg'); return (b.marks ?? []).map((m) => `${m.t} ${b.text.slice(m.from, m.to)}`).join(', ') }))
  ok(marked.every((x) => x === 'ins abcde, ins XYZ'), `both suggesting in one paragraph: every letter is marked, mine too (${[...new Set(marked)].join(' / ')})`)
  await late(false)
})

ok(errors.length === 0, `no page errors (${errors.join('; ')})`)
await close(); void para
done()
