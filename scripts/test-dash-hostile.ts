#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// What a peer, a relay or a file says may be anything: nothing of it may stop or change this copy.
//
//   node scripts/test-dash-hostile.ts            (RUNS=n SEED=n)
//
// One wrong edit at a time; claims of many million rows; real edits with something wrong put into them;
// and snapshots and saved states the same way. Each time: nothing throws, nothing takes long, the edit
// that comes after it is made, an honest colleague's edits land, and this person can type, put in a row,
// undo, save and open the file again. (sync/check.ts holds the rules; docs/dash-collab.md §6.9d.)
import { Person, anyStep, book, copy, dice, failed, type Any } from './lib/dash-people.ts'
import { COLLAB, Copy, pump } from './lib/dash-bus.ts'
const { isSheet, maySet, rowCount, MAX_ROWS } = await import('../dash/src/sync/check.ts') as Any
const { contentHash } = await import('../dash/src/sync/origin.ts') as Any
let checks = 0, failures = 0
const ok = (cond: boolean, msg: string, more?: unknown): void => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok   ' : 'FAIL '} ${msg}${cond || more === undefined ? '' : `\n        ${typeof more === 'string' ? more : JSON.stringify(more)}`}`) }
console.warn = () => {}
const RUNS = Number(process.env.RUNS ?? 250), SEED = Number(process.env.SEED ?? 1)
/** how long one thing may take here, in ms (a hang is a minute) */
const SLOW = 1500

console.log('One wrong edit at a time')
{
const page = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', sheets: [
 { id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 'mine' }, B1: { f: '=SUM(A1:A3)' } } },
 { id: 't', name: 'T', kind: 'table', columns: [{ id: 'k', name: 'K', type: 'text' }], rids: [[1, 3]], nextRid: 4, steps: [], data: { k: { enc: 'raw', v: ['a', 'b', 'c'] } } }] })
const S = 's\u001fs', T = 's\u001ft'
const cases: Array<[string, Any]> = [
 ['set doc sheets=null', { op: 'set', k: 'sheets', v: null }], ['set doc sheets=[]', { op: 'set', k: 'sheets', v: [] }], ['set names=5', { op: 'set', k: 'names', v: 5 }], ['set names.x=5', { op: 'set', k: 'names.x', v: 5 }], ['set names.x=null', { op: 'set', k: 'names.x', v: null }],
 ['set measures=5', { op: 'set', k: 'measures', v: 5 }],
 ['sheet cells=null', { op: 'set', n: S, k: 'cells', v: null }], ['sheet id=zz', { op: 'set', n: S, k: 'id', v: 'zz' }], ['sheet kind=table', { op: 'set', n: S, k: 'kind', v: 'table' }], ['sheet name=null', { op: 'set', n: S, k: 'name', v: null }], ['sheet name=5', { op: 'set', n: S, k: 'name', v: 5 }], ['sheet name deleted', { op: 'set', n: S, k: 'name' }],
 ['sheet lines=junk', { op: 'set', n: S, k: 'lines', v: 5 }], ['cols=junk', { op: 'set', n: S, k: 'cols', v: 5 }],
 ['table rids=null', { op: 'set', n: T, k: 'rids', v: null }], ['table rids huge', { op: 'set', n: T, k: 'rids', v: [[1, 1e8]] }], ['table columns=null', { op: 'set', n: T, k: 'columns', v: null }], ['table data', { op: 'set', n: T, k: 'data', v: {} }],
 ['col id', { op: 'set', n: 'c\u001ft\u001fk', k: 'id', v: 'zz' }], ['col name null', { op: 'set', n: 'c\u001ft\u001fk', k: 'name', v: null }],
 ['merges junk', { op: 'set', n: S, k: 'merges', v: 5 }], ['rowOutline junk', { op: 'set', n: S, k: 'rowOutline', v: { hidden: 5 } }], ['rowOutline junk2', { op: 'set', n: S, k: 'rowOutline', v: { hidden: [[0, 1e15]] } }],
 ['ins sheet cells null', { op: 'ins', n: 's\u001fz', ord: 'V', node: { id: 'z', name: 'Z', kind: 'canvas', cells: null } }], ['ins sheet id mismatch', { op: 'ins', n: 's\u001fz', ord: 'V', node: { id: 's', name: 'Z', kind: 'canvas', cells: {} } }], ['ins sheet no name', { op: 'ins', n: 's\u001fz', ord: 'V', node: { id: 'z', kind: 'canvas', cells: {} } }], ['ins sheet no kind', { op: 'ins', n: 's\u001fz', ord: 'V', node: { id: 'z', name: 'Z' } }], ['ins canvas cells of numbers', { op: 'ins', n: 's\u001fz', ord: 'V', node: { id: 'z', name: 'Z', kind: 'canvas', cells: { A1: 5, B1: null } } }],
 ['ins table null column', { op: 'ins', n: 's\u001fz', ord: 'V', node: { id: 'z', name: 'Z', kind: 'table', rids: [[1, 1]], columns: [null], data: {} } }], ['ins table rids junk', { op: 'ins', n: 's\u001fz', ord: 'V', node: { id: 'z', name: 'Z', kind: 'table', rids: [5], columns: [], data: {} } }], ['ins table rids 1e8', { op: 'ins', n: 's\u001fz', ord: 'V', node: { id: 'z', name: 'Z', kind: 'table', rids: [[1, 1e8]], columns: [], data: {} } }],
 ['ins column id mismatch', { op: 'ins', n: 'c\u001ft\u001fz', ord: 'V', node: { id: 'k', name: 'Z' }, enc: 'raw' }],
 ['cell v objects', { op: 'cell', sh: 't', col: 'k', rids: [1], v: [{ a: 1 }] }], ['cell rid neg', { op: 'cell', sh: 't', col: 'k', rids: [-1], v: [1] }],
 ['cvc junk key', { op: 'cvc', sh: 's', keys: ['junk!!'], v: [{ v: 1 }], m: [3] }], ['cvc junk value', { op: 'cvc', sh: 's', keys: ['A1'], v: ['x'], m: [3] }], ['cvc f num', { op: 'cvc', sh: 's', keys: ['A1'], v: [{ f: 5 }], m: [3] }], ['cvc v obj', { op: 'cvc', sh: 's', keys: ['A1'], v: [[1, 2]], m: [3] }],
 ['cvc huge addr', { op: 'cvc', sh: 's', keys: ['ZZZZZZ99999999999'], v: [{ v: 1 }], m: [3] }],
 ['cvc on table', { op: 'cvc', sh: 't', keys: ['A1'], v: [{ v: 1 }], m: [3] }], ['cell on canvas', { op: 'cell', sh: 's', col: 'k', rids: [1], v: [1] }], ['ovr on canvas', { op: 'ovr', sh: 's', keys: ['k:1'], v: [{ v: 1 }], m: [3] }], ['ovr junk', { op: 'ovr', sh: 't', keys: ['k:1'], v: [5], m: [3] }], ['ovr junk key', { op: 'ovr', sh: 't', keys: ['nocolon'], v: [{ v: 1 }], m: [3] }],
 ['cvz junk', { op: 'cvz', sh: 's', keys: ['', 'x', 'wZZ', 'h0'], v: ['a', {}, -5, null] }], ['cvz bad size', { op: 'cvz', sh: 's', keys: ['wA'], v: ['abc'] }],
 ['rins huge vals', { op: 'rins', sh: 't', rids: [9007199254740991], ord: ['V'] }], ['rins neg', { op: 'rins', sh: 't', rids: [-5], ord: ['V'] }], ['rins ord junk', { op: 'rins', sh: 't', rids: [10], ord: ['!!!'] }],
 ['ord junk', { op: 'ord', n: S, ord: '' }], ['set cm junk', { op: 'set', n: 'm\u001fs\u001fx', k: 'zz', v: 5 }],
]

const bad: string[] = []
for (const [name, o] of cases) {
  const p = new Person('ann', page()), notes: string[] = []
  failed.length = 0
  const step = (w: string, f: () => void): void => { const t = performance.now(); try { f() } catch (e) { notes.push(`${w}: threw ${String(e).slice(0, 90)}`) } const ms = performance.now() - t; if (ms > SLOW) notes.push(`${w}: ${Math.round(ms)} ms`) }
  step('hearing it', () => p.hear([{ a: 'eve', s: 1, l: 5, ...o }, { a: 'eve', s: 2, l: 6, op: 'set', k: 'title', v: 'after' }]))
  if (p.store.doc.title !== 'after') notes.push('the edit after it is lost')
  step('a colleague’s edit', () => p.hear([{ a: 'bob', s: 1, l: 7, op: 'cvc', sh: 's', keys: ['C1'], v: [{ v: 'bob' }], m: [1] }]))
  if (p.sh('s')?.cells?.C1?.v !== 'bob') notes.push('a colleague’s edit is not there')
  step('own edit', () => p.c({ op: 'setCanvasCells', sheet: 's', cells: { D1: { v: 'me' } } }))
  if (p.sh('s')?.cells?.D1?.v !== 'me') notes.push('own edit is not there')
  step('own row', () => p.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 1, count: 1 }))
  step('edit of the dataset', () => p.c({ op: 'setCells', sheet: 't', col: 'k', rids: [2], v: ['Q'] }))
  step('undo', () => { p.store.undo(); p.store.undo(); p.store.undo() })
  step('save and open', () => { p.reopen('ann2') })
  if (failed.length) notes.push(`threw while it was made: ${failed[0]}`)
  if (notes.length) bad.push(`${name}: ${notes.join('; ')}`)
}
ok(!bad.length, `${cases.length} wrong edits: each is left out or does no harm`, bad.join('\n        '))
}

console.log('\nWhat counts as a sheet, and what may be set')
{
const table = (o: Any): Any => ({ id: 'z', name: 'Z', kind: 'table', columns: [{ id: 'k', name: 'K', type: 'text' }], rids: [[1, 2]], nextRid: 3, steps: [], data: { k: { enc: 'raw', v: ['a', 'b'] } }, ...o })
ok(isSheet(table({})) && isSheet(table({ columns: [], data: {}, rids: [[1, 50_000]] })) && !isSheet(table({ columns: [], data: {}, rids: [[1, 1_048_576]] })) && isSheet({ id: 'p', name: 'P', kind: 'something new', anything: 1 }), 'a dataset, an empty one with 50,000 rows and none with a million, and a sheet of a kind this build does not know')
ok(!isSheet(table({ rids: [[1, 1_048_577]] })) && isSheet(table({ rids: [[1, 1_048_577]], data: { k: { enc: 'raw', v: { length: 1_048_577, __proto__: Array.prototype } } } })) === false && isSheet(table({ rids: [[1, 1_048_577]], data: { k: { enc: 'raw', v: new Array(1_048_577).fill(null) } } })), 'more rows than that only where a column has as many values')
ok(rowCount([[1, MAX_ROWS]]) === MAX_ROWS && rowCount([[1, MAX_ROWS + 1]]) === -1 && rowCount([[1, 3], [3, 2]]) === -1 && rowCount([[5, 2], [1, 3]]) === 5 && rowCount([[1, 0], [1, 2]]) === 2, `rows: up to ${MAX_ROWS}, none of them twice`)
ok(!isSheet(table({ columns: [{ id: 'k', name: 'K' }, { id: 'k', name: 'K2' }] })), 'two columns with one id are no dataset')
ok(maySet(undefined, 'something new', 5) && maySet('s\u001fs', 'something new', [1]) && maySet('c\u001ft\u001fk', 'something new', null), 'a field this build does not know is a newer build’s, and passes')
}

console.log('\nA few letters that cost seconds')
{
  const start = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', collab: { ...COLLAB }, sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 1 }, C1: { f: '=SUM(A1:A3)' } } }] }), M = 1_048_576
  const lst = (ax: string, id: number, n: number) => (i: number): Any => ({ op: 'lst', sh: 's', ax, ids: [[id * (i + 1), n]], dead: 1 }), big = (i: number): Any => ({ op: 'ins', n: `s\u001fz${i}`, ord: `V${i}`, node: { id: `z${i}`, name: `Z${i}`, kind: 'table', rids: [[1, M]], nextRid: 3, columns: [{ id: 'c', name: 'c', type: 'text' }], data: { c: { enc: 'raw', v: [] } }, steps: [] } })
  for (const [name, f] of [['a million columns deleted that are past the end', lst('col', M, M)], ['16,384 of them', lst('col', 16_384, 16_384)], ['a million rows past the end', lst('row', M, M)], ['a dataset of a million rows and no values', big]] as Array<[string, (i: number) => Any]>) {
    const p = new Copy('ann', start()), t = performance.now(); p.ses.applyRemote(Array.from({ length: 20 }, (_, i) => ({ a: 'eve', s: i + 1, l: i + 1, ...f(i) }))); p.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { D1: { v: 'me' } } }); p.store.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 0, count: 1 }); p.store.undo(); const file = p.save(), ms = performance.now() - t
    ok(ms < SLOW && p.store.doc.sheets[0].cells.D1?.v === 'me' && JSON.stringify(file).length < 20_000, `${name}, twenty times: no wait, and a small file`, `${Math.round(ms)} ms, ${JSON.stringify(file).length} letters`); p.shut()
  }
  {
    // what is known of formulas goes as runs: here each names a million cells, of a sheet that has three
    const e = new Copy('eve', start()); e.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { B1: { v: 1 } } }); const x = copy(e.ses.snapshot()); x.state.lost = { 's\u001fs': [...'ABCDEFGHIJ'].map((c) => [`g\u001f${c}1:${M}/1`, { f: [[0, ['s', [0, 0, 0]]]] }]) }
    for (const o of [x.state.o, 'other']) { const p = new Copy('ann', start()), t = performance.now(); x.state.o = o; p.ses.applySnapshot(copy(x.doc), copy(x.state)); const n = Object.keys(p.ses.state.lost['s\u001fs'] ?? {}).length, ms = performance.now() - t; ok(ms < SLOW && n <= 200 && p.store.doc.sheets[0].cells.B1?.v === 1, 'ten million cells named in 300 letters: no wait', `${Math.round(ms)} ms, ${n}`); p.shut() }
    e.shut()
  }
  const p = new Copy('ann', start()); p.ses.applyRemote([{ a: 'eve', s: 1, l: 3 }, { a: 'eve', s: 2, l: 4, op: 'cvc', sh: 's', keys: ['E1'], v: [{ v: 'eve' }], m: [1] }]); p.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { D1: { v: 'me' } } })
  const q = new Copy('again', p.save()); ok(Object.keys(q.ses.state.vv).length === 2 && q.ses.state.vv.eve === 2, 'an edit that is none is counted, and the file of whoever heard it keeps its state', q.ses.state.vv); p.shut(); q.shut()
}

console.log('\nHeadings that are also words of the language')
{
  const { importDelimited } = await import('../dash/src/import.ts') as Any, { recalcWorkbook, workbookSources } = await import('../dash/src/cellformula.ts') as Any
  const heads = ['Prototype', 'Constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', 'Sales prototype', 'constructor'], start = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', collab: { ...COLLAB }, sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: {} }] })
  const csv = `${heads.join(',')}\n${heads.map((_, i) => i + 1).join(',')}\n${heads.map((_, i) => 10 * (i + 1)).join(',')}\n`, sheet = importDelimited(csv, { name: 'T' }).sheet
  const total = (p: Any): string => { const t = p.store.doc.sheets.find((x: Any) => x.kind === 'table'); return t ? t.columns.map((c: Any) => `${c.name} ${(t.data[c.id].v ?? []).reduce((x: number, y: number) => x + y, 0)}`).join(', ') : 'no table' }
  const a = new Copy('ann', start()), b = new Copy('bob', start()); pump([a, b])
  a.store.commit([{ op: 'setSheet', id: sheet.id, sheet }, { op: 'setCanvasCells', sheet: 's', cells: Object.fromEntries(heads.slice(0, 7).map((h, i) => [`A${i + 1}`, { f: `=SUM(T[${h}])` }])) }]); pump([a, b])
  b.store.commit({ op: 'setCells', sheet: sheet.id, col: sheet.columns[1].id, rids: [1], v: [200] }); pump([a, b])
  const x = a.ses.snapshot(), c = new Copy('cat', start()); c.ses.applySnapshot(copy(x.doc), copy(x.state)); const d = new Copy('dan', a.save()); d.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { C1: { v: 1 } } })
  const want = heads.map((h, i) => `${h} ${i === 1 ? 220 : 11 * (i + 1)}`).join(', '), sums = [...recalcWorkbook(workbookSources(b.store.doc)).get('s').values.values()]
  ok([a, b, c, d].every((p) => total(p) === want) && JSON.stringify(sums) === JSON.stringify([11, 220, 33, 44, 55, 66, 77]), 'columns called Constructor and Prototype: there for a colleague, a newcomer and in the file, and read by formulas', [[a, b, c, d].map(total), sums])
  for (const p of [a, b, c, d]) p.shut()
}

console.log('\nA few letters that claim very many rows')
{
const base = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', collab: { ...COLLAB }, sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 1 }, B1: { f: '=SUM(A1:A9)' } } }, { id: 't', name: 'T', kind: 'table', columns: [{ id: 'k', name: 'K', type: 'text' }], rids: [[1, 3]], nextRid: 4, steps: [], data: { k: { enc: 'raw', v: ['a', 'b', 'c'] } } }] })
for (const N of [2e7, 3e8]) {
const T = { id: 'z', name: 'Z', kind: 'table', columns: [], rids: [[1, N]], nextRid: 4, steps: [], data: {} }
const edit = (o: Any) => (p: Any): void => p.ses.applyRemote([{ a: 'eve', s: 1, l: 5, ...o }]), snap = (f: (s: Any) => void) => (p: Any): void => { const e = new Copy('eve', base()); e.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { C1: { v: 1 } } }); const s = e.ses.snapshot(); s.state.o = 'other'; f(s); p.ses.applySnapshot(s.doc, s.state); e.shut() }
for (const [name, f] of [
  ['an edit that puts in such a dataset', edit({ op: 'ins', n: 's\u001fz', ord: 'V', node: T })],
  ['a snapshot with one', snap((s) => { s.doc.sheets.push(copy(T)) })],
  ['a snapshot in which a known dataset has so many', snap((s) => { s.doc.sheets[1].rids = [[1, N]] })],
  ['a snapshot with one among its deleted sheets', snap((s) => { s.state.attic = { z: copy(T) }; s.state.tombs['s\u001fz'] = [3, 'eve'] })],
] as Array<[string, (p: Any) => void]>) {
  const p = new Copy('ann', base()), t = performance.now()
  let e = ''
  try { f(p); p.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { D1: { v: 'me' } } }) } catch (x) { e = String(x).slice(0, 100) }
  const ms = performance.now() - t
  ok(!e && ms < SLOW && p.store.doc.sheets.length === 2 && p.store.doc.sheets[0].cells.D1?.v === 'me', `${name} (${N} rows)`, `${Math.round(ms)} ms ${e}`)
  p.shut()
} } }

console.log('\nReal edits with something wrong in them')
{
const JUNK: Any[] = [null, 0, -1, 1, 1.5, 1e9, 2 ** 50, 2 ** 53, '', 'x', 'A1', 'ZZZZ99999999', '\u0001[]', '\u0001["A1",[[0,["s",[0,0,0]]]]]', '\u0001["A1",[[0,["",["p.1.5",1e8,0],["q.1.0",0,0],"row"]]]]', [], {}, [null], { a: 1 }, true, [[0, 1e6]], [['p0.1.0', 3]], 's', 't', 'o', 's\u001fs', 's\u001ft', 'c\u001ft\u001fk', 'r\u001ft\u001f1', '1|2', 'p0.1.0|0', 'constructor2', { f: '=SUM(A1:A1048576)' }, { f: 5 }, { v: { x: 1 } }, 'NaN']
const KINDS = 'type formula shift shifts size hide props names drop dup tcell trows tcols tover ttype comment rename move convert'.split(' ')
const kinds = new Map<string, [number, string]>(); let slowest = 0
const note = (w: string, e: string): void => { const h = kinds.get(w); kinds.set(w, [(h?.[0] ?? 0) + 1, h?.[1] ?? e]) }
for (let seed = SEED; seed < SEED + RUNS; seed++) {
  const d = dice(seed), { R, I } = d, o = { names: true, props: true, over: true }, eve = new Person('eve', book(o)), p = new Person('ann', book(o)), bob = new Person('bob', book(o)), versions = copy(eve.store.doc.sheets)
  for (let i = 0; i < 4; i++) { const l = anyStep(eve.store.doc, d, 'e', KINDS, versions); if (l?.length) try { eve.c(l) } catch { /* refused */ } }
  const ops = eve.mail().map((x) => copy(x)), bad: Any[] = []
  for (const op of ops) { if (R() < 0.6) { // one thing in it is something else
      const walk: Array<[Any, string | number]> = []; const go = (v: Any, depth: number): void => { if (!v || typeof v !== 'object' || depth > 4) return; for (const k of Object.keys(v)) { walk.push([v, k]); go(v[k], depth + 1) } }; go(op, 0)
      const [at, k] = walk[I(walk.length)]; if (at === op && (k === 's' || k === 'a')) continue
      if (R() < 0.15) delete at[k]; else at[k] = copy(JUNK[I(JUNK.length)]); bad.push(op) } }
  
  bob.c({ op: 'setCanvasCells', sheet: 's', cells: { F6: { v: 'bob 1' } } }); const m1 = bob.mail(); bob.c({ op: 'setCanvasCells', sheet: 's', cells: { F7: { v: 'bob 2' } } }); const m2 = bob.mail()
  failed.length = 0
  const t0 = performance.now(), what = JSON.stringify(bad).slice(0, 400)
  const step = (w: string, f: () => void): boolean => { try { f(); return true } catch (e) { note(`${w}: ${String((e as Error).stack).split('\n').slice(0, 3).join(' ').replace(/file:\S+\//g, '').slice(0, 220)}`, `seed ${seed} ${what}`); return false } }
  step('hearing them', () => p.hear([...m1, ...ops]))
  step('hearing the next honest edit', () => p.hear(m2))
  step('own edit', () => { if (p.sh('s')?.kind === 'canvas') p.c({ op: 'setCanvasCells', sheet: 's', cells: { F8: { v: 'me' } } }) })
  step('own row', () => { if (p.sh('s')?.kind === 'canvas') p.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 1, count: -1 }) })
  step('undo', () => { p.store.undo(); p.store.undo() })
  step('save and open', () => { p.reopen('ann2') })
  step('snapshot to another', () => { const c = new Person('cat', book(o)); c.merge(p) })
  if (failed.length) note(`threw while it was made: ${failed[0].slice(0, 200)}`, `seed ${seed} ${what}`)
  const ms = performance.now() - t0; slowest = Math.max(slowest, ms); if (ms > SLOW) { note('slow', `seed ${seed} ${Math.round(ms)} ms ${what}`) }
  if (p.sh('s')?.kind === 'canvas' && !eve.sync.births['s\u001fs'] && !ops.some((x) => x.op === 'lst' || x.op === 'ins' || x.op === 'del' || JSON.stringify(x).includes('F'))) { const v = Object.values(p.sh('s').cells).map((c: Any) => c?.v); if (!v.includes('bob 1') || !v.includes('bob 2')) note("an honest edit is not there", `seed ${seed} ${what}`) }
}
ok(!kinds.size, `${RUNS} times three or four edits (slowest ${Math.round(slowest)} ms)`, [...kinds].slice(0, 8).map(([k, [n, e]]) => `${n}x ${k}\n          ${e}`).join('\n        '))
}

for (const FILE of [false, true]) {
console.log(FILE ? '\nFiles with something wrong in what they saved of live editing' : '\nSnapshots with something wrong in them')
const JUNK: Any[] = [null, 0, -1, 1, 1.5, 1e9, 2 ** 50, 2 ** 53, '', 'x', 'A1', '\u0001["A1",[[0,["s",[0,0,0]]]]]', [], {}, [null], { a: 1 }, true, [[0, 1e6]], [[1, 4000000]], [5, 'eve'], [2 ** 50, 'eve'], [['p0.1.0', 3]], 's\u001fs', 'p0.1.0|0', { f: 5 }]
const KINDS = 'type formula shift shifts size hide props names drop dup tcell trows tcols tover comment rename convert'.split(' ')
const kinds = new Map<string, [number, string]>(); let slowest = 0
const note = (w: string, e: string): void => { const h = kinds.get(w); kinds.set(w, [(h?.[0] ?? 0) + 1, h?.[1] ?? e]) }
for (let seed = SEED; seed < SEED + RUNS; seed++) {
  const d = dice(seed), { R, I } = d, o = { names: true, props: true, over: true }, base = (): Any => ({ ...book(o), collab: { ...COLLAB } }), eve = new Copy('eve', base()), versions = copy(eve.store.doc.sheets)
  for (let i = 0; i < 5; i++) { const l = anyStep(eve.store.doc, d, 'e', KINDS, versions); if (l?.length) try { eve.store.commit(l) } catch { /* refused */ } }
  const snap = eve.ses.snapshot(), bad: string[] = []
  const file = FILE ? eve.save() : null
  failed.length = 0
  if (R() < 0.5 && !FILE) snap.state.o = 'other' // merged, not rebuilt
  for (let i = 0; i <= I(2); i++) { const walk: Array<[Any, string, string]> = []; const go = (v: Any, depth: number, at: string): void => { if (!v || typeof v !== 'object' || depth > 6) return; for (const k of Object.keys(v)) { walk.push([v, k, `${at}.${k}`]); go(v[k], depth + 1, `${at}.${k}`) } }; go(FILE ? (file.collab as Any).sync : R() < 0.7 ? snap.state : snap.doc, 0, ''); if (!walk.length) continue; const [at, k, path] = walk[I(walk.length)]; const v = R() < 0.15 ? undefined : JUNK[I(JUNK.length)]; if (v === undefined && !Array.isArray(at)) delete at[k]; else at[k] = copy(v) ?? null; bad.push(`${path.replace(/\u001f/g, '/')}=${JSON.stringify(v)}`) }
  const what = `seed ${seed} ${bad.join('  ')}`, t0 = performance.now()
  const step = (w: string, f: () => void): void => { try { f() } catch (e) { note(`${w}: ${String((e as Error).stack).split('\n').slice(0, 4).join(' ').replace(/file:\S+\//g, '').slice(0, 260)}`, what) } }
  let p: Any = null
  if (FILE) { if (file.collab.sync.h) { const { collab: _c, ...rest } = file; void rest; file.collab.sync.h = contentHash(file) } step('opening the file', () => { p = new Copy('ann', file) }) }
  else { p = new Copy('ann', base()); p.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { F6: { v: 'mine' } } }); step('taking the snapshot', () => p.ses.applySnapshot(snap.doc, snap.state)) }
  if (!p) continue
  const at = p.store.doc.sheets?.find((s: Any) => s?.kind === 'canvas')?.id
  if (!Array.isArray(p.store.doc.sheets)) note('no sheets', what)
  step('own edits', () => { if (at) { p.store.commit({ op: 'setCanvasCells', sheet: at, cells: { F8: { v: 'me' } } }); p.store.commit({ op: 'shiftCanvas', sheet: at, axis: 'row', at: 1, count: 1 }); p.store.commit({ op: 'shiftCanvas', sheet: at, axis: 'row', at: 3, count: -1 }); if (!Object.values(p.store.doc.sheets.find((s: Any) => s.id === at).cells).some((c: Any) => c.v === 'me')) note('own edit is not there', what) } })
  step('an honest edit', () => { if (at) p.ses.applyRemote([{ a: 'bob', s: 1, l: 90, op: 'cvc', sh: at, keys: ['F9'], v: [{ v: 'bob' }], m: [1] }]) })
  step('undo', () => { p.store.undo(); p.store.undo(); p.store.undo() })
  step('saving and opening', () => { const f = p.save(); new Copy('again', f).shut() })
  step('a colleague takes hers', () => { const s = p.ses.snapshot(), q = new Copy('cat', base()); q.ses.applySnapshot(s.doc, s.state); q.shut() })
  p.shut(); eve.shut()
  if (failed.length) note(`threw while it was made: ${failed[0].slice(0, 200)}`, what)
  const ms = performance.now() - t0; slowest = Math.max(slowest, ms); if (ms > SLOW) note('slow', `${Math.round(ms)} ms ${what}`)
}
ok(!kinds.size, `${RUNS} ${FILE ? 'files' : 'snapshots'} (slowest ${Math.round(slowest)} ms)`, [...kinds].slice(0, 8).map(([k, [n, e]]) => `${n}x ${k}\n          ${e}`).join('\n        '))
}

console.log('\nRules by themselves')
{
  const { unpackLost } = await import('../dash/src/sync/pack.ts') as Any, C = 'c\u001ft\u001fk', t = (data: Any, rids: Any): Any => ({ id: 't', name: 'T', kind: 'table', columns: [{ id: 'k', name: 'K', type: 'text' }], rids, data: { k: data } })
  ok(!maySet(C, 'id', 'zz') && maySet(C, 'name', 'zz'), 'the id of a column is no field to set')
  ok([5, 'x', null, [1]].every((c) => !isSheet({ id: 's', name: 'S', kind: 'canvas', cells: { A1: c } })) && isSheet({ id: 's', name: 'S', kind: 'canvas', cells: { A1: {} } }), 'a cell is an object')
  ok(!isSheet(t({ enc: 'pack', b64: 'AAAA', n: 1e6 }, [[1, 1e6]])) && isSheet(t({ enc: 'pack', b64: 'AAAA', n: 8 }, [[1, 8]])), 'a packed column has no more rows than its bits can say')
  const lost = { f: [[0, ['o', [4, 2, 0]]]] }, known = (k: string): Any => unpackLost({ 's\u001fs': [[`g\u001f${k}`, lost]] })['s\u001fs'] ?? {}
  ok(Object.keys(known('C5:9/1')).length === 5 && known('C5:9/1')['g\u001fC7'].f[0][1][1][0] === 6 && !Object.keys(known('C5:9/11')).length && !Object.keys(known('C5:9/0101')).length, 'a run whose mask is about other numbers than the formula has says nothing', known('C5:9/11'))
  ok(Object.keys(known('C1048570:2000000')).length === 7, 'a run ends with the sheet', Object.keys(known('C1048570:2000000')).length)
}

console.log('\nHow old values are said to be (`ages` in a state, `from`, `with`, `re` and `hv` on an edit)')
{
  const { Person, shown } = await import('./lib/dash-people.ts') as Any, { SyncSession } = await import('../dash/src/sync/session.ts') as Any, { Store } = await import('../dash/src/store.ts') as Any, { contentHash } = await import('../dash/src/sync/origin.ts') as Any
  const V = 'v\u001fm', all = [[1, 1e15]], doc = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', modified: 'x', sheets: [{ id: 't', name: 'T', kind: 'table', columns: [{ id: 'm', name: 'M', type: 'number' }], rids: [[1, 3]], nextRid: 4, steps: [], data: { m: { enc: 'raw', v: [1, 2, 3] } }, cells: { 'm:2': { bold: true } } }] })
  const AGES: Any[] = [5, 'x', {}, [null], [[]], [[1, 2, 3, 4, 5, 6]], [['t', V, 1, 'ann', null, null]], [['t', V, 1, 'ann', [null], [[1, 1, 'e']]]], [['t', V, 1, 'ann', all, [[1e15, 0, '']]]], [['zz', V, 1, 'ann', all, [[1e15, 0, '']]]], Array.from({ length: 300 }, () => ['t', V, 1, 'ann', all, [[1e15, 0, '']]]),
    [['t', V, 1, 'ann', Array(1e5).fill([1, 1e15]), [[1e15, 0, '']]]], [['t', V, 1e300, 'ann', [[1, 3]], [[3, 1, 'e']]]], [['t', V, 1, '__proto__', [[-5, 1e15]], [[1e15, -7, '__proto__']]]], [['__proto__', 'constructor', 1, 'ann', [[1, 3]], [[3, 1, 'e']]]], [['t', '__proto__', 1, 'ann', [[1, 3]], [[3, 0, 'e']]]], JSON.parse('{"__proto__":[1],"length":1e15}'),
    [['t', V, 1, 'ann', [['1', '3']], [[3, 0, 'e']]]], [['t', V, 1, 'ann', [[1, 3]], [[Infinity, 1, 'e'], [1, 1.5, 'e'], [3, 99, 'e'], [1e15, 0, {}]]]], Array.from({ length: 1e5 }, (_, i) => [`t${i}`, `v\u001f${i}`, i, 'e', [[i, 1]], [[1, 0, '']]])]
  const made = (): Any => { const p = new Person('ann', doc()); p.c({ op: 'setCells', sheet: 't', col: 'm', rids: [1], v: [5] }); p.mail(); return p }, was = globalThis.BroadcastChannel
  globalThis.BroadcastChannel = class { postMessage(): void {} close(): void {} } as Any
  const bad: Any[] = []
  for (const [i, ages] of AGES.entries()) for (const how of ['file', 'copy', 'copy, and something undone here']) {
    const t = performance.now(), a = made(), st = JSON.parse(JSON.stringify(a.sync.toJSON())); st.ages = ages
    try {
      if (how === 'file') { st.h = contentHash(a.store.doc); const store = new Store({ ...copy(a.store.doc), collab: { room: 'r', key: 'k', on: true, sync: st } }), s = new SyncSession(store); store.commit({ op: 'setCells', sheet: 't', col: 'm', rids: [2], v: [8] }); if (store.doc.sheets[0].data.m.v.join() !== '5,8,3') bad.push([i, how, store.doc.sheets[0].data.m.v]); s.stop?.() }
      else { const b = new Person('bob', doc()); if (how !== 'copy') { b.c({ op: 'removeColumn', sheet: 't', col: 'm' }); b.store.undo() } b.merge({ store: a.store, sync: { toJSON: () => st } }); a.hear(b.mail()); b.c({ op: 'setCells', sheet: 't', col: 'm', rids: [2], v: [8] }); JSON.stringify(b.sync.toJSON()); if (!/^[15],8,3$/.test(b.sh('t').data.m.v.join())) bad.push([i, how, b.sh('t').data.m.v]) }
    } catch (e) { bad.push([i, how, String((e as Error).stack).slice(0, 200)]) }
    if (performance.now() - t > SLOW) bad.push([i, how, Math.round(performance.now() - t)])
  }
  globalThis.BroadcastChannel = was
  ok(!bad.length, `a file and a copy with nonsense for ages (${AGES.length} kinds): it opens at once, and works`, bad.slice(0, 5))
  const odd: Any[] = [5, 'x', {}, null, [null], [[]], [[1e15, 0, '']], [[-1, 0, '']], [[1, 1e300, 'e']], [[1, 0, {}]], [['1', '0', 1]], Array(2e4).fill([1e15, 0, 'e']), [[3, 0, '__proto__']], JSON.parse('{"__proto__":{"ann":9},"bob":"x","length":1e15}'), { bob: 1e300, ann: null }], worse: Any[] = []
  for (const [i, x] of odd.entries()) for (const f of ['from', 'with', 're', 'hv']) {
    const t = performance.now(), b = new Person('bob', doc()), c = new Person('cat', doc()); b.c({ op: 'setCells', sheet: 't', col: 'm', rids: [1], v: [7] }); b.c({ op: 'removeColumn', sheet: 't', col: 'm' }); b.store.undo(); c.hear(b.mail())
    const e = (s: number, o: Any): Any => ({ a: 'eve', s, l: s, ...o, [f]: copy(x) })
    const ops = [e(1, { op: 'cell', sh: 't', col: 'm', rids: [2], v: [20] }), e(2, { op: 'ovr', sh: 't', keys: ['m:3'], v: [{ bg: 'red' }], m: [2] }), e(3, { op: 'del', n: 'c\u001ft\u001fm' }), e(4, { op: 'ins', n: 'c\u001ft\u001fm', ord: 'f', node: { id: 'm', name: 'M', type: 'number' }, enc: 'raw' }), e(5, { op: 'cell', sh: 't', col: 'm', rids: [1, 2, 3], v: [1, 20, 3] }), e(6, { op: 'rdel', sh: 't', rids: [3] }), e(7, { op: 'set', n: 'c\u001ft\u001fm', k: 'name', v: 'Q' })]
    try { b.hear(ops); c.hear(ops); for (let k = 0; k < 6; k++) { const m = b.mail(); b.hear(c.mail()); c.hear(m) } b.c({ op: 'setTitle', title: 'fine' }); c.hear(b.mail()); if (shown(b) !== shown(c)) worse.push([i, f, 'copies differ']) } catch (e) { worse.push([i, f, String((e as Error).stack).slice(0, 200)]) }
    if (performance.now() - t > SLOW) worse.push([i, f, Math.round(performance.now() - t)])
  }
  ok(!worse.length, `edits with nonsense for it (${odd.length} kinds, each of the four): none throws, none hangs, and two who hear them have the same`, worse.slice(0, 5))
}

console.log('\nWhat a page could not draw')
{
  const { parseDoc } = await import('../dash/src/model.ts') as Any, { expandNames, documentNames, recalcWorkbook, workbookSources, cellKey } = await import('../dash/src/cellformula.ts') as Any
  const doc = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 1, format: '0.0' }, B2: { v: 2 } } }, { id: 't', name: 'T', kind: 'table', columns: [{ id: 'k', name: 'K', type: 'text' }], rids: [[1, 1]], nextRid: 2, steps: [], data: { k: { enc: 'raw', v: ['a'] } }, cells: { 'k:1': { v: 'b' } } }] })
  for (const bad of [{}, 5, true, [null], null] as Any[]) {
    const b = new Person('bob', doc()), base = { a: 'eve', b: undefined }, was = JSON.stringify(b.store.doc.sheets)
    b.hear([{ ...base, s: 1, l: 1, op: 'cvc', sh: 's', keys: ['A1'], v: [{ v: 1, format: bad }], m: [3] }, { ...base, s: 2, l: 2, op: 'ovr', sh: 't', keys: ['k:1'], v: [{ v: 'c', format: bad }], m: [3] }, { ...base, s: 3, l: 3, op: 'ins', n: 's\u001fz', ord: 'z', node: { id: 'z', name: 'Z', kind: 'canvas', cells: { A1: { v: 1, format: bad } } } }])
    const same = JSON.stringify(b.store.doc.sheets) === was; b.hear([{ ...base, s: 4, l: 4, op: 'cvc', sh: 's', keys: ['C1'], v: [{ v: 'fine', format: '0' }], m: [3] }])
    ok(same && b.sh('s').cells.C1?.format === '0', `a pattern that is ${JSON.stringify(bad)} is nobody’s edit; the next one is taken`, b.store.doc.sheets)
    const f = doc(); f.sheets[0].cells.A1.format = bad; f.sheets[1].cells['k:1'].format = bad; f.sheets[0].cells.D4 = null; const r = parseDoc(JSON.stringify(f))
    ok(r.ok && JSON.stringify([r.doc.sheets[0].cells, r.doc.sheets[1].cells]) === '[{"A1":{"v":1},"B2":{"v":2}},{"k:1":{"v":"b"}}]', '…and a file that has it opens without it', r.ok ? r.doc.sheets.map((s: Any) => s.cells) : r)
  }
  const r = parseDoc(JSON.stringify({ ...doc(), sheets: [{ ...doc().sheets[1], columns: [{ id: 'k', name: 5, type: 7 }] }] })); ok(r.ok && r.doc.sheets[0].columns[0].name === '5' && r.doc.sheets[0].columns[0].type === 'text', 'a column whose name and type are no text', r.doc?.sheets[0].columns)
  const names = (deep: number, wide: number): Any => Object.fromEntries(Array.from({ length: deep }, (_, i) => [`n${i}x_`, { ref: i ? Array(wide).fill(`n${i - 1}x_`).join('+') : 'S!A1' }])), calc = (n: Any, f: string): Any => { const d = doc(); d.names = n; d.sheets[0].cells.C1 = { f }; const v = recalcWorkbook(workbookSources(d)).get('s').values.get(cellKey(0, 2)); return v?.code ?? v }
  const t = performance.now(), v = calc(names(8, 30), '=n7x_'), ms = performance.now() - t; ok(typeof v === 'string' && v[0] === '#' && ms < SLOW, 'eight names, each thirty times the one before: an error, and at once', [v, Math.round(ms)])
  ok(calc(names(3, 12), '=n2x_') === 144 && calc(names(8, 1), '=n7x_') === 1, 'names of names that a person writes are worked out', [calc(names(3, 12), '=n2x_'), calc(names(8, 1), '=n7x_')])
  const long = Array.from({ length: 5000 }, () => 'A1').join('+'); ok(calc({ big: { ref: long } }, '=big+big') === 10000, '…long ones too', expandNames('big+big', documentNames({ big: { ref: long } })).expr.length)
  const many = doc(); many.names = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`nm_${i}`, { ref: 'S!A5:B1048576' }])); const a = new Person('ann', copy(many)), b = new Person('bob', copy(many)), t1 = performance.now(); a.c({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 0, count: 1 }); b.hear(a.mail()); a.store.undo(); const ms1 = performance.now() - t1
  ok(ms1 < SLOW && b.store.doc.names.nm_7.ref === 'S!A6:B1048576', '3,000 names of whole columns, and a row put in and taken back', [Math.round(ms1), b.store.doc.names.nm_7])
}

console.log('\nA state with one bad edit in it')
{
  const { readState, leftOut } = await import('../dash/src/sync/origin.ts') as Any, book2 = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', collab: { ...COLLAB }, sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 1 } } }] }), said: string[] = [], warn = console.warn; console.warn = (...x: Any[]) => { said.push(x.join(' ')) }
  const a = new Copy('ann', book2()); a.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { H7: { v: 'good' } } }); const s = a.ses.snapshot(), was = (leftOut?.count ?? 0)
  const one = { a: 'eve', s: 1, l: 5, op: 'cell', sh: 't', col: 'b', rids: [1], v: [1] }
  const st = { ...copy(s.state), pending: { ...copy(s.state.pending ?? {}), 'r\u001ft\u001f901': [{ ...one, v: [1, 2] }, one, { ...one, names: { b: ['x'] } }], 'r\u001ft\u001f902': [null] }, asTyped: { 'r\u001ft\u001f1': { 'v\u001fb': { v: 1, r: 'no' }, 'v\u001fc': { v: '5', r: [1, 'eve'] } } }, stash: { ...copy(s.state.stash ?? {}), 'r\u001ft\u001f3': { 'v\u001fb': 7 } }, log: [{ op: 'cell' }] }
  const read = readState(copy(st))
  ok(read && JSON.stringify(read.pending['r\u001ft\u001f901']) === JSON.stringify([one]) && !read.pending['r\u001ft\u001f902'] && Object.keys(read.asTyped['r\u001ft\u001f1']).length === 1 && !read.log.length, 'what is not valid is left out, the rest is taken', read)
  ok((leftOut?.count ?? 0) - was === 6 && said.length === 1, 'it is counted, and said once in the console', [(leftOut?.count ?? 0) - was, said])
  const b = new Copy('bob', book2()); b.ses.applySnapshot(copy(s.doc), copy(st)); ok(b.store.doc.sheets.find((x: Any) => x.id === 's').cells.H7?.v === 'good', 'and the colleague’s other work arrives')
  ok(readState({ ...copy(s.state), regs: { x: { y: 'no' } } }) === null && readState({ ...copy(s.state), births: JSON.parse('{"__proto__":[1,"x"]}') }) === null, 'stamps that are none, and names that no key may have, are still refused whole')
  console.warn = warn; a.shut?.(); b.shut?.()
}

console.log(`\n${failures ? `FAILED ${failures} of ${checks}` : `ok: ${checks}`} checks`)
process.exit(failures ? 1 : 0)
