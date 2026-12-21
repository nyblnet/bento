// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A uniform-grid spatial hash: "which items are near this box?" without
// looking at every item.
//
// A drawing is an unbounded canvas that can hold thousands of items, and three
// things ask this question on every pointer move: hit testing, the marquee,
// and deciding what is on screen. A grid answers it in time that follows the
// size of the question, not the size of the drawing.
//
// The grid is an INDEX, never the truth. Cells only narrow the candidates;
// every answer is checked against the stored box, so a query returns exactly
// the items whose box touches it (edges included), each once, in id order.
// The order matters because callers pick "the first hit": it must not depend
// on the order items were inserted in.
//
// Pure: no DOM, no clock. Coordinates may be negative, a box may have no area.

import type { Box } from '../../kernel/src/geom.ts'

/** A box covering more cells than this is not rasterised: a frame the size of
 *  the whole drawing would otherwise write itself into every cell it covers,
 *  and be rewritten into all of them on every move. */
const OVERSIZE = 4096

interface Entry {
  /** the stored bounds, as two corners (a negative size is normalised) */
  x0: number; y0: number; x1: number; y1: number
  /** the cell range it is filed under; null = the oversize list */
  cells: [number, number, number, number] | null
}

export class Grid {
  private readonly cell: number
  private readonly items = new Map<string, Entry>()
  private readonly cells = new Map<string, Set<string>>()
  private readonly oversize = new Set<string>()

  constructor(cell = 256) {
    this.cell = Number.isFinite(cell) && cell > 0 ? cell : 256
  }

  /** The cell range a pair of corners covers, or null when it is too large to
   *  walk (or is not finite, which must never become a loop bound). */
  private range(x0: number, y0: number, x1: number, y1: number): [number, number, number, number] | null {
    const c = this.cell
    const i0 = Math.floor(x0 / c), j0 = Math.floor(y0 / c)
    const i1 = Math.floor(x1 / c), j1 = Math.floor(y1 / c)
    const n = (i1 - i0 + 1) * (j1 - j0 + 1)
    return n >= 1 && n <= OVERSIZE ? [i0, j0, i1, j1] : null
  }

  private file(id: string, r: [number, number, number, number] | null): void {
    if (!r) { this.oversize.add(id); return }
    for (let i = r[0]; i <= r[2]; i++) {
      for (let j = r[1]; j <= r[3]; j++) {
        const k = `${i},${j}`
        let set = this.cells.get(k)
        if (!set) this.cells.set(k, set = new Set())
        set.add(id)
      }
    }
  }

  private unfile(id: string, r: [number, number, number, number] | null): void {
    if (!r) { this.oversize.delete(id); return }
    for (let i = r[0]; i <= r[2]; i++) {
      for (let j = r[1]; j <= r[3]; j++) {
        const k = `${i},${j}`
        const set = this.cells.get(k)
        if (!set) continue
        set.delete(id)
        // An emptied cell is dropped, or a shape dragged across the canvas
        // would leave a trail of empty sets behind it for good.
        if (!set.size) this.cells.delete(k)
      }
    }
  }

  /** Insert an item, or move one that is already here. */
  set(id: string, box: Box): void {
    const x0 = Math.min(box.x, box.x + box.w), x1 = Math.max(box.x, box.x + box.w)
    const y0 = Math.min(box.y, box.y + box.h), y1 = Math.max(box.y, box.y + box.h)
    const next = this.range(x0, y0, x1, y1)
    const old = this.items.get(id)
    if (old) {
      const was = old.cells
      // A small move usually stays in the same cells: only the box changes.
      const stays = was && next
        ? was[0] === next[0] && was[1] === next[1] && was[2] === next[2] && was[3] === next[3]
        : was === next
      if (stays) { old.x0 = x0; old.y0 = y0; old.x1 = x1; old.y1 = y1; return }
      this.unfile(id, was)
    }
    this.items.set(id, { x0, y0, x1, y1, cells: next })
    this.file(id, next)
  }

  delete(id: string): void {
    const old = this.items.get(id)
    if (!old) return
    this.unfile(id, old.cells)
    this.items.delete(id)
  }

  /** The box an item is filed under. */
  get(id: string): Box | undefined {
    const e = this.items.get(id)
    return e && { x: e.x0, y: e.y0, w: e.x1 - e.x0, h: e.y1 - e.y0 }
  }

  has(id: string): boolean {
    return this.items.has(id)
  }

  /** The ids whose stored box touches `box` (sharing an edge or a corner
   *  counts), each once, sorted ascending by id. */
  query(box: Box): string[] {
    const x0 = Math.min(box.x, box.x + box.w), x1 = Math.max(box.x, box.x + box.w)
    const y0 = Math.min(box.y, box.y + box.h), y1 = Math.max(box.y, box.y + box.h)
    const out: string[] = []
    const test = (id: string): void => {
      const e = this.items.get(id)
      if (e && e.x0 <= x1 && x0 <= e.x1 && e.y0 <= y1 && y0 <= e.y1) out.push(id)
    }
    const r = this.range(x0, y0, x1, y1)
    // A question wider than the index is worth (more cells than a walk allows,
    // or more cells than there are items) is answered by reading every item.
    if (!r || (r[2] - r[0] + 1) * (r[3] - r[1] + 1) > this.items.size) {
      for (const id of this.items.keys()) test(id)
    } else {
      const seen = new Set<string>()
      for (let i = r[0]; i <= r[2]; i++) {
        for (let j = r[1]; j <= r[3]; j++) {
          const set = this.cells.get(`${i},${j}`)
          if (!set) continue
          for (const id of set) if (!seen.has(id)) { seen.add(id); test(id) }
        }
      }
      for (const id of this.oversize) test(id)
    }
    // The default sort compares UTF-16 code units: the same on every machine,
    // whatever the locale.
    return out.sort()
  }

  clear(): void {
    this.items.clear()
    this.cells.clear()
    this.oversize.clear()
  }

  get size(): number {
    return this.items.size
  }
}
