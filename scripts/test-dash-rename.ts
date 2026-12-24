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
{
  const [a, b] = people(); name(a, 's', 'Other'); swap(a, b); const r = await importXlsx((await exportXlsx(copy(b.store.doc))).bytes, { layout: 'auto', names: true, idPrefix: 'x' }), d = { ...page(), sheets: r.sheets, names: r.names }
  const at = (n: string): Any => r.sheets.find((s: Any) => s.name === n).id, all = recalcWorkbook(workbookSources(d)), v = (id: string, r0: number, c: number): Any => all.get(id).values.get(cellKey(r0, c)) ?? r.sheets.find((s: Any) => s.id === id).cells[`${'ABCDE'[c]}${r0 + 1}`].v
  ok(r.sheets.map((s: Any) => s.name).join('|') === 'Other (2)|Other|X' && [0, 1, 2, 3, 4, 5].map((i) => v(at('X'), i, 0)).join(' ') + ` ${v(at('Other'), 0, 4)}` === NUMS, 'a taken name, through an .xlsx file and back', [r.sheets.map((s: Any) => s.name), r.names, r.sheets[2].cells])
}

console.log(`\n${failures ? `FAILED ${failures} of ${checks}` : `ok: ${checks}`} checks`)
process.exit(failures ? 1 : 0)
