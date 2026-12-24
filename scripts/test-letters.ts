#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// What became of every letter that was typed.
//
//   node --no-warnings scripts/test-letters.ts            the cases found so far, and 300 lives
//   node --no-warnings scripts/test-letters.ts --long     thousands
//
// Two to four copies of a document live a random life: letters are typed and deleted, items
// are added and deleted, edits arrive late, copies are saved and reopened and merged. Every
// letter is a character of its own, and what a person did to it is written down. In the end,
// when all have met, for each engine by itself:
//   - all copies are equal;
//   - no letter that somebody deleted is there;
//   - none is missing that nobody deleted, in an item nobody deleted, more than when the same
//     engine sends its late edits just as they were made. (A few are lost then too.)
// No life is left out. A comparison with another engine has to leave out those in which the
// two show different text on the way, and faults of withoutGone (crdt.ts) were in those: a
// new item went out with its present text, a blank letter without its delete, and an edit
// that was only waiting for another one was taken for one of something deleted.
const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const Older = (await import('./lib/sync-baseline-frozen.ts') as any).SyncState // slides', as shipped long ago
const ENGINES: Record<string, any> = { slides: (await import('../slides/src/sync/crdt.ts') as any).SyncState, type: (await import('../type/src/sync/crdt.ts') as any).SyncState }

let checks = 0, failures = 0
const ok = (c: unknown, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))
const sorted = (x: any): any => (x && typeof x === 'object' ? (Array.isArray(x) ? x.map(sorted) : Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])]))) : x)

/** one life; `asMade`: late edits go out as they were made */
function live(app: string, mixed: boolean, seed: number, asMade: boolean) {
  let state = seed % 2147483646 + 1
  const rnd = (n: number) => Math.floor((state = (state * 48271) % 2147483647) / 2147483647 * n)
  const pick = <T>(a: T[]): T => a[rnd(a.length)]
  for (let i = 0; i < 4; i++) rnd(1)
  const flat = app === 'type', text = flat ? 'text' : 'html'
  const item = (id: string) => (flat ? { id, kind: 'p', text: '' } : { id, type: 'text', html: '' })
  const base: any = flat ? { title: 'd', body: [item('a'), item('b')] } : { title: 'd', theme: {}, slides: ['a', 'b'].map((x, i) => ({ id: `s${i}`, background: '#fff', notes: '', elements: [item(x)] })) }
  const homes = (d: any): any[][] => (flat ? [d.body] : d.slides.map((s: any) => s.elements)), items = (d: any): any[] => homes(d).flat()
  const typed = new Map<string, string>(), deleted = new Set<string>(), gone = new Set<string>()
  let letter = 0x4e00, made = 0, opened = 0
  const n = 2 + rnd(3)
  const copies = Array.from({ length: n }, (_, i) => { const E = mixed && i % 2 ? Older : ENGINES[app], st = new E(`c${opened++}`), doc = copy(base); st.adopt(doc); return { E, st, doc, log: [] as any[] } })
  type Copy = (typeof copies)[0]
  const send = (a: Copy, b: Copy) => {
    const late = a.log.filter((o) => o.s > (b.st.vv[o.a] ?? 0)), ops = copy(a.E === Older || asMade ? late : a.st.withoutGone(a.doc, late))
    b.st.apply(b.doc, ops)
    for (const o of ops) if (!b.log.some((x) => x.a === o.a && x.s === o.s)) b.log.push(o)
  }
  const merge = (a: Copy, b: Copy) => b.st.mergeSnapshot(b.doc, copy(a.doc), copy(a.st.toJSON()))
  for (let step = 0; step < 60; step++) {
    const what = rnd(14), i = rnd(n), to = (i + 1 + rnd(n - 1)) % n, me = copies[i]
    if (what < 8) {
      const was = copy(me.doc), e = pick(items(me.doc)), how = rnd(12)
      if (how < 6 && e) { const at = rnd(e[text].length + 1), c = String.fromCharCode(letter++); typed.set(c, e.id); e[text] = e[text].slice(0, at) + c + e[text].slice(at) }
      else if (how < 9 && e?.[text]) { const at = rnd(e[text].length); deleted.add(e[text][at]); e[text] = e[text].slice(0, at) + e[text].slice(at + 1) }
      else if (how === 9) pick(homes(me.doc))?.push(item(`n${++made}`))
      else if (how === 10 && items(me.doc).length > 1) { const h = homes(me.doc).find((h) => h.includes(e))!; h.splice(h.indexOf(e), 1); gone.add(e.id) }
      else if (e) e.x = rnd(99)
      me.log.push(...copy(me.st.diff(was, me.doc, { text: true })))
    } else if (what < 11) send(me, copies[to])
    else if (what === 11) merge(me, copies[to])
    else { const doc = copy(me.doc), st = me.E.fromJSON(`c${opened++}`, copy(me.st.toJSON())); st.adopt(doc); copies[i] = { E: me.E, st, doc, log: [] } }
  }
  for (let round = 0; round < 3; round++) for (const a of copies) for (const b of copies) if (a !== b) { send(a, b); merge(a, b) }
  const ends = new Set(copies.map((c) => JSON.stringify(sorted(c.doc)))), out = { apart: ends.size > 1 ? 1 : 0, lost: 0, back: 0, typed: typed.size }
  for (const c of copies) {
    const all = items(c.doc).map((e) => e[text]).join('')
    for (const [l, at] of typed) if (!deleted.has(l) && !gone.has(at) && !all.includes(l)) out.lost++
    for (const l of deleted) if (all.includes(l)) out.back++
  }
  return out
}

/** lives in which one of the two faults showed */
const FOUND: Record<string, number[]> = { 'slides ': [888002664, 899002697, 1383004149, 2305006915], 'slides mixed': [888002664, 899002697, 1383004149], 'type ': [888002664, 2139006417, 2854008562, 3344010032] }
const long = process.argv.includes('--long'), count = Number(process.env.LIVES) || (long ? 6000 : 100)
for (const [name, found] of Object.entries(FOUND)) {
  const [app, mixed] = name.split(' '), sum = { apart: 0, lost: 0, back: 0, typed: 0 }, before = { ...sum }, bad: number[] = []
  const seeds = [...found, ...Array.from({ length: count }, (_, i) => 1000003 * (i + 1) + (long ? 500009 : 0))]
  for (const seed of seeds) {
    const now = live(app, !!mixed, seed, false), was = live(app, !!mixed, seed, true)
    for (const k of ['apart', 'lost', 'back', 'typed'] as const) { sum[k] += now[k]; before[k] += was[k] }
    if (now.apart || now.back || now.lost > was.lost) bad.push(seed)
  }
  ok(!bad.length && sum.typed > count * 5, `${app}${mixed ? ', half the copies on an older engine' : ''}: ${seeds.length} lives, ${sum.typed} letters: ${sum.apart} not equal in the end, ${sum.back} deleted letters back, ${sum.lost} lost (${before.lost} when sent as made)${bad.length ? `; seeds ${bad.slice(0, 6).join(', ')}` : ''}`)
}
// Somebody who joins, and gets one copy's log and nothing else: emptied, it must make the
// same document as when it is sent as it was made. Deletes are undone here, too.
function joiner(seed: number, level: boolean): boolean {
  let state = seed % 2147483646 + 1, made = 0
  const rnd = (n: number) => (state = (state * 48271) % 2147483647) % n, pick = <T>(a: T[]): T => a[rnd(a.length)]
  for (let i = 0; i < 4; i++) rnd(9)
  const el = (id: string, html: string) => ({ id, type: 'text', x: 1, html })
  const base = { title: 'd', theme: {}, slides: [{ id: 's1', background: '#f', notes: 'a', elements: [el('a', 'one two'), el('c', 'see')] }, { id: 's2', background: '#f', notes: 'b', elements: [el('b', 'bee')] }] }
  const open = (name: string, E = ENGINES.slides) => { const c = { doc: copy(base) as any, st: new E(name), log: [] as any[], undo: [] as any[], name }; c.st.adopt(c.doc); return c }
  type C = ReturnType<typeof open>
  const edit = (c: C, f: (d: any) => void) => {
    const was = copy(c.doc); f(c.doc); const ops = copy(c.st.diff(was, c.doc, { text: true })) as any[]; c.log.push(...ops)
    const again = ops.flatMap((o) => (o.op === 'ins' && o.kind === 'slide' ? [o.id] : [])); if (again.length) c.st.restoreLimbo(c.doc, again) // as the session does
  }
  const get = (c: C, ops: any[]) => { for (const o of ops) if (!c.log.some((x) => x.a === o.a && x.s === o.s)) c.log.push(copy(o)); c.st.apply(c.doc, copy(ops)) }
  const lacks = (a: C, b: C) => a.log.filter((o) => o.s > (b.st.vv[o.a] ?? 0))
  const all = ['a', 'b', 'c'].slice(0, 2 + rnd(2)).map((n) => open(n))
  for (let step = 0; step < 25; step++) {
    const c = pick(all)
    if (rnd(10) >= 7) { const to = pick(all); if (to !== c) get(to, lacks(c, to)); continue }
    if (rnd(5) === 0 && c.undo.length) { const back = c.undo.pop(); edit(c, (d) => { for (const k of Object.keys(d)) delete d[k]; Object.assign(d, copy(back)) }); continue }
    c.undo.push(copy(c.doc))
    edit(c, (d) => {
      const s = pick(d.slides) as any, e = s && pick(s.elements) as any
      switch (rnd(8)) {
        case 0: d.slides.splice(rnd(d.slides.length + 1), 0, { id: `n${++made}${c.name}`, notes: 'N', elements: [el(`x${made}`, 'new'), el(`y${made}`, 'too')] }); break
        case 1: if (d.slides.length > 1) d.slides.splice(rnd(d.slides.length), 1); break
        case 2: s?.elements.push(el(`e${++made}${c.name}`, 'more')); break
        case 3: if (e) s.elements.splice(s.elements.indexOf(e), 1); break
        case 4: if (e) e.x = rnd(9); break
        case 5: if (s) s.notes = `o${rnd(99)}`; break
        default: if (e) { const at = rnd(e.html.length + 1); e.html = e.html.slice(0, at) + pick(['foo', 'bar ', 'x']) + e.html.slice(at + rnd(3)) }
      }
    })
  }
  if (level) for (let i = 0; i < 2; i++) for (const a of all) for (const b of all) if (a !== b) get(b, lacks(a, b))
  const from = pick(all), made1 = open('j'), late = open('j'), old = open('j', Older)
  get(made1, from.log); for (const j of [late, old]) get(j, from.st.withoutGone(from.doc, from.log))
  if (!level) for (const c of all) for (const j of [made1, late, old]) get(j, lacks(c, j))
  const see = (c: C) => JSON.stringify(sorted(c.doc))
  return see(made1) === see(late) && see(made1) === see(old)
}
/** lives in which a joiner missed something while an edit was emptied without proof */
const MISSED: number[] = [36872527, 37710359, 104213274, 119922624, 252823725, 261620961]
for (const level of [true, false]) {
  const seeds = [...MISSED, ...Array.from({ length: long ? 8000 : 250 }, (_, i) => 7919 + i * 104729)], bad = seeds.filter((s) => !joiner(s, level))
  ok(!bad.length, `somebody who joins${level ? '' : ' while the copies differ'}: ${seeds.length} lives, ${bad.length} with another document than from the edits as they were made${bad.length ? `; seeds ${bad.slice(0, 6).join(', ')}` : ''}`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
