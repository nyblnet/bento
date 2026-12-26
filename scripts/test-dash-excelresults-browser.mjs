#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// RIGHT NUMBERS, TYPED IN THE APP: what a person sees after typing the formulas Excel users
// type. The values themselves are test-dash-excel-docs.ts and test-dash-corrected.ts; here,
// times that add up to hours, a dataset cell typed over with a formula and everything that
// totals it, undo, and phone width.
//
//   node scripts/test-dash-excelresults-browser.mjs      (needs dash/dist-single)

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
const dir = mkdtempSync(join(tmpdir(), 'dash-xr-'))
let made = 0
const write = (sheets, x = {}) => { const f = join(dir, `${++made}.bento.html`); writeFileSync(f, shell.replace(BLOCK, (_, a, _b, c) => a + JSON.stringify({ format: 'bento/dash', version: 1, docId: `xr-${made}`, title: 'Results', sheets, ...x }).replace(/</g, '\\u003c') + c)); return pathToFileURL(f).href }
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH })
const errors = []
try {
  const open = async (url, opts = {}) => {
    const ctx = await b.newContext({ viewport: { width: 1300, height: 850 }, locale: 'en-US', ...opts })
    await ctx.route(/^https?:/, (r) => r.abort()); await ctx.routeWebSocket(/.*/, (ws) => ws.close())
    const p = await ctx.newPage(); p.setDefaultTimeout(6000)
    p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept().catch(() => {}))
    await p.goto(url); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-sizer .dg-cell')); return p
  }
  const cell = (p, k) => p.locator(`.dg-cell[data-key="${k}"]`)
  const type = async (p, k, text) => { await cell(p, k).click(); await p.keyboard.type(text); await p.keyboard.press('Enter') }
  const shown = (p, k) => cell(p, k).innerText()

  console.log('a timesheet')
  let p = await open(write([{ id: 'g', name: 'Sheet1', kind: 'canvas', cells: {} }]))
  for (const [k, v] of [['A1', '9:00'], ['B1', '17:24'], ['A2', '8:15'], ['B2', '18:45'], ['A3', '7:30'], ['B3', '19:00']]) await type(p, k, v)
  await type(p, 'C1', '=B1-A1'); await type(p, 'C2', '=B2-A2'); await type(p, 'C3', '=B3-A3'); await type(p, 'C4', '=SUM(C1:C3)')
  eq([await shown(p, 'C1'), await shown(p, 'C4')], ['8:24', '30:24'], 'hours worked, and their sum past a day')
  await type(p, 'D1', '=C4*24'); await type(p, 'D2', '=SUM(A1:A3)'); await type(p, 'D3', '=B1-A1-A3'); await type(p, 'D4', '=MAX(B1:B3)'); await type(p, 'D5', '=A1-B1'); await type(p, 'D6', '=MROUND(B1,"0:15")')
  eq([await shown(p, 'D1'), await shown(p, 'D2'), await shown(p, 'D3'), await shown(p, 'D4'), await shown(p, 'D5'), await shown(p, 'D6')], ['30.40', '24:45', '0:54', '19:00', '-8:24', '17:30'], 'as a number, a sum of times, three of them, the latest, a negative, a rounded one')
  eq(await p.evaluate(() => [window.bento.doc.sheets[0].cells.C1, window.bento.doc.sheets[0].cells.D1]), [{ f: '=B1-A1', format: '[h]:mm' }, { f: '=C4*24' }], 'the hours are a format of the cell, and a plain number has none')
  await cell(p, 'A1').click(); await cell(p, 'B2').click({ modifiers: ['Shift'] }); eq(await p.evaluate(() => document.querySelector('.dx-status-sum').textContent), 'Sum 53:24  ·  Avg 13:21  ·  Count 4  ·  Cells 4', 'times picked out are added up below')
  await cell(p, 'C4').click(); await p.keyboard.press('Control+z'); await p.keyboard.press('Control+z'); eq(await p.evaluate(() => !!window.bento.doc.sheets[0].cells.D6), false, 'one undo takes the formula and its format')
  await p.close()

  console.log('what Excel users type')
  p = await open(write([{ id: 'g', name: 'Sheet1', kind: 'canvas', cells: { A1: { v: 'Tomatoes' }, A2: { v: 'Oranges' }, A3: { v: 'Celery' }, B1: { v: 10 }, B2: { v: 20 }, B3: { v: 40 } } }]))
  const list = [['=MOD(-3,2)', '1'], ['=2^3^2', '64'], ['=SUMIF(A1:A3,"*es",B1:B3)', '30'], ['=ROUND(-2.5,0)', '-3'], ['=0.1+0.2=0.3', 'TRUE'], ['=IF(1/0,1,2)', '#DIV/0!'], ['=XLOOKUP(25,B1:B3,A1:A3,,-1)', 'Oranges'], ['=COUNTIF(B1:B3,"<>10")', '2'], ['=SUM(LARGE(B1:B3,{1,2}))', '60']]
  for (let i = 0; i < list.length; i++) await type(p, `D${i + 1}`, list[i][0])
  const got = []; for (let i = 0; i < list.length; i++) got.push(await shown(p, `D${i + 1}`))
  eq(got, list.map((x) => x[1]), list.map((x) => x[0]).join('  '))
  await p.close()

  console.log('a dataset cell typed over with a formula')
  const data = { id: 't', name: 'Data', kind: 'table', rids: [[1, 3]], nextRid: 4, steps: [], totals: { p: 'sum', z: 'sum' }, columns: [{ id: 'k', name: 'Kind', type: 'text' }, { id: 'p', name: 'Price', type: 'number' }, { id: 'z', name: 'Double', type: 'number', formula: 'Price * 2' }], data: { k: { enc: 'raw', v: ['a', 'b', 'a'] }, p: { enc: 'raw', v: [1, 2, 3] } } }
  const pivot = { id: 'pv', name: 'By kind', kind: 'pivot', pivot: { from: 't', rows: ['k'], cols: [], values: [{ col: 'p', fn: 'sum' }] } }
  p = await open(write([data, pivot]))
  const row = (n) => p.evaluate((i) => [...document.querySelectorAll(`.dg-row[data-row="${i}"] .dg-cell:not(.dg-gutter)`)].map((c) => c.innerText.trim()), n)
  await p.locator('.dg-row[data-row="1"] .dg-cell[data-col="p"]').click(); await p.keyboard.type('=B1*50'); await p.keyboard.press('Enter')
  eq(await row(1), ['b', '50', '100'], 'the cell, and the calculated column beside it')
  eq(await p.evaluate(() => [...document.querySelectorAll('.dg-tot')].map((e) => e.innerText.replace(/[^\d.]/g, '')).filter(Boolean)), ['54', '108'], 'the totals under them')
  await p.locator('.dx-tab', { hasText: 'By kind' }).click(); await p.waitForTimeout(250)
  const pv = await p.evaluate(() => document.querySelector('.dx-pivotview').innerText.replace(/\s+/g, ' '))
  eq([/\bb 50\b/.test(pv), /\b54\b/.test(pv)], [true, true], 'and a pivot of them')
  await p.close()

  console.log('on a phone')
  p = await open(write([{ id: 'g', name: 'Sheet1', kind: 'canvas', cells: { A1: { v: '09:00' }, B1: { v: '17:24' } } }]), { viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
  await cell(p, 'A3').tap(); await p.keyboard.type('=B1-A1'); await p.keyboard.press('Enter')
  eq(await shown(p, 'A3'), '8:24', 'the same answer')
  await p.close()
  eq(errors, [], 'no page errors')
} finally { await b.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
