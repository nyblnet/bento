// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Response validation rules and closing a form: the format fields, how a
// damaged one is repaired, and the pure tests fill mode, the builder and the
// results read. No DOM. The clock is always passed in, never read.
//
// The fields (all optional, all additive; an older build keeps them as
// unknown data and simply does not enforce them):
//
//   multi           minPick, maxPick   whole numbers >= 1 (both equal = exactly)
//   text/paragraph  minLength          a whole number of characters >= 1
//                   pattern            the author's regular expression SOURCE,
//                                      at most PATTERN_MAX characters, matched
//                                      against the WHOLE trimmed answer
//                   patternHint        the author's words shown on a mismatch
//   number          integer: true      whole numbers only
//   date            minDate, maxDate   YYYY-MM-DD, inclusive
//   settings        closed: true       the form takes no more responses
//                   closesAt           an ISO date-time after which it takes none
//                   closedMessage      what a closed form says instead
//
// Rules this module holds:
//
//   1. A PATTERN IS DATA, NEVER TRUSTED. It is compiled inside try/catch, with
//      the `u` flag, wrapped so it must match the whole answer. A pattern that
//      does not compile, that would escape its wrapping, or whose shape can
//      backtrack exponentially (a repeat around a group that itself varies,
//      by a repeat of no fixed count or an alternation; a back-reference) is
//      NOT USED: fill mode accepts the answer and the builder warns
//      ('badPattern'). It is never run on an answer longer than MAX_TEXT_ANSWER, nor on one longer than its shape
//      can read in about a tenth of a second (patternCap: a run of unbounded
//      repeats like `\d*\d*\d*x` backtracks polynomially); such an answer
//      is accepted unchecked. A shape that cannot read even CAP_FLOOR
//      characters in that time is not used at all.
//   2. A RULE CAN NEVER MAKE A FORM UNANSWERABLE. A minimum number of picks
//      larger than what the question offers asks for all of them.
//   3. REPAIRS live in model.ts parseDoc (the format): a value of the wrong
//      type or out of range is dropped and reported; a minimum above its
//      maximum drops both, since which one the author meant cannot be known.
//   4. CLOSING IS ADVISORY. It lives in each copy as it was when the copy was
//      made, and the respondent's clock decides `closesAt`. The owner's
//      results say which responses claim a time after closing, and that the
//      clock is the respondent's.

import { MAX_OPTIONS, MAX_TEXT_ANSWER, PATTERN_MAX, isRealDate } from './model.ts'
import type { FormDoc, Item } from './model.ts'

/** The builder's ready-made patterns. `custom` is the author's own. */
// Letters include the marks that complete them (Devanagari vowel signs,
// Arabic harakat, combining accents), and digits are any script's, so each
// preset works in any alphabet.
export const PATTERN_PRESETS = {
  digits: '\\p{Nd}+',
  letters: '[\\p{L}\\p{M}]+',
  alnum: '[\\p{L}\\p{M}\\p{Nd}]+',
} as const
export type PatternPreset = keyof typeof PATTERN_PRESETS

/** Which preset a pattern is, or 'custom'. */
export function presetOf(pattern: string): PatternPreset | 'custom' {
  for (const k of Object.keys(PATTERN_PRESETS) as PatternPreset[]) if (PATTERN_PRESETS[k] === pattern) return k
  return 'custom'
}

// ───────────────────────────────────────────────────────────────── patterns

/** A quantifier: its length in the source (with a lazy `?`), whether it
 *  repeats without bound, how many counts it chooses between, and whether it
 *  can repeat its atom more than once. */
interface Quant { len: number; open: boolean; span: number; many: boolean }

/** The quantifier at `i`, if any. */
function quantAt(p: string, i: number): Quant | null {
  const c = p[i]
  let q: Quant | null = null
  if (c === '*' || c === '+') q = { len: 1, open: true, span: 1, many: true }
  else if (c === '?') q = { len: 1, open: false, span: 2, many: false }
  else if (c === '{') {
    const m = /^\{(\d+)(,(\d*))?\}/.exec(p.slice(i))
    if (m) {
      const lo = Number(m[1])
      const open = m[2] !== undefined && m[3] === ''
      const hi = m[2] === undefined ? lo : open ? Infinity : Number(m[3])
      q = { len: m[0].length, open, span: open ? 1 : Math.max(1, hi - lo + 1), many: hi > 1 }
    }
  }
  if (q && p[i + q.len] === '?') q.len++
  return q
}

/** The most steps a pattern may take on one answer, as estimated by
 *  `patternCap`: about a tenth of a second in a phone's browser. */
const STEP_BUDGET = 1e7
/** A pattern whose estimate only allows answers shorter than this is not used. */
const CAP_FLOOR = 32

/**
 * A pattern's SHAPE, read without running it: null when it is not safe to run
 * on a stranger's text, else how many unbounded repeats it has (`open`) and
 * the product of its bounded choices (`fixed`), which `patternCap` turns into
 * the longest answer it may be run on.
 *
 * Not safe: unbalanced parentheses (the anchoring wrapper could be escaped),
 * a back-reference, or a group that varies inside (a repeat whose count is
 * not fixed, or an alternation) repeated more than once, the shapes that
 * backtrack exponentially (`(a+)+`, `(a|aa)*`, `(a{1,9}){1,9}`). Deliberately
 * conservative: a pattern it refuses can always be written in a safe way
 * (`[ab]+` for `(a|b)+`).
 */
export function patternShape(p: string): { open: number; fixed: number } | null {
  /** per open group: does it vary inside, and its alternatives so far */
  const stack: Array<{ vary: boolean; alts: number }> = [{ vary: false, alts: 1 }]
  let open = 0
  let fixed = 1
  /** a quantifier on a plain atom */
  const counted = (q: Quant): void => {
    if (q.open) open++
    else fixed *= q.span
  }
  let i = 0
  while (i < p.length) {
    const c = p[i]
    const top = stack[stack.length - 1]
    if (c === '\\') {
      const n = p[i + 1]
      if (n === undefined) return null
      // \1..\9 and \k<name> refer back to text already matched
      if (/[1-9]/.test(n) || n === 'k') return null
      i += 2
      // \p{..} / \u{..} carry their braces with them
      if ((n === 'p' || n === 'P' || n === 'u') && p[i] === '{') {
        const end = p.indexOf('}', i)
        if (end < 0) return null
        i = end + 1
      }
    } else if (c === '[') {
      // a character class is one atom; skip to its unescaped end
      let j = i + 1
      if (p[j] === '^') j++
      if (p[j] === ']') j++
      while (j < p.length && p[j] !== ']') j += p[j] === '\\' ? 2 : 1
      if (j >= p.length) return null
      i = j + 1
    } else if (c === '(') {
      stack.push({ vary: false, alts: 1 })
      i++
      if (p[i] === '?') {
        // (?: (?= (?! (?<= (?<! (?<name>
        const m = /^\?(?::|=|!|<=|<!|<[A-Za-z_$][\w$]*>)/.exec(p.slice(i))
        if (!m) return null
        i += m[0].length
      }
      continue
    } else if (c === ')') {
      if (stack.length < 2) return null
      const inner = stack.pop()!
      fixed *= inner.alts
      i++
      const q = quantAt(p, i)
      if (q) {
        if (q.many && inner.vary) return null
        counted(q)
        i += q.len
      }
      if (inner.vary || (q && (q.open || q.span > 1))) stack[stack.length - 1].vary = true
      continue
    } else if (c === '|') {
      top.vary = true
      top.alts++
      i++
      continue
    } else {
      i++
    }
    // a quantifier after an atom
    const q = quantAt(p, i)
    if (q) {
      if (q.open || q.span > 1) top.vary = true
      counted(q)
      i += q.len
    }
  }
  if (stack.length !== 1) return null
  fixed *= stack[0].alts
  return Number.isFinite(fixed) ? { open, fixed } : null
}

/**
 * The longest answer a pattern of this shape may be run on: `n` such that
 * fixed * n^open / open! stays within STEP_BUDGET (the backtracking a flat
 * run of `open` unbounded repeats can do), at most MAX_TEXT_ANSWER. An answer
 * longer than this is not checked against the pattern, like one past the
 * length cap. 0 when the shape is not safe or allows less than CAP_FLOOR.
 */
export function patternCap(p: string): number {
  const s = patternShape(p)
  if (!s) return 0
  if (s.open === 0) return s.fixed <= STEP_BUDGET ? MAX_TEXT_ANSWER : 0
  let fact = 1
  for (let k = 2; k <= s.open; k++) fact *= k
  const n = Math.floor(Math.pow((STEP_BUDGET * fact) / s.fixed, 1 / s.open))
  return n < CAP_FLOOR ? 0 : Math.min(n, MAX_TEXT_ANSWER)
}

/** Whether a pattern's shape is safe to run (see patternShape / patternCap). */
export const safeShape = (p: string): boolean => patternCap(p) > 0

const compiled = new Map<string, RegExp | null>()

/** The RegExp a pattern stands for, anchored to the whole answer, or null
 *  when it is not usable (rule 1). Cached by source. */
export function compilePattern(p: unknown): RegExp | null {
  if (typeof p !== 'string' || !p || p.length > PATTERN_MAX) return null
  const hit = compiled.get(p)
  if (hit !== undefined) return hit
  let re: RegExp | null = null
  if (safeShape(p)) {
    try { re = new RegExp(`^(?:${p})$`, 'u') } catch { re = null }
  }
  if (compiled.size > 256) compiled.clear()
  compiled.set(p, re)
  return re
}

/** Whether an item holds a pattern that will not be used. */
export const patternUnusable = (item: Item): boolean =>
  typeof item.pattern === 'string' && item.pattern !== '' && compilePattern(item.pattern) === null

/** Whether a text answer matches its item's pattern. True when there is no
 *  usable pattern (rule 1) or the answer is past the length cap, or past
 *  what the pattern's shape can read in good time (patternCap). */
export function patternMatches(item: Item, answer: string): boolean {
  const re = compilePattern(item.pattern)
  if (!re || answer.length > MAX_TEXT_ANSWER) return true
  // the shape bounds how long an answer the pattern can read in good time
  if (answer.trim().length > patternCap(item.pattern as string)) return true
  return re.test(answer.trim())
}

// ───────────────────────────────────────────────────────────────── reading rules

const posInt = (v: unknown, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max

/** A multi's pick limits as fill mode enforces them (rule 2): `min` is at
 *  most what the question offers. null for a bound that is not set. */
export function pickRange(item: Item, offered: number): { min: number | null; max: number | null } {
  const max = posInt(item.maxPick, MAX_OPTIONS + 1) ? item.maxPick : null
  let min = posInt(item.minPick, MAX_OPTIONS + 1) ? item.minPick : null
  if (min !== null && max !== null && min > max) return { min: null, max: null }
  if (min !== null && min > offered) min = offered > 0 ? offered : null
  return { min, max }
}

/** A text item's minimum length, or null. Never above its maximum. */
export function minLengthOf(item: Item): number | null {
  if (!posInt(item.minLength, MAX_TEXT_ANSWER)) return null
  if (posInt(item.maxLength, MAX_TEXT_ANSWER) && item.minLength > item.maxLength) return null
  return item.minLength
}

/** A date item's bounds, or null each. A minimum after the maximum is neither. */
export function dateRange(item: Item): { min: string | null; max: string | null } {
  const min = typeof item.minDate === 'string' && isRealDate(item.minDate) ? item.minDate : null
  const max = typeof item.maxDate === 'string' && isRealDate(item.maxDate) ? item.maxDate : null
  return min && max && min > max ? { min: null, max: null } : { min, max }
}

// ───────────────────────────────────────────────────────────────── closing

/** When the form closes, epoch ms, or null. */
export function closesAtMs(doc: FormDoc): number | null {
  const s = doc.settings?.closesAt
  if (typeof s !== 'string' || !s || s.length > 64) return null
  const n = Date.parse(s)
  return Number.isFinite(n) ? n : null
}

/** Whether the form takes no more responses at `now` (rule 4). */
export function isClosed(doc: FormDoc, now: number): boolean {
  if (doc.settings?.closed === true) return true
  const at = closesAtMs(doc)
  return at !== null && now >= at
}

/** Whether a response's (untrusted) time is after the form closed. */
export function afterClosing(doc: FormDoc, at: number): boolean {
  const end = closesAtMs(doc)
  return end !== null && Number.isFinite(at) && at >= end
}

// ───────────────────────────────────────────────────────────────── retyping

/** The rule fields, by the types that use them. */
const RULES_OF: Record<string, readonly string[]> = {
  multi: ['minPick', 'maxPick'],
  text: ['minLength', 'pattern', 'patternHint'],
  paragraph: ['minLength', 'pattern', 'patternHint'],
  number: ['integer'],
  date: ['minDate', 'maxDate'],
}

/** On a change of type: drop the rules the new type has no use for. */
export function dropRules(item: Item): void {
  const keep = RULES_OF[item.type] ?? []
  for (const k of new Set(Object.values(RULES_OF).flat())) if (!keep.includes(k)) delete item[k]
}
