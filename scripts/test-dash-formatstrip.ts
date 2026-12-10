#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash FORMAT STRIP rig — the top bar's format buttons, clicked on a real
// mounted Grid, read back from the DOCUMENT.
//
//   node scripts/test-dash-formatstrip.ts      (Node ≥ 23.6 strips types natively)
//
// What it holds:
//   1. A click on a strip button writes the field on EVERY selected cell, in ONE
//      patch (one ⌘Z), on both kinds of sheet — A1 keys on a spreadsheet,
//      `<col>:<rid>` overrides on a dataset — and the button shows pressed.
//   2. Toggles follow the panel's rule: all on → off (the key is DELETED, never
//      stored false), anything else → all on.
//   3. Number formats are Excel's buttons: ¤ keeps the WORKBOOK's currency (a £
//      book stays £ in any browser), % never rescales the value, decimals step
//      from what the cell shows, the thousands button is two places grouped.
//   4. A colour passes safeColor before it is written; None clears.
//   5. A read-only workbook writes nothing.
// The module is imported defensively: on a build without it every row FAILS
// rather than the rig crashing at import, so red-on-base reads as rows.

import { registerHooks } from 'node:module'

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

const { installDom } = await import('./lib/dash-dom.ts')
type El = import('./lib/dash-dom.ts').El
const dom = installDom()

const { parseDoc } = await import('../dash/src/model.ts')
const { Store } = await import('../dash/src/store.ts')
const { Grid } = await import('../dash/src/grid.ts')
type DashDoc = import('../dash/src/model.ts').DashDoc

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fs: any = await import('../dash/src/formatstrip.ts').catch((e) => { console.log(`  (formatstrip.ts not importable: ${e.message})`); return null })

let failures = 0
let checks = 0
function ok(cond: unknown, msg: string): void {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

function book(): DashDoc {
  const r = parseDoc(JSON.stringify({
    format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId: 'd', title: 't',
    sheets: [
      { id: 'g', name: 'Plan', kind: 'canvas',
        cells: { A1: { v: 1234.5 }, B1: { v: 0.25 }, A2: { v: 'north', bold: true }, B2: { v: 7 }, D9: { v: 3, format: '£#,##0' } } },
      { id: 's', name: 'Sales', kind: 'table',
        columns: [{ id: 'who', name: 'Who', type: 'text' }, { id: 'amt', name: 'Amount', type: 'number' }],
        rids: [[1, 3]], data: { who: { enc: 'raw', v: ['a', 'b', 'c'] }, amt: { enc: 'raw', v: [10, 20, 30] } } },
    ],
  }))
  if (!r.ok) throw new Error(`fixture: ${JSON.stringify(r.findings)}`)
  return r.doc
}

function mount(sheetId: string, opts: { readOnly?: boolean; doc?: DashDoc } = {}) {
  dom.doc.body.children = []
  const app = dom.doc.createElement('div')
  dom.doc.body.appendChild(app)
  const bar = dom.doc.createElement('header')
  bar.innerHTML = fs ? fs.formatStripHtml() : ''
  app.appendChild(bar)
  const host = dom.doc.createElement('div')
  app.appendChild(host)
  const store = new Store(opts.doc ?? book())
  if (opts.readOnly) store.readOnly = true
  const grid = new Grid({ el: host as never, store, sheetId })
  const scroll = host.querySelector('.dg-scroll')!
  scroll.clientHeight = 600
  scroll.clientWidth = 900
  grid.paint()
  const notices: string[] = []
  const strip = fs ? fs.installFormatStrip(app, store, grid, { notice: (m: string[]) => notices.push(...m) }) : null
  return { app, store, grid, strip, notices }
}

const btn = (app: El, cmd: string): El | null => app.querySelector(`[data-fmt="${cmd}"]`)
function click(app: El, cmd: string): boolean {
  const b = btn(app, cmd)
  if (!b) return false
  b.dispatchEvent({ type: 'click', preventDefault() {}, stopPropagation() {} })
  return true
}
const cellsOf = (store: { doc: DashDoc }, id = 'g') =>
  (store.doc.sheets.find((s) => s.id === id) as unknown as { cells: Record<string, Record<string, unknown>> }).cells ?? {}

// ============================================================ 1. spreadsheet

console.log('\n1 · the strip on a spreadsheet: one click, every selected cell, one undo')
{
  const { app, store, grid } = mount('g')
  ok(fs && btn(app, 'bold') && btn(app, 'currency') && btn(app, 'align-menu') && btn(app, 'bg-menu'),
    'the strip draws its buttons: bold, currency, the alignment menu, fill')
  grid.sel.moveTo(0, 0); grid.sel.extendTo(1, 1); grid.paint()   // A1:B2, A2 already bold
  ok(click(app, 'bold'), 'Bold is clickable')
  const c = cellsOf(store)
  ok(c.A1?.bold === true && c.B1?.bold === true && c.A2?.bold === true && c.B2?.bold === true,
    'a mixed selection (one bold, three not) turns bold ON for all four')
  ok(btn(app, 'bold')?.getAttribute('aria-pressed') === 'true', 'and the button shows pressed')
  click(app, 'bold')
  const d = cellsOf(store)
  ok(!('bold' in (d.A1 ?? {})) && !('bold' in (d.A2 ?? {})) && d.A1?.v === 1234.5,
    'all bold → a second click turns it OFF by deleting the key, and the value stays')
  store.undo()
  ok(cellsOf(store).B2?.bold === true, 'one ⌘Z puts back the whole four-cell bold')
  store.undo()
  const u = cellsOf(store)
  ok(u.A2?.bold === true && !('bold' in (u.B2 ?? {})), 'and a second ⌘Z puts back the original mix exactly')
}

console.log('\n2 · number formats: Excel\'s buttons, read against the workbook')
{
  const { app, store, grid } = mount('g')
  grid.sel.moveTo(0, 0); grid.paint()                            // A1 = 1234.5, no format
  click(app, 'currency')
  ok(cellsOf(store).A1?.format === '£#,##0.00',
    `¤ uses the currency the WORKBOOK already uses (£, from D9), two places, grouped (${cellsOf(store).A1?.format})`)
  click(app, 'dec-down')
  ok(cellsOf(store).A1?.format === '£#,##0.0', `fewer decimals steps 2 → 1 and keeps the £ (${cellsOf(store).A1?.format})`)
  grid.sel.moveTo(0, 1); grid.paint()                            // B1 = 0.25
  click(app, 'percent')
  ok(cellsOf(store).B1?.format === '0%' && cellsOf(store).B1?.v === 0.25,
    `% writes 0% and NEVER rescales the value (${JSON.stringify(cellsOf(store).B1)})`)
  click(app, 'dec-up')
  ok(cellsOf(store).B1?.format === '0.0%', `more decimals on 0% gives 0.0% (${cellsOf(store).B1?.format})`)
  grid.sel.moveTo(1, 1); grid.paint()                            // B2 = 7, general
  click(app, 'dec-up')
  ok(cellsOf(store).B2?.format === '0.0', `more decimals on an unformatted 7 gives one place, ungrouped (${cellsOf(store).B2?.format})`)
  click(app, 'comma')
  ok(cellsOf(store).B2?.format === '#,##0.0', `the thousands button groups and keeps the places it had (${cellsOf(store).B2?.format})`)
  ok(fs && fs.workbookSymbol({ sheets: [] }, 'de-DE') === '€' && fs.workbookSymbol({ sheets: [] }, 'en-GB') === '£',
    'a workbook with no currency yet falls back to the viewer\'s locale')
  ok(fs && fs.stripFormat('dec-down', '0', 5, '$') === '0', 'fewer decimals stops at zero places')
  ok(btn(app, 'currency')?.querySelector('.dx-fmt-txt')?.textContent === '£',
    `the currency button wears the workbook's currency (${btn(app, 'currency')?.querySelector('.dx-fmt-txt')?.textContent})`)
}

console.log('\n3 · colours, alignment, wrap and borders')
{
  const { app, store, grid, strip } = mount('g')
  grid.sel.moveTo(0, 0); grid.sel.extendTo(0, 1); grid.paint()   // A1:B1
  strip?.run('bg', '#fef6c8')
  ok(cellsOf(store).A1?.bg === '#fef6c8' && cellsOf(store).B1?.bg === '#fef6c8', 'a swatch fills every selected cell')
  strip?.run('bg', 'red;background:url(x)')
  ok(cellsOf(store).A1?.bg === '#fef6c8', 'a value that is not a colour writes nothing (safeColor)')
  strip?.run('bg', null)
  ok(!('bg' in (cellsOf(store).A1 ?? {})), 'No colour clears the fill by deleting the key')
  strip?.run('color', '#c0392b')
  ok(cellsOf(store).B1?.color === '#c0392b', 'text colour is written the same way')
  strip?.run('align-center')
  ok(cellsOf(store).A1?.align === 'center', 'Align centre')
  strip?.run('align-center')
  ok(!('align' in (cellsOf(store).A1 ?? {})), 'pressing the alignment in force goes back to automatic')
  strip?.run('wrap')
  ok(cellsOf(store).A1?.wrap === true, 'Wrap text toggles on')
  strip?.run('border-all')
  ok(cellsOf(store).B1?.border === 'trbl', 'All borders writes every edge of every cell')
  strip?.run('border-none')
  ok(!('border' in (cellsOf(store).B1 ?? {})), 'No borders clears them')
  strip?.run('clear')
  const c = cellsOf(store).B1 ?? {}
  ok(!('color' in c) && !('wrap' in c) && c.v === 0.25, 'Clear formatting removes the looks and keeps the value')
}

console.log('\n4 · the strip on a dataset writes cell overrides')
{
  const { app, store, grid } = mount('s')
  grid.sel.moveTo(0, 1); grid.sel.extendTo(1, 1); grid.paint()   // Amount, rows 1–2
  click(app, 'bold')
  const o = cellsOf(store, 's')
  ok(o['amt:1']?.bold === true && o['amt:2']?.bold === true && !o['amt:3'],
    `bold lands on exactly the two selected cells of Amount (${Object.keys(o).join(',')})`)
  click(app, 'percent')
  ok(cellsOf(store, 's')['amt:1']?.format === '0%', 'a number format is a per-cell override on a dataset')
  const col = (store.doc.sheets[1] as unknown as { columns: Array<{ format?: string }> }).columns[1]
  ok(col.format === undefined, 'and the column\'s own format is untouched')
}

console.log('\n5 · read-only')
{
  const { app, store, grid } = mount('g', { readOnly: true })
  grid.sel.moveTo(0, 0); grid.paint()
  click(app, 'bold')
  ok(fs && !('bold' in (cellsOf(store).A1 ?? {})), 'a read-only workbook writes nothing')
  ok(fs && (btn(app, 'bold') as unknown as { disabled?: boolean })?.disabled === true, 'and the buttons are disabled')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
