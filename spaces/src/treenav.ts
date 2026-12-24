// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// THE PAGE TREE'S KEYBOARD, as arithmetic over a flat list of rows.
//
// The sidebar draws the tree FLAT — one row per page, indented by depth — and
// stays that way: drag, drop, presence dots and the comment badge are all
// wired to that flat list, and nesting it into <ul role=group> would rewrite
// every one of them to buy markup a screen reader does not need. ARIA allows
// a flat tree outright: each treeitem carries aria-level, aria-setsize and
// aria-posinset, and that is the whole of what nesting would have told it.
//
// So the structure is DERIVED here from (depth, order), the same two facts the
// sidebar paints from: a row's parent is the nearest row ABOVE it that is
// shallower, and it has children when the row below it is deeper. Everything
// the WAI-ARIA tree pattern asks of the keys — ↑/↓ over visible rows, → to
// open or step in, ← to close or step out, Home/End, type-ahead — is a pure
// function of that list plus the set of collapsed ids, and is rigged in node
// (scripts/test-spaces-ctxmenu.ts) without a browser.
//
// Nothing here touches the DOM or the document. Collapsing is a VIEWER
// preference (ctxmenu.ts keeps it in localStorage), never part of the file:
// one reader folding a section must not fold it for everyone they share with.

export interface TreeRow {
  id: string
  depth: number
  /** what type-ahead matches against: the title as the sidebar shows it */
  label: string
}

/** Index of each row's parent row, or -1 for a top-level row. */
export function parentsOf(rows: readonly TreeRow[]): number[] {
  const out: number[] = []
  const stack: number[] = []
  rows.forEach((r, i) => {
    while (stack.length && rows[stack[stack.length - 1]].depth >= r.depth) stack.pop()
    out.push(stack.length ? stack[stack.length - 1] : -1)
    stack.push(i)
  })
  return out
}

/** Does row `i` own the rows after it? */
export const hasKids = (rows: readonly TreeRow[], i: number): boolean =>
  i >= 0 && i + 1 < rows.length && rows[i + 1].depth > rows[i].depth

/** Which rows are on screen: a row is hidden when any ancestor is collapsed. */
export function visibleRows(rows: readonly TreeRow[], collapsed: ReadonlySet<string>): boolean[] {
  const par = parentsOf(rows)
  const vis: boolean[] = []
  rows.forEach((_, i) => {
    const p = par[i]
    vis.push(p < 0 ? true : vis[p] && !collapsed.has(rows[p].id))
  })
  return vis
}

/**
 * aria-setsize / aria-posinset for each row: its place among its SIBLINGS,
 * which is what a screen reader announces as "3 of 7".
 */
export function siblingPositions(rows: readonly TreeRow[]): Array<{ size: number; pos: number }> {
  const par = parentsOf(rows)
  const groups = new Map<number, number[]>()
  par.forEach((p, i) => { const g = groups.get(p) ?? []; g.push(i); groups.set(p, g) })
  return rows.map((_, i) => {
    const g = groups.get(par[i])!
    return { size: g.length, pos: g.indexOf(i) + 1 }
  })
}

/** What a key asks the tree to do. `null` means the key is not the tree's. */
export type TreeMove =
  | { focus: number }
  | { expand: number }
  | { collapse: number; focus?: number }
  | { open: number }
  | null

/**
 * One key, from row `at`. Pure: the caller applies the answer.
 *
 * The WAI-ARIA tree pattern, key for key:
 *   ↓ / ↑      next / previous VISIBLE row; no wrap (a tree is not a menu)
 *   →          closed parent: open it · open parent: its first child · leaf: nothing
 *   ←          open parent: close it · otherwise: its parent
 *   Home / End first / last visible row
 *   Enter      open the page
 * Right-to-left chrome swaps the two horizontal arrows, as every RTL file
 * manager does: "inward" is the direction the indent grows.
 */
export function treeKey(
  rows: readonly TreeRow[], collapsed: ReadonlySet<string>, at: number, key: string,
  opts: { rtl?: boolean } = {},
): TreeMove {
  if (!rows.length) return null
  const vis = visibleRows(rows, collapsed)
  const k = opts.rtl ? (key === 'ArrowRight' ? 'ArrowLeft' : key === 'ArrowLeft' ? 'ArrowRight' : key) : key
  const step = (dir: 1 | -1): TreeMove => {
    for (let i = at + dir; i >= 0 && i < rows.length; i += dir) if (vis[i]) return { focus: i }
    return null
  }
  switch (k) {
    case 'ArrowDown': return step(1)
    case 'ArrowUp': return step(-1)
    case 'Home': { const i = vis.indexOf(true); return i >= 0 ? { focus: i } : null }
    case 'End': { const i = vis.lastIndexOf(true); return i >= 0 ? { focus: i } : null }
    case 'Enter': return at >= 0 ? { open: at } : null
    case 'ArrowRight': {
      if (!hasKids(rows, at)) return null
      if (collapsed.has(rows[at].id)) return { expand: at }
      return { focus: at + 1 }
    }
    case 'ArrowLeft': {
      if (hasKids(rows, at) && !collapsed.has(rows[at].id)) return { collapse: at }
      const p = parentsOf(rows)[at]
      return p >= 0 ? { focus: p } : null
    }
  }
  return null
}

/**
 * Type-ahead: the next visible row whose label starts with what was typed.
 *
 * One character searches from the row AFTER the current one, so pressing "p"
 * repeatedly walks every page starting with p. A longer buffer searches from
 * the current row itself, so "pr" after "p" stays put when the row it is on
 * still matches — the behaviour of every native list and of the APG example.
 * A buffer that is one letter repeated ("ppp") is treated as that letter
 * pressed again, for the same reason. Returns -1 when nothing matches.
 */
export function typeAhead(
  rows: readonly TreeRow[], collapsed: ReadonlySet<string>, at: number, buffer: string,
): number {
  const vis = visibleRows(rows, collapsed)
  const lower = (s: string) => s.toLocaleLowerCase().normalize('NFC')
  let q = lower(buffer)
  if (!q) return -1
  const same = [...q].every((c) => c === q[0])
  if (same) q = q[0]
  const from = q.length === 1 ? at + 1 : Math.max(0, at)
  const n = rows.length
  for (let k = 0; k < n; k++) {
    const i = (((from + k) % n) + n) % n
    if (vis[i] && lower(rows[i].label.trim()).startsWith(q)) return i
  }
  return -1
}
