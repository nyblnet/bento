// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Multilingual form CONTENT (model.ts rule 8). Pure: no DOM, no storage.
//
// A form names its content languages in `languages`, base first. The base
// fields (`title`, `label`, an option's `label`…) are the base language; every
// other language sits beside them in `tr`, string by string. A string with no
// translation falls back to its base text, one string at a time, so a half
// translated form is still a whole form.
//
// The CHROME language (buttons, messages: i18n.ts) is a separate thing: a form
// can be in Dutch where bento/form has no Dutch catalog. fill mode picks the
// content language here and, where a catalog exists, the chrome follows.
//
// Every string a translator can see is an ENTRY with a stable key:
//
//   title  description  confirm  closed
//   page:<pageId>
//   item:<itemId>:label   item:<itemId>:help
//   item:<itemId>:minLabel   item:<itemId>:maxLabel   item:<itemId>:patternHint
//   item:<itemId>:feedbackRight   item:<itemId>:feedbackWrong
//   item:<itemId>:option:<optionId>   item:<itemId>:row:<rowId>
//   ending:<endingId>:title   ending:<endingId>:text
//
// The keys are what "Copy for translation" hands out and "Paste translation"
// reads back, so a translation made elsewhere lands on the right string even
// if the form was reordered meanwhile.

import {
  HAS_OPTIONS, MAX_LABEL, MAX_LANGUAGES, isLangCode,
  type DocTr, type EndingTr, type FormDoc, type Item, type ItemTr, type Page, type PageTr,
} from './model.ts'

/** The `format` of a translation hand-off ("Copy for translation"). */
export const TRANSLATION_FORMAT = 'bento/form-translation'

/** The content languages, base first; [] for a form in one language. */
export function contentLanguages(doc: FormDoc): string[] {
  return Array.isArray(doc.languages) ? doc.languages.filter(isLangCode) : []
}

/** Whether readers get a choice of content language. */
export const isMultilingual = (doc: FormDoc): boolean => contentLanguages(doc).length > 1

/** The language the base fields are written in, or null when none is named. */
export const baseLanguage = (doc: FormDoc): string | null => contentLanguages(doc)[0] ?? null

const lower = (s: string): string => s.toLowerCase()
const primary = (s: string): string => lower(s.split('-')[0])
/** Which Chinese script a zh code reads: traditional for Hant, Taiwan, Hong
 *  Kong and Macau, else simplified. */
const hanScript = (s: string): 'hant' | 'hans' => (/-(hant|tw|hk|mo)\b/i.test(s) ? 'hant' : 'hans')

/**
 * The best of `langs` for a reader who prefers `prefs` (navigator.languages
 * order). Per preference, in order: an exact match (case-insensitive), then a
 * match on the primary subtag (`de-AT` reads `de`; `de` reads `de-CH`). None:
 * the first of `langs`, the base.
 */
export function bestLanguage(langs: readonly string[], prefs: readonly string[]): string {
  for (const p of prefs) {
    if (typeof p !== 'string' || !p) continue
    const exact = langs.find((l) => lower(l) === lower(p))
    if (exact) return exact
    // Chinese is two written languages: a zh-TW reader takes zh-Hant over a
    // zh-Hans listed first, and only then any Chinese
    const near = (primary(p) === 'zh' && langs.find((l) => primary(l) === 'zh' && hanScript(l) === hanScript(p)))
      || langs.find((l) => primary(l) === primary(p))
    if (near) return near
  }
  return langs[0] ?? ''
}

/**
 * The chrome catalog for a content language, out of `available` (the codes
 * the language picker offers), or null when bento/form has none. Chinese is
 * split by script: Taiwan, Hong Kong and Macau read traditional.
 */
export function chromeLocaleFor(code: string, available: readonly string[]): string | null {
  const exact = available.find((a) => lower(a) === lower(code))
  if (exact) return exact
  const p = primary(code)
  if (p === 'zh') {
    const want = hanScript(code) === 'hant' ? 'zh-Hant' : 'zh-Hans'
    return available.find((a) => a === want) ?? null
  }
  return available.find((a) => lower(a) === p) ?? null
}

/** A language's name, in `inLang` (default: itself). Falls back to the code. */
export function languageName(code: string, inLang = code): string {
  try {
    const Names = (Intl as unknown as { DisplayNames?: new (l: string[], o: { type: string; fallback?: string }) => { of(c: string): string | undefined } }).DisplayNames
    if (!Names) return code
    const name = new Names([inLang, 'en'], { type: 'language', fallback: 'code' }).of(code)
    if (!name) return code
    // a name in its own language starts with a capital where the script has one
    return inLang === code ? name.charAt(0).toLocaleUpperCase(code) + name.slice(1) : name
  } catch {
    return code
  }
}

// ───────────────────────────────────────────────────────────── resolution

const own = <T>(map: Record<string, T> | undefined, key: string): T | undefined =>
  map && typeof map === 'object' && Object.hasOwn(map, key) ? map[key] : undefined

/** A recall token `{{q1}}` or a calculation's `{{var:x}}` (recall.ts, logic.ts). */
const TOKEN_RE = /\{\{[A-Za-z0-9_:-]{1,80}\}\}/g

/** Whether `tr` keeps every token `base` holds: a token is filled in with an
 *  answer or a number, and a translation that dropped one would drop it. */
export const keepsTokens = (base: string, tr: string): boolean =>
  (base.match(TOKEN_RE) ?? []).every((tok) => tr.includes(tok))

/** The translation if there is one worth showing, else the base text. A
 *  translation that lost a token of the base is not worth showing. */
const pick = (base: string, tr: unknown): string => (typeof tr === 'string' && tr.trim() && keepsTokens(base, tr) ? tr : base)

/**
 * The form as a reader of `lang` sees it: a copy whose base fields hold the
 * words of `lang`, string by string, falling back to the base text. Ids,
 * logic and everything else are untouched, so answers given to this copy are
 * answers to the form. For the base language (or one the form does not name)
 * it is the form itself.
 */
export function localize(doc: FormDoc, lang: string): FormDoc {
  const langs = contentLanguages(doc)
  if (!langs.length || lower(lang) === lower(langs[0]) || !langs.some((l) => l === lang)) return doc
  const copy = JSON.parse(JSON.stringify(doc)) as FormDoc
  const d = own<DocTr>(doc.tr, lang)
  if (d) {
    copy.title = pick(copy.title, d.title)
    if (typeof copy.description === 'string') copy.description = pick(copy.description, d.description)
    if (typeof copy.settings?.confirm === 'string') copy.settings.confirm = pick(copy.settings.confirm, d.confirm)
    if (typeof copy.settings?.closedMessage === 'string') copy.settings.closedMessage = pick(copy.settings.closedMessage, d.closed)
  }
  // endings: what the reader sees after Submit, in their language too
  if (Array.isArray(copy.endings)) for (const e of copy.endings) {
    const x = e && typeof e === 'object' ? own<EndingTr>(e.tr, lang) : undefined
    if (!x) continue
    if (typeof e.title === 'string') e.title = pick(e.title, x.title)
    if (typeof e.text === 'string') e.text = pick(e.text, x.text)
  }
  for (const page of copy.pages) {
    const p = own<PageTr>(page.tr, lang)
    if (p && typeof page.title === 'string') page.title = pick(page.title, p.title)
    for (const item of page.items) {
      const x = own<ItemTr>(item.tr, lang)
      if (!x) continue
      item.label = pick(item.label, x.label)
      if (typeof item.help === 'string') item.help = pick(item.help, x.help)
      if (typeof item.minLabel === 'string') item.minLabel = pick(item.minLabel, x.minLabel)
      if (typeof item.maxLabel === 'string') item.maxLabel = pick(item.maxLabel, x.maxLabel)
      if (typeof item.patternHint === 'string') item.patternHint = pick(item.patternHint, x.patternHint)
      if (typeof item.feedbackRight === 'string') item.feedbackRight = pick(item.feedbackRight, x.feedbackRight)
      if (typeof item.feedbackWrong === 'string') item.feedbackWrong = pick(item.feedbackWrong, x.feedbackWrong)
      for (const o of item.options ?? []) o.label = pick(o.label, own(x.options, o.id))
      for (const r of item.rows ?? []) r.label = pick(r.label, own(x.rows, r.id))
    }
  }
  return copy
}

// ───────────────────────────────────────────────────────────── entries

export type EntryKind = 'title' | 'description' | 'confirm' | 'closed' | 'page' | 'label' | 'help' | 'minLabel' | 'maxLabel' | 'patternHint' | 'option' | 'row'
  | 'feedbackRight' | 'feedbackWrong'
  | 'endingTitle' | 'endingText'

/** One string a translator sees: its key, what kind of string it is, where it
 *  sits, its base text and its translation into the language asked ('' when
 *  there is none). */
export interface Entry {
  key: string
  kind: EntryKind
  /** the page this string is on (1-based), 0 for the form's own strings;
   *  for an ending's, the ending's number (1-based) */
  page: number
  /** the item it belongs to, if any */
  item?: Item
  base: string
  text: string
  /** may hold several lines */
  long: boolean
}

const has = (s: unknown): s is string => typeof s === 'string' && s.trim() !== ''

/**
 * Every string of the form that has base text, in reading order, with its
 * translation into `lang`. Strings with no base text have nothing to
 * translate and are left out.
 */
export function entries(doc: FormDoc, lang: string): Entry[] {
  const out: Entry[] = []
  const d = own<DocTr>(doc.tr, lang)
  const add = (key: string, kind: EntryKind, page: number, base: unknown, tr: unknown, long: boolean, item?: Item): void => {
    if (!has(base)) return
    out.push({ key, kind, page, base, text: typeof tr === 'string' ? tr : '', long, ...(item ? { item } : {}) })
  }
  add('title', 'title', 0, doc.title, d?.title, false)
  add('description', 'description', 0, doc.description, d?.description, true)
  doc.pages.forEach((page: Page, pi) => {
    add(`page:${page.id}`, 'page', pi + 1, page.title, own<PageTr>(page.tr, lang)?.title, false)
    for (const item of page.items) {
      const x = own<ItemTr>(item.tr, lang)
      const at = `item:${item.id}:`
      add(`${at}label`, 'label', pi + 1, item.label, x?.label, true, item)
      add(`${at}help`, 'help', pi + 1, item.help, x?.help, true, item)
      if (HAS_OPTIONS.includes(item.type)) for (const o of item.options ?? []) add(`${at}option:${o.id}`, 'option', pi + 1, o.label, own(x?.options, o.id), false, item)
      if (item.type === 'matrix') for (const r of item.rows ?? []) add(`${at}row:${r.id}`, 'row', pi + 1, r.label, own(x?.rows, r.id), false, item)
      if (item.type === 'scale') {
        add(`${at}minLabel`, 'minLabel', pi + 1, item.minLabel, x?.minLabel, false, item)
        add(`${at}maxLabel`, 'maxLabel', pi + 1, item.maxLabel, x?.maxLabel, false, item)
      }
      if (typeof item.pattern === 'string' && item.pattern) add(`${at}patternHint`, 'patternHint', pi + 1, item.patternHint, x?.patternHint, false, item)
      // a quiz's feedback reaches the reader only when the key travels with the copy
      add(`${at}feedbackRight`, 'feedbackRight', pi + 1, item.feedbackRight, x?.feedbackRight, true, item)
      add(`${at}feedbackWrong`, 'feedbackWrong', pi + 1, item.feedbackWrong, x?.feedbackWrong, true, item)
    }
  })
  add('confirm', 'confirm', 0, doc.settings?.confirm, d?.confirm, true)
  if (Array.isArray(doc.endings)) doc.endings.forEach((e, ei) => {
    if (!e || typeof e !== 'object') return
    const x = own<EndingTr>(e.tr, lang)
    add(`ending:${e.id}:title`, 'endingTitle', ei + 1, e.title, x?.title, false)
    add(`ending:${e.id}:text`, 'endingText', ei + 1, e.text, x?.text, true)
  })
  add('closed', 'closed', 0, doc.settings?.closedMessage, d?.closed, true)
  return out
}

/** How much of the form is in `lang`: strings with a translation, of all. */
export function progress(doc: FormDoc, lang: string): { done: number; total: number } {
  const list = entries(doc, lang)
  return { done: list.filter((e) => e.text.trim() !== '').length, total: list.length }
}

/** An empty object or map left behind is removed, so a form that drops its
 *  last translation is back to exactly what it was. */
const prune = (holder: Record<string, unknown>, lang: string): void => {
  const tr = holder.tr as Record<string, Record<string, unknown>> | undefined
  if (!tr || !Object.hasOwn(tr, lang)) return
  const entry = tr[lang]
  for (const k of ['options', 'rows']) {
    const m = entry[k]
    if (m && typeof m === 'object' && !Object.keys(m).length) delete entry[k]
  }
  if (!Object.keys(entry).length) delete tr[lang]
  if (!Object.keys(tr).length) delete holder.tr
}

const slot = (holder: Record<string, unknown>, lang: string): Record<string, unknown> => {
  const tr = (holder.tr ??= {}) as Record<string, Record<string, unknown>>
  return Object.hasOwn(tr, lang) ? tr[lang] : (tr[lang] = {})
}

/**
 * Set one translation. '' (or only spaces) removes it. Returns false, and
 * changes nothing, for a key this form does not have or text over the bound.
 * Mutates `doc`: call it inside a store commit.
 */
export function setEntry(doc: FormDoc, lang: string, key: string, text: string): boolean {
  if (!isLangCode(lang) || typeof text !== 'string' || text.length > MAX_LABEL) return false
  const clear = text.trim() === ''
  const put = (holder: Record<string, unknown>, field: string, sub?: string): boolean => {
    const entry = slot(holder, lang)
    if (sub === undefined) {
      if (clear) delete entry[field]
      else entry[field] = text
    } else {
      const map = (entry[field] && typeof entry[field] === 'object' ? entry[field] : (entry[field] = {})) as Record<string, string>
      if (clear) delete map[sub]
      else map[sub] = text
    }
    prune(holder, lang)
    return true
  }
  const docH = doc as Record<string, unknown>
  if (key === 'title' || key === 'description' || key === 'confirm' || key === 'closed') return put(docH, key)
  const endM = /^ending:([A-Za-z0-9_-]+):(title|text)$/.exec(key)
  if (endM) {
    const e = (Array.isArray(doc.endings) ? doc.endings : []).find((x) => x && typeof x === 'object' && x.id === endM[1])
    return e ? put(e, endM[2]) : false
  }
  const pageM = /^page:([A-Za-z0-9_-]+)$/.exec(key)
  if (pageM) {
    const page = doc.pages.find((p) => p.id === pageM[1])
    return page ? put(page, 'title') : false
  }
  const m = /^item:([A-Za-z0-9_-]+):(label|help|minLabel|maxLabel|patternHint|feedbackRight|feedbackWrong|option|row)(?::([A-Za-z0-9_-]+))?$/.exec(key)
  if (!m) return false
  const item = doc.pages.flatMap((p) => p.items).find((i) => i.id === m[1])
  if (!item) return false
  if (m[2] === 'option' || m[2] === 'row') {
    const list = m[2] === 'option' ? item.options : item.rows
    if (!m[3] || !list?.some((o) => o.id === m[3])) return false
    return put(item, m[2] === 'option' ? 'options' : 'rows', m[3])
  }
  return m[3] === undefined ? put(item, m[2]) : false
}

/** Add a content language. The first one added to a form in one language
 *  also names the base (`base`). Returns false when it is there already, is
 *  not a code, or the list is full. */
export function addLanguage(doc: FormDoc, code: string, base: string): boolean {
  if (!isLangCode(code)) return false
  const langs = contentLanguages(doc)
  if (!langs.length) {
    if (!isLangCode(base) || lower(base) === lower(code)) return false
    doc.languages = [base, code]
    return true
  }
  if (langs.some((l) => lower(l) === lower(code)) || langs.length >= MAX_LANGUAGES) return false
  doc.languages = [...langs, code]
  return true
}

/** Remove a content language other than the base, with every translation
 *  into it. Removing the last other language leaves a form in one language. */
export function removeLanguage(doc: FormDoc, code: string): void {
  const langs = contentLanguages(doc)
  if (!langs.length || code === langs[0]) return
  const rest = langs.filter((l) => l !== code)
  if (rest.length > 1) doc.languages = rest
  else delete doc.languages
  const drop = (holder: Record<string, unknown>): void => {
    const tr = holder.tr as Record<string, unknown> | undefined
    if (!tr || typeof tr !== 'object' || !Object.hasOwn(tr, code)) return
    delete tr[code]
    if (!Object.keys(tr).length) delete holder.tr
  }
  drop(doc as Record<string, unknown>)
  for (const page of doc.pages) {
    drop(page)
    for (const item of page.items) drop(item)
  }
  if (Array.isArray(doc.endings)) for (const e of doc.endings) if (e && typeof e === 'object') drop(e)
}

// ───────────────────────────────────────────────────────────── hand-off

/**
 * "Copy for translation": the form's strings as JSON a translator (or an AI)
 * can fill in. `strings` maps each key to its base text and, where one
 * exists, the translation so far; the reply only needs `text` filled.
 */
export function translationJSON(doc: FormDoc, lang: string): string {
  const strings: Record<string, { source: string; text: string }> = {}
  for (const e of entries(doc, lang)) strings[e.key] = { source: e.base, text: e.text }
  return JSON.stringify({
    format: TRANSLATION_FORMAT,
    from: baseLanguage(doc) ?? '',
    to: lang,
    note: 'Fill in each "text" with the "source" translated. Leave the keys as they are, and keep every {{...}} in a text exactly as it is: it is filled in with an answer or a number.',
    strings,
  }, null, 2)
}

export type PasteResult = { ok: true; lang: string; applied: number; skipped: number } | { ok: false }

/**
 * "Paste translation": read a hand-off back and apply it to `doc` (in a store
 * commit). The language is the one the text names in `to`, else `lang`. A
 * plain `{ key: "text" }` map is read too. Keys the form does not have, and
 * values that are not text, are skipped and counted.
 */
export function applyTranslationJSON(doc: FormDoc, json: string, lang: string): PasteResult {
  let raw: unknown
  try { raw = JSON.parse(json) } catch { return { ok: false } }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false }
  const o = raw as Record<string, unknown>
  const to = o.format === TRANSLATION_FORMAT && isLangCode(o.to) ? o.to : lang
  const strings = o.format === TRANSLATION_FORMAT ? o.strings : o
  if (!strings || typeof strings !== 'object' || Array.isArray(strings)) return { ok: false }
  if (!contentLanguages(doc).includes(to) || to === baseLanguage(doc)) return { ok: false }
  let applied = 0
  let skipped = 0
  for (const key of Object.keys(strings)) {
    const v = (strings as Record<string, unknown>)[key]
    const text = typeof v === 'string' ? v : v && typeof v === 'object' && typeof (v as { text?: unknown }).text === 'string' ? (v as { text: string }).text : null
    if (text === null || text.trim() === '') { skipped++; continue }
    if (setEntry(doc, to, key, text)) applied++
    else skipped++
  }
  return { ok: true, lang: to, applied, skipped }
}

/** Languages offered when adding one: common ones, by code. Any code a
 *  pasted document carries works too; this is only the list to pick from. */
export const COMMON_LANGUAGES = [
  'ar', 'bg', 'ca', 'cs', 'cy', 'da', 'de', 'el', 'en', 'es', 'et', 'eu', 'fa', 'fi', 'fil', 'fr', 'ga', 'gl',
  'he', 'hi', 'hr', 'hu', 'id', 'is', 'it', 'ja', 'ko', 'lt', 'lv', 'ms', 'mt', 'nb', 'nl', 'pl', 'pt', 'pt-BR',
  'ro', 'ru', 'sk', 'sl', 'sq', 'sr', 'sv', 'sw', 'ta', 'th', 'tr', 'uk', 'ur', 'vi', 'zh-Hans', 'zh-Hant',
] as const

/** Right-to-left content languages: their inputs and text read that way. */
export const isRtlLanguage = (code: string): boolean => ['ar', 'he', 'fa', 'ur', 'ps', 'sd', 'yi', 'dv', 'ug', 'ckb'].includes(primary(code))
