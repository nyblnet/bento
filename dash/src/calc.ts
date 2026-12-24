// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// ONE calculation of a workbook, for everything that shows it: the grid, the charts, the
// name of the region, copy. Each used to work the whole workbook out for itself.
//
// A document is changed in place, so it cannot say that it changed: whoever changes one that
// is on screen says so (`docChanged`, store.ts). A document nobody has said that of is a
// copy somebody made to read once, and nothing is kept for it.

import { recalcWorkbook, workbookSources, type CellRecalc } from './cellformula.ts'
import { editionOf } from './edition.ts'
import { linkedColumns } from './linkedcols.ts'
import type { DashDoc } from './model.ts'

export { docChanged, editionOf } from './edition.ts'
export type Calculated = Map<string, CellRecalc>

const kept = new WeakMap<object, { edition: number; now: string | undefined; all: Calculated }>()

/** The whole workbook from nothing. What print, export and opening use. */
export const calculateAll = (doc: DashDoc): Calculated => recalcWorkbook(workbookSources(doc, linkedColumns(doc)), doc.modified)

/** The workbook worked out, once per change. Not to be written to. */
export function calculated(doc: DashDoc): Calculated {
  const edition = editionOf(doc), had = kept.get(doc)
  if (edition && had && had.edition === edition && had.now === doc.modified) return had.all
  const all = calculateAll(doc)
  if (edition) kept.set(doc, { edition, now: doc.modified, all })
  return all
}
