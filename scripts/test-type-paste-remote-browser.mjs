#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type: paste, cut, autoformat and the style keys while somebody else writes in the
// same paragraph, and what a copy out of a table is. Real keys and the real clipboard, in
// two windows of one file.
//   npm run build:single --prefix type && node scripts/test-type-paste-remote-browser.mjs
//
// Each row asks of the text, in BOTH windows: is every letter there once, where it was
// put? The clipboard's own shapes and the hostile ones are in test-type-fuzz-browser.mjs.
import { openPair, rig } from './lib/type-pair.mjs'

const { ok, done, run } = rig()
const cell = (id, text, table, cols, head) => ({ id, kind: 'cell', text, cell: { table, cols, ...(head ? { head: true } : {}) } })
const w = await openPair([
  { id: 'a', text: 'Alpha beta gamma' }, { id: 'b', text: 'Second paragraph here' }, { id: 'c', text: 'Third one, to cut from' },
  { id: 'd', text: '' }, { id: 'e', text: 'aaaa' }, { id: 'f', text: 'From here' }, { id: 'to', text: '' }, { id: 'g', text: 'line' },
  cell('h1', 'Item', 't', 3, 1), cell('h2', 'Count', 't', 3, 1), cell('h3', 'Price', 't', 3, 1),
  cell('x1', 'Lamp', 't', 3), cell('x2', '12', 't', 3), cell('x3', '40', 't', 3),
  { id: 'm', text: 'Move this word along' }, { id: 'z', text: '' },
])
const { A, B, put, body, settle, same, hold, release, errors } = w
for (const p of [A, B]) p.setDefaultTimeout(5000)
await w.context.grantPermissions(['clipboard-read', 'clipboard-write'])
const clip = (p, text, html) => p.evaluate(({ text, html }) => navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), ...(html ? { 'text/html': new Blob([html], { type: 'text/html' }) } : {}) })]), { text, html })
const key = async (p, k) => { await p.bringToFront(); await p.keyboard.press(`ControlOrMeta+${k}`); await p.waitForTimeout(60) }
/** The text of every block from the one after `from` up to `to`, both included. */
const lines = async (from, to) => {
  await settle()
  const [x, y] = await Promise.all([A, B].map(async (p) => { const b = await body(p); const i = b.findIndex((q) => q.id === from), j = to ? b.findIndex((q) => q.id === to) : b.length; return b.slice(i, j).map((q) => q.text) }))
  return JSON.stringify(x) === JSON.stringify(y) && await same() ? x : [`the windows differ: ${JSON.stringify([x, y])}`]
}
const is = (got, want, what) => ok(JSON.stringify(got) === JSON.stringify(want), `${what} (${JSON.stringify(got)})`)

await run('three lines pasted into a paragraph somebody types in', async () => {
  await clip(B, 'one\ntwo\nthree')
  await put(A, 'a', 16); await put(B, 'a', 6)
  const typing = A.keyboard.type(' and more words', { delay: 30 })
  await B.waitForTimeout(150); await B.keyboard.press('ControlOrMeta+v')
  await typing
  is(await lines('a', 'b'), ['Alpha one', 'two', 'threebeta gamma and more words'], 'the paste is whole and so is their sentence')
  await key(B, 'z')
  // the step would remove the paragraph their sentence is in now, so it is refused, whole (#1413)
  is(await lines('a', 'b'), ['Alpha one', 'two', 'threebeta gamma and more words'], '⌘Z does not take their sentence along')
  await clip(B, 'four\nfive'); await put(B, 'a', 9); await key(B, 'v'); await settle()
  await put(A, 'a', 0); await A.keyboard.type('So '); await settle()
  await key(B, 'z')
  is(await lines('a', 'b'), ['So Alpha one', 'two', 'threebeta gamma and more words'], 'and takes a paste back from around words they wrote before it')
})

await run('pasted before their letters have arrived', async () => {
  await hold(B); await put(A, 'b', 0); await A.keyboard.type('Their '); await w.flush(A)
  await clip(B, 'x\ny'); await put(B, 'b', 6); await key(B, 'v')
  await release(B)
  is(await lines('b', 'c'), ['Their Secondx', 'y paragraph here'], 'both are there, each where it was put')
})

await run('cut while they type behind it', async () => {
  await put(A, 'c', 22); await put(B, 'c', 5, 9)
  const typing = A.keyboard.type(' now', { delay: 40 })
  await B.keyboard.press('ControlOrMeta+x'); await typing
  is(await lines('c', 'd'), ['Third, to cut from now'], 'only what was selected is gone')
  is(await B.evaluate(() => navigator.clipboard.readText()), ' one', 'and it is on the clipboard')
})

await run('"# " and "- " while they type in the paragraph', async () => {
  await put(A, 'd', 0); await A.keyboard.type('Name'); await settle()
  await put(A, 'd', 4); await put(B, 'd', 0)
  const typing = A.keyboard.type(' of it', { delay: 30 })
  await B.keyboard.type('# '); await typing
  is(await lines('d', 'e'), ['Name of it'], 'the marker is gone and their words are whole')
  ok((await body(A)).find((x) => x.id === 'd').kind === 'h1', 'and it is a heading in both')
  await put(B, 'd', 0); await key(B, 'Alt+Digit0'); await settle()
  ok((await body(A)).find((x) => x.id === 'd').kind === 'para', '⌘⌥0 makes it body text again')
})

await run('pasted into a tracked document', async () => {
  await A.evaluate(() => window.bento.store.commit((d) => { d.track = true })); await settle()
  await clip(B, 'aa'); await put(B, 'e', 3); await key(B, 'v'); await settle()
  const e = (await body(A)).find((x) => x.id === 'e')
  ok(e.text === 'aaaaaa' && JSON.stringify(e.marks?.map((m) => [m.t, m.from, m.to])) === '[["ins",3,5]]', `marked as mine where it went in, among letters like it (${JSON.stringify(e.marks?.map((m) => [m.t, m.from, m.to]))})`)
  await A.evaluate(() => window.bento.store.commit((d) => { delete d.track })); await settle()
})

await run('copied out of a table', async () => {
  const at = async (from, to) => {
    await B.bringToFront()
    // with the mouse, as a person selects across cells
    const [p, q] = await B.evaluate((ends) => {
      document.querySelector('#paper [data-id="x1"]').scrollIntoView({ block: 'center' })
      return ends.map(([id, end]) => { const g = document.createRange(); g.selectNodeContents(document.querySelector(`#paper [data-id="${id}"]`)); const r = g.getBoundingClientRect(); return [end ? r.right + 1 : r.left + 1, r.y + r.height / 2] })
    }, [from, to])
    await B.mouse.move(...p); await B.mouse.down(); await B.mouse.move(...q, { steps: 6 }); await B.mouse.up(); await B.waitForTimeout(60)
    await key(B, 'c')
  }
  const paste = async () => { await put(B, 'to', 0); await key(B, 'v'); await settle() }
  const got = async () => { const b = await body(B); return b.slice(b.findIndex((x) => x.id === 'f') + 1, b.findIndex((x) => x.id === 'g')).map((x) => (x.cell ? `${x.text}/${x.cell.cols}${x.cell.head ? 'h' : ''}` : x.text)) }
  await at(['x1', 0], ['x1', 1]); await paste()
  is(await got(), ['Lamp'], 'a word inside one cell is a word, not a table of one cell')
  await key(B, 'z'); await settle()
  await at(['x1', 0], ['x2', 1]); await paste()
  is(await got(), ['Lamp/2', '12/2', ''], 'two cells of a row are a table of two')
  await key(B, 'z'); await settle()
  await at(['h2', 0], ['x2', 1]); await paste()
  is(await got(), ['/3h', 'Count/3h', 'Price/3h', 'Lamp/3', '12/3', '/3', ''], 'across rows, every column stays under its heading')
  await key(B, 'z'); await settle()
  is(await got(), [''], '⌘Z takes each of them back')
})

await run('dragged with the mouse', async () => {
  await put(B, 'm', 5, 10)
  const pts = await B.evaluate(() => { const el = document.querySelector('#paper [data-id="m"]'); el.scrollIntoView({ block: 'center' }); return [7, 15].map((at) => { const g = document.createRange(); g.setStart(el.firstChild, at); g.collapse(true); const r = g.getBoundingClientRect(); return [r.x, r.y + r.height / 2] }) })
  await B.bringToFront(); await B.mouse.move(...pts[0]); await B.mouse.down(); await B.mouse.move(pts[0][0] + 8, pts[0][1], { steps: 3 }); await B.mouse.move(...pts[1], { steps: 8 }); await B.mouse.up(); await B.waitForTimeout(150)
  is(await lines('m', 'z'), ['Move word this along'], 'a word dragged along its line is moved, once, with its space')
})

await run('Shift+Enter', async () => {
  await put(B, 'g', 2); await B.keyboard.press('Shift+Enter'); await B.keyboard.type('X')
  is(await lines('g', 'h1'), ['liXne'], 'writes no line feed into the document')
})

await run('dragged across paragraphs', async () => {
  const drag = async (a, b, at) => {
    const pts = await B.evaluate(({ a, b, at }) => {
      const el = (id) => document.querySelector(`#paper [data-id="${id}"]`), g = getSelection()
      el(a[0]).scrollIntoView({ block: 'center' }); document.querySelector('#paper').focus()
      g.setBaseAndExtent(el(a[0]).firstChild, a[1], el(b[0]).firstChild, b[1])
      const pt = ([id, k]) => { const r = document.createRange(); r.setStart(el(id).firstChild, k); r.collapse(true); const q = r.getBoundingClientRect(); return [q.x + 1, q.y + q.height / 2] }
      return [pt([a[0], a[1] + 1]), pt(at)]
    }, { a, b, at })
    await B.bringToFront(); await B.mouse.move(...pts[0]); await B.mouse.down(); await B.mouse.move(pts[0][0] + 8, pts[0][1], { steps: 3 }); await B.mouse.move(...pts[1], { steps: 8 }); await B.mouse.up(); await B.waitForTimeout(200)
  }
  await B.evaluate((more) => { window.bento.store.commit((d) => { d.body.splice(-1, 0, ...more) }); window.bento.editor.render() }, ['Red one', 'Blue two', 'Last line'].map((text, i) => ({ id: `r${i}`, kind: 'para', text })))
  const now = () => lines('r0', 'z')
  await drag(['r0', 4], ['r1', 4], ['r2', 5])
  is(await now(), ['Red  two', 'Last one', 'Blueline'], 'down the page, the words arrive')
  await key(B, 'z')
  is(await now(), ['Red one', 'Blue two', 'Last line'], 'and one ⌘Z puts them back')
  await drag(['r1', 5], ['r2', 4], ['r0', 4])
  is(await now(), ['Red two', 'Lastone', 'Blue  line'], 'up the page as well')
  await key(B, 'z')
  is(await now(), ['Red one', 'Blue two', 'Last line'], 'and back')
})

await run('a caption and formulas', async () => {
  // last: `same` compares words, and a formula is drawn as something else
  await B.evaluate((more) => { window.bento.store.commit((d) => { d.body.splice(-1, 0, ...more) }); window.bento.editor.render() }, [{ id: 'k', kind: 'caption', text: 'Lamps', caption: { kind: 'table', of: 'x1' } }, { id: 'q', kind: 'math', text: 'x^2' }, { id: 'n', kind: 'para', text: 'Then y_1 too', marks: [{ t: 'math', from: 5, to: 8 }] }])
  await B.evaluate(() => { const g = getSelection(), q = (id) => document.querySelector(`#paper [data-id="${id}"]`); document.querySelector('#paper').focus(); g.setBaseAndExtent(q('k'), 0, q('n'), q('n').childNodes.length) })
  await key(B, 'c'); await put(B, 'z', 0); await key(B, 'v'); await settle()
  const b = await body(A), got = b.slice(b.findIndex((x) => x.id === 'n') + 1).map((x) => [x.kind, x.text, x.caption, x.marks?.map((m) => [m.t, m.from, m.to])])
  is(got, [['caption', 'Lamps', { kind: 'table' }, null], ['math', 'x^2', null, null], ['para', 'Then y_1 too', null, [['math', 5, 8]]]], 'come along with a copy')
})

ok(errors.length === 0, `no errors in either window ${errors.join(' | ')}`)
await w.close()
done()
