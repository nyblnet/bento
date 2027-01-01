#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// FROZEN PANES, HIDDEN ROWS, EXCEL'S KEPT VALUES and the sign that dash is at work, in the
// built app. Where things are is measured on the screen (getBoundingClientRect, and what is
// under a point), not read back from what was set.
//
//   node scripts/test-dash-panes-browser.mjs      (needs dash/dist-single)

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
const part = async (name, f) => { console.log(name); try { await f() } catch (e) { checks++; failures++; console.log(`  FAIL  ${name}: ${String(e.message).split('\n')[0]}`) } }
const dir = mkdtempSync(join(tmpdir(), 'dash-pn-')), errors = []
let made = 0
const L = (c) => (c < 26 ? '' : String.fromCharCode(64 + Math.floor(c / 26))) + String.fromCharCode(65 + (c % 26))
const cells = {}
for (let r = 1; r <= 90; r++) for (let c = 0; c < 30; c++) cells[L(c) + r] = r === 1 ? { v: `Col ${c + 1}` } : c === 0 ? { v: `Row ${r}` } : { v: r * c }
const write = (sheet, more = {}) => { const f = join(dir, `${++made}.bento.html`); writeFileSync(f, shell.replace(BLOCK, (_, a, _b, c) => a + JSON.stringify({ format: 'bento/dash', version: 1, docId: `pn-${made}-${process.pid}`, title: 'Panes', sheets: [{ id: 'g', name: 'Sheet', kind: 'canvas', cells, ...sheet }], ...more }).replace(/</g, '\\u003c') + c)); return pathToFileURL(f).href }
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH })
await watchScreen(b)
try {
  const open = async (url, opts = {}) => { const ctx = await b.newContext({ viewport: { width: 1200, height: 700 }, locale: 'en-US', ...opts }); await ctx.route(/^https?:/, (r) => r.abort()); await ctx.routeWebSocket(/.*/, (ws) => ws.close()); const p = await ctx.newPage(); p.setDefaultTimeout(6000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(url); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-sizer .dg-cell')); return p }
  /** left, top, and whether the cell itself is what one sees at its middle */
  const at = (p, k) => p.evaluate((k) => { const e = document.querySelector(`.dg-cell[data-key="${k}"]`); if (!e) return null; const r = e.getBoundingClientRect(), x = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return [Math.round(r.left), Math.round(r.top), x?.closest('.dg-cell')?.dataset.key === k] }, k)
  const scroll = async (p, top, left) => { await p.evaluate(([t, l]) => { const s = document.querySelector('.dg-scroll'); s.scrollTop = t; s.scrollLeft = l }, [top, left]); await p.waitForTimeout(150) }
  const doc = (p, f) => p.evaluate((f) => JSON.parse(JSON.stringify(window.bento.doc.sheets[0][f] ?? null)), f)
  const cell = (p, k) => p.locator(`.dg-cell[data-key="${k}"]`)
  const pick = (p, a) => p.locator(`.dx-pop [data-a="${a}"]`).click()

  await part('frozen panes hold', async () => {
    const p = await open(write({}))
    await cell(p, 'B3').click({ button: 'right' }); await pick(p, 'freeze-here'); await p.waitForTimeout(100)
    eq(await doc(p, 'frozen'), { rows: 2, cols: 1 }, 'Freeze above and left of B3')
    const [a, b2] = [await at(p, 'A1'), await at(p, 'B2')]
    await scroll(p, 600, 500)
    const [a1, r30, c10] = [await at(p, 'A1'), await at(p, 'A40'), await at(p, 'J1')]
    eq([a1, r30?.[0] === a[0] && r30[2], c10?.[1] === a[1] && c10[2]], [a, true, true], 'scrolled down and to the right, A1 has not moved; the first column and the first rows are there, in front')
    eq([(await at(p, 'J2'))?.slice(1), (await at(p, 'B2'))?.[2] ?? false], [[b2[1], true], false], 'a frozen row goes sideways with its columns, behind the frozen column')
    await cell(p, 'J30').click()
    for (let i = 0; i < 25; i++) await p.keyboard.press('ArrowUp')
    await p.waitForTimeout(150)
    const j5 = await at(p, 'J5')
    eq([j5?.[2], j5[1] > (await at(p, 'J2'))[1]], [true, true], 'moving up with the keys brings a cell out from under the frozen rows')
    for (let i = 0; i < 9; i++) await p.keyboard.press('ArrowLeft')
    await p.waitForTimeout(150)
    await p.keyboard.type('typed', { delay: 15 }); await p.keyboard.press('Enter')
    eq([(await doc(p, 'cells')).A5.v, (await at(p, 'A5'))[2]], ['typed', true], 'and typing lands in the frozen column')
    await scroll(p, 900, 0)
    await p.keyboard.press('ControlOrMeta+Home'); await p.waitForTimeout(100)
    await cell(p, 'A1').click({ button: 'right' }); await pick(p, 'unfreeze'); await scroll(p, 600, 0)
    eq([await doc(p, 'frozen'), (await at(p, 'A1'))?.[2] ?? false], [null, false], 'unfrozen, it scrolls away')
    await p.context().close()
    const q = await open(write({ frozen: { rows: 80, cols: 25 } }))
    await cell(q, 'A1').click(); await q.keyboard.press('ControlOrMeta+End'); await q.waitForTimeout(200)
    eq([(await at(q, 'AD90'))?.[2], (await at(q, 'A1'))?.[2]], [true, true], 'more frozen than fits on the screen: the last cell can still be reached')
    await q.context().close()
  })

  await part('what is frozen stays readable', async () => {
    const c = { ...cells }; for (let r = 2; r < 9; r++) for (const k of ['B', 'C', 'D']) delete c[k + r]
    c.A2 = { v: 'tint', bg: '#ff000022' }; c.A3 = { v: 'tint', bg: '#ff0000' }; c.E1 = { v: 'tint', bg: '#00ff0022' }
    const t = { id: 't', name: 'Tab', kind: 'table', placed: { on: 'g', r: 1, c: 1 }, rids: [[1, 6]], nextRid: 7, steps: [], columns: [{ id: 'n', name: 'N', type: 'number' }, { id: 'm', name: 'M', type: 'text' }], data: { n: { enc: 'raw', v: [1, 2, 3, 4, 5, 6] }, m: { enc: 'raw', v: ['a', 'b', 'c', 'd', 'e', 'f'] } } }
    const p = await open(write({}, { sheets: [{ id: 'g', name: 'Sheet', kind: 'canvas', cells: c, frozen: { rows: 6, cols: 3 }, rowOutline: { levels: [[2, 3, 1], [8, 30, 1]] } }, t] }))
    await cell(p, 'J12').click(); await scroll(p, 0, 0)
    const [a, z] = [await p.evaluate(() => { const r = document.querySelector('.dg-cell[data-key="A1"]').getBoundingClientRect(); return [r.left, r.top] }), await p.evaluate(() => { const r = document.querySelector('.dg-cell[data-key="C6"]').getBoundingClientRect(); return [r.right, r.bottom] })]
    const clip = { x: a[0] + 2, y: a[1] + 2, width: z[0] - a[0] - 8, height: z[1] - a[1] - 8 }
    const before = (await p.screenshot({ clip })).toString('base64'), bar = () => p.evaluate(() => { const e = document.querySelector('.ol-bracket'), r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)] })
    const one = await bar()
    await scroll(p, 407, 333)
    eq((await p.screenshot({ clip })).toString('base64') === before, true, 'the frozen corner, with tints and a banded table, looks the same with the sheet scrolled under it')
    eq([await bar(), await p.evaluate(() => [...document.querySelectorAll('.ol-bracket')].every((e) => e.getBoundingClientRect().height >= 0))], [one, true], 'the line beside a group of frozen rows stays beside them')
    await p.context().close()
  })

  await part('where somebody else is, over the frozen panes', async () => {
    const ctx = await b.newContext({ viewport: { width: 1200, height: 700 }, locale: 'en-US' }); await ctx.route(/^https?:/, (r) => r.abort()); await ctx.routeWebSocket(/.*/, (ws) => ws.close())
    const url = write({ frozen: { rows: 3, cols: 2 } }), two = []
    for (let i = 0; i < 2; i++) { const p = await ctx.newPage(); p.setDefaultTimeout(6000); await p.goto(url); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-sizer .dg-cell')); two.push(p) }
    const [A, B] = two
    const ring = (k) => A.evaluate((k) => { const r = (e) => { if (!e) return null; const x = e.getBoundingClientRect(); return [x.left, x.top, x.width, x.height].map(Math.round) }; const z = (s) => Number(getComputedStyle(document.querySelector(s)).zIndex); return [r(document.querySelector('.dx-peer-cur')), r(document.querySelector(`.dg-cell[data-key="${k}"]`)), !!document.querySelector('.dx-peer-cur') && z('.dx-peer-layer') > z('.dg-fz')] }, k)
    await B.bringToFront(); await cell(B, 'A2').click(); await A.bringToFront(); await A.waitForSelector('.dx-peer-cur', { state: 'attached' }); await scroll(A, 600, 400)
    const [cur, a2, over] = await ring('A2')
    eq([cur, over], [a2, true], 'after scrolling, the ring is still on the frozen cell, and in front')
    await B.bringToFront(); await scroll(B, 0, 0); await cell(B, 'H12').click(); await A.bringToFront(); await A.waitForTimeout(500)
    eq((await ring('H12'))[0], null, 'and there is none for a cell that is under the frozen rows')
    await ctx.close()
  })

  await part('hidden rows and columns', async () => {
    const p = await open(write({}))
    await p.locator('[data-rowhead="2"]').click(); await p.locator('[data-rowhead="4"]').click({ modifiers: ['Shift'] })
    const four = (await at(p, 'A6'))[1], three = (await at(p, 'A3'))[1]
    eq((await doc(p, 'rowOutline')), null, 'three rows are selected by their numbers, with shift')
    await p.locator('[data-rowhead="3"]').click({ button: 'right' }); await pick(p, 'row-hide'); await p.waitForTimeout(100)
    eq([await doc(p, 'rowOutline'), await at(p, 'A4'), (await at(p, 'A6'))[1], four > three], [{ hidden: [[2, 4]] }, null, three, true], 'three rows are gone from the screen and the next has their place')
    await cell(p, 'B2').click(); await p.keyboard.press('ArrowDown'); await p.keyboard.type('x'); await p.keyboard.press('Enter')
    eq((await doc(p, 'cells')).B6.v, 'x', 'the cursor steps over them')
    await p.locator('[data-rowhead="1"]').click(); await p.locator('[data-rowhead="5"]').click({ modifiers: ['Shift'] })
    await p.locator('[data-rowhead="5"]').click({ button: 'right' }); await pick(p, 'row-show'); await p.waitForTimeout(100)
    eq([await doc(p, 'rowOutline'), (await at(p, 'A6'))[1]], [null, four], 'selected from both sides, they are shown again')
    await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(100)
    eq((await doc(p, 'rowOutline'))?.hidden, [[2, 4]], 'undo hides them')
    await p.context().close()
    const d = await open(write({ cells: { ...cells, AF1: { f: '=SUM(B2:B90)' } } })), sum = async () => (await doc(d, 'cells')).AF1.f
    const head = (n) => d.evaluate((n) => { const b = document.querySelector(`[data-rowhead="${n - 1}"]`).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2] }, n)
    await d.mouse.move(...await head(3)); await d.mouse.down(); await d.mouse.move(...await head(4)); await d.mouse.move(...await head(6)); await d.mouse.up()
    await d.locator('[data-rowhead="4"]').click({ button: 'right' })
    eq(await d.locator('.dx-pop [data-a="row-del"]').innerText(), 'Delete 4 rows', 'a drag over the row numbers selects them')
    await d.keyboard.press('Escape')
    await d.locator('[data-rowhead="1"]').click(); await d.locator('[data-rowhead="4"]').click({ modifiers: ['ControlOrMeta'] }); await d.locator('[data-rowhead="4"]').click({ button: 'right' })
    eq(await d.evaluate(() => [[...document.querySelectorAll('.dg-gutter-on')].map((e) => e.textContent), document.querySelectorAll('.dg-outline').length]), [['2', '5'], 2], 'two rows picked with ⌘ are marked, each by itself')
    await pick(d, 'row-del'); await d.waitForTimeout(150)
    const c = await doc(d, 'cells')
    eq([c.A2.v, c.A3.v, c.A4.v, await sum()], ['Row 3', 'Row 4', 'Row 6', '=SUM(B2:B88)'], 'two rows apart from each other, picked with ⌘: those two go, not what is between')
    await d.keyboard.press('ControlOrMeta+z'); await d.waitForTimeout(150)
    eq([(await doc(d, 'cells')).A5.v, await sum()], ['Row 5', '=SUM(B2:B90)'], 'and one undo brings both back')
    await d.context().close()
    const q = await open(write({}), { viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
    await cell(q, 'B3').tap(); await q.locator('.dx-more-dd .dx-dd-trig').first().tap(); await q.waitForTimeout(100)
    const data = q.locator('.dx-data-dd .dx-dd-trig'); if (await data.isVisible()) await data.tap()
    await q.locator('[data-act="lines"]').tap()
    const box = await q.locator('.dx-pop').boundingBox()
    eq([box.x >= 0, box.x + box.width <= 390, box.y >= 0, box.y + box.height <= 800], [true, true, true, true], 'on a phone the menu is all on the screen')
    await q.locator('.dx-pop [data-a="col-hide"]').tap(); await q.waitForTimeout(100)
    eq([await doc(q, 'colOutline'), await at(q, 'B3')], [{ hidden: [[1, 1]] }, null], 'and hides a column')
    await q.context().close()
    const r = await open(write({ protect: {} }))
    await r.locator('[data-rowhead="3"]').click({ button: 'right' }); await pick(r, 'row-hide').catch(() => {}); await r.waitForTimeout(100)
    eq(await doc(r, 'rowOutline'), null, 'a protected sheet stays as it is')
    await r.context().close()
  })

  await part('Excel’s value, and the step to dash’s', async () => {
    const p = await open(write({ cells: { A1: { v: 3 }, B1: { v: 31, xlsxF: '=ROW(T[@Q])', xlsxV: 31, hereF: '=A1+26', hereV: 29 }, C1: { f: '=B1*2' } } }))
    eq([/Excel calculated 31 here, dash 29/.test(await cell(p, 'B1').getAttribute('title') ?? ''), await cell(p, 'C1').innerText()], [true, '62'], 'the tip says both, and what reads the cell reads Excel’s')
    await cell(p, 'B1').click({ button: 'right' }); await pick(p, 'use-here'); await p.waitForTimeout(150)
    eq([await cell(p, 'B1').innerText(), await cell(p, 'C1').innerText(), /Excel had 31/.test(await cell(p, 'B1').getAttribute('title') ?? '')], ['29', '58', true], 'Use dash’s formula here: it calculates from now on, and says what Excel had')
    await cell(p, 'A1').click(); await p.keyboard.type('10'); await p.keyboard.press('Enter'); await p.waitForTimeout(150)
    eq(await cell(p, 'B1').innerText(), '36', 'and follows its cells')
    await p.context().close()
  })

  await part('a large Excel file says that it is being read and written', async () => {
    const p = await open(write({ cells: Object.fromEntries(Array.from({ length: 25_000 }, (_, i) => [`A${i + 1}`, { v: `text ${i} ${(i * 7919) % 99991}` }])) }))
    await p.evaluate(() => { window.__signs = []; new MutationObserver((l) => { for (const m of l) for (const n of m.addedNodes) if (n.classList?.contains('dx-working')) window.__signs.push([n.textContent, getComputedStyle(n.querySelector('.dx-working-spin')).animationName !== 'none']) }).observe(document.body, { childList: true }) })
    const down = p.waitForEvent('download', { timeout: 30_000 })
    await p.locator('[data-act="export-xlsx"]').evaluate((e) => e.click())
    const file = join(dir, 'big.xlsx'); await (await down).saveAs(file)
    eq((await p.evaluate(() => window.__signs))[0], ['Writing the Excel file…', true], 'export: a sign that moves')
    await p.waitForFunction(() => !document.querySelector('.dx-working'))
    const bytes = [...readFileSync(file)]
    await p.evaluate((bytes) => { const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(bytes)], 'big.xlsx')); const el = document.querySelector('.dg-scroll'); for (const t of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true })) }, bytes)
    await p.waitForFunction(() => window.__signs.length > 1, null, { timeout: 15_000 })
    eq((await p.evaluate(() => window.__signs))[1], ['Reading big.xlsx…', true], 'import: the same')
    await p.waitForFunction(() => !document.querySelector('.dx-working'), null, { timeout: 30_000 })
    await p.context().close()
  })

  eq(errors, [], 'no errors on the way')
} finally { await b.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
