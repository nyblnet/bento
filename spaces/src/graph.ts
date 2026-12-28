// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// THE GRAPH VIEW: a space drawn as its pages and the links between them.
//
// WHY THIS FILE EXISTS AT ALL, given that nothing here is new information.
// `buildIndex` (model.ts) already computes `backlinks` — target page id → every
// block that points at it — and the page tree already knows every parent. A
// space therefore HAS a graph from the moment it is loaded; it has simply never
// been drawn. So this is a rendering problem, and the one rule it follows is
// that it must not become a data problem: there is NO second link index here.
// Everything `buildGraph` returns is derived from `SpaceIndex.backlinks` and
// `Page.parent`, at open, and thrown away at close. A stored layout would be a
// document field that means nothing to the next reader's window size, and a
// second link scanner would be a second answer to "what links to this page".
//
// THREE DECISIONS WORTH THE INK:
//
//  1. NO LIBRARY, AND NO NETWORK. This app ships as one HTML file and every
//     byte is paid on every open, by every reader, forever. d3-force is ~30KB
//     for a hundred lines of arithmetic that is written out below instead.
//
//  2. THE LAYOUT IS COMPUTED ONCE, SYNCHRONOUSLY, AND IS DETERMINISTIC.
//     Initial positions come from a golden-angle spiral, not `Math.random`, so
//     the same space lays out the same way twice — which is what makes the
//     layout testable at all (scripts/test-spaces-model.ts asserts on it) and
//     what stops the picture jumping when you close and reopen it. The
//     animation is then a pure INTERPOLATION from the spiral to that settled
//     answer. That is not a shortcut: a live simulation has to re-fit the
//     camera every frame as the cloud grows, which is the jitter that makes
//     home-made force graphs look accidental. Here the camera is framed once,
//     against final positions, and the nodes glide into it.
//
//  3. IDLE COSTS NOTHING. Once the reveal has played there is no timer and no
//     rAF: a graph on screen is a still picture until you touch it. Obsidian's
//     graph never stops simmering and it is the reason that tab warms a laptop.
//
// REDUCED MOTION is the viewer preference slides established (present.ts):
// localStorage 'bento-reduce-motion' over the OS `prefers-reduced-motion`, never
// the document. When it is on there is no reveal — the settled layout is drawn
// on the first frame, which is the same picture, immediately.

import type { SpacesDoc, SpaceIndex } from './model.ts'
import { buildTagIndex, type TagIndex } from './tags.ts'
import { ICONS } from './icons.ts'
import { t } from './i18n.ts'
import { enablePinchZoom } from './touch.ts'

// ————— the graph itself ————————————————————————————————————————————————————

export interface GraphNode {
  id: string
  title: string
  icon?: string
  /** how many distinct pages this one is connected to — what the size shows */
  deg: number
  /** every reference, so a page linked five times reads heavier than once */
  weight: number
  x: number
  y: number
  vx: number
  vy: number
  r: number
}

/**
 * One undirected edge.
 *
 * UNDIRECTED ON PURPOSE. A → B and B → A are one relationship on a picture of
 * a wiki; drawn as two lines they are two lines in exactly the same place, and
 * the only thing that changes is that the pair looks twice as connected as it
 * is. `links` counts the references behind it (so a heavily-cross-referenced
 * pair draws thicker) and `tree` says the two are also parent and child.
 */
export interface GraphEdge {
  a: number
  b: number
  /** number of `[[wikilink]]`/pagelink references between the two, either way */
  links: number
  /** true when one is the other's parent in the page tree */
  tree: boolean
  /** true when the two pages carry a tag in common */
  tag: boolean
}

export interface Graph {
  nodes: GraphNode[]
  edges: GraphEdge[]
  /** page id → node position in `nodes`; absent for archived pages */
  at: Map<string, number>
}

/**
 * Node radius from connectedness.
 *
 * sqrt, not linear: a page with 40 backlinks is not 40 times more interesting
 * than one with one, and a linear map makes the hub a disc that swallows its
 * own neighbourhood. Floor 4 so an orphan is still a thing you can click.
 */
/** Past this many pages a tag stops being a relationship and starts being a
 *  category. See buildGraph. */
export const TAG_EDGE_MAX = 8

export const nodeRadius = (deg: number): number => Math.min(4 + 3.1 * Math.sqrt(deg), 20)

/** Golden-angle spiral: even, deterministic, and not a grid. */
function seedPosition(i: number): { x: number; y: number } {
  const a = i * 2.399963229728653
  const r = 26 * Math.sqrt(i + 0.5)
  return { x: Math.cos(a) * r, y: Math.sin(a) * r }
}

/**
 * The pages and the links between them — ARCHIVED PAGES EXCLUDED.
 *
 * An archive is the author saying "out of the way"; a picture of the space
 * that puts them back in the middle of it is not the space they are looking at.
 * They stay searchable and linkable, exactly as the sidebar has them, and a
 * link INTO one simply has no edge to draw.
 */
export function buildGraph(doc: SpacesDoc, index: SpaceIndex, tags?: TagIndex): Graph {
  const nodes: GraphNode[] = []
  const at = new Map<string, number>()
  for (const p of doc.pages) {
    if (p.archived || index.trashed.has(p.id)) continue
    at.set(p.id, nodes.length)
    const seed = seedPosition(nodes.length)
    nodes.push({
      id: p.id,
      title: p.title || t('Untitled'),
      // `Page.icon` is EITHER a name in the ICONS set (an svg, which a canvas
      // cannot paint without rasterising it first) OR an emoji, which is just
      // text. Keep the second kind and drop the first — before this test the
      // labels read "compass Welcome", the icon's NAME beside the title.
      icon: typeof p.icon === 'string' && !Object.hasOwn(ICONS, p.icon) ? p.icon : undefined,
      deg: 0,
      weight: 0,
      x: seed.x,
      y: seed.y,
      vx: 0,
      vy: 0,
      r: nodeRadius(0),
    })
  }

  const edges: GraphEdge[] = []
  const seen = new Map<number, number>() // packed pair key → edge position
  const key = (a: number, b: number) => (a < b ? a : b) * nodes.length + (a < b ? b : a)
  const edgeFor = (a: number, b: number): GraphEdge => {
    const k = key(a, b)
    const hit = seen.get(k)
    if (hit !== undefined) return edges[hit]
    const e: GraphEdge = { a: Math.min(a, b), b: Math.max(a, b), links: 0, tree: false, tag: false }
    seen.set(k, edges.length)
    edges.push(e)
    return e
  }

  // THE ONE LINK INDEX. `backlinks` is target → sources, already built.
  for (const [target, sources] of index.backlinks) {
    const b = at.get(target)
    if (b === undefined) continue
    for (const s of sources) {
      const a = at.get(s.pageId)
      // a self-link is a real thing to write and a nothing to draw
      if (a === undefined || a === b) continue
      edgeFor(a, b).links++
    }
  }
  // …and the tree, which is a relationship the reader can see in the sidebar
  // and would otherwise be missing from the picture entirely: a space where
  // nobody has written a wikilink yet would draw as a field of dust.
  for (const p of doc.pages) {
    if (p.archived || !p.parent) continue
    const a = at.get(p.id)
    const b = at.get(p.parent)
    if (a === undefined || b === undefined || a === b) continue
    edgeFor(a, b).tree = true
  }

  // …and shared TAGS, which are the only relationship in this format that
  // somebody states without meaning to state it. Two pages both tagged
  // `#recipe` are related; neither links to the other and neither is the
  // other's parent, so before this the graph drew them as strangers.
  //
  // CAPPED, and the cap is the whole design. A tag on n pages is n(n-1)/2
  // edges — `#note` on twenty pages is 190 lines, which is not a picture of
  // anything. Past the cap the tag is saying "these are notes", not "these two
  // specifically", and the tag sheet is the right way to read it. Below it,
  // co-tagging is exactly the weak association a graph is for.
  // the store's own tag index when the caller has one (it is cached until the
  // next edit); a scan of the whole document otherwise
  const tix = tags ?? buildTagIndex(doc)
  for (const entry of tix.tags.values()) {
    if (entry.pages.length < 2 || entry.pages.length > TAG_EDGE_MAX) continue
    for (let i = 0; i < entry.pages.length; i++) {
      for (let j = i + 1; j < entry.pages.length; j++) {
        const a = at.get(entry.pages[i])
        const b = at.get(entry.pages[j])
        if (a === undefined || b === undefined || a === b) continue
        edgeFor(a, b).tag = true
      }
    }
  }

  for (const e of edges) {
    nodes[e.a].deg++
    nodes[e.b].deg++
    const w = e.links + (e.tree ? 1 : 0) + (e.tag ? 1 : 0)
    nodes[e.a].weight += w
    nodes[e.b].weight += w
  }
  for (const n of nodes) n.r = nodeRadius(n.deg)
  return { nodes, edges, at }
}

// ————— the force simulation ————————————————————————————————————————————————

/** Everything the layout is tuned by, in one place so a tweak is one number. */
const REPULSION = 5200
/** past this the pairwise term is noise; gravity is what keeps the cloud one cloud */
const REPULSION_RANGE = 620
const SPRING = 0.022
const REST_LINK = 96
const REST_TREE = 78
const GRAVITY = 0.011
/**
 * Gravity has to WEAKEN as a space grows, or a big space is a dot.
 *
 * The cloud settles where the outward push of n nodes balances the inward
 * pull, which for a fixed gravity puts its radius at roughly (n·REPULSION/G)^⅓
 * — so the AREA per page falls as n^-⅓ and every page you write makes the
 * picture denser. Measured on a synthetic space: 400 pages settled only 2.29×
 * wider than 40, and at 213 pages the whole graph drew as a uniform ball about
 * 300px across in a 690px frame with its structure invisible inside it.
 * Scaling gravity by 1/√n makes the radius grow like √n instead — constant
 * area per page — and the same pair measures 3.01× apart. Normalised at 24, so
 * small spaces are unchanged.
 */
const gravityFor = (n: number): number => GRAVITY * Math.sqrt(24 / Math.max(n, 24))
const DAMPING = 0.74
const TICKS = 460

/**
 * The repulsion between nodes i < j — one pair, both ends. Shared by the two
 * ways of finding the pairs below, so they cannot disagree about the force.
 */
export function repelPair(nodes: GraphNode[], i: number, j: number): void {
  const a = nodes[i]
  const b = nodes[j]
  let dx = a.x - b.x
  let dy = a.y - b.y
  let d2 = dx * dx + dy * dy
  if (d2 > REPULSION_RANGE * REPULSION_RANGE) return
  if (d2 < 0.25) {
    // two nodes exactly on top of each other have no direction to separate
    // along; give them one that depends only on their positions in the
    // array, so the layout stays reproducible
    dx = ((i * 7 + j) % 11) - 5
    dy = ((i * 5 + j * 3) % 11) - 5
    d2 = dx * dx + dy * dy || 1
  }
  const d = Math.sqrt(d2)
  const f = REPULSION / (d2 * d)
  const fx = dx * f
  const fy = dy * f
  a.vx += fx
  a.vy += fy
  b.vx -= fx
  b.vy -= fy
}

/**
 * Past this many pages the repulsion is APPROXIMATED (repelFar, below). Under
 * it the all-pairs loop runs exactly as it always has, so a space of ordinary
 * size lays out to the same picture, bit for bit.
 */
export const FAR_FROM = 600
/**
 * Barnes–Hut's opening angle: a group of pages whose box is smaller than this
 * fraction of its distance is pushed on as one body at its centre. 0.9 is
 * d3-force's default and the usual trade; the error it buys is in where a far
 * page sits to within a node's width, which is not a thing a picture of five
 * thousand pages can show.
 */
const THETA = 0.9

/**
 * The repulsion for a large space, Barnes–Hut on a quadtree rebuilt per tick.
 *
 * The all-pairs loop was the whole cost of opening the graph on a large
 * space: 460 ticks of n²/2 pairs is 5.7 billion distance tests at 5,000 pages
 * — about a minute in the built shell and several at 10,000, a frozen tab. A
 * uniform grid of REPULSION_RANGE cells (exact, because pairs out of range
 * contribute nothing) was tried first and did not save it: the
 * range is several node spacings wide, so a cell holds hundreds of pages and
 * the pair count barely falls. Grouping far pages is the only thing that
 * changes the order of growth.
 *
 * Kept faithful where it can be: pages in the same leaf, and any page whose
 * box is near, are pushed pairwise with the very same force (repelPair's
 * arithmetic, including its deterministic separation of coincident pages);
 * a box wholly out of range is skipped, as its pages would be; a far group
 * beyond the range is skipped by its centre. Every page receives its own sum,
 * which is what the pairwise loop's equal-and-opposite pushes add up to.
 */
export function repelFar(nodes: GraphNode[]): void {
  for (const _ of repelSlices(nodes)) { /* to completion */ }
}

/** Pages worked out between two chances to stop. */
const SLICE_PAGES = 128

/**
 * repelFar with places to stop. ONE tick of a 5,000-page graph is most of half
 * a second on a slow machine, so a budget checked between ticks was no budget:
 * the tab stood still for a whole tick at a time.
 */
function* repelSlices(nodes: GraphNode[]): Generator<void> {
  const n = nodes.length
  const R2 = REPULSION_RANGE * REPULSION_RANGE
  // Positions do not move during the repulsion pass (only velocities do), so
  // they are read once into flat arrays, and the pushes summed into two more.
  const X = new Float64Array(n)
  const Y = new Float64Array(n)
  const FX = new Float64Array(n)
  const FY = new Float64Array(n)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (let i = 0; i < n; i++) {
    const x = (X[i] = nodes[i].x)
    const y = (Y[i] = nodes[i].y)
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  // ——— build: a quadtree in flat arrays, at most one page per leaf except at
  // the depth floor, where coincident pages share a leaf through `next`.
  const cap = 8 * n + 16
  const child = new Int32Array(cap * 4).fill(-1) // cell → 4 children (cells), -1 none
  const first = new Int32Array(cap).fill(-1)     // leaf → first page, -1 none
  const cnt = new Float64Array(cap)
  const mx = new Float64Array(cap)
  const my = new Float64Array(cap)
  const cx0 = new Float64Array(cap)
  const cy0 = new Float64Array(cap)
  const csz = new Float64Array(cap)
  const next = new Int32Array(n).fill(-1)
  let cells = 1
  cx0[0] = x0; cy0[0] = y0; csz[0] = Math.max(x1 - x0, y1 - y0, 1) + 1
  const MAX_DEPTH = 40
  const childOf = (c: number, x: number, y: number): number => {
    const h = csz[c] / 2
    const q = (x >= cx0[c] + h ? 1 : 0) + (y >= cy0[c] + h ? 2 : 0)
    let k = child[c * 4 + q]
    if (k < 0) {
      k = cells++
      cx0[k] = cx0[c] + (q & 1 ? h : 0)
      cy0[k] = cy0[c] + (q & 2 ? h : 0)
      csz[k] = h
      child[c * 4 + q] = k
    }
    return k
  }
  const leaf = (c: number) => child[c * 4] < 0 && child[c * 4 + 1] < 0 && child[c * 4 + 2] < 0 && child[c * 4 + 3] < 0
  for (let i = 0; i < n; i++) {
    const x = X[i]
    const y = Y[i]
    let c = 0
    for (let depth = 0; ; depth++) {
      cnt[c]++
      mx[c] += x
      my[c] += y
      if (leaf(c)) {
        if (first[c] < 0) { first[c] = i; break }
        // (…or when splitting could outgrow the arrays: a split makes at most
        // one cell for the resident, and each page still to come at most one)
        if (depth >= MAX_DEPTH || cells + (n - i) + 2 > cap) { next[i] = first[c]; first[c] = i; break }
        // split: move the resident page(s) one level down, then go on
        for (let j = first[c]; j >= 0;) {
          const after = next[j]
          const k = childOf(c, X[j], Y[j])
          cnt[k]++
          mx[k] += X[j]
          my[k] += Y[j]
          next[j] = first[k]
          first[k] = j
          j = after
        }
        first[c] = -1
      }
      c = childOf(c, x, y)
    }
  }
  for (let c = 0; c < cells; c++) if (cnt[c]) { mx[c] /= cnt[c]; my[c] /= cnt[c] }

  // ——— apply: each page takes its own sum
  const stack = new Int32Array(cells + 64)
  const T2 = THETA * THETA
  for (let i = 0; i < n; i++) {
    if (i && i % SLICE_PAGES === 0) yield
    const ax = X[i]
    const ay = Y[i]
    let fx = 0
    let fy = 0
    let sp = 0
    stack[sp++] = 0
    while (sp) {
      const c = stack[--sp]
      // nearest point of the box: a box wholly out of range holds no page in range
      const bx = cx0[c], by = cy0[c], bs = csz[c]
      const nx = ax < bx ? bx : ax > bx + bs ? bx + bs : ax
      const ny = ay < by ? by : ay > by + bs ? by + bs : ay
      if ((ax - nx) * (ax - nx) + (ay - ny) * (ay - ny) > R2) continue
      if (first[c] >= 0) {
        // a leaf: its pages one by one, with the pairwise force
        for (let j = first[c]; j >= 0; j = next[j]) {
          if (j === i) continue
          // repelPair's arithmetic for the pair (lo, hi), from i's end
          const lo = i < j ? i : j
          const hi = i < j ? j : i
          let dx = X[lo] - X[hi]
          let dy = Y[lo] - Y[hi]
          let d2 = dx * dx + dy * dy
          if (d2 > R2) continue
          if (d2 < 0.25) {
            dx = ((lo * 7 + hi) % 11) - 5
            dy = ((lo * 5 + hi * 3) % 11) - 5
            d2 = dx * dx + dy * dy || 1
          }
          const f = REPULSION / (d2 * Math.sqrt(d2))
          // repelPair pushes the lower index by +f and the higher by −f
          if (i === lo) { fx += dx * f; fy += dy * f } else { fx -= dx * f; fy -= dy * f }
        }
        continue
      }
      const dx = ax - mx[c]
      const dy = ay - my[c]
      const d2 = dx * dx + dy * dy
      if (bs * bs < T2 * d2) {
        if (d2 > R2) continue
        const f = (REPULSION * cnt[c]) / (d2 * Math.sqrt(d2))
        fx += dx * f
        fy += dy * f
        continue
      }
      for (let q = 0; q < 4; q++) { const k = child[c * 4 + q]; if (k >= 0) stack[sp++] = k }
    }
    FX[i] = fx
    FY[i] = fy
  }
  for (let i = 0; i < n; i++) { nodes[i].vx += FX[i]; nodes[i].vy += FY[i] }
}

/**
 * One step. Exported so the rig can watch the energy fall rather than trust
 * that it does.
 *
 * O(n²) in the repulsion below FAR_FROM pages, deliberately: at 200 pages
 * that is 20k pairs, and measured at 500 pages the whole 460-tick layout runs
 * in well under half a second, once, on open. Past FAR_FROM the far pages
 * are grouped (repelFar), because n² stops being a cost and becomes a hang.
 */
export function stepLayout(g: Graph, alpha: number): void {
  for (const _ of stepSlices(g, alpha)) { /* to completion */ }
}

function* stepSlices(g: Graph, alpha: number): Generator<void> {
  const { nodes, edges } = g
  const n = nodes.length
  if (n >= FAR_FROM) yield* repelSlices(nodes)
  else {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) repelPair(nodes, i, j)
    }
  }
  for (const e of edges) {
    const a = nodes[e.a]
    const b = nodes[e.b]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const d = Math.sqrt(dx * dx + dy * dy) || 0.01
    const rest = e.links > 0 ? REST_LINK : REST_TREE
    const f = (SPRING * (d - rest)) / d
    // A hub is pulled by everything it is connected to, so an equal share each
    // would make it the one node that never sits still. Inverse mass by degree
    // is what turns hubs into anchors and leaves into the things that arrange
    // themselves around them.
    const ma = 1 / (1 + 0.5 * Math.sqrt(a.deg))
    const mb = 1 / (1 + 0.5 * Math.sqrt(b.deg))
    a.vx += dx * f * ma
    a.vy += dy * f * ma
    b.vx -= dx * f * mb
    b.vy -= dy * f * mb
  }
  const grav = gravityFor(n)
  for (const p of nodes) {
    p.vx -= p.x * grav
    p.vy -= p.y * grav
    p.vx *= DAMPING
    p.vy *= DAMPING
    p.x += p.vx * alpha
    p.y += p.vy * alpha
  }
}

/**
 * Settle the whole thing and centre it on the origin.
 *
 * Returns the graph so a caller can chain; mutates in place because the nodes
 * are the things being laid out.
 */
export function layoutGraph(g: Graph, ticks = TICKS): Graph {
  const run = layoutRun(g, ticks)
  while (!run.step(Infinity)) { /* to completion */ }
  return g
}

/**
 * The same layout, resumable: `step(ms)` runs until the budget is spent, stopping
 * inside a tick when it must,
 * and answers whether the layout is finished. `layoutGraph` is this run to
 * completion, so the sliced and the synchronous layouts are one computation
 * and land on the same picture.
 */
export function layoutRun(g: Graph, ticks = TICKS): { step: (ms: number) => boolean } {
  let alpha = 1
  let i = 0
  let done = false
  let tick: Generator<void> | null = null
  const centre = () => {
    if (!g.nodes.length) return
    let cx = 0
    let cy = 0
    for (const p of g.nodes) {
      cx += p.x
      cy += p.y
    }
    cx /= g.nodes.length
    cy /= g.nodes.length
    for (const p of g.nodes) {
      p.x -= cx
      p.y -= cy
      p.vx = 0
      p.vy = 0
    }
  }
  return {
    step(ms: number): boolean {
      if (done) return true
      const until = ms === Infinity ? Infinity : performance.now() + ms
      while (i < ticks) {
        tick ??= stepSlices(g, alpha)
        if (tick.next().done) { tick = null; alpha *= 0.99; i++ }
        if (performance.now() >= until) break
      }
      if (i < ticks) return false
      centre()
      done = true
      return true
    },
  }
}

/** The box the settled graph occupies, node radii included. */
export function graphBounds(g: Graph): { x0: number; y0: number; x1: number; y1: number } {
  if (!g.nodes.length) return { x0: -1, y0: -1, x1: 1, y1: 1 }
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const p of g.nodes) {
    x0 = Math.min(x0, p.x - p.r)
    y0 = Math.min(y0, p.y - p.r)
    x1 = Math.max(x1, p.x + p.r)
    y1 = Math.max(y1, p.y + p.r)
  }
  return { x0, y0, x1, y1 }
}

// ————— the viewer preference ————————————————————————————————————————————————

/**
 * Reduced motion, by slides' rule (present.ts): an explicit localStorage
 * choice, else the OS. A VIEWER preference — it is never in the document.
 */
export function prefersReducedMotion(): boolean {
  let stored: string | null = null
  try {
    stored = localStorage.getItem('bento-reduce-motion')
  } catch { /* private mode: fall through to the OS */ }
  if (stored === 'on') return true
  if (stored === 'off') return false
  try {
    return matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch { return false }
}

// ————— drawing ——————————————————————————————————————————————————————————————

/**
 * The overlay's own CSS, injected once.
 *
 * NOT in styles.css: three branches are editing that file in parallel and this
 * whole feature is otherwise one new file. Marked `data-bento-transient` so it
 * can never be serialized into a saved document — the rule the compressed
 * shell's inflated stylesheet taught (kernel/src/save.ts serializeBody).
 */
const CSS = `

.sp-graph {
  width: min(1180px, calc(100vw - 28px));
  height: min(820px, calc(100vh - 28px));
  max-height: none; padding: 0; overflow: hidden;
  display: flex; flex-direction: column;
}
.sp-graph-head {
  display: flex; align-items: center; gap: 10px;
  padding: 10px 12px; border-bottom: 1px solid var(--line); flex: 0 0 auto;
}
.sp-graph-head .sp-card-h { margin: 0; }
.sp-graph-count { color: var(--muted); font-size: 12px; }
.sp-graph-spacer { flex: 1 1 auto; }
.sp-graph-btn {
  font: inherit; font-size: 12px; color: var(--muted); cursor: pointer;
  background: none; border: 1px solid var(--line); border-radius: 8px; padding: 5px 9px;
}
.sp-graph-btn:hover { background: var(--chrome-2); color: var(--ink); }
.sp-graph-stage { position: relative; flex: 1 1 auto; min-height: 0; background: var(--bg); }
.sp-graph-stage canvas { display: block; width: 100%; height: 100%; touch-action: none; }
.sp-graph-empty {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  color: var(--muted); font-size: 13px; text-align: center; padding: 0 24px;
}
.sp-graph-foot {
  flex: 0 0 auto; padding: 7px 12px; border-top: 1px solid var(--line);
  color: var(--muted); font-size: 11.5px;
}
`

function css(): void {
  if (document.getElementById('sp-graph-css')) return
  const s = document.createElement('style')
  s.id = 'sp-graph-css'
  s.setAttribute('data-bento-transient', '')
  s.textContent = CSS
  document.head.append(s)
}

const mk = <K extends keyof HTMLElementTagNameMap>(
  tag: K, cls: string, text?: string,
): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

/**
 * The theme, read out of the CSS tokens.
 *
 * A canvas is outside CSS: `var(--ink)` means nothing to `ctx.fillStyle`, so
 * the tokens have to be resolved to strings and re-resolved whenever the theme
 * changes underneath. This is the whole reason a canvas graph looks broken in
 * dark mode — someone wrote `#fff` once.
 */
interface Palette {
  bg: string; ink: string; muted: string; line: string
  edge: string; accent: string; blue: string; surface: string
}
function palette(): Palette {
  const s = getComputedStyle(document.documentElement)
  const v = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback
  return {
    bg: v('--bg', '#ffffff'),
    ink: v('--ink', '#1e2a3a'),
    muted: v('--muted', '#5b6472'),
    line: v('--line', '#e3e8ef'),
    edge: v('--edge', '#b9c3d2'),
    accent: v('--accent', '#f7a600'),
    blue: v('--blue', '#5b8def'),
    surface: v('--surface', '#ffffff'),
  }
}

export interface GraphViewOpts {
  doc: SpacesDoc
  index: SpaceIndex
  /** the derived tag index, if the caller keeps one (store.tags) */
  tags?: TagIndex
  /** the page being read, ringed so you can find yourself */
  currentId: string
  /** clicking a node: the caller closes the overlay and goes there */
  open: (pageId: string) => void
  /** Close, Escape, or a click on the backdrop — the editor owns teardown */
  close: () => void
}

export interface GraphView {
  /** the overlay element, for the caller's `this.overlay` */
  el: HTMLElement
  /** unhook listeners; the caller removes `el` */
  destroy: () => void
  /** what was drawn, for the console and for measurement */
  graph: Graph
}

/**
 * Open the graph over the workspace.
 *
 * Returns the overlay rather than mounting policy: the editor owns what an
 * overlay IS (one at a time, `this.overlay` takes the keyboard), and this
 * module owns what it looks like.
 */
export function openGraphView(opts: GraphViewOpts): GraphView {
  css()
  const reduced = prefersReducedMotion()

  const g = buildGraph(opts.doc, opts.index, opts.tags)
  const t0 = performance.now()
  // A LARGE SPACE IS LAID OUT IN SLICES. Even grouped (repelFar), the layout
  // of thousands of pages is seconds of arithmetic, and done in one go it
  // froze the tab that long with nothing on screen. So the dialog opens at
  // once, says what it is doing, and the layout runs a slice at a time
  // between frames — the same computation, to the same picture — and the
  // reveal plays when it lands. An ordinary space is laid out before the
  // first frame, exactly as before.
  const sliced = g.nodes.length >= FAR_FROM
  let ready = !sliced
  let layoutMs = 0
  if (!sliced) {
    layoutGraph(g)
    layoutMs = performance.now() - t0
  }

  // The CONTENT only. The modal around it — scrim, trap, Escape, focus return —
  // is the kernel's dialog, which the editor wraps this in.
  const card = mk('div', 'sp-graph')

  const head = mk('div', 'sp-graph-head')
  head.append(mk('h2', 'sp-card-h', t('Graph')))
  const linkCount = g.edges.reduce((s, e) => s + e.links, 0)
  head.append(mk('span', 'sp-graph-count',
    t('{pages} pages · {links} links', { pages: g.nodes.length, links: linkCount })))
  head.append(mk('div', 'sp-graph-spacer'))
  const fitBtn = mk('button', 'sp-graph-btn', t('Fit'))
  fitBtn.type = 'button'
  const closeBtn = mk('button', 'sp-graph-btn', t('Close'))
  closeBtn.type = 'button'
  head.append(fitBtn, closeBtn)

  const stage = mk('div', 'sp-graph-stage')
  const canvas = mk('canvas', '')
  stage.append(canvas)
  if (!g.nodes.length) {
    stage.append(mk('div', 'sp-graph-empty',
      t('Nothing to draw yet — link two pages with [[ and they will appear here.')))
  }

  // what the stage says while a sliced layout runs
  const arranging = sliced
    ? mk('div', 'sp-graph-empty', t('Arranging {n} pages…', { n: g.nodes.length.toLocaleString() }))
    : null
  if (arranging) {
    arranging.setAttribute('role', 'status')
    stage.append(arranging)
  }

  const foot = mk('div', 'sp-graph-foot',
    t('Click a page to open it · drag to move · scroll to zoom'))

  card.append(head, stage, foot)

  // ——— camera ———
  let scale = 1
  let panX = 0
  let panY = 0
  let W = 0
  let H = 0
  let pal = palette()

  const fit = () => {
    if (!ready) return
    const b = graphBounds(g)
    const bw = Math.max(b.x1 - b.x0, 1)
    const bh = Math.max(b.y1 - b.y0, 1)
    scale = Math.min((W - 80) / bw, (H - 80) / bh, 1.6)
    if (!isFinite(scale) || scale <= 0) scale = 1
    panX = W / 2 - ((b.x0 + b.x1) / 2) * scale
    panY = H / 2 - ((b.y0 + b.y1) / 2) * scale
  }

  const ctx = canvas.getContext('2d')

  // ——— the reveal ———
  // 0 → 1 over the reveal; each node interpolates from its spiral seed to its
  // settled place. With reduced motion this starts at 1 and never moves.
  let reveal = reduced ? 1 : 0
  const seeds = g.nodes.map((_, i) => seedPosition(i))
  let hover = -1
  const neighbours = new Set<number>()

  const resize = () => {
    const r = stage.getBoundingClientRect()
    const dpr = Math.min(window.devicePixelRatio || 1, 3)
    const w = Math.max(1, Math.round(r.width))
    const h = Math.max(1, Math.round(r.height))
    const first = W === 0
    W = w
    H = h
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    if (first) fit()
    draw()
  }

  const nx = (n: GraphNode, i: number) => (reveal >= 1 ? n.x : seeds[i].x + (n.x - seeds[i].x) * reveal)
  const ny = (n: GraphNode, i: number) => (reveal >= 1 ? n.y : seeds[i].y + (n.y - seeds[i].y) * reveal)
  const sx = (x: number) => x * scale + panX
  const sy = (y: number) => y * scale + panY

  function draw(): void {
    if (!ctx) return
    ctx.save()
    ctx.fillStyle = pal.bg
    ctx.fillRect(0, 0, W, H)
    // nothing is placed yet: the ground, and the status line over it
    if (!ready) { ctx.restore(); return }

    const dim = hover >= 0
    // edges first, so a node always sits on top of what it is joined to
    ctx.lineCap = 'round'
    for (const e of g.edges) {
      const a = g.nodes[e.a]
      const b = g.nodes[e.b]
      const lit = dim && (hover === e.a || hover === e.b)
      const faded = dim && !lit
      ctx.globalAlpha = faded ? 0.08 : e.links > 0 ? 0.7 : 0.42
      ctx.strokeStyle = lit ? pal.accent : pal.edge
      ctx.lineWidth = Math.min(0.7 + 0.45 * (e.links || 1), 3) * Math.min(scale, 1.4)
      ctx.beginPath()
      ctx.moveTo(sx(nx(a, e.a)), sy(ny(a, e.a)))
      ctx.lineTo(sx(nx(b, e.b)), sy(ny(b, e.b)))
      ctx.stroke()
    }

    ctx.globalAlpha = 1
    const labels: Array<{ x: number; y: number; text: string; lit: boolean; deg: number }> = []
    for (let i = 0; i < g.nodes.length; i++) {
      const n = g.nodes[i]
      const X = sx(nx(n, i))
      const Y = sy(ny(n, i))
      const R = Math.max(2.2, n.r * Math.min(scale, 2))
      if (X < -60 || Y < -60 || X > W + 60 || Y > H + 60) continue
      const lit = i === hover || neighbours.has(i)
      ctx.globalAlpha = dim && !lit ? 0.22 : 1
      ctx.beginPath()
      ctx.arc(X, Y, R, 0, Math.PI * 2)
      // An orphan is a real state of a page and the picture should say so
      // rather than colour it like everything else.
      ctx.fillStyle = i === hover ? pal.accent : n.deg === 0 ? pal.muted : pal.blue
      ctx.fill()
      // a hairline in the ground colour, so touching nodes stay countable
      ctx.lineWidth = 1
      ctx.strokeStyle = pal.bg
      ctx.stroke()
      if (n.id === opts.currentId) {
        ctx.beginPath()
        ctx.arc(X, Y, R + 3.5, 0, Math.PI * 2)
        ctx.strokeStyle = pal.accent
        ctx.lineWidth = 2
        ctx.stroke()
      }
      labels.push({ x: X, y: Y + R + 11, text: n.icon ? `${n.icon} ${n.title}` : n.title, lit, deg: n.deg })
    }

    ctx.globalAlpha = 1
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '11.5px system-ui, -apple-system, "Segoe UI", sans-serif'
    ctx.lineJoin = 'round'

    // WHICH LABELS GET DRAWN. Every label, at 200 pages, is a grey smear —
    // and a threshold on node size (the first answer here) labelled five of
    // thirteen pages in a space with room for all thirteen. So: offer them all,
    // most-connected first, and take the ones that FIT. A label whose box
    // overlaps one already placed is dropped, which is a rule that needs no
    // tuning per space size: a sparse graph labels everything, a dense one
    // labels its hubs, and zooming in spreads the boxes apart so more of them
    // survive. Whatever you are pointing at, and what it touches, is placed
    // first and unconditionally — that is what hovering is FOR.
    const order = labels
      .map((l, i) => ({ l, i }))
      .sort((p, q) => (Number(q.l.lit) - Number(p.l.lit)) || (q.l.deg - p.l.deg) || (p.i - q.i))
    const placed: Array<[number, number, number, number]> = []
    const clashes = (x0: number, y0: number, x1: number, y1: number): boolean => {
      for (const b of placed) if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) return true
      return false
    }
    for (const { l } of order) {
      // A label whose MIDDLE is already covered cannot fit whatever its width,
      // and measuring is the slow part: 5,000 of them was a third of a second.
      if (!l.lit && clashes(l.x - 0.5, l.y - 7, l.x + 0.5, l.y + 7)) continue
      const text = l.text.length > 34 ? `${l.text.slice(0, 33)}…` : l.text
      const w = ctx.measureText(text).width
      const box: [number, number, number, number] = [l.x - w / 2 - 2, l.y - 7, l.x + w / 2 + 2, l.y + 7]
      if (!l.lit && clashes(...box)) continue
      placed.push(box)
      ctx.globalAlpha = dim && !l.lit ? 0.25 : 1
      // a halo in the ground colour: the only thing that keeps a label legible
      // where it crosses an edge, in either theme
      ctx.lineWidth = 3
      ctx.strokeStyle = pal.bg
      ctx.strokeText(text, l.x, l.y)
      ctx.fillStyle = l.lit ? pal.ink : pal.muted
      ctx.fillText(text, l.x, l.y)
    }
    ctx.restore()
  }

  // ——— the reveal animation ———
  //
  // WITH A WALL-CLOCK SETTLE GUARANTEE, which is not belt-and-braces: rAF is
  // throttled to ZERO in a hidden or occluded tab, so a graph opened in a
  // background window would freeze halfway between the spiral and its answer
  // and STAY there — a picture that is wrong rather than merely unanimated,
  // because the camera was framed against the settled positions. Measured in
  // exactly that state before this existed, and measured again after: the
  // debug hook below reported `frames: 0` (rAF never ran once) with
  // `reveal: 1`. slides carries the same guarantee for entrance tweens
  // (present.ts) for the same reason.
  let raf = 0
  let settle = 0
  let frames = 0
  const DUR = 620
  const land = () => {
    if (reveal >= 1) return
    reveal = 1
    draw()
  }
  const startReveal = () => {
    if (reduced) return
    const start = performance.now()
    const tick = () => {
      const p = Math.min(1, (performance.now() - start) / DUR)
      // ease-out cubic: fast out of the spiral, gentle into place
      reveal = 1 - Math.pow(1 - p, 3)
      frames++
      draw()
      raf = p < 1 ? requestAnimationFrame(tick) : 0
    }
    raf = requestAnimationFrame(tick)
    settle = window.setTimeout(land, DUR + 260)
  }
  if (ready) startReveal()

  // ——— the sliced layout ———
  //
  // Slices are scheduled through a MessageChannel, not a timer or a frame: a
  // hidden tab throttles rAF to nothing and timers to once a second, and a
  // graph opened in a background window must still arrive (see the reveal's
  // settle guarantee above, for the same reason).
  let stopped = false
  if (sliced) {
    const run = layoutRun(g)
    const ch = new MessageChannel()
    ch.port1.onmessage = () => {
      if (stopped) return
      if (!run.step(24)) { ch.port2.postMessage(0); return }
      ch.port1.close()
      layoutMs = performance.now() - t0
      ready = true
      arranging?.remove()
      fit()
      // no draw here: the reveal's first frame is the first drawing, and doing
      // both made the landing the longest task of the whole layout
      startReveal()
    }
    ch.port2.postMessage(0)
  }

  // ——— pointer ———
  const hitTest = (px: number, py: number): number => {
    if (!ready) return -1
    let best = -1
    let bestD = Infinity
    for (let i = 0; i < g.nodes.length; i++) {
      const n = g.nodes[i]
      const dx = px - sx(nx(n, i))
      const dy = py - sy(ny(n, i))
      const R = Math.max(6, n.r * Math.min(scale, 2) + 3)
      const d = dx * dx + dy * dy
      if (d <= R * R && d < bestD) { best = i; bestD = d }
    }
    return best
  }

  const setHover = (i: number) => {
    if (i === hover) return
    hover = i
    neighbours.clear()
    if (i >= 0) {
      for (const e of g.edges) {
        if (e.a === i) neighbours.add(e.b)
        else if (e.b === i) neighbours.add(e.a)
      }
    }
    canvas.style.cursor = i >= 0 ? 'pointer' : 'default'
    draw()
  }

  let drag: { id: number; x: number; y: number; node: number; moved: boolean } | null = null

  const local = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  canvas.addEventListener('pointerdown', (e) => {
    const p = local(e)
    const node = hitTest(p.x, p.y)
    drag = { id: e.pointerId, x: p.x, y: p.y, node, moved: false }
    canvas.setPointerCapture(e.pointerId)
  })

  canvas.addEventListener('pointermove', (e) => {
    const p = local(e)
    if (!drag) { setHover(hitTest(p.x, p.y)); return }
    const dx = p.x - drag.x
    const dy = p.y - drag.y
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true
    if (!drag.moved) return
    if (drag.node >= 0) {
      // dragging a node moves that node — the layout is not re-run, because a
      // picture that rearranges itself while you are holding one piece of it is
      // a picture you cannot arrange
      const n = g.nodes[drag.node]
      n.x += dx / scale
      n.y += dy / scale
      seeds[drag.node] = { x: n.x, y: n.y }
    } else {
      panX += dx
      panY += dy
    }
    drag.x = p.x
    drag.y = p.y
    draw()
  })

  const endDrag = (e: PointerEvent) => {
    if (!drag) return
    const d = drag
    drag = null
    try { canvas.releasePointerCapture(e.pointerId) } catch { /* already gone */ }
    if (!d.moved && d.node >= 0) opts.open(g.nodes[d.node].id)
  }
  canvas.addEventListener('pointerup', endDrag)
  canvas.addEventListener('pointercancel', endDrag)
  canvas.addEventListener('pointerleave', () => { if (!drag) setHover(-1) })

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault()
    const p = { x: e.clientX - canvas.getBoundingClientRect().left, y: e.clientY - canvas.getBoundingClientRect().top }
    const k = Math.exp(-e.deltaY * 0.0016)
    const next = Math.max(0.12, Math.min(5, scale * k))
    // zoom about the pointer, not the centre: the thing under the cursor is the
    // thing you are looking at
    panX = p.x - ((p.x - panX) / scale) * next
    panY = p.y - ((p.y - panY) / scale) * next
    scale = next
    draw()
  }, { passive: false })

  // ——— two fingers ———
  //
  // One finger already worked: the pointer path above is pointer events, and a
  // touch drives those. ZOOM did not — it was `wheel` alone, and a phone has no
  // wheel, so a crowded graph could be shoved around and never scaled. Fit was
  // the only way to change magnification and it only ever gives you one.
  //
  // The second finger also has to CANCEL the one-finger drag it interrupts, or
  // the pointer path keeps panning (or worse, keeps dragging a node) underneath
  // the pinch and the two fight over the same picture.
  canvas.addEventListener('touchstart', (e) => { if (e.touches.length > 1) drag = null }, { passive: true })
  enablePinchZoom(canvas, {
    get: () => ({ scale, panX, panY }),
    set: (s, x, y) => { scale = s; panX = x; panY = y; draw() },
    limits: [0.12, 5],
  })

  fitBtn.addEventListener('click', () => { fit(); draw() })
  closeBtn.addEventListener('click', () => opts.close())

  // ——— theme + size, both of which move under us ———
  const ro = new ResizeObserver(() => resize())
  const mo = new MutationObserver(() => { pal = palette(); draw() })
  let scheme: MediaQueryList | null = null
  const onScheme = () => { pal = palette(); draw() }

  const mount = () => {
    ro.observe(stage)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    try {
      scheme = matchMedia('(prefers-color-scheme: dark)')
      scheme.addEventListener('change', onScheme)
    } catch { /* ancient browser: the explicit toggle still works */ }
    resize()
  }
  // the stage has no size until it is in the document
  queueMicrotask(mount)

  const destroy = () => {
    stopped = true
    if (raf) cancelAnimationFrame(raf)
    if (settle) clearTimeout(settle)
    ro.disconnect()
    mo.disconnect()
    scheme?.removeEventListener('change', onScheme)
  }

  // MEASURABLE RATHER THAN CLAIMED. Three of the properties this file claims
  // about itself are invisible from outside — that the layout cost what it says,
  // that reduced motion really does skip the reveal instead of playing it fast,
  // and that the wall-clock guarantee lands the picture when rAF never runs.
  // Each was checked through these rather than by looking at the screen:
  // `frames: 0` beside `reveal: 1` is the proof that a graph opened in a
  // background tab still arrives. Six numbers on a node thrown away at close.
  ;(card as unknown as { __graph: unknown }).__graph = {
    nodes: g.nodes.length, edges: g.edges.length, reduced, sliced,
    get layoutMs() { return layoutMs },
    get ready() { return ready },
    get reveal() { return reveal },
    get frames() { return frames },
  }

  return { el: card, destroy, graph: g }
}
