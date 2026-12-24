// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw: mind maps and the tree layout.  node scripts/test-draw-mindmap.ts
//
// Tab adds a child topic, Enter a sibling, and the map lays itself out with
// `tree` (draw/src/layout.ts). A layout that depends on the order the page
// happens to store things in would lay one map out two ways on two machines;
// one that overlaps topics is not a layout. This rig holds:
//
//   1. GOLDEN COORDINATES for a small tree, in all four directions.
//   2. DETERMINISM. The same nodes and edges, shuffled, give the same answer
//      to the pixel, over seeded random trees of 200 nodes; sibling order is
//      `at`, then id, never input order.
//   3. NO OVERLAPS, whole-pixel corners, each parent centred on its first and
//      last child (to the half pixel), siblings in `at` order, every child in
//      the column past its parent's.
//   4. TOTAL. A missing root, loops, repeated edges, two parents, nonsense
//      sizes give an answer, never a throw; a 5,000-deep chain does not
//      overflow the stack.
//   5. MIND MAP EDITS (mindmap.ts). Child, child, child, sibling, sibling make
//      the tree asked for, glued at the facing sides, curved, untipped and
//      marked; the root never moves; a second layout moves nothing; a page in
//      another order lays out the same; a map that is not a tree, or has a
//      locked topic, moves nothing but the new topic; a frame cannot take a
//      child; colours: one per main branch, inherited below; a long label
//      widens its topic and the map makes room; a turned topic is laid out
//      by the box it is drawn in; a child never inherits free text (which the
//      canvas deletes while empty) or a kind this build does not know; a
//      label that keeps its topic's size moves no topic the user placed.
//      Auto-layout (Shift+L) with nothing selected leaves a map be; asked for
//      a direction, it lays it out.
//
// Mutations, each run: take the children in input order (no sort) -> 2, 3
// and 5 go red; lay out a map with a locked topic -> 5 goes red; skip the
// contour separation -> 1, 2, 3 and 5 go red; lay out by the upright w and h
// -> 5 goes red (the turned topic); inherit the parent's kind as it is -> 5
// goes red; lay out after every fit, whether or not the size changed -> 5
// goes red.
//
// Node 22+; no DOM.

import { tree, type Dir, type LEdge, type TNode } from '../draw/src/layout.ts'
import { addChild, addSibling, fitTopic, isTopic, layoutMap, mapOf, newRoot, parentOf } from '../draw/src/mindmap.ts'
import { isEdge, isShape, shapeBounds, type Edge, type Page, type Shape } from '../draw/src/model.ts'
import { estimate } from '../draw/src/svg.ts'
import { planTidy } from '../draw/src/tidy.ts'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const eq = (a: unknown, b: unknown, m: string): void => ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`}`)
const H = (s: string): void => console.log(`\n=== ${s} ===`)

function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296 }
}
const shuffle = <T>(a: T[], r: () => number): T[] => {
  const o = a.slice()
  for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [o[i], o[j]] = [o[j], o[i]] }
  return o
}
const flat = (pos: Map<string, { x: number; y: number }>): Array<[string, number, number]> =>
  [...pos].map(([k, p]) => [k, p.x, p.y] as [string, number, number]).sort((a, b) => (a[0] < b[0] ? -1 : 1))

type Box = { x: number; y: number; w: number; h: number }
function overlaps(boxes: Array<[string, Box]>): string[] {
  const out: string[] = []
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const [ia, a] = boxes[i], [ib, b] = boxes[j]
    if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) out.push(`${ia}/${ib}`)
  }
  return out
}

/** a random tree: node i > 0 hangs under a random earlier node */
function randomTree(seed: number, n: number): { nodes: TNode[]; edges: LEdge[] } {
  const r = rng(seed)
  const nodes: TNode[] = []
  const edges: LEdge[] = []
  for (let i = 0; i < n; i++) {
    const id = `n${String(i).padStart(4, '0')}`
    nodes.push({ id, w: 40 + Math.floor(r() * 160), h: 24 + Math.floor(r() * 60), at: Math.floor(r() * 50) })
    if (i) edges.push({ from: nodes[Math.floor(r() * i * (r() < 0.5 ? 1 : 0.3))].id, to: id })
  }
  return { nodes, edges }
}

const DIRS: Dir[] = ['LR', 'RL', 'TB', 'BT']

H('1. golden coordinates')
{
  const nodes: TNode[] = [{ id: 'R', w: 100, h: 40 }, { id: 'a', w: 80, h: 30, at: 1 }, { id: 'b', w: 80, h: 30, at: 2 }, { id: 'c', w: 80, h: 30 }]
  const edges: LEdge[] = [{ from: 'R', to: 'a' }, { from: 'R', to: 'b' }, { from: 'a', to: 'c' }]
  const want: Record<Dir, Array<[string, number, number]>> = {
    LR: [['R', 0, 0], ['a', 156, -18], ['b', 156, 28], ['c', 292, -18]],
    RL: [['R', 0, 0], ['a', -136, -18], ['b', -136, 28], ['c', -272, -18]],
    TB: [['R', 0, 0], ['a', -38, 96], ['b', 58, 96], ['c', -38, 182]],
    BT: [['R', 0, 0], ['a', -38, -86], ['b', 58, -86], ['c', -38, -172]],
  }
  for (const dir of DIRS) eq(flat(tree('R', nodes, edges, { dir }).pos), want[dir], `${dir}: the root at (0, 0), children a column on, centred on them`)
  const L = tree('R', nodes, edges)
  eq([...L.depth], [['R', 0], ['a', 1], ['b', 1], ['c', 2]], 'depths')
  eq([...L.parent], [['a', 'R'], ['b', 'R'], ['c', 'a']], 'parents')
  eq(L.box, { x: 0, y: -18, w: 372, h: 76 }, 'the box it covers')
  // `at` orders siblings; turned round, b comes first
  const swapped = tree('R', nodes.map((n) => (n.id === 'a' ? { ...n, at: 3 } : n)), edges)
  ok(swapped.pos.get('b')!.y < swapped.pos.get('a')!.y, 'a larger `at` puts a sibling after the others')
}

H('2. determinism: shuffled input, the same layout')
{
  let same = 0, tried = 0
  for (let k = 0; k < 30; k++) {
    const { nodes, edges } = randomTree(100 + k, 200)
    for (const dir of DIRS) {
      const a = JSON.stringify(flat(tree('n0000', nodes, edges, { dir }).pos))
      const r = rng(7 + k)
      const b = JSON.stringify(flat(tree('n0000', shuffle(nodes, r), shuffle(edges, r), { dir }).pos))
      tried++
      if (a === b) same++
    }
  }
  ok(same === tried, `${same}/${tried} shuffled 200-node trees laid out to the same pixel`)
  // equal `at`: the id decides, whichever came first
  const nodes: TNode[] = [{ id: 'r', w: 50, h: 20 }, { id: 'y', w: 50, h: 20, at: 5 }, { id: 'x', w: 50, h: 20, at: 5 }]
  const e1 = tree('r', nodes, [{ from: 'r', to: 'y' }, { from: 'r', to: 'x' }])
  const e2 = tree('r', [...nodes].reverse(), [{ from: 'r', to: 'x' }, { from: 'r', to: 'y' }])
  ok(e1.pos.get('x')!.y < e1.pos.get('y')!.y && JSON.stringify(flat(e1.pos)) === JSON.stringify(flat(e2.pos)), 'equal `at`: by id, in any input order')
}

H('3. no overlaps, centred parents, siblings in order')
{
  const bad: string[] = []
  for (let k = 0; k < 40; k++) {
    const { nodes, edges } = randomTree(500 + k, 200)
    for (const dir of DIRS) {
      const L = tree('n0000', nodes, edges, { dir, gap: 12, rankGap: 40 })
      const by = new Map(nodes.map((n) => [n.id, n]))
      const box = (id: string): Box => ({ ...L.pos.get(id)!, w: by.get(id)!.w, h: by.get(id)!.h })
      if (L.pos.size !== 200) bad.push(`${k}/${dir}: placed ${L.pos.size}`)
      const ov = overlaps([...L.pos.keys()].map((id) => [id, box(id)]))
      if (ov.length) bad.push(`${k}/${dir}: overlap ${ov.slice(0, 3).join(' ')}`)
      for (const p of L.pos.values()) if (!Number.isInteger(p.x) || !Number.isInteger(p.y)) bad.push(`${k}/${dir}: not whole`)
      const horiz = dir === 'LR' || dir === 'RL'
      const mid = (id: string): number => (horiz ? box(id).y + box(id).h / 2 : box(id).x + box(id).w / 2)
      const kids = new Map<string, string[]>()
      for (const [c, p] of L.parent) { let l = kids.get(p); if (!l) kids.set(p, (l = [])); l.push(c) }
      for (const [p, cs] of kids) {
        const sorted = cs.slice().sort((a, b) => by.get(a)!.at! - by.get(b)!.at! || (a < b ? -1 : 1))
        const across = sorted.map(mid)
        if (across.some((v, i) => i && v <= across[i - 1])) bad.push(`${k}/${dir}: ${p}'s children out of order`)
        const want = (across[0] + across[across.length - 1]) / 2
        if (Math.abs(mid(p) - want) > 0.5) bad.push(`${k}/${dir}: ${p} off centre by ${mid(p) - want}`)
        for (const c of cs) {
          const P = box(p), C = box(c)
          const past = dir === 'LR' ? C.x >= P.x + P.w + 40 : dir === 'RL' ? C.x + C.w <= P.x - 40 : dir === 'TB' ? C.y >= P.y + P.h + 40 : C.y + C.h <= P.y - 40
          if (!past) bad.push(`${k}/${dir}: ${c} not past ${p}`)
        }
      }
    }
  }
  ok(bad.length === 0, `160 random 200-node trees, four ways: no overlaps, whole pixels, centred, ordered, a column on (${bad.slice(0, 5).join('; ') || 'all good'})`)
}

H('4. total')
{
  const n = (id: string): TNode => ({ id, w: 10, h: 10 })
  eq(tree('nope', [n('a')], []).pos.size, 0, 'a root that is not there: nothing placed')
  const loop = tree('a', [n('a'), n('b'), n('c')], [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'a' }, { from: 'a', to: 'a' }, { from: 'a', to: 'b' }, { from: 'x', to: 'a' }])
  eq([...loop.parent], [['b', 'a'], ['c', 'b']], 'a loop, a self-loop, a repeat and an edge to nowhere: a tree from the root')
  const two = tree('r', [n('r'), n('p'), n('q'), n('z')], [{ from: 'q', to: 'z' }, { from: 'r', to: 'q' }, { from: 'r', to: 'p' }, { from: 'p', to: 'z' }])
  eq(two.parent.get('z'), 'p', 'two parents: the first reached (siblings by id) keeps it')
  const odd = tree('a', [{ id: 'a', w: NaN, h: -5 }, { id: 'b', w: Infinity, h: 1e12 }, { id: 'b', w: 3, h: 3 }], [{ from: 'a', to: 'b' }], { gap: -1, rankGap: NaN })
  ok(odd.pos.size === 2 && [...odd.pos.values()].every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)), `nonsense sizes and options: finite corners (${JSON.stringify(flat(odd.pos))})`)
  const nodes: TNode[] = [], edges: LEdge[] = []
  for (let i = 0; i < 5000; i++) { nodes.push(n(`c${i}`)); if (i) edges.push({ from: `c${i - 1}`, to: `c${i}` }) }
  const t0 = performance.now()
  const chain = tree('c0', nodes, edges)
  ok(chain.pos.size === 5000 && chain.pos.get('c4999')!.y === 0, `a 5,000-deep chain: placed in a line (${(performance.now() - t0).toFixed(0)} ms)`)
  const wide: TNode[] = [n('r')], spokes: LEdge[] = []
  for (let i = 0; i < 5000; i++) { wide.push(n(`s${i}`)); spokes.push({ from: 'r', to: `s${i}` }) }
  const t1 = performance.now()
  tree('r', wide, spokes)
  console.log(`  5,000 children of one root: ${(performance.now() - t1).toFixed(0)} ms (printed, not asserted)`)
}

H('5. mind map edits')
{
  let k = 0
  const ids = (): { topic: string; edge: string } => { k++; return { topic: `t${k}`, edge: `e${k}` } }
  const page: Page = { id: 'p', name: 'P', shapes: [] }
  const root = newRoot(page, 'root', 400, 300)
  root.text = 'Plan'
  page.shapes.push(root)
  const r0 = { x: root.x, y: root.y }
  ok(isTopic(root) && root.kind === 'round' && root.bold === true, `a new root is a marked rounded rectangle (${JSON.stringify(root)})`)
  const a = addChild(page, 'root', ids())!   // t1
  const b = addChild(page, a.id, ids())!     // t2 under t1
  const c = addChild(page, b.id, ids())!     // t3 under t2
  const d = addSibling(page, c.id, ids())!   // t4 under t2, after t3
  const e = addSibling(page, d.id, ids())!   // t5 under t2, after t4
  const by = (id: string): Shape => page.shapes.find((s) => s.id === id) as Shape
  const m = mapOf(page, 'root')!
  eq([...m.parent].sort(), [['t1', 'root'], ['t2', 't1'], ['t3', 't2'], ['t4', 't2'], ['t5', 't2']].sort(), 'Tab, Tab, Tab, Enter, Enter: the tree asked for')
  ok(m.isTree && m.root === 'root' && m.dir === 'LR', 'one root, a tree, growing right')
  ok(by('root').x === r0.x && by('root').y === r0.y, 'the root has not moved')
  const edges = page.shapes.filter(isEdge)
  ok(edges.length === 5 && edges.every((x) => x.route === 'curve' && x.end === 'none' && x.from.side === 'right' && x.to.side === 'left' && !!x.from.el && !!x.to.el),
    'every branch: curved, no tip, glued right side to left side')
  ok(page.shapes.filter(isShape).every(isTopic), 'every new shape is a topic')
  const boxes = page.shapes.filter(isShape).map((s) => [s.id, { x: s.x, y: s.y, w: s.w, h: s.h }] as [string, Box])
  eq(overlaps(boxes), [], 'no topics overlap')
  ok(by('t3').y < by('t4').y && by('t4').y < by('t5').y, 'siblings in the order they were made')
  const y2 = by('t2').y + by('t2').h / 2, mids = ['t3', 't5'].map((id) => by(id).y + by(id).h / 2)
  ok(Math.abs(y2 - (mids[0] + mids[1]) / 2) <= 0.5, 'a parent sits in the middle of its children')
  eq([by('t1').fill, by('t2').fill, by('t3').fill], ['#B5D8FF', '#B5D8FF', '#B5D8FF'], 'a main branch has a colour, and what grows from it shares it')
  const f = addChild(page, 'root', ids())! // t6, second main branch
  ok(by(f.id).fill === '#BFE8B2', 'the next main branch takes the next colour')
  ok(by('t6').y > by('t1').y, 'a new child of the root goes after the others')
  eq(addSibling(page, 'root', ids())!.id, 't7', 'Enter on the root adds a child of the root')
  eq(parentOf(page, 't7'), 'root', '...whose parent is the root')

  const snap = JSON.stringify(page.shapes)
  eq(layoutMap(page, 't3'), 0, 'a second layout moves nothing')
  ok(JSON.stringify(page.shapes) === snap, '...and changes nothing at all')
  // the same map stored in another order lays out the same
  const other: Page = { id: 'p', name: 'P', shapes: shuffle(JSON.parse(snap) as Page['shapes'], rng(3)) }
  for (const s of other.shapes) if (isShape(s) && s.id !== 'root') { s.y += 3; s.x -= 50 }
  layoutMap(other, 'root')
  const pos = (p: Page): string => JSON.stringify(p.shapes.filter(isShape).map((s) => [s.id, s.x, s.y]).sort())
  ok(pos(other) === pos(page), 'shuffled and nudged, the map lays out to the same pixels')

  // a long label widens the topic, and the map makes room
  by('t4').text = 'A much longer label than the box was made for'
  const w0 = by('t4').w
  ok(fitTopic(page, 't4', estimate) && by('t4').w > w0 && by('t4').w <= 320, `a long label widens its topic (${w0} → ${by('t4').w})`)
  by('t4').text = 'A label so long that even the widest topic has to wrap it onto two or three lines to hold it'
  fitTopic(page, 't4', estimate)
  ok(by('t4').w === 320 && by('t4').h > 40, `past the widest, it wraps and grows taller (${by('t4').w}×${by('t4').h})`)
  eq(overlaps(page.shapes.filter(isShape).map((s) => [s.id, { x: s.x, y: s.y, w: s.w, h: s.h }] as [string, Box])), [], 'after the label grew, still no overlaps')
  ok(!fitTopic(page, 't4', estimate), 'fitting again changes nothing')
  // a map arranged by hand is not put back by a label that keeps its topic's size
  by('t1').text = 'Trip'
  fitTopic(page, 't1', estimate)
  const t6 = by('t6'), was6 = { x: t6.x, y: t6.y }
  t6.x += 200; t6.y += 300
  by('t1').text = 'Tour'
  const handMade = JSON.stringify(page.shapes)
  ok(!fitTopic(page, 't1', estimate) && by('t6').x === was6.x + 200 && by('t6').y === was6.y + 300, 'retyping a label that keeps its size moves no topic the user placed')
  ok(JSON.stringify(page.shapes) === handMade, '...and changes nothing at all')
  layoutMap(page, 't1')

  // not a tree: a second branch into t3. Only the new topic is placed.
  page.shapes.push({ id: 'x1', kind: 'edge', from: { el: 't6', x: 0, y: 0 }, to: { el: 't3', x: 0, y: 0 } } as Edge)
  const before = pos(page)
  const g = addChild(page, 't5', ids())!
  ok(g.moved === -1 && mapOf(page, 't5')!.isTree === false, 'in a map that is not a tree, no layout')
  const after = JSON.parse(pos(page)) as Array<[string, number, number]>
  ok(JSON.stringify(after.filter((p) => p[0] !== g.id)) === before, '...nothing but the new topic moves')
  const gs = by(g.id)
  eq(overlaps(page.shapes.filter(isShape).map((s) => [s.id, { x: s.x, y: s.y, w: s.w, h: s.h }] as [string, Box])), [], '...and it is put where nothing is')
  ok(gs.x > by('t5').x, '...past its parent')

  // a locked topic: no layout
  const p2: Page = { id: 'q', name: 'Q', shapes: [] }
  p2.shapes.push(newRoot(p2, 'R', 0, 0))
  addChild(p2, 'R', { topic: 'k1', edge: 'f1' })
  ;(p2.shapes.find((s) => s.id === 'k1') as Shape).locked = true
  const k1 = JSON.stringify(p2.shapes.find((s) => s.id === 'k1'))
  eq(addChild(p2, 'R', { topic: 'k2', edge: 'f2' })!.moved, -1, 'a map with a locked topic is not laid out')
  ok(JSON.stringify(p2.shapes.find((s) => s.id === 'k1')) === k1, '...the locked topic stays exactly as it was')
  eq(addChild(p2, 'k1', { topic: 'k3', edge: 'f3' }), null, 'a locked topic cannot take a child')

  // any shape can start a map; a frame cannot
  const p3: Page = { id: 'r', name: 'R', shapes: [
    { id: 'plain', kind: 'diamond', x: 0, y: 0, w: 100, h: 100, fill: '#ff0000', later: 1 } as Shape,
    { id: 'fr', kind: 'frame', x: 500, y: 0, w: 300, h: 300 },
  ] }
  ok(mapOf(p3, 'plain') === null, 'a shape that is not a topic is in no map')
  const h = addChild(p3, 'plain', { topic: 'h1', edge: 'g1' })!
  const plain = p3.shapes[0] as Shape
  ok(isTopic(plain) && plain.later === 1 && plain.x === 0 && plain.y === 0, 'Tab on any shape makes it a root, keeps its keys, and it stays put')
  ok((p3.shapes.find((s) => s.id === h.id) as Shape).fill === '#B5D8FF', '...its first child takes the first branch colour')
  eq(addChild(p3, 'fr', { topic: 'h2', edge: 'g2' }), null, 'a frame cannot take a child')
  ok(!p3.shapes.some((s) => s.id === 'h2' || s.id === 'g2'), '...and nothing was added')

  // keys a newer build put on a branch end are kept through a layout
  const p4: Page = { id: 's', name: 'S', shapes: [] }
  p4.shapes.push(newRoot(p4, 'R', 0, 0))
  addChild(p4, 'R', { topic: 'u1', edge: 'v1' })
  const v1 = p4.shapes.find((s) => s.id === 'v1') as Edge
  v1.from = { ...v1.from, later: 9, at: [1, 0.5] } as Edge['from']
  v1.pts = [10, 10]
  addChild(p4, 'R', { topic: 'u2', edge: 'v2' })
  ok((v1.from as Record<string, unknown>).later === 9 && v1.from.at === undefined && v1.from.side === 'right' && v1.pts === undefined,
    `a laid-out branch keeps unknown keys on its ends, and loses its waypoints (${JSON.stringify(v1)})`)

  // other directions: a map whose children stand to the left grows left
  const p5: Page = { id: 't', name: 'T', shapes: [] }
  p5.shapes.push(newRoot(p5, 'R', 0, 0))
  addChild(p5, 'R', { topic: 'w1', edge: 'z1' })
  const w1 = p5.shapes.find((s) => s.id === 'w1') as Shape
  w1.x = -400
  addChild(p5, 'R', { topic: 'w2', edge: 'z2' })
  const m5 = mapOf(p5, 'R')!
  const R5 = p5.shapes.find((s) => s.id === 'R') as Shape
  ok(m5.dir === 'RL' && p5.shapes.filter(isShape).every((s) => s.id === 'R' || s.x + s.w < R5.x)
    && p5.shapes.filter(isEdge).every((x) => x.from.side === 'left' && x.to.side === 'right'), 'children dragged to the left: the map grows left, glued left to right')

  // a turned topic is laid out by the box it is drawn in (shapeBounds), so a
  // tall, turned topic does not reach into its neighbours
  const p6: Page = { id: 'u', name: 'U', shapes: [] }
  p6.shapes.push(newRoot(p6, 'R', 0, 0))
  addChild(p6, 'R', { topic: 'y1', edge: 'q1' })
  addChild(p6, 'R', { topic: 'y2', edge: 'q2' })
  const y1 = p6.shapes.find((s) => s.id === 'y1') as Shape
  y1.w = 200; y1.rot = 90
  addChild(p6, 'R', { topic: 'y3', edge: 'q3' })
  const drawn = p6.shapes.filter(isShape).map((s) => [s.id, shapeBounds(s)] as [string, Box])
  eq(overlaps(drawn), [], 'a topic turned on its side takes the room it is drawn in: nothing overlaps on the page')
  ok(p6.shapes.filter(isShape).every((s) => Number.isInteger(s.x) && Number.isInteger(s.y)), '...and every corner is a whole pixel')
  eq(layoutMap(p6, 'R'), 0, '...and a second layout moves nothing')

  // a child never takes a kind it could vanish as, or one this build does not draw
  const p7: Page = { id: 'v', name: 'V', shapes: [] }
  p7.shapes.push(newRoot(p7, 'R', 0, 0))
  addChild(p7, 'R', { topic: 'n1', edge: 'o1' })
  addChild(p7, 'R', { topic: 'n2', edge: 'o2' })
  addChild(p7, 'R', { topic: 'n3', edge: 'o3' })
  ;(p7.shapes.find((s) => s.id === 'n1') as Shape).kind = 'text'
  ;(p7.shapes.find((s) => s.id === 'n2') as Shape).kind = 'hologram'
  ;(p7.shapes.find((s) => s.id === 'n3') as Shape).kind = 'diamond'
  const kinds = ['n1', 'n2', 'n3'].map((id) => { const got = addChild(p7, id, { topic: `${id}c`, edge: `${id}e` })!.id; return (p7.shapes.find((s) => s.id === got) as Shape).kind })
  eq(kinds, ['round', 'round', 'diamond'], 'under free text, or a kind from a newer build, a child is a rounded rectangle; any other kind is inherited')
}

H('6. Auto-layout leaves a map be')
{
  const pm: Page = { id: 'm', name: 'M', shapes: [] }
  pm.shapes.push(newRoot(pm, 'R', 0, 0))
  addChild(pm, 'R', { topic: 'a', edge: 'ea' })
  addChild(pm, 'R', { topic: 'b', edge: 'eb' })
  addChild(pm, 'a', { topic: 'a1', edge: 'ea1' })
  addSibling(pm, 'a1', { topic: 'a2', edge: 'ea2' })
  const quiet = planTidy(pm, null, 'auto')
  ok(quiet.groups === 1 && quiet.moves.length === 0 && quiet.edges.length === 0, `with nothing selected, Auto-layout leaves a mind map as its own layout put it (${quiet.moves.length} moves)`)
  ok(planTidy(pm, null, 'LR').moves.length === 5, 'asked for a direction, it lays the map out like any other diagram')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
