// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Text positions across somebody else's edit. No DOM (scripts/test-spaces-remote-text.ts).
//
// A position in a block's inline html is counted in UNITS: one per UTF-16 code
// unit of the text a person sees, one per <br>, none for any other tag. That is
// what a caret can be counted in on both sides: the html the model holds, and
// the DOM an editable host shows (whose chips carry their source text, tags.ts
// readInline).

import { tokenize } from '../../kernel/src/sync/crdt.ts'

/** How many units one html token is. */
export function unitsOf(tok: string): number {
  if (tok.length > 1 && tok[0] === '<') return /^<br\b/i.test(tok) ? 1 : 0
  if (tok.length > 2 && tok[0] === '&') {
    const n = /^&#(?:x([0-9a-f]+)|(\d+));$/i.exec(tok)
    return n && parseInt(n[1] ?? n[2], n[1] ? 16 : 10) > 0xffff ? 2 : 1
  }
  return tok.length
}

const total = (toks: readonly string[]): number => toks.reduce((n, x) => n + unitsOf(x), 0)
export const htmlUnits = (html: string): number => total(tokenize(html))

/** One contiguous change: `del` tokens at token `at` became `ins`. Null when the two are equal. */
export interface Splice { at: number; del: number; ins: string[] }

export function spliceOf(before: readonly string[], after: readonly string[]): Splice | null {
  let a = 0
  const max = Math.min(before.length, after.length)
  while (a < max && before[a] === after[a]) a++
  let z = 0
  while (z < max - a && before[before.length - 1 - z] === after[after.length - 1 - z]) z++
  if (a === before.length && a === after.length) return null
  return { at: a, del: before.length - a - z, ins: after.slice(a, after.length - z) }
}

/** Where unit `u` of `before` is in `after`, from the text alone: outside the
 *  part that changed it moves with its side; inside, it goes to the start of it. */
export function moveUnit(before: string, after: string, u: number): number {
  const b = tokenize(before), s = spliceOf(b, tokenize(after))
  if (!s) return u
  const from = total(b.slice(0, s.at)), to = from + total(b.slice(s.at, s.at + s.del))
  if (u <= from) return u
  return u >= to ? u - (to - from) + total(s.ins) : from
}

/** A letter as the sync engine keeps it (kernel crdt.ts TxtTok): `d` once deleted. */
export interface Letter { id: string; t: string; d?: 1 }

/** The letter just before unit `u` — '' at the very start, null when the letters are not this text. */
export function letterBefore(toks: readonly Letter[], html: string, u: number): string | null {
  let text = ''
  for (const x of toks) if (!x.d) text += x.t
  if (text !== html) return null
  if (u <= 0) return ''
  let n = 0
  for (const x of toks) if (!x.d && (n += unitsOf(x.t)) >= u) return x.id
  return null
}

/**
 * The letters this copy (`actor`) has written since the engine's clock said
 * `since`, and how many of them stand before letter `at`. A letter's id is
 * `<clock>.<actor>.<n>`, or `s<clock>…` for the text a line started from.
 */
export function writtenSince(toks: readonly Letter[], actor: string, since: number, at: string | null): { html: string; before: number } {
  let html = '', before = 0
  let past = at === ''
  for (const x of toks) {
    const [clock, who] = x.id.split('.')
    if (!x.d && who === actor && Number(clock) > since) {
      html += x.t
      if (!past) before += unitsOf(x.t)
    }
    if (x.id === at) past = true
  }
  return { html, before }
}

/** The unit just after letter `id`, or after what is left before it when it was
 *  deleted. Null when the engine does not know the letter. */
export function unitAfter(toks: readonly Letter[], id: string): number | null {
  if (id === '') return 0
  let n = 0
  for (const x of toks) {
    if (!x.d) n += unitsOf(x.t)
    if (x.id === id) return n
  }
  return null
}

/** For every token of `a`, the token of `b` it still is, or -1: a longest common
 *  subsequence, between the start and the end the two share. */
export function matchTokens(a: readonly string[], b: readonly string[]): Int32Array {
  const map = new Int32Array(a.length).fill(-1)
  let p = 0
  while (p < a.length && p < b.length && a[p] === b[p]) { map[p] = p; p++ }
  let x = a.length, y = b.length
  while (x > p && y > p && a[x - 1] === b[y - 1]) map[--x] = --y
  const n = x - p, m = y - p
  // two whole pages of text that share nothing: not worth the square of it
  if (!n || !m || n * m > 4_000_000) return map
  const w = m + 1
  const len = new Uint16Array((n + 1) * w)
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    len[i * w + j] = a[p + i] === b[p + j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1])
  }
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[p + i] === b[p + j] && len[i * w + j] === len[(i + 1) * w + j + 1] + 1) { map[p + i] = p + j; i++; j++ } else if (len[(i + 1) * w + j] >= len[i * w + j + 1]) i++
    else j++
  }
  return map
}

/**
 * Make the change `before` → `after` in `mine`, a third version of the same
 * text. Used on an undo step: `mine` is the text as the step will put it back,
 * and what somebody else did to it since has to be done to it too. What they
 * deleted goes; what they typed goes after the last letter before it that this
 * version still has; everything else of `mine` stays where it is.
 */
export function rebaseText(before: string, after: string, mine: string): string {
  if (mine === before) return after
  if (before === after) return mine
  const b = tokenize(before), a = tokenize(after), m = tokenize(mine)
  const inAfter = matchTokens(b, a), inMine = matchTokens(b, m)
  const gone = new Set<number>()
  inAfter.forEach((to, i) => { if (to < 0 && inMine[i] >= 0) gone.add(inMine[i]) })
  const old = new Map<number, number>()
  inAfter.forEach((to, i) => { if (to >= 0) old.set(to, i) })
  // what they typed, by the token of `mine` it follows (-1: the start)
  const typed = new Map<number, string>()
  let last = -1, seen = 0
  a.forEach((tok, j) => {
    const i = old.get(j)
    if (i === undefined) { typed.set(last, (typed.get(last) ?? '') + tok); return }
    for (; seen <= i; seen++) if (inMine[seen] >= 0) last = inMine[seen]
  })
  let out = typed.get(-1) ?? ''
  m.forEach((tok, k) => { if (!gone.has(k)) out += tok; out += typed.get(k) ?? '' })
  return out
}

// ---- tables ----------------------------------------------------------------
//
// A table travels as one value (Block.rows); where a row or a column went, for
// a caret in it and for an undo. (Two people typing in it: tablewatch.ts.)

export type Grid = readonly (readonly string[])[]
/** Where each row and column of one grid is in another; -1 when it is not. */
export interface Align { row: number[]; col: number[] }

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i)
/** 0…n-1 around a line put in at `at` (by = 1) or taken out there (by = -1). */
const around = (n: number, at: number, by: number): number[] =>
  range(n).map((i) => (i < at ? i : by > 0 ? i + 1 : i === at ? -1 : i - 1))

const differ = (a: Grid, b: Grid, al: Align): number => {
  let n = 0
  a.forEach((row, r) => row.forEach((v, c) => { if (al.row[r] >= 0 && al.col[c] >= 0 && b[al.row[r]]?.[al.col[c]] !== v) n++ }))
  return n
}

/** The same grid, or one with a single row or column more or less; with how many other cells differ. */
export function alignGrids(a: Grid, b: Grid): (Align & { cells: number }) | null {
  const h = a.length, w = a[0]?.length ?? 0, H = b.length, W = b[0]?.length ?? 0
  const all: Align[] = []
  if (h === H && w === W) all.push({ row: range(h), col: range(w) })
  else if (w === W && Math.abs(H - h) === 1) for (let i = 0; i <= Math.max(h, H) - 1; i++) all.push({ row: around(h, i, H - h), col: range(w) })
  else if (h === H && Math.abs(W - w) === 1) for (let i = 0; i <= Math.max(w, W) - 1; i++) all.push({ row: range(h), col: around(w, i, W - w) })
  let best: (Align & { cells: number }) | null = null
  for (const al of all) { const cells = differ(a, b, al); if (!best || cells < best.cells) best = { ...al, cells } }
  return best
}

/** Make their change `before` → `after` in `mine`, cell by cell. Null when the grids cannot be laid over each other. */
export function rebaseGrid(before: Grid, after: Grid, mine: Grid): string[][] | null {
  if (mine.length !== before.length || mine[0]?.length !== before[0]?.length) return null
  const al = alignGrids(before, after)
  if (!al) return null
  const out = after.map((r) => [...r])
  before.forEach((row, r) => row.forEach((v, c) => {
    const to = al.row[r], tc = al.col[c]
    if (to >= 0 && tc >= 0) out[to][tc] = rebaseText(v, after[to][tc], mine[r][c])
  }))
  return out
}
