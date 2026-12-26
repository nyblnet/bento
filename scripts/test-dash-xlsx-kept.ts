#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT AN EXCEL WORKBOOK SAYS BESIDE ITS CELLS, there and back: a duration, a rule for whole numbers, what is printed and which rows
// stand on every page, and links. (Hidden sheets are in test-dash-xlsx.ts.) Files "from Excel" are ours with the part in question written by hand.
//
//   node scripts/test-dash-xlsx-kept.ts        (Node >= 23.6 strips types natively)

import { registerHooks } from 'node:module'

registerHooks({ load: (url, context, next) => (url.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : next(url, context)) })
const { exportXlsx, importXlsx } = await import('../dash/src/xlsx.ts')
const { readZip, writeZip } = await import('../dash/src/zip.ts')
const { violationOf, describeRule } = await import('../dash/src/datavalid.ts')

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any
let checks = 0, failures = 0
const eq = (got: unknown, want: unknown, m: string): void => { checks++; const [a, b] = [JSON.stringify(got), JSON.stringify(want)]; if (a !== b) failures++; console.log(`  ${a === b ? 'ok  ' : 'FAIL'}  ${m}${a === b ? '' : `\n          got  ${a?.slice(0, 400)}\n          want ${b?.slice(0, 400)}`}`) }
const doc = (sheets: Any[], more: Any = {}): Any => ({ format: 'bento/dash', version: 1, docId: 'k', title: 'k', sheets, ...more })
const grid = (cells: Any, more: Any = {}): Any => ({ id: 'g', name: 'Grid', kind: 'canvas', cells, ...more })
const data = (columns: Any[], v: Record<string, unknown[]>, more: Any = {}): Any => ({ id: 'd', name: 'Data', kind: 'table', steps: [], columns, rids: [[1, Object.values(v)[0].length]], data: Object.fromEntries(Object.entries(v).map(([k, l]) => [k, { enc: 'raw', v: l }])), ...more })
const out = async (d: Any): Promise<{ x: Any; part: (n: string) => string }> => { const x = await exportXlsx(d) as Any, z = await readZip(x.bytes); return { x, part: (n) => new TextDecoder().decode(z.get(n)!) } }
/** the same file with another text in one of its parts */
const changed = async (x: Any, name: string, f: (s: string) => string): Promise<Uint8Array> => { const z = await readZip(x.bytes); return writeZip([...z].map(([n, b]) => ({ name: n, data: n === name ? new TextEncoder().encode(f(new TextDecoder().decode(b))) : b }))) }

console.log('durations')
{
  const col = { id: 'u', name: 'Time spent', type: 'number', kind: 'duration' }, d = data([{ id: 'w', name: 'Who', type: 'text' }, col], { w: ['a', 'b', 'c'], u: [5400, 90000, null] }, { totals: { u: 'sum' } })
  const { x, part } = await out(doc([d])), ws = part('xl/worksheets/sheet1.xml'), v = (r: string): number => Number(new RegExp(`<c r="${r}"[^>]*>(?:<f>[^<]*</f>)?<v>([^<]*)`).exec(ws)?.[1])
  eq([v('B2'), v('B3'), Number.isNaN(v('B4')), Math.abs(v('B5') - 95400 / 86400) < 1e-12], [0.0625, 90000 / 86400, true, true], 'an hour and a half is 1:30:00 in Excel, a day and an hour 25:00:00, nothing stays nothing, and the total too')
  eq([part('xl/styles.xml').includes('[h]:mm:ss'), x.findings.filter((f: Any) => f.column === 'Time spent').length], [true, 0], 'under Excel’s own format for hours, and there is nothing to say')
  eq(d.data.u.v[0], 5400, 'the workbook here is not touched')
  for (const [what, sheets, names] of [
    ['a column that counts with it', [data([col, { id: 'h', name: 'Hours', type: 'number', formula: '[Time spent]/3600' }], { u: [5400], h: [null] })], {}],
    ['a cell of another sheet', [data([col], { u: [5400] }), grid({ A1: { f: '=SUM(Data!A1:A1)/3600' } })], {}],
    ['a name', [data([col], { u: [5400] })], { Spent: { ref: 'Data!$A$1:$A$1' } }],
  ] as Any[]) { const e = await out(doc(sheets, { names })); eq([/<v>5400<\/v>/.test(e.part('xl/worksheets/sheet1.xml')), e.x.findings.some((f: Any) => f.code === 'formula-differs' && f.column === 'Time spent')], [true, true], `${what}: it stays seconds, so that the formula comes to the same, and that is said`) }
  const placed = await out(doc([grid({ A1: { v: 'x' } }), data([col], { u: [5400] }, { placed: { on: 'g', r: 2, c: 2 } })]))
  eq(/<c r="C4"[^>]*><v>0\.0625/.test(placed.part('xl/worksheets/sheet1.xml')), true, 'in a table that sits on a spreadsheet as well')
}

console.log('\nwhole numbers')
{
  const { x } = await out(doc([grid({ A1: { v: 1 } })])), rule = async (dv: string): Promise<Any> => { const r = await importXlsx(await changed(x, 'xl/worksheets/sheet1.xml', (s) => s.replace('</sheetData>', `</sheetData><dataValidations count="1">${dv}</dataValidations>`)), { layout: 'grid' } as Any) as Any; return { r, rule: r.sheets[0].validations?.[0]?.rule } }
  const dv = (op: string, a: number, b?: number): string => `<dataValidation type="whole" operator="${op}" allowBlank="1" errorStyle="stop" sqref="A1:A9"><formula1>${a}</formula1>${b === undefined ? '' : `<formula2>${b}</formula2>`}</dataValidation>`
  const got = await rule(dv('between', 1, 10))
  eq([got.rule?.kind, got.rule?.whole, got.rule?.min, got.rule?.max], ['number', true, 1, 10], 'the rule comes in as one for whole numbers')
  eq([violationOf(got.rule, 2.5) !== null, violationOf(got.rule, 3), violationOf(got.rule, 11) !== null, /whole/i.test(describeRule(got.rule))], [true, null, true, true], 'half a one is refused here too')
  const more = await rule(dv('greaterThan', 5)), less = await rule(dv('lessThan', 5))
  eq([more.rule?.min, less.rule?.max, more.r.findings.concat(less.r.findings).filter((f: Any) => f.code === 'data-validation').length], [6, 4, 0], 'more than 5 is 6 or more, less than 5 is 4 or less, and nothing is lost')
  const back = async (r: Any): Promise<string> => /<dataValidation [^]*?<\/dataValidation>/.exec((await out(doc([grid({ A1: { v: 1 } }, { validations: [{ ref: 'A1:A9', rule: r }] })]))).part('xl/worksheets/sheet1.xml'))?.[0] ?? ''
  eq([/type="whole" operator="between"/.test(await back(got.rule)), /type="whole"/.test(await back({ kind: 'number', whole: true, on: 'warn' })), /type="decimal"/.test(await back({ kind: 'number', min: 1, on: 'warn' }))], [true, true, true], 'and goes back as whole, without limits too; one for any number stays decimal')
}

console.log('\nlists')
{
  const cat = { id: 's', name: 'Stage', type: 'enum' }, { x, part } = await out(doc([data([{ id: 'n', name: 'N', type: 'number' }, cat], { n: [1, 2, 3], s: ['Open', 'Won "big"', 'Open'] })])), dv = /<dataValidation [^]*?<\/dataValidation>/.exec(part('xl/worksheets/sheet1.xml'))?.[0] ?? ''
  eq([dv.includes('sqref="B2:B4"'), dv.includes('showErrorMessage="0"'), /<formula1>"Open,Won (?:""|&quot;&quot;)big(?:""|&quot;&quot;)"<\/formula1>/.test(dv)], [true, true, true], 'a category offers its words from a list in Excel, and refuses none')
  const r = await importXlsx(x.bytes, { layout: 'dataset' } as Any) as Any
  eq([r.sheets[0].columns[1].type, r.sheets[0].columns[1].validate, r.sheets[0].columns[0].type], ['enum', undefined, 'number'], 'and comes back as a category without a rule')
  const comma = await out(doc([data([cat], { s: ['a, b', 'c'] })]))
  eq(comma.part('xl/worksheets/sheet1.xml').includes('<dataValidation'), false, 'words with a comma in them make no list in Excel')
  const strict = await out(doc([data([{ ...cat, validate: { kind: 'list', list: ['a', 'b'], on: 'reject' } }], { s: ['a'] })]))
  eq(/errorStyle="stop"/.test(strict.part('xl/worksheets/sheet1.xml')) && /showErrorMessage="1"/.test(strict.part('xl/worksheets/sheet1.xml')), true, 'a rule that refuses here refuses in Excel too')
}

console.log('\nwhat is printed')
{
  const p = { printArea: 'A1:C20', titleRows: '1:2' }, { x, part } = await out(doc([grid({ A1: { v: 1 } }, { id: 'h', name: 'First' }), grid({ A1: { v: 1 } }, { name: "Bob's, 2", pageSetup: p })])), wb = part('xl/workbook.xml')
  eq([/<definedName name="_xlnm.Print_Area" localSheetId="1">'Bob(?:'|&apos;|&#39;)(?:'|&apos;|&#39;)s, 2'!\$A\$1:\$C\$20</.test(wb), /<definedName name="_xlnm.Print_Titles" localSheetId="1">[^<]*!\$1:\$2</.test(wb)], [true, true], 'the area and the rows on every page are in the export')
  const r = await importXlsx(x.bytes, { layout: 'grid' } as Any) as Any
  eq([r.sheets[0].pageSetup?.printArea, r.sheets[1].pageSetup?.printArea, r.sheets[1].pageSetup?.titleRows, r.findings.filter((f: Any) => f.code === 'print-setup').length, Object.keys(r.names ?? {}).length], [undefined, 'A1:C20', '1:2', 0, 0], 'and come back, for that sheet, under no name of the workbook')
  const two = await importXlsx(await changed(x, 'xl/workbook.xml', (s) => s.replace(/(!\$A\$1:\$C\$20)</, "$1,'First'!$$E$$1:$$F$$2<")), { layout: 'grid' } as Any) as Any
  eq([two.sheets[1].pageSetup?.printArea, two.findings.filter((f: Any) => f.code === 'print-setup').length], ['A1:C20', 1], 'of two areas the first, and that is said')
  const lost = await importXlsx(await changed(x, 'xl/workbook.xml', (s) => s.replace(/[^>]*!\$A\$1:\$C\$20</, '#REF!<')), { layout: 'grid' } as Any) as Any
  eq([lost.sheets[1].pageSetup?.printArea, lost.findings.filter((f: Any) => f.code === 'print-setup').length], [undefined, 0], 'an area that is gone in Excel is none')
}

console.log('\na table on a spreadsheet')
{
  const cols = [{ id: 'p', name: 'Share', type: 'percent' }, { id: 'm', name: 'Net', type: 'money' }, { id: 'n', name: 'N', type: 'number' }], { part } = await out(doc([grid({ A1: { v: 'x' } }), data(cols, { p: [0.12, 0.5], m: [12.5, 1000], n: [1, 2] }, { placed: { on: 'g', r: 2, c: 0 }, totals: { p: 'avg', m: 'sum', n: 'count' } })]))
  const st = part('xl/styles.xml'), xf = [.../<cellXfs[^>]*>([^]*?)<\/cellXfs>/.exec(st)![1].matchAll(/<xf [^>]*numFmtId="(\d+)"/g)].map((m) => Number(m[1])), code = (r: string): string => { const id = xf[Number(new RegExp(`<c r="${r}" s="(\\d+)"`).exec(part('xl/worksheets/sheet1.xml'))?.[1])]; return new RegExp(`numFmtId="${id}" formatCode="([^"]*)"`).exec(st)?.[1] ?? String(id) }
  eq(['A4', 'B4', 'C4', 'A6', 'B6', 'C6'].map(code), [code('A4'), code('B4'), '0', code('A4'), code('B4'), '0'], 'a total looks as its column does')
  eq([/%|^(?:9|10)$/.test(code('A4')), /0\.00|^(?:2|4)$/.test(code('B4'))], [true, true], 'a share is a percentage in Excel, not 0.12, and an amount has its cents')
}

console.log('\nlinks')
{
  const web = 'https://a.example/x?y=1&z=2', { x, part } = await out(doc([grid({ A1: { v: 'Our site', link: web }, A2: { v: 5, link: 'mailto:a@b.example' }, A3: { v: 'no', link: 'javascript:alert(1)' }, A4: { v: 'again', link: web } })]))
  const ws = part('xl/worksheets/sheet1.xml'), rels = part('xl/worksheets/_rels/sheet1.xml.rels')
  eq([(ws.match(/<hyperlink /g) ?? []).length, (rels.match(/hyperlink"/g) ?? []).length, rels.includes('https://a.example/x?y=1&amp;z=2" TargetMode="External"'), /javascript/.test(ws + rels), ws.indexOf('<hyperlinks>') < ws.indexOf('<pageMargins') || !ws.includes('<pageMargins')], [3, 2, true, false, true], 'where a cell leads is in the export, each address once, and nothing but web and mail')
  const r = await importXlsx(x.bytes, { layout: 'grid' } as Any) as Any, c = r.sheets[0].cells
  eq([c.A1.v, c.A1.link, c.A2.v, c.A2.link, c.A3.link], ['Our site', web, 5, 'mailto:a@b.example', undefined], 'and comes back; what the cell says is not touched')
  const in5 = await changed(x, 'xl/worksheets/sheet1.xml', (s) => s.replace('</hyperlinks>', `<hyperlink ref="A3" location="'Grid'!A1" display="x"/></hyperlinks>`)), five = await importXlsx(in5, { layout: 'grid' } as Any) as Any
  eq([five.findings.filter((f: Any) => f.code === 'link-dropped').map((f: Any) => /: 1\./.test(f.message)), five.sheets[0].cells.A3.link], [[true], undefined], 'one to a place in the workbook is counted as not kept')
  const evil = await importXlsx(await changed(x, 'xl/worksheets/_rels/sheet1.xml.rels', (s) => s.replace('https://a.example/x?y=1&amp;z=2', 'file:///etc/passwd')), { layout: 'grid' } as Any) as Any
  eq([evil.sheets[0].cells.A1.link, evil.findings.some((f: Any) => f.code === 'link-dropped')], [undefined, true], 'nor one to a file')

  const cols = [{ id: 'n', name: 'Name', type: 'text' }, { id: 'u', name: 'Site', type: 'text', kind: 'url' }, { id: 'e', name: 'Mail', type: 'text', kind: 'email' }], vals = { n: ['a', 'b', 'c'], u: ['a.example', 'https://b.example/', 'not one'], e: ['x@y.example', null, 'z@y.example'] }
  const t = await out(doc([data(cols, vals)]))
  eq([...t.part('xl/worksheets/sheet1.xml').matchAll(/<hyperlink ref="([A-Z0-9]+)"/g)].map((m) => m[1]), ['B2', 'B3', 'C2', 'C4'], 'addresses in a dataset are links in Excel')
  const u = await out(doc([data(cols, { ...vals, u: ['https://a.example/', 'https://b.example/', null] })])), back = await importXlsx(u.x.bytes, { layout: 'dataset' } as Any) as Any
  eq([back.sheets[0].columns.map((k: Any) => k.kind ?? ''), back.findings.filter((f: Any) => f.code === 'link-dropped').length], [['', 'url', 'email'], 0], 'and such a column comes back as one of addresses')
  const placed = await out(doc([grid({ A1: { v: 'x' } }), data(cols, vals, { placed: { on: 'g', r: 2, c: 2 } })]))
  eq([...placed.part('xl/worksheets/sheet1.xml').matchAll(/<hyperlink ref="([A-Z0-9]+)"/g)].map((m) => m[1]).sort(), ['D4', 'D5', 'E4', 'E6'], 'in a table on a spreadsheet, too')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
