// Table views — grid, kanban, gallery, calendar — as pure projections.
//
// docs/dash-unified.md. A view is a saved way of looking at the SAME rows:
// every kind starts from one filtered, sorted row order (filter.ts's
// `buildOrder`, the grid's own), and then arranges it. Moving a card on a
// kanban writes the card's `by` cell and nothing else, so the grid, every other
// view and every collaborator see the same edit.
//
// Values are read through a `Get` the caller supplies, so a calculated column
// or a lookup reads as it does in the grid without this module knowing how
// either is computed.

import { buildOrder, toFilters, isBlank, matchKey, type ColumnFilter, type Get } from './filter.ts'
import type { Column, StoredFilter, TableSheet, TableView } from './model.ts'
import type { Patch } from './store.ts'
import { formatValue } from './format.ts'
import { isView } from './activeview.ts'

/** The rid at a row position. */
export function ridAt(t: TableSheet, row: number): number {
  let i = row
  for (const [start, count] of t.rids) {
    if (i < count) return start + i
    i -= count
  }
  return -1
}

/** The row position of a rid, or -1 once the record is gone. */
export function rowOfRid(t: TableSheet, rid: number): number {
  let i = 0
  for (const [start, count] of t.rids) {
    if (rid >= start && rid < start + count) return i + (rid - start)
    i += count
  }
  return -1
}

const rowsOf = (t: TableSheet): number => t.rids.reduce((n, [, k]) => n + k, 0)

/** The view's row order: positions, filtered then sorted. Filters naming a
 *  column the table no longer has are dropped rather than hiding every row. */
export function viewOrder(t: TableSheet, view: TableView | undefined, get: Get): number[] {
  const { filters, sorts } = viewState(t, view)
  return buildOrder(rowsOf(t), get, filters, sorts)
}

/**
 * A view's filters and sorts, live and checked. The view is document content —
 * a file or a peer can put anything in it — so a filter that is not
 * `{col, pred:{op}}`, a sort that is not `{col, dir}`, or either naming a
 * column the table no longer has, is skipped rather than thrown on.
 */
export function viewState(t: TableSheet, view: TableView | undefined): {
  filters: ColumnFilter[]; sorts: Array<{ col: string; dir: 'asc' | 'desc' }>
} {
  const known = new Set(t.columns.map((c) => c.id))
  const rawF: unknown[] = Array.isArray(view?.filter) ? view.filter : []
  const rawS: unknown[] = Array.isArray(view?.sort) ? view.sort : []
  const filters = toFilters(rawF.filter((f): f is StoredFilter => {
    const o = f as { col?: unknown; pred?: { op?: unknown } } | null
    return !!o && typeof o === 'object' && typeof o.col === 'string' && known.has(o.col) &&
      !!o.pred && typeof o.pred === 'object' && typeof o.pred.op === 'string'
  }))
  const sorts = rawS.flatMap((k) => {
    const o = k as { col?: unknown; dir?: unknown } | null
    return o && typeof o === 'object' && typeof o.col === 'string' && known.has(o.col)
      ? [{ col: o.col, dir: o.dir === 'desc' ? 'desc' as const : 'asc' as const }]
      : []
  })
  return { filters, sorts }
}

/** The columns a view shows, in table order. */
export const shownColumns = (t: TableSheet, view: TableView | undefined): Column[] =>
  t.columns.filter((c) => !view?.hidden?.includes(c.id))

// --- kanban ------------------------------------------------------------------

export interface Lane {
  /** the value cards in this lane hold; null = the "no value" lane */
  value: unknown
  label: string
  rows: number[]
}

/**
 * Lanes for a kanban view: one per category, in the column's declared
 * `options` order, then any other values in first-seen order, then the
 * no-value lane LAST (Airtable's "Uncategorized"), always present so a card
 * can be dragged out of every lane. Cards keep the view's sort within a lane.
 */
export function kanbanLanes(t: TableSheet, view: TableView, get: Get): Lane[] | null {
  const by = t.columns.find((c) => c.id === view.by)
  if (!by) return null
  const lanes = new Map<string, Lane>()
  const lane = (v: unknown): Lane => {
    const k = isBlank(v) ? '\u0000blank' : matchKey(v)
    let l = lanes.get(k)
    if (!l) {
      l = { value: isBlank(v) ? null : v, label: isBlank(v) ? '' : formatValue(v, by), rows: [] }
      lanes.set(k, l)
    }
    return l
  }
  for (const o of laneOptions(by)) lane(o)
  for (const r of viewOrder(t, view, get)) lane(get(by.id, r)).rows.push(r)
  const out = [...lanes.values()].filter((l) => l.value !== null)
  out.push(lanes.get('\u0000blank') ?? { value: null, label: '', rows: [] })
  return out
}

/**
 * The categories a column DECLARES, in order: an enum's `options`, or a text
 * column's list validation (datavalid.ts `{kind:'list', list}`) — the starter's
 * Stage column is the latter. Declared lanes show even when empty, so a card
 * can be dragged into a stage nothing is in yet. Only strings and numbers are
 * taken: this is document content and a lane label is text.
 */
export function laneOptions(col: Column): unknown[] {
  const c = col as { options?: unknown; validate?: unknown }
  let list: unknown = c.options
  if (!Array.isArray(list)) {
    const v = c.validate as { kind?: unknown; list?: unknown } | undefined
    list = v && typeof v === 'object' && v.kind === 'list' ? v.list : undefined
  }
  return Array.isArray(list)
    ? list.filter((x) => typeof x === 'string' || (typeof x === 'number' && Number.isFinite(x))).slice(0, 200)
    : []
}

/**
 * The column a new kanban is stacked by: the first declared category (an enum,
 * or a text column with a list), else the first plain text column that is not
 * the record's title. A calendar takes the first date column. Null when the
 * table has nothing a lane or a day could be.
 */
export function defaultBy(t: TableSheet, kind: string): string | null {
  const cols = t.columns.filter((c) => !c.formula)
  if (kind === 'calendar') return cols.find((c) => c.type === 'date')?.id ?? null
  const declared = cols.find((c) => c.type === 'enum' || laneOptions(c).length > 0)
  if (declared) return declared.id
  return cols.find((c, i) => i > 0 && c.type === 'text')?.id ?? cols.find((c) => c.type === 'text')?.id ?? null
}

/** The table's views, read defensively: the field is additive document content. */
export function readViews(t: TableSheet): TableView[] {
  const v = t.tableViews
  return Array.isArray(v) ? v.filter(isView) : []
}

/**
 * The patch that replaces the table's views. ONE register under collab (a
 * `setSheetProps` key), so two people editing different views at the same
 * moment keep one of the two edits — the same documented compromise as a list
 * cell. An empty list DROPS the key, so a table whose last view was deleted
 * saves exactly as it did before views existed. Unknown fields on every view
 * ride along untouched (PLATFORM: formats are additive).
 */
export function writeViews(t: TableSheet, next: TableView[], extra: Record<string, unknown> = {}): {
  op: 'setSheetProps'; sheet: string; props: Record<string, unknown>; drop?: string[]
} {
  const props: Record<string, unknown> = { ...extra }
  const drop: string[] = []
  if (next.length) props.tableViews = next
  else if ('tableViews' in t) drop.push('tableViews')
  if (!next.some((v) => v.id === t.view) && 'view' in t && !('view' in extra)) drop.push('view')
  return { op: 'setSheetProps', sheet: t.id, props, ...(drop.length ? { drop } : {}) }
}

/** A view id no view on this table has. */
export function newViewId(t: TableSheet): string {
  const taken = new Set(readViews(t).map((v) => v.id))
  for (;;) {
    const id = 'v' + Math.random().toString(36).slice(2, 8)
    if (!taken.has(id)) return id
  }
}

/** The patch that moves card `row` to the lane holding `value`. */
export function moveCard(t: TableSheet, view: TableView, row: number, value: unknown): Patch | null {
  const by = t.columns.find((c) => c.id === view.by)
  const rid = ridAt(t, row)
  if (!by || rid < 0) return null
  return { op: 'setCells', sheet: t.id, col: by.id, rids: [rid], v: [isBlank(value) ? null : value] }
}

// --- calendar ----------------------------------------------------------------

/** `YYYY-MM-DD` of a stored date, or null. Dates are stored as ISO strings. */
export function dayOf(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null
}

export interface CalendarMonth {
  /** weeks of 7 days, Monday first; each day `YYYY-MM-DD`, or null outside the month */
  weeks: Array<Array<string | null>>
  /** day → the rows on it, in view order */
  byDay: Map<string, number[]>
  /** rows with no date — shown beside the month so they are never lost */
  undated: number[]
}

/** One month of a calendar view. `month` is 1–12. */
export function calendarMonth(t: TableSheet, view: TableView, get: Get, year: number, month: number): CalendarMonth | null {
  const by = t.columns.find((c) => c.id === view.by)
  if (!by) return null
  const byDay = new Map<string, number[]>()
  const undated: number[] = []
  const prefix = `${year}-${String(month).padStart(2, '0')}-`
  for (const r of viewOrder(t, view, get)) {
    const d = dayOf(get(by.id, r))
    if (!d) { undated.push(r); continue }
    if (!d.startsWith(prefix)) continue
    const list = byDay.get(d) ?? []
    list.push(r)
    byDay.set(d, list)
  }
  // Monday-first weeks. Date.UTC so a viewer's time zone can never move a day.
  const first = new Date(Date.UTC(year, month - 1, 1))
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const lead = (first.getUTCDay() + 6) % 7
  const cells: Array<string | null> = Array(lead).fill(null)
  for (let d = 1; d <= days; d++) cells.push(`${prefix}${String(d).padStart(2, '0')}`)
  while (cells.length % 7) cells.push(null)
  const weeks: Array<Array<string | null>> = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return { weeks, byDay, undated }
}

/** The patch that moves record `row` to `day` (`YYYY-MM-DD`). `was`, the
 *  value it holds now, keeps a time of day: moving a 14:30 meeting to Friday
 *  keeps it at 14:30, as Airtable's and Outlook's calendars do. */
export function moveToDay(t: TableSheet, view: TableView, row: number, day: string, was?: unknown): Patch | null {
  const by = t.columns.find((c) => c.id === view.by)
  const rid = ridAt(t, row)
  if (!by || rid < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const time = typeof was === 'string' && dayOf(was) ? was.slice(10) : ''
  return { op: 'setCells', sheet: t.id, col: by.id, rids: [rid], v: [day + (/^[T ]\d{2}:\d{2}/.test(time) ? time : '')] }
}

// --- gallery -----------------------------------------------------------------

export interface Card {
  row: number
  rid: number
  title: string
  /** the cover attachment's first asset key, if the view names one */
  cover?: string
  fields: Array<{ name: string; text: string }>
}

/** Cards for a gallery view: title from the first shown column, the rest as fields. */
export function galleryCards(t: TableSheet, view: TableView, get: Get): Card[] {
  const cols = shownColumns(t, view).filter((c) => c.id !== view.cover)
  const [head, ...rest] = cols
  return viewOrder(t, view, get).map((row) => {
    const cover = view.cover ? get(view.cover, row) : undefined
    const first = Array.isArray(cover) ? cover.find((x) => typeof x === 'string') : typeof cover === 'string' ? cover : undefined
    return {
      row,
      rid: ridAt(t, row),
      title: head ? formatValue(get(head.id, row), head) : '',
      ...(first ? { cover: first as string } : {}),
      fields: rest
        .map((c) => ({ name: c.name, text: formatValue(get(c.id, row), c) }))
        .filter((f) => f.text !== ''),
    }
  })
}
