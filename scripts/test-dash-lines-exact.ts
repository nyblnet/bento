#!/usr/bin/env node
// Inserts and deletes one after another: every range says exactly what Excel's would.
//
//   node scripts/test-dash-lines-exact.ts            (RUNS=n SEED=n STEPS=n SHOW=n)
//
// test-dash-lines.ts checks edits made at the same moment, against the names of rows. A row
// that is new has no name, so a range that takes one in by mistake passes there. Here nobody
// edits at the same moment, and the plain model is two numbers per range: an insert at or
// before its start moves both ends, one inside moves the end, a delete shrinks it, and
// nothing left is #REF!. One person, or two taking turns; with undo and redo, and saving and
// opening in between.

import { registerHooks } from 'node:module'
registerHooks({ load: (u: string, c: unknown, n: (u: string, c: unknown) => unknown) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
const { Store } = await import('../dash/src/store.ts')
const { DashSync, committableList } = await import('../dash/src/sync/crdt.ts')
const { colToLetters } = await import('../dash/src/a1.ts')
const { recalcWorkbook, workbookSources, cellKey } = await import('../dash/src/cellformula.ts')
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

const RUNS = Number(process.env.RUNS ?? 400), SEED = Number(process.env.SEED ?? 1), STEPS = Number(process.env.STEPS ?? 14)
let checks = 0, failures = 0
const ok = (cond: boolean, msg: string): void => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok   ' : 'FAIL '} ${msg}`) }
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T

type Axis = 'row' | 'col'
/** a range of the model: first and last row, first and last column; null: nothing is left */
type Box = Record<Axis, [number, number]> | null
const moved = (b: Box, axis: Axis, at: number, count: number): Box => {
  if (!b) return null
  const [lo, hi] = b[axis]
  if (count > 0) return { ...b, [axis]: [lo >= at ? lo + count : lo, hi >= at ? hi + count : hi] }
  const n = -count, end = at + n // rows at … end-1 go
  const a = lo < at ? lo : lo < end ? at : lo - n, z = hi < at ? hi : hi < end ? at - 1 : hi - n
  return a > z ? null : { ...b, [axis]: [a, z] }
}
const a1 = (b: Box, d = ''): string => (b ? `${d}${colToLetters(b.col[0])}${d}${b.row[0] + 1}:${d}${colToLetters(b.col[1])}${d}${b.row[1] + 1}` : '#REF!')

class Person {
  store: Any; sync: Any; out: Any[] = []
  constructor(name: string, doc: Any, state?: Any) {
    const sync: Any = this.sync = state ? DashSync.fromJSON(name, state) : new DashSync(name); sync.adopt(doc)
    const store: Any = this.store = new Store(doc)
    store.beforePatch((list: Any[]) => { const l = committableList(store.doc, list); if (l.length) this.out.push(...copy(sync.local(store.doc, l))); return l }, { undo: true })
    store.afterPatch(() => { this.out.push(...copy(sync.untie(store.doc))); sync.settle(store.doc) })
    store.lineKeeper = { mark: () => sync.lineMark(), now: (p: Any[], m: unknown) => sync.remap(store.doc, p, m) }
  }
  shift(axis: Axis, at: number, count: number): void { this.store.commit({ op: 'shiftCanvas', sheet: 's', axis, at, count }) }
}
/** the ranges of one workbook, and every kind of thing that holds one */
const KINDS: Array<[string, (d: Any, i: number) => string | null]> = [
  ['a formula on another sheet', (d, i) => d.sheets[1].cells[`A${i + 1}`].f.slice(5, -1).replace(/^S!/, '')],
  ['a name', (d, i) => d.names[`n${i}`].ref.replace(/^S!/, '').replace(/\$/g, '')],
  ['validation', (d, i) => (d.sheets[0].validations ?? []).find((v: Any) => v.id === `v${i}`)?.ref ?? '#REF!'],
  ['protection', (d, i) => (d.sheets[0].protectedRanges ?? []).find((v: Any) => v.id === `p${i}`)?.ref ?? '#REF!'],
  ['a chart', (d, i) => d.sheets[0][`chartData:c${i}`].series[0].values.replace(/^S!/, '')],
  ['a merge', (d, i) => { const m = (d.sheets[0].merges ?? []).find((x: Any) => x.id === `m${i}`); return m ? a1({ row: [m.r0, m.r1], col: [m.c0, m.c1] }) : '#REF!' }],
  ['the print area', (d, i) => (i ? null : d.sheets[0].pageSetup?.printArea ?? '#REF!')],
]
const book = (boxes: Box[]): Any => ({
  format: 'bento/dash', version: 1, docId: 'd', title: 't', modified: '2026-01-01T00:00:00Z',
  names: Object.fromEntries(boxes.map((b, i) => [`n${i}`, { ref: `S!${a1(b, '$')}` }])),
  sheets: [
    { id: 's', name: 'S', kind: 'canvas', cells: {}, validations: boxes.map((b, i) => ({ id: `v${i}`, ref: a1(b), rule: { kind: 'number', min: 0 } })), protectedRanges: boxes.map((b, i) => ({ id: `p${i}`, ref: a1(b) })), pageSetup: { printArea: a1(boxes[0] ?? null) }, merges: boxes.map((b, i) => ({ id: `m${i}`, r0: b!.row[0], r1: b!.row[1], c0: b!.col[0], c1: b!.col[1] })),
      ...Object.fromEntries(boxes.map((b, i) => [`chartData:c${i}`, { on: 's', series: [{ values: a1(b) }] }])) },
    { id: 'o', name: 'O', kind: 'canvas', cells: Object.fromEntries(boxes.map((b, i) => [`A${i + 1}`, { f: `=SUM(S!${a1(b)})` }])) },
  ],
})

function run(n: number): string | null {
  let seed = n * 7919 + 13
  const R = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648, I = (k: number): number => Math.floor(R() * k)
  DashSync.many = n % 2 ? 6 : 1
  let boxes: Box[] = Array.from({ length: 4 }, () => { const r = I(6), c = I(4); return { row: [r, r + 1 + I(4)], col: [c, c + 1 + I(3)] } })
  const people = Array.from({ length: n % 3 ? 1 : 2 }, (_, i) => new Person(`p${i}`, copy(book(boxes))))
  let done: Box[][] = [], undone: Box[][] = [], who = -1, name = 9, focus = I(8)
  const log: string[] = []
  for (let step = 0; step < STEPS; step++) {
    const i = I(people.length), p = people[i], what = R()
    if (i !== who) { done = []; undone = []; who = i } // (an undo after somebody else's edit is not about places)
    if (what < 0.17 && done.length) { undone.push(boxes); boxes = done.pop()!; p.store.undo(); log.push(`p${i} undo`) } else if (what < 0.26 && undone.length) { done.push(boxes); boxes = undone.pop()!; p.store.redo(); log.push(`p${i} redo`) } else if (what < 0.34) {
      people[i] = new Person(`p${name++}`, copy(p.store.doc), R() < 0.5 && people.length === 1 ? undefined : copy(p.sync.toJSON()))
      done = []; undone = []; log.push(`p${i} opens again`)
    } else {
      // near one place, again and again: that is where lines that came and went lie together
      const axis: Axis = R() < 0.6 ? 'row' : 'col', at = Math.max(0, focus + I(3) - 1), count = R() < 0.6 ? 1 + I(3) : -1 - I(3)
      if (R() < 0.2) focus = I(8)
      done.push(boxes); undone = []
      // now and then two or three blocks apart from each other in one step, from the last one up, as the menu does
      const each = [at]
      if (R() < 0.25) for (let k = 1 + I(2); k > 0; k--) each.unshift(each[0] + Math.abs(count) + 1 + I(2))
      for (const x of each) boxes = boxes.map((b) => moved(b, axis, x, count))
      p.store.commit(each.map((x) => ({ op: 'shiftCanvas', sheet: 's', axis, at: x, count })))
      log.push(`p${i} ${axis} ${each.map((x) => x + 1).join('+')} ${count > 0 ? '+' : ''}${count}`)
    }
    const me = people[i], ops = me.out.splice(0)
    people.forEach((q, j) => { if (j !== i) q.sync.apply(q.store.doc, copy(ops)) })
    for (const q of people) for (const [kind, read] of KINDS) for (let k = 0; k < boxes.length; k++) {
      const got = read(q.store.doc, k)
      const b = boxes[k]
      if (kind === 'a merge' && got === '#REF!' && b && b.row[0] === b.row[1] && b.col[0] === b.col[1]) continue // one cell merges nothing
      if (got !== null && got !== a1(b)) return `${kind} says ${got}, should say ${a1(b)}\n      after ${log.join(', ')}`
    }
  }
  return null
}

console.log('one after another')
{
  const cells = { B2: { v: 1200 }, B3: { v: 400 }, B4: { v: 150 }, B6: { f: '=SUM(B2:B4)' } }
  const one = (axis: Axis): Person => { const d = book([]); d.sheets[0].cells = axis === 'row' ? copy(cells) : { B2: { v: 1200 }, C2: { v: 400 }, D2: { v: 150 }, F2: { f: '=SUM($B2:D$2)' } }; return new Person('ann', d) }
  const p = one('row')
  p.shift('row', 3, -1); p.shift('row', 3, 1); p.shift('row', 3, 1)
  p.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { B4: { v: 1000 } } })
  const f = p.store.doc.sheets[0].cells.B7.f, v = recalcWorkbook(workbookSources(p.store.doc)).get('s')!.values.get(cellKey(6, 1))
  ok(f === '=SUM(B2:B3)' && v === 1600, `the last row of a total deleted, two rows put in there: neither is in it (${f}, ${v})`)
  const q = one('col')
  q.shift('col', 3, -1); q.shift('col', 3, 2); q.shift('col', 4, 1); q.shift('col', 3, 1)
  ok(q.store.doc.sheets[0].cells.I2.f === '=SUM($B2:C$2)', `columns: two at once, one between those two, one more in front (${q.store.doc.sheets[0].cells.I2.f})`)
  const u = one('row')
  u.shift('row', 3, -1); u.shift('row', 3, 1); u.store.undo(); u.store.undo(); u.store.redo(); u.store.redo()
  const w = one('row')
  w.shift('row', 3, -1); w.shift('row', 3, 1); w.store.undo(); w.store.undo(); w.shift('row', 3, 1); w.shift('row', 4, -1)
  ok(u.store.doc.sheets[0].cells.B6.f === '=SUM(B2:B3)' && w.store.doc.sheets[0].cells.B6.f === '=SUM(B2:B4)', `undone twice and made again it is outside; put in while the last row is there, it is inside (${u.store.doc.sheets[0].cells.B6.f}, ${w.store.doc.sheets[0].cells.B6.f})`)
  // two who both know that the row is gone put rows in there at once, two each; then a third one more
  const file = book([]); file.sheets[0].cells = copy(cells)
  const [a, b, c] = ['a', 'b', 'c'].map((n) => new Person(n, copy(file))), all = [a, b, c]
  const tell = (from: Person): void => { const ops = from.out.splice(0); for (const x of all) if (x !== from) x.sync.apply(x.store.doc, copy(ops)) }
  a.shift('row', 3, -1); tell(a)
  a.shift('row', 3, 1); a.shift('row', 3, 1); b.shift('row', 3, 2); b.shift('row', 4, 1); tell(a); tell(b)
  c.shift('row', 3, 1); tell(c)
  const said = all.map((x) => x.store.doc.sheets[0].cells.B11?.f)
  ok(said.every((x) => x === '=SUM(B2:B3)'), `two people at once, two rows each, then a third person: none is in it (${said.join(', ')})`)
}
console.log(`\n${RUNS} runs of ${STEPS} steps`)
let bad = 0
for (let i = SEED; i < SEED + RUNS; i++) {
  let why: string | null
  try { why = run(i) } catch (err) { why = `threw: ${(err as Error).stack?.split('\n').slice(0, 4).join('\n')}` }
  if (why && ++bad <= Number(process.env.SHOW ?? 3)) console.log(`  run ${i}: ${why}`)
}
ok(!bad, `every range has exactly the rows and columns it should (${bad} of ${RUNS} runs do not)`)

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
