#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces COLUMNS — the model, the format and the exits, in node.
//
//   node scripts/test-spaces.mjs columns
//
// (Bundled, not run directly: about.ts — the Markdown exporter — reaches the
// kernel's save and update modules, which node's strip-only loader cannot
// follow. The runner bundles it the way CI does.)
//
// WHAT THIS PROVES, and the browser half (test-spaces-columns-browser.mjs)
// proves the gestures on the built shell:
//
//   1. every operation (columns.ts) leaves the page WELL-FORMED — pre-order, a
//      column only ever directly in a layout, no layout inside a column, every
//      block inside its parent's span — and does what it says: a side drop
//      wraps or adds a column, the last block out of a column takes the column
//      with it, one column left dissolves the layout, a refusal moves nothing;
//   2. widths: whatever a file holds normalises to shares that sum to 1, none
//      under the floor; even shares are stored as NOTHING;
//   3. Markdown: `::: columns` / `::: column` / `::: {.column width="60%"}` out
//      and back, Pandoc's spellings in, and every other `:::` left as text;
//   4. THE OLDER-BUILD PATH, in the model: a build with no `columns` type keeps
//      the blocks, their parents and their order through load and re-save
//      (the rendering half is measured in the browser rig);
//   5. collaboration: two people editing in two columns converge, on the
//      kernel's own CRDT, with both edits kept;
//   6. a deck: the columns come out side by side on one slide, in proportion,
//      and in sequence when they would not fit.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { SPEC, MENU_SPECS, mdLayout } from '../spaces/src/blocks.ts'
import { insertItems, unplacedTypes } from '../spaces/src/inserts.ts'
import { canOutdent, indentTarget } from '../spaces/src/nesting.ts'
import { toMarkdown } from '../spaces/src/about.ts'
import { parseNote } from '../spaces/src/markdown.ts'
import { pageToDeck } from '../spaces/src/todeck.ts'
import { Store } from '../spaces/src/store.ts'
import { parseDoc, effectiveParents, defaultTheme, type Block, type Page, type SpacesDoc } from '../spaces/src/model.ts'
import { SyncEngine } from '../kernel/src/sync/crdt.ts'
import { SPACES_SHAPE } from '../spaces/src/sync/crdt.ts'
import type * as Columns from '../spaces/src/columns.ts'

// the runner runs every rig from the repository root (bundled rigs live in a
// temporary directory, so import.meta.url would point there)
const root = process.cwd()
let checks = 0
let failures = 0
function ok(cond: boolean, msg: string, detail?: unknown) {
  checks++
  if (cond) { console.log(`  ok    ${msg}`); return }
  failures++
  console.log(`  FAIL  ${msg}`)
  if (detail !== undefined) console.log(`          ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
}

let n = 0
const b = (type: string, extra: Partial<Block> = {}): Block => ({ id: `x${++n}`, type, html: '', ...extra })
const p = (html: string, extra: Partial<Block> = {}): Block => b('p', { html, ...extra })
const ids = (blocks: Block[]) => blocks.map((x) => x.id)
const shape = (blocks: Block[]) => blocks.map((x) => `${x.id}${x.parent ? `<${x.parent}` : ''}`).join(' ')
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))

/**
 * The page as the RENDERER sees it (render.ts renderBlocks' container stack):
 * a block whose parent is not open on the stack falls out to the top level, so
 * "well-formed" is "every parent is open when its child arrives" — plus the
 * two rules this feature adds: a column sits directly in a layout, and no
 * layout is inside a column.
 */
function wellFormed(blocks: Block[]): string | null {
  const stack: Block[] = []
  const seen = new Set<string>()
  for (const x of blocks) {
    if (seen.has(x.id)) return `duplicate id ${x.id}`
    seen.add(x.id)
    if (x.parent !== undefined) {
      while (stack.length && stack[stack.length - 1].id !== x.parent) stack.pop()
      if (!stack.length) return `${x.id}'s parent ${x.parent} is not open where it is`
    } else stack.length = 0
    if (x.type === COLUMN && stack[stack.length - 1]?.type !== LAYOUT) return `column ${x.id} is not directly in a layout`
    if (x.type === LAYOUT && stack.some((s) => s.type === COLUMN)) return `layout ${x.id} is inside a column`
    stack.push(x)
  }
  return null
}

// ---------------------------------------------------------------------------
console.log('\nthe registry: two container types, one of them never offered alone')
{
  const lay = SPEC.get('columns'), col = SPEC.get('column')
  ok(lay?.container === 'always' && col?.container === 'always', 'columns and column are both always-open containers (render.ts opens a body for each)')
  ok(!!col?.unlisted && !MENU_SPECS.some((s) => s.type === 'column'), 'a lone column is not in any menu — it only exists as part of a layout')
  ok(!unplacedTypes().length, 'every listed type is placed in an insert family', unplacedTypes())
  const keys = insertItems().filter((i) => i.type === 'columns').map((i) => i.key)
  ok(keys.join() === 'columns:2,columns:3,columns:4', '/ and the bar offer 2, 3 and 4 columns', keys)
}

// columns.ts is loaded at RUN time, from the checkout, after the registry rows
// above have printed: so a build without the feature reports those rows red
// instead of failing to bundle with nothing printed.
const {
  LAYOUT, COLUMN, MAX_COLUMNS, MIN_SHARE, shares, writeShares, widthPct, dragGap, insertLayout, columnsFromBlock,
  layoutSpot, sideAim, canSideDrop, sideDrop, moveNear, canMoveNear, dissolve, addColumn, fillColumn, evenOut,
  removeLayout, removeColumn, backspaceAt, columnsOf, countFromKey, spanEnd, lineAfter, afterLayout,
} = await import(pathToFileURL(join(root, 'spaces/src/columns.ts')).href) as typeof Columns

// the instrument first: a checker that cannot fail proves nothing
ok(!!wellFormed([p('a', { id: 'q' }), p('b', { parent: 'q' }), p('c'), p('d', { parent: 'q' })]), 'wellFormed flags a child that is not inside its parent\'s span')
ok(!!wellFormed([b(COLUMN, { id: 'lonely' })]) && !!wellFormed([b(LAYOUT, { id: 'o' }), b(COLUMN, { id: 'oc', parent: 'o' }), b(LAYOUT, { parent: 'oc' })]),
  'wellFormed flags a column outside a layout, and a layout inside a column')

// ---------------------------------------------------------------------------
console.log('\nmaking a layout')
{
  ok(countFromKey('columns:3') === 3 && countFromKey('columns:9') === MAX_COLUMNS && countFromKey('columns') === 2,
    'the count the / menu asks for is read back from its key, and clamped to 2…5')
  const blocks = [p('a'), p('b')]
  const built = insertLayout(blocks, 3, 1, undefined)
  ok(columnsOf(blocks, built.layout).length === 3 && built.firsts.length === 3, 'insertLayout: three columns, each with a first line to type in')
  ok(!wellFormed(blocks), 'and the page is well-formed', wellFormed(blocks))
  ok(blocks[0].html === 'a' && blocks[blocks.length - 1].html === 'b', 'it lands where it was asked, between the blocks around it')

  // `/columns` on a block: the block becomes column one's first line, subtree and all
  const host = p('turn me', { id: 'host' })
  const kid = p('my child', { parent: 'host' })
  const page = [p('above'), host, kid, p('below')]
  const made = columnsFromBlock(page, 'host', 2)!
  ok(page.find((x) => x.id === 'host')!.parent === made.columns[0] && made.firsts[0] === 'host',
    '/columns: the block it was typed on becomes the first thing in column one (and keeps its id)')
  ok(page.find((x) => x.id === kid.id)!.parent === 'host', 'its subtree travels with it')
  ok(!wellFormed(page), 'well-formed', wellFormed(page))

  // NEVER NESTED: asked from inside a column, the new layout goes after the outer one
  const inner = made.firsts[1]
  const before = page.length
  const again = columnsFromBlock(page, inner, 2)!
  const outerAt = page.findIndex((x) => x.id === made.layout)
  const newAt = page.findIndex((x) => x.id === again.layout)
  ok(page.find((x) => x.id === again.layout)!.parent === undefined && newAt === spanEnd(page, outerAt),
    'asked from inside a column, a new layout goes AFTER the outer layout, never inside it')
  ok(page.length === before + 5 && !wellFormed(page), 'the block it was asked from stays in its column; the page is well-formed', wellFormed(page))
  const spot = layoutSpot(page, inner)
  ok(spot.parent === undefined, 'layoutSpot never names a column as the parent of a layout')
}

// ---------------------------------------------------------------------------
console.log('\na side drop: two blocks become two columns')
{
  const mk = () => [p('A', { id: 'A' }), p('B', { id: 'B' }), p('C', { id: 'C' }), p('C child', { id: 'Cc', parent: 'C' })]
  for (const side of ['left', 'right'] as const) {
    const page = mk()
    const r = sideDrop(page, 'C', 'A', side)
    const lay = page.find((x) => x.type === LAYOUT)!
    const cols = columnsOf(page, lay.id)
    const order = cols.map((c) => page.filter((x) => x.parent === c.id).map((x) => x.id).join())
    ok(r.ok && cols.length === 2 && order.join('|') === (side === 'left' ? 'C|A' : 'A|C'),
      `dropped on the ${side} edge: a layout of two columns, the dragged block on the ${side}`, order)
    ok(page.find((x) => x.id === 'Cc')!.parent === 'C', 'the dragged block brings its subtree')
    ok(page[0].id === lay.id && page[page.length - 1].id === 'B', 'the layout takes the target\'s place; the rest of the page is untouched')
    ok(!wellFormed(page), 'well-formed', wellFormed(page))
  }

  // into an existing layout: a third column, beside the target's column
  const page = mk()
  sideDrop(page, 'C', 'A', 'right')
  const lay = page.find((x) => x.type === LAYOUT)!.id
  const aim = sideAim(page, 'A')
  ok(aim?.kind === 'add' && aim.layout === lay, 'beside a block that is already in a layout, the aim is a NEW COLUMN of that layout')
  const r = sideDrop(page, 'B', 'A', 'right')
  const cols = columnsOf(page, lay)
  ok(r.ok && cols.length === 3 && page.filter((x) => x.parent === cols[1].id).map((x) => x.id).join() === 'B',
    'a third column, right beside the target\'s column', shape(page))
  ok(!wellFormed(page), 'well-formed', wellFormed(page))

  // a callout's line: the whole callout is what gets wrapped
  const withCallout = [b('callout', { id: 'K', html: 'box' }), p('inside', { id: 'Ki', parent: 'K' }), p('D', { id: 'D' })]
  const a2 = sideAim(withCallout, 'Ki')
  ok(a2?.kind === 'wrap' && a2.anchor === 'K', 'beside a line inside a callout, the CALLOUT is wrapped, not the line')
  sideDrop(withCallout, 'D', 'Ki', 'right')
  ok(!wellFormed(withCallout) && withCallout.find((x) => x.id === 'Ki')!.parent === 'K', 'and the callout keeps its body', shape(withCallout))
}

// ---------------------------------------------------------------------------
console.log('\nrefusals move nothing')
{
  const five = [b(LAYOUT, { id: 'L' })]
  for (let i = 1; i <= MAX_COLUMNS; i++) five.push(b(COLUMN, { id: `C${i}`, parent: 'L' }), p(`in ${i}`, { id: `in${i}`, parent: `C${i}` }))
  five.push(p('outside', { id: 'out' }))
  const snap = JSON.stringify(five)
  ok(canSideDrop(five, 'out', 'in2') === 'full', `a layout holds ${MAX_COLUMNS} columns at most`)
  const r = sideDrop(five, 'out', 'in2', 'left')
  ok(!r.ok && JSON.stringify(five) === snap, 'and a refused drop changes nothing at all')
  // …but a block moving WITHIN the full layout, out of a column it empties, is fine
  ok(canSideDrop(five, 'in5', 'in1') === null, 'moving the only block of a column beside another column of the same full layout is allowed (its own column goes)')
  const page = [p('X', { id: 'X' }), b(LAYOUT, { id: 'L' }), b(COLUMN, { id: 'C1', parent: 'L' }), p('a', { id: 'a', parent: 'C1' }),
    b(COLUMN, { id: 'C2', parent: 'L' }), p('b', { id: 'b', parent: 'C2' })]
  ok(canSideDrop(page, 'L', 'X') === 'nested', 'a layout dropped beside a block would nest layouts — refused')
  ok(canSideDrop(page, 'X', 'X') === 'self', 'beside itself — refused')
  const two = [...page, b(LAYOUT, { id: 'M' }), b(COLUMN, { id: 'M1', parent: 'M' }), p('m', { id: 'm', parent: 'M1' })]
  ok(canMoveNear(two, 'L', 'm') === 'nested' && canMoveNear(two, 'L', 'M1') === 'nested', 'a layout dragged INTO another layout\'s column — refused')
  ok(canMoveNear(page, 'L', 'a') === 'inside', 'a layout dropped on its own contents — refused')
  ok(canMoveNear(page, 'C1', 'X') === 'nested', 'a column on its own never moves out of its layout')
  ok(canMoveNear(page, 'L', 'X') === null && canMoveNear(two, 'M', 'X') === null, 'but a whole layout moves above or below an ordinary block')
}

// ---------------------------------------------------------------------------
console.log('\ndragging out: the empty column goes, one column left dissolves')
{
  const mk = () => [p('X', { id: 'X' }), b(LAYOUT, { id: 'L' }),
    b(COLUMN, { id: 'C1', parent: 'L' }), p('a1', { id: 'a1', parent: 'C1' }), p('a2', { id: 'a2', parent: 'C1' }),
    b(COLUMN, { id: 'C2', parent: 'L', weight: 0.3 }), p('b1', { id: 'b1', parent: 'C2' }),
    b(COLUMN, { id: 'C3', parent: 'L' }), p('c1', { id: 'c1', parent: 'C3' }), p('Y', { id: 'Y' })]
  let page = mk()
  let r = moveNear(page, 'b1', 'Y', 'after')
  ok(r.ok && !page.some((x) => x.id === 'C2') && columnsOf(page, 'L').length === 2, 'the last block out of a column takes the column with it')
  ok(page.find((x) => x.id === 'b1')!.parent === undefined && page[page.length - 1].id === 'b1', 'and the block stops belonging to it: it is a plain block after Y')
  ok(!wellFormed(page), 'well-formed', wellFormed(page))
  r = moveNear(page, 'c1', 'X', 'before')
  ok(r.ok && r.dissolved.join() === 'L' && !page.some((x) => x.type === LAYOUT || x.type === COLUMN),
    'one column left: the layout dissolves back into plain blocks', shape(page))
  ok(ids(page).join() === 'c1,X,a1,a2,Y,b1' && page.every((x) => x.parent === undefined), 'every remaining block in order, at the top level', ids(page))

  page = mk()
  r = moveNear(page, 'X', 'C2', 'into')
  ok(r.ok && page.filter((x) => x.parent === 'C2').map((x) => x.id).join() === 'b1,X', 'into a column: the end of that column', shape(page))
  r = moveNear(page, 'Y', 'a1', 'before')
  ok(r.ok && page.filter((x) => x.parent === 'C1').map((x) => x.id).join() === 'Y,a1,a2', 'before a block in a column: into the column, above it')
  ok(!wellFormed(page), 'well-formed', wellFormed(page))
  // a whole layout moves as one
  page = mk()
  r = moveNear(page, 'L', 'Y', 'after')
  ok(r.ok && page[0].id === 'X' && page[1].id === 'Y' && page[2].id === 'L' && !wellFormed(page), 'a whole layout moves with everything in it', shape(page))
}

// ---------------------------------------------------------------------------
console.log('\nunwrap, add, fill, even out, delete')
{
  const page = [b(LAYOUT, { id: 'L' }), b(COLUMN, { id: 'C1', parent: 'L', weight: 2 }), p('a', { id: 'a', parent: 'C1' }),
    b('bullet', { id: 'a2', html: 'li', parent: 'C1' }), b('bullet', { id: 'a3', html: 'nested', parent: 'a2' }),
    b(COLUMN, { id: 'C2', parent: 'L', weight: 1 }), p('b', { id: 'b', parent: 'C2' }), p('after', { id: 'z' })]
  const added = addColumn(page, 'L')!
  ok(columnsOf(page, 'L').length === 3 && page.find((x) => x.id === added)!.type === 'p', 'Add a column: a third, with a line to type in')
  const third = columnsOf(page, 'L')[2]
  ok(Math.abs(shares(columnsOf(page, 'L'))[2] - 1 / 3) < 0.02, 'a new column next to dragged ones takes an even share; the others keep their proportion', shares(columnsOf(page, 'L')))
  page.splice(page.findIndex((x) => x.id === added), 1)
  const fill = fillColumn(page, third.id)!
  ok(page.find((x) => x.id === fill)!.parent === third.id, 'an empty column gets a first line on request')
  evenOut(page, 'L')
  ok(columnsOf(page, 'L').every((c) => c.weight === undefined), 'Make the columns even: every weight removed, not set to equal numbers')
  const first = dissolve(page, 'L')
  ok(first === 'a' && ids(page).join() === `a,a2,a3,b,${fill},z` && page.find((x) => x.id === 'a3')!.parent === 'a2'
    && ['a', 'a2', 'b', fill].every((id) => page.find((x) => x.id === id)!.parent === undefined),
    'Unwrap: every column\'s blocks in order, at the layout\'s level, nesting inside them kept', shape(page))
  const tail = [b('callout', { id: 'K', html: 'box' }), b(LAYOUT, { id: 'T', parent: 'K' }), b(COLUMN, { id: 'T1', parent: 'T' }), p('in', { parent: 'T1' })]
  const below = lineAfter(tail, 'T')!
  ok(tail[tail.length - 1].id === below && tail[tail.length - 1].parent === 'K' && !wellFormed(tail),
    'Add a block below: a line after the whole layout, at the layout\'s own level (here, still in its callout)')
  const gone = [b(LAYOUT, { id: 'L' }), b(COLUMN, { id: 'C', parent: 'L' }), p('x', { parent: 'C' }), p('keep', { id: 'k' })]
  removeLayout(gone, 'L')
  ok(ids(gone).join() === 'k', 'Delete: the layout and everything in it, nothing else')
}

// ---------------------------------------------------------------------------
console.log('\nkeys: Tab stays in a column, ⇧⇥ cannot leave it, ⌫ never merges across a column')
{
  const page = [b(LAYOUT, { id: 'L' }), b(COLUMN, { id: 'C1', parent: 'L' }), p('a', { id: 'a', parent: 'C1' }), p('', { id: 'e', parent: 'C1' }),
    b(COLUMN, { id: 'C2', parent: 'L' }), p('', { id: 'only', parent: 'C2' })]
  ok(!indentTarget(page, 'a').ok, 'Tab on a column\'s first block is refused (nothing above it IN the column) — it never nests under the column\'s neighbour')
  const tab = indentTarget(page, 'e')
  ok(tab.ok && tab.parent === 'a', 'Tab on a later block nests under the one above, inside the same column')
  ok(!canOutdent(effectiveParents({ blocks: page } as Page), 'a', page), '⇧⇥ on a block directly in a column does not apply')
  ok(canOutdent(effectiveParents({ blocks: page } as Page), 'a'), '(without the blocks, canOutdent keeps its old answer)')
  ok(backspaceAt(page, 'a', false) === 'stay', '⌫ at the start of a column\'s first line with words: nothing (no merge into the column)')
  ok(backspaceAt(page, 'e', true) === null, '⌫ on a later line: the editor\'s own merge applies')
  ok(backspaceAt(page, 'only', true) === 'column', '⌫ on the only, empty line of a column: the column goes')
  const dissolved = removeColumn(page, 'C2')
  ok(dissolved === 'L' && ids(page).join() === 'a,e' && page.every((x) => x.parent === undefined), 'and with one column left the layout dissolves')
}
try {
  // THE LINE BELOW A LAYOUT: its previous sibling is the layout, and its
  // previous block is the bottom of the last column
  const page = [b(LAYOUT, { id: 'L' }), b(COLUMN, { id: 'C1', parent: 'L' }), p('a', { id: 'a', parent: 'C1' }),
    b(COLUMN, { id: 'C2', parent: 'L' }), p('w', { id: 'w', parent: 'C2' }), p('z', { id: 'z' }), p('y', { id: 'y' })]
  const tab = indentTarget(page, 'z')
  ok(!tab.ok && tab.why === 'layout', 'Tab on the line below a layout is refused (it would sit in the layout, in no column)')
  const tab2 = indentTarget(page, 'y')
  ok(tab2.ok && tab2.parent === 'z', '…and the line below THAT nests under it as usual')
  if (typeof afterLayout !== 'function') throw new Error('columns.ts has no afterLayout')
  ok(afterLayout(page, 'z')?.prev === 'w', '⌫ at the start of the line below a layout: no merge, the caret steps to the last column\'s last line')
  ok(afterLayout(page, 'y') === null && afterLayout(page, 'w') === null && afterLayout(page, 'a') === null, '…and nowhere else (the editor\'s own ⌫ applies)')
  const empty = [b(LAYOUT, { id: 'L' }), b(COLUMN, { id: 'C1', parent: 'L' }), p('a', { id: 'a', parent: 'C1' }), b(COLUMN, { id: 'C2', parent: 'L' }), p('z', { id: 'z' })]
  const aft = afterLayout(empty, 'z')
  ok(!!aft && aft.prev === undefined, 'below an EMPTY last column the block before is the column: no merge, and no line to step to')
} catch (e) { ok(false, 'the line below a layout: ⌫ never merges up into a column', String(e)) }

// ---------------------------------------------------------------------------
console.log('\nwidths: weights are relative, normalised, floored, and equal ones are not stored')
{
  const col = (weight?: unknown) => ({ id: `w${++n}`, type: COLUMN, weight } as Block)
  const close = (a: number[], want: number[]) => a.length === want.length && a.every((x, i) => Math.abs(x - want[i]) < 1e-6)
  ok(close(shares([col(), col()]), [0.5, 0.5]), 'no weights: even')
  ok(close(shares([col(2), col(1), col(1)]), [0.5, 0.25, 0.25]), 'relative: 2:1:1')
  ok(close(shares([col(0.6), col()]), [0.5, 0.5]), 'a column with no weight takes the MEAN of the others')
  ok(close(shares([col(3), col(), col(1)]), [0.5, 2 / 6, 1 / 6]), '…including among several')
  const junk = shares([col('wide'), col(NaN), col(-1), col(0), col(Infinity)])
  ok(close(junk, [0.2, 0.2, 0.2, 0.2, 0.2]), 'strings, NaN, negatives, zero and Infinity are all "no weight"', junk)
  const tiny = shares([col(1000), col(0.001)])
  ok(Math.abs(tiny[1] - MIN_SHARE) < 1e-9 && Math.abs(tiny[0] + tiny[1] - 1) < 1e-9, `no column under ${MIN_SHARE * 100}% — a column you cannot click into is lost`, tiny)
  const cols = [col(), col(), col()]
  writeShares(cols, [0.5, 0.25, 0.25])
  ok(cols.map((c) => c.weight).join() === '0.5,0.25,0.25', 'writeShares stores four-place fractions')
  ok(widthPct([...cols], cols[0]) === undefined, 'a column outside a page has no width to export')
  writeShares(cols, [1 / 3, 1 / 3, 1 / 3])
  ok(cols.every((c) => !('weight' in c)), 'EVEN shares are stored as no field at all — byte-identical to an undragged layout')
  const d = dragGap([0.5, 0.25, 0.25], 0, 0.4)
  ok(Math.abs(d[0] - 0.65) < 1e-9 && Math.abs(d[1] - 0.1) < 1e-9 && d[2] === 0.25, 'dragging a gap trades width between its two neighbours only, stopping at the floor', d)
  const lay = [b(LAYOUT, { id: 'L' }), b(COLUMN, { id: 'C1', parent: 'L', weight: 0.6 }), b(COLUMN, { id: 'C2', parent: 'L', weight: 0.4 })]
  ok(widthPct(lay, lay[1]) === 60 && widthPct(lay, lay[2]) === 40, 'widthPct: the export\'s whole percentages')
}

// ---------------------------------------------------------------------------
console.log('\nMarkdown: the reserved fenced divs, out and back')
const docOf = (pages: Page[]): SpacesDoc =>
  ({ format: 'bento/spaces', version: 1, docId: 'd', title: 'T', theme: defaultTheme(), pages } as SpacesDoc)
{
  const blocks = [p('before'), b(LAYOUT, { id: 'L' }), b(COLUMN, { id: 'C1', parent: 'L', weight: 0.6 }), b('h3', { html: 'Left', parent: 'C1' }),
    b(COLUMN, { id: 'C2', parent: 'L', weight: 0.4 }), b('todo', { html: 'task', done: true, parent: 'C2' }), p('after')]
  const md = toMarkdown(new Store(docOf([{ id: 'pg', title: 'Page', blocks }]) as never) as never)
  ok(md.includes('::: columns\n\n::: {.column width="60%"}\n\n### Left\n\n:::\n\n::: {.column width="40%"}\n\n- [x] task\n\n:::\n\n:::'),
    'exports as Pandoc fenced divs: `::: columns`, a `{.column width=…}` per column, a `:::` closing each', md)
  ok(/before\n\n::: columns/.test(md) && /:::\n\nafter/.test(md), 'separated from the blocks around it by blank lines, as Pandoc asks')
  const back = parseNote(md.replace(/^# Page\n\n/, ''), 'Page').blocks
  const lay = back.find((x) => x.type === LAYOUT)!
  const cols = columnsOf(back, lay.id)
  ok(cols.length === 2 && cols[0].weight === 0.6 && cols[1].weight === 0.4, 'and reads back: two columns, the widths as weights')
  ok(back.find((x) => x.html === 'Left')!.parent === cols[0].id && back.find((x) => x.type === 'todo')!.parent === cols[1].id,
    'each block back in its column')
  ok(back[back.length - 1].html === 'after' && back[back.length - 1].parent === undefined, 'and the line after the layout is outside it')
  const even = [b(LAYOUT, { id: 'E' }), b(COLUMN, { id: 'E1', parent: 'E' }), p('x', { parent: 'E1' }), b(COLUMN, { id: 'E2', parent: 'E' }), p('y', { parent: 'E2' })]
  const md2 = toMarkdown(new Store(docOf([{ id: 'pg', title: 'Page', blocks: even }]) as never) as never)
  ok(md2.includes('::: column\n\nx') && !md2.includes('width='), 'even columns write a bare `::: column` and no width')

  // the spellings other tools write
  const read = (text: string) => parseNote(text, 'N').blocks
  const pandoc = read(':::: {.columns}\n::: {.column width="30%"}\none\n:::\n::: {.column width="70%"}\ntwo\n:::\n::::\n')
  ok(pandoc.filter((x) => x.type === COLUMN).map((x) => x.weight).join() === '0.3,0.7' && !wellFormed(pandoc),
    'Pandoc\'s own spelling — braces, a class, more colons on the outer fence', shape(pandoc))
  const forgot = read('::: columns\n::: column\none\n::: column\ntwo\n:::\n:::\nafter\n')
  ok(forgot.filter((x) => x.type === COLUMN).length === 2 && forgot[forgot.length - 1].parent === undefined && !wellFormed(forgot),
    'a column opened before the last one closed closes it first (the closer hand-written files forget)', shape(forgot))
  const other = read('::: warning\nCareful.\n:::\n')
  ok(other.every((x) => x.type === 'p') && other.map((x) => x.html).join('|').includes('::: warning'),
    'any OTHER fenced div (`::: warning`, a `:::hero`) stays the text it was', other.map((x) => x.html))
  const stray = read('text\n\n:::\n')
  ok(stray.some((x) => x.html === ':::'), 'a closer with nothing open stays text')
  const lone = read('::: column\nx\n:::\n')
  ok(!lone.some((x) => x.type === COLUMN), 'a `::: column` outside a layout is not a column (it would have nowhere to be one)')
  const injected = read('::: {.column width="40%" onclick="x()"}\n')
  ok(!injected.some((x) => 'onclick' in x), 'nothing but the width is read from the attributes')
  // an imported file is attacker-controlled: one long `:::` line must not cost
  // seconds (the one-pattern reader backtracked quadratically: 1.7 s at 40k)
  const t0 = performance.now()
  const long = read(':::a' + ' '.repeat(60_000) + 'b\n')
  const ms = performance.now() - t0
  ok(ms < 500 && long.length === 1, 'a 60 000-character `:::` line is read in linear time', Math.round(ms))
  const spaced = read(':::   columns   :::\n::: column :\nx\n:::\n:::\n')
  ok(spaced.filter((x) => x.type === COLUMN).length === 1 && spaced.some((x) => x.type === LAYOUT), 'trailing colons and spaces around the class are still read')
  const quoted = mdLayout([b('callout', { id: 'K', html: 'k' }), b(LAYOUT, { id: 'Q', parent: 'K' }), b(COLUMN, { id: 'Q1', parent: 'Q' }), p('in', { parent: 'Q1' })])
  ok(quoted[3].close.map((c) => c.line).filter(Boolean).join() === ':::,:::' && quoted[3].close.every((c) => c.quote === '> '),
    'inside a callout, the closers carry the alert\'s `> ` too')
}

// ---------------------------------------------------------------------------
console.log('\nTHE OLDER BUILD: a file with columns, read by a build that has no such type')
{
  // A build without the two types sees them as UNKNOWN. Simulated faithfully by
  // renaming them to types no build has: the load path, the parent rule and the
  // exporter treat any unknown type identically, and that code is not changed
  // by this feature (the source check below). What it RENDERS is measured in
  // the browser rig, on the built shell.
  const future = (t: string) => (t === LAYOUT ? 'columns-from-the-future' : t === COLUMN ? 'column-from-the-future' : t)
  const blocks = [p('before', { id: 'a' }), b(LAYOUT, { id: 'L' }), b(COLUMN, { id: 'C1', parent: 'L', weight: 0.7 }), p('left', { id: 'l', parent: 'C1' }),
    b(COLUMN, { id: 'C2', parent: 'L' }), b('bullet', { id: 'r', html: 'right', parent: 'C2' }), p('after', { id: 'z' })]
  const old = blocks.map((x) => ({ ...x, type: future(x.type) }))
  const file = JSON.stringify(docOf([{ id: 'pg', title: 'Page', blocks: old }]))
  const loaded = parseDoc(file)
  const got = loaded.ok ? loaded.doc.pages[0].blocks : []
  ok(loaded.ok && JSON.stringify(got) === JSON.stringify(old), 'load keeps every block of an unknown container type, with its fields (weight included) and its children\'s parents', got)
  const eff = effectiveParents({ blocks: got } as Page)
  ok(eff.get('l') === 'C1' && eff.get('r') === 'C2', 'the children still belong to their (unknown) columns by the one parent rule — nothing is orphaned or re-homed')
  const resaved = parseDoc(JSON.stringify(loaded.ok ? loaded.doc : {}))
  ok(resaved.ok && JSON.stringify(resaved.doc.pages[0].blocks) === JSON.stringify(old), 'and a re-save is the same bytes: lossless')
  const md = toMarkdown(new Store(docOf([{ id: 'pg', title: 'Page', blocks: old }]) as never) as never)
  ok(['before', 'left', 'right', 'after'].every((w) => md.includes(w)) && md.indexOf('left') < md.indexOf('right'),
    'its Markdown export carries every word, in sequence (column one, then column two)', md)
  // the code that makes an unknown container's children fall out to the top
  // level is the renderer's stack and its default case: pin that it is still
  // registry-driven, so an unknown type opens no body
  const render = readFileSync(join(root, 'spaces/src/render.ts'), 'utf8')
  ok(/const container = SPEC\.get\(b\.type\)\?\.container \?\? \(th \? 'fold' : undefined\)/.test(render) && /default:\s*\n[\s\S]{0,900}?\n      hostAndAnswer\(el, b, opts, calc\)/.test(render),
    'render.ts still opens a body only for a REGISTERED container, and draws an unknown type as its html')
  // and the NEW build, reading a column an older build typed into, keeps that text
  const typed = [b(LAYOUT, { id: 'L' }), b(COLUMN, { id: 'C', parent: 'L', html: 'typed in an old build' }), p('x', { parent: 'C' })]
  const md2 = toMarkdown(new Store(docOf([{ id: 'pg', title: 'Page', blocks: typed }]) as never) as never)
  ok(md2.includes('::: column\ntyped in an old build'), 'a column\'s own html (an older build drew it as a line, and someone typed) is exported, never dropped')
}

// ---------------------------------------------------------------------------
console.log('\ncollaboration: two people, two columns, one result')
{
  class SpacesSync extends SyncEngine { constructor(actor: string) { super(actor, SPACES_SHAPE) } }
  type Doc = SpacesDoc
  class Replica {
    doc: Doc; state: SpacesSync; shadow: string
    constructor(actor: string, doc: Doc) { this.doc = doc; this.state = new SpacesSync(actor); this.state.adopt(this.doc as never); this.shadow = JSON.stringify(doc) }
    mutate(fn: (d: Doc) => void) { fn(this.doc); const ops = this.state.diff(JSON.parse(this.shadow), this.doc as never, { text: true }); this.shadow = JSON.stringify(this.doc); return ops }
    receive(ops: unknown[]) { this.state.apply(this.doc as never, ops as never); this.shadow = JSON.stringify(this.doc) }
  }
  const base = docOf([{ id: 'pg', title: 'Page', blocks: [
    b(LAYOUT, { id: 'L' }), b(COLUMN, { id: 'C1', parent: 'L' }), p('left', { id: 'l', parent: 'C1' }),
    b(COLUMN, { id: 'C2', parent: 'L' }), p('right', { id: 'r', parent: 'C2' }), p('loose', { id: 'z' })] }])
  const A = new Replica('a', clone(base))
  const B = new Replica('b', clone(base))
  B.receive([]) // both start from the same adopted state
  const opsA = A.mutate((d) => {
    const pg = d.pages[0].blocks
    pg.find((x) => x.id === 'l')!.html = 'left, edited by A'
    pg.splice(pg.findIndex((x) => x.id === 'l') + 1, 0, p('A added this', { id: 'a2', parent: 'C1' }))
  })
  const opsB = B.mutate((d) => {
    const pg = d.pages[0].blocks
    pg.find((x) => x.id === 'r')!.html = 'right, edited by B'
    writeShares(columnsOf(pg, 'L'), [0.3, 0.7])
    sideDrop(pg, 'z', 'r', 'right')
  })
  A.receive(opsB)
  B.receive(opsA)
  const ja = JSON.stringify(A.doc.pages), jb = JSON.stringify(B.doc.pages)
  ok(ja === jb, 'both replicas converge to the same page', { A: shape(A.doc.pages[0].blocks), B: shape(B.doc.pages[0].blocks) })
  const pg = A.doc.pages[0].blocks
  ok(pg.find((x) => x.id === 'l')?.html === 'left, edited by A' && pg.find((x) => x.id === 'r')?.html === 'right, edited by B',
    'both people\'s typing is kept — each column\'s blocks are their own CRDT nodes')
  ok(pg.find((x) => x.id === 'a2')?.parent === 'C1' && columnsOf(pg, 'L').length === 3 && pg.find((x) => x.id === 'z')?.parent !== undefined,
    'A\'s new line stays in column one while B\'s drop made a third column', shape(pg))
  ok(!wellFormed(pg), 'the merged page is well-formed', wellFormed(pg))
  ok(shares(columnsOf(pg, 'L')).reduce((s, x) => s + x, 0) > 0.999, 'and its widths still normalise (a weight per column, not an array that can disagree)')
}

// ---------------------------------------------------------------------------
console.log('\na deck: side by side on one slide, or one after another when too tall')
{
  const blocks = [b('h2', { html: 'Compare' }), b(LAYOUT, { id: 'L' }),
    b(COLUMN, { id: 'C1', parent: 'L', weight: 0.6 }), p('Left words', { parent: 'C1' }), b('bullet', { html: 'a point', parent: 'C1' }),
    b(COLUMN, { id: 'C2', parent: 'L', weight: 0.4 }), p('Right words', { parent: 'C2' }), b('image', { src: 'data:image/png;base64,AA', parent: 'C2' })]
  const out = pageToDeck(docOf([{ id: 'pg', title: 'Deck page', blocks }]), 'pg', { docId: 'deck', now: '2026-12-21T00:00:00Z' })
  const slide = out.doc.slides.find((s) => s.elements.some((e) => e.type === 'text' && /Left words/.test((e as { html: string }).html)))!
  const texts = slide.elements.filter((e) => e.type === 'text' && /words/.test((e as { html: string }).html)) as Array<{ x: number; y: number; w: number; html: string }>
  ok(texts.length === 2 && texts[0].y === texts[1].y && texts[0].x < texts[1].x, 'two text boxes on ONE slide, at one height, left to right', texts.map((t) => [t.x, t.y, t.w]))
  ok(texts.length === 2 && Math.abs(texts[0].w / texts[1].w - 1.5) < 0.05, 'their widths in the page\'s own proportion (60:40)')
  ok(/a point/.test(texts[0]?.html ?? ''), 'a column\'s every line is in its box')
  ok(out.notes.some((x) => x.code === 'column-picture'), 'a picture in a column is REPORTED, not silently dropped')
  const tall = [b(LAYOUT, { id: 'L' }), b(COLUMN, { id: 'C1', parent: 'L' }), b(COLUMN, { id: 'C2', parent: 'L' })]
  for (let i = 0; i < 40; i++) tall.push(p(`line ${i} of a column far too long to sit beside another on one slide`, { parent: 'C1' }))
  tall.push(p('short right', { parent: 'C2' }))
  // re-order: C2 must follow C1's lines for pre-order
  const ord = [tall[0], tall[1], ...tall.slice(3, 43), tall[2], tall[43]]
  const out2 = pageToDeck(docOf([{ id: 'pg', title: 'Tall', blocks: ord }]), 'pg', { docId: 'deck', now: '2026-12-21T00:00:00Z' })
  const all = out2.doc.slides.flatMap((s) => s.elements).filter((e) => e.type === 'text') as Array<{ x: number; w: number; html: string }>
  const right = all.find((e) => /short right/.test(e.html))
  ok(!wellFormed(ord) && !!right && right.w > 1000 && all.some((e) => /line 39/.test(e.html)),
    'too tall for one slide: each column in turn at full width, every word kept')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
