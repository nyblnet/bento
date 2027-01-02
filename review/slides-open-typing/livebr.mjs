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
import { relayWorld } from '/tmp/claude-0/s/728445215933/scratchpad/rdnew/scripts/lib/relay-route.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const ROOT = '/tmp/claude-0/s/728445215933/scratchpad/rdnew'
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d }
const ONLY = arg('--only', ''), MINUTES = Number(arg('--minutes', 11))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const NEW = (process.env.OLD ? '/tmp/claude-0/s/728445215933/scratchpad/rdold' : '/tmp/claude-0/s/728445215933/scratchpad/rdnew') + '/slides/dist-single/Bento_Slides.bento.html'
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
const W = 'ANNA', maker = await person('maker', 'Zoe', put(null))
const base = await maker.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc))); await maker.context().close()
const box = (id, y, html) => ({ id, type: 'text', x: 100, y, w: 900, h: 70, rotation: 0, opacity: 1, html, fontSize: 32, color: '#111111', align: 'left', valign: 'top' })
const { mintCollab } = await (async () => { const { register } = await import('node:module'); register(ROOT + '/scripts/lib/ts-resolve-hooks.mjs', import.meta.url); return import(ROOT + '/kernel/src/sync/online.ts') })()
const edit = (p, f) => p.evaluate(`(() => { const d = window.bento.doc; (${f})(d); window.bento.sync.flush() })()`)
/** she opens it and types, and has not left it yet */
const typing = (id, w) => async (p) => { await p.mouse.dblclick(...await at(p, `.ed-scroll [data-el-id="${id}"]`)); await wait(250); await p.keyboard.press('End'); await p.keyboard.type(w) }
const typingCell = (k, w) => async (p) => { const xy = await p.evaluate((k) => { const c = document.querySelectorAll('.ed-scroll [data-el-id="tb"] td, .ed-scroll [data-el-id="tb"] th')[k].getBoundingClientRect(); return [c.left + c.width / 2, c.top + c.height / 2] }, k); await p.mouse.dblclick(...xy); await wait(300); await p.keyboard.press('End'); await p.keyboard.type(w) }
const CASES = [
  ['she is typing in a text box, he deletes the box', typing('t', W), (b) => edit(b, 'd => { d.slides[0].elements = d.slides[0].elements.filter((e) => e.id !== "t") }'), off],
  ['she is typing in a text box, he deletes the slide', typing('t', W), (b) => edit(b, 'd => { d.slides.splice(0, 1) }'), off],
  ['she is typing in a text box, he types BOB in it, too', typing('t', W), (b) => edit(b, 'd => { const e = d.slides[0].elements.find((e) => e.id === "t"); e.html = "BOB " + e.html }'), off],
  ['she is typing in a cell (the 2), he puts in a row above it with BOB where the 2 was', typingCell(4, W), (b) => edit(b, 'd => { const e = d.slides[0].elements.find((e) => e.id === "tb"); const r = JSON.parse(JSON.stringify(e.rows)); r.splice(1, 0, { cells: [{ html: "new" }, { html: "BOB" }, { html: "" }] }); e.rows = r }'), off],
  ['she is typing in a cell (the 2), he makes that cell BOB', typingCell(4, W), (b) => edit(b, 'd => { const e = d.slides[0].elements.find((e) => e.id === "tb"); const r = JSON.parse(JSON.stringify(e.rows)); r[1].cells[1].html = "BOB"; e.rows = r }'), off],
  ['she is typing in a cell (the 2), he deletes that row', typingCell(4, W), (b) => edit(b, 'd => { const e = d.slides[0].elements.find((e) => e.id === "tb"); const r = JSON.parse(JSON.stringify(e.rows)); r.splice(1, 1); e.rows = r }'), off],
]
const say = (d) => JSON.stringify(d.slides.map((s) => s.elements.filter((e) => ['t', 'tb'].includes(e.id)).map((e) => e.html ?? e.rows.map((r) => r.cells.map((c) => c.html).join('|')))))
for (const [name, ann, bob, end] of CASES) {
  const c = { ...await mintCollab(), on: true, shared: true }, tag = `${++n}`
  const doc = { ...base, docId: `live-${process.pid}-${tag}`, title: 'Deck ', collab: c, slides: [{ ...base.slides[0], id: 's1', background: '#ffffff', notes: 'notes ', elements: [box('t', 60, 'second line '), box('z', 160, 'elsewhere '),
    { id: 'tb', type: 'table', x: 100, y: 300, w: 900, h: 300, rotation: 0, opacity: 1, columns: [{ w: 1 }, { w: 1 }, { w: 1 }], rows: [['x', 'y', 'z'], ['1', '2', '3'], ['4', '5', '6']].map((r) => ({ cells: r.map((html) => ({ html })) })), header: true, style: {} }] }] }
  doc.slides.push({ ...base.slides[0], id: 's2', background: '#ffffff', notes: '', elements: [box('u', 60, 'the second slide ')] })
  for (const x of doc.slides) delete x.comments
  const url = put(doc), A = await person(`a${tag}`, 'Ann', url), B = await person(`b${tag}`, 'Bob', url)
  try {
    await wait(12000) // both have been there for a while
    for (const p of [A, B]) await p.evaluate(() => { window.__told = [] })
    await ann(A); await bob(B); await wait(2500); await end(A); await wait(3500)
    const [a, b] = [await A.evaluate(() => window.bento.doc), await B.evaluate(() => window.bento.doc)], t = async (p) => JSON.stringify((await p.evaluate(() => window.__told)).filter((x) => /wrote|written|deleted/i.test(x)))
    console.log(`${process.env.OLD ? 'main' : 'new '} ${name}: ${say(a)}${say(a) === say(b) ? '' : ' DIFFER ' + say(b)}; Ann is shown ${await t(A)}, Bob ${await t(B)}`)
  } catch (e) { console.log(name, String(e).slice(0, 200)) } finally { await A.context().close(); await B.context().close() }
}
await browser.close(); rmSync(dir, { recursive: true, force: true }); process.exit(0)
