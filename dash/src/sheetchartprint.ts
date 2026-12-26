// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A spreadsheet's charts as still pictures, for paper: the same reading and the same
// plot as on screen (sheetchartui.ts), as markup.

import { chartHeading, mountPlot, optionFor, chartPlan, type ChartBinding } from './chart.ts'
import type { CanvasSheet, DashDoc, TableSheet } from './model.ts'
import { chartsOn, isTableData, SHEET_CELLS, viewOf, type ChartAt } from './sheetchart.ts'
import { titleOf } from './sheetcharttitle.ts'
import { seenColumns } from './seencolumns.ts'
import { workbookReader } from './sheetchartread.ts'

export interface PrintedChart { at: ChartAt; title: string; notes: string[]; svg: string }

const TITLE_H = 26, NOTE_H = 18

/** The plot as SVG markup. Its text is the document's, escaped by the serializer. */
function still(option: Record<string, unknown>, w: number, h: number): string {
  const host = document.createElement('div')
  const down = mountPlot({ w, h, option }, host)
  const svg = host.querySelector('svg')
  svg?.removeAttribute('style') // as large as it was drawn, not as the box it lands in
  const out = svg ? new XMLSerializer().serializeToString(svg) : ''
  down()
  return out
}

/** `tall`: a chart's height on paper, whose rows are lower than the screen's; drawn at
 *  that height, it covers the rows it covers on screen. */
export function printedCharts(doc: DashDoc, sheet: CanvasSheet, tall: (at: ChartAt) => number): PrintedChart[] {
  const all = chartsOn(sheet)
  if (!all.length || typeof document === 'undefined' || typeof XMLSerializer === 'undefined') return []
  const read = workbookReader(doc, null), left = { left: SHEET_CELLS }
  return all.map((ch): PrintedChart => {
    const at = { ...ch.at, h: Math.max(60, Math.round(tall(ch.at))) }
    let title = '', notes: string[] = [], option: Record<string, unknown> | null = null
    if (isTableData(ch.data)) {
      const id = ch.data.table, tb = doc.sheets.find((x): x is TableSheet => x.id === id && x.kind === 'table')
      const bind = { ...ch.look, x: String(ch.look.x ?? ''), series: Array.isArray(ch.look.series) ? ch.look.series : [] } as ChartBinding
      const plan = tb && chartPlan(tb, bind)
      if (tb && plan?.drawable) { option = optionFor(tb, plan.bind, seenColumns(doc, tb)); title = typeof bind.title === 'string' ? bind.title : chartHeading(tb, plan.bind) }
    } else {
      const v = viewOf(ch, ch.data, read(ch.data.on ?? sheet.id), left)
      notes = v.notes; title = titleOf(ch.look, v)
      if (!v.dead) option = optionFor(v.sheet, v.bind)
    }
    const h = at.h - (title ? TITLE_H : 0) - notes.length * NOTE_H
    return { at, title, notes, svg: option ? still(option, ch.at.w, Math.max(40, h)) : '' }
  })
}
