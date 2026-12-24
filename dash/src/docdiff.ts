// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The edits that turn one version of a workbook into another.
//
// For a crash backup (sync/session.ts `restore`): the backup is a whole workbook,
// and in a shared one only the DIFFERENCE from the file is this person's work.
// The patches are the ones the app commits, to be applied in order. A new row or tab
// comes empty and its contents after it: the others may have it already, with older
// contents, and of two inserts of one row only one counts, whole. What they
// cannot say is not guessed at: `null`, or a result the caller compares and finds
// different (sync/origin.ts `sameContent`).

import { readCell, type Patch } from './store.ts'
import { LOCAL_ONLY_DOC_KEYS } from './sync/crdt.ts'
import { tidy } from './sync/origin.ts'
import type { CellOverride, ColumnData, DashDoc, Sheet, TableSheet } from './model.ts'

type Bag = Record<string, unknown>
const sorted = (_k: string, v: unknown): unknown => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a, sorted) === JSON.stringify(b, sorted)
const copy = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)) as T)
const rows = (s: TableSheet): number[] => s.rids.flatMap(([a, n]) => Array.from({ length: n }, (_, i) => a + i))

/** what `to` sets and drops among the keys that are not in `skip` */
function props(from: Bag, to: Bag, skip: ReadonlySet<string>): { props: Bag; drop: string[] } | null {
  const set: Bag = {}, drop: string[] = []
  for (const k of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (skip.has(k) || same(from[k], to[k])) continue
    if (to[k] === undefined) drop.push(k)
    else set[k] = copy(to[k])
  }
  return Object.keys(set).length || drop.length ? { props: set, drop } : null
}

/** the entries of a map that differ; `null` where `to` has none */
function entries<T>(from: Record<string, T> | undefined, to: Record<string, T> | undefined): Record<string, T | null> {
  const out: Record<string, T | null> = {}
  for (const k of new Set([...Object.keys(from ?? {}), ...Object.keys(to ?? {})])) {
    if (!same(from?.[k], to?.[k])) out[k] = to?.[k] === undefined ? null : copy(to[k])
  }
  return out
}

function comments(id: string, from: Bag, to: Bag, out: Patch[]): void {
  const list = (s: Bag): Array<{ id: string }> => (Array.isArray(s.comments) ? s.comments as Array<{ id: string }> : [])
  const had = new Map(list(from).map((c) => [c.id, c])), has = new Map(list(to).map((c) => [c.id, c]))
  for (const c of had.keys()) if (!has.has(c)) out.push({ op: 'setComment', sheet: id, id: c, comment: undefined } as Patch)
  for (const [c, v] of has) if (!same(had.get(c), v)) out.push({ op: 'setComment', sheet: id, id: c, comment: copy(v) } as Patch)
}

const TABLE = new Set(['id', 'kind', 'columns', 'data', 'rids', 'cells', 'nextRid', 'comments'])
const CANVAS = new Set(['id', 'kind', 'cells', 'cols', 'rows', 'comments', 'lines'])

function table(from: TableSheet, to: TableSheet, out: Patch[], loose: boolean): boolean {
  const sheet = to.id
  if (count(from) > MAX_ROWS || count(to) > MAX_ROWS) return false
  // a packed column is not written to: it is as it was, beside the same rows, or no edit says it
  const packed = new Set([...Object.keys(from.data), ...Object.keys(to.data)].filter((c) => from.data[c]?.enc === 'pack' || to.data[c]?.enc === 'pack'))
  if (packed.size && (!same(from.rids, to.rids) || [...packed].some((c) => !same(from.data[c], to.data[c])))) return loose
  const was = rows(from), now = rows(to)
  const had = new Set(was), has = new Set(now)
  const stay = was.filter((r) => has.has(r))
  if (!loose && !same(stay, now.filter((r) => had.has(r)))) return false // rows changed places: no edit says that

  // a column that came or went, or changed between stored and calculated
  const col = (s: TableSheet, id: string) => s.columns.find((c) => c.id === id)
  const kept = to.columns.filter((c) => col(from, c.id) && !from.data[c.id] === !to.data[c.id]).map((c) => c.id)
  const gone = from.columns.filter((c) => !kept.includes(c.id)).map((c) => c.id)
  for (const c of gone) out.push({ op: 'removeColumn', sheet, col: c })
  const dead = was.filter((r) => !has.has(r))
  if (dead.length) out.push({ op: 'deleteRows', sheet, rids: dead })

  const at = new Map(now.map((r, i) => [r, i])), wasAt = new Map(was.map((r, i) => [r, i]))
  const born = now.filter((r) => !had.has(r))
  if (born.length) out.push({ op: 'insertRows', sheet, rids: born, at: born.map((r) => at.get(r)!), values: {} })
  for (const c of kept) {
    const a = col(from, c)! as unknown as Bag, b = col(to, c)! as unknown as Bag, d = props(a, b, new Set(['id']))
    const patch = d ? { ...d.props, ...Object.fromEntries(d.drop.map((k) => [k, undefined])) } : undefined
    if (patch && 'type' in patch && to.data[c]) { out.push({ op: 'setColumn', sheet, col: c, patch, data: copy(to.data[c]) as ColumnData }); continue }
    if (patch) out.push({ op: 'setColumn', sheet, col: c, patch })
    if (!to.data[c] || packed.has(c)) continue
    const rids: number[] = [], v: unknown[] = []
    for (const r of now) {
      const x = had.has(r) ? readCell(from.data[c], wasAt.get(r)!) ?? null : null, y = readCell(to.data[c], at.get(r)!) ?? null
      if (!same(x, y)) { rids.push(r); v.push(copy(y)) }
    }
    if (rids.length) out.push({ op: 'setCells', sheet, col: c, rids, v })
  }
  for (const c of to.columns) if (!kept.includes(c.id)) out.push({ op: 'addColumn', sheet, column: copy(c), ...(to.data[c.id] ? { data: copy(to.data[c.id]) } : {}) })
  const order = to.columns.map((c) => c.id)
  if (!same(order, [...from.columns.map((c) => c.id).filter((c) => kept.includes(c)), ...order.filter((c) => !kept.includes(c))])) out.push({ op: 'reorderColumns', sheet, order })

  // what a deleted row or column took with it is gone already
  const lives = (k: string) => { const i = k.indexOf(':'); return kept.includes(k.slice(0, i)) && had.has(Number(k.slice(i + 1))) && has.has(Number(k.slice(i + 1))) }
  const over = entries(Object.fromEntries(Object.entries(from.cells ?? {}).filter(([k]) => lives(k))), to.cells as Record<string, CellOverride> | undefined)
  if (Object.keys(over).length) out.push({ op: 'setOverrides', sheet, keys: Object.keys(over), v: Object.values(over) as CellOverride[], dropEmpty: true })
  return true
}

/** A new tab without its contents; null for one that goes in whole. A register is kept
 *  for each value put in after it, which a large import cannot afford (crdt.ts InsOp). */
function emptied(s: Sheet): Sheet | null {
  if (s.kind === 'canvas') return Object.keys(s.cells ?? {}).length > MAX_LOOSE ? null : { ...s, cells: {} }
  if (s.kind !== 'table' || Object.values(s.data).some((d) => d.enc === 'pack')) return null
  const n = count(s)
  if (n * s.columns.length > MAX_LOOSE) return null
  const data = Object.fromEntries(Object.keys(s.data).map((c) => [c, (s.data[c].enc === 'dict' ? { enc: 'dict', dict: [], idx: Array(n).fill(null) } : { enc: 'raw', v: Array(n).fill(null) }) as ColumnData]))
  const { cells: _c, ...rest } = s
  return { ...rest, data } as TableSheet
}
const MAX_LOOSE = 5000
const count = (s: TableSheet): number => s.rids.reduce((sum, [, k]) => sum + k, 0)
/** as in a saved state (sync/origin.ts): they are written out one by one */
const MAX_ROWS = 5_000_000

/** The edits, in order; null when no edits say it. `loose`: to look at, not to
 *  apply, so rows that changed places are no obstacle. */
export function diffDocs(from: DashDoc, to: DashDoc, loose = false): Patch[] | null {
  from = tidy(from); to = tidy(to)
  const out: Patch[] = []
  if (from.title !== to.title) out.push({ op: 'setTitle', title: to.title })
  for (const [name, measure] of Object.entries(entries(from.measures as Record<string, unknown>, to.measures as Record<string, unknown>))) {
    out.push({ op: 'setMeasure', name, ...(measure === null ? {} : { measure }) } as Patch)
  }
  const doc = props(from as unknown as Bag, to as unknown as Bag, new Set([...LOCAL_ONLY_DOC_KEYS, 'sheets', 'title', 'measures']))
  if (doc) out.push({ op: 'setDocProps', props: doc.props, ...(doc.drop.length ? { drop: doc.drop } : {}) })

  const had = new Map(from.sheets.map((s) => [s.id, s])), has = new Set(to.sheets.map((s) => s.id))
  for (const s of from.sheets) if (!has.has(s.id)) out.push({ op: 'setSheet', id: s.id })
  to.sheets.forEach((s, at) => {
    if (had.has(s.id)) return
    const bare = emptied(s)
    out.push({ op: 'setSheet', id: s.id, sheet: copy(bare ?? s), at })
    if (bare) had.set(s.id, bare)
  })
  for (const s of to.sheets) {
    const was = had.get(s.id)
    if (!was || same(was, s)) continue
    if (was.kind === 'table' && s.kind === 'table') { if (!table(was, s, out, loose)) return null }
    else if (was.kind === 'canvas' && s.kind === 'canvas') {
      const cells = entries(was.cells, s.cells), cols = entries(was.cols, s.cols), rowsH = entries(was.rows, s.rows)
      if (Object.keys(cells).length) out.push({ op: 'setCanvasCells', sheet: s.id, cells })
      if (Object.keys(cols).length || Object.keys(rowsH).length) out.push({ op: 'setCanvasSizes', sheet: s.id, cols, rows: rowsH } as Patch)
    } else if (was.kind === 'table' || s.kind === 'table') return null
    else { out.push({ op: 'setSheet', id: s.id, sheet: copy(s) }); continue }
    const p = props(was as unknown as Bag, s as unknown as Bag, s.kind === 'table' ? TABLE : CANVAS)
    if (p) out.push({ op: 'setSheetProps', sheet: s.id, props: p.props, ...(p.drop.length ? { drop: p.drop } : {}) })
    comments(s.id, was as unknown as Bag, s as unknown as Bag, out)
  }
  const order = to.sheets.map((s: Sheet) => s.id)
  const came = new Set(from.sheets.map((s) => s.id))
  const left = from.sheets.map((s) => s.id).filter((id) => has.has(id))
  to.sheets.forEach((s, at) => { if (!came.has(s.id)) left.splice(at, 0, s.id) })
  if (!same(left, order)) out.push({ op: 'reorderSheets', order })
  return out
}
