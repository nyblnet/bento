// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The cells of any sheet of a workbook as a chart reads them: computed, with a table
// placed on a spreadsheet read where it sits. Nothing is calculated until asked for.

import { cellKey, recalcWorkbook, workbookSources } from './cellformula.ts'
import { canvasKey, canvasUsed } from './canvascell.ts'
import { computedColumns, ridAt } from './links.ts'
import { readCell } from './store.ts'
import type { CanvasSheet, DashDoc, Sheet, TableSheet } from './model.ts'
import { placedExtent, placedHit, placedList, placedReader } from './placedgrid.ts'
import type { CellReader } from './sheetchart.ts'

export interface SheetRead { sheet: Sheet; rd: CellReader; used: { rows: number; cols: number } }

/**
 * A dataset's columns as a chart must read them: with the cells corrected by hand and
 * the cells that hold a formula of their own, which are kept beside the columns and not
 * in them. Read from the columns alone, a chart showed other numbers than its table.
 */
export function chartColumns(doc: DashDoc, tb: TableSheet, base: Map<string, unknown[]> = computedColumns(doc, tb) as Map<string, unknown[]>, read: (id: string) => SheetRead | null = workbookReader(doc, null)): Map<string, unknown[]> {
  const over = Object.entries(tb.cells ?? {}).filter(([, o]) => o && ('v' in o || typeof o.f === 'string'))
  if (!over.length) return base
  const out = new Map(base), own = new Set<string>(), rows = new Map<number, number>(), n = tb.rids.reduce((k, [, c]) => k + c, 0)
  for (let r = 0; r < n; r++) rows.set(ridAt(tb, r), r)
  for (const [key, o] of over) {
    const i = key.lastIndexOf(':'), id = key.slice(0, i), r = rows.get(Number(key.slice(i + 1))), c = tb.columns.findIndex((x) => x.id === id)
    if (r === undefined || c < 0) continue
    if (!own.has(id)) { own.add(id); const v = base.get(id); out.set(id, Array.from({ length: n }, (_, k) => (v ? v[k] : readCell(tb.data[id], k)))) }
    out.get(id)![r] = typeof o.f === 'string' && o.f.trim() ? read(tb.id)?.rd.value(r, c) ?? null : o.v ?? null
  }
  return out
}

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
