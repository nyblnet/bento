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

  { // by hand: keys, the buttons in the headers, the menu, sorting, and what copy, delete and paste touch
    const p = await open(into(shell, start)), cells = () => p.evaluate(() => window.bento.doc.sheets[0].cells), col = async (k) => { const c = await cells(); return [2, 3, 4, 5, 6, 7].map((r) => c[`${k}${r}`]?.v ?? null) }, cell = (k) => p.locator(`.dg-cell[data-key="${k}"]`), menu = p.locator('.dfx'), status = () => p.evaluate(() => document.querySelector('.dg-a11y, .dg-desc')?.textContent ?? '')
    await cell('B3').click(); await p.keyboard.press('ControlOrMeta+Shift+L'); await p.waitForTimeout(150)
    eq(await p.evaluate(() => [window.bento.doc.sheets[0].filter, [...document.querySelectorAll('.dg-fbtn')].map((b) => b.getAttribute('aria-label'))]), [{ ref: 'A1:B7', n: 1 }, ['Filter “Name”', 'Filter “Sum”']], '⌘⇧L filters the list around the cursor: a button in each header')
    await p.locator('.dg-fbtn[data-fcol="0"]').click(); eq([await menu.getAttribute('role'), await menu.getAttribute('aria-label'), await menu.locator('.dfx-list label').allInnerTexts()], ['dialog', 'Filter “Name”', ['Al', 'Bo', 'Kim']], 'its button opens the menu, with the values of the column')
    await menu.locator('.dfx-all input').click(); await menu.locator('.dfx-list label', { hasText: 'Kim' }).click(); eq(await rows(p), [1, 2, 3, 4, 5, 6, 7, 8, 9], 'nothing happens for the others while boxes are ticked'); await menu.locator('[data-a="apply"]').click(); await p.waitForTimeout(200)
    eq([await rows(p), await text(p, 'D1'), await p.evaluate(() => [document.querySelectorAll('.dfx').length, document.querySelector('.dg-fbtn.on')?.dataset.fcol, document.querySelectorAll('.dg-gutter-f').length])], [[1, 2, 4, 7, 8, 9], '100', [0, '0', 3]], '“Apply filter”: the other rows are gone, the button and the row numbers show it')
    eq(await p.evaluate(() => document.body.innerText.includes('3 of 6 rows')), true, 'and the status bar says 3 of 6 rows'); if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT })
    await cell('B1').click(); await p.keyboard.press('Alt+ArrowDown'); await p.waitForTimeout(100); eq(await menu.getAttribute('aria-label'), 'Filter “Sum”', 'Alt+↓ on a header opens its menu'); await menu.locator('.dfx-op').selectOption('>'); await menu.locator('.dfx-a').fill('20'); await p.keyboard.press('Enter'); await p.waitForTimeout(150)
    eq([await rows(p), await p.evaluate(() => document.activeElement?.closest('.dx-grid') !== null)], [[1, 4, 7, 8, 9], true], 'a condition typed and Enter: both hold, and the keyboard is back in the grid'); await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(150); eq(await rows(p), [1, 2, 4, 7, 8, 9], 'one undo')
    await cell('B2').click(); await cell('B7').click({ modifiers: ['Shift'] }); await p.waitForTimeout(100); eq(await p.evaluate(() => /Sum 100\b.*Count 3\b/.test(document.body.innerText)), true, 'selected across hidden rows: the sum in the status bar is of what shows')
    const clip = await p.evaluate(() => { let got = ''; const real = navigator.clipboard.writeText; navigator.clipboard.writeText = async (t) => { got = t }; window.__got = () => { navigator.clipboard.writeText = real; return got }; return 1 }); void clip; await p.keyboard.press('ControlOrMeta+c'); eq(await p.evaluate(() => window.__got()), '10\n30\n60', 'copied: only what shows')
    await p.keyboard.press('ControlOrMeta+b'); await p.waitForTimeout(100); eq(await p.evaluate(() => [2, 3, 4, 5, 6, 7].filter((r) => window.bento.doc.sheets[0].cells[`B${r}`].bold)), [2, 4, 7], 'bold: only what shows'); await p.keyboard.press('Delete'); await p.waitForTimeout(100); eq(await col('B'), [null, 20, null, 40, 50, null], 'Delete: only what shows'); await p.keyboard.press('ControlOrMeta+z'); await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(100)
    await p.keyboard.press('ControlOrMeta+d'); await p.waitForTimeout(100); eq(await col('B'), [10, 20, 10, 40, 50, 10], 'filled down: only what shows'); await p.keyboard.press('ControlOrMeta+z')
    await p.locator('.dg-fbtn[data-fcol="1"]').click(); await menu.locator('[data-a="desc"]').click(); await p.waitForTimeout(150); eq([await col('B'), /Hidden rows stayed where they are/.test(await said(p))], [[60, 20, 30, 40, 50, 10], true], 'sorted: only what shows, and that is said'); await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(100)
    await p.locator('.dg-gutter[data-rowhead="1"]').click(); await p.locator('.dg-gutter[data-rowhead="6"]').click({ modifiers: ['Shift'] }); await p.locator('.dg-gutter[data-rowhead="3"]').click({ button: 'right' }); await p.waitForTimeout(100); const del = p.locator('.dx-pop [data-a="row-del"]'); eq(await del.innerText(), 'Delete 3 rows', 'rows 2 to 7 selected: the menu speaks of the three that show'); await del.click(); await p.waitForTimeout(200); eq(await col('A'), ['Bo', 'Al', 'Bo', null, null, null], '…and only they are deleted'); await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(150)
    await cell('A2').click(); await p.evaluate(() => { const d = new DataTransfer(); d.setData('text/plain', 'x\ny\nz'); (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })) }); await p.waitForTimeout(200); eq([await col('A'), /1 cell\(s\) that do not show/.test(await p.evaluate(() => document.body.innerText))], [['x', 'y', 'z', 'Al', 'Bo', 'Kim'], true], 'pasted over a gap: into the rows as they lie, and dash says how many do not show'); await p.keyboard.press('ControlOrMeta+z')
    await p.locator('.dg-fbtn[data-fcol="0"]').click(); await menu.locator('[data-a="off"]').click(); await p.waitForTimeout(150); eq([await rows(p), await p.locator('.dg-fbtn').count()], [[1, 2, 3, 4, 5, 6, 7, 8, 9], 0], 'turned off: every row, no buttons'); await p.context().close()
  }
  { // who may only read
    const x = { ...docIn(saved), readonly: true }, p = await open(into(shell, x)), menu = p.locator('.dfx'); eq([await rows(p), await text(p, 'D1')], [[1, 2, 4, 7, 8, 9], '100'], 'a reading copy: the author’s filter')
    const was = await p.evaluate(() => JSON.stringify(window.bento.doc)); await p.locator('.dg-fbtn[data-fcol="0"]').click(); eq(await menu.locator('[data-a="asc"]').count(), 0, 'no sorting in its menu'); await menu.locator('.dfx-op').selectOption('='); await menu.locator('.dfx-a').fill('Bo'); await p.keyboard.press('Enter'); await p.waitForTimeout(200)
    eq([await rows(p), await text(p, 'D1'), /Filtered only for you/.test(await said(p)), await p.evaluate(() => /2 of 6 rows\s+·\s+Filtered only for you/.test(document.body.innerText)), await p.evaluate((w) => JSON.stringify(window.bento.doc) === w, was)], [[1, 3, 6, 8, 9], '70', true, true, true], 'the reader filters on the screen: other rows, their total, it is said, and the document is as it was')
    eq((await docIn(await p.evaluate(() => window.bento.serialize()))).sheets[0].filter, docIn(saved).sheets[0].filter, 'and so is what is saved'); await p.keyboard.press('ControlOrMeta+Shift+L'); await p.waitForTimeout(200); eq([await rows(p), await text(p, 'D1')], [[1, 2, 4, 7, 8, 9], '100'], '⌘⇧L: the author’s view again'); await p.context().close()
  }
  { // protected: only where its owner allows it
    const on2 = async (protect) => { const p = await open(into(shell, { ...docIn(saved), sheets: [{ ...docIn(saved).sheets[0], protect }] })); await p.locator('.dg-fbtn[data-fcol="0"]').click(); await p.locator('.dfx [data-a="clearcol"]').click(); await p.waitForTimeout(150); const r = (await rows(p)).length; await p.context().close(); return r }
    eq([await on2({ mode: 'block' }), await on2({ mode: 'block', filter: true })], [6, 9], 'a protected sheet is not filtered, unless “People may filter” is ticked')
    const d = docIn(saved); d.sheets[0].protect = { mode: 'block' }; d.modified = '2026-06-06T00:00:00Z'; const p = await open(into(shell, d)); eq([(await rows(p)).length, /does not know filters/.test(await said(p)), await p.locator('.dxp-refuse, .dx-dialog').count()], [9, true, 0], '…and one that an older dash has changed shows every row all the same'); await p.context().close()
  }
  { // two windows: what the other one is told
    const f = into(shell, { ...start, collab: { on: true, room: 'w-sf', key: 'A'.repeat(43) } }), a = await open(f), c = await a.context().newPage(); await c.goto(f); await c.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell')); await c.waitForTimeout(500)
    await c.bringToFront(); await c.locator('.dg-cell[data-key="B3"]').click(); await c.keyboard.type('21'); await c.keyboard.press('Enter'); await c.waitForTimeout(300); await a.bringToFront(); await a.evaluate((x) => window.bento.commit(x), on); await c.waitForTimeout(500)
    eq([await rows(c), await said(c)], [[1, 2, 4, 7, 8, 9], 'Somebody else changed the filter: 3 of 6 rows show. What you wrote in row 3 is still there, in a row that the filter hides.'], 'somebody filters: the other one is told, and where the text is that they have just written'); eq(/Somebody else/.test(await said(a)), false, 'and nothing of it is said to who did it')
    await a.evaluate(() => window.bento.undo()); await c.waitForTimeout(500); eq([(await rows(c)).length, await said(c)], [9, 'Somebody else took the filter off.'], 'taken off again: that too'); await a.context().close()
  }
  { // the keyboard alone
    const p = await open(into(shell, start)), menu = p.locator('.dfx'), at = () => p.evaluate(() => { const e = document.activeElement; return e?.closest('.dfx') ? (e.dataset.a ?? e.closest('label')?.textContent.trim() ?? e.className) : null })
    await p.locator('.dg-cell[data-key="A3"]').click(); await p.keyboard.press('ControlOrMeta+Shift+L'); await p.keyboard.press('Control+Home'); await p.keyboard.press('Alt+ArrowDown'); await p.waitForTimeout(150); eq([await menu.count(), (await at()) !== null], [1, true], 'the menu opened by keys has the keyboard')
    const seen = []; for (let i = 0; i < 30 && !seen.includes('Bo'); i++) { await p.keyboard.press('Tab'); seen.push(await at()) }
    await p.keyboard.press('Space'); for (let i = 0; i < 12 && (await at()) !== 'apply'; i++) await p.keyboard.press('Tab'); await p.keyboard.press('Enter'); await p.waitForTimeout(200)
    eq([seen.includes(null), await rows(p), await p.locator('.dg-fbtn[data-fcol="0"]').getAttribute('aria-label'), await p.evaluate(() => document.activeElement?.closest('.dx-grid') !== null)], [false, [1, 2, 4, 5, 7, 8, 9], 'Filter “Name”: rows are hidden', true], 'Tab, Space and Enter: a value taken out, applied, the button says that it is on, and the keyboard is back in the grid')
    await p.keyboard.press('Alt+ArrowDown'); await p.waitForTimeout(100); await p.keyboard.press('Escape'); await p.waitForTimeout(100); eq([await menu.count(), await p.evaluate(() => document.activeElement?.closest('.dx-grid') !== null)], [0, true], 'Esc closes it and goes back too'); await p.context().close()
  }
  { // a backup after a crash, a version from the history, a copy for somebody else: the filter stays, and nothing false is said
    const f = file(saved), p = await open(f), ctx = p.context(), quiet = async (q) => /filter/i.test(await said(q)) ? said(q) : true
    await p.locator('.dg-cell[data-key="B4"]').click(); await p.keyboard.type('31'); await p.keyboard.press('Enter'); await p.waitForTimeout(3300)
    const q = await ctx.newPage(); await p.close({ runBeforeUnload: false }); await q.goto(f); await q.locator('.dxr-bar .dxr-primary').click(); await q.waitForTimeout(500)
    eq([await rows(q), await q.evaluate(() => window.bento.doc.sheets[0].cells.B4.v), await text(q, 'D1'), await quiet(q)], [[1, 2, 4, 7, 8, 9], 31, '101', true], 'the backup put back')
    await q.evaluate(() => window.bento.commit({ op: 'setSheetProps', sheet: 's', props: { filter: { n: 1 } }, drop: ['filterBy:a'] })); eq((await rows(q)).length, 9, '(the filter taken off)')
    await q.locator('.dxs-caret').click(); await q.locator('.dxs-menu .dxs-item', { hasText: 'Version history…' }).click(); await q.locator('.dx-about-verline > button').first().click(); await q.waitForTimeout(500); eq([await rows(q), await quiet(q)], [[1, 2, 4, 7, 8, 9], true], 'a version from the history')
    await ctx.close()
    const r = await open(file(saved)); await r.evaluate(() => { delete window.showSaveFilePicker }); await r.locator('.dxs-caret').click(); const [dl] = await Promise.all([r.waitForEvent('download'), r.locator('.dxs-menu .dxs-item', { hasText: /Save a copy/ }).first().click()]), t = join(dir, 'copy.bento.html'); await dl.saveAs(t); await r.context().close()
    const u = await open(pathToFileURL(t).href); eq([await rows(u), await said(u)], [[1, 2, 4, 7, 8, 9], ''], '“Save a copy…”'); await u.context().close()
  }
  { // a file that an older dash has changed is opened while others are in the workbook
    const collab = { on: true, room: 'w-sg', key: 'B'.repeat(43) }, c = await open(into(shell, { ...docIn(saved), collab })), html = await c.evaluate(() => window.bento.serialize()), d = docIn(html); d.sheets[0].cells.B3 = { v: 25 }; d.modified = '2026-05-05T00:00:00Z'
    await c.context().addInitScript(() => localStorage.setItem('bento-author', 'Ann')); const a = await c.context().newPage(); await a.goto(into(shell, d)); await a.waitForTimeout(1500); const stands = (p) => p.evaluate(() => document.querySelector('.dxs-toast-stands')?.textContent)
    eq([await rows(a), await stands(a), (await rows(c)).length, await stands(c)], [[1, 2, 3, 4, 5, 6, 7, 8, 9], '“List” was changed in a version of dash that does not know filters. Every row is shown; apply the filter again.', 9, 'Ann opened a copy that was changed in a version of dash that does not know filters. Every row of “List” is shown; apply the filter again.'], 'who opens it and the other one are both told, with the name'); await c.context().close()
  }
  { // what the reading found: each edit under a filter reads and writes only what shows
    const list = (more = {}) => ({ ...start, sheets: [{ ...start.sheets[0], cells: { ...cells, ...more } }] }), fresh = async (more) => { const p = await open(into(shell, list(more))); await p.evaluate((x) => window.bento.commit(x), on); await p.waitForTimeout(150); return p }
    const cell = (p, k) => p.locator(`.dg-cell[data-key="${k}"]`), sel = async (p, x, y) => { await cell(p, x).click(); await cell(p, y).click({ modifiers: ['Shift'] }); await p.waitForTimeout(60) }, get = (p, l, k = 'v') => p.evaluate(([l, k]) => l.map((x) => window.bento.doc.sheets[0].cells[x]?.[k] ?? null), [l, k])
    const F = Object.fromEntries([2, 3, 4, 5, 6, 7].map((r) => [`C${r}`, { f: `=B${r}*2` }])); let p = await fresh(F)
    await p.context().grantPermissions(['clipboard-read', 'clipboard-write']); await sel(p, 'C2', 'C7'); await p.keyboard.press('ControlOrMeta+x'); await cell(p, 'G8').click(); await p.keyboard.press('ControlOrMeta+v'); await p.waitForTimeout(200); eq([await get(p, ['G8', 'G9', 'G10', 'G11'], 'f'), await get(p, ['C2', 'C3', 'C4'], 'f')], [['=B2*2', '=B4*2', '=B7*2', null], [null, '=B3*2', null]], 'cut formulas read the cells that they read before'); await p.context().close()
    p = await fresh(); await sel(p, 'A2', 'B7'); await p.keyboard.press('ControlOrMeta+c'); await cell(p, 'G8').click(); await p.keyboard.press('ControlOrMeta+Shift+v'); await p.locator('.dx-pop [data-a="values"]').click(); await p.waitForTimeout(150); eq(await get(p, ['G8', 'G9', 'G10', 'G11', 'H8', 'H9', 'H10']), ['Kim', 'Kim', 'Kim', null, 10, 30, 60], 'paste special: only what showed')
    await cell(p, 'B4').click(); await p.keyboard.press('ControlOrMeta+d'); await p.waitForTimeout(80); eq(await get(p, ['B3', 'B4']), [20, 10], '⌘D on one cell: from the row above that shows'); await p.keyboard.press('ControlOrMeta+z')
    await sel(p, 'B2', 'B7'); await p.keyboard.type('99'); await p.keyboard.press('ControlOrMeta+Enter'); await p.waitForTimeout(80); eq(await get(p, ['B2', 'B3', 'B4', 'B5', 'B6', 'B7']), [99, 20, 99, 40, 50, 99], '⌘Enter: only into rows that show'); await p.context().close()
    const boxes = Object.fromEntries([2, 3, 4, 5, 6, 7].map((r) => [`E${r}`, { v: false, check: true }])); p = await fresh(boxes); await sel(p, 'E2', 'E7'); await p.keyboard.press('Space'); await p.waitForTimeout(80); eq(await get(p, ['E2', 'E3', 'E4', 'E5', 'E6', 'E7']), [true, false, true, false, false, true], 'Space ticks only what shows'); await p.context().close()
    p = await fresh({ F2: { v: 1 }, F3: { v: 500 }, F4: { v: 2 } }); await sel(p, 'F2', 'F4'); const h = await p.locator('.dg-handle').first().boundingBox(), t = await cell(p, 'F9').boundingBox(); await p.mouse.move(h.x + h.width / 2, h.y + h.height / 2); await p.mouse.down(); await p.mouse.move(t.x + 20, t.y + 5, { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(150); eq(await get(p, ['F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9']), [1, 500, 2, null, null, 3, 4, 5], 'the fill handle goes on from what shows'); await p.context().close()
    const spill = { B2: { f: '=SEQUENCE(6)' } }, d = list(); for (const r of [3, 4, 5, 6, 7]) delete d.sheets[0].cells[`B${r}`]; Object.assign(d.sheets[0].cells, spill); d.sheets[0].filter = { ref: 'A1:B7', n: 1 }; p = await open(into(shell, d)); await p.locator('.dg-fbtn[data-fcol="0"]').click(); await p.locator('.dfx [data-a="asc"]').click(); await p.waitForTimeout(100); eq([await get(p, ['A2', 'A3', 'A4']), /spilled array/.test(await said(p))], [['Kim', 'Bo', 'Kim'], true], 'a list with a spilled array is not sorted, and dash says why'); await p.context().close()
    const pd = docIn(saved); pd.sheets[0].protect = { mode: 'block', filter: true }; p = await open(into(shell, pd)); await p.locator('.dg-fbtn[data-fcol="1"]').click(); await p.locator('.dfx [data-a="desc"]').click(); await p.waitForTimeout(150); eq([await get(p, ['B2']), /Sorted/.test(await said(p))], [[10], false], 'a sort that the protection refuses is not said to be done'); await p.context().close()
    p = await fresh(); await sel(p, 'A1', 'B7'); await p.keyboard.press('ControlOrMeta+l'); await p.waitForTimeout(300); if (await p.evaluate(() => window.bento.doc.sheets.length) === 1) { await p.keyboard.press('Enter'); await p.waitForTimeout(300) }; eq(await p.evaluate(() => [window.bento.doc.sheets.length, 'ref' in window.bento.doc.sheets[0].filter, document.querySelectorAll('.dg-fbtn').length]), [2, false, 0], 'made a table: the filter on its cells is gone'); await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(150); eq(await rows(p), [1, 2, 4, 7, 8, 9], '…and back with one undo'); await p.context().close()
    const old = docIn(saved); old.modified = '2026-07-07T00:00:00Z'; p = await open(into(shell, old)); const label = await p.locator('.dg-fbtn[data-fcol="0"]').getAttribute('aria-label'); await p.locator('.dg-cell[data-key="D5"]').click(); await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(150); eq([label, (await rows(p)).length], ['Filter “Name”', 9], 'after an older dash: undo right after opening does not hide them again, and the button does not say so'); await p.context().close()
    const bad = docIn(saved); bad.sheets[0]['filterBy:a'].where = { op: 'contains', v: { toString: 1 } }; p = await open(into(shell, bad)); await p.locator('.dg-fbtn[data-fcol="0"]').click(); eq(await p.locator('.dfx').count(), 1, 'nonsense in a condition does not keep the menu shut'); await p.context().close()
  }
  { // …and with somebody else there
    const f = into(shell, { ...docIn(saved), collab: { on: true, room: 'w-sh', key: 'C'.repeat(43) } }), a = await open(f), c = await a.context().newPage(); await c.goto(f); await c.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell')); await c.waitForTimeout(500); const put = (p, x) => p.evaluate((x) => window.bento.commit(x), x), write = (k, v) => ({ op: 'setCanvasCells', sheet: 's', cells: { [k]: { v } } })
    await put(a, write('H9', 'x')); await c.waitForTimeout(250); const one = await said(c); await put(a, { op: 'shiftCanvas', sheet: 's', axis: 'row', at: 0, count: 1 }); await c.waitForTimeout(250); eq([/filter/.test(one), /filter/.test(await said(c)), await rows(c)], [false, false, [1, 2, 3, 5, 8, 9]], 'typing, and a row put in above, are no change of the filter'); await put(a, { op: 'shiftCanvas', sheet: 's', axis: 'row', at: 0, count: -1 }); await c.waitForTimeout(250)
    await c.bringToFront(); await c.locator('.dg-fbtn[data-fcol="1"]').click(); await c.locator('.dfx-op').selectOption('>'); await c.locator('.dfx-a').fill('20'); await put(a, { op: 'shiftCanvas', sheet: 's', axis: 'col', at: 1, count: 1 }); await c.waitForTimeout(300); await c.locator('.dfx [data-a="apply"]').click(); await c.waitForTimeout(300); eq([await rows(c), await rows(a)], [[1, 4, 7, 8, 9], [1, 4, 7, 8, 9]], 'a column put in by somebody else while the menu is open: the condition is for the column that it was opened on')
    await c.locator('.dg-fbtn[data-fcol="2"]').click(); await put(a, { op: 'shiftCanvas', sheet: 's', axis: 'col', at: 2, count: -1 }); await c.waitForTimeout(300); await c.locator('.dfx [data-a="apply"]').click(); await c.waitForTimeout(200); eq(await said(c), 'Somebody else deleted this column.', '…and one that is gone is said to be'); await a.context().close()
  }
  { // somebody types in the list at the moment it is sorted
    const f = into(shell, { ...start, collab: { on: true, room: 'w-si', key: 'D'.repeat(43) }, sheets: [{ ...start.sheets[0], filter: { ref: 'A1:B7', n: 1 } }] }), a = await open(f), c = await a.context().newPage(); await c.goto(f); await c.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell')); await c.waitForTimeout(500)
    await a.locator('.dg-fbtn[data-fcol="1"]').click(); await a.locator('.dfx [data-a="desc"]').click(); await c.waitForTimeout(250); await c.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 's', cells: { B3: { v: 'typed' } } })); await a.waitForTimeout(300); eq(await said(a), 'Somebody else wrote in B3 while you sorted. What the sort had put there is gone: look at that row, or undo the sort.', 'typed into a list that was being sorted: who sorted is told where')
    await a.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 's', cells: { B3: { v: 5 } } })); await c.waitForTimeout(300); eq(await said(c), '“typed”, which you wrote in B3, was just replaced by somebody else.', 'and who typed, when that is replaced'); await a.context().close()
  }
  { // 10,000 different values
    const many = { A1: { v: 'Id' } }; for (let i = 0; i < 10_000; i++) many[`A${i + 2}`] = { v: `id ${(i * 7919) % 10_000}` }
    const p = await open(into(shell, { ...start, sheets: [{ ...start.sheets[0], cells: many, filter: { ref: 'A1:A10001', n: 1 } }] })); const ms = await p.evaluate(async () => { const t = performance.now(); document.querySelector('.dg-fbtn').click(); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return Math.round(performance.now() - t) }); eq([ms < 500, await p.locator('.dfx').count()], [true, 1], `the menu of 10,000 different values opens in ${ms} ms`); await p.context().close()
  }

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
