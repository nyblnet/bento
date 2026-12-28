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
//   3. THE PATH ONLY MOVES FORWARD. After a page its jumps, then its `next`,
//      choose where to go; a destination that is not a LATER page (itself,
//      an earlier one, a missing one) is ignored and the next rule decides,
//      so a loop cannot exist. A page off the path is hidden (rule 2).
//   4. A CALCULATION READS WHAT IS SHOWN. A variable (`doc.vars`) is its
//      start plus what the SHOWN answers add, so a page off the path adds
//      nothing (rule 2); a condition on a variable reads only the answers
//      before it, like a condition on a question (rule 1).
//   5. NOTHING HERE TRUSTS A SHAPE. The document came from a file and the
//      answers may have come from a stranger: a malformed condition is false,
//      a wrong-typed answer is no answer.

import {
  ADD_ANSWER_TYPES, ADD_KEYS, HAS_OPTIONS, ITEM_TYPES, MAX_ADD, MAX_ENDINGS, MAX_JUMPS, MAX_TEXT_ANSWER, MAX_VARS, OPTION_TYPES, OTHER_ID, OTHER_TYPES,
  RATING_DEFAULT_MAX, RATING_MAX_MAX, RATING_MIN_MAX, SUBMIT, VAR_TOKEN_RE, isRealDate, isSafeId, otherKey, recallRefs, varOfRef,
} from './model.ts'
import type { Answer, Answers, Cond, Ending, FormDoc, Item, MatrixAnswer, ShowIf, Var } from './model.ts'
import type { ItemScore, Lint, LintCode, Problem, Score } from './contract.ts'
import { dateRange, minLengthOf, patternMatches, patternUnusable, pickRange } from './rules.ts'
import { MAX_ANSWERS_BYTES, acceptsFile, answersBytes, fileMax, isSignature, readFile } from './attach.ts'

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

/** Whether this question offers "Other" (choice and multi only). */
export const hasOther = (item: Item): boolean => item.other === true && OTHER_TYPES.includes(item.type)

/** What a choice or multi may be answered with: its options, and the reserved
 *  "Other" id when the question offers it. */
const choiceIds = (item: Item): Set<string> => {
  const ids = optionIds(item)
  if (hasOther(item)) ids.add(OTHER_ID)
  return ids
}

/** The top of a rating: 1..max, default 5; a max outside 3..10 is the default. */
export function ratingMax(item: Item): number {
  const max = int(item.max, RATING_DEFAULT_MAX)
  return max < RATING_MIN_MAX || max > RATING_MAX_MAX ? RATING_DEFAULT_MAX : max
}

const rowsOf = (item: Item): string[] => (Array.isArray(item.rows) ? item.rows : []).map((r) => r.id)

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** A ranking is every option id exactly once, in the respondent's order. */
function isPermutation(item: Item, v: unknown): v is string[] {
  const ids = optionIds(item)
  return Array.isArray(v) && ids.size > 0 && v.length === ids.size && new Set(v).size === ids.size &&
    v.every((x) => typeof x === 'string' && ids.has(x))
}

/** The usable part of a matrix answer: known rows, known columns, in the
 *  item's row order. Read by own keys only. */
function cleanMatrix(item: Item, v: unknown): MatrixAnswer | undefined {
  if (!isPlain(v)) return undefined
  const cols = optionIds(item)
  const out: MatrixAnswer = {}
  let n = 0
  for (const row of rowsOf(item)) {
    const x = own(v, row)
    if (item.multiple === true) {
      if (!Array.isArray(x)) continue
      const kept = [...new Set(x.filter((c): c is string => typeof c === 'string' && cols.has(c)))]
      if (kept.length) { out[row] = kept; n++ }
    } else if (typeof x === 'string' && cols.has(x)) { out[row] = x; n++ }
  }
  return n ? out : undefined
}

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
    case 'time':
    case 'email':
    case 'url':
    case 'phone':
      // kept even when malformed, so validate can say what is wrong with it
      return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined
    case 'hidden':
      // what the link carried, as text; never more than an answer may hold
      return typeof v === 'string' && v.trim() !== '' && v.length <= MAX_TEXT_ANSWER ? v : undefined
    case 'yesno':
      return v === 'yes' || v === 'no' ? v : undefined
    case 'consent':
      // agreement is the only answer there is; not agreeing is no answer
      return v === 'yes' ? v : undefined
    case 'rating': {
      const n = toNum(v)
      return Number.isInteger(n) && n >= 1 && n <= ratingMax(item) ? n : undefined
    }
    case 'ranking':
      return isPermutation(item, v) ? v : undefined
    case 'matrix':
      return cleanMatrix(item, v)
    case 'choice':
    case 'dropdown':
      return typeof v === 'string' && choiceIds(item).has(v) ? v : undefined
    case 'multi': {
      if (!Array.isArray(v)) return undefined
      const ids = choiceIds(item)
      const kept = [...new Set(v.filter((x): x is string => typeof x === 'string' && ids.has(x)))]
      return kept.length ? kept : undefined
    }
    case 'signature':
      return isSignature(v) ? v : undefined
    case 'file':
      // exactly a file answer (attach.ts), passed on as it was read
      return readFile(v) ? v as MatrixAnswer : undefined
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
  // a matrix or a ranking is not one value: only answered / empty read them
  if (item.type === 'matrix' || item.type === 'ranking' || isPlain(a)) return false
  // an option is named by its id, exactly; free text compares the way a person reads it
  if (Array.isArray(a)) return a.length === 1 && a[0] === String(v)
  return OPTION_TYPES.includes(item.type) ? a === String(v) : norm(a) === norm(String(v))
}

function holds(c: unknown, known: Known, doc: FormDoc): boolean {
  if (!c || typeof c !== 'object') return false
  const { q, op, v } = c as Cond
  const vid = varOfRef(q)
  if (vid !== undefined) return varHolds(doc, known, vid, op, v)
  const hit = typeof q === 'string' ? known.get(q) : undefined
  switch (op) {
    case 'answered': return !!hit
    case 'empty': return !hit
    case 'is': return !!hit && equals(hit.item, hit.value, v)
    case 'isNot': return !hit || !equals(hit.item, hit.value, v)
    case 'has':
      if (!hit || (typeof v !== 'string' && typeof v !== 'number')) return false
      if (hit.item.type === 'matrix' || hit.item.type === 'ranking') return false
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

function shown(showIf: unknown, known: Known, doc: FormDoc): boolean {
  if (!showIf || typeof showIf !== 'object') return true
  const { all, any } = showIf as ShowIf
  if (Array.isArray(all) && !all.every((c) => holds(c, known, doc))) return false
  if (Array.isArray(any) && any.length && !any.some((c) => holds(c, known, doc))) return false
  return true
}

/** The index of the page to go to after page `i` (rule 3): the first jump
 *  that holds and names a later page, else `next` when it names one, else
 *  the page after. `pages.length` means Submit. */
function after(doc: FormDoc, i: number, known: Known): number {
  const pages = doc.pages
  const page = pages[i]
  const dest = (to: unknown): number | undefined => {
    if (to === SUBMIT) return pages.length
    if (typeof to !== 'string') return undefined
    const j = pages.findIndex((p) => p.id === to)
    return j > i ? j : undefined
  }
  if (Array.isArray(page.jumps)) {
    for (const jump of page.jumps.slice(0, MAX_JUMPS)) {
      if (!isPlain(jump) || !isPlain(jump.if)) continue
      const to = dest(jump.to)
      if (to !== undefined && shown(jump.if, known, doc)) return to
    }
  }
  return dest(page.next) ?? i + 1
}

/** One walk along the respondent's path: what is shown, the pages visited in
 *  order, and the usable answers of the shown questions (rule 1: `known`
 *  only ever holds what came before). */
function walk(doc: FormDoc, answers: Answers): { ids: Set<string>; path: string[]; known: Known; others: Map<string, string> } {
  const ids = new Set<string>()
  const path: string[] = []
  const known: Known = new Map()
  /** item id -> the text typed beside "Other", only while "Other" is chosen */
  const others = new Map<string, string>()
  const given = answers && typeof answers === 'object' ? answers : {}
  // `after` only ever moves forward, so this ends
  for (let i = 0; i < doc.pages.length; ) {
    const page = doc.pages[i]
    // a page whose own condition fails passes the walk on to the page after it
    if (!shown(page.showIf, known, doc)) { i++; continue }
    ids.add(page.id)
    path.push(page.id)
    for (const item of page.items) {
      if (!shown(item.showIf, known, doc)) continue
      ids.add(item.id)
      const value = cleanAnswer(item, own(given, item.id))
      if (value === undefined) continue
      known.set(item.id, { item, value })
      if (hasOther(item) && (Array.isArray(value) ? value.includes(OTHER_ID) : value === OTHER_ID)) {
        const text = own(given, otherKey(item.id))
        if (typeof text === 'string' && text.trim() !== '') others.set(item.id, text)
      }
    }
    i = after(doc, i, known)
  }
  return { ids, path, known, others }
}

/** The ids of the pages the respondent visits for these answers, in order. */
export function pathOf(doc: FormDoc, answers: Answers): string[] {
  return walk(doc, answers).path
}

/** The endings that are well-formed enough to show, at most MAX_ENDINGS. */
const endingsOf = (doc: FormDoc): Ending[] =>
  (Array.isArray(doc.endings) ? doc.endings : []).slice(0, MAX_ENDINGS)
    .filter((e): e is Ending => isPlain(e) && typeof e.id === 'string' && typeof e.text === 'string')

/** The ending these answers reach: the first whose condition holds, reading
 *  only the answers on the path. undefined = the confirmation message. */
export function endingFor(doc: FormDoc, answers: Answers): Ending | undefined {
  const { known } = walk(doc, answers)
  return endingsOf(doc).find((e) => shown(e.showIf, known, doc))
}

/** The ids of the pages AND items shown for these answers. */
export function visibleIds(doc: FormDoc, answers: Answers): Set<string> {
  return walk(doc, answers).ids
}

/** Only the answers a response should carry: to shown questions, of the right
 *  type, unknown options removed, empty values dropped. The text beside
 *  "Other" travels under otherKey(id), and only while "Other" is chosen. */
export function cleanAnswers(doc: FormDoc, answers: Answers): Answers {
  const out: Answers = {}
  const { known, others } = walk(doc, answers)
  for (const [id, { value }] of known) {
    out[id] = value
    const text = others.get(id)
    if (text !== undefined) out[otherKey(id)] = text
  }
  return out
}

/** The text a stored response carries beside "Other" for this question, or
 *  undefined when "Other" was not chosen (or the question does not offer it). */
export function otherText(item: Item, answers: unknown): string | undefined {
  if (!hasOther(item) || !isPlain(answers)) return undefined
  const a = cleanAnswer(item, own(answers, item.id))
  if (!(Array.isArray(a) ? a.includes(OTHER_ID) : a === OTHER_ID)) return undefined
  const text = own(answers, otherKey(item.id))
  return typeof text === 'string' && text.trim() !== '' ? text : undefined
}

// ───────────────────────────────────────────────────────────────── calculations

/** The variables that are well-formed enough to compute, at most MAX_VARS,
 *  each id once. */
export function varsList(doc: FormDoc): Var[] {
  const seen = new Set<string>()
  return (Array.isArray(doc.vars) ? doc.vars : []).slice(0, MAX_VARS).filter((v): v is Var => {
    if (!isPlain(v) || !isSafeId(v.id) || seen.has(v.id)) return false
    seen.add(v.id)
    return true
  })
}

const addable = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= MAX_ADD

/** Twelve significant digits: what float sums such as 0.1 + 0.2 should have
 *  been. The value a condition compares and the results show. */
export const roundVar = (n: number): number => (Number.isFinite(n) ? Number(n.toPrecision(12)) : 0)

/** What one answer adds: [map, multiplier] pairs, read by own keys. */
function addsFor(item: Item, value: Answer): Array<[unknown, number]> {
  const out: Array<[unknown, number]> = []
  if (OPTION_TYPES.includes(item.type)) {
    const ids = new Set(Array.isArray(value) ? value : [value])
    for (const o of Array.isArray(item.options) ? item.options : []) if (isPlain(o) && ids.has(o.id)) out.push([o.add, 1])
  } else if (item.type === 'yesno') {
    out.push([value === 'yes' ? item.addYes : value === 'no' ? item.addNo : undefined, 1])
  } else if (ADD_ANSWER_TYPES.includes(item.type) && typeof value === 'number') {
    out.push([item.addAnswer, value])
  }
  return out
}

/** Every variable's value over these (item, answer) pairs. */
function sumVars(doc: FormDoc, pairs: Iterable<{ item: Item; value: Answer }>): Record<string, number> {
  const vars = varsList(doc)
  const total = new Map<string, number>(vars.map((v) => [v.id, addable(v.start) ? v.start : 0]))
  for (const { item, value } of pairs) {
    for (const [map, times] of addsFor(item, value)) {
      if (!isPlain(map)) continue
      for (const id of total.keys()) {
        const n = own(map, id)
        if (!addable(n)) continue
        const add = n * times
        if (Number.isFinite(add)) total.set(id, (total.get(id) as number) + add)
      }
    }
  }
  const out: Record<string, number> = {}
  for (const [id, n] of total) out[id] = roundVar(n)
  return out
}

function varHolds(doc: FormDoc, known: Known, id: string, op: unknown, v: unknown): boolean {
  const n = toNum(v)
  if (!Number.isFinite(n) || (op !== 'is' && op !== 'lt' && op !== 'gt')) return false
  const vars = sumVars(doc, known.values())
  if (!Object.hasOwn(vars, id)) return false
  const x = vars[id]
  return op === 'is' ? x === roundVar(n) : op === 'lt' ? x < n : x > n
}

/** Each variable's value for these answers (rule 4): its start plus what the
 *  answers on the respondent's path add. Keyed by variable id. */
export function varsOf(doc: FormDoc, answers: Answers): Record<string, number> {
  return sumVars(doc, walk(doc, answers).known.values())
}

/** The same over a STORED response, without re-running the logic: what was
 *  collected is what counts (results.ts rule 3). A response only ever holds
 *  answers that were shown, so for an unchanged form the two agree. */
export function storedVars(doc: FormDoc, answers: unknown): Record<string, number> {
  const pairs: Array<{ item: Item; value: Answer }> = []
  if (isPlain(answers)) {
    for (const page of doc.pages) for (const item of page.items) {
      const value = cleanAnswer(item, own(answers, item.id))
      if (value !== undefined) pairs.push({ item, value })
    }
  }
  return sumVars(doc, pairs)
}

/** `{{var:<id>}}` in an ending or the confirmation, filled in with `show`'s
 *  words for the value; an unknown variable reads as `blank`. The result is
 *  plain text for textContent. */
export function fillVars(text: string, vals: Record<string, number> | undefined, show: (n: number) => string, blank = '___'): string {
  if (!text.includes('{{var:')) return text
  return text.replace(new RegExp(VAR_TOKEN_RE.source, 'g'), (_m, id: string) =>
    vals && Object.hasOwn(vals, id) && typeof vals[id] === 'number' ? show(vals[id]) : blank)
}

/** The variable ids a text shows, in order. */
export const varTokens = (text: unknown): string[] =>
  typeof text === 'string' ? [...text.matchAll(new RegExp(VAR_TOKEN_RE.source, 'g'))].map((m) => m[1]) : []

// ───────────────────────────────────────────────────────────────── validation

/** A real calendar date written YYYY-MM-DD (the value of a date input). */
export { isRealDate }

const isBlank = (v: unknown): boolean =>
  v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0) ||
  (isPlain(v) && Object.keys(v).length === 0)

// The four checks below are FORMAT checks only. They say an answer is shaped
// like a time, an address or a number; they cannot say that the mailbox
// exists, the page loads or the phone rings.

/** HH:MM on a 24-hour clock (the value of a time input). */
export const isTime = (s: string): boolean => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)

/** Something@something.something, with no spaces. Format only. */
export const isEmail = (s: string): boolean => s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)

/** An http or https address that URL can parse. Format only; never fetched. */
export function isWebUrl(s: string): boolean {
  if (s.length > 2000 || /\s/.test(s)) return false
  try {
    const u = new URL(s)
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== ''
  } catch { return false }
}

/** Digits, spaces, + - ( ), and at least six digits. Format only. */
export const isPhone = (s: string): boolean =>
  s.length <= 40 && /^[\d\s+\-()]+$/.test(s) && (s.match(/\d/g) ?? []).length >= 6

function matrixProblem(item: Item, v: unknown): Problem['code'] | null {
  if (!isPlain(v)) return 'badOption'
  const rows = rowsOf(item)
  const cols = optionIds(item)
  const known = new Set(rows)
  for (const k of Object.keys(v)) {
    const x = v[k]
    if (!known.has(k)) return 'badOption'
    const ok = item.multiple === true
      ? Array.isArray(x) && x.length > 0 && x.every((c) => typeof c === 'string' && cols.has(c))
      : typeof x === 'string' && cols.has(x)
    if (!ok) return 'badOption'
  }
  // required means every row, not any row
  return item.required && rows.some((r) => !Object.hasOwn(v, r)) ? 'required' : null
}

function problemOf(item: Item, v: unknown): Problem['code'] | null {
  switch (item.type) {
    case 'text':
    case 'paragraph': {
      // a non-string is no answer at all, not a long one
      if (typeof v !== 'string') return item.required ? 'required' : null
      const cap = typeof item.maxLength === 'number' && Number.isInteger(item.maxLength) && item.maxLength > 0
        ? Math.min(item.maxLength, MAX_TEXT_ANSWER) : MAX_TEXT_ANSWER
      if (v.length > cap) return 'tooLong'
      // characters as a person counts them: code points, not UTF-16 units
      const min = minLengthOf(item)
      if (min !== null && [...v.trim()].length < min) return 'tooShort'
      return patternMatches(item, v) ? null : 'noMatch'
    }
    case 'number': {
      const n = toNum(v)
      if (!Number.isFinite(n)) return 'notNumber'
      if (item.integer === true && !Number.isInteger(n)) return 'notInteger'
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
    case 'date': {
      if (typeof v !== 'string' || !isRealDate(v.trim())) return 'badDate'
      const { min, max } = dateRange(item)
      return min !== null && v.trim() < min ? 'tooEarly' : max !== null && v.trim() > max ? 'tooLate' : null
    }
    case 'time':
      return typeof v === 'string' && isTime(v.trim()) ? null : 'badTime'
    case 'email':
      return typeof v === 'string' && isEmail(v.trim()) ? null : 'badEmail'
    case 'url':
      return typeof v === 'string' && isWebUrl(v.trim()) ? null : 'badUrl'
    case 'phone':
      return typeof v === 'string' && isPhone(v.trim()) ? null : 'badPhone'
    case 'yesno':
      return v === 'yes' || v === 'no' ? null : 'badOption'
    case 'consent':
      return v === 'yes' ? null : 'badOption'
    case 'rating': {
      const n = toNum(v)
      if (!Number.isInteger(n)) return 'notNumber'
      return n < 1 ? 'tooSmall' : n > ratingMax(item) ? 'tooLarge' : null
    }
    case 'ranking':
      return isPermutation(item, v) ? null : 'badOption'
    case 'matrix':
      return matrixProblem(item, v)
    case 'choice':
    case 'dropdown':
      return typeof v === 'string' && choiceIds(item).has(v) ? null : 'badOption'
    case 'multi': {
      const ids = choiceIds(item)
      if (!Array.isArray(v) || !v.every((x) => typeof x === 'string' && ids.has(x))) return 'badOption'
      const { min, max } = pickRange(item, ids.size)
      const n = new Set(v).size
      return min !== null && n < min ? 'tooFew' : max !== null && n > max ? 'tooMany' : null
    }
    case 'signature':
      return isSignature(v) ? null : 'badSignature'
    case 'file': {
      const f = readFile(v)
      if (!f) return 'badFile'
      if (!acceptsFile(item, f.name, f.type)) return 'fileType'
      return f.size > fileMax(item) ? 'fileTooLarge' : null
    }
    default:
      return null
  }
}

/** "Other" is chosen: its text has to say what the other thing is. */
function otherProblem(item: Item, v: unknown, text: unknown): Problem['code'] | null {
  if (!hasOther(item) || !(Array.isArray(v) ? v.includes(OTHER_ID) : v === OTHER_ID)) return null
  if (typeof text !== 'string' || text.trim() === '') return 'otherEmpty'
  return text.length > MAX_TEXT_ANSWER ? 'tooLong' : null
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
      // a note takes no answer; neither does a type this build does not know
      // (fill mode shows its label and no control, so it could never be given
      // one). A hidden field has no control either: nobody could fix it.
      if (item.type === 'note' || item.type === 'hidden' || !(ITEM_TYPES as readonly string[]).includes(item.type) || !ids.has(item.id)) continue
      const v = own(given, item.id)
      const code = isBlank(v)
        ? (item.required ? 'required' : null)
        : problemOf(item, v) ?? otherProblem(item, v, own(given, otherKey(item.id)))
      if (code) out.push({ item: item.id, code })
    }
  }
  // Every file fits its question, but together they may not fit one sealed
  // response: the last file answered is the one to take out.
  if (answersBytes(cleanAnswers(doc, answers)) > MAX_ANSWERS_BYTES) {
    const files = allShown(doc, ids).filter((i) => i.type === 'file' && readFile(own(given, i.id)))
    const last = files[files.length - 1]
    if (last && !out.some((p) => p.item === last.id)) out.push({ item: last.id, code: 'filesTooLarge' })
  }
  return out
}

const allShown = (doc: FormDoc, ids: Set<string>): Item[] => doc.pages.flatMap((p) => p.items).filter((i) => ids.has(i.id))

// ───────────────────────────────────────────────────────────────── scoring

const keyOf = (item: Item): string[] | null =>
  Array.isArray(item.correct) && item.correct.length && item.correct.every((c) => typeof c === 'string')
    ? item.correct : null

function isRight(item: Item, key: string[], a: Answer | undefined): boolean {
  if (a === undefined) return false
  // an order and a grid have no single right answer to compare with
  if (item.type === 'ranking' || item.type === 'matrix' || item.type === 'signature' || item.type === 'file' || isPlain(a)) return false
  if (Array.isArray(a)) {
    const want = new Set(key)
    return a.length === want.size && a.every((x) => want.has(x))
  }
  if (typeof a === 'number') return key.some((c) => c.trim() !== '' && Number(c) === a)
  if (OPTION_TYPES.includes(item.type)) return key.includes(a)
  // a date is text here: it is right when it reads the same
  return key.some((c) => norm(c) === norm(a))
}

/** What the author wrote for this outcome, when they wrote anything. */
function feedbackOf(item: Item, right: boolean): string | undefined {
  const v: unknown = right ? item.feedbackRight : item.feedbackWrong
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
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
      const said = feedbackOf(item, right)
      if (said) per[item.id].feedback = said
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
      if (varOfRef(condQ(c)) !== undefined) continue // calcLint's
      const where = c && typeof c === 'object' && typeof c.q === 'string' ? at.get(c.q) : undefined
      if (where === undefined) say('condMissing', owner)
      else if (where >= pos) say('condLater', owner)
    }
  }

  // a recall token reads backwards only, like a condition (recall.ts rule 1);
  // `pos` null is the confirmation message, after every question
  const recalls = (text: unknown, owner: string | undefined, pos: number | null): void => {
    for (const id of recallRefs(text)) {
      const where = at.get(id)
      if (where === undefined) say('recallMissing', owner)
      else if (pos !== null && where >= pos) say('recallLater', owner)
    }
  }
  const params = new Set<string>()

  let pos = 0
  for (const page of doc.pages) {
    // a page is decided before any of its own questions is read
    conds(page.showIf, page.id, pos)
    for (const item of page.items) {
      recalls(item.label, item.id, pos)
      recalls(item.help, item.id, pos)
      if (item.type === 'hidden') {
        // a hidden field is named by its param; its label stays empty on purpose
        // a name that is another item's id would fill that item instead (recall.ts prefillAnswers)
        if (!isSafeId(item.param)) say('noParam', item.id)
        else if (params.has(item.param) || (at.has(item.param) && item.param !== item.id)) say('paramTaken', item.id)
        else params.add(item.param)
      } else if (item.type !== 'note') {
        if (typeof item.label !== 'string' || !item.label.trim()) say('noLabel', item.id)
        if (HAS_OPTIONS.includes(item.type) && (Array.isArray(item.options) ? item.options.length : 0) < 2) say('fewOptions', item.id)
        if (item.type === 'matrix' && !rowsOf(item).length) say('noRows', item.id)
        if ((item.type === 'text' || item.type === 'paragraph') && patternUnusable(item)) say('badPattern', item.id)
      }
      conds(item.showIf, item.id, pos)
      pos++
    }
  }
  flowLint(doc, at, say)
  // a condition on an option that is gone no longer tests anything; an ending recalls like the confirmation does
  const byId = new Map(doc.pages.flatMap((p) => p.items).map((i) => [i.id, i]))
  const gone = (showIf: unknown, owner: string): void => {
    for (const c of condsOf(showIf)) {
      const q = byId.get(condQ(c) ?? '')
      const v = (c as Cond).v
      const op = (c as Cond).op
      if (q && op !== 'answered' && op !== 'empty' && OPTION_TYPES.includes(q.type) && typeof v === 'string' && v && !choiceIds(q).has(v)) say('condOption', owner)
    }
  }
  for (const page of doc.pages) {
    gone(page.showIf, page.id)
    for (const j of Array.isArray(page.jumps) ? page.jumps : []) if (isPlain(j)) gone(j.if, page.id)
    for (const item of page.items) gone(item.showIf, item.id)
  }
  for (const e of Array.isArray(doc.endings) ? doc.endings : []) {
    if (!isPlain(e) || typeof e.id !== 'string') continue
    gone(e.showIf, e.id)
    recalls(e.title, e.id, null)
    recalls(e.text, e.id, null)
  }
  calcLint(doc, say)
  recalls(doc.settings?.confirm, undefined, null)
  return out
}

/**
 * The calculation warnings: a condition, a `{{var:…}}` token or an add map
 * naming a variable that is not there (varMissing; `item` = the question,
 * page or ending, none for the confirmation message), and a variable no
 * answer changes (varUnused; `item` = the variable's id).
 */
function calcLint(doc: FormDoc, say: (code: LintCode, item?: string) => void): void {
  const ids = new Set(varsList(doc).map((v) => v.id))
  const changed = new Set<string>()
  const adds = (map: unknown, owner: string): void => {
    if (!isPlain(map)) return
    for (const k of Object.keys(map)) {
      if (!ids.has(k)) say('varMissing', owner)
      else if (addable(map[k]) && map[k] !== 0) changed.add(k)
    }
  }
  const refs = (showIf: unknown, owner: string): void => {
    for (const c of condsOf(showIf)) {
      const id = varOfRef(condQ(c))
      if (id !== undefined && !ids.has(id)) say('varMissing', owner)
    }
  }
  for (const page of doc.pages) {
    refs(page.showIf, page.id)
    for (const jump of Array.isArray(page.jumps) ? page.jumps : []) if (isPlain(jump)) refs(jump.if, page.id)
    for (const item of page.items) {
      refs(item.showIf, item.id)
      for (const key of ADD_KEYS) adds(item[key], item.id)
      for (const o of Array.isArray(item.options) ? item.options : []) if (isPlain(o)) adds(o.add, item.id)
    }
  }
  for (const e of Array.isArray(doc.endings) ? doc.endings : []) {
    if (!isPlain(e) || typeof e.id !== 'string') continue
    refs(e.showIf, e.id)
    if ([...varTokens(e.title), ...varTokens(e.text)].some((id) => !ids.has(id))) say('varMissing', e.id)
  }
  if (varTokens(doc.settings?.confirm).some((id) => !ids.has(id))) say('varMissing')
  for (const v of varsList(doc)) if (!changed.has(v.id)) say('varUnused', v.id)
}

/** Whether an add map holds anything for this variable (the builder's view). */
export const addsTo = (map: unknown, id: string): number | undefined => {
  if (!isPlain(map)) return undefined
  const n = own(map, id)
  return addable(n) ? n : undefined
}

const condsOf = (showIf: unknown): unknown[] => {
  if (!isPlain(showIf)) return []
  const { all, any } = showIf as ShowIf
  return [...(Array.isArray(all) ? all : []), ...(Array.isArray(any) ? any : [])]
}
const condQ = (c: unknown): string | undefined => (isPlain(c) && typeof c.q === 'string' ? c.q : undefined)

/**
 * The branching warnings: a jump or `next` to a page that is missing, or is
 * this page or an earlier one (logic ignores it); a jump condition on a
 * question after the page (it reads as unanswered there); an ending
 * condition on a missing question; and a page no path reaches. The last is
 * best effort: a jump is assumed able to go either way, and a page with a
 * condition of its own may be passed over to the one after it.
 */
function flowLint(doc: FormDoc, at: Map<string, number>, say: (code: LintCode, item?: string) => void): void {
  const pages = doc.pages
  const reach = new Set<number>([])
  const land = (j: number): void => {
    for (; j < pages.length; j++) {
      reach.add(j)
      if (!condsOf(pages[j].showIf).length) return
    }
  }
  land(0)
  let end = 0
  pages.forEach((page, i) => {
    end += page.items.length
    const dest = (to: unknown): number | undefined => {
      if (to === SUBMIT) return pages.length
      const j = pages.findIndex((p) => p.id === to)
      if (j < 0) { say('flowMissing', page.id); return undefined }
      if (j <= i) { say('flowBack', page.id); return undefined }
      return j
    }
    const next = page.next === undefined ? undefined : dest(page.next)
    const targets: number[] = [next ?? i + 1]
    for (const jump of Array.isArray(page.jumps) ? page.jumps : []) {
      if (!isPlain(jump)) continue
      const to = dest(jump.to)
      if (to !== undefined) targets.push(to)
      for (const c of condsOf(jump.if)) {
        const q = condQ(c)
        if (varOfRef(q) !== undefined) continue // calcLint's
        const where = q === undefined ? undefined : at.get(q)
        if (where === undefined) say('flowCondMissing', page.id)
        else if (where >= end) say('flowCondLater', page.id)
      }
    }
    if (reach.has(i)) for (const j of targets) land(j)
  })
  pages.forEach((page, i) => { if (!reach.has(i)) say('pageUnreachable', page.id) })
  for (const e of Array.isArray(doc.endings) ? doc.endings : []) {
    if (!isPlain(e) || typeof e.id !== 'string') continue
    for (const c of condsOf(e.showIf)) {
      const q = condQ(c)
      if (varOfRef(q) !== undefined) continue // calcLint's
      if (q === undefined || !at.has(q)) say('endingCondMissing', e.id)
    }
  }
}
