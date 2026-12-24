// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A dataset's columns as its grid shows them, for whatever draws, totals or writes them out
// somewhere else: a chart, a pivot, a story, print, CSV. Calculated columns, links and
// rollups, cells corrected by hand, and cells with a formula of their own, which are kept
// beside the columns and need the whole workbook to be worked out.

import { cellKey, recalcWorkbook, workbookSources, type ColumnsOf } from './cellformula.ts'
import { hasOwnFormulas, type Cell, type Fix, type Vec } from './formula.ts'
import { computedColumns } from './links.ts'
import type { DashDoc, TableSheet } from './model.ts'

/** The results of a dataset's own cell formulas, as `recalc` asks for them. */
export function fixFrom(t: TableSheet, values: ReadonlyMap<string, unknown>): Fix {
  const at = new Map(t.columns.map((c, i) => [c.id, i]))
  return (col, row) => { const c = at.get(col); return c === undefined ? undefined : values.get(cellKey(row, c)) as Cell | undefined }
}

/** …of every dataset in a workbook that has been worked out. */
export const fixesFrom = (doc: DashDoc, all: ReadonlyMap<string, { values: ReadonlyMap<string, unknown> }>) => (id: string): Fix | undefined => {
  const t = doc.sheets.find((s): s is TableSheet => s.id === id && s.kind === 'table'), r = all.get(id)
  return t && r && hasOwnFormulas(t) ? fixFrom(t, r.values) : undefined
}

/** What `workbookSources` is given for the columns no formula makes. */
export const linkedColumns = (doc: DashDoc): ColumnsOf => (t, fix, fixFor) =>
  (t.columns.some((c) => c.kind) ? computedColumns(doc, t, fix, fixFor) : undefined)

/** Does showing `t` need the workbook worked out: has it such cells, or a table it is linked to? */
export const needsWorkbook = (doc: DashDoc, t: TableSheet): boolean =>
  hasOwnFormulas(t) || (t.columns.some((c) => c.kind) && doc.sheets.some((s) => s.kind === 'table' && hasOwnFormulas(s as TableSheet)))

/** `all`: the workbook, when it has been worked out already. */
export function seenColumns(doc: DashDoc, t: TableSheet, all?: ReadonlyMap<string, { values: ReadonlyMap<string, unknown> }>): Map<string, Vec> {
  if (!needsWorkbook(doc, t)) return computedColumns(doc, t)
  const got = all ?? recalcWorkbook(workbookSources(doc, linkedColumns(doc)), doc.modified), fixFor = fixesFrom(doc, got)
  return computedColumns(doc, t, fixFor(t.id), fixFor)
}
