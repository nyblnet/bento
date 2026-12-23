// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Charts, bound to columns.
//
// A TILE NAMES A SHEET AND COLUMNS. The series arrays are DERIVED at render and
// never stored — slides learned this the expensive way with `syncLinkedChart`,
// where a chart that carried its own copy of the numbers could disagree with
// the table beside it, go stale without saying so, and doubled the file.
// Promoted here from a special case to the rule: there is no code path that
// writes series data into the document.
//
// So a chart cannot be wrong about its own data. Edit a cell and the chart
// moves; sort the grid and the chart does not, because sorting is view state.
//
// A FILTER IS NOT A SORT, and conflating them is what made the sentence above
// half wrong. A sort is a PERMUTATION: the same rows in a different order, and
// every aggregate over a permutation is the same aggregate, so a chart that
// ignores a sort is right. A FILTER changes which rows exist for this reading,
// and a chart that ignores one asserts a total nobody on screen can see.
// Measured on the starter workbook, Value > 10000: the grid painted 4 rows, the
// footer said £69,050 — and the chart beside it drew North, South AND East
// totalling £97,050, including an East bar for two rows the filter had just
// removed. Same failure as the footer totals (grid.ts `aggregate`), same fix:
// read the view vector, and say so on screen when it excludes rows.
//
// A CHART IS ABOUT A SHEET, so it is PINNED to the one it was built from and
// never follows the tab bar. `StoryStep` already spells this out in the format —
// a step carries `sheet` AND `chart`, because "revenue by region" is an argument
// about a particular table. Following the shown sheet would silently re-point
// the chart on every tab click, which is the same class of lie as a stale one,
// only faster; and the bound columns almost never exist on the next sheet, so
// what actually arrived was an empty axis (measured: title " · value", one
// category "", one null bar, a 0-to-1 y axis, no message). Instead the chart
// keeps drawing its own sheet, SAYS which sheet that is, and offers one button
// to re-point at the sheet in front of the reader. Nothing silent, nothing
// blank.
//
// NULLS ARE GAPS, NOT ZEROES. charts-lite's `num(v, 0)` turns a missing value
// into a plunge to the axis, which reads as "we sold nothing that month"
// rather than "we do not know". Missing values are dropped from the category
// entirely, and a series with nothing in it renders as absent rather than as a
// flat line at zero.

import { CHART_PRESETS, chartSnapshotSvg, mountChart, type ChartLike } from '../../kernel/src/charts.ts'
import type { TableSheet } from './model.ts'
import { isErr } from './formula.ts'
import { readCell } from './store.ts'
import { readPattern } from './format.ts'
import { t } from './i18n.ts'
import { safeColor } from './color.ts'

export interface ChartBinding {
  /** category axis — usually a text column */
  x: string
  /** one series per column id */
  series: string[]
  kind: 'bar' | 'line' | 'pie' | 'scatter'
  /** group rows by the x value and total the series, rather than one bar per row */
  aggregate?: 'sum' | 'avg' | 'count' | 'none'
  // ADDITIVE, all of them: a binding without these is the chart every earlier
  // build drew, and an earlier build reading one with them ignores them.
  /** the chart's title; absent = the generated "Region · Value" heading */
  title?: string
  /** show the legend; absent = only when there is more than one series */
  legend?: boolean
  /** a colour per series, by column id; absent = the palette, in order */
  colors?: Record<string, string>
  /**
   * The author ASKED for a line through categories that have no order. Absent,
   * a line over a text axis is refused and drawn as bars (see `lineRefused`).
   */
  allowLine?: boolean
  /**
   * The Excel chart type, when `kind` alone does not say it: an AREA is a line
   * with its fill, a DONUT a pie with a hole, a COMBO bars and lines on one
   * plot. See `ChartType` for why this is a refinement of `kind` and not a new
   * value of it.
   */
  variant?: ChartVariant
  /** combo only: 'bar' or 'line' per series, by column id; absent = Excel's
   *  default — the first series columns, the rest lines */
  seriesType?: Record<string, 'bar' | 'line'>
  /** combo only: the series ids plotted against a second value axis, on the
   *  right; absent = none (Excel's default) */
  secondary?: string[]
  [extra: string]: unknown
}

// --- chart types -------------------------------------------------------------
//
// AREA, DONUT AND COMBO ARE REFINEMENTS OF A KIND EVERY BUILD ALREADY DRAWS, not
// new values of `kind`. An earlier build hands `kind` straight to charts-lite as
// the series type and looks it up in CHART_PRESETS; `kind:'area'` there is a
// series type the renderer has never heard of, so the file it opened would show
// an empty axis — a chart of nothing, which reads as a chart of zeroes. Stored
// as `kind:'line', variant:'area'` the same build draws the line (its fill is
// the only thing lost), `kind:'pie', variant:'donut'` draws the pie, and
// `kind:'bar', variant:'combo'` draws every series as columns. Additive in the
// PLATFORM sense: the older build loses decoration, never data.
//
// A variant counts ONLY beside the kind it refines. An earlier build's type
// picker rewrites `kind` and leaves fields it does not know alone, so a donut
// switched to Bar there comes back here as `{kind:'bar', variant:'donut'}` —
// and that is a bar chart, which is what its author last chose.

export type ChartVariant = 'area' | 'donut' | 'combo'
/** What the editor's Type picker offers — Excel's names, dash's spelling. */
export type ChartType = 'bar' | 'line' | 'area' | 'pie' | 'donut' | 'scatter' | 'combo'
export const CHART_TYPES: readonly ChartType[] = ['bar', 'line', 'area', 'pie', 'donut', 'scatter', 'combo']
const BASE_KINDS: ReadonlyArray<ChartBinding['kind']> = ['bar', 'line', 'pie', 'scatter']
const VARIANT_KIND: Record<ChartVariant, ChartBinding['kind']> = { area: 'line', donut: 'pie', combo: 'bar' }
const isVariant = (v: unknown): v is ChartVariant =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(VARIANT_KIND, v)

/**
 * The chart type a binding asks for, or null for a `kind` this build does not
 * know (a later build's). An unknown kind is KEPT in the file and drawn as
 * columns, never rewritten: the editor offers it back under its own name.
 */
export function chartTypeOf(b: Pick<ChartBinding, 'kind' | 'variant'>): ChartType | null {
  if (!BASE_KINDS.includes(b.kind)) return null
  return isVariant(b.variant) && VARIANT_KIND[b.variant] === b.kind ? b.variant : b.kind
}

/**
 * The binding as another chart type. Everything that was ABOUT the old type
 * goes with it: the line permission (it was given for a line), and the
 * combo's per-series choices (Excel forgets them too on a type change).
 * Everything else — title, colours, legend, unknown fields — stays.
 */
export function withChartType(b: ChartBinding, type: ChartType): ChartBinding {
  const next: ChartBinding = { ...b, series: [...b.series] }
  delete next.allowLine; delete next.variant; delete next.seriesType; delete next.secondary
  if (isVariant(type)) { next.kind = VARIANT_KIND[type]; next.variant = type } else next.kind = type
  return next
}

/** A combo series' plot type: its own choice, else Excel's default (first
 *  series columns, the rest lines). Not a combo: the chart's own kind. */
export function seriesTypeOf(b: ChartBinding, id: string): 'bar' | 'line' {
  const own = b.seriesType?.[id]
  if (own === 'bar' || own === 'line') return own
  return b.series.indexOf(id) <= 0 ? 'bar' : 'line'
}

/** Is this series on the right-hand axis? Only a combo has one. */
export function onSecondary(b: ChartBinding, id: string): boolean {
  return chartTypeOf(b) === 'combo' && Array.isArray(b.secondary) && b.secondary.includes(id)
}

/**
 * Read the chart type back out of a charts-lite option — the inverse of
 * `optionFor`'s choice, so a rig can prove the option actually SAYS area,
 * donut or combo to the renderer rather than trusting the binding.
 */
export function chartTypeOfOption(o: Record<string, unknown>): ChartType | null {
  const ss = (Array.isArray(o.series) ? o.series : []) as Array<Record<string, unknown>>
  const pie = ss.find((s) => s?.type === 'pie')
  if (pie) {
    const r = pie.radius
    return Array.isArray(r) && parseFloat(String(r[0])) > 0 ? 'donut' : 'pie'
  }
  const types = new Set(ss.map((s) => s?.type))
  if (types.has('scatter')) return 'scatter'
  if ((types.has('bar') && types.has('line')) || ss.some((s) => s?.yAxisIndex === 1)) return 'combo'
  if (types.has('line')) return ss.every((s) => s?.areaStyle) ? 'area' : 'line'
  if (types.has('bar')) return 'bar'
  return null
}

type ColLike = { id: string; type?: string; format?: string; name?: string }

const MEASURE = new Set(['number', 'money', 'percent'])
const CATEGORY = new Set(['text', 'enum'])

/**
 * Does this column put its values IN ORDER?
 *
 * A line is a claim that the space between two points means something — that
 * March comes after February and a value between them would sit between them.
 * Dates and numbers make that claim honestly. Regions do not: North, South, East
 * in first-seen order is an accident of the data, and a line from North down to
 * South "trends" between two things that are not on a scale at all. Measured in
 * the review: the type toggle drew exactly that line, through Region.
 */
export const isOrdered = (c: Pick<ColLike, 'type'> | undefined): boolean =>
  !!c && (c.type === 'date' || MEASURE.has(c.type ?? ''))

/**
 * A line the chart will NOT draw: kind is line, the category column has no
 * order, and the author did not say "draw it anyway". Drawn as bars instead,
 * and the panel says so with a button that sets `allowLine`.
 */
export function lineRefused(sheet: TableSheet, bind: ChartBinding): boolean {
  if (bind.allowLine) return false
  // An AREA is a line with its fill, and a combo's line series is a line: the
  // same claim that the space between two categories means something.
  const type = chartTypeOf(bind)
  const line = type === 'line' || type === 'area' ||
    (type === 'combo' && bind.series.some((id) => seriesTypeOf(bind, id) === 'line'))
  if (!line) return false
  return !isOrdered(sheet.columns.find((c) => c.id === bind.x))
}

/**
 * A binding from what the reader SELECTED — what "Chart the selected columns"
 * has always promised and, until this, never did (it charted the first three
 * numeric columns whatever was selected: the review selected Value and got
 * Value, Weighted and Computed).
 *
 * `selected` is the column ids under the selection, in sheet order. Its
 * measures become the series; its first text column becomes the categories, or
 * — when the selection holds none, the usual case of "select the numbers" — the
 * sheet's first text column does. A selection with no measure in it at all asks
 * for nothing chartable, so the sheet's default stands in rather than an empty
 * axis.
 */
export function bindingFromSelection(sheet: TableSheet, selected: readonly string[]): ChartBinding | null {
  const cols = selected
    .map((id) => sheet.columns.find((c) => c.id === id))
    .filter((c): c is TableSheet['columns'][number] => !!c)
  const series = cols.filter((c) => MEASURE.has(c.type)).map((c) => c.id)
  if (!series.length) return defaultBinding(sheet)
  const cat = cols.find((c) => CATEGORY.has(c.type)) ??
    sheet.columns.find((c) => CATEGORY.has(c.type))
  const x = cat?.id ?? cols.find((c) => !series.includes(c.id))?.id ??
    sheet.columns.find((c) => !series.includes(c.id))?.id ?? series[0]
  // Grouping by a category is the chart people mean ("Value by Region"); with
  // no category there is nothing to group by, and every row is its own point.
  return { x, series, kind: 'bar', aggregate: cat ? 'sum' : 'none' }
}

/**
 * The value axis's label pattern, from the columns being charted — so a money
 * column's axis reads £20,000 and not 20,000, and a percent column's reads 40%
 * and not 0.4.
 *
 * ONLY WHEN EVERY SERIES AGREES. Pounds and percentages on one axis share no
 * unit, and labelling that axis "£" would put a currency sign on a probability.
 * Mixed series get the bare numbers, which are at least not wrong.
 *
 * `scale` is 100 for a percent axis: percent columns store the FRACTION
 * (import.ts:281), and charts-lite prints the number it is given.
 */
export function axisFormat(
  sheet: TableSheet, series: readonly string[],
): { formatter?: string; scale: number; pattern: string; mixed: boolean } {
  const cols = series.map((id) => sheet.columns.find((c) => c.id === id)).filter(Boolean) as ColLike[]
  if (!cols.length) return { scale: 1, pattern: '', mixed: false }
  const key = (c: ColLike): string => `${c.type}|${c.format ?? ''}`
  if (cols.some((c) => key(c) !== key(cols[0]))) return { scale: 1, pattern: '', mixed: true }
  const c = cols[0]
  const p = readPattern(c.format)
  const pct = p.pct || c.type === 'percent'
  if (!p.prefix && !p.suffix && !pct) return { scale: 1, pattern: c.format ?? '', mixed: false }
  return {
    formatter: `${p.prefix}{value}${p.suffix}${pct && !p.suffix ? '%' : ''}`,
    scale: pct ? 100 : 1,
    pattern: c.format ?? (pct ? '0%' : ''),
    mixed: false,
  }
}

/**
 * How to READ the sheet — never what to draw.
 *
 * `rows` is the view vector, `store.order[sheet.id]`: the canonical row indices
 * the reader can see, in the order they see them, or null/undefined for "every
 * row". It is exactly the argument grid.ts's `aggregate` takes for the footer
 * totals, and for exactly the same reason — the two readouts sit on one screen
 * and must not disagree.
 *
 * IT APPLIES TO EVERY BOUND COLUMN OR TO NONE, which is why it lives here
 * rather than at the call site. `optionFor` zips the x column against each
 * series column BY INDEX; project one of them and not another and the chart
 * pairs the wrong label with the wrong number, looking entirely plausible while
 * doing it. Passing an index vector makes that unrepresentable — the projection
 * happens once, inside `colVals`, for whatever a column's values came from.
 *
 * The indices are CANONICAL sheet rows, so a `computed` map must be canonical
 * too (grid.computed is: `recalc` runs over the whole sheet, ignoring the view).
 * Callers that project the columns themselves — story.ts's `viewColumns`,
 * dashboard.ts's cross-filter — pass no `rows` and are unaffected.
 */
export interface ChartViewOpts {
  rows?: number[] | null
  palette?: string[]
}

const PALETTE = ['#F7A600', '#5B8DEF', '#2FB47C', '#E1616C', '#8B6FD3', '#3FA9B8']

/** Days since 1899-12-30 (Excel's count) of a date as dash keeps one, `2026-03-04 09:30`. */
export const dayOf = (v: unknown): number | null => {
  const m = typeof v === 'string' ? /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(v) : null
  if (!m) return null
  const n = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) / 86_400_000 + 25569
  return Number.isFinite(n) ? n : null
}
/** (spreading a long list into Math.min overflows the stack) */
const minMax = (l: number[]): number[] => { let a = Infinity, b = -Infinity; for (const x of l) { if (x < a) a = x; if (x > b) b = x } return l.length ? [a, b] : [0, 0] }

const asNumber = (v: unknown): number | null => {
  if (v == null || v === '' || isErr(v)) return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[,\s£$€¥%]/g, ''))
  return Number.isFinite(n) ? n : null
}

/**
 * Build a charts-lite option from a sheet and a binding.
 *
 * `computed` lets a formula column be charted without being stored: the grid
 * hands in what it just recalculated, so the chart shows the same numbers the
 * reader is looking at rather than the raw column underneath them.
 *
 * `opts.rows` restricts it to the rows the reader can see — see `ChartViewOpts`.
 */
export function optionFor(
  sheet: TableSheet,
  bind: ChartBinding,
  computed?: Map<string, unknown[]>,
  opts: ChartViewOpts = {},
): Record<string, unknown> {
  const palette = opts.palette ?? PALETTE
  const rows = opts.rows ?? null
  const all = sheet.rids.reduce((a, [, c]) => a + c, 0)
  const colVals = (id: string): unknown[] => {
    const c = computed?.get(id)
    // ONE projection, applied to whatever the values came from. A raw column and
    // a computed one must not take different paths here: that is how half a
    // chart ends up filtered.
    if (rows) {
      const at = c ? (i: number) => c[i] : (i: number) => readCell(sheet.data[id], i)
      return rows.map(at)
    }
    // NO VECTOR MEANS DO NOT TOUCH THE LENGTHS. story.ts and dashboard.ts hand
    // in a map that is ALREADY the visible slice against a full-length sheet;
    // re-expanding it to `all` here padded every projected column with
    // `undefined` and broke both. (It did, for one commit: 8 red lines in
    // test-dash-story.ts.)
    if (c) return c
    const d = sheet.data[id]
    return Array.from({ length: all }, (_, i) => readCell(d, i))
  }
  const nameOf = (id: string) => sheet.columns.find((c) => c.id === id)?.name ?? id

  const xs = colVals(bind.x).map((v) => (v == null ? '' : String(v)))
  const agg = bind.aggregate ?? 'sum'

  let cats: string[]
  let series: Array<{ name: string; data: Array<number | null> }>

  if (agg === 'none') {
    cats = xs
    series = bind.series.map((id) => ({
      name: nameOf(id),
      data: colVals(id).map(asNumber),
    }))
  } else {
    // group by x, in first-seen order — a chart's categories should appear in
    // the order the data does, not alphabetically
    const order: string[] = []
    const buckets = new Map<string, number[][]>()
    xs.forEach((k, i) => {
      if (!buckets.has(k)) { buckets.set(k, bind.series.map(() => [])); order.push(k) }
      const b = buckets.get(k)!
      bind.series.forEach((id, si) => {
        const v = asNumber(colVals(id)[i])
        if (v !== null) b[si].push(v)
      })
    })
    cats = order
    series = bind.series.map((id, si) => ({
      name: nameOf(id),
      data: order.map((k) => {
        const vals = buckets.get(k)![si]
        if (!vals.length) return null            // a gap, never a zero
        if (agg === 'count') return vals.length
        const sum = vals.reduce((a, b) => a + b, 0)
        return agg === 'avg' ? sum / vals.length : sum
      }),
    }))
  }

  const type = chartTypeOf(bind) ?? 'bar'   // a kind from a later build: columns
  if (type === 'pie' || type === 'donut') {
    const first = series[0]
    return {
      ...CHART_PRESETS.pie(),
      color: palette,
      ...(bind.legend === false ? { legend: undefined } : {}),
      series: [{
        type: 'pie',
        // Excel's doughnut hole is 75% of the ring's outer size (c:holeSize 75).
        radius: type === 'donut' ? ['51%', '68%'] : '68%',
        data: cats
          .map((c, i) => ({ name: c, value: first?.data[i] }))
          .filter((d) => d.value != null),
      }],
    }
  }

  // A line through unordered categories is REFUSED here, at the one place the
  // option is built, so every surface that draws a binding (panel, story,
  // dashboard) refuses it alike rather than one of them forgetting to.
  const refused = lineRefused(sheet, bind)
  // The plot type of each series. A refused line is a column wherever it
  // appears — a line chart's series, an area's, a combo's line series.
  const plotOf = (id: string): string => {
    const want = type === 'combo' ? seriesTypeOf(bind, id)
      : type === 'area' ? 'line' : type
    return refused && want === 'line' ? 'bar' : want
  }
  const kind = refused ? 'bar' : type === 'area' ? 'line' : type === 'combo' ? 'bar' : type
  const base = CHART_PRESETS[kind]?.() ?? CHART_PRESETS.bar()
  // A SECOND VALUE AXIS, only when both sides have a series: everything on the
  // right is just the left axis drawn on the wrong side. Each axis takes its
  // own series' format, which is the point of it — £ on the left, % on the
  // right, instead of the bare numbers `axisFormat` falls back to when mixed.
  const right = bind.series.filter((id) => onSecondary(bind, id))
  const left = bind.series.filter((id) => !right.includes(id))
  const twoAxes = right.length > 0 && left.length > 0
  const ax = axisFormat(sheet, twoAxes ? left : bind.series)
  const ax2 = twoAxes ? axisFormat(sheet, right) : null
  const showLegend = bind.legend ?? series.length > 1
  // Colours are matched to SERIES, by column id — never by position: removing
  // the first series must not repaint the second in the first one's colour.
  // A binding's colours are document data and every surface draws them as
  // markup (the dashboard's SVG, charts-lite's tooltip), so one that is not a
  // colour falls back to the palette here, at the one place the option is built.
  const colors = bind.series.map((id, i) => safeColor(bind.colors?.[id]) ?? palette[i % palette.length])
  const option: Record<string, unknown> = {
    ...base,
    color: colors,
    xAxis: { type: 'category', data: cats },
    yAxis: ax2
      ? [
          { type: 'value', ...(ax.formatter ? { axisLabel: { formatter: ax.formatter } } : {}) },
          { type: 'value', ...(ax2.formatter ? { axisLabel: { formatter: ax2.formatter } } : {}) },
        ]
      : { type: 'value', ...(ax.formatter ? { axisLabel: { formatter: ax.formatter } } : {}) },
    series: series.map((s, i) => {
      const id = bind.series[i]
      const second = twoAxes && right.includes(id)
      const scale = (second ? ax2!.scale : ax.scale)
      const plot = plotOf(id)
      return {
        type: plot,
        name: s.name,
        data: scale === 1 ? s.data : s.data.map((v) => (v === null ? null : v * scale)),
        ...(plot === 'line' ? { smooth: false, symbolSize: 6 } : {}),
        ...(plot === 'line' && type === 'area' ? { areaStyle: {} } : {}),
        ...(second ? { yAxisIndex: 1 } : {}),
      }
    }),
  }
  // A SCATTER'S POINTS ARE PAIRS on a value axis. Given categories and bare numbers
  // the engine drew no point at all. An x that is not a number has no place on the
  // axis: with none at all the points are 1, 2, 3… (Excel), else that row is left out.
  if (type === 'scatter' && !refused) {
    const days = cats.map((c) => dayOf(c)), dates = days.some((x) => x !== null) && days.every((x, i) => x !== null || cats[i] === '')
    const xn = dates ? days : cats.map((c) => asNumber(c)), any = xn.some((x) => x !== null)
    // The engine's axis starts at zero, which puts dates, or 1,000 to 1,010, in one
    // corner. As Excel does, it starts near them; `repairPlot` puts the numbers back.
    const seen = xn.filter((x): x is number => x !== null), lo = Math.min(...minMax(seen)), hi = Math.max(...minMax(seen))
    const step = 10 ** Math.floor(Math.log10(Math.max(hi - lo, 1e-9))), from = any && lo > 0 && (dates || hi - lo < hi / 6) ? Math.floor(lo / step) * step : 0
    // …and names steps no finer than hundredths: a narrow axis is drawn larger.
    const by = any && hi > lo && hi - lo < 1 ? 10 ** Math.ceil(1 - Math.log10(hi - lo)) : 1
    if (from || dates || by > 1) option.xFrom = { at: from, dates, by }
    option.xAxis = { type: 'value' }
    for (const s of option.series as Array<Record<string, unknown>>) {
      s.data = (s.data as Array<number | null>).map((y, i) => [any ? (xn[i] === null ? null : (xn[i]! - from) * by) : i + 1, y]).filter(([x, y]) => x !== null && y !== null)
      s.symbolSize = 9
    }
    option.tooltip = { trigger: 'item' }
  }
  // Room for the right-hand labels: the preset's 20px is sized for none.
  if (ax2) option.grid = { ...(option.grid as Record<string, unknown> ?? {}), right: 56 }
  // charts-lite reads a PRESENT `legend` as "draw one" and ignores `show`, so
  // a hidden legend is an absent key — `{show:false}` drew it anyway.
  if (showLegend) option.legend = { bottom: 0 }
  else delete option.legend
  return option
}

/**
 * The bound columns that are not in the sheet any more.
 *
 * A binding names columns by id, and ids outlive nothing: switch sheets and the
 * whole binding is missing; delete one column and one series is. Both used to
 * arrive as an axis with no bars — the worst possible answer, because an empty
 * chart is indistinguishable from a chart of nothing, and the reader is left to
 * guess which.
 */
export function missingColumns(sheet: TableSheet, bind: ChartBinding): string[] {
  const have = new Set(sheet.columns.map((c) => c.id))
  return [bind.x, ...bind.series].filter((id) => id && !have.has(id))
}

/**
 * The panel's heading: what this chart is of, and — when the reader is looking
 * at some other sheet — which sheet it is about.
 *
 * The sheet name is in front ONLY when it differs from the shown one. A label
 * that always says "Pipeline · Region · Value" is read once and then never
 * again, which is exactly what a warning must not be.
 */
export function chartHeading(
  sheet: TableSheet, bind: ChartBinding, showing?: string | null,
): string {
  const nameOf = (id: string) => sheet.columns.find((c) => c.id === id)?.name ?? id
  const of = `${nameOf(bind.x)} · ${bind.series.map(nameOf).join(', ')}`
  return showing && showing !== sheet.id ? `${sheet.name} · ${of}` : of
}

/**
 * What can honestly be drawn from this binding against this sheet.
 *
 * Separated from `renderChart` so it can be asserted without a browser — the
 * three outcomes below are a decision about truthfulness, and a decision like
 * that should not be verifiable only by squinting at a panel.
 */
export interface ChartPlan {
  /** bound column ids the sheet does not have */
  missing: string[]
  /** false when there is nothing truthful to draw: no x, or no series left */
  drawable: boolean
  /** the binding minus the columns that are gone */
  bind: ChartBinding
}

export function chartPlan(sheet: TableSheet, bind: ChartBinding): ChartPlan {
  const missing = missingColumns(sheet, bind)
  const live = { ...bind, series: bind.series.filter((id) => !missing.includes(id)) }
  return { missing, bind: live, drawable: !missing.includes(bind.x) && live.series.length > 0 }
}

export interface ChartHostOpts extends ChartViewOpts {
  /**
   * The sheet the reader is looking at, when it is NOT this chart's sheet.
   * Null/absent means the chart and the grid are showing the same table.
   */
  showing?: { id: string; name: string } | null
  /**
   * Re-point the chart at the sheet in front of the reader. Given, the panel
   * offers it as a button; absent, the panel still SAYS what is wrong.
   *
   * It is a button and not an automatic rebind on purpose. Re-deriving a
   * binding silently changes what the chart asserts without anyone asking, and
   * the whole complaint this file answers is a chart that changed its mind
   * quietly.
   */
  onRebind?: () => void
  /** "Draw a line anyway" — offered beside a refused line (`lineRefused`). */
  onAllowLine?: () => void
}

/** A line of chrome above or below the plot. Text only — never innerHTML: a
 *  sheet name is user data and a column id can be anything. */
function noteBar(text: string, action?: { label: string; run: () => void }): HTMLElement {
  const bar = document.createElement('div')
  bar.className = 'dx-chart-note'
  bar.style.cssText = 'flex:0 0 auto;display:flex;align-items:center;gap:8px;' +
    'padding:6px 8px;font-size:12px;color:var(--muted);border-bottom:1px solid var(--line)'
  const span = document.createElement('span')
  span.style.cssText = 'flex:1 1 auto;min-width:0'
  span.textContent = text
  bar.append(span)
  if (action) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'dx-btn'
    b.style.cssText = 'flex:0 0 auto;padding:3px 8px;font-size:12px'
    b.textContent = action.label
    b.addEventListener('click', action.run)
    bar.append(b)
  }
  return bar
}

/**
 * Mount a live chart into a host element. Returns a teardown.
 *
 * THREE OUTCOMES, and only one of them used to exist:
 *
 *  1. The binding resolves — draw it, from `opts.rows` if a filter is on, and
 *     say underneath how many rows that is. The count is the honest part: a
 *     screenshot of a filtered chart otherwise claims to be the whole table.
 *  2. Some series columns are gone but the category column and at least one
 *     series survive — draw what survives and name what did not. Refusing the
 *     whole chart because one series was deleted throws away data the reader
 *     still has.
 *  3. The category column is gone, or every series is — there is nothing
 *     truthful to draw. Say what it lost and offer one button, instead of the
 *     empty 0-to-1 axis this used to paint.
 */
export function renderChart(
  host: HTMLElement,
  sheet: TableSheet,
  bind: ChartBinding,
  computed?: Map<string, unknown[]>,
  opts: ChartHostOpts = {},
): () => void {
  host.innerHTML = ''
  host.style.display = 'flex'
  host.style.flexDirection = 'column'

  const away = opts.showing && opts.showing.id !== sheet.id ? opts.showing : null
  const { missing, bind: live, drawable } = chartPlan(sheet, bind)
  const rebind = opts.onRebind
    ? { label: t('Chart {sheet} instead', { sheet: away?.name ?? sheet.name }), run: opts.onRebind }
    : undefined

  if (away) {
    host.append(noteBar(
      t('This chart is about {sheet}. You are looking at {other}.',
        { sheet: sheet.name, other: away.name }),
      rebind))
  }
  if (missing.length) {
    host.append(noteBar(
      drawable
        ? t('{sheet} no longer has {cols}, so it is not drawn.',
          { sheet: sheet.name, cols: missing.join(', ') })
        : t('This chart was drawn from {cols}, and {sheet} does not have {n} of them any more.',
          { cols: [bind.x, ...bind.series].join(', '), sheet: sheet.name, n: missing.length }),
      away ? undefined : rebind))
  }

  if (drawable && lineRefused(sheet, live)) {
    const xName = sheet.columns.find((c) => c.id === live.x)?.name ?? live.x
    host.append(noteBar(
      t('Drawn as bars: {col} has no order for a line to follow.', { col: xName }),
      opts.onAllowLine ? { label: t('Draw a line anyway'), run: opts.onAllowLine } : undefined))
  }

  if (!drawable) {
    // No plot at all. An axis with no bars is not a lesser version of a chart,
    // it is a different and false claim.
    const pad = document.createElement('div')
    pad.style.cssText = 'flex:1 1 auto;min-height:0'
    host.append(pad)
    return () => { host.innerHTML = '' }
  }

  const plot = document.createElement('div')
  plot.style.cssText = 'flex:1 1 auto;min-height:0;position:relative'
  host.append(plot)

  const all = sheet.rids.reduce((a, [, c]) => a + c, 0)
  const shown = opts.rows ? opts.rows.length : all
  // ONLY when rows are actually excluded. A caption that says "8 of 8" on every
  // unfiltered chart is read as decoration and then not read at all — the same
  // argument the footer's `dg-part` marker makes in grid.ts.
  if (shown < all) {
    const cap = document.createElement('div')
    cap.className = 'dx-chart-rows'
    cap.style.cssText = 'flex:0 0 auto;padding:4px 8px 2px;font-size:11px;color:var(--muted);text-align:right'
    cap.textContent = t('{n} of {all} rows — a filter is hiding the rest.',
      { n: shown, all })
    host.append(cap)
  }

  const el: ChartLike = {
    // measured AFTER the notes and the caption are in the flow, so the plot
    // gets the space it actually has rather than the panel's full height
    w: plot.clientWidth || 640,
    h: plot.clientHeight || 320,
    option: optionFor(sheet, live, computed, { rows: opts.rows, palette: opts.palette }),
  }
  const down = mountPlot(el, plot)
  return () => { down(); host.innerHTML = '' }
}

/**
 * Mount a chart, with a GAP where a series has no value.
 *
 * The shared engine draws a missing point of a line, and says it in the tooltip, as
 * zero: a number nobody typed. So those points are taken out of what it drew, and the
 * tooltip, which it words from the same reading, is the marks' own.
 */
export function mountPlot(el: ChartLike, host: HTMLElement, from?: Record<string, unknown>): () => void {
  el = { ...el, option: withRoom(el.option, el.w, el.h) }
  const o = el.option as { series?: Array<{ type?: string; data?: unknown[] }>; tooltip?: unknown }
  const holes = (o.series ?? []).some((s) => (s.type === 'line' || s.type === 'bar') && s.data?.some((v) => v === null))
  // What is repaired is the drawing, and a transition draws many: such a chart is shown
  // at once, or it would come to rest unrepaired.
  const odd = (x: unknown): boolean => { const p = x as { xFrom?: unknown; series?: Array<{ data?: unknown[] }> } | undefined; return !!p && (!!p.xFrom || (p.series ?? []).some((s) => s.data?.some((v) => v === null))) }
  if (from && (odd(el.option) || odd(from))) from = undefined
  const down = mountChart(holes ? { ...el, option: { ...el.option, tooltip: { trigger: 'item' } } } : el, host, from)
  const svg = host.querySelector('svg')
  if (svg && !from) repairPlot(svg, el.option)
  return down
}

/**
 * Margins as wide as the axis labels are. The engine's are fixed, at a width that fits
 * `80,000`: the `£` of £300,000 was outside the picture. The labels are drawn once out of
 * sight and measured, since only the browser knows how wide its font is. Where they would
 * take most of a small chart, they are written smaller instead.
 */
export function withRoom(option: Record<string, unknown>, w: number, h: number): Record<string, unknown> {
  const g = option.grid as { left?: number; right?: number } | undefined
  if (!g || typeof g.left !== 'number' || typeof g.right !== 'number' || typeof document === 'undefined' || !document.body) return option
  const probe = document.createElement('div')
  probe.setAttribute('aria-hidden', 'true')
  probe.style.cssText = `position:fixed;left:0;top:0;width:${w}px;height:${h}px;visibility:hidden;pointer-events:none;overflow:hidden`
  probe.innerHTML = chartSnapshotSvg({ w, h, option }) // (the serializer has escaped its text)
  document.body.append(probe)
  const EDGE = 4, GAP = 8, near = (a: number, b: number): boolean => Math.abs(a - b) < 0.5
  let left = 0, right = 0, before = 0, after = 0
  try {
    const svg = probe.querySelector('svg')
    if (svg) repairPlot(svg, option)
    const value = (option.xAxis as { type?: string } | undefined)?.type === 'value'
    for (const q of svg?.querySelectorAll('text') ?? []) {
      const x = Number(q.getAttribute('x')), at = q.getAttribute('text-anchor'), b = q.getBBox()
      if (at === 'end' && near(x, g.left - GAP)) left = Math.max(left, b.width)
      else if (at === 'start' && near(x, w - g.right + GAP)) right = Math.max(right, b.width)
      else if (at === 'middle' && value) { before = Math.max(before, EDGE - b.x); after = Math.max(after, b.x + b.width - w + EDGE) }
    }
  } catch { /* nothing to measure with */ } finally { probe.remove() }
  const axes = Array.isArray(option.yAxis) ? option.yAxis as Array<Record<string, unknown>> : [option.yAxis as Record<string, unknown> ?? {}]
  const most = w * (axes.length > 1 ? 0.3 : 0.45)
  const side = (now: number, label: number): { px: number; small: number } => {
    const want = label ? Math.ceil(label) + GAP + EDGE : 0, cap = Math.max(now, most)
    return { px: Math.max(now, Math.min(want, cap)), small: want > cap ? (cap - GAP - EDGE) / label : 1 }
  }
  const l = side(g.left, left), r = side(g.right, right)
  const px = { left: Math.max(l.px, Math.min(g.left + Math.max(0, before), most)), right: Math.max(r.px, Math.min(g.right + Math.max(0, after), most)) }
  if (px.left === g.left && px.right === g.right && l.small === 1 && r.small === 1) return option
  const sized = axes.map((a, i) => {
    const k = (i ? r : l).small, had = (a.axisLabel ?? {}) as { fontSize?: number }
    return k === 1 ? a : { ...a, axisLabel: { ...had, fontSize: Math.floor((had.fontSize ?? 12) * k * 10) / 10 } }
  })
  return { ...option, grid: { ...g, ...px }, yAxis: Array.isArray(option.yAxis) ? sized : sized[0] }
}

/** What the engine cannot be told: gaps, and a scatter's axis that does not start at 0. */
export function repairPlot(svg: SVGElement, option: Record<string, unknown>): void {
  openGaps(svg, option)
  const x = option.xFrom as { at: number; dates: boolean; by?: number } | undefined
  if (!x) return
  const by = x.by ?? 1, ticks = [...svg.querySelectorAll('text')].filter((q) => q.getAttribute('text-anchor') === 'middle' && /^-?[\d,.]+$/.test(q.textContent ?? '')), at = (q: Element): number => Number((q.textContent ?? '').replace(/,/g, ''))
  const xs = ((option.series ?? []) as Array<{ data?: Array<[number, number]> }>).flatMap((s) => (s.data ?? []).map((p) => p[0] / by))
  // what falls inside a day is told apart by the hour
  const [lo, hi] = minMax(xs), part = (v: number): boolean => Math.abs(v + x.at - Math.round(v + x.at)) > 1e-6
  const hours = x.dates && hi - lo < 14 && (xs.some(part) || ticks.some((q) => part(at(q) / by)))
  const say = (v: number): string => (x.dates
    ? new Date(Math.round((v / by + x.at - 25569) * 1440) * 60_000).toLocaleString(undefined, { timeZone: 'UTC', day: 'numeric', month: 'short', ...(hours ? { hour: '2-digit', minute: '2-digit' } : { year: '2-digit' }) })
    : (v / by + x.at).toLocaleString(undefined, { maximumFractionDigits: Math.min(20, 6 + Math.round(Math.log10(by))) }))
  for (const q of ticks) q.textContent = say(at(q))
  const dots = [...svg.querySelectorAll('circle')] as Array<SVGCircleElement & { __tip?: { rows: Array<{ name: string }> } }>
  const pts = ((option.series ?? []) as Array<{ data?: Array<[number, number]> }>).flatMap((s) => s.data ?? [])
  if (dots.length === pts.length) dots.forEach((d, i) => { if (d.__tip) d.__tip.rows[0].name = `${say(pts[i][0])}, ${pts[i][1].toLocaleString()}` })
}

/** Break the engine's lines (`M x y L x y …`, one per line series, in order) at the
 *  points that have no value. */
export function openGaps(svg: SVGElement, option: Record<string, unknown>): void {
  const lines = ((option.series ?? []) as Array<{ type?: string; data?: unknown[]; areaStyle?: unknown }>).filter((s) => s.type === 'line')
  const strokes = [...svg.querySelectorAll('path')].filter((p) => p.getAttribute('fill') === 'none')
  const dots = [...svg.querySelectorAll('circle')]
  let at = 0, k = 0
  for (const s of lines) {
    const data = s.data ?? []
    if (data.length < 2) continue // the engine draws none for it
    const line = strokes[k++], mine = dots.slice(at, at + data.length)
    at += data.length
    if (!line || !data.some((v) => v === null)) continue
    const nums = (line.getAttribute('d') ?? '').match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g)?.map(Number) ?? []
    if (nums.length !== data.length * 2) continue
    const parts: string[][] = []
    data.forEach((v, i) => {
      if (v === null) { mine[i]?.remove(); parts.push([]); return }
      if (!parts.length) parts.push([])
      parts[parts.length - 1].push(`${nums[i * 2]} ${nums[i * 2 + 1]}`)
    })
    const runs = parts.filter((p) => p.length)
    if (s.areaStyle) {
      const area = line.previousElementSibling
      const foot = (area?.getAttribute('d') ?? '').match(/(-?[\d.e-]+) L -?[\d.e-]+ -?[\d.e-]+ Z$/)?.[1]
      if (area && foot) area.setAttribute('d', runs.map((p) => `M ${p.join(' L ')} L ${p[p.length - 1].split(' ')[0]} ${foot} L ${p[0].split(' ')[0]} ${foot} Z`).join(' '))
    }
    line.setAttribute('d', runs.map((p) => `M ${p.join(' L ')}${p.length === 1 ? ` L ${p[0]}` : ''}`).join(' '))
  }
}

/**
 * A sensible default binding for a sheet: the first text column against every
 * numeric one. This is what "＋ Chart" produces, so the first chart takes no
 * configuration at all.
 */
export function defaultBinding(sheet: TableSheet): ChartBinding | null {
  const text = sheet.columns.find((c) => c.type === 'text' || c.type === 'enum')
  // PERCENT columns are excluded unless there is nothing else. A 0-to-1 series
  // on the same axis as money renders as no bar at all, so the legend names a
  // series the reader cannot see — which is worse than leaving it out, because
  // it looks like the data is missing rather than the scale being wrong.
  // (A second axis is the real fix; it is not in v0.1.)
  const magnitude = sheet.columns.filter((c) => c.type === 'number' || c.type === 'money')
  const pct = sheet.columns.filter((c) => c.type === 'percent')
  const nums = magnitude.length ? magnitude : pct
  if (!nums.length) return null
  return {
    x: text?.id ?? sheet.columns[0].id,
    series: nums.slice(0, 3).map((c) => c.id),
    kind: 'bar',
    aggregate: text ? 'sum' : 'none',
  }
}
