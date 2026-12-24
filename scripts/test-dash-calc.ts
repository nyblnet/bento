#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// ONE CALCULATION for everything that shows a workbook (dash/src/calc.ts), and never an old one.
//
//   node scripts/test-dash-calc.ts

import { registerHooks } from 'node:module'
registerHooks({ load: (u: string, c: unknown, n: (u: string, c: unknown) => unknown) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
const { Store } = await import('../dash/src/store.ts')
const { DashSync, committableList } = await import('../dash/src/sync/crdt.ts')
const { calculated, calculateAll, editionOf } = await import('../dash/src/calc.ts')
const { cellKey } = await import('../dash/src/cellformula.ts')
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

let checks = 0, failures = 0
const ok = (c: boolean, m: string): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok   ' : 'FAIL '} ${m}`) }
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const book = (cells: Any): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', names: {}, modified: '2026-01-01T00:00:00Z', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells }] })
const at = (doc: Any, r: number, c: number, id = 's'): unknown => (calculated(doc).get(id) as Any)?.values.get(cellKey(r, c))

console.log('kept until the workbook changes, however it changes')
{
  const st = new Store(book({ A1: { v: 1 }, B1: { f: '=A1*2' } })) as Any
  const one = calculated(st.doc)
  ok(one === calculated(st.doc) && at(st.doc, 0, 1) === 2, 'asked twice, worked out once')
  const type = (v: number): Any => ({ op: 'setCanvasCells', sheet: 's', cells: { A1: { v } } })
  st.commit(type(5)); ok(at(st.doc, 0, 1) === 10, 'an edit')
  st.undo(); ok(at(st.doc, 0, 1) === 2, 'undo')
  st.redo(); ok(at(st.doc, 0, 1) === 10, 'redo')
  const e = editionOf(st.doc)
  st.doc.sheets[0].cells.A1 = { v: 7 }; st.changedRemotely()
  ok(at(st.doc, 0, 1) === 14 && editionOf(st.doc) !== e, 'somebody else’s edit (what a chart of a dataset is drawn from asks for the same number)')
  st.replaceDoc(book({ A1: { v: 9 }, B1: { f: '=A1*2' } })); ok(at(st.doc, 0, 1) === 18, 'another version of the file')
  const loose = book({ A1: { v: 1 }, B1: { f: '=A1*2' } })
  calculated(loose); loose.sheets[0].cells.A1.v = 4
  ok(at(loose, 0, 1) === 8 && editionOf(loose) === 0, 'of a copy that no store holds nothing is kept')
}

console.log('nobody draws a workbook that is half changed')
{
  const cells = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`A${i + 1}`, { v: i + 1 }])) as Any
  cells.C1 = { f: '=SUM(A1:A6)' }
  const person = (name: string): Any => {
    const sync = new DashSync(name) as Any, doc = copy(book(cells)), out: Any[] = []
    sync.adopt(doc)
    const store = new Store(doc) as Any
    store.beforePatch((l: Any[]) => { const k = committableList(store.doc, l); if (k.length) out.push(...copy(sync.local(store.doc, k))); return k }, { undo: true })
    store.afterPatch(() => sync.settle(store.doc))
    store.lineKeeper = { mark: () => sync.lineMark(), now: (p: Any[], m: unknown) => sync.remap(store.doc, p, m) }
    return { store, sync, out }
  }
  const ann = person('ann'), bob = person('bob')
  bob.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { A3: { v: 100 } } })
  ann.store.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 2, count: -1 })
  ann.sync.apply(ann.store.doc, copy(bob.out)); ann.store.changedRemotely() // typed in the row she has deleted
  const seen: unknown[] = []
  ann.store.on('doc', () => seen.push([ann.store.doc.sheets[0].cells.A3?.v, at(ann.store.doc, 0, 2)]))
  ann.store.undo()
  ok(JSON.stringify(seen) === '[[100,118]]' && at(ann.store.doc, 0, 2) === 118, `a row brought back holds what somebody typed in it when the screen is drawn, not one edit later (${JSON.stringify(seen)})`)
}

console.log('how long it takes')
{
  const N = 60_000, L = (c: number): string => String.fromCharCode(65 + c)
  const make = (f: (r: number, c: number) => Any): Any => { const cells: Any = {}; for (let r = 1; r <= N / 10; r++) for (let c = 0; c < 10; c++) cells[L(c) + r] = f(r, c); return book(cells) }
  const time = (d: Any): number => { let best = Infinity; for (let i = 0; i < 3; i++) { const t = performance.now(); calculateAll(d); best = Math.min(best, performance.now() - t) } return best }
  const chains = time(make((r, c) => (c ? { f: `=${L(c - 1)}${r}+1` } : { v: r }))), all = time(make((r, c) => (r === 1 && !c ? { v: 2 } : { f: `=$A$1*${r + c}` })))
  ok(all < chains * 1.6, `${N.toLocaleString('en-US')} formulas that all read one cell take no longer than as many in short chains: ${all.toFixed(0)} and ${chains.toFixed(0)} ms`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
