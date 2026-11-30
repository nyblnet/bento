// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The `bento/form` document model. This file IS the format.
//
// One format, two copies in this version:
//
//   - the OWNER FILE holds the questions, the collection key pair and every
//     response it has gathered; it boots into the builder;
//   - the FORM (`copy: 'form'`) is the same document with the private key,
//     the responses and (for a graded quiz) the answer key removed; it boots
//     into fill mode and can never become an owner file again, because the
//     private key is simply not in it.
//
// A response is not a document. It is a small sealed envelope (seal.ts) that
// only a holder of the owner file can open.
//
// Rules the rest of the app relies on:
//
//   1. ANSWERS ARE KEYED BY ID. An answer names its item by `Item.id` and a
//      chosen option by `Option.id`, never by label, so renaming, reordering
//      or translating a question cannot corrupt what was collected.
//   2. `respondentCopy()` IS THE ONLY PLACE A FORM COPY IS MADE. Every
//      owner-only field is listed in OWNER_ONLY and removed there.
//   3. LOGIC IS DATA. Conditions are plain objects (logic.ts evaluates them);
//      nothing in a document is ever code.
//   4. THE REVISION (`formRev`) names the question set a response answered.
//      It is computed over what BOTH copies hold (no answer key, no keys, no
//      responses), so the form copy and the owner file agree on it.
//   5. Unknown fields are preserved: a newer build's document survives a
//      round trip through this one.

export const FORMAT = 'bento/form'
export const VERSION = 1

// ───────────────────────────────────────────────────────────────── shape

/** `note` is text shown between questions; it takes no answer. */
export const ITEM_TYPES = [
  'text', 'paragraph', 'choice', 'multi', 'dropdown', 'scale', 'number', 'date',
  'yesno', 'rating', 'ranking', 'matrix', 'time', 'email', 'url', 'phone', 'consent',
  'note',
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

export interface Option {
  id: string
  label: string
}

export const COND_OPS = ['is', 'isNot', 'has', 'lt', 'gt', 'answered', 'empty'] as const
export type CondOp = typeof COND_OPS[number]

/** One test on an earlier answer. `v` is an option id for choices, text or a
 *  number otherwise; `answered` and `empty` take none. */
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
  /** The question (or, for a note, its text). Plain text. */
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
  showIf?: ShowIf
  /** Quiz, OWNER-ONLY unless the quiz gives instant feedback: the points this
   *  item is worth and what counts as right (option ids; or accepted text,
   *  compared trimmed and case-insensitively; or the number as text). */
  points?: number
  correct?: string[]
  [extra: string]: unknown
}

export interface Page {
  id: string
  title?: string
  items: Item[]
  showIf?: ShowIf
  [extra: string]: unknown
}

/** A matrix answer: row id -> the column chosen (or, for `multiple`, the
 *  columns chosen). Rows left unanswered are absent. */
export type MatrixAnswer = Record<string, string | string[]>

/** text, paragraph, date (YYYY-MM-DD), time (HH:MM), email, url, phone, choice
 *  and dropdown (an option id), yesno ('yes' | 'no'), consent ('yes'): string.
 *  number, scale and rating: number. multi: option ids. ranking: EVERY option
 *  id once, best first. matrix: MatrixAnswer.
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
  /** Shown after a response is sealed. */
  confirm?: string
  /** Show "Page 2 of 4". Default on. */
  progress?: boolean
  [extra: string]: unknown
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
  quiz?: Quiz
  collect?: Collect
  /** OWNER-ONLY. Keyed by `rid`. */
  responses?: Record<string, Response>
  /** Present on the copy people fill in. Absent on an owner file. */
  copy?: 'form'
  readonly?: boolean
  template?: boolean
  policy?: string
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
/** A sealed envelope's plaintext, before padding. An import refuses more. */
export const MAX_RESPONSE_BYTES = 256 * 1024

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

// ───────────────────────────────────────────────────────────────── making

export function newItem(type: ItemType): Item {
  const item: Item = { id: uid('q'), type, label: '' }
  if (OPTION_TYPES.includes(type)) {
    item.options = [{ id: uid('o'), label: 'Option 1' }, { id: uid('o'), label: 'Option 2' }]
  }
  if (type === 'scale') { item.min = 1; item.max = 5 }
  if (type === 'rating') item.max = RATING_DEFAULT_MAX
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

export const isOwnerFile = (doc: FormDoc): boolean => doc.copy !== 'form'

export const allItems = (doc: FormDoc): Item[] => doc.pages.flatMap((p) => p.items)

/** The items that take an answer, in order. */
export const questions = (doc: FormDoc): Item[] => allItems(doc).filter((i) => i.type !== 'note')

export const findItem = (doc: FormDoc, id: string): Item | undefined => allItems(doc).find((i) => i.id === id)

export const optionLabel = (item: Item, optionId: string): string =>
  item.options?.find((o) => o.id === optionId)?.label ?? optionId

export const responseList = (doc: FormDoc): Response[] =>
  Object.values(doc.responses ?? {}).sort((a, b) => a.at - b.at || (a.rid < b.rid ? -1 : 1))

// ───────────────────────────────────────────────────────────────── loading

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
    })
  })
  if (count > MAX_ITEMS) return { ok: false, err: 'shape', detail: 'The form inside this file has too many questions to open.' }

  if (doc.responses !== undefined && !isObj(doc.responses)) { delete doc.responses; repaired.push('responses') }
  if (doc.collect !== undefined && (!isObj(doc.collect) || typeof doc.collect.pub !== 'string')) {
    // a form copy with no usable key cannot seal: say so rather than guess
    if (doc.copy === 'form') return { ok: false, err: 'shape', detail: 'This form has lost the key its answers are sealed with. Ask its owner for a fresh copy.' }
    delete doc.collect
    repaired.push('collect')
  }
  if (doc.copy !== undefined && doc.copy !== 'form') { delete doc.copy; repaired.push('copy') }
  // A form copy carries no private key and no responses, whatever the file says.
  if (doc.copy === 'form') {
    if (doc.collect?.priv !== undefined) { delete doc.collect.priv; repaired.push('collect.priv') }
    if (doc.responses !== undefined) { delete doc.responses; repaired.push('responses') }
    if (!doc.collect) return { ok: false, err: 'shape', detail: 'This form has lost the key its answers are sealed with. Ask its owner for a fresh copy.' }
  }
  return frozen ? { ok: true, doc, repaired, frozen } : { ok: true, doc, repaired }
}

// ───────────────────────────────────────────────────────────────── copies

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

/** Whether the answer key may travel in the form copy. */
export const keyTravels = (doc: FormDoc): boolean => !!doc.quiz?.on && !!doc.quiz.feedback

/**
 * The copy people fill in: the owner file minus everything only its owner may
 * hold. THE ONE PLACE this happens (rule 2). Returns null when the form has
 * no collection key yet (the caller mints one first).
 */
export function respondentCopy(doc: FormDoc): FormDoc | null {
  if (!doc.collect?.pub) return null
  const copy = clone(doc)
  for (const k of OWNER_ONLY) delete copy[k]
  // the kernel's collab block (a co-authoring room) is the owners', never a respondent's
  delete copy.collab
  copy.collect = { v: 1, pub: doc.collect.pub }
  copy.copy = 'form'
  if (!keyTravels(doc)) {
    for (const page of copy.pages) for (const item of page.items) { delete item.correct; delete item.points }
  }
  delete copy.readonly
  delete copy.template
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
 *  answer key is left out even when it travels, so turning feedback on or off
 *  does not orphan responses. */
export function revisionText(doc: FormDoc): string {
  const pages = doc.pages.map((p) => ({
    ...p,
    items: p.items.map((i) => { const { correct: _c, points: _p, ...rest } = i; return rest }),
  }))
  return canonical({ format: FORMAT, pages })
}

/** The revision: SHA-256 of revisionText, base64url, first 22 characters. */
export async function formRev(doc: FormDoc): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(revisionText(doc))))
  let s = ''
  for (const b of h) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 22)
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
 * or null. What a respondent sent is DATA from a stranger: answers to ids this
 * form does not have are dropped, and nothing here trusts a type or a size.
 */
export function readResponse(doc: FormDoc, payload: unknown): Response | null {
  if (!isObj(payload)) return null
  const { rid, at, rev, answers } = payload
  if (!isSafeId(rid) || typeof at !== 'number' || !Number.isFinite(at) || typeof rev !== 'string' || rev.length > 64) return null
  if (!isObj(answers)) return null
  const known = new Set<string>()
  // the ONE derived key a response may carry: the text beside "Other", and
  // only for a question that offers it
  const others = new Set<string>()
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
    if (!known.has(k)) continue
    const a = readAnswer(v)
    if (a !== undefined) clean[k] = a
  }
  return { rid, at, rev, answers: clean }
}

/** Put a response into the owner file. The same `rid` again replaces the
 *  earlier one only when it is newer; an identical one is a duplicate. */
export function acceptResponse(doc: FormDoc, r: Response): Accepted {
  const map = (doc.responses ??= {})
  const had = Object.hasOwn(map, r.rid) ? map[r.rid] : undefined
  if (!had) { map[r.rid] = r; return 'added' }
  if (r.at <= had.at) return 'duplicate'
  map[r.rid] = { ...r, ...(had.test ? { test: true } : {}) }
  return 'updated'
}
