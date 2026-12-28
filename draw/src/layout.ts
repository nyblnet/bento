// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A layered (Sugiyama-style) layout for directed graphs: boxes in, top-left
// corners out. What "Auto-layout" and the Mermaid import place shapes with.
//
//   1. Cycles are broken by a depth-first walk; an edge back onto the walk is
//      laid out reversed (and drawn as it is: only the layout turns it).
//   2. Layers by longest path, then a node with nothing above it is pulled
//      down to just above its first successor.
//   3. An edge that spans layers gets a placeholder in each layer it crosses,
//      so the order step sees it and the coordinates leave it a lane.
//   4. Order within a layer: barycentre sweeps, a FIXED number of them, the
//      ordering with the fewest crossings kept.
//   5. Positions along a layer: each node pulled toward its neighbours'
//      centres, the order and the gaps kept exactly by isotonic regression
//      (pool adjacent violators). Placeholders weigh more, so long edges run
//      straight.
//   6. Each connected component is laid out alone, and they are packed in
//      rows, in the order of their first node.
//
// DETERMINISM, the router's rules (docs/DECISIONS.md, connector rule set 2):
// the result depends on the node ids, sizes and the edge set only, never on the
// order the arrays came in, on time, or on Map iteration of anything not
// sorted first. Nodes are taken in code-unit order of their ids, so a caller
// that wants another tie-break order names its ids to say it (the Mermaid
// import numbers them in declaration order; Auto-layout, by where they stand).
// All coordinates are whole numbers; the arithmetic is + - * / and Math.round
// on them, and the one square root is IEEE-exact. No trig, no random.
//
// Pure and total: any input gives an answer, and nothing here touches the DOM.

export type Dir = 'TB' | 'BT' | 'LR' | 'RL'

export interface LNode { id: string; w: number; h: number }
export interface LEdge { from: string; to: string }

export interface LayoutOpts {
  dir?: Dir
  /** between neighbours in a layer, px */
  gap?: number
  /** between layers, px */
  rankGap?: number
  /** between components, px */
  compGap?: number
}

export interface Layout {
  /** each node's top-left corner; the whole layout starts at (0, 0) */
  pos: Map<string, { x: number; y: number }>
  /** each node's layer, 0 first, in the direction of `dir` */
  layer: Map<string, number>
  w: number
  h: number
  /** how many edges the layout had to turn round to break cycles */
  reversed: number
}

/** Bounds: past these a layout is still made, with less care. Counts, never time. */
const SWEEPS = 12
const POS_ROUNDS = 8
const MAX_DUMMIES = 60_000

const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const size = (v: number): number => (Number.isFinite(v) && v > 0 ? Math.min(Math.ceil(v), 1e6) : 1)
const int = (v: number | undefined, d: number): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(Math.round(v), 1e5) : d)

export function layered(nodesIn: readonly LNode[], edgesIn: readonly LEdge[], opts: LayoutOpts = {}): Layout {
  const dir: Dir = opts.dir === 'BT' || opts.dir === 'LR' || opts.dir === 'RL' ? opts.dir : 'TB'
  const horiz = dir === 'LR' || dir === 'RL'
  const gap = int(opts.gap, 40)
  const rankGap = int(opts.rankGap, 64)
  const compGap = int(opts.compGap, 80)

  // canonical order: by id. A repeated id is one node, as big as its largest.
  const byId = new Map<string, { w: number; h: number }>()
  for (const n of nodesIn) {
    if (!n || typeof n.id !== 'string') continue
    const had = byId.get(n.id)
    const w = size(n.w), h = size(n.h)
    byId.set(n.id, had ? { w: Math.max(had.w, w), h: Math.max(had.h, h) } : { w, h })
  }
  const ids = [...byId.keys()].sort(cmpStr)
  const N = ids.length
  const index = new Map<string, number>()
  ids.forEach((id, i) => index.set(id, i))
  // cross: the size along a layer; deep: the size across it
  const cross = ids.map((id) => (horiz ? byId.get(id)!.h : byId.get(id)!.w))
  const deep = ids.map((id) => (horiz ? byId.get(id)!.w : byId.get(id)!.h))

  // edges: known ends, no loops, no repeats, sorted
  const seen = new Set<number>()
  const edges: Array<[number, number]> = []
  for (const e of edgesIn) {
    if (!e) continue
    const a = index.get(e.from), b = index.get(e.to)
    if (a === undefined || b === undefined || a === b) continue
    const k = a * N + b
    if (seen.has(k)) continue
    seen.add(k)
    edges.push([a, b])
  }
  edges.sort((p, q) => p[0] - q[0] || p[1] - q[1])

  // components (union-find, smallest index as root)
  const parent = ids.map((_, i) => i)
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i] } return i }
  for (const [a, b] of edges) {
    const ra = find(a), rb = find(b)
    if (ra !== rb) { if (ra < rb) parent[rb] = ra; else parent[ra] = rb }
  }
  const comps = new Map<number, number[]>()
  for (let i = 0; i < N; i++) {
    const r = find(i)
    let c = comps.get(r)
    if (!c) comps.set(r, (c = []))
    c.push(i)
  }
  const compEdges = new Map<number, Array<[number, number]>>()
  for (const e of edges) {
    const r = find(e[0])
    let c = compEdges.get(r)
    if (!c) compEdges.set(r, (c = []))
    c.push(e)
  }

  // lay out each component in (cross, depth) space
  const cpos = new Array<number>(N).fill(0)
  const dpos = new Array<number>(N).fill(0)
  const layerOf = new Array<number>(N).fill(0)
  let reversed = 0
  const blocks: Array<{ nodes: number[]; w: number; h: number }> = []
  for (const root of [...comps.keys()].sort((a, b) => a - b)) {
    const nodes = comps.get(root)!
    const r = component(nodes, compEdges.get(root) ?? [], cross, deep, gap, rankGap, cpos, dpos, layerOf)
    reversed += r.reversed
    blocks.push({ nodes, w: r.w, h: r.h })
  }

  // pack the components in rows, in order: about as wide as the widest one,
  // or as a square of everything, whichever is wider
  let area = 0, widest = 0
  for (const b of blocks) { area += (b.w + compGap) * (b.h + compGap); widest = Math.max(widest, b.w) }
  const rowMax = Math.max(widest, Math.round(Math.sqrt(area) * 1.4))
  let x = 0, y = 0, rowH = 0, W = 0, H = 0
  for (const b of blocks) {
    if (x > 0 && x + b.w > rowMax) { x = 0; y += rowH + compGap; rowH = 0 }
    for (const i of b.nodes) { cpos[i] += x; dpos[i] += y }
    x += b.w + compGap
    rowH = Math.max(rowH, b.h)
    W = Math.max(W, x - compGap)
    H = Math.max(H, y + rowH)
  }

  // The boxes start at (0, 0) and the size is theirs: a long edge's lane may
  // lie outside them, and must not push them off the corner (a layout keeps the
  // corner of what it placed, and would creep sideways each time otherwise).
  let c0 = Infinity, d0 = Infinity, c1 = 0, d1 = 0
  for (let i = 0; i < N; i++) {
    const d = dir === 'BT' || dir === 'RL' ? H - dpos[i] - deep[i] : dpos[i]
    c0 = Math.min(c0, cpos[i]); d0 = Math.min(d0, d)
  }
  if (!N) c0 = d0 = 0
  const pos = new Map<string, { x: number; y: number }>()
  const layer = new Map<string, number>()
  for (let i = 0; i < N; i++) {
    const c = cpos[i] - c0
    let d = dpos[i]
    if (dir === 'BT' || dir === 'RL') d = H - d - deep[i]
    d -= d0
    c1 = Math.max(c1, c + cross[i]); d1 = Math.max(d1, d + deep[i])
    pos.set(ids[i], horiz ? { x: d, y: c } : { x: c, y: d })
    layer.set(ids[i], layerOf[i])
  }
  return { pos, layer, w: horiz ? d1 : c1, h: horiz ? c1 : d1, reversed }
}

/** One connected component. Writes local positions (from 0) into cpos and dpos. */
function component(
  nodes: number[], edges: Array<[number, number]>, cross: number[], deep: number[], gap: number, rankGap: number,
  cpos: number[], dpos: number[], layerOf: number[],
): { w: number; h: number; reversed: number } {
  if (nodes.length === 1) {
    const i = nodes[0]
    cpos[i] = 0; dpos[i] = 0; layerOf[i] = 0
    return { w: cross[i], h: deep[i], reversed: 0 }
  }
  // local numbering, in index order
  const L = nodes.length
  const loc = new Map<number, number>()
  nodes.forEach((g, i) => loc.set(g, i))
  const out: number[][] = nodes.map(() => [])
  for (const [a, b] of edges) out[loc.get(a)!].push(loc.get(b)!)
  for (const o of out) o.sort((p, q) => p - q)

  // 1. break cycles: an edge onto the walk's own path is turned round
  const state = new Uint8Array(L)
  const dag = new Set<number>()
  let reversed = 0
  for (let s = 0; s < L; s++) {
    if (state[s]) continue
    const stack: Array<[number, number]> = [[s, 0]]
    state[s] = 1
    while (stack.length) {
      const top = stack[stack.length - 1]
      const [u, k] = top
      if (k >= out[u].length) { state[u] = 2; stack.pop(); continue }
      top[1]++
      const v = out[u][k]
      if (state[v] === 1) { dag.add(v * L + u); reversed++ } else {
        dag.add(u * L + v)
        if (state[v] === 0) { state[v] = 1; stack.push([v, 0]) }
      }
    }
  }
  const succ: number[][] = nodes.map(() => [])
  const pred: number[][] = nodes.map(() => [])
  for (const k of [...dag].sort((a, b) => a - b)) {
    const u = Math.floor(k / L), v = k % L
    succ[u].push(v)
    pred[v].push(u)
  }

  // 2. layers: longest path, in a topological order (Kahn, by index)
  const indeg = pred.map((p) => p.length)
  const topo: number[] = []
  for (let i = 0; i < L; i++) if (!indeg[i]) topo.push(i)
  for (let h = 0; h < topo.length; h++) for (const v of succ[topo[h]]) if (--indeg[v] === 0) topo.push(v)
  const layer = new Array<number>(L).fill(0)
  for (const u of topo) for (const v of succ[u]) layer[v] = Math.max(layer[v], layer[u] + 1)
  // a source sits just above its nearest successor, not up at the top
  for (let h = topo.length - 1; h >= 0; h--) {
    const u = topo[h]
    if (pred[u].length || !succ[u].length) continue
    let m = Infinity
    for (const v of succ[u]) m = Math.min(m, layer[v])
    layer[u] = m - 1
  }
  let layers = 0
  for (const l of layer) layers = Math.max(layers, l + 1)

  // 3. placeholders on long edges: vertices L.. are virtual
  const vLayer = layer.slice()
  const vCross = nodes.map((g) => cross[g])
  const up: number[][] = nodes.map(() => [])
  const down: number[][] = nodes.map(() => [])
  let dummies = 0
  const link = (a: number, b: number): void => { down[a].push(b); up[b].push(a) }
  for (let u = 0; u < L; u++) {
    for (const v of succ[u]) {
      const span = layer[v] - layer[u]
      if (span === 1) { link(u, v); continue }
      if (dummies + span - 1 > MAX_DUMMIES) continue // past the bound, a long edge does not steer the order
      let prev = u
      for (let l = layer[u] + 1; l < layer[v]; l++) {
        const d = vLayer.length
        vLayer.push(l); vCross.push(0); up.push([]); down.push([])
        link(prev, d)
        prev = d
        dummies++
      }
      link(prev, v)
    }
  }
  const V = vLayer.length
  const isDummy = (i: number): boolean => i >= L

  // 4. order within layers
  let rows: number[][] = Array.from({ length: layers }, () => [])
  for (let i = 0; i < V; i++) rows[vLayer[i]].push(i) // index order: dummies after nodes, by creation
  const at = new Int32Array(V)
  const place = (): void => { for (const r of rows) r.forEach((v, i) => { at[v] = i }) }
  place()
  const crossings = (): number => {
    let total = 0
    for (let l = 0; l + 1 < layers; l++) {
      const segs: Array<[number, number]> = []
      for (const u of rows[l]) for (const v of down[u]) segs.push([at[u], at[v]])
      segs.sort((p, q) => p[0] - q[0] || p[1] - q[1])
      // inversions of the lower ends, with a Fenwick tree
      const n = rows[l + 1].length
      const tree = new Int32Array(n + 1)
      let seenN = 0
      for (const [, b] of segs) {
        let s = 0
        for (let i = b + 1; i > 0; i -= i & -i) s += tree[i]
        total += seenN - s
        for (let i = b + 1; i <= n; i += i & -i) tree[i]++
        seenN++
      }
    }
    return total
  }
  let best = rows.map((r) => r.slice())
  let bestX = crossings()
  for (let s = 0; s < SWEEPS && bestX > 0; s++) {
    const downward = s % 2 === 0
    const order = downward ? range(1, layers) : range(layers - 2, -1)
    for (const l of order) {
      const nb = downward ? up : down
      const row = rows[l]
      const fixedSlots: boolean[] = []
      const movers: Array<{ v: number; sum: number; cnt: number }> = []
      for (const v of row) {
        const ns = nb[v]
        if (!ns.length) { fixedSlots.push(true); continue }
        fixedSlots.push(false)
        let sum = 0
        for (const u of ns) sum += at[u]
        movers.push({ v, sum, cnt: ns.length })
      }
      // by barycentre, exactly (cross-multiplied); then where it was; then id
      movers.sort((a, b) => a.sum * b.cnt - b.sum * a.cnt || at[a.v] - at[b.v] || a.v - b.v)
      let m = 0
      rows[l] = row.map((v, i) => (fixedSlots[i] ? v : movers[m++].v))
      rows[l].forEach((v, i) => { at[v] = i })
    }
    const x = crossings()
    if (x < bestX) { bestX = x; best = rows.map((r) => r.slice()) }
  }
  rows = best
  place()

  // 5. positions along each layer: left edges, whole pixels
  const sepAfter = (a: number, b: number): number => (isDummy(a) && isDummy(b) ? Math.round(gap / 2) : gap)
  const left = new Array<number>(V).fill(0)
  for (const r of rows) {
    let x = 0
    r.forEach((v, i) => { if (i) x += sepAfter(r[i - 1], v); left[v] = x; x += vCross[v] })
  }
  const centre = (v: number): number => left[v] * 2 + vCross[v] // doubled, to stay whole
  const pull = (l: number, which: 'up' | 'down' | 'both'): void => {
    const r = rows[l]
    if (!r.length) return
    const want: number[] = []
    const wts: number[] = []
    for (const v of r) {
      const ns = which === 'up' ? up[v] : which === 'down' ? down[v] : [...up[v], ...down[v]]
      if (!ns.length) { want.push(left[v]); wts.push(1); continue }
      let sum = 0
      for (const u of ns) sum += centre(u)
      // the mean of doubled centres, halved, less half this node's size
      want.push(Math.round((sum / ns.length - vCross[v]) / 2))
      wts.push(isDummy(v) ? 2 : 1)
    }
    // keep order and gaps: x[i] - off[i] must not decrease
    const off: number[] = []
    let o = 0
    r.forEach((v, i) => { if (i) o += vCross[r[i - 1]] + sepAfter(r[i - 1], v); off.push(o) })
    const fitted = isotonic(want.map((w, i) => w - off[i]), wts)
    r.forEach((v, i) => { left[v] = fitted[i] + off[i] })
  }
  for (let k = 0; k < POS_ROUNDS; k++) {
    if (k % 2 === 0) for (let l = 1; l < layers; l++) pull(l, 'up')
    else for (let l = layers - 2; l >= 0; l--) pull(l, 'down')
  }
  for (let l = 0; l < layers; l++) pull(l, 'both')

  // depth: each layer as deep as its deepest node, nodes centred in it
  const layerDeep = new Array<number>(layers).fill(0)
  for (let i = 0; i < L; i++) layerDeep[layer[i]] = Math.max(layerDeep[layer[i]], deep[nodes[i]])
  const top: number[] = []
  let d = 0
  for (let l = 0; l < layers; l++) { top.push(d); d += layerDeep[l] + rankGap }
  let minX = Infinity, maxX = -Infinity
  for (let v = 0; v < V; v++) { minX = Math.min(minX, left[v]); maxX = Math.max(maxX, left[v] + vCross[v]) }
  for (let i = 0; i < L; i++) {
    const g = nodes[i]
    cpos[g] = left[i] - minX
    dpos[g] = top[layer[i]] + Math.floor((layerDeep[layer[i]] - deep[g]) / 2)
    layerOf[g] = layer[i]
  }
  return { w: maxX - minX, h: d - rankGap, reversed }
}

function range(from: number, to: number): number[] {
  const out: number[] = []
  if (from <= to) for (let i = from; i < to; i++) out.push(i)
  else for (let i = from; i > to; i--) out.push(i)
  return out
}

/** The non-decreasing sequence closest to `vals` (weighted least squares),
 *  each pooled block rounded to a whole number. Rounding is monotone, so the
 *  result still never decreases. */
export function isotonic(vals: readonly number[], wts: readonly number[]): number[] {
  const sum: number[] = [], wt: number[] = [], cnt: number[] = []
  for (let i = 0; i < vals.length; i++) {
    sum.push(vals[i] * wts[i]); wt.push(wts[i]); cnt.push(1)
    // merge while the block before has the larger mean (cross-multiplied)
    while (sum.length > 1 && sum[sum.length - 2] * wt[wt.length - 1] > sum[sum.length - 1] * wt[wt.length - 2]) {
      const s = sum.pop()!, w = wt.pop()!, c = cnt.pop()!
      sum[sum.length - 1] += s; wt[wt.length - 1] += w; cnt[cnt.length - 1] += c
    }
  }
  const out: number[] = []
  for (let b = 0; b < sum.length; b++) {
    const v = Math.round(sum[b] / wt[b])
    for (let k = 0; k < cnt[b]; k++) out.push(v)
  }
  return out
}

// ───────────────────────────────────────────────────────────────── tree
//
// A TIDY TREE, for mind maps: one root, its children in the next column, and
// so on, each parent centred on its children. Reingold–Tilford, the "lite"
// way: a subtree is placed against its elder siblings by their contours, one
// (top, bottom) pair per depth, and the gap is kept at every depth; there is
// no second pass that spreads small subtrees out between big ones.
//
//   - Depth is a column: every node of one depth starts at the same place
//     along the flow, past the deepest node of the column before plus
//     `rankGap`. Columns never share a pixel, so two nodes can only meet
//     within one column, and the contours keep those `gap` apart.
//   - Sibling order: by `at` (a number the caller chooses; a mind map passes
//     where the topic stands across the flow), then by id. The input order
//     of nodes and edges never matters.
//   - What is a tree: from the root, each edge `from → to` in that order
//     (children sorted as above, breadth first); a node reached twice keeps
//     the first parent. Nodes the root does not reach are left out.
//
// Same DETERMINISM as `layered`: whole numbers, + - * and a floor of a
// halving, nothing from time or Map order. Coordinates are relative to the
// root, whose top-left corner is (0, 0); a node may stand above or left of it.

export interface TNode extends LNode {
  /** sibling order, smaller first; ties by id. Absent or not finite: 0 */
  at?: number
}

export interface TreeOpts {
  /** the way the tree grows from its root; default 'LR' */
  dir?: Dir
  /** between neighbours in one column, px */
  gap?: number
  /** between columns, px */
  rankGap?: number
}

export interface TreeLayout {
  /** each placed node's top-left corner, the root's at (0, 0) */
  pos: Map<string, { x: number; y: number }>
  /** depth from the root, 0 for the root */
  depth: Map<string, number>
  /** each placed node's parent (the root has none) */
  parent: Map<string, string>
  /** the box everything placed covers, in the same coordinates */
  box: { x: number; y: number; w: number; h: number }
}

/** A contour: per depth, the least and greatest cross coordinate a subtree
 *  covers. Stored deepest first (a parent's level is pushed on the end), and
 *  every value is `top[i] + s`, so moving a whole subtree is one addition. */
interface Contour { top: number[]; bot: number[]; s: number }

export function tree(root: string, nodesIn: readonly TNode[], edgesIn: readonly LEdge[], opts: TreeOpts = {}): TreeLayout {
  const dir: Dir = opts.dir === 'RL' || opts.dir === 'TB' || opts.dir === 'BT' ? opts.dir : 'LR'
  const horiz = dir === 'LR' || dir === 'RL'
  const gap = int(opts.gap, 16)
  const rankGap = int(opts.rankGap, 56)

  const byId = new Map<string, { w: number; h: number; at: number }>()
  for (const n of nodesIn) {
    if (!n || typeof n.id !== 'string') continue
    const had = byId.get(n.id)
    const w = size(n.w), h = size(n.h)
    const at = typeof n.at === 'number' && Number.isFinite(n.at) ? n.at : 0
    // a repeated id is one node, as big as its largest, at its least `at`
    byId.set(n.id, had ? { w: Math.max(had.w, w), h: Math.max(had.h, h), at: Math.min(had.at, at) } : { w, h, at })
  }
  const empty: TreeLayout = { pos: new Map(), depth: new Map(), parent: new Map(), box: { x: 0, y: 0, w: 0, h: 0 } }
  if (!byId.has(root)) return empty
  const cross = (id: string): number => (horiz ? byId.get(id)!.h : byId.get(id)!.w)
  const deep = (id: string): number => (horiz ? byId.get(id)!.w : byId.get(id)!.h)
  const order = (a: string, b: string): number => byId.get(a)!.at - byId.get(b)!.at || cmpStr(a, b)

  const out = new Map<string, Set<string>>()
  for (const e of edgesIn) {
    if (!e || !byId.has(e.from) || !byId.has(e.to) || e.from === e.to) continue
    let s = out.get(e.from)
    if (!s) out.set(e.from, (s = new Set()))
    s.add(e.to)
  }
  // breadth first from the root: who is whose child, and in what order
  const kids = new Map<string, string[]>()
  const depth = new Map<string, number>([[root, 0]])
  const parent = new Map<string, string>()
  const bfs = [root]
  for (let i = 0; i < bfs.length; i++) {
    const v = bfs[i]
    const mine: string[] = []
    for (const c of [...(out.get(v) ?? [])].sort(order)) {
      if (depth.has(c)) continue
      depth.set(c, depth.get(v)! + 1)
      parent.set(c, v)
      mine.push(c)
      bfs.push(c)
    }
    kids.set(v, mine)
  }

  // columns: where each depth starts along the flow
  const deepest: number[] = []
  for (const v of bfs) { const d = depth.get(v)!; deepest[d] = Math.max(deepest[d] ?? 0, deep(v)) }
  const col: number[] = [0]
  for (let d = 1; d < deepest.length; d++) col[d] = col[d - 1] + deepest[d - 1] + rankGap

  // across: children before parents (reverse breadth-first order is one)
  const off = new Map<string, number>() // a node's top, relative to its parent's top
  const contour = new Map<string, Contour>()
  for (let i = bfs.length - 1; i >= 0; i--) {
    const v = bfs[i]
    const cs = kids.get(v)!
    const hv = cross(v)
    if (!cs.length) { contour.set(v, { top: [0], bot: [hv], s: 0 }); continue }
    let acc: Contour | null = null
    const at: number[] = []
    for (const c of cs) {
      const k = contour.get(c)!
      contour.delete(c)
      if (!acc) { acc = k; at.push(0); continue }
      // the least shift that keeps `gap` at every depth both reach
      const n = Math.min(acc.top.length, k.top.length)
      let o = -Infinity
      for (let j = 1; j <= n; j++) {
        o = Math.max(o, acc.bot[acc.bot.length - j] + acc.s + gap - (k.top[k.top.length - j] + k.s))
      }
      at.push(o)
      k.s += o
      // fold the shorter contour into the longer, so a long chain is not copied
      const [base, add]: [Contour, Contour] = k.top.length > acc.top.length ? [k, acc] : [acc, k]
      for (let j = 1; j <= add.top.length; j++) {
        const bi = base.top.length - j, ai = add.top.length - j
        base.top[bi] = Math.min(base.top[bi] + base.s, add.top[ai] + add.s) - base.s
        base.bot[bi] = Math.max(base.bot[bi] + base.s, add.bot[ai] + add.s) - base.s
      }
      acc = base
    }
    // the parent's middle on the middle of its first and last child
    const f = cs[0], l = cs[cs.length - 1]
    const sum4 = (at[0] * 2 + cross(f)) + (at[at.length - 1] * 2 + cross(l))
    const top = Math.floor((sum4 - 2 * hv + 2) / 4) // to the nearest pixel, a half up
    cs.forEach((c, j) => off.set(c, at[j] - top))
    acc!.s -= top
    acc!.top.push(-acc!.s)
    acc!.bot.push(hv - acc!.s)
    contour.set(v, acc!)
  }

  // absolute, root first
  const across = new Map<string, number>([[root, 0]])
  for (const v of bfs) if (v !== root) across.set(v, across.get(parent.get(v)!)! + off.get(v)!)
  const pos = new Map<string, { x: number; y: number }>()
  const rw = byId.get(root)!.w, rh = byId.get(root)!.h
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const v of [...bfs].sort(cmpStr)) {
    const d = depth.get(v)!, { w, h } = byId.get(v)!
    const a = across.get(v)!
    const p = dir === 'LR' ? { x: col[d], y: a }
      : dir === 'RL' ? { x: rw - col[d] - w, y: a }
        : dir === 'TB' ? { x: a, y: col[d] }
          : { x: a, y: rh - col[d] - h }
    pos.set(v, p)
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + w); y1 = Math.max(y1, p.y + h)
  }
  const sortedDepth = new Map([...depth].sort((a, b) => cmpStr(a[0], b[0])))
  const sortedParent = new Map([...parent].sort((a, b) => cmpStr(a[0], b[0])))
  return { pos, depth: sortedDepth, parent: sortedParent, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } }
}
