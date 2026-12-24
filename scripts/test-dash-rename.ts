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
for (const n of ['Unit price', "Price '26", 'Price [USD]', 'Q3', 'TRUE', '2025', 'Preis €', '値段', 'a@b', '#1', 'x,y:z', 'z', 'value', 'c2', 'SUM', 'It\'s']) {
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

console.log(`\n${failures ? `FAILED ${failures} of ${checks}` : `ok: ${checks}`} checks`)
process.exit(failures ? 1 : 0)
