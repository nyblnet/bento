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
// SILENT names the cases in which the word is gone and Ann is told nothing, as of 29 December 2026. Any other loss is red, and so
// is a case of SILENT that is never silent any more: take it out.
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
]
const SILENT = (name) => !/^a word in the notes; Bob types in a text$|^a word in a text; Bob types in it, too$/.test(name)
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const maker = await person('maker', 'Zoe', put(null))
const base = await maker.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc))); await maker.context().close()
const box = (id, y, html) => ({ id, type: 'text', x: 100, y, w: 900, h: 70, rotation: 0, opacity: 1, html, fontSize: 32, color: '#111111', align: 'left', valign: 'top' })
const { mintCollab } = await (async () => { const { register } = await import('node:module'); register('./lib/ts-resolve-hooks.mjs', import.meta.url); return import('../kernel/src/sync/online.ts') })()
async function play([name, ann, bob], busier, first) {
  const c = { ...await mintCollab(), on: true, shared: true }, tag = `${++n}`
  const doc = { ...base, docId: `stands-${process.pid}-${tag}`, title: 'Deck ', collab: c, slides: [{ ...base.slides[0], id: 's1', background: '#ffffff', notes: 'notes ', elements: [box('t', 60, 'second line '), box('z', 160, 'elsewhere '),
    { id: 'tb', type: 'table', x: 100, y: 300, w: 900, h: 300, rotation: 0, opacity: 1, columns: [{ w: 1 }, { w: 1 }, { w: 1 }], rows: [['x', 'y', 'z'], ['1', '2', '3'], ['4', '5', '6']].map((r) => ({ cells: r.map((html) => ({ html })) })), header: true, style: {} }] }] }
  delete doc.slides[0].comments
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
    const a = await body(A), k = a.split(W).length - 1, told = async (p) => (await p.evaluate(() => window.__told))
    return { name, busier, first, out: `${a === await body(B) ? '' : 'NOT THE SAME; '}${k === 1 ? 'there' : k ? `there ${k} times` : 'GONE'}`, ann: await told(A) }
  } finally { await A.context().close(); await B.context().close() }
}
const jobs = CASES.filter((c) => c[0].includes(ONLY)).flatMap((c) => [['Ann', 'Ann'], ['Bob', 'Ann'], ['Bob', 'Bob']].map(([b, f]) => [c, b, f])), done = []
await Promise.all(Array.from({ length: 4 }, async () => { while (jobs.length) { const j = jobs.shift(); done.push(await play(...j).catch((e) => ({ name: j[0][0], busier: j[1], first: j[2], out: String(e).split('\n')[0] }))) } }))
for (const c of CASES) {
  const l = done.filter((x) => x.name === c[0]), quiet = (d) => d.out === 'GONE' && !d.ann.some((x) => x.includes(W))
  if (!l.length) continue
  const say = l.map((d) => `more by ${d.busier}, ${d.first} back first: ${d.out}${d.out === 'GONE' ? (quiet(d) ? ', nobody told' : ', Ann is shown it') : ''}`).join('; '), odd = l.some((d) => d.out !== 'there' && d.out !== 'GONE')
  if (odd) ok(false, `${c[0]}: ${say}`)
  else if (SILENT(c[0])) ok(l.some(quiet), `${c[0]}: ${say}${l.some(quiet) ? ' (known)' : '. Never silent any more: take it out of SILENT'}`)
  else ok(!l.some(quiet), `${c[0]}: ${say}`)
}
await browser.close(); rmSync(dir, { recursive: true, force: true })
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
