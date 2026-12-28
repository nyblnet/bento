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
const { A, B, close, errors, para, body, put, sel, same, hold, release, flush, settle, context } = await openPair([
  ...['above', 'one', 'two', 'three', 'four', 'gone', 'pasted', 'over1', 'over2', 'halves', 'lines', 'before', 'ime', 'ime2', 'ime3', 'sugg'].map((x) => ({ id: x, text: `Paragraph ${x} has some words in it.` })),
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
  const remove = (id) => A.evaluate((id) => { window.bento.store.commit((d) => { d.body = d.body.filter((b) => b.id !== id) }); window.bento.editor.render() }, id)
  /** What is there of `word`, in both windows, once the paragraph it was written in is deleted. */
  const left = async (id, word) => {
    await settle(); await remove(id); await settle()
    const now = await Promise.all([A, B].map(body))
    return now.some((x) => x.some((b) => b.id === id)) ? 'not deleted' : now.map((x) => x.filter((b) => b.text.includes(word)).length).join()
  }
  const paste = (t) => B.evaluate((t) => { const d = new DataTransfer(); d.setData('text/plain', t); document.querySelector('#paper').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })) }, t)
  const holding = async (word) => (await body(A)).find((b) => b.text.includes(word)).id
  await put(B, 'gone', 9); await B.keyboard.type(' KEEPME')
  let kept = await left('gone', 'KEEPME')
  ok(kept === '1,1', `the paragraph is deleted by the other: what I had just typed in it stays (${kept})`)
  await put(B, 'pasted', 9)
  await paste(' PASTED')
  await flush(B); await B.keyboard.type(' typed')
  kept = await left('pasted', 'PASTED typed')
  ok(kept === '1,1', `and what I pasted there, with what I typed after it (${kept})`)
  await put(B, 'lines', 9); await paste(' LINE1\nLINE2\nLINE3'); await settle()
  kept = await left(await holding('LINE3'), 'LINE3')
  ok(kept === '1,1', `of several paragraphs pasted, the one my cursor is in (${kept})`)
  await put(B, 'before', 9); await paste(' SPLIT'); await settle()
  await put(A, 'before', 9); await A.keyboard.press('Enter'); await settle()
  kept = await left(await holding('SPLIT'), 'SPLIT')
  ok(kept === '1,1', `what I pasted, when the other one pressed Enter just before it (${kept})`)
  await B.evaluate(() => { const at = (id) => { const e = document.querySelector(`[data-id="${id}"]`); return [document.createTreeWalker(e, NodeFilter.SHOW_TEXT).nextNode(), 9] }; getSelection().setBaseAndExtent(...at('over1'), ...at('over2')) })
  await B.keyboard.type('W'); await flush(B); await B.keyboard.type('ORD')
  kept = await left('over1', 'WORD')
  ok(kept === '1,1', `and what I typed over a selection from one paragraph into the next, from the first letter (${kept})`)
  // the cursor moves within the paragraph, and the other one splits it before that and deletes the second half
  await put(B, 'halves', 0); await late(false); await B.keyboard.press('ArrowRight'); await B.waitForTimeout(100); await late(true)
  await put(B, 'halves', 28); await B.keyboard.type(' HALF'); await settle()
  await put(A, 'halves', 12); await A.keyboard.press('Enter'); await settle()
  const half = await holding('HALF')
  kept = half === 'halves' ? 'not split' : await left(half, 'HALF')
  ok(kept === '1,1', `the half I typed in is split off and deleted: it stays, too (${kept})`)
  await late(false)

  // the page stands still while a character is composed, and is behind the document
  const ime = await context.newCDPSession(B)
  const compose = async (t) => { await ime.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length }); await B.waitForTimeout(40); await flush(B) }
  await put(B, 'ime', 9); await B.waitForTimeout(100); await B.keyboard.type(' FIRST'); await settle()
  await compose('k'); await compose('ka')
  await put(A, 'ime', (await text(A, 'ime')).indexOf('FIRSTka') + 7); await A.keyboard.press('Enter'); await flush(A)
  for (const t of ['kan', 'kanj', 'kanji']) await compose(t)
  await remove('ime'); await flush(A); await ime.send('Input.insertText', { text: 'kanji' })
  kept = await left('ime', 'FIRSTkanji')
  ok(kept === '1,1', `composing where the other one pressed Enter: all I wrote there stays when it is deleted (${kept})`)
  // the Enter is inside what I compose, I go on after it, and a conversion changes only its beginning
  await put(B, 'ime3', 9); await B.waitForTimeout(100); await compose('kyouwa')
  await put(A, 'ime3', 13); await A.keyboard.press('Enter'); await flush(A)
  for (const t of ['kyouwaTAIL', 'kyouwaTAILED', 'KyouwaTAILED']) await compose(t)
  const tail = await holding('TAILED')
  await remove(tail); await flush(A); await ime.send('Input.insertText', { text: 'KyouwaTAILED' })
  kept = tail === 'ime3' ? 'not split' : await left(tail, 'TAILED')
  ok(kept === '1,1', `and what I composed after their Enter, when its beginning is converted (${kept})`)

  for (const p of [A, B]) await p.evaluate(() => { window.bento.store.commit((d) => { d.track = true }) })
  await late(false); await put(B, 'one', 0); await settle(); await late(true)
  await put(B, 'ime2', 9); for (const t of ['n', 'ne', 'new']) await compose(t)
  await ime.send('Input.insertText', { text: 'newword' })
  kept = await left('ime2', 'newword')
  ok(kept === '1,1', `composed as the first thing in a paragraph, suggesting: it stays as well (${kept})`)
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
