#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// AN EXCEL WORKBOOK OF SEVERAL SHEETS, OPENED IN THE APP: a number typed on one sheet reaches
// the summary on another, what dash cannot work out or works out differently is marked and
// says why, and typing over it takes the mark away. The answers: test-dash-xlsx-live.ts.
//
//   node scripts/test-dash-xlsx-live-browser.mjs      (needs dash/dist-single)

import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { watchScreen } from './lib/dash-exact.mjs'

const require = createRequire(import.meta.url)
const { readZip, writeZip } = await import('../dash/src/zip.ts')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const shell = process.env.DASH_SHELL ?? fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url))
const model = (n) => fileURLToPath(new URL(`./fixtures/dash-models/${n}`, import.meta.url))
let checks = 0, failures = 0
const eq = (a, b, m) => { checks++; const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) failures++; console.log(`  ${x === y ? 'ok  ' : 'FAIL'}  ${m}${x === y ? '' : `: got ${x}, wanted ${y}`}`) }
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH })
await watchScreen(b)
const errors = []
try {
  const open = async (opts = {}) => {
    const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, locale: 'en-US', ...opts })
    await ctx.route(/^https?:/, (r) => r.abort()); await ctx.routeWebSocket(/.*/, (ws) => ws.close())
    const p = await ctx.newPage(); p.setDefaultTimeout(8000)
    p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept().catch(() => {}))
    await p.goto(pathToFileURL(shell).href); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-sizer .dg-cell')); return p
  }
  /** The file, dropped on the window. */
  const drop = async (p, file, bytes = readFileSync(file)) => {
    const n = await p.evaluate(() => window.bento.doc.sheets.length)
    await p.evaluate(([b64, name]) => {
      const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name))
      const el = document.querySelector('.dg-scroll')
      for (const type of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }))
    }, [Buffer.from(bytes).toString('base64'), file.split('/').pop()])
    await p.waitForFunction((n) => window.bento.doc.sheets.length > n, n); await p.waitForTimeout(150)
  }
  const tab = async (p, name) => { await p.locator('.dx-tab', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).first().click(); await p.waitForTimeout(80) }
  const cell = (p, k) => p.locator(`.dg-cell[data-key="${k}"]`)
  const type = async (p, k, x) => { await cell(p, k).click(); await p.keyboard.type(x, { delay: 25 }); await p.keyboard.press('Enter') }

  console.log('a budget of fourteen sheets')
  let p = await open(); await drop(p, model('budget.xlsx'))
  await tab(p, 'P&L Summary 2026')
  eq([await cell(p, 'B16').innerText(), await cell(p, 'B18').innerText()], ['91358', 'Dec'], 'opens with Excel’s numbers')
  await tab(p, 'Jan'); await type(p, 'B4', '100000'); await tab(p, 'P&L Summary 2026')
  eq([await cell(p, 'B16').innerText(), await cell(p, 'B18').innerText()], ['179358', 'Jan'], 'a number typed on Jan reaches the summary')
  await p.keyboard.press('Control+z'); eq(await cell(p, 'B16').innerText(), '91358', 'and undo takes it back there')
  eq(await p.locator('.dg-kept, .dg-differs').count(), 0, 'nothing is marked')
  await p.close()

  // (the same workbook with a function that dash does not have, in the place of the INDIRECT that it has now)
  const lacking = await (async () => {
    const files = [...await readZip(new Uint8Array(readFileSync(model('hours.xlsx'))))].map(([name, data]) => { const x = new TextDecoder().decode(data), y = x.replace(/INDIRECT\([^)]*\)\+1/, 'ERF(B2)+1'); return { name, data: x === y ? data : new TextEncoder().encode(y) } })
    return writeZip(files)
  })()

  console.log('what dash cannot work out')
  p = await open(); await drop(p, model('hours.xlsx')); await tab(p, 'Staff')
  eq([await cell(p, 'B7').innerText(), await p.locator('.dg-kept').count()], ['27', 0], 'INDIRECT is worked out, and nothing is marked')
  await p.close()
  p = await open(); await drop(p, 'hours.xlsx', lacking); await tab(p, 'Staff')
  eq([await cell(p, 'B7').innerText(), await cell(p, 'B7').getAttribute('title'), await p.locator('.dg-kept').count()], ['27', 'The value Excel calculated. dash does not work this formula out, so it does not change: =ERF(B2)+1', 1], 'keeps Excel’s value, marked, with its formula')
  eq(await p.evaluate(() => /ERF/.test(document.body.innerText)), true, 'and the import says so')
  await type(p, 'B7', '30'); eq([await cell(p, 'C7').innerText(), await p.locator('.dg-kept').count()], ['60', 0], 'typing over it takes the mark away, and what uses it follows')
  await p.close()

  console.log('what comes to something else')
  p = await open()
  await p.evaluate(() => window.bento.commit({ op: 'setSheet', id: 'zz', sheet: { id: 'zz', name: 'Marked', kind: 'canvas', cells: { A1: { v: 1 }, B1: { f: '=A1+1', xlsxF: '=A1+1', xlsxV: 3 } } } }))
  await tab(p, 'Marked')
  eq([await cell(p, 'B1').innerText(), await cell(p, 'B1').getAttribute('title'), await p.locator('.dg-differs').count()], ['2', 'Excel had 3 here.', 1], 'shows dash’s result, marked, with Excel’s')
  await type(p, 'B1', '=A1+2'); eq([await cell(p, 'B1').innerText(), await p.locator('.dg-differs').count()], ['3', 0], 'a new formula takes the mark away')
  await p.close()

  console.log('twice, and on a phone')
  p = await open(); await drop(p, model('loan.xlsx')); await drop(p, model('loan.xlsx'))
  eq(await p.evaluate(() => window.bento.doc.sheets.slice(-2).map((s) => s.name)), ['Bob\'s Loan (2)', 'Schedule (2)'], 'a second copy gets names of its own')
  await tab(p, 'Bob\'s Loan (2)'); const was = await cell(p, 'B6').innerText(), amount = (x) => Number(x.replace(/[$,]/g, '')); await type(p, 'B1', '480000')
  eq(Math.abs(amount(await cell(p, 'B6').innerText()) - 2 * amount(was)) < 0.05, true, 'and calculates from its own sheet'); await tab(p, 'Bob\'s Loan'); eq(await cell(p, 'B6').innerText(), was, '…while the first stays as it was')
  await p.close()
  p = await open({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true }); await drop(p, 'hours.xlsx', lacking); await tab(p, 'Staff')
  eq(await p.locator('.dg-kept').count(), 1, 'marked there too')
  await p.close()
  eq(errors, [], 'no page errors')
} finally { await b.close() }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
