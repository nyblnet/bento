// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A label two people change at once.
//
// While a label is being typed into (canvas.ts editText), every letter goes
// into the drawing as it is typed, so the sync engine knows each one by its id
// and both people's letters are placed by it. The first half of this file is
// what the text box needs for that: WHICH letters the caret stood between, and
// where those are now that somebody else's change is in. Ids, never a
// comparison of the two texts, which cannot tell one "a" from the next.
//
// The second half is for the undo history, which keeps texts and not ids:
// taking back this person's change to a label somebody else has typed into
// since compares the texts letter by letter.
//
// Pure, no DOM: scripts/test-draw-sync.ts holds it to that.

/** One letter as the engine knows it (kernel sync/crdt.ts TxtTok); `d` once
 *  it was deleted. A tag or an entity is one token of several characters. */
export interface Letter { id: string; t: string; d?: 1 }

/** The letters on show. An item nobody has typed into since it was made has
 *  none in the engine yet: it will number them from 0, and so does this. */
export function lettersOf(toks: readonly Letter[] | undefined, text: string, split: (s: string) => string[]): Letter[] {
  return toks ? toks.filter((t) => !t.d).map(({ id, t }) => ({ id, t })) : split(text).map((t, i) => ({ id: `#${i}`, t }))
}

/** A letter's place in `now`, by its id; -1 when these are other letters
 *  altogether (the label was replaced whole). */
const placeIn = (now: readonly Letter[], id: string): number => {
  if (!id.startsWith('#')) return now.findIndex((t) => t.id === id)
  const seed = `.${id.slice(1)}`
  return now.findIndex((t) => t.id.startsWith('s') && t.id.endsWith(seed))
}

/**
 * Put one edit made in `was` (the label as this person saw it) into `now`: the
 * characters from `start` to `end` replaced by `ins`. The letters it took are
 * gone, the new ones stand after the letter they were typed after, and
 * whatever somebody else did in between stays. `at` is the caret, after `ins`.
 * With `ins` empty and `start === end` it only says where that place is now.
 * Null when the letters beside that place are gone, all of them: then nothing
 * says where it is (an undo that changed a label in two places is ONE change to
 * the engine, which takes away and puts back what is between), and the texts
 * are compared instead.
 */
export function placeEdit(was: readonly Letter[], now: readonly Letter[], start: number, end: number, ins: string): { text: string; at: number } | null {
  // Only a part of a token (a "<…>" of the label's own words) is changed: no
  // letter has an id for that place, so the texts are compared.
  let edge = 0
  for (const l of was) {
    const to = edge + l.t.length
    if ((ins || start < end) && [start, end].some((x) => x > edge && x < to)) return null
    edge = to
  }
  let pos = 0
  let before: string | null = null
  let next: string | null = null
  let inside = 0
  const taken = new Set<number>()
  for (const l of was) {
    const to = pos + l.t.length
    if (to <= start) before = l.id
    else if (pos < start) inside = start - pos // in the middle of an entity
    if (pos < end && to > start && start < end) {
      const i = placeIn(now, l.id)
      if (i < 0) return null
      taken.add(i)
    }
    else if (pos >= end && next === null) next = l.id
    pos = to
  }
  const after = before === null ? -1 : placeIn(now, before)
  if (before !== null && after < 0) return null
  const gone = (id: string | null): boolean => { const l = id === null ? undefined : now[placeIn(now, id)]; return !l || !!l.d }
  if ((before !== null || next !== null) && gone(before) && gone(next)) return null
  let text = ''
  let at = 0
  const put = (): void => { text += ins; at = text.length }
  if (after < 0) put()
  now.forEach((l, i) => {
    if (!l.d && !taken.has(i)) text += l.t
    if (i === after) put()
  })
  return { text, at: ins || start < end ? at : Math.min(text.length, at + inside) }
}

/** Is the edit from `start` to `end` in or at the edge of a token of several
 *  characters? */
export function inToken(text: string, start: number, end: number, split: (s: string) => string[]): boolean {
  let pos = 0
  for (const t of split(text)) {
    const to = pos + t.length
    if (t.length > 1 && start < to && end > pos) return true
    if (pos > end) return false
    pos = to
  }
  return false
}

/** What one edit did, `from` to `to`, with the caret now at `caret`: the
 *  characters after it are the ones that were there. That settles which of two
 *  equal letters was typed. */
export function editAt(from: string, to: string, caret: number): { start: number; end: number; ins: string } {
  let s = 0
  const tail = to.length - caret
  if (tail <= from.length && from.endsWith(to.slice(caret))) s = tail
  else while (s < from.length && s < to.length && from[from.length - 1 - s] === to[to.length - 1 - s]) s++
  let p = 0
  const max = Math.min(from.length, to.length) - s
  while (p < max && from[p] === to[p]) p++
  return { start: p, end: from.length - s, ins: to.slice(p, to.length - s) }
}

// ──────────────────────────────────────────── two texts, letter by letter

/** Above this many comparisons the changed middle counts as one edit. */
const MOST = 1_000_000

/** Which characters of `a` are still there in `b`, and what `b` has before
 *  each character of `a` (and at its end) that `a` had not. */
function changes(a: string, b: string): { kept: boolean[]; ins: string[] } {
  const kept = new Array<boolean>(a.length).fill(false)
  const ins = new Array<string>(a.length + 1).fill('')
  let p = 0
  while (p < a.length && p < b.length && a[p] === b[p]) kept[p++] = true
  let ea = a.length
  let eb = b.length
  while (ea > p && eb > p && a[ea - 1] === b[eb - 1]) { kept[--ea] = true; eb-- }
  const n = ea - p
  const m = eb - p
  if (!n || !m || n * m > MOST) { ins[ea] = b.slice(p, eb); return { kept, ins } }
  // longest common subsequence of the middles
  const w = m + 1
  const len = new Uint32Array((n + 1) * w)
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      len[i * w + j] = a[p + i] === b[p + j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1])
    }
  }
  let i = 0
  let j = 0
  while (i < n || j < m) {
    if (i < n && j < m && a[p + i] === b[p + j]) { kept[p + i] = true; i++; j++ }
    // what is new goes after what it replaces
    else if (i < n && (j === m || len[(i + 1) * w + j] >= len[i * w + j + 1])) i++
    else { ins[p + i] += b[p + j]; j++ }
  }
  return { kept, ins }
}

/** Where the place `at` in `from` is in `to`: after the same character, or the
 *  nearest one before it that is still there. */
export function placeByText(from: string, to: string, at: number): number {
  const { kept, ins } = changes(from, to)
  let out = 0
  let last = 0
  for (let i = 0; i < at; i++) {
    out += ins[i].length
    if (kept[i]) last = ++out
  }
  // at the very start nothing stands before it; whatever came in is after
  return last
}

/**
 * This person edited `base` into `mine`; meanwhile the label became `theirs`.
 * The label with both: a character is there unless one of them deleted it, and
 * what either typed is there. Typed at the same place, this person's is first.
 * With nobody else involved it is exactly `mine`.
 */
export function rebaseText(base: string, mine: string, theirs: string): string {
  if (theirs === base) return mine
  if (mine === base) return theirs
  const me = changes(base, mine)
  const them = changes(base, theirs)
  let out = ''
  for (let i = 0; i <= base.length; i++) {
    out += me.ins[i] + them.ins[i]
    if (i < base.length && me.kept[i] && them.kept[i]) out += base[i]
  }
  return out
}
