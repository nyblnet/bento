// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What a form DOES with its answers: which questions are shown, which answers
// are acceptable, and (for a quiz) what they score. Pure functions over the
// document and an answers map; no DOM, no clock, no randomness, so fill mode,
// the owner's preview and the results view all reach the same verdict.
//
// Rules this module holds:
//
//   1. VISIBILITY IS DECIDED IN DOCUMENT ORDER. A condition reads only the
//      answers of questions that came EARLIER and are themselves shown. A
//      reference to a later, hidden or missing question reads as unanswered,
//      so a cycle cannot exist and a hidden answer can never steer the form.
//   2. A HIDDEN ANSWER DOES NOT EXIST. It is not validated, not scored and
//      not kept by cleanAnswers.
//   3. NOTHING HERE TRUSTS A SHAPE. The document came from a file and the
//      answers may have come from a stranger: a malformed condition is false,
//      a wrong-typed answer is no answer.

import { MAX_TEXT_ANSWER, OPTION_TYPES } from './model.ts'
import type { Answer, Answers, Cond, FormDoc, Item, ShowIf } from './model.ts'
import type { ItemScore, Lint, LintCode, Problem, Score } from './contract.ts'

// ───────────────────────────────────────────────────────────────── answers

const own = (o: object, k: string): unknown =>
  Object.hasOwn(o, k) ? (o as Record<string, unknown>)[k] : undefined

/** A number, or a string that is entirely one. Fill mode may hand over the
 *  text of an input, so numeric text counts; anything else is NaN. */
const toNum = (v: unknown): number => {
  if (typeof v === 'number') return v
  if (typeof v === 'string' && v.trim() !== '') return Number(v.trim())
  return NaN
}

const int = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isInteger(v) ? v : fallback

/** A scale's ends. Defaults 1..5; a range that cannot be walked falls back to
 *  the default rather than producing no steps (or a million of them). */
export function scaleRange(item: Item): { min: number; max: number } {
  const min = int(item.min, 1)
  const max = int(item.max, 5)
  return max < min || max - min > 100 ? { min: 1, max: 5 } : { min, max }
}

const optionIds = (item: Item): Set<string> =>
  new Set((Array.isArray(item.options) ? item.options : []).map((o) => o.id))

/**
 * One answer as its item understands it, or undefined when there is nothing
 * usable: the wrong type, an empty value, an option the item does not have, a
 * scale step off the scale. Conditions, scoring and the results all read
 * answers through this, so they agree on what "answered" means.
 */
export function cleanAnswer(item: Item, v: unknown): Answer | undefined {
  switch (item.type) {
    case 'text':
    case 'paragraph':
    case 'date':
      return typeof v === 'string' && v.trim() !== '' ? v : undefined
    case 'number': {
      const n = toNum(v)
      return Number.isFinite(n) ? n : undefined
    }
    case 'scale': {
      const n = toNum(v)
      const { min, max } = scaleRange(item)
      return Number.isInteger(n) && n >= min && n <= max ? n : undefined
    }
    case 'choice':
    case 'dropdown':
      return typeof v === 'string' && optionIds(item).has(v) ? v : undefined
    case 'multi': {
      if (!Array.isArray(v)) return undefined
      const ids = optionIds(item)
      const kept = [...new Set(v.filter((x): x is string => typeof x === 'string' && ids.has(x)))]
      return kept.length ? kept : undefined
    }
    default:
      return undefined
  }
}

// ───────────────────────────────────────────────────────────────── conditions

type Known = Map<string, { item: Item; value: Answer }>

const norm = (s: string): string => s.trim().toLowerCase()

function equals(item: Item, a: Answer, v: unknown): boolean {
  if (typeof v !== 'string' && typeof v !== 'number') return false
  if (typeof a === 'number') return a === toNum(v)
  // an option is named by its id, exactly; free text compares the way a person reads it
  if (Array.isArray(a)) return a.length === 1 && a[0] === String(v)
  return OPTION_TYPES.includes(item.type) ? a === String(v) : norm(a) === norm(String(v))
}

function holds(c: unknown, known: Known): boolean {
  if (!c || typeof c !== 'object') return false
  const { q, op, v } = c as Cond
  const hit = typeof q === 'string' ? known.get(q) : undefined
  switch (op) {
    case 'answered': return !!hit
    case 'empty': return !hit
    case 'is': return !!hit && equals(hit.item, hit.value, v)
    case 'isNot': return !hit || !equals(hit.item, hit.value, v)
    case 'has':
      if (!hit || (typeof v !== 'string' && typeof v !== 'number')) return false
      return Array.isArray(hit.value) ? hit.value.includes(String(v)) : hit.value === String(v)
    case 'lt':
    case 'gt': {
      const n = toNum(v)
      if (!hit || typeof hit.value !== 'number' || !Number.isFinite(n)) return false
      return op === 'lt' ? hit.value < n : hit.value > n
    }
    default: return false
  }
}

function shown(showIf: unknown, known: Known): boolean {
  if (!showIf || typeof showIf !== 'object') return true
  const { all, any } = showIf as ShowIf
  if (Array.isArray(all) && !all.every((c) => holds(c, known))) return false
  if (Array.isArray(any) && any.length && !any.some((c) => holds(c, known))) return false
  return true
}

/** One walk in document order: what is shown, and the usable answers of the
 *  shown questions (rule 1: `known` only ever holds what came before). */
function walk(doc: FormDoc, answers: Answers): { ids: Set<string>; known: Known } {
  const ids = new Set<string>()
  const known: Known = new Map()
  const given = answers && typeof answers === 'object' ? answers : {}
  for (const page of doc.pages) {
    if (!shown(page.showIf, known)) continue
    ids.add(page.id)
    for (const item of page.items) {
      if (!shown(item.showIf, known)) continue
      ids.add(item.id)
      const value = cleanAnswer(item, own(given, item.id))
      if (value !== undefined) known.set(item.id, { item, value })
    }
  }
  return { ids, known }
}

/** The ids of the pages AND items shown for these answers. */
export function visibleIds(doc: FormDoc, answers: Answers): Set<string> {
  return walk(doc, answers).ids
}

/** Only the answers a response should carry: to shown questions, of the right
 *  type, unknown options removed, empty values dropped. */
export function cleanAnswers(doc: FormDoc, answers: Answers): Answers {
  const out: Answers = {}
  for (const [id, { value }] of walk(doc, answers).known) out[id] = value
  return out
}

// ───────────────────────────────────────────────────────────────── validation

const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/** A real calendar date written YYYY-MM-DD (the value of a date input). */
export function isRealDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) return false
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
  if (y < 1 || mo < 1 || mo > 12 || d < 1) return false
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
  return d <= (mo === 2 && leap ? 29 : DAYS[mo - 1])
}

const isBlank = (v: unknown): boolean =>
  v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0)

function problemOf(item: Item, v: unknown): Problem['code'] | null {
  switch (item.type) {
    case 'text':
    case 'paragraph': {
      // a non-string is no answer at all, not a long one
      if (typeof v !== 'string') return item.required ? 'required' : null
      const cap = typeof item.maxLength === 'number' && Number.isInteger(item.maxLength) && item.maxLength > 0
        ? Math.min(item.maxLength, MAX_TEXT_ANSWER) : MAX_TEXT_ANSWER
      return v.length > cap ? 'tooLong' : null
    }
    case 'number': {
      const n = toNum(v)
      if (!Number.isFinite(n)) return 'notNumber'
      if (typeof item.min === 'number' && n < item.min) return 'tooSmall'
      if (typeof item.max === 'number' && n > item.max) return 'tooLarge'
      return null
    }
    case 'scale': {
      const n = toNum(v)
      if (!Number.isInteger(n)) return 'notNumber'
      const { min, max } = scaleRange(item)
      return n < min ? 'tooSmall' : n > max ? 'tooLarge' : null
    }
    case 'date':
      return typeof v === 'string' && isRealDate(v.trim()) ? null : 'badDate'
    case 'choice':
    case 'dropdown':
      return typeof v === 'string' && optionIds(item).has(v) ? null : 'badOption'
    case 'multi': {
      const ids = optionIds(item)
      return Array.isArray(v) && v.every((x) => typeof x === 'string' && ids.has(x)) ? null : 'badOption'
    }
    default:
      return null
  }
}

/** What stops these answers being submitted: at most one problem per shown
 *  question, in form order. Reads the RAW answers, because a bad value must
 *  be reported, not silently cleaned away. */
export function validate(doc: FormDoc, answers: Answers): Problem[] {
  const out: Problem[] = []
  const { ids } = walk(doc, answers)
  const given = answers && typeof answers === 'object' ? answers : {}
  for (const page of doc.pages) {
    for (const item of page.items) {
      if (item.type === 'note' || !ids.has(item.id)) continue
      const v = own(given, item.id)
      const code = isBlank(v) ? (item.required ? 'required' : null) : problemOf(item, v)
      if (code) out.push({ item: item.id, code })
    }
  }
  return out
}

// ───────────────────────────────────────────────────────────────── scoring

const keyOf = (item: Item): string[] | null =>
  Array.isArray(item.correct) && item.correct.length && item.correct.every((c) => typeof c === 'string')
    ? item.correct : null

function isRight(item: Item, key: string[], a: Answer | undefined): boolean {
  if (a === undefined) return false
  if (Array.isArray(a)) {
    const want = new Set(key)
    return a.length === want.size && a.every((x) => want.has(x))
  }
  if (typeof a === 'number') return key.some((c) => c.trim() !== '' && Number(c) === a)
  if (OPTION_TYPES.includes(item.type)) return key.includes(a)
  // a date is text here: it is right when it reads the same
  return key.some((c) => norm(c) === norm(a))
}

/** Grade the answers against the key in the document. null when the quiz is
 *  off or this copy carries no key (a form copy without instant feedback). */
export function score(doc: FormDoc, answers: Answers): Score | null {
  if (!doc.quiz?.on) return null
  let keyed = false
  const { ids, known } = walk(doc, answers)
  const per: Record<string, ItemScore> = {}
  let got = 0, max = 0
  for (const page of doc.pages) {
    for (const item of page.items) {
      const key = item.type === 'note' ? null : keyOf(item)
      if (!key) continue
      keyed = true
      if (!ids.has(item.id)) continue
      const points = typeof item.points === 'number' && Number.isFinite(item.points) && item.points >= 0 ? item.points : 1
      const right = isRight(item, key, known.get(item.id)?.value)
      per[item.id] = { got: right ? points : 0, max: points, right }
      got += right ? points : 0
      max += points
    }
  }
  return keyed ? { got, max, per } : null
}

// ───────────────────────────────────────────────────────────────── lint

/**
 * What the builder warns about. A condition on a page reports the page's id
 * in `item`. A condition naming a note counts as missing: a note has no
 * answer to test. One warning per place and code, however many conditions
 * share the fault.
 */
export function lint(doc: FormDoc): Lint[] {
  const out: Lint[] = []
  const said = new Set<string>()
  const say = (code: LintCode, item?: string): void => {
    const k = `${code}\n${item ?? ''}`
    if (said.has(k)) return
    said.add(k)
    out.push(item === undefined ? { code } : { item, code })
  }

  // where each question sits, so "later" is a comparison of positions
  const at = new Map<string, number>()
  let n = 0
  for (const page of doc.pages) for (const item of page.items) {
    if (item.type !== 'note') at.set(item.id, n)
    n++
  }
  if (!at.size) say('noQuestions')

  const conds = (showIf: unknown, owner: string, pos: number): void => {
    if (!showIf || typeof showIf !== 'object') return
    const { all, any } = showIf as ShowIf
    for (const c of [...(Array.isArray(all) ? all : []), ...(Array.isArray(any) ? any : [])]) {
      const where = c && typeof c === 'object' && typeof c.q === 'string' ? at.get(c.q) : undefined
      if (where === undefined) say('condMissing', owner)
      else if (where >= pos) say('condLater', owner)
    }
  }

  let pos = 0
  for (const page of doc.pages) {
    // a page is decided before any of its own questions is read
    conds(page.showIf, page.id, pos)
    for (const item of page.items) {
      if (item.type !== 'note') {
        if (typeof item.label !== 'string' || !item.label.trim()) say('noLabel', item.id)
        if (OPTION_TYPES.includes(item.type) && (Array.isArray(item.options) ? item.options.length : 0) < 2) say('fewOptions', item.id)
      }
      conds(item.showIf, item.id, pos)
      pos++
    }
  }
  return out
}
