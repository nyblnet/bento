#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// NOTES ON CELLS outside the window: two people at one cell, a range that becomes a table and back, and Excel's notes and threads
// there and back. (The window: test-dash-notes-browser.mjs.)
//
//   node --no-warnings scripts/test-dash-notes.ts

import { Win, settle, sharedBook, until } from './lib/dash-live-room.ts'
type Any = any
const { exportXlsx, importXlsx } = await import('../dash/src/xlsx.ts') as Any, { readZip, writeZip } = await import('../dash/src/zip.ts') as Any
const { formatAsTable, convertToRange } = await import('../dash/src/tableize.ts') as Any, { applyPatch } = await import('../dash/src/store.ts') as Any
let checks = 0, failures = 0
const flat = (v: unknown): string => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([m], [n]) => (m < n ? -1 : 1))) : x))
const eq = (got: unknown, want: unknown, m: string): void => { checks++; const [a, b] = [flat(got), flat(want)]; if (a !== b) failures++; console.log(`  ${a === b ? 'ok  ' : 'FAIL'}  ${m}${a === b ? '' : `\n          got  ${a?.slice(0, 500)}\n          want ${b?.slice(0, 500)}`}`) }

console.log('two people at one cell')
{
  const F: Any = await sharedBook(), A: Any = new Win(F).join(), B: Any = new Win(F).join(), up = (w: Any): Promise<boolean> => until(() => w.tr.status === 'open' && !w.tr.inReplay, 4000)
  await up(A); await up(B); await settle(150)
  const cell = (w: Any): Any => w.doc.sheets.find((s: Any) => s.id === 'g').cells.H9 ?? null, put = (w: Any, more: Any): void => { w.store.commit({ op: 'setCanvasCells', sheet: 'g', cells: { H9: { ...cell(w), ...more } } }) }, both = async (m: string, want: Any): Promise<void> => { await settle(400); eq([cell(A), cell(B)], [want, want], m) }
  put(A, { v: 1 }); await both('the cell', { v: 1 })
  for (const [x, y, n] of [[A, B, 2], [B, A, 3]] as Any[]) { put(x, { note: `note ${n}` }); put(y, { v: n }); await both('a note and a new value at the same moment: both stay, for both, and no older value comes back', { v: n, note: `note ${n}` }) }
  put(A, { note: 'one' }); put(B, { note: 'two' }); await settle(400); eq([flat(cell(A)) === flat(cell(B)), ['one', 'two'].includes(cell(A).note), cell(A).v], [true, true, 3], 'two notes at the same moment: one of them, the same for both')
  put(A, { note: 'mine' }); put(B, { bold: true }); await settle(400); eq([flat(cell(A)) === flat(cell(B)), cell(A).v], [true, 3], 'a note and a colour: the note and the look are one thing, so one of the two is lost (known), and both see the same')
  // apart: neither hears the other until both are back
  put(A, { note: 'old', v: 5 }); await settle(400); A.leave(); B.leave(); await settle(100); put(A, { note: 'written apart' }); put(B, { v: 6 }); await settle(100); A.join(); B.join(); await up(A); await up(B); await settle(600)
  eq([cell(A).v, cell(B).v, cell(A).note, cell(B).note], [6, 6, 'written apart', 'written apart'], 'and so with two who worked apart')
  A.close(); B.close()
}

console.log('\na range that becomes a table')
{
  const doc: Any = { format: 'bento/dash', version: 1, docId: 'n', title: 'n', sheets: [{ id: 'g', name: 'Grid', kind: 'canvas', cells: { A1: { v: 'Name', note: 'of the heading' }, B1: { v: 'Sum' }, A2: { v: 'x', note: 'of x' }, B2: { v: 1 }, A3: { v: 'y' }, B3: { v: 2, note: 'of 2' } } }] }
  const r = formatAsTable(doc, 'g', { top: 0, left: 0, bottom: 2, right: 1 }, { sheetId: 't', name: 'T' }); for (const p of r.patches) applyPatch(doc, p)
  const t = doc.sheets[1], [a, b] = t.columns.map((c: Any) => c.id); eq([t.cells?.[`${a}:1`]?.note, t.cells?.[`${b}:2`]?.note], ['of the heading\n\nof x', 'of 2'], 'its notes go along; that of a heading to the first value under it')
  for (const p of convertToRange(doc, 't').patches) applyPatch(doc, p); eq([doc.sheets[0].cells.A2.note, doc.sheets[0].cells.B3.note], ['of the heading\n\nof x', 'of 2'], 'and back')
}

{
  const { planMerge } = await import('../dash/src/merge.ts') as Any, s: Any = { id: 'g', name: 'G', kind: 'canvas', cells: { A1: { v: 1, note: 'one' }, B1: { note: 'two' }, C1: { v: 3, note: 'three', bold: true } } }, doc: Any = { sheets: [s] }
  for (const p of planMerge(s, { top: 0, left: 0, bottom: 0, right: 2 }, 'merge').patches) applyPatch(doc, p); eq([s.cells.A1, s.cells.B1 ?? null, s.cells.C1], [{ v: 1, note: 'one\n\ntwo\n\nthree' }, null, { bold: true }], 'cells that are merged: their notes are read in the one that shows')
  const big: Any = { id: 'b', name: 'B', kind: 'canvas', cells: Object.fromEntries(Array.from({ length: 20_000 }, (_, i) => [`${'ABCDEFGHIJ'[i % 10]}${Math.floor(i / 10) + 1}`, { v: i }])) }, t0 = performance.now(); planMerge(big, { top: 0, left: 0, bottom: 1999, right: 2 }, 'across'); const ms = performance.now() - t0; eq(ms < 1500, true, `2,000 rows merged across take no time (${ms.toFixed(0)} ms)`)
}

console.log('\nExcel')
{
  const NOTE = 'a <b> & "c"\n  second line', book: Any = { format: 'bento/dash', version: 1, docId: 'x', title: 'x', sheets: [
    { id: 'g', name: 'Grid', kind: 'canvas', cells: { A1: { v: 1, note: NOTE }, D9: { note: 'on an empty one' } }, 'chart:x': { kind: 'bar' }, 'chartAt:x': { r: 9, c: 1, w: 300, h: 200 }, 'chartData:x': { series: [{ id: 'a', values: 'A1:A1' }] } },
    { id: 'p', name: 'Placed', kind: 'table', placed: { on: 'g', r: 2, c: 1 }, rids: [[1, 2]], steps: [], columns: [{ id: 'a', name: 'A', type: 'number' }, { id: 'f', name: 'F', type: 'number', formula: 'A/SUM(A)' }], data: { a: { enc: 'raw', v: [1, 2] } }, cells: { 'a:2': { note: 'in a table' } } },
    { id: 'd', name: 'Data', kind: 'table', rids: [[1, 2]], steps: [], columns: [{ id: 'a', name: 'A', type: 'number' }], data: { a: { enc: 'raw', v: [1, 2] } }, totals: { a: 'sum' }, cells: { 'a:2': { note: 'second' } } },
    { id: 'n', name: 'None', kind: 'canvas', cells: { A1: { v: 1 } } }] }
  const x = await exportXlsx(book, { store: true }), z = await readZip(x.bytes) as Map<string, Uint8Array>, part = (n: string): string => new TextDecoder().decode(z.get(n) ?? new Uint8Array())
  eq([...part('xl/comments1.xml').matchAll(/<comment ref="([^"]*)"/g)].map((m) => m[1]), ['A1', 'B5', 'D9'], 'the notes of a sheet, those of a table on it too; none of ours on a heading')
  eq([/<drawing r:id="rIdD"\/><legacyDrawing r:id="rIdV"\/><tableParts /.test(part('xl/worksheets/sheet1.xml')), /<legacyDrawing r:id="rIdV"\/><tableParts count="1">/.test(part('xl/worksheets/sheet2.xml')), part('xl/worksheets/sheet3.xml').includes('legacy'), z.has('xl/comments3.xml')], [true, true, false, false], 'in the order that Excel holds a sheet to, and nothing where there is none')
  eq([...part('xl/drawings/vmlDrawing1.vml').matchAll(/<x:Row>(\d+)<\/x:Row><x:Column>(\d+)</g)].map((m) => `${m[1]},${m[2]}`), ['0,0', '4,1', '8,3'], 'each has the box that Excel shows it in'); eq([part('[Content_Types].xml').includes('Extension="vml"'), part('[Content_Types].xml').includes('/xl/comments2.xml')], [true, true], 'and the package knows of them')
  const back = await importXlsx(x.bytes, { layout: 'auto', names: true }), g = back.sheets.find((s: Any) => s.name === 'Grid'), d = back.sheets.find((s: Any) => s.name === 'Data')
  eq([g.cells.A1.note, g.cells.D9, g.cells.B5.note, Object.values(d.cells ?? {})], [NOTE, { note: 'on an empty one' }, 'in a table', [{ note: 'second' }]], 'and they come back, each on its cell'); eq(back.all.filter((f: Any) => /[Nn]ote/.test(f.message)), [], 'nothing is lost, and nothing said')
  const many: Any = { ...book, sheets: [{ id: 'm', name: 'M', kind: 'canvas', cells: { ...Object.fromEntries(Array.from({ length: 1500 }, (_, i) => [`A${i + 1}`, { note: `n${i}` }])), B1048576: { note: 'last' }, B1: { note: 'x'.repeat(40_000) } } }, { id: 'o', name: 'O', kind: 'canvas', cells: { A1: { note: 'one' } } }] }, mx = await exportXlsx(many, { store: true }), mz = await readZip(mx.bytes) as Map<string, Uint8Array>, vml = (n: number): string => new TextDecoder().decode(mz.get(`xl/drawings/vmlDrawing${n}.vml`)!), ids = (n: number): number[] => [...vml(n).matchAll(/id="_x0000_s(\d+)"/g)].map((m) => Number(m[1]))
  eq([/data="1,2"/.test(vml(1)), /data="3"/.test(vml(2)), ids(1).every((i) => [1, 2].includes(i >> 10)), ids(2).map((i) => i >> 10), [...vml(1).matchAll(/<x:Anchor>([^<]*)/g)].every((m) => Number(m[1].split(', ')[6]) < 1_048_576)], [true, true, true, [3], true], 'many notes keep to the numbers of their own sheet, and none hangs over the last row'); eq(mx.findings.map((f: Any) => [f.code, /: (\d+)\.$/.exec(f.message)?.[1]]), [['part-dropped', '1']], 'one that is longer than Excel takes is named')
  // a thread, as the newer Excel writes it; a note on the heading of a dataset; runs of several looks and a reading aid
  const S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', T = 'http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments', R = 'http://schemas.microsoft.com/office/2017/10/relationships', enc = new TextEncoder()
  const edit: Record<string, (s: string) => string> = {
    'xl/comments1.xml': () => `<comments xmlns="${S}"><authors><author>x</author></authors><commentList><comment ref="A1" authorId="0"><text><r><rPr><b/></rPr><t>Ann:</t></r><r><t xml:space="preserve">\nbold &amp; plain</t></r><rPh sb="0" eb="1"><t>no</t></rPh></text></comment><comment ref="D9" authorId="0"><text><t>[Threaded comment] for old versions</t></text></comment></commentList></comments>`,
    'xl/comments2.xml': (s) => s.replace('</commentList>', '<comment ref="A1" authorId="0"><text><t>on the heading</t></text></comment></commentList>'),
    'xl/worksheets/_rels/sheet1.xml.rels': (s) => s.replace('</Relationships>', `<Relationship Id="t1" Type="${R}/threadedComment" Target="../threadedComments/threadedComment1.xml"/></Relationships>`),
    'xl/_rels/workbook.xml.rels': (s) => s.replace('</Relationships>', `<Relationship Id="p1" Type="${R}/person" Target="persons/person.xml"/></Relationships>`),
  }
  const more = { 'xl/threadedComments/threadedComment1.xml': `<ThreadedComments xmlns="${T}"><threadedComment ref="D9" personId="{1}" id="{a}"><text>Is this right?</text></threadedComment><threadedComment ref="D9" personId="{2}" id="{b}" parentId="{a}"><text>Yes &lt;img src=x&gt;</text></threadedComment></ThreadedComments>`, 'xl/persons/person.xml': `<personList xmlns="${T}"><person displayName="Ann" id="{1}"/><person displayName="Bob" id="{2}"/></personList>` }
  const y = await importXlsx(await writeZip([...[...z].map(([name, data]) => ({ name, data: edit[name] ? enc.encode(edit[name](new TextDecoder().decode(data))) : data })), ...Object.entries(more).map(([name, s]) => ({ name, data: enc.encode(s) }))], { store: true }), { layout: 'auto', names: true }), h = y.sheets.find((s: Any) => s.name === 'Grid')
  eq([h.cells.A1.note, h.cells.D9.note], ['Ann:\nbold & plain', 'Ann: Is this right?\nBob: Yes <img src=x>'], 'a note of several looks is one text; a thread is a note, who said what')
  eq(y.all.filter((f: Any) => /[Nn]ote/.test(f.message)).map((f: Any) => [f.code, f.sheet, /: (\d+)\.$/.exec(f.message)?.[1]]), [['notes', 'Grid', '1'], ['part-dropped', 'Data', '1']], 'that is said, and so is a note on a heading, which has no place in a dataset')
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
