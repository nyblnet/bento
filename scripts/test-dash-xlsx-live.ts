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
const MODELS: Record<string, [number, number]> = { 'budget.xlsx': [224, 0], 'hours.xlsx': [72, 1], 'loan.xlsx': [244, 0], 'sales.xlsx': [433, 0] }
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
  eq([sheet(s, 'Hours').kind, sheet(s, 'Hours').tableName, sheet(s, 'Staff').cells.B7.xlsxF, sheet(s, 'Staff').cells.B7.v, at(docOf(s), 'Staff', 'C7')], ['table', 'Timesheet', '=INDIRECT("B"&2)+1', 27, 54], 'an Excel table keeps its name; a function dash lacks keeps its value, and others go on from it')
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

console.log('\nheld to what the file stores')
{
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
  const typed = coerceInput(c.B1, '7') as Any, out = new TextDecoder().decode((await readZip((await exportXlsx(d)).bytes)).get('xl/worksheets/sheet1.xml'))
  eq(typed, { v: 7 }, 'typing over a marked cell takes the mark away')
  eq([/<c r="C1"[^>]*><f>A1\/0<\/f><v>4<\/v>/.test(out), /<c r="B1"[^>]*><f>A1\+A2<\/f><v>30<\/v>/.test(out)], [true, true], 'both go back to Excel as formulas, with their results')
}
{
  const day = (saved: string): Promise<Uint8Array> => book({ sheets: [['S', { A1: '=TODAY() → 46085', A2: '=A1+1 → 46086', B1: 'x' }]], saved })
  const same = await read(await day('2026-03-04T10:00:00Z')), later = await read(await day('2026-03-09T10:00:00Z'))
  eq([about(same), cellsOf(same).some((c) => 'xlsxV' in c), about(later), cellsOf(later).some((c) => 'xlsxV' in c)], [[], false, [], false], 'TODAY is worked out for the day the file was saved, and moving on is not a difference')
}
{
  const r = await read(await book({ sheets: [['S', { A1: 1, A2: 2, A3: 3, B1: '{=A1:A3*2}@B1:B3 → 2', B2: 4, B3: 6, C1: '{=SUM(A1:A3*A1:A3)} → 14', D1: '{=A1:A2}@D1:D3 → 1', D2: 2, D3: '#N/A' }]] })), c = sheet(r, 'S').cells
  eq([at(docOf(r), 'S', 'B3'), c.B3, at(docOf(r), 'S', 'C1')], [6, undefined, 14], 'arrays fill their cells')
  eq([c.D1.f, c.D1.v, c.D2.v, c.D1.xlsxArray], [undefined, 1, 2, 'D1:D3'], 'one that fills other cells here keeps Excel’s block, every cell of it')
}

console.log('\nExcel tables, lists and headings')
const TABLE = `<table xmlns="${M}" id="1" name="Sales" displayName="Sales" ref="A1:C4" totalsRowShown="0"><tableColumns count="3"><tableColumn id="1" name="Item"/><tableColumn id="2" name="Qty"/><tableColumn id="3" name="Net (USD)"/></tableColumns></table>`
{
  const r = await read(await book({ sheets: [['Deals', { A1: 'Item', B1: 'Qty', C1: 'Net (USD)', A2: 'a', B2: 2, C2: '=Sales[[#This Row],[Qty]]*10 → 20', A3: 'b', B3: 3, C3: '=Sales[[#This Row],[Qty]]*10 → 30', A4: 'c', B4: 4, C4: '=B4*10 → 40' }], ['Sum', { A1: '=SUM(Sales[Net (USD)]) → 90', A2: '=SUM(Deals!B2:B4) → 9', A3: '=VLOOKUP("b",Sales,3,FALSE) → 30', A4: '=COUNTA(Deals!A:A) → 4', A5: '=Deals!B1 → Qty', A6: '=SUM(Other[Qty]) → 5', C1: 'x' }]], tables: { Deals: TABLE } })), d = docOf(r), c = sheet(r, 'Sum').cells
  eq([sheet(r, 'Deals').kind, at(d, 'Sum', 'A1'), at(d, 'Sum', 'A2')], ['table', 90, 9], 'a column by name, one with brackets in it, and by address from under the headings')
  sheet(r, 'Deals').data.qty.v[0] = 100
  eq([at(d, 'Sum', 'A1'), at(d, 'Sum', 'A2')], [1070, 107], '…live')
  eq([[c.A4.f, c.A4.v], [c.A5.f, c.A5.v], [c.A6.f, c.A6.v]], [[undefined, 4], [undefined, 'Qty'], [undefined, 5]], 'what counts or reads the headings keeps Excel’s value, and so does a table that is not there')
  const out = await readZip((await exportXlsx(d)).bytes), dec = new TextDecoder(), t = [...out.keys()].filter((k) => k.startsWith('xl/tables/')).map((k) => dec.decode(out.get(k)))
  eq([t.length, /displayName="Sales" ref="A1:C4"/.test(t[0] ?? ''), dec.decode(out.get('xl/worksheets/sheet2.xml')).includes('<f>SUM(Sales[Net (USD)])</f>')], [1, true, true], 'the table goes back under its name, which the formulas use')
}
{
  const list: Cells = { A1: 'Id', B1: 'Net' }; for (let i = 2; i < 12; i++) { list[`A${i}`] = `n${i}`; list[`B${i}`] = i }
  const r = await read(await book({ sheets: [['Data', list], ['Free', list], ['Sum', { A1: '=INDEX(Data!B:B,MATCH("n5",Data!A:A,0)) → 5', A2: '=COUNTA(Data!A:A)-1 → 10', A3: '=SUM(Free!B2:B11) → 65', C1: 'x' }]] })), d = docOf(r)
  eq([sheet(r, 'Data').kind, sheet(r, 'Free').kind], ['canvas', 'table'], 'a list whose headings a formula counts comes in cell for cell; one read from under them is a dataset')
  eq([at(d, 'Sum', 'A1'), at(d, 'Sum', 'A2'), at(d, 'Sum', 'A3'), about(r)], [5, 10, 65, []], '…and both are right')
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
  // a hostile file: nothing here may hang, throw, or be evaluated by anything but the engine
  const big = `=${'('.repeat(3000)}1${')'.repeat(3000)} → 1`, t0 = performance.now()
  const r = await read(await book({ sheets: [['S', { A1: big, A2: "=''!A1 → 1", A3: '=SUM(S:S!A1) → 2', A4: '=A5 → 1', A5: '=A4 → 1', A6: '=Jan:!B2 → 3', C1: '=<img src=x onerror=alert(1)>!A1 → 4' }]], names: name('x', "'") + name('constructor', '1') + name('__proto__', '2') }))
  eq([r.sheets.length, sheet(r, 'S').cells.A4.v, performance.now() - t0 < 3000], [1, 1, true], 'odd formulas, a circle and odd names keep their values')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
