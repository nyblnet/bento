#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// What was deleted leaves its identity behind, never its content.
//
//   node --no-warnings scripts/test-deleted-content.ts
//
// The state that a file carries, so that copies edited apart can be merged, held every
// letter ever typed and deleted, and the last values of a deleted slide, notes included.
// It went out with every invite copy, and could be read in the file as plain text.
// Here: each app's engine keeps none of it, and what the merge needs is still there.
const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const engine = async (app: string) => (await import(`../${app}/src/sync/crdt.ts`) as any).SyncState

let checks = 0, failures = 0
const ok = (c: unknown, m: string) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))
/** a state as text: as it is written, and with the letters of each text joined */
const spelled = (s: any) => JSON.stringify(s) + Object.values(s.txt ?? {}).map((t: any) => t.toks.map((x: any) => x.t).join('')).join('|')
const holds = (s: any) => [...new Set(spelled(copy(s)).match(/GONE\w*/g) ?? [])].sort().join(' ') || 'nothing'

/** what an app's document looks like: its items, their texts and a field beside them */
const APPS: Record<string, { doc: () => any; items: (d: any) => any[]; kids?: string; text: string; item: (id: string, t: string) => any; field: string; group?: (id: string) => any }> = {
  slides: { doc: () => ({ title: 'd', theme: {}, slides: [] }), items: (d) => d.slides, kids: 'elements', text: 'html', field: 'notes', item: (id, t) => ({ id, type: 'text', html: t }), group: (id) => ({ id, background: '#fff', notes: '', elements: [] }) },
  spaces: { doc: () => ({ title: 'd', pages: [] }), items: (d) => d.pages, kids: 'blocks', text: 'html', field: 'title', item: (id, t) => ({ id, type: 'p', html: t }), group: (id) => ({ id, title: '', blocks: [] }) },
  draw: { doc: () => ({ title: 'd', pages: [] }), items: (d) => d.pages, kids: 'shapes', text: 'text', field: 'name', item: (id, t) => ({ id, kind: 'rect', x: 0, y: 0, w: 9, h: 9, text: t }), group: (id) => ({ id, name: '', shapes: [] }) },
  talk: { doc: () => ({ title: 'd', channels: [] }), items: (d) => d.channels, kids: 'messages', text: 'text', field: 'topic', item: (id, t) => ({ id, by: 'x', name: 'A', at: 1, text: t }), group: (id) => ({ id, name: 'c', topic: '', messages: [] }) },
  type: { doc: () => ({ title: 'd', body: [] }), items: (d) => d.body, text: 'text', field: 'align', item: (id, t) => ({ id, kind: 'p', text: t }) },
}

console.log('\nin the state of each app')
for (const [app, a] of Object.entries(APPS)) {
  const Engine = await engine(app), d = a.doc(), st = new Engine('me')
  if (a.group) { d[Object.keys(d).at(-1)!].push(a.group('g1'), a.group('g2')); a.items(d)[0][a.kids!].push(a.item('i1', 'one two'), a.item('i2', 'other')) } else a.items(d).push(a.item('i1', 'one two'), a.item('i2', 'other'), a.item('i3', 'third'))
  st.adopt(d)
  const edit = (f: () => void) => { const was = copy(d); f(); return st.diff(was, d, { text: true }) }
  const list = () => (a.group ? a.items(d)[0][a.kids!] : a.items(d)), last = () => a.items(d).at(-1)
  edit(() => { list()[0][a.text] = 'one GONEtyped two' }); edit(() => { list()[0][a.text] = 'one two' })
  edit(() => { list()[1][a.text] = 'other GONEitem' }); edit(() => { list()[1].name = 'GONEfield' }); edit(() => { list().splice(1, 1) })
  edit(() => { last()[a.field] = 'GONEgroup' }); edit(() => { a.items(d).splice(a.items(d).indexOf(last()), 1) })
  const s = copy(st.toJSON())
  ok(holds(s) === 'nothing' && Object.keys(s.tombs).length === 2, `${app}: typed and deleted, edited and deleted: ${holds(s)} is left, and that it was deleted is (${Object.keys(s.tombs).length})`)
}

// from here on, slides' engine: the kernel's, as all of them are
const Engine = await engine('slides'), S = APPS.slides
const deck = () => ({ ...S.doc(), slides: [{ ...S.group!('s1'), elements: [S.item('t', 'one two')] }, { ...S.group!('s2'), notes: 'n' }] })
class Copy {
  doc: any; st: any
  constructor(name: string, doc: any, state?: any) { this.doc = copy(doc); this.st = state ? Engine.fromJSON(name, copy(state)) : new Engine(name); this.st.adopt(this.doc) }
  edit(f: (d: any) => void) { const was = copy(this.doc); f(this.doc); return copy(this.st.diff(was, this.doc, { text: true })) }
  get state() { return copy(this.st.toJSON()) }
  open(name: string) { return new Copy(name, this.doc, this.state) }
  take(doc: any, state: any) { this.st.mergeSnapshot(this.doc, copy(doc), copy(state)) }
  get text() { return this.doc.slides[0]?.elements[0]?.html }
}
const type = (t: string) => (d: any) => { d.slides[0].elements[0].html = t }
/** as a version before this one saves it: with every letter */
const older = (c: Copy, letters: string) => { const s = c.state; let i = 0; for (const t of s.txt['s1\u001ft'].toks) if (t.d) t.t = letters[i++ % letters.length]; return s }

console.log('\nmerging copies that were edited apart')
{
  const a = new Copy('a', deck()); a.edit(type('one GONE two'))
  const alive = a.state, aliveDoc = copy(a.doc) // a copy from before the delete
  a.edit(type('one two'))
  const blank = a.state, blankDoc = copy(a.doc), full = older(a, 'GONE ')
  const from: Array<[any, any]> = [[aliveDoc, alive], [blankDoc, blank], [blankDoc, full]], ends = new Set<string>()
  for (const [x, y, z] of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
    const c = new Copy('c', from[x][0], from[x][1]); c.take(...from[y]); c.take(...from[z]); ends.add(JSON.stringify([c.doc, c.state.txt, c.state.stash]))
  }
  ok(ends.size === 1 && holds(JSON.parse([...ends][0])) === 'nothing', `the letter alive in one, deleted with its text in another, and without it in a third: the same in all six orders (${ends.size}), and gone`)
  const old = new Copy('old', aliveDoc, alive); old.edit(type('one GONE two, and <b>more</b>')); old.edit(type('Now: one GONE two, and <b>more</b>'))
  a.take(old.doc, old.state); old.take(a.doc, a.state)
  ok(a.text === 'Now: one two, and <b>more</b>' && old.text === a.text && holds(a.state) === 'nothing', `what an older copy wrote beside the deleted text stays (“${a.text}”)`)
  const inside = new Copy('in', aliveDoc, alive); inside.edit(type('one GOkeptNE two')); a.take(inside.doc, inside.state)
  ok(a.text.includes('kept') && !/GO|NE/.test(a.text), `also what it wrote in the middle of it (“${a.text}”)`)
}
{
  const a = new Copy('a', deck()), b = new Copy('b', deck())
  a.edit((d) => { d.slides.splice(1, 1) })
  for (let i = 0; i < 4; i++) b.edit((d) => { d.title = `t${i}` })
  b.edit((d) => { d.slides[1].notes = 'set by someone who had not heard' }) // later than the delete
  a.take(b.doc, b.state); const c = a.open('c')
  ok(!c.doc.slides[1] && spelled(c.state).includes('had not heard'), 'a value newer than the delete is kept, after saving too')
}

console.log('\nundo')
{
  const a = new Copy('a', deck()), other = new Copy('o', deck())
  a.edit((d) => { d.slides[1].notes = 'GONEnotes' }); a.edit(type('one GONE two')); const before = copy(a.doc)
  a.edit((d) => { d.slides.splice(1, 1); type('one two')(d) }); const saved = a.state
  ok(holds(saved) === 'nothing', `deleted, and saved: ${holds(saved)} is left`)
  a.edit((d) => { Object.assign(d, copy(before)) })
  other.take(a.doc, a.state)
  ok(a.text === 'one GONE two' && a.doc.slides[1].notes === 'GONEnotes' && JSON.stringify(other.doc) === JSON.stringify(a.doc), 'undone in the same window: it is back, and another copy gets it')
  ok(/GONEnotes/.test(JSON.stringify(a.open('c').doc)), 'and it is in what is saved then')
}

console.log('\nedits that go out later than they were made')
{
  const el = (id: string, t: string) => S.item(id, t), a = new Copy('a', deck()), log: any[] = []
  const edit = (f: (d: any) => void) => log.push(...a.edit(f))
  edit(type('one GONE&amp;<b>two</b>')); edit(type('one <b>two</b>'))
  edit((d) => { d.title = 'GONEtitle' }); edit((d) => { d.title = 'title' })
  edit((d) => { d.assets = { p: 'data:GONEpicture' } }); edit((d) => { delete d.assets.p })
  edit((d) => { d.slides.push({ id: 's3', background: '#fff', notes: 'GONEfirst', elements: [el('x', 'left'), el('y', 'GONEmiddle'), el('z', 'right')] }) })
  edit((d) => { d.slides[2].notes = 'now' }); edit((d) => { d.slides[2].elements.splice(1, 1) })
  edit((d) => { d.slides.push({ id: 's4', background: '#fff', notes: 'GONEslide', elements: [el('q', 'GONEinside')] }) }); edit((d) => { d.slides.pop() })
  const late = a.st.withoutGone(a.doc, log), all = JSON.stringify(late) + late.map((o: any) => (o.ins ?? []).map((g: any) => g.toks.join('')).join('')).join('|')
  ok(!/GONE/.test(all) && late.length === log.length && late.every((o: any, i: number) => o.a === log[i].a && o.s === log[i].s && o.l === log[i].l), `none of what was deleted is in them, and all ${late.length} are there, each with its number and time (${(all.match(/GONE\w*/g) ?? []).join(' ') || 'nothing'})`)
  const was = new Copy('was', deck()), now = new Copy('now', deck())
  was.st.apply(was.doc, copy(log)); now.st.apply(now.doc, copy(late))
  const places = (c: Copy) => JSON.stringify(Object.keys(c.st.pos).sort().filter((k) => !/s4|\u001fy/.test(k)).map((k) => [k, c.st.pos[k].o]))
  ok(JSON.stringify(now.doc) === JSON.stringify(a.doc) && JSON.stringify(was.doc) === JSON.stringify(a.doc) && places(now) === places(was), `whoever joins has the document, and everything in the same place (${JSON.stringify(now.doc.slides[2].elements.map((e: any) => e.id))})`)
  // somebody who has the slide that is deleted now, and wrote in the text that lost letters
  const old = new Copy('old', deck()); old.st.apply(old.doc, copy(log.slice(0, 1))); const theirs = old.edit(type('one GONE&amp;<b>two</b> three'))
  old.st.apply(old.doc, copy(late.slice(1))); a.st.apply(a.doc, copy(theirs))
  ok(old.text === 'one <b>two</b> three' && JSON.stringify(old.doc) === JSON.stringify(a.doc), `an older copy loses what was deleted and keeps what it wrote (“${old.text}”)`)
}
{
  // text that was in the file: the first edit to it says what it started from
  const a = new Copy('a', { ...deck(), slides: [{ ...S.group!('s1'), elements: [S.item('t', 'GO<b>N</b>E &amp; stays')] }] })
  const start = copy(a.doc), log = a.edit(type(' stays')), late = a.st.withoutGone(a.doc, log), b = new Copy('b', start)
  b.st.apply(b.doc, copy(late))
  ok(late[0].base !== undefined && !/GO|N<|E /.test(late[0].base) && b.text === ' stays', `nor in what a text edit started from (“${late[0].base}”)`)
}
{
  // text on the item itself, as type has it
  const T = await engine('type'), d = { title: 'd', body: [{ id: 'a', kind: 'p', text: 'one' }, { id: 'b', kind: 'p', text: 'two' }] }, st = new T('a'), log: any[] = [], n = copy(d), join = new T('b')
  st.adopt(d); join.adopt(n)
  for (const f of [() => { d.body[1].text = 'two GONE' }, () => { d.body[1].text = 'two GONE more' }, () => { d.body.pop() }]) { const was = copy(d); f(); log.push(...copy(st.diff(was, d, { text: true }))) }
  const late = st.withoutGone(d, log); join.apply(n, copy(late))
  ok(!/G|O|N|E|two/.test(JSON.stringify(late).replace(/"[^"]*":/g, '')) && JSON.stringify(n) === JSON.stringify(d), 'nor of a paragraph that was written in and deleted')
}
{
  // a delete that was undone: the first insert says nothing, the second all of it
  const a = new Copy('a', deck()), log: any[] = []; const full = copy(a.doc.slides[1]); full.notes = 'back again'
  log.push(...a.edit((d) => { d.slides[1].notes = 'back again' })); log.push(...a.edit((d) => { d.slides.pop() })); log.push(...a.edit((d) => { d.slides.push(copy(full)) }))
  const b = new Copy('b', deck()); b.st.apply(b.doc, copy(a.st.withoutGone(a.doc, log)))
  ok(b.doc.slides[1]?.notes === 'back again', 'a delete that was undone: it arrives whole')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
