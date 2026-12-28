// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Mind maps: Tab makes a child, Enter a sibling, and the map lays itself out.
//
// WHAT A MIND MAP IS, in the file: shapes marked `mind: true` (topics), and
// the connectors glued at both ends to two topics (branches, parent → child).
// Nothing else is stored: which topic is the root, the tree, its direction and
// every position are read from the page each time. The marker is one flat key
// (model.ts rule 2), so an older build keeps it and draws a topic as the
// rounded rectangle it is; a copy, a paste and a duplicate carry it.
//
// THE MARKER IS WHAT CHANGES THE KEYS. Tab and Enter do mind-map things only
// on a topic (mindmap-ui.ts): on every other shape Tab still walks the shapes
// and Enter still edits the label, so a flowchart stays walkable by keyboard.
//
// LAYOUT. After a topic is added, the map it is in is laid out again
// (`tree` in layout.ts), the root staying where it is, when the map is a
// tree (one root, each topic one parent, no loop) and none of its topics is
// locked. Otherwise only the new topic is placed, on free paper beside its
// parent, and nothing else moves. Siblings keep the order they stand in, so a
// second layout moves nothing.
//
// Pure: functions over a page, run inside one store.change by the caller (one
// undo step, the layout included) and directly by scripts/test-draw-mindmap.ts.

import { isEdge, isShape, shapeBounds, type Edge, type Page, type Shape, type Side } from './model.ts'
import { tree, type Dir, type LEdge, type TNode } from './layout.ts'
import { freeSpot } from './tidy.ts'
import { KINDS, lookOf, textBoxOf } from './kinds.ts'
import { LINE_HEIGHT, wrapLines, type Measure } from './svg.ts'

/** The key that makes a shape a topic. */
export const MIND = 'mind'

export const isTopic = (it: unknown): it is Shape =>
  !!it && typeof it === 'object' && (it as Shape).kind !== 'edge' && (it as Shape).kind !== 'frame'
  && (it as Record<string, unknown>)[MIND] === true

/** Between neighbouring topics, and between a parent's column and its children's. */
export const GAP = 16
export const RANK_GAP = 64

/** The root's colour, then one per main branch, in turn: the sticky colours. */
const ROOT_FILL = '#FFE08A'
const BRANCH_FILLS = ['#B5D8FF', '#BFE8B2', '#FFC2D9', '#FFCF9E', '#D9C7FF']
const ROOT_SIZE = { w: 176, h: 64 }
const TOPIC_SIZE = { w: 128, h: 40 }
/** A topic grows to hold its label on one line up to this wide, then wraps. */
const MAX_W = 320

const OUT: Record<Dir, Side> = { LR: 'right', RL: 'left', TB: 'bottom', BT: 'top' }
const IN: Record<Dir, Side> = { LR: 'left', RL: 'right', TB: 'top', BT: 'bottom' }

export interface MindMap {
  /** the topic nothing leads into; with no single one, the one asked about */
  root: string
  /** every topic joined to the one asked about, in page order */
  topics: Shape[]
  /** the branches among them, in page order */
  edges: Edge[]
  /** each topic's parent: the first branch into it, in page order */
  parent: Map<string, string>
  /** one root, one parent each, no loop: the map can be laid out */
  isTree: boolean
  /** none of its topics is locked */
  free: boolean
  dir: Dir
}

const centre = (s: Shape): { x: number; y: number } => ({ x: s.x + s.w / 2, y: s.y + s.h / 2 })

/** A branch: a connector glued at both ends to two different topics. */
function branches(page: Page): Edge[] {
  const topic = new Set(page.shapes.filter(isTopic).map((s) => s.id))
  return page.shapes.filter((e): e is Edge => isEdge(e) && !!e.from.el && !!e.to.el && e.from.el !== e.to.el
    && topic.has(e.from.el) && topic.has(e.to.el))
}

/** The mind map a topic is in, or null for a shape that is not a topic. */
export function mapOf(page: Page, id: string): MindMap | null {
  const by = new Map(page.shapes.filter(isTopic).map((s) => [s.id, s]))
  if (!by.has(id)) return null
  const all = branches(page)
  const near = new Map<string, Edge[]>()
  for (const e of all) for (const k of [e.from.el!, e.to.el!]) { let l = near.get(k); if (!l) near.set(k, (l = [])); l.push(e) }
  const seen = new Set([id])
  const todo = [id]
  while (todo.length) {
    const v = todo.pop()!
    for (const e of near.get(v) ?? []) for (const k of [e.from.el!, e.to.el!]) if (!seen.has(k)) { seen.add(k); todo.push(k) }
  }
  const topics = page.shapes.filter((s): s is Shape => seen.has(s.id) && by.has(s.id))
  const edges = all.filter((e) => seen.has(e.from.el!))
  const parent = new Map<string, string>()
  let twice = false
  for (const e of edges) { if (parent.has(e.to.el!)) twice = true; else parent.set(e.to.el!, e.from.el!) }
  const roots = topics.filter((s) => !parent.has(s.id))
  // a loop is a component with as many branches as topics, or more
  const isTree = !twice && roots.length === 1 && edges.length === topics.length - 1
  let root = roots.length === 1 ? roots[0].id : id
  if (!isTree && roots.length !== 1) {
    // no single root: walk up from the topic asked about, stopping on a loop
    const up = new Set<string>()
    while (parent.has(root) && !up.has(root)) { up.add(root); root = parent.get(root)! }
  }
  const free = topics.every((s) => s.locked !== true)
  return { root, topics, edges, parent, isTree, free, dir: dirOf(by.get(root)!, edges, by) }
}

/** The way a map grows: where its root's children stand, most of them; a
 *  root with none grows to the right. */
function dirOf(root: Shape, edges: readonly Edge[], by: ReadonlyMap<string, Shape>): Dir {
  let sx = 0, sy = 0, ax = 0, ay = 0
  const c0 = centre(root)
  for (const e of edges) {
    if (e.from.el !== root.id) continue
    const c = by.get(e.to.el!)
    if (!c) continue
    const dx = centre(c).x - c0.x, dy = centre(c).y - c0.y
    sx += dx; sy += dy; ax += Math.abs(dx); ay += Math.abs(dy)
  }
  if (!ax && !ay) return 'LR'
  if (ax >= ay) return sx < 0 ? 'RL' : 'LR'
  return sy < 0 ? 'BT' : 'TB'
}

/** Where a topic stands across the flow: what orders it among its siblings. */
const across = (s: Shape, dir: Dir): number => (dir === 'LR' || dir === 'RL' ? centre(s).y : centre(s).x)

/**
 * Lay out the map `id` is in, its root staying put: when it is a tree and
 * nothing in it is locked. Branches are pinned to the sides that face each
 * other and lose their waypoints. Returns how many topics moved, or -1 when
 * the map could not be laid out (and nothing changed).
 */
export function layoutMap(page: Page, id: string): number {
  const m = mapOf(page, id)
  if (!m || !m.isTree || !m.free) return -1
  const by = new Map(m.topics.map((s) => [s.id, s]))
  // laid out by the box each topic covers on the page: a turned topic takes
  // the room it is drawn in, not the room it would take upright
  const box = new Map(m.topics.map((s) => [s.id, shapeBounds(s)]))
  const nodes: TNode[] = m.topics.map((s) => ({ id: s.id, w: Math.ceil(box.get(s.id)!.w), h: Math.ceil(box.get(s.id)!.h), at: across(s, m.dir) }))
  const links: LEdge[] = m.edges.map((e) => ({ from: e.from.el!, to: e.to.el! }))
  const lay = tree(m.root, nodes, links, { dir: m.dir, gap: GAP, rankGap: RANK_GAP })
  let moved = 0
  const rb = box.get(m.root)!
  const x0 = Math.round(rb.x), y0 = Math.round(rb.y)
  for (const [k, p] of lay.pos) {
    const s = by.get(k)!, b = box.get(k)!
    // the box goes to (x0 + p.x, y0 + p.y); the shape keeps its place in it
    const x = Math.round(x0 + p.x + s.x - b.x), y = Math.round(y0 + p.y + s.y - b.y)
    if (s.x !== x || s.y !== y) { s.x = x; s.y = y; moved++ }
  }
  for (const e of m.edges) {
    const f = by.get(e.from.el!)!, t = by.get(e.to.el!)!
    pin(e, 'from', f, OUT[m.dir])
    pin(e, 'to', t, IN[m.dir])
    delete e.pts
  }
  return moved
}

/** Glue an end to the middle of a side, keeping where it falls back to (and
 *  any key this build does not know) up to date. */
function pin(e: Edge, which: 'from' | 'to', s: Shape, side: Side): void {
  const p = sideMid(s, side)
  const was = e[which]
  if (was.side === side && was.at === undefined && was.x === p.x && was.y === p.y) return
  const n = { ...was, el: s.id, side, x: p.x, y: p.y }
  delete n.at
  e[which] = n
}

function sideMid(s: Shape, side: Side): { x: number; y: number } {
  const c = centre(s)
  const p = side === 'left' ? { x: s.x, y: c.y } : side === 'right' ? { x: s.x + s.w, y: c.y }
    : side === 'top' ? { x: c.x, y: s.y } : { x: c.x, y: s.y + s.h }
  return { x: Math.round(p.x), y: Math.round(p.y) }
}

/** A new root topic centred near (cx, cy), on free paper. Not added. */
export function newRoot(page: Page, id: string, cx: number, cy: number): Shape {
  const taken = page.shapes.filter(isShape).map(shapeBounds)
  const at = freeSpot(taken, ROOT_SIZE.w, ROOT_SIZE.h, cx, cy)
  return { id, kind: 'round', x: at.x, y: at.y, w: ROOT_SIZE.w, h: ROOT_SIZE.h, fill: ROOT_FILL, size: 18, bold: true, [MIND]: true }
}

export interface Added {
  /** the new topic */
  id: string
  /** the branch to it */
  edge: string
  /** how many other topics the layout moved; -1 when the map was not laid out */
  moved: number
}

/**
 * Add a child topic under `parentId` (made a topic, the root of a new map, if
 * it was not one), joined by a branch, and lay the map out. Mutates `page`;
 * null when `parentId` is not a shape that can hold one (a frame, a locked or
 * missing shape).
 */
export function addChild(page: Page, parentId: string, ids: { topic: string; edge: string }): Added | null {
  const p = page.shapes.find((s) => s.id === parentId)
  if (!p || !isShape(p) || p.kind === 'frame' || p.locked === true) return null
  if (!isTopic(p)) (p as Record<string, unknown>)[MIND] = true
  const m = mapOf(page, p.id)!
  const kids = m.edges.filter((e) => e.from.el === p.id).map((e) => m.topics.find((s) => s.id === e.to.el)!)
  // after the last child, as the map runs
  const at = kids.length ? Math.max(...kids.map((k) => across(k, m.dir))) + 1 : across(p, m.dir)
  return add(page, p, m, at, ids)
}

/**
 * Add a topic after `refId` under the same parent; under a root (which has no
 * parent) it is a child of the root. Mutates `page`; null as for addChild.
 */
export function addSibling(page: Page, refId: string, ids: { topic: string; edge: string }): Added | null {
  const r = page.shapes.find((s) => s.id === refId)
  if (!r || !isTopic(r)) return addChild(page, refId, ids)
  const m = mapOf(page, r.id)!
  const pid = m.parent.get(r.id)
  const p = pid ? m.topics.find((s) => s.id === pid) : undefined
  if (!p || p.locked === true) return addChild(page, refId, ids)
  // just after the one it is a sibling of: between it and the next
  return add(page, p, m, across(r, m.dir) + 0.25, ids)
}

/** Whether a new topic may take its parent's kind: one this build draws,
 *  and not free text, which the canvas removes when its label is left empty
 *  (a new topic's is), leaving its branch hanging. A kind from a newer build
 *  may need keys a new topic would not have, so it is not copied either. */
const inherits = (kind: string): boolean => kind !== 'text' && kind !== 'frame' && Object.hasOwn(KINDS, kind)

function add(page: Page, p: Shape, m: MindMap, at: number, ids: { topic: string; edge: string }): Added {
  const isRoot = !m.parent.has(p.id)
  const siblings = m.edges.filter((e) => e.from.el === p.id).length
  const s: Shape = isRoot
    ? { id: ids.topic, kind: 'round', x: 0, y: 0, w: TOPIC_SIZE.w, h: TOPIC_SIZE.h, fill: BRANCH_FILLS[siblings % BRANCH_FILLS.length], [MIND]: true }
    : { id: ids.topic, kind: inherits(p.kind) ? p.kind : 'round', x: 0, y: 0, w: TOPIC_SIZE.w, h: TOPIC_SIZE.h, [MIND]: true }
  if (!isRoot) for (const k of ['fill', 'stroke', 'sw', 'dash', 'color'] as const) if (p[k] !== undefined) (s as Record<string, unknown>)[k] = p[k]
  // first where it will roughly go: past its parent, at `at` across the flow
  const horiz = m.dir === 'LR' || m.dir === 'RL'
  const ahead = m.dir === 'LR' ? p.x + p.w + RANK_GAP : m.dir === 'RL' ? p.x - RANK_GAP - s.w
    : m.dir === 'TB' ? p.y + p.h + RANK_GAP : p.y - RANK_GAP - s.h
  if (horiz) { s.x = Math.round(ahead); s.y = at - s.h / 2 } else { s.y = Math.round(ahead); s.x = at - s.w / 2 }
  const e: Edge = {
    id: ids.edge, kind: 'edge', route: 'curve', end: 'none',
    from: { el: p.id, side: OUT[m.dir], ...sideMid(p, OUT[m.dir]) },
    to: { el: s.id, side: IN[m.dir], x: 0, y: 0 },
  }
  page.shapes.push(s, e)
  const was = new Map(m.topics.map((t) => [t.id, `${t.x},${t.y}`]))
  let moved = layoutMap(page, s.id)
  if (moved < 0) {
    // not a tree, or something in it is locked: the new topic finds room by
    // its parent, and nothing else moves
    const taken = page.shapes.filter((x) => isShape(x) && x !== s).map((x) => shapeBounds(x as Shape))
    const c = horiz ? { x: s.x + s.w / 2, y: at } : { x: at, y: s.y + s.h / 2 }
    const spot = freeSpot(taken, s.w, s.h, c.x, c.y, 8, GAP)
    s.x = spot.x; s.y = spot.y
  } else moved = m.topics.filter((t) => was.get(t.id) !== `${t.x},${t.y}`).length
  e.to = { el: s.id, side: IN[m.dir], ...sideMid(s, IN[m.dir]) }
  return { id: s.id, edge: e.id, moved }
}

/** The parent of a topic, if it has one. */
export function parentOf(page: Page, id: string): string | undefined {
  return mapOf(page, id)?.parent.get(id)
}

/**
 * Size a topic to its label: as wide as its longest line (up to MAX_W, then
 * wrapped), as tall as its lines, never smaller than a new topic of its rank;
 * then, if its size changed, lay its map out again. What the label editor
 * calls when a label is committed, inside the same change. A label that
 * keeps the topic's size moves nothing: a map the user arranged by hand is
 * not put back by retyping a word. Returns whether anything changed; a
 * shape that is not a topic, or a locked one, is left alone.
 */
export function fitTopic(page: Page, id: string, measure: Measure): boolean {
  const s = page.shapes.find((x) => x.id === id)
  if (!s || !isTopic(s) || s.locked === true) return false
  const m = mapOf(page, id)!
  const look = lookOf(s)
  // a topic with a root's large label keeps a root's size
  const min = look.size >= 18 ? ROOT_SIZE : TOPIC_SIZE
  const text = typeof s.text === 'string' ? s.text : ''
  // what the shape keeps around its label box, and some room to breathe
  const tb = textBoxOf(s)
  const insetW = Math.max(0, s.w - tb.w), insetH = Math.max(0, s.h - tb.h)
  let widest = 0
  for (const line of text.split('\n')) widest = Math.max(widest, measure(line, look.size, look.bold))
  const w = Math.max(min.w, Math.min(MAX_W, Math.ceil((widest + insetW + 16) / 8) * 8))
  const lines = Math.max(1, wrapLines(text, w - insetW, look.size, look.bold, measure).length)
  const h = Math.max(min.h, Math.ceil((lines * look.size * LINE_HEIGHT + insetH + 8) / 8) * 8)
  let changed = false
  if (w !== s.w || h !== s.h) {
    // grow about the middle across the flow; the layout places it after
    if (m.dir === 'LR' || m.dir === 'RL') s.y = Math.round(s.y + s.h / 2 - h / 2)
    else s.x = Math.round(s.x + s.w / 2 - w / 2)
    if (m.dir === 'RL') s.x = Math.round(s.x + s.w - w)
    if (m.dir === 'BT') s.y = Math.round(s.y + s.h - h)
    s.w = w
    s.h = h
    changed = true
  }
  if (changed) layoutMap(page, id)
  return changed
}
