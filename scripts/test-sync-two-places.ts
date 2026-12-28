#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Two changes in one line are two changes.
//
//   node --no-warnings scripts/test-sync-two-places.ts      (RUNS=2000 for more)
//
// Bold puts a mark before the words and one after them; Replace all changes a line in several places. The differ sent one span,
// from the first change to the last: what stands between them was deleted and written anew. Two people who formatted the same
// words at once had them twice, and what somebody typed into them landed behind. With `places`, which the session asks for, each
// is a change of its own. Without it the engine is the one of every file up to slides 1.4.0 (test-sync-equiv.ts holds that).
//
// The engine alone, two copies, every change made on both sides before either hears of the other. Every letter of a line is
// a letter of its own. The last part has one copy on the engine as it was (lib/sync-baseline-frozen.ts), as files already
// out there are: they must take these edits, and agree.
const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { SyncState } = await import('../slides/src/sync/crdt.ts')
const { SyncState: Before } = await import('./lib/sync-baseline-frozen.ts')

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))
const doc = (html: string): any => ({ format: 'bento/slides', version: 1, title: 't', docId: 'd', slides: [{ id: 's', notes: '', elements: [{ id: 'e', type: 'text', html }] }] })
const plain = (h: string): string => h.replace(/<[^>]*>/g, '')
let whole = 0 // edits that went as the whole text instead: the last writer's would win
class Copy {
  doc: any
  st: any
  constructor(actor: string, html: string, Engine: any = SyncState) { this.doc = doc(html); this.st = new Engine(actor); this.st.adopt(this.doc) }
  get html(): string { return this.doc.slides[0].elements[0].html }
  /** a change, and what is sent for it */
  set(html: string): any[] { const was = copy(this.doc); this.doc.slides[0].elements[0].html = html; const ops = this.st.diff(was, this.doc, { text: true, places: true }); if (ops.some((o: any) => o.op !== 'txt')) whole++; return ops }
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

console.log('\nother words in their place\n')
{
  const Q = `The committee met on Tuesday to discuss the budget for next year.|Several members felt that the proposal was too expensive.|We will ship the new version before the end of the month.|Nobody has tested the backup system since last summer.|Our customers keep asking for a simpler way to pay.|The weather was cold and the train arrived an hour late.|Please send the signed contract to the office by Friday.|She wrote three novels while living in a small village.`.split('|')
  const at = (s: string): string => `Start. ${s} End.`, core = (s: string): string => s.slice(6, -6) // (the ends may be shared with what stands around)
  let mixed = 0, n = 0, cut = 0, m = 0
  for (const from of Q) for (const a of Q) {
    if (a === from) continue
    for (const b of Q) if (b !== from && b !== a) { n++; const { html } = both(at(from), at(a), at(b)); if (!html.includes(core(a)) || !html.includes(core(b))) mixed++ }
    m++; if (!both(at(from), at(a), 'Start. End.').html.includes(core(a))) cut++
  }
  ok(!mixed, `two people each put another sentence in its place: both are there whole (${mixed} of ${n} mixed)`)
  ok(!cut, `one does, the other deletes the sentence: the new one is whole (${cut} of ${m} not)`)
  const w = both('we go in now', 'we go right outside the building now', 'we go now').html
  ok(w.includes('right outside the building'), `a short word replaced by many, and deleted by the other: ${w}`)
  const e = both('1 abc😀def 2', '1 Xabc😁defY 2', '1 abcdef 2').html
  ok(!/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(e), `an emoji replaced by its neighbour, and deleted: never half of one (${e})`)
}

console.log('\nthrough the session the apps use\n')
{
  const { Client, relayOf, settle, sharedDoc, textEl } = await import('./lib/live-room.ts') as any
  const d = await sharedDoc(); d.slides[0].elements = [textEl('e', 'abcdefgh')]; relayOf(d)
  const A = new Client(d).join(), B = new Client(d).join(); await settle(500)
  const line = (c: any): any => c.store.doc.slides[0].elements[0]
  A.edit((x: any) => { x.slides[0].elements[0].html = 'ab<b>cdef</b>gh' }); B.edit((x: any) => { x.slides[0].elements[0].html = 'abc<i>defg</i>h' }); await settle(1200)
  ok(line(A).html === line(B).html && plain(line(A).html) === 'abcdefgh', `two people format the same words at once: they are there once (${line(A).html})`)
  A.leave(); B.leave()
}

console.log('\nlong paragraphs\n')
{
  const text = (n: number): string => Array.from({ length: n }, (_, i) => 'the quick brown fox jumps over a lazy dog, '[(i * 7 + (i >> 4)) % 43]).join('')
  for (const size of [1990, 2010, 20_000, 200_000]) {
    const t = text(size), t0 = performance.now(), r = both(t, `<b>${t}</b>`, `${t.slice(0, 9)}<i>${t.slice(9, -9)}</i>${t.slice(-9)}`), ms = performance.now() - t0
    ok(r.same && plain(r.html) === t && r.ops === 2, `${size} characters, one makes them bold, one italic: there ${plain(r.html).length / size} times, ${r.ops} ops (${ms.toFixed(0)} ms for both)`)
  }
  const t = 'a cat sat on the mat, and nobody minded that it did so there. '.repeat(100), all = both(t, t.replaceAll('cat', 'dog'), t + 'END')
  ok(all.same && all.html === t.replaceAll('cat', 'dog') + 'END' && all.ops === 100, `Replace all in 100 places of it, and somebody types at the end (${all.ops} ops)`)
  const near = 'cat sat '.repeat(100), as = both(near, near.replaceAll('cat', 'dog'), near + 'END')
  ok(as.same && as.html.endsWith('END') && as.ops === 1, `in 100 places close together it goes as a whole (${as.ops} op)`)
  const A = new Copy('aa', text(20_000)), k: number[] = []
  for (let i = 0; i < 60; i++) { const h = A.html, at = 5000 + i, t0 = performance.now(); A.set(h.slice(0, at) + 'x' + h.slice(at)); k.push(performance.now() - t0) }
  k.sort((a, b) => a - b); console.log(`  time  a key in 20,000 characters: ${k[30].toFixed(1)} ms in the engine, the slowest ${k[59].toFixed(1)} (report only)`)
}

let seed = 5
const rnd = (n: number): number => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n }

// Two people's tags can cross: <b>c<i>def</b>g</i>. A browser copes. What reads the text without one must, too.
console.log('\nread without a browser\n')
{
  const { plainText } = await import('../spaces/src/exportcommon.ts') as any, { htmlToMd, parseRuns } = await import('../spaces/src/marks.ts') as any
  const { plainText: spoken } = await import('../slides/src/a11y.ts') as any, { htmlToPlain } = await import('../slides/src/outline.ts') as any
  const line = 'the quick brown fox jumps over the lazy dog', tags = ['strong', 'em', 'u', 's', 'mark class="sp-bg-red"', 'span class="sp-fg-blue"', 'a href="https://x.example/1"', 'code']
  const wrap = (): string => { const t = tags[rnd(tags.length)], a = rnd(line.length - 1), b = a + 1 + rnd(line.length - a - 1); return `${line.slice(0, a)}<${t}>${line.slice(a, b)}</${t.split(' ')[0]}>${line.slice(b)}` }
  const wrong: Record<string, number> = { merged: 0, crossed: 0, slides: 0, 'slides, notes': 0, spaces: 0, Markdown: 0 }
  for (let r = 0; r < 1000; r++) {
    const { html } = both(line, wrap(), wrap()), open: string[] = []
    for (const [, c, n] of html.matchAll(/<(\/?)(\w+)[^>]*>/g)) if (!c) open.push(n); else if (open.pop() !== n) { wrong.crossed++; break }
    if (plain(html) !== line) wrong.merged++
    if (spoken(html) !== line) wrong.slides++
    if (htmlToPlain(html) !== line) wrong['slides, notes']++
    if (plainText(html) !== line) wrong.spaces++
    if (htmlToMd(html).replace(/<[^>]*>|\]\([^)]*\)|[*~`[]/g, '') !== line) wrong.Markdown++
  }
  const { crossed, ...bad } = wrong
  ok(crossed > 100 && Object.values(bad).every((n) => !n), `1000 lines that two people formatted, ${crossed} with crossed tags: every reader has the words once (${JSON.stringify(bad)})`)
  const has = (h: string, w: string): string => parseRuns(h).find((r: any) => r.text.includes(w))?.marks.map((m: any) => m.tag + m.attrs.replace(/.*"(.*)".*/, ' $1')).join() ?? ''
  const two = both('make it red', 'make <span class="sp-fg-red">it</span> red', 'make <span class="sp-fg-blue">it</span> red').html
  const inner = /<span class="sp-fg-(\w+)">it/.exec(two)?.[1]
  ok(plain(two) === 'make it red' && has(two, 'it') === `span sp-fg-${inner}`, `spaces: two colours for one word: an export has the one the screen shows (${two})`)
  ok(has('<a href="https://x.example/1">go <a href="https://x.example/2">there</a></a>', 'there') === 'a https://x.example/2', 'and of two links the one that a click follows')
}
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
  // (where less stays between two changes than they are long, it counts as chance and goes with them: that is what is left)
  const n = RUNS * 3
  if (E2 === SyncState) ok(!lost && twice * 25 < n && order * 12 < n, `${name}: no letter gone (${lost}); there twice in ${twice} of ${n}, out of order in ${order} (795 and 692 of 1200 when all went as one change)`)
  else ok(!lost, `${name}: no letter gone (${lost}); there twice in ${twice} of ${RUNS * 3}, by the old one's edits`)
}
ok(!whole, `no edit fell back to the whole text (${whole})`)
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
