// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A dataset's columns as its grid shows them, for whatever draws, totals or writes them out
// somewhere else: a chart, a pivot, a story, print, CSV. Calculated columns, links and
// rollups, cells corrected by hand, and cells with a formula of their own, which are kept
// beside the columns and need the whole workbook to be worked out.

import { cellKey, recalcSheetCells } from './cellformula.ts'
import { hasOwnFormulas, type Cell, type Fix, type Vec } from './formula.ts'
import { computedColumns } from './links.ts'
import type { DashDoc, TableSheet } from './model.ts'

/** The results of a dataset's own cell formulas, as `recalc` asks for them. */
export function fixFrom(t: TableSheet, values: ReadonlyMap<string, unknown>): Fix {
  const at = new Map(t.columns.map((c, i) => [c.id, i]))
  return (col, row) => { const c = at.get(col); return c === undefined ? undefined : values.get(cellKey(row, c)) as Cell | undefined }
}

/** What `workbookSources` is given for the columns no formula makes. */
export const linkedColumns = (doc: DashDoc) => (t: TableSheet, fix?: Fix): Map<string, Vec> | undefined =>
  (t.columns.some((c) => c.kind) ? computedColumns(doc, t, fix) : undefined)

/** `values`: this dataset's own cell formulas, when they have been worked out already. */
export function seenColumns(doc: DashDoc, t: TableSheet, values?: ReadonlyMap<string, unknown>): Map<string, Vec> {
  if (!hasOwnFormulas(t)) return computedColumns(doc, t)
  return computedColumns(doc, t, fixFrom(t, values ?? recalcSheetCells(doc, t.id, linkedColumns(doc)).values))
}
