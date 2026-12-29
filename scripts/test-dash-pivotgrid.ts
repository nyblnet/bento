#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A PIVOT GOES OUT TO EXCEL AS THE VALUES THAT THE PAGE SHOWS (dash/src/pivotgrid.ts).
//
//   node scripts/test-dash-pivotgrid.ts [first seed] [how many]
//
// The page is drawn (mountPivot, into a plain stand-in for the DOM) and the .xlsx is written; the file is then read by a small reader of
// this rig's own, its numbers shown by their formats with this rig's own code, and each cell compared with the text of the page.

import { registerHooks } from 'node:module'
registerHooks({ load: (u: string, c: unknown, n: (u: string, c: unknown) => unknown) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
const node = (tag: string): Any => ({ tag, kids: [], cls: '', textContent: '', colSpan: 1, rowSpan: 1, classList: { add() {} }, addEventListener() {}, append(...x: Any[]) { this.kids.push(...x) }, set className(v: string) { this.cls = v }, get className() { return this.cls } })
;(globalThis as Any).document = { createElement: node }
const { exportXlsx, importXlsx } = await import('../dash/src/xlsx.ts')
const { mountPivot, runPivot, SHOW_AS, readPivotSpec } = await import('../dash/src/pivot.ts')
const { cellSource, pivotCells, lostName } = await import('../dash/src/pivotcells.ts')
const { calculateAll } = await import('../dash/src/calc.ts')

let checks = 0, failures = 0
const eq = (a: unknown, b: unknown, m: string): void => { checks++; const x = JSON.stringify(a), y = JSON.stringify(b), ok = x === y; if (!ok) failures++; console.log(`  ${ok ? 'ok   ' : 'FAIL '} ${m}${ok ? '' : `: got ${x}, wanted ${y}`}`) }

// --- the file, read
const plain = (s: string): string => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&')
function unzip(b: Uint8Array): Map<string, string> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), out = new Map<string, string>(), dec = new TextDecoder()
  let end = b.length - 22
  while (v.getUint32(end, true) !== 0x06054b50) end--
  for (let i = 0, p = v.getUint32(end + 16, true); i < v.getUint16(end + 10, true); i++) {
    const size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true), name = dec.decode(b.subarray(p + 46, p + 46 + nl)), from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true)
    out.set(name, dec.decode(b.subarray(from, from + size)))
    p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true)
  }
  return out
}
interface Cell { t: string; v: string | number | boolean; code: string; bold: boolean }
function read(bytes: Uint8Array): { names: string[]; sheet: (name: string) => Map<string, Cell> } {
  const z = unzip(bytes), wb = z.get('xl/workbook.xml')!, names = [...wb.matchAll(/<sheet name="([^"]*)"/g)].map((m) => plain(m[1])), st = z.get('xl/styles.xml')!
  const strings = [...z.get('xl/sharedStrings.xml')!.matchAll(/<si><t[^>]*>([\s\S]*?)<\/t><\/si>/g)].map((m) => plain(m[1]))
  const codes = new Map([...st.matchAll(/<numFmt numFmtId="(\d+)" formatCode="([^"]*)"/g)].map((m) => [Number(m[1]), plain(m[2])])), own: Record<number, string> = { 0: '', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%' }
  const fonts = [...st.split('<fonts')[1].split('</fonts>')[0].matchAll(/<font>([\s\S]*?)<\/font>|<font\/>/g)].map((m) => /<b\/>/.test(m[1] ?? ''))
  const xfs = [...st.split('<cellXfs')[1].split('</cellXfs>')[0].matchAll(/<xf ([^>]*)>/g)].map((m) => ({ code: codes.get(Number(/numFmtId="(\d+)"/.exec(m[1])![1])) ?? own[Number(/numFmtId="(\d+)"/.exec(m[1])![1])] ?? '?', bold: fonts[Number(/fontId="(\d+)"/.exec(m[1])?.[1] ?? 0)] ?? false }))
  return { names, sheet: (name) => new Map([...z.get(`xl/worksheets/sheet${names.indexOf(name) + 1}.xml`)!.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].flatMap((m) => {
    const raw = /<v>([\s\S]*?)<\/v>/.exec(m[3] ?? '')?.[1], ty = /t="(\w+)"/.exec(m[2])?.[1] ?? 'n', x = xfs[Number(/s="(\d+)"/.exec(m[2])?.[1] ?? 0)]
    return raw === undefined ? [] : [[m[1], { t: ty, v: ty === 's' ? strings[Number(raw)] : ty === 'n' ? Number(raw) : ty === 'b' ? raw === '1' : plain(raw), ...x }] as [string, Cell]]
  })) }
}
/** a cell as Excel shows it, for the formats that come up here */
function shown(c: Cell | undefined): string {
  if (!c) return ''
  if (typeof c.v === 'boolean') return String(c.v)
  if (typeof c.v === 'string') return c.v
  const v = c.v, two = (n: number): string => String(n).padStart(2, '0')
  if (/[yhs]/.test(c.code.replace(/"[^"]*"/g, ''))) {
    const secs = Math.round((v >= 1 && v < 60 && c.code.includes('y') ? v + 1 : v) * 86400), d = new Date(Date.UTC(1899, 11, 30) + secs * 1000), h = Math.floor(secs / 3600)
    return c.code.replace(/\[h\]|yyyy|hh|mm|ss|h|dd/g, (x, i) => (x === '[h]' ? String(h) : x === 'yyyy' ? String(d.getUTCFullYear()) : x === 'hh' ? two(d.getUTCHours()) : x === 'h' ? String(d.getUTCHours()) : x === 'ss' ? two(d.getUTCSeconds()) : x === 'dd' ? two(d.getUTCDate()) : /h\]?:$/.test(c.code.slice(0, i as number)) ? two(d.getUTCMinutes()) : two(d.getUTCMonth() + 1)))
  }
  if (!c.code) return `=${v}`
  const m = /^("[^"]*"|\$)?(#,##0|0)(?:\.(0+))?(%)?("[^"]*")?$/.exec(c.code)
  if (!m) return `? ${c.code}`
  const x = Math.abs(v) * (m[4] ? 100 : 1), dp = m[3]?.length ?? 0, n = (Math.round((x + Number.EPSILON * x) * 10 ** dp) / 10 ** dp).toFixed(dp), q = (s?: string): string => (s ?? '').replace(/"/g, '')
  return `${v < 0 && Number(n) ? '-' : ''}${q(m[1])}${m[2] === '0' ? n : n.replace(/\B(?=(\d{3})+(?!\d))(?<!\.\d*)/g, ',')}${m[4] ?? ''}${q(m[5])}`
}
/** the same, or a plain number that says the same to the figures that the page has */
const alike = (c: Cell | undefined, page: string): boolean => { const s = shown(c); page = page.replace(/^-(?=0(\.0+)?%?$)/, ''); return s === page || (typeof c?.v === 'boolean' && s === page.toLowerCase()) || (s[0] === '=' && !!page && Math.abs(Number(page) - (c!.v as number)) <= Math.abs(c!.v as number) * 1e-8 + 1e-12) }

// --- the page, read
function page(host: Any): string[][] {
  const find = (n: Any, tag: string): Any[] => [...(n.tag === tag ? [n] : []), ...n.kids.flatMap((k: Any) => (typeof k === 'object' ? find(k, tag) : []))], head = find(host, 'thead')[0], out: string[][] = []
  if (!head) return out
  const side = head.kids[0].kids[0].colSpan
  head.kids.forEach((tr: Any, i: number) => { const line: string[] = i === 0 ? [] : Array(side).fill(''); tr.kids.forEach((th: Any, k: number) => { if (i === 0 && k === 0) { line.push(...Array(side).fill('')); return } line.push(th.textContent, ...Array(th.colSpan - 1).fill('')) }); out.push(line) })
  const last = out[out.length - 1]
  last[0] = `~${head.kids[0].kids[0].textContent}`
  for (const tr of find(host, 'tbody')[0].kids) out.push(tr.kids.flatMap((x: Any) => [x.textContent, ...Array(x.colSpan - 1).fill('')]))
  return out
}
const col = (c: number): string => (c >= 26 ? col(Math.floor(c / 26) - 1) : '') + String.fromCharCode(65 + c % 26)
const draw = (doc: Any, id: string): string[][] => {
  const ps = doc.sheets.find((s: Any) => s.id === id), spec = readPivotSpec(ps)!, c = pivotCells(spec), of = doc.sheets.find((s: Any) => s.id === spec.from), read_ = c ? cellSource(of, c, calculateAll(doc).get(of.id)?.values as Any, []) : null, src = read_?.sheet ?? of, host = node('div')
  mountPivot(host, runPivot(src, spec, { asCells: !!c, ...(c ? { nameOf: lostName(spec) } : {}) }), { sheet: src, ...(read_ ? { asCells: true, formats: read_.formats } : {}) })
  return page(host)
}
async function compare(doc: Any, id = 'p'): Promise<string[]> {
  const want = draw(doc, id), r = await exportXlsx(doc, { store: true } as Any), f = read(r.bytes), ps = doc.sheets.find((s: Any) => s.id === id), got = f.sheet(ps.name), bad: string[] = []
  const wide = Math.max(...want.map((l) => l.length))
  for (const [k] of got) { const m = /^([A-Z]+)(\d+)$/.exec(k)!, c = [...m[1]].reduce((n, x) => n * 26 + x.charCodeAt(0) - 64, 0) - 1; if (Number(m[2]) > want.length || c >= wide) bad.push(`${k} is beyond the page`) }
  want.forEach((line, y) => line.forEach((text, x) => {
    if (text[0] === '~') { const cap = Array.from({ length: wide }, (_, i) => got.get(`${col(i)}${y + 1}`)?.v).slice(0, text.split(' · ').length).join(' · '); if (cap !== text.slice(1)) bad.push(`headings ${cap}, not ${text.slice(1)}`); return }
    // (the captions of the other fields of the rows, each above its own column)
    if (want[y][0]?.[0] === '~' && x < want[y][0].split(' · ').length) return
    const c = got.get(`${col(x)}${y + 1}`)
    if (!alike(c, text)) bad.push(`${col(x)}${y + 1} shows ${shown(c)} (${JSON.stringify(c)}), the page ${JSON.stringify(text)}`)
  }))
  return bad
}

const table = (cols: Any[], rows: Any[][]): Any => ({ id: 'd', name: 'Data', kind: 'table', rids: [[1, rows.length]], nextRid: rows.length + 1, steps: [], columns: cols, data: Object.fromEntries(cols.map((c, i) => [c.id, { enc: 'raw', v: rows.map((r) => r[i]) }])) })
const book = (sheets: Any[]): Any => ({ format: 'bento/dash', version: 1, docId: 'x', title: 'T', sheets })
const piv = (pivot: Any, name = 'Piv'): Any => ({ id: 'p', name, kind: 'pivot', pivot })
const COLS = [{ id: 'r', name: 'Region', type: 'text' }, { id: 'w', name: 'When', type: 'date' }, { id: 'a', name: 'Amount', type: 'money', unit: 'EUR' }, { id: 'n', name: 'Qty', type: 'number' }, { id: 's', name: 'Share', type: 'percent' }, { id: 'h', name: 'Time', type: 'number', kind: 'duration' }, { id: 'b', name: 'Paid', type: 'bool' }]
const ROWS = [['North', '2026-01-05', 1234.5, 3, 0.25, 5400, true], ['South', '2026-01-05', 10, 5, 0.5, 90000, false], ['North', '2026-02-07', -20.25, 1, 0.125, 60, true], [null, null, 7, 2, null, 30, null], ['=1+1', '2026-02-07 14:30', 1e6, 4, 1, 0, true]]

console.log('\na pivot of a dataset')
{
  const d = book([table(COLS, ROWS), piv({ from: 'd', rows: ['r'], cols: ['w'], values: [{ col: 'a', fn: 'sum' }] }), { id: 'z', name: 'Last', kind: 'canvas', cells: { A1: { v: 1 } } }]), r = await exportXlsx(d, { store: true } as Any), f = read(r.bytes), s = f.sheet('Piv'), all = [...s]
  eq(f.names, ['Data', 'Piv', 'Last'], 'at its place among the tabs, under its name')
  eq(await compare(d), [], 'every cell shows what the page shows')
  eq([all.find(([, c]) => c.v === '=1+1')?.[1].t, all.filter(([k, c]) => /^[A-Z]+1$/.test(k) && c.t === 'n').map(([, c]) => [c.v, c.code])], ['s', [[46027, 'yyyy-mm-dd'], [46060, 'yyyy-mm-dd'], [46060 + 14.5 / 24, 'yyyy-mm-dd hh:mm']]], 'a text that begins with = is a text, and days and times are days and times')
  eq([r.findings.filter((x) => /Piv/.test(x.message)).map((x) => x.message), all.filter(([, c]) => c.bold).length > 6], [['Pivots go out as the values they show now, on a plain sheet, without the pivot itself: Piv.'], true], 'the list says so, and headings and totals are bold')
  const back = await importXlsx(r.bytes, { source: 'x.xlsx', layout: 'grid' } as Any); eq([back.sheets.map((x: Any) => x.kind).includes('pivot' as never), back.findings.some((x: Any) => /pivot/i.test(x.message))], [false, false], 'read again it is a plain sheet, and nobody says pivot')
  for (const fn of ['sum', 'avg', 'min', 'max', 'median', 'count', 'countDistinct']) eq(await compare(book([table(COLS, ROWS), piv({ from: 'd', rows: ['r'], cols: ['b'], values: ['a', 'n', 's', 'h'].map((c) => ({ col: c, fn })) })])), [], `money, numbers, shares and hours: ${fn}`)
}
eq(draw(book([table(COLS, ROWS), piv({ from: 'd', rows: ['r'], cols: [], values: [{ col: 'b', fn: 'sum' }] })]), 'p').at(-1), ['Grand total', '3'], 'the sum of a Yes/No column is a number on the page')
console.log('\nwhat Excel cannot hold or would show otherwise, and linked columns')
{
  const one = (c: Any, l: unknown[], more: Any = {}): Any => book([table([{ id: 'k', name: 'K', ...c }, { id: 'v', name: 'V', type: 'number' }], l.map((x, i) => [x, i + 1])), piv({ from: 'd', rows: ['k'], cols: [], values: [{ col: 'v', fn: 'sum' }], ...more })])
  const col_ = async (d: Any, c: string): Promise<unknown[]> => [...read((await exportXlsx(d, { store: true } as Any)).bytes).sheet('Piv')].filter(([k]) => k[0] === c && k !== `${c}1`).map(([, x]) => (x.t === 'n' ? [x.v, x.code] : x.v))
  const old = one({ type: 'date' }, ['0001-01-01', '1850-02-10', '1900-01-01', '2026-02-30', '2026-03-01'])
  eq([(await col_(old, 'A')).slice(0, -1), await compare(old)], [['0001-01-01', '1850-02-10', [1, 'yyyy-mm-dd'], '2026-02-30', [46082, 'yyyy-mm-dd']], []], 'days that Excel has no number for stay the text that they are')
  const { isoToSerial, serialToIso } = await import('../dash/src/xlsx.ts')
  eq([0, 1, 59, 60, 61, 46082].map((n) => isoToSerial(serialToIso(n, false)!)), [0, 1, 59, 60, 61, 46082], 'the days of Excel there and back, its 0 and its 29 February of 1900 too')
  eq([isoToSerial('1899-12-30'), isoToSerial('1850-02-10', true), isoToSerial('0001-01-01', true)! < -600_000, isoToSerial('2026-02-30', true)], [null, -18221, true, null], 'a day before that is a number as a limit only')
  const less = book([table([{ id: 'k', name: 'K', type: 'text' }, { id: 'v', name: 'V', type: 'number', format: 'h:mm' }, { id: 'w', name: 'W', type: 'number', format: 'dddd' }], [['a', -0.0625, 1234.5], ['b', 0.25, 2]]), piv({ from: 'd', rows: ['k'], cols: [], values: [{ col: 'v', fn: 'min' }, { col: 'w', fn: 'min' }] })])
  eq([(await col_(less, 'B')).slice(0, 2), (await col_(less, 'C')).slice(0, 2), await compare(less)], [['-1:30', [0.25, 'h:mm']], [[1234.5, ''], [2, '']], []], 'hours before 0, and a format of days that the page does not follow')
  eq([(await col_(one({ type: 'number' }, [4006381333931, 12]), 'A')).slice(0, 2), await compare(one({ type: 'number' }, [4006381333931, 12]))], [[[4006381333931, '0'], [12, '']], []], 'a long number with all of its figures')
  eq(draw(one({ type: 'percent' }, [0.575, 0.145], { rows: ['v'], values: [{ col: 'k', fn: 'sum' }] }), 'p').slice(1, 3).map((l) => l[1]), ['58%', '15%'], 'half a per cent is rounded up on the page, as in Excel')
  const T = (id: string, name: string, cols: Any[], rows: Any[][]): Any => ({ ...table(cols, rows), id, name }), linked = (cells: Any): Any => book([T('pp', 'People', [{ id: 's', name: 'Sales', type: 'number' }], [[5], [7]]), T('d', 'Data', [{ id: 'k', name: 'K', type: 'text' }, { id: 'l', name: 'Who', type: 'text', kind: 'link', to: 'pp' }, { id: 'ro', name: 'Roll', type: 'number', kind: 'rollup', via: 'l', field: 's', agg: 'sum' }], [['a', [1]], ['b', [2]], ['a', [1, 2]]]), { id: 'g', name: 'Grid', kind: 'canvas', cells }, piv({ from: 'g', rows: ['a'], cols: [], values: [{ col: 'b', fn: 'sum' }], cells: { ref: 'A1:B3', cols: { a: 'A:A', b: 'B:B' } } })])
  const l = linked({ A1: { v: 'K' }, B1: { v: 'V' }, A2: { v: 'a' }, B2: { f: '=SUM(Data[Roll])' }, A3: { v: 'b' }, B3: { f: '=Data!C2' } }), f = read((await exportXlsx(l, { store: true } as Any)).bytes)
  eq([await compare(l), f.sheet('Piv').get('B4')?.v, f.sheet('Grid').get('B2')?.v], [[], 31, 24], 'cells that read a column of a linked table: the pivot of them has the numbers of the page, and so has the cell')
  const { formatAsTable } = await import('../dash/src/tableize.ts') as Any, made = formatAsTable(l, 'g', { top: 0, left: 0, bottom: 2, right: 1 }, { sheetId: 'n', name: 'New', freeze: true }), t = made.patches?.find((x: Any) => x.op === 'setSheet' && x.sheet)?.sheet
  eq(t?.data[t.columns[1].id].v, [24, 7], 'and a table made of such cells')
}
console.log('\nnothing to show, too much to show, and names')
{
  const gone = await exportXlsx(book([table(COLS, ROWS), piv({ from: 'zz', rows: ['r'], cols: [], values: [{ col: 'a', fn: 'sum' }] }, 'Lost'), { ...piv({ from: 'd', rows: ['r'], cols: [], values: [] }, 'Bare'), id: 'q' }]), { store: true } as Any)
  eq([read(gone.bytes).names, gone.findings.filter((x) => /Lost|Bare/.test(x.message)).length], [['Data'], 1], 'one whose source is gone, and one without a value: not in the file, and that is said')
  const long = 'A pivot with a very long name indeed: 1/2', named = await exportXlsx(book([table(COLS, ROWS), piv({ from: 'd', rows: ['r'], cols: [], values: [{ col: 'a', fn: 'sum' }] }, long), { id: 'z', name: 'data', kind: 'canvas', cells: {} }]), { store: true } as Any), names = read(named.bytes).names
  eq([names.every((n) => n.length <= 31 && !/[[\]:*?/\\]/.test(n)), new Set(names.map((n) => n.toLowerCase())).size, named.findings.some((x) => x.message.includes(long) && x.message.includes(names[1]))], [true, 3, true], 'a name that Excel does not take, and one that is there twice')
  const wide = 17_000, big = table([{ id: 'k', name: 'K', type: 'number' }, { id: 'v', name: 'V', type: 'number' }], Array.from({ length: wide }, (_, i) => [i, 1])), r = await exportXlsx(book([big, piv({ from: 'd', rows: [], cols: ['k'], values: [{ col: 'v', fn: 'sum' }] })]), { store: true } as Any)
  eq([r.findings.find((x) => /larger than a sheet/.test(x.message))?.message, [...read(r.bytes).sheet('Piv')].every(([k]) => /^([A-Z]{1,2}|[A-W][A-Z]{2}|X[A-E][A-Z]|XF[A-D])\d+$/.test(k))], [`The pivot “Piv” is larger than a sheet in Excel. Left out of the export at its end: 0 rows and ${wide + 2 - 16_384} columns.`, true], 'more columns than Excel has: what is left out is said')
  const tall = 5000, t2 = await exportXlsx(book([table([{ id: 'k', name: 'K', type: 'text' }, { id: 'v', name: 'V', type: 'number' }], Array.from({ length: tall }, (_, i) => [`k${i}`, i])), piv({ from: 'd', rows: ['k'], cols: [], values: [{ col: 'v', fn: 'sum' }] })]), { store: true } as Any)
  eq(read(t2.bytes).sheet('Piv').get(`B${tall + 2}`)?.v, tall * (tall - 1) / 2, 'all rows of a long one, though the page shows 2,000')
  const f = await exportXlsx(book([table(COLS, ROWS), piv({ from: 'd', rows: ['r'], cols: [], values: [{ col: 'n', fn: 'sum' }] }), { id: 'z', name: 'Z', kind: 'canvas', cells: { A1: { f: '=Data!D1*2' }, A2: { f: '=SUM(A1,4)' } } }]), { store: true } as Any), z = read(f.bytes).sheet('Z')
  eq([z.get('A1')?.v, z.get('A2')?.v], [6, 10], 'formulas beside it as before')
}

console.log('\nat random')
const rnd = (seed: number) => (): number => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296 }
const first = Number(process.argv[2] ?? 1), many = Number(process.argv[3] ?? 400)
let wrong = 0, cells = 0, empty = 0
for (let seed = first; seed < first + many; seed++) {
  const R = rnd(seed), n = (k: number): number => Math.floor(R() * k), pick = <T,>(l: readonly T[]): T => l[n(l.length)], onCells = R() < 0.5
  const day = (): string => `2026-0${1 + n(3)}-0${1 + n(4)}`
  const kinds: Array<[Any, () => unknown]> = [
    [{ type: 'text' }, () => pick(['a', 'b', '=1+1', '007', 'TRUE', '1.5', ' x ', 'é<&"', null])], [{ type: 'number' }, () => pick([1, 2, 2026, 0.1, -3, 12345678, 1 / 3, null])],
    [{ type: 'date' }, () => pick([day(), day(), `${day()} 10:30`, 'soon', null])], [{ type: 'money', format: pick(['#,##0.00', '$#,##0.00', '#,##0.00 €', undefined]) }, () => pick([n(1e6) / 100, -n(1e5) / 100, null])],
    [{ type: 'percent', format: pick(['0%', '0.0%', '0.00%', undefined]) }, () => pick([n(100) / 100, n(1000) / 1000, null])], [{ type: 'number', format: pick(['0', '0.0', '#,##0', '0.000']) }, () => n(1e7) / 1000], [{ type: 'bool' }, () => R() < 0.5]]
  const inCells: Array<[Any, () => Any]> = [
    [{}, () => pick([{ v: 'a' }, { v: 'b' }, { v: '=1+1' }, { v: '007' }, { v: '5' }, null])], [{}, () => pick([{ v: 1 }, { v: 2.5 }, { v: 2026 }, { f: '=1/3' }, null])], [{}, () => ({ v: day(), format: 'yyyy-mm-dd' })],
    [{}, () => ({ v: `0${1 + n(9)}:${pick(['00', '30', '15'])}`, format: 'h:mm' })], [{}, () => ({ v: n(1e6) / 100, format: '#,##0.00 €' })], [{}, () => ({ v: n(1000) / 1000, format: '0.0%' })], [{}, () => ({ v: `${day()} 0${n(9)}:30`, format: 'yyyy-mm-dd hh:mm' })], [{}, () => pick([{ v: true }, { v: false }])]]
  const use = Array.from({ length: 5 }, () => pick(onCells ? inCells : kinds)), rows = Array.from({ length: 1 + n(30) }, () => use.map(([, f]) => f()))
  const ids = ['c1', 'c2', 'c3', 'c4', 'c5'], names = ['One', 'Two', 'Three', '=Four', '5'], fns = ['sum', 'avg', 'count', 'min', 'max', 'median', 'countDistinct']
  const free = [...ids], take = (): string => free.splice(n(free.length), 1)[0], rf = Array.from({ length: n(3) }, take), cf = Array.from({ length: n(3) }, take)
  const values = Array.from({ length: 1 + n(2) }, () => { const mode = R() < 0.35 ? pick(SHOW_AS) : null, base = pick([...rf, ...cf, null]); return { col: pick(ids), fn: pick(fns), ...(R() < 0.15 ? { as: 'Named %' } : {}), ...(mode && (base || !/Prev|running|rank/.test(mode)) ? { showAs: { mode, ...(base ? { base } : {}) } } : {}) } })
  const group = (c: string): Any => (R() < 0.3 ? { [c]: { group: pick([['months'], ['years', 'quarters'], ['quarters', 'months'], ['years', 'months', 'days']]) } } : R() < 0.2 ? { [c]: { top: { n: 2 } } } : {})
  const spec: Any = { from: onCells ? 'g' : 'd', rows: rf, cols: cf, values, fieldOpts: Object.assign({}, ...[...rf, ...cf].map(group)) }
  let doc: Any
  if (onCells) {
    const cells: Any = {}
    names.forEach((x, i) => { cells[`${col(i)}1`] = { v: x } }); rows.forEach((l, r) => l.forEach((x: Any, i) => { if (x) cells[`${col(i)}${r + 2}`] = x }))
    spec.cells = { ref: `A1:E${rows.length + 1}`, cols: Object.fromEntries(ids.map((x, i) => [x, `${col(i)}:${col(i)}`])) }
    doc = book([{ id: 'g', name: 'Grid', kind: 'canvas', cells }, piv(spec)])
  } else doc = book([table(ids.map((id, i) => ({ id, name: names[i], ...use[i][0] })), rows), piv(spec)])
  let bad: string[]
  try { bad = await compare(doc); cells += draw(doc, 'p').flat().length } catch (e) { bad = [String((e as Error).stack).slice(0, 300)] }
  if (!cells) empty++
  if (bad.length && ++wrong <= 6) console.log(`  seed ${seed}: ${bad.slice(0, 3).join('; ')}\n     ${JSON.stringify(spec)}`)
}
eq([wrong, cells > many * 10], [0, true], `${many} pivots of datasets and of cells: ${cells} cells show the same in the file as on the page`)
console.log(failures ? `\n${failures} of ${checks} checks FAILED` : `\n${checks} checks, all as they should be`)
process.exit(failures ? 1 : 0)
