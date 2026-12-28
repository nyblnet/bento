#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash REMOVE DUPLICATES / TRIM WHITESPACE rig — dedupe.ts, no DOM.
//
//   node scripts/test-dash-dedupe.ts
//
// WHY THIS EXISTS. Remove Duplicates DELETES ROWS on a judgement of sameness,
// and every way that judgement can differ from Excel's is a row the reader
// expected to keep and did not (or a duplicate they expected gone). So the
// comparison is pinned case by case — case, 1 vs 1.0 vs the text "1", blanks,
// dates as Excel serials, text-formatted dates, errors — and then the PATCH:
// rows close up within the range only, cells outside it stay, formulas travel
// with their row, Excel's message is word for word, and one undo restores the
// sheet exactly. The last section reads main.ts and tabs.ts: a correct
// planner nothing calls is a failure this project has shipped before.

import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

const {
  dupKey, scanDuplicates, dedupeMessage, planCanvasDedupe, planTableDedupe,
  trimText, planCanvasTrim, planTableTrim, trimMessage, clipToUsed, touchesSpill, _internals,
} = await import('../dash/src/dedupe.ts')
const { recalcCells, canvasCellSource } = await import('../dash/src/cellformula.ts')
const { parseDoc } = await import('../dash/src/model.ts')
const { Store, readCell } = await import('../dash/src/store.ts')
const { FormulaError } = await import('../dash/src/formula.ts')
const { computeCanvas } = await import('../dash/src/promote.ts')
const { ACTIONS } = await import('../dash/src/tabs.ts')

type DashDoc = import('../dash/src/model.ts').DashDoc
type TableSheet = import('../dash/src/model.ts').TableSheet
type CanvasSheet = import('../dash/src/model.ts').CanvasSheet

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
const same = (a: unknown, b: unknown): boolean => dupKey(a) === dupKey(b)
/** The document as data: key order inside a record and the `modified` stamp
 *  are not content, so an undo is compared on everything else. */
const canon = (v: unknown): string => JSON.stringify(v, function (k, x) {
  if (k === 'modified') return undefined
  if (x && typeof x === 'object' && !Array.isArray(x)) {
    return Object.fromEntries(Object.keys(x).sort().map((key) => [key, (x as Record<string, unknown>)[key]]))
  }
  return x
})

// ============================================================ the comparison

console.log('\n-- what Excel calls the same value')
{
  ok(same('apple', 'APPLE') && same('Apple', 'aPPLE'), 'text is compared case-insensitively')
  ok(!same('a', 'a '), 'and NOTHING is trimmed: "a" and "a " are two values')
  ok(!same(' a', 'a'), 'a leading space is a different value too')
  ok(same(1, 1.0), '1 and 1.0 are one number')
  ok(!same(1, 1.004), 'the UNDERLYING value is compared: 1.004 (shown as 1.00) is not 1')
  ok(same(0, -0), '0 and -0 are one value')
  ok(!same(1, '1'), 'the number 1 and the text "1" are two values (Excel\'s comparison is typed)')
  ok(!same(true, 'TRUE'), 'TRUE and the text "TRUE" are two values')
  ok(same(true, true) && !same(true, false), 'booleans compare by value')
  ok(same(null, undefined) && same(null, ''), 'blank, absent and an empty string are one blank')
  ok(!same(null, 0), 'blank is not zero')
  ok(same('2024-01-01', '2024-01-01'), 'a date equals the same date')
  ok(same('2024-01-01', 45292), 'a date IS its Excel serial: 2024-01-01 equals the number 45292')
  ok(same('2024-01-01 00:00', '2024-01-01'), 'midnight on a day equals that day (one serial)')
  ok(same('12:00', 0.5), 'a time of day is its fraction: 12:00 equals 0.5')
  ok(!same('2024-01-01', '2024-01-02'), 'different days differ')
  ok(dupKey('2024-01-01', true) !== dupKey('2024-01-01'), 'a TEXT-formatted (@) "2024-01-01" is text, not a date')
  ok(dupKey('2024-01-01', true) === dupKey('2024-01-01', true), 'and equals the same text')
  ok(same(new FormulaError('#N/A'), new FormulaError('#N/A')), 'two #N/A are one value')
  ok(!same(new FormulaError('#N/A'), '#N/A'), 'an error is not the text that spells it')
  ok(!same(new FormulaError('#N/A'), new FormulaError('#DIV/0!')), 'different errors differ')
  ok(same(['a', 'b'], ['A', 'B']) && !same(['a', 'b'], ['b', 'a']), 'a list cell compares element-wise, in order')
}

console.log('\n-- whole rows, first occurrence kept')
{
  const rows = [['a', 1], ['A', 1], ['a', 2], ['a', 1.0], [null, null], ['', undefined]]
  const s = scanDuplicates(rows, [0, 1])
  eq(s.keep, [true, false, true, false, true, false], 'a row is a duplicate only when EVERY compared column matches')
  eq([s.removed, s.unique], [3, 3], 'and the counts are what Excel reports')
  const one = scanDuplicates(rows, [0])
  eq(one.keep, [true, false, false, false, true, false], 'comparing one column ignores the others')
  ok(!scanDuplicates([['a|b', 'c'], ['a', 'b|c']], [0, 1]).keep.includes(false),
    'columns cannot run into each other (no separator collision)')
}

console.log('\n-- Excel\'s message, word for word')
{
  eq(dedupeMessage(3, 5), '3 duplicate values found and removed; 5 unique values remain.', 'the removal sentence')
  eq(dedupeMessage(0, 7), 'No duplicate values found.', 'and the nothing-found sentence')
}

// ============================================================ the spreadsheet patch

const cvDoc = (cells: Record<string, unknown>): DashDoc => parseDoc(JSON.stringify({
  format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId: 'd', title: 't',
  sheets: [{ id: 'cv', name: 'Grid', kind: 'canvas', cells }],
})).doc

console.log('\n-- on a spreadsheet: within the range, one undo')
{
  const cells = {
    A1: { v: 'Name' }, B1: { v: 'Qty' }, C1: { v: 'Note' },
    A2: { v: 'apple' }, B2: { v: 1 }, C2: { v: 'first' },
    A3: { v: 'APPLE' }, B3: { v: 1.0 }, C3: { v: 'dup of 2' },
    A4: { v: 'pear' }, B4: { v: 2, bold: true }, C4: { v: 'kept' },
    A5: { v: 'apple' }, B5: { v: '1' }, C5: { v: 'text 1 differs' },
    A6: { v: 'pear' }, B6: { v: 2 }, C6: { v: 'dup of 4' },
    D2: { v: 'outside' }, D6: { v: 'outside too' },
    A8: { v: 'below the range' },
  }
  const doc = cvDoc(cells)
  const before = canon(doc)
  const store = new Store(doc)
  const cv = () => store.doc.sheets[0] as CanvasSheet
  const out = planCanvasDedupe(store.doc, cv(), { top: 0, left: 0, bottom: 5, right: 2 }, { header: true, cols: [0, 1] })
  eq([out.removed, out.unique], [2, 3], '2 duplicates removed, 3 unique remain (header excluded)')
  eq(out.patches.length, 1, 'ONE patch')
  store.commit(out.patches)
  const v = (k: string) => (cv().cells[k] as { v?: unknown } | undefined)?.v
  eq([v('A1'), v('A2'), v('A3'), v('A4'), v('A5'), v('A6')], ['Name', 'apple', 'pear', 'apple', undefined, undefined],
    'the kept rows close up to the top; the header stays')
  eq([v('C2'), v('C3'), v('C4')], ['first', 'kept', 'text 1 differs'], 'every column of a kept row moves with it')
  eq((cv().cells.B3 as { bold?: boolean }).bold, true, 'appearance moves with the cell')
  eq(cv().cells.B4?.v, '1', 'the text "1" survives as text')
  eq([v('D2'), v('D6'), v('A8')], ['outside', 'outside too', 'below the range'], 'cells outside the range do not move')
  ok(!('A5' in cv().cells) && !('C6' in cv().cells), 'vacated cells are REMOVED, not left as {}')
  store.undo()
  eq(canon(store.doc), before, 'one undo restores the sheet exactly')
  store.redo()
  eq(v('A3'), 'pear', 'and redo reapplies it')
}

console.log('\n-- headers off, a column subset, formulas')
{
  const cells = {
    A1: { v: 'x' }, B1: { v: 10 }, C1: { f: '=B1*2' },
    A2: { v: 'x' }, B2: { v: 20 }, C2: { f: '=B2*2' },
    A3: { v: 'y' }, B3: { v: 30 }, C3: { f: '=B3*2' },
  }
  const doc = cvDoc(cells)
  const cv = doc.sheets[0] as CanvasSheet
  const out = planCanvasDedupe(doc, cv, { top: 0, left: 0, bottom: 2, right: 2 }, { header: false, cols: [0] })
  eq([out.removed, out.unique], [1, 2], 'headers off: row 1 is data and compared')
  const p = out.patches[0] as { cells: Record<string, { v?: unknown; f?: string } | null> }
  eq(p.cells.C2?.f, '=B2*2', 'a formula moved up one row reads its new row, as a fill would move it')
  eq(p.cells.B2?.v, 30, 'and the value beside it came with it')
  eq(p.cells.A3, null, 'the last row is cleared')
  // compared by COMPUTED value
  const fdoc = cvDoc({ A1: { f: '=1+1' }, A2: { v: 2 }, A3: { f: '="2"' } })
  const fcv = fdoc.sheets[0] as CanvasSheet
  const fo = planCanvasDedupe(fdoc, fcv, { top: 0, left: 0, bottom: 2, right: 0 },
    { header: false, cols: [0], computed: computeCanvas(fcv.cells) })
  eq([fo.removed, fo.unique], [1, 2], 'a formula is compared by what it computes: =1+1 duplicates 2, ="2" does not')
  const none = planCanvasDedupe(doc, cv, { top: 0, left: 0, bottom: 2, right: 2 }, { header: false, cols: [1] })
  eq([none.removed, none.unique, none.patches.length], [0, 3, 0], 'nothing to remove writes nothing')
  eq(planCanvasDedupe(doc, cv, { top: 0, left: 0, bottom: 2, right: 2 }, { header: false, cols: [] }).refusal,
    'no-columns', 'no column ticked is refused')
  eq(planCanvasDedupe(doc, cv, { top: 0, left: 0, bottom: 0, right: 2 }, { header: true, cols: [0] }).refusal,
    'no-rows', 'a header with nothing under it is refused')
  const dates = cvDoc({ A1: { v: '2024-01-01' }, A2: { v: 45292 }, A3: { v: '2024-01-01', format: '@' } })
  const dcv = dates.sheets[0] as CanvasSheet
  const dout = planCanvasDedupe(dates, dcv, { top: 0, left: 0, bottom: 2, right: 0 }, { header: false, cols: [0] })
  eq([dout.removed, dout.unique], [1, 2], 'a date duplicates its serial; the text-formatted one is text and stays')
}

console.log('\n-- a table placed on the grid is not shuffled from outside')
{
  const doc = parseDoc(JSON.stringify({
    format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId: 'd', title: 't',
    sheets: [
      { id: 'cv', name: 'Grid', kind: 'canvas', cells: { A1: { v: 'a' }, A2: { v: 'a' } } },
      {
        id: 'tb', name: 'T', kind: 'table', rids: [[1, 1]], nextRid: 2,
        columns: [{ id: 'c', name: 'C', type: 'text' }], data: { c: { enc: 'raw', v: ['z'] } },
        steps: [], placed: { on: 'cv', r: 3, c: 0 },
      },
    ],
  })).doc
  const cv = doc.sheets[0] as CanvasSheet
  eq(planCanvasDedupe(doc, cv, { top: 0, left: 0, bottom: 6, right: 1 }, { header: false, cols: [0] }).refusal,
    'placed-table', 'a range overlapping a placed table is refused')
  eq(planCanvasDedupe(doc, cv, { top: 0, left: 0, bottom: 1, right: 0 }, { header: false, cols: [0] }).removed,
    1, 'a range beside it is not')
}

console.log('\n-- a spilled array is read, and never moved in part')
{
  // A2 `=D2:D4*1` spills 5, 5, 7 into A2:A4; no cell is stored at A3 or A4.
  const cells = {
    A1: { v: 'N' }, B1: { v: 'K' },
    A2: { f: '=D2:D4*1' }, B2: { v: 'x' }, B3: { v: 'x' }, B4: { v: 'y' },
    D2: { v: 5 }, D3: { v: 5 }, D4: { v: 7 },
  }
  const doc = cvDoc(cells)
  const cv = doc.sheets[0] as CanvasSheet
  const r = recalcCells(canvasCellSource({ cells: cv.cells }))
  eq([r.values.get('0,2'), r.values.get('0,3')], [5, 7], '(the engine spills 5 and 7 into A3 and A4)')
  const box = { top: 0, left: 0, bottom: 3, right: 1 }
  const out = planCanvasDedupe(doc, cv, box, { header: true, cols: [0], computed: r.values, spills: r.spills })
  eq([out.refusal, out.patches.length], ['spill', 0],
    'a range holding part of a spilled array is refused, as Excel refuses changing part of an array')
  eq(planCanvasDedupe(doc, cv, box, { header: true, cols: [0], computed: r.values }).refusal, 'spill',
    'and refused from the computed map alone (a value with no stored cell is spill output)')
  eq(planCanvasDedupe(doc, cv, { top: 0, left: 0, bottom: 1, right: 1 }, { header: true, cols: [0], computed: r.values, spills: r.spills }).refusal,
    'spill', 'the ANCHOR alone is part of the array too: moving it drags the whole spill')
  ok(!touchesSpill(cv, { top: 0, left: 1, bottom: 3, right: 1 }, r.values, r.spills),
    'a range beside the spill does not touch it')
  const beside = planCanvasDedupe(doc, cv, { top: 0, left: 1, bottom: 3, right: 1 }, { header: true, cols: [1], computed: r.values, spills: r.spills })
  eq([beside.removed, beside.unique], [1, 2], 'and dedupes as usual')
  eq(_internals.shown(cv, r.values, 3, 0), 7, 'a spill-covered cell READS its spilled value, not blank')
}

console.log('\n-- a whole-column selection is clipped to the used range')
{
  const cells = { A1: { v: 'Name' }, A2: { v: 'a' }, A3: { v: 'b' }, A4: { v: 'c' }, A5: { v: 'd' } }
  const doc = cvDoc(cells)
  const cv = doc.sheets[0] as CanvasSheet
  // what a column-header click hands over: used rows plus the frontier
  const raw = { top: 0, left: 0, bottom: 57, right: 0 }
  const box = clipToUsed(cv, raw)
  eq(box, { top: 0, left: 0, bottom: 4, right: 0 }, 'A1:A58 is clipped to A1:A5, Excel\'s used range')
  const out = planCanvasDedupe(doc, cv, box!, { header: true, cols: [0] })
  eq([out.removed, out.unique, out.patches.length], [0, 4, 0], 'no duplicates found, nothing written')
  eq(dedupeMessage(out.removed, out.unique), 'No duplicate values found.', 'and Excel\'s sentence for it')
  eq(clipToUsed(cv, { top: 9, left: 0, bottom: 20, right: 3 }), null, 'a selection wholly past the data is nothing')
  eq(clipToUsed(cv, { top: 0, left: 0, bottom: 2, right: 5 }), { top: 0, left: 0, bottom: 2, right: 0 },
    'columns past the data are clipped too; a range inside the data is untouched')
  // blank rows INSIDE the used range are rows, and two blank rows are duplicates
  const gap = cvDoc({ A1: { v: 'a' }, A4: { v: 'b' }, B6: { v: 'far' } })
  const gcv = gap.sheets[0] as CanvasSheet
  const gb = clipToUsed(gcv, { top: 0, left: 0, bottom: 99, right: 0 })!
  eq(gb, { top: 0, left: 0, bottom: 5, right: 0 }, 'the used range is the whole sheet\'s, as Excel\'s is')
  const go = planCanvasDedupe(gap, gcv, gb, { header: false, cols: [0] })
  eq([go.removed, go.unique], [3, 3], 'blank rows inside it are compared (one blank kept)')
  // duplicates that are all blank at the foot move nothing: no empty patch
  const foot = cvDoc({ A1: { v: 'a' }, A2: { v: 'b' }, B4: { v: 'x' } })
  const fo = planCanvasDedupe(foot, foot.sheets[0] as CanvasSheet, { top: 0, left: 0, bottom: 3, right: 0 }, { header: false, cols: [0] })
  eq([fo.removed, fo.patches.length], [1, 0], 'a removal that moves nothing commits NO patch (no do-nothing undo step)')
}

// ============================================================ the dataset patch

const tableDoc = (): DashDoc => parseDoc(JSON.stringify({
  format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId: 'd', title: 't',
  sheets: [{
    id: 'sh', name: 'S', kind: 'table', rids: [[1, 6]], nextRid: 7,
    columns: [
      { id: 'who', name: 'Who', type: 'text' },
      { id: 'n', name: 'N', type: 'number' },
    ],
    data: {
      who: { enc: 'dict', dict: ['Ada', 'ADA', 'Bo'], idx: [0, 1, 2, 0, 2, 0] },
      n: { enc: 'raw', v: [1, 1, 2, 3, 2, 1] },
    },
    cells: { 'who:2': { note: 'a note on the duplicate' }, 'n:6': { v: 9, by: 'me' } },
    steps: [{ op: 'import', from: 'x.csv', at: '2026-01-01T00:00:00Z' }],
  }],
})).doc

console.log('\n-- on a dataset: a direct edit, one undo')
{
  const doc = tableDoc()
  const before = canon(doc)
  const store = new Store(doc)
  const sh = () => store.doc.sheets[0] as TableSheet
  const out = planTableDedupe(sh(), ['who', 'n'])
  eq([out.removed, out.unique], [2, 4],
    'Ada/1, ADA/1 (dup), Bo/2, Ada/3, Bo/2 (dup), Ada/9 (the hand correction is the value compared)')
  ok(!out.patches.some((p) => p.op === 'applySteps'), 'no step is appended — the grid shows stored bytes')
  store.commit(out.patches)
  const col = (id: string) => {
    const n = sh().rids.reduce((a, [, k]) => a + k, 0)
    return Array.from({ length: n }, (_, i) => readCell(sh().data[id], i))
  }
  eq(col('who'), ['Ada', 'Bo', 'Ada', 'Ada'], 'the duplicates are gone, stored order kept')
  eq(sh().rids, [[1, 1], [3, 2], [6, 1]], 'the surviving rows keep their rids')
  ok(!sh().cells?.['who:2'], 'a deleted row takes its overrides with it')
  eq(sh().cells?.['n:6']?.v, 9, 'a surviving row keeps its hand correction')
  store.undo()
  eq(canon(store.doc), before, 'one undo restores rows, positions and overrides exactly')
  const oneCol = planTableDedupe(sh(), ['who'])
  eq([oneCol.removed, oneCol.unique], [4, 2], 'comparing Who alone: Ada and Bo remain')
  const viaGetter = planTableDedupe(sh(), ['n'], () => 'same')
  eq(viaGetter.removed, 5, 'the grid supplies what a cell SHOWS (formula columns) through the getter')
  eq(planTableDedupe(sh(), []).refusal, 'no-columns', 'no column ticked is refused')
}

// ============================================================ trim whitespace

console.log('\n-- trim whitespace')
{
  eq(trimText('  a   b  '), 'a b', 'edges trimmed and a run of spaces inside becomes one (TRIM)')
  eq(trimText('\ta\u00a0'), 'a', 'tabs and non-breaking spaces at the edges go too')
  eq(trimText('a\nb'), 'a\nb', 'a line break inside a cell is content')
  const doc = cvDoc({ A1: { v: '  x  ' }, A2: { v: 5 }, A3: { f: '="  y "' }, A4: { v: '   ', bold: true }, A5: { v: 'ok' }, A6: { v: '  ' } })
  const store = new Store(doc)
  const before = canon(store.doc)
  const cv = () => store.doc.sheets[0] as CanvasSheet
  const out = planCanvasTrim(cv(), ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'])
  eq(out.changed, 3, 'only text cells with whitespace to remove are counted')
  store.commit(out.patch!)
  eq(cv().cells.A1?.v, 'x', 'text is trimmed')
  eq(cv().cells.A2?.v, 5, 'a number is untouched')
  eq(cv().cells.A3?.f, '="  y "', 'a formula is untouched')
  eq(j(cv().cells.A4), j({ bold: true }), 'an all-space cell loses its value and keeps its format')
  ok(!('A6' in cv().cells), 'and one with nothing else is removed')
  store.undo()
  eq(canon(store.doc), before, 'one undo restores every cell')
  eq(planCanvasTrim(cv(), ['A5']).patch, null, 'nothing to trim writes nothing')
  eq(trimMessage(3), '3 cell(s) trimmed.', 'the count is reported')
  eq(trimMessage(0), 'No whitespace to trim.', 'and so is nothing')

  const tdoc = parseDoc(JSON.stringify({
    format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId: 'd', title: 't',
    sheets: [{
      id: 'sh', name: 'S', kind: 'table', rids: [[1, 3]], nextRid: 4,
      columns: [{ id: 'a', name: 'A', type: 'text' }, { id: 'f', name: 'F', type: 'text', formula: 'A' }],
      data: { a: { enc: 'raw', v: [' p ', 'q', 'r'] } },
      cells: { 'a:3': { v: '  hand  ' } },
      steps: [],
    }],
  })).doc
  const ts = new Store(tdoc)
  const tbefore = canon(ts.doc)
  const sh = () => ts.doc.sheets[0] as TableSheet
  const tout = planTableTrim(sh(), ['a:1', 'a:2', 'a:3', 'f:1'])
  eq(tout.changed, 2, 'stored value and hand correction both trimmed; the formula column skipped')
  ts.commit(tout.patches)
  eq(readCell(sh().data.a, 0), 'p', 'the stored value')
  eq(sh().cells?.['a:3']?.v, 'hand', 'the hand correction, in place')
  ts.undo()
  eq(canon(ts.doc), tbefore, 'one undo restores both')
}

// ============================================================ wired in

console.log('\n-- the commands are reachable')
{
  const main = readFileSync(new URL('../dash/src/main.ts', import.meta.url), 'utf8')
  ok(/barBtn\('dedupe'/.test(main) && /data-act="dedupe"/.test(main), 'Data ▸ Remove duplicates… is in the menu and listened to')
  ok(/barBtn\('trim'/.test(main) && /data-act="trim"/.test(main), 'Data ▸ Trim whitespace is in the menu and listened to')
  const d = ACTIONS.dedupe as { on: readonly string[] }
  ok(d.on.includes('canvas') && d.on.includes('table') && !d.on.includes('pivot'),
    'both run on a spreadsheet and a dataset, and say why not on a pivot')
}

console.log(`\ndash dedupe: ${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
