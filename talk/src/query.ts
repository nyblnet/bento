// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A search query → filters, and the text matching search needs. PURE: no DOM,
// no document, no clock (a day is computed from a timestamp and an offset the
// caller may pass), so scripts/test-talk-search.ts drives all of it in node.
//
// THE QUERY. Words, all of which must match (case and accents ignored), and
// "quoted phrases", which match as written, plus modifiers as Slack has them:
//
//   from:ana  from:@ana  from:"Ana Lopez"  from:me     who wrote it
//   in:#design  in:design                               which channel
//   has:file  has:link  has:pin  has:reaction           what it carries
//   is:thread                                           in a thread (root or reply)
//   mentions:me  mentions:ana  @me                      whom it mentions
//   before:2026-11-30  after:2026-11  on:2026-11-30      the reader's LOCAL day
//   during:2026-11  (= on:)
//
// A modifier repeated widens (from:ana from:ben is either author; in: alike);
// different modifiers narrow. A modifier this build does not know
// (`note:x`, `https://…`) is an ordinary word, so a URL or a time stays
// searchable. A known modifier with a value it cannot read (`before:soon`,
// `has:car`) filters nothing and is reported in `invalid`, so the view can say
// so rather than show an empty list for a typo. Nothing here throws on any
// input, and no RegExp is built from what was typed: matching is indexOf over
// folded text.

/** What a query asks for. Every string is folded (fold()). */
export interface Query {
  /** words and phrases: every one must be in the text, the name or a file name */
  terms: string[]
  /** author names (or `me`): any one */
  from: string[]
  /** channel names, `#` dropped: any one */
  in: string[]
  has: Array<'file' | 'link' | 'pin' | 'reaction'>
  thread: boolean
  /** mentioned people by name (or `me`): any one */
  mentions: string[]
  /** YYYY, YYYY-MM or YYYY-MM-DD; the message's day must be before / after / within it */
  before?: string
  after?: string
  on?: string
  /** the tokens that named a known modifier with a value it cannot use, as typed */
  invalid: string[]
}

const KEYS = new Set(['from', 'in', 'has', 'is', 'mentions', 'before', 'after', 'on', 'during'])
const HAS = new Set(['file', 'link', 'pin', 'reaction'])
const HAS_ALIAS: Record<string, Query['has'][number]> = {
  file: 'file', files: 'file', attachment: 'file', link: 'link', links: 'link', url: 'link',
  pin: 'pin', pins: 'pin', pinned: 'pin', reaction: 'reaction', reactions: 'reaction', react: 'reaction',
}
/** the quote marks a keyboard or an autocorrect may type */
const OPEN_Q = '"“„«'
const CLOSE_Q = '"”“»'

/** Lower case with accents and other combining marks dropped: `Élan` → `elan`,
 *  and a Greek final sigma as sigma. */
export function fold(s: string): string {
  const str = String(s ?? '')
  // the common case, and the cost of every keystroke over a long talk
  return /^[\x00-\x7f]*$/.test(str) ? str.toLowerCase() : folded(str).s
}

/** fold(), plus for each unit of the result the index in `s` it came from
 *  (and one more entry: s.length), so a match in the folded text maps back to
 *  a range of the original. */
export function folded(s: string): { s: string; at: number[] } {
  let out = ''
  const at: number[] = []
  let i = 0
  const str = String(s ?? '')
  if (/^[\x00-\x7f]*$/.test(str)) {
    for (let k = 0; k <= str.length; k++) at.push(k)
    return { s: str.toLowerCase(), at }
  }
  for (const ch of str) {
    // final sigma is a spelling of sigma: σας finds ΣΑΣ (which lowers to σασ)
    const f = ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ς/g, 'σ')
    for (let k = 0; k < f.length; k++) at.push(i)
    out += f
    i += ch.length
  }
  at.push(i)
  return { s: out, at }
}

const isDate = (v: string): boolean => {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(v)
  if (!m) return false
  const y = +m[1], mo = m[2] ? +m[2] : 1, d = m[3] ? +m[3] : 1
  if (mo < 1 || mo > 12 || d < 1) return false
  const back = new Date(Date.UTC(y, mo - 1, d))
  return back.getUTCMonth() === mo - 1 && back.getUTCDate() === d
}

/** Split a query into tokens: `{ key?, value, quoted }`. A quote runs to its
 *  closing mark or to the end; an unclosed one is not an error. */
function tokens(q: string): Array<{ key?: string; value: string; quoted: boolean; raw: string }> {
  const out: Array<{ key?: string; value: string; quoted: boolean; raw: string }> = []
  const s = String(q ?? '')
  let i = 0
  const quoted = (from: number): { v: string; end: number } => {
    let j = from + 1
    while (j < s.length && !CLOSE_Q.includes(s[j])) j++
    return { v: s.slice(from + 1, j), end: Math.min(j + 1, s.length) }
  }
  while (i < s.length) {
    if (/\s/.test(s[i])) { i++; continue }
    const start = i
    if (OPEN_Q.includes(s[i])) {
      const { v, end } = quoted(i)
      out.push({ value: v, quoted: true, raw: s.slice(start, end) })
      i = end
      continue
    }
    const key = /^([a-zA-Z]+):/.exec(s.slice(i, i + 12))
    if (key && KEYS.has(key[1].toLowerCase())) {
      i += key[0].length
      if (i < s.length && OPEN_Q.includes(s[i])) {
        const { v, end } = quoted(i)
        out.push({ key: key[1].toLowerCase(), value: v, quoted: true, raw: s.slice(start, end) })
        i = end
        continue
      }
      let j = i
      while (j < s.length && !/\s/.test(s[j])) j++
      out.push({ key: key[1].toLowerCase(), value: s.slice(i, j), quoted: false, raw: s.slice(start, j) })
      i = j
      continue
    }
    let j = i
    while (j < s.length && !/\s/.test(s[j])) j++
    out.push({ value: s.slice(i, j), quoted: false, raw: s.slice(start, j) })
    i = j
  }
  return out
}

/** The filters of a query. Never throws. */
export function parseQuery(q: string): Query {
  const out: Query = { terms: [], from: [], in: [], has: [], thread: false, mentions: [], invalid: [] }
  const push = <T>(list: T[], v: T): void => { if (!list.includes(v)) list.push(v) }
  for (const tok of tokens(q)) {
    const v = fold(tok.value).trim()
    if (!tok.key) {
      if (!v) continue
      if (!tok.quoted && v === '@me') { push(out.mentions, 'me'); continue }
      push(out.terms, tok.quoted ? v.replace(/\s+/g, ' ') : v)
      continue
    }
    // a modifier with nothing after it yet (`from:`, `in:#`): someone is still typing
    if (!v) continue
    switch (tok.key) {
      case 'from': { const n = v.replace(/^@/, '').trim(); if (n) push(out.from, n); break }
      case 'in': { const n = v.replace(/^#/, '').trim(); if (n) push(out.in, n); break }
      case 'mentions': { const n = v.replace(/^@/, '').trim(); if (n) push(out.mentions, n); break }
      case 'has': {
        const h = Object.hasOwn(HAS_ALIAS, v) ? HAS_ALIAS[v] : undefined
        if (h && HAS.has(h)) push(out.has, h)
        else out.invalid.push(tok.raw)
        break
      }
      case 'is':
        if (v === 'thread' || v === 'threads') out.thread = true
        else if (v === 'pinned') push(out.has, 'pin')
        else out.invalid.push(tok.raw)
        break
      case 'before':
        if (!isDate(v)) out.invalid.push(tok.raw)
        else if (out.before === undefined || v < out.before) out.before = v
        break
      case 'after':
        if (!isDate(v)) out.invalid.push(tok.raw)
        else if (out.after === undefined || v > out.after) out.after = v
        break
      case 'on': case 'during':
        if (!isDate(v)) out.invalid.push(tok.raw)
        else out.on = v
        break
    }
  }
  return out
}

/** Whether the query asks for anything at all (an empty or still-typing query
 *  lists nothing, as the bare search always has). */
export const isEmpty = (q: Query): boolean =>
  !q.terms.length && !q.from.length && !q.in.length && !q.has.length && !q.thread && !q.mentions.length &&
  q.before === undefined && q.after === undefined && q.on === undefined

/** The reader's day of a timestamp, `YYYY-MM-DD`. `tz` is minutes EAST of UTC
 *  (Tokyo +540); without it the runtime's own zone at that moment, so a day
 *  across a daylight-saving change is still the day the reader's clock showed.
 *  '' for a time that is not one. */
export function dayOf(at: number, tz?: number): string {
  if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) return ''
  const useTz = typeof tz === 'number' && Number.isFinite(tz)
  const d = new Date(useTz ? at + tz * 60_000 : at)
  if (Number.isNaN(d.getTime())) return ''
  const y = useTz ? d.getUTCFullYear() : d.getFullYear()
  const m = (useTz ? d.getUTCMonth() : d.getMonth()) + 1
  const day = useTz ? d.getUTCDate() : d.getDate()
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** Whether a day (`YYYY-MM-DD`) passes the query's date filters. A partial
 *  date is a span: before:2026-11 is before November, after:2026-11 after it,
 *  on:2026-11 within it. */
export function dayPasses(q: Query, day: string): boolean {
  if (q.before === undefined && q.after === undefined && q.on === undefined) return true
  if (!day) return false
  if (q.before !== undefined && !(day < q.before)) return false
  if (q.after !== undefined && !(day > q.after && !day.startsWith(q.after))) return false
  if (q.on !== undefined && !day.startsWith(q.on)) return false
  return true
}

/** Whether a name answers a name filter: the whole name, its start, or the
 *  start of one of its words (`ana` finds "Ana Lopez" and "Mary Ana", not
 *  "Banana"). Both folded. */
export function nameMatches(name: string, want: string): boolean {
  if (!want) return false
  if (name === want || name.startsWith(want)) return true
  return name.split(/[\s._-]+/).some((w) => w.startsWith(want))
}

/** The ranges of `text` (original indices, [start, end), sorted, merged) where
 *  any of the folded `terms` occurs, ignoring case and accents. */
export function matchRanges(text: string, terms: string[]): Array<[number, number]> {
  const f = folded(text)
  const raw: Array<[number, number]> = []
  for (const term of terms) {
    if (!term) continue
    let i = f.s.indexOf(term)
    while (i >= 0 && raw.length < 500) {
      raw.push([f.at[i], f.at[i + term.length]])
      i = f.s.indexOf(term, i + term.length)
    }
  }
  raw.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const out: Array<[number, number]> = []
  for (const r of raw) {
    const last = out[out.length - 1]
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1])
    else if (r[1] > r[0]) out.push([r[0], r[1]])
  }
  return out
}

/** A window of at most `max` characters of `text` around its first match,
 *  with the matches inside it: what a result row shows. An ellipsis marks a
 *  cut at either end (and is counted in the ranges' offsets). */
export function snippet(text: string, terms: string[], max = 200): { text: string; ranges: Array<[number, number]> } {
  const s = String(text ?? '')
  const all = matchRanges(s, terms)
  if (s.length <= max) return { text: s, ranges: all }
  const first = all[0]?.[0] ?? 0
  let from = Math.max(0, first - Math.floor(max / 4))
  // do not split a surrogate pair
  if (from > 0 && /[\uDC00-\uDFFF]/.test(s[from])) from--
  let to = Math.min(s.length, from + max)
  if (to < s.length && /[\uDC00-\uDFFF]/.test(s[to])) to++
  const lead = from > 0 ? '…' : ''
  const body = s.slice(from, to)
  const shift = lead.length - from
  const ranges: Array<[number, number]> = []
  for (const [a, b] of all) {
    if (b <= from || a >= to) continue
    ranges.push([Math.max(a, from) + shift, Math.min(b, to) + shift])
  }
  return { text: lead + body + (to < s.length ? '…' : ''), ranges }
}
