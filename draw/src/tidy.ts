// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Auto-layout: lay out shapes and the connectors among them, as one edit.
// The layout is layout.ts; the menu, the key and the toast are autolayout.ts.
//
// WHAT MOVES. Auto-layout arranges shapes joined by connectors. Each connected
// group (joined within one frame) is laid out on its own and keeps its top-left
// corner, so two diagrams side by side stay side by side. A shape joined to
// nothing stays where it is (arranging loose shapes in a grid is another
// command's job); so do frames and locked shapes.
//   - With a selection: the selected shapes, and everything inside a selected
//     frame, whatever state they are in.
//   - With nothing selected: every group on the page, except a group that is
//     already in order: one a layout would leave where it is (Auto-layout put
//     it there), or one neat by hand: none of its shapes overlap and every
//     connector among them runs straight across or straight down, centre to
//     centre (within ALIGN), or a mind map, which lays itself out as a tree.
//     So a flow laid out by hand in a U is kept as it is. Asked for a direction ('TB', 'LR', ...), every group goes that way.
//
// Shapes are laid out with the others in the same frame (the smallest one
// their centre is in), so a layout never carries a shape out of its frame: the
// frame grows to the right and down when its contents need more room, and
// never moves or shrinks. A group steps down past anything else in its way.
// A group whose frame would have to grow over a shape that is not in it (and
// so take that shape in: frames hold what their outline holds) is left where
// it is, and counted in `held`.
//
// LONG CHAINS SNAKE. A group that is one chain (a single shape in every layer)
// of more than MAX_RUN shapes would be one long row (or column) running off the
// screen. It is laid out in lines instead, as even as the count allows (6 is
// 3 + 3, 7 is 4 + 3, 11 is 4 + 4 + 3), every other line running back, so the
// connector at each turn is short and straight. Fixed counts, never the
// window's size: the same drawing is laid out the same on every screen.
//
// Connectors are not moved, they are derived (model.ts rule 4). A connector
// between two laid-out shapes loses its waypoints, which would point at where
// the shapes were. Where it runs forward (from one layer to the next, or along
// a snake and round its turn) it is pinned to the facing sides; otherwise its
// ends ride the outlines.
//
// IDEMPOTENT. A second press moves nothing (docs/DECISIONS.md, 2026-12-21):
// a group a layout would leave where it is is left alone, in 'auto' whichever
// of the four ways that is.
//
// Pure: a plan is worked out from the page, and applied in one store.change.

import { isEdge, isShape, shapeBounds, type Box, type Edge, type End, type Page, type Shape, type Side } from './model.ts'
import { layered, type Dir, type LEdge, type LNode } from './layout.ts'

export interface TidyPlan {
  /** the way the first group laid out went */
  dir: Dir
  /** new top-left corners */
  moves: Array<{ id: string; x: number; y: number }>
  /** frames that grow to hold what was laid out in them */
  grow: Array<{ id: string; w: number; h: number }>
  /** connectors whose ends and waypoints change */
  edges: Array<{ id: string; from: End; to: End }>
  /** connected groups of two or more shapes that could be laid out */
  groups: number
  /** groups left where they are because laying them out would grow their
   *  frame over shapes that are not in it (which would then be) */
  held: number
}

/** Room left inside a frame around what it holds. */
const PAD = 32
/** How many times a layout is run again on its own result, at most, and up
 *  to how many shapes in a group it is (a count, never time: past it, one run). */
const SETTLE = 6
const SETTLE_MAX = 400
/** How many passes over the page, at most (a count, never time). */
const PASSES = 4
/** The longest line a chain is laid out in before it snakes. */
export const MAX_RUN = 5
/** How far apart two centres may be and still count as lined up, px. */
const ALIGN = 8

const OUT: Record<Dir, Side> = { TB: 'bottom', BT: 'top', LR: 'right', RL: 'left' }
const IN: Record<Dir, Side> = { TB: 'top', BT: 'bottom', LR: 'left', RL: 'right' }
const BACK: Record<Dir, Dir> = { TB: 'BT', BT: 'TB', LR: 'RL', RL: 'LR' }

const centre = (s: Shape): { x: number; y: number } => ({ x: s.x + s.w / 2, y: s.y + s.h / 2 })
const cmpId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const hit = (a: Box, b: Box, m = 0): boolean => a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m

/** The way most connectors among `shapes` already run, or top to bottom. */
export function dominantDir(shapes: readonly Shape[], edges: readonly Edge[]): Dir {
  const by = new Map(shapes.map((s) => [s.id, s]))
  let ax = 0, ay = 0, sx = 0, sy = 0
  for (const e of edges) {
    const a = e.from.el ? by.get(e.from.el) : undefined
    const b = e.to.el ? by.get(e.to.el) : undefined
    if (!a || !b || a === b) continue
    const dx = centre(b).x - centre(a).x, dy = centre(b).y - centre(a).y
    ax += Math.abs(dx); ay += Math.abs(dy); sx += dx; sy += dy
  }
  if (ax > ay) return sx < 0 ? 'RL' : 'LR'
  return sy < 0 ? 'BT' : 'TB'
}

/** Neat by hand: no two of `shapes` overlap, and every connector among them
 *  runs straight across or straight down, centre to centre. */
export function neat(shapes: readonly Shape[], edges: readonly Edge[]): boolean {
  const bs = shapes.map(shapeBounds)
  for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) if (hit(bs[i], bs[j])) return false
  const by = new Map(shapes.map((s, i) => [s.id, bs[i]]))
  for (const e of edges) {
    const a = by.get(e.from.el ?? ''), b = by.get(e.to.el ?? '')
    if (!a || !b) continue
    const dx = Math.abs(a.x + a.w / 2 - b.x - b.w / 2), dy = Math.abs(a.y + a.h / 2 - b.y - b.h / 2)
    if (dx > ALIGN && dy > ALIGN) return false
  }
  return true
}

/** Where nodes stand, and which sides a connector from `a` to `b` faces. */
export interface Placed {
  pos: Map<string, { x: number; y: number }>
  w: number
  h: number
  face(a: string, b: string): [Side, Side] | null
}

const whole = (v: number): number => (Number.isFinite(v) && v > 0 ? Math.min(Math.ceil(v), 1e6) : 1)

/**
 * A chain laid out in lines of at most `run`: the nodes in `layer` order, the
 * lines as even as the count allows, every other one running back. Columns
 * (along the flow) are as wide as their widest node, lines as deep as their
 * deepest; each node is centred in its cell; `gap` between both. The boxes
 * start at (0, 0). Whole pixels; nothing but + - * / and floor.
 */
export function snake(nodes: readonly LNode[], layer: ReadonlyMap<string, number>, dir: Dir, gap: number, run = MAX_RUN): Placed {
  const order = nodes.slice().sort((a, b) => (layer.get(a.id) ?? 0) - (layer.get(b.id) ?? 0) || cmpId(a, b))
  const n = order.length
  const lines = Math.max(1, Math.ceil(n / Math.max(1, run)))
  const k = Math.max(1, Math.ceil(n / lines))
  const horiz = dir === 'LR' || dir === 'RL'
  const along = (q: LNode): number => whole(horiz ? q.w : q.h)
  const across = (q: LNode): number => whole(horiz ? q.h : q.w)
  const slot = (i: number): { l: number; c: number } => {
    const l = Math.floor(i / k), c = i % k
    return { l, c: l % 2 ? k - 1 - c : c }
  }
  const colSize = new Array<number>(k).fill(0)
  const lineSize = new Array<number>(lines).fill(0)
  order.forEach((q, i) => {
    const { l, c } = slot(i)
    colSize[c] = Math.max(colSize[c], along(q))
    lineSize[l] = Math.max(lineSize[l], across(q))
  })
  const starts = (sizes: number[]): { at: number[]; end: number } => {
    const at: number[] = []
    let p = 0
    for (const s of sizes) { at.push(p); p += s + gap }
    return { at, end: Math.max(0, p - gap) }
  }
  const cols = starts(colSize), rows = starts(lineSize)
  const pos = new Map<string, { x: number; y: number }>()
  const where = new Map<string, { i: number; l: number }>()
  order.forEach((q, i) => {
    const { l, c } = slot(i)
    let a = cols.at[c] + Math.floor((colSize[c] - along(q)) / 2)
    const b = rows.at[l] + Math.floor((lineSize[l] - across(q)) / 2)
    if (dir === 'BT' || dir === 'RL') a = cols.end - a - along(q)
    pos.set(q.id, horiz ? { x: a, y: b } : { x: b, y: a })
    where.set(q.id, { i, l })
  })
  return {
    pos,
    w: horiz ? cols.end : rows.end,
    h: horiz ? rows.end : cols.end,
    face(a, b) {
      const p = where.get(a), q = where.get(b)
      if (!p || !q || q.i !== p.i + 1) return null
      if (p.l === q.l) { const d = p.l % 2 ? BACK[dir] : dir; return [OUT[d], IN[d]] }
      // round the turn: the lines stack downward (across a flow that runs
      // sideways), or rightward (across one that runs up or down)
      return horiz ? ['bottom', 'top'] : ['right', 'left']
    },
  }
}

/** The layered layout, or a snake when it is one long chain. */
export function arrangeGroup(nodes: readonly LNode[], links: readonly LEdge[], opts: { dir: Dir; gap: number; rankGap: number; compGap: number }): Placed {
  const lay = layered(nodes, links, opts)
  if (nodes.length > MAX_RUN && new Set(lay.layer.values()).size === lay.layer.size) return snake(nodes, lay.layer, opts.dir, opts.rankGap)
  return {
    pos: lay.pos, w: lay.w, h: lay.h,
    face(a, b) {
      const la = lay.layer.get(a), lb = lay.layer.get(b)
      return la !== undefined && lb !== undefined && lb > la && a !== b ? [OUT[opts.dir], IN[opts.dir]] : null
    },
  }
}

/** Work out an Auto-layout of `page`. `selection` empty or null: the whole
 *  page, leaving be what is already in order (see the top of this file).
 *  'auto' takes the way most of a group's connectors run, unless the group is
 *  already laid out one of the four ways: then that way, and nothing moves (a
 *  layout laid out wide can look sideways to that count, and a second press
 *  must not turn it round). */
export function planTidy(page: Page, selection: ReadonlySet<string> | null, want: Dir | 'auto' = 'auto'): TidyPlan {
  // One pass places each group against where the others stand when it comes
  // to it, and a group that comes later may then move out of the way (or into
  // it): what one pass held back or stepped down past, the next would not.
  // So passes run on a copy until one moves nothing (at most PASSES), and the
  // plan takes the page from where it is to there: a second press finds it
  // all where a pass leaves it, and moves nothing.
  const first = planPass(page, selection, want)
  if (!first.moves.length && !first.grow.length) return first
  const copy: Page = { ...page, shapes: page.shapes.map((x) => structuredClone(x)) }
  applyTidy(copy, first)
  const moves = new Map(first.moves.map((m) => [m.id, m]))
  const grow = new Map(first.grow.map((g) => [g.id, g]))
  const edges = new Map(first.edges.map((e) => [e.id, e]))
  let held = first.held
  for (let pass = 1; pass < PASSES; pass++) {
    const next = planPass(copy, selection, want)
    held = next.held
    if (!next.moves.length && !next.grow.length) break
    applyTidy(copy, next)
    for (const m of next.moves) moves.set(m.id, m)
    for (const g of next.grow) grow.set(g.id, g)
    for (const e of next.edges) edges.set(e.id, e)
  }
  return { dir: first.dir, moves: [...moves.values()], grow: [...grow.values()], edges: [...edges.values()], groups: first.groups, held }
}

function planPass(page: Page, selection: ReadonlySet<string> | null, want: Dir | 'auto'): TidyPlan {
  const shapes = page.shapes.filter(isShape)
  const frames = shapes.filter((s) => s.kind === 'frame')
  // the smallest frame a point is in; equal areas decided by id
  const holder = (s: Shape): Shape | undefined => {
    const c = centre(s)
    let best: Shape | undefined
    for (const f of frames) {
      if (f === s || c.x < f.x || c.x > f.x + f.w || c.y < f.y || c.y > f.y + f.h) continue
      if (s.kind === 'frame' && !(s.x >= f.x && s.y >= f.y && s.x + s.w <= f.x + f.w && s.y + s.h <= f.y + f.h)) continue
      if (!best || f.w * f.h < best.w * best.h || (f.w * f.h === best.w * best.h && f.id < best.id)) best = f
    }
    return best
  }
  const pageWide = !selection || !selection.size
  // what is asked for: the selection, and what its frames hold (at any depth)
  let chosen: Set<string>
  if (pageWide) chosen = new Set(shapes.map((s) => s.id))
  else {
    chosen = new Set(selection)
    const picked = frames.filter((f) => selection.has(f.id))
    for (const s of shapes) {
      for (let f = holder(s); f; f = holder(f)) if (picked.includes(f)) { chosen.add(s.id); break }
    }
  }
  const movable = shapes.filter((s) => chosen.has(s.id) && s.kind !== 'frame' && s.locked !== true).sort(cmpId)
  const home = new Map<string, string>()
  for (const s of movable) home.set(s.id, holder(s)?.id ?? '')
  const edges = page.shapes.filter((e): e is Edge => isEdge(e) && !!e.from.el && !!e.to.el
    && home.has(e.from.el) && home.get(e.from.el) === home.get(e.to.el!))

  // connected groups (union-find, the least id the root)
  const parent = new Map(movable.map((s) => [s.id, s.id]))
  const find = (i: string): string => { while (parent.get(i) !== i) { const p = parent.get(parent.get(i)!)!; parent.set(i, p); i = p } return i }
  for (const e of edges) {
    const a = find(e.from.el!), b = find(e.to.el!)
    if (a !== b) { if (a < b) parent.set(b, a); else parent.set(a, b) }
  }
  const byRoot = new Map<string, Shape[]>()
  for (const s of movable) {
    const r = find(s.id)
    let g = byRoot.get(r)
    if (!g) byRoot.set(r, (g = []))
    g.push(s) // in id order: movable is sorted
  }
  const units = [...byRoot.values()].filter((g) => g.length > 1)

  // where everything stands, kept up to date as groups are placed, and how
  // big each frame has grown
  const box = new Map<string, Box>(shapes.map((s) => [s.id, shapeBounds(s)]))
  const size = new Map<string, { w: number; h: number }>()
  // the smallest frame a shape stands in, with the frames at the sizes in
  // `sz` and shapes where they stand now (or have been placed)
  const holderIn = (s: Shape, sz: ReadonlyMap<string, { w: number; h: number }>): string => {
    const dim = (q: Shape): Box => { const b = box.get(q.id)!, z = q.kind === 'frame' ? sz.get(q.id) : undefined; return z ? { x: q.x, y: q.y, w: z.w, h: z.h } : b }
    const sb = dim(s), cx = sb.x + sb.w / 2, cy = sb.y + sb.h / 2
    let best: Box | undefined, bestId = ''
    for (const f of frames) {
      if (f === s) continue
      const fb = dim(f)
      if (cx < fb.x || cx > fb.x + fb.w || cy < fb.y || cy > fb.y + fb.h) continue
      if (s.kind === 'frame' && !(sb.x >= fb.x && sb.y >= fb.y && sb.x + sb.w <= fb.x + fb.w && sb.y + sb.h <= fb.y + fb.h)) continue
      if (!best || fb.w * fb.h < best.w * best.h || (fb.w * fb.h === best.w * best.h && f.id < bestId)) { best = fb; bestId = f.id }
    }
    return bestId
  }
  const frameOf = (key: string): Shape | undefined => (key ? frames.find((x) => x.id === key) : undefined)
  const depth = (key: string): number => { let d = 0; for (let f = frameOf(key); f; f = holder(f)) d++; return d }
  const corner = (g: Shape[]): [number, number] => {
    let x = Infinity, y = Infinity
    for (const s of g) { const b = box.get(s.id)!; x = Math.min(x, b.x); y = Math.min(y, b.y) }
    return [y, x]
  }
  // the deepest frames first, so a frame has grown before what is around it
  // is placed; then from the top left, then by id
  const keyed = units.map((g) => ({ g, key: home.get(g[0].id)!, d: depth(home.get(g[0].id)!), at: corner(g) }))
  keyed.sort((a, b) => b.d - a.d || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) || a.at[0] - b.at[0] || a.at[1] - b.at[1] || cmpId(a.g[0], b.g[0]))

  const plan: TidyPlan = { dir: want === 'auto' ? 'TB' : want, moves: [], grow: [], edges: [], groups: units.length, held: 0 }
  let named = false
  // the whole area each group laid out so far stands in (moved or not): a
  // later group keeps clear of it, as it keeps clear of a later group's
  // whole area. The same test both ways, so what one press placed apart a
  // second press finds apart, whichever group it comes to first.
  const areas: Box[] = []
  for (const { g, key } of keyed) {
    const ids = new Set(g.map((s) => s.id))
    const mine = edges.filter((e) => ids.has(e.from.el!))
    // a mind map lays itself out (mindmap.ts), as a tree: left be unless asked
    // (the `mind` key, read here as data: mindmap.ts imports this file)
    if (pageWide && want === 'auto' && (neat(g, mine) || g.every((s) => (s as Record<string, unknown>).mind === true))) continue
    // what this group must not land on: everything else, where it stands now
    // or has been placed, but the frames it is inside
    const around = new Set<string>()
    for (let f = frameOf(key); f; f = holder(f)) around.add(f.id)
    const blockers: Array<{ b: Box; frame: boolean; id: string }> = []
    for (const s of shapes) {
      if (ids.has(s.id) || around.has(s.id)) continue
      const b = box.get(s.id)!, z = size.get(s.id)
      blockers.push({ b: z ? { x: b.x, y: b.y, w: z.w, h: z.h } : b, frame: s.kind === 'frame', id: s.id })
    }
    for (const b of areas) blockers.push({ b, frame: false, id: '' })
    const ctx = { g, mine, key, blockers, frame: frameOf(key), size }
    const first: Dir = want === 'auto' ? dominantDir(g, mine) : want
    let pick = layGroup(ctx, first)
    if (want === 'auto' && !pick.still && g.length <= SETTLE_MAX) {
      for (const d of ['TB', 'LR', 'BT', 'RL'] as const) {
        if (d === first) continue
        const p = layGroup(ctx, d)
        if (p.still) { pick = p; break }
      }
    }
    if (!named) { plan.dir = pick.dir; named = true }
    // A frame holds what its outline holds (frames are computed), so a frame
    // grown over a shape that is not in it would take that shape in, and the
    // shape would go with the frame from then on. Such a group stays where it
    // is, and the toast says why.
    if (pick.grow && !pick.still) {
      const next = new Map(size).set(pick.grow.id, { w: pick.grow.w, h: pick.grow.h })
      if (shapes.some((s) => !ids.has(s.id) && s.id !== pick.grow!.id && holderIn(s, size) !== holderIn(s, next))) { plan.held++; continue }
    }
    areas.push(pick.area)
    if (pick.still) continue
    plan.moves.push(...pick.moves)
    for (const m of pick.moves) { const b = box.get(m.id)!; box.set(m.id, { ...b, x: m.x + (b.x - shapeOf(g, m.id).x), y: m.y + (b.y - shapeOf(g, m.id).y) }) }
    if (pick.grow) {
      const at = plan.grow.findIndex((x) => x.id === pick.grow!.id)
      if (at >= 0) plan.grow[at] = pick.grow
      else plan.grow.push(pick.grow)
      size.set(pick.grow.id, { w: pick.grow.w, h: pick.grow.h })
    }
    plan.edges.push(...pick.edges)
  }
  return plan
}

const shapeOf = (g: readonly Shape[], id: string): Shape => g.find((s) => s.id === id)!

interface GroupCtx {
  g: Shape[]
  mine: Edge[]
  key: string
  blockers: Array<{ b: Box; frame: boolean; id: string }>
  frame: Shape | undefined
  size: Map<string, { w: number; h: number }>
}

/** One group laid out one way: where its shapes go, whether its frame grows,
 *  its connectors' ends, and whether that changes nothing. */
function layGroup(c: GroupCtx, dir: Dir): {
  dir: Dir; moves: TidyPlan['moves']; grow: TidyPlan['grow'][number] | null; edges: TidyPlan['edges']; still: boolean; area: Box
} {
  const { g, mine } = c
  const horiz = dir === 'LR' || dir === 'RL'
  const boxes = new Map(g.map((s) => [s.id, shapeBounds(s)]))
  const labelled = mine.some((e) => !!e.text?.trim())
  const opts = { dir, gap: horiz ? 32 : 48, rankGap: (horiz ? 80 : 64) + (labelled ? 24 : 0), compGap: 64 }
  // The layout's tie-breaks are its node ids, so the ids say where shapes
  // stand: along the flow first (a cycle is broken where it is entered from
  // upstream), then across it, then by id. That alone would make a second
  // press reshuffle what the first placed, since the order it reads is the
  // one the first wrote. So the layout is run again on its own result until
  // a result comes round again (a fixed number of times at most), and of the
  // results that keep coming round the first in a fixed order is taken: a
  // layout of a laid-out group finds the same ones, and leaves it be.
  const lay1 = (at: (s: Shape) => { x: number; y: number }) => {
    const along = (s: Shape): number => (horiz ? at(s).y : at(s).x)
    // the middle, as the flow runs: a layer's shapes share it (to the half
    // pixel), whatever their sizes
    const flow = (s: Shape): number => {
      const b = boxes.get(s.id)!, p = at(s)
      const m = horiz ? p.x + b.w / 2 : p.y + b.h / 2
      return dir === 'BT' || dir === 'RL' ? -m : m
    }
    // rows: what stands within a pixel of the one before it is one row
    const byFlow = g.slice().sort((a, b) => flow(a) - flow(b) || cmpId(a, b))
    const row = new Map<string, number>()
    byFlow.forEach((s, i) => row.set(s.id, i && flow(s) - flow(byFlow[i - 1]) <= 1 ? row.get(byFlow[i - 1].id)! : i))
    const order = g.slice().sort((a, b) => row.get(a.id)! - row.get(b.id)! || along(a) - along(b) || cmpId(a, b))
    const keyOf = new Map<string, string>()
    order.forEach((s, i) => keyOf.set(s.id, String(i).padStart(6, '0')))
    const idOf = new Map(order.map((s) => [keyOf.get(s.id)!, s]))
    const nodes: LNode[] = order.map((s) => ({ id: keyOf.get(s.id)!, w: boxes.get(s.id)!.w, h: boxes.get(s.id)!.h }))
    const links: LEdge[] = mine.map((e) => ({ from: keyOf.get(e.from.el!)!, to: keyOf.get(e.to.el!)! }))
    const lay = arrangeGroup(nodes, links, opts)
    const posOf = (s: Shape): { x: number; y: number } => lay.pos.get(keyOf.get(s.id)!)!
    // in the group's own (id) order, so two runs compare as text
    const sig = g.map((s) => { const q = posOf(s); return `${q.x},${q.y}` }).join(' ')
    return { lay, keyOf, idOf, posOf, sig }
  }
  const runs = [lay1((s) => boxes.get(s.id)!)]
  let run = runs[0]
  for (let again = 0; again < (g.length <= SETTLE_MAX ? SETTLE : 0); again++) {
    const next = lay1(runs[runs.length - 1].posOf)
    const seen = runs.findIndex((r) => r.sig === next.sig)
    if (seen >= 0) {
      run = runs.slice(seen).reduce((a, b) => (b.sig < a.sig ? b : a))
      break
    }
    runs.push(next)
    run = next
  }
  const { lay, keyOf, idOf } = run
  let x0 = Infinity, y0 = Infinity
  for (const b of boxes.values()) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y) }
  x0 = Math.round(x0); y0 = Math.round(y0)
  // anything in the way moves the group down past it (a bounded number of times)
  for (let tries = 0; tries < 200; tries++) {
    let below = -Infinity
    for (const { b, frame } of c.blockers) {
      // a frame's title sits above it
      const top = frame ? b.y - 28 : b.y
      if (x0 < b.x + b.w + 16 && b.x < x0 + lay.w + 16 && y0 < b.y + b.h + 16 && top < y0 + lay.h + 16) below = Math.max(below, b.y + b.h)
    }
    if (below === -Infinity) break
    y0 = Math.round(below + 48)
  }
  const moves: TidyPlan['moves'] = []
  let x1 = -Infinity, y1 = -Infinity, still = true
  for (const [k, p] of [...lay.pos].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const s = idOf.get(k)!
    const b = boxes.get(s.id)!
    // the turned box is laid out; the stored box shares its centre
    const x = Math.round((x0 + p.x + b.w / 2 - s.w / 2) * 100) / 100
    const y = Math.round((y0 + p.y + b.h / 2 - s.h / 2) * 100) / 100
    moves.push({ id: s.id, x, y })
    if (x !== s.x || y !== s.y) still = false
    x1 = Math.max(x1, x0 + p.x + b.w); y1 = Math.max(y1, y0 + p.y + b.h)
  }
  let grow: { id: string; w: number; h: number } | null = null
  const f = c.frame
  if (f) {
    const now = c.size.get(f.id) ?? { w: f.w, h: f.h }
    const w = Math.max(now.w, Math.ceil(x1 + PAD - f.x)), h = Math.max(now.h, Math.ceil(y1 + PAD - f.y))
    if (w !== now.w || h !== now.h) { grow = { id: f.id, w, h }; still = false }
  }
  const edges: TidyPlan['edges'] = []
  for (const e of mine) {
    const end = (was: End, side: Side | undefined): End => {
      // where on the shape it was fixed goes, with the old place; anything
      // else on the end stays (a newer build's keys among it: format additivity)
      const n: End = { ...was, x: was.x ?? 0, y: was.y ?? 0 }
      delete n.side
      delete n.at
      if (side) n.side = side
      return n
    }
    const sides = e.from.el !== e.to.el ? lay.face(keyOf.get(e.from.el!)!, keyOf.get(e.to.el!)!) : null
    edges.push({ id: e.id, from: end(e.from, sides?.[0]), to: end(e.to, sides?.[1]) })
  }
  return { dir, moves, grow, edges, still, area: { x: x0, y: y0, w: lay.w, h: lay.h } }
}

/** Apply a plan to the page it was made from. Returns how many shapes moved. */
export function applyTidy(page: Page, plan: TidyPlan): number {
  const by = new Map(page.shapes.map((s) => [s.id, s]))
  let n = 0
  for (const m of plan.moves) {
    const s = by.get(m.id)
    if (!s || !isShape(s)) continue
    if (s.x !== m.x || s.y !== m.y) n++
    s.x = m.x
    s.y = m.y
  }
  for (const g of plan.grow) { const s = by.get(g.id); if (s && isShape(s)) { s.w = g.w; s.h = g.h } }
  for (const e of plan.edges) {
    const it = by.get(e.id)
    if (!it || !isEdge(it)) continue
    it.from = e.from
    it.to = e.to
    delete it.pts
  }
  return n
}

/**
 * Where a w × h block can go near (cx, cy) without touching any of `boxes`
 * (kept `margin` clear): its top-left corner, on the grid. The centre itself
 * when it is free, else the nearest free place on rings of steps around it,
 * nearest first and then by a fixed order, so the answer does not depend on
 * the order of `boxes`. Past the rings, the centre after all.
 */
export function freeSpot(
  boxes: ReadonlyArray<{ x: number; y: number; w: number; h: number }>,
  w: number, h: number, cx: number, cy: number, grid = 8, margin = 32,
): { x: number; y: number } {
  const snap = (v: number): number => Math.round(v / grid) * grid
  const x0 = snap(cx - w / 2), y0 = snap(cy - h / 2)
  const free = (x: number, y: number): boolean => !boxes.some((b) =>
    x < b.x + b.w + margin && b.x < x + w + margin && y < b.y + b.h + margin && b.y < y + h + margin)
  if (free(x0, y0)) return { x: x0, y: y0 }
  const sx = Math.max(grid * 8, snap(w / 2)), sy = Math.max(grid * 8, snap(h / 2))
  for (let r = 1; r <= 24; r++) {
    const ring: Array<[number, number, number]> = []
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
      if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue
      const dx = i * sx, dy = j * sy
      ring.push([dx * dx + dy * dy, i, j])
    }
    ring.sort((a, b) => a[0] - b[0] || a[2] - b[2] || a[1] - b[1])
    for (const [, i, j] of ring) if (free(x0 + i * sx, y0 + j * sy)) return { x: x0 + i * sx, y: y0 + j * sy }
  }
  return { x: x0, y: y0 }
}
