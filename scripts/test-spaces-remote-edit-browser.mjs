#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// TWO PEOPLE ON ONE PAGE, and neither loses a letter.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-remote-edit-browser.mjs
//
// WHY THIS EXISTS. A remote edit used to rebuild the whole page. The element
// holding the other person's caret went with it, and everything they typed next
// landed on nothing: 40 letters of 40, with no message. Every rig then typed on
// one side at a time and clicked before each word, so none could see it.
//
// Two pages of ONE saved file, joined the way two tabs are (BroadcastChannel).
// No network: http is refused and every socket is closed. The keys are trusted
// (page.keyboard), and the one rule is that a caret is placed ONCE, by a click,
// and never again: from then on every letter has to arrive where that caret is.
//
// What is asserted is the model on both sides, the element identity of what
// should not have been rebuilt, the caret read as a letter count, and rendered
// geometry for the scroll position.
//
//   (alone)  two people typing: seconds, in the quick check
//   --full   everything they can be in the middle of: an input method, menus,
//            tables, code, a title, comments, selections, a line deleted under
//            the caret, undo
//   --fuzz   160 edits of every kind on one side; the other side's page, patched
//            each time, is compared with the page drawn whole
//   --long   2,000 blocks: a letter from the other side may not cost more than
//            one typed here
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const MOD = 'ControlOrMeta'
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const shell = readFileSync(new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url), 'utf8')
const dir = mkdtempSync(join(tmpdir(), 'bento-remote-edit-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const pause = (ms) => new Promise((r) => setTimeout(r, ms))

const P = (id, html, more = {}) => ({ id, type: 'p', html, ...more })
const FIXTURE = (extra = []) => ({
  format: 'bento/spaces', version: 1, title: 'Two people', home: 'pg', docId: 'remote-edit-rig',
  theme: { measure: 720 },
  pages: [
    { id: 'pg', title: 'Shared page', blocks: [
      P('top', 'Top line'), P('a', 'Alpha:'), P('b', 'Bravo:'), P('same', 'left|right'),
      { id: 'h', type: 'h2', html: 'A heading' },
      { id: 'li1', type: 'bullet', html: 'one' }, { id: 'li2', type: 'bullet', html: 'two' },
      { id: 'code', type: 'code', html: 'let x = 1', lang: 'js' },
      { id: 'tb', type: 'table', rows: [['r0c0', 'r0c1'], ['r1c0', 'r1c1']], html: 'r0c0 r0c1' },
      P('note', 'A sentence with a note[^1].'), P('s1', 'first of three', { comments: [{ id: 'cm1', author: 'Cee', at: '2026-01-01T00:00:00.000Z', text: 'seen' }] }), P('s2', 'second of three'), P('s3', 'third of three'),
      P('sel', 'pick these words out'), P('last', 'Last line'), ...extra,
    ] },
    { id: 'other', title: 'Other', blocks: [P('o1', 'elsewhere')] },
  ],
  footnotes: { 1: 'the note' },
})

/** Read from inside the page. */
const HELPERS = () => {
  // batches of edits this page has sent
  window.edits = 0
  const post = BroadcastChannel.prototype.postMessage
  BroadcastChannel.prototype.postMessage = function (m) { if (/"?ops"?/.test(typeof m === 'string' ? m.slice(0, 40) : m?.t ?? m?.f?.t ?? '')) window.edits++; return post.call(this, m) }
  window.B = (id) => window.bento.doc.pages.flatMap((p) => p.blocks).find((b) => b.id === id)
  window.H = (id) => (window.B(id)?.html ?? '').replace(/&nbsp;/g, ' ')
  window.host = (id) => document.querySelector(`[data-edit="${id}"]`)
  /** the block the caret is in and how many letters are before it */
  window.caret = () => {
    const s = getSelection(), h = document.activeElement?.closest?.('[data-edit]')
    if (!h || !s.rangeCount || !h.contains(s.focusNode)) return null
    const r = document.createRange(); r.setStart(h, 0); r.setEnd(s.focusNode, s.focusOffset)
    return `${h.dataset.edit}:${r.toString().length}`
  }
}

let n = 0
/** Two pages of one file, each its own person. */
async function pair(doc = FIXTURE()) {
  const file = join(dir, `two-${++n}.bento.html`)
  doc.docId += `-${n}`
  writeFileSync(file, shell.replace(/(<script type="application\/bento\+json" id="bento-doc">)[\s\S]*?(<\/script>)/, (_, a, z) => a + JSON.stringify(doc).replace(/</g, '\\u003c') + z))
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } })
  await ctx.addInitScript(HELPERS)
  const open = async () => {
    const p = await ctx.newPage()
    p.setDefaultTimeout(3000)
    p.errors = []
    p.on('pageerror', (e) => p.errors.push(e.message))
    p.on('console', (m) => { if (m.type() === 'error' && /bento-sync/.test(m.text())) p.errors.push(m.text()) })
    await p.route(/^https?:/, (r) => r.abort())
    await p.routeWebSocket(/.*/, (w) => { w.close() })
    await p.goto(pathToFileURL(file).href, { timeout: 30000 })
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('[data-page-title="pg"]'), null, { timeout: 30000 })
    return p
  }
  const A = await open(), B = await open()
  await pause(300)
  return { A, B, close: () => ctx.close() }
}
/** One real click at the end (or after letter `at`) of a block. Once. */
async function sit(p, id, at) {
  await p.locator(`[data-edit="${id}"]`).click()
  await p.keyboard.press('End')
  if (at !== undefined) {
    const len = await p.evaluate((i) => window.host(i).textContent.length, id)
    for (let i = len; i > at; i--) await p.keyboard.press('ArrowLeft')
  }
}
const read = (p, id) => p.evaluate((i) => window.H(i), id)
/** Both sides hold `want` in `id`, soon. */
async function both(A, B, id, want, ms = 2500) {
  const t = Date.now()
  let a, b
  do { [a, b] = [await read(A, id), await read(B, id)]; if (a === want && b === want) return true; await pause(40) } while (Date.now() - t < ms)
  console.log(`        ${id}: wanted ${JSON.stringify(want)}\n        A ${JSON.stringify(a)}\n        B ${JSON.stringify(b)}`)
  return false
}
const until = (p, fn, arg, timeout = 2500) => p.waitForFunction(fn, arg, { timeout, polling: 40 }).then(() => true, () => false)
/** The same document on both sides, and the screen showing it. */
async function agree(A, B, msg) {
  const body = (p) => p.evaluate(() => JSON.stringify(window.bento.doc.pages))
  const t = Date.now()
  let same = false
  while (!same && Date.now() - t < 2500) { same = await body(A) === await body(B); if (!same) await pause(40) }
  await pause(450) // what follows other blocks is drawn a moment later
  const shown = async (p) => p.evaluate(() => {
    const pg = window.bento.doc.pages.find((x) => x.id === 'pg'), bad = []
    const order = [...document.querySelectorAll('.sp-page-inner [data-block-id]')].map((e) => e.dataset.blockId)
    if (order.join() !== pg.blocks.map((b) => b.id).join()) bad.push('order ' + order.join())
    const box = document.createElement('div')
    for (const b of pg.blocks) {
      const h = window.host(b.id)
      if (!h) continue
      box.innerHTML = b.html ?? ''
      if (h.textContent !== box.textContent) bad.push(`${b.id}: ${h.textContent} / ${box.textContent}`)
    }
    return bad.slice(0, 3)
  })
  const [a, b] = [await shown(A), await shown(B)]
  if (!same || a.length || b.length) console.log('        ', { same, a, b })
  ok(same && !a.length && !b.length, msg)
}
// uneven pauses, the same ones every run
let seed = 7
const uneven = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >> 8) % 4 === 0 ? 120 + (seed >> 12) % 200 : (seed >> 12) % 45 }
const typeUneven = async (p, text) => { for (const c of text) { await p.keyboard.type(c); await pause(uneven()) } }
const LET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN'
const DIG = '0123456789!*+=?;:,./0123456789!*+=?;:,./'.replace(/[=*/]/g, '_')

try {
  console.log('\ntwo people typing\n')
  {
    const { A, B, close } = await pair()
    await sit(B, 'b')
    await sit(A, 'a')
    await A.evaluate(() => { for (const e of document.querySelectorAll('[data-block-id]')) e.kept = true })
    await B.evaluate(() => { for (const e of document.querySelectorAll('[data-block-id]')) e.kept = true })
    await A.keyboard.type('hello')
    await until(B, () => window.host('a').textContent === 'Alpha:hello')
    await B.keyboard.type(LET)
    ok(await both(A, B, 'b', `Bravo:${LET}`), 'A types in one paragraph; the forty letters B then types in another all arrive, in order')
    for (let i = 0; i < 8; i++) { await A.keyboard.type(DIG[i]); await pause(15); await B.keyboard.type(LET[i]); await pause(15) }
    ok(await both(A, B, 'a', `Alpha:hello${DIG.slice(0, 8)}`) && await both(A, B, 'b', `Bravo:${LET}${LET.slice(0, 8)}`), 'taking turns, letter by letter')
    await Promise.all([typeUneven(A, DIG.slice(8, 20)), typeUneven(B, LET.slice(8, 20))])
    ok(await both(A, B, 'a', `Alpha:hello${DIG.slice(0, 20)}`) && await both(A, B, 'b', `Bravo:${LET}${LET.slice(0, 20)}`), 'both at once, with uneven pauses')
    ok(await B.evaluate(() => [...document.querySelectorAll('[data-block-id]')].every((e) => e.kept)), 'and no block was built again for it')
    await sit(A, 'same', 4) // left^|right
    await sit(B, 'same') // left|right^
    await Promise.all([typeUneven(A, 'XYZ123'), typeUneven(B, 'abcdef')])
    await A.keyboard.type('4'); await pause(300); await B.keyboard.type('g')
    ok(await both(A, B, 'same', 'leftXYZ1234|rightabcdefg'), 'both in one paragraph: each run whole, where its caret was')
    await sit(B, 'last'); await sit(A, 'top')
    const writing = typeUneven(B, LET.slice(0, 14))
    for (let i = 0; i < 3; i++) { await A.keyboard.press('Enter'); await until(A, () => window.caret()?.endsWith(':0')); await A.keyboard.type(`n${i}`); await pause(40) }
    for (let i = 0; i < 6; i++) { await A.keyboard.press('Backspace'); await pause(25) }
    await writing
    ok(await both(A, B, 'last', `Last line${LET.slice(0, 14)}`), 'A adds lines above and takes them away while B types')
    await B.keyboard.press(`${MOD}+z`)
    ok(await both(A, B, 'last', 'Last line') && await both(A, B, 'a', `Alpha:hello${DIG.slice(0, 20)}`), 'B\'s undo takes back B\'s words and none of A\'s')
    // no pause in it anywhere near the 0.6 s that ends an undo step
    await sit(A, 'a')
    const seen = B.evaluate(() => new Promise((done) => {
      const t0 = performance.now(), at = []; let last = window.H('a').length
      const id = setInterval(() => {
        const n = window.H('a').length
        if (n !== last) { last = n; at.push(performance.now() - t0) }
        if (performance.now() - t0 > 3600) { clearInterval(id); done(at) }
      }, 20)
    }))
    for (let i = 0; i < 40; i++) { await A.keyboard.type(LET[i]); await pause(60) }
    const when = [0, ...await seen], gap = Math.max(0, ...when.slice(1).map((t, i) => t - when[i]))
    ok(when.length > 3 && gap < 1000, `forty letters without a pause are seen while they are typed, never more than a second behind (${when.length - 1} times, longest wait ${gap.toFixed(0)} ms)`)
    await both(A, B, 'a', `Alpha:hello${DIG.slice(0, 20)}${LET}`)
    await A.keyboard.press(`${MOD}+z`)
    ok(await both(A, B, 'a', `Alpha:hello${DIG.slice(0, 20)}`), 'and one undo takes back all forty')
    await agree(A, B, 'and both have the same page, shown as it is stored')
    ok(!A.errors.length && !B.errors.length, `no errors (${[...A.errors, ...B.errors].slice(0, 2).join(' | ')})`)
    await close()
  }

  if (process.argv.includes('--full')) { console.log('\ndifferent paragraphs\n')
  {
    const { A, B, close } = await pair()
    await sit(B, 'b')
    await sit(A, 'a')
    await B.evaluate(() => { for (const e of document.querySelectorAll('[data-block-id]')) e.kept = true })
    await A.keyboard.type('hello')
    ok(await until(B, () => window.H('a') === 'Alpha:hello' && window.host('a').textContent === 'Alpha:hello'), 'A types five letters, and B sees them')
    ok(await B.evaluate(() => window.caret()) === 'b:6', 'B still has the caret where B put it')
    await B.keyboard.type(LET)
    ok(await both(A, B, 'b', `Bravo:${LET}`), 'the forty letters B types next all arrive, in order, on both sides')
    ok(await B.evaluate(() => [...document.querySelectorAll('[data-block-id]')].every((e) => e.kept)), 'no block on B was built again: the one that changed took the words into the element it had')

    for (let i = 0; i < 20; i++) { await A.keyboard.type(DIG[i]); await pause(25); await B.keyboard.type(LET[i]); await pause(25) }
    ok(await both(A, B, 'a', `Alpha:hello${DIG.slice(0, 20)}`) && await both(A, B, 'b', `Bravo:${LET}${LET.slice(0, 20)}`), 'taking turns, letter by letter: 20 of 20 each')

    await Promise.all([typeUneven(A, DIG.slice(20)), typeUneven(B, LET.slice(20))])
    ok(await both(A, B, 'a', `Alpha:hello${DIG}`) && await both(A, B, 'b', `Bravo:${LET}${LET}`), 'both at once, with uneven pauses: every letter of both')
    await agree(A, B, 'and both have the same page, shown as it is stored')
    await close()
  }

  console.log('\nthe same paragraph\n')
  {
    const { A, B, close } = await pair()
    await sit(A, 'same', 4) // left^|right
    await sit(B, 'same') // left|right^
    await A.keyboard.type('XYZ')
    ok(await until(B, () => window.H('same') === 'leftXYZ|right') && await B.evaluate(() => window.caret()) === 'same:13', 'letters put in before the caret move it along with its letter')
    for (let i = 0; i < 20; i++) { await A.keyboard.type(DIG[i]); await pause(25); await B.keyboard.type(LET[i]); await pause(25) }
    ok(await both(A, B, 'same', `leftXYZ${DIG.slice(0, 20)}|right${LET.slice(0, 20)}`), 'taking turns in one line, each at their own place')
    await Promise.all([typeUneven(A, DIG.slice(20)), typeUneven(B, LET.slice(20))])
    ok(await both(A, B, 'same', `leftXYZ${DIG}|right${LET}`), 'both at once in one line: every letter, each run whole and in its place')
    // letters that all look alike
    await sit(A, 'top', 0); await sit(B, 'top', 0)
    await B.keyboard.type('aaaa'); await both(A, B, 'top', 'aaaaTop line')
    await B.keyboard.press('ArrowLeft'); await B.keyboard.press('ArrowLeft') // aa^aa
    await A.keyboard.press('Home'); await A.keyboard.type('b')
    await until(B, () => window.H('top') === 'baaaaTop line')
    await B.keyboard.type('-')
    ok(await both(A, B, 'top', 'baa-aaTop line'), 'among letters that all look alike the caret keeps its own')
    // a selection is kept too
    await B.locator('[data-edit="sel"]').click(); await B.keyboard.press('Home')
    for (let i = 0; i < 5; i++) await B.keyboard.press('ArrowRight')
    for (let i = 0; i < 5; i++) await B.keyboard.press('Shift+ArrowRight')
    await sit(A, 'sel', 0); await A.keyboard.type('Now ')
    await until(B, () => window.H('sel').startsWith('Now '))
    ok(await B.evaluate(() => getSelection().toString()) === 'these', 'selected words stay selected while the line grows in front of them')
    await agree(A, B, 'and both have the same page')
    await close()
  }

  console.log('\nblocks come and go above\n')
  {
    const { A, B, close } = await pair()
    await sit(B, 'last')
    await B.evaluate(() => { const e = window.host('last'); e.mine = true })
    const y = () => B.evaluate(() => window.host('last').getBoundingClientRect().top)
    await sit(A, 'top')
    const writing = typeUneven(B, LET)
    for (let i = 0; i < 6; i++) { await A.keyboard.press('Enter'); await A.keyboard.type(`n${i}`); await pause(60) }
    for (let i = 0; i < 9; i++) { await A.keyboard.press('Backspace'); await pause(30) }
    await writing
    ok(await both(A, B, 'last', `Last line${LET}`), 'A adds six lines above and takes three away while B types: every letter of B')
    ok(await B.evaluate(() => window.host('last').mine === true), 'B typed into one and the same element throughout')
    await agree(A, B, 'and both have the same lines in the same order')
    // the caret goes where its words go
    await sit(B, 's2')
    await sit(A, 's2', 7); await A.keyboard.press('Enter')
    await until(B, () => window.H('s2') === 'second ' || window.H('s2') === 'second')
    await B.keyboard.type('!')
    ok(await until(A, () => window.bento.doc.pages[0].blocks.some((b) => b.html === 'of three!')), 'A splits the line in front of B\'s caret: B goes on writing the words B was in')
    await A.keyboard.press('Home'); await A.keyboard.press('Backspace')
    await until(B, () => /^second.of three!$/.test(window.H('s2')))
    await B.keyboard.type('?')
    ok(await until(A, () => /^second.of three!\?$/.test(window.H('s2'))), 'and A joins them again: so does B')
    void y
    await close()
  }

  console.log('\nthe line itself is deleted or moved\n')
  {
    const { A, B, close } = await pair()
    const drop = (p, id) => p.evaluate((i) => window.bento.removeBlocks([i]), id)
    await sit(B, 's2'); await B.keyboard.type(' and mine')
    await until(A, () => /mine$/.test(window.H('s2')))
    await drop(A, 's2')
    await until(B, () => !window.B('s2'))
    await B.keyboard.type(' more')
    ok(await until(A, () => window.bento.doc.pages[0].blocks.some((b, i, l) => /^and mine more$/.test((b.html ?? '').replace(/&nbsp;/g, ' ')) && l[i - 1].id === 's1')), 'A deletes the line B is writing: what B wrote in it stays, as one new line in its place, and B goes on')
    ok(await A.evaluate(() => window.bento.doc.pages[0].blocks.filter((b) => /mine/.test(b.html ?? '')).length === 1 && !window.bento.doc.pages[0].blocks.some((b) => /second/.test(b.html ?? ''))), 'once for everybody, and without the words A deleted')
    await B.keyboard.press('Enter'); await until(B, () => window.caret()?.endsWith(':0')); await B.keyboard.type('brand new')
    await until(A, () => window.bento.doc.pages[0].blocks.some((b) => b.html === 'brand new'))
    await A.evaluate(() => window.bento.removeBlocks([window.bento.doc.pages[0].blocks.find((b) => b.html === 'brand new').id]))
    await pause(400); await B.keyboard.type('!')
    ok(await until(A, () => window.bento.doc.pages[0].blocks.filter((b) => b.html === 'brand new!').length === 1), 'a line B made stays whole')
    ok(/deleted this line/.test(await B.evaluate(() => document.querySelector('.sp-notice.sp-on')?.textContent ?? '')), 'and B is told')
    await sit(B, 's3')
    await drop(A, 's3')
    await until(B, () => !window.B('s3'))
    ok(!(await read(B, 's3')) && /deleted the line/.test(await B.evaluate(() => document.querySelector('.sp-notice.sp-on')?.textContent ?? '')) && await B.evaluate(() => !!window.caret()), 'a line B only had the caret in stays deleted: the caret goes to the nearest one, and B is told')
    await sit(B, 'b'); await B.keyboard.type('one ')
    await A.evaluate(() => { const s = window.bento; s.moveBlock('b', { afterId: 'last' }) })
    await pause(400)
    await B.keyboard.type('two')
    ok(await both(A, B, 'b', 'Bravo:one two'), 'A moves the line B is writing: B goes on in it')
    await agree(A, B, 'and both have the same page')
    await close()
  }

  console.log('\nin the middle of something\n')
  {
    const { A, B, close } = await pair()
    // an input method composing a word
    const cdp = await B.context().newCDPSession(B)
    await sit(B, 'b'); await sit(A, 'a')
    await cdp.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 })
    await A.keyboard.type('during')
    await pause(500)
    await cdp.send('Input.imeSetComposition', { text: 'にほん', selectionStart: 3, selectionEnd: 3 })
    ok(await B.evaluate(() => window.host('b').textContent) === 'Bravo:にほん', 'a word being composed is not touched by an edit that arrives')
    await cdp.send('Input.insertText', { text: '日本' })
    ok(await both(A, B, 'b', 'Bravo:日本') && await both(A, B, 'a', 'Alpha:during'), 'it ends as the word that was chosen, and what had arrived is there')
    // …while the writer's own run is due to go out
    await sit(B, 's2')
    await B.keyboard.type('ab')
    for (const text of ['か', 'かん', 'かんじ', 'かんじで']) { await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }); await pause(300) }
    ok(await B.evaluate(() => window.host('s2').textContent) === 'second of threeabかんじで', 'a word that takes over a second to compose is not cut by a run being sent')
    await cdp.send('Input.insertText', { text: '漢字で' })
    ok(await both(A, B, 's2', 'second of threeab漢字で'), 'and is there as it was chosen')
    await sit(B, 'b')
    // …in the very line the other person is typing in
    await sit(A, 'b', 0)
    await cdp.send('Input.imeSetComposition', { text: 'ご', selectionStart: 1, selectionEnd: 1 })
    await A.keyboard.type('.. ')
    await pause(500)
    await cdp.send('Input.insertText', { text: '語' })
    ok(await both(A, B, 'b', '.. Bravo:日本語'), 'the same with both in one line')

    // the / menu
    await sit(B, 'last'); await B.keyboard.press('Enter')
    // the new line has the caret a frame later
    await until(B, () => window.caret()?.endsWith(':0') && !window.caret().startsWith('last'))
    await B.keyboard.type('/')
    await B.waitForSelector('.sp-pop .sp-find')
    await sit(A, 'a'); await A.keyboard.type(' x'); await A.keyboard.press('Enter'); await A.keyboard.type('new')
    await pause(600)
    await B.keyboard.type('quote'); await B.keyboard.press('Enter'); await pause(150)
    await B.keyboard.type('said')
    ok(await until(A, () => window.bento.doc.pages[0].blocks.some((b) => b.type === 'quote' && b.html === 'said')), 'the / menu stays open, and does what it was opened for')
    // an @-mention: it counts letters from the line it was opened in
    await sit(B, 's1'); await B.keyboard.type(' @')
    await B.waitForSelector('.sp-pop .sp-find, .sp-at-find, .sp-pop input')
    await sit(A, 's1', 0); await A.keyboard.type('The ')
    await pause(500)
    await B.keyboard.type('tomorrow'); await pause(150); await B.keyboard.press('Enter')
    ok(await until(A, () => /^The first of three @\d{4}-\d\d-\d\d\s*$/.test(window.H('s1'))), 'an @-mention lands where its @ was typed, in a line that has moved on')

    // a table: two people in two cells
    const cell = (p, r, c) => p.locator(`[data-cell="tb"][data-r="${r}"][data-c="${c}"]`)
    await cell(B, 1, 1).click(); await B.keyboard.press('End')
    await cell(A, 0, 0).click(); await A.keyboard.press('End')
    const rows = (p) => p.evaluate(() => JSON.stringify(window.B('tb').rows))
    const wait = async (want) => { const t = Date.now(); while (Date.now() - t < 3000) { if (await rows(A) === want && await rows(B) === want) return true; await pause(50) } console.log('        ', await rows(A), await rows(B)); return false }
    for (let i = 0; i < 10; i++) { await A.keyboard.type(DIG[i]); await pause(25); await B.keyboard.type(LET[i]); await pause(25) }
    ok(await wait(JSON.stringify([['r0c00123456789', 'r0c1'], ['r1c0', 'r1c1abcdefghij']])), 'two cells of one table, taking turns: every letter of both')
    await Promise.all([typeUneven(A, 'UVWXYZ'), typeUneven(B, 'klmnopqrst')])
    ok(await wait(JSON.stringify([['r0c00123456789UVWXYZ', 'r0c1'], ['r1c0', 'r1c1abcdefghijklmnopqrst']])), 'and both at once')

    // code, a page title, a footnote, the find bar
    await B.locator('[data-edit="code"]').click(); await B.keyboard.press('End')
    await sit(A, 'a'); await A.keyboard.type('1'); await pause(400)
    await B.keyboard.type(' + 2'); await A.keyboard.type('2'); await pause(400); await B.keyboard.type(' + 3')
    ok(await both(A, B, 'code', 'let x = 1 + 2 + 3'), 'a code block')
    await B.locator('[data-page-title]').click(); await B.keyboard.press('End')
    for (const c of ' too') { await A.keyboard.type('.'); await pause(300); await B.keyboard.type(c) }
    ok(await until(A, () => window.bento.doc.pages[0].title === 'Shared page too'), 'a page title')
    await B.locator('[data-edit-note="1"]').click(); await B.keyboard.press('End')
    for (const c of ' ok!') { await A.keyboard.type('.'); await pause(350); await B.keyboard.type(c) }
    ok(await until(A, () => window.bento.doc.footnotes['1'].replace(/&nbsp;/g, ' ') === 'the note ok!'), 'a footnote')
    await B.keyboard.press(`${MOD}+f`)
    await B.waitForSelector('.sp-findbar input')
    for (const c of 'heading') { await A.keyboard.type('.'); await pause(60); await B.keyboard.type(c) }
    await pause(400)
    ok(await B.evaluate(() => document.querySelector('.sp-findbar input').value) === 'heading', 'the find bar')
    await B.keyboard.press('Escape')
    await agree(A, B, 'and both have the same page')
    ok(!A.errors.length && !B.errors.length, `no errors (${[...A.errors, ...B.errors].slice(0, 2).join(' | ')})`)
    await close()
  }

  console.log('\nselected blocks, a comment, undo\n')
  {
    const { A, B, close } = await pair()
    await sit(B, 's1'); await B.keyboard.press('Escape'); await B.keyboard.press('Shift+ArrowDown'); await B.keyboard.press('Shift+ArrowDown')
    const picked = () => B.evaluate(() => [...document.querySelectorAll('.sp-bsel')].map((e) => e.dataset.blockId).join())
    const was = await picked()
    await sit(A, 's2'); await A.keyboard.type('!'); await sit(A, 'top'); await A.keyboard.press('Enter'); await A.keyboard.type('new line')
    await until(B, () => window.bento.doc.pages[0].blocks.some((b) => b.html === 'new line')); await pause(450)
    ok(was === 's1,s2,s3' && await picked() === was, `blocks selected together stay selected (${await picked()})`)
    await B.keyboard.press('Escape')

    await until(B, () => !!document.querySelector('.sp-cm-mark'))
    await B.locator('.sp-cm-mark').first().click()
    await B.locator('.sp-cm-pop textarea').first().click()
    for (const c of 'a reply') { await A.keyboard.type('.'); await pause(60); await B.keyboard.type(c) }
    await pause(450)
    ok(await B.evaluate(() => document.querySelector('.sp-cm-pop textarea')?.value) === 'a reply', 'a comment being written')
    await B.keyboard.press('Escape')

    // my undo takes back my typing, and leaves theirs
    await sit(B, 'b'); await B.keyboard.type('mine')
    await both(A, B, 'b', 'Bravo:mine')
    await sit(A, 'a'); await A.keyboard.type('theirs')
    await sit(A, 'b', 0); await A.keyboard.type('Theirs too. ')
    ok(await both(A, B, 'b', 'Theirs too. Bravo:mine'), 'A writes in another line, and in front of what B wrote')
    await B.keyboard.press(`${MOD}+z`)
    ok(await both(A, B, 'b', 'Theirs too. Bravo:') && await both(A, B, 'a', 'Alpha:theirs'), 'B\'s undo takes back what B typed, and nothing of A\'s')
    await B.keyboard.press(`${MOD}+Shift+z`)
    await agree(A, B, 'redo is on both sides')
    ok(await both(A, B, 'b', 'Theirs too. Bravo:mine') && await both(A, B, 'a', 'Alpha:theirs'), 'and redo puts it back')
    // several steps of A's, B writing in the same line and in another between them; then all the way back and forth
    const shot = () => A.evaluate(() => window.bento.doc.pages[0].blocks.map((b) => b.html ?? '').join('\n').replace(/&nbsp;/g, ' '))
    await sit(A, 'last'); await sit(B, 'last', 0)
    const steps = ['one ', 'two ', 'three ']
    for (const [i, w] of steps.entries()) {
      await A.keyboard.type(w); await pause(750) // a pause closes a typing run
      await B.keyboard.type(`B${i} `); await pause(350)
    }
    await sit(B, 's2'); await B.keyboard.type(' by B'); await pause(400)
    const full = await shot()
    for (let i = 0; i < 6; i++) { await A.keyboard.press(`${MOD}+z`); await pause(120) }
    await agree(A, B, 'A undoes six times')
    const back = await shot()
    ok(back.includes('B0 B1 B2 Last line') && back.includes('second of three! by B') && !/one |three $/m.test(back.split('B2 ')[1] ?? ''), 'all of A\'s steps are gone, and every word of B\'s is there')
    for (let i = 0; i < 6; i++) { await A.keyboard.press(`${MOD}+Shift+z`); await pause(120) }
    await agree(A, B, 'and redoes as often')
    ok(await shot() === full, 'the page is what it was before the first undo')
    // two values in one step, and B has changed one of them since
    await A.evaluate(() => window.bento.updateBlock('code', { html: 'y = 2', lang: 'python' }))
    await until(B, () => window.B('code').lang === 'python')
    await B.evaluate(() => window.bento.updateBlock('code', { lang: 'ts' }))
    await until(A, () => window.B('code').lang === 'ts')
    await A.keyboard.press(`${MOD}+z`)
    ok(await both(A, B, 'code', 'let x = 1') && await until(B, () => window.B('code').lang === 'ts') && await A.evaluate(() => window.B('code').lang) === 'ts', 'what B has changed since stays, and the rest of A\'s step is taken back')
    ok(/part of this/.test(await A.evaluate(() => document.querySelector('.sp-notice.sp-on')?.textContent ?? '')), 'and A is told')
    // what cannot be taken back without taking B's work with it is not
    await A.keyboard.press(`${MOD}+Alt+n`); await pause(400)
    const pg = await A.evaluate(() => window.bento.doc.pages.at(-1).id)
    await until(B, (id) => window.bento.doc.pages.some((p) => p.id === id), pg)
    await B.evaluate((id) => window.bento.insertBlocks(id, null, [{ type: 'p', html: 'B wrote this here' }]), pg)
    await until(A, (id) => window.bento.getPage(id)?.blocks.some((b) => b.html === 'B wrote this here'), pg)
    await A.keyboard.press(`${MOD}+z`); await pause(300)
    ok(await A.evaluate((id) => !!window.bento.getPage(id)?.blocks.some((b) => b.html === 'B wrote this here'), pg), 'a page A made, that B has written on, is not undone away')
    ok(/changed this since/.test(await A.evaluate(() => document.querySelector('.sp-notice.sp-on')?.textContent ?? '')), 'and A is told')
    for (const p of [A, B]) await p.evaluate(() => { location.hash = '#p/pg' })
    await agree(A, B, 'and both have the same page')
    ok(!A.errors.length && !B.errors.length, `no errors (${[...A.errors, ...B.errors].slice(0, 2).join(' | ')})`)
    await close()
  }

  console.log('\nwhere this copy answers with an edit of its own\n')
  {
    const { A, B, close } = await pair()
    const cell = (p, r, c, id = 'tb') => p.locator(`[data-cell="${id}"][data-r="${r}"][data-c="${c}"]`)
    const rows = (p, id = 'tb') => p.evaluate((i) => JSON.stringify(window.B(i)?.rows), id)
    const wait = async (want, id) => { const t = Date.now(); while (Date.now() - t < 2500) { if (await rows(A, id) === want && await rows(B, id) === want) return true; await pause(50) } console.log('        ', await rows(A, id), await rows(B, id)); return false }
    const notice = (p) => p.evaluate(() => document.querySelector('.sp-notice.sp-on')?.textContent ?? '')
    const gone = (p, id) => p.evaluate((i) => window.bento.removeBlocks([i]), id)
    // one cell, both in it, and a letter taken out again
    await cell(B, 0, 0).click(); await B.keyboard.press('End'); await cell(A, 0, 0).click(); await A.keyboard.press('End')
    for (const c of 'acd') { await A.keyboard.type(c); await pause(320); await B.keyboard.type(c.toUpperCase()); await pause(320) }
    await A.keyboard.press('Backspace'); await pause(300); await A.keyboard.press('Backspace')
    const n0 = await A.evaluate(() => window.edits)
    await pause(1500)
    ok(n0 > 0 && await rows(A) === await rows(B) && await A.evaluate(() => window.edits) - n0 < 6, 'two people in ONE cell settle on one text, and stop talking about it')
    // a row put in above the one being written in
    await cell(B, 1, 1).click(); await B.keyboard.press('End'); await B.keyboard.type('a'); await pause(400)
    await A.evaluate(() => { const r = window.B('tb').rows; window.bento.updateBlock('tb', { rows: [r[0], ['n0', 'n1'], ...r.slice(1)] }) })
    await B.keyboard.type('b'); await pause(400); await B.keyboard.type('cd')
    const first = JSON.parse(await rows(A))[0]
    ok(await wait(JSON.stringify([first, ['n0', 'n1'], ['r1c0', 'r1c1abcd']])), 'a row added above: the letters go on in the row they were in')
    // rows in another order are not letters gone missing
    await A.evaluate(() => { const r = window.B('tb').rows; window.bento.updateBlock('tb', { rows: [r[0], r[2], r[1]] }) })
    ok(await wait(JSON.stringify([first, ['r1c0', 'r1c1abcd'], ['n0', 'n1']])), 'rows put in another order stay in it')
    // undo of one cell, with theirs in another
    await cell(B, 1, 0).click(); await B.keyboard.press('End'); await B.keyboard.type('MINE'); await pause(900)
    await cell(A, 2, 0).click(); await A.keyboard.press('End'); await A.keyboard.type('YOURS'); await pause(500)
    await B.keyboard.press(`${MOD}+z`)
    ok(await wait(JSON.stringify([first, ['r1c0', 'r1c1abcd'], ['n0YOURS', 'n1']])), 'undo in one cell leaves the other person\'s cell alone, and does undo')
    // the whole table goes while somebody writes in it
    await cell(B, 1, 1).click(); await B.keyboard.press('End'); await B.keyboard.type(' keep me'); await pause(400)
    await gone(A, 'tb')
    ok(await until(A, () => window.bento.doc.pages[0].blocks.filter((b) => (b.html ?? '').replace(/&nbsp;/g, ' ') === 'keep me').length === 1) && /deleted/.test(await notice(B)), 'a table deleted under its writer: the words are kept, sent without another key, and B is told')

    // a line deleted, B silent afterwards; and two writers in it
    await sit(B, 's1'); await B.keyboard.type(' by B'); await sit(A, 's1', 0); await A.keyboard.type('by A, '); await pause(500)
    await gone(A, 's1'); await pause(700)
    const said = await A.evaluate(() => window.bento.doc.pages[0].blocks.map((b) => (b.html ?? '').replace(/&nbsp;/g, ' ')).filter((h) => /by [AB]/.test(h)))
    ok(said.join('|') === 'by B', `what B wrote reaches A without another key, once (${said.join('|')})`)
    // moved to another page: not deleted
    await sit(B, 's2'); await B.keyboard.type(' x'); await pause(400)
    await A.evaluate(() => window.bento.moveBlock('s2', { pageId: 'other' })); await pause(600)
    ok(await B.evaluate(() => window.bento.doc.pages.flatMap((p) => p.blocks).filter((b) => /second of three/.test(b.html ?? '')).length === 1) && /moved/.test(await notice(B)), 'a line moved to another page is there once, and B is told it was moved')
    // joined and split while B writes on
    // (120 to 140 ms in is when the space they typed is there and the word after it is not)
    for (const when of [130, 140, 200]) for (const [round, act] of [['joined', async () => { await A.keyboard.press('Home'); await A.keyboard.press('Backspace') }], ['split', async () => { await A.keyboard.press('Enter') }]]) {
      const ids = await A.evaluate((r) => window.bento.insertBlocks('pg', null, [{ type: 'p', html: `${r} first` }, { type: 'p', html: 'then this' }]), round)
      await until(B, (i) => !!window.host(i), ids[1])
      await sit(B, ids[1]); await sit(A, ids[1], 4)
      const go = (async () => { for (const c of ' and on') { await B.keyboard.type(c); await pause(45) } })()
      await pause(when); await act(); await go; await pause(600)
      const got = await A.evaluate((r) => { const l = window.bento.doc.pages[0].blocks.map((b) => (b.html ?? '').replace(/&nbsp;/g, ' ')); const i = l.findLastIndex((h) => h.startsWith(r)); return l.slice(i, i + 3) }, round)
      const want = round === 'joined' ? got[0] === 'joined firstthen this and on' && !/then|and on/.test(got[1]) : got[0] === 'split first' && got[1].trim() === 'then' && got[2].trim() === 'this and on'
      ok(want, `a line ${round} ${when} ms into a run B writes at its end: B's words stay with it, once (${JSON.stringify(got)})`)
    }
    // undo through formatting: letters keep their place and their order
    await B.locator('[data-edit="sel"]').click(); await B.keyboard.press('Home'); await B.keyboard.press('Shift+End'); await B.keyboard.press(`${MOD}+b`); await pause(500)
    const bold = await read(B, 'sel')
    await sit(A, 'sel', 10); await A.keyboard.type('HEL'); await pause(500)
    await sit(B, 'last'); await B.keyboard.type('!'); await pause(800)
    await A.keyboard.type('LO'); await pause(500)
    await B.keyboard.press(`${MOD}+z`); await pause(200); await B.keyboard.press(`${MOD}+z`)
    ok(/strong|<b>/.test(bold) && await both(A, B, 'sel', 'pick theseHELLO words out'), 'bold undone after they typed in the bold words: every letter where it was put')
    // three people, one line, one of them behind: the letters are put back once
    const C = await A.context().newPage()
    await C.route(/^https?:/, (r) => r.abort()); await C.routeWebSocket(/.*/, (w) => { w.close() })
    await C.goto(A.url()); await C.waitForFunction(() => window.bento?.doc); await pause(500)
    const three = await A.evaluate(() => window.bento.insertBlocks('pg', null, [{ type: 'p', html: 'end' }, { type: 'p', html: 'of three' }]))
    await until(B, (i) => !!window.host(i), three[1]); await until(C, (i) => !!window.host(i), three[1])
    await sit(B, three[1]); await sit(C, three[1]); await sit(A, three[1], 0)
    // A takes nothing in while a word is being composed, and joins the lines as it has them
    await A.evaluate(() => window.dispatchEvent(new Event('compositionstart')))
    await B.keyboard.type('XYZ'); await pause(900)
    await A.evaluate((ids) => { window.bento.updateBlock(ids[0], { html: 'endof three' }); window.bento.removeBlocks([ids[1]]); window.dispatchEvent(new Event('compositionend')) }, three)
    await pause(900)
    ok(await both(A, B, three[0], 'endof threeXYZ') && await C.evaluate((i) => window.H(i), three[0]) === 'endof threeXYZ', 'joined by somebody who had not seen the last letters, with two people in the line: there once')
    await C.close()
    // a line deleted, and a few letters added to another, in one go: not a join
    await B.locator('[data-edit="sel"]').click(); await pause(200)
    await A.evaluate(() => { const b = window.bento; const d = b.doc; b.updateBlock('b', { html: `${window.B('b').html} e` }); b.removeBlocks(['sel']); void d })
    await pause(700)
    ok(!/pick/.test(await read(A, 'b')) && / e$/.test(await read(A, 'b')) && !(await A.evaluate(() => window.bento.doc.pages[0].blocks.some((b) => /pick these/.test(b.html ?? '')))), 'a line deleted while another gets a letter it also had: deleted')
    // the page goes to the Trash: read-only, and nothing is said to be deleted
    await sit(B, 'last'); await pause(3800)
    await A.evaluate(() => window.bento.trashPage('pg')); await pause(500)
    ok(!/line/.test(await notice(B)) && await B.evaluate(() => /Last line!?/.test(window.H('last'))), 'the page put in the Trash: no word about a line')
    ok(!A.errors.length && !B.errors.length, `no errors (${[...A.errors, ...B.errors].slice(0, 2).join(' | ')})`)
    await close()
  }

  console.log('\na file that was shared, saved and opened again\n')
  {
    const { A, B, close } = await pair()
    await sit(A, 'a'); await A.keyboard.type('before'); await both(A, B, 'a', 'Alpha:before')
    const saved = await A.evaluate(() => { window.bento.doc.collab.on = true; delete window.bento.doc.collab.shared; return window.bento.serializeAuto() })
    await close()
    const file = join(dir, 'again.bento.html')
    writeFileSync(file, saved)
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } })
    const open = async () => {
      const p = await ctx.newPage()
      p.errors = []
      p.on('pageerror', (e) => p.errors.push(e.message))
      await p.route(/^https?:/, (r) => r.abort())
      await p.routeWebSocket(/.*/, (w) => { w.close() })
      await p.addInitScript(HELPERS)
      await p.goto(pathToFileURL(file).href, { timeout: 30000 })
      await p.waitForFunction(() => window.bento?.doc, null, { timeout: 8000 }).catch(() => {})
      return p
    }
    const C = await open(), D = await open()
    await pause(400)
    await sit(D, 'b'); await sit(C, 'a')
    await C.keyboard.type(' again'); await pause(400); await D.keyboard.type('here')
    ok(await both(C, D, 'a', 'Alpha:before again') && await both(C, D, 'b', 'Bravo:here'), 'two copies of it open, and take each other\'s letters')
    ok(!C.errors.length && !D.errors.length, `no errors (${[...C.errors, ...D.errors].slice(0, 2).join(' | ')})`)
    await ctx.close()
  }

  console.log('\na page longer than the window\n')
  {
    const { A, B, close } = await pair(FIXTURE(Array.from({ length: 60 }, (_, i) => P(`f${i}`, `Filler ${i}`))))
    await sit(B, 'f40')
    const top = () => B.evaluate(() => window.host('f40').getBoundingClientRect().top)
    const y = await top()
    await sit(A, 'top')
    for (let i = 0; i < 5; i++) { await A.keyboard.press('Enter'); await A.keyboard.type('more') }
    await until(B, () => window.bento.doc.pages[0].blocks.filter((b) => b.html === 'more').length === 5)
    await pause(450)
    const now = await top()
    ok(Math.abs(now - y) < 2, `five lines added above: the line B is on stays where it was on the screen (moved ${Math.round(now - y)} px)`)
    await close()
  }

  }
  if (process.argv.includes('--fuzz')) {
    console.log('\nany edit at all: the page patched is the page drawn whole\n')
    const N = 160
    const { A, B, close } = await pair({ format: 'bento/spaces', version: 1, title: 'Fuzz', home: 'pg', docId: 'fuzz-rig', theme: { measure: 720 },
      footnotes: { 1: 'n one', 2: 'n two' },
      fields: [{ key: 'status', label: 'Status', vt: 'select', options: [{ id: 'todo', label: 'To do' }, { id: 'done', label: 'Done' }] }],
      pages: [{ id: 'pg', title: 'Fuzz', blocks: [P('x0', 'start'), P('x1', 'two')] }, { id: 'other', title: 'Other', blocks: [P('o1', 'elsewhere')] }] })
    await sit(B, 'x0')
    let bad = 0, kept = 0
    const did = {}
    for (let i = 0; i < N; i++) {
      const what = await A.evaluate((i) => {
        let r = (Math.imul(i + 1, 2654435761) >>> 0)
        const rnd = (n) => { r = (Math.imul(r ^ (r >>> 13), 1597334677) + 12345) >>> 0; return (r >>> 7) % n }
        const bento = window.bento, bl = bento.getPage('pg').blocks
        const some = () => bl[rnd(bl.length)].id
        const mk = (k) => [
          { type: 'p', html: `para ${i}` }, { type: 'bullet', html: `item ${i}` }, { type: 'number', html: `num ${i}` }, { type: 'todo', html: `do ${i}` },
          { type: 'h2', html: `Head ${i}` }, { type: 'h3', html: `Toggled ${i}`, toggle: true, open: true }, { type: 'toggle', html: `fold ${i}`, open: true },
          { type: 'callout', html: `mind ${i}`, tone: 'warning' }, { type: 'quote', html: `q ${i}` }, { type: 'divider' }, { type: 'code', html: `let a = ${i}`, lang: 'js' },
          { type: 'toc' }, { type: 'embed', page: 'other', html: 'Other' }, { type: 'p', html: `ref[^${1 + rnd(2)}]` }, { type: 'p', html: `<a href="#p/other">Other</a> ${i}` },
          { type: 'p', html: `rent = ${i}` }, { type: 'p', html: 'rent * 2 =' }, { type: 'math', html: 'a^2' }, { type: 'table', rows: [['a', 'b'], ['c', 'd']], html: 'a b' },
          { type: 'columns' },
        ][k]
        const k = rnd(12)
        try {
          if (k < 5 || bl.length < 4) { const b = mk(rnd(20)); const res = bento.insertBlocks('pg', some(), [b]); return `insert ${b.type} ${JSON.stringify(res).slice(0, 60)}` }
          if (k < 6) { const id = some(); if (id === 'x0') return 'nothing'; bento.removeBlocks([id]); return `remove ${id}` }
          if (k < 8) { const id = some(), to = some(); if (id === 'x0') return 'nothing'; bento.moveBlock(id, { afterId: to }); return `move ${id} after ${to}` }
          if (k < 9) { const id = some(), under = some(); if (id === 'x0') return 'nothing'; bento.moveBlock(id, { parent: under }); return `nest ${id} in ${under}` }
          if (k < 10) { const id = some(); bento.updateBlock(id, { html: `edited ${i} #tag` }); return `text ${id}` }
          if (k < 11) { const id = some(); bento.updateBlock(id, { done: true, open: rnd(2) === 0 }); return `flags ${id}` }
          const id = some(); bento.updateBlock(id, { type: ['p', 'bullet', 'h2', 'todo', 'quote'][rnd(5)] }); return `type ${id}`
        } catch (e) { return `refused ${e.message}` }
      }, i)
      did[what.split(' ')[0]] = (did[what.split(' ')[0]] ?? 0) + 1
      const body = (p) => p.evaluate(() => JSON.stringify(window.bento.getPage('pg').blocks))
      const want = await body(A)
      for (let t = 0; t < 60 && await body(B) !== want; t++) await pause(25)
      // drawn whole on A (its own edit); patched on B
      const face = (p) => p.evaluate(() => {
        const c = document.querySelector('.sp-page-inner').cloneNode(true)
        for (const x of c.querySelectorAll('*')) {
          x.classList.remove('sp-bsel'); if (x.className === '') x.removeAttribute('class')
          x.removeAttribute('style'); x.removeAttribute('data-ph'); x.removeAttribute('id'); x.removeAttribute('aria-describedby')
          if (x.childNodes.length) x.normalize()
        }
        return c.innerHTML.replace(/ data-ph="[^"]*"/g, '')
      })
      let a = '', b = ''
      await A.evaluate(() => window.bento.goToPage?.('pg'))
      for (let t = 0; t < 40; t++) { [a, b] = [await face(A), await face(B)]; if (a === b) break; await pause(50) }
      if (a !== b) {
        bad++
        let d = 0; while (a[d] === b[d]) d++
        if (bad < 6) console.log(`        step ${i}, ${what}\n        whole   …${a.slice(Math.max(0, d - 80), d + 140)}\n        patched …${b.slice(Math.max(0, d - 80), d + 140)}`)
        if (bad > 5) break
      }
      if ((await B.evaluate(() => window.caret()))?.startsWith('x0:')) kept++
    }
    const live = await B.evaluate(() => ({ n: window.bento.getPage('pg').blocks.length, kinds: new Set(window.bento.getPage('pg').blocks.map((b) => b.type)).size, nested: window.bento.getPage('pg').blocks.filter((b) => b.parent).length, dom: document.querySelectorAll('.sp-page-inner [data-block-id]').length }))
    console.log('        ', did, live)
    ok(!bad, `${N} edits of every kind — added, removed, moved, nested, retyped: the page is what a whole redraw gives (${bad} differ)`)
    ok(kept === N, `and the caret never left its line (${kept} of ${N})`)
    ok(!A.errors.length && !B.errors.length, `no errors (${[...A.errors, ...B.errors].slice(0, 2).join(' | ')})`)
    await close()
  }

  if (process.argv.includes('--long')) {
    console.log('\n2,000 blocks\n')
    const { A, B, close } = await pair(FIXTURE(Array.from({ length: 2000 }, (_, i) => P(`f${i}`, `Paragraph ${i} of a page long enough that drawing it again is felt at every letter.`))))
    const cdp = await B.context().newCDPSession(B)
    await cdp.send('Performance.enable')
    const busy = async () => { const m = (await cdp.send('Performance.getMetrics')).metrics; return m.find((x) => x.name === 'TaskDuration').value * 1000 }
    await sit(B, 'b'); await sit(A, 'a'); await pause(1500)
    const cost = async (p) => {
      const each = []
      for (let i = 0; i < 12; i++) { const t = await busy(); await p.keyboard.type(LET[i]); await pause(700); each.push(await busy() - t) }
      return each.sort((x, y) => x - y)[6]
    }
    const idle = await (async () => { const e = []; for (let i = 0; i < 6; i++) { const t = await busy(); await pause(700); e.push(await busy() - t) } return e.sort((x, y) => x - y)[3] })()
    const mine = await cost(B) - idle, theirs = await cost(A) - idle
    ok(await both(A, B, 'a', `Alpha:${LET.slice(0, 12)}`), 'every letter typed there is here')
    ok(theirs <= mine * 1.15, `a letter typed there costs B ${theirs.toFixed(0)} ms of work, one typed here ${mine.toFixed(0)} ms (an idle spell ${idle.toFixed(0)})`)
    await close()
  }
} catch (e) {
  ok(false, `the rig stopped: ${String(e?.message ?? e).split('\n')[0]}`)
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
