// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The chart editor — in the properties panel while the chart is the thing being
// worked on, the way slides' panel becomes a chart's when a chart is selected
// (slides panels.ts `buildChartProps`): Type, then the series list with a colour
// and a remove each, then what slides calls the axis.
//
// THE DIFFERENCE FROM SLIDES IS THE DATA, and it is the whole of dash's chart
// argument. A slides chart owns a grid of numbers; a dash chart owns COLUMN IDS
// and reads the numbers from the sheet (chart.ts, top of file). So there is no
// data grid here, and a series is added by picking a COLUMN, never by typing a
// value — the chart cannot disagree with the sheet beside it.
//
// Every control writes a whole new binding through `set`, which main.ts mirrors
// into `doc.chart` as one patch: one change, one undo.

import type { TableSheet } from './model.ts'
import './chartedit.css'
import type { PanelKit } from './cellprops.ts'
import {
  axisFormat, chartHeading, isOrdered, lineRefused, CHART_TYPES, chartTypeOf, withChartType,
  seriesTypeOf, onSecondary, type ChartBinding, type ChartType,
} from './chart.ts'
import { t } from './i18n.ts'

const PALETTE = ['#F7A600', '#5B8DEF', '#2FB47C', '#E1616C', '#8B6FD3', '#3FA9B8']

const MEASURE = new Set(['number', 'money', 'percent'])

export interface ChartEditHost {
  host: HTMLElement
  kit: PanelKit
  sheet: TableSheet
  binding: ChartBinding
  readOnly: boolean
  /** write the next binding */
  set(next: ChartBinding): void
  /** a chart of a spreadsheet's CELLS (sheetchartui.ts): there are no columns to pick,
   *  so where the numbers come from is its own section */
  cells?: {
    /** what it is called while it has no title */
    title: string
    remove(series: string, next: ChartBinding): void
    data(host: HTMLElement): void
  }
}

const kindLabel = (k: ChartType): string =>
  k === 'bar' ? t('Bar') : k === 'line' ? t('Line') : k === 'pie' ? t('Pie')
    : k === 'area' ? t('Area') : k === 'donut' ? t('Donut') : k === 'combo' ? t('Combo') : t('Scatter')

const aggLabel = (a: NonNullable<ChartBinding['aggregate']>): string =>
  a === 'sum' ? t('Sum') : a === 'avg' ? t('Average') : a === 'count' ? t('Count') : t('None — one point per row')

/** Draw the editor. Rebuilt whole from the binding on every document event. */
export function buildChartEditor(o: ChartEditHost): void {
  const { host, kit, sheet } = o
  const b = o.binding
  const ro = o.readOnly
  const nameOf = (id: string): string => sheet.columns.find((c) => c.id === id)?.name ?? id
  const set = (patch: Partial<ChartBinding>, drop: Array<keyof ChartBinding> = []): void => {
    if (ro) return
    const next: ChartBinding = { ...b, series: [...b.series], ...patch }
    for (const k of drop) delete next[k]
    o.set(next)
  }
  const disable = <E extends HTMLInputElement | HTMLSelectElement>(e: E): E => { e.disabled = ro; return e }

  kit.section(host, t('Chart'))
  const current = chartTypeOf(b)
  const types: Array<readonly [string, string]> = CHART_TYPES.map((k) => [k, kindLabel(k)] as const)
  // A kind from a later build is offered back under its own name, so the file
  // keeps it until somebody picks something else — never rewritten on sight.
  if (!current) types.push([String(b.kind), t('{kind} (drawn as bars)', { kind: String(b.kind) })])
  const type = disable(kit.select(types, current ?? String(b.kind), (v) => {
    // Choosing another type forgets a permission given for the line: "draw a
    // line anyway" was said about a line, and a pie that later becomes a line
    // again has to be asked again. `withChartType` drops it, and a combo's
    // per-series choices with it.
    if (!(CHART_TYPES as readonly string[]).includes(v) || ro) return
    o.set(withChartType(b, v as ChartType))
  }))
  type.classList.add('dce-type')
  kit.row(host, t('Type'), type)
  if (lineRefused(sheet, b)) {
    // The ACTION is on the chart itself ("Draw a line anyway", chart.ts), where
    // the bars it explains are — and where it still is with the panel shut.
    kit.note(host, t('{col} has no order, so a line between its categories would draw a trend that is not there. Drawn as bars.', { col: nameOf(b.x) }))
  }

  const title = disable(kit.text(b.title ?? '', (v) => {
    const s = v.trim()
    if (s) set({ title: s }); else set({}, ['title'])
  }))
  title.placeholder = o.cells ? o.cells.title : chartHeading(sheet, { ...b, title: undefined })
  title.classList.add('dce-title')
  kit.row(host, t('Title'), title)

  if (!o.cells) {
  const cats = disable(kit.select(
    sheet.columns.filter((c) => !b.series.includes(c.id)).map((c) => [c.id, c.name] as const),
    b.x,
    (v) => set({ x: v }, ['allowLine'])))
  cats.classList.add('dce-x')
  kit.row(host, t('Categories'), cats)

  const aggs: Array<NonNullable<ChartBinding['aggregate']>> = ['sum', 'avg', 'count', 'none']
  const agg = disable(kit.select(aggs.map((a) => [a, aggLabel(a)] as const), b.aggregate ?? 'sum',
    (v) => set({ aggregate: v as ChartBinding['aggregate'] })))
  agg.classList.add('dce-agg')
  kit.row(host, t('Summarise'), agg)
  }

  const legend = kit.check(b.legend ?? b.series.length > 1, (v) => set({ legend: v }))
  legend.disabled = ro
  legend.classList.add('dce-legend')
  kit.row(host, t('Legend'), legend)

  o.cells?.data(host)

  // --- series -----------------------------------------------------------------
  kit.section(host, t('Series'))
  if (b.kind === 'pie' && b.series.length > 1) {
    kit.note(host, t('A pie shows one series — the first.'))
  }
  b.series.forEach((id, i) => {
    const row = document.createElement('div')
    row.className = 'dce-series'
    row.dataset.col = id
    const name = document.createElement('span')
    name.className = 'dce-series-name'
    name.textContent = nameOf(id)
    const colour = document.createElement('input')
    colour.type = 'color'
    colour.className = 'dce-colour'
    colour.value = b.colors?.[id] ?? PALETTE[i % PALETTE.length]
    colour.disabled = ro || b.kind === 'pie'
    colour.title = t('Colour of {name}', { name: nameOf(id) })
    colour.setAttribute('aria-label', colour.title)
    colour.addEventListener('change', () => set({ colors: { ...(b.colors ?? {}), [id]: colour.value } }))
    const rm = document.createElement('button')
    rm.type = 'button'
    rm.className = 'dce-rm'
    rm.textContent = '✕'
    rm.title = t('Remove {name}', { name: nameOf(id) })
    rm.setAttribute('aria-label', rm.title)
    // The last series stays: a chart of no series is an axis with nothing on
    // it, which reads as a chart of zeroes. Closing the chart is the way out.
    rm.disabled = ro || b.series.length < 2
    rm.addEventListener('click', () => {
      const colors = { ...(b.colors ?? {}) }
      delete colors[id]
      const next: Partial<ChartBinding> = { series: b.series.filter((s) => s !== id) }
      const drop: Array<keyof ChartBinding> = []
      if (Object.keys(colors).length) next.colors = colors; else drop.push('colors')
      // a removed series' combo choices go with it
      if (b.seriesType && id in b.seriesType) {
        const st = { ...b.seriesType }
        delete st[id]
        if (Object.keys(st).length) next.seriesType = st; else drop.push('seriesType')
      }
      if (b.secondary?.includes(id)) {
        const sec = b.secondary.filter((s) => s !== id)
        if (sec.length) next.secondary = sec; else drop.push('secondary')
      }
      if (o.cells) {
        const look: ChartBinding = { ...b, ...next }
        for (const k of drop) delete look[k]
        if (!ro) o.cells.remove(id, look)
      } else set(next, drop)
    })
    row.append(colour, name, rm)
    host.append(row)
    // A COMBO picks per series, the way Excel's "Change Chart Type" grid does:
    // the plot type, and whether it goes on the secondary axis.
    if (current === 'combo') {
      const sub = document.createElement('div')
      sub.className = 'dce-combo'
      sub.dataset.col = id
      const plot = kit.select([['bar', t('Bar')], ['line', t('Line')]], seriesTypeOf(b, id), (v) => {
        if (v === 'bar' || v === 'line') set({ seriesType: { ...(b.seriesType ?? {}), [id]: v } })
      })
      plot.className = 'dce-plot'
      plot.disabled = ro
      plot.title = t('Chart type of {name}', { name: nameOf(id) })
      plot.setAttribute('aria-label', plot.title)
      const lab = document.createElement('label')
      lab.className = 'dce-axis2'
      const cb = kit.check(onSecondary(b, id), (v) => {
        const now = (b.secondary ?? []).filter((s) => s !== id && b.series.includes(s))
        const next = v ? [...now, id] : now
        if (next.length) set({ secondary: next }); else set({}, ['secondary'])
      })
      cb.disabled = ro
      cb.title = t('Put {name} on the secondary axis', { name: nameOf(id) })
      cb.setAttribute('aria-label', cb.title)
      const txt = document.createElement('span')
      txt.textContent = t('Secondary axis')
      lab.append(cb, txt)
      sub.append(plot, lab)
      host.append(sub)
    }
  })
  if (!ro && !o.cells) {
    const left = sheet.columns.filter((c) => MEASURE.has(c.type) && !b.series.includes(c.id) && c.id !== b.x)
    if (left.length) {
      const add = kit.select([['', t('＋ Add series')], ...left.map((c) => [c.id, c.name] as const)], '', (v) => {
        if (v) set({ series: [...b.series, v] })
      })
      add.className = 'dce-add'
      add.setAttribute('aria-label', t('＋ Add series'))
      host.append(add)
    }
  }

  // --- axis -------------------------------------------------------------------
  if (b.kind !== 'pie') {
    kit.section(host, t('Axis'))
    const right = b.series.filter((id) => onSecondary(b, id))
    const left = b.series.filter((id) => !right.includes(id))
    const two = right.length > 0 && left.length > 0
    const says = (ax: ReturnType<typeof axisFormat>): string => ax.mixed
      ? t('Plain numbers — the series do not share a format')
      : ax.pattern ? t('{pattern}, from the column', { pattern: ax.pattern }) : t('Plain numbers')
    kit.readonlyRow(host, t('Values'), says(axisFormat(sheet, two ? left : b.series)))
    if (two) kit.readonlyRow(host, t('Secondary axis'), says(axisFormat(sheet, right)))
    if (!o.cells) kit.readonlyRow(host, t('Categories'), isOrdered(sheet.columns.find((c) => c.id === b.x))
      ? t('In order')
      : t('No order — as they appear in the sheet'))
  }
}
