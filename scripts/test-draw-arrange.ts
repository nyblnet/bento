// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw arrange rig.  node scripts/test-draw-arrange.ts
//
// draw/src/arrange.ts is pure, so every row here is an exact coordinate.
//
//   1. ALIGN. Each of the six to the selection's bounds; turned shapes by
//      their turned bounds; a locked shape counts and stays; one shape lines
//      up in its frame, and with no frame nothing moves; a frame carries what
//      it holds; a group moves as one, and a selection that is one group
//      lines up its members.
//   2. DISTRIBUTE. Equal gaps, the ends fixed; locked units left out; three
//      needed.
//   3. TIDY. A grid of ceil(sqrt(n)) columns, cells as large as the largest,
//      each unit centred in its cell, in reading order.
//   4. MATCH. To the largest; an upright shape keeps its corner, a turned one
//      its middle; a locked one is not changed.
//   5. GROUPS. A flat string; members computed; regrouping overwrites;
//      ungrouping takes a whole group; a copy is a new group; the key is kept
//      through parseDoc and a save, as any unknown key would be by an older
//      build; connectors in a group move with it.
//   6. ONE UNDO STEP each, through the store.

import {
  align, canAlign, canDistribute, canGroup, canArrangeGrid, canUngroup, distribute, expandGroups, group, groupMembers, matchSize, arrangeGrid,
  ungroup, unitsOf, wholeGroup, GRID_GAP,
} from '../draw/src/arrange.ts'
import { FORMAT, ROUTER, VERSION, duplicateItems, parseDoc, type DrawDoc, type Edge, type Item, type Page, type Shape } from '../draw/src/model.ts'
import { Store } from '../draw/src/store.ts'

let checks = 0, failures = 0
const ok = (c: boolean, m: string): void => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s: string): void => console.log(`\n=== ${s} ===`)
const J = (v: unknown): string => JSON.stringify(v)

const R = (id: string, x: number, y: number, w: number, h: number, over: Record<string, unknown> = {}): Shape => ({ id, kind: 'rect', x, y, w, h, ...over })
const pg = (...shapes: Item[]): Page => ({ id: 'p', name: 'P', shapes: JSON.parse(JSON.stringify(shapes)) as Item[] })
const at = (p: Page, id: string): [number, number] => { const s = p.shapes.find((x) => x.id === id) as Shape; return [s.x, s.y] }
const box = (p: Page, id: string): [number, number, number, number] => { const s = p.shapes.find((x) => x.id === id) as Shape; return [s.x, s.y, s.w, s.h] }
const S = (...ids: string[]): Set<string> => new Set(ids)
const three = (): Page => pg(R('a', 0, 0, 100, 60), R('b', 200, 40, 60, 100), R('c', 400, 10, 80, 40))
const pos = (p: Page, ...ids: string[]): string => J(ids.map((id) => at(p, id)))

H('1. align')
{
  const cases: Array<[Parameters<typeof align>[2], number[][]]> = [
    ['left', [[0, 0], [0, 40], [0, 10]]],
    ['center', [[190, 0], [210, 40], [200, 10]]],
    ['right', [[380, 0], [420, 40], [400, 10]]],
    ['top', [[0, 0], [200, 0], [400, 0]]],
    ['middle', [[0, 40], [200, 20], [400, 50]]],
    ['bottom', [[0, 80], [200, 40], [400, 100]]],
  ]
  for (const [how, want] of cases) {
    const p = three()
    const moved = align(p, S('a', 'b', 'c'), how)
    ok(moved && pos(p, 'a', 'b', 'c') === J(want), `align ${how}: ${pos(p, 'a', 'b', 'c')}`)
  }
  const p = three()
  align(p, S('a', 'b', 'c'), 'left')
  ok(!align(p, S('a', 'b', 'c'), 'left'), 'aligning what is aligned moves nothing, and says so')

  const t = pg(R('d', 0, 0, 100, 40, { rot: 90 }), R('e', 100, 0, 50, 50))
  align(t, S('d', 'e'), 'left')
  ok(pos(t, 'd', 'e') === J([[0, 0], [30, 0]]), `a turned shape is measured by its turned bounds: its seen left edge is 30 (${pos(t, 'd', 'e')})`)

  const l = pg(R('a', 0, 0, 100, 60), R('b', 200, 40, 60, 100), R('c', 400, 10, 80, 40, { locked: true }))
  align(l, S('a', 'b', 'c'), 'right')
  ok(pos(l, 'a', 'b', 'c') === J([[380, 0], [420, 40], [400, 10]]), `a locked shape counts in the bounds and does not move (${pos(l, 'a', 'b', 'c')})`)

  const f = pg(R('F', 0, 0, 400, 300, { kind: 'frame' }), R('g', 100, 100, 50, 50), R('h', 900, 900, 50, 50))
  ok(canAlign(f, S('g')) && align(f, S('g'), 'right') && J(at(f, 'g')) === J([350, 100]), 'one shape lines up in its frame')
  ok(align(f, S('g'), 'middle') && J(at(f, 'g')) === J([350, 125]), 'and to its middle')
  ok(!canAlign(f, S('h')) && !align(f, S('h'), 'left') && J(at(f, 'h')) === J([900, 900]), 'with no frame around it, nothing moves')
  const nested = pg(R('F', 0, 0, 400, 300, { kind: 'frame' }), R('G', 200, 100, 150, 150, { kind: 'frame' }), R('g', 250, 150, 20, 20))
  align(nested, S('g'), 'left')
  ok(J(at(nested, 'g')) === J([200, 150]), 'in the innermost frame')

  const carry = pg(R('F', 100, 100, 200, 200, { kind: 'frame' }), R('m', 150, 150, 40, 40), R('k', 0, 500, 40, 40))
  align(carry, S('F', 'k'), 'left')
  ok(pos(carry, 'F', 'm', 'k') === J([[0, 100], [50, 150], [0, 500]]), `a frame carries what it holds (${pos(carry, 'F', 'm', 'k')})`)
  const both = pg(R('F', 100, 100, 200, 200, { kind: 'frame' }), R('m', 150, 150, 40, 40), R('k', 0, 500, 40, 40))
  align(both, S('F', 'm', 'k'), 'left')
  ok(pos(both, 'F', 'm', 'k') === J([[0, 100], [0, 150], [0, 500]]), `a held shape that is selected too moves once, by its own amount (${pos(both, 'F', 'm', 'k')})`)

  const g = three()
  const q: Edge = { id: 'q', kind: 'edge', from: { x: 0, y: 200 }, to: { x: 50, y: 200 }, pts: [25, 250], group: 'g1' }
  g.shapes.push(q)
  group(g, S('a', 'b'), 'g1')
  ok(J(unitsOf(g, S('a', 'b', 'c', 'q')).map((u) => [...u.ids])) === J([['a', 'b', 'q'], ['c']]), 'a group is one unit, its connector in it')
  align(g, S('a', 'b', 'c', 'q'), 'right')
  const q2 = g.shapes.find((s) => s.id === 'q') as Edge
  ok(pos(g, 'a', 'b', 'c') === J([[220, 0], [420, 40], [400, 10]]) && J([q2.from, q2.to, q2.pts]) === J([{ x: 220, y: 200 }, { x: 270, y: 200 }, [245, 250]]),
    `a group moves as one, its free connector with it (${pos(g, 'a', 'b', 'c')}; ${J([q2.from, q2.to, q2.pts])})`)
  const only = three()
  group(only, S('a', 'b'), 'g1')
  ok(wholeGroup(only, S('a', 'b')) === 'g1' && align(only, S('a', 'b'), 'top') && pos(only, 'a', 'b') === J([[0, 0], [200, 0]]), 'a selection that is one group lines up its members')
}

H('2. distribute')
{
  const p = three()
  ok(canDistribute(p, S('a', 'b', 'c')) && distribute(p, S('a', 'b', 'c'), 'x') && pos(p, 'a', 'b', 'c') === J([[0, 0], [220, 40], [400, 10]]), `across: equal gaps of 120, the ends fixed (${pos(p, 'a', 'b', 'c')})`)
  const v = pg(R('a', 0, 0, 50, 100), R('b', 0, 110, 50, 20), R('c', 0, 300, 50, 60), R('d', 0, 150, 50, 30))
  distribute(v, S('a', 'b', 'c', 'd'), 'y')
  ok(pos(v, 'a', 'b', 'd', 'c') === J([[0, 0], [0, 150], [0, 220], [0, 300]]), `down, four, in the order they start: gaps of 50 (${pos(v, 'a', 'b', 'd', 'c')})`)
  const l = pg(R('a', 0, 0, 100, 60), R('b', 200, 40, 60, 100, { locked: true }), R('c', 400, 10, 80, 40))
  ok(!canDistribute(l, S('a', 'b', 'c')) && !distribute(l, S('a', 'b', 'c'), 'x') && pos(l, 'a', 'b', 'c') === J([[0, 0], [200, 40], [400, 10]]), 'a locked shape is left out; two are not enough')
  const tie = pg(R('a', 0, 0, 10, 10), R('b', 0, 0, 30, 10), R('c', 100, 0, 10, 10))
  distribute(tie, S('a', 'b', 'c'), 'x')
  ok(pos(tie, 'a', 'b', 'c') === J([[0, 0], [40, 0], [100, 0]]), `a tie on the start is broken by the middle, then page order (${pos(tie, 'a', 'b', 'c')})`)
}

H('3. arrange in a grid')
{
  const p = pg(R('t4', 300, 300, 40, 40), R('t3', 0, 300, 80, 40), R('t2', 300, 0, 60, 100), R('t1', 0, 0, 100, 60))
  ok(GRID_GAP === 24 && canArrangeGrid(p, S('t1', 't2', 't3', 't4')) && arrangeGrid(p, S('t1', 't2', 't3', 't4')), 'arrange in a grid runs on four')
  ok(pos(p, 't1', 't2', 't3', 't4') === J([[0, 20], [144, 0], [10, 154], [154, 154]]), `two columns of 100 px cells 24 apart, each centred, in reading order (${pos(p, 't1', 't2', 't3', 't4')})`)
  const five = pg(...[0, 1, 2, 3, 4].map((i) => R(`u${i}`, i * 500, 0, 20, 20)))
  arrangeGrid(five, S('u0', 'u1', 'u2', 'u3', 'u4'))
  ok(pos(five, 'u0', 'u1', 'u2', 'u3', 'u4') === J([[0, 0], [44, 0], [88, 0], [0, 44], [44, 44]]), `five go in three columns (${pos(five, 'u0', 'u1', 'u2', 'u3', 'u4')})`)
  const l = pg(R('a', 0, 0, 20, 20), R('b', 500, 0, 20, 20, { locked: true }), R('c', 900, 0, 20, 20))
  arrangeGrid(l, S('a', 'b', 'c'))
  ok(pos(l, 'a', 'b', 'c') === J([[0, 0], [500, 0], [44, 0]]), `a locked shape keeps its place and takes no cell (${pos(l, 'a', 'b', 'c')})`)
}

H('4. match')
{
  const p = pg(R('a', 0, 0, 100, 60), R('b', 200, 40, 60, 100))
  matchSize(p, S('a', 'b'), 'width')
  ok(J([box(p, 'a'), box(p, 'b')]) === J([[0, 0, 100, 60], [200, 40, 100, 100]]), 'width to the widest, the corner kept')
  matchSize(p, S('a', 'b'), 'height')
  ok(J(box(p, 'a')) === J([0, 0, 100, 100]), 'height to the tallest')
  const s = pg(R('a', 0, 0, 100, 60), R('b', 200, 40, 60, 100), R('r', 0, 0, 50, 50, { rot: 90 }), R('l', 0, 0, 10, 10, { locked: true }))
  matchSize(s, S('a', 'b', 'r', 'l'), 'size')
  ok(J([box(s, 'a'), box(s, 'b'), box(s, 'r'), box(s, 'l')]) === J([[0, 0, 100, 100], [200, 40, 100, 100], [-25, -25, 100, 100], [0, 0, 10, 10]]),
    'size: both; a turned shape keeps its middle; a locked one is not changed')
  ok(!matchSize(s, S('a', 'b'), 'size'), 'matching what matches changes nothing, and says so')
}

H('5. groups')
{
  const p = three()
  ok(canGroup(p, S('a', 'b')) && !canUngroup(p, S('a', 'b')), 'two ungrouped items can be grouped')
  ok(J(group(p, S('a', 'b'), 'g1')) === J(['a', 'b']) && p.shapes.filter((s) => s.group === 'g1').length === 2, 'grouping writes the string on each')
  ok(J(groupMembers(p, 'a')) === J(['a', 'b']) && J(groupMembers(p, 'c')) === J(['c']), 'members are computed from the string')
  ok(!canGroup(p, S('a', 'b')) && canUngroup(p, S('a')), 'a whole group is not grouped again; one member is enough to ungroup')
  group(p, S('b', 'c'), 'g2')
  ok(J(groupMembers(p, 'a')) === J(['a']) && J(groupMembers(p, 'b')) === J(['b', 'c']), 'regrouping overwrites: no nesting')
  ok(ungroup(p, S('c')) && p.shapes.every((s) => !('group' in s) || s.id === 'a') && p.shapes.find((s) => s.id === 'a')!.group === 'g1', 'ungrouping one member undoes its whole group, and removes the key')
  const e = pg(R('a', 0, 0, 10, 10, { group: 'g' }), R('b', 0, 0, 10, 10, { group: 'g', locked: true }), R('c', 0, 0, 10, 10))
  ok(J([...expandGroups(e, ['a'])]) === J(['a', 'b']) && J([...expandGroups(e, ['a'], true)]) === J(['a']), 'expanding a selection takes the group; a marquee leaves its locked members out')
  const d = pg(R('a', 0, 0, 10, 10, { group: 'g' }), R('b', 50, 0, 10, 10, { group: 'g' }), R('c', 90, 0, 10, 10))
  const made = duplicateItems(d, S('a', 'b', 'c'), 10, 10)
  const copies = d.shapes.filter((s) => made.includes(s.id))
  const g2 = copies[0].group
  ok(typeof g2 === 'string' && g2 !== 'g' && copies[1].group === g2 && !('group' in copies[2]) && d.shapes.filter((s) => s.group === 'g').length === 2,
    'a copy of a group is a new group of its own; the originals keep theirs')
  const solo = pg(R('a', 0, 0, 10, 10, { group: 'g' }), R('b', 50, 0, 10, 10, { group: 'g' }))
  const made1 = duplicateItems(solo, S('a'), 10, 10)
  const lone = solo.shapes.find((s) => s.id === made1[0])!
  ok(made1.length === 1 && !('group' in lone) && solo.shapes.filter((s) => s.group === 'g').length === 2,
    'one member copied alone (a picked member duplicated, or pasted) is not a group of one: the copy has no group')

  const doc: DrawDoc = { format: FORMAT, version: VERSION, docId: 'd', title: 'T', router: ROUTER, pages: [pg(R('a', 0, 0, 10, 10, { group: 'g', zz: 1 }))] }
  const r = parseDoc(JSON.stringify(doc))
  ok(r.ok && r.doc.pages[0].shapes[0].group === 'g' && JSON.parse(JSON.stringify(r.doc)).pages[0].shapes[0].group === 'g' && !r.repaired.length,
    'the key is kept through parseDoc and a save, with nothing repaired: what an older build does with any key it does not know')
}

H('6. one undo step')
{
  const doc: DrawDoc = { format: FORMAT, version: VERSION, docId: 'd', title: 'T', router: ROUTER, pages: [three()] }
  const store = new Store(doc)
  const before = J(store.page.shapes)
  const depth = store.undoDepth
  store.change(() => { align(store.page, S('a', 'b', 'c'), 'left') })
  store.change(() => { group(store.page, S('a', 'b', 'c'), 'g9') })
  ok(store.undoDepth === depth + 2, 'an align and a group are a step each')
  store.undo(); store.undo()
  ok(J(store.page.shapes) === before, 'undone, the page is byte for byte what it was')
}

console.log(`\ntest-draw-arrange: ${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}`)
if (failures) process.exit(1)
