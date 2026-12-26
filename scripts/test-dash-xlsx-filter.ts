#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A FILTERED WORKSHEET FROM EXCEL AND BACK: the same rows hidden, the conditions dash has as dash's, the others kept and
// named, SUBTOTAL as Excel has it, and what the file says when it goes back.
//
//   node scripts/test-dash-xlsx-filter.ts

import { readZip, writeZip } from '../dash/src/zip.ts'
import { exportXlsx, importXlsx } from '../dash/src/xlsx.ts'
import { filterOf, filteredOut, hiddenRows, planCondition, planFilterOn, planReapply } from '../dash/src/sheetfilter.ts'
import { applyPatch } from '../dash/src/store.ts'
import { calculated } from '../dash/src/calc.ts'
import { cellKey } from '../dash/src/cellformula.ts'
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

let checks = 0, failures = 0
const eq = (a: unknown, b: unknown, m: string): void => { checks++; const x = JSON.stringify(a), y = JSON.stringify(b); if (x === y) console.log(`  ok    ${m}`); else { failures++; console.log(`  FAIL  ${m}\n        got ${x?.slice(0, 700)}\n        wanted ${y?.slice(0, 700)}`) } }

const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006/relationships', enc = new TextEncoder()
/** name, sum, day (serials of January to June 2026), share; row 9 onwards is free */
const ROWS: Any[] = [['Kim', 10, 46023, 0.5], ['Bo', 1200, 46054, 0.25], ['Kim', 30, 46082, 0.5], ['', 40, 46113, 0.1], ['a*b', 50, 46143, 0.2], ['Kimono', 60, 46174, 0.3]]
const text = (r: string, v: string): string => (v ? `<c r="${r}" t="inlineStr"><is><t>${v}</t></is></c>` : '')
const book = (hidden: number[], filter: string, more: { attrs?: (r: number) => string; cells?: string; tail?: string } = {}): Promise<Uint8Array> => {
  const row = (r: number, c: string): string => `<row r="${r}"${hidden.includes(r) ? ' hidden="1"' : ''}${more.attrs?.(r) ?? ''}>${c}</row>`
  const sheet = `<worksheet xmlns="${M}"><sheetData>${row(1, ['Name', 'Sum', 'Day', 'Share'].map((h, i) => text(`${'ABCD'[i]}1`, h)).join('') + (more.cells ?? ''))}${ROWS.map((x, i) => row(i + 2, `${text(`A${i + 2}`, x[0])}<c r="B${i + 2}" s="2"><v>${x[1]}</v></c><c r="C${i + 2}" s="1"><v>${x[2]}</v></c><c r="D${i + 2}" s="3"><v>${x[3]}</v></c>`)).join('')}</sheetData>${filter}${more.tail ?? ''}</worksheet>`
  return writeZip(Object.entries({
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    '_rels/.rels': `<Relationships xmlns="${P}"><Relationship Id="r1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${M}" xmlns:r="${R}"><sheets><sheet name="List" sheetId="1" r:id="r1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${P}"><Relationship Id="r1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Type="${R}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `<styleSheet xmlns="${M}"><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="4"/><xf numFmtId="9"/></cellXfs></styleSheet>`,
    'xl/worksheets/sheet1.xml': sheet,
  }).map(([name, s]) => ({ name, data: enc.encode(s) })))
}
const flat = (l: Any[]): number[] => l.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i + 1))
const doc = (sheets: Any[]): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', modified: '2026-01-01T00:00:00Z', sheets })
const read = async (b: Uint8Array, layout: Any = 'auto'): Promise<Any> => { const r = await importXlsx(b, { layout, idPrefix: 'x' }); return { s: r.sheets[0], said: r.findings.filter((f: Any) => f.code === 'filter' || f.code === 'rows-shown').map((f: Any) => f.message) } }
const part = async (s: Any, name = 'xl/worksheets/sheet1.xml'): Promise<{ x: string; said: string[]; bytes: Uint8Array }> => { const o = await exportXlsx(doc([s]), { at: new Date(0) }); return { x: new TextDecoder().decode((await readZip(o.bytes)).get(name)), said: o.findings.filter((f: Any) => f.code === 'filter').map((f: Any) => f.message), bytes: o.bytes } }
const af = (cols: string): string => `<autoFilter ref="A1:D7">${cols}</autoFilter>`, fc = (id: number, x: string): string => `<filterColumn colId="${id}">${x}</filterColumn>`
const autoOf = (x: string): string => /<autoFilter[^>]*\/>|<autoFilter.*?<\/autoFilter>/.exec(x)?.[0] ?? '', hiddenIn = (x: string): number[] => [...x.matchAll(/<row r="(\d+)"[^>]*hidden="1"/g)].map((m) => Number(m[1]))
const values = (s: Any) => (r: number, c: number): unknown => s.cells[`${'ABCDEFG'[c]}${r + 1}`]?.v

console.log('each condition: the rows, what dash makes of it, and what goes back')
for (const [what, hidden, cond, where, back] of [
  ['a list of names', [3, 5, 6, 7], fc(0, '<filters><filter val="Kim"/></filters>'), { op: 'isOneOf', values: ['Kim'] }, null],
  ['a list with the blanks', [2, 3, 4, 7], fc(0, '<filters blank="1"><filter val="a*b"/></filters>'), { op: 'isOneOf', values: ['a*b', null] }, null],
  ['numbers as they show (1,200.00)', [2, 4, 5, 6, 7], fc(1, '<filters><filter val="1,200.00"/></filters>'), { op: 'isOneOf', values: [1200] }, null],
  ['percentages as they show', [3, 5, 6, 7], fc(3, '<filters><filter val="50%"/></filters>'), { op: 'isOneOf', values: [0.5] }, null],
  ['a month', [2, 3, 5, 6, 7], fc(2, '<filters><dateGroupItem year="2026" month="3" dateTimeGrouping="month"/></filters>'), { op: 'isOneOf', values: ['2026-03-01'] }, fc(2, '<filters><dateGroupItem year="2026" month="3" day="1" dateTimeGrouping="day"/></filters>')],
  ['greater than', [2], fc(1, '<customFilters><customFilter operator="greaterThan" val="20"/></customFilters>'), { op: 'greater', v: 20 }, null],
  ['between', [2, 3, 7], fc(1, '<customFilters and="1"><customFilter operator="greaterThanOrEqual" val="30"/><customFilter operator="lessThanOrEqual" val="50"/></customFilters>'), { op: 'between', lo: 30, hi: 50 }, null],
  ['after a day', [2, 3, 4], fc(2, '<customFilters><customFilter operator="greaterThan" val="46082"/></customFilters>'), { op: 'greater', v: '2026-03-01' }, null],
  ['contains', [3, 5, 6], fc(0, '<customFilters><customFilter val="*im*"/></customFilters>'), { op: 'contains', v: 'im' }, null],
  ['starts with a star', [2, 3, 4, 5, 7], fc(0, '<customFilters><customFilter val="a~**"/></customFilters>'), { op: 'startsWith', v: 'a*' }, null],
  ['ends with', [2, 3, 4, 5, 6], fc(0, '<customFilters><customFilter val="*ono"/></customFilters>'), { op: 'endsWith', v: 'ono' }, null],
  ['does not contain', [2, 4, 7], fc(0, '<customFilters><customFilter operator="notEqual" val="*im*"/></customFilters>'), { op: 'notContains', v: 'im' }, null],
  ['not that day (days with times are before it or after it)', [4], fc(2, '<customFilters><customFilter operator="lessThan" val="46082"/><customFilter operator="greaterThanOrEqual" val="46083"/></customFilters>'), { op: 'notContains', v: '2026-03-01' }, null],
  ['not blank', [5], fc(0, '<customFilters><customFilter operator="notEqual" val=" "/></customFilters>'), { op: 'notBlank' }, null],
  ['top 2', [2, 4, 5, 6], fc(1, '<top10 val="2" filterVal="60"/>'), { op: 'topN', n: 2 }, fc(1, '<top10 val="2"/>')],
  ['bottom 2', [3, 5, 6, 7], fc(1, '<top10 top="0" val="2"/>'), { op: 'bottomN', n: 2 }, null],
] as Any) {
  const { s, said } = await read(await book(hidden, af(cond))), f = filterOf(s)!, out = await part(s)
  eq([s.kind, flat(filteredOut(s)), flat(hiddenRows(s)), f?.by.map((b) => b.where), said], ['canvas', hidden, hidden, [where], []], `${what}: the rows, and the condition`)
  eq([autoOf(out.x), hiddenIn(out.x), out.said], [af(back ?? cond), hidden, []], '…and back in the file as it was')
  eq(planReapply(s, values(s)), null, '…“Apply again” hides the same rows')
}

console.log('\nconditions that dash does not have')
for (const [what, cond, keeps] of [
  ['one or the other', fc(1, '<customFilters><customFilter operator="lessThan" val="20"/><customFilter operator="greaterThan" val="50"/></customFilters>'), true],
  ['above average', fc(1, '<dynamicFilter type="aboveAverage"/>'), true], ['the top ten percent', fc(1, '<top10 percent="1" val="10"/>'), true],
  ['a colour', fc(1, '<colorFilter dxfId="0"/>'), false], ['an icon', fc(1, '<iconFilter iconSet="3Arrows" iconId="1"/>'), false], ['one from a later Excel', fc(1, '<dynamicFilter type="&quot;/>&lt;x"/>'), false],
] as Any) {
  const { s, said } = await read(await book([3, 5], af(cond)))
  eq([flat(filteredOut(s)), said.length, /“Sum”/.test(said[0]), /Back to Excel go the hidden rows, but not/.test(said[0])], [[3, 5], 1, true, !keeps], `${what}: the rows stay hidden, and it is named`)
  const out = await part(s); eq([autoOf(out.x), hiddenIn(out.x), out.said.length], [keeps ? af(cond) : '<autoFilter ref="A1:D7"/>', [3, 5], keeps ? 0 : 1], '…and goes back as far as it can'); eq(planReapply(s, values(s)), null, '…“Apply again” leaves it')
}

console.log('\nseveral columns, rows hidden by hand, groups')
{
  const two = af(fc(0, '<filters><filter val="Kim"/></filters>') + fc(1, '<customFilters><customFilter operator="greaterThan" val="20"/></customFilters>')), { s } = await read(await book([2, 3, 5, 6, 7], two))
  eq([flat(filteredOut(s)), filterOf(s)!.by.map((b) => flat(b.hidden))], [[2, 3, 5, 6, 7], [[3, 5, 6, 7], [2]]], 'two conditions: each hides what it does not let through'); const p = planCondition(s, 0, null, values(s))!; applyPatch(doc([s]), p); eq(flat(filteredOut(s)), [2], '…so one can be taken away')
  const odd = await read(await book([3, 4], af(fc(0, '<filters><filter val="Kim"/></filters>')))); eq(flat(filteredOut(odd.s)), [3, 4], 'the file hides a row that fits, and shows some that do not: as in the file')
  const none = await read(await book([3, 4], '<autoFilter ref="A1:D7"/>'), 'grid'); eq([flat(filteredOut(none.s)), flat(hiddenRows(none.s)), filterOf(none.s)!.by], [[], [3, 4], []], 'a filter without a condition: those rows were hidden by hand')
  const grouped = await read(await book([3, 5, 6, 7, 9], af(fc(0, '<filters><filter val="Kim"/></filters>')), { attrs: (r) => (r === 3 ? ' outlineLevel="1"' : r === 4 ? ' collapsed="1"' : '') })); eq([flat(filteredOut(grouped.s)), grouped.s.rowOutline], [[5, 6, 7], { levels: [[2, 2, 1]], hidden: [[2, 2]], collapsed: [3] }], 'a row folded away in a group stays in it'); eq(hiddenIn((await part(grouped.s)).x), [3, 5, 6, 7], '…and all of them are hidden in the file again')
  const plain = await read(await book([], '')); eq(plain.s.kind, 'table', 'a clean list without a filter is a dataset, as before')
}

console.log('\nwhat the reading found')
{
  // one column of cells as [value, style], more of them than one screen; the styles of `book`, and h:mm (4) and [h]:mm (5)
  const col = async (l: Any[], filter: string, hidden: number[], attrs: (r: number) => string = () => '', b: Any[] = []): Promise<Any> => { const z = await readZip(await book([], '')), cell = (k: string, v: Any): string => (Array.isArray(v) ? `<c r="${k}" s="${v[1]}"><v>${v[0]}</v></c>` : typeof v === 'number' ? `<c r="${k}"><v>${v}</v></c>` : text(k, v)), gone = new Set(hidden)
    z.set('xl/styles.xml', enc.encode(new TextDecoder().decode(z.get('xl/styles.xml')).replace('</cellXfs>', '<xf numFmtId="20"/><xf numFmtId="164"/></cellXfs>').replace('<cellXfs', '<numFmts count="1"><numFmt numFmtId="164" formatCode="[h]:mm"/></numFmts><cellXfs')))
    z.set('xl/worksheets/sheet1.xml', enc.encode(`<worksheet xmlns="${M}"><sheetData>${['H', ...l].map((v, i) => `<row r="${i + 1}"${gone.has(i + 1) ? ' hidden="1"' : ''}${attrs(i + 1)}>${cell(`A${i + 1}`, v)}${i && b[i - 1] !== undefined ? cell(`B${i + 1}`, b[i - 1]) : ''}</row>`).join('')}</sheetData>${filter.startsWith('<auto') ? filter : `<autoFilter ref="A1:B${l.length + 1}">${filter}</autoFilter>`}</worksheet>`)); return read(await writeZip([...z].map(([name, data]) => ({ name, data })))) }
  const again = (s: Any): number[] => { const c = structuredClone(s), p = planReapply(c, values(c)); if (p) applyPatch(doc([c]), p); return flat(filteredOut(c)) }, by = (s: Any): Any => filterOf(s)!.by.map((b) => b.where)
  let { s } = await col(['Open', 'Lost', 'Done', 'Open', 'Lost'], fc(0, '<filters><filter val="Open"/></filters>'), [3, 6]); eq([flat(filteredOut(s)), by(s), again(s)], [[3, 6], [{ op: 'isOneOf', values: ['Open'] }], [3, 4, 6]], 'a row that shows was changed since: it is not in the list, and goes when the filter is applied again')
  const long = Array.from({ length: 3000 }, (_, i) => (i < 2500 ? (i % 2 ? 'A' : 'C') : 'B')); s = (await col(long, fc(0, '<filters><filter val="A"/><filter val="B"/><filter val="Gone"/></filters>'), long.flatMap((v, i) => (v === 'C' ? [i + 2] : [])))).s; eq([by(s), planReapply(s, values(s))], [[{ op: 'isOneOf', values: ['A', 'B', 'Gone'] }], null], 'a value far down, and one that no cell has any more, stay in the list')
  s = (await col([[0.375, 4], [0.5, 4], [0.75, 4]], fc(0, '<customFilters><customFilter operator="greaterThan" val="0.4"/></customFilters>'), [2])).s; eq([again(s), /<customFilter operator="greaterThan" val="0.4\d*"\/>/.test(autoOf((await part(s)).x))], [[2], true], 'a time of day: compared as one, and a number in the file again')
  for (const [what, v, val] of [['h:mm', [0.354166666666667, 4], '8:30'], ['[h]:mm', [1.5, 5], '36:00'], ['a third', 1 / 3, '0.333333333'], ['a long number', 1234567890123, '1.23457E+12']] as Any) { s = (await col(['x', 'y', 'x'], fc(0, '<filters><filter val="x"/></filters>') + fc(1, `<filters><filter val="7"/><filter val="${val}"/></filters>`), [3, 4], undefined, [7, v, 9])).s; applyPatch(doc([s]), planCondition(s, 0, null, values(s))!); eq(again(s), [4], `${what} in a list, in a row that another column hides: found by how Excel shows it`) }
  s = (await col([1 / 3, 1.5, 2], fc(0, '<filters><filter val="1.5"/><filter val="0.333333333"/></filters>'), [4])).s; eq(autoOf((await part(s)).x).match(/val="[^"]*"/g), ['val="0.333333333"', 'val="1.5"'], 'and written as Excel shows it')
  const wide = (await col([1, 2, 3], fc(0, '<customFilters and="1"><customFilter operator="greaterThanOrEqual" val="3"/><customFilter operator="lessThanOrEqual" val="1"/></customFilters>'), [2, 3, 4])).s; eq(again(wide), [2, 3, 4], 'between 3 and 1 is nothing in Excel'); applyPatch(doc([wide]), planCondition(wide, 0, { op: 'between', lo: 3, hi: 2 }, values(wide))!); eq(/val="2"\/>.*val="3"\/>/.test(autoOf((await part(wide)).x)), true, '…and dash’s own is written the right way round')
  for (const [what, l, x, h] of [['a blank inside', ['a b', 'ab'], '* *', [3]], ['12 in text, not in numbers', ['a12', 12, 1512], '*12*', [3, 4]]] as Any) { s = (await col(l, fc(0, `<customFilters><customFilter val="${x}"/></customFilters>`), h)).s; eq([again(s), autoOf((await part(s)).x).includes(`val="${x}"`)], [h, true], `“${x}”, ${what}: kept as Excel’s`) }
  s = (await col(['Kim', 'Bo', 'Kim', 'Bo'], fc(0, '<filters><filter val="Kim"/></filters>'), [3, 5], () => ' outlineLevel="1"')).s; eq([flat(filteredOut(s)), s.rowOutline], [[3, 5], { levels: [[0, 4, 1]] }], 'rows of a group that is open are filtered, not folded')
  s = (await col(['Kim', 'Bo'], '<customSheetViews><customSheetView guid="{1}"><autoFilter ref="A1:A3"><filterColumn colId="0"><filters><filter val="Kim"/></filters></filterColumn></autoFilter></customSheetView></customSheetViews>', [])).s; eq(s.filter, undefined, 'a filter of a view that somebody has saved is not the sheet’s')
  const iso = { id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 'H' }, A2: { v: '2026-03-01' }, A3: { v: '2026-04-01' } } } as Any; applyPatch(doc([iso]), planFilterOn(iso, { r0: 0, c0: 0, r1: 2, c1: 0 })); applyPatch(doc([iso]), planCondition(iso, 0, { op: 'greater', v: '2026-03-01' }, values(iso))!); eq(/val="2026-03-01"/.test(autoOf((await part(iso)).x)), true, 'days that are texts are compared with a text')
  const N = 150_000, t = performance.now(); s = (await col(Array.from({ length: N }, (_, i) => i), fc(0, '<filters><filter val="0"/></filters>'), Array.from({ length: N - 1 }, (_, i) => i + 3))).s; eq([s.kind, JSON.stringify(filteredOut(s).map((x) => x.slice(0, 2)))], ['canvas', `[[2,${N}]]`], `${N} rows, all but one hidden: opened in ${Math.round(performance.now() - t)} ms`)
  const groups = Array.from({ length: 50_000 }, (_, i) => `<dateGroupItem year="${1900 + (i % 150)}" month="${1 + (i % 12)}" day="${1 + (i % 28)}" dateTimeGrouping="day"/>`).join(''), t1 = performance.now(); await col(Array.from({ length: 2000 }, (_, i) => [40000 + i, 1]), fc(0, `<filters>${groups}</filters>`), [2]); eq(performance.now() - t1 < 4000, true, `2,000 days against 50,000 of a list: ${Math.round(performance.now() - t1)} ms`)
}

console.log('\nSUBTOTAL, and the file')
{
  const b = await book([3, 5, 6, 7], af(fc(0, '<filters><filter val="Kim"/></filters>')), { cells: '<c r="F1"><f>SUBTOTAL(9,B2:B7)</f><v>40</v></c><c r="G1"><f>SUBTOTAL(109,B2:B7)</f><v>40</v></c>', tail: '<mergeCells count="1"><mergeCell ref="F3:G3"/></mergeCells>' }), r = await importXlsx(b, { layout: 'auto', idPrefix: 'x' }), s = r.sheets[0] as Any, v = calculated(doc([s])).get(s.id)!.values
  eq([v.get(cellKey(0, 5)), v.get(cellKey(0, 6)), r.findings.filter((f) => f.code === 'formula-differs').length], [40, 40, 0], 'SUBTOTAL is what Excel had stored')
  const o = await part(s), wb = await part(s, 'xl/workbook.xml');  eq([/<\/sheetData><autoFilter.*<\/autoFilter><mergeCells/.test(o.x), /<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'?List'?!\$A\$1:\$D\$7<\/definedName>/.test(wb.x)], [true, true], 'the filter is where Excel wants it, with its hidden name')
  const again = await read(o.bytes); eq([again.s.filter, flat(filteredOut(again.s))], [s.filter, [3, 5, 6, 7]], 'read again: the same'); eq(Object.keys((await importXlsx(o.bytes, { layout: 'auto', idPrefix: 'x', names: true })).names ?? {}), [], '…and that name is none of the workbook')
}
{
  const cells: Any = { A1: { v: 'Name' }, B1: { v: 'On' } }; ['x & "y"', 'b', 'c'].forEach((v, i) => { cells[`A${i + 2}`] = { v }; cells[`B${i + 2}`] = { v: i > 0 } }); const s: Any = { id: 's', name: 'It’s', kind: 'canvas', cells }, d = doc([s]), c = (p: Any): void => { applyPatch(d, p) }; c(planFilterOn(s, { r0: 0, c0: 0, r1: 1048575, c1: 1 })); c(planCondition(s, 0, { op: 'isOneOf', set: new Set(['x & "y"']) }, values(s)))
  const o = await part(s); eq([autoOf(o.x), hiddenIn(o.x), (o.x.match(/<row /g) ?? []).length], ['<autoFilter ref="A1:B1048576"><filterColumn colId="0"><filters><filter val="x &amp; &quot;y&quot;"/></filters></filterColumn></autoFilter>', [3, 4], 4], 'a filter on whole columns: only rows that are written are in the file'); const back = await read(o.bytes); eq([back.s.cells.A2.v, flat(filteredOut(back.s))], ['x & "y"', [3, 4]], '…and it comes back')
  c(planCondition(s, 0, { op: 'topN', n: 900 }, values(s))); eq((await part(s)).said.length, 1, 'the largest 900, which Excel does not have: said')
}

console.log('\nfiles that make no sense')
{
  const bad = ['<autoFilter/>', '<autoFilter ref="x"/>', '<autoFilter ref="D7:A1"/>', '<autoFilter ref="A1:XFD1048576"><filterColumn colId="5"><filters/></filterColumn></autoFilter>', af('<filterColumn/>'), af(fc(-1, '<filters/>')), af(fc(99, '<filters><filter val="Kim"/></filters>')), af('<filterColumn colId="1e9"><top10 val="x"/></filterColumn>'), af(fc(0, '<filters><filter/><dateGroupItem dateTimeGrouping="q"/></filters>')), af(fc(0, '<customFilters><customFilter operator="__proto__" val="1"/></customFilters>')), af(fc(0, '<customFilters/>')), af(fc(1, '<top10 val="1e400"/>')), `<autoFilter ref="A1:XFD1048576">${Array.from({ length: 3000 }, (_, i) => fc(i, '<filters><filter val="q"/></filters>')).join('')}</autoFilter>`]
  const t = performance.now(), wrong: Any[] = []
  for (const x of bad) try { const { s } = await read(await book([3, 5], x), 'grid'); if (JSON.stringify(flat(hiddenRows(s))) !== '[3,5]') wrong.push([x.slice(0, 80), flat(hiddenRows(s))]); await part(s) } catch (e) { wrong.push([x.slice(0, 80), String(e)]) }
  eq(wrong, [], `${bad.length} of them: opened, the same rows hidden, and written again`); eq(performance.now() - t < 8000, true, `…in ${Math.round(performance.now() - t)} ms`)
  const s = (await read(await book([3], af(fc(0, '<filters><filter val="Kim"/></filters>'))))).s, k = Object.keys(s).find((x) => x.startsWith('filterBy:'))!
  for (const where of [{ op: 'excel', of: 'dynamic', type: '"/><x' }, { op: 'excel', of: 'custom', list: [{ op: 'x"', val: '1' }, { op: 'equal', val: '"><x' }, null] }, { op: 'excel', of: 'percent', n: '"' }, { op: 'excel' }]) { s[k] = { ...s[k], where }; const { x } = await part(s); if (/<x/.test(x.replace(/<xml/g, ''))) eq(x, '', `nothing of ${JSON.stringify(where)} gets out`) }
  eq(true, true, 'made-up conditions of a document put nothing into the file')
}
{
  console.log('a worksheet with an Excel table')
  /** Name, Region, Sum below `top`, N and S in turn; `cond`: what the table is filtered by; `more`: other cells, by row */
  const tableBook = (cond: string, hidden: number[], more: Record<number, string> = {}, top = 1, rows = 8, own = ''): Promise<Uint8Array> => {
    const at = new Map<number, string>(Object.entries(more).map(([r, c]) => [Number(r), c])), put = (r: number, c: string): void => { at.set(r, c + (at.get(r) ?? '')) }
    put(top, text(`A${top}`, 'Name') + text(`B${top}`, 'Region') + text(`C${top}`, 'Sum')); for (let i = 1; i <= rows; i++) { const r = top + i; put(r, `${text(`A${r}`, `n${i}`)}${text(`B${r}`, 'NS'[i % 2])}<c r="C${r}"><v>${i * 10}</v></c>`) }
    const ref = `A${top}:C${top + rows}`
    return writeZip(Object.entries({
      '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
      '_rels/.rels': `<Relationships xmlns="${P}"><Relationship Id="r1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      'xl/workbook.xml': `<workbook xmlns="${M}" xmlns:r="${R}"><sheets><sheet name="List" sheetId="1" r:id="r1"/></sheets></workbook>`,
      'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${P}"><Relationship Id="r1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
      'xl/worksheets/sheet1.xml': `<worksheet xmlns="${M}" xmlns:r="${R}"><sheetData>${[...at].sort((x, y) => x[0] - y[0]).map(([r, c]) => `<row r="${r}"${hidden.includes(r) ? ' hidden="1"' : ''}>${c}</row>`).join('')}</sheetData>${own}<tableParts count="1"><tablePart r:id="r1"/></tableParts></worksheet>`,
      'xl/worksheets/_rels/sheet1.xml.rels': `<Relationships xmlns="${P}"><Relationship Id="r1" Type="${R}/table" Target="../tables/table1.xml"/></Relationships>`,
      'xl/tables/table1.xml': `<table xmlns="${M}" id="1" name="T1" displayName="T1" ref="${ref}"><autoFilter ref="${ref}">${cond}</autoFilter><tableColumns count="3"><tableColumn id="1" name="Name"/><tableColumn id="2" name="Region"/><tableColumn id="3" name="Sum"/></tableColumns></table>`,
    }).map(([name, x]) => ({ name, data: enc.encode(x) })))
  }
  const come = async (b: Uint8Array): Promise<Any> => { const r = await importXlsx(b, { layout: 'auto', idPrefix: 'x' }); return { s: r.sheets[0], codes: r.findings.map((f: Any) => f.code), said: r.findings.map((f: Any) => f.message).join(' ') } }
  const north = fc(1, '<filters><filter val="N"/></filters>'), odd = [2, 4, 6, 8]
  const plain = await come(await tableBook('', [])); eq([plain.s.kind, plain.s.rids, plain.codes], ['table', [[1, 8]], []], 'a table and nothing else: a dataset, as before')
  const f = await come(await tableBook(north, odd)); eq([f.s.kind, f.s.filter, flat(f.s[Object.keys(f.s).find((k) => k.startsWith('filterBy:')) ?? '']?.hidden ?? []), /held a filtered Excel table/.test(f.said), f.codes.includes('rows-shown')], ['canvas', { ref: 'A1:C9', n: 1 }, odd, true, false], 'a filtered table: a spreadsheet with its filter, and the same rows hidden')
  if (f.s.kind === 'canvas') { const { x } = await part(f.s); eq([autoOf(x), hiddenIn(x)], [`<autoFilter ref="A1:C9">${north}</autoFilter>`, odd], '…and filtered in Excel again') } else eq(f.s.kind, 'canvas', '…and filtered in Excel again')
  const total = { 12: `${text('A12', 'Total')}<c r="C12"><f>SUBTOTAL(109,C2:C9)</f><v>360</v></c>` }
  for (const [what, cond, hidden, more, top, key] of [['a total below it', '', [], total, 1, 'A12'], ['…and filtered', north, odd, total, 1, 'A12'], ['a word beside it', '', [], { 3: text('F3', 'note') }, 1, 'F3'], ['a title above it', '', [], { 1: text('A1', 'Sales') }, 3, 'A1']] as Any) {
    const r = await come(await tableBook(cond, hidden, more, top)); eq([r.s.kind, r.s.cells?.[key]?.v, r.s.cells?.[`C${top + 8}`]?.v, r.codes.includes('table-flattened')], ['canvas', { A12: 'Total', F3: 'note', A1: 'Sales' }[key as 'A1'], 80, true], `${what}: cell for cell, and that is said`)
  }
  const two = await come(await tableBook(north, [2, 4, 6, 8, 12], { 11: text('F11', 'x'), 12: text('F12', 'y') }, 1, 8, '<autoFilter ref="F11:F12"><filterColumn colId="0"><filters><filter val="x"/></filters></filterColumn></autoFilter>')); eq([/conditions of its tables are gone/.test(two.said), /goes back to Excel as a filtered list/.test(two.said), [...flat(two.s.rowOutline?.hidden ?? []), ...flat(two.s[Object.keys(two.s).find((k) => k.startsWith('filterBy:')) ?? '']?.hidden ?? [])].sort((x, y) => x - y)], [true, false, [2, 4, 6, 8, 12]], 'more than one filter: the same rows hidden, and dash says that the conditions of the tables are gone')
  const spaces = await come(await tableBook('', [], { 15: '<c r="A15" t="inlineStr"><is><t> </t></is></c><c r="B15" s="0"/>' })); eq(spaces.s.kind, 'table', 'an empty cell below it that only looks different is nothing')
  const big = await come(await tableBook('', [], { 70_005: text('A70005', 'Total') }, 1, 70_000)); eq([big.s.kind, /210,?004 filled cells/.test(big.said), /beside its Excel table are among the rows/.test(big.said)], ['table', true, true], 'too large for a spreadsheet: a dataset still, and dash says where the total is')
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
