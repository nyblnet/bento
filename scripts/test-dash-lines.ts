#!/usr/bin/env node
// Three people put rows and columns in and out of one spreadsheet, at once.
//
//   node scripts/test-dash-lines.ts            (RUNS=n SEED=n ACTORS=n STEPS=n)
//
// docs/dash-collab.md §6.9. That the copies AGREE is not enough: copies that agree on a
// wrong place agree too. So every row and column carries a name of its own in its first
// cell, every edit is noted with the names its author saw around it, and at the end each
// value has to stand in the row and the column of those names, and each formula has to
// read the cells its author pointed at. The names are the slow, plain model: nothing here
// asks the engine which line is which.

import { outlineOf } from '../dash/src/outline.ts'
import { registerHooks } from 'node:module'
registerHooks({ load: (u: string, c: unknown, n: (u: string, c: unknown) => unknown) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
const { Store } = await import('../dash/src/store.ts')
const { readState } = await import('../dash/src/sync/origin.ts')
const { renameSheetPatches } = await import('../dash/src/tabs.ts')
const { DashSync, committableList } = await import('../dash/src/sync/crdt.ts')
const { colToLetters, mapRefs, parseRef } = await import('../dash/src/a1.ts')
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

const RUNS = Number(process.env.RUNS ?? 200), SEED = Number(process.env.SEED ?? 1), ACTORS = Number(process.env.ACTORS ?? 3), STEPS = Number(process.env.STEPS ?? 40)
let checks = 0, failures = 0
const ok = (cond: boolean, msg: string): void => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok   ' : 'FAIL '} ${msg}`) }
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x))

const ROWS = 12, COLS = 6
const A = (r: number, c: number): string => `${colToLetters(c)}${r + 1}`
const book = (): Any => {
  const cells: Any = {}
  for (let r = 1; r < ROWS; r++) cells[A(r, 0)] = { v: `r${r}` }
  for (let c = 1; c < COLS; c++) cells[A(0, c)] = { v: `c${c}` }
  for (let r = 2; r < ROWS; r += 3) cells[A(r, 2)] = { v: `file${r}` }
  cells[A(4, 4)] = { f: `=SUM(${A(2, 1)}:${A(6, 1)})` }
  cells[A(5, 4)] = { f: `=${A(3, 2)}` }
  return {
    format: 'bento/dash', version: 1, docId: 'd', title: 't', names: { box: { ref: `S!$B$3:$D$8` } }, modified: '2026-01-01T00:00:00Z',
    sheets: [
      { id: 's', name: 'S', kind: 'canvas', cells, rows: { 4: 40 }, cols: { C: 120 }, merges: [{ r0: 7, c0: 1, r1: 8, c1: 2 }], validations: [{ ref: 'C3:C9', rule: { kind: 'number', min: 0 } }], frozen: { rows: 1, cols: 1 }, rowOutline: { levels: [[3, 6, 1]] } },
      { id: 'o', name: 'Other', kind: 'canvas', cells: { A1: { f: `=S!${A(3, 2)}` }, A2: { f: `=SUM(S!${A(2, 1)}:${A(9, 3)})` } } },
    ],
  }
}

/** Who has lines back in which something was written that they have not got asks for that, and who has it gives it (session.ts `want`). */
function wanted(ps: Any[]): void { for (const p of ps) for (const q of ps) if (q !== p && p.sync.wants.length) { p.sync.receive(p.store.doc, copy(q.sync.give(copy(p.sync.wants)))); p.out.push(...copy(p.sync.returned(p.store.doc))) } }
/** One person: a store and an engine, joined as the session joins them. */
class Person {
  store: Any; sync: Any; out: Any[] = []
  constructor(name: string, doc: Any, state?: Any) { this.sync = state ? DashSync.fromJSON(name, state) : new DashSync(name); this.sync.adopt(doc); this.store = new Store(doc); this.join() }
  join(): void {
    const { store, sync } = this
    store.beforePatch((list: Any[]) => { const l = committableList(store.doc, list); if (l.length) this.out.push(...copy(sync.local(store.doc, l))); return l }, { undo: true })
    store.afterPatch(() => { this.out.push(...copy(sync.untie(store.doc))); sync.settle(store.doc) })
    store.lineKeeper = { mark: () => sync.lineMark(), now: (p: Any[], m: unknown) => sync.remap(store.doc, p, m) }
  }
  hear(ops: Any[]): void { this.sync.apply(this.store.doc, copy(ops)) }
  get s(): Any { return this.store.doc.sheets.find((s: Any) => s.id === 's') }
  rowName(r: number): string { return String(this.s.cells[A(r, 0)]?.v ?? '') }
  colName(c: number): string { return String(this.s.cells[A(0, c)]?.v ?? '') }
  used(): { rows: number; cols: number } {
    let rows = 1, cols = 1
    for (const k of Object.keys(this.s.cells)) { const p = parseRef(k)!; rows = Math.max(rows, p.row + 1); cols = Math.max(cols, p.col + 1) }
    return { rows, cols }
  }
}

interface Said { v: string; row: string; col: string; by: number }
interface Pointed { mark: string; on: 's' | 'o'; one?: [string, string]; rows?: { in: string[]; out: string[] } }

function run(seed0: number): string | null {
  let seed = seed0 * 7919 + 13
  const R = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const I = (n: number): number => Math.floor(R() * n), pick = <T,>(a: T[]): T => a[I(a.length)]
  DashSync.many = seed0 % 3 ? 6 : 1 // one by one, and all at once
  const file = copy(book())
  const people = Array.from({ length: ACTORS }, (_, i) => new Person(`p${i}`, copy(file)))
  /** what each has not heard yet, per sender: one sender's edits arrive in order */
  const mail: Any[][][] = people.map(() => people.map(() => []))
  const said: Said[] = [], pointed: Pointed[] = []
  /** row name → what was said of its being hidden; null: taken back, or a group's edit */
  const hid = new Map<string, boolean | null>()
  const gone = new Set<string>(), wrote = new Map<string, number>()
  let n = 0, whole = false
  const post = (i: number): void => { const ops = people[i].out.splice(0); for (const o of ops) if (!log[i].some((x) => x.a === o.a && x.s === o.s)) log[i].push(o); if (ops.length) people.forEach((_, j) => { if (j !== i) mail[j][i].push(ops) }) }
  const read = (i: number, all = false): void => {
    for (;;) {
      const from = mail[i].map((q, j) => [q, j] as const).filter(([q]) => q.length)
      if (!from.length) return
      people[i].hear(pick(from)[0].shift()!)
      post(i)
      if (!all && R() < 0.5) return
    }
  }
  const names = (p: Person, axis: 'row' | 'col', at: number, k: number): void => { for (let i = at; i < at + k; i++) gone.add(axis === 'row' ? p.rowName(i) : p.colName(i)) }
  for (let step = 0; step < STEPS; step++) {
    const i = I(ACTORS), p = people[i]
    if (!p.s) { read(i, true); if (!p.s) continue } // it has heard that the sheet is deleted, and not yet that it is back
    const { rows, cols } = p.used(), what = R(), s = p.s
    if (what < 0.32) { // type
      const r = 1 + I(rows - 1), c = 1 + I(cols - 1), v = `v${n++}`
      if (!p.rowName(r) || !p.colName(c)) continue
      p.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { [A(r, c)]: { ...(s.cells[A(r, c)] ?? {}), f: undefined, v } } })
      said.push({ v, row: p.rowName(r), col: p.colName(c), by: i })
      const k = `${p.rowName(r)} ${p.colName(c)}`
      wrote.set(k, (wrote.get(k) ?? 0) + 1)
    } else if (what < 0.5) { // a formula, here or on the other sheet, that says who it is
      const on = R() < 0.3 ? 'o' : 's', q = on === 'o' || R() < 0.2 ? `${s.name}!` : '', mark = `f${n++}`
      const at = on === 'o' ? A(2 + n, 0) : A(1 + I(rows - 1), 1 + I(cols - 1))
      const one = R() < 0.5, r = 1 + I(rows - 1), c = 1 + I(cols - 1), r2 = Math.min(rows - 1, r + I(4))
      if (!p.rowName(r) || !p.rowName(r2) || !p.colName(c)) continue
      if (on === 's') { const q2 = parseRef(at)!; if (!p.rowName(q2.row) || !p.colName(q2.col)) continue; const k = `${p.rowName(q2.row)} ${p.colName(q2.col)}`; wrote.set(k, (wrote.get(k) ?? 0) + 1) }
      const ref = one ? A(r, c) : `${A(r, c)}:${A(r2, c)}`
      p.store.commit({ op: 'setCanvasCells', sheet: on, cells: { [at]: { f: `=SUM(${q}${ref})&"${mark}"` } } })
      const all = Array.from({ length: rows - 1 }, (_, x) => x + 1).filter((x) => p.rowName(x))
      pointed.push({ mark, on, ...(one ? { one: [p.rowName(r), p.colName(c)] } : { rows: { in: all.filter((x) => x >= r && x <= r2).map((x) => p.rowName(x)), out: all.filter((x) => x < r || x > r2).map((x) => p.rowName(x)) } }) })
    } else if (what < 0.64) { // insert, with its name, in one step
      const axis = R() < 0.65 ? 'row' : 'col' as const, k = 1 + I(3), at = 1 + I((axis === 'row' ? rows : cols))
      const label = (x: number): string => (axis === 'row' ? A(at + x, 0) : A(0, at + x))
      p.store.commit([{ op: 'shiftCanvas', sheet: 's', axis, at, count: k }, { op: 'setCanvasCells', sheet: 's', cells: Object.fromEntries(Array.from({ length: k }, (_, x) => [label(x), { v: `${axis[0]}n${n++}` }])) }])
    } else if (what < 0.74) { // delete
      const axis = R() < 0.65 ? 'row' : 'col' as const, end = axis === 'row' ? rows : cols
      if (end < 5) continue
      const at = 1 + I(end - 2), k = Math.min(1 + I(3), end - at)
      if (Array.from({ length: k }, (_, x) => (axis === 'row' ? p.rowName(at + x) : p.colName(at + x))).some((x) => !x)) continue // not told its name yet
      names(p, axis, at, k)
      p.store.commit({ op: 'shiftCanvas', sheet: 's', axis, at, count: -k })
    } else if (what < 0.82) { // undo or redo: what it takes away is not looked for
      const before = new Set([...Array(rows).keys()].map((r) => p.rowName(r)).concat([...Array(cols).keys()].map((c) => p.colName(c))))
      const hidWas = canon(outlineOf(s, 'rows').hidden)
      const vals = new Set(Object.values(s.cells).map((c: Any) => c.v ?? c.f))
      if (R() < 0.7) p.store.undo(); else p.store.redo()
      if (!p.s) p.store.undo() // (deleted again)
      if (!p.s) continue
      if (canon(outlineOf(p.s, 'rows').hidden) !== hidWas) for (const k of hid.keys()) hid.set(k, null)
      const u = p.used(), now = new Set([...Array(u.rows).keys()].map((r) => p.rowName(r)).concat([...Array(u.cols).keys()].map((c) => p.colName(c))))
      for (const x of before) if (x && !now.has(x)) gone.add(x)
      const after = new Set(Object.values(p.s.cells).map((c: Any) => c.v ?? c.f))
      for (const v of vals) if (!after.has(v)) { gone.add(String(v)); const m = /f\d+/.exec(String(v)); if (m) gone.add(m[0]) }
      // a write brought back over somebody's: either may be there
      for (const v of after) if (!vals.has(v)) { const w = said.find((x) => x.v === v); if (w) wrote.set(`${w.row} ${w.col}`, 9) }
    } else if (what < 0.85) { // hide or show, now and then as a group, which writes the whole field
      const r = 1 + I(rows - 1), to = Math.min(rows - 1, r + I(3)), at = Array.from({ length: to - r + 1 }, (_, x) => r + x)
      if (at.some((x) => !p.rowName(x))) continue
      const on = R() < 0.6
      if (R() < 0.12) {
        p.store.commit({ op: 'setSheetProps', sheet: 's', props: { rowOutline: { levels: [[r, to, 1]], hidden: [[r, to]], collapsed: [to + 1] } } })
        whole = true
      } else {
        const seen = outlineOf(s, 'rows').hidden, is = (x: number): boolean => seen.some(([a, b]) => x >= a && x <= b)
        p.store.commit({ op: 'hideLines', sheet: 's', axis: 'row', [on ? 'hide' : 'show']: [[r, to]] })
        for (const x of at) { const k = p.rowName(x); hid.set(k, (!hid.has(k) || hid.get(k) === on) && (is(x) !== on || hid.has(k) || on) ? on : null) }
        if (R() < 0.2) p.store.commit({ op: 'hideLines', sheet: 's', axis: 'col', hide: [[1 + I(cols - 1), cols]] })
      }
    } else if (what < 0.88) { // merge, validation, freeze and a size: fields and their addresses
      const r = 1 + I(rows - 2), c = 1 + I(cols - 1)
      p.store.commit(pick([
        { op: 'setCanvasSizes', sheet: 's', rows: { [r + 1]: 30 + I(50) } },
        { op: 'setSheetProps', sheet: 's', props: { merges: [{ r0: r, c0: c, r1: r + 1, c1: c + 1 }] } },
        { op: 'setSheetProps', sheet: 's', props: { validations: [{ ref: `${A(r, c)}:${A(r + 2, c)}`, rule: { kind: 'number', min: 1 } }] } },
        { op: 'setDocProps', props: { names: { ...p.store.doc.names, box: { ref: `${s.name}!${A(r, c)}:${A(r + 1, c)}` } } } },
      ] as Any[]))
    } else if (what < 0.888) { // the sheet gets another name, and what names it with it
      p.store.commit(renameSheetPatches(p.store.doc, s, `Part_${n++}`))
    } else if (what < 0.895) { // it is deleted; its author hears of what others did meanwhile, and takes that back
      p.store.commit({ op: 'setSheet', id: 's' })
      post(i)
      read(i)
      p.store.undo()
      if (!p.s) return 'a deleted sheet did not come back'
    } else if (what < 0.91) { // leaves, and opens the file again under another name
      const doc = copy(p.store.doc), state = copy(p.sync.toJSON())
      post(i)
      const q = new Person(`p${i}x${n++}`, doc, state)
      people[i] = q
    } else if (what < 0.92 && step > 5) { // comes back with the file from the start: takes a snapshot, then late mail
      post(i)
      if (mail.some((m) => m[i].length)) { /* its own edits are on their way: they are not lost */ }
      const from = pick(people.filter((_, j) => j !== i)), q = new Person(`p${i}y${n++}`, copy(file))
      q.sync.mergeSnapshot(q.store.doc, copy(from.store.doc), copy(from.sync.toJSON()))
      people[i] = q
      // what the snapshot had not heard of either is sent again, as `need` does
      mail[i] = people.map((_, j) => log[j].filter((o) => o.s > (q.sync.vv[o.a] ?? 0)).map((o) => [o]))
    }
    post(i)
    if (step % 23 === seed0 % 23) { // somebody was away, and catches up by a snapshot; what is under way arrives after that
      const [x, y] = [(seed0 + step) % ACTORS, (seed0 + step + 1 + (seed0 >> 3) % (ACTORS - 1)) % ACTORS], from = people[y]
      people[x].sync.mergeSnapshot(people[x].store.doc, copy(from.store.doc), copy(from.sync.toJSON()))
      post(x)
    }
    if (R() < 0.6) read(I(ACTORS))
  }
  people.forEach((_, i) => read(i, true))
  people.forEach((_, i) => read(i, true))
  wanted(people)
  const show = (p: Person): string => canon({ sheets: p.store.doc.sheets, names: p.store.doc.names })
  const apart = (a: string, b: string): string => { let i = 0; while (a[i] === b[i]) i++; return `\n   …${a.slice(Math.max(0, i - 150), i + 150)}\n   …${b.slice(Math.max(0, i - 150), i + 150)}` }
  for (const p of people.slice(1)) if (show(p) !== show(people[0])) return `copies differ:${apart(show(people[0]), show(p))}`
  // (what was in a deleted line is here, or that something was)
  const known = (j: Any): Any => { const r = copy(j.regs); for (const [n, m] of Object.entries(j.gaps ?? {}) as Any) for (const [k, g] of Object.entries(m) as Any) { const h = r[n]?.[k]; if (g[0] > 0 && (!h || g[0] > h[0] || (g[0] === h[0] && g[1] > h[1]))) (r[n] ??= {})[k] = g } return r }
  const st = (p: Person): string => { const j = p.sync.toJSON(true); return canon({ l: p.s.lines, lost: Object.fromEntries(Object.entries(j.lost ?? {}).map(([n, l]: Any) => [n, l.map((x: Any) => canon(x)).sort()])), r: known(j) }) }
  for (const p of people.slice(1)) if (st(p) !== st(people[0])) return `states differ:${apart(st(people[0]), st(p))}`
  // Every row and column of the file that is there has its name, and what the file had in it, unless
  // somebody wrote there. (Copies that lost the same text agree with each other.)
  {
    const p = people[0], L = p.sync.lines, regs = p.sync.toJSON().regs?.['s\u001fs'] ?? {}
    for (const [k, c] of Object.entries(file.sheets[0].cells) as Any) {
      const q = parseRef(k)!, r = L.of('s', 'row').pos(q.row), col = L.of('s', 'col').pos(q.col)
      if (r < 0 || col < 0 || regs[`g\u001f${k}`]) continue
      const now = p.s.cells[A(r, col)]
      if (c.f ? !now?.f : now?.v !== c.v) return `${k} of the file, ${c.v ?? c.f}, is ${JSON.stringify(now ?? null)} at ${A(r, col)}`
    }
  }
  // …and everything stands where its author put it
  const p = people[0], cells = p.s.cells, { rows, cols } = p.used()
  const rowAt = new Map<string, number>(), colAt = new Map<string, number>()
  for (let r = 1; r < rows; r++) if (p.rowName(r)) rowAt.set(p.rowName(r), r)
  for (let c = 1; c < cols; c++) if (p.colName(c)) colAt.set(p.colName(c), c)
  // (a row that everybody who said something about hid is hidden, and the other way about)
  if (!whole) for (const [k, on] of hid) {
    const r = rowAt.get(k)
    if (r !== undefined && on !== null && outlineOf(p.s, 'rows').hidden.some(([a, b]) => r >= a && r <= b) !== on) return `${k} should be ${on ? 'hidden' : 'shown'}`
  }
  const at = new Map<string, string>()
  for (const [k, c] of Object.entries(cells) as Any) if (c.v !== undefined) at.set(String(c.v), k)
  // (undoing an insert that somebody else has filled takes back the name, not the row)
  const is = (name: string, was: string): boolean => name === was || (!name && gone.has(was))
  for (const w of said) {
    const k = at.get(w.v)
    if (k) {
      const q = parseRef(k)!
      if (!is(p.rowName(q.row), w.row) || !is(p.colName(q.col), w.col)) return `${w.v} was typed in ${w.row}/${w.col} and stands in ${p.rowName(q.row)}/${p.colName(q.col)}`
    } else if (!gone.has(w.row) && !gone.has(w.col) && !gone.has(w.v) && wrote.get(`${w.row} ${w.col}`) === 1) return `${w.v}, typed in ${w.row}/${w.col}, is lost`
  }
  for (const f of pointed) {
    const cell = Object.values(p.store.doc.sheets.find((s: Any) => s.id === f.on).cells).find((c: Any) => typeof c.f === 'string' && c.f.includes(`"${f.mark}"`)) as Any
    if (!cell) continue
    let unit: Any = null
    mapRefs(cell.f, (u: Any) => { unit = u; return u.text })
    if (f.one) {
      const [r, c] = [rowAt.get(f.one[0]), colAt.get(f.one[1])]
      if (!unit) { if (r !== undefined && c !== undefined) return `${cell.f} lost ${f.one.join('/')}, which is there` } else if (!is(p.rowName(unit.from.row), f.one[0]) || !is(p.colName(unit.from.col), f.one[1])) return `${cell.f} should read ${f.one.join('/')} and reads ${p.rowName(unit.from.row)}/${p.colName(unit.from.col)}`
    } else if (f.rows && unit) {
      const inside = (x: string): boolean => { const r = rowAt.get(x)!; return r >= unit.from.row && r <= (unit.to ?? unit.from).row }
      const missed = f.rows.in.filter((x) => rowAt.has(x) && !inside(x)), extra = f.rows.out.filter((x) => rowAt.has(x) && inside(x))
      if (missed.length || extra.length) return `${cell.f}: ${missed.length ? `misses ${missed}` : `takes in ${extra}`}`
    }
  }
  return null
}
let log: Any[][] = []

const pairOf = (sheets?: Any[]): [Person, Person] => { const f = copy(book()); if (sheets) f.sheets = sheets; return [new Person('ann', copy(f)), new Person('bob', copy(f))] }
const swap = (a: Person, b: Person): void => { const x = a.out.splice(0), y = b.out.splice(0); b.hear(x); a.hear(y) }
const f = (p: Person, k: string, id = 's'): Any => { const c = p.store.doc.sheets.find((s: Any) => s.id === id)?.cells[k]; return c?.f ?? c?.v ?? null }
const put = (p: Person, cells: Any, id = 's'): void => p.store.commit({ op: 'setCanvasCells', sheet: id, cells })
const lines = (p: Person, axis: string, at: number, count: number): void => p.store.commit({ op: 'shiftCanvas', sheet: 's', axis, at, count })
const rename = (p: Person, id: string, n: string): void => p.store.commit(renameSheetPatches(p.store.doc, p.store.doc.sheets.find((x: Any) => x.id === id), n))
const same2 = (a: Person, b: Person): boolean => canon(a.store.doc.sheets) === canon(b.store.doc.sheets) && canon(a.store.doc.names) === canon(b.store.doc.names)

console.log('\ntwo at once')
{
  const [a, b] = pairOf()
  lines(a, 'row', 4, 2); put(a, { A5: { v: 'ann1' }, A6: { v: 'ann2' } })
  lines(b, 'row', 4, 2); put(b, { A5: { v: 'bob1' }, A6: { v: 'bob2' } })
  swap(a, b)
  const got = [5, 6, 7, 8].map((r) => f(a, `A${r}`)).join()
  ok(same2(a, b) && (got === 'ann1,ann2,bob1,bob2' || got === 'bob1,bob2,ann1,ann2'), `two inserts at one place: both blocks whole, in one order (${got})`)
  const [c, d] = pairOf()
  lines(c, 'row', 4, -1); lines(d, 'row', 4, -1); swap(c, d)
  ok(same2(c, d) && f(c, 'A5') === 'r5' && f(c, 'A4') === 'r3', 'two deletes of one row take one row')
  const [e, g] = pairOf()
  lines(e, 'row', 3, -4); lines(g, 'row', 5, 1); put(g, { B6: { v: 'new' } }); swap(e, g)
  ok(same2(e, g) && f(e, 'B4') === 'new', 'a row put into a block that somebody deletes stays')
}
console.log('\na range, and the row beside its end')
{
  const [a, b] = pairOf()
  put(a, { E12: { f: '=SUM(B3:B5)' } }); swap(a, b)
  lines(a, 'row', 4, -1) // its last row goes
  lines(b, 'row', 4, 1) // while somebody puts one in before it
  swap(a, b)
  ok(same2(a, b) && f(a, 'E12') === '=SUM(B3:B5)', `deleted at the end while another inserts inside: both have the new row in it (${f(a, 'E12')}, ${f(b, 'E12')})`)
  const [c, d] = pairOf()
  put(c, { E12: { f: '=SUM(B3:B5)' } }); swap(c, d)
  lines(c, 'row', 4, -1); lines(c, 'row', 4, 1); swap(c, d)
  ok(same2(c, d) && f(c, 'E12') === '=SUM(B3:B4)', `one after the other, by one person: the new row is after the range, as in Excel (${f(c, 'E12')})`)
  c.store.undo(); c.store.undo(); swap(c, d)
  ok(same2(c, d) && f(d, 'E12') === '=SUM(B3:B5)', `and undo gives the range back to both (${f(d, 'E12')})`)
}
console.log('\na formula on another sheet, typed while somebody inserts on this one')
{
  const [a, b] = pairOf()
  put(b, { C1: { f: '=S!B7+SUM(S!B3:B7)' } }, 'o')
  lines(a, 'row', 5, 2); lines(a, 'col', 1, 1)
  swap(a, b)
  ok(same2(a, b) && f(a, 'C1', 'o') === '=S!C9+SUM(S!C3:C9)', `it reads the cells its author saw (${f(a, 'C1', 'o')})`)
}
console.log('\nmessages late, twice and out of order')
{
  const [a, b] = pairOf(), c = new Person('cat', copy(book()))
  lines(a, 'row', 3, 1)
  const one = a.out.splice(0)
  b.hear(one)
  put(b, { B4: { v: 'on the new row' } }); lines(b, 'row', 4, 1); put(b, { B5: { f: '=B4' } })
  const two = b.out.splice(0)
  c.hear(two) // cat hears of an edit made in a row that has not arrived
  ok(f(c, 'B4') === null && f(c, 'A4') === 'r3', 'an edit in a row that has not arrived waits')
  const kept = new Person('dan', copy(c.store.doc), copy(c.sync.toJSON())) // …also through a save
  for (const p of [c, kept]) { p.hear(one); p.hear(two); p.hear(one) }
  a.hear(two)
  ok([b, c, kept].every((p) => same2(a, p)) && f(c, 'B4') === 'on the new row' && f(c, 'B5') === '=B4', 'when the row comes, the edit is in it, once')
  const late = new Person('eve', copy(book()))
  late.sync.mergeSnapshot(late.store.doc, copy(b.store.doc), copy(b.sync.toJSON()))
  late.hear(one); late.hear(two)
  ok(same2(a, late), 'a newcomer who takes the room’s snapshot and then hears older messages has the same')
}
console.log('\na deleted row that somebody typed in')
{
  const [a, b] = pairOf()
  const told: Any[] = []
  b.sync.onTaken = (x: Any) => told.push(x)
  put(b, { B4: { v: 'typed' } }); lines(a, 'row', 3, -1); swap(a, b)
  ok(same2(a, b) && !JSON.stringify(a.s.cells).includes('typed') && told[0]?.said[0] === 'typed', 'the row goes, and its author is told')
  a.store.undo(); swap(a, b)
  ok(same2(a, b) && f(a, 'B4') === 'typed' && f(a, 'A4') === 'r3', 'the undo brings back the row with what was typed')
}
console.log('\nfiles')
{
  const a = new Person('ann', copy(book()))
  lines(a, 'row', 2, 1); put(a, { A3: { v: 'mine' } }); lines(a, 'row', 6, -1)
  const file = copy(a.store.doc)
  ok(file.sheets[0].lines && JSON.stringify(file.sheets[0].lines).length < 90, `an unshared file says which rows came and went (${JSON.stringify(file.sheets[0].lines)})`)
  const { parseDoc } = await import('../dash/src/model.ts')
  const through = parseDoc(JSON.stringify(file)) as Any // what any dash does with a sheet's field it does not know
  ok(through.ok && canon(through.doc.sheets[0].lines) === canon(file.sheets[0].lines), 'opening and saving it keeps that')
  // no sync state at all: a file nobody shared, or one that an earlier build saved
  const now = new Person('now', copy(through.doc)), old = new Person('old', copy(book()))
  put(old, { B8: { v: 'beside r7' } }); put(now, { B3: { v: 'beside mine' } }); lines(old, 'row', 9, 1)
  now.hear(old.out.splice(0))
  ok(f(now, 'B8') === 'beside r7' && f(now, 'A8') === 'r7' && f(now, 'A10') === null && f(now, 'A9') === 'r8', 'an edit from a copy made before the rows moved lands beside the same row')
  const snap = new Person('snap', copy(book()))
  snap.sync.mergeSnapshot(snap.store.doc, copy(now.store.doc), copy(now.sync.toJSON()))
  ok(f(snap, 'A3') === 'mine' && f(snap, 'A8') === 'r7' && f(snap, 'B8') === 'beside r7', 'and a merge by state puts the rows in, with what is in them')
  // a script wrote the file and left the record out
  const bare = copy(file); delete bare.sheets[0].lines
  const lost = new Person('lost', bare)
  ok(lost.sync.unrelated(lost.store.doc, copy(now.store.doc), copy(now.sync.toJSON())).join() === 's', 'a copy whose rows moved and that has no record of it is noticed: not merged by place')
  ok(snap.sync.unrelated(old.store.doc, copy(now.store.doc), copy(now.sync.toJSON())).length === 0, 'CONTROL: an older copy, whose rows did not move, is merged')
  const plain = new Person('p1', copy(book())), other = new Person('p2', copy(book()))
  put(other, { A5: { v: 'x' }, A6: { v: 'y' } })
  ok(plain.sync.unrelated(plain.store.doc, copy(other.store.doc), copy(other.sync.toJSON())).length === 0 && other.store.doc.sheets[0].lines === undefined, 'and where nobody moved a row nothing is asked, and nothing is in the file')
}
console.log('\nhidden rows, each by itself')
{
  const [a, b] = pairOf(), hide = (p: Person, x: number, y = x): void => p.store.commit({ op: 'hideLines', sheet: 's', axis: 'row', hide: [[x, y]] })
  const hidden = (p: Person): string => JSON.stringify(outlineOf(p.s, 'rows').hidden.map(([x, y]) => [x, y]))
  hide(a, 3); hide(b, 6); swap(a, b)
  ok(same2(a, b) && hidden(a) === '[[3,3],[6,6]]', `two people hide different rows at once: both are hidden (${hidden(a)})`)
  a.store.undo(); swap(a, b)
  ok(same2(a, b) && hidden(b) === '[[6,6]]', `an undo shows again what its author hid, and no other row (${hidden(b)})`)
  hide(a, 2, 8); lines(b, 'row', 5, 1); put(b, { A6: { v: 'new' } }); swap(a, b)
  ok(same2(a, b) && f(a, 'A6') === 'new' && !outlineOf(a.s, 'rows').hidden.some(([x, y]) => x <= 5 && y >= 5), `a row put in among rows that somebody else hides is seen (${hidden(a)})`)
  lines(a, 'row', 4, -1); swap(a, b); a.store.undo(); swap(a, b)
  ok(same2(a, b) && outlineOf(b.s, 'rows').hidden.some(([x, y]) => x <= 4 && y >= 4), 'a hidden row that is deleted and brought back is hidden')
  ok('hidden' in a.s.rowOutline && a.s.rowOutline.hidden.every((r: Any) => r.length === 2 && r.every(Number.isInteger)), `and the file says it in the field that earlier builds read (${JSON.stringify(a.s.rowOutline)})`)
  const c = new Person('cat', copy(book())), j = copy(a.sync.toJSON())
  c.sync.mergeSnapshot(c.store.doc, copy(a.store.doc), j)
  hide(c, 0); swap(c, a)
  ok(hidden(c) === hidden(a) && !!readState(j) && readState({ ...j, hid: { s: { r: { del: [['x', 1, 1, 'a']] } } } }) === null, 'a newcomer has the same rows hidden; a state that is not one is refused')
  // a hidden row deleted, a group made, and both undone
  const d = new Person('dan', copy(book())), group = (p: Person, x: number, y: number): void => p.store.commit({ op: 'setSheetProps', sheet: 's', props: { rowOutline: { ...p.s.rowOutline, levels: [[x, y, 1]] } } })
  hide(d, 4, 6); lines(d, 'row', 5, -1); group(d, 8, 9); const e = new Person('eve', copy(book())); swap(d, e); d.store.undo(); d.store.undo(); swap(d, e)
  ok(same2(d, e) && hidden(d) === '[[4,6]]', `a hidden row that was deleted comes back hidden, also when somebody made a group in between (${hidden(d)}, ${hidden(e)})`)
  { // hidden rows that are gone, and a group's undo that says nothing of them
    const p = new Person('pat', copy(book())), h = (): string => canon(p.s.rowOutline ?? null)
    delete p.store.doc.sheets[0].rowOutline
    const all = (levels: Any, hidden?: Any): void => p.store.commit({ op: 'setSheetProps', sheet: 's', props: { rowOutline: { levels, ...(hidden ? { hidden } : {}) } } })
    all([[0, 2, 1]]); lines(p, 'row', 1, 2); all([[0, 4, 1]], [[0, 4]]); lines(p, 'row', 2, -2)
    for (let i = 0; i < 4; i++) p.store.undo()
    p.store.redo(); p.store.redo()
    ok(h() === '{"levels":[[0,4,1]]}', `everything undone and two steps done again: only what they did (${h()})`)
  }
  const many = copy(book()); many.sheets[0].rowOutline = { hidden: Array.from({ length: 10_000 }, (_, i) => [i * 3 + 20, i * 3 + 20]) }
  const g = new Person('gus', copy(many)), h = new Person('hal', copy(many)), t = performance.now()
  lines(g, 'row', 15, -1); swap(g, h); lines(g, 'row', 15, -20_000); swap(g, h); g.store.undo(); swap(g, h)
  ok(same2(g, h) && outlineOf(g.s, 'rows').hidden.length === 10_000 && performance.now() - t < 4000, `10,000 single hidden rows, deleted and brought back: ${(performance.now() - t).toFixed(0)} ms (one delete was 5 s)`)
  const j1 = new Person('jo', copy(many)), j2 = new Person('kim', copy(many))
  j1.store.commit({ op: 'hideLines', sheet: 's', axis: 'row', show: Array.from({ length: 10_000 }, (_, i) => [i * 3 + 20, i * 3 + 20]) })
  const t3 = performance.now()
  for (let k = 0; k < 2; k++) j2.sync.mergeSnapshot(j2.store.doc, copy(j1.store.doc), copy(j1.sync.toJSON()))
  ok(!outlineOf(j2.s, 'rows').hidden.length && performance.now() - t3 < 3000, `10,000 rows shown one by one, heard of by a snapshot, twice: ${(performance.now() - t3).toFixed(0)} ms (was 13 s)`)
  const i = new Person('ivy', copy(book())), t2 = performance.now()
  i.hear([{ op: 'hid', a: 'e', s: 1, l: 9, sh: 's', ax: 'row', hide: Array.from({ length: 50_000 }, (_, k) => [k * 2, 1]) }, ...Array.from({ length: 3000 }, (_, k) => ({ op: 'hid', a: 'e', s: k + 2, l: 10 + k, sh: 's', ax: 'row', hide: [[k * 2, 1]] }))])
  ok(outlineOf(i.s, 'rows').hidden.length === 3000 && performance.now() - t2 < 4000, `more rows in one message than dash ever sends are not taken, and 3,000 messages are done at once: ${(performance.now() - t2).toFixed(0)} ms`)
}
console.log('\na crash backup with new rows in it')
{
  const { mintDiff } = await import('../dash/src/sync/restore.ts')
  const base = copy(book()), w = new Person('was', copy(base))
  lines(w, 'row', 3, 2); put(w, { A4: { v: 'n1' }, B5: { f: '=B6' } }); lines(w, 'row', 8, -1)
  const ops = mintDiff(copy(base), null, 1, copy(w.store.doc)) as Any[]
  const x = new Person('x', copy(base)), y = new Person('y', copy(base))
  put(y, { B9: { v: 'meanwhile' } })
  x.hear(ops); y.hear(ops); x.hear(y.out.splice(0))
  ok(!!ops && same2(x, y) && f(x, 'A4') === 'n1' && f(x, 'B5') === '=B6' && Object.entries(x.s.cells).some(([k, c]: Any) => c.v === 'meanwhile' && x.rowName(parseRef(k)!.row) === 'r8'), 'is put back as inserts, and somebody’s edit since stays beside its row')
  const twice = new Person('z', copy(base))
  twice.hear(w.out.splice(0)); twice.hear(ops)
  ok(f(twice, 'A4') === 'n1' && f(twice, 'A6') === 'r3' && f(twice, 'A7') === 'r4', 'rows that had been delivered before the crash are not put in twice')
}
console.log('\na file that nobody shares, saved and opened again')
{
  const again = (p: Person, name: string): Person => new Person(name, copy(p.store.doc))
  let p = new Person('ann', copy(book()))
  put(p, { G1: { f: '=SUM(A2:A4)' } })
  lines(p, 'row', 3, -1); p.store.undo()
  p = again(p, 'ben')
  lines(p, 'row', 3, -1)
  ok(f(p, 'G1') === '=SUM(A2:A3)' && f(p, 'A4') === 'r4', `a row deleted, brought back, and after opening again deleted: the sum ends before it (${f(p, 'G1')})`)
  p = again(p, 'cat')
  ok(f(p, 'G1') === '=SUM(A2:A3)' && p.sync.lines.of('s', 'row').pos(3) === -1, 'and it does the next time too')
  p = new Person('ann', copy(book()))
  lines(p, 'row', 3, 1); p = again(p, 'ben'); lines(p, 'row', 4, 1); p = again(p, 'cat')
  ok(p.s.lines?.r?.ins?.length === 2, 'a row put in under one from an earlier time: the file keeps its record of both')
}
console.log('\na sheet gets another name')
{
  const [a, b] = pairOf()
  lines(a, 'row', 5, 2); swap(a, b)
  put(b, { B9: { f: '=S!A3' } }) // by somebody who has not heard of it
  a.store.commit(renameSheetPatches(a.store.doc, a.s, 'Data')); swap(a, b)
  ok(same2(a, b) && f(b, 'A2', 'o') === '=SUM(Data!B3:D12)' && b.store.doc.names.box.ref === 'Data!$B$3:$D$10' && f(a, 'B9') === '=Data!A3', `the others’ formulas read the same cells (${f(b, 'A2', 'o')}, ${b.store.doc.names.box.ref}, ${f(a, 'B9')})`)
  a.store.undo(); swap(a, b)
  ok(same2(a, b) && f(b, 'A2', 'o') === '=SUM(S!B3:D12)', 'and after an undo')
  const [c, d] = pairOf()
  rename(c, 's', 'Old'); rename(c, 'o', 'S') // the name goes to another sheet
  put(d, { G1: { f: '=S!A3' } }); swap(c, d) // by somebody who means the one that had it
  ok(same2(c, d) && f(c, 'G1') === '=Old!A3' && f(d, 'G1') === '=Old!A3', `a formula typed while its sheet’s name goes to another one still reads its own (${f(c, 'G1')})`)
  const [g, h] = pairOf()
  put(g, { H1: { f: '=SUM(S!A3:A4)' } }, 'o'); put(g, { H1: { v: 1 } }, 'o'); swap(g, h)
  rename(h, 's', 'Mar'); rename(h, 'o', 'S'); swap(g, h)
  g.store.undo(); swap(g, h)
  ok(same2(g, h) && f(h, 'H1', 'o') === '=SUM(Mar!A3:A4)', `so does one that an undo brings back (${f(h, 'H1', 'o')})`)
  const [i, j] = pairOf()
  rename(i, 's', 'Plan')
  j.store.commit({ op: 'setDocProps', props: { names: { ...j.store.doc.names, z: { ref: 'S!A5' } } } })
  i.sync.mergeSnapshot(i.store.doc, copy(j.store.doc), copy(j.sync.toJSON())); swap(i, j)
  ok(same2(i, j) && i.store.doc.names.z.ref === 'Plan!A5', `and a name that comes with a snapshot (${i.store.doc.names.z.ref})`)
}
console.log('\nnew rows arrive before a delete that their author knew of')
{
  const [a, b, c] = ['ann', 'bob', 'cat'].map((n) => new Person(n, copy(book())))
  lines(c, 'row', 5, -1); const del = c.out.splice(0); b.hear(del)
  lines(b, 'row', 5, 2); put(b, { B6: { v: 10 }, B7: { v: 20 } }); const ins = b.out.splice(0)
  a.hear(ins)
  const seen = [f(a, 'A6'), f(a, 'B6'), f(a, 'B7'), f(a, 'A8')].join()
  put(a, { E12: { f: '=SUM(B5:B7)' } }); const sum = a.out.splice(0)
  a.hear(del); b.hear(sum); c.hear(ins); c.hear(sum)
  ok(seen === ',10,20,r6' && same2(a, b) && same2(b, c) && f(a, 'E12') === '=SUM(B5:B7)', `they bring it along, and a total over them stays whole (${f(a, 'E12')}, ${f(c, 'E12')})`)
}
console.log('\nsomebody who was away catches up by a snapshot')
for (const many of [1, 6]) for (const order of ['before', 'between', 'after']) {
  DashSync.many = many
  const [a, b] = pairOf()
  lines(b, 'row', 8, -3); const del = b.out.splice(0)
  lines(a, 'row', 9, 1); b.hear(a.out.splice(0))
  b.store.undo(); const undo = b.out.splice(0) // (two pieces, one after the other: a row lies between them)
  const snap = (): void => { a.sync.mergeSnapshot(a.store.doc, copy(b.store.doc), copy(b.sync.toJSON())) }
  if (order === 'before') snap()
  a.hear(del)
  if (order === 'between') snap()
  a.hear(undo)
  if (order === 'after') snap()
  const got = ['A9', 'A10', 'A11', 'A12'].map((k) => f(a, k)).join()
  ok(same2(a, b) && got === 'r8,,r9,r10', `three rows deleted and brought back, the snapshot ${order} the messages${many === 1 ? ', one step at a time' : ''}: their text is there (${got})`)
}
console.log('\n…and the sheet was deleted and brought back meanwhile')
{
  const trio = (): [Person, Person, Person] => [new Person('ann', copy(book())), new Person('bob', copy(book())), new Person('cat', copy(book()))]
  const back = (p: Person): Any[] => { p.store.commit({ op: 'setSheet', id: 's' }); p.store.undo(); return p.out.splice(0) }
  const take = (p: Person, q: Person): void => { p.sync.mergeSnapshot(p.store.doc, copy(q.store.doc), copy(q.sync.toJSON())) }
  { // rows that are deleted here, and brought back later by the one who deleted them
    const [a, b, c] = trio()
    lines(b, 'row', 1, -3); const del = b.out.splice(0); b.store.undo(); const undo = b.out.splice(0)
    const whole = back(c)
    a.hear(del); a.hear([whole[0]]); take(a, c); a.hear(undo); b.hear(whole); c.hear(del); c.hear(undo)
    ok(same2(a, b) && same2(b, c) && f(a, 'A3') === 'r2', `rows deleted before, and back after: with their text (${f(a, 'A3')})`)
  }
  { // what was written after it, by the one who takes the snapshot
    const [a, , c] = trio()
    put(c, { B9: { v: 1 } }); put(c, { B9: { v: 2 } }); a.hear(c.out.splice(0))
    const whole = back(c)
    put(a, { B2: { v: 'x' } }); put(a, { B3: { v: 'y' } }); put(a, { B4: { v: 'z' } })
    a.store.commit({ op: 'setCanvasSizes', sheet: 's', rows: { 7: 77 } }); a.store.commit({ op: 'setSheetProps', sheet: 's', props: { merges: [{ r0: 5, r1: 6, c0: 2, c1: 3 }] } }); lines(a, 'row', 10, -1); lines(a, 'col', 1, -1)
    const mine = a.out.splice(0)
    take(a, c); a.hear(whole); c.hear(mine)
    ok(same2(a, c) && a.s.rows['7'] === 77 && canon(a.s.merges) === '[{"c0":1,"c1":2,"r0":5,"r1":6}]', `a height and a merge set since stay (${JSON.stringify([a.s.rows, a.s.merges])})`)
  }
  { // renamed by somebody who then hears that it is deleted, and is asked for a snapshot
    const [a, b, c] = trio()
    const whole = back(a) // (at 2, ann)
    rename(b, 's', 'Before'); rename(b, 's', 'Plan'); b.hear([whole[0]])
    const named = b.out.splice(0)
    take(a, b); b.hear(whole); c.hear(whole); c.hear(named); if (a.sync.lacking.includes('s')) { take(a, b); take(a, c) } // (the snapshot said nothing of the deleted sheet: asked for)
    ok(same2(a, b) && same2(b, c) && a.s.name === 'Plan' && f(a, 'A1', 'o') === '=Plan!C4', `a name given to it is kept, though the sheet is deleted where the snapshot is from (${a.s.name}, ${f(a, 'A1', 'o')})`)
  }
  { // deleted and undone, while the row a formula reads goes
    const [a, b] = trio()
    put(a, { D3: { f: '=B11*2' } }); b.hear(a.out.splice(0))
    lines(b, 'row', 10, -1); const del = b.out.splice(0); b.store.undo(); const undo = b.out.splice(0)
    a.store.commit({ op: 'setSheet', id: 's' }); a.hear(del); a.store.undo(); b.hear(a.out.splice(0)); a.hear(undo)
    ok(same2(a, b) && f(a, 'D3') === '=B11*2', `a formula whose row went while its sheet was deleted reads it again when both are back (${f(a, 'D3')})`)
  }
}
console.log('\nrows deleted, and the sheet as well')
{
  const text = (p: Person): string => Array.from({ length: 11 }, (_, i) => f(p, `A${i + 2}`)).join(), whole = text(new Person('x', copy(book())))
  for (const ax of ['row', 'col'] as const) {
    const [a, b] = pairOf()
    lines(a, ax, 2, -3); a.store.commit({ op: 'setSheet', id: 's' }); a.store.undo(); a.store.undo(); b.hear(a.out.splice(0))
    ok(same2(a, b) && canon(a.s.cells) === canon(book().sheets[0].cells) && canon(a.s.cols) === '{"C":120}' && canon(a.s.rows) === '{"4":40}', `one person deletes three ${ax === 'row' ? 'rows' : 'columns'}, then the sheet, and undoes both: all is there`)
  }
  // two people, every order of steps and deliveries
  let runs = 0, bad = '', away = 0
  const go = (plan: string): void => {
    const [a, b] = pairOf(), ma: Any[][] = [], mb: Any[][] = []
    let x = 0, y = 0, gone = false, had = true
    for (const c of plan) {
      if (c === 'a') { if (!ma.length) { had = !!a.s; lines(a, 'row', 2, -3) } else { gone = had && !a.s; a.store.undo() } ma.push(a.out.splice(0)) }
      else if (c === 'b') { if (!mb.length) b.store.commit({ op: 'setSheet', id: 's' }); else b.store.undo(); mb.push(b.out.splice(0)) }
      else if (c === 'x') a.hear(mb[x++]); else b.hear(ma[y++])
    }
    while (x < mb.length) a.hear(mb[x++])
    while (y < ma.length) b.hear(ma[y++])
    for (let k = 0; k < 2; k++) swap(a, b)
    runs++
    if (gone) away++ // (an undo while the sheet itself is away does nothing: the rows stay deleted)
    if (!same2(a, b) || text(a) !== (gone ? 'r1,r5,r6,r7,r8,r9,r10,r11,,,' : whole)) bad ||= `${plan}: ${text(a)}`
  }
  const rec = (s: string, a: number, b: number, x: number, y: number): void => {
    if (a === 2 && b === 2) { go(s); return }
    if (a < 2) rec(s + 'a', a + 1, b, x, y)
    if (b < 2) rec(s + 'b', a, b + 1, x, y)
    if (x < b) rec(s + 'x', a, b, x + 1, y)
    if (y < a) rec(s + 'y', a, b, x, y + 1)
  }
  rec('', 0, 0, 0, 0)
  ok(!bad && runs === 154, `one deletes rows and undoes it, another the sheet: no text is lost in ${runs} orders (${away} of them undo while the sheet is away) ${bad}`)
}
console.log('\na field that went with its rows')
{
  const fields: Any = {
    merges: [{ r0: 2, r1: 3, c0: 0, c1: 1 }], validations: [{ ref: 'B3:B4', rule: { kind: 'number', min: 0 } }],
    pageSetup: { printArea: 'A3:B4' }, protectedRanges: [{ id: 'p', ref: 'A3:B4' }], rowOutline: { levels: [[2, 3, 1]] },
  }
  for (const [k, v] of Object.entries(fields)) {
    const b0 = copy(book()); for (const x of ['merges', 'validations', 'frozen', 'rowOutline']) delete b0.sheets[0][x]
    const a = new Person('ann', copy(b0)), b = new Person('bob', copy(b0)), set = (x: Any): void => a.store.commit({ op: 'setSheetProps', sheet: 's', ...(x === undefined ? { props: {}, drop: [k] } : { props: { [k]: x } }) })
    set(v); lines(a, 'row', 2, -2)
    const went = a.s[k] === undefined
    set(JSON.parse(JSON.stringify(v).replace(/B4/g, 'B8').replace(/B3/g, 'B7').replace(/A3/g, 'A7')))
    swap(a, b); a.store.undo(); a.store.undo(); swap(a, b)
    ok(went && canon(a.s[k]) === canon(v) && same2(a, b), `${k}: deleted with its rows, set again, and both undone: it is back (${JSON.stringify(b.s[k])})`)
    set(undefined); swap(a, b); lines(a, 'row', 2, -2); set(v); a.store.undo(); a.store.undo(); swap(a, b)
    ok(a.s[k] === undefined && same2(a, b), '…and one that was taken off stays off')
  }
}
console.log('\ntwo groups, and the row between them')
for (const at of [5, 6]) {
  const b0 = copy(book()); b0.sheets[0].rowOutline = { levels: [[1, 4, 1], [6, 8, 1]] }
  const a = new Person('ann', copy(b0)), b = new Person('bob', copy(b0))
  lines(a, 'row', 5, -1); lines(b, 'row', at, 1); swap(a, b)
  ok(same2(a, b) && canon(b.s.rowOutline.levels) === '[[1,4,1],[6,8,1]]', `deleted by one while another puts one in ${at === 5 ? 'above' : 'below'} it: two groups for both (${JSON.stringify(a.s.rowOutline)}, ${JSON.stringify(b.s.rowOutline)})`)
}
console.log('\nthousands of rows put in where others were deleted')
{
  const [a, b] = pairOf()
  put(a, { F12: { f: '=SUM(A3:A4)' } })
  for (let i = 0; i < 100; i++) { lines(a, 'row', 4, 1); lines(a, 'row', 4, -1) }
  const t = performance.now()
  for (let i = 0; i < 300; i++) lines(a, 'row', 4, 1)
  const ms = performance.now() - t, kb = JSON.stringify(a.s.lines).length / 1024
  swap(a, b)
  const late = new Person('late', copy(a.store.doc))
  ok(same2(a, b) && canon(late.sync.toJSON().lost ?? null) === canon(a.sync.toJSON().lost ?? null) && f(b, 'F312') === '=SUM(A3:A4)', `100 put in and deleted, then 300 put in there: the range is still two rows for everybody (${f(b, 'F312')})`)
  ok(ms < 4000 && kb < 60, `…${ms.toFixed(0)} ms and ${kb.toFixed(0)} KB in the file (was 23 s and 538 KB)`)
}
console.log('\na sheet deleted while somebody inserts in it')
{
  const [a, b] = pairOf()
  a.store.commit({ op: 'setSheet', id: 's' }); lines(b, 'row', 2, 1); swap(a, b)
  a.store.undo(); swap(a, b)
  ok(same2(a, b) && f(a, 'A1', 'o') === '=S!C5' && f(a, 'C5') === null && f(a, 'A5') === 'r3', `it is back with the row, and the formulas into it fit (${f(a, 'A1', 'o')})`)
  const p = new Person('one', copy(book()))
  p.store.doc.sheets.push({ id: 'z', name: 'Z', kind: 'canvas', cells: {} })
  put(p, { A1: { f: '=SUM(S!A3:A5)' } }, 'z')
  lines(p, 'row', 4, -1); p.store.commit({ op: 'setSheet', id: 's' }); p.store.commit({ op: 'shiftCanvas', sheet: 'z', axis: 'row', at: 5, count: 1 })
  for (let i = 0; i < 3; i++) p.store.undo()
  ok(f(p, 'A1', 'z') === '=SUM(S!A3:A5)', `a shortened range into a sheet that was away is whole after undoing everything (${f(p, 'A1', 'z')})`)
  for (const first of ['ann', 'bob']) {
    const [a, b] = pairOf()
    rename(b, 's', 'Plan'); rename(a, 's', 'Data'); a.store.commit({ op: 'setSheet', id: 's' })
    if (first === 'bob') a.hear(b.out.splice(0))
    swap(a, b); swap(a, b)
    ok(same2(a, b) && f(a, 'A1', 'o') === '=#REF!', `two people name it at once and one deletes it: what pointed into it says #REF! for both (${f(a, 'A1', 'o')}, ${f(b, 'A1', 'o')})`)
  }
  const c = new Person('cat', copy(book())), d = new Person('dan', copy(book()))
  c.store.commit({ op: 'setSheet', id: 's' }); c.store.undo()
  put(c, { B2: { v: 'later' } })
  d.sync.mergeSnapshot(d.store.doc, copy(c.store.doc), copy(c.sync.toJSON()))
  ok(same2(c, d) && f(d, 'A5') === 'r4', 'a newcomer gets a sheet that was deleted and brought back with all its cells')
}
console.log('\nto the edge of the sheet')
{
  const [a, b] = pairOf()
  lines(a, 'row', 3, -1); swap(a, b)
  put(a, { G1: { f: '=COUNTA(A3:A1048576)' }, A1048576: { v: 'end' } }); swap(a, b)
  const late = new Person('late', copy(book())); late.sync.mergeSnapshot(late.store.doc, copy(a.store.doc), copy(a.sync.toJSON()))
  ok(same2(a, b) && same2(a, late) && f(b, 'G1') === '=COUNTA(A3:A1048576)' && f(b, 'A1048576') === 'end', `a range to the last row, typed after a delete, is the same for the others and a newcomer (${f(b, 'G1')})`)
  const st = new Store(copy(book()))
  st.commit([{ op: 'setCanvasCells', sheet: 'o', cells: { B1: { f: '=COUNTA(S!A2:A1048576)' } } }])
  st.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 4, count: 1 }); st.undo()
  ok(st.doc.sheets[1].cells.B1.f === '=COUNTA(S!A2:A1048576)', 'undoing an insert leaves it whole')
}
console.log('\nwhat sits on a row that goes')
{
  const b0 = copy(book())
  b0.sheets[0]['chartAt:q'] = { r: 5, c: 2, w: 300, h: 200 }
  b0.sheets.push({ id: 't', name: 'Tab', kind: 'table', placed: { on: 's', r: 5, c: 3 }, rids: [[1, 1]], nextRid: 2, steps: [], columns: [{ id: 'n', name: 'N', type: 'number' }], data: { n: { enc: 'raw', v: [1] } } })
  const a = new Person('ann', copy(b0)), b = new Person('bob', copy(b0)), at = (p: Person): string => `${p.s['chartAt:q'].r} ${p.store.doc.sheets[2].placed.c}`
  lines(a, 'row', 5, -1); lines(a, 'col', 3, -1); lines(b, 'row', 6, 2); lines(b, 'col', 4, 1); swap(a, b)
  ok(same2(a, b), 'a chart and a table whose first row and column go, while others go in beside them: both copies agree')
  a.store.undo(); a.store.undo(); swap(a, b)
  ok(same2(a, b) && at(a) === '5 3', `and undo puts them where they were (${at(a)})`)
}
console.log('\nthe session')
{
  const g = globalThis as Any
  g.window ??= { setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {}, addEventListener: () => {} }
  g.document ??= { hidden: false, addEventListener() {} }
  const { SyncSession } = await import('../dash/src/sync/session.ts')
  const nap = (): Promise<void> => new Promise((r) => setTimeout(r, 30))
  let id = 0
  const user = (doc: Any): Any => { doc.docId = `u${++id}`; const store = new Store(doc), s = new SyncSession(store), moved: Any[] = []; s.onLines((x: Any, own: boolean) => moved.push([x.axis, x.at, x.count, own])); return { store, s, moved, f: (k: string, sh = 's') => doc.sheets.find((x: Any) => x.id === sh)?.cells[k]?.v ?? null } }
  const a = user(copy(book())), b = user(copy(book())); await nap()
  b.store.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 2, count: 2 }); b.store.commit({ op: 'shiftCanvas', sheet: 's', axis: 'row', at: 9, count: -1 })
  a.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { D9: { v: 'mine' } } })
  a.moved.length = 0
  const snap = b.s.snapshot(); a.s.applySnapshot(copy(snap.doc), copy(snap.state)); await nap()
  ok(JSON.stringify(a.moved) === '[["row",7,-1,false],["row",2,2,false]]' && a.f('D10') === 'mine', `a copy that comes back through a snapshot tells the screen which rows moved (${JSON.stringify(a.moved)})`)
  // no common start: set aside
  const d0 = copy(book()); d0.sheets.push({ id: 'x', name: 'X', kind: 'canvas', cells: { A1: { v: 'x1' } } }); d0.sheets[0].lines = { r: { ins: [['w.1', 1, 2, 3]] } }; d0.sheets[0].cells.C5 = { v: 'q' }
  const bare = copy(d0); delete bare.sheets[0].lines; bare.sheets[0].cells.D4 = { v: 1 }
  const c = user(bare), d = user(copy(d0)); await nap()
  c.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { E9: { v: 'typed' } } })
  c.store.commit({ op: 'shiftCanvas', sheet: 'x', axis: 'row', at: 9, count: 1 }); c.store.commit({ op: 'setCanvasCells', sheet: 'x', cells: { B2: { v: 'mine' } } })
  const s2 = d.s.snapshot(); c.s.applySnapshot(copy(s2.doc), copy(s2.state)); await nap()
  const tabs = c.store.doc.sheets.map((x: Any) => x.name).join()
  ok(tabs === 'S,Other,X,S (2)' && c.store.doc.sheets[3].cells.E9?.v === 'typed', `a copy that cannot be merged and has inserts of its own is set aside whole (${tabs})`)
  c.store.undo(); c.store.undo()
  ok(c.f('B2', 'x') === null && c.f('A1', 'x') === 'x1', 'and undo goes on working after that')
}
console.log('\nstates and messages that are wrong')
{
  const { readLines } = await import('../dash/src/sync/lines.ts'), { mintDiff } = await import('../dash/src/sync/restore.ts')
  const [a, b] = pairOf()
  for (const p of [a, b]) p.hear([{ op: 'lin', a: 'e', s: 1, l: 9, sh: 's', ax: 'row', id: 'e.1', n: 1, after: 2 }, { op: 'lin', a: 'e', s: 2, l: 9, sh: 's', ax: 'row', id: 'e.2', n: 1, after: 'e.1.0', b: ['e.1'] }])
  ok(same2(a, b) && a.s.lines.r.ins.length === 1 && readLines(a.s.lines) !== null, 'a row that claims to be older than the one it hangs on is not taken: the record in the file stays good')
  const t = performance.now()
  a.hear([{ op: 'lst', a: 'e', s: 3, l: 20, sh: 's', ax: 'row', dead: 1, ids: Array.from({ length: 20_000 }, (_, i) => [i * 2 + 20, 1]) }])
  const one = performance.now() - t, big = copy(a.store.doc), t2 = performance.now(), q = new Person('q', big), two = performance.now() - t2, t3 = performance.now()
  q.sync.mergeSnapshot(q.store.doc, copy(a.store.doc), copy(a.sync.toJSON()))
  ok(one < 5000 && two < 5000 && performance.now() - t3 < 5000, `20,000 scattered deletes in one message: ${one.toFixed(0)} ms, ${two.toFixed(0)} ms to open the file (was a minute)`)
  ok(readLines({ r: { del: [[3, 5, 9, 'a'], [4, 5, 8, 'a']] } }) === null, 'entries that lie over each other are refused')
  const many = new Person('many', copy(book()))
  put(many, Object.fromEntries(Array.from({ length: 20_000 }, (_, i) => [`H${i + 20}`, { f: '=SUM(A$1:A$9)' }])))
  const t4 = performance.now()
  lines(many, 'row', 8, -1); many.store.undo()
  ok(f(many, 'H25') === '=SUM(A$1:A$9)' && performance.now() - t4 < 6000, `20,000 formulas that a delete shortened, undone: ${(performance.now() - t4).toFixed(0)} ms (was half a minute)`)
  const [y, z] = pairOf()
  for (let i = 0; i < 4; i++) { lines(y, 'row', 0, -1_048_576); lines(y, 'col', 2, -16_382); put(y, { A40: { v: `after ${i}` } }); swap(y, z) }
  ok(same2(y, z) && f(z, 'A40') === 'after 3' && readLines(z.s.lines) !== null, 'everything deleted, again and again: what is typed after that reaches the others')
  const w = new Person('was', copy(book()))
  lines(w, 'row', 3, 2); lines(w, 'col', 2, 1); lines(w, 'row', 8, -1); lines(w, 'row', 8, 1); put(w, { A9: { v: 'n' } })
  const ops = mintDiff(copy(book()), null, 1, copy(w.store.doc)) as Any[] | null, x = new Person('x', copy(book()))
  x.hear(ops ?? [])
  ok(!!ops && canon(x.s.cells) === canon(w.s.cells), 'a crash backup with several inserts and a delete is put back as edits')
}
console.log('\n5,000 rows deleted one at a time')
{
  const big = copy(book())
  for (let r = 0; r < 12_000; r++) big.sheets[0].cells[A(r, 0)] = { v: `r${r}` }
  for (const [name, where] of [['one after another', () => 100], ['here and there', (i: number) => (i * 7919) % (12_000 - i - 1)]] as Array<[string, (i: number) => number]>) {
    const p = new Person('ann', copy(big)), t = performance.now()
    p.store.doc.sheets[0].cells = { [A(11_999, 0)]: { v: 'last' } } // (the engine's cost, not that of moving 12,000 cells)
    for (let i = 0; i < 5000; i++) lines(p, 'row', where(i), -1)
    const made = performance.now() - t, j = JSON.stringify(p.s.lines)
    const x = p.sync.lines.of('s', 'row'), t2 = performance.now()
    let n = 0
    for (let i = 0; i < 100_000; i++) n += x.pos((i * 31) % 12_000) + (typeof x.at(i % 7000) === 'number' ? 1 : 0)
    const ask = (performance.now() - t2) / 200, t3 = performance.now()
    const again = new Person('bob', copy(p.store.doc)), read = performance.now() - t3
    ok(f(p, 'A7000') === 'last' && canon(again.s.lines) === canon(p.s.lines) && n > 0, `${name}: ${(j.length / 1024).toFixed(1)} KB in the file; ${(made / 5000).toFixed(2)} ms a delete, ${ask.toFixed(2)} µs an address, read in ${read.toFixed(0)} ms`)
    ok(j.length < (name === 'one after another' ? 1000 : 200_000) && ask < 50, '…which is small enough')
  }
}

console.log(`\n${RUNS} runs of ${STEPS} steps by ${ACTORS} people`)
let bad = 0
for (let i = SEED; i < SEED + RUNS; i++) {
  log = Array.from({ length: ACTORS }, () => [])
  let why: string | null
  try { why = run(i) } catch (err) { why = `threw: ${(err as Error).stack?.split('\n').slice(0, 5).join('\n')}` }
  if (why) { bad++; if (bad <= Number(process.env.SHOW ?? 3)) console.log(`  seed ${i}: ${why.slice(0, 3000)}`) }
}
ok(!bad, `every copy is the same, and every value and reference is where its author meant it (${bad} of ${RUNS} runs are not)`)

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
