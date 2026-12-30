// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Text positions across somebody else's edit. No DOM (scripts/test-spaces-remote-text.ts).
//
// A position in a block's inline html is counted in UNITS: one per UTF-16 code
// unit of the text a person sees, one per <br>, none for any other tag. That is
// what a caret can be counted in on both sides: the html the model holds, and
// the DOM an editable host shows (whose chips carry their source text, tags.ts
// readInline).

import { nameGrid, namesOf, type Grid } from '../../kernel/src/gridwords.ts'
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

/** For every token of `a`, the token of `b` it still is, or -1: as many as can be paired, in pieces as whole as can be, between the
 *  start and the end the two share. */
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
  // two points for a token, and one more if the next is the same on both sides, too: of two ways to pair as many, the one in whole
  // pieces. Letters found one here and one there are no words.
  const best = new Uint32Array((n + 1) * w), here = new Uint32Array((n + 1) * w)
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    const at = i * w + j, on = at + w + 1
    if (a[p + i] === b[p + j]) here[at] = 2 + Math.max(best[on], here[on] && here[on] + 1)
    best[at] = Math.max(here[at], best[at + w], best[at + 1])
  }
  for (let i = 0, j = 0, on = false; i < n && j < m;) {
    const at = i * w + j
    if (here[at] && (on || here[at] === best[at])) {
      map[p + i] = p + j
      on = !!here[at + w + 1] && here[at] === here[at + w + 1] + 3
      i++; j++
    } else if (best[at + w] >= best[at + 1]) i++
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

// ---- values that are one -----------------------------------------------------

/** Their change `before` → `after` of a cell, a title, a note, made in `mine`. Each is one value: where they wrote on in what
 *  stood there, their letters stay around it; where they wrote something else, it is theirs as it is. */
export function rebaseValue(before: string, after: string, mine: string): string {
  const at = before ? after.indexOf(before) : -1
  // (what mine adds may be there already: they wrote on in it before I took it back and did it again)
  if (mine !== before && after.includes(mine)) return after
  return before === after ? mine : at < 0 ? after : after.slice(0, at) + mine + after.slice(at + before.length)
}

/** Where each row and column of one grid is in another; -1 when it is not. */
export interface Align { row: number[]; col: number[] }
export function alignGrids(a: Grid, b: Grid): Align {
  const to = namesOf(b, nameGrid(a, undefined, b, []))
  return { row: a.map((_, i) => to.r.indexOf(String(i))), col: (a[0] ?? []).map((_, k) => to.c.indexOf(String(k))) }
}
