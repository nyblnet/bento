#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A FILTERED SPREADSHEET in the built app: the rows that do not show, measured on the screen, the total, the keys,
// a file saved and opened, and one that a dash without filters has changed.
//
//   node scripts/test-dash-sheetfilter-browser.mjs      (needs dash/dist-single; OLD_SHELL=<path> also opens and
//                                                        changes the file in that older build)

import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { watchScreen } from './lib/dash-exact.mjs'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const shell = readFileSync(process.env.DASH_SHELL ?? fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url)), 'utf8')
const BLOCK = /(<script type="application\/bento\+json" id="bento-doc">)([\s\S]*?)(<\/script>)/
let checks = 0, failures = 0
const eq = (a, b, m) => { checks++; const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) failures++; console.log(`  ${x === y ? 'ok  ' : 'FAIL'}  ${m}${x === y ? '' : `: got ${x}, wanted ${y}`}`) }
const dir = mkdtempSync(join(tmpdir(), 'dash-sf-')), errors = []
let made = 0
const file = (html) => { const f = join(dir, `${++made}.bento.html`); writeFileSync(f, html); return pathToFileURL(f).href }
const into = (sh, doc) => file(sh.replace(BLOCK, (_, a, _b, c) => a + JSON.stringify(doc).replace(/</g, '\\u003c') + c)), docIn = (html) => JSON.parse(BLOCK.exec(html)[2])
const NAMES = ['Kim', 'Bo', 'Kim', 'Al', 'Bo', 'Kim'], cells = { A1: { v: 'Name' }, B1: { v: 'Sum' }, D1: { f: '=SUBTOTAL(9,B2:B7)' } }
NAMES.forEach((n, i) => { cells[`A${i + 2}`] = { v: n }; cells[`B${i + 2}`] = { v: (i + 1) * 10 } })
const start = { format: 'bento/dash', version: 1, docId: 'sf', title: 'F', modified: '2026-01-01T00:00:00Z', sheets: [{ id: 's', name: 'List', kind: 'canvas', cells }] }
const on = { op: 'setSheetProps', sheet: 's', props: { filter: { ref: 'A1:B7', n: 1 }, 'filterBy:a': { n: 1, c: 0, where: { op: 'isOneOf', values: ['Kim'] }, hidden: [[2, 2], [4, 5]] } } }
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH })
await watchScreen(b)
try {
  const open = async (url) => { const ctx = await b.newContext({ viewport: { width: 1100, height: 700 }, locale: 'en-US', acceptDownloads: true }); await ctx.route(/^https?:/, (r) => r.abort()); await ctx.routeWebSocket(/.*/, (w) => w.close()); const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(String(e))); await p.goto(url); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell')); await p.waitForTimeout(400); return p }
  /** the rows on the screen that have a height, by the text in their first cell */
  const rows = (p) => p.evaluate(() => [...document.querySelectorAll('.dg-cell[data-key^="A"]')].map((e) => [Number(e.dataset.key.slice(1)), e.getBoundingClientRect()]).filter(([n, r]) => n <= 9 && r.height > 2).sort((x, y) => x[1].top - y[1].top).map(([n]) => n))
  const text = (p, k) => p.locator(`.dg-cell[data-key="${k}"]`).innerText(), said = (p) => p.evaluate(() => [...document.querySelectorAll('.dxs-toast')].map((e) => e.textContent).join('|'))

  const p = await open(into(shell, start))
  await p.evaluate((x) => window.bento.commit(x), on); await p.waitForTimeout(200)
  eq([await rows(p), await text(p, 'D1')], [[1, 2, 4, 7, 8, 9], '100'], 'filtered: the other rows take no room, and the total is of those that show')
  const gap = await p.evaluate(() => { const y = (k) => document.querySelector(`.dg-cell[data-key="${k}"]`).getBoundingClientRect(); return Math.abs(y('A4').top - y('A2').bottom) < 2 }); eq(gap, true, 'row 4 is right below row 2')
  await p.locator('.dg-cell[data-key="A2"]').click(); await p.keyboard.press('ArrowDown'); await p.keyboard.type('Zoe'); await p.keyboard.press('Enter'); await p.waitForTimeout(100)
  eq(await p.evaluate(() => { const c = window.bento.doc.sheets[0].cells; return [c.A3.v, c.A4.v] }), ['Bo', 'Zoe'], 'the arrow key goes to the next row that shows, and typing lands there')
  eq(await rows(p), [1, 2, 4, 7, 8, 9], 'the row that no longer fits stays until the filter is applied again')
  await p.evaluate(() => { window.bento.undo(); window.bento.undo() }); await p.waitForTimeout(150); eq([await rows(p), await text(p, 'D1')], [[1, 2, 3, 4, 5, 6, 7, 8, 9], '210'], 'undone: every row'); await p.evaluate(() => window.bento.redo()); await p.waitForTimeout(100)
  const saved = await p.evaluate(() => window.bento.serialize()); await p.context().close()

  const q = await open(file(saved)); eq([await rows(q), await text(q, 'D1'), await said(q), await q.evaluate(() => [window.bento.doc.fits ?? null, document.querySelector('.dxs-dirty, .dx-dirty.on') === null])], [[1, 2, 4, 7, 8, 9], '100', '', [null, true]], 'saved and opened: the same rows, nothing said, nothing to save'); await q.context().close()

  const doc = docIn(saved), c = doc.sheets[0].cells; doc.modified = '2026-02-02T00:00:00Z'; for (let r = 7; r > 1; r--) for (const x of 'AB') { c[`${x}${r + 1}`] = c[`${x}${r}`]; delete c[`${x}${r}`] }
  const o = await open(into(shell, doc)); eq([await rows(o), /“List” was changed in a version of dash that does not know filters/.test(await said(o))], [[1, 2, 3, 4, 5, 6, 7, 8, 9], true], 'a file in which another dash has put a row in: every row shows, and that is said'); await o.context().close()

  if (process.env.OLD_SHELL) {
    const old = readFileSync(process.env.OLD_SHELL, 'utf8'), x = await open(into(old, docIn(saved)))
    eq(await rows(x), [1, 2, 3, 4, 5, 6, 7, 8, 9], 'an older build shows every row')
    await x.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 's', cells: { B3: { v: 21 } } })); const same = docIn(await x.evaluate(() => window.bento.serialize()))
    eq([same.sheets[0].filter, same.sheets[0]['filterBy:a'].hidden], [{ ref: 'A1:B7', n: 1 }, [[2, 2], [4, 5]]], '…and saves the filter as it found it')
    const u = await open(into(shell, docIn(await (async () => { const v = await open(into(old, docIn(saved))), h = await v.evaluate(() => window.bento.serialize()); await v.context().close(); return h })()))); eq([await rows(u), await said(u)], [[1, 2, 4, 7, 8, 9], ''], 'opened and saved there without a change: the filter is as it was'); await u.context().close()
    await x.evaluate(() => window.bento.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 1, count: 1 })); const moved = docIn(await x.evaluate(() => window.bento.serialize())); await x.context().close()
    const z = await open(into(shell, moved)); eq([await rows(z), /does not know filters/.test(await said(z))], [[1, 2, 3, 4, 5, 6, 7, 8, 9], true], '…and every row shows after a row was put in there'); await z.context().close()
  }
  eq(errors, [], 'no page errors')
} catch (e) { checks++; failures++; console.log(`  FAIL  ${String(e.stack).split('\n').slice(0, 3).join(' ')}`) } finally { await b.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
