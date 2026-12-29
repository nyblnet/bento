#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// THE NUMBER FORMAT AND THE LOOK OF A CELL GO ALONG when it is copied, cut or filled, as in Excel: with real keys and a real
// clipboard, in a spreadsheet, a dataset and a table placed on a sheet, and between them.
//
//   node scripts/test-dash-carry-browser.mjs      (needs dash/dist-single)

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
const plain = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x))
const eq = (a, b, m) => { checks++; const x = plain(a), y = plain(b); if (x !== y) failures++; console.log(`  ${x === y ? 'ok  ' : 'FAIL'}  ${m}${x === y ? '' : `: got ${x}, wanted ${y}`}`) }
/** A part of the rig: what goes wrong in it is one failure, and the next part still runs. */
const part = async (name, f) => { console.log(name); try { await f() } catch (e) { checks++; failures++; console.log(`  FAIL  ${name}: ${String(e.message).split('\n')[0]}`) } }
const dir = mkdtempSync(join(tmpdir(), 'dash-ca-'))
let made = 0
const write = (sheets) => { const f = join(dir, `${++made}.bento.html`); writeFileSync(f, sheets ? shell.replace(BLOCK, (_, a, _b, c) => a + JSON.stringify({ format: 'bento/dash', version: 1, docId: `ca-${made}`, title: 'Typing', sheets }).replace(/</g, '\\u003c') + c) : shell); return pathToFileURL(f).href }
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

  const look = (c) => { if (!c) return null; const { v: _v, f: _f, ...rest } = c; return rest }
  const cv = (p, k, id = 'g') => held(p, k, id), text = (p, k) => cell(p, k).innerText(), w = (p) => p.waitForTimeout(120)
  const css = (p, k) => cell(p, k).evaluate((e) => { const s = getComputedStyle(e.querySelector('.dg-v') ?? e), b = getComputedStyle(e); return [Number(s.fontWeight) >= 600, s.color, b.backgroundColor, b.textAlign] })
  const drag = async (p, a, z) => { await cell(p, a).click(); await cell(p, z).click({ modifiers: ['Shift'] }) }
  const key = async (p, k) => { await p.keyboard.press(k); await w(p) }
  const D = { bold: true, color: '#aa0000', bg: '#ffeecc', align: 'center', border: 'tb' }, clip = { permissions: ['clipboard-read', 'clipboard-write'] }
  const start = () => grid({ A1: { v: '2026-03-04 22:30', format: 'yyyy-mm-dd hh:mm', ...D }, B1: { v: 1234.5, format: '#,##0.00 €', italic: true }, C1: { f: '=B1*2', format: '0.0', note: 'mine' }, D1: { v: 0.256, format: '0.0%' }, E1: { v: 'plain' }, A2: { v: 5, bold: true, bg: '#00ff00', note: 'keep' }, H1: { v: true, check: true } })
  const both = () => write([start(), { id: 'g2', name: 'Sheet2', kind: 'canvas', cells: {} }, table({ rids: [[1, 4]], columns: [{ id: 'k', name: 'Kind', type: 'text' }, { id: 'd', name: 'When', type: 'date' }, { id: 'p', name: 'Price', type: 'money', unit: 'EUR' }, { id: 'c', name: 'Share', type: 'percent' }, { id: 'n', name: 'Many', type: 'number', format: '#,##0.0' }], data: { k: { enc: 'raw', v: ['a', 'b', 'c', 'd'] }, d: { enc: 'raw', v: ['2026-03-04', '2026-03-05', null, null] }, p: { enc: 'raw', v: [1234.5, 6, null, null] }, c: { enc: 'raw', v: [0.45, 0.5, null, null] }, n: { enc: 'raw', v: [1000, 2, null, null] } }, cells: { 'k:1': { bold: true, color: '#aa0000' } } })])

  await part('fill down and right', async () => {
    const p = await open(both(), clip)
    await drag(p, 'A1', 'D3'); await key(p, 'Control+d')
    eq([await text(p, 'A3'), await text(p, 'B3'), await text(p, 'C3'), await text(p, 'D3')], ['2026-03-04 22:30', '1,234.50 €', '2469.0', '25.6%'], 'Ctrl+D: every cell shows what the first one shows')
    eq([look(await cv(p, 'A3')), (await cv(p, 'C3')).f, look(await cv(p, 'C3')), look(await cv(p, 'A2'))], [{ ...D, format: 'yyyy-mm-dd hh:mm' }, '=B3*2', { format: '0.0' }, { ...D, format: 'yyyy-mm-dd hh:mm', note: 'keep' }], 'bold, colours, border and alignment too; a note stays where it is')
    await cell(p, 'E6').click(); eq(await css(p, 'A3'), await css(p, 'A1'), 'and it looks the same on the screen'); await key(p, 'Control+z'); eq([await cv(p, 'A3'), await cv(p, 'A2')], [null, { v: 5, bold: true, bg: '#00ff00', note: 'keep' }], 'one undo')
    await drag(p, 'D1', 'F1'); await key(p, 'Control+r'); eq([await text(p, 'E1'), await text(p, 'F1'), look(await cv(p, 'E1'))], ['25.6%', '25.6%', { format: '0.0%' }], 'Ctrl+R'); await key(p, 'Control+z'); eq(await cv(p, 'E1'), { v: 'plain' }, 'undone')
    await cell(p, 'A1').click(); const h = await p.locator('.dg-handle').boundingBox(), z = await cell(p, 'A6').boundingBox(); await p.mouse.move(h.x + 3, h.y + 3); await p.mouse.down(); await p.mouse.move(z.x + 20, z.y + 8, { steps: 5 }); await p.mouse.up(); await w(p)
    eq([look(await cv(p, 'A6')), (await text(p, 'A6')).startsWith('2026-03-0')], [{ ...D, format: 'yyyy-mm-dd hh:mm' }, true], 'the fill handle'); await p.close()
  })

  await part('copy, cut and paste', async () => {
    const p = await open(both(), clip)
    await drag(p, 'A1', 'E1'); await key(p, 'Control+c'); await cell(p, 'A5').click(); await key(p, 'Control+v')
    eq([await text(p, 'A5'), await text(p, 'B5'), await text(p, 'C5'), await text(p, 'D5'), await text(p, 'E5')], ['2026-03-04 22:30', '1,234.50 €', '2469.0', '25.6%', 'plain'], 'copied: shown as the original')
    eq([look(await cv(p, 'A5')), (await cv(p, 'C5')).f, look(await cv(p, 'C5'))], [{ ...D, format: 'yyyy-mm-dd hh:mm' }, '=B5*2', { format: '0.0', note: 'mine' }], 'with its look, and its note, as in Excel')
    await cell(p, 'E1').click(); await key(p, 'Control+c'); await cell(p, 'A2').click(); await key(p, 'Control+v'); eq(await cv(p, 'A2'), { note: 'keep', v: 'plain' }, 'a plain cell pasted over a green one is plain, and the note there stays')
    await cell(p, 'H1').click(); await key(p, 'Control+c'); await cell(p, 'H3').click(); await key(p, 'Control+v'); eq(await cv(p, 'H3'), { v: true, check: true }, 'a checkbox is one')
    await drag(p, 'A1', 'B1'); await key(p, 'Control+x'); eq([(await cv(p, 'A1')).v ?? null, look(await cv(p, 'A1'))], [null, { ...D, format: 'yyyy-mm-dd hh:mm' }], 'cut, not pasted yet: its look is there still'); await cell(p, 'B1').click(); await key(p, 'Control+v')
    eq([await cv(p, 'A1'), await text(p, 'B1'), await text(p, 'C1'), look(await cv(p, 'B1'))], [null, '2026-03-04 22:30', '1,234.50 €', { ...D, format: 'yyyy-mm-dd hh:mm' }], 'cut and pasted beside: the old place is empty altogether')
    await key(p, 'Control+z'); eq([look(await cv(p, 'A1')), (await cv(p, 'C1')).f], [{ ...D, format: 'yyyy-mm-dd hh:mm' }, '=B1*2'], 'one undo for the paste')
    eq((await cv(p, 'A1')).v, '2026-03-04 22:30', 'and for the cut: the same one')
    await cell(p, 'A1').click(); await key(p, 'Control+x'); await p.locator('.dx-tab', { hasText: 'Sheet2' }).click(); await cell(p, 'B2').click(); await key(p, 'Control+v'); eq([look(await cv(p, 'B2', 'g2')), await cv(p, 'A1')], [{ ...D, format: 'yyyy-mm-dd hh:mm' }, null], 'to another sheet')
    await cell(p, 'B4').click(); await p.evaluate(() => navigator.clipboard.writeText('x\t7')); await p.keyboard.press('Control+v'); await w(p); eq([await cv(p, 'B4', 'g2'), await cv(p, 'C4', 'g2')], [{ v: 'x' }, { v: 7 }], 'text from elsewhere brings no look'); await p.close()
  })

  await part('what a cut takes along, and when', async () => {
    const cut = async (p, a, z) => { await drag(p, a, z); await key(p, 'Control+x') }, G = { bg: '#00ff00', bold: true }
    let p = await open(write([grid({ A1: { v: 5, bold: true }, B1: { ...G }, C1: { v: 7 }, A9: { v: 1, ...G } })]), clip)
    await cut(p, 'A1', 'C1'); await key(p, 'Control+z'); await cell(p, 'A5').click(); await key(p, 'Control+v'); eq([await cv(p, 'B1'), await cv(p, 'A1'), look(await cv(p, 'B5'))], [G, { v: 5, bold: true }, G], 'a cut that was undone takes nothing away'); await p.close()
    p = await open(write([grid({ A1: { v: 5, ...G } })]), clip); await cell(p, 'A1').click(); await key(p, 'Control+x'); await cell(p, 'C3').click(); await key(p, 'Control+v'); await key(p, 'Control+z'); eq([await cv(p, 'A1'), await cv(p, 'C3')], [{ v: 5, ...G }, null], 'pasted and undone: it is where it was cut'); await cell(p, 'D4').click(); await key(p, 'Control+v'); eq([await cv(p, 'A1'), await cv(p, 'D4')], [{ v: 5, ...G }, { v: 5, ...G }], 'and pasted again: a copy of it'); await p.close()
    p = await open(write([grid({ A2: { v: 1, bold: true }, A3: { v: 2, bold: true }, A4: { v: 3, bold: true }, A5: { ...G }, A6: { ...G } })]), clip); await cut(p, 'A2', 'A4'); await p.evaluate(() => window.bento.commit({ op: 'shiftCanvas', sheet: 'g', axis: 'row', at: 2, count: -1 })); await cell(p, 'D9').click(); await key(p, 'Control+v')
    eq([await cv(p, 'A2'), await cv(p, 'A3'), await cv(p, 'A4'), await cv(p, 'A5')], [null, null, G, G], 'a row of it deleted meanwhile: the cells below keep theirs'); await p.close()
    p = await open(write([grid({ A1: { v: 5, ...G } }), { id: 'g2', name: 'Sheet2', kind: 'canvas', cells: {} }]), clip); await cell(p, 'A1').click(); await key(p, 'Control+x'); await p.evaluate(() => window.bento.commit({ op: 'setSheetProps', sheet: 'g', props: { protect: { mode: 'block' } } })); await p.locator('.dx-tab', { hasText: 'Sheet2' }).click(); await cell(p, 'B2').click(); await key(p, 'Control+v')
    eq([await cv(p, 'B2', 'g2'), await cv(p, 'A1')], [{ v: 5, ...G }, G], 'a sheet protected meanwhile: the paste is made, and the look stays there too'); await p.close()
  })

  // (reported 2026-12-27: F1 cut to I5, and G1 went on counting with the empty F1)
  await part('what points at the cells that are cut goes along', async () => {
    const F = { F1: { v: 3 }, G1: { f: '=F1+1' }, F2: { f: '=F1*4' }, G2: { f: '=F2+100' }, H1: { f: '=SUM(F1:F2)' } }, two = () => write([grid(F), { id: 'g2', name: 'Sheet2', kind: 'canvas', cells: { A1: { f: '=Sheet1!F1' } } }])
    const shown = async (p, ...l) => { const o = []; for (const k of l) o.push(await text(p, k)); return o }, step = async (p, a, z) => { await cell(p, a).click(); await key(p, 'Control+x'); await cell(p, z).click(); await key(p, 'Control+v') }
    let p = await open(two(), clip); await step(p, 'F1', 'I5')
    eq([await shown(p, 'G1', 'F2', 'G2', 'I5', 'F1'), (await cv(p, 'G1')).f, (await cv(p, 'A1', 'g2')).f], [['4', '12', '112', '3', ''], '=I5+1', '=Sheet1!I5'], 'one cell: every formula shows what it showed, on another sheet too')
    await key(p, 'Control+z'); eq([await cv(p, 'F1'), await cv(p, 'I5'), (await cv(p, 'G1')).f, (await cv(p, 'A1', 'g2')).f, await shown(p, 'G1', 'G2')], [{ v: 3 }, null, '=F1+1', '=Sheet1!F1', ['4', '112']], 'one undo, and it is as it was')
    await key(p, 'Control+y'); eq([await cv(p, 'F1'), await cv(p, 'I5'), (await cv(p, 'G1')).f], [null, { v: 3 }, '=I5+1'], 'and redo')
    await cell(p, 'I8').click(); await key(p, 'Control+v'); eq([await cv(p, 'I8'), await cv(p, 'I5'), (await cv(p, 'G1')).f], [{ v: 3 }, { v: 3 }, '=I5+1'], 'pasted once more it is a copy, and what follows stays with the first'); await p.close()
    p = await open(two(), clip); await drag(p, 'F1', 'F2'); await key(p, 'Control+x'); await cell(p, 'I5').click(); await key(p, 'Control+v'); eq([(await cv(p, 'I6')).f, (await cv(p, 'H1')).f, await shown(p, 'G1', 'G2', 'H1')], ['=I5*4', '=SUM(I5:I6)', ['4', '112', '15']], 'a block, with a formula in it about itself')
    await cell(p, 'K1').click(); await key(p, 'Control+v'); eq([(await cv(p, 'K2')).f, (await cv(p, 'G1')).f], ['=K1*4', '=I5+1'], 'and once more: a copy, with its own formulas'); await p.close()
    p = await open(two(), clip); await step(p, 'F1', 'G1'); eq([await cv(p, 'G1'), (await cv(p, 'F2')).f], [{ v: 3 }, '=G1*4'], 'pasted over a formula about it'); await step(p, 'G1', 'F2'); eq([(await cv(p, 'G2')).f, await text(p, 'G2')], ['=#REF!+100', '#REF!'], 'a cell that is written over: #REF!, and no other number'); await p.close()
    p = await open(two(), clip); await cell(p, 'F1').click(); await key(p, 'Control+x'); await p.locator('.dx-tab', { hasText: 'Sheet2' }).click(); await cell(p, 'B2').click(); await key(p, 'Control+v'); eq([(await cv(p, 'G1')).f, (await cv(p, 'A1', 'g2')).f, await text(p, 'A1')], ['=Sheet2!B2+1', '=Sheet2!B2', '3'], 'to another sheet'); await p.close()
    p = await open(two(), clip); await cell(p, 'F1').click(); await key(p, 'Control+x'); await p.evaluate(() => window.bento.commit({ op: 'shiftCanvas', sheet: 'g', axis: 'row', at: 0, count: 1 })); await cell(p, 'I5').click(); await key(p, 'Control+v'); eq([(await cv(p, 'G2')).f, await shown(p, 'G2', 'G3')], ['=I5+1', ['4', '112']], 'a row put in between the cut and the paste'); await p.close()
    p = await open(two(), clip); await p.locator('.dg-row.dg-head [data-ci="5"], .dg-letter:text-is("F")').first().click(); await key(p, 'Control+x'); await cell(p, 'J1').click(); await key(p, 'Control+v'); eq([(await cv(p, 'G1')).f, (await cv(p, 'H1')).f, await shown(p, 'G1', 'G2', 'H1')], ['=J1+1', '=SUM(J1:J2)', ['4', '112', '15']], 'a whole column'); await p.close()
    // a table that lies on the sheet: what it would not take, and what stays in it
    const placed = (cells) => write([grid(cells), table({ placed: { on: 'g', r: 1, c: 1 }, rids: [[1, 3]], nextRid: 4, columns: [{ id: 'k', name: 'Kind', type: 'text' }, { id: 'p', name: 'Price', type: 'number' }, { id: 'z', name: 'Double', type: 'number', formula: '[Price]*2' }], data: { k: { enc: 'raw', v: ['a', 'b', 'c'] }, p: { enc: 'raw', v: [10, 20, 30] } } })])
    const T = { F2: { v: 77 }, G3: { f: '=F2+1' }, H3: { f: '=D4+1' }, I3: { f: '=C4+1' }, K1: { f: '=G3*10' } }, note = (p, x) => p.evaluate((x) => document.body.innerText.includes(x), x)
    p = await open(placed(T), clip); await step(p, 'F2', 'D4'); eq([(await cv(p, 'G3')).f, await note(p, 'have no place there'), await cv(p, 'F2')], ['=F2+1', true, null], 'pasted on a calculated column: not taken, nothing points there, and that is said')
    await cell(p, 'J9').click(); await key(p, 'Control+v'); eq([await text(p, 'J9'), await text(p, 'G3')], ['77', '78'], '…and it can be pasted elsewhere'); await key(p, 'Control+z'); eq([await cv(p, 'F2'), await text(p, 'G3')], [{ v: 77 }, '78'], '…and undone'); await p.close()
    p = await open(placed(T), clip); await step(p, 'F2', 'C2'); eq([(await cv(p, 'G3')).f, await note(p, 'have no place there')], ['=F2+1', true], 'on a heading'); await key(p, 'Control+z'); await step(p, 'G3', 'C4'); eq([(await cv(p, 'K1')).f, await stored(p, 'p', 1)], ['=G3*10', 20], 'a formula on a column of the table'); await key(p, 'Control+z'); eq(await text(p, 'K1'), '780', '…and undone'); await p.close()
    p = await open(placed(T), clip); await step(p, 'F2', 'C4'); eq([await stored(p, 'p', 1), await shown(p, 'G3', 'H3')], [77, ['78', '155']], 'a number on a column of numbers'); await key(p, 'Control+z'); eq([await stored(p, 'p', 1), await shown(p, 'G3', 'H3'), await cv(p, 'F2')], [20, ['78', '41'], { v: 77 }], '…and undone'); await p.close()
    p = await open(placed(T), clip); await step(p, 'C4', 'J3'); eq([await stored(p, 'p', 1) ?? null, await shown(p, 'I3', 'J3')], [null, ['21', '20']], 'out of the table'); await key(p, 'Control+z'); await step(p, 'D4', 'J3'); eq([(await cv(p, 'H3')).f, await text(p, 'H3'), await note(p, 'stays in its table')], ['=D4+1', '41', true], 'a calculated cell stays where it is, and so does what counts with it'); await p.close()
    p = await open(write([grid({ F1: { f: '=Sheet2!A1' } }), { id: 'g2', name: 'Sheet2', kind: 'canvas', cells: { A1: { v: 6 } } }]), clip); await cell(p, 'F1').click(); await key(p, 'Control+x'); await p.evaluate(() => window.bento.commit({ op: 'setSheetProps', sheet: 'g2', props: { name: 'New' } })); await cell(p, 'I5').click(); await key(p, 'Control+v'); eq([(await cv(p, 'I5')).f, await text(p, 'I5')], ['=New!A1', '6'], 'a sheet renamed between the cut and the paste'); await p.close()
    // Paste Special
    const special = async (p, what) => { await key(p, 'Control+Shift+v'); await p.getByText(what, { exact: true }).last().click(); await w(p) }
    p = await open(two(), clip); await drag(p, 'F1', 'F2'); await key(p, 'Control+x'); await cell(p, 'I5').click(); await special(p, 'Values only'); eq([await cv(p, 'I6'), (await cv(p, 'G1')).f, await shown(p, 'G1', 'G2')], [{ v: 12 }, '=I5+1', ['4', '112']], 'Paste Special of what was cut: it follows'); await key(p, 'Control+z'); eq([await cv(p, 'F1'), (await cv(p, 'G1')).f], [{ v: 3 }, '=F1+1'], '…and one undo'); await p.close()
    p = await open(two(), clip); await drag(p, 'F1', 'F2'); await key(p, 'Control+x'); await cell(p, 'I5').click(); await key(p, 'Control+v'); await cell(p, 'K8').click(); await special(p, 'Formulas'); eq([(await cv(p, 'K9')).f, await shown(p, 'K8', 'K9')], ['=K8*4', ['3', '12']], 'once more by Paste Special: a copy'); await p.close()
    p = await open(two(), clip); await cell(p, 'F1').click(); await key(p, 'Control+x'); await p.keyboard.type('9'); await key(p, 'Enter'); await cell(p, 'I5').click(); await key(p, 'Control+v'); eq([(await cv(p, 'G1')).f, await cv(p, 'F1'), await text(p, 'G1')], ['=I5+1', { v: 9 }, '4'], 'something typed where it was cut, before the paste'); await p.close()
    p = await open(two(), clip); const q = await p.context().newPage(); await q.goto(write([grid({ A1: { v: 1 } })])); await q.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-sizer .dg-cell'))
    const said = () => q.evaluate(() => document.body.innerText.includes('cut in another window')), other = async () => { await q.bringToFront(); await cell(q, 'C3').click(); await key(q, 'Control+v') }
    await p.bringToFront(); await cell(p, 'G2').click(); await key(p, 'Control+x'); await other(); eq([await cv(q, 'C3'), await said()], [{ v: 112 }, false], 'cut here and pasted in another window, and nothing counts with it: nothing is said')
    await p.bringToFront(); await cell(p, 'F1').click(); await key(p, 'Control+x'); await other(); eq([await cv(q, 'C3'), await said()], [{ v: 3 }, true], 'and when something does, that is said there'); await p.context().close()
  })

  await part('between a dataset and a spreadsheet', async () => {
    const p = await open(both(), clip), data = p.locator('.dx-tab', { hasText: 'Data' }), two = p.locator('.dx-tab', { hasText: 'Sheet2' })
    await data.click(); await at(p, 0, 'k').click(); await at(p, 1, 'n').click({ modifiers: ['Shift'] }); await key(p, 'Control+c'); await two.click(); await cell(p, 'A1').click(); await key(p, 'Control+v')
    eq([await text(p, 'A1'), await text(p, 'B1'), await text(p, 'C1'), await text(p, 'D1'), await text(p, 'E1')], ['a', '2026-03-04', '1,234.50', '45%', '1,000.0'], 'a dataset’s cells in a spreadsheet: shown as there'); eq([await cv(p, 'A1', 'g2'), await cv(p, 'D1', 'g2')], [{ bold: true, color: '#aa0000', v: 'a' }, { format: '0%', v: 0.45 }], 'the values are what they were')
    await p.locator('.dx-tab', { hasText: 'Sheet1' }).click(); await drag(p, 'A1', 'B1'); await key(p, 'Control+c'); await data.click(); await at(p, 2, 'd').click(); await key(p, 'Control+v')
    eq([await stored(p, 'd', 2), await stored(p, 'p', 2), await p.evaluate(() => { const s = window.bento.doc.sheets.find((x) => x.kind === 'table'); return s.cells['d:3'] })], ['2026-03-04 22:30', 1234.5, D], 'a spreadsheet’s cells in a dataset: the look, and the column says the format')
    await at(p, 0, 'k').click(); await at(p, 2, 'k').click({ modifiers: ['Shift'] }); await key(p, 'Control+d'); eq(await p.evaluate(() => { const s = window.bento.doc.sheets.find((x) => x.kind === 'table'); return [s.cells['k:3'], s.data.k.v[2]] }), [{ bold: true, color: '#aa0000' }, 'a'], 'Ctrl+D in a dataset'); await key(p, 'Control+z'); eq(await stored(p, 'k', 2), 'c', 'one undo')
    await at(p, 0, 'k').click(); await key(p, 'Control+x'); await at(p, 3, 'k').click(); await key(p, 'Control+v'); eq(await p.evaluate(() => { const s = window.bento.doc.sheets.find((x) => x.kind === 'table'); return [s.cells['k:1'] ?? null, s.cells['k:4'], s.data.k.v] }), [null, { bold: true, color: '#aa0000' }, [null, 'b', 'c', 'a']], 'cut and pasted in a dataset'); await p.close()
  })

  await part('seconds, and Paste Special from a plain cell', async () => {
    const p = await open(write([table({ rids: [[1, 4]], columns: [{ id: 'd', name: 'When', type: 'date' }], data: { d: { enc: 'raw', v: ['2026-03-04 22:30:15', '10:30:15', '2026-03-04 22:30', '10:30'] } } }), grid({ F1: { v: 'plain' }, F2: { v: 0.5, format: '0%', italic: true, color: '#aa0000' } })]), clip)
    await at(p, 0, 'd').click(); await at(p, 3, 'd').click({ modifiers: ['Shift'] }); await key(p, 'Control+c'); await p.locator('.dx-tab', { hasText: 'Sheet1' }).click(); await cell(p, 'A1').click(); await key(p, 'Control+v')
    eq([await text(p, 'A1'), await text(p, 'A2'), await text(p, 'A3'), await text(p, 'A4')], ['2026-03-04 22:30:15', '10:30:15', '2026-03-04 22:30', '10:30'], 'a time with seconds shows them')
    await cell(p, 'F1').click(); await key(p, 'Control+c'); await cell(p, 'F2').click(); await key(p, 'Control+Shift+v'); await p.getByText('Formats only').first().click(); await w(p); eq(await cv(p, 'F2'), { v: 0.5 }, 'Formats only from a plain cell: plain, and the value stays'); await p.close()
  })

  await part('a copy into a larger selection', async () => {
    const p = await open(both(), clip), col = async (c, a, z) => { const o = []; for (let r = a; r <= z; r++) o.push((await cv(p, `${c}${r}`))?.f ?? (await cv(p, `${c}${r}`))?.v ?? null); return o }
    await cell(p, 'B1').click(); await key(p, 'Control+c'); await drag(p, 'B4', 'C6'); await key(p, 'Control+v')
    eq([await col('B', 4, 7), await col('C', 4, 7), look(await cv(p, 'C6'))], [[1234.5, 1234.5, 1234.5, null], [1234.5, 1234.5, 1234.5, null], { format: '#,##0.00 €', italic: true }], 'one cell fills all of it, with its look'); await key(p, 'Control+z'); eq(await col('B', 4, 6), [null, null, null], 'one undo')
    await cell(p, 'C1').click(); await key(p, 'Control+c'); await drag(p, 'C8', 'D10'); await key(p, 'Control+v'); eq([await col('C', 8, 10), await col('D', 8, 10)], [['=B8*2', '=B9*2', '=B10*2'], ['=C8*2', '=C9*2', '=C10*2']], 'a formula counts with its own neighbours in each')
    await drag(p, 'D1', 'E1'); await key(p, 'Control+c'); await drag(p, 'B12', 'E13'); await key(p, 'Control+v'); eq([await col('B', 12, 13), await col('C', 12, 13), await col('D', 12, 13), await col('E', 12, 13)], [[0.256, 0.256], ['plain', 'plain'], [0.256, 0.256], ['plain', 'plain']], 'two cells, as often as they fit')
    await drag(p, 'B15', 'D15'); await key(p, 'Control+v'); eq([await cv(p, 'B15').then((c) => c?.v), await cv(p, 'D15')], [0.256, null], 'and once where they do not')
    await cell(p, 'E1').click(); await key(p, 'Control+x'); await drag(p, 'G4', 'G6'); await key(p, 'Control+v'); eq([await col('G', 4, 6), await cv(p, 'E1')], [['plain', null, null], null], 'what is cut is moved, once')
    await p.evaluate(() => window.bento.commit({ op: 'setSheetProps', sheet: 'g', props: { merges: [{ r0: 3, c0: 9, r1: 3, c1: 11 }] } })); await w(p); await cell(p, 'D1').click(); await key(p, 'Control+c'); await cell(p, 'J4').click(); await key(p, 'Control+v'); eq([await cv(p, 'J4').then((c) => c?.v), await cv(p, 'K4'), await cv(p, 'L4')], [0.256, null, null], 'a merged cell is one cell: nothing goes under it')
    await p.evaluate(() => navigator.clipboard.writeText('7')); await drag(p, 'H4', 'H6'); await key(p, 'Control+v'); eq(await col('H', 4, 6), [7, 7, 7], 'a value from another program, too')
    await p.locator('.dx-tab', { hasText: 'Data' }).click(); await at(p, 0, 'p').click(); await key(p, 'Control+c'); await at(p, 1, 'p').click(); await at(p, 3, 'p').click({ modifiers: ['Shift'] }); await key(p, 'Control+v'); const v = await p.evaluate(() => window.bento.doc.sheets.find((x) => x.kind === 'table').data.p.v); eq(new Set(v).size, 1, `in a dataset (${v})`); await p.close()
    const q = await open(write([table({ rids: [[1, 3]], columns: ['a', 'b', 'c', 'h', 'd', 'e'].map((id) => ({ id, name: id.toUpperCase(), type: 'number', ...(id === 'h' ? { hidden: true } : {}) })), data: Object.fromEntries(['a', 'b', 'c', 'h', 'd', 'e'].map((id, i) => [id, { enc: 'raw', v: [i, i, i] }])), cells: { 'b:1': { f: '=A1' } } })]), clip)
    await at(q, 0, 'b').click(); await key(q, 'Control+c'); await at(q, 1, 'b').click(); await at(q, 1, 'e').click({ modifiers: ['Shift'] }); await key(q, 'Control+v')
    eq(await q.evaluate(() => ['b', 'c', 'd', 'e'].map((c) => window.bento.doc.sheets[0].cells[`${c}:2`]?.f)), ['=A2', '=B2', '=D2', '=E2'], 'a hidden column between them is counted once'); await q.close()
  })

  await part('a table placed on a sheet', async () => {
    const p = await open(write([grid({ F2: { v: 77, bold: true, format: '0.00' } }), table({ rids: [[1, 3]], placed: { on: 'g', r: 1, c: 1 }, columns: [{ id: 'k', name: 'Kind', type: 'text' }, { id: 'c', name: 'Share', type: 'percent' }], data: { k: { enc: 'raw', v: ['a', 'b', 'c'] }, c: { enc: 'raw', v: [0.45, 0.5, 0.6] } } })]), clip)
    await drag(p, 'C3', 'C4'); await key(p, 'Control+c'); await cell(p, 'G3').click(); await key(p, 'Control+v'); eq([await text(p, 'G3'), await cv(p, 'G4')], ['45%', { format: '0%', v: 0.5 }], 'out of it')
    await cell(p, 'F2').click(); await key(p, 'Control+c'); await cell(p, 'B4').click(); await key(p, 'Control+v'); eq([await stored(p, 'k', 1), await cv(p, 'B4')], ['77', null], 'into it: the value, and nothing in the cell below')
    await drag(p, 'C3', 'C5'); await key(p, 'Control+d'); eq(await p.evaluate(() => window.bento.doc.sheets.find((x) => x.kind === 'table').data.c.v), [0.45, 0.45, 0.45], 'filled inside')
    await drag(p, 'B3', 'B5'); await p.keyboard.type('all', PACE); await key(p, 'Control+Enter'); eq(await p.evaluate(() => window.bento.doc.sheets.find((x) => x.kind === 'table').data.k).then((d) => d.dict ? d.idx.map((i) => d.dict[i]) : d.v), ['all', 'all', 'all'], 'Ctrl+Enter fills the selection')
    await p.evaluate(() => window.bento.commit({ op: 'setColumn', sheet: 't', col: 'c', patch: { validate: { kind: 'number', max: 1, on: 'reject' } } })); await drag(p, 'C3', 'C5'); await p.keyboard.type('99', PACE); await key(p, 'Control+Enter')
    eq([await p.evaluate(() => window.bento.doc.sheets.find((x) => x.kind === 'table').data.c.v), await p.locator('.dg-refuse-tip').count(), await editor(p)], [[0.45, 0.45, 0.45], 1, '99'], 'what Enter refuses, Ctrl+Enter refuses, and says so; what was typed is still there'); await key(p, 'Escape')
    await cell(p, 'D5').click(); await cell(p, 'C3').click({ modifiers: ['Shift'] }); await p.keyboard.type('99', PACE); await key(p, 'Control+Enter'); eq([await p.evaluate(() => window.bento.doc.sheets.find((x) => x.kind === 'table').data.c.v), await cv(p, 'D5')], [[0.45, 0.45, 0.45], null], 'also when the typing begins beside the table'); await key(p, 'Escape')
    await drag(p, 'B2', 'B4'); await p.keyboard.type('New', PACE); await key(p, 'Control+Enter'); eq([await p.locator('.dg-refuse-tip').count(), await p.evaluate(() => { const s = window.bento.doc.sheets.find((x) => x.kind === 'table'); return s.columns[0].name })], [1, 'Kind'], 'and a heading is not filled'); await key(p, 'Escape')
    await cell(p, 'C3').click(); await key(p, 'Control+c'); await drag(p, 'C4', 'C5'); await key(p, 'Control+v'); eq(await p.evaluate(() => window.bento.doc.sheets.find((x) => x.kind === 'table').data.c.v), [0.45, 0.45, 0.45], 'and a copy fills it'); await p.close()
  })
  eq(errors, [], 'no page errors')
} finally { await b.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
