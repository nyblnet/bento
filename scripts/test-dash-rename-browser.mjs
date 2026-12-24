#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A NAME CHANGES AND NO NUMBER ON SCREEN DOES. Two windows of one workbook, real keys and mouse. One renames a tab, a
// dataset or a column, to names that are taken too; then what stands in the cells of BOTH windows is read as it is,
// with nothing clicked or calculated first, and held to what a full calculation gives.
//
//   node scripts/test-dash-rename-browser.mjs      (needs dash/dist-single)

import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const shell = readFileSync(process.env.DASH_SHELL ?? fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url)), 'utf8')
const BLOCK = /(<script type="application\/bento\+json" id="bento-doc">)([\s\S]*?)(<\/script>)/
let checks = 0, failures = 0
const eq = (a, b, m) => { checks++; const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) failures++; console.log(`  ${x === y ? 'ok  ' : 'FAIL'}  ${m}${x === y ? '' : `: got ${x}, wanted ${y}`}`) }
const part = async (name, f) => { console.log(name); try { await f() } catch (e) { checks++; failures++; console.log(`  FAIL  ${name}: ${String(e.message).split('\n').slice(0, 3).join(' ')}`) } }
const dir = mkdtempSync(join(tmpdir(), 'dash-rn-'))
let made = 0
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH })
const errors = []
const book = () => ({ names: { tot: { ref: 'Costs!B2:B4' } }, sheets: [
  { id: 'x', name: 'Sum', kind: 'canvas', cells: { A1: { f: '=Costs!B4' }, A2: { f: '=SUM(tot)' }, A3: { f: '=Other!B4' }, A4: { f: '=Costs!B4-Other!B4' } } },
  { id: 's', name: 'Costs', kind: 'canvas', cells: { B2: { v: 1 }, B3: { v: 2 }, B4: { v: 150 } } },
  { id: 'o', name: 'Other', kind: 'canvas', cells: { B4: { v: 7 } } },
] })
try {
  const ctx = await b.newContext({ viewport: { width: 1300, height: 800 }, locale: 'en-US' })
  await ctx.route(/^https?:/, (r) => r.abort()); await ctx.routeWebSocket(/.*/, (ws) => ws.close())
  const open = async (file) => { const p = await ctx.newPage(); p.setDefaultTimeout(6000); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept().catch(() => {})); await p.goto(pathToFileURL(file).href); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell')); return p }
  const save = (doc) => { const file = join(dir, `${++made}.bento.html`); writeFileSync(file, shell.replace(BLOCK, (_, a, _b, c) => a + JSON.stringify(doc).replace(/</g, '\\u003c') + c)); return file }
  const pair = async (d) => { const file = save({ format: 'bento/dash', version: 1, docId: `rn-${made}-${process.pid}`, title: 'Two', ...d }), A = await open(file), B = await open(file); await A.waitForTimeout(300); return [A, B] }
  const say = (p, keys) => p.evaluate((keys) => keys.map((k) => document.querySelector(`.dg-cell[data-key="${k}"]`)?.textContent ?? null).join(' '), keys)
  const tabs = (p) => p.evaluate(() => [...document.querySelectorAll('.dx-tab-name')].map((t) => t.textContent.trim()).join('|'))
  const rename = async (p, id, n) => { await p.locator(`.dx-tab[data-sheet="${id}"]`).dblclick(); await p.keyboard.press('ControlOrMeta+a'); await p.keyboard.type(n); await p.keyboard.press('Enter'); await p.waitForTimeout(400) }
  /** both windows, as they stand; then again after opening what one of them holds */
  const same = async (ps, keys, want, msg) => {
    eq(await Promise.all(ps.map((p) => say(p, keys))), ps.map(() => want), msg)
    const f = await open(save({ ...await ps[0].evaluate(() => JSON.parse(JSON.stringify(window.bento.doc))), docId: `rn-again-${made}` })); eq(await say(f, keys), want, '…and in a copy opened afresh'); await f.close()
  }
  await part('a tab', async () => {
    const [A, B] = await pair(book()), K = ['A1', 'A2', 'A3', 'A4'], N = '150 153 7 143'
    eq([await say(A, K), await say(B, K)], [N, N], 'as it was opened')
    // (renaming shows the tab: the other window goes on looking at the numbers, and this one comes back to them)
    const back = async (p) => { await p.locator('.dx-tab[data-sheet="x"]').click(); await p.waitForTimeout(150) }
    await rename(A, 's', 'Other'); eq(await say(B, K), N, 'a name that is taken: the colleague’s screen, untouched'); await back(A); await same([A, B], K, N, 'both'); eq(await tabs(B), 'Sum|Other (2)|Other', '…and the tab is “Other (2)”')
    await rename(B, 'o', "It's 2025"); await back(B); await same([A, B], K, N, 'one with a space, an apostrophe and a figure')
    await rename(A, 's', 'Third'); await back(A); await same([A, B], K, N, 'renamed once more')
    await A.keyboard.press('ControlOrMeta+z'); await A.waitForTimeout(300); await back(A); await same([A, B], K, N, 'taken back')
    await A.bringToFront(); await A.locator('.dg-cell[data-key="C3"]').click(); await A.keyboard.type("='Other"); await rename(B, 's', 'Mine'); await back(B); await A.keyboard.type(" (2)'!B4+1"); await A.keyboard.press('Enter'); await A.waitForTimeout(300)
    await same([A, B], [...K, 'C3'], `${N} 151`, 'the colleague renames the tab in the middle of a formula that says it')
    await A.close(); await B.close()
  })
  await part('a dataset and its columns', async () => {
    const col = (id, name, v, more) => [{ id, name, type: 'number', ...more }, v], cols = [col('c1', 'Price', [2, 3, 5]), col('c2', 'Qty', [10, 20, 30]), col('c3', 'Total', null, { formula: 'Price*Qty' })]
    const [A, B] = await pair({ names: { q: { ref: 'Sales[Qty]' } }, sheets: [
      { id: 'x', name: 'Sum', kind: 'canvas', cells: { A1: { f: '=SUM(Sales[Price])' }, A2: { f: '=SUM(q)' }, A3: { f: '=SUM(Sales[Total])' }, A4: { f: '=SUM(Costs[Price])' }, A5: { f: '=Sales!B2' } } },
      { id: 't', name: 'Sales', kind: 'table', rids: [[1, 3]], nextRid: 4, steps: [], columns: cols.map(([c]) => c), data: Object.fromEntries(cols.flatMap(([c, v]) => (v ? [[c.id, { enc: 'raw', v }]] : []))) },
      { id: 'u', name: 'Costs', kind: 'table', rids: [[1, 2]], nextRid: 3, steps: [], columns: [{ id: 'c1', name: 'Price', type: 'number' }], data: { c1: { enc: 'raw', v: [100, 200] } } } ] })
    const K = ['A1', 'A2', 'A3', 'A4', 'A5'], N = '10 60 230 300 20', back = async (p) => { await p.locator('.dx-tab[data-sheet="x"]').click(); await p.waitForTimeout(150) }
    const head = async (p, id, n) => { await p.bringToFront(); await p.locator('.dx-tab[data-sheet="t"]').click(); await p.locator(`.dg-h[data-col="${id}"] .dg-name`).dblclick(); await p.keyboard.press('ControlOrMeta+a'); await p.keyboard.type(n); await p.keyboard.press('Enter'); await p.waitForTimeout(400) }
    const third = (p) => p.evaluate(() => [...document.querySelectorAll('.dg-row .dg-cell[data-col="c3"]')].map((c) => c.textContent).join(' ').trim())
    eq([await say(A, K), await say(B, K)], [N, N], 'as it was opened')
    await head(A, 'c1', 'Unit price'); eq(await say(B, K), N, 'a column renamed: the colleague’s screen, untouched'); eq(await third(A), '20 60 150', '…and the calculated column on this one'); await back(A); await same([A, B], K, N, 'both')
    await head(A, 'c1', 'x'); await head(A, 'c2', 'Price'); await head(A, 'c1', 'Qty'); eq(await third(A), '20 60 150', 'two columns change names'); await back(A); await same([A, B], K, N, '…and no number does')
    await head(B, 'c1', 'Price'); await back(B); await same([A, B], K, N, 'a name that is taken'); eq(await A.evaluate(() => window.bento.doc.sheets[1].columns.map((c) => c.name)), ['Price2', 'Price', 'Total'], '…is “Price2”')
    await rename(A, 't', 'Costs'); await back(A); await same([A, B], K, N, 'the dataset gets the name of another'); await rename(B, 'u', 'Q3 deals'); await back(B); await same([A, B], K, N, '…and that one a name of two words')
    await A.bringToFront(); await A.locator('.dg-cell[data-key="C3"]').click(); await A.keyboard.type("=SUM('Q3 deals'[Price])+1"); await A.keyboard.press('Enter'); await A.waitForTimeout(300); await same([A, B], [...K, 'C3'], `${N} 301`, 'which can be typed')
    await A.close(); await B.close()
  })
  eq(errors, [], 'no errors on the way')
} finally { await b.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
