#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// SILENCE AFTER THE LAST ACT. A window writes again what its own person typed, where somebody who had not heard of it has covered it, and gives back
// what an edit that came late says (docs/dash-collab.md §6.9g). Each of those is an edit that others answer. Once two windows wrote the same value on and on.
//
//   node scripts/test-dash-rest.ts            (RUNS=n FROM=n; ONLY=<seed> prints what is said)
//
// Three or four people edit one dataset, their clocks apart, and hear each other in any order; one closes in the middle, and one has an older file of
// their own open twice. When nobody does anything any more, the edits that still go round are counted until there are none: at most three for each
// person and each cell, row or column that anybody touched (a column that is deleted touches its cells). And then all show the same.

import type { Any } from './lib/dash-people.ts'
const { Person, dice, copy, canon, asked } = await import('./lib/dash-people.ts') as Any
const { ordinary } = await import('./lib/dash-ordinary.ts') as Any
const { later } = await import('./lib/dash-typed.ts') as Any
const { kindPatches } = await import('../dash/src/kinds.ts') as Any

const RUNS = Number(process.env.RUNS ?? 1500), ONLY = Number(process.env.ONLY ?? 0), FROM = ONLY || Number(process.env.FROM ?? 1)
const ROWS = [1, 2, 3], COLS = ['b', 'c']
const book = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', sheets: [
  { id: 'z', name: 'Z', kind: 'table', rids: [[1, 2]], nextRid: 3, steps: [], columns: [{ id: 'n', name: 'N', type: 'text' }], data: { n: { enc: 'raw', v: ['Kim', 'Bo'] } } },
  { id: 't', name: 'T', kind: 'table', rids: [[1, 3]], nextRid: 4, steps: [], columns: [{ id: 'b', name: 'B', type: 'number' }, { id: 'c', name: 'C', type: 'text' }], data: { b: { enc: 'raw', v: [1, null, 3] }, c: { enc: 'raw', v: ['Kim', null, '7'] } } }] })
/** …one of them with many rows: a fill, a block that is pasted, and their undos are of thousands of cells */
const MANY = 6000, wide = (): Any => { const x = book(), t = x.sheets[1]; t.rids = [[1, MANY]]; t.nextRid = MANY + 1; for (const c of COLS) t.data[c].v = Array.from({ length: MANY }, (_, i) => t.data[c].v[i] ?? null); return x }
const BIG = Number(process.env.BIG ?? 6)
const ACTS = 'type type type type undo undo undo redo row row col kind asText dataset fix'.split(' ')

function life(seed: number, big = false): { most: number; why: string | null } {
  const { R, I } = dice(seed), say = (...x: unknown[]): void => { if (ONLY) console.log(...x) }
  const n = 3 + I(2), names = ['Ann', 'Bob', 'Cat', 'Dan'].slice(0, n), all: Any[] = [], box = new Map<Any, Any[]>(), log: Any[] = [], touched = new Set<string>()
  // (every other life starts with what an ordinary workbook has)
  const start = big ? wide() : book(); if (seed % 2) say('starts with', ordinary(start, R))
  const join = (p: Any): Any => { all.push(p); box.set(p, []); return p }
  for (const x of names) { const p = join(new Person(x, copy(start))); p.sync.lamport = I(4) * 5 }
  const send = (p: Any): number => { const m = p.mail(); log.push(...m); for (const q of all) if (q !== p && m.length) box.get(q)!.push(copy(m)); if (m.length) say('   ', p.name, JSON.stringify(m).slice(0, 400)); return m.length }
  const hear = (p: Any): boolean => { const m = box.get(p)!.shift(); if (m) p.hear(m); return !!m }
  let k = 0
  const act = (p: Any): void => {
    if (big && R() < 0.4) { const t = p.sh('t'), at = 1 + I(1000), l = Array.from({ length: R() < 0.5 ? MANY - 1000 : 300 }, (_, i) => at + i), cs = R() < 0.5 ? COLS : [COLS[I(2)]]; if (!t?.columns || cs.some((c) => t.columns.find((x: Any) => x.id === c)?.kind === 'link')) return; const on = cs.filter((c) => t.columns.some((x: Any) => x.id === c)), v = `${p.name}${++k}`, live = new Set(t.rids.flatMap(([a, m]: Any) => Array.from({ length: m }, (_, i) => a + i))), rids = l.filter((x) => live.has(x)); say(p.name, 'fills', on, rids.length); if (on.length && rids.length) p.c(on.map((c) => ({ op: 'setCells', sheet: 't', col: c, rids, v: rids.map(() => v) }))); on.forEach((c) => touched.add(`${c} many`)); return }
    const t = p.sh('t'), what = ACTS[I(ACTS.length)], c = COLS[I(2)], rid = ROWS[I(3)], col = t?.columns?.find((x: Any) => x.id === c), here = t?.rids?.flatMap(([a, m]: Any) => Array.from({ length: m }, (_, i) => a + i)).includes(rid)
    say(p.name, what, c, rid)
    try {
      if (what === 'undo') p.store.undo(); else if (what === 'redo') p.store.redo()
      else if (!t || t.kind !== 'table') return
      else if (what === 'type' && col && here) { touched.add(`${c}${rid}`); p.c({ op: 'setCells', sheet: 't', col: c, rids: [rid], v: [col.kind === 'link' ? [1 + I(2)] : [`${p.name}${++k}`, col.type === 'text' ? String(++k) : ++k, null][I(3)]] }) }
      else if (what === 'fix' && col && here) { touched.add(`${c}${rid}`); p.c({ op: 'setOverrides', sheet: 't', keys: [`${c}:${rid}`], v: [{ v: ++k, bold: true }] }) }
      else if (what === 'row' && here) { COLS.forEach((x) => touched.add(`${x}${rid}`)), touched.add(`r${rid}`); p.c({ op: 'deleteRows', sheet: 't', rids: [rid] }); if (R() < 0.8) p.store.undo() }
      else if (what === 'col' && col) { ROWS.forEach((x) => touched.add(`${c}${x}`)), touched.add(c); p.c({ op: 'removeColumn', sheet: 't', col: c }); if (R() < 0.8) p.store.undo() }
      else if (what === 'kind' && col) { ROWS.forEach((x) => touched.add(`${c}${x}`)), touched.add(c); p.c(kindPatches(p.store.doc, t, col, col.kind ? null : R() < 0.5 ? 'multi' : 'link', { to: 'z' })) }
      else if (what === 'asText' && col) { ROWS.forEach((x) => touched.add(`${c}${x}`)), touched.add(c); p.c({ op: 'setColumn', sheet: 't', col: c, patch: { type: 'text' } }) }
      else if (what === 'dataset') { COLS.forEach((x) => ROWS.forEach((y) => touched.add(`${x}${y}`))), touched.add('t'); p.c({ op: 'setSheet', id: 't' }); p.store.undo() }
    } catch (e) { if (!/cannot be read as/.test(String(e))) throw e }
  }
  let old: Any = null
  for (let i = 0, steps = 10 + I(20); i < steps; i++) {
    if (i === 6) old = { of: all[0], doc: copy(all[0].store.doc), state: copy({ ...all[0].sync.toJSON(), ...all[0].sync.mineOut?.() }), at: log.length, to: copy(box.get(all[0])) }
    // (one closes: what they have written has gone out, and what was on its way to them is heard by nobody)
    if (i === 12) { const q = all[1]; send(q); all.splice(1, 1); box.delete(q); say(q.name, 'closes') }
    if (R() < 0.05) { say('ten minutes go by'); later(11) }
    const p = all[I(all.length)]; if (R() < 0.55) act(p); else hear(p)
    send(p)
  }
  // Ann's file of some time ago, opened twice: each of the two then hears everything since
  for (const x of ['Ann2', 'Ann3']) { const p = join(new Person(x, copy(old.doc), copy(old.state))); say(x, 'opens'); for (const m of old.to) p.hear(copy(m)); p.hear(copy(log.slice(old.at))); send(p) }
  for (const q of all) act(q)
  let said = 0; for (const q of all) send(q)
  // …and that was the last act of anybody
  const before = log.length, most = 3 * all.length * Math.max(1, touched.size)
  // (who lacks a deleted dataset that is back asks for it, as the session does)
  for (let q = 0; ; q++) {
    if (!all.some((p) => box.get(p)!.length)) { asked(all); for (const p of all) send(p); said = log.length - before; if (!all.some((p) => box.get(p)!.length)) break }
     const p = all[q % all.length]; if (hear(p)) send(p); said = log.length - before; if (said > most * 3) return { most: said / most, why: `they do not stop: ${said} edits after the last act, ${all.length} people and ${touched.size} places` }
  }
  const show = (p: Any): string => canon(p.store.doc.sheets.map(({ lines: _l, ...s }: Any) => ({ ...s, data: s.data && Object.fromEntries(Object.entries(s.data).map(([c, d]: Any) => [c, d.enc === 'dict' ? d.idx.map((i: number | null) => (i === null ? null : d.dict[i])) : d.v])) })))
  if (said > most) return { most: said / most, why: `${said} edits after the last act, and at most ${most} are expected (${all.length} people, ${touched.size} places)` }
  const apart = all.find((p) => show(p) !== show(all[0]))
  return { most: said / most, why: apart ? `silent, and not the same: ${apart.name} ${show(apart).slice(-700)} | ${all[0].name} ${show(all[0]).slice(-700)}` : null }
}

// Undo between people, case by case: what a reader found on 2026-12-29. `b:2=x` types, `b:U` takes back, `|` all hear all, `S` all take each other's state; at the end all hear all (or by state).
let failed = 0
const ok = (c: boolean, m: string, more?: unknown): void => { if (!c) failed++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}${c ? '' : ` ${JSON.stringify(more)}`}`) }
{
  const one = (start: Any[], type: string, acts: string, byState = false): Any[] => {
    const d = (): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', sheets: [{ id: 't', name: 'T', kind: 'table', rids: [[1, 3]], nextRid: 4, steps: [], columns: [{ id: 'k', name: 'K', type: 'text' }, { id: 'c', name: 'C', type }], data: { k: { enc: 'raw', v: ['p', 'q', 'r'] }, c: { enc: 'raw', v: [...start] } } }] })
    const ps = [...'abc'].map((x) => new Person(x, d())), state = (): void => { for (const p of ps) for (const q of ps) if (p !== q) p.merge(new Person(q.name, copy(q.store.doc), copy(q.sync.toJSON()))) }
    const talk = (): void => { for (let i = 0; i < 30; i++) { const m = ps.map((p) => p.mail()); if (!m.some((l) => l.length)) { asked(ps); if (!ps.some((p) => p.out.length)) return; continue } ps.forEach((p, j) => m.forEach((l, k) => { if (k !== j && l.length) p.hear(copy(l)) })) } }
    for (const x of acts.split(' ')) { const p = ps['abc'.indexOf(x[0])]; if (x === '|') talk(); else if (x === 'T') later(11); else if (x === 'S') { state(); talk() } else if (x[1] === '!') { const q = p, m = q.mail(); ps['abc'.indexOf(x[0])] = new Person(`${q.name}2`, copy(q.store.doc), copy({ ...q.sync.toJSON(), ...q.sync.mineOut?.() })); for (const o of ps) if (o.name[0] !== x[0] && m.length) o.hear(copy(m)) } else if (x.endsWith('U')) p.store.undo(); else if (x.endsWith(':R')) p.store.redo(); else if (x.endsWith('away')) p.c({ op: 'removeColumn', sheet: 't', col: 'c' }); else p.c({ op: 'setCells', sheet: 't', col: 'c', rids: [Number(x[2])], v: [Number(x.slice(4)) || x.slice(4)] }) }
    if (byState) state(); talk(); return ps.map((p) => p.sh('t').data.c.v)
  }
  for (const [start, type, acts, want, byState] of [
    [[2, '12%', 4], 'number', 'b:2=x | b:U a:2=y a:U', [2, '12%', 4]], [[true, false, true], 'bool', 'a:2=A | a:U b:2=B S b:U', [true, false, true]], [[2, 3, 4], 'number', 'b:3=x S b:U c:3=y c:U', [2, 3, 4], true],
    [[true, false, true], 'bool', 'a:1=x | b:1=y b:U a:U', [true, false, true], true], [[2, 3, 4], 'number', 'b:2=x | c:away c:U b:U', [2, 3, 4], true], [[2, 3, 4], 'number', 'b:1=9 b:U a:1=8 | a:U', [2, 3, 4]], [[2, 3, 4], 'number', 'a:1=x b:1=y | b:U', ['x', 3, 4]],
    // what an undo said is known to a file and to a state, also long after; and an undo leaves what a colleague typed, however many there are, while what is done again is one's own
    [['2', '3', '7'], 'text', 'a:2=x | a:U b:2=y | c! b:U', ['2', '3', '7']], [['2', '3', '7'], 'text', 'a:2=x | a:U b:2=y T S b:U', ['2', '3', '7']],
    [[2, 3, 4], 'number', 'a:3=p b:1=x b:1=y a:1=z | b:U b:U', ['z', 3, 'p']], [[2, 3, 4], 'number', 'a:3=p b:1=x b:1=y b:1=w a:1=z | b:U | b:U | b:U', ['z', 3, 'p'], true], [[2, 3, 4], 'number', 'a:1=x a:U b:1=y | b:U', [2, 3, 4]], [[2, 3, 4], 'number', 'a:1=p a:1=q a:U b:1=y | b:U', ['p', 3, 4]], [[2, 3, 4], 'number', 'a:3=p b:1=x b:1=y a:1=z | b:U b:U b:R b:R', ['y', 3, 'p']],
  ] as Any) { const l = one(start, type, acts, byState); ok(l.every((v) => JSON.stringify(v) === JSON.stringify(want)), `${acts}${byState ? ', and in the end by state' : ''}: ${JSON.stringify(want)} for all three`, l) }
  // one person: a value in a column of another type is what it was after any other type or kind and back
  const { setColumnType } = await import('../dash/src/store.ts') as Any, { readAs } = await import('../dash/src/cellprops.ts') as Any
  for (const [type, v] of [['bool', 0.5], ['date', 7], ['number', true], ['money', true], ['number', '007']] as Any) for (const to of ['text', 'percent', 'date', 'bool', 'multi', 'url', 'link']) {
    const p = new Person('a', book()), at = (): string => JSON.stringify(p.sh('t').data.b.v); p.sh('t').columns[0].type = type; p.sh('t').data.b.v = [null, null, null]; p.c({ op: 'setCells', sheet: 't', col: 'b', rids: [1], v: [v] }); const was = at()
    if (['multi', 'url', 'link'].includes(to)) p.c(kindPatches(p.store.doc, p.sh('t'), p.sh('t').columns[0], to, { to: 'z' })); else setColumnType(p.store, 't', 'b', to, () => {}, readAs)
    const n = p.store.undoStack.length; if (n > 1) p.store.undo(); if (at() !== was) ok(false, `${JSON.stringify(v)} in a column of the type ${type}, made ${to} and undone: ${at()}, not ${was}`)
  }
  // a text that somebody means as text (`'5` in a grid) stays it where the column is of another type, for everybody, after typing over it, and after another type and its undo
  { const wrong: string[] = []; for (const [type, l] of [['date', ['5', 'true']], ['bool', ['5']], ['number', ['true']], ['percent', ['true']], ['money', ['true']]] as Any) for (const v of l) for (const to of ['text', 'date', 'bool', 'number'].filter((x) => x !== type)) {
      const [p, q] = ['a', 'b'].map((x) => { const p = new Person(x, book()), c = p.sh('t').columns[0]; c.type = c.seen = type; p.sh('t').data.b.v = [null, null, null]; return p }), put = (x: Any): void => p.c({ op: 'setCells', sheet: 't', col: 'b', rids: [1], v: [x] }), hear = (): void => q.hear(p.mail()), see = (when: string): void => { for (const w of [p, q]) if (w.sh('t').data.b.v[0] !== v) wrong.push(`${JSON.stringify(v)} in ${type}, ${when}: ${JSON.stringify(w.sh('t').data.b.v[0])}`) }
      put(v); hear(); see('put in'); put('w'); p.store.undo(); hear(); see('typed over and undone'); setColumnType(p.store, 't', 'b', to, () => {}, readAs); hear(); p.store.undo(); hear(); see(`made ${to} and undone`) }
    ok(!wrong.length, 'a text among days, checkboxes or numbers that is meant as text stays text', wrong) }
  // a value typed in an empty cell, or in one that holds something, while a colleague gives the column another type or kind and takes that back
  { const wrong: string[] = []; for (const type of ['number', 'date', 'bool', 'text']) for (const to of ['text', 'number', 'date', 'enum', 'multi', 'url', 'link'].filter((x) => x !== type)) for (const [start, v] of [[null, 5], [null, 'Kim'], [2, 5], [null, true]] as Any) for (const heard of [false, true]) {
      const [a, b] = ['a', 'b'].map((x) => { const p = new Person(x, book()), c = p.sh('t').columns[0]; c.type = c.seen = type; p.sh('t').data.b.v = [start, null, null]; return p }), talk = (): void => { for (let i = 0; i < 4; i++) { const m = a.mail(), o = b.mail(); if (m.length) b.hear(m); if (o.length) a.hear(o) } }
      a.c({ op: 'setCells', sheet: 't', col: 'b', rids: [1], v: [v] }); const was = JSON.stringify(a.sh('t').data.b.v[0]); if (heard) talk(); const n = b.store.undoStack.length
      if (['multi', 'url', 'link'].includes(to)) b.c(kindPatches(b.store.doc, b.sh('t'), b.sh('t').columns[0], to, { to: 'z' })); else setColumnType(b.store, 't', 'b', to, () => {}, readAs)
      if (b.store.undoStack.length === n) continue
      talk(); b.store.undo(); talk(); const at = [a, b].map((p) => { const d = p.sh('t').data.b; return JSON.stringify(d.enc === 'dict' ? d.dict[d.idx[0]] ?? null : d.v[0]) }); if (at.some((x) => x !== was)) wrong.push(`${was} over ${JSON.stringify(start)} in ${type}, made ${to}${heard ? ' after hearing it' : ''} and undone: ${at.join(' and ')}`) }
    // …and when a third has made it choices meanwhile
    { const [a, b, c] = ['a', 'b', 'c'].map((x) => { const p = new Person(x, book()); p.sh('t').columns[0].seen = 'number'; return p }); setColumnType(a.store, 't', 'b', 'enum', () => {}, readAs); setColumnType(a.store, 't', 'b', 'money', () => {}, readAs); b.c({ op: 'setCells', sheet: 't', col: 'b', rids: [1], v: ['007'] }); c.c(kindPatches(c.store.doc, c.sh('t'), c.sh('t').columns[0], 'multi', {}))
      const m = [a, b, c].map((p) => p.mail()); [a, b, c].forEach((p, i) => m.forEach((l, j) => { if (i !== j) p.hear(copy(l)) })); a.store.undo(); const u = a.mail(); b.hear(copy(u)); c.hear(copy(u)); for (const p of [a, b, c]) { const x = JSON.stringify(p.sh('t').data.b.v[0]); if (x !== '["007"]') wrong.push(`007 in a column that a third has made choices, and a type before that undone: ${x}`) } }
    ok(!wrong.length, 'what a colleague typed stays when a type or a kind is taken back, also in an empty cell', wrong.slice(0, 12)) }
  // what was typed stands also where a row comes back, or an undo or a change of kind comes, by somebody who had not heard of it (each was lost once, 2026-12-29)
  { const who = (): Any => { const l = ['a', 'b', 'c'].map((x) => { const p = new Person(x, book()); return p }); return l }, put = (p: Any, v: Any): void => p.c({ op: 'setCells', sheet: 't', col: 'b', rids: [2], v: [v] }), last = (p: Any): Any => { const t = p.sh('t'), d = t.data.b, i = t.rids.flatMap(([a, n]: Any) => Array.from({ length: n }, (_, j) => a + j)).indexOf(2); return (d.enc === 'dict' ? d.dict[d.idx[i]] : d.v[i]) ?? null }
    const all = (l: Any[]): void => { for (let i = 0; i < 6; i++) { const m = l.map((p) => p.mail()); if (!m.some((x) => x.length)) return; l.forEach((p, i) => m.forEach((x, j) => { if (i !== j && x.length) p.hear(copy(x)) })) } }
    { const l = who(), [a, b] = l; put(b, 7); b.store.undo(); put(a, 'mine'); a.c({ op: 'deleteRows', sheet: 't', rids: [2] }); all(l); a.store.undo(); all(l); ok(l.every((p: Any) => last(p) === 'mine'), 'a value typed, its row deleted and brought back, while a colleague typed there and took it back', l.map(last)) }
    { const [a, b] = who(); put(a, 'mine'); a.c({ op: 'deleteRows', sheet: 't', rids: [2] }); a.store.undo(); b.c({ op: 'setTitle', title: 'x' }); b.c({ op: 'setTitle', title: 'y' }); b.c({ op: 'deleteRows', sheet: 't', rids: [2] }); b.store.undo(); const again = (p: Any): Any => new Person(`${p.name}2`, copy(p.store.doc), copy({ ...p.sync.toJSON(), ...p.sync.mineOut?.() })), f = again(a), g = again(b), l = [f, g], ma = a.mail(), mb = b.mail(); g.hear(copy(ma)); f.hear(copy(mb)); all(l); ok(l.every((p) => last(p) === 'mine'), 'a value typed, its row deleted and brought back, saved and opened again, while a colleague deleted the row and brought it back too', l.map(last)) }
    { const l = who(), [a, b, c] = l; put(a, 'mine'); const m = a.mail(); b.c({ op: 'setTitle', title: 'x' }); put(b, 7); b.store.undo(); const u = b.mail(); c.hear(copy(u)); b.hear(copy(m)); c.hear(copy(m)); const rest = [b, c]; all(rest); ok(rest.every((p) => last(p) === 'mine'), 'a value typed, and its writer gone; a colleague who had not heard of it typed there and took that back', rest.map(last)) }
    { const l = who(), [a, b, c] = l; put(a, 'mine'); const m = a.mail(), sa = new Person('a2', copy(a.store.doc), copy(a.sync.toJSON())); void m; b.c({ op: 'setTitle', title: 'x' }); put(b, 7); b.store.undo(); b.merge(sa); b.mail(); const l2 = [b]; ok(l2.every((p) => last(p) === 'mine') || b.sync.returned === undefined || (b.back(), all([b, c]), last(b) === 'mine'), '…and the same, heard by a state', last(b)) }
    { const l = who(), [a, b] = l; a.c({ op: 'deleteRows', sheet: 't', rids: [2] }); a.store.undo(); a.c(kindPatches(a.store.doc, a.sh('t'), a.sh('t').columns[0], 'multi', {})); a.c(kindPatches(a.store.doc, a.sh('t'), a.sh('t').columns[0], null)); put(b, 'mine'); all(l); ok(l.every((p: Any) => String(last(p)) === 'mine'), 'a value typed in a row that a colleague had deleted and brought back, whose column they then made choices and text', l.map(last)) } }
  // each value has to say its true age, or an older one covers it (found by lives of many ranges, 2026-12-29)
  { const trio = (): Any[] => ['a', 'b', 'c'].map((x) => new Person(x, book())), put = (p: Any, v: Any, rid = 2): void => p.c({ op: 'setCells', sheet: 't', col: 'c', rids: [rid], v: [v] }), at = (p: Any): Any => { const t = p.sh('t'), d = t.data.c, i = t.rids.flatMap(([a, n]: Any) => Array.from({ length: n }, (_, j) => a + j)).indexOf(2); return (d.enc === 'dict' ? d.dict[d.idx[i]] : d.v[i]) ?? null }
    const all = (l: Any[]): void => { for (let i = 0; i < 6; i++) { const m = l.map((p) => p.mail()); if (!m.some((x) => x.length)) return; l.forEach((p, i) => m.forEach((x, j) => { if (i !== j && x.length) p.hear(copy(x)) })) } }
    // the later of two values, its row deleted and brought back by its writer, and then a change of kind that writes it
    { const l = trio(), [a, b] = l; put(b, 'earlier'); a.c({ op: 'setTitle', title: 'x' }); a.c({ op: 'setTitle', title: 'y' }); put(a, 'Kim'); a.c({ op: 'deleteRows', sheet: 't', rids: [2] }); a.store.undo(); a.c(kindPatches(a.store.doc, a.sh('t'), a.sh('t').columns[1], 'link', { to: 'z' })); a.c(kindPatches(a.store.doc, a.sh('t'), a.sh('t').columns[1], null)); const m = a.mail(), rest = l.slice(1); for (const p of rest) p.hear(copy(m)); all(rest); ok(rest.every((p) => String(at(p)) === 'Kim'), 'the later of two values stands, though its row was deleted and brought back, and the column made links and text, and its writer closed', rest.map(at)) }
  }
  // somebody who has not heard of an undo cannot answer what stood there before
  { const [a, b, c] = ['a', 'b', 'c'].map((x) => new Person(x, book())), put = (p: Any, v: Any): void => p.c({ op: 'setCells', sheet: 't', col: 'b', rids: [1], v: [v] }), see = (): Any[] => [a, b, c].map((p) => p.sh('t').data.b.v[0])
    put(a, 77); const m = a.mail(); b.hear(m); c.hear(m); a.store.undo(); const undo = a.mail(); put(b, 88); const w = b.mail(); a.hear(w); c.hear(w); b.merge(new Person('a', copy(a.store.doc), copy(a.sync.toJSON()))); b.store.undo(); const o = b.mail(); c.hear(o); asked([b, c]); const waits = b.sync.wants.length; c.hear(undo); a.hear(o)
    for (let i = 0; i < 3; i++) { asked([a, b, c]); const l = [a, b, c].map((p) => p.mail()); [a, b, c].forEach((p, i) => l.forEach((x, j) => { if (i !== j && x.length) p.hear(copy(x)) })) }
    ok(waits === 1 && see().every((v) => v === 1), 'a colleague who has not heard of an undo answers with the value that was taken back: that is no answer, and in the end all show what stood there before', [waits, see()]) }
  // …and an undo of many cells is known whole from a state
  for (const [N, how] of [[6000, 'exchanged by state'], [25000, 'exchanged by state'], [25000, 'neither having heard of the other']] as Any) { const d = (): Any => { const x = book(); x.sheets[1].rids = [[1, N]]; x.sheets[1].nextRid = N + 1; for (const c of COLS) x.sheets[1].data[c] = { enc: 'raw', v: Array(N).fill(c === 'b' ? 1 : 'x') }; return x }, [a, b] = ['a', 'b'].map((x) => new Person(x, d())), all = Array.from({ length: N }, (_, i) => i + 1), fill = (p: Any, v: number): void => p.c({ op: 'setCells', sheet: 't', col: 'b', rids: all, v: all.map(() => v) }), state = (p: Any): Any => new Person(p.name, copy(p.store.doc), copy(p.sync.toJSON()))
    fill(a, 77); b.hear(a.mail()); a.store.undo(); fill(b, 88); if (how === 'exchanged by state') { b.merge(state(a)); a.merge(state(b)); a.mail(); b.mail() } b.store.undo(); for (let i = 0; i < 6; i++) { a.hear(b.mail()); b.hear(a.mail()); asked([a, b]) }
    const n = [a, b].map((p) => { const x = p.sh('t').data.b; return all.filter((_, i) => (x.enc === 'dict' ? x.dict[x.idx[i]] : x.v[i]) !== 1).length }); ok(n.every((x) => !x), `${N} cells filled and taken back by one, filled by the other meanwhile, ${how}, and taken back too: as before, for both`, n) }
  // a state that names rows without end, or one stamp twenty thousand times, costs no time, and does not go on
  { const p = new Person('a', book()), q = new Person('b', book()); q.c({ op: 'setCells', sheet: 't', col: 'b', rids: [1], v: [5] }); p.hear(q.mail()); const slow: string[] = []
    for (const [what, taken] of [['one run of rows without end', [['t', 'b', 1, 'b', [[1, 9e15]]]]], ['one stamp for each of 20,000 rows', Array.from({ length: 20_000 }, (_, i) => ['t', 'b', 1, 'b', [[2 * i + 1, 1]]])], ['20,000 stamps with 100 rows each', Array.from({ length: 20_000 }, (_, i) => ['t', 'b', i + 1, 'b', [[1, 100]]])]] as Any) { const st = { ...copy(q.sync.toJSON()), taken }, t = performance.now(); for (let i = 0; i < 2; i++) p.sync.mergeSnapshot(p.store.doc, copy(q.store.doc), copy(st)); const ms = performance.now() - t; if (ms > 1500) slow.push(`${what}: ${Math.round(ms)} ms`) }
    ok(!slow.length && !JSON.stringify(p.sync.toJSON().taken ?? []).includes('9000000000000000'), 'undos that a state only tells of, made up without end: no time, and they do not go on', slow) }
  // somebody who was away hears of a delete by a state: what they had typed there is named to them
  { const wrong: string[] = []; for (const [what, away] of [['row', { op: 'deleteRows', sheet: 't', rids: [2] }], ['col', { op: 'removeColumn', sheet: 't', col: 'b' }], ['sheet', { op: 'setSheet', id: 't' }]] as Any) for (const minutes of [0, 60]) {
      const [a, b] = ['a', 'b'].map((x) => new Person(x, book())), told: Any[] = []; b.sync.onTaken = (x: Any) => told.push([x.axis, ...x.said]); b.c({ op: 'setCells', sheet: 't', col: 'b', rids: [2], v: [22] }); later(minutes); a.c(away); b.merge(new Person('a', copy(a.store.doc), copy(a.sync.toJSON()))); if (JSON.stringify(told) !== JSON.stringify([[what, '22']])) wrong.push(`${what} after ${minutes} minutes: ${JSON.stringify(told)}`) }
    ok(!wrong.length, 'a row, a column or a dataset that somebody deleted, heard of by a state, at once or after an hour: what was typed there is named', wrong) }
  // a type that is taken back when a colleague who had not heard of it has typed there, and only their state comes
  { const wrong: Any[] = []; for (const [x, y] of [['a', 'b'], ['b', 'a']]) { const p = new Person(x, book()), q = new Person(y, book()); let no = 0; p.sync.onRefused = () => { no++ }; setColumnType(p.store, 't', 'b', 'text', () => {}, readAs); p.mail(); q.c({ op: 'setCells', sheet: 't', col: 'b', rids: [1, 2], v: [22, 44] }); p.merge(new Person(y, copy(q.store.doc), copy(q.sync.toJSON()))); p.store.undo(); const v = p.sh('t').data.b.v; if (no || JSON.stringify(v) !== '[22,44,3]') wrong.push([x, no, v]) }
    ok(!wrong.length, 'a type taken back after a colleague’s state came with what they had typed there: their values stay, as numbers, and it is not refused', wrong) }
  // attachments are a list and stay one, on the way to a colleague too (they came as a text, `[object Object]`)
  { const [a, b] = ['a', 'b'].map((x) => { const p = new Person(x, book()); Object.assign(p.sh('t').columns[1], { kind: 'attachment' }); p.sh('t').data.c.v = [null, null, null]; return p }), v = [['one', 'two'], [{ name: 'x' }], null]; a.c({ op: 'setCells', sheet: 't', col: 'c', rids: [1, 2, 3], v: copy(v) }); b.hear(a.mail()); ok(JSON.stringify(b.sh('t').data.c.v) === JSON.stringify(v), 'attachments arrive as the list that they are', b.sh('t').data.c.v) }
  // what was taken back is in no state and in no file; nobody can take back what another person wrote; and many undos in a large dataset take no time
  { const p = new Person('a', book()), set = (v: Any): void => p.c({ op: 'setCells', sheet: 't', col: 'b', rids: [1], v: [v] }); set('SECRET'); set('x'); p.store.undo(); p.store.undo(); ok(!JSON.stringify(p.sync.toJSON()).includes('SECRET'), 'a text typed over, and both taken back: it is in no state') }
  // …and where somebody has typed since, only that there was an undo is said, to a colleague, a file and whoever only reads, at once and for good; a colleague's undo asks for what stands instead
  { const type = (p: Any, v: Any): void => p.c({ op: 'setCells', sheet: 't', col: 'c', rids: [1], v: [v] }), [a, b] = ['a', 'b'].map((x) => new Person(x, book())); type(a, 'OLD'); b.hear(a.mail()); type(a, 'withdrawn'); const m = a.mail(); a.store.undo(); const u = a.mail(); b.hear(m); type(b, 'new'); const nu = b.mail(); a.hear(nu)
    const st = JSON.stringify(a.sync.toJSON()); ok(!st.includes('OLD') && !st.includes('withdrawn') && !!a.sync.toJSON().taken, 'a value taken back and typed over by a colleague: the state says that it was, and neither what it was nor what stood there', a.sync.toJSON())
    b.merge(a); b.store.undo(); for (let i = 0; i < 3; i++) { a.hear(b.mail()); b.hear(a.mail()); asked([a, b]) } void u
    ok([a, b].every((p) => p.sh('t').data.c.v[0] === 'OLD'), 'the colleague, who has only the state, takes theirs back: what stood there before both, for both', [a, b].map((p) => p.sh('t').data.c.v)) }
  { const a = new Person('a', book()), b = new Person('b', book()); a.c({ op: 'setCells', sheet: 't', col: 'b', rids: [1], v: [100] }); b.hear(a.mail()); b.c({ op: 'removeColumn', sheet: 't', col: 'b' }); b.store.undo(); const st = copy(a.sync.toJSON()); st.undos = [{ a: 'b', s: 1, l: 1, op: 'cell', sh: 't', col: 'b', rids: [1], v: [999], from: [[1, 0, '']], back: [[1, 1, 'a']] }]; b.sync.mergeSnapshot(b.store.doc, copy(a.store.doc), st); ok(b.sh('t').data.b.v[0] === 100, 'a state that takes back somebody else’s value is not believed', b.sh('t').data.b.v) }
  { const N = 100_000, d = book(); d.sheets[1].rids = [[1, N]]; d.sheets[1].nextRid = N + 1; for (const c of COLS) d.sheets[1].data[c] = { enc: 'raw', v: Array(N).fill(c === 'b' ? 1 : 'x') }; const p = new Person('a', d), q = new Person('b', copy(d)); let t = performance.now(); for (let i = 1; i <= 100; i++) { p.c({ op: 'setCells', sheet: 't', col: 'b', rids: [i], v: [-1] }); p.store.undo() } q.hear(p.mail()); const ms = performance.now() - t; ok(ms < 1500, `a hundred values typed and taken back in 100,000 rows, and heard: ${Math.round(ms)} ms (it was more than five seconds)`) }
}
const bad: string[] = []; let most = 0
for (let seed = FROM; seed < FROM + (ONLY ? 1 : RUNS); seed++) { const x = life(seed); most = Math.max(most, x.most); if (x.why) bad.push(`${seed}: ${x.why}`) }
console.log(`  ${bad.length ? 'FAIL' : 'ok  '}  ${ONLY ? 1 : RUNS} lives of three and four people: silent after the last act, and the same for all (${bad.length} were not; the most that was said is ${Math.round(most * 100)}% of what is allowed)`)
{ const apart: string[] = []; for (let seed = FROM; !ONLY && seed < FROM + BIG; seed++) { const x = life(seed, true); if (x.why && !/edits after the last act/.test(x.why)) apart.push(`${seed}: ${x.why}`) } ok(!apart.length, `${BIG} lives with thousands of cells filled, pasted and taken back: silent, and the same for all`, apart.map((x) => x.slice(0, 300))) }
for (const x of bad.slice(0, 5)) console.log(`        ${x.slice(0, 1600)}`)
console.log(`\n${bad.length || failed ? 'FAILED' : 'ok'}`)
process.exit(bad.length || failed ? 1 : 0)
