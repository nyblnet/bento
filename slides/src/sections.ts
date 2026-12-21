// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Named sections over the slide list (the slide sorter and the sidebar
// headers). Pure — arrays in, arrays and label changes out — so
// scripts/test-slides-sections.ts drives it in node; the editor commits.
//
// THE FORMAT. A section is `Slide.section`: a name on the PARENT slide that
// starts it. It runs over the parents that follow, up to the next parent that
// carries one. A label on a state (`stateOf`) is ignored, and a state always
// belongs to its parent's section. No label anywhere = no sections. Parents
// before the first label form the leading untitled section (key ''), which
// exists only when some label does.
//
// THE RULE FOR A MOVE. Membership is what the author sees, so a move decides
// which section each moved slide JOINS, and the labels are recomputed from
// the new order: every run of parents that belongs to one section starts with
// that section's name. So a section whose first slide was dragged away hands
// its name to the next slide that stayed; a slide dropped just under a header
// joins that section; and a section emptied by a move disappears. Whole
// sections dragged together keep their own membership and land on a section
// boundary (never inside another section, which would split it).

import { expand, moveBlock, parentOf, parents, type SlideLike } from './editor/slidesel'

export interface SlideS extends SlideLike { section?: string }

export interface Section {
  /** the id of the slide carrying the label; '' for the leading untitled section */
  key: string
  /** the label, or null for the leading untitled section */
  name: string | null
  /** parent indices, in deck order */
  parents: number[]
  /** first index of the section */
  start: number
  /** one past its last index (covers trailing states) */
  end: number
}

/** A label that starts a section: a non-empty name on a parent slide. */
export function labelOf(slides: SlideS[], i: number): string | null {
  const s = slides[i]
  if (!s || parentOf(slides, i) !== i || s.stateOf) return null
  return typeof s.section === 'string' && s.section.trim() ? s.section : null
}

/** The sections of a deck, in order; [] when no parent carries a label. */
export function sectionsOf(slides: SlideS[]): Section[] {
  const out: Section[] = []
  let cur: Section | null = null
  slides.forEach((_, i) => {
    if (parentOf(slides, i) !== i) return // a state: its parent's section
    const name = labelOf(slides, i)
    if (name !== null) {
      if (!cur && out.length === 0 && i > 0) {
        // parents before the first label: the leading untitled section
        const lead: Section = { key: '', name: null, parents: [], start: 0, end: i }
        for (let j = 0; j < i; j++) if (parentOf(slides, j) === j) lead.parents.push(j)
        if (lead.parents.length) out.push(lead)
      }
      if (cur) cur.end = i
      cur = { key: slides[i].id, name, parents: [i], start: i, end: slides.length }
      out.push(cur)
    } else if (cur) {
      cur.parents.push(i)
    }
  })
  if (cur) (cur as Section).end = slides.length
  return out
}

/** The index into sectionsOf(slides) of the section slide i belongs to, or -1. */
export function sectionAt(slides: SlideS[], i: number, secs = sectionsOf(slides)): number {
  const p = parentOf(slides, i)
  return secs.findIndex((s) => s.parents.includes(p))
}

/** The parent indices of the section `key` ('' = the leading one). */
export function sectionParents(slides: SlideS[], key: string): number[] {
  return sectionsOf(slides).find((s) => s.key === key)?.parents ?? []
}

/** A label change for the caller to apply: the slide id and its new name
 *  (undefined = remove the label). */
export type LabelChange = [id: string, name: string | undefined]

/**
 * The label changes that make `order` show `membership` (parent id → the
 * section key it belongs to, with the names in `names`): each run of parents
 * of one section starts with that section's name, every other parent carries
 * none. Parents absent from `membership` keep whatever section they fall in.
 * Only real changes are returned.
 */
function relabel<T extends SlideS>(order: T[], membership: Map<string, string>, names: Map<string, string | null>): LabelChange[] {
  const want = new Map<string, string | undefined>()
  let prev: string | null = null // section key of the previous parent
  order.forEach((s, i) => {
    if (parentOf(order, i) !== i) return
    const key = membership.get(s.id) ?? prev ?? ''
    const name = names.get(key) ?? null
    want.set(s.id, key !== prev && name ? name : undefined)
    prev = key
  })
  const out: LabelChange[] = []
  order.forEach((s, i) => {
    if (!want.has(s.id)) return
    const now = labelOf(order, i) ?? undefined
    const next = want.get(s.id)
    if (now !== next || (next === undefined && s.section !== undefined)) out.push([s.id, next])
  })
  return out
}

/** Every parent's section key, and each key's name, before a change. */
function membershipOf(slides: SlideS[]): { member: Map<string, string>; names: Map<string, string | null> } {
  const member = new Map<string, string>()
  const names = new Map<string, string | null>()
  for (const sec of sectionsOf(slides)) {
    names.set(sec.key, sec.name)
    for (const p of sec.parents) member.set(slides[p].id, sec.key)
  }
  return { member, names }
}

/**
 * Move the selected units so the block starts where the slide at `drop` is
 * now (slidesel's moveBlock), and say which labels change. `join` decides
 * which section the moved slides belong to when the drop sits on a section
 * boundary: 'next' = the section that follows the drop point (dropped just
 * under a header), 'prev' = the one before it (dropped after the previous
 * section's last slide). Returns null when nothing would change.
 */
export function planMove<T extends SlideS>(slides: T[], selected: Iterable<number>, drop: number, join: 'next' | 'prev' = 'next', opts: { asSections?: boolean } = {}):
  { order: T[]; labels: LabelChange[] } | null {
  const moving = parents(slides, selected)
  if (!moving.length) return null
  const movingSet = new Set(moving)
  const secs = sectionsOf(slides)
  // Are these exactly one or more whole named sections? A lone slide that
  // happens to be a whole section is still a SLIDE being dragged (it joins
  // where it lands) unless the drag began on its header (asSections).
  const whole = secs.filter((s) => s.key && s.parents.every((p) => movingSet.has(p)))
  const wholeSet = new Set(whole.flatMap((s) => s.parents))
  const sectionMove = whole.length > 0 && wholeSet.size === movingSet.size && (movingSet.size > 1 || !!opts.asSections)
  drop = Math.max(0, Math.min(drop, slides.length))
  if (sectionMove && drop < slides.length) {
    // land on a section boundary: inside a section → its nearer end; the
    // leading untitled section stays first, so anywhere in it → its end
    const sec = secs[sectionAt(slides, drop, secs)]
    if (sec && !movingSet.has(parentOf(slides, drop))) {
      const startP = sec.parents[0]
      if (sec.key === '') drop = sec.end
      else if (parentOf(slides, drop) !== startP) drop = drop - sec.start <= sec.end - drop ? sec.start : sec.end
    }
  }
  if (drop < slides.length && movingSet.has(parentOf(slides, drop))) {
    // Dropping a block where it already starts changes no order, but it can
    // still change membership: a section's first slide dropped after the
    // previous section's last slide (join 'prev') joins that section. Only a
    // contiguous block dropped at its own start qualifies; anywhere else
    // inside the selection is no move at all.
    const idx = expand(slides, moving)
    const contiguous = idx.every((v, k) => v === idx[0] + k)
    if (sectionMove || !contiguous || drop !== idx[0]) return null
  }
  const order = moveBlock(slides, moving, drop)
  const { member, names } = membershipOf(slides)
  if (!sectionMove && secs.length) {
    // the moved slides join the section on the chosen side of the drop point
    const unmoved = (i: number) => parentOf(slides, i) === i && !movingSet.has(i)
    let before = -1, after = -1
    for (let i = drop - 1; i >= 0; i--) if (unmoved(i)) { before = i; break }
    for (let i = drop; i < slides.length; i++) if (unmoved(i)) { after = i; break }
    const pick = join === 'prev' ? (before >= 0 ? before : after) : (after >= 0 ? after : before)
    // whole sections inside a mixed selection keep their own membership
    const key = pick >= 0 ? member.get(slides[pick].id) ?? '' : ''
    // (a lone slide is never one: it joins, and its section goes)
    for (const p of moving) if (movingSet.size === 1 || !wholeSet.has(p)) member.set(slides[p].id, key)
  }
  const labels = secs.length ? relabel(order, member, names) : []
  if (order === slides && !labels.length) return null
  return { order, labels }
}

/**
 * Swap the section `key` with its neighbour above (-1) or below (+1): one
 * new order, no label changes (whole sections move). Null at either end, for
 * the leading untitled section, and above it (it stays first).
 */
export function planMoveSection<T extends SlideS>(slides: T[], key: string, dir: -1 | 1): T[] | null {
  const secs = sectionsOf(slides)
  const i = secs.findIndex((s) => s.key === key)
  const sec = secs[i], other = secs[i + dir]
  if (!sec || !sec.key || !other || !other.key) return null
  const order = moveBlock(slides, sec.parents, dir < 0 ? other.start : other.end)
  return order === slides ? null : order
}

/**
 * The label changes a delete needs: a section whose first slide is deleted
 * keeps its name on its first surviving slide. `doomed` = ids that go.
 */
export function labelsAfterDelete<T extends SlideS>(slides: T[], doomed: Set<string>): LabelChange[] {
  if (!sectionsOf(slides).length) return []
  const { member, names } = membershipOf(slides)
  const kept = slides.filter((s) => !doomed.has(s.id))
  return relabel(kept, member, names)
}

/** The index of the first parent of the section `key`, for "rename the
 *  untitled section" (it becomes a real section there). */
export function sectionStart(slides: SlideS[], key: string): number {
  return sectionParents(slides, key)[0] ?? -1
}

/** Every index the given sections cover (parents and their states). */
export function sectionIndices(slides: SlideS[], key: string): number[] {
  return expand(slides, sectionParents(slides, key))
}
