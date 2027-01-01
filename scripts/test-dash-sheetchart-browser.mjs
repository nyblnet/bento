#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A CHART FROM A SPREADSHEET'S CELLS, BY HAND, IN THE BUILT APP: made in one press,
// moved, sized, edited, undone, printed, by mouse, keys and touch.
//
//   npm run build:single --prefix dash && node scripts/test-dash-sheetchart-browser.mjs
//
// The rules are scripts/test-dash-sheetchart.ts. NO NETWORK. Positions are measured on
// the page (getBoundingClientRect), never read back from a style. DASH_SHELL=<path>
// runs another build.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { watchScreen } from './lib/dash-exact.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const shell = readFileSync(process.env.DASH_SHELL ?? fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url)), 'utf8')
const BLOCK = /(<script type="application\/bento\+json" id="bento-doc">)([\s\S]*?)(<\/script>)/
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const near = (a, b, d = 3) => Math.abs(a - b) <= d
const dir = mkdtempSync(join(tmpdir(), 'dash-sc-'))
let made = 0
const write = (sheets, x = {}) => { const f = join(dir, `${++made}.bento.html`); writeFileSync(f, shell.replace(BLOCK, (_, a, _b, c) => a + JSON.stringify({ format: 'bento/dash', version: 1, docId: `sc-${made}`, title: 'Charts', sheets, ...x }).replace(/</g, '\\u003c') + c)); return pathToFileURL(f).href }
const grid = (x = {}) => {
  const cells = {}
  ;[['Month', 'Sales', 'Costs'], ['Jan', 100, 80], ['Feb', 137, 91], ['Mar', null, 95], ['Apr', 211, 99], ['May', 248, 120]].forEach((r, i) => r.forEach((v, j) => { if (v !== null) cells['ABC'[j] + (i + 1)] = { v } }))
  return { id: 'g', name: 'Sheet1', kind: 'canvas', cells, ...x }
}

const b = await chromium.launch({ executablePath: process.env.CHROME_PATH })
await watchScreen(b)
const errors = []
try {
  const open = async (url, opts = {}) => {
    const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true, ...opts })
    await ctx.route(/^https?:/, (r) => r.abort()); await ctx.routeWebSocket(/.*/, (ws) => ws.close())
    await ctx.addInitScript(() => { delete window.showSaveFilePicker })
    const p = await ctx.newPage(); p.setDefaultTimeout(6000)
    p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept().catch(() => {}))
    await p.goto(url); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-sizer .dg-cell')); return p
  }
  const act = (p, id) => p.evaluate((x) => document.querySelector(`[data-act="${x}"]`).click(), id)
  const pick = (p, k) => p.locator(`.dg-cell[data-key="${k}"]`).click()
  const charts = (p) => p.locator('.dx-sc')
  const parts = (p, i = 0) => p.evaluate((n) => { const s = window.bento.doc.sheets.find((x) => x.kind === 'canvas'), ids = Object.keys(s).filter((k) => k.startsWith('chart:')).map((k) => k.slice(6)); const id = ids[n]; return id ? { n: ids.length, look: s[`chart:${id}`], data: s[`chartData:${id}`], at: s[`chartAt:${id}`] } : { n: 0 } }, i)
  const bars = (p) => p.evaluate(() => [...document.querySelectorAll('.dx-sc svg rect[rx]')].filter((r) => r.__tip && +r.getAttribute('height') > 0).length)
  const boxOf = (p, i = 0) => charts(p).nth(i).boundingBox()

  console.log('one press')
  let p = await open(write([grid()]))
  await pick(p, 'B3')
  ok(await p.evaluate(() => !document.querySelector('[data-act="chart"]').disabled), 'the Chart button is on for a spreadsheet')
  await act(p, 'chart'); await charts(p).first().waitFor().catch(() => {})
  let c = await parts(p)
  ok(c.n === 1 && c.data.cats === 'A2:A6' && c.data.series.map((s) => s.values).join() === 'B2:B6,C2:C6', 'one cell picked: a chart of the block around it')
  ok(await bars(p) === 9, 'nine numbers, nine bars, and none for the empty cell')
  const cell = await p.locator('.dg-cell[data-key="C1"]').boundingBox(), bx = await boxOf(p)
  ok(bx.x >= cell.x + cell.width && near(bx.width, 480) && near(bx.height, 288), 'it sits beside the numbers and hides none of them')
  ok(/B1:C1/.test(await p.locator('.dp-right, .dx-body').last().textContent()) && await p.locator('.dce-head').isChecked() && await p.locator('.dce-labels').isChecked(), 'the panel says what was read as names and labels')

  console.log('the editor')
  await p.locator('.dce-type').selectOption('line')
  const line = await p.evaluate(() => { const l = [...document.querySelectorAll('.dx-sc path[fill="none"]')].map((x) => (x.getAttribute('d').match(/M/g) ?? []).length); return { l, dots: document.querySelectorAll('.dx-sc circle').length } })
  ok(line.l.join() === '2,1' && line.dots === 9, `a line has a gap where the cell is empty, and no point at zero (${JSON.stringify(line)})`)
  await p.locator('.dce-swap').click()
  c = await parts(p)
  ok(c.data.series.length === 5 && c.data.cats === 'B1:C1' && c.look.kind === 'line', 'Switch rows and columns')
  await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(100)
  ok((await parts(p)).data.series.length === 2, '…and undone')
  await p.locator('.dce-head').uncheck()
  c = await parts(p)
  ok(c.data.series[0].values === 'B1:B6' && !c.data.series[0].name, 'the first row can be read as numbers instead')
  await p.locator('.dce-range').fill('A1:B4'); await p.locator('.dce-range').press('Tab'); await p.waitForTimeout(100)
  c = await parts(p)
  ok(c.data.series.map((s) => s.values).join() === 'B2:B4' && await p.locator('.dx-sc-title').first().textContent() === 'Sales', 'another range can be typed; a single series is its name')
  await p.locator('.dce-range').fill('nonsense'); await p.locator('.dce-range').press('Tab'); await p.waitForTimeout(100)
  ok((await parts(p)).data.series[0].values === 'B2:B4', 'what is not a range changes nothing')
  await p.locator('.dce-title').fill('<img src=x onerror=alert(1)>'); await p.locator('.dce-title').press('Tab'); await p.waitForTimeout(100)
  ok(await p.locator('.dx-sc-title').first().textContent() === '<img src=x onerror=alert(1)>' && await p.locator('.dx-sc img').count() === 0, 'a title is text')

  console.log('it follows the cells')
  await p.locator('.dce-type').selectOption('bar')
  const tall = () => p.evaluate(() => Math.max(...[...document.querySelectorAll('.dx-sc svg rect[rx]')].map((r) => r.getBoundingClientRect().height)))
  const first = () => p.evaluate(() => document.querySelectorAll('.dx-sc svg rect[rx]')[0].getBoundingClientRect().height)
  const h0 = await first() / await tall()
  await pick(p, 'B2'); await p.keyboard.type('=B3*2'); await p.keyboard.press('Enter'); await p.waitForTimeout(150)
  ok(await first() / await tall() > h0 * 1.2, 'typing a formula into its cells moves its bars')
  ok(await p.evaluate(() => document.querySelector('.dx-sc-on') === null), 'a click in the cells lets go of the chart')

  console.log('mouse and keys')
  let was = await boxOf(p)
  await p.mouse.move(was.x + 60, was.y + 14); await p.mouse.down(); await p.mouse.move(was.x + 140, was.y + 75, { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(150)
  let now = await boxOf(p)
  ok(near(now.x - was.x, 80) && near(now.y - was.y, 61), `dragged, it moves as far as the mouse (${Math.round(now.x - was.x)}, ${Math.round(now.y - was.y)})`)
  was = now
  const se = await p.locator('.dx-sc-on [data-h="se"]').boundingBox()
  await p.mouse.move(se.x + 5, se.y + 5); await p.mouse.down(); await p.mouse.move(se.x - 95, se.y + 45, { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(150)
  now = await boxOf(p)
  ok(near(now.width - was.width, -100) && near(now.height - was.height, 40) && near(now.x, was.x), 'a corner sizes it, and the opposite corner stays')
  ok(await p.evaluate(() => { const r = document.querySelector('.dx-sc svg').getBoundingClientRect(), o = document.querySelector('.dx-sc').getBoundingClientRect(); return r.right <= o.right + 1 && r.bottom <= o.bottom + 1 }), 'the plot is drawn at the new size')
  await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(100)
  ok(near((await boxOf(p)).width, was.width), 'undo takes the sizing back')
  was = await boxOf(p); await charts(p).first().focus()
  await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Shift+ArrowRight'); await p.waitForTimeout(100)
  now = await boxOf(p)
  ok(near(now.x - was.x, 10) && near(now.y - was.y, 10) && near(now.width - was.width, 10), 'arrows move it, with Shift they size it')
  await p.keyboard.press('Escape')
  ok(await p.evaluate(() => !!document.activeElement.closest('.dg-scroll') && !document.activeElement.closest('.dx-sc')), 'Escape goes back to the cells')
  await p.keyboard.press('ControlOrMeta+Alt+5')
  ok(await p.evaluate(() => document.activeElement.classList.contains('dx-sc')), 'Ctrl+Alt+5 goes to the chart')
  const at = await p.evaluate(() => { const s = document.querySelector('.dg-scroll'); s.scrollTop = 300; return s.scrollTop }); await p.waitForTimeout(200)
  ok(at > 0 && await p.evaluate(() => document.activeElement.classList.contains('dx-sc') && !!document.querySelector('.dg-sizer .dx-sc')), 'scrolling keeps the chart, and its focus')
  await p.evaluate(() => { document.querySelector('.dg-scroll').scrollTop = 0 })

  await p.keyboard.type('x')
  ok(await p.evaluate(() => !window.bento.doc.sheets[0].cells.A2 || window.bento.doc.sheets[0].cells.A2.v === 'Jan') && !await p.locator('.dg-cell input, .dg-edit').count(), 'typing with a chart picked writes in no cell')

  console.log('more than one')
  await pick(p, 'A1'); await p.locator('.dg-cell[data-key="B6"]').click({ modifiers: ['Shift'] })
  await act(p, 'chart'); await p.waitForTimeout(200)
  ok(await charts(p).count() === 2, 'a second chart on the same sheet')
  await p.keyboard.press('Delete'); await p.waitForTimeout(150)
  ok(await charts(p).count() === 1 && (await p.evaluate(() => window.bento.doc.sheets[0].cells.A1?.v)) === 'Month', 'Delete removes the picked chart, not the cells')
  await p.keyboard.press('ControlOrMeta+z'); await p.waitForTimeout(150)
  ok(await charts(p).count() === 2, '…and undo brings it back')

  console.log('saved, printed, exported')
  const [d] = await Promise.all([p.waitForEvent('download'), p.keyboard.press('ControlOrMeta+s')]); const saved = readFileSync(await d.path(), 'utf8')
  const sf = join(dir, 'saved.html'); writeFileSync(sf, saved)
  const doc = JSON.parse(BLOCK.exec(saved)[2])
  ok(Object.keys(doc.sheets[0]).filter((k) => k.startsWith('chart')).length === 6 && !/"137"|\[137/.test(JSON.stringify(Object.entries(doc.sheets[0]).filter(([k]) => k.startsWith('chart')))), 'the file holds the charts and none of their numbers')
  let q = await open(pathToFileURL(sf).href); await charts(q).first().waitFor()
  ok(await charts(q).count() === 2 && await bars(q) > 5, 'opened again they are there')
  await q.evaluate(() => { window.print = () => { const x = document.getElementById('dx-print'); window.__printed = { n: x.querySelectorAll('.dxpr-chart svg').length, bars: x.querySelectorAll('.dxpr-chart svg rect[rx]').length, img: x.querySelectorAll('img').length, text: x.querySelector('.dxpr-chart-t')?.textContent, fits: [...x.querySelectorAll('.dxpr-chart')].every((c) => c.querySelector('svg').getBoundingClientRect().bottom <= c.getBoundingClientRect().bottom + 1) } } })
  await q.keyboard.press('ControlOrMeta+p'); await q.waitForTimeout(400)
  await q.evaluate(() => [...document.querySelectorAll('button')].filter((x) => x.offsetParent && x.textContent.trim() === 'Print').pop()?.click()); await q.waitForFunction(() => window.__printed).catch(() => {})
  const pr = await q.evaluate(() => window.__printed)
  ok(pr?.n >= 2 && pr.bars > 5 && pr.img === 0 && pr.fits, `they print, with their titles as text (${JSON.stringify(pr)})`)
  await q.keyboard.press('Escape')
  const [x] = await Promise.all([q.waitForEvent('download'), act(q, 'export-xlsx')])
  const xlsx = join(dir, 'out.xlsx'); writeFileSync(xlsx, readFileSync(await x.path()))
  ok(readFileSync(xlsx).includes('xl/charts/chart1_1.xml') && readFileSync(xlsx).includes('xl/drawings/drawing1.xml'), 'the .xlsx has them as Excel charts')
  await q.close()
  q = await open(write([{ id: 'e', name: 'Empty', kind: 'canvas', cells: {} }]))
  const [fc] = await Promise.all([q.waitForEvent('filechooser'), act(q, 'import-xlsx')]); await fc.setFiles(xlsx)
  await q.waitForFunction(() => window.bento.doc.sheets.some((s) => Object.keys(s).some((k) => k.startsWith('chart:')))).catch(() => {})
  await charts(q).first().waitFor().catch(() => {})
  ok(await charts(q).count() === 2 && await bars(q) > 5, 'an .xlsx with charts opens with charts')
  await q.close()

  console.log('locked')
  const chart = { 'chart:one': { kind: 'bar' }, 'chartData:one': { cats: 'A2:A6', series: [{ id: 's1', values: 'B2:B6', name: 'B1' }] }, 'chartAt:one': { r: 1, c: 4, dx: 0, dy: 0, w: 300, h: 200 } }
  q = await open(write([grid(chart)], { readonly: true })); await charts(q).first().waitFor().catch(() => {})
  was = await boxOf(q); await q.mouse.move(was.x + 50, was.y + 50); await q.mouse.down(); await q.mouse.move(was.x + 150, was.y + 90, { steps: 4 }); await q.mouse.up(); await q.keyboard.press('Delete'); await q.waitForTimeout(100)
  ok(await charts(q).count() === 1 && near((await boxOf(q)).x, was.x) && await bars(q) === 4, 'a view-only copy shows its charts, and they cannot be moved or deleted')
  await q.close()
  q = await open(write([grid({ ...chart, protect: {} })])); await charts(q).first().waitFor().catch(() => {})
  was = await boxOf(q); await q.mouse.move(was.x + 50, was.y + 12); await q.mouse.down(); await q.mouse.move(was.x + 150, was.y + 90, { steps: 4 }); await q.mouse.up(); await q.waitForTimeout(150)
  ok(near((await boxOf(q)).x, was.x) && (await parts(q)).at.c === 4, 'on a protected sheet a chart goes back to where it was')
  ok(await q.locator('.dx-about-back').count() === 1, '…and the app says why'); await q.keyboard.press('Escape')
  await pick(q, 'B3'); await act(q, 'chart'); await q.waitForTimeout(150)
  ok(await charts(q).count() === 1, '…and no new one is made'); await q.keyboard.press('Escape')
  await q.close()

  console.log('a table on the sheet')
  q = await open(write([grid(), { id: 't', name: 'Deals', kind: 'table', placed: { on: 'g', r: 8, c: 0 }, rids: [[1, 3]], nextRid: 4, steps: [], columns: [{ id: 'a', name: 'Region', type: 'text' }, { id: 'b', name: 'Value', type: 'number' }], data: { a: { enc: 'raw', v: ['N', 'S', 'E'] }, b: { enc: 'raw', v: [3, 4, 5] } } }]))
  await pick(q, 'B11'); await act(q, 'chart'); await charts(q).first().waitFor().catch(() => {})
  ok((await parts(q)).data?.table === 't' && await bars(q) === 3, 'a cell of a placed table: a chart of the table')
  await q.evaluate(() => window.bento.commit({ op: 'insertRows', sheet: 't', rids: [9], at: [3], values: { a: ['W'], b: [9] } })); await q.waitForTimeout(150)
  ok(await bars(q) === 4, 'a row added to the table is a bar more')
  await q.close()

  console.log('a dataset under a chart')
  const T = { id: 't', name: 'Data', kind: 'table', rids: [[1, 4]], nextRid: 5, steps: [], columns: [{ id: 'a', name: 'A', type: 'text' }, { id: 'b', name: 'B', type: 'number' }], data: { a: { enc: 'raw', v: ['x', 'y', 'z', 'Total'] }, b: { enc: 'raw', v: [1, 2, 3, 6] } } }
  q = await open(write([T, grid({ ...chart, 'chartData:one': { on: 't', cats: 'A1:A3', series: [{ id: 's1', values: 'B1:B3' }] } })]))
  await q.locator('.dg-row .dg-cell[role="gridcell"]').first().click({ button: 'right' }); await q.getByText('Delete row', { exact: true }).first().click().catch(() => {}); await q.waitForTimeout(150)
  ok((await parts(q)).data.series[0].values === 'B1:B2', 'a row deleted by the menu: the chart does not take in the total under it')
  await q.close()

  console.log('two tabs, a group, a French keyboard')
  q = await open(write([grid({ ...chart, rowOutline: { levels: [[1, 1, 1]], hidden: [[1, 1]] } }), { ...grid(chart), id: 'h', name: 'Copy' }])); await charts(q).first().click({ position: { x: 20, y: 12 } })
  ok(await q.evaluate(() => { const e = new KeyboardEvent('keydown', { code: 'Digit5', key: '[', ctrlKey: true, altKey: true, modifierAltGraph: true, bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return !e.defaultPrevented }), 'AltGr+5 is left to the keyboard')
  await q.evaluate(() => { window.print = () => { window.__n = document.querySelectorAll('#dx-print .dxpr-chart svg').length } })
  await q.keyboard.press('ControlOrMeta+p'); await q.waitForTimeout(400); await q.evaluate(() => [...document.querySelectorAll('button')].filter((x) => x.offsetParent && x.textContent.trim() === 'Print').pop()?.click()); await q.waitForFunction(() => window.__n !== undefined).catch(() => {})
  ok(await q.evaluate(() => window.__n) === 1, 'a chart whose first row is in a closed group prints')
  await q.keyboard.press('Escape'); await q.evaluate(() => [...document.querySelectorAll('.dx-tab')].find((x) => /Copy/.test(x.textContent)).click()); await q.waitForTimeout(250)
  ok(await charts(q).count() === 1 && await q.locator('.dx-sc-on').count() === 0, 'a copied tab has a chart of its own, and none is picked there')
  await q.close()

  console.log('a phone')
  q = await open(write([grid()]), { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true })
  await q.locator('.dg-cell[data-key="B3"]').tap(); await act(q, 'chart'); await charts(q).first().waitFor().catch(() => {})
  was = await boxOf(q)
  ok(was && was.width <= 390 && was.x >= 0 && was.x + was.width <= 400, `it fits the screen (${Math.round(was?.x)} to ${Math.round(was?.x + was?.width)} of 390)`)
  ok(await q.evaluate(() => { const r = document.querySelector('.dx-sc').getBoundingClientRect(); return document.elementFromPoint(r.x + r.width - 20, r.y + r.height / 2)?.closest('.dx-sc') !== null }), 'and nothing is over it')
  await q.close()

  console.log('a dataset’s chart, on the way')
  q = await open(write([{ id: 't', name: 'D', kind: 'table', rids: [[1, 3]], nextRid: 4, steps: [], columns: [{ id: 'x', name: 'X', type: 'number' }, { id: 'y', name: 'Y', type: 'number' }], data: { x: { enc: 'raw', v: [1, 2, 9] }, y: { enc: 'raw', v: [3, 4, 5] } } }], { chart: { sheet: 't', binding: { x: 'x', series: ['y'], kind: 'scatter', aggregate: 'none' } } }))
  await q.waitForTimeout(300)
  const dots = await q.evaluate(() => [...document.querySelectorAll('.dx-chart-body circle')].map((e) => Math.round(e.getBoundingClientRect().x)))
  ok(dots.length === 3 && dots[1] - dots[0] < (dots[2] - dots[1]) / 4, `a scatter draws its points, by x (${dots.join(', ')})`)
  await q.close()

  // one with a gap, or a horizontal axis that starts far from zero, is redrawn by hand
  // after the engine: also on the second step of a story, which comes in by a transition
  const days = { id: 't', name: 'D', kind: 'table', rids: [[1, 4]], nextRid: 5, steps: [], columns: [{ id: 'd', name: 'Day', type: 'date' }, { id: 'k', name: 'K', type: 'text' }, { id: 'v', name: 'V', type: 'number' }], data: { d: { enc: 'raw', v: ['2024-01-01', '2024-01-05', '2024-01-20', '2024-01-28'] }, k: { enc: 'raw', v: ['a', 'b', 'c', 'd'] }, v: { enc: 'raw', v: [50, 60, null, 70] } } }
  for (const [kind, x] of [['scatter', 'd'], ['line', 'k']]) {
    const look = { x, series: ['v'], kind, aggregate: 'none', allowLine: true }
    q = await open(write([days], { story: { steps: [{ id: 's1', sheet: 't', caption: 'one', chart: look }, { id: 's2', sheet: 't', caption: 'two', chart: look, filters: [{ col: 'k', pred: { op: 'isOneOf', values: ['b', 'c', 'd'] } }] }] } }))
    await q.evaluate(() => document.querySelector('[data-act="story"]').click())
    await q.waitForSelector('.ds-editor')
    await q.locator('.ds-editor [data-act="present"]').click()
    await q.waitForTimeout(1200)
    await q.keyboard.press('ArrowRight')
    await q.waitForTimeout(1500)
    const see = await q.evaluate(() => { const v = document.querySelector('.ds-overlay .ds-stage svg'); return { x: [...v.querySelectorAll('text[text-anchor=middle]')].map((e) => e.textContent), dots: v.querySelectorAll('circle').length, pieces: [...v.querySelectorAll('path[fill=none]')].map((l) => (l.getAttribute('d').match(/M/g) ?? []).length) } })
    if (kind === 'scatter') ok(see.dots === 2 && see.x.length > 2 && see.x.every((e) => /24|23/.test(e) && /[A-Za-z]/.test(e)), `the second step of a story keeps its dates (${see.x.join(' | ')})`)
    else ok(see.dots === 2 && see.pieces[0] === 2, `…and its gap (${see.pieces[0]} pieces, ${see.dots} dots)`)
    await q.close()
  }
  const axis = async (xs, format) => {
    const cells = { A1: { v: 'X' }, B1: { v: 'Y' } }
    xs.forEach((v, i) => { cells[`A${i + 2}`] = { v, ...(format ? { format } : {}) }; cells[`B${i + 2}`] = { v: i + 1 } })
    q = await open(write([{ id: 'g', name: 'S', kind: 'canvas', cells, 'chart:one': { kind: 'scatter' }, 'chartData:one': { cats: `A2:A${xs.length + 1}`, series: [{ id: 's1', values: `B2:B${xs.length + 1}` }] }, 'chartAt:one': { r: 0, c: 3, dx: 0, dy: 0, w: 480, h: 280 } }]))
    await charts(q).first().waitFor()
    const l = await q.evaluate(() => [...document.querySelectorAll('.dx-sc svg text[text-anchor=middle]')].map((e) => e.textContent))
    await q.close()
    return l
  }
  const close = await axis([1.001, 1.002, 1.005]), hours = await axis(['2024-01-01 08:00', '2024-01-01 12:00', '2024-01-01 18:00']), serial = await axis([45000, 45010, 45100], 'yyyy-mm-dd')
  ok(close.length > 2 && new Set(close).size === close.length && close.every((e) => Number(e) >= 1 && Number(e) <= 1.01), `numbers close together are told apart (${close.join(' | ')})`)
  ok(hours.length > 2 && new Set(hours).size === hours.length, `and hours of a day (${hours.join(' | ')})`)
  ok(serial.length > 2 && serial.every((e) => /[A-Za-z]/.test(e) && /23/.test(e)), `dates kept as numbers are dates (${serial.join(' | ')})`)

  console.log('labels of the axes, whole')
  // every text of a plot against the box of its picture, as the browser lays them out
  const outside = (sel) => [...document.querySelectorAll(sel)].flatMap((v) => { const o = v.getBoundingClientRect(); return [...v.querySelectorAll('text')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.left < o.left - 0.5 || r.right > o.right + 0.5) }).map((e) => e.textContent) })
  const money = async (say, rows, format, look, at, opts) => {
    const cells = {}
    rows.forEach((r, i) => r.forEach((v, j) => { cells['ABC'[j] + (i + 1)] = { v, ...(i && j && format ? { format: Array.isArray(format) ? format[j - 1] : format } : {}), ...(i && !j && typeof v === 'number' ? { format: 'yyyy-mm-dd' } : {}) } }))
    const wide = rows[0].length > 2
    q = await open(write([{ id: 'g', name: 'S', kind: 'canvas', cells, 'chart:one': look, 'chartData:one': { cats: `A2:A${rows.length}`, series: [{ id: 's1', values: `B2:B${rows.length}`, name: 'B1' }, ...(wide ? [{ id: 's2', values: `C2:C${rows.length}`, name: 'C1' }] : [])] }, 'chartAt:one': { r: 0, c: 4, dx: 0, dy: 0, w: 480, h: 288, ...at } }]), opts)
    await charts(q).first().waitFor()
    const out = await q.evaluate(outside, '.dx-sc svg'), n = await q.evaluate(() => document.querySelectorAll('.dx-sc svg text').length), plot = await q.evaluate(() => { const v = document.querySelector('.dx-sc svg').getBoundingClientRect(), l = document.querySelector('.dx-sc svg line').getBoundingClientRect(); return l.width / v.width })
    ok(n > 4 && !out.length && plot > 0.3, `${say}${out.length ? `: cut off ${out.join(' ')}` : ` (${Math.round(plot * 100)}% is plot)`}`)
    await q.evaluate((f) => { window.print = () => { document.getElementById('dx-print').style.display = 'block'; window.__cut = (0, eval)(f)('#dx-print .dxpr-chart svg'); window.__seen = [...document.querySelectorAll('#dx-print .dxpr-chart svg text')].filter((e) => e.getBoundingClientRect().width).length; document.getElementById('dx-print').style.display = '' } }, `(${outside})`)
    await act(q, 'print'); await q.waitForTimeout(150)
    await q.evaluate(() => [...document.querySelectorAll('button')].filter((x) => x.offsetParent && x.textContent.trim() === 'Print').pop()?.click()); await q.waitForFunction(() => window.__cut).catch(() => {})
    const cut = await q.evaluate(() => [window.__cut, window.__seen])
    ok(cut[1] > 4 && !cut[0]?.length, `…and on paper${cut[0]?.length ? `: cut off ${cut[0].join(' ')}` : cut[1] > 4 ? '' : ': nothing measured'}`)
    await q.close()
  }
  const sales = [['M', 'Sales'], ['Jan', 212000], ['Feb', 271500], ['Mar', 254000]]
  await money('£300,000 in a chart of the usual size', sales, '£#,##0', { kind: 'bar' })
  await money('long amounts below zero', sales.map((r, i) => (i ? [r[0], (i - 2) * 1234567890 - 5e8] : r)), '"CHF "#,##0', { kind: 'line' })
  await money('the same in a small chart', sales.map((r, i) => (i ? [r[0], (i - 2) * 1234567890 - 5e8] : r)), '"CHF "#,##0', { kind: 'bar' }, { w: 180, h: 150 })
  await money('an axis on each side', sales.map((r, i) => [...r, i ? r[1] * 4000 : 'Units']), ['£#,##0', '#,##0" pieces"'], { kind: 'bar', variant: 'combo', seriesType: { s1: 'bar', s2: 'line' }, secondary: ['s2'] })
  await money('dates along the bottom', [['D', 'Sales'], [45000, 2e6], [45010, 3e6], [45100, 4e6]], '£#,##0', { kind: 'scatter' })
  q = await open(write([{ id: 't', name: 'D', kind: 'table', rids: [[1, 2]], nextRid: 3, steps: [], columns: [{ id: 'x', name: 'X', type: 'text' }, { id: 'y', name: 'Y', type: 'money', format: '£#,##0' }], data: { x: { enc: 'raw', v: ['a', 'b'] }, y: { enc: 'raw', v: [-250000000, 300000000] } } }], { chart: { sheet: 't', binding: { x: 'x', series: ['y'], kind: 'bar', aggregate: 'none' } } }))
  await q.waitForFunction(() => document.querySelector('.dx-chart-body svg')).catch(() => {})
  const dcut = await q.evaluate(outside, '.dx-chart-body svg')
  ok(await q.evaluate(() => document.querySelectorAll('.dx-chart-body svg text').length) > 4 && !dcut.length, `a dataset’s chart too${dcut.length ? `: cut off ${dcut.join(' ')}` : ''}`)
  await q.close()

  console.log('large')
  const big = {}
  for (let r = 1; r <= 50_000; r++) { big[`A${r}`] = { v: r }; big[`B${r}`] = { v: (r * 7919) % 1000 } }
  q = await open(write([{ id: 'g', name: 'Big', kind: 'canvas', cells: big, ...chart, 'chart:one': { kind: 'line' }, 'chartData:one': { series: [{ id: 's1', values: 'B1:B50000' }] } }]))
  await charts(q).first().waitFor()
  const path = () => q.evaluate(() => document.querySelector('.dx-sc path[fill="none"]').getAttribute('d')), d0 = await path()
  const ms = await q.evaluate(() => { const t = performance.now(); window.bento.commit({ op: 'setCanvasCells', sheet: 'g', cells: { B5: { v: 5000 } } }); return performance.now() - t })
  ok(ms < 1500, `an edit under a chart of 50,000 cells takes ${Math.round(ms)} ms`)
  await q.waitForTimeout(600)
  ok(await path() !== d0, '…and the chart has it when the typing pauses')
  await q.close()

  ok(!errors.length, `no page errors${errors.length ? `: ${errors[0]}` : ''}`)
} finally { await b.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
