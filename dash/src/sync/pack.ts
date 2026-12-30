// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * What is known of formulas beyond their text (docs/dash-collab.md §6.9c), as a file and the wire carry it.
 *
 * Filled down, thousands of formulas lose the same thing: each row's `SUM(Data!A5:C5)` lost column C. Those
 * are one entry, with its cells as a run down a column: `C5:9004`, and `/` with a digit for each row number
 * in it, 1 when it goes down with the cell and 0 when it stays (`$A$1`).
 */
import { CELL_FIELDS } from '../addresses.ts'
import { isLost, type LostCell } from './codec.ts'
import { MAX_LINES } from './lines.ts'

export type Known = Record<string, Record<string, unknown>>
export type Packed = Record<string, Array<[string, unknown]>>
const CELL = /^(g\u001f[A-Z]+)(\d+)$/
const RUN = /^(g\u001f[A-Z]+)(\d+):(\d+)(?:\/([01]+))?$/

export const lostCell = (v: unknown): v is LostCell => !!v && typeof v === 'object' && Object.entries(v).every(([f, l]) => (CELL_FIELDS as readonly string[]).includes(f) && isLost(l))

/** the same with each row number in it (`f` is given the first, the second…) */
function mapRows(v: LostCell, f: (row: number, i: number) => number | null): LostCell {
  const out: LostCell = {}
  let i = 0
  const corner = (c: unknown): unknown => (Array.isArray(c) && typeof c[0] === 'number' ? [f(c[0], i++), ...c.slice(1)] : c)
  for (const k of CELL_FIELDS) if (v[k]) out[k] = v[k].map(([n, [on, a, b, ...w]]) => [n, [on, corner(a), ...(b === undefined ? [] : [corner(b)]), ...w]]) as LostCell[typeof k]
  return out
}

export function packLost(lost: Known): Packed {
  const out: Packed = {}
  for (const [node, keys] of Object.entries(lost)) {
    const by = new Map<string, Array<{ row: number; nums: number[]; v: unknown }>>(), list: Packed[string] = []
    for (const k in keys) {
      const m = CELL.exec(k), v = keys[k]
      if (!m) { list.push([k, v]); continue }
      const nums: number[] = [], shape = JSON.stringify(mapRows(v as LostCell, (r) => { nums.push(r); return null }))
      const at = `${m[1]} ${shape}`, l = by.get(at)
      if (l) l.push({ row: Number(m[2]), nums, v }); else by.set(at, [{ row: Number(m[2]), nums, v }])
    }
    for (const [at, l] of by) {
      const col = at.slice(0, at.indexOf(' '))
      l.sort((x, y) => x.row - y.row)
      for (let i = 0; i < l.length;) {
        let j = i, mask: string | null = null
        for (; j + 1 < l.length && l[j + 1].row === l[j].row + 1; j++) {
          const step = l[j + 1].nums.map((n, k) => n - l[j].nums[k])
          if (step.some((s) => s !== 0 && s !== 1) || (mask !== null && step.join('') !== mask)) break
          mask = step.join('')
        }
        list.push([`${col}${l[i].row}${j > i ? `:${l[j].row}${mask!.includes('1') ? `/${mask}` : ''}` : ''}`, l[i].v])
        i = j + 1
      }
    }
    if (list.length) out[node] = list
  }
  return out
}

/** The cells of a run, `n` at the most; one key by itself when it is none. */
function* each(key: string, v: unknown, n: number): Generator<[string, unknown]> {
  const m = RUN.exec(key)
  if (!m) { if (n > 0) yield [key, v]; return }
  const from = Number(m[2]), to = Math.min(Number(m[3]), MAX_LINES.row), mask = m[4]
  if (mask !== undefined) { // (a file may say anything there)
    let k = 0
    mapRows(v as LostCell, (r) => { k++; return r })
    if (k !== mask.length) return
  }
  for (let i = from; i <= to && i - from < n; i++) yield [m[1] + i, mask === undefined ? v : down(v as LostCell, mask, i - from)]
}
const down = (v: LostCell, mask: string, d: number): LostCell => (d ? mapRows(v, (r, k) => (mask[k] === '1' ? Math.min(r + d, MAX_LINES.row - 1) : r)) : v)

/** `doc`: the workbook it is about, deleted sheets too. A few letters can name a million cells each, and
 *  no more of a sheet's can be known than it has. */
export function unpackLost(j: Packed | undefined, doc?: { sheets: ReadonlyArray<{ id: string }> }): Known {
  const out: Known = {}, has = new Map((doc?.sheets ?? []).map((s) => [`s\u001f${s.id}`, s as { cells?: object }]))
  let all = 1_000_000
  for (const [node, list] of Object.entries(j ?? {})) {
    const keys: Record<string, unknown> = out[node] = {}, s = has.get(node)
    let left = doc && node[0] === 's' ? Math.min(all, Object.keys(s?.cells ?? {}).length + 100) : all // (and its fields)
    const had = left
    for (const [k, v] of list) {
      if ((node[0] === 'r' || k[1] === '\u001f') && !lostCell(v)) continue
      for (const [at, x] of each(k, v, left)) { keys[at] = x; left-- }
    }
    all -= had - left
  }
  return out
}

/** cells in one piece, for a file: when one of them was changed by somebody else, the rest are not known either */
const PIECE = 64
export function pieces(key: string, v: unknown): Array<[string, unknown]> {
  const m = RUN.exec(key)
  if (!m) return [[key, v]]
  const out: Array<[string, unknown]> = [], to = Number(m[3])
  for (let i = Number(m[2]); i <= to; i += PIECE) {
    const j = Math.min(i + PIECE - 1, to)
    out.push([`${m[1]}${i}${j > i ? `:${j}${m[4] === undefined ? '' : `/${m[4]}`}` : ''}`, m[4] === undefined ? v : down(v as LostCell, m[4], i - Number(m[2]))])
  }
  return out
}
/** the keys of a piece, or null when it is longer than one */
export function keysOf(key: string): string[] | null {
  const m = RUN.exec(key)
  if (!m) return [key]
  const from = Number(m[2]), n = Number(m[3]) - from + 1
  return n > 0 && n <= PIECE ? Array.from({ length: n }, (_, i) => m[1] + (from + i)) : null
}
