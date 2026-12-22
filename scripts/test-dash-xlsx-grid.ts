#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash .xlsx rig — A WORKSHEET OPENS AS A SPREADSHEET.
//
//   node scripts/test-dash-xlsx-grid.ts
//
// docs/dash-sheet-kinds.md: ".xlsx import currently lands as a dataset and
// guesses types. It should land as a spreadsheet — that is what an xlsx IS."
// Before this rig an Excel model (title in A1, inputs in B4:B5, =SUM in B6)
// came in as a dataset: the title became a header, the SUM a data row, and
// widths, heights, alignment, wrap and the frozen pane were gone.
//
// What is held here, on REAL .xlsx bytes built with dash's own zip writer:
//   * `layout: 'auto'` (what both import doors pass) lands a model as
//     `kind: 'canvas'` with every cell at its Excel address, and a clean
//     table as a dataset; the function's own default is unchanged;
//   * values, live formulas (that RECOMPUTE), not-live formulas with Excel's
//     cached value + `xlsxF`, number/date/time patterns, bold/fill/borders,
//     alignment, wrap, column widths, row heights, frozen panes, range rules;
//   * export writes the spreadsheet back as a worksheet, and a re-import of
//     that is the same sheet — the round trip;
//   * size guards: a cell past XFD1048576 is refused, a hostile `<col max>`
//     does not loop, and a sheet past GRID_CELL_LIMIT stays a dataset;
//   * an older parse (parseDoc) keeps every new field (PLATFORM §3);
//   * review fixes: an ARRAY formula stays Excel's (cached block + t="array"
//     back out, never a #SPILL! anchor over stale constants); a spreadsheet's
//     reference INTO a dataset is shifted past the header Excel gets; an edited
//     or cleared not-live cell does not get its old formula written back;
//     built-in date-time format 22 keeps its time of day.

import { readFileSync } from 'node:fs'
import { writeZip, readZip } from '../dash/src/zip.ts'
import { importXlsx, exportXlsx, classifyFormat } from '../dash/src/xlsx.ts'
import { recalcWorkbook, workbookSources, cellKey } from '../dash/src/cellformula.ts'
import { parseDoc, type CanvasSheet, type DashDoc, type Sheet } from '../dash/src/model.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const enc = new TextEncoder()
const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const CT = 'http://schemas.openxmlformats.org/package/2006/content-types'

interface SheetSpec { name: string; rows: string; before?: string; after?: string }

async function build(opts: {
  sheets: SheetSpec[]
  shared?: string[]
  numFmts?: string[]
  xfs?: Array<{ fmt?: number; font?: number; fill?: number; border?: number; align?: string }>
  fonts?: string[]
  fills?: string[]
  borders?: string[]
}): Promise<Uint8Array> {
  const shared = opts.shared ?? []
  const numFmts = opts.numFmts ?? []
  const xfs = opts.xfs ?? [{}]
  const fonts = opts.fonts ?? ['<sz val="11"/>']
  const fills = opts.fills ?? ['<patternFill patternType="none"/>', '<patternFill patternType="gray125"/>']
  const borders = opts.borders ?? ['<left/><right/><top/><bottom/><diagonal/>']
  const parts: Array<{ name: string; data: Uint8Array }> = []
  const add = (name: string, s: string) => parts.push({ name, data: enc.encode(s) })
  add('[Content_Types].xml', `<?xml version="1.0"?><Types xmlns="${CT}">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/></Types>')
  add('_rels/.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`)
  add('xl/workbook.xml', `<?xml version="1.0"?><workbook xmlns="${M}" xmlns:r="${R}"><workbookPr/>` +
    `<sheets>${opts.sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`)
  add('xl/_rels/workbook.xml.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    opts.sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
    `<Relationship Id="rIdS" Type="${R}/sharedStrings" Target="sharedStrings.xml"/>` +
    `<Relationship Id="rIdY" Type="${R}/styles" Target="styles.xml"/></Relationships>`)
  add('xl/sharedStrings.xml', `<?xml version="1.0"?><sst xmlns="${M}">${shared.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`)
  add('xl/styles.xml', `<?xml version="1.0"?><styleSheet xmlns="${M}">` +
    (numFmts.length ? `<numFmts count="${numFmts.length}">${numFmts.map((c, i) => `<numFmt numFmtId="${164 + i}" formatCode="${c.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"/>`).join('')}</numFmts>` : '') +
    `<fonts>${fonts.map((f) => `<font>${f}</font>`).join('')}</fonts>` +
    `<fills>${fills.map((f) => `<fill>${f}</fill>`).join('')}</fills>` +
    `<borders>${borders.map((b) => `<border>${b}</border>`).join('')}</borders>` +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs>${xfs.map((x) =>
      `<xf numFmtId="${x.fmt ?? 0}" fontId="${x.font ?? 0}" fillId="${x.fill ?? 0}" borderId="${x.border ?? 0}"` +
      (x.align ? `>${x.align}</xf>` : '/>')).join('')}</cellXfs></styleSheet>`)
  opts.sheets.forEach((s, i) => {
    add(`xl/worksheets/sheet${i + 1}.xml`, `<?xml version="1.0"?><worksheet xmlns="${M}">` +
      (s.before ?? '') + `<sheetData>${s.rows}</sheetData>` + (s.after ?? '') + '</worksheet>')
  })
  return writeZip(parts)
}

const sc = (ref: string, i: number, s?: number) => `<c r="${ref}"${s ? ` s="${s}"` : ''} t="s"><v>${i}</v></c>`
const nc = (ref: string, v: number | string, s?: number) => `<c r="${ref}"${s ? ` s="${s}"` : ''}><v>${v}</v></c>`
const fc = (ref: string, f: string, v: number | string, s?: number) =>
  `<c r="${ref}"${s ? ` s="${s}"` : ''}><f>${f}</f><v>${v}</v></c>`

// The model. Style ids:
//   1 bold + yellow fill   2 bold, centred   3 accounting currency
//   4 date (built-in 14)   5 0.0%            6 wrap   7 time (built-in 20)
//   8 boxed border only    9 currency bold (the total)
const MODEL = {
  shared: ['Budget 2026', 'Item', 'Amount', 'Rent', 'Food', 'Total', 'A long note that wraps', 'Date', 'Share'],
  numFmts: ['_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)', '0.0%'],
  fonts: ['<sz val="11"/>', '<b/><sz val="11"/>'],
  fills: ['<patternFill patternType="none"/>', '<patternFill patternType="gray125"/>',
    '<patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill>'],
  borders: ['<left/><right/><top/><bottom/><diagonal/>',
    '<left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/><diagonal/>'],
  xfs: [
    {},
    { font: 1, fill: 2 },
    { font: 1, align: '<alignment horizontal="center"/>' },
    { fmt: 164 },
    { fmt: 14 },
    { fmt: 165 },
    { align: '<alignment wrapText="1"/>' },
    { fmt: 20 },
    { border: 1 },
    { fmt: 164, font: 1 },
  ],
  sheets: [{
    name: 'Budget',
    before: '<sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="3" topLeftCell="B4" state="frozen"/></sheetView></sheetViews>' +
      '<cols><col min="1" max="1" width="20" customWidth="1"/><col min="30" max="16384" width="9"/></cols>',
    rows:
      `<row r="1" ht="30" customHeight="1">${sc('A1', 0, 1)}${nc('XFE1', 1)}</row>` +
      `<row r="3">${sc('A3', 1, 2)}${sc('B3', 2, 2)}${sc('C3', 7, 2)}${sc('D3', 8, 2)}</row>` +
      `<row r="4">${sc('A4', 3)}${nc('B4', 1200, 3)}${nc('C4', 46023, 4)}${sc('D4', 6, 6)}${nc('E4', 0.5, 7)}<c r="F4" s="8"/></row>` +
      `<row r="5">${sc('A5', 4)}${nc('B5', 300.5, 3)}${nc('C5', 0.15, 5)}<c r="D5" t="b"><v>1</v></c></row>` +
      `<row r="6">${sc('A6', 5, 2)}${fc('B6', 'SUM(B4:B5)', 1500.5, 9)}${fc('C6', 'OFFSET(A4,0,1)', 1200)}</row>`,
    after: '<dataValidations count="1"><dataValidation type="decimal" operator="between" sqref="B4:B5"><formula1>0</formula1><formula2>10000</formula2></dataValidation></dataValidations>',
  }, {
    name: 'Data',
    rows:
      `<row r="1">${sc('A1', 1)}${sc('B1', 2)}</row>` +
      `<row r="2">${sc('A2', 3)}${nc('B2', 1)}</row>` +
      `<row r="3">${sc('A3', 4)}${nc('B3', 2)}</row>` +
      `<row r="4">${sc('A4', 5)}${nc('B4', 3)}</row>`,
  }],
}

const t0 = Date.now()
const bytes = await build(MODEL)
const auto = await importXlsx(bytes, { layout: 'auto', idPrefix: 'x', names: true })
const took = Date.now() - t0
const grid = auto.sheets[0] as CanvasSheet
const data = auto.sheets[1]
const cell = (s: CanvasSheet, k: string) => (s.cells[k] ?? {}) as Record<string, unknown>

console.log('\n— the auto rule: a model is a spreadsheet, a clean table is a dataset')
ok(grid.kind === 'canvas', `a worksheet with a title, a formula and gaps lands as a spreadsheet (kind ${grid.kind})`)
ok(data.kind === 'table', `a header row over typed rows with nothing to report stays a dataset (kind ${data.kind})`)
{
  const legacy = await importXlsx(bytes, { idPrefix: 'x' })
  ok(legacy.sheets.every((s) => s.kind === 'table'),
    'without `layout` the function means what it always meant: every worksheet a dataset (existing callers and rigs)')
  const all = await importXlsx(bytes, { layout: 'grid', idPrefix: 'x' })
  ok(all.sheets.every((s) => s.kind === 'canvas'), "`layout: 'grid'` makes even the clean table a spreadsheet")
}
ok(took < 5000, `and it is quick (${took} ms)`)

console.log('\n— cells where Excel had them')
ok(cell(grid, 'A1').v === 'Budget 2026', 'the title stays in A1 — it is not taken as a column header')
ok(cell(grid, 'A1').bold === true && cell(grid, 'A1').bg === '#ffff00', 'bold and a solid fill come with it')
ok(cell(grid, 'B3').bold === true && cell(grid, 'B3').align === 'center', 'a bold, centred header cell keeps both')
ok(cell(grid, 'B4').v === 1200 && cell(grid, 'B4').format === '$#,##0.00',
  `an accounting code becomes dash's currency pattern, not literal padding (${cell(grid, 'B4').format})`)
ok(cell(grid, 'C4').v === '2026-01-01' && cell(grid, 'C4').format === 'yyyy-mm-dd',
  `a date serial becomes the canonical date text with a date pattern (${cell(grid, 'C4').v})`)
ok(cell(grid, 'C5').v === 0.15 && cell(grid, 'C5').format === '0.0%', 'a percent is NOT multiplied, and keeps its decimals')
ok(cell(grid, 'D4').wrap === true, 'wrapText arrives as wrap')
ok(cell(grid, 'D5').v === true, 'a boolean is a boolean')
ok(cell(grid, 'E4').v === '12:00' && /^hh:mm/.test(String(cell(grid, 'E4').format)), `a time of day is time text (${cell(grid, 'E4').v})`)
ok(cell(grid, 'F4').border === 'trbl' && !('v' in cell(grid, 'F4')), 'a bordered BLANK keeps its box (a form\'s input cell)')
ok(grid.cols?.A === 145, `column A's width arrives in px (${grid.cols?.A})`)
ok(Object.keys(grid.cols ?? {}).length < 40, `a <col> to the right edge of the sheet is not stored 16,000 times (${Object.keys(grid.cols ?? {}).length})`)
ok(grid.rows?.['1'] === 40, `row 1's custom height arrives in px (${grid.rows?.['1']})`)
const fz = grid.frozen as { rows: number; cols: number } | undefined
ok(fz?.rows === 3 && fz?.cols === 1, `the frozen pane is the sheet's own rows and columns (${JSON.stringify(fz)})`)
const dv = grid.validations as Array<{ ref: string; rule: { kind: string; min?: number; max?: number } }> | undefined
ok(dv?.length === 1 && dv[0].ref === 'B4:B5' && dv[0].rule.kind === 'number' && dv[0].rule.max === 10000,
  'a validation keeps its RANGE — nothing is widened to a column on a spreadsheet')
ok(!('XFE1' in grid.cells), 'a cell past XFD is refused, not stored')
ok(auto.findings.some((f) => f.code === 'sheet-too-large' && f.sheet === 'Budget'), 'and the refusal is said')

ok(classifyFormat('_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)') === 'money',
  'Excel\'s accounting code is money: the @ in its TEXT section does not make the cell text')
ok(classifyFormat('@') === 'text' && classifyFormat('0;-0;;@') === 'number', 'a code that IS text still is, and a 4th-section @ is not')

console.log('\n— formulas: live in place, or Excel\'s value with the source kept')
ok(cell(grid, 'B6').f === '=SUM(B4:B5)' && !('v' in cell(grid, 'B6')),
  'SUM(B4:B5) is LIVE at B6 with NO shift — on a spreadsheet B4 is B4')
ok(cell(grid, 'B6').format === '$#,##0.00' && cell(grid, 'B6').bold === true, 'and keeps its pattern and bold')
ok(cell(grid, 'C6').xlsxF === '=OFFSET(A4,0,1)' && cell(grid, 'C6').v === 1200 && !('f' in cell(grid, 'C6')),
  'a function dash lacks keeps Excel\'s cached value and the source verbatim (xlsxF)')
ok(auto.findings.some((f) => f.code === 'formula-not-live' && f.sheet === 'Budget' && /OFFSET/.test(f.message)),
  'and the finding names the function')
ok(auto.findings.some((f) => f.code === 'as-spreadsheet' && f.sheet === 'Budget'), 'the import says the sheet came in as a spreadsheet')
{
  const doc = { sheets: auto.sheets as Sheet[] }
  const v1 = recalcWorkbook(workbookSources(doc)).get(grid.id)?.values.get(cellKey(5, 1))
  ok(v1 === 1500.5, `the live SUM computes Excel's answer (${v1})`)
  ;(grid.cells.B5 as Record<string, unknown>).v = 800
  const v2 = recalcWorkbook(workbookSources(doc)).get(grid.id)?.values.get(cellKey(5, 1))
  ok(v2 === 2000, `and RECOMPUTES when an input changes (${v2})`)
  ;(grid.cells.B5 as Record<string, unknown>).v = 300.5
}

console.log('\n— export, re-import: the round trip')
{
  const doc = { title: 'Model', sheets: [grid], modified: '2026-12-21T00:00:00Z' } as unknown as DashDoc
  const out = await exportXlsx(doc, { at: new Date(Date.UTC(2026, 0, 1)) })
  const parts = await readZip(out.bytes)
  const ws = new TextDecoder().decode(parts.get('xl/worksheets/sheet1.xml'))
  ok(/<c r="B6" s="\d+"><f>SUM\(B4:B5\)<\/f><\/c>/.test(ws), 'the spreadsheet goes out as a worksheet with B6 a real =SUM formula')
  ok(/<pane xSplit="1" ySplit="3" topLeftCell="B4" activePane="bottomRight" state="frozen"\/>/.test(ws), 'with its frozen pane')
  ok(/<col min="1" max="1" width="20.00" customWidth="1"\/>/.test(ws), 'its width in Excel characters')
  ok(/<row r="1" ht="30" customHeight="1">/.test(ws), 'and its row height in points')
  const styles = new TextDecoder().decode(parts.get('xl/styles.xml'))
  ok(/<alignment horizontal="center"\/>/.test(styles) && /wrapText="1"/.test(styles), 'alignment and wrap are in the style table')
  ok(!out.findings.some((f) => f.code === 'sheet-skipped'), 'nothing reports the spreadsheet as skipped')

  const back = await importXlsx(out.bytes, { layout: 'grid', idPrefix: 'y' })
  const g2 = back.sheets[0] as CanvasSheet
  ok(g2.kind === 'canvas', 'it re-imports as a spreadsheet')
  const keys = new Set([...Object.keys(grid.cells), ...Object.keys(g2.cells)])
  const diff: string[] = []
  for (const k of keys) {
    if (JSON.stringify(grid.cells[k]) !== JSON.stringify(g2.cells[k])) {
      diff.push(`${k}: ${JSON.stringify(grid.cells[k])} → ${JSON.stringify(g2.cells[k])}`)
    }
  }
  ok(diff.length === 0, `every cell — value, formula, xlsxF, pattern, appearance — survives the trip${diff.map((d) => `\n          ${d}`).join('')}`)
  ok(JSON.stringify(g2.cols) === JSON.stringify(grid.cols) && JSON.stringify(g2.rows) === JSON.stringify(grid.rows),
    'widths and heights survive the trip')
  ok(JSON.stringify(g2.frozen) === JSON.stringify(grid.frozen), 'the frozen pane survives the trip')
  const dv2 = g2.validations as typeof dv
  ok(dv2?.length === 1 && dv2[0].ref === 'B4:B5' && dv2[0].rule.min === 0 && dv2[0].rule.max === 10000,
    'the range rule survives the trip')

  // A currency other than $ must be QUOTED for Excel, and read back unquoted.
  const gbp = { ...grid, cells: { A1: { v: 5, format: '£#,##0.00' }, A2: { v: 'x', format: '@' } } } as CanvasSheet
  const o2 = await exportXlsx({ title: 'g', sheets: [gbp] } as unknown as DashDoc, { at: new Date(0) })
  const st2 = new TextDecoder().decode((await readZip(o2.bytes)).get('xl/styles.xml'))
  ok(st2.includes('formatCode="&quot;£&quot;#,##0.00"'), 'a £ prefix goes out quoted, as Excel requires')
  const b2 = (await importXlsx(o2.bytes, { layout: 'grid', idPrefix: 'z' })).sheets[0] as CanvasSheet
  ok(b2.cells.A1?.format === '£#,##0.00' && b2.cells.A2?.format === '@', 'and comes back as dash wrote it')
}

console.log('\n— size: a sheet past the spreadsheet budget stays a dataset')
{
  let rows = ''
  for (let r = 1; r <= 200_001; r++) rows += `<row r="${r}"><c r="A${r}"><v>${r}</v></c></row>`
  const big = await build({ sheets: [{ name: 'Big', rows }] })
  const r = await importXlsx(big, { layout: 'grid', idPrefix: 'b' })
  ok(r.sheets[0].kind === 'table', '200,001 filled cells land as a dataset, even when asked for a spreadsheet')
  ok(r.findings.some((f) => f.code === 'sheet-too-large'), 'and the import says why')
}

console.log('\n— a hostile <col max> is clamped to the sheet, not looped over')
{
  const hostile = await build({
    sheets: [{
      name: 'H', before: '<cols><col min="1" max="99999999" width="9"/></cols>',
      rows: `<row r="1">${nc('A1', 1)}</row>`,
    }],
  })
  const t1 = Date.now()
  let res: Awaited<ReturnType<typeof importXlsx>> | null = null
  let threw = ''
  try { res = await importXlsx(hostile, { layout: 'grid', idPrefix: 'h' }) } catch (e) { threw = String(e) }
  ok(!threw && !!res, `max="99999999" does not throw${threw ? ` (threw ${threw})` : ''}`)
  ok(Date.now() - t1 < 2000, `and does not spin (${Date.now() - t1} ms)`)
}

console.log('\n— review: an array formula stays Excel\'s, block and all')
{
  const ARR = await build({
    sheets: [{
      name: 'Arr',
      rows:
        `<row r="1">${nc('A1', 1)}${nc('B1', 10)}<c r="C1"><f t="array" ref="C1:C3">A1:A3*B1:B3</f><v>10</v></c><c r="D1"><f t="array" ref="D1">SUM(A1:A3*B1:B3)</f><v>140</v></c></row>` +
        `<row r="2">${nc('A2', 2)}${nc('B2', 20)}${nc('C2', 40)}</row>` +
        `<row r="3">${nc('A3', 3)}${nc('B3', 30)}${nc('C3', 90)}</row>`,
    }],
  })
  const r = await importXlsx(ARR, { layout: 'grid', idPrefix: 'a' })
  const g = r.sheets[0] as CanvasSheet
  ok(!('f' in cell(g, 'C1')) && cell(g, 'C1').xlsxF === '=A1:A3*B1:B3' && cell(g, 'C1').v === 10 &&
    cell(g, 'C1').xlsxArray === 'C1:C3', `a multi-cell array formula is NOT made live: cached 10, source and block kept (${JSON.stringify(g.cells.C1)})`)
  ok(cell(g, 'C2').v === 40 && cell(g, 'C3').v === 90, 'its covered cells keep Excel\'s results')
  ok(cell(g, 'D1').xlsxArray === 'D1' && cell(g, 'D1').v === 140, 'a single-cell array formula is kept the same way')
  const rc = recalcWorkbook(workbookSources({ sheets: r.sheets as Sheet[] })).get(g.id)
  const c1 = rc?.values.get(cellKey(0, 2))
  ok(c1 === undefined || c1 === 10, `nothing computes C1 into #SPILL! (${JSON.stringify(c1)})`)
  ok(r.findings.some((f) => f.code === 'formula-not-live' && /array/i.test(f.message)), 'the finding says they are array formulas')
  const out = await exportXlsx({ title: 'a', sheets: [g] } as unknown as DashDoc, { at: new Date(0) })
  const ws = new TextDecoder().decode((await readZip(out.bytes)).get('xl/worksheets/sheet1.xml'))
  ok(/<c r="C1" s="\d+"><f t="array" ref="C1:C3">A1:A3\*B1:B3<\/f><v>10<\/v><\/c>/.test(ws), 'export writes C1 back as <f t="array" ref="C1:C3">')
  ok(/<f t="array" ref="D1">SUM\(A1:A3\*B1:B3\)<\/f>/.test(ws), 'and D1 as a one-cell array')
  const back = (await importXlsx(out.bytes, { layout: 'grid', idPrefix: 'b' })).sheets[0] as CanvasSheet
  ok(cell(back, 'C1').xlsxArray === 'C1:C3' && cell(back, 'C2').v === 40, 'and it re-imports as the same block')
  // the dataset door: an array formula is not live there either
  const ds = await importXlsx(ARR, { layout: 'table', idPrefix: 'd' })
  const over = Object.values((ds.sheets[0] as { cells?: Record<string, Record<string, unknown>> }).cells ?? {})
  ok(over.some((o) => o.xlsxArray && o.xlsxF) && !over.some((o) => typeof o.f === 'string' && /A1:A3|A\d:A\d/.test(o.f as string)),
    'the dataset import keeps array formulas as Excel\'s too')
}

console.log('\n— review: a spreadsheet\'s reference into a dataset clears the header Excel adds')
{
  const dataSheet = data as Sheet
  const calc = {
    id: 'calc', name: 'Calc', kind: 'canvas',
    cells: { A1: { f: '=Data!B1*2' }, A2: { f: '=SUM(Data!B1:B3)' }, A3: { f: "=SUM('Data'!$B$1:B$3)" }, A4: { f: '=B9+1' } },
  } as unknown as CanvasSheet
  const doc = { title: 'x', sheets: [dataSheet, calc] } as unknown as DashDoc
  const rc = recalcWorkbook(workbookSources(doc)).get('calc')
  ok(rc?.values.get(cellKey(0, 0)) === 2 && rc?.values.get(cellKey(1, 0)) === 6,
    `dash reads Data!B1 as the first DATA row (${rc?.values.get(cellKey(0, 0))}, ${rc?.values.get(cellKey(1, 0))})`)
  const out = await exportXlsx(doc, { at: new Date(0) })
  const ws = new TextDecoder().decode((await readZip(out.bytes)).get('xl/worksheets/sheet2.xml'))
  ok(ws.includes('<f>Data!B2*2</f>'), 'Excel gets Data!B2 — the row under the header')
  ok(ws.includes('<f>SUM(Data!B2:B4)</f>'), 'and SUM(Data!B2:B4), not the header plus two values')
  ok(ws.includes("<f>SUM('Data'!$B$2:B$4)</f>"), '$ and quoting kept, the row still moved')
  ok(ws.includes('<f>B9+1</f>'), 'a reference on the spreadsheet itself does not move')

  // A dataset's own formula reaching ANOTHER dataset was written a row short
  // too, and a sheet renamed for Excel kept its old name in every qualifier.
  const d0 = dataSheet as unknown as { columns: Array<{ id: string }>; rids: Array<[number, number]> }
  const key = `${d0.columns[1].id}:${d0.rids[0][0]}`
  const other = { ...dataSheet, id: 'oth', name: 'Other', cells: { [key]: { f: "='Data*'!B1+Data2!B2" } } } as unknown as Sheet
  const renamed = { ...dataSheet, id: 'd2', name: 'Data*' } as unknown as Sheet
  const d2 = { ...dataSheet, id: 'd3', name: 'Data2' } as unknown as Sheet
  const o2 = await exportXlsx({ title: 'y', sheets: [renamed, d2, other] } as unknown as DashDoc, { at: new Date(0) })
  const w3 = new TextDecoder().decode((await readZip(o2.bytes)).get('xl/worksheets/sheet3.xml'))
  const nm = o2.findings.find((f) => f.code === 'renamed-sheet')
  ok(!!nm && /<f>'Data-'!B2\+Data2!B3<\/f>/.test(w3),
    `a dataset formula into other datasets moves down a row, and the renamed sheet is respelled (${/<f>[^<]*<\/f>/.exec(w3)?.[0]})`)
}

console.log('\n— review: an edited or cleared not-live cell does not get its old formula back')
{
  const base = cell(grid, 'C6')
  ok(base.xlsxV === 1200, 'the import records the value the source was kept against (xlsxV)')
  // What EVERY canvas editor does to a cell (cellprops.ts coerceInput, grid.ts,
  // pastespecial.ts, tocolumns.ts): drop v and f, keep the rest — xlsxF and
  // xlsxV included, because none of them knows those fields.
  const { v: _v, f: _f, ...rest } = grid.cells.C6 as Record<string, unknown>
  const typed = { ...rest, v: 99 }
  const cleared = rest
  const mk = (c: unknown) => ({ title: 'e', sheets: [{ ...grid, cells: { C6: c } }] } as unknown as DashDoc)
  const ws = async (d: DashDoc) => new TextDecoder().decode((await readZip((await exportXlsx(d, { at: new Date(0) })).bytes)).get('xl/worksheets/sheet1.xml'))
  const w1 = await ws(mk(typed))
  ok(/<c r="C6"[^>]*><v>99<\/v><\/c>/.test(w1) && !w1.includes('OFFSET'), 'typing 99 over it exports 99, not OFFSET(...) that Excel would recalc back to 1200')
  const w2 = await ws(mk(cleared))
  ok(!w2.includes('OFFSET'), 'clearing it exports no formula')
  const w3 = await ws(mk(base))
  ok(/<c r="C6" s="\d+"><f>OFFSET\(A4,0,1\)<\/f><v>1200<\/v><\/c>/.test(w3), 'an untouched one still goes back as Excel wrote it')
}

console.log('\n— review: built-in date-time format 22 keeps its time of day')
{
  const DT = await build({
    xfs: [{}, { fmt: 22 }],
    sheets: [{ name: 'T', rows: `<row r="1">${nc('A1', 46023.5, 1)}</row><row r="3">${nc('C3', 1)}</row>` }],
  })
  const g = (await importXlsx(DT, { layout: 'grid', idPrefix: 't' })).sheets[0] as CanvasSheet
  ok(cell(g, 'A1').v === '2026-01-01 12:00' && /h/.test(String(cell(g, 'A1').format)), `46023.5 under format 22 is 2026-01-01 12:00 (${JSON.stringify(g.cells.A1)})`)
  const ws = new TextDecoder().decode((await readZip((await exportXlsx({ title: 't', sheets: [g] } as unknown as DashDoc, { at: new Date(0) })).bytes)).get('xl/worksheets/sheet1.xml'))
  ok(/<c r="A1" s="\d+"><v>46023\.5<\/v><\/c>/.test(ws), 'and goes back out as 46023.5, the noon kept')
  ok(classifyFormat('m/d/yyyy h:mm') === 'date', 'format 22\'s own code still classifies as a date')
}

console.log('\n— merges, page setup and the _xlfn spelling travel both ways on a spreadsheet')
{
  const X = await build({
    sheets: [{
      name: 'M', rows: `<row r="1"><c r="A1" t="str"><v>Title</v></c></row><row r="3"><c r="A3"><f>_xlfn.LET(_xlpm.x,2,_xlpm.x*3)</f><v>6</v></c></row>`,
      after: '<mergeCells count="3"><mergeCell ref="A1:C1"/><mergeCell ref="B1:D2"/><mergeCell ref="E1:E4"/></mergeCells>'
        + '<conditionalFormatting sqref="A1:A9"><cfRule type="cellIs" priority="1" operator="greaterThan"><formula>1</formula></cfRule></conditionalFormatting>'
        + '<pageSetup orientation="landscape" paperSize="9"/>',
    }],
  })
  const r = await importXlsx(X, { layout: 'grid', idPrefix: 'm' })
  const g = r.sheets[0] as CanvasSheet
  ok(JSON.stringify(g.merges) === '[{"r0":0,"c0":0,"r1":0,"c1":2},{"r0":0,"c0":4,"r1":3,"c1":4}]', `both good merges stay merged (${JSON.stringify(g.merges)})`)
  const said = r.findings.filter((f) => f.code === 'merged-cells')
  ok(said.length === 1 && said[0].message.includes('B1:D2') && !said[0].message.includes('A1:C1'), 'only the overlapping one is reported')
  ok(r.findings.some((f) => f.code === 'conditional-format' && /: 1 /.test(f.message)), 'a conditional format a spreadsheet cannot hold is counted')
  ok((g as unknown as { pageSetup?: { orientation?: string } }).pageSetup?.orientation === 'landscape', 'page setup is read')
  ok(cell(g, 'A3').f === '=LET(x,2,x*3)', `LET is live, without its prefixes (${cell(g, 'A3').f})`)
  const ws = new TextDecoder().decode((await readZip((await exportXlsx({ title: 't', sheets: [g] } as unknown as DashDoc, { at: new Date(0) })).bytes)).get('xl/worksheets/sheet1.xml'))
  ok(/<\/sheetData><mergeCells count="2"><mergeCell ref="A1:C1"\/><mergeCell ref="E1:E4"\/><\/mergeCells>/.test(ws), 'merges go back out right after the cells')
  ok(ws.includes('_xlfn.LET(_xlpm.x,2,_xlpm.x*3)'), 'and LET with the prefixes Excel needs')
  ok(/orientation="landscape"/.test(ws) && ws.indexOf('<mergeCells') < ws.indexOf('<pageSetup'), 'and the page setup after them')
  ok(/<dimension ref="A1:E4"\/>/.test(ws), `the sheet's extent covers its merges (${/<dimension[^>]*>/.exec(ws)?.[0]})`)
}

console.log('\n— the format: an older reader keeps what it does not know (PLATFORM §3)')
{
  const doc = {
    format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId: 'd-1', title: 'T', sheets: [grid],
  }
  const res = parseDoc(JSON.stringify(doc))
  const s = res.ok ? res.doc.sheets[0] as CanvasSheet : null
  ok(!!s && s.kind === 'canvas', 'the imported spreadsheet parses')
  ok(!!s && JSON.stringify(s.frozen) === JSON.stringify(grid.frozen) &&
    JSON.stringify(s.validations) === JSON.stringify(grid.validations) &&
    (s.cells.C6 as Record<string, unknown>).xlsxF === '=OFFSET(A4,0,1)' &&
    (s.cells.C6 as Record<string, unknown>).xlsxV === 1200,
  'frozen, validations, xlsxF and xlsxV are preserved verbatim by parse')
}

console.log('\n— the bounds are the grid\'s bounds')
{
  const g = readFileSync(new URL('../dash/src/grid.ts', import.meta.url), 'utf8')
  const x = readFileSync(new URL('../dash/src/xlsx.ts', import.meta.url), 'utf8')
  const num = (src: string, name: string) => /=\s*([\d_]+)/.exec(src.slice(src.indexOf(name)))?.[1]
  ok(num(g, 'CANVAS_MAX_ROWS =') === num(x, 'SHEET_MAX_ROWS ='), 'SHEET_MAX_ROWS equals the grid\'s CANVAS_MAX_ROWS')
  ok(num(g, 'CANVAS_MAX_COLS =') === num(x, 'SHEET_MAX_COLS ='), 'SHEET_MAX_COLS equals the grid\'s CANVAS_MAX_COLS')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
