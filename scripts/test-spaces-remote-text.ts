#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Where a caret goes when somebody else edits the line.
//
//   node scripts/test-spaces.mjs remote-text
//
// The browser half is scripts/test-spaces-remote-edit-browser.mjs. This is the
// arithmetic under it, where thousands of cases cost nothing:
//   1. a caret kept by letter (spaces/src/remotetext.ts), against the REAL sync
//      engine: two copies edit one line at random, every letter unlike every
//      other, and the caret must stay beside its own letter, or beside the
//      nearest one left of it when that letter is deleted;
//   2. two, three and four people in one table, which travels as one value:
//      edits crossing at random, and every letter of all on every side;
//   3. planted: a caret kept by NUMBER fails these rows.
import { SyncState, elKey } from '../spaces/src/sync/crdt.ts'
import type { SpacesDoc } from '../spaces/src/model.ts'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
let seed = 11
const rnd = (n: number): number => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n }
let next = 0x4e00
const letter = (): string => String.fromCharCode(next++ > 0x9f00 ? (next = 0x4e00) : next)
const doc = (html: string): SpacesDoc => ({
  format: 'bento/spaces', version: 1, title: 't', home: 'p', docId: 'd', theme: {},
  pages: [{ id: 'p', title: 'Page', blocks: [{ id: 'b', type: 'p', html }, { id: 'c', type: 'p', html: 'second' }, { id: 'e', type: 'p', html: 'third' }] }, { id: 'q', title: 'Q', blocks: [{ id: 'qb', type: 'p', html: 'other' }] }],
} as unknown as SpacesDoc)
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

// caught, so that a tree from before this existed says so in a row
const arrival = await import('../spaces/src/arrival.ts').catch(() => null)
const text = await import('../spaces/src/remotetext.ts').catch(() => null)
if (!arrival || !text) { ok(false, 'spaces keeps a caret by letter'); process.exit(1) }
const { TableWatch } = (await import('../spaces/src/tablewatch.ts').catch(() => null))!
const { htmlUnits, letterBefore, moveUnit, unitAfter, unitsOf, writtenSince } = text

console.log('\nunits\n')
ok(unitsOf('<b>') === 0 && unitsOf('<br>') === 1 && unitsOf('&amp;') === 1 && unitsOf('&#x1f600;') === 2 && unitsOf('a') === 1, 'a tag is nothing, a <br> and an entity one, an astral entity two')
ok(htmlUnits('a<b>b&amp;</b><br>c') === 5, 'a line counts the letters a person sees')
ok(moveUnit('hello', 'oh hello', 2) === 5 && moveUnit('hello', 'hello you', 5) === 5 && moveUnit('hello', 'ho', 3) === 1, 'from the text alone: with its side, and to the start of what was replaced')

console.log('\na caret kept by letter, through the engine\n')
{
  let wrong = 0, byNumber = 0, unknown = 0, runs = 0
  for (let k = 0; k < 400; k++) {
    const first = Array.from({ length: 4 + rnd(12) }, letter).join('')
    const A = doc(first), B = doc(first)
    const sa = new SyncState('aa'), sb = new SyncState('bb')
    sa.adopt(A as never); sb.adopt(B as never)
    const edit = (d: SpacesDoc, s: SyncState): unknown[] => {
      const was = clone(d), b = d.pages[0].blocks[0]
      const h = [...b.html!]
      if (rnd(3) && h.length) h.splice(rnd(h.length), rnd(3), ...(rnd(2) ? [letter()] : []))
      else h.splice(rnd(h.length + 1), 0, ...Array.from({ length: 1 + rnd(4) }, letter))
      b.html = h.join('')
      return s.diff(was as never, d as never, { text: true })
    }
    for (let i = 0; i < 6; i++) {
      const mine = edit(B, sb)
      const theirs = edit(A, sa)
      const html = B.pages[0].blocks[0].html!
      const u = rnd(html.length + 1)
      const key = elKey('p', 'b')
      const id = letterBefore(sb.txt[key]?.toks ?? [], html, u)
      sb.apply(B as never, theirs as never)
      sa.apply(A as never, mine as never)
      const now = B.pages[0].blocks[0].html!
      runs++
      if (id === null) { unknown++; continue }
      const at = unitAfter(sb.txt[key].toks, id)
      // after its own letter; that one deleted, between the nearest ones left on
      // each side (what they typed in its place may come before or after)
      let want = 0, upTo = now.length
      for (let j = u; j > 0; j--) { const x = now.indexOf(html[j - 1]); if (x >= 0) { want = x + 1; break } }
      if (u === 0 || now.includes(html[u - 1])) upTo = want
      else for (let j = u; j < html.length; j++) { const x = now.indexOf(html[j]); if (x >= 0) { upTo = x; break } }
      if (at === null || at < want || at > upTo) wrong++
      if (Math.min(u, now.length) !== want) byNumber++
    }
  }
  ok(runs === 2400 && unknown < runs / 4, `${runs} edits crossed (${unknown} where the engine had no letters yet)`)
  ok(wrong === 0, `the caret is beside its own letter every time (${wrong} wrong)`)
  ok(byNumber > 200, `planted: a caret kept by number is elsewhere in ${byNumber}`)
}

ok(JSON.stringify(writtenSince([{ id: 's3.me.0', t: 'a' }, { id: '9.me.0', t: 'b' }, { id: '9.you.0', t: 'c' }, { id: '4.me.0', t: 'd' }, { id: '10.me.0', t: 'e', d: 1 }, { id: '11.me.0', t: 'f' }], 'me', 5, '9.you.0')) === '{"html":"bf","before":1}', 'what I wrote since: not what the line started with, not theirs, not older, not what I took out again')

console.log('\na table, which travels whole\n')
{
  const g = (s: string): string[][] => s.split('/').map((r) => r.split(','))
  const S = (x: unknown): string => JSON.stringify(x)
  /** what a copy that had `from`, left it as `mine`, makes of `theirs` */
  const keep = (from: string, mine: string, theirs: string, alone = true): string => {
    const w = new TableWatch(g(from))
    w.local(g(mine), 100)
    return S(w.arrive(g(theirs), 'you', alone, 200) ?? g(theirs))
  }
  const G = (x: string): string => S(g(x))
  ok(keep('a,b/c,d', 'a1,b/c,d', 'a,b/c,dX') === G('a1,b/c,dX'), 'their cell and mine, theirs made before mine arrived: both')
  ok(keep('a,b/c,d', 'a1,b/c,d', 'a,bY/c,dX') === G('a1,bY/c,dX'), 'two of theirs in one go, and mine')
  ok(keep('a,b/c,d', 'a1,b/c,d', 'a,b/c,d') === G('a,b/c,d'), 'they took my letter out: it is out')
  ok(keep('a,b/c,d', 'a1,b/c,d', 'aZ,b/c,dX') === G('aZ,b/c,dX'), 'they wrote in my cell: theirs stands')
  ok(keep('a,b/c,d', 'a1,b/c,d', 'a,b/n,n/c,d') === G('a1,b/n,n/c,d'), 'a row of theirs, and a letter of mine they had not seen')
  ok(keep('a,b/c,d', 'a,b/n,n/c,d', 'a,b/c,dX') === G('a,b/n,n/c,dX'), 'a row of mine, and a letter of theirs made without it')
  ok(keep('a,b/c,d', 'a,b/fromA,/c,d', 'a,b/fromB,/c,d') === G('a,b/fromA,/fromB,/c,d') || keep('a,b/c,d', 'a,b/fromA,/c,d', 'a,b/fromB,/c,d') === G('a,b/fromB,/fromA,/c,d'), 'a row of mine and a row of theirs: both')
  ok(keep('apples,/pears,', 'apples,5/pears,', 'pears,/apples,5') === G('pears,/apples,5') && keep('apples,/pears,', 'apples,5/pears,', 'pears,/apples,') === G('pears,/apples,5'), 'rows in another order, seen or not: my number stays with its row')
  ok(keep('a,b/c,d', 'a,b,k/c,d,k', 'a,b/c,dX') === G('a,b,k/c,dX,k'), 'a column of mine')

  // copies typing into their own cells and adding rows, edits crossing at random
  const sim = (copies: number): { lost: number; rows: number; apart: number; edits: number } => {
    let lost = 0, rows = 0, apart = 0, edits = 0
    const home = [['a', 'f'], ['b', 'g'], ['c', 'h'], ['d', 'e']]
    for (let k = 0; k < 250; k++) {
      const start = g('T1,T2,T3,T4/a,b,c,d/e,f,g,h')
      const C = Array.from({ length: copies }, (_, i) => ({ i, g: clone(start), w: new TableWatch(start), inbox: Array.from({ length: copies }, () => [] as Array<{ g: string[][]; l: number; a: number }>), reg: [0, 0], clock: 0, dirty: false }))
      let now = 0
      const typed = C.map(() => ['', '']), mark = C.map(() => '')
      const send = (x: (typeof C)[0]): void => {
        if (!x.dirty) return
        x.dirty = false; x.reg = [++x.clock, x.i]; edits++
        for (const y of C) if (y !== x) y.inbox[x.i].push({ g: clone(x.g), l: x.clock, a: x.i })
      }
      const take = (x: (typeof C)[0], from: number): void => {
        const m = x.inbox[from].shift()
        if (!m) return
        send(x) // the engine sends what is unsent before it applies
        x.clock = Math.max(x.clock, m.l)
        if (m.l < x.reg[0] || (m.l === x.reg[0] && m.a < x.reg[1])) return // an older value loses
        x.reg = [m.l, m.a]
        x.w.local(x.g, now)
        const out = x.w.arrive(m.g, 'c' + m.a, copies === 2, now)
        x.g = out ?? clone(m.g)
        if (out) { x.dirty = true; send(x) }
      }
      for (let s = 0; s < 30 * copies; s++) {
        now += 40
        const x = C[rnd(copies)], r = rnd(6)
        if (r < 2) take(x, rnd(copies))
        else if (r === 2) send(x)
        else if (!mark[x.i] && rnd(12) === 0) { mark[x.i] = `R${x.i}w`; x.g.splice(1 + rnd(x.g.length), 0, [mark[x.i], '', '', '']); x.w.local(x.g, now); x.dirty = true } else for (let q = 0; q < 1 + Number(rnd(3) === 0); q++) {
          const row = x.g.find((l) => l.some((v) => v.startsWith(home[x.i][q])))
          if (!row) continue
          const c = String.fromCharCode(65 + rnd(26))
          row[row.findIndex((v) => v.startsWith(home[x.i][q]))] += c
          typed[x.i][q] += c; x.w.local(x.g, now); x.dirty = true
        }
      }
      for (let n = 0, busy = true; busy && n < 600; n++) {
        busy = false
        for (const x of C) { if (x.dirty) { send(x); busy = true } for (let f = 0; f < copies; f++) if (x.inbox[f].length) { take(x, f); busy = true } }
      }
      if (C.some((x) => S(x.g) !== S(C[0].g))) apart++
      if (C.some((x) => home[x.i].some((h, q) => !C[0].g.some((l) => l.includes(h + typed[x.i][q]))))) lost++
      if (C.some((x) => mark[x.i] && C[0].g.filter((l) => l[0] === mark[x.i]).length !== 1)) rows++
    }
    return { lost, rows, apart, edits: Math.round(edits / 250) }
  }
  for (const n of [2, 3, 4]) {
    const q = sim(n)
    ok(!q.lost && !q.rows && !q.apart && q.edits < 60, `${n} people in one table, 250 random crossings: every letter, every row once, the same everywhere, and then quiet (${JSON.stringify(q)})`)
  }

}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
