#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// THE TAB PRESSED FIRST IS THE ONE. Opening a tab makes it wider and the one before narrower, so the tabs move
// between the two clicks of a double click. The second one used to land on the next tab, and the name that was
// typed went over the data of that sheet. Real mouse: both clicks at one point, on every tab from every other one.
//
//   node scripts/test-dash-tabclick-browser.mjs      (needs dash/dist-single)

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
const dir = mkdtempSync(join(tmpdir(), 'dash-tc-'))
let made = 0
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH })
const errors = []
const sheet = (id, name) => ({ id, name, kind: 'canvas', cells: { A1: { v: 1000 } } })
const table = (id, name) => ({ id, name, kind: 'table', rids: [[1, 2]], nextRid: 3, steps: [], columns: [{ id: 'k', name: 'Item', type: 'text' }], data: { k: { enc: 'raw', v: ['a', 'b'] } } })
const five = () => [{ id: 'm', name: 'Sums', kind: 'canvas', cells: { A1: { f: '=S!A1+U!A1' } } }, sheet('s', 'S'), table('o', 'Other'), sheet('t', 'T'), sheet('u', 'U')]
const small = () => ['A', 'B', 'C', 'D', 'E', 'F'].map((n, i) => (i % 2 ? table : sheet)(n.toLowerCase(), n))
const many = () => Array.from({ length: 26 }, (_, i) => (i % 3 ? sheet(`n${i}`, `Sheet number ${i}`) : table(`n${i}`, `Data ${i}`)))
try {
  const ctx = await b.newContext({ viewport: { width: 1300, height: 800 }, locale: 'en-US' })
  await ctx.route(/^https?:/, (r) => r.abort()); await ctx.routeWebSocket(/.*/, (ws) => ws.close())
  const open = async (sheets) => { const file = join(dir, `${++made}.bento.html`); writeFileSync(file, shell.replace(BLOCK, (_, a, _b, c) => a + JSON.stringify({ format: 'bento/dash', version: 1, docId: `tc-${made}-${process.pid}`, title: 'T', sheets }).replace(/</g, '\\u003c') + c)); const p = await ctx.newPage(); p.setDefaultTimeout(6000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(pathToFileURL(file).href); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell')); return p }
  const tab = (p, id) => p.locator(`.dx-tab[data-sheet="${id}"]`)
  const names = (p) => p.evaluate(() => window.bento.doc.sheets.map((s) => s.name)), data = (p) => p.evaluate(() => JSON.stringify(window.bento.doc.sheets.map((s) => [s.cells, s.data])))
  const active = (p) => p.evaluate(() => document.querySelector('.dx-tab.active')?.dataset.sheet)
  /** a point in the tab: near its left end, its middle, near its right end */
  const at = async (p, id, where) => { const r = await tab(p, id).boundingBox(); return [r.x + (where < 0 ? 4 : where > 0 ? r.width - 4 : r.width / 2), r.y + r.height / 2] }
  const press = async (p, x, y, n = 1, button = 'left') => { await p.mouse.move(x, y); await p.mouse.down({ button, clickCount: n }); await p.mouse.up({ button, clickCount: n }) }
  const END = [[-1, 'left end'], [0, 'middle'], [1, 'right end']]

  for (const [what, sheets, froms, tos] of [['five tabs', five, null, null], ['six short names', small, null, null], ['more tabs than fit', many, ['n0', 'n12', 'n25'], ['n3', 'n7', 'n8', 'n22']]]) await part(`a double click, ${what}`, async () => {
    const ids = sheets().map((s) => s.id), p = await open(sheets()), was = await names(p), text = await data(p)
    for (const [w, end] of END) {
      const wrong = []
      let tried = 0
      for (const from of froms ?? ids) for (const to of tos ?? ids) {
        if (from === to) continue
        await tab(p, from).evaluate((e) => e.click()); await p.waitForTimeout(30)
        // (as a person has it: the tab is on screen)
        await tab(p, to).evaluate((e) => { const s = e.parentElement, a = s.getBoundingClientRect(), r = e.getBoundingClientRect(); if (r.left < a.left || r.right > a.right) s.scrollLeft += r.left - a.left - 60 })
        const [x, y] = await at(p, to, w)
        await press(p, x, y); await p.waitForTimeout(120); await press(p, x, y, 2)
        await p.keyboard.type('New name'); await p.keyboard.press('Enter'); await p.waitForTimeout(30)
        const n = await names(p), want = was.map((x, i) => (ids[i] === to ? 'New name' : x)); tried++
        if (JSON.stringify(n) !== JSON.stringify(want) || await active(p) !== to) wrong.push(`${from}→${to}: ${n.filter((x, i) => x !== want[i]).join(',')} open ${await active(p)}`)
        for (let i = 0; i < 4 && ((await names(p)).join() !== was.join() || await data(p) !== text); i++) { await p.locator('.dg-cell').first().click(); await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(30) }
      }
      eq([wrong, await data(p) === text], [[], true], `${tried} times at the ${end}: that tab has the name, and no cell`)
    }
    await p.close()
  })
  await part('what else may follow the first click at once', async () => {
    const ids = ['s', 'o', 't', 'u'], p = await open(five()), base = async (id) => { await p.keyboard.press('Escape'); await tab(p, id).evaluate((e) => e.click()); await p.waitForTimeout(700) }
    const right = [], pulled = [], apart = [], order = () => p.evaluate(() => window.bento.doc.sheets.map((s) => s.id).join(''))
    for (const to of ids) for (const [w, end] of END) {
      await base('m'); let [x, y] = await at(p, to, w)
      await press(p, x, y); await p.waitForTimeout(120); await press(p, x, y, 1, 'right'); await p.waitForTimeout(60)
      const item = p.locator('.dx-tab-menu').getByText('Rename', { exact: false }).first()
      if (!(await item.count())) right.push(`${to} ${end}: no menu`)
      else { await item.click(); await p.keyboard.press('ControlOrMeta+a'); await p.keyboard.type('Right'); await p.keyboard.press('Enter'); await p.waitForTimeout(40); const got = await p.evaluate(() => window.bento.doc.sheets.find((s) => s.name === 'Right')?.id); if (got !== to) right.push(`${to} ${end}: ${got}`); await p.evaluate(([id, n]) => window.bento.commit({ op: 'setSheetProps', sheet: id, props: { name: n } }), [got ?? to, { s: 'S', o: 'Other', t: 'T', u: 'U' }[got ?? to]]) }
      // …pulled to the front
      await base('m'); [x, y] = await at(p, to, w); const x0 = (await tab(p, 'm').boundingBox()).x + 2
      await press(p, x, y); await p.waitForTimeout(120); await p.mouse.down(); await p.mouse.move(x - 10, y, { steps: 3 }); await p.mouse.move(x0, y, { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(60)
      const o = await order(); if (o !== to + ['m', ...ids].filter((i) => i !== to).join('')) pulled.push(`${to} ${end}: ${o}`)
      await p.evaluate(() => window.bento.commit({ op: 'reorderSheets', order: ['m', 's', 'o', 't', 'u'] })); await p.waitForTimeout(30)
      // …and a click at the same place after a while is for the tab that is there
      await base('m'); [x, y] = await at(p, to, w); await press(p, x, y); await p.waitForTimeout(1300)
      const there = await p.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('.dx-tab')?.dataset.sheet ?? null, [x, y]); await press(p, x, y); await p.waitForTimeout(60)
      if (await active(p) !== (there ?? to)) apart.push(`${to} ${end}: ${await active(p)} for ${there}`)
    }
    eq(right, [], 'a right click: the menu is about that tab'); eq(pulled, [], 'a drag: that tab goes along'); eq(apart, [], 'a click much later: the tab that is there')
    await base('m'); const [x, y] = await at(p, 't', 0); await press(p, x, y); await p.waitForTimeout(40); const [x2, y2] = await at(p, 's', 0); await press(p, x2, y2); await p.waitForTimeout(60); eq(await active(p), 's', 'two tabs clicked quickly one after another: the second is open')
    const q = await open(many()); await tab(q, 'n0').evaluate((e) => e.click()); const [u, v] = await at(q, 'n3', 0); await press(q, u, v); await q.mouse.wheel(0, 400); await q.waitForTimeout(150); const under = await q.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('.dx-tab')?.dataset.sheet ?? null, [u, v]); await press(q, u, v); await q.waitForTimeout(60); eq([await active(q), under !== 'n3'], [under, true], 'the tabs scrolled between two clicks: the one that is there now'); await q.close()
    await p.close()
  })
  eq(errors, [], 'no errors on the way')
} finally { await b.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
