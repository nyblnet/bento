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
  shiftOutline, visibleFrom, spanShowing, outlineFromXlsx, outlineToXlsx, outlineAttrs, sheetFormatPrOutline,
} from '../dash/src/outline.ts'
import { Selection, contains } from '../dash/src/select.ts'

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

{
  console.log('stepping over hidden rows agrees with walking them one at a time…')
  let bad = 0
  let seed = 7
  const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
  for (let round = 0; round < 300; round++) {
    const N = 14
    const hid = Array.from({ length: N }, () => rnd(3) === 0)
    const runs = hid.flatMap((h, i) => (h ? [[i, i]] : []))
    const st = outlineOf(sheetOf(doc({ rowOutline: { hidden: runs } })), 'rows')
    const walk = (i: number, d: number): number => { while (i >= 0 && i < N && hid[i]) i += d; return i < 0 ? -1 : i }
    for (let i = 0; i < N; i++) for (const d of [1, -1] as const) if (visibleFrom(st.hidden, i, d, 'rows') !== walk(i, d)) bad++
    for (let n = 1; n < 6; n++) {
      const end = spanShowing(st.hidden, n, 'rows')
      let seen = 0
      for (let i = 0; i < end; i++) if (!hid[i]) seen++
      if (seen !== n) bad++
    }
    // the selection: Enter/Tab in a range visit every visible cell of it once and return
    const sel = new Selection(N + 4, N + 4)
    sel.skip = (_a, i, d) => visibleFrom(st.hidden, i, d, 'rows')
    const a = rnd(N), b = rnd(N), c = rnd(N), e = rnd(N)
    sel.moveTo(a, c).extendTo(b, e)
    const vis: string[] = []
    for (let r = Math.min(a, b); r <= Math.max(a, b); r++) for (let k = Math.min(c, e); k <= Math.max(c, e); k++) if (!hid[r] && !hid[k]) vis.push(`${r}:${k}`)
    if (!sel.isRange() || !vis.length) continue
    const [r0, c0] = vis[0].split(':').map(Number)
    sel.cursor = { row: r0, col: c0 }
    const back = rnd(2) === 1
    const seen = new Set<string>()
    for (const _ of vis) { if (round % 2) sel.tab(back); else sel.enter(back); seen.add(`${sel.cursor.row}:${sel.cursor.col}`) }
    if (seen.size !== vis.length || sel.cursor.row !== r0 || sel.cursor.col !== c0 || !contains(sel.active, r0, c0)) bad++
  }
  ok(bad === 0, `300 random outlines (${bad} disagreements)`)
}

{
  console.log('a column selection stays one when the sheet grows; cells do not become one…')
  const sel = new Selection(50, 10)
  sel.selectCol(2)
  sel.resize(400, 10)
  ok(sel.wholeCols, 'picked by letter, then the extent grew')
  sel.extendTo(20, 3)
  ok(!sel.wholeCols, 'shift+click on a cell makes it a range of cells')
  sel.moveTo(0, 0).extendTo(399, 0)
  ok(!sel.wholeCols, 'rows 1..n of one column dragged by hand are cells')
  sel.addCol(4)
  ok(!sel.wholeCols, 'a letter added to cells does not turn them into columns')
}

{
  console.log('an outline is read once per version, not once per column…')
  const d = doc({ colOutline: { levels: Array.from({ length: 8000 }, (_, i) => [i * 2, i * 2, 1]) } })
  const first = outlineOf(sheetOf(d), 'cols')
  ok(outlineOf(sheetOf(d), 'cols') === first, 'the same stored outline gives the same reading')
  commit(d, planCollapse(sheetOf(d), 'cols', { level: 1, first: 0, last: 0 }))
  ok(isHidden(sheetOf(d), 'cols', 0) && !first.hidden.length, 'a commit is seen at once')
}

{
  console.log('a closed group is not printed')
  const { registerHooks } = await import('node:module')
  registerHooks({ load: (url, context, next) => (url.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : next(url, context)) })
  const { buildPrintable, DEFAULT_OPTIONS } = await import('../dash/src/print.ts')
  const print = (extra: Record<string, unknown>): string => {
    const d = doc(extra)
    ;(sheetOf(d) as unknown as { cells: object }).cells = { A1: { v: 'top' }, A2: { v: 'ROWHID' }, B1: { v: 'COLHID' }, C3: { v: 'end' } }
    return buildPrintable(d, [{ sheet: sheetOf(d) }] as never, DEFAULT_OPTIONS).html
  }
  const open = print({})
  ok(open.includes('ROWHID') && open.includes('COLHID'), 'control: with nothing closed, everything prints')
  const shut = print({ rowOutline: { levels: [[1, 1, 1]], hidden: [[1, 1]] }, colOutline: { levels: [[1, 1, 1]], hidden: [[1, 1]] } })
  ok(shut.includes('top') && shut.includes('end') && !shut.includes('ROWHID') && !shut.includes('COLHID'), 'a hidden row and a hidden column stay off the paper')
  ok(!shut.includes('>B</th>') && shut.includes('>C</th>') && !shut.includes('>2</td>') && shut.includes('>3</td>'), 'and the letters and numbers jump over them')
  let threw = ''
  try { print({ colOutline: { levels: [[0, 2, 1]], hidden: [[0, 2]] } }) } catch (e) { threw = String(e) }
  ok(threw === '', `every column hidden does not break the job ${threw}`)
}

console.log(`\n${failures ? `${failures} FAILURES` : 'ALL PASS'} (${checks} checks)`)
if (failures) process.exit(1)
