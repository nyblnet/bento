#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A PIVOT STRAIGHT FROM CELLS in the built shell (dash/src/pivotcells.ts): made with the button, live, its range and headings in the
// panel, undo, a table that lies on the sheet, headings from somebody else, and 50,000 rows.
//
//   node scripts/test-dash-pivotcells-browser.mjs      (needs dash/dist-single)

import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const shell = readFileSync(process.env.DASH_SHELL ?? fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url)), 'utf8')
const BLOCK = /<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/
let checks = 0, failures = 0
const eq = (got, want, m) => { checks++; const [a, b] = [JSON.stringify(got), JSON.stringify(want)]; if (a !== b) { failures++; console.log(`  FAIL  ${m}\n        got  ${a}\n        want ${b}`) } else console.log(`  ok    ${m}`) }
const dir = mkdtempSync(join(tmpdir(), 'dash-pivotcells-'))
const file = (doc) => { const f = join(dir, `${doc.docId}.bento.html`); writeFileSync(f, shell.replace(BLOCK, () => `<script type="application/bento+json" id="bento-doc">\n${JSON.stringify(doc).replace(/</g, '\\u003c')}\n</script>`)); return `file://${f}` }
const cells = (l, top = 1) => Object.fromEntries(l.flatMap((row, r) => row.flatMap((v, c) => (v === null ? [] : [[`${'ABCDEFGH'[c]}${r + top}`, v && typeof v === 'object' ? v : { v }]]))))
const LIST = [['Region', 'Quarter', 'Amount'], ['North', 'Q1', 10], ['South', 'Q1', 20], ['North', 'Q2', 5], ['South', 'Q2', { f: '=C2*4' }]]
const book = (docId, c, ...more) => ({ format: 'bento/dash', version: 1, docId, title: 'Book', sheets: [{ id: 'g', name: 'Sheet', kind: 'canvas', cells: c }, ...more] })
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH }), errors = [], asked = []
try {
  const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1300, height: 850 } }); await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {}); await ctx.routeWebSocket(/.*/, (ws) => ws.close()); await ctx.route('**/*', (r) => { if (/^(file|data|blob):/.test(r.request().url())) return r.continue(); if (!/^https:\/\/bento\.page\/releases\//.test(r.request().url())) asked.push(r.request().url()); return r.abort() })
  const open = async (d) => { const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (x) => x.accept().catch(() => {})); await p.goto(file(d)); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell[data-key="A1"]')); await p.waitForTimeout(150); return p }
  const wait = (p) => p.waitForTimeout(260), go = async (p, k, to) => { await p.locator(`.dg-cell[data-key="${k}"]`).last().click({ position: { x: 5, y: 5 } }); if (to) await p.locator(`.dg-cell[data-key="${to}"]`).last().click({ modifiers: ['Shift'], position: { x: 5, y: 5 } }); await wait(p) }
  const tab = async (p, t) => { await p.locator('.dx-tab', { hasText: t }).first().click(); await wait(p) }, make = async (p) => { await p.evaluate(() => document.querySelector('[data-act="pivot"]').click()); await wait(p) }
  const table = (p) => p.evaluate(() => [...document.querySelectorAll('.dx-pivotview .dxp-table tbody tr')].map((r) => [...r.children].map((c) => c.textContent).join('|'))), pivot = (p) => p.evaluate(() => window.bento.doc.sheets.find((s) => s.kind === 'pivot')?.pivot ?? null), panel = (p) => p.locator('.dp-panel').first().innerText()
  const field = (p, t) => p.locator('.dp-row').filter({ has: p.locator('label, .dp-label, span', { hasText: new RegExp(`^${t}$`) }) }).locator('input').first()

  console.log('made, and live')
  {
    const p = await open(book('made', cells(LIST))); await go(p, 'B3'); eq(await p.evaluate(() => document.querySelector('[data-act="pivot"]').disabled), false, 'the button is there on a spreadsheet'); await make(p)
    eq(await table(p), ['North|10|5|15', 'South|20|40|60', 'Grand total|30|45|75'], 'from one cell of a list: all of it, with the results of its formulas')
    const v = await pivot(p); eq([v.cells, v.from, JSON.stringify(v).length < 300], [{ ref: 'A1:C5', cols: { c1: 'A:A', c2: 'B:B', c3: 'C:C' } }, 'g', true], 'in the file are the range and the fields, and no copy of the data'); eq((await p.locator('.dx-pivotview-src').innerText()).trim(), 'from Sheet!A1:C5', 'and it says where it is from')
    await tab(p, 'Sheet'); await go(p, 'C2'); await p.keyboard.type('100'); await p.keyboard.press('Enter'); await wait(p); await p.locator('.dx-tab').nth(1).click(); await wait(p); eq(await table(p), ['North|100|5|105', 'South|20|400|420', 'Grand total|120|405|525'], 'a number is changed in a cell: the pivot has it, and what follows from it')
    await p.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { C3: { v: 21 } } })); await wait(p); eq((await table(p))[2], 'Grand total|121|405|526', '…also while the pivot is on the screen')
    await p.evaluate(() => { window.bento.commit({ op: 'shiftCanvas', sheet: 'g', axis: 'col', at: 1, count: 1 }); window.bento.commit({ op: 'shiftCanvas', sheet: 'g', axis: 'row', at: 0, count: 3 }) }); await wait(p); eq([(await table(p))[2], (await pivot(p)).cells.ref], ['Grand total|121|405|526', 'A4:D8'], 'rows and columns put in: the same numbers')
    await p.locator('.dpf-field').filter({ hasText: 'Quarter' }).locator('input').click(); await wait(p); eq(await table(p), ['North|105', 'South|421', 'Grand total|526'], 'a field taken out in the panel'); await p.evaluate(() => document.activeElement?.blur()); await p.keyboard.press('ControlOrMeta+z'); await wait(p); eq((await table(p))[2], 'Grand total|121|405|526', 'one undo'); await p.close()
  }

  console.log('range and headings')
  {
    const p = await open(book('range', { ...cells(LIST), A6: { v: 'East' }, B6: { v: 'Q1' }, C6: { v: 7 } })); await go(p, 'A1', 'C5'); await make(p); eq([(await pivot(p)).cells.ref, (await table(p)).length], ['A1:C5', 3], 'a range that is selected is taken as it is')
    const set = async (v) => { const i = field(p, 'Cells'); await i.fill(v); await i.press('Enter'); await wait(p) }; await set('a:c'); eq([(await pivot(p)).cells.ref, (await table(p))[2]], ['A:C', 'East|7||7'], 'whole columns: what is added below is in it'); await set('nowhere'); eq([(await pivot(p)).cells.ref, /no range/.test(await panel(p))], ['A:C', true], 'what is no range is said'); await set('A1:C6')
    const head = field(p, 'The first row holds the column names'); await head.click(); await wait(p); eq([(await pivot(p)).cells.head, /Column A/.test(await panel(p)), (await table(p)).some((r) => /^Region/.test(r))], [false, true, true], 'without headings the columns go by their letters, and the first row counts'); await field(p, 'The first row holds the column names').click(); await wait(p); eq((await pivot(p)).cells.head ?? null, null, 'and with them again')
    await tab(p, 'Sheet'); await go(p, 'H9'); await make(p); eq([await p.evaluate(() => window.bento.doc.sheets.length), /nothing in these cells/.test(await p.locator('body').innerText())], [2, true], 'an empty place: said, and nothing is made')
    await p.evaluate(() => window.bento.commit({ op: 'shiftCanvas', sheet: 'g', axis: 'row', at: 0, count: -6 })); await p.locator('.dx-tab').nth(1).click(); await wait(p); eq(/not there any more/.test(await p.locator('.dx-pivotview').innerText()), true, 'all its rows are deleted: said'); await p.close()
  }

  {
    const p = await open(book('letters', cells(LIST))), head = (i) => p.locator(`.dg-h[data-ci="${i}"]`).first(); await head(0).click({ position: { x: 20, y: 6 } }); await head(2).click({ position: { x: 20, y: 6 }, modifiers: ['Shift'] }); await wait(p); await make(p); eq([(await pivot(p)).cells.ref, (await table(p))[2]], ['A:C', 'Grand total|30|45|75'], 'columns picked by their letters are whole columns'); await p.close()
  }

  {
    const years = await open(book('years', cells([['Region', 2024, 2025], ['North', 1, 2], ['South', 3, 4], ['North', 5, 6]]))); await go(years, 'A2'); await make(years); eq([(await pivot(years)).cells.head ?? null, (await table(years)).at(-1)], [null, 'Grand total|9'], 'years are headings'); await years.close()
    const time = await open(book('time', { A1: { v: 'June' }, ...cells([['Who', 'Hours', 'Note'], ...Array.from({ length: 10 }, (_, i) => [i % 2 ? 'Ann' : 'Bo', i < 4 ? { v: '08:30', format: 'hh:mm' } : { f: '=TIME(17,0,0)-TIME(8,30,0)', format: 'h:mm' }, `n${i}`])], 2) })); await go(time, 'A4'); await make(time); eq([await table(time), (await pivot(time)).cells.ref], [['Bo|42:30', 'Ann|42:30', 'Grand total|85:00'], 'A2:C12'], 'hours go on after 24, and a title above the headings is none of them')
    eq(/above the headings: row 1/.test(await time.locator('body').innerText()), true, '…and that it is left out is said')
    await time.locator('.dxp-table tbody tr').first().locator('td').first().click(); await wait(time); eq(await time.locator('.dxp-drill tbody tr td:first-child').allTextContents(), ['3', '5', '7', '9', '11'], 'the list behind a number names the rows of the sheet'); await time.close()
    const spill = await open(book('spill', { ...cells([['k', 'n'], ['a', 1], ['b', 2], ['a', 3]]), E1: { v: 'k' }, F1: { v: 'n' }, E2: { f: '=A2:B4' } })); await go(spill, 'E3'); await make(spill); eq((await table(spill)).at(-1), 'Grand total|6', 'a list that a formula fills'); await spill.close()
    const p = await open(book('along', cells([['Region', 'Share', 'Day'], ['North', 0.075, '2026-01-05'], ['South', 0.5, 'tbd'], ['North', 0.075, '2026-02-05']]).A1 ? cells([['Region', { v: 'Share' }, 'Day'], ['North', { v: 0.075, format: '0.0%' }, '2026-01-05'], ['South', { v: 0.5, format: '0.0%' }, 'tbd'], ['North', { v: 0.075, format: '0.0%' }, '2026-02-05']]) : {}))
    await go(p, 'A2'); await make(p); await p.evaluate(() => { const s = window.bento.doc.sheets.find((x) => x.kind === 'pivot'); window.bento.commit({ op: 'setSheetProps', sheet: s.id, props: { pivot: { ...s.pivot, rows: ['b', 'd'], cols: [], values: [{ col: 'a', fn: 'count' }], fieldOpts: { d: { group: ['months'] } }, cells: { ref: 'A1:C4', cols: { a: 'A:A', b: 'B:B', d: 'C:C' } } } } }) }); await wait(p)
    eq([(await table(p))[0].startsWith('7.5%|'), await p.locator('.dpf-group-lv input').count()], [true, 4], 'a number is called what its cell shows, and days with a word among them can still be grouped')
    await tab(p, 'Sheet'); await go(p, 'A1', 'C4'); await p.keyboard.press('ControlOrMeta+x'); await go(p, 'E6'); await p.keyboard.press('ControlOrMeta+v'); await wait(p); eq((await pivot(p)).cells, { ref: 'E6:G9', cols: { a: 'E:E', b: 'F:F', d: 'G:G' } }, 'the list is cut and pasted elsewhere: the pivot goes along'); await go(p, 'A1'); await p.keyboard.press('ControlOrMeta+z'); await wait(p); eq((await pivot(p)).cells.ref, 'A1:C4', '…and comes back with it')
    await p.locator('.dx-tab').nth(1).click(); await wait(p); const i = field(p, 'Cells'); await i.fill('Sheet!A1:C3'); await i.press('Enter'); await wait(p); eq((await pivot(p)).cells.ref, 'A1:C3', 'with the name of the sheet, as the title has it'); await p.close()
  }

  {
    const p = await open(book('tabled', cells(LIST))); await go(p, 'A2'); await make(p); const was = await table(p); await tab(p, 'Sheet'); await go(p, 'A2'); await p.evaluate(() => window.bento.formatAsTable({ range: 'A1:C5', freeze: true })); await wait(p)
    const t = await p.evaluate(() => window.bento.doc.sheets.find((s) => s.kind === 'table')?.id); await p.locator('.dx-tab').last().click(); await wait(p); eq([(await pivot(p)).from === t, (await pivot(p)).cells ?? null, await table(p)], [true, null, was], 'the list becomes a table: the same pivot, from the table')
    await p.evaluate((t) => window.bento.convertToRange(t), t); await wait(p); eq([(await pivot(p)).from, (await pivot(p)).cells?.ref, await table(p)], ['g', 'A1:C5', was], '…and cells again: from those'); await p.close()
    const q = await open(book('busy', cells(LIST))); await go(q, 'A2'); await make(q); await q.evaluate(() => { let n = 0; window.busy = setInterval(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { C2: { v: 1000 + ++n } } }), 40) }); await q.waitForTimeout(1500); const seen = Number((await table(q))[0].split('|')[1]?.replace(/\D/g, '')); await q.evaluate(() => clearInterval(window.busy)); eq(seen > 1000, true, `while edits keep coming it is drawn too (${seen})`)
    await q.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { A1: { v: 'Zone' }, A6: { v: 'East' }, B6: { v: 'Q1' }, C6: { v: 1 } } })); await wait(q); await wait(q); eq(/Zone/.test(await panel(q)), true, 'the panel has the headings that are there now'); await q.close()
  }

  console.log('a table on the sheet, and headings from somebody else')
  {
    const placed = { id: 't', name: 'Deals', tableName: 'Deals', kind: 'table', rids: [[1, 2]], steps: [], placed: { on: 'g', r: 0, c: 4 }, columns: [{ id: 'k', name: 'Kind', type: 'text' }, { id: 'n', name: 'N', type: 'number' }], data: { k: { enc: 'raw', v: ['x', 'y'] }, n: { enc: 'raw', v: [1, 2] } } }
    const p = await open(book('table', cells(LIST), placed)); await go(p, 'E2'); await make(p); eq([(await pivot(p)).from, (await pivot(p)).cells ?? null], ['t', null], 'in a table that lies on the sheet: from that table'); await p.close()
    const X = '\'"></style><img src=https://example.com/x onerror="window.hit=1">'
    const q = await open(book('evil', cells([[X, 'Q', X], [X, X, 1], ['b', X, 2]]), { id: 'pv', name: X, kind: 'pivot', pivot: { from: 'g', rows: ['a'], cols: ['b', 'zz'], values: [{ col: 'c', fn: 'sum' }], filters: [{ col: X, pred: { op: 'isOneOf', values: [X] } }], cells: { ref: 'A1:C3', cols: { a: 'A:A', b: 'B:B', c: 'C:C', [X]: X, d: 5 } } } }, { id: 'p2', name: 'Two', kind: 'pivot', pivot: { from: 'g', rows: 'x', cells: { ref: X, cols: X } } }))
    for (const i of [1, 2]) { await q.locator('.dx-tab').nth(i).click(); await wait(q) } await q.locator('.dx-tab').nth(1).click(); await wait(q); eq([(await table(q)).length, await q.evaluate(() => [window.hit ?? 0, document.querySelectorAll('img[src*="example"]').length]), asked], [3, [0, 0], []], 'shown as text, and nothing is asked for'); await q.close()
  }

  console.log('out to Excel, as the values that are shown')
  {
    const at = (r) => `2026-0${1 + (r % 2)}-05`, l = [['Region', 'Day', 'Amount', 'Share'], ...[0, 1, 2, 3, 4].map((r) => ['NS'[r % 2], { v: at(r), format: 'yyyy-mm-dd' }, { v: 1000.5 * (r + 1), format: '#,##0.00' }, { v: r / 10, format: '0%' }])]
    const from = { from: 'g', rows: ['r'], cols: ['d'], values: [{ col: 'a', fn: 'sum' }, { col: 'a', fn: 'sum', showAs: { mode: 'pctGrand' } }], cells: { ref: 'A1:D6', cols: { r: 'A:A', d: 'B:B', a: 'C:C' } } }
    const p = await open(book('excel', cells(l), { id: 'pv', name: 'By region', kind: 'pivot', pivot: from }, { id: 'z', name: 'Last', kind: 'canvas', cells: { A1: { v: 'z' } } })); await tab(p, 'By region')
    const seen = await p.evaluate(() => [...document.querySelectorAll('.dx-pivotview .dxp-table tbody tr')].map((r) => [...r.children].map((c) => c.textContent)))
    await p.evaluate(() => document.querySelector('[data-act="export-xlsx"]').click()); await p.waitForTimeout(600); eq(/Pivots go out as the values they show now.*By region/.test(await p.locator('.dxl-card').innerText()), true, 'the list before the export says so')
    const [d] = await Promise.all([p.waitForEvent('download'), p.locator('.dxl-go').click()]), out = join(dir, 'out.xlsx'); await d.saveAs(out); if (process.env.KEEP) writeFileSync(process.env.KEEP, readFileSync(out))
    const q = await open(book('back', { A1: { v: 'x' } })), [ask] = await Promise.all([q.waitForEvent('filechooser'), q.evaluate(() => document.querySelector('[data-act="import-xlsx"]').click())]); await ask.setFiles(out); await q.waitForFunction(() => window.bento.doc.sheets.length === 4); await tab(q, 'By region')
    const s = await q.evaluate(() => { const x = window.bento.doc.sheets.find((y) => y.name === 'By region'); return { kinds: window.bento.doc.sheets.map((y) => `${y.name} ${y.kind}`).slice(2), day: x.cells?.B1 ?? null, frozen: x.frozen ?? null } })
    eq([s.kinds, s.day?.v, s.frozen], [['By region canvas', 'Last canvas'], '2026-01-05', { rows: 2, cols: 1 }], 'read again: a plain sheet at its place, a day is a day, and the headings stay in view')
    const shown = await q.evaluate((n) => Array.from({ length: n }, (_, r) => Array.from({ length: 7 }, (_, c) => document.querySelector(`.dg-cell[data-key="${'ABCDEFG'[c]}${r + 3}"]`)?.innerText.trim() ?? '')), seen.length); eq(shown, seen, 'and it shows what the pivot shows'); if (process.env.SHOT) await q.screenshot({ path: process.env.SHOT })
  }

  console.log('50,000 rows')
  {
    const many = { A1: { v: 'k' }, B1: { v: 'n' }, C1: { v: 'd' } }; for (let r = 2; r <= 50_001; r++) { many[`A${r}`] = { v: `g${r % 40}` }; many[`B${r}`] = { v: r }; many[`C${r}`] = { v: `x${r % 7}` } }
    const p = await open(book('many', many)); await go(p, 'A2'); const t = await p.evaluate(async () => { const t = performance.now(); document.querySelector('[data-act="pivot"]').click(); const a = performance.now() - t, u = performance.now(); window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { B2: { v: 5 } } }); return [Math.round(a), Math.round(performance.now() - u), document.querySelectorAll('.dxp-table tbody tr').length] }); eq([t[0] < 4000, t[1] < 2000, t[2]], [true, true, 41], `made in ${t[0]} ms, and an edit takes ${t[1]} ms`); await wait(p); await p.close()
  }
  eq(errors, [], 'no error in the page')
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
