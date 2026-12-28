#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Two changes in one line are two changes.
//
//   node --no-warnings scripts/test-sync-two-places.ts      (RUNS=2000 for more)
//
// Bold puts a mark before the words and one after them; Replace all changes a line in several places. The differ sent one span,
// from the first change to the last: what stands between them was deleted and written anew. Two people who formatted the same
// words at once had them twice, and what somebody typed into them landed behind.
//
// The engine alone, two copies, every change made on both sides before either hears of the other. Every letter of a line is
// a letter of its own. The last part has one copy on the engine as it was (lib/sync-baseline-frozen.ts), as files already
// out there are: they must take these edits, and agree.
import { SyncState } from '../slides/src/sync/crdt.ts'
import { SyncState as Before } from './lib/sync-baseline-frozen.ts'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))
const doc = (html: string): any => ({ format: 'bento/slides', version: 1, title: 't', docId: 'd', slides: [{ id: 's', notes: '', elements: [{ id: 'e', type: 'text', html }] }] })
const plain = (h: string): string => h.replace(/<[^>]*>/g, '')
class Copy {
  doc: any
  st: any
  constructor(actor: string, html: string, Engine: any = SyncState) { this.doc = doc(html); this.st = new Engine(actor); this.st.adopt(this.doc) }
  get html(): string { return this.doc.slides[0].elements[0].html }
  /** a change, and what is sent for it */
  set(html: string): any[] { const was = copy(this.doc); this.doc.slides[0].elements[0].html = html; return this.st.diff(was, this.doc, { text: true }) }
  hear(ops: any[]): void { this.st.apply(this.doc, copy(ops)) }
}
/** both change `from` at once, then hear of each other */
function both(from: string, a: string, b: string, E1: any = SyncState, E2: any = SyncState): { html: string; same: boolean; ops: number } {
  const A = new Copy('aa', from, E1), B = new Copy('bb', from, E2), x = A.set(a), y = B.set(b)
  A.hear(y); B.hear(x)
  return { html: A.html, same: A.html === B.html, ops: x.length }
}

console.log('\nthe same words at once\n')
for (const [name, a, b, want] of [
  ['both make cdef bold', 'ab<b>cdef</b>gh', 'ab<b>cdef</b>gh', 'abcdefgh'],
  ['one bold cdef, one italic defg', 'ab<b>cdef</b>gh', 'abc<i>defg</i>h', 'abcdefgh'],
  ['one bold cdef, one types XY inside', 'ab<b>cdef</b>gh', 'abcdXYefgh', 'abcdXYefgh'],
  ['one replaces two letters, one types between them', 'a1cdef2h', 'abcdXYefgh', 'a1cdXYef2h'],
]) {
  const r = both('abcdefgh', a, b)
  ok(r.same && plain(r.html) === want, `${name}: ${r.html}`)
}
{
  const r = both('abcdefgh', 'abXcdefgh', 'abcdefgh!')
  ok(r.ops === 1 && r.html === 'abXcdefgh!', 'one change is one op, as before')
  const long = Array.from({ length: 1500 }, (_, i) => 'the quick brown fox jumps '[(i * 7) % 26]).join(''), other = Array.from({ length: 1500 }, (_, i) => 'over a lazy dog and sleeps'[(i * 11) % 26]).join('')
  const t = performance.now(), n = both(long, other, long + '!').ops, ms = performance.now() - t
  ok(n <= 17 && ms < 1500, `another text of the same length altogether: ${n} ops, ${ms.toFixed(0)} ms`)
}

let seed = 5
const rnd = (n: number): number => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n }
let next = 0x4e00
/** one to four changes in a line, in different places, and the letters taken away */
const change = (html: string, gone: Set<string>, made: Set<string>): string => {
  const l = [...html]
  for (let k = 1 + rnd(4); k > 0; k--) {
    const at = rnd(l.length + 1)
    if (rnd(3) === 0) for (const x of l.splice(at, 1 + rnd(2))) gone.add(x)
    else { const w = Array.from({ length: 1 + rnd(3) }, () => String.fromCharCode(next = next >= 0x9f00 ? 0x4e00 : next + 1)); w.forEach((x) => made.add(x)); l.splice(at, 0, ...w) }
  }
  return l.join('')
}
const RUNS = Number(process.env.RUNS ?? 400)
for (const [name, E2] of [['two copies', SyncState], ['one of them on the engine as it was', Before]] as const) {
  let apart = 0, lost = 0, twice = 0, order = 0
  for (let r = 0; r < RUNS; r++) {
    const from = Array.from({ length: 6 + rnd(20) }, () => String.fromCharCode(next = next >= 0x9f00 ? 0x4e00 : next + 1)).join('')
    const A = new Copy('aa', from), B = new Copy('bb', from, E2)
    for (let round = 0; round < 3; round++) {
      const base = A.html, gone = new Set<string>(), made = new Set<string>(), a = change(base, gone, made), b = change(base, gone, made)
      const x = A.set(a), y = B.set(b)
      A.hear(y); B.hear(x)
      if (A.html !== B.html) { apart++; break }
      const have = [...A.html], once = new Set(have)
      if (once.size !== have.length) twice++
      if ([...base, ...made].some((l) => !gone.has(l) && !once.has(l))) lost++
      const kept = [...a].filter((l) => once.has(l)), at = kept.map((l) => have.indexOf(l))
      if (at.some((v, i) => i && v < at[i - 1])) order++
    }
  }
  ok(!apart, `${name}, ${RUNS} runs of up to four changes on each side: the same on both (${apart} not)`)
  // (where little of the old text stays between the changes, letters both have there count as chance: that is what is left)
  const n = RUNS * 3
  if (E2 === SyncState) ok(!lost && twice * 200 < n && order * 50 < n, `${name}: no letter gone (${lost}); there twice in ${twice} of ${n}, out of order in ${order} (795 and 692 of 1200 when all went as one change)`)
  else ok(!lost, `${name}: no letter gone (${lost}); there twice in ${twice} of ${RUNS * 3}, by the old one's edits`)
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
