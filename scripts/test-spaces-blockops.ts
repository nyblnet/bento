#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The arithmetic of a block selection (spaces/src/blockops.ts): what a range
// is, which blocks are its roots, and what each group operation does to the
// page's pre-order block array.
//
//   node scripts/test-spaces-blockops.ts
//
// The browser rig (test-spaces-blocksel-browser.mjs) drives the gestures; this
// one pins the cases a gesture rarely reaches and a wrong answer would put in
// the FILE: a range that ends inside a list, a duplicate whose roots sit at two
// levels, a move at the edge of its parent, an outdent from the middle of a
// list, a parent that names a block which is absent or LATER (a merged
// document), and — after every operation — the pre-order invariant itself,
// because an array that is not pre-order means a different tree from the one
// on screen (render.ts draws it in one forward pass).

import {
  selectRange, rootsOf, withSubtrees, removeGroup, duplicateGroup, moveGroup,
  indentGroup, outdentGroup, type Nestable,
} from '../spaces/src/blockops.ts'
import { effectiveParents, type Page } from '../spaces/src/model.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
}
function eq<T>(got: T, want: T, msg: string) {
  ok(JSON.stringify(got) === JSON.stringify(want), `${msg}\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`)
}

type B = Nestable & { type?: string; html?: string }

/** `a b(a) c` → blocks; a name in parentheses is the parent. */
function page(spec: string): B[] {
  return spec.trim().split(/\s+/).map((tok) => {
    const m = /^(\w+)(?:\((\w+)\))?$/.exec(tok)
    if (!m) throw new Error(`bad token ${tok}`)
    return m[2] ? { id: m[1], parent: m[2] } : { id: m[1] }
  })
}
/** The same shape back, for comparing. */
const shape = (blocks: readonly Nestable[]): string =>
  blocks.map((b) => (b.parent ? `${b.id}(${b.parent})` : b.id)).join(' ')

/**
 * The invariant: every block's EFFECTIVE parent is the block its `parent`
 * names (nothing dangles or points forward), and every subtree is contiguous.
 */
function preorder(blocks: readonly Nestable[], msg: string) {
  const eff = effectiveParents({ id: '', title: '', blocks: blocks as Page['blocks'] })
  for (const b of blocks) {
    ok(eff.get(b.id) === (b.parent ?? undefined), `${msg}: ${b.id}'s parent ${b.parent} precedes it`)
  }
  const open: string[] = []
  for (const b of blocks) {
    while (open.length && open[open.length - 1] !== b.parent) open.pop()
    ok(!b.parent || open[open.length - 1] === b.parent, `${msg}: ${b.id} follows its parent's subtree contiguously`)
    open.push(b.id)
  }
}

console.log('spaces blockops')

// ---- ranges and roots ---------------------------------------------------------
{
  const order = ['a', 'b', 'c', 'd', 'e']
  eq(selectRange(order, 'b', 'd'), ['b', 'c', 'd'], 'a range runs anchor → focus')
  eq(selectRange(order, 'd', 'b'), ['b', 'c', 'd'], '…either way round, in page order')
  eq(selectRange(order, 'c', 'c'), ['c'], 'a one-block range')
  eq(selectRange(order, 'zz', 'c'), ['c'], 'a missing end collapses to the other')
  eq(selectRange(order, 'zz', 'yy'), [], 'both missing is nothing')

  const p = page('a b(a) c(b) d e(d)')
  eq(rootsOf(p, ['b', 'c', 'd']), ['b', 'd'], 'a selected parent covers its selected child')
  eq(rootsOf(p, ['c', 'a']), ['a'], 'any selected ANCESTOR covers, and roots come in page order')
  eq(rootsOf(p, ['c', 'zz']), ['c'], 'an id that is not on the page is dropped (a collaborator deleted it)')
  eq([...withSubtrees(p, ['a'])].sort(), ['a', 'b', 'c'], 'a subtree is every depth')

  // A parent that names a LATER block is not a parent (model.ts effectiveParents)
  const merged = page('x y(z) z')
  eq(rootsOf(merged, ['y', 'z']), ['y', 'z'], 'a forward "parent" does not make z the owner of y')
  eq([...withSubtrees(merged, ['z'])], ['z'], 'and z\'s subtree does not reach back to y')
}

// ---- delete -----------------------------------------------------------------
{
  const p = page('a b c(b) d e')
  const r = removeGroup(p, ['b', 'd'])
  eq(shape(r.blocks), 'a e', 'a deleted parent takes its children')
  eq(r.before, 'a', 'the caret goes to the block above what went')
  const top = removeGroup(p, ['a'])
  eq([top.before, top.after], [undefined, 'b'], 'or, from the top, the block that is now first')
  preorder(r.blocks, 'delete')
}

// ---- duplicate -----------------------------------------------------------------
{
  let n = 0
  const mint = () => `n${++n}`
  const p = page('a b c(b) d e')
  const r = duplicateGroup(p, ['b', 'd'], mint)
  eq(shape(r.blocks), 'a b c(b) d n1 n2(n1) n3 e', 'siblings duplicate as one run after the last, children re-parented to the copies')
  eq(r.copies, ['n1', 'n3'], 'the copies of the roots are the new selection')
  preorder(r.blocks, 'duplicate')
  ok(p.length === 5 && p[2].parent === 'b', 'the input array and its blocks are untouched')

  // a range that starts inside a list and ends outside it: two levels
  n = 0
  const q = page('a b(a) c d')
  const m = duplicateGroup(q, ['b', 'c'], mint)
  eq(shape(m.blocks), 'a b(a) n1(a) c n2 d', 'mixed levels: each copy goes after its own original, at its level')
  preorder(m.blocks, 'duplicate mixed')

  // copies carry every other field, deeply copied
  n = 0
  const rich: B[] = [{ id: 'a', type: 'todo', html: 'x', ...({ done: true, tags: ['t'] } as object) }]
  const d = duplicateGroup(rich, ['a'], mint)
  const copy = d.blocks[1] as B & { done?: boolean; tags?: string[] }
  ok(copy.type === 'todo' && copy.done === true && copy.html === 'x', 'a copy keeps the type and its fields')
  ok(copy.tags !== (rich[0] as B & { tags?: string[] }).tags, 'and owns them (a deep copy)')
}

// ---- move -----------------------------------------------------------------------
{
  const p = page('a b c(b) d e')
  const down = moveGroup(p, ['b'], 1)
  ok(down.ok, 'b moves down')
  if (down.ok) { eq(shape(down.blocks), 'a d b c(b) e', 'past the next sibling, its child along'); preorder(down.blocks, 'move down') }
  const up = moveGroup(p, ['d', 'e'], -1)
  ok(up.ok, 'a run moves up')
  if (up.ok) { eq(shape(up.blocks), 'a d e b c(b)', 'past the WHOLE subtree of the sibling above'); preorder(up.blocks, 'move up') }
  const past = moveGroup(page('a b c(b) d(c) e'), ['a'], 1)
  if (past.ok) eq(shape(past.blocks), 'b c(b) d(c) a e', 'moving down lands after the sibling\'s deepest descendant')
  eq(moveGroup(p, ['a'], -1), { ok: false, why: 'edge' }, 'nothing above at this level: refused')
  eq(moveGroup(page('a b(a) c(a)'), ['c'], 1), { ok: false, why: 'edge' }, 'a child never steps out of its parent')
  eq(moveGroup(p, ['c', 'd'], 1), { ok: false, why: 'mixed' }, 'roots at two levels: refused, not guessed')
  eq(moveGroup(p, ['zz'], 1), { ok: false, why: 'gone' }, 'a selection that is all gone moves nothing')
  const gap = moveGroup(page('a b c d'), ['a', 'c'], 1)
  if (gap.ok) eq(shape(gap.blocks), 'b d a c', 'a selection with a gap closes up and moves past the next unselected sibling')
}

// ---- indent -------------------------------------------------------------------
{
  const p = page('a b c d')
  const r = indentGroup(p, ['b', 'c'])
  ok(r.ok, 'two siblings indent')
  if (r.ok) { eq(shape(r.blocks), 'a b(a) c(a) d', 'BOTH under the block above the first — not the second under the first'); preorder(r.blocks, 'indent') }
  eq(indentGroup(p, ['a', 'b']), { ok: false, why: 'first' }, 'the first block has nothing above it: the whole group is refused')
  const deep = indentGroup(page('a b(a) c d'), ['c'])
  if (deep.ok) { eq(shape(deep.blocks), 'a b(a) c(a) d', 'under the nearest block AT ITS LEVEL, past that block\'s children'); preorder(deep.blocks, 'indent past children') }
  const mixed = indentGroup(page('a b(a) c(a) d'), ['c', 'd'])
  if (mixed.ok) { eq(shape(mixed.blocks), 'a b(a) c(b) d(a)', 'each root at its own level'); preorder(mixed.blocks, 'indent mixed') }
  const fwd = indentGroup(page('x y(z) z'), ['z'])
  if (fwd.ok) { eq(shape(fwd.blocks), 'x y(z) z(y)', 'a forward "parent" is no parent: y is top level, so z nests under it'); }
}

// ---- outdent ------------------------------------------------------------------
{
  const last = outdentGroup(page('a b(a) c(a)'), ['c'])
  if (last.ok) { eq(shape(last.blocks), 'a b(a) c', 'the last child: out one level, nothing moves'); preorder(last.blocks, 'outdent last') }
  const mid = outdentGroup(page('a b(a) c(a) d'), ['b'])
  ok(mid.ok, 'a middle child outdents')
  if (mid.ok) {
    eq(shape(mid.blocks), 'a c(a) b d', 'LOGICAL outdent: after the old parent\'s subtree; c keeps its parent')
    preorder(mid.blocks, 'outdent middle')
  }
  const two = outdentGroup(page('a b(a) x(a) c(a) d'), ['b', 'c'])
  if (two.ok) { eq(shape(two.blocks), 'a x(a) b c d', 'two siblings come out in their order'); preorder(two.blocks, 'outdent two') }
  const kids = outdentGroup(page('a b(a) c(b) d(a)'), ['b'])
  if (kids.ok) { eq(shape(kids.blocks), 'a d(a) b c(b)', 'a root takes its own children with it'); preorder(kids.blocks, 'outdent with children') }
  const g = outdentGroup(page('a b(a) c(b) d(b)'), ['c'])
  if (g.ok) { eq(shape(g.blocks), 'a b(a) d(b) c(a)', 'one level, to the grandparent — not to the top'); preorder(g.blocks, 'outdent to grandparent') }
  eq(outdentGroup(page('a b'), ['a', 'b']), { ok: false, why: 'top' }, 'nothing nested: refused')
  const some = outdentGroup(page('a b(a) c'), ['b', 'c'])
  if (some.ok) eq(shape(some.blocks), 'a b c', 'a top-level root in the group is left where it is')
}

// ---- a fuzz over every operation: the array stays pre-order, nothing is lost --
{
  let seed = 7
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
  let made = 0
  for (let round = 0; round < 400; round++) {
    const blocks: B[] = []
    const count = 2 + rnd(9)
    for (let i = 0; i < count; i++) {
      // a parent from the blocks already placed, keeping the array pre-order
      const id = `b${i}`
      if (i && rnd(3) === 0) {
        const open: string[] = []
        for (const b of blocks) {
          while (open.length && open[open.length - 1] !== b.parent) open.pop()
          open.push(b.id)
        }
        blocks.push({ id, parent: open[rnd(open.length)] })
      } else blocks.push({ id })
    }
    const ids = blocks.map((b) => b.id)
    const a = ids[rnd(ids.length)], f = ids[rnd(ids.length)]
    const roots = rootsOf(blocks, selectRange(ids, a, f))
    const all = new Set(ids)
    const results: Array<[string, Nestable[] | null]> = [
      ['remove', removeGroup(blocks, roots).blocks],
      ['duplicate', duplicateGroup(blocks, roots, () => `c${made++}`).blocks],
      ['up', ((r) => (r.ok ? r.blocks : null))(moveGroup(blocks, roots, -1))],
      ['down', ((r) => (r.ok ? r.blocks : null))(moveGroup(blocks, roots, 1))],
      ['indent', ((r) => (r.ok ? r.blocks : null))(indentGroup(blocks, roots))],
      ['outdent', ((r) => (r.ok ? r.blocks : null))(outdentGroup(blocks, roots))],
    ]
    for (const [name, out] of results) {
      if (!out) continue
      preorder(out, `fuzz ${round} ${name} [${shape(blocks)}] roots ${roots}`)
      if (name === 'remove') continue
      const got = new Set(out.map((b) => b.id))
      ok([...all].every((id) => got.has(id)), `fuzz ${round} ${name}: no block is lost`)
      if (name !== 'duplicate') ok(out.length === blocks.length, `fuzz ${round} ${name}: no block is added`)
    }
  }
}

// a column layout is not nesting: its columns hold blocks, it holds columns
{
  const L = [
    { id: 'L', type: 'columns' }, { id: 'A', type: 'column', parent: 'L' }, { id: 'a', type: 'p', parent: 'A' }, { id: 'a2', type: 'p', parent: 'A' },
    { id: 'B', type: 'column', parent: 'L' }, { id: 'b', type: 'p', parent: 'B' }, { id: 'z', type: 'p' },
  ]
  eq(outdentGroup(L, ['a']), { ok: false, why: 'layout' }, 'Shift+Tab leaves a block in its column')
  eq(outdentGroup(L, ['a', 'a2']), { ok: false, why: 'layout' }, '…and a run of them')
  eq(indentGroup(L, ['z']), { ok: false, why: 'layout' }, 'Tab under a layout is refused: a layout holds only columns')
  eq(indentGroup(L, ['B']), { ok: false, why: 'layout' }, 'a column never goes inside its neighbour')
  eq(outdentGroup(L, ['B']), { ok: false, why: 'layout' }, 'nor out of its layout')
  const r = indentGroup(L, ['a2'])
  ok(r.ok && r.blocks.find((x) => x.id === 'a2')!.parent === 'a', 'inside a column, Tab nests as anywhere')
  if (r.ok) { const o = outdentGroup(r.blocks, ['a2']); ok(o.ok && o.blocks.find((x) => x.id === 'a2')!.parent === 'A', '…and Shift+Tab brings it back into the column') }
}

console.log(failures ? `\n${failures} of ${checks} checks FAILED` : `  ok  ${checks} checks`)
process.exit(failures ? 1 : 0)
