// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Planning character-by-character typewriter runs for TextElement (and shared
// timing constants with CodeElement). Pure and DOM-free so
// scripts/test-slides-text-typewriter.ts exercises the exact pacing and
// morph-prefix rules present.ts runs.

export const TYPE_WRITER_DURATION_DEFAULT = 0.08
/** The fastest pace a deck may ask for. The one place it is written: the input
 *  field, its tooltip in every language, the schema (schema/slides.json is
 *  generated from it) and the show all read this constant. */
export const TYPE_WRITER_DURATION_MIN = 0.01
export const TYPE_WRITER_DURATION_MAX = 1
/** No typewriter run lasts longer than this; a long passage types faster. */
export const TYPE_WRITER_MAX_TOTAL = 6

/** Clamp a deck's `present.typeWriterSeconds` into the supported range. */
export function resolveTypeWriterSeconds(raw?: number): number {
  const v = typeof raw === 'number' && Number.isFinite(raw) ? raw : TYPE_WRITER_DURATION_DEFAULT
  return Math.min(TYPE_WRITER_DURATION_MAX, Math.max(TYPE_WRITER_DURATION_MIN, v))
}

/**
 * Does this element count its numbers up? Count-up and the typewriter each
 * rewrite the same words while they run, so an element runs one of them. The
 * inspector switches one off as the other goes on; in a file that holds both,
 * the typewriter runs.
 */
export function countsUp(fx?: { countUp?: boolean; typeWriter?: boolean }): boolean {
  return !!fx?.countUp && !fx.typeWriter
}

/**
 * Per-character delay and total run duration for `charCount` characters.
 * Short runs type at the authored pace; long runs speed up so the whole run
 * never exceeds `maxTotal` (6 s).
 */
export function typeWriterTiming(
  charCount: number,
  secondsPerChar: number = TYPE_WRITER_DURATION_DEFAULT,
  maxTotal: number = TYPE_WRITER_MAX_TOTAL,
): { perChar: number; totalDuration: number } {
  if (charCount <= 0) return { perChar: 0, totalDuration: 0 }
  const pace = resolveTypeWriterSeconds(secondsPerChar)
  const cap = Math.max(0, maxTotal)
  const perChar = Math.min(pace, cap / charCount)
  const totalDuration = Math.min(cap, perChar * charCount)
  return { perChar, totalDuration }
}

const graphemeSegmenter = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null

/**
 * Split text into user-perceived grapheme clusters so emoji, combining marks
 * and surrogate pairs are revealed atomically and never torn in half.
 */
export function segmentChars(text: string): string[] {
  if (!text) return []
  if (graphemeSegmenter) {
    const out: string[] = []
    for (const { segment } of graphemeSegmenter.segment(text)) out.push(segment)
    return out
  }
  return Array.from(text)
}

/** Length of the longest shared leading prefix between two unit sequences. */
export function commonPrefixUnits(fromUnits: readonly string[], toUnits: readonly string[]): number {
  const limit = Math.min(fromUnits.length, toUnits.length)
  let i = 0
  while (i < limit && fromUnits[i] === toUnits[i]) i++
  return i
}

export interface TextTypeWriterPlan {
  /** Number of leading graphemes kept visible immediately (0 on plain entry). */
  prefixCount: number
  /** Number of trailing graphemes to reveal one by one. */
  typeCount: number
  /** Total graphemes in the destination text (`prefixCount + typeCount`). */
  totalCount: number
  /** Seconds per typed grapheme. */
  perChar: number
  /** Total typing duration in seconds (capped at `TYPE_WRITER_MAX_TOTAL`). */
  totalDuration: number
  /** Graphemes kept visible immediately. */
  kept: string[]
  /** Graphemes typed out after `kept`. */
  typed: string[]
}

/**
 * Plan a typewriter run for plain text on slide entry or across a morph pair
 * `(fromPlainText, toPlainText)`.
 *
 * - Entry (`fromPlainText` omitted or empty): `prefixCount = 0`, all graphemes
 *   of `toPlainText` type out.
 * - Morph extension (`"Hello"` → `"Hello world"`): `"Hello"` stays steady,
 *   `" world"` types out.
 * - Morph mid-sentence change or shrink (`"Hello world"` → `"Hello bento"`,
 *   `"Hello wonderful world"` → `"Hello ok"`): the shared leading prefix stays
 *   steady and the new suffix types out from the divergence point.
 * - Identical text or pure prefix truncation (`"Hello world"` → `"Hello"`):
 *   `typeCount = 0`, `totalDuration = 0` — nothing needs to type.
 */
export function planTextTypeWriter(
  toPlainText: string,
  opts: {
    fromPlainText?: string
    secondsPerChar?: number
    maxTotal?: number
  } = {},
): TextTypeWriterPlan {
  const toChars = segmentChars(toPlainText)
  const fromChars = opts.fromPlainText ? segmentChars(opts.fromPlainText) : []
  const prefixCount = fromChars.length ? commonPrefixUnits(fromChars, toChars) : 0
  const kept = toChars.slice(0, prefixCount)
  const typed = toChars.slice(prefixCount)
  const typeCount = typed.length
  const { perChar, totalDuration } = typeWriterTiming(
    typeCount,
    opts.secondsPerChar ?? TYPE_WRITER_DURATION_DEFAULT,
    opts.maxTotal ?? TYPE_WRITER_MAX_TOTAL,
  )
  return {
    prefixCount,
    typeCount,
    totalCount: toChars.length,
    perChar,
    totalDuration,
    kept,
    typed,
  }
}

export interface UnitTypeWriterPlan {
  /** Number of leading unit keys (including structural keys) shared with `fromKeys`. */
  prefixKeyCount: number
  /** Number of non-structural reveal units after `prefixKeyCount` to type out. */
  typedUnitCount: number
  /** Seconds per typed unit. */
  perChar: number
  /** Total typing duration in seconds (capped at `maxTotal`). */
  totalDuration: number
}

/**
 * Plan over pre-tokenized DOM unit keys (graphemes, atomic math keys, and
 * structural block-break sentinels) so the DOM runner uses the exact same
 * prefix-diffing and timing rules as `planTextTypeWriter`.
 */
export function planUnitTypeWriter(
  toKeys: readonly string[],
  opts: {
    fromKeys?: readonly string[]
    secondsPerChar?: number
    maxTotal?: number
    isStructural?: (key: string) => boolean
  } = {},
): UnitTypeWriterPlan {
  const fromKeys = opts.fromKeys ?? []
  const prefixKeyCount = fromKeys.length ? commonPrefixUnits(fromKeys, toKeys) : 0
  const isStructural = opts.isStructural ?? (() => false)
  let typedUnitCount = 0
  for (let i = prefixKeyCount; i < toKeys.length; i++) {
    if (!isStructural(toKeys[i])) typedUnitCount++
  }
  const { perChar, totalDuration } = typeWriterTiming(
    typedUnitCount,
    opts.secondsPerChar ?? TYPE_WRITER_DURATION_DEFAULT,
    opts.maxTotal ?? TYPE_WRITER_MAX_TOTAL,
  )
  return { prefixKeyCount, typedUnitCount, perChar, totalDuration }
}
