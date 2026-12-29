#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT SOMEBODY TYPES IS WHAT THE CELL HOLDS. Every value here goes in with real keys, at a
// person's pace, in the built app: over a column or row the window cuts off, while a
// colleague edits, the window changes size, or the sheet scrolls; with two spaces; over a
// calculated cell; and a formula that answers FALSE. (Rigs that commit values from a script
// passed while the third key typed closed the editor.)
//
//   node scripts/test-dash-typing-browser.mjs      (needs dash/dist-single)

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
/** A part of the rig: what goes wrong in it is one failure, and the next part still runs. */
const part = async (name, f) => { console.log(name); try { await f() } catch (e) { checks++; failures++; console.log(`  FAIL  ${name}: ${String(e.message).split('\n')[0]}`) } }
const dir = mkdtempSync(join(tmpdir(), 'dash-ty-'))
let made = 0
const write = (sheets) => { const f = join(dir, `${++made}.bento.html`); writeFileSync(f, sheets ? shell.replace(BLOCK, (_, a, _b, c) => a + JSON.stringify({ format: 'bento/dash', version: 1, docId: `ty-${made}`, title: 'Typing', sheets }).replace(/</g, '\\u003c') + c) : shell); return pathToFileURL(f).href }
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH })
await watchScreen(b)
const errors = []
const PACE = { delay: 35 }
const grid = (cells = {}, x = {}) => ({ id: 'g', name: 'Sheet1', kind: 'canvas', cells, ...x })
const table = (x = {}) => ({ id: 't', name: 'Data', kind: 'table', rids: [[1, 60]], nextRid: 61, steps: [], columns: [{ id: 'k', name: 'Kind', type: 'text', w: 380 }, { id: 'p', name: 'Price', type: 'number', w: 380 }, { id: 'z', name: 'Double', type: 'number', formula: 'Price * 2', w: 200 }, { id: 'n', name: 'Note', type: 'text', w: 200 }], data: { k: { enc: 'raw', v: Array(60).fill('a') }, p: { enc: 'raw', v: Array.from({ length: 60 }, (_, i) => i + 1) }, n: { enc: 'raw', v: Array(60).fill(null) } }, ...x })
try {
  const open = async (url, opts = {}) => {
    const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, locale: 'en-US', ...opts })
    await ctx.route(/^https?:/, (r) => r.abort()); await ctx.routeWebSocket(/.*/, (ws) => ws.close())
    const p = await ctx.newPage(); p.setDefaultTimeout(6000)
    p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept().catch(() => {}))
    await p.goto(url); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-sizer .dg-cell')); return p
  }
  const cell = (p, k) => p.locator(`.dg-cell[data-key="${k}"]`)
  const at = (p, row, col) => p.locator(`.dg-row[data-row="${row}"] .dg-cell[data-col="${col}"]`)
  const held = (p, k, id = 'g') => p.evaluate(([k, id]) => window.bento.doc.sheets.find((s) => s.id === id || s.name === id).cells?.[k] ?? null, [k, id])
  const stored = (p, col, i) => p.evaluate(([c, i]) => window.bento.doc.sheets.find((s) => s.kind === 'table').data[c].v[i], [col, i])
  const editor = (p) => p.evaluate(() => { const e = document.querySelector('.dg-editing'); return e && document.activeElement === e ? e.textContent : null })
  /** (as an event: the headless shell has no clipboard to read) */
  const paste = (p, text) => p.evaluate((text) => { const dt = new DataTransfer(); dt.setData('text/plain', text); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt })) }, text)
  /** where the browser says a cell is cut off */
  const cut = (p, sel) => p.evaluate((sel) => { const c = document.querySelector(sel).getBoundingClientRect(), s = document.querySelector('.dg-scroll'), r = s.getBoundingClientRect(); return { right: c.left < r.left + s.clientWidth && c.right > r.left + s.clientWidth, bottom: c.top < r.top + s.clientHeight && c.bottom > r.top + s.clientHeight } }, sel)

  await part('a column the window cuts off', async () => {
    let p = await open(write()); await p.locator('.dx-tab', { hasText: 'Welcome' }).click()
    eq((await cut(p, '.dg-cell[data-key="G2"]')).right, true, 'the starter’s G is cut off at 1400 wide')
    await cell(p, 'G2').click(); await p.keyboard.type('Quarterly total', { delay: 70 }); await p.keyboard.press('Enter')
    eq((await held(p, 'G2', 'Welcome'))?.v, 'Quarterly total', 'a heading typed there is all there')
    await cell(p, 'G3').click(); await p.keyboard.type('=SUM(1,2,3)', PACE); await p.keyboard.press('Enter')
    eq((await held(p, 'G3', 'Welcome'))?.f, '=SUM(1,2,3)', 'and a formula')
    await p.close()
    p = await open(write([grid()]), { viewport: { width: 1000, height: 640 } })
    for (const zoom of [0.8, 1.25]) {
      await p.evaluate((z) => { document.body.style.zoom = String(z) }, zoom); await p.waitForTimeout(120)
      const k = await p.evaluate(() => { const s = document.querySelector('.dg-scroll'), r = s.getBoundingClientRect(); return [...document.querySelectorAll('.dg-row[data-row="4"] .dg-cell[data-key]')].filter((c) => { const x = c.getBoundingClientRect(); return x.left < r.right - 30 && x.right > r.right - 12 }).pop()?.dataset.key ?? null })
      if (!k) continue
      await cell(p, k).click({ position: { x: 5, y: 5 } }); await p.keyboard.type('Quarterly total', PACE); await p.keyboard.press('Enter')
      eq((await held(p, k))?.v, 'Quarterly total', `at ${zoom * 100}% (${k})`)
      await p.evaluate(() => { document.querySelector('.dg-scroll').scrollLeft = 0 })
    }
    await p.close()
  })
  await part('a row the window cuts off', async () => {
    const p = await open(write([grid()]), { viewport: { width: 1200, height: 651 } })
    const k = await p.evaluate(() => { const s = document.querySelector('.dg-scroll'), e = s.getBoundingClientRect().top + s.clientHeight; return [...document.querySelectorAll('.dg-cell[data-key^="B"]')].find((c) => c.getBoundingClientRect().bottom > e)?.dataset.key })
    eq((await cut(p, `.dg-cell[data-key="${k}"]`)).bottom, true, `${k} is cut off`)
    await cell(p, k).click({ position: { x: 20, y: 3 } }); await p.keyboard.type('Quarterly total', PACE); await p.keyboard.press('Enter'); await p.keyboard.type('and under it', PACE); await p.keyboard.press('Enter')
    eq([(await held(p, k))?.v, (await held(p, `B${Number(k.slice(1)) + 1}`))?.v], ['Quarterly total', 'and under it'], 'typed there, and in the row below')
    await p.close()
  })
  await part('a dataset, and a table placed on a sheet', async () => {
    const text = ['a', 'b', 'c', 'd', 'e']
    let p = await open(write([table({ columns: text.map((id) => ({ id, name: id, type: 'text', w: 190 })), data: Object.fromEntries(text.map((id) => [id, { enc: 'raw', v: Array(60).fill('x') }])) })]), { viewport: { width: 1000, height: 700 } })
    // (a mouse at the place: a click by name scrolls the cell into view first, and the cut-off cell is the point)
    const edge = await p.evaluate(() => { const s = document.querySelector('.dg-scroll'), end = s.getBoundingClientRect().left + s.clientWidth; for (const c of document.querySelectorAll('.dg-row[data-row="2"] .dg-cell[data-col]')) { const r = c.getBoundingClientRect(); if (r.left < end - 10 && r.right > end) return [c.dataset.col, r.left + 5, r.top + 5] } return null })
    eq(!!edge, true, 'one of its columns is cut off')
    await p.mouse.click(edge[1], edge[2]); await p.keyboard.type('Quarterly total', PACE); await p.keyboard.press('Enter')
    eq(await stored(p, edge[0], 2), 'Quarterly total', 'and holds what is typed there')
    await p.close()
    p = await open(write([grid(), table({ rids: [[1, 3]], placed: { on: 'g', r: 2, c: 3 }, data: { k: { enc: 'raw', v: ['a', 'b', 'c'] }, p: { enc: 'raw', v: [1, 2, 3] }, n: { enc: 'raw', v: [null, null, null] } } })]), { viewport: { width: 860, height: 700 } })
    const last = await p.evaluate(() => { const r = document.querySelector('.dg-scroll').getBoundingClientRect(); return [...document.querySelectorAll('.dg-row[data-row="3"] .dg-pt')].map((c) => [c.dataset.key, c.getBoundingClientRect()]).filter(([, x]) => x.left < r.right).pop()?.[0] })
    await cell(p, 'D4').click(); await p.keyboard.type('Quarterly', { delay: 60 })
    await p.evaluate(() => { document.querySelector('.dg-scroll').scrollLeft += 60 }); await p.waitForTimeout(80)
    await p.keyboard.type(' total', PACE); await p.keyboard.press('Enter')
    eq([await stored(p, 'k', 0), typeof last], ['Quarterly total', 'string'], 'in a placed table that scrolls while it is typed in')
    await p.close()
  })
  await part('while something else happens', async () => {
    const p = await open(write([grid({ A1: { v: 1 }, B1: { f: '=A1*2' } })]), { viewport: { width: 1200, height: 700 } })
    const typed = async (k, first, act, rest) => { await cell(p, k).click(); await p.keyboard.type(first, PACE); await act(); await p.waitForTimeout(120); await p.keyboard.type(rest, PACE); await p.keyboard.press('Enter'); return (await held(p, k))?.v ?? (await held(p, k))?.f }
    const other = () => p.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { A1: { v: 21 } } }))
    eq(await typed('C3', 'Quarterly', other, ' total'), 'Quarterly total', 'somebody else’s edit')
    eq(await cell(p, 'B1').innerText(), '42', '…which is on screen')
    eq(await typed('C4', '=SUM(A1', other, ',B1)'), '=SUM(A1,B1)', 'the same in the middle of a formula')
    eq(await typed('C5', 'Quarterly', () => p.setViewportSize({ width: 1000, height: 620 }), ' total'), 'Quarterly total', 'the window made smaller')
    eq(await typed('C6', 'Quarterly', async () => { await p.evaluate(() => { document.querySelector('.dg-scroll').scrollTop = 4000 }); await p.waitForTimeout(150) }, ' total'), 'Quarterly total', 'the sheet scrolled far away')
    eq(await p.evaluate(() => { const c = document.querySelector('.dg-cell[data-key="C6"]')?.getBoundingClientRect(), s = document.querySelector('.dg-scroll').getBoundingClientRect(); return !!c && c.top >= s.top && c.bottom <= s.bottom }), true, '…and it comes back to where the typing is')
    await cell(p, 'C7').click(); await p.keyboard.type('Qurterly', PACE); for (let i = 0; i < 6; i++) await p.keyboard.press('ArrowLeft')
    await other(); await p.waitForTimeout(80); await p.keyboard.type('a'); await p.keyboard.press('Enter')
    eq((await held(p, 'C7'))?.v, 'Quarterly', 'the caret stays in the middle of the word')
    await cell(p, 'C8').click(); await p.keyboard.type('=COUNTI', PACE); await other(); await p.waitForTimeout(80)
    eq([await editor(p), await p.locator('.dx-ac:visible').count() === 1], ['=COUNTI', true], 'the list of functions stays open'); await p.keyboard.press('Escape'); await p.keyboard.press('Escape')
    eq([await editor(p), await held(p, 'C8')], [null, null], 'Escape still leaves the cell as it was')
    await cell(p, 'C9').click(); await p.keyboard.type('=', PACE); await cell(p, 'A1').click(); await other(); await p.waitForTimeout(80); await cell(p, 'B1').click(); await p.keyboard.press('Enter')
    eq((await held(p, 'C9'))?.f, '=B1', 'a cell pointed at, and then another instead of it')
    await p.close()
  })
  await part('the row is deleted by somebody else', async () => {
    const p = await open(write([table()]))
    await at(p, 1, 'n').click(); await p.keyboard.type('Keep this', PACE); await p.evaluate(() => window.bento.commit({ op: 'removeRows', sheet: 't', at: 1, count: 1, rids: [2] })).catch(() => {}); await p.waitForTimeout(100)
    const gone = await p.evaluate(() => window.bento.doc.sheets[0].rids.reduce((a, [, n]) => a + n, 0)) === 59
    if (!gone) { await p.evaluate(() => { const s = window.bento.doc.sheets[0]; return window.bento.commit({ op: 'deleteRows', sheet: 't', rids: [2] }) }).catch(() => {}); await p.waitForTimeout(100) }
    eq(await p.evaluate(() => window.bento.doc.sheets[0].rids.reduce((a, [, n]) => a + n, 0)), 59, 'it is gone')
    eq(await editor(p), 'Keep this', 'the words are still there')
    await p.keyboard.press('Enter'); eq([/deleted while you were typing/.test(await p.locator('.dg-refuse-tip').innerText()), await editor(p)], [true, 'Keep this'], 'and it says they have nowhere to go')
    await p.keyboard.press('Escape'); eq([await editor(p), await stored(p, 'n', 1)], [null, null], 'Escape lets them go, and no other row has them')
    await p.close()
  })

  await part('two spaces', async () => {
    const p = await open(write([grid({ D1: { v: 'New\u00a0York' } })]))
    const type = async (k, x) => { await cell(p, k).click(); await p.keyboard.type(x, PACE); await p.keyboard.press('Enter') }
    await type('A1', 'New  York'); await type('A2', '  a  b '); await type('B1', '=LEN(TRIM("  a  b "))'); await type('B2', '=LEN(A2)'); await type('B3', '=COUNTIF(A1,"New  York")')
    eq([(await held(p, 'A1'))?.v, (await held(p, 'A2'))?.v], ['New  York', '  a  b '], 'are two ordinary spaces')
    eq([await cell(p, 'B1').innerText(), await cell(p, 'B2').innerText(), await cell(p, 'B3').innerText()], ['3', '7', '1'], 'TRIM, LEN and COUNTIF see them')
    eq(await cell(p, 'A1').locator('.dg-v').evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); const w = r.getBoundingClientRect().width; e.textContent = 'New York'; r.selectNodeContents(e); return w > r.getBoundingClientRect().width + 1 }), true, 'and both are drawn')
    await cell(p, 'D1').click(); await p.keyboard.press('F2'); await p.keyboard.type('!'); await p.keyboard.press('Enter')
    eq((await held(p, 'D1'))?.v, 'New\u00a0York!', 'a no-break space that was in the file stays one')
    await cell(p, 'A5').click(); await p.locator('.dx-fx-input').click(); await p.keyboard.type('New  York', PACE); await p.keyboard.press('Enter'); eq((await held(p, 'A5'))?.v, 'New  York', 'the formula bar too')
    await p.close()
    const q = await open(write([table()])); await at(q, 0, 'k').click(); await q.keyboard.type('New  York', PACE); await q.keyboard.press('Enter'); eq(await stored(q, 'k', 0), 'New  York', 'and a dataset'); await q.close()
  })

  await part('typing over a calculated cell', async () => {
    const p = await open(write([table(), grid({ A1: { f: '=SUM(Data!C2:C4)' }, A2: { f: '=Data!C2' } })]))
    const col = () => p.evaluate(() => window.bento.doc.sheets[0].columns[2].formula)
    const row = (n) => at(p, n, 'z').innerText()
    await at(p, 1, 'z').click(); await p.keyboard.type('1000000', PACE); await p.keyboard.press('Enter')
    eq([await col(), (await held(p, 'z:2', 't'))?.v, await row(0), await row(1), await row(2)], ['Price * 2', 1000000, '2', '1000000', '6'], 'changes that cell, all of the number, and no other')
    eq([await p.locator('.dg-lone').count(), await at(p, 1, 'z').getAttribute('title')], [1, 'Typed over this column’s formula. Delete it to calculate this cell again.'], 'which is marked, and says why')
    await p.locator('.dx-tab', { hasText: 'Sheet1' }).click(); eq([await cell(p, 'A1').innerText(), await cell(p, 'A2').innerText()], ['1000014', '1000000'], 'formulas elsewhere read it'); await p.locator('.dx-tab', { hasText: 'Data' }).click()
    await at(p, 1, 'z').click(); eq(await p.locator('.dx-fx-input').inputValue(), '1000000', 'the formula bar shows the value')
    await p.keyboard.press('F2'); eq(await editor(p), '1000000', 'F2 edits it'); await p.keyboard.press('Escape')
    await p.keyboard.press('Delete'); eq([await held(p, 'z:2', 't'), await row(1), await p.locator('.dg-lone').count()], [null, '4', 0], 'Delete calculates it again')
    await p.keyboard.press('Control+z'); eq([await row(1), await p.locator('.dg-lone').count()], ['1000000', 1], 'undo brings it back'); await p.keyboard.press('Control+z'); eq(await row(1), '4', 'and undo again the formula')
    await at(p, 0, 'z').click(); await p.locator('.dx-fx-input').click(); await p.keyboard.press('Control+a'); await p.keyboard.type('77', PACE); await p.keyboard.press('Enter')
    eq([await col(), await row(0), await row(1)], ['Price * 2', '77', '4'], 'a value in the formula bar is for one cell too')
    await at(p, 2, 'z').click(); await p.keyboard.type('=Price*3', PACE); eq(await p.locator('.dx-ask-in').inputValue(), '=Price*3', '= opens the column’s formula, with every key'); await p.keyboard.press('Enter')
    eq([await col(), await row(1), await row(2), await row(0)], ['Price*3', '6', '9', '77'], 'and it is for every row, but the one typed over')
    await at(p, 2, 'z').click(); await p.keyboard.type('=', PACE); await p.keyboard.press('Enter'); eq([await p.locator('.dx-ask').count(), await col()], [1, 'Price*3'], 'an = alone does not take the formula away'); await p.keyboard.press('Escape')
    await p.close()
    const q = await open(write([grid(), table({ rids: [[1, 3]], placed: { on: 'g', r: 1, c: 1 }, columns: [{ id: 'k', name: 'Kind', type: 'text' }, { id: 'p', name: 'Price', type: 'number' }, { id: 'z', name: 'Double', type: 'number', formula: 'Price * 2' }], data: { k: { enc: 'raw', v: ['a', 'b', 'c'] }, p: { enc: 'raw', v: [1, 2, 3] } } })]))
    await cell(q, 'D3').click(); await q.keyboard.type('1000', PACE); await q.keyboard.press('Enter')
    eq([await cell(q, 'D3').innerText(), await cell(q, 'D4').innerText(), await q.locator('.dg-lone').count()], ['1000', '4', 1], 'the same in a table placed on a sheet')
    await cell(q, 'D3').click(); await q.keyboard.press('Delete'); eq([await cell(q, 'D3').innerText(), await q.locator('.dg-lone').count()], ['2', 0], 'and Delete there')
    await cell(q, 'D3').click(); await q.keyboard.type('=Price*5', PACE); eq(await q.locator('.dx-ask-in').inputValue(), '=Price*5', 'and ='); await q.keyboard.press('Enter'); eq(await cell(q, 'D5').innerText(), '15', '…for every row')
    await q.close()
  })

  await part("Excel's plain dates", async () => {
    const f = '[$-sys]m/d/yyyy', p = await open(write([grid({ A1: { v: 'Day' }, A2: { v: '2026-03-04', format: f }, A3: { v: '2026-03-05', format: f }, A4: { v: '2026-04-03', format: f }, B2: { f: '=A3-A2' } })])), of = (k) => cell(p, k).innerText()
    const was = await of('A3'); await cell(p, 'A3').click(); await p.keyboard.type('3/6/2026', PACE); await p.keyboard.press('Enter'); eq([was, await of('A3'), (await held(p, 'A3')).v, await of('B2')], ['3/5/2026', '3/6/2026', '2026-03-06', '2'], 'typed as it is shown, it is a day, and formulas count with it')
    await cell(p, 'A3').click(); const list = p.locator('[data-dp-field="number-format"]'); if (await list.count()) eq(await list.evaluate((e) => e.selectedOptions[0].textContent), 'Date, as your language writes it', 'the format list has a name for it')
    await cell(p, 'A2').click(); await p.keyboard.press('ControlOrMeta+Shift+l'); await p.waitForTimeout(150); await p.locator('.dg-fbtn').first().click(); await p.waitForTimeout(150); const shown = await p.locator('.dfx').innerText(); await p.locator('.dfx-op').selectOption({ index: 1 }); const op = await p.locator('.dfx-op').evaluate((e) => e.selectedOptions[0].textContent); await p.locator('.dfx-a').fill('3/6/2026'); await p.locator('[data-a="apply"]').click(); await p.waitForTimeout(200)
    eq([/3\/4\/2026/.test(shown), await p.evaluate(() => [...document.querySelectorAll('.dg-cell[data-key^="A"]')].map((e) => e.innerText.trim()).filter((x) => /\d/.test(x)).join())], [true, '3/6/2026,4/3/2026'], `a filter asks as the cells show it (${op})`); await p.close()
  })

  await part('hours in a dataset', async () => {
    const p = await open(write([table({ rids: [[1, 3]], columns: [{ id: 'k', name: 'Kind', type: 'text' }, { id: 'n', name: 'Hours', type: 'number', format: '[h]:mm:ss' }, { id: 'd', name: 'Day', type: 'date', format: '[$-sys]m/d/yyyy' }], data: { k: { enc: 'raw', v: ['a', 'b', 'c'] }, n: { enc: 'raw', v: [25.6 / 24, 17.6 / 24, 1] }, d: { enc: 'raw', v: ['2026-03-04', '2026-03-05', null] } }, totals: { n: 'sum' } })]))
    await at(p, 1, 'n').click(); const bar = await p.locator('.dx-fx-input').inputValue(); await p.keyboard.type('1:30', PACE); await p.keyboard.press('Enter'); await at(p, 2, 'n').click(); await p.keyboard.type('40:15', PACE); await p.keyboard.press('Enter'); await p.waitForTimeout(80)
    eq([bar.trim(), await at(p, 1, 'n').innerText(), await stored(p, 'n', 1), await at(p, 2, 'n').innerText(), await p.locator('.dv-bad').count(), /67:21:00/.test(await p.locator('.dg-tot, .dg-foot').allInnerTexts().then((l) => l.join(' ')))], ['17:36', '1:30:00', 0.0625, '40:15:00', 0, true], 'are typed as hours, offered as hours, and add up')
    await p.locator('.dg-h[data-col="d"]').hover(); await p.locator('[data-filter="d"]').click(); await p.waitForTimeout(150); const menu = p.locator('.dfx'); eq([(await at(p, 0, 'd').innerText()), /2026-03-04/.test(await menu.first().innerText())], ['2026-03-04', true], 'the filter lists days as the column shows them'); await p.close()
  })

  await part('what fits is shown, and nothing is cut', async () => {
    // numbers and days in columns from far too narrow to wide, as they come from Excel; every cell is measured after it is drawn
    const V = [[1234567.89, '#,##0.00'], [1234.5, '$#,##0.00'], [-1234.5, '#,##0.00_);[Red](#,##0.00)'], ['2026-11-25', 'm/d/yyyy'], ['2026-11-25 18:05', 'm/d/yyyy h:mm'], ['2026-12-24', 'dddd, d mmmm yyyy'], [0.1256, '0.00%'], [1234.56789], [9783161484100], [1 / 3], [-98765.4321], [1.5e-9], [45, '#,##0.00 CHF']], L = Array.from({ length: 127 }, (_, c) => (c < 26 ? '' : String.fromCharCode(64 + Math.floor(c / 26))) + String.fromCharCode(65 + (c % 26))), cells = {}, cols = {}
    for (let c = 0; c < 127; c++) { cols[L[c]] = 34 + c; // (every width: a gap of one or two pixels between what is allowed and what there is was not seen)
      V.forEach(([v, format], r) => { cells[`${L[c]}${r + 1}`] = { v, ...(format ? { format } : {}), ...(r % 4 === 3 ? { bold: true } : {}), ...(r % 5 === 2 ? { border: 'trbl' } : {}) } }) }
    const url = write([grid(cells, { cols })]), wrong = [], seen = {}
    for (const [scale, font] of [[1, ''], [0.9, ''], [1.1, ''], [1.25, ''], [2, ''], [1, 'Liberation Sans Narrow, Arial Narrow, sans-serif'], [1, 'DejaVu Sans, Verdana, sans-serif'], [1, 'Liberation Sans, Arial, sans-serif']]) {
      const p = await open(url, { deviceScaleFactor: scale, viewport: { width: 12_800, height: 600 } }); if (font) { await p.addStyleTag({ content: `.dg-table, .dg-table * { font-family: ${font} !important }` }); await p.evaluate(() => { window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { A30: { v: 1 } } }) }); await p.reload(); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-sizer .dg-cell')); await p.addStyleTag({ content: `.dg-table, .dg-table * { font-family: ${font} !important }` }); await p.evaluate(() => { Object.defineProperty(window, 'devicePixelRatio', { value: devicePixelRatio + 1e-6, configurable: true }); window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { A31: { v: 2 } } }) }) }
      await p.waitForTimeout(120); const l = await p.evaluate(() => [...document.querySelectorAll('.dg-cell[data-key]')].filter((e) => e.innerText.trim() && !/3[01]$/.test(e.dataset.key)).map((e) => { const v = e.querySelector('.dg-v'), r = document.createRange(), w = (t) => { const was = v.textContent; v.textContent = t; r.selectNodeContents(v); const x = r.getBoundingClientRect().width; v.textContent = was; return x }, t = v.textContent, s = getComputedStyle(e), px = e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight), most = e.clientWidth - 2, over = e.scrollWidth > e.clientWidth; return [e.dataset.key, t, e.title, Math.round(w(t) * 10) / 10, Math.round(w(e.title || t) * 10) / 10, px, most, over] }))
      for (const [k, t, whole, w, all, px, most, over] of l) { if ((w > px + 0.6 || over) && !/^#+$/.test(t)) wrong.push(`${scale} ${font.slice(0, 12)} ${k} ${t} is cut: ${w}/${px}`); if (/^#+$/.test(t) && all < most - 0.6) wrong.push(`${scale} ${font.slice(0, 12)} ${k} ${t} for ${whole}: ${all}/${most}`) } seen[`${scale}${font.slice(0, 5)}`] = [l.length, l.filter((x) => /^#+$/.test(x[1])).length]; await p.close()
    }
    eq([wrong.slice(0, 8), wrong.length, Object.values(seen).every(([n, h]) => n === 1651 && h > 100 && h < 900)], [[], 0, true], `1,651 cells, every width from 34 to 160, at 5 sizes of the page and in 3 other fonts (${JSON.stringify(seen)})`)
    const q = await open(write([grid({ A1: { v: 12345678901 }, A2: { v: 12345678901 }, B1: { v: 0.1 }, B2: { v: 0.2 }, B3: { v: -0.3 }, C1: { v: '$1,234,567.89' }, D1: { v: 1234567.89, format: '$#,##0.00' }, E1: { v: 123456789.12, format: '$#,##0.00' }, E2: { v: 1000000000.34, format: '$#,##0.00' } })])), bar = () => q.evaluate(() => document.body.innerText.match(/Sum [^\n]*/)?.[0] ?? ''); await cell(q, 'A1').click(); await cell(q, 'A2').click({ modifiers: ['Shift'] }); const one = await bar(); await cell(q, 'B1').click(); await cell(q, 'B3').click({ modifiers: ['Shift'] }); const two = await bar(); eq([/Sum 24,691,357,802 .* Avg 12,345,678,901 /.test(one), /Sum 0 .* Avg 0 /.test(two), /Sum 1,123,456,789\.46 .* Avg 561,728,394\.73 /.test(await (async () => { await cell(q, 'E1').click(); await cell(q, 'E2').click({ modifiers: ['Shift'] }); return bar() })()), await cell(q, 'D1').innerText()], [true, true, true, '$1,234,567.89'], 'every digit in the bar, nothing for what cancels out, and a million dollars in an ordinary column'); await q.close()
    const t = await open(write([table({ rids: [[1, 3]], columns: [{ id: 'n', name: 'N', type: 'number', w: 60, format: '0.00' }, { id: 'd', name: 'Day', type: 'date', w: 50 }, { id: 'l', name: 'L', type: 'number', w: 98, validate: { kind: 'list', list: ['12345.78', '2'], on: 'warn' } }], data: { n: { enc: 'raw', v: [123456.78, 2, 3] }, d: { enc: 'raw', v: ['2026-11-25', null, null] }, l: { enc: 'raw', v: [12345.78, 2, 3] } }, totals: { n: 'sum' } })])), fits = () => t.evaluate(() => [...document.querySelectorAll('.dg-row .dg-cell[data-col], .dg-foot-row .dg-cell')].filter((e) => e.innerText.trim() && e.scrollWidth > e.clientWidth + 1 && !/#$/.test(e.innerText)).map((e) => e.innerText))
    const narrow = [await at(t, 0, 'n').innerText(), await at(t, 0, 'n').getAttribute('aria-label'), await fits()]; for (const c of ['n', 'd']) { const g = await t.locator(`.dg-h[data-col="${c}"] .dg-grip, .dg-h[data-col="${c}"] [data-resize]`).first(); await g.dblclick(); await t.waitForTimeout(80) } eq([narrow, await at(t, 0, 'l').locator('.dg-v').innerText(), await at(t, 0, 'n').innerText(), await at(t, 0, 'd').innerText(), await fits()], [['####', '123456.78', []], '12345.78', '123456.78', '2026-11-25', []], 'a dataset: #### is read out whole, nothing is cut in the totals either, and a fitted column shows all'); await t.close()
  })

  await part('a filter on days with a time', async () => {
    const f = '[$-sys]m/d/yyyy', p = await open(write([grid({ A1: { v: 'When' }, A2: { v: '2026-03-04 09:00', format: f }, A3: { v: '2026-03-04 18:05:45', format: f }, A4: { v: '2026-03-05 00:00', format: f }, A5: { v: '2026-03-06', format: f }, C9: { v: -0.0625, format: 'h:mm' } })])), rows = () => p.evaluate(() => [2, 3, 4, 5].filter((r) => document.querySelector(`.dg-cell[data-key="A${r}"]`)).join())
    const neg = await cell(p, 'C9').innerText(); await cell(p, 'A2').click(); await p.keyboard.press('ControlOrMeta+Shift+l'); await p.waitForTimeout(150); const ask = async (op, v) => { await p.locator('.dg-fbtn').first().click(); await p.waitForTimeout(120); await p.locator('.dfx-op').selectOption(op); await p.locator('.dfx-a').fill(v); await p.locator('[data-a="apply"]').click(); await p.waitForTimeout(150); return rows() }
    const sent = async (v) => { await ask('<>', v); const { exportXlsx } = await import('../dash/src/xlsx.ts'), { readZip } = await import('../dash/src/zip.ts'), z = await readZip((await exportXlsx(await p.evaluate(() => structuredClone(window.bento.doc)), { at: new Date(0) })).bytes); return /<customFilters.*<\/customFilters>/.exec(new TextDecoder().decode(z.get('xl/worksheets/sheet1.xml')))?.[0].replace(/<\/?customFilters>/g, '') }
    eq([await sent('3/4/2026'), /lessThan" val="46085\.7534.*greaterThanOrEqual" val="46085\.7541/.test(await sent('3/4/2026 18:05'))], ['<customFilter operator="lessThan" val="46085"/><customFilter operator="greaterThanOrEqual" val="46086"/>', true], 'not that day goes to Excel as before it or after it')
    eq([neg, await ask('=', '3/4/2026'), await ask('=', '3/4/2026 18:05'), await ask('<=', '3/4/2026'), await ask('>', '3/4/2026'), await ask('=', '3/6/2026'), await ask('<>', '3/4/2026'), await ask('<>', '3/4/2026 18:05')], ['-1:30', '2,3', '3', '2,3', '4,5', '5', '4,5', '2,4,5'], 'asks for the day, or the minute, that the cells show'); await p.close()
  })

  await part('one day, two orders', async () => {
    const f = '[$-sys]m/d/yyyy', url = write([grid({ A2: { v: '2026-03-04', format: f } })]).replace(/$/, ''), l = []; const { readFileSync, writeFileSync: put } = await import('node:fs'), file = fileURLToPath(url); put(file, readFileSync(file, 'utf8').replace('"title":"Typing"', `"title":"Typing","collab":{"on":true,"room":"w-day","key":"${'K'.repeat(43)}"}`))
    const ctx = await b.newContext({ locale: 'en-US' }), other = await b.newContext({ locale: 'en-GB' }); for (const c of [ctx, other]) { await c.route(/^https?:/, (r) => r.abort()); await c.routeWebSocket(/.*/, (ws) => ws.close()); const p = await c.newPage(); await p.goto(url); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-sizer .dg-cell')); await cell(p, 'A3').click(); await p.evaluate((f) => window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { A3: { format: f } } }), f); await p.keyboard.type('3/6/2026', PACE); await p.keyboard.press('Enter'); await p.waitForTimeout(100); l.push([await cell(p, 'A2').innerText(), await cell(p, 'A3').innerText(), (await held(p, 'A3')).v]); await c.close() }
    eq(l, [['3/4/2026', '3/6/2026', '2026-03-06'], ['04/03/2026', '03/06/2026', '2026-06-03']], 'the same day in an American and a British window, and 3/6 typed in each is what each reads')
  })

  await part('a double-click', async () => {
    // (the first press draws the cells anew, and then the browser sends no dblclick at all: it opened nothing, in either grid)
    const p = await open(write([grid({ F6: { v: 'one two three' }, H6: { f: '=1+1' } }), table({ id: 'u', name: 'U', rids: [[1, 1]], columns: [{ id: 'k', name: 'Kind', type: 'text', w: 200 }], data: { k: { enc: 'raw', v: ['a'] } }, placed: { on: 'g', r: 0, c: 0 } })])), inside = async (l) => { const q = await l.boundingBox(); return [q.x + 12, q.y + q.height / 2] }
    const l = []; for (const k of ['F6', 'H6', 'J9', 'A2']) { await cell(p, k).dblclick(); await p.waitForTimeout(80); l.push(await editor(p)); await p.keyboard.press('Escape') } eq(l, ['one two three', '=1+1', '', 'a'], 'opens a cell of a spreadsheet: text, a formula, an empty one, one of a table')
    await cell(p, 'F6').dblclick(); await p.waitForTimeout(700); await p.mouse.click(...await inside(cell(p, 'F6'))); await p.keyboard.type('X'); const x = await editor(p); await p.waitForTimeout(700); await p.mouse.dblclick(...await inside(cell(p, 'F6'))); await p.keyboard.type('1'); eq([/^o?n?Xn?e? two three$|^oneX? two three$/.test(x) && x.includes('X'), await editor(p)], [true, '1 two three'], 'in an open cell a click puts the caret there, and a double-click takes the word'); await p.keyboard.press('Escape')
    await p.mouse.dblclick(...await inside(cell(p, 'A1'))); await p.waitForTimeout(80); await p.keyboard.press('ControlOrMeta+a'); await p.keyboard.type('Sort'); await p.keyboard.press('Enter'); eq(await cell(p, 'A1').locator('.dg-v').innerText(), 'Sort', 'on a heading of a table: another name'); await p.close()
    const q = await open(write([table()])); await at(q, 1, 'k').dblclick(); await q.waitForTimeout(80); eq(await editor(q), await stored(q, 'k', 1), 'opens a cell of a dataset'); await q.keyboard.press('Escape'); const n = await q.evaluate(() => window.bento.doc.sheets[0].rids.reduce((n, [, k]) => n + k, 0)); eq(n, 60, 'and adds no row'); await q.close()
  })

  await part('a number in a narrow cell', async () => {
    const wide = (c) => c.evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e.querySelector('.dg-v')); return Math.round(r.getBoundingClientRect().width) <= e.clientWidth }), of = async (c) => [await c.locator('.dg-v').innerText(), await c.getAttribute('title')]
    const cols = { A: 60, B: 40, C: 60, D: 60, E: 60, F: 30, G: 100 }, p = await open(write([grid({ A1: { v: 1234.56789 }, B1: { v: 123456789 }, C1: { v: 12000, format: '$#,##0.00' }, D1: { v: '2026-12-24', format: 'dddd, d mmmm yyyy' }, E1: { v: 'a text that is longer' }, F1: { v: 7 }, G1: { f: '=1/3' }, A2: { v: 1234.56789, bold: true }, C2: { v: 12000.5, format: '0.00', wrap: true } }, { cols })]))
    const got = {}; for (const k of ['A1', 'B1', 'C1', 'D1', 'E1', 'F1', 'G1', 'C2']) got[k] = await of(cell(p, k)); const fit = await Promise.all(['A1', 'C1', 'D1', 'F1', 'G1', 'A2'].map((k) => wide(cell(p, k))))
    eq([/^1234\.\d{1,4}$|^1235$/.test(got.A1[0]), got.A1[1], /^#{2,4}$/.test(got.B1[0]) && got.B1[1] === '123456789', got.C1, got.D1, got.E1[0], got.F1, /^0\.3{6,9}$/.test(got.G1[0]), fit], [true, '1234.56789', true, ['####', '$12,000.00'], ['####', 'Thursday, 24 December 2026'], 'a text that is longer', ['7', null], true, Array(6).fill(true)], 'is rounded, or #### with the whole on hover; only text is cut')
    await p.evaluate(() => window.bento.commit({ op: 'setCanvasSizes', sheet: 'g', cols: { A: 140, B: 140, C: 140, D: 240 } })); await p.waitForTimeout(100); eq([await cell(p, 'A1').innerText(), await cell(p, 'B1').innerText(), await cell(p, 'C1').innerText(), await cell(p, 'D1').innerText(), await held(p, 'A1')], ['1234.56789', '123456789', '$12,000.00', 'Thursday, 24 December 2026', { v: 1234.56789 }], 'made wider: all of it, and the value was never touched'); await p.close()
    const q = await open(write([table({ rids: [[1, 2]], columns: [{ id: 'k', name: 'Kind', type: 'text', w: 120 }, { id: 'p', name: 'Price', type: 'money', w: 60 }, { id: 'n', name: 'Num', type: 'number', w: 60 }, { id: 'd', name: 'Day', type: 'date', w: 50 }], data: { k: { enc: 'raw', v: ['a', 'b'] }, p: { enc: 'raw', v: [123456.5, 2] }, n: { enc: 'raw', v: [1234.56789, 2] }, d: { enc: 'raw', v: ['2026-12-24', null] } }, totals: { n: 'avg' } })]))
    eq([await of(at(q, 0, 'p')), /^1234\.5?7?$|^1235$/.test((await of(at(q, 0, 'n')))[0]), await of(at(q, 0, 'd')), (await at(q, 1, 'n').innerText())], [['####', '123,456.50'], true, ['####', '2026-12-24'], '2'], 'the same in a dataset'); await q.close()
  })

  await part('a cell that came from Excel', async () => {
    const kept = { v: 7, xlsxF: '=NOPE(A1)', xlsxV: 7 }
    let p = await open(write([grid({ A1: { v: 777 }, B1: kept, C1: { f: '=SUM(E1:E2*E1:E2)', xlsxF: '=SUM(E1:E2*E1:E2)', xlsxArray: 'C1' }, E1: { v: 1 }, E2: { v: 2 } })]))
    const undoable = () => p.evaluate(() => window.bento.store?.canUndo ?? null)
    for (const k of ['B1', 'C1']) { const was = await held(p, k); await cell(p, k).dblclick(); await cell(p, 'G9').click(); eq(await held(p, k), was, `${k}, opened and left as it was, keeps where it came from`) }
    eq(await undoable() === true, false, 'and leaves no step to undo')
    await cell(p, 'A1').click(); await p.keyboard.press('Control+c'); await cell(p, 'C1').click(); await paste(p, '777'); await p.waitForFunction(() => !window.bento.doc.sheets[0].cells.C1?.f, null, { timeout: 4000 }).catch(() => {})
    eq(await held(p, 'C1'), { v: 777 }, 'a value pasted over an array formula is only the value')
    await cell(p, 'A1').click(); await cell(p, 'B1').click({ modifiers: ['Shift'] }); await p.keyboard.press('Control+r'); await p.waitForTimeout(100)
    eq(await held(p, 'B1'), { v: 777 }, 'and so is one filled over a kept formula')
    await p.close()
    p = await open(write([table({ cells: { 'n:2': { v: 'old', xlsxF: '=NOPE(1)' }, 'p:3': { v: 50 } } })]))
    await at(p, 0, 'n').click(); await p.keyboard.type('new', PACE); await p.keyboard.press('Enter')
    await at(p, 0, 'n').click(); await at(p, 1, 'n').click({ modifiers: ['Shift'] }); await p.keyboard.press('Control+d'); await p.waitForTimeout(100)
    eq([await held(p, 'n:2', 't'), await at(p, 1, 'n').innerText()], [null, 'new'], 'filled down in a dataset')
    await at(p, 1, 'p').click(); await at(p, 2, 'p').click({ modifiers: ['Shift'] }); await p.keyboard.press('Control+d'); await p.waitForTimeout(100)
    eq([await held(p, 'p:3', 't'), await at(p, 2, 'p').innerText()], [null, '2'], '…and over a corrected cell')
    await at(p, 4, 'p').click(); await paste(p, '777'); await p.waitForTimeout(120)
    eq(await stored(p, 'p', 4), 777, 'a number pasted from another program is a number')
    await p.close()
  })
  await part('a record of a placed table that moves', async () => {
    const p = await open(write([grid(), table({ rids: [[1, 3]], placed: { on: 'g', r: 0, c: 0 }, columns: [{ id: 'k', name: 'Kind', type: 'text' }, { id: 'p', name: 'Price', type: 'number' }], data: { k: { enc: 'raw', v: ['x', 'y', 'z'] }, p: { enc: 'raw', v: [1, 2, 3] } } })]))
    await cell(p, 'B3').click(); await p.keyboard.type('9', PACE)
    await p.evaluate(() => window.bento.commit({ op: 'insertRows', sheet: 't', rids: [9], at: [0], values: {} })); await p.waitForTimeout(120)
    await p.keyboard.type('9', PACE); await p.keyboard.press('Enter')
    eq(await p.evaluate(() => { const d = window.bento.doc.sheets.find((s) => s.id === 't').data; return [d.k.v, d.p.v] }), [[null, 'x', 'y', 'z'], [null, 1, 99, 3]], 'what is typed goes to the record it was typed on')
    await cell(p, 'B4').click(); await p.keyboard.type('5', PACE); await p.evaluate(() => window.bento.commit({ op: 'deleteRows', sheet: 't', rids: [2] })); await p.waitForTimeout(120); await p.keyboard.press('Enter')
    eq([/deleted while you were typing/.test(await p.locator('.dg-refuse-tip').innerText()), await p.evaluate(() => window.bento.doc.sheets.find((s) => s.id === 't').data.p.v)], [true, [null, 1, 3]], 'and to no other when that is deleted'); await p.keyboard.press('Escape')
    await p.close()
  })
  await part('the sheet itself goes, or another is opened', async () => {
    const p = await open(write([table(), grid()]))
    await p.locator('.dx-tab', { hasText: 'Sheet1' }).click(); await cell(p, 'B2').click(); await p.keyboard.type('9', PACE)
    await p.evaluate(() => window.bento.commit({ op: 'setSheet', id: 'g' })); await p.waitForTimeout(150)
    eq([await p.evaluate(() => window.bento.doc.sheets.length), await p.locator('.dg-cell[data-col="k"]').count() > 0], [1, true], 'deleted by somebody else while it is typed in: the next sheet is shown')
    await at(p, 0, 'n').click(); await p.keyboard.type('works', PACE); await p.keyboard.press('Enter'); eq(await stored(p, 'n', 0), 'works', 'and can be typed in')
    await p.close()
    const q = await open(write([grid(), grid({}, { id: 'h', name: 'Other' })]))
    await cell(q, 'B2').click(); await q.keyboard.type('=SUM(1', PACE); await q.locator('.dx-tab', { hasText: 'Other' }).click(); await q.waitForTimeout(150)
    eq([await editor(q) ?? await q.evaluate(() => document.querySelector('.dg-editing')?.textContent ?? null), await q.locator('.dg-refuse-tip').count()], ['=SUM(1', 1], 'an unfinished formula keeps its sheet, and says why')
    await q.keyboard.press('Escape'); await q.locator('.dx-tab', { hasText: 'Other' }).click(); await cell(q, 'B2').click(); await q.keyboard.type('7', PACE); await q.keyboard.press('Enter'); eq((await held(q, 'B2', 'h'))?.v, 7, '…until it is let go')
    await q.close()
  })
  await part('TRUE and FALSE', async () => {
    const p = await open(write([grid({ C1: { v: true, check: true }, C2: { v: false, check: true }, D1: { v: false } })]))
    const type = async (k, x) => { await cell(p, k).click(); await p.keyboard.type(x, PACE); await p.keyboard.press('Enter') }
    await type('A1', '=1="1"'); await type('A2', '=1=1'); await type('A3', 'false'); await type('A4', '=A1&""')
    eq([await cell(p, 'A1').innerText(), await cell(p, 'A2').innerText(), await cell(p, 'A3').innerText(), await cell(p, 'A4').innerText(), await cell(p, 'D1').innerText()], ['FALSE', 'TRUE', 'FALSE', 'FALSE', 'FALSE'], 'are shown as words')
    eq([await cell(p, 'C1').locator('.dg-check').count(), await cell(p, 'C2').locator('.dg-check').count(), await p.locator('.dg-check').count()], [1, 1, 2], 'and a checkbox is still a checkbox')
    await p.close()
    const q = await open(write([table({ columns: [{ id: 'k', name: 'Done', type: 'bool' }, { id: 'p', name: 'Price', type: 'number' }], data: { k: { enc: 'raw', v: Array(60).fill(true) }, p: { enc: 'raw', v: Array(60).fill(1) } } })])); eq(await at(q, 0, 'k').locator('.dg-check').count(), 1, 'as a Yes/No column is'); await q.close()
  })

  await part('a number or a day that does not fit makes its column wider', async () => {
    const dt = '2026-03-04 22:30', long = '123456789012'
    const p = await open(write([grid({ F1: { v: 1, format: '#,##0.00' }, F2: { f: '=F1*1000000000', format: '#,##0' }, H1: { v: '2026-03-04', format: 'yyyy-mm-dd' } }, { cols: { D: 100, F: 100 } }), { id: 'g2', name: 'Sheet2', kind: 'canvas', cells: {} }]))
    const w = (k, g = 'g') => p.evaluate(([k, g]) => window.bento.doc.sheets.find((x) => x.id === g).cols?.[k] ?? null, [k, g]), text = (k) => cell(p, k).innerText()
    const type = async (k, t) => { await cell(p, k).click(); await p.keyboard.type(t, PACE); await p.keyboard.press('Enter'); await p.waitForTimeout(80) }
    const whole = (k) => cell(p, k).evaluate((el) => { const v = el.querySelector('.dg-v') ?? el; return !el.title && el.scrollWidth <= el.clientWidth && v.textContent.length > 0 })
    await type('B2', dt); const b = await w('B'); eq([await text('B2'), await whole('B2'), b > 100 && b < 150], [dt, true, true], `a day with a time that was typed (${b} px)`)
    await p.keyboard.press('Control+z'); eq([await held(p, 'B2'), await w('B')], [null, null], 'one undo takes back both'); await p.keyboard.press('Control+y'); eq([await text('B2'), await w('B')], [dt, b], 'and redo brings both')
    await type('B3', '5'); eq(await w('B'), b, 'never narrower'); await type('B4', long + '345'); eq([await text('B4'), (await w('B')) > b || await whole('B4')], [long + '345', true], 'a longer one after it: wider again')
    await type('D2', dt); eq([await text('D2'), await w('D'), await cell(p, 'D2').getAttribute('title')], ['####', 100, dt], 'not where somebody has set the width')
    await type('F1', '1234567'); eq([await text('F1'), await text('F2'), await w('F')], ['1,234,567.00', '####', 100], 'nor for a result that has grown')
    await type('G1', '=F1*1000000000'); eq([await w('G'), await text('G1')], [null, '1.23457E+15'], 'what General can round needs no more room'); await type('G2', '=TEXT(1,"0")&""'); await type('E1', `=DATE(2026,3,4)+0.9375`); eq((await text('E1')).startsWith('#'), false, 'the result of a formula that was typed shows')
    await cell(p, 'H1').click(); await p.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { H1: { v: '2026-03-04', format: 'dddd d mmmm yyyy' } } })); await p.waitForTimeout(80); eq([await text('H1'), await whole('H1')], ['Wednesday 4 March 2026', true], 'a longer format')
    await cell(p, 'I1').click(); await type('I1', 'A long text that is cut off here, as before'); eq(await w('I'), null, 'text does not')
    await p.locator('.dx-tab', { hasText: 'Sheet2' }).click(); await cell(p, 'A1').click(); await paste(p, `x\t${dt}\t7\ny\t2026-03-05 09:15\t8`); await p.waitForTimeout(100); eq([await text('B1'), await whole('B1'), await w('A', 'g2'), await w('C', 'g2')], [dt, true, null, null], 'pasted: only the column that needs it')
    await p.keyboard.press('Control+z'); eq([await held(p, 'B1', 'g2'), await w('B', 'g2')], [null, null], 'one undo for the paste and the width')
    await cell(p, 'A1').click(); const ms = await p.evaluate((dt) => { const d = new DataTransfer(); d.setData('text/plain', Array.from({ length: 10000 }, (_, i) => `${i}\t${dt}`).join('\n')); const t = performance.now(); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: d })); return Math.round(performance.now() - t) }, dt); eq([await whole('B1'), ms < 5000], [true, true], `10,000 rows pasted (${ms} ms)`)
    // a protected sheet: no question, no width
    await p.evaluate(() => window.bento.commit({ op: 'setSheetProps', sheet: 'g2', props: { protect: { mode: 'warn' } } })); await p.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'g2', cells: { F5: { v: 1, unlocked: true } } })); eq(await w('F', 'g2'), null, 'a protected sheet keeps its widths'); await p.close()
    const cols = [{ id: 'k', name: 'Kind', type: 'text' }, { id: 'p', name: 'When', type: 'date', format: 'yyyy-mm-dd hh:mm' }, { id: 'n', name: 'Price', type: 'number', format: '#,##0.00', w: 80 }], data = { k: { enc: 'raw', v: ['a', 'b', 'c'] }, p: { enc: 'raw', v: [null, null, null] }, n: { enc: 'raw', v: [1, 2, 3] } }
    const q = await open(write([table({ rids: [[1, 3]], columns: cols.map((c) => (c.id === 'p' ? { ...c, type: 'number', format: '#,##0.00' } : c)), data })])), dw = (id) => q.evaluate((id) => window.bento.doc.sheets[0].columns.find((c) => c.id === id).w ?? null, id)
    await at(q, 0, 'p').click(); await q.keyboard.type('1234567890123', PACE); await q.keyboard.press('Enter'); await q.waitForTimeout(80); const d = await dw('p'); eq([await at(q, 0, 'p').innerText(), d > 130], ['1,234,567,890,123.00', true], `a dataset (${d} px)`)
    await q.keyboard.press('Control+z'); eq([await dw('p'), await stored(q, 'p', 0)], [null, null], 'one undo there too')
    await at(q, 0, 'n').click(); await q.keyboard.type('123456789', PACE); await q.keyboard.press('Enter'); eq([await at(q, 0, 'n').innerText(), await dw('n')], ['####', 80], 'not where its width is set'); await q.close()
    const r = await open(write([grid(), table({ rids: [[1, 3]], placed: { on: 'g', r: 1, c: 1 }, columns: cols, data })])), gw = (k) => r.evaluate((k) => window.bento.doc.sheets.find((x) => x.id === 'g').cols?.[k] ?? null, k)
    await cell(r, 'C3').click(); await r.keyboard.type(dt, PACE); await r.keyboard.press('Enter'); await r.waitForTimeout(80); eq([await cell(r, 'C3').innerText(), (await gw('C')) > 100], [dt, true], `a table placed on a sheet (${await gw('C')} px)`)
    await r.keyboard.press('Control+z'); eq([await cell(r, 'C3').innerText(), await gw('C')], ['', null], 'and one undo'); await cell(r, 'C6').click(); await r.keyboard.type(dt, PACE); await r.keyboard.press('Enter'); await r.waitForTimeout(100); eq((await cell(r, 'C6').innerText()).startsWith('#'), false, 'a new row of it'); await r.close()
  })

  await part('no column moves under a press', async () => {
    const dt = '2026-03-04 22:30', cv = { B9: { v: 'b' }, C5: { v: 'cc' }, D5: { v: 'dd' }, E5: { v: 'ee' }, F5: { v: 'x' } }
    const left = async (l) => { const r = await l.boundingBox(); return [r.x + 8, r.y + r.height / 2] }
    const w = (p, k) => p.evaluate((k) => window.bento.doc.sheets.find((x) => x.id === 'g').cols?.[k] ?? null, k)
    const fresh = async () => { const p = await open(write([grid(cv)])); await cell(p, 'B2').click(); await p.keyboard.type(dt, PACE); return p }
    let p = await fresh(), [x, y] = await left(cell(p, 'D5'))
    await p.mouse.move(x, y); await p.mouse.down(); await p.waitForTimeout(700); eq([await held(p, 'B2').then((c) => c?.v), await w(p, 'B')], [dt, null], 'entered by the press, and no wider while the button is down')
    await p.mouse.move(x - 1, y); await p.mouse.up(); await p.keyboard.press('Delete'); eq([await held(p, 'C5').then((c) => c?.v), await held(p, 'D5')], ['cc', null], 'a press that moves by a pixel is of one cell'); await p.close()
    p = await fresh(); [x, y] = await left(cell(p, 'D5')); await p.mouse.click(x, y); await p.waitForTimeout(700); eq([await cell(p, 'B2').innerText(), (await w(p, 'B')) > 100], [dt, true], 'after it the column has its room')
    await p.keyboard.press('Control+z'); eq([await held(p, 'B2'), await w(p, 'B')], [null, null], 'and one undo takes back both'); await p.close()
    p = await fresh(); [x, y] = await left(cell(p, 'D5')); await p.mouse.click(x, y, { button: 'right' }); await p.waitForTimeout(700); eq(await p.locator('.dx-ref-input, .dx-nb-in, .dx-ref').first().evaluate((e) => e.value ?? e.textContent), 'D5', 'a right-click is on the cell that was pressed'); await p.close()
    p = await fresh(); [x, y] = await left(cell(p, 'F5')); await p.mouse.dblclick(x, y, { delay: 40 }); await p.keyboard.type('yz', PACE); await p.waitForTimeout(700); await p.keyboard.press('Enter'); eq([await held(p, 'F5').then((c) => c?.v), await held(p, 'E5').then((c) => c?.v), (await w(p, 'B')) > 100], ['xyz', 'ee', true], 'a double-click opens the cell that was pressed'); await p.close()
    p = await fresh(); [x, y] = await left(cell(p, 'D5')); await p.mouse.click(x, y); await p.keyboard.press('Control+z'); await p.waitForTimeout(700); eq([await held(p, 'B2'), await w(p, 'B')], [null, null], 'undone at once: no width comes after it'); await p.close()
    const cols = ['k', 'p', 'n', 'q'].map((id) => ({ id, name: id, type: id === 'p' ? 'number' : 'text', ...(id === 'p' ? { format: '#,##0.00' } : {}) })), data = Object.fromEntries(cols.map((c) => [c.id, { enc: 'raw', v: c.id === 'p' ? [1, 2, 3] : [c.id + 1, c.id + 2, c.id + 3] }]))
    p = await open(write([table({ rids: [[1, 3]], columns: cols, data })])); await at(p, 0, 'p').click(); await p.keyboard.type('1234567890123', PACE); [x, y] = await left(at(p, 1, 'q')); await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 1, y); await p.mouse.up(); await p.keyboard.press('Delete')
    eq([await stored(p, 'n', 1), await stored(p, 'q', 1), await stored(p, 'p', 0)], ['n2', null, 1234567890123], 'a dataset'); await p.close()
    p = await open(write([grid(), table({ rids: [[1, 3]], placed: { on: 'g', r: 1, c: 1 }, columns: cols, data })])); await cell(p, 'C3').click(); await p.keyboard.type('1234567890123', PACE); [x, y] = await left(cell(p, 'E4')); await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 1, y); await p.mouse.up(); await p.keyboard.press('Delete')
    eq([await stored(p, 'n', 1), await stored(p, 'q', 1), await stored(p, 'p', 0)], ['n2', null, 1234567890123], 'a table placed on a sheet'); await p.close()
    // undo leaves the width to what else needs it
    p = await fresh(); await p.keyboard.press('Enter'); await p.keyboard.type('2026-03-05 10:10', PACE); await p.keyboard.press('Enter'); const b = await w(p, 'B'); await p.keyboard.press('Control+z'); eq(await w(p, 'B'), b, 'one of two days undone: the other keeps its room'); await p.keyboard.press('Control+z'); eq(await w(p, 'B'), null, 'the last one: the width goes too')
    await p.keyboard.press('Control+y'); eq([await cell(p, 'B2').innerText(), await w(p, 'B')], [dt, b], 'redo'); await p.close()
  })

  await part('what is typed in the formula bar is entered, whatever it is left for', async () => {
    const start = async (x = {}) => { const p = await open(write([grid({ B2: { v: 'old' }, D5: { v: 7 } }, x), { id: 'g2', name: 'Sheet2', kind: 'canvas', cells: { A1: { v: 5 } } }])); await cell(p, 'B2').click(); await p.locator('.dx-fx-input').click(); await p.keyboard.press('Control+a'); return p }
    const bar = (p) => p.locator('.dx-fx-input'), b2 = async (p) => { const c = await held(p, 'B2'); return c?.f ?? c?.v ?? null }
    const ways = { 'another cell': (p) => cell(p, 'D5').click(), 'another tab': (p) => p.locator('.dx-tab', { hasText: 'Sheet2' }).click(), 'a menu': (p) => p.locator('[data-act="about"]').click(), 'the title': (p) => p.locator('.dx-title').first().click(), 'the Tab key': (p) => p.keyboard.press('Tab'), 'a column heading': (p) => p.locator('.dg-ch[data-ci="3"]').click(), 'the Save button': (p) => p.locator('[data-act="save"]').click(), 'Ctrl+S': (p) => p.keyboard.press('Control+s'), 'a right-click': (p) => cell(p, 'D5').click({ button: 'right' }), 'closing the window': (p) => p.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); window.asked = e.defaultPrevented }) }
    for (const [name, go] of Object.entries(ways)) { const p = await start(); await p.keyboard.type('typed', PACE); try { await go(p) } catch (e) { eq(String(e.message).split('\n')[0], '', name) } await p.waitForTimeout(60); eq([await b2(p), await held(p, 'D5').then((c) => c.v)], ['typed', 7], name); if (name === 'closing the window') eq(await p.evaluate(() => window.asked), true, 'and the browser asks before it closes'); if (name === 'another cell') eq(await bar(p).inputValue(), '7', 'and the bar shows the new cell'); await p.close() }
    let p = await start(); await p.keyboard.type('typed', PACE); await p.keyboard.press('Escape'); await cell(p, 'D5').click(); eq(await b2(p), 'old', 'Escape throws it away'); await p.close()
    p = await start(); await p.keyboard.type('=D5*', PACE); await cell(p, 'D5').click(); eq([await bar(p).inputValue(), await b2(p)], ['=D5*D5', 'old'], 'in a formula a click puts in the cell'); await p.keyboard.type('+', PACE); await p.locator('.dx-tab', { hasText: 'Sheet2' }).click(); eq(await bar(p).inputValue(), '=D5*D5+Sheet2!A1', '…and a tab'); await p.keyboard.press('Enter'); eq([await b2(p), await cell(p, 'B2').innerText()], ['=D5*D5+Sheet2!A1', '54'], 'Enter'); await p.close()
    p = await start(); await p.keyboard.type('=SUM(D5', PACE); await p.locator('.dx-title').first().click(); await p.waitForTimeout(150); eq([await bar(p).inputValue(), await p.evaluate(() => document.activeElement.classList.contains('dx-fx-input'))], ['=SUM(D5', true], 'one that is not finished stays open'); eq((await b2(p)) === 'old' || (await b2(p)).startsWith('=SUM(D5'), true, 'and is not lost'); await p.close()
    p = await open(write([table({ rids: [[1, 3]], columns: [{ id: 'k', name: 'Kind', type: 'text' }, { id: 'p', name: 'Price', type: 'number' }], data: { k: { enc: 'raw', v: ['a', 'b', 'c'] }, p: { enc: 'raw', v: [1, 2, 3] } } })])); await at(p, 1, 'k').click(); await bar(p).click(); await p.keyboard.press('Control+a'); await p.keyboard.type('typed', PACE); await at(p, 2, 'p').click(); eq([await stored(p, 'k', 1), await stored(p, 'p', 2)], ['typed', 3], 'in a dataset')
    await at(p, 1, 'k').click(); await bar(p).click(); await p.keyboard.type(' more', PACE); await p.evaluate(() => window.bento.commit({ op: 'deleteRows', sheet: 't', rids: [1] })); await at(p, 1, 'p').click(); eq(await stored(p, 'k', 0), 'typed more', 'a row above it deleted meanwhile: still its own cell')
    await at(p, 0, 'k').click(); await bar(p).click(); await p.keyboard.type('!!', PACE); await p.evaluate(() => window.bento.commit({ op: 'deleteRows', sheet: 't', rids: [2] })); await at(p, 0, 'p').click(); await p.waitForTimeout(80); eq([await stored(p, 'k', 0), await p.getByText('typed more!!').count() > 0], ['c', true], 'its own row deleted: the text is named'); await p.close()
  })

  await part('the bar of a dataset, and two windows of one browser', async () => {
    const T = () => table({ rids: [[1, 3]], columns: [{ id: 'k', name: 'Kind', type: 'text' }, { id: 'p', name: 'Price', type: 'number' }, { id: 'z', name: 'Double', type: 'number', formula: 'Price * 2' }], data: { k: { enc: 'raw', v: ['a', 'b', 'c'] }, p: { enc: 'raw', v: [1, 2, 3] } } })
    const bar = (p) => p.locator('.dx-fx-input'), f = (p, id) => p.evaluate((id) => window.bento.doc.sheets.find((s) => s.kind === 'table').columns.find((c) => c.id === id).formula ?? null, id), column = (p, c) => p.evaluate((c) => { const s = window.bento.doc.sheets.find((x) => x.kind === 'table'); return s.data[c].v }, c)
    const type = async (p, row, col, text) => { await at(p, row, col).click(); await bar(p).click(); await p.keyboard.press('Control+a'); await p.keyboard.type(text, PACE) }
    let p = await open(write([T()]))
    for (const [col, text] of [['z', '='], ['z', '=Price *'], ['p', '=Nope+1']]) {
      const was = await f(p, col); await type(p, 1, col, text); await p.keyboard.press('Enter'); eq([await f(p, col), await bar(p).inputValue(), await p.locator('.dx-fx-tip').count()], [was, text, 1], `${text} is not the formula of a column: Enter says why`)
      await p.locator('.dx-title').first().click(); await p.waitForTimeout(90); eq([await f(p, col), await p.getByText(`Not entered: “${text}”`).count() > 0 || await p.locator('.dx-fx-tip').count() > 0], [was, true], 'a click elsewhere neither enters it nor drops it without a word')
      await p.locator('.dx-title').first().click(); await p.waitForTimeout(90); eq([await f(p, col), await p.getByText(`Not entered: “${text}”`).count() > 0, await p.evaluate(() => document.activeElement.classList.contains('dx-fx-input'))], [was, true, false], '…and nobody is held there')
    }
    eq([await column(p, 'p'), await at(p, 1, 'z').innerText()], [[1, 2, 3], '4'], 'all the numbers are there'); await type(p, 1, 'z', '=Price*3'); await at(p, 0, 'k').click(); eq([await f(p, 'z'), await at(p, 1, 'z').innerText()], ['Price*3', '6'], 'a finished one is entered'); await p.close()
    const W = () => table({ rids: [[1, 3]], columns: [{ id: 'k', name: 'Kind', type: 'text' }, { id: 'p', name: 'Price', type: 'number' }, { id: 'z', name: 'Double', type: 'number', formula: 'Price * 2' }, { id: 'n', name: 'Note', type: 'text' }], data: { k: { enc: 'raw', v: ['a', 'b', 'c'] }, p: { enc: 'raw', v: [1, 2, 3] }, n: { enc: 'raw', v: ['x', 'y', 'z'] } } }), all = async (p) => { const o = []; for (const c of ['k', 'p', 'z', 'n']) o.push(await f(p, c)); return o }
    for (const [how, go] of Object.entries({ Enter: (p) => p.keyboard.press('Enter'), 'a click on a calculated column': (p) => at(p, 0, 'z').click(), 'on numbers': (p) => at(p, 0, 'p').click(), 'on another text column': (p) => at(p, 0, 'n').click() })) { p = await open(write([W()])); await type(p, 1, 'k', '=Price*3'); await go(p); await p.waitForTimeout(80); eq([await all(p), await at(p, 1, 'k').innerText()], [['Price*3', null, 'Price * 2', null], '6'], `a formula over a column of words, ${how}: it is that column's`); await p.keyboard.press('Control+z'); eq([await all(p), await column(p, 'k')], [[null, null, 'Price * 2', null], ['a', 'b', 'c']], 'and undo'); await p.close() }
    p = await open(write([W()])); await type(p, 1, 'p', '=Price+1'); await p.keyboard.press('Enter'); eq([await f(p, 'p'), await p.getByText('cannot be calculated from itself').count() > 0], [null, true], 'a column is not calculated from itself'); await p.keyboard.press('Control+s'); await p.waitForTimeout(80); await p.keyboard.press('Control+s'); await p.waitForTimeout(80); eq([await f(p, 'p'), await p.locator('.dv-refused, .dx-fx-tip').count(), await p.getByText('Not entered: “=Price+1”').count() > 0], [null, 0, true], 'said in the strip, and no red mark stays'); await p.close()
    p = await open(write([grid({ B2: { v: 'old' }, D5: { v: 7 } }), { id: 'g2', name: 'Sheet2', kind: 'canvas', cells: {} }])); await cell(p, 'B2').click(); await bar(p).click(); await p.keyboard.press('Control+a'); await p.keyboard.type('mine', PACE); await p.evaluate(() => { const e = document.querySelector('.dg-cell[data-key="D5"]'); e.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })) }); await p.waitForTimeout(80); eq([(await held(p, 'B2'))?.v, (await held(p, 'D5'))?.v], ['mine', 7], 'the cursor is elsewhere before the bar is left: the text is still for its own cell'); await p.close()
    const ctx = await b.newContext({ viewport: { width: 1200, height: 800 }, locale: 'en-US' }); await ctx.route(/^https?:/, (r) => r.abort()); await ctx.routeWebSocket(/.*/, (ws) => ws.close())
    const url = write([T(), grid({ B2: { v: 'old' } })]), two = []
    for (let i = 0; i < 2; i++) { const q = await ctx.newPage(); q.on('pageerror', (e) => errors.push(e.message)); q.on('dialog', (d) => d.accept().catch(() => {})); await q.goto(url); await q.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-sizer .dg-cell')); two.push(q) }
    const [A, B] = two; await A.waitForTimeout(500); let n = 3
    for (const how of ['Enter in the bar', 'a click elsewhere', 'the cell']) {
      await at(A, n - 1, 'k').click(); await A.keyboard.press('ArrowDown'); if (how !== 'the cell') await bar(A).click(); await A.keyboard.type('AAA', PACE)
      await at(B, n - 1, 'k').click(); await B.keyboard.press('ArrowDown'); if (how === 'the cell') await B.keyboard.press('ArrowDown'); await B.keyboard.type('BBB', PACE); await B.keyboard.press('Enter'); await B.waitForTimeout(300)
      if (how === 'a click elsewhere') await at(A, 0, 'p').click(); else await A.keyboard.press('Enter'); await A.waitForTimeout(300); const a = await column(A, 'k'); n = a.length
      eq([a.slice(-2).sort(), JSON.stringify(a) === JSON.stringify(await column(B, 'k'))], [['AAA', 'BBB'], true], `two people on the line for a new row, ${how}: two rows, the same for both`)
    }
    await B.locator('.dx-tab', { hasText: 'Sheet1' }).click(); await A.locator('.dx-tab', { hasText: 'Sheet1' }).click(); await cell(A, 'B2').click(); await bar(A).click(); await cell(B, 'B2').click(); await B.keyboard.type('theirs', PACE); await B.keyboard.press('Enter'); await B.waitForTimeout(300); await bar(A).press('Enter'); await A.waitForTimeout(300)
    eq([(await held(A, 'B2'))?.v, (await held(B, 'B2'))?.v], ['theirs', 'theirs'], 'Enter in a bar where nothing was typed changes nothing')
    // the sheet goes while A's window is behind another one: Chrome tells the bar of no blur then
    await B.locator('.dx-tab', { hasText: 'Data' }).click(); await cell(A, 'B2').click(); await bar(A).click(); await A.keyboard.press('Control+a'); await A.keyboard.type('half', PACE)
    const mute = (p, on) => p.evaluate((on) => { const i = document.querySelector('.dx-fx-input'); window.mute ??= (e) => { if (e.target === i) e.stopImmediatePropagation() }; if (on) i.dispatchEvent(new FocusEvent('blur')); for (const k of ['blur', 'focusout']) window[on ? 'addEventListener' : 'removeEventListener'](k, window.mute, true) }, on)
    await mute(A, true); await B.evaluate(() => window.bento.commit({ op: 'setSheet', id: 'g' })); await A.waitForTimeout(400); const named = await A.getByText('“half”').count() > 0; await mute(A, false)
    await at(A, 0, 'k').click(); await bar(A).click(); await A.keyboard.press('Control+a'); await A.keyboard.type('hello', PACE); await A.keyboard.press('Enter'); eq([named, (await column(A, 'k'))[0]], [true, 'hello'], 'a sheet that a colleague deletes meanwhile: its text is named, and the next one is entered'); await ctx.close()
  })

  await part('on a phone', async () => {
    const p = await open(write([grid(), table()]), { viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
    const k = await p.evaluate(() => { const r = document.querySelector('.dg-scroll').getBoundingClientRect(); return [...document.querySelectorAll('.dg-row[data-row="3"] .dg-cell[data-key]')].find((c) => c.getBoundingClientRect().right > r.right)?.dataset.key })
    await cell(p, k).tap({ position: { x: 5, y: 5 } }); await p.keyboard.type('Quarterly', PACE); await p.setViewportSize({ width: 390, height: 480 }); await p.waitForTimeout(150); await p.keyboard.type('  total', PACE); await p.keyboard.press('Enter')
    eq((await held(p, k))?.v, 'Quarterly  total', `in ${k}, cut off, as the on-screen keyboard comes up`)
    await p.close()
  })
  eq(errors, [], 'no page errors')
} finally { await b.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
