#!/usr/bin/env node
// What is deleted keeps its text, and nothing newer is written over.
//
//   node scripts/test-dash-parked.ts            (RUNS=n SEED=n ACTORS=n STEPS=n SOLO=n)
//
// docs/dash-collab.md §6.9b. Copies that agree on a loss agree too, so agreement is not what
// this looks at. `Lastword` is a plain map beside the copies: every edit anybody ever sent is
// read into it, and for each cell the one with the latest stamp stays. It knows nothing of
// deleting: a deleted row does not make it forget. At the end every cell on every copy has to
// say what that map says. For one person alone, undoing everything has to give exactly the
// start, and doing it all again exactly the end; and nothing may be written into the workbook
// after it has told that it changed (a total would show the old sum).

import { registerHooks } from 'node:module'
registerHooks({ load: (u: string, c: unknown, n: (u: string, c: unknown) => unknown) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
const { Store, applyPatch } = await import('../dash/src/store.ts')
const { DashSync, committableList } = await import('../dash/src/sync/crdt.ts')
const { idsOf } = await import('../dash/src/sync/codec.ts')
const { colToLetters } = await import('../dash/src/a1.ts')
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

const RUNS = Number(process.env.RUNS ?? 250), SEED = Number(process.env.SEED ?? 1), ACTORS = Number(process.env.ACTORS ?? 3), STEPS = Number(process.env.STEPS ?? 30), SOLO = Number(process.env.SOLO ?? 250)
let checks = 0, failures = 0
const ok = (cond: boolean, msg: string, more?: unknown): void => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok   ' : 'FAIL '} ${msg}${cond || more === undefined ? '' : `\n        ${typeof more === 'string' ? more : JSON.stringify(more)}`}`) }
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x))
const A = (r: number, c: number): string => `${colToLetters(c)}${r + 1}`

const ROWS = 8, COLS = 5
const book = (given?: Any): Any => {
  const cells = given && copy(given)
  const own: Any = {}
  if (!cells) for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if ((r + c) % 3) own[A(r, c)] = { v: `file${r}.${c}`, ...((r * c) % 4 === 1 ? { bold: true } : {}) }
  return {
    format: 'bento/dash', version: 1, docId: 'd', title: 't', modified: '2026-01-01T00:00:00Z',
    sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: cells ?? own, ...(cells ? {} : { rows: { 3: 33, 6: 66 }, cols: { B: 120 } }) }, { id: 'o', name: 'O', kind: 'canvas', cells: { A1: { v: 'other' } } },
      { id: 't', name: 'T', kind: 'table', columns: [{ id: 'k', name: 'K', type: 'text' }, { id: 'm', name: 'M', type: 'text' }], rids: [[1, 4]], nextRid: 5, steps: [], data: { k: { enc: 'raw', v: ['a', 'b', 'c', 'd'] }, m: { enc: 'dict', dict: ['x', 'y'], idx: [0, 1, 0, null] } } }],
  }
}

/** the last write to every cell, half by half, and to every size; and which edits said so */
class Lastword {
  m = new Map<string, { l: number; a: string; v: string; c?: Any }>()
  start: Any
  constructor(doc: Any) {
    this.start = doc
    const s = doc.sheets.find((x: Any) => x.id === 's')
    for (const [k, c] of Object.entries(s.cells) as Any) this.cell(k, c, 3, 0, '')
    for (const [k, v] of Object.entries(s.cols ?? {})) this.set(`w${k}`, String(v), 0, '')
    for (const [k, v] of Object.entries(s.rows ?? {})) this.set(`h${k}`, String(v), 0, '')
  }
  static g(c: Any): string { return canon({ v: c?.v, f: c?.f }) }
  static p(c: Any): string { return canon({ bold: c?.bold, align: c?.align }) }
  /** the last time the sheet was put in whole: what is older is of another version */
  floor = { l: -1, a: '' }
  set(k: string, v: string, l: number, a: string, c?: Any): void {
    if (k[0] !== 't' && (l < this.floor.l || (l === this.floor.l && a < this.floor.a))) return
    const had = this.m.get(k)
    if (!had || l > had.l || (l === had.l && a > had.a)) this.m.set(k, { l, a, v, c })
  }
  cell(k: string, c: Any, m: number, l: number, a: string): void {
    const at = idsOf(k)!.join(' ')
    if (m & 1) this.set(`g ${at}`, Lastword.g(c), l, a, c)
    if (m & 2) this.set(`p ${at}`, Lastword.p(c), l, a)
  }
  hear(ops: Any[]): void {
    for (const o of ops) {
      if (o.sh === 't' && o.op === 'cell') o.rids.forEach((r: number, i: number) => this.set(`t ${o.col} ${r}`, canon(o.v[i]), o.l, o.a))
      if (o.op === 'ins' && o.n === 's\u001fs' && (o.l > this.floor.l || (o.l === this.floor.l && o.a > this.floor.a))) {
        this.floor = { l: o.l, a: o.a }
        for (const [k, e] of this.m) if (k[0] !== 't' && (e.l < o.l || (e.l === o.l && e.a < o.a))) this.m.delete(k)
        for (const [k, c] of Object.entries(o.node.cells) as Any) this.cell(k, c, 3, o.l, o.a)
        for (const [k, v] of Object.entries(o.node.cols ?? {})) this.set(`w${k}`, String(v), o.l, o.a)
        for (const [k, v] of Object.entries(o.node.rows ?? {})) this.set(`h${k}`, String(v), o.l, o.a)
      }
      if (o.sh !== 's') continue
      if (o.op === 'cvc') o.keys.forEach((k: string, i: number) => this.cell(k, o.v[i], o.m[i], o.l, o.a))
      if (o.op === 'cvz') o.keys.forEach((k: string, i: number) => this.set(k, String(o.v[i] ?? ''), o.l, o.a))
    }
  }
  /** the first place where a copy says something else, or null */
  differs(p: Person): string | null {
    const s = p.s
    const t = p.store.doc.sheets.find((x: Any) => x.id === 't')
    if (t) for (const [k, e] of this.m) if (k[0] === 't') { const [, col, rid] = k.split(' '), d = t.data[col], i = Number(rid) - 1, is = canon(d.enc === 'dict' ? (d.idx[i] === null ? null : d.dict[d.idx[i]]) : d.v[i]); if (is !== e.v) return `the dataset says ${is} at ${col}${rid}, and the last write to it was ${e.v}` }
    if (!s) return null
    const x = p.sync.lines.of('s', 'row'), y = p.sync.lines.of('s', 'col')
    const want = new Map<string, string>(), none = { g: Lastword.g(null), p: Lastword.p(null) }
    for (const [k, e] of this.m) {
      if (k[0] === 'w' || k[0] === 'h' || k[0] === 't') continue
      const [half, r, c] = k.split(' '), id = (t: string): Any => (/^\d+$/.test(t) ? Number(t) : t)
      const at = [x.pos(id(r)), y.pos(id(c))]
      if (at[0] < 0 || at[1] < 0 || (e.c?.f !== undefined && !e.l)) { if (at[0] >= 0 && at[1] >= 0) want.set(`${half} ${A(at[0], at[1])}`, '') ; continue }
      // (a formula travels in identities: as this copy reads it)
      want.set(`${half} ${A(at[0], at[1])}`, e.c?.f === undefined ? e.v : Lastword.g(p.sync.cx().decCell(e.c, 's').cell))
    }
    for (const k of Object.keys(s.cells)) for (const h of ['g', 'p'] as const) { const w = `${h} ${k}`; if (!want.has(w)) want.set(w, none[h]) }
    for (const [k, v] of want) { const [h, at] = k.split(' '), is = (h === 'g' ? Lastword.g : Lastword.p)(s.cells[at]); if (v !== '' && is !== v) return `${at} says ${is}, and the last write to it was ${v}` }
    const sizes = new Map<string, string>()
    for (const [k, e] of this.m) { if (k[0] !== 'w' && k[0] !== 'h') continue; const at = p.sync.cx().sizeAt('s', k); if (at !== null) sizes.set(at, e.v) }
    for (const [w, bag] of [['w', s.cols], ['h', s.rows]] as const) for (const [k, v] of Object.entries(bag ?? {})) if ((sizes.get(w + k) ?? '') !== String(v)) return `size ${w}${k} is ${v}, and the last one given was ${sizes.get(w + k)}`
    for (const [k, v] of sizes) if (v !== '' && String((k[0] === 'w' ? s.cols : s.rows)?.[k.slice(1)]) !== v) return `size ${k} is gone, and the last one given was ${v}`
    return null
  }
}

/** One person: a store and an engine, joined as the session joins them. */
class Person {
  store: Any; sync: Any; out: Any[] = []; late: string | null = null
  constructor(name: string, doc: Any, state?: Any) {
    this.sync = state ? DashSync.fromJSON(name, state) : new DashSync(name)
    this.sync.adopt(doc)
    const store = this.store = new Store(doc), sync = this.sync
    store.beforePatch((list: Any[]) => { const l = committableList(store.doc, list); if (l.length) this.out.push(...copy(sync.local(store.doc, l))); return l }, { undo: true })
    store.afterPatch(() => { this.out.push(...copy(sync.untie(store.doc))); sync.settle(store.doc) })
    store.lineKeeper = { mark: () => sync.lineMark(), now: (p: Any[], m: unknown) => sync.remap(store.doc, p, m) }
    store.on('doc', () => { this.told = canon(store.doc.sheets) })
  }
  told = ''
  /** …and did anything change after it was said that something had? */
  quiet(): boolean { return this.told === '' || this.told === canon(this.store.doc.sheets) }
  hear(ops: Any[]): void { this.sync.apply(this.store.doc, copy(ops)); this.told = '' }
  merge(o: Person): void { this.sync.mergeSnapshot(this.store.doc, copy(o.store.doc), copy(o.sync.toJSON())); this.told = '' }
  type(cells: Any): void { this.store.commit({ op: 'setCanvasCells', sheet: 's', cells }) }
  shift(axis: string, at: number, count: number): void { this.store.commit({ op: 'shiftCanvas', sheet: 's', axis, at, count }) }
  drop(): void { this.store.commit({ op: 'setSheet', id: 's' }) }
  undo(): void { this.store.undo() }
  get s(): Any { return this.store.doc.sheets.find((s: Any) => s.id === 's') }
  at(k: string): Any { return this.s?.cells[k]?.v }
  mail(): Any[] { return this.out.splice(0) }
}
const three = (cells?: Any): [Person, Person, Person] => [new Person('ann', book(cells)), new Person('bob', book(cells)), new Person('cat', book(cells))]
const column = (): Any => ({ ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`A${i + 1}`, { v: `row ${i + 1}` }])), ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`B${i + 1}`, { v: (i + 1) * 10 }])), D1: { f: '=SUM(B1:B8)' } })

/** what a copy shows: a column's values, not how they are stored */
const shown = (p: Person): string => canon(p.store.doc.sheets.map((s: Any) => (s.kind === 'table' ? { ...s, data: Object.fromEntries(Object.entries(s.data).map(([k, d]: Any) => [k, d.enc === 'dict' ? d.idx.map((i: Any) => (i === null ? null : d.dict[i])) : d.v])) } : s)))

// --- one by one -------------------------------------------------------------

console.log('\nOne person alone')
for (const [name, list] of [
  ['two rows above row 5 and above row 2', [['row', 4, 2], ['row', 1, 2]]],
  ['…from the top', [['row', 1, 2], ['row', 6, 2]]],
  ['a row put in and a column deleted', [['row', 1, 1], ['col', 1, -1]]],
  ['a column deleted and a row put in', [['col', 1, -1], ['row', 1, 1]]],
  ['two deletes, the upper first', [['row', 1, -2], ['row', 3, -2]]],
  ['a row deleted and a column deleted', [['row', 2, -1], ['col', 1, -1]]],
] as Array<[string, Array<[string, number, number]>]>) {
  const [a, b] = three(column()), start = canon(a.store.doc.sheets[0].cells)
  a.store.commit(list.map(([axis, at, count]) => ({ op: 'shiftCanvas', sheet: 's', axis, at, count })))
  const end = canon(a.s.cells)
  let late = !a.quiet()
  a.undo(); late ||= !a.quiet()
  const back = canon(a.s.cells) === start
  a.store.redo(); late ||= !a.quiet()
  const again = canon(a.s.cells) === end
  a.undo(); late ||= !a.quiet()
  b.hear(a.mail())
  ok(back && again && canon(a.s.cells) === start && canon(b.s.cells) === start, `${name}, in one step: undo, redo, undo, and a colleague has the same`, { back, again })
  ok(!late, `${name}: nothing is written after the change was told`)
}

console.log('\nUndoing a delete does not write over newer work')
{
  const [a, b] = three(column()), w = new Lastword(book(column()))
  b.shift('row', 2, -2); b.undo(); b.type({ A4: { v: 'NEW' }, B4: { v: 999 } }); b.store.commit({ op: 'setCanvasSizes', sheet: 's', rows: { 4: 77 } })
  a.shift('row', 3, -2)
  const x = a.mail(), y = b.mail()
  w.hear([...x, ...y]); a.hear(y); b.hear(x)
  a.undo()
  const z = a.mail(); w.hear(z); b.hear(z)
  ok(a.at('A4') === 'NEW' && a.at('B4') === 999 && a.s.rows?.[4] === 77, 'what somebody typed in the row meanwhile stays, on the screen of the one who undoes', { a4: a.at('A4'), b4: a.at('B4'), h: a.s.rows })
  ok(w.differs(a) === null && w.differs(b) === null && canon(a.s) === canon(b.s), '…and everybody has the last write', w.differs(a) ?? w.differs(b))
}

console.log('\nWhat is typed reaches a copy that catches up by a snapshot')
{
  const [a, b, c] = three(column()), w = new Lastword(book(column())), all: Any[] = []
  const send = (p: Person): Any[] => { const o = p.mail(); all.push(...o); return o }
  a.shift('col', 1, 1)
  b.hear(send(a))
  a.drop(); a.undo()
  const late = send(a)
  b.type({ A2: { v: 'BOB' }, B3: { v: 'IN THE NEW COLUMN' } })
  b.drop(); b.undo()
  c.hear(send(b)) // (they wait for the column)
  c.merge(a)
  a.hear(all.filter((o) => o.a === 'bob')); b.hear(late)
  w.hear(all)
  ok(c.at('A2') === 'BOB' && c.at('B3') === 'IN THE NEW COLUMN', 'edits that waited for a column are there when the snapshot brings it', { a2: c.at('A2'), b3: c.at('B3') })
  ok([a, b, c].every((p) => w.differs(p) === null), '…and everybody has the last write', [a, b, c].map((p) => w.differs(p)))
}

console.log('\nWhat was cleared stays cleared')
for (const first of ['the one who cleared it', 'the other']) for (const more of [0, 5]) {
  const [a, b] = three({ A1: { v: 'secret' }, B1: { v: 'x' } })
  b.drop(); b.undo()
  for (let i = 0; i < more; i++) a.type({ C1: { v: i } })
  a.type({ A1: null }); a.shift('col', 0, -1)
  if (first === 'the other') { b.merge(a); a.merge(b) } else { a.merge(b); b.merge(a) }
  a.mail(); a.undo()
  b.hear(a.mail())
  ok(a.at('A1') === undefined && b.at('A1') === undefined, `a cell cleared before its column was deleted comes back empty, after snapshots both ways (${first} first, ${more} edits before)`, { a: a.at('A1'), b: b.at('A1') })
  ok(!JSON.stringify([a.sync.toJSON().stash, b.sync.toJSON().stash]).includes('secret'), '…and nobody keeps the old text for it')
}

console.log('\nFormatting has a last word of its own')
for (const more of [0, 3]) for (const text of [true, false]) for (const soon of [true, false]) {
  const file = (): Any => ({ A1: { v: 1 }, ...(text ? { C1: { v: 'c' } } : {}) }), [a, b, c] = three(file()), w = new Lastword(book(file())), all: Any[] = []
  const send = (p: Person): Any[] => { const o = p.mail(); all.push(...o); return o }
  a.type({ C1: { ...(text ? { v: 'c' } : {}), bold: true } })
  for (let i = 0; i < more; i++) b.type({ A1: { v: 9 + i } })
  b.drop(); b.undo()
  const x = send(a), y = send(b)
  if (soon) a.hear(y)
  c.hear(x); c.shift('col', 2, -1); c.hear(y); c.undo()
  const z = send(c)
  if (!soon) a.hear(y)
  a.hear(z); b.hear(x); b.hear(z)
  w.hear(all)
  ok([a, b, c].every((p) => p.s.cells.C1?.bold === true && w.differs(p) === null), `bold set while somebody deletes the sheet and undoes it is there for everybody (${text ? 'a cell with text' : 'an empty cell'}, ${more} edits before)`, [a, b, c].map((p) => p.s.cells.C1))
}

/** who shows a sheet again that they have not got, or not all of, asks, and everybody who has it sends it (session.ts `ask`) */
/** Who has lines back in which something was written that they have not got asks for that, and who has it gives it (session.ts `want`). */
function wanted(ps: Any[]): void { for (const p of ps) for (const q of ps) if (q !== p && p.sync.wants.length) { p.sync.receive(p.store.doc, copy(q.sync.give(copy(p.sync.wants)))); p.out.push(...copy(p.sync.returned(p.store.doc))) } }
function asked(ps: Any[]): void { for (let i = 0; i < 3; i++) for (const p of ps) { const l: string[] = p.sync.lacking; if (l.length) for (const q of ps) if (q !== p && q.store.doc.sheets.some((s: Any) => l.includes(s.id))) p.merge(q) } }
console.log('\nA deleted sheet goes on receiving what others do')
{
  const [a, b, c] = three(column())
  a.drop()
  const x = a.mail()
  b.type({ A3: { v: 'typed meanwhile' } }); b.shift('row', 0, 1); b.type({ A1: { v: 'new first row' } })
  const y = b.mail()
  a.hear(y); b.hear(x); c.merge(a)
  ok(!a.s && !b.s && !c.s, 'it is not shown')
  a.undo()
  const z = a.mail(); b.hear(z); c.hear(z); asked([a, b, c]); wanted([a, b, c])
  ok([a, b, c].every((p) => p.at('A4') === 'typed meanwhile' && p.at('A1') === 'new first row' && p.s.cells.D2?.f === '=SUM(B2:B9)'), 'and when the delete is undone, all of it is there', [a, b, c].map((p) => p.s?.cells))
  ok(JSON.stringify(z).length < 400, 'undoing it sends no text')
}
{
  // others' formulas and names go on being followed in it, and by it
  const [a, b] = three(column())
  a.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { E1: { f: '=O!B2' } } }); a.store.commit({ op: 'setCanvasCells', sheet: 'o', cells: { B2: { v: 5 }, C1: { f: '=S!B3' } } })
  b.hear(a.mail())
  a.drop()
  a.store.commit({ op: 'shiftCanvas', sheet: 'o', axis: 'row', at: 0, count: 2 })
  b.shift('row', 0, 1)
  const x = a.mail(), y = b.mail()
  a.hear(y); b.hear(x)
  a.undo(); a.undo()
  b.hear(a.mail())
  const o = (p: Person): Any => p.store.doc.sheets.find((s: Any) => s.id === 'o').cells
  ok([a, b].every((p) => p.s?.cells.E2?.f === '=O!B2' && o(p).C1?.f === '=S!B4'), 'rows put in elsewhere and in it meanwhile are followed, both ways', [a, b].map((p) => [p.s?.cells.E2, o(p).C1]))
}
{
  // a dataset is put away the same way
  const a = new Person('ann', book()), b = new Person('bob', book()), t = (p: Person): Any => p.store.doc.sheets.find((s: Any) => s.id === 't')
  a.store.commit({ op: 'setSheet', id: 't' })
  b.store.commit({ op: 'setCells', sheet: 't', col: 'k', rids: [2], v: ['typed meanwhile'] })
  const x = a.mail(), y = b.mail()
  a.hear(y); b.hear(x)
  a.undo(); b.hear(a.mail())
  ok([a, b].every((p) => JSON.stringify(t(p)?.data).includes('typed meanwhile')), 'a dataset too: what somebody wrote in it before they heard is there when it comes back', [a, b].map((p) => t(p)?.data))
}

{
  // a dataset made into a spreadsheet, in its place
  const { convertToRange } = await import('../dash/src/tableize.ts')
  const a = new Person('ann', book()), b = new Person('bob', book()), c = new Person('cat', book()), t = (p: Person): Any => p.store.doc.sheets.find((s: Any) => s.id === 't')
  let refused = 0
  a.sync.onRefused = () => refused++
  a.store.commit(convertToRange(a.store.doc, 't').patches); b.hear(a.mail()); c.merge(a)
  ok([a, b, c].every((p) => t(p).kind === 'canvas' && t(p).cells.A3.v === 'b') && !a.sync.unsynced, 'a dataset converted to a spreadsheet is one for everybody, by edit and by snapshot', [a, b, c].map((p) => t(p).kind))
  a.undo(); b.hear(a.mail()); c.merge(a)
  ok([a, b, c].every((p) => t(p).kind === 'table') && shown(a) === shown(b) && shown(a) === shown(c), 'and undone, a dataset again', [a, b, c].map((p) => t(p).kind))
  a.store.redo(); b.hear(a.mail())
  b.store.commit({ op: 'setCanvasCells', sheet: 't', cells: { D9: { v: 'BOB' } } }); a.hear(b.mail())
  a.undo(); b.hear(a.mail())
  ok(refused === 1 && [a, b].every((p) => t(p).cells?.D9?.v === 'BOB'), 'but not once somebody else has typed in it: that would go, so it is not done, and it is said', { refused, kinds: [a, b].map((p) => t(p).kind) })
}

{
  // one name, two sheets; and what pointed at the one that was deleted
  const [a, b] = three(column()), o = (p: Person): Any => p.store.doc.sheets.find((s: Any) => s.id === 'o').cells, tabs = (p: Person): string => p.store.doc.sheets.map((s: Any) => s.name).join(), swap = (): void => { const x = a.mail(), y = b.mail(); a.hear(y); b.hear(x) }
  a.store.commit({ op: 'setCanvasCells', sheet: 'o', cells: { C1: { f: '=S!B3' }, C2: { f: '=SUM(S!B1:B2)' } } }); swap()
  a.drop(); b.shift('row', 0, 1); swap(); a.undo(); swap()
  ok([a, b].every((p) => o(p).C1.f === '=S!B4' && o(p).C2.f === '=SUM(S!B2:B3)' && p.at('B4') === 30), 'formulas that pointed at a deleted sheet read it again when it is back', [o(a), o(b)])
  a.drop(); swap()
  b.store.commit({ op: 'setSheet', id: 'new', sheet: { id: 'new', name: 's', kind: 'canvas', cells: { B4: { v: 'of the new one' } } }, at: 0 }); swap()
  a.undo(); swap()
  ok(tabs(a) === 's,S (2),O,T' && tabs(a) === tabs(b) && a.at('B4') === 30 && canon(a.store.doc.sheets) === canon(b.store.doc.sheets), 'its name taken by another sheet meanwhile, it comes back as “S (2)”, for everybody', [tabs(a), tabs(b)])
  a.type({ F1: { f: '=B4' } }); swap()
  ok(b.s.cells.F1.f === '=B4', '…and goes on as before')
}
{
  // the last sheets, by two people at the same moment
  const one = (n: string): Person => { const d = book(column()); d.sheets = d.sheets.filter((s: Any) => s.id !== 't'); return new Person(n, d) }
  const a = one('ann'), b = one('bob'), c = one('cat'), ids = (p: Person): string => p.store.doc.sheets.map((s: Any) => s.id).join()
  a.drop(); b.store.commit({ op: 'setSheet', id: 'o' })
  const x = a.mail(), y = b.mail()
  a.hear(y); b.hear(x); c.merge(a); c.merge(b)
  ok(ids(a) !== '' && ids(a) === ids(b) && ids(a) === ids(c) && ids(a).split(',').length === 1, 'two people cannot delete the last two sheets together: one stays, the same for everybody', [ids(a), ids(b), ids(c)])
  const stays = ids(a), more = a.sync.rescue(a.store.doc)
  b.hear(more); c.hear(more); b.undo(); b.undo(); const z = b.mail(); a.hear(z); c.hear(z)
  a.undo(); const v = a.mail(); b.hear(v); c.hear(v)
  ok(ids(a).split(',').length === 2 && ids(a) === ids(b) && ids(a) === ids(c), 'and it does not go when the other one is brought back', [stays, ids(a), ids(b), ids(c)])
}
{
  // told, with the text
  const [a, b] = three(column()), told: Any[] = []
  b.sync.onTaken = (s: Any) => told.push(s)
  b.type({ C2: { v: 'just now' } }); a.drop(); b.hear(a.mail())
  ok(told.length === 1 && told[0].axis === 'sheet' && told[0].said[0] === 'just now', 'who had just typed in it is told, with the text', told)
  a.drop(); ok(told.length === 1, '…once')
}

console.log('\nTwo values under one stamp')
{
  const [a, b, c] = three(column()), cell = (v: string): Any => ({ a: 'eve', s: 1, l: 7, op: 'cvc', sh: 's', keys: ['A2', 'A5'], v: [{ v }, { v }], m: [3, 3] })
  a.hear([cell('one')]); b.hear([cell('two')]); c.shift('row', 4, -1); c.hear([cell('one')])
  a.merge(b); b.merge(a); c.merge(b); a.merge(c); b.merge(c); c.undo(); const o = c.mail(); a.hear(o); b.hear(o)
  ok([a, b, c].every((p) => p.at('A2') === 'two' && p.at('A5') === 'two'), 'everybody ends with the same one, in a cell and in a deleted row', [a, b, c].map((p) => [p.at('A2'), p.at('A5')]))
}

console.log('\nWhat only an undo step knows')
{
  // the state is another one than when the row was deleted, and knows nothing of what was in it
  const step = (cut: boolean, cleared: boolean): [Any, Any[], Person] => {
    const p = new Person('ann', book(column()))
    p.shift('row', 2, -1); p.mail()
    const j = copy(p.sync.toJSON(true)); delete j.stash
    if (cut) j.cut = 1
    if (cleared) j.regs = { 's\u001fs': { 'g\u001fA3': [9, 'bob'] } }
    const next = DashSync.fromJSON('ann', j)
    next.adopt(p.store.doc); p.sync = next
    const q = new Person('bob', copy(p.store.doc), copy(j))
    return [p, [], q]
  }
  const run = (cut: boolean, cleared: boolean): [Any, Any, Any[]] => {
    const [p, , q] = step(cut, cleared), sent: Any[] = [], s = p.store, inv = [{ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 2, count: 1, ids: [[2, 1]], gone: true, restore: { A3: { v: 'row 3' }, B3: { v: 30, bold: true } } }]
    sent.push(...copy(p.sync.local(s.doc, inv))); applyPatch(s.doc, inv[0] as Any); p.sync.settle(s.doc); q.hear(sent)
    return [p, q, sent]
  }
  const [p, q, sent] = run(false, false)
  ok(p.at('A3') === 'row 3' && q.at('B3') === 30 && q.s.cells.B3.bold && sent.some((o) => o.op === 'cvc' && o.l > sent[0].l) && !sent[0].vals, 'is written as an edit of its own, and everybody gets it', sent)
  const [r, t] = run(false, true)
  ok(r.at('A3') === undefined && t.at('A3') === undefined && r.at('B3') === 30, 'but not where somebody has cleared the cell')
  const [u, v] = run(true, false)
  ok(u.at('A3') === undefined && v.at('A3') === undefined, 'and not at all when the state was once left out of a file: it may have been cleared')
}

console.log('\nA snapshot nobody can mean')
{
  const [a, b] = three(column()), was = canon(a.store.doc)
  for (const n of [100_000_000, 1_000_000_000]) {
    const doc = copy(b.store.doc), t0 = performance.now()
    doc.sheets[0].lines = { r: { del: [[2, n, 2, 'eve']] } }
    const p = new Person('dan', book(column()))
    p.sync.mergeSnapshot(p.store.doc, doc, copy(b.sync.toJSON()))
    const ms = performance.now() - t0
    ok(ms < 500, `a delete of ${n} lines takes no time`, `${Math.round(ms)} ms`)
    const q = new Person('eve', book(column())), t1 = performance.now()
    q.sync.apply(q.store.doc, [{ a: 'mallory', s: 1, l: 5, op: 'lst', sh: 's', ax: 'row', ids: [[2, 1_000_000]], dead: 1 }, { a: 'mallory', s: 2, l: 6, op: 'lst', sh: 's', ax: 'row', ids: [[2, 1_000_000]], dead: 0 }])
    ok(performance.now() - t1 < 500 && canon(q.s.cells) === canon(book(column()).sheets[0].cells), '…nor as an edit, there and back')
  }
  const state = copy(b.sync.toJSON()), stamp = [9, 'eve'], shs = (s: Any): Any => ({ ...copy(b.store.doc), sheets: s })
  const bad: Array<[string, Any, Any]> = [
    ['no sheets', shs(undefined), state], ['sheets that are not a list', shs({ a: 1 }), state], ['a sheet that is nothing', shs([null]), state],
    ['a sheet without cells', shs([{ id: 's', name: 'S', kind: 'canvas', cells: null }]), state], ['a sheet of cells that are numbers', shs([{ id: 's', name: 'S', kind: 'canvas', cells: { A1: 5 } }]), state],
    ['a dataset without columns', shs([{ id: 's', name: 'S', kind: 'table' }]), state], ['two sheets with one id', shs([b.s, b.s]), state],
    ['an insert of a sheet it does not have', shs([copy(b.store.doc.sheets[1])]), { ...state, births: { ['s\u001fs']: stamp } }],
    ['nothing at all', null, state], ['an attic that is a list', copy(b.store.doc), { ...state, attic: [1] }], ['an attic with nothing in it', copy(b.store.doc), { ...state, attic: { s: null } }],
  ]
  for (const [name, doc, st] of bad) {
    let threw = ''
    try { a.sync.mergeSnapshot(a.store.doc, copy(doc), copy(st)) } catch (err) { threw = String(err) }
    ok(!threw && canon(a.store.doc.sheets) === canon(JSON.parse(was).sheets), `${name}: the workbook stays as it was`, threw || canon(a.store.doc.sheets).slice(0, 200))
  }
}

// --- at random --------------------------------------------------------------

type Rand = { R: () => number; I: (n: number) => number }
const dice = (n: number): Rand => { let s = n * 7919 + 13; const R = (): number => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; return { R, I: (k) => Math.floor(R() * k) } }

/** an edit of one step: often several blocks, rows and columns together, with typing in between */
function step({ R, I }: Rand, s: Any, n: () => string): Any[] {
  let rows = ROWS + 1, cols = COLS + 1
  for (const k of Object.keys(s.cells)) { const m = /^([A-Z]+)(\d+)$/.exec(k)!; rows = Math.max(rows, Number(m[2])); cols = Math.max(cols, m[1].charCodeAt(0) - 64) }
  const cell = (): string => A(I(rows), I(cols)), out: Any[] = []
  const write = (): Any => {
    const cells: Any = {}
    for (let i = 0; i <= I(3); i++) {
      const k = cell(), had = s.cells[k], x = R()
      cells[k] = x < 0.22 ? null : x < 0.45 ? { ...had, bold: !had?.bold } : x < 0.5 ? { ...had, align: ['left', 'right', 'center'][I(3)] } : { ...had, v: n() }
      if (cells[k] && !Object.values(cells[k]).some((v) => v !== undefined && v !== false)) cells[k] = null
    }
    return { op: 'setCanvasCells', sheet: 's', cells }
  }
  const x = R()
  if (x < 0.42) return [write()]
  if (x < 0.5) return [{ op: 'setCanvasSizes', sheet: 's', ...(R() < 0.6 ? { rows: { [1 + I(rows)]: R() < 0.2 ? null : 20 + I(60) } } : { cols: { [colToLetters(I(cols))]: R() < 0.2 ? null : 50 + I(99) } }) }]
  const k = R() < 0.45 ? 1 : 2 + I(2)
  for (let i = 0; i < k; i++) {
    const axis = R() < 0.65 ? 'row' : 'col', end = axis === 'row' ? rows : cols
    const count = R() < 0.6 ? -(1 + I(2)) : 1 + I(2)
    out.push({ op: 'shiftCanvas', sheet: 's', axis, at: I(end), count })
    if (R() < 0.25) out.push({ op: 'setCanvasCells', sheet: 's', cells: { [cell()]: R() < 0.3 ? null : { v: n() } } })
  }
  return out
}

function together(seed: number): string | null {
  const dieces = dice(seed), { R, I } = dieces
  DashSync.many = seed % 3 ? 6 : 1
  const people = Array.from({ length: ACTORS }, (_, i) => new Person(`p${i}`, book())), w = new Lastword(book())
  const mail: Any[][][] = people.map(() => people.map(() => [])), log: Any[][] = people.map(() => [])
  let n = 0, gone = false
  const versions = [copy(people[0].s)]
  const post = (i: number): void => { const o = people[i].mail(); if (!o.length) return; w.hear(o); log[i].push(...o); people.forEach((_, j) => { if (j !== i) mail[j][i].push(o) }) }
  const read = (i: number, all = false): void => {
    for (;;) {
      const from = mail[i].filter((q) => q.length)
      if (!from.length) return
      people[i].hear(from[I(from.length)].shift()!)
      post(i)
      if (!all && R() < 0.5) return
    }
  }
  for (let t = 0; t < STEPS; t++) {
    const i = I(ACTORS), p = people[i], x = R()
    if (x < 0.24) { if (R() < 0.7) p.undo(); else p.store.redo() }
    else if (x < 0.27) { // the dataset: written in, deleted, and that taken back
      if (!p.store.doc.sheets.some((s: Any) => s.id === 't')) continue
      if (R() < 0.6) p.store.commit({ op: 'setCells', sheet: 't', col: R() < 0.5 ? 'k' : 'm', rids: [1 + I(4)], v: [R() < 0.2 ? null : `d${n++}`] })
      else { p.store.commit({ op: 'setSheet', id: 't' }); if (R() < 0.4) { post(i); read(i) } if (R() < 0.85) p.undo() }
    } else if (x < 0.3) { if (p.s) { p.drop(); gone = true; if (R() < 0.4) { post(i); read(i) } if (R() < 0.8) p.undo() } }
    else if (x < 0.34) { // a delete taken back, and then typing where it was
      if (p.s) { const at = I(ROWS); p.shift('row', at, -(1 + I(2))); if (R() < 0.4) read(i); p.undo(); if (p.s) p.type({ [A(at, I(COLS))]: { v: `n${n++}` } }) }
    } else if (x < 0.38) { // closes the file and opens it again
      post(i)
      people[i] = new Person(`p${i}x${n++}`, copy(p.store.doc), copy(p.sync.toJSON()))
    } else if (x < 0.47) { const o = people[(i + 1 + I(ACTORS - 1)) % ACTORS]; p.merge(o); post(i) } // catches up by a snapshot, with mail under way
    else if (x < 0.5 && p.s) { // an older version of the sheet, in its place or after deleting it
      const { lines: _l, ...old } = versions[I(versions.length)]
      if (R() < 0.5) p.drop()
      p.store.commit({ op: 'setSheet', id: 's', sheet: copy(old), at: 0 })
    } else if (p.s) { p.store.commit(step(dieces, p.s, () => `v${n++}`)); if (R() < 0.2) versions.push(copy(p.s)) }
    if (!p.quiet()) return `step ${t}: something was written after the change was told`
    post(i)
    if (R() < 0.55) read(I(ACTORS))
    if (mail.every((m) => m.every((l) => !l.length))) { asked(people); wanted(people) }
    const q = people[I(ACTORS)], bad = mail.every((m) => m.every((l) => !l.length)) ? w.differs(q) : null
    if (bad) return `step ${t}: ${q.sync.actor}: ${bad}`
  }
  for (const _ of [1, 2]) people.forEach((_p, i) => read(i, true))
  asked(people); wanted(people)
  if (gone && !people[0].s) { for (const p of people) if (p.s) return 'some have the sheet and some do not'; return null }
  for (const p of people) { const d = w.differs(p); if (d) return `${p.sync.actor}: ${d}` }
  for (const p of people.slice(1)) if (shown(p) !== shown(people[0])) { const [x, y] = [shown(p), shown(people[0])]; let i = 0; while (x[i] === y[i]) i++; return `copies differ:\n   ${x.slice(Math.max(0, i - 80), i + 120)}\n   ${y.slice(Math.max(0, i - 80), i + 120)}` }
  for (const p of people) { const st = p.sync.toJSON(true).stash?.['s\u001fs'] ?? {}; for (const [k, e] of Object.entries(st) as Any) { if (p.sync.gaps['s\u001fs']?.[k]) continue; const at = k[0] === 'w' || k[0] === 'h' ? k[0] + k.slice(2) : `${k[0]} ${idsOf(k.slice(2))!.join(' ')}`, last = w.m.get(at), is = k[0] === 'w' || k[0] === 'h' ? String(e.v ?? '') : k[0] === 'g' ? Lastword.g(e.v) : Lastword.p(e.v); if (last && last.v !== is) return `${p.sync.actor} keeps ${is} for ${at} of ${e.r} (${p.sync.auth("s\u001fs", k)}), and the last write was ${last.v} of ${last.l},${last.a}` } }
  return null
}

function alone(seed: number): string | null {
  const dieces = dice(seed), { R } = dieces, p = new Person('me', book()), b = new Person('you', book()), start = canon(p.store.doc.sheets)
  DashSync.many = seed % 3 ? 6 : 1
  let n = 0, steps = 0
  const versions = [copy(p.s)]
  const bare = (q: Person): string => canon(q.store.doc.sheets.map(({ lines: _l, ...s }: Any) => s))
  for (let t = 0; t < 12; t++) {
    if (!p.s) { p.undo(); steps--; continue }
    const x = R()
    if (x < 0.15 && steps) { p.undo(); if (R() < 0.6) p.store.redo(); else steps-- }
    else if (x < 0.22) { p.drop(); p.undo() }
    else if (x < 0.3) { // an older version of the sheet, in its place or after deleting it
      const { lines: _l, ...old } = versions[dieces.I(versions.length)]
      if (R() < 0.5) { p.drop(); steps++ }
      p.store.commit({ op: 'setSheet', id: 's', sheet: copy(old), at: 0 }); steps++
    } else { p.store.commit(step(dieces, p.s, () => `v${n++}`)); steps++; versions.push(copy(p.s)) }
    if (!p.quiet()) return `step ${t}: something was written after the change was told`
  }
  const end = bare(p)
  b.hear(p.mail())
  if (bare(b) !== end) return 'a colleague has something else'
  let k = 0
  while (p.store.undo()) { k++; if (!p.quiet()) return 'an undo wrote something after it was told' }
  if (bare(p) !== canon(JSON.parse(start))) return `undoing everything does not give the start:\n   ${bare(p)}\n   ${start}`
  while (k-- > 0) p.store.redo()
  if (bare(p) !== end) return `doing it all again does not give the end:\n   ${bare(p)}\n   ${end}`
  b.hear(p.mail())
  return bare(b) === end ? null : 'a colleague has something else after undo and redo'
}

for (const [name, f, runs] of [[`${SOLO} runs of one person: undo all is the start, redo all the end`, alone, SOLO], [`${RUNS} runs of ${ACTORS} people: every cell says the last thing written to it`, together, RUNS]] as const) {
  console.log(`\n${name}`)
  const bad: string[] = []
  let first = ''
  for (let i = SEED; i < SEED + runs; i++) {
    let r: string | null
    try { r = f(i) } catch (err) { r = String((err as Error).stack).slice(0, 600) }
    if (r) { bad.push(String(i)); first ||= `seed ${i}: ${r}` }
  }
  ok(!bad.length, `${runs - bad.length} of ${runs}`, `${first}\n        seeds ${bad.slice(0, 30).join(' ')}`)
}
DashSync.many = 6

console.log(`\n${failures ? `${failures} of ${checks} FAILED` : `all ${checks} passed`}`)
process.exit(failures ? 1 : 0)
