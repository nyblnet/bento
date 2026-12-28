// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Inline @-mentions of dates (with reminders) and people — the pure half.
//
// THE STORAGE IS A TEXT TOKEN, the same ruling footnotes (`[^1]`) and tags
// (`#recipe`) already made, for the same reason (docs/DECISIONS.md 2026-09-10,
// and the entry for this feature):
//
//   @2026-12-24              a date
//   @2026-12-24 09:00        a date and a wall-clock time
//   ⏰@2026-12-24 09:00       …with a reminder
//   @Ana Lima                a person the space knows
//
// No element, no attribute, no href. sanitize.ts's allowlist is frozen into
// every build already on somebody's disk, and its own comment on HREF_OK says
// why a NEW form there is a one-way hazard: a `#d/2026-12-24` link written by
// this build is unwrapped by every older one on the first edit that touches the
// block, and the date goes with it. Text is the one thing every build keeps
// byte for byte, and `@2026-12-24` is legible in all of them, in grep, in the
// Markdown export and in a screen reader. The chip ("Tomorrow", "Ana" with a
// coloured initial) is drawn at render (atmentionui.ts) and taken back out of
// anything the editor commits (tags.ts readInline), so the model never learns
// it happened.
//
// THE DATE IS ISO AND THE TIME IS FLOATING. `2026-12-24` is the journal's own
// key (journal.ts) — locale-neutral, sortable, unambiguous — and the label a
// reader sees is rendered from it in THEIR locale. A time is wall-clock, like a
// calendar's "floating" time: 09:00 is nine in the morning wherever the file is
// opened, which is what "remind me at nine" means to the person who typed it.
// Storing an offset would make a mailed file ring at 3am for the recipient.
//
// Everything here is DOM-free so the rig (scripts/test-spaces-date-mentions.ts)
// runs it in node, in several timezones.

import type { SpacesDoc, Page, Block } from './model.ts'
import { isISO, todayISO, stepDay } from './journal.ts'
import { tagText } from './tags.ts'
import { livePages } from './trash.ts'

/** A point in the calendar a mention names. */
export interface When {
  /** YYYY-MM-DD, a REAL date (journal.ts isISO) */
  iso: string
  /** HH:MM, 24-hour, wall-clock */
  time?: string
  /** ring while the file is open */
  remind?: boolean
}

/** The reminder mark. U+23F0, one code point; a trailing VS16 is tolerated. */
export const REMIND = '\u23F0'

/** A reminder written without a time rings at nine, as Notion's do. */
export const DEFAULT_REMIND_TIME = '09:00'

/** The token for a date mention — what goes into a block's text. */
export function tokenOf(w: When): string {
  return (w.remind ? REMIND : '') + '@' + w.iso + (w.time ? ' ' + w.time : '')
}

// ---- reading tokens ----------------------------------------------------------

/**
 * A date token in running text.
 *
 * `(^|[^\p{L}\p{N}_@⏰])` — the `@` opens a word, so `ana@2026-12-24.example`
 * and `@@` are not mentions (the tag rule, tags.ts).
 * The time is optional and must be a real one (00:00–23:59), and must not be
 * followed by more of a time (`09:00:30` is not the token `09:00` + `:30`).
 * The whole token must not run on into a word or a longer number
 * (`@2026-12-245`, `@2026-12-24-25`).
 */
const DATE_SCAN = /(^|[^\p{L}\p{N}_@\u23F0])(\u23F0\uFE0F?)?@(\d{4}-\d{2}-\d{2})(?:[ \u00a0T]([01]\d|2[0-3]):([0-5]\d)(?![\p{N}]|:\p{N}))?(?![\p{L}\p{N}_]|-\p{N})/gu

export interface DateHit {
  /** offset of the token's first character (the ⏰ or the @) */
  at: number
  /** the token's length in the text */
  len: number
  when: When
}

/** Every date token in a run of plain text. Invalid dates (2026-13-40) are not tokens. */
export function scanDates(text: string): DateHit[] {
  const out: DateHit[] = []
  if (!text || text.indexOf('@') < 0) return out
  DATE_SCAN.lastIndex = 0
  for (const m of text.matchAll(DATE_SCAN)) {
    const iso = m[3]
    if (!isISO(iso)) continue
    const at = (m.index ?? 0) + m[1].length
    const when: When = { iso }
    if (m[4] !== undefined) when.time = `${m[4]}:${m[5]}`
    if (m[2]) when.remind = true
    out.push({ at, len: m[0].length - m[1].length, when })
  }
  return out
}

/** A character that may stand before a mention's `@`. */
const OPENS = (c: string | undefined): boolean => c === undefined || !/[\p{L}\p{N}_@\u23F0]/u.test(c)
/** A character that may follow a person's name. */
const ENDS = (c: string | undefined): boolean => c === undefined || !/[\p{L}\p{N}_]/u.test(c)
/** Scripts written without spaces between words. */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

export interface PersonHit { at: number; len: number; name: string }

/**
 * Every `@Name` for a name the space KNOWS.
 *
 * People are recognised only against a list (knownPeople below), never by
 * shape. Treating any `@word` as a person would turn every `@media` and
 * `@home` in an imported vault into a chip; requiring a known name means the
 * worst case is a mention that stays plain text — readable, and exactly what an
 * older build shows anyway. Longest name first, so `@Ana Lima` beats `@Ana`.
 * Case-insensitive: `@ana` names Ana.
 */
export function scanPeople(text: string, names: readonly string[]): PersonHit[] {
  const out: PersonHit[] = []
  if (!text || !names.length || text.indexOf('@') < 0) return out
  const sorted = [...names].sort((a, b) => b.length - a.length)
  const lower = sorted.map((n) => n.toLowerCase())
  // A boundary after the name only where its last character is in a spacing
  // script: `@佐藤さん` names 佐藤, because a kana particle IS a letter and a
  // Latin word boundary would never match in ja/zh (the rule mentions.ts
  // records for unlinked mentions). Worked out once per name, not per `@`.
  const bounded = sorted.map((n) => !CJK.test([...n].pop() ?? ''))
  let i = text.indexOf('@')
  while (i >= 0) {
    if (OPENS(text[i - 1])) {
      const first = (text[i + 1] ?? '').toLowerCase()[0]
      for (let k = 0; k < sorted.length; k++) {
        const n = sorted[k]
        if (lower[k][0] !== first) continue
        const seg = text.slice(i + 1, i + 1 + n.length).replace(/\u00a0/g, ' ')
        if (seg.length === n.length && seg.toLowerCase() === lower[k] && (!bounded[k] || ENDS(text[i + 1 + n.length]))) {
          out.push({ at: i, len: n.length + 1, name: n })
          break
        }
      }
    }
    i = text.indexOf('@', i + 1)
  }
  return out
}

/** Every mention in a run of text, in order, dates winning an overlap. */
export function scanMentions(text: string, names: readonly string[]):
  Array<(DateHit & { kind: 'date' }) | (PersonHit & { kind: 'person' })> {
  const dates = scanDates(text).map((h) => ({ ...h, kind: 'date' as const }))
  const people = scanPeople(text, names)
    .filter((p) => !dates.some((d) => p.at < d.at + d.len && d.at < p.at + p.len))
    .map((h) => ({ ...h, kind: 'person' as const }))
  return [...dates, ...people].sort((a, b) => a.at - b.at)
}

/**
 * Whether a chip's token needs a space before or after it to still be one.
 *
 * On screen a chip is an atom, so nothing stops a letter being typed against
 * it; in the text, `@2026-12-22x` is not a date and the mention would come back
 * as raw characters on the next paint. `before` and `after` are the characters
 * that touch the token (either may be empty).
 */
export function tokenGaps(token: string, before: string, after: string): { before: boolean; after: boolean } {
  // read as a person only when it is not a date: `@2026-12-22-5` is neither
  const names = scanDates(token).length ? [] : [token.replace(/\u00a0/g, ' ').replace(/^@/, '')]
  const holds = (pre: string, post: string): boolean =>
    scanMentions(pre + token + post, names).some((h) => h.at === pre.length && h.len >= token.length)
  if ((!before && !after) || !holds('', '')) return { before: false, after: false }
  return { before: !!before && !holds(before, ''), after: !!after && !holds('', after) }
}

// ---- dates as numbers ----------------------------------------------------------

/**
 * A calendar day as an integer, computed arithmetically.
 *
 * Date.UTC is used as a calculator, never as an instant: no timezone is
 * consulted, so the answer is the same in Kiritimati and in Niue (the gantt
 * rule, gantt.ts).
 */
export function dayNumber(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  return Math.round(Date.UTC(y, m - 1, d) / 86400000)
}

/** Whole days from `from` to `to` (both ISO). */
export const dayDiff = (from: string, to: string): number => dayNumber(to) - dayNumber(from)

/** Day of week, 0 = Sunday, from the ISO string alone. */
export const weekday = (iso: string): number => ((dayNumber(iso) % 7) + 11) % 7

/**
 * The instant a reminder rings, in THIS reader's timezone (floating time).
 * A token with no time rings at DEFAULT_REMIND_TIME.
 */
export function dueAt(w: When): number {
  const [y, m, d] = w.iso.split('-').map(Number)
  const [hh, mm] = (w.time ?? DEFAULT_REMIND_TIME).split(':').map(Number)
  return new Date(y, m - 1, d, hh, mm).getTime()
}

// ---- labels ------------------------------------------------------------------

const cap = (s: string, locale?: string): string => {
  if (!s) return s
  const first = [...s][0]
  try { return first.toLocaleUpperCase(locale) + s.slice(first.length) } catch { return first.toUpperCase() + s.slice(first.length) }
}

const utcFmt = (locale: string | undefined, o: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => {
  try { return new Intl.DateTimeFormat(locale, { ...o, timeZone: 'UTC' }) } catch { return new Intl.DateTimeFormat('en', { ...o, timeZone: 'UTC' }) }
}
const utcDate = (iso: string): Date => new Date(dayNumber(iso) * 86400000)

/** "9:00 AM" / "09:00" — the reader's clock. */
export function timeLabel(time: string, locale?: string): string {
  const [h, m] = time.split(':').map(Number)
  try { return utcFmt(locale, { hour: 'numeric', minute: '2-digit' }).format(new Date(Date.UTC(2000, 0, 1, h, m))) } catch { return time }
}

/**
 * The chip's words — RELATIVE, in the reader's language.
 *
 *   ±1 day     Intl's own "today" / "tomorrow" / "yesterday" (any locale)
 *   2–6 ahead  the weekday ("Friday")
 *   2–6 back   Intl's "3 days ago" — never a hand-built "last Friday", which is
 *              ungrammatical in half the catalogues (Italian and Portuguese
 *              weekdays have gender; "先週" means the previous calendar week)
 *   else       "Dec 24", with the year when it is not this year
 *
 * Everything comes from Intl, so a locale with no catalogue still gets its own
 * words and no string here needs translating.
 */
export function relLabel(w: When, now: Date = new Date(), locale?: string): string {
  if (!isISO(w.iso)) return w.iso
  const today = todayISO(now)
  const diff = dayDiff(today, w.iso)
  let day: string
  try {
    if (Math.abs(diff) <= 1 || (diff < 0 && diff > -7)) {
      day = cap(new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(diff, 'day'), locale)
    } else if (diff > 1 && diff < 7) {
      day = cap(utcFmt(locale, { weekday: 'long' }).format(utcDate(w.iso)), locale)
    } else {
      const sameYear = w.iso.slice(0, 4) === today.slice(0, 4)
      day = utcFmt(locale, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' })
        .format(utcDate(w.iso))
    }
  } catch {
    day = w.iso
  }
  return w.time ? `${day} ${timeLabel(w.time, locale)}` : day
}

/** The absolute form — the chip's hover, print, and the Upcoming list. */
export function absLabel(w: When, locale?: string): string {
  if (!isISO(w.iso)) return w.iso
  let day: string
  try {
    day = utcFmt(locale, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).format(utcDate(w.iso))
  } catch { day = w.iso }
  return w.time ? `${day}, ${timeLabel(w.time, locale)}` : day
}

// ---- parsing what someone types after the @ ----------------------------------

/** Lower-case, accents off, width folded — applied to the query AND the vocabulary. */
const fold = (s: string): string =>
  s.normalize('NFKC').toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '').normalize('NFC')

interface Vocab {
  /** relative day words → offset ("tomorrow" → 1, "übermorgen" → 2) */
  rel: Array<[string, number]>
  /** weekday names (long and short) → 0..6 (Sunday 0) */
  wd: Array<[string, number]>
  /** month names (long and short) → 0..11 */
  mon: Array<[string, number]>
  /** numeric dates read day-first */
  dayFirst: boolean
}

const vocabCache = new Map<string, Vocab>()

function vocabFor(locale: string): Vocab {
  const hit = vocabCache.get(locale)
  if (hit) return hit
  const v: Vocab = { rel: [], wd: [], mon: [], dayFirst: false }
  const add = <T>(list: Array<[string, T]>, word: string, val: T) => {
    const f = fold(word).replace(/[.,]/g, '').trim()
    if (f && !list.some(([w]) => w === f)) list.push([f, val])
  }
  for (const lc of [locale, 'en']) {
    try {
      const rtf = new Intl.RelativeTimeFormat(lc, { numeric: 'auto' })
      for (const n of [0, 1, -1, 2, -2]) {
        const w = rtf.format(n, 'day')
        if (!/\d/.test(w)) add(v.rel, w, n)
      }
      for (let i = 0; i < 7; i++) {
        const at = new Date(Date.UTC(2026, 0, 4 + i)) // 2026-01-04 is a Sunday
        add(v.wd, utcFmt(lc, { weekday: 'long' }).format(at), i)
        add(v.wd, utcFmt(lc, { weekday: 'short' }).format(at), i)
      }
      for (let i = 0; i < 12; i++) {
        const at = new Date(Date.UTC(2026, i, 15))
        add(v.mon, utcFmt(lc, { month: 'long' }).format(at), i)
        add(v.mon, utcFmt(lc, { month: 'short' }).format(at), i)
        // the GENITIVE month ("24 декабря", "24 de dezembro") is how a date is
        // written in many languages; formatToParts of a full date gives it
        const part = utcFmt(lc, { day: 'numeric', month: 'long' }).formatToParts(at).find((p) => p.type === 'month')
        if (part) add(v.mon, part.value, i)
      }
    } catch { /* a locale Intl does not know: English still applies */ }
  }
  try {
    const parts = utcFmt(locale, { year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(Date.UTC(2026, 11, 24)))
    v.dayFirst = parts.findIndex((p) => p.type === 'day') < parts.findIndex((p) => p.type === 'month')
  } catch { /* month first */ }
  vocabCache.set(locale, v)
  return v
}

/** Words that ask for a reminder, folded. A query word that is a prefix (≥3) of one counts. */
const REMIND_WORDS = ['remind', 'reminder', 'alarm', 'alert', 'erinnern', 'erinnerung', 'wecker', 'rappel', 'rappeler',
  'recordar', 'recordatorio', 'recuerdame', 'aviso', 'promemoria', 'ricorda', 'ricordami', 'lembrete', 'lembrar', 'lembrar-me', 'avisar']
const REMIND_CJK = ['リマインダー', 'リマインド', '提醒我', '提醒', '通知']

/** "next" before or after a weekday, folded. */
const NEXT_WORDS = ['next', 'this', 'coming', 'nachsten', 'nachster', 'nachste', 'kommenden', 'kommender', 'diesen', 'prochain', 'prochaine',
  'ce', 'proximo', 'proxima', 'este', 'esta', 'que', 'viene', 'prossimo', 'prossima', 'questo', 'questa']
const LAST_WORDS = ['last', 'past', 'previous', 'letzten', 'letzter', 'letzte', 'vergangenen', 'dernier', 'derniere', 'pasado', 'pasada',
  'scorso', 'scorsa', 'passado', 'passada', 'ultimo', 'ultima']
/** Little words between the parts of a date: "the 24th of December", "le 24 décembre", "24 de diciembre". */
const FILLER = ['the', 'of', 'on', 'at', 'le', 'la', 'el', 'il', 'lo', 'de', 'del', 'do', 'da', 'den', 'dem', 'am', 'um', 'a', 'as', 'alle', 'las', 'los', 'o', 'à']

const DAY_UNITS = ['d', 'day', 'days', 'tag', 'tage', 'tagen', 'jour', 'jours', 'dia', 'dias', 'giorno', 'giorni', '日', '天']
const WEEK_UNITS = ['w', 'wk', 'wks', 'week', 'weeks', 'woche', 'wochen', 'semaine', 'semaines', 'semana', 'semanas', 'settimana', 'settimane', '週', '週間', '周', '星期', '个星期', '個星期']
const unitDays = (u: string): number => DAY_UNITS.includes(u) ? 1 : WEEK_UNITS.includes(u) ? 7 : 0

const pad = (n: number): string => String(n).padStart(2, '0')
const isoOf = (y: number, m: number, d: number): string | null => {
  const iso = `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`
  return isISO(iso) ? iso : null
}

/** With no year typed: the year that puts the day nearest today (a tie goes forward). */
function nearestYear(month: number, day: number, today: string): string | null {
  const y = Number(today.slice(0, 4))
  let best: string | null = null
  let bestDist = Infinity
  for (const yy of [y - 1, y, y + 1]) {
    const iso = isoOf(yy, month, day)
    if (!iso) continue
    const dist = Math.abs(dayDiff(today, iso)) - (dayDiff(today, iso) >= 0 ? 0.5 : 0)
    if (dist < bestDist) { bestDist = dist; best = iso }
  }
  return best
}

/** Strip a reminder word from the query; report whether there was one. */
function takeRemind(q: string): { q: string; remind: boolean } {
  let remind = false
  if (q.includes(REMIND)) { remind = true; q = q.split(REMIND).join(' ') }
  // folded like the query: リマインド loses its dakuten in both, or never matches
  for (const w of REMIND_CJK.map(fold)) if (q.includes(w)) { remind = true; q = q.split(w).join(' ') }
  const words = q.split(/\s+/).filter(Boolean)
  const kept = words.filter((w) => {
    const hit = w.length >= 3 && REMIND_WORDS.some((r) => r.startsWith(w) || w.startsWith(r))
    if (hit) remind = true
    return !hit
  })
  // "remind me": the "me" goes with it
  const out = remind ? kept.filter((w) => !['me', 'mich', 'moi', 'mi', 'me.'].includes(w)) : kept
  return { q: out.join(' '), remind }
}

/** Find and strip ONE time expression. */
function takeTime(q: string): { q: string; time?: string } {
  const mk = (h: number, m: number): string | undefined =>
    h >= 0 && h <= 23 && m >= 0 && m <= 59 ? `${pad(h)}:${pad(m)}` : undefined
  // CJK: 午後3時 / 下午3点半 / 9時30分
  let m = /(午前|午後|上午|下午|早上|晚上)?\s*(\d{1,2})\s*[時时點点](?:\s*(\d{1,2})\s*分|(半))?/.exec(q)
  if (m) {
    let h = Number(m[2])
    const min = m[3] ? Number(m[3]) : m[4] ? 30 : 0
    if ((m[1] === '午後' || m[1] === '下午' || m[1] === '晚上') && h < 12) h += 12
    const time = mk(h, min)
    if (time) return { q: q.replace(m[0], ' '), time }
  }
  const W = '(?:^|\\s)'
  const E = '(?=\\s|$)'
  // 9 uhr, 9.30 uhr
  m = new RegExp(`${W}(\\d{1,2})(?:[:.](\\d{2}))?\\s*uhr${E}`).exec(q)
  if (m) { const time = mk(Number(m[1]), Number(m[2] ?? 0)); if (time) return { q: q.replace(m[0], ' '), time } }
  // 9am, 9:30 pm, 9 p.m., 9a
  m = new RegExp(`${W}(\\d{1,2})(?::(\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?)${E}|${W}(\\d{1,2})(?::(\\d{2}))?(a|p)${E}`).exec(q)
  if (m) {
    let h = Number(m[1] ?? m[4])
    const min = Number(m[2] ?? m[5] ?? 0)
    const pm = (m[3] ?? m[6] ?? '').startsWith('p')
    if (h >= 1 && h <= 12) {
      if (pm && h < 12) h += 12
      if (!pm && h === 12) h = 0
      const time = mk(h, min)
      if (time) return { q: q.replace(m[0], ' '), time }
    }
  }
  // 9h, 14h30 (fr, pt, es)
  m = new RegExp(`${W}(\\d{1,2})h(\\d{2})?${E}`).exec(q)
  if (m) { const time = mk(Number(m[1]), Number(m[2] ?? 0)); if (time) return { q: q.replace(m[0], ' '), time } }
  // 14:30
  m = new RegExp(`${W}(\\d{1,2}):(\\d{2})${E}`).exec(q)
  if (m) { const time = mk(Number(m[1]), Number(m[2])); if (time) return { q: q.replace(m[0], ' '), time } }
  return { q }
}

/** A weekday relative to today: next (1..7 ahead), last (1..7 back), or a calendar week away (CJK 来週/下周). */
function weekdayFrom(today: string, wd: number, mode: 'next' | 'last' | 'nextweek' | 'lastweek'): string {
  const dow = weekday(today)
  if (mode === 'next') return stepDay(today, ((wd - dow + 7) % 7) || 7)
  if (mode === 'last') return stepDay(today, -(((dow - wd + 7) % 7) || 7))
  // calendar weeks start on Monday in every catalogue locale but en
  const mon = stepDay(today, -((dow + 6) % 7))
  const off = (wd + 6) % 7
  return stepDay(mon, (mode === 'nextweek' ? 7 : -7) + off)
}

/** The date part of a query (time and reminder already taken out). */
function parseDay(raw: string, today: string, v: Vocab): string[] {
  const q = raw.replace(/[,]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!q) return []
  const out: string[] = []
  const push = (iso: string | null | undefined) => { if (iso && !out.includes(iso)) out.push(iso) }

  // ISO, and y/m/d
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\.?$/.exec(q)
  if (m) { push(isoOf(+m[1], +m[2], +m[3])); return out }
  // 12月24日, 2026年12月24日
  m = /^(?:(\d{4})\s*年)?\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号號]?$/.exec(q)
  if (m) { push(m[1] ? isoOf(+m[1], +m[2], +m[3]) : nearestYear(+m[2], +m[3], today)); return out }
  // 12/24, 24.12., 24/12/2026 — in the reader's order
  m = /^(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2}|\d{4}))?\.?$/.exec(q)
  if (m) {
    const [a, b] = [+m[1], +m[2]]
    const [day, mon] = v.dayFirst ? [a, b] : [b, a]
    const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : 0
    push(y ? isoOf(y, mon, day) : nearestYear(mon, day, today))
    return out
  }
  // in 3 days / dans 2 semaines / 3日後 / 3天后
  m = /^(?:in|dans|en|tra|fra|em|nach)?\s*(\d{1,3})\s*([a-z\u3040-\u9fff]+?)\s*(?:後|后|later|plus tard|depois)?$/.exec(q)
  if (m && unitDays(m[2])) { push(stepDay(today, +m[1] * unitDays(m[2]))); return out }
  m = /^(?:vor|hace|il y a|ha|faz)\s*(\d{1,3})\s*([a-z]+)$|^(\d{1,3})\s*([a-z\u3040-\u9fff]+?)\s*(?:ago|fa|前)$/.exec(q)
  if (m) {
    const n = +(m[1] ?? m[3]), u = unitDays(m[2] ?? m[4])
    if (u) { push(stepDay(today, -n * u)); return out }
  }

  // relative words, completing a prefix: "tom" → tomorrow, "to" → today AND tomorrow
  for (const [w, n] of v.rel) {
    if (w === q || (q.length >= 2 && w.startsWith(q))) push(stepDay(today, n))
  }

  const cjk = /[\u3040-\u9fff]/.test(q)
  // weekdays, with an optional next/last word on either side
  const words = q.split(' ')
  const matchWd = (p: string): number[] => {
    const hits: number[] = []
    if (!p) return hits
    const min = /[\u3040-\u9fff]/.test(p) ? 1 : 2
    for (const [w, n] of v.wd) {
      if ((w === p || (p.length >= min && w.startsWith(p))) && !hits.includes(n)) hits.push(n)
    }
    return hits
  }
  if (cjk) {
    // 来週の月曜日 / 下周一 / 下星期一 / 先週の金曜 / 上周五 / 周五 / 金曜日
    const cm = /^(来週の?|再来週の?|先週の?|今週の?|下个?|下個?|上个?|上個?|这个?|這個?|本)?\s*(.+)$/.exec(q)
    if (cm) {
      let rest = cm[2]
      const pre = cm[1] ?? ''
      // 下周一 → mod 下, weekday 周一; 下星期一 likewise
      const mode: 'next' | 'last' | 'nextweek' | 'lastweek' =
        /^(来週|下)/.test(pre) ? 'nextweek' : /^(先週|上)/.test(pre) ? 'lastweek' : 'next'
      if (/^[一二三四五六日天]$/.test(rest)) rest = '星期' + rest
      for (const n of matchWd(rest)) push(weekdayFrom(today, n, mode))
    }
  } else if (words.length <= 2) {
    let mode: 'next' | 'last' = 'next'
    let name = words[0]
    if (words.length === 2) {
      if (NEXT_WORDS.includes(words[0])) name = words[1]
      else if (LAST_WORDS.includes(words[0])) { mode = 'last'; name = words[1] }
      else if (NEXT_WORDS.includes(words[1])) name = words[0]
      else if (LAST_WORDS.includes(words[1])) { mode = 'last'; name = words[0] }
      else name = ''
    }
    for (const n of matchWd(name)) push(weekdayFrom(today, n, mode))
  }

  // month and day, either order, an optional year: "dec 24", "24 décembre 2027", "the 24th of december"
  if (!cjk) {
    const toks = words.filter((w) => !FILLER.includes(w))
    let mon = -1, day = 0, year = 0, ok = toks.length >= 2 && toks.length <= 3
    for (const tk of toks) {
      if (!ok) break
      const num = /^(\d{1,4})(?:st|nd|rd|th|er|e|º|°|\.)?$/.exec(tk)
      if (num) {
        const n = +num[1]
        if (num[1].length === 4 && !year) year = n
        else if (n >= 1 && n <= 31 && !day) day = n
        else ok = false
        continue
      }
      const word = tk.replace(/\.$/, '')
      const hits = v.mon.filter(([w]) => w === word || (word.length >= 3 && w.startsWith(word)))
      const uniq = [...new Set(hits.map(([, n]) => n))]
      if (mon < 0 && uniq.length === 1) mon = uniq[0]
      else ok = false
    }
    if (ok && mon >= 0 && day) push(year ? isoOf(year, mon + 1, day) : nearestYear(mon + 1, day, today))
  }
  return out
}

export interface ParseOpts {
  now?: Date
  /** the reader's locale, for the words and the numeric order */
  locale?: string
  /** how many candidates at most */
  max?: number
}

/**
 * What a person might mean by the text after `@`, best first.
 *
 * Understands English always and the reader's own language through Intl
 * (relative day words, weekday and month names — so it reaches far beyond the
 * eight catalogue languages), plus a small table of "next"/"last", time and
 * "remind" words for those eight. ISO and the reader's numeric order always.
 * A prefix completes: `tom` offers Tomorrow, `fri` the coming Friday.
 *
 * Bounded: the query is cut to 80 characters and every pattern is linear, so a
 * pasted novel after an `@` costs nothing.
 */
export function parseWhen(input: string, o: ParseOpts = {}): When[] {
  const now = o.now ?? new Date()
  const today = todayISO(now)
  const v = vocabFor(o.locale || 'en')
  let q = fold(String(input ?? '').slice(0, 80)).replace(/\s+/g, ' ').trim()
  const r = takeRemind(q)
  q = r.q
  const tm = takeTime(q)
  q = tm.q.replace(/\s+/g, ' ').trim()
  // "at 9", "um 9 uhr", "à 9h": the preposition went with nothing
  const ws = q.split(' ').filter(Boolean)
  while (ws.length && FILLER.includes(ws[0])) ws.shift()
  while (ws.length && FILLER.includes(ws[ws.length - 1])) ws.pop()
  q = ws.join(' ')
  let days: string[]
  if (!q) {
    if (tm.time || r.remind) {
      // a time alone means the next time the clock shows it
      const nowMin = now.getHours() * 60 + now.getMinutes()
      const [h, mi] = (tm.time ?? DEFAULT_REMIND_TIME).split(':').map(Number)
      days = [h * 60 + mi > nowMin ? today : stepDay(today, 1)]
    } else {
      days = [today, stepDay(today, 1)]
    }
  } else {
    days = parseDay(q, today, v)
  }
  const out = days.map((iso): When => {
    const w: When = { iso }
    if (tm.time) w.time = tm.time
    if (r.remind) { w.remind = true; w.time ??= DEFAULT_REMIND_TIME }
    return w
  })
  return out.slice(0, o.max ?? 5)
}

// ---- the space: people, dated mentions, reminders ----------------------------

const NAME_OK = (n: string): boolean =>
  n.length >= 1 && n.length <= 64 && !/[@#\n\r\t<>]/.test(n) && !/^\d+$/.test(n) && !n.startsWith(' ') && !n.endsWith(' ')

/**
 * A presence colour, or '' when it is not a plain one.
 *
 * A peer's colour is whatever their copy announced — the kernel passes any
 * string through — and the chip assigns it to `style.background`. Only `#hex`,
 * `rgb()` and `hsl()` with no nested parentheses get through, so a peer can
 * never choose a `url(…)` this reader's browser would fetch.
 */
export function safeColor(c: unknown): string {
  return typeof c === 'string' && /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([0-9.,%\s/a-z-]{1,60}\))$/i.test(c) ? c : ''
}

/** At most this many known people — far more than any team, few enough to scan. */
export const MAX_PEOPLE = 400

/**
 * The people a space knows, derived and never stored: every value of a person
 * field, every comment author, and whoever the caller adds (the reader's own
 * name, people live in the session). Deduplicated case-insensitively, first
 * spelling wins.
 */
export function knownPeople(doc: SpacesDoc, extra: readonly string[] = []): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const add = (raw: unknown) => {
    // bounded: every `@` in a line is tried against every name, and comment
    // authors come from the file
    if (typeof raw !== 'string' || out.length >= MAX_PEOPLE) return
    const n = raw.trim().replace(/\s+/g, ' ')
    if (!NAME_OK(n)) return
    const k = n.toLowerCase()
    if (seen.has(k)) return
    seen.add(k)
    out.push(n)
  }
  for (const n of extra) add(n)
  for (const p of livePages(doc)) {
    for (const c of p.comments ?? []) { add(c.author); for (const r of c.replies ?? []) add(r.author) }
    for (const b of p.blocks ?? []) {
      if (b.type === 'prop' && (b as { vt?: unknown }).vt === 'person') {
        const v = (b as { value?: unknown }).value
        if (Array.isArray(v)) v.forEach(add); else add(v)
      }
      for (const c of b.comments ?? []) { add(c.author); for (const r of c.replies ?? []) add(r.author) }
    }
  }
  return out
}

/** Block types whose text is not prose — a token there is code, not a mention. */
const NOT_PROSE = new Set(['code', 'math', 'diagram'])

/** Every inline-html string a block holds: its html, and a table's cells. */
function htmlsOf(b: Block): string[] {
  if (NOT_PROSE.has(b.type)) return []
  const out: string[] = []
  if (typeof b.html === 'string') out.push(b.html)
  const rows = (b as { rows?: unknown }).rows
  if (Array.isArray(rows)) for (const r of rows) if (Array.isArray(r)) for (const c of r) if (typeof c === 'string') out.push(c)
  return out
}

/** A block's words: tags gone (a link keeps its words), entities decoded. */
function readable(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'").replace(/&amp;/gi, '&')
}

export interface DatedMention {
  page: Page
  blockId: string
  when: When
  /** a stable id for this reminder on this reader's machine */
  key: string
  /** the block's words with the token taken out — what the reminder is about */
  text: string
}

/** Every date mention in the space, in document order. Archived pages are left
 *  out, and so are deleted ones: a reminder in the Trash does not ring. */
export function datedMentions(doc: SpacesDoc): DatedMention[] {
  const out: DatedMention[] = []
  for (const page of livePages(doc)) {
    if (page.archived) continue
    for (const b of page.blocks ?? []) {
      for (const html of htmlsOf(b)) {
        // the cheap question first: nearly no block mentions anything, and this
        // reads the whole space (an `@` written as an entity is still an `@`)
        if (!html.includes('@') && !html.includes('&#')) continue
        const text = tagText(html)
        const hits = scanDates(text)
        if (!hits.length) continue
        // What the line SAYS, for a list or a notice: every word, link words
        // included, with this mention's own token taken out (its date is shown
        // beside it) and the others left as tokens for the UI to label.
        const words = readable(html)
        for (const h of hits) {
          const tk = text.slice(h.at, h.at + h.len)
          const cut = words.indexOf(tk)
          const rest = (cut < 0 ? words : words.slice(0, cut) + ' ' + words.slice(cut + tk.length))
            .replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').replace(/^[\s,.;:!?—-]+/, '').trim()
          out.push({ page, blockId: b.id, when: h.when, key: `${b.id}|${tokenOf(h.when)}`, text: rest.slice(0, 120) })
        }
      }
    }
  }
  return out
}

export interface Upcoming {
  /** reminders that rang in the last week, most recent first */
  due: DatedMention[]
  /** everything dated from today to `days` ahead that has not rung, soonest first */
  soon: DatedMention[]
}

const minuteOf = (m: DatedMention): number =>
  dayNumber(m.when.iso) * 1440 + (m.when.time ? Number(m.when.time.slice(0, 2)) * 60 + Number(m.when.time.slice(3)) : 0)

/** What the file says is coming, and which reminders have just rung. */
export function upcoming(doc: SpacesDoc, now: Date = new Date(), days = 14): Upcoming {
  const today = todayISO(now)
  const t = now.getTime()
  const all = datedMentions(doc)
  const rang = (m: DatedMention) => !!m.when.remind && dueAt(m.when) <= t
  const due = all.filter((m) => rang(m) && dayDiff(today, m.when.iso) >= -7)
    .sort((a, b) => minuteOf(b) - minuteOf(a))
  const soon = all.filter((m) => {
    const d = dayDiff(today, m.when.iso)
    return d >= 0 && d <= days && !rang(m)
  }).sort((a, b) => minuteOf(a) - minuteOf(b))
  return { due, soon }
}

/** How far back a reminder this reader has not seen still rings: the week Upcoming lists. */
export const RING_WINDOW_MS = 7 * 86400000

/**
 * Reminders that have come due and this reader has not been shown.
 *
 * Only those due within RING_WINDOW_MS: a file mailed to you, or one you open
 * after a year, must not greet you with every reminder it ever held. Older
 * ones are still in the file and still read as dates; they just do not ring.
 */
export function dueReminders(doc: SpacesDoc, now: number, fired: ReadonlySet<string>, seenUpTo = 0, all = datedMentions(doc)): DatedMention[] {
  return all.filter((m) => {
    if (!m.when.remind || fired.has(m.key)) return false
    const at = dueAt(m.when)
    return at <= now && at > seenUpTo && now - at <= RING_WINDOW_MS
  })
}

/**
 * What is remembered about reminders shown, for a space that is NOT sealed: the
 * list of keys. For a sealed one (a password, or the identity seal) a key would
 * put a date from inside the file in this browser's storage in the clear, so
 * the record there is one number, the last time the reader left the space
 * having been shown some: a reminder due before it has been seen.
 */
export type SeenRecord = string[] | number

/** Read a stored record, whatever it holds. */
export function parseSeen(raw: string | null): SeenRecord {
  try {
    const v = JSON.parse(raw || '[]') as unknown
    if (typeof v === 'number' && Number.isFinite(v)) return v
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : []
  } catch { return [] }
}

/** The next instant a reminder rings, after `now`, or undefined. */
export function nextDue(doc: SpacesDoc, now: number): number | undefined {
  let best: number | undefined
  for (const m of datedMentions(doc)) {
    if (!m.when.remind) continue
    const at = dueAt(m.when)
    if (at > now && (best === undefined || at < best)) best = at
  }
  return best
}

/** Pages that @-mention a person, and pages whose person fields name them. */
export function pagesForPerson(doc: SpacesDoc, name: string): { mentioned: Page[]; assigned: Page[] } {
  const mentioned: Page[] = []
  const assigned: Page[] = []
  const k = name.toLowerCase()
  for (const page of livePages(doc)) {
    if (page.archived) continue
    let m = false, a = false
    for (const b of page.blocks ?? []) {
      if (!a && b.type === 'prop' && (b as { vt?: unknown }).vt === 'person') {
        const v = (b as { value?: unknown }).value
        const vals = Array.isArray(v) ? v : [v]
        if (vals.some((x) => typeof x === 'string' && x.trim().toLowerCase() === k)) a = true
      }
      if (!m) for (const html of htmlsOf(b)) if (scanPeople(tagText(html), [name]).length) { m = true; break }
    }
    if (m) mentioned.push(page)
    if (a) assigned.push(page)
  }
  return { mentioned, assigned }
}

/** Running text with its date tokens said in words, for what leaves the app
 *  (the HTML and Word exports): no chip is drawn there. */
export function sayDates(text: string, locale?: string): string {
  let out = ''
  let cut = 0
  for (const h of scanDates(text)) {
    out += text.slice(cut, h.at) + (h.when.remind ? REMIND + ' ' : '') + absLabel(h.when, locale)
    cut = h.at + h.len
  }
  return cut ? out + text.slice(cut) : text
}

// ---- Markdown ----------------------------------------------------------------

/**
 * A block's inline html with its date tokens in their Markdown spelling:
 * `[[2026-12-24]]` — the daily note Obsidian (and this app's own journal, whose
 * entries are titled by ISO date) names that day — then the time, and a ⏰ in
 * front of a reminder. People need nothing: `@Ana` already is their spelling.
 *
 * Applied to TEXT only: inside `<a>` (a link's words) and `<code>` a token is
 * not a mention, the same two exclusions the chip and tagText make.
 */
export function mentionsForMd(html: string): string {
  if (!html || html.indexOf('@') < 0) return html
  const parts = html.split(/(<[^>]*>)/)
  let inA = 0, inCode = 0
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (i % 2 === 1) {
      const tag = /^<\s*(\/)?\s*([a-z0-9]+)/i.exec(p)
      if (tag) {
        const name = tag[2].toLowerCase()
        const d = tag[1] ? -1 : 1
        if (name === 'a') inA = Math.max(0, inA + d)
        if (name === 'code') inCode = Math.max(0, inCode + d)
      }
      continue
    }
    if (inA || inCode || p.indexOf('@') < 0) continue
    // the text is html-escaped, and a token holds no escapable character, but
    // `&nbsp;` may separate date and time — scan a decoded copy of just that
    const text = p.replace(/&nbsp;/g, '\u00a0')
    const hits = scanDates(text)
    if (!hits.length) continue
    let out = text
    for (const h of [...hits].reverse()) {
      const w = h.when
      const md = (w.remind ? REMIND + ' ' : '') + `[[${w.iso}]]` + (w.time ? ' ' + w.time : '')
      out = out.slice(0, h.at) + md + out.slice(h.at + h.len)
    }
    parts[i] = out.replace(/\u00a0/g, '&nbsp;')
  }
  return parts.join('')
}
