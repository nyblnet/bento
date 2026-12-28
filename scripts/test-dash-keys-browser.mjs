#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// EXCEL'S KEYS in the built shell: a new line in a cell (Alt+Enter), kept by the formula bar and shown in a row tall enough; formats,
// borders, hidden rows, F4, find and replace, a function looked for (dash/src/keycmds.ts); and those that stay the browser's.
//
//   node scripts/test-dash-keys-browser.mjs      (needs dash/dist-single)

import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const shell = readFileSync(process.env.DASH_SHELL ?? fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url)), 'utf8')
const BLOCK = /<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/
let checks = 0, failures = 0
const eq = (got, want, m) => { checks++; const flat = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([m], [n]) => (m < n ? -1 : 1))) : x)), [a, b] = [flat(got), flat(want)]; if (a !== b) failures++; console.log(`  ${a === b ? 'ok  ' : 'FAIL'}  ${m}${a === b ? '' : `: got ${a?.slice(0, 400)}, wanted ${b?.slice(0, 300)}`}`) }
const dir = mkdtempSync(join(tmpdir(), 'dash-keys-'))
const file = (doc) => { const f = join(dir, `${doc.docId}.bento.html`); writeFileSync(f, shell.replace(BLOCK, () => `<script type="application/bento+json" id="bento-doc">\n${JSON.stringify(doc).replace(/</g, '\\u003c')}\n</script>`)); return `file://${f}` }
const book = (docId) => ({ format: 'bento/dash', version: 1, docId, title: 'Book', sheets: [
  { id: 'g', name: 'Sheet', kind: 'canvas', cells: { A1: { v: 5 }, A2: { v: 1234.5 }, B1: { v: 'first\nsecond' }, C2: { v: '2026-01-02' } }, rows: { 20: 24 } },
  { id: 't', name: 'Tab', kind: 'table', placed: { on: 'g', r: 6, c: 0 }, rids: [[1, 2]], steps: [], columns: [{ id: 'a', name: 'A', type: 'text' }], data: { a: { enc: 'raw', v: ['x', 'y'] } } },
  { id: 'd', name: 'Data', kind: 'table', rids: [[1, 2]], steps: [], columns: [{ id: 'a', name: 'A', type: 'text' }, { id: 'n', name: 'N', type: 'number', validate: { kind: 'number', min: 0, max: 100, on: 'reject' } }, { id: 'w', name: 'When', type: 'date' }], data: { a: { enc: 'raw', v: ['p', 'q'] }, n: { enc: 'raw', v: [1, 2] }, w: { enc: 'raw', v: [null, null] } } }] })
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH }), errors = []
try {
  const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1300, height: 850 }, permissions: ['clipboard-read', 'clipboard-write'] }); await ctx.routeWebSocket(/.*/, (ws) => ws.close()); await ctx.route('**/*', (r) => (/^(file|data|blob):/.test(r.request().url()) ? r.continue() : r.abort()))
  const open = async (d) => { const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (x) => x.accept().catch(() => {})); await p.goto(file(d)); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell[data-key="A1"]')); return p }
  const cell = (p, k) => p.locator(`.dg-cell[data-key="${k}"]`), wait = (p) => p.waitForTimeout(80), go = async (p, k, to) => { await cell(p, k).click(); if (to) await cell(p, to).click({ modifiers: ['Shift'] }); await wait(p) }
  const sheet = (p, i = 0) => p.evaluate((i) => window.bento.doc.sheets[i], i), at = async (p, k) => (await sheet(p)).cells[k] ?? null, bar = (p) => p.locator('.dx-fx-input'), tall = (p, k) => cell(p, k).evaluate((e) => Math.round(e.getBoundingClientRect().height))
  const paste = async (p, text) => { await p.evaluate((x) => navigator.clipboard.writeText(x), text); await p.keyboard.press('ControlOrMeta+v') }
  const key = async (p, ...l) => { for (const k of l) await p.keyboard.press(k); await wait(p) }, tab = async (p, name) => { await p.locator('.dx-tab', { hasText: name }).first().click(); await wait(p) }

  console.log('several lines in one cell')
  {
    const p = await open(book('lines'))
    await go(p, 'E3'); await p.keyboard.type('one'); await key(p, 'Alt+Enter'); await p.keyboard.type('two'); await key(p, 'Alt+Enter'); await key(p, 'Backspace'); await key(p, 'Enter')
    eq([await at(p, 'E3'), await tall(p, 'E3') >= 40, await cell(p, 'E3').innerText()], [{ v: 'one\ntwo', wrap: true }, true, 'one\ntwo'], 'Alt+Enter begins a new line, a line taken back is gone, and the row is as tall as both')
    await key(p, 'ControlOrMeta+z'); eq([await at(p, 'E3'), await tall(p, 'E3') < 30], [null, true], 'one undo takes back the text and the height')
    await go(p, 'E3'); await p.keyboard.type('abcd'); await key(p, 'ArrowLeft', 'ArrowLeft', 'Alt+Enter'); await p.keyboard.type('x'); await key(p, 'Enter'); eq((await at(p, 'E3')).v, 'ab\nxcd', 'in the middle of a text, at the caret')
    await go(p, 'B1'); eq(await bar(p).inputValue(), 'first\nsecond', 'the bar holds both lines')
    await bar(p).click(); await key(p, 'ControlOrMeta+End'); await p.keyboard.type('!'); await key(p, 'Enter'); eq((await at(p, 'B1')).v, 'first\nsecond!', 'a letter more in the bar, and the line break is still there')
    await bar(p).click(); await key(p, 'ControlOrMeta+End', 'Alt+Enter'); await p.keyboard.type('third'); await key(p, 'Enter'); eq((await at(p, 'B1')).v, 'first\nsecond!\nthird', 'Alt+Enter in the bar')
    await go(p, 'B2'); await bar(p).click(); await p.keyboard.type('typed '); await paste(p, 'p1\np2'); await wait(p); eq([await bar(p).inputValue(), await at(p, 'B2'), await at(p, 'B3')], ['typed p1\np2', null, null], 'what is pasted in the bar goes into the bar, not over the cells'); await key(p, 'Escape')
    await go(p, 'A20'); await p.keyboard.type('a'); await key(p, 'Alt+Enter'); await p.keyboard.type('b'); await key(p, 'Enter'); eq([(await at(p, 'A20')).v, (await sheet(p)).rows['20']], ['a\nb', 24], 'a height that somebody has set stays')
    await go(p, 'F1'); await p.keyboard.type('=SUM(A1,'); await key(p, 'Alt+Enter'); await p.keyboard.type('2)'); await key(p, 'Enter'); eq([await at(p, 'F1'), await cell(p, 'F1').innerText()], [{ f: '=SUM(A1,\n2)' }, '7'], 'a formula in two lines works')
    await go(p, 'A8'); await key(p, 'F2', 'End', 'Alt+Enter'); await p.keyboard.type('more'); await key(p, 'Enter'); eq((await sheet(p, 1)).data.a.v[0], 'x\nmore', 'in a table on the sheet')
    await go(p, 'A7'); await key(p, 'F2', 'End', 'Alt+Enter'); await p.keyboard.type('B'); await key(p, 'Enter'); eq((await sheet(p, 1)).columns[0].name, 'AB', 'a heading is one line')
    await tab(p, 'Data'); await p.locator('.dg-cell[data-ci="0"]:not(.dg-h)').first().click(); await p.keyboard.type('l1'); await key(p, 'Alt+Enter'); await p.keyboard.type('l2'); await key(p, 'Enter'); eq((await sheet(p, 2)).data.a.v[0], 'l1\nl2', 'in a dataset')
    await p.close()
  }

  console.log('formats, lines, rows, and again')
  {
    const p = await open(book('looks')), shows = async (k, press) => { await go(p, k); await key(p, press); return [(await at(p, k)).format ?? null, await cell(p, k).innerText()] }
    eq([await shows('A2', 'ControlOrMeta+Shift+Digit1'), await shows('A2', 'ControlOrMeta+Shift+Digit4'), await shows('A2', 'ControlOrMeta+Shift+Digit5'), await shows('A2', 'ControlOrMeta+Shift+Digit6'), await shows('A2', 'ControlOrMeta+Shift+Digit2'), await shows('A2', 'ControlOrMeta+Shift+Backquote')],
      [['#,##0.00', '1,234.50'], ['$#,##0.00', '$1,234.50'], ['0%', '123450%'], ['0.00E+00', '1.23E+03'], ['h:mm AM/PM', '12:00 PM'], [null, '1234.5']], 'Ctrl+Shift+1, 4, 5, 6, 2 and none')
    eq(await shows('C2', 'ControlOrMeta+Shift+Digit3'), ['d-mmm-yy', '2-Jan-26'], 'Ctrl+Shift+3, a date')
    await go(p, 'H8'); await p.keyboard.type('46000'); await key(p, 'Enter'); eq([await shows('H8', 'ControlOrMeta+Shift+Digit3'), (await at(p, 'H8')).v], [['d-mmm-yy', '9-Dec-25'], 46000], '…and a number is shown as the day it is in Excel, and stays the number')
    await go(p, 'E2', 'F3'); await key(p, 'ControlOrMeta+Shift+Digit7'); eq([await at(p, 'E2'), await at(p, 'F2'), await at(p, 'E3'), await at(p, 'F3')].map((c) => c.border.split('').sort().join('')), ['lt', 'rt', 'bl', 'br'], 'Ctrl+Shift+7: around the selection, not around each cell')
    await go(p, 'A1'); await key(p, 'ControlOrMeta+b'); await go(p, 'A2'); await key(p, 'F4'); eq((await at(p, 'A2')).bold, true, 'F4: bold here too'); await key(p, 'F4'); eq((await at(p, 'A2')).bold, true, '…and it does not go off again')
    await go(p, 'A1'); await key(p, 'ControlOrMeta+Shift+Digit5'); await go(p, 'A2'); await key(p, 'F4'); eq((await at(p, 'A2')).format, '0%', 'F4: the last format')
    await go(p, 'E5'); await p.keyboard.type('5'); await key(p, 'Enter'); await go(p, 'E5'); await key(p, 'F4'); eq(await at(p, 'E5'), { v: 5 }, 'after something was typed there is nothing to repeat')
    await go(p, 'E6'); await p.keyboard.type('5%'); await key(p, 'Enter'); await go(p, 'E5'); await key(p, 'F4'); eq(await at(p, 'E5'), { v: 5 }, 'nor the format that came with what was typed')
    await go(p, 'G5', 'G6'); await p.keyboard.type('5%'); await key(p, 'ControlOrMeta+Enter'); await go(p, 'E5'); await key(p, 'F4'); await go(p, 'G7'); await paste(p, '5%'); await wait(p); await go(p, 'E5'); await key(p, 'F4'); eq([await at(p, 'E5'), (await at(p, 'G6')).format, (await at(p, 'G7')).format], [{ v: 5 }, '0%', '0%'], '…into several cells, or pasted')
    await go(p, 'A4', 'A5'); await key(p, 'Control+Digit9'); eq((await sheet(p)).rowOutline?.hidden, [[3, 4]], 'Ctrl+9 hides the rows'); await go(p, 'A3', 'A6'); await key(p, 'Control+Shift+Digit9'); eq((await sheet(p)).rowOutline?.hidden ?? null, null, 'Ctrl+Shift+9 shows them')
    await tab(p, 'Data'); await p.locator('.dg-cell[data-ci="1"]:not(.dg-h)').first().click(); await key(p, 'ControlOrMeta+Shift+Digit1'); eq((await sheet(p, 2)).cells, { 'n:1': { format: '#,##0.00' } }, 'in a dataset, for the cell'); await key(p, 'ControlOrMeta+Shift+Digit3'); eq((await sheet(p, 2)).cells, { 'n:1': { format: '#,##0.00' } }, '…and no date for a column of numbers')
    await p.close()
  }

  console.log('a row put in, once more')
  {
    const p = await open(book('rows'))
    await p.locator('.dg-row .dg-gutter', { hasText: /^2$/ }).first().click({ button: 'right' }); await p.locator('.dx-pop [data-a="row-above"]').click(); await wait(p); eq((await at(p, 'A3'))?.v, 1234.5, 'a row put in from the menu')
    await go(p, 'A1'); await key(p, 'F4'); eq((await at(p, 'A2'))?.v, 5, 'F4 puts in another, above this one')
    const n = async () => JSON.stringify((await sheet(p)).cells); await go(p, 'A9'); await key(p, 'Control+Digit9'); const was = await n(); await go(p, 'A2'); await key(p, 'F4'); eq(await n(), was, 'after a row was hidden F4 puts in none'); await go(p, 'A1'); await key(p, 'ControlOrMeta+b', 'ControlOrMeta+z'); const now = await n(); await go(p, 'A2'); await key(p, 'F4'); eq(await n(), now, 'nor does it do again what was undone')
    await p.close()
  }

  console.log('days as they are typed')
  {
    const p = await open(book('days')), type = async (k, text) => { await go(p, k); await p.keyboard.type(text); await key(p, 'Enter'); return at(p, k) }, strip = () => p.evaluate(() => { const f = document.querySelector('.dx-findings'); return f && !f.hidden ? [f.innerText.split('\n')[1] ?? f.innerText, [...f.querySelectorAll('.dx-f-act')].map((b) => b.textContent)] : null })
    eq([await type('E1', '4-Mar-2026'), await type('E2', 'Jan-26'), await type('E3', 'Mar 4'), await type('E4', '26:30'), await type('E5', '26:30:15'), await cell(p, 'E4').innerText()], [{ v: '2026-03-04', format: 'yyyy-mm-dd' }, { v: 'Jan-26' }, { v: 'Mar 4' }, { v: 26.5 / 24, format: '[h]:mm' }, { v: (26.5 * 3600 + 15) / 86400, format: '[h]:mm:ss' }, '26:30'], 'a month by its name is a day; Jan-26 and Mar 4 are text; 26:30 is hours'); eq(await strip(), null, 'and nothing is said about those')
    eq(await type('F1', '3/4/2026'), { v: '3/4/2026' }, '3/4/2026 stays text'); eq((await strip())?.[1], ['Day first: Apr 3, 2026', 'Month first: Mar 4, 2026'], '…and that is said, with both days on a button')
    const saved = await p.evaluate(() => JSON.stringify(window.bento.doc))
    await cell(p, 'A2').click({ button: 'right' }); await key(p, 'Escape'); await p.locator('.dx-f-act').first().click(); await wait(p); eq([await at(p, 'F1'), await strip()], [{ v: '2026-04-03', format: 'yyyy-mm-dd' }, null], 'a button makes it that day')
    eq([await type('F2', '5/6/2026'), await type('F3', '25/12/26'), await type('F4', '12/25/2026'), await type('F5', '5/6/2026 9:30'), await strip()], [{ v: '2026-06-05', format: 'yyyy-mm-dd' }, { v: '2026-12-25', format: 'yyyy-mm-dd' }, { v: '12/25/2026' }, { v: '2026-06-05 09:30', format: 'yyyy-mm-dd hh:mm' }, null], 'what is typed after it is read that way; no day in that order is text')
    eq([saved.includes('dmy'), (await p.evaluate(() => JSON.stringify(window.bento.doc))).includes('dmy')], [false, false], 'the workbook does not say so')
    await tab(p, 'Data'); await p.locator('.dg-cell[data-ci="2"]:not(.dg-h)').first().click(); await p.keyboard.type('7/6/2026'); await key(p, 'Enter'); eq((await sheet(p, 2)).data.w.v[0], '2026-06-07', 'in a column of days too')
    await p.close()
    const q = await open(book('days2')); await go(q, 'F1'); await q.keyboard.type('25/12/2026'); await key(q, 'Enter'); eq([await at(q, 'F1'), await q.locator('.dx-f-act').allTextContents()], [{ v: '25/12/2026' }, ['Day first: Dec 25, 2026', 'Month first']], '25/12/2026 is treated like the others')
    await go(q, 'F2'); await q.keyboard.type('3/4/2026'); await key(q, 'Enter'); await q.locator('.dx-f-act').nth(1).click(); await wait(q); eq([await at(q, 'F1'), await at(q, 'F2')], [{ v: '25/12/2026' }, { v: '3/4/2026' }], 'a button is about the cell it named'); await q.keyboard.press('ControlOrMeta+z'); await go(q, 'F3'); await q.keyboard.type('3/4/2026'); await key(q, 'Enter'); eq((await at(q, 'F3')).v, '2026-03-04', 'the month first')
    await go(q, 'F4'); await q.evaluate(() => { const d = new DataTransfer(); d.setData('text/plain', '3/4/2026'); document.querySelector('.dg-cursor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })) }); await wait(q); eq((await at(q, 'F4'))?.v, '3/4/2026', 'what is pasted is not read by it')
    await q.close()
  }

  console.log('what a table makes of it')
  {
    const p = await open(book('tables')), v = async (i, c) => (await sheet(p, i)).data[c].v
    for (const [text, want] of [['25:00', '25:00'], ['4-Mar-2026', '4-Mar-2026'], ['5%', '5%']]) { await go(p, 'A8', 'A9'); await p.keyboard.type(text); await key(p, 'ControlOrMeta+Enter'); eq(await v(1, 'a'), [want, want], `${text} with Ctrl+Enter in a column of text is that text`) }
    await go(p, 'A9', 'A10'); await p.keyboard.type('25:00'); await key(p, 'ControlOrMeta+Enter'); eq(await v(1, 'a'), ['5%', '25:00', '25:00'], '…also in the row that it adds below')
    await p.evaluate(() => window.bento.commit({ op: 'setColumn', sheet: 'd', col: 'w', patch: { validate: { kind: 'date', min: '2026-04-01', max: '2026-04-30', on: 'reject' } } })); await tab(p, 'Data')
    const when = (n) => p.locator('.dg-cell[data-ci="2"]:not(.dg-h)').nth(n).click(); await when(0); await p.keyboard.type('3/4/2026'); await key(p, 'Enter', 'Escape'); await tab(p, 'Sheet'); await go(p, 'H1'); await p.keyboard.type('3/4/2026'); await key(p, 'Enter'); await p.locator('.dx-f-act').first().click(); await wait(p)
    await tab(p, 'Data'); await when(2); await bar(p).click(); await p.keyboard.type('3/4/2026'); await key(p, 'Enter'); eq((await v(2, 'w'))[2], '2026-04-03', 'a rule of the column is asked about the day that is meant, in the new row by the bar too')
    await p.close()
  }

  console.log('the new row of a dataset')
  {
    const p = await open(book('row')); await tab(p, 'Data'); const rows = async () => (await sheet(p, 2)).rids.reduce((a, [, n]) => a + n, 0), last = (ci) => p.locator(`.dg-cell[data-ci="${ci}"]:not(.dg-h)`), below = async (ci) => { await last(ci).nth(await rows()).click(); await wait(p) }
    await below(0); await p.keyboard.type('new'); await key(p, 'Enter'); eq([await rows(), (await sheet(p, 2)).data.a.v[2]], [3, 'new'], 'typed below the last row, it is a row'); await key(p, 'ControlOrMeta+z'); eq(await rows(), 2, 'one undo takes back both'); await key(p, 'ControlOrMeta+Shift+z'); eq([await rows(), (await sheet(p, 2)).data.a.v[2]], [3, 'new'], '…and one redo brings both')
    await below(0); await p.keyboard.type('x'); await key(p, 'Escape'); eq(await rows(), 3, 'Escape leaves no empty row')
    await below(1); await p.keyboard.type('500'); await key(p, 'Enter'); await key(p, 'Escape'); eq(await rows(), 3, 'nor does a value that is refused')
    await below(0); await bar(p).click(); await p.keyboard.type('by the bar'); await key(p, 'Enter'); eq(await rows(), 4, 'by the bar'); await key(p, 'ControlOrMeta+z'); eq(await rows(), 3, 'one undo there too')
    await p.close()
  }

  console.log('find and replace, a function, and the browser’s own')
  {
    const p = await open(book('find'))
    await go(p, 'E5'); await key(p, 'Control+h'); eq([await p.locator('.dx-find-rep').isVisible(), await p.evaluate(() => document.activeElement.className)], [true, 'dx-find-q'], 'Ctrl+H opens both fields'); await key(p, 'Escape')
    await go(p, 'E5'); await key(p, 'Shift+F3'); await p.keyboard.type('MAX(A1:A2)'); await key(p, 'Enter'); await wait(p); eq([await at(p, 'E5'), await cell(p, 'E5').innerText()], [{ f: '=MAX(A1:A2)' }, '1234.5'], 'Shift+F3: a formula for the cell')
    await go(p, 'E6'); await p.keyboard.type('=RAND()'); await key(p, 'Enter'); const one = await cell(p, 'E6').innerText(); await key(p, 'F9'); const two = await cell(p, 'E6').innerText(); eq([one !== two, typeof (await p.evaluate(() => window.bento.doc.rand))], [true, 'number'], 'F9 gives another random number'); await key(p, 'ControlOrMeta+z'); eq(await cell(p, 'E6').innerText(), one, '…and undo the one from before')
    const left = await p.evaluate(() => [{ key: 'F5', code: 'F5' }, { key: '0', code: 'Digit0', ctrlKey: true }, { key: '-', code: 'Minus', ctrlKey: true }, { key: '=', code: 'Equal', ctrlKey: true }, { key: '+', code: 'Equal', ctrlKey: true, shiftKey: true }, { key: '9', code: 'Digit9', metaKey: true }].map((k) => document.querySelector('.dg-cursor').dispatchEvent(new KeyboardEvent('keydown', { ...k, bubbles: true, cancelable: true }))))
    eq(left, [true, true, true, true, true, true], 'F5, and the keys of the zoom, are left to the browser')
    await p.close()
  }
  eq(errors, [], 'no page errors')
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
