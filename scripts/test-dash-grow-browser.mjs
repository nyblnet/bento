#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A TABLE ON A SPREADSHEET GROWS, in the built app with real keys: typing, Tab and pasting below it, the way out, undo; two
// windows at once; and cells that a table lies over. The rules are in test-dash-grow.ts.
//
//   node scripts/test-dash-grow-browser.mjs      (needs dash/dist-single)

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
const dir = mkdtempSync(join(tmpdir(), 'dash-gr-')), errors = []
let made = 0
const into = (doc) => { const f = join(dir, `${++made}.bento.html`); writeFileSync(f, shell.replace(BLOCK, (_, a, _b, c) => a + JSON.stringify(doc).replace(/</g, '\\u003c') + c)); return pathToFileURL(f).href }
/** Sales at A1:C3: a name, a number, twice the number; what it adds up to in F1 */
const table = (more = {}) => ({ id: 't', name: 'Sales', kind: 'table', placed: { on: 's', r: 0, c: 0 }, columns: [{ id: 'k', name: 'Name', type: 'text' }, { id: 'm', name: 'Sum', type: 'number' }, { id: 'd', name: 'Double', type: 'number', formula: 'Sum*2' }], rids: [[1, 2]], nextRid: 3, steps: [], data: { k: { enc: 'raw', v: ['Kim', 'Bo'] }, m: { enc: 'raw', v: [10, 20] } }, ...more })
const book = (cells = {}, more = {}, extra = {}) => ({ format: 'bento/dash', version: 1, docId: `g${++made}`, title: 'G', modified: '2026-01-01T00:00:00Z', ...extra, sheets: [{ id: 's', name: 'Sheet', kind: 'canvas', cells: { F1: { f: '=SUM(Sales[Sum])' }, ...cells } }, table(more)] })
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH })
await watchScreen(b)
try {
  const context = async () => { const ctx = await b.newContext({ viewport: { width: 1100, height: 700 }, locale: 'en-US' }); await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {}); await ctx.route(/^https?:/, (r) => r.abort()); await ctx.routeWebSocket(/.*/, (w) => w.close()); return ctx }
  const page = async (ctx, url) => { const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(String(e))); await p.goto(url); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell')); await p.waitForTimeout(400); return p }
  const open = async (doc) => page(await context(), into(doc))
  const cell = (p, k) => p.locator(`.dg-cell[data-key="${k}"]`), text = (p, k) => cell(p, k).innerText(), row = async (p, r) => (await Promise.all(['A', 'B', 'C'].map((c) => text(p, c + r)))).join('|')
  const rows = (p, id = 't') => p.evaluate((id) => window.bento.doc.sheets.find((s) => s.id === id).rids.reduce((n, [, k]) => n + k, 0), id), strip = (p) => p.locator('.dx-findings').innerText().catch(() => ''), said = (p) => p.evaluate(() => [...document.querySelectorAll('.dxs-toast')].map((e) => e.textContent).join('|')), at = (p) => p.evaluate(() => document.querySelector('.dg-cell.dg-cursor')?.dataset.key), loose = (p) => p.evaluate(() => Object.keys(window.bento.doc.sheets[0].cells).sort().join())
  {
    const p = await open(book())
    await cell(p, 'A4').click(); await p.keyboard.type('007'); await p.keyboard.press('Tab'); await p.keyboard.type('5'); await p.keyboard.press('Enter'); await p.waitForTimeout(150)
    eq([await rows(p), await row(p, 4), await text(p, 'F1'), await loose(p)], [3, '007|5|10', '35', 'F1'], 'typed below the table, Tab, and on: one new row, the calculated column fills itself, Sales[Sum] in another cell follows, 007 stays text')
    eq([/What you wrote below the table “Sales” belongs to it now. New rows: 1/.test(await strip(p)), await at(p)], [true, 'A5'], 'dash says so, and Enter goes to the next free row')
    await p.locator('.dx-findings button', { hasText: 'Keep it out of the table' }).click(); await p.waitForTimeout(100); eq([await rows(p), await text(p, 'A4'), await text(p, 'B4'), await loose(p)], [2, '007', '5', 'A4,B4,F1'], '“Keep it out of the table” after the next cell was typed: both are cells of their own'); await p.keyboard.press('ControlOrMeta+z')
    await p.keyboard.press('ControlOrMeta+z'); await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(100); eq([await rows(p), await loose(p), await text(p, 'F1')], [2, 'F1', '30'], 'one undo for the number, one for the text with its row')
    await cell(p, 'A4').click(); await p.keyboard.type('Ada'); await p.keyboard.press('Enter'); await p.locator('.dx-findings button', { hasText: 'Keep it out of the table' }).click(); await p.waitForTimeout(100); eq([await rows(p), await text(p, 'A4'), await loose(p)], [2, 'Ada', 'A4,F1'], '“Keep it out of the table”: a cell of its own, and the table is as it was')
    await cell(p, 'B4').click(); await p.keyboard.type('9'); await p.keyboard.press('Enter'); await p.waitForTimeout(100); eq([await rows(p), await loose(p)], [2, 'A4,B4,F1'], 'and no growth into a row that is not empty')
    for (let i = 0; i < 3; i++) await p.keyboard.press('ControlOrMeta+z'); await cell(p, 'C3').click(); await p.keyboard.press('Tab'); await p.waitForTimeout(100); eq([await rows(p), await at(p)], [3, 'A4'], 'Tab in the last cell: a new row, the cursor at its beginning'); await p.keyboard.press('ControlOrMeta+z')
    await cell(p, 'A4').click(); await p.evaluate(() => { const d = new DataTransfer(); d.setData('text/plain', 'x\t1\t\tout\ny\t2\t\tof it\nz\t3'); (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })) }); await p.waitForTimeout(250)
    eq([await rows(p), await row(p, 4), await row(p, 6), await loose(p)], [5, 'x|1|2', 'z|3|6', 'D4,D5,F1'], 'pasted three rows, wider than the table: three rows of it, and what is beside stays beside'); await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(100); eq([await rows(p), await loose(p)], [2, 'F1'], 'one undo')
    await cell(p, 'A3').click(); await p.keyboard.down('Shift'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowRight'); await p.keyboard.up('Shift'); await p.keyboard.press('ControlOrMeta+d'); await p.waitForTimeout(150); eq([await rows(p), await row(p, 5), await loose(p)], [4, 'Bo|20|40', 'F1'], 'filled down past the last row: two rows more'); await p.keyboard.press('ControlOrMeta+z')
    await cell(p, 'A4').click(); await p.keyboard.type('Ada'); await p.keyboard.press('Enter'); await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(100); eq([await rows(p), await strip(p)], [2, ''], 'undone: the message goes too')
    await cell(p, 'A4').click(); await p.keyboard.type('Ada'); await p.keyboard.press('Tab'); await p.keyboard.press('Tab'); await p.keyboard.type('99'); await p.keyboard.press('Enter'); await p.locator('.dx-findings button', { hasText: 'Keep it out of the table' }).click(); await p.waitForTimeout(100); eq([await text(p, 'A4'), await text(p, 'C4')], ['Ada', '99'], 'kept out with what was typed over a calculated cell'); for (let i = 0; i < 3; i++) await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(100); eq([await rows(p), await loose(p)], [2, 'F1'], 'and undone')
    await p.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 's', cells: { A4: { f: '=SEQUENCE(1,2,7)' } } })); await cell(p, 'C4').click(); await p.keyboard.type('5'); await p.keyboard.press('Enter'); await p.waitForTimeout(100); eq([await rows(p), await text(p, 'B4')], [2, '8'], 'no growth over the result of a formula'); await p.keyboard.press('ControlOrMeta+z'); await p.keyboard.press('ControlOrMeta+z')
    await cell(p, 'A4').click(); await p.keyboard.type('=1+1'); await p.keyboard.press('Enter'); await p.waitForTimeout(100); eq([await rows(p), await text(p, 'A4')], [2, '2'], 'a formula below a table is no row of it'); await p.context().close()
  }
  {
    const p = await open(book({}, { totals: { m: 'sum' } })); eq(await text(p, 'B4'), '30', 'a table with a row of totals'); await cell(p, 'A5').click(); await p.keyboard.type('note'); await p.keyboard.press('Enter'); await p.waitForTimeout(100); eq([await rows(p), await text(p, 'A5')], [2, 'note'], 'typed below the totals: a cell of its own'); await p.keyboard.press('ControlOrMeta+z')
    await cell(p, 'C3').click(); await p.keyboard.press('Tab'); await p.waitForTimeout(100); eq([await rows(p), await at(p), await text(p, 'B5')], [3, 'A4', '30'], 'Tab in the last cell above them: a new row, and the totals go down'); await p.context().close()
  }
  { // two windows
    const ctx = await context(), url = into(book({}, {}, { collab: { on: true, room: 'w-gr', key: 'G'.repeat(43) } })), a = await page(ctx, url), c = await page(ctx, url)
    // (the second is busy while the first types, and types before it hears of it)
    const put = (p, key, v, busy) => p.evaluate(([key, v, busy]) => { const t = performance.now(); while (performance.now() - t < busy); window.bento.commit({ op: 'setCanvasCells', sheet: 's', cells: { [key]: { v } } }) }, [key, v, busy])
    await a.bringToFront(); await cell(a, 'A4').click(); await a.keyboard.type('Ann'); const late = put(c, 'A5', 'note of the other', 700); await a.keyboard.press('Enter'); await a.keyboard.type('Ann 2'); await a.keyboard.press('Enter'); await late; await a.waitForTimeout(600)
    eq([await rows(a), await Promise.all([4, 5, 6].map((r) => text(a, `A${r}`))), await Promise.all([4, 5, 6].map((r) => text(c, `A${r}`))), await loose(a)], [5, ['Ann', 'Ann 2', 'note of the other'], ['Ann', 'Ann 2', 'note of the other'], 'F1'], 'a table grows over what another has just written: it is a row of the table for both')
    eq(/The table “Sales” grew over what you had written in A5. It belongs to the table now/.test(await said(c)), true, 'and its author is told')
    await c.bringToFront(); await cell(c, 'B5').click(); await a.evaluate(() => window.bento.commit({ op: 'insertRows', sheet: 't', rids: [777], at: [0] })); await c.waitForTimeout(300); eq(await at(c), 'B6', 'a row put in above by somebody else: the cursor stays on its record'); await c.keyboard.type('42'); await c.keyboard.press('Enter'); await a.waitForTimeout(300); eq([await text(a, 'A6'), await text(a, 'B6')], ['Ann 2', '42'], 'and what is typed next is in it'); await ctx.close()
  }
  { // somebody is typing in the free row below when it becomes somebody else's (found by a reader)
    const ctx = await context(), url = into(book({}, {}, { collab: { on: true, room: 'w-gs', key: 'H'.repeat(43) } })), a = await page(ctx, url), c = await page(ctx, url), names = (p) => p.evaluate(() => { const t = window.bento.doc.sheets[1]; return [t.data.k, t.data.m].map((d) => (d.enc === 'dict' ? d.idx.map((i) => d.dict[i] ?? null) : d.v)) })
    await a.bringToFront(); await cell(a, 'A4').click(); await a.keyboard.type('Ann'); await c.bringToFront(); await cell(c, 'A4').click(); await c.keyboard.type('Bob'); await c.keyboard.press('Enter'); await c.waitForTimeout(300); await a.bringToFront(); await a.keyboard.press('Tab'); await a.keyboard.type('7'); await a.keyboard.press('Enter'); await a.waitForTimeout(300)
    eq([await names(a), await names(c)], Array(2).fill([['Kim', 'Bo', 'Bob', 'Ann'], [10, 20, null, 7]]), 'an open cell below a table that becomes another’s row: what was typed, and what follows, is a row of its own')
    await cell(a, 'A6').click(); await c.evaluate(() => window.bento.commit({ op: 'insertRows', sheet: 't', rids: [901], at: [4], values: { k: ['Cy'] } })); await a.waitForTimeout(300); await a.keyboard.type('Dee'); await a.keyboard.press('Enter'); await a.waitForTimeout(300); eq((await names(c))[0], ['Kim', 'Bo', 'Bob', 'Ann', 'Cy', 'Dee'], 'and the same when the cell was only selected')
    await cell(a, 'A8').click(); await a.keyboard.type('Eve'); await a.keyboard.press('Enter'); await a.waitForTimeout(200); await c.evaluate(() => { const t = window.bento.doc.sheets[1], [s, n] = t.rids.at(-1); window.bento.commit({ op: 'setCells', sheet: 't', col: 'm', rids: [s + n - 1], v: [42] }) }); await a.waitForTimeout(300); await a.locator('.dx-findings button', { hasText: 'Keep it out of the table' }).click(); await a.waitForTimeout(300)
    eq([(await names(c))[0].length, await loose(a), await text(c, 'A8'), await text(c, 'B8')], [6, 'A8,B8,F1', 'Eve', '42'], '“Keep it out of the table” after a colleague has typed in the row: all of it is beside the table, once'); await ctx.close()
  }
  { // what is being typed when the table comes: a formula, a word below a yes/no column, a note beside a table that gets wider
    const two = async (n, more = {}) => { const ctx = await context(), url = into(book({}, more, { collab: { on: true, room: `w-x${n}`, key: 'K'.repeat(43) } })); return [ctx, await page(ctx, url), await page(ctx, url)] }, put = (p, at, k) => p.evaluate(([at, k]) => window.bento.commit({ op: 'insertRows', sheet: 't', rids: k.map((_, i) => 700 + at + i), at: k.map((_, i) => at + i), values: { k } }), [at, k])
    const all = (p) => p.evaluate(() => [window.bento.doc.sheets[1], window.bento.doc.sheets[0].cells]).then(([t, c]) => { const col = (d) => (d.enc === 'dict' ? d.idx.map((i) => d.dict[i] ?? null) : d.v), out = {}; for (const [k, x] of Object.entries(c)) if (k !== 'F1') out[k] = x.f ?? x.v; return [Object.keys(t.data).map((k) => col(t.data[k])), out] })
    { const [ctx, a, c] = await two(1); await a.bringToFront(); await cell(a, 'A4').click(); await a.keyboard.type('=1+1'); await put(c, 2, ['Bob']); await a.waitForTimeout(300); await a.keyboard.press('Enter'); await a.waitForTimeout(300); eq(await all(c), [[['Kim', 'Bo', 'Bob'], [10, 20, null]], { A5: '=1+1' }], 'a formula being typed in the free row that a colleague takes: a cell below'); await ctx.close() }
    { const [ctx, a, c] = await two(2); await a.bringToFront(); await cell(a, 'A5').click(); await a.keyboard.type('mine'); await a.keyboard.press('Enter'); await cell(a, 'A5').click(); await a.keyboard.type('=2+2'); await put(c, 2, ['Bob', 'Cy']); await a.waitForTimeout(400); await a.keyboard.press('Enter'); await a.waitForTimeout(300); eq(await all(c), [[['Kim', 'Bo', 'Bob', 'Cy', 'mine'], [10, 20, null, null, null]], { A7: '=2+2' }], 'a formula being typed over a text that becomes a row: the text is the row, the formula a cell below'); await ctx.close() }
    { const [ctx, a, c] = await two(3, { columns: [{ id: 'k', name: 'Name', type: 'text' }, { id: 'm', name: 'Paid', type: 'bool' }], data: { k: { enc: 'raw', v: ['Kim', 'Bo'] }, m: { enc: 'raw', v: [true, false] } } }); await a.bringToFront(); await cell(a, 'B5').click(); await a.keyboard.type('yes'); await a.keyboard.press('Enter'); await cell(a, 'B5').click(); await a.keyboard.type('call Monday'); await put(c, 2, ['Bob', 'Cy']); await a.waitForTimeout(400); await a.keyboard.press('Enter'); await a.waitForTimeout(300); eq(JSON.stringify(await all(c)).includes('call Monday'), true, 'a word typed over a yes that becomes a row: still there'); await ctx.close() }
    { const [ctx, a, c] = await two(4), wide = (p) => p.evaluate(() => window.bento.commit({ op: 'addColumn', sheet: 't', column: { id: 'z', name: 'Note', type: 'text' } })); await a.bringToFront(); await cell(a, 'D2').click(); await a.keyboard.type('late'); await wide(c); await a.waitForTimeout(300); await a.keyboard.type(' payer'); await a.keyboard.press('Enter'); await a.waitForTimeout(300); eq([await rows(c), await text(c, 'D2')], [2, 'late payer'], 'a note being typed beside a record when the table gets wider: it is in that record')
      await cell(a, 'E3').click(); await c.evaluate(() => window.bento.commit({ op: 'addColumn', sheet: 't', column: { id: 'y', name: 'More', type: 'text' } })); await a.waitForTimeout(300); eq(await at(a), 'E3', 'and the cursor does not jump'); await ctx.close() }
  }
  { // a file in which cells lie under a table
    const p = await open(book({ A2: { v: 'hidden one' }, B3: { v: 5 } })); eq(/Cells that do not show, because the table “Sales” lies over them: A2, B3/.test(await strip(p)), true, 'cells under a table: said on opening')
    await cell(p, 'A4').click(); await p.keyboard.type('Zed'); await p.keyboard.press('Enter'); await p.waitForTimeout(150); const grown = await strip(p); await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(150); eq([/belongs to it now/.test(grown), /Cells that do not show/.test(await strip(p))], [true, true], 'another message in between: afterwards it is there again')
    await p.locator('.dx-findings button', { hasText: 'Put them below the table' }).click(); await p.waitForTimeout(150); eq([await text(p, 'A5'), await text(p, 'B6'), await loose(p), await strip(p)], ['hidden one', '5', 'A5,B6,F1', ''], '“Put them below the table”: there they are, as they lay to each other'); await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(150)
    await p.locator('.dx-findings button', { hasText: 'Leave them there' }).click(); await p.waitForTimeout(150); const saved = await p.evaluate(() => window.bento.serialize()); eq([await strip(p), JSON.parse(BLOCK.exec(saved)[2]).sheets[1].placed], ['', { on: 's', r: 0, c: 0, under: 2 }], '“Leave them there”: not said again, in this file either'); await p.context().close()
  }
  { // two tables that reach each other
    const d = book(); d.sheets.push({ ...table(), id: 'u', name: 'Below', placed: { on: 's', r: 3, c: 0 } }); const p = await open(d); await cell(p, 'C3').click(); await p.keyboard.press('Tab'); await p.waitForTimeout(100); eq([await rows(p), await at(p)], [2, 'D3'], 'another table right below: Tab goes on, and nothing grows over it')
    await p.evaluate(() => window.bento.commit({ op: 'insertRows', sheet: 't', rids: [9], at: [2] })); await p.waitForTimeout(200); eq(/Another table has grown into “Below”, so “Below” has a tab of its own now/.test(await said(p)), true, 'grown into it all the same, by a script or a colleague: that is said'); await p.context().close()
  }
  eq(errors, [], 'no errors on the page')
} catch (e) { failures++; checks++; console.log('  FAIL ', String(e).slice(0, 900)) }
await b.close()
rmSync(dir, { recursive: true, force: true })
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
