#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash per-cell formula rig.
//
//   node scripts/test-dash-cellformula.ts
//
// WHAT THIS PROVES. A per-cell formula produces a number that a reader will
// trust without being able to check it, which makes every failure here a
// SILENT one. The three that matter:
//
//   ORDER      `=A1*2` computed before `A1` itself reads a stale value and
//              writes it into the document looking authoritative.
//   CYCLES     a cycle resolved by "whatever we had last time" reports a
//              different answer on each recalculation and nothing says so.
//   ERRORS     an error that becomes a zero is the same sin as a gap drawn as
//              a zero in a chart — an absence rendered as a fact.
//
// Every check below is a NEGATIVE control on one of those: it constructs the
// case where a plausible-looking implementation gets it wrong.

import {
  bindRefs, cellDeps, cellKey, evalCell, isFormula, recalcCells, formulaBody,
  translateCellFormula, shiftSheetFormulas, type CellSource,
} from '../dash/src/cellformula.ts'
import { isErr, type Cell, type Vec } from '../dash/src/formula.ts'
import { parseRef } from '../dash/src/a1.ts'
import {
  canvasCellSource, cellFormulaProblem, recalcWorkbook, workbookSources,
} from '../dash/src/cellformula.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

/** A grid literal: `null` is empty, a leading `=` is a formula. */
function grid(cells: (string | number | null)[][]): CellSource {
  const rows = cells.length
  const cols = Math.max(...cells.map((r) => r.length))
  return {
    rows,
    cols,
    formulaAt: (r, c) => {
      const v = cells[r]?.[c]
      return isFormula(v) ? v : undefined
    },
    valueAt: (r, c) => {
      const v = cells[r]?.[c]
      return isFormula(v) ? null : (v ?? null) as Cell
    },
  }
}

const val = (g: CellSource, ref: string): Cell => {
  const r = parseRef(ref)!
  return recalcCells(g).values.get(cellKey(r.row, r.col)) ?? null
}
const code = (v: Cell): string => (isErr(v) ? String(v) : `not an error (${JSON.stringify(v)})`)

// ------------------------------------------------------------- binding
{
  const { expr, deps } = bindRefs('B4*1.2')
  ok(expr === '_a1_0*1.2', 'a reference is rewritten to a bound name')
  ok(deps.length === 1 && deps[0].cells.length === 1 && deps[0].cells[0].row === 3,
    'and the name carries the position it points at (B4 = row 3, 0-based)')
}
{
  const { deps } = bindRefs('SUM(A1:A4)')
  ok(deps[0].cells.length === 4, 'a range binds to every cell it covers')
}
{
  // the whole reason the scanner is shared with a1.ts rather than re-written
  const { expr } = bindRefs('"A1 is " & A1')
  ok(expr.includes('"A1 is "') && expr.includes('_a1_0'),
    'a reference inside a string literal is TEXT, and only the real one is bound')
  ok(bindRefs('LOG10(2)').deps.length === 0,
    'LOG10 is a call, not a reference to cell LOG10 — the name is followed by (')
  ok(bindRefs('[A1] * 2').deps.length === 0,
    'and [A1] is the escape for a COLUMN named like a cell')
}

// --------------------------------------------------- evaluation, in isolation
{
  const read = (r: { row: number; col: number }): Cell =>
    ([[10, 20], [30, 40]] as Cell[][])[r.row]?.[r.col] ?? null
  ok(evalCell('=A1+B2', read) === 50, 'a formula reads the cells it names')
  ok(evalCell('=SUM(A1:B2)', read) === 100, 'and a range aggregates without `:` being an operator')
  ok(evalCell('A1+1', read) === 11, 'the leading = is optional at this level')
}

// --------------------------------------------------------------- ORDER
{
  // C1 depends on A1, which depends on B1. Any implementation that evaluates
  // in document order gets C1 wrong, and gets it wrong QUIETLY.
  const g = grid([['=B1*2', 5, '=A1+1']])
  const r = recalcCells(g)
  ok(val(g, 'A1') === 10, 'A1 = B1*2 = 10')
  ok(val(g, 'C1') === 11,
    'C1 = A1+1 = 11 — computed AFTER A1 even though it comes first in no useful order')
  ok(r.order.indexOf(cellKey(0, 0)) < r.order.indexOf(cellKey(0, 2)),
    'and the reported order says so')
}
{
  // THE ORDERING TEST THAT BITES. Above, A1 happens to sit left of the cell
  // that needs it, so plain document order gets the right answer by luck and
  // the check proves nothing. Here the dependency chain runs BACKWARDS against
  // the document: A1 needs C1, which needs B1. Anything that walks the grid in
  // order computes A1 from an unsettled C1.
  const g = grid([['=C1+1', 5, '=B1*2']])
  ok(val(g, 'C1') === 10, 'C1 = B1*2 = 10')
  ok(val(g, 'A1') === 11,
    'A1 = C1+1 = 11, with the chain running right-to-left against document order')
}
{
  // and the same, downwards, since a row walk and a column walk fail differently
  const g = grid([['=A3+1'], ['=A1*10'], [4]])
  ok(val(g, 'A2') === 50, 'A2 = A1*10 = 50, where A1 itself waits on a row BELOW it')
}
{
  // a chain long enough that a single pass cannot fake it
  const row: (string | number)[] = [1]
  for (let i = 1; i < 12; i++) row.push(`=${String.fromCharCode(65 + i - 1)}1+1`)
  const g = grid([row])
  ok(val(g, 'L1') === 12, 'a twelve-deep chain settles to the right number in one recalculation')
}

// --------------------------------------------------------------- CYCLES
{
  const g = grid([['=B1', '=A1']])
  ok(code(val(g, 'A1')) === '#CYCLE!', 'a two-cell cycle is #CYCLE!')
  ok(code(val(g, 'B1')) === '#CYCLE!', 'on BOTH cells, not just the one we noticed second')
  ok(recalcCells(g).cycles.length === 2, 'and it is reported, not just rendered')
}
{
  const g = grid([['=A1+1']])
  ok(code(val(g, 'A1')) === '#CYCLE!',
    'a cell that reads ITSELF is a cycle of one — the case a plain edge count misses entirely')
}
{
  const g = grid([['=B1', '=C1', '=A1', '=A1+100']])
  ok(code(val(g, 'D1')) === '#CYCLE!',
    'a cell DOWNSTREAM of a cycle is an error too, never a number computed from a guess')
}
{
  // the check that a cycle does not poison the whole sheet
  const g = grid([['=B1', '=A1'], [7, '=A2*3']])
  ok(val(g, 'B2') === 21, 'a cell unrelated to the cycle still computes')
}

// --------------------------------------------------------------- ERRORS
{
  const g = grid([[0, '=1/A1']])
  ok(code(val(g, 'B1')) === '#DIV/0!', 'division by zero is an error')
  const g2 = grid([[0, '=1/A1', '=B1+5']])
  ok(code(val(g2, 'C1')) === '#DIV/0!',
    'and it PROPAGATES — a formula reading an error is an error, not 5')
}
{
  const g = grid([[null, '=A1+1']])
  ok(val(g, 'B1') === 1, 'an EMPTY cell reads as nothing and arithmetic treats it as 0')
}
{
  const g = grid([[1, '=A50+1']])
  ok(val(g, 'B1') === 1,
    'a reference past the end of the sheet is EMPTY, not #REF! — #REF! means "deleted", and spending it here would make the informative error indistinguishable from a typo')
}
{
  const g = grid([['=#REF!+1']])
  ok(code(val(g, 'A1')) === '#REF!',
    'a #REF! left by an earlier deletion stays #REF!, rather than degrading to a parse failure')
}
{
  const g = grid([['=SUM(A1:XFD1048576)']])
  ok(isErr(val(g, 'A1')), 'a range too large to expand is an error rather than an attempt')
}
{
  const g = grid([['=NOSUCH(1)']])
  ok(isErr(val(g, 'A1')), 'an unknown function is an error')
}

// ------------------------------------------------- text, booleans, and types
{
  const g = grid([['north', '=A1 & " region"']])
  ok(val(g, 'B1') === 'north region', 'text concatenates')
  const g2 = grid([[5, '=IF(A1>3,"big","small")']])
  ok(val(g2, 'B1') === 'big', 'IF picks a branch on a cell value')
}

// ------------------------------------------------- column names still resolve
{
  const g = grid([[1], [2], [3]])
  const cols = new Map<string, Vec>([['amount', [1, 2, 3]]])
  ok(evalCell('=SUM(amount)', () => null, { cols }) === 6,
    'a cell formula can also name a COLUMN — the two systems share one evaluator')
}

// ------------------------------------------------------------ dependencies
{
  const d = cellDeps(formulaBody('=A1+SUM(B1:B3)'))
  ok(d.length === 4, 'cellDeps reports every position read, ranges expanded')
  ok(cellDeps('"B2" & 1').length === 0, 'and none from a string literal')
}

// -------------------------------------------------------------- the classic
{
  // quantity × price down a column, then a total — the thing a person actually
  // types into a spreadsheet on the first day
  const g = grid([
    [2, 3.5, '=A1*B1'],
    [4, 1.25, '=A2*B2'],
    [1, 10, '=A3*B3'],
    [null, null, '=SUM(C1:C3)'],
  ])
  ok(val(g, 'C1') === 7 && val(g, 'C2') === 5 && val(g, 'C3') === 10, 'line totals')
  ok(val(g, 'C4') === 22,
    'and the total sums the COMPUTED line totals, which only works if the sum runs last')
}

// ------------------------------------- moving formulas, and moving the cells
//
// TWO RULES, and conflating them is the classic spreadsheet bug. Copying moves
// the FORMULA and leaves the cells; inserting moves the CELLS and leaves the
// formula. `$` is the tell: it pins against the first and not the second.
{
  ok(translateCellFormula('=A1*2', 1, 0) === '=A2*2',
    'copied one row down, a relative reference follows')
  ok(translateCellFormula('=A1*2', 0, 1) === '=B1*2', 'and one column right')
  ok(translateCellFormula('=$A$1*2', 5, 5) === '=$A$1*2',
    '$ PINS against a copy — that is the whole meaning of $')
  ok(translateCellFormula('=$A1*2', 1, 1) === '=$A2*2',
    'and it pins per-axis: $A holds the column, the row still moves')
  ok(translateCellFormula('12', 3, 0) === '12', 'a plain value is not a formula and does not move')
  ok(translateCellFormula('=A1', 0, 0) === '=A1', 'a zero offset is left exactly alone')
}
{
  const shift = (f: string, axis: 'row' | 'col', at: number, n: number) =>
    shiftSheetFormulas([['k', f]], axis, at, n)[0]?.[1] ?? f
  ok(shift('=$A$5*2', 'row', 0, 1) === '=$A$6*2',
    'inserting a row above $A$5 moves it to $A$6 — $ does NOT pin here, because the cell itself moved')
  ok(shift('=A5', 'row', 9, 1) === '=A5', 'a row inserted BELOW a reference leaves it alone')
  ok(shift('=A5', 'row', 4, -1) === '=#REF!',
    'a reference INTO a deleted row is #REF! — never the row that slid up into the gap, which would be a wrong number wearing a right one\'s clothes')
  ok(shift('=SUM(A1:A10)', 'row', 3, -3) === '=SUM(A1:A7)',
    'a RANGE spanning the hole shrinks: the numbers under the heading are still there, there are just fewer of them')
  ok(shift('=B1', 'col', 0, 1) === '=C1', 'and the same on the column axis')
}
{
  // the pair that proves they are different rules and not one rule twice
  const copied = translateCellFormula('=$A$1+B2', 2, 0)
  const shifted = shiftSheetFormulas([['k', '=$A$1+B2']], 'row', 0, 2)[0][1]
  ok(copied === '=$A$1+B4', 'copying two rows down: $A$1 pinned, B2 followed')
  ok(shifted === '=$A$3+B4', 'inserting two rows at the top: BOTH moved')
  ok(copied !== shifted, 'so the two operations genuinely differ on the same input')
}

// ------------------------------------------ whole columns and rows, A:A and 1:1
// `=AVERAGE(A:A)` was refused at entry ("“:” cannot go there"). Every expected
// value is Excel's for the same sheet; the fixture puts text, a blank gap and a
// far-away cell in the way so a reading that counted them, stopped at the gap or
// clipped to the wrong edge gives a different number.
{
  const sheet = (cells: Record<string, string | number>, id = 's', name = 'S') => {
    const out: Record<string, unknown> = {}
    for (const [a, v] of Object.entries(cells)) out[a] = typeof v === 'string' && v.startsWith('=') ? { f: v } : { v }
    return { id, name, kind: 'canvas', cells: out }
  }
  const at = (r: ReturnType<typeof recalcWorkbook>, id: string, a: string): Cell => {
    const p = parseRef(a)!
    return r.get(id)?.values.get(cellKey(p.row, p.col)) ?? null
  }
  const book = recalcWorkbook(workbookSources({
    sheets: [
      sheet({
        A1: 4, A2: 8, A3: 15, A5: 16, B1: 7, B2: 9, C1: 'x', C2: 100,
        // below row 2, so no formula sits in a row 1:1 or 2:2 adds up
        E11: '=AVERAGE(A:A)', E12: '=SUM(1:1)', E13: '=SUM($B:$C)', E14: '=COUNT(A:A)',
        E15: '=SUM(Data!B:B)', E16: "=SUM('Q3 data'!2:2)", E17: '=MAX(A:A)*2',
      }),
      sheet({ B1: 2, B2: 3, B4: 5, A2: 1000 }, 'd', 'Data'),
      sheet({ A2: 1, B2: 20, C2: 300, A1: 4000 }, 'q', 'Q3 data'),
    ],
  } as never))
  ok(at(book, 's', 'E11') === 10.75, '=AVERAGE(A:A) is 10.75 (Excel): four numbers, the gap at A4 skipped')
  ok(at(book, 's', 'E12') === 11, '=SUM(1:1) is 11 (Excel): A1 + B1, the text in C1 skipped')
  ok(at(book, 's', 'E13') === 116, '=SUM($B:$C) is 116 (Excel): two whole columns')
  ok(at(book, 's', 'E14') === 4, '=COUNT(A:A) is 4 (Excel)')
  ok(at(book, 's', 'E15') === 10, '=SUM(Data!B:B) is 10 (Excel): another sheet\'s whole column, its column A left out')
  ok(at(book, 's', 'E16') === 321, "=SUM('Q3 data'!2:2) is 321 (Excel): a quoted sheet's whole row, its row 1 left out")
  ok(at(book, 's', 'E17') === 32, '=MAX(A:A)*2 is 32 (Excel)')
  for (const f of ['=AVERAGE(A:A)', '=SUM(1:1)', '=SUM($B:$C)', "=SUM('Q3 data'!B:B)", '=SUM(Data!2:5)']) {
    ok(cellFormulaProblem(f) === null, `${f} is accepted at entry — it was refused with "“:” cannot go there"`)
  }
  // fill and structural edits: a whole column has no last row to move
  ok(translateCellFormula('=SUM(A:A)+B$1', 3, 1) === '=SUM(B:B)+C$1',
    'filled one column right and three rows down, A:A becomes B:B (Excel) — it does not grow a row number')
  ok(translateCellFormula('=SUM($A:$A)+SUM(1:1)', 2, 1) === '=SUM($A:$A)+SUM(3:3)',
    '$A:$A stays put, and a whole ROW follows the fill down: 1:1 two rows down is 3:3 (Excel)')
  const shift = (src: string, axis: 'row' | 'col', at0: number, n: number): string =>
    shiftSheetFormulas([['k', src]], axis, at0, n)[0]?.[1] ?? src
  ok(shift('=SUM(A:A)', 'row', 0, 5) === '=SUM(A:A)', 'inserting rows leaves =SUM(A:A) exactly as written (Excel)')
  ok(shift('=SUM(A:A)', 'col', 0, 1) === '=SUM(B:B)', 'inserting a column before A moves it to B:B (Excel)')
  ok(shift('=SUM(A:C)', 'col', 1, -1) === '=SUM(A:B)', 'deleting column B shrinks A:C to A:B (Excel)')
  ok(shift('=SUM(A:A)', 'col', 0, -1) === '=SUM(#REF!)', 'deleting column A itself is #REF! (Excel)')
  ok(shift('=SUM(3:5)', 'row', 0, 2) === '=SUM(5:7)', 'inserting two rows above 3:5 makes it 5:7 (Excel)')
  // A:A costs what the explicit range over the same cells costs — it is clipped
  // to the sheet before anything is bound
  const big: Record<string, unknown> = {}
  for (let r = 0; r < 25_000; r++) big[cellKey(r, 0)] = { v: r + 1 }
  const time = (f: string): { v: Cell; ms: number } => {
    const cells = { ...big, [cellKey(0, 2)]: { f } }
    const runs: number[] = []
    let v: Cell = null
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now()
      v = recalcCells(canvasCellSource({ cells } as never)).values.get(cellKey(0, 2)) ?? null
      runs.push(performance.now() - t0)
    }
    runs.sort((a, b) => a - b)
    return { v, ms: runs[2] }
  }
  // Taken in turns, best of each: one after the other, a busy moment or the
  // first run's warm-up landed on one form only and read as the form's cost.
  const turns = Array.from({ length: 4 }, () => [time('=SUM(A:A)'), time('=SUM(A1:A25000)')])
  const best = (k: number) => ({ v: turns[0][k].v, ms: Math.min(...turns.map((t) => t[k].ms)) })
  const whole = best(0)
  const explicit = best(1)
  ok(whole.v === 312_512_500 && explicit.v === 312_512_500,
    `=SUM(A:A) over 25,000 numbers is 312,512,500, the same as =SUM(A1:A25000) (got ${String(whole.v)})`)
  ok(whole.ms <= Math.max(explicit.ms * 1.5, explicit.ms + 15),
    `and it is no slower: ${whole.ms.toFixed(1)} ms against ${explicit.ms.toFixed(1)} ms for the explicit range`)
}

// --------------------------------------------- ROW, COLUMN, ROWS, COLUMNS
{
  const g = grid([
    [1, 2, null],
    [3, 4, null],
    [null, null, null],
    [null, null, null],
    [null, null, null],
    [null, null, null],
    [null, null, '=ROW()*100+COLUMN()'],
    [null, null, '=ROW(B5)+COLUMN(D2)/10'],
    [null, null, '=ROW(C9)'],
    [null, null, '=ROWS(A1:A10)*100+COLUMNS(B:D)'],
  ])
  ok(val(g, 'C7') === 703, '=ROW()*100+COLUMN() in C7 is 703 (Excel)')
  ok(val(g, 'C8') === 5.4, '=ROW(B5)+COLUMN(D2)/10 is 5.4 (Excel): the ADDRESS, though B5 and D2 are empty')
  ok(val(g, 'C9') === 9, '=ROW(C9) in C9 is 9 (Excel) — asking where a cell is does not read it, so it is no cycle')
  ok(val(g, 'C10') === 1003, '=ROWS(A1:A10)*100+COLUMNS(B:D) is 1003 (Excel): counted as WRITTEN, not clipped to the 2×2 that is filled')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
