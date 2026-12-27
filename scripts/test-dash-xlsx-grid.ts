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
import { formatValue, shownCode } from '../dash/src/format.ts'
import { canvasShown } from '../dash/src/canvascell.ts'
import { recalcWorkbook, workbookSources, cellKey } from '../dash/src/cellformula.ts'
import { parseDoc, type CanvasSheet, type DashDoc, type Sheet } from '../dash/src/model.ts'
import { registerHooks } from 'node:module'
registerHooks({ load: (u: string, c: unknown, n: (u: string, c: unknown) => unknown) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
const { coerceInput, enteredForm } = await import('../dash/src/cellprops.ts')

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string, why?: unknown) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}${why === undefined ? '' : `\n        ${JSON.stringify(why).slice(0, 1500)}`}`) } else console.log(`  ok    ${msg}`)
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
      `<row r="6">${sc('A6', 5, 2)}${fc('B6', 'SUM(B4:B5)', 1500.5, 9)}${fc('C6', 'ERF(A4)', 1200)}</row>`,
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
ok(cell(grid, 'B4').v === 1200 && canvasShown(cell(grid, 'B4'), 1200).trim() === '$1,200.00' && canvasShown(cell(grid, 'B4'), -5).trim() === '$(5.00)',
  `an accounting code is kept, and shows a sum and a negative as Excel does, not its padding (${canvasShown(cell(grid, 'B4'), 1200)}, ${canvasShown(cell(grid, 'B4'), -5)})`)
{ // codes that a prefix, digits and decimals cannot say were cut down to those: 12000 under `0.0,"k"` showed 12000.0k, and 36:00 showed 1.5
  const l: Array<[string, number, string]> = [['0.0,"k"', 12000, '12.0k'], ['000-0000', 5551234, '555-1234'], ['# ?/?', 1.25, '1 1/4'], ['00000', 42, '00042'], ['0.00E+00', 12345, '1.23E+04'], ['[h]:mm', 1.5, '36:00'], ['#,##0.00;[Red]-#,##0.00', -5, '-5.00'], ['0 "kg"', 5, '5 kg'], ['#,##0', 1200, '1,200']]
  const styles = `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts>${l.map(([c], i) => `<numFmt numFmtId="${170 + i}" formatCode="${c.replace(/"/g, '&quot;')}"/>`).join('')}</numFmts><cellXfs>${l.map((_, i) => `<xf numFmtId="${170 + i}"/>`).join('')}</cellXfs></styleSheet>`
  const pkg = await readZip((await exportXlsx({ title: 'f', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: { B9: { v: 1 } } }] } as unknown as DashDoc, { at: new Date(0) })).bytes), enc = new TextEncoder(), part = (n: string) => new TextDecoder().decode(pkg.get(n)!)
  const sheet = part('xl/worksheets/sheet1.xml').replace(/<sheetData>.*<\/sheetData>/s, `<sheetData>${l.map(([, v], i) => `<row r="${i + 1}"><c r="A${i + 1}" s="${i}"><v>${v}</v></c><c r="C${i + 1}" t="str"><v>x</v></c></row>`).join('')}</sheetData>`)
  const files = [...pkg.keys()].map((name) => ({ name, data: name === 'xl/styles.xml' ? enc.encode(styles) : name === 'xl/worksheets/sheet1.xml' ? enc.encode(sheet) : pkg.get(name)! }))
  const once = (await importXlsx(await writeZip(files), { layout: 'grid' })).sheets[0] as CanvasSheet, show = (s: CanvasSheet) => l.map((_, i) => canvasShown(cell(s, `A${i + 1}`), cell(s, `A${i + 1}`).v).trim())
  ok(JSON.stringify(show(once)) === JSON.stringify(l.map((x) => x[2])), `Excel's own number formats show what Excel shows (${show(once).join(' | ')})`)
  const out = (await exportXlsx({ title: 'f', sheets: [once] } as unknown as DashDoc, { at: new Date(0) })).bytes, st = new TextDecoder().decode((await readZip(out)).get('xl/styles.xml')), twice = (await importXlsx(out, { layout: 'grid' })).sheets[0] as CanvasSheet
  ok(l.slice(0, 7).every(([c]) => st.includes(`formatCode="${c.replace(/"/g, '&quot;')}"`)) && JSON.stringify(show(twice)) === JSON.stringify(show(once)), 'and go back as they were')
  const bad = (await readZip((await exportXlsx({ title: 'f', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 5, format: '0.0,k;junk' } } }] } as unknown as DashDoc, { at: new Date(0) })).bytes)).get('xl/styles.xml')
  { // what a cell with such a code offers for editing reads back as the same number, and with a digit changed as another number
    const codes = ['_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)', '_-* #,##0.00 [$€-407]_-;-* #,##0.00 [$€-407]_-;_-* "-"??_-', '$#,##0_);($#,##0)', '$#,##0.00_);[Red]($#,##0.00)', '[Red]0.00', '[Color10]0;-0', '+0.0;-0.0;0', '[>=1000]0.0,"k";0', '[$-407][h]:mm', '[h]:mm', '# ?/?', '000-0000', '0.00E+00', '$#,##0.00', '0.0%', '0.00%;[Red]-0.00%', '£#,##0.00', '0 kg']
    const wrong = codes.flatMap((format) => [1200.5, -1200.5, 1.5, 0.256].filter((v) => { const f = enteredForm({ v, format }), again = coerceInput({ v, format }, f), more = coerceInput({ v, format }, f.replace(/\d/, '7')); return again?.v !== v || typeof more?.v !== 'number' || again.format !== format }).map((v) => `${format} ${v}: ${enteredForm({ v, format })}`))
    ok(!wrong.length, `a cell with a whole code can be edited digit by digit and stays a number (${codes.length} codes)`, wrong)
    const h = (x: string) => coerceInput({ v: 1.5, format: '[h]:mm' }, x)?.v; ok(h('40:00') === 40 / 24 && h('9:30') === '09:30' && h('-1:30') === -1.5 / 24 && h('x') === 'x', '40:00 typed where hours past a day are shown is forty hours', [h('40:00'), h('9:30')])
    const got = (await importXlsx(await writeZip([...pkg.keys()].map((name) => ({ name, data: name === 'xl/styles.xml' ? enc.encode(styles.replace(/<numFmts>.*<\/numFmts>/s, '<numFmts><numFmt numFmtId="170" formatCode="[h]:mm"/><numFmt numFmtId="171" formatCode="h:mm"/><numFmt numFmtId="172" formatCode="mm:ss.0"/><numFmt numFmtId="173" formatCode="[$€-407] #,##0.00"/></numFmts>')) : name === 'xl/worksheets/sheet1.xml' ? enc.encode(part(name).replace(/<sheetData>.*<\/sheetData>/s, '<sheetData><row r="1"><c r="A1" s="0"><v>0.256</v></c><c r="B1" s="1"><v>1.5</v></c><c r="C1" s="2"><v>0.75</v></c><c r="D1" s="3"><v>5</v></c><c r="F1" t="str"><v>x</v></c></row></sheetData>')) : pkg.get(name)! }))), { layout: 'grid' })).sheets[0] as CanvasSheet
    const said = ['A1', 'B1', 'C1', 'D1'].map((k) => canvasShown(cell(got, k), cell(got, k).v).replace(/\u00a0/g, ' ')); ok(JSON.stringify(said) === '["6:08","12:00","00:00.0","€ 5.00"]', 'hours without their seconds, a time past a day, tenths of a second, and the space after a sign, as Excel shows them', said)
    const send = async (l: string[]) => [...new TextDecoder().decode((await readZip((await exportXlsx({ title: 'f', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: Object.fromEntries(l.map((format, i) => [`A${i + 1}`, { v: 1.5, format }])) }] } as unknown as DashDoc, { at: new Date(0) })).bytes)).get('xl/styles.xml')).matchAll(/formatCode="([^"]*)"/g)].map((m) => m[1].replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&'))
    const back = new TextDecoder().decode((await readZip((await exportXlsx({ title: 'f', sheets: [got] } as unknown as DashDoc, { at: new Date(0) })).bytes)).get('xl/worksheets/sheet1.xml')), sent = ['A1', 'B1', 'C1'].map((k) => Number(new RegExp(`<c r="${k}" s="\\d+"><v>([^<]*)</v>`).exec(back)?.[1])); ok(Math.abs(sent[0] - 0.256) < 1e-5 && sent[1] === 1.5 && sent[2] === 0.75, 'and they go out as numbers that Excel adds up', sent)
    { // about 150 formats go out and come back, and show the same: Excel's look (numfmt.ts, against Microsoft's rules) of what was written, and dash's of what it had
      const N = [0, -7, 0.005, 1234.5, 2345678.9, 0.25, 45], units = ['h', 'min', 'mins', 'sec', 's', 'ms', 'd', 'days', 'mo', 'months', 'y', 'years', 'g', 'kg', 'mg', 'e', 'b', 'n', 'Stk', 'Stück', 'items', 'shares', 'm', 'mm', 'km/h', 'sq m', 'MB', 'CHF', 'SEK', 'kr', 'zł', 'USD', 'R$', 'x', 'Std.', '°C', '人']
      const dash = [...units.flatMap((u) => [`0 ${u}`, `#,##0.00 ${u}`]), ...['CHF', 'US$', 'R$', 'S/', 'kr', '€', '£', 'zł', '¥'].map((u) => `${u} #,##0.00`), '0', '0.00', '#,##0', '#,##0.00', '0%', '0.0%', '$#,##0.00']
      const codes = ['0" h"', '0.0" h"', '0\\h', '0\\ \\h', '#,##0.00" CHF"', '"CHF "#,##0.00', '[$CHF-807] #,##0.00', '#,##0.00 [$kr-41D]', '[$zł-415]#,##0.00', '#,##0.00 €;[Red]-#,##0.00 €', '£0.00;[Red]-£0.00', '0.00;-0.00;0.00;@', '0.00;\\-0.00', '0" h";[Red]-0" h"', '0" min";-0" min";"none"', '[>=60]0" big";0" small"', '[Blue]0.0" g"', '[Red]0" days"', '0.0,"k"', '0.0,,"M"', '[>=1000]0.0,"k";0', '#,##0_);(#,##0)', '#,##0.00_);[Red](#,##0.00)', '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)', '_-* #,##0.00 [$€-407]_-;-* #,##0.00 [$€-407]_-;_-* "-"?? [$€-407]_-;_-@_-', '0;-0;"zero"', '0;;', '+0;-0;0', '00000', '000-0000', '(000) 000-0000', '# ?/?', '# ??/??', '# ?/8', '0.00E+00', '##0.0E+0', '#.##', '0.???', '#\\ ##0.00', '0.0"°"', '"No. "0', 'General', 'General" kg"', '[h]:mm', '[h]:mm:ss', '[mm]:ss', '[h]"h "mm"m"', '[h]:mm;[Red]-[h]:mm', '0" sec"', '0" y"', '0" e"', '0" b"', '0" n"']
      const shown = (s: CanvasSheet, r: number, v: number) => canvasShown({ v, format: cell(s, `A${r + 1}`)?.format }, v).replace(/[\u00a0\u202f]/g, ' ').trim(), truth = (code: string, v: number) => (code === 'General' ? canvasShown({ v }, v) : shownCode(v, code)?.text ?? '').replace(/[\u00a0\u202f]/g, ' ').trim()
      const written = async (cells: Record<string, unknown>) => { const { bytes } = await exportXlsx({ title: 'f', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells }] } as unknown as DashDoc, { at: new Date(0) }), pk = await readZip(bytes), st = new TextDecoder().decode(pk.get('xl/styles.xml')), sh = new TextDecoder().decode(pk.get('xl/worksheets/sheet1.xml')), xf = [...st.slice(st.indexOf('<cellXfs')).matchAll(/<xf numFmtId="(\d+)"/g)].map((m) => m[1]), id = new Map([...st.matchAll(/numFmtId="(\d+)" formatCode="([^"]*)"/g)].map((m) => [m[1], m[2].replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&')])); return { bytes, code: (r: number) => { const s = new RegExp(`<c r="A${r + 1}" s="(\\d+)"`).exec(sh)?.[1]; return s === undefined ? '' : id.get(xf[Number(s)]) ?? 'General' } } }
      const bad: string[] = [], beside = { B1: { v: 'text', format: '0 h' }, B2: { format: '0 h' } }
      const one = await written({ ...Object.fromEntries(dash.map((format, i) => [`A${i + 1}`, { v: 45, format }])), ...beside }), home = (await importXlsx(one.bytes, { layout: 'grid' })).sheets[0] as CanvasSheet
      dash.forEach((format, i) => { for (const v of N) { const was = canvasShown({ v, format }, v).replace(/[\u00a0\u202f]/g, ' ').trim(), xl = truth(one.code(i), v), back = shown(home, i, v); if (was !== xl || was !== back) bad.push(`${format} ${v}: ${was} | ${one.code(i)} ${xl} | ${back}`) } })
      ok(!bad.length && canvasShown(cell(home, 'B1'), cell(home, 'B1').v) === 'text', `${dash.length} formats with units and currencies: the same in Excel and back`, bad.slice(0, 12))
      const css = (l: string[]) => `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts>${l.map((c, i) => `<numFmt numFmtId="${170 + i}" formatCode="${c.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}"/>`).join('')}</numFmts><cellXfs>${l.map((_, i) => `<xf numFmtId="${170 + i}"/>`).join('')}</cellXfs></styleSheet>`
      const came = (await importXlsx(await writeZip([...pkg.keys()].map((name) => ({ name, data: name === 'xl/styles.xml' ? enc.encode(css(codes)) : name === 'xl/worksheets/sheet1.xml' ? enc.encode(part(name).replace(/<sheetData>.*<\/sheetData>/s, `<sheetData>${codes.map((_, i) => `<row r="${i + 1}"><c r="A${i + 1}" s="${i}"><v>45</v></c><c r="C${i + 1}" t="str"><v>x</v></c></row>`).join('')}</sheetData>`)) : pkg.get(name)! }))), { layout: 'grid' })).sheets[0] as CanvasSheet
      const two = await written(came.cells as Record<string, unknown>), miss: string[] = []
      codes.forEach((c, i) => { for (const v of N) { const xl = truth(c, v), here = shown(came, i, v), again = truth(two.code(i), v); if (xl !== here || xl !== again) miss.push(`${c} ${v}: ${xl} | ${here} | ${two.code(i)} ${again}`) } })
      ok(!miss.length, `${codes.length} of Excel's codes: dash shows what Excel shows, and so does what goes back`, miss.slice(0, 12))
      const words = ['yyyy"年"m"月"d"日"', 'd-mmm-yy;@', '[$-409]d\\-mmm\\-yy;@', 'd" de "mmmm', 'h"時"mm"分"'], day = (await importXlsx(await writeZip([...pkg.keys()].map((name) => ({ name, data: name === 'xl/styles.xml' ? enc.encode(css(words)) : name === 'xl/worksheets/sheet1.xml' ? enc.encode(part(name).replace(/<sheetData>.*<\/sheetData>/s, `<sheetData>${words.map((_, i) => `<row r="${i + 1}"><c r="A${i + 1}" s="${i}"><v>${i === 4 ? 0.75 : 46000}</v></c><c r="C${i + 1}" t="str"><v>x</v></c></row>`).join('')}</sheetData>`)) : pkg.get(name)! }))), { layout: 'grid' })).sheets[0] as CanvasSheet, said = words.map((_, i) => canvasShown(cell(day, `A${i + 1}`), cell(day, `A${i + 1}`).v)), outw = await written(day.cells as Record<string, unknown>)
      ok(JSON.stringify(said) === '["2025年12月9日","9-Dec-25","9-Dec-25","9 de December","18時00分"]' && ['yyyy"年"m"月"d"日"', 'd-mmm-yy'].every((c, i) => outw.code(i) === c), 'days with words between their parts, and d-mmm-yy;@', [said, words.map((_, i) => outw.code(i))])
    }
    { // Excel's own formats 0 to 49 stand in a file by number alone, without their code
      const num: Record<number, string> = { 0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 5: '$#,##0_);($#,##0)', 6: '$#,##0_);[Red]($#,##0)', 7: '$#,##0.00_);($#,##0.00)', 8: '$#,##0.00_);[Red]($#,##0.00)', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??', 37: '#,##0_);(#,##0)', 38: '#,##0_);[Red](#,##0)', 39: '#,##0.00_);(#,##0.00)', 40: '#,##0.00_);[Red](#,##0.00)', 41: '_(* #,##0_);_(* (#,##0);_(* "-"_);_(@_)', 42: '_($* #,##0_);_($* (#,##0);_($* "-"_);_(@_)', 43: '_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)', 44: '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 48: '##0.0E+0' }
      const day: Record<number, [string, string]> = { 14: ['3/4/2026', '14'], 15: ['4-Mar-26', 'd-mmm-yy'], 16: ['4-Mar', 'd-mmm'], 17: ['Mar-26', 'mmm-yy'], 18: ['6:00 PM', 'h:mm AM/PM'], 19: ['6:00:00 PM', 'h:mm:ss AM/PM'], 20: ['18:00', 'h:mm'], 21: ['18:00:00', 'h:mm:ss'], 22: ['3/4/2026 18:00', '22'] }
      const ids = Array.from({ length: 50 }, (_, i) => i), V = [12000, -12000, 0, 1.5, 0.256], letter = 'ABCDE', serial = (id: number) => (id < 18 ? 46085 : id === 22 ? 46085.75 : 0.75)
      const byId = `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs>${ids.map((i) => `<xf numFmtId="${i}"/>`).join('')}</cellXfs></styleSheet>`
      const rows = ids.filter((i) => num[i] || day[i] || i === 49).map((i) => `<row r="${i + 1}">${(num[i] ? V : [day[i] ? serial(i) : 7]).map((v, c) => `<c r="${letter[c]}${i + 1}" s="${i}"><v>${v}</v></c>`).join('')}<c r="H${i + 1}" t="str"><v>x</v></c></row>`).join('')
      const got = (await importXlsx(await writeZip([...pkg.keys()].map((name) => ({ name, data: name === 'xl/styles.xml' ? enc.encode(byId) : name === 'xl/worksheets/sheet1.xml' ? enc.encode(part(name).replace(/<sheetData>.*<\/sheetData>/s, `<sheetData>${rows}</sheetData>`)) : pkg.get(name)! }))), { layout: 'grid' })).sheets[0] as CanvasSheet
      const pk = await readZip((await exportXlsx({ title: 'f', sheets: [got] } as unknown as DashDoc, { at: new Date(0) })).bytes), st = new TextDecoder().decode(pk.get('xl/styles.xml')), sh = new TextDecoder().decode(pk.get('xl/worksheets/sheet1.xml')), xf = [...st.slice(st.indexOf('<cellXfs')).matchAll(/<xf numFmtId="(\d+)"/g)].map((m) => m[1]), id = new Map([...st.matchAll(/numFmtId="(\d+)" formatCode="([^"]*)"/g)].map((m) => [m[1], m[2].replace(/&quot;/g, '"')])), sent = (k: string) => { const m = new RegExp(`<c r="${k}" s="(\\d+)"( t="s")?><v>([^<]*)`).exec(sh), n = m ? xf[Number(m[1])] : ''; return { code: n === '0' ? 'General' : id.get(n) ?? n, v: m?.[2] ? 'text' : Number(m?.[3]) } }
      const flat = (x: string) => x.replace(/[\u00a0\u202f]/g, ' ').trim(), bad: string[] = []
      for (const [i, code] of Object.entries(num)) V.forEach((v, c) => { if (v < 0 && /ss/.test(code)) return; /* (Excel has #### for less than no time, dash the number) */ const k = `${letter[c]}${Number(i) + 1}`, want = code === 'General' ? canvasShown({ v }, v) : flat(shownCode(v, code)?.text ?? ''), here = flat(canvasShown(cell(got, k), cell(got, k).v)), out = sent(k), xl = out.code === 'General' ? canvasShown({ v }, v) : flat(shownCode(v, out.code)?.text ?? ''); if (here !== want || xl !== want || Math.abs(Number(out.v) - v) > 1e-5) bad.push(`${i} ${code} ${v}: ${want} | ${here} | ${out.code} ${xl} ${out.v}`) })
      for (const [i, [want, code]] of Object.entries(day)) { const k = `A${Number(i) + 1}`, here = flat(canvasShown(cell(got, k), cell(got, k).v)), out = sent(k); if (here !== want || out.code !== code || Math.abs(Number(out.v) - serial(Number(i))) > 1e-5) bad.push(`${i}: ${want} | ${here} | ${out.code} ${out.v}`) }
      ok(!bad.length && cell(got, 'A50').format === '@' && !JSON.stringify([38, 39, 40, 41].map((r) => cell(got, `A${r}`))).includes('$'), `Excel's own formats, by number: ${Object.keys(num).length} of numbers and ${Object.keys(day).length} of days show what they say and go back as that`, bad.slice(0, 14))
      const { setViewerLocale } = await import('../dash/src/format.ts'), own = (l: string) => { setViewerLocale(l); const x = [15, 23].map((r) => flat(canvasShown(cell(got, `A${r}`), cell(got, `A${r}`).v))); setViewerLocale('en-US'); return x }
      const sys = '[$-sys]m/d/yyyy', typed = (l: string, x: string, format = sys) => { setViewerLocale(l); const v = coerceInput({ v: '2026-03-04', format }, x)?.v; setViewerLocale('en-US'); return v }
      const t = [typed('en-US', '3/6/2026'), typed('en-GB', '3/6/2026'), typed('de-DE', '3.6.2026'), typed('en-US', '3/16/26'), typed('en-US', '3/6/2026 14:00', `${sys} h:mm`), typed('en-US', '2/30/2026'), typed('en-US', '3/6/2026', 'yyyy-mm-dd')]; ok(JSON.stringify(t) === '["2026-03-06","2026-06-03","2026-06-03","2026-03-16","2026-03-06 14:00","2/30/2026","3/6/2026"]', 'a date typed as such a cell shows it is that day; in another cell 3/6 is not guessed', t)
      const langs = ['en-US', 'en-GB', 'de-DE', 'fr-FR', 'sv-SE', 'ja-JP', 'ko-KR', 'zh-CN', 'th-TH', 'ar-EG', 'fa-IR', 'he-IL', 'hi-IN', 'hu-HU', 'cs-CZ', 'pt-BR', 'nl-NL', 'en-CA', 'bg-BG'], odd_ = langs.flatMap((l) => ['2026-03-04', '2026-11-05 14:05'].flatMap((v) => { setViewerLocale(l); const format = v.length > 10 ? `${sys} h:mm` : sys, shows = canvasShown({ v, format }, v); setViewerLocale('en-US'); const again = typed(l, shows, format); return again === v && /2026/.test(shows) ? [] : [`${l}: ${shows} -> ${again}`] })); ok(!odd_.length, `typed back as it is shown, it is the same day in ${langs.length} languages`, odd_)
      ok(typed('en-US', '3/6/2026 2:00 PM', `${sys} h:mm`) === '2026-03-06 14:00' && enteredForm({ v: 1.5, format: '[h]:mm' }) === '36:00' && enteredForm({ v: 17.6 / 24, format: '[h]:mm:ss' }) === '17:36' && enteredForm({ v: 0.123456789, format: '[h]:mm' }) === '0.123456789', 'an hour with PM, and hours are offered for editing as hours')
      const wrongly: string[] = [], hrs = (x: unknown) => (typeof x === 'string' && /^\d\d:\d\d(:\d\d)?$/.test(x) ? x.split(':').reduce((n, p, i) => n + Number(p) / [24, 1440, 86_400][i], 0) : x) // (a time of day is kept as its text, and is that part of a day in a formula)
      for (const format of ['h:mm', 'hh:mm', 'h:mm:ss', 'h:mm AM/PM', '[h]:mm', '[h]:mm:ss', '[mm]:ss', 'mm:ss', 'mm:ss.0']) for (const v of [1.5, 25.6 / 24, -0.0625, -1.25, 2, 0.5, 17.6 / 24, 0.123456789, 40.25, 0]) { const offered = enteredForm({ v, format }), back = hrs(coerceInput({ v, format }, offered)?.v); if (typeof back !== 'number' || Math.abs(back - v) > 1e-9) wrongly.push(`${format} ${v}: ${offered} -> ${back}`) }
      const next = (x: string) => coerceInput({ v: 1.5, format: 'h:mm' }, x)?.v; ok(!wrongly.length && Math.abs((next('36:01') as number) - 2161 / 1440) < 1e-12 && next('25:30') === 1.0625 && next('9:30') === '09:30' && next('x') === 'x', 'what the bar offers in 9 clock formats for 10 values is taken back as that value, and 36:01 is a minute more', [wrongly, next('36:01'), next('25:30')])
      const late = ['2026-03-04 23:59:47', '2026-03-04 09:05:45', '2026-03-04 00:00'].map((v) => canvasShown({ v, format: `${sys} h:mm` }, v)); ok(JSON.stringify(late) === '["3/4/2026 23:59","3/4/2026 9:05","3/4/2026 0:00"]', 'a minute is cut off, not rounded up into the next day', late)
      ok(JSON.stringify([own('de-DE'), own('en-GB')]) === '[["4.3.2026","4.3.2026 18:00"],["04/03/2026","04/03/2026 18:00"]]', "the system's own date is everybody's own", [own('de-DE'), own('en-GB')])
    }
    { // a list with hours becomes a dataset: 25:36:00 came in as 01:36:00
      const css = '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs><xf numFmtId="0"/><xf numFmtId="46"/><xf numFmtId="20"/><xf numFmtId="21"/></cellXfs></styleSheet>', H = [25.6 / 24, 0.5, 40 / 24, 1.25, 0.25, 0.75], line = (r: number, l: string) => `<row r="${r}">${l}</row>`, body = line(1, ['Who', 'Hours', 'Start', 'Days'].map((x, i) => `<c r="${'ABCD'[i]}1" t="inlineStr"><is><t>${x}</t></is></c>`).join('')) + H.map((h, i) => line(i + 2, `<c r="A${i + 2}" t="inlineStr"><is><t>n${i}</t></is></c><c r="B${i + 2}" s="1"><v>${h}</v></c><c r="C${i + 2}" s="2"><v>${(8 + i) / 24}</v></c><c r="D${i + 2}" s="3"><v>${h}</v></c>`)).join('')
      const t = (await importXlsx(await writeZip([...pkg.keys()].map((name) => ({ name, data: name === 'xl/styles.xml' ? enc.encode(css) : name === 'xl/worksheets/sheet1.xml' ? enc.encode(part(name).replace(/<sheetData>.*<\/sheetData>/s, `<sheetData>${body}</sheetData>`)) : pkg.get(name)! }))), { layout: 'dataset' })).sheets[0] as unknown as { kind: string; columns: Array<{ id: string; type: 'number'; format?: string }>; data: Record<string, { v: unknown[] }> }, [, h, s, d] = t.columns, shows = (c: typeof h) => t.data[c.id].v.map((v) => formatValue(v, c))
      const out = new TextDecoder().decode((await readZip((await exportXlsx({ title: 'f', sheets: [t] } as unknown as DashDoc, { at: new Date(0) })).bytes)).get('xl/worksheets/sheet1.xml')), back = [...out.matchAll(/<c r="B\d+" s="\d+"><v>([^<]*)/g)].map((m) => Number(m[1]))
      ok(t.kind === 'table' && JSON.stringify(shows(h)) === '["25:36:00","12:00:00","40:00:00","30:00:00","6:00:00","18:00:00"]' && h.type === 'number' && t.data[s.id].v[0] === '08:00:00' && shows(d)[3] === '6:00:00' && t.data[d.id].v[3] === 1.25 && back.length === 6 && back.every((x, i) => Math.abs(x - H[i]) < 1e-9), 'hours past a day in a list are kept whole, and go back; times of day are times', [t.kind, t.columns, shows(h), t.data[s.id].v, shows(d), back])
    }
    const odd = ['[foo]0;0', '[Rot]0;[Blau]0', '[>]0;0', '0.0.0;0', 'E+0', '0E+', '[$€]0;[x]0', '[h]:mm uhr', '[h]foo', '[h]:mm"', `[h]:mm${' '.repeat(300)}`, '[Red][Blue][Green]0;0', '0;0;0;0;0'], out = await send(odd); ok(out.every((c) => !odd.includes(c)), 'codes that Excel does not know do not go out as they are', out.filter((c) => odd.includes(c)))
    const fine = ['[Red]0;[Blue]0', '[>=1000]#,##0;0.00', '[$€-407] #,##0.00', '# ??/??', '##0.0E+0', '[h]:mm:ss', '[mm]:ss', '[Color10]0;-0', '(000) 000-0000', '0.00%;[Red]-0.00%']; const kept = await send(fine); ok(fine.every((c) => kept.includes(c)), '…and those that it knows do', fine.filter((c) => !kept.includes(c)))
  }
  const codes = [...new TextDecoder().decode(bad).matchAll(/formatCode="([^"]*)"/g)].map((m) => m[1].replace(/&quot;/g, '"'))
  ok(codes.length > 0 && codes.every((c) => !/[a-z]/i.test(c.replace(/"[^"]*"/g, ''))), 'a bare word in a format, which Excel would refuse and the file with it, goes out in quotes', codes)
}
ok(cell(grid, 'C4').v === '2026-01-01' && canvasShown(cell(grid, 'C4'), '2026-01-01') === '1/1/2026',
  `a date serial becomes the canonical date text, shown as the system's date (${cell(grid, 'C4').v}, ${canvasShown(cell(grid, 'C4'), '2026-01-01')})`)
ok(cell(grid, 'C5').v === 0.15 && cell(grid, 'C5').format === '0.0%', 'a percent is NOT multiplied, and keeps its decimals')
ok(cell(grid, 'D4').wrap === true, 'wrapText arrives as wrap')
ok(cell(grid, 'D5').v === true, 'a boolean is a boolean')
ok(cell(grid, 'E4').v === '12:00' && /^h:mm$/.test(String(cell(grid, 'E4').format)), `a time of day is time text (${cell(grid, 'E4').v})`)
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
ok(cell(grid, 'B6').format === cell(grid, 'B4').format && cell(grid, 'B6').bold === true, 'and keeps its pattern and bold')
ok(cell(grid, 'C6').xlsxF === '=ERF(A4)' && cell(grid, 'C6').v === 1200 && !('f' in cell(grid, 'C6')),
  'a function dash lacks keeps Excel\'s cached value and the source verbatim (xlsxF)')
ok(auto.findings.some((f) => f.code === 'formula-not-live' && f.sheet === 'Budget' && /ERF/.test(f.message)),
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
  ok(/<c r="B6" s="\d+"><f>SUM\(B4:B5\)<\/f><v>[\d.]+<\/v><\/c>/.test(ws), 'the spreadsheet goes out as a worksheet with B6 a real =SUM formula')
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

console.log('\n— an array formula calculates, and goes back as one')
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
  ok(cell(g, 'C1').f === '=A1:A3*B1:B3' && !('v' in cell(g, 'C1')) &&
    cell(g, 'C1').xlsxArray === 'C1:C3', `a multi-cell array formula is live, and its block kept (${JSON.stringify(g.cells.C1)})`)
  ok(!g.cells.C2 && !g.cells.C3, 'the results it left in its block are not values of those cells')
  ok(cell(g, 'D1').xlsxArray === 'D1' && cell(g, 'D1').f === '=SUM(A1:A3*B1:B3)', 'a single-cell array formula is live too')
  const rc = recalcWorkbook(workbookSources({ sheets: r.sheets as Sheet[] })).get(g.id)
  const c1 = rc?.values.get(cellKey(0, 2))
  ok(c1 === 10 && rc?.values.get(cellKey(2, 2)) === 90 && rc?.values.get(cellKey(0, 3)) === 140, `C1 spills 10, 40, 90 and D1 is 140 (${JSON.stringify(c1)})`)
  ok(!r.findings.some((f) => /^formula/.test(f.code)), 'there is nothing to report about them')
  const out = await exportXlsx({ title: 'a', sheets: [g] } as unknown as DashDoc, { at: new Date(0) })
  const ws = new TextDecoder().decode((await readZip(out.bytes)).get('xl/worksheets/sheet1.xml'))
  ok(/<c r="C1" s="\d+"><f t="array" ref="C1:C3">A1:A3\*B1:B3<\/f><v>10<\/v><\/c>/.test(ws), 'export writes C1 back as <f t="array" ref="C1:C3">')
  ok(/<f t="array" ref="D1">SUM\(A1:A3\*B1:B3\)<\/f>/.test(ws), 'and D1 as a one-cell array')
  const back = (await importXlsx(out.bytes, { layout: 'grid', idPrefix: 'b' })).sheets[0] as CanvasSheet
  ok(cell(back, 'C1').xlsxArray === 'C1:C3' && cell(back, 'C1').f === '=A1:A3*B1:B3', 'and it re-imports as the same block')
  // the dataset door: a block of cells has no room there
  const ds = await importXlsx(ARR, { layout: 'dataset', idPrefix: 'd' })
  const over = Object.values((ds.sheets[0] as { cells?: Record<string, Record<string, unknown>> }).cells ?? {})
  ok(over.some((o) => o.xlsxArray === 'C1:C3' && o.xlsxF && o.f === undefined),
    'the dataset import keeps a block as Excel\'s')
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
  ok(/<c r="C6"[^>]*><v>99<\/v><\/c>/.test(w1) && !w1.includes('ERF'), 'typing 99 over it exports 99, not ERF(...) that Excel would recalc back to 1200')
  const w2 = await ws(mk(cleared))
  ok(!w2.includes('ERF'), 'clearing it exports no formula')
  const w3 = await ws(mk(base))
  ok(/<c r="C6" s="\d+"><f>ERF\(A4\)<\/f><v>1200<\/v><\/c>/.test(w3), 'an untouched one still goes back as Excel wrote it')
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
  ok(!r.findings.some((f) => f.code === 'conditional-format') && JSON.stringify(Object.entries(g).filter(([k]) => k.startsWith('cfRule:')).map(([, v]) => (v as unknown as { ref: string }).ref)) === '["A1:A9"]', 'the conditional format is there, and nothing said to be left out')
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
    (s.cells.C6 as Record<string, unknown>).xlsxF === '=ERF(A4)' &&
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
