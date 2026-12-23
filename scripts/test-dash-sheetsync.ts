#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash SHEET-STRUCTURE convergence rig: adding, deleting and reordering
// whole sheets (tabs) under collaboration.
//
//   node scripts/test-dash-sheetsync.ts
//   SEEDS=200 STEPS=300 ACTORS=4 node scripts/test-dash-sheetsync.ts
//   SEED_ONLY=17 node scripts/test-dash-sheetsync.ts
//
// THE BUG THIS PINS. The tab strip, import, duplicate, Convert to range and the
// undo of every one of them change the sheet list through two store patches:
// `setSheet` (add, remove, replace) and `reorderSheets`. The engine had no arm
// for either, so both fell through `localOne`'s default to the whole-state
// snapshot fallback — and a snapshot carries no birth, no tombstone and no
// order key for a change that was never minted as an op:
//
//   - a NEW sheet reached a peer with no `pos` key, so it sorted FIRST there
//     (an empty key) while its author showed it where it was added;
//   - a DELETED sheet left no tombstone, so the peer, merging a snapshot that
//     simply lacked it, kept it — and handed it back to everyone on the next
//     exchange (the "resurrection");
//   - a REORDER moved nobody's `pos` register, so the next structural apply on
//     the author snapped its own tabs back to the old order.
//
// The engine already had sheet insert / delete / order ops (`ins`, `del`,
// `ord` on `s␟<id>` nodes) and the dataset and spreadsheet rigs exercise them
// through `sheetIns`/`sheetDel` directly. What this rig adds is that the
// PATCHES THE APP COMMITS reach them: every edit below goes through
// `state.local(doc, patches)` exactly as session.ts's beforePatch tap does,
// and a patch the engine still cannot express is delivered the way the session
// delivers it — as a state snapshot merged with `mergeSnapshot`.
//
// THE RULE for an edit racing a delete: DELETE WINS (docs/dash-collab.md §6.3,
// and slides' rule for a slide). Undoing the delete re-inserts the sheet as
// the deleter saw it, with a fresh birth that out-stamps the tombstone.

import { DashSync, committable } from '../dash/src/sync/crdt.ts'
import type { Op, SyncStateJSON } from '../dash/src/sync/crdt.ts'
import { applyPatch } from '../dash/src/store.ts'
import type { Patch } from '../dash/src/store.ts'
import type { CanvasSheet, DashDoc, Sheet, TableSheet } from '../dash/src/model.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) {
    failures++
    console.error(`  ✗ ${msg}`)
  }
}

function mulberry32(seed: number) {
  let t = seed >>> 0
  return () => {
    t += 0x6d2b79f5
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o)
      .sort()
      .filter((k) => o[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(v)
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

/** two spreadsheets and a dataset — both kinds share the one sheet list */
function baseDoc(): DashDoc {
  return {
    format: 'bento/dash',
    version: 1,
    docId: 'doc-1',
    title: 'Rig workbook',
    sheets: [
      { id: 'c1', name: 'Model', kind: 'canvas', cells: { A1: { v: 'Region' }, B2: { v: 1200 } } } as unknown as CanvasSheet,
      { id: 'c2', name: 'Scratch', kind: 'canvas', cells: { A1: { v: 'note' } } } as unknown as CanvasSheet,
      {
        id: 't1', name: 'Data', kind: 'table',
        rids: [[1, 3]],
        columns: [{ id: 'k', name: 'K', type: 'text' }, { id: 'n', name: 'N', type: 'number' }],
        data: { k: { enc: 'raw', v: ['a', 'b', 'c'] }, n: { enc: 'raw', v: [1, 2, 3] } },
        steps: [],
      } as unknown as TableSheet,
    ],
    modified: 'never',
  } as unknown as DashDoc
}

const canvasOf = (id: string, text: string): CanvasSheet =>
  ({ id, name: id, kind: 'canvas', cells: { A1: { v: text } } }) as unknown as CanvasSheet
const tableOf = (id: string): TableSheet => ({
  id, name: id, kind: 'table', rids: [[1, 2]],
  columns: [{ id: `${id}-a`, name: 'A', type: 'text' }],
  data: { [`${id}-a`]: { enc: 'raw', v: [null, null] } },
  steps: [],
}) as unknown as TableSheet

/** a message on the wire: ops, or the session's snapshot fallback */
type Msg = { ops: Op[] } | { snap: { doc: DashDoc; state: SyncStateJSON } }

class Replica {
  doc: DashDoc
  state: DashSync
  undoStack: Patch[][] = []
  actor: string
  counter = 0
  /** how many commits fell back to a whole-state snapshot */
  snaps = 0

  constructor(actor: string) {
    this.actor = actor
    this.doc = baseDoc()
    this.state = new DashSync(actor)
    this.state.adopt(this.doc)
  }

  /** session.ts's path: filter, mint from the PRE-state, apply, settle, and
   *  ship a snapshot when the engine could not express a patch */
  private run(patches: Patch[], record: boolean): Msg[] {
    const list = patches.filter((p) => committable(this.doc, p))
    if (!list.length) return []
    const ops = this.state.local(this.doc, list)
    const inverse: Patch[] = []
    for (const p of list) inverse.unshift(applyPatch(this.doc, p).inverse)
    ops.push(...(this.state.untie?.(this.doc) ?? [])) // (a build from before it has none)
    this.state.settle(this.doc)
    if (record) this.undoStack.push(inverse)
    const out: Msg[] = []
    if (ops.length) out.push({ ops })
    if (this.state.unsynced) {
      this.state.unsynced = false
      this.snaps++
      out.push({ snap: this.snapshot() })
    }
    return out
  }

  commit(patches: Patch[]): Msg[] { return this.run(patches, true) }

  undo(): Msg[] {
    const e = this.undoStack.pop()
    return e ? this.run(e, false) : []
  }

  // --- the tab strip's own patches (tabs.ts / main.ts) ---
  addSheet(sheet: Sheet, at?: number): Msg[] {
    return this.commit([{ op: 'setSheet', id: sheet.id, sheet, ...(at === undefined ? {} : { at }) }])
  }
  delSheet(id: string): Msg[] { return this.commit([{ op: 'setSheet', id, sheet: undefined }]) }
  reorder(order: string[]): Msg[] { return this.commit([{ op: 'reorderSheets', order }]) }

  receive(msgs: Msg[]) {
    for (const m of msgs) {
      if ('ops' in m) this.state.apply(this.doc, clone(m.ops))
      else this.state.mergeSnapshot(this.doc, clone(m.snap.doc), clone(m.snap.state))
    }
  }

  snapshot(): { doc: DashDoc; state: SyncStateJSON } {
    return { doc: clone(this.doc), state: clone(this.state.toJSON()) }
  }

  ids(): string { return this.doc.sheets.map((s) => s.id).join(',') }

  fingerprint(): string {
    const d = clone(this.doc) as unknown as Record<string, unknown>
    delete d.modified
    return stable(d)
  }

  stateFingerprint(): string {
    const j = this.state.toJSON() as unknown as Record<string, unknown>
    return stable({ regs: j.regs, pos: j.pos, births: j.births, tombs: j.tombs, base: j.base, vv: j.vv })
  }
}

const pair = () => [new Replica('A'), new Replica('B')] as const
const has = (r: Replica, id: string) => r.doc.sheets.some((s) => s.id === id)
const edit = (sheet: string, a1: string, v: unknown): Patch =>
  ({ op: 'setCanvasCells', sheet, cells: { [a1]: { v } } }) as Patch
/** both ways, then a snapshot exchange both ways (anti-entropy — what a
 *  relay catch-up or a fork merge does), so a sheet that survives only as
 *  stale snapshot content is caught resurrecting */
function settle(A: Replica, B: Replica, a: Msg[], b: Msg[]) {
  A.receive(b)
  B.receive(a)
  const sa = A.snapshot()
  const sb = B.snapshot()
  A.receive([{ snap: sb }])
  B.receive([{ snap: sa }])
}
function same(A: Replica, B: Replica, what: string) {
  ok(A.ids() === B.ids(), `${what}: sheet order converged (A ${A.ids()} / B ${B.ids()})`)
  ok(A.fingerprint() === B.fingerprint(), `${what}: workbooks converged`)
  ok(A.stateFingerprint() === B.stateFingerprint(), `${what}: sync states converged`)
}

// ---------------------------------------------------------------------------
// targeted semantics
// ---------------------------------------------------------------------------
{
  console.log('adding a sheet mints a sheet insert, not a whole-state snapshot…')
  const A = new Replica('A')
  const msgs = A.addSheet(canvasOf('n1', 'x'), 1)
  const kinds = msgs.flatMap((m) => ('ops' in m ? m.ops.map((o) => o.op) : ['SNAPSHOT']))
  ok(kinds.length === 1 && kinds[0] === 'ins', `one ins op: ${JSON.stringify(kinds)}`)
  ok(A.snaps === 0, 'and the snapshot fallback is not armed')
  const del = A.delSheet('c2')
  const dk = del.flatMap((m) => ('ops' in m ? m.ops.map((o) => o.op) : ['SNAPSHOT']))
  ok(dk.length === 1 && dk[0] === 'del', `deleting a sheet mints one del op: ${JSON.stringify(dk)}`)
  const re = A.reorder(['t1', 'n1', 'c1'])
  const rk = re.flatMap((m) => ('ops' in m ? m.ops.map((o) => o.op) : ['SNAPSHOT']))
  ok(rk.length > 0 && rk.every((k) => k === 'ord'), `reordering mints ord ops only: ${JSON.stringify(rk)}`)
  ok(A.snaps === 0, 'none of the three armed the snapshot fallback')
}
{
  console.log('a new sheet lands where its author put it, on every replica…')
  const [A, B] = pair()
  const a = A.addSheet(canvasOf('n1', 'new'), 1)
  const b = B.commit([edit('c1', 'C3', 42)])
  settle(A, B, a, b)
  same(A, B, 'add vs concurrent edit')
  ok(B.ids() === 'c1,n1,c2,t1', `new sheet second, not first, on the peer: ${B.ids()}`)
  ok((B.doc.sheets[0] as CanvasSheet).cells.C3?.v === 42, 'and the concurrent edit survived')
}
{
  console.log('a deleted sheet does not resurrect on the peer…')
  const [A, B] = pair()
  const a = A.delSheet('c2')
  const b = B.commit([edit('c1', 'C3', 7)])
  settle(A, B, a, b)
  same(A, B, 'delete vs unrelated edit')
  ok(!has(B, 'c2'), `B dropped the deleted sheet: ${B.ids()}`)
  ok(!has(A, 'c2'), `and A did not get it back: ${A.ids()}`)
}
{
  console.log('delete wins over a concurrent edit INSIDE the deleted sheet…')
  const [A, B] = pair()
  const a = A.delSheet('c2')
  const b = B.commit([edit('c2', 'B5', 'mine')])
  settle(A, B, a, b)
  same(A, B, 'delete vs edit in the deleted sheet')
  ok(!has(A, 'c2') && !has(B, 'c2'), `sheet gone on both: A ${A.ids()} / B ${B.ids()}`)
}
{
  console.log('deleting a DATASET sheet converges too…')
  const [A, B] = pair()
  const a = A.delSheet('t1')
  const b = B.commit([{ op: 'setCells', sheet: 't1', col: 'n', rids: [2], v: [99] }])
  settle(A, B, a, b)
  same(A, B, 'dataset delete vs edit')
  ok(!has(A, 't1') && !has(B, 't1'), 'dataset sheet gone on both')
}
{
  console.log('undoing a sheet creation removes it from the peer (Convert to range / undo)…')
  const [A, B] = pair()
  const a1 = A.addSheet(canvasOf('n3', 'temp'))
  B.receive(a1)
  ok(has(B, 'n3'), 'peer received the new sheet')
  const a2 = A.undo()
  const b = B.commit([edit('c1', 'D1', 1)])
  settle(A, B, a2, b)
  same(A, B, 'add then undo')
  ok(!has(A, 'n3') && !has(B, 'n3'), `undone sheet gone on both: A ${A.ids()} / B ${B.ids()}`)
}
{
  console.log('undoing a sheet delete restores it at its place, on both…')
  const [A, B] = pair()
  const a1 = A.delSheet('c2')
  B.receive(a1)
  const a2 = A.undo()
  settle(A, B, a2, [])
  same(A, B, 'delete then undo')
  ok(A.ids() === 'c1,c2,t1' && B.ids() === 'c1,c2,t1', `restored in place: A ${A.ids()} / B ${B.ids()}`)
}
// One commit that changes the sheet list more than once. Every patch in a
// batch is minted against the PRE-batch doc, so without a running sheet order
// each add in the batch was keyed between the same two neighbours: equal
// order keys, which peers tie-break by sheet id while the author keeps the
// order the store spliced. The undo of a multi-sheet delete is such a batch
// (Start from scratch deletes every other sheet in one commit). The ids are
// chosen so the id tie-break gives the WRONG order (zz before aa).
const replicaOf = (actor: string, ids: string[]): Replica => {
  const r = new Replica(actor)
  r.doc = baseDoc()
  r.doc.sheets = ids.map((id) => canvasOf(id, id))
  r.state = new DashSync(actor)
  r.state.adopt(r.doc)
  return r
}
{
  console.log('undoing a multi-sheet delete restores every sheet in place, on both…')
  const A = replicaOf('A', ['s1', 'zz', 'aa', 's4'])
  const B = replicaOf('B', ['s1', 'zz', 'aa', 's4'])
  const a1 = A.commit([{ op: 'setSheet', id: 'zz', sheet: undefined }, { op: 'setSheet', id: 'aa', sheet: undefined }])
  B.receive(a1)
  ok(A.ids() === 's1,s4' && B.ids() === 's1,s4', `both sheets gone on both: A ${A.ids()} / B ${B.ids()}`)
  const a2 = A.undo()
  B.receive(a2)
  ok(A.ids() === 's1,zz,aa,s4' && B.ids() === 's1,zz,aa,s4', `undo restored the original order: A ${A.ids()} / B ${B.ids()}`)
  const ords = a2.flatMap((m) => ('ops' in m ? m.ops : [])).map((o) => (o as { ord?: string }).ord)
  ok(ords.length === 2 && ords[0] !== ords[1], `each re-insert has its own order key (${ords.join(' / ')})`)
  // a later structural op re-sorts both copies by key: still the same order
  const b = B.addSheet(canvasOf('q9', 'x'))
  settle(A, B, [], b)
  same(A, B, 'multi-sheet delete, undo, then a peer add')
  ok(A.ids() === 's1,zz,aa,s4,q9', `the order held after a re-sort: ${A.ids()}`)
}
{
  console.log('adding several sheets in one commit keeps the author\'s order on the peer…')
  const A = replicaOf('A', ['s1', 's4'])
  const B = replicaOf('B', ['s1', 's4'])
  const a = A.commit([
    { op: 'setSheet', id: 'zz', sheet: canvasOf('zz', 'z'), at: 1 },
    { op: 'setSheet', id: 'aa', sheet: canvasOf('aa', 'a'), at: 2 },
    { op: 'setSheet', id: 'mm', sheet: canvasOf('mm', 'm') },
    { op: 'setSheet', id: 'bb', sheet: canvasOf('bb', 'b'), at: 0 },
  ])
  const b = B.commit([edit('s4', 'A1', 'peer')])
  settle(A, B, a, b)
  same(A, B, 'multi-add batch')
  ok(A.ids() === 'bb,s1,zz,aa,s4,mm', `spliced order everywhere: A ${A.ids()} / B ${B.ids()}`)
}
{
  console.log('add, delete and reorder inside one commit…')
  const A = replicaOf('A', ['s1', 's2', 's3'])
  const B = replicaOf('B', ['s1', 's2', 's3'])
  const a = A.commit([
    { op: 'setSheet', id: 'zz', sheet: canvasOf('zz', 'z'), at: 1 },
    { op: 'setSheet', id: 's2', sheet: undefined },
    { op: 'reorderSheets', order: ['s3', 'zz', 's1'] },
    { op: 'setSheet', id: 'aa', sheet: canvasOf('aa', 'a'), at: 1 },
  ])
  const b = B.reorder(['s1', 's3', 's2'])
  settle(A, B, a, b)
  same(A, B, 'mixed structural batch')
  const a2 = A.undo()
  settle(A, B, a2, [])
  same(A, B, 'mixed structural batch, undone')
  ok(!has(A, 'zz') && !has(A, 'aa') && has(A, 's2'), `the undo removed the adds and restored the delete: ${A.ids()}`)
}
{
  console.log('a reorder converges and sticks on its author…')
  const [A, B] = pair()
  const a = A.reorder(['t1', 'c2', 'c1'])
  const b = B.addSheet(canvasOf('n2', 'b'))
  settle(A, B, a, b)
  same(A, B, 'reorder vs concurrent add')
  const rel = A.ids().split(',').filter((id) => id !== 'n2').join(',')
  ok(rel === 't1,c2,c1', `the reorder held on A: ${A.ids()}`)
  ok(has(A, 'n2') && has(B, 'n2'), 'and the concurrent add is on both')
}
{
  console.log('a reorder racing a delete of one of the moved sheets…')
  const [A, B] = pair()
  const a = A.delSheet('c1')
  const b = B.reorder(['t1', 'c1', 'c2'])
  settle(A, B, a, b)
  same(A, B, 'delete vs reorder')
  ok(!has(A, 'c1') && !has(B, 'c1'), 'a move never resurrects')
  ok(A.ids() === 't1,c2', `the surviving order is the reorder's: ${A.ids()}`)
}
{
  console.log('two people add a sheet at the same place — both kept, one order…')
  const [A, B] = pair()
  const a = A.addSheet(canvasOf('nA', 'a'), 1)
  const b = B.addSheet(tableOf('nB'), 1)
  settle(A, B, a, b)
  same(A, B, 'concurrent adds')
  ok(has(A, 'nA') && has(A, 'nB'), `both new sheets kept: ${A.ids()}`)
  ok(A.ids().startsWith('c1,') && A.ids().endsWith(',c2,t1'), `both between c1 and c2: ${A.ids()}`)
}
{
  console.log('rows written into a freshly-added dataset sheet reach the peer…')
  const [A, B] = pair()
  const a1 = A.addSheet(tableOf('nT'), 0)
  B.receive(a1)
  const b = B.commit([{ op: 'insertRows', sheet: 'nT', rids: [500], at: [1], values: { 'nT-a': ['hi'] } }])
  const a2 = A.commit([{ op: 'setCells', sheet: 'nT', col: 'nT-a', rids: [1], v: ['top'] }])
  settle(A, B, a2, b)
  same(A, B, 'new dataset sheet edited on both')
  ok(A.ids() === 'nT,c1,c2,t1', `added first because it was added first: ${A.ids()}`)
}
{
  // A pivot's fields and a rewritten spreadsheet replace the sheet in place. That
  // went as a snapshot, and a snapshot merges only registers: it reached nobody.
  console.log('replacing a sheet in place reaches everyone…')
  const [A, B] = [new Replica('A'), new Replica('B')]
  const early = B.commit([{ op: 'setCanvasCells', sheet: 'c2', cells: { C3: { v: 'typed at the same moment' } } }])
  const msgs = A.commit([
    { op: 'setSheet', id: 'c2', sheet: canvasOf('c2', 'rewritten') },
    { op: 'setView', id: 'v1', view: { id: 'v1', name: 'Board', tiles: [] } as never },
    { op: 'setView', id: 'v2', view: { id: 'v2', name: 'Second', tiles: [] } as never },
    { op: 'setDocProps', props: { chart: { type: 'bar' } } },
  ])
  ok(A.snaps === 0 && msgs.every((m) => 'ops' in m), 'as ordinary ops')
  B.receive(msgs)
  A.receive(early)
  ok(A.fingerprint() === B.fingerprint(), 'with somebody typing in it at the same moment, both end the same')
  ok(B.doc.sheets.map((s) => s.id).join() === 'c1,c2,t1', 'and it keeps its place among the tabs')
  ok((B.doc as unknown as { views: unknown[] }).views?.length === 2 && !!(B.doc as unknown as { chart: unknown }).chart, 'dashboards and the chart arrive too')
  B.receive(A.undo())
  ok(A.fingerprint() === B.fingerprint() && !(B.doc as unknown as { chart?: unknown }).chart, 'and so does undoing them')
  // The safety net stays for what the engine cannot express: a dataset's rows
  // and columns have keys of their own, which a replacement would have to retire.
  const armed = A.commit([{ op: 'setSheet', id: 't1', sheet: tableOf('t1') }])
  ok(A.snaps === 1 && armed.some((m) => 'snap' in m), 'replacing a DATASET in place still falls back to the snapshot')
  const none = A.commit([{ op: 'setSheet', id: 'nope', sheet: undefined }])
  ok(none.length === 0, 'removing a sheet that is not there mints nothing')
}

{
  // A deletes the tab and undoes it; meanwhile B, who still has it, adds to it. The
  // re-insert is the tab as A had it (§6.3), plus whatever was added after it.
  console.log('a tab deleted and brought back while somebody adds rows and columns to it…')
  const row = (rid: number, v: string): Patch => ({ op: 'insertRows', sheet: 't1', rids: [rid], at: [1], values: { k: [v] } }) as Patch
  const col = (id: string): Patch => ({ op: 'addColumn', sheet: 't1', at: 0, column: { id, name: id, type: 'text' }, data: { enc: 'raw', v: ['x', 'y', 'z'] } }) as Patch
  for (const [what, late] of [['before the undo', false], ['after it', true]] as const) {
    const [A, B, C] = [new Replica('A'), new Replica('B'), new Replica('C')]
    const ahead = late ? Array.from({ length: 9 }, (_, i) => B.commit([edit('c1', 'Z9', i)])) : [] // B's clock is ahead: its edits out-rank the undo
    const b1 = B.commit([col('nc')]), b2 = B.commit([row(501, 'new')]), b3 = B.commit([{ op: 'setColumn', sheet: 't1', col: 'k', patch: { name: 'Renamed' } }]), b4 = B.commit([{ op: 'setOverrides', sheet: 't1', keys: ['n:2'], v: [{ bold: true }] } as Patch])
    const a1 = A.delSheet('t1'), a2 = A.undo()
    for (const m of ahead) { A.receive(m); C.receive(m) }
    A.receive(b1); A.receive(b2); A.receive(b3); A.receive(b4) // after the undo
    B.receive(a1); B.receive(a2) // before it was deleted there
    C.receive(a1); C.receive(b1); C.receive(b2); C.receive(b3); C.receive(b4); C.receive(a2) // while it was gone
    ok(A.fingerprint() === B.fingerprint() && B.fingerprint() === C.fingerprint(), `${what}: in whatever order they hear of it, all three have the same tab`)
  }
}

// ---------------------------------------------------------------------------
// random convergence runs
// ---------------------------------------------------------------------------
{
  console.log('random convergence runs…')
  const SEEDS = parseInt(process.env.SEEDS ?? '40', 10)
  const SEED_ONLY = process.env.SEED_ONLY ? parseInt(process.env.SEED_ONLY, 10) : 0
  const STEPS = parseInt(process.env.STEPS ?? '140', 10)
  const ACTORS = parseInt(process.env.ACTORS ?? '3', 10)
  let diverged = 0
  for (let seed = SEED_ONLY || 1; seed <= (SEED_ONLY || SEEDS); seed++) {
    const rnd = mulberry32(seed * 104729)
    const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)]
    const N = ACTORS
    const reps = Array.from({ length: N }, (_, i) => new Replica(`a${i}`))
    const queues = new Map<string, Msg[][]>()
    const qk = (f: number, t: number) => `${f}>${t}`
    for (let f = 0; f < N; f++) for (let t = 0; t < N; t++) if (f !== t) queues.set(qk(f, t), [])
    // every sheet id ever minted, so a delete never reuses one (tabs.ts mints
    // fresh ids; ids are identity)
    for (let s = 0; s < STEPS; s++) {
      if (rnd() < 0.5) {
        const i = Math.floor(rnd() * N)
        const r = reps[i]
        const dice = rnd()
        const sheets = r.doc.sheets
        let msgs: Msg[] = []
        if (dice < 0.1) msgs = r.undo()
        else if (dice < 0.13) {
          const c = pick(sheets.filter((x) => x.kind === 'canvas'))
          if (c) msgs = r.commit([{ op: 'setSheet', id: c.id, sheet: canvasOf(c.id, `again ${r.counter++}`) }])
        } else if (dice < 0.15) {
          const id = pick(['v1', 'v2'])
          msgs = r.commit([{ op: 'setView', id, view: { id, name: `V${r.counter++}`, tiles: [] } as never }])
        } else if (dice < 0.22) {
          // one to three sheets in ONE commit — a batch keys each add
          // against the list as the earlier adds left it
          const adds: Patch[] = []
          const k = rnd() < 0.6 ? 1 : 2 + Math.floor(rnd() * 2)
          for (let j = 0; j < k; j++) {
            const id = `${r.actor}x${r.counter++}`
            const sh = rnd() < 0.6 ? canvasOf(id, id) : tableOf(id)
            const at = rnd() < 0.5 ? Math.floor(rnd() * (sheets.length + j + 1)) : undefined
            adds.push({ op: 'setSheet', id, sheet: sh, ...(at === undefined ? {} : { at }) })
          }
          msgs = r.commit(adds)
        } else if (dice < 0.32) {
          // one sheet, or several in ONE commit (whose undo re-adds them in
          // one batch — Start from scratch and its undo)
          if (sheets.length > 1) {
            const k = rnd() < 0.6 ? 1 : Math.min(sheets.length - 1, 2 + Math.floor(rnd() * 2))
            const ids = sheets.map((x) => x.id)
            const gone: Patch[] = []
            for (let j = 0; j < k; j++) gone.push({ op: 'setSheet', id: ids.splice(Math.floor(rnd() * ids.length), 1)[0], sheet: undefined })
            msgs = r.commit(gone)
          }
        } else if (dice < 0.42) {
          const order = sheets.map((x) => x.id)
          for (let k = order.length - 1; k > 0; k--) {
            const j = Math.floor(rnd() * (k + 1))
            ;[order[k], order[j]] = [order[j], order[k]]
          }
          msgs = r.reorder(order)
        } else if (dice < 0.47) {
          if (sheets.length) msgs = r.commit([{ op: 'setSheetProps', sheet: pick(sheets).id, props: { name: `n${Math.floor(rnd() * 99)}` } }])
        } else {
          const cs = sheets.filter((x) => x.kind === 'canvas')
          const ts = sheets.filter((x) => x.kind === 'table') as TableSheet[]
          if (cs.length && rnd() < 0.6) {
            msgs = r.commit([edit(pick(cs).id, `${pick(['A', 'B', 'C'])}${1 + Math.floor(rnd() * 4)}`, Math.floor(rnd() * 999))])
          } else if (ts.length) {
            const t = pick(ts)
            const rids: number[] = []
            for (const [a, c] of t.rids) for (let k = 0; k < c; k++) rids.push(a + k)
            if (rids.length && t.columns.length) {
              msgs = r.commit([{ op: 'setCells', sheet: t.id, col: pick(t.columns).id, rids: [pick(rids)], v: [Math.floor(rnd() * 999)] }])
            }
          }
        }
        if (msgs.length) for (let t = 0; t < N; t++) if (t !== i) queues.get(qk(i, t))!.push(msgs)
      } else {
        const edges = [...queues.entries()].filter(([, q]) => q.length)
        if (!edges.length) continue
        const [key, q] = edges[Math.floor(rnd() * edges.length)]
        reps[parseInt(key.split('>')[1], 10)].receive(q.shift()!)
      }
    }
    let moved = true
    while (moved) {
      moved = false
      for (const [key, q] of queues) {
        if (!q.length) continue
        moved = true
        reps[parseInt(key.split('>')[1], 10)].receive(q.shift()!)
      }
    }
    const fp0 = reps[0].fingerprint()
    const st0 = reps[0].stateFingerprint()
    let bad = false
    for (let i = 1; i < N; i++) {
      if (reps[i].ids() !== reps[0].ids()) bad = true
      if (reps[i].fingerprint() !== fp0 || reps[i].stateFingerprint() !== st0) bad = true
    }
    if (bad) {
      diverged++
      if (diverged <= 3) {
        console.error(`    seed ${seed}: ${reps.map((r) => `${r.actor}[${r.ids()}]`).join(' ')}`)
        const diff = (what: string, x: string, y: string) => {
          if (x === y) return
          let d = 0
          while (d < x.length && x[d] === y[d]) d++
          console.error(`    ${what} differs @${d}:\n      r0: …${x.slice(Math.max(0, d - 100), d + 160)}\n      rN: …${y.slice(Math.max(0, d - 100), d + 160)}`)
        }
        for (let i = 1; i < N; i++) {
          diff(`workbook r${i}`, fp0, reps[i].fingerprint())
          diff(`state r${i}`, st0, reps[i].stateFingerprint())
        }
      }
    }
    ok(!bad, `seed ${seed}: replicas converged (sheet order, workbook, sync state)`)
  }
}

console.log(`\n${failures ? `${failures} FAILURES` : 'ALL PASS'} (${checks} checks)`)
if (failures) process.exit(1)
