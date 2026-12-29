// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * WHAT MANY ROWS HAVE IN COMMON IS SAID ONCE in a file (docs/dash-collab.md §6.6): which edit stands in each cell of a dataset, and which one put a row in or took it
 * out. A fill, a paste, or an undo that brings back rows is one stamp for thousands of cells, and each of them said it by itself: 10,000 rows of four columns were
 * 2.3 MB, and past the limit for files the state is not in the file at all. Only the file has it so (session.ts `stampInto`, origin.ts `readState`).
 */
import { rleCompress, rleExpand } from './crdt.ts'
import { rowCount } from './check.ts'
import type { Reg, SyncStateJSON } from './crdt.ts'

/** the cells of a column (`v`, `o`, `q` and the column: the key of its registers), or `+` who put the rows in, or `-` who took them out: dataset, what, stamp, rows */
export type RowRun = [string, string, number, string, Array<[number, number]>]
const NS = '\u001f', FEW = 3
/** so many cells are written out of runs at most: a short run of a hostile file can name millions. A state with more says the rest one by one */
export const MOST_CELLS = 2_000_000
const nodeOf = (sh: string, rid: number): string => `r${NS}${sh}${NS}${rid}`

/** `j` with its rows said in runs; `j` itself is not touched */
export function foldRows(j: SyncStateJSON): SyncStateJSON & { rows?: RowRun[] } {
  const by = new Map<string, { sh: string; k: string; r: Reg; rids: number[] }>()
  const take = (n: string, k: string, r: Reg): void => {
    const i = n.indexOf(NS, 2), rid = Number(n.slice(i + 1))
    if (r.length !== 2 || !Number.isSafeInteger(rid) || rid < 0 || nodeOf(n.slice(2, i), rid) !== n) return
    const id = `${n.slice(2, i)}\u0000${k}\u0000${r[0]}\u0000${r[1]}`, g = by.get(id)
    if (g) g.rids.push(rid); else by.set(id, { sh: n.slice(2, i), k, r, rids: [rid] })
  }
  const isRow = (n: string): boolean => n[0] === 'r' && n[1] === NS && n.indexOf(NS, 2) > 2
  for (const [n, m] of Object.entries(j.regs)) if (isRow(n)) for (const [k, r] of Object.entries(m)) if (/^[voq]\u001f/.test(k)) take(n, k, r)
  for (const [k, of] of [['+', j.births], ['-', j.tombs]] as const) for (const [n, r] of Object.entries(of ?? {})) if (isRow(n)) take(n, k, r)
  const rows: RowRun[] = [], out = { ...j, regs: { ...j.regs }, births: { ...j.births }, tombs: { ...j.tombs } }, copied = new Set<string>()
  let left = MOST_CELLS
  for (const { sh, k, r, rids } of by.values()) {
    if (rids.length < FEW || rids.length > left) continue
    left -= rids.length
    rows.push([sh, k, r[0], r[1], rleCompress(rids.sort((p, q) => p - q)) as Array<[number, number]>])
    for (const rid of rids) {
      const n = nodeOf(sh, rid)
      if (k === '+') delete out.births[n]
      else if (k === '-') delete out.tombs[n]
      else { if (!copied.has(n)) { copied.add(n); out.regs[n] = { ...out.regs[n] } } delete out.regs[n][k] }
    }
  }
  for (const n of copied) if (!Object.keys(out.regs[n]).length) delete out.regs[n]
  return rows.length ? { ...out, rows } : j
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
