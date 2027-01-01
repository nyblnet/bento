#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// THE NOTE OF WHAT A PERSON WROTE, in the file of a deck, and what is told of a box or a slide that somebody deleted.
//
//   node --no-warnings scripts/test-slides-ownwords-file.ts
//
// The rules themselves are in test-ownwords-file.ts (spaces has the same code) and, at random, in test-slides-ownwords.ts. Here is what
// is slides' own: which copies have the note, what is brought back, and where (slides/src/ownplaces.ts, kernel/src/gonewords.ts).
import { browsers, errors, Net, Person, soon } from './lib/own-deck.ts'
const { inviteCopy, readerCopy } = await import('../slides/src/share.ts') as any
const { projectDoc } = await import('../slides/src/audience.ts') as any
const { bringBack, isGone, lettersGone, textsOf, asText } = await import('../slides/src/ownplaces.ts') as any
const { mintCollab, mintInvite } = await import('../kernel/src/sync/online.ts') as any

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
console.warn = () => {}
browsers()
const J = JSON.stringify, first = (): number => 0, KEYS = { ...await mintCollab(), on: true }
const el = (id: string, type: string, o: object): any => ({ id, type, x: 100, y: 100, w: 400, h: 80, rotation: 0, opacity: 1, ...o })
const text = (id: string, html: string): any => el(id, 'text', { html, fontSize: 20, fontFamily: 'x', color: '#000', align: 'left', valign: 'top' })
const rows = (r: string[][]): any[] => r.map((l) => ({ cells: l.map((html) => ({ html })) }))
const deck = (): any => ({
  format: 'bento/slides', version: 1, docId: `deck-${Math.random()}`, title: 'Deck', size: { width: 1280, height: 720 }, theme: { background: '#fff', color: '#111', accent: '#f60', fontFamily: 'x' }, collab: { ...KEYS },
  slides: [{ id: 's1', background: '#fff', transition: 'fade', notes: 'say', elements: [text('b1', 'one'), text('b2', 'two'), el('tb', 'table', { columns: [{ w: 1 }, { w: 1 }], rows: rows([['a', 'b'], ['c', 'd']]), header: true, style: {} }), el('ch', 'chart', { option: { series: [{ type: 'bar', name: 'x', data: [1] }] } })] },
    { id: 's2', background: '#fff', transition: 'fade', notes: '', elements: [text('b3', 'three')] }],
})
const people = (names = ['Ann', 'Bob'], d = deck()): { net: Net; l: Person[] } => { const net = new Net(), l = names.map((n) => new Person(net, n, d)); net.people = l; net.settle(first); return { net, l } }
/** (a page's greeting with keys is signed first, which takes a moment) */
const settle = async (net: Net): Promise<void> => { for (let i = 0; i < 4; i++) { net.settle(first); for (let k = 0; k < 1500; k++) await new Promise((r) => setImmediate(r)); soon() } net.settle(first) }
const meet = async (net: Net): Promise<void> => { for (const p of net.people) if (p.away) net.back(p); await settle(net) }
const act = (p: Person, f: (d: any) => void, ev = 'doc'): void => { p.me().store.commit(() => f(p.doc), ev); p.session.flush(); soon() }
const slide = (p: Person, id: string): any => p.doc.slides.find((s: any) => s.id === id), on = (p: Person, id: string): any => p.doc.slides.flatMap((s: any) => s.elements).find((e: any) => e.id === id)
const cell = (p: Person, r: number, c: number, v: string): void => act(p, () => { const t = JSON.parse(J(on(p, 'tb').rows)); t[r].cells[c].html = v; on(p, 'tb').rows = t })
const alike = (net: Net): boolean => new Set(net.people.map((p) => p.body())).size === 1
const has = (x: unknown): boolean => /"(own|away)"\s*:/.test(typeof x === 'string' ? x : J(x))

console.log('\nwho gets the note\n')
{
  const { net, l: [ann, bob] } = people(), wire: string[] = [], post = net.post.bind(net)
  net.post = (from, f) => { wire.push(J(f)); post(from, f) }
  net.leave(ann)
  cell(ann, 1, 1, 'SECRETIVE'); act(ann, () => { slide(ann, 's1').notes = 'SECRETIVE too' }); act(ann, () => { on(ann, 'b1').html = 'one SECRETIVE' })
  const own = ann.file().collab.own, live = ann.doc
  ok(own?.marks?.length >= 2 && has(live), `her own file has it, and so has the document after a save (${J(own).length} characters)`)
  ok(!/SECRETIVE|"say"|"d"/.test(J([own, ann.file().collab.away])), 'there are no words in it, hers or anybody else\'s')
  ok(!has(await inviteCopy(live, KEYS.ownerPriv)), 'an editor copy for somebody else has none')
  ok(!has(readerCopy(live)), 'a view-only copy has none')
  const show = projectDoc(live, { invite: await mintInvite(KEYS.ownerPriv, 'audience'), key: 'x' }).doc
  ok(!has(show), 'what an audience gets has none')
  await meet(net); cell(bob, 0, 0, 'x'); ann.session.stampInto(ann.doc); await settle(net)
  const kept = bob.file(); bob.close(); bob.open(kept); await settle(net)
  ok(wire.length > 4 && wire.some((f) => f.includes('"snap"')) && !wire.some(has), `nothing that went over the wire has it (${wire.length} messages, with whole copies)`)
  ok(on(bob, 'tb').rows[1].cells[1].html === 'SECRETIVE' && alike(net), '(and the words themselves arrived)')
}
{
  // somebody who only follows writes nothing, and is told nothing
  const d = deck(); d.collab = { ...KEYS }
  const net = new Net(), ann = new Person(net, 'Ann', d), eve = new Person(net, 'Eve', readerCopy(d)); net.people = [ann, eve]; await settle(net)
  cell(ann, 0, 0, 'ANN'); act(ann, (x) => { x.slides.splice(1, 1) }, 'slides'); await settle(net)
  const n = net.edits; await settle(net)
  ok(alike(net) && !eve.told.length && net.edits === n && !eve.file().collab.own, 'a view-only copy: it follows, puts nothing back, is told nothing, and its file has no note')
}

console.log('\nwhat somebody deleted, with words of hers in it\n')
const two = ['Ann', 'Bob']
const CASES: Array<[string, (p: Person) => void, (p: Person) => void, string, string]> = [
  ['a text box', (p) => act(p, () => { on(p, 'b2').html = 'two ANNA' }), (p) => act(p, () => { slide(p, 's1').elements = slide(p, 's1').elements.filter((e: any) => e.id !== 'b2') }), 'b2', 'ANNA'],
  ['a table', (p) => cell(p, 1, 0, 'ANNA'), (p) => act(p, () => { slide(p, 's1').elements = slide(p, 's1').elements.filter((e: any) => e.id !== 'tb') }), 'tb', 'ANNA'],
  ['a chart', (p) => act(p, () => { const o = JSON.parse(J(on(p, 'ch').option)); o.series[0].name = 'ANNA'; on(p, 'ch').option = o }), (p) => act(p, () => { slide(p, 's1').elements = slide(p, 's1').elements.filter((e: any) => e.id !== 'ch') }), 'ch', 'ANNA'],
  ['a slide with her box on it', (p) => act(p, () => { on(p, 'b3').html = 'three ANNA' }), (p) => act(p, (d) => { d.slides = d.slides.filter((s: any) => s.id !== 's2') }, 'slides'), 'b3', 'ANNA'],
  ['a slide with her notes', (p) => act(p, () => { slide(p, 's2').notes = 'ANNA' }), (p) => act(p, (d) => { d.slides = d.slides.filter((s: any) => s.id !== 's2') }, 'slides'), 's2', 'ANNA'],
  ['a slide on which she had put a new box', (p) => act(p, () => { slide(p, 's2').elements.push(text('new', 'ANNA')) }), (p) => act(p, (d) => { d.slides = d.slides.filter((s: any) => s.id !== 's2') }, 'slides'), 'new', 'ANNA'],
]
for (const [name, hers, his, id, w] of CASES) for (const again of [false, true]) {
  const { net, l: [ann, bob] } = people(two)
  net.leave(ann); net.leave(bob); hers(ann); his(bob)
  if (again) { const f = ann.file(); ann.close(); ann.open(f); ann.away = true }
  await meet(net)
  const g = ann.told.filter((x) => x.gone), said = g.flatMap((x) => x.words).join(' ')
  const before = J(ann.doc).includes(w)
  act(ann, (d) => { bringBack(d, g) }, 'slides'); await settle(net)
  const node = on(bob, id) ?? slide(bob, id)
  ok(!before && said.includes(w) && !bob.told.length && !!node && textsOf(node).join(' ').includes(w) && alike(net) && !isGone(ann.doc, g[0]), `${name}${again ? ', her file opened again in between' : ''}: she is told “${said}”, and brings it back for both`)
}
{
  const { net, l: [ann, bob] } = people(two, { ...deck(), collab: { room: 'wss://none.test/d/r', key: 'k', on: true, v: 2 } })
  act(ann, () => { on(ann, 'b2').html = 'two ANNA' }); net.live(20_000)
  act(bob, () => { slide(bob, 's1').elements = slide(bob, 's1').elements.filter((e: any) => e.id !== 'b2') }); await settle(net)
  ok(!on(ann, 'b2') && !ann.told.length, 'he had seen it, a while ago, and deletes it: nobody is told')
}
{
  // the slide comes back without her box: it is still told of, and goes on that slide
  const { net, l: [ann, bob] } = people(two)
  net.leave(ann); act(ann, () => { slide(ann, 's2').elements.push(text('new', 'ANNA')) }); net.leave(bob)
  act(bob, (d) => { d.slides = d.slides.filter((s: any) => s.id !== 's2') }, 'slides'); await meet(net)
  const g = ann.told.filter((x) => x.gone), item = { ...deck().slides[1], elements: [] }
  act(bob, (d) => { d.slides.push(item) }, 'slides'); await settle(net)
  const open = on(ann, 'new') ? 'there' : isGone(ann.doc, g[0])
  act(ann, (d) => { bringBack(d, g) }, 'slides'); await settle(net)
  ok(open && ann.doc.slides.filter((s: any) => s.id === 's2').length === 1 && textsOf(slide(bob, 's2')).filter((x: string) => x === 'ANNA').length === 1 && alike(net), `the slide is back without her box: it goes on it, once (${open})`)
}
{
  // letters that did not go in again: the words stand at the end of that box; in a place that is no text box, in one of their own
  const d = deck(), l = lettersGone(d, [{ node: 's1\u001fb2', html: '', letters: [...'x ANNA'].map((t) => ({ t, mine: /[A-Z]/.test(t) })) }], false)
  bringBack(d, l); ok(d.slides[0].elements[1].html === 'two ANNA' && !isGone(d, l[0]), `a box that is back without letters of hers: “${d.slides[0].elements[1].html}”`)
  const part = { node: 's1\u001ftb', item: {}, where: { slide: 's1', after: [] }, words: ['<b>&'] }
  bringBack(d, [{ ...part, need: [1], wrote: [{ k: 'rows', v: '&lt;b&gt;&amp;' }], parts: [{ ...part, need: [1], wrote: [{ k: 'rows', v: '&lt;b&gt;&amp;' }] }] }]); ok(d.slides[0].elements.at(-1).html === '&lt;b&gt;&amp;', 'a table that is back without her words: they stand in a text box, as text')
}

console.log('\nwhat is not gone, and how it comes back\n')
/** both away; she does one thing, he another; they meet. What she is told of places that went. */
const apart = async (hers: (p: Person) => void, his: (p: Person) => void, d = deck()): Promise<{ net: Net; ann: Person; bob: Person; g: any[] }> => {
  const { net, l: [ann, bob] } = people(two, d)
  net.leave(ann); net.leave(bob); hers(ann); his(bob); await meet(net)
  return { net, ann, bob, g: ann.told.filter((x) => x.gone) }
}
const drop = (id: string) => (p: Person): void => act(p, (d) => { for (const s of d.slides) s.elements = s.elements.filter((e: any) => e.id !== id) }), dropSlide = (id: string) => (p: Person): void => act(p, (d) => { d.slides = d.slides.filter((s: any) => s.id !== id && s.stateOf !== id) }, 'slides')
const undo = (p: Person): void => { p.me().store.undo(); p.session.flush(); soon() }
for (const [name, hers, his] of [
  ['notes of two lines', (p: Person) => act(p, () => { slide(p, 's2').notes = 'first ANNA\nsecond <line>' }), dropSlide('s2')],
  ['code of three lines', (p: Person) => act(p, () => { on(p, 'cd').content = 'if (a < 1) {\n  go(ANNA)\n}' }), drop('cd')]] as Array<[string, (p: Person) => void, (p: Person) => void]>) {
  const d = deck(); d.slides[0].elements.push(el('cd', 'code', { content: 'x', language: 'js' }))
  const { net, ann, bob, g } = await apart(hers, his, d), told = g.length
  undo(bob); await settle(net)
  const size = J(ann.doc.slides).length
  const quiet = g.every((x) => !isGone(ann.doc, x)); act(ann, (d) => { bringBack(d, g) }, 'slides')
  ok(told && quiet && J(ann.doc.slides).length === size, `${name}, deleted and taken back by him: then nothing is gone, and nothing is put in`)
}
{
  const { ann, g } = await apart((p) => act(p, () => { on(p, 'b2').html = 'two ANNA' }), (p) => act(p, () => { const s = slide(p, 's1'); s.elements = [...s.elements.filter((e: any) => e.id !== 'b2'), text('b2x', 'two')] }))
  ok(g.length === 1 && isGone(ann.doc, g[0]), 'he puts another box in its place, without her word: she is told')
  act(ann, () => { on(ann, 'b2x').html = 'two ANNA' }); ok(!isGone(ann.doc, g[0]), 'and no more once the word stands in that one (a layout moves texts like this)')
}
{
  const { net, l: [ann, bob] } = people(two); act(ann, () => { on(ann, 'b2').html = 'two ANNA' }); await settle(net)
  const f = ann.file(); drop('b2')(ann); await settle(net); ann.close(); ann.open(f); await settle(net)
  ok(!on(ann, 'b2') && !on(bob, 'b2') && !ann.told.length, 'she deletes it herself, and opens a file from before: she is not told that somebody did')
}
{
  const { g } = await apart((p) => act(p, () => { const o = JSON.parse(J(on(p, 'ch').option)); o.xAxis = { data: ['ANNA'] }; o.series[0].data = [77]; on(p, 'ch').option = o }), drop('ch'))
  ok(/ANNA/.test(J(g[0]?.words)) && /77/.test(J(g[0]?.words)), `a chart: its labels and numbers are words, too (${J(g[0]?.words)})`)
}
for (const [name, x] of [['text box', { type: 'text', html: 'Double-click to edit' }], ['table', { type: 'table', columns: [{ w: 1 }], rows: rows([['Column A'], ['Row 1']]), header: true, style: {} }]] as const) {
  const { g } = await apart((p) => act(p, () => { slide(p, 's2').elements.push(el('new', x.type, x)) }), dropSlide('s2'))
  ok(!g.length, `a new ${name} nobody has written in: nothing to tell`)
}
{
  const d = deck(); d.slides.push({ ...d.slides[1], id: 's3', stateOf: 's2', elements: [text('b4', 'state')] })
  const { ann, bob, net, g } = await apart((p) => act(p, () => { on(p, 'b4').html = 'state ANNA' }), dropSlide('s2'), d)
  act(ann, (x) => { bringBack(x, g) }, 'slides'); await settle(net)
  ok(!!slide(bob, 's3') && !slide(bob, 's3').stateOf && alike(net), 'a state of a slide that is gone comes back as a slide of its own')
}
{
  const d = deck(), c = (main?: true): any => ({ id: 'c', key: 'k', ...(main && { main }) })
  d.slides[0].elements.push({ ...text('m', 'main'), component: c(true) }); d.slides[1].elements.push({ ...text('x', 'copy'), component: c() })
  const { ann, bob, net, g } = await apart((p) => act(p, () => { on(p, 'm').html = 'main ANNA' }), (p) => act(p, () => { slide(p, 's1').elements = slide(p, 's1').elements.filter((e: any) => e.id !== 'm'); on(p, 'x').component = c(true) }), d)
  act(ann, (x) => { bringBack(x, g) }, 'slides'); await settle(net)
  ok(!!on(bob, 'm') && !on(bob, 'm').component?.main && on(bob, 'x').component.main && alike(net), 'a component has one main, also when an old one comes back')
}
{
  const d = deck(), l = lettersGone(d, [{ node: 's1\u001fb2', html: '', letters: [...'x ANNA'].map((t) => ({ t, mine: /[A-Z]/.test(t) })) }], false)
  d.slides[0].elements = d.slides[0].elements.filter((e: any) => e.id !== 'b2'); bringBack(d, l)
  const b = d.slides[0].elements.find((e: any) => e.id === 'b2'); ok(b?.html === 'two ANNA' && d.slides[0].elements.every((e: any) => e.id && e.type), 'letters that are missing in a box, and then the box is deleted as well: the box comes back, with them')
  const n = deck(), node = 's2', part = { node, item: n.slides[1], where: { slide: 's2', after: [] }, words: ['private ANNA'], need: [1], wrote: [{ k: 'notes', v: 'private ANNA' }] }
  bringBack(n, [{ ...part, parts: [part] }]); ok(n.slides[1].notes === 'private ANNA' && n.slides[1].elements.length === 1, 'speaker notes go into the notes again, never onto the slide')
}
ok(J([asText('notes', '[1]'), asText('rows', '{x}'), asText('option', '\0{"series":[{"name":"S","data":[1,{"value":2}]}]}')]) === '[["[1]"],["{x}"],["S: 1, 2"]]', 'a text that looks like something stored is a text')
{
  const { net, l: [ann, bob] } = people(two)
  net.leave(ann); net.leave(bob); act(ann, () => { on(ann, 'b2').html = 'two ANNA' })
  const f = ann.file(); ann.kept = new Map(); ann.close(); ann.open(f); ann.away = true
  act(bob, () => { slide(bob, 's1').elements = slide(bob, 's1').elements.filter((e: any) => e.id !== 'b2') }); await meet(net)
  ok(ann.told.some((x) => x.gone && x.other), 'her file opened in another browser: told as something this copy had')
}
for (const first of ['slide', 'state']) { // a slide with a state, and words of hers in both, whichever she wrote in first
  const d = deck(); d.slides.push({ ...d.slides[1], id: 's3', stateOf: 's2', elements: [text('b4', 'state')] })
  const write = (p: Person, id: string): void => act(p, () => { on(p, id).html = `${on(p, id).html} ANNA` })
  const { ann, bob, net, g } = await apart((p) => { for (const id of first === 'slide' ? ['b3', 'b4'] : ['b4', 'b3']) write(p, id) }, dropSlide('s2'), d)
  act(ann, (x) => { bringBack(x, g) }, 'slides'); await settle(net)
  ok(slide(bob, 's3')?.stateOf === 's2' && J(bob.doc.slides).split('ANNA').length === 3 && alike(net), `a slide and its state come back, her words in the ${first} first: it is its state again`)
}
{
  const d = deck(); d.slides[1].elements = [el('f', 'shape', { shape: 'rect', fill: '#fff', layout: { dir: 'col', gap: 1, pad: [1, 1, 1, 1] } }), { ...text('in', 'in'), parentId: 'f' }]
  const { ann, bob, net, g } = await apart((p) => { act(p, () => { on(p, 'in').html = 'in ANNA' }); act(p, () => { on(p, 'f').name = 'ANNA frame' }) }, (p) => act(p, () => { slide(p, 's2').elements = [] }), d)
  act(ann, (x) => { bringBack(x, g) }, 'slides'); await settle(net)
  ok(on(bob, 'in')?.parentId === 'f' && !!on(bob, 'f') && alike(net), 'a box in a frame, both gone, both with words of hers: it is in the frame again')
}
{
  const { ann, bob, net, g } = await apart((p) => act(p, () => { on(p, 'b3').html = 'three ANNA' }), drop('b3'))
  dropSlide('s2')(bob); await settle(net)
  act(ann, (x) => { bringBack(x, g, 's1') }, 'slides'); await settle(net)
  ok(on(bob, 'b3')?.html === 'three ANNA' && slide(bob, 's1').elements.some((e: any) => e.id === 'b3') && !isGone(ann.doc, g[0]) && alike(net), 'her box was deleted, and its slide later: it comes back onto the slide on the screen')
  const none = deck(); none.slides.pop(); bringBack(none, g, 'no such slide'); ok(isGone(none, g[0]), '…and with no slide for it, it is still gone, and the notice stays')
}
for (const what of ['colour', 'name'] as const) {
  const { g } = await apart((p) => act(p, () => { const o = JSON.parse(J(on(p, 'ch').option)); if (what === 'colour') o.color = ['#123']; else { o.color = ['#123']; o.title = { text: 'ANNA' }; o.yAxis = { name: 'ANNA axis' } } on(p, 'ch').option = o }), drop('ch'))
  ok(what === 'colour' ? !g.length : /ANNA.*ANNA axis/.test(J(g[0]?.words)), `a chart she ${what === 'colour' ? 'only coloured, deleted: nothing to tell' : 'gave a title and an axis a name, deleted: those are words'} (${J(g[0]?.words)})`)
}
{
  const d = deck(); d.slides[0].elements[0].html = 'TODO'
  const { ann, bob, net, g } = await apart((p) => act(p, () => { on(p, 'b3').html = 'TODO' }), drop('b3'), d), told = g.length
  drop('b1')(ann); undo(bob); await settle(net)
  ok(told && on(ann, 'b3')?.html === 'TODO' && !isGone(ann.doc, g[0]), 'two boxes say the same; his deletion of hers is taken back and she deletes the other: nothing is gone')
}
{
  const { ann, g } = await apart((p) => act(p, () => { slide(p, 's2').section = 'ANNA' }), dropSlide('s2'))
  ok(/ANNA/.test(J(g[0]?.words)) && isGone(ann.doc, g[0]), 'the name of a section is words')
}
// everybody is there; her word is on its way to him for a while (a slow line, a large edit before it), and he deletes the place
const LONG = 'text '.repeat(30)
for (const [name, hers, his, size] of [
  ['a short cell', (p: Person) => cell(p, 1, 1, 'ANNA'), drop('tb'), 'd'], ['a long cell', (p: Person) => cell(p, 1, 1, `${LONG}ANNA`), drop('tb'), LONG],
  ['a long text box', (p: Person) => act(p, () => { on(p, 'b2').html = `${LONG}ANNA` }), drop('b2'), LONG], ['long notes', (p: Person) => act(p, () => { slide(p, 's2').notes = `${LONG}ANNA` }), dropSlide('s2'), LONG],
] as Array<[string, (p: Person) => void, (p: Person) => void, string]>) {
  const silent: string[] = []
  for (const late of [2, 5, 7]) for (const phase of [0, 1, 2, 3, 4]) {
    const d = deck(); d.slides[0].elements[1].html = size; d.slides[1].notes = size; d.slides[0].elements[2].rows[1].cells[1].html = size
    const { net, l: [ann, bob] } = people(two, { ...d, collab: { room: 'wss://none.test/d/r', key: 'k', on: true, v: 2 } }), post = net.post.bind(net), held: Array<[Person, any]> = []
    net.live(30_000 + phase * 1000)
    net.post = (from, f) => { if (from === ann && (f as any).t === 'ops') held.push([from, f]); else post(from, f) }
    hers(ann); net.live(late * 1000); his(bob); net.live(2000); net.post = post; for (const [p, f] of held) post(p, f); net.settle(first)
    if (!ann.told.some((x) => x.gone && x.words.join().includes('ANNA'))) silent.push(`${late} s, moment ${phase}`)
  }
  ok(!silent.length, `${name}, her word not come to him for up to seven seconds, and then he deletes it: she is told, at whatever moment (not: ${silent.join('; ') || 'none'})`)
}
ok(!errors.length, `nothing went wrong inside${errors.length ? `: ${errors[0]}` : ''}`)
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
