#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash page setup rig — the model, the printout markup, the xlsx mapping.
//
//   node scripts/test-dash-pagesetup.ts
//
// `sheet.pageSetup` (dash/src/pagesetup.ts) is Excel's Page Setup as an
// additive sheet field. What is pinned here, in node:
//
//   1. THE FIELD IS UNTRUSTED. Every value is range-checked on read; a scale of
//      1e9, an area of A1:XFD1048576 or a header carrying `"}` costs nothing and
//      draws only text. A field this build does not know survives an edit.
//   2. THE PRINTOUT OBEYS IT. Print area, rows to repeat at top (in the
//      `<thead>`, so the renderer repeats them), headings, gridlines,
//      centring, a custom scale and fit-to-pages, each a property of the markup
//      `buildPrintable` returns. Paper evidence is the browser rig's job
//      (scripts/test-dash-pagesetup-browser.mjs).
//   3. A WORKBOOK WITHOUT ONE PRINTS EXACTLY AS BEFORE. Same `@page` rule,
//      same markup — the field is additive or it is a regression.
//   4. EXCEL CODES. `&L &C &R &P &N &A &F &&` parsed, font codes skipped, and
//      the result reaches CSS only as an escaped string.
//   5. XLSX. pageSetup / printOptions / pageMargins / fitToPage / headerFooter
//      out and back in on a dataset sheet, in schema order; Print_Area and
//      Print_Titles defined-name codecs.
//   6. THE DIALOG'S ARITHMETIC. `applyChoices` writes defaults as ABSENT, so a
//      setup that only turns gridlines off does not pin every other switch.

import { registerHooks } from 'node:module'

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) {
      return { format: 'module', source: 'export {}', shortCircuit: true }
    }
    return next(url, context)
  },
})

const PS = await import('../dash/src/pagesetup.ts')
const { buildPrintable, planColumns, pageBox, DEFAULT_OPTIONS, PAPERS, MARGINS } = await import('../dash/src/print.ts')
type PrintOptions = import('../dash/src/print.ts').PrintOptions
type SheetView = import('../dash/src/print.ts').SheetView
const { applyChoices, choicesOf } = await import('../dash/src/pagesetupui.ts')
const { exportXlsx, importXlsx } = await import('../dash/src/xlsx.ts')
const { readZip } = await import('../dash/src/zip.ts')
const { FORMAT, FORMAT_VERSION } = await import('../dash/src/model.ts')
type DashDoc = import('../dash/src/model.ts').DashDoc
type Sheet = import('../dash/src/model.ts').Sheet
type TableSheet = import('../dash/src/model.ts').TableSheet
type CanvasSheet = import('../dash/src/model.ts').CanvasSheet

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

const wb = (sheets: Sheet[]): DashDoc => ({
  format: FORMAT, version: FORMAT_VERSION, docId: 'doc-pgs', title: 'Budget', sheets,
} as DashDoc)
const opts = (over: Partial<PrintOptions> = {}): PrintOptions => ({ ...DEFAULT_OPTIONS, ...over })
const view = (sheet: Sheet): SheetView => ({ sheet, order: null })
const NOW = new Date('2026-03-04T05:06:00Z')

/** A spreadsheet of `rows` x `cols`, row 1 a header. */
function ledger(rows: number, cols: number, pageSetup?: unknown): CanvasSheet {
  const cells: CanvasSheet['cells'] = {}
  const L = (c: number) => String.fromCharCode(65 + c)
  for (let c = 0; c < cols; c++) cells[`${L(c)}1`] = { v: `H${L(c)}` }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells[`${L(c)}${r + 2}`] = { v: `v${r + 2}${L(c)}` }
  const s: CanvasSheet = { id: 'cv', name: 'Ledger', kind: 'canvas', cells }
  if (pageSetup !== undefined) s.pageSetup = pageSetup as never
  return s
}

const bodyCells = (html: string): string[] => {
  const tb = html.split('<tbody>').slice(1).map((x) => x.split('</tbody>')[0]).join('')
  return [...tb.matchAll(/<td style="[^"]*">([^<]*)<\/td>/g)].map((m) => m[1])
}
const theadCells = (html: string): string[] => {
  const th = html.split('<thead>').slice(1).map((x) => x.split('</thead>')[0]).join('')
  return [...th.matchAll(/<th style="[^"]*" class="dxpr-tcell">([^<]*)<\/th>/g)].map((m) => m[1])
}

// --- 1. the field is untrusted ------------------------------------------------
console.log('reading a page setup…')
{
  const r = PS.readPageSetup({
    orientation: 'sideways', paper: 'tabloid', scale: 1e9, fitWidth: -1, fitHeight: 2.5,
    margins: 'huge', printArea: 'A1:XFE2', titleRows: '1:999', gridlines: 'no', header: 42,
  })
  ok(Object.keys(r).length === 0, `every out-of-range value is dropped on read (${JSON.stringify(r)})`)
  const g = PS.readPageSetup({
    orientation: 'landscape', paper: 'legal', scale: 75, fitWidth: 1, fitHeight: 0,
    margins: 'narrow', printArea: '$c$10:a1', titleRows: '$2:$1', gridlines: false,
    headings: false, centerH: true, centerV: true, header: '&CPage &P', footer: 'x'.repeat(300),
  })
  ok(g.orientation === 'landscape' && g.paper === 'legal' && g.scale === 75 && g.fitWidth === 1 && g.fitHeight === 0,
    'valid values are kept')
  ok(g.printArea === 'A1:C10', `a print area is normalised: corners ordered, no $ (${g.printArea})`)
  ok(g.titleRows === '1:2', `title rows are normalised (${g.titleRows})`)
  ok(g.footer!.length === PS.MAX_HF, 'a header/footer is capped at Excel’s 255 characters')
  ok(Object.keys(PS.readPageSetup(null)).length === 0 && Object.keys(PS.readPageSetup([1])).length === 0,
    'null and arrays read as no setup')
  ok(PS.parseTitleRows(`1:${PS.MAX_TITLE_ROWS + 1}`) === null && PS.parseTitleRows(`1:${PS.MAX_TITLE_ROWS}`) !== null,
    'a title band longer than the cap is refused')

  const prev = { orientation: 'portrait', futureField: { keep: true } }
  const next = PS.writePageSetup(prev, { orientation: 'landscape', paper: 'a4' })
  ok(JSON.stringify(next) === JSON.stringify({ orientation: 'landscape', futureField: { keep: true }, paper: 'a4' }),
    'an edit keeps a field this build does not know')
  ok(PS.writePageSetup({ paper: 'a4' }, { paper: undefined }) === undefined, 'removing the last field drops the key')
  const patch = PS.pageSetupPatch('s1', undefined)
  ok(patch.op === 'setSheetProps' && patch.drop?.[0] === 'pageSetup' && Object.keys(patch.props).length === 0,
    'clearing is a listed drop, never props:{pageSetup: undefined}')
}

// --- 2. header/footer codes and the CSS they reach ----------------------------
console.log('header and footer codes…')
{
  const s = PS.parseHeaderFooter('&L&"Arial,Bold"&12Left &&Co&C&KFF0000Page &P of &N&R&A · &F &D&B')
  ok(JSON.stringify(s.l) === JSON.stringify([{ text: 'Left &Co' }]), `left section, font codes skipped, && is & (${JSON.stringify(s.l)})`)
  ok(JSON.stringify(s.c) === JSON.stringify([{ text: 'Page ' }, { field: 'page' }, { text: ' of ' }, { field: 'pages' }]),
    `centre section: Page &P of &N (${JSON.stringify(s.c)})`)
  ok(JSON.stringify(s.r) === JSON.stringify([{ field: 'sheet' }, { text: ' · ' }, { field: 'file' }, { text: ' ' }, { field: 'date' }]),
    `right section: &A &F &D (${JSON.stringify(s.r)})`)
  ok(PS.parseHeaderFooter('plain').c[0] && (PS.parseHeaderFooter('plain').c[0] as { text: string }).text === 'plain',
    'text with no section code is centred, as in Excel')
  const ctx = { sheet: 'S', file: 'F', date: 'D', time: 'T' }
  const css = PS.marginBoxCss('&C"}body{display:none}\\', '&RPage &P of &N', ctx)
  ok(!/[{}]\s*body/.test(css.replace(/@(top|bottom)-\w+\{/g, '').replace(/\}$/g, '')) && !css.includes('"}'),
    'a quote and a brace in a header are escaped, never syntax')
  ok(css.includes('@top-center{content:') && css.includes('@bottom-right{content:"Page " counter(page) " of " counter(pages)'),
    `margin boxes carry counter(page) and counter(pages) (${css.slice(0, 120)}…)`)
  ok(PS.cssString('a"b\\c\nd') === '"a\\22 b\\5c c\\a d"', `cssString escapes by code point (${PS.cssString('a"b\\c\nd')})`)
  ok(PS.hfPreview('&L&A&RPage &P of &N', { ...ctx, page: 1, pages: '?' }) === 'S   Page 1 of ?', 'the dialog preview resolves the codes')
}

// --- 3. no setup prints exactly as before -------------------------------------
console.log('a workbook without a setup…')
{
  const s = ledger(5, 3)
  const a = buildPrintable(wb([s]), [view(s)], opts(), NOW)
  ok(a.pageCss === '@page{size:297mm 210mm;margin:12mm}', `the @page rule is unchanged (${a.pageCss})`)
  ok(!a.html.includes('page:dxp') && !a.html.includes('dxpr-nogrid') && !a.html.includes('dxpr-trow'),
    'no named page, no setup classes')
  ok(PAPERS.some((p) => p.id === 'legal' && p.w === 215.9 && p.h === 355.6), 'Legal is a paper')
}

// --- 4. the printout obeys the setup ------------------------------------------
console.log('the printout obeys the setup…')
{
  // print area
  const s = ledger(40, 6, { printArea: 'B3:C12' })
  const p = buildPrintable(wb([s]), [view(s)], opts(), NOW)
  const cells = bodyCells(p.html)
  ok(cells[0] === 'v3B' && cells[cells.length - 1] === 'v12C' && cells.length === 20,
    `print area B3:C12 prints exactly those 20 cells (${cells.length}: ${cells[0]}…${cells[cells.length - 1]})`)
  ok(/<th class="dxpr-g">B<\/th><th class="dxpr-g">C<\/th><\/tr>/.test(p.html) && !p.html.includes('>A</th>'),
    'the column letters are the area’s own')
  ok([...p.html.matchAll(/<td class="dxpr-g">(\d+)<\/td>/g)].map((m) => m[1]).join() === '3,4,5,6,7,8,9,10,11,12',
    'the row numbers are the sheet’s own')

  // a monster area is clamped to the used range
  const huge = ledger(3, 2, { printArea: 'A1:XFD1048576' })
  const t0 = Date.now()
  const hp = buildPrintable(wb([huge]), [view(huge)], opts(), NOW)
  ok(bodyCells(hp.html).length === 8 && Date.now() - t0 < 500, 'an area of the whole grid costs the used range only')

  // an area wholly outside the data prints the empty card
  const off = ledger(3, 2, { printArea: 'K50:L60' })
  ok(buildPrintable(wb([off]), [view(off)], opts(), NOW).rows === 0, 'an area past the data prints nothing, not a crash')

  // rows to repeat at top
  const t = ledger(10, 3, { titleRows: '1:1' })
  const tp = buildPrintable(wb([t]), [view(t)], opts(), NOW)
  ok(JSON.stringify(theadCells(tp.html)) === JSON.stringify(['HA', 'HB', 'HC']),
    'rows to repeat at top ride the <thead> (which the renderer repeats on every page)')
  ok(!bodyCells(tp.html).includes('HA') && bodyCells(tp.html)[0] === 'v2A',
    'a title row inside the area is not printed a second time in the body')
  ok(tp.html.indexOf('dxpr-trow') < tp.html.indexOf('<tbody>'), 'the title row is in the thead, before the body')
  // titles outside the area still print on top, as in Excel
  const t2 = ledger(10, 3, { titleRows: '1:1', printArea: 'A5:C8' })
  const t2p = buildPrintable(wb([t2]), [view(t2)], opts(), NOW)
  ok(theadCells(t2p.html).join() === 'HA,HB,HC' && bodyCells(t2p.html)[0] === 'v5A',
    'title rows above the print area still head it')

  // headings, gridlines, centring
  const h = ledger(4, 2, { headings: false, gridlines: false, centerH: true, centerV: true })
  const hp2 = buildPrintable(wb([h]), [view(h)], opts(), NOW)
  ok(!hp2.html.includes('dxpr-g'), 'headings off: no row numbers, no column letters')
  ok(hp2.html.includes('dxpr-nogrid'), 'gridlines off: the table is marked to drop its rules')
  ok(/<table[^>]*style="[^"]*margin-left:auto;margin-right:auto/.test(hp2.html), 'centre horizontally: the table is centred')
  ok(/<section class="dxpr-sheet" style="page:dxp0;display:flex;flex-direction:column;justify-content:center;min-height:\d+px;"/.test(hp2.html),
    'centre vertically: a one-page block is centred on its named page')
  ok(/colspan="2"/.test(hp2.html), 'the caption spans the columns only, with no gutter')
  const tall = ledger(400, 2, { centerV: true })
  ok(!buildPrintable(wb([tall]), [view(tall)], opts(), NOW).html.includes('justify-content:center'),
    'centre vertically does not apply to a block longer than a page')

  // named pages: orientation, paper, margins, header/footer
  const n = ledger(4, 2, { orientation: 'portrait', paper: 'legal', margins: 'wide', footer: '&CPage &P of &N' })
  const np = buildPrintable(wb([n]), [view(n)], opts(), NOW)
  ok(np.pageCss.startsWith('@page{size:297mm 210mm;margin:12mm}@page dxp0{size:215.9mm 355.6mm;margin:20mm;@bottom-center{content:"Page " counter(page) " of " counter(pages);'),
    `the sheet gets a named page with its paper, orientation, margins and footer (${np.pageCss.slice(0, 160)}…)`)
  ok(np.html.includes('style="page:dxp0;"'), 'its section is printed on that named page')
  // two sheets, two setups, one job
  const s2 = { ...ledger(4, 2, { orientation: 'landscape' }), id: 'cv2', name: 'Other' }
  const both = buildPrintable(wb([n, s2]), [view(n), view(s2)], opts({ scope: 'workbook' }), NOW)
  ok(both.pageCss.includes('@page dxp0{size:215.9mm 355.6mm') && both.pageCss.includes('@page dxp1{size:297mm 210mm'),
    'two sheets in one job keep their own page setups')
}

// --- 5. scaling ------------------------------------------------------------------
console.log('scaling…')
{
  const widths = Array(14).fill(160)
  const A4P = pageBox(opts({ orientation: 'portrait' }))
  const forced = planColumns(widths, A4P.w, 'auto', [], { scale: 0.5 })
  ok(forced.scale === 0.5 && forced.blocks.length > 1, `a custom 50% keeps 50% and splits what still does not fit (${forced.blocks.length} blocks)`)
  ok(forced.blocks.every((b) => (34 + b.length * 160) * 0.5 <= A4P.w + 0.01), 'no block at 50% is wider than the page')
  ok(planColumns([100, 100], A4P.w, 'auto', [], { scale: 2 }).scale === 2, 'a scale over 100% is honoured when it fits')
  ok(planColumns([100], 400, 'auto', [], { gutter: 0 }).blocks.length === 1, 'gutter 0 when headings are off')

  const wide = ledger(30, 14)
  ;(wide as unknown as Record<string, unknown>).cols = Object.fromEntries(Array.from({ length: 14 }, (_, c) => [String.fromCharCode(65 + c), 160]))
  const plain = buildPrintable(wb([wide]), [view(wide)], opts({ orientation: 'portrait' }), NOW)
  ok(plain.blocks > 1, `control: 14 wide columns do not fit portrait A4 (${plain.blocks} blocks)`)
  const fit = { ...wide, pageSetup: { fitWidth: 1, fitHeight: 0 } } as CanvasSheet
  const fp = buildPrintable(wb([fit]), [view(fit)], opts({ orientation: 'portrait' }), NOW)
  ok(fp.blocks === 1, 'fit all columns on one page: one block')
  const tw = Number(/<table[^>]*style="width:([\d.]+)px/.exec(fp.html)?.[1])
  ok(tw <= A4P.w + 0.5, `…no wider than the page (${tw.toFixed(1)} ≤ ${A4P.w.toFixed(1)})`)

  const tallS = { ...ledger(300, 3), pageSetup: { fitWidth: 1, fitHeight: 1 } } as CanvasSheet
  const one = buildPrintable(wb([tallS]), [view(tallS)], opts(), NOW)
  const rowHs = [...one.html.matchAll(/<tr style="height:([\d.]+)px"><td class="dxpr-g">/g)].map((m) => Number(m[1]))
  const box = pageBox(opts())
  const est = 46 + 24 * (rowHs[0] / 18) + rowHs.reduce((n2, x) => n2 + x + 0.6, 0)
  ok(rowHs.length === 301 && est <= box.h, `fit sheet on one page: 301 rows add up to under the page height (${est.toFixed(0)} ≤ ${box.h.toFixed(0)})`)
  ok(one.pages === 1, 'fit sheet on one page: the dialog’s estimate says one page')

  // FLOAT NOISE. The fit scale is `avail / natural`; `natural * scale` can
  // come out one ulp over `avail`, which once demoted the sheet to `split`
  // and pushed the last column onto a page of its own (Letter portrait,
  // 14×96px, headings off was one such case). Every paper, orientation,
  // margin and gutter, uniform widths 1–60 columns.
  let split = 0
  let cases = 0
  let first = ''
  for (const p of PAPERS) for (const orientation of ['portrait', 'landscape'] as const)
    for (const margin of Object.keys(MARGINS)) for (const gutter of [0, 34])
      for (let k = 1; k <= 60; k++) for (const w of [40, 64, 80, 96, 130, 160]) {
        const bx = pageBox(opts({ paper: p.id, orientation, margin: margin as PrintOptions['margin'] }))
        const nat = gutter + k * w
        const plan = planColumns(Array(k).fill(w), bx.w, 'split', [], { gutter, scale: Math.min(1, bx.w / nat) })
        cases++
        if (plan.blocks.length !== 1) { split++; first ||= `${p.id} ${orientation} ${margin} gutter ${gutter} ${k}×${w}px` }
      }
  ok(split === 0, `a fitted scale never splits from rounding (${split}/${cases} split${first ? `, e.g. ${first}` : ''})`)
  const letter14 = ledger(30, 14, { paper: 'letter', orientation: 'portrait', headings: false, fitWidth: 1, fitHeight: 0 })
  ;(letter14 as unknown as Record<string, unknown>).cols = Object.fromEntries(Array.from({ length: 14 }, (_, c) => [String.fromCharCode(65 + c), 96]))
  const l14 = buildPrintable(wb([letter14]), [view(letter14)], opts(), NOW)
  ok(l14.blocks === 1, `fit all columns, Letter portrait, 14×96px, headings off: one block, the last column on page 1 (${l14.blocks})`)
}

// --- 6. the dialog's arithmetic -------------------------------------------------
console.log('the Page setup dialog’s choices…')
{
  const c = choicesOf(undefined)
  ok(c.orientation === '' && c.scaling === '' && c.gridlines && c.headings, 'a sheet with no setup opens on the defaults')
  ok(applyChoices(undefined, c) === undefined, 'OK on the defaults writes nothing')
  const g = applyChoices(undefined, { ...c, gridlines: false })
  ok(JSON.stringify(g) === '{"gridlines":false}', `turning gridlines off writes only that (${JSON.stringify(g)})`)
  const f = applyChoices({ scale: 80, x: 1 }, { ...c, scaling: 'fitCols' })
  ok(JSON.stringify(f) === '{"x":1,"fitWidth":1,"fitHeight":0}', `fit all columns replaces a custom scale and keeps an unknown field (${JSON.stringify(f)})`)
  const back = choicesOf(f)
  ok(back.scaling === 'fitCols', 'and reads back as fit all columns')
  ok(choicesOf({ fitWidth: 1, fitHeight: 1 }).scaling === 'fitSheet' && choicesOf({ fitWidth: 0, fitHeight: 1 }).scaling === 'fitRows',
    'fit sheet / fit rows read back')
  const bad = applyChoices(undefined, { ...c, scaling: 'custom', scale: 9000 })
  ok(bad === undefined, 'a custom scale outside 10–400 is not written')
  const area = applyChoices(undefined, { ...c, printArea: 'b2:a1', titleRows: '$1:$1' })
  ok(JSON.stringify(area) === '{"printArea":"A1:B2","titleRows":"1:1"}', `typed ranges are normalised (${JSON.stringify(area)})`)

  // An Excel "fit to 2 pages wide by 3 tall" the presets cannot say: OK with
  // nothing changed — or with something ELSE changed — must keep it, not
  // shrink it to 1×1 (the presets once swallowed it as "fit sheet").
  const xl = PS.pageSetupFromXl({ fitToPage: true, pageSetup: { fitToWidth: '2', fitToHeight: '3' } })
  const c23 = choicesOf(xl)
  ok(c23.scaling === 'fitPages' && c23.fitWidth === 2 && c23.fitHeight === 3, `an imported 2×3 fit reads as its own choice (${c23.scaling} ${c23.fitWidth}×${c23.fitHeight})`)
  ok(applyChoices(xl, c23) === undefined || JSON.stringify(applyChoices(xl, c23)) === JSON.stringify(xl),
    `OK with nothing changed keeps 2×3 (${JSON.stringify(applyChoices(xl, c23))})`)
  const other = applyChoices(xl, { ...c23, gridlines: false }) as Record<string, unknown>
  ok(other.fitWidth === 2 && other.fitHeight === 3 && other.gridlines === false,
    `changing something else keeps 2×3 (${JSON.stringify(other)})`)
  const zeroH = choicesOf({ fitWidth: 2, fitHeight: 0 })
  ok(zeroH.scaling === 'fitPages' && JSON.stringify(applyChoices({ fitWidth: 2, fitHeight: 0 }, zeroH)) === '{"fitWidth":2,"fitHeight":0}',
    '2 wide by automatic tall round-trips')
  const toCols = applyChoices(xl, { ...c23, scaling: 'fitCols' }) as Record<string, unknown>
  ok(toCols.fitWidth === 1 && toCols.fitHeight === 0, 'choosing a preset still replaces it')
}

// --- 7. xlsx -----------------------------------------------------------------------
console.log('xlsx…')
{
  const table = (pageSetup?: unknown): TableSheet => ({
    id: 't1', name: 'Pipeline', kind: 'table', rids: [[1, 2]],
    columns: [{ id: 'a', name: 'Region', type: 'text' }, { id: 'b', name: 'Value', type: 'number' }],
    data: { a: { enc: 'raw', v: ['N', 'S'] }, b: { enc: 'raw', v: [1, 2] } },
    steps: [],
    ...(pageSetup ? { pageSetup } : {}),
  } as TableSheet)
  const sheetXmlOf = async (bytes: Uint8Array): Promise<string> => {
    const z = await readZip(bytes)
    return new TextDecoder().decode(z.get('xl/worksheets/sheet1.xml')!)
  }

  const plainBytes = (await exportXlsx(wb([table()]), { at: new Date('2026-01-01T00:00:00Z') })).bytes
  const plainXml = await sheetXmlOf(plainBytes)
  ok(!/pageSetup|printOptions|pageMargins|sheetPr|headerFooter/.test(plainXml), 'a sheet without a setup exports no print elements')

  const setup = {
    orientation: 'landscape', paper: 'legal', fitWidth: 1, fitHeight: 0, margins: 'narrow',
    gridlines: false, headings: true, centerH: true, header: '&L&A&R<Page> &P of &N', footer: '&CPage &P',
  }
  const xml = await sheetXmlOf((await exportXlsx(wb([table(setup)]), { at: new Date('2026-01-01T00:00:00Z') })).bytes)
  ok(xml.includes('<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension'), 'fit to page: <sheetPr> comes first')
  ok(/<printOptions headings="1" horizontalCentered="1"\/><pageMargins left="0.25" right="0.25" top="0.75" bottom="0.75" header="0.3" footer="0.3"\/><pageSetup paperSize="5" fitToWidth="1" fitToHeight="0" orientation="landscape"\/><headerFooter><oddHeader>&amp;L&amp;A&amp;R&lt;Page&gt; &amp;P of &amp;N<\/oddHeader><oddFooter>&amp;CPage &amp;P<\/oddFooter><\/headerFooter><\/worksheet>/.test(xml),
    'printOptions, pageMargins, pageSetup, headerFooter in schema order, escaped')
  const order = ['</sheetData>', '<printOptions', '<pageMargins', '<pageSetup ', '<headerFooter']
  ok(order.every((t, i) => i === 0 || xml.indexOf(order[i - 1]) < xml.indexOf(t)), 'after sheetData, before the end')

  const back = await importXlsx((await exportXlsx(wb([table(setup)]), { at: new Date('2026-01-01T00:00:00Z') })).bytes, {})
  const got = (back.sheets[0] as unknown as Record<string, unknown>).pageSetup as Record<string, unknown>
  const want = { ...setup }
  ok(JSON.stringify(PS.readPageSetup(got)) === JSON.stringify(PS.readPageSetup(want)),
    `the setup comes back from an xlsx round trip (${JSON.stringify(got)})`)

  const sc = await importXlsx((await exportXlsx(wb([table({ scale: 65 })]), {})).bytes, {})
  ok(((sc.sheets[0] as unknown as Record<string, unknown>).pageSetup as Record<string, unknown>).scale === 65, 'a custom scale round-trips')

  const none = await importXlsx(plainBytes, {})
  ok(!('pageSetup' in none.sheets[0]), 'a file with no print elements imports no setup')

  // the attribute mapping, Excel defaults included
  const x = PS.pageSetupFromXl({
    pageSetup: { paperSize: '9', orientation: 'portrait', scale: '100' },
    pageMargins: { left: '1' },
    fitToPage: true,
  })
  ok(x.paper === 'a4' && x.fitWidth === 1 && x.fitHeight === 1 && x.margins === 'wide' && x.scale === undefined,
    `fitToPage with no fitTo attributes is 1x1, scale ignored, 1in margins are wide (${JSON.stringify(x)})`)
  ok(PS.pageSetupFromXl({ printOptions: {} }).gridlines === false, 'printOptions without gridLines means no gridlines (Excel’s default)')
  ok(PS.pageSetupFromXl({ pageSetup: { paperSize: '77' } }).paper === undefined, 'an unknown paper code is left to the reader')

  // Print_Area / Print_Titles codecs
  const names = PS.printNamesXml({ printArea: 'A1:F40', titleRows: '1:2' }, "Bob's", 0)
  ok(names === `<definedName name="_xlnm.Print_Area" localSheetId="0">'Bob''s'!$A$1:$F$40</definedName>` +
    `<definedName name="_xlnm.Print_Titles" localSheetId="0">'Bob''s'!$1:$2</definedName>`,
    `Print_Area / Print_Titles are written sheet-local, quoted (${names})`)
  ok(JSON.stringify(PS.printNameToField('_xlnm.Print_Area', "'S'!$B$2:$D$9,'S'!$F$1:$G$2")) === '{"printArea":"B2:D9"}',
    'Print_Area reads back (first area of several)')
  ok(JSON.stringify(PS.printNameToField('_XLNM.Print_Titles', "'S'!$A:$A,'S'!$1:$3")) === '{"titleRows":"1:3"}',
    'Print_Titles reads back the rows, past a column part')
  ok(PS.printNameToField('_xlnm.Print_Area', '#REF!') === null, 'a broken print area is ignored')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) { console.log(`${failures} FAILURE(S)`); process.exit(1) }
