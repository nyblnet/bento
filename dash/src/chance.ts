// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The numbers of RAND and RANDBETWEEN.
//
// Nobody rolls a die when a workbook is opened: two people have to see the same numbers, and a file that is opened and closed
// is not to be another one. So a number comes from what the workbook says (the cells of its spreadsheets, and `rand`, which F9
// sets), from the cell it is in, and from which RAND of the formula it is. Any edit gives others, as in Excel; undone, it gives
// the ones from before. They are spread evenly, but whoever has the workbook can work them out: not for a draw that matters.
import type { CanvasSheet, DashDoc } from './model.ts'

/** 32 bits stirred until each depends on all. */
const stir = (h: number): number => { h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); return (h ^ (h >>> 16)) >>> 0 }
const said = (s: string, h: number): number => { for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return h }

/** What the workbook says, as a number: the same however its cells are ordered. */
export function stateOf(doc: Pick<DashDoc, 'sheets' | 'rand'>): number {
  let sum = stir(said(String(doc.rand ?? 0), 0x811c9dc5))
  for (const s of doc.sheets) {
    if (s.kind !== 'canvas') continue
    const head = said(s.id, 0x811c9dc5), cells = (s as CanvasSheet).cells
    for (const k in cells) {
      const c = cells[k], f = typeof c?.f === 'string' && c.f !== '', v = f ? c.f : c?.v
      if (v === undefined || v === null || v === '') continue
      sum = (sum + stir(said(String(v), said(`${k}${f ? '=' : typeof v === 'number' ? '#' : ':'}`, head)))) >>> 0
    }
  }
  return sum
}

/** The `n`th number, from 0 to just under 1, of the formula in this cell. */
export function chance(state: number, sheet: string, cell: string, n: number): number {
  const a = stir(said(`${sheet} ${cell} ${n}`, state ^ 0x9e3779b9)), b = stir(a ^ Math.imul(state, 0x27d4eb2f) ^ n)
  return ((a >>> 5) * 67_108_864 + (b >>> 6)) / 9_007_199_254_740_992
}
