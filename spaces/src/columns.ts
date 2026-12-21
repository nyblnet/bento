// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// COLUMNS — blocks side by side. The model half: pure, DOM-free, testable in
// node. The editor's half (the side drop, the gap drag, the keys) is
// columnsui.ts; the drawing is render.ts; the format argument is in
// docs/DECISIONS.md (2026-12-21).
//
// ————— THE SHAPE —————————————————————————————————————————————————————————
//
//   { id: 'L',  type: 'columns' }                      the layout
//   { id: 'C1', type: 'column', parent: 'L' }          a column
//   { id: 'a',  type: 'p',      parent: 'C1', … }      anything at all
//   { id: 'C2', type: 'column', parent: 'L', weight: 0.6 }
//   { id: 'b',  type: 'todo',   parent: 'C2', … }
//
// TWO CONTAINER TYPES AND NOTHING ELSE. A layout owns columns and a column owns
// blocks, through `parent` — the one nesting mechanism this format has
// (nesting.ts says why there is never a second). So the text in a column is an
// ordinary block: searched, backlinked, exported, merged per node and per
// field by the CRDT exactly like every other block, and two people typing in
// two different columns are two different nodes, which is why they converge.
//
// THE WIDTH IS A WEIGHT ON EACH COLUMN, not an array on the layout. A table
// keeps `cols: number[]` and pays for it under collaboration: an array is ONE
// last-writer-wins register, so a column added by one person while another
// drags a gap produces a list of the wrong length. A weight per column is one
// register per column — adding or removing a column carries its own share with
// it and nothing else has to be rewritten. Weights are RELATIVE: they are read
// through `shares()`, which normalises whatever is there, so a hand-written
// `weight: 2` beside `weight: 1` is a two-to-one split and a column with no
// weight takes the mean of its siblings (an equal share when nobody has dragged
// anything, which is the case that stores no bytes).
//
// ————— WHAT AN OLDER BUILD DOES WITH THIS —————————————————————————————————
//
// Measured, and pinned in scripts/test-spaces-columns*.{ts,mjs}: render.ts
// opens a body only for a REGISTERED container, so on a build without these two
// types the layout and each column render as an empty line (an unknown type
// falls back to its `html`, which is '') and every block inside them falls out
// to the top level, in document order — column one's blocks, then column
// two's. Nothing is lost: `type` is an open string and `parent` a plain field,
// so the file that build saves is the file it opened.
//
// ————— ONE GESTURE, ONE COMMIT ————————————————————————————————————————————
//
// Every operation here mutates a page's block array IN PLACE and only after
// every check has passed — a refusal touches nothing — so the editor wraps each
// in exactly one `store.commit` and one ⌘Z takes the whole gesture back: the
// new layout, the moved block, the emptied column it left and the layout that
// dissolved because only one column was left.

import type { Block } from './model'
import { newBlock } from './model.ts'

export const LAYOUT = 'columns'
export const COLUMN = 'column'
/** fewer is not a layout; more is not readable at any measure this app has */
export const MIN_COLUMNS = 2
export const MAX_COLUMNS = 5
/** no column narrower than this share — a column you cannot click into is lost */
export const MIN_SHARE = 0.1

type Blocks = Block[]

export const isLayout = (b: Block | undefined): boolean => b?.type === LAYOUT
export const isColumn = (b: Block | undefined): boolean => b?.type === COLUMN

/**
 * The end (exclusive) of the subtree that starts at `i`.
 *
 * THE RENDERER'S RULE, not the effective-parent map: a block belongs to the
 * subtree while its `parent` is something already inside it, which is exactly
 * when renderBlocks' container stack still has its owner open. A rule that
 * disagreed would move blocks the reader sees as inside, or leave behind ones
 * that are.
 */
export function spanEnd(blocks: Blocks, i: number): number {
  if (i < 0 || i >= blocks.length) return i
  const inside = new Set([blocks[i].id])
  let end = i + 1
  while (end < blocks.length) {
    const p = blocks[end].parent
    if (!p || !inside.has(p)) break
    inside.add(blocks[end].id)
    end++
  }
  return end
}

const indexOf = (blocks: Blocks, id: string): number => blocks.findIndex((b) => b.id === id)
const byId = (blocks: Blocks, id: string | undefined): Block | undefined =>
  id === undefined ? undefined : blocks.find((b) => b.id === id)

/** `id` and everything nested under it, as ids. */
export function subtreeIds(blocks: Blocks, id: string): Set<string> {
  const i = indexOf(blocks, id)
  if (i < 0) return new Set()
  return new Set(blocks.slice(i, spanEnd(blocks, i)).map((b) => b.id))
}

/** The ancestors of `id`, nearest first — walking `parent` through blocks that
 *  are EARLIER in the array (model.ts's effective-parent rule), so a cycle in a
 *  hand-edited file cannot loop. */
export function ancestors(blocks: Blocks, id: string): Block[] {
  const at = new Map(blocks.map((b, i) => [b.id, i]))
  const out: Block[] = []
  let i = at.get(id) ?? -1
  while (i >= 0) {
    const p = blocks[i].parent
    const j = p === undefined ? -1 : at.get(p) ?? -1
    if (j < 0 || j >= i) break
    out.push(blocks[j])
    i = j
  }
  return out
}

/** The columns of a layout, in order. */
export function columnsOf(blocks: Blocks, layoutId: string): Block[] {
  const i = indexOf(blocks, layoutId)
  if (i < 0) return []
  return blocks.slice(i + 1, spanEnd(blocks, i)).filter((b) => b.parent === layoutId && isColumn(b))
}

/** The direct children of a block. */
export function childrenOf(blocks: Blocks, id: string): Block[] {
  const i = indexOf(blocks, id)
  if (i < 0) return []
  return blocks.slice(i + 1, spanEnd(blocks, i)).filter((b) => b.parent === id)
}

/** The column `id` sits DIRECTLY in, if any. */
export function columnHolding(blocks: Blocks, id: string): Block | undefined {
  const owner = ancestors(blocks, id)[0]
  return isColumn(owner) ? owner : undefined
}

/** Is `id` anywhere inside a column (at any depth)? */
export const inColumns = (blocks: Blocks, id: string): boolean => ancestors(blocks, id).some(isColumn)

/**
 * Each column's share of the layout's width, summing to 1.
 *
 * Total over anything a file can hold: a weight that is missing, zero,
 * negative, NaN or a string takes the mean of the valid ones (1 when there are
 * none), and no share comes out under MIN_SHARE (or 1/n, if that is smaller).
 */
export function shares(cols: readonly Block[]): number[] {
  const n = cols.length
  if (!n) return []
  const raw = cols.map((c) => (typeof c.weight === 'number' && Number.isFinite(c.weight) && c.weight > 0 ? c.weight : NaN))
  const valid = raw.filter((x) => !Number.isNaN(x))
  const mean = valid.length ? valid.reduce((s, x) => s + x, 0) / valid.length : 1
  const w = raw.map((x) => (Number.isNaN(x) ? mean : x))
  const total = w.reduce((s, x) => s + x, 0)
  return floorShares(w.map((x) => x / total), Math.min(MIN_SHARE, 1 / n))
}

/** Lift every share under `min` to it, taking the difference from the others in
 *  proportion. Repeats because lifting one can push another under. */
export function floorShares(f: readonly number[], min: number): number[] {
  const out = [...f]
  const fixed = new Set<number>()
  for (let round = 0; round < out.length; round++) {
    const low = out.map((x, i) => (x < min - 1e-12 && !fixed.has(i) ? i : -1)).filter((i) => i >= 0)
    if (!low.length) break
    for (const i of low) { out[i] = min; fixed.add(i) }
    const rest = 1 - min * fixed.size
    const free = out.map((x, i) => (fixed.has(i) ? 0 : x)).reduce((s, x) => s + x, 0)
    for (let i = 0; i < out.length; i++) if (!fixed.has(i)) out[i] = free > 0 ? (out[i] / free) * rest : rest / (out.length - fixed.size)
  }
  return out
}

/**
 * Store shares as weights. EQUAL SHARES ARE STORED AS NOTHING — every `weight`
 * is deleted — so a gap dragged back to the middle is byte-identical to one
 * nobody touched (the same discipline as a table's `cols`).
 */
export function writeShares(cols: readonly Block[], f: readonly number[]): void {
  const n = cols.length
  if (!n || f.length !== n) return
  const even = f.every((x) => Math.abs(x - 1 / n) < 0.0005)
  cols.forEach((c, i) => {
    if (even) delete c.weight
    else c.weight = Math.round(f[i] * 10000) / 10000
  })
}

/** A column's share among its siblings, or undefined for a block that is not a
 *  column inside a layout. The exporter and the renderer both ask this. */
export function shareOf(blocks: Blocks, column: Block): number | undefined {
  if (!isColumn(column) || !column.parent) return undefined
  const cols = columnsOf(blocks, column.parent)
  const k = cols.indexOf(column)
  return k < 0 ? undefined : shares(cols)[k]
}

/**
 * A column's width as a whole percentage, for the Markdown export — or
 * undefined when every column of its layout is the same width, which is the
 * case that writes no attribute.
 */
export function widthPct(blocks: Blocks, column: Block): number | undefined {
  if (!isColumn(column) || !column.parent) return undefined
  const cols = columnsOf(blocks, column.parent)
  const k = cols.indexOf(column)
  if (k < 0) return undefined
  const f = shares(cols)
  if (f.every((x) => Math.abs(x - 1 / f.length) < 0.0005)) return undefined
  return Math.round(f[k] * 1000) / 10
}

/**
 * The weight a column joining `cols` needs for an EVEN share, 1/(n+1), without
 * rewriting anyone else's: the sum of what is there (a missing weight counting
 * as the mean, exactly as `shares` reads it) divided by n. Undefined when no
 * column has a weight — then none is needed.
 */
function newWeight(cols: readonly Block[]): number | undefined {
  const valid = cols.map((c) => c.weight).filter((x): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0)
  if (!valid.length) return undefined
  const mean = valid.reduce((s, x) => s + x, 0) / valid.length
  const sum = cols.reduce((s, c) => s + (typeof c.weight === 'number' && Number.isFinite(c.weight) && c.weight > 0 ? c.weight : mean), 0)
  return Math.round((sum / cols.length) * 10000) / 10000
}

// ---- building ---------------------------------------------------------------

const column = (layout: string): Block => newBlock(COLUMN, { parent: layout })
function layoutBlock(parent: string | undefined): Block {
  const l = newBlock(LAYOUT)
  if (parent !== undefined) l.parent = parent
  return l
}
const setParent = (b: Block, parent: string | undefined): void => {
  if (parent === undefined) delete b.parent
  else b.parent = parent
}

/**
 * Where a NEW layout goes, given the block the caret is on.
 *
 * NEVER INSIDE A COLUMN. A layout inside a layout is a grid nobody can read at
 * any width this app has, and Notion refuses it for the same reason — so a
 * layout asked for from inside a column lands after the OUTERMOST layout, as
 * its sibling.
 */
export function layoutSpot(blocks: Blocks, anchorId: string | undefined): { at: number; parent: string | undefined } {
  const i = anchorId === undefined ? -1 : indexOf(blocks, anchorId)
  if (i < 0) return { at: blocks.length, parent: undefined }
  const up = ancestors(blocks, anchorId!)
  const outer = [...up].reverse().find(isLayout)
  const anchor = outer ?? blocks[i]
  const j = indexOf(blocks, anchor.id)
  return { at: spanEnd(blocks, j), parent: anchor.parent }
}

export interface Built { layout: string; columns: string[]; firsts: string[] }

/** `n` columns, each holding one empty paragraph, inserted at `at`. */
export function insertLayout(blocks: Blocks, n: number, at: number, parent: string | undefined): Built {
  const k = Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, Math.floor(n) || MIN_COLUMNS))
  const l = layoutBlock(parent)
  const out: Block[] = [l]
  const built: Built = { layout: l.id, columns: [], firsts: [] }
  for (let c = 0; c < k; c++) {
    const col = column(l.id)
    const p = newBlock('p', { parent: col.id })
    out.push(col, p)
    built.columns.push(col.id)
    built.firsts.push(p.id)
  }
  blocks.splice(Math.max(0, Math.min(at, blocks.length)), 0, ...out)
  return built
}

/**
 * `/columns` on a block: the block becomes the first thing in column one, with
 * its subtree, and the other columns start with an empty line each. Asked from
 * inside a column, a fresh layout goes after the outer one instead (layoutSpot)
 * and the block stays where it is.
 */
export function columnsFromBlock(blocks: Blocks, id: string, n: number): Built | null {
  const i = indexOf(blocks, id)
  if (i < 0) return null
  const b = blocks[i]
  if (inColumns(blocks, id) || isLayout(b) || isColumn(b) || [...subtreeIds(blocks, id)].some((x) => isLayout(byId(blocks, x)))) {
    const spot = layoutSpot(blocks, id)
    return insertLayout(blocks, n, spot.at, spot.parent)
  }
  const end = spanEnd(blocks, i)
  const own = blocks.splice(i, end - i)
  const built = insertLayout(blocks, n, i, b.parent)
  // column one's empty paragraph is replaced by the block itself
  const j = indexOf(blocks, built.firsts[0])
  blocks.splice(j, 1, ...own)
  b.parent = built.columns[0]
  built.firsts[0] = b.id
  return built
}

// ---- moving -----------------------------------------------------------------

export type Refusal = 'gone' | 'self' | 'inside' | 'nested' | 'full'
export type Done = { ok: true; layout?: string; dissolved: string[] } | { ok: false; why: Refusal }

/**
 * What a drop on the left or right edge of `targetId` would do — decided
 * before anything moves, so the drop indicator and the drop agree.
 *
 *  - `wrap`: the target (or the top-level block it sits in) and the dragged
 *    block become a new two-column layout. `anchor` is that top-level block.
 *  - `add`: the target is in a layout already, so the dragged block becomes a
 *    NEW COLUMN of it, beside the column the target is in (`column`), or at the
 *    layout's start or end when the target is the layout itself.
 */
export type SideAim =
  | { kind: 'wrap'; anchor: string }
  | { kind: 'add'; layout: string; column?: string }

export function sideAim(blocks: Blocks, targetId: string): SideAim | null {
  const t = byId(blocks, targetId)
  if (!t) return null
  if (isLayout(t)) return { kind: 'add', layout: t.id }
  const up = ancestors(blocks, targetId)
  // the column the target is in, at any depth, and the layout around it — the
  // innermost, since layouts never nest (and a file that nests them anyway
  // gets the nearest one, which is the one under the pointer)
  const chain = [t, ...up]
  const ci = chain.findIndex(isColumn)
  if (ci >= 0) {
    const col = chain[ci]
    const lay = chain[ci + 1]
    if (lay && isLayout(lay)) return { kind: 'add', layout: lay.id, column: col.id }
    return null
  }
  // not in a layout: the TOP-LEVEL block the target belongs to is wrapped, so a
  // drop beside the second line of a callout puts the whole callout in a column
  const top = chain[chain.length - 1]
  return { kind: 'wrap', anchor: top.id }
}

/** Would `sideDrop` accept this? The same checks, with nothing moved. */
export function canSideDrop(blocks: Blocks, movedId: string, targetId: string): Refusal | null {
  const m = byId(blocks, movedId)
  const aim = sideAim(blocks, targetId)
  if (!m || !aim) return 'gone'
  const mine = subtreeIds(blocks, movedId)
  const anchor = aim.kind === 'wrap' ? aim.anchor : aim.column ?? aim.layout
  if (movedId === targetId || movedId === anchor) return 'self'
  if (mine.has(targetId) || mine.has(anchor)) return 'inside'
  // a layout (or anything holding one) never goes into a column
  if ([...mine].some((id) => { const b = byId(blocks, id); return isLayout(b) || isColumn(b) })) return 'nested'
  if (aim.kind === 'add') {
    const cols = columnsOf(blocks, aim.layout)
    // the column the dragged block leaves vanishes if it was all that column held
    const from = columnHolding(blocks, movedId)
    const leaving = from && from.parent === aim.layout && childrenOf(blocks, from.id).length === 1 ? 1 : 0
    if (cols.length - leaving >= MAX_COLUMNS) return 'full'
  }
  return null
}

/** Take a block and its subtree out of the array, returning them in order. */
function lift(blocks: Blocks, id: string): Block[] {
  const i = indexOf(blocks, id)
  return blocks.splice(i, spanEnd(blocks, i) - i)
}

/**
 * Drop `movedId` on the `side` edge of `targetId`. One gesture: the caller
 * wraps it in one commit.
 */
export function sideDrop(blocks: Blocks, movedId: string, targetId: string, side: 'left' | 'right'): Done {
  const no = canSideDrop(blocks, movedId, targetId)
  if (no) return { ok: false, why: no }
  const aim = sideAim(blocks, targetId)!
  const from = columnHolding(blocks, movedId)
  const group = lift(blocks, movedId)
  const m = group[0]

  if (aim.kind === 'wrap') {
    const a = byId(blocks, aim.anchor)!
    const ai = indexOf(blocks, a.id)
    const body = blocks.splice(ai, spanEnd(blocks, ai) - ai)
    const l = layoutBlock(a.parent)
    const ca = column(l.id)
    const cm = column(l.id)
    a.parent = ca.id
    m.parent = cm.id
    const seq = side === 'left' ? [l, cm, ...group, ca, ...body] : [l, ca, ...body, cm, ...group]
    blocks.splice(ai, 0, ...seq)
    return { ok: true, layout: l.id, dissolved: tidy(blocks, from) }
  }

  const cols = columnsOf(blocks, aim.layout)
  const fresh = column(aim.layout)
  // A NEW COLUMN TAKES AN EVEN SHARE of what is there (newShare). When nobody
  // has dragged a gap there are no weights and it needs none; when somebody
  // has, the others keep their proportions to each other and their registers
  // are not touched.
  const w = newWeight(cols)
  if (w !== undefined) fresh.weight = w
  m.parent = fresh.id
  let at: number
  if (aim.column) {
    const ci = indexOf(blocks, aim.column)
    at = side === 'left' ? ci : spanEnd(blocks, ci)
  } else {
    const li = indexOf(blocks, aim.layout)
    const first = cols[0] ? indexOf(blocks, cols[0].id) : li + 1
    at = side === 'left' ? first : spanEnd(blocks, li)
  }
  blocks.splice(at, 0, fresh, ...group)
  return { ok: true, layout: aim.layout, dissolved: tidy(blocks, from) }
}

/**
 * An ordinary drop — above or below a block, or into a column — when a column
 * is involved at either end. The editor's own move keeps a block's old
 * `parent`, which is right for a page of plain blocks and wrong here: a block
 * dragged out of a column must stop belonging to it, and the column it leaves
 * may have to go.
 *
 * `where`: `before`/`after` the target, as its sibling; `into` the end of a
 * column (the target must be one). A target that IS a column takes the block
 * into itself whichever way; a target that is a layout takes it as the
 * layout's sibling.
 */
export function canMoveNear(blocks: Blocks, movedId: string, targetId: string): Refusal | null {
  const m = byId(blocks, movedId)
  const t = byId(blocks, targetId)
  if (!m || !t) return 'gone'
  if (movedId === targetId) return 'self'
  const mine = subtreeIds(blocks, movedId)
  if (mine.has(targetId)) return 'inside'
  // a column moves only with its layout, and a layout never into a column
  if (isColumn(m)) return 'nested'
  const intoColumn = isColumn(t) || (!isLayout(t) && inColumns(blocks, targetId))
  if (intoColumn && [...mine].some((id) => isLayout(byId(blocks, id)))) return 'nested'
  return null
}

export function moveNear(blocks: Blocks, movedId: string, targetId: string, where: 'before' | 'after' | 'into'): Done {
  const no = canMoveNear(blocks, movedId, targetId)
  if (no) return { ok: false, why: no }
  const m = byId(blocks, movedId)!
  const t = byId(blocks, targetId)!

  const from = columnHolding(blocks, movedId)
  const group = lift(blocks, movedId)
  let at: number
  let parent: string | undefined
  if (isColumn(t)) {
    const ci = indexOf(blocks, t.id)
    at = where === 'before' ? ci + 1 : spanEnd(blocks, ci)
    parent = t.id
  } else {
    const ti = indexOf(blocks, t.id)
    at = where === 'before' ? ti : spanEnd(blocks, ti)
    parent = t.parent
  }
  setParent(m, parent)
  blocks.splice(at, 0, ...group)
  return { ok: true, dissolved: tidy(blocks, from) }
}

/**
 * After a block has left `from`: a column with nothing in it goes, and a
 * layout left with ONE column dissolves back into plain blocks. Returns the
 * ids of layouts that dissolved.
 */
function tidy(blocks: Blocks, from: Block | undefined): string[] {
  if (!from || indexOf(blocks, from.id) < 0) return []
  const layout = from.parent
  if (childrenOf(blocks, from.id).length) return []
  blocks.splice(indexOf(blocks, from.id), 1)
  if (!layout) return []
  const l = byId(blocks, layout)
  if (!isLayout(l)) return []
  const left = columnsOf(blocks, layout)
  if (left.length >= MIN_COLUMNS) return []
  dissolve(blocks, layout)
  return [layout]
}

/**
 * Unwrap a layout: every column's blocks, in order, where the layout was, at
 * the layout's own level. Nothing inside a column is lost or reordered; the
 * layout and its columns are the only blocks that go.
 */
export function dissolve(blocks: Blocks, layoutId: string): string | undefined {
  const li = indexOf(blocks, layoutId)
  if (li < 0) return undefined
  const l = blocks[li]
  const end = spanEnd(blocks, li)
  const shell = new Set([l.id, ...blocks.slice(li + 1, end).filter((b) => b.parent === l.id && isColumn(b)).map((b) => b.id)])
  let first: string | undefined
  for (const b of blocks.slice(li + 1, end)) {
    if (shell.has(b.id)) continue
    if (b.parent !== undefined && shell.has(b.parent)) {
      setParent(b, l.parent)
      first ??= b.id
    }
  }
  for (let i = end - 1; i >= li; i--) if (shell.has(blocks[i].id)) blocks.splice(i, 1)
  return first
}

/** A new, empty column at the end of a layout. Returns its paragraph's id. */
export function addColumn(blocks: Blocks, layoutId: string): string | null {
  const li = indexOf(blocks, layoutId)
  if (li < 0) return null
  const cols = columnsOf(blocks, layoutId)
  if (cols.length >= MAX_COLUMNS) return null
  const fresh = column(layoutId)
  const w = newWeight(cols)
  if (w !== undefined) fresh.weight = w
  const p = newBlock('p', { parent: fresh.id })
  blocks.splice(spanEnd(blocks, li), 0, fresh, p)
  return p.id
}

/** A plain line right after a layout, at the layout's own level — the way to
 *  write below a layout that ends the page. Returns its id. */
export function lineAfter(blocks: Blocks, layoutId: string): string | null {
  const li = indexOf(blocks, layoutId)
  if (li < 0) return null
  const p = newBlock('p')
  setParent(p, blocks[li].parent)
  blocks.splice(spanEnd(blocks, li), 0, p)
  return p.id
}

/** A first line for an empty column. Returns its id. */
export function fillColumn(blocks: Blocks, columnId: string): string | null {
  const ci = indexOf(blocks, columnId)
  if (ci < 0 || !isColumn(blocks[ci])) return null
  const p = newBlock('p', { parent: columnId })
  blocks.splice(spanEnd(blocks, ci), 0, p)
  return p.id
}

/** Every column the same width again. */
export function evenOut(blocks: Blocks, layoutId: string): void {
  for (const c of columnsOf(blocks, layoutId)) delete c.weight
}

/** The whole layout and everything in it. */
export function removeLayout(blocks: Blocks, layoutId: string): void {
  const li = indexOf(blocks, layoutId)
  if (li >= 0) blocks.splice(li, spanEnd(blocks, li) - li)
}

/**
 * Trade width across the gap after column `k`: column k gets `left` of the
 * pair's combined share, column k+1 the rest, every other column is untouched,
 * and neither of the pair goes under MIN_SHARE. Returns the new shares.
 */
export function dragGap(start: readonly number[], k: number, delta: number): number[] {
  const f = [...start]
  if (k < 0 || k + 1 >= f.length) return f
  const pair = f[k] + f[k + 1]
  const min = Math.min(MIN_SHARE, pair / 2)
  const a = Math.max(min, Math.min(pair - min, f[k] + delta))
  f[k] = a
  f[k + 1] = pair - a
  return f
}

// ---- keys ---------------------------------------------------------------------

/**
 * What ⌫ at the START of a block in a column means. Only the FIRST block of a
 * column is special: before it, in the array, is the column itself, and merging
 * a line into a column would put its words where nothing draws them.
 *
 *  - `stay`: it has text — a merge across a column boundary is never what was
 *    meant, so nothing happens.
 *  - `drop`: it is empty and the column has more: the line goes, the caret
 *    moves to the next one.
 *  - `column`: it is empty and ALONE: the column goes (and the layout, if one
 *    column is left) — the keyboard's way to take a column away.
 *  - null: not the first block of a column — the editor's own ⌫ applies.
 */
export function backspaceAt(blocks: Blocks, id: string, empty: boolean): 'stay' | 'drop' | 'column' | null {
  const col = columnHolding(blocks, id)
  if (!col) return null
  const kids = childrenOf(blocks, col.id)
  if (kids[0]?.id !== id) return null
  if (!empty) return 'stay'
  // a line with nested lines under it is not "empty" in the sense that matters
  if (spanEnd(blocks, indexOf(blocks, id)) - indexOf(blocks, id) > 1) return 'stay'
  return kids.length > 1 ? 'drop' : 'column'
}

/**
 * ⌫ at the START of the first line BELOW a layout. Before it, in the array, is
 * the layout's last line — the bottom of its LAST column, which may be the
 * top right of the page — or, when that column is empty, the column itself.
 * The editor's merge would carry the line's words up into that column (or into
 * a column's own `html`, where they read as a stray first line), so it does
 * not apply: an empty line just goes, and a line with words stays where it is
 * while the caret steps up. Null when `id` does not follow a layout it is
 * outside of — then the editor's own ⌫ applies.
 *
 * `prev`: the line the caret steps to, when the previous block has one (a
 * column or a layout does not).
 */
export function afterLayout(blocks: Blocks, id: string): { prev?: string } | null {
  const i = indexOf(blocks, id)
  if (i <= 0) return null
  const prev = blocks[i - 1]
  const mine = new Set(ancestors(blocks, id).map((b) => b.id))
  const lay = [prev, ...ancestors(blocks, prev.id)].find((b) => isLayout(b) && !mine.has(b.id))
  if (!lay) return null
  return isLayout(prev) || isColumn(prev) ? {} : { prev: prev.id }
}

/** Remove a column (with its contents), dissolving the layout if one is left.
 *  Returns the layout's id if it dissolved. */
export function removeColumn(blocks: Blocks, columnId: string): string | undefined {
  const ci = indexOf(blocks, columnId)
  if (ci < 0) return undefined
  const layout = blocks[ci].parent
  blocks.splice(ci, spanEnd(blocks, ci) - ci)
  if (!layout || !isLayout(byId(blocks, layout))) return undefined
  if (columnsOf(blocks, layout).length >= MIN_COLUMNS) return undefined
  dissolve(blocks, layout)
  return layout
}

/** How many columns an insert-menu key asks for: `columns:3` → 3. */
export function countFromKey(key: string): number {
  const n = Number(/^columns:(\d)$/.exec(key)?.[1] ?? 2)
  return Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, n))
}
