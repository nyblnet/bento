#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash pivot power features — Show Values As, date grouping, sort by
// value and Top N — against hand-computed Excel answers.
//
//   node scripts/test-dash-pivot-showas.ts
//
// WHAT THIS PROVES. Every one of these features prints a number that LOOKS
// like an answer whether or not it is one: a percentage of the wrong total
// still sums to something, a running total over items in the wrong order still
// rises, a Top 2 whose grand total still counts the dropped items is a table
// that does not add up. So each mode is held to a figure worked out by hand
// from the eleven rows below, the way Excel computes it:
//
//   1. % of grand / column / row / parent row total — including a NEGATIVE
//      denominator, a group whose values are all blank (blank, not 0%), and a
//      zero denominator (#DIV/0!).
//   2. Difference from (previous), % difference from (previous), running total
//      in and rank largest to smallest — along an inner field and along the
//      outer one (Years), with a missing base item (#NULL!), the first item
//      (blank), totals that do not pin the base field (blank), and dense rank
//      on a tie.
//   3. Date grouping by Years / Quarters / Months / Days, CHRONOLOGICAL across
//      the 2024 → 2025 → 2026 boundary although the data is not in date
//      order, with Excel's labels (Qtr1, Jan, 1-Jan), and text that is not a
//      date reported rather than guessed.
//   4. Sort a row field by a value, both ways, blanks last; Top N with ties
//      kept and the totals recomputed over what is shown; Bottom N.
//   5. The editor's operations write the additive fields and nothing else,
//      and a switched-off option leaves the spec as it was.
//   6. THE OLD-BUILD PATH: the new fields survive parseDoc and a re-save, and
//      the pivot an older build draws — which reads rows/cols/values and
//      spreads the rest through untouched — is the base pivot, every number in
//      it right. A Show-as mode or date level this build does not know is
//      reported and drawn as the plain value.
//   7. A sort or Top N names its value by identity and FOLLOWS it: changing
//      Sum to Min re-points it, removing the value clears it, and a reference
//      naming nothing (a peer, a foreign file) is reported, never silent. One
//      value shown plain AND as % of grand total sits side by side.

import { registerHooks } from 'node:module'

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

const { runPivot, drillDown, readPivotSpec, newPivotSheet } = await import('../dash/src/pivot.ts')
const F = await import('../dash/src/pivotfields.ts')
const { parseDoc } = await import('../dash/src/model.ts')
const { setLocale } = await import('../dash/src/i18n.ts')
type PivotSpec = import('../dash/src/pivot.ts').PivotSpec
type PivotResult = import('../dash/src/pivot.ts').PivotResult
type PivotCell = import('../dash/src/pivot.ts').PivotCell
type TableSheet = import('../dash/src/model.ts').TableSheet

try { setLocale('en') } catch { /* the default is English already */ }

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

// Eleven deals. NOT in date order (2026 comes first), with a negative, a blank
// value, a blank date, a date that is text, and a region whose only value is
// blank.
//                 region   date           value
const ROWS: Array<[string, string | null, number | null]> = [
  ['South', '2026-01-02', 40],
  ['North', '2024-11-15', 100],
  ['South', '2024-12-20', -50],
  ['North', '2025-01-10', 200],
  ['East', '2025-02-05', null],
  ['South', '2025-04-01', 300],
  ['North', '2025-07-04', -20],
  ['East', '2025-10-31', 80],
  ['North', null, 10],
  ['East', 'n/a', 5],
  ['West', '2025-03-03', null],
]

const source = (rows = ROWS): TableSheet => ({
  id: 'src', name: 'Deals', kind: 'table',
  rids: [[1, rows.length]],
  columns: [
    { id: 'region', name: 'Region', type: 'text' },
    { id: 'date', name: 'Date', type: 'date' },
    { id: 'value', name: 'Value', type: 'number' },
  ],
  data: {
    region: { enc: 'raw', v: rows.map((r) => r[0]) },
    date: { enc: 'raw', v: rows.map((r) => r[1]) },
    value: { enc: 'raw', v: rows.map((r) => r[2]) },
  },
  steps: [],
} as unknown as TableSheet)

const spec = (over: Partial<PivotSpec> = {}): PivotSpec => ({
  from: 'src', rows: ['region'], cols: [], values: [{ col: 'value', fn: 'sum' }], ...over,
})

const near = (a: number | null | undefined, b: number): boolean =>
  typeof a === 'number' && Math.abs(a - b) < 1e-9

/** the row whose path labels are exactly `path` (strings), of `kind` */
const rowAt = (res: PivotResult, path: Array<string | null>, kind = 'leaf') =>
  res.rows.find((r) => r.kind === kind && r.path.length === path.length &&
    r.path.every((p, i) => (p === null ? null : String(p)) === path[i]))
/** the column index whose path labels are `path` */
const colAt = (res: PivotResult, path: Array<string | null>, kind = 'leaf'): number =>
  res.columns.findIndex((c) => c.kind === kind && c.path.length === path.length &&
    c.path.every((p, i) => (p === null ? null : String(p)) === path[i]))
const cellAt = (res: PivotResult, rpath: Array<string | null>, rkind = 'leaf', ci = 0): PivotCell | undefined =>
  rowAt(res, rpath, rkind)?.cells[ci]
const v = (c: PivotCell | undefined) => (c ? c.v : undefined)
const show = (c: PivotCell | undefined) => (c ? (c.err ?? c.v) : 'missing')
const labels = (res: PivotResult, depth = 1) =>
  res.rows.filter((r) => r.kind === 'leaf').map((r) => String(r.path[depth - 1] ?? '(blank)'))

// =================================================================== 1
console.log('\n% of grand, column, row and parent row total')
{
  // Region sums: North 100+200-20+10 = 290 · South 40-50+300 = 290 ·
  // East 80+5 = 85 (one blank value) · West: no value at all · grand 665.
  const pv = (mode: string, over: Partial<PivotSpec> = {}) => runPivot(source(), spec({
    values: [{ col: 'value', fn: 'sum', showAs: { mode } as never }], ...over,
  }))
  const g = pv('pctGrand')
  ok(near(v(cellAt(g, ['North'])), 290 / 665) && near(v(cellAt(g, ['East'])), 85 / 665),
    `% of grand total: North 290/665, East 85/665 (${v(cellAt(g, ['North']))}, ${v(cellAt(g, ['East']))})`)
  ok(cellAt(g, ['West'])?.v === null && !cellAt(g, ['West'])?.err,
    'West, whose only value is blank, is BLANK — not 0.00% (a gap is not a share of nothing)')
  ok(near(v(cellAt(g, [], 'grand')), 1), 'the grand total is 100%')
  const leaves = g.rows.filter((r) => r.kind === 'leaf').reduce((a, r) => a + (r.cells[0].v ?? 0), 0)
  ok(near(leaves, 1), `the leaves sum to exactly 100% (${leaves})`)

  // Columns: Date grouped by Years → 2024, 2025, 2026, (blank) — chronological.
  // Column totals: 2024 = 100-50 = 50 · 2025 = 200+300-20+80 = 560 · 2026 = 40 · (blank) = 10+5 = 15.
  const yc = { cols: ['date'], fieldOpts: { date: { group: ['years'] } } } as Partial<PivotSpec>
  const c = pv('pctCol', yc)
  const c24 = colAt(c, ['2024'])
  ok(c24 >= 0, 'a Years-grouped date field makes a 2024 column')
  ok(near(cellAt(c, ['North'], 'leaf', c24)?.v, 2) && near(cellAt(c, ['South'], 'leaf', c24)?.v, -1),
    `% of column total over a NEGATIVE-bearing column: North 100/50 = 200%, South -50/50 = -100% (${cellAt(c, ['North'], 'leaf', c24)?.v}, ${cellAt(c, ['South'], 'leaf', c24)?.v})`)
  const c25 = colAt(c, ['2025'])
  ok(near(cellAt(c, ['North'], 'leaf', c25)?.v, 180 / 560), `North 2025: 180/560 (${cellAt(c, ['North'], 'leaf', c25)?.v})`)
  ok(cellAt(c, ['North'], 'leaf', colAt(c, ['2026']))?.rows === 0 && cellAt(c, ['North'], 'leaf', colAt(c, ['2026']))?.v === null,
    'North has no 2026 deal: the cell stays a GAP, not 0%')
  const gcol = c.columns.findIndex((x) => x.kind === 'grand')
  ok(near(cellAt(c, ['North'], 'leaf', gcol)?.v, 290 / 665), 'the grand-total column is the share of the grand total')

  const r = pv('pctRow', yc)
  ok(near(cellAt(r, ['South'], 'leaf', c24)?.v, -50 / 290) && near(cellAt(r, ['South'], 'leaf', gcol)?.v, 1),
    `% of row total: South 2024 -50/290, and its own total 100% (${cellAt(r, ['South'], 'leaf', c24)?.v})`)

  // % of parent row total: Region > Years.
  const p = pv('pctParentRow', { rows: ['region', 'date'], fieldOpts: { date: { group: ['years'] } } } as Partial<PivotSpec>)
  ok(near(v(cellAt(p, ['North', '2024'])), 100 / 290), `North · 2024 is 100/290 of North (${v(cellAt(p, ['North', '2024']))})`)
  ok(near(v(cellAt(p, ['North'], 'subtotal')), 290 / 665), 'North total is 290/665 of the grand total (its parent)')
  ok(near(v(cellAt(p, [], 'grand')), 1), 'the grand total row is 100% of itself, as in Excel')

  // A zero denominator is Excel's #DIV/0!, not Infinity and not blank.
  const zero = runPivot(source([['A', null, 5], ['B', null, -5]]), spec({
    values: [{ col: 'value', fn: 'sum', showAs: { mode: 'pctGrand' } }],
  }))
  ok(cellAt(zero, ['A'])?.err === '#DIV/0!' && cellAt(zero, ['A'])?.v === null,
    `a grand total of 0 makes every share #DIV/0! (${show(cellAt(zero, ['A']))})`)
}

// =================================================================== 2
console.log('\ndifference from previous, % difference, running total in, rank')
{
  // Rows: Date by Years > Quarters. By hand:
  //   2024: Qtr4 = 100-50 = 50
  //   2025: Qtr1 = 200 (+ two blank values) · Qtr2 = 300 · Qtr3 = -20 · Qtr4 = 80   total 560
  //   2026: Qtr1 = 40
  //   (blank): (blank) = 10+5 = 15
  const yq = { rows: ['date'], fieldOpts: { date: { group: ['years', 'quarters'] } } } as Partial<PivotSpec>
  const pv = (mode: string, base?: Record<string, unknown>) => runPivot(source(), spec({
    ...yq, values: [{ col: 'value', fn: 'sum', showAs: { mode, ...base } as never }],
  }))
  const d = pv('diffPrev') // default base: the innermost row level (Quarters)
  ok(v(cellAt(d, ['2025', 'Qtr1'])) === null && !cellAt(d, ['2025', 'Qtr1'])?.err,
    'the FIRST item has no previous: blank')
  ok(v(cellAt(d, ['2025', 'Qtr2'])) === 100 && v(cellAt(d, ['2025', 'Qtr3'])) === -320 && v(cellAt(d, ['2025', 'Qtr4'])) === 100,
    `Qtr2 300-200 = 100 · Qtr3 -20-300 = -320 · Qtr4 80-(-20) = 100 (${[2, 3, 4].map((q) => v(cellAt(d, ['2025', `Qtr${q}`])))})`)
  ok(v(cellAt(d, ['2025'], 'subtotal')) === null && v(cellAt(d, [], 'grand')) === null,
    'a total that does not pin Quarters is blank, as in Excel')

  const pd = pv('pctDiffPrev')
  ok(near(v(cellAt(pd, ['2025', 'Qtr2'])), 0.5) && near(v(cellAt(pd, ['2025', 'Qtr3'])), -320 / 300) && near(v(cellAt(pd, ['2025', 'Qtr4'])), -5),
    `% difference: Qtr2 +50% · Qtr3 -106.67% · Qtr4 100/-20 = -500% — Excel divides by the base as signed (${[2, 3, 4].map((q) => v(cellAt(pd, ['2025', `Qtr${q}`])))})`)

  // Along the OUTER field: each year against the one before, item by item.
  const dy = pv('diffPrev', { base: 'date', baseLevel: 'years' })
  ok(v(cellAt(dy, ['2025', 'Qtr4'])) === 30, `2025 Qtr4 vs 2024 Qtr4: 80-50 = 30 (${v(cellAt(dy, ['2025', 'Qtr4']))})`)
  ok(cellAt(dy, ['2025', 'Qtr1'])?.err === '#NULL!',
    `2025 Qtr1 vs 2024 Qtr1, which has no deals: #NULL!, Excel's answer for a missing base item (${show(cellAt(dy, ['2025', 'Qtr1']))})`)
  ok(v(cellAt(dy, ['2025'], 'subtotal')) === 510 && v(cellAt(dy, ['2026', 'Qtr1'])) === -160,
    `2025 total 560-50 = 510 · 2026 Qtr1 40-200 = -160 (${v(cellAt(dy, ['2025'], 'subtotal'))}, ${v(cellAt(dy, ['2026', 'Qtr1']))})`)
  const zp = runPivot(source([['A', null, 0], ['B', null, 10]]), spec({
    values: [{ col: 'value', fn: 'sum', showAs: { mode: 'pctDiffPrev', base: 'region' } }],
  }))
  ok(cellAt(zp, ['B'])?.err === '#DIV/0!', `% difference from a previous of 0 is #DIV/0! (${show(cellAt(zp, ['B']))})`)

  const rq = pv('runningTotal')
  ok([1, 2, 3, 4].map((q) => v(cellAt(rq, ['2025', `Qtr${q}`]))).join() === '200,500,480,560',
    `running total in Quarters restarts each year: 200, 500, 480, 560 — ending on the year's own total (${[1, 2, 3, 4].map((q) => v(cellAt(rq, ['2025', `Qtr${q}`])))})`)
  const ry = pv('runningTotal', { base: 'date', baseLevel: 'years' })
  ok(v(cellAt(ry, ['2024'], 'subtotal')) === 50 && v(cellAt(ry, ['2025'], 'subtotal')) === 610 && v(cellAt(ry, ['2026'], 'subtotal')) === 650,
    `running total in Years, across the year boundary: 50 → 610 → 650 (${['2024', '2025', '2026'].map((y) => v(cellAt(ry, [y], 'subtotal')))})`)
  ok(v(cellAt(ry, ['2025', 'Qtr4'])) === 130, `2025 Qtr4 runs on from 2024 Qtr4: 50+80 = 130 (${v(cellAt(ry, ['2025', 'Qtr4']))})`)

  const rk = pv('rankDesc')
  ok([1, 2, 3, 4].map((q) => v(cellAt(rk, ['2025', `Qtr${q}`]))).join() === '2,1,4,3',
    `rank largest to smallest within 2025: Qtr1 200 → 2, Qtr2 300 → 1, Qtr3 -20 → 4, Qtr4 80 → 3 (${[1, 2, 3, 4].map((q) => v(cellAt(rk, ['2025', `Qtr${q}`])))})`)
  const tie = runPivot(source(), spec({ values: [{ col: 'value', fn: 'sum', showAs: { mode: 'rankDesc', base: 'region' } }] }))
  ok(v(cellAt(tie, ['North'])) === 1 && v(cellAt(tie, ['South'])) === 1 && v(cellAt(tie, ['East'])) === 2,
    `a tie shares a rank and the next is the next integer: North 1, South 1, East 2 (${['North', 'South', 'East'].map((x) => v(cellAt(tie, [x])))})`)
  ok(v(cellAt(tie, ['West'])) === null, 'West, with no value, is not ranked')
}

// =================================================================== 3
console.log('\ndate grouping, chronological across year boundaries')
{
  const ym = runPivot(source(), spec({ rows: ['date'], fieldOpts: { date: { group: ['years', 'months'] } } }))
  ok(JSON.stringify(ym.rows.filter((r) => r.kind === 'subtotal').map((r) => String(r.path[0] ?? '(blank)'))) === '["2024","2025","2026","(blank)"]',
    `years come out 2024, 2025, 2026 although 2026 is the first row of the data; the not-a-date item last (${ym.rows.filter((r) => r.kind === 'subtotal').map((r) => r.path[0])})`)
  const months24 = ym.rows.filter((r) => r.kind === 'leaf' && r.path[0] === '2024').map((r) => r.path[1])
  const months25 = ym.rows.filter((r) => r.kind === 'leaf' && r.path[0] === '2025').map((r) => r.path[1])
  ok(JSON.stringify(months24) === '["Nov","Dec"]' && JSON.stringify(months25) === '["Jan","Feb","Mar","Apr","Jul","Oct"]',
    `months are Excel's short names, in calendar order under each year (${months24} | ${months25})`)
  ok(v(cellAt(ym, ['2024', 'Dec'])) === -50 && v(cellAt(ym, ['2024'], 'subtotal')) === 50 && v(cellAt(ym, [], 'grand')) === 665,
    'and they sum: Dec 2024 -50, 2024 total 50, grand total 665 — nothing lost to the grouping')
  ok(ym.rowCaptions.join('|') === 'Years|Date', `the levels are captioned Excel's way: "Years" and "Date" (${ym.rowCaptions})`)
  ok(ym.findings.some((f) => f.kind === 'not-dates' && /not dates.*: 1\./.test(f.detail)),
    'the one date that is text ("n/a") is REPORTED, not parsed into a guess')

  const yq = runPivot(source(), spec({ rows: ['date'], fieldOpts: { date: { group: ['quarters', 'years'] } } }))
  ok(yq.rows.filter((r) => r.kind === 'leaf' && r.path[0] === '2025').map((r) => r.path[1]).join() === 'Qtr1,Qtr2,Qtr3,Qtr4',
    'Years + Quarters (stored in any order) is Years outside, Qtr1..Qtr4 inside')

  const q = runPivot(source(), spec({ rows: ['date'], fieldOpts: { date: { group: ['quarters'] } } }))
  ok(labels(q).join() === 'Qtr1,Qtr2,Qtr3,Qtr4,(blank)' && v(cellAt(q, ['Qtr1'])) === 240 && v(cellAt(q, ['Qtr4'])) === 130,
    `Quarters WITHOUT Years folds every year's Qtr1 together, as Excel's does: Qtr1 = 200+40 = 240, Qtr4 = 100-50+80 = 130 (${labels(q)}; ${v(cellAt(q, ['Qtr1']))}, ${v(cellAt(q, ['Qtr4']))})`)

  const days = runPivot(source(), spec({ rows: ['date'], fieldOpts: { date: { group: ['months', 'days'] } } }))
  ok(days.rows.some((r) => r.kind === 'leaf' && r.path[0] === 'Nov' && r.path[1] === '15-Nov'),
    'Days are labelled the Excel way, "15-Nov"')

  // Drill-down still matches its own cell through a derived level.
  const ymi = ym.rows.findIndex((r) => r.kind === 'leaf' && r.path[0] === '2025' && r.path[1] === 'Jan')
  const dr = drillDown(ym, ymi, 0)
  ok(dr.total === 1 && dr.rows[0] === 3, `drilling 2025 · Jan returns exactly source row 4 (${dr.rows})`)

  // Grouping on a column field too.
  const cy = runPivot(source(), spec({ cols: ['date'], fieldOpts: { date: { group: ['years', 'quarters'] } } }))
  ok(cy.header[0].map((h) => String(h.label)).slice(0, 3).join() === '2024,2025,2026' &&
    cy.header[1].map((h) => String(h.label)).slice(0, 3).join() === 'Qtr4,2024 total,Qtr1',
  `column date grouping: 2024 | 2025 | 2026 over Qtr4 · 2024 total · Qtr1 … (${cy.header[0].map((h) => h.label).slice(0, 3)} / ${cy.header[1].map((h) => h.label).slice(0, 3)})`)
}

// =================================================================== 4
console.log('\nsort by value, Top N')
{
  const s = (over: Partial<PivotSpec>) => labels(runPivot(source(), spec(over)))
  ok(s({ fieldOpts: { region: { sort: { dir: 'desc' } } } }).join() === 'South,North,East,West',
    'largest first: South 290 and North 290 keep data order on the tie, East 85, and West (no value) last')
  ok(s({ fieldOpts: { region: { sort: { dir: 'asc' } } } }).join() === 'East,South,North,West',
    'smallest first: East, South, North — West still last, it has no value to sort by')
  const two = runPivot(source(), spec({
    values: [{ col: 'value', fn: 'count' }, { col: 'value', fn: 'sum' }],
    fieldOpts: { region: { sort: { dir: 'desc', by: { col: 'value', fn: 'count' } } } },
  }))
  ok(labels(two).join() === 'North,South,East,West',
    `sorted by the COUNT value rather than the first: North 4, South 3, East 2 (one blank), West 0 (${labels(two)})`)
  ok(labels(runPivot(source(), spec({ values: two.values }))).join() === 'South,North,East,West',
    'unsorted, the same pivot is in data order (South first)')

  const top2 = runPivot(source(), spec({
    values: [{ col: 'value', fn: 'sum', showAs: { mode: 'pctGrand' } }],
    fieldOpts: { region: { top: { n: 2 } } },
  }))
  ok(labels(top2).join() === 'South,North', `Top 2 keeps South and North (${labels(top2)})`)
  ok(near(v(cellAt(top2, ['North'])), 0.5), `and the grand total is of what is shown: North is 290/580 = 50% (${v(cellAt(top2, ['North']))})`)
  ok(top2.scanned === 7, `the footer counts the rows behind the shown items only (${top2.scanned})`)
  const top1 = runPivot(source(), spec({ fieldOpts: { region: { top: { n: 1 } } } }))
  ok(labels(top1).join() === 'South,North' && v(cellAt(top1, [], 'grand')) === 580,
    'Top 1 with a tie at the cut keeps BOTH tied items, as Excel\'s Top 10 does')
  const bottom = runPivot(source(), spec({ fieldOpts: { region: { top: { n: 1, bottom: true } } } }))
  ok(labels(bottom).join() === 'East' && v(cellAt(bottom, [], 'grand')) === 85, 'Bottom 1 is East, totals 85')
  const inner = runPivot(source(), spec({
    rows: ['region', 'date'], fieldOpts: { date: { top: { n: 1 } } },
  }))
  ok(inner.rows.filter((r) => r.kind === 'leaf' && r.path[0] === 'North').map((r) => r.path[1]).join() === '2025-01-10' &&
    v(cellAt(inner, ['North'], 'subtotal')) === 200,
  'Top 1 on an INNER field is per parent: North keeps its largest deal, and its subtotal follows')
}

// =================================================================== 5
console.log('\nthe editor writes additive fields, and takes them back cleanly')
{
  const s0 = spec({ rows: ['region'], cols: ['date'] })
  const frozen = JSON.stringify(s0)
  const a = F.setShowAs(s0, 0, 'pctGrand')
  ok(JSON.stringify(a.values[0].showAs) === '{"mode":"pctGrand"}', 'Show as % of grand total is { mode: "pctGrand" } on the value')
  ok(JSON.stringify(F.setShowAs(a, 0, null)) === frozen, 'switching back to No calculation leaves the spec byte-identical')
  const b = F.setShowAs(s0, 0, 'diffPrev', { col: 'date', level: 'years' })
  ok(b.values[0].showAs?.base === 'date' && b.values[0].showAs?.baseLevel === 'years', 'a base field is stored with its date level')
  ok(F.setShowAs(s0, 0, 'pctRow', { col: 'date' }).values[0].showAs?.base === undefined, 'a % mode stores no base field')
  const g = F.setDateGroup(s0, 'date', ['quarters', 'years', 'years'])
  ok(JSON.stringify(g.fieldOpts) === '{"date":{"group":["years","quarters"]}}', 'grouping is stored deduplicated, coarsest first')
  ok(JSON.stringify(F.setDateGroup(g, 'date', [])) === frozen, 'ungrouping removes the entry AND the empty map')
  const t = F.setFieldTop(F.setFieldSort(s0, 'region', { dir: 'desc' }), 'region', { n: 3 })
  ok(JSON.stringify(t.fieldOpts) === '{"region":{"sort":{"dir":"desc"},"top":{"n":3}}}', 'sort and Top N sit side by side on the field')
  ok(JSON.stringify(F.setFieldTop(F.setFieldSort(t, 'region', null), 'region', null)) === frozen, 'and both come off cleanly')
  ok(JSON.stringify(s0) === frozen, 'no operation wrote to its input')
  ok(F.setFieldTop(s0, 'region', { n: 0 }) === s0, 'Top 0 is no filter (the spec is returned unchanged)')
}

// =================================================================== 6
console.log('\nthe old-build path: additive, preserved, and the base pivot underneath')
{
  const full: PivotSpec = spec({
    rows: ['date', 'region'],
    values: [{ col: 'value', fn: 'sum', showAs: { mode: 'pctGrand' } }],
    fieldOpts: { date: { group: ['years', 'quarters'] }, region: { sort: { dir: 'desc' }, top: { n: 2 } } },
  })
  const doc = {
    format: 'bento/dash', version: 1, docId: 'd', title: 'w',
    sheets: [source(), newPivotSheet('pv', 'Pivot', full)],
  }
  const parsed = parseDoc(JSON.stringify(doc))
  ok(parsed.ok, 'a workbook with every new field parses')
  const back = parsed.ok ? readPivotSpec(parsed.doc.sheets[1])! : null
  ok(!!back && JSON.stringify(back.fieldOpts) === JSON.stringify(full.fieldOpts) &&
    JSON.stringify(back.values[0].showAs) === JSON.stringify(full.values[0].showAs),
  'fieldOpts and showAs survive parseDoc — the same spread an older build reads the spec with, so a re-save keeps them')

  // What an older build draws: it knows rows/cols/values and nothing else.
  const old = {
    from: full.from, rows: full.rows, cols: full.cols,
    values: full.values.map((x) => ({ col: x.col, fn: x.fn })),
  } as PivotSpec
  const base = runPivot(source(), old)
  ok(base.rows.filter((r) => r.kind === 'subtotal').length === 11 && v(cellAt(base, [], 'grand')) === 665,
    'the base pivot under it — one group per raw date, plain sums, grand 665 — is what an older build shows: right numbers, no grouping')

  const future = runPivot(source(), spec({
    values: [{ col: 'value', fn: 'sum', showAs: { mode: 'pctOfSomethingNew' } as never }],
    fieldOpts: { region: { group: ['fortnights'] } as never },
  }))
  ok(v(cellAt(future, ['North'])) === 290 && future.findings.some((f) => f.kind === 'unknown-show-as'),
    'a Show-as mode this build does not know is REPORTED and the plain value drawn — never a guessed percentage')
  ok(labels(future).join() === 'South,North,East,West', 'a date level it does not know groups nothing')
}

// =================================================================== 7
console.log('\na sort or Top N follows its value; one value shown two ways')
{
  const fo = (x: PivotSpec) => JSON.stringify(x.fieldOpts ?? null)
  const sumRef = { col: 'value', fn: 'sum' as const }
  // Largest first, Top 2, by Sum of Value: South 290, North 290.
  const s = F.setFieldTop(F.setFieldSort(spec(), 'region', { dir: 'desc', by: sumRef }), 'region', { n: 2, by: sumRef })
  ok(labels(runPivot(source(), s)).join() === 'South,North', 'Top 2 by Sum: South, North')
  // Sum → Min. Min per region: South −50, North −20, East 5, West none.
  const m = F.setAgg(s, 0, 'min')
  ok(fo(m) === '{"region":{"sort":{"dir":"desc","by":{"col":"value","fn":"min"}},"top":{"n":2,"by":{"col":"value","fn":"min"}}}}',
    `changing Sum to Min carries the sort AND the Top N with it (${fo(m)})`)
  const mr = runPivot(source(), m)
  ok(labels(mr).join() === 'East,North' && !mr.findings.length,
    `so they still apply, now by Min: East 5, North −20 — not every region in data order (${labels(mr)})`)
  // Two values; removing the one the options rank by clears them, the other does not.
  const two = F.addField(s, 'value', 'values', { fn: 'count' })
  ok(fo(F.removeField(two, 'values', 1)) === fo(s), 'removing a value the options do NOT rank by leaves them')
  const gone = F.removeField(two, 'values', 0)
  ok(gone.fieldOpts === undefined && labels(runPivot(source(), gone)).join() === 'South,North,East,West',
    `removing the value they rank by clears the sort and the Top N (${fo(gone)})`)
  ok(F.toggleField(s, 'value').fieldOpts === undefined, 'so does unticking the column in the field list')
  ok(F.moveField(two, { area: 'values', index: 0 }, { area: 'cols' }).fieldOpts === undefined,
    'and dragging it out of Values')
  ok(fo(F.moveField(two, { area: 'values', index: 0 }, { area: 'values', index: 2 })) === fo(s),
    'a reorder within Values keeps them: they name the value, not its position')

  // A reference that names nothing (a peer's edit, a foreign file) is REPORTED.
  const stale = runPivot(source(), spec({
    fieldOpts: { region: { sort: { dir: 'desc', by: { col: 'value', fn: 'max' } }, top: { n: 1, by: { col: 'value', fn: 'max' } } } },
  }))
  ok(labels(stale).join() === 'South,North,East,West' &&
    stale.findings.filter((f) => f.kind === 'missing-value').length === 2,
  `a sort and a Top N by a value not in Values do nothing — and each says so (${stale.findings.map((f) => f.detail).join(' | ')})`)

  // Rule 2 is column + function + Show Values As: plain and % side by side.
  const pct = F.setShowAs(spec(), 0, 'pctGrand')
  const side = F.addField(pct, 'value', 'values', { fn: 'sum' })
  ok(side.values.length === 2 && !side.values[1].showAs,
    'with Sum of Value shown as % of grand total, adding Value to Values again adds the plain Sum beside it')
  ok(F.addField(side, 'value', 'values', { fn: 'sum' }) === side, 'a THIRD identical Sum is still refused (rule 2)')
  ok(F.setShowAs(side, 1, 'pctGrand') === side, 'and so is making the plain one a second % of grand total')
  const dup = F.duplicateValue(spec(), 0)
  ok(JSON.stringify(dup.values) === '[{"col":"value","fn":"sum"},{"col":"value","fn":"sum","showAs":{"mode":"pctGrand"}}]',
    `"show again" on a plain value adds it as % of grand total, right after it (${JSON.stringify(dup.values)})`)
  ok(JSON.stringify(F.duplicateValue(pct, 0).values[1]) === '{"col":"value","fn":"sum"}',
    'and on a % value adds the plain one')
  const dr = runPivot(source(), dup)
  ok(v(cellAt(dr, ['North'])) === 290 && near(rowAt(dr, ['North'])?.cells[1]?.v, 290 / 665),
    `North reads 290 and 290/665 = 43.6% side by side (${rowAt(dr, ['North'])?.cells.map((c) => c.v)})`)
  ok(dr.header.at(-1)!.map((h) => h.label).join(' | ') === 'Sum of Value | Sum of Value (% of grand total)',
    `the headers tell them apart (${dr.header.at(-1)!.map((h) => h.label).join(' | ')})`)
  // A reference names the % one, not the first Sum of Value found.
  const byPct = { col: 'value', fn: 'sum' as const, showAs: 'pctGrand' as const }
  const sp = F.setFieldSort(dup, 'region', { dir: 'asc', by: byPct })
  ok(fo(sp) === '{"region":{"sort":{"dir":"asc","by":{"col":"value","fn":"sum","showAs":"pctGrand"}}}}', 'a reference to the % value says so')
  ok(fo(F.removeField(sp, 'values', 0)) === fo(sp), 'removing the PLAIN Sum leaves a sort by the % one')
  ok(F.removeField(sp, 'values', 1).fieldOpts === undefined, 'removing the % one clears it')
  ok(fo(F.setShowAs(sp, 1, 'pctRow')).includes('"showAs":"pctRow"'), 'switching the % value to % of row total carries the reference')
  ok(fo(F.setFieldBy(sp, 'region', { col: 'value', fn: 'sum' })) === '{"region":{"sort":{"dir":"asc","by":{"col":"value","fn":"sum"}}}}',
    'the editor\'s "by" menu re-points it at the plain one')
}

console.log(failures === 0 ? `\nALL PASS (${checks} checks)` : `\n${failures} FAILURES of ${checks} checks`)
process.exit(failures ? 1 : 0)
