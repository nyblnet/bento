#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash Goal Seek (Data ▸ Goal Seek…), with no DOM.
//
//   node scripts/test-dash-goalseek.ts
//
// What Excel's Goal Seek does, held against dash/src/goalseek.ts:
//
//   · Excel's defaults: 100 iterations, done within 0.001 of the target.
//   · From the cell's own value: x² = 49 from 1 is 7, from -1 is -7.
//   · A loan: the principal a payment affords, and the rate it implies —
//     each checked against the closed form, not against the solver.
//   · No solution (x² = -1) and a changing cell the formula does not read:
//     "may not have found a solution", within the iteration budget, and the
//     changing cell is not moved by a search that got nowhere.
//   · Excel's refusals: "Cell must contain a formula." for a value in Set
//     cell, "Cell must contain a value." for a formula in By changing cell.
//   · NOTHING IS WRITTEN while it searches: the document is byte-identical
//     afterwards, and the one patch OK commits is one cell, its format kept,
//     undone by one undo.

import {
  GOAL_MAX_ITER, GOAL_TOLERANCE, goalEvaluator, goalProblemText, goalSeek, goalStatusText, parseTarget, solve,
} from '../dash/src/goalseek.ts'
import { Store } from '../dash/src/store.ts'
import type { CanvasCell, CanvasSheet, DashDoc } from '../dash/src/model.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

function workbook(cells: Record<string, CanvasCell>, extra: Partial<DashDoc> = {}): DashDoc {
  const sheet: CanvasSheet = { id: 's1', name: 'Sheet1', kind: 'canvas', cells } as CanvasSheet
  return {
    format: 'bento/dash', version: 1, docId: 'goalseek-rig', title: 'Goal Seek',
    sheets: [sheet], ...extra,
  } as unknown as DashDoc
}

const seek = (doc: DashDoc, setCell: string, toValue: string | number, changingCell: string) =>
  goalSeek(doc, { sheetId: 's1', setCell, toValue, changingCell })

const outcome = (r: ReturnType<typeof seek>) => {
  if ('problem' in r) throw new Error(`refused: ${r.problem}`)
  return r.outcome
}

// ================================================= Excel's defaults
console.log('Excel\'s iteration settings')
ok(GOAL_MAX_ITER === 100, 'at most 100 iterations (Excel: Maximum Iterations 100)')
ok(GOAL_TOLERANCE === 0.001, 'done within 0.001 (Excel: Maximum Change 0.001)')

// ================================================= the solver alone
console.log('\nthe solver, on plain functions')
{
  const sq = (x: number) => x * x
  const a = solve(sq, 49, 1)
  ok(a.found && Math.abs(a.x - 7) < 1e-6, `x² = 49 from 1 finds 7 (${a.x}, ${a.iterations} evaluations)`)
  const b = solve(sq, 49, -1)
  ok(b.found && Math.abs(b.x + 7) < 1e-6, `x² = 49 from -1 finds the OTHER root, -7 (${b.x})`)
  const c = solve(sq, 49, 0)
  ok(c.found && Math.abs(Math.abs(c.x) - 7) < 1e-6, `x² = 49 from 0 (the flat bottom) still finds a root (${c.x})`)
  const d = solve(sq, -1, 3)
  ok(!d.found && d.iterations <= 100, `x² = -1 has no solution: not found, within 100 evaluations (${d.iterations})`)
  ok(Math.abs(d.value) < 0.1, `…and it reports the closest it got, the bottom of the bowl (${d.value})`)
  const e = solve(() => 5, 10, 3)
  ok(!e.found && e.x === 3 && e.iterations <= 100,
    `a formula that ignores the input: not found, and the input left where it started (${e.x})`)
  const f = solve(Math.sqrt, 3, -5)
  ok(f.found && Math.abs(f.x - 9) < 1e-3, `SQRT from -5 (an error to start) walks out of the error to 9 (${f.x})`)
  const g = solve((x) => (x > 3 ? 1 : -1), 0.5, 0)
  ok(!g.found && g.iterations <= 100, 'a step with no crossing value: bracketed, bisected, and honestly not found')
  const h = solve(Math.exp, 1e6, 0)
  ok(h.found && Math.abs(h.x - Math.log(1e6)) < 1e-6, `e^x = 1,000,000 from 0 (${h.x})`)
  const i = solve(sq, 49, 1, { maxIter: 3 })
  ok(!i.found && i.iterations <= 3, `a budget of 3 is a budget of 3 (${i.iterations})`)
  const j = solve(sq, 49, 7)
  ok(j.found && j.x === 7 && j.iterations === 1, 'already there: found at once, the cell unchanged')
}

// ================================================= through a workbook
console.log('\nthrough the workbook recalculation')
{
  const doc = workbook({ A1: { v: 1 }, B1: { f: '=A1^2' } })
  const before = JSON.stringify(doc)
  const o = outcome(seek(doc, 'B1', '49', 'A1'))
  ok(o.found && Math.abs(o.x - 7) <= 1e-6, `B1 = A1^2 to 49 by changing A1 → ${o.x}`)
  ok(Math.abs(o.value - 49) <= GOAL_TOLERANCE, `…and B1 computes ${o.value}`)
  ok(JSON.stringify(doc) === before, 'NOTHING was written while it searched: the document is unchanged')
  ok(goalStatusText(o) === 'Goal Seeking with Cell B1 found a solution.', `"${goalStatusText(o)}"`)
  ok(Object.keys(o.cells).length === 1 && o.cells.A1?.v === o.x, 'the patch OK commits is the one cell')

  const neg = outcome(seek(workbook({ A1: { v: -1 }, B1: { f: '=A1^2' } }), '$B$1', 49, '$A$1'))
  ok(neg.found && Math.abs(neg.x + 7) <= 1e-6 && neg.setCell === 'B1' && neg.changingCell === 'A1',
    `from -1 it is -7 (${neg.x}); $-pinned refs are the same cells`)

  const empty = outcome(seek(workbook({ B1: { f: '=A1*3+1' } }), 'b1', 10, 'a1'))
  ok(empty.found && Math.abs(empty.x - 3) < 1e-9 && empty.start === 0,
    `an EMPTY changing cell starts from 0 (Excel allows it): 3·x+1 = 10 → ${empty.x}`)

  // a chain: B1 reads C1 reads A1, across another sheet as well
  const chain = workbook({ A1: { v: 2 }, C1: { f: '=Other!A1*A1' }, B1: { f: '=C1+1' } })
  chain.sheets.push({ id: 's2', name: 'Other', kind: 'canvas', cells: { A1: { v: 4 } } } as CanvasSheet)
  const ch = outcome(seek(chain, 'B1', 21, 'A1'))
  ok(ch.found && Math.abs(ch.x - 5) < 1e-9, `through a chain and another sheet: 4·x+1 = 21 → ${ch.x}`)

  // a format is kept: OK replaces the value, nothing else
  const fmt = outcome(seek(workbook({ A1: { v: 1, format: '$#,##0', bold: true }, B1: { f: '=A1*2' } }), 'B1', 50, 'A1'))
  ok(fmt.cells.A1?.format === '$#,##0' && fmt.cells.A1?.bold === true && fmt.cells.A1?.v === 25,
    `the changing cell keeps its format (${JSON.stringify(fmt.cells.A1)})`)
}

// ================================================= a loan
console.log('\na loan, PMT-style')
{
  // B1 = the monthly payment on A1 borrowed over 30 years at A2 a year
  const doc = workbook({ A1: { v: 200000 }, A2: { v: 0.06 }, B1: { f: '=PMT(A2/12,360,A1)' } })
  const pv = outcome(seek(doc, 'B1', -1500, 'A1'))
  const r = 0.06 / 12
  const exact = 1500 * (1 - Math.pow(1 + r, -360)) / r
  ok(pv.found && Math.abs(pv.x - exact) < 0.01,
    `the principal a 1,500 payment affords: ${pv.x.toFixed(2)} (closed form ${exact.toFixed(2)})`)
  const rate = outcome(seek(doc, 'B1', -1500, 'A2'))
  const pmtAt = (y: number) => { const m = y / 12; return -200000 * m / (1 - Math.pow(1 + m, -360)) }
  ok(rate.found && Math.abs(pmtAt(rate.x) + 1500) <= GOAL_TOLERANCE,
    `the rate at which 200,000 costs 1,500 a month: ${(rate.x * 100).toFixed(4)}% (PMT there ${pmtAt(rate.x).toFixed(5)})`)
  ok(rate.iterations < 100, `…in ${rate.iterations} evaluations`)
}

// ================================================= no solution / no dependency
console.log('\nwhen there is no answer')
{
  const doc = workbook({ A1: { v: 3 }, B1: { f: '=A1^2' } })
  const none = outcome(seek(doc, 'B1', -1, 'A1'))
  ok(!none.found && none.iterations <= GOAL_MAX_ITER, `x² = -1: not found within ${GOAL_MAX_ITER} (${none.iterations})`)
  ok(goalStatusText(none) === 'Goal Seeking with Cell B1 may not have found a solution.', `"${goalStatusText(none)}"`)

  const indep = workbook({ A1: { v: 3 }, C1: { v: 5 }, B1: { f: '=C1*2' } })
  const nd = outcome(seek(indep, 'B1', 50, 'A1'))
  ok(!nd.found && nd.x === 3 && nd.value === 10,
    `B1 does not read A1: not found, A1 stays 3 and B1 is still 10 (${nd.x}, ${nd.value})`)

  const errs = outcome(seek(workbook({ A1: { v: 1 }, B1: { f: '=1/0+A1' } }), 'B1', 5, 'A1'))
  ok(!errs.found && errs.x === 1 && Number.isNaN(errs.value), 'a formula that is always an error: not found, A1 untouched')
}

// ================================================= Excel's refusals
console.log('\nExcel\'s refusals')
{
  const doc = workbook({ A1: { v: 1 }, A2: { f: '=A1+1' }, A3: { v: 'hello' }, B1: { f: '=A1^2' }, C1: { v: 4 } })
  const problem = (r: ReturnType<typeof seek>) => ('problem' in r ? r.problem : null)
  ok(problem(seek(doc, 'C1', 1, 'A1')) === 'set-formula', 'a VALUE in Set cell is refused')
  ok(goalProblemText('set-formula') === 'Cell must contain a formula.', `in Excel's words: "${goalProblemText('set-formula')}"`)
  ok(problem(seek(doc, 'D9', 1, 'A1')) === 'set-formula', 'an EMPTY Set cell is refused the same way')
  ok(problem(seek(doc, 'B1', 1, 'A2')) === 'change-value', 'a FORMULA in By changing cell is refused')
  ok(goalProblemText('change-value') === 'Cell must contain a value.', `in Excel's words: "${goalProblemText('change-value')}"`)
  ok(problem(seek(doc, 'B1', 1, 'A3')) === 'change-number', 'text in By changing cell is refused')
  ok(problem(seek(doc, 'B1:B2', 1, 'A1')) === 'set-ref', 'a range is not a cell')
  ok(problem(seek(doc, 'B1', 1, 'nonsense')) === 'change-ref', 'nor is nonsense')
  ok(problem(seek(doc, 'B1', 'abc', 'A1')) === 'to-value', 'To value must be a number')
  ok(problem(seek(doc, 'B1', '', 'A1')) === 'to-value', '…and not empty')
  ok(problem(seek(doc, 'B1', '1,000', 'A1')) === null, '"1,000" is a number')
  const tbl = { ...doc, sheets: [{ id: 's1', name: 'T', kind: 'table', columns: [], data: {}, rids: [] }] } as unknown as DashDoc
  ok(problem(seek(tbl, 'B1', 1, 'A1')) !== null, 'a dataset sheet is refused, not searched')
}

// ================================================= the evaluator is a sandbox
console.log('\nthe evaluator is a sandbox')
{
  const doc = workbook({ A1: { v: 1 }, B1: { f: '=A1*10' } })
  const ev = goalEvaluator(doc, 's1', { row: 0, col: 1 }, { row: 0, col: 0 })
  ok(ev(4) === 40 && ev(-2) === -20, 'it evaluates the formula at any candidate')
  ok((doc.sheets[0] as CanvasSheet).cells.A1.v === 1, 'and the document still holds 1')
}

// ================================================= To value, as a cell entry reads it
console.log('\nTo value is read like a typed number, in the viewer\'s separator')
{
  ok(parseTarget('0,5', ',') === 0.5, `"0,5" with a decimal comma is 0.5 (${parseTarget('0,5', ',')})`)
  ok(parseTarget('12,75', ',') === 12.75, `"12,75" with a decimal comma is 12.75, not 1275 (${parseTarget('12,75', ',')})`)
  ok(parseTarget('0,5', '.') === 0.5, `"0,5" is 0.5 even where the point is the decimal (${parseTarget('0,5', '.')})`)
  ok(parseTarget('1,000', '.') === 1000, `"1,000" groups thousands where the point is the decimal (${parseTarget('1,000', '.')})`)
  ok(parseTarget('1.234,5', ',') === 1234.5, `"1.234,5" is 1234.5 (${parseTarget('1.234,5', ',')})`)
  ok(parseTarget('50%') === 0.5, `"50%" is 0.5, as a cell entry reads it (${parseTarget('50%')})`)
  const doc = workbook({ A1: { v: 1 }, B1: { f: '=A1' } })
  const o = outcome(seek(doc, 'B1', '0,5', 'A1'))
  ok(o.target === 0.5 && Math.abs(o.x - 0.5) < 0.001, `Goal Seek B1=A1 to "0,5" solves for 0.5 (target ${o.target}, A1 ${o.x})`)
}

// ================================================= only the precedents recompute
console.log('\nonly what the set cell reads is recomputed per candidate')
{
  const N = 5000
  const cells: Record<string, CanvasCell> = { A1: { v: 1 }, B1: { f: '=A1^2' } }
  for (let i = 2; i < N + 2; i++) {
    cells[`C${i}`] = { v: i }
    cells[`D${i}`] = { f: `=C${i}*2+SUM(C2:C10)` }
  }
  const doc = workbook(cells)
  const ev = goalEvaluator(doc, 's1', { row: 0, col: 1 }, { row: 0, col: 0 })
  ok(!ev.full && ev.live === 1, `B1=A1^2 beside ${N} unrelated formulas recomputes 1 formula per try (${ev.live})`)
  ok(ev(7) === 49, 'and still computes 49 at 7')
  let t0 = performance.now()
  const found = outcome(seek(doc, 'B1', 49, 'A1'))
  const tFound = performance.now() - t0
  ok(found.found && Math.abs(found.x - 7) < 0.001, `found 7 (${found.x}) in ${tFound.toFixed(0)} ms`)
  t0 = performance.now()
  const miss = outcome(seek(doc, 'B1', -1, 'A1'))
  const tMiss = performance.now() - t0
  // 100 full recalculations of this sheet took ~8 s; 100 cone evaluations
  // take a few ms. The bound is loose so a slow CI box stays green.
  ok(!miss.found && tMiss < 3000, `no solution, 100 tries, in ${tMiss.toFixed(0)} ms (< 3000)`)
}

console.log('\nthe cone agrees with a full recalculation')
{
  const at = (doc: DashDoc, set: string, change: string, xs: number[], label: string, sheetId = 's1') => {
    const pos = (a: string) => {
      const m = /^([A-Z]+)(\d+)$/.exec(a)!
      return { row: Number(m[2]) - 1, col: m[1].charCodeAt(0) - 65 }
    }
    const cone = goalEvaluator(doc, sheetId, pos(set), pos(change))
    const full = goalEvaluator(doc, sheetId, pos(set), pos(change), { full: true })
    const same = xs.every((x) => Object.is(cone(x), full(x)))
    ok(same && !cone.full, `${label}: ${xs.map((x) => `${x}→${String(cone(x))}`).join(', ')} (${cone.live} live)`)
  }
  at(workbook({ A1: { v: 1 }, B1: { f: '=A1+1' }, C1: { f: '=B1*B1' }, D1: { f: '=C1-A1' }, E1: { f: '=Z9' } }),
    'D1', 'A1', [0, 3, -2.5], 'a chain of formulas')
  at(workbook({ A1: { v: 1 }, A2: { v: 2 }, B1: { f: '=SUM(A1:A3)' } }),
    'B1', 'A3', [0, 5, 10], 'a range whose tail is the EMPTY changing cell')
  at(workbook({ A1: { v: 1 }, A2: { v: 2 }, A3: { v: 3 }, B1: { f: '=A1:A3*2' }, C1: { f: '=B3+1' } }),
    'C1', 'A3', [0, 4, 9], 'a cell read out of a spill reads its anchor')
  at(workbook({ A1: { v: 1 }, B1: { f: '=Rate*100' } }, { names: { Rate: { ref: 'A1' } } } as Partial<DashDoc>),
    'B1', 'A1', [0.05, 0.2], 'a defined name')
  {
    const s2 = { id: 's2', name: 'Calc', kind: 'canvas', cells: { B1: { f: '=Sheet1!A1*3' } } } as unknown as CanvasSheet
    const doc = workbook({ A1: { v: 1 }, B1: { f: '=calc!B1+1' } })
    doc.sheets.push(s2)
    at(doc, 'B1', 'A1', [2, 7], 'across sheets, both ways')
  }
}

// ================================================= one patch, one undo
console.log('\nOK is one patch, undone by one undo')
{
  const doc = workbook({ A1: { v: 1 }, B1: { f: '=A1^2' } })
  const store = new Store(doc)
  const o = outcome(seek(store.doc, 'B1', 49, 'A1'))
  store.commit({ op: 'setCanvasCells', sheet: 's1', cells: o.cells })
  const a1 = () => (store.doc.sheets[0] as CanvasSheet).cells.A1?.v
  ok(Math.abs((a1() as number) - 7) < 1e-6, `after OK, A1 holds ${a1()}`)
  store.undo()
  ok(a1() === 1, `one undo restores 1 (${a1()})`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
