#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// ROWS AND COLUMNS HIDDEN AND SHOWN, FROZEN, AND TAKEN TO EXCEL AND BACK; and the cells that
// show Excel's value where dash calculates another: what they say, and the one step to dash's.
// (Two people hiding at once: test-dash-lines.ts. What is on the screen: test-dash-panes-browser.mjs.)
//
//   node scripts/test-dash-hide.ts

import { registerHooks } from 'node:module'
registerHooks({ load: (u: string, c: unknown, n: (u: string, c: unknown) => unknown) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
const { planHide, planUnhide, hiddenAt, outlineOf, applyHide } = await import('../dash/src/outline.ts')
const { freezeGrid } = await import('../dash/src/rowcol.ts')
const { Store } = await import('../dash/src/store.ts')
const { importXlsx, exportXlsx } = await import('../dash/src/xlsx.ts')
const { readZip } = await import('../dash/src/zip.ts')
const { recalcWorkbook, workbookSources, cellKey } = await import('../dash/src/cellformula.ts')
const { fromExcel, canSwitch, switchPatch, switchable } = await import('../dash/src/keptcells.ts')
const { buildPrintable, collectViews, DEFAULT_OPTIONS } = await import('../dash/src/print.ts')
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

let checks = 0, failures = 0
const eq = (a: unknown, b: unknown, m: string): void => { checks++; const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) { failures++; console.log(`  FAIL  ${m}: got ${x?.slice(0, 400)}, wanted ${y?.slice(0, 400)}`) } else console.log(`  ok    ${m}`) }
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const book = (more: Any = {}): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 'T', modified: '2026-01-01T00:00:00Z', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: { ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`A${i + 1}`, { v: i + 1 }])), B1: { v: 'b' }, C1: { v: 'c' }, D1: { f: '=SUBTOTAL(109,A1:A9)' }, D2: { f: '=SUM(A1:A9)' } }, ...more }] })
const hid = (st: Any, ax: 'rows' | 'cols' = 'rows'): Any => outlineOf(st.doc.sheets[0], ax).hidden.map(([a, b]: Any) => [a, b])

console.log('hide, show, undo')
{
  const st = new Store(book()) as Any, s = (): Any => st.doc.sheets[0]
  st.commit(planHide(s(), 'rows', [[2, 4]])); st.commit(planHide(s(), 'rows', [[7, 7]])); st.commit(planHide(s(), 'cols', [[1, 1]]))
  eq([hid(st), hid(st, 'cols'), s().rowOutline], [[[2, 4], [7, 7]], [[1, 1]], { hidden: [[2, 4], [7, 7]] }], 'rows and a column are hidden, in the field every build reads')
  const v = recalcWorkbook(workbookSources(st.doc)).get('s')!.values
  eq([v.get(cellKey(0, 3)), v.get(cellKey(1, 3))], [45 - 12 - 8, 45], 'SUBTOTAL(109) leaves them out, SUM does not, as in Excel')
  eq(hiddenAt(s(), 'rows', 1, 5), [[2, 4]], 'the rows on either side of hidden ones reach them')
  st.commit(planUnhide(s(), 'rows', [[1, 5]]))
  eq(hid(st), [[7, 7]], 'and show them, and no others')
  st.undo(); st.undo(); st.undo()
  eq([hid(st), hid(st, 'cols')], [[[2, 4]], []], 'each undo takes back its own')
  st.undo()
  eq(['rowOutline' in s(), 'colOutline' in s()], [false, false], 'and the last leaves nothing in the file')
  eq([planHide(s(), 'rows', [[0, 1_048_575]]), planUnhide(s(), 'rows', [[0, 5]])], [null, null], 'a whole sheet cannot be hidden; nothing hidden, nothing to show')
  const t = book({ rowOutline: { hidden: [[1, 3]], more: 1 } }).sheets[0]
  const back = applyHide(t, { axis: 'row', hide: [[3, 5]], show: [[1, 1]] })
  eq([t.rowOutline, back.hide, back.show], [{ hidden: [[2, 5]], more: 1 }, [[1, 1]], [[4, 5]]], 'what is taken back is what changed; a key a newer build wrote stays')
  eq(applyHide(t, { axis: 'row', hide: [[-1, 2], [3, 2], ['x', 1] as Any, [2, 2]] }).show, undefined, 'numbers that are not rows do nothing')
  st.commit(freezeGrid(s(), 2, 1)); eq(s().frozen, { rows: 2, cols: 1 }, 'freeze panes'); st.commit(freezeGrid(s(), 0, 0)); eq('frozen' in s(), false, 'unfreeze')
}
console.log('paper')
{
  const html = (d: Any): string => { const st = new Store(d) as Any; return buildPrintable(st.doc, collectViews(st, 'workbook', null), DEFAULT_OPTIONS).html }
  const d = book({ rowOutline: { hidden: [[3, 3]] } }); d.sheets[0].cells.A4 = { v: 'NOTHERE' }
  eq([html(d).includes('NOTHERE'), html({ ...d, sheets: [{ ...d.sheets[0], rowOutline: undefined }] }).includes('NOTHERE')], [false, true], 'a hidden row is not printed')
}
console.log('.xlsx both ways')
{
  const dec = new TextDecoder(), doc = book({ rows: { 6: 50 }, cols: { C: 200 }, frozen: { rows: 1, cols: 1 }, rowOutline: { levels: [[2, 2, 1], [3, 3, 2], [4, 4, 1]], hidden: [[3, 3], [7, 8]], collapsed: [4] }, colOutline: { levels: [[2, 3, 1]], hidden: [[5, 6]] } })
  doc.sheets[0].cells.A12 = { v: 'far' }
  const out = await exportXlsx(copy(doc)), xml = dec.decode((await readZip(out.bytes)).get('xl/worksheets/sheet1.xml')!)
  eq([/<row r="8"[^>]*hidden="1"/.test(xml), /<row r="4"[^>]*outlineLevel="2"/.test(xml), /<col min="6" max="7"[^>]*hidden="1"/.test(xml), /<pane [^>]*state="frozen"/.test(xml)], [true, true, true, true], 'hidden rows and columns, groups and frozen panes are written the way Excel does')
  eq(out.findings.filter((f: Any) => /dropped/.test(f.code)), [], '…so nothing is said to be left out')
  const again = (await importXlsx(out.bytes, { layout: 'auto', names: true, idPrefix: 'x' }) as Any).sheets[0]
  eq([again.rowOutline, again.colOutline, again.frozen, again.rows, Math.abs(again.cols.C - 200) < 3], [doc.sheets[0].rowOutline, doc.sheets[0].colOutline, { rows: 1, cols: 1 }, { 6: 50 }, true], 'and come back the same, with the sizes')
  const odd = book({ rowOutline: { hidden: [[0, 400_000]] } }), big = await exportXlsx(odd)
  eq([big.findings.some((f: Any) => f.code === 'groups-dropped'), big.bytes.length < 200_000], [true, true], 'more hidden rows than a file should carry are said to be shown')
  const oddXml = dec.decode((await readZip(big.bytes)).get('xl/worksheets/sheet1.xml')!)
  eq([(oddXml.match(/<row [^>]*hidden="1"/g) ?? []).length, /far below/.test(big.findings.find((f: Any) => f.code === 'groups-dropped').message)], [10, true], '…and those beside what is filled stay hidden')
  // the same sheet as a dataset, which hides columns but not rows
  const list = book({ cells: Object.fromEntries(Array.from({ length: 6 }, (_, r) => [0, 1, 2].map((c) => ['ABC'[c] + (r + 1), { v: r ? r * (c + 1) : ['x', 'y', 'z'][c] }])).flat()), rowOutline: { hidden: [[2, 3]] }, colOutline: { hidden: [[1, 1]] } })
  const table = await importXlsx((await exportXlsx(list)).bytes, { layout: 'dataset', names: true, idPrefix: 'x' }) as Any
  eq([table.sheets[0].kind, table.sheets[0].columns.map((c: Any) => !!c.hidden), table.findings.filter((f: Any) => f.code === 'rows-shown').map((f: Any) => /: 2\./.test(f.message))], ['table', [false, true, false], [true]], 'an Excel sheet that becomes a dataset: its hidden column stays hidden, and its hidden rows are said to be shown')
  const back2 = await exportXlsx({ ...book(), sheets: table.sheets }), xml2 = dec.decode((await readZip(back2.bytes)).get('xl/worksheets/sheet1.xml')!)
  eq([/<col min="2" max="2"[^>]*hidden="1"/.test(xml2), /<c r="C2"/.test(xml2), back2.findings.filter((f: Any) => f.code === 'hidden-column').length, (await importXlsx(back2.bytes, { layout: 'dataset', idPrefix: 'y' }) as Any).sheets[0].columns.map((c: Any) => !!c.hidden)], [true, true, 1, [false, true, false]], 'and it goes back to Excel, hidden, which is said')
}
console.log('an archive the reader refuses')
{
  const good = (await exportXlsx(book())).bytes, v = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.length)
  const heads = (b: Uint8Array): number[] => { const l: number[] = []; for (let i = 0; i + 4 < b.length; i++) if (v(b).getUint32(i, true) === 0x02014b50) l.push(i); return l }
  const why = async (change: (d: DataView, at: number[]) => void): Promise<string> => { const b = good.slice(); change(v(b), heads(b)); try { await importXlsx(b); return 'opened' } catch (e) { return (e as Error).message } }
  eq((await why((d, at) => at.slice(0, 5).forEach((i) => d.setUint32(i + 24, 60 * 1024 * 1024, true)))).slice(0, 48), 'It holds more than 256 MB once unpacked, which i', 'more than 256 MB unpacked: said in plain words, with what to do')
  eq((await why((d, at) => d.setUint32(at[1] + 42, d.getUint32(at[0] + 42, true), true))).slice(0, 31), 'It is not packed the way a spre', 'parts that lie over each other: refused, in plain words')
}
console.log('Excel’s value or dash’s')
{
  const kept = { v: 31, xlsxF: '=ROW(Sales[@Qty])', xlsxV: 31, hereF: '=ROW(Sales[@Qty])', hereV: 29, bold: true }
  const say = fromExcel(kept as Any)!.why
  eq([say.includes('31'), say.includes('29'), /does not change/.test(say), /Right-click/.test(say)], [true, true, true, true], `the tip says both results, which one is shown, and what to do (${say})`)
  eq(fromExcel({ v: 5, xlsxF: '=NOPE(A1)', xlsxV: 5 })!.why, 'The value Excel calculated. dash does not work this formula out, so it does not change: =NOPE(A1)', 'only where dash has no answer does it say so')
  const st = new Store(book()) as Any
  st.commit({ op: 'setCanvasCells', sheet: 's', cells: { E1: { ...kept, hereF: '=A3+26' }, E2: { v: 9 } } })
  const s = st.doc.sheets[0]
  eq(switchable(s, Object.keys(s.cells)), ['E1'], 'one cell can be switched')
  st.commit(switchPatch(s, ['E1', 'E2']))
  const c = st.doc.sheets[0].cells.E1
  eq([c.f, c.bold, 'hereF' in c, 'v' in c, recalcWorkbook(workbookSources(st.doc)).get('s')!.values.get(cellKey(0, 4))], ['=A3+26', true, false, false, 29], 'then dash calculates it, and its look stays')
  eq(/Excel had 31/.test(fromExcel(c)!.why), true, 'and it says what Excel had')
  const d = new Store({ ...book(), sheets: [{ id: 't', name: 'T', kind: 'table', rids: [[1, 3]], nextRid: 4, steps: [], columns: [{ id: 'n', name: 'N', type: 'number' }], data: { n: { enc: 'raw', v: [10, 31, 30] } }, cells: { 'n:2': { xlsxF: '=ROW(X[@Q])', hereF: '=1+28', hereV: 29 } } }] }) as Any
  d.commit(switchPatch(d.doc.sheets[0], ['n:2']))
  eq(fromExcel(d.doc.sheets[0].cells['n:2'])!.why, 'Excel had 31 here.', 'in a dataset too, where Excel’s value is the column’s')
  eq([fromExcel({ v: 1, xlsxF: '=1', xlsxV: 1, hereF: '=2', hereV: JSON.parse('{"toString":1}') } as Any)!.why.includes('dash ?'), fromExcel({ v: '{dash} {formula}', xlsxF: '=1', xlsxV: '{dash} {formula}', hereF: '=2', hereV: 5 } as Any)!.why.startsWith('Excel calculated {dash} {formula} here, dash 5')], [true, true], 'what a file says there cannot stop the sheet, nor change the sentence')
  st.undo()
  eq([st.doc.sheets[0].cells.E1.v, canSwitch(st.doc.sheets[0].cells.E1)], [31, true], 'undo brings Excel’s value back')
  eq([canSwitch({ ...kept, v: 7 } as Any), fromExcel({ ...kept, v: 7 } as Any)], [false, null], 'a cell typed over since is nobody’s but its author’s')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
