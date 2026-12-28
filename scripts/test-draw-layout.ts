// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw: the layered layout and "Auto-layout".  node scripts/test-draw-layout.ts
//
// A layout that changes with the order shapes happen to be stored in would
// tidy the same drawing two ways on two machines, and one that overlaps boxes
// is not tidy. This rig holds:
//
//   1. GOLDEN COORDINATES for a few small graphs, in all four directions.
//   2. DETERMINISM. The same nodes and edges, shuffled, give the same answer
//      to the pixel, over seeded random graphs with cycles.
//   3. NO OVERLAPS, whole-pixel corners, and for a graph without cycles every
//      edge points down its layers (and across them on the page).
//   4. TOTAL. Nothing, nonsense sizes, repeated ids, loops and edges to
//      nowhere give an answer, never a throw.
//   5. AUTO-LAYOUT. Only the selection (and what its frames hold) moves; frames
//      and locked shapes never do; a frame grows to keep its shapes; a group
//      keeps its corner unless something that stays is in the way; connectors
//      lose their waypoints and face each other; one plan, applied, is exact.
//   7. A SECOND PRESS MOVES NOTHING. The boxes of a layout start at (0, 0) even
//      when a long edge's lane runs outside them (else each tidy crept
//      sideways by that lane); a tidy of a tidied drawing, any way and 'auto',
//      with or without cycles, leaves every shape where it is; a connector's
//      end keeps the keys this build does not know. Long chains included.
//   8. WHAT IS IN ORDER IS LEFT BE (the fix pass). A chain of more than
//      MAX_RUN snakes into even lines (golden corners and faces), a chain of
//      MAX_RUN or fewer and anything branching do not; with nothing selected a
//      flow neat by hand (a U of 3 + 3) does not move, a shape joined to
//      nothing never moves, and two messy diagrams are each laid out at their
//      own corner, clear of each other; asked for a direction, the U is laid
//      out anyway.
//   9. SEVERAL GROUPS, A SECOND PRESS MOVES NOTHING. Over seeded random pages
//      of several messy diagrams (no frames), with and without a selection,
//      any way: a second press changes nothing. A later group keeps clear of
//      an earlier group's whole area, not just its shapes, the same test the
//      earlier one makes on the next press. And with a frame among them
//      (passes run until one moves nothing). A diagram in a frame that would
//      have to grow over a note not in it is held, and counted; without the
//      note it is laid out and the frame grows.
//
// The 500-node timing is printed, never asserted. Node 22+; no DOM.

import { isotonic, layered, type Dir, type LEdge, type LNode } from '../draw/src/layout.ts'
import { applyTidy, arrangeGroup, dominantDir, freeSpot, MAX_RUN, neat, planTidy, snake } from '../draw/src/tidy.ts'
import { isEdge, isShape, type Box, type Edge, type Page, type Shape } from '../draw/src/model.ts'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const eq = (a: unknown, b: unknown, m: string): void => ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`}`)
const H = (s: string): void => console.log(`\n=== ${s} ===`)

/** a seeded generator: the same graphs on every run */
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

function overlaps(nodes: LNode[], pos: Map<string, { x: number; y: number }>): string[] {
  const out: string[] = []
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    const a = nodes[i], b = nodes[j], p = pos.get(a.id)!, q = pos.get(b.id)!
    if (p.x < q.x + b.w && q.x < p.x + a.w && p.y < q.y + b.h && q.y < p.y + a.h) out.push(`${a.id}/${b.id}`)
  }
  return out
}

function graph(seed: number, n: number, extra: number, cycles: boolean): { nodes: LNode[]; edges: LEdge[] } {
  const r = rng(seed)
  const nodes: LNode[] = []
  const edges: LEdge[] = []
  for (let i = 0; i < n; i++) {
    nodes.push({ id: `n${String(i).padStart(3, '0')}`, w: 60 + Math.floor(r() * 120), h: 30 + Math.floor(r() * 60) })
    if (i && r() < 0.85) edges.push({ from: nodes[Math.floor(r() * i)].id, to: nodes[i].id })
  }
  for (let k = 0; k < extra; k++) {
    const a = Math.floor(r() * n), b = Math.floor(r() * n)
    if (a === b) continue
    edges.push(cycles || a < b ? { from: nodes[a].id, to: nodes[b].id } : { from: nodes[b].id, to: nodes[a].id })
  }
  return { nodes, edges }
}

// ─────────────────────────────────────────────────────────────────────────
H('1. golden coordinates')
{
  const box = (id: string, w = 100, h = 40): LNode => ({ id, w, h })
  const chain = layered([box('a'), box('b'), box('c')], [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }], { gap: 40, rankGap: 60 })
  eq(flat(chain.pos), [['a', 0, 0], ['b', 0, 100], ['c', 0, 200]], 'a chain runs straight down, one layer gap apart')
  eq([chain.w, chain.h], [100, 240], 'and its bounds are exact')
  const fork = layered([box('a'), box('b'), box('c'), box('d')], [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }, { from: 'b', to: 'd' }, { from: 'c', to: 'd' }], { gap: 40, rankGap: 60 })
  eq(flat(fork.pos), [['a', 70, 0], ['b', 0, 100], ['c', 140, 100], ['d', 70, 200]], 'a diamond: the fork and the join are centred over their branches')
  const lr = layered([box('a'), box('b', 100, 80)], [{ from: 'a', to: 'b' }], { dir: 'LR', gap: 40, rankGap: 60 })
  eq(flat(lr.pos), [['a', 0, 20], ['b', 160, 0]], 'left to right: layers run across, a shorter node is centred on the longer one')
  const bt = layered([box('a'), box('b')], [{ from: 'a', to: 'b' }], { dir: 'BT', gap: 40, rankGap: 60 })
  eq(flat(bt.pos), [['a', 0, 100], ['b', 0, 0]], 'bottom to top: the first layer is at the bottom')
  const rl = layered([box('a'), box('b')], [{ from: 'a', to: 'b' }], { dir: 'RL', gap: 40, rankGap: 60 })
  eq(flat(rl.pos), [['a', 160, 0], ['b', 0, 0]], 'right to left: the first layer is on the right')
  const apart = layered([box('a'), box('b'), box('c')], [{ from: 'a', to: 'b' }], { gap: 40, rankGap: 60, compGap: 80 })
  eq(flat(apart.pos), [['a', 0, 0], ['b', 0, 100], ['c', 180, 0]], 'a component on its own sits beside the others, top-aligned')
  const loop = layered([box('a'), box('b'), box('c')], [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'a' }], { gap: 40, rankGap: 60 })
  ok(loop.reversed === 1 && loop.layer.get('a') === 0 && loop.layer.get('b') === 1 && loop.layer.get('c') === 2, `a cycle turns one edge round and keeps the rest in order (${loop.reversed} turned, layers ${JSON.stringify([...loop.layer])})`)
  const src = layered([box('s'), box('a'), box('b'), box('t')], [{ from: 'a', to: 'b' }, { from: 'b', to: 't' }, { from: 's', to: 't' }])
  ok(src.layer.get('s') === 1 && src.layer.get('t') === 2, `a source sits just above its successor, not up at the top (layers ${JSON.stringify([...src.layer])})`)
  eq(isotonic([3, 1, 2, 5], [1, 1, 1, 1]), [2, 2, 2, 5], 'isotonic regression pools the violators')
  eq(isotonic([0, 10, 0], [1, 1, 3]), [0, 3, 3], 'and weighs them')
}

H('2. determinism: shuffled input, the same layout')
{
  let same = 0, total = 0
  for (let seed = 1; seed <= 30; seed++) {
    const { nodes, edges } = graph(seed, 8 + (seed % 23), seed % 7, seed % 3 === 0)
    for (const dir of ['TB', 'LR'] as Dir[]) {
      const base = JSON.stringify([flat(layered(nodes, edges, { dir }).pos)])
      for (let k = 0; k < 4; k++) {
        const r = rng(seed * 100 + k)
        // the same edges, shuffled and with one repeated
        const e2 = shuffle(edges, r)
        if (e2.length) e2.push({ ...e2[0] })
        const again = JSON.stringify([flat(layered(shuffle(nodes, r), e2, { dir }).pos)])
        total++
        if (again === base) same++
      }
    }
  }
  ok(same === total, `${same} of ${total} shuffled inputs gave the same corners to the pixel`)
}

H('3. no overlaps, whole pixels, edges point down the layers')
{
  let bad: string[] = [], fractional = 0, upward = 0, across = 0, graphs = 0
  for (let seed = 1; seed <= 40; seed++) {
    const cyc = seed % 4 === 0
    const { nodes, edges } = graph(seed * 7, 5 + (seed * 13) % 60, seed % 11, cyc)
    for (const dir of ['TB', 'BT', 'LR', 'RL'] as Dir[]) {
      const L = layered(nodes, edges, { dir })
      graphs++
      bad = bad.concat(overlaps(nodes, L.pos).map((x) => `${seed}${dir}:${x}`))
      for (const p of L.pos.values()) if (!Number.isInteger(p.x) || !Number.isInteger(p.y)) fractional++
      if (cyc) continue
      const by = new Map(nodes.map((n) => [n.id, n]))
      for (const e of edges) {
        if (!(L.layer.get(e.to)! > L.layer.get(e.from)!)) upward++
        const a = L.pos.get(e.from)!, b = L.pos.get(e.to)!, na = by.get(e.from)!, nb = by.get(e.to)!
        const fine = dir === 'TB' ? b.y >= a.y + na.h : dir === 'BT' ? b.y + nb.h <= a.y : dir === 'LR' ? b.x >= a.x + na.w : b.x + nb.w <= a.x
        if (!fine) across++
      }
    }
  }
  ok(bad.length === 0, `no two boxes overlap in ${graphs} layouts (${bad.slice(0, 5).join(', ')})`)
  ok(fractional === 0, `every corner is a whole pixel (${fractional} were not)`)
  ok(upward === 0 && across === 0, `in a graph without cycles every edge goes to a later layer, placed past its start in the layout's direction (${upward} by layer, ${across} on the page)`)
}

H('4. total: no input throws')
{
  const odd: Array<[string, LNode[], LEdge[]]> = [
    ['nothing', [], []],
    ['edges to nowhere', [{ id: 'a', w: 10, h: 10 }], [{ from: 'a', to: 'zz' }, { from: 'q', to: 'a' }]],
    ['a loop on itself', [{ id: 'a', w: 10, h: 10 }], [{ from: 'a', to: 'a' }]],
    ['nonsense sizes', [{ id: 'a', w: NaN, h: -5 }, { id: 'b', w: Infinity, h: 1e300 }], [{ from: 'a', to: 'b' }]],
    ['a repeated id', [{ id: 'a', w: 10, h: 10 }, { id: 'a', w: 50, h: 5 }], []],
    ['holes', [null as unknown as LNode, { id: 'a', w: 1, h: 1 }], [null as unknown as LEdge]],
    ['__proto__ as an id', [{ id: '__proto__', w: 10, h: 10 }, { id: 'constructor', w: 10, h: 10 }], [{ from: '__proto__', to: 'constructor' }]],
  ]
  for (const [name, n, e] of odd) {
    let threw: unknown = null
    let L: ReturnType<typeof layered> | null = null
    try { L = layered(n, e) } catch (x) { threw = x }
    ok(!threw && L && [...L.pos.values()].every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)), `${name}: an answer with finite corners (${threw ?? 'no throw'})`)
  }
  const dup = layered([{ id: 'a', w: 10, h: 10 }, { id: 'a', w: 50, h: 5 }], [])
  ok(dup.w === 50 && dup.h === 10, `a repeated id is one node, as large as its largest (${dup.w}×${dup.h})`)
}

H('5. tidy up')
{
  const shape = (id: string, x: number, y: number, extra: Partial<Shape> = {}): Shape => ({ id, kind: 'process', x, y, w: 150, h: 72, ...extra })
  const edge = (id: string, a: string, b: string, extra: Partial<Edge> = {}): Edge => ({ id, kind: 'edge', from: { el: a, x: 0, y: 0 }, to: { el: b, x: 0, y: 0 }, ...extra })
  const page = (): Page => ({
    id: 'p', name: 'P', shapes: [
      shape('a', 400, 300), shape('b', 100, 900), shape('c', 700, 120), shape('d', 1300, 40),
      shape('lock', 80, 80, { locked: true }),
      { id: 'f', kind: 'frame', x: 2000, y: 0, w: 300, h: 200 },
      shape('in1', 2010, 20), shape('in2', 2100, 100),
      edge('e1', 'a', 'b', { pts: [1, 2, 3, 4], from: { el: 'a', side: 'left', x: 0, y: 0 } }), edge('e2', 'a', 'c'), edge('e3', 'b', 'd'), edge('e4', 'in1', 'in2'),
      edge('e5', 'c', 'in1'), { id: 'free', kind: 'edge', from: { x: 1, y: 1 }, to: { el: 'a', x: 0, y: 0 } },
    ],
  })
  const p = page()
  const before = JSON.parse(JSON.stringify(p)) as Page
  const plan = planTidy(p, new Set(), 'TB')
  const moved = new Set(plan.moves.map((m) => m.id))
  ok(!moved.has('lock') && !moved.has('f') && moved.has('a') && moved.has('in1'), `with nothing selected the whole page is tidied, frames and locked shapes not moved (${[...moved].join(',')})`)
  applyTidy(p, plan)
  const S = (id: string): Shape => p.shapes.find((s) => s.id === id) as Shape
  const E = (id: string): Edge => p.shapes.find((s) => s.id === id) as Edge
  ok(S('lock').x === 80 && S('lock').y === 80 && S('f').x === 2000 && S('f').y === 0, 'the locked shape and the frame are where they were')
  ok(S('a').y + 72 <= S('b').y && S('a').y + 72 <= S('c').y && S('b').y + 72 <= S('d').y, 'top to bottom: each connector runs down a layer')
  const inside = (s: Shape, f: Shape): boolean => s.x + s.w / 2 >= f.x && s.x + s.w / 2 <= f.x + f.w && s.y + s.h / 2 >= f.y && s.y + s.h / 2 <= f.y + f.h
  ok(inside(S('in1'), S('f')) && inside(S('in2'), S('f')) && S('in1').y + 72 <= S('in2').y, 'what a frame holds is tidied inside it')
  ok(S('f').w >= 150 + 64 && S('f').h >= 72 * 2 + 64, `the frame grew to hold it (${S('f').w}×${S('f').h})`)
  ok(!('pts' in E('e1')) && E('e1').from.side === 'bottom' && E('e1').to.side === 'top' && E('e1').from.el === 'a', `a connector between tidied shapes loses its waypoints and meets them face to face (${JSON.stringify(E('e1'))})`)
  ok(E('e5').from.side === undefined && E('e5').pts === undefined, 'a connector into another frame is left to ride the outlines')
  ok(JSON.stringify(E('free')) === JSON.stringify(before.shapes.find((s) => s.id === 'free')), 'a connector with a free end is not touched')
  const all = p.shapes.filter(isShape).filter((s) => s.kind !== 'frame')
  const hits: string[] = []
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i], b = all[j]
    if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) hits.push(`${a.id}/${b.id}`)
  }
  ok(hits.length === 0, `nothing overlaps after a tidy, the locked shape included (${hits.join(', ')})`)

  // the selection alone, and its corner
  const q = page()
  q.shapes = q.shapes.filter((s) => s.id !== 'lock') // nothing in the way here: see the wall below
  const plan2 = planTidy(q, new Set(['a', 'b', 'c']), 'LR')
  ok(plan2.moves.map((m) => m.id).sort().join() === 'a,b,c', `only the selection moves (${plan2.moves.map((m) => m.id).join(',')})`)
  applyTidy(q, plan2)
  const T = (id: string): Shape => q.shapes.find((s) => s.id === id) as Shape
  ok(Math.min(T('a').x, T('b').x, T('c').x) === 100 && Math.min(T('a').y, T('b').y, T('c').y) === 120, `the selection keeps its top-left corner (${Math.min(T('a').x, T('b').x, T('c').x)}, ${Math.min(T('a').y, T('b').y, T('c').y)})`)
  ok(T('a').x + 150 <= T('b').x && T('a').x + 150 <= T('c').x, 'left to right: a leads to b and c')
  // a selected frame brings what it holds
  const plan3 = planTidy(page(), new Set(['f']), 'TB')
  eq(plan3.moves.map((m) => m.id).sort(), ['in1', 'in2'], 'selecting a frame tidies what it holds, never the frame')
  // something that stays in the way moves the group past it
  const r = page()
  r.shapes.push(shape('wall', 90, 130, { w: 600, h: 40 }))
  const plan4 = planTidy(r, new Set(['a', 'b']), 'TB')
  applyTidy(r, plan4)
  const R = (id: string): Shape => r.shapes.find((s) => s.id === id) as Shape
  ok(R('a').y >= 170 && R('b').y > R('a').y, `a group with a shape that stays in its way steps down past it (a at y ${R('a').y})`)
  // shuffled storage order, the same tidy
  const s1 = page(), s2 = page()
  s2.shapes = shuffle(s2.shapes, rng(9))
  applyTidy(s1, planTidy(s1, null, 'auto'))
  applyTidy(s2, planTidy(s2, null, 'auto'))
  const key = (pg: Page): string => JSON.stringify(pg.shapes.slice().sort((a, b) => (a.id < b.id ? -1 : 1)))
  ok(key(s1) === key(s2), 'the order shapes are stored in does not change a tidy')
  // the dominant way
  const shapes = page().shapes.filter(isShape)
  ok(dominantDir(shapes, [edge('x', 'a', 'd')]) === 'LR' && dominantDir(shapes, [edge('x', 'd', 'a')]) === 'RL'
    && dominantDir(shapes, [edge('x', 'c', 'b')]) === 'TB' && dominantDir(shapes, []) === 'TB', 'auto follows the way most connectors already run')
  ok(page().shapes.filter(isEdge).length === 6, 'the fixture is what it says')
}

H('6. a free spot for an import')
{
  eq(freeSpot([], 200, 100, 500, 300), { x: 400, y: 248 }, 'on an empty page the block is centred, on the grid')
  const wall = [{ x: 300, y: 200, w: 400, h: 200 }]
  const at = freeSpot(wall, 200, 100, 500, 300)
  const clear = (p: { x: number; y: number }, bs: typeof wall): boolean => bs.every((b) => !(p.x < b.x + b.w + 32 && b.x < p.x + 200 + 32 && p.y < b.y + b.h + 32 && b.y < p.y + 100 + 32))
  ok(clear(at, wall) && Math.abs(at.x + 100 - 500) + Math.abs(at.y + 50 - 300) < 600, `with something in the middle, the nearest place clear of it (${JSON.stringify(at)})`)
  const many = Array.from({ length: 30 }, (_, i) => ({ x: (i % 6) * 180, y: Math.floor(i / 6) * 140, w: 150, h: 100 }))
  const a1 = freeSpot(many, 300, 200, 500, 300), a2 = freeSpot(shuffle(many, rng(3)), 300, 200, 500, 300)
  ok(JSON.stringify(a1) === JSON.stringify(a2) && many.every((b) => !(a1.x < b.x + b.w + 32 && b.x < a1.x + 332 && a1.y < b.y + b.h + 32 && b.y < a1.y + 232)), `among many shapes, clear of all of them, whatever their order (${JSON.stringify(a1)})`)
}

H('7. a second tidy moves nothing')
{
  // a long edge whose lane the order puts left of every box
  const nodes: LNode[] = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, w: 100, h: 40 }))
  const edges: LEdge[] = [{ from: 'a', to: 'e' }, { from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'd' }, { from: 'd', to: 'e' }, { from: 'b', to: 'e' }]
  let corner = true
  for (const dir of ['TB', 'BT', 'LR', 'RL'] as Dir[]) {
    for (let k = 0; k < 40; k++) {
      const g = graph(700 + k, 6 + (k % 9), 4, k % 2 === 1)
      const L = layered(g.nodes, g.edges, { dir })
      let x0 = Infinity, y0 = Infinity, x1 = 0, y1 = 0
      for (const n of g.nodes) { const q = L.pos.get(n.id)!; x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x + n.w); y1 = Math.max(y1, q.y + n.h) }
      if (x0 !== 0 || y0 !== 0 || x1 !== L.w || y1 !== L.h) { corner = false; console.log(`    ${dir} seed ${700 + k}: boxes from ${x0},${y0} to ${x1},${y1}, layout ${L.w}×${L.h}`); break }
    }
    const L = layered(nodes, edges, { dir })
    let x0 = Infinity, y0 = Infinity
    for (const q of L.pos.values()) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y) }
    if (x0 !== 0 || y0 !== 0) { corner = false; console.log(`    ${dir}: the boxes start at ${x0},${y0}`) }
  }
  ok(corner, 'the boxes of a layout start at (0, 0) and its size is theirs, whatever lanes the long edges take')

  // drawings of the kind people tidy: up to 40 shapes, with and without cycles
  const drawing = (seed: number, n: number, cyc: boolean, mixed: boolean): Page => {
    const r = rng(seed)
    const shapes: Array<Shape | Edge> = []
    for (let i = 0; i < n; i++) {
      shapes.push({ id: `s${i}`, kind: 'process', x: Math.round(r() * 1600), y: Math.round(r() * 1600), w: mixed ? 80 + Math.floor(r() * 6) * 15 : 150, h: mixed ? 40 + Math.floor(r() * 4) * 15 : 72 })
    }
    for (let k = 0; k < n + 2; k++) {
      let a = Math.floor(r() * n), b = Math.floor(r() * n)
      if (a === b) continue
      if (!cyc && a > b) [a, b] = [b, a]
      shapes.push({ id: `e${k}`, kind: 'edge', from: { el: `s${a}`, x: 0, y: 0 }, to: { el: `s${b}`, x: 0, y: 0 } })
    }
    return { id: 'p', name: 'P', shapes }
  }
  const crept: string[] = []
  let tried = 0
  for (const dir of ['auto', 'TB', 'BT', 'LR', 'RL'] as Array<Dir | 'auto'>) {
    for (let k = 0; k < 24; k++) {
      const pg = drawing(9000 + k, 4 + (k % 12) * 3, k % 2 === 1, k % 3 === 0)
      applyTidy(pg, planTidy(pg, null, dir))
      const once = JSON.stringify(pg.shapes)
      applyTidy(pg, planTidy(pg, null, dir))
      tried++
      if (JSON.stringify(pg.shapes) !== once) crept.push(`${dir}/${9000 + k}`)
    }
  }
  // long chains, which snake, and rings, which snake from where they are broken
  for (const dir of ['auto', 'TB', 'BT', 'LR', 'RL'] as Array<Dir | 'auto'>) {
    for (let k = 0; k < 12; k++) {
      const r = rng(9500 + k)
      const n = 6 + (k % 8)
      const shapes: Array<Shape | Edge> = []
      // ids out of chain order (37 is prime to 101), so the order is the layout's to find
      const q = (i: number): string => `q${String((i * 37) % 101).padStart(3, '0')}`
      for (let i = 0; i < n; i++) shapes.push({ id: q(i), kind: 'process', x: Math.round(r() * 1400), y: Math.round(r() * 1400), w: 90 + (i % 3) * 30, h: 50 + (i % 2) * 22 })
      for (let i = 0; i + 1 < n; i++) shapes.push({ id: `l${i}`, kind: 'edge', from: { el: q(i), x: 0, y: 0 }, to: { el: q(i + 1), x: 0, y: 0 } })
      if (k % 2) shapes.push({ id: 'ring', kind: 'edge', from: { el: q(n - 1), x: 0, y: 0 }, to: { el: q(0), x: 0, y: 0 } })
      const pg: Page = { id: 'p', name: 'P', shapes }
      applyTidy(pg, planTidy(pg, null, dir))
      const once = JSON.stringify(pg.shapes)
      applyTidy(pg, planTidy(pg, null, dir))
      tried++
      if (JSON.stringify(pg.shapes) !== once) crept.push(`${dir}/chain${9500 + k}`)
    }
  }
  ok(crept.length === 0, `a tidy of a tidied drawing moves nothing, in ${tried} drawings (long chains and rings among them), every way and auto (moved: ${crept.join(' ') || 'none'})`)

  const kept: Page = {
    id: 'p', name: 'P', shapes: [
      { id: 'a', kind: 'process', x: 0, y: 0, w: 150, h: 72 }, { id: 'b', kind: 'process', x: 500, y: 600, w: 150, h: 72 },
      { id: 'e', kind: 'edge', from: { el: 'a', x: 0, y: 0, at: [0.5, 1], later: 7 } as Edge['from'], to: { el: 'b', x: 0, y: 0, side: 'left' } },
    ],
  }
  applyTidy(kept, planTidy(kept, null, 'TB'))
  const ke = kept.shapes.find(isEdge)!
  ok((ke.from as Record<string, unknown>).later === 7 && ke.from.at === undefined && ke.from.side === 'bottom' && ke.to.side === 'top',
    `a tidied connector keeps the keys this build does not know on its ends, and loses only where it was fixed (${JSON.stringify(ke)})`)
}

H('8. what is in order is left be; long chains snake')
{
  const box = (id: string, w = 100, h = 40): LNode => ({ id, w, h })
  const chainOf = (n: number): { nodes: LNode[]; edges: LEdge[] } => {
    const nodes = Array.from({ length: n }, (_, i) => box(`n${i}`))
    return { nodes, edges: nodes.slice(1).map((x, i) => ({ from: nodes[i].id, to: x.id })) }
  }
  const opts = (dir: Dir) => ({ dir, gap: 32, rankGap: 80, compGap: 64 })
  const six = chainOf(6)
  const lr = arrangeGroup(six.nodes, six.edges, opts('LR'))
  eq(flat(lr.pos), [['n0', 0, 0], ['n1', 180, 0], ['n2', 360, 0], ['n3', 360, 120], ['n4', 180, 120], ['n5', 0, 120]],
    'a chain of 6, left to right, snakes into 3 + 3: the second line runs back under the first')
  eq([lr.w, lr.h], [460, 160], 'and its bounds are exact')
  eq([lr.face('n0', 'n1'), lr.face('n2', 'n3'), lr.face('n3', 'n4'), lr.face('n0', 'n2')], [['right', 'left'], ['bottom', 'top'], ['left', 'right'], null],
    'its connectors face along each line, down round the turn, and a skip rides the outline')
  const tb = arrangeGroup(six.nodes, six.edges, opts('TB'))
  eq(flat(tb.pos), [['n0', 0, 0], ['n1', 0, 120], ['n2', 0, 240], ['n3', 180, 240], ['n4', 180, 120], ['n5', 180, 0]], 'top to bottom it snakes in columns, the second running back up')
  eq([tb.face('n1', 'n2'), tb.face('n2', 'n3'), tb.face('n4', 'n5')], [['bottom', 'top'], ['right', 'left'], ['top', 'bottom']], 'with the turn to the right')
  const rl = arrangeGroup(six.nodes, six.edges, opts('RL'))
  eq(flat(rl.pos), [['n0', 360, 0], ['n1', 180, 0], ['n2', 0, 0], ['n3', 0, 120], ['n4', 180, 120], ['n5', 360, 120]], 'right to left, mirrored')
  const lines = (n: number): number[] => {
    const c = chainOf(n)
    const L = arrangeGroup(c.nodes, c.edges, opts('LR'))
    const ys = new Map<number, number>()
    for (const p of L.pos.values()) ys.set(p.y, (ys.get(p.y) ?? 0) + 1)
    return [...ys].sort((a, b) => a[0] - b[0]).map((x) => x[1])
  }
  eq([lines(5), lines(6), lines(7), lines(10), lines(11), lines(16)], [[5], [3, 3], [4, 3], [5, 5], [4, 4, 3], [4, 4, 4, 4]],
    `up to ${MAX_RUN} in a line; past it, lines as even as the count allows`)
  const fork = { nodes: [...six.nodes, box('x')], edges: [...six.edges, { from: 'n0', to: 'x' }] }
  const fl = arrangeGroup(fork.nodes, fork.edges, opts('LR'))
  ok(new Set([...fl.pos.values()].map((p) => p.y)).size > 1 && fl.pos.get('n1')!.x === fl.pos.get('x')!.x, 'a group that branches is not a chain: the layered layout, a layer across')
  const sn = snake([box('b', 60, 20), box('a', 100, 40), box('c', 80, 60)], new Map([['a', 0], ['b', 1], ['c', 2]]), 'LR', 10, 2)
  eq(flat(sn.pos), [['a', 0, 0], ['b', 120, 10], ['c', 110, 50]], 'cells are as wide as their column and as deep as their line, each shape centred in its cell')

  // the page, with nothing selected
  const P = (id: string, x: number, y: number, extra: Partial<Shape> = {}): Shape => ({ id, kind: 'process', x, y, w: 150, h: 72, ...extra })
  const E = (id: string, a: string, b: string): Edge => ({ id, kind: 'edge', from: { el: a, x: 0, y: 0 }, to: { el: b, x: 0, y: 0 } })
  const u = (): Page => ({
    id: 'p', name: 'P', shapes: [
      P('u0', 0, 0), P('u1', 240, 0), P('u2', 480, 0), P('u3', 480, 200), P('u4', 240, 200), P('u5', 4, 203),
      E('a', 'u0', 'u1'), E('b', 'u1', 'u2'), E('c', 'u2', 'u3'), E('d', 'u3', 'u4'), E('e', 'u4', 'u5'),
      P('alone', 900, 900),
    ],
  })
  const uShapes = u().shapes.filter(isShape).filter((s) => s.id !== 'alone')
  ok(neat(uShapes, u().shapes.filter(isEdge)), 'a U of 3 + 3, its connectors straight across and down (within a few pixels), is neat')
  const uPlan = planTidy(u(), null, 'auto')
  ok(uPlan.moves.length === 0 && uPlan.edges.length === 0 && uPlan.groups === 1, `with nothing selected, a flow neat by hand is left as it is: not even a connector changes (${uPlan.moves.length} moves, ${uPlan.edges.length} connectors)`)
  const forced = planTidy(u(), null, 'TB')
  ok(forced.moves.length === 6 && !forced.moves.some((m) => m.id === 'alone'), 'asked for a direction, it is laid out anyway, and the loose shape still does not move')
  const sel = u()
  const picked = planTidy(sel, new Set(['u0', 'u1', 'u2', 'u3', 'u4', 'u5']), 'auto')
  applyTidy(sel, picked)
  const U = (id: string): Shape => sel.shapes.find((x) => x.id === id) as Shape
  ok(picked.moves.length === 6 && U('u0').y === U('u2').y && U('u3').y === U('u5').y && U('u3').x === U('u2').x && U('u5').x === U('u0').x && U('u1').x - U('u0').x === 230,
    `selected, it is the user's to lay out: a snake of 3 + 3 left to right, at the layout's spacing (u1 at ${U('u1').x - U('u0').x} past u0)`)
  const crossed = u()
  ;(crossed.shapes.find((s) => s.id === 'u3') as Shape).x = 300 // over u4, and its connectors slanted
  ok(!neat(crossed.shapes.filter(isShape).filter((s) => s.id !== 'alone'), crossed.shapes.filter(isEdge)) && planTidy(crossed, null, 'auto').moves.length === 6,
    'a shape moved over another is not neat, and the whole flow is laid out')
  // two messy diagrams far apart, and loose shapes: each diagram keeps its corner
  const two: Page = {
    id: 'p', name: 'P', shapes: [
      P('a1', 100, 120), P('a2', 400, 50), P('a3', 160, 460), E('ea1', 'a1', 'a2'), E('ea2', 'a1', 'a3'), E('ea3', 'a2', 'a3'),
      P('b1', 3000, 3010), P('b2', 3300, 2900), P('b3', 3010, 3400), E('eb1', 'b1', 'b2'), E('eb2', 'b2', 'b3'), E('eb3', 'b1', 'b3'),
      P('loose', 1500, 1500), P('note', 120, 300, { kind: 'sticky', w: 40, h: 40 }),
    ],
  }
  const was = new Map(two.shapes.filter(isShape).map((s) => [s.id, { x: s.x, y: s.y }]))
  applyTidy(two, planTidy(two, null, 'auto'))
  const S = (id: string): Shape => two.shapes.find((s) => s.id === id) as Shape
  const cornerOf = (ids: string[]): [number, number] => [Math.min(...ids.map((i) => S(i).x)), Math.min(...ids.map((i) => S(i).y))]
  ok(S('loose').x === 1500 && S('loose').y === 1500 && S('note').x === 120 && S('note').y === 300, 'shapes joined to nothing stay where they are')
  const ca = cornerOf(['a1', 'a2', 'a3']), cb = cornerOf(['b1', 'b2', 'b3'])
  ok(ca[0] === 100 && ca[1] >= 50 && cb[0] === 3000 && cb[1] === 2900, `each diagram is laid out at its own corner, not packed with the other (${ca} and ${cb})`)
  const bx = (s: Shape): Box => ({ x: s.x, y: s.y, w: s.w, h: s.h })
  const all = two.shapes.filter(isShape)
  const over: string[] = []
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) { const p = bx(all[i]), q = bx(all[j]); if (p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h) over.push(`${all[i].id}/${all[j].id}`) }
  ok(over.length === 0 && [...was].some(([id, w]) => S(id).x !== w.x || S(id).y !== w.y), `and lands clear of everything that stays, the note in its way included (${over.join(', ') || 'no overlaps'})`)
}

H('9. several groups: a second press moves nothing')
{
  // Several messy diagrams on one page, each laid out at its own corner and
  // stepped down past what is in its way. A group placed later keeps clear of
  // the whole area an earlier one was laid out in; the earlier one, on the
  // next press, tests its whole area against the later one's shapes. Clear of
  // the area one way is clear of the shapes the other way, so the second press
  // finds every group where it is. (Testing only shapes one way and the area
  // the other let a later group sit in the hole of an L-shaped earlier one,
  // which the next press then stepped down past: every press moved it again.)
  const P = (id: string, x: number, y: number, extra: Partial<Shape> = {}): Shape => ({ id, kind: 'process', x, y, w: 150, h: 72, ...extra })
  const E = (id: string, a: string, b: string): Edge => ({ id, kind: 'edge', from: { el: a, x: 0, y: 0 }, to: { el: b, x: 0, y: 0 } })
  let seed = 7
  const rnd = (): number => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31
  let bad = 0, first = ''
  const dirs = ['auto', 'TB', 'LR', 'auto'] as const
  for (let trial = 0; trial < 300; trial++) {
    const n = 2 + Math.floor(rnd() * 14)
    const shapes: Array<Shape | Edge> = []
    for (let i = 0; i < n; i++) {
      shapes.push({ id: `s${String(i).padStart(3, '0')}`, kind: 'process', x: Math.round(rnd() * 1200), y: Math.round(rnd() * 900),
        w: 60 + Math.round(rnd() * 100), h: 40 + Math.round(rnd() * 60), rot: rnd() < 0.2 ? 30 : 0 })
    }
    const m = Math.floor(rnd() * n * 1.5)
    for (let j = 0; j < m; j++) {
      const a = shapes[Math.floor(rnd() * n)].id, b = shapes[Math.floor(rnd() * n)].id
      shapes.push({ id: `e${j}`, kind: 'edge', from: { el: a }, to: { el: b } })
    }
    const page: Page = { id: 'p', name: 'P', shapes }
    const pick = trial % 5 === 0 ? new Set(shapes.filter(isShape).slice(0, Math.ceil(n / 2)).map((s) => s.id)) : null
    const dir = dirs[trial % 4]
    applyTidy(page, planTidy(page, pick, dir))
    const once = JSON.stringify(page.shapes)
    applyTidy(page, planTidy(page, pick, dir))
    if (JSON.stringify(page.shapes) !== once) { bad++; first ||= `trial ${trial} (${n} shapes, ${dir}${pick ? ', a selection' : ''})` }
  }
  ok(bad === 0, `300 seeded pages of several messy diagrams, any way and 'auto', with and without a selection: a second press changes nothing (${bad ? `${bad} moved again, first ${first}` : 'none moved'})`)

  // the same with a frame on the page, part of it over the diagrams: what a
  // pass places in it grows it, what is held stays, and a group that comes
  // later may move out of an earlier one's way; passes until one moves nothing
  seed = 99
  let badF = 0, firstF = ''
  for (let trial = 0; trial < 300; trial++) {
    const n = 2 + Math.floor(rnd() * 14)
    const shapes: Array<Shape | Edge> = [{ id: 'f0', kind: 'frame', x: 0, y: 0, w: 700, h: 500 }]
    for (let i = 0; i < n; i++) {
      shapes.push({ id: `s${String(i).padStart(3, '0')}`, kind: 'process', x: Math.round(rnd() * 1200), y: Math.round(rnd() * 900),
        w: 60 + Math.round(rnd() * 100), h: 40 + Math.round(rnd() * 60) })
    }
    const m = Math.floor(rnd() * n * 1.5)
    for (let j = 0; j < m; j++) {
      const a = shapes[1 + Math.floor(rnd() * n)].id, b = shapes[1 + Math.floor(rnd() * n)].id
      shapes.push({ id: `e${j}`, kind: 'edge', from: { el: a }, to: { el: b } })
    }
    const page: Page = { id: 'p', name: 'P', shapes }
    const dir = dirs[trial % 4]
    applyTidy(page, planTidy(page, null, dir))
    const once = JSON.stringify(page.shapes)
    applyTidy(page, planTidy(page, null, dir))
    if (JSON.stringify(page.shapes) !== once) { badF++; firstF ||= `trial ${trial} (${n} shapes, ${dir})` }
  }
  ok(badF === 0, `300 seeded pages with a frame among the diagrams: a second press changes nothing (${badF ? `${badF} moved again, first ${firstF}` : 'none moved'})`)

  // a diagram in a frame that must grow to hold it, and a note just below
  // the frame: grown, the frame would take the note in (frames hold what
  // their outline holds), so the diagram is held where it is, and said
  const framed = (note: boolean): Page => ({
    id: 'p', name: 'P', shapes: [
      { id: 'F', kind: 'frame', x: 0, y: 0, w: 400, h: 300 },
      P('a', 20, 20), P('b', 220, 40), P('c', 30, 150), P('d', 230, 180),
      E('1', 'a', 'b'), E('2', 'b', 'c'), E('3', 'c', 'd'), E('4', 'a', 'd'),
      ...(note ? [P('note', 40, 340, { kind: 'sticky', w: 80, h: 80 })] : []),
    ],
  })
  const fn = framed(true)
  const held = planTidy(fn, null, 'TB')
  ok(held.held === 1 && held.moves.length === 0 && held.grow.length === 0, `a frame that would grow over a note not in it: its diagram is held, nothing moves or grows (${held.held} held, ${held.moves.length} moves, ${held.grow.length} grown)`)
  const fo = framed(false)
  const free = planTidy(fo, null, 'TB')
  applyTidy(fo, free)
  const FF = fo.shapes.find((x) => x.id === 'F') as Shape
  ok(free.held === 0 && free.moves.length === 4 && FF.h > 300 && (fo.shapes.find((x) => x.id === 'a') as Shape).y === 20,
    `with nothing below it, the same diagram is laid out at its corner and the frame grows down to hold it (to ${FF.h})`)

}

H('timing (printed, not asserted)')
{
  const { nodes, edges } = graph(4242, 500, 200, true)
  layered(nodes, edges)
  const t0 = performance.now()
  const L = layered(nodes, edges)
  console.log(`  500 nodes, ${edges.length} edges: ${(performance.now() - t0).toFixed(1)} ms (${L.w}×${L.h}, ${L.reversed} turned)`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
