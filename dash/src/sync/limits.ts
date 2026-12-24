// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * The highest clock an op or a register may have: above it a number cannot count on by one.
 * One rule for every copy, whatever its own clock: when it depended on that, copies disagreed
 * about what counts.
 */
export const MAX_L = Number.MAX_SAFE_INTEGER
/**
 * How far somebody else's clock moves ours: the kernel's rule and its numbers (kernel/src/sync/crdt.ts).
 * Freely to 2^52, which is 142,000 years at 1,000 edits a second. Past it we follow a clock within
 * REACH, and anything further moves us only by STEP, so that no edit can bring everybody to
 * the end, where + 1 stops counting (docs/dash-collab.md §6.5a).
 */
export const CLOCK_FREE = 2 ** 52, CLOCK_REACH = 2 ** 24, CLOCK_STEP = 2 ** 20
/** our clock after hearing one of `l` */
export const heard = (l: unknown, ours = 0): number => {
  if (!Number.isSafeInteger(l) || (l as number) <= ours) return ours
  const from = Math.max(ours, CLOCK_FREE)
  return (l as number) <= from + CLOCK_REACH ? l as number : from + CLOCK_STEP
}
/** later than every clock there can be, one after the other (there only even numbers are exact) */
export const later = (i: number): number => 2 ** 54 + 4 * (i + 1)
