// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Search over the mail in the file: a query language and a matcher.
//
//   from:ana  to:ben  subject:"board pack"  has:attachment  has:invite
//   is:unread  is:starred  is:snoozed  is:later  in:sent  label:travel
//   before:2026-12-01  after:2026-11-01  "exact words"  -newsletter
//
// Everything is AND; a leading "-" negates one term. Free text is looked for
// in the subject, the sender, the recipients and the snippet, and, when the
// caller supplies it, the body text. Matching is by lowercase substring, which
// works for scripts that do not put spaces between words.
//
// A search covers every folder except Trash and Spam unless an `in:` term
// says where to look (`in:anywhere` looks in all of them).
//
// Dates are DAYS IN A ZONE, the one the reader is viewing in: `after:D` is the
// start of day D or later, `before:D` is earlier than the start of day D.
//
// Pure: no DOM, so the rig runs it under node.

import type { Folder, Label, StoredMessage } from './model.ts';

export type Op = 'text' | 'from' | 'to' | 'subject' | 'has' | 'is' | 'in' | 'label' | 'before' | 'after';

export interface Term {
  op: Op;
  /** lowercased */
  value: string;
  neg: boolean;
  /** before/after: the calendar day */
  day?: [number, number, number];
}

export interface Query { terms: Term[] }

export interface MatchContext {
  /** the folder the message is in */
  folder: Folder;
  labels: Label[];
  /** IANA zone the date operators are read in */
  tz: string;
  /** lowercased body text for a message id, when it has been indexed */
  body?: (id: string) => string | undefined;
}

const OPS = new Set<string>(['from', 'to', 'subject', 'has', 'is', 'in', 'label', 'before', 'after']);
const HAS = new Set(['attachment', 'attachments', 'invite', 'invitation', 'calendar']);
const IS = new Set(['unread', 'read', 'starred', 'unstarred', 'draft', 'snoozed', 'later']);
const MAX_TERMS = 40;

function parseDay(v: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return [y, mo, d];
}

export function parseQuery(text: string): Query {
  const terms: Term[] = [];
  const s = String(text ?? '');
  let i = 0;
  const n = s.length;
  const isSpace = (c: number) => c <= 32 || c === 0xa0 || c === 0x3000;
  while (i < n && terms.length < MAX_TERMS) {
    while (i < n && isSpace(s.charCodeAt(i))) i++;
    if (i >= n) break;
    let neg = false;
    if (s[i] === '-' && i + 1 < n && !isSpace(s.charCodeAt(i + 1))) { neg = true; i++; }
    // an operator is letters up to a colon, with something after it
    let op: Op = 'text';
    let j = i;
    while (j < n && j - i < 10 && /[a-zA-Z]/.test(s[j])) j++;
    const startOfWord = i;
    if (j > i && s[j] === ':' && OPS.has(s.slice(i, j).toLowerCase()) && j + 1 < n && !isSpace(s.charCodeAt(j + 1))) {
      op = s.slice(i, j).toLowerCase() as Op;
      i = j + 1;
    }
    let value: string;
    if (s[i] === '"') {
      const end = s.indexOf('"', i + 1);
      value = end < 0 ? s.slice(i + 1) : s.slice(i + 1, end);
      i = end < 0 ? n : end + 1;
    } else {
      let e = i;
      while (e < n && !isSpace(s.charCodeAt(e))) e++;
      value = s.slice(i, e);
      i = e;
    }
    value = value.trim().toLowerCase();
    if (!value) continue;
    const term: Term = { op, value, neg };
    if (op === 'before' || op === 'after') {
      const day = parseDay(value);
      if (day) term.day = day;
    }
    // An operator whose value means nothing is what the person typed, as text:
    // better a search for the words than a term that silently matches nothing.
    if ((op === 'has' && !HAS.has(value)) || (op === 'is' && !IS.has(value)) ||
        ((op === 'before' || op === 'after') && !term.day)) {
      terms.push({ op: 'text', value: s.slice(startOfWord, i).trim().toLowerCase(), neg });
      continue;
    }
    terms.push(term);
  }
  return { terms };
}

// ───────────────────────────────────────────────────────────── days in a zone

const zoneFormats = new Map<string, Intl.DateTimeFormat>();
function zoneFormat(tz: string): Intl.DateTimeFormat {
  let f = zoneFormats.get(tz);
  if (!f) {
    const o: Intl.DateTimeFormatOptions = {
      hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    };
    try { f = new Intl.DateTimeFormat('en-US', { ...o, timeZone: tz }); }
    catch { f = new Intl.DateTimeFormat('en-US', { ...o, timeZone: 'UTC' }); }
    zoneFormats.set(tz, f);
  }
  return f;
}

/** The wall clock of `ms` in `tz`, as numbers. */
export function wallTime(ms: number, tz: string): { y: number; mo: number; d: number; h: number; mi: number; s: number } {
  const out = { y: 1970, mo: 1, d: 1, h: 0, mi: 0, s: 0 };
  for (const p of zoneFormat(tz).formatToParts(ms)) {
    const v = Number(p.value);
    if (p.type === 'year') out.y = v;
    else if (p.type === 'month') out.mo = v;
    else if (p.type === 'day') out.d = v;
    else if (p.type === 'hour') out.h = v % 24;
    else if (p.type === 'minute') out.mi = v;
    else if (p.type === 'second') out.s = v;
  }
  return out;
}

/** The instant day `y-mo-d` begins in `tz`. */
export function dayStart(y: number, mo: number, d: number, tz: string): number {
  const want = Date.UTC(y, mo - 1, d);
  const off = (at: number) => { const w = wallTime(at, tz); return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - at; };
  let t = want - off(want);
  t = want - off(t);          // once more: the offset at the answer, not at the guess
  return t;
}

// ───────────────────────────────────────────────────────────────── matching

// The searchable header text of a message, made once per summary object.
const hays = new WeakMap<object, string>();
function hay(m: StoredMessage): string {
  let h = hays.get(m.sum);
  if (h === undefined) {
    const s = m.sum;
    h = `${s.subject}\n${s.fromName}\n${s.from}\n${s.to.join(' ')}\n${s.snippet}`.toLowerCase();
    hays.set(m.sum, h);
  }
  return h;
}

const dayCache = new WeakMap<Term, { tz: string; at: number }>();
function dayOf(term: Term, tz: string): number {
  let c = dayCache.get(term);
  if (!c || c.tz !== tz) {
    const [y, mo, d] = term.day!;
    c = { tz, at: dayStart(y, mo, d, tz) };
    dayCache.set(term, c);
  }
  return c.at;
}

function hit(term: Term, m: StoredMessage, ctx: MatchContext): boolean {
  const v = term.value;
  switch (term.op) {
    case 'text': return hay(m).includes(v) || (ctx.body?.(m.id)?.includes(v) ?? false);
    case 'from': return `${m.sum.fromName}\n${m.sum.from}`.toLowerCase().includes(v);
    case 'to': return m.sum.to.join('\n').toLowerCase().includes(v);
    case 'subject': return m.sum.subject.toLowerCase().includes(v);
    case 'has': return v.startsWith('attachment') ? m.sum.att > 0 : m.sum.cal;
    case 'is':
      if (v === 'unread') return !m.flags.seen && !m.flags.draft;
      if (v === 'read') return !!m.flags.seen;
      if (v === 'starred') return !!m.flags.star;
      if (v === 'unstarred') return !m.flags.star;
      if (v === 'snoozed') return !!m.snooze || !!m.remind;
      if (v === 'later') return !!m.later;
      return !!m.flags.draft;
    case 'in': return v === 'anywhere' || v === 'all' || ctx.folder.role === v || ctx.folder.name.toLowerCase() === v;
    case 'label': {
      for (const l of ctx.labels) if (l.name.toLowerCase() === v && m.labels.includes(l.id)) return true;
      return false;
    }
    case 'before': return m.sum.date > 0 && m.sum.date < dayOf(term, ctx.tz);
    case 'after': return m.sum.date >= dayOf(term, ctx.tz);
  }
}

/** Does the query say where to look? Then Trash and Spam are not left out. */
export const isScoped = (q: Query): boolean => q.terms.some((t) => t.op === 'in' && !t.neg);

export function matches(q: Query, m: StoredMessage, ctx: MatchContext): boolean {
  if ((ctx.folder.role === 'trash' || ctx.folder.role === 'spam') && !isScoped(q)) return false;
  for (const term of q.terms) if (hit(term, m, ctx) === term.neg) return false;
  return true;
}

// ─────────────────────────────────────────────────────────────── body text

const BODY_CAP = 40_000;

/**
 * The text a body is searched as: the plain part, or the HTML with its tags
 * taken out. Lowercased and capped. Single forward passes only: the input is
 * whatever a stranger sent.
 */
export function bodyText(text: string, html: string): string {
  if (text.trim()) return text.slice(0, BODY_CAP).toLowerCase();
  let out = '';
  let i = 0;
  const src = html.length > BODY_CAP * 4 ? html.slice(0, BODY_CAP * 4) : html;
  const lower = src.toLowerCase();
  while (i < src.length && out.length < BODY_CAP) {
    const lt = src.indexOf('<', i);
    if (lt < 0) { out += src.slice(i); break; }
    out += src.slice(i, lt) + ' ';
    // the content of style and script is not something a person reads
    let skipTo = -1;
    if (lower.startsWith('<style', lt)) skipTo = lower.indexOf('</style', lt);
    else if (lower.startsWith('<script', lt)) skipTo = lower.indexOf('</script', lt);
    const from = skipTo >= 0 ? skipTo : lt;
    const gt = src.indexOf('>', from);
    if (gt < 0) break;
    i = gt + 1;
  }
  return out.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ').slice(0, BODY_CAP).toLowerCase();
}

const NARROWING = new Set<Op>(['text', 'from', 'to', 'subject']);

/**
 * Can every match of `next` only be a match of `prev`? True when both are
 * plain positive substring terms and every term of `prev` has a term of the
 * same kind in `next` that contains it ("kiwi" → "kiwi3", "ana" → "ana board").
 * Then a search as you type only has to look again at what `prev` found.
 */
export function narrows(prev: Query, next: Query): boolean {
  for (const t of prev.terms) if (t.neg || !NARROWING.has(t.op)) return false;
  for (const t of next.terms) if (t.neg || !NARROWING.has(t.op)) return false;
  return prev.terms.every((a) => next.terms.some((b) => b.op === a.op && b.value.includes(a.value)));
}
