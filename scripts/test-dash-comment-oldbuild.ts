#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Comment threads with an OLDER dash in the room.
//
//   node scripts/test-dash-comment-oldbuild.ts     (SEEDS=400 for a deeper run)
//
// THE QUESTION. A build from before thread parts speaks sync version 2; this one
// speaks 4 (crdt.ts SYNC_V). In one room the two must ignore each other's live
// frames and snapshots, both ways; a file the old build saved must open with its
// threads intact and rejoin as a fresh copy; and the up-to-date copies must
// always agree. At version 2 they did not: the old build's file kept the part
// registers without their values, and 114 of 300 random rooms split for good.
//
// The engine-level rows (a whole list reaching `apply`) stay although the old
// build's frames no longer get that far: a whole list is still a legal patch
// (`setSheetProps {comments}`, window.bento.commit), and what it may not do to a
// thread's parts is the same.
//
// THE OLD BUILD IS THE REAL ONE: `git archive` of dash/src and kernel/src at
// main as this change branched from it, imported by Node — its factories, its
// store, its engine. A ref that cannot be had is a FAILURE, never a skip.

import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { shallowFetch } from './lib/ci-fetch.mjs'

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

const ROOT = resolve(import.meta.dirname, '..')
const OLD = '2fffc69df1bbd25415813eef452e0ec7d082498f'
let failures = 0
let checks = 0
function ok(cond: boolean, msg: string): void {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const git = (...args: string[]): string => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const has = (): boolean => { try { git('cat-file', '-e', `${OLD}^{commit}`); return true } catch { return false } }
// Another rig fetches old refs in the same CI job, and two shallow fetches race
// for .git/shallow.lock: the loser fails, so a failed fetch is retried.
for (let attempt = 0; attempt < 6 && !has(); attempt++) {
  if (attempt) execFileSync('sleep', [String(attempt)])
  try {
    const why = shallowFetch(ROOT, ['origin', OLD])
    if (why) { console.log(`  (${OLD} was not fetched: ${why}. Run: git fetch origin ${OLD})`); break }
  } catch (e) { console.log(`  (fetch failed, attempt ${attempt + 1}: ${String((e as Error).message).split('\n')[0]})`) }
}
ok(has(), `the old build is here to test against (${OLD.slice(0, 8)})`)
if (failures) { console.log(`\n${failures} FAILED`); process.exit(1) }
const dir = mkdtempSync(join(tmpdir(), 'dash-old-comments-'))
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
execFileSync('sh', ['-c', 'git -C "$1" archive "$2" dash/src kernel/src | tar -x -C "$3"', 'sh', ROOT, OLD, dir])

interface Build { C: any; store: any; crdt: any; name: string }
const load = async (root: string, name: string): Promise<Build> => ({
  name,
  C: await import(pathToFileURL(join(root, 'dash/src/comments.ts')).href),
  store: await import(pathToFileURL(join(root, 'dash/src/store.ts')).href),
  crdt: await import(pathToFileURL(join(root, 'dash/src/sync/crdt.ts')).href),
})
const NEW = await load(ROOT, 'new')
const OLDB = await load(dir, 'old')

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const AT = '2026-12-01T00:00:00.000Z'
const fresh = (): any => ({
  format: 'bento/dash', version: 1, docId: 'mixed', title: 'M',
  sheets: [{
    id: 'sh1', name: 'S', kind: 'table', rids: [[1, 2]], columns: [{ id: 'a', name: 'A', type: 'text' }],
    data: { a: { enc: 'raw', v: ['x', 'y'] } }, steps: [],
    comments: [
      { id: 'file1', anchor: { kind: 'sheet' }, author: 'F', text: 'in the file', at: AT, replies: [{ id: 'fr', author: 'F', at: AT, text: 'file reply' }] },
      { id: 'file2', anchor: { kind: 'sheet' }, author: 'F', text: 'also', at: AT },
    ],
  }],
})
type T = { id: string; text: string; resolved?: boolean; replies?: Array<{ id: string; text: string }> }
class Peer {
  doc = fresh()
  undoStack: any[][] = []
  out: any[] = []
  b: Build
  actor: string
  state: any
  constructor(b: Build, actor: string) { this.b = b; this.actor = actor; this.state = new b.crdt.DashSync(actor); this.state.adopt(this.doc) }
  run(list: any[]): any[] {
    list = list.filter((p) => this.b.crdt.committable(this.doc, p))
    const ops = this.state.local(this.doc, list)
    const inv: any[] = []
    for (const p of list) inv.unshift(this.b.store.applyPatch(this.doc, p).inverse)
    this.state.settle(this.doc)
    this.out.push(...clone(ops))
    return inv
  }
  commit(p: any): void { if (p) this.undoStack.push(this.run([p])) }
  undo(): void { const e = this.undoStack.pop(); if (e) this.run(e) }
  take(): any[] { const o = this.out; this.out = []; return o }
  receive(ops: any[]): void { if (ops.length) this.state.apply(this.doc, clone(ops)) }
  get sheet(): any { return this.doc.sheets[0] }
  get list(): T[] { return this.b.C.sheetComments(this.sheet) }
  thread(id: string): T | undefined { return this.list.find((c) => c.id === id) }
  add(text: string): string { const c = this.b.C.newComment(this.sheet, { kind: 'sheet' }, this.actor, text); this.commit(this.b.C.addCommentPatch(this.sheet, c)); return c.id }
  reply(id: string, text: string): void { this.commit(this.b.C.replyPatch(this.sheet, id, this.actor, text)) }
  resolve(id: string, on = true): void { this.commit(this.b.C.setResolvedPatch(this.sheet, id, on, this.actor)) }
  drop(id: string): void { this.commit(this.b.C.deleteCommentPatch(this.sheet, id)) }
}
const shown = (p: Peer): string => JSON.stringify(p.sheet.comments ?? null)
/** the comments, and the engine's registers and parked parts for them */
const state = (p: Peer): string => {
  const j = p.state.toJSON()
  const cm = (m: Record<string, any>): any => Object.keys(m ?? {}).filter((n) => n[0] === 'm').sort()
    // a mark that only says "this was in the file" is local knowledge: a copy
    // that deleted the thread before any old list came never needed one
    .map((n) => [n, Object.keys(m[n]).sort().filter((k) => (Array.isArray(m[n][k]) ? m[n][k] : m[n][k].r)[1] !== '').map((k) => [k, JSON.stringify(m[n][k])])])
    .filter((x) => (x[1] as unknown[]).length)
  return shown(p) + JSON.stringify([cm(j.regs), cm(j.stash)])
}
const texts = (t?: T): string => (t?.replies ?? []).map((r) => r.text).join('|')

/** every interleaving of the senders' batches, each sender's own in order */
function* orders(qs: any[][][]): Generator<any[][]> {
  if (qs.every((q) => !q.length)) { yield []; return }
  for (let i = 0; i < qs.length; i++) {
    if (!qs[i].length) continue
    for (const rest of orders(qs.map((q, j) => (j === i ? q.slice(1) : q)))) yield [qs[i][0], ...rest]
  }
}

console.log('\nthe control: old builds alone keep one side of reply ∥ resolve')
{
  const a = new Peer(OLDB, 'a'), b = new Peer(OLDB, 'b')
  a.reply('file1', 'r'); b.resolve('file1')
  const x = a.take(), y = b.take()
  a.receive(y); b.receive(x)
  ok(!(texts(a.thread('file1')).includes('r|') || texts(a.thread('file1')).endsWith('|r')) || !a.thread('file1')!.resolved,
    'the whole-list register loses one of the two: the race below is a real one')
}

console.log('\nevery delivery order, one old build and two up-to-date ones')
{
  const B = new Peer(NEW, 'B'), O = new Peer(OLDB, 'O'), P = new Peer(OLDB, 'P')
  const bs: any[][] = [], os: any[][] = [], ps: any[][] = []
  B.reply('file1', 'from B'); bs.push(B.take())
  const nb = B.add('new thread by B'); bs.push(B.take())
  O.resolve('file1'); os.push(O.take())
  const no = O.add('thread by O'); os.push(O.take())
  P.reply('file1', 'from P'); ps.push(P.take())
  P.drop('file2'); ps.push(P.take())
  const ends = new Set<string>()
  let runs = 0
  let good = 0
  for (const seq of orders([bs, os, ps])) {
    const X = new Peer(NEW, 'X')
    for (const ops of seq) X.receive(ops)
    runs++
    ends.add(state(X))
    const t = X.thread('file1')
    if (texts(t).split('|').sort().join('|') === 'file reply|from B|from P' && t!.resolved && X.thread(nb) && X.thread(no) && X.thread('file2')) good++
  }
  ok(ends.size === 1, `${runs} orders end in ${ends.size} state(s)`)
  ok(good === runs, `and in every one both replies, the Resolve and both new threads are there (${good}/${runs})`)
  for (const q of [...os, ...ps]) B.receive(q)
  ok(ends.has(state(B)), 'the author of one side holds that state too')
}

console.log('\nan old build\'s stale list does not undo what an up-to-date one did')
{
  const A = new Peer(NEW, 'A'), O = new Peer(OLDB, 'O')
  A.commit(NEW.C.editCommentPatch(A.sheet, 'file1', 'corrected'))
  A.resolve('file2'); A.resolve('file2', false)
  const gone = 'fr'
  A.commit(NEW.C.deleteReplyPatch(A.sheet, 'file1', gone))
  O.receive(A.take())
  for (let i = 0; i < 6; i++) O.reply('file2', `o${i}`) // and its clock runs ahead
  A.receive(O.take())
  ok(A.thread('file1')!.text === 'corrected' && texts(A.thread('file1')) === '', 'the edit and the removed reply stand')
  ok(texts(A.thread('file2')).split('|').length === 6 && !A.thread('file2')!.resolved, 'and all six of its replies arrive')
}

console.log('\nrandom rooms, engine only: three up-to-date copies and whole lists from an old one')
{
  const mulberry32 = (seed: number) => { let t = seed >>> 0; return () => { t += 0x6d2b79f5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296 } }
  const SEEDS = Number(process.env.SEEDS ?? 80)
  let split = 0
  let lost = 0
  for (let seed = 1; seed <= SEEDS; seed++) {
    const rnd = mulberry32(seed)
    const pick = <X>(xs: X[]): X => xs[Math.floor(rnd() * xs.length)]
    const rs = [new Peer(NEW, 'A'), new Peer(NEW, 'B'), new Peer(NEW, 'C'), new Peer(OLDB, 'O')]
    const q: any[][][] = rs.map(() => rs.map(() => []))
    // replies only an up-to-date copy wrote, minus threads one of them deleted
    const kept = new Map<string, string>()
    for (let step = 0; step < 50; step++) {
      const i = Math.floor(rnd() * rs.length)
      const r = rs[i]
      const t = r.list.length ? pick(r.list) : undefined
      const roll = rnd()
      if (!t || roll < 0.2) r.add(`t${step}`)
      else if (roll < 0.5) { r.reply(t.id, `r${step}`); if (r.b === NEW) kept.set(`r${step}`, t.id) }
      else if (roll < 0.65) r.resolve(t.id, !t.resolved)
      else if (roll < 0.73) { r.drop(t.id); if (r.b === NEW) for (const [k, id] of [...kept]) if (id === t.id) kept.delete(k) }
      else if (roll < 0.8 && r.b === NEW) r.commit(NEW.C.editCommentPatch(r.sheet, t.id, `e${step}`))
      else if (roll < 0.9 && r.b === NEW && r.undoStack.length) {
        // an undo of this copy's own reply takes it back, so it is not "lost"
        const own = JSON.stringify(r.undoStack.at(-1)).match(/"text":"r\d+"/g) ?? []
        r.undo()
        for (const m of own) { const k = m.slice(8, -1); if (!r.list.some((c) => (c.replies ?? []).some((x) => x.text === k))) kept.delete(k) }
      }
      const ops = r.take()
      if (ops.length) for (let j = 0; j < rs.length; j++) if (j !== i) q[i][j].push(ops)
      for (let k = 0; k < 3; k++) { const a = Math.floor(rnd() * 4), b = Math.floor(rnd() * 4); if (a !== b && q[a][b].length) rs[b].receive(q[a][b].shift()!) }
    }
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) for (const ops of q[a][b]) rs[b].receive(ops)
    if (!rs.slice(0, 3).every((r) => state(r) === state(rs[0]))) { split++; if (split < 3) { const [x, y] = [state(rs[0]), state(rs.slice(1, 3).find((r) => state(r) !== state(rs[0]))!)]; let d = 0; while (x[d] === y[d]) d++; console.log(`  seed ${seed} differs at ${d}:\n   ${x.slice(Math.max(0, d - 200), d + 160)}\n   ${y.slice(Math.max(0, d - 200), d + 160)}`) } }
    for (const [text, id] of kept) { const th = rs[0].thread(id); if (th && !(th.replies ?? []).some((x) => x.text === text)) lost++ }
  }
  ok(split === 0, `${SEEDS} rooms: the up-to-date copies agree (${split} do not)`)
  ok(lost === 0, `and no reply written by one of them is missing from its thread (${lost} are)`)
}

// --- real sessions -------------------------------------------------------------

/** A workbook on a session of either build, its wire replaced by queues. */
const NEWS = await import(pathToFileURL(join(ROOT, 'dash/src/sync/session.ts')).href)
const OLDS = await import(pathToFileURL(join(dir, 'dash/src/sync/session.ts')).href)
const NEWM = await import(pathToFileURL(join(ROOT, 'dash/src/model.ts')).href)
const OLDM = await import(pathToFileURL(join(dir, 'dash/src/model.ts')).href)
ok(NEW.crdt.SYNC_V === 4 && OLDB.crdt.SYNC_V === 2, `this build speaks version ${NEW.crdt.SYNC_V}, the old one ${OLDB.crdt.SYNC_V}`)

const shared = (): any => ({ ...fresh(), collab: { room: 'wR', key: 'k', on: true } })
class Copy {
  b: Build; store: any; s: any; out: any[] = []
  constructor(b: Build, text: string) {
    this.b = b
    const r = (b === NEW ? NEWM : OLDM).parseDoc(text)
    if (!r.ok) throw new Error(`does not open: ${r.err}`)
    this.store = new b.store.Store(r.doc)
    this.s = new (b === NEW ? NEWS : OLDS).SyncSession(this.store)
    clearInterval(this.s.heartbeat)
    for (const t of this.s.transports) t.close()
    this.s.transports = [{ kind: 'test', send: (f: any) => this.out.push(clone(f)), close() {} }]
  }
  take(): any[] { const o = this.out; this.out = []; return o }
  hear(f: any): void { this.s.onFrame(clone(f)) }
  save(): string { const d = clone(this.store.doc); this.s.stampInto(d); return JSON.stringify(d) }
  get sheet(): any { return this.store.doc.sheets[0] }
  get list(): T[] { return this.b.C.sheetComments(this.sheet) }
  thread(id: string): T | undefined { return this.list.find((c) => c.id === id) }
  commit(p: any): void { if (p) this.store.commit(p) }
  add(text: string): string { const c = this.b.C.newComment(this.sheet, { kind: 'sheet' }, this.s.actor, text); this.commit(this.b.C.addCommentPatch(this.sheet, c)); return c.id }
  reply(id: string, text: string): void { this.commit(this.b.C.replyPatch(this.sheet, id, this.s.actor, text)) }
  resolve(id: string, on = true): void { this.commit(this.b.C.setResolvedPatch(this.sheet, id, on, this.s.actor)) }
  drop(id: string): void { this.commit(this.b.C.deleteCommentPatch(this.sheet, id)) }
}
const said = (c: Copy): string => JSON.stringify(c.sheet.comments ?? null)
/** pass frames round until nobody has anything left to say */
const quiet = (cs: Copy[]): void => {
  for (let i = 0; i < 50; i++) {
    let any = false
    for (const c of cs) for (const f of c.take()) { any = true; for (const o of cs) if (o !== c) o.hear(f) }
    if (!any) return
  }
  throw new Error('the room never falls silent')
}

console.log('\na real version 2 file opens with its threads intact, and rejoins as a fresh copy')
{
  const O = new Copy(OLDB, JSON.stringify(shared()))
  O.reply('file1', 'one'); O.reply('file1', 'two'); O.resolve('file1'); const n = O.add('new in v2'); O.reply(n, 'answered'); O.drop('file2')
  O.store.commit({ op: 'setCells', sheet: 'sh1', col: 'a', rids: [1], v: ['edited'] })
  const file = O.save()
  ok(JSON.parse(file).collab.sync?.v === 2, 'control: the file carries a version 2 sync state')
  const A = new Copy(NEW, file), B = new Copy(NEW, file)
  ok(said(A) === said(O), `every thread, reply and Resolve is as the old build saved it (${A.list.length} threads)`)
  ok(texts(A.thread('file1')) === 'file reply|one|two' && A.thread('file1')!.resolved === true && texts(A.thread(n)) === 'answered' && !A.thread('file2'),
    'by name: replies in order, resolved, and the deleted one gone')
  const st = A.s.state.toJSON()
  ok(st.v === NEW.crdt.SYNC_V && !Object.keys(st.vv).length && !Object.keys(st.regs).length, 'its sync state is a fresh one, nothing read from version 2')
  A.s.hello(); B.s.hello(); quiet([A, B])
  ok(said(A) === said(O) && said(B) === said(O), 'two people opening it meet with nothing lost and nothing twice')
  A.reply('file1', 'three'); B.resolve('file1', false); B.reply(n, 'four'); quiet([A, B])
  ok(said(A) === said(B) && texts(A.thread('file1')).endsWith('three') && !A.thread('file1')!.resolved && texts(A.thread(n)) === 'answered|four', 'and carry on together, old threads included')
  const re = new Copy(NEW, A.save())
  ok(JSON.parse(A.save()).collab.sync.v === NEW.crdt.SYNC_V && said(re) === said(A) && re.s.state.toJSON().vv[A.s.actor] > 0, 'saved here it carries this version, and reopens with it')
  const back = new Copy(OLDB, A.save())
  ok(said(back) === said(A) && back.s.state.toJSON().v === 2 && !Object.keys(back.s.state.toJSON().vv).length, 'and the old build opens that file with every thread, as a fresh copy of its own')
}

console.log('\nlive, neither version hears the other')
{
  const text = JSON.stringify(shared())
  const A = new Copy(NEW, text), O = new Copy(OLDB, text)
  const a0 = JSON.stringify(A.store.doc), o0 = JSON.stringify(O.store.doc)
  O.s.hello(); O.reply('file1', 'x'); O.resolve('file2'); O.store.commit({ op: 'setCells', sheet: 'sh1', col: 'a', rids: [1], v: ['old'] }); O.s.shipSnapshot()
  const fromO = O.take()
  ok(fromO.some((f) => f.t === 'ops') && fromO.some((f) => f.t === 'snap') && fromO.every((f) => f.pv === 2), 'control: the old build sent ops and a snapshot, stamped 2')
  for (const f of fromO) A.hear(f)
  ok(JSON.stringify(A.store.doc) === a0 && !A.take().length && !A.s.peers().length, 'none of it lands here, nothing is answered, and it is not listed as a person in the room')
  // the relay hands a room's stored snapshot straight to applySnapshot
  const snap = O.s.snapshot()
  A.s.applySnapshot(clone(snap.doc), clone(snap.state))
  ok(JSON.stringify(A.store.doc) === a0, 'nor does a stored version 2 room snapshot')
  const O2 = new Copy(OLDB, text), o2 = JSON.stringify(O2.store.doc)
  A.s.hello(); A.reply('file1', 'y'); A.drop('file2'); A.store.commit({ op: 'setCells', sheet: 'sh1', col: 'a', rids: [2], v: ['new'] }); A.s.shipSnapshot()
  const fromA = A.take()
  ok(fromA.some((f) => f.t === 'ops') && fromA.some((f) => f.t === 'snap') && fromA.every((f) => f.pv === NEW.crdt.SYNC_V), 'control: this build sent ops and a snapshot, stamped with its version')
  for (const f of fromA) O2.hear(f)
  const mine = A.s.snapshot()
  O2.s.applySnapshot(clone(mine.doc), clone(mine.state))
  ok(JSON.stringify(O2.store.doc) === o2 && o2 === o0 && !O2.take().length && !O2.s.peers().length, 'and the old build takes nothing of it either')
}

console.log('\na whole list that reached one copy travels by its snapshot')
{
  const O = new Peer(OLDB, 'O'), A = new Peer(NEW, 'A'), C = new Peer(NEW, 'C')
  O.reply('file1', 'listed'); const n = O.add('listed thread'); A.receive(O.take())
  A.reply('file1', 'from A'); A.take()
  C.reply('file1', 'from C'); C.take()
  const snap = (p: Peer): [any, any] => [clone(p.doc), clone(p.state.toJSON())]
  const [ad, as] = snap(A), [cd, cs] = snap(C)
  C.state.mergeSnapshot(C.doc, ad, as); A.state.mergeSnapshot(A.doc, cd, cs)
  ok(shown(A) === shown(C) && !!C.thread(n) && ['listed', 'from A', 'from C'].every((x) => texts(C.thread('file1')).includes(x)), `both copies hold the list's thread and every reply (${texts(C.thread('file1'))})`)
}

/** What a room shows, and shows again after snapshots, saving and reopening. */
const settled = (cs: Copy[]): boolean => {
  quiet(cs)
  const one = new Set(cs.map(said)).size === 1
  for (const c of cs) c.s.shipSnapshot()
  quiet(cs)
  const again = cs.map((c) => new Copy(NEW, c.save()))
  for (const c of again) c.s.hello()
  quiet(again)
  return one && new Set(again.map(said)).size === 1 && said(again[0]) === said(cs[0])
}
const NS = '\u001f'
const part = (a: string, l: number, node: string, k: string, v?: unknown): any => ({ t: 'ops', a, pv: NEW.crdt.SYNC_V, ops: [{ a, s: 1, l, op: 'set', n: node, k, ...(v === undefined ? {} : { v }) }] })

console.log('\nreplies nobody could name: malformed ops, and files written by hand')
{
  const T = JSON.stringify(shared()), node = `m${NS}sh1${NS}file1`
  const good = part('X', 5, node, `y${NS}r1`, { id: 'r1', author: 'X', at: AT, text: 'honest' })
  for (const [name, bad] of [
    ['a reply that is a string', part('Y', 6, node, `y${NS}r1`, 'junk')],
    ['a reply with no id', part('Y', 6, node, `y${NS}r2`, { author: 'Y', at: AT, text: 'x' })],
    ['a reply under an empty id', part('Y', 6, node, `y${NS}`, { id: '', author: 'Y', at: AT, text: 'x' })],
    ['a reply naming somebody else\'s', part('Y', 6, node, `y${NS}r2`, { id: 'fr', author: 'Y', at: AT, text: 'x' })],
    ['a thread whose id has a separator', part('Y', 6, `${node}${NS}z`, 'b', { author: 'Y', at: AT, text: 'x', anchor: { kind: 'sheet' } })],
  ] as const) {
    const A = new Copy(NEW, T), B = new Copy(NEW, T)
    A.hear(good); A.hear(bad); B.hear(bad); B.hear(good)
    A.resolve('file1'); B.reply('file1', 'honest too'); quiet([A, B])
    A.commit(NEW.C.editCommentPatch(A.sheet, 'file1', 'edited'))
    ok(settled([A, B]) && B.thread('file1')!.text === 'edited' && B.thread('file1')!.resolved === true && texts(A.thread('file1')).includes('honest too'), `${name}: the room still agrees, and later edits to the thread arrive`)
  }
  for (const [name, replies] of [
    ['a reply without an id', [{ author: 'F', at: AT, text: 'one' }]],
    ['two replies with one id', [{ id: 'd', author: 'F', at: AT, text: 'one' }, { id: 'd', author: 'F', at: AT, text: 'two' }]],
    ['a reply called constructor', [{ id: 'constructor', author: 'F', at: AT, text: 'one' }, { id: '__proto__', author: 'F', at: AT, text: 'two' }]],
    ['an entry that is no reply', ['note to self', { id: 'd', author: 'F', at: AT, text: 'one' }]],
  ] as const) {
    const d = shared(); d.sheets[0].comments[0].replies = replies
    const A = new Copy(NEW, JSON.stringify(d)), B = new Copy(NEW, JSON.stringify(d))
    A.reply('file1', 'a'); B.resolve('file1')
    const fine = settled([A, B]), t = JSON.stringify(B.thread('file1'))
    ok(fine && A.thread('file1')!.resolved === true && t.includes('"a"') && replies.every((r) => t.includes(typeof r === 'string' ? r : r.text)), `a file with ${name}: a reply and a Resolve both arrive, and nothing in it is lost`)
  }
}

console.log('\na whole list committed by a script is the edits it amounts to')
{
  const T = JSON.stringify(shared())
  const A = new Copy(NEW, T), B = new Copy(NEW, T)
  A.commit(NEW.C.editCommentPatch(A.sheet, 'file1', 'by hand')); quiet([A, B])
  B.reply('file1', 'meanwhile')
  const list = clone(A.sheet.comments); list[0].text = 'by script'; list.splice(1, 1)
  list.push({ id: 'new1', anchor: { kind: 'sheet' }, author: 'S', text: 'added', at: AT })
  A.store.commit({ op: 'setSheetProps', sheet: 'sh1', props: { comments: list } })
  ok(settled([A, B]) && B.thread('file1')!.text === 'by script' && !B.thread('file2') && !!B.thread('new1') && texts(A.thread('file1')).includes('meanwhile'),
    'its edit, its removal and its new thread all arrive, and a reply made meanwhile stays')
  A.store.undo()
  ok(settled([A, B]) && B.thread('file1')!.text === 'by hand' && !!B.thread('file2') && !B.thread('new1'), 'and undoing it is heard too')
  A.store.commit({ op: 'setSheetProps', sheet: 'sh1', props: {}, drop: ['comments'] })
  ok(settled([A, B]) && !B.list.length && B.sheet.comments === undefined, 'as is dropping the list')
}

console.log('\na thread added again, threads sharing an id, and several edits in one commit')
{
  const T = JSON.stringify(shared())
  const pair = (text = T): [Copy, Copy] => [new Copy(NEW, text), new Copy(NEW, text)]
  const list = (c: Copy, comments: unknown): void => c.store.commit({ op: 'setSheetProps', sheet: 'sh1', props: { comments } })
  {
    const [A, B] = pair(), L = new Copy(NEW, T)
    list(A, clone(A.sheet.comments).slice(1)); A.store.undo(); quiet([A, B])
    A.s.shipSnapshot(); for (const f of A.take()) { B.hear(f); L.hear(f) }
    ok(!!L.thread('file1') && said(L) === said(A) && settled([A, B, L]), 'a thread a script dropped and its undo restored is there for somebody who joins by snapshot')
  }
  {
    const [A, B] = pair()
    const { replies: _r, ...bare } = clone(A.sheet.comments[0])
    A.drop('file1'); quiet([A, B])
    A.commit({ op: 'setComment', sheet: 'sh1', id: 'file1', comment: bare })
    ok(settled([A, B]) && texts(B.thread('file1')) === '' && !!B.thread('file1'), 'one deleted and added again without its reply comes back without it everywhere')
  }
  {
    const d = shared(); d.sheets[0].comments.push({ ...d.sheets[0].comments[1], text: 'twin' })
    const [A, B] = pair(JSON.stringify(d))
    ok(new Set(A.list.map((c) => c.id)).size === 3 && said(A) === said(B), 'two threads sharing an id in a file get ids of their own')
    A.drop('file2'); B.drop('file2'); quiet([A, B])
    const [C, D] = pair(JSON.stringify(d))
    C.drop('file2'); D.reply('file2', 'hi')
    ok(settled([A, B]) && settled([C, D]) && A.list.some((c) => c.text === 'twin') && C.list.some((c) => c.text === 'twin'), 'so deleting one at once, or while somebody answers it, leaves the other for everybody')
  }
  {
    const [A, B] = pair()
    A.store.commit([NEW.C.replyPatch(A.sheet, 'file2', 'A', 'one'), NEW.C.setResolvedPatch(A.sheet, 'file2', true, 'A')])
    const first = said(A)
    ok(settled([A, B]) && said(B) === first, `a reply and a Resolve in one commit leave everybody what they left their author (${texts(B.thread('file2'))}, ${B.thread('file2')!.resolved})`)
    const [C, D] = pair()
    C.store.commit([{ op: 'setSheetProps', sheet: 'sh1', props: { comments: clone(C.sheet.comments).slice(1) } }, { op: 'setSheetProps', sheet: 'sh1', props: { comments: clone(C.sheet.comments).slice(0, 1) } }])
    ok(settled([C, D]) && D.list.map((c) => c.id).join() === 'file1', 'and so do two whole lists')
  }
  {
    const [A, B] = pair()
    const say = (c: Copy, text: string): void => c.commit({ op: 'setComment', sheet: 'sh1', id: 'file2', comment: { ...clone(c.thread('file2')), replies: [{ author: 'S', at: AT, text }] } })
    say(A, 'from A'); say(B, 'from B')
    ok(settled([A, B]) && ['from A', 'from B'].every((x) => texts(A.thread('file2')).includes(x)), 'two scripts adding a reply with no id at once keep both')
  }
  {
    const d = shared(); d.sheets[0].comments[0].replies = Array.from({ length: 20000 }, () => ({ id: 'r' }))
    const text = JSON.stringify(d), t0 = performance.now()
    const r = NEWM.parseDoc(text), ms = performance.now() - t0
    ok(r.ok && new Set(r.doc.sheets[0].comments[0].replies.map((x: any) => x.id)).size === 20000 && ms < 3000, `20,000 replies sharing one id open at once (${Math.round(ms)} ms)`)
  }
}

console.log('\none frame, one file, one commit')
{
  const T = JSON.stringify(shared()), node = `m${NS}sh1${NS}file1`
  const ops = Array.from({ length: 4000 }, (_, i) => ({ a: 'X', s: i + 1, l: i + 1, op: 'set', n: node, k: `y${NS}r${i}`, v: { id: `r${i}`, author: 'X', at: AT, text: 't' } }))
  const A = new Copy(NEW, T), t0 = performance.now()
  A.hear({ t: 'ops', a: 'X', pv: NEW.crdt.SYNC_V, ops })
  const ms = performance.now() - t0
  ok(A.thread('file1')!.replies!.length === 4001 && ms < 5000, `4,000 replies in one frame do not freeze the app (${Math.round(ms)} ms)`)
  const d = shared(); d.sheets[0].comments[0].id = 'constructor'
  const B = new Copy(NEW, JSON.stringify(d)), C = new Copy(NEW, JSON.stringify(d)), id = B.list.find((c) => c.text === 'in the file')!.id
  B.resolve(id); C.reply(id, 'hi'); B.store.commit({ op: 'setCells', sheet: 'sh1', col: 'a', rids: [1], v: ['cell by B'] })
  const L = new Copy(NEW, JSON.stringify(d))
  ok(settled([B, C, L]) && C.thread(id)!.resolved === true && L.store.doc.sheets[0].data.a.v[0] === 'cell by B', 'a thread called constructor in a file is renamed, and nothing else in the room is refused for it')
  const N = new Copy(NEW, T), c = { id: 'z', anchor: { kind: 'sheet' }, author: 'x', at: AT, text: 'on it' }
  N.store.commit([{ op: 'setSheet', id: 'n1', sheet: { ...clone(N.sheet), id: 'n1', name: 'New', comments: undefined } }, { op: 'setComment', sheet: 'n1', id: 'z', comment: c }])
  ok(N.store.doc.sheets.find((s: any) => s.id === 'n1')?.comments?.length === 1, 'a new sheet and a comment on it in one commit keep the comment')
}

console.log('\nundoing a delete gives back what only the file said')
{
  const d = shared()
  const { replies, ...body } = d.sheets[0].comments[0]
  d.sheets[0].comments[0] = { ...body, resolved: true, replies: [...replies, { id: 'only', author: 'O', at: AT, text: 'only in this file' }] }
  const V = JSON.stringify(d)
  const U = new Copy(NEW, JSON.stringify(shared())), L1 = new Copy(NEW, V), L2 = new Copy(NEW, V)
  U.drop('file1'); U.store.undo(); const live = U.take(); U.s.shipSnapshot(); const snap = U.take()
  for (const f of [...live, ...snap]) L1.hear(f)
  for (const f of [...snap, ...live]) L2.hear(f)
  ok(said(L1) === said(L2) && texts(L1.thread('file1')).includes('only in this file') && L1.thread('file1')!.resolved === true, `two copies of one file agree, whichever way they heard it (${texts(L1.thread('file1'))} / ${texts(L2.thread('file1'))})`)
}

console.log('\nrandom rooms of real sessions: the old build talks, ships snapshots and hands out its file')
{
  const mulberry32 = (seed: number) => { let t = seed >>> 0; return () => { t += 0x6d2b79f5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296 } }
  const SEEDS = Number(process.env.SEEDS ?? 80)
  let split = 0, opened = 0, heard = 0, leaked = 0, handed = 0
  const RealDate = Date, realRandom = Math.random
  for (let seed = 1; seed <= SEEDS; seed++) {
    const rnd = mulberry32(seed)
    const pick = <X>(xs: X[]): X => xs[Math.floor(rnd() * xs.length)]
    // Ids and times come from the seed, so a seed replays; and no two entries
    // share a moment, so the lists compare byte for byte. (Threads written in
    // one millisecond may be LISTED either way round on two copies.)
    let clock = Date.parse('2026-12-02T00:00:00.000Z')
    const ids = mulberry32(seed + 1e6)
    globalThis.Date = class extends RealDate { constructor(...a: any[]) { if (a.length) super(...a as [any]); else super(clock += 7) } static now(): number { return (clock += 7) } } as never
    Math.random = ids
    const text = JSON.stringify(shared())
    const O = new Copy(OLDB, text)
    const cs = [new Copy(NEW, text), new Copy(NEW, text), new Copy(NEW, text), O]
    // Two people open the SAME file the old build saved, part-way through.
    const late: Copy[] = []
    const q = new Map<string, any[]>()
    const all = (): Copy[] => [...cs, ...late]
    const ship = (): void => { const xs = all(); xs.forEach((c, i) => { for (const f of c.take()) xs.forEach((_, j) => { if (j !== i) { const k = `${i}>${j}`; if (!q.has(k)) q.set(k, []); q.get(k)!.push(f) } }) }) }
    const at = 15 + Math.floor(rnd() * 20)
    for (let step = 0; step < 50; step++) {
      if (step === at) {
        // From here on somebody in the room HAS the old build's threads, by its
        // file, and may pass one on; until here nothing may have crossed.
        if (cs.slice(0, 3).some((c) => said(c).includes('old '))) leaked++
        const file = O.save(); handed++
        late.push(new Copy(NEW, file), new Copy(NEW, file))
        if (late.some((c) => said(c) !== said(O))) opened++
        for (const c of late) c.s.hello()
      }
      const c = pick(all())
      const t = c.list.length ? pick(c.list) : undefined
      const roll = rnd()
      const who = c === O ? 'old' : 'new'
      if (!t || roll < 0.2) c.add(`${who} t${step}`)
      else if (roll < 0.5) c.reply(t.id, `${who} r${step}`)
      else if (roll < 0.65) c.resolve(t.id, !t.resolved)
      else if (roll < 0.72) c.drop(t.id)
      else if (roll < 0.8 && c !== O) c.commit(NEW.C.editCommentPatch(c.sheet, t.id, `new e${step}`))
      else if (roll < 0.9) c.store.undo()
      else c.s.shipSnapshot()
      ship()
      for (let k = 0; k < 4; k++) { const ks = [...q.keys()].filter((x) => q.get(x)!.length); if (ks.length) { const x = pick(ks); all()[Number(x.split('>')[1])].hear(q.get(x)!.shift()) } }
    }
    for (;;) { ship(); const ks = [...q.keys()].filter((x) => q.get(x)!.length); if (!ks.length) break; for (const x of ks) all()[Number(x.split('>')[1])].hear(q.get(x)!.shift()) }
    for (const group of [cs.slice(0, 3), late]) if (!group.every((c) => said(c) === said(group[0]))) { split++; if (split < 3) console.log(`  seed ${seed}:\n   ${said(group[0])}\n   ${said(group.find((c) => said(c) !== said(group[0]))!)}`) }
    if (said(O).includes('new ')) heard++
    globalThis.Date = RealDate; Math.random = realRandom
  }
  ok(split === 0, `${SEEDS} rooms: the version 3 copies agree with those they started level with (${split} groups do not)`)
  ok(handed === SEEDS && opened === 0, `the old build's file opened with exactly its threads, every time (${handed} files, ${opened} wrong)`)
  ok(heard === 0 && leaked === 0, `and nothing crossed between the versions (${heard} into the old build, ${leaked} out of it)`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
