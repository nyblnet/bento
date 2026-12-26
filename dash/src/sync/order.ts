// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHICH RECORD LIES IN WHICH ROW, after a list on a spreadsheet was sorted.
// Design: docs/dash-collab.md §6.9f.
//
// A cell is known by its RECORD and its column. A record goes by the name of the row it began in (lines.ts), and
// until somebody sorts, each lies in its own row: then there is nothing here. A sort is one value for the sheet: for
// each group of columns, all of its records and the rows they lie in. The later sort stands, whole. So what somebody
// types belongs to the record they saw, whoever sorts meanwhile, and fifty sorts are kept as one.
//
// ROWS THAT ARE DELETED. Whoever deletes a row sees a record in it, and that is what they mean. Where it is not the
// one that began in that row, the delete says which (`Meant`). Somebody else may have sorted at that moment, and
// have another record in that row and that record in another row. Then the row goes, and the record that was meant;
// the record left without a row takes the row left without a record, in order. It is worked out anew from what is
// known, so it does not matter who heard of what first, and undoing the delete gives everything back.
//
// Two may delete one record, each in the row where they saw it. Then two rows are gone and one record, and another
// record has no row (`left`). One of the rows has to come back: whoever may write says so, as an edit (`rescue`).

import { isLineId, lineId, splitId, type Axis, type LineId, type LineRun } from './lines.ts'

type Stamp = readonly [number, string]
/** Columns from one to another, those between that came later too, and their records: `to` says where each lies, `from` which lies there. */
export interface Group { readonly c: readonly [LineId, LineId]; readonly to: ReadonlyMap<LineId, LineId>; readonly from: ReadonlyMap<LineId, LineId> }
export interface Order { readonly at: Stamp; readonly groups: readonly Group[] }
/** the records that somebody meant with a row they deleted, by columns */
export type Meant = ReadonlyArray<readonly [LineId, LineId, LineId]>
export interface Said { readonly at: Stamp; readonly recs: Meant }
/** …of one sheet, all there is to know */
export interface Known { readonly order?: Order; readonly meant: ReadonlyMap<LineId, Said> }
export const NOTHING: Known = { meant: new Map() }

/** What shows now. `gone`: records that are deleted, or have no row (`left`). */
export interface Seats { readonly groups: ReadonlyArray<Group & { readonly gone?: ReadonlySet<LineId> }>; readonly left: number }
const EMPTY: Seats = { groups: [], left: 0 }

const newer = (x: Stamp, y: Stamp | undefined): boolean => !y || x[0] > y[0] || (x[0] === y[0] && x[1] > y[1])
export const inside = (cols: Axis, g: readonly [LineId, LineId], c: LineId): boolean => { const r = cols.rank(c); return r >= 0 && cols.rank(g[0]) <= r && r <= cols.rank(g[1]) }
export const groupOf = <G extends Group>(groups: readonly G[], cols: Axis, c: LineId): G | undefined => (groups.length ? groups.find((g) => inside(cols, g.c, c)) : undefined)

export function withOrder(k: Known, o: Order): Known { return newer(o.at, k.order?.at) ? { ...k, order: o } : k }
export function withMeant(k: Known, l: ReadonlyArray<readonly [LineId, Said]>): Known {
  let m: Map<LineId, Said> | null = null
  for (const [id, s] of l) if (newer(s.at, (m ?? k.meant).get(id)?.at)) (m ??= new Map(k.meant)).set(id, s)
  return m ? { ...k, meant: m } : k
}

/** the record that was meant with a row that is deleted */
export function meantIn(k: Known, rows: Axis, cols: Axis, g: Group, id: LineId): LineId {
  const s = k.meant.get(id), off = s && rows.offAt(id)
  // (a later delete by somebody who said nothing of a record meant the row's own)
  return (s && off && off[0] === s.at[0] && off[1] === s.at[1] ? s.recs.find(([a, b]) => inside(cols, [a, b], g.c[0]))?.[2] : undefined) ?? id
}
/** the rows that somebody deleted, of which this has something to say, and the record that was meant with each */
function deleted(k: Known, rows: Axis, cols: Axis, g: Group): Map<LineId, LineId> {
  const out = new Map<LineId, LineId>()
  const add = (id: LineId): void => { while (!out.has(id) && rows.isDead(id)) { const r = meantIn(k, rows, cols, g, id); out.set(id, r); id = g.to.get(r) ?? r } }
  for (const id of g.from.keys()) if (rows.isDead(id)) add(id)
  for (const id of k.meant.keys()) add(id)
  return out
}

/** The rows and records as they show. The same object as long as nothing about it changes. */
export function seatsOf(k: Known, rows: Axis, cols: Axis): Seats {
  if (!k.order?.groups.length && !k.meant.size) return EMPTY
  const order = k.order?.groups ?? [], groups = groupsIn(k, rows, cols)
  if (!groups.length) return EMPTY
  let left = 0, any = false
  const out = groups.map((g) => {
    const dead = deleted(k, rows, cols, g)
    if ([...dead].every(([line, rec]) => (g.from.get(line) ?? line) === rec)) return g
    any = true
    const recs = new Set(dead.values()), to = new Map(g.to), from = new Map(g.from), gone = new Set(recs)
    const homeless = [...dead.keys()].map((l) => g.from.get(l) ?? l).filter((r) => !recs.has(r)).sort((a, b) => rows.rank(g.to.get(a) ?? a) - rows.rank(g.to.get(b) ?? b))
    const free = [...recs].map((r) => g.to.get(r) ?? r).filter((l) => !rows.isDead(l)).sort((a, b) => rows.rank(a) - rows.rank(b))
    homeless.forEach((r, i) => { if (i < free.length) { to.set(r, free[i]); from.set(free[i], r) } else { gone.add(r); left++ } })
    return { c: g.c, to, from, gone }
  })
  return any ? { groups: out, left } : { groups: order, left: 0 }
}
export const groupsIn = (k: Known, rows: Axis, cols: Axis): readonly Group[] => { const order = k.order?.groups ?? []; return k.meant.size ? [...order, ...unsorted(k, order, rows, cols)] : order }
/** Columns in which somebody meant another record than the row's own, and that nobody has sorted now: there each record lies in its own row. */
function unsorted(k: Known, order: readonly Group[], rows: Axis, cols: Axis): Group[] {
  const spans = new Map<string, { lo: number; hi: number; a: LineId; b: LineId }>(), none = new Map<LineId, LineId>(), out: Group[] = []
  for (const [id, s] of k.meant) {
    if (!rows.isDead(id)) continue
    for (const [a, b] of s.recs) { const key = `${a} ${b}`; if (spans.has(key)) continue; const at = cols.span(a, b); if (at) spans.set(key, { lo: at[0], hi: at[1], a, b }) }
    if (spans.size > SPANS) return [] // (nobody has so many lists on one sheet)
  }
  // Cut where any of them begins or ends, so that it does not matter which was heard of first.
  const l = [...spans.values()], cuts = [...new Set(l.flatMap((x) => [x.lo, x.hi + 1]))].sort((x, y) => x - y)
  for (let i = 0; i + 1 < cuts.length; i++) {
    const lo = cuts[i], hi = cuts[i + 1] - 1
    if (!l.some((x) => x.lo <= lo && hi <= x.hi)) continue
    // (the ends themselves, which may be deleted)
    const a = l.filter((x) => x.lo === lo).reduce((p, x) => (cols.rank(x.a) < cols.rank(p) ? x.a : p), cols.at(lo)), b = l.filter((x) => x.hi === hi).reduce((p, x) => (cols.rank(x.b) > cols.rank(p) ? x.b : p), cols.at(hi))
    let g: { c: [LineId, LineId]; to: typeof none; from: typeof none } | null = null
    for (let p = lo; p <= hi; p++) {
      const c = cols.at(p)
      if (groupOf(order, cols, c)) { g = null; continue }
      if (g) g.c[1] = p === hi ? b : c; else out.push(g = { c: [p === lo ? a : c, p === hi ? b : c], to: none, from: none })
    }
  }
  return out
}
const SPANS = 100

const equal = (x: ReadonlyMap<LineId, LineId>, y: ReadonlyMap<LineId, LineId>): boolean => { if (x === y) return true; if (x.size !== y.size) return false; for (const [k, v] of x) if (y.get(k) !== v) return false; return true }
/** does everything lie where it did? */
export const sameSeats = (x: Seats, y: Seats): boolean => x === y || (x.groups.length === y.groups.length && x.groups.every((g, i) => { const h = y.groups[i]; return g === h || (g.c[0] === h.c[0] && g.c[1] === h.c[1] && equal(g.from, h.from) && equal(g.to, h.to) && (g.gone?.size ?? 0) === (h.gone?.size ?? 0) && [...g.gone ?? []].every((r) => h.gone!.has(r))) }))

/** Of rows that were deleted for one and the same record all but the last: these have to come back (see above). */
export function tooMany(k: Known, rows: Axis, cols: Axis): LineRun[] {
  const out = new Set<LineId>()
  for (const g of groupsIn(k, rows, cols)) {
    const by = new Map<LineId, LineId[]>()
    for (const [line, rec] of deleted(k, rows, cols, g)) (by.get(rec) ?? by.set(rec, []).get(rec)!).push(line)
    for (const l of by.values()) if (l.length > 1) for (const id of l.sort((a, b) => { const x = rows.offAt(a)!, y = rows.offAt(b)!; return x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : rows.rank(a) - rows.rank(b)) }).slice(0, -1)) out.add(id)
  }
  return [...out].map((id): LineRun => [id, 1])
}

/** The order after somebody has sorted what they see: what lay in `was[i]` lies in `now[i]`, places both, in the columns c0 to c1. */
export function sorted(k: Known, seats: Seats, rows: Axis, cols: Axis, c0: number, c1: number, was: readonly number[], now: readonly number[], at: Stamp, ends?: readonly [LineId, LineId]): Order {
  interface Part { lo: number; hi: number; c: [LineId, LineId]; g?: Seats['groups'][number]; hit: boolean }
  const parts: Part[] = [], old = seats.groups.flatMap((g) => { const s = cols.span(g.c[0], g.c[1]); return s ? [{ g, lo: s[0], hi: s[1] }] : [] }).sort((a, b) => a.lo - b.lo)
  const id = (p: number): LineId => cols.at(p)
  let next = c0
  for (const { g, lo, hi } of old) {
    const from = Math.max(lo, c0), to = Math.min(hi, c1)
    if (from > to) { parts.push({ lo, hi, c: [...g.c] as [LineId, LineId], g, hit: false }); continue }
    if (lo < from) parts.push({ lo, hi: from - 1, c: [g.c[0], id(from - 1)], g, hit: false })
    if (next < from) parts.push({ lo: next, hi: from - 1, c: [id(next), id(from - 1)], hit: true })
    // (an end that is deleted is kept: it may come back)
    parts.push({ lo: from, hi: to, c: [lo < from ? id(from) : g.c[0], hi > to ? id(to) : g.c[1]], g, hit: true })
    if (hi > to) parts.push({ lo: to + 1, hi, c: [id(to + 1), g.c[1]], g, hit: false })
    next = to + 1
  }
  if (next <= c1) parts.push({ lo: next, hi: c1, c: [id(next), id(c1)], hit: true })
  // (a column at the edge of the list that is deleted belongs to it: when it is back its cells lie with their records)
  const free = (e: LineId): boolean => cols.isDead(e) && !groupOf(seats.groups, cols, e)
  for (const p of parts) if (p.hit && ends) {
    if (p.lo === c0 && free(ends[0]) && cols.rank(ends[0]) < cols.rank(p.c[0])) p.c[0] = ends[0]
    if (p.hi === c1 && free(ends[1]) && cols.rank(ends[1]) > cols.rank(p.c[1])) p.c[1] = ends[1]
  }
  const lost = seats.groups.filter((g) => !cols.span(g.c[0], g.c[1])) // (columns that are all deleted: as they were)
  const from = (p: Part): Map<LineId, LineId> => {
    const out = new Map<LineId, LineId>(), g = p.g
    if (g) {
      for (const [line, rec] of g.from) out.set(line, rec)
      for (const [line, rec] of deleted(k, rows, cols, { ...g, c: p.c })) if (g.gone?.has(rec)) out.set(line, rec)
    }
    if (p.hit) { const shows = was.map((x) => { const l = rows.at(x); return out.get(l) ?? l }); now.forEach((x, i) => { out.set(rows.at(x), shows[i]) }) }
    for (const [line, rec] of out) if (line === rec) out.delete(line)
    return out
  }
  const all = [...parts.sort((a, b) => a.lo - b.lo).map((p) => ({ c: p.c as readonly [LineId, LineId], from: from(p), hi: p.hi, lo: p.lo })), ...lost.map((g) => ({ c: g.c, from: new Map(g.from), hi: -2, lo: -2 }))]
  const groups: Array<{ c: readonly [LineId, LineId]; from: Map<LineId, LineId>; hi: number; lo: number }> = []
  for (const g of all) {
    const p = groups[groups.length - 1]
    if (!g.from.size) continue
    if (p && p.hi + 1 === g.lo && p.from.size === g.from.size && [...g.from].every(([l, r]) => p.from.get(l) === r)) { p.c = [p.c[0], g.c[1]]; p.hi = g.hi } else groups.push(g)
  }
  return { at, groups: groups.map((g) => ({ c: g.c, from: g.from, to: new Map([...g.from].map(([l, r]) => [r, l])) })) }
}

// --- as text ----------------------------------------------------------------------------------
// The rows of a group in order, as runs; and beside them their records: a number or a name, or a run of them.

/** [from column, to column, rows, records] */
export type GroupJSON = [LineId, LineId, LineRun[], Array<LineId | LineRun>]
export type OrderJSON = [number, string, GroupJSON[]]
export type MeantJSON = Array<[LineId, number, string, Array<[LineId, LineId, LineId]>]>
/** how many records one sheet's order may have */
const MOST = 1_100_000

const before = (a: LineId, b: LineId): number => { const [s, i] = splitId(a), [t, j] = splitId(b); return s === t ? i - j : s < t ? -1 : 1 }
function runs(l: readonly LineId[]): LineRun[] {
  const out: LineRun[] = []
  for (const id of l) { const p = out[out.length - 1]; if (p) { const [s, i] = splitId(p[0]), [t, k] = splitId(id); if (s === t && i + p[1] === k) { p[1]++; continue } } out.push([id, 1]) }
  return out
}
const each = (l: ReadonlyArray<LineId | LineRun>): LineId[] => l.flatMap((e) => { if (!Array.isArray(e)) return [e as LineId]; const [s, k] = splitId(e[0]); return Array.from({ length: e[1] }, (_, i) => lineId(s, k + i)) })
export const orderJSON = (o: Order): OrderJSON => [o.at[0], o.at[1], o.groups.map((g): GroupJSON => {
  const rows = [...g.from.keys()].sort(before)
  return [g.c[0], g.c[1], runs(rows), runs(rows.map((r) => g.from.get(r)!)).map((r) => (r[1] === 1 ? r[0] : r))]
})]
export const meantJSON = (m: ReadonlyMap<LineId, Said>): MeantJSON => [...m].sort(([a], [b]) => before(a, b)).map(([id, s]) => [id, s.at[0], s.at[1], s.recs.map((r) => [...r] as [LineId, LineId, LineId])])

const isRun = (r: unknown): r is LineRun => Array.isArray(r) && r.length === 2 && isLineId(r[0]) && Number.isSafeInteger(r[1]) && (r[1] as number) > 0 && (r[1] as number) <= MOST
/** the groups of an edit or a file, or null: every record has one row and every row one record, or it is nothing */
export function readGroups(v: unknown): Group[] | null {
  if (!Array.isArray(v) || v.length > 200) return null
  const out: Group[] = []
  let all = 0
  for (const g of v as unknown[]) {
    if (!Array.isArray(g) || g.length !== 4 || !isLineId(g[0]) || !isLineId(g[1]) || !Array.isArray(g[2]) || !Array.isArray(g[3])) return null
    const [a, b, l, r] = g as [LineId, LineId, unknown[], unknown[]]
    if (l.length > MOST || r.length > MOST || !l.every(isRun) || !r.every((x) => isRun(x) || isLineId(x))) return null
    let n = 0, m = 0
    for (const x of l) n += x[1]
    for (const x of r) m += isRun(x) ? x[1] : 1
    if (n !== m || !n || (all += n) > MOST) return null
    const rows = each(l), recs = each(r as Array<LineId | LineRun>), from = new Map(rows.map((x, i) => [x, recs[i]])), to = new Map(recs.map((x, i) => [x, rows[i]]))
    if (from.size !== n || to.size !== n || recs.some((x) => !from.has(x))) return null
    out.push({ c: [a, b], from, to })
  }
  return out
}
export function readMeant(v: unknown): Map<LineId, Said> | null {
  if (!Array.isArray(v) || v.length > 200_000) return null
  const out = new Map<LineId, Said>()
  let all = 0
  for (const e of v as unknown[]) {
    if (!Array.isArray(e) || !isLineId(e[0]) || !Number.isSafeInteger(e[1]) || (e[1] as number) < 0 || typeof e[2] !== 'string' || !isRecs(e[3]) || (all += e[3].length) > 400_000) return null
    out.set(e[0], { at: [e[1] as number, e[2]], recs: e[3] })
  }
  return out
}
export const isRecs = (v: unknown): v is Array<[LineId, LineId, LineId]> => Array.isArray(v) && v.length <= 200 && v.every((r) => Array.isArray(r) && r.length === 3 && r.every(isLineId))
export function readOrder(v: unknown): Order | null {
  if (!Array.isArray(v) || v.length !== 3 || !Number.isSafeInteger(v[0]) || (v[0] as number) < 0 || typeof v[1] !== 'string') return null
  const groups = readGroups(v[2])
  return groups && { at: [v[0] as number, v[1]], groups }
}
