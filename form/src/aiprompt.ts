// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "Draft with AI…": the AI round-trip (docs/PLATFORM.md §7) made usable with
// no network and no vendor. The owner copies a prompt into ANY chat assistant
// and pastes its answer back. This module is pure (no DOM, no clipboard):
//
//   buildPrompt   the self-contained prompt: the description, the format
//                 (generated from model.ts's constants, so it cannot drift:
//                 TYPE_NOTES is a Record over ItemType, so a new type that is
//                 not described here does not compile), and, to improve a
//                 form, the current form's questions;
//   extractJson   the first JSON object in a reply, fenced or wrapped in prose;
//   readDraft     the reply as a form, through parseDoc (THE LOAD CONTRACT:
//                 refused with its error, repairs reported). What a reply may
//                 NEVER set is dropped first and named: the identity, the key,
//                 the responses, the copy marks. The caller keeps the open
//                 file's own (store.replaceDoc does).
//
// The pasted answer is author content from a stranger (an AI). It is data:
// every string stays text, parseDoc enforces the bounds, nothing is run.

import {
  FORMAT, VERSION, ITEM_TYPES, OPTION_TYPES, HAS_OPTIONS, OTHER_TYPES, COND_OPS, OTHER_ID,
  RATING_MIN_MAX, RATING_MAX_MAX, RATING_DEFAULT_MAX, MAX_PAGES, MAX_ITEMS, MAX_OPTIONS, PATTERN_MAX,
  allItems, parseDoc, questions, otherKey,
  type DocTr, type FormDoc, type ItemType, type CondOp,
} from './model.ts'
import { MAX_FILE_BYTES } from './attach.ts'

/** What each item type is and the fields it reads, beyond id/type/label/help/required/showIf. */
export const TYPE_NOTES: Record<ItemType, string> = {
  text: `one line of text. Optional "maxLength" and "minLength" (characters); "pattern" (a regular expression the whole answer must match, at most ${PATTERN_MAX} characters) with "patternHint" (the words shown when it does not).`,
  paragraph: 'several lines of text. Optional "maxLength", "minLength", "pattern" and "patternHint", as for "text".',
  choice: 'pick one option. "options" (2 or more). Optional "other": true adds "Other" with a text field.',
  multi: 'pick any number of options (checkboxes). "options" (2 or more). Optional "other": true; "minPick" and "maxPick" (the fewest and most that may be ticked).',
  dropdown: 'pick one option from a list. "options" (2 or more).',
  scale: 'a linear scale. "min" and "max" (integers, default 1 and 5); optional "minLabel" and "maxLabel" (words under the two ends).',
  number: 'a number. Optional "min" and "max" (the allowed range); "integer": true allows whole numbers only.',
  date: 'a date (YYYY-MM-DD). Optional "minDate" and "maxDate" (YYYY-MM-DD, inclusive).',
  yesno: 'Yes or No. No extra fields.',
  rating: `stars from 1 to "max" (an integer from ${RATING_MIN_MAX} to ${RATING_MAX_MAX}, default ${RATING_DEFAULT_MAX}).`,
  ranking: '"options" are the things to put in order, best first (2 or more).',
  matrix: 'a grid. "rows" (each {"id","label"}) are answered against the columns in "options"; "multiple": true lets a row take several columns.',
  time: 'a time of day (HH:MM). No extra fields.',
  email: 'an email address. No extra fields.',
  url: 'a web address. No extra fields.',
  phone: 'a phone number. No extra fields.',
  consent: 'one checkbox to agree to "label". Usually "required": true.',
  signature: 'the person signs: drawn with a finger or mouse, or a typed name. No extra fields.',
  file: `the person attaches one small file (at most ${Math.round(MAX_FILE_BYTES / 1024)} KB). Optional "accept" (a list of extensions like ".pdf" or MIME types like "image/*") and "maxSize" (bytes, at most ${MAX_FILE_BYTES}).`,
  note: 'text shown between questions; takes no answer. "label" is the text.',
  hidden: 'a field the person never sees, filled from the link the form is opened with (#<param>=<value>). "label" is "" and "param" is its name in the link (1-64 characters from A-Z a-z 0-9 _ -). Conditions may test it, for example to show a question only to people who came through one link. Unique "param" per form.',
}

/** What each condition operator tests. */
const OP_NOTES: Record<CondOp, string> = {
  is: '"v" equals the answer (an option id for choice/dropdown, "yes"/"no" for yesno, else text or a number)',
  isNot: 'the opposite of "is"',
  has: '"v" is an option id among a multi question\'s chosen options',
  lt: 'the numeric answer is less than "v"',
  gt: 'the numeric answer is greater than "v"',
  answered: 'the question has any answer (no "v")',
  empty: 'the question has no answer (no "v")',
}

/**
 * The top-level fields a pasted reply may NEVER set: who this file is, the
 * key its answers are sealed to, the answers themselves, and the marks of the
 * copies. Dropped before parseDoc reads the rest.
 */
export const DRAFT_STRIPPED = [
  'docId', 'collect', 'responses', 'copy', 'collects', 'sealed',
  'collab', 'readonly', 'template', 'created', 'modified',
  // the kernel's file-level tags (the fields sync/crdt.ts never adopts from a
  // peer): an encoding tag a loader freezes on, and the file's own history
  'policy', 'revisions', 'trail',
] as const

/** What a draft defines when it replaces the questions. Every OTHER top-level
 *  field of the open file (its identity and tags, and anything a newer build
 *  added: rule 5) stays the file's own; `settings` are merged, DRAFT_SETTINGS
 *  from the draft and every other one from the file. */
export const DRAFT_CONTENT = ['title', 'description', 'pages', 'quiz'] as const

/** The settings a draft may set, and the only ones the prompt shows. The rest
 *  (anything this or a newer build keeps there) are the owner's: an assistant
 *  is not told them, a reply cannot change them, and Replace keeps them. */
export const DRAFT_SETTINGS = ['confirm', 'progress'] as const

/** A reply longer than this is not read (a form at its bounds is far smaller). */
export const MAX_REPLY_CHARS = 2 * 1024 * 1024

/** The format, as an assistant needs it to write a document this build opens. */
export function formatGuide(): string {
  const types = ITEM_TYPES.map((t) => `  - "${t}": ${TYPE_NOTES[t]}`).join('\n')
  const ops = COND_OPS.map((o) => `  - "${o}": ${OP_NOTES[o]}`).join('\n')
  const q = (list: readonly string[]): string => list.map((x) => `"${x}"`).join(', ')
  return [
    `THE FORMAT ("${FORMAT}", version ${VERSION}). One JSON object:`,
    `{ "format": "${FORMAT}", "version": ${VERSION}, "title": "…", "description": "…",`,
    '  "pages": [ { "id": "p1", "title": "…", "items": [ …items… ] } ],',
    '  "settings": { "confirm": "text shown after submitting" },',
    '  "quiz": { "on": true, "feedback": false } }',
    '',
    'Every item: { "id", "type", "label", "help"?, "required"?, "showIf"? } plus the fields of its type.',
    `Item types (exactly these strings):\n${types}`,
    '',
    `Options and rows: [ { "id": "o1", "label": "…" }, … ]. Types with "options": ${q(HAS_OPTIONS)}; of these, ${q(OPTION_TYPES)} are answered with option ids, and ${q(OTHER_TYPES)} may set "other": true (never add an option for "Other" yourself, and never use the id "${OTHER_ID}").`,
    'IDS: every page, item, option and row has an "id" of 1-64 characters from A-Z a-z 0-9 _ -, unique among pages and items, and unique within one list of options or rows. Answers are stored by id, so keep an existing id when a question keeps its meaning.',
    '',
    'CONDITIONS (optional, on an item or a page): "showIf": { "all": [cond, …], "any": [cond, …] } shows it only when every "all" condition holds and, if "any" is not empty, at least one "any" condition holds.',
    `A cond is { "q": "<id of an EARLIER question>", "op": one of ${q(COND_OPS)}, "v"?: value }:\n${ops}`,
    'A condition may only name a question that comes before the item (or before the page), and never a "note".',
    '',
    'QUIZ (optional): set "quiz": { "on": true } and, on a question, "points" (a number) and "correct": a list of strings: option ids for choice/multi/dropdown, accepted answers for text (compared trimmed and case-insensitively), or the number written as text. "feedback": true shows the score to the person at once.',
    '',
    `LIMITS: at most ${MAX_PAGES} pages, ${MAX_ITEMS} items, ${MAX_OPTIONS} options per list. All text is plain text: no HTML, no Markdown, no code.`,
  ].join('\n')
}

/**
 * The questions as an assistant should see them to improve the form: ONLY what
 * a draft can change, so no identity, key, response or mark can go along, nor
 * a field nobody thought of here. The answer key is part of it (a reply
 * without it would drop it), and carriesKey says when. Compact JSON.
 */
export function draftSource(doc: FormDoc): string {
  const out: Record<string, unknown> = { format: doc.format, version: doc.version }
  for (const k of DRAFT_CONTENT) if (doc[k] !== undefined) out[k] = doc[k]
  const settings = draftSettings(doc.settings).kept
  if (Object.keys(settings).length) out.settings = settings
  return JSON.stringify(out)
}

/** The settings of a document a draft may carry, and the names of the others. */
function draftSettings(v: unknown): { kept: Record<string, unknown>; dropped: string[] } {
  const kept: Record<string, unknown> = {}
  const dropped: string[] = []
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v)) {
      if ((DRAFT_SETTINGS as readonly string[]).includes(k)) kept[k] = x
      else dropped.push(k)
    }
  }
  return { kept, dropped }
}

/** Whether draftSource tells the right answers: a key on a question, or
 *  feedback written for one (it may say the answer). */
export const carriesKey = (doc: FormDoc): boolean => allItems(doc).some((i) =>
  (Array.isArray(i.correct) && i.correct.length > 0) ||
  [i.feedbackRight, i.feedbackWrong].some((x) => typeof x === 'string' && x.trim() !== ''))

export type DraftMode = 'new' | 'improve'

/** The whole prompt. `current` is read only in 'improve' mode. */
export function buildPrompt(description: string, mode: DraftMode, current?: FormDoc): string {
  const want = description.trim() || (mode === 'improve' ? 'Improve this form: clearer wording, sensible question types, nothing important missing.' : 'A short, useful form.')
  const parts = [
    'You are drafting a form for Bento Form, an offline form builder. It reads one JSON document in the format below.',
    '',
    mode === 'improve' ? 'WHAT THE OWNER WANTS CHANGED:' : 'THE FORM THE OWNER WANTS:',
    want,
    '',
    formatGuide(),
  ]
  if (mode === 'improve' && current) {
    parts.push(
      '',
      'THE CURRENT FORM (improve it; keep the ids of questions and options that keep their meaning, so answers already collected stay attached; it may hold fields this guide does not describe, such as "jumps", "next", "add" or "tr": copy those as they are):',
      draftSource(current),
    )
  }
  parts.push(
    '',
    'ANSWER WITH ONE JSON OBJECT ONLY: the complete form, starting with { and ending with }. No explanation before or after it.',
    'Write the form\'s text in the language of the request. Do not include "docId", "collect" or "responses": the file keeps its own.',
  )
  return parts.join('\n')
}

// ───────────────────────────────────────────────────────────────── reading the reply

/** The end of the balanced {...} that starts at `start`, or -1. Strings are skipped. */
function objectEnd(text: string, start: number): number {
  let depth = 0
  let inStr = false
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (inStr) {
      if (c === '\\') i++
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return i
  }
  return -1
}

/** The first JSON object in `text` that reads, in a ``` fence first, else anywhere. */
export function extractJson(text: string): string | null {
  if (text.length > MAX_REPLY_CHARS) return null
  const tryAt = (s: string): string | null => {
    // at most this many candidate braces and this much scanning: prose full
    // of { is not worth a quadratic scan
    let tries = 0
    let budget = 8 * MAX_REPLY_CHARS
    let first: string | null = null
    for (let i = s.indexOf('{'); i >= 0 && tries < 200 && budget > 0; i = s.indexOf('{', i + 1), tries++) {
      const end = objectEnd(s, i)
      // an unclosed brace ("type { to start") is prose: try the next one
      budget -= (end < 0 ? s.length : end) - i
      if (end < 0) continue
      const cand = s.slice(i, end + 1)
      try {
        const v: unknown = JSON.parse(cand)
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          // a form beats an example snippet (a lone condition, an option) before it
          if ('pages' in v || 'items' in v) return cand
          first ??= cand
          i = end
        }
      } catch { /* not this one */ }
    }
    return first
  }
  const fence = /```[A-Za-z0-9_-]*[^\S\n]*\n([\s\S]*?)```/g
  for (let m = fence.exec(text); m; m = fence.exec(text)) {
    const found = tryAt(m[1])
    if (found) return found
  }
  return tryAt(text)
}

export type DraftResult =
  | { ok: true; doc: FormDoc; repaired: string[]; stripped: string[] }
  | { ok: false; err: 'empty' | 'nojson' | 'json' | 'format' | 'shape'; detail: string }

/**
 * A pasted reply as a draft form. Never carries identity, key, responses or
 * copy marks (named in `stripped`); `format` and `version` are this build's;
 * the rest goes through parseDoc exactly as a file's block would. The draft's
 * `docId` is a placeholder: the caller gives it the open file's, or a new one.
 */
export function readDraft(reply: string): DraftResult {
  if (!reply.trim()) return { ok: false, err: 'empty', detail: '' }
  const json = extractJson(reply)
  if (json === null) return { ok: false, err: 'nojson', detail: '' }
  const raw = JSON.parse(json) as Record<string, unknown>
  const stripped: string[] = []
  for (const k of DRAFT_STRIPPED) {
    if (Object.hasOwn(raw, k)) { stripped.push(k); delete raw[k] }
  }
  if (Object.hasOwn(raw, 'settings')) {
    const { kept, dropped } = draftSettings(raw.settings)
    if (dropped.length) { stripped.push(...dropped.map((k) => `settings.${k}`)); raw.settings = kept }
  }
  raw.format = FORMAT
  raw.version = VERSION
  raw.docId = 'draft'
  if (!Array.isArray(raw.pages) && Array.isArray(raw.items)) {
    // a reply that forgot the pages: one page holding its items
    raw.pages = [{ id: 'p1', items: raw.items }]
    delete raw.items
  }
  const res = parseDoc(JSON.stringify(raw))
  if (!res.ok) return { ok: false, err: res.err, detail: res.detail }
  return { ok: true, doc: res.doc, repaired: res.repaired, stripped }
}

/** Top-level content that belongs to the questions it was written for. */
const ATTACHED = ['endings', 'vars', 'languages', 'tr'] as const

/** Whether Replace takes content with it that a NEW form's draft never mentions.
 *  The owner's choice decides, never a guess from ids: assistants call their
 *  questions q1, q2 whatever the form, and many forms open with "Your name". */
export function dropsAttached(current: FormDoc, improving: boolean): boolean {
  if (improving) return false
  const has = (o: object, keys: readonly string[]): boolean => keys.some((k) => {
    const v = (o as Record<string, unknown>)[k]
    return Array.isArray(v) ? v.length > 0 : v !== undefined && v !== ''
  })
  return has(current, ATTACHED) || current.pages.some((p) => has(p, ['jumps', 'next'])) ||
    allItems(current).some((i) => has(i, ITEM_ATTACHED) || (i.options ?? []).some((o) => has(o, ['add'])))
}

/** Whether an improved form got back something its reply left out. */
export const keepsAttached = (current: FormDoc, draft: FormDoc): boolean =>
  JSON.stringify(mergeDraft(current, draft, true).pages) !== JSON.stringify(draft.pages)

/** Fields of a question the format guide does not describe. */
const ITEM_ATTACHED = ['addYes', 'addNo', 'addAnswer', 'feedbackRight', 'feedbackWrong'] as const

/** See mergeDraft: what a kept question or page keeps when the draft omits it. */
function keepAttached(current: FormDoc, next: FormDoc): void {
  const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
  const pages = new Map(current.pages.map((p) => [p.id, p]))
  const items = new Map(allItems(current).map((i) => [i.id, i]))
  for (const p of next.pages) {
    const was = pages.get(p.id)
    if (was) {
      if (p.jumps === undefined && was.jumps) p.jumps = copy(was.jumps)
      if (p.next === undefined && was.next !== undefined) p.next = was.next
      if (p.tr === undefined && was.tr && p.title === was.title) p.tr = copy(was.tr)
    }
    for (const i of p.items) {
      const w = items.get(i.id)
      if (!w || w.type !== i.type) continue
      for (const k of ITEM_ATTACHED) if (i[k] === undefined && w[k] !== undefined) i[k] = copy(w[k]) as never
      const same = (key: 'options' | 'rows'): Set<string> => {
        const old = new Map((w[key] ?? []).map((o) => [o.id, o.label]))
        return new Set((i[key] ?? []).filter((o) => old.get(o.id) === o.label).map((o) => o.id))
      }
      for (const o of i.options ?? []) {
        const add = w.options?.find((x) => x.id === o.id)?.add
        if (o.add === undefined && add) o.add = copy(add)
      }
      if (i.tr === undefined && w.tr) {
        // a translation of words that changed would say something else
        const kept = copy(w.tr)
        const options = same('options'), rows = same('rows')
        for (const [code, e] of Object.entries(kept)) {
          for (const k of Object.keys(e) as (keyof typeof e)[]) {
            if (k === 'options' || k === 'rows') {
              const ids = k === 'options' ? options : rows
              const left = Object.entries(e[k] ?? {}).filter(([id]) => ids.has(id))
              if (left.length) e[k] = Object.fromEntries(left); else delete e[k]
            } else if (i[k] !== w[k]) delete e[k]
          }
          if (!Object.keys(e).length) delete kept[code]
        }
        if (Object.keys(kept).length) i.tr = kept
      }
    }
  }
}

export interface DraftSummary {
  title: string
  pages: number
  questions: number
  /** Items whose type this build does not know: kept, shown as text. */
  unknown: number
}

export function draftSummary(doc: FormDoc): DraftSummary {
  const known = new Set<string>(ITEM_TYPES)
  let unknown = 0
  for (const p of doc.pages) for (const i of p.items) if (!known.has(i.type)) unknown++
  return { title: doc.title, pages: doc.pages.length, questions: questions(doc).length, unknown }
}

/**
 * How many responses hold an answer to a question the draft does not have.
 * Those answers stay in the file (responses are never touched), but no
 * question shows them any more.
 */
export function orphanedResponses(current: FormDoc, draft: FormDoc): number {
  // only what the CURRENT form shows and the draft would hide: answers to a
  // question deleted long ago are not this draft's doing
  const kept = new Set(questions(draft).map((i) => i.id))
  const dropped = new Set<string>()
  for (const i of questions(current)) {
    if (!kept.has(i.id)) { dropped.add(i.id); dropped.add(otherKey(i.id)) }
  }
  if (!dropped.size) return 0
  let n = 0
  for (const r of Object.values(current.responses ?? {})) {
    if (Object.keys(r.answers ?? {}).some((k) => dropped.has(k))) n++
  }
  return n
}

/**
 * The document "Replace questions" puts in: the draft's content over the open
 * file. Only DRAFT_CONTENT and DRAFT_SETTINGS come from the draft (an
 * allowlist, as the prompt is); every other top-level field and setting is
 * the file's own: its identity, key and copy marks (replaceDoc keeps the live
 * responses in any case), its theme and "one question at a time" (#1142), and
 * whatever a newer build added. A field the draft brings beyond these is
 * dropped, never adopted.
 *
 * What hangs on the questions follows them. IMPROVING, a question or page that
 * keeps its id keeps what the format guide never told the assistant about (its
 * jumps, what its answers add, its feedback, the translations of words that did
 * not change), or the form would lose its branching without a word. For a NEW
 * form all of that goes with the old questions, whatever ids the draft reuses.
 */
export function mergeDraft(current: FormDoc, draft: FormDoc, improving = false): FormDoc {
  const from = JSON.parse(JSON.stringify(draft)) as FormDoc
  const next = JSON.parse(JSON.stringify(current)) as FormDoc
  // the responses stay the live ones (replaceDoc): no need to copy them
  delete next.responses
  for (const k of DRAFT_CONTENT) {
    if (from[k] !== undefined) next[k] = from[k] as never
    else delete next[k]
  }
  if (from.settings && typeof from.settings === 'object') {
    next.settings = { ...(next.settings ?? {}), ...draftSettings(from.settings).kept }
  }
  if (!improving) {
    for (const k of ATTACHED) delete next[k]
  } else {
    keepAttached(current, next)
    const words: [keyof DocTr, unknown, unknown][] = [['title', current.title, next.title], ['description', current.description, next.description],
      ['confirm', current.settings?.confirm, next.settings?.confirm]]
    for (const e of Object.values(next.tr ?? {})) for (const [k, was, is] of words) if (e && was !== is) delete e[k]
  }
  next.docId = current.docId
  return next
}
