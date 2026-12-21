// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Answer recall, hidden fields and prefill: the parts of a form that carry one
// answer into another place. Pure functions over the document; no DOM, no
// clock, no storage.
//
//   - RECALL. `{{<item id>}}` inside a question's label or help, a text
//     block, or the confirmation message is replaced, AT RENDER TIME, by the
//     respondent's earlier answer as words. The document keeps the raw token.
//   - HIDDEN FIELDS. An item of type `hidden` shows nothing; its value comes
//     from the link the form was opened with. Its name in that link is
//     `param` (its `label` stays empty, see DECISIONS.md 2026-12-21).
//   - PREFILL. The URL fragment `#<param or item id>=<value>&…` fills hidden
//     fields and some visible questions before the respondent starts.
//
// Rules this module holds:
//
//   1. RECALL READS BACKWARDS ONLY, like a condition (logic.ts rule 1): a
//      token naming a later question, a missing one, a text block or the item
//      itself reads as a blank. lint() reports it.
//   2. A RECALLED ANSWER IS TEXT. The result is a plain string for
//      textContent; nothing here or in its callers ever parses it as markup.
//   3. THE FRAGMENT IS A STRANGER'S DATA. It is bounded in length, in pairs
//      and per value, every value goes through cleanAnswer, and a key that
//      names nothing is ignored. Nothing writes the fragment back.

import { OPTION_TYPES, OTHER_ID, RECALL_RE, hasRecall, isSafeId, optionLabel, otherKey, recallRefs } from './model.ts'
import type { Answer, Answers, FormDoc, Item } from './model.ts'
import { cleanAnswer, hasOther, isRealDate, isTime } from './logic.ts'

// ───────────────────────────────────────────────────────────────── recall

/** What a token reads as when there is no earlier answer to show. */
export const RECALL_BLANK = '___'

/** A recalled answer longer than this is cut, with an ellipsis. */
export const RECALL_MAX = 200

/** The words recall needs that are not the author's (yes, no, "Other"): the
 *  caller passes them in its reader's language. */
export interface RecallWords { yes: string; no: string; other: string }
export const ENGLISH_WORDS: RecallWords = { yes: 'Yes', no: 'No', other: 'Other' }

export { RECALL_RE, hasRecall, recallRefs }

/** Every item's position in document order, notes included. */
export function positions(doc: FormDoc): Map<string, number> {
  const at = new Map<string, number>()
  let n = 0
  for (const page of doc.pages) for (const item of page.items) at.set(item.id, n++)
  return at
}

const cut = (s: string): string => (s.length > RECALL_MAX ? `${s.slice(0, RECALL_MAX)}…` : s)

/** One answer as words: option labels for choices (comma-joined for several),
 *  the number or text as given. '' when there is no usable answer. */
export function answerWords(item: Item, answers: Answers, words: RecallWords = ENGLISH_WORDS): string {
  const raw = Object.hasOwn(answers, item.id) ? answers[item.id] : undefined
  const a: Answer | undefined = cleanAnswer(item, raw)
  if (a === undefined) return ''
  const label = (id: string): string => {
    if (id === OTHER_ID && hasOther(item)) {
      const text = answers[otherKey(item.id)]
      return typeof text === 'string' && text.trim() ? text.trim() : words.other
    }
    return optionLabel(item, id)
  }
  switch (item.type) {
    case 'yesno': return a === 'yes' ? words.yes : words.no
    case 'consent': return words.yes
    case 'matrix': {
      if (!a || typeof a !== 'object' || Array.isArray(a)) return ''
      return (item.rows ?? []).filter((r) => Object.hasOwn(a, r.id)).map((r) => {
        const x = a[r.id]
        return `${r.label}: ${(Array.isArray(x) ? x : [x]).map(label).join(', ')}`
      }).join('; ')
    }
    case 'multi': {
      // in the item's order, however they were ticked; "Other" last
      if (!Array.isArray(a)) return ''
      const order = (item.options ?? []).map((o) => o.id)
      const rank = (id: string): number => { const i = order.indexOf(id); return i < 0 ? order.length : i }
      return [...a].sort((x, y) => rank(x) - rank(y)).map(label).join(', ')
    }
    default:
      if (Array.isArray(a)) return a.map(label).join(', ')
      if (typeof a === 'number') return String(a)
      if (typeof a === 'string') return OPTION_TYPES.includes(item.type) ? label(a) : a.trim()
      return ''
  }
}

/**
 * `text` with every token replaced by the answer it names, for a reader of
 * the item at position `at` (null: after every item, as the confirmation
 * message is). `answers` should be cleanAnswers' output, so that an answer to
 * a question that is not shown is never recalled (logic.ts rule 2).
 */
export function resolveRecall(doc: FormDoc, text: string, answers: Answers, at: number | null, words: RecallWords = ENGLISH_WORDS, pos = positions(doc)): string {
  if (!hasRecall(text)) return text
  const byId = new Map<string, Item>()
  for (const page of doc.pages) for (const item of page.items) byId.set(item.id, item)
  return text.replace(new RegExp(RECALL_RE.source, 'g'), (_m, id: string) => {
    const item = byId.get(id)
    const where = pos.get(id)
    if (!item || item.type === 'note' || where === undefined || (at !== null && where >= at)) return RECALL_BLANK
    return cut(answerWords(item, answers, words)) || RECALL_BLANK
  })
}

/** `text` with every token as a readable reference, `[Q2: Your name]`, for
 *  the owner's screens. `name(id)` says what an id is called, or null. */
export function recallReadable(text: string, name: (id: string) => string | null): string {
  if (!hasRecall(text)) return text
  return text.replace(new RegExp(RECALL_RE.source, 'g'), (m, id: string) => {
    const n = name(id)
    return n === null ? m : `[${n}]`
  })
}

// ───────────────────────────────────────────────────────────────── hidden fields

/** What a hidden field is called: its `param`, or its id when that is not a
 *  usable name. */
export const paramOf = (item: Item): string => (isSafeId(item.param) ? item.param : item.id)

/** A name for a new hidden field that no other one in the form uses. */
export function freeParam(doc: FormDoc, stem = 'field'): string {
  const used = new Set<string>()
  for (const page of doc.pages) for (const item of page.items) if (item.type === 'hidden') used.add(paramOf(item))
  for (let n = 1; ; n++) if (!used.has(`${stem}${n}`)) return `${stem}${n}`
}

// ───────────────────────────────────────────────────────────────── prefill

/** A fragment longer than this is not read at all. */
export const PREFILL_MAX_CHARS = 16_000
/** At most this many pairs are read; the rest are ignored. */
export const PREFILL_MAX_PAIRS = 100
/** A value longer than this is ignored. */
export const PREFILL_MAX_VALUE = 2000

/** The types a link may fill in. A consent is never agreed to on somebody's
 *  behalf; an order or a grid is not one value. */
export const PREFILL_TYPES: readonly string[] = [
  'hidden', 'text', 'paragraph', 'email', 'url', 'phone', 'date', 'time',
  'number', 'scale', 'rating', 'choice', 'dropdown', 'multi', 'yesno',
]

/** The pairs of a URL fragment (with or without its `#`), in order, bounded.
 *  Malformed escapes and empty keys are skipped; nothing throws. */
export function readFragment(hash: unknown): Array<[string, string]> {
  if (typeof hash !== 'string') return []
  const body = hash.startsWith('#') ? hash.slice(1) : hash
  if (!body || body.length > PREFILL_MAX_CHARS) return []
  const out: Array<[string, string]> = []
  for (const part of body.split('&')) {
    if (out.length >= PREFILL_MAX_PAIRS) break
    if (!part) continue
    const eq = part.indexOf('=')
    const dec = (s: string): string | null => {
      try { return decodeURIComponent(s.replace(/\+/g, ' ')) } catch { return null }
    }
    const k = dec(eq < 0 ? part : part.slice(0, eq))
    const v = dec(eq < 0 ? '' : part.slice(eq + 1))
    if (!k || v === null || v.length > PREFILL_MAX_VALUE) continue
    out.push([k, v])
  }
  return out
}

/** The option a link names: by id, or by its exact label. */
function optionFor(item: Item, v: string): string | undefined {
  const opts = Array.isArray(item.options) ? item.options : []
  return opts.find((o) => o.id === v)?.id ?? opts.find((o) => o.label === v)?.id ?? opts.find((o) => o.label.trim() === v.trim() && v.trim() !== '')?.id
}

/**
 * The answers a fragment fills in, each one a valid answer of its item
 * (cleanAnswer), keyed by item id. A hidden field is named by its `param` or
 * its id, any other question by its id. A multi takes its key repeated, one
 * option per pair; any other question takes the first usable pair.
 */
export function prefillAnswers(doc: FormDoc, pairs: Array<[string, string]>): Answers {
  const byKey = new Map<string, Item>()
  for (const page of doc.pages) {
    for (const item of page.items) {
      if (!PREFILL_TYPES.includes(item.type)) continue
      if (!byKey.has(item.id)) byKey.set(item.id, item)
      if (item.type === 'hidden' && isSafeId(item.param) && !byKey.has(item.param)) byKey.set(item.param, item)
    }
  }
  const out: Answers = {}
  for (const [k, v] of pairs) {
    const item = byKey.get(k)
    if (!item) continue
    let value: Answer | undefined
    switch (item.type) {
      case 'choice':
      case 'dropdown':
        if (Object.hasOwn(out, item.id)) continue
        value = cleanAnswer(item, optionFor(item, v))
        break
      case 'multi': {
        const id = optionFor(item, v)
        const had = Object.hasOwn(out, item.id) && Array.isArray(out[item.id]) ? out[item.id] as string[] : []
        value = id === undefined ? undefined : cleanAnswer(item, [...had, id])
        break
      }
      case 'yesno':
        if (Object.hasOwn(out, item.id)) continue
        value = cleanAnswer(item, v.trim().toLowerCase())
        break
      default: {
        if (Object.hasOwn(out, item.id)) continue
        const cap = typeof item.maxLength === 'number' && Number.isInteger(item.maxLength) && item.maxLength > 0 ? item.maxLength : PREFILL_MAX_VALUE
        if (v.length > cap) continue
        // a date or time box cannot show a malformed value: the respondent
        // would meet an error on a field that looks empty
        if (item.type === 'date' && !isRealDate(v.trim())) continue
        if (item.type === 'time' && !isTime(v.trim())) continue
        value = cleanAnswer(item, item.type === 'date' ? v.trim() : v)
      }
    }
    if (value !== undefined) out[item.id] = value
  }
  return out
}

/** The fragment (with its `#`) that prefills these values: item id -> a
 *  value, or option ids for a multi. Choices are written as option ids, so a
 *  renamed option keeps working. Empty values are left out; '' when none. */
export function prefillFragment(doc: FormDoc, values: Record<string, string | string[]>): string {
  const parts: string[] = []
  const enc = encodeURIComponent
  for (const page of doc.pages) {
    for (const item of page.items) {
      if (!PREFILL_TYPES.includes(item.type) || !Object.hasOwn(values, item.id)) continue
      const key = item.type === 'hidden' ? paramOf(item) : item.id
      const v = values[item.id]
      for (const one of Array.isArray(v) ? v : [v]) {
        if (typeof one === 'string' && one !== '') parts.push(`${enc(key)}=${enc(one)}`)
      }
    }
  }
  return parts.length ? `#${parts.join('&')}` : ''
}
