// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The cells of any sheet of a workbook as a chart reads them: computed, with a table
// placed on a spreadsheet read where it sits. Nothing is calculated until asked for.

import { cellKey, recalcWorkbook, workbookSources } from './cellformula.ts'
import { canvasKey, canvasUsed } from './canvascell.ts'
import { computedColumns } from './links.ts'
import type { CanvasSheet, DashDoc, Sheet, TableSheet } from './model.ts'
import { placedExtent, placedHit, placedList, placedReader } from './placedgrid.ts'
import type { CellReader } from './sheetchart.ts'

export interface SheetRead { sheet: Sheet; rd: CellReader; used: { rows: number; cols: number } }

/** `shown`: the sheet on screen, which the grid has already calculated. */
export function workbookReader(doc: DashDoc, shown: { id: string; value: (r: number, c: number) => unknown } | null): (id: string) => SheetRead | null {
  let calc: ReturnType<typeof recalcWorkbook> | undefined
  let sources: ReturnType<typeof workbookSources> | undefined
  const src = () => (sources ??= workbookSources(doc, (tb) => (tb.columns.some((c) => c.kind) ? computedColumns(doc, tb) : undefined)))
  const values = (id: string) => (calc ??= recalcWorkbook(src(), doc.modified)).get(id)?.values
  const memo = new Map<string, SheetRead | null>()
  const make = (id: string): SheetRead | null => {
    const sheet = doc.sheets.find((s) => s.id === id)
    if (sheet?.kind === 'canvas') {
      const cv = sheet as CanvasSheet, list = placedList(doc, id), used = canvasUsed(cv), pt = placedExtent(list)
      const placed = list.length ? placedReader(list, doc.modified, (tb) => computedColumns(doc, tb)) : null
      const own = (r: number, c: number): unknown => {
        if (placed && placedHit(list, r, c)) return placed(r, c)
        const cell = cv.cells[canvasKey(r, c)], v = values(id)?.get(cellKey(r, c))
        return v !== undefined ? v : cell?.f !== undefined ? null : cell?.v
      }
      return {
        sheet, used: { rows: Math.max(used.rows, pt.rows), cols: Math.max(used.cols, pt.cols) },
        rd: { value: shown?.id === id ? shown.value : own, cell: (r, c) => cv.cells[canvasKey(r, c)] },
      }
    }
    if (sheet?.kind === 'table') {
      // its rows are counted from the first one of data, as a formula counts them
      const tb = sheet as TableSheet, s = src().find((x) => (x.id ?? x.name) === id)?.source
      if (!s) return null
      return {
        sheet, used: { rows: s.rows, cols: s.cols },
        rd: {
          value: (r, c) => (s.formulaAt(r, c) !== undefined ? values(id)?.get(cellKey(r, c)) : s.valueAt(r, c)),
          cell: (_r, c) => { const col = tb.columns[c]; return col ? { format: col.format ?? (col.type === 'percent' ? '0%' : undefined) } : undefined },
        },
      }
    }
    return null
  }
  return (id) => { if (!memo.has(id)) memo.set(id, make(id)); return memo.get(id)! }
}
