// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The four field types that are not a word: checkbox, url, email and phone.
//
// WHAT THEY ARE IN THE FILE (docs/DECISIONS.md, 2026-12-21). Four new `vt`
// words in `doc.fields`, and two value shapes in a `prop` block's `value`:
//
//   checkbox  a JSON boolean. ABSENT IS UNCHECKED — not "unset": a box nobody
//             ticked is a box that says no, which is why it sorts and groups
//             as `false` rather than falling to the end with the blanks.
//   url       a string, an http:, https: or mailto: address.
//   email     a string, the bare address (no `mailto:`).
//   phone     a string, as typed — the dialled form is derived, never stored.
//
// WHAT AN OLDER BUILD DOES WITH THEM, which is the whole reason these shapes
// were chosen over richer ones. A build that predates this file meets a `vt`
// it does not know and treats the field as TEXT everywhere: the header strip,
// a table cell and a card show `String(value)` — "true", "https://…" — the
// field picker opens a text box, filters offer the text operators, and sorting
// compares strings. Its `propHtml` writes `<Label>: <String(value)>`, which is
// EXACTLY what this file's `propHtml` writes too (true/false, the address as
// typed), so the readable form agrees across builds and the older build's
// validate() reports no stale html. Nothing is dropped and nothing re-shaped:
// the schema entry and the value round-trip untouched through parse → save.
// The one thing an older build can do is overwrite a box with the STRING
// "true" or "false" through its text picker, so `isChecked` reads those (and a
// few other obvious spellings) as the booleans they meant.
//
// UNTRUSTED. A value comes out of a file somebody mailed you. A link is built
// ONLY through `hrefOf`, which is an allowlist (sanitize.ts `externalHref`:
// http:, https:, mailto:) on the raw string for url, and a href CONSTRUCTED
// from a validated address for email and a digits-only number for phone — so
// `javascript:`, `data:` and every spelling of them a URL parser would forgive
// come out as plain text, never as a link.
//
// PURE and DOM-FREE: the rig (scripts/test-spaces-field-types.ts) loads it in
// node. The i18n facade is only reached at call time.

import type { FieldSpec, FieldType, FieldOption } from './fields.ts'
import { externalHref } from './sanitize.ts'
import { t } from './i18n.ts'

/** Field types whose value is an address something can open. */
export const LINK_TYPES: ReadonlySet<string> = new Set(['url', 'email', 'phone'])

export const isLinkType = (vt: unknown): boolean => LINK_TYPES.has(String(vt))

/**
 * Is this box ticked?
 *
 * A boolean is the format's answer. The strings are an older build's: it edits
 * an unknown type through a text box, so "true"/"false" (and the spellings a
 * person types into one) can arrive in `value` and must still mean what they
 * say. Everything else — absent, '', 0, "no", an array — is unchecked.
 */
export function isChecked(v: unknown): boolean {
  if (v === true) return true
  if (typeof v === 'number') return v === 1
  if (typeof v !== 'string') return false
  return /^(true|yes|y|1|x|on|checked|✓|✔|☑)$/i.test(v.trim())
}

/** The readable word for a box — what `html`, Markdown and an older build show.
 *  Frontmatter's own spelling, so `**Done:** true` reads the same as `done: true`. */
export const checkWord = (v: unknown): 'true' | 'false' => (isChecked(v) ? 'true' : 'false')

/** Something that looks like a host, so "example.com/x" can become a link. */
const BARE_HOST = /^(localhost|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)(:\d{1,5})?([/?#][^\s]*)?$/i

/** Any `scheme:` at the front — so a scheme we refuse is refused, not prefixed. */
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i

/**
 * Characters that change what an address LOOKS like without being seen:
 * whitespace and controls, and the invisible formatting ones — the soft hyphen,
 * zero-width spaces and joiners, the bidi marks, embeddings, overrides and
 * isolates (U+202E turns `moc.elgoog//:sptth` into what it is not), the word
 * joiner family and the BOM. The link text is the stored value, so a value
 * holding any of these could read as one address and open another.
 */
const HIDDEN = /[\s\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/

const EMAIL = /^[^\s@<>()[\]\\,;:"'`]+@[^\s@<>()[\]\\,;:"'`]+\.[^\s@<>()[\]\\,;:"'`.]{2,}$/

/** What a phone number may hold: digits and the punctuation people write them with. */
const PHONE = /^\+?[\d\s().\-/]+((ext\.?|x|#)\s*\d+)?$/i

/** Why an input was refused — a reason the picker can say in words. */
/** Worked out when it is shown and stored on no page: a rollup or a formula. */
export const isDerived = (f: { vt?: unknown } | undefined | null): boolean => f?.vt === 'rollup' || f?.vt === 'formula'

export type Refusal = 'url' | 'email' | 'phone' | 'checkbox' | 'relation' | 'rollup'

export type Coerced = { ok: true; value: unknown } | { ok: false; reason: Refusal }

/**
 * A url someone TYPED, as the value to store — or null when it is not one.
 *
 * Forgiving where forgiving is safe: "example.com/docs" becomes
 * "https://example.com/docs", because that is what everybody who types a bare
 * host means. Strict where it is not: any OTHER scheme is refused outright
 * rather than prefixed, so "javascript:alert(1)" is an error and never
 * "https://javascript:alert(1)". '' means "clear it" and is allowed.
 */
export function normalizeUrl(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (!s) return ''
  // A bare host first: "example.com:8080/x" LOOKS like it starts with a scheme
  // ("example.com:"), and is not one. Nothing BARE_HOST accepts can carry a
  // scheme, because a colon there may only be followed by a port number.
  let out = s
  if (BARE_HOST.test(s)) out = `https://${s}`
  else if (!HAS_SCHEME.test(s)) return null
  // the allowlist, on the raw string — sanitize.ts explains why a blocklist
  // loses to the URL parser's own leniency
  if (!externalHref(out)) return null
  // …and it must PARSE as what it claims to be: "https://" alone is not a place
  try {
    const u = new URL(out)
    if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.hostname) return null
    if (u.protocol === 'mailto:' && !u.pathname) return null
  } catch { return null }
  // no whitespace, control or invisible characters inside a stored address:
  // they are how a link says one thing and goes somewhere else
  if (HIDDEN.test(out)) return null
  return out
}

/** An email address someone typed, without a `mailto:` — or null. */
export function normalizeEmail(raw: unknown): string | null {
  let s = typeof raw === 'string' ? raw.trim() : ''
  if (/^mailto:/i.test(s)) s = s.slice(7)
  if (!s) return ''
  return EMAIL.test(s) && !HIDDEN.test(s) && s.length <= 254 ? s : null
}

/**
 * A phone number someone typed — or null.
 *
 * PERMISSIVE on purpose: phone numbers are written a hundred ways and the
 * only thing worth refusing is something that is not one at all. Digits, a
 * leading +, spaces, dots, dashes, slashes, brackets and an extension; at least
 * three digits. Stored AS TYPED, because "+49 30 1234 567" is how its owner
 * reads it — the dialled form is `hrefOf`'s to derive.
 */
export function normalizePhone(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : ''
  if (!s) return ''
  if (s.length > 40 || !PHONE.test(s)) return null
  return (s.match(/\d/g)?.length ?? 0) >= 3 ? s : null
}

/**
 * A value for this field, from what a person or an agent supplied.
 *
 * The four types here are checked; every other type passes through untouched,
 * exactly as before — this function narrows nothing it does not own.
 */
export function coerceValue(f: Pick<FieldSpec, 'vt'>, raw: unknown): Coerced {
  switch (f.vt) {
    case 'checkbox':
      if (typeof raw === 'boolean') return { ok: true, value: raw }
      if (typeof raw === 'string' && /^(true|false)$/i.test(raw.trim())) {
        return { ok: true, value: raw.trim().toLowerCase() === 'true' }
      }
      return { ok: false, reason: 'checkbox' }
    case 'url': {
      const v = normalizeUrl(raw)
      return v === null ? { ok: false, reason: 'url' } : { ok: true, value: v }
    }
    case 'email': {
      const v = normalizeEmail(raw)
      return v === null ? { ok: false, reason: 'email' } : { ok: true, value: v }
    }
    case 'phone': {
      const v = normalizePhone(raw)
      return v === null ? { ok: false, reason: 'phone' } : { ok: true, value: v }
    }
    // THE SHAPE of a relation (relations.ts): page ids, as a list. One id is
    // taken as a list of one. WHETHER those pages exist is a question about
    // the document, which this pure function has not got — the agent verb
    // asks it next (agent.ts planSetField).
    case 'relation': {
      const ok = typeof raw === 'string' || (Array.isArray(raw) && raw.every((x) => typeof x === 'string'))
      return ok ? { ok: true, value: relIds(raw) } : { ok: false, reason: 'relation' }
    }
    // a rollup is computed, never stored: there is no value to write
    case 'rollup': return { ok: false, reason: 'rollup' }
    default: return { ok: true, value: raw }
  }
}

/**
 * The href a value OPENS, or '' when it opens nothing.
 *
 * Re-derived at every render from the stored value, never trusted from it:
 * the value is in a file, and a file can say `javascript:alert(1)` under a
 * `url` field as easily as anywhere else. '' means "draw it as text".
 */
export function hrefOf(f: Pick<FieldSpec, 'vt'> | undefined, v: unknown): string {
  if (!f || typeof v !== 'string' || !v.trim()) return ''
  switch (f.vt) {
    // the same test entry applies, so a value an older build's text box
    // wrote ("example.com") still opens, as https, and nothing else does
    case 'url': return normalizeUrl(v) || ''
    case 'email': {
      const e = normalizeEmail(v)
      return e ? `mailto:${e}` : ''
    }
    case 'phone': {
      const p = normalizePhone(v)
      if (!p) return ''
      // RFC 3966's dialled form: the digits and a leading +, an extension as
      // `;ext=`. Built from characters that cannot spell anything but a number.
      const [main, ext] = p.split(/\s*(?:ext\.?|x|#)\s*/i)
      const digits = (main.trim().startsWith('+') ? '+' : '') + main.replace(/\D/g, '')
      return `tel:${digits}${ext ? `;ext=${ext.replace(/\D/g, '')}` : ''}`
    }
    default: return ''
  }
}

/**
 * What a value reads as on a CHIP — a card, a gallery tile, an export row.
 *
 * '' means "no chip", and for a checkbox that is the unchecked case: a card
 * that says "Reviewed" when it is and nothing when it is not reads at a glance,
 * where "Reviewed: false" on every card is noise. The value itself, and the
 * readable form, still say false.
 */
export function chipText(f: FieldSpec | undefined, v: unknown, optionLabel?: string): string {
  if (f?.vt === 'checkbox') return isChecked(v) ? String(f.label ?? f.key) : ''
  // a relation's words are its pages' TITLES, which only a caller holding the
  // document can give (relations.ts labelFor) — never its ids, which are not
  // for reading. A rollup has no value to show here at all.
  if (f?.vt === 'relation' || f?.vt === 'rollup') return optionLabel ?? ''
  if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return ''
  if (optionLabel) return optionLabel
  return Array.isArray(v) ? v.join(', ') : String(v)
}

/**
 * THE BOARD'S COLUMNS for a field, or undefined when it has none.
 *
 * A select's columns are its options, as always. A checkbox has exactly two —
 * Checked, Unchecked — derived here and never stored: writing them into
 * `doc.fields` would put a second copy of "what true means" into the file,
 * and the column ids are the words the value already spells (`true`/`false`),
 * so `filter.is` and a dropped card both speak the format's own language.
 */
export function columnsOf(f: FieldSpec | undefined): FieldOption[] | undefined {
  if (!f) return undefined
  if (f.vt === 'checkbox') {
    return [
      { id: 'true', label: t('Checked') },
      { id: 'false', label: t('Unchecked') },
    ]
  }
  return f.options
}

/** Which column a value sits in. */
export function columnIdOf(f: FieldSpec | undefined, v: unknown): string {
  if (f?.vt === 'checkbox') return checkWord(v)
  // a relation sits in a column PER PAGE it names (relations.ts inColumn);
  // asked for one, it answers with the first, and '' when it names none
  if (f?.vt === 'relation') return relIds(v)[0] ?? ''
  return String(v ?? '')
}

/** The value a card dropped into a column takes. */
export function valueOfColumn(f: FieldSpec | undefined, id: string): unknown {
  if (f?.vt === 'relation') return id ? [id] : []
  return f?.vt === 'checkbox' ? id === 'true' : id
}

/** What a field starts as on a page that has just been given it. */
export function initialValue(f: FieldSpec): unknown {
  if (f.vt === 'checkbox') return isChecked(f.def)
  if (f.vt === 'relation') return []
  return f.def ?? ''
}

/** The input a picker opens for a type — what the phone's keyboard becomes. */
export function inputTypeOf(vt: FieldType | string | undefined): string {
  switch (vt) {
    case 'number': return 'number'
    case 'date': return 'date'
    case 'url': return 'url'
    case 'email': return 'email'
    case 'phone': return 'tel'
    default: return 'text'
  }
}

/** Why the picker did not take what was typed — whole sentences, at call time. */
export function refusalText(reason: Refusal): string {
  switch (reason) {
    case 'url': return t('Enter a web address that starts with https://, http:// or mailto:')
    case 'email': return t('Enter an email address, like name@example.com')
    case 'phone': return t('Enter a phone number, using digits')
    case 'relation': return t('Choose pages from this space')
    case 'rollup': return t('A rollup is worked out from its relation, not typed')
    default: return t('Choose true or false')
  }
}

// ---------------------------------------------------------------------------
// RELATIONS — the value's shape and its readable form (2026-12-21,
// docs/DECISIONS.md "relation and rollup properties"). Everything that needs
// the DOCUMENT — which pages exist, what links back, what a rollup adds up to —
// is relations.ts; these two are here because propHtml needs them and
// fields.ts must not import relations.ts at the top of a cycle.
// ---------------------------------------------------------------------------

/**
 * The page ids a relation holds, read LENIENTLY.
 *
 * The format's value is a JSON array of page id strings. Two other shapes can
 * arrive and must still mean what they say: a single id (an agent's
 * shorthand), and the TEXT an older build's text box writes back — it shows an
 * array as `String(value)`, i.e. the ids joined by commas, and Enter stores
 * that string. Split on commas, it is the same list again. Duplicates and
 * blanks are dropped, order is kept, and nothing here checks that a page
 * exists: a missing id is the caller's to skip (and validate()'s to report).
 */
export function relIds(v: unknown): string[] {
  const raw: unknown[] = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []
  const out: string[] = []
  const seen = new Set<string>()
  for (const x of raw) {
    if (typeof x !== 'string') continue
    const s = x.trim()
    if (!s || seen.has(s)) continue
    seen.add(s)
    out.push(s)
  }
  return out
}

/**
 * A title as an Obsidian wikilink — `[[Title]]` — when it can be one.
 *
 * A title holding `[`, `]`, `|`, `#`, `^` or a newline cannot sit inside
 * `[[…]]` without changing what it names (an alias, a heading, a block), so it
 * is written bare instead: readable, just not a link. The rule blocks.ts
 * already applies to a page-link block's export.
 */
export function wikiTitle(title: string): string {
  return title && title.trim() === title && /^[^[\]|#^\n]+$/.test(title) ? `[[${title}]]` : title
}

/**
 * A relation's READABLE form: its pages as wikilinks, in order, the ones that
 * no longer exist left out. What `html` carries after `<Label>: `, so a build
 * that predates relations, a thumbnail, a grep and a Markdown export read
 * "Project: [[Website relaunch]]" rather than an id.
 */
export function relationText(v: unknown, titleOf?: (id: string) => string | undefined): string {
  if (!titleOf) return ''
  const out: string[] = []
  for (const id of relIds(v)) {
    const title = titleOf(id)
    if (title === undefined) continue
    out.push(wikiTitle(title || t('Untitled')))
  }
  return out.join(', ')
}
