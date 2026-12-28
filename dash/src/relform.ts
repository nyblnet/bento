// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A FORMULA THAT IS ABOUT EACH CELL OF A RANGE, as a rule for its looks has one: written for the first cell, as in Excel, and read for
// every other one as if it had been filled there. `=$C2>100` over B2:B40 asks, for B7, about C7.
//
// What it says when rows and columns move is therefore two things. `$C` is a column, and goes where that column goes. The 2 is "my own
// row", whichever that is: when the first row of the range is deleted, the formula is about the next one, and no `#REF!`. `RelForm` keeps
// the two apart: an end is a line of the sheet (`a`) or a distance from the cell that asks (`o`). A distance that leads above the first
// row goes on from the last one, as in Excel: so it is never lost, wherever the range moves meanwhile.

import { MAX_LINES, type AxisName } from './sync/lines.ts'
import { REF_ERR, formatRef, formatSpan, mapRefs } from './a1.ts'

export interface At { row: number; col: number }
type End = { a: number | string } | { o: number } | { gone: true }
interface Unit { w?: AxisName; r: End[]; c: End[] }
/** `t`: the formula, with the number of a unit between two marks where a reference stood. */
export interface RelForm { t: string; u: Unit[] }
const MARK = '\u0001', UNITS = /\u0001(\d+)\u0001/g

/** null for one that names another sheet (Excel had no such thing for long, and it cannot be moved with that sheet) */
export function toRel(f: string, at: At): RelForm | null {
  if (f.length > 8192 || f.includes(MARK)) return null
  const u: Unit[] = []
  let other = false
  const t = mapRefs(f, (x) => {
    if (x.sheet !== undefined) { other = true; return x.text }
    const end = (abs: boolean, line: number, own: number): End => (abs ? { a: line } : { o: line - own }), l = x.to ? [x.from, x.to] : [x.from]
    u.push({ ...(x.whole ? { w: x.whole } : {}), r: x.whole === 'col' ? [] : l.map((e) => end(e.absRow, e.row, at.row)), c: x.whole === 'row' ? [] : l.map((e) => end(e.absCol, e.col, at.col)) })
    return MARK + (u.length - 1) + MARK
  })
  return other || u.length > 200 ? null : { t, u }
}

const isEnds = (l: unknown): boolean => Array.isArray(l) && l.length <= 2 && l.every((e) => !!e && typeof e === 'object' && ('gone' in e || ('o' in e && Number.isInteger(e.o)) || ('a' in e && (typeof e.a === 'string' || (Number.isInteger(e.a) && (e.a as number) >= 0)))))
/** (it comes from another person's copy too) */
export const isRel = (v: unknown): v is RelForm => { const x = v as RelForm | null; return !!x && typeof x === 'object' && typeof x.t === 'string' && x.t.length <= 20_000 && Array.isArray(x.u) && x.u.length <= 200 && x.u.every((u) => !!u && (u.w === undefined || u.w === 'row' || u.w === 'col') && isEnds(u.r) && isEnds(u.c) && (u.r.length || u.w === 'col') && (u.c.length || u.w === 'row')) }

/** The lines it names, each at its new place; two ends of one range together. The distances stay. */
export function mapRel(f: RelForm, span: (axis: AxisName, lo: number, hi: number) => [number, number] | null): RelForm {
  const go = (axis: AxisName, l: End[]): End[] => {
    const one = (e: End): End => { if (!('a' in e)) return e; const s = span(axis, e.a as number, e.a as number); return s ? { a: s[0] } : { gone: true } }
    const [x, y] = l
    if (!x || !y || !('a' in x) || !('a' in y)) return l.map(one)
    const back = typeof x.a === 'number' && typeof y.a === 'number' && x.a > y.a, s = span(axis, (back ? y : x).a as number, (back ? x : y).a as number)
    return s ? (back ? [{ a: s[1] }, { a: s[0] }] : [{ a: s[0] }, { a: s[1] }]) : [{ gone: true }, { gone: true }]
  }
  return { t: f.t, u: f.u.map((u) => ({ ...u, r: go('row', u.r), c: go('col', u.c) })) }
}

/** The formula as it reads in the cell `at`. */
export function fromRel(f: RelForm, at: At): string {
  const said = f.u.map((u): string => {
    const place = (e: End | undefined, own: number, end: number): number => (!e ? 0 : 'a' in e ? (typeof e.a === 'number' ? e.a : -1) : 'o' in e ? (((own + e.o) % end) + end) % end : -1)
    const corner = (i: number): { row: number; col: number; absRow: boolean; absCol: boolean } => ({ row: u.w === 'col' ? (i ? MAX_LINES.row - 1 : 0) : place(u.r[i], at.row, MAX_LINES.row), col: u.w === 'row' ? (i ? MAX_LINES.col - 1 : 0) : place(u.c[i], at.col, MAX_LINES.col), absRow: !!u.r[i] && 'a' in u.r[i], absCol: !!u.c[i] && 'a' in u.c[i] })
    const from = corner(0), to = Math.max(u.r.length, u.c.length) > 1 ? corner(1) : null
    if (from.row < 0 || from.col < 0 || (to && (to.row < 0 || to.col < 0))) return REF_ERR
    return to ? formatSpan(from, to, u.w) : formatRef(from)
  })
  return f.t.replace(UNITS, (_, i) => said[Number(i)] ?? REF_ERR)
}
