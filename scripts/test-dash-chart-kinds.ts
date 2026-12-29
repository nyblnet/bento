#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash chart kinds rig: area, donut, combo and the secondary axis.
//
//   node scripts/test-dash-chart-kinds.ts
//
// WHAT THIS PROVES. Each chart type the editor offers maps to a charts-lite
// option that SAYS that type to the renderer (read back with
// `chartTypeOfOption`, not trusted from the binding), and the binding it is
// stored as is one an EARLIER build can draw: `kind` stays bar/line/pie/scatter
// and the refinement rides in an additive `variant`. A kind or variant this
// build has never heard of is kept, and drawn as columns rather than as an
// empty axis.

import {
  optionFor, chartTypeOf, chartTypeOfOption, withChartType, seriesTypeOf, onSecondary,
  lineRefused, CHART_TYPES, type ChartBinding,
} from '../dash/src/chart.ts'
import { CHART_PRESETS } from '../kernel/src/charts.ts'
import type { TableSheet } from '../dash/src/model.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

const sheet = (): TableSheet => ({
  id: 'sh', name: 'S', kind: 'table',
  rids: [[1, 4]],
  columns: [
    { id: 'region', name: 'Region', type: 'text' },
    { id: 'month', name: 'Month', type: 'date' },
    { id: 'value', name: 'Value', type: 'money', format: '£#,##0' },
    { id: 'units', name: 'Units', type: 'number' },
    { id: 'prob', name: 'Probability', type: 'percent', format: '0%' },
  ],
  data: {
    region: { enc: 'dict', dict: ['North', 'South'], idx: [0, 1, 0, 1] },
    month: { enc: 'raw', v: ['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01'] },
    value: { enc: 'raw', v: [10, 20, 30, 40] },
    units: { enc: 'raw', v: [1, 2, 3, 4] },
    prob: { enc: 'raw', v: [0.5, 0.25, 1, 0.75] },
  },
  steps: [],
})

type Ser = { type: string; name: string; data: Array<number | null>; areaStyle?: unknown; yAxisIndex?: number }
const S = (o: Record<string, unknown>) => o.series as Ser[]
const base: ChartBinding = { x: 'month', series: ['value', 'units'], kind: 'bar', aggregate: 'none' }
const OLD_KINDS = ['bar', 'line', 'pie', 'scatter']

// --------------------------------------------- every type, there and back
for (const type of CHART_TYPES) {
  const b = withChartType(base, type)
  ok(chartTypeOf(b) === type, `${type}: the binding reads back as ${type}`)
  ok(OLD_KINDS.includes(b.kind), `${type}: stored kind "${b.kind}" is one every earlier build draws`)
  const o = optionFor(sheet(), b)
  ok(chartTypeOfOption(o) === type, `${type}: the kernel option says ${type} (read back: ${chartTypeOfOption(o)})`)
  // An earlier build ignores `variant`: what it would draw from the same binding.
  const old = { ...b }
  delete old.variant
  const oo = optionFor(sheet(), old)
  const types = S(oo).map((s) => s.type)
  ok(!!CHART_PRESETS[b.kind] && types.length > 0 && types.every((t) => OLD_KINDS.includes(t)) &&
    S(oo).some((s) => s.data.some((v) => v != null || typeof v === 'object')),
  `${type}: an earlier build still draws it, as ${b.kind} (${types.join(',')})`)
  // through the file: JSON is the format
  const back = JSON.parse(JSON.stringify(b)) as ChartBinding
  ok(chartTypeOf(back) === type, `${type}: survives a JSON round trip`)
}

// ------------------------------------------------------------- area
{
  const o = optionFor(sheet(), withChartType(base, 'area'))
  ok(S(o).every((s) => s.type === 'line' && !!s.areaStyle), 'area: every series is a filled line (areaStyle)')
  const l = optionFor(sheet(), withChartType(base, 'line'))
  ok(S(l).every((s) => s.type === 'line' && !s.areaStyle), 'line: no fill')
  // over a category with no order, an area is a line's claim and is refused alike
  const byRegion = withChartType({ ...base, x: 'region', aggregate: 'sum' }, 'area')
  ok(lineRefused(sheet(), byRegion), 'area over Region is refused, as a line is')
  const r = optionFor(sheet(), byRegion)
  ok(S(r).every((s) => s.type === 'bar' && !s.areaStyle), 'refused area is drawn as columns, unfilled')
  const allowed = optionFor(sheet(), { ...byRegion, allowLine: true })
  ok(S(allowed).every((s) => s.type === 'line' && !!s.areaStyle), '"draw anyway" draws the area')
}

// ------------------------------------------------------------- donut
{
  const d = optionFor(sheet(), withChartType(base, 'donut'))
  const r = S(d)[0] as unknown as { radius: unknown }
  ok(Array.isArray(r.radius) && parseFloat(String((r.radius as string[])[0])) > 0,
    `donut: inner radius > 0 (${JSON.stringify(r.radius)})`)
  ok(Array.isArray(r.radius) &&
    Math.abs(parseFloat(String((r.radius as string[])[0])) / parseFloat(String((r.radius as string[])[1])) - 0.75) < 0.01,
  'donut: hole is 75% of the ring, Excel\'s default holeSize')
  const p = optionFor(sheet(), withChartType(base, 'pie'))
  ok(typeof (S(p)[0] as unknown as { radius: unknown }).radius === 'string', 'pie: no hole')
}

// ------------------------------------------------------------- combo
{
  const b = withChartType({ ...base, series: ['value', 'units', 'prob'] }, 'combo')
  const o = optionFor(sheet(), b)
  ok(S(o).map((s) => s.type).join(',') === 'bar,line,line', 'combo default: first series columns, the rest lines (Excel)')
  ok(!Array.isArray(o.yAxis) && S(o).every((s) => s.yAxisIndex === undefined), 'combo default: no secondary axis')
  ok(seriesTypeOf(b, 'value') === 'bar' && seriesTypeOf(b, 'prob') === 'line', 'seriesTypeOf follows the default')

  const own = optionFor(sheet(), { ...b, seriesType: { value: 'line', units: 'bar', prob: 'bogus' as 'bar' } })
  ok(S(own).map((s) => s.type).join(',') === 'line,bar,line', 'combo per-series type is honoured; a bad value falls back to the default')

  const sec = { ...b, secondary: ['prob'] }
  const so = optionFor(sheet(), sec)
  const ya = so.yAxis as Array<{ axisLabel?: { formatter?: string } }>
  ok(Array.isArray(ya) && ya.length === 2, 'secondary: two value axes')
  ok(S(so)[2].yAxisIndex === 1 && S(so)[0].yAxisIndex === undefined, 'secondary: the chosen series names yAxisIndex 1')
  ok(Array.isArray(ya) && ya[1]?.axisLabel?.formatter === '{value}%', 'secondary axis takes its own series\' format (%)')
  ok(JSON.stringify(S(so)[2].data) === JSON.stringify([50, 25, 100, 75]), 'secondary percent series is scaled to percent, on its own axis')
  ok(JSON.stringify(S(so)[0].data) === JSON.stringify([10, 20, 30, 40]), 'primary money series is not scaled by the right axis')
  ok((so.grid as { right?: number })?.right === 56, 'room is made on the right for the second axis\' labels')
  ok(chartTypeOfOption(so) === 'combo', 'a two-axis option reads back as combo')

  const allRight = optionFor(sheet(), { ...b, secondary: ['value', 'units', 'prob'] })
  ok(!Array.isArray(allRight.yAxis), 'every series on the right is just one axis')
  ok(!onSecondary(withChartType(b, 'bar'), 'prob') &&
    !Array.isArray(optionFor(sheet(), { ...withChartType(b, 'bar'), secondary: ['prob'] }).yAxis),
  'a secondary list on a non-combo chart is ignored')

  const byRegion = { ...b, x: 'region', aggregate: 'sum' as const, secondary: ['prob'] }
  ok(lineRefused(sheet(), byRegion), 'combo lines over Region are refused like any line')
  const rr = optionFor(sheet(), byRegion)
  ok(S(rr).every((s) => s.type === 'bar') && Array.isArray(rr.yAxis), 'refused combo: lines become columns, the second axis stays')
  const allBars = { ...byRegion, seriesType: { units: 'bar' as const, prob: 'bar' as const } }
  ok(!lineRefused(sheet(), allBars), 'a combo of columns only has no line to refuse')
}

// ------------------------------------------------- type changes forget
{
  const b: ChartBinding = { ...withChartType(base, 'combo'), allowLine: true, seriesType: { value: 'line' },
    secondary: ['units'], title: 'T', colors: { value: '#ff0000' }, future: { keep: 1 } }
  const n = withChartType(b, 'area')
  ok(n.allowLine === undefined && n.seriesType === undefined && n.secondary === undefined,
    'changing type forgets the line permission and the combo choices')
  ok(n.title === 'T' && n.colors?.value === '#ff0000' && JSON.stringify(n.future) === '{"keep":1}',
    'changing type keeps title, colours and unknown fields')
  ok(!('variant' in withChartType(n, 'bar')), 'back to a plain type: no variant left behind')
}

// --------------------------------------------- unknown kinds and variants
{
  const radar = { ...base, kind: 'radar' as ChartBinding['kind'], future: 1 }
  ok(chartTypeOf(radar) === null, 'an unknown kind reads as unknown, not as bar')
  const o = optionFor(sheet(), radar)
  ok(S(o).length === 2 && S(o).every((s) => s.type === 'bar'), 'an unknown kind is drawn as columns, not an empty axis')
  const back = JSON.parse(JSON.stringify(radar)) as ChartBinding
  ok(back.kind === 'radar' && back.future === 1, 'an unknown kind and its fields survive the file')
  const wf = { ...base, variant: 'waterfall' as ChartBinding['variant'] }
  ok(chartTypeOf(wf) === 'bar', 'an unknown variant leaves the kind it refines')
  ok(S(optionFor(sheet(), wf)).every((s) => s.type === 'bar'), 'an unknown variant draws its kind')
  // an earlier build's picker rewrites kind and keeps variant
  const stale = { ...withChartType(base, 'donut'), kind: 'bar' as const }
  ok(chartTypeOf(stale) === 'bar', 'a variant beside a kind it does not refine is ignored (donut re-picked as Bar elsewhere)')
  ok(chartTypeOf({ ...withChartType(base, 'area'), kind: 'pie' }) === 'pie', 'area re-picked as Pie elsewhere is a pie')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
