#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The pure halves of spaces' right-click menus and page-tree keyboard.
//
//   node scripts/test-spaces-ctxmenu.ts
//
//  - ctxrules.ts  WHEN a right-click is ours and when it stays the browser's
//                 (spell-check over selected text, a link in prose, Shift).
//  - treenav.ts   the WAI-ARIA tree keys over the sidebar's FLAT rows:
//                 ↑/↓ skip folded branches, → opens then steps in, ← closes
//                 then steps out, Home/End, type-ahead, aria-setsize/posinset.
//  - pageops.ts   Duplicate (fresh ids, parents rewired inside the copy, the
//                 fields that must not travel dropped) and Move to (never into
//                 itself or its own subtree).
// The browser halves are scripts/test-spaces-ctxmenu-browser.mjs and
// scripts/test-spaces-a11y-browser.mjs.

import { wantsNative, isMenuKey, type CtxInput } from '../spaces/src/ctxrules.ts'
import {
  parentsOf, hasKids, visibleRows, siblingPositions, treeKey, typeAhead, type TreeRow,
} from '../spaces/src/treenav.ts'
import { subtreeIds, moveTargets, duplicatePages, duplicateIndex } from '../spaces/src/pageops.ts'
import type { Page } from '../spaces/src/model.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

// ---- ctxrules -----------------------------------------------------------------
console.log('\nctxrules — whose menu a right-click opens')
const base: CtxInput = { kind: 'block', shift: false, inField: false, onTextLink: false, onSelection: false }
ok(!wantsNative(base), 'a plain right-click on a block opens ours')
ok(wantsNative({ ...base, onSelection: true }), 'on SELECTED text: the browser (spelling, look up, copy)')
ok(wantsNative({ ...base, onTextLink: true }), 'on a link in prose: the browser (open in new tab, copy address)')
ok(wantsNative({ ...base, shift: true }), 'Shift held: the browser, the escape hatch')
ok(wantsNative({ ...base, inField: true }), 'in a text field: the browser')
ok(wantsNative({ ...base, kind: null }), 'nothing of ours under the pointer: the browser')
ok(!wantsNative({ ...base, kind: 'page', onSelection: true }), 'a tree row is ours even with a selection somewhere')
ok(!wantsNative({ ...base, kind: 'card', onTextLink: true }), 'a card is ours although its title is a link')
ok(!wantsNative({ ...base, kind: 'row', onTextLink: true }), 'a table row is ours although its first cell is a link')
ok(wantsNative({ ...base, kind: 'page', shift: true }), 'Shift still gives the browser on a tree row')
ok(wantsNative({ ...base, kind: 'canvas', onSelection: true }), 'a canvas with selected text under the pointer: the browser')
ok(isMenuKey({ key: 'ContextMenu', shiftKey: false }), 'the ContextMenu key opens it')
ok(isMenuKey({ key: 'F10', shiftKey: true }), 'Shift+F10 opens it')
ok(!isMenuKey({ key: 'F10', shiftKey: false }), 'F10 alone does not')
ok(!isMenuKey({ key: 'F10', shiftKey: true, metaKey: true }), '⇧⌘F10 is not the menu key')

// ---- treenav ------------------------------------------------------------------
// A  (0)
//   B  (1)
//     C (2)
//   D  (1)
// E  (0)
// Fig (0)
const rows: TreeRow[] = [
  { id: 'A', depth: 0, label: 'Alpha' },
  { id: 'B', depth: 1, label: 'Bravo' },
  { id: 'C', depth: 2, label: 'Charlie' },
  { id: 'D', depth: 1, label: 'Delta' },
  { id: 'E', depth: 0, label: 'Echo' },
  { id: 'F', depth: 0, label: 'Echelon' },
]
const none = new Set<string>()
console.log('\ntreenav — structure from (depth, order)')
ok(eq(parentsOf(rows), [-1, 0, 1, 0, -1, -1]), 'parents: nearest shallower row above')
ok(hasKids(rows, 0) && hasKids(rows, 1) && !hasKids(rows, 2) && !hasKids(rows, 3) && !hasKids(rows, 5), 'hasKids: only rows followed by a deeper row')
ok(eq(visibleRows(rows, new Set(['A'])), [true, false, false, false, true, true]), 'folding A hides its whole subtree')
ok(eq(visibleRows(rows, new Set(['B'])), [true, true, false, true, true, true]), 'folding B hides C only')
ok(eq(siblingPositions(rows), [
  { size: 3, pos: 1 }, { size: 2, pos: 1 }, { size: 1, pos: 1 }, { size: 2, pos: 2 }, { size: 3, pos: 2 }, { size: 3, pos: 3 },
]), 'setsize/posinset count siblings, not rows')

console.log('\ntreenav — keys')
ok(eq(treeKey(rows, none, 0, 'ArrowDown'), { focus: 1 }), '↓ from A → B')
ok(eq(treeKey(rows, new Set(['A']), 0, 'ArrowDown'), { focus: 4 }), '↓ from a folded A skips its subtree → E')
ok(treeKey(rows, none, 5, 'ArrowDown') === null, '↓ on the last row does not wrap')
ok(eq(treeKey(rows, none, 4, 'ArrowUp'), { focus: 3 }), '↑ from E → D')
ok(eq(treeKey(rows, new Set(['B']), 3, 'ArrowUp'), { focus: 1 }), '↑ from D past folded B\'s child → B')
ok(eq(treeKey(rows, none, 0, 'ArrowRight'), { focus: 1 }), '→ on an open parent steps to its first child')
ok(eq(treeKey(rows, new Set(['A']), 0, 'ArrowRight'), { expand: 0 }), '→ on a folded parent opens it')
ok(treeKey(rows, none, 2, 'ArrowRight') === null, '→ on a leaf does nothing')
ok(eq(treeKey(rows, none, 1, 'ArrowLeft'), { collapse: 1 }), '← on an open parent folds it')
ok(eq(treeKey(rows, new Set(['B']), 1, 'ArrowLeft'), { focus: 0 }), '← on a folded parent steps out to its parent')
ok(eq(treeKey(rows, none, 2, 'ArrowLeft'), { focus: 1 }), '← on a leaf steps out to its parent')
ok(treeKey(rows, none, 4, 'ArrowLeft') === null, '← on a top-level leaf does nothing')
ok(eq(treeKey(rows, none, 3, 'Home'), { focus: 0 }) && eq(treeKey(rows, none, 0, 'End'), { focus: 5 }), 'Home / End')
ok(eq(treeKey(rows, new Set(['A']), 4, 'Home'), { focus: 0 }), 'Home lands on a visible row')
ok(eq(treeKey(rows, none, 3, 'Enter'), { open: 3 }), 'Enter opens')
ok(eq(treeKey(rows, none, 0, 'ArrowLeft', { rtl: true }), { focus: 1 }), 'RTL: ← is inward (steps in)')
ok(eq(treeKey(rows, none, 1, 'ArrowRight', { rtl: true }), { collapse: 1 }), 'RTL: → is outward (folds)')
ok(treeKey(rows, none, 0, 'x') === null, 'a letter is not a tree move (type-ahead handles it)')

console.log('\ntreenav — type-ahead')
ok(typeAhead(rows, none, 0, 'e') === 4, '"e" from Alpha → Echo')
ok(typeAhead(rows, none, 4, 'e') === 5, '"e" again from Echo → Echelon (one letter walks the matches)')
ok(typeAhead(rows, none, 5, 'e') === 4, '"e" from Echelon wraps → Echo')
ok(typeAhead(rows, none, 4, 'ech') === 4, '"ech" from Echo stays on Echo (a longer buffer keeps a match)')
ok(typeAhead(rows, none, 4, 'eche') === 5, '"eche" moves to Echelon')
ok(typeAhead(rows, none, 4, 'eee') === 5, '"eee" is "e" pressed three times, not a word')
ok(typeAhead(rows, new Set(['A']), 0, 'c') === -1, 'a folded-away row is not found')
ok(typeAhead(rows, none, 0, 'CHAR') === 2, 'case-insensitive')
ok(typeAhead(rows, none, 0, 'zz') === -1, 'no match → -1')

// ---- pageops ------------------------------------------------------------------
const pg = (id: string, parent?: string, extra: Partial<Page> = {}): Page =>
  ({ id, title: id.toUpperCase(), ...(parent ? { parent } : {}), blocks: [{ id: `${id}-b1`, type: 'toggle', html: 'x' }, { id: `${id}-b2`, type: 'p', html: 'y', parent: `${id}-b1` }], ...extra } as Page)
const pages: Page[] = [
  pg('a'),
  pg('b', 'a', { journal: '2026-12-21', aliases: ['bee'], comments: [] as never, created: '2026-01-01', edited: '2026-02-02' }),
  pg('c', 'b'),
  pg('d'),
  pg('e', 'd', { archived: true }),
]
console.log('\npageops — subtree and move targets')
ok(eq(subtreeIds(pages, 'a'), ['a', 'b', 'c']), 'subtree of a: a, b, c')
ok(eq(subtreeIds(pages, 'zz'), []), 'an unknown page has no subtree')
const cyc: Page[] = [pg('x', 'y'), pg('y', 'x')]
ok(eq(subtreeIds(cyc, 'x'), ['x', 'y']), 'a parent cycle (two concurrent re-parents) terminates')
const tree = [{ page: pages[0], depth: 0 }, { page: pages[1], depth: 1 }, { page: pages[2], depth: 2 }, { page: pages[3], depth: 0 }, { page: pages[4], depth: 1 }]
ok(eq(moveTargets(tree, pages, 'b').map((r) => r.page.id), ['d']), 'b may move under d only: not itself, its child c, its parent a, or archived e')
ok(eq(moveTargets(tree, pages, 'a').map((r) => r.page.id), ['d']), 'a cannot move into its own subtree')

console.log('\npageops — duplicate')
let n = 0
const copies = duplicatePages(pages, 'b', { pageId: () => `P${++n}`, blockId: () => `B${++n}`, title: (x) => `${x} (copy)` })
ok(copies.length === 2, 'b and its child c are copied')
ok(copies[0].title === 'B (copy)' && copies[1].title === 'C', 'only the root copy is retitled')
ok(copies[0].parent === 'a', 'the root copy keeps the original parent (it is a sibling)')
ok(copies[1].parent === copies[0].id, 'the child copy hangs under the COPY, not the original')
const allIds = new Set([...pages.map((p) => p.id), ...pages.flatMap((p) => p.blocks.map((b) => b.id))])
ok(copies.every((c) => !allIds.has(c.id) && c.blocks.every((b) => !allIds.has(b.id))), 'every page and block id is fresh')
ok(copies.every((c) => c.blocks[1].parent === c.blocks[0].id), 'a nested block points at its parent\'s COPY')
ok(copies[0].journal === undefined && copies[0].aliases === undefined && copies[0].comments === undefined, 'journal date, aliases and threads do not travel')
ok(copies[0].created === undefined && copies[0].edited === undefined, 'created/edited do not travel')
ok(pages[1].title === 'B' && pages[1].blocks[0].id === 'b-b1' && pages[1].journal === '2026-12-21', 'the original is untouched')
// block-level threads, the journal's home page and an archived subpage
const thread = [{ id: 'c1', author: 'x', at: '2026-01-01', text: 'hi' }] as never
const deep: Page[] = [
  pg('h', undefined, { journalHome: true, archived: true, blocks: [{ id: 'h-b1', type: 'p', html: 'x', comments: thread }] }),
  pg('i', 'h'),
  pg('j', 'h', { archived: true }),
]
// the Trash (#1319): a deleted subpage stays out of the copy, and what was under it too
const binned = duplicatePages([
  { id: 'r', title: 'R', blocks: [] }, { id: 'k', title: 'K', parent: 'r', blocks: [] },
  { id: 'x', title: 'X', parent: 'r', trashed: { at: '2026-12-21T00:00:00Z' }, blocks: [] }, { id: 'xx', title: 'XX', parent: 'x', blocks: [] },
] as never, 'r', { pageId: () => `T${++n}`, blockId: () => `U${++n}`, title: (x) => x })
ok(binned.map((p) => p.title).join() === 'R,K', `a copy leaves out a subpage in the Trash, and its subpages (${binned.map((p) => p.title).join()})`)

const dd = duplicatePages(deep, 'h', { pageId: () => `Q${++n}`, blockId: () => `C${++n}`, title: (x) => `${x} (copy)` })
ok(dd[0].blocks[0].comments === undefined && deep[0].blocks[0].comments !== undefined, 'a BLOCK\'s threads do not travel either (the original keeps them)')
ok(dd[0].journalHome === undefined, 'the journal\'s home page is not duplicated as a second home')
ok(dd[0].archived === undefined, 'the copy of an archived page is in the sidebar')
ok(dd[1].archived === undefined && dd[2].archived === true, 'an archived SUBPAGE stays archived in the copy')
ok(duplicateIndex(pages, 'b') === 2, 'the copy goes straight after the original')
ok(duplicateIndex(pages, 'zz') === pages.length, 'an unknown page appends')

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
