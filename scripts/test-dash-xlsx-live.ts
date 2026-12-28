#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// AN EXCEL WORKBOOK STAYS ALIVE. Formulas that read other sheets, defined names, Excel tables
// and arrays calculate after an import; every result is held to the one the file stores; an
// error never takes a number's place; and what differs is marked and told.
//
//   node scripts/test-dash-xlsx-live.ts
//
// The four models in fixtures/dash-models were written with openpyxl and calculated by
// LibreOffice, which stored every result. (NOT by Excel: none is available to this rig.) The
// rest are workbooks built here a cell at a time, with the results Excel documents.

import { readFileSync, readdirSync } from 'node:fs'
import { registerHooks } from 'node:module'
registerHooks({ load: (url, context, next) => (url.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : next(url, context)) })
const { importXlsx, exportXlsx, importPatches } = await import('../dash/src/xlsx.ts')
const { writeZip, readZip } = await import('../dash/src/zip.ts')
const { recalcWorkbook, workbookSources, cellKey } = await import('../dash/src/cellformula.ts')
const { isErr } = await import('../dash/src/formula.ts')
const { coerceInput } = await import('../dash/src/cellprops.ts')

let checks = 0, failures = 0
const eq = (a: unknown, b: unknown, m: string): void => { checks++; const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) { failures++; console.log(`  FAIL  ${m}: got ${x?.slice(0, 400)}, wanted ${y?.slice(0, 400)}`) } else console.log(`  ok    ${m}`) }
type Any = any // eslint-disable-line
const NOW = '2026-03-04T12:00:00Z'
const docOf = (r: Any): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 'T', sheets: r.sheets, names: r.names, modified: NOW })
const read = (b: Uint8Array): Promise<Any> => importXlsx(b, { layout: 'auto', names: true, idPrefix: 'x' })
const sheet = (r: Any, name: string): Any => r.sheets.find((s: Any) => s.name === name)
const all = (d: Any): Any => recalcWorkbook(workbookSources(d), d.modified)
const at = (d: Any, name: string, a1: string): unknown => {
  const m = /^([A-Z]+)(\d+)$/.exec(a1)!, s = d.sheets.find((x: Any) => x.name === name), c = [...m[1]].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1
  const v = all(d).get(s.id)?.values.get(cellKey(Number(m[2]) - 1, c)) ?? s.cells?.[a1]?.v
  return isErr(v) ? v.code : v
}
const about = (r: Any): string[] => r.findings.filter((f: Any) => /^(formula|defined)/.test(f.code)).map((f: Any) => f.message)

// ------------------------------------------------------------------- real-looking models

console.log('models of several sheets')
const dir = new URL('./fixtures/dash-models/', import.meta.url)
const MODELS: Record<string, [number, number]> = { 'budget.xlsx': [224, 0], 'hours.xlsx': [73, 0], 'loan.xlsx': [244, 0], 'sales.xlsx': [433, 0] }
const cellsOf = (r: Any): Any[] => r.sheets.flatMap((s: Any) => Object.values(s.cells ?? {}))
for (const f of readdirSync(dir).filter((n) => n.endsWith('.xlsx')).sort()) {
  const r = await read(new Uint8Array(readFileSync(new URL(f, dir)))), cs = cellsOf(r)
  eq([cs.filter((c) => c.f).length, cs.filter((c) => c.xlsxF && !c.f).length], MODELS[f], `${f}: formulas that calculate, and ones that keep the file’s value`)
  eq(cs.filter((c) => c.f && 'xlsxV' in c).length, 0, '  …and every result is the one the file stores')
  const again = await read((await exportXlsx(docOf(r))).bytes)
  const values = (x: Any): string[] => x.sheets.map((s: Any) => [...(all(docOf(x)).get(s.id)?.values ?? [])].map(([k, v]: Any) => `${k}=${isErr(v) ? v.code : v}`).sort().join('|'))
  eq([values(again), cellsOf(again).filter((c) => c.f && 'xlsxV' in c).length], [values(r), 0], '  …through a file dash writes, too')
}
{
  const r = await read(new Uint8Array(readFileSync(new URL('budget.xlsx', dir)))), d = docOf(r)
  sheet(r, 'Assumptions').cells.B2.v = 0.5; sheet(r, 'Jan').cells.B4.v = 1_000_000
  eq([at(d, 'Jan', 'C4'), at(d, 'P&L Summary 2026', 'B18'), (at(d, 'P&L Summary 2026', 'B16') as number) > 1_000_000], [500_000, 'Jan', true], 'a changed rate and a changed month reach the summary, by name and by sheet')
  const s = await read(new Uint8Array(readFileSync(new URL('hours.xlsx', dir))))
  eq([sheet(s, 'Hours').kind, sheet(s, 'Hours').tableName, sheet(s, 'Staff').cells.B7.f, at(docOf(s), 'Staff', 'B7'), at(docOf(s), 'Staff', 'C7')], ['table', 'Timesheet', '=INDIRECT("B"&2)+1', 27, 54], 'an Excel table keeps its name; INDIRECT is worked out, and others go on from it')
}

// --------------------------------------------------------------------- cell by cell

const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006/relationships'
const xml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** A cell is a value, `=formula` with what Excel stored after `→`, or `{=array}` over a block. */
type Cells = Record<string, number | string>
function cellXml(a1: string, v: number | string): string {
  if (typeof v === 'number') return `<c r="${a1}"><v>${v}</v></c>`
  const m = /^(\{?)=([^]*?)\}?(?:@([A-Z]+\d+:[A-Z]+\d+))?(?: → ([^]*))?$/.exec(v)
  if (!m) return `<c r="${a1}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`
  const f = `<f${m[1] ? ` t="array" ref="${m[3] ?? a1}"` : ''}>${xml(m[2])}</f>`, was = m[4]
  if (was === undefined) return `<c r="${a1}">${f}</c>`
  if (was.startsWith('#')) return `<c r="${a1}" t="e">${f}<v>${was}</v></c>`
  if (/^(TRUE|FALSE)$/.test(was)) return `<c r="${a1}" t="b">${f}<v>${was === 'TRUE' ? 1 : 0}</v></c>`
  return was !== '' && Number.isFinite(Number(was)) ? `<c r="${a1}">${f}<v>${was}</v></c>` : `<c r="${a1}" t="str">${f}<v>${xml(was)}</v></c>`
}
interface Book { sheets: Array<[string, Cells, string?]>; names?: string; saved?: string; tables?: Record<string, string> }
function book(b: Book): Promise<Uint8Array> {
  const enc = new TextEncoder(), parts: Array<{ name: string; data: Uint8Array }> = [], add = (name: string, s: string): void => { parts.push({ name, data: enc.encode(`<?xml version="1.0"?>${s}`) }) }
  add('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>')
  add('_rels/.rels', `<Relationships xmlns="${P}"><Relationship Id="r" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`)
  add('xl/workbook.xml', `<workbook xmlns="${M}" xmlns:r="${R}"><sheets>${b.sheets.map(([n], i) => `<sheet name="${xml(n).replace(/"/g, '&quot;')}" sheetId="${i + 1}" r:id="s${i}"/>`).join('')}</sheets>${b.names ? `<definedNames>${b.names}</definedNames>` : ''}</workbook>`)
  add('xl/_rels/workbook.xml.rels', `<Relationships xmlns="${P}">${b.sheets.map((_, i) => `<Relationship Id="s${i}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`)
  if (b.saved) add('docProps/core.xml', `<cp:coreProperties xmlns:cp="c" xmlns:dcterms="d"><dcterms:modified>${b.saved}</dcterms:modified></cp:coreProperties>`)
  b.sheets.forEach(([n, cells], i) => {
    const rows = new Map<number, string[]>()
    for (const [a, v] of Object.entries(cells)) { const r = Number(/\d+/.exec(a)![0]); rows.set(r, [...(rows.get(r) ?? []), cellXml(a, v)]) }
    add(`xl/worksheets/sheet${i + 1}.xml`, `<worksheet xmlns="${M}"><sheetData>${[...rows].sort((x, y) => x[0] - y[0]).map(([r, c]) => `<row r="${r}">${c.join('')}</row>`).join('')}</sheetData></worksheet>`)
    const t = b.tables?.[n]
    if (t) { add(`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, `<Relationships xmlns="${P}"><Relationship Id="t" Type="${R}/table" Target="../tables/table${i + 1}.xml"/></Relationships>`); add(`xl/tables/table${i + 1}.xml`, t) }
  })
  return writeZip(parts)
}
const name = (n: string, body: string, at = ''): string => `<definedName name="${n}"${at}>${xml(body)}</definedName>`

console.log('\nreaching other sheets')
{
  const r = await read(await book({
    sheets: [
      ['Main', { A1: "='My Data'!A1*2 → 20", A2: "=SUM('My Data'!A1:A3) → 60", A3: "='It''s'!A1 → 5", A4: '=Übersicht!A1+1 → 8', A5: '=SUM(Jan:Mar!B2) → 6', A6: '="Jan:Mar!B2" → Jan:Mar!B2', A7: '=SUM(Data2!$A$1,Data2!A2) → 3', A8: '=Jan:Mar!B2 → #VALUE!' }],
      ['My Data', { A1: 10, A2: 20, A3: 30, B1: 'x' }], ["It's", { A1: 5, C3: 'x' }], ['Übersicht', { A1: 7, C3: 'x' }],
      ['Jan', { B2: 1, C1: 'x' }], ['Feb', { B2: 2, C1: 'x' }], ['Mar', { B2: 3, C1: 'x' }], ['Data2', { A1: 1, A2: 2, C1: 'x' }],
    ],
  })), d = docOf(r)
  eq(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'].map((k) => [at(d, 'Main', k), 'xlsxF' in sheet(r, 'Main').cells[k]]), [[20, false], [60, false], [5, false], [8, false], [6, false], ['Jan:Mar!B2', false], [3, false]], 'quoted names, an apostrophe, letters beyond A–Z, a stack of sheets')
  sheet(r, 'Feb').cells.B2.v = 200; sheet(r, 'Übersicht').cells.A1.v = 70
  eq([at(d, 'Main', 'A5'), at(d, 'Main', 'A4')], [204, 71], '…all of them live')
  eq([sheet(r, 'Main').cells.A8.f, sheet(r, 'Main').cells.A8.xlsxF, sheet(r, 'Main').cells.A8.v], [undefined, '=Jan:Mar!B2', '#VALUE!'], 'a stack outside a sum is left as it was')
}
{
  const r = await read(await book({ sheets: [['Main', { A1: '=[1]Data!A1 → 11', A2: "='[Other.xlsx]Data'!A1 → 12", A3: '=Gone!A1 → 13', A4: '=Data!Total → 14', A5: '=A1+1 → 12' }], ['Data', { A1: 99, C1: 'x' }]] })), c = sheet(r, 'Main').cells
  eq([[c.A1.v, c.A1.f], [c.A2.v, c.A2.f], [c.A3.v, c.A3.f], [c.A4.v, c.A4.f], at(docOf(r), 'Main', 'A5')], [[11, undefined], [12, undefined], [13, undefined], [14, undefined], 12], 'another file, a missing sheet, a name of another sheet: Excel’s value, never this workbook’s A1')
  eq(about(r).length > 0, true, '…and it is said')
}

console.log('\ndefined names')
{
  const r = await read(await book({
    sheets: [['A', { A1: 2, B1: '=A1*Rate → 0.4', B2: '=SUM(Costs) → 6', B3: '=Total+1 → 3', B4: '=SUM(Col) → 6', C1: 'x' }], ['B b', { A1: 1, A2: 2, A3: 3, B1: '=Total+1 → 101', C1: 100, D1: 'x' }]],
    names: name('Rate', '0.2') + name('Costs', "'B b'!$A$1:$A$3") + name('Total', 'A!$A$1', ' localSheetId="0"') + name('Total', "'B b'!$C$1", ' localSheetId="1"') + name('Col', "'B b'!$A:$A") + name('_xlnm.Print_Area', 'A!$A$1:$B$2', ' localSheetId="0"'),
  })), d = docOf(r)
  eq([at(d, 'A', 'B1'), at(d, 'A', 'B2'), at(d, 'A', 'B3'), at(d, 'A', 'B4'), at(d, 'B b', 'B1')], [0.4, 6, 3, 6, 101], 'a number, a range of a quoted sheet, a whole column, and one name that two sheets each have')
  eq([about(r), Object.keys(r.names).sort()], [[], ['Col', 'Costs', 'Rate', 'Total', 'Total_2']], '…with nothing to report')
  const out = await exportXlsx(d), wb = new TextDecoder().decode((await readZip(out.bytes)).get('xl/workbook.xml'))
  eq([/<definedName name="Costs">'B b'!\$A\$1:\$A\$3</.test(wb), /<definedName name="Rate">0.2</.test(wb), /<definedName name="Col">'B b'!\$A:\$A</.test(wb)], [true, true, true], 'names go back to Excel, which its formulas need')
  const back = docOf(await read(out.bytes))
  eq([at(back, 'A', 'B1'), at(back, 'A', 'B4'), at(back, 'B b', 'B1')], [0.4, 6, 101], '…and work there')
  const v = docOf(await read(await book({ sheets: [['A', { A1: '=SUM(Dyn) → 9', C1: 'x' }]], names: name('Dyn', 'OFFSET(A!$B$1,0,0,3,1)') })))
  eq([v.sheets[0].cells.A1.v, v.sheets[0].cells.A1.f], [9, undefined], 'a name that is a formula: the value stays')
}

{
  const both = (first: string, second: string): Promise<Uint8Array> => book({ sheets: [['A', { A1: 5, B1: '=Rate*2 → 10', B2: '=LET(rate,3,rate*rate) → 9', C1: 'x' }], ['B', { A1: 5, B1: '=Rate*3 → 15', C1: 'x' }]], names: first + second }), g = name('Rate', 'B!$A$1'), l = name('Rate', 'A!$A$1', ' localSheetId="0"')
  for (const [f, how] of [[await both(l, g), 'first'], [await both(g, l), 'last']] as Array<[Uint8Array, string]>) {
    const r = await read(f), d = docOf(r)
    sheet(r, 'A').cells.A1.v = 7
    if (how === 'last') { const k = await read(await book({ sheets: [['A', { A1: 5, C1: 'x' }], ['B', { A1: 7, B1: '=ERF(Rate) → 7', C1: 'x' }]], names: name('Rate', 'A!$A$1') + name('Rate', 'B!$A$1', ' localSheetId="1"') })); eq(sheet(k, 'B').cells.B1.xlsxF, '=ERF(Rate_2)', 'a kept formula means its own sheet’s name') }
    eq([at(d, 'A', 'B1'), at(d, 'B', 'B1'), sheet(r, 'A').cells.B2.f], [14, 15, '=LET(rate,3,rate*rate)'], `a sheet’s own name and the workbook’s, the sheet’s coming ${how} in the file`)
  }
}

console.log('\nheld to what the file stores')
{
  const k = docOf(await read(await book({ sheets: [['A', { A1: 5, B1: '=ERF(A1) → 27', C1: '=B1*2 → 54' }]] })))
  eq([k.sheets[0].cells.B1.xlsxF, k.sheets[0].cells.B1.v, at(k, 'A', 'C1')], ['=ERF(A1)', 27, 54], 'a function dash lacks keeps its value, and others go on from it')
  const r = await read(await book({ sheets: [['S', {
    A1: 10, A2: 20, B1: '=A1+A2 → 31', B2: '=B1*2 → 62', B3: '=B2+1 → 63', C1: '=A1/0 → 4', C2: '=C1+1 → 5', D1: '=A1/0 → #DIV/0!', E1: '=A1:A2 → 10', F1: '=A9 → 0', G1: '="" → ', H1: '=A1=10 → TRUE', I1: '=1/3 → 0.333333333333333', J1: '=NOPE(1) → 8', K1: '=A1*3',
  }]] })), c = sheet(r, 'S').cells, d = docOf(r)
  eq([[c.C1.f, c.C1.v, c.C1.xlsxF], at(d, 'S', 'C2')], [[undefined, 4, '=A1/0'], 5], 'an error does not replace the number, and what uses it goes on from the number')
  eq([c.D1.f, 'xlsxF' in c.D1, 'xlsxF' in c.F1, 'xlsxF' in c.G1, 'xlsxF' in c.H1, 'xlsxF' in c.I1], ['=A1/0', false, false, false, false, false], 'an error Excel had too, a blank passed on, an empty text, TRUE and 15 digits all agree')
  eq([c.E1.f, c.E1.v], [undefined, 10], 'a range where Excel took one cell does not spill over the sheet')
  eq([[c.B1.f, c.B1.xlsxV], [c.B2.f, c.B2.xlsxV], at(d, 'S', 'B1')], [['=A1+A2', 31], ['=B1*2', 62], 30], 'a different result is live, with Excel’s beside it')
  eq([c.J1.v, c.K1.f, 'xlsxF' in c.K1], [8, '=A1*3', false], 'a function dash lacks; a formula with no stored result')
  eq(about(r).filter((m) => /something else|use those/.test(m)), ['Cells in “S” that come to something else here than in Excel: 1. They are marked: B1 (Excel 31, here 30).', 'Other cells in “S” that differ because they use those: 2. They are marked too.'], 'it names the cell the difference starts from, with both numbers, and counts the rest')
  eq(about(r).some((m) => /kept the value Excel calculated/.test(m) && /E1/.test(m) && /C1/.test(m)), true, '…and the cells that kept Excel’s value')
  const small = await read(await book({ sheets: [['S', { A1: '=1E-10*3 → 9E-10', A2: '=TEXT(4,"0") → 4', B1: 1 }]] })), sc = sheet(small, 'S').cells
  eq([sc.A1.xlsxV, 'xlsxV' in sc.A2], [9e-10, true], 'a very small number that is wrong is wrong'); eq(about(small).some((m) => /A2 \(Excel 4, here “4”\)/.test(m)), true, 'and 4 is not the text “4”')
  const typed = coerceInput(c.B1, '7') as Any, out = new TextDecoder().decode((await readZip((await exportXlsx(d)).bytes)).get('xl/worksheets/sheet1.xml'))
  eq(typed, { v: 7 }, 'typing over a marked cell takes the mark away')
  eq([/<c r="C1"[^>]*><f>A1\/0<\/f><v>4<\/v>/.test(out), /<c r="B1"[^>]*><f>A1\+A2<\/f><v>30<\/v>/.test(out)], [true, true], 'both go back to Excel as formulas, with their results')
}
{
  const day = (saved: string): Promise<Uint8Array> => book({ sheets: [['S', { A1: '=TODAY() → 46085', A2: '=A1+1 → 46086', B1: 'x' }]], saved })
  const same = await read(await day('2026-03-04T10:00:00Z')), later = await read(await day('2026-03-09T10:00:00Z'))
  eq([about(same), cellsOf(same).some((c) => 'xlsxV' in c), about(later), cellsOf(later).some((c) => 'xlsxV' in c)], [[], false, [], false], 'TODAY is worked out for the day Excel did, whenever the file was saved')
  const real = await read(await book({ sheets: [['S', { A1: 10, A2: 20, B1: '=IF(TODAY()>0,A1+A2,0) → 999', B2: '=B1*2 → 1998', B3: '=TODAY()*0+5 → 5', C1: '=1+1 → 7', C2: '=B3+C1 → 12' }]], saved: '2026-03-04T10:00:00Z' })), c = sheet(real, 'S').cells
  eq([c.B1.xlsxV, c.B2.xlsxV, c.B3.xlsxV, c.C1.xlsxV, c.C2.xlsxV], [999, 1998, undefined, 7, 12], 'but a date in a formula does not excuse a different result')
}
{
  const r = await read(await book({ sheets: [['S', { A1: 1, A2: 2, A3: 3, B1: '{=A1:A3*2}@B1:B3 → 2', B2: 4, B3: 6, C1: '{=SUM(A1:A3*A1:A3)} → 14', D1: '{=A1:A2}@D1:D3 → 1', D2: 2, D3: '#N/A' }]] })), c = sheet(r, 'S').cells
  eq([at(docOf(r), 'S', 'B3'), c.B3, at(docOf(r), 'S', 'C1')], [6, undefined, 14], 'arrays fill their cells')
  eq([c.D1.f, c.D1.v, c.D2.v, c.D1.xlsxArray], [undefined, 1, 2, 'D1:D3'], 'one that fills other cells here keeps Excel’s block, every cell of it')
}

console.log('\nExcel tables, lists and headings')
const TABLE = `<table xmlns="${M}" id="1" name="Sales" displayName="Sales" ref="A1:C4" totalsRowShown="0"><tableColumns count="3"><tableColumn id="1" name="Item"/><tableColumn id="2" name="Qty"/><tableColumn id="3" name="Net (USD)"/></tableColumns></table>`
{
  const DEALS: Cells = { A1: 'Item', B1: 'Qty', C1: 'Net (USD)', A2: 'a', B2: 2, C2: '=Sales[[#This Row],[Qty]]*10 → 20', A3: 'b', B3: 3, C3: '=Sales[[#This Row],[Qty]]*10 → 30', A4: 'c', B4: 4, C4: '=B4*10 → 40' }
  const r = await read(await book({ sheets: [['Deals', DEALS], ['Sum', { A1: '=SUM(Sales[Net (USD)]) → 90', A2: '=SUM(Deals!B2:B4) → 9', A3: '=VLOOKUP("b",Sales,3,FALSE) → 30', A6: '=SUM(Other[Qty]) → 5', C1: 'x' }]], tables: { Deals: TABLE } })), d = docOf(r), c = sheet(r, 'Sum').cells
  eq([sheet(r, 'Deals').kind, at(d, 'Sum', 'A1'), at(d, 'Sum', 'A2')], ['table', 90, 9], 'a column by name, one with brackets in it, and by address from under the headings')
  sheet(r, 'Deals').data.qty.v[0] = 100
  eq([at(d, 'Sum', 'A1'), at(d, 'Sum', 'A2')], [1070, 107], '…live')
  eq([c.A6.f, c.A6.v], [undefined, 5], 'a table that is not there keeps Excel’s value')
  const out = await readZip((await exportXlsx(d)).bytes), dec = new TextDecoder(), t = [...out.keys()].filter((k) => k.startsWith('xl/tables/')).map((k) => dec.decode(out.get(k)))
  eq([t.length, /displayName="Sales" ref="A1:C4"/.test(t[0] ?? ''), dec.decode(out.get('xl/worksheets/sheet2.xml')).includes('<f>SUM(Sales[Net (USD)])</f>')], [1, true, true], 'the table goes back under its name, which the formulas use')

  const h = await read(await book({ sheets: [['Deals', DEALS], ['Sum', { A1: '=SUM(Sales[Qty]) → 9', A2: '=COUNTA(Deals!A:A) → 4', A3: '=Deals!B1 → Qty', A4: '=INDEX(Deals!B:B,3) → 3', A5: '=ROW(Deals!B3) → 3', A6: '=Sales[[#Headers],[Qty]] → Qty', C1: 'x' }]], tables: { Deals: TABLE } }))
  eq([sheet(h, 'Deals').kind, ...['A1', 'A2', 'A3', 'A4', 'A5', 'A6'].map((k) => at(docOf(h), 'Sum', k)), cellsOf(h).filter((x) => x.xlsxF).length], ['canvas', 9, 4, 'Qty', 3, 3, 'Qty', 0], 'a table whose headings are read or counted comes in cell for cell, and all of it is live')
  eq(h.findings.some((f: Any) => /held an Excel table/.test(f.message)), true, '…which is said')
  const m = await read(await book({ sheets: [['Deals', { ...DEALS, B3: 'n/a', C2: 1, C3: 1, C4: 1 }], ['Sum', { A1: '=SUM(Sales[Qty]) → 6', A2: '=SUMIF(Deals!A2:A4,"c",Deals!B2:B4) → 4', C1: 'x' }]], tables: { Deals: TABLE } }))
  eq([at(docOf(m), 'Sum', 'A1'), at(docOf(m), 'Sum', 'A2')], [6, 4], 'one word in a column of numbers does not make its total 0')
  const tot = await read(await book({ sheets: [['Deals', { ...DEALS, C2: 1, C3: 1, C4: 1, A5: 'Total', B5: '=SUBTOTAL(109,Sales[Qty]) → 9' }], ['Sum', { A1: '=Deals!B5*2 → 18', A2: '=Sales[[#Totals],[Qty]] → 9', C1: 'x' }]], tables: { Deals: TABLE.replace('ref="A1:C4" totalsRowShown="0"', 'ref="A1:C5" totalsRowCount="1"').replace('name="Qty"', 'name="Qty" totalsRowFunction="sum"') } }))
  eq([at(docOf(tot), 'Sum', 'A1'), at(docOf(tot), 'Sum', 'A2')], [18, 9], 'its totals row can be read by address and by name')
  const own = await read(await book({ sheets: [['Deals', { A1: 'Item', B1: 'Qty', C1: 'Net (USD)', A2: 'a', B2: 2, C2: '=ROW()-1 → 1', A3: 'b', B3: 3, C3: '=ROW()-1 → 2', A4: 'c', B4: 4, C4: '=ROW()-1' }]], tables: { Deals: TABLE } }))
  eq([['C2', 'C3', 'C4'].map((k) => at(docOf(own), 'Deals', k)), about(own)], [[1, 2, 3], []], 'a table that numbers its rows with ROW()')
  const flat = await read(await book({ sheets: [['Deals', DEALS], ['Sum', { A1: '=COUNTA(Deals!A:A) → 4', A2: '=NOPE(Sales[Qty]) → 1', C1: 'x' }]], tables: { Deals: TABLE } }))
  eq(sheet(flat, 'Sum').cells.A2.xlsxF, '=NOPE(Deals!$B$2:$B$4)', 'a kept formula does not name a table that is no longer one')
  const heads = await importXlsx(await book({ sheets: [['Deals', DEALS], ['Sum', { A1: 'H', A2: '=INDEX(Tab,3,2) → 3', A3: 1 }]], tables: { Deals: TABLE }, names: name('Tab', 'Deals!$A$1:$B$4') }), { layout: 'dataset', names: true, idPrefix: 'h' }) as Any
  eq([Object.values(heads.sheets[1].cells ?? {}).some((x: Any) => x.xlsxF && !x.f), /name="Tab">Deals!\$A\$1:\$B\$4</.test(dec.decode((await readZip((await exportXlsx(docOf(heads))).bytes)).get('xl/workbook.xml')))], [true, true], 'where the sheet must be a dataset, the value stays and the name goes back with its headings')
  const turn = await read(await book({ sheets: [['Deals', DEALS], ['Sum', { A1: '=SUM(Deals!B2:B4)*0+TODAY() → 46085', C1: 'x' }]], tables: { Deals: TABLE }, saved: '2026-03-05T10:00:00Z' }))
  eq([typeof sheet(turn, 'Sum').cells.A1.f, about(turn)], ['string', []], 'one that reads a table and the date, saved a day later, is live')
  const none = await read(await book({ sheets: [['Deals', DEALS], ['Sum', { A1: '=COUNTA(Deals!A:A)', A2: '=INDEX(Tab,2,2)', A3: '=ROWS(Tab)', C1: 'x' }]], tables: { Deals: TABLE }, names: name('Tab', 'Deals!$A$1:$B$4') }))
  eq(['A1', 'A2', 'A3'].map((k) => at(docOf(none), 'Sum', k)), [4, 2, 4], 'also in a file with no stored results, and through a name')

  // whole columns of a dataset, and a heading of two lines, on the way out
  const w = await read(await book({ sheets: [['Deals', { ...DEALS, C1: 'Net\n(USD)' }], ['Sum', { A1: '=SUM(Sales[Qty]) → 9', C1: 'x' }]], tables: { Deals: TABLE.replace('Net (USD)', 'Net_x000a_(USD)') } }))
  sheet(w, 'Sum').cells.A2 = { f: '=SUM(Deals!B:B)' }; sheet(w, 'Sum').cells.A3 = { f: '=SUM(Deals!$2:$2)' }
  const wo = await readZip((await exportXlsx({ ...docOf(w), names: { Q: { ref: 'Deals!$B:$B' } } })).bytes), ws = dec.decode(wo.get('xl/worksheets/sheet2.xml'))
  eq([/<f>SUM\(Deals!B:B\)<\/f><v>9</.test(ws), /<f>SUM\(Deals!\$3:\$3\)<\/f>/.test(ws), />Deals!\$B:\$B</.test(dec.decode(wo.get('xl/workbook.xml'))), dec.decode(wo.get('xl/tables/table1.xml')).includes('name="Net_x000a_(USD)"')], [true, true, true, true], 'a whole column stays one, a whole row moves under the headings, and a heading of two lines is spelled Excel’s way')

  // the same table name in two files, and a sheet called what a table is called
  const one = await book({ sheets: [['Deals', DEALS], ['Sum', { A1: '=SUM(Sales[Qty]) → 9', B1: '=NOPE(Deals!B2) → 1', C1: 'x' }]], tables: { Deals: TABLE } }), a = await read(one), b = await read(one)
  sheet(b, 'Deals').data.qty.v[0] = 1000; b.sheets.forEach((x: Any) => { x.id = `y${x.id}` })
  const into = (own: Any, r2: Any): Any => { const ps = importPatches(own, r2.sheets, r2.names) as Any[]; return { ...own, sheets: [...own.sheets, ...ps.filter((x) => x.op === 'setSheet').map((x) => x.sheet)] } }
  const both = into(docOf(a), b)
  eq([at(both, 'Sum', 'A1'), at(both, 'Sum (2)', 'A1'), sheet(both, 'Sum (2)').cells.B1.xlsxF], [9, 1007, "=NOPE('Deals (2)'!B2)"], 'two files with a table of one name each read their own, and so does a formula that is only kept')
  // …with formulas that are only kept: another file stays another file, a stack keeps both its ends
  const kept = await book({ sheets: [['Main', { A1: '=[1]Jan!B2 → 1', A2: '=SUM(Mar:Jan!B2) → 2', A3: '=Jan:Mar!B2 → 3', A4: '=[1]!Rate+1 → 4', A5: "=SUM('Jan:Mar'!B:B) → 5", A6: '=NOPE("Jan!B2",Jan!B2,Rate) → 6', C1: 'x' }], ['Jan', { B2: 1, C1: 'x' }], ['Feb', { B2: 1, C1: 'x' }], ['Mar', { B2: 1, C1: 'x' }]], names: name('Rate', '2') })
  const k1 = await read(kept), k2 = await read(kept); k2.sheets.forEach((x: Any) => { x.id = `y${x.id}` })
  const kc = sheet(into(docOf(k1), k2), 'Main (2)').cells
  eq(['A1', 'A2', 'A3', 'A4', 'A5', 'A6'].map((k) => kc[k].xlsxF), ['=[1]Jan!B2', "=SUM('Mar (2):Jan (2)'!B2)", "='Jan (2):Mar (2)'!B2", '=[1]!Rate+1', "=SUM('Jan (2):Mar (2)'!B:B)", '=NOPE("Jan!B2",\'Jan (2)\'!B2,Rate_2)'], 'a formula that is only kept is renamed as Excel would write it')
  const list = { id: 'l', name: 'Sales', kind: 'table', rids: [[1, 1]], nextRid: 2, steps: [], columns: [{ id: 'q', name: 'Qty', type: 'number' }], data: { q: { enc: 'raw', v: [5000] } } }
  eq(at(into(docOf(a), { sheets: [list] }), 'Sum', 'A1'), 9, 'a sheet that comes later with the table’s name does not take its formulas')
  const mix = await read(await book({ sheets: [['Sales', { A1: 'Item', B1: 'Qty', C1: 'Net (USD)', A2: 'z', B2: 5000, C2: 1, A3: 'y', B3: 1, C3: 1, A4: 'x', B4: 1, C4: 1 }], ['Deals', DEALS], ['Sum', { A1: '=SUM(Sales[Qty]) → 9', A2: '=SUM(Costs[Qty]) → 5002', C1: 'x' }]], tables: { Deals: TABLE, Sales: TABLE.replace(/Sales/g, 'Costs') } }))
  eq([at(docOf(mix), 'Sum', 'A1'), at(docOf(mix), 'Sum', 'A2')], [9, 5002], 'nor one in the same file')
}
{
  const list: Cells = { A1: 'Id', B1: 'Net' }; for (let i = 2; i < 12; i++) { list[`A${i}`] = `n${i}`; list[`B${i}`] = i }
  const r = await read(await book({ sheets: [['Data', list], ['Free', list], ['Sum', { A1: '=INDEX(Data!B:B,MATCH("n5",Data!A:A,0)) → 5', A2: '=COUNTA(Data!A:A)-1 → 10', A3: '=SUM(Free!B2:B11) → 65', C1: 'x' }]] })), d = docOf(r)
  eq([sheet(r, 'Data').kind, sheet(r, 'Free').kind], ['canvas', 'table'], 'a list whose headings a formula counts comes in cell for cell; one read from under them is a dataset')
  eq([at(d, 'Sum', 'A1'), at(d, 'Sum', 'A2'), at(d, 'Sum', 'A3'), about(r)], [5, 10, 65, []], '…and both are right')
}

console.log('\narrays that Excel has to be told of')
{
  const f = ['=SUM(P*2)', '=SUM(1/COUNTIF(A1:A5,A1:A5))', '=SUM((A1:A5)*2)', '=SUM(MATCH(A1:A5,A1:A5,0))', '=SUM(-(A1:A5))', '=SUM(A1:A5%)', '=SUM(INDEX(A1:A5,0)*2)', '=SUM(SUMIF(A1:A5,A1:A5))', '=SUM(--ISNUMBER(MATCH(A1:A5,B1:B5,0)))', '=MAX(ROUND(1.5,A1:A5))', '=SUMPRODUCT(IF(A1:A5>1,A1:A5,0))', '=SUM(A1:A3*A1:A3)', '=IF(A1=99,SUM(P*2),0)', '=IF(A1=99,SUM(1/COUNTIF(A1:A5,A1:A5)),0)', '=IF(A1=99,SUM((A1:A5)*2),0)']
  const plain = ['=SUM(A1:A5)', '=SUMPRODUCT((A1:A5>1)*A1:A5)', '=SUM(LARGE(A1:A5,2))', '=COUNTIF(A1:A5,2)', '=INDEX(A1:A5,2)*2', '=VLOOKUP(2,A1:B5,2,FALSE)', '=SUM(P)', '=A1*2', '=IF(A1>0,SUM(A1:A5),0)', '=SUMIFS(B1:B5,A1:A5,2)', '=IFERROR(VLOOKUP(2,A1:B5,2,0),SUM(A1:A5))', '=AND(A1:A5)', '=(SUM(A1:A5)+1)*2']
  const cells: Any = {}; [1, 2, 2, 3, 5].forEach((v, i) => { cells[`A${i + 1}`] = { v }; cells[`B${i + 1}`] = { v: i } }); f.forEach((x, i) => { cells[`D${i + 1}`] = { f: x } }); plain.forEach((x, i) => { cells[`E${i + 1}`] = { f: x } })
  const w = new TextDecoder().decode((await readZip((await exportXlsx({ format: 'bento/dash', version: 1, docId: 'd', title: 't', names: { P: { ref: 'G!$A$1:$A$5' } }, sheets: [{ id: 'g', name: 'G', kind: 'canvas', cells }], modified: NOW } as Any)).bytes)).get('xl/worksheets/sheet1.xml'))
  eq(f.filter((_, i) => !new RegExp(`<c r="D${i + 1}"[^>]*><f t="array" ref="D${i + 1}">`).test(w)), [], 'every one that takes a range cell by cell goes out as an array formula')
  eq(plain.filter((_, i) => !new RegExp(`<c r="E${i + 1}"[^>]*><f>`).test(w)), [], '…and no other')
}

console.log('\ntall and wide ranges, both ways')
{
  const { unzip } = { unzip: async (d: Any): Promise<string[]> => { const z = await readZip((await exportXlsx(d)).bytes); return [...z].filter(([k]) => /worksheets\/sheet|workbook\.xml$/.test(k)).sort().map(([, v]) => new TextDecoder().decode(v)) } }
  const all = ['SUM(Data!A2:A1048576)', 'SUM(Data!A2:A1048575)', 'SUM(Data!2:3)', 'SUM(Data!A2:XFD2)', 'SUM(Data!A:A)', 'SUM(Data!A1:F400000)']
  const sumsOf = (f: string[]): Cells => Object.fromEntries(f.map((x, i) => [`B${i + 1}`, `=${x} → ${x.includes('XFD') ? 4 : 10}`]))
  // a sheet as it is, and a list with a heading, which becomes a dataset with no row for it
  for (const [kind, data] of [['canvas', { A1: 0, A2: 4, A3: 6, C1: 'x' }], ['table', { A1: 'Costs', B1: 'Unit', A2: 4, B2: 'kg', A3: 6, B3: 'kg' }]] as Array<[string, Cells]>) {
    const f = kind === 'canvas' ? all : all.slice(0, 2) // (one that takes the heading in keeps the list a spreadsheet)
    const r = await read(await book({ sheets: [['Data', data], ['Main', { ...sumsOf(f), A9: 'x' }]], names: name('Everything', 'Data!$A$2:$A$1048576') })), d = docOf(r), main = sheet(r, 'Main')
    eq([sheet(r, 'Data').kind, main.kind], [kind, 'canvas'], `a ${kind} to read from`)
    eq(f.map((_, i) => [at(d, 'Main', `B${i + 1}`), 'xlsxF' in main.cells[`B${i + 1}`]]), f.map((x) => [x.includes('XFD') ? 4 : 10, false]), `out of .xlsx they are live (${kind})`)
    main.cells.C1 = { f: '=SUM(Data!A1:A1048576)' }; main.cells.C2 = { f: '=SUM(Data!A1:Data!A1048576)' }; main.cells.C3 = { f: '=Data!A1048576' }; main.cells.C4 = { f: '=SUM(Data!B1:Data!B3)' }
    const out = await unzip(d), back = [...out.join('').matchAll(/<c r="([BC]\d)"[^>]*><f[^>]*>([^<]*)/g)].map((m) => [m[1], m[2]])
    const of = Object.fromEntries(back)
    eq(f.map((x, i) => of[`B${i + 1}`]), f, `…and go back in as they came (${kind})`)
    eq([of.C1, of.C2, of.C3, of.C4], kind === 'canvas' ? ['SUM(Data!A1:A1048576)', 'SUM(Data!A1:Data!A1048576)', 'Data!A1048576', 'SUM(Data!B1:Data!B3)'] : ['SUM(Data!A2:A1048576)', 'SUM(Data!A2:Data!A1048576)', '#REF!', 'SUM(Data!B2:Data!B4)'], `…and those written here (${kind})`)
    eq(/<definedName name="Everything">([^<]*)/.exec(out.join(''))?.[1], 'Data!$A$2:$A$1048576', `…and a name (${kind})`)
  }
}

console.log('\ninto a workbook that has the same names')
{
  const r = await read(await book({ sheets: [['Sheet1', { A1: '=Data!A1*Rate → 20', A2: "=Sheet1!A1+1 → 21", C1: 'x' }], ['Data', { A1: 10, C1: 'x' }]], names: name('Rate', 'Data!$B$1') + name('Two', '2') }))
  r.sheets[1].cells.B1 = { v: 2 }
  const own = { format: 'bento/dash', version: 1, docId: 'o', title: 'O', names: { rate: { v: 0.5 } }, modified: NOW, sheets: [{ id: 'o1', name: 'data', kind: 'canvas', cells: { A1: { v: 999 }, B1: { f: '=A1*rate' } } }, { id: 'o2', name: 'Sheet1', kind: 'canvas', cells: {} }] } as Any
  const ps = importPatches(own, r.sheets, r.names) as Any[], next = { ...own, sheets: [...own.sheets, ...ps.filter((p) => p.op === 'setSheet').map((p) => p.sheet)], names: ps.find((p) => p.op === 'setDocProps')?.props.names ?? own.names }
  eq(next.sheets.map((s: Any) => s.name), ['data', 'Sheet1', 'Sheet1 (2)', 'Data (2)'], 'its sheets get names of their own')
  eq([at(next, 'Sheet1 (2)', 'A1'), at(next, 'Sheet1 (2)', 'A2'), at(next, 'data', 'B1')], [20, 21, 499.5], '…and its formulas read its own sheets and its own rate, as those that were there do theirs')
}
{
  // a second book beside a first, with a sheet of the same name and formulas dash keeps as they are
  const k = (): Promise<Any> => book({ sheets: [['Jan', { B2: 1, C1: 'x' }], ['Main', { A1: '=NOPE(Jan!B2:Jan!B4) → 1', A2: "=NOPE('Jan'!B2:'Jan'!B4) → 1", A3: '=NOPE(Jan:Main!B2,Jan!A:A) → 1', C1: 'x' }]] }).then(read)
  const one = await k(), two = await k()
  two.sheets.forEach((s: Any) => { s.id = `y${s.id}` })
  const main = (importPatches(docOf(one), two.sheets, two.names) as Any[]).find((x) => x.op === 'setSheet' && x.sheet.name === 'Main (2)').sheet
  eq(['A1', 'A2', 'A3'].map((c) => main.cells[c].xlsxF), ["=NOPE('Jan (2)'!B2:'Jan (2)'!B4)", "=NOPE('Jan (2)'!B2:'Jan (2)'!B4)", "=NOPE('Jan (2):Main (2)'!B2,'Jan (2)'!A:A)"], 'a kept formula that names a sheet at both ends of a range is renamed at both, and stays a formula')
}
{
  // a name over a table with its headings, after rows went in
  const { insertRowsAt } = await import('../dash/src/rowcol.ts') as Any, { shiftTableRefs } = await import('../dash/src/gridshift.ts'), { Store } = await import('../dash/src/store.ts')
  const DEALS: Cells = { A1: 'Item', B1: 'Qty', C1: 'Net (USD)', A2: 'a', B2: 2, C2: '=Sales[[#This Row],[Qty]]*10 → 20', A3: 'b', B3: 3, C3: '=Sales[[#This Row],[Qty]]*10 → 30', A4: 'c', B4: 4, C4: '=B4*10 → 40' }
  const heads = await importXlsx(await book({ sheets: [['Deals', DEALS], ['Sum', { A1: 'H', A2: '=INDEX(Tab,3,2) → 3', A3: 1 }]], tables: { Deals: TABLE }, names: name('Tab', 'Deals!$A$1:$B$4') }), { layout: 'dataset', names: true, idPrefix: 'h' }) as Any
  const out: Any[] = [], dec = new TextDecoder()
  for (const i of [0, 1, 3]) {
    const st = new Store(JSON.parse(JSON.stringify(docOf(heads)))) as Any, t = st.doc.sheets.find((s: Any) => s.name === 'Deals')
    st.commit([...insertRowsAt(t, i, 1), ...shiftTableRefs(st.doc, t, 'row', i, 1)])
    out.push(/<definedName[^>]*name="Tab"[^>]*>([^<]*)</.exec(dec.decode((await readZip((await exportXlsx(st.doc)).bytes)).get('xl/workbook.xml')!))?.[1])
  }
  eq(out, ['Deals!$A$1:$B$5', 'Deals!$A$1:$B$5', 'Deals!$A$1:$B$4'], 'a name over a table keeps its headings, and takes in a new row where Excel would: at the top, in the middle, and not below it')
  // arrays in a branch that did not run
  const f = { 'SUM(INDEX(A1:A5,0)*2)': true, 'SUM(OFFSET(A1,0,0,5)*2)': true, 'SUM(INDEX(A1:A5,2)*2)': false, 'SUM(INDEX(A1:B5,2,0)*2)': true, 'SUM(OFFSET(A1,1,1)*2)': false, 'SUM(OFFSET(A1:A5,0,1)*2)': true, 'SUM(INDEX(A1:A5,0))': false }
  const cells: Any = {}
  ;[1, 2, 2, 3, 5].forEach((v, i) => { cells[`A${i + 1}`] = { v }; cells[`B${i + 1}`] = { v: i } })
  Object.keys(f).forEach((x, i) => { cells[`D${i + 1}`] = { f: `=IF(A1=99,${x},0)` } })
  const w = dec.decode((await readZip((await exportXlsx(docOf({ sheets: [{ id: 'g', name: 'G', kind: 'canvas', cells }] }))).bytes)).get('xl/worksheets/sheet1.xml')!)
  eq(Object.keys(f).map((_, i) => new RegExp(`<c r="D${i + 1}"[^>]*><f t="array"`).test(w)), Object.values(f), 'a formula that has to go out as an array does, though the part that needs it did not run here')
}
{
  // a hostile file: nothing here may hang, throw, or be evaluated by anything but the engine
  const big = `=${'('.repeat(3000)}1${')'.repeat(3000)} → 1`, t0 = performance.now()
  const r = await read(await book({ sheets: [['S', { A1: big, A2: "=''!A1 → 1", A3: '=SUM(S:S!A1) → 2', A4: '=A5 → 1', A5: '=A4 → 1', A6: '=Jan:!B2 → 3', C1: '=<img src=x onerror=alert(1)>!A1 → 4' }]], names: name('x', "'") + name('constructor', '1') + name('__proto__', '2') }))
  eq([r.sheets.length, sheet(r, 'S').cells.A4.v, performance.now() - t0 < 3000], [1, 1, true], 'odd formulas, a circle and odd names keep their values')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
