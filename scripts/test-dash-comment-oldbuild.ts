#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Comment threads with an OLDER dash in the room.
//
//   node scripts/test-dash-comment-oldbuild.ts     (SEEDS=400 for a deeper run)
//
// THE QUESTION. A build from before thread parts writes a sheet's comments as
// ONE register, the whole list, and cannot see the parts newer builds write.
// Two up-to-date copies receiving the same edits in different orders must still
// end up with the same comments, and nothing an up-to-date person wrote may
// vanish because an old build saved its list. (They once ended with one reply
// and none.) What the old build itself shows is its own business: it ignores
// the parts, as it did before.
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

console.log('\nsnapshots: a file saved by the old build meets a copy that carried on')
{
  const A = new Peer(NEW, 'A'), O = new Peer(OLDB, 'O')
  A.reply('file1', 'from A'); O.drop('file2'); const o1 = O.add('by O')
  const C1 = new Peer(NEW, 'C') // opens the old build's file
  C1.doc = clone(O.doc); C1.state = NEW.crdt.DashSync.fromJSON('C', clone(O.state.toJSON()))
  const snap = (p: Peer): [any, any] => [clone(p.doc), clone(p.state.toJSON())]
  const [ad, as] = snap(A), [cd, cs] = snap(C1)
  A.state.mergeSnapshot(A.doc, cd, cs); C1.state.mergeSnapshot(C1.doc, ad, as)
  const [ad2, as2] = snap(A), [cd2, cs2] = snap(C1)
  A.state.mergeSnapshot(A.doc, cd2, cs2); C1.state.mergeSnapshot(C1.doc, ad2, as2)
  ok(shown(A) === shown(C1), `both list the same threads (${A.list.map((c) => c.id)} / ${C1.list.map((c) => c.id)})`)
  ok(texts(A.thread('file1')).includes('from A') && !!A.thread(o1), 'with the reply and the old build\'s thread')
}

console.log('\nrandom rooms: three up-to-date copies and one old build')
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

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
