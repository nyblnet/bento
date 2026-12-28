// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Reading the dot votes on an item (`votes`: voter id -> dots). Its own small
// module because the renderer (svg.ts) draws the badges and must not depend
// on the workshop's other parts. workshop.ts explains the format.

/** The most dots one person may have in a vote, and the most one voter's
 *  entry can count for. */
export const MAX_DOTS = 20
/** Voters counted per item: a file listing a million voters must not cost a
 *  million additions per redraw. The first ones by id are counted. */
export const MAX_VOTERS = 500
const VOTER = /^[A-Za-z0-9_-]{1,40}$/
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/** Is `v` something that may be a voter id? */
export const isVoterId = (v: unknown): v is string =>
  typeof v === 'string' && VOTER.test(v) && !FORBIDDEN_KEYS.has(v)

/** A count a vote may have: a whole number of dots from 1 to MAX_DOTS.
 *  A fraction is floored, more than MAX_DOTS is MAX_DOTS, anything else
 *  (zero, negative, not a finite number, a string) is no vote at all. */
export function cleanCount(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0
  const n = Math.floor(v)
  return n < 1 ? 0 : Math.min(n, MAX_DOTS)
}

/**
 * The votes on an item, cleaned: voter id → dots, sorted by id. Whatever in
 * `votes` is not a vote is left out. Never throws, never reads a prototype.
 */
export function votesOf(it: unknown): Map<string, number> {
  const out = new Map<string, number>()
  const raw = it && typeof it === 'object' ? (it as { votes?: unknown }).votes : undefined
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  const keys = Object.keys(raw).filter(isVoterId).sort()
  for (const k of keys) {
    if (out.size >= MAX_VOTERS) break
    const n = cleanCount((raw as Record<string, unknown>)[k])
    if (n) out.set(k, n)
  }
  return out
}

/** All the dots on an item. */
export function voteTotal(it: unknown): number {
  let n = 0
  for (const v of votesOf(it).values()) n += v
  return n
}

/** The dots `voter` has on an item: their own entry, read directly, so a
 *  voter past the MAX_VOTERS counted for the badge still has every dot of
 *  theirs counted against their budget. */
export function votesBy(it: unknown, voter: string): number {
  if (!isVoterId(voter)) return 0
  const raw = it && typeof it === 'object' ? (it as { votes?: unknown }).votes : undefined
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Object.hasOwn(raw, voter)) return 0
  return cleanCount((raw as Record<string, unknown>)[voter])
}

/** A key that may be copied into a fresh object without touching its
 *  prototype. */
export const isPlainKey = (k: string): boolean => !FORBIDDEN_KEYS.has(k)

