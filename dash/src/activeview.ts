// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Which saved table view THIS reader is looking at — viewer state, not a write.
//
// `TableSheet.view` in the document is the view a file OPENS on (written when a
// view is created). Switching afterwards is a reader's own business, as in
// Airtable: a collaborator flicking to their kanban must not flick everyone
// else's screen, and a switch must not be an undo step or dirty the file. So
// the live choice lives here, keyed by sheet id, seeded once from the document.
//
// No imports beyond types, on purpose: rowcol.ts's `hiddenSet` reads it, and
// everything that maps a visible column to a real one goes through that.

import type { TableSheet, TableView } from './model.ts'

/** sheetId → view id; '' = the plain grid ("All rows"). */
const chosen = new Map<string, string>()

/** The id of the view on screen for this sheet ('' = the plain grid). */
export function activeViewId(sheet: TableSheet): string {
  const had = chosen.get(sheet.id)
  const id = had ?? (typeof sheet.view === 'string' ? sheet.view : '')
  if (!id) return ''
  const views = Array.isArray(sheet.tableViews) ? sheet.tableViews : []
  // a view an undo, a collaborator or a restore took away falls back to the grid
  return views.some((v) => isView(v) && v.id === id) ? id : ''
}

/** The active view object, or undefined for the plain grid. */
export function activeView(sheet: TableSheet): TableView | undefined {
  const id = activeViewId(sheet)
  if (!id) return undefined
  return (sheet.tableViews as unknown[]).find((v): v is TableView => isView(v) && v.id === id)
}

/** The shape every reader of a view relies on; anything else is skipped. */
export const isView = (v: unknown): v is TableView => {
  const o = v as { id?: unknown; name?: unknown; kind?: unknown } | null
  return !!o && typeof o === 'object' && typeof o.id === 'string' && typeof o.name === 'string' && typeof o.kind === 'string'
}

export function setActiveView(sheetId: string, id: string): void {
  chosen.set(sheetId, id)
}

/** Kinds this build draws. Anything else is kept in the file and shown as a grid. */
export const DRAWN_KINDS = new Set(['grid', 'kanban', 'calendar'])

/** Columns the active GRID view hides (a board draws its own fields). */
export function viewHidden(sheet: TableSheet): readonly string[] {
  const v = activeView(sheet)
  if (!v || (DRAWN_KINDS.has(v.kind) && v.kind !== 'grid')) return []
  return Array.isArray(v.hidden) ? v.hidden.filter((x): x is string => typeof x === 'string') : []
}
