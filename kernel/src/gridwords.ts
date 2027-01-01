// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// TWO PEOPLE IN ONE TABLE that travels as one value: what this person wrote in it, by cell. No DOM. (The rules, and which file
// does what: ownwords.ts.)
//
// In this file, from the top: `nameGrid` and what it needs, which find what each row and column of a table was called before;
// `mergeGrid`, a table changed in two places; `GridWatch`, the table as one of the values that are looked after.
//
// A table's rows and columns have no names in the document. They get them beside the value's stamp (sync/crdt.ts SetOp.nm), so
// that a cell is the same cell for everybody, whatever was put in, taken out or moved around it. A table nobody named (never
// written, put back by undo, or written by a copy on an older version) has its places for names; what it is to one with names
// is then found by what the lines say (`pair`).
import { fitting, mark, mayGuess, Mine, stamp, told, wentAlong, type Asks, type Clash, type Gone, type PlaceNow, type Watch } from './ownwords.ts'
import { holds } from './wordsin.ts'
import type { Reg } from './sync/crdt.ts'

export type Grid = readonly (readonly string[])[]
export interface Names { r: string[]; c: string[] }
/** A row or a column this person put in, or took out. */
interface Line { r: Reg; tried?: number }
interface Cell {
  v: string
  /** since when it says that */
  at: Reg
  own?: Mine
  /** mine, and replaced by somebody who had seen it: mine again when it is back (they took theirs back) */
  lent?: Mine
  /** marks of what stood here before, whoever wrote it, if whoever replaced it had seen it: that it is over is settled */
  past?: Set<string>
}
interface Row { id: string; cells: Cell[]; own?: Line }
interface Col { id: string; own?: Line }
/** One I took out: what its cells said, and had said before I wrote in them. */
interface Out { id: string; was: Map<string, Set<string>>; own: Line }

const J = JSON.stringify
const before = (c: Cell): Set<string> => { const p = new Set(c.past); p.delete(mark(c.v)); p.add(mark(c.v)); if (p.size > 24) p.delete(p.values().next().value!); return p }
const wide = (g: Grid): number => g[0]?.length ?? 0
const places = (n: number): string[] => Array.from({ length: n }, (_, i) => String(i))
const column = (g: Grid, k: number): string[] => g.map((r) => r[k])

/** Names as they travel: one text for the rows, one for the columns. */
export const packNames = (n: Names): string[] => [n.r.join(' '), n.c.join(' ')]
/** …and read again: none, or none that fit this table, and its places are its names. */
export function namesOf(grid: Grid, nm: string[] | undefined): Names & { given: boolean } {
  const [r, c] = (nm ?? []).map((x) => (x ? x.split(' ') : []))
  const fits = (l: string[] | undefined, n: number): boolean => l?.length === n && new Set(l).size === n
  return fits(r, grid.length) && fits(c, wide(grid)) ? { r, c, given: true } : { r: places(grid.length), c: places(wide(grid)), given: false }
}

/** How much two lines look alike: above 0 they may be the same. */
function alike(a: readonly string[], b: readonly string[]): number {
  let n = 0
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i], y = b[i]
    if (x === undefined || y === undefined) n -= 1
    else if (x === y) n += y ? 4 : 0.25
    else if (x && y && (y.includes(x) || x.includes(y))) n += 2
    else n -= x && y ? 3 : 0.25
  }
  return n
}
type Pair = [number, number]
/** Pair a[i..x) with b[j..y); -1 for a line only one side has. */
function lay(a: Grid, b: Grid, i0: number, x: number, j0: number, y: number, out: Pair[]): void {
  const n = x - i0, m = y - j0
  if (n * m > 40_000) { // nothing in it is the same on both sides: by place
    for (let i = 0; i < Math.max(n, m); i++) {
      if (i < n && i < m && alike(a[i0 + i], b[j0 + i]) > 0) out.push([i0 + i, j0 + i])
      else { if (i < n) out.push([i0 + i, -1]); if (i < m) out.push([-1, j0 + i]) }
    }
    return
  }
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1))
  // a line that looks like nothing is still the same line when nothing else is there for it: a little for staying on the
  // diagonal of two equal sizes
  const like = Array.from({ length: n }, (_, i) => Array.from({ length: m }, (_, j) => alike(a[i0 + i], b[j0 + j]) + (n === m && i === j ? 0.6 : 0)))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], like[i][j] > 0 ? best[i + 1][j + 1] + like[i][j] : 0)
  let i = 0, j = 0
  while (i < n || j < m) {
    if (i < n && j < m && like[i][j] > 0 && best[i][j] === best[i + 1][j + 1] + like[i][j]) out.push([i0 + i++, j0 + j++])
    else if (i < n && (j >= m || best[i][j] === best[i + 1][j])) out.push([i0 + i++, -1])
    else out.push([-1, j0 + j++])
  }
}
/** The same for all lines: what is equal at both ends first. */
export function pair(a: Grid, b: Grid): Pair[] {
  const n = a.length, m = b.length, s = a.map((r) => J(r)), t = b.map((r) => J(r)), out: Pair[] = []
  let head = 0, tail = 0
  while (head < n && head < m && s[head] === t[head]) out.push([head, head++])
  while (tail < n - head && tail < m - head && s[n - 1 - tail] === t[m - 1 - tail]) tail++
  const N = n - tail, M = m - tail
  if (N - head === 1 && M - head === 1) out.push([head, head]); else lay(a, b, head, N, head, M, out)
  for (let k = tail; k > 0; k--) out.push([n - k, m - k])
  // between two lines that are there on both sides, as many left over here as there: those, whatever they say now
  for (let i = 0; i < out.length; i++) {
    let j = i
    while (j < out.length && (out[j][0] < 0 || out[j][1] < 0)) j++
    const gap = out.slice(i, j), x = gap.filter((p) => p[1] < 0), y = gap.filter((p) => p[0] < 0)
    if (x.length && x.length === y.length) { out.splice(i, j - i, ...x.map((p, k): Pair => [p[0], y[k][1]])); j = i + x.length }
    i = j
  }
  return out
}

/** Which line of `b` is which of `a`: one that says something and says it once on each side is the same wherever it stands now;
 *  the others by what they say, in their order. */
function match(a: Grid, b: Grid): Pair[] {
  const once = (g: Grid): Map<string, number> => { const m = new Map<string, number>(); g.forEach((r, i) => { if (r.some(Boolean)) { const k = J(r); m.set(k, m.has(k) ? -1 : i) } }); return m }
  const p = once(a), q = once(b), out: Pair[] = [], x = new Set<number>(), y = new Set<number>()
  for (const [k, i] of p) { const j = q.get(k) ?? -1; if (i >= 0 && j >= 0) { out.push([i, j]); x.add(i); y.add(j) } }
  // the rest between those, if they stand in the same order on both sides; else all of it at once
  const fixed = [...out].sort((p, q) => p[0] - q[0]), still = fixed.every(([, j], n) => !n || j > fixed[n - 1][1])
  let i = 0, j = 0
  for (const [X, Y] of [...(still ? fixed : []), [a.length, b.length] as Pair]) {
    const from = (n: number, end: number, had: Set<number>): number[] => Array.from({ length: end - n }, (_, k) => n + k).filter((k) => !had.has(k))
    const i0 = from(i, X, x), j0 = from(j, Y, y)
    for (const [p, q] of pair(i0.map((k) => a[k]), j0.map((k) => b[k]))) out.push([p < 0 ? -1 : i0[p], q < 0 ? -1 : j0[q]])
    i = X + 1; j = Y + 1
  }
  return out
}

/** The columns of two tables, over the rows that are in both: a row is the one it shares most texts with, in whatever column;
 *  no such, and the first rows of each. */
function columnsOf(a: Grid, b: Grid): [string[][], string[][]] {
  const where = new Map<string, number[]>(), best = (l: Map<number, number>): number => { const [x, y] = [...l].sort((p, q) => q[1] - p[1]); return x && x[1] !== y?.[1] ? x[0] : -1 }
  b.forEach((r, j) => { for (const v of new Set(r)) if (v) where.set(v, [...(where.get(v) ?? []).slice(0, 4), j]) })
  const from = new Map<number, Map<number, number>>(), to = a.map((r, i) => {
    const n = new Map<number, number>()
    for (const v of new Set(r)) { const at = v ? where.get(v) ?? [] : []; if (at.length < 5) for (const j of at) { n.set(j, (n.get(j) ?? 0) + 1); from.set(j, (from.get(j) ?? new Map<number, number>()).set(i, n.get(j)!)) } }
    return best(n)
  })
  let rows = to.flatMap((j, i): Pair[] => (j >= 0 && best(from.get(j)!) === i ? [[i, j]] : [])).slice(0, 80)
  if (!rows.length) rows = Array.from({ length: Math.min(a.length, b.length, 80) }, (_, i): Pair => [i, i])
  return [places(wide(a)).map((_, k) => rows.map(([i]) => a[i][k])), places(wide(b)).map((_, k) => rows.map(([, j]) => b[j][k]))]
}

/** What the lines of the tables that stood here were called: undo puts back what stood here once. `id`: of the table. */
export const memory = { stood: new Map<string, string[]>() } // (a page has one; a rig with several people in it gives each their own)
const keyOf = (id: string, g: Grid): string => `${id} ${mark(J(g))}`
function remember(id: string, g: Grid, nm: string[]): void {
  if (!id) return
  const k = keyOf(id, g), { stood } = memory
  stood.delete(k); stood.set(k, nm)
  if (stood.size > 500) stood.delete(stood.keys().next().value!)
}
const recall = (id: string, g: Grid): string[] | undefined => (id ? memory.stood.get(keyOf(id, g)) : undefined)

/** One line, some of it written on since: its first text is the same, or that with whole words more, and
 *  no other text is another: written on at its end, a letter is enough. */
const nearly = (a: readonly string[], b: readonly string[]): boolean =>
  {
  const both = a.flatMap((v, i) => (v && b[i] ? [[v, b[i]]] : [])), [x, y] = both[0] ?? ['', '']
  return a.length === b.length && (holds(x, y) || holds(y, x)) && both.every(([v, w]) => v.startsWith(w) || w.startsWith(v) || holds(v, w) || holds(w, v)) && alike(a, b) > 0
}

const fresh = (): string => `${Math.random().toString(36).slice(2, 7)}x`
/** What the lines of `b` are called, from `a` and its names, by one step of one person: the same line, one that moved, one
 *  that was taken out before and is back, or a new one. `was`, `is`: all that each says, where `a` and `b` are a part of it. */
function nameLines(a: Grid, names: readonly string[], b: Grid, gone: Gone[], what: string, was: Grid = a, is: Grid = b): string[] {
  const out = Array<string>(b.length).fill(''), left = new Map<string, string[]>(), s = is.map((r) => J(r))
  for (const [i, j] of match(a, b)) if (i >= 0) { if (j >= 0) out[j] = names[i]; else { const k = J(was[i]); left.set(k, [...(left.get(k) ?? []), names[i]]) } }
  s.forEach((k, j) => { if (!out[j]) out[j] = left.get(k)?.shift() ?? '' })
  s.forEach((k, j) => {
    if (out[j]) return
    // as it was when it went, or nearly: somebody may have written in it since (test-spaces-remote-text.ts)
    const back = (ok: (is: string) => boolean): number => { for (let i = gone.length - 1; i >= 0; i--) if (gone[i].is[0] === what && !out.includes(gone[i].name) && ok(gone[i].is.slice(1))) return i; return -1 }
    let at = back((is) => is === k)
    if (at < 0 && is[j].some(Boolean)) at = back((k) => nearly(JSON.parse(k) as string[], is[j]))
    out[j] = at >= 0 ? gone.splice(at, 1)[0].name : fresh()
  })
  for (const [k, l] of left) for (const name of l) gone.push({ name, is: what + k })
  if (gone.length > 600) gone.splice(0, gone.length - 600)
  return out
}
/** Its columns as rows. */
const turned = (g: Grid): string[][] => places(wide(g)).map((_, k) => column(g, k))
/** What each column says, empty cells aside: rows come and go. */
const texts = (g: Grid): string[][] => places(wide(g)).map((_, k) => column(g, k).filter(Boolean))
/** What rows and columns of a table are called after a step of this person's. */
export function nameGrid(before: Grid, had: string[] | undefined, after: Grid, gone: Gone[], id = ''): string[] {
  const n = namesOf(before, had), w = wide(before), W = wide(after)
  let c = n.c, was = before
  if (w !== W || (before.length === after.length && w > 1 && movedColumns(before, after))) {
    const [x, y] = columnsOf(before, after)
    c = nameLines(x, n.c, y, gone, 'c', texts(before), texts(after))
    // the rows as they would be with these columns
    was = before.map((r) => c.map((id) => { const k = n.c.indexOf(id); return k < 0 ? '' : r[k] }))
  }
  // a table that was here before, whole, by an undo of several steps: its lines are called what they were called then, unless
  // every line is there just as it is
  const known = new Set([...n.r.map((x) => `r${x}`), ...n.c.map((x) => `c${x}`), ...gone.map((g) => g.is[0] + g.name)]), old = recall(id, after)
  const plain = (a: Grid, b: Grid): boolean => { const l = new Set(a.map((r) => J(r))); return b.every((r) => l.has(J(r))) }
  const out = old && !(had && (w === W ? plain(before, after) : before.length === after.length && plain(turned(before), turned(after)))) && old.every((l, i) => l.split(' ').every((x) => known.has('rc'[i] + x)))
    ? old : packNames({ r: nameLines(was, n.r, after, gone, 'r'), c })
  remember(id, before, packNames(n)); remember(id, after, out)
  return out
}
/**
 * Two changes made to one table `base`, by two people: `mine` with theirs in it. A cell both changed is `both`'s to say. A row
 * or a column they took out is out; a new one of theirs stands behind the one it follows there. Null: mine takes out a row or
 * a column that they have written in.
 */
export function mergeGrid(base: Grid, theirs: Grid, mine: Grid, both: (base: string, theirs: string, mine: string) => string, id = ''): string[][] | null {
  const had = recall(id, base), b = namesOf(base, had), t = namesOf(theirs, recall(id, theirs) ?? nameGrid(base, had, theirs, []))
  // a line that both put in, and says the same or nearly, is one line: I take a deletion back, and it was back already
  const isNew = (what: string, l: string[], known: string[], line: (i: number) => string[]): Gone[] =>
    l.flatMap((name, i) => (known.includes(name) || !line(i).some(Boolean) ? [] : [{ name, is: what + J(line(i)) }]))
  const m = namesOf(mine, recall(id, mine) ?? nameGrid(base, had, mine, [...isNew('r', t.r, b.r, (i) => b.c.map((c) => theirs[i][t.c.indexOf(c)] ?? '')), ...isNew('c', t.c, b.c, (k) => texts(theirs)[k])]))
  const order = (b: string[], t: string[], m: string[]): string[] => {
    const known = m.filter((x) => b.includes(x)), moved = known.join() !== b.filter((x) => m.includes(x)).join()
    const out = (moved ? m : [...m].sort((x, y) => { const i = t.indexOf(x), j = t.indexOf(y); return i < 0 || j < 0 ? 0 : i - j })).filter((x) => t.includes(x) || !b.includes(x))
    t.forEach((x, i) => { if (!b.includes(x) && !out.includes(x)) out.splice(i ? out.indexOf(t[i - 1]) + 1 : 0, 0, x) })
    return out
  }
  const at = (g: Grid, n: Names): ((r: string, c: string) => string | undefined) => { const r = new Map(n.r.map((x, i) => [x, i])), c = new Map(n.c.map((x, i) => [x, i])); return (x, y) => g[r.get(x) ?? -1]?.[c.get(y) ?? -1] }
  const [B, T, M] = [at(base, b), at(theirs, t), at(mine, m)], cols = order(b.c, t.c, m.c)
  const wrote = (r: string, c: string): boolean => { const y = T(r, c); return !!y && y !== (B(r, c) ?? '') }
  if (b.r.some((r) => !m.r.includes(r) && t.c.some((c) => wrote(r, c))) || b.c.some((c) => !m.c.includes(c) && t.r.some((r) => wrote(r, c)))) return null
  const rows = order(b.r, t.r, m.r), out = rows.map((r) => cols.map((c) => {
    const x = B(r, c), y = T(r, c), z = M(r, c)
    return y === undefined || y === x ? z ?? y ?? '' : z === undefined || z === y ? y : both(x ?? '', y, z)
  }))
  remember(id, out, packNames({ r: rows, c: cols }))
  return out
}
/** Are the same columns there in another order? */
function movedColumns(a: Grid, b: Grid): boolean {
  const x = places(wide(a)).map((_, k) => J(column(a, k))), y = places(wide(b)).map((_, k) => J(column(b, k)))
  return x.some((c, i) => c !== y[i]) && [...x].sort().join() === [...y].sort().join()
}

export class GridWatch implements Watch {
  private rows: Row[]
  private cols: Col[]
  private out: Out[] = []
  /** as many rows and columns as the app takes */
  private readonly most: readonly [number, number]
  private readonly id: string
  private readonly read: (value: unknown) => Grid
  private readonly typed = new Set<string>()
  /** cells with words of mine whose row or column somebody took out who had seen them: mine again when it is back */
  private went = new Map<string, Cell>()
  constructor(grid: Grid, r: Reg, nm?: string[], { most = [Infinity, Infinity], id = '', read = (v) => v as Grid }: { most?: readonly [number, number]; id?: string; /** the table in a stored value: the same wherever one is read */ read?: (value: unknown) => Grid } = {}) { this.most = most; this.id = id; this.read = read; const n = namesOf(grid, nm); this.rows = grid.map((x, i) => ({ id: n.r[i], cells: x.map((v) => ({ v, at: r })) })); this.cols = n.c.map((id) => ({ id })); this.stands() }
  private stands(): void { remember(this.id, this.grid, packNames({ r: this.rows.map((r) => r.id), c: this.cols.map((c) => c.id) })) }
  get grid(): string[][] { return this.rows.map((r) => r.cells.map((c) => c.v)) }
  get idle(): boolean { return !this.out.length && !this.cols.some((c) => c.own) && !this.rows.some((r) => r.own || r.cells.some((c) => c.own)) }
  names(value: unknown): string[] | undefined { return J(this.read(value)) === J(this.grid) ? packNames({ r: this.rows.map((r) => r.id), c: this.cols.map((c) => c.id) }) : undefined }

  local(value: unknown, r: Reg, nm?: string[], undo = false): void {
    const grid = this.read(value)
    const n = this.fit(grid, nm), rows = new Map(this.rows.map((x) => [x.id, x])), at = new Map(this.cols.map((c, k) => [c.id, k]))
    for (const x of this.rows) if (!n.r.includes(x.id)) this.take(x.id, x.cells.map((c, k) => [this.cols[k].id, c]), r)
    this.cols.forEach((c, k) => { if (!n.c.includes(c.id)) this.take(`|${c.id}`, this.rows.map((x) => [x.id, x.cells[k]]), r) })
    const back = new Map(this.out.map((o) => [o.id, o]))
    this.out = this.out.filter((o) => !(o.id[0] === '|' ? n.c.includes(o.id.slice(1)) : n.r.includes(o.id)))
    this.rows = grid.map((row, i) => {
      const old = rows.get(n.r[i])
      return { id: n.r[i], cells: row.map((v, k) => {
        const c = old?.cells[at.get(n.c[k]) ?? -1]
        if (c?.v === v) return c
        // (a row or a column that is back: what stood in it is not what I type now)
        const own = Mine.next(c?.own, c?.v ?? '', v, r, c?.past ?? back.get(n.r[i])?.was.get(n.c[k]) ?? back.get(`|${n.c[k]}`)?.was.get(n.r[i]), this.typed, `${n.r[i]} ${n.c[k]}`, undo, c?.at)
        return { v, at: r, ...((c || v) && { own }), ...(c && { past: before(c) }) }
      }), ...(old ? old.own && { own: old.own } : { own: { r } }) }
    })
    this.cols = n.c.map((id) => { const k = at.get(id); return k === undefined ? { id, own: { r } } : this.cols[k] })
    this.stands()
  }
  private take(id: string, cells: Array<[string, Cell]>, r: Reg): void {
    if (!cells.some(([, c]) => c.v)) return
    this.out.push({ id, was: new Map(cells.map(([k, c]) => [k, new Set([mark(c.v), ...(c.past ?? []), ...(c.own?.was ?? [])])])), own: { r } })
    if (this.out.length > 200) this.out.shift()
  }
  /** The names of a table that came. One nobody named: ours are given its names, line by line. */
  private fit(grid: Grid, nm?: string[]): Names {
    const n = namesOf(grid, nm)
    if (n.given || J(grid) === J(this.grid) && !nm && this.rows.every((r, i) => r.id === n.r[i])) return n
    const mine = this.grid, [x, y] = columnsOf(mine, grid)
    const name = (l: Array<{ id: string }>, a: Grid, b: Grid, ids: string[]): void => { const to = new Map(match(a, b).filter(([i, j]) => i >= 0 && j >= 0)); l.forEach((x, i) => { const j = to.get(i); x.id = j === undefined ? fresh() : ids[j] }) }
    const from = this.cols.map((c) => ({ ...c }))
    name(from, x, y, n.c)
    const was = mine.map((r) => n.c.map((id) => { const k = from.findIndex((c) => c.id === id); return k < 0 ? '' : r[k] }))
    this.rows = this.rows.map((r) => ({ ...r }))
    name(this.rows, was, grid, n.r)
    this.cols = from; this.out = []
    return n
  }

  mine(knew: Asks): Mine[] { return this.rows.flatMap((x) => x.cells.flatMap((c) => (c.own?.risk(knew) && !c.own.seen(knew) ? [c.own] : []))) }
  meet(value: unknown, r: Reg, knew: Asks, nm?: string[]): { value?: Grid; clash: Clash[] } {
    const grid = this.read(value), n = this.fit(grid, nm), clash: Clash[] = []
    // one that is mine alone stays, or stays out, unless they had seen it, or it was so once on a guess
    const stays = (l: Line | undefined): boolean => { if (!l) return false; const k = knew(l.r, true); if (k || (k !== false && !mayGuess(k, l.tried))) return false; if (k !== false) l.tried = (l.tried ?? 0) + 1; return true }
    const lines = <T extends { id: string; own?: Line }>(mine: T[], theirs: string[], make: (id: string) => T, off: (id: string) => boolean): { list: T[]; lost: T[] } => {
      const at = new Map(mine.map((x) => [x.id, x])), list = theirs.filter((id) => at.has(id) || !off(id)).map((id) => at.get(id) ?? make(id)), lost: T[] = [], there = new Set(theirs)
      mine.forEach((x, i) => {
        if (there.has(x.id)) return
        if (!stays(x.own)) { lost.push(x); return }
        let to = 0
        for (let j = i - 1; j >= 0; j--) { const p = list.findIndex((y) => y.id === mine[j].id); if (p >= 0) { to = p + 1; break } }
        list.splice(i === mine.length - 1 ? Math.max(to, list.length) : to, 0, x)
      })
      return { list, lost }
    }
    const tr = new Map(n.r.map((id, i) => [id, i])), tc = new Map(n.c.map((id, k) => [id, k])), mc = new Map(this.cols.map((c, k) => [c.id, k]))
    // one I took out and they had not heard of: still out, if they have written nothing in it
    const off = (id: string, cells: () => Array<[string, string]>): boolean => {
      const o = this.out.find((x) => x.id === id)
      if (!o) return false
      if (cells().every(([k, v]) => o.was.get(k)?.has(mark(v)) ?? !v) && stays(o.own)) return true
      this.out = this.out.filter((x) => x !== o)
      return false
    }
    const cols = lines(this.cols, n.c, (id) => ({ id }), (id) => off(`|${id}`, () => n.r.map((r, i) => [r, grid[i][tc.get(id)!]])))
    const rows = lines(this.rows, n.r, (id) => ({ id, cells: [] as Cell[] }), (id) => off(id, () => n.c.map((c, k) => [c, grid[tr.get(id)!][k]])))
    // more than the app takes: what is mine alone gives way, from the end, and I am told
    const fit = <T extends { id: string }>(x: { list: T[]; lost: T[] }, there: Map<string, number>, most: number): void => { for (let i = x.list.length - 1; i >= 0 && x.list.length > most; i--) if (!there.has(x.list[i].id)) x.lost.push(...x.list.splice(i, 1)) }
    fit(rows, tr, this.most[0]); fit(cols, tc, this.most[1])
    // a row or a column they took out, with words of mine in it that they had not seen
    const words = (name: string, l: Cell[], ids: string[]): void => { const w = l.flatMap((c) => (c?.own?.risk(knew) && !c.own.seen(knew) ? [c.own] : [])); if (w.length) clash.push({ ...told(name, w.find((m) => m.other) ?? w[0], null, w.map((m) => m.v).join(' · ')), line: l.flatMap((c, n): Array<[string, string]> => (c?.v ? [[ids[n], c.v]] : [])) }) }
    for (const x of rows.lost) words(`${x.id} `, x.cells, this.cols.map((c) => c.id))
    for (const c of cols.lost) words(` ${c.id}`, rows.list.map((r) => r.cells[mc.get(c.id)!]), rows.list.map((r) => r.id))
    const keep = (row: string, col: string, c: Cell | undefined): void => { if (c?.own?.words && c.own.seen(knew)) { this.went.set(`${row} ${col}`, c); if (this.went.size > 500) this.went.delete(this.went.keys().next().value!) } }
    for (const x of rows.lost) x.cells.forEach((c, k) => keep(x.id, this.cols[k].id, c))
    for (const c of cols.lost) for (const x of rows.list) keep(x.id, c.id, x.cells[mc.get(c.id)!])
    const next = rows.list.map((x): Row => {
      const j = tr.get(x.id)
      return { ...x, cells: cols.list.map((col): Cell => {
        const c = x.cells[mc.get(col.id) ?? -1], t = j === undefined ? undefined : grid[j][tc.get(col.id) ?? -1]
        if (t === undefined) return c ?? { v: '', at: r }
        if (!c) {
          const key = `${x.id} ${col.id}`, was = this.went.get(key)
          this.went.delete(key)
          return was?.v === t ? { ...was, at: r } : { v: t, at: r }
        }
        if (c.v === t) { c.own?.alike(r, knew); return c }
        const what = c.own?.judge(t, knew) ?? 'theirs'
        if (what === 'mine') return c
        if (what === 'clash') clash.push(told(`${x.id} ${col.id}`, c.own!, t))
        if (!c.own && wentAlong(c.lent, c.v, t, knew(c.at))) { clash.push(told(`${x.id} ${col.id}`, c.lent!, t)); c.lent = undefined }
        const lent = c.lent ?? (what === 'theirs' && c.own?.words ? c.own : undefined), past = knew(c.at) ? before(c) : c.past
        return lent && lent.v === t ? { v: t, at: r, own: lent, past } : { v: t, at: r, lent, past }
      }) }
    })
    if (!next.length || !cols.list.length) { this.rows = grid.map((x, i) => ({ id: n.r[i], cells: x.map((v) => ({ v, at: r })) })); this.cols = n.c.map((id) => ({ id })); return { clash } }
    this.rows = next; this.cols = cols.list
    this.stands()
    const all = this.grid
    if (J(all) === J(grid)) return { clash }
    return { value: all, clash }
  }

  place(part: string): PlaceNow {
    const [r, c] = part.split(' '), row = this.rows.find((x) => x.id === r), k = this.cols.findIndex((x) => x.id === c)
    if (!r || !c) { // a line that went: it may be back
      const l = r ? row?.cells : k < 0 ? undefined : this.rows.map((x) => x.cells[k])
      return { says: l?.map((x) => x.v).filter(Boolean).join(' · '), own: false }
    }
    const cell = row?.cells[k]
    return { says: cell && (cell.v || null), own: !!cell?.own && !cell.own.slip }
  }
  mend(lost: readonly Clash[]): Grid {
    const g = this.grid
    /** the texts of a line that is gone, in one that is there or a new one: each where it stood, else in the first empty cell */
    const fill = (at: Array<string>, l: NonNullable<Clash['line']>, ids: string[]): string[] => {
      const rest: string[] = []
      for (const [id, v] of l) { const n = ids.indexOf(id); if (n < 0) rest.push(v); else if (!holds(v, at[n])) at[n] = at[n] ? `${at[n]} ${v}` : v }
      for (const v of rest) { const n = at.indexOf(''); if (n >= 0) at[n] = v; else at[at.length - 1] += ` ${v}` }
      return at
    }
    for (const { part, mine, line } of lost) {
      const [r, c] = part.split(' '), i = this.rows.findIndex((x) => x.id === r), k = this.cols.findIndex((x) => x.id === c)
      if (i >= 0 && k >= 0) g[i][k] = mine
      // a row or a column that is gone comes as a new one, at the end
      else if (line && r && !c) { const row = fill(i < 0 ? g[0].map(() => '') : g[i], line, this.cols.map((x) => x.id)); if (i < 0) g.push(row) } else if (line && c && !r) {
        const col = fill(this.rows.map((_, n) => (k < 0 ? '' : g[n][k])), line, this.rows.map((x) => x.id))
        this.rows.forEach((_, n) => { if (k < 0) g[n].push(col[n]); else g[n][k] = col[n] })
      }
    }
    return g
  }

  save(slips = true, most = Infinity): unknown {
    const cells = this.rows.flatMap((r, i) => r.cells.flatMap((c, k) => (c.own && (slips || !c.own.slip) ? [[i, k, c.own] as const] : [])))
    const note = (room: number): unknown[] => {
      // each stamp once, and its number (from 1) where it stands: many cells have the same
      const at = new Map<string, number>(), all: unknown[] = [], short = (x: unknown): unknown => { if (!Array.isArray(x) || typeof x[0] !== 'number' || typeof x[1] !== 'string') return x; const k = J(x); if (!at.has(k)) { all.push(x); at.set(k, all.length) } return at.get(k) }
      const own = (l: Array<{ own?: Line }>): unknown[] => l.flatMap((x, i) => (x.own ? [[i, short(x.own.r)]] : []))
      const lines = [own(this.rows), own(this.cols), this.out.slice(-20).map((o) => [o.id, [...o.was].map(([k, w]) => [k, [...w].slice(0, 6)]), short(o.own.r)])]
      return [fitting(cells, room, ([, , m]) => m, ([i, k, m]) => [i, k, ...m.save().map(short)]), ...lines, all]
    }
    let out = note(most)
    // (the lines and the stamps want room as well: as much less for the cells as the whole is too large)
    for (let n = J(out).length, k = 0; n > most && k < 12; k++) { out = note(Math.floor(J(out[0]).length * Math.max(0, most - 50) / n)); n = J(out).length }
    return out
  }
  /** (the names are those this was made with) */
  load(_: Grid, saved: unknown, other = false): boolean {
    const [cells, rows, cols, out, all = []] = (Array.isArray(saved) ? saved : []).map((x) => (Array.isArray(x) ? x.filter(Array.isArray) : [])) as unknown[][][]
    const long = (l: unknown[], ...at: number[]): unknown[] => l.map((x, i) => (at.includes(i) && typeof x === 'number' ? all[x - 1] : x))
    const num = Number.isSafeInteger
    for (const s of cells ?? []) { const c = !num(s[0]) || !num(s[1]) ? undefined : this.rows[s[0] as number]?.cells[s[1] as number], m = c && Mine.load(c.v, long(s.slice(2), 3, 7, 8, 9), other); if (m) { c.own = m; if (!m.other) this.typed.add(`${this.rows[s[0] as number].id} ${this.cols[s[1] as number]?.id} ${mark(m.v)}`) } }
    const own = (l: Array<{ own?: Line }>, from: unknown[][] = []): void => { for (const s of from) { const x = num(s[0]) ? l[s[0] as number] : undefined, at = stamp(long(s, 1)[1]); if (x && at) x.own = { r: at } } }
    own(this.rows, rows); own(this.cols, cols)
    for (const [id, was, r] of out ?? []) {
      const at = stamp(typeof r === 'number' ? all[r - 1] : r)
      if (at && typeof id === 'string' && Array.isArray(was) && was.every((w) => Array.isArray(w) && typeof w[0] === 'string' && Array.isArray(w[1]) && w[1].every((x) => typeof x === 'string'))) this.out.push({ id, was: new Map(was.map(([k, w]) => [k, new Set(w as string[])])), own: { r: at } })
    }
    return !this.idle
  }
}
