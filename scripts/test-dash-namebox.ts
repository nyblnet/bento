#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash NAMED RANGES UX — the Name Box grammar, Excel's naming rules,
// Create from selection, and rename/delete as patches.
//
//   node scripts/test-dash-namebox.ts
//
// The engine half (substitution, shadowing, #REF!) is test-dash-names.ts. This
// rig holds the half a person touches, and each row is a case a plausible
// implementation gets wrong without anyone noticing:
//
//   CELL-SHAPED NAMES   `R1C1`, `R`, `c`, `RC2` are cells in R1C1 mode, and
//                       Excel refuses all of them; `TAX1` is a cell in A1.
//   ENTER DEFINES       a valid NEW name in the Name Box defines the
//                       selection — but a name that already exists (in any
//                       case) must GO there, never be redefined.
//   RENAME MOVES USES   Excel's Name Manager rewrites every formula that used
//                       the old spelling; text inside quotes, a function name
//                       and a dataset column of the same spelling stay put.
//   DELETE IS #NAME?    deleting a name leaves formulas reading #NAME?, and
//                       undo brings both back.
//   LABELS → NAMES      Create from selection cleans labels Excel's way
//                       (`Net sales` → Net_sales, `2019` → _2019, `Q1` → Q1_).
//   SYNC PER ENTRY      two people defining two names at once both keep theirs.

import { registerHooks } from 'node:module'

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

const N = await import('../dash/src/names.ts')
const { cellKey, recalcWorkbook, workbookSources } = await import('../dash/src/cellformula.ts')
const { applyPatch, Store } = await import('../dash/src/store.ts')
const { DashSync } = await import('../dash/src/sync/crdt.ts')
type DashDoc = import('../dash/src/model.ts').DashDoc
type Patch = import('../dash/src/store.ts').Patch

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
/** Key order is not data: two replicas that learned two names in different
 *  orders hold the same table. */
const sorted = (o: unknown): unknown => (o && typeof o === 'object' && !Array.isArray(o)
  ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, sorted((o as Record<string, unknown>)[k])])) : o)
const same = (a: unknown, b: unknown) => eq(sorted(a), sorted(b))

const K = (a: string): string => {
  const m = /^([A-Z]+)(\d+)$/.exec(a)!
  let col = 0
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64)
  return cellKey(Number(m[2]) - 1, col - 1)
}
function book(): DashDoc {
  const cells: Record<string, unknown> = {}
  const put = (a: string, v: string | number) => {
    cells[K(a)] = typeof v === 'string' && v.startsWith('=') ? { f: v } : { v }
  }
  put('A1', 'Region'); put('B1', 'Q1'); put('C1', 'Net sales'); put('D1', 2019)
  put('A2', 'North'); put('B2', 10); put('C2', 20); put('D2', 1)
  put('A3', 'South'); put('B3', 30); put('C3', 40); put('D3', 2)
  return {
    format: 'bento-dash', version: 1, docId: 'd-1', title: 'T',
    sheets: [
      { id: 's1', name: 'Sheet1', kind: 'canvas', cells },
      { id: 's2', name: 'Q3 pipeline', kind: 'canvas', cells: {} },
      {
        id: 't1', name: 'Data', kind: 'table', rids: [[1, 2]],
        columns: [{ id: 'sales', name: 'Sales', type: 'number' }, { id: 'f', name: 'F', type: 'number', formula: 'Sales*2' }],
        data: { sales: { enc: 'raw', v: [1, 2] }, f: { enc: 'raw', v: [null, null] } }, steps: [],
      },
    ],
  } as unknown as DashDoc
}
const valueOf = (doc: DashDoc, sheet: string, a: string) =>
  recalcWorkbook(workbookSources(doc as never)).get(sheet)!.values.get(K(a)) ?? null

// --- 1. Excel's naming rules --------------------------------------------------

console.log('\nExcel\'s naming rules')
{
  const have = { Sales: { ref: 'Sheet1!$B$2:$B$3' } }
  for (const n of ['A1', 'TAX1', 'xfd1048576', 'R1C1', 'R', 'c', 'RC', 'r2c', 'RC12']) {
    ok(N.checkName(n, have) === 'cellshaped', `"${n}" is cell-shaped (A1 or R1C1)`)
  }
  for (const n of ['1abc', 'my name', 'a-b', '.x', 'a$b']) {
    ok(N.checkName(n, have) === 'shape', `"${n}" is refused for its shape`)
  }
  ok(N.checkName('', have) === 'empty' && N.checkName('   ', have) === 'empty', 'blank is refused')
  ok(N.checkName('a'.repeat(256), have) === 'long', '256 characters is over Excel\'s 255')
  ok(N.checkName('a'.repeat(255), have) === null, '255 characters is allowed')
  ok(N.checkName('sales', have) === 'taken' && N.checkName('SALES', have) === 'taken',
    'uniqueness ignores case')
  ok(N.checkName('sales', have, 'Sales') === null, 'renaming a name to its own spelling in another case is fine')
  ok(N.checkName('\\rate', have) === 'unreachable' && N.checkName('Umsätze', have) === 'unreachable',
    'Excel-valid spellings the formula scanner cannot read are refused with that reason, not saved unread')
  ok(N.checkName('constructor', have) === 'reserved' && N.checkName('Prototype', have) === 'reserved' &&
    N.checkName('__proto__', have) === 'reserved', 'words the sync layer refuses as keys are refused as names')
  // The CRDT refuses a reserved word as ANY segment of a key (isUnsafeKey), so
  // `Rate.constructor` would never reach a peer and would make every snapshot
  // of this replica refused, cells and all.
  for (const n of ['Rate.constructor', 'x.prototype', 'a.__proto__.b', 'constructor.x']) {
    ok(N.checkName(n, have) === 'reserved', `"${n}" holds a word the sync layer refuses, so it is refused`)
  }
  // Excel refuses TRUE and FALSE: the engine looks names up before booleans,
  // so one would silently change every =TRUE in the workbook.
  for (const n of ['TRUE', 'false', 'True']) ok(N.checkName(n, have) === 'reserved', `"${n}" is refused, as in Excel`)
  ok(N.checkName('TRUEx', have) === null && N.checkName('Falsey', have) === null, '…but a longer word starting with one is fine')
  {
    // a file (or a pre-fold peer) carrying two case-variants: either entry can
    // still be saved under its own spelling, e.g. to change only its comment
    const dup = { sales: { v: 1 }, SALES: { v: 2 } }
    ok(N.checkName('sales', dup, 'sales') === null && N.checkName('SALES', dup, 'SALES') === null,
      'an entry with a case-twin can still be saved under its own spelling')
    ok(N.findName(dup, 'SALES') === 'SALES' && N.findName(dup, 'Sales') === 'sales',
      'lookup prefers the exact spelling, then any case')
  }
  for (const n of ['_x', 'Sales.Q1', 'TaxRate', 'RCX', 'Rate2026x', 'Q1_']) {
    ok(N.checkName(n, have) === null, `"${n}" is a valid name`)
  }
}

// --- 2. the Name Box grammar ---------------------------------------------------

console.log('\nthe Name Box: go, or define')
{
  const doc = book()
  doc.names = { Sales: { ref: 'Sheet1!$B$2:$C$3' }, Rate: { v: 0.2 } }
  ok(eq(N.parseGoto(doc, 'B2:C4', 's1'), { kind: 'range', sheetId: 's1', box: { top: 1, bottom: 3, left: 1, right: 2 } }),
    'B2:C4 selects B2:C4 on this sheet')
  ok(eq(N.parseGoto(doc, 'c4:b2', 's1'), { kind: 'range', sheetId: 's1', box: { top: 1, bottom: 3, left: 1, right: 2 } }),
    'c4:b2 is the same rectangle (any case, any corner order)')
  ok(eq(N.parseGoto(doc, '$D$9', 's1'), { kind: 'range', sheetId: 's1', box: { top: 8, bottom: 8, left: 3, right: 3 } }),
    'an absolute single cell')
  ok(eq(N.parseGoto(doc, "'Q3 pipeline'!A1:B2", 's1'), { kind: 'range', sheetId: 's2', box: { top: 0, bottom: 1, left: 0, right: 1 } }),
    'a quoted sheet qualifier goes to that sheet')
  ok(eq(N.parseGoto(doc, 'sheet1!A1', 's2'), { kind: 'range', sheetId: 's1', box: { top: 0, bottom: 0, left: 0, right: 0 } }),
    'a sheet qualifier matches case-insensitively, as Excel does')
  ok(eq(N.parseGoto(doc, 'Nope!A1', 's1'), { kind: 'bad', why: 'nosheet' }), 'an unknown sheet is refused')
  ok(eq(N.parseGoto(doc, 'sales', 's2'), { kind: 'name', name: 'Sales', sheetId: 's1', box: { top: 1, bottom: 2, left: 1, right: 2 } }),
    'an existing name — in any case — GOES to its range (on its own sheet), never redefines it')
  ok(eq(N.parseGoto(doc, 'Rate', 's1'), { kind: 'name', name: 'Rate' }), 'a constant name has nowhere to go')
  ok(eq(N.parseGoto(doc, 'Costs', 's1'), { kind: 'define', name: 'Costs' }), 'a new valid name DEFINES')
  ok(eq(N.parseGoto(doc, 'R2C2', 's1'), { kind: 'bad', why: 'cellshaped' }), 'R1C1 text is refused, not defined')
  ok(eq(N.parseGoto(doc, 'two words', 's1'), { kind: 'bad', why: 'shape' }), 'a name with a space is refused')

  ok(N.refText('Sheet1', { top: 1, left: 1, bottom: 3, right: 2 }) === 'Sheet1!$B$2:$C$4', 'a definition is absolute and qualified')
  ok(N.refText('Q3 pipeline', { top: 0, left: 0, bottom: 0, right: 0 }) === "'Q3 pipeline'!$A$1", 'a single cell, quoted sheet')
  ok(N.nameForBox(doc, 's1', { top: 1, left: 1, bottom: 2, right: 2 }) === 'Sales', 'a selection that IS a name shows the name')
  ok(N.nameForBox(doc, 's2', { top: 1, left: 1, bottom: 2, right: 2 }) === undefined, '…only on its own sheet')
}

// --- 3. define, use, rename, delete, undo ----------------------------------------

console.log('\ndefine → =SUM(Sales) → rename → delete')
{
  const doc = book()
  const store = new Store(doc)
  store.commit(N.defineNamePatch(doc, 'Sales', { ref: N.refText('Sheet1', { top: 1, left: 1, bottom: 2, right: 2 }) }))
  store.commit({ op: 'setCanvasCells', sheet: 's1', cells: { [K('F1')]: { f: '=SUM(Sales)' }, [K('F2')]: { f: '="Sales"&COUNT(Sales)' } } })
  store.commit({ op: 'setCanvasCells', sheet: 's2', cells: { [K('A1')]: { f: '=Sales*2' } } })
  store.commit(N.defineNamePatch(store.doc, 'Twice', { ref: 'SUM(Sales)*2' }))
  ok(valueOf(store.doc, 's1', 'F1') === 100, '=SUM(Sales) over B2:C3 is 100')

  store.commit(N.renameNamePatches(store.doc, 'Sales', 'Revenue'))
  const d = store.doc
  ok(Object.keys(d.names!).includes('Revenue') && !Object.keys(d.names!).includes('Sales'), 'the name is renamed in the table')
  ok((d.sheets[0] as any).cells[K('F1')].f === '=SUM(Revenue)', 'a formula on its sheet follows the rename')
  ok((d.sheets[0] as any).cells[K('F2')].f === '="Sales"&COUNT(Revenue)', 'text in quotes does not')
  ok((d.sheets[1] as any).cells[K('A1')].f === '=Revenue*2', 'a formula on another sheet follows too')
  ok(d.names!.Twice.ref === 'SUM(Revenue)*2', 'a name defined in terms of it follows')
  ok((d.sheets[2] as any).columns[1].formula === 'Sales*2', 'a dataset column called Sales is that sheet\'s own word and stays')
  ok(valueOf(d, 's1', 'F1') === 100, 'and the result is unchanged')
  {
    // RENAME NEVER CHANGES A RESULT: a dataset formula `Rate*Amount` renamed to
    // the spelling of one of that dataset's columns would read the column
    // (columns shadow names). Excel's rename keeps every answer, so refuse it.
    const doc2 = book()
    const t = doc2.sheets[2] as any
    t.columns.push({ id: 'rev', name: 'Revenue', type: 'number' }, { id: 'g', name: 'G', type: 'number', formula: 'Rate*Sales' })
    t.data.rev = { enc: 'raw', v: [1000, 2000] }; t.data.g = { enc: 'raw', v: [null, null] }
    doc2.names = { Rate: { v: 0.5 } }
    ok(N.renameClash(doc2, 'Rate', 'Revenue') === 'Data' && N.renameClash(doc2, 'Rate', 'revenue') === 'Data',
      'renaming to a column of a dataset that uses the name is a clash (any case)')
    ok(eq(N.renameNamePatches(doc2, 'Rate', 'Revenue'), []), '…and produces no patches, so the formula keeps reading 0.5')
    ok(N.renameClash(doc2, 'Rate', 'Pct') === undefined && N.renameNamePatches(doc2, 'Rate', 'Pct').length === 2,
      'a rename to a free spelling still rewrites the dataset formula')
    t.columns.pop()
    ok(N.renameClash(doc2, 'Rate', 'Revenue') === undefined, 'a dataset that never uses the name does not block the rename')
  }
  const order = Object.keys(d.names!)
  ok(order[0] === 'Revenue', 'the renamed entry keeps its place in the table')

  store.commit(N.renameNamePatches(store.doc, 'Revenue', 'Revenue', { ref: 'Sheet1!$B$2:$B$3' }))
  ok(valueOf(store.doc, 's1', 'F1') === 40, 'editing "refers to" alone moves the result (B2:B3 = 40)')

  store.commit(N.deleteNamePatch(store.doc, 'revenue')!)
  ok(!('Revenue' in store.doc.names!), 'delete removes the entry (looked up case-insensitively)')
  ok(String(valueOf(store.doc, 's1', 'F1')) === '#NAME?', 'and every use reads #NAME?, as in Excel')
  store.undo()
  ok(valueOf(store.doc, 's1', 'F1') === 40, 'undo brings the name and the number back')
  store.undo(); store.undo()
  ok((store.doc.sheets[0] as any).cells[K('F1')].f === '=SUM(Sales)', 'undoing the rename restores the formulas in ONE step')
  ok('Sales' in store.doc.names!, '…and the old spelling')
}
{
  const doc = book()
  const store = new Store(doc)
  store.commit(N.defineNamePatch(doc, 'X', { ref: 'Sheet1!$A$1' }))
  store.undo()
  ok(!('names' in store.doc), 'undoing the first definition leaves no names field behind')
}
{
  const p = N.parseRefersTo('=0.2'); ok(eq(p, { v: 0.2 }), '"=0.2" is a number constant')
  ok(eq(N.parseRefersTo('="EUR ""x"""'), { v: 'EUR "x"' }), 'a quoted text constant')
  ok(eq(N.parseRefersTo('=Sheet1!$A$1', { ref: 'old', note: 'why', zz: 1 } as any), { note: 'why', zz: 1, ref: 'Sheet1!$A$1' }),
    'editing keeps the comment and fields a newer build wrote')
  ok(N.parseRefersTo('  = ') === null, 'blank is refused')
  ok(N.refersToText({ v: 'a"b' }) === '="a""b"' && N.refersToText({ ref: 'S!$A$1' }) === '=S!$A$1', 'refers-to text round-trips')
}

// --- 4. Create from selection ---------------------------------------------------

console.log('\nCreate from selection')
{
  const doc = book()
  const cells = (doc.sheets[0] as any).cells as Record<string, { v?: unknown }>
  const val = (r: number, c: number) => cells[cellKey(r, c)]?.v ?? null
  const box = { top: 0, left: 0, bottom: 2, right: 3 }
  const top = N.createFromSelection('Sheet1', box, val, { top: true })
  ok(eq(top.made.map(([n, d]) => [n, d.ref]), [
    ['Region', 'Sheet1!$A$2:$A$3'], ['Q1_', 'Sheet1!$B$2:$B$3'], ['Net_sales', 'Sheet1!$C$2:$C$3'], ['_2019', 'Sheet1!$D$2:$D$3'],
  ]), `top row names each column below it, cleaned Excel's way (${JSON.stringify(top.made.map(([n]) => n))})`)
  const left = N.createFromSelection('Sheet1', box, val, { left: true })
  ok(eq(left.made.map(([n, d]) => [n, d.ref]), [
    ['Region', 'Sheet1!$B$1:$D$1'], ['North', 'Sheet1!$B$2:$D$2'], ['South', 'Sheet1!$B$3:$D$3'],
  ]), 'left column names each row to its right')
  const both = N.createFromSelection('Sheet1', box, val, { top: true, left: true })
  ok(eq(both.made.map(([n, d]) => [n, d.ref]), [
    ['Q1_', 'Sheet1!$B$2:$B$3'], ['Net_sales', 'Sheet1!$C$2:$C$3'], ['_2019', 'Sheet1!$D$2:$D$3'],
    ['North', 'Sheet1!$B$2:$D$2'], ['South', 'Sheet1!$B$3:$D$3'], ['Region', 'Sheet1!$B$2:$D$3'],
  ]), 'top AND left: the edges skip the corner, and the corner label names the interior')
  for (const [n] of both.made) ok(N.checkName(n) === null, `"${n}" passes the naming rules`)
  const blank = N.createFromSelection('Sheet1', { top: 0, left: 5, bottom: 2, right: 6 }, val, { top: true })
  ok(blank.made.length === 0 && blank.skipped === 2, 'blank labels make no names and are counted')

  const store = new Store(doc)
  store.commit(N.createNamesPatch(store.doc, both.made)!)
  store.commit({ op: 'setCanvasCells', sheet: 's1', cells: { [K('H1')]: { f: '=SUM(Net_sales)' }, [K('H2')]: { f: '=SUM(North)' } } })
  ok(valueOf(store.doc, 's1', 'H1') === 60 && valueOf(store.doc, 's1', 'H2') === 31,
    'the created names work in formulas (=SUM(Net_sales) 60, =SUM(North) 31)')
  ok(N.labelToName('R2C3') === 'R2C3_' && N.labelToName('constructor') === 'constructor_',
    'an R1C1-shaped or reserved label is made safe')
  ok(N.labelToName('x.constructor') === 'x.constructor_' && N.labelToName('constructor.x') === 'constructor_.x',
    'a reserved word inside a dotted label is made safe too')
  ok(N.labelToName('TRUE') === 'TRUE_' && N.labelToName('false') === 'false_', 'a TRUE/FALSE header becomes TRUE_/false_, as in Excel')
  for (const l of ['x.constructor', 'a.prototype.b', 'TRUE', 'R1C1', 'Net sales', '__proto__']) {
    const n = N.labelToName(l)
    ok(n !== null && N.checkName(n) === null, `label "${l}" → "${n}" passes the naming rules`)
  }
}

// --- 5. sync: names travel per entry ---------------------------------------------

console.log('\nsync: concurrent name edits converge')
{
  const mk = (actor: string) => {
    const doc = book()
    const s = new DashSync(actor)
    s.adopt(doc)
    return { doc, s }
  }
  const commit = (r: { doc: DashDoc; s: InstanceType<typeof DashSync> }, p: Patch) => {
    const ops = r.s.local(r.doc, [p])
    applyPatch(r.doc, p)
    r.s.settle(r.doc)
    return ops
  }
  const A = mk('A'), B = mk('B')
  const oa = commit(A, N.defineNamePatch(A.doc, 'Sales', { ref: 'Sheet1!$B$2:$B$3' }))
  const ob = commit(B, N.defineNamePatch(B.doc, 'Cost', { ref: 'Sheet1!$C$2:$C$3' }))
  ok(!A.s.unsynced && oa.length === 1 && (oa[0] as any).k === 'names.Sales',
    'a names edit is ONE per-entry op, not a whole-state snapshot')
  A.s.apply(A.doc, ob); B.s.apply(B.doc, oa)
  ok(eq(Object.keys(A.doc.names!).sort(), ['Cost', 'Sales']) && same(A.doc.names, B.doc.names),
    'two people defining two names at once both keep theirs')
  const oa2 = commit(A, N.deleteNamePatch(A.doc, 'Sales')!)
  const ob2 = commit(B, N.defineNamePatch(B.doc, 'Sales', { ref: 'Sheet1!$D$2:$D$3' }))
  A.s.apply(A.doc, ob2); B.s.apply(B.doc, oa2)
  ok(same(A.doc.names, B.doc.names), 'delete racing an edit of the same name converges')
  const oa3 = commit(A, { op: 'setDocProps', props: {}, drop: ['names'] })
  B.s.apply(B.doc, oa3)
  ok(eq(A.doc.names ?? {}, {}) && eq(B.doc.names ?? {}, {}), 'dropping the whole table (an undo of the first name) reaches the peer')
  const two: Patch[] = [N.defineNamePatch(A.doc, 'P', { v: 1 }), { op: 'setDocProps', props: { names: { P: { v: 1 }, Q: { v: 2 } } } }]
  const ops = A.s.local(A.doc, two)
  for (const p of two) applyPatch(A.doc, p)
  ok(ops.length === 2 && eq(ops.map((o: any) => o.k), ['names.P', 'names.Q']),
    'two names patches in one commit diff against each other, not twice against the document')
  B.s.apply(B.doc, ops)
  ok(same(A.doc.names, B.doc.names), '…and the peer lands on the same table')
}
{
  // CASE-TWINS: names are case-insensitive but registers are per spelling. Two
  // people defining `sales` and `SALES` at once must end with ONE name, the
  // same one on both replicas — otherwise `=sales*1` differs between them.
  const mk = (actor: string) => { const doc = book(); const s = new DashSync(actor); s.adopt(doc); return { doc, s } }
  const commit = (r: { doc: DashDoc; s: InstanceType<typeof DashSync> }, p: Patch) => {
    const ops = r.s.local(r.doc, [p]); applyPatch(r.doc, p); r.s.settle(r.doc); return ops
  }
  const A = mk('A'), B = mk('B')
  const oa = commit(A, N.defineNamePatch(A.doc, 'sales', { v: 1 }))
  const ob = commit(B, N.defineNamePatch(B.doc, 'SALES', { v: 2 }))
  A.s.apply(A.doc, ob); B.s.apply(B.doc, oa)
  ok(Object.keys(A.doc.names!).length === 1 && same(A.doc.names, B.doc.names),
    `concurrent case-twins fold to ONE name on both replicas (A ${JSON.stringify(A.doc.names)}, B ${JSON.stringify(B.doc.names)})`)
  const put = (r: { doc: DashDoc }) => { applyPatch(r.doc, { op: 'setCanvasCells', sheet: 's1', cells: { [K('J1')]: { f: '=sales*1' } } }); return valueOf(r.doc, 's1', 'J1') }
  ok(put(A) === put(B), 'and a formula using it computes the same value on both')
  // a late joiner merging each side's snapshot lands on the same table
  const C = mk('C'), D = mk('D')
  C.s.mergeSnapshot(C.doc, A.doc, A.s.toJSON()); D.s.mergeSnapshot(D.doc, B.doc, B.s.toJSON())
  ok(same(C.doc.names, A.doc.names) && same(D.doc.names, A.doc.names), 'snapshot merges fold the same way')
  // the winning spelling deleted later: the loser does not come back
  const E = mk('E'), F = mk('F')
  const oe = commit(E, N.defineNamePatch(E.doc, 'rate', { v: 1 }))
  const of = commit(F, N.defineNamePatch(F.doc, 'RATE', { v: 2 }))
  E.s.apply(E.doc, of); F.s.apply(F.doc, oe)
  const winner = Object.keys(E.doc.names!)[0]
  const od = commit(E, N.deleteNamePatch(E.doc, winner)!)
  F.s.apply(F.doc, od)
  const G = mk('G')
  G.s.apply(G.doc, [...oe, ...od])
  G.s.apply(G.doc, of)
  ok(eq(E.doc.names, {}) && eq(F.doc.names, {}) && eq(G.doc.names ?? {}, {}),
    'deleting the winning spelling deletes the name everywhere, in any delivery order')
}

console.log(failures === 0 ? `\nALL PASS (${checks} checks)` : `\n${failures} FAILURES of ${checks} checks`)
process.exit(failures ? 1 : 0)
