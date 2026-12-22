#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// EVERY WORKBOOK OPENS. A file whose first tab is a pivot did not boot at all
// (dragging a pivot to the front and saving was enough), nor one with no
// sheets, or with a sheet kind this build does not know in front. And
// `bento.loadDoc` threw for any workbook without the sheet on screen.
//
//   npm run build:single --prefix dash && node scripts/test-dash-open-any-browser.mjs

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href
const BLOCK = /(<script type="application\/bento\+json" id="bento-doc">)([\s\S]*?)(<\/script>)/
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const table = (id, x = {}) => ({ id, name: id, kind: 'table', rids: [[1, 1]], columns: [{ id: 'a', name: 'A', type: 'text' }], data: { a: { enc: 'raw', v: ['hello'] } }, steps: [], ...x })
const grid = (id, x = {}) => ({ id, name: id, kind: 'canvas', cells: { A1: { v: 'hello' } }, ...x })
const pivot = (source) => ({ id: 'p', name: 'p', kind: 'pivot', pivot: { source, rows: [], cols: [], values: [] } })
const unknown = { id: 'u', name: 'u', kind: 'hologram', secret: 'kept' }
const book = (sheets, x = {}) => ({ format: 'bento/dash', version: 1, docId: `open-${Math.random()}`, title: 'Z', sheets, ...x })
/** name → [document, shows "hello", a blank sheet had to be added] */
const CASES = {
  'a spreadsheet': [book([grid('g')]), true],
  'a pivot as its first tab': [book([pivot('t'), table('t')]), true],
  'a kind this build does not know first': [book([unknown, grid('g')]), true],
  'a table placed on a grid after it': [book([table('t', { placed: { on: 'g', r: 1, c: 1 } }), grid('g')]), true],
  'a table placed on a grid that is gone': [book([table('t', { placed: { on: 'gone', r: 0, c: 0 } })]), true],
  'a dashboard, a story and a chart of sheets that are gone': [book([grid('g')], { views: [{ id: 'v', name: 'v', tiles: [{ id: 'x', kind: 'chart', sheet: 'gone' }] }], story: { steps: [{ id: 's', sheet: 'gone', title: 't' }] } }), true],
  'a null where a sheet should be': [book([null, grid('g')]), false],
  'a spreadsheet with no cells': [book([{ id: 'q', name: 'q', kind: 'canvas' }]), false],
  'a dataset with no columns': [book([{ id: 'q', name: 'q', kind: 'table' }]), false],
  'no sheets': [book([]), false, true],
  'only a pivot of a missing sheet': [book([pivot('gone')]), false, true],
  'only a kind this build does not know': [book([unknown]), false, true],
}

const dir = mkdtempSync(join(tmpdir(), 'dash-open-'))
const shell = readFileSync(fileURLToPath(SHELL), 'utf8')
if (!BLOCK.test(shell)) throw new Error('#bento-doc not found in the built shell')
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
const visit = async (url) => {
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route(/^https?:/, (r) => r.abort())
  await page.goto(url)
  return { page, errors }
}
const shows = (page) => page.evaluate(() => ({
  up: !!window.bento?.doc && document.querySelectorAll('.dg-cell').length > 0,
  hello: [...document.querySelectorAll('.dg-cell')].some((c) => c.textContent.trim() === 'hello'),
  sheets: (window.bento?.doc?.sheets ?? []).map((s) => s.id), note: document.body.innerText.includes('a blank one was added'),
  kept: JSON.stringify(window.bento?.doc?.sheets ?? '').includes('kept'),
}))
const check = (how, name, s, errors, [d, hello, added]) => {
  const all = d.sheets.filter(Boolean).every((x) => s.sheets.includes(x.id))
  ok(s.up && errors.length === 0 && all && (!hello || s.hello) && s.sheets.includes('sheet-blank') === !!added && (!JSON.stringify(d).includes('kept') || s.kept),
    `${how} ${name}${added ? ', with a blank sheet beside what it holds' : ''}${errors.length ? ` — ${errors[0]}` : ''}${s.up ? '' : ' — nothing drawn'}`)
}

try {
  console.log('opened as a file')
  for (const [name, c] of Object.entries(CASES)) {
    const file = join(dir, 'f.bento.html')
    writeFileSync(file, shell.replace(BLOCK, (_, a, _b, z) => a + JSON.stringify(c[0]).replace(/</g, '\\u003c') + z))
    const { page, errors } = await visit(pathToFileURL(file).href)
    await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell')).catch(() => {})
    const s = await shows(page)
    check('opens:', name, s, errors, c)
    if (c[2]) ok(s.note, '  and says so')
    await page.close()
  }

  console.log('loaded over an open workbook that has none of its sheets')
  for (const [name, c] of Object.entries(CASES)) {
    const { page, errors } = await visit(SHELL)
    await page.waitForSelector('.dg-cell')
    const r = await page.evaluate((j) => { try { return window.bento.loadDoc(j) } catch (e) { return String(e) } }, JSON.stringify(c[0]))
    await page.waitForTimeout(100)
    if (r !== true) errors.push(String(r))
    check('loads:', name, await shows(page), errors, c)
    await page.close()
  }
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
