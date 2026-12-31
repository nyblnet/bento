#!/usr/bin/env node
// Linked records, lookups and rollups — the Airtable layer's relational half.
//
//   node scripts/test-dash-links.ts
//
// docs/dash-unified.md. Orders link to Clients; Clients carry the derived
// mirror; lookups and rollups read across. Edits are applied with the store's
// own `applyPatch`, so "both sides agree" is checked from storage, not from
// the patch list.

import { applyPatch } from '../dash/src/store.ts'
import { parseDoc } from '../dash/src/model.ts'
import { derivedVectors, linkRids, ridsIn, setLinkPatches, fold, computedColumns } from '../dash/src/links.ts'
import { previewMarkup } from '../dash/src/preview.ts'
import { formatValue } from '../dash/src/format.ts'
import { Store, readCell, setColumnType } from '../dash/src/store.ts'
import { kindPatches, parseDuration, formatDuration, safeHref, optionsIn, optionSlot, ratingClick, mirrorsOf, gateKindWrites, derivedFor } from '../dash/src/kinds.ts'
import type { DashDoc, TableSheet } from '../dash/src/model.ts'
import { registerHooks } from 'node:module'

// print.ts and find.ts import their stylesheets, which node cannot load
registerHooks({
  load(url, context, next) {
    return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context)
  },
})
const { collectViews } = await import('../dash/src/print.ts')
const { csvOf } = await import('../dash/src/csvout.ts')
const { exportXlsx } = await import('../dash/src/xlsx.ts')
const { readZip } = await import('../kernel/src/convert/zip.ts')
const { buildTarget } = await import('../dash/src/find.ts')

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const J = JSON.stringify

function workbook(): DashDoc {
  return {
    format: 'bento/dash', version: 1, docId: 'd', title: 't',
    sheets: [
      {
        id: 'clients', name: 'Clients', kind: 'table', rids: [[1, 3]], nextRid: 4, steps: [],
        columns: [
          { id: 'name', name: 'Name', type: 'text' },
          { id: 'email', name: 'Email', type: 'text', kind: 'email' },
          { id: 'orders', name: 'Orders', type: 'text', kind: 'link', inverseOf: { table: 'orders', col: 'client' } },
          { id: 'spent', name: 'Spent', type: 'number', kind: 'rollup', via: 'orders', field: 'amount', agg: 'sum' },
          { id: 'n', name: 'Order count', type: 'number', kind: 'rollup', via: 'orders', field: 'item', agg: 'counta' },
          { id: 'items', name: 'Items', type: 'text', kind: 'lookup', via: 'orders', field: 'item' },
          { id: 'big', name: 'Doubled spend', type: 'number', kind: 'rollup', via: 'orders', field: 'double', agg: 'sum' },
        ],
        data: {
          name: { enc: 'raw', v: ['Ada', 'Bo', 'Cy'] },
          email: { enc: 'raw', v: ['ada@x.io', 'bo@x.io', 'cy@x.io'] },
        },
      },
      {
        id: 'orders', name: 'Orders', kind: 'table', rids: [[10, 4]], nextRid: 14, steps: [],
        columns: [
          { id: 'item', name: 'Item', type: 'text' },
          { id: 'amount', name: 'Amount', type: 'money' },
          { id: 'client', name: 'Client', type: 'text', kind: 'link', to: 'clients' },
          { id: 'mail', name: 'Client email', type: 'text', kind: 'lookup', via: 'client', field: 'email' },
          { id: 'double', name: 'Double', type: 'number', formula: 'Amount * 2' },
        ],
        data: {
          item: { enc: 'raw', v: ['Tea', 'Cake', 'Jam', 'Pie'] },
          amount: { enc: 'raw', v: [3, 5, 7, 11] },
          // Tea→Ada, Cake→Ada+Bo, Jam→Bo, Pie→nobody
          client: { enc: 'raw', v: [[1], [1, 2], [2], null] },
          double: { enc: 'raw', v: [null, null, null, null] },
        },
      },
    ],
  } as unknown as DashDoc
}
const sheet = (d: DashDoc, id: string) => d.sheets.find((s) => s.id === id) as TableSheet
const col = (t: TableSheet, id: string) => t.columns.find((c) => c.id === id)!
const vec = (d: DashDoc, t: string, c: string) => derivedVectors(d, sheet(d, t)).vectors.get(c)

console.log('\nstored link cells')
ok(J(ridsIn([2, 2, '3', 0, -1, 'x'])) === '[2,3]', 'rids are de-duplicated; junk, zero and negatives are dropped')
ok(J(ridsIn(5)) === '[5]' && J(ridsIn(null)) === '[]', 'a lone rid and an empty cell both read as lists')

console.log('\nthe owner side reads storage; the mirror is DERIVED')
{
  const d = workbook()
  ok(J(linkRids(d, sheet(d, 'orders'), col(sheet(d, 'orders'), 'client'))) === '[[1],[1,2],[2],[]]', 'Orders.Client is what is stored')
  ok(J(linkRids(d, sheet(d, 'clients'), col(sheet(d, 'clients'), 'orders'))) === '[[10,11],[11,12],[]]',
    'Clients.Orders lists the orders pointing at each client, in order-row order — Cy has none')
  ok(!('orders' in (sheet(d, 'clients').data as object)), 'and the mirror has no stored data at all')
  ok(J(vec(d, 'orders', 'client')) === '["Ada","Ada, Bo","Bo",null]', 'a link displays as the linked rows\' names')
  ok(J(vec(d, 'clients', 'orders')) === '["Tea, Cake","Cake, Jam",null]', 'so does its mirror')
}

console.log('\nlookups and rollups read across the link')
{
  const d = workbook()
  ok(J(vec(d, 'orders', 'mail')) === '["ada@x.io","ada@x.io, bo@x.io","bo@x.io",null]', 'lookup: each order\'s client email(s)')
  ok(J(vec(d, 'clients', 'spent')) === '[8,12,0]', 'rollup sum through the MIRROR: Ada 3+5, Bo 5+7, Cy nothing → 0')
  ok(J(vec(d, 'clients', 'n')) === '[2,2,0]', 'rollup counta counts linked non-empty values')
  ok(J(vec(d, 'clients', 'items')) === '["Tea, Cake","Cake, Jam",null]', 'lookup through the mirror')
  ok(J(vec(d, 'clients', 'big')) === '[16,24,0]', 'a rollup over a CALCULATED column folds its computed values (Amount × 2)')
  ok(formatValue(vec(d, 'clients', 'spent')![0], { type: 'number', kind: 'rollup' }) === '8', 'a rollup formats as its number')
}

console.log('\nfold matches Airtable\'s aggregates')
for (const [agg, want] of [['sum', 6], ['avg', 2], ['min', 1], ['max', 3], ['count', 3], ['counta', 4], ['concat', '1, 2, 3, x'], ['and', true], ['or', true]] as const) {
  ok(J(fold(agg, [1, 2, 3, 'x', null])) === J(want), `${agg} over [1,2,3,"x",null] = ${J(want)}`)
}

console.log('\nwhat cannot be computed is reported, not guessed')
{
  const d = workbook()
  const c = sheet(d, 'clients')
  c.columns.push({ id: 'bad1', name: 'B1', type: 'text', kind: 'lookup', via: 'email', field: 'item' })
  c.columns.push({ id: 'bad2', name: 'B2', type: 'number', kind: 'rollup', via: 'orders', field: 'nope', agg: 'sum' })
  sheet(d, 'orders').columns.push({ id: 'bad3', name: 'B3', type: 'text', kind: 'link', to: 'gone' })
  const p1 = derivedVectors(d, c).problems.map((p) => `${p.col}:${p.code}`)
  const p2 = derivedVectors(d, sheet(d, 'orders')).problems.map((p) => `${p.col}:${p.code}`)
  ok(p1.includes('bad1:via-not-link') && p1.includes('bad2:no-field'), `lookup via a non-link, rollup of a missing field (got ${J(p1)})`)
  ok(p2.includes('bad3:no-target'), 'a link to a table that does not exist')
  ok(!p1.some((p) => p.startsWith('spent')), 'CONTROL: the good columns report nothing')
}

console.log('\na lookup chain that reads itself is a cycle, not a hang')
{
  const d = workbook()
  sheet(d, 'orders').columns.push({ id: 'loop', name: 'Loop', type: 'text', kind: 'lookup', via: 'client', field: 'loopback' })
  sheet(d, 'clients').columns.push({ id: 'loopback', name: 'Loopback', type: 'text', kind: 'lookup', via: 'orders', field: 'loop' })
  const r = derivedVectors(d, sheet(d, 'orders'))
  ok(r.problems.some((p) => p.col === 'loop' && p.code === 'cycle'), 'reported as a cycle')
}

console.log('\nediting either side writes the ONE stored side, and both sides agree')
{
  const d = workbook()
  const orders = sheet(d, 'orders'), clients = sheet(d, 'clients')
  // From the owner: Pie (rid 13) → Cy (rid 3)
  for (const p of setLinkPatches(d, orders, col(orders, 'client'), 13, [3])) applyPatch(d, p)
  ok(J(linkRids(d, clients, col(clients, 'orders'))[2]) === '[13]', 'set on the owner: Cy\'s mirror now lists Pie')
  // From the mirror: Ada (rid 1) now has only Jam (12) — drop Tea and Cake, add Jam
  const patches = setLinkPatches(d, clients, col(clients, 'orders'), 1, [12])
  ok(patches.every((p) => (p as { sheet: string }).sheet === 'orders'), 'an edit on the mirror is written to the OWNER table only')
  for (const p of patches) applyPatch(d, p)
  ok(J(linkRids(d, orders, col(orders, 'client'))) === '[null,[2],[2,1],[3]]'.replace('null', '[]'),
    `stored: Tea has nobody, Cake keeps Bo, Jam gains Ada, Pie keeps Cy (got ${J(linkRids(d, orders, col(orders, 'client')))})`)
  ok(J(linkRids(d, clients, col(clients, 'orders'))) === '[[12],[11,12],[13]]', 'and the mirror reads the same truth back')
}

console.log('\nthe file round-trips: list cells and the new column fields survive parse')
{
  const r = parseDoc(JSON.stringify(workbook()))
  ok(r.ok, 'parses')
  const d = (r as { doc: DashDoc }).doc
  ok(J((sheet(d, 'orders').data as Record<string, { v: unknown[] }>).client.v) === '[[1],[1,2],[2],null]', 'array cells kept as written')
  ok(J(col(sheet(d, 'clients'), 'orders').inverseOf) === '{"table":"orders","col":"client"}' && col(sheet(d, 'clients'), 'spent').agg === 'sum',
    'inverseOf, via, field and agg kept')
}

console.log('\ndurations: typed as a clock, stored as seconds, shown as h:mm:ss')
for (const [typed, want] of [['1:30:15', 5415], ['1:30', 5400], ['0:00:07', 7], ['90', 5400], ['1.5h', 5400], ['1h 30m', 5400], ['45s', 45], ['-0:30', -1800], ['', null], ['abc', null], ['1:75', null]] as const) {
  ok(parseDuration(typed) === want, `${J(typed)} → ${J(want)} (got ${J(parseDuration(typed))})`)
}
ok(formatDuration(5415) === '1:30:15' && formatDuration(-7) === '-0:00:07' && formatDuration(360000) === '100:00:00', 'formatDuration: h:mm:ss, hours unbounded, sign kept')

console.log('\nlinks out of a cell: only http(s), mailto and tel')
for (const [kind, v, want] of [
  ['url', 'javascript:alert(1)', null], ['url', 'JavaScript:alert(1)', null], ['url', ' javascript:alert(1)', null],
  ['url', 'java\tscript:alert(1)', null], ['url', 'data:text/html,<b>x</b>', null], ['url', 'vbscript:x', null],
  ['url', 'file:///etc/passwd', null], ['url', 'mailto:a@b.c', null],
  ['url', 'https://example.com/a?b=1', 'https://example.com/a?b=1'], ['url', 'http://x.io', 'http://x.io/'],
  ['url', 'example.com/path', 'https://example.com/path'], ['url', 'not a url', null],
  ['email', 'ada@x.io', 'mailto:ada@x.io'], ['email', 'ada@x.io?bcc=evil@y.z', null], ['email', 'javascript:a@b.c', null],
  ['phone', '+44 (20) 7946-0018', 'tel:+442079460018'], ['phone', 'javascript:1', null], ['phone', '12', null],
  ['text', 'https://example.com', null], ['url', 42, null],
] as const) {
  ok(safeHref(kind, v) === want, `${kind} ${J(v)} → ${J(want)} (got ${J(safeHref(kind, v))})`)
}

console.log('\nmulti-select cells and their fixed palette')
ok(J(optionsIn(['a', 'b', 'a', '', 3])) === '["a","b","3"]' && J(optionsIn('x, y')) === '["x","y"]' && J(optionsIn(null)) === '[]',
  'a list, a comma string (a dictionary column) and nothing all read as options')
ok(optionSlot({ options: ['a', 'b'] }, 'b') === 1 && optionSlot({ options: ['a'] }, 'zz') === -1 && optionSlot({ options: Array.from({ length: 10 }, (_, i) => `o${i}`) }, 'o9') === 1,
  'a chip colour is the option\'s index into the fixed palette, wrapping; unknown options get none')
ok(ratingClick(3, 4) === 4 && ratingClick(4, 4) === null, 'a star click sets the rating; clicking the lit top star clears it')

console.log('\nturning a column into a kind is ONE undoable step')
{
  const d = workbook()
  const orders = sheet(d, 'orders')
  orders.columns.push({ id: 'who', name: 'Who', type: 'text' })
  ;(orders.data as Record<string, unknown>).who = { enc: 'dict', dict: ['Ada', 'Ada, Bo', 'nobody'], idx: [0, 1, 2, null] }
  const store = new Store(d)
  const before = JSON.stringify(store.doc.sheets)   // `modified` moves on every commit, by design
  store.commit(kindPatches(store.doc, orders, col(orders, 'who'), 'link', { to: 'clients' }))
  const who = col(sheet(store.doc, 'orders'), 'who')
  ok(who.kind === 'link' && who.to === 'clients', 'the column is a link to Clients')
  ok(J(linkRids(store.doc, sheet(store.doc, 'orders'), who)) === '[[1],[1,2],[],[]]',
    `names were matched to the target's primary field; an unknown name links nothing (got ${J(linkRids(store.doc, sheet(store.doc, 'orders'), who))})`)
  const m = mirrorsOf(store.doc, sheet(store.doc, 'orders'), 'who')
  ok(m.length === 1 && m[0].sheet.id === 'clients' && !(m[0].col.id in sheet(store.doc, 'clients').data), 'a mirror was added to Clients, storing nothing')
  ok(J(linkRids(store.doc, sheet(store.doc, 'clients'), m[0].col)) === '[[10,11],[11],[]]', 'and it reads the backlinks')
  store.undo()
  ok(JSON.stringify(store.doc.sheets) === before, 'one undo restores the column, its values and removes the mirror, byte for byte')
  store.redo()
  // and back to a plain column: the NAMES are what is left, and the mirror goes
  store.commit(kindPatches(store.doc, sheet(store.doc, 'orders'), col(sheet(store.doc, 'orders'), 'who'), null))
  const o2 = sheet(store.doc, 'orders')
  const plain = col(o2, 'who')
  ok(plain.kind === undefined && plain.to === undefined, 'clearing the kind removes kind and to')
  ok(J([0, 1, 2, 3].map((r) => readCell(o2.data.who, r))) === '["Ada","Ada, Bo","nobody",null]', 'the cells keep the names the reader saw, as text, and the text that was no record')
  ok(mirrorsOf(store.doc, o2, 'who').length === 0, 'and the mirror is gone')
}
{
  const d = workbook()
  const clients = sheet(d, 'clients')
  // a rollup made from a column that HAD values: they are cleared, not hidden
  clients.columns.push({ id: 'old', name: 'Old', type: 'text' })
  ;(clients.data as Record<string, unknown>).old = { enc: 'raw', v: ['x', 'y', 'z'] }
  const store = new Store(d)
  store.commit(kindPatches(store.doc, clients, col(clients, 'old'), 'rollup', { via: 'orders', field: 'amount', agg: 'max' }))
  const c2 = sheet(store.doc, 'clients')
  ok(col(c2, 'old').type === 'number' && col(c2, 'old').agg === 'max', 'a rollup is number-based with its settings')
  ok(J([0, 1, 2].map((r) => readCell(c2.data.old, r))) === '[null,null,null]', 'values a derived kind would hide are cleared (undo brings them back)')
  ok(J(derivedVectors(store.doc, c2).vectors.get('old')) === '[5,7,null]', 'and it computes: Ada max(3,5), Bo max(5,7), Cy none')
}
{
  const d = workbook()
  const clients = sheet(d, 'clients')
  // a Rating over words is REFUSED by the base-type change, never zeroed
  let threw = ''
  try { for (const p of kindPatches(d, clients, col(clients, 'name'), 'rating')) applyPatch(d, p) } catch (e) { threw = String(e) }
  ok(threw.includes('cannot be read as Number'), `a Rating over names is refused (${threw.slice(0, 80)})`)
  const d2 = workbook()
  const c2 = sheet(d2, 'clients')
  ;(c2.data as Record<string, unknown>).name = { enc: 'raw', v: ['red, blue', 'blue', null] }
  for (const p of kindPatches(d2, c2, col(c2, 'name'), 'multi')) applyPatch(d2, p)
  ok(J(col(c2, 'name').options) === '["red","blue"]' && J(readCell(c2.data.name, 0)) === '["red","blue"]',
    'Multiple select splits comma text into options and collects the choices')
}


console.log('\nthe write gate: paste, Delete and the formula bar reach a kind column in its shape')
{
  const told: string[] = []
  const gated = (): Store => {
    const st = new Store(workbook())
    st.beforePatch((ps) => gateKindWrites(st.doc, ps, undefined, { text: (n) => told.push(`text ${n}`), out: (n) => told.push(`out ${n}`), held: (n) => told.push(`held ${n}`) }))
    return st
  }
  const st = gated()
  const o = () => sheet(st.doc, 'orders')
  // what a copied link cell puts on the clipboard is its names
  st.commit({ op: 'setCells', sheet: 'orders', col: 'client', rids: [13], v: ['Ada, Bo'] })
  ok(J(ridsIn(readCell(o().data.client, 3))) === '[1,2]', 'pasting "Ada, Bo" into a link cell links Ada and Bo (copy and paste round-trips)')
  st.commit({ op: 'setCells', sheet: 'orders', col: 'client', rids: [13], v: ['bo, Nobody'] })
  ok(readCell(o().data.client, 3) === 'bo, Nobody' && J(told) === '["text 1"]', `a paste with a name that is no record stays the text it is, and it is said: ${J(told)}`)
  st.commit({ op: 'setCells', sheet: 'orders', col: 'client', rids: [13], v: ['bo, ADA'] })
  ok(J(readCell(o().data.client, 3)) === '[2,1]', 'names match case-insensitively')
  st.commit({ op: 'setCells', sheet: 'clients', col: 'name', rids: [3], v: ['Ada'] })
  st.commit({ op: 'setCells', sheet: 'orders', col: 'client', rids: [13, 12], v: ['Ada', 'Bo'] })
  ok(readCell(o().data.client, 3) === 'Ada' && J(readCell(o().data.client, 2)) === '[2]' && told.length === 2, 'nor is one of two records called Ada picked')
  const was = J(o().data.client)
  st.commit({ op: 'setCells', sheet: 'clients', col: 'orders', rids: [2], v: ['Tea, Nothing'] })
  ok(J(o().data.client) === was && told.at(-1) === 'out 1', 'on the other side of the link, which holds nothing itself, such a paste changes nothing and says so')
  st.commit({ op: 'setCells', sheet: 'clients', col: 'orders', rids: [2], v: ['Tea, Pie'] })
  ok(readCell(o().data.client, 3) === 'Ada' && told.at(-1) === 'held 1', 'and a link from there to a cell that holds such a text is not made, and that is said')
  st.undo()
  st.commit({ op: 'setCells', sheet: 'clients', col: 'name', rids: [3], v: ['Cy'] })
  st.commit({ op: 'setCells', sheet: 'orders', col: 'client', rids: [13], v: [[3, 99]] })
  ok(J(readCell(o().data.client, 3)) === '[3]', 'a rid list keeps only records that exist')
  st.commit({ op: 'setCells', sheet: 'orders', col: 'client', rids: [13], v: [null] })
  ok(readCell(o().data.client, 3) === null, 'Delete empties a link cell')
  st.undo()
  ok(J(readCell(o().data.client, 3)) === '[3]', 'and undo restores it')
  // the mirror stores nothing: a paste there writes the owner rows
  st.commit({ op: 'setCells', sheet: 'clients', col: 'orders', rids: [3, 1], v: ['Pie, Tea', null] })
  ok(J(linkRids(st.doc, sheet(st.doc, 'clients'), col(sheet(st.doc, 'clients'), 'orders'))) === '[[],[11,12],[10,13]]',
    'a paste over two mirror cells rewrites the owner rows: Cy gains Tea and Pie, Ada loses hers')
  ok(J(readCell(o().data.client, 0)) === '[3]' && !sheet(st.doc, 'clients').data.orders, 'the owner holds the links; the mirror still stores nothing')
  // derived kinds take no writes
  let dropped = 0
  const st2 = new Store(workbook())
  st2.beforePatch((ps) => gateKindWrites(st2.doc, ps, (n) => { dropped += n }))
  st2.commit({ op: 'setCells', sheet: 'clients', col: 'spent', rids: [1], v: [42] })
  ok(!sheet(st2.doc, 'clients').data.spent && dropped === 1, 'a value typed over a rollup is refused and reported, so nothing hides under it')
  // rating and duration take their shape
  const st3 = new Store(workbook())
  st3.beforePatch((ps) => gateKindWrites(st3.doc, ps))
  const c3 = sheet(st3.doc, 'clients')
  c3.columns.push({ id: 'stars', name: 'Stars', type: 'number', kind: 'rating', max: 5 }, { id: 'time', name: 'Time', type: 'number', kind: 'duration' })
  ;(c3.data as Record<string, unknown>).stars = { enc: 'raw', v: [null, null, null] }
  ;(c3.data as Record<string, unknown>).time = { enc: 'raw', v: [null, null, null] }
  st3.commit([{ op: 'setCells', sheet: 'clients', col: 'stars', rids: [1, 2, 3], v: [9, 2.6, 0] },
    { op: 'setCells', sheet: 'clients', col: 'time', rids: [1, 2], v: ['1:30:00', 90] }])
  ok(J([0, 1, 2].map((r) => readCell(c3.data.stars, r))) === '[5,3,null]', 'a pasted rating is clamped to 1..max, rounded, 0 is empty')
  ok(J([0, 1].map((r) => readCell(c3.data.time, r))) === '[5400,90]', 'a pasted duration is parsed from h:mm:ss')
  // a kind change carries its own conversion, untouched by the gate
  st3.commit(kindPatches(st3.doc, sheet(st3.doc, 'orders'), col(sheet(st3.doc, 'orders'), 'client'), null))
  ok(readCell(sheet(st3.doc, 'orders').data.client, 1) === 'Ada, Bo', 'leaving a link still writes its names as text')
}

console.log('\na kind column keeps its base type')
{
  const st = new Store(workbook())
  let said = ''
  ok(!setColumnType(st, 'orders', 'client', 'number', (m) => { said = m }) && col(sheet(st.doc, 'orders'), 'client').type === 'text' && said !== '',
    'Number over a link is refused with a reason; the rid lists are untouched')
  ok(J(readCell(sheet(st.doc, 'orders').data.client, 1)) === '[1,2]', 'the link [1,2] did not become 1.2')
}

console.log('\nformulas, charts and pivots read lookups and rollups as shown')
{
  const d = workbook()
  sheet(d, 'clients').columns.push({ id: 'twice', name: 'Twice', type: 'number', formula: 'Spent * 2' })
  const m = computedColumns(d, sheet(d, 'clients'))
  ok(J(m.get('twice')) === '[16,24,0]', `a formula over a rollup reads the rollup (Ada 8, Bo 12): ${J(m.get('twice'))}`)
  ok(J(m.get('spent')) === '[8,12,0]', 'and the rollup itself is in the same map')
  // a rollup over a target formula that reads the target's own lookup
  sheet(d, 'orders').columns.push({ id: 'tag', name: 'Tag', type: 'text', formula: 'Item & "@" & [Client email]' })
  sheet(d, 'clients').columns.push({ id: 'tags', name: 'Tags', type: 'text', kind: 'lookup', via: 'orders', field: 'tag' })
  ok(vec(d, 'clients', 'tags')?.[0] === 'Tea@ada@x.io, Cake@ada@x.io, bo@x.io',
    `a lookup of a formula that reads a lookup resolves across both tables: ${J(vec(d, 'clients', 'tags')?.[0])}`)
}

console.log('\na sheet that is NOT on screen prints, searches and previews as shown')
{
  const st = new Store(workbook())
  const views = collectViews(st, 'workbook', null)
  const of = (id: string) => views.find((v) => v.sheet.id === id)!.computed
  ok(J(of('orders')?.get('client')) === '["Ada","Ada, Bo","Bo",""]' || J(of('orders')?.get('client')) === '["Ada","Ada, Bo","Bo",null]',
    `printing the whole workbook prints linked names: ${J(of('orders')?.get('client'))}`)
  ok(J(of('clients')?.get('spent')) === '[8,12,0]', `and its rollups: ${J(of('clients')?.get('spent'))}`)
  const tgt = buildTarget(st.doc, sheet(st.doc, 'orders'), null)
  ok(tgt.valueAt('client', 1) === 'Ada, Bo' && tgt.valueAt('mail', 0) === 'ada@x.io',
    `Find over all sheets matches the names, not the ids: ${J([tgt.valueAt('client', 1), tgt.valueAt('mail', 0)])}`)
  const csv = csvOf(st.doc, sheet(st.doc, 'orders')).split('\r\n')
  ok(csv[2] === 'Cake,5,"Ada, Bo","ada@x.io, bo@x.io",10', `CSV writes names, lookups and formulas, not ids: ${csv[2]}`)
  const files = await readZip((await exportXlsx(st.doc, { store: true })).bytes)
  const all = [...files].filter(([k]) => /sharedStrings|worksheets/.test(k)).map(([, b]) => new TextDecoder().decode(b)).join('')
  ok(all.includes('Ada, Bo') && !all.includes('1,2<') && /<v>12<\/v>/.test(all), 'and .xlsx the names and rollups, for a sheet that is not on screen')
  const d = workbook()
  d.sheets.reverse()
  const html = previewMarkup(d) ?? ''
  ok(html.includes('>Ada, Bo<') && html.includes('>ada@x.io<') && !html.includes('>1,2<'), 'the version preview draws them too')
}

console.log('\nderived values are memoised by document revision')
{
  const st = new Store(workbook())
  const a = derivedFor(st, sheet(st.doc, 'clients'))
  ok(a !== null && derivedFor(st, sheet(st.doc, 'clients')) === a, 'a second paint at the same revision reuses the answer (a scroll recomputes nothing)')
  st.commit({ op: 'setCells', sheet: 'orders', col: 'amount', rids: [10], v: [100] })
  const b = derivedFor(st, sheet(st.doc, 'clients'))
  ok(b !== a && J(b!.vectors.get('spent')) === '[105,12,0]', 'an edit anywhere in the workbook recomputes it once')
  ok(derivedFor(st, sheet(st.doc, 'orders'))!.links.get('client')!.length === 4, 'link rids are cached per column too')
}

console.log('\ntext in a link column, as a colleague may have written it while somebody made it one')
{
  const st = new Store(workbook()), o = sheet(st.doc, 'orders'), c = sheet(st.doc, 'clients')
  const names = (t: TableSheet) => (t.data[t.columns[0].id] as { v: unknown[] }).v
  const put = (v: unknown) => { (o.data as any).client = { enc: 'raw', v: [v, null, null, null] } }
  const shown = () => J([derivedVectors(st.doc, sheet(st.doc, 'orders')).vectors.get('client')![0], linkRids(st.doc, sheet(st.doc, 'orders'), o.columns.find((x) => x.id === 'client')!)[0].length])
  ;(c.data as any)[c.columns[0].id] = { enc: 'raw', v: ['Ada', 'Bo', 'Cy'] }
  put('bo, Ada'); ok(shown() === '["Bo, Ada",2]', `names are looked up as the cell is shown: ${shown()}`)
  put('Ada, Zed'); ok(shown() === '["Ada, Zed",0]', `one that no record has: the text stays to be seen, and links to nothing: ${shown()}`)
  names(c)[1] = 'Ada'
  put('Ada'); ok(shown() === '["Ada",0]', `two records of that name: nothing is picked, the text is shown: ${shown()}`)
  ok(csvOf(st.doc, sheet(st.doc, 'orders')).split('\r\n')[1].includes('Ada'), 'and CSV writes it too')
  names(c)[1] = 'Ada, Bo'
  put('Ada, Bo'); ok(shown() === '["Ada, Bo",1]', `a record whose name has a comma in it: ${shown()}`)
  put('2'); ok(shown() === '["2",0]', `a number that somebody wrote is a name, not the second record: ${shown()}`)
  put('Zed'); const mirror = c.columns.find((x) => x.inverseOf)!
  const before = J(o.data.client)
  for (const p of setLinkPatches(st.doc, c, mirror, c.rids[0][0], [o.rids[0][0]])) applyPatch(st.doc, p)
  ok(J(o.data.client) === before, 'a link made from the other table does not write over such a text')
  st.commit(kindPatches(st.doc, sheet(st.doc, 'orders'), sheet(st.doc, 'orders').columns.find((x) => x.id === 'client')!, null))
  ok(readCell(sheet(st.doc, 'orders').data.client, 0) === 'Zed', 'and it is still there when the column is made plain')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
