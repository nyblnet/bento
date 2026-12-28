// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors

import type { ColumnsOf } from './cellformula.ts'
import { computedColumns } from './links.ts'
import type { DashDoc } from './model.ts'

/** What `workbookSources` is given for the columns no formula makes. */
export const linkedColumns = (doc: DashDoc): ColumnsOf => (t, fix, fixFor) =>
  (t.columns.some((c) => c.kind) ? computedColumns(doc, t, fix, fixFor) : undefined)
