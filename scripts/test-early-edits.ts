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
  // every app that uses the kernel's engine says in its files which edits are not in them
  const { SyncState } = await import(`../${app}/src/sync/crdt.ts`) as any, kids: Record<string, string> = { slides: 'slides', spaces: 'pages', type: 'body', draw: 'pages', talk: 'channels' }, inner: Record<string, string> = { slides: 'elements', spaces: 'blocks', draw: 'shapes', talk: 'messages' }
  const doc = () => ({ title: 'd', [kids[app]]: [] }) as any, d = doc(), st = new SyncState('a'); st.adopt(d)
  const early = { a: 'z', s: 1, l: 5, op: 'set', sl: 'p', k: 'name', v: 'waits' }
  st.apply(d, [copy(early)])
  const j = copy(st.toJSON()), again = SyncState.fromJSON('b', j), d2 = copy(d); again.adopt(d2)
  const place = { a: 'y', s: 1, l: 4, op: 'ins', kind: 'slide', id: 'p', ord: 'k', node: { id: 'p', name: 'first', ...(inner[app] ? { [inner[app]]: [] } : {}) } }
  again.apply(d2, copy([place, early])); const twice = again.lack?.(true); again.apply(d2, copy([{ ...early, v: 'no' }]))
  ok(JSON.stringify(j.lack) === '{"z":[1]}' && !JSON.stringify(j).includes('waits') && d2[kids[app]][0]?.name === 'waits' && !twice, `${app}: a file says which edit is not in it, and nothing of what that said; sent again, it is taken, once`)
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
  // what waits is not in the state, and the state says so: saved, sent and opened again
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
  const waits = copy(ben.st.toJSON()), who = Object.keys(waits.lack ?? {})[0]
  let c = again(ben, 'c'); c = again(c, 'c2') // twice through a file
  const dan = open('d'); dan.st.mergeSnapshot(dan.doc, copy(c.doc), copy(c.st.toJSON())) // and through a snapshot
  ok(JSON.stringify([waits, c.st.toJSON(), dan.st.toJSON()].map((x) => x.lack)) === JSON.stringify(Array(3).fill({ a2: [1, 2] })) && waits.vv.a2 === 2 && !JSON.stringify(waits).includes(' one') && !JSON.stringify(waits).includes('"o","n","e"'), `edits that wait are in no state, which names them, through files and snapshots (${who}: ${waits.lack?.[who]})`)
  ok(dan.st.missingFor([...typed, ...more], { a2: 2 }, waits.lack).length === 2 && !dan.st.missingFor([...typed, ...more], { a2: 2 }).length, 'and are among what such a copy is sent')
  for (const x of [ben, c, dan]) { x.st.apply(x.doc, copy(box)); x.st.apply(x.doc, copy([...typed, ...more])) }
  ok([ben, c, dan].every((x) => texts(x) === 'old|box one two') && !dan.st.toJSON().lack, `the box comes: they are in it (“${texts(dan)}”), and nothing waits any more`)
  const eva = open('e'); eva.st.apply(eva.doc, copy([...box, ...more])) // the one between is missing
  const fay = again(eva, 'f'); fay.st.apply(fay.doc, copy([...typed, ...(eva.st.waiting?.() ?? [])]))
  ok(texts(eva) === 'old|box' && texts(fay) === 'old|box one two', `nor is an edit lost that came before the one it follows, if it is sent again (“${texts(fay)}”)`)
  const gus = open('g'); gus.st.apply(gus.doc, copy(box)); gus.st.apply(gus.doc, copy(typed).map((o: any) => ({ ...o, el: 's\u001fgone' })))
  gus.st.apply(gus.doc, [{ a: 'z', s: 1, l: 99, op: 'del', kind: 'element', id: 's\u001fgone' }])
  ok(!gus.st.toJSON().lack && !gus.st.waiting?.().length, 'what waits for something deleted is not missing, and not sent again')
  const old = open('h', Older); old.st.mergeSnapshot(old.doc, base(), copy(waits))
  ok(texts(old) === 'old' && texts({ doc: base(), st: Older.fromJSON('i', copy(waits)) }) === 'old', 'an older version opens and merges such a state')
  {
    // an edit after a gap is in no state either; `vv` stops before it. One of a kind that only a later version knows, too
    const x = open('x'), after = [{ a: 'u', s: 2, l: 9, op: 'set', k: 'title', v: 'AFTER' }, { a: 'later', s: 3, l: 9, op: 'mark', at: 7 }]
    x.st.apply(x.doc, copy(after)); const j = JSON.stringify(x.st.toJSON()), y = again(x, 'y')
    ok(!j.includes('AFTER') && !y.st.vv.u && JSON.stringify((x.st.waiting?.() ?? []).map((o: any) => o.a)) === '["later","u"]', 'an edit after a gap is sent again, too, and also one of a newer version; saving goes on')
    y.st.apply(y.doc, copy([{ a: 'u', s: 1, l: 8, op: 'set', k: 'title', v: 'one' }, ...(x.st.waiting?.() ?? [])]))
    ok(y.doc.title === 'AFTER' && y.st.vv.u === 2, 'and has its turn when the one before it comes')
    // the real edit is never refused for something that stood in for it
    const t = open('t'), del = { a: 't2', s: 1, l: 99, op: 'del', kind: 'element', id: 's\u001fk' }, put = { a: 'v', s: 2, l: 5, op: 'ins', kind: 'element', id: 's\u001fk', sl: 's', ord: 'k', node: { id: 'k', type: 'text', html: 'KEPT' } }
    t.st.apply(t.doc, copy([put, del])); const t2 = again(t, 't3'); t2.st.apply(t2.doc, copy([{ a: 'v', s: 1, l: 4, op: 'set', k: 'title', v: 'v' }, put, { ...put, a: 'w2', s: 1, l: 120 }]))
    ok(!t.st.waiting?.().length && texts(t2) === 'old|KEPT', 'after a gap, for something deleted: not sent again, and taken by a copy that gets it')
  }
  {
    // Ben deletes a box while Ann types in it, and takes that back: her words are beaten, and nobody sees them
    const ann2 = open('m'), ben2 = open('n'), was = copy(ben2.doc), del = edit(ben2, (d) => { els(d).length = 0 })
    ben2.st.apply(ben2.doc, edit(ann2, (d) => { els(d)[0].html = 'old SALARY'; els(d)[0].alt = 'SALARY' }))
    const back = edit(ben2, (d) => { els(d).push(els(was)[0]) }), json = JSON.stringify(ben2.st.toJSON())
    ann2.st.apply(ann2.doc, copy([...del, ...back]))
    ok(texts(ben2) === 'old' && texts(ann2) === 'old' && !json.includes('SALARY') && !json.includes('"S","A"') && !ben2.st.toJSON().lack, 'a delete taken back: what was typed there meanwhile is in neither copy, nor in the file')
    // a slide deleted by somebody who did not know the box, and put back: the box is there, and what was set there early
    const c = open('o'), box2 = { a: 'w', s: 1, l: 4, op: 'ins', kind: 'element', id: 's2\u001fbox', sl: 's2', ord: 'k', node: { id: 'box', type: 'text', html: '' } }, set = { a: 'w3', s: 1, l: 5, op: 'set', sl: 's2', el: 's2\u001fbox', k: 'alt', v: 'EARLY' }
    c.st.apply(c.doc, copy([set, { a: 'v', s: 1, l: 9, op: 'del', kind: 'slide', id: 's2' }]))
    const c2 = again(c, 'o2'); c2.st.apply(c2.doc, copy([box2, ...(c.st.waiting?.() ?? []), { a: 'v', s: 2, l: 10, op: 'ins', kind: 'slide', id: 's2', ord: 'z', node: { id: 's2', background: '#fff', notes: '', elements: [] } }]))
    ok(c2.doc.slides[1]?.elements[0]?.alt === 'EARLY' && !JSON.stringify(c.st.toJSON()).includes('EARLY'), 'a slide deleted by somebody who did not know the box on it: what waits for the box is not over')
  }
  {
    // an edit after a gap, and the gap closed by a snapshot
    const a3 = open('a3'), [e1, e2] = ['one', 'two'].map((t) => edit(a3, (d) => { d.title = t; d.lang = t })), half = open('h3'), b3 = open('b3')
    half.st.apply(half.doc, copy(e1)); b3.st.apply(b3.doc, copy(e2)); b3.st.mergeSnapshot(b3.doc, copy(half.doc), copy(half.st.toJSON()))
    ok(b3.doc.title === 'two' && !b3.st.toJSON().lack && !b3.st.gapKey, 'an edit after a gap has its turn when a snapshot closes that')
  }
  {
    // not without end: what nobody can place is sent again only up to a size, and not for years
    const huge = open('g5'), of = (n: number) => Array.from({ length: n }, (_, i) => ({ a: 'w', s: i + 1, l: 5, op: 'set', sl: 's', el: 's\u001fbig', k: `p${i}`, v: 'x'.repeat(20000) }))
    huge.st.apply(huge.doc, of(60)); const sent = huge.st.waiting?.() ?? [], lack = huge.st.toJSON().lack
    ok(sent.length > 45 && sent.length < 51 && lack?.w?.length === 60, `a megabyte at most is sent again (${sent.length} of 60), and the state names all that it lacks (${lack?.w?.length})`)
    huge.st.apply(huge.doc, [{ a: 'y', s: 1, l: 600_000, op: 'set', k: 'title', v: 'much later' }])
    ok(!huge.st.waiting?.().length && huge.st.toJSON().lack?.w?.length === 60, 'nor what had no place in half a million edits, though it is still named')
    const one = open('g6'); one.st.apply(one.doc, [{ ...of(1)[0], v: 'x'.repeat(1_100_000) }]); ok(one.st.waiting?.().length === 1, 'a single large one is')
  }
  {
    // an edit on its way to a copy that merges a snapshot meanwhile: both sides of `lack`
    const h = open('h4'), r = open('r4'), set = { a: 'w', s: 1, l: 5, op: 'set', sl: 's', el: 's\u001fz', k: 'alt', v: 'EARLY' }, z = { a: 'q', s: 1, l: 3, op: 'ins', kind: 'element', id: 's\u001fz', sl: 's', ord: 'k', node: { id: 'z', type: 'text', html: '' } }
    h.st.apply(h.doc, copy([set])); r.st.apply(r.doc, copy([z, set])); h.st.mergeSnapshot(h.doc, copy(r.doc), copy(r.st.toJSON()))
    const u = again(h, 'u'), v = open('v5'), w5 = open('w5'); w5.st.apply(w5.doc, copy([set])); v.st.mergeSnapshot(v.doc, base(), copy(w5.st.toJSON())); const was = v.st.lack?.(); v.st.mergeSnapshot(v.doc, copy(r.doc), copy(r.st.toJSON()))
    ok(els(u.doc)[1]?.alt === 'EARLY' && !u.st.lack?.(true) && was?.w?.[0] === 1 && !v.st.lack?.(true) && els(v.doc)[1]?.alt === 'EARLY', 'a snapshot that has the edit brings it, and nothing is missing any more')
  }
  {
    // whatever the order and however often: the same document
    const n = (i: number, k: number) => Math.imul(i + 1, 2654435761 + k * 40503) >>> 0
    let apart = 0, waited = 0
    for (let i = 0; i < 300; i++) {
      const w = open('w'), first = edit(w, (d) => { els(d).push({ id: 'n', type: 'text', html: 'box' }) }), z = again(w, 'z'), ops: any[] = []
      for (let k = 0; k < 5; k++) ops.push(...edit(z, (d) => { const e = els(d)[1]; if (!e || n(i, k) % 7 === 0) d.title = `t${k}`; else if (n(i, k) % 7 < 4) { const at = n(i, k + 9) % (e.html.length + 1); e.html = e.html.slice(0, at) + 'abcde'[k] + e.html.slice(at) } else if (n(i, k) % 7 === 4) e.html = e.html.slice(1); else if (n(i, k) % 7 === 5) e.x = k; else els(d).splice(1, 1) }))
      const some = [open('p'), open('q')]; some[0].st.apply(some[0].doc, copy(ops.filter((_, k) => n(i, k) % 2))); some[1].st.apply(some[1].doc, copy(ops.filter((_, k) => n(i, k) % 3)))
      if (some.some((s) => s.st.toJSON().lack)) waited++
      const snap = (s: any) => [copy(s.doc), copy(s.st.toJSON())] as const, ends = [[0, 1, w], [1, 0, w], [w, 0, 1], [0, 0, 1, 1, 0, w, 0]].map((order) => {
        const c = open('c'); for (const s of order) c.st.mergeSnapshot(c.doc, ...snap(typeof s === 'number' ? some[s] : s))
        c.st.apply(c.doc, copy([...first, ...ops])); return JSON.stringify([c.doc.title, els(c.doc).map((e: any) => [e.id, e.html, e.x])]) + ('lack' in c.st.toJSON())
      })
      if (new Set(ends).size > 1 || !ends[0].endsWith('false') || ends[0] !== JSON.stringify([z.doc.title, els(z.doc).map((e: any) => [e.id, e.html, e.x])]) + 'false') apart++
    }
    ok(!apart && waited > 100, `300 random lives, merged in four orders and more than once: the same document, and nothing waits at the end (${apart} differ, ${waited} had something waiting)`)
  }
  const junk = open('j'); for (const lack of [7, [], null, { a2: 7 }, { a2: [null, 'x', -1, 1.5] }, { nobody: [1] }, JSON.parse('{"__proto__":[1],"constructor":[1]}')]) { SyncState.fromJSON('k', { ...copy(waits), lack }); junk.st.mergeSnapshot(junk.doc, base(), { ...copy(waits), lack }); junk.st.missingFor(typed, {}, lack) }
  let sent = 0; try { sent = junk.st.missingFor([...typed, { a: 'constructor', s: 1, l: 1, op: 'del', kind: 'element', id: 's\u001fq' }], {}, { a2: [1] }).length } catch { /* it throws */ }
  ok(texts(junk) === 'old' && sent >= typed.length, 'and junk there does no harm, nor an author whose name every object knows')
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
