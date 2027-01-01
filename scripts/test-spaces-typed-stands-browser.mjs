#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT SOMEBODY TYPED STANDS, OR THEY ARE TOLD: the cases of test-spaces-typed-stands.ts by hand, in the built app.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-typed-stands-browser.mjs [--only <words>] [--minutes 11]
//
// Ann and Bob in two browsers that share only the real relay code. Both are cut off; Ann types a word, goes on to another line;
// Bob does something to the same place without having seen it; the clocks move on; they meet. Real mouse and keys. Read: is
// the word there, for both, once; and every sentence either of them was shown from the moment they met.
//
// Then the other way round: Ann closes her file and opens it again, and Bob, who had seen all of it before, changes a cell of hers
// and deletes a row; once after he deleted the whole table and took it back. That stands, and nobody is told anything.
//
// SILENT names the cases in which the word is gone and Ann is told nothing, as of 30 December 2026. In every other case it is
// there or she is shown it. One of SILENT that is never silent any more is red as well: take it out.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d }
const ONLY = arg('--only', ''), MINUTES = Number(arg('--minutes', 11))
let n = 0
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const shell = readFileSync(process.env.SPACES_SHELL ?? new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url), 'utf8')
const OPEN = 'id="bento-doc">', at = shell.indexOf(OPEN) + OPEN.length, end = shell.indexOf('</' + 'script>', at)
const dir = mkdtempSync(join(tmpdir(), 'spaces-stands-')), away = new Set(), world = relayWorld()
world.unreachable = (tag) => away.has(tag)
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND'] })
const file = (d) => { const f = join(dir, `${++n}.bento.html`); writeFileSync(f, shell.slice(0, at) + JSON.stringify(d).replace(/</g, '\\u003c') + shell.slice(end)); return pathToFileURL(f).href }
async function context(tag, name) {
  const c = await browser.newContext({ viewport: { width: 1300, height: 950 } })
  await c.route(/^https?:/, (r) => r.abort())
  await world.attach(c, tag)
  await c.addInitScript((name) => {
    try { localStorage.setItem('bento-auto-check', 'off'); localStorage.setItem('bento-author', name) } catch { /* none */ }
    const real = Date.now.bind(Date), D = Date
    window.__on = 0
    window.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(real() + window.__on) } static now() { return real() + window.__on } }
    window.__told = []
    setInterval(() => { for (const e of document.querySelectorAll('.sp-banner, .sp-notice, .sp-status')) { const t = e.textContent.trim(); if (t && !window.__told.includes(t)) window.__told.push(t) } }, 40)
  }, name)
  return c
}
async function open(c, url) {
  const p = await c.newPage()
  p.say = 'said'; p.on('dialog', (d) => d.accept(d.type() === 'prompt' ? p.say : undefined))
  await p.goto(url); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-page-inner'))
  return p
}
const now = (p) => p.evaluate(() => JSON.parse(new DOMParser().parseFromString(window.bento.serialize(), 'text/html').querySelector('#bento-doc').textContent))
const body = (p) => p.evaluate(() => JSON.stringify(window.bento.doc.pages))
const said = (p) => p.evaluate(() => JSON.stringify(window.bento.doc.pages.map((x) => [x.title, x.aliases, x.comments, x.blocks.map((b) => [b.rows ?? (b.type === 'prop' ? b.value : b.html), b.comments, b.caption])])))
const cut = (t) => { away.add(t); for (const s of world.log.sockets) if (s.open && s.tag === t) s.cut() }

// ---- hands
const line = (p, id) => p.locator(`[data-edit="${id}"]`).first().click()
const write = (id, w) => async (p) => { await line(p, id); await p.keyboard.press('End'); await p.keyboard.type(w); await wait(700) }
const rest = async (p) => { await line(p, 'b0'); await wait(700) }
const cell = (i, w) => async (p) => { await p.locator('[data-cell="tb"]').nth(i).click(); await p.keyboard.press('End'); await p.keyboard.type(w); await wait(700) }
const undo = async (p) => { await p.keyboard.press('ControlOrMeta+z'); await wait(500) }
const joinUp = (id) => async (p) => { await line(p, id); await p.keyboard.press('Home'); await p.keyboard.press('Backspace'); await wait(700) }
const remove = (id) => async (p) => { await line(p, id); await p.keyboard.press('Escape'); await wait(150); await p.keyboard.press('Backspace'); await wait(700) }
const cutPaste = (from, to) => async (p) => { await line(p, from); await p.keyboard.press('Escape'); await wait(150); await p.keyboard.press('ControlOrMeta+x'); await wait(500); await line(p, to); await p.keyboard.press('End'); await p.keyboard.press('Enter'); await p.keyboard.press('ControlOrMeta+v'); await wait(700) }
const title = (w) => async (p) => { await p.locator('[data-page-title]').first().click(); await p.keyboard.press('End'); await p.keyboard.type(w); await wait(300); await rest(p) }
const prop = (w) => async (p) => { await p.locator('.sp-prop-val').first().click(); await wait(300); await p.keyboard.press('ControlOrMeta+a'); await p.keyboard.type(w); await p.keyboard.press('Enter'); await wait(500) }
const remark = (w) => async (p) => { p.say = w; await p.keyboard.press('ControlOrMeta+Shift+p'); await wait(300); await p.keyboard.type('Comment on this page'); await wait(200); await p.keyboard.press('Enter'); await wait(600) }
const then = (...f) => async (p) => { for (const x of f) await x(p) }

const W = 'ANNA'
const CASES = [
  ['a word in a cell; Bob types in another cell', cell(4, W), cell(8, 'bob')],
  ['a word in a cell; Bob types in another cell and takes it back', cell(4, W), then(cell(8, 'bob'), undo)],
  ['a word in a line; Bob deletes the line and takes it back', write('b2', W), then(remove('b2'), undo)],
  ['a word in a line; Bob joins it to the line above and takes it back', write('b2', W), then(joinUp('b2'), undo)],
  ['a word in a line; Bob joins it to the line above', write('b2', W), joinUp('b2')],
  ['a word in a line; Bob cuts it and pastes it below', write('b2', W), cutPaste('b2', 'b3')],
  ['a property; Bob types another value and takes it back', prop(W), then(prop('bob'), undo)],
  ['a property; Bob types another value', prop(W), prop('bob')],
  ['the title; Bob types in it, too', title(W), title('bob')],
  ['the title; Bob types in it and takes it back', title(W), then(title('bob'), undo)],
  ['a remark on the page; Bob remarks, too', remark(W), remark('bob')],
]
const SILENT = () => false
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }

const base = { format: 'bento/spaces', version: 1, title: 'Two', home: 'pg', theme: {}, pages: [
  { id: 'pg', title: 'Page', blocks: [{ id: 'pr', type: 'prop', key: 'project', value: 'plan', html: 'Project: plan' }, ...[0, 1, 2, 3, 4].map((i) => ({ id: `b${i}`, type: 'p', html: `line ${i} ` })), { id: 'tb', type: 'table', rows: [['x', 'y', 'z'], ['1', '2', '3'], ['4', '5', '6']], html: 'x y' }] },
  { id: 'q', title: 'Other', blocks: [{ id: 'q1', type: 'p', html: 'other' }] }] }
/** a file of the document as it is when it goes live */
async function live() {
  const c0 = await context('first', 'Zoe'), f = await open(c0, file({ ...base, docId: `stands-${process.pid}-${++n}` }))
  await f.evaluate(() => { [...document.querySelectorAll('button')].find((b) => /^(Share|Not sharing yet)/.test(b.textContent.trim() || b.getAttribute('aria-label') || b.title))?.click() }); await wait(300)
  await f.evaluate(() => { [...document.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim().startsWith('Go live'))?.click() }); await wait(600)
  const url = file(await now(f)); await c0.close()
  return url
}
async function again(name, between) {
  const url = await live(), ca = await context(`a${n}`, 'Ann'), cb = await context(`b${n}`, 'Bob'), B = await open(cb, url)
  let A = await open(ca, url)
  const alike = async () => { const t = Date.now(); while (Date.now() - t < 15_000 && await body(A) !== await body(B)) await wait(100); await wait(900) }
  const rows = async (p) => JSON.parse(await body(p))[0].blocks.find((b) => b.id === 'tb').rows
  try {
    await wait(1500)
    const h = (await rows(A)).length, w = (await rows(A))[0].length
    await cell(4, W)(A); await cell(h * w - 1, 'HERS')(A); await rest(A); await alike()
    await between(B); await alike()
    const kept = await rows(A), next = file(await now(A)); await A.close()
    A = await open(ca, next); await wait(2500); await alike()
    for (const p of [A, B]) await p.evaluate(() => { window.__told = [] })
    const was = await rows(A)
    await B.locator('[data-cell="tb"]').nth(4).click(); await B.keyboard.press('ControlOrMeta+a'); await B.keyboard.type('bob'); await wait(700); await alike()
    await B.locator('[data-cell="tb"]').nth(h * w - 1).click(); await wait(200); await B.locator('[title="Remove this row"], [aria-label="Remove this row"]').first().click(); await wait(700); await alike(); await wait(1200)
    const a = await rows(A), same = await body(A) === await body(B), told = (await Promise.all([A, B].map((p) => p.evaluate(() => window.__told)))).flat().filter((x) => /wrote|HERS|ANNA/.test(x))
    const seen = JSON.stringify(kept).includes(W) && JSON.stringify(was) === JSON.stringify(kept) && JSON.stringify(kept).includes('HERS')
    ok(seen && same && a.flat().includes('bob') && !/ANNA|HERS/.test(JSON.stringify(a)) && a.length === h - 1 && !told.length, `${name}: what Bob does stands, and nobody is told (${JSON.stringify([was, a, told, same])})`)
  } catch (e) { ok(false, `${name}: ${String(e).split('\n')[0]}`) } finally { await ca.close(); await cb.close() }
}
async function play([name, ann, bob], busier, first) {
  const url = await live()
  const ta = `a${n}`, tb = `b${n}`, [ca, cb] = [await context(ta, 'Ann'), await context(tb, 'Bob')], A = await open(ca, url), B = await open(cb, url)
  try {
    await wait(1500); cut(ta); cut(tb); await wait(300)
    const more = write('b4', 'more to say here and there')
    if (busier === 'Ann') await more(A); else await more(B)
    await ann(A); await rest(A); const was = await body(B); await bob(B); await wait(400)
    if (/takes it back$/.test(name) && await body(B) !== was) return { name, busier, first, out: 'Bob did not take it back whole' }
    const mine = (await said(A)).split(W).length - 1
    if (mine !== 1) return { name, busier, first, out: `Ann's act did not work (${mine})` }
    for (const p of [A, B]) await p.evaluate((m) => { window.__on = m * 60_000; window.__told = [] }, MINUTES)
    const [one, two] = first === 'Ann' ? [[A, ta], [B, tb]] : [[B, tb], [A, ta]]
    for (const [p, t] of [one, two]) { away.delete(t); await p.evaluate(() => dispatchEvent(new Event('online'))); await wait(2500) }
    const t = Date.now()
    while (Date.now() - t < 20_000 && (await body(A) !== await body(B) || !(await body(A)).includes('more to say'))) await wait(100)
    await wait(1800)
    const a = await said(A), same = await body(A) === await body(B), k = a.split(W).length - 1
    const told = async (p) => (await p.evaluate(() => window.__told)).filter((x) => !/^(Edited|Saved)$/.test(x))
    return { name, busier, first, out: `${same ? '' : 'NOT THE SAME; '}${k === 1 ? 'there' : k ? `there ${k} times` : 'GONE'}`, ann: await told(A) }
  } finally { await ca.close(); await cb.close() }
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
if ('opened again'.includes(ONLY)) {
  await again('her file opened again', async () => {})
  await again('her file opened again, after Bob deleted the table and took it back', async (p) => {
    await p.locator('[data-cell="tb"]').nth(0).click(); await p.keyboard.press('Escape'); await wait(150); await p.keyboard.press('Backspace'); await wait(900)
    if (await p.locator('[data-cell="tb"]').count()) throw new Error('Bob did not delete the table')
    await p.keyboard.press('ControlOrMeta+z'); await wait(900)
  })
}
await browser.close(); rmSync(dir, { recursive: true, force: true })
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
