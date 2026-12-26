#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// CHARTS DRAWN FROM A SPREADSHEET'S CELLS: which cells a selection means, by Excel's
// rules; what is drawn when they change, are not numbers or are gone; two people; and
// Excel files, in and out.
//
//   node scripts/test-dash-sheetchart.ts
//
// No DOM and no network. The gestures are test-dash-sheetchart-browser.mjs.

const real = globalThis.Response // (the room replaces it; zip needs it)
const { Win, copy, settle, sharedBook } = await import('./lib/dash-live-room.ts') as any
const C = await import('../dash/src/sheetchart.ts').catch(() => null) as any
const { workbookReader } = await import('../dash/src/sheetchartread.ts').catch(() => ({ workbookReader: null })) as any
const { optionFor } = await import('../dash/src/chart.ts')
const { importXlsx, exportXlsx } = await import('../dash/src/xlsx.ts')
const { readZip, writeZip } = await import('../dash/src/zip.ts') as any
const { parseDoc } = await import('../dash/src/model.ts') as any

let checks = 0, failures = 0
const ok = (c: unknown, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const eq = (a: unknown, b: unknown, m: string) => { const s = JSON.stringify(a), t = JSON.stringify(b); ok(s === t, `${m}${s === t ? '' : ` — got ${s?.slice(0, 300)}, wanted ${t?.slice(0, 300)}`}`) }
if (!C) { ok(false, 'a spreadsheet can be charted'); console.log(`\n0/1 checks passed`); process.exit(1) }

/** a sheet from rows of values; `null` is empty; a string starting `=` is a formula */
const sheetOf = (rows: unknown[][], id = 'g', fmt: Record<string, string> = {}): any => {
  const cells: any = {}
  rows.forEach((r, i) => r.forEach((v, j) => { if (v !== null) { const k = String.fromCharCode(65 + j) + (i + 1); cells[k] = { ...(typeof v === 'string' && v[0] === '=' ? { f: v } : { v }), ...(fmt[k] ? { format: fmt[k] } : {}) } } }))
  return { id, name: id === 'g' ? 'Sheet1' : id, kind: 'canvas', cells }
}
const docOf = (...sheets: any[]): any => ({ format: 'bento/dash', version: 1, docId: 'c', title: 'T', sheets })
const boxes = (s: string) => C.boxesOf(s)
const make = (doc: any, range: string, id = 'g'): any => { const r = workbookReader(doc, null)(id); return C.newChart(boxes(range), r.used, r.rd) }
const draw = (doc: any, ch: any, on = 'g'): any => {
  const v = C.viewOf({ id: 'q', at: {}, ...ch }, ch.data, workbookReader(doc, null)(ch.data.on ?? on))
  const o: any = v.dead ? null : optionFor(v.sheet, v.bind)
  return { v, notes: v.notes, dead: v.dead, cats: o?.xAxis?.data, series: o?.series.map((s: any) => [s.name, s.data]), o }
}
const said = (doc: any, range: string) => { const d = make(doc, range); return d.problem ?? [d.data.cats ?? null, d.data.series.map((s: any) => [s.name ?? null, s.values])] }

console.log('what a selection means')
{
  const table = [['Month', 'Sales', 'Costs'], ['Jan', 1, 2], ['Feb', 3, 4], ['Mar', 5, 6]]
  const d = docOf(sheetOf(table))
  eq(said(d, 'A1:C4'), ['A2:A4', [['B1', 'B2:B4'], ['C1', 'C2:C4']]], 'names in the first row, labels in the first column')
  eq(said(d, 'B2:C4'), [null, [[null, 'B2:B4'], [null, 'C2:C4']]], 'numbers only: no names and no labels')
  eq(said(d, 'B1:B4'), [null, [['B1', 'B2:B4']]], 'one column under its name')
  eq(said(d, 'A1:A4,C1:C4'), ['A2:A4', [['C1', 'C2:C4']]], 'two blocks beside each other (Ctrl+click)')
  eq(said(d, 'A1:C2,A4:C4'), ['A2,A4', [['B1', 'B2,B4'], ['C1', 'C2,C4']]], 'two blocks under each other')
  eq(said(d, 'A1:B2,C3:C4'), 'shape', 'blocks that do not line up are refused')
  eq(said(d, 'A1:A4'), 'empty', 'words only are refused')
  eq(said(d, 'A1:C1048576'), ['A2:A4', [['B1', 'B2:B4'], ['C1', 'C2:C4']]], 'whole columns are as long as the sheet')
  const wide = docOf(sheetOf([[null, 2021, 2022, 2023, 2024], ['North', 1, 2, 3, 4], ['South', 5, 6, 7, 8]]))
  eq(said(wide, 'A1:E3'), ['B1:E1', [['A2', 'B2:E2'], ['A3', 'B3:E3']]], 'an empty corner makes years labels, and the longer way is the points')
  const years = docOf(sheetOf([['Year', 'Sales'], [2021, 1], [2022, 2]]))
  eq(said(years, 'A1:B3'), [null, [['A1', 'A2:A3'], ['B1', 'B2:B3']]], 'a named column of years is a series, as in Excel')
  const dates = docOf(sheetOf([['Day', 'N'], [45000, 1], [45001, 2]], 'g', { A2: 'yyyy-mm-dd', A3: 'yyyy-mm-dd' }))
  eq(said(dates, 'A1:B3'), ['A2:A3', [['B1', 'B2:B3']]], 'dates are labels')
  // back to a block, and round
  const l = make(d, 'A1:C4')
  eq([C.rangeText(C.layoutOf(l.data)), C.layoutOf(l.data).head, C.layoutOf(l.data).labels, C.layoutOf(l.data).byRow], ['A1:C4', true, 1, false], 'the editor gets the block back')
  const sw = C.dataOf({ ...C.layoutOf(l.data), byRow: true }, l.data)
  eq([sw.cats, sw.series.map((s: any) => [s.name, s.values])], ['B1:C1', [['A2', 'B2:C2'], ['A3', 'B3:C3'], ['A4', 'B4:C4']]], 'rows and columns switched')
  const back = C.dataOf({ ...C.layoutOf(sw), byRow: false }, sw)
  eq([back.cats, back.series.map((s: any) => s.values)], [l.data.cats, l.data.series.map((s: any) => s.values)], '…and back')
}
console.log('what is drawn')
{
  const s = sheetOf([['Month', 'Sales', 'Costs'], ['Jan', 1, 2], ['Feb', '=B2*10', null], ['Mar', 5, 'n/a'], ['Apr', '=1/0', 8]], 'g', { B2: '$#,##0', C2: '0%' }), d = docOf(s)
  const ch = { look: { kind: 'line' }, ...make(d, 'A1:C5') }; ch.look = { kind: 'line' }
  let r = draw(d, ch)
  eq([r.cats, r.series], [['Jan', 'Feb', 'Mar', 'Apr'], [['Sales', [1, 10, 5, null]], ['Costs', [2, null, null, 8]]]], 'formulas are drawn by their result; empty, words and errors are gaps')
  ok(r.o.series.every((x: any) => x.type === 'line') && r.notes.some((n: string) => /2 cells are not numbers/.test(n)), 'a line over months is a line, and what was left out is said')
  s.cells.B2.v = 7; s.cells.A2.v = 'January'
  r = draw(d, ch)
  eq([r.cats[0], r.series[0][1]], ['January', [7, 70, 5, null]], 'an edit moves the chart, through a formula too')
  s.rowOutline = { hidden: [[2, 3]], levels: [[2, 3, 1]] }
  eq(draw(d, ch).cats, ['January', 'Apr'], 'rows a closed group hides are not drawn (Excel)'); delete s.rowOutline
  Object.assign(s, { filter: { ref: 'A1:H40', n: 1 }, 'filterBy:a': { n: 1, c: 0, where: { op: 'isBlank' }, hidden: [[2, 3]] } }); eq(draw(d, ch).cats, ['January', 'Apr'], '…nor rows that a filter hides'); delete s.filter; delete s['filterBy:a']
  const money = draw(d, { look: { kind: 'bar' }, data: { ...ch.data, series: [ch.data.series[0]] } })
  ok(/\$/.test(money.o.yAxis.axisLabel?.formatter ?? ''), 'the axis has the cells’ format')
  const xy = draw(docOf(sheetOf([['X', 'Y'], [1, 10], [5, 20], [null, 30]])), { look: { kind: 'scatter' }, data: { cats: 'A2:A4', series: [{ id: 's1', values: 'B2:B4' }] } })
  eq([xy.o.series[0].data, xy.o.xAxis.type], [[[1, 10], [5, 20]], 'value'], 'a scatter places its points by x')
  const many = docOf(sheetOf(Array.from({ length: 5000 }, (_, i) => [i === 3333 ? 1e6 : i === 1234 ? -50 : i % 7])))
  const t = draw(many, { look: { kind: 'line' }, data: { series: [{ id: 's1', values: 'A1:A5000' }] } })
  ok(t.series[0][1].length < 700 && t.series[0][1].includes(1e6) && t.series[0][1].includes(-50) && t.notes.length === 1, `5,000 points are thinned to ${t.series[0][1].length}, the highest and lowest are kept, and it says so`)
  ok(draw(many, { look: { kind: 'pie' }, data: { series: [{ id: 's1', values: 'A1:A5000' }] } }).dead, 'a pie of 5,000 is refused, not thinned')
  const over = docOf(sheetOf([[1], [2]]), sheetOf([[9], [8]], 'other'))
  eq(draw(over, { look: { kind: 'bar' }, data: { on: 'other', series: [{ id: 's1', values: 'A1:A2' }] } }).series[0][1], [9, 8], 'a chart may draw from another sheet')
  over.sheets[1].name = 'Renamed'
  eq(draw(over, { look: { kind: 'bar' }, data: { on: 'other', series: [{ id: 's1', values: 'A1:A2' }] } }).series[0][1], [9, 8], '…also when it is renamed')
  over.sheets.pop()
  const gone = draw(over, { look: { kind: 'bar' }, data: { on: 'other', series: [{ id: 's1', values: 'A1:A2' }] } })
  ok(gone.dead && /deleted/.test(gone.notes[0]), '…and says so when it is deleted')
}
console.log('rows and columns put in and taken out')
{
  const s = sheetOf([['M', 'S', 'C'], ['a', 1, 2], ['b', 3, 4], ['c', 5, 6]]), other = sheetOf([[0]], 'other'), d = docOf(s, other)
  const data = make(d, 'A1:C4').data
  Object.assign(s, C.putChart('g', 'one', { look: { kind: 'bar' }, data, at: { r: 5, c: 1, dx: 3, dy: 4, w: 300, h: 200 } }).props)
  Object.assign(other, C.putChart('other', 'two', { look: { kind: 'bar' }, data: { ...data, on: 'g' }, at: { r: 5, c: 1, dx: 0, dy: 0, w: 300, h: 200 } }).props)
  const shift = (axis: string, at: number, n: number) => { const e = copy(d); for (const p of C.shiftCharts(e, 'g', axis, at, n)) Object.assign(e.sheets.find((x: any) => x.id === p.sheet), p.props); return [C.chartsOn(e.sheets[0])[0], C.chartsOn(e.sheets[1])[0]] }
  let [a, b] = shift('row', 2, 2)
  eq([a.data.cats, a.data.series[0].values, a.data.series[0].name, a.at.r, a.at.dx], ['A2:A6', 'B2:B6', 'B1', 7, 3], 'rows put into the block: it grows, and the chart moves down')
  eq([b.data.series[0].values, b.at.r], ['B2:B6', 5], 'a chart on another sheet follows too, and stays where it is')
  ;[a] = shift('row', 0, -1)
  eq([a.data.series[0].values, a.data.series[0].name], ['B1:B3', '#REF!'], 'the row with the names taken out')
  ;[a] = shift('col', 1, -1)
  eq(a.data.series.map((x: any) => x.values), ['#REF!', 'B2:B4'], 'a column taken out')
  const e = copy(d); e.sheets[0].cells = sheetOf([['M', 'C'], ['a', 2], ['b', 4], ['c', 6]]).cells
  const r = draw(e, { look: { kind: 'bar' }, data: a.data })
  ok(r.series.length === 1 && r.series[0][1][0] === 2 && /deleted/.test(r.notes[0]), '…is said, and the other one is still drawn')
  ;[a] = shift('row', 0, -4)
  ok(draw(d, { look: { kind: 'bar' }, data: a.data }).dead, 'all of it taken out: nothing is drawn')
}
console.log('a dataset under a chart')
{
  const T = { id: 't', name: 'Data', kind: 'table', rids: [[1, 4]], nextRid: 5, steps: [], columns: [{ id: 'a', name: 'A', type: 'text' }, { id: 'b', name: 'B', type: 'number' }, { id: 'c', name: 'C', type: 'number' }], data: { a: { enc: 'raw', v: ['x', 'y', 'z', 'Total'] }, b: { enc: 'raw', v: [1, 2, 3, 6] }, c: { enc: 'raw', v: [10, 20, 30, 60] } } } as any
  const R = sheetOf([['r']], 'r'), part = { on: 't', cats: 'A1:A3', series: [{ id: 's1', values: 'B1:B3', text: 'B' }] }
  Object.assign(R, C.putChart('r', 'p', { look: { kind: 'bar' }, data: part, at: { r: 0, c: 1, dx: 0, dy: 0, w: 300, h: 200 } }).props)
  const d = docOf(T, R), { applyPatch } = await import('../dash/src/store.ts') as any, { convertToRange } = await import('../dash/src/tableize.ts') as any
  const see = (doc: any) => { const r = draw(doc, C.chartsOn(doc.sheets.find((s: any) => s.id === 'r'))[0], 'r'); return [r.cats, r.series?.[0]?.[1]] }
  const cut = (at: number, n: number, axis = 'row') => { const e = copy(d); for (const p of C.shiftCharts(e, 't', axis, at, n)) applyPatch(e, p); return C.chartsOn(e.sheets[1])[0].data }
  eq([cut(0, -1).series[0].values, cut(1, 1).series[0].values, cut(0, -1, 'col').series[0].values], ['B1:B2', 'B1:B4', 'A1:A3'], 'rows and columns of a dataset, put in and taken out')
  const e = copy(d), r = convertToRange(e, 't'); for (const p of r.patches) applyPatch(e, p)
  eq(see(e), [['x', 'y', 'z'], [1, 2, 3]], 'Convert to range: the chart goes on from the same numbers')
  const P = { ...copy(T), placed: { on: 'r', r: 3, c: 2 } }, d2 = docOf(P, copy(R)); d2.sheets[1]['chart:p'] = { kind: 'line', x: 'a', series: ['b'], aggregate: 'sum', title: 'Mine' }; d2.sheets[1]['chartData:p'] = { table: 't' }
  const q = convertToRange(d2, 't'); for (const p of q.patches) applyPatch(d2, p)
  eq([see(d2), q.findings.some((f: any) => /added up/.test(f.message)), C.chartsOn(d2.sheets.find((s: any) => s.id === 'r'))[0].look.title], [[['x', 'y', 'z', 'Total'], [1, 2, 3, 6]], false, 'Mine'], '…also of a table placed on the sheet, and nothing is said of adding up when every label is different')
  const twice = docOf({ ...copy(P), data: { ...copy(P.data), a: { enc: 'raw', v: ['x', 'x', 'z', 'Total'] } } }, { ...copy(R), 'chart:p': { kind: 'bar', x: 'a', series: ['b'], aggregate: 'sum' }, 'chartData:p': { table: 't' } })
  ok(convertToRange(twice, 't').findings.some((f: any) => /added up/.test(f.message)), '…and is said when labels were added up')
  const whole = C.asColumns(T, { cats: 'A1:A4', series: [{ id: 's1', values: 'B1:B1048576' }] }, { kind: 'bar', colors: { s1: '#111111' } })
  eq([whole.data, whole.look.x, whole.look.series, whole.look.colors], [{ table: 't' }, 'a', ['b'], { b: '#111111' }], 'whole columns are the columns'); eq(C.asColumns(T, part, { kind: 'bar' }), null, 'part of them stays cells')
}
console.log('labels in two columns, dates, many series')
{
  const d = docOf(sheetOf([['Region', 'City', 'Sales'], ['North', 'Oslo', 1], [null, 'Bergen', 2], ['South', 'Rome', 3], [null, 'Bari', 4]]))
  const m = make(d, 'A1:C5')
  eq([m.data.cats, m.data.series.map((s: any) => s.values)], ['A2:B5', ['C2:C5']], 'two columns of words are both labels')
  eq([draw(d, m).cats, draw(d, m).series[0][1]], [['North Oslo', 'North Bergen', 'South Rome', 'South Bari'], [1, 2, 3, 4]], '…read together, each with its number')
  eq([C.layoutOf(m.data)?.labels, C.rangeText(C.layoutOf(m.data))], [2, 'A1:C5'], '…and the editor gets the block back')
  const when = docOf(sheetOf([['2026-01-01', 1], ['2026-01-02', 2], ['2026-01-28', 3]], 'g', { A1: 'yyyy-mm-dd', A2: 'yyyy-mm-dd', A3: 'yyyy-mm-dd' })), xy = { look: { kind: 'scatter' }, data: { cats: 'A1:A3', series: [{ id: 's1', values: 'B1:B3' }] } }
  const p = draw(when, xy).o.series[0].data.map((q: number[]) => q[0])
  eq([p[1] - p[0], p[2] - p[1]], [1, 26], 'a scatter over dates keeps their distance')
  when.sheets[0].cells.A2.v = 'soon'
  ok(draw(when, xy).notes.some((n: string) => /1, 2, 3/.test(n)), '…and says so when they cannot be placed')
  const near = draw(docOf(sheetOf([[1000, 1], [1001, 2], [1010, 3]])), xy).o
  ok(near.xFrom.at > 900 && near.series[0].data[0][0] < 50, 'an axis of 1,000 to 1,010 starts near 1,000')
  const wide = docOf(sheetOf(Array.from({ length: 3000 }, (_, i) => Array.from({ length: 6 }, (_, j) => (j === 5 && i === 1501 ? 99999 : i % 7)))))
  ok(Math.max(...draw(wide, { look: { kind: 'line' }, data: make(wide, 'A1:F3000').data }).series[5][1]) === 99999, 'thinned, the last series keeps its peak too')
  const t0 = Date.now(), one = docOf(sheetOf([[1]])), huge = { look: { kind: 'bar' }, data: { series: Array.from({ length: 200 }, (_, i) => ({ id: `s${i}`, values: 'A1:XFD1048576' })) } }
  draw(one, huge); C.layoutOf(huge.data); ok(Date.now() - t0 < 500, `200 series of a whole sheet, one cell filled: ${Date.now() - t0} ms`)
  eq(boxes('B:C'), [{ top: 0, bottom: 1048575, left: 1, right: 2 }], 'whole columns are a range')
}
console.log('two people')
{
  const file = await sharedBook(), A = new Win(file).join(), B = new Win(file).join(); await settle(80)
  const at = { r: 1, c: 1, dx: 0, dy: 0, w: 300, h: 200 }, data = { series: [{ id: 's1', values: 'A1:A3' }] }
  A.commit(C.putChart('g', 'aa', { look: { kind: 'bar' }, data, at })); B.commit(C.putChart('g', 'bb', { look: { kind: 'pie' }, data, at })); await settle(80)
  const ids = (w: any) => C.chartsOn(w.doc.sheets[0]).map((c: any) => c.id)
  eq([ids(A), ids(B)], [['aa', 'bb'], ['aa', 'bb']], 'each adds a chart: both have both')
  A.commit(C.putChart('g', 'aa', { at: { ...at, r: 9 } })); B.commit(C.putChart('g', 'aa', { look: { kind: 'line', title: 'Hers' } })); await settle(80)
  const one = (w: any) => { const c = C.chartsOn(w.doc.sheets[0])[0]; return [c.at.r, c.look.title, c.look.kind] }
  eq([one(A), one(B)], [[9, 'Hers', 'line'], [9, 'Hers', 'line']], 'one moves it while the other names it: both count')
  A.store.undo(); await settle(80)
  eq([one(A), one(B)], [[1, 'Hers', 'line'], [1, 'Hers', 'line']], 'undo takes back one’s own')
  A.commit(C.dropChart(A.doc.sheets[0], 'aa')); await settle(80)
  eq([ids(B), Object.keys(B.doc.sheets[0]).filter((k) => k.includes('aa'))], [['bb'], []], 'deleted for both, with nothing left behind')
  ok(A.see() === B.see(), 'both windows hold the same'); A.close(); B.close()
}
console.log('a hostile file')
{
  const s: any = sheetOf([[1]])
  s['chart:a'] = { kind: 'bar' }; s['chartData:a'] = { series: [{ id: '__proto__', values: 'A1' }, { id: 's', values: 'A1:XFD1048576' }, { id: 's', values: 5 }, null] }; s['chartAt:a'] = { r: -5, c: 1e99, dx: 'x', w: Infinity, h: -1 }
  s['chart:b'] = 'no'; s['chartData:b'] = { series: [] }; s['chart:<img>'] = { kind: 'bar' }; s['chartData:<img>'] = { series: [] }; s['chart:c'] = { kind: 'bar', colors: { s: '"><script>' } }; s['chartData:c'] = { series: [{ id: 's', values: '=EVIL()', name: 'zz' }] }
  const p = parseDoc(JSON.stringify(docOf(s))), sheet = p.doc.sheets[0], list = C.chartsOn(sheet)
  eq(list.map((c: any) => [c.id, c.at.r, c.at.c, c.at.w, c.at.h]), [['a', 0, 16383, 480, 80], ['c', 0, 0, 480, 288]], 'what is not a chart is not drawn, and numbers are kept in bounds')
  eq(Object.keys(sheet).filter((k) => k.startsWith('chart')).length, 9, '…and all of it stays in the file')
  const t0 = Date.now(), r = draw(p.doc, list[0])
  ok(Date.now() - t0 < 3000 && r.series.length === 1, `a chart of every cell there is takes ${Date.now() - t0} ms`)
  ok(draw(p.doc, list[1]).dead, 'a reference that is not one draws nothing')
}
console.log('Excel, out and in again')
globalThis.Response = real
{
  const s = sheetOf([['Month', 'Sales', 'Rate'], ['Jan', 1, 0.1], ['Feb', '=B2*10', 0.2], ['Mar', 5, 0.3]]); s.name = 'Bob’s & "co"'
  const d = docOf(s, { ...sheetOf([[1]], 'r'), name: 'Report' }), data = make(d, 'A1:C4').data
  const kinds: any[] = [{ kind: 'bar' }, { kind: 'line', title: 'A < B & "c"' }, { kind: 'line', variant: 'area' }, { kind: 'pie' }, { kind: 'pie', variant: 'donut' }, { kind: 'scatter' }, { kind: 'bar', variant: 'combo', secondary: ['s2'], seriesType: { s1: 'bar', s2: 'line' } }, { kind: 'bar', legend: false, colors: { s1: '#123456' } }]
  kinds.forEach((look, i) => Object.assign(d.sheets[i % 2 ? 1 : 0], C.putChart('', `k${i}`, { look, data: { ...data, ...(i % 2 ? { on: 'g' } : {}) }, at: { r: 5 + i, c: 1, dx: 10, dy: 5, w: 400, h: 250 } }).props))
  const out = await exportXlsx(d, {}), parts = await readZip(out.bytes), text = (n: string) => new TextDecoder().decode(parts.get(n))
  eq([...parts.keys()].filter((k: string) => /charts\/|drawings\/draw/.test(k)).length, 10, 'eight charts on two drawings')
  const x = text('xl/charts/chart1_1.xml')
  ok(x.includes("'Bob’s &amp; &quot;co&quot;'!$B$2:$B$4") && x.includes('<c:v>10</c:v>') && x.includes('<c:v>Sales</c:v>'), 'a chart names its cells, and holds the numbers too, a formula’s among them')
  const types = [...parts.keys()].filter((k: string) => k.endsWith('.xml') && k !== '[Content_Types].xml'), ct = text('[Content_Types].xml')
  ok(types.filter((k: string) => /chart|drawing/.test(k)).every((k: string) => ct.includes(`/${k}"`)), 'every new part has its type')
  const back = await importXlsx(out.bytes, { layout: 'auto' } as any), all = back.sheets.flatMap((q: any) => C.chartsOn(q))
  const key = (l: any) => [l.kind, l.variant ?? '', l.title ?? '', l.legend ?? null, (l.secondary ?? []).join()].join('|')
  eq(all.map((c: any) => key(c.look)).sort(), kinds.map((l) => key({ ...l, legend: l.legend ?? true })).sort(), 'every kind, title, legend and second axis comes back')
  ok(all.every((c: any) => c.data.cats === 'A2:A4' && c.data.series.map((q: any) => q.values).join() === 'B2:B4,C2:C4') && all.some((c: any) => c.look.colors?.s1 === '#123456'), '…with its cells and colours')
  ok(all.every((c: any) => Math.abs(c.at.w - 400) < 3 && Math.abs(c.at.h - 250) < 3 && Math.abs(c.at.dx - 10) < 2), '…where it was, as large as it was')
  ok(!back.findings.some((f: any) => /chart/.test(f.code)), '…and with nothing to apologise for')

  // as Excel writes it: prefixes, a drawing in 3D, sideways and stacked, a name, another file
  const swap = async (f: (n: string, t: string) => string) => writeZip([...parts].map(([name, b]: any) => ({ name, data: /charts\/|worksheets\/sheet/.test(name) ? new TextEncoder().encode(f(name, new TextDecoder().decode(b))) : b })), {})
  const odd = await importXlsx(await swap((n, t) => n.endsWith('chart1_1.xml') ? t.replace(/barChart/g, 'bar3DChart').replace('val="col"', 'val="bar"').replace('"clustered"', '"stacked"').replace(/<c:f>[^<]*\$C\$2[^<]*<\/c:f>/, '<c:f>[1]Sheet9!$A$1:$A$3</c:f>') : n.endsWith('chart1_2.xml') ? t.replace(/<c:f>[^<]*<\/c:f>/g, '<c:f>Budget</c:f>') : t), { layout: 'auto' } as any)
  const one = C.chartsOn(odd.sheets[0]).find((c: any) => c.id === 'x1'), msgs = odd.findings.filter((f: any) => /chart/.test(f.code)).map((f: any) => f.message)
  ok(one.data.series.length === 1 && one.look.xl?.dir === 'bar' && msgs.some((m: string) => /upright/.test(m) && /3D/.test(m) && /stacked/.test(m) && /1 of its series/.test(m)), 'what is not as it was is said')
  ok(msgs.some((m: string) => /was not imported/.test(m)), 'a chart with no cells here is left out, and said')
  const again = await readZip((await exportXlsx(docOf(...odd.sheets), {})).bytes), xx = new TextDecoder().decode(again.get('xl/charts/chart1_1.xml'))
  ok(xx.includes('barDir val="bar"') && xx.includes('grouping val="stacked"'), 'a sideways stacked chart goes back out as one')
  const dead = docOf(copy(d.sheets[0])); for (const k of Object.keys(dead.sheets[0])) if (/^chartData:/.test(k)) dead.sheets[0][k] = { series: [{ id: 's1', values: '#REF!' }] }
  ok((await exportXlsx(dead, {})).findings.some((f: any) => /cells that are gone/.test(f.message)), 'a chart whose cells are gone is not exported without a word')
  const num = docOf(copy(d.sheets[0])); num.sheets[0]['chart:k0'] = { kind: 'bar', title: 5, series: [7], colors: 'x' }
  ok(!!(await exportXlsx(num, {})).bytes, 'a title that is a number does not stop the export')
  const slow = await swap((n, t) => (n.endsWith('chart1_1.xml') ? t.replace(/<c:f>[^<]*<\/c:f>/, `<c:f>${'a'.repeat(200_000)}</c:f>`) + '<c:barChart >'.repeat(80_000) : t)), t1 = Date.now()
  await importXlsx(slow, { layout: 'auto' } as any).catch(() => {}); ok(Date.now() - t1 < 4000, `a chart made to be slow to read takes ${Date.now() - t1} ms`)
  const multi = docOf({ ...sheetOf([['R', 'C', 'S'], ['N', 'O', 1], ['N', 'B', 2]]), 'chart:m': { kind: 'bar' }, 'chartData:m': { cats: 'A2:B3', series: [{ id: 's1', values: 'C2:C3' }] } })
  const mx = await exportXlsx(multi, {}), mb = await importXlsx(mx.bytes, { layout: 'auto' } as any)
  ok(new TextDecoder().decode((await readZip(mx.bytes)).get('xl/charts/chart1_1.xml')).includes('multiLvlStrRef') && C.chartsOn(mb.sheets[0])[0].data.cats === 'A2:B3', 'labels in two columns go out as Excel’s and come back')
  const bad = await importXlsx(await swap((n, t) => (/charts\//.test(n) ? t.slice(0, t.length >> 1) : t)), { layout: 'auto' } as any).catch((e: any) => e)
  ok(bad.sheets?.length === 2, 'a damaged chart does not stop the file from opening')
}
{
  // a dataset has no cells to sit on
  const T = { id: 't', name: 'Data', kind: 'table', rids: [[1, 2]], nextRid: 3, steps: [], columns: [{ id: 'a', name: 'A', type: 'text' }, { id: 'b', name: 'B', type: 'number' }], data: { a: { enc: 'raw', v: ['x', 'y'] }, b: { enc: 'raw', v: [1, 2] } } }
  const R = sheetOf([['r']], 'r'); Object.assign(R, C.putChart('r', 'z', { look: { kind: 'bar' }, data: { on: 't', cats: 'A1:A2', series: [{ id: 's1', values: 'B1:B2', text: 'B' }] }, at: { r: 0, c: 1, dx: 0, dy: 0, w: 300, h: 200 } }).props)
  const d = docOf(T, R), o = await exportXlsx(d, {}), x = new TextDecoder().decode((await readZip(o.bytes)).get('xl/charts/chart2_1.xml'))
  ok(x.includes("'Data'!$B$2:$B$3"), 'cells of a dataset are one row down in Excel, under its names')
  const back = await importXlsx(o.bytes, { layout: 'auto' } as any), c = C.chartsOn(back.sheets.find((s: any) => s.kind === 'canvas'))[0]
  eq([c.data, c.look.x, c.look.series, c.look.aggregate], [{ table: back.sheets[0].id }, 'a', ['b'], 'none'], '…and back here it is a chart of its columns')
  // of a table placed on the sheet
  const P = { ...copy(T), placed: { on: 'r', r: 3, c: 2 } }, d2 = docOf(P, copy(R)); d2.sheets[1]['chart:z'] = { kind: 'bar', x: 'a', series: ['b'], aggregate: 'sum' }; d2.sheets[1]['chartData:z'] = { table: 't' }
  const o2 = await exportXlsx(d2, {}), parts = await readZip(o2.bytes), y = new TextDecoder().decode(parts.get('xl/charts/chart1_1.xml'))
  ok(y.includes("'r'!$D$5:$D$6"), 'a chart of a placed table names the cells it becomes')
  P.data.a.v = ['x', 'x']
  const o3 = await exportXlsx(d2, {}), w = new TextDecoder().decode((await readZip(o3.bytes)).get('xl/charts/chart1_1.xml'))
  ok(w.includes('numLit') && w.includes('<c:v>3</c:v>') && o3.findings.some((f: any) => /as they are now/.test(f.message)), 'one that adds up its labels goes out as numbers, and says so')
}
console.log('what a second look found')
{
  const T = (x: any = {}): any => ({ id: 't', name: 'Data', kind: 'table', rids: [[1, 3]], nextRid: 4, steps: [], columns: [{ id: 'a', name: 'A', type: 'text' }, { id: 'b', name: 'B', type: 'number' }], data: { a: { enc: 'raw', v: ['x', 'y', 'z'] }, b: { enc: 'raw', v: [1, 2, 3] } }, ...x })
  const put = (s: any, look: any, data: any) => Object.assign(s, C.putChart(s.id, 'q', { look, data, at: { r: 8, c: 1, dx: 0, dy: 0, w: 300, h: 200 } }).props)
  const { seenColumns } = await import('../dash/src/seencolumns.ts').catch(() => ({})) as any, { computedColumns } = await import('../dash/src/links.ts') as any
  const cols = seenColumns ?? computedColumns
  // a cell of a dataset corrected by hand, and one with a formula of its own
  const t = T({ rids: [[5, 2], [1, 1]], cells: { 'b:6': { v: 99 }, 'b:1': { f: '=B1*50' } } }), s1 = sheetOf([['r']]), d = docOf(t, s1), whole = { on: 't', cats: 'A1:A3', series: [{ id: 's1', values: 'B1:B3' }] }
  const c = C.asColumns(t, whole, { kind: 'bar' })
  const asCols = (optionFor(t, c.look, cols(d, t)) as any).series[0].data
  eq([asCols, draw(d, { look: { kind: 'bar' }, data: whole }).series[0][1]], [[1, 99, 50], [1, 99, 50]], 'corrected cells and cells with a formula, as columns and as cells')
  put(s1, c.look, c.data)
  const x = new TextDecoder().decode((await readZip((await exportXlsx(d, {})).bytes)).get('xl/charts/chart2_1.xml'))
  ok(/<c:v>99<\/c:v>/.test(x) && /<c:v>50<\/c:v>/.test(x), '…and in the Excel file')

  // a protected report over a dataset that takes a row
  const { protectionHits, decide } = await import('../dash/src/protect.ts') as any
  const rep = sheetOf([['r']], 'r'); put(rep, { kind: 'bar' }, { on: 't', cats: 'A1:A2', series: [{ id: 's1', values: 'B1:B2' }] }); rep.protect = {}
  const pd = docOf(T(), rep), ins = { op: 'insertRows', sheet: 't', rids: [9], at: [1] }, moved = C.shiftCharts(pd, 't', 'row', 1, 1)
  eq([moved.length, decide(protectionHits(pd, [ins, ...moved]))], [1, 'allow'], 'a protected report with a chart does not stop a row going into its dataset')
  const sly = copy(moved); sly[0].props['chartData:q'].series[0].text = 'Profit'
  const look = [ins, C.putChart('r', 'q', { look: { kind: 'pie' } })]
  eq([decide(protectionHits(pd, [ins, ...sly])), decide(protectionHits(pd, look)), decide(protectionHits(pd, moved))], ['block', 'block', 'block'], '…and nothing else about the chart gets through with it')

  // labels
  const six = sheetOf([['A', 'B', 'C', 'D', 'E', 'F', 'V'], ...[1, 2, 3].map((i) => [...['a', 'b', 'c', 'd', 'e', 'f'].map((q) => q + i), i])])
  eq(draw(docOf(six), { look: { kind: 'bar' }, data: { cats: 'A2:F4', series: [{ id: 's1', values: 'G2:G4' }] } }).cats, ['b1 c1 d1 e1 f1', 'b2 c2 d2 e2 f2', 'b3 c3 d3 e3 f3'], 'six columns of labels: each stays with its row')
  const fold = sheetOf([['N', 'o', 1], [null, 'b', 2], ['S', 'r', 3]]); fold.rowOutline = { hidden: [[0, 0]], levels: [[0, 0, 1]] }
  eq(draw(docOf(fold), { look: { kind: 'bar' }, data: { cats: 'A1:B3', series: [{ id: 's1', values: 'C1:C3' }] } }).cats, ['N b', 'S r'], 'a Region whose own row is folded away still names the next')
  const two = sheetOf([['N', null, 'S', null], ['o', 'b', 'r', 'i'], [1, 2, 3, 4]]); put(two, { kind: 'bar' }, { cats: 'A1:D2', series: [{ id: 's1', values: 'A3:D3' }] })
  const lv = new TextDecoder().decode((await readZip((await exportXlsx(docOf(two), {})).bytes)).get('xl/charts/chart1_1.xml')).match(/<c:multiLvlStrCache>.*<\/c:multiLvlStrCache>/)![0]
  ok(lv.includes('ptCount val="4"') && lv.match(/<c:lvl>/g)!.length === 2 && lv.indexOf('>i<') < lv.indexOf('>N<'), 'two rows of labels in Excel: four points of two levels')

  // Excel's last row
  const col = docOf(T(), put(sheetOf([['r']]), { kind: 'bar' }, { on: 't', series: [{ id: 's1', values: 'B1:B1048576' }] }))
  const at = (n: number) => C.shiftCharts(col, 't', 'row', 1, n).map((p: any) => p.props['chartData:q'].series[0].values)
  eq([at(1), at(-1)], [[], []], 'a whole column stays one when rows come and go')
  ok(new TextDecoder().decode((await readZip((await exportXlsx(col, {})).bytes)).get('xl/charts/chart2_1.xml')).includes("$B$2:$B$1048576"), '…and does not run past the last row of Excel')

  // made to be slow
  const { elements } = await import('../dash/src/xlsx.ts') as any
  const wide = sheetOf([['x', 1]]); wide.cells.XFD1048576 = { v: 1 }
  let t0 = Date.now(); draw(docOf(wide), { look: { kind: 'bar' }, data: { cats: 'A1:E1048576', series: [{ id: 's', values: 'A1:A10' }] } })
  ok(Date.now() - t0 < 700, `a million labels for ten numbers: ${Date.now() - t0} ms`)
  t0 = Date.now(); for (const q of ['<c '.repeat(30_000), `<c${' '.repeat(30_000)}`, '<c >'.repeat(30_000)]) [...elements(q, 'c')]
  ok(Date.now() - t0 < 700, `tags that never end: ${Date.now() - t0} ms`)
  eq([...elements('<x:c r="1"/><c/><c a="/">t</c><c\n>u</c ><c a="b" />', 'c')].map((e: any) => [e.a.size, e.body]), [[1, ''], [0, ''], [1, 't'], [0, 'u'], [1, '']], '…and those that do are read as before')
  const base = docOf(put(sheetOf([['a', 1], ['b', 2]]), { kind: 'bar' }, { cats: 'A1:A2', series: [{ id: 's1', values: 'B1:B2' }] })), parts = await readZip((await exportXlsx(base, {})).bytes)
  for (const [say, junk] of [['outlines', (q: string) => q.replace('<c:ser>', `<c:ser><c:spPr>${'<a:ln >'.repeat(40_000)}</c:spPr>`)], ['charts', (q: string) => q.replace('<c:ser>', `${'<aChart '.repeat(40_000)}<c:ser>`)]] as Array<[string, (q: string) => string]>) {
    const z = await writeZip([...parts].map(([name, b]: any) => ({ name, data: /charts\/chart/.test(name) ? new TextEncoder().encode(junk(new TextDecoder().decode(b))) : b })), {})
    t0 = Date.now(); await importXlsx(z, { layout: 'auto' } as any).catch(() => {}); ok(Date.now() - t0 < 1500, `a chart full of ${say} with no end: ${Date.now() - t0} ms`)
  }
  const left = { left: 15 }, rd = workbookReader(docOf(six), null)('g'), ten = { series: [{ id: 's', values: 'G2:G4,A2:F3' }] }
  const first = C.viewOf({ id: 'q', at: {}, look: { kind: 'bar' } }, ten, rd, left), second = C.viewOf({ id: 'q', at: {}, look: { kind: 'bar' } }, ten, rd, left)
  eq([first.dead, second.dead, second.notes.length], [false, true, 1], 'the charts of one sheet share a limit, and one over it says so')
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
