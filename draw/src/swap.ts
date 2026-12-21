// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Change shape: a rectangle becomes a diamond in place ("Approved?"), the way
// Lucidchart, draw.io and Miro let you. Pure: no DOM, so the rig holds it to
// exact rows (scripts/test-draw-swap.ts).
//
// WHAT CHANGES IS THE KIND, AND NOTHING ELSE. The id, the box, the turn, the
// text, every style key and every key this build does not know stay as they
// are: an item stores only what differs from its kind (model.ts), so what it
// leaves unsaid now reads the new kind's defaults, and what it said is kept.
// Connectors are derived (DECISIONS: derived connectors), so one glued to the
// shape keeps its `el`, `side` and `at`, and is drawn to the new outline the
// next time it is routed: a side-pinned end stays on that side.
//
// WHAT MAY CHANGE. Only a kind with a box outline, on both sides of the
// swap: a built-in kind listed in the Shapes menu or the whiteboard tools
// (one with a `set`), and never a frame (it holds what is inside it). A kind
// this build does not know is a newer build's, and may be nothing like a box
// (ink, an image): it is left alone. A connector has no box. A locked item is
// not changed, and is counted, so the person is told.

import type { Item, Page, Shape } from './model.ts'
import { isShape } from './model.ts'
import { KINDS, type Kind } from './kinds.ts'
import { msg } from './msg.ts'

/** Kinds that have a `set` and still may not be swapped, to or from. A kind
 *  added later that is not a box (ink, an image) is either given no `set` or
 *  named here. */
export const NO_SWAP: ReadonlySet<string> = new Set(['frame', 'ink', 'image'])

/** The groups a picker lists, in order, with their names. */
export const SWAP_SETS: ReadonlyArray<[NonNullable<Kind['set']>, string]> = [
  ['basic', msg('Basic')], ['flow', msg('Flowchart')], ['uml', msg('UML')], ['net', msg('Network and cloud')], ['board', msg('Whiteboard')],
]

/** May an item of this kind be changed, or be changed into? */
export const swapKind = (kind: string): boolean =>
  Object.hasOwn(KINDS, kind) && !!KINDS[kind].set && !NO_SWAP.has(kind)

/** Every kind a shape may become, in the order the picker lists them. */
export function swapTargets(set?: Kind['set']): string[] {
  return Object.keys(KINDS).filter((k) => swapKind(k) && (!set || KINDS[k].set === set))
}

/** An item Change shape applies to (locked or not). */
export const swappable = (it: Item): it is Shape => isShape(it) && swapKind(it.kind)

/** The selected items Change shape applies to, in page order. */
export const swapCandidates = (page: Page, sel: ReadonlySet<string>): Shape[] =>
  page.shapes.filter((s): s is Shape => sel.has(s.id) && swappable(s))

/** Does Change shape apply to this selection at all? */
export const canSwap = (page: Page, sel: ReadonlySet<string>): boolean => page.shapes.some((s) => sel.has(s.id) && swappable(s))

/** Could it change something: one candidate is not locked. */
export const canSwapNow = (page: Page, sel: ReadonlySet<string>): boolean => swapCandidates(page, sel).some((s) => !s.locked)

/** The kind every candidate already is, or null when they differ (or none). */
export function swapCurrent(page: Page, sel: ReadonlySet<string>): string | null {
  const c = swapCandidates(page, sel)
  return c.length && c.every((s) => s.kind === c[0].kind) ? c[0].kind : null
}

/** Free text is only its words: a shape with none would become an invisible
 *  box, which the editor never leaves behind (canvas.ts closeEditor), so it
 *  does not become `text`. */
export const blankForKind = (s: Shape, kind: string): boolean => kind === 'text' && !s.text

/**
 * Make every selected, unlocked candidate a `kind`. Mutates the page; the
 * caller wraps it in store.change, so it is one undo step. `changed` lists
 * the ids whose kind changed, `locked` the candidates left alone because
 * they are locked, `blank` those left because they have no words to be free
 * text. A kind that may not be swapped into changes nothing.
 */
export function changeKind(page: Page, sel: ReadonlySet<string>, kind: string): { changed: string[]; locked: string[]; blank: string[] } {
  const out = { changed: [] as string[], locked: [] as string[], blank: [] as string[] }
  if (!swapKind(kind)) return out
  for (const s of swapCandidates(page, sel)) {
    if (s.kind === kind) continue
    if (s.locked) { out.locked.push(s.id); continue }
    if (blankForKind(s, kind)) { out.blank.push(s.id); continue }
    s.kind = kind
    out.changed.push(s.id)
  }
  return out
}

/** A kind's outline as a small icon, about 20 px on its long side: the
 *  picture the Shapes menu, the kind picker and the right-click menu show.
 *  Markup of our own, from a kinds.ts path; no value from a drawing. */
export function kindIcon(kind: string): string {
  const k = Object.hasOwn(KINDS, kind) ? KINDS[kind] : KINDS.rect
  const at = k.pic?.(k.w, k.h) ?? { x: 0, y: 0, w: k.w, h: k.h }
  const z = 20 / Math.max(at.w, at.h)
  const pad = 2 / z
  return `<svg viewBox="${at.x - pad} ${at.y - pad} ${at.w + pad * 2} ${at.h + pad * 2}" width="${Math.round(at.w * z) + 4}" height="${Math.round(at.h * z) + 4}" aria-hidden="true"><path d="${k.path(k.w, k.h)}" fill="none" stroke="currentColor" stroke-width="${1.6 / z}" stroke-linejoin="round"/></svg>`
}
