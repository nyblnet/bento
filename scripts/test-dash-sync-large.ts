#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// AN EDIT TOO LARGE FOR ONE RELAY FRAME REACHES EVERYONE, OR STOPS AT ITSELF.
//
//   node scripts/test-dash-sync-large.ts
//
// The relay takes 1,900,000 characters in a frame. A dash edit past that (a large
// paste, an imported sheet) was refused and dropped, and every later edit from the
// same person waited behind the hole it left, with nothing on screen to say so.
// Whole windows against the real relay code, in memory (lib/dash-live-room.ts).

import { Relay, Win, content, copy, online, relayOf, settle, sharedBook, until, words } from './lib/dash-live-room.ts'

let checks = 0, failures = 0
type Ok = (c: boolean, m: string) => void
const same = (...w: any[]) => w.every((x) => x.see() === w[0].see())
/** two people in one room, and it is quiet */
async function pair(x = {}): Promise<[any, any, any, Relay]> {
  const b = await sharedBook(x), A = new Win(b).join(), B = new Win(b).join()
  await until(() => A.tr.status === 'open' && B.tr.status === 'open', 3000)
  await settle(200)
  return [A, B, b, relayOf(b)]
}
// a lost frame is noticed after 4 s here, not 20
;(online.OnlineTransport as any).ACK_WAIT_MS = 4000
const told = (w: any) => w.notices.map((n: any) => n.code).join(', ') || 'nothing'

/** an imported sheet of `n` rows */
const sheet = (id: string, n: number) => ({
  id, name: id, kind: 'table', rids: [[1, n]], nextRid: n + 1, steps: [],
  columns: [{ id: 'k', name: 'K', type: 'text' }, { id: 'v', name: 'V', type: 'number' }],
  data: { k: { enc: 'raw', v: Array.from({ length: n }, (_, i) => `row ${i} ${words(40, i + 3)}`) }, v: { enc: 'raw', v: Array.from({ length: n }, (_, i) => i) } },
})
const cells = (n: number, len: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`B${i + 1}`, { v: words(len, i + 5) }]))
const raw = (v: unknown[]) => ({ enc: 'raw', v })

const cases: Array<[string, (w: any) => void]> = [
  ['a paste of 40,000 cells into a spreadsheet', (w) => w.commit({ op: 'setCanvasCells', sheet: 'g', cells: cells(40_000, 40) })],
  ['one cell holding 2,000,000 characters', (w) => w.set('B1', words(2_000_000))],
  ['a sheet of 60,000 imported rows', (w) => w.commit({ op: 'setSheet', id: 'imp', sheet: sheet('imp', 60_000) })],
  ['a paste over four columns of a dataset, each large', (w) => w.commit(['a', 'b', 'c'].map((col) => ({ op: 'setCells', sheet: 't', col, rids: [1, 2, 3, 4], v: [1, 2, 3, 4].map((i) => words(200_000, i)) })))],
  ['a new column of large values', (w) => w.commit({ op: 'addColumn', sheet: 't', column: { id: 'z', name: 'Z', type: 'text' }, data: raw([words(700_000), 'é'.repeat(500_000), '漢'.repeat(400_000), '😀'.repeat(200_000)]) })],
]

const large = cases.map(([name, act]): [string, (ok: Ok) => Promise<void>] => ['a large edit, and the next one', async (ok) => {
  const [A, B, b, r] = await pair()
  act(A); A.set('A9', 'the next edit')
  const next = await until(() => B.cell('A9') === 'the next edit', 25_000)
  ok(next && same(A, B), `${name} reaches the other person, and so does the next edit (told: ${told(A)})`)
  const late = new Win(b).join()
  ok(await until(() => late.see() === A.see(), 12_000), '  and somebody who joins later has both')
  ok(r.refusals.length === 0, `  the relay refused nothing (${r.refusals.map((x) => x.code).join(', ') || 'nothing'})`)
  late.leave()
  const undone = B.see()
  A.store.undo(); A.store.undo()
  ok(await until(() => same(A, B) && B.see() !== undone, 15_000), '  and undoing both reaches them too')
}])

/** The sections run side by side, each in a room of its own; what each says is printed together. */
const sections: Array<[string, (ok: Ok) => Promise<void>]> = [
...large,
['6 MB from one person, inside the relay\'s limits', async (ok) => {
  const [A, B, , r] = await pair()
  A.commit({ op: 'setSheet', id: 'huge', sheet: sheet('huge', 100_000) })
  for (let i = 0; i < 60; i++) A.set(`D${i + 1}`, i)
  await until(() => B.cell('D60') === 59, 60_000)
  ok(same(A, B) && B.cell('D60') === 59, `100,000 rows and 60 small edits after them arrive (told: ${told(A)})`)
  ok(r.refusals.length === 0, `with no refusal for speed or size (${r.refusals.length})`)
  ok(r.frames.every((f) => f.len <= 1_900_000), `no frame over the limit was sent (largest ${Math.max(...r.frames.map((f) => f.len))})`)
}],
['when the connection breaks half way', async (ok) => {
  const [A, B, b, r] = await pair()
  const n = r.frames.length
  A.set('B1', words(3_000_000)); A.set('A9', 'after')
  await until(() => r.frames.slice(n).filter((f) => f.kind === 'ops' && f.len > 400_000).length >= 2, 10_000)
  A.cut()
  await settle(100)
  B.set('C1', 'meanwhile')
  ok(await until(() => B.cell('A9') === 'after' && A.cell('C1') === 'meanwhile' && same(A, B), 30_000), 'it is sent again and arrives whole, with what came after')
  const late = new Win(b).join()
  ok(await until(() => same(late, A), 10_000), 'and a later joiner is not confused by the half that was stored first')
}],
['when the connection breaks half way', async (ok) => {
  const [A, B, b, r] = await pair()
  const n = r.frames.length
  A.set('B1', words(3_000_000))
  await until(() => r.frames.slice(n).filter((f) => f.kind === 'ops' && f.len > 400_000).length >= 2, 10_000)
  const snaps = () => r.frames.filter((f) => f.kind === 'snap').length, was = snaps()
  await B.tr.uploadSnapshot(5)
  ok(snaps() === was, 'nobody uploads a snapshot while half an edit is in: the relay would delete the half it holds')
  A.leave() // closed for good
  await settle(100)
  B.set('C1', 'B goes on')
  const late = new Win(b).join()
  ok(await until(() => late.cell('C1') === 'B goes on' && same(late, B), 8000), 'a sender who leaves half way holds up nobody else')
}],
['when the connection breaks half way', async (ok) => {
  const [A, B, , r] = await pair()
  r.swallow = 1
  A.set('B1', 'lost on the way'); A.set('B2', 'and the next')
  ok(await until(() => B.cell('B2') === 'and the next' && same(A, B), 15_000), 'a frame the relay lost without a word is sent again')
}],
['a relay with a smaller limit', async (ok) => {
  const [A, B, b, r] = await pair()
  r.max = 60_000
  A.set('B1', words(300_000)); A.set('A9', 'after')
  ok(await until(() => B.cell('A9') === 'after' && same(A, B), 25_000), `the edit goes in smaller parts (told: ${told(A)})`)
  const late = new Win(b).join()
  ok(await until(() => same(late, A), 10_000), 'and a later joiner has it')
}],
['what cannot be delivered stops at itself', async (ok) => {
  const [A, B, b, r] = await pair()
  r.max = 1300 // small edits fit, and nothing can be cut small enough for the other
  A.set('B1', words(5000)); A.set('A9', 'after')
  ok(await until(() => B.cell('A9') === 'after', 10_000), 'the next edit still arrives')
  ok(told(A) === 'too-large' && A.notices[0].permanent === true && A.notices[0].ops === 1, `its author is told about that one edit, once (${told(A)})`)
  B.set('C1', 'from B'); A.set('C2', 'from A')
  ok(await until(() => A.cell('C1') === 'from B' && B.cell('C2') === 'from A', 8000), 'and edits go both ways after it')
  const late = new Win(b).join()
  ok(await until(() => late.cell('C2') === 'from A' && late.see() === B.see(), 8000), 'also for somebody who joins later')
  A.set('B1', 'shorter')
  ok(await until(() => B.cell('B1') === 'shorter' && same(A, B), 8000), 'made shorter, it arrives, and everyone is the same again')
}],
['what cannot be delivered stops at itself', async (ok) => {
  const [A, B, , r] = await pair()
  r.refuse = [{ code: 'room-full' }]
  A.set('B1', 'no space'); A.set('B2', 'next')
  await until(() => A.notices.length > 0, 5000)
  ok(told(A) === 'room-full' && A.notices[0].permanent === false, `a full room: told, and the edit is kept (${told(A)})`)
  A.cut()
  ok(await until(() => B.cell('B2') === 'next' && same(A, B), 15_000), 'and it is delivered once the room has space')
}],
['somebody else\'s parts are untrusted', async (ok) => {
  const [A, B, b, r] = await pair()
  const enc = new TextEncoder()
  const part = (h: object, body: string) => { const x = enc.encode(`#${JSON.stringify(h)}\n${body}`); return B.tr.takePart?.(x) }
  const text = '{"t":"ops","a":"zzzzzzzz","pv":4,"ops":[]}'
  ok(!!part({ a: 'zzzzzzzz', id: 'x', i: 0, n: 1 }, text), 'control: one good part is a whole')
  ok(!part({ a: 'zzzzzzzz', id: 'x', i: 1, n: 2 }, text), 'a second part with no first is dropped')
  ok(!part({ a: 'x'.repeat(500), id: 'x', i: 0, n: 1 }, text) && !part({ a: 5, id: 'x', i: 0, n: 1 }, text), 'so is one from an impossible sender')
  ok(!part({ a: 'zzzzzzzz', id: 'x', i: 0, n: 1e9 }, text) && !part({ a: 'zzzzzzzz', id: 'x', i: -1, n: 2 }, text), 'and impossible counts')
  for (let i = 0; i < 40; i++) part({ a: `flood${i}`, id: 'x', i: 0, n: 9 }, text)
  ok((B.tr.incoming?.size ?? 99) <= 8, `unfinished edits are held for a few senders only (${B.tr.incoming?.size})`)
  B.tr.incoming?.clear()
  // a copy that can only read: its parts are not the relay's to vouch for
  const reader = new Win({ ...copy(b), collab: online.readerCopy(b.collab) } as never)
  if ((online as any).connect) reader.join()
  await until(() => reader.tr?.status === 'open', 3000); await settle(300)
  const n = r.frames.filter((f) => f.kind === 'ops').length
  reader.session.send({ t: 'ops', a: reader.session.actor, ops: [{ a: reader.session.actor, s: 1, l: 1, op: 'set', k: 'title', v: words(2_500_000) }] })
  await settle(400)
  ok(!!reader.tr && r.frames.filter((f) => f.kind === 'ops').length === n, 'a view-only copy sends no edit, whole or in parts')
  A.set('B1', 'still fine')
  ok(await until(() => same(A, B), 5000), 'and the session goes on')
}],
]

void content
let last = ''
const run = sections.map(async ([title, fn]) => {
  const lines: string[] = []
  try {
    await fn((c, m) => { checks++; if (!c) failures++; lines.push(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) })
  } catch (e) { checks++; failures++; lines.push(`  FAIL  could not run: ${String((e as Error)?.message ?? e).split('\n')[0]}`) }
  return [title, lines] as const
})
for (const r of run) {
  const [title, lines] = await r
  if (title !== last) console.log(`\n${title}`)
  last = title
  console.log(lines.join('\n'))
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
