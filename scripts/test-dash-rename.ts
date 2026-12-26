#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A name changes and no number does. A tab, a dataset or a column gets another name (one that is taken,
// one that needs quotes, two that change places), alone and while a colleague works, and every formula,
// defined name, rule and chart goes on reading what it read.
//
//   node scripts/test-dash-rename.ts
import { Person, copy, type Any } from './lib/dash-people.ts'
const { renameSheetPatches } = await import('../dash/src/tabs.ts') as Any
const { recalc } = await import('../dash/src/formula.ts') as Any
const { deleteColumn } = await import('../dash/src/rowcol.ts') as Any
const { convertToRange } = await import('../dash/src/tableize.ts') as Any
const p0 = (p: Any): string => heads(p)
const { runSteps } = await import('../dash/src/steps.ts') as Any
const { evaluateRules, cfNamedCols } = await import('../dash/src/condfmt.ts') as Any
const { runSql, sqlRows } = await import('../dash/src/sql.ts') as Any
const { recalcWorkbook, workbookSources, cellKey } = await import('../dash/src/cellformula.ts') as Any
const { importXlsx, exportXlsx } = await import('../dash/src/xlsx.ts') as Any
let checks = 0, failures = 0
const ok = (cond: boolean, msg: string, more?: unknown): void => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok   ' : 'FAIL '} ${msg}${cond || more === undefined ? '' : `\n        ${typeof more === 'string' ? more : JSON.stringify(more)}`}`) }

const page = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', names: { tot: { ref: 'S!B2:B4' }, one: { ref: 'Other!B4' } }, sheets: [
  { id: 's', name: 'S', kind: 'canvas', cells: { B2: { v: 1 }, B3: { v: 2 }, B4: { v: 150 } } },
  { id: 'o', name: 'Other', kind: 'canvas', cells: { B4: { v: 7 }, E1: { f: '=S!B4' } } },
  { id: 'x', name: 'X', kind: 'canvas', cells: { A1: { f: '=S!B4' }, A2: { f: '=SUM(tot)' }, A3: { f: '=Other!B4' }, A4: { f: '=S!B4-Other!B4' }, A5: { f: '=SUM(S!B2:S!B4)' }, A6: { f: '=one' } },
    validations: [{ ref: 'C1', rule: { kind: 'custom', formula: '=S!B4>100' } }, { ref: 'C2', rule: { kind: 'list', formula: '=S!B2:B4' } }],
    'chartData:c': { on: 's', series: [{ values: { r0: 1, c0: 1, r1: 3, c1: 1 } }] } },
] })
const people = (n = 2, d = page): Any[] => ['ann', 'bob', 'cat'].slice(0, n).map((k) => new Person(k, d()))
const swap = (...ps: Any[]): void => { const m = ps.map((p) => p.mail()); ps.forEach((p, i) => m.forEach((x, j) => { if (i !== j) p.hear(x) })) }
const name = (p: Any, id: string, n: string): void => p.c(renameSheetPatches(p.store.doc, p.sh(id), n))
const val = (p: Any, k: string, id = 'x'): Any => { const v = recalcWorkbook(workbookSources(p.store.doc)).get(id)?.values.get(cellKey(Number(k.slice(1)) - 1, k.charCodeAt(0) - 65)); return v?.code ?? v }
const f = (p: Any, k: string, id = 'x'): string => p.sh(id).cells[k].f
const nums = (p: Any): string => ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'].map((k) => val(p, k)).join(' ') + ` ${val(p, 'E1', 'o')}`
const NUMS = '150 153 7 143 153 7 150'
const tabs = (p: Any): string => p.store.doc.sheets.map((s: Any) => s.name).join('|')
const right = (ps: Any[], want: string, msg: string): void => ok(ps.every((p) => nums(p) === NUMS && tabs(p) === want && !p.refusedN), msg, ps.map((p) => [p.name, tabs(p), nums(p), f(p, 'A1'), p.store.doc.names, p.refusedN]))

console.log('A tab')
{
  const [a, b] = people(); name(a, 's', 'Other'); const n = a.mail(); b.hear(n)
  ok(n.length === 1 && n[0].op === 'set' && n[0].k === 'name', 'a rename sends the name and nothing else', n)
  right([a, b], 'Other (2)|Other|X', 'a name that is taken: "Other (2)", and every number is what it was')
  ok(b.sh('x').validations[0].rule.formula === "='Other (2)'!B4>100" && b.sh('x').validations[1].rule.formula === "='Other (2)'!B2:B4" && b.store.doc.names.tot.ref === "'Other (2)'!B2:B4" && b.sh('x')['chartData:c'].on === 's', '…in the rules, the defined names and the chart too', [b.sh('x').validations, b.store.doc.names])
  const file = copy(a.store.doc); right([a.reopen('ann2'), new Person('dan', file)], 'Other (2)|Other|X', '…after saving and opening again, with what is known of it and without')
  name(a, 's', 'Third'); swap(a, b); right([a, b], 'Third|Other|X', '…after a second rename')
  name(b, 's', 'X'); swap(a, b); right([a, b], 'X (2)|Other|X', '…and one to another taken name')
  a.store.undo(); swap(a, b); ok(a.refusedN === 1, 'Ann’s undo, when Bob has named it since, is refused')
  a.refusedN = 0; b.store.undo(); swap(a, b); right([a, b], 'Third|Other|X', 'Bob takes his back')
}
{
  const [a, b] = people(); name(a, 's', 'Other'); swap(a, b); a.store.undo(); swap(a, b); right([a, b], 'S|Other|X', 'a taken name, undone'); a.store.redo(); swap(a, b); right([a, b], 'Other (2)|Other|X', '…and redone')
}
{
  const [a, b] = people(); name(a, 's', 'Other'); name(a, 'o', 'Free'); swap(a, b); right([a, b], 'Other (2)|Free|X', 'the one that had the name first gets another: “Other (2)” stays what it is')
  a.store.undo(); swap(a, b); right([a, b], 'Other (2)|Other|X', '…that undone, all is as it was'); a.store.undo(); swap(a, b); right([a, b], 'S|Other|X', '…and the first one too')
}
for (const flip of [false, true]) {
  const [a, b, c] = people(3), [p, q] = flip ? [b, a] : [a, b]; name(p, 's', 'New'); name(q, 'o', 'New'); swap(a, b, c)
  const l = tabs(a); ok(l === 'New|New (2)|X' || l === 'New (2)|New|X', 'two people give two tabs one name at the same moment', l); right([a, b, c], l, '…and no number is another')
  a.store.undo(); swap(a, b, c); const m = tabs(a); right([a, b, c], m, `…Ann takes hers back (${m})`)
}
{
  const [a, b] = people(); name(a, 's', 'Tmp'); name(a, 'o', 'S'); name(a, 's', 'Other'); swap(a, b); right([a, b], 'Other|S|X', 'two tabs change names')
  for (let i = 0; i < 3; i++) a.store.undo(); swap(a, b); right([a, b], 'S|Other|X', '…and back, by undo')
}
{
  const [a, b] = people(); name(a, 's', 'New'); b.c({ op: 'setCanvasCells', sheet: 'x', cells: { D1: { f: '=S!B4+1' } } }); swap(a, b)
  ok([a, b].every((p) => f(p, 'D1') === '=New!B4+1' && val(p, 'D1') === 151), 'a formula with the old name, sent while the tab is renamed', [a, b].map((p) => f(p, 'D1')))
  b.c({ op: 'setCanvasCells', sheet: 'x', cells: { D2: { f: '=New!B4+2' } } }); swap(a, b); ok([a, b].every((p) => val(p, 'D2') === 152), '…one with the new name, after it')
  const [c, d] = people(); d.c({ op: 'setCanvasCells', sheet: 'x', cells: { D1: { f: '=New!B4+1' } } }); name(c, 's', 'New'); swap(c, d); c.c({ op: 'setCanvasCells', sheet: 'x', cells: { E1: { v: 1 } } }); swap(c, d)
  ok([c, d].every((p) => f(p, 'D1') === '=New!B4+1' && val(p, 'D1') === 151), '…one with the new name before its writer hears of it', [c, d].map((p) => [f(p, 'D1'), val(p, 'D1')]))
}
{
  const [a, b] = people(), put = (k: string, x: string): void => b.c({ op: 'setCanvasCells', sheet: 'x', cells: { [k]: { f: x } } }); b.sync.types(true); name(a, 's', 'New'); swap(a, b); put('D1', '=S!B4+New!B4'); swap(a, b)
  ok([a, b].every((p) => f(p, 'D1') === '=New!B4+New!B4' && val(p, 'D1') === 300), 'somebody is typing a formula while a colleague renames the tab: the old name and the new one both mean it', [a, b].map((p) => f(p, 'D1')))
  name(a, 'o', 'S'); swap(a, b); put('D2', '=S!B4+1'); swap(a, b); ok([a, b].every((p) => f(p, 'D2') === '=New!B4+1' && val(p, 'D2') === 151), '…also when another tab is called that by now', [a, b].map((p) => f(p, 'D2')))
  b.sync.types(false); put('D3', '=S!B4+1'); swap(a, b); ok([a, b].every((p) => f(p, 'D3') === '=S!B4+1' && val(p, 'D3') === 8), '…and typed afterwards it is that other tab', [a, b].map((p) => f(p, 'D3')))
}
{
  const [a, b] = people(); name(a, 's', 'New'); swap(a, b); name(b, 'o', 'Costs'); swap(a, b); a.store.undo(); swap(a, b); right([a, b], 'S|Costs|X', 'a rename taken back after a colleague renamed another tab')
  name(b, 's', 'Costs'); swap(a, b); b.store.undo(); swap(a, b); right([a, b], 'S|Costs|X', '…and one to that name, taken back')
}
{
  const [a, b] = people(); a.c({ op: 'setDocProps', props: { names: { ...a.store.doc.names, n: { ref: 'S!A1' } } } }); swap(a, b); name(b, 's', 'New'); swap(a, b); a.store.undo(); swap(a, b)
  ok(!a.refusedN && [a, b].every((p) => !p.store.doc.names.n && nums(p) === NUMS), 'a defined name made, the tab renamed by a colleague: the name can be taken back', [a.refusedN, a.store.doc.names])
  const [c, d] = people(); name(c, 's', 'New'); swap(c, d); d.c({ op: 'shiftCanvas', sheet: 'x', axis: 'row', at: 0, count: -1 }); swap(c, d); c.store.undo(); swap(c, d)
  ok(!c.refusedN && [c, d].every((p) => p.sh('s').name === 'S' && f(p, 'A1') === '=SUM(tot)' && f(p, 'A2') === '=Other!B4' && f(p, 'A3') === '=S!B4-Other!B4'), 'a tab renamed, a colleague deletes a row with a formula about it: the rename can be taken back', [c.refusedN, c.sh('x').cells])
}
for (const n of ['Q3 deals', "It's", '2025', 'a-b', 'A1', 'Übersicht', 'TRUE', 'R1C1', 'x!y', '"q"', 'S (2)', '日本']) {
  const [a, b] = people(); name(a, 's', n); swap(a, b); const t = tabs(a); right([a, b], `${n}|Other|X`, `named ${n}`)
  name(b, 'o', n.toUpperCase()); swap(a, b); ok([a, b].every((p) => nums(p) === NUMS), '…and the other one so too, in capitals', [tabs(a), t, f(a, 'A4'), nums(a), nums(b)])
  a.store.undo(); swap(a, b); ok([a, b].every((p) => nums(p) === NUMS), '…the first taken back', [tabs(a), f(a, 'A4'), nums(a)])
}
console.log('A dataset and its columns')
const data = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', names: { q: { ref: 'Sales[Qty]' }, rate: { v: 3 } }, sheets: [
  { id: 'x', name: 'X', kind: 'canvas', cells: { A1: { f: '=SUM(Sales[Price])' }, A2: { f: '=SUM(Sales[[Price]:[Qty]])' }, A3: { f: '=SUM(q)' }, A4: { f: '=SUM(Sales[Total])' }, A5: { f: '=SUM(Costs[Price])' }, A6: { f: '=Sales!B2' }, A7: { f: '=SUM(sales[qty])-Sales!C1' } },
    validations: [{ ref: 'C1', rule: { kind: 'custom', formula: '=SUM(Sales[Price])>1' } }] },
  { id: 't', name: 'Sales', kind: 'table', rids: [[1, 3]], nextRid: 4, steps: [], columns: [{ id: 'k', name: 'Item', type: 'text' }, { id: 'c1', name: 'Price', type: 'number' }, { id: 'c2', name: 'Qty', type: 'number' }, { id: 'c3', name: 'Total', type: 'number', formula: 'Price*[Qty]' }, { id: 'c4', name: 'Note', type: 'number' }],
    data: { k: { enc: 'raw', v: ['a', 'b', 'c'] }, c1: { enc: 'raw', v: [2, 3, 5] }, c2: { enc: 'raw', v: [10, 20, 30] }, c4: { enc: 'raw', v: [0, 0, 0] } }, cells: { 'c4:1': { f: '=SUM(Sales[Price])' }, 'c4:2': { f: '=Price+Qty*rate' }, 'c4:3': { f: '=Sales[@Price]+LET(z,2,z*Qty)' } },
    condfmt: { c1: [{ kind: 'formula', expr: 'value > [Qty]', style: { bold: true } }] } },
  { id: 'u', name: 'Costs', kind: 'table', rids: [[1, 2]], nextRid: 3, steps: [], columns: [{ id: 'c1', name: 'Price', type: 'number' }], data: { c1: { enc: 'raw', v: [100, 200] } } },
  { id: 'w', name: 'Cheap', kind: 'table', from: 't', rids: [[1, 1]], nextRid: 2, steps: [{ op: 'import', from: 't', at: '' }, { op: 'filter', where: 'Price < 4' }, { op: 'derive', col: 'd', name: 'Twice', expr: 'Price * 2' }, { op: 'filter', where: 'Twice > Qty' }], columns: [], data: {} } ] })
const TNUMS = '10 70 60 230 300 3 50 | 10 32 25 | 20 60 150'
const tnums = (p: Any): string => { const all = recalcWorkbook(workbookSources(p.store.doc)), v = (id: string, r: number, c: number): Any => { const x = all.get(id)?.values.get(cellKey(r, c)); return x?.code ?? x }
  return [0, 1, 2, 3, 4, 5, 6].map((r) => v('x', r, 0)).join(' ') + ' | ' + [0, 1, 2].map((r) => v('t', r, p.sh('t').columns.findIndex((c: Any) => c.id === 'c4'))).join(' ') + ' | ' + (recalc(p.sh('t')).values.get('c3') ?? []).map((x: Any) => x?.code ?? x).join(' ') }
const column = (p: Any, c: string, n: string, id = 't'): void => p.c({ op: 'setColumn', sheet: id, col: c, patch: { name: n } })
const heads = (p: Any): string => p.sh('t').columns.map((c: Any) => c.name).join('|')
const texts = (p: Any): Any => [Object.values(p.sh('x').cells).map((c: Any) => c.f), p.sh('t').columns[3].formula, Object.values(p.sh('t').cells).map((c: Any) => c.f), p.store.doc.names.q?.ref, p.sh('x').validations[0].rule.formula, p.sh('t').condfmt.c1[0].expr, p.sh('w').steps.flatMap((s: Any) => s.where ?? s.expr ?? [])]
const still = (ps: Any[], want: string, msg: string): void => { const t0 = JSON.stringify(texts(ps[0])); ok(ps.every((p) => tnums(p) === TNUMS && heads(p) === want && !p.refusedN && JSON.stringify(texts(p)) === t0), msg, ps.map((p) => [p.name, heads(p), tnums(p), p.refusedN, texts(p)])) }
{
  const [a, b] = people(2, data), H = 'Item|Price|Qty|Total|Note'; still([a, b], H, 'as it is')
  column(a, 'c1', 'Cost'); const m = a.mail(); b.hear(m); ok(m.length === 1, 'a renamed column sends the name and nothing else', m); still([a, b], 'Item|Cost|Qty|Total|Note', 'a column gets another name')
  ok(JSON.stringify(texts(b)) === JSON.stringify([['=SUM(Sales[Cost])', '=SUM(Sales[[Cost]:[Qty]])', '=SUM(q)', '=SUM(Sales[Total])', '=SUM(Costs[Price])', '=Sales!B2', '=SUM(Sales[Qty])-Sales!C1'], 'Cost*Qty', ['=SUM(Sales[Cost])', '=Cost+Qty*rate', '=Sales[@Cost]+LET(z,2,z*Qty)'], 'Sales[Qty]', '=SUM(Sales[Cost])>1', 'value > Qty', ['Cost < 4', 'Cost * 2', 'Twice > Qty']]), '…in every place that says it', texts(b))
  column(b, 'c1', 'Qty'); swap(a, b); still([a, b], 'Item|Qty2|Qty|Total|Note', 'a name that is taken: "Qty2"'); column(a, 'c2', 'Rate'); swap(a, b); still([a, b], 'Item|Qty2|Rate2|Total|Note', 'the name of a constant that its formulas use')
  still([a.reopen('ann2'), new Person('dan', copy(a.store.doc))], 'Item|Qty2|Rate2|Total|Note', '…after saving and opening again')
a.store.undo(); b.store.undo(); swap(a, b); still([a, b], 'Item|Cost|Qty|Total|Note', 'both taken back'); a.store.redo(); swap(a, b); still([a, b], 'Item|Cost|Rate2|Total|Note', '…and one of them done again')
}
{
  const [a, b, c] = people(3, data); column(a, 'c1', 'z9'); column(a, 'c2', 'Price'); column(a, 'c1', 'Qty'); swap(a, b, c); still([a, b, c], 'Item|Qty|Price|Total|Note', 'two columns change names: no number is another')
  column(a, 'c1', 'Same'); column(b, 'c2', 'Same'); swap(a, b, c); still([a, b, c], 'Item|Same|Same|Total|Note', 'two people give two columns one name at the same moment'); const d = new Person('dan', data()); d.merge(b); still([a, d], heads(a), '…and one who joins has the same')
  c.c({ op: 'reorderColumns', sheet: 't', order: ['c2', 'k', 'c1', 'c3', 'c4'] }); swap(a, b, c); const mv = [a, b, c].map((p) => p.sh('t').columns[3].formula); ok(new Set(mv).size === 1 && [a, b, c].every((p) => (recalc(p.sh('t')).values.get('c3') as Any).join(' ') === '20 60 150'), '…and moving one before the other changes nothing', mv)
}
for (const n of ['Unit price', "Price '26", 'Price [USD]', 'Q3', 'TRUE', '2025', 'Preis €', '値段', 'a@b', '#1', 'x,y:z', 'z', 'value', 'c2', 'SUM', 'It\'s', ']x', '[x', "x'", '@x', '#Totals', 'a]:[b', "'["]) {
  const [a, b] = people(2, data); column(a, 'c1', n); swap(a, b); still([a, b], `Item|${n}|Qty|Total|Note`, `a column named ${n}`)
  const file = new Person('dan', copy(b.store.doc)); column(file, 'c1', 'Price'); still([file], 'Item|Price|Qty|Total|Note', '…opened again, and named as before'); a.store.undo(); swap(a, b); still([a, b], 'Item|Price|Qty|Total|Note', '…taken back')
}
for (const n of ['Umsatz', 'Q3 deals', "It's", 'Sales 2', 'Costs', 'T1', '2025', 'a[b]']) {
  const [a, b] = people(2, data); name(a, 't', n); swap(a, b); still([a, b], 'Item|Price|Qty|Total|Note', `a dataset named ${n}`); ok(tabs(b) === `X|${n === 'Costs' ? 'Costs (2)' : n}|Costs|Cheap`, '…is called that', tabs(b))
  const file = new Person('dan', copy(b.store.doc)); name(file, 't', 'Sales'); still([file], 'Item|Price|Qty|Total|Note', '…opened again, and named as before'); a.store.undo(); swap(a, b); still([a, b], 'Item|Price|Qty|Total|Note', '…taken back')
}
{
  const [a, b] = people(2, data); name(a, 't', 'Tmp'); name(a, 'u', 'Sales'); name(a, 't', 'Costs'); swap(a, b); still([a, b], 'Item|Price|Qty|Total|Note', 'two datasets change names: no number is another'); a.store.undo(); a.store.undo(); a.store.undo(); swap(a, b); still([a, b], 'Item|Price|Qty|Total|Note', '…and back')
}
{
  const [a, b] = people(2, data); column(a, 'c1', 'Cost'); name(a, 't', 'New'); b.c([{ op: 'setCanvasCells', sheet: 'x', cells: { D1: { f: '=SUM(Sales[Price])+1' } } }]); b.c({ op: 'setOverrides', sheet: 't', keys: ['c2:1'], v: [{ f: '=Price*5' }] }); b.c({ op: 'setColumn', sheet: 't', col: 'c4', patch: { formula: '[Price]*2' } }); swap(a, b)
  ok([a, b].every((p) => p.sh('x').cells.D1.f === '=SUM(New[Cost])+1' && p.sh('t').cells['c2:1'].f === '=Cost*5' && p.sh('t').columns[4].formula === 'Cost*2'), 'formulas with the old names, sent while a column and the dataset are renamed', [a, b].map((p) => [p.sh('x').cells.D1, p.sh('t').cells, p.sh('t').columns[4]]))
  const [c, d] = people(2, data); d.sync.types(true); column(c, 'c1', 'Qty'); column(c, 'c2', 'Price'); swap(c, d); d.c({ op: 'setCanvasCells', sheet: 'x', cells: { D1: { f: '=SUM(Sales[Price])+1' } } }); swap(c, d); ok([c, d].every((p) => p.sh('x').cells.D1.f === '=SUM(Sales[Qty2])+1'), '…and typed before and finished after it', [c, d].map((p) => p.sh('x').cells.D1))
}
{
  const [a, b] = people(2, data), t = p0(a); a.c(deleteColumn(a.sh('t'), 'c1')); swap(a, b); const gone = b.sh('x').cells.A1.f; name(b, 't', 'New'); swap(a, b); a.store.undo(); swap(a, b)
  ok(gone === '=SUM(#REF!)' && [a, b].every((p) => p.sh('x').cells.A1.f === '=SUM(New[Price])'), 'a column deleted, the dataset renamed by a colleague, the column back: the formulas have it again', [gone, a.sh('x').cells.A1.f, b.sh('x').cells.A1.f, t]); still([a, b], 'Item|Price|Qty|Total|Note', '…and every number')
  a.c({ op: 'setSheet', id: 't' }); swap(a, b); const off = val(b, 'A1'); b.c({ op: 'setCanvasCells', sheet: 'x', cells: { Z1: { v: 1 } } }); swap(a, b); a.store.undo(); swap(a, b); ok(off === '#REF!', 'a dataset deleted', off); still([a, b], 'Item|Price|Qty|Total|Note', '…and back')
}

{
  const [a, b] = people(); name(a, 's', 'Other'); swap(a, b); const r = await importXlsx((await exportXlsx(copy(b.store.doc))).bytes, { layout: 'auto', names: true, idPrefix: 'x' }), d = { ...page(), sheets: r.sheets, names: r.names }
  const at = (n: string): Any => r.sheets.find((s: Any) => s.name === n).id, all = recalcWorkbook(workbookSources(d)), v = (id: string, r0: number, c: number): Any => all.get(id).values.get(cellKey(r0, c)) ?? r.sheets.find((s: Any) => s.id === id).cells[`${'ABCDE'[c]}${r0 + 1}`].v
  ok(r.sheets.map((s: Any) => s.name).join('|') === 'Other (2)|Other|X' && [0, 1, 2, 3, 4, 5].map((i) => v(at('X'), i, 0)).join(' ') + ` ${v(at('Other'), 0, 4)}` === NUMS, 'a taken name, through an .xlsx file and back', [r.sheets.map((s: Any) => s.name), r.names, r.sheets[2].cells])
}

{
  const f1 = (ps: Any[], get: (p: Any) => Any, want: string, msg: string): void => ok(ps.every((p) => get(p) === want), msg, ps.map(get)), D1 = (p: Any): Any => p.sh('x').cells.A1.f, over = (p: Any): Any => p.sh('t').cells['c4:1']?.f, put = (p: Any, x: string): void => p.c({ op: 'setCanvasCells', sheet: 'x', cells: { A1: { f: x } } })
  { const [a, b] = people(2, data); put(a, '=1'); a.c({ op: 'setColumn', sheet: 't', col: 'c3', patch: { formula: 'Qty' } }); swap(a, b); column(b, 'c1', 'z9'); column(b, 'c2', 'Price'); column(b, 'c1', 'Qty'); name(b, 't', 'New'); swap(a, b); a.store.undo(); a.store.undo(); swap(a, b)
    f1([a, b], D1, '=SUM(New[Qty])', 'a formula written over, columns and the dataset renamed by a colleague, the old formula back: with the names of now'); f1([a, b], (p) => p.sh('t').columns[3].formula, 'Qty*Price', '…of a calculated column too') }
  { const [a, b, c] = people(3, data); c.c(convertToRange(c.store.doc, 't').patches); const m = c.mail(); c.store.undo(); const u = c.mail(); a.hear(m); a.hear(u); column(a, 'c1', 'Cost'); const n = a.mail(); b.hear(m); b.hear(n); b.hear(u); c.hear(n); column(a, 'c2', 'Number'); swap(a, b, c)
    ok(new Set([a, b, c].map(heads)).size === 1, 'a dataset made a spreadsheet and back, a column of it renamed, and somebody hears of that before the “back”', [a, b, c].map(heads)) }
  { const [a, b] = people(2, data); a.c({ op: 'setCanvasCells', sheet: 'x', cells: { Z1: { v: 1 } } }); a.c(convertToRange(a.store.doc, 't').patches); const m = a.mail(); a.store.undo(); for (let i = 0; i < 9; i++) b.c({ op: 'setCanvasCells', sheet: 'x', cells: { Z2: { v: i } } }); column(b, 'c1', 'Cost'); b.c({ op: 'setColumn', sheet: 't', col: 'c3', patch: { formula: 'Cost*Qty+0' } }); b.hear(m); swap(a, b); f1([a, b], (p) => p.sh('t').columns[3].formula, 'Cost*Qty+0', 'a column renamed and a formula written with that name, while the dataset is a spreadsheet and back') }
  { const [a, b] = people(2, data); a.c({ op: 'setSheet', id: 't' }); swap(a, b); const c = new Person('cat', data()); column(c, 'c1', 'Cost'); const m = c.mail(); a.hear(m); b.hear(m); a.store.undo(); swap(a, b); still([a, b], 'Item|Cost|Qty|Total|Note', 'a column renamed by somebody who has not heard that the dataset is deleted, and it is back') }
  { const [a, b, c] = people(3, data); b.c({ op: 'setOverrides', sheet: 't', keys: ['c4:1'], v: [{ f: '=Foo+Qty' }] }); column(a, 'c1', 'Foo'); const m = a.mail(); c.hear(b.mail()); c.hear(m); column(a, 'c1', 'Bar'); const n = a.mail(); c.hear(n); b.hear(m); b.hear(n); b.c({ op: 'setCanvasCells', sheet: 'x', cells: { Z1: { v: 1 } } })
    f1([b, c], over, '=Foo+Qty', 'a word typed as a colleague gives a column that name, and then another: the same for everybody')
    const [d, e] = people(2, data); d.c({ op: 'setOverrides', sheet: 't', keys: ['c4:1'], v: [{ f: '=Foo+Qty' }] }); column(d, 'c1', 'Foo'); column(d, 'c1', 'Bar'); swap(d, e); f1([d, e], over, '=Bar+Qty', '…typed first, then a column is named so: it is that column') }
}
for (const [n, c] of [['Q3 deals', 'Unit price'], ["It's", 'Price [USD]'], ['Costs', 'Qty'], ['2025', '#1']]) {
  const [a, b] = people(2, data); name(a, 't', n); column(b, 'c1', c); swap(a, b); const r = await importXlsx((await exportXlsx({ ...copy(b.store.doc), sheets: b.store.doc.sheets.filter((s: Any) => s.id !== 'w') })).bytes, { layout: 'auto', names: true, idPrefix: 'x' }), d = { ...data(), sheets: r.sheets, names: r.names }
  const x = r.sheets.find((s: Any) => s.name === 'X'), all = recalcWorkbook(workbookSources(d)).get(x.id).values, got = [0, 1, 2, 3, 4, 5, 6].map((i) => { const v = all.get(cellKey(i, 0)) ?? x.cells[`A${i + 1}`].v; return v?.code ?? v }).join(' ')
  ok(got === '10 70 60 230 300 3 50', `a dataset named ${n} with a column named ${c}, through an .xlsx file and back`, [got, r.sheets.map((s: Any) => [s.name, s.kind]), x.cells])
}

console.log('Words that mean something else')
{ // dataset with ids that look like names, as an import makes them
  const own = (n: Any = {}): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', sheets: [
    { id: 'x', name: 'X', kind: 'canvas', cells: { A1: { f: '=SUM(Sales[Price])' }, A2: { f: '=SUM(Sales[Total])' }, A3: { f: '=SUM(Cheap[qty])' } } },
    { id: 't', name: 'Sales', kind: 'table', steps: [], nextRid: 4, rids: [[1, 3]], columns: [{ id: 'price', name: 'Price', type: 'number' }, { id: 'qty', name: 'Qty', type: 'number' }, { id: 'value', name: 'Value', type: 'number' }, { id: 'total', name: 'Total', type: 'number', formula: 'Price*2' }, { id: 'true', name: 'Yes', type: 'number', formula: 'LET(p,Price,Value,2,p*Value)' }],
      data: { price: { enc: 'raw', v: [2, 3, 5] }, qty: { enc: 'raw', v: [10, 20, 30] }, value: { enc: 'raw', v: [9, 1, 1] } }, condfmt: { price: [{ kind: 'formula', expr: 'value > 4', style: { bg: '#ff0000' } }, { kind: 'formula', expr: 'value > Qty', style: { bg: '#00ff00' } }] } },
    { id: 'w', name: 'Cheap', kind: 'table', from: 't', nextRid: 1, rids: [], columns: [], data: {}, steps: [{ op: 'filter', where: '[qty] < 25' }] } ], ...n })
  const see = (p: Any): string => [val(p, 'A1'), val(p, 'A2'), (recalc(p.sh('t')).values.get('true') as Any).join(','), (runSteps(p.sh('t'), p.sh('w').steps, { doc: p.store.doc }).frame.n)].join(' ')
  const cf = (p: Any): string => { const t = p.sh('t'), v = recalc(t).values, at = (c: Any): Any => v.get(c.id) ?? t.data[c.id].v; return evaluateRules(t.condfmt.price, t.data.price.v, cfNamedCols(t, t.condfmt, at)).map((x: Any) => x?.bg ?? '-').join(' ') }
  const [a0] = people(1, own), W = see(a0), C = cf(a0)
  ok(W === '10 20 4,6,10 2', 'as it is', [W, C])
  const same = (ps: Any[], msg: string): void => ok(ps.every((p) => see(p) === W && cf(p) === C) && new Set(ps.map((p) => JSON.stringify([p.sh('t').columns, p.sh('t').condfmt, p.sh('w').steps]))).size === 1, msg, ps.map((p) => [see(p), cf(p), p.sh('t').columns.map((c: Any) => [c.name, c.formula]), p.sh('t').condfmt, p.sh('w').steps]))
  const files = (p: Any): Any => new Person('dan', copy(p.store.doc))
  for (const [n, m] of [['Price [USD]', 'Price'], ['TRUE', 'Price'], ['value', 'Price'], ['p', 'Price'], ['Price [USD]', '#price'], ['Qty2', 'price']]) {
    const [a, b] = people(2, own); column(a, 'price', n); swap(a, b); same([a, b, files(b)], `price is called ${n}`); column(a, 'qty', m); swap(a, b); same([a, b], `…and then qty is called ${m}`); same([files(b)], '…opened again')
    column(b, 'qty', 'Qty'); column(b, 'price', 'Price'); swap(a, b); same([a, b], '…and both as before')
  }
  { const [a, b] = people(2, own); column(a, 'price', 'unit price'); column(a, 'qty', 'price'); swap(a, b); same([a, b, files(a)], 'a filter reads the column that has the name, and not the one with that id') }
  { const [a] = people(1, own); column(a, 'price', 'unit price'); column(a, 'qty', 'price'); column(a, 'value', 'qty'); const q = (x: string): Any => { const r = runSql(x, { doc: a.store.doc }); return r.issues.length ? r.issues : sqlRows(r.frame).map((l: Any) => Object.values(l).join(':')).join(' ') }, g = [q('SELECT "unit price" FROM Sales WHERE "unit price" < 4')]; ok(g[0] === '2 3', 'a query names a column that is called like the id of another', g) }
  { const [a, b] = people(2, own); column(a, 'value', 'Worth'); swap(a, b); same([a, b, files(a)], '`value` in a rule is the column the rule is on, whatever another is called'); ok(b.sh('t').condfmt.price[0].expr === 'value > 4' && b.sh('t').columns[4].formula === 'LET(p,Price,Value,2,p*Value)', '…and LET’s own word stays too', [b.sh('t').condfmt, b.sh('t').columns[4]]) }
  { const [a, b] = people(2, own); a.c({ op: 'setColumn', sheet: 't', col: 'total', patch: { formula: 'value*2' } }); swap(a, b); ok([a, b].every((p) => p.sh('t').columns[3].formula === 'Value*2'), 'a column called Value is written so', b.sh('t').columns[3]) }
  { const [a, b] = people(2, own); column(a, 'value', 'a.b'); swap(a, b); same([a, b], 'a column with a name that LET cannot have') }
  { const [a] = people(1, own); a.c({ op: 'setColumn', sheet: 't', col: 'total', patch: { formula: 'qty*2' } }); column(a, 'qty', 'z9'); column(a, 'price', 'qty'); column(a, 'qty', 'price'); a.c({ op: 'setColumn', sheet: 't', col: 'true', patch: { formula: null } }); a.c(convertToRange(a.store.doc, 't').patches); ok(val(a, 'A1') === 10 && val(a, 'A2') === 120 && val(a, 'D2', 't') === 20, 'two columns change names and the dataset is made a spreadsheet', [val(a, 'A1'), val(a, 'A2'), a.sh('t')]) }
  { const [a] = people(1, () => { const d = own(); d.sheets[1].tableName = 'Table1'; d.sheets[0].cells.A1.f = '=SUM(Table1[Price])'; return d }); a.c(convertToRange(a.store.doc, 't').patches); ok(val(a, 'A1') === 10 && val(a, 'A2') === 20, 'a dataset that Excel called Table1 is made a spreadsheet', [val(a, 'A1'), val(a, 'A2'), a.sh('x').cells]) }
}

{
  { const [a, b] = people(2, data); a.c({ op: 'setColumn', sheet: 't', col: 'c4', patch: { formula: 'LET(p,2,p*Price)' } }); swap(a, b); const v = (p: Any): string => (recalc(p.sh('t')).values.get('c4') as Any).join(' '), was = v(a); column(a, 'c1', 'p'); swap(a, b); ok([a, b].every((p) => v(p) === was), 'a column gets the name that LET calls something else', [was, v(a), v(b), a.sh('t').columns[4]]) }
  { const [a, b] = people(2, data); column(a, 'c1', "x'"); swap(a, b); b.c({ op: 'setCanvasCells', sheet: 'x', cells: { D1: { f: "=SUM(Sales[x'])" } } }); swap(a, b); ok([a, b].every((p) => val(p, 'D1') === 10), 'a name with a quote at its end, typed as it is', [a.sh('x').cells.D1, val(a, 'D1'), val(b, 'D1')]); column(a, 'c1', 'Price'); swap(a, b); ok([a, b].every((p) => p.sh('x').cells.D1.f === '=SUM(Sales[Price])'), '…and it follows', a.sh('x').cells.D1) }
  { const [a, b] = people(2, data); column(a, 'c1', 'Q3'); a.c({ op: 'setColumn', sheet: 't', col: 'c4', patch: { formula: 'Q3*2' } }); swap(a, b); column(b, 'c1', 'Cost'); swap(a, b); ok([a, b].every((p) => p.sh('t').columns[4].formula === 'Cost*2'), 'a column called like a cell, typed bare', a.sh('t').columns[4]) }
  { const [a, b] = people(2, data), run = (p: Any): string => { const f = runSteps(p.sh('t'), p.sh('w').steps, { doc: p.store.doc }).frame; return `${f.n}` }, three = (p: Any): void => p.c({ op: 'setSheetProps', sheet: 'w', props: { steps: [{ op: 'import', from: 't', at: '' }, { op: 'derive', col: 'd', name: 'Twice', expr: 'Price * 8' }, { op: 'filter', where: 'Twice > Qty' }] } }); three(a); swap(a, b); const was = run(a); column(a, 'c4', 'Twice'); swap(a, b); ok([a, b].every((p) => run(p) === was), 'a column gets the name that a query gave to one of its own', [was, run(a), a.sh('w').steps, a.sh('t').columns[4].name]) }
  { const [a, b] = people(2, data); b.sync.types(true); name(a, 't', 'Tmp'); name(a, 'u', 'Sales'); name(a, 't', 'Costs'); swap(a, b); b.c({ op: 'setCanvasCells', sheet: 'x', cells: { D1: { f: '=SUM(Sales[Price])' } } }); swap(a, b); ok([a, b].every((p) => p.sh('x').cells.D1.f === '=SUM(Costs[Price])' && val(p, 'D1') === 10), 'somebody is typing a formula while two datasets change names', [a.sh('x').cells.D1, val(a, 'D1')]) }
  { const [a, b] = people(2, data); a.c([{ op: 'setColumn', sheet: 't', col: 'c1', patch: { name: 'X' } }, { op: 'setColumn', sheet: 't', col: 'c2', patch: { name: 'X' } }]); swap(a, b); still([a, b], 'Item|X|X2|Total|Note', 'two columns get one name in one step') }
  { const [a, b] = people(2, data), cf = (p: Any): string => { const t = p.sh('t'), v = recalc(t).values; return evaluateRules([{ kind: 'formula', expr: t.condfmt.c1[0].expr, style: { bold: true } }], t.data.c1.v, cfNamedCols(t, t.condfmt, (c: Any) => v.get(c.id) ?? t.data[c.id].v)).map((x: Any) => (x?.bold ? 1 : 0)).join('') }; for (const p of [a, b]) p.store.doc.sheets[1].data.c1.v = [2, 30, 5]; const was = cf(a); column(a, 'c1', 'Same'); column(b, 'c2', 'Same'); swap(a, b); ok(was === '010' && [a, b].every((p) => cf(p) === was), 'two columns with one name, and a rule that reads the second', [was, cf(a), cf(b), a.sh('t').condfmt]) }
}
{
  const { undo } = { undo: (p: Any): void => p.store.undo() }
  for (const back of [0, 1, 2]) { const [a, d] = people(2, data); column(a, 'c1', 'z9'); column(a, 'c2', 'Price'); column(a, 'c1', 'Qty'); if (back === 1) { a.c(convertToRange(a.store.doc, 't').patches); undo(a) } if (back === 2) { a.c({ op: 'setSheet', id: 't' }); undo(a) } a.mail(); d.merge(a); still([a, d], heads(a), `somebody with an older file joins after two columns have changed names${['', ', and the dataset was a spreadsheet and is one no more', ', and the dataset was deleted and is back'][back]}`) }
  { const [a, b] = people(2, data); a.c(convertToRange(a.store.doc, 't').patches); swap(a, b); undo(a); swap(a, b); column(b, 'c1', 'Alpha'); b.c({ op: 'setSheetProps', sheet: 't', props: { condfmt: { c1: [{ kind: 'formula', expr: 'value > [Alpha]', style: {} }] } } }); swap(a, b); ok([a, b].every((p) => p.sh('t').condfmt.c1[0].expr === 'value > Alpha'), 'a rule with a new name, on a dataset that was a spreadsheet for a moment', [a, b].map((p) => p.sh('t').condfmt.c1[0].expr)) }
  for (const order of ['naur', 'anur', 'aunr', 'anru', 'nrau', 'aurn']) for (const kind of [0, 1]) { const [a, b, c] = people(3, data); a.c(convertToRange(a.store.doc, 't').patches); const u0 = a.mail(); b.hear(u0); undo(a); const u1 = a.mail(); b.hear(u1); column(b, 'c1', 'Alpha'); const n = b.mail(); b.c(kind ? { op: 'setColumn', sheet: 't', col: 'c4', patch: { formula: '[Alpha]*2' } } : { op: 'setSheetProps', sheet: 't', props: { condfmt: { c1: [{ kind: 'formula', expr: 'value > [Alpha]', style: {} }] } } }); const r = b.mail(); for (const x of order) c.hear({ a: u0, u: u1, n, r }[x]); a.hear(n); a.hear(r); const T = (p: Any): string => (kind ? p.sh('t').columns[4].formula : p.sh('t').condfmt.c1[0].expr); ok([a, b, c].every((p) => T(p) === (kind ? 'Alpha*2' : 'value > Alpha')), `…also for somebody who hears of it all in another order (${order})`, [a, b, c].map(T)) }
}
{
  const alike = (ps: Any[], msg: string): void => { const t = ps.map((p) => JSON.stringify([p.store.doc.sheets, p.store.doc.names])); ok(new Set(t).size === 1, `${msg}: the same text for everybody`, ps.map((p) => p.store.doc.sheets.filter((s: Any) => s.kind === 'table').map((s: Any) => [s.columns.map((c: Any) => c.formula ?? c.name), s.condfmt, s.steps, s.cells]))) }
  const made = (id: string, n: string): Any => ({ id, name: n, kind: 'table', nextRid: 3, rids: [[1, 2]], columns: [{ id: 'a', name: 'Price', type: 'number' }, { id: 'b', name: 'Qty', type: 'number' }, { id: 'c', name: 'Total', type: 'number', formula: '[Price]*[Qty]+SUM(Sales[[Price]])' }], data: { a: { enc: 'raw', v: [1, 2] }, b: { enc: 'raw', v: [3, 4] } }, cells: { 'a:1': { f: '=[Qty]*2' } }, condfmt: { a: [{ kind: 'formula', expr: 'value > [Qty]', style: {} }] }, steps: [] })
  { const [a, b] = people(2, data); a.c({ op: 'setSheet', id: 'm', at: 1, sheet: made('m', 'Sales copy') }); swap(a, b); alike([a, b], 'a dataset put in'); a.store.undo(); swap(a, b); a.store.redo(); swap(a, b); alike([a, b], '…taken back and done again') }
  { const [a, b] = people(2, data); a.c({ op: 'setSheet', id: 'm', at: 1, sheet: { ...made('m', 'Few'), from: 't', steps: [{ op: 'filter', where: '[Qty] < 25' }] } }); swap(a, b); alike([a, b], 'the result of a query') }
  { const [a, b] = people(2, data); a.c({ op: 'reorderColumns', sheet: 't', order: ['c2', 'k', 'c1', 'c3', 'c4'] }); swap(a, b); alike([a, b], 'a column moved') }
  { const [a, b] = people(2, data); a.c({ op: 'addColumn', sheet: 't', column: { id: 'z', name: 'Price', type: 'number', formula: '[Qty]*[Price]' }, at: 0 }); swap(a, b); alike([a, b], 'a second column of a name put in front') ; b.c({ op: 'reorderColumns', sheet: 't', order: ['k', 'c1', 'c2', 'c3', 'c4', 'z'] }); swap(a, b); alike([a, b], '…and moved to the end') }
}

{ // what is written along with something typed, and was there before
  const book = (): Any => ({ ...page(), names: { jan: { ref: 'S!B4' }, feb: { ref: 'Other!B4' } } })
  { const [a, b] = people(2, book); b.sync.types(true); name(a, 's', 'zz'); name(a, 'o', 'S'); name(a, 's', 'Other'); swap(a, b); b.c({ op: 'setDocProps', props: { names: { ...b.store.doc.names, mine: { ref: 'S!B4' } } } }); swap(a, b)
    ok([a, b].every((p) => JSON.stringify(p.store.doc.names) === JSON.stringify({ jan: { ref: 'Other!B4' }, feb: { ref: 'S!B4' }, mine: { ref: 'Other!B4' } })), 'a name defined while two tabs change theirs: the other names stay what they are, and the new one is what was meant', b.store.doc.names) }
  { const [a, b] = people(2, data); a.c({ op: 'setSheetProps', sheet: 't', props: { condfmt: { c1: [{ kind: 'formula', expr: 'Price > 2', style: {} }] } } }); swap(a, b); b.sync.types(true); column(a, 'c1', 'z9'); column(a, 'c2', 'Price'); column(a, 'c1', 'Qty'); swap(a, b); const l = b.sh('t').condfmt; b.c({ op: 'setSheetProps', sheet: 't', props: { condfmt: { ...l, c1: [...l.c1, { kind: 'formula', expr: 'Price > 7', style: {} }], c4: [{ kind: 'formula', expr: 'Price > 9', style: {} }] } } }); swap(a, b)
    ok([a, b].every((p) => JSON.stringify([...p.sh('t').condfmt.c1, ...p.sh('t').condfmt.c4].map((r: Any) => r.expr)) === '["Qty > 2","Qty > 7","Qty > 9"]'), '…and so do the other rules of a dataset', b.sh('t').condfmt) }
  { const [a, b] = people(2, data); b.sync.types(true); b.c({ op: 'setCanvasCells', sheet: 'x', cells: { D1: { v: 1 } } }); column(a, 'c1', 'z9'); column(a, 'c2', 'Price'); column(a, 'c1', 'Qty'); swap(a, b); b.sync.types(true); b.c({ op: 'setCanvasCells', sheet: 'x', cells: { D2: { f: '=SUM(Sales[Price])' } } }); swap(a, b); ok([a, b].every((p) => p.sh('x').cells.D2.f === '=SUM(Sales[Price])'), 'what is typed after something was written goes by the names of then', a.sh('x').cells.D2) }
}
{ // a query says a column by its name before it says one by its id
  const T = (id: string, n: string, cols: Any[]): Any => ({ id, name: n, kind: 'table', rids: [[1, 2]], nextRid: 3, steps: [], columns: cols.map(([i, m, v]) => ({ id: i, name: m, type: typeof v[0] === 'string' ? 'text' : 'number' })), data: Object.fromEntries(cols.map(([i, , v]) => [i, { enc: 'raw', v }])) })
  const d = { ...page(), sheets: [T('t', 'Sales', [['item', 'Item', ['a', 'b']], ['price', 'Qty', [10, 20]], ['qty', 'Price', [2, 3]]]), T('u', 'Rates', [['item', 'Item', ['a', 'b']], ['rate', 'Rate', [100, 1000]]])] }
  for (const [q, want] of [['SELECT Item, Price FROM Sales WHERE Price > 2', 'b 3'], ['SELECT s.Item, s.Price * r.Rate AS v FROM Sales s JOIN Rates r ON s.Item = r.Item', 'a 200|b 3000'], ['SELECT s.Item, SUM(s.Price) AS v FROM Sales s GROUP BY s.Item', 'a 2|b 3'], ['SELECT Item, Qty, Price AS price FROM Sales ORDER BY price DESC', 'b 20 3|a 10 2']]) { const r = runSql(q, { doc: d }), got = r.frame ? sqlRows(r.frame).map((l: Any) => Object.values(l).join(' ')).join('|') : r.issues; ok(got === want, q, got) }
}
{ // a formula in one cell of a dataset that names its columns
  for (const x of ['=Price+1', '=[Price]+SUM(Qty)', '=LET(Price,2,Price)']) { const [a] = people(1, () => { const d = data(); d.sheets[1].cells = { 'c4:2': { f: x } }; d.sheets[0].cells.A1 = { f: '=SUM(Sales[Note])' }; return d }), was = val(a, 'A1'); a.c(convertToRange(a.store.doc, 't').patches); ok(was === val(a, 'A1') && typeof was === 'number', `${x} in a dataset that is made a spreadsheet: the number stays`, [was, val(a, 'A1'), a.sh('t').cells.E3]) }
}

console.log(`\n${failures ? `FAILED ${failures} of ${checks}` : `ok: ${checks}`} checks`)
process.exit(failures ? 1 : 0)
