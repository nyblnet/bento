// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The `bento/form` document model. This file IS the format.
//
// One format, three copies in this version:
//
//   - the OWNER FILE holds the questions, the collection key pair and every
//     response it has gathered; it boots into the builder;
//   - the FORM (`copy: 'form'`) is the same document with the private key,
//     the responses and (for a graded quiz) the answer key removed; it boots
//     into fill mode and can never become an owner file again, because the
//     private key is simply not in it;
//   - the COLLECTOR (`copy: 'collector'`) is a form copy for one device that
//     gathers answers from many people. It keeps each response as the sealed
//     envelope only (`sealed`), so the device cannot read what it collected.
//
// A response is not a document. It is a small sealed envelope (seal.ts) that
// only a holder of the owner file can open.
//
// Rules the rest of the app relies on:
//
//   1. ANSWERS ARE KEYED BY ID. An answer names its item by `Item.id` and a
//      chosen option by `Option.id`, never by label, so renaming, reordering
//      or translating a question cannot corrupt what was collected.
//   2. `respondentCopy()` IS THE ONLY PLACE THE OWNER'S FIELDS ARE REMOVED.
//      Every owner-only field is listed in OWNER_ONLY and removed there, and
//      `collectorCopy()` is respondentCopy() plus a mark and an empty
//      `sealed`: a field added to one can never be forgotten in the other.
//   3. LOGIC IS DATA. Conditions are plain objects (logic.ts evaluates them);
//      nothing in a document is ever code.
//   4. THE REVISION (`formRev`) names the question set a response answered.
//      It is computed over what EVERY copy holds (no answer key or feedback,
//      KEY_FIELDS; no keys, no responses, no sealed envelopes), so all three
//      agree on it.
//   5. Unknown fields are preserved: a newer build's document survives a
//      round trip through this one.
//   6. `sealed` IS CIPHERTEXT, ON A COLLECTOR ONLY. Exact-shape envelopes for
//      the form it collects for, append-only, bounded; anything else in the
//      list is dropped on load and reported. No other copy carries the field.
//   7. A COLLECTOR IS A DIFFERENT DOCUMENT: it is saved over and over with
//      content of its own, so it has its own docId, and `collects` names the
//      form. Sharing the owner's docId would share the owner's recovery
//      snapshot and remembered save handle, so a collector opened in the
//      owner's browser could overwrite either. Answers are sealed to
//      sealingId(), never straight to `docId`.
//   8. TRANSLATIONS ARE CONTENT BESIDE THE TEXT, NEVER IN PLACE OF IT.
//      `languages` names the content languages (the first is the one the
//      base fields are written in); `tr` on the document, a page or an item
//      holds the other languages' words, keyed by language and, for options
//      and rows, by id. They are left out of the revision: answers are keyed
//      by id, so a translation never changes what a response means.
//   9. A THEME IS LOOKS, NOT QUESTIONS. `theme` travels in every copy and is
//      outside the revision, so restyling a form never orphans a response.
//      What reaches CSS is only what readTheme() passes: a colour that is
//      exactly #rrggbb, and words from this build's own lists.

import type { Envelope } from './contract.ts'

export const FORMAT = 'bento/form'
export const VERSION = 1

// ───────────────────────────────────────────────────────────────── shape

/** `note` is text shown between questions; it takes no answer. `hidden` is
 *  a field the respondent never sees: its value comes from the link the form
 *  was opened with (recall.ts), under the name in `param`. */
export const ITEM_TYPES = [
  'text', 'paragraph', 'choice', 'multi', 'dropdown', 'scale', 'number', 'date',
  'yesno', 'rating', 'ranking', 'matrix', 'time', 'email', 'url', 'phone', 'consent',
  'signature', 'file',
  'note', 'hidden',
] as const
export type ItemType = typeof ITEM_TYPES[number]

/** The types whose answer is one or more option ids. */
export const OPTION_TYPES: readonly ItemType[] = ['choice', 'multi', 'dropdown']

/** Every type that carries `options`: the option types, a ranking (the things
 *  ranked) and a matrix (its columns). */
export const HAS_OPTIONS: readonly ItemType[] = [...OPTION_TYPES, 'ranking', 'matrix']

/** The types that may offer "Other" (`Item.other`). */
export const OTHER_TYPES: readonly ItemType[] = ['choice', 'multi']

/** The option id an "Other" answer stores. `~` is outside the safe-id
 *  alphabet, so no real option can ever carry this id. */
export const OTHER_ID = '~other'

/** The answers key that holds the text typed beside "Other" for an item. Not
 *  a safe id either, so it can never collide with a question's own key. */
export const otherKey = (itemId: string): string => `${itemId}~other`

/** A rating runs from 1 to `max`. */
export const RATING_MIN_MAX = 3
export const RATING_MAX_MAX = 10
export const RATING_DEFAULT_MAX = 5

/** What choosing something adds to the form's calculations (`FormDoc.vars`):
 *  variable id -> the number added. Plain numbers, never an expression. */
export type Adds = Record<string, number>

export interface Option {
  id: string
  label: string
  /** choice / multi / dropdown: what choosing this option adds. */
  add?: Adds
  [extra: string]: unknown
}

export const COND_OPS = ['is', 'isNot', 'has', 'lt', 'gt', 'answered', 'empty'] as const
export type CondOp = typeof COND_OPS[number]

/** One test on an earlier answer. `v` is an option id for choices, text or a
 *  number otherwise; `answered` and `empty` take none.
 *
 *  `q` may instead name a calculation: VAR_PREFIX + the variable's id
 *  (`var:score`). `:` is outside the safe-id alphabet, so such a `q` can never
 *  be a question's id. Only `is`, `lt` and `gt` are meant for a variable; an
 *  older build reads the reference as an unanswered question, for which all
 *  three are false. */
export interface Cond {
  q: string
  op: CondOp
  v?: string | number
}

/** Shown when every `all` holds and (if `any` is non-empty) at least one
 *  `any` holds. Absent or empty = always shown. */
export interface ShowIf {
  all?: Cond[]
  any?: Cond[]
}

export interface Item {
  id: string
  type: ItemType
  /** The question (or, for a note, its text). Plain text. May hold recall
   *  tokens `{{<item id>}}` (RECALL_RE), resolved when it is shown. Empty on a
   *  `hidden` field: a build that does not know the type shows its label as
   *  a text block, so the field's name lives in `param` instead. */
  label: string
  help?: string
  required?: boolean
  /** choice / multi / dropdown: the options. ranking: the things ranked.
   *  matrix: the columns. */
  options?: Option[]
  /** matrix: the rows, each answered against the columns in `options`. */
  rows?: Option[]
  /** matrix: a row takes several columns (checkboxes) instead of one. */
  multiple?: boolean
  /** choice / multi: also offer "Other" with a text field. The answer then
   *  holds OTHER_ID, and the text sits under otherKey(id) in the answers. */
  other?: boolean
  /** scale: the ends (default 1..5). number: the allowed range.
   *  rating: `max` is the top of 1..max (default 5, allowed 3..10). */
  min?: number
  max?: number
  /** scale: words under the two ends */
  minLabel?: string
  maxLabel?: string
  /** text / paragraph */
  maxLength?: number
  /** text / paragraph: the fewest characters (trimmed) an answer may have. */
  minLength?: number
  /** text / paragraph: a regular expression SOURCE (at most PATTERN_MAX
   *  characters) the whole trimmed answer must match, and the author's words
   *  shown when it does not. Data, never trusted: see rules.ts. */
  pattern?: string
  patternHint?: string
  /** multi: the fewest and most options that may be ticked (equal = exactly). */
  minPick?: number
  maxPick?: number
  /** number: whole numbers only. */
  integer?: boolean
  /** date: the earliest and latest date allowed, YYYY-MM-DD, inclusive. */
  minDate?: string
  maxDate?: string
  /** file: the types accepted, extensions (".pdf") or MIME types
   *  ("image/png", "image/*"). Absent or empty: any file. attach.ts reads it. */
  accept?: string[]
  /** file: the largest file taken, in bytes, 1..MAX_FILE_BYTES (attach.ts).
   *  Absent: MAX_FILE_BYTES. */
  maxSize?: number
  /** hidden: the field's name in a prefill link (`#<param>=<value>`), a safe
   *  id. Shown to the owner as the field's name; never to a respondent. */
  param?: string
  showIf?: ShowIf
  /** Quiz, OWNER-ONLY unless the quiz gives instant feedback: the points this
   *  item is worth and what counts as right (option ids; or accepted text,
   *  compared trimmed and case-insensitively; or the number as text). */
  points?: number
  correct?: string[]
  /** Calculations. yesno: what answering Yes / No adds. number, scale,
   *  rating: the answer times each factor is added (`addAnswer`). */
  addYes?: Adds
  addNo?: Adds
  addAnswer?: Adds
  /** Rule 8: this item's words in other content languages. */
  tr?: Record<string, ItemTr>
  /** Quiz, travels exactly as `correct` does: what the person answering is
   *  told when this item is right / wrong. Plain text, at most MAX_FEEDBACK. */
  feedbackRight?: string
  feedbackWrong?: string
  [extra: string]: unknown
}

/** A calculated variable: a running total the answers add to (Tally's
 *  calculations, Typeform's outcome score). It starts at `start` (default 0). */
export interface Var {
  id: string
  name: string
  start?: number
  [extra: string]: unknown
}

/** The prefix a condition's `q` carries when it tests a variable, and the
 *  token `{{var:<id>}}` an ending or the confirmation shows its value with. */
export const VAR_PREFIX = 'var:'
export const varRef = (id: string): string => `${VAR_PREFIX}${id}`
/** The variable id a condition's `q` names, or undefined for a question. */
export const varOfRef = (q: unknown): string | undefined =>
  typeof q === 'string' && q.startsWith(VAR_PREFIX) ? q.slice(VAR_PREFIX.length) : undefined
/** `{{var:<id>}}`. Recall's `{{<item id>}}` cannot match it (a colon is not
 *  in an item id), so the two never read each other's tokens. */
export const VAR_TOKEN_RE = /\{\{var:([A-Za-z0-9_-]{1,64})\}\}/g

/** The item-level maps of what an answer adds, by the types that use them. */
export const ADD_KEYS = ['addYes', 'addNo', 'addAnswer'] as const
export const ADD_ANSWER_TYPES: readonly ItemType[] = ['number', 'scale', 'rating']

/** A logic jump: when `if` holds after the respondent finishes the page,
 *  go to `to` (a LATER page's id, or 'submit'). Anything else is ignored. */
export interface Jump {
  if: ShowIf
  to: string
}

export interface Page {
  id: string
  title?: string
  items: Item[]
  showIf?: ShowIf
  /** Rule 8: the page title in other content languages. */
  tr?: Record<string, PageTr>
  /** Branching: evaluated in order once the page is done; the first whose
   *  `if` holds wins. A target that is not a later page is ignored. */
  jumps?: Jump[]
  /** Where to go when no jump matches: a later page id or 'submit'. Absent
   *  (or not a later page) = the next page in order. */
  next?: string
  [extra: string]: unknown
}

/** The `to` / `next` value that ends the form. It always means Submit: a
 *  page that happens to carry this id (none made here does) cannot be the
 *  target of a jump, and is not renamed, so no existing file changes. */
export const SUBMIT = 'submit'

/** An item in one other language. Absent or empty = the base text shows. */
export interface ItemTr {
  label?: string
  help?: string
  /** option id -> label */
  options?: Record<string, string>
  /** matrix row id -> label */
  rows?: Record<string, string>
  minLabel?: string
  maxLabel?: string
  /** text / paragraph: the words shown when an answer does not match its pattern */
  patternHint?: string
  /** quiz: what the person answering is told when right / wrong */
  feedbackRight?: string
  feedbackWrong?: string
  [extra: string]: unknown
}

/** An ending in one other language. */
export interface EndingTr {
  title?: string
  text?: string
  [extra: string]: unknown
}

export interface PageTr {
  title?: string
  [extra: string]: unknown
}

export interface DocTr {
  title?: string
  description?: string
  /** settings.confirm */
  confirm?: string
  /** settings.closedMessage */
  closed?: string
  [extra: string]: unknown
}

/** An ending: after Submit the first whose `showIf` holds replaces the
 *  confirmation message. Absent `showIf` = always matches. */
export interface Ending {
  id: string
  title?: string
  text: string
  showIf?: ShowIf
  /** Rule 8: this ending's words in other content languages. */
  tr?: Record<string, EndingTr>
  [extra: string]: unknown
}

/** A matrix answer: row id -> the column chosen (or, for `multiple`, the
 *  columns chosen). Rows left unanswered are absent. */
export type MatrixAnswer = Record<string, string | string[]>

/** text, paragraph, date (YYYY-MM-DD), time (HH:MM), email, url, phone, choice
 *  and dropdown (an option id), yesno ('yes' | 'no'), consent ('yes'): string.
 *  number, scale and rating: number. multi: option ids. ranking: EVERY option
 *  id once, best first. matrix: MatrixAnswer.
 *  signature: a string, drawn path data or a typed name (attach.ts rule 1).
 *  file: a MatrixAnswer-shaped object, so an older build keeps it
 *  (attach.ts rule 3).
 *
 *  An item with `other: true` may also hold OTHER_ID as (one of) its option
 *  ids, and then the answers carry the typed text under otherKey(item.id). */
export type Answer = string | number | string[] | MatrixAnswer
export type Answers = Record<string, Answer>

export interface Response {
  /** Random, minted by the respondent's browser. The de-duplication key. */
  rid: string
  /** The respondent's clock, epoch ms. Shown, never trusted. */
  at: number
  /** The revision of the form that was answered (formRev). */
  rev: string
  answers: Answers
  /** Marked by the owner as a test; left out of the summary and the export. */
  test?: boolean
  /** The content language the form was answered in (rule 8), when it had
   *  several. Says nothing about the answers, which are ids. */
  lang?: string
  [extra: string]: unknown
}

/** The collection key pair: ECDH P-256. `pub` is the raw point, base64url, in
 *  every copy. `priv` is PKCS#8, base64url, in the owner file ONLY. */
export interface Collect {
  v: 1
  pub: string
  priv?: string
  [extra: string]: unknown
}

export interface Settings {
  /** Shown after a response is sealed. May hold recall tokens. */
  confirm?: string
  /** Show "Page 2 of 4". Default on. */
  progress?: boolean
  /** The form takes no more responses (rules.ts rule 4: advisory, per copy). */
  closed?: boolean
  /** An ISO date-time after which it takes none, by the respondent's clock. */
  closesAt?: string
  /** What a closed form says instead of its questions. */
  closedMessage?: string
  /** An email address the owner chose. A form copy's done screen then offers
   *  "Email my response to …": a mailto: link carrying only the sealed code.
   *  Travels in every copy; checked again at render (returnmail.ts), and an
   *  address outside its conservative grammar is simply not offered. */
  returnTo?: string
  /** COLLECTOR: minutes with no input before an unfinished form asks "Are you
   *  still there?" and then clears itself. Whole minutes, 0 = never; absent =
   *  KIOSK_IDLE_DEFAULT. */
  kioskIdle?: number
  /** COLLECTOR: seconds the confirmation stays once a response is kept, before
   *  the start screen comes back. Whole seconds, 0 = never; absent =
   *  KIOSK_RETURN_DEFAULT. */
  kioskReturn?: number
  /** Open showing one question at a time. The respondent can switch either
   *  way; this is only where the form starts. Default off. */
  oneAtATime?: boolean
  [extra: string]: unknown
}

export const THEME_FONTS = ['system', 'serif', 'rounded', 'mono'] as const
export const THEME_CORNERS = ['square', 'soft', 'round'] as const
export const THEME_HEADERS = ['tint', 'solid', 'plain'] as const
export type ThemeFont = typeof THEME_FONTS[number]
export type ThemeCorners = typeof THEME_CORNERS[number]
export type ThemeHeader = typeof THEME_HEADERS[number]

/** How fill mode looks (rule 8). Every field optional, each with a default.
 *  A word this build does not know (a newer build's font, say) is kept as
 *  data and shown as the default, as an unknown item type is. */
export interface Theme {
  /** #rrggbb: buttons, the progress bar, the chosen option, the header's edge */
  accent?: string
  /** #rrggbb: the page behind the cards */
  background?: string
  font?: ThemeFont | string
  corners?: ThemeCorners | string
  /** tint: the header card takes a trace of the accent. solid: the header is
   *  the accent. plain: neither. */
  header?: ThemeHeader | string
  [extra: string]: unknown
}

/** What fill mode may use of a theme: known fields with valid values only. */
export interface CleanTheme {
  accent?: string
  background?: string
  font?: ThemeFont
  corners?: ThemeCorners
  header?: ThemeHeader
}

export interface Quiz {
  on: boolean
  /** true = practice: the answer key travels in the form copy and the
   *  respondent sees their score at once. false = the form copy carries no
   *  key and only the owner file grades. */
  feedback?: boolean
  [extra: string]: unknown
}

export interface FormDoc {
  format: typeof FORMAT
  version: number
  /** Stable identity, minted once. Never regenerated. */
  docId: string
  title: string
  description?: string
  created?: string
  modified?: string
  pages: Page[]
  settings?: Settings
  /** Looks only, never questions (rule 8). */
  theme?: Theme
  quiz?: Quiz
  collect?: Collect
  /** OWNER-ONLY. Keyed by `rid`. */
  responses?: Record<string, Response>
  /** Present on the copies people fill in. Absent on an owner file. */
  copy?: 'form' | 'collector'
  /** COLLECTOR-ONLY (rule 7): the docId of the form this copy collects for. */
  collects?: string
  /** COLLECTOR-ONLY (rule 6): the sealed responses gathered on this device. */
  sealed?: Envelope[]
  readonly?: boolean
  template?: boolean
  policy?: string
  /** Endings (respondent-visible; NOT in revisionText). */
  endings?: Ending[]
  /** Calculated variables (respondent-visible: fill mode computes them). */
  vars?: Var[]
  /** Rule 8: the content languages, base first (BCP 47 codes). */
  languages?: string[]
  /** Rule 8: the title, description and confirmation in other languages. */
  tr?: Record<string, DocTr>
  [extra: string]: unknown
}

/** Top-level fields a form copy must never carry (rule 2). */
export const OWNER_ONLY = ['responses'] as const

// ───────────────────────────────────────────────────────────────── limits

export const MAX_PAGES = 50
export const MAX_ITEMS = 500
export const MAX_OPTIONS = 200
export const MAX_LABEL = 2000
export const MAX_TEXT_ANSWER = 20_000
/** The longest regular expression source an item's `pattern` may hold. */
export const PATTERN_MAX = 200
/** Jump rules one page may hold, and endings one form may hold. */
export const MAX_JUMPS = 50
export const MAX_ENDINGS = 20
/** Calculated variables one form may hold, and the size of a number one
 *  option or factor adds (either way). */
export const MAX_VARS = 20
export const MAX_ADD = 1e9
/** A quiz item's feedback text (feedbackRight / feedbackWrong). */
export const MAX_FEEDBACK = 2000
/** A sealed envelope's plaintext, before padding. An import refuses more. */
export const MAX_RESPONSE_BYTES = 256 * 1024
/** What one collector file holds: this many envelopes and this much JSON. */
export const MAX_SEALED = 5000
export const MAX_SEALED_BYTES = 32 * 1024 * 1024
/** Content languages a form may name, and translations one object may hold. */
export const MAX_LANGUAGES = 24

/** A content language code: a BCP 47 shape, short, and never a prototype key. */
export const isLangCode = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 35 && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8}){0,4}$/.test(v)

/** A collector's kiosk timings (Settings.kioskIdle / kioskReturn). */
export const KIOSK_IDLE_DEFAULT = 3
export const KIOSK_IDLE_MAX = 120
export const KIOSK_RETURN_DEFAULT = 10
export const KIOSK_RETURN_MAX = 600

// ───────────────────────────────────────────────────────────────── ids

const rand = (): string => {
  const b = new Uint8Array(9)
  crypto.getRandomValues(b)
  let s = ''
  for (const x of b) s += x.toString(36).padStart(2, '0')
  return s.slice(0, 14)
}

export const uid = (prefix: string): string => `${prefix}${rand()}`

export function newDocId(): string {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `doc-${rand()}${rand()}`
}

/** Ids are used as object keys and in CSS-free lookups: a short safe alphabet. */
export const isSafeId = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v) && v !== '__proto__'

// ───────────────────────────────────────────────────────────────── recall tokens

/** One recall token, `{{<item id>}}`, in a label, a help text, a text block
 *  or the confirmation message. The document keeps the token; fill mode
 *  shows the earlier answer it names (recall.ts). */
export const RECALL_RE = /\{\{([A-Za-z0-9_-]{1,64})\}\}/g

export const hasRecall = (text: unknown): text is string =>
  typeof text === 'string' && text.includes('{{') && new RegExp(RECALL_RE.source).test(text)

/** The ids a text names, in order, repeats kept. */
export function recallRefs(text: unknown): string[] {
  if (typeof text !== 'string') return []
  return [...text.matchAll(new RegExp(RECALL_RE.source, 'g'))].map((m) => m[1])
}

// ───────────────────────────────────────────────────────────────── making

export function newItem(type: ItemType): Item {
  const item: Item = { id: uid('q'), type, label: '' }
  if (OPTION_TYPES.includes(type)) {
    item.options = [{ id: uid('o'), label: 'Option 1' }, { id: uid('o'), label: 'Option 2' }]
  }
  if (type === 'scale') { item.min = 1; item.max = 5 }
  if (type === 'rating') item.max = RATING_DEFAULT_MAX
  if (type === 'hidden') item.param = 'field1'
  if (type === 'ranking') {
    item.options = [{ id: uid('o'), label: 'Option 1' }, { id: uid('o'), label: 'Option 2' }, { id: uid('o'), label: 'Option 3' }]
  }
  if (type === 'matrix') {
    item.rows = [{ id: uid('r'), label: 'Row 1' }, { id: uid('r'), label: 'Row 2' }]
    item.options = [{ id: uid('o'), label: 'Column 1' }, { id: uid('o'), label: 'Column 2' }, { id: uid('o'), label: 'Column 3' }]
  }
  return item
}

export function emptyDoc(title = 'Untitled form'): FormDoc {
  const now = new Date().toISOString()
  return {
    format: FORMAT, version: VERSION, docId: newDocId(), title,
    created: now, modified: now,
    pages: [{ id: uid('p'), items: [] }],
  }
}

// ───────────────────────────────────────────────────────────────── reading

const KIOSK = { kioskIdle: [KIOSK_IDLE_DEFAULT, KIOSK_IDLE_MAX], kioskReturn: [KIOSK_RETURN_DEFAULT, KIOSK_RETURN_MAX] } as const

/** A kiosk timing as a whole number within its bounds, or null when `v` is
 *  not a number at all. */
export function kioskValue(key: keyof typeof KIOSK, v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null
  return Math.min(KIOSK[key][1], Math.max(0, Math.round(v)))
}

/** The collector's idle limit in minutes (0 = never), whatever the file says. */
export const kioskIdle = (doc: FormDoc): number =>
  (isObj(doc.settings) ? kioskValue('kioskIdle', doc.settings.kioskIdle) : null) ?? KIOSK_IDLE_DEFAULT
/** Seconds before a kept response's screen goes back to the start (0 = never). */
export const kioskReturn = (doc: FormDoc): number =>
  (isObj(doc.settings) ? kioskValue('kioskReturn', doc.settings.kioskReturn) : null) ?? KIOSK_RETURN_DEFAULT

/** The form answers are sealed for: the owner file's docId, whichever copy this is. */
export const sealingId = (doc: FormDoc): string => (doc.copy === 'collector' && doc.collects ? doc.collects : doc.docId)

export const isOwnerFile = (doc: FormDoc): boolean => doc.copy !== 'form' && doc.copy !== 'collector'

export const allItems = (doc: FormDoc): Item[] => doc.pages.flatMap((p) => p.items)

/** The items that take an answer, in order. */
export const questions = (doc: FormDoc): Item[] => allItems(doc).filter((i) => i.type !== 'note')

export const findItem = (doc: FormDoc, id: string): Item | undefined => allItems(doc).find((i) => i.id === id)

export const optionLabel = (item: Item, optionId: string): string =>
  item.options?.find((o) => o.id === optionId)?.label ?? optionId

export const responseList = (doc: FormDoc): Response[] =>
  Object.values(doc.responses ?? {}).sort((a, b) => a.at - b.at || (a.rid < b.rid ? -1 : 1))

// ───────────────────────────────────────────────────────────────── themes

/** The only colour form a theme holds, and the only one that reaches CSS. */
export const isHexColour = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)

/** A word a newer build might use: short, lower case, nothing CSS could read
 *  as anything else. Never put into CSS itself; it only picks from a list. */
const isThemeWord = (v: unknown): v is string => typeof v === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(v)

const THEME_WORDS = { font: THEME_FONTS, corners: THEME_CORNERS, header: THEME_HEADERS } as const

/** The part of `v` fill mode may use: exact shape, known values only. Never
 *  throws, whatever `v` is. */
export function readTheme(v: unknown): CleanTheme {
  const out: CleanTheme = {}
  if (!isObj(v)) return out
  if (Object.hasOwn(v, 'accent') && isHexColour(v.accent)) out.accent = v.accent.toLowerCase()
  if (Object.hasOwn(v, 'background') && isHexColour(v.background)) out.background = v.background.toLowerCase()
  for (const k of ['font', 'corners', 'header'] as const) {
    const x = Object.hasOwn(v, k) ? v[k] : undefined
    if ((THEME_WORDS[k] as readonly unknown[]).includes(x)) (out as Record<string, unknown>)[k] = x
  }
  return out
}

/** On load: a theme that is not an object goes; a colour that is not #rrggbb
 *  goes; a word that is not a short lower-case word goes. Each is reported.
 *  A word this build does not know, and any key it does not know, stay. */
function repairTheme(doc: FormDoc, repaired: string[]): void {
  if (doc.theme === undefined) return
  if (!isObj(doc.theme)) { delete doc.theme; repaired.push('theme'); return }
  const th = doc.theme
  for (const k of ['accent', 'background'] as const) {
    if (th[k] !== undefined && !isHexColour(th[k])) { delete th[k]; repaired.push(`theme.${k}`) }
  }
  for (const k of ['font', 'corners', 'header'] as const) {
    if (th[k] !== undefined && !isThemeWord(th[k])) { delete th[k]; repaired.push(`theme.${k}`) }
  }
}

// ───────────────────────────────────────────────────────────────── loading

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

const posInt = (v: unknown, max: number): boolean =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max

/** The validation rules of one item (rules.ts): a value of the wrong type or
 *  out of range is dropped; a minimum above its maximum drops both. Checked
 *  on every type, so a rule left on a retyped item is still well formed. A
 *  pattern that does not compile is KEPT (it may be a newer engine's syntax);
 *  fill mode ignores it and the builder warns. */
function repairRules(item: Item, where: string, repaired: string[]): void {
  const drop = (k: string): void => { delete item[k]; repaired.push(`${where}: ${k}`) }
  for (const k of ['minPick', 'maxPick']) if (item[k] !== undefined && !posInt(item[k], MAX_OPTIONS + 1)) drop(k)
  if (typeof item.minPick === 'number' && typeof item.maxPick === 'number' && item.minPick > item.maxPick) { drop('minPick'); drop('maxPick') }
  if (item.minLength !== undefined && !posInt(item.minLength, MAX_TEXT_ANSWER)) drop('minLength')
  if (typeof item.minLength === 'number' && posInt(item.maxLength, MAX_TEXT_ANSWER) && item.minLength > (item.maxLength as number)) drop('minLength')
  if (item.pattern !== undefined && (typeof item.pattern !== 'string' || item.pattern.length > PATTERN_MAX)) drop('pattern')
  if (item.patternHint !== undefined && (typeof item.patternHint !== 'string' || item.patternHint.length > MAX_LABEL)) drop('patternHint')
  if (item.integer !== undefined && typeof item.integer !== 'boolean') drop('integer')
  for (const k of ['minDate', 'maxDate']) if (item[k] !== undefined && !(typeof item[k] === 'string' && isRealDate(item[k] as string))) drop(k)
  if (typeof item.minDate === 'string' && typeof item.maxDate === 'string' && item.minDate > item.maxDate) { drop('minDate'); drop('maxDate') }
}

/** The closing fields of `settings`: the wrong type or an unreadable time is dropped. */
function repairClosing(doc: FormDoc, repaired: string[]): void {
  const s = doc.settings
  if (!isObj(s)) return
  const drop = (k: string): void => { delete s[k]; repaired.push(`settings.${k}`) }
  if (s.closed !== undefined && typeof s.closed !== 'boolean') drop('closed')
  if (s.closesAt !== undefined && (typeof s.closesAt !== 'string' || s.closesAt.length > 64 || !Number.isFinite(Date.parse(s.closesAt)))) drop('closesAt')
  if (s.closedMessage !== undefined && (typeof s.closedMessage !== 'string' || s.closedMessage.length > MAX_LABEL)) drop('closedMessage')
}

export type ParseResult =
  | { ok: true; doc: FormDoc; repaired: string[]; frozen?: 'version' }
  | { ok: false; err: 'empty' | 'json' | 'format' | 'shape'; detail: string }

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * Read a form out of the embedded block.
 *
 * THE LOAD CONTRACT: only a block that is truly EMPTY may become a new form.
 * Anything else that fails to read is somebody's form and somebody's
 * responses, and replacing it with a blank one would be a loss the first save
 * makes permanent, so every other failure is reported and the caller refuses
 * to open.
 *
 * Repairs are the ones a form cannot work without, are DETERMINISTIC
 * (position-derived, so two readers of one damaged file repair it the same
 * way), and are reported. Unknown keys stay where they are.
 */
export function parseDoc(text: string): ParseResult {
  if (!text.trim()) return { ok: false, err: 'empty', detail: '' }
  let raw: unknown
  try { raw = JSON.parse(text) } catch (e) {
    return { ok: false, err: 'json', detail: `The form inside this file is not readable JSON (${(e as Error).message}).` }
  }
  if (!isObj(raw)) return { ok: false, err: 'shape', detail: 'The form inside this file is not a document.' }
  if (raw.format !== FORMAT) {
    return { ok: false, err: 'format', detail: `This file holds "${String(raw.format).slice(0, 40)}", not a bento/form document.` }
  }
  if (!Array.isArray(raw.pages)) return { ok: false, err: 'shape', detail: 'The form inside this file has no pages.' }

  const repaired: string[] = []
  const doc = raw as unknown as FormDoc
  const version = typeof raw.version === 'number' && Number.isInteger(raw.version) ? raw.version : 0
  const frozen = version > VERSION ? 'version' as const : undefined
  if (version < 1) { doc.version = VERSION; repaired.push('version') }
  if (typeof doc.docId !== 'string' || !doc.docId) { doc.docId = newDocId(); repaired.push('docId') }
  if (typeof doc.title !== 'string') { doc.title = 'Untitled form'; repaired.push('title') }
  if (doc.pages.length > MAX_PAGES) return { ok: false, err: 'shape', detail: 'The form inside this file has too many pages to open.' }

  const seen = new Set<string>()
  const claim = (want: unknown, fallback: string): string => {
    let id = isSafeId(want) && !seen.has(want) ? want : fallback
    while (seen.has(id)) id += 'x'
    seen.add(id)
    return id
  }
  let count = 0
  doc.pages = doc.pages.filter(isObj) as Page[]
  if (!doc.pages.length) { doc.pages = [{ id: 'p1', items: [] }]; repaired.push('pages') }
  doc.pages.forEach((page, pi) => {
    const pid = claim(page.id, `p${pi + 1}`)
    if (pid !== page.id) { page.id = pid; repaired.push(`page ${pi + 1}: id`) }
    if (!Array.isArray(page.items)) { page.items = []; repaired.push(`page ${pi + 1}: items`) }
    page.items = page.items.filter(isObj) as Item[]
    page.items.forEach((item, ii) => {
      count++
      const where = `page ${pi + 1} item ${ii + 1}`
      const id = claim(item.id, `q${pi + 1}_${ii + 1}`)
      if (id !== item.id) { item.id = id; repaired.push(`${where}: id`) }
      if (!(ITEM_TYPES as readonly string[]).includes(item.type)) {
        // an unknown type (a newer build's) is kept as data and shown as a note
        if (typeof item.type !== 'string') { item.type = 'note'; repaired.push(`${where}: type`) }
      }
      if (typeof item.label !== 'string') { item.label = ''; repaired.push(`${where}: label`) }
      for (const k of ['feedbackRight', 'feedbackWrong'] as const) {
        const v: unknown = item[k]
        if (v === undefined) continue
        if (typeof v !== 'string') { delete item[k]; repaired.push(`${where}: ${k}`) }
        else if (v.length > MAX_FEEDBACK) { item[k] = v.slice(0, MAX_FEEDBACK); repaired.push(`${where}: ${k}`) }
      }
      // the lists a type cannot work without: unique safe ids, text labels
      const list = (key: 'options' | 'rows', word: string, stem: string): void => {
        if (!Array.isArray(item[key])) { item[key] = []; repaired.push(`${where}: ${key}`) }
        const oseen = new Set<string>()
        const kept = ((item[key] as unknown[]).filter(isObj) as unknown as Option[]).slice(0, MAX_OPTIONS)
        item[key] = kept
        kept.forEach((o, oi) => {
          let oid = isSafeId(o.id) && !oseen.has(o.id) ? o.id : `${stem}${oi + 1}`
          while (oseen.has(oid)) oid += 'x'
          oseen.add(oid)
          if (oid !== o.id) { o.id = oid; repaired.push(`${where} ${word} ${oi + 1}: id`) }
          if (typeof o.label !== 'string') { o.label = ''; repaired.push(`${where} ${word} ${oi + 1}: label`) }
        })
      }
      if (HAS_OPTIONS.includes(item.type)) list('options', 'option', 'o')
      if (item.type === 'matrix') list('rows', 'row', 'r')
      repairRules(item, where, repaired)
    })
  })
  if (count > MAX_ITEMS) return { ok: false, err: 'shape', detail: 'The form inside this file has too many questions to open.' }
  readFlow(doc, repaired, claim)
  readVars(doc, repaired, claim)
  repairLanguages(doc, repaired)

  if (doc.responses !== undefined && !isObj(doc.responses)) { delete doc.responses; repaired.push('responses') }
  // settings that are not an object go (reported): nothing below reads them
  if (doc.settings !== undefined && !isObj(doc.settings)) { delete doc.settings; repaired.push('settings') }
  if (doc.settings?.oneAtATime !== undefined && typeof doc.settings.oneAtATime !== 'boolean') {
    delete doc.settings.oneAtATime
    repaired.push('settings.oneAtATime')
  }
  repairTheme(doc, repaired)
  repairClosing(doc, repaired)
  // The kiosk timings: not a number goes (the default applies), a number is
  // brought to a whole one within bounds. Anything else in settings is kept.
  if (isObj(doc.settings)) {
    for (const key of ['kioskIdle', 'kioskReturn'] as const) {
      const was = doc.settings[key]
      if (was === undefined) continue
      const now = kioskValue(key, was)
      if (now !== null && now === was) continue
      if (now === null) delete doc.settings[key]
      else doc.settings[key] = now
      repaired.push(`settings.${key}`)
    }
  }
  if (doc.collect !== undefined && (!isObj(doc.collect) || typeof doc.collect.pub !== 'string')) {
    // a form copy with no usable key cannot seal: say so rather than guess
    if (doc.copy === 'form' || doc.copy === 'collector') return { ok: false, err: 'shape', detail: 'This form has lost the key its answers are sealed with. Ask its owner for a fresh copy.' }
    delete doc.collect
    repaired.push('collect')
  }
  if (doc.copy !== undefined && doc.copy !== 'form' && doc.copy !== 'collector') { delete doc.copy; repaired.push('copy') }
  // A form or collector copy carries no private key and no responses, whatever the file says.
  if (doc.copy !== undefined) {
    if (doc.collect?.priv !== undefined) { delete doc.collect.priv; repaired.push('collect.priv') }
    if (doc.responses !== undefined) { delete doc.responses; repaired.push('responses') }
    if (!doc.collect) return { ok: false, err: 'shape', detail: 'This form has lost the key its answers are sealed with. Ask its owner for a fresh copy.' }
  }
  // Rule 6. Junk among the envelopes costs only the junk: what a device has
  // gathered is never refused because part of the list is damaged.
  if (doc.copy === 'collector') {
    if (typeof doc.collects !== 'string' || !doc.collects || doc.collects.length > ENV_MAX_FORM_ID) {
      return { ok: false, err: 'shape', detail: 'This collector file no longer says which form it collects for. Ask the form\'s owner for a fresh copy.' }
    }
    const read = readSealed(doc.sealed, sealingId(doc))
    if (read.dropped) repaired.push(`sealed: ${read.dropped} dropped`)
    else if (doc.sealed !== undefined && !Array.isArray(doc.sealed)) repaired.push('sealed')
    doc.sealed = read.kept
  } else {
    if (doc.sealed !== undefined) { delete doc.sealed; repaired.push('sealed') }
    if (doc.collects !== undefined) { delete doc.collects; repaired.push('collects') }
  }
  return frozen ? { ok: true, doc, repaired, frozen } : { ok: true, doc, repaired }
}

/** A jump's or `next`'s destination as a value: 'submit' or a safe id.
 *  Whether it names a LATER page is logic.ts's question, not the shape's. */
const isTarget = (v: unknown): v is string => v === SUBMIT || isSafeId(v)

/**
 * Branching and endings, read like the rest: a destination that is not a
 * destination, a jump that is not a jump, an ending that is not an ending is
 * dropped (or, where the rest of it is usable, repaired) and reported. A
 * target naming a page that is not there or not later is KEPT: it is a
 * dangling reference the builder warns about (lint), and logic ignores it.
 */
function readFlow(doc: FormDoc, repaired: string[], claim: (want: unknown, fallback: string) => string): void {
  doc.pages.forEach((page, pi) => {
    const where = `page ${pi + 1}`
    if (page.next !== undefined && !isTarget(page.next)) { delete page.next; repaired.push(`${where}: next`) }
    if (page.jumps === undefined) return
    if (!Array.isArray(page.jumps)) { delete page.jumps; repaired.push(`${where}: jumps`); return }
    const was = page.jumps.length
    page.jumps = (page.jumps as unknown[]).filter((j): j is Jump => isObj(j) && isObj(j.if) && isTarget(j.to)).slice(0, MAX_JUMPS)
    if (page.jumps.length !== was) repaired.push(`${where}: jumps: ${was - page.jumps.length} dropped`)
  })
  if (doc.endings === undefined) return
  if (!Array.isArray(doc.endings)) { delete doc.endings; repaired.push('endings'); return }
  const was = doc.endings.length
  const kept = (doc.endings as unknown[]).filter(isObj).slice(0, MAX_ENDINGS) as unknown as Ending[]
  if (kept.length !== was) repaired.push(`endings: ${was - kept.length} dropped`)
  kept.forEach((e, ei) => {
    const where = `ending ${ei + 1}`
    const id = claim(e.id, `end${ei + 1}`)
    if (id !== e.id) { e.id = id; repaired.push(`${where}: id`) }
    if (typeof e.text !== 'string') { e.text = ''; repaired.push(`${where}: text`) }
    if (e.title !== undefined && typeof e.title !== 'string') { delete e.title; repaired.push(`${where}: title`) }
    if (e.showIf !== undefined && !isObj(e.showIf)) { delete e.showIf; repaired.push(`${where}: showIf`) }
  })
  doc.endings = kept
}

const isAddable = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MAX_ADD

/** An `add` map as it may be kept: safe variable ids, bounded finite numbers,
 *  at most MAX_VARS of them. undefined when nothing is left. */
function cleanAdds(v: unknown): Adds | undefined {
  if (!isObj(v)) return undefined
  const out: Adds = {}
  let n = 0
  for (const k of Object.keys(v)) {
    if (n >= MAX_VARS) break
    if (isSafeId(k) && isAddable(v[k])) { out[k] = v[k] as number; n++ }
  }
  return n ? out : undefined
}

/**
 * Calculations, read like the rest: a variable that is not an object, or
 * beyond MAX_VARS, is dropped; a missing or repeated id is renumbered by
 * position (`v<n>`), and so is one a page, question or ending already holds
 * (one namespace: the builder and lint address all four by id); a non-string
 * name becomes ''; a start that is not a
 * bounded number is dropped. An `add` map keeps only safe ids with bounded
 * finite numbers. A map naming a variable that is not there is KEPT (lint
 * warns; it adds to nothing). All reported.
 */
function readVars(doc: FormDoc, repaired: string[], claim: (want: unknown, fallback: string) => string): void {
  const fixAdds = (o: Record<string, unknown>, key: string, where: string): void => {
    if (o[key] === undefined) return
    const kept = cleanAdds(o[key])
    const was = isObj(o[key]) ? Object.keys(o[key] as object).length : -1
    if (!kept) { delete o[key]; repaired.push(`${where}: ${key}`); return }
    if (Object.keys(kept).length !== was) repaired.push(`${where}: ${key}`)
    o[key] = kept
  }
  doc.pages.forEach((page, pi) => page.items.forEach((item, ii) => {
    const where = `page ${pi + 1} item ${ii + 1}`
    for (const key of ADD_KEYS) fixAdds(item, key, where)
    if (Array.isArray(item.options)) item.options.forEach((o, oi) => fixAdds(o, 'add', `${where} option ${oi + 1}`))
  }))
  if (doc.vars === undefined) return
  if (!Array.isArray(doc.vars)) { delete doc.vars; repaired.push('vars'); return }
  const was = doc.vars.length
  const kept = (doc.vars as unknown[]).filter(isObj).slice(0, MAX_VARS) as unknown as Var[]
  if (kept.length !== was) repaired.push(`vars: ${was - kept.length} dropped`)
  kept.forEach((v, vi) => {
    const where = `variable ${vi + 1}`
    const id = claim(v.id, `v${vi + 1}`)
    if (id !== v.id) { v.id = id; repaired.push(`${where}: id`) }
    if (typeof v.name !== 'string') { v.name = ''; repaired.push(`${where}: name`) }
    if (v.start !== undefined && !isAddable(v.start)) { delete v.start; repaired.push(`${where}: start`) }
  })
  doc.vars = kept
}

// ───────────────────────────────────────────────────────────────── languages

const okText = (v: unknown): boolean => typeof v === 'string' && v.length <= MAX_LABEL

/**
 * Rule 8, on load: `languages` is a list of distinct codes, and every `tr` is
 * a map of language code to an object whose known fields are bounded text
 * (options and rows: safe id -> text). Anything else is dropped, entry by
 * entry, in file order, and reported; unknown fields inside an entry stay.
 */
function repairLanguages(doc: FormDoc, repaired: string[]): void {
  if (doc.languages !== undefined) {
    const raw = doc.languages
    const seen = new Set<string>()
    const kept = Array.isArray(raw)
      ? raw.filter((c): c is string => {
        if (!isLangCode(c) || seen.has(c.toLowerCase())) return false
        seen.add(c.toLowerCase())
        return true
      }).slice(0, MAX_LANGUAGES)
      : []
    if (!Array.isArray(raw) || kept.length !== raw.length) repaired.push('languages')
    if (kept.length) doc.languages = kept
    else delete doc.languages
  }
  const map = (holder: Record<string, unknown>, where: string, fields: readonly string[], lists: readonly string[]): void => {
    if (holder.tr === undefined) return
    if (!isObj(holder.tr)) { delete holder.tr; repaired.push(`${where}tr`); return }
    const tr = holder.tr
    let n = 0
    for (const code of Object.keys(tr)) {
      const entry = tr[code]
      if (!isLangCode(code) || !isObj(entry) || ++n > MAX_LANGUAGES) { delete tr[code]; repaired.push(`${where}tr ${code.slice(0, 40)}`); continue }
      for (const f of fields) {
        if (entry[f] !== undefined && !okText(entry[f])) { delete entry[f]; repaired.push(`${where}tr ${code} ${f}`) }
      }
      for (const f of lists) {
        const list = entry[f]
        if (list === undefined) continue
        if (!isObj(list)) { delete entry[f]; repaired.push(`${where}tr ${code} ${f}`); continue }
        let m = 0
        for (const id of Object.keys(list)) {
          if (!isSafeId(id) || !okText(list[id]) || ++m > MAX_OPTIONS) { delete list[id]; repaired.push(`${where}tr ${code} ${f} ${id.slice(0, 64)}`) }
        }
      }
    }
  }
  map(doc as Record<string, unknown>, '', ['title', 'description', 'confirm', 'closed'], [])
  doc.pages.forEach((page, pi) => {
    map(page, `page ${pi + 1}: `, ['title'], [])
    page.items.forEach((item, ii) => map(item, `page ${pi + 1} item ${ii + 1}: `, ['label', 'help', 'minLabel', 'maxLabel', 'patternHint', 'feedbackRight', 'feedbackWrong'], ['options', 'rows']))
  })
  if (Array.isArray(doc.endings)) doc.endings.forEach((e, ei) => { if (isObj(e)) map(e, `ending ${ei + 1}: `, ['title', 'text'], []) })
}

// ───────────────────────────────────────────────────────────────── copies

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

/** The answer key: the item fields a graded quiz keeps in the owner file, and
 *  a practice quiz (keyTravels) lets travel. respondentCopy removes them and
 *  revisionText leaves them out, both from this one list. */
export const KEY_FIELDS = ['correct', 'points', 'feedbackRight', 'feedbackWrong'] as const

/** Whether the answer key may travel in the form copy. */
export const keyTravels = (doc: FormDoc): boolean => !!doc.quiz?.on && !!doc.quiz.feedback

/**
 * The copy people fill in: the owner file minus everything only its owner may
 * hold. THE ONE PLACE this happens (rule 2). Returns null when the form has
 * no collection key yet (the caller mints one first).
 */
export function respondentCopy(doc: FormDoc): FormDoc | null {
  if (!doc.collect?.pub) return null
  // `sealed` is skipped before the clone: it can be megabytes, and no copy made here keeps it
  const { sealed: _sealed, collects: _collects, ...rest } = doc
  const copy = clone(rest) as FormDoc
  for (const k of OWNER_ONLY) delete copy[k]
  // the kernel's collab block (a co-authoring room) is the owners', never a respondent's
  delete copy.collab
  copy.collect = { v: 1, pub: doc.collect.pub }
  copy.copy = 'form'
  if (!keyTravels(doc)) {
    for (const page of copy.pages) for (const item of page.items) {
      for (const k of KEY_FIELDS) delete item[k]
      // the feedback's translations are the key's too: they may say the answer
      if (isObj(item.tr)) {
        for (const code of Object.keys(item.tr)) {
          const e = item.tr[code]
          if (!isObj(e)) continue
          delete e.feedbackRight
          delete e.feedbackWrong
          if (!Object.keys(e).length) delete item.tr[code]
        }
        if (!Object.keys(item.tr).length) delete item.tr
      }
    }
  }
  delete copy.readonly
  delete copy.template
  return copy
}

/**
 * The copy for one device that gathers answers from many people: exactly the
 * form copy (rule 2), marked, with its own docId (rule 7) and nothing
 * collected yet.
 */
export function collectorCopy(doc: FormDoc): FormDoc | null {
  const copy = respondentCopy(doc)
  if (!copy) return null
  copy.copy = 'collector'
  copy.collects = doc.docId
  copy.docId = newDocId()
  copy.sealed = []
  return copy
}

/** "Duplicate as new form": the questions under a NEW identity, with no key
 *  (the caller mints a fresh one) and no responses. */
export function duplicateAsNew(doc: FormDoc): FormDoc {
  const copy = clone(doc)
  copy.docId = newDocId()
  const now = new Date().toISOString()
  copy.created = now
  copy.modified = now
  delete copy.responses
  delete copy.collect
  delete copy.collab
  delete copy.copy
  delete copy.sealed
  delete copy.collects
  delete copy.readonly
  return copy
}

// ───────────────────────────────────────────────────────────────── revision

const canonical = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`
  }
  return JSON.stringify(v) ?? 'null'
}

/** What the revision covers: the questions as BOTH copies hold them. The
 *  answer key and what answers add to the calculations (`add`, `addYes`,
 *  `addNo`, `addAnswer`) are left out: re-weighting a score must not mark
 *  every response as from an earlier version. The answer key is left out even when it travels, so turning feedback on or off
 *  does not orphan responses. Branching (`jumps`, `next`) lives on the pages
 *  and so is covered: it decides which questions a response could answer.
 *  `endings` are not: they are what the respondent reads after Submit, and
 *  rewording one must not mark every response as from an earlier version.
 *  Translations are left out too (rule 8): a response given in any language
 *  answers the same ids. Nothing outside `pages` is in it: the title, the
 *  settings and the theme can change under collected responses (rule 9). */
export function revisionText(doc: FormDoc): string {
  const pages = doc.pages.map((p) => {
    const { tr: _t, ...page } = p
    return {
      ...page,
      items: p.items.map((i) => {
        const { addYes: _y, addNo: _n, addAnswer: _a, tr: _tr, ...rest } = i
        const kept: Record<string, unknown> = rest
        for (const k of KEY_FIELDS) delete kept[k]
        if (Array.isArray(rest.options)) rest.options = rest.options.map((o) => { if (!isObj(o)) return o; const { add: _d, ...r } = o; return r as Option })
        return rest
      }),
    }
  })
  return canonical({ format: FORMAT, pages })
}

/** The revision: SHA-256 of revisionText, base64url, first 22 characters. */
export async function formRev(doc: FormDoc): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(revisionText(doc))))
  let s = ''
  for (const b of h) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 22)
}

// ───────────────────────────────────────────────────────────────── envelopes
//
// The SHAPE of a sealed response lives here because a collector file holds
// them (rule 6); making and opening one is seal.ts.

export const ENVELOPE_TYPE = 'bento-form-response'
export const b64len = (bytes: number): number => Math.ceil((bytes * 4) / 3)
export const ENV_MIN_BUCKET = 1024
/** The bucket a frame of `n` bytes is padded to. */
export const bucketFor = (n: number): number => {
  let b = ENV_MIN_BUCKET
  while (b < n) b *= 2
  return b
}
export const ENV_PUB_BYTES = 65
export const ENV_IV_BYTES = 12
export const ENV_TAG_BYTES = 16
export const ENV_MAX_FRAME = bucketFor(4 + MAX_RESPONSE_BYTES)
export const ENV_MAX_CT_CHARS = b64len(ENV_MAX_FRAME + ENV_TAG_BYTES)
export const ENV_MAX_FORM_ID = 256
export const ENV_MAX_REV = 64
const ENV_KEYS = ['ct', 'e', 'form', 'iv', 'rev', 't', 'v']

/** Exactly an envelope: these seven keys and no others, the right types, and
 *  every length bounded, so nothing is decoded before its size is known. */
export function isEnvelope(v: unknown): v is Envelope {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const keys = Object.keys(v).sort()
  if (keys.length !== ENV_KEYS.length || keys.some((k, i) => k !== ENV_KEYS[i])) return false
  const o = v as Record<string, unknown>
  return o.t === ENVELOPE_TYPE && o.v === 1 &&
    typeof o.form === 'string' && o.form.length > 0 && o.form.length <= ENV_MAX_FORM_ID &&
    typeof o.rev === 'string' && o.rev.length <= ENV_MAX_REV &&
    typeof o.e === 'string' && o.e.length === b64len(ENV_PUB_BYTES) &&
    typeof o.iv === 'string' && o.iv.length === b64len(ENV_IV_BYTES) &&
    typeof o.ct === 'string' && o.ct.length >= b64len(ENV_MIN_BUCKET + ENV_TAG_BYTES) && o.ct.length <= ENV_MAX_CT_CHARS
}

/** What one envelope adds to a file's JSON (itself and its comma). */
const sealedCost = (env: Envelope): number => JSON.stringify(env).length + 1

/**
 * The envelopes of a list a collector may keep: exact shape, sealed for THIS
 * form, each ciphertext once, within MAX_SEALED and MAX_SEALED_BYTES. `list`
 * is a stranger's data (a file, a recovery snapshot); the rest is counted, not
 * thrown on. Deterministic: first come, first kept.
 */
export function readSealed(list: unknown, formId: string): { kept: Envelope[]; bytes: number; dropped: number } {
  const kept: Envelope[] = []
  if (!Array.isArray(list)) return { kept, bytes: 0, dropped: 0 }
  const seen = new Set<string>()
  let bytes = 0
  for (const v of list) {
    if (kept.length >= MAX_SEALED) break
    if (!isEnvelope(v) || v.form !== formId || seen.has(v.ct)) continue
    const cost = sealedCost(v)
    if (bytes + cost > MAX_SEALED_BYTES) continue
    seen.add(v.ct)
    bytes += cost
    kept.push(v)
  }
  return { kept, bytes, dropped: list.length - kept.length }
}

/**
 * Append envelopes to a collector's `sealed` (append-only: nothing already
 * held moves or changes). Returns how many were added; one already held (by
 * ciphertext) or one the bounds have no room for is not.
 */
export function appendSealed(doc: FormDoc, more: Envelope[]): number {
  const had = doc.sealed ?? []
  const next = readSealed([...had, ...more], sealingId(doc)).kept
  // readSealed keeps the first of everything, so `had` (already clean) is its prefix
  doc.sealed = next
  return next.length - had.length
}

/**
 * Take in envelopes kept somewhere else (the file, the browser) BEFORE that
 * place is written over. ALL OR NOTHING: when one of them does not fit this
 * returns false and changes nothing, and writing would lose it. Never drops
 * one already held, so the union is never smaller than either side.
 */
export function absorbSealed(doc: FormDoc, list: unknown): boolean {
  const theirs = readSealed(list, sealingId(doc)).kept
  const next = readSealed([...(doc.sealed ?? []), ...theirs], sealingId(doc)).kept
  if (!holdsSealed(next, theirs)) return false
  doc.sealed = next
  return true
}

/** Whether every one of `all` is in `held`. */
export function holdsSealed(held: Envelope[], all: Envelope[]): boolean {
  const cts = new Set(held.map((e) => e.ct))
  return all.every((e) => cts.has(e.ct))
}

/** Whether a collector can take one more response of any size. */
export function sealedFull(doc: FormDoc): boolean {
  const { kept, bytes } = readSealed(doc.sealed ?? [], sealingId(doc))
  return kept.length >= MAX_SEALED || bytes + ENV_MAX_CT_CHARS + 512 > MAX_SEALED_BYTES
}

// ───────────────────────────────────────────────────────────────── responses

export type Accepted = 'added' | 'updated' | 'duplicate'

const isIdList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length <= MAX_OPTIONS && v.every((x) => typeof x === 'string' && x.length <= 64)

/**
 * One answer of a bounded, known shape, or undefined. A matrix answer is
 * REBUILT rather than passed through: at most MAX_OPTIONS rows, every key a
 * safe id (so never `__proto__`), every value an id or a bounded list of
 * them. One bad row refuses the whole answer; nothing of it is kept.
 * Which shape belongs to which question is logic.ts cleanAnswer's business.
 */
export function readAnswer(v: unknown): Answer | undefined {
  if (typeof v === 'string') return v.length <= MAX_TEXT_ANSWER ? v : undefined
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  if (Array.isArray(v)) return isIdList(v) ? v : undefined
  if (!isObj(v)) return undefined
  const keys = Object.keys(v)
  if (keys.length > MAX_OPTIONS) return undefined
  const out: MatrixAnswer = {}
  for (const k of keys) {
    const x = v[k]
    if (!isSafeId(k)) return undefined
    if (typeof x === 'string' ? x.length > 64 : !isIdList(x)) return undefined
    out[k] = x as string | string[]
  }
  return out
}

/**
 * Judge an opened envelope's payload as a response: an exact, bounded shape,
 * or null. What a respondent sent is DATA from a stranger: nothing here trusts
 * a type or a size.
 *
 * An answer to a question this form does not have NOW is kept, bounded: the
 * question may have been deleted a moment ago, and Undo, a restored version or
 * a recovery snapshot can bring it back. Dropping the answer would lose it for
 * good, since the same response again is a duplicate. Results and the exports
 * read by question, so nothing shows or leaves until the question is back.
 */
export function readResponse(doc: FormDoc, payload: unknown): Response | null {
  if (!isObj(payload)) return null
  const { rid, at, rev, answers, lang } = payload
  if (!isSafeId(rid) || typeof at !== 'number' || !Number.isFinite(at) || typeof rev !== 'string' || rev.length > 64) return null
  if (!isObj(answers)) return null
  const known = new Set<string>()
  // the ONE derived key a response may carry: the text beside "Other", and
  // only for a question that offers it
  const others = new Set<string>()
  // on the form, and never answered: a text block
  const mute = new Set(allItems(doc).filter((i) => i.type === 'note').map((i) => i.id))
  let extra = 0
  for (const i of questions(doc)) {
    known.add(i.id)
    if (i.other === true && OTHER_TYPES.includes(i.type)) others.add(otherKey(i.id))
  }
  const clean: Answers = {}
  for (const k of Object.keys(answers)) {
    if (!Object.hasOwn(answers, k)) continue
    const v = answers[k]
    if (others.has(k)) {
      if (typeof v === 'string' && v.length <= MAX_TEXT_ANSWER) clean[k] = v
      continue
    }
    if (!known.has(k)) {
      const gone = k.endsWith(OTHER_ID) ? k.slice(0, -OTHER_ID.length) : k
      if (!isSafeId(gone) || gone in Object.prototype || known.has(gone) || mute.has(gone) || ++extra > MAX_ITEMS) continue
      if (gone !== k) {
        // the text beside "Other" only where "Other" was chosen
        const chosen = Object.hasOwn(answers, gone) ? answers[gone] : undefined
        if ((chosen === OTHER_ID || (Array.isArray(chosen) && chosen.includes(OTHER_ID))) && typeof v === 'string' && v.length <= MAX_TEXT_ANSWER) clean[k] = v
        continue
      }
    }
    const a = readAnswer(v)
    if (a !== undefined) clean[k] = a
  }
  // the language it was answered in: kept only as a well-formed code
  return isLangCode(lang) ? { rid, at, rev, answers: clean, lang } : { rid, at, rev, answers: clean }
}

/** How many of a response's answers are to questions this form does not have. */
export function strayAnswers(doc: FormDoc, r: Response): number {
  const known = new Set(questions(doc).flatMap((i) => [i.id, otherKey(i.id)]))
  return Object.keys(r.answers).filter((k) => !known.has(k) && !k.endsWith(OTHER_ID)).length
}

/** Put a response into the owner file. The same `rid` again replaces the
 *  earlier one only when it is newer; the same one again is a duplicate,
 *  unless it brings answers the earlier copy lacks (an older build dropped
 *  those to a deleted question): then only those are added. */
export function acceptResponse(doc: FormDoc, r: Response): Accepted {
  const map = (doc.responses ??= {})
  const had = Object.hasOwn(map, r.rid) ? map[r.rid] : undefined
  if (!had) { map[r.rid] = r; return 'added' }
  if (r.at === had.at && r.rev === had.rev) {
    const more = Object.keys(r.answers).filter((k) => !Object.hasOwn(had.answers ?? {}, k))
    if (!more.length) return 'duplicate'
    const next = { ...had, answers: { ...had.answers, ...Object.fromEntries(more.map((k) => [k, r.answers[k]])) } }
    // what one response may bring, it may not exceed in pieces
    if (strayAnswers(doc, next) > MAX_ITEMS || JSON.stringify(next.answers).length > MAX_RESPONSE_BYTES) return 'duplicate'
    map[r.rid] = next
    return 'updated'
  }
  if (r.at <= had.at) return 'duplicate'
  map[r.rid] = { ...r, ...(had.test ? { test: true } : {}) }
  return 'updated'
}
