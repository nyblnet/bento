// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// MERGED CELLS on a spreadsheet sheet (`kind: 'canvas'`) — the model half.
//
// Pure: no DOM, no grid. grid.ts paints and selects through it, cellprops.ts
// and the scripting surface build patches through it, cellformula.ts asks it
// which cells a formula must read as empty, and the node rigs hold all of it
// without a browser.
//
// ═══ THE FORMAT ═══════════════════════════════════════════════════════════
//
// `CanvasSheet.merges?: Array<{ r0, c0, r1, c1 }>` — 0-based, INCLUSIVE, the
// same row/column numbers the grid uses internally (`r0:1, c0:1` is B2). One
// entry per merged rectangle; the top-left cell is the ANCHOR and is the only
// cell of the rectangle whose content is shown, edited or read by a formula.
//
// ADDITIVE (PLATFORM §3). Optional; absent means no merges, and that is every
// file written before this existed. An older build has never heard of the key:
// `parseDoc` spreads a canvas sheet (`{ ...s, id, kind, cells }`), so the array
// rides through it and back out on save untouched —
// scripts/test-dash-merge.ts proves that against the REAL old code. An older
// build simply paints the anchor's value in the anchor and the rest blank,
// which is what the file means anyway (the non-anchor cells are emptied when a
// merge is made — see `planMerge`).
//
// A SHEET FIELD, NOT A CELL FIELD, for the reason `validations` is one
// (model.ts DATA VALIDATION): a merge is a statement about a RECTANGLE, a cell
// key cannot hold it without being copied into every cell it covers, and
// under collaboration a cell is keyed by its address. It is written with the
// existing `setSheetProps`, so it needs no new patch op and converges as ONE
// last-writer-wins register (crdt.ts `setSheetProps` arm) — two people merging
// different ranges of the same sheet in the same instant keep one of the two
// lists. That is `validations`' and `condfmt`'s bargain already, and the right
// one for a structure edited rarely and deliberately.
//
// READ DEFENSIVELY, WRITE CONSERVATIVELY. A file is attacker-controlled and a
// newer build may write entries this one does not understand. `mergesOf`
// therefore validates on every read (integers, in range, more than one cell,
// non-overlapping — the earlier entry wins an overlap, deterministically on
// every replica) and never repairs the document; a write rebuilds the list from
// the RAW entries, keeping every one it was not asked to change verbatim,
// unknown fields and unreadable entries included.

import { formatRef, parseRange, parseRef } from './a1.ts'
import type { CanvasCell, CanvasSheet } from './model.ts'
import type { Patch } from './store.ts'

/** Excel's grid, which is a1.ts's address space too. */
const MAX_ROWS = 1_048_576
const MAX_COLS = 16_384

export interface Merge {
  r0: number
  c0: number
  r1: number
  c1: number
  [extra: string]: unknown
}

export interface MergeBox { top: number; left: number; bottom: number; right: number }

/** Merge & Centre, Merge Across, Merge Cells — Excel's three, by name. */
export type MergeMode = 'center' | 'across' | 'cells'

const isIdx = (v: unknown, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < max

/** One raw entry, read — or null when it is not a merge this build can use. */
export function readMerge(raw: unknown): Merge | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const m = raw as Record<string, unknown>
  if (!isIdx(m.r0, MAX_ROWS) || !isIdx(m.r1, MAX_ROWS) || !isIdx(m.c0, MAX_COLS) || !isIdx(m.c1, MAX_COLS)) return null
  if (m.r1 < m.r0 || m.c1 < m.c0) return null
  // A one-cell "merge" merges nothing. Excel never writes one; refusing it here
  // means no code below has to wonder whether a cell is its own anchor.
  if (m.r1 === m.r0 && m.c1 === m.c0) return null
  return { r0: m.r0, c0: m.c0, r1: m.r1, c1: m.c1 }
}

export const overlaps = (a: MergeBox, m: Merge): boolean =>
  m.r0 <= a.bottom && m.r1 >= a.top && m.c0 <= a.right && m.c1 >= a.left

const boxOf = (m: Merge): MergeBox => ({ top: m.r0, left: m.c0, bottom: m.r1, right: m.c1 })

const cache = new WeakMap<object, Merge[]>()

/**
 * The sheet's merges, validated. Cached by the ARRAY's identity: every write
 * replaces the array (setSheetProps assigns a new value), so a stale cache is
 * impossible, and a paint that asks for every cell in the window pays once.
 */
export function mergesOf(sheet: object | null | undefined): Merge[] {
  const raw = (sheet as { merges?: unknown } | null | undefined)?.merges
  if (!Array.isArray(raw) || !raw.length) return []
  const hit = cache.get(raw)
  if (hit) return hit
  const out: Merge[] = []
  for (const r of raw) {
    const m = readMerge(r)
    if (!m) continue
    if (out.some((o) => overlaps(boxOf(o), m))) continue   // the earlier one wins
    out.push(m)
  }
  cache.set(raw, out)
  return out
}

/** The merge covering (row, col), anchor included, or null. */
export function mergeAt(ms: readonly Merge[], row: number, col: number): Merge | null {
  for (const m of ms) if (row >= m.r0 && row <= m.r1 && col >= m.c0 && col <= m.c1) return m
  return null
}

/** Covered by a merge and NOT its anchor: shown blank, read by formulas as empty. */
export function isHiddenByMerge(ms: readonly Merge[], row: number, col: number): boolean {
  const m = mergeAt(ms, row, col)
  return !!m && (m.r0 !== row || m.c0 !== col)
}

/**
 * Grow a box until no merge straddles its edge — what Excel does to every
 * selection: a range that touches part of a merge takes all of it. Repeats,
 * because taking one merge can make the box touch another.
 */
export function expandBox(ms: readonly Merge[], b: MergeBox): MergeBox {
  const out = { ...b }
  for (let grew = true; grew;) {
    grew = false
    for (const m of ms) {
      if (!overlaps(out, m)) continue
      if (m.r0 < out.top) { out.top = m.r0; grew = true }
      if (m.c0 < out.left) { out.left = m.c0; grew = true }
      if (m.r1 > out.bottom) { out.bottom = m.r1; grew = true }
      if (m.c1 > out.right) { out.right = m.c1; grew = true }
    }
  }
  return out
}

/** A merge that is cut by the box's edge — part inside, part out. */
export const cutsMerge = (ms: readonly Merge[], b: MergeBox): boolean =>
  ms.some((m) => overlaps(b, m) && (m.r0 < b.top || m.c0 < b.left || m.r1 > b.bottom || m.c1 > b.right))

export const touchesMerge = (ms: readonly Merge[], b: MergeBox): boolean => ms.some((m) => overlaps(b, m))

/** `B2:D3` — the A1 spelling, for xlsx `<mergeCell ref>` and the scripting API. */
export const mergeRef = (m: Merge): string =>
  `${formatRef({ row: m.r0, col: m.c0, absRow: false, absCol: false })}:${formatRef({ row: m.r1, col: m.c1, absRow: false, absCol: false })}`

/** The inverse of `mergeRef`, tolerant of `$` and of corners given in any order. */
export function parseMergeRef(ref: string): Merge | null {
  const r = parseRange(ref.trim())
  if (!r) return null
  return readMerge({
    r0: Math.min(r.from.row, r.to.row), c0: Math.min(r.from.col, r.to.col),
    r1: Math.max(r.from.row, r.to.row), c1: Math.max(r.from.col, r.to.col),
  })
}

// --- writing ----------------------------------------------------------------

const keyOf = (row: number, col: number): string => formatRef({ row, col, absRow: false, absCol: false })

/** What a cell holds that a merge would discard: a value or a formula. */
const hasContent = (c: CanvasCell | undefined): boolean =>
  !!c && (typeof c.f === 'string' ? c.f !== '' : ('v' in c && c.v !== null && c.v !== undefined && c.v !== ''))

/** The stored cells, keyed by position — tolerant of the `$A$1` a hand-edited file may hold. */
function cellsByPos(sheet: Pick<CanvasSheet, 'cells'>): Map<string, { key: string; cell: CanvasCell }> {
  const out = new Map<string, { key: string; cell: CanvasCell }>()
  for (const [key, cell] of Object.entries(sheet.cells ?? {})) {
    // `col,row` is the other spelling a file may hold (cellformula.ts `posOf`)
    const n = /^(\d+),(\d+)$/.exec(key)
    const p = n ? { row: Number(n[2]), col: Number(n[1]) } : parseRef(key)
    if (p && cell) out.set(`${p.row}:${p.col}`, { key, cell })
  }
  return out
}

export interface MergePlan {
  /** the patches, in order — commit them together, as ONE undo step */
  patches: Patch[]
  /** how many cells other than the kept one held content that the merge discards */
  discards: number
  /** the rectangles made */
  made: Merge[]
}

/**
 * What merging `box` does, as patches. Null when there is nothing to do
 * (a single cell, or Merge Across over one column).
 *
 * EXCEL'S RULES, each of them:
 *
 *   * The box first takes in every merge it touches (`expandBox`), and those
 *     merges are replaced by the new one — merging over a merge re-merges.
 *   * Merge Across makes one merge PER ROW of the box; the other two make one.
 *   * ONE VALUE SURVIVES per merge: the upper-left value. When the upper-left
 *     cell is empty and another holds content, the first in reading order
 *     moves into the anchor — Excel does not discard the only value a range
 *     has. Every other cell's content is DISCARDED (value and formula; its
 *     formatting stays, as Excel leaves it). The caller asks before doing
 *     that whenever `discards` > 0, with Excel's own sentence.
 *   * Merge & Centre also centres the anchor horizontally; the other two
 *     leave alignment alone.
 */
export function planMerge(sheet: CanvasSheet, box: MergeBox, mode: MergeMode): MergePlan | null {
  const ms = mergesOf(sheet)
  const b = expandBox(ms, box)
  const rects: Merge[] = mode === 'across'
    ? Array.from({ length: b.bottom - b.top + 1 }, (_, i) => ({ r0: b.top + i, c0: b.left, r1: b.top + i, c1: b.right }))
    : [{ r0: b.top, c0: b.left, r1: b.bottom, c1: b.right }]
  const made = rects.filter((r) => readMerge(r) !== null)
  if (!made.length) return null

  const byPos = cellsByPos(sheet)
  const cells: Record<string, CanvasCell | null> = {}
  let discards = 0
  const noted = [...byPos].flatMap(([at, x]) => (typeof x.cell.note === 'string' && x.cell.note ? [{ row: Number(at.split(':')[0]), col: Number(at.split(':')[1]), x, note: x.cell.note }] : [])).sort((a, b) => a.row - b.row || a.col - b.col)
  for (const m of made) {
    const anchorKey = keyOf(m.r0, m.c0)
    const anchor = byPos.get(`${m.r0}:${m.c0}`)
    let kept = hasContent(anchor?.cell) ? anchor : undefined
    for (let r = m.r0; r <= m.r1; r++) {
      for (let c = m.c0; c <= m.c1; c++) {
        if (r === m.r0 && c === m.c0) continue
        const at = byPos.get(`${r}:${c}`)
        if (!at || !hasContent(at.cell)) continue
        const { v: _v, f: _f, ...rest } = at.cell
        cells[at.key] = Object.keys(rest).length ? rest : null
        if (!kept) {
          // The first value in reading order moves into the empty anchor.
          kept = at
          const moved: CanvasCell = { ...(anchor?.cell ?? {}) }
          if (typeof at.cell.f === 'string') moved.f = at.cell.f
          if ('v' in at.cell) moved.v = at.cell.v
          // a number format travels with its value — `$1,200.00` must not land as 1200
          if (moved.format === undefined && typeof at.cell.format === 'string') moved.format = at.cell.format
          cells[anchor?.key ?? anchorKey] = moved
        } else {
          discards++
        }
      }
    }
    // Notes under it would not be seen: they go to the cell that is.
    const notes = noted.length ? noted.filter((n) => n.row >= m.r0 && n.row <= m.r1 && n.col >= m.c0 && n.col <= m.c1 && !(n.row === m.r0 && n.col === m.c0)) : noted
    if (notes.length) {
      const key = anchor?.key ?? anchorKey, now = (cells[key] ?? anchor?.cell ?? {}) as CanvasCell
      cells[key] = { ...now, note: [now.note, ...notes.map((n) => n.note)].filter(Boolean).join('\n\n') }
      for (const { x } of notes) { const { note: _n, ...rest } = (x.key in cells ? cells[x.key] : x.cell) ?? {}; cells[x.key] = Object.keys(rest).length ? rest : null }
    }
    if (mode === 'center') {
      const key = anchor?.key ?? anchorKey
      const now = (cells[key] ?? anchor?.cell ?? {}) as CanvasCell
      if (now.align !== 'center') cells[key] = { ...now, align: 'center' }
    }
  }

  // Replace every merge the box took in; keep every other RAW entry verbatim.
  const raw = Array.isArray(sheet.merges) ? sheet.merges as unknown[] : []
  const keep = raw.filter((e) => {
    const m = readMerge(e)
    return !m || !made.some((n) => overlaps(boxOf(n), m))
  })
  const patches: Patch[] = []
  if (Object.keys(cells).length) patches.push({ op: 'setCanvasCells', sheet: sheet.id, cells })
  patches.push({ op: 'setSheetProps', sheet: sheet.id, props: { merges: [...keep, ...made] } })
  return { patches, discards, made }
}

/**
 * Unmerge every merge the box touches. Null when it touches none. Content is
 * not moved: the anchor keeps its value, the rest were emptied when merged —
 * which is Excel's Unmerge exactly.
 */
export function planUnmerge(sheet: CanvasSheet, box: MergeBox | readonly MergeBox[]): Patch | null {
  const raw = Array.isArray(sheet.merges) ? sheet.merges as unknown[] : []
  // Several boxes = a ⌘-click selection: each range unmerges what IT touches,
  // never what lies between them.
  const boxes: readonly MergeBox[] = Array.isArray(box) ? box : [box as MergeBox]
  const keep = raw.filter((e) => {
    const m = readMerge(e)
    return !m || !boxes.some((b) => overlaps(b, m))
  })
  if (keep.length === raw.length) return null
  return keep.length
    ? { op: 'setSheetProps', sheet: sheet.id, props: { merges: keep } }
    : { op: 'setSheetProps', sheet: sheet.id, props: {}, drop: ['merges'] }
}

// --- rows and columns inserted or deleted ------------------------------------

/**
 * The `merges` list after `count` rows (axis 'row') or columns (axis 'col')
 * are INSERTED before index `at` (count > 0) or DELETED starting at `at`
 * (count < 0). Pure; null when nothing changes.
 *
 * A merge is stored by ABSOLUTE position, so whatever moves cells when rows
 * or columns are inserted or deleted (gridshift.ts, in flight as PR #1135)
 * must move merges with them — or the anchor's value moves to a cell the
 * merge now covers, where it is hidden and reads as empty. Excel's rules:
 *
 *   * Insert before or at the merge's first row/column: it shifts whole.
 *   * Insert strictly inside it: it GROWS by the inserted count.
 *   * Insert after its last row/column: untouched.
 *   * Delete: it loses the deleted rows/columns it spans and shifts by those
 *     before it; deleted entirely — or down to one cell — it is gone.
 *
 * Entries this build cannot read are kept verbatim (READ DEFENSIVELY, WRITE
 * CONSERVATIVELY, above), and so are the unknown fields of those it moves.
 */
export function shiftMerges(
  raw: unknown, axis: 'row' | 'col', at: number, count: number,
): unknown[] | null {
  if (!Array.isArray(raw) || !raw.length || !count) return null
  const lo = axis === 'row' ? 'r0' : 'c0'
  const hi = axis === 'row' ? 'r1' : 'c1'
  let changed = false
  const out: unknown[] = []
  for (const e of raw) {
    const m = readMerge(e)
    if (!m) { out.push(e); continue }
    let a = m[lo] as number
    let b = m[hi] as number
    if (count > 0) {
      if (at <= a) { a += count; b += count } else if (at <= b) b += count
    } else {
      const d0 = at
      const d1 = at - count - 1   // inclusive last deleted index
      const before = Math.max(0, Math.min(d1, a - 1) - d0 + 1)
      const inside = Math.max(0, Math.min(d1, b) - Math.max(d0, a) + 1)
      a -= before
      b -= before + inside
      if (b < a) { changed = true; continue }   // deleted entirely
    }
    if (a === m[lo] && b === m[hi]) { out.push(e); continue }
    changed = true
    const moved = { ...(e as Record<string, unknown>), [lo]: a, [hi]: b }
    // down to one cell merges nothing — drop it, as Excel does
    if (readMerge(moved)) out.push(moved)
  }
  return changed ? out : null
}
