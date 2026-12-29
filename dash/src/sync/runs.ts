// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * WHAT MANY ROWS HAVE IN COMMON IS SAID ONCE in a file (docs/dash-collab.md §6.6): which edit stands in each cell of a dataset, and which one put a row in or took it
 * out. A fill, a paste, or an undo that brings back rows is one stamp for thousands of cells, and each of them said it by itself: 10,000 rows of four columns were
 * 2.3 MB, and past the limit for files the state is not in the file at all. Only the file has it so (session.ts `stampInto`, origin.ts `readState`):
 * a state that somebody sends is refused with it, or 38 bytes of a colleague's would cost ten seconds.
 */
import { rleCompress, rleExpand } from './crdt.ts'
import { rowCount } from './check.ts'
import type { Reg, SyncStateJSON } from './crdt.ts'

/** the cells of a column (`v`, `o`, `q` and the column: the key of its registers), or `+` who put the rows in, or `-` who took them out: dataset, what, stamp, rows */
export type RowRun = [string, string, number, string, Array<[number, number]>]
const NS = '\u001f', FEW = 3
/** so many cells are written out of runs at most: a short run of a hostile file can name millions. A state with more says the rest one by one */
export const MOST_CELLS = 1_000_000
const nodeOf = (sh: string, rid: number): string => `r${NS}${sh}${NS}${rid}`

/** `j` with its rows said in runs; `j` itself is not touched. (It is done at every save: one walk, and a text is made of a stamp only where it changes from one row to the next) */
export function foldRows(j: SyncStateJSON): SyncStateJSON & { rows?: RowRun[] } {
  type Run = { sh: string; k: string; r: Reg; rids: number[] }
  const by = new Map<string, Run>(), last = new Map<string, Run>(), rest: Pick<SyncStateJSON, 'regs' | 'births' | 'tombs'> = { regs: {}, births: {}, tombs: {} }
  const keep = (n: string, k: string, r: Reg): void => { if (k === '+') rest.births[n] = r; else if (k === '-') rest.tombs[n] = r; else (rest.regs[n] ??= {})[k] = r }
  // (the dataset and the row of a node; of a row whose node is written in another way, none)
  const rowOf = (n: string): [string, number] | null => { if (n[0] !== 'r' || n[1] !== NS) return null; const i = n.indexOf(NS, 2), t = n.slice(i + 1), rid = Number(t); return i > 2 && Number.isSafeInteger(rid) && rid >= 0 && `${rid}` === t ? [n.slice(2, i), rid] : null }
  const take = (n: string, at: [string, number] | null, k: string, r: Reg): void => {
    if (!at || r.length !== 2) { keep(n, k, r); return }
    const [sh, rid] = at, was = last.get(k)
    if (was && was.r[0] === r[0] && was.r[1] === r[1] && was.sh === sh) { was.rids.push(rid); return }
    const id = JSON.stringify([sh, k, r[0], r[1]]), g = by.get(id) ?? { sh, k, r, rids: [] }
    g.rids.push(rid); by.set(id, g); last.set(k, g)
  }
  for (const [n, m] of Object.entries(j.regs)) { const at = rowOf(n); if (!at) rest.regs[n] = m; else for (const k in m) take(n, k[1] === NS && 'voq'.includes(k[0]) ? at : null, k, m[k]) }
  for (const [n, r] of Object.entries(j.births ?? {})) take(n, rowOf(n), '+', r)
  for (const [n, r] of Object.entries(j.tombs ?? {})) take(n, rowOf(n), '-', r)
  const rows: RowRun[] = []
  let left = MOST_CELLS
  for (const { sh, k, r, rids } of by.values()) {
    if (rids.length < FEW || rids.length > left) { for (const rid of rids) keep(nodeOf(sh, rid), k, r); continue }
    left -= rids.length
    if (rids.some((x, i) => i > 0 && rids[i - 1] >= x)) rids.sort((p, q) => p - q)
    rows.push([sh, k, r[0], r[1], rleCompress(rids) as Array<[number, number]>])
  }
  return rows.length ? { ...j, ...rest, rows } : j
}

/** …and as it was; null when it is none. Whoever made the file: `MOST_CELLS` */
export function unfoldRows(j: Record<string, unknown>): Record<string, unknown> | null {
  if (j.rows === undefined) return j
  const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
  if (!Array.isArray(j.rows) || ![j.regs, j.births, j.tombs].every((x) => x === undefined || obj(x))) return null
  // (counted before anything is written out)
  let left = MOST_CELLS
  for (const e of j.rows as unknown[]) { const n = Array.isArray(e) ? rowCount(e[4]) : -1; if (n < 0 || (left -= n) < 0) return null }
  const { rows, ...rest } = j, regs: Record<string, unknown> = { ...j.regs as object }, births: Record<string, unknown> = { ...j.births as object }, tombs: Record<string, unknown> = { ...j.tombs as object }, copied = new Set<string>()
  for (const e of rows as unknown[]) {
    const [sh, k, l, a, rids] = Array.isArray(e) ? e as unknown[] : []
    if (typeof sh !== 'string' || typeof k !== 'string' || !(k === '+' || k === '-' || /^[voq]\u001f/.test(k)) || typeof l !== 'number' || typeof a !== 'string') return null
    for (const rid of rleExpand(rids as Array<[number, number]>)) {
      const n = nodeOf(sh, rid), r = [l, a]
      if (k === '+') births[n] = r
      else if (k === '-') tombs[n] = r
      else { if (!copied.has(n)) { copied.add(n); if (regs[n] !== undefined && !obj(regs[n])) return null; regs[n] = { ...regs[n] as object } } (regs[n] as Record<string, unknown>)[k] = r }
    }
  }
  return { ...rest, regs, births, tombs }
}
