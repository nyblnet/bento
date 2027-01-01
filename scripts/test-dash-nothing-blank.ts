#!/usr/bin/env node
// NO WAY IN EMPTIES A CELL THAT HOLDS SOMETHING.
//
//   node scripts/test-dash-nothing-blank.ts
//
// A column that is nine parts in ten numbers comes in as one of numbers, and what was no number in it (a code, `n/a`, `#N/A`) came in blank,
// with a count of them in the list after the import. Whoever opened an Excel workbook in dash had lost the codes in it. They come in as the
// text they are: from an .xlsx, a .csv, a range made a dataset, a column split in two, and a paste into a dataset.

// A code with a nought before it (`02134`) is no number: in a .csv it makes its column one of text, or the nought would be gone for good.

import { registerHooks } from 'node:module'
registerHooks({ load: (u, c, n) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) })
const { importXlsx, importPatches } = await import('../dash/src/xlsx.ts') as any
const { importDelimited } = await import('../dash/src/import.ts') as any
const { promoteRange, computeCanvas } = await import('../dash/src/promote.ts') as any
const { planSplit } = await import('../dash/src/tocolumns.ts') as any
const { planPasteSpecial, tablePastePatches } = await import('../dash/src/pastespecial.ts') as any
const { Store } = await import('../dash/src/store.ts') as any
const { parseDoc } = await import('../dash/src/model.ts') as any
const { mistypedWhy } = await import('../dash/src/grid.ts') as any
const { writeZip } = await import('../dash/src/zip.ts') as any
let checks = 0, failures = 0
const js = JSON.stringify, ok = (cond: boolean, msg: string, more?: unknown): void => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok   ' : 'FAIL '} ${msg}${cond || more === undefined ? '' : `\n        ${js(more).slice(0, 700)}`}`) }
const read = (d: any): unknown[] => (d.enc === 'dict' ? d.idx.map((i: number | null) => (i === null ? null : d.dict[i])) : d.v)
const enc = new TextEncoder()

type Cell = { n: number } | { s: string } | { e: string } | { b: boolean } | { day: number }
/** an .xlsx with one column, by hand */
async function book(cells: Cell[]): Promise<Uint8Array> {
  const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006'
  const one = (c: Cell, i: number): string => { const r = `r="A${i + 2}"`; return `<row r="${i + 2}">${'n' in c ? `<c ${r}><v>${c.n}</v></c>` : 's' in c ? `<c ${r} t="inlineStr"><is><t>${c.s}</t></is></c>` : 'e' in c ? `<c ${r} t="e"><v>${c.e}</v></c>` : 'b' in c ? `<c ${r} t="b"><v>${c.b ? 1 : 0}</v></c>` : `<c ${r} s="1"><v>${c.day}</v></c>`}</row>` }
  const x = (s: string): Uint8Array => enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${s}`)
  return writeZip([
    { name: '[Content_Types].xml', data: x(`<Types xmlns="${P}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>`) },
    { name: '_rels/.rels', data: x(`<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`) },
    { name: 'xl/workbook.xml', data: x(`<workbook xmlns="${M}" xmlns:r="${R}"><workbookPr/><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`) },
    { name: 'xl/_rels/workbook.xml.rels', data: x(`<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rIdY" Type="${R}/styles" Target="styles.xml"/></Relationships>`) },
    { name: 'xl/styles.xml', data: x(`<styleSheet xmlns="${M}"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`) },
    { name: 'xl/worksheets/sheet1.xml', data: x(`<worksheet xmlns="${M}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Code</t></is></c></row>${cells.map(one).join('')}</sheetData></worksheet>`) },
  ])
}
interface In { type: string; v: unknown[]; said: string[]; failed: unknown; cells?: any; more?: string[] }
/** as it stands in the workbook afterwards */
const xlsx = async (cells: Cell[]): Promise<In> => {
  const r = await importXlsx(await book(cells), { idPrefix: 'x' }), doc: any = { format: 'bento/dash', version: 1, docId: 'd', title: 't', sheets: [] }, s = new Store(doc)
  s.commit(importPatches(s.doc, r.sheets)); const t = s.doc.sheets[0], c = t.columns[0]
  return { type: c.type, v: read(t.data[c.id]), said: r.findings.filter((f: any) => f.code === 'coerce-failed').map((f: any) => f.message), failed: c.failed }
}
const csv = (l: string[]): In => { const r = importDelimited(['Code', ...l].join('\n')), c = r.sheet.columns[0]; return { type: c.type, v: read(r.sheet.data[c.id]), said: r.findings.filter((f: any) => ['coerce-failed', 'codes'].includes(f.code)).map((f: any) => f.message), failed: c.failed } }
const range = (l: any[]): In => {
  const cells = Object.fromEntries([{ v: 'Code' }, ...l.map((v) => (v && typeof v === 'object' ? v : { v }))].map((c, i) => [`A${i + 1}`, c]))
  const r = promoteRange({ cells, computed: computeCanvas(cells) }, { top: 0, left: 0, bottom: l.length, right: 0 }, { sheetId: 'ds', name: 'D', at: '' }), c = r.sheet.columns[0]
  return { type: c.type, v: read(r.sheet.data[c.id]), said: r.findings.filter((f: any) => ['coerce-failed', 'formula-error'].includes(f.code)).map((f: any) => f.message), failed: c.failed, cells: r.sheet.cells, more: r.findings.map((f: any) => f.code) }
}
const split = (l: string[]): In => { const r = planSplit(l.map((x) => `a|${x}`), { by: '|' }, [{ id: 'p', name: 'P' }, { id: 'q', name: 'Code' }]), c = r.columns[1]; return { type: c.type, v: r.values[1], said: r.findings.filter((f: any) => ['split-coerce-failed', 'split-codes'].includes(f.code)).map((f: any) => f.message), failed: c.failed } }
const paste = (type: string, l: unknown[], parsed?: string): In & { texts?: any } => {
  const col = { id: 'c', name: 'Code', type, parsed }, plan = planPasteSpecial({ kind: 'canvas', rows: l.map((v, r) => [{ v, r, c: 0 }]) }, { what: 'values' })
  const w = tablePastePatches({ sheet: 't', colAt: (dc: number) => (dc === 0 ? col : null), ridAt: (dr: number) => dr + 1, had: () => undefined, overrideAt: () => undefined, row: 0, col: 0 }, plan)
  const p = w.patches.find((x: any) => x.op === 'setCells'); return { type, v: p.v, said: [], failed: undefined, texts: w.texts }
}

const N = [1, 2, 3, 4, 5, 6, 7, 8, 9], TEXTS = ['02134', 'n/a', 'A-17', '#N/A']
const holds = (what: string, r: In, type: string, want: unknown[], said = 1): void => ok(r.type === type && js(r.v) === js(want) && r.said.length === said && r.said.every((m) => m.includes('Code') && / 1\./.test(m) && !/blank/i.test(m)) && (type !== 'number' || r.failed === undefined), what, r)
for (const w of TEXTS) {
  console.log(`\nnine numbers and ${w}`)
  // (a file that knows nothing but letters: one code, and all of them are text. A workbook says of each cell what it is.)
  const lone = w === '02134', kind = lone ? 'text' : 'number', all = lone ? [...N.map(String), w] : [...N, w]
  holds('.xlsx', await xlsx([...N.map((n) => ({ n })), w[0] === '#' ? { e: w } : { s: w }]), 'number', [...N, w])
  holds('.csv', csv([...N.map(String), w]), kind, all)
  holds('a range made a dataset', range([...N, w]), 'number', [...N, w])
  holds('a column split in two', split([...N.map(String), w]), kind, all)
  holds('pasted among numbers', paste('number', [...N, w]), 'number', [...N, lone ? 2134 : w], 0)
  if (w !== '02134') ok(!!mistypedWhy({ id: 'c', name: 'C', type: 'number' }, w), 'and it is marked at its cell')
}
ok(/^Text here, so a sum/.test(mistypedWhy({ id: 'c', name: 'C', type: 'number' }, '02134') ?? ''), 'a code among numbers from an .xlsx is marked: “Text here, so a sum leaves it out”')

console.log('\na nought before it')
for (const [w, is] of [['007', '007'], ['02134', '02134'], ['00', '00'], ['0', 0], ['0.5', 0.5], ['-05', -5], ['0,5', 0.5]] as Array<[string, unknown]>) {
  const text = typeof is === 'string', l = w === '0,5' ? ['1,5', '2,5', '"0,5"'] : ['1.5', '2.5', w], r = w === '0,5' ? importDelimited('Code\n1,5\n2,5\n0,5', { delimiter: ';' }) : null
  const got = r ? { type: r.sheet.columns[0].type, v: read(r.sheet.data[r.sheet.columns[0].id]), said: r.findings.map((f: any) => f.message) } : csv(l)
  ok(got.type === (text ? 'text' : 'number') && js(got.v) === js(text ? ['1.5', '2.5', w] : [1.5, 2.5, is]) && got.said.length === (text ? 1 : 0), `.csv: ${w} is ${text ? 'a code, and stays' : 'a number'}`, got)
}
{ const r = csv(['00:30', '01:15', '12:00']); ok(r.type === 'text' && js(r.v) === js(['00:30', '01:15', '12:00']) && !r.said.length, '.csv: 00:30 is a time, and stays as it is', r) }
{ const l = Array.from({ length: 1000 }, (_, i) => String(10000 + i)); l[617] = '02134'; const r = csv(l); ok(r.type === 'text' && js(r.v) === js(l) && r.said.length === 1 && / 1\./.test(r.said[0]), '.csv: one of a thousand has it: all of them stay, and the list says why', [r.type, r.v[617], r.said]) }
{ const r = range([{ v: '02134', format: '@' }, { v: '90210', format: '@' }, { v: '10001', format: '@' }]); ok(r.type === 'text' && js(r.v) === js(['02134', '90210', '10001']), 'a range of cells that are text by their format: a column of text', r) }
{ const r = range([{ v: 2134, format: '00000' }, { v: 90210, format: '00000' }]); ok(r.type === 'number' && js(r.v) === js([2134, 90210]) && !r.said.length, '…and numbers that are shown with noughts are numbers', r) }

console.log('\nwhat a number cannot hold')
for (const [w, code] of [['123456789012345678', true], ['12345678901234567', true], ['-123456789012345678', true], ['4111111111111111', false], ['1234567890123456', false], ['+41446333830', true], ['+5', false], ['+123456', false], ['+1234567', true]] as Array<[string, boolean]>) {
  const r = csv(['3', '4', w]); ok(r.type === (code ? 'text' : 'number') && js(r.v) === js(code ? ['3', '4', w] : [3, 4, Number(w)]) && r.said.length === (code ? 1 : 0) && (!code || r.said[0].includes(w)), `.csv: ${w} ${code ? 'is a code, and stays' : 'is a number'}`, r)
}
holds('a range with a long code in it', range([...N, '123456789012345678']), 'number', [...N, '123456789012345678'])

{
  const { coerceForColumn } = await import('../dash/src/grid.ts') as any, { coerceInput } = await import('../dash/src/cellprops.ts') as any, { recalcCells } = await import('../dash/src/cellformula.ts') as any
  const LONG = ['41111111111111111', '12345678901234567890', '-12345678901234567', '+41111111111111111', '00012345678901234'], HELD: Array<[string, number]> = [['4111111111111111', 4111111111111111], ['1234567890123456', 1234567890123456], ['12345678901234567000', 12345678901234567000], ['-5', -5], ['1.5', 1.5]]
  for (const [how, f] of [['typed among numbers', (w: string) => coerceForColumn(w, 'number')], ['typed among amounts', (w: string) => coerceForColumn(w, 'money')], ['pasted as values among numbers', (w: string) => paste('number', [w]).v[0]], ['typed in a cell of a spreadsheet', (w: string) => coerceInput(undefined, w).v], ['…in one with a format for numbers', (w: string) => coerceInput({ format: '#,##0' }, w).v]] as Array<[string, (w: string) => unknown]>)
    ok(LONG.every((w) => f(w) === w) && HELD.every(([w, n]) => f(w) === n), `${how}: digits that a number cannot hold stay as they are written, others are numbers`, [LONG.map(f), HELD.map(([w]) => f(w))])
  ok(LONG.slice(0, 2).every((w) => /^Not a number/.test(mistypedWhy({ id: 'c', name: 'C', type: 'number' }, w) ?? '')), '…marked as what a sum leaves out, and nobody is told to type it again')
  const { datasetEntered, enteredForm } = await import('../dash/src/cellprops.ts') as any, BIG = [1e21, 2.5e21, 1.2345678901234568e25, 6.02214076e23, -1e21, 1e100, 1.7976931348623157e308, 2 ** 70, 12345678901234567000, 2 ** 60, 2432902008176640000, 9007199254740993, 1e16, 123456789012345.6]
  const back = BIG.map((n) => [coerceForColumn(datasetEntered(n, { type: 'number' }), 'number'), coerceInput(undefined, enteredForm({ v: n })).v])
  ok(back.every(([a, b], i) => a === BIG[i] && b === BIG[i]), 'a large number that is opened in the editor and entered again is that number', back.map((x, i) => [BIG[i], ...x]).filter(([n, a, b]) => a !== n || b !== n))
  ok(coerceForColumn('2000000000000000000000', 'number') === 2e21 && coerceForColumn('1234567890123456789012', 'number') === '1234567890123456789012', '…and with a digit changed too; 22 digits of a code stay a code')
  const f = coerceInput(undefined, '=12345678901234567890*2'), v = [...recalcCells({ rows: 1, cols: 1, valueAt: () => null, formulaAt: () => f.f }).values.values()][0]
  ok(f.f === '=12345678901234567890*2' && v === 12345678901234567890 * 2, 'in a formula they are a number', [f, v])
}

console.log('\nwhere a person types, in every language')
{
  const { coerceForColumn, datasetWrite } = await import('../dash/src/grid.ts') as any, { coerceInput } = await import('../dash/src/cellprops.ts') as any, { submitForm } = await import('../dash/src/galleryform.ts') as any, { setViewerLocale } = await import('../dash/src/format.ts') as any
  const W = ['12345678901234567890', '02134', '1e21', '1.200,5'], AMONG = ['12345678901234567890', 2134, 1e21, 1200.5]
  const sheet = (type: string, more: any = {}): any => ({ id: 't', name: 'T', kind: 'table', columns: [{ id: 'c', name: 'C', type, ...more }], rids: [[1, 1]], nextRid: 2, steps: [], data: { c: { enc: 'raw', v: [null] } } })
  const card = (w: string, type: string, more?: any): unknown => { const t = sheet(type, more), r = datasetWrite(t, t.columns[0], 1, w); return r.patches.find((p: any) => p.op === 'setCells')?.v[0] }
  const form = (w: string, type: string): unknown => { const t = sheet(type), r = submitForm(t, { id: 'v', name: 'V', type: 'form' }, { c: w }, coerceForColumn); return r.ok ? r.values.c : r.errors }
  for (const lang of ['en-US', 'de-DE', 'es-ES', 'fr-FR', 'it-IT', 'ja-JP', 'pt-BR', 'zh-Hans', 'zh-Hant', 'de-CH']) {
    setViewerLocale(lang)
    const got = { card: W.map((w) => card(w, 'number')), form: W.map((w) => form(w, 'number')), text: W.map((w) => card(w, 'text')), form2: W.map((w) => form(w, 'text')), cell: W.map((w) => coerceInput(undefined, w).v) }
    ok(js(got.card) === js(AMONG) && js(got.form) === js(AMONG) && js(got.text) === js(W) && js(got.form2) === js(W) && js(got.cell) === js([W[0], W[1], 1e21, 1200.5]), `${lang}: ${W.join('  ')}, in the record card, the form and a cell`, got)
  }
  setViewerLocale(undefined)
  ok(js(W.map((w) => card(w, 'text', { seen: 'text' }))) === js(W), 'and in a column that dash took for text')
}

console.log('\ndays')
ok(js(csv(['31/12/99', '30/12/98', '29/1/29', '28/1/30', '1/2/00']).v) === js(['1999-12-31', '1998-12-30', '2029-01-29', '1930-01-28', '2000-02-01']), '.csv: two digits are a year as in Excel: 00 to 29 are 20.., 30 to 99 are 19..', csv(['31/12/99', '30/12/98', '29/1/29', '28/1/30', '1/2/00']).v)
{ const { typedDay } = await import('../dash/src/typeddays.ts') as any; ok(typedDay('31/12/99', 'dmy') === '1999-12-31' && typedDay('29/1/29', 'dmy') === '2029-01-29' && js(paste('date', ['31/12/99', '29/1/29']).v) === js(['1999-12-31', '2029-01-29']), 'typed and pasted: the same') }
{ const l = ['31/12/2024', '12/31/2024', '31.12.2024', '5/5/2024', '2024-05-06', '5/6/2024', '31/2/2024', '40/40/2024'], r = paste('date', l); ok(js(r.v) === js(['2024-12-31', '2024-12-31', '2024-12-31', '2024-05-05', '2024-05-06', '5/6/2024', '31/2/2024', '40/40/2024']) && js(r.texts) === js([{ col: 'c', type: 'date', n: 3 }]), 'pasted among days: a day that is one only in one order is that day; one that can be two, and one that is none, stay text, and it is said', r) }
ok(js(paste('date', ['5/6/2024'], 'mdy').v) === js(['2024-05-06']) && js(paste('date', ['5/6/2024'], 'dmy').v) === js(['2024-06-05']), '…and where the column itself was read in one order, by that')
holds('.csv: 31 February among days', csv(['31/1/2024', '30/1/2024', '29/1/2024', '28/1/2024', '27/1/2024', '26/1/2024', '25/1/2024', '24/1/2024', '23/1/2024', '31/2/2024']), 'date', [...['31', '30', '29', '28', '27', '26', '25', '24', '23'].map((d) => `2024-01-${d}`), '31/2/2024'])
ok(js(paste('number', [1, 'n/a', '']).texts) === js([{ col: 'c', type: 'number', n: 1 }]) && js(paste('text', ['x']).texts) === '[]', 'a word pasted among numbers is said too, and nothing in a column of text')

{ const r = range([2, '02134', 3]); ok(r.type === 'text' && js(r.v) === js(['2', '02134', '3']) && r.more!.includes('mixed-types'), 'a range of two numbers and a code: a column of text, and it is said', r) }
console.log('\nother columns')
holds('.xlsx: a text that is a plain number among numbers is that number (test-dash-number-texts.ts)', await xlsx([...N.map((n) => ({ n })), { s: '12345' }]), 'number', [...N, 12345])
{ const r = await xlsx([{ s: '12345' }, { s: '02134' }, { s: '90210' }]); ok(r.type === 'text' && js(r.v) === js(['12345', '02134', '90210']), '.xlsx: a column of codes is one of text', r) }
holds('.xlsx: yes among numbers', await xlsx([...N.map((n) => ({ n })), { b: true }]), 'number', [...N, 'TRUE'])
const D = N.map((n) => 45000 + n), iso = N.map((n) => `2023-03-${15 + n}`)
holds('.xlsx: a word among days', await xlsx([...D.map((day) => ({ day })), { s: 'not known yet' }]), 'date', [...iso, 'not known yet'])
holds('.xlsx: a number among days', await xlsx([...D.map((day) => ({ day })), { n: 5 }]), 'date', [...iso, '5'])
holds('.xlsx: a word among yes and no', await xlsx([...N.map((n) => ({ b: n > 4 })), { s: 'maybe' }]), 'bool', [...N.map((n) => n > 4), 'maybe'])
holds('.csv: a word among days (it was cut to ten letters)', csv([...iso, 'not known yet']), 'date', [...iso, 'not known yet'])
holds('.csv: a word among days written with strokes', csv([...N.map((n) => `${12 + n}/3/2024`), 'soon']), 'date', [...N.map((n) => `2024-03-${12 + n}`), 'soon'])
ok(js(paste('bool', ['yes', 'maybe', 'no']).v) === js([true, 'maybe', false]) && js(paste('date', ['2024-01-02', 'later']).v) === js(['2024-01-02', 'later']), 'pasted among yes and no, and among days: a word stays (“maybe” was a no)', [paste('bool', ['yes', 'maybe', 'no']).v, paste('date', ['2024-01-02', 'later']).v])
{ const r = range([...N, { f: '=NA()' }, { v: 11 }]), f = Object.values(r.cells ?? {}) as any[]; ok(r.type === 'number' && js(r.v.slice(0, 9)) === js(N) && r.v[9] === null && f.length === 1 && f[0].f === '=NA()' && r.said.length === 1, 'a formula in a range that ends in an error comes along itself', r) }
ok([csv(['1', '', '3']), range([1, null, 3])].every((r) => r.v[1] === null && !r.said.length), 'and what was blank is blank')

console.log('\nwhat dash itself hands out')
{
  const { starterDoc } = await import('../dash/src/starter.ts') as any, d = starterDoc(), t = js(d.sheets), r = parseDoc(js(d))
  ok(r.ok && !r.repairs.length && js(r.doc.sheets) === t, 'the workbook that a new file begins with is opened as it is written, value for value')
}
console.log(`\n${failures ? `FAILED ${failures} of` : 'ok:'} ${checks} checks`)
process.exit(failures ? 1 : 0)
