#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// THE AGE OF A VALUE IS THE SAME HOWEVER A COPY HEARD OF IT.
//
//   node scripts/test-dash-value-age.ts            (ACTS=4 takes some minutes, 5 an hour)
//   PART=2/4 …   every fourth of them, from the second
//   ONLY='DU/XEDU' node scripts/test-dash-value-age.ts
//
// Counted, not drawn: two people, one row of a dataset, and every short sequence of what they can do to it.
//   D delete the row   U undo   E edit the row's cell (in the new column, if there is one)   X add a column
//   C take a column out
// `AB/CD` are the acts of the one and of the other, apart; `=`, `>` and `<` between two such pairs: both, the second, the
// first hears what the other did. Each also with the clock of the one or the other ahead, and with either name the greater. Then a third takes it all in: by edits in every order that keeps each person's own, by the
// states of both, by both in turn, once and twice, and with their files. Everybody has to show the same, and to hold every
// value to be of the same age: the newest of its edits and of the inserts of its row that named its column (`bornAgain`).

import { Win, copy, sharedBook } from './lib/dash-live-room.ts'

const ACTS = Number(process.env.ACTS ?? 3), ONLY = process.env.ONLY, [PART, OF] = (process.env.PART ?? '1/1').split('/').map(Number)
let turn = 0
const F: any = await sharedBook(), NS = '\u001f', ROW = 2, node = `r${NS}t${NS}${ROW}`
F.sheets = F.sheets.filter((s: any) => s.id === 't')
const table = (w: any): any => w.doc.sheets.find((s: any) => s.id === 't')
const rids = (w: any): number[] => table(w).rids.flatMap(([a, n]: any) => Array.from({ length: n }, (_, i) => a + i))
const own = (w: any): any[] => copy(w.session.log.filter((o: any) => o.a === w.session.actor))
const newer = (x: any, y: any): boolean => !y || x[0] > y[0] || (x[0] === y[0] && x[1] > y[1])

/** what is in the table, and how old each value of the row is */
function told(w: any, ages = true): string {
  const t = table(w), l = rids(w), s = w.session.state, out: string[] = [l.join()]
  for (const c of t.columns) {
    const d = t.data[c.id], at = (i: number): unknown => (d?.enc === 'dict' ? d.dict[d.idx[i]] : d?.v?.[i]) ?? null, k = `v${NS}${c.id}`
    let age = s.regs[node]?.[k]; const b = s.births[node], g = s.gaps[node]?.[k], cb = s.births[`c${NS}t${NS}${c.id}`]
    if (b && s.rnamed[node]?.includes(c.id) && newer(b, age)) age = b
    if (g && newer(g, age)) age = g
    if (cb && !(age && newer(age, cb))) age = cb
    out.push(`${c.id}: ${l.map((_, i) => at(i)).join()}${ages && l.includes(ROW) ? ` @${age ?? 0}` : ''}`)
  }
  return out.join(' | ')
}

/** does it, if there is something to do it to */
function act(w: any, a: string, n: { x: number }): boolean {
  const t = table(w), here = rids(w).includes(ROW), x = t.columns.find((c: any) => c.id[0] === 'x')
  if (a === 'U') return w.did > 0 && (w.did--, w.store.undo(), true)
  if (a === 'D' && here) w.commit({ op: 'deleteRows', sheet: 't', rids: [ROW] })
  else if (a === 'E' && here) w.commit({ op: 'setCells', sheet: 't', col: (x ?? t.columns.at(-1)).id, rids: [ROW], v: [`e${w.who}${++n.x}`] })
  else if (a === 'X' && !x) w.commit({ op: 'addColumn', sheet: 't', at: 0, column: { id: `x${w.who}`, name: `x${w.who}`, type: 'text' }, data: { enc: 'raw', v: rids(w).map((r) => `x${w.who}${r}`) } })
  else if (a === 'C' && t.columns.length > 2) w.commit({ op: 'removeColumn', sheet: 't', col: (x ?? t.columns.at(-1)).id })
  else return false
  w.did++
  return true
}

/** whose name is the greater one decides between two stamps of one number */
let first = 'p'
const chance = Math.random
const people = (): any[] => ['p', 'q'].map((who) => { let k = 0; Math.random = () => ((who === first ? 0.1 : 0.7) + (++k % 7) / 100); const w: any = new Win(copy(F)); Math.random = chance; w.who = who; w.did = 0; return w })
/** lives the acts; null when one of them cannot be done */
function live(name: string, ahead: string): any[] | null {
  const [A, B] = people(), n = { x: 0 }, sentTo = new Map([[A, 0], [B, 0]])
  if (ahead) (ahead === 'p' ? A : B).session.state.lamport += 10 // (has done other things before)
  const give = (from: any, to: any): void => { const l = own(from); to.session.applyRemote(copy(l.slice(sentTo.get(from)))); sentTo.set(from, l.length) }
  for (const part of name.split(/([=<>])/)) {
    if ('=<>'.includes(part)) { if (part !== '<') give(A, B); if (part !== '>') give(B, A); continue }
    const [a, b] = part.split('/')
    for (const [w, l] of [[A, a], [B, b]] as Array<[any, string]>) for (const c of l) if (!act(w, c, n)) { A.close(); B.close(); return null }
  }
  return [A, B]
}

/** every way to put two lists together that keeps the order of each */
function* orders<T>(a: T[], b: T[]): Iterable<T[]> {
  if (!a.length || !b.length) { yield [...a, ...b]; return }
  for (const r of orders(a.slice(1), b)) yield [a[0], ...r]
  for (const r of orders(a, b.slice(1))) yield [b[0], ...r]
}

let tried = 0, ways = 0, failures = 0
const wrong: string[] = [], kinds = new Map<string, number>()
function check(name: string, names = ACTS > 3 ? ['p', 'q'] : ['p']): void { if (turn++ % OF === PART - 1) for (const ahead of ['', 'p', 'q']) for (first of names) if (!one(name, ahead)) return }
function one(name: string, ahead: string): boolean {
  const two = live(name, ahead)
  if (!two) return false
  tried++
  const [A, B] = two, a = own(A), b = own(B)
  const file = [copy(A.file()), copy(B.file())], snap = [A, B].map((w) => copy(w.session.snapshot()))
  const all: Array<[string, any]> = []
  const fresh = (f: any = F): any => new Win(copy(f)), edits = (w: any, l: any[]): any => { for (const o of l) w.session.applyRemote([copy(o)]); return w }
  const merge = (w: any, i: number): any => { w.session.state.mergeSnapshot(w.doc, copy(snap[i]).doc, copy(snap[i]).state); return w }, take = (w: any, i: number): any => { const z = copy(snap[i]); w.session.applySnapshot(z.doc, z.state); return w }
  edits(A, b); edits(B, a)
  // (who brings a row back writes into it what another wrote meanwhile: that goes round too)
  const rest: any[] = [], had = new Map([[A, a.length], [B, b.length]])
  for (let more = true, r = 0; more && r < 6; r++) { more = false; for (const [x, y] of [[A, B], [B, A]]) { const l = own(x).slice(had.get(x)); if (l.length) { more = true; had.set(x, had.get(x)! + l.length); rest.push(...l); edits(y, l) } } }
  all.push(['the first', A], ['the second', B])
  let k = 0
  for (const l of orders(a, b)) { if (k++ >= 70) break; all.push([`edits ${l.map((o) => `${o.a === A.session.actor ? 'p' : 'q'}${o.s}`).join(' ')}`, edits(fresh(), l)]) }
  const once = (w: any, l: any[]): any => { w.session.applyRemote(copy(l)); return w }
  all.push(['edits of _ and _ in one go', once(fresh(), [...a, ...b])], ['edits of _ and _ in one go, the other first', once(fresh(), [...b, ...a])], ['edits in two goes', once(once(fresh(), a), b)], ['edits in two goes, the other first', once(once(fresh(), b), a)])
  all.push(['edits, twice', edits(edits(fresh(), [...a, ...b]), [...b, ...a])])
  for (const [x, y] of [[0, 1], [1, 0]]) {
    const l = [a, b][y], n = 'pq'[x], m = 'pq'[y]
    all.push([`state ${n}, then ${m}, merged`, merge(merge(fresh(), x), y)], [`state ${n}, then ${m}, merged twice`, merge(merge(merge(merge(fresh(), x), y), x), y)])
    all.push([`state ${n}, then ${m}, taken over`, take(take(fresh(), x), y)], [`state ${n}, then edits ${m}`, edits(merge(fresh(), x), l)], [`state ${n}, then edits ${m} in one go`, once(merge(fresh(), x), l)], [`the file of ${n}, then edits ${m} in one go`, once(fresh(file[x]), l)], [`edits ${m}, then state ${n}`, merge(edits(fresh(), l), x)])
    all.push([`the file of ${n}, then edits ${m}`, edits(fresh(file[x]), l)], [`the file of ${n}, then state ${m}`, merge(fresh(file[x]), y)], [`the file of ${n}, and that of ${m} merged`, (() => { const w = fresh(file[x]), o = fresh(file[y]), z = copy(o.session.snapshot()); w.session.state.mergeSnapshot(w.doc, z.doc, z.state); o.close(); return w })()])
  }
  // (what a file or a state left out is asked for, and given by anybody who has it)
  const asked = (): void => { for (const [, w] of all) for (const from of [A, B]) { const l = w.session.state.wants; if (l.length) w.session.receive(copy(from.session.state.give(l))) } }
  const same = (when: string, l: Array<[string, any]>): boolean => {
    const want = told(l[0][1])
    for (const [how, w] of l) {
      ways++
      const got = told(w)
      if (got === want || (when === 'at first' && w.session.state.wants.length)) continue // (it knows that something is missing, and has to have it in the end)
      failures++
      const kind = `${when}: ${how.replace(/^edits [pq]\d.*/, 'edits').replace(/\b[pq]\b/g, '_')}`
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1)
      if (kinds.get(kind)! <= 3) wrong.push(`${name}${ahead && ` (${ahead} ahead)`} [${first} first by name], ${when}, ${how}:\n        ${got}\n        ${want} (${l[0][0]})`)
      return false
    }
    return true
  }
  // twice: before what the two wrote on hearing each other is there, which may cover a difference, and after
  asked()
  if (same('at first', all.slice(2))) { for (const [, w] of all.slice(2)) edits(w, rest); asked(); same('in the end', all) }
  for (const [, w] of all) w.close()
  return true
}

function* words(n: number): Iterable<string> { yield ''; if (n) for (const c of 'DUEXC') for (const r of words(n - 1)) yield c + r }
const warn = console.warn; console.warn = () => {}
if (ONLY) check(ONLY, ['p', 'q'])
else {
  // the longer ones that were wrong once: a row put back twice, and a column that only one of the two knew
  for (const name of ['DU/XDU', 'DU/XEDU', 'XDU/DU', 'D/XDU>U/', 'D/XDU>/DU', 'DU/XDUDU', '/XE>DU/DU', 'X/=DU/EDU', 'DUDU/XDU', 'EC/DU>U/', 'D/XDU=U/']) check(name, ['p', 'q'])
  const by = (n: number): string[] => [...words(n)]
  // apart all the time
  const l = by(ACTS)
  for (const a of l) for (const b of l) if (a.length + b.length <= ACTS && (a.length > b.length || (a.length === b.length && a <= b)) && b) check(`${a}/${b}`)
  // …and with something heard in between
  const s = by(ACTS - 1)
  for (const a of s) for (const b of s) if (a.length + b.length && a.length + b.length < ACTS) for (const how of '=><') for (const c of s) for (const d of s) if (c.length + d.length && a.length + b.length + c.length + d.length <= ACTS && (how !== '>' || a) && (how !== '<' || b)) check(`${a}/${b}${how}${c}/${d}`)
}
console.warn = warn
for (const w of wrong) console.log(`  FAIL  ${w}`)
if (failures) console.log(`\n${[...kinds].map(([k, n]) => `  ${n} × ${k}`).join('\n')}`)
console.log(`\n${failures ? 'FAILED' : 'ok'}: ${tried} sequences of up to ${ACTS} acts, ${ways} copies: ${failures} sequences end apart`)
process.exit(failures ? 1 : 0)
