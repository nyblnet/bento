#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Where a caret goes when somebody else edits the line, and what undo takes back.
//
//   node scripts/test-spaces.mjs remote-text
//
// The browser half is scripts/test-spaces-remote-edit-browser.mjs. This is the
// arithmetic under it, where thousands of cases cost nothing:
//   1. a caret kept by letter (spaces/src/remotetext.ts), against the REAL sync
//      engine: two copies edit one line at random, every letter unlike every
//      other, and the caret must stay beside its own letter, or beside the
//      nearest one left of it when that letter is deleted;
//   2. a change of theirs made again in an undo step's text: all of what they
//      typed is in it, and nothing of mine that they did not delete is lost;
//   3. undo through the Store with a collaborator's changes in between, against
//      the document as it would be had I never taken the step;
//   4. planted: a caret kept by NUMBER, and an undo that puts back its snapshot,
//      both fail these rows.
import { SyncState, elKey } from '../spaces/src/sync/crdt.ts'
import { Store } from '../spaces/src/store.ts'
import type { Block, SpacesDoc } from '../spaces/src/model.ts'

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
if (!arrival || !text) { ok(false, 'spaces keeps a caret by letter, and undoes only its own steps'); process.exit(1) }
const { capture, compare } = arrival
const { TableWatch } = (await import('../spaces/src/tablewatch.ts').catch(() => null))!
const { htmlUnits, letterBefore, moveUnit, rebaseGrid, rebaseText, unitAfter, unitsOf, writtenSince } = text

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

console.log('\ntheir change made again in my step\n')
{
  let lost = 0, dropped = 0
  for (let k = 0; k < 4000; k++) {
    const mine = Array.from({ length: rnd(14) }, letter)
    const before = [...mine]
    before.splice(rnd(before.length + 1), rnd(4), ...Array.from({ length: rnd(5) }, letter))
    const after = [...before]
    const typed = Array.from({ length: rnd(4) }, letter)
    const gone = after.splice(rnd(after.length + 1), rnd(3), ...typed)
    const out = rebaseText(before.join(''), after.join(''), mine.join(''))
    if (!out.includes(typed.join(''))) lost++
    if (mine.some((c) => !gone.includes(c) && !out.includes(c))) dropped++
  }
  ok(lost === 0, `4,000 random changes: everything they typed is in it (${lost} not)`)
  ok(dropped === 0, `and nothing of mine they left alone is missing (${dropped})`)
  ok(rebaseText('Bravo: mine', 'Theirs. Bravo: mine', 'Bravo: ') === 'Theirs. Bravo: ', 'words put in front of a line whose end I take back')
  ok(rebaseText('a <b>bold</b> x', 'a <b>bold</b> xy', 'a bold x') === 'a bold xy', 'a mark I take off, a letter they add')
}

{
  const line = 'pick these words out', bold = `<b>${line}</b>`
  let now = bold, step = line
  for (const c of 'HELLO') { const next = now.replace(/(these[A-Z]*)/, `$1${c}`); step = rebaseText(now, next, step); now = next }
  ok(step === 'pick theseHELLO words out', `letters arriving one at a time under a mark I take off: in place, in order (${step})`)
  ok(rebaseText(bold, bold.replace(' out', ''), line) === 'pick these words', 'and what they delete stays deleted')
  let w = 'one two', m = 'one '
  for (const c of '123') { const next = w.replace(/w([0-9]*)/, `w$1${c}`); m = rebaseText(w, next, m); w = next }
  ok(m === 'one 123', `inside a word I take back, theirs stay in order (${m})`)
}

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
  ok(S(rebaseGrid(g('a1,b/c,d'), g('a1,b/n,n/c,dX'), g('a,b/c,d'))) === S(g('a,b/n,n/c,dX')), 'my cell taken back under a row and a letter of theirs')
}

console.log('\nundo with somebody else in the space\n')
{
  type Move = (d: SpacesDoc) => void
  const theirs: Array<[string, Move]> = [
    ['a line of text', (d) => { d.pages[0].blocks.find((b) => b.id === 'c')!.html += ' more' }],
    ['a new line', (d) => { d.pages[0].blocks.push({ id: 'new' + rnd(1e6), type: 'p', html: 'theirs' } as Block) }],
    ['a deleted line', (d) => { d.pages[0].blocks = d.pages[0].blocks.filter((b) => b.id !== 'e') }],
    ['a page title', (d) => { d.pages[0].title += '!' }],
    ['another page', (d) => { d.pages[1].blocks[0].html += '?' }],
    ['a new page', (d) => { d.pages.push({ id: 'pg' + rnd(1e6), title: 'New', blocks: [] } as never) }],
    ['the look', (d) => { (d as unknown as { design: unknown }).design = { name: 'ink' + rnd(9) } }],
  ]
  const steps: Array<[string, (s: Store) => void]> = [
    ['typing', (s) => { for (const c of 'xyz') s.runEdit('b', () => { s.block('b')!.html += c }) }],
    ['a structural step', (s) => s.commit(() => { s.page!.blocks.splice(1, 0, { id: 'mine', type: 'p', html: 'mine' } as Block) })],
    ['a page of mine', (s) => s.commit(() => { s.doc.pages.push({ id: 'mp', title: 'Mine', blocks: [] } as never) })],
  ]
  const land = (s: Store, m: Move): void => {
    const cap = capture(s.doc, null)
    m(s.doc)
    s.reindex()
    s.noteArrival(compare(cap, s.doc), cap)
    s.emit('remote')
  }
  const view = (d: SpacesDoc): string => { const { modified: _m, collab: _c, ...r } = d as unknown as Record<string, unknown>; return JSON.stringify(r) }
  let bad: string[] = [], redo: string[] = [], naive = 0
  for (const [mine, step] of steps) for (const [t1, m1] of theirs) for (const [t2, m2] of theirs) {
    const at = seed
    const s = new Store(doc('first')), plain = doc('first')
    step(s); s.endRun()
    const withMine = clone(s.doc)
    seed = at; land(s, m1); land(s, m2)
    seed = at; m1(plain); m2(plain)
    seed = at; m1(withMine); m2(withMine)
    s.undo()
    if (view(s.doc) !== view(plain)) bad.push(`${mine} / ${t1}, ${t2}`)
    if (view(s.doc) !== view(doc('first'))) naive++
    s.redo()
    if (view(s.doc) !== view(withMine)) redo.push(`${mine} / ${t1}, ${t2}`)
  }
  ok(!bad.length, `my step undone with two changes of theirs after it, 147 ways: the space as if I had never taken it (${bad.length} not${bad.length ? ': ' + bad.slice(0, 3).join('; ') : ''})`)
  ok(!redo.length, `and redone: mine and theirs (${redo.length} not${redo.length ? ': ' + redo.slice(0, 3).join('; ') : ''})`)
  ok(naive === 147, `planted: putting the snapshot back loses theirs (${naive} of 147)`)

  // two steps of mine with letters of theirs before, between and after
  const s = new Store(doc('one'))
  const type = (w: string): void => { for (const c of w) s.runEdit('b', () => { s.block('b')!.html += c }); s.endRun() }
  const them = (w: string): void => { for (const c of w) land(s, (d) => { d.pages[0].blocks[0].html = c + d.pages[0].blocks[0].html }) }
  type(' two'); them('ab'); type(' three'); them('cd')
  ok(s.block('b')!.html === 'dcbaone two three', 'two steps in one line, with theirs around them')
  s.undo(); ok(s.block('b')!.html === 'dcbaone two', 'the second goes')
  s.undo(); ok(s.block('b')!.html === 'dcbaone', 'then the first')
  s.redo(); s.redo(); ok(s.block('b')!.html === 'dcbaone two three', 'and both come back')

  // what I made and they have written in stays
  const k = new Store(doc('one'))
  k.commit(() => { k.page!.blocks.push({ id: 'made', type: 'p', html: 'I made this' } as Block) })
  land(k, (d) => { d.pages[0].blocks.find((b) => b.id === 'made')!.html += ' and I wrote here' })
  k.undo()
  ok(k.block('made')?.html === 'I made this and I wrote here', 'a line I made that somebody wrote in since stays when I undo making it')

  // whole, or refused and said
  const say = (s: Store): (() => number) => { let n = 0; s.onRefused = () => { n++ }; return () => n }
  const both = new Store(doc('one'))
  const told = say(both)
  let part = 0
  both.onPartly = () => { part++ }
  both.commit(() => { both.page!.blocks[1].html = 'older step' })
  both.commit(() => { const b = both.page!.blocks[0] as Block & { done?: boolean; tone?: string }; b.done = true; b.tone = 'tip' })
  both.commit(() => { both.doc.pages.push({ id: 'mine', title: 'Mine', blocks: [{ id: 'mb', type: 'p', html: 'x' }] } as never) })
  land(both, (d) => { d.pages.find((p) => p.id === 'mine')!.blocks[0].html += ' theirs' })
  land(both, (d) => { (d.pages[0].blocks[0] as Block & { tone?: string }).tone = 'warning' })
  land(both, (d) => { d.pages[0].blocks[2].html += ' and theirs' })
  both.undo()
  ok(told() === 1 && both.block('mb')?.html === 'x theirs', 'a page I made and they wrote on: refused, and said')
  both.undo()
  const b0 = (): Block & { done?: boolean; tone?: string } => both.page!.blocks[0] as Block & { done?: boolean; tone?: string }
  ok(told() === 1 && part === 1 && b0().done === undefined && b0().tone === 'warning', 'two plain values in one step, one of them changed by them: mine goes back, theirs stays, and it is said')
  both.undo()
  ok(told() === 1 && part === 1 && both.page!.blocks[1].html === 'second' && both.block('mb')?.html === 'x theirs' && b0().tone === 'warning' && both.page!.blocks[2].html === 'third and theirs', 'the step before them is undone, with nothing to say')
  both.redo()
  ok(both.page!.blocks[1].html === 'older step' && both.block('mb')?.html === 'x theirs', 'and redone')
  both.redo()
  ok(b0().done === true && b0().tone === 'warning', 'and the one after it, but for theirs')

  const kind = new Store(doc('one')), toldK = say(kind)
  kind.commit(() => { kind.page!.blocks[0].type = 'h2'; (kind.page!.blocks[0] as { done?: boolean }).done = true })
  land(kind, (d) => { d.pages[0].blocks[0].type = 'quote' })
  kind.undo()
  ok(toldK() === 1 && kind.page!.blocks[0].type === 'quote' && (kind.page!.blocks[0] as { done?: boolean }).done === true, 'a line both turned into something else: refused whole')

  // a step of mine on one block, a change of theirs to it, ⌘Z: what is there, and was it refused?
  type Any = Record<string, unknown>
  const clash = (start: Any, mine: Any, theirs: Any): { b: Any; refused: number; partly: number } => {
    const d = doc('')
    d.pages[0].blocks[0] = { id: 'b', type: 'p', html: '', ...start } as Block
    const s = new Store(d), refused = say(s)
    let partly = 0
    s.onPartly = () => { partly++ }
    s.commit(() => { Object.assign(s.page!.blocks[0], mine) })
    land(s, (x) => { Object.assign(x.pages[0].blocks[0], theirs) })
    s.undo()
    return { b: s.page!.blocks[0] as unknown as Any, refused: refused(), partly }
  }
  const prop = (value: string): Any => ({ type: 'prop', key: 'status', value, html: `Status: ${value}` })
  const c1 = clash(prop('Todo'), prop('Doing'), prop('Done'))
  ok(c1.refused === 1 && c1.b.value === 'Done' && c1.b.html === 'Status: Done', `one property set by both: theirs, and its text is its value's (${c1.b.html})`)
  const link = (u: string): Any => ({ type: 'link', url: u, html: `<a href="${u}">${u}</a>` })
  const c2 = clash({ ...link('https://a.example/') }, { ...link('https://bee.example/x'), caption: 'mine' }, link('https://sea.example/y'))
  ok(c2.partly === 1 && c2.b.html === link('https://sea.example/y').html && c2.b.caption === undefined, `a link card: their address whole, and my caption goes back (${c2.b.html})`)
  const embed = (p: string): Any => ({ type: 'embed', page: p, html: `<a href="#p/${p}">${p}</a>` })
  const c3 = clash({}, embed('q'), embed('r'))
  ok(c3.refused === 1 && c3.b.type === 'embed' && c3.b.page === 'r' && c3.b.html === embed('r').html, 'a line I turned into an embed, that they point elsewhere: refused whole')
  const c4 = clash({}, { type: 'image', src: 'asset:m' }, { caption: 'theirs' })
  ok(c4.refused === 1 && c4.b.type === 'image' && c4.b.caption === 'theirs', 'a line I turned into a picture, that they give a caption: refused whole')
  const c5 = clash({ html: 'words' }, { type: 'h2' }, { html: 'words, more' })
  ok(c5.refused === 0 && c5.partly === 0 && c5.b.type === 'p' && c5.b.html === 'words, more', 'a line I made a heading, that they write on in: a line again, with their words')
  const grid = (rows: string[][], cols: number[]): Any => ({ type: 'table', rows, cols, html: 'x' })
  const c6 = clash(grid([['a', 'b']], [1, 3]), grid([['', 'a', 'b']], [1, 1, 3]), { cols: [1, 1, 5] })
  ok(c6.refused === 1 && JSON.stringify(c6.b.cols) === '[1,1,5]' && (c6.b.rows as string[][])[0].length === 3, 'a column I added, a width they set since: refused whole')

  const fn = new Store({ ...doc('see[^1]'), footnotes: { 1: 'my note', 2: 'other' } } as SpacesDoc), toldF = say(fn)
  let partF = 0
  fn.onPartly = () => { partF++ }
  fn.commit(() => { fn.page!.blocks[0].html = 'see'; fn.doc.footnotes = { 2: 'other' } })
  land(fn, (d) => { d.footnotes = { 2: 'other, theirs' } })
  fn.undo()
  ok(fn.page!.blocks[0].html === 'see[^1]' && JSON.stringify(fn.doc.footnotes) === '{"1":"my note","2":"other, theirs"}' && toldF() + partF === 0, 'a footnote I took out comes back with its note, and their edit of another stays')
  const list = new Store({ ...doc('x'), fields: [{ key: 'a' }] } as unknown as SpacesDoc), toldL = say(list)
  const keys = (): string => (list.doc as unknown as { fields: Array<{ key: string }> }).fields.map((f) => f.key).join()
  const fields = (d: SpacesDoc, ...k: string[]): void => { (d as unknown as Record<string, unknown>).fields = k.map((key) => ({ key })) }
  list.commit(() => { fields(list.doc); list.page!.blocks[0].html = 'without a' })
  land(list, (d) => fields(d, 'theirs'))
  list.undo()
  ok(toldL() === 1 && keys() === 'theirs' && list.page!.blocks[0].html === 'without a', 'a property I took out, the list changed since: refused whole, so no value is left without its property')

  const r2 = new Store(doc('one')), told2 = say(r2)
  r2.commit(() => { r2.page!.blocks.splice(1, 1) }) // I delete a line
  r2.undo()
  land(r2, (d) => { d.pages[0].blocks.find((b) => b.id === 'c')!.html += ' theirs' })
  r2.redo()
  ok(told2() === 1 && r2.block('c')?.html === 'second theirs', 'a redo that would delete what they have written is refused too')

  const gone = new Store(doc('one')), told3 = say(gone)
  for (const c of 'abc') gone.runEdit('b', () => { gone.block('b')!.html += c })
  gone.endRun()
  land(gone, (d) => { d.pages[0].blocks.shift() })
  gone.undo()
  ok(told3() === 1 && !gone.block('b'), 'typing in a line they have deleted: nothing left to take back, and it is said')

  // what is put right at once was never theirs: it is not in what undo makes again
  const right = new Store(doc('one'))
  right.on('remote', () => { right.block('c')!.html = 'second, mine'; right.mended = true })
  right.commit(() => { right.block('c')!.html = 'second, mine' }, { scope: 'page' })
  for (const c of 'abc') right.runEdit('b', () => { right.block('b')!.html += c })
  right.endRun()
  land(right, (d) => { d.pages[0].blocks[1].html = 'second'; d.pages[0].blocks[2].html = 'third, theirs' })
  right.undo()
  ok(right.block('b')!.html === 'one' && right.block('c')!.html === 'second, mine' && right.block('e')!.html === 'third, theirs', 'undoing one line leaves alone what was put right in another')

  // a step on a page I have left is redone on that page
  const away = new Store(doc('one'))
  for (const c of 'abc') away.runEdit('b', () => { away.block('b')!.html += c })
  away.endRun(); away.goToPage('q', { push: false }); away.undo(); away.redo()
  ok(away.block('b')!.html === 'oneabc', 'undone from another page, a step redoes the page it was made on')
  // a long typing run of theirs is one entry, not one per letter
  const l = new Store(doc('one'))
  l.commit(() => { l.page!.title = 'T' })
  for (let i = 0; i < 500; i++) land(l, (d) => { d.pages[0].blocks[1].html += 'z' })
  ok((l as unknown as { sinceUndo: { items: unknown[] } }).sinceUndo.items.length === 1, 'five hundred letters of theirs in one line are kept as one change')
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
