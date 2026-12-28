// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// TWO PEOPLE IN ONE TABLE, which travels as one value (Block.rows). No DOM.
//
// Everybody who types in a cell sends the whole grid, with the other cells as
// THEY had them. One that was made before my last letters arrived there does not
// have those letters, and as the later value it takes them out of mine.
//
// So each copy looks after what it wrote itself, and nothing else: a cell I
// changed, or a row I put in, moments ago, that comes back as it was before,
// from somebody who has not shown they ever saw it, is put back. They do the
// same for theirs, and all end with everything. What another person TYPES in my
// cell is a value nobody has seen: theirs stands, and I stop looking after it.
// (scripts/test-spaces-remote-text.ts runs two, three and four copies.)

export const LOOK_AFTER_MS = 8000

interface Cell { v: string; was: Set<string>; mine: boolean; at: number; seen: Set<string>; /** times this value was put back */ back: number; /** its column was put in here, then */ col?: number }
interface Row { cells: Cell[]; mine: boolean; at: number; seen: Set<string>; back: number }
type Grid = readonly (readonly string[])[]

const cell = (v: string, mine: boolean, at: number): Cell => ({ v, was: new Set(), mine, at, seen: new Set(), back: 0 })
const row = (r: readonly string[], mine: boolean, at: number): Row => ({ cells: r.map((v) => cell(v, mine, at)), mine, at, seen: new Set(), back: 0 })

/** How much a line of a grid looks like one of ours: above 0 it may be the same line. */
function alike(ours: readonly Cell[], theirs: readonly string[]): number {
  let n = 0
  for (let i = 0; i < Math.max(ours.length, theirs.length); i++) {
    const c = ours[i], t = theirs[i]
    if (!c || t === undefined) n -= 1
    else if (c.v === t) n += t ? 4 : 0.25
    else if (c.was.has(t)) n += t ? 3 : 0.5
    else if (c.v && t && (t.startsWith(c.v) || c.v.startsWith(t))) n += 2
    else n -= c.v && t ? 3 : 0.25
  }
  return n
}

/** Pair our lines with theirs, in order: [ours, theirs] with -1 for a line only one side has. */
function pair(ours: readonly (readonly Cell[])[], theirs: Grid): Array<[number, number]> {
  const n = ours.length, m = theirs.length
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1))
  const like = ours.map((o) => theirs.map((t) => alike(o, t)))
  // a line that looks like nothing is still the same line when nothing else is
  // there for it: a little for staying on the diagonal of two equal sizes
  const at = (i: number, j: number): number => like[i][j] + (n === m && i === j ? 0.6 : 0)
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], at(i, j) > 0 ? best[i + 1][j + 1] + at(i, j) : 0)
  }
  const out: Array<[number, number]> = []
  let i = 0, j = 0
  while (i < n || j < m) {
    if (i < n && j < m && at(i, j) > 0 && best[i][j] === best[i + 1][j + 1] + at(i, j)) out.push([i++, j++])
    else if (i < n && (j >= m || best[i][j] === best[i + 1][j])) out.push([i++, -1])
    else out.push([-1, j++])
  }
  return out
}

export class TableWatch {
  private rows: Row[]
  /** rows taken out here, that a grid from before may bring back */
  private gone: Row[] = []

  constructor(grid: Grid) { this.rows = grid.map((r) => row(r, false, 0)) }

  get grid(): string[][] { return this.rows.map((r) => r.cells.map((c) => c.v)) }

  /** The grid as this copy has just left it. */
  local(grid: Grid, now: number): void {
    if (JSON.stringify(grid) === JSON.stringify(this.grid)) return
    const wide = this.widen(grid, now, true)
    const next: Row[] = []
    for (const [i, j] of pair(wide.map((r) => r.cells), grid)) {
      if (j < 0) { if (wide[i].cells.some((c) => c.v)) this.gone.push({ ...wide[i], at: now, seen: new Set() }); continue }
      if (i < 0) { next.push(row(grid[j], true, now)); continue }
      wide[i].cells.forEach((c, k) => {
        const v = grid[j][k]
        if (c.v === v) return
        if (!c.mine) c.was.clear()
        c.was.add(c.v)
        c.was.delete(v)
        Object.assign(c, { v, mine: true, at: now, seen: new Set<string>(), back: 0 })
      })
      next.push(wide[i])
    }
    this.rows = next
  }

  /**
   * A grid has arrived from `who`, the only other person there or one of
   * several (`alone`). The grid to have instead, when something of
   * this copy's is missing from it; null when it is right as it is.
   */
  arrive(grid: Grid, who: string, alone: boolean, now: number): string[][] | null {
    const fresh = (at: number): boolean => now - at < LOOK_AFTER_MS
    const mine = this.grid
    // One cell apart from what is here, from the only other person about: they
    // had this grid, and took something out of that cell.
    const apart = grid.length === mine.length && grid[0]?.length === mine[0]?.length
      ? grid.reduce((n, r, i) => n + r.filter((v, k) => v !== mine[i][k]).length, 0) : 2
    const meant = apart === 1 && alone
    this.gone = this.gone.filter((g) => fresh(g.at))
    const wide = this.widen(grid, now, false, who)
    const width = wide[0]?.cells.length ?? grid[0]?.length ?? 0
    const cols = this.cols
    const next: Row[] = []
    const pairs = pair(wide.map((r) => r.cells.filter((_, k) => cols[k] >= 0)), grid.map((r) => cols.filter((c) => c >= 0).map((c) => r[c])))
    // rows in another order: the same row, standing where they have it
    const loose = pairs.filter(([, j]) => j < 0).map(([i]) => i)
    const isRow = (r: Row, t: readonly string[]): boolean =>
      t.some(Boolean) && r.cells.every((c, k) => cols[k] < 0 || c.v === t[cols[k]] || c.was.has(t[cols[k]]))
    const moved = new Set<number>()
    for (const p of pairs) {
      if (p[0] >= 0) continue
      const i = loose.find((x) => !moved.has(x) && isRow(wide[x], grid[p[1]]))
      if (i !== undefined) { moved.add(i); p[0] = i }
    }
    for (const [i, j] of pairs) {
      if (j < 0) {
        const r = wide[i]
        if (moved.has(i)) continue
        // a row of mine they have not seen stays; one they took out is out
        if (r.mine && fresh(r.at) && (alone ? !r.seen.has(who) : r.back++ < 30)) next.push(r)
        continue
      }
      if (i < 0) {
        const t = grid[j]
        const back = this.gone.findIndex((g) => !g.seen.has(who) && g.cells.length === t.length && g.cells.every((c, k) => c.v === t[k] || c.was.has(t[k])))
        if (back >= 0) { this.gone[back].seen.add(who); continue }
        const fill = Array.from({ length: width }, (_, k) => (cols[k] >= 0 ? t[cols[k]] : ''))
        next.push(row(fill, false, now))
        continue
      }
      const r = wide[i]
      r.seen.add(who)
      r.cells.forEach((c, k) => {
        if (cols[k] < 0) return
        const t = grid[j][cols[k]]
        if (t === c.v) { c.seen.add(who); return }
        // With one other person, whether they have seen it settles it. With more,
        // a grid without it may have come through somebody who had: it is put
        // back, and only so often, so that taking it out is still possible.
        if (c.mine && fresh(c.at) && !meant && (alone ? !c.seen.has(who) : c.back < 30) && c.was.has(t)) { c.back++; return }
        c.was.add(c.v)
        c.was.delete(t)
        Object.assign(c, { v: t, mine: false, at: now, seen: new Set([who]) })
      })
      next.push(r)
    }
    this.rows = next.length ? next : grid.map((r) => row(r, false, now))
    const out = this.grid
    return JSON.stringify(out) === JSON.stringify(grid) ? null : out
  }

  /** our column → the arriving grid's, -1 for one of ours it lacks */
  private cols: number[] = []
  /** Our rows with the columns of both sides, `cols` saying which is which. */
  private widen(grid: Grid, now: number, local: boolean, who = ''): Row[] {
    const w = this.rows[0]?.cells.length ?? 0, W = grid[0]?.length ?? 0
    if (w === W) { this.cols = Array.from({ length: w }, (_, i) => i); return this.rows }
    const h = Math.min(this.rows.length, grid.length)
    const ours = Array.from({ length: w }, (_, k) => this.rows.slice(0, h).map((r) => r.cells[k]))
    const theirs = Array.from({ length: W }, (_, k) => grid.slice(0, h).map((r) => r[k]))
    const both = pair(ours, theirs).filter(([i, j]) =>
      // a column only we have: taken out by them, or put in here and not seen there
      j >= 0 || (!local && ours[i].some((c) => c.col !== undefined && now - c.col < LOOK_AFTER_MS && !c.seen.has(who))))
    this.cols = both.map(([, j]) => j)
    return this.rows.map((r) => ({ ...r, cells: both.map(([i]) => (i >= 0 ? r.cells[i] : { ...cell('', local, now), ...(local ? { col: now } : {}) })) }))
  }
}
