#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash GROUP ROWS AND COLUMNS — the outline model (dash/src/outline.ts).
//
//   node scripts/test-dash-outline.ts
//
// Every gesture is a patch committed through the real store writer
// (`applyPatch`), and every one is undone through its own inverse, so this
// holds the format, the semantics Excel gives Data ▸ Group, and the undo that
// the store builds from the inverse — not a re-implementation of any of them.

import { applyPatch } from '../dash/src/store.ts'
import type { Patch } from '../dash/src/store.ts'
import type { CanvasSheet, DashDoc } from '../dash/src/model.ts'
import {
  outlineOf, groupsOf, isCollapsed, isHidden, maxLevel, MAX_LEVEL,
  planGroup, planUngroup, planCollapse, planExpand, planToggle, planShowLevel,
  shiftOutline, outlineFromXlsx, outlineToXlsx, outlineAttrs, sheetFormatPrOutline,
} from '../dash/src/outline.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string): void {
  checks++
  if (!cond) { failures++; console.error(`  ✗ ${msg}`) } else console.log(`  ✓ ${msg}`)
}

const doc = (extra: Record<string, unknown> = {}): DashDoc => ({
  format: 'bento/dash', version: 1, docId: 'd', title: 'T', modified: 'never',
  sheets: [{ id: 's', name: 'S', kind: 'canvas', cells: { A1: { v: 1 } }, ...extra } as CanvasSheet],
} as unknown as DashDoc)
const sheetOf = (d: DashDoc): CanvasSheet => d.sheets[0] as CanvasSheet
const snap = (d: DashDoc): string => JSON.stringify(d)

/** commit, returning the inverse (the undo entry the store would record) */
function commit(d: DashDoc, p: Patch | null): Patch {
  if (!p) throw new Error('expected a patch')
  return applyPatch(d, JSON.parse(JSON.stringify(p))).inverse
}
const hiddenRows = (d: DashDoc, n = 12): number[] =>
  Array.from({ length: n }, (_, i) => i).filter((i) => isHidden(sheetOf(d), 'rows', i))

{
  console.log('group rows 2-5 (indices 1..4): one level, one run, undo restores the file byte-for-byte…')
  const d = doc()
  const before = snap(d)
  const { patch, refusal } = planGroup(sheetOf(d), 'rows', 1, 4)
  ok(refusal === null && patch !== null, 'grouping a fresh span makes a patch')
  const inv = commit(d, patch)
  ok(JSON.stringify(sheetOf(d).rowOutline) === '{"levels":[[1,4,1]]}', `stored run-length: ${JSON.stringify(sheetOf(d).rowOutline)}`)
  ok(sheetOf(d).colOutline === undefined, 'the other axis is untouched')
  const gs = groupsOf(outlineOf(sheetOf(d), 'rows').levels)
  ok(gs.length === 1 && gs[0].level === 1 && gs[0].first === 1 && gs[0].last === 4, `one group 1..4: ${JSON.stringify(gs)}`)
  commit(d, inv)
  ok(snap(d) === before, 'undo drops the field outright — the file is the one before anybody grouped')
}

{
  console.log('nested group, then ungroup the inner span…')
  const d = doc()
  commit(d, planGroup(sheetOf(d), 'rows', 1, 8).patch)
  commit(d, planGroup(sheetOf(d), 'rows', 2, 4).patch)
  const lv = outlineOf(sheetOf(d), 'rows').levels
  ok(JSON.stringify(lv) === '[[1,1,1],[2,4,2],[5,8,1]]', `levels ${JSON.stringify(lv)}`)
  ok(maxLevel(lv) === 2, 'deepest level is 2')
  const gs = groupsOf(lv)
  ok(gs.length === 2 && gs[0].level === 1 && gs[0].first === 1 && gs[0].last === 8 &&
    gs[1].level === 2 && gs[1].first === 2 && gs[1].last === 4, `outer 1..8, inner 2..4: ${JSON.stringify(gs)}`)
  commit(d, planUngroup(sheetOf(d), 'rows', 2, 4).patch)
  ok(JSON.stringify(outlineOf(sheetOf(d), 'rows').levels) === '[[1,8,1]]', 'ungroup lifts the inner span back to level 1')
  commit(d, planUngroup(sheetOf(d), 'rows', 1, 8).patch)
  ok(sheetOf(d).rowOutline === undefined, 'ungrouping the last level removes the field')
  const r = planUngroup(sheetOf(d), 'rows', 1, 8)
  ok(r.patch === null && r.refusal === 'not-grouped', 'ungroup with nothing grouped refuses, as Excel does')
}

{
  console.log(`nesting stops at ${MAX_LEVEL} levels, as in Excel…`)
  const d = doc()
  for (let i = 0; i < MAX_LEVEL; i++) commit(d, planGroup(sheetOf(d), 'cols', 2, 3).patch)
  ok(maxLevel(outlineOf(sheetOf(d), 'cols').levels) === 7, 'seven levels on columns C:D')
  const r = planGroup(sheetOf(d), 'cols', 1, 5)
  ok(r.patch === null && r.refusal === 'too-deep', 'an eighth refuses, and the span around it is not half-grouped')
}

{
  console.log('collapse hides the group and flags its summary row; expand restores…')
  const d = doc()
  commit(d, planGroup(sheetOf(d), 'rows', 1, 4).patch)
  const g = groupsOf(outlineOf(sheetOf(d), 'rows').levels)[0]
  const before = snap(d)
  const inv = commit(d, planCollapse(sheetOf(d), 'rows', g))
  ok(JSON.stringify(hiddenRows(d)) === '[1,2,3,4]', `rows 2-5 hidden: ${hiddenRows(d)}`)
  ok(JSON.stringify(sheetOf(d).rowOutline!.collapsed) === '[5]', 'Excel\'s collapsed flag sits on the summary row (row 6)')
  ok(isCollapsed(outlineOf(sheetOf(d), 'rows').hidden, g), 'the button reads +')
  commit(d, planToggle(sheetOf(d), 'rows', g))
  ok(hiddenRows(d).length === 0, 'toggle expands')
  ok(snap(d) === before, 'and leaves the file as it was before the collapse')
  commit(d, planCollapse(sheetOf(d), 'rows', g))
  commit(d, inv) // the inverse of the FIRST collapse, applied over an identical state
  ok(hiddenRows(d).length === 0, 'undo of a collapse shows the rows')
}

{
  console.log('expanding an outer group keeps a collapsed inner group collapsed…')
  const d = doc()
  commit(d, planGroup(sheetOf(d), 'rows', 1, 8).patch)
  commit(d, planGroup(sheetOf(d), 'rows', 2, 4).patch)
  const [outer, inner] = groupsOf(outlineOf(sheetOf(d), 'rows').levels)
  commit(d, planCollapse(sheetOf(d), 'rows', inner))
  commit(d, planCollapse(sheetOf(d), 'rows', outer))
  ok(JSON.stringify(hiddenRows(d)) === '[1,2,3,4,5,6,7,8]', 'outer collapsed: all of 1..8 hidden')
  commit(d, planExpand(sheetOf(d), 'rows', outer))
  ok(JSON.stringify(hiddenRows(d)) === '[2,3,4]', `outer expanded, inner still collapsed: ${hiddenRows(d)}`)
}

{
  console.log('level buttons: 1 collapses everything, 2 shows level 1, 3 shows all…')
  const d = doc()
  commit(d, planGroup(sheetOf(d), 'rows', 1, 8).patch)
  commit(d, planGroup(sheetOf(d), 'rows', 2, 4).patch)
  commit(d, planShowLevel(sheetOf(d), 'rows', 1))
  ok(JSON.stringify(hiddenRows(d)) === '[1,2,3,4,5,6,7,8]', `level 1: ${hiddenRows(d)}`)
  commit(d, planShowLevel(sheetOf(d), 'rows', 2))
  ok(JSON.stringify(hiddenRows(d)) === '[2,3,4]', `level 2: ${hiddenRows(d)}`)
  commit(d, planShowLevel(sheetOf(d), 'rows', 3))
  ok(hiddenRows(d).length === 0, 'level 3: nothing hidden')
  ok(sheetOf(d).rowOutline!.hidden === undefined && sheetOf(d).rowOutline!.collapsed === undefined,
    'and no empty hidden/collapsed lists are left behind')
  ok(planShowLevel(sheetOf(d), 'rows', 3) === null, 'a level already shown is no patch (no empty undo step)')
}

{
  console.log('ungrouping a collapsed group shows its rows…')
  const d = doc()
  commit(d, planGroup(sheetOf(d), 'rows', 1, 4).patch)
  commit(d, planShowLevel(sheetOf(d), 'rows', 1))
  commit(d, planUngroup(sheetOf(d), 'rows', 1, 4).patch)
  ok(hiddenRows(d).length === 0 && sheetOf(d).rowOutline === undefined, 'rows visible, field gone')
}

{
  console.log('untrusted and unknown input: validated on read, unknown keys survive a write…')
  const d = doc({ rowOutline: { levels: [[1, 3, 1], [2, 9, 99], ['x', 1, 1], [5, 4, 1], [-1, 0, 1]], hidden: 'nope', future: { keep: 1 } } })
  const st = outlineOf(sheetOf(d), 'rows')
  ok(JSON.stringify(st.levels) === '[[1,3,1]]', `junk entries ignored: ${JSON.stringify(st.levels)}`)
  ok(st.hidden.length === 0, 'a non-array hidden reads as none')
  const overlap = outlineOf({ rowOutline: { levels: [[1, 5, 1], [3, 8, 2]] } } as unknown as CanvasSheet, 'rows').levels
  ok(JSON.stringify(overlap) === '[[1,5,1],[6,8,2]]', `an overlap keeps the earlier entry: ${JSON.stringify(overlap)}`)
  commit(d, planGroup(sheetOf(d), 'rows', 1, 3).patch)
  ok((sheetOf(d).rowOutline as Record<string, unknown>).future !== undefined, 'a key a newer build wrote is kept')
}

{
  console.log('shiftOutline — the call #1135\'s row insert/delete must make…')
  const raw = { levels: [[2, 5, 1]], hidden: [[2, 5]], collapsed: [6], extra: 'x' }
  const ins = shiftOutline(raw, 'rows', 3, 2)!
  ok(JSON.stringify(ins.levels) === '[[2,7,1]]' && JSON.stringify(ins.hidden) === '[[2,7]]' &&
    JSON.stringify(ins.collapsed) === '[8]', `insert inside a group grows it: ${JSON.stringify(ins)}`)
  ok(ins.extra === 'x', 'unknown keys travel')
  const above = shiftOutline(raw, 'rows', 0, 1)!
  ok(JSON.stringify(above.levels) === '[[3,6,1]]' && JSON.stringify(above.collapsed) === '[7]', 'insert above shifts it')
  const atStart = shiftOutline(raw, 'rows', 2, 1)!
  ok(JSON.stringify(atStart.levels) === '[[3,6,1]]', 'insert AT the first row goes above the group (it inherits the row above)')
  const del = shiftOutline(raw, 'rows', 3, -2)!
  ok(JSON.stringify(del.levels) === '[[2,3,1]]' && JSON.stringify(del.collapsed) === '[4]', `delete inside shrinks it: ${JSON.stringify(del)}`)
  const gone = shiftOutline({ levels: [[2, 5, 1]] }, 'rows', 1, -6)
  ok(gone === undefined, 'deleting the whole group leaves no outline')
  const sumGone = shiftOutline({ levels: [[2, 5, 1]], collapsed: [6] }, 'rows', 6, -1)!
  ok(sumGone.collapsed === undefined, 'deleting the summary row drops its flag')
}

{
  console.log('.xlsx codec: outlineLevel / hidden / collapsed both ways…')
  const o = outlineFromXlsx('rows', [
    { first: 1, last: 1, level: 1, hidden: true }, { first: 2, last: 2, level: 2, hidden: true },
    { first: 3, last: 3, level: 1, hidden: true }, { first: 4, last: 4, collapsed: true },
    { first: 9, last: 9, level: 12 },
  ])!
  ok(JSON.stringify(o.levels) === '[[1,1,1],[2,2,2],[3,3,1],[9,9,7]]', `levels read, clamped at 7: ${JSON.stringify(o.levels)}`)
  ok(JSON.stringify(o.hidden) === '[[1,3]]' && JSON.stringify(o.collapsed) === '[4]', 'hidden and collapsed read')
  const d = doc({ rowOutline: o })
  const back = outlineToXlsx(sheetOf(d), 'rows')
  ok(back.map(outlineAttrs).join('|') ===
    ' outlineLevel="1" hidden="1"| outlineLevel="2" hidden="1"| outlineLevel="1" hidden="1"| collapsed="1"| outlineLevel="7"',
  `written back as Excel writes it: ${back.map(outlineAttrs).join('|')}`)
  ok(sheetFormatPrOutline(sheetOf(d)) === ' outlineLevelRow="7"', 'sheetFormatPr carries the deepest level')
  ok(outlineFromXlsx('cols', [{ first: 0, last: 0 }]) === undefined, 'nothing to say → no field')
}

console.log(`\n${failures ? `${failures} FAILURES` : 'ALL PASS'} (${checks} checks)`)
if (failures) process.exit(1)
