// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// IS ONE TEXT A PART OF ANOTHER? As people read it: a "5" is in no "15", and an "ok" in no "book". No DOM. (Which file does
// what: ownwords.ts.) `holds`: anywhere; `wroteOn`: at the start or the end; `matchTokens`: which letters of one are still in the other.

/** A letter of a word. Not in a script that puts no space between words: there a letter stands by itself. */
export const inWord = (c: string | undefined): boolean => !!c && /^[\p{L}\p{M}\p{N}_'’]$/u.test(c) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u.test(c)

/** Does `words` stand at `i` in `text` as whole words? */
export function wholeAt(words: string, text: string, i: number): boolean {
  const all = [...words], end = i + words.length, next = text.codePointAt(end)
  return !(inWord(all[0]) && inWord([...text.slice(Math.max(0, i - 2), i)].pop())) && !(inWord(all[all.length - 1]) && next !== undefined && inWord(String.fromCodePoint(next)))
}

/** Do these words stand anywhere in it? */
export function holds(words: string, text: string): boolean {
  if (words) for (let i = text.indexOf(words); i >= 0; i = text.indexOf(words, i + 1)) if (wholeAt(words, text, i)) return true
  return false
}

/** Somebody had `text` before them and wrote on, before it or behind it: where it stands in `longer`. Else -1: they wrote something else. */
export function wroteOn(text: string, longer: string): number {
  if (!text) return -1
  if (longer.startsWith(text) && wholeAt(text, longer, 0)) return 0
  const at = longer.length - text.length
  return at > 0 && longer.endsWith(text) && wholeAt(text, longer, at) ? at : -1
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
