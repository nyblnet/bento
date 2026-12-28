#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// SOMEBODY ELSE'S EDIT DOES NOT TAKE THE CURSOR. Two windows of one workbook, real keys: one types letter by letter
// (in a cell, the formula bar, a dataset, a tab's name, a comment, Find, a dialog), and between the letters the other
// types, puts a row in above, renames a tab and sorts. Every letter arrives once, in order, where it was typed.
// Also an input method in the middle of a word, a drag, and what is selected and scrolled to.
//
//   node scripts/test-dash-two-typing-browser.mjs      (needs dash/dist-single)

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
const part = async (name, f) => { console.log(name); try { await f() } catch (e) { checks++; failures++; console.log(`  FAIL  ${name}: ${String(e.message).split('\n').slice(0, 3).join(' ')}`) } }
const dir = mkdtempSync(join(tmpdir(), 'dash-tt-'))
let made = 0
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH })
await watchScreen(b)
const errors = []
const many = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`A${i + 1}`, { v: `row ${i + 1}` }]))
const book = () => [
  { id: 'g', name: 'Budget', kind: 'canvas', cells: { ...many(300), B1: { v: 1 }, B2: { v: 2 }, B3: { f: '=B1+B2' } } },
  { id: 'o', name: 'Other', kind: 'canvas', cells: { A1: { v: 'x' }, B2: { f: '=Budget!B3' } } },
  { id: 't', name: 'People', kind: 'table', rids: [[1, 40]], nextRid: 41, steps: [], columns: [{ id: 'n', name: 'Name', type: 'text' }, { id: 'k', name: 'City', type: 'text' }], data: { n: { enc: 'raw', v: Array.from({ length: 40 }, (_, i) => `p${String(40 - i).padStart(2, '0')}`) }, k: { enc: 'raw', v: Array(40).fill('x') } } },
]
try {
  const pair = async (sheets = book()) => {
    const file = join(dir, `${++made}.bento.html`), ctx = await b.newContext({ viewport: { width: 1300, height: 800 }, locale: 'en-US' })
    writeFileSync(file, shell.replace(BLOCK, (_, a, _b, c) => a + JSON.stringify({ format: 'bento/dash', version: 1, docId: `tt-${made}-${process.pid}`, title: 'Two', sheets }).replace(/</g, '\\u003c') + c))
    await ctx.route(/^https?:/, (r) => r.abort()); await ctx.routeWebSocket(/.*/, (ws) => ws.close())
    const open = async () => { const p = await ctx.newPage(); p.setDefaultTimeout(6000); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept().catch(() => {})); await p.goto(pathToFileURL(file).href); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-sizer .dg-cell')); return p }
    const A = await open(), B = await open(); await A.waitForTimeout(300); return [A, B, ctx]
  }
  const cell = (p, k) => p.locator(`.dg-cell[data-key="${k}"]`), at = (p, row, col) => p.locator(`.dg-row[data-row="${row}"] .dg-cell[data-col="${col}"]`)
  const tab = (p, name) => p.locator('.dx-tab', { hasText: name }).first()
  const held = (p, k, id = 'g') => p.evaluate(([k, id]) => { const c = window.bento.doc.sheets.find((s) => s.id === id).cells[k]; return c ? c.f ?? c.v ?? null : null }, [k, id])
  const rowMenu = async (p, row, what) => { await p.locator(`[data-rowhead="${row - 1}"]`).click({ button: 'right' }); await p.locator(`.dx-pop [data-a="${what}"]`).click() }
  let turn = 0
  /** what the colleague does between two letters, each with the mouse and the keys; ends when the other window has it */
  const does = (A, B) => ({
    types: async () => { await tab(A, 'Budget').click(); const v = `other ${++turn}`; await cell(A, 'E1').click(); await A.keyboard.type(v); await A.keyboard.press('Enter'); await B.waitForFunction((v) => window.bento.doc.sheets[0].cells.E1?.v === v || window.bento.doc.sheets[0].cells.E2?.v === v || Object.values(window.bento.doc.sheets[0].cells).some((c) => c.v === v), v) },
    row: async () => { await tab(A, 'Budget').click(); const n = await B.evaluate(() => Object.keys(window.bento.doc.sheets[0].lines?.r?.ins ?? []).length); await rowMenu(A, 2, 'row-above'); await B.waitForFunction((n) => Object.keys(window.bento.doc.sheets[0].lines?.r?.ins ?? []).length > n, n) },
    renames: async () => { const v = `Side ${++turn}`; await A.locator('.dx-tab[data-sheet="o"]').dblclick(); await A.keyboard.press('ControlOrMeta+a'); await A.keyboard.type(v); await A.keyboard.press('Enter'); await B.waitForFunction((v) => window.bento.doc.sheets.some((s) => s.name === v), v) },
  })
  /** letter by letter; `between[i]` is done before letter i */
  const letters = async (B, text, between) => { for (let i = 0; i < text.length; i++) { if (between[i]) { await between[i](); await B.waitForTimeout(90) } await B.keyboard.type(text[i]); await B.waitForTimeout(25) } }

  await part('in a cell', async () => {
    const [A, B, ctx] = await pair(), d = does(A, B)
    await cell(B, 'D9').click(); await letters(B, 'Quarterly total', { 3: d.types, 6: d.row, 9: d.renames, 12: d.row }); await B.keyboard.press('Enter'); await A.waitForTimeout(300)
    eq([await held(B, 'D11'), await held(A, 'D11'), await held(B, 'D9')], ['Quarterly total', 'Quarterly total', null], 'typed into the cell it was, two rows further down by now')
    await cell(B, 'D12').click(); await letters(B, '=SUM(B1,B2)+Other!A1', { 6: d.row, 13: d.types }); await B.keyboard.press('Enter'); await A.waitForTimeout(300)
    eq(await held(A, 'D13'), '=SUM(B1,B2)+Other!A1', 'a formula typed on after a row was put in keeps every letter')
    await ctx.close()
  })
  await part('in the formula bar', async () => {
    const [A, B, ctx] = await pair(), d = does(A, B)
    await cell(B, 'D9').click(); await B.locator('.dx-fx-input').click(); await letters(B, 'Quarterly total', { 3: d.types, 6: d.row, 9: d.renames })
    eq(await B.evaluate(() => document.activeElement?.className.includes('dx-fx-input')), true, 'the cursor is still in the bar'); await B.keyboard.press('Enter'); await A.waitForTimeout(300)
    eq([await held(B, 'D10'), await held(A, 'D10'), await held(A, 'D9')], ['Quarterly total', 'Quarterly total', null], 'every letter, in the cell that moved')
    await ctx.close()
  })
  await part('in a dataset', async () => {
    const [A, B, ctx] = await pair(), d = does(A, B)
    await tab(B, 'People').click(); await at(B, 5, 'k').click()
    const above = async () => { await tab(A, 'People').click(); const n = await B.evaluate(() => window.bento.doc.sheets[2].rids.reduce((x, [, c]) => x + c, 0)); await rowMenu(A, 2, 'above'); await B.waitForFunction((n) => window.bento.doc.sheets[2].rids.reduce((x, [, c]) => x + c, 0) > n, n) }
    const sorts = async () => { await tab(A, 'People').click(); await A.locator('.dg-filter').first().click(); await A.locator('.dx-pop').getByText(/^Sort A/).first().click(); await A.waitForTimeout(150) }
    await letters(B, 'Rotterdam', { 2: d.types, 4: above, 6: d.renames, 7: sorts }); await B.keyboard.press('Enter'); await A.waitForTimeout(300)
    const of = (p) => p.evaluate(() => { const t = window.bento.doc.sheets[2], v = (c) => { const x = t.data[c]; return x.enc === 'dict' ? x.idx.map((i) => (i === null ? null : x.dict[i])) : x.v }; return v('n').filter((_, i) => v('k')[i] === 'Rotterdam') })
    eq([await of(B), await of(A)], [['p35'], ['p35']], 'every letter, with the person it was typed for')
    await ctx.close()
  })
  await part('the heading of a column', async () => {
    const [A, B, ctx] = await pair(), d = does(A, B), heads = (p) => p.evaluate(() => window.bento.doc.sheets.find((s) => s.id === 't').columns.map((c) => c.name)), n1 = (p) => p.evaluate(() => window.bento.doc.sheets.find((s) => s.id === 't').data.n.v[0])
    const go = (o) => A.evaluate((o) => window.bento.commit(o), o), open = async (id) => { await B.bringToFront(); await tab(B, 'People').click(); await B.locator(`.dg-h[data-col="${id}"] .dg-name`).dblclick(); await B.keyboard.press('ControlOrMeta+a') }
    await open('k'); await letters(B, 'Home town', { 2: d.types, 4: d.renames, 6: async () => { await go({ op: 'setCells', sheet: 't', col: 'k', rids: [3], v: ['new'] }) }, 7: async () => { await go({ op: 'addColumn', sheet: 't', column: { id: 'z', name: 'Front', type: 'text' }, at: 0 }) } })
    const half = await heads(B); await B.keyboard.press('Enter'); await A.waitForTimeout(300)
    eq([half, await heads(B), await heads(A), await n1(B), await n1(A)], [['Front', 'Name', 'City'], ['Front', 'Name', 'Home town'], ['Front', 'Name', 'Home town'], 'p40', 'p40'], 'every letter, once Enter is pressed, for both, and nothing in a cell')
    { await open('k'); const cdp = await ctx.newCDPSession(B), ime = (t) => cdp.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length }); await ime('に'); await go({ op: 'setCells', sheet: 't', col: 'k', rids: [2], v: ['w'] }); await B.waitForTimeout(150); await ime('にほん'); await cdp.send('Input.insertText', { text: '日本' }); await B.keyboard.press('Enter'); await A.waitForTimeout(200); eq([await heads(B), await heads(A)], [['Front', 'Name', '日本'], ['Front', 'Name', '日本']], 'with an input method'); await open('k'); await B.keyboard.type('Home town'); await B.keyboard.press('Enter'); await A.waitForTimeout(200) }
    await open('k'); await letters(B, 'Nowhere', { 3: d.types }); await B.keyboard.press('Escape'); await A.waitForTimeout(200); eq([await heads(B), await heads(A)], [['Front', 'Name', 'Home town'], ['Front', 'Name', 'Home town']], 'Escape leaves it')
    await open('k'); await B.keyboard.press('ArrowRight'); await go({ op: 'setColumn', sheet: 't', col: 'k', patch: { name: 'Theirs' } }); await B.waitForTimeout(200); await B.keyboard.press('Enter'); await A.waitForTimeout(200); eq([await heads(B), await heads(A)], [['Front', 'Name', 'Theirs'], ['Front', 'Name', 'Theirs']], 'nothing typed, and a colleague names it: that name stays')
    await open('k'); await letters(B, 'Residence', { 4: async () => { const { ops } = { ops: { op: 'removeColumn', sheet: 't', col: 'k' } }; await go(ops) } }); await A.waitForTimeout(200)
    eq([await heads(B), await heads(A), /You had typed: “Resi/.test(await B.locator('body').innerText()), await n1(B), await n1(A)], [['Front', 'Name'], ['Front', 'Name'], true, await n1(A), await n1(A)], 'the column goes away in the middle of it: it says so')
    await ctx.close()
  })
  await part('a formula, in a dialog and in the panel, while a colleague renames the columns', async () => {
    const T = () => [{ id: 't', name: 'Sales', kind: 'table', rids: [[1, 3]], nextRid: 4, steps: [], columns: [{ id: 'c0', name: 'Item', type: 'text' }, { id: 'c1', name: 'Price', type: 'number' }, { id: 'c2', name: 'Qty', type: 'number' }, { id: 'c3', name: 'Total', type: 'number', formula: 'Price+Qty' }], data: { c0: { enc: 'raw', v: ['a', 'b', 'c'] }, c1: { enc: 'raw', v: [2, 3, 5] }, c2: { enc: 'raw', v: [10, 20, 30] } } }]
    const swapNames = async (A, B) => { await A.evaluate(() => { const c = (col, name) => window.bento.commit({ op: 'setColumn', sheet: 't', col, patch: { name } }); c('c1', 'z9'); c('c2', 'Price'); c('c1', 'Qty') }); await B.waitForFunction(() => window.bento.doc.sheets[0].columns[1].name === 'Qty') }
    const cols = (p) => p.evaluate(() => window.bento.doc.sheets[0].columns.slice(3).map((c) => `${c.type} ${c.formula}`)), shown = (p, id) => p.evaluate((id) => [...document.querySelectorAll(`.dg-row .dg-cell[data-col="${id}"]`)].map((c) => c.textContent.trim()).filter(Boolean).join(' '), id)
    { const [A, B, ctx] = await pair(T()); await B.bringToFront(); await B.locator('[data-act="formula"]').click(); const f = B.getByPlaceholder('e.g. Price * Quantity'); await f.click(); await B.keyboard.press('ControlOrMeta+a'); await B.keyboard.type('Price * 100'); await swapNames(A, B)
      await B.keyboard.press('Tab'); await B.locator('.dx-ask-go').last().click(); await A.waitForTimeout(400); const id = await B.evaluate(() => window.bento.doc.sheets[0].columns[4]?.id)
      eq([await cols(B), await cols(A), await shown(B, id), await shown(A, id)], [['number Qty+Price', 'number Qty * 100'], ['number Qty+Price', 'number Qty * 100'], '200 300 500', '200 300 500'], 'a new formula column'); await ctx.close() }
    for (const how of ['the button', 'Escape on a button']) { const [A, B, ctx] = await pair(T()); await B.bringToFront(); await B.locator('[data-act="formula"]').click(); const f = B.getByPlaceholder('e.g. Price * Quantity'); await f.click(); await B.keyboard.press('ControlOrMeta+a'); await B.keyboard.type('Price * 7')
      if (how === 'the button') await B.locator('.dx-ask-go').last().click({ delay: 60 }); else { await B.keyboard.press('Tab'); await B.keyboard.press('Tab'); await B.waitForTimeout(60); await B.keyboard.press('Escape') }
      await B.waitForTimeout(300); await swapNames(A, B); await B.locator('.dg-row .dg-cell[data-col="c1"]').first().click(); await B.keyboard.type('=[Price]*100'); await B.keyboard.press('Enter'); await A.waitForTimeout(300)
      eq(await A.evaluate(() => window.bento.doc.sheets[0].cells?.['c1:1']?.f), '=Price*100', `the dialog left by ${how}, and names changed after that: what is typed next goes by the new ones`); await ctx.close() }
    { const [A, B, ctx] = await pair(T()); await B.bringToFront(); await B.locator('.dg-h[data-col="c3"] .dg-name').click(); const f = B.locator('[data-dp-field="formula"]'); await f.waitFor(); await f.click(); await B.keyboard.press('ControlOrMeta+a'); await B.keyboard.type('Price * 100'); await swapNames(A, B)
      await B.keyboard.press('Enter'); await A.waitForTimeout(400); eq([await cols(B), await cols(A), await shown(A, 'c3')], [['number Qty * 100'], ['number Qty * 100'], '200 300 500'], 'in the panel'); await ctx.close() }
  })
  await part('a tab’s name, a comment, Find, and a dialog', async () => {
    const [A, B, ctx] = await pair(), d = does(A, B)
    await B.locator('.dx-tab[data-sheet="t"]').dblclick(); await B.keyboard.press('ControlOrMeta+a'); await letters(B, 'Colleagues', { 2: d.types, 4: d.row, 6: d.renames }); await B.keyboard.press('Enter'); await A.waitForTimeout(300)
    eq(await A.evaluate(() => window.bento.doc.sheets[2].name), 'Colleagues', 'the name of a tab')
    await tab(B, 'Colleagues').click(); await at(B, 3, 'n').click(); await B.keyboard.press('ControlOrMeta+Alt+KeyM'); const note = B.locator('.dxc-pop textarea.dxc-text'); await note.waitFor(); await B.locator('.dxc-pop .dxc-who input').fill('Bob'); await note.click()
    await letters(B, 'Is this right?', { 2: d.types, 5: d.row, 8: d.renames }); eq(await note.inputValue(), 'Is this right?', 'a comment')
    await B.keyboard.press('ControlOrMeta+Enter'); await A.waitForTimeout(300)
    eq(await A.evaluate(() => window.bento.doc.sheets[2].comments?.map((c) => c.text)), ['Is this right?'], '…is there for the other')
    await B.keyboard.press('Escape'); await tab(B, 'Budget').click(); await cell(B, 'A2').click(); await B.keyboard.press('ControlOrMeta+f'); await B.locator('.dx-find-q').waitFor()
    await letters(B, 'row 27', { 2: d.types, 4: d.row }); eq([await B.locator('.dx-find-q').inputValue(), await B.evaluate(() => document.activeElement?.className.includes('dx-find-q'))], ['row 27', true], 'Find'); await B.waitForTimeout(600); eq([await B.locator('.dx-find-count').innerText(), await B.evaluate(() => document.querySelector('.dg-cursor')?.textContent.trim())], ['1 of 11', 'row 27'], '…which goes to it in a spreadsheet, wherever the rows have gone meanwhile')
    await d.types(); eq(await B.evaluate(() => { const s = window.bento.doc.sheets[0], k = Object.keys(s.cells).find((k) => s.cells[k].f); return document.querySelector(`.dg-cell[data-key="${k}"]`)?.textContent }), '3', '…and the sheet goes on calculating behind it'); await B.keyboard.press('Escape')
    await tab(B, 'Colleagues').click(); await at(B, 3, 'n').click(); await B.keyboard.press('ControlOrMeta+f'); await B.keyboard.press('ControlOrMeta+a'); for (const c of 'p12') { await B.keyboard.type(c); await B.waitForTimeout(250) } // (slower than the search)
    eq([await B.locator('.dx-find-q').inputValue(), await B.locator('.dx-find-count').innerText()], ['p12', '1 of 1'], 'Find in a dataset, at a pace at which it searches between the letters'); await B.keyboard.press('Escape')
    await B.locator('[data-act="formula"]').click(); const f = B.getByPlaceholder('e.g. Price * Quantity'); await f.waitFor()
    await letters(B, 'Name & City', { 2: d.types, 4: d.row, 6: d.renames }); eq(await f.inputValue(), 'Name & City', 'a dialog'); await B.keyboard.press('Escape')
    await at(B, 3, 'n').click(); await B.keyboard.press('Home'); const named = B.locator('.dp-panel input, .dx-panel input, aside input').and(B.locator('[type="text"], :not([type])')).filter({ visible: true }).first(); await named.click(); await B.keyboard.press('ControlOrMeta+a')
    await letters(B, 'Full name', { 2: d.types, 4: d.row, 6: d.renames }); await B.keyboard.press('Enter'); await A.waitForTimeout(300); eq(await A.evaluate(() => window.bento.doc.sheets[2].columns.map((c) => c.name)), ['Full name', 'City'], 'a field of the side panel')
    await ctx.close()
  })
  await part('an input method in the middle of a word', async () => {
    const [A, B, ctx] = await pair(), d = does(A, B), cdp = await ctx.newCDPSession(B)
    const ime = (t) => cdp.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length })
    for (const [what, start, read] of [['in a cell', async () => { await cell(B, 'D9').click(); await B.keyboard.press('F2') }, () => B.evaluate(() => document.querySelector('.dg-editing')?.textContent)], ['in the formula bar', async () => { await cell(B, 'F9').click(); await B.locator('.dx-fx-input').click() }, () => B.locator('.dx-fx-input').inputValue()]]) {
      await start(); await ime('n'); await ime('に'); await d.types(); await d.row(); await B.waitForTimeout(100); await ime('にほ'); await ime('にほん'); await cdp.send('Input.insertText', { text: '日本' }); eq(await read(), '日本', `${what}: not cut off, and nothing twice`)
      await B.keyboard.type('語'); await B.keyboard.press('Enter'); await A.waitForTimeout(200); eq(await A.evaluate(() => Object.values(window.bento.doc.sheets[0].cells).filter((c) => c.v === '日本語').length > 0), true, '…and it is in the cell')
    }
    await ctx.close()
  })
  await part('a drag, the selection, and where one has scrolled to', async () => {
    const [A, B, ctx] = await pair(), d = does(A, B), sel = () => B.evaluate(() => (document.querySelector('.dx-namebox, .dx-name-box, [class*="namebox"] input')?.value ?? document.querySelector('[class*="namebox"]')?.textContent ?? '').trim())
    const box = async (k) => { const r = await cell(B, k).boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2] }
    await B.mouse.move(...await box('B8')); await B.mouse.down(); await B.mouse.move(...await box('C9'), { steps: 4 }); await d.types(); await B.waitForTimeout(80); await B.mouse.move(...await box('D12'), { steps: 4 }); await B.mouse.up()
    await B.keyboard.press('Delete'); await B.keyboard.type('here'); await B.keyboard.press('ControlOrMeta+Enter'); await A.waitForTimeout(300)
    const got = await A.evaluate(() => Object.entries(window.bento.doc.sheets[0].cells).filter(([, c]) => c.v === 'here').map(([k]) => k).sort()); eq([got.length === 15 || got, got[0]], [true, 'B10'], 'the drag goes on: 5 rows by 3 columns')
    await cell(B, 'B8').click(); await B.keyboard.press('Shift+ArrowDown'); await d.row(); await B.waitForTimeout(150); await B.keyboard.press('Delete'); await A.waitForTimeout(250)
    eq(await A.evaluate(() => Object.entries(window.bento.doc.sheets[0].cells).filter(([, c]) => c.v === 'here').length), 13, 'the selected cells are still the selected ones')
    await B.evaluate(() => { document.querySelector('.dg-scroll').scrollTop = 4000 }); await B.waitForTimeout(200)
    const top = () => B.evaluate(() => { const s = document.querySelector('.dg-scroll').getBoundingClientRect(), h = [...document.querySelectorAll('.dg-cell[data-key^="A"]')].find((e) => e.getBoundingClientRect().top >= s.top + 30); return h?.textContent }), was = await top()
    await d.types(); await d.renames(); await B.waitForTimeout(150); eq(await top(), was, 'where one has scrolled to stays'); await d.row(); await B.waitForTimeout(150); eq(await top(), was, 'also when rows are put in above')
    void sel; await ctx.close()
  })
  eq(errors, [], 'no errors on the way')
} finally { await b.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
