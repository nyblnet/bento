#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT SOMEBODY TYPED IN A TEXT DOCUMENT STANDS, OR THEY ARE TOLD: two people apart, in the built app, with real keys.
//
//   npm run build:single --prefix type && node scripts/test-type-typed-stands-browser.mjs [--only <words>] [--minutes 11]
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
const NEW = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url)
const dir = mkdtempSync(join(tmpdir(), 'type-stands-')), away = new Set(), world = relayWorld()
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
  await p.goto(url); await p.waitForFunction(() => window.bento?.doc?.collab && document.querySelector('#paper [data-id]')); await wait(900)
  return p
}
const body = (p) => p.evaluate(() => { const { body, title, footnotes, comments } = window.bento.doc, sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v); return JSON.stringify(sorted({ body, title, footnotes, comments })) })

// ---- hands
const caret = (p, id, from, to = from) => p.evaluate(({ id, from, to }) => { const e = window.bento.editor, n = window.bento.doc.body.find((b) => b.id === id).text.length; e.host.focus(); e.setCaret(from === to ? { id, at: Math.min(from, n) } : { id, at: from, to }) }, { id, from, to })
const type = (id, w) => async (p) => { await caret(p, id, 1e9); await p.keyboard.type(w); await wait(700) }
const joinUp = (id) => async (p) => { await caret(p, id, 0); await p.keyboard.press('Backspace'); await wait(700) }
const split = (id) => async (p) => { await caret(p, id, 6); await p.keyboard.press('Enter'); await wait(700) }
const remove = (id) => async (p) => { await caret(p, id, 0, 11); await p.keyboard.press('Backspace'); await p.keyboard.press('Backspace'); await wait(700) } // its words, then the empty line
const remark = (id, w) => async (p) => { await caret(p, id, 0, 6); await p.keyboard.press('ControlOrMeta+Shift+m'); await wait(400); await p.keyboard.type(w); await p.keyboard.press('ControlOrMeta+Enter'); await wait(700) }
const title = (w) => async (p) => { const t = p.getByLabel('Document title').first(); await t.click(); await p.keyboard.press('End'); await p.keyboard.type(w); await p.keyboard.press('Enter'); await wait(400); await caret(p, 'z', 0) }
const undo = async (p) => { await p.keyboard.press('ControlOrMeta+z'); await wait(400) }
const then = (...f) => async (p) => { for (const x of f) await x(p) }

const W = 'ANNA'
const CASES = [
  ['a word in a line; Bob types in it, too', type('t', W), type('t', 'bob')],
  ['a word in a line; Bob types in it and takes it back', type('t', W), then(type('t', 'bob'), undo)],
  ['a word in a line; Bob splits it', type('t', W), split('t')],
  ['a word in a line; Bob joins it to the line above', type('t', W), joinUp('t')],
  ['a word in a line; Bob joins it to the line above and takes it back', type('t', W), then(joinUp('t'), undo)],
  ['a word in a line; Bob deletes it', type('t', W), remove('t')],
  ['a word in a line; Bob deletes it and takes it back', type('t', W), then(remove('t'), undo, undo)],
  ['a word in a cell; Bob types in another cell', type('c4', W), type('c8', 'bob')],
  ['a word in a cell; Bob types in the same cell', type('c4', W), type('c4', 'bob')],
  ['a remark on a line; Bob remarks on another line', remark('t', W), remark('y', 'bob')],
  ['the title; Bob types in it, too', title(W), title('bob')],
]
const SILENT = (name) => /joins it|deletes it|remark|title/.test(name)
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const maker = await person('maker', 'Zoe', put(null))
const base = await maker.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc))); await maker.context().close()
const TABLE = [...Array.from({ length: 9 }, (_, i) => ({ id: `c${i}`, kind: 'cell', text: `cell ${i}`, cell: { table: 't1', cols: 3, ...(i < 3 ? { head: true } : {}) } })), { id: 'end', kind: 'para', text: 'end' }]
const { mintCollab } = await (async () => { const { register } = await import('node:module'); register('./lib/ts-resolve-hooks.mjs', import.meta.url); return import('../kernel/src/sync/online.ts') })()
async function play([name, ann, bob], busier, first) {
  const c = { ...await mintCollab(), on: true, shared: true }, tag = `${++n}`
  const doc = { ...base, docId: `stands-${process.pid}-${tag}`, title: 'Doc ', collab: c, footnotes: {}, comments: {}, fields: undefined, revisions: [], body: [['y', 'first line'], ['t', 'second line'], ['x', 'third line'], ['z', 'elsewhere ']].map(([id, text]) => ({ id, kind: 'para', text })).concat(TABLE) }
  const url = put(doc), A = await person(`a${tag}`, 'Ann', url), B = await person(`b${tag}`, 'Bob', url)
  try {
    await wait(1500)
    for (const t of [`a${tag}`, `b${tag}`]) { away.add(t); for (const s of world.open()) if (s.tag === t) s.cut() }
    await wait(300)
    await type('z', 'more to say here and there')(busier === 'Ann' ? A : B)
    await ann(A); await caret(A, 'y', 0); await wait(300); const was = await body(B); await bob(B); await wait(400)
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
