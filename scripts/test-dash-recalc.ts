#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash INCREMENTAL RECALCULATION — an edit recomputes what depends on it,
// and gets exactly the answer recomputing everything would.
//
//   node scripts/test-dash-recalc.ts
//
// WHAT THIS PROVES.
//
//   SAME ANSWER     over seeded random edit sequences on a workbook of three
//                   grids, a dataset with calculated columns and defined names —
//                   cross-sheet references, ranges, spills, IF branches that
//                   change what they read, errors, self-references and cycles,
//                   undo and redo, typing runs, a collaborator's edits and a
//                   renamed sheet — every value, every cycle and every spill
//                   the incremental path holds equals `recalcWorkbook` over the
//                   same document, after every step. Fixed seeds: a failure
//                   names its seed and step and replays.
//   LESS WORK       an edit re-evaluates its dependents and nothing else (the
//                   count is read off the result, not inferred from time), and
//                   anything the incremental path cannot follow — a structural
//                   edit, an array result — falls back to the full one, which
//                   is the control.
//   EVERY PATH      local edit, paste, typing run, undo, redo, and a
//                   collaborator's cell edit arriving through a real
//                   SyncSession (op apply) go incremental; a snapshot or a
//                   dataset edit recomputes everything.
//   FAST ENOUGH     one edit on a 250k-cell grid recomputes in under 50 ms.
//
// ON THE BASE (no liverecalc.ts) the rig measures what the app did there —
// the full recalculation on every edit — so the LESS WORK, EVERY PATH and FAST
// ENOUGH rows run and go red rather than the rig dying on an import.

import { registerHooks } from 'node:module'
registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

// An in-process BroadcastChannel, so two real SyncSessions can talk.
const bus = new Map<string, Set<FakeChannel>>()
class FakeChannel {
  name: string
  onmessage: ((ev: { data: unknown }) => void) | null = null
  constructor(name: string) { this.name = name; (bus.get(name) ?? bus.set(name, new Set()).get(name)!).add(this) }
  postMessage(data: unknown) {
    for (const c of bus.get(this.name) ?? []) if (c !== this) c.onmessage?.({ data: JSON.parse(JSON.stringify(data)) })
  }
  close() { bus.get(this.name)?.delete(this) }
}
;(globalThis as { BroadcastChannel: unknown }).BroadcastChannel = FakeChannel

const { recalcWorkbook, workbookSources } = await import('../dash/src/cellformula.ts')
type CellRecalc = import('../dash/src/cellformula.ts').CellRecalc
const { Store, applyPatch } = await import('../dash/src/store.ts')
type Patch = import('../dash/src/store.ts').Patch
type DashDoc = import('../dash/src/model.ts').DashDoc
const { colToLetters } = await import('../dash/src/a1.ts')
const { isErr } = await import('../dash/src/formula.ts')
const { SyncSession } = await import('../dash/src/sync/session.ts')

interface Live {
  results(): Map<string, CellRecalc>
  sheet(id: string): CellRecalc
  last: { mode: string; why?: string; evaluated: number }
}
type StoreT = InstanceType<typeof Store>

/** What the base did on every edit: everything. */
class FullEveryTime implements Live {
  last = { mode: 'full', why: 'base: no incremental path', evaluated: 0 }
  private store: StoreT
  constructor(store: StoreT) { this.store = store }
  results() {
    const r = recalcWorkbook(workbookSources(this.store.doc), this.store.doc.modified)
    let n = 0
    for (const v of r.values()) n += v.order.length
    this.last = { mode: 'full', why: 'base: no incremental path', evaluated: n }
    return r
  }
  sheet(id: string) { return this.results().get(id) ?? { values: new Map(), cycles: [], order: [], spills: new Map() } }
}
let mkLive: (s: StoreT) => Live
try {
  const { LiveRecalc } = await import('../dash/src/liverecalc.ts')
  mkLive = (s) => new LiveRecalc(s)
} catch {
  console.log('(liverecalc.ts is not here: measuring the full recalculation on every edit, as the base app does)')
  mkLive = (s) => new FullEveryTime(s)
}

let checks = 0
let failures = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const show = (v: unknown): string =>
  isErr(v) ? `ERR ${String(v)} ${(v as { why?: string }).why ?? ''}` : `${typeof v}:${JSON.stringify(v)}`

/** The first way two workbook results differ, or null when they agree. */
function differ(a: Map<string, CellRecalc>, b: Map<string, CellRecalc>): string | null {
  const ids = new Set([...a.keys(), ...b.keys()])
  for (const id of ids) {
    const x = a.get(id)
    const y = b.get(id)
    const xv = x?.values ?? new Map()
    const yv = y?.values ?? new Map()
    for (const k of new Set([...xv.keys(), ...yv.keys()])) {
      if (xv.has(k) !== yv.has(k)) return `${id} ${k}: incremental ${xv.has(k) ? show(xv.get(k)) : 'absent'}, full ${yv.has(k) ? show(yv.get(k)) : 'absent'}`
      if (show(xv.get(k)) !== show(yv.get(k))) return `${id} ${k}: incremental ${show(xv.get(k))}, full ${show(yv.get(k))}`
    }
    const xc = [...(x?.cycles ?? [])].sort().join(' ')
    const yc = [...(y?.cycles ?? [])].sort().join(' ')
    if (xc !== yc) return `${id} cycles: incremental [${xc}], full [${yc}]`
    const xs = [...(x?.spills ?? new Map())].map(([k, c]) => `${k}>${c.anchor}/${c.rows}x${c.cols}`).sort().join(' ')
    const ys = [...(y?.spills ?? new Map())].map(([k, c]) => `${k}>${c.anchor}/${c.rows}x${c.cols}`).sort().join(' ')
    if (xs !== ys) return `${id} spills: incremental [${xs}], full [${ys}]`
  }
  return null
}

const oracle = (doc: DashDoc) => recalcWorkbook(workbookSources(doc), doc.modified)

// --- the workbook --------------------------------------------------------------

const cv = (id: string, name: string, cells: Record<string, unknown>) => ({ id, name, kind: 'canvas', cells })
const data = () => ({
  id: 'data', name: 'Data', kind: 'table', rids: [[1, 4]], nextRid: 5, steps: [],
  columns: [
    { id: 'a', name: 'A', type: 'number' },
    { id: 'b', name: 'B', type: 'number', formula: 'A * 2' },
  ],
  data: { a: { enc: 'raw', v: [1, 2, 3, 4] }, b: { enc: 'raw', v: [null, null, null, null] } },
})
const workbook = (): DashDoc => ({
  format: 'bento/dash', version: 1, docId: 'recalc-rig', title: 'rig', modified: '2026-12-10T09:00:00.000Z',
  names: { Rate: { v: 0.5 }, Blk: { ref: 'Beta!A1:B3' } },
  sheets: [
    cv('alpha', 'Alpha', { A1: { v: 1 }, B2: { v: 2 }, C3: { f: '=A1+B2' } }),
    cv('beta', 'Beta', { A1: { v: 3 }, B1: { f: '=Alpha!C3*2' } }),
    cv('gamma', 'Gamma', { A1: { v: 5 } }),
    data(),
  ],
} as unknown as DashDoc)

// --- seeded random edits ---------------------------------------------------------

const GRIDS = ['alpha', 'beta', 'gamma']
const NAMES = ['Alpha', 'Beta', 'Gamma']
function randomEdit(rnd: () => number): Record<string, unknown> {
  const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)]
  const cell = () => `${colToLetters(Math.floor(rnd() * 7))}${1 + Math.floor(rnd() * 14)}`
  const range = () => {
    const c0 = Math.floor(rnd() * 5)
    const r0 = 1 + Math.floor(rnd() * 10)
    return `${colToLetters(c0)}${r0}:${colToLetters(c0 + Math.floor(rnd() * 3))}${r0 + Math.floor(rnd() * 8)}`
  }
  const other = () => pick(NAMES)
  const forms = [
    () => `=${cell()}+${cell()}`,
    () => `=SUM(${range()})`,
    () => `=${other()}!${cell()}*2`,
    () => `=SUM(${other()}!${range()})`,
    () => `=IF(${cell()}>3,${cell()},${cell()})`,
    () => `=COUNTBLANK(${range()})`,
    () => `=COUNTA(${range()})`,
    () => `=IFERROR(1/${cell()},-1)`,
    () => `=Rate*${cell()}`,
    () => `=SUM(Blk)+${cell()}`,
    () => `=Data!B${1 + Math.floor(rnd() * 4)}+${cell()}`,
    () => `=INDEX(${range()},3,1)`,
    () => `=Nope!A1+1`,
    () => `=SUMPRODUCT(${range()},${range()})`,
    () => `=TODAY()`,
  ]
  const out: Record<string, unknown> = {}
  const n = rnd() < 0.8 ? 1 : 2 + Math.floor(rnd() * 4)
  for (let i = 0; i < n; i++) {
    const r = rnd()
    const key = cell()
    // Array results are a few percent of formulas, as in a real workbook: an
    // edit near one falls back, so a generator full of them would compare the
    // full recalculation with itself.
    out[key] = r < 0.03 ? (rnd() < 0.5 ? `=${range()}*2` : `=TRANSPOSE(${range()})`)
      : r < 0.42 ? pick(forms)()
      : r < 0.8 ? { v: Math.floor(rnd() * 10) }
        : r < 0.86 ? { v: 'x' }
          : r < 0.9 ? { v: true }
            : r < 0.95 ? { bold: true }
              : null
    if (typeof out[key] === 'string') out[key] = { f: out[key] }
  }
  return out
}

console.log('\nsame answer: incremental == full recalculation over seeded edit sequences')
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
const STEPS = 160
const modes = { incremental: 0, full: 0, cached: 0 }
const why = new Map<string, number>()
for (const seed of SEEDS) {
  const rnd = mulberry32(seed * 2654435761)
  const store = new Store(workbook())
  const live = mkLive(store)
  let tick = 0
  // Every edit has its own clock reading, so NOW/TODAY see a new "modified".
  const clock = () => {
    tick++
    store.doc.modified = new Date(Date.UTC(2026, 11, 10, 9, 0, 0) + tick * 3_600_000 * 7).toISOString()
  }
  let bad: string | null = null
  let renamed = false
  const log: string[] = []
  for (let step = 0; step < STEPS && !bad; step++) {
    const r = rnd()
    const sheet = GRIDS[Math.floor(rnd() * (rnd() < 0.85 ? 2 : 3))]
    if (r < 0.62) {
      const cells = randomEdit(rnd)
      log.push(`commit ${sheet} ${JSON.stringify(cells)}`)
      store.commit({ op: 'setCanvasCells', sheet, cells } as Patch)
    } else if (r < 0.70) {
      const cells = randomEdit(rnd)
      const key = Object.keys(cells)[0]
      log.push(`type ${sheet} ${key}`)
      store.runEdit(`${sheet}:${key}`, { op: 'setCanvasCells', sheet, cells: { [key]: { v: 1 } } } as Patch)
      store.runEdit(`${sheet}:${key}`, { op: 'setCanvasCells', sheet, cells: { [key]: cells[key] } } as Patch)
    } else if (r < 0.79) {
      log.push('undo'); store.undo()
    } else if (r < 0.83) {
      log.push('redo'); store.redo()
    } else if (r < 0.90) {
      // a collaborator's cell edit, as the session applies it
      const cells = randomEdit(rnd)
      log.push(`remote ${sheet} ${JSON.stringify(cells)}`)
      const p = { op: 'setCanvasCells', sheet, cells } as Patch
      applyPatch(store.doc, p)
      store.changedRemotely(undefined, Object.keys(cells).map((key) => ({ sheet, key })))
    } else if (r < 0.93) {
      log.push('remote snapshot')
      ;(store.doc.sheets[0] as { cells: Record<string, unknown> }).cells.G14 = { v: Math.floor(rnd() * 10) }
      store.changedRemotely()
    } else if (r < 0.97) {
      log.push('dataset edit')
      store.commit({ op: 'setCells', sheet: 'data', col: 'a', rids: [1 + Math.floor(rnd() * 4)], v: [Math.floor(rnd() * 10)] } as Patch)
    } else {
      renamed = !renamed
      log.push(`rename Beta ${renamed}`)
      store.commit({ op: 'setSheetProps', sheet: 'beta', props: { name: renamed ? 'Beta2' : 'Beta' } } as Patch)
    }
    clock()
    if (rnd() < 0.25 && step < STEPS - 1) continue   // let several changes pile up
    const got = live.results()
    modes[live.last.mode as keyof typeof modes]++
    if (live.last.mode === 'full' && live.last.why) why.set(live.last.why, (why.get(live.last.why) ?? 0) + 1)
    bad = differ(got, oracle(store.doc))
    if (bad) bad = `step ${step} (${log[log.length - 1]}): ${bad}`
  }
  ok(bad === null, `seed ${seed}: ${STEPS} steps, every value, cycle and spill equal to the full recalculation${bad ? ` — ${bad}` : ''}`)
}
console.log(`  ·     results: ${modes.incremental} incremental, ${modes.full} full, ${modes.cached} cached`)
for (const [w, n] of [...why].sort((x, y) => y[1] - x[1])) console.log(`  ·       full because ${w}: ${n}`)
ok(modes.incremental > (modes.incremental + modes.full) / 2,
  `most recalculations in the random runs were incremental (${modes.incremental} of ${modes.incremental + modes.full}) — the comparison above exercised the incremental path, not only the fallback`)
ok([...why.keys()].some((w) => /array/.test(w)) && [...why.keys()].some((w) => /not a cell edit/.test(w)),
  'and the fallback ran too: for an array result and for a change that is not a cell edit')

// --- targeted rows ----------------------------------------------------------------

/** A grid of `rows` inputs in A, B = A*2 beside each, and one total. */
function column(rows: number): DashDoc {
  const cells: Record<string, unknown> = {}
  for (let r = 1; r <= rows; r++) {
    cells[`A${r}`] = { v: r }
    cells[`B${r}`] = { f: `=A${r}*2` }
  }
  cells.D1 = { f: `=SUM(B1:B${rows})` }
  cells.E1 = { f: '=Other!A1+1' }
  return {
    format: 'bento/dash', version: 1, docId: 'col', title: 'c', modified: '2026-12-10T09:00:00.000Z',
    sheets: [cv('g', 'Grid', cells), cv('o', 'Other', { A1: { v: 7 }, B1: { f: '=Grid!D1' } })],
  } as unknown as DashDoc
}
const set = (store: StoreT, sheet: string, cells: Record<string, unknown>) =>
  store.commit({ op: 'setCanvasCells', sheet, cells } as Patch)
const val = (live: Live, sheet: string, key: string) => live.sheet(sheet).values.get(key)
/** Write cells, recompute, and report how the recomputation went. */
const edit = (store: StoreT, live: Live, sheet: string, cells: Record<string, unknown>) => {
  set(store, sheet, cells)
  live.results()
  return { ...live.last }
}
/** The same, for an undo or redo. */
const after = (live: Live, act: () => unknown) => { act(); live.results(); return { ...live.last } }

console.log('\nless work: an edit re-evaluates its dependents and nothing else')
{
  const store = new Store(column(200))
  const live = mkLive(store)
  live.results()
  let r = edit(store, live, 'g', { A5: { v: 100 } })
  ok(r.mode === 'incremental' && r.evaluated === 3,
    `writing A5 re-evaluates B5, the total and the cross-sheet reader of the total — 3 of 202 formulas (mode ${r.mode}, ${r.evaluated} evaluated)`)
  ok(val(live, 'g', '3,0') === 2 * (200 * 201 / 2 - 5 + 100) && val(live, 'o', '1,0') === val(live, 'g', '3,0'),
    `and the total is right: ${String(val(live, 'g', '3,0'))}, and Other!B1 reads it`)
  r = edit(store, live, 'g', { C50: { v: 1 } })
  ok(r.mode === 'incremental' && r.evaluated === 0,
    `control: a cell nothing reads re-evaluates nothing (mode ${r.mode}, ${r.evaluated} evaluated)`)
  r = edit(store, live, 'o', { A1: { v: 8 } })
  ok(r.mode === 'incremental' && r.evaluated === 1 && val(live, 'g', '4,0') === 9,
    `a cross-sheet edit reaches its reader: Other!A1 → Grid!E1 = 9 (mode ${r.mode}, ${r.evaluated} evaluated)`)
  r = after(live, () => store.undo())
  ok(r.mode === 'incremental' && val(live, 'g', '4,0') === 8, `undo goes incremental and puts Grid!E1 back to 8 (mode ${r.mode})`)
  r = after(live, () => store.redo())
  ok(r.mode === 'incremental' && val(live, 'g', '4,0') === 9, `redo goes incremental too (mode ${r.mode})`)
  r = after(live, () => {
    store.runEdit('g:A9', { op: 'setCanvasCells', sheet: 'g', cells: { A9: { v: 1 } } } as Patch)
    store.runEdit('g:A9', { op: 'setCanvasCells', sheet: 'g', cells: { A9: { v: 12 } } } as Patch)
  })
  ok(r.mode === 'incremental' && val(live, 'g', '1,8') === 24, `a typing run goes incremental: B9 = 24 (mode ${r.mode})`)
  r = edit(store, live, 'g', { A10: { v: 1 }, A11: { v: 1 }, A12: { v: 1 } })
  ok(r.mode === 'incremental' && r.evaluated === 5, `a three-cell paste re-evaluates 3 rows, the total and its reader (mode ${r.mode}, ${r.evaluated} evaluated)`)
  r = after(live, () => store.commit({ op: 'setSheetProps', sheet: 'o', props: { name: 'Elsewhere' } } as Patch))
  ok(r.mode === 'full' && r.evaluated >= 202 && !differ(live.results(), oracle(store.doc)),
    `control: renaming a sheet recomputes everything (mode ${r.mode}, ${r.evaluated} evaluated) and agrees with the full recalculation`)
}

console.log('\nthe things a dependency graph gets wrong')
{
  const store = new Store(column(3))
  const live = mkLive(store)
  live.results()
  // an IF whose branch changes what it reads
  edit(store, live, 'g', { F1: { v: 1 }, G1: { f: '=IF(F1>0,H1,I1)' }, H1: { v: 10 }, I1: { v: 20 } })
  edit(store, live, 'g', { F1: { v: -1 } })
  ok(val(live, 'g', '6,0') === 20, 'an IF flips branch: =IF(F1>0,H1,I1) reads I1 = 20')
  let r = edit(store, live, 'g', { I1: { v: 30 } })
  ok(val(live, 'g', '6,0') === 30 && r.mode === 'incremental', `and an edit to the branch it flipped to reaches it: 30 (mode ${r.mode})`)
  // a range's clip moves when its column grows
  edit(store, live, 'g', { J1: { f: '=COUNTBLANK(A1:A9)' } })
  const before = val(live, 'g', '9,0')
  r = edit(store, live, 'g', { A8: { v: 1 } })
  ok(r.mode === 'incremental' && before === 0 && val(live, 'g', '9,0') === 4 && !differ(live.results(), oracle(store.doc)),
    `a column growing past a range's last row re-clips it: COUNTBLANK(A1:A9) ${String(before)} → ${String(val(live, 'g', '9,0'))}, as the full recalculation says (mode ${r.mode})`)
  r = edit(store, live, 'g', { A8: null })
  ok(r.mode === 'incremental' && val(live, 'g', '9,0') === 0 && !differ(live.results(), oracle(store.doc)),
    `and removing the bottom cell re-clips it back: ${String(val(live, 'g', '9,0'))} (mode ${r.mode})`)
  // cycles
  edit(store, live, 'g', { K1: { f: '=K2' }, K2: { f: '=K1' }, K3: { f: '=K1+1' } })
  const cyc = live.sheet('g')
  ok(String(cyc.values.get('10,0')) === '#CYCLE!' && String(cyc.values.get('10,2')) === '#CYCLE!' &&
    cyc.cycles.includes('10,2'), 'a cycle reads #CYCLE!, and so does a formula waiting on it')
  r = edit(store, live, 'g', { K1: { v: 5 } })
  ok(val(live, 'g', '10,1') === 5 && val(live, 'g', '10,2') === 6 && live.sheet('g').cycles.length === 0 &&
    r.mode === 'incremental', `breaking the cycle settles both: K2 = 5, K3 = 6, no cycles left (mode ${r.mode})`)
  r = edit(store, live, 'g', { K1: { f: '=K1' } })
  ok(String(val(live, 'g', '10,0')) === '#CYCLE!' && r.mode === 'incremental' && !differ(live.results(), oracle(store.doc)),
    `a self-reference is a cycle of one (mode ${r.mode})`)
  edit(store, live, 'g', { K1: { v: 5 } })
  // a spill: editing in it or under it falls back; a cell away from it does not
  edit(store, live, 'g', { L1: { f: '=A1:A3*10' } })
  r = edit(store, live, 'g', { L2: { v: 1 } })
  ok(r.mode === 'full' && String(val(live, 'g', '11,0')) === '#SPILL!' && !differ(live.results(), oracle(store.doc)),
    `writing into a spill blocks it, through the full recalculation (${r.why})`)
  edit(store, live, 'g', { L2: null })
  ok(val(live, 'g', '11,1') === 20 && !differ(live.results(), oracle(store.doc)), 'and clearing it lets the spill land again')
  r = edit(store, live, 'g', { A2: { v: 4 } })
  ok(r.mode === 'full' && val(live, 'g', '11,1') === 40, `an input of a spill falls back too, and the spill follows it (${r.why})`)
  r = edit(store, live, 'g', { C9: { v: 1 } })
  ok(r.mode === 'incremental' && !differ(live.results(), oracle(store.doc)), `a cell away from the spill stays incremental (mode ${r.mode})`)
  // NOW/TODAY re-evaluate on every edit
  edit(store, live, 'g', { N1: { f: '=NOW()' } })
  const t1 = val(live, 'g', '13,0')
  set(store, 'g', { C9: { v: 2 } })
  store.doc.modified = '2027-01-01T12:00:00.000Z'
  live.results()
  r = { ...live.last }
  ok(r.mode === 'incremental' && val(live, 'g', '13,0') !== t1 && !differ(live.results(), oracle(store.doc)),
    `NOW() moves with the document's time on an unrelated edit: ${String(t1)} → ${String(val(live, 'g', '13,0'))} (mode ${r.mode})`)
}

console.log('\nevery path: a collaborator\'s cell edit through a real sync session')
{
  const a = new Store(column(50))
  const b = new Store(JSON.parse(JSON.stringify(column(50))) as DashDoc)
  new SyncSession(a)
  new SyncSession(b)
  const live = mkLive(b)
  live.results()
  let r = after(live, () => set(a, 'g', { A7: { v: 1000 } }))
  ok(r.mode === 'incremental' && r.evaluated === 3 && val(live, 'g', '1,6') === 2000 && !differ(live.results(), oracle(b.doc)),
    `a collaborator's cell edit (op apply) re-evaluates its 3 dependents on the receiver (mode ${r.mode}, ${r.evaluated} evaluated) and equals the full recalculation`)
  r = after(live, () => a.undo())
  ok(r.mode === 'incremental' && val(live, 'g', '1,6') === 14 && !differ(live.results(), oracle(b.doc)),
    `their undo arrives as ops and goes incremental too: B7 back to 14 (mode ${r.mode})`)
  r = after(live, () => a.commit({ op: 'setSheetProps', sheet: 'o', props: { name: 'Renamed' } } as Patch))
  ok(r.mode === 'full' && !differ(live.results(), oracle(b.doc)), `control: their rename recomputes everything (mode ${r.mode}: ${r.why})`)
}

console.log('\nthe store\'s journal')
{
  const s = new Store(column(3)) as StoreT & { changeSeq?: number; changesSince?(n: number): Array<{ sheet: string; key: string }> | null }
  const at = s.changeSeq ?? 0
  set(s, 'g', { A1: { v: 9 }, C2: { v: 1 } })
  ok(JSON.stringify(s.changesSince?.(at)) === '[{"sheet":"g","key":"A1"},{"sheet":"g","key":"C2"}]', 'a cell write journals exactly the keys it wrote')
  const mid = s.changeSeq ?? 0
  s.commit({ op: 'setSheetProps', sheet: 'o', props: { name: 'X' } } as Patch)
  ok(s.changesSince?.(mid) === null && Array.isArray(s.changesSince?.(s.changeSeq ?? 0)), 'a change that is not a cell write journals "everything"; nothing since is an empty list')
  const t = s.changeSeq ?? 0
  s.touch()
  ok(s.changesSince?.(t) === null, 'a direct write announced with touch() journals "everything"')
  const r = s.changeSeq ?? 0
  s.replaceDoc(column(3))
  ok(s.changesSince?.(r) === null, 'a replaced document journals "everything"')
  const old = s.changeSeq ?? 0
  for (let i = 0; i < 300; i++) set(s, 'g', { A1: { v: i } })
  ok(s.changesSince?.(old) === null && (s.changesSince?.((s.changeSeq ?? 0) - 1)?.length ?? 0) === 1,
    'a reader further behind than the journal remembers is told to recompute everything')
}

console.log('\nfast enough: one edit on a 250k-cell grid')
{
  // 22,727 rows × 11 columns: ten inputs and K = SUM(A:J) per row, one grand
  // total. The shape the browser audit measured at 2.3 s an edit.
  const ROWS = 22_727
  const cells: Record<string, unknown> = {}
  let total = 0
  for (let r = 1; r <= ROWS; r++) {
    for (let c = 0; c < 10; c++) {
      const v = (r * 7 + c) % 100
      cells[`${colToLetters(c)}${r}`] = { v }
      total += v
    }
    cells[`K${r}`] = { f: `=SUM(A${r}:J${r})` }
  }
  cells.L1 = { f: `=SUM(K1:K${ROWS})` }
  const store = new Store({
    format: 'bento/dash', version: 1, docId: 'big', title: 'big', modified: '2026-12-10T09:00:00.000Z',
    sheets: [cv('big', 'Big', cells)],
  } as unknown as DashDoc)
  const live = mkLive(store)
  const t0 = performance.now()
  live.results()
  const open = performance.now() - t0
  ok(val(live, 'big', '11,0') === total, `opened: ${ROWS * 11} cells, ${ROWS + 1} formulas, total ${total} (${open.toFixed(0)} ms)`)
  // BUDGET. The maintainer's target is under 50 ms per edit at 250k cells, in
  // the browser, keystroke to repaint. The recalculation alone measures a few
  // ms on a laptop; 50 ms leaves room for a slow CI runner, and the full
  // recalculation it replaces takes over a second here — twenty times over.
  const BUDGET = 50
  const times: number[] = []
  for (const [i, v] of [[5, 1000], [9000, 0], [22_000, 55]] as Array<[number, number]>) {
    const was = (cells[`C${i}`] as { v: number }).v
    set(store, 'big', { [`C${i}`]: { v } })
    total += v - was
    const t1 = performance.now()
    live.results()
    times.push(performance.now() - t1)
  }
  const worst = Math.max(...times)
  ok(worst < BUDGET && live.last.mode === 'incremental',
    `an edit recomputes in ${times.map((t) => t.toFixed(1)).join(', ')} ms (budget ${BUDGET} ms; mode ${live.last.mode}, ${live.last.evaluated} formulas evaluated)`)
  ok(val(live, 'big', '11,0') === total, `and the grand total follows the edits: ${String(val(live, 'big', '11,0'))}`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
