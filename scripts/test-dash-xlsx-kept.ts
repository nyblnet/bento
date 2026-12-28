#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT AN EXCEL WORKBOOK SAYS BESIDE ITS CELLS, there and back: a duration, a rule for whole numbers, what is printed and which rows
// stand on every page, and links. (Hidden sheets are in test-dash-xlsx.ts.) Files "from Excel" are ours with the part in question written by hand.
//
//   node scripts/test-dash-xlsx-kept.ts        (Node >= 23.6 strips types natively)

import { registerHooks } from 'node:module'

registerHooks({ load: (url, context, next) => (url.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : next(url, context)) })
const { exportXlsx, importXlsx, importedAuthor } = await import('../dash/src/xlsx.ts')
const { comesTo, holdingOf } = await import('../dash/src/excelsafe.ts')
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
    ['a cell of the same dataset, by address', [data([col, { id: 'n', name: 'N', type: 'number' }], { u: [5400], n: [null] }, { cells: { 'n:1': { f: '=A1/3600' } } })], {}],
    ['a total of its own', [data([col], { u: [5400] }, { totals: { u: { f: '=SUM(A1:A1)/3600' } } })], {}],
    ['a sheet with an apostrophe in its name', [data([col], { u: [5400] }, { name: "Bob's hours" }), grid({ A1: { f: "='Bob''s hours'!A1/3600" } })], {}],
    ['a rule on the column', [data([{ ...col, validate: { kind: 'number', min: 0, max: 28800, on: 'reject' } }], { u: [5400] })], {}],
    ['a colour by its value', [data([col], { u: [5400] }, { condfmt: { u: [{ kind: 'compare', op: '>', a: 28800, style: { bold: true } }] } })], {}],
    ['a formula in the column itself', [data([col], { u: [5400] }, { cells: { 'u:1': { f: '=90*60' } } })], {}],
    ['a whole row', [data([col, { id: 'n', name: 'N', type: 'number' }], { u: [5400], n: [null] }, { cells: { 'n:1': { f: '=SUM(1:1)/3600' } } })], {}],
    ['a chart of it', [data([col], { u: [5400] }), grid({}, { charts: [{ id: 'c', kind: 'bar', source: { sheet: 'd', cols: ['u'] } }] })], {}],
    ['a rollup of it', [data([col], { u: [5400] }), { ...data([{ id: 'l', name: 'L', type: 'text', kind: 'link', to: 'd' }], { l: [[1]] }), id: 'e', name: 'Else' }], {}],
    ['a negative time', [data([col], { u: [5400, -1800] })], {}],
  ] as Any[]) { const e = await out(doc(sheets, { names })); eq([/<v>(?:5400|0)?<\/v>|<f>90\*60<\/f>/.test(e.part('xl/worksheets/sheet1.xml')) && !e.part('xl/styles.xml').includes('[h]'), e.x.findings.some((f: Any) => f.code === 'as-seconds' && f.column === 'Time spent')], [true, true], `${what}: it stays seconds, so that the formula comes to the same, and that is said`) }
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
  const more = await importXlsx(await changed(x, 'xl/worksheets/sheet1.xml', (s) => s.replace('"Open,', '"Unused,Open,')), { layout: 'dataset' } as Any) as Any
  eq([more.sheets[0].columns[1].options, (await out(doc(more.sheets))).part('xl/worksheets/sheet1.xml').includes('Unused')], [['Unused', 'Open', 'Won "big"'], true], 'a word of the list that no row has is still offered, here and back in Excel')
  const long = (await out(doc([grid({ A1: { v: 1 } }, { name: 'A sheet with quite a long name, longer than Excel has', validations: [{ ref: 'A1:A2', rule: { kind: 'number', min: 1, on: 'reject', message: 'x'.repeat(400) } }] })]))).part('xl/worksheets/sheet1.xml')
  eq([/ error="([^"]*)"/.exec(long)![1].length, / errorTitle="([^"]*)"/.exec(long)![1].length], [225, 31], 'the words of a rule are cut to what Excel takes')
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
  // on merged cells, and on one that has nothing in it
  const merged = await importXlsx(await changed(x, 'xl/worksheets/sheet1.xml', (s) => s.replace('ref="A1"', 'ref="A1:C1"')), { layout: 'grid' } as Any) as Any
  eq([merged.sheets[0].cells.A1.link, merged.findings.filter((f: Any) => f.code === 'link-dropped').length], [web, 0], 'one over several cells is kept where there is something, and is not counted as lost')
  const many = await changed(x, 'xl/worksheets/sheet1.xml', (s) => s.replace('</hyperlinks>', '<hyperlink ref="D1:M1000" r:id="rIdL1"/>'.repeat(3000) + '</hyperlinks>')), t0 = performance.now(); await importXlsx(many, { layout: 'grid' } as Any); const ms = performance.now() - t0
  eq(ms < 1500, true, `three thousand links over ten thousand cells each hold nothing up (${Math.round(ms)} ms)`)
  const N = 60_000, big = await out(doc([data([{ id: 'u', name: 'Site', type: 'text', kind: 'url' }], { u: Array.from({ length: N }, (_, i) => `https://a.example/${i}`) })])), t1 = performance.now(), b = await importXlsx(big.x.bytes, { layout: 'dataset' } as Any) as Any, ms1 = performance.now() - t1
  eq([b.sheets[0].columns[0].kind, ms1 < 6000], ['url', true], `nor do sixty thousand addresses (${Math.round(ms1)} ms)`)
  const pipe = await out(doc([data([{ id: 'u', name: 'Site', type: 'text', kind: 'url' }], { u: ['https://b.example/?q=a|b', 'https://b.example/c'] })])), pb = await importXlsx(pipe.x.bytes, { layout: 'dataset' } as Any) as Any
  eq([pb.sheets[0].columns[0].kind, pb.findings.filter((f: Any) => f.code === 'link-dropped').length, (await out(doc([grid({ A1: { v: 1, link: 'http://[::1]/x' } })]))).part('xl/worksheets/_rels/sheet1.xml.rels').includes('http://[::1]/x')], ['url', 0, true], 'also with a sign in it that Excel wants written otherwise')
  const odd = (await out(doc([grid({ A1: { v: 1, link: 'https://b.example/%zz|[x]' } })]))).part('xl/worksheets/_rels/sheet1.xml.rels'); eq(/Target="https:\/\/b\.example\/%25zz%7C%5Bx%5D"/.test(odd), true, 'an address goes out as one that Excel takes')

  const t = await out(doc([data(cols, vals)]))
  eq([...t.part('xl/worksheets/sheet1.xml').matchAll(/<hyperlink ref="([A-Z0-9]+)"/g)].map((m) => m[1]), ['B2', 'B3', 'C2', 'C4'], 'addresses in a dataset are links in Excel')
  const u = await out(doc([data(cols, { ...vals, u: ['https://a.example/', 'https://b.example/', null] })])), back = await importXlsx(u.x.bytes, { layout: 'dataset' } as Any) as Any
  eq([back.sheets[0].columns.map((k: Any) => k.kind ?? ''), back.findings.filter((f: Any) => f.code === 'link-dropped').length], [['', 'url', 'email'], 0], 'and such a column comes back as one of addresses')
  const placed = await out(doc([grid({ A1: { v: 'x' } }), data(cols, vals, { placed: { on: 'g', r: 2, c: 2 } })]))
  eq([...placed.part('xl/worksheets/sheet1.xml').matchAll(/<hyperlink ref="([A-Z0-9]+)"/g)].map((m) => m[1]).sort(), ['D4', 'D5', 'E4', 'E6'], 'in a table on a spreadsheet, too')
}

console.log('\nprotection')
{
  const { x, part } = await out(doc([grid({ A1: { v: 'Price' }, B1: { v: 5, unlocked: true }, B2: { unlocked: true } }, { protect: { filter: true } }), { ...grid({ A1: { v: 1 } }), id: 'w', name: 'Warned', protect: { mode: 'warn' } }])), ws = part('xl/worksheets/sheet1.xml')
  eq([/<\/sheetData><sheetProtection sheet="1"[^>]* autoFilter="0"\/>/.test(ws), (part('xl/styles.xml').match(/<protection locked="0"\/>/g) ?? []).length, /<c r="B2" s="\d+"\/>/.test(ws)], [true, 1, true], 'a protected sheet is protected in Excel, and what may be changed here may be changed there, an empty cell too')
  eq([part('xl/worksheets/sheet2.xml').includes('sheetProtection'), x.findings.filter((f: Any) => f.code === 'protection-dropped').map((f: Any) => f.sheet)], [false, ['Warned']], 'one that only warns is not, or Excel would refuse, and that is said')
  const r = await importXlsx(x.bytes, { layout: 'grid' } as Any) as Any, c = r.sheets[0].cells
  eq([r.sheets[0].protect, c.A1.unlocked, c.B1.unlocked, c.B2, r.sheets[1].protect, r.findings.filter((f: Any) => f.code === 'protection-kept').length], [{ filter: true }, undefined, true, { unlocked: true }, undefined, 1], 'and comes back so')
  const some = await importXlsx(await changed(x, 'xl/worksheets/sheet1.xml', (s) => s.replace('scenarios="1"', 'scenarios="1" formatCells="0" insertRows="0" sort="1"')), { layout: 'grid' } as Any) as Any, again = (await out(doc(some.sheets))).part('xl/worksheets/sheet1.xml')
  eq([some.sheets[0].protect, /<sheetProtection[^>]* formatCells="0" insertRows="0" autoFilter="0"\/>/.test(again), /allows some changes/.test(some.findings.find((f: Any) => f.code === 'protection-kept').message)], [{ filter: true, allow: ['formatCells', 'insertRows'] }, true, true], 'what Excel allows on it all the same is kept for Excel, and said')
  const free = await importXlsx(await changed(x, 'xl/worksheets/sheet1.xml', (s) => s.replace(/<sheetProtection[^>]*>/, '')), { layout: 'grid' } as Any) as Any
  eq([free.sheets[0].protect, free.sheets[0].cells.B1], [undefined, { v: 5 }], 'on a sheet that is not protected nothing is marked')
  const wide = await importXlsx(await changed(x, 'xl/worksheets/sheet1.xml', (s) => s.replace('<sheetData>', `<cols><col min="3" max="3" width="9" style="${/<c r="B2" s="(\d+)"/.exec(ws)![1]}"/></cols><sheetData>`)), { layout: 'grid' } as Any) as Any
  eq([wide.sheets[0].protect, wide.sheets[0].cells.B1.unlocked, wide.findings.filter((f: Any) => f.code === 'protection-dropped').length], [undefined, undefined, 1], 'a whole column that is open cannot be said here: not protected, and that is said, rather than shut')
  const t = await importXlsx(await changed((await out(doc([data([{ id: 'a', name: 'A', type: 'number' }], { a: [1, 2] }, { protect: {} })]))).x, 'x', (s) => s), { layout: 'dataset' } as Any) as Any
  eq([t.sheets[0].protect, t.findings.some((f: Any) => f.code === 'protection-dropped')], [undefined, true], 'a dataset made of a protected sheet is not protected, and that is said')
}

console.log('\nwhat dash does not carry')
{
  const { x } = await out(doc([grid({ A1: { v: 1 } })])), z = await readZip(x.bytes), enc = new TextEncoder(), more: Record<string, string> = { 'xl/vbaProject.bin': 'x', 'xl/pivotTables/pivotTable1.xml': '<pivotTableDefinition/>', 'xl/pivotTables/_rels/pivotTable1.xml.rels': '<x/>', 'xl/slicers/slicer1.xml': '<slicers><slicer name="a"/><slicer name="b"/></slicers>', 'xl/connections.xml': '<connections/>', 'xl/media/image1.png': 'x', 'xl/comments1.xml': '<comments><commentList><comment ref="A1"><text/></comment><comment ref="A2"><text/></comment></commentList></comments>', 'xl/threadedComments/threadedComment1.xml': '<ThreadedComments/>' }
  const r = await importXlsx(await writeZip([...[...z].map(([name, d]) => ({ name, data: d })), ...Object.entries(more).map(([name, s]) => ({ name, data: enc.encode(s) }))]), { layout: 'grid' } as Any) as Any
  eq(r.findings.filter((f: Any) => f.code === 'part-dropped').map((f: Any) => f.message.split(/[ -]/).slice(0, 2).join(' ') + (/: (\d+)\./.exec(f.message)?.[1] ?? '')), ['Macros of', 'Pivot tables1', 'Slicers and2', 'Connections to', 'Pictures do1'], 'each is named, with how many')
  eq((await importXlsx(x.bytes, { layout: 'grid' } as Any) as Any).findings.filter((f: Any) => f.code === 'part-dropped'), [], 'and nothing is, when there is none')
  // the same kinds elsewhere, by what [Content_Types].xml says of them: the notes as openpyxl puts them, the others as nobody would
  const S = 'application/vnd.openxmlformats-officedocument.spreadsheetml.', M = 'application/vnd.ms-excel.', away: Array<[string, string, string]> = [['xl/comments/comment1.xml', `${S}comments+xml`, '<comments><commentList><comment ref="A1"><text/></comment></commentList></comments>'], ['xl/code.bin', 'application/vnd.ms-office.vbaProject', 'x'], ['xl/p/a.xml', `${S}pivotTable+xml`, '<p/>'], ['xl/s/a.xml', `${M}slicer+xml`, '<slicers><slicer name="a"/></slicers>'], ['xl/t/a.xml', `${M}timeline+xml`, '<timelines><timeline name="a"/></timelines>'], ['xl/c/a.xml', `${S}connections+xml`, '<connections/>']]
  const parts = [...z].map(([name, d]) => ({ name, data: name === '[Content_Types].xml' ? enc.encode(new TextDecoder().decode(d).replace('</Types>', `<Default Extension="png" ContentType="image/png"/>${away.map(([n, c]) => `<Override PartName="/${n}" ContentType="${c}"/>`).join('')}</Types>`)) : d }))
  const o = await importXlsx(await writeZip([...parts, ...away.map(([name, , s]) => ({ name, data: enc.encode(s) })), { name: 'xl/pictures/a.png', data: enc.encode('x') }]), { layout: 'grid' } as Any) as Any
  eq(o.findings.filter((f: Any) => f.code === 'part-dropped').map((f: Any) => f.message.split(/[ -]/).slice(0, 2).join(' ') + (/: (\d+)\./.exec(f.message)?.[1] ?? '')), ['Macros of', 'Pivot tables1', 'Slicers and2', 'Connections to', 'Pictures do1'], 'and wherever in the file they are')
}

console.log('\na table that sits on a spreadsheet')
{
  const cols = [{ id: 'n', name: 'Item', type: 'text' }, { id: 'q', name: 'Qty (net)', type: 'number' }, { id: 'p', name: 'Price', type: 'number' }, { id: 'e', name: 'Net', type: 'number', formula: '[q]*Price' }, { id: 'd', name: 'Due', type: 'date', formula: '' }]
  const v = { n: ['a', 'b'], q: [1, 2], p: [2.5, 3], d: ['2026-01-02', null] }, on = (more: Any = {}): Any => ({ name: 'Sales', placed: { on: 'g', r: 2, c: 1 }, totals: { e: 'sum' }, ...more })
  const book = (more: Any = {}, g: Any = {}, names: Any = {}): Any => doc([grid({ A1: { v: 'x' }, H1: { f: '=SUM(Sales[Net])' } }, g), data(cols, v, on(more))], { names })
  const { x, part } = await out(book()), ws = part('xl/worksheets/sheet1.xml'), tb = part('xl/tables/table2.xml'), net = 'Sales[[#This Row],[Qty (net)]]*Sales[[#This Row],[Price]]'
  eq([/ name="Sales" displayName="Sales" ref="B3:F6"[^>]* totalsRowCount="1"><autoFilter ref="B3:F5"\/>/.test(tb), tb.includes(`<calculatedColumnFormula>${net}</calculatedColumnFormula></tableColumn>`) && / totalsRowFunction="sum"><calc/.test(tb)], [true, true], 'is a table in Excel, where it sits, with its calculated column and its total')
  eq([ws.includes(`<f>${net}</f><v>2.5</v>`), ws.includes(`<f>${net}</f><v>6</v>`), ws.includes('<f>SUBTOTAL(109,Sales[Net])</f><v>8.5</v>'), ws.includes('<f>SUM(Grid!E4:E5)</f><v>8.5</v>')], [true, true, true, true], 'the formula is in every row, each with what it comes to')
  eq([/<tableParts count="1"><tablePart r:id="rIdP2"\/><\/tableParts><\/worksheet>$/.test(ws), /Id="rIdP2"[^>]*table2\.xml/.test(part('xl/worksheets/_rels/sheet1.xml.rels')), part('[Content_Types].xml').includes('/xl/tables/table2.xml'), x.findings], [true, true, true, []], 'the package knows of it, and there is nothing to say')
  const heads = [...tb.matchAll(/<tableColumn id="\d+" name="([^"]*)"/g)].map((m) => m[1]); eq(heads, ['Item', 'Qty (net)', 'Price', 'Net', 'Due'], 'a heading letter for letter')
  const back = await importXlsx(x.bytes, { layout: 'auto' } as Any) as Any, c = back.sheets[0].cells; eq([c.B3.v, c.E5.f, c.E6.f, c.H1.f], ['Item', '=$C5*$D5', '=SUBTOTAL(109,$E$4:$E$5)', '=SUM(Grid!E4:E5)'], 'and back here every cell is where it was, calculating')
  const drawn = await out(book({}, { 'chart:x': { kind: 'bar' }, 'chartAt:x': { r: 9, c: 1, w: 300, h: 200 }, 'chartData:x': { cats: 'B4:B5', series: [{ id: 'a', values: 'D4:D5', name: 'D3' }] } })), w2 = drawn.part('xl/worksheets/sheet1.xml')
  eq(/<drawing r:id="rIdD"\/><tableParts /.test(w2), true, 'after what is drawn on the sheet: Excel holds to that order')
  const why = async (m: Any, g: Any = {}): Promise<unknown> => { const o = await out(book(m, g)); return [o.x.findings.filter((f: Any) => f.code === 'table-flattened').map((f: Any) => /: (.*)\.$/.exec(f.message)?.[1]), o.part('xl/worksheets/sheet1.xml').includes('tablePart')] }
  eq(await why({ columns: cols.map((k) => (k.id === 'p' ? { ...k, name: 'item ' } : k)) }), [['Excel needs every heading of a table filled in and different'], false], 'two headings alike: plain cells, and why')
  eq(await why({ rids: [], data: Object.fromEntries(Object.keys(v).map((k) => [k, { enc: 'raw', v: [] }])) }), [['it has no rows'], false], 'no rows: the same')
  eq(await why({}, { filter: { ref: 'A1:C9' } }), [['the filter of the spreadsheet reaches into it'], false], 'under the filter of the spreadsheet: the same')
  const says = async (m: Any): Promise<unknown> => { const o = await out(book(m)); return [o.x.findings.map((f: Any) => [f.code, f.column]), /<calculatedColumnFormula>/.test(o.part('xl/tables/table2.xml')), /<c r="E4"[^>]*><v>/.test(o.part('xl/worksheets/sheet1.xml'))] }
  const said = [[['formula-column', 'Net']], false, true]
  eq(await says({ cells: { 'e:2': { v: 99 } } }), said, 'a value typed over one row of it: the column goes out as values, and that is said')
  const other = (formula: string): Any => ({ columns: cols.map((k) => (k.id === 'e' ? { ...k, formula } : k)), data: { ...data(cols, v).data, p: { enc: 'raw', v: [2.5, null] } } })
  eq(await says(other('Price')), said, 'so it does where Excel would show 0 and dash nothing')
  eq([(await says(other('IF(Price>1,Price,"")')) as Any)[0], (await says(other('Price*2')) as Any)[0]], [[], []], 'but an empty text is one there too, and nothing times two is 0 in both')
  eq(await says({ columns: cols.map((k) => (k.id === 'e' ? { ...k, formula: 'Price/SUM(Price)' } : k)) }), said, 'and where it reads the whole column')
  // a date is a text here and a number there
  const due = async (formula: string, type = 'text', d: unknown[] = ['2026-01-02', '2026-02-03']): Promise<string> => { const o = await out(book({ columns: cols.map((k) => (k.id === 'e' ? { ...k, type, formula } : k)), totals: {}, data: { ...data(cols, v).data, d: { enc: 'raw', v: d } } })); return /<c r="E4"[^>]*><f>/.test(o.part('xl/worksheets/sheet1.xml')) ? 'formula' : o.x.findings.map((f: Any) => f.code).join() }
  const texts = ['LEFT(Due,7)', 'VALUE(LEFT(Due,4))', 'LEN(Due)', 'Due="2026-01-02"', 'Due>"2026-01-15"', 'Due&""', 'CONCAT(Item," ",Due)', 'DATEVALUE(Due)', 'IF(Price>1,Due&"","")']
  eq(await Promise.all(texts.map((f) => due(f))), texts.map(() => 'formula-column'), 'what reads a date as text goes out as values, and that is said')
  eq([await due('YEAR(Due)', 'number'), await due('Due+30', 'date'), await due('IF(Due>DATE(2026,1,15),"late","")')], ['formula', 'formula', 'formula'], 'what reads it as a day stays a formula')
  eq(await due('YEAR(Due)', 'number', ['1850-05-01', '2026-01-01']), 'formula-column', 'but not of days before 1900, which Excel has not')
  const made = ['DATE(2026,Price,1)&""', 'LEFT(DATE(2026,Price,1),7)', 'LEN(DATE(2026,Price,1))', 'DATE(2026,Price,1)="2026-01-01"', 'LEFT(TIME(Price,30,0),2)', 'DATE(2026,Price,1)', 'Due=Said', 'IF(Due>Said,1,0)', 'Said+1']
  const with_ = async (formula: string, type = 'text', d: unknown[] = ['2026-01-02', '2026-02-03']): Promise<string> => { const o = await out(doc([grid({}), data([...cols.map((k) => (k.id === 'e' ? { ...k, type, formula } : k)), { id: 's', name: 'Said', type: 'text' }], { ...v, d, s: ['2026-01-02', '2026-01-05'] }, on({ totals: {} }))])); return /<c r="E4"[^>]*><f>/.test(o.part('xl/worksheets/sheet1.xml')) ? 'formula' : o.x.findings.map((f: Any) => f.code).join() }
  eq(await Promise.all(made.map((f) => with_(f))), made.map(() => 'formula-column'), 'so does what makes a day itself, or holds one against a day in words')
  eq(await Promise.all(['MONTH(Price)', 'HOUR(Price/9)', 'TEXT(Price,"mmm")', 'Said<"2026-01-04"', 'Item*2', 'VALUE(Item)'].map((f) => with_(f))), Array(6).fill('formula-column'), 'the month of a plain number, and what is an error here, too')
  eq(await Promise.all(['TEXT([Qty (net)],"000")', 'YEAR(DATE(2026,[Qty (net)],1))', 'IF(MONTH(Due)<=3,"Q1","Q2")', '"Q"&INT((MONTH(Due)+2)/3)', 'YEAR(Due)&""'].map((f) => with_(f))), Array(5).fill('formula'), 'not what is read out of a day, which is a number')
  eq([await with_('IF(Due="","",Due+30)', 'date', ['2026-01-02', null]), await with_('IFERROR(YEAR(Due),0)', 'number', ['2026-01-02', null])], ['formula', 'formula-column'], 'a day that may be missing: asked for, it is safe; an error that is hidden is not')
  eq(await Promise.all(['ROUND(Price)', 'POWER(Price)', 'LEN(Item,3)', 'TEXT(Price,"0.00 EUR")', 'TEXT(Price,"0.00")', 'TEXT(Due,"yyyy")', 'MROUND(Price,0.1)', 'DATEDIF(Due,Due,"MD")', 'Price&""', 'IFERROR(Item*1,0)', 'IFERROR(Said*1,0)'].map((f) => with_(f))), Array(11).fill('formula-column'), 'an argument too few or too many, a point in a text, what Excel rounds or counts otherwise, a text as a number')
  const money = await out(doc([grid({}), data([{ id: 'b', name: 'Betrag', type: 'text' }, { id: 'q', name: 'Qty', type: 'number' }, { id: 'e', name: 'E', type: 'number', formula: 'Betrag*Qty' }], { b: ['1,50', '2,75'], q: [1, 2] }, { placed: { on: 'g', r: 0, c: 0 } })])); eq([money.part('xl/worksheets/sheet1.xml').includes('<f>'), money.x.findings.length], [false, 1], '1,50 in words is 150 in an English Excel: no formula')
  eq(await Promise.all(['YEAR(Due)', 'MONTH(Due)', 'WEEKDAY(Due)'].map((f) => with_(f, 'number', ['2026-01-02', null]))), ['formula-column', 'formula-column', 'formula-column'], 'and the month of no day, which is an error here and January there')
  eq(await Promise.all(['DATE(2026,[Qty (net)],1)', 'EDATE(Due,1)', 'EOMONTH(Due,0)'].map((f) => with_(f, 'date'))), ['formula', 'formula', 'formula'], 'a day that is made of others, in a column of days, stays a formula')
  const clocks = await out(book({ columns: cols.filter((c) => c.id !== 'e'), data: { ...data(cols, v).data, d: { enc: 'raw', v: ['08:30', '23:15'] } }, totals: { d: 'max' } }, { cells: {} })), cw = clocks.part('xl/worksheets/sheet1.xml'); eq(/<c r="E6" s="(\d+)"/.exec(cw)?.[1] !== undefined && !clocks.part('xl/styles.xml').includes('yyyy'), true, 'the latest of times is a time')
  const ruled = async (ref: string, rule: Any = { kind: 'number', min: 0, max: 5, on: 'reject' }): Promise<string[]> => [...(await out(book({ columns: cols.map((k) => (k.id === 'q' ? { ...k, validate: { kind: 'number', min: 1, max: 9, on: 'reject' } } : k)) }, { cells: {}, validations: [{ ref, rule }] }))).part('xl/worksheets/sheet1.xml').matchAll(/<dataValidation [^>]*sqref="([^"]*)"/g)].map((m) => m[1])
  eq([await ruled('A1:Z99'), await ruled('C4:C5')], [['A1:Z2 A3:A6 G3:Z6 A7:Z99', 'C4:C5'], ['C4:C5']], 'a rule of the spreadsheet stops at the table, whose columns have their own')
  // headings that brackets have a use for, line breaks as Windows writes them, a tab
  const odd = async (q: string, name = 'Sales'): Promise<Any> => { const o = await out(book({ name, columns: cols.map((k) => (k.id === 'q' ? { ...k, name: q } : k)) }, { cells: {} })), t = o.part('xl/tables/table2.xml'), str = [...o.part('xl/sharedStrings.xml').matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((m) => m[1].replace(/&apos;/g, "'")); const h = /<tableColumn id="2" name="([^"]*)"/.exec(t)![1].replace(/_x000a_/g, '\n').replace(/&apos;/g, "'"); return [str.includes(h), h, /<c r="E4"[^>]*><f>([^<]*)/.exec(o.part('xl/worksheets/sheet1.xml'))?.[1], t.includes('calculatedColumn')] }
  eq(await odd("Q'ty [x] #1"), [true, "Q'ty [x] #1", 'C4*D4', false], 'a heading with brackets in it: the formula names the cells')
  eq([await odd('Net\r\nqty'), (await odd('Net\tqty'))[1], (await odd('Net\u0001qty'))[1]], [[true, 'Net\nqty', 'C4*D4', false], 'Net qty', 'Netqty'], 'a heading is letter for letter the same in the cell and in the table')
  eq((await odd('Qty', 'Größe'))[2], 'C4*D4', 'so does one in a table whose name is not of plain letters')
  const v6 = async (link: string): Promise<string | undefined> => / Target="([^"]*)" TargetMode/.exec((await out(doc([grid({ A1: { v: 1, link } })]))).part('xl/worksheets/_rels/sheet1.xml.rels'))?.[1]
  eq([await v6('http://[2001:db8::1]:8080/a'), await v6('http://{server}/a')], ['http://[2001:db8::1]:8080/a', 'http://%7Bserver%7D/a'], 'brackets stay in an address only where they belong')
  // what a column has besides its values
  const full = await out(book({ columns: [cols[0], { ...cols[1], validate: { kind: 'number', min: 1, max: 9, on: 'reject' } }, { ...cols[2], validate: { kind: 'formula', formula: '=C2>1', on: 'warn' } }, { id: 'e', name: 'Kind', type: 'enum', options: ['x', 'y'] }, cols[4]], totals: { d: 'max' }, condfmt: { q: [{ kind: 'cellValue', op: '>', value: 1, style: { bold: true } }, { kind: 'formula', expr: 'value > [Price]', style: { bold: true } }] }, data: { ...data(cols, v).data, e: { enc: 'raw', v: ['x', 'y'] } }, cells: { 'q:1': { f: '=B1*5', v: 5 } } }, { cells: {} })), fs = full.part('xl/worksheets/sheet1.xml')
  eq([/<\/sheetData>.*<conditionalFormatting sqref="C4:C5">.*\$C4.*\$D4.*<\/conditionalFormatting><dataValidations count="2">/.test(fs), /type="decimal"[^>]*sqref="C4:C5"/.test(fs), /type="list"[^>]*sqref="E4:E5"/.test(fs)], [true, true, true], 'rules, lists and colours by value go along, where the table sits')
  eq(full.x.findings.map((f: Any) => f.code), ['formula-column', 'data-validation'], 'a formula in one cell of it, and a rule that is a formula, do not: said')
  eq([/<c r="F6" s="(\d+)"><f>SUBTOTAL\(104,Sales\[Due\]\)<\/f><v>46024<\/v>/.test(fs), full.part('xl/styles.xml').includes('yyyy-mm-dd')], [true, true], 'the latest day of a column is a day')
  eq(/ displayName="([^"]*)"/.exec((await out(doc([data([{ id: 'a', name: 'A', type: 'number' }], { a: [1, 2] }, { tableName: 'R1C1', totals: { a: 'sum' } })]))).part('xl/tables/table1.xml'))?.[1], 'Table1', 'R1C1 is a cell too, and no name for a dataset')
  // each kind of total by Excel's name for it; not where Excel would leave rows out
  const sums = async (op: string, g: Any = {}, name = 'Price'): Promise<unknown> => { const o = await out(book({ columns: cols.map((k) => (k.id === 'p' ? { ...k, name } : k.id === 'e' ? { ...k, formula: '[q]*2' } : k)), totals: { p: op } }, { cells: { A1: { v: 1 } }, ...g })); return [/ totalsRowFunction="(\w+)"/.exec(o.part('xl/tables/table2.xml'))?.[1], /<c r="D6"[^>]*><f>([^<]*)<\/f><v>([^<]*)/.exec(o.part('xl/worksheets/sheet1.xml'))?.slice(1)] }
  eq(await Promise.all(['sum', 'avg', 'count', 'min', 'max'].map((op) => sums(op))), [['sum', ['SUBTOTAL(109,Sales[Price])', '5.5']], ['average', ['SUBTOTAL(101,Sales[Price])', '2.75']], ['countNums', ['SUBTOTAL(102,Sales[Price])', '2']], ['min', ['SUBTOTAL(105,Sales[Price])', '2.5']], ['max', ['SUBTOTAL(104,Sales[Price])', '3']]], 'a total is Excel’s own, and follows a filter set there')
  eq([await sums('sum', { rowOutline: { hidden: [[3, 3]] } }), await sums('sum', { filter: { ref: 'H3:H5', n: 1 }, 'filterBy:7:0': { where: { op: 'isOneOf', values: ['x'] }, hidden: [[4, 4]], n: 1, c: 7 } }), await sums('sum', {}, 'Pri#ce')], [['custom', ['SUM(D4:D5)', '5.5']], ['custom', ['SUM(D4:D5)', '5.5']], ['custom', ['SUM(D4:D5)', '5.5']]], 'where rows of the table are hidden, which Excel would leave out, it is the sum of the cells, as here')
  const called = async (name: string, names: Any = {}): Promise<string | undefined> => / displayName="([^"]*)"/.exec((await out(book({ name }, { cells: {} }, names))).part('xl/tables/table2.xml'))?.[1]
  eq([await called('T1'), await called('My sales 2026'), await called('2026'), await called('Größe'), await called('R1C1'), await called('Rate', { rate: { value: 1 } })], ['_T1', 'My_sales_2026', '_2026', 'Größe', '_R1C1', 'Rate_2'], 'a name that Excel takes: no address, no space, no name of the workbook')
  eq(/ displayName="([^"]*)"/.exec((await out(doc([data([{ id: 'a', name: 'A', type: 'number' }], { a: [1, 2] }, { totals: { a: 'sum' } })]))).part('xl/tables/table1.xml'))?.[1], 'Table1', 'a dataset with totals is not called T1 there, which is a cell')
}

console.log('\nwhich formulas Excel works out alike')
{
  const col = (l: unknown[], day = false): Any => holdingOf(l.map((v) => ({ v, day }))), C: Any = {
    A: col([3, 7]), B: col([0.3, 0.2]), C: col([-8, 27]), D: col([46024, 46090], true), E: col([46024, null], true), F: col(['paid', 'open']), G: col(['9:00', '1:10']), H: col([40063813339310]), I: col([true, false]), J: col([5000, 46024], true), K: col(['a\u0007b']), L: col(['x'.repeat(20000)]), M: col([null, 2026]), N: col([1, 12]), O: col(['1,50', 3]), P: col([0.35, 0.9], true),
  }
  const to = (f: string): unknown => comesTo(f, (a: string) => C[a[0]]), said = (l: string[]): unknown => l.filter((f) => to(f) !== null), left = (l: string[]): unknown => l.filter((f) => to(f) === null)
  const yes = ['A1*B1', 'B1-A1-B1', 'ROUND(B1-A1,2)', 'ROUND(B1-A1,2)>0', 'IF(A1-N1>0,"more","less")', 'IF(A1>N1,B1,0)', 'B1/A1', 'A1*100/N1', 'IF(A1=0,0,B1/A1)', 'IFERROR(B1/A1,0)', 'A1^2', 'MOD(N1,2)', 'INT(B1)', 'IF(F1="paid",B1,0)', 'F1&" "&A1', 'UPPER(LEFT(F1,1))', 'YEAR(D1)', 'D1+30', 'D1-D1', 'IF(E1="","",E1+30)', 'EDATE(D1,1)', 'DATE(YEAR(D1)+1,1,1)', 'DATE(2026,N1,1)', 'EOMONTH(DATE(2026,N1,1),0)', 'WEEKDAY(D1,2)', 'D1<DATE(2026,6,1)', 'DATEDIF(D1,D1,"m")', 'IF(I1,1,2)', 'IF(AND(A1>1,N1<3),1,0)', 'HOUR(P1)', 'LEN(F1)', 'ISNUMBER(FIND("a",F1))', 'TEXT(A1,"000")', 'TRUNC(B1,1)', 'TRUNC(B1)', 'EVEN(A1)', 'IF(ISODD(A1),1,0)', 'QUOTIENT(A1,2)', 'SUMSQ(A1,B1)', 'EXACT(F1,"paid")', 'DEGREES(B1)', 'ROUND(SIN(B1),3)']
  eq(left(yes.map((f) => (f.startsWith('UPPER') ? 'UPPER(LEFT(F1,1))' : f))), ['UPPER(LEFT(F1,1))'], 'the usual ones do (capitals of a text with an i are others in Turkey)')
  const not: Array<[string, string[]]> = [
    ['what a subtraction leaves decides nothing', ['IF(B1-A1-B1<0,1,0)', 'IF(B1-A1=0,1,0)', 'INT(B1-A1)', 'SIGN(B1-A1)', 'ROUNDUP(B1-A1,0)', 'IF(B1-A1,1,0)', '1/(B1-A1)', 'IFERROR(1/(B1-A1-B1),0)', 'SQRT(B1-B1)', 'IF((B1-A1)*2>0,1,0)', 'IF(P1-P1>0.5,1,0)', '(B1-A1)^2', 'TRUNC(B1-A1)', 'TRUNC(B1*100)', 'QUOTIENT(H1*10,2)', 'IF(LOG(A1)=1,1,0)', 'INT(DEGREES(B1))', 'IF(COS(B1)>0.5,1,0)']],
    ['texts that look like a time are compared as one here', ['G1="09:00"', 'IF(G1=G1,1,0)', 'F1&":"&A1=F1', 'F1="1:10"', 'F1<F1']],
    ['days before 1901 are counted otherwise', ['WEEKDAY(DATE(M1,1,1))', 'DATE(2026,3,1)-DATE(M1,1,1)', 'D1-DATE(1900,1,1)', 'DAY(DATE(1900,2,29))', 'WEEKDAY(EDATE(D1,-1512))', 'YEAR(D1-46000)', 'YEAR(E1+1)', 'EDATE((E1),1)', 'YEAR(MAX(E1,E1))', 'DATE(2026,A1*A1*A1,1)', 'MONTH(A1)', 'IFERROR(YEAR(E1),0)']],
    ['Excel’s limits', [`F1&"${'q'.repeat(300)}"`, `${'IF(A1>1,'.repeat(70)}1${',0)'.repeat(70)}`, `AND(${Array(300).fill('A1>1').join(',')})`, Array(3000).fill('A1').join('+'), 'A1\u00a0*B1', 'A1*\u3000B1', 'LEN(L1&L1)', 'A1*1234567890123456']],
    ['what it counts, reads or writes otherwise', ['MOD(H1,10)', 'MOD(B1,0.1)', 'C1^(1/3)', 'IFERROR(POWER(C1,1/3),0)', 'LEN(K1)', 'O1*A1', 'F1*1', 'D1&""', 'B1&""', 'I1+1', 'I1&""', 'TEXT(B1,"0.00")', 'ROUND(B1)', 'LEN(F1,3)', 'A1>F1', 'AND(A1,I1)', 'SUM(A1:A2)', 'NOSUCH(A1)', 'Sheet2!A1', 'EVEN(B1)', 'ISODD(B1)', 'IF(ISODD(M1),1,0)', 'QUOTIENT(B1,2)', 'QUOTIENT(A1,N1)', 'EXACT(A1,F1)', 'N(D1)', 'GCD(A1,N1)', 'A1 B1', '(A1', 'A1)', '']],
  ]
  for (const [m, l] of not) eq(said(l), [], m)
}

console.log('\nthe author')
{
  const { x } = await out(doc([grid({ A1: { v: 1 } })], { meta: { author: 'Ada & Co' } })), who = async (s: string): Promise<unknown> => ((await importXlsx(await changed(x, 'docProps/core.xml', (c) => c.replace('Ada &amp; Co', s)), { layout: 'grid' } as Any)) as Any).author
  eq([await who('Ada &amp; Co'), await who('  '), await who('openpyxl'), await who('Microsoft Office User')], ['Ada & Co', undefined, undefined, undefined], 'who made the file, and no program')
  const blank = doc([grid({})]), a = (d: Any, n?: string): unknown => { const r = importedAuthor(d, n); return [(r.patches[0] as Any)?.props.meta, r.findings.map((f) => f.code)] }
  eq([a({ ...blank, meta: { keywords: 'k' } }, 'Ada'), a(blank), a({ ...blank, meta: { author: 'Ada' } }, 'Ada')], [[{ keywords: 'k', author: 'Ada' }, ['author']], [undefined, []], [undefined, []]], 'an empty workbook takes the author over, and says so')
  eq([a({ ...blank, meta: { author: 'Bo' } }, 'Ada'), a(doc([grid({ A1: { v: 1 } })]), 'Ada')], [[undefined, ['author']], [undefined, ['author']]], 'one with an author or sheets of its own does not, and says that')
}

console.log('\nwhat has words in it and stays behind')
{
  const note = { id: 'c', author: 'a', at: '2026-01-01', text: 'look here', anchor: { kind: 'sheet' } }
  const { x } = await out(doc([grid({ A1: { v: 1 } }, { comments: [note, { ...note, id: 'd' }] })], { story: { steps: [{ id: 's', title: 'One' }] } }))
  eq(x.findings.map((f: Any) => f.message), ['The story is not in the export.', 'Comments are not in the export: 2. Notes on cells are.'], 'the comments and the story are named before an export')
  const z = await readZip((await out(doc([grid({ A1: { v: 1 } })]))).x.bytes), enc = new TextEncoder()
  const r = await importXlsx(await writeZip([...[...z].map(([name, data]) => ({ name, data })), { name: 'xl/drawings/drawing1.xml', data: enc.encode('<xdr:wsDr><xdr:twoCellAnchor><xdr:sp macro=""><xdr:spPr/><xdr:txBody>words</xdr:txBody></xdr:sp></xdr:twoCellAnchor></xdr:wsDr>') }]), { layout: 'grid' } as Any) as Any
  eq(r.findings.filter((f: Any) => f.code === 'part-dropped').map((f: Any) => f.message), ['Shapes and text boxes do not come along, nor what is written in them: 1.'], 'and a text box on import')
  // a slicer, as Excel writes one: a frame of its own kind, and a shape for an older Excel
  const slicer = '<mc:AlternateContent><mc:Choice Requires="sle15"><xdr:graphicFrame macro=""><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/drawing/2010/slicer"><sle:slicer name="Region"/></a:graphicData></a:graphic></xdr:graphicFrame></mc:Choice><mc:Fallback><xdr:sp macro=""><xdr:txBody>This shape represents a slicer.</xdr:txBody></xdr:sp></mc:Fallback></mc:AlternateContent>'
  const { readCharts } = await import('../dash/src/xlsxchart.ts'), parts: Record<string, string> = { 'xl/drawings/drawing1.xml': `<xdr:wsDr><xdr:twoCellAnchor>${slicer}</xdr:twoCellAnchor></xdr:wsDr>`, 'xl/worksheets/_rels/sheet1.xml.rels': '<Relationships><Relationship Id="rId1" Type="http://x/drawing" Target="../drawings/drawing1.xml"/></Relationships>' }
  const q = await importXlsx(await writeZip([...[...z].map(([name, data]) => ({ name, data })), { name: 'xl/slicers/slicer1.xml', data: enc.encode('<slicers><slicer name="a"/></slicers>') }, { name: 'xl/drawings/drawing1.xml', data: enc.encode(parts['xl/drawings/drawing1.xml']) }]), { layout: 'grid' } as Any) as Any
  eq([q.findings.filter((f: Any) => f.code === 'part-dropped').map((f: Any) => f.message), readCharts('xl/worksheets/sheet1.xml', '<worksheet><drawing r:id="rId1"/></worksheet>', (n) => parts[n])], [['Slicers and timelines do not come along: 1.'], { charts: [], more: 0 }], 'a slicer is a slicer, and no text box and no chart')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
