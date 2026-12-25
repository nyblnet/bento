#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type: what somebody else's edit must not interrupt.
//   npm run build:single --prefix type && node scripts/test-type-remote-edit-more-browser.mjs
//
// The plain cases (two people typing) are in test-type-remote-edit-browser.mjs, in the
// fast tier. Here: composing a character, dragging a selection, an open menu, dialog,
// footnote or comment, a table cell, suggesting, find, a paragraph deleted under the
// person typing in it, the place on the screen, and what it costs in 100 pages.
import { openPair, rig } from './lib/type-pair.mjs'

const { ok, done, run } = rig()
const cell = (id, n, text = '') => ({ id, kind: 'cell', text, cell: { table: 't1', cols: 2, ...(n < 2 ? { head: true } : {}) } })
const words = (id) => ({ id, text: `Paragraph ${id} has some words in it.` })
const { A, B, open, context, close, errors, body, put, sel, same, drawn, hold, release, flush, settle } = await openPair([
  ...['above', 'ime', 'drag', 'menu', 'note', 'cmt'].map(words),
  { id: 'list1', kind: 'ul', text: 'first item' }, { id: 'list2', kind: 'ul', text: 'second item' }, { id: 'list3', kind: 'ul', level: 1, text: 'a deeper item' },
  cell('c1', 0, 'Item'), cell('c2', 1, 'Price'), cell('c3', 2), cell('c4', 3),
  ...['gone', 'gone2', 'sugg', 'find', 'last'].map(words),
])
const text = async (p, id) => (await body(p)).find((b) => b.id === id)?.text.replace(/\u00a0/g, ' ')
const both = async (id) => { await settle(); return [await text(A, id), await text(B, id)] }
const type = async (p, s, seed = 3) => { for (let i = 0; i < s.length; i++) { await p.keyboard.type(s[i]); await p.waitForTimeout((seed * (i + 5) * 37) % 45) } }
const row = async (p, label) => { await p.click('#mark'); await p.locator('#fileMenu button', { hasText: label }).first().click() }

const make = async (id, text, more = {}) => { await A.evaluate((b) => { window.bento.store.commit((d) => { d.body.push(b) }); window.bento.editor.render() }, { id, kind: 'para', text, ...more }); await settle() }
const remove = (p, id) => p.evaluate((id) => { window.bento.store.commit((d) => { d.body = d.body.filter((b) => b.id !== id) }); window.bento.editor.render() }, id)

await run('composing a character', async () => {
  const ime = await context.newCDPSession(B)
  await put(A, 'ime', 0); await put(B, 'ime', 9)
  await B.evaluate(() => { window.ends = 0; document.querySelector('#paper').addEventListener('compositionend', () => { window.ends++ }) })
  await ime.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 })
  await type(A, 'abc'); await A.waitForTimeout(250)
  await ime.send('Input.imeSetComposition', { text: 'にほ', selectionStart: 2, selectionEnd: 2 })
  await put(A, 'above', 0); await A.keyboard.press('Enter'); await A.waitForTimeout(250)
  await ime.send('Input.imeSetComposition', { text: 'にほん', selectionStart: 3, selectionEnd: 3 })
  await A.waitForTimeout(200)
  const during = await B.evaluate(() => ({ ends: window.ends, held: window.bento.doc.body.find((b) => b.id === 'ime').text }))
  ok(during.ends === 0, `their typing in the same paragraph, and a new one above, do not end it (${during.ends} ends)`)
  ok(during.held.startsWith('abcParagraphにほん ime'), `the document has both meanwhile (${during.held.slice(0, 22)})`)
  await ime.send('Input.insertText', { text: '日本' })
  await B.waitForTimeout(150); await type(B, 'xy')
  const t = await both('ime')
  ok(t.every((x) => x === 'abcParagraph日本xy ime has some words in it.'), `the word is written once, and typing goes on after it (${t[0]})`)
  ok(await same(), 'both windows show what they hold')
})

await run('dragging a selection', async () => {
  const at = async (id, n) => B.evaluate(({ id, n }) => { const e = document.querySelector(`[data-id="${id}"]`), r = document.createRange(); r.setStart(e.firstChild, n); const b = r.getBoundingClientRect(); return { x: b.left, y: b.top + b.height / 2 } }, { id, n })
  const from = await at('drag', 10), to = await at('drag', 24)
  await B.mouse.move(from.x, from.y); await B.mouse.down(); await B.mouse.move((from.x + to.x) / 2, to.y)
  await put(A, 'drag', 0); await type(A, 'abc'); await put(A, 'drag', 41); await type(A, '!'); await A.waitForTimeout(250)
  await B.mouse.move(to.x, to.y); await B.mouse.up(); await B.waitForTimeout(200)
  const s = await B.evaluate(() => getSelection().toString())
  ok(s === 'drag has some ', `the drag goes on, over the words it was drawn over (“${s}”)`)
  await B.keyboard.type('Z')
  const t = await both('drag')
  ok(t.every((x) => x === 'abcParagraph Zwords in it.!'), `and they are what is typed over (${t[0]})`)
})

await run('an end that is never told', async () => {
  const shows = () => B.evaluate(() => document.querySelector('[data-id="drag"]').textContent.replace(/\u00a0/g, ' '))
  const p = await B.evaluate(() => { const r = document.querySelector('[data-id="drag"]').getBoundingClientRect(); return { x: r.left + 40, y: r.top + 8 } })
  await B.evaluate(() => { window.__eat = 'mouseup' })
  await B.mouse.move(p.x, p.y); await B.mouse.down(); await B.mouse.up()
  await put(A, 'drag', 0); await type(A, 'one '); await A.waitForTimeout(250)
  await B.mouse.move(p.x + 30, p.y + 2); await B.waitForTimeout(150)
  ok((await shows()).startsWith('one '), 'the button let go outside the window: the page follows again when the mouse comes back')
  await B.evaluate(() => { window.__eat = 'compositionend' })
  const ime = await context.newCDPSession(B)
  await put(B, 'drag', 6); await ime.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 })
  ok((await shows()).includes('に'), 'what I compose is on the page as I type it')
  await ime.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
  await put(A, 'drag', 0); await type(A, 'two '); await A.waitForTimeout(250)
  await B.keyboard.press('Shift'); await B.waitForTimeout(150)
  ok((await shows()).startsWith('two one ') && await same(), 'a composition given up: it follows again with the next key')
  await B.evaluate(() => { window.__eat = '' })
})

await run('a selection', async () => {
  await put(B, 'menu', 10, 14)
  await put(A, 'menu', 0); await type(A, 'abc'); await put(A, 'above', 0); await A.keyboard.press('Enter'); await settle()
  const s = await B.evaluate(() => getSelection().toString())
  ok(s === 'menu', `stays over the same words (“${s}”)`)
  await put(A, 'menu', (await text(A, 'menu')).indexOf('menu')); await type(A, 'q '); await settle()
  ok(await B.evaluate(() => getSelection().toString()) === 'menu', 'and does not take in what they type right before it')
  await B.evaluate(() => { const at = (id, n) => { const w = document.createTreeWalker(document.querySelector(`[data-id="${id}"]`), NodeFilter.SHOW_TEXT); return [w.nextNode(), n] }; getSelection().setBaseAndExtent(...at('note', 9), ...at('menu', 15)) })
  await put(A, 'menu', 0); await type(A, 'de'); await settle()
  const back = await B.evaluate(() => { const g = getSelection(); return { s: g.toString(), up: !!(g.anchorNode.compareDocumentPosition(g.focusNode) & Node.DOCUMENT_POSITION_PRECEDING) } })
  ok(back.up && /^menu has some words in it\.\s+Paragraph$/.test(back.s), `one made upwards across paragraphs too, still upwards (${JSON.stringify(back.s)})`)
})

await run('an open menu and a dialog', async () => {
  { const i = (await text(B, 'menu')).indexOf('menu'); await put(B, 'menu', i, i + 4) }
  const w = await B.evaluate(() => getSelection().toString())
  await B.click('#mark')
  await put(A, 'menu', 0); await type(A, 'fg'); await settle()
  ok(await B.locator('#fileMenu').isVisible(), 'the File menu stays open')
  await B.click('#mark'); await B.waitForTimeout(100)
  ok(await B.evaluate(() => getSelection().toString()) === w, `and closes on the same selection (“${w}”)`)
  await B.keyboard.press('ControlOrMeta+k')
  const field = B.locator('.t-link-pop input, .t-pop input').first()
  await field.fill('example.com')
  await put(A, 'menu', 0); await type(A, 'hi'); await put(A, 'above', 0); await A.keyboard.press('Enter'); await settle()
  ok(await field.isVisible() && await field.inputValue() === 'example.com', 'a link being typed stays, and keeps what was typed')
  await field.press('Enter'); await settle()
  const b = (await body(B)).find((x) => x.id === 'menu'), m = b.marks?.find((x) => x.href)
  ok(m && b.text.slice(m.from, m.to) === w, `and goes on the words it was meant for (“${m && b.text.slice(m.from, m.to)}”)`)
})

await run('a footnote', async () => {
  await put(B, 'note', 14)
  await B.keyboard.press('ControlOrMeta+Alt+f')
  await B.locator('.t-fn-text').fill('the source')
  await put(A, 'note', 0); await type(A, 'abc'); await settle()
  ok(await B.locator('.t-fn-text').inputValue() === 'the source', 'being written, stays open')
  await B.locator('.t-fn-text').press('Enter'); await settle()
  const b = (await body(A)).find((x) => x.id === 'note')
  ok(b.notes?.[0]?.at === 17, `and its mark goes after the same word (${b.notes?.[0]?.at})`)
  await put(A, 'note', 0); await type(A, 'x'); await settle()
  const c = await sel(B)
  ok(c.id === 'note' && c.at === 18, `the cursor stays beside it (${c.id}:${c.at})`)
})

await run('a header', async () => {
  await put(B, 'note', 5)
  await row(B, 'Header & footer')
  const f = B.locator('.t-dlg input[type=text], .t-overlay input[type=text]').first()
  await f.fill('Draft'); await put(A, 'note', 0); await type(A, 'z'); await settle()
  ok(await f.inputValue() === 'Draft' && await f.evaluate((e) => e === document.activeElement), 'being written, keeps its words and the focus')
  await B.keyboard.press('Escape')
})

await run('a comment', async () => {
  await put(B, 'cmt', 10, 13)
  await B.keyboard.press('ControlOrMeta+Shift+m')
  const box = B.locator('.t-cmt-composer textarea')
  await box.fill('is this right?')
  await put(A, 'cmt', 0); await type(A, 'abc'); await settle()
  ok(await box.inputValue() === 'is this right?' && await B.evaluate(() => document.activeElement.tagName) === 'TEXTAREA', 'being written, keeps its words and the focus')
  await box.press('ControlOrMeta+Enter'); await settle()
  const c = Object.values(await A.evaluate(() => window.bento.doc.comments))[0]
  ok(c?.quote === 'cmt', `and lands on its words (“${c?.quote}”)`)
})

await run('a table cell and a list', async () => {
  await put(B, 'c3', 0); await put(A, 'c1', 4)
  await Promise.all([type(B, 'Support', 5), type(A, 's and more', 7)])
  await B.keyboard.press('Tab'); await type(B, '100')
  const t = [await both('c1'), await both('c3'), await both('c4')].flat()
  ok(t.join('|') === 'Items and more|Items and more|Support|Support|100|100', `each cell has its own (${t.join('|')})`)
  await put(B, 'list3', 1); await put(A, 'list1', 10)
  await A.keyboard.press('Enter'); await type(A, 'between'); await type(B, 'bc'); await settle(); await type(B, 'd')
  const l = await both('list3')
  ok(l.every((x) => x === 'abcd deeper item') && await same(), `an item made above mine does not move me (${l[0]})`)
  const nested = await B.evaluate(() => document.querySelectorAll('#paper > ul').length + '/' + document.querySelectorAll('#paper ul ul').length)
  ok(nested === '1/1', `and the list is still one list (${nested})`)
})

await run('the paragraph I am in is deleted', async () => {
  await put(B, 'gone', 9); await type(B, ' KEEPME'); await settle()
  await remove(A, 'gone'); await settle()
  let c = await sel(B), b = (await body(B)).find((x) => x.id === c.id)
  ok(b?.text.trim() === 'KEEPME', `what I typed there stays, as a paragraph (“${b?.text}”)`)
  ok(/What you typed is kept/.test(await B.evaluate(() => document.body.innerText)), 'and a message says so')
  await type(B, ' too')
  ok((await both(c.id)).every((x) => x?.trim() === 'KEEPME too') && await same(), 'typing goes on in it, in both windows')
  await put(B, 'gone2', 5); await remove(A, 'gone2'); await settle()
  c = await sel(B); b = (await body(B)).find((x) => x.id === c.id)
  ok(b && c.at === b.text.length && !(await body(B)).some((x) => x.text.includes('gone2')) && c.focused, `where I typed nothing it goes, and my cursor waits at the end of the one before (${c.id}:${c.at})`)
})

await run('two people in a paragraph a third deletes', async () => {
  const C = await open(); await C.waitForFunction(() => window.bento.sync.peers().length > 1, null, { timeout: 10000 })
  await A.evaluate(() => { window.bento.store.commit((d) => { d.body.push({ id: 'trio', kind: 'para', text: 'Old words.' }) }); window.bento.editor.render() }); await settle(); await C.waitForTimeout(200)
  await put(A, 'trio', 0); await put(B, 'trio', 10)
  await Promise.all([type(A, 'alpha', 5), type(B, 'OMEGA', 7)]); await settle(); await C.waitForTimeout(200)
  await C.evaluate(() => { window.bento.store.commit((d) => { d.body = d.body.filter((b) => b.id !== 'trio') }); window.bento.editor.render(); window.bento.sync.flush() })
  await A.waitForTimeout(500); await settle(); await C.waitForTimeout(300)
  const at = await sel(A), bt = await sel(B)
  await Promise.all([type(A, 'x', 3), type(B, 'Y', 3)]); await settle(); await C.waitForTimeout(300)
  const all = (await Promise.all([A, B, C].map(body))).map((l) => l.map((b) => b.text).join('|'))
  ok(new Set(all).size === 1 && all[0].split('alphax').length === 2 && all[0].split('OMEGAY').length === 2 && !all[0].includes('Old words'), `each keeps what they typed, once, for everybody (${all[0].split('|').filter((x) => /alpha|OMEGA/.test(x)).join(' | ')})`)
  ok(at.id !== bt.id && at.id !== 'trio', 'each in a new paragraph of their own')
  await C.close(); await A.waitForTimeout(100)
})

await run('undo that would take their words', async () => {
  const id = 'list2'
  await put(B, id, 7); await B.keyboard.press('Enter'); await settle()
  const c = await sel(B)
  await put(A, c.id, 4); await type(A, 'THEIRS'); await settle()
  const was = (await body(B)).map((b) => b.text).join('|')
  await B.keyboard.press('ControlOrMeta+z'); await B.waitForTimeout(200)
  ok((await body(B)).map((b) => b.text).join('|') === was && /take their work away/.test(await B.evaluate(() => document.body.innerText)), 'is refused, and says why')
})

await run('letters they had not seen when they split or joined', async () => {
  // what A does waits outside B's window while B types on
  await put(A, 'last', 15); await put(B, 'last', 24); await hold(B)
  await A.keyboard.press('Enter'); await flush(A); await B.keyboard.type('abc'); await flush(B); await release(B); await settle(); await type(B, 'def'); await settle()
  const c = await sel(B)
  ok(c.id !== 'last' && await text(A, c.id) === 'has some abcdefwords in it.', `split: they went with the words around them (${await text(A, c.id)})`)
  await put(A, c.id, 0); await hold(B)
  await A.keyboard.press('Backspace'); await flush(A); await B.keyboard.type('ghi'); await flush(B); await release(B); await settle(); await type(B, 'jkl')
  let t = await both('last')
  ok(t.every((x) => x === 'Paragraph last has some abcdefghijklwords in it.'), `joined: the same (${t[0]})`)
  await put(A, 'last', 15); await hold(B)
  await A.keyboard.press('Enter'); await flush(A); await A.keyboard.press('Backspace'); await flush(A); await B.keyboard.type('mno'); await flush(B); await release(B); await settle(); await type(B, 'p')
  t = await both('last')
  ok(t.every((x) => x === 'Paragraph last has some abcdefghijklmnopwords in it.'), `split and joined again before I hear of either: nothing is lost or written twice (${t[0]})`)
})

await run('words of mine they take somewhere else', async () => {
  for (const x of ['r1', 'r2', 'r3', 'rx']) await make(x, `Paragraph ${x} has some words in it.`)
  await put(B, 'r3', 36); await type(B, ' MINE'); await settle()
  await A.evaluate(() => { const n = (id) => document.createTreeWalker(document.querySelector(`[data-id="${id}"]`), 4).nextNode(); document.querySelector('#paper').focus(); getSelection().setBaseAndExtent(n('r1'), 17, n('r3'), 22) })
  await A.keyboard.press('Backspace'); await settle()
  let all = (await body(A)).map((b) => b.text).join('|')
  ok(all.split('MINE').length === 2 && /Paragraph r1 has \w* ?in it\. MINE|Paragraph r1 has.*MINE/.test(all), 'a deletion over several paragraphs pulls them along: they are there once')
  await make('back', 'Paragraph back has some words in it.'); await put(B, 'back', 9); await type(B, ' ONCE'); await settle()
  await A.evaluate(() => { document.querySelector('#paper').focus(); window.bento.store.commit((d) => { d.body = d.body.filter((b) => b.id !== 'back') }); window.bento.editor.render() }); await settle()
  await A.keyboard.press('ControlOrMeta+z'); await settle()
  all = (await body(B)).map((b) => b.text).join('|')
  ok(all.split('ONCE').length === 2 && (await sel(B)).id === 'back', 'they delete my paragraph and take that back: it is there once, and I am in it')
})

await run('a paragraph I typed in, deleted again', async () => {
  await make('zomb', 'Paragraph zomb has some words in it.'); await put(B, 'zomb', 9); await type(B, ' AGAIN'); await settle()
  await remove(A, 'zomb'); await settle()
  const id = (await sel(B)).id; await remove(A, id); await settle()
  ok(!(await body(B)).some((b) => b.text.includes('AGAIN')), 'what was kept once is not kept for ever')
})

await run('a cursor after a citation or a field', async () => {
  await make('atoms', 'Cited text goes on and on here.', { cites: [{ at: 5, keys: ['nobody2020'] }], fields: [{ at: 10, name: 'title' }] })
  await put(B, 'atoms', 28); await put(A, 'atoms', 31); await type(A, 'ZZ'); await settle(); await B.keyboard.type('Q')
  const t = await both('atoms')
  ok(t.every((x) => x === 'Cited text goes on and on heQre.ZZ'), `stays where it is: what those show is not counted (${t[0]})`)
})

await run('composing letters of two units', async () => {
  await make('emo', 'Paragraph emo has some words.')
  const ime = await context.newCDPSession(B)
  await put(B, 'emo', 9); await ime.send('Input.imeSetComposition', { text: '𠮷', selectionStart: 2, selectionEnd: 2 })
  await put(A, 'emo', 0); await A.keyboard.type('a'); await A.waitForTimeout(250)
  await ime.send('Input.insertText', { text: '𠮷野家' }); await B.waitForTimeout(150)
  const t = await both('emo')
  ok(t.every((x) => x === 'aParagraph𠮷野家 emo has some words.'), `they stay together (${t[0]})`)
})

await run('paragraphs changing places', async () => {
  await A.evaluate(() => { window.bento.store.commit((d) => { d.sections = { numbered: true }; d.footnotes = { ...d.footnotes, m1: 'one', m2: 'two' }; d.body.push({ id: 'hA', kind: 'h1', text: 'Alpha' }, { id: 'hB', kind: 'h1', text: 'Beta' }, { id: 'nA', kind: 'para', text: 'First.', notes: [{ id: 'm1', at: 5 }] }, { id: 'nB', kind: 'para', text: 'Second.', notes: [{ id: 'm2', at: 6 }] }) }); window.bento.editor.render() }); await settle()
  await A.evaluate(() => { window.bento.store.commit((d) => { const i = d.body.findIndex((b) => b.id === 'hA'), n = d.body.length; [d.body[i], d.body[i + 1]] = [d.body[i + 1], d.body[i]]; [d.body[n - 2], d.body[n - 1]] = [d.body[n - 1], d.body[n - 2]] }); window.bento.editor.render() }); await settle()
  const see = await B.evaluate(() => [...document.querySelectorAll('[data-id=hA] .t-secnum, [data-id=hB] .t-secnum, [data-id=nA] sup, [data-id=nB] sup')].map((e) => e.closest('[data-id]').dataset.id + e.textContent).join())
  ok(/hB1.*hA2/.test(see) && see.indexOf('nB') < see.indexOf('nA') && await drawn(B), `headings and notes are numbered anew (${see})`)
})

await run('undo puts a comment back on its words', async () => {
  await make('noted', 'Alpha beta gamma delta')
  const id = await A.evaluate(() => { const b = window.bento.doc.body.find((x) => x.text === 'Alpha beta gamma delta').id; window.bento.store.commit((d) => { d.comments = { ...d.comments, kk: { id: 'kk', block: b, from: 6, to: 10, quote: 'beta', messages: [{ id: 'm', author: 'Ann', at: '2026-01-01T00:00:00.000Z', text: 'q' }] } } }); return b })
  await settle()
  const on = (p) => p.evaluate((id) => { const k = window.bento.doc.comments.kk, t = window.bento.doc.body.find((x) => x.id === id).text; return `${k.orphan ? 'detached' : t.slice(k.from, k.to)} | ${t}` }, id)
  await put(A, id, 5, 16); await A.keyboard.press('Backspace'); await settle()
  await put(B, id, 0); await B.keyboard.type('So '); await settle()
  const mid = await on(A)
  await A.bringToFront(); await A.keyboard.press('ControlOrMeta+z'); await settle()
  const back = [await on(A), await on(B)]
  ok(mid === 'detached | So Alpha delta' && back.every((x) => x === 'beta | So Alpha beta gamma delta'), `with their words in front of it, in both windows (${mid} → ${back.join(' / ')})`)
})

await run('suggesting', async () => {
  await A.evaluate(() => { window.bento.store.commit((d) => { d.track = true }) })
  await B.evaluate(() => { window.bento.store.commit((d) => { d.track = true }) })
  await settle()
  await put(B, 'sugg', 9); await put(A, 'above', 0)
  await Promise.all([type(B, 'abcdef', 5), type(A, 'uvwxyz', 7)])
  const t = await both('sugg')
  const marks = (await body(A)).find((x) => x.id === 'sugg').marks ?? []
  ok(t.every((x) => x === 'Paragraphabcdef sugg has some words in it.'), `every letter where it was typed (${t[0]})`)
  ok(marks.length === 1 && marks[0].t === 'ins' && marks[0].from === 9 && marks[0].to === 15, `and marked as mine (${JSON.stringify(marks.map((m) => [m.t, m.from, m.to]))})`)
  // three times: whose letters arrive last decides whose marks are overwritten
  const said = []
  for (let i = 0; i < 3; i++) {
    await make(`both${i}`, 'Paragraph both has some words in it.')
    await put(A, `both${i}`, 9); await put(B, `both${i}`, 36)
    await Promise.all([A.keyboard.type('abcdef', { delay: 31 }), B.keyboard.type('UVWXYZ', { delay: 43 })])
    await A.waitForTimeout(600)                          // no flush asked for: they correct each other by themselves
    for (const p of [A, B]) { const f = (await body(p)).find((x) => x.id === `both${i}`); said.push((f.marks ?? []).map((m) => `${m.t} ${f.text.slice(m.from, m.to)}`).join(', ')) }
  }
  ok(said.every((x) => x === 'ins abcdef, ins UVWXYZ') && await same(), `both in one paragraph: the letters of each are marked, and only those (${[...new Set(said)].join(' / ')})`)
  await put(B, 'sugg', 15)
  const ime = await context.newCDPSession(B)
  await B.evaluate(() => { window.ends = 0 })
  await ime.send('Input.imeSetComposition', { text: 'か', selectionStart: 1, selectionEnd: 1 })
  await ime.send('Input.imeSetComposition', { text: 'かん', selectionStart: 2, selectionEnd: 2 })
  ok(await B.evaluate(() => window.ends) === 0, 'a composition is not cut short by the marking')
  await ime.send('Input.insertText', { text: '漢' }); await B.waitForTimeout(150); await B.keyboard.type('g')
  const u = await both('sugg')
  ok(u.every((x) => x === 'Paragraphabcdef漢g sugg has some words in it.'), `and is written once (${u[0]})`)
  for (const p of [A, B]) await p.evaluate(() => { window.bento.store.commit((d) => { d.track = false }) })
  await settle()
})

await run('find and replace', async () => {
  await B.locator('#paper').focus(); await B.keyboard.press('ControlOrMeta+f')
  const q = B.locator('.t-find-q'); await q.fill('find has'); await B.locator('.t-find-r').fill('FOUND')
  await put(A, 'find', 0); await type(A, 'abc'); await settle()
  ok(await q.inputValue() === 'find has' && await B.locator('.t-find-count').textContent() === '1 of 1', 'keeps its words and its match')
  await B.locator('.t-find-r').press('Enter')
  ok((await both('find')).every((x) => x === 'abcParagraph FOUND some words in it.'), 'and replaces the right one')
})

await run('an Enter, a Backspace and a word at a time, at random', async () => {
  let seed = 31; const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n }
  let wrong = 0, page = 0
  for (let round = 0; round < 6; round++) {
    await make(`rest${round}`, 'Nothing typed here.'); await put(B, `rest${round}`, 3)       // or what I typed where I stand is kept
    await A.evaluate((r) => { window.bento.store.commit((d) => { d.body = [0, 1, 2, 3].map((i) => ({ id: `f${r}${i}`, kind: 'para', text: 'paragraph number has some lowercase words in it' })) }); window.bento.editor.render() }, round); await settle()
    await put(B, `f${round}${1 + rnd(2)}`, rnd(47))
    await Promise.all([(async () => { for (const c of 'ABCDEFGHIJKLMNOPQRST') { await B.keyboard.type(c); await B.waitForTimeout(rnd(60)) } })(), (async () => {
      for (let k = 0; k < 6; k++) {
        await A.evaluate(({ k, x, y }) => { const b = window.bento.doc.body, i = 1 + x % (b.length - 1); document.querySelector('#paper').focus(); window.bento.editor.setCaret({ id: b[i].id, at: k % 2 ? 0 : y % (b[i].text.length + 1) }) }, { k, x: rnd(1000), y: rnd(1000) })
        await A.keyboard.press(k % 2 ? 'Backspace' : 'Enter'); await A.waitForTimeout(rnd(200))
      }
    })()])
    await settle()
    const t = (await body(A)).map((b) => b.text).join(''), count = {}
    for (const c of t.replace(/[^A-Z]/g, '')) count[c] = (count[c] ?? 0) + 1
    if ([...'ABCDEFGHIJKLMNOPQRST'].some((c) => !count[c]) || t.replace(/[^a-z]/g, '').length !== 160 || !await same()) wrong++
    if (!await drawn(B)) page++
  }
  ok(!wrong, `6 rounds: no letter of either is lost, and both windows agree (${wrong} are not so)`)
  ok(!page, `and the page is what drawing it anew would give (${page} are not)`)
})

ok(errors.length === 0, `no page errors (${errors.join('; ')})`)
await close()

await run('a hundred pages', async () => {
  const para = (i) => ({ id: `b${i}`, kind: i % 12 ? 'para' : 'h2', text: i % 12 ? `Clause ${i}. ${'The supplier shall keep records of the work and give them to the client on request. '.repeat(6)}` : `Section ${i / 12}` })
  const L = await openPair(Array.from({ length: 560 }, (_, i) => para(i)))
  const pages = await L.B.evaluate(() => window.bento.pages.length)
  ok(pages >= 100, `a document of ${pages} pages`)
  const where = () => L.B.evaluate(() => { const r = getSelection().getRangeAt(0).getClientRects()[0]; return { y: Math.round(r.top), h: innerHeight } })
  await L.put(L.B, 'b301', 40)
  await L.B.evaluate(() => document.querySelector('[data-id=b301]').scrollIntoView({ block: 'center' })); await L.B.waitForTimeout(400)
  const y0 = await where()
  await L.put(L.A, 'b3', 0)
  for (let i = 0; i < 3; i++) await L.A.keyboard.press('Enter')
  await L.A.keyboard.type('a line of words'); await L.settle(); await L.B.waitForTimeout(400)
  const y1 = await where()
  ok(y0.y > 0 && y0.y < y0.h && Math.abs(y1.y - y0.y) <= 1, `three paragraphs made far above: my line stays where it is on the screen (${y0.y} → ${y1.y})`)
  await L.B.evaluate(() => { document.querySelector('[data-id=b500]').scrollIntoView({ block: 'start' }) }); await L.B.waitForTimeout(400)
  const top = () => L.B.evaluate(() => Math.round(document.querySelector('[data-id=b500]').getBoundingClientRect().top))
  const t0 = await top()
  await L.A.keyboard.press('Enter'); await L.A.keyboard.type('more'); await L.settle(); await L.B.waitForTimeout(400)
  ok(Math.abs(await top() - t0) <= 1, `and reading elsewhere, so does what I am reading (${t0} → ${await top()})`)

  // The same letters, in the page that types them and in the page that is sent them. Each
  // page does both by turns, so that where it stands in the document does not count.
  const cost = async (p) => { const c = await L.context.newCDPSession(p); await c.send('Performance.enable'); return async () => (await c.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration').value * 1000 }
  const a = [L.A, await cost(L.A)], b = [L.B, await cost(L.B)], n = 10, sum = [0, 0]
  for (const [from, to] of [[a, b], [b, a], [a, b], [b, a]]) {
    await L.put(from[0], 'b200', 5); await L.put(to[0], 'b301', 40); await L.A.waitForTimeout(700)
    const was = [await from[1](), await to[1]()]
    for (let i = 0; i < n; i++) { await from[0].keyboard.type('x'); await L.A.waitForTimeout(250) }
    await L.A.waitForTimeout(400)
    sum[0] += await from[1]() - was[0]; sum[1] += await to[1]() - was[1]
  }
  const ms = sum.map((x) => Math.round(x / 4 / n))
  ok(ms[1] <= ms[0] * 1.15, `a letter costs the page it is sent to what it costs the page it is typed in, give or take a seventh (${ms[1]} ms, ${ms[0]} ms)`)
  ok(L.errors.length === 0, `no page errors (${L.errors.join('; ')})`)
  await L.close()
})
done()
