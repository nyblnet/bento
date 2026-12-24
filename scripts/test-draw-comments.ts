// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw review comments rig.  node scripts/test-draw-comments.ts
//
// draw/src/comments.ts (the format) and the comment half of draw/src/store.ts
// are DOM-free, so every rule about a comment runs under node. The pins, the
// thread and the panel are section AG of scripts/test-draw-editor-browser.mjs.
//
// What this rig holds:
//
//   1. HOSTILE INPUT IS BOUNDED, NEVER TRUSTED. `doc.comments` from a file is
//      read by `cleanComments`, through parseDoc: wrong types, a map that is
//      not one, keys that would reach a prototype, text far past the limit,
//      control characters in a name, tens of thousands of entries. What comes
//      out is a map this app can draw, what was dropped or cut is reported,
//      and keys this build does not know are kept on what it keeps.
//   2. ONE ORDER. Threads come out by page (in page order), then time, then
//      id, whatever order the file stored them in; replies by time, then id.
//      Pin numbers follow it and a resolved thread keeps its number.
//   3. A COMMENT OUTLIVES ITS ITEM. Removing the item (delete, or the undo of
//      its add) leaves the thread at the point where the item LAST was, not
//      where it was when the comment was written; `el` stays, so undoing the
//      delete puts the pin back on the item.
//   4. EVERY CHANGE IS ONE UNDO STEP that records only the entries it touched,
//      undo and redo are exact, a locked copy refuses, and an emptied map
//      leaves the drawing.
//   5. COMMENTS ARE NOT THE DRAWING: the SVG writer and the still never show
//      one.
//
// Mutations, each judged by exit code:
//   1. in comments.ts cleanComments: accept every key (drop the ID test), or
//      skip the TEXT_MAX cut, or drop the MAX_COMMENTS bound -> 1 goes red.
//   2. sort threads by insertion order (drop roots.sort), or compare with
//      localeCompare-free `<` on `at` only (drop the id tie-break) -> 2 goes red.
//   3. remove `this.settle(...)` from Store.change or from Store.travel -> 3
//      goes red; delete `el` in settleRemoved -> 3 goes red; read a glued
//      connector end's stored x, y (absent) instead of its shape -> 3 goes red.
//   4. record the whole map in changeComments, or skip the readOnly check ->
//      4 goes red.

import { Store } from '../draw/src/store.ts'
import { FORMAT, LIMIT, ROUTER, VERSION, parseDoc, shapeBounds } from '../draw/src/model.ts'
import type { DrawDoc, Item, Shape } from '../draw/src/model.ts'
import {
  AUTHOR_MAX, MAX_COMMENTS, TEXT_MAX, addReply, addThread, anchorOf, cleanComments, itemPoint, pageThreads,
  removeReply, removeThread, setResolved, threadsOf, type CommentMap,
} from '../draw/src/comments.ts'
import { previewOf } from '../draw/src/preview.ts'
import { pageSvg, type Measure } from '../draw/src/svg.ts'
import { routerFor } from '../draw/src/scene.ts'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s: string): void => console.log(`\n=== ${s} ===`)
const J = (v: unknown): string => JSON.stringify(v)

const rect = (id: string, x: number, y: number, over: Partial<Shape> = {}): Shape => ({ id, kind: 'rect', x, y, w: 100, h: 60, ...over })
const mkDoc = (comments?: unknown): DrawDoc => {
  const d: DrawDoc = {
    format: FORMAT, version: VERSION, docId: 'doc-comments', title: 'T', router: ROUTER,
    pages: [
      { id: 'p-1', name: 'One', shapes: [rect('a', 0, 0), rect('b', 300, 0, { rot: 30 }), { id: 'e', kind: 'edge', from: { el: 'a', x: 100, y: 30 }, to: { el: 'b', x: 300, y: 30 } } as Item] },
      { id: 'p-2', name: 'Two', shapes: [rect('c', 0, 0)] },
    ],
  }
  if (comments !== undefined) d.comments = comments as CommentMap
  return d
}
const parse = (d: unknown): { doc: DrawDoc; repaired: string[] } => {
  const r = parseDoc(J(d))
  if (!r.ok) throw new Error(`parse failed: ${r.detail}`)
  return { doc: r.doc, repaired: r.repaired }
}
const thread = (id: string, over: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ id, page: 'p-1', x: 10, y: 20, author: 'Ada', at: '2026-12-01T10:00:00.000Z', text: `thread ${id}`, ...over })

// ─────────────────────────────────────────────────────────────── 1. hostile
H('1. hostile input is bounded, never trusted')
{
  const none = parse(mkDoc())
  ok(!('comments' in none.doc) && !none.repaired.length, 'a drawing without comments gets no comments key and no repair')

  for (const bad of [[], 'x', 7, null, true]) {
    const r = parse(mkDoc(bad))
    ok(!('comments' in r.doc) && r.repaired.some((x) => /comments were not a map/.test(x)), `comments as ${J(bad)}: dropped, and said (${J(r.repaired)})`)
  }

  // keys that must never become keys, and values that are not comments
  const raw = `{"format":"bento/draw","version":1,"docId":"d","title":"T","router":2,"pages":[{"id":"p-1","name":"One","shapes":[]}],
    "comments":{"__proto__":{"text":"pp","polluted":1},"constructor":{"text":"c"},"1abc":{"text":"digit"},"":{"text":"empty"},
    "${'k'.repeat(65)}":{"text":"long"},"ok1":{"text":"fine","author":"Ada","at":"2026-12-01T10:00:00Z","page":"p-1","x":1,"y":2,"future":{"keep":true}},
    "noText":{"author":"x"},"numText":{"text":42},"arr":[1,2],"str":"x"}}`
  const r = parseDoc(raw)
  const m = r.ok ? r.doc.comments as CommentMap : {}
  ok(r.ok && Object.getPrototypeOf(m) === Object.prototype && ({} as Record<string, unknown>).polluted === undefined, 'a "__proto__" key reaches no prototype')
  ok(J(Object.keys(m).sort()) === J(['constructor', 'ok1']), `only well-formed ids with text are kept (${J(Object.keys(m))})`)
  ok(J(m.ok1?.future) === J({ keep: true }), 'a key this build does not know is kept on an entry')
  ok(r.ok && r.repaired.some((x) => /^8 comment\(s\) could not be read/.test(x)), `what was dropped is counted (${r.ok ? J(r.repaired) : ''})`)

  // field by field
  const f = parse(mkDoc({
    x1: thread('other', { text: 'id differs from key' }),
    x2: thread('x2', { author: 'Eve\n\u0000\u202eX' + 'y'.repeat(200), at: 12, resolved: 'yes', x: Infinity, y: -1e30, el: 5, page: 9, text: 'a\u0000b\r\nc\u0007' }),
    x3: thread('x3', { text: 'z'.repeat(TEXT_MAX * 3), at: 'x'.repeat(41) }),
    x4: { id: 'x4', parent: 'x1', author: 'Bo', at: '2026-12-01T11:00:00Z', text: 'reply', page: 'kept-on-a-reply' },
    x5: { id: 'x5', parent: 'x5', text: 'answers itself' },
    x6: { id: 'x6', parent: 9, text: 'parent not a string' },
    x7: { id: 'x7', parent: 'nobody', text: 'an orphan reply is kept, not listed' },
  }))
  const c = f.doc.comments!
  ok(c.x1.id === 'x1', 'an id that differs from its key takes the key')
  ok(c.x2.author.length === AUTHOR_MAX && !/[\n\u0000]/.test(c.x2.author) && c.x2.author.startsWith('Eve'), `a name is one line, bounded (${J(c.x2.author.slice(0, 12))}, ${c.x2.author.length})`)
  ok(c.x2.text === 'ab\nc', `text keeps line breaks and loses control characters (${J(c.x2.text)})`)
  ok(c.x2.at === '' && !('resolved' in c.x2) && c.x2.x === 0 && c.x2.y === -LIMIT && !('el' in c.x2) && !('page' in c.x2), `wrong types are repaired, not trusted (${J([c.x2.at, c.x2.x, c.x2.y])})`)
  ok(c.x3.text.length === TEXT_MAX && c.x3.at === '', `text past ${TEXT_MAX} characters is cut to it; an overlong time is dropped`)
  ok(!c.x5 && !c.x6 && !!c.x4 && !!c.x7, 'a reply to itself or to no string is dropped; an orphan reply is kept')
  ok(f.repaired.some((x) => /2 comment\(s\) could not be read/.test(x)) && f.repaired.some((x) => /cut to size/.test(x)), `dropped and cut are both said (${J(f.repaired)})`)
  ok(J(threadsOf(f.doc).map((x) => x.root.id).filter((id) => id === 'x7')) === '[]', 'an orphan reply is not listed as a thread')

  // huge
  const big: Record<string, unknown> = {}
  for (let i = 0; i < MAX_COMMENTS + 3000; i++) big[`c${i}`] = thread(`c${i}`, { text: 'w'.repeat(50) })
  const t0 = performance.now()
  const h = parse(mkDoc(big))
  const ms = performance.now() - t0
  const keys = Object.keys(h.doc.comments!)
  ok(keys.length === MAX_COMMENTS && keys[0] === 'c0' && keys[keys.length - 1] === `c${MAX_COMMENTS - 1}`, `${MAX_COMMENTS + 3000} entries: the first ${MAX_COMMENTS} in file order are kept (${keys.length})`)
  ok(h.repaired.some((x) => x.startsWith('3000 comment(s)')), 'and the rest are counted as dropped')
  console.log(`        (read ${MAX_COMMENTS + 3000} comments in ${ms.toFixed(0)} ms; printed, never asserted)`)

  // a clean map round-trips byte for byte
  const once = parse(mkDoc({ a1: thread('a1'), a2: { id: 'a2', parent: 'a1', author: 'Bo', at: '2026-12-01T11:00:00.000Z', text: 'reply' } }))
  const twice = parse(once.doc)
  ok(J(once.doc.comments) === J(twice.doc.comments) && !once.repaired.length && !twice.repaired.length, 'a clean map is read without repair and round-trips exactly')
}

// ─────────────────────────────────────────────────────────────── 2. order
H('2. one order, whatever the file stored')
{
  const entries: Array<[string, Record<string, unknown>]> = [
    ['t9', thread('t9', { page: 'p-2', at: '2026-12-01T09:00:00Z' })],
    ['t3', thread('t3', { at: '2026-12-02T00:00:00Z' })],
    ['t1', thread('t1', { at: '2026-12-01T00:00:00Z' })],
    ['t2', thread('t2', { at: '2026-12-01T00:00:00Z' })], // same time as t1: the id decides
    ['tg', thread('tg', { page: 'gone', at: '2020-01-01T00:00:00Z' })], // on no page: last, however early
    ['r2', { parent: 't1', author: 'B', at: '2026-12-03T00:00:00Z', text: 'second' }],
    ['r1', { parent: 't1', author: 'A', at: '2026-12-02T00:00:00Z', text: 'first' }],
    ['r0', { parent: 't1', author: 'A', at: '2026-12-02T00:00:00Z', text: 'first too' }],
  ]
  const want = J(['t1', 't2', 't3', 't9', 'tg'])
  let same = true
  let seed = 7
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
  for (let k = 0; k < 40; k++) {
    const shuffled = [...entries].sort(() => rnd() - 0.5)
    const d = parse(mkDoc(Object.fromEntries(shuffled))).doc
    const th = threadsOf(d)
    if (J(th.map((x) => x.root.id)) !== want || J(th[0].replies.map((x) => x.id)) !== J(['r0', 'r1', 'r2'])) { same = false; console.log(`        ${J(shuffled.map((x) => x[0]))} -> ${J(th.map((x) => x.root.id))}`) }
  }
  ok(same, `40 storage orders give one thread order ${want}, replies by time then id`)
  const d = parse(mkDoc(Object.fromEntries(entries))).doc
  ok(J(pageThreads(d, 'p-1').map((x) => [x.root.id, x.n])) === J([['t1', 1], ['t2', 2], ['t3', 3]]), 'pins are numbered per page, 1…')
  setResolved(d, 't2', true)
  ok(J(pageThreads(d, 'p-1').map((x) => [x.root.id, x.n])) === J([['t1', 1], ['t2', 2], ['t3', 3]]), 'a resolved thread keeps its number, and so do the ones after it')
}

// ─────────────────────────────────────────────────────── 3. anchor fallback
H('3. a comment outlives its item')
{
  const s = new Store(parse(mkDoc()).doc)
  const a0 = s.page.shapes.find((x) => x.id === 'a') as Shape
  s.changeComments(() => { addThread(s.doc, { id: 'ca', page: 'p-1', el: 'a', ...itemPoint(a0), author: 'Ada', at: '2026-12-01T00:00:00Z', text: 'about a' }) })
  s.changeComments(() => { addThread(s.doc, { id: 'cb', page: 'p-1', el: 'b', ...itemPoint(s.page.shapes.find((x) => x.id === 'b')!), author: 'Ada', at: '2026-12-01T00:00:01Z', text: 'about turned b' }) })
  const root = (): CommentMap[string] => s.doc.comments!.ca
  ok(J(anchorOf(root(), s.page)) === J({ x: 100, y: 0 }), `on its item: the top right corner (${J(anchorOf(root(), s.page))})`)
  const b = s.page.shapes.find((x) => x.id === 'b') as Shape
  const bb = shapeBounds(b)
  ok(J(anchorOf(s.doc.comments!.cb, s.page)) === J({ x: Math.round((bb.x + bb.w) * 100) / 100, y: Math.round(bb.y * 100) / 100 }), 'a turned shape: the corner of its bounds')
  // the item moves AFTER the comment was written: the pin follows; the stored point does not
  s.change(() => { const it = s.page.shapes.find((x) => x.id === 'a') as Shape; it.x = 500; it.y = 400 })
  ok(J(anchorOf(root(), s.page)) === J({ x: 600, y: 400 }) && root().x === 100, 'the pin rides on the moved item; the stored point is not rewritten by a move')
  // deleted: the thread stays where the item LAST was
  s.change(() => { s.page.shapes = s.page.shapes.filter((x) => x.id !== 'a') })
  ok(root().el === 'a' && J(anchorOf(root(), s.page)) === J({ x: 600, y: 400 }), `deleted: the pin stays where the item last was, and keeps its el (${J(root())})`)
  s.undo()
  ok(!!s.page.shapes.find((x) => x.id === 'a') && J(anchorOf(root(), s.page)) === J({ x: 600, y: 400 }), 'undo the delete: back on the item')
  s.undo() // the move
  ok(J(anchorOf(root(), s.page)) === J({ x: 100, y: 0 }), 'undo the move: on the item where it was')
  // an item that leaves by the undo of its add (Store.travel, not Store.change)
  s.changeComments(() => { addThread(s.doc, { id: 'cn', page: 'p-1', el: 'n', x: 0, y: 0, author: 'Ada', at: '2026-12-01T00:00:02Z', text: 'about n, before n' }) })
  s.change(() => { s.page.shapes.push(rect('n', 1000, 1000)) })
  s.change(() => { const it = s.page.shapes.find((x) => x.id === 'n') as Shape; it.x = 2000 })
  ok(J(anchorOf(s.doc.comments!.cn, s.page)) === J({ x: 2100, y: 1000 }), 'a thread rides on its item once it exists')
  s.undo() // the move
  s.undo() // the add of n: n leaves by undo
  ok(!s.page.shapes.find((x) => x.id === 'n') && J([s.doc.comments!.cn.x, s.doc.comments!.cn.y]) === J([1100, 1000]),
    `the undo of its add: the thread keeps where the item last was (${J([s.doc.comments!.cn.x, s.doc.comments!.cn.y])})`)
  s.redo(); s.redo()
  ok(J(anchorOf(s.doc.comments!.cn, s.page)) === J({ x: 2100, y: 1000 }), 'redo: back on the item')
  s.change(() => { s.page.shapes = s.page.shapes.filter((x) => x.id !== 'n') })
  ok(J({ x: s.doc.comments!.cn.x, y: s.doc.comments!.cn.y }) === J({ x: 2100, y: 1000 }), `removed after a move: the thread keeps its LAST point (${J([s.doc.comments!.cn.x, s.doc.comments!.cn.y])})`)
  // a connector
  const e = s.page.shapes.find((x) => x.id === 'e')!
  ok(J(itemPoint(e)) === J({ x: 200, y: 30 }), 'a connector, once gone, keeps the middle of its stored ends')
  // a connector glued at both ends stores no point (`{ el }` only, as the
  // canvas makes them): removed, its thread keeps the middle between the
  // shapes, never 0,0
  {
    const g = new Store(parse(mkDoc()).doc)
    g.change(() => { g.page.shapes.push({ id: 'g', kind: 'edge', from: { el: 'c0' }, to: { el: 'c1' } } as Item, rect('c0', 1000, 1000), rect('c1', 1400, 1000)) })
    g.changeComments(() => { addThread(g.doc, { id: 'cg', page: 'p-1', el: 'g', x: 1250, y: 1030, author: 'Ada', at: '2026-12-01T00:00:00Z', text: 'about g' }) })
    const find = (id: string): Item | undefined => g.page.shapes.find((x) => x.id === id)
    ok(J(itemPoint(find('g')!, find)) === J({ x: 1250, y: 1030 }), `a glued connector's point is the middle between its shapes (${J(itemPoint(find('g')!, find))})`)
    g.change(() => { const c1 = find('c1') as Shape; c1.x = 1800 })
    g.change(() => { g.page.shapes = g.page.shapes.filter((x) => x.id !== 'g') })
    const cg = g.doc.comments!.cg
    ok(J([cg.x, cg.y]) === J([1450, 1030]), `removed after a shape moved: the thread keeps where the glued connector last was, not 0,0 (${J([cg.x, cg.y])})`)
    g.undo()
    g.change(() => { g.page.shapes = g.page.shapes.filter((x) => !['g', 'c0', 'c1'].includes(x.id)) })
    ok(J([g.doc.comments!.cg.x, g.doc.comments!.cg.y]) === J([1450, 1030]), 'removed with both its shapes in one step: still where it was')
    ok(itemPoint({ id: 'z', kind: 'edge', from: { el: 'nope' }, to: { el: 'gone' } } as Item, find) === null, 'a connector with no end to place gives no point (the stored one stays)')
  }
  // a thread on another page is not moved by a removal on this one
  s.changeComments(() => { addThread(s.doc, { id: 'cc', page: 'p-2', el: 'b', x: 7, y: 8, author: 'Ada', at: '2026-12-01T00:00:03Z', text: 'same id, other page' }) })
  s.change(() => { s.page.shapes = s.page.shapes.filter((x) => x.id !== 'b') })
  ok(s.doc.comments!.cc.x === 7 && s.doc.comments!.cc.y === 8, 'a thread on another page with the same item id is left alone')
}

// ───────────────────────────────────────────────────────────── 4. undo
H('4. one undo step each, exact, refused when locked')
{
  const s = new Store(parse(mkDoc()).doc)
  const pageJson = J(s.doc.pages)
  let doc = 0
  s.on('doc', () => doc++)
  const d0 = s.undoDepth
  ok(s.changeComments(() => { addThread(s.doc, { id: 'k1', page: 'p-1', x: 5, y: 5, author: 'Ada', at: '2026-12-01T00:00:00Z', text: 'hello' }) }), 'a new thread is a change')
  ok(s.undoDepth === d0 + 1 && doc === 1 && s.lastChange.comments === true && s.lastChange.ids.size === 0 && !s.lastChange.full, `one step, one 'doc' event that names no item (${J({ ...s.lastChange, ids: [...s.lastChange.ids] })})`)
  ok(s.dirty, 'and the drawing is edited')
  const after1 = J(s.doc.comments)
  s.changeComments(() => { addReply(s.doc, 'k1', { id: 'k2', author: 'Bo', at: '2026-12-01T00:01:00Z', text: 'a reply' }) })
  s.changeComments(() => { setResolved(s.doc, 'k1', true) })
  const after3 = J(s.doc.comments)
  ok(!s.changeComments(() => { setResolved(s.doc, 'k1', true) }) && s.undoDepth === d0 + 3, 'a change that changes nothing records nothing')
  s.undo()
  ok(!s.doc.comments!.k1.resolved && !!s.doc.comments!.k2, 'undo: reopened, the reply still there')
  s.undo()
  ok(J(s.doc.comments) === after1, 'undo: exactly as before the reply')
  s.undo()
  ok(!('comments' in s.doc), 'undo the first thread: the map leaves the drawing')
  s.redo(); s.redo(); s.redo()
  ok(J(s.doc.comments) === after3, 'redo: exactly as after')
  ok(J(s.doc.pages) === pageJson, 'no walk through comment history touched an item')
  // a step records only what changed
  for (let i = 0; i < 200; i++) s.changeComments(() => { addThread(s.doc, { id: `m${i}`, page: 'p-1', x: i, y: 0, author: 'Ada', at: '2026-12-01T00:00:00Z', text: 'x'.repeat(200) }) })
  const before = s.undoBytes
  s.changeComments(() => { setResolved(s.doc, 'm7', true) })
  const cost = s.undoBytes - before
  ok(cost < 800, `resolving one of 200 threads costs ${cost} bytes of undo, not the map`)
  s.changeComments(() => { removeThread(s.doc, 'k1') })
  ok(!s.doc.comments!.k1 && !s.doc.comments!.k2, 'deleting a thread deletes its replies')
  s.undo()
  ok(!!s.doc.comments!.k1 && !!s.doc.comments!.k2, 'and undo brings both back')
  s.changeComments(() => { removeReply(s.doc, 'k2') })
  ok(!s.doc.comments!.k2 && !!s.doc.comments!.k1, 'deleting a reply leaves the thread')
  ok(!removeReply(s.doc, 'k1'), 'removeReply never takes a thread')

  // the actions refuse what is not a comment
  const t = parse(mkDoc()).doc
  ok(!addThread(t, { id: 'z1', page: 'p-1', x: 0, y: 0, author: 'A', at: '', text: '   ' }), 'an empty comment is not added')
  ok(!addThread(t, { id: '__proto__', page: 'p-1', x: 0, y: 0, author: 'A', at: '', text: 'x' }), 'nor one with an id that is not one')
  addThread(t, { id: 'z2', page: 'p-1', x: 0, y: 0, author: 'A\nB', at: '', text: 'x' })
  addReply(t, 'z2', { id: 'z3', author: 'A', at: '', text: 'r' })
  ok(t.comments!.z2.author === 'A B', 'a typed name is one line')
  ok(!addReply(t, 'z3', { id: 'z4', author: 'A', at: '', text: 'r' }), 'a reply answers a thread, never a reply')
  const full = parse(mkDoc()).doc
  for (let i = 0; i < MAX_COMMENTS; i++) addThread(full, { id: `f${i}`, page: 'p-1', x: 0, y: 0, author: 'A', at: '', text: 'x' })
  ok(!addThread(full, { id: 'over', page: 'p-1', x: 0, y: 0, author: 'A', at: '', text: 'x' }), `a drawing holds ${MAX_COMMENTS} entries and no more`)

  // a locked copy
  const ro = parse(mkDoc({ r1: thread('r1') })).doc
  ro.readonly = true
  const rs = new Store(ro)
  ok(!rs.changeComments(() => { addReply(rs.doc, 'r1', { id: 'r2', author: 'A', at: '', text: 'no' }) }) && rs.undoDepth === 0, 'a reading copy refuses')
}

// ─────────────────────────────────────────────────── 5. not the drawing
H('5. comments are not the drawing')
{
  const MARK = 'SECRET-REVIEW-NOTE'
  const d = parse(mkDoc({ s1: thread('s1', { text: MARK, author: MARK }), s2: thread('s2', { el: 'a', text: MARK }) })).doc
  const measure: Measure = (text, px) => text.length * px * 0.55
  const page = d.pages[0]
  const svg = pageSvg(page, routerFor(page.shapes, d.router), measure, { bg: null, title: 'x' }).svg
  ok(svg.length > 200 && !svg.includes(MARK), 'the SVG export of a commented page holds no comment')
  const still = previewOf(d, measure)
  ok(still.tier !== 'card' ? !still.svg.includes(MARK) : true, 'nor does the still a save writes')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
