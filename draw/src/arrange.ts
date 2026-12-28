// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Arrange: align, distribute, arrange in a grid, match sizes, and groups. Pure functions
// over a page and a selection, like model.ts's actions: the store runs each
// inside one change (one undo step), the rig runs them directly, and the
// commands (commands.ts) are how the app reaches them.
//
// WHAT MOVES. Shapes move; connectors follow (their ends are glued, or ride
// along when both ends do, through moveItems). A frame carries what it holds,
// as a drag does. A locked item never moves and never changes size, but its
// box still counts where things are lined up against: "align left" with a
// locked shape in the selection lines the rest up with it.
//
// UNITS. A group in the selection is one rigid unit, measured by the union of
// its members and moved as one. A selection that is ONE group is the
// exception: there is nothing to line it up with, so its members are the
// units, and a click on a group (which selects all of it) followed by Align
// left lines up what is in it. A single shape (or a selection that is one
// unit) lines up with the frame it sits in, if any; otherwise nothing moves.
//
// Turned shapes are measured by their turned bounds (shapeBounds), so a
// turned box lines up by what is seen, not by its stored corner.
//
// GROUPS ARE A FLAT STRING. `group` on each member names its group; members
// are COMPUTED (every item on the page with the same string), never stored as
// a list, for the reason frames are computed: a stored list would make
// leaving a group a move between two lists, which a merge sees as delete plus
// insert. Grouping writes a fresh string on every item it takes, so
// regrouping overwrites; there are no nested groups. Ungrouping removes the
// key. A build that does not know `group` keeps it through load and save
// (model.ts rule: unknown keys are kept).

import {
  boxInside, frameMembers, isShape, itemOf, moveItems, shapeBounds, unionBox,
  type Box, type Item, type Page, type Shape,
} from './model.ts'

export type AlignHow = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'
export type Axis = 'x' | 'y'
export type Match = 'width' | 'height' | 'size'

/** The gap arrangeGrid leaves between cells, px: three grid steps. */
export const GRID_GAP = 24

const groupOf = (it: Item | undefined): string | undefined => (typeof it?.group === 'string' && it.group ? it.group : undefined)

/** Every item of `id`'s group, in page order; just `id` when it has none. */
export function groupMembers(page: Page, id: string): string[] {
  const g = groupOf(itemOf(page, id))
  if (!g) return [id]
  return page.shapes.filter((s) => s.group === g).map((s) => s.id)
}

/** `ids` and every member of a group any of them is in. `skipLocked` leaves
 *  out a locked member that was not already in `ids` (what a marquee takes). */
export function expandGroups(page: Page, ids: Iterable<string>, skipLocked = false): Set<string> {
  const out = new Set(ids)
  const groups = new Set<string>()
  for (const id of out) { const g = groupOf(itemOf(page, id)); if (g) groups.add(g) }
  if (!groups.size) return out
  for (const s of page.shapes) if (groups.has(groupOf(s) ?? '') && !(skipLocked && s.locked && !out.has(s.id))) out.add(s.id)
  return out
}

/** The one group the whole of `ids` is, or undefined. */
export function wholeGroup(page: Page, ids: ReadonlySet<string>): string | undefined {
  if (ids.size < 2) return undefined
  let g: string | undefined
  for (const id of ids) {
    const x = groupOf(itemOf(page, id))
    if (!x || (g && x !== g)) return undefined
    g = x
  }
  return g && page.shapes.every((s) => s.group !== g || ids.has(s.id)) ? g : undefined
}

interface Unit {
  /** what moves with it: its shapes, its connectors */
  ids: Set<string>
  shapes: Shape[]
  box: Box
  locked: boolean
  /** for a stable order when boxes tie */
  first: number
}

/** The selection as the things that move: groups whole, other shapes alone.
 *  Connectors are not units; one in a group moves with the group. */
export function unitsOf(page: Page, ids: ReadonlySet<string>): Unit[] {
  const one = wholeGroup(page, ids)
  const byKey = new Map<string, Unit>()
  page.shapes.forEach((it, i) => {
    if (!ids.has(it.id)) return
    const g = one ? undefined : groupOf(it)
    const key = g ? `g:${g}` : `i:${it.id}`
    let u = byKey.get(key)
    if (!u) byKey.set(key, (u = { ids: new Set(), shapes: [], box: { x: 0, y: 0, w: 0, h: 0 }, locked: false, first: i }))
    u.ids.add(it.id)
    if (isShape(it)) { u.shapes.push(it); if (it.locked) u.locked = true }
  })
  const out: Unit[] = []
  for (const u of byKey.values()) {
    if (!u.shapes.length) continue
    u.box = unionBox(u.shapes.map(shapeBounds))!
    out.push(u)
  }
  return out
}

/** Move a unit by (dx, dy), with what its frames hold. `taken` is every id
 *  some unit moves itself, so a framed shape that is also selected is not
 *  carried twice. */
function shift(page: Page, u: Unit, dx: number, dy: number, taken: ReadonlySet<string>): boolean {
  if (u.locked || (!dx && !dy)) return false
  const ids = new Set(u.ids)
  for (const s of u.shapes) {
    if (s.kind !== 'frame') continue
    for (const m of frameMembers(page, s)) if (!m.locked && !taken.has(m.id)) ids.add(m.id)
  }
  moveItems(page, ids, dx, dy)
  return true
}

/** The innermost frame a unit sits in (its centre inside; a frame wholly
 *  inside), or null. */
function frameOf(page: Page, u: Unit): Shape | null {
  let best: Shape | null = null
  for (const f of page.shapes) {
    if (!isShape(f) || f.kind !== 'frame' || u.ids.has(f.id)) continue
    const inside = u.shapes.every((s) => frameMembers(page, f).some((m) => m.id === s.id))
    if (inside && (!best || boxInside(f, best))) best = f
  }
  return best
}

/**
 * Line the selection up along one side or middle of its bounds (locked
 * items' bounds included). One unit lines up in its frame; with no frame,
 * nothing moves. True when anything moved.
 */
export function align(page: Page, ids: ReadonlySet<string>, how: AlignHow): boolean {
  const units = unitsOf(page, ids)
  if (!units.length) return false
  let ref: Box | null
  if (units.length === 1) {
    const f = frameOf(page, units[0])
    ref = f ? { x: f.x, y: f.y, w: f.w, h: f.h } : null
  } else ref = unionBox(units.map((u) => u.box))
  if (!ref) return false
  const taken = new Set(units.flatMap((u) => [...u.ids]))
  let moved = false
  for (const u of units) {
    const b = u.box
    const dx = how === 'left' ? ref.x - b.x : how === 'right' ? ref.x + ref.w - (b.x + b.w) : how === 'center' ? ref.x + ref.w / 2 - (b.x + b.w / 2) : 0
    const dy = how === 'top' ? ref.y - b.y : how === 'bottom' ? ref.y + ref.h - (b.y + b.h) : how === 'middle' ? ref.y + ref.h / 2 - (b.y + b.h / 2) : 0
    moved = shift(page, u, dx, dy, taken) || moved
  }
  return moved
}

/** Can `align` do anything: two units, or one in a frame. */
export function canAlign(page: Page, ids: ReadonlySet<string>): boolean {
  const units = unitsOf(page, ids)
  if (units.length > 1) return units.some((u) => !u.locked)
  return units.length === 1 && !units[0].locked && !!frameOf(page, units[0])
}

const movable = (page: Page, ids: ReadonlySet<string>): Unit[] => unitsOf(page, ids).filter((u) => !u.locked)

/**
 * Equal gaps along an axis. The first and the last stay where they are; the
 * ones between are spaced so every gap is the same. Order is by where each
 * starts, then its middle, then page order. Locked units are left out: they
 * stay put and are not counted. Needs three.
 */
export function distribute(page: Page, ids: ReadonlySet<string>, axis: Axis): boolean {
  const units = movable(page, ids)
  if (units.length < 3) return false
  const at = (b: Box): number => (axis === 'x' ? b.x : b.y)
  const len = (b: Box): number => (axis === 'x' ? b.w : b.h)
  units.sort((a, b) => at(a.box) - at(b.box) || (at(a.box) + len(a.box) / 2) - (at(b.box) + len(b.box) / 2) || a.first - b.first)
  const first = units[0].box, last = units[units.length - 1].box
  const span = at(last) + len(last) - at(first)
  const sum = units.reduce((n, u) => n + len(u.box), 0)
  const gap = (span - sum) / (units.length - 1)
  const taken = new Set(units.flatMap((u) => [...u.ids]))
  let pos = at(first)
  let moved = false
  for (const u of units) {
    const d = pos - at(u.box)
    moved = shift(page, u, axis === 'x' ? d : 0, axis === 'y' ? d : 0, taken) || moved
    pos += len(u.box) + gap
  }
  return moved
}

export const canDistribute = (page: Page, ids: ReadonlySet<string>): boolean => movable(page, ids).length >= 3

/**
 * Arrange in a grid: as many columns as the square root of the count, rounded
 * up; every cell as large as the largest unit, GRID_GAP apart; each unit
 * centred in its cell; the grid starts at the selection's top left. Units are
 * taken in reading order (rows of 40 px, then left to right). Locked units
 * stay where they are and take no cell.
 */
export function arrangeGrid(page: Page, ids: ReadonlySet<string>, gap = GRID_GAP): boolean {
  const units = movable(page, ids)
  if (units.length < 2) return false
  units.sort((a, b) => Math.round(a.box.y / 40) - Math.round(b.box.y / 40) || a.box.x - b.box.x || a.box.y - b.box.y || a.first - b.first)
  const all = unionBox(units.map((u) => u.box))!
  const cols = Math.ceil(Math.sqrt(units.length))
  const cw = Math.max(...units.map((u) => u.box.w))
  const ch = Math.max(...units.map((u) => u.box.h))
  const taken = new Set(units.flatMap((u) => [...u.ids]))
  let moved = false
  units.forEach((u, i) => {
    const cx = all.x + (i % cols) * (cw + gap) + cw / 2
    const cy = all.y + Math.floor(i / cols) * (ch + gap) + ch / 2
    moved = shift(page, u, cx - (u.box.x + u.box.w / 2), cy - (u.box.y + u.box.h / 2), taken) || moved
  })
  return moved
}

export const canArrangeGrid = (page: Page, ids: ReadonlySet<string>): boolean => movable(page, ids).length >= 2

const selShapes = (page: Page, ids: ReadonlySet<string>): Shape[] => page.shapes.filter((s): s is Shape => isShape(s) && ids.has(s.id))

/**
 * Give every selected shape the width, the height or both of the largest
 * selected one (locked ones count, and are not changed). A shape's own sides
 * are sized, not its turned bounds. An upright shape keeps its top left
 * corner; a turned one keeps its middle, as it would be seen to.
 */
export function matchSize(page: Page, ids: ReadonlySet<string>, what: Match): boolean {
  const shapes = selShapes(page, ids)
  if (shapes.length < 2) return false
  const w = Math.max(...shapes.map((s) => s.w))
  const h = Math.max(...shapes.map((s) => s.h))
  let changed = false
  for (const s of shapes) {
    if (s.locked) continue
    const nw = what === 'height' ? s.w : w
    const nh = what === 'width' ? s.h : h
    if (nw === s.w && nh === s.h) continue
    if (s.rot) { s.x = round(s.x + (s.w - nw) / 2); s.y = round(s.y + (s.h - nh) / 2) }
    s.w = nw
    s.h = nh
    changed = true
  }
  return changed
}

export const canMatch = (page: Page, ids: ReadonlySet<string>): boolean => {
  const shapes = selShapes(page, ids)
  return shapes.length >= 2 && shapes.some((s) => !s.locked)
}

const round = (v: number): number => Math.round(v * 100) / 100

/** Make `ids` one group named `gid` (overwriting any group they were in).
 *  Returns the ids grouped, in page order. */
export function group(page: Page, ids: ReadonlySet<string>, gid: string): string[] {
  const out: string[] = []
  for (const it of page.shapes) if (ids.has(it.id)) { it.group = gid; out.push(it.id) }
  return out
}

/** Every group any of `ids` is in is undone, whole. True when any was. */
export function ungroup(page: Page, ids: ReadonlySet<string>): boolean {
  const groups = new Set<string>()
  for (const id of ids) { const g = groupOf(itemOf(page, id)); if (g) groups.add(g) }
  if (!groups.size) return false
  for (const it of page.shapes) if (groups.has(groupOf(it) ?? '')) delete it.group
  return true
}

/** Can `ids` be grouped: two items or more, not already exactly one group. */
export const canGroup = (page: Page, ids: ReadonlySet<string>): boolean => ids.size >= 2 && !wholeGroup(page, ids)
export const canUngroup = (page: Page, ids: ReadonlySet<string>): boolean => [...ids].some((id) => !!groupOf(itemOf(page, id)))
