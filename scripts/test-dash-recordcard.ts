#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash RECORD CARD rig — the field → editor mapping, and that the card
// writes EXACTLY what the grid's own cell editor writes.
//
//   node scripts/test-dash-recordcard.ts        (Node ≥ 23.6 strips types natively)
//
// WHY THE SECOND HALF EXISTS. A record card is a second door into every cell of
// a dataset, and a second door is where this codebase keeps finding a second set
// of rules: "1,200" read one way in the grid and another in a side panel, a
// `reject` rule enforced in one and not the other, a cell formula that survives
// being typed over in one place. So the card does not get a write path: it
// commits through `datasetWrite`, the function the grid's editor commits
// through, and this rig types the same text into BOTH doors on two copies of
// one workbook and requires byte-identical documents, the same refusal sentence,
// and one undo step per field. The browser half (test-dash-recordcard-browser.mjs)
// proves the card is reachable and drives the same path from real keys.

import { registerHooks } from 'node:module'
registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

const { installDom } = await import('./lib/dash-dom.ts')
const dom = installDom()
const { parseDoc } = await import('../dash/src/model.ts')
const { Store } = await import('../dash/src/store.ts')
const { Grid, datasetWrite } = await import('../dash/src/grid.ts')
const { violationOf, columnRule } = await import('../dash/src/datavalid.ts')
const {
  fieldEditor, choiceOptions, recordFields, recordComments, stepRow, pickableDate, inputKind,
} = await import('../dash/src/recordcard.ts')

let checks = 0, failures = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const FIXTURE = JSON.stringify({
  format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId: 'd', title: 't',
  sheets: [{
    id: 's1', name: 'S', kind: 'table', rids: [[1, 3]], nextRid: 4,
    columns: [
      { id: 'name', name: 'Name', type: 'text' },
      { id: 'qty', name: 'Qty', type: 'number' },
      { id: 'amt', name: 'Amount', type: 'money', format: '£#,##0' },
      { id: 'pct', name: 'Prob', type: 'percent', format: '0%' },
      { id: 'when', name: 'When', type: 'date' },
      { id: 'done', name: 'Done', type: 'bool' },
      { id: 'tier', name: 'Tier', type: 'enum' },
      { id: 'stage', name: 'Stage', type: 'text', validate: { kind: 'list', list: ['Won', 'Open', 'Lost'], on: 'warn' } },
      { id: 'cap', name: 'Cap', type: 'number', validate: { kind: 'number', op: 'between', min: 0, max: 10, on: 'reject' } },
      { id: 'tot', name: 'Total', type: 'money', formula: 'qty * amt' },
      { id: 'secret', name: 'Secret', type: 'text', hidden: true },
    ],
    data: {
      name: { enc: 'raw', v: ['a', 'b', 'c'] },
      qty: { enc: 'raw', v: [1, 2, 3] },
      amt: { enc: 'raw', v: [1000, 2000, 3000] },
      pct: { enc: 'raw', v: [0.5, 0.25, 1] },
      when: { enc: 'raw', v: ['2026-01-02', '2 Jan', null] },
      done: { enc: 'raw', v: [true, false, null] },
      tier: { enc: 'dict', dict: ['B', 'A'], idx: [0, 1, 0] },
      stage: { enc: 'raw', v: ['Won', 'Open', 'Lost'] },
      cap: { enc: 'raw', v: [1, 2, 3] },
      secret: { enc: 'raw', v: ['x', 'y', 'z'] },
    },
    cells: { 'qty:2': { f: '=1+1' }, 'cap:1': { f: '=1+1' }, 'when:1': { f: '="2027-05-05"' } },
    comments: [
      { id: 'c1', anchor: { kind: 'cell', col: 'name', rid: 2 }, author: 'P', at: '2026-01-01T00:00:00Z', text: 'on row 2' },
      { id: 'c2', anchor: { kind: 'cell', col: 'qty', rid: 3 }, author: 'P', at: '2026-01-01T00:00:00Z', text: 'on row 3' },
      { id: 'c3', anchor: { kind: 'column', col: 'qty' }, author: 'P', at: '2026-01-01T00:00:00Z', text: 'column' },
      { id: 'c4', anchor: { kind: 'row-from-the-future', rid: 2 }, author: 'P', at: '2026-01-01T00:00:00Z', text: 'unknown' },
    ],
    steps: [],
  }],
})
const load = () => {
  const r = parseDoc(FIXTURE)
  if (!r.ok) throw new Error('fixture did not parse')
  return r.doc
}

console.log('field → editor')
{
  const s = load().sheets[0] as never as { columns: Array<{ id: string }> }
  const ed = Object.fromEntries(s.columns.map((c) => [c.id, fieldEditor(c as never)]))
  ok(ed.name === 'text', 'text → text')
  ok(ed.qty === 'number' && ed.amt === 'number' && ed.pct === 'number', 'number, money and percent → number (the column format prints them)')
  ok(ed.when === 'date', 'date → date')
  ok(ed.done === 'bool', 'bool → checkbox')
  ok(ed.tier === 'choice', 'enum (Category) → choice')
  ok(ed.stage === 'choice', 'a list validation rule makes a text column a choice, as the grid draws its arrow')
  ok(ed.cap === 'number', 'a number rule leaves a number a number')
  ok(ed.tot === 'computed', 'a formula column → computed (read-only)')
  ok(ed.secret === 'text', 'a hidden column still gets its editor')
}

console.log('\nwhat the card shows for one record')
{
  const doc = load()
  const s = doc.sheets[0] as never
  const computed = new Map<string, unknown[]>([['tot', [1000, 4000, 9000]]])
  const f = recordFields(s, 2, computed)
  ok(f.length === 11, `every column, hidden included (${f.length})`)
  const by = (id: string) => f.find((x) => x.col.id === id)!
  ok(by('secret').hidden && !by('name').hidden, 'the hidden column is marked hidden, and only it')
  ok(by('tot').value === 4000 && by('tot').shown.includes('4,000'), `the computed value is read from the computed vector and printed (${by('tot').shown})`)
  ok(by('qty').entered === '=1+1', `a cell formula shows its SOURCE, as the grid's editor does (${by('qty').entered})`)
  ok(by('amt').shown === '£2,000', `money prints through the column format (${by('amt').shown})`)
  ok(by('pct').entered === '25%', `percent is shown in its entered form (${by('pct').entered})`)
  ok(by('when').entered === '2 Jan' && !pickableDate(by('when').value) && pickableDate('2026-01-02') && pickableDate(null),
    'a non-ISO date is not forced into a date picker; an ISO one or a blank is')
  ok(recordFields(s, 99).length === 0, 'a rid that is gone shows nothing')
  ok(JSON.stringify(choiceOptions(s, by('tier').col)) === '["A","B"]', 'an enum offers the values already in the column')
  ok(JSON.stringify(choiceOptions(s, by('stage').col)) === '["Won","Open","Lost"]', 'a list rule offers its list, in its order')
  const cm = recordComments(s, 2).map((c) => c.id)
  ok(JSON.stringify(cm) === '["c1"]', `the record's comments are the cell threads on its rid, nothing else (${cm})`)
}

console.log('\na cell with its OWN formula shows what the grid shows')
{
  // Review finding: the card read the STORED value of a formula cell, so a
  // number field's note printed the stale value and a date field got the
  // `=…` source pushed into a native date input, which renders it blank.
  const doc = load()
  dom.doc.body.children = []
  const host = dom.doc.createElement('div')
  dom.doc.body.appendChild(host)
  const store = new Store(doc)
  const grid = new Grid({ el: host as never, store, sheetId: 's1' })
  const scroll = host.querySelector('.dg-scroll')!
  scroll.clientHeight = 600; scroll.clientWidth = 1400
  grid.setSheet('s1')
  const s = store.doc.sheets[0] as never as { columns: Array<{ id: string; hidden?: boolean }> }
  const f = recordFields(s as never, 1, grid.computed as never, (r: number, c: string) => grid.cellFormulaValueAt(r, c))
  const by = (id: string) => f.find((x) => x.col.id === id)!
  const vis = s.columns.filter((c) => !c.hidden)
  const gridValue = (colId: string): unknown => { grid.sel.moveTo(0, vis.findIndex((c) => c.id === colId)); return grid.cursorValue() }
  ok(by('cap').formula && by('cap').entered === '=1+1', 'the field is marked a formula and edits its source')
  ok(by('cap').value === 2 && gridValue('cap') === 2, `its value is the formula's RESULT, the grid's (${String(by('cap').value)}), not the stored 1`)
  ok(by('cap').shown === '2', `and the printed note is the result (${by('cap').shown})`)
  ok(by('when').value === '2027-05-05' && gridValue('when') === '2027-05-05', `a date formula's value is its result (${String(by('when').value)})`)
  ok(inputKind(by('when')) === 'text', 'a date cell with a formula is a TEXT input, so its `=…` source is not dropped by a date picker')
  ok(inputKind(by('name')) === 'text' && inputKind({ editor: 'date', formula: false, value: '2026-01-02' }) === 'date'
    && inputKind({ editor: 'date', formula: false, value: '2 Jan' }) === 'text', 'a plain ISO date still gets the picker; a non-ISO one does not')
  ok(!by('name').formula && !by('amt').formula, 'a plain cell is not marked a formula')
  ok(grid.cellFormulaValueAt(1, 'name') === undefined && grid.cellFormulaValueAt(99, 'cap') === undefined,
    'cellFormulaValueAt is undefined off a formula and off the sheet')
}

console.log('\nprevious / next walk the VISIBLE rows')
{
  ok(stepRow(0, 1, 3) === 1 && stepRow(2, 1, 3) === -1 && stepRow(0, -1, 3) === -1 && stepRow(1, -1, 3) === 0,
    'one step within the view, and nothing past either end')
  ok(stepRow(1, 1, 2) === -1, 'a filtered view stops at its own last row')
}

console.log('\nthe card writes exactly what the grid editor writes')
{
  // Door 1: the grid's real cell editor, through dash-dom.
  const gridDoc = load()
  dom.doc.body.children = []
  const host = dom.doc.createElement('div')
  dom.doc.body.appendChild(host)
  const gStore = new Store(gridDoc)
  const grid = new Grid({ el: host as never, store: gStore, sheetId: 's1' })
  const scroll = host.querySelector('.dg-scroll')!
  scroll.clientHeight = 600; scroll.clientWidth = 1400
  grid.setSheet('s1')
  const visible = (gridDoc.sheets[0] as never as { columns: Array<{ id: string; hidden?: boolean }> }).columns.filter((c) => !c.hidden)
  const typeGrid = (row: number, colId: string, text: string): string | null => {
    grid.sel.moveTo(row, visible.findIndex((c) => c.id === colId))
    if (!grid.typeInto(text[0])) return 'no editor'
    const cell = host.querySelector('.dg-editing') as unknown as { textContent: string; onkeydown: (e: unknown) => void; title?: string } | null
    if (!cell) return 'no editor'
    cell.textContent = text
    cell.onkeydown({ key: 'Enter', shiftKey: false, preventDefault() {}, stopPropagation() {} })
    const still = host.querySelector('.dg-editing') as unknown as { title?: string; onkeydown: (e: unknown) => void } | null
    if (still) {
      const why = still.title ?? ''
      still.onkeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
      return why
    }
    return null
  }
  // Door 2: the card's commit — `datasetWrite` then runEdit + endRun.
  const cardDoc = load()
  const cStore = new Store(cardDoc)
  const typeCard = (rid: number, colId: string, text: string): string | null => {
    const s = cStore.doc.sheets[0] as never as { columns: Array<{ id: string }> }
    const w = datasetWrite(s as never, s.columns.find((c) => c.id === colId) as never, rid, text)
    if ('refused' in w) return w.refused
    cStore.runEdit(w.key, w.patches)
    cStore.endRun()
    return null
  }
  const ENTRIES: Array<[number, string, string]> = [
    [0, 'amt', '£1,234.50'], [1, 'pct', '15%'], [0, 'qty', '12abc'], [2, 'done', 'yes'],
    [0, 'name', '=1+2'], [1, 'qty', '7'], [2, 'when', '2026-12-21'], [1, 'stage', 'Maybe'],
    [0, 'tier', 'C'], [2, 'amt', ''],
  ]
  for (const [row, col, text] of ENTRIES) {
    const a = typeGrid(row, col, text)
    const b = typeCard(row + 1, col, text)
    ok(a === null && b === null, `"${text}" into ${col} is accepted by both doors`)
  }
  const strip = (d: unknown) => JSON.stringify((d as { sheets: unknown[] }).sheets)
  ok(strip(gStore.doc) === strip(cStore.doc), 'after ten entries the two workbooks are identical, byte for byte')
  const s = cStore.doc.sheets[0] as never as { data: Record<string, { v: unknown[] }>; cells?: Record<string, unknown> }
  ok(s.data.amt.v[0] === 1234.5 && s.data.pct.v[1] === 0.15 && s.data.qty.v[0] === '12abc',
    'the coercion is the grid\'s: £1,234.50 → 1234.5, 15% → 0.15, and 12abc kept as typed rather than read as 12')
  ok(s.cells?.['qty:2'] === undefined, 'typing over a cell formula removed it, in both')

  // the refusal: the same sentence from both doors, and nothing written
  const before = strip(cStore.doc)
  const a = typeGrid(0, 'cap', '50')
  const b = typeCard(1, 'cap', '50')
  const rule = columnRule((cStore.doc.sheets[0] as never as { columns: Array<{ id: string }> }).columns.find((c) => c.id === 'cap') as never)
  ok(typeof b === 'string' && b === violationOf(rule!, 50), `the card refuses with the rule's own sentence ("${b}")`)
  ok(a !== null && a.includes(b ?? '\u0000'), `the grid's editor refuses with the same sentence ("${a}")`)
  ok(strip(cStore.doc) === before, 'a refused entry writes nothing')
  ok(typeCard(1, 'cap', '=99') === null, 'a formula is not checked against the rule, in either door (a formula is not a value)')

  // undo: one step per field edit. Compared with keys SORTED: undo restores a
  // removed cell override at the end of the map, which is the same document.
  const canon = (v: unknown): unknown => Array.isArray(v) ? v.map(canon)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])]))
      : v
  const u0 = JSON.stringify(canon(cStore.doc.sheets))
  typeCard(1, 'qty', '40')
  typeCard(1, 'name', 'zed')
  cStore.undo()
  const after1 = cStore.doc.sheets[0] as never as { data: Record<string, { v: unknown[] }> }
  ok(after1.data.name.v[0] === 'a', `one undo takes back the last field edit (${after1.data.name.v[0]})`)
  ok(after1.data.qty.v[0] === 40, '…and only that one')
  cStore.undo()
  ok(JSON.stringify(canon(cStore.doc.sheets)) === u0, 'a second undo takes back the field before it')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
