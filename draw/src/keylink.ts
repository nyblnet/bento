// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Connecting by keyboard, and hearing what is connected: the pure half.
//
// The canvas (canvas.ts) owns the mode: Shift+C on a selected shape starts
// "connect from here", Tab and the arrow keys move a connect cursor between
// the shapes it could go to, Enter makes the connector and Escape gives up.
// `I` says what the selection is connected to. Everything here is a function
// of the page alone, so the rig (scripts/test-draw-keylink.ts) can hold it
// still:
//
//   - THE ORDER IS DETERMINISTIC. Two readers of one drawing walk its shapes
//     in the same order: by tier, then by distance, then by id. Nothing here
//     reads the DOM, the camera or the clock.
//   - A TARGET IS WHAT A POINTER COULD GLUE TO. Every shape but free text
//     (the pointer never glues to text either) and never the source itself.
//   - FIRST WHAT YOU PROBABLY MEAN. Shapes not yet joined to the source come
//     first, then those already joined, and frames last: a frame usually
//     holds the source, so by distance alone it would be the first offer.
//
// Nothing here writes the drawing: the connector itself is made in canvas.ts
// exactly as a pointer makes one (glued at both ends, elbow, one undo step).

import { isEdge, isShape, shapeOf, type Edge, type Page, type Shape } from './model.ts'
import { kindOf } from './kinds.ts'
import { t } from './i18n.ts'

/** The four ways an arrow key moves the connect cursor. */
export type Way = 'left' | 'right' | 'up' | 'down'

export const wayOfKey = (key: string): Way | null =>
  key === 'ArrowLeft' ? 'left' : key === 'ArrowRight' ? 'right' : key === 'ArrowUp' ? 'up' : key === 'ArrowDown' ? 'down' : null

/** Can a connector be glued to `s` by keyboard? What a pointer can glue to. */
export const linkable = (s: Shape): boolean => s.kind !== 'text'

/** A shape's middle: also the middle of a turned one, which turns about it. */
const mid = (s: Shape): { x: number; y: number } => ({ x: s.x + s.w / 2, y: s.y + s.h / 2 })
/** Distances are compared at a thousandth of a pixel, so float noise never
 *  decides an order that ids should. */
const milli = (v: number): number => Math.round(v * 1000) / 1000
const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** The ids of every shape already joined to `id` by a connector, either way. */
export function joinedTo(page: Page, id: string): Set<string> {
  const out = new Set<string>()
  for (const e of page.shapes) {
    if (!isEdge(e)) continue
    if (e.from.el === id && e.to.el) out.add(e.to.el)
    if (e.to.el === id && e.from.el) out.add(e.from.el)
  }
  out.delete(id)
  return out
}

/** 0 for a shape not yet joined, 1 for one already joined, 2 for a frame. */
const tierOf = (s: Shape, joined: ReadonlySet<string>): number => (s.kind === 'frame' ? 2 : joined.has(s.id) ? 1 : 0)

/**
 * The shapes a connector from `fromId` could go to, in the order Tab offers
 * them: not yet joined before already joined, frames last; within a tier the
 * nearest middle first; a tie by id. Empty when `fromId` is not a shape.
 */
export function linkTargets(page: Page, fromId: string): Shape[] {
  const src = shapeOf(page, fromId)
  if (!src) return []
  const joined = joinedTo(page, fromId)
  const o = mid(src)
  return page.shapes
    .filter((s): s is Shape => isShape(s) && s.id !== fromId && linkable(s))
    .map((s) => { const c = mid(s); return { s, tier: tierOf(s, joined), d: milli(Math.hypot(c.x - o.x, c.y - o.y)) } })
    .sort((a, b) => a.tier - b.tier || a.d - b.d || byId(a.s.id, b.s.id))
    .map((x) => x.s)
}

/**
 * The candidate an arrow press moves the cursor to from `at`: the nearest
 * whose middle lies that way, where a step across the arrow costs twice a
 * step along it (so Right prefers the shape level with you over a nearer one
 * far below). Frames only when no other shape lies that way. Ties by id.
 * Null when nothing lies that way: the cursor stays.
 */
export function stepTarget(cands: readonly Shape[], at: Shape, way: Way): Shape | null {
  const o = mid(at)
  let best: Shape | null = null
  let bestKey: [number, number] = [Infinity, Infinity]
  for (const s of cands) {
    if (s.id === at.id) continue
    const c = mid(s)
    const dx = c.x - o.x, dy = c.y - o.y
    const along = way === 'right' ? dx : way === 'left' ? -dx : way === 'down' ? dy : -dy
    const across = way === 'right' || way === 'left' ? Math.abs(dy) : Math.abs(dx)
    // a middle level with this one, or behind it, is not "that way"
    if (along < 0.5) continue
    const key: [number, number] = [s.kind === 'frame' ? 1 : 0, milli(along + across * 2)]
    if (key[0] < bestKey[0] || (key[0] === bestKey[0] && (key[1] < bestKey[1] || (key[1] === bestKey[1] && best && byId(s.id, best.id) < 0)))) {
      best = s
      bestKey = key
    }
  }
  return best
}

/** The connectors that arrive at `id` (ins) and leave it (outs), in page
 *  order. A connector from a shape to itself is in both. */
export function linksOf(page: Page, id: string): { ins: Edge[]; outs: Edge[] } {
  const ins: Edge[] = [], outs: Edge[] = []
  for (const e of page.shapes) {
    if (!isEdge(e)) continue
    if (e.to.el === id) ins.push(e)
    if (e.from.el === id) outs.push(e)
  }
  return { ins, outs }
}

// ───────────────────────────────────────────────────────────── the words
// What is said aloud. Every word goes through t(); a label from the drawing is
// plain text and is only ever put into textContent by the caller.

/** How a shape is named aloud: its label on one line, else its kind. */
export function nameOf(s: Shape | undefined): string {
  if (!s) return t('a free point')
  return s.text?.trim().replace(/\s+/g, ' ') || t(kindOf(s.kind).name)
}

/** A shape's name and kind: "Charge card, Process". */
export const nameAndKind = (s: Shape): string => `${nameOf(s)}, ${t(kindOf(s.kind).name)}`

const label = (e: Edge): string => e.text?.trim().replace(/\s+/g, ' ') ?? ''
/** A list said aloud stops after this many names. */
const LIST_MAX = 12
const list = (names: string[]): string => names.length > LIST_MAX
  ? `${names.slice(0, LIST_MAX).join(', ')}, ${t('and {n} more', { n: String(names.length - LIST_MAX) })}`
  : names.join(', ')

/** The far ends of `edges` as names, each with its connector's label:
 *  "In stock? (yes)". */
function ends(page: Page, edges: Edge[], far: 'from' | 'to'): string[] {
  return edges.map((e) => { const l = label(e); return nameOf(shapeOf(page, e[far].el)) + (l ? ` (${l})` : '') })
}

/** "Charge card: 2 in, from In stock? (yes), Start; 1 out, to Send receipt". */
export function describeLinks(page: Page, s: Shape): string {
  const { ins, outs } = linksOf(page, s.id)
  const name = nameOf(s)
  if (!ins.length && !outs.length) return t('{name}: no connections', { name })
  const parts: string[] = []
  if (ins.length) parts.push(t('{n} in, from {list}', { n: String(ins.length), list: list(ends(page, ins, 'from')) }))
  if (outs.length) parts.push(t('{n} out, to {list}', { n: String(outs.length), list: list(ends(page, outs, 'to')) }))
  return `${name}: ${parts.join('; ')}`
}

/** "Connector from In stock? to Charge card, label: yes". */
export function describeEdge(page: Page, e: Edge): string {
  const base = t('Connector from {a} to {b}', { a: nameOf(shapeOf(page, e.from.el)), b: nameOf(shapeOf(page, e.to.el)) })
  const l = label(e)
  return l ? `${base}, ${t('label: {text}', { text: l })}` : base
}

/** For the outline: what a shape is connected from, as one phrase, or ''. */
export function fromPhrase(page: Page, s: Shape): string {
  const { ins } = linksOf(page, s.id)
  return ins.length ? t('connected from {list}', { list: list(ends(page, ins, 'from')) }) : ''
}
