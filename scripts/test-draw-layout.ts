// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw: the layered layout and "Tidy up".  node scripts/test-draw-layout.ts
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
//   5. TIDY UP. Only the selection (and what its frames hold) moves; frames
//      and locked shapes never do; a frame grows to keep its shapes; a group
//      keeps its corner unless something that stays is in the way; connectors
//      lose their waypoints and face each other; one plan, applied, is exact.
//   7. A SECOND TIDY MOVES NOTHING. The boxes of a layout start at (0, 0) even
//      when a long edge's lane runs outside them (else each tidy crept
//      sideways by that lane); a tidy of a tidied drawing, any way and 'auto',
//      with or without cycles, leaves every shape where it is; a connector's
//      end keeps the keys this build does not know.
//
// The 500-node timing is printed, never asserted. Node 22+; no DOM.

import { isotonic, layered, type Dir, type LEdge, type LNode } from '../draw/src/layout.ts'
import { applyTidy, dominantDir, freeSpot, planTidy } from '../draw/src/tidy.ts'
import { isEdge, isShape, type Edge, type Page, type Shape } from '../draw/src/model.ts'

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
  ok(crept.length === 0, `a tidy of a tidied drawing moves nothing, in ${tried} drawings, every way and auto (moved: ${crept.join(' ') || 'none'})`)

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
