// Linked records, lookups and rollups — the relational half of the Airtable layer.
//
// docs/dash-unified.md. A `link` column holds, per row, an ARRAY of rids in
// the table it points `to`, stored in the existing `raw` encoding. Its mirror on
// the target table (`inverseOf`) stores NOTHING: it is derived from the owner on
// every read, because two stored sides can disagree after a merge and one
// cannot. A `lookup` follows a link and reads a column there; a `rollup` folds
// what it reads into one value.
//
// Everything here is pure — no store, no DOM — so the grid, the formula engine,
// the exporters and the rigs all read links through the same answers.

import type { Cell, Fix, Vec } from './formula.ts'
import { corrections, isErr, recalc } from './formula.ts'
import type { Column, DashDoc, RollupAgg, TableSheet } from './model.ts'
import { readCell, type Patch } from './store.ts'
import { formatValue } from './format.ts'

const tableOf = (doc: DashDoc, id: string | undefined): TableSheet | undefined => {
  const s = id ? doc.sheets.find((x) => x.id === id) : undefined
  return s && s.kind === 'table' ? (s as TableSheet) : undefined
}

const rowsOf = (t: TableSheet): number => t.rids.reduce((n, [, k]) => n + k, 0)

/** The rid at a row position. */
export function ridAt(t: TableSheet, row: number): number {
  let i = row
  for (const [start, count] of t.rids) {
    if (i < count) return start + i
    i -= count
  }
  return -1
}

/** The row position of a rid, or -1. */
export function rowOf(t: TableSheet, rid: number): number {
  let base = 0
  for (const [start, count] of t.rids) {
    if (rid >= start && rid < start + count) return base + (rid - start)
    base += count
  }
  return -1
}

/** A stored link cell as rids — tolerant of a lone number and of junk. */
export function ridsIn(v: unknown): number[] {
  // A TEXT column is usually dictionary-encoded, and the dictionary stores
  // strings: an array written there lands as "1,2" (store.ts writeCell). So a
  // comma list is read as the list it was, whatever the column's encoding.
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : v == null ? [] : [v]
  const out: number[] = []
  for (const x of list) {
    const n = typeof x === 'number' ? x : Number(x)
    if (Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n)
  }
  return out
}

/** What a linked row is called: its first column's value, as that column shows it. */
export function rowLabel(t: TableSheet, rid: number, fix?: Fix): string {
  const row = rowOf(t, rid)
  const col = t.columns[0]
  if (row < 0 || !col) return ''
  // (as the cell shows it: corrected by hand, or by a formula of its own)
  const o = t.cells?.[`${col.id}:${rid}`], own = typeof o?.f === 'string' ? fix?.(col.id, row) : undefined
  const v = own !== undefined ? own : o && 'v' in o ? o.v : readCell(t.data[col.id], row)
  return isErr(v) ? '' : formatValue(v, col)
}

/** Why a column of the Airtable layer cannot be computed — for the validator and the panel. */
export type LinkProblem =
  | { col: string; code: 'no-target' }          // link `to` names no table
  | { col: string; code: 'no-owner' }           // inverseOf names no link column
  | { col: string; code: 'via-not-link' }       // lookup/rollup `via` is not a link here
  | { col: string; code: 'no-field' }           // `field` is not a column of the linked table
  | { col: string; code: 'cycle' }              // lookups that read each other

/** The table a link-shaped column (owner or inverse) points into. */
export function linkTarget(doc: DashDoc, _t: TableSheet, col: Column): TableSheet | undefined {
  if (col.kind !== 'link') return undefined
  if (col.inverseOf) return tableOf(doc, col.inverseOf.table)
  return tableOf(doc, col.to)
}

/** What these records are called, as a link's cell shows them. */
export const namesOf = (target: TableSheet, rids: number[], fix?: Fix): string => rids.map((rid) => rowLabel(target, rid, fix)).filter(Boolean).join(', ')

/**
 * What an owner's cells hold: records, or TEXT that was written while the column was no link (by a colleague, at the
 * moment somebody made it one). That is looked up by name each time it is read, the same for everybody. Is one of the
 * names no record's, or more than one's, it stays the text that somebody wrote (`text`): nothing is picked for them.
 */
export function linkCells(doc: DashDoc, t: TableSheet, col: Column): Array<{ rids: number[]; text?: string }> {
  const data = t.data[col.id]
  let named: Map<string, number> | undefined
  return Array.from({ length: rowsOf(t) }, (_, r) => {
    const v = readCell(data, r)
    // (a dictionary holds a list of records as `3,2`)
    if (typeof v !== 'string' || !v.trim() || (data?.enc === 'dict' && /^\d+(?:,\d+)*$/.test(v))) return { rids: ridsIn(v) }
    const target = linkTarget(doc, t, col)
    if (!target) return { rids: [], text: v }
    if (!named) {
      named = new Map()
      for (let i = 0, n = rowsOf(target); i < n; i++) { const rid = ridAt(target, i), name = rowLabel(target, rid).trim().toLowerCase(); if (name) named.set(name, named.has(name) ? -1 : rid) }
    }
    const one = named.get(v.trim().toLowerCase()), l = one !== undefined ? [one] : v.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean).map((x) => named!.get(x) ?? -1)
    return l.length && !l.includes(-1) ? { rids: [...new Set(l)] } : { rids: [], text: v }
  })
}

/**
 * Every row's linked rids for a link column — read from storage for an owner,
 * DERIVED for an inverse: target row r lists every owner row whose cell
 * contains r's rid, in owner row order (deterministic on every replica).
 */
export function linkRids(doc: DashDoc, t: TableSheet, col: Column): number[][] {
  const n = rowsOf(t)
  if (col.kind !== 'link') return Array.from({ length: n }, () => [])
  if (!col.inverseOf) return linkCells(doc, t, col).map((c) => c.rids)
  const owner = tableOf(doc, col.inverseOf.table)
  const ownerCol = owner?.columns.find((c) => c.id === col.inverseOf!.col)
  const out: number[][] = Array.from({ length: n }, () => [])
  if (!owner || !ownerCol || ownerCol.kind !== 'link' || ownerCol.to !== t.id) return out
  for (const [r, cell] of linkCells(doc, owner, ownerCol).entries()) {
    const ownerRid = ridAt(owner, r)
    for (const rid of cell.rids) {
      const at = rowOf(t, rid)
      if (at >= 0 && !out[at].includes(ownerRid)) out[at].push(ownerRid)
    }
  }
  return out
}

/** Fold linked values the way Airtable's rollup does. */
export function fold(agg: RollupAgg, values: Cell[]): Cell {
  const nums = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  switch (agg) {
    case 'sum': return nums.reduce((a, b) => a + b, 0)
    case 'avg': return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null
    case 'min': return nums.length ? Math.min(...nums) : null
    case 'max': return nums.length ? Math.max(...nums) : null
    case 'count': return nums.length
    case 'counta': return values.filter((v) => v !== null && v !== '').length
    case 'concat': return values.filter((v) => v !== null && v !== '').map(String).join(', ')
    // Empty values are skipped, as Airtable's AND/OR skip them: an order with
    // no rating has not voted "false".
    case 'and': return values.filter((v) => v !== null && v !== '').every(Boolean)
    case 'or': return values.filter((v) => v !== null && v !== '').some(Boolean)
  }
  return null
}

/**
 * Display/compute vectors for every column of `t` this layer owns: links (as
 * their rows' labels), lookups (the linked values, joined) and rollups (folded).
 *
 * A lookup may read a computed column, or another lookup or rollup — so values
 * are resolved through `valuesOf`, which recalculates formula columns and
 * recurses into derived ones with a guard: a chain of lookups that comes back
 * to itself is a cycle, and reads as an error rather than looping.
 */
export function derivedVectors(doc: DashDoc, t: TableSheet, fixFor?: (id: string) => Fix | undefined): { vectors: Map<string, Vec>; problems: LinkProblem[] } {
  const problems: LinkProblem[] = []
  const vectors = new Map<string, Vec>()
  const formulaMemo = new Map<string, Map<string, Vec>>()
  const derivedMemo = new Map<string, Vec>()
  const visiting = new Set<string>()
  const recalcing = new Set<string>()
  // Bumped whenever a read is cut short by a cycle guard. A table's formula
  // results computed while one was cut short may have read a placeholder null,
  // so they are used once and not memoised — the next read recomputes them
  // with whatever has since resolved.
  let cut = 0

  const valuesOf = (table: TableSheet, colId: string): Vec | null => {
    const col = table.columns.find((c) => c.id === colId)
    if (!col) return null
    const n = rowsOf(table)
    if (col.kind === 'link' || col.kind === 'lookup' || col.kind === 'rollup') {
      const k = `${table.id}\u001f${col.id}`
      const hit = derivedMemo.get(k)
      if (hit) return hit
      if (visiting.has(k)) { cut++; return null }
      visiting.add(k)
      const v = derive(table, col)
      visiting.delete(k)
      if (v) derivedMemo.set(k, v)
      return v
    }
    if (col.formula) {
      let m = formulaMemo.get(table.id)
      if (!m) {
        // A formula may read a link, lookup or rollup of its own table, so it
        // is evaluated over the table WITH those columns filled in — the same
        // view the grid evaluates (`materialize`).
        if (recalcing.has(table.id)) { cut++; return null }
        recalcing.add(table.id)
        const before = cut
        const filled = new Map<string, Vec>()
        for (const c of table.columns) {
          if (c.kind === 'link' || c.kind === 'lookup' || c.kind === 'rollup') filled.set(c.id, valuesOf(table, c.id) ?? Array(n).fill(null))
        }
        m = recalc(materialize(table, filled, true), doc.modified, fixFor?.(table.id)).values as Map<string, Vec>
        recalcing.delete(table.id)
        if (cut === before) formulaMemo.set(table.id, m)
      }
      return m.get(col.id) ?? Array(n).fill(null)
    }
    const v: Vec = Array.from({ length: n }, (_, r) => readCell(table.data[col.id], r) as Cell)
    for (const [row, x] of corrections(table, fixFor?.(table.id)).get(col.id) ?? []) v[row] = x
    return v
  }

  const derive = (table: TableSheet, col: Column): Vec | null => {
    const n = rowsOf(table)
    if (col.kind === 'link') {
      const target = linkTarget(doc, table, col)
      if (!target) return Array(n).fill(null)
      const fix = fixFor?.(target.id)
      return (col.inverseOf ? linkRids(doc, table, col).map((rids): { rids: number[]; text?: string } => ({ rids })) : linkCells(doc, table, col)).map((c) => c.text ?? (namesOf(target, c.rids, fix) || null))
    }
    const via = table.columns.find((c) => c.id === col.via)
    const target = via ? linkTarget(doc, table, via) : undefined
    if (!via || !target) return Array(n).fill(null)
    const fieldCol = target.columns.find((c) => c.id === col.field)
    if (!fieldCol) return Array(n).fill(null)
    const source = valuesOf(target, fieldCol.id)
    if (!source) return null // cycle
    const links = linkRids(doc, table, via)
    return links.map((rids) => {
      // (an error among them is the answer: a total without it would be a wrong number)
      const vals = rids.map((rid) => source[rowOf(target, rid)] ?? null), bad = vals.find(isErr)
      if (col.kind === 'rollup') return bad && col.agg !== 'count' && col.agg !== 'counta' ? bad : fold(col.agg ?? 'sum', vals as Cell[])
      if (bad) return bad
      return vals.filter((v) => v !== null && v !== '').map((v) => formatValue(v, fieldCol)).join(', ') || null
    })
  }

  for (const col of t.columns) {
    if (col.kind === 'link') {
      if (!linkTarget(doc, t, col)) problems.push({ col: col.id, code: col.inverseOf ? 'no-owner' : 'no-target' })
    } else if (col.kind === 'lookup' || col.kind === 'rollup') {
      const via = t.columns.find((c) => c.id === col.via)
      const target = via ? linkTarget(doc, t, via) : undefined
      if (!via || via.kind !== 'link' || !target) { problems.push({ col: col.id, code: 'via-not-link' }) }
      else if (!target.columns.some((c) => c.id === col.field)) problems.push({ col: col.id, code: 'no-field' })
    } else continue
    const v = valuesOf(t, col.id)
    if (v) vectors.set(col.id, v)
    else {
      problems.push({ col: col.id, code: 'cycle' })
      vectors.set(col.id, Array(rowsOf(t)).fill(null))
    }
  }
  return { vectors, problems }
}

/**
 * `t` with the given columns' stored data replaced by computed vectors — a
 * read-only VIEW for the formula engine, never committed. Lookups and rollups
 * store nothing and a link stores rids; a formula, a chart or a pivot reading
 * one of them must see what the cell shows (Airtable: a formula over a link
 * reads its records' names), not the storage underneath.
 */
export function materialize(t: TableSheet, vectors: Map<string, Vec>, errors = false): TableSheet {
  if (!vectors.size) return t
  const data = { ...t.data }
  for (const [id, v] of vectors) {
    data[id] = { enc: 'raw', v: v.map((x) => (x === undefined || (isErr(x) && !errors) ? null : x)) as Array<number | string | boolean | null> }
  }
  return { ...t, data }
}

/**
 * Every column of `t` whose cells are not what is stored: formula columns, this layer's,
 * and the ones with cells corrected by hand, as the grid shows them. `fix` gives what the
 * cells with a formula of their own come to; `seenColumns` (seencolumns.ts) works those out.
 */
export function computedColumns(doc: DashDoc, t: TableSheet, fix?: Fix, fixFor?: (id: string) => Fix | undefined): Map<string, Vec> {
  const kinds = t.columns.some((c) => c.kind === 'link' || c.kind === 'lookup' || c.kind === 'rollup')
  const vectors = kinds ? derivedVectors(doc, t, fixFor).vectors : new Map<string, Vec>()
  const m = t.columns.some((c) => c.formula)
    ? new Map(recalc(materialize(t, vectors, true), doc.modified, fix).values as Map<string, Vec>)
    : new Map<string, Vec>()
  for (const [k, v] of vectors) m.set(k, v)
  for (const [id, list] of corrections(t, fix)) {
    const col = t.columns.find((c) => c.id === id)
    if (!col || col.formula) continue
    const v: Vec = m.get(id)?.slice() ?? Array.from({ length: rowsOf(t) }, (_, r) => readCell(t.data[id], r) as Cell)
    for (const [row, x] of list) v[row] = x
    m.set(id, v)
  }
  return m
}

/**
 * Text as linked rids — how a paste, the formula bar or a typed entry reaches
 * a link column. Each comma-separated part is matched to a record of `target`
 * by its primary field (case-insensitive), as the cell displays them, so a
 * copied link cell ("Ada, Bo") pastes back as the same links. Parts that match
 * no record are dropped: a link column holds rids or nothing, never stray text.
 */
export function ridsFromText(target: TableSheet, text: string, byLabel?: Map<string, number>): number[] {
  const map = byLabel ?? labelIndex(target)
  const out: number[] = []
  for (const part of text.split(',')) {
    const rid = map.get(part.trim().toLowerCase())
    if (rid !== undefined && !out.includes(rid)) out.push(rid)
  }
  return out
}

/** A table's records by their primary field, lower-cased; the first wins. */
export function labelIndex(target: TableSheet): Map<string, number> {
  const map = new Map<string, number>()
  const n = rowsOf(target)
  for (let r = 0; r < n; r++) {
    const rid = ridAt(target, r)
    const name = rowLabel(target, rid).trim().toLowerCase()
    if (name && !map.has(name)) map.set(name, rid)
  }
  return map
}

/**
 * The patches that make row `rid` of `t` link to exactly `next` through `col`.
 *
 * On an OWNER column that is one cell. On an INVERSE column it is the owner
 * rows that gain or lose this rid — the only stored side — so editing either
 * side of a link writes the same thing and the two can never disagree.
 */
export function setLinkPatches(doc: DashDoc, t: TableSheet, col: Column, rid: number, next: number[]): Patch[] {
  return setManyLinkPatches(doc, t, col, [rid], [next])
}

/**
 * `setLinkPatches` for several rows at once (a paste or a Delete over a
 * range). On an inverse column the rows' owner edits are folded into ONE
 * setCells, each owner cell computed from the previous rows' result, so two
 * pasted rows touching the same owner record do not overwrite each other.
 */
export function setManyLinkPatches(doc: DashDoc, t: TableSheet, col: Column, rids: number[], nexts: unknown[]): Patch[] {
  if (col.kind !== 'link' || !rids.length) return []
  if (!col.inverseOf) {
    return [{ op: 'setCells', sheet: t.id, col: col.id, rids: [...rids], v: rids.map((_, i) => { const w = ridsIn(nexts[i]); return w.length ? w : null }) }]
  }
  const owner = tableOf(doc, col.inverseOf.table)
  const ownerCol = owner?.columns.find((c) => c.id === col.inverseOf!.col)
  if (!owner || !ownerCol) return []
  const derived = linkRids(doc, t, col), held = linkCells(doc, owner, ownerCol)
  const original = new Map<number, number[]>()
  const working = new Map<number, number[]>()
  const cur = (orid: number): number[] => {
    let c = working.get(orid)
    if (!c) { c = held[rowOf(owner, orid)].rids; original.set(orid, c); working.set(orid, c) }
    return c
  }
  rids.forEach((rid, i) => {
    const at = rowOf(t, rid)
    if (at < 0) return
    const want = ridsIn(nexts[i])
    for (const ownerRid of new Set([...(derived[at] ?? []), ...want])) {
      // (nor is a text there that is no record's name written over from here, where nobody sees it)
      if (rowOf(owner, ownerRid) < 0 || held[rowOf(owner, ownerRid)].text) continue
      const c = cur(ownerRid)
      const on = want.includes(ownerRid)
      working.set(ownerRid, on ? (c.includes(rid) ? c : [...c, rid]) : c.filter((x) => x !== rid))
    }
  })
  const outRids: number[] = []
  const v: unknown[] = []
  for (const [orid, next] of working) {
    const was = original.get(orid)!
    if (next.length === was.length && next.every((x, i) => x === was[i])) continue
    outRids.push(orid)
    v.push(next.length ? next : null)
  }
  return outRids.length ? [{ op: 'setCells', sheet: owner.id, col: ownerCol.id, rids: outRids, v, whole: true }] : []
}
