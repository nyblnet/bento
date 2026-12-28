#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Everyone sees the same order, also after two people add at one spot.
//
//   node --no-warnings scripts/test-sync-sibling-order.ts      (RUNS=300 for more)
//
// Two copies that insert at one spot mint the same order key for both nodes, and
// every copy sorts those two by id. No key fits between them. Something put there
// went past both for everyone, but stayed in between on its author's screen until
// someone else next changed the structure. The session now re-keys the second of the
// two (SyncEngine.untie).
//
// Real sessions over real stores; the frames are passed on by hand. Held:
//   - put in between, or moved in between: the author's order, everywhere; for
//     elements on a slide and for slides;
//   - a file saved with the two orders already apart comes together when its
//     author opens it, and then goes quiet (it used to send a move at every flush);
//   - someone else's drag of one of the two at that moment holds;
//   - an ordinary edit sends nothing more;
//   - at random: every copy's order is the one its own keys give, after every edit,
//     and all end the same.

const g = globalThis as Record<string, any>
g.window ??= {
  setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (h: any) => clearTimeout(h),
  setInterval: () => 0, clearInterval() {}, addEventListener() {},
}
g.document ??= { hidden: false, addEventListener() {} }
g.BroadcastChannel = class { onmessage = null; addEventListener() {} postMessage() {} close() {} }

const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { Store } = await import('../slides/src/store.ts')
const { SyncSession } = await import('../slides/src/sync/session.ts')
const { newDoc } = await import('../slides/src/model.ts')
const { elKey } = await import('../kernel/src/sync/crdt.ts')
import { mulberry32 } from './lib/sync-fixtures.ts'

let failures = 0, checks = 0
const ok = (cond: unknown, msg: string) => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok  ' : 'FAIL'}  ${msg}`) }
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))
const el = (id: string) => ({ id, type: 'text', x: 0, y: 0, w: 1, h: 1, html: id })
const slide = (id: string, ...els: string[]) => ({ id, background: '#fff', transition: 'fade', notes: '', elements: els.map(el) })

/** One copy of the document: a session whose op batches wait in `out`. */
class Copy {
  store: any; s: any; out: any[][] = []
  constructor(doc: any) {
    this.store = new Store(copy(doc)); this.s = new SyncSession(this.store)
    this.s.send = (f: any) => { if (f.t === 'ops') this.out.push(copy(f.ops)) }
  }
  get slides() { return this.store.doc.slides }
  /** one edit; returns the ops it sent */
  edit(f: (slides: any[]) => void): any[] { this.out = []; this.store.commit(() => f(this.slides)); this.s.flush(); return this.out.flat() }
  take(ops: any[]) { this.s.applyRemote(copy(ops)) }
  show() { return this.slides.map((s: any) => `${s.id}(${s.elements.map((e: any) => e.id).join(' ')})`).join(' ') }
  /** is the order on screen the one these keys give every other copy? */
  sorted() {
    const { pos } = this.s.state, by = (ids: string[]) => [...ids].sort((x, y) => (pos[x].o !== pos[y].o ? (pos[x].o < pos[y].o ? -1 : 1) : x < y ? -1 : 1)).join() === ids.join()
    return by(this.slides.map((s: any) => s.id)) && this.slides.every((s: any) => by(s.elements.map((e: any) => elKey(s.id, e.id))))
  }
}
/** the saved file, with the state it was saved with */
const saved = (c: Copy) => { const d = copy(c.store.doc); d.collab.sync = copy(c.s.state.toJSON()); return d }
let n = 0
const start = (...slides: any[]) => { const d = newDoc() as any; d.docId = `order-${++n}`; d.slides = slides; d.collab = { on: true, v: 2, room: 'wx', key: 'k' }; return d }
const putBefore = (list: any[], id: string, x: any) => list.splice(list.findIndex((y) => y.id === id), 0, x)

console.log('two people add at one spot, then something goes in between')
for (const [what, list, make] of [
  ['elements', (s: any[]) => s[0].elements, el],
  ['slides', (s: any[]) => s, (id: string) => slide(id)],
] as Array<[string, (s: any[]) => any[], (id: string) => any]>) {
  for (const move of [false, true]) {
    const doc = what === 'slides' ? start(slide('p'), slide('q')) : start(slide('s', 'p', 'q'))
    const A = new Copy(doc), B = new Copy(doc)
    const x = A.edit((s) => putBefore(list(s), 'q', make('x'))), y = B.edit((s) => putBefore(list(s), 'q', make('y')))
    A.take(y); B.take(x)
    const ops = A.edit((s) => putBefore(list(s), 'y', move ? list(s).pop() : make('m')))
    B.take(ops)
    const want = move ? 'p x q y' : 'p x m y q'
    const order = (c: Copy) => list(c.slides).map((e: any) => e.id).join(' ')
    ok(order(A) === want && order(B) === want, `${what}, ${move ? 'moved' : 'added'} in between: ${order(A)} for its author, ${order(B)} for the other`)
    B.take(A.edit((s) => putBefore(list(s), 'y', make('m2')))); A.take(B.edit((s) => putBefore(list(s), 'x', make('m3'))))
    ok(A.show() === B.show() && A.sorted() && B.sorted(), `and they go on adding there: ${order(B)}`)
  }
}
{
  // as saved by a version without the repair: the author's file shows m in between, the keys do not
  const doc = start(slide('s', 'p', 'q')), A = new Copy(doc), B = new Copy(doc)
  const x = A.edit((s) => putBefore(s[0].elements, 'q', el('x'))), y = B.edit((s) => putBefore(s[0].elements, 'q', el('y')))
  A.take(y); B.take(x)
  A.s.state.untie = () => {}
  B.take(A.edit((s) => putBefore(s[0].elements, 'y', el('m'))))
  const fileA = saved(A), fileB = saved(B)
  const A2 = new Copy(fileA), B2 = new Copy(fileB), apart = A2.show() !== B2.show()
  B2.take(A2.s.log) // the repair goes out while the session opens
  ok(apart && A2.show() === B2.show() && A2.sorted(), `a file saved with the two orders apart: they come together when its author opens it (${B2.show()})`)
  ok(!A2.edit(() => {}).length && !B2.edit(() => {}).length, 'and after that neither copy sends anything until an edit')
}

{
  // the second of the two is dragged by someone else at the same moment
  const doc = start(slide('s', 'p', 'q')), A = new Copy(doc), B = new Copy(doc)
  const x = A.edit((s) => putBefore(s[0].elements, 'q', el('x'))), y = B.edit((s) => putBefore(s[0].elements, 'q', el('y')))
  A.take(y); B.take(x)
  A.take(B.edit((s) => { s[0].elements[0].x = 1 })) // their clocks past the tie, as in any real session
  const drag = B.edit((s) => { const e = s[0].elements; e.unshift(e.splice(e.findIndex((i: any) => i.id === 'y'), 1)[0]) })
  const put = A.edit((s) => { putBefore(s[0].elements, 'y', el('m')) })
  A.take(drag); B.take(put)
  ok(A.show() === B.show() && A.show().startsWith('s(y p x'), `someone else drags the second of the two meanwhile: their move holds (${A.show()})`)
}
{
  // thirty at one spot, and one that fails half way
  const doc = start(slide('s', 'p', 'q')), all = Array.from({ length: 31 }, () => new Copy(doc))
  const ins = all.slice(1).map((c, i) => c.edit((s) => putBefore(s[0].elements, 'q', el(`t${i + 10}`)))).flat()
  const A = all[0], B = new Copy(doc)
  A.take(ins); B.take(ins)
  const first = A.edit((s) => putBefore(s[0].elements, 't11', el('m'))), then = A.edit((s) => putBefore(s[0].elements, 't12', el('n')))
  B.take(first); B.take(then)
  ok(first.length <= 32 && then.length <= 2 && A.show() === B.show() && A.sorted(), `thirty people at one spot: re-keyed once, not again (${first.length} ops, then ${then.length})`)
  const C = new Copy(doc), D = new Copy(doc); C.take(ins); D.take(ins)
  const mint = C.s.state.stamp; let left = 6; const error = console.error; console.error = () => {}
  C.s.state.stamp = function () { if (!left--) throw new Error('planted'); return mint.call(this) }
  const half = C.edit((s) => putBefore(s[0].elements, 't11', el('m')))
  delete C.s.state.stamp; console.error = error
  D.take(half); D.take(C.edit((s) => { s[0].elements[0].x = 9 }))
  ok(half.length === 6 && half.every((o, i) => o.s === half[0].s + i) && C.show() === D.show() && D.slides[0].elements[0].x === 9, `a repair that fails half way: the edit and what was minted go out, and the next edit brings the rest (${half.length} ops)`)
}

console.log('\nordinary edits send what they always sent')
{
  const A = new Copy(start(slide('s', 'a', 'b', 'c'), slide('t')))
  const sent = [
    A.edit((s) => { s[0].elements[1].x = 3 }), A.edit((s) => { s[0].elements.push(s[0].elements.shift()) }),
    A.edit((s) => { s.reverse() }), A.edit((s) => { s[1].elements.splice(1, 1) }),
  ].map((ops) => ops.map((o) => o.op).join('+'))
  ok(sent.join() === 'set,ord,ord,del', `a move, a drag, a slide reordered, a deletion: one op each (${sent.join(', ')})`)
}

console.log('\nat random')
{
  const runs = Number(process.env.RUNS ?? 80)
  let apart = 0, own = 0, first = ''
  for (let seed = 1; seed <= runs; seed++) {
    const rnd = mulberry32(seed * 7), R = (k: number) => Math.floor(rnd() * k)
    const doc = start(slide('s', 'z')), all = [new Copy(doc), new Copy(doc), new Copy(doc)]
    const inbox = all.map(() => all.map(() => [] as any[]))
    let k = 0
    /** a session also sends what it finds while it takes others' ops */
    const post = (c: number) => { const ops = all[c].out.flat(); all[c].out = []; for (let to = 0; to < 3; to++) if (to !== c) inbox[to][c].push(...ops) }
    const read = (to: number, from: number, count: number) => { const ops = inbox[to][from].splice(0, count); if (ops.length) { all[to].take(ops); post(to) } }
    for (let i = 0; i < 45; i++) {
      const c = R(3)
      if (rnd() < 0.4) { read(c, R(3), 1 + R(5)); continue }
      all[c].edit((slides) => {
        const s = slides[R(slides.length)], what = R(10), e = s.elements, at = R(e.length)
        if (what === 0) slides.splice(R(slides.length + 1), 0, slide(`S${c}-${k++}`, `k${k++}`, `k${k++}`))
        else if (what === 1) slides.splice(R(slides.length), 0, slides.splice(R(slides.length), 1)[0])
        else if (what === 2 && slides.length > 1) slides.splice(R(slides.length), 1)
        else if (what < 7 || !e.length) e.splice(rnd() < 0.5 ? e.length : R(e.length + 1), 0, el(`e${c}-${k++}`))
        else if (what === 7) e.splice(at, 1)
        else e.splice(R(e.length), 0, e.splice(at, 1)[0])
      })
      if (!all[c].sorted()) own++
      post(c)
    }
    for (let round = 0; round < 3; round++) for (let to = 0; to < 3; to++) for (let from = 0; from < 3; from++) read(to, from, 1e9)
    if (new Set(all.map((c) => c.show())).size > 1) { apart++; first ||= `seed ${seed}: ${all.map((c) => c.show()).join(' | ')}` }
  }
  ok(own === 0, `after each of their edits, everyone's screen has the order their keys give (${own} times not, in ${runs} runs)`)
  ok(apart === 0, `three people end the same (${apart} of ${runs} apart${first && `; ${first}`})`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
