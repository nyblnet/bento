#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// THE AGE OF A VALUE IS THE SAME HOWEVER A COPY HEARD OF IT.
//
//   node scripts/test-dash-value-age.ts            (ACTS=3 takes half an hour in one process, 4 hours)
//   PART=2/4 …   every fourth of them, from the second
//   OF=link,bool      only the sequences of columns of these types
//   ONLY='DU/XEDU' node scripts/test-dash-value-age.ts
//
// Counted, not drawn: two people, one row of a dataset, and every short sequence of what they can do to it.
//   V edit the row's cell in the column whose type T changes (only where that is what is counted, below)
//   W …and writes there what a column of that type would not have so: `001` among numbers, a real number among texts
//   D delete the row   U undo   E edit the row's cell (in the new column, if there is one)   X add a column
//   K make a column of numbers (or money, …) links to records, or plain again: only where that is what is counted, below
//   C take a column out   T make a column of numbers text, or numbers again   I put the row in, as the first act of the one: then nobody else has heard of it
// `AB/CD` are the acts of the one and of the other, apart; `=`, `>` and `<` between two such pairs: both, the second, the
// first hears what the other did. Each also with the clock of the one or the other ahead, and with either name the greater. Then a third takes it all in: by edits in every order that keeps each person's own, by the
// states of both, by both in turn, once and twice, and with their files. Everybody has to show the same, and to hold every
// value to be of the same age: the newest of its edits and of the inserts of its row that named its column (`bornAgain`).

import { Win, copy, sharedBook } from './lib/dash-live-room.ts'
import { Ages } from './lib/dash-ages.ts'
import { Typed, later } from './lib/dash-typed.ts'
const { kindPatches, gateKindWrites } = await import('../dash/src/kinds.ts') as any
const { linkCells } = await import('../dash/src/links.ts') as any
const { setColumnType } = await import('../dash/src/store.ts') as any, { readAs } = await import('../dash/src/cellprops.ts') as any

const ACTS = Number(process.env.ACTS ?? 2), ONLY = process.env.ONLY, [PART, OF] = (process.env.PART ?? '1/1').split('/').map(Number)
// (all of it: in four parts side by side)
if (!ONLY && !process.env.PART) {
  const { spawn } = await import('node:child_process')
  const ends = await Promise.all([1, 2, 3, 4].map((k) => new Promise<{ code: number | null; out: string }>((done) => {
    const c = spawn(process.execPath, [...process.execArgv, process.argv[1]], { env: { ...process.env, PART: `${k}/4` }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''
    for (const x of [c.stdout, c.stderr]) x.on('data', (d) => { out += d })
    c.on('close', (code) => done({ code, out }))
  })))
  for (const { out } of ends) process.stdout.write(out.trim() + '\n')
  const bad = ends.filter(({ code }) => code !== 0).length
  console.log(`${bad ? 'FAILED' : 'ok'}: ${4 - bad} of 4 parts`)
  process.exit(bad ? 1 : 0)
}
let turn = 0
const F: any = await sharedBook(), NS = '\u001f', ROW = 2, node = `r${NS}t${NS}${ROW}`
F.sheets = F.sheets.filter((s: any) => s.id === 't')
/** …the same without the row, for `I` */
const BARE = copy(F)
{ const t = BARE.sheets[0]; t.rids = [[1, 1], [3, 2]]; for (const d of Object.values(t.data) as any[]) (d.idx ?? d.v).splice(1, 1) }
/** What each type keeps in the file, and how somebody writes such a thing while the column is text. `bool:…` begins with the
 *  column of that type, `~bool:…` with the same column as text. */
const TYPES: Record<string, { v: unknown[]; put: unknown; says: string; is: unknown }> = {
  number: { v: [1, 2, 3, 4], put: 9, says: '1,200.5', is: 1200.5 },
  money: { v: [5, 2.5, 3, 4], put: 9.99, says: '$7.50', is: 7.5 },
  percent: { v: [0.12, 0.5, 1, 0.07], put: 0.33, says: '12.5%', is: 0.125 },
  bool: { v: [true, false, true, false], put: true, says: 'no', is: false },
  date: { v: ['2024-03-01', '2024-03-02', '2024-12-31', '2025-01-01'], put: '2024-06-07', says: '2024-05-06', is: '2024-05-06' },
  multi: { v: [['Kim'], ['Kim', 'Bo'], ['Al'], ['Bo']], put: ['Al'], says: 'Al, Bo', is: 'Al, Bo' },
  link: { v: [[1], [1, 2], [3], [2]], put: [3], says: 'Al, Bo', is: 'Al, Bo' },
  enum: { v: ['1', 'true', '2024-01-02', 'No'], put: '7', says: 'yes', is: 'yes' },
}
/** …and two that are no type but a kind of text: T changes it as the menu does, and what somebody writes goes through the same gate as in the app */
const KINDS = ['multi', 'link'], PEOPLE = ['', 'Kim', 'Bo', 'Al'], asWords = (v: any): string => v.map((x: any) => (typeof x === 'number' ? PEOPLE[x] : x)).join(', ')
const Z = { id: 'z', name: 'Z', kind: 'table', rids: [[1, 3]], nextRid: 4, steps: [], columns: [{ id: 'n', name: 'N', type: 'text' }], data: { n: { enc: 'raw', v: PEOPLE.slice(1) } } }
const ODD: Record<string, unknown> = { number: '001', money: '$3', percent: '5%', bool: 'yes', date: '31/12/2024' }
let type = 'number', asText = false, odd = false, listed = false, guessed = false
function based(l: any): any {
  if (type === 'number' && !asText && !listed && !guessed) return l
  const f = copy(l), t = f.sheets[0], v = TYPES[type].v.filter((_, i) => t.rids.length === 1 || i !== 1)
  if (KINDS.includes(type)) {
    f.sheets.push(copy(Z))
    if (!asText) Object.assign(t.columns[1], { kind: type }, type === 'link' ? { to: 'z' } : { options: PEOPLE.slice(1) })
    t.columns[1].type = 'text'
    t.data.b = asText ? { enc: 'dict', dict: v.map(asWords), idx: v.map((_, i) => i) } : { enc: 'raw', v }
    return f
  }
  if (listed) f.sheets.push(copy(Z))
  t.columns[1].type = asText ? 'text' : type
  if (guessed) t.columns[1].seen = t.columns[1].type
  t.data.b = { enc: 'raw', v: asText ? v.map(String) : v }
  return f
}
const typeOf = (t: any, c: string): string => { const x = t.columns.find((x: any) => x.id === c); return x?.kind ?? x?.type }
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
    out.push(`${c.id}: ${l.map((_, i) => at(i)).map((x) => (typeof x === 'number' ? x : x === null ? '' : `'${x}`)).join()}${ages && l.includes(ROW) ? ` @${age ?? 0}` : ''}`)
  }
  return out.join(' | ')
}

/** does it, if there is something to do it to */
function act(w: any, a: string, n: { x: number }): boolean {
  const t = table(w), here = rids(w).includes(ROW), x = t.columns.find((c: any) => c.id[0] === 'x')
  if (a === 'U') return w.did > 0 && (w.did--, w.store.undo(), true)
  if (a === 'D' && here) w.commit({ op: 'deleteRows', sheet: 't', rids: [ROW] })
  else if (a === 'I' && !here && !w.did) { const at = Object.fromEntries(t.columns.map((c: any) => [c.id, [c.id !== 'b' ? `i${c.id}` : typeOf(t, 'b') === 'text' ? KINDS.includes(type) ? asWords(TYPES[type].put) : String(TYPES[type].put) : TYPES[type].put]])); w.commit({ op: 'insertRows', sheet: 't', rids: [ROW], at: [1], values: at }) }
  else if (a === 'W' && here && !KINDS.includes(type) && typeOf(t, 'b')) { w.commit({ op: 'setCells', sheet: 't', col: 'b', rids: [ROW], v: [typeOf(t, 'b') === 'text' || type === 'enum' ? 1 : ODD[type]] }) }
  else if (here && (a === 'V' ? typeOf(t, 'b') : a === 'E' && !x && t.columns.at(-1).id === 'b')) w.store.commit(gateKindWrites(w.doc, [{ op: 'setCells', sheet: 't', col: 'b', rids: [ROW], v: [typeOf(t, 'b') === 'text' || (listed && typeOf(t, 'b') === 'link') ? TYPES[type].says : TYPES[type].is] }]))
  else if (a === 'E' && here) w.commit({ op: 'setCells', sheet: 't', col: (x ?? t.columns.at(-1)).id, rids: [ROW], v: [`e${w.who}${++n.x}`] })
  else if (a === 'X' && !x) w.commit({ op: 'addColumn', sheet: 't', at: 0, column: { id: `x${w.who}`, name: `x${w.who}`, type: 'text' }, data: { enc: 'raw', v: rids(w).map((r) => `x${w.who}${r}`) } })
  else if (a === 'T' && KINDS.includes(type) && typeOf(t, 'b')) w.store.commit(kindPatches(w.doc, t, t.columns.find((c: any) => c.id === 'b'), typeOf(t, 'b') === 'text' ? type : null, { to: 'z' }))
  else if (a === 'K' && listed && typeOf(t, 'b')) w.store.commit(kindPatches(w.doc, t, t.columns.find((c: any) => c.id === 'b'), typeOf(t, 'b') === 'link' ? null : 'link', { to: 'z' }))
  else if (a === 'T' && listed && typeOf(t, 'b') === 'link') return false
  // (`G`: the same column, whose type dash took from its values: another type of numbers, and back and forth by the menu's own function)
  else if ((a === 'G' || a === 'T') && guessed && typeOf(t, 'b')) { const is = typeOf(t, 'b'); if (!setColumnType(w.store, 't', 'b', a === 'G' ? (is === 'money' ? 'number' : 'money') : is === 'text' ? type : 'text', () => {}, readAs)) return false }
  else if (a === 'T' && t.columns.some((c: any) => c.id === 'b')) { try { w.commit({ op: 'setColumn', sheet: 't', col: 'b', patch: { type: typeOf(t, 'b') === 'text' ? type : 'text' } }) } catch { return false } } // (refused: something in it cannot be read so)
  else if (a === 'C' && t.columns.length > 2) w.commit({ op: 'removeColumn', sheet: 't', col: (x ?? t.columns.at(-1)).id })
  else return false
  w.did++
  return true
}

const ages = new Ages(), typed = new Typed()
/** whose name is the greater one decides between two stamps of one number */
let first = 'p'
const chance = Math.random
const people = (base: any): any[] => ['p', 'q'].map((who) => { let k = 0; Math.random = () => ((who === first ? 0.1 : 0.7) + (++k % 7) / 100); const w: any = new Win(copy(base)); Math.random = chance; w.who = who; w.did = 0; typed.watch(w); return w })
/** Every value of the column is as its type keeps it: no 'true' among checkboxes, no '0.12' among percents. */
function asKept(w: any): string | null {
  const t = table(w), as = typeOf(t, 'b'), d = t.data.b
  if (!as || (listed && as === 'link')) return null
  if (KINDS.includes(type)) {
    const l = linkCells && type === 'link' && as === 'link' ? linkCells(w.doc, t, t.columns.find((c: any) => c.id === 'b')) : rids(w).map((_, i) => (d.enc === 'dict' ? d.dict[d.idx[i]] : d.v?.[i]) ?? null)
    const no = l.find((v: any) => v !== null && (as === 'link' ? v.text : (Array.isArray(v) ? v : String(v).split(', ')).some((x: any) => !PEOPLE.includes(x))))
    return no === undefined ? null : `${JSON.stringify(no)} in a column of the kind ${as}`
  }
  const good = (v: unknown): boolean => v === null || typeof v === (as === 'bool' ? 'boolean' : ['number', 'money', 'percent'].includes(as) ? 'number' : 'string') && (as !== 'date' || /^\d{4}-\d\d-\d\d$/.test(v as string))
  const bad = rids(w).map((_, i) => (d.enc === 'dict' ? d.dict[d.idx[i]] : d.v?.[i]) ?? null).find((v) => !good(v) && !(odd && (v === 1 || v === '1' || v === ODD[type])))
  return bad === undefined ? null : `${JSON.stringify(bad)} in a column of the type ${as}`
}
/** lives the acts; null when one of them cannot be done */
function live(name: string, ahead: string): any[] | null {
  const [A, B] = people(based(name[0] === 'I' ? BARE : F)), n = { x: 0 }, sentTo = new Map([[A, 0], [B, 0]])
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

const label = (): string => (type === 'number' && !asText ? '' : `${asText ? '~' : ''}${type}:`)
let tried = 0, ways = 0, failures = 0
const wrong: string[] = [], kinds = new Map<string, number>()
function check(name: string, names = ['p', 'q']): void {
  if (name[0] !== 'I' && !ONLY && name.replace(/[^A-Z]/g, '').length < ACTS) check(`I${name}`, names)
  if (turn++ % OF === PART - 1) for (const ahead of ['', 'p', 'q']) for (first of names) { atOnce = again = false; if (!one(name, ahead)) return; if (again) { atOnce = true; one(name, ahead) } } }
/** WHAT LEAVES A WINDOW says of a value no type but the one it was written by. Nothing here is typed that its column would have otherwise (but for `W`), so no edit has a type to say. */
const falseNote = (l: any[]): string => { const o = l.find((x) => x.in); return o ? `an edit says of ${JSON.stringify(o.v ?? o.vals)} that it is of the type ${JSON.stringify(o.in)}` : '' }
/** …and what is sent again is the value of the edit that it is sent for, and says of it what that said. (An age of 0 names no edit: it is of the file, or was handed back without a time.)
 *  KEEP THIS, also when it looks as if nothing could break it: on 2026-12-29 it was nearly left out, as the first exchange of two people never does. It is the next one, after
 *  somebody has heard a type and its undo, that sent a typed `1,200.5` on as `1200.5`. */
function notAsSaid(l: any[]): string {
  const first = new Map<string, Set<string>>(), aged = (o: any): string[] => (o.from ?? []).flatMap(([n, x, who]: any) => Array.from({ length: n }, () => `${x} ${who}`)), each = (o: any, f: (at: string, says: string, i: number) => void): void => { if (o.op === 'cell') o.rids.forEach((rid: number, i: number) => f(`${o.sh} ${o.col} ${rid}`, `${JSON.stringify(o.v[i] === null || Array.isArray(o.v[i]) ? o.v[i] : String(o.v[i]))} ${o.in?.[o.col] ?? ''}`, i)) }
  for (const o of l) if (!o.re) { const from = aged(o); each(o, (at, says, i) => { for (const x of [`${o.l} ${o.a}`, from[i]]) first.set(`${at} ${x}`, (first.get(`${at} ${x}`) ?? new Set()).add(says)) }) } // (a change of type writes a value as its column has it then, and that is as old as it was)
  let no = ''
  for (const o of l) if (o.re) { const from = aged(o); each(o, (at, says, i) => { const was = first.get(`${at} ${from[i]}`); if (!no && !from[i]?.startsWith('0 ') && was && !was.has(says)) no = `${at} is sent again as ${says}, and was written as ${[...was].join(' or ')}` }) }
  return no
}
/** The two hear each other act by act, and what they write on that goes round edit by edit. Then, if there was any of that (`again`), once more as after a
 *  time apart: all that the one has goes to the other, who sends back all of its own with what it wrote on hearing that, and so on */
let atOnce = false, again = false
/** copies that wrote again what the person of their file had typed */
let wrote = 0
function one(name: string, ahead: string): boolean {
  ages.forget(); typed.forget(); odd = name.includes('W'); listed = name.includes('K'); guessed = name.includes('G'); typed.begins(based(name[0] === 'I' ? BARE : F))
  const two = live(name, ahead)
  if (!two) return false
  tried++
  if (process.env.APART !== '0') later(10) // (they were apart for a while)
  const [A, B] = two, a = own(A), b = own(B)
  const file = [copy(A.file()), copy(B.file())], snap = [A, B].map((w) => copy(w.session.snapshot()))
  const all: Array<[string, any]> = []
  let broke = odd ? '' : falseNote([...a, ...b])
  const look = (w: any, on: string): void => { const x = broke ? null : ages.wrong(w); if (x) broke = `after ${on}: ${x}` }
  const base = based(name[0] === 'I' ? BARE : F), fresh = (f: any = base): any => new Win(copy(f)), edits = (w: any, l: any[]): any => { for (const o of l) { w.session.applyRemote([copy(o)]); look(w, 'an edit') } return w }
  const merge = (w: any, i: number): any => { w.session.state.mergeSnapshot(w.doc, copy(snap[i]).doc, copy(snap[i]).state); look(w, 'a state') ; return w }, take = (w: any, i: number): any => { const z = copy(snap[i]); w.session.applySnapshot(z.doc, z.state); look(w, 'a state taken over'); return w }
  // (a column and its values are two edits and come together, as they were sent)
  const acts = (l: any[]): any[][] => l.reduce((o: any[][], x) => (x.op === 'cell' && o.at(-1)?.at(-1)?.op === 'ins' ? o.at(-1)!.push(x) : o.push([x]), o), [])
  if (!atOnce) for (const x of acts(b)) { A.session.applyRemote(copy(x)); look(A, 'an act of the other') }
  if (!atOnce) for (const x of acts(a)) { B.session.applyRemote(copy(x)); look(B, 'an act of the other') }
  // (as each of them is then, when the other never hears of it)
  const texts = (w: any, on: string): void => { const x = broke ? null : asKept(w); if (x) broke = `${on}: ${x}` }
  for (const w of [A, B]) texts(w, `${w.who} has heard the other`)
  const left = atOnce ? [] : [A, B].map((w, i) => ({ told: told(w), more: own(w).slice([a, b][i].length), asks: w.session.state.wants.length }))
  // (who brings a row back writes into it what another wrote meanwhile: that goes round too)
  const rest: any[] = [], had = new Map([[A, atOnce ? 0 : a.length], [B, atOnce ? 0 : b.length]])
  for (let more = true, r = 0; more && r < 6; r++) { more = false; for (const [x, y] of [[A, B], [B, A]]) { const l = own(x).slice(had.get(x)); if (l.length) { more = true; had.set(x, had.get(x)! + l.length); rest.push(...l.filter((o) => o.s > ((x === A ? a : b).at(-1)?.s ?? 0))); if (atOnce) { y.session.applyRemote(copy(l)); look(y, 'what the other wrote on hearing it') } else edits(y, l) } } }
  again = rest.length > 0
  broke ||= (odd ? '' : falseNote(rest)) || notAsSaid([...own(A), ...own(B)])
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
  const asked = (): void => { for (const [, w] of all) for (const from of [A, B]) { const l = w.session.state.wants; if (l.length) w.session.receive(copy(from.session.state.give(l))); look(w, 'an answer') } }
  const same = (when: string, l: Array<[string, any]>): boolean => {
    const want = told(l[0][1])
    for (const [how, w] of l) {
      ways++
      const got = told(w)
      if (got === want || (when === 'at first' && w.session.state.wants.length)) continue // (it knows that something is missing, and has to have it in the end)
      // (Opened from the file of who typed, and it has written that again itself, which nobody here hears of: nothing that was typed may be lost in it, and in the end it shows the same as the others)
      if (own(w).length && !typed.lost(w).length && (when === 'at first' || told(w, false) === told(l[0][1], false))) { wrote++; continue }
      failures++
      const kind = `${when}: ${how.replace(/^edits [pq]\d.*/, 'edits').replace(/\b[pq]\b/g, '_')}`
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1)
      if (kinds.get(kind)! <= 3) wrong.push(`${label()}${name}${ahead && ` (${ahead} ahead)`} [${first} first by name], ${when}, ${how}:\n        ${got}\n        ${want} (${l[0][0]})`)
      return false
    }
    return true
  }
  // one of them has heard the other, and closes: whoever comes has what that one shows
  for (const [i, x] of left.entries()) if (!x.asks) {
    const w = once(fresh(), [...a, ...b, ...x.more]), v = edits(fresh(file[1 - i]), [...[a, b][i], ...x.more])
    for (const from of [A, B]) { const l = v.session.state.wants; if (l.length) v.session.receive(copy(from.session.state.give(l))) }
    for (const [how, z] of [['edits', w], ['edits one by one', edits(fresh(), [...a, ...b, ...x.more])], ['edits, and that one’s echo by itself', once(once(fresh(), [...a, ...b]), x.more)], ['the file of the other, then edits', v]] as Array<[string, any]>) {
      ways++
      const got = told(z), kind = `when _ has closed: ${how}`
      if (z === v && got !== x.told && own(v).length && !typed.lost(v).length) { // (…and whoever hears what it wrote shows the same as it)
        const y = once(fresh(), [...a, ...b, ...x.more, ...own(v)]); if (told(y, false) === told(v, false)) { wrote++; y.close(); z.close(); continue } y.close()
      }
      if (got !== x.told && !z.session.state.wants.length) { failures++; kinds.set(kind, (kinds.get(kind) ?? 0) + 1); if (kinds.get(kind)! <= 3) wrong.push(`${label()}${name}${ahead && ` (${ahead} ahead)`} [${first} first by name], when ${'pq'[1 - i]} has closed, ${how}:\n        ${got}\n        ${x.told} (${'pq'[i]})`) }
      z.close()
    }
  }
  // twice: before what the two wrote on hearing each other is there, which may cover a difference, and after
  // …and one who hears it from somebody who had to ask as well, before that one has it and after: a value goes on with its age
  const others = all.slice(2).filter(([how]) => how.includes('file') || how.includes('state')).map(([, w]) => w), poor = others.filter((w) => w.session.state.wants.length).slice(0, 2)
  const before = poor.map((w) => copy(w.session.snapshot()))
  asked()
  const after = poor.map((w) => copy(w.session.snapshot()))
  for (const i of [0, 1]) for (const [k, z] of before.entries()) {
    const w = fresh(file[i])
    for (const x of [z, ...after]) { w.session.state.mergeSnapshot(w.doc, copy(x).doc, copy(x).state); look(w, 'a state at second hand') }
    all.push([`the file of ${'pq'[i]}, then what a third had before and after (${k + 1})`, w])
  }
  asked()
  if (same('at first', all.slice(2))) { for (const [, w] of all.slice(2)) edits(w, rest); asked(); same('in the end', all); for (const [how, w] of all) texts(w, how) }
  // what was typed last stands, for the two of them
  const lost = [...new Set([A, B].flatMap((w) => typed.lost(w)))]
  if (lost.length) { failures++; const why = 'what was typed last is not there'; kinds.set(why, (kinds.get(why) ?? 0) + 1); if (kinds.get(why)! <= (Number(process.env.SHOWN) || 6)) wrong.push(`${label()}${name}${ahead && ` (${ahead} ahead)`} [${first} first by name]${atOnce ? ' heard at once' : ''}: ${lost.join('; ')}`) }
  if (broke) { failures++; kinds.set('an age without its value', (kinds.get('an age without its value') ?? 0) + 1); if (kinds.get('an age without its value')! <= 6) wrong.push(`${label()}${name}${ahead && ` (${ahead} ahead)`} [${first} first by name], ${broke}`) }
  for (const [, w] of all) w.close()
  return true
}

function* words(n: number, of: string): Iterable<string> { yield ''; if (n) for (const c of of) for (const r of words(n - 1, of)) yield c + r }
const warn = console.warn; console.warn = () => {}
/** every sequence of so many of these acts */
function count(n: number, of: string): void {
  const by = (k: number): string[] => [...words(k, of)]
  // apart all the time
  const l = by(n)
  for (const a of l) for (const b of l) if (a.length + b.length <= n && b) { if (a.length > b.length || (a.length === b.length && a <= b)) check(`${a}/${b}`); else if (a.length + b.length < n) check(`I${a}/${b}`) }
  // …and with something heard in between
  const s = by(n - 1)
  for (const a of s) for (const b of s) if (a.length + b.length && a.length + b.length < n) for (const how of '=><') for (const c of s) for (const d of s) if (c.length + d.length && a.length + b.length + c.length + d.length <= n && (how !== '>' || a) && (how !== '<' || b)) check(`${a}/${b}${how}${c}/${d}`)
}
if (process.env.LETTERS) for (const l of process.env.LETTERS.split(',')) count(ACTS, l)
else if (ONLY) { const m = ONLY.match(/^(?:(~?)(\w+):)?(.*)$/)!; asText = !!m[1]; type = m[2] ?? 'number'; check(m[3], ['p', 'q']) }
else {
  // the longer ones that were wrong once: a row put back twice, and a column that only one of the two knew
  for (const name of ['DU/XDU', 'DU/XEDU', 'XDU/DU', 'D/XDU>U/', 'D/XDU>/DU', 'DU/XDUDU', '/XE>DU/DU', 'X/=DU/EDU', 'DUDU/XDU', 'EC/DU>U/', 'D/XDU=U/', 'DU/C=/U', 'DU/C</U', 'I/C=/U', 'I/CU', 'IDU/C=/U', 'IE/C=/U', 'D/T>U/U', '/T>DU/U', 'D/>U/TU', 'I/T=/U', 'TU/TU', 'T/TU>U/', 'TU/T</U', 'TU/K</U', 'KU/T</U', 'TU/KU', 'K/TU>U/', 'KU/K=/U']) check(name, ['p', 'q'])
  if (!process.env.OF) { count(ACTS, 'DUEXCT'); if (ACTS > 2) count(ACTS, 'TKUV') }
  // …and a column of each type made text and back, or text made one and back, while the other writes into it, or its row comes back
  for (type of process.env.OF?.split(',') ?? Object.keys(TYPES)) for (asText of [false, true]) {
    for (const name of ['D/T>U/U', '/T>DU/U', 'D/>U/TU', 'I/T=/U', 'V/T=/U', 'V/T', 'VU/T=/U', '/T=V/U', '/T=VDU/U', 'DU/T=/U', '/TT=DU/U', 'V/TU', 'TV/T=U/U', 'T/T=V/U', 'WCU/', 'W/CU', 'WC/=U/', 'W/T=/U', 'W/TU', 'WDU/T', 'WD/T>U/U', 'WT/=U/', 'W/T>/TU', 'WC/T>U/U']) check(name, ['p', 'q'])
    if (!KINDS.includes(type) && type !== 'enum' && !asText) for (const name of ['TU/K</U', 'KU/T</U', 'TU/K>/U', 'KU/KU', 'VK/=U/', 'KU/K=/U', 'WKU/K=/U', 'W/=KU/K=/U']) check(name, ['p', 'q'])
    if (['number', 'money', 'percent'].includes(type) && !asText) for (const name of ['G/>/T<U/', 'G/T=U/', 'G/=/T=U/U', '/T=G/=/U', 'G/>/TU<U/', 'GD/>/T<UU/', 'G/>/VT<U/']) check(name, ['p', 'q'])
    if (['number', 'percent'].includes(type) && !asText) { count(2, 'GT'); if (ACTS > 2) count(3, 'GTU') }
    if (ACTS > 2) for (const l of KINDS.includes(type) ? ['DUVT'] : ['DUVT', 'CUWT']) count(Math.min(ACTS, 3), l) // (four of these for each type would take days)
  }
}
if (!ONLY && !process.env.OF && !process.env.LETTERS && PART === 1) {
  // two records of one name, and one that gets another name meanwhile: the records count while the column is a link, the name its author saw when it is none
  type = 'link'; asText = false; first = 'q' // (the greater name is the one who picks)
  const F2 = based(F); F2.sheets.find((s: any) => s.id === 'z').data.n.v[2] = 'Bo'
  const two = (then: (A: any, B: any) => void): any[] => { const [A, B] = people(F2); then(A, B); for (let i = 0; i < 2; i++) { const x = own(A), y = own(B); A.session.applyRemote(copy(y)); B.session.applyRemote(copy(x)) } const a = own(A), b = own(B), C = new Win(copy(F2)); C.session.applyRemote(copy([...b, ...a])); const l = [A, B, C].map((w) => { const t = table(w), c = t.columns.find((x: any) => x.id === 'b'); return JSON.stringify([linkCells(w.doc, t, c)[1], (table(w).data.b.v ?? [])[1]]) }); for (const w of [A, B, C]) w.close(); return l }
  const pick = (w: any, v: any): void => w.commit({ op: 'setCells', sheet: 't', col: 'b', rids: [2], v: [v] }), turn_ = (w: any): void => w.store.commit(kindPatches(w.doc, table(w), table(w).columns.find((c: any) => c.id === 'b'), null)), call = (w: any, v: string): void => w.commit({ op: 'setCells', sheet: 'z', col: 'n', rids: [3], v: [v] })
  const is = (what: string, l: any[], want: string): void => { tried++; if (l.some((x) => x !== want)) { failures++; wrong.push(`${what}: ${l.join(' ')}, not ${want}`) } }
  is('the second of two records called Bo is picked while the other renames it', two((A, B) => { pick(A, [3]); call(B, 'Cy') }), '[{"rids":[3]},[3]]')
  // two change the type of one column at once, and the one of them changes no value by it
  for (const who of ['p', 'q']) {
    first = who; type = 'number'
    const F3 = based(F), [A, B] = people(F3), C = new Win(copy(F3)), to = (w: any, x: string): void => w.commit({ op: 'setColumn', sheet: 't', col: 'b', patch: { type: x } })
    to(A, 'text'); to(B, 'money'); B.commit({ op: 'setTitle', title: 'x' }); const a = own(A), b = own(B)
    A.session.applyRemote(copy(b)); B.session.applyRemote(copy(a)); C.session.applyRemote(copy(a)); C.session.applyRemote(copy(b))
    const l = [A, B, C].map((w) => { const t = table(w), x = t.columns.find((c: any) => c.id === 'b').type; return `${t.data.b.v ? JSON.stringify(t.data.b.v) === (x === 'text' ? '["1","2","3","4"]' : '[1,2,3,4]') : x === 'text'} ${x}` })
    is(`one makes a column text while the other makes it money (${who} first by name)`, l.map((x) => (x === l[0] ? x.split(' ')[0] : `${x}, not as ${l[0]}`)), 'true')
    for (const w of [A, B, C]) w.close()
    type = 'link'; first = 'q'
  }
  // …each of what 94,000 lives found (2026-12-28), by itself. `all`: two people, what they do apart, and a third who hears it all, or takes over a state
  const all = (f: any, one: (w: any) => void, other: (w: any) => void, look: (w: any) => unknown): string[] => {
    const [A, B] = people(f); one(A); other(B); let a = own(A), b = own(B); A.session.applyRemote(copy(b)); B.session.applyRemote(copy(a))
    // (and what each of them writes on hearing the other)
    for (let i = 0; i < 2; i++) { a = own(A); b = own(B); A.session.applyRemote(copy(b)); B.session.applyRemote(copy(a)) }
    a = own(A); b = own(B)
    const C = new Win(copy(f)), D = new Win(copy(f)), E: any = new Win(A.file()); C.session.applyRemote(copy([...b, ...a])); for (const w of [B, A]) { const z = copy(w.session.snapshot()); D.session.applySnapshot(z.doc, z.state) }
    const l = [A, B, C, D, E].map((w) => JSON.stringify(look(w))); for (const w of [A, B, C, D, E]) w.close(); return l
  }
  const cell = (w: any): unknown => { const t = table(w), d = t.data.b; return (d.enc === 'dict' ? d.dict[d.idx[1]] : d.v[1]) ?? null }, put = (w: any, v: unknown): void => w.commit({ op: 'setCells', sheet: 't', col: 'b', rids: [2], v: [v] })
  const kind = (w: any, k: string | null): void => w.store.commit(kindPatches(w.doc, table(w), table(w).columns.find((c: any) => c.id === 'b'), k, { to: 'z' })), typed = (w: any, x: string): void => w.commit({ op: 'setColumn', sheet: 't', col: 'b', patch: { type: x } })
  const base = (t: string, text = false): any => { type = t; asText = text; const f = based(F); type = 'link'; asText = false; if (!f.sheets.some((x: any) => x.id === 'z')) f.sheets.push(copy(Z)); return f }
  first = 'q'
  // (typed into a column of dates it stays as it is written, for it is read by the reader's own order of day and month; numbers never do)
  is('31/12/2024 in a column of dates that is made a link, and that is undone', all(base('date'), (w) => { put(w, '31/12/2024'); w.did = 1; kind(w, 'link'); w.store.undo() }, () => {}, cell), '"31/12/2024"')
  is('the choice “no” while the other makes the list checkboxes', all(base('multi', true), (w) => { kind(w, 'multi'); put(w, ['no']); kind(w, null); w.store.undo() }, () => {}, cell), '["no"]')
  { const f = base('bool'), [A, B] = people(f); kind(A, 'multi'); put(A, ['no']); A.session.state.lamport = 9; typed(B, 'text'); B.session.state.lamport += 20; typed(B, 'bool'); const C: any = new Win(copy(f)); C.session.applyRemote(copy(own(B))); C.session.state.lamport += 1
    const op = { ...copy(own(A).at(-1)), l: C.session.state.lamport + 30 }; C.session.state.apply(C.doc, [...own(A).slice(0, -1).map(copy), op]); C.doc.sheets[0].columns[1].kind === undefined && is('a choice “no” is unchecked, not empty, among checkboxes', [JSON.stringify(cell(C))], 'false'); for (const w of [A, B, C]) w.close() }
  is('a link to the second record, in a column that is stored as a dictionary', all(base('link', true), (w) => { kind(w, 'link'); put(w, [2]) }, () => {}, (w) => linkCells(w.doc, table(w), table(w).columns.find((c: any) => c.id === 'b'))[1]), '{"rids":[2]}')
  // a record that is deleted has no name, for everybody and for good; what stood in the column as text already is text
  const less = (w: any): void => w.commit({ op: 'deleteRows', sheet: 'z', rids: [1] })
  is('a link whose one record is deleted, while the other makes the column plain', all(F2, (w) => { pick(w, [3, 1]); less(w) }, (w) => kind(w, null), cell), '"Bo"')
  is('…and is put back by an undo', all(F2, (w) => { pick(w, [3, 1]); less(w); w.store.undo() }, (w) => kind(w, null), cell), '"Bo"')
  is('…and deleted by the other, who made the column plain before', all(F2, () => {}, (w) => { kind(w, null); less(w) }, cell), '"Kim, Bo"')
  // an undo that cannot be says what stands: the colleague's type, and what they typed under it
  { type = 'number'; const [A, B] = people(based(F)); type = 'link'; const told: string[] = []; A.session.onRefused = (x: any) => told.push(`${x?.column} ${x?.type}`); typed(A, 'number'); B.session.state.lamport = 5; typed(B, 'text'); put(B, 'ten'); A.session.applyRemote(copy(own(B)))
    A.store.undo(); is('the type that a column has is chosen again, while a colleague makes the column text and types a word in it: undoing that is refused, says which type stands, and changes nothing', [`${told.join()} | ${table(A).columns[1].type} ${JSON.stringify(cell(A))}`], `${table(A).columns[1].name} text | text "ten"`); A.close(); B.close() }
  // (an edit that nobody has got yet is in the file as it was made; the name of a record of a deleted table is not even there; a room’s random keys may spell a name)
  for (const [what, gone, of] of [['record', { op: 'deleteRows', sheet: 'z', rids: [1] }, (f: any) => f.collab.sync.asTyped], ['table', { op: 'setSheet', id: 'z' }, (f: any) => ({ ...f, collab: f.collab.sync })]] as Array<[string, any, (f: any) => any]>) {
    const [A] = people(F2); pick(A, [3, 1])
    const had = JSON.stringify(of(A.file())).includes('Kim'); A.commit(gone)
    is(`the name of a record is in no file once the ${what} is deleted`, [`${had} ${JSON.stringify(of(A.file()) ?? '').includes('Kim')}`], 'true false'); A.close()
  }
  is('…and while the other makes the column plain and renames it', two((A, B) => { pick(A, [3, 1]); turn_(B); call(B, 'Cy') }).map((x) => JSON.stringify(JSON.parse(x)[1])), '"Bo, Kim"')
}
console.warn = warn
for (const w of wrong) console.log(`  FAIL  ${w}`)
if (failures) console.log(`\n${[...kinds].map(([k, n]) => `  ${n} × ${k}`).join('\n')}`)
console.log(`\n${failures ? 'FAILED' : 'ok'}: ${tried} sequences of up to ${ACTS} acts, ${ways} copies: ${failures} sequences end apart (${wrote} copies wrote again what the person of their file had typed)`)
process.exit(failures ? 1 : 0)
