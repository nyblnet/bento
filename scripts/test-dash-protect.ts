#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash PROTECTED SHEETS AND RANGES — the central guard, op by op.
//
//   node scripts/test-dash-protect.ts
//
// Protection is a guard against accidental edits (dash/src/protect.ts says at
// length why it is not security and has no password). Its whole value is that
// it has NO HOLES in the editor: a protected cell that a paste, a fill, a sort
// or an insert can still overwrite is worse than none, because the reader
// trusts it. So the guard sits at the one seam every edit crosses —
// `Store.commit` and `Store.runEdit` — and this rig proves that seam:
//
//   1. THE ENUMERATION. Every `op:` in store.ts's Patch union is classified in
//      `PATCH_POLICY` (and nothing else is). A new op nobody classified is red
//      here as well as at compile time.
//   2. EVERY GUARDED OP IS REFUSED through a real Store on a protected sheet —
//      the document byte-identical afterwards, the refusal reported — and the
//      SAME op on an unprotected sheet lands, so a guard that refused
//      everything would be red too.
//   3. EVERY EXEMPT OP lands on a workbook whose sheets are all protected.
//   4. The rules: an Unlocked cell (B2) takes edits; a paste over A1:B2 is
//      refused whole; protected ranges, by A1 and by defined name, in warn and
//      block; block beats warn; Edit anyway lands a warned edit once; runEdit
//      (typing) is guarded; undo is not; renaming, freezing and unprotecting a
//      protected sheet still work; a placed table inherits its host's fence.
//   5. COLLAB. A collaborator's op to a protected cell LANDS on this replica
//      (protection is local UX), and the protection settings themselves
//      converge across replicas.

import { readFileSync } from 'node:fs'
import { Store, type Patch } from '../dash/src/store.ts'
import { DashSync } from '../dash/src/sync/crdt.ts'
import type { Op } from '../dash/src/sync/crdt.ts'
import { applyPatch } from '../dash/src/store.ts'
import { shiftSheetFormulas } from '../dash/src/cellformula.ts'
import { insertRowsAt, deleteRowsAt, insertColumn, deleteColumn } from '../dash/src/rowcol.ts'
import type { CanvasSheet, DashDoc, TableSheet } from '../dash/src/model.ts'
import {
  PATCH_POLICY, installGuard, protectionHits, decide, cellProtection, lockPatch,
  protectSheetPatch, addRangePatch, removeRangePatch, rangeBox, hasProtection,
  type Hit, type ProtectMode,
} from '../dash/src/protect.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.error(`  ✗ ${msg}`) } else console.log(`  ✓ ${msg}`)
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
/** key-order-free, as the convergence rigs compare: replicas may insert keys
 *  in different orders and still hold the same document */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`
  }
  return JSON.stringify(v)
}
const snap = (d: DashDoc): string => {
  const c = clone(d) as unknown as Record<string, unknown>
  delete c.modified
  return stable(c)
}

const table = (id: string, name: string, extra: Record<string, unknown> = {}): TableSheet => ({
  id, name, kind: 'table',
  rids: [[1, 2]], nextRid: 3,
  columns: [{ id: 'a', name: 'A', type: 'number' }, { id: 'b', name: 'B', type: 'text' }],
  data: { a: { enc: 'raw', v: [1, 2] }, b: { enc: 'raw', v: ['x', 'y'] } },
  steps: [],
  ...extra,
} as unknown as TableSheet)

/**
 * c1 — protected (block), B2 Unlocked.          t1 — protected dataset.
 * c2 — unprotected, ranges: A1:B2 warn, Totals (a name → C5:C6) block.
 * c3 — unprotected, nothing.                     t3 — unprotected dataset.
 * t2 — placed on c1, unprotected itself.
 */
function baseDoc(): DashDoc {
  return {
    format: 'bento/dash',
    version: 1,
    docId: 'doc-protect',
    title: 'Protect rig',
    names: { Totals: { ref: 'Plan!$C$5:$C$6' } },
    sheets: [
      {
        id: 'c1', name: 'Model', kind: 'canvas',
        cells: { A1: { v: 'Rate' }, B2: { v: 5, unlocked: true }, C3: { f: '=B2*2' } },
        protect: { mode: 'block' },
      } as unknown as CanvasSheet,
      {
        id: 'c2', name: 'Plan', kind: 'canvas',
        cells: { A1: { v: 1 }, C3: { v: 3 } },
        protectedRanges: [
          { id: 'r1', ref: 'A1:B2', desc: 'Inputs', mode: 'warn' },
          { id: 'r2', ref: 'Totals', mode: 'block' },
        ],
      } as unknown as CanvasSheet,
      { id: 'c3', name: 'Free', kind: 'canvas', cells: { A1: { v: 1 } } } as unknown as CanvasSheet,
      table('t1', 'Locked data', { protect: {} }),
      table('t2', 'Placed', { placed: { on: 'c1', r: 10, c: 0 } }),
      table('t3', 'Open data'),
    ],
  } as unknown as DashDoc
}

/** A store with the guard installed, and a record of what it refused. */
function rig(doc = baseDoc()) {
  const store = new Store(doc)
  const refused: Array<{ d: ProtectMode; hits: Hit[]; patches: Patch[] }> = []
  const g = installGuard(store, (d, hits, patches) => refused.push({ d, hits, patches }))
  return { store, refused, g }
}

/** Commit; report whether it landed and whether it was refused. */
function attempt(p: Patch | Patch[], doc = baseDoc()) {
  const { store, refused } = rig(doc)
  const before = snap(store.doc)
  let threw: unknown = null
  try { store.commit(p) } catch (e) { threw = e }
  return { changed: snap(store.doc) !== before, refused: refused.length > 0, threw, store, r: refused }
}

// --- 1. the enumeration -------------------------------------------------------

{
  console.log('every op in the Patch union is classified, and only those…')
  const src = readFileSync(new URL('../dash/src/store.ts', import.meta.url), 'utf8')
  const start = src.indexOf('export type Patch =')
  const end = src.indexOf('const STRUCTURAL_DOC_KEYS', start)
  ok(start > 0 && end > start, 'found the Patch union in store.ts')
  const union = new Set([...src.slice(start, end).matchAll(/op: '(\w+)'/g)].map((m) => m[1]))
  const policy = new Set(Object.keys(PATCH_POLICY))
  ok(union.size >= 20, `the union has ${union.size} ops`)
  for (const op of union) ok(policy.has(op), `"${op}" is classified (${PATCH_POLICY[op as Patch['op']]})`)
  for (const op of policy) ok(union.has(op), `"${op}" in PATCH_POLICY is a real op`)
}

// --- 2. every guarded op, refused on a protected sheet and landed on a free one

/** A sample patch per guarded op: [onProtected, onFree]. */
const GUARDED: Record<string, [Patch, Patch]> = {
  setCells: [
    { op: 'setCells', sheet: 't1', col: 'a', rids: [1], v: [9] },
    { op: 'setCells', sheet: 't3', col: 'a', rids: [1], v: [9] }],
  setOverrides: [
    { op: 'setOverrides', sheet: 't1', keys: ['a:1'], v: [{ bold: true }] },
    { op: 'setOverrides', sheet: 't3', keys: ['a:1'], v: [{ bold: true }] }],
  insertRows: [
    { op: 'insertRows', sheet: 't1', rids: [3] },
    { op: 'insertRows', sheet: 't3', rids: [3] }],
  deleteRows: [
    { op: 'deleteRows', sheet: 't1', rids: [1] },
    { op: 'deleteRows', sheet: 't3', rids: [1] }],
  shiftCanvas: [
    { op: 'shiftCanvas', sheet: 'c1', axis: 'row', at: 1, count: 1 },
    { op: 'shiftCanvas', sheet: 'c3', axis: 'row', at: 0, count: 1 }],
  setColumn: [
    { op: 'setColumn', sheet: 't1', col: 'b', patch: { name: 'Renamed' } },
    { op: 'setColumn', sheet: 't3', col: 'b', patch: { name: 'Renamed' } }],
  addColumn: [
    { op: 'addColumn', sheet: 't1', column: { id: 'c', name: 'C', type: 'text' }, data: { enc: 'raw', v: [null, null] } },
    { op: 'addColumn', sheet: 't3', column: { id: 'c', name: 'C', type: 'text' }, data: { enc: 'raw', v: [null, null] } }],
  removeColumn: [
    { op: 'removeColumn', sheet: 't1', col: 'b' },
    { op: 'removeColumn', sheet: 't3', col: 'b' }],
  reorderColumns: [
    { op: 'reorderColumns', sheet: 't1', order: ['b', 'a'] },
    { op: 'reorderColumns', sheet: 't3', order: ['b', 'a'] }],
  applySteps: [
    { op: 'applySteps', sheet: 't1', steps: [{ op: 'sort', by: 'a' } as never] },
    { op: 'applySteps', sheet: 't3', steps: [{ op: 'sort', by: 'a' } as never] }],
  refreshBinding: [
    { op: 'refreshBinding', sheet: 't1', cols: {} },
    { op: 'refreshBinding', sheet: 't3', cols: {} }],
  setCanvasCells: [
    { op: 'setCanvasCells', sheet: 'c1', cells: { A1: { v: 'typed' } } },
    { op: 'setCanvasCells', sheet: 'c3', cells: { A1: { v: 'typed' } } }],
  sortCells: [
    { op: 'sortCells', sheet: 'c1', c0: 0, c1: 2, rows: [0, 2], from: [2, 0] },
    { op: 'sortCells', sheet: 'c3', c0: 0, c1: 2, rows: [0, 2], from: [2, 0] }],
  setCanvasSizes: [
    { op: 'setCanvasSizes', sheet: 'c1', cols: { A: 200 } },
    { op: 'setCanvasSizes', sheet: 'c3', cols: { A: 200 } }],
  hideLines: [
    { op: 'hideLines', sheet: 'c1', axis: 'row', hide: [[2, 3]] },
    { op: 'hideLines', sheet: 'c3', axis: 'row', hide: [[2, 3]] }],
  setSheetProps: [
    { op: 'setSheetProps', sheet: 'c1', props: { condfmt: [] } },
    { op: 'setSheetProps', sheet: 'c3', props: { condfmt: [] } }],
  setSheet: [
    { op: 'setSheet', id: 'c1', sheet: { id: 'c1', name: 'Model', kind: 'canvas', cells: {} } as never },
    { op: 'setSheet', id: 'c3', sheet: { id: 'c3', name: 'Free', kind: 'canvas', cells: {} } as never }],
}

{
  console.log('every guarded op is refused on a protected sheet and lands on a free one…')
  for (const [op, policy] of Object.entries(PATCH_POLICY)) {
    if (policy === 'exempt') continue
    const pair = GUARDED[op]
    ok(!!pair, `the rig has a sample for guarded op "${op}"`)
    if (!pair) continue
    const no = attempt(pair[0])
    ok(no.refused && !no.changed && !no.threw, `${op} on a protected sheet: refused, document unchanged`)
    ok(no.r[0]?.d === 'block', `${op}: Excel's default mode is block (got ${no.r[0]?.d})`)
    // refreshBinding is reserved and throws in applyPatch — what matters is
    // that the guard let it THROUGH (it reached applyPatch).
    const yes = attempt(pair[1])
    ok(!yes.refused && (yes.changed || op === 'refreshBinding' && !!yes.threw),
      `${op} on an unprotected sheet: not refused, it lands`)
  }
}

// --- 3. every exempt op lands on a fully protected workbook --------------------

const EXEMPT: Record<string, Patch> = {
  setDocProps: { op: 'setDocProps', props: { theme: { background: '#fff', color: '#000', accent: '#06c', fontFamily: 'x' } } },
  setMeasure: { op: 'setMeasure', name: 'm', measure: { name: 'm', expr: 'sum(a)', grain: 'row', additive: true } },
  setTitle: { op: 'setTitle', title: 'Renamed workbook' },
  setView: { op: 'setView', id: 'v1', view: { id: 'v1', name: 'Board', w: 10, h: 10, tiles: [] } },
  reorderSheets: { op: 'reorderSheets', order: ['c2', 'c1', 'c3', 't1', 't2', 't3'] },
  setComment: { op: 'setComment', sheet: 'c1', id: 'k1', comment: { id: 'k1', anchor: { cell: 'A1' } as never, author: 'a', at: '2026-01-01', text: 'hi' } },
}

{
  console.log('every exempt op lands even with every sheet protected…')
  const all = baseDoc()
  for (const s of all.sheets) (s as { protect?: unknown }).protect = { mode: 'block' }
  for (const [op, policy] of Object.entries(PATCH_POLICY)) {
    if (policy !== 'exempt') continue
    const p = EXEMPT[op]
    ok(!!p, `the rig has a sample for exempt op "${op}"`)
    if (!p) continue
    const r = attempt(p, clone(all))
    ok(!r.refused && r.changed, `${op}: exempt, lands`)
  }
}

// --- 4. the rules --------------------------------------------------------------

{
  console.log('Excel: Unlocked cells stay editable on a protected sheet…')
  const b2 = attempt({ op: 'setCanvasCells', sheet: 'c1', cells: { B2: { v: 6, unlocked: true } } })
  ok(!b2.refused && b2.changed, 'typing into Unlocked B2 lands')
  const paste = attempt({ op: 'setCanvasCells', sheet: 'c1', cells: { A1: { v: 1 }, B1: { v: 2 }, A2: { v: 3 }, B2: { v: 4, unlocked: true } } })
  ok(paste.refused && !paste.changed, 'a paste over A1:B2 is refused WHOLE — not half-applied around B2')
  const empty = attempt({ op: 'setCanvasCells', sheet: 'c1', cells: { Z99: { v: 1 } } })
  ok(empty.refused, 'an empty never-written cell is locked too (Locked is the default)')
  const unlockNow = attempt(lockPatch(baseDoc().sheets[0] as CanvasSheet, ['A1'], false)!)
  ok(unlockNow.refused, 'unlocking a locked cell WHILE protected is refused (Excel greys Format Cells)')
}

{
  console.log('protecting, unprotecting, renaming, freezing a protected sheet…')
  const doc = baseDoc()
  const c1 = doc.sheets[0]
  ok(!attempt(protectSheetPatch(c1, null)!).refused, 'unprotect is never refused')
  ok(!attempt(protectSheetPatch(c1, 'warn')!).refused, 'changing the mode is never refused')
  ok(!attempt({ op: 'setSheetProps', sheet: 'c1', props: { name: 'Model 2' } }).refused, 'rename is allowed (workbook structure)')
  ok(!attempt({ op: 'setSheetProps', sheet: 'c1', props: { frozen: { rows: 1, cols: 0 } } }).refused, 'freeze panes is allowed, as in Excel')
  ok(attempt({ op: 'setSheetProps', sheet: 'c1', props: { name: 'x', validations: [] } }).refused, 'a props write mixing an allowed and a refused key is refused')
  ok(attempt({ op: 'setSheetProps', sheet: 'c1', props: { merges: ['A1:B2'] } }).refused, 'an unknown sheet key (a future build\'s merges) is refused: the conservative direction')
  ok(!attempt({ op: 'setSheet', id: 'c1' }).refused, 'deleting a protected sheet is workbook structure — allowed, as in Excel')
  ok(!attempt({ op: 'setSheet', id: 'new', sheet: { id: 'new', name: 'New', kind: 'canvas', cells: {} } as never }).refused, 'adding a sheet is allowed')
  const placed = attempt({ op: 'setCells', sheet: 't2', col: 'a', rids: [1], v: [9] })
  ok(placed.refused, 'a table placed on a protected grid is fenced with it')
  ok(placed.r[0]?.hits[0]?.sheet === 'c1', 'and the refusal names the host sheet')
}

{
  console.log('renaming or deleting a sheet still rewrites formulas on a protected one (Excel does)…')
  const rename: Patch[] = [
    { op: 'setSheetProps', sheet: 'c3', props: { name: 'Open' } },
    { op: 'setCanvasCells', sheet: 'c1', cells: { C3: { f: "='Open'!A1" } } },
  ]
  ok(!attempt(rename).refused, 'a rename carrying a formula-only rewrite of C3 on a protected sheet lands')
  ok(!attempt([{ op: 'setSheet', id: 'c3' }, { op: 'setCanvasCells', sheet: 'c1', cells: { C3: { f: '=#REF!' } } }]).refused,
    'so does a sheet deletion carrying its #REF! rewrite')
  ok(attempt([rename[0], { op: 'setCanvasCells', sheet: 'c1', cells: { C3: { f: '=1', v: 1 } } }]).refused,
    'but a rename cannot carry a change to anything BESIDES the formula text')
  ok(attempt([rename[0], { op: 'setCanvasCells', sheet: 'c1', cells: { A1: { f: '=1', v: 'Rate' } } }]).refused,
    'nor turn a value into a formula')
  ok(attempt({ op: 'setCanvasCells', sheet: 'c1', cells: { C3: { f: '=B2*3' } } }).refused,
    'and a formula rewrite on its own (find and replace) is refused')
  ok(attempt([rename[0], { op: 'setColumn', sheet: 't1', col: 'a', patch: { formula: 'b * 2' } }]).refused === false,
    'a dataset column expression rides a rename too')
  ok(attempt([rename[0], { op: 'setColumn', sheet: 't1', col: 'a', patch: { name: 'x' } }]).refused,
    'but not a column rename')
}

{
  // Review finding: inserting a row on an UNPROTECTED dataset carries
  // grid.shiftFormulas' rewrite of every formula that reads it — including one
  // on a protected sheet. Excel updates those; refusing them made the dataset
  // impossible to insert into while any protected sheet read it.
  console.log('inserting or deleting rows/columns elsewhere still shifts formulas on a protected sheet (Excel does)…')
  const withSum = (): DashDoc => {
    const d = baseDoc()
    ;(d.sheets[0] as CanvasSheet).cells.C3 = { f: "=SUM('Open data'!A1:A3)" }
    return d
  }
  const shifted = (axis: 'row' | 'col', at: number, count: number): Patch => {
    const moved = shiftSheetFormulas([['C3', "=SUM('Open data'!A1:A3)"]], axis, at, count, { on: 'Open data', self: 'Model' })
    ok(moved.length === 1, `the shift moved C3's reference (${JSON.stringify(moved)})`)
    return { op: 'setCanvasCells', sheet: 'c1', cells: { C3: { f: moved[0]?.[1] ?? '' } } }
  }
  const t3 = (d: DashDoc) => d.sheets.find((x) => x.id === 't3') as TableSheet
  let d = withSum()
  const ins = attempt([...insertRowsAt(t3(d), 1, 1), shifted('row', 1, 1)], d)
  ok(!ins.refused && ins.changed, 'insert a row on Open data + the shifted SUM on protected Model: lands')
  ok((ins.store.doc.sheets[0] as CanvasSheet).cells.C3?.f === "=SUM('Open data'!A1:A4)", 'and Model\'s SUM now covers the inserted row')
  d = withSum()
  ok(!attempt([...deleteRowsAt(t3(d), 1, 1), shifted('row', 1, -1)], d).refused, 'delete a row there: lands')
  d = withSum()
  ok(!attempt([...insertColumn(t3(d), 0, { id: 'z', name: 'Z', type: 'text' }), shifted('col', 0, 1)], d).refused,
    'insert a column there: lands')
  d = withSum()
  ok(!attempt([...deleteColumn(t3(d), 'a'), shifted('col', 0, -1)], d).refused, 'delete a column there: lands')
  d = withSum()
  ok(attempt([...insertRowsAt(t3(d), 1, 1), { op: 'setCanvasCells', sheet: 'c1', cells: { C3: { f: '=1', v: 1 } } }], d).refused,
    'but an insert cannot carry a change to anything besides the formula text')
  d = withSum()
  const own = d.sheets.find((x) => x.id === 't1') as TableSheet
  ok(attempt([...insertRowsAt(own, 1, 1), shifted('row', 1, 1)], d).refused,
    'and inserting a row INTO a protected dataset is still refused')
}

{
  // A spreadsheet's row/column shift moves the fence WITH its cells (addresses.ts), so
  // one that lands before a range leaves the same cells fenced and is free, as in Sheets.
  // What puts lines INTO a range, or takes some of it away, is refused. (Until the ref
  // moved too, every shift before a range was refused: it unfenced the cells.)
  console.log('a structural shift is judged against protected ranges, and an unknown op defaults to it…')
  const doc = baseDoc()
  const shift = (sheet: string, axis: string, at: number, count = 1): Patch =>
    ({ op: 'shiftCanvas', sheet, axis, at, count }) as unknown as Patch
  const ids = (hs: Hit[]) => hs.map((h) => h.range?.id ?? h.by).sort().join(',')
  ok(ids(protectionHits(doc, [shift('c2', 'row', 0, -6)])) === 'r1,r2', 'deleting rows 1 to 6 of Plan reaches both ranges')
  ok(ids(protectionHits(doc, [shift('c2', 'row', 1)])) === 'r1', 'a row put into A1:B2 reaches it, and not Totals below, which moves whole')
  ok(protectionHits(doc, [shift('c2', 'row', 2, -2)]).length === 0, 'deleting rows 3 and 4, between the two: free')
  {
    const { changed, refused, store } = attempt(shift('c2', 'row', 0))
    const ref = (id: string): unknown => (store.doc.sheets[1] as unknown as { protectedRanges: Array<{ id: string; ref: string }> }).protectedRanges.find((r) => r.id === id)?.ref
    ok(changed && !refused && ref('r1') === 'A2:B3' && store.doc.names?.Totals?.ref === 'Plan!$C$6:$C$7', `a row put in above both is free, and the fences move with their cells (${ref('r1')}, ${store.doc.names?.Totals?.ref})`)
    ok(ids(protectionHits(store.doc, [{ op: 'setCanvasCells', sheet: 'c2', cells: { C7: { v: 1 } } }])) === 'r2' && protectionHits(store.doc, [{ op: 'setCanvasCells', sheet: 'c2', cells: { C5: { v: 1 } } }]).length === 0, '…so C7 is fenced now and C5 is not')
  }
  ok(ids(protectionHits(doc, [shift('c2', 'row', 5)])) === 'r2', 'at row 6: only Totals (C5:C6) moves')
  ok(decide(protectionHits(doc, [shift('c2', 'row', 5)])) === 'block', '…and Totals is block')
  ok(protectionHits(doc, [shift('c2', 'row', 6)]).length === 0, 'at row 7, below every range: free')
  ok(ids(protectionHits(doc, [shift('c2', 'col', 2, -1)])) === 'r2', 'deleting column C reaches Totals, not A1:B2')
  ok(protectionHits(doc, [shift('c2', 'col', 2)]).length === 0, 'a column put in at C: Totals moves whole, free')
  ok(protectionHits(doc, [shift('c2', 'col', 3)]).length === 0, 'at D: free')
  ok(ids(protectionHits(doc, [{ op: 'someFutureOp', sheet: 'c2' } as unknown as Patch])) === 'r1,r2',
    'an unknown op with no position crosses every range on its sheet')
  ok(ids(protectionHits(doc, [shift('c1', 'row', 50)])) === 'sheet', 'on a protected sheet any shift is refused')
  ok(protectionHits(doc, [shift('c3', 'row', 0)]).length === 0, 'on a free sheet: free')
  ok(PATCH_POLICY.insertRows === 'structure' && PATCH_POLICY.removeColumn === 'structure', 'the dataset structural ops share the policy')
}

{
  console.log('protected ranges: A1, a defined name, warn and block…')
  const w = attempt({ op: 'setCanvasCells', sheet: 'c2', cells: { B2: { v: 1 } } })
  ok(w.refused && w.r[0].d === 'warn', 'B2 in the warn range: refused pending a warning')
  ok(w.r[0].hits[0].range?.desc === 'Inputs', 'the hit carries the range description for the dialog')
  const n = attempt({ op: 'setCanvasCells', sheet: 'c2', cells: { C6: { v: 1 } } })
  ok(n.refused && n.r[0].d === 'block', 'C6 in the named range Totals (Plan!$C$5:$C$6): blocked')
  const free = attempt({ op: 'setCanvasCells', sheet: 'c2', cells: { C3: { v: 9 }, D1: { v: 1 } } })
  ok(!free.refused && free.changed, 'C3 and D1, outside every range: land')
  const both = attempt({ op: 'setCanvasCells', sheet: 'c2', cells: { A1: { v: 0 }, C5: { v: 0 } } })
  ok(both.refused && both.r[0].d === 'block' && both.r[0].hits.length === 2, 'warn + block in one edit: block wins, both ranges reported')
  ok(decide([]) === 'allow', 'no hits: allow')
  ok(rangeBox(baseDoc(), baseDoc().sheets[0], 'Totals') === null, 'a name pointing at another sheet fences nothing here')
  ok(rangeBox(baseDoc(), baseDoc().sheets[1], 'not a ref!') === null, 'a malformed ref fences nothing and does not throw')
  const doc = baseDoc()
  const c2 = doc.sheets[1]
  ok(!attempt(removeRangePatch(c2, 'r2')).refused, 'removing a protected range is never refused')
  ok(!attempt(addRangePatch(c2, { id: 'r3', ref: 'E1:E9' })).refused, 'adding one is never refused')
  ok(cellProtection(doc, c2 as CanvasSheet, 'A2')?.range?.id === 'r1', 'cellProtection answers for one cell (the editor and overlay ask it)')
  ok(cellProtection(doc, c2 as CanvasSheet, 'H8') === null, '…and null for a free cell')
  ok(hasProtection(c2) && hasProtection(doc.sheets[0]) && !hasProtection(doc.sheets[2]), 'hasProtection drives the tab badge')
}

{
  console.log('Edit anyway lands a warned edit, once…')
  const { store, refused, g } = rig()
  const p: Patch = { op: 'setCanvasCells', sheet: 'c2', cells: { A1: { v: 'changed' } } }
  store.commit(p)
  ok(refused.length === 1 && (store.doc.sheets[1] as CanvasSheet).cells.A1?.v === 1, 'first commit: warned, not written')
  g.editAnyway(refused[0].patches)
  ok((store.doc.sheets[1] as CanvasSheet).cells.A1?.v === 'changed', 'Edit anyway: written')
  store.commit({ op: 'setCanvasCells', sheet: 'c2', cells: { A2: { v: 'again' } } })
  ok(refused.length === 2 && (store.doc.sheets[1] as CanvasSheet).cells.A2 === undefined, 'the bypass does not outlive the one edit')
  ok(store.canUndo, 'the edited-anyway write is an ordinary undo step')
}

{
  console.log('typing (runEdit) is guarded; undo is not…')
  const { store, refused } = rig()
  store.runEdit('A1', { op: 'setCanvasCells', sheet: 'c1', cells: { A1: { v: 'x' } } })
  store.endRun()
  ok(refused.length === 1 && (store.doc.sheets[0] as CanvasSheet).cells.A1?.v === 'Rate', 'runEdit into a locked cell: refused')
  // an edit made BEFORE protection, then undone AFTER it: undo replays history
  const s2 = new Store(baseDoc())
  s2.commit({ op: 'setCanvasCells', sheet: 'c3', cells: { A1: { v: 'before' } } })
  // protected OUTSIDE the patch path, so the next undo has to cross the fence
  ;(s2.doc.sheets[2] as { protect?: unknown }).protect = { mode: 'block' }
  const r2: Hit[][] = []
  installGuard(s2, (_d, h) => r2.push(h))
  ok(s2.undo(), 'undo ran')
  ok(r2.length === 0, 'undo/redo never ask the guard (history replays whole or not at all)')
  ok((s2.doc.sheets[2] as CanvasSheet).cells.A1?.v === 1, 'the pre-protection edit was undone')
}

{
  console.log('the guard runs BEFORE the collaboration hook — a refused edit is never broadcast…')
  const { store } = rig()
  let seen = 0
  store.beforePatch(() => { seen++ })
  store.commit({ op: 'setCanvasCells', sheet: 'c1', cells: { A1: { v: 'no' } } })
  ok(seen === 0, 'beforePatch did not hear the refused edit')
  store.commit({ op: 'setCanvasCells', sheet: 'c1', cells: { B2: { v: 7, unlocked: true } } })
  ok(seen === 1, 'and does hear an allowed one')
}

{
  console.log('protectionHits reports one hit per fence, not one per cell…')
  const cells: Record<string, { v: number }> = {}
  for (let r = 1; r <= 100; r++) cells[`A${r}`] = { v: r }
  const hits = protectionHits(baseDoc(), [{ op: 'setCanvasCells', sheet: 'c1', cells }])
  ok(hits.length === 1 && hits[0].cell === 'A1', `a 100-cell paste is one hit naming the first cell (${hits.length})`)
}

{
  console.log('Locked: absence is locked; the field is deleted, not stored false…')
  const c1 = baseDoc().sheets[0] as CanvasSheet
  const p = lockPatch(c1, ['B2', 'A1'], true)!
  ok(p.op === 'setCanvasCells' && JSON.stringify((p as { cells: unknown }).cells) === '{"B2":{"v":5}}', `locking B2 deletes unlocked, A1 untouched: ${JSON.stringify((p as { cells: unknown }).cells)}`)
  const c3 = baseDoc().sheets[2] as CanvasSheet
  const u = lockPatch(c3, ['D4'], false)!
  ok(JSON.stringify((u as { cells: unknown }).cells) === '{"D4":{"unlocked":true}}', 'unlocking an empty cell creates it with only unlocked')
  const doc = baseDoc()
  applyPatch(doc, u)
  const back = lockPatch(doc.sheets[2] as CanvasSheet, ['D4'], true)!
  ok(JSON.stringify((back as { cells: unknown }).cells) === '{"D4":null}', 'and re-locking it removes the cell again (sparseness)')
}

// --- 5. collaboration ----------------------------------------------------------

class Replica {
  doc: DashDoc
  state: DashSync
  constructor(actor: string) {
    this.doc = baseDoc()
    this.state = new DashSync(actor)
    this.state.adopt(this.doc)
  }
  commit(patches: Patch[]): Op[] {
    const ops = this.state.local(this.doc, patches)
    for (const p of patches) applyPatch(this.doc, p)
    this.state.settle(this.doc)
    return ops
  }
  receive(ops: Op[]) { this.state.apply(this.doc, ops) }
  fp(): string { return snap(this.doc) }
}

{
  console.log('a collaborator\'s edit to a protected cell lands here (local UX, never a divergence)…')
  const A = new Replica('A')
  const B = new Replica('B')
  // B is an older build (or unprotected the sheet and re-protected it): it writes A1.
  const ops = B.commit([{ op: 'setCanvasCells', sheet: 'c1', cells: { A1: { v: 'peer' } } }])
  const store = new Store(A.doc)
  const refused: Hit[][] = []
  installGuard(store, (_d, h) => refused.push(h))
  A.receive(ops)
  store.changedRemotely()
  ok((A.doc.sheets[0] as CanvasSheet).cells.A1?.v === 'peer' && refused.length === 0, 'the remote op applied; the guard was not asked')
  ok(A.fp() === B.fp(), 'replicas converged')
}

{
  console.log('protection settings converge…')
  const A = new Replica('A')
  const B = new Replica('B')
  const oa = A.commit([protectSheetPatch(A.doc.sheets[2], 'warn')!, lockPatch(A.doc.sheets[2] as CanvasSheet, ['B2'], false)!])
  const ob = B.commit([addRangePatch(B.doc.sheets[2], { id: 'rb', ref: 'C1:C9', desc: 'Totals' }), protectSheetPatch(B.doc.sheets[0], null)!])
  A.receive(ob)
  B.receive(oa)
  ok(A.fp() === B.fp(), 'concurrent protect / unlock / range / unprotect converged')
  const c3 = A.doc.sheets[2] as CanvasSheet
  ok((c3 as { protect?: { mode?: string } }).protect?.mode === 'warn', 'A\'s protect survived')
  ok(c3.cells.B2?.unlocked === true, 'A\'s unlock survived')
  ok(((c3 as { protectedRanges?: unknown[] }).protectedRanges ?? []).length === 1, 'B\'s range survived')
  ok((A.doc.sheets[0] as { protect?: unknown }).protect === undefined, 'B\'s unprotect of Model reached A')
  // and concurrently on ONE register: last writer wins, the same on both
  const A2 = new Replica('A')
  const B2 = new Replica('B')
  const x = A2.commit([protectSheetPatch(A2.doc.sheets[0], 'warn')!])
  const y = B2.commit([protectSheetPatch(B2.doc.sheets[0], null)!])
  A2.receive(y)
  B2.receive(x)
  ok(A2.fp() === B2.fp(), 'protect vs unprotect of the same sheet at once: both replicas agree')
}

{
  console.log('the filter of a protected spreadsheet…')
  const { allowFilterPatch } = await import('../dash/src/protect.ts')
  const { applyPatch } = await import('../dash/src/store.ts')
  const doc = baseDoc(), s = doc.sheets[2] as CanvasSheet, on = { op: 'setSheetProps', sheet: s.id, props: { filter: { ref: 'A1:C9', n: 1 }, 'filterBy:a': { n: 1, c: 0, where: { op: 'notEmpty' }, hidden: [[2, 3]] } } } as never
  applyPatch(doc, protectSheetPatch(s, 'block')!)
  ok(protectionHits(doc, [on]).length > 0, 'is not to be changed')
  applyPatch(doc, allowFilterPatch(s, true)!)
  ok(protectionHits(doc, [on]).length === 0, '…unless its owner lets people filter')
  ok(protectionHits(doc, [{ op: 'setSheetProps', sheet: s.id, props: { filter: { n: 1 }, name: 'X' } } as never]).length > 0, '…and nothing else goes through with it')
  applyPatch(doc, protectSheetPatch(s, 'warn')!)
  ok((s as unknown as { protect: unknown }).protect !== null && JSON.stringify((s as unknown as { protect: unknown }).protect) === '{"mode":"warn","filter":true}', 'another mode keeps that')
  applyPatch(doc, allowFilterPatch(s, false)!)
  ok(protectionHits(doc, [on]).length > 0 && allowFilterPatch(s, false) === null, 'and it can be taken back')
}

{
  console.log('an older build round-trips the fields (additive)…')
  const doc = baseDoc()
  const text = JSON.stringify(doc)
  ok(text.includes('"protect":{"mode":"block"}') && text.includes('"unlocked":true') && text.includes('"protectedRanges"'), 'the fields are plain JSON on the sheet and the cell')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
