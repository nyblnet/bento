#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw on the sync engine: what a drawing needs from the merge.
//
//   node scripts/test-draw-sync.ts            (SEEDS=200 for a longer schedule)
//
// The engine's own convergence is scripts/test-sync.ts. This rig asks the
// questions that are a DRAWING's: do two people adding shapes at once both
// land in one z-order; does a move survive a concurrent recolour; does a
// delete beat a concurrent edit; what becomes of a connector whose shape was
// deleted under it; does a re-stack agree with a concurrent add. Each is a
// property bento/draw promises, and each would be silently false under a
// wrong shape binding (the mutants at the end prove the rig would see one).
//
// It also holds the two things the app adds around the engine:
//
//   - THE STORE'S REMOTE PATH (draw/src/store.ts). After somebody else's
//     change `lastChange` names exactly what moved, and this person's next
//     undo step does not contain the colleague's edit.
//   - THE COPIES (draw/src/share.ts). What an invite, a view-only copy, a
//     reading copy, a duplicate and the clipboard may carry.
//
// The session itself (draw/src/sync/session.ts) is not loaded here: it pulls
// in the transport, which needs a browser. Its host is four one-line calls
// into the store and the model, and those are what this rig drives.

import { SyncState, DRAW_SHAPE, SyncEngine, shape } from '../draw/src/sync/crdt.ts'
import type { Op } from '../draw/src/sync/crdt.ts'
import {
  FORMAT, VERSION, ROUTER, FIRST_PAGE, addItem, addPage, ensurePage, moveItems, removeItems, removePage, restack,
  shapeOf, isEdge, isShape,
  type DrawDoc, type Edge, type Item, type Page, type Shape,
} from '../draw/src/model.ts'
import { routeEdge } from '../draw/src/router.ts'
import { Store } from '../draw/src/store.ts'
import { DRAW_FIELDS, DOC_MAPS } from '../draw/src/docclass.ts'
import {
  copyCanWrite, duplicateAsNew, forClipboard, inviteCopy, isOwner, isReaderCopy, readerCopy, readingCopy, stampSync,
} from '../draw/src/share.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const H = (s: string) => console.log(`\n=== ${s} ===`)
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
type Obj = Record<string, unknown>

/** Keys sorted all the way down. Two replicas that hold the same item may list
 *  its keys in a different order (one made the key, the other received it),
 *  and that is not a divergence. Arrays keep their order: it is z-order. */
const canon = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(canon)
  if (v && typeof v === 'object') {
    const o = v as Obj
    return Object.fromEntries(Object.keys(o).sort().map((k) => [k, canon(o[k])]))
  }
  return v
}
/** the drawing as a peer sees it: identity and volatile fields aside */
const view = (d: DrawDoc): string => {
  const c = clone(d) as Obj
  delete c.modified; delete c.collab; delete c.docId; delete c.readonly; delete c.template
  return JSON.stringify(canon(c))
}

interface Replica { name: string; doc: DrawDoc; engine: SyncEngine }
type Engine = new (actor: string) => SyncEngine

function replicas(seed: DrawDoc, names: string[], E: Engine = SyncState): Replica[] {
  return names.map((name) => {
    const doc = clone(seed)
    const engine = new E(name)
    engine.adopt(doc as never)
    return { name, doc, engine }
  })
}
const pair = (seed: DrawDoc, E: Engine = SyncState): [Replica, Replica] => replicas(seed, ['ana', 'ben'], E) as [Replica, Replica]
/** a local change: mutate, diff against the before-image, return the ops */
function local(r: Replica, fn: (d: DrawDoc) => void): Op[] {
  const before = clone(r.doc)
  fn(r.doc)
  return r.engine.diff(before as never, r.doc as never, { text: true })
}
const deliver = (r: Replica, ops: Op[]) => r.engine.apply(r.doc as never, clone(ops))

const rect = (id: string, x: number, y: number, over: Obj = {}): Shape => ({ id, kind: 'rect', x, y, w: 100, h: 60, ...over })
const edge = (id: string, from: Obj, to: Obj, over: Obj = {}): Edge => ({ id, kind: 'edge', from, to, ...over } as Edge)
const seed = (): DrawDoc => ({
  format: FORMAT, version: VERSION, docId: 'doc-rig', title: 'Rig', router: ROUTER,
  pages: [{ id: FIRST_PAGE, name: 'Page 1', shapes: [
    rect('a', 0, 0, { text: 'Alpha', fill: '#ffffff' }), rect('b', 300, 0, { text: 'Beta' }), rect('c', 600, 0),
    edge('ab', { el: 'a', x: 100, y: 30 }, { el: 'b', x: 300, y: 30 }),
  ] }],
})
const P = (d: DrawDoc, id = FIRST_PAGE): Page => d.pages.find((p) => p.id === id)!
const order = (d: DrawDoc, id = FIRST_PAGE): string => P(d, id).shapes.map((s) => s.id).join()
const it = (d: DrawDoc, id: string, page = FIRST_PAGE): Item | undefined => P(d, page)?.shapes.find((s) => s.id === id)
const sh = (d: DrawDoc, id: string, page = FIRST_PAGE): Shape => it(d, id, page) as Shape
const finite = (d: DrawDoc, e: Edge, page = FIRST_PAGE): boolean => {
  const r = routeEdge(e, (id) => shapeOf(P(d, page), id), d.router)
  return [r.a.x, r.a.y, r.b.x, r.b.y, r.box.x, r.box.y, r.box.w, r.box.h, r.label.x, r.label.y].every(Number.isFinite)
    && r.flat.length >= 2 && r.flat.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)) && !/NaN|Infinity/.test(r.d)
}

console.log('bento/draw: the drawing on the sync engine')

H('the binding')
ok(DRAW_SHAPE.parents === 'pages' && DRAW_SHAPE.children === 'shapes' && DRAW_SHAPE.text === 'text',
  'the shape is pages / shapes / text (frozen from the first shared file)')
ok(DRAW_SHAPE.classes === DRAW_FIELDS, 'the class map is bound: doc-level keys sync by allowlist')
ok(DOC_MAPS.length === 0 && DRAW_SHAPE.maps.has('assets') && DRAW_SHAPE.maps.has('blobs'),
  'no per-key map of its own yet; assets and blobs are per key as for every app')

// ---- two people add shapes at once -------------------------------------------
H('adding')
{
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { addItem(P(d), rect('na', 0, 200)) })
  const ob = local(b, (d) => { addItem(P(d), rect('nb', 300, 200)) })
  ok(oa.length === 1 && oa[0].op === 'ins', 'a new shape is one insert')
  deliver(a, ob); deliver(b, oa)
  ok(!!it(a.doc, 'na') && !!it(a.doc, 'nb') && !!it(b.doc, 'na') && !!it(b.doc, 'nb'), 'two shapes added at once both land on both replicas')
  ok(order(a.doc) === order(b.doc), `in one z-order on both (${order(a.doc)})`)
  ok(order(a.doc).startsWith('a,b,c,ab,'), 'above everything both had already seen')
  ok(view(a.doc) === view(b.doc), 'and the replicas are equal')
}
{
  const [a, b] = pair(seed())
  const o1 = local(a, (d) => { addItem(P(d), rect('n1', 0, 200)) })
  const o2 = local(a, (d) => { addItem(P(d), rect('n2', 0, 300)) })
  const o3 = local(a, (d) => { sh(d, 'n1').fill = '#ff0000' })
  deliver(b, o3); deliver(b, o1); deliver(b, o2)
  ok(view(a.doc) === view(b.doc), 'three changes delivered out of order converge (an edit can overtake its insert)')
}

// ---- move vs recolour, move vs move ------------------------------------------
H('moving and recolouring')
{
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { moveItems(P(d), new Set(['a']), 40, 80) })
  const ob = local(b, (d) => { sh(d, 'a').fill = '#00aa00' })
  const keys = oa.map((o) => `${o.op} ${(o as unknown as Obj).k}`).sort().join()
  ok(keys === 'set from,set x,set y', `a move is register writes: x and y on the shape, and the glued end of its edge (${keys})`)
  deliver(a, ob); deliver(b, oa)
  for (const r of [a, b]) {
    ok(sh(r.doc, 'a').x === 40 && sh(r.doc, 'a').y === 80 && sh(r.doc, 'a').fill === '#00aa00',
      `${r.name}: one moved it while the other recoloured it, and both survive`)
  }
  ok(view(a.doc) === view(b.doc), 'and the replicas are equal')
}
{
  // Both move the same shape. x and y are SEPARATE registers, each settled on
  // its own, so nothing in the engine promises that both come from one person.
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { const s = sh(d, 'a'); s.x = 111; s.y = 111 })
  const ob = local(b, (d) => { const s = sh(d, 'a'); s.x = 222; s.y = 222 })
  deliver(a, ob); deliver(b, oa)
  ok(view(a.doc) === view(b.doc), 'both move one shape: the replicas agree on where it is')
  const s = sh(a.doc, 'a')
  ok([111, 222].includes(s.x) && [111, 222].includes(s.y), 'and it is at a position somebody chose on each axis')
  console.log(`        (same clocks: x=${s.x} y=${s.y}, ${s.x === s.y ? 'one whole move won' : 'MIXED'})`)
}
{
  // The same race with one side a little ahead on its clock, as a replica that
  // has done more is. This is where a mixed result shows.
  const [a, b] = pair(seed())
  const pre = local(a, (d) => { sh(d, 'c').fill = '#123456' }) // a's clock advances
  const oa = local(a, (d) => { sh(d, 'a').x = 111 }) // a horizontal nudge
  const ob = local(b, (d) => { const s = sh(d, 'a'); s.x = 222; s.y = 222 })
  deliver(a, ob); deliver(b, pre); deliver(b, oa)
  ok(view(a.doc) === view(b.doc), 'a horizontal nudge against a diagonal move: the replicas agree')
  const s = sh(a.doc, 'a')
  const mixed = s.x === 111 && s.y === 222
  ok(s.y === 222, 'the axis only one of them moved keeps that move')
  console.log(`        (x=${s.x} y=${s.y}: ${mixed ? 'MIXED, x from one person and y from the other, which no one drew' : 'one whole move won'})`)
}

// ---- labels ------------------------------------------------------------------
H('labels')
{
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { sh(d, 'a').text = 'Alpha one' })
  const ob = local(b, (d) => { sh(d, 'a').text = 'The Alpha' })
  ok(oa.some((o) => o.op === 'txt'), 'a label edit is a text delta, not a whole-value set')
  deliver(a, ob); deliver(b, oa)
  ok(sh(a.doc, 'a').text === sh(b.doc, 'a').text, 'both edit one label: the text converges')
  const t = sh(a.doc, 'a').text ?? ''
  ok(t.includes('The ') && t.includes(' one') && t.includes('Alpha'), `and keeps both people's words ("${t}")`)
  ok(view(a.doc) === view(b.doc), 'and the replicas are equal')
}
{
  const [a, b] = pair(seed())
  const nasty = 'if a < b && b > c then <img src=x onerror=alert(1)> </scr' + 'ipt>'
  const oa = local(a, (d) => { sh(d, 'c').text = nasty })
  deliver(b, oa)
  ok(sh(b.doc, 'c').text === nasty, 'a first label, markup-looking, crosses the engine byte for byte')
  const ob = local(b, (d) => { delete sh(d, 'c').text })
  deliver(a, ob)
  ok(sh(a.doc, 'c').text === undefined && view(a.doc) === view(b.doc), 'and clearing a label clears it everywhere')
}

// ---- delete ------------------------------------------------------------------
H('deleting')
{
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { removeItems(P(d), new Set(['c'])) })
  const ob = local(b, (d) => { const s = sh(d, 'c'); s.fill = '#ff00ff'; s.text = 'still here?'; s.x = 9 })
  deliver(a, ob); deliver(b, oa)
  ok(!it(a.doc, 'c') && !it(b.doc, 'c'), 'one deletes a shape while the other edits it: it stays deleted on both')
  ok(view(a.doc) === view(b.doc), 'and the replicas are equal')
}
{
  // One deletes a shape, the other draws a connector to it. removeItems frees
  // the ends of the edges the DELETER could see; the new edge it could not see
  // keeps naming the shape.
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { removeItems(P(d), new Set(['b'])) })
  const ob = local(b, (d) => { addItem(P(d), edge('cb', { el: 'c', x: 600, y: 30 }, { el: 'b', x: 400, y: 30 })) })
  deliver(a, ob); deliver(b, oa)
  ok(view(a.doc) === view(b.doc), 'a shape deleted while somebody draws an edge to it: the replicas agree')
  for (const r of [a, b]) {
    const e = it(r.doc, 'cb') as Edge
    ok(!it(r.doc, 'b') && !!e && e.to.el === 'b', `${r.name}: the shape is gone and the new edge's end still names it`)
    ok(finite(r.doc, e), `${r.name}: the router draws that edge from its stored point (finite geometry)`)
    const old = it(r.doc, 'ab') as Edge
    ok(!!old && old.to.el === undefined && finite(r.doc, old), `${r.name}: the edge the deleter could see was set free, not deleted`)
  }
}
{
  // a connector end is ONE register: no half of one person's end, half of another's
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { (it(d, 'ab') as Edge).to = { el: 'c', side: 'left', x: 600, y: 30 } })
  const ob = local(b, (d) => { (it(d, 'ab') as Edge).to = { x: 450, y: 222 } })
  deliver(a, ob); deliver(b, oa)
  const e = (it(a.doc, 'ab') as Edge).to
  const whole = JSON.stringify(canon(e)) === JSON.stringify(canon({ el: 'c', side: 'left', x: 600, y: 30 })) || JSON.stringify(canon(e)) === JSON.stringify(canon({ x: 450, y: 222 }))
  ok(view(a.doc) === view(b.doc) && whole, 'two people re-attach one connector end: one WHOLE end wins, never a blend')
  const pa = local(a, (d) => { (it(d, 'ab') as Edge).pts = [10, 10, 20, 20] })
  const pb = local(b, (d) => { (it(d, 'ab') as Edge).pts = [50, 50] })
  deliver(a, pb); deliver(b, pa)
  const pts = JSON.stringify((it(a.doc, 'ab') as Edge).pts)
  ok(view(a.doc) === view(b.doc) && (pts === '[10,10,20,20]' || pts === '[50,50]'), `and the waypoint list is one value too (${pts})`)
}

// ---- z-order -----------------------------------------------------------------
H('stacking')
{
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { restack(P(d), new Set(['a']), 'front') })
  const ob = local(b, (d) => { addItem(P(d), rect('nb', 0, 200)) })
  deliver(a, ob); deliver(b, oa)
  ok(order(a.doc) === order(b.doc) && view(a.doc) === view(b.doc), `bring to front against a concurrent add converges (${order(a.doc)})`)
  ok(P(a.doc).shapes.length === 5, 'with nothing lost')
}
{
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { restack(P(d), new Set(['ab', 'c']), 'back') })
  const ob = local(b, (d) => { addItem(P(d), rect('nb', 0, 200)); restack(P(d), new Set(['b']), 'front') })
  deliver(b, oa); deliver(a, ob)
  ok(order(a.doc) === order(b.doc) && view(a.doc) === view(b.doc), `send to back against an add and a bring to front converges (${order(a.doc)})`)
  ok(order(a.doc).startsWith('c,ab,'), 'and the two sent back are still at the back, in their own order')
}

// ---- pages ---------------------------------------------------------------------
H('pages')
{
  const s = seed()
  s.pages.push({ id: 'p-2', name: 'Page 2', shapes: [rect('z', 0, 0)] })
  const [a, b] = pair(s)
  const oa = local(a, (d) => { removePage(d, 'p-2') })
  const ob = local(b, (d) => { addItem(P(d, 'p-2'), rect('late', 50, 50)); sh(d, 'z', 'p-2').fill = '#000000' })
  deliver(a, ob); deliver(b, oa)
  ok(!a.doc.pages.some((p) => p.id === 'p-2') && !b.doc.pages.some((p) => p.id === 'p-2'), 'a page deleted while someone draws on it stays deleted')
  ok(view(a.doc) === view(b.doc), 'and the replicas are equal')
}
{
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { const p = addPage(d, 'From Ana'); p.id = 'p-ana' })
  const ob = local(b, (d) => { const p = addPage(d, 'From Ben'); p.id = 'p-ben'; addItem(p, rect('on-ben', 0, 0)) })
  deliver(a, ob); deliver(b, oa)
  ok(a.doc.pages.length === 3 && b.doc.pages.length === 3, 'a page added by each side: both exist on both')
  ok(a.doc.pages.map((p) => p.id).join() === b.doc.pages.map((p) => p.id).join() && view(a.doc) === view(b.doc), 'in one order, with what was drawn on them')
  const ra = local(a, (d) => { P(d).name = 'Overview' })
  const rb = local(b, (d) => { P(d).bg = '#101010' })
  deliver(a, rb); deliver(b, ra)
  ok(P(a.doc).name === 'Overview' && P(a.doc).bg === '#101010' && view(a.doc) === view(b.doc), 'a rename and a recolour of one page both land')
}
{
  // Each removes the other's last page: the list is empty on both, and both
  // repair it. The repair must be the same page on both or the merge keeps two.
  const s = seed()
  s.pages.push({ id: 'p-2', name: 'Page 2', shapes: [] })
  const [a, b] = pair(s)
  const oa = local(a, (d) => { removePage(d, FIRST_PAGE) })
  const ob = local(b, (d) => { removePage(d, 'p-2') })
  deliver(a, ob); deliver(b, oa)
  ok(a.doc.pages.length === 0 && b.doc.pages.length === 0, 'each removing the other\'s last page leaves no page at all (the case heal exists for)')
  const ha = local(a, (d) => { ensurePage(d) })
  const hb = local(b, (d) => { ensurePage(d) })
  deliver(a, hb); deliver(b, ha)
  ok(a.doc.pages.length === 1 && b.doc.pages.length === 1 && a.doc.pages[0].id === FIRST_PAGE,
    `both repair at once and ONE page results, under the fixed id (${a.doc.pages.map((p) => p.id).join()})`)
  ok(view(a.doc) === view(b.doc), 'and the replicas are equal')
}

// ---- keys this build does not know ----------------------------------------------
H('unknown keys')
{
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { sh(d, 'a').xFuture = { deep: [1, 2, { k: 'v' }] }; P(d).xPage = 'kept' })
  deliver(b, oa)
  ok(JSON.stringify(sh(b.doc, 'a').xFuture) === '{"deep":[1,2,{"k":"v"}]}', 'an unknown key on an item rides through')
  ok(P(b.doc).xPage === 'kept', 'and so does an unknown key on a page')
  const back = local(b, (d) => { sh(d, 'a').x = 5 })
  deliver(a, back)
  ok(JSON.stringify(sh(a.doc, 'a').xFuture) === '{"deep":[1,2,{"k":"v"}]}' && view(a.doc) === view(b.doc), 'and survives the other side editing the same item')
}
{
  // A doc-level key is different: those sync by ALLOWLIST. This build does not
  // send a key its class map does not list, so it does not travel from here.
  const [a, b] = pair(seed())
  const oa = local(a, (d) => { (d as Obj).xDocFuture = { n: 1 }; d.title = 'Renamed' })
  ok(!oa.some((o) => JSON.stringify(o).includes('xDocFuture')), 'an unknown doc-level key is NOT sent by this build (allowlist)')
  deliver(b, oa)
  ok((b.doc as Obj).xDocFuture === undefined && b.doc.title === 'Renamed', 'so the peer gets the title and not the unknown key')
  ok(JSON.stringify((a.doc as Obj).xDocFuture) === '{"n":1}', 'while the file that had it keeps it')
  // A NEWER build, whose map classes the key as content, does send it. This
  // build applies it (so the newer build's content is not lost from this
  // replica's file) and still never sends it on.
  const NEWER = shape('pages', 'shapes', 'text', DOC_MAPS, { ...DRAW_FIELDS, xDocFuture: 'content' })
  class Newer extends SyncEngine { constructor(actor: string) { super(actor, NEWER) } }
  const [n] = replicas(seed(), ['newer'], Newer)
  const [o] = replicas(seed(), ['older'])
  const on = local(n, (d) => { (d as Obj).xDocFuture = { n: 2 } })
  ok(on.length === 1, 'a newer build that knows the key sends it')
  deliver(o, on)
  ok(JSON.stringify((o.doc as Obj).xDocFuture) === '{"n":2}', 'and this build applies it: a newer peer\'s doc-level content lands here')
  const oo = local(o, (d) => { (d as Obj).xDocFuture = { n: 3 }; d.title = 'Older edits' })
  ok(oo.length === 1 && !JSON.stringify(oo).includes('xDocFuture'), 'but never sends that key itself, even after changing it')
}

// ---- identity and capability -----------------------------------------------------
H('identity never travels')
{
  const [a, b] = pair(seed())
  b.doc.collab = { room: 'w-ben', key: 'ben-key', role: 'writer' }
  const oa = local(a, (d) => {
    d.docId = 'someone-else'; d.readonly = true; d.template = true; d.policy = 'x'
    d.collab = { room: 'w-evil', key: 'evil', ownerPriv: 'stolen' }
    d.title = 'Renamed'; d.router = 7
  })
  deliver(b, oa)
  ok(b.doc.docId === 'doc-rig', 'docId on the receiver is its own')
  ok(JSON.stringify(b.doc.collab) === '{"room":"w-ben","key":"ben-key","role":"writer"}', 'collab on the receiver is its own')
  ok(b.doc.readonly === undefined && b.doc.template === undefined && b.doc.policy === undefined, 'a peer cannot lock this file, make it a template or tag it')
  ok(!JSON.stringify(oa).includes('stolen') && !JSON.stringify(oa).includes('someone-else'), 'and none of it was ever in the ops')
  ok(b.doc.title === 'Renamed', 'while the title, which is content, does travel')
  // STATED, not wished for: `router` is content too, so it travels like the
  // title. A peer can raise it past what this build draws.
  ok(b.doc.router === 7, 'and so does `router`: the room agrees on one rule set (see the report: a peer can raise it)')
  // a forged op for a floor key is refused on receipt, whoever minted it
  const forged = clone(local(a, (d) => { d.title = 'x' }))
  for (const o of forged as unknown as Obj[]) { if (o.k === 'title') { o.k = 'docId'; o.v = 'forged' } }
  deliver(b, forged)
  ok(b.doc.docId === 'doc-rig', 'a forged op naming docId is refused on receipt')
}

// ---- a saved copy drawn on offline merges back, both ways ------------------------
H('offline fork')
{
  const [a, b] = pair(seed())
  const saved = { doc: clone(b.doc), state: clone(b.engine.toJSON()) }
  const oa = local(a, (d) => { addItem(P(d), rect('while-away', 0, 400)) })
  const fork: Replica = { name: 'ben2', doc: saved.doc, engine: SyncState.fromJSON('ben2', saved.state) }
  fork.engine.adopt(fork.doc as never)
  local(fork, (d) => { addItem(P(d), rect('offline', 300, 400)); sh(d, 'a').fill = '#abcdef' })
  const fromFork = { doc: clone(fork.doc), state: clone(fork.engine.toJSON()) }
  deliver(fork, oa)
  a.engine.mergeSnapshot(a.doc as never, fromFork.doc as never, fromFork.state)
  ok(!!it(a.doc, 'offline') && sh(a.doc, 'a').fill === '#abcdef', 'what was drawn offline reaches the room')
  ok(!!it(fork.doc, 'while-away'), 'and what the room drew reaches the fork')
  ok(view(a.doc) === view(fork.doc), 'both converge')
}

// ---- a seeded random schedule ------------------------------------------------------
H('random schedules')
function mulberry32(seedN: number): () => number {
  let t = seedN >>> 0
  return () => {
    t = (t + 0x6D2B79F5) >>> 0
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}
const COLOURS = ['#ff0000', '#00ff00', '#0000ff', '#ffaa00', '#222222']
const WORDS = ['box', 'flow', 'start', 'end', 'yes', 'no', 'A&B', '<x>']

/**
 * `causal`: a batch reaches a replica only after everything its sender had
 * seen when minting it (what one relay log, or one BroadcastChannel, gives).
 * Otherwise only each sender's own order is kept and senders interleave
 * freely, so an edit can arrive before the edit it was made on top of (what a
 * replica on two transports, or one catching up from several peers, can see).
 */
interface Sched { converged: boolean; butLabels: boolean; lagged: boolean; ops: number; heals: number; detail: string }
interface Batch { ops: Op[]; deps: Record<string, number> }
function schedule(seedN: number, causal: boolean, E: Engine = SyncState, steps = 300): Sched {
  const rnd = mulberry32(seedN)
  const int = (n: number): number => Math.floor(rnd() * n)
  const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)]
  const s = seed()
  s.pages.push({ id: 'p-2', name: 'Page 2', shapes: [rect('z', 0, 0)] })
  const rs = replicas(s, seedN % 2 ? ['ana', 'ben', 'cy'] : ['ana', 'ben'], E)
  // inbox[to][from] = batches not yet delivered, oldest first: order per actor
  // is kept, order between actors is not
  const inbox = new Map<string, Map<string, Batch[]>>()
  /** got[r][x]: how many of x's batches r holds (its own: how many it minted) */
  const got = new Map<string, Record<string, number>>()
  for (const r of rs) {
    inbox.set(r.name, new Map(rs.filter((x) => x !== r).map((x) => [x.name, []])))
    got.set(r.name, Object.fromEntries(rs.map((x) => [x.name, 0])))
  }
  let ids = 0, opCount = 0, heals = 0
  const send = (from: Replica, ops: Op[]): void => {
    if (!ops.length) return
    opCount += ops.length
    const deps = { ...got.get(from.name)! }
    got.get(from.name)![from.name]++
    for (const r of rs) if (r !== from) inbox.get(r.name)!.get(from.name)!.push({ ops, deps })
  }
  /** what the session does after a remote change: repair an emptied drawing as
   *  an ordinary local op */
  const healed = (r: Replica): void => {
    if (r.doc.pages.length) return
    heals++
    send(r, local(r, (d) => { ensurePage(d) }))
  }
  const act = (r: Replica): void => {
    if (!r.doc.pages.length) { healed(r); return }
    const page = pick(r.doc.pages)
    const shapes = page.shapes.filter(isShape)
    const any = page.shapes
    const kind = int(100)
    send(r, local(r, (d) => {
      const p = d.pages.find((x) => x.id === page.id)!
      if (kind < 22 || !any.length) addItem(p, rect(`${r.name}${++ids}`, int(800), int(600), rnd() < 0.3 ? { text: pick(WORDS) } : {}))
      else if (kind < 40 && shapes.length) moveItems(p, new Set([pick(shapes).id]), int(200) - 100, int(200) - 100)
      else if (kind < 52 && shapes.length) pick(shapes).fill = pick(COLOURS)
      else if (kind < 66) {
        const t = pick(any)
        const cur = t.text ?? ''
        const at = int(cur.length + 1)
        const next = rnd() < 0.3 ? cur.slice(0, at) + cur.slice(Math.min(cur.length, at + 2)) : cur.slice(0, at) + pick(WORDS) + cur.slice(at)
        if (next) t.text = next; else delete t.text
      }
      else if (kind < 76) removeItems(p, new Set([pick(any).id]))
      else if (kind < 84) restack(p, new Set([pick(any).id]), rnd() < 0.5 ? 'front' : 'back')
      else if (kind < 93 && shapes.length) {
        const from = pick(shapes), to = pick(shapes)
        addItem(p, edge(`${r.name}${++ids}`, { el: from.id, x: from.x, y: from.y }, rnd() < 0.2 ? { x: int(800), y: int(600) } : { el: to.id, x: to.x, y: to.y },
          rnd() < 0.3 ? { pts: [int(800), int(600)] } : {}))
      }
      else if (kind < 97) { const np = addPage(d, `P ${ids}`); np.id = `p-${r.name}${++ids}` }
      else removePage(d, page.id)
    }))
  }
  const deliverOne = (): boolean => {
    const ready: Array<[Replica, string, Batch[]]> = []
    for (const r of rs) {
      const mine = got.get(r.name)!
      for (const [from, q] of inbox.get(r.name)!) {
        if (!q.length) continue
        if (causal && !Object.entries(q[0].deps).every(([x, n]) => x === from || mine[x] >= n)) continue
        ready.push([r, from, q])
      }
    }
    if (!ready.length) return false
    const [r, from, q] = pick(ready)
    deliver(r, q.shift()!.ops)
    got.get(r.name)![from]++
    healed(r)
    return true
  }
  for (let i = 0; i < steps; i++) {
    if (rnd() < 0.6) act(pick(rs))
    else deliverOne()
  }
  while (deliverOne()) { /* drain; a heal may queue more */ }
  // Everything is delivered. The engine's STATE has converged here, but a
  // replica's document can still be one step behind it ("a re-added page",
  // below), so when the documents differ each replica in turn makes one more
  // unrelated change that the others apply, and they are compared after that.
  const settled = (): boolean => { const v = rs.map((r) => view(r.doc)); return v.every((x) => x === v[0]) }
  const lagged = !settled()
  if (lagged) {
    for (const r of rs) {
      send(r, local(r, (d) => { d.title = `settled by ${r.name}` }))
      while (deliverOne()) { /* drain */ }
    }
  }
  const views = rs.map((r) => view(r.doc))
  const converged = views.every((v) => v === views[0])
  /** the same comparison with every label left out */
  const bare = rs.map((r) => { const d = clone(r.doc); for (const p of d.pages) for (const x of p.shapes) delete x.text; return view(d) })
  const butLabels = bare.every((v) => v === bare[0])
  let detail = ''
  if (!converged) {
    // name the first item the replicas disagree on, and how each holds it
    const flat = (d: DrawDoc): Map<string, string> => {
      const m = new Map<string, string>([['(pages)', d.pages.map((p) => `${p.id}[${p.shapes.map((x) => x.id).join(' ')}]`).join(' ')]])
      for (const p of d.pages) {
        const { shapes, ...rest } = p
        m.set(p.id, JSON.stringify(canon(rest)))
        for (const x of shapes) m.set(`${p.id}/${x.id}`, JSON.stringify(canon(x)))
      }
      return m
    }
    const maps = rs.map((r) => flat(r.doc))
    const key = [...new Set(maps.flatMap((m) => [...m.keys()]))].find((k) => maps.some((m) => m.get(k) !== maps[0].get(k)))
    detail = key ? `${key}: ${rs.map((r, i) => `${r.name}=${maps[i].get(key) ?? '(absent)'}`).join(' | ')}` : 'a doc-level key'
  }
  // every surviving edge must still be drawable, whatever became of its shapes
  for (const r of rs) for (const p of r.doc.pages) for (const x of p.shapes) {
    if (isEdge(x) && !finite(r.doc, x, p.id)) return { converged: false, butLabels: false, lagged, ops: opCount, heals, detail: `edge ${x.id} has no finite route on ${r.name}` }
  }
  return { converged, butLabels, lagged, ops: opCount, heals, detail }
}
const SEEDS = Math.max(1, Number(process.env.SEEDS) || 30)
{
  let bad = 0, ops = 0, heals = 0
  const lag: number[] = []
  for (let n = 1; n <= SEEDS; n++) {
    const r = schedule(n, true)
    ops += r.ops; heals += r.heals
    if (r.lagged) lag.push(n)
    if (!r.converged) { bad++; console.log(`        seed ${n} diverged: ${r.detail.slice(0, 400)}`) }
  }
  ok(bad === 0, `${SEEDS} seeded schedules, causal delivery (2 and 3 replicas, 300 steps each, ${ops} ops, ${heals} repairs): every replica equal after full delivery`)
  console.log(`        ${lag.length} of ${SEEDS} needed one more change to show it${lag.length ? ` (seeds ${lag.join(', ')})` : ''}. See "a re-added page" below.`)
}
{
  let bad = 0, ops = 0
  const hit: number[] = []
  const lag: number[] = []
  for (let n = 1; n <= SEEDS; n++) {
    const r = schedule(n, false)
    ops += r.ops
    if (r.lagged && r.converged) lag.push(n)
    if (!r.butLabels) { bad++; console.log(`        seed ${n} diverged: ${r.detail.slice(0, 400)}`) }
    else if (!r.converged) { hit.push(n); console.log(`        seed ${n}, label only: ${r.detail.slice(0, 300)}`) }
  }
  ok(bad === 0, `${SEEDS} seeded schedules, senders interleaved freely (${ops} ops): pages, items, order and every property but the label are equal on every replica`)
  console.log(`        labels: ${hit.length} of ${SEEDS} left a label differing${hit.length ? ` (seeds ${hit.join(', ')})` : ''}. See "a first label overtaken" below.`)
  console.log(`        ${lag.length} of ${SEEDS} needed one more change to show it${lag.length ? ` (seeds ${lag.join(', ')})` : ''}.`)
}

// ---- two places the engine falls short of what a drawing wants ---------------------
// Both are the ENGINE's behaviour, found by the schedules above at larger SEEDS
// and reduced here. Each row asserts what is true today and would stay true
// if the engine closed the gap; the line under it says whether the gap shows.
H('known gaps')
{
  // A FIRST LABEL OVERTAKEN. `text` is optional on an item. Ana gives a shape
  // its first label (a plain set, there was no text to merge with), Ben edits
  // that label (a text delta on Ana's), and a third replica hears Ben before
  // Ana. The delta has nowhere to land (the item has no `text` key yet), and
  // the generation it started then outranks Ana's set when that arrives. One
  // relay log, or one BroadcastChannel, never orders things this way; a
  // replica on two transports or catching up from several peers can.
  const s = seed()
  const [a, b, c] = replicas(s, ['ana', 'ben', 'cy'])
  const o1 = local(a, (d) => { sh(d, 'c').text = 'A&B' })
  deliver(b, o1)
  const o2 = local(b, (d) => { sh(d, 'c').text = 'A&B, edited' })
  deliver(a, o2)
  deliver(c, o2); deliver(c, o1) // Ben's edit overtakes the label it edits
  const tc = sh(c.doc, 'c').text
  ok(sh(a.doc, 'c').text === 'A&B, edited' && sh(b.doc, 'c').text === 'A&B, edited', 'a first label, then an edit to it: the two who saw them in order agree')
  ok(tc === undefined || tc === 'A&B, edited', 'the replica that heard the edit first holds the edited label or none: never a third text')
  console.log(`        ${tc === undefined ? 'GAP PRESENT: that replica shows NO label, and stays that way until somebody sets the label again' : 'gap closed: it holds the edited label'}`)
  // the same race on a shape that already had a label is merged correctly
  const [a2, b2, c2] = replicas(s, ['ana', 'ben', 'cy'])
  const p1 = local(a2, (d) => { sh(d, 'a').text = 'Alpha one' })
  deliver(b2, p1)
  const p2 = local(b2, (d) => { sh(d, 'a').text = 'Alpha one two' })
  deliver(c2, p2); deliver(c2, p1); deliver(a2, p2)
  ok(sh(c2.doc, 'a').text === 'Alpha one two' && view(a2.doc) === view(c2.doc) && view(b2.doc) === view(c2.doc),
    'the same overtaking on a shape that already had a label converges: the gap is the FIRST label only')
}
{
  // A RE-ADDED PAGE. Ben deletes a page while Ana adds a shape to it: the page
  // stays deleted and Ana's shape is kept by the engine, out of sight. If the
  // same page id is later added again (the repair of an emptied drawing uses
  // the fixed first-page id, and undoing a page delete re-adds its id), the
  // shape returns with it. The replica that did the re-adding only shows it
  // after the next remote change it applies that alters the page list, an
  // item list or a doc-level value (the engine rebuilds its lists only then).
  const s = seed()
  s.pages.push({ id: 'p-2', name: 'Page 2', shapes: [] })
  const [a, b] = pair(s)
  const o1 = local(b, (d) => { removePage(d, FIRST_PAGE) })
  const o2 = local(a, (d) => { addItem(P(d), rect('late', 0, 0)) })
  deliver(a, o1); deliver(b, o2)
  ok(view(a.doc) === view(b.doc) && a.doc.pages.length === 1, 'a page deleted while a shape is added to it: deleted on both, the shape with it')
  const o3 = local(a, (d) => { removePage(d, 'p-2') }) // refused: the last page
  ok(o3.length === 0, 'the last page cannot be removed locally')
  a.doc.pages = []
  const o4 = a.engine.diff({ ...clone(a.doc), pages: clone(b.doc.pages) } as never, a.doc as never, { text: true })
  deliver(b, o4)
  const ha = local(a, (d) => { ensurePage(d) })
  const hb = local(b, (d) => { ensurePage(d) })
  deliver(a, hb); deliver(b, ha)
  const shown = (r: Replica): string => order(r.doc)
  const lag = shown(a) !== shown(b)
  const during = `${shown(a) || '(empty)'} | ${shown(b) || '(empty)'}`
  const n1 = local(a, (d) => { d.title = 'one more' }); deliver(b, n1)
  const n2 = local(b, (d) => { d.title = 'and back' }); deliver(a, n2)
  ok(view(a.doc) === view(b.doc), 'both repair the emptied drawing: after one more change each way the replicas are equal')
  ok(shown(a) === 'late', `and the shape drawn on the deleted page is back on the repaired one (${shown(a)})`)
  console.log(`        ${lag ? `LAG PRESENT: right after the repairs crossed the replicas showed ${during}` : 'no lag: equal as soon as the repairs crossed'}`)
}

// ---- the store's remote path -------------------------------------------------------
H('the store: somebody else\'s change')
const idsOf = (s: Store): string => [...s.lastChange.ids].sort().join()
/** what the session does around a remote batch, in its order: capture, apply,
 *  repair, clamp, mark dirty, announce */
function remote(store: Store, engine: SyncEngine, ops: Op[], capture = true): boolean {
  if (capture) store.beforeRemote()
  engine.apply(store.doc as never, clone(ops))
  ensurePage(store.doc)
  const sel = store.clampView()
  store.setDirty(true)
  store.emit('remote')
  return sel
}
function storeAndPeer(s = seed()): { store: Store; engine: SyncEngine; peer: Replica } {
  const store = new Store(clone(s))
  const engine = new SyncState('me')
  engine.adopt(store.doc as never)
  const [peer] = replicas(s, ['peer'])
  return { store, engine, peer }
}
{
  const { store, engine, peer } = storeAndPeer()
  const seen: string[] = []
  store.on('remote', () => seen.push(`remote:${idsOf(store)}`))
  store.on('doc', () => seen.push('doc'))
  store.on('view', () => seen.push('view'))
  const rev = store.revision
  const ops = local(peer, (d) => { sh(d, 'a').fill = '#00aa00'; addItem(P(d), rect('n1', 0, 300)); removeItems(P(d), new Set(['c'])) })
  remote(store, engine, ops)
  ok(idsOf(store) === 'a,c,n1' && store.lastChange.pageId === FIRST_PAGE && !store.lastChange.full,
    `after a remote change lastChange names exactly the changed ids (${idsOf(store)})`)
  ok(store.lastChange.order, 'and says the z-order changed (an add and a remove)')
  ok(seen.join(' ') === 'remote:a,c,n1', `a listener on 'remote' already finds it there, and no 'doc' is announced (${seen.join(' ')})`)
  ok(store.undoDepth === 0 && !store.canUndo, 'a remote change is not an undo step')
  ok(store.revision > rev && store.dirty, 'the revision moves and the file is unsaved, whoever made the change')

  // a local in-place edit of a DIFFERENT item, committed the way a drag is
  sh(store.doc, 'b').x += 50
  ok(store.change(() => {}), 'a local gesture on another item commits')
  ok(idsOf(store) === 'b', `and its step holds only that item (${idsOf(store)})`)
  ok(store.undo(), 'undo')
  ok(sh(store.doc, 'b').x === 300, 'puts the local move back')
  ok(sh(store.doc, 'a').fill === '#00aa00' && !!it(store.doc, 'n1') && !it(store.doc, 'c'), 'and the colleague\'s recolour, add and delete are all still there')
  ok(store.redo() && sh(store.doc, 'b').x === 350 && sh(store.doc, 'a').fill === '#00aa00', 'redo too')
}
{
  // POSITIVE CONTROL: the same sequence with the event never emitted. The
  // shadow then misses the remote edit, the local step swallows it, and undo
  // reverts the colleague. So the rows above are measuring the absorb.
  const { store, engine, peer } = storeAndPeer()
  engine.apply(store.doc as never, clone(local(peer, (d) => { sh(d, 'a').fill = '#00aa00' })))
  sh(store.doc, 'b').x += 50
  store.change(() => {})
  const swallowed = idsOf(store)
  store.undo()
  ok(swallowed === 'a,b' && sh(store.doc, 'a').fill === '#ffffff',
    `control: without the 'remote' event the same undo DOES revert the colleague (step held ${swallowed})`)
}
{
  // a drag in flight when the remote change lands: the model already holds the
  // dragged shape's new place, and that is not the colleague's doing
  const { store, engine, peer } = storeAndPeer()
  sh(store.doc, 'b').x = 420; sh(store.doc, 'b').y = 77 // mid-drag, uncommitted
  const ops = local(peer, (d) => { sh(d, 'a').fill = '#00aa00'; sh(d, 'b').fill = '#bb0000' })
  remote(store, engine, ops)
  ok(idsOf(store) === 'a,b', `a remote change during a drag: lastChange holds what the COLLEAGUE touched (${idsOf(store)})`)
  sh(store.doc, 'b').x = 500 // the drag goes on, then ends
  store.change(() => {})
  ok(idsOf(store) === 'b', 'the drag commits as one step on the dragged shape')
  store.undo()
  const b = sh(store.doc, 'b')
  ok(b.x === 300 && b.y === 0, `undo returns it to where the drag STARTED, not to where it was when the change landed (x=${b.x} y=${b.y})`)
  ok(b.fill === '#bb0000' && sh(store.doc, 'a').fill === '#00aa00', 'and keeps the colleague\'s recolour of that very shape')
}
{
  // the same, but nobody told the store a change was coming (beforeRemote is
  // optional): stated plainly, the in-flight movement is then taken as remote
  const { store, engine, peer } = storeAndPeer()
  sh(store.doc, 'b').x = 420
  remote(store, engine, local(peer, (d) => { sh(d, 'a').fill = '#00aa00' }), false)
  ok(idsOf(store) === 'a,b', 'without beforeRemote an in-flight drag is counted with the remote change (why the session host always calls it)')
}
{
  // other pages, and the page list
  const s = seed()
  s.pages.push({ id: 'p-2', name: 'Page 2', shapes: [rect('z', 0, 0)] })
  const { store, engine, peer } = storeAndPeer(s)
  remote(store, engine, local(peer, (d) => { sh(d, 'z', 'p-2').fill = '#111111' }))
  ok(store.lastChange.pageId === 'p-2' && idsOf(store) === 'z' && !store.lastChange.full, 'a remote change on another page names that page, and is not a repaint of this one')
  remote(store, engine, local(peer, (d) => { sh(d, 'z', 'p-2').x = 9; sh(d, 'a').x = 9 }))
  ok(store.lastChange.full && store.lastChange.pageId === FIRST_PAGE && idsOf(store) === 'a', 'changes on several pages: full, and still exact for the open page')
  remote(store, engine, local(peer, (d) => { const p = addPage(d, 'New'); p.id = 'p-3'; addItem(p, rect('q', 0, 0)) }))
  ok(store.lastChange.full && idsOf(store) === '', 'a page added remotely: full (the page list changed), nothing on the open page')
  remote(store, engine, local(peer, (d) => { P(d).name = 'Renamed' }))
  ok(store.lastChange.full && idsOf(store) === '', 'a page renamed remotely: full, nothing to redraw on the canvas')
  // the new page has a shadow: a gesture on it is undoable at once
  store.openPage('p-3')
  sh(store.doc, 'q', 'p-3').x = 70
  ok(store.change(() => {}) && idsOf(store) === 'q', 'a page that arrived remotely is ready for a gesture')
  store.undo()
  ok(sh(store.doc, 'q', 'p-3').x === 0, 'and that gesture undoes')
  remote(store, engine, [])
  ok(!store.lastChange.full && idsOf(store) === '' && store.lastChange.pageId === null, 'a remote event that changed no page (an asset arriving) asks for no repaint')
}
{
  // the open page and the selection are removed under this tab
  const s = seed()
  s.pages.push({ id: 'p-2', name: 'Page 2', shapes: [rect('z', 0, 0), rect('y', 9, 9)] })
  const { store, engine, peer } = storeAndPeer(s)
  store.openPage('p-2')
  store.select(['z', 'y'])
  const seen: string[] = []
  store.on('remote', () => seen.push(`remote@${store.pageId}`))
  store.on('view', () => seen.push(`view@${store.pageId}:${[...store.selection].join('+')}`))
  const sel = remote(store, engine, local(peer, (d) => { removeItems(P(d, 'p-2'), new Set(['z'])) }))
  ok(sel && [...store.selection].join() === 'y', 'a selected shape deleted remotely leaves the selection (clampView says the selection changed)')
  ok(seen.join(' ') === 'remote@p-2 view@p-2:y', `'view' follows the repaint, never precedes it (${seen.join(' ')})`)
  seen.length = 0
  ok(!remote(store, engine, local(peer, (d) => { sh(d, 'a').x = 1 })) && seen.join() === 'remote@p-2', 'a change elsewhere does not disturb the selection or announce a view')
  // a local step on p-2, then p-2 is deleted remotely
  sh(store.doc, 'y', 'p-2').x = 99
  store.change(() => {})
  seen.length = 0
  remote(store, engine, local(peer, (d) => { removePage(d, 'p-2') }))
  ok(store.pageId === FIRST_PAGE && store.selection.size === 0 && store.page.id === FIRST_PAGE, 'the open page deleted remotely: this tab moves to a page that exists')
  ok(seen.join(' ') === `remote@${FIRST_PAGE} view@${FIRST_PAGE}:` && store.lastChange.full, 'and is told so, after the repaint')
  let threw = ''
  try { store.undo() } catch (e) { threw = String(e) }
  ok(!threw && !store.doc.pages.some((p) => p.id === 'p-2'), `undoing a step whose page was removed remotely does not throw, and does not bring the page back${threw ? ` (${threw})` : ''}`)
}
{
  // page-list steps undo what THEY changed
  const { store, engine, peer } = storeAndPeer()
  store.changeDoc(() => { store.page.name = 'Mine' })
  remote(store, engine, local(peer, (d) => { const p = addPage(d, 'Theirs'); p.id = 'p-theirs'; addItem(p, rect('t', 0, 0)) }))
  store.undo()
  ok(store.doc.pages[0].name === 'Page 1', 'undoing a rename puts the name back')
  ok(store.doc.pages.some((p) => p.id === 'p-theirs' && p.shapes.length === 1), 'and does not delete the page a colleague added since')
  store.redo()
  ok(store.doc.pages[0].name === 'Mine' && store.doc.pages.length === 2, 'redo likewise')
  // a page this person added, undone after a colleague drew on it: the step
  // removes the page it added (last writer wins), and redo brings their shape back with it
  store.changeDoc(() => { const p = addPage(store.doc, 'Added'); p.id = 'p-added' })
  const eng2 = peer.engine
  eng2.apply(peer.doc as never, clone(engine.diff(clone({ ...store.doc, pages: store.doc.pages.filter((p) => p.id !== 'p-added') }) as never, store.doc as never, { text: true })))
  remote(store, engine, local(peer, (d) => { addItem(P(d, 'p-added'), rect('theirs', 0, 0)) }))
  store.undo()
  ok(!store.doc.pages.some((p) => p.id === 'p-added'), 'undoing "add page" removes that page even if a colleague drew on it (last writer wins)')
  store.redo()
  ok(!!it(store.doc, 'theirs', 'p-added'), 'and redo returns it with what they drew')
}
{
  // commit(): the session's own doc-level write
  const { store } = storeAndPeer()
  let docs = 0
  store.on('doc', () => docs++)
  store.commit(() => { (store.doc.blobs ??= {}).k = { key: 'h', mime: 'image/png', size: 3 } })
  ok(docs === 1 && store.undoDepth === 0 && store.dirty && !store.lastChange.full && store.lastChange.pageId === null,
    'commit() announces a doc-level change, records no undo step and asks for no repaint')
  store.readOnly = true
  store.commit(() => { store.doc.title = 'no' })
  ok(store.doc.title === 'Rig', 'and is refused on a locked copy')
  // a locked copy still takes remote changes
  const { store: ro, engine, peer } = storeAndPeer()
  ro.readOnly = true
  remote(ro, engine, local(peer, (d) => { sh(d, 'a').x = 77 }))
  ok(sh(ro.doc, 'a').x === 77 && idsOf(ro) === 'a', 'a locked (view-only) copy still follows remote changes')
}

// ---- the copies --------------------------------------------------------------------
H('the copies')
{
  const SYNC = { v: 2, marker: 'sync-state' } as never
  const owner = seed()
  owner.collab = {
    room: 'wROOM', key: 'READKEY', on: true, v: 2, owner: 'OWNERPUB', ownerPriv: 'OWNERPRIV-secret',
    writerPub: 'WPUB', writerPriv: 'WPRIV-secret', sync: SYNC,
  }
  ;(owner as Obj).xDocFuture = { n: 1 }
  const invite = { pub: 'INVPUB', priv: 'INVPRIV', role: 'writer' as const, sig: 'SIG' }
  const keys = (d: DrawDoc): string[] => Object.keys(d.collab ?? {})
  const before = JSON.stringify(owner)

  ok(isOwner(owner) && copyCanWrite(owner.collab) && !isReaderCopy(owner), 'the owner copy is an owner and can write')
  const inv = inviteCopy(owner, invite)!
  ok(!!inv && inv.docId === owner.docId && inv.collab?.room === 'wROOM' && inv.collab?.key === 'READKEY' && inv.collab?.on === true, 'an invite copy keeps the identity and joins the same room, live')
  ok(JSON.stringify(inv.collab?.invite) === JSON.stringify(invite) && !keys(inv).includes('ownerPriv') && !keys(inv).includes('writerPriv'),
    'it carries the invite and neither the owner\'s nor the writer\'s private key')
  ok(!JSON.stringify(inv).includes('-secret'), 'no private key material anywhere in it')
  ok(!isOwner(inv) && copyCanWrite(inv.collab) && inv.readonly === undefined, 'an invited copy can write and is not an owner')
  ok(inviteCopy(inv, invite) === null, 'inviteCopy is null for a non-owner: an invited copy cannot invite')
  const noRoom = seed()
  ok(inviteCopy(noRoom, invite) === null && readerCopy(noRoom) === null, 'and a drawing with no room yields neither an invite nor a view-only copy')

  const rd = readerCopy(owner)!
  ok(!!rd && rd.collab?.room === 'wROOM' && rd.collab?.key === 'READKEY' && rd.collab?.role === 'reader', 'a view-only copy follows the same room as a reader')
  ok(!keys(rd).includes('ownerPriv') && !keys(rd).includes('writerPriv') && !keys(rd).includes('invite'), `it holds no ownerPriv, no writerPriv and no invite (${keys(rd).join()})`)
  ok(!JSON.stringify(rd).includes('-secret') && !JSON.stringify(rd).includes('INVPRIV'), 'no private key material anywhere in it')
  ok(isReaderCopy(rd) && !copyCanWrite(rd.collab) && !isOwner(rd), 'it is a reader copy and cannot write')
  const rdOfInv = readerCopy(inv)!
  ok(!keys(rdOfInv).includes('invite') && !JSON.stringify(rdOfInv).includes('INVPRIV'), 'a view-only copy made FROM an invited copy drops the invite too')
  ok(!copyCanWrite({ room: 'r', key: 'k', role: 'audience' }) && !copyCanWrite({ room: 'r', key: 'k', role: 'later' as never }) && !copyCanWrite(undefined),
    'copyCanWrite is an allowlist: an unknown role, or no room, cannot write')

  const rg = readingCopy(owner)
  ok(rg.collab === undefined && !('collab' in rg) && rg.readonly === true, 'a reading copy has no collab and is readonly')
  ok(readingCopy(seed()).readonly === true, 'readonly is SET, even when the source never had the field')
  ok(view(rg) === view(seed()), 'and holds the whole drawing')

  const dup = duplicateAsNew(owner, '2026-01-01T00:00:00.000Z')
  ok(dup.docId !== owner.docId && !!dup.docId && dup.collab === undefined && !('collab' in dup), 'a duplicate has a new docId and no collab')
  ok(dup.created === '2026-01-01T00:00:00.000Z' && JSON.stringify(dup.pages) === JSON.stringify(owner.pages), 'a new creation date, the same pages')
  ok(JSON.stringify((dup as Obj).xDocFuture) === '{"n":1}', 'and keeps a key this build does not know (it is still the owner\'s own file)')

  const cb = forClipboard(owner)
  ok(cb.collab === undefined && !JSON.stringify(cb).includes('KEY') && !JSON.stringify(cb).includes('secret'), 'the clipboard copy has no keys')
  for (const [name, c] of [['invite', inv], ['view-only', rd], ['reading', rg], ['clipboard', cb]] as const) {
    ok((c as Obj).xDocFuture === undefined && c.template === undefined, `${name}: an unclassed doc-level key and the template flag stay behind`)
  }
  ok(JSON.stringify(owner) === before, 'none of this changed the source')

  let stamped = 0
  const session = { stampInto: (d: DrawDoc) => { stamped++; void d } }
  stampSync({ readOnly: false, doc: owner }, session)
  stampSync({ readOnly: true, doc: owner }, session)
  stampSync({ readOnly: false, doc: owner }, null)
  ok(stamped === 1, 'stampSync stamps a writable copy once, and never a locked one')
}

// ---- mutants: a wrong binding must turn a row above red ----------------------------
// Same engine, same edits. Each proves one row is measuring the binding and
// not something any binding would give.
H('mutants')
{
  // no text key: the label is one last-writer-wins value
  const WRONG = shape('pages', 'shapes', 'kind', DOC_MAPS, DRAW_FIELDS)
  class Wrong extends SyncEngine { constructor(actor: string) { super(actor, WRONG) } }
  const [a, b] = pair(seed(), Wrong)
  const oa = local(a, (d) => { sh(d, 'a').text = 'Alpha one' })
  const ob = local(b, (d) => { sh(d, 'a').text = 'The Alpha' })
  deliver(a, ob); deliver(b, oa)
  const t = sh(a.doc, 'a').text ?? ''
  ok(!(t.includes('The ') && t.includes(' one')) && !oa.some((o) => o.op === 'txt'),
    `mutant (text key is not 'text') loses one person's words: "${t}", so the label rows measure the binding`)
}
{
  // the wrong child key: the engine never looks inside a page
  const WRONG = shape('pages', 'items', 'text', DOC_MAPS, DRAW_FIELDS)
  class Wrong extends SyncEngine { constructor(actor: string) { super(actor, WRONG) } }
  let threw = ''
  let both = false
  try {
    const [a, b] = pair(seed(), Wrong)
    const oa = local(a, (d) => { addItem(P(d), rect('na', 0, 200)) })
    const ob = local(b, (d) => { addItem(P(d), rect('nb', 300, 200)) })
    deliver(a, ob); deliver(b, oa)
    both = !!it(a.doc, 'na') && !!it(a.doc, 'nb') && !!it(b.doc, 'na') && !!it(b.doc, 'nb')
  } catch (e) { threw = (e as Error).constructor.name }
  ok(!both, `mutant (child key is not 'shapes') cannot merge a concurrent add${threw ? `: the engine refuses the drawing outright (${threw})` : ''}, so the adding rows measure the binding`)
}
{
  // no class map: doc-level keys go by denylist, and an unknown one is echoed
  const WRONG = shape('pages', 'shapes', 'text')
  class Wrong extends SyncEngine { constructor(actor: string) { super(actor, WRONG) } }
  const [a] = pair(seed(), Wrong)
  const oa = local(a, (d) => { (d as Obj).xDocFuture = { n: 1 } })
  ok(JSON.stringify(oa).includes('xDocFuture'), 'mutant (no class map) sends an unknown doc-level key, so the allowlist row measures the binding')
}
{
  const r = schedule(1, true, SyncState, 60)
  ok(r.converged && r.ops > 0, `and the schedule the mutants are held against really runs (${r.ops} ops in 60 steps)`)
}

console.log(`\ntest-draw-sync: ${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
