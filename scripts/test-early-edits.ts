#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// An edit that arrives before the place it was made in is not lost.
//
//   node --no-warnings scripts/test-early-edits.ts
//
// Ann takes a new box from Cem's snapshot and types in it. Ben gets her edit first and the box
// afterwards, from Cem, who has not seen what she typed. Ben's copy showed an empty box, and the
// next letter he typed replaced her text for everybody; another value she set was never shown.
const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
let checks = 0, failures = 0
const ok = (c: unknown, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))
for (const app of ['slides', 'spaces', 'type', 'draw', 'talk']) {
  // every app that uses the kernel's engine writes and reads what waits
  const { SyncState } = await import(`../${app}/src/sync/crdt.ts`) as any, kids: Record<string, string> = { slides: 'slides', spaces: 'pages', type: 'body', draw: 'pages', talk: 'channels' }, inner: Record<string, string> = { slides: 'elements', spaces: 'blocks', draw: 'shapes', talk: 'messages' }
  const doc = () => ({ title: 'd', [kids[app]]: [] }) as any, d = doc(), st = new SyncState('a'); st.adopt(d)
  st.apply(d, [{ a: 'z', s: 1, l: 5, op: 'set', sl: 'p', k: 'name', v: 'waits' }])
  const again = SyncState.fromJSON('b', copy(st.toJSON())), d2 = copy(d); again.adopt(d2)
  again.apply(d2, [{ a: 'y', s: 1, l: 4, op: 'ins', kind: 'slide', id: 'p', ord: 'k', node: { id: 'p', name: 'first', ...(inner[app] ? { [inner[app]]: [] } : {}) } }])
  ok(d2[kids[app]][0]?.name === 'waits' && !again.toJSON().wait, `${app}: an edit that waits is saved, and has its effect when its place comes`)
}
for (const app of ['slides', 'type']) {
  const { SyncState } = await import(`../${app}/src/sync/crdt.ts`) as any, flat = app === 'type', key = flat ? 'text' : 'html'
  const open = (name: string) => { const c = { st: new SyncState(name), doc: (flat ? { title: 'd', body: [] } : { title: 'd', theme: {}, slides: [{ id: 's', background: '#fff', notes: '', elements: [] }] }) as any }; c.st.adopt(c.doc); return c }
  type C = ReturnType<typeof open>
  const items = (c: C): any[] => (flat ? c.doc.body : c.doc.slides[0].elements)
  const edit = (c: C, f: () => void) => { const was = copy(c.doc); f(); return copy(c.st.diff(was, c.doc, { text: true })) as any[] }
  const merge = (from: C, to: C) => to.st.mergeSnapshot(to.doc, copy(from.doc), copy(from.st.toJSON()))
  const [ann, ben, cem] = ['a', 'b', 'c'].map(open)
  const made = edit(cem, () => items(cem).push(flat ? { id: 'n', kind: 'para', text: 'x' } : { id: 'n', type: 'text', html: 'x' }))
  merge(cem, ann)
  const first = edit(ann, () => { items(ann)[0][key] = 'x first' }), other = edit(ann, () => { items(ann)[0].mark = 7 })
  // the edits that follow the first do not carry the text they start from
  const more = edit(ann, () => { items(ann)[0][key] = 'x first, more' })
  ben.st.apply(ben.doc, copy([...first, ...other])); merge(cem, ben)
  ok(items(ben)[0][key] === 'x first', `${app}: the text shows in the box that came later (“${items(ben)[0][key]}”)`)
  const next = edit(ben, () => { items(ben)[0][key] += ' ben' })
  for (const c of [ann, ben, cem]) c.st.apply(c.doc, copy([...made, ...first, ...other, ...more, ...next]))
  ok([ann, ben, cem].every((c) => items(c)[0][key] === items(ann)[0][key] && /first/.test(items(c)[0][key]) && /, more/.test(items(c)[0][key]) && /ben/.test(items(c)[0][key])), `${app}: and stays when somebody types there (“${items(ben)[0][key]}”)`)
  ok([ann, ben, cem].every((c) => items(c)[0].mark === 7), `${app}: so does another value set there (${items(ben)[0].mark})`)
  // an edit without its start text waits for the snapshot that has it
  const [dan, eva] = ['d', 'e'].map(open)
  merge(ann, dan)
  const last = edit(dan, () => { items(dan)[0][key] += ' LAST' })
  eva.st.apply(eva.doc, copy(last)); merge(ann, eva)
  ok(items(eva)[0][key] === items(dan)[0][key], `${app}: an edit that waited for a snapshot is in the text it brought (“${items(eva)[0][key]}”)`)
}
{
  // what waits is in the state: saved, sent and opened again, also an edit after a gap
  const { SyncState } = await import('../slides/src/sync/crdt.ts') as any, Older = (await import('./lib/sync-baseline-frozen.ts') as any).SyncState
  const base = () => ({ title: 'd', theme: {}, slides: [{ id: 's', background: '#fff', notes: '', elements: [{ id: 'o', type: 'text', html: 'old' }] }] }) as any
  const open = (name: string, E = SyncState) => { const c = { st: new E(name), doc: base() }; c.st.adopt(c.doc); return c }
  const edit = (c: any, f: (d: any) => void) => { const was = copy(c.doc); f(c.doc); return copy(c.st.diff(was, c.doc, { text: true })) as any[] }
  const again = (c: any, name: string, E = SyncState) => { const n = { st: E.fromJSON(name, copy(c.st.toJSON())), doc: copy(c.doc) }; n.st.adopt(n.doc); return n }
  const texts = (c: any) => c.doc.slides[0].elements.map((e: any) => e.html).join('|')
  const ann = open('a'), els = (d: any) => d.slides[0].elements
  const box = edit(ann, (d) => { els(d).push({ id: 'n', type: 'text', html: 'box' }) })
  const later = again(ann, 'a2') // Ann saved and opened the file again: the box is not among the edits of that copy
  const typed = edit(later, (d) => { els(d)[1].html = 'box one' }), more = edit(later, (d) => { els(d)[1].html = 'box one two' })
  const ben = open('b'); ben.st.apply(ben.doc, copy(typed)); ben.st.apply(ben.doc, copy(more))
  const waits = copy(ben.st.toJSON())
  let c = again(ben, 'c'); c = again(c, 'c2') // twice through a file
  const dan = open('d'); dan.st.mergeSnapshot(dan.doc, copy(c.doc), copy(c.st.toJSON())) // and through a snapshot
  ok(ben.st.toJSON().wait?.length === 2 && JSON.stringify(c.st.toJSON().wait) === JSON.stringify(ben.st.toJSON().wait), 'edits that wait are in the state, once each, however often it is saved')
  for (const x of [ben, c, dan]) { x.st.apply(x.doc, copy(box)); x.st.apply(x.doc, copy([...typed, ...more])) }
  ok([ben, c, dan].every((x) => texts(x) === 'old|box one two') && !dan.st.toJSON().wait, `the box comes: they are in it (“${texts(dan)}”), and nothing waits any more`)
  const eva = open('e'); eva.st.apply(eva.doc, copy([...box, ...more])) // the one between is missing
  const fay = again(eva, 'f'); fay.st.apply(fay.doc, copy(typed))
  ok(texts(eva) === 'old|box' && texts(fay) === 'old|box one two', `nor is an edit lost that came before the one it follows (“${texts(fay)}”)`)
  const gus = open('g'); gus.st.apply(gus.doc, copy(box)); gus.st.apply(gus.doc, copy(typed).map((o: any) => ({ ...o, el: 's\u001fgone' })))
  gus.st.apply(gus.doc, [{ a: 'z', s: 1, l: 99, op: 'del', kind: 'element', id: 's\u001fgone' }])
  ok(!JSON.stringify(gus.st.toJSON()).includes(' one'), 'what waits for something deleted is not kept')
  const old = open('h', Older); old.st.mergeSnapshot(old.doc, base(), copy(waits))
  ok(texts(old) === 'old' && texts({ doc: base(), st: Older.fromJSON('i', copy(waits)) }) === 'old', 'an older version opens and merges such a state')
  {
    // content that is gone is not kept in what waits, either
    const x = open('x'), here = (ops: any[]) => x.st.apply(x.doc, copy(ops)), state = () => JSON.stringify(x.st.toJSON()), key = 's\u001fnever'
    const txt = (s: number, l: number, more: any) => ({ a: 'w', s, l, op: 'txt', el: key, sd: [1, 'hztntfp'], ...more })
    here([txt(1, 5, { base: '', ins: [{ at: '^', toks: ['S', 'E', 'C', 'R', 'E', 'T', '!'] }] })])
    const before = state().includes('"S","E","C"')
    here([txt(2, 6, { del: ['5.w.0', '5.w.1', '5.w.2', '5.w.3', '5.w.4', '5.w.5'] })])
    here([{ a: 'v', s: 1, l: 7, op: 'set', sl: 's', el: key, k: 'alt', v: 'OLDER' }, { a: 'v', s: 2, l: 8, op: 'set', sl: 's', el: key, k: 'alt', v: 'newer' }])
    ok(before && !state().includes('"S"') && state().includes('"!"') && !state().includes('OLDER') && state().includes('newer'), 'of what waits: no letter that was deleted since, and no value that was replaced')
    // after a gap, for something deleted: its number stays, its words go
    here([{ a: 'u', s: 2, l: 9, op: 'set', sl: 's', el: 's\u001fdead', k: 'alt', v: 'GONE' }, { a: 't', s: 1, l: 99, op: 'del', kind: 'element', id: 's\u001fdead' }])
    const y = again(x, 'y'); y.st.apply(y.doc, [{ a: 'u', s: 1, l: 8, op: 'set', k: 'title', v: 'one' }, { a: 'u', s: 3, l: 10, op: 'set', k: 'title', v: 'three' }])
    ok(!state().includes('GONE') && y.doc.title === 'three' && y.st.vv.u === 3, 'after a gap, for something deleted: the words go, and what follows still arrives')
  }
  {
    // Ben deletes a box while Ann types in it, and takes that back: her words are beaten, and nobody sees them
    const ann2 = open('m'), ben2 = open('n'), was = copy(ben2.doc), del = edit(ben2, (d) => { els(d).length = 0 })
    ben2.st.apply(ben2.doc, edit(ann2, (d) => { els(d)[0].html = 'old SALARY'; els(d)[0].alt = 'SALARY' }))
    const back = edit(ben2, (d) => { els(d).push(els(was)[0]) }), json = JSON.stringify(ben2.st.toJSON())
    ann2.st.apply(ann2.doc, copy([...del, ...back]))
    ok(texts(ben2) === 'old' && texts(ann2) === 'old' && !json.includes('SALARY') && !json.includes('"S","A"') && !ben2.st.toJSON().wait, 'a delete taken back: what was typed there meanwhile is in neither copy, nor in the file')
    // a slide deleted by somebody who did not know the box
    const c = open('o'); c.st.apply(c.doc, [{ a: 'w', s: 1, l: 5, op: 'set', sl: 's2', el: 's2\u001fbox', k: 'alt', v: 'HIDDEN' }]); const had = JSON.stringify(c.st.toJSON()).includes('HIDDEN')
    c.st.apply(c.doc, [{ a: 'v', s: 1, l: 9, op: 'del', kind: 'slide', id: 's2' }])
    ok(had && !JSON.stringify(c.st.toJSON()).includes('HIDDEN'), 'a slide deleted, whoever deleted it: nothing is kept of what waited for a box on it')
  }
  {
    // an edit after a gap, and the gap closed by a snapshot
    const a3 = open('a3'), [e1, e2] = ['one', 'two'].map((t) => edit(a3, (d) => { d.title = t; d.lang = t })), half = open('h3'), b3 = open('b3')
    half.st.apply(half.doc, copy(e1)); b3.st.apply(b3.doc, copy(e2)); b3.st.mergeSnapshot(b3.doc, copy(half.doc), copy(half.st.toJSON()))
    ok(b3.doc.title === 'two' && !b3.st.toJSON().wait && !b3.st.gapKey, 'an edit after a gap has its turn when a snapshot closes that')
  }
  {
    // a box that never came, moved a thousand times
    const g = open('g3'); g.st.apply(g.doc, Array.from({ length: 1000 }, (_, i) => ({ a: 'w', s: i + 1, l: 5 + i, op: 'set', sl: 's', el: 's\u001fbig', k: i % 2 ? 'x' : 'y', v: i })))
    const { wait } = g.st.toJSON(); const f = again(g, 'g4')
    f.st.apply(f.doc, [{ a: 'v', s: 1, l: 4, op: 'ins', kind: 'element', id: 's\u001fbig', sl: 's', ord: 'k', node: { id: 'big', type: 'text', html: '' } }])
    ok(wait.length === 2 && els(f.doc)[1]?.x === 999 && els(f.doc)[1]?.y === 998, `moved a thousand times before it came: only where it ended waits (${wait.length} edits)`)
    const huge = open('g5'); huge.st.apply(huge.doc, Array.from({ length: 60 }, (_, i) => ({ a: 'w', s: i + 1, l: 5, op: 'set', sl: 's', el: 's\u001fbig', k: `p${i}`, v: 'x'.repeat(20000) })))
    ok(JSON.stringify(huge.st.toJSON().wait).length < 420_000, 'and never so much that the state no longer fits the relay')
  }
  {
    const h = open('h4'), r = open('r4'); h.st.apply(h.doc, [{ a: 'w', s: 5, l: 5, op: 'set', k: 'title', v: JSON.parse('{"constructor":1}') }, { a: 'q', s: 1, l: 6, op: 'set', k: 'title', v: 'fine' }])
    r.st.mergeSnapshot(r.doc, copy(h.doc), copy(h.st.toJSON()))
    const bad = open('r5'); bad.st.mergeSnapshot(bad.doc, copy(h.doc), { ...copy(h.st.toJSON()), wait: JSON.parse('[{"a":"w","s":5,"l":5,"op":"set","k":"title","v":{"constructor":1}}]') })
    ok(!h.st.toJSON().wait && r.doc.title === 'fine' && bad.doc.title === 'fine', 'a malformed edit after a gap does not make an honest copy\'s snapshot unusable')
  }
  {
    // whatever the order and however often: the same document
    const n = (i: number, k: number) => Math.imul(i + 1, 2654435761 + k * 40503) >>> 0
    let apart = 0, waited = 0
    for (let i = 0; i < 300; i++) {
      const w = open('w'), first = edit(w, (d) => { els(d).push({ id: 'n', type: 'text', html: 'box' }) }), z = again(w, 'z'), ops: any[] = []
      for (let k = 0; k < 5; k++) ops.push(...edit(z, (d) => { const e = els(d)[1]; if (!e || n(i, k) % 7 === 0) d.title = `t${k}`; else if (n(i, k) % 7 < 4) { const at = n(i, k + 9) % (e.html.length + 1); e.html = e.html.slice(0, at) + 'abcde'[k] + e.html.slice(at) } else if (n(i, k) % 7 === 4) e.html = e.html.slice(1); else if (n(i, k) % 7 === 5) e.x = k; else els(d).splice(1, 1) }))
      const some = [open('p'), open('q')]; some[0].st.apply(some[0].doc, copy(ops.filter((_, k) => n(i, k) % 2))); some[1].st.apply(some[1].doc, copy(ops.filter((_, k) => n(i, k) % 3)))
      if (some.some((s) => s.st.toJSON().wait)) waited++
      const snap = (s: any) => [copy(s.doc), copy(s.st.toJSON())] as const, ends = [[0, 1, w], [1, 0, w], [w, 0, 1], [0, 0, 1, 1, 0, w, 0]].map((order) => {
        const c = open('c'); for (const s of order) c.st.mergeSnapshot(c.doc, ...snap(typeof s === 'number' ? some[s] : s))
        c.st.apply(c.doc, copy([...first, ...ops])); return JSON.stringify([c.doc.title, els(c.doc).map((e: any) => [e.id, e.html, e.x])]) + ('wait' in c.st.toJSON())
      })
      if (new Set(ends).size > 1 || !ends[0].endsWith('false') || ends[0] !== JSON.stringify([z.doc.title, els(z.doc).map((e: any) => [e.id, e.html, e.x])]) + 'false') apart++
    }
    ok(!apart && waited > 100, `300 random lives, merged in four orders and more than once: the same document, and nothing waits at the end (${apart} differ, ${waited} had something waiting)`)
  }
  const junk = open('j'); for (const wait of [7, [null, 1, {}, { a: '__proto__', s: 1, l: 1, op: 'txt', el: 'x' }, { a: 'q', s: 1, l: 1, op: 'set', k: '__proto__', v: {} }]]) { SyncState.fromJSON('k', { ...copy(waits), wait }); junk.st.mergeSnapshot(junk.doc, base(), { ...copy(waits), wait }) }
  ok(texts(junk) === 'old', 'and junk there does no harm')
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
