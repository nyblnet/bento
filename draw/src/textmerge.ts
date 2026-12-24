// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A label typed into while somebody else changes it.
//
// The label editor (canvas.ts editText) is a text box: it holds what the label
// said when it opened, and what this person typed. Written back whole, it
// would undo every character a collaborator typed into the same label
// meanwhile, because the sync engine diffs the label against what it already
// holds (which has their typing) and sees this person deleting it. So the
// edit is replayed instead: this person's change, as one splice of the label
// they started from, is put into the label as it is NOW. Both people's words
// stay; the engine then sends only this person's characters.
//
// Pure, no DOM: scripts/test-draw-sync.ts holds it to that.

/** `from` → `to` as one splice: [start, end) of `from` replaced by `ins`. */
function splice(from: string, to: string): { start: number; end: number; ins: string } {
  let p = 0
  const max = Math.min(from.length, to.length)
  while (p < max && from[p] === to[p]) p++
  let s = 0
  while (s < from.length - p && s < to.length - p && from[from.length - 1 - s] === to[to.length - 1 - s]) s++
  return { start: p, end: from.length - s, ins: to.slice(p, to.length - s) }
}

/**
 * This person edited `base` into `mine`; meanwhile the label became `theirs`.
 * The label with both: this person's splice moved to where it now falls in
 * `theirs`. Where the two edits overlap, this person's lands beside what they
 * wrote, never over it (unless this person deleted a whole span around it).
 * With nobody else involved it is exactly `mine`.
 */
export function rebaseText(base: string, mine: string, theirs: string): string {
  if (theirs === base) return mine
  if (mine === base) return theirs
  const me = splice(base, mine)
  const them = splice(base, theirs)
  const shift = theirs.length - base.length
  const theirEnd = them.start + them.ins.length
  // a position in `base`, in `theirs`: before their change, after it, or,
  // inside what they replaced, on whichever side keeps what they wrote out of
  // this person's splice (its start after their words, its end before them)
  const at = (x: number, inside: number): number => (x <= them.start ? x : x >= them.end ? x + shift : inside)
  const a = at(me.start, theirEnd)
  const b = Math.max(a, at(me.end, them.start))
  return theirs.slice(0, a) + me.ins + theirs.slice(b)
}
