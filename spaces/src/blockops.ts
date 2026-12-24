// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// What a BLOCK SELECTION means, and what each group operation does to the page.
//
// Pure: arrays of `{ id, parent }` in, arrays out, no DOM and no store — so
// every rule below is a node rig away from being pinned
// (scripts/test-spaces-blockops.ts). blocksel.ts is the keyboard, the mouse
// and the paint; this is the arithmetic, and each function here is ONE
// store.commit in the editor, so each group gesture is ONE undo.
//
// THE THREE RULES EVERYTHING ELSE FOLLOWS FROM.
//
//  1. A selection is a RANGE over the blocks you can see, in page order — an
//     anchor and a focus, the same shape as a text selection. Shift+↑/↓, a
//     shift-click and a marquee all produce one, so there is a single notion
//     of "what is selected" for every gesture.
//
//  2. An operation acts on the selection's ROOTS: the selected blocks with no
//     selected ancestor. A selected parent CARRIES ITS SUBTREE — deleting a
//     toggle deletes what is folded inside it, moving a bullet moves its
//     sub-bullets — which is what model.ts's pre-order array demands anyway:
//     a child always follows its parent, contiguously.
//
//  3. Nesting is by the EFFECTIVE parent (model.ts `effectiveParents`), never
//     by whatever `parent` names. On a merged document `parent` can point at a
//     block that is absent or that sits later, and the renderer does not nest
//     by those; neither does anything here.
//
// THE PRE-ORDER INVARIANT is what every function below protects: after any of
// them, every block's subtree follows it contiguously, so the renderer's one
// forward pass (render.ts renderBlocks) draws exactly the tree the array means.

import { effectiveParents, type Page } from './model.ts'

/** The two fields block structure is about. */
/** `type` is read only for a column layout, whose two levels are not nesting (columns.ts). */
export interface Nestable { id: string; parent?: string; type?: string }

type Owners = Map<string, string | undefined>

const owners = (blocks: readonly Nestable[]): Owners =>
  effectiveParents({ id: '', title: '', blocks: blocks as Page['blocks'] })

/**
 * The ids from `anchor` to `focus` inclusive, in `order`, whichever way round
 * they are. A missing end collapses to the other; both missing is empty.
 */
export function selectRange(order: readonly string[], anchor: string, focus: string): string[] {
  let a = order.indexOf(anchor)
  let f = order.indexOf(focus)
  if (a < 0 && f < 0) return []
  if (a < 0) a = f
  if (f < 0) f = a
  return order.slice(Math.min(a, f), Math.max(a, f) + 1)
}

/**
 * The ids in `ids` that have no selected ancestor, in PAGE order. Ids that are
 * not on the page are dropped — a collaborator may have deleted them.
 */
export function rootsOf(blocks: readonly Nestable[], ids: Iterable<string>): string[] {
  const want = new Set(ids)
  const eff = owners(blocks)
  const out: string[] = []
  for (const b of blocks) {
    if (!want.has(b.id)) continue
    let covered = false
    for (let p = eff.get(b.id); p !== undefined; p = eff.get(p)) {
      if (want.has(p)) { covered = true; break }
    }
    if (!covered) out.push(b.id)
  }
  return out
}

/** `roots` and everything nested under them, at any depth. */
export function withSubtrees(blocks: readonly Nestable[], roots: Iterable<string>): Set<string> {
  const eff = owners(blocks)
  const out = new Set(roots)
  // one forward pass: an effective parent always precedes its child
  for (const b of blocks) {
    const p = eff.get(b.id)
    if (p !== undefined && out.has(p)) out.add(b.id)
  }
  return out
}

/** Index just past `id`'s subtree (the slot a block placed "after" it takes). */
function endOfSubtree(blocks: readonly Nestable[], id: string): number {
  const i = blocks.findIndex((b) => b.id === id)
  if (i < 0) return -1
  const under = withSubtrees(blocks, [id])
  let j = i + 1
  while (j < blocks.length && under.has(blocks[j].id)) j++
  return j
}

/** A copy of `b` with `parent` set — or removed, for undefined. */
function reparent<T extends Nestable>(b: T, parent: string | undefined): T {
  const { parent: _old, ...rest } = b
  return (parent === undefined ? rest : { ...rest, parent }) as T
}

// ---- delete -----------------------------------------------------------------

export interface Removed<T> {
  blocks: T[]
  /** the visible block just above what went, to put the caret back into */
  before?: string
  /** …or, when the group was at the top, the one that is now first */
  after?: string
}

/** Remove `roots` with their subtrees. */
export function removeGroup<T extends Nestable>(blocks: readonly T[], roots: readonly string[]): Removed<T> {
  const doomed = withSubtrees(blocks, roots)
  const first = blocks.findIndex((b) => doomed.has(b.id))
  const kept = blocks.filter((b) => !doomed.has(b.id))
  let before: string | undefined
  for (let i = first - 1; i >= 0; i--) if (!doomed.has(blocks[i].id)) { before = blocks[i].id; break }
  const after = before === undefined ? kept[0]?.id : undefined
  return { blocks: kept, before, after }
}

// ---- duplicate --------------------------------------------------------------

export interface Duplicated<T> {
  blocks: T[]
  /** the copies of the roots, in order — the new selection */
  copies: string[]
}

/**
 * Copy `roots` with their subtrees, fresh ids from `mint`, parent links inside
 * a copy rewritten to the copy.
 *
 * WHERE THE COPIES GO. When every root has the same parent, the copies go as
 * ONE run straight after the last root's subtree — a b → a b a′ b′, the way a
 * selection duplicates everywhere else. When they do not (a range that starts
 * inside a toggle and ends outside it), each copy goes after its own original:
 * a run of copies placed after the LAST root would put a copy of a nested
 * block outside the parent it names, and the pre-order array would then mean
 * a different tree from the one on screen.
 */
export function duplicateGroup<T extends Nestable>(
  blocks: readonly T[], roots: readonly string[], mint: (b: T) => string,
): Duplicated<T> {
  const eff = owners(blocks)
  const live = roots.filter((r) => eff.has(r))
  if (!live.length) return { blocks: blocks.slice(), copies: [] }
  const level = new Set(live.map((r) => eff.get(r) ?? ''))
  const copyOf = (ids: readonly string[]): { copies: T[]; heads: string[] } => {
    const group = withSubtrees(blocks, ids)
    const remap = new Map<string, string>()
    const pairs: Array<[T, T]> = []
    for (const b of blocks) {
      if (!group.has(b.id)) continue
      const fresh = JSON.parse(JSON.stringify(b)) as T
      fresh.id = mint(b)
      remap.set(b.id, fresh.id)
      pairs.push([b, fresh])
    }
    const copies = pairs.map(([src, c]) => {
      // a copy's parent is the COPY of its parent when that parent was copied
      // too, and the original's effective parent otherwise
      const p = eff.get(src.id)
      return reparent(c, p !== undefined && remap.has(p) ? remap.get(p) : p)
    })
    return { copies, heads: ids.map((r) => remap.get(r)!) }
  }

  const out = blocks.slice()
  if (level.size === 1) {
    const { copies, heads } = copyOf(live)
    out.splice(endOfSubtree(blocks, live[live.length - 1]), 0, ...copies)
    return { blocks: out, copies: heads }
  }
  // minted front to back (ids in reading order), inserted back to front, so
  // an insertion never shifts an index still to be used
  const each = live.map((r) => ({ r, ...copyOf([r]) }))
  for (const { r, copies } of [...each].reverse()) out.splice(endOfSubtree(out, r), 0, ...copies)
  return { blocks: out, copies: each.map((x) => x.heads[0]) }
}

// ---- move -------------------------------------------------------------------

export type Moved<T> =
  | { ok: true; blocks: T[] }
  /** 'edge': nothing to step past at this level. 'mixed': the roots are at
   *  different levels, so "one step" has no single meaning. */
  | { ok: false; why: 'edge' | 'mixed' | 'gone' }

/**
 * Step `roots` (with their subtrees) one SIBLING up or down: past the whole
 * subtree of the sibling before the first root, or after the one after the
 * last. Never out of the parent — a block that changed parents by stepping
 * would be silently re-homed, which is the block menu's Move up/down rule too.
 */
export function moveGroup<T extends Nestable>(blocks: readonly T[], roots: readonly string[], dir: -1 | 1): Moved<T> {
  const eff = owners(blocks)
  const live = roots.filter((r) => eff.has(r))
  if (!live.length) return { ok: false, why: 'gone' }
  const level = eff.get(live[0])
  if (live.some((r) => eff.get(r) !== level)) return { ok: false, why: 'mixed' }
  const sibs = blocks.filter((b) => eff.get(b.id) === level).map((b) => b.id)
  const taken = new Set(live)
  const edge = dir < 0 ? sibs.indexOf(live[0]) - 1 : sibs.indexOf(live[live.length - 1]) + 1
  // a sibling that is itself selected is not something to step past (a
  // selection with gaps closes up around its first or last block)
  let k = edge
  while (k >= 0 && k < sibs.length && taken.has(sibs[k])) k += dir
  if (k < 0 || k >= sibs.length) return { ok: false, why: 'edge' }
  const target = sibs[k]
  const group = withSubtrees(blocks, live)
  const moving = blocks.filter((b) => group.has(b.id))
  const rest = blocks.filter((b) => !group.has(b.id))
  const at = dir < 0 ? rest.findIndex((b) => b.id === target) : endOfSubtree(rest, target)
  rest.splice(at, 0, ...moving)
  return { ok: true, blocks: rest }
}

// ---- indent / outdent ---------------------------------------------------------

export type Nested<T> =
  | { ok: true; blocks: T[] }
  /** 'first': the first root has nothing above it at its level (nesting.ts).
   *  'top': no root is nested, so there is nothing to move out of. */
  | { ok: false; why: 'first' | 'top' | 'gone' | 'layout' }

/**
 * Tab on a selection: each root nests under the block above it at its level.
 *
 * In order, each against the page as the roots before it left it — so two
 * selected siblings both go under the block above the first, rather than the
 * second nesting under the first. Refused when the FIRST root has nothing
 * above it: nesting.ts's rule, and "the group goes in one level" is the
 * gesture's one meaning, so it is all or nothing at the head.
 */
export function indentGroup<T extends Nestable>(blocks: readonly T[], roots: readonly string[]): Nested<T> {
  let out = blocks.slice()
  const first = owners(out)
  const live = roots.filter((r) => first.has(r))
  if (!live.length) return { ok: false, why: 'gone' }
  const typeOf = new Map(out.map((b) => [b.id, b.type]))
  let moved = 0
  for (const r of live) {
    const eff = owners(out)
    const i = out.findIndex((b) => b.id === r)
    const level = eff.get(r)
    let target: string | undefined
    for (let j = i - 1; j >= 0; j--) if (eff.get(out[j].id) === level) { target = out[j].id; break }
    if (target === undefined) {
      if (r === live[0]) return { ok: false, why: 'first' }
      continue
    }
    // a layout holds columns and nothing else, and a column stays beside its
    // neighbours (nesting.ts indentTarget makes the same ruling for the caret)
    if (typeOf.get(target) === 'columns' || typeOf.get(r) === 'column') {
      if (r === live[0]) return { ok: false, why: 'layout' }
      continue
    }
    // everything between the target and r is the target's subtree, so r
    // becomes its LAST child without moving: the array stays pre-order
    out = out.map((b) => (b.id === r ? reparent(b, target) : b))
    moved++
  }
  return moved ? { ok: true, blocks: out } : { ok: false, why: 'first' }
}

/**
 * Shift+Tab on a selection: each nested root moves out one level.
 *
 * LOGICAL OUTDENT, the outliners' rule (Workflowy, Logseq): a root that has
 * siblings after it moves to just after its old parent's subtree, instead of
 * staying put and adopting those siblings. Staying put is what keeps the
 * reading order, but it changes the parent of blocks nobody selected — and
 * when the outdented block is a paragraph, which hosts no children on screen,
 * the adopted blocks would be nested in the file and flat on the page. This
 * never touches a block that is not selected. For the common case — the last
 * child, or a run that ends the list — nothing moves at all.
 */
export function outdentGroup<T extends Nestable>(blocks: readonly T[], roots: readonly string[]): Nested<T> {
  let out = blocks.slice()
  const first = owners(out)
  const live = roots.filter((r) => first.has(r))
  if (!live.length) return { ok: false, why: 'gone' }
  if (!live.some((r) => first.get(r) !== undefined)) return { ok: false, why: 'top' }
  // a column is not a level to step out of: that is outside every column
  // (nesting.ts canOutdent), and a column does not leave its layout
  const typeOf = new Map(out.map((b) => [b.id, b.type]))
  const held = (r: string): boolean => { const o = first.get(r); return typeOf.get(r) === 'column' || (o !== undefined && typeOf.get(o) === 'column') }
  if (live.every((r) => first.get(r) === undefined || held(r))) return { ok: false, why: 'layout' }
  // Front to back by original order but each placed after the previous one:
  // the first root lands right after its parent's subtree, the next right
  // after the first (when they shared that parent), and so on.
  let lastPlaced: { owner: string; id: string } | null = null
  for (const r of live) {
    const eff = owners(out)
    const owner = eff.get(r)
    if (owner === undefined || held(r)) continue
    const grand = eff.get(owner)
    const group = withSubtrees(out, [r])
    const moving = out.filter((b) => group.has(b.id)).map((b) => (b.id === r ? reparent(b, grand) : b))
    const rest = out.filter((b) => !group.has(b.id))
    const at = lastPlaced && lastPlaced.owner === owner
      ? endOfSubtree(rest, lastPlaced.id)
      : endOfSubtree(rest, owner)
    rest.splice(at, 0, ...moving)
    out = rest
    lastPlaced = { owner, id: r }
  }
  return { ok: true, blocks: out }
}
