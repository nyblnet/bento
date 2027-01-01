#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT SOMEBODY TYPED IN A DECK STANDS, OR THEY ARE TOLD: two people apart, in the built app, with real mouse and keys.
//
//   npm run build:single --prefix slides && node scripts/test-slides-typed-stands-browser.mjs [--only <words>] [--minutes 11]
//
// As test-spaces-typed-stands-browser.mjs: both are cut off, Ann types a word, Bob does something to the same place without
// having seen it, the clocks move on, they meet. Read: is the word there, once, and was Ann shown it.
//
// Where it is gone and she is shown it, she takes the button that puts it back: then it is there for both.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d }
const ONLY = arg('--only', ''), MINUTES = Number(arg('--minutes', 11))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const NEW = new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url)
const dir = mkdtempSync(join(tmpdir(), 'slides-stands-')), away = new Set(), world = relayWorld()
world.unreachable = (tag) => away.has(tag)
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND'] })
const shell = readFileSync(NEW, 'utf8'), BLOCK = /(id="bento-doc"[^>]*>)([\s\S]*?)(<\/script>)/
let n = 0
const put = (doc) => { const f = join(dir, `${++n}.bento.html`); writeFileSync(f, doc ? shell.replace(BLOCK, (_, a, _b, z) => a + JSON.stringify(doc).replace(/</g, '\\u003c') + z) : shell); return pathToFileURL(f).href }
async function person(tag, name, url) {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await c.route(/^https?:/, (r) => r.abort()); await world.attach(c, tag); await world.attachBlobs(c, tag)
  await c.addInitScript((name) => {
    try { localStorage.setItem('bento-auto-check', 'off'); localStorage.setItem('bento-author', name) } catch { /* none */ }
    const D = Date, real = D.now.bind(D)
    window.__on = 0
    window.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(real() + window.__on) } static now() { return real() + window.__on } }
    window.__told = []
    setInterval(() => { for (const e of document.querySelectorAll('[class*=toast],[class*=banner],[class*=notice],[role=status],[role=alert],[aria-live]')) { const t = e.textContent.trim(); if (t && !window.__told.includes(t)) window.__told.push(t) } }, 40)
  }, name)
  const p = await c.newPage(); p.say = 'said'; p.on('dialog', (d) => d.accept(d.type() === 'prompt' ? p.say : undefined))
  await p.goto(url); await p.waitForFunction(() => window.bento?.doc?.collab && document.querySelector('.ed-title')); await wait(900)
  return p
}
const body = (p) => p.evaluate(() => JSON.stringify([window.bento.doc.slides, window.bento.doc.title]))

// ---- hands
const at = (p, sel) => p.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] }, sel)
const off = async (p) => { await p.keyboard.press('Escape'); await wait(120); await p.keyboard.press('Escape'); await wait(300) }
const text = (id, w) => async (p) => { await p.mouse.dblclick(...await at(p, `.ed-scroll [data-el-id="${id}"]`)); await wait(250); await p.keyboard.press('End'); await p.keyboard.type(w); await off(p) }
const cell = (k, w) => async (p) => {
  const xy = await p.evaluate((k) => { const c = document.querySelectorAll('.ed-scroll [data-el-id="tb"] td, .ed-scroll [data-el-id="tb"] th')[k]?.getBoundingClientRect(); return c && [c.left + c.width / 2, c.top + c.height / 2] }, k)
  await p.mouse.dblclick(...xy); await wait(300); await p.keyboard.press('End'); await p.keyboard.type(w); await off(p) }
const notes = (w) => async (p) => {
  const area = p.locator('textarea[class*=notes]').first()
  if (!await area.isVisible()) { await p.getByRole('button', { name: 'Speaker notes' }).last().click(); await wait(400) }
  await area.click(); await p.keyboard.press('ControlOrMeta+End'); await p.keyboard.type(w); await wait(300); await p.evaluate(() => document.activeElement?.blur()); await wait(300)
}
const remark = (w) => async (p) => { p.say = w; await p.keyboard.press('c'); await wait(200); await p.mouse.click(...await at(p, '.ed-scroll [data-el-id="z"]')); await wait(500); await off(p) }
const title = (w) => async (p) => { await p.locator('.ed-title').first().click(); await p.keyboard.press('End'); await p.keyboard.type(w); await p.keyboard.press('Enter'); await wait(300); await p.evaluate(() => document.activeElement?.blur()) }
const remove = (id) => async (p) => { await p.mouse.click(...await at(p, `.ed-scroll [data-el-id="${id}"]`)); await wait(250); await p.keyboard.press('Backspace'); await wait(400) }
const undo = async (p) => { await p.keyboard.press('ControlOrMeta+z'); await wait(400) }
/** the name of a series, in the panel beside the slide */
const series = (w) => async (p) => {
  await p.mouse.click(...await at(p, '.ed-scroll [data-el-id="ch"]')); await wait(400)
  const f = p.locator('.ed-series-name').first(); await f.scrollIntoViewIfNeeded(); await f.click(); await p.keyboard.press('End'); await p.keyboard.type(w); await p.keyboard.press('Tab'); await wait(300); await off(p)
}
const slideGone = async (p) => { await p.locator('.ed-thumb').first().hover(); await wait(300); await p.locator('.ed-thumb').first().locator('.ed-thumb-tools button').last().click(); await wait(500) }
const then = (...f) => async (p) => { for (const x of f) await x(p) }

const W = 'ANNA'
const CASES = [
  ['a word in a cell; Bob types in another cell', cell(3, W), cell(8, 'bob')],
  ['a word in a cell; Bob types in another cell and takes it back', cell(3, W), then(cell(8, 'bob'), undo)],
  ['a word in the speaker notes; Bob writes there, too', notes(W), notes('bob')],
  ['a word in a text; Bob types in it, too', text('t', W), text('t', 'bob')],
  ['a word in a text; Bob deletes it and takes it back', text('t', W), then(remove('t'), undo)],
  ['a word in a text; Bob deletes it', text('t', W), remove('t')],
  ['a word in the notes; Bob types in a text', notes(W), text('t', 'bob')],
  ['a remark; Bob remarks on the same slide, too', remark(W), remark('bob')],
  ['a word in the notes; Bob types there and takes it back', notes(W), then(notes('bob'), undo)],
  ['the title of the deck; Bob types in it, too', title(W), title('bob')],
  ['a series of a chart; Bob names it, too', series(W), series('bob')],
  ['a word in a text; Bob deletes the slide', text('t', W), slideGone],
]
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const maker = await person('maker', 'Zoe', put(null))
const base = await maker.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc))); await maker.context().close()
const box = (id, y, html) => ({ id, type: 'text', x: 100, y, w: 900, h: 70, rotation: 0, opacity: 1, html, fontSize: 32, color: '#111111', align: 'left', valign: 'top' })
const { mintCollab } = await (async () => { const { register } = await import('node:module'); register('./lib/ts-resolve-hooks.mjs', import.meta.url); return import('../kernel/src/sync/online.ts') })()
async function play([name, ann, bob], busier, first) {
  const c = { ...await mintCollab(), on: true, shared: true }, tag = `${++n}`
  const doc = { ...base, docId: `stands-${process.pid}-${tag}`, title: 'Deck ', collab: c, slides: [{  ...base.slides[0], id: 's1', background: '#ffffff', notes: 'notes ', elements: [box('t', 60, 'second line '), box('z', 160, 'elsewhere '),
    { id: 'tb', type: 'table', x: 100, y: 300, w: 900, h: 300, rotation: 0, opacity: 1, columns: [{ w: 1 }, { w: 1 }, { w: 1 }], rows: [['x', 'y', 'z'], ['1', '2', '3'], ['4', '5', '6']].map((r) => ({ cells: r.map((html) => ({ html })) })), header: true, style: {} }] }] }
  doc.slides[0].elements.push({ id: 'ch', type: 'chart', x: 1010, y: 40, w: 250, h: 230, rotation: 0, opacity: 1, option: { xAxis: { type: 'category', data: ['a', 'b'] }, yAxis: { type: 'value' }, series: [{ type: 'bar', name: 'one', data: [1, 2] }] } })
  doc.slides.push({ ...base.slides[0], id: 's2', background: '#ffffff', notes: '', elements: [box('u', 60, 'the second slide ')] })
  for (const x of doc.slides) delete x.comments
  const url = put(doc), A = await person(`a${tag}`, 'Ann', url), B = await person(`b${tag}`, 'Bob', url)
  try {
    await wait(1500)
    for (const t of [`a${tag}`, `b${tag}`]) { away.add(t); for (const s of world.open()) if (s.tag === t) s.cut() }
    await wait(300)
    await text('z', 'more to say here and there')(busier === 'Ann' ? A : B)
    await ann(A); const was = await body(B); await bob(B); await wait(400)
    if (/takes it back$/.test(name) && await body(B) !== was) return { name, busier, first, out: 'Bob did not take it back whole' }
    const mine = (await body(A)).split(W).length - 1
    if (mine !== 1) return { name, busier, first, out: `Ann's act did not work (${mine})` }
    for (const p of [A, B]) await p.evaluate((m) => { window.__on = m * 60_000; window.__told = [] }, MINUTES)
    for (const [p, t] of first === 'Ann' ? [[A, `a${tag}`], [B, `b${tag}`]] : [[B, `b${tag}`], [A, `a${tag}`]]) { away.delete(t); await p.evaluate(() => dispatchEvent(new Event('online'))); await wait(2500) }
    const t = Date.now()
    while (Date.now() - t < 20_000 && (await body(A) !== await body(B) || !(await body(A)).includes('more to say'))) await wait(100)
    await wait(1800)
    const a = await body(A), k = a.split(W).length - 1, told = async (p) => (await p.evaluate(() => window.__told)), ann0 = await told(A), same = a === await body(B)
    let back = ''
    if (!k && ann0.some((x) => x.includes(W))) {
      await A.locator('.ed-words .ed-btn-primary').last().click(); await wait(400)
      const t = Date.now(); while (Date.now() - t < 8000 && !(await body(B)).includes(W)) await wait(100)
      await wait(900)
      const [x, y] = [await body(A), await body(B)]
      back = x === y && x.split(W).length === 2 && !await A.locator('.ed-words').count() ? 'and back' : `and NOT BACK (${x === y}, ${x.split(W).length - 1}, ${await A.locator('.ed-words').allTextContents()})`
    }
    return { name, busier, first, out: `${same ? '' : 'NOT THE SAME; '}${k === 1 ? 'there' : k ? `there ${k} times` : 'GONE'}`, ann: ann0, back }
  } finally { await A.context().close(); await B.context().close() }
}
const jobs = CASES.filter((c) => c[0].includes(ONLY)).flatMap((c) => [['Ann', 'Ann'], ['Bob', 'Ann'], ['Bob', 'Bob']].map(([b, f]) => [c, b, f])), done = []
await Promise.all(Array.from({ length: 4 }, async () => { while (jobs.length) { const j = jobs.shift(); done.push(await play(...j).catch((e) => ({ name: j[0][0], busier: j[1], first: j[2], out: String(e).split('\n')[0] }))) } }))
for (const c of CASES) {
  const l = done.filter((x) => x.name === c[0]), quiet = (d) => d.out === 'GONE' && !d.ann.some((x) => x.includes(W))
  if (!l.length) continue
  const say = l.map((d) => `more by ${d.busier}, ${d.first} back first: ${d.out}${d.out === 'GONE' ? (quiet(d) ? ', nobody told' : `, Ann is shown it ${d.back}`) : ''}`).join('; '), odd = l.some((d) => d.out !== 'there' && d.out !== 'GONE')
  ok(!odd && !l.some(quiet) && !l.some((d) => /NOT BACK/.test(d.back)), `${c[0]}: ${say}`)
}
await browser.close(); rmSync(dir, { recursive: true, force: true })
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
