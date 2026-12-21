#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Undo takes back this person's own step, and only that.
//
//   node scripts/test-slides-undo.ts
//
// The store's undo (slides/src/store.ts, slides/src/undodelta.ts) puts back
// each value its step changed if it is still as the step left it; what someone
// else has changed since stays. Something the step added that someone else has
// changed since stays too, and the store says so ('kept'). And a slide this
// copy brings back gets the elements others added to it meanwhile
// (kernel/src/sync/crdt.ts restoreLimbo, run by the session's flush).
//
// Drives the REAL Store and the REAL engine as the session does (flush = diff
// the shadow against store.doc; receive = apply, adopt the shadow, emit), plus
// one real SyncSession with an inert channel for the section that needs the
// session's own flush. Other copies can run another tree's engine:
// RECEIVER_CRDT=<that tree's slides/src/sync/crdt.ts> (a mixed room).

// The session needs a window for its timers and a document for visibility; it
// gets a channel that carries nothing (one copy, no peers on any channel).
;(globalThis as unknown as { window: unknown }).window = {
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimeout: (h: number) => clearTimeout(h),
  setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
  clearInterval: (h: number) => clearInterval(h),
  addEventListener: () => {},
}
;(globalThis as unknown as { document: unknown }).document = { hidden: false, addEventListener: () => {} }
;(globalThis as unknown as { BroadcastChannel: unknown }).BroadcastChannel = class {
  onmessage: unknown = null
  postMessage() {}
  close() {}
  addEventListener() {}
  removeEventListener() {}
}

const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)

const { Store } = await import('../slides/src/store.ts')
const { defaultText } = await import('../slides/src/model.ts')
const { SyncSession } = await import('../slides/src/sync/session.ts')
const E = await import('../slides/src/sync/crdt.ts')
const RX = process.env.RECEIVER_CRDT ? await import(process.env.RECEIVER_CRDT) : E

type Doc = Record<string, any>
type Op = Record<string, any>
const J = (x: unknown) => JSON.stringify(x)
let failures = 0, checks = 0
const ok = (cond: boolean, msg: string) => { checks++; if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`) }

/** The local copy: the app's Store with the session's flush and receive. */
class Local {
  store: InstanceType<typeof Store>
  st: any
  shadow: string
  kept = 0
  constructor(actor: string, json: string) {
    this.store = new Store(JSON.parse(json))
    this.st = new E.SyncState(actor)
    this.st.adopt(this.store.doc)
    this.shadow = J(this.store.doc)
    this.store.on('kept' as never, () => { this.kept++ })
  }
  flush(): Op[] {
    const ops = JSON.parse(J(this.st.diff(JSON.parse(this.shadow), this.store.doc, { text: true })))
    this.shadow = J(this.store.doc); return ops
  }
  /** as the session's applyRemote: flush, apply, adopt, emit */
  recv(ops: Op[]) {
    this.flush()
    const r = this.st.apply(this.store.doc, JSON.parse(J(ops)))
    if (r.changed) { this.shadow = J(this.store.doc); this.store.emit('doc'); this.store.emit('slides') }
  }
  edit(fn: (d: Doc) => void) { this.store.commit(() => fn(this.store.doc as Doc)); return this.flush() }
  undo() { const r = this.store.undo() as unknown; return { r: r as { kept?: number } | undefined, ops: this.flush() } }
  redo() { const r = this.store.redo() as unknown; return { r: r as { kept?: number } | undefined, ops: this.flush() } }
  get doc() { return this.store.doc as Doc }
}
/** Another copy: document + engine (possibly another tree's). */
class Peer {
  doc: Doc; st: any; shadow: string
  constructor(actor: string, json: string) {
    this.doc = JSON.parse(json)
    this.st = new RX.SyncState(actor)
    this.st.adopt(this.doc); this.shadow = J(this.doc)
  }
  flush(): Op[] { const ops = JSON.parse(J(this.st.diff(JSON.parse(this.shadow), this.doc, { text: true }))); this.shadow = J(this.doc); return ops }
  recv(ops: Op[]) { this.flush(); const r = this.st.apply(this.doc, JSON.parse(J(ops))); if (r.changed) this.shadow = J(this.doc) }
  edit(fn: (d: Doc) => void) { fn(this.doc); return this.flush() }
}

const el = (d: Doc, id: string, slide = 's1') => d.slides.find((s: Doc) => s.id === slide)?.elements.find((e: Doc) => e.id === id) as Doc | undefined
const ids = (d: Doc, slide = 's1') => (d.slides.find((s: Doc) => s.id === slide)?.elements ?? []).map((e: Doc) => e.id).join(',')
const order = (d: Doc) => d.slides.map((s: Doc) => s.id).join(',')
const same = (a: Doc, b: Doc) => J(a.slides) === J(b.slides)
const shape = (id: string, x = 100, fill = '#8FA3BF') => ({ id, type: 'shape', shape: 'rect', x, y: 300, w: 200, h: 200, fill })

const deck = () => J({
  format: 'bento/slides', version: 1, docId: 'd-undo', title: 'Deck',
  size: { width: 1280, height: 720 },
  theme: { background: '#fff', color: '#111', accent: '#f60', fontFamily: 'sans-serif' },
  slides: [
    { id: 's1', background: '#fff', transition: 'fade', notes: '', elements: [{ ...defaultText({ html: 'whole', x: 100, y: 100, w: 600 }), id: 't1' }, shape('e2')] },
    { id: 's2', background: '#fff', transition: 'fade', notes: 'two', elements: [{ ...defaultText({ html: 'two' }), id: 'u1' }] },
  ],
})
const A1 = 'zq7k2m9x', B1 = 'd5w0rj3h', C1 = 'k2xe7nva'

console.log(`\nother copies: ${process.env.RECEIVER_CRDT ?? 'this tree'}`)

console.log('\n1. a property someone else changed since stays')
{
  const D = deck(), A = new Local(A1, D), B = new Peer(B1, D)
  B.recv(A.edit((d) => { el(d, 'e2')!.x = 400 }))
  A.recv(B.edit((d) => { el(d, 'e2')!.fill = '#123456' }))
  const u = A.undo()
  ok(el(A.doc, 'e2')!.x === 100, `A's move is undone (x ${el(A.doc, 'e2')!.x})`)
  ok(el(A.doc, 'e2')!.fill === '#123456', `B's colour stays after A's undo (${el(A.doc, 'e2')!.fill})`)
  B.recv(u.ops)
  ok(same(A.doc, B.doc), 'B agrees with A')
  const r = A.redo()
  ok(el(A.doc, 'e2')!.x === 400 && el(A.doc, 'e2')!.fill === '#123456', `redo moves it again and B's colour still stays (${el(A.doc, 'e2')!.x} ${el(A.doc, 'e2')!.fill})`)
  B.recv(r.ops)
  ok(same(A.doc, B.doc), 'B agrees after redo')
}

console.log('\n2. the same property, changed again by someone else')
{
  const D = deck(), A = new Local(A1, D), B = new Peer(B1, D)
  B.recv(A.edit((d) => { el(d, 'e2')!.fill = '#aa0000' }))
  A.recv(B.edit((d) => { el(d, 'e2')!.fill = '#00aa00' }))
  const u = A.undo()
  ok(el(A.doc, 'e2')!.fill === '#00aa00', `B's later value stays (${el(A.doc, 'e2')!.fill})`)
  ok(u.ops.length === 0, `and the undo sends nothing (${u.ops.length} ops)`)
}

console.log('\n3. text someone else typed since stays')
{
  const D = deck(), A = new Local(A1, D), B = new Peer(B1, D)
  B.recv(A.edit((d) => { el(d, 't1')!.html = 'whole cake' }))
  A.recv(B.edit((d) => { el(d, 't1')!.html = 'whole cake and more' }))
  const u = A.undo()
  ok(el(A.doc, 't1')!.html === 'whole cake and more', `B's words are still there (${J(el(A.doc, 't1')!.html)})`)
  B.recv(u.ops)
  ok(same(A.doc, B.doc), 'B agrees with A')
  const A2 = new Local(A1, D)
  A2.edit((d) => { el(d, 't1')!.html = 'whole cake' })
  A2.undo()
  ok(el(A2.doc, 't1')!.html === 'whole', `alone, undo takes A's own typing back (${J(el(A2.doc, 't1')!.html)})`)
}

console.log('\n4. elements someone else added since stay')
{
  const D = deck(), A = new Local(A1, D), B = new Peer(B1, D)
  B.recv(A.edit((d) => { el(d, 'e2')!.x = 400 }))
  A.recv(B.edit((d) => { d.slides[0].elements.push(shape('y', 700)) }))
  const u = A.undo()
  ok(!!el(A.doc, 'y'), `B's new element stays (${ids(A.doc)})`)
  ok(el(A.doc, 'e2')!.x === 100, 'and A\'s move is undone')
  B.recv(u.ops)
  ok(same(A.doc, B.doc), 'B agrees with A')
}

console.log('\n5. an element A added, then someone else changed')
{
  const D = deck(), A = new Local(A1, D), B = new Peer(B1, D)
  B.recv(A.edit((d) => { d.slides[0].elements.push(shape('n', 500)) }))
  A.recv(B.edit((d) => { el(d, 'n')!.fill = '#0000aa' }))
  const u = A.undo()
  ok(!!el(A.doc, 'n') && el(A.doc, 'n')!.fill === '#0000aa', `the element B changed stays (${ids(A.doc)})`)
  ok(u.r?.kept === 1, `undo reports one thing kept (${J(u.r)})`)
  ok(A.kept === 1, `the store announced 'kept' once (${A.kept})`)
  B.recv(u.ops)
  ok(same(A.doc, B.doc), 'B agrees with A')
}
{
  const D = deck(), A = new Local(A1, D), B = new Peer(B1, D)
  B.recv(A.edit((d) => { d.slides[0].elements.push(shape('n', 500)) }))
  const u = A.undo()
  ok(!el(A.doc, 'n') && u.r?.kept === 0 && A.kept === 0, `unchanged since, it is removed, with no notice (${ids(A.doc)}, kept ${u.r?.kept}, ${A.kept})`)
  B.recv(u.ops)
  const r = A.redo()
  ok(!!el(A.doc, 'n'), `redo brings it back (${ids(A.doc)})`)
  B.recv(r.ops)
  ok(same(A.doc, B.doc), 'B agrees after undo and redo')
}

console.log('\n6. an element A deleted comes back where it was')
{
  const D = deck(), A = new Local(A1, D), B = new Peer(B1, D)
  B.recv(A.edit((d) => { d.slides[0].elements = d.slides[0].elements.filter((e: Doc) => e.id !== 'e2') }))
  A.recv(B.edit((d) => { el(d, 't1')!.x = 250; d.slides[0].elements.push(shape('y', 700)) }))
  const u = A.undo()
  ok(ids(A.doc) === 't1,e2,y', `e2 is back beside t1 (${ids(A.doc)})`)
  ok(el(A.doc, 't1')!.x === 250, `B's move of t1 stays (${el(A.doc, 't1')!.x})`)
  ok(J(el(A.doc, 'e2')) === J(shape('e2')), 'e2 is whole again')
  B.recv(u.ops)
  ok(same(A.doc, B.doc), 'B agrees with A')
}

{
  const D = deck(), A = new Local(A1, D), B = new Peer(B1, D)
  A.recv(B.edit((d) => { d.slides[0].elements.push(shape('y', 700), shape('w', 900)) }))
  B.recv(A.edit((d) => { d.slides[0].elements = d.slides[0].elements.filter((e: Doc) => e.id !== 'e2') }))
  A.recv(B.edit((d) => { const els = d.slides[0].elements; els.push(els.splice(1, 1)[0]) }))
  const u = A.undo()
  ok(ids(A.doc) === 't1,e2,w,y', `e2 is back beside t1, and B's reorder stays (${ids(A.doc)})`)
  B.recv(u.ops)
  ok(same(A.doc, B.doc), 'B agrees with A')
}

console.log('\n7. slides, their order, and the document')
{
  const D = deck(), A = new Local(A1, D), B = new Peer(B1, D)
  B.recv(A.edit((d) => { d.slides.reverse() }))
  A.recv(B.edit((d) => { d.slides.push({ id: 's3', background: '#000', transition: 'fade', notes: '', elements: [] }) }))
  const u = A.undo()
  ok(order(A.doc) === 's1,s2,s3', `A's reorder is undone and B's slide stays (${order(A.doc)})`)
  B.recv(u.ops)
  ok(same(A.doc, B.doc), 'B agrees with A')
}
{
  const D = deck(), A = new Local(A1, D), B = new Peer(B1, D)
  A.recv(B.edit((d) => { d.slides.push({ id: 's3', background: '#000', transition: 'fade', notes: '', elements: [] }) }))
  B.recv(A.edit((d) => { d.slides.reverse() }))
  A.recv(B.edit((d) => { d.slides.unshift(d.slides.pop()) }))
  A.undo()
  ok(order(A.doc) === 's1,s3,s2', `B's slide order stays (${order(A.doc)})`)
}
{
  const D = deck(), A = new Local(A1, D), B = new Peer(B1, D)
  B.recv(A.edit((d) => { d.title = 'Renamed'; d.slides[0].background = '#ff0' }))
  A.recv(B.edit((d) => { d.theme.accent = '#0f0'; d.slides[1].notes = 'from B' }))
  const u = A.undo()
  ok(A.doc.title === 'Deck' && A.doc.slides[0].background === '#fff', `A's title and background are undone (${A.doc.title} ${A.doc.slides[0].background})`)
  ok(A.doc.theme.accent === '#0f0' && A.doc.slides[1].notes === 'from B', `B's accent and notes stay (${A.doc.theme.accent} ${J(A.doc.slides[1].notes)})`)
  B.recv(u.ops)
  ok(J(A.doc.theme) === J(B.doc.theme) && same(A.doc, B.doc), 'B agrees with A')
}
{
  const D = deck(), A = new Local(A1, D), B = new Peer(B1, D)
  B.recv(A.edit((d) => { d.slides.splice(1, 1) }))
  const u = A.undo()
  ok(order(A.doc) === 's1,s2' && ids(A.doc, 's2') === 'u1' && A.doc.slides[1].notes === 'two', `a deleted slide comes back whole (${order(A.doc)} ${ids(A.doc, 's2')})`)
  B.recv(u.ops)
  ok(same(A.doc, B.doc), 'B agrees with A')
}

console.log('\n7b. unusual strings someone else wrote come back exactly')
for (const [tag, v] of [['a string starting with NUL', '\u0000abc'], ['a lone NUL', '\u0000'], ['a NUL then JSON', '\u0000{"a":1}']] as const) {
  const D = deck(), A = new Local(A1, D), B = new Peer(B1, D)
  A.recv(B.edit((d) => { el(d, 'e2')!.name = v }))
  B.recv(A.edit((d) => { el(d, 'e2')!.name = 'mine' }))
  let threw = ''
  let u: { ops: Op[] } = { ops: [] }, r: { ops: Op[] } = { ops: [] }
  try { u = A.undo() } catch (e) { threw = String(e) }
  const back = el(A.doc, 'e2')!.name
  ok(!threw && back === v, `${tag}: undo brings it back and it comes back exactly (${threw || J(back)})`)
  B.recv(u.ops)
  ok(el(B.doc, 'e2')!.name === v && same(A.doc, B.doc), `${tag}: B agrees after undo (${J(el(B.doc, 'e2')!.name)})`)
  try { r = A.redo() } catch (e) { threw = String(e) }
  ok(!threw && el(A.doc, 'e2')!.name === 'mine', `${tag}: redo, and it comes back exactly as ours (${threw || J(el(A.doc, 'e2')!.name)})`)
  B.recv(r.ops)
  ok(same(A.doc, B.doc), `${tag}: B agrees after redo`)
}

console.log('\n8. what is in a step')
{
  const D = deck(), A = new Local(A1, D), B = new Peer(B1, D)
  A.store.checkpoint()
  A.recv(B.edit((d) => { el(d, 'e2')!.fill = '#123456' }))
  for (const x of [150, 200, 260]) { el(A.doc, 'e2')!.x = x; A.store.touch() }
  A.flush()
  A.undo()
  ok(el(A.doc, 'e2')!.x === 100, `a burst of touches is one step (x ${el(A.doc, 'e2')!.x})`)
  ok(el(A.doc, 'e2')!.fill === '#123456', `a change that arrived mid-step is not part of it (${el(A.doc, 'e2')!.fill})`)
}
{
  const A = new Local(A1, deck())
  for (let i = 0; i < 105; i++) A.edit((d) => { d.title = `T${i}` })
  for (let i = 0; i < 110; i++) A.store.undo()
  ok(A.doc.title === 'T4', `at most 100 steps are kept (${A.doc.title})`)
}
{
  const D = deck(), A = new Local(A1, D)
  const other = JSON.parse(D); other.docId = 'd-other'; other.collab = undefined; other.title = 'Other'
  A.store.replaceDoc(other)
  A.undo()
  ok(A.doc.title === 'Deck' && A.doc.docId === 'd-other', `undoing a replace keeps the open file's identity (${A.doc.title} ${A.doc.docId})`)
}

console.log('\n9. a slide A brings back gets what others added to it meanwhile')
{
  const D = deck()
  const store = new Store(JSON.parse(D))
  const sa = new SyncSession(store) as any
  const B = new Peer(B1, D), C = new Peer(C1, D)
  // A deletes s2; B, not yet seeing that, adds two elements to it
  store.commit(() => { store.doc.slides.splice(1, 1) })
  sa.flush()
  const aDel: Op[] = sa.log.slice()
  const bAdd = B.edit((d) => { d.slides[1].elements.unshift(shape('x', 300, '#00aa00')); d.slides[1].elements.push(shape('z', 600, '#aa00aa')) })
  sa.applyRemote(bAdd)
  B.recv(aDel); C.recv(bAdd); C.recv(aDel)
  ok(!store.doc.slides.some((s: Doc) => s.id === 's2'), 'A has no s2 after the crossing')
  // A undoes the delete
  const before = sa.log.length
  store.undo()
  sa.flush()
  const aIns: Op[] = sa.log.slice(before)
  const s2 = store.doc.slides.find((s: Doc) => s.id === 's2')
  ok(!!s2 && ids(store.doc, 's2').includes('x') && ids(store.doc, 's2').includes('z'), `A has B's element on the slide it brought back (${s2 ? ids(store.doc, 's2') : 'no s2'})`)
  B.recv(aIns); C.recv(aIns)
  ok(ids(store.doc, 's2') === ids(B.doc, 's2'), `in the same order as B (${ids(store.doc, 's2')} / ${ids(B.doc, 's2')})`)
  ok(same(store.doc as Doc, B.doc) && same(B.doc, C.doc), 'A, B and C agree')
  const names = (o: Op) => [o.id, o.node?.id, ...(o.node?.elements ?? []).map((e: Doc) => e.id)].map(String)
  ok(!aIns.some((o) => names(o).some((n) => /(^|\u001f)[xz]$/.test(n))), `A's ops do not carry B's elements (${aIns.map((o) => o.op + ':' + o.kind).join(' ')})`)
  ok(J(sa.shadow) !== undefined && JSON.parse(sa.shadow).slides.find((s: Doc) => s.id === 's2')?.elements.length === 3, "A's shadow holds them, so no later flush sends them")
  const later = sa.log.length
  sa.flush()
  ok(sa.log.length === later, 'a later flush sends nothing')
  sa.stop?.()
}
{
  // a restore that stops partway: what it did restore must not be sent as ours
  const D = deck()
  const store = new Store(JSON.parse(D))
  const sa = new SyncSession(store) as any
  const B = new Peer(B1, D)
  store.commit(() => { store.doc.slides.splice(1, 1) })
  sa.flush()
  sa.applyRemote(B.edit((d) => { d.slides[1].elements.push(shape('x', 300)) }))
  const real = sa.state.restoreLimbo
  if (typeof real === 'function') {
    sa.state.restoreLimbo = function (doc: Doc, ids: string[]) {
      const s2 = doc.slides.find((s: Doc) => s.id === 's2')
      if (s2) s2.elements.push(shape('x', 300))
      throw new Error('stopped')
    }
  }
  const quiet = console.error; console.error = () => {}
  store.undo()
  sa.flush()
  const held = JSON.parse(sa.shadow).slides.find((s: Doc) => s.id === 's2')?.elements.some((e: Doc) => e.id === 'x')
  ok(typeof real === 'function' && !!held, `a restore stopped partway still moves the shadow over what it restored (${held ? 'moved' : 'not moved'})`)
  const at = sa.log.length
  sa.flush()
  console.error = quiet
  const later: Op[] = sa.log.slice(at)
  const leaked = sa.log.some((o: Op) => o.a === sa.actor && (o.id === 's2\u001fx' || (o.node?.elements ?? []).some((e: Doc) => e.id === 'x')))
  ok(typeof real === 'function' && !leaked && later.length === 0, `a restore stopped partway sends nothing for what it restored (${typeof real === 'function' ? (leaked ? 'sent' : 'not sent') : 'absent'})`)
  sa.stop?.()
}
{
  const st = new E.SyncState(A1) as any
  const doc = JSON.parse(deck())
  st.adopt(doc)
  st.limbo['s2\u001f7'] = { id: 7, type: 'shape' }
  st.pos['s2\u001f7'] = { p: 's2', o: 'zz', r: [1, 'q'] }
  let threw = false, changed: unknown
  try { changed = typeof st.restoreLimbo === 'function' ? st.restoreLimbo(doc, ['s2']) : 'absent' } catch { threw = true }
  ok(!threw && changed === false && 's2\u001f7' in st.limbo && ids(doc, 's2') === 'u1', `a malformed parked entry is left where it is (${threw ? 'threw' : J(changed)})`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) { console.log(`${failures} FAILED`); process.exit(1) }
process.exit(0)
