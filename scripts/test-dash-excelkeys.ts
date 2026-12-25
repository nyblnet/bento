#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash EXCEL KEYS rig — the rules behind Excel's first-ten-minutes keys.
//
//   node scripts/test-dash-excelkeys.ts
//
// WHY THIS EXISTS. An Excel user's hands decide in the first ten minutes
// whether a spreadsheet is a spreadsheet. Each of these keys has ONE right
// answer, Excel's, and every wrong one is quiet: ⌘↓ from the empty cell above
// a table that lands on the table's LAST row instead of its first; AutoSum that
// adds the header's year into the total; a fill handle that turns Q4 into Q5;
// ⌘End that lands on the empty frontier. The rules live in excelkeys.ts and
// select.ts as pure functions so every case here is Excel's own, exactly.
// The browser half (real keys, real mouse) is test-dash-excelkeys-browser.mjs.

import {
  autoSumRange, fillHandleReach, namedSeries, invertedFill, dateStamp, timeStamp, type Probe,
} from '../dash/src/excelkeys.ts'
import {
  keyToAction, actionSig, Selection, applyMotion, fillSeries, fillCells, type KeyLike,
} from '../dash/src/select.ts'

let failures = 0
let checks = 0
const j = (v: unknown): string => JSON.stringify(v)
function ok(cond: boolean, msg: string): void {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
function eq(got: unknown, want: unknown, msg: string): void {
  const same = j(got) === j(want)
  ok(same, same ? msg : `${msg} — got ${j(got)}, wanted ${j(want)}`)
}

/** A sheet as rows of cells: number, string, or null for blank. */
function probeOf(rows: Array<Array<number | string | null>>): Probe {
  return (r, c) => {
    const v = rows[r]?.[c] ?? null
    return v === null ? 'blank' : typeof v === 'number' ? 'number' : 'other'
  }
}

console.log('\n-- Alt+= AutoSum: which range')
{
  // A: Amount / 1 / 2 / 3 / (active)
  const col = probeOf([['Amount'], [1], [2], [3], [null]])
  eq(autoSumRange(col, 4, 0), { top: 1, left: 0, bottom: 3, right: 0 },
    'below a column of numbers: the run up to (not including) the header')
  const twoBlocks = probeOf([[1], [2], ['x'], [4], [5], [null]])
  eq(autoSumRange(twoBlocks, 5, 0), { top: 3, left: 0, bottom: 4, right: 0 },
    'a label stops the run — only the block touching the cell is summed')
  const gap = probeOf([[1], [2], [3], [null], [null]])
  eq(autoSumRange(gap, 4, 0), { top: 0, left: 0, bottom: 3, right: 0 },
    'a blank directly above is skipped and INCLUDED: =SUM(A1:A4) from A5')
  const row = probeOf([[4, 5, 6, null]])
  eq(autoSumRange(row, 0, 3), { top: 0, left: 0, bottom: 0, right: 2 },
    'nothing above: the run of numbers to the LEFT')
  const both = probeOf([[null, 9], [7, null]])
  eq(autoSumRange(both, 1, 1), { top: 0, left: 1, bottom: 0, right: 1 },
    'numbers above AND to the left: above wins, as in Excel')
  const leftLabel = probeOf([['Total', 3, 4, null]])
  eq(autoSumRange(leftLabel, 0, 3), { top: 0, left: 1, bottom: 0, right: 2 },
    'leftwards the label stops the run too')
  eq(autoSumRange(probeOf([['a', 'b'], [null, null]]), 1, 1), null,
    'no numbers anywhere: null, and the caller types =SUM() with the caret inside')
  eq(autoSumRange(probeOf([[null]]), 0, 0), null, 'A1 on an empty sheet: null, no out-of-range probe')
  eq(autoSumRange(probeOf([['Head'], [null], [null]]), 2, 0), null,
    'blanks leading to a LABEL are not a range')
}

console.log('\n-- double-click on the fill handle: how far')
{
  // column A holds 5 values; B1 is the seed
  const data: Array<Array<number | string | null>> = [[1, 'f'], [2, null], [3, null], [4, null], [5, null], [null, null]]
  const filled = (r: number, c: number): boolean => (data[r]?.[c] ?? null) !== null
  eq(fillHandleReach(filled, { top: 0, left: 1, bottom: 0, right: 1 }, 6, 2), 4,
    'fills to the last row of the column to the LEFT')
  const rightOnly: Array<Array<number | string | null>> = [['f', 1], [null, 2], [null, 3], [null, null]]
  const f2 = (r: number, c: number): boolean => (rightOnly[r]?.[c] ?? null) !== null
  eq(fillHandleReach(f2, { top: 0, left: 0, bottom: 0, right: 0 }, 4, 2), 2,
    'with nothing to the left, the column to the RIGHT decides')
  const blocked: Array<Array<number | string | null>> = [[1, 'f'], [2, null], [3, 'keep'], [4, null]]
  const f3 = (r: number, c: number): boolean => (blocked[r]?.[c] ?? null) !== null
  eq(fillHandleReach(f3, { top: 0, left: 1, bottom: 0, right: 1 }, 4, 2), 1,
    'stops BEFORE a cell in the fill column that already holds something — never overwrites')
  eq(fillHandleReach(() => false, { top: 0, left: 1, bottom: 0, right: 1 }, 4, 3), null,
    'no neighbouring data: null, nothing happens')
  eq(fillHandleReach((r, c) => c === 0 && r === 0, { top: 0, left: 1, bottom: 0, right: 1 }, 4, 3), null,
    'a neighbour that ends beside the seed: null — there is nowhere to go')
}

console.log('\n-- the fill handle: Excel\'s built-in lists')
{
  eq(fillSeries(['Mon'], 4), ['Mon', 'Tue', 'Wed', 'Thu'], 'Mon → Tue, Wed, Thu')
  eq(fillSeries(['Fri'], 4), ['Fri', 'Sat', 'Sun', 'Mon'], 'weekdays WRAP: Sat → Sun → Mon')
  eq(fillSeries(['Monday'], 3), ['Monday', 'Tuesday', 'Wednesday'], 'long day names stay long')
  eq(fillSeries(['MONDAY'], 2), ['MONDAY', 'TUESDAY'], 'CAPITALS stay capitals')
  eq(fillSeries(['mon'], 2), ['mon', 'tue'], 'lower case stays lower')
  eq(fillSeries(['Mon', 'Wed'], 4), ['Mon', 'Wed', 'Fri', 'Sun'], 'two seeds give the step: Mon, Wed → Fri, Sun')
  eq(fillSeries(['Jan'], 3), ['Jan', 'Feb', 'Mar'], 'Jan → Feb, Mar')
  eq(fillSeries(['January'], 3), ['January', 'February', 'March'], 'January → February, March')
  eq(fillSeries(['November'], 4), ['November', 'December', 'January', 'February'], 'months wrap: December → January')
  eq(fillSeries(['Jan', 'Apr'], 4), ['Jan', 'Apr', 'Jul', 'Oct'], 'Jan, Apr → Jul, Oct (a quarter at a time)')
  eq(fillSeries(['Q3'], 4), ['Q3', 'Q4', 'Q1', 'Q2'], 'Q3 → Q4 → Q1: quarters are cyclic in Excel')
  eq(fillSeries(['Qtr1'], 3), ['Qtr1', 'Qtr2', 'Qtr3'], 'Qtr1 → Qtr2')
  eq(fillSeries(['Quarter 4'], 3), ['Quarter 4', 'Quarter 1', 'Quarter 2'], 'Quarter 4 → Quarter 1')
  eq(fillSeries(['Q5'], 3), ['Q5', 'Q6', 'Q7'], 'Q5 is no quarter: a numbered label, it counts on')
  eq(fillSeries(['Item 1'], 3), ['Item 1', 'Item 2', 'Item 3'], 'Item 1 → Item 2 (numbered labels still count)')
  eq(fillSeries(['Mon', 'Jan'], 4), ['Mon', 'Jan', 'Mon', 'Jan'], 'a day and a month are not one list: repeat')
  eq(fillSeries(['Mon', 'Mon'], 3), ['Mon', 'Mon', 'Mon'], 'a flat run of one name repeats')
  eq(fillSeries(['Mon', 'Tue', 'Thu'], 4), ['Mon', 'Tue', 'Thu', 'Mon'], 'an uneven step is no series: repeat')
  eq(fillSeries(['Monday Club'], 2), ['Monday Club', 'Monday Club'], 'a name INSIDE other text is not the list')
  eq(namedSeries(['Sept']), null, 'Sept is not in Excel\'s list (Sep is)')
  eq(fillSeries([1, 2], 4), [1, 2, 3, 4], 'control: 1, 2 → 3, 4')
  eq(fillSeries([2, 4], 3), [2, 4, 6], 'control: 2, 4 → 6')
  eq(fillSeries([5], 3), [5, 5, 5], 'control: a single number copies on a plain drag')
  eq(fillSeries(['2026-01-31'], 3), ['2026-01-31', '2026-02-01', '2026-02-02'], 'control: a single date steps by day')
  eq(fillSeries(['2026-01-15', '2026-02-15'], 4), ['2026-01-15', '2026-02-15', '2026-03-15', '2026-04-15'],
    'control: dates a month apart step by month')
}

console.log('\n-- ctrl-drag: Excel\'s inverse fill')
{
  eq(invertedFill([5], 4), [5, 6, 7, 8], 'a single number COUNTS by one')
  eq(invertedFill([1, 2], 4), [1, 2, 1, 2], 'a series is COPIED instead of continued')
  eq(invertedFill(['Mon'], 3), ['Mon', 'Mon', 'Mon'], 'a name is copied')
  eq(invertedFill([], 3), [], 'no seeds, nothing')
  const vals = fillCells([{ v: 5 }], 3, 'invert').map((c) => c.v)
  eq(vals, [5, 6, 7], 'fillCells honours the inverse mode')
  const f = fillCells([{ f: '=A1' }], 2, 'invert')
  eq(f.map((c) => c.f), ['=A1', '=A1'], 'a formula is still copied (and translated by the caller), never counted')
}

console.log('\n-- the keys')
{
  const a = (key: string, m: Partial<KeyLike> = {}) => keyToAction({ key, ...m })
  eq(a('r', { ctrlKey: true }), { kind: 'fillRight' }, 'ctrl+R is Fill Right')
  eq(a('r', { metaKey: true }), { kind: 'fillRight' }, '⌘R is Fill Right')
  eq(a('R', { ctrlKey: true, shiftKey: true }), null, 'ctrl+⇧R is not claimed')
  eq(a(';', { ctrlKey: true }), { kind: 'stamp', what: 'date' }, 'ctrl+; is today')
  eq(a(';', { ctrlKey: true, shiftKey: true }), { kind: 'stamp', what: 'time' }, 'ctrl+⇧; is now')
  eq(a(':', { ctrlKey: true, shiftKey: true }), { kind: 'stamp', what: 'time' }, 'and so is the ":" a US layout reports for it')
  eq(a(';'), null, 'a bare ; still types')
  eq(a('=', { altKey: true }), { kind: 'autoSum' }, 'Alt+= is AutoSum')
  eq(a('≠', { altKey: true }), { kind: 'autoSum' }, '⌥= on a Mac (which arrives as ≠) is AutoSum')
  eq(a('=', { altKey: true, ctrlKey: true }), null, 'ctrl+Alt+= is not AutoSum')
  eq(a('=', {}), null, 'a bare = still starts a formula')
  eq(a('ArrowDown', { altKey: true }), null, 'Alt+↓ is still refused')
  eq(a('`', { ctrlKey: true }), { kind: 'showFormulas' }, 'ctrl+` shows formulas')
  eq(a('`'), null, 'a bare ` types')
  eq(a('1', { ctrlKey: true }), { kind: 'formatCells' }, 'ctrl+1 is Format Cells')
  eq(a('1'), null, 'a bare 1 types')
  eq(a('F2', { shiftKey: true }), { kind: 'comment' }, '⇧F2 is a comment')
  eq(a('F2'), { kind: 'edit' }, 'F2 still edits')
  eq(actionSig({ kind: 'stamp', what: 'date' }), 'stamp.date', 'the two stamps are two card rows')
  eq(actionSig({ kind: 'stamp', what: 'time' }), 'stamp.time', '…the second one')
}

console.log('\n-- ⌘arrow from a blank cell, and ⌘End')
{
  // rows 0-4 filled, 5 blank, 6-7 filled
  const filled = (r: number, c: number): boolean => c === 0 && ((r >= 0 && r <= 4) || r === 6 || r === 7)
  const s = new Selection(20, 3)
  const jump = (row: number, dr: number): number => {
    s.moveTo(row, 0)
    s.move(dr, 0, { jump: true, filled })
    return s.cursor.row
  }
  eq(jump(5, 1), 6, 'from a BLANK cell above a block, ⌘↓ lands on the block\'s FIRST cell (not its last)')
  eq(jump(5, -1), 4, 'and ⌘↑ from it lands on the previous block\'s last cell')
  eq(jump(6, 1), 7, 'from a filled cell, the run to the block\'s end is unchanged')
  eq(jump(4, 1), 6, 'from the end of a block, the next block\'s first cell is unchanged')
  eq(jump(10, -1), 7, 'from a blank far below, ⌘↑ lands on the nearest filled cell')

  const t = new Selection(60, 26)
  t.moveTo(2, 2)
  applyMotion(t, { kind: 'end', whole: true, extend: false }, { last: () => ({ row: 9, col: 3 }) })
  eq([t.cursor.row, t.cursor.col], [9, 3], '⌘End goes to the last USED cell the grid reports')
  t.moveTo(0, 0)
  applyMotion(t, { kind: 'end', whole: true, extend: true }, { last: () => ({ row: 9, col: 3 }) })
  eq([t.active.head.row, t.active.head.col, t.cursor.row], [9, 3, 0], '⌘⇧End extends to it and keeps the cursor')
  applyMotion(t, { kind: 'end', whole: false, extend: false }, { last: () => ({ row: 9, col: 3 }) })
  eq([t.cursor.row, t.cursor.col], [0, 25], 'a bare End is untouched by `last`')
  applyMotion(t, { kind: 'end', whole: true, extend: false })
  eq([t.cursor.row, t.cursor.col], [59, 25], 'with no `last`, ⌘End keeps its old meaning')
}

console.log('\n-- the stamps are static text the typing path reads')
{
  const d = new Date(2026, 0, 5, 9, 7, 30)
  eq(dateStamp(d), '2026-01-05', '⌘; writes the LOCAL date, ISO')
  eq(timeStamp(d), '09:07', '⌘⇧; writes hours and minutes, zero-padded')
}

console.log(`\n${failures ? 'FAILED' : 'PASSED'} — ${checks - failures}/${checks} checks`)
if (failures) process.exit(1)
