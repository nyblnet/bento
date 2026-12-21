// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "Tidy up": lay out shapes and the connectors among them, as one edit.
//
// What moves: the selected shapes, and everything inside a selected frame; or,
// with nothing selected, every shape on the page. Frames and locked shapes
// never move. Shapes are tidied with the others in the same frame (the
// smallest one their centre is in), so a tidy never carries a shape out of its
// frame: the frame grows to the right and down when its contents need more
// room, and never moves or shrinks. Each group keeps its top-left corner,
// unless that would put it over something that stays (a frame, a locked shape,
// a shape not being tidied): then it steps down until it is clear.
//
// Connectors are not moved, they are derived (model.ts rule 4). A connector
// between two tidied shapes loses its waypoints, which would point at where
// the shapes were. Where it runs forward in the new layers it is pinned to the
// facing sides (bottom to top, or right to left); otherwise its ends ride the
// outlines.
//
// Pure: a plan is worked out from the page, and applied in one store.change.

import { isEdge, isShape, shapeBounds, type Edge, type End, type Page, type Shape, type Side } from './model.ts'
import { layered, type Dir, type LEdge, type LNode } from './layout.ts'

export interface TidyPlan {
  dir: Dir
  /** new top-left corners */
  moves: Array<{ id: string; x: number; y: number }>
  /** frames that grow to hold what was tidied in them */
  grow: Array<{ id: string; w: number; h: number }>
  /** connectors whose ends and waypoints change */
  edges: Array<{ id: string; from: End; to: End }>
}

/** Room left inside a frame around what it holds. */
const PAD = 32
/** How many times a layout is run again on its own result, at most, and up
 *  to how many shapes in a group it is (a count, never time: past it, one run). */
const SETTLE = 6
const SETTLE_MAX = 400

const OUT: Record<Dir, Side> = { TB: 'bottom', BT: 'top', LR: 'right', RL: 'left' }
const IN: Record<Dir, Side> = { TB: 'top', BT: 'bottom', LR: 'left', RL: 'right' }

const centre = (s: Shape): { x: number; y: number } => ({ x: s.x + s.w / 2, y: s.y + s.h / 2 })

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

/** Work out a tidy of `page`. `selection` empty or null: the whole page.
 *  'auto' takes the way most connectors run, unless what is chosen is already
 *  tidy one of the four ways: then that way, and nothing moves (a tidy laid
 *  out wide can look sideways to that count, and a second press must not turn
 *  it round). */
export function planTidy(page: Page, selection: ReadonlySet<string> | null, want: Dir | 'auto' = 'auto'): TidyPlan {
  const first = planOnce(page, selection, want)
  if (want !== 'auto' || first.moves.length > SETTLE_MAX || still(page, first)) return first
  for (const d of ['TB', 'LR', 'BT', 'RL'] as const) {
    if (d === first.dir) continue
    const p = planOnce(page, selection, d)
    if (still(page, p)) return p
  }
  return first
}

/** A plan that moves and grows nothing. */
function still(page: Page, plan: TidyPlan): boolean {
  if (plan.grow.length) return false
  const by = new Map(page.shapes.map((s) => [s.id, s]))
  return plan.moves.every((m) => { const s = by.get(m.id); return !!s && isShape(s) && s.x === m.x && s.y === m.y })
}

function planOnce(page: Page, selection: ReadonlySet<string> | null, want: Dir | 'auto'): TidyPlan {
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
  // what is asked for: the selection, and what its frames hold (at any depth)
  let chosen: Set<string>
  if (!selection || !selection.size) chosen = new Set(shapes.map((s) => s.id))
  else {
    chosen = new Set(selection)
    const picked = frames.filter((f) => selection.has(f.id))
    for (const s of shapes) {
      for (let f = holder(s); f; f = holder(f)) if (picked.includes(f)) { chosen.add(s.id); break }
    }
  }
  const movable = shapes.filter((s) => chosen.has(s.id) && s.kind !== 'frame' && s.locked !== true)
  const groups = new Map<string, Shape[]>()
  const home = new Map<string, string>()
  for (const s of movable) {
    const key = holder(s)?.id ?? ''
    home.set(s.id, key)
    let g = groups.get(key)
    if (!g) groups.set(key, (g = []))
    g.push(s)
  }
  const edges = page.shapes.filter((e): e is Edge => isEdge(e) && !!e.from.el && !!e.to.el
    && home.has(e.from.el) && home.get(e.from.el) === home.get(e.to.el!))
  const dir: Dir = want === 'auto' ? dominantDir(movable, edges) : want
  const horiz = dir === 'LR' || dir === 'RL'
  const plan: TidyPlan = { dir, moves: [], grow: [], edges: [] }
  const labelled = edges.some((e) => !!e.text?.trim())

  // what stays put, and so what a tidied group must not land on: frames, and
  // every shape that is not being tidied. A frame's growth counts at once.
  const size = new Map<string, { w: number; h: number }>()
  const still = shapes.filter((s) => !home.has(s.id))
  const boxOf = (s: Shape): { x: number; y: number; w: number; h: number } => {
    const z = size.get(s.id)
    return z ? { x: s.x, y: s.y, w: z.w, h: z.h } : shapeBounds(s)
  }
  const depth = (key: string): number => { let d = 0; for (let f = frames.find((x) => x.id === key); f; f = holder(f)) d++; return d }
  // the deepest frames first, so a frame has grown before what is around it is placed
  const keys = [...groups.keys()].sort((a, b) => depth(b) - depth(a) || (a < b ? -1 : a > b ? 1 : 0))

  for (const key of keys) {
    const g = groups.get(key)!
    const boxes = new Map(g.map((s) => [s.id, shapeBounds(s)]))
    const mine = edges.filter((e) => home.get(e.from.el!) === key)
    const opts = { dir, gap: horiz ? 32 : 48, rankGap: (horiz ? 80 : 64) + (labelled ? 24 : 0), compGap: 64 }
    // The layout's tie-breaks are its node ids, so the ids say where shapes
    // stand: along the flow first (a cycle is broken where it is entered from
    // upstream), then across it, then by id. That alone would make a second
    // tidy reshuffle what the first placed, since the order it reads is the
    // one the first wrote. So the layout is run again on its own result until
    // a result comes round again (a fixed number of times at most), and of
    // the results that keep coming round the first in a fixed order is
    // taken: a tidy of a tidied group finds the same ones, and leaves it be.
    const lay1 = (at: (s: Shape) => { x: number; y: number }) => {
      const byId = (a: Shape, b: Shape): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      const along = (s: Shape): number => (horiz ? at(s).y : at(s).x)
      // the middle, as the flow runs: a layer's shapes share it (to the half
      // pixel), whatever their sizes
      const flow = (s: Shape): number => {
        const b = boxes.get(s.id)!, p = at(s)
        const c = horiz ? p.x + b.w / 2 : p.y + b.h / 2
        return dir === 'BT' || dir === 'RL' ? -c : c
      }
      // rows: what stands within a pixel of the one before it is one row
      const byFlow = g.slice().sort((a, b) => flow(a) - flow(b) || byId(a, b))
      const row = new Map<string, number>()
      byFlow.forEach((s, i) => row.set(s.id, i && flow(s) - flow(byFlow[i - 1]) <= 1 ? row.get(byFlow[i - 1].id)! : i))
      const order = g.slice().sort((a, b) => row.get(a.id)! - row.get(b.id)! || along(a) - along(b) || byId(a, b))
      const keyOf = new Map<string, string>()
      order.forEach((s, i) => keyOf.set(s.id, String(i).padStart(6, '0')))
      const idOf = new Map(order.map((s) => [keyOf.get(s.id)!, s]))
      const nodes: LNode[] = order.map((s) => ({ id: keyOf.get(s.id)!, w: boxes.get(s.id)!.w, h: boxes.get(s.id)!.h }))
      const links: LEdge[] = mine.map((e) => ({ from: keyOf.get(e.from.el!)!, to: keyOf.get(e.to.el!)! }))
      const lay = layered(nodes, links, opts)
      const posOf = (s: Shape): { x: number; y: number } => lay.pos.get(keyOf.get(s.id)!)!
      // in the group's own order, so two runs compare as text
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
    // the frames this group is inside may hold it; anything else in the way
    // moves the group down past it (a bounded number of times)
    const around = new Set<string>()
    for (let f = key ? frames.find((x) => x.id === key) : undefined; f; f = holder(f)) around.add(f.id)
    const blockers = still.filter((s) => !around.has(s.id)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    for (let tries = 0; tries < 200; tries++) {
      let below = -Infinity
      for (const s of blockers) {
        const b = boxOf(s)
        // a frame's title sits above it
        const top = s.kind === 'frame' ? b.y - 28 : b.y
        if (x0 < b.x + b.w + 16 && b.x < x0 + lay.w + 16 && y0 < b.y + b.h + 16 && top < y0 + lay.h + 16) below = Math.max(below, b.y + b.h)
      }
      if (below === -Infinity) break
      y0 = Math.round(below + 48)
    }
    let x1 = -Infinity, y1 = -Infinity
    for (const [k, p] of lay.pos) {
      const s = idOf.get(k)!
      const b = boxes.get(s.id)!
      // the turned box is laid out; the stored box shares its centre
      const x = Math.round((x0 + p.x + b.w / 2 - s.w / 2) * 100) / 100
      const y = Math.round((y0 + p.y + b.h / 2 - s.h / 2) * 100) / 100
      plan.moves.push({ id: s.id, x, y })
      x1 = Math.max(x1, x0 + p.x + b.w); y1 = Math.max(y1, y0 + p.y + b.h)
    }
    const f = key ? frames.find((s) => s.id === key) : undefined
    if (f) {
      const w = Math.max(f.w, Math.ceil(x1 + PAD - f.x)), h = Math.max(f.h, Math.ceil(y1 + PAD - f.y))
      if (w !== f.w || h !== f.h) { plan.grow.push({ id: f.id, w, h }); size.set(f.id, { w, h }) }
    }
    for (const e of mine) {
      const la = lay.layer.get(keyOf.get(e.from.el!)!)!, lb = lay.layer.get(keyOf.get(e.to.el!)!)!
      const end = (was: End, side: Side | undefined): End => {
        // where on the shape it was fixed goes, with the old place; anything
        // else on the end stays (a newer build's keys among it: format additivity)
        const n: End = { ...was, x: was.x ?? 0, y: was.y ?? 0 }
        delete n.side
        delete n.at
        if (side) n.side = side
        return n
      }
      const fwd = lb > la && e.from.el !== e.to.el
      plan.edges.push({ id: e.id, from: end(e.from, fwd ? OUT[dir] : undefined), to: end(e.to, fwd ? IN[dir] : undefined) })
    }
  }
  return plan
}

/** Apply a plan to the page it was made from. Returns how many shapes it placed. */
export function applyTidy(page: Page, plan: TidyPlan): number {
  const by = new Map(page.shapes.map((s) => [s.id, s]))
  for (const m of plan.moves) { const s = by.get(m.id); if (s && isShape(s)) { s.x = m.x; s.y = m.y } }
  for (const g of plan.grow) { const s = by.get(g.id); if (s && isShape(s)) { s.w = g.w; s.h = g.h } }
  for (const e of plan.edges) {
    const it = by.get(e.id)
    if (!it || !isEdge(it)) continue
    it.from = e.from
    it.to = e.to
    delete it.pts
  }
  return plan.moves.length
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
