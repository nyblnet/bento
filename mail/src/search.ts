// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Search over the mail in the file: a query language and a matcher.
//
//   from:ana  to:ben  subject:"board pack"  has:attachment  has:invite
//   is:unread  is:starred  is:snoozed  is:later  in:sent  label:travel
//   note:budget  has:note
//   before:2026-12-01  after:2026/11/01  older_than:2y  newer_than:3d
//   cc:mei  bcc:ben  list:news.example.org  filename:pdf  larger:5M
//   "exact words"  -newsletter  from:ana OR from:bo  {ana bo}  (a OR b) -c
//
// Terms side by side must all match. `OR` (capitals, as Gmail) between two
// terms matches either, and binds tighter than the space: `a b OR c` is a and
// (b or c). `{a b}` matches any of its terms (Gmail's braces); `(a b)` groups,
// so `(a OR b) -c` works; a leading "-" negates a term or a group. An operator
// can take a group: `from:(ana OR bo)`, `from:{ana bo}`. `AND` may be written
// and changes nothing. Malformed input never throws: an unclosed group runs
// to the end, a bracket where none can open is a letter, and a stray OR is
// dropped. Free text is looked for
// in the subject, the sender, the recipients and the snippet, and, when the
// caller supplies it, the body text. Matching is by lowercase substring, which
// works for scripts that do not put spaces between words.
//
// A conversation's own note and the subject a person gave it (annotations.ts)
// are searched as well: free text and `subject:` find the new subject, free
// text and `note:` find the note, `has:note` finds every annotated one.
//
// A search covers every folder except Trash and Spam unless an `in:` term
// says where to look (`in:anywhere` looks in all of them).
//
// Dates are DAYS IN A ZONE, the one the reader is viewing in: `after:D` is the
// start of day D or later, `before:D` is earlier than the start of day D.
// D is 2026-12-01 or 2026/12/01. `newer_than:3d` is after: the day three days
// before today and `older_than:3d` is before: it, so the two split the mail
// exactly; w is weeks, m calendar months, y years.
//
// Beyond the stored summary: `cc:`, `bcc:` and `list:` (List-Id) read the
// message's own header block, `filename:` its attachment names, and `to:`
// also looks in Cc. Those are worked out when a query asks, once per message,
// in memory only; the stored summaries are never changed. `larger:5M` and
// `smaller:200K` compare the size of the source (K and M are 1,024 and
// 1,048,576 bytes; `size:` is larger:).
//
// Pure: no DOM, so the rig runs it under node.

import type { Folder, Label, StoredMessage } from './model.ts';
import { searchHeads, attachmentNames } from './mime.ts';

export type Op = 'text' | 'from' | 'to' | 'subject' | 'has' | 'is' | 'in' | 'label' | 'before' | 'after'
  | 'cc' | 'bcc' | 'list' | 'filename' | 'larger' | 'smaller' | 'older_than' | 'newer_than' | 'note';

export interface Term {
  op: Op;
  /** lowercased */
  value: string;
  neg: boolean;
  /** before/after: the calendar day */
  day?: [number, number, number];
  /** older_than/newer_than: how far back from today */
  rel?: [number, 'd' | 'w' | 'm' | 'y'];
  /** larger/smaller: the size in bytes */
  bytes?: number;
}

/** A grouped query: every kid ('and') or any kid ('or'), negated as a whole. */
export type QueryNode = { kind: 'term'; term: Term } | { kind: 'and' | 'or'; kids: QueryNode[]; neg: boolean };

/**
 * `terms` lists every term, its `neg` the negation it finally has. A query
 * without OR or groups has only `terms`, all of which must match; one with
 * them also has `root`, which is what matches.
 */
export interface Query { terms: Term[]; root?: QueryNode }

export interface MatchContext {
  /** the folder the message is in */
  folder: Folder;
  labels: Label[];
  /** IANA zone the date operators are read in */
  tz: string;
  /** lowercased body text for a message id, when it has been indexed */
  body?: (id: string) => string | undefined;
  /** what "today" is for older_than:/newer_than: (default: the clock) */
  now?: number;
  /** lowercased: the note on the message's conversation, '' for none */
  note?: string;
  /** lowercased: the subject the person gave the conversation, '' for none */
  subject?: string;
}

const OPS = new Set<string>(['from', 'to', 'subject', 'has', 'is', 'in', 'label', 'before', 'after',
  'cc', 'bcc', 'list', 'filename', 'larger', 'smaller', 'size', 'older_than', 'newer_than', 'note']);
const HAS = new Set(['attachment', 'attachments', 'invite', 'invitation', 'calendar', 'note', 'notes']);
const IS = new Set(['unread', 'read', 'starred', 'unstarred', 'draft', 'snoozed', 'later']);
const MAX_TERMS = 40;
/** groups inside groups, at most; deeper, a bracket is a letter */
const MAX_DEPTH = 6;

function parseDay(v: string): [number, number, number] | null {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(v);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return [y, mo, d];
}

function parseRel(v: string): [number, 'd' | 'w' | 'm' | 'y'] | null {
  const m = /^(\d{1,4})([dwmy])$/.exec(v);
  return m ? [Number(m[1]), m[2] as 'd' | 'w' | 'm' | 'y'] : null;
}

const UNITS: Record<string, number> = { '': 1, b: 1, k: 1024, kb: 1024, m: 1024 ** 2, mb: 1024 ** 2, g: 1024 ** 3, gb: 1024 ** 3 };
function parseSize(v: string): number | null {
  const m = /^(\d{1,9}(?:\.\d{1,3})?)(b|k|kb|m|mb|g|gb)?$/.exec(v);
  return m ? Math.round(Number(m[1]) * UNITS[m[2] ?? '']) : null;
}

const isSpace = (c: number) => c <= 32 || c === 0xa0 || c === 0x3000;

export function parseQuery(text: string): Query {
  const s = String(text ?? '');
  const n = s.length;
  let i = 0;
  let leaves = 0;
  let structured = false;

  // a capitalised keyword standing alone as a word
  const keyword = (w: string): boolean => {
    if (!s.startsWith(w, i)) return false;
    const after = i + w.length;
    return after >= n || isSpace(s.charCodeAt(after)) || '(){}'.includes(s[after]);
  };
  const negate = (x: QueryNode): QueryNode => {
    if (x.kind === 'term') x.term.neg = !x.term.neg; else x.neg = !x.neg;
    return x;
  };

  // The units up to `closer` (consumed), with OR folded in; '' reads to the end.
  function seq(closer: string, depth: number, defOp: Op): QueryNode[] {
    const items: QueryNode[] = [];
    let or = false;
    while (i < n && leaves < MAX_TERMS) {
      while (i < n && isSpace(s.charCodeAt(i))) i++;
      if (i >= n) break;
      if (closer && s[i] === closer) { i++; return items; }
      if (keyword('OR')) { i += 2; or = items.length > 0; continue; }
      if (keyword('AND')) { i += 3; or = false; continue; }
      const at = i;
      const x = unit(closer, depth, defOp);
      if (i === at) i++;                      // never stand still
      if (!x) continue;
      if (or) {
        const prev = items[items.length - 1];
        if (prev.kind === 'or' && !prev.neg) prev.kids.push(x);
        else items[items.length - 1] = { kind: 'or', kids: [prev, x], neg: false };
        structured = true;
      } else items.push(x);
      or = false;
    }
    return items;
  }

  function group(open: string, depth: number, defOp: Op, neg: boolean): QueryNode | null {
    i++;
    structured = true;
    const kids = seq(open === '(' ? ')' : '}', depth + 1, defOp);
    if (!kids.length) return null;
    const x: QueryNode = kids.length === 1 ? kids[0] : { kind: open === '(' ? 'and' : 'or', kids, neg: false };
    return neg ? negate(x) : x;
  }

  function unit(closer: string, depth: number, defOp: Op): QueryNode | null {
    let neg = false;
    if (s[i] === '-' && i + 1 < n && !isSpace(s.charCodeAt(i + 1))) { neg = true; i++; }
    if ((s[i] === '(' || s[i] === '{') && depth < MAX_DEPTH) return group(s[i], depth, defOp, neg);
    // an operator is letters up to a colon, with something after it
    const startOfWord = i;
    let op: Op = defOp;
    let named = false;
    let j = i;
    while (j < n && j - i < 12 && /[a-zA-Z_]/.test(s[j])) j++;
    if (j > i && s[j] === ':' && OPS.has(s.slice(i, j).toLowerCase()) && j + 1 < n && !isSpace(s.charCodeAt(j + 1))) {
      const name = s.slice(i, j).toLowerCase();
      op = (name === 'size' ? 'larger' : name) as Op;
      named = true;
      i = j + 1;
      if ((s[i] === '(' || s[i] === '{') && depth < MAX_DEPTH) return group(s[i], depth, op, neg);
    }
    let value: string;
    if (s[i] === '"') {
      const end = s.indexOf('"', i + 1);
      value = end < 0 ? s.slice(i + 1) : s.slice(i + 1, end);
      i = end < 0 ? n : end + 1;
    } else {
      let e = i;
      while (e < n && !isSpace(s.charCodeAt(e)) && !(closer && s[e] === closer)) e++;
      value = s.slice(i, e);
      i = e;
    }
    value = value.trim().toLowerCase();
    if (!value) return null;
    const term: Term = { op, value, neg };
    if (op === 'before' || op === 'after') {
      const day = parseDay(value);
      if (day) term.day = day;
    } else if (op === 'older_than' || op === 'newer_than') {
      const rel = parseRel(value);
      if (rel) term.rel = rel;
    } else if (op === 'larger' || op === 'smaller') {
      const b = parseSize(value);
      if (b !== null) term.bytes = b;
    }
    leaves++;
    // An operator whose value means nothing is what the person typed, as text:
    // better a search for the words than a term that silently matches nothing.
    if ((op === 'has' && !HAS.has(value)) || (op === 'is' && !IS.has(value)) ||
        ((op === 'before' || op === 'after') && !term.day) ||
        ((op === 'older_than' || op === 'newer_than') && !term.rel) ||
        ((op === 'larger' || op === 'smaller') && term.bytes === undefined)) {
      return { kind: 'term', term: { op: 'text', value: named ? s.slice(startOfWord, i).trim().toLowerCase() : value, neg } };
    }
    return { kind: 'term', term };
  }

  const items = seq('', 0, 'text');
  const terms: Term[] = [];
  const flat = (x: QueryNode, neg: boolean) => {
    if (x.kind === 'term') terms.push(neg ? { ...x.term, neg: !x.term.neg } : x.term);
    else for (const k of x.kids) flat(k, neg !== x.neg);
  };
  for (const x of items) flat(x, false);
  if (!structured) return { terms };
  return { terms, root: { kind: 'and', kids: items, neg: false } };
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

// What the stored summary does not keep, read from the source when a query
// first asks and kept for as long as the message object (and its source) is.
interface Facts { raw: string; cc?: string; bcc?: string; list?: string; files?: string[] }
const facts = new WeakMap<object, Facts>();
function factsOf(m: StoredMessage): Facts {
  let f = facts.get(m);
  if (!f || f.raw !== m.raw) { f = { raw: m.raw }; facts.set(m, f); }
  return f;
}
const people = (list: Array<{ name: string; addr: string }>) => list.map((a) => `${a.name}\n${a.addr}`).join('\n').toLowerCase();
function heads(m: StoredMessage): Facts {
  const f = factsOf(m);
  if (f.cc === undefined) {
    const h = searchHeads(m.raw);
    f.cc = people(h.cc);
    f.bcc = people(h.bcc);
    f.list = h.listId.toLowerCase();
  }
  return f;
}
function files(m: StoredMessage): string[] {
  if (!(m.sum.att > 0)) return [];
  const f = factsOf(m);
  if (!f.files) f.files = attachmentNames(m.raw).map((x) => x.toLowerCase());
  return f.files;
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

/** The day `n` units before the day `now` falls on in `tz`, as [y, mo, d]. */
export function daysBack(now: number, tz: string, n: number, unit: 'd' | 'w' | 'm' | 'y'): [number, number, number] {
  const w = wallTime(now, tz);
  let y = w.y, mo = w.mo, d = w.d;
  if (unit === 'd' || unit === 'w') {
    const at = new Date(Date.UTC(y, mo - 1, d - n * (unit === 'w' ? 7 : 1)));
    return [at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate()];
  }
  const months = (y * 12 + mo - 1) - n * (unit === 'y' ? 12 : 1);
  y = Math.floor(months / 12);
  mo = months - y * 12 + 1;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();     // 31 March less a month is 28 or 29 February
  return [y, mo, Math.min(d, last)];
}

const relCache = new WeakMap<Term, { key: string; at: number }>();
function relOf(term: Term, ctx: MatchContext): number {
  const now = ctx.now ?? Date.now();
  const key = `${ctx.tz}|${Math.floor(now / 60_000)}`;
  let c = relCache.get(term);
  if (!c || c.key !== key) {
    const [y, mo, d] = daysBack(now, ctx.tz, term.rel![0], term.rel![1]);
    c = { key, at: dayStart(y, mo, d, ctx.tz) };
    relCache.set(term, c);
  }
  return c.at;
}

function hit(term: Term, m: StoredMessage, ctx: MatchContext): boolean {
  const v = term.value;
  switch (term.op) {
    case 'text': return hay(m).includes(v) || (ctx.body?.(m.id)?.includes(v) ?? false)
      || !!ctx.note?.includes(v) || !!ctx.subject?.includes(v);
    case 'from': return `${m.sum.fromName}\n${m.sum.from}`.toLowerCase().includes(v);
    case 'to': return m.sum.to.join('\n').toLowerCase().includes(v) || heads(m).cc!.includes(v);
    case 'cc': return heads(m).cc!.includes(v);
    case 'bcc': return heads(m).bcc!.includes(v);
    case 'list': {
      const l = heads(m).list!;
      return !!l && (l.includes(v) || l.includes(v.replace('@', '.')));
    }
    case 'filename': return files(m).some((f) => f.includes(v));
    case 'larger': return m.raw.length > term.bytes!;
    case 'smaller': return m.raw.length < term.bytes!;
    case 'subject': return m.sum.subject.toLowerCase().includes(v) || !!ctx.subject?.includes(v);
    case 'note': return !!ctx.note?.includes(v);
    case 'has': return v.startsWith('attachment') ? m.sum.att > 0 : v.startsWith('note') ? !!ctx.note : m.sum.cal;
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
      // Gmail writes a space in a label name as a hyphen: label:two-words
      for (const l of ctx.labels) {
        if (!m.labels.includes(l.id)) continue;
        const name = l.name.toLowerCase();
        if (name === v || name.replace(/\s+/g, '-') === v) return true;
      }
      return false;
    }
    case 'before': return m.sum.date > 0 && m.sum.date < dayOf(term, ctx.tz);
    case 'after': return m.sum.date >= dayOf(term, ctx.tz);
    case 'older_than': return m.sum.date > 0 && m.sum.date < relOf(term, ctx);
    case 'newer_than': return m.sum.date >= relOf(term, ctx);
  }
}

function holds(x: QueryNode, m: StoredMessage, ctx: MatchContext): boolean {
  if (x.kind === 'term') return hit(x.term, m, ctx) !== x.term.neg;
  const r = x.kind === 'and' ? x.kids.every((k) => holds(k, m, ctx)) : x.kids.some((k) => holds(k, m, ctx));
  return r !== x.neg;
}

/** Does the query say where to look? Then Trash and Spam are not left out. */
export const isScoped = (q: Query): boolean => q.terms.some((t) => t.op === 'in' && !t.neg);

export function matches(q: Query, m: StoredMessage, ctx: MatchContext): boolean {
  if ((ctx.folder.role === 'trash' || ctx.folder.role === 'spam') && !isScoped(q)) return false;
  if (q.root) return holds(q.root, m, ctx);
  for (const term of q.terms) if (hit(term, m, ctx) === term.neg) return false;
  return true;
}

// ─────────────────────────────────────────────────────────── highlighting

/** The words to mark where a row shows them: free text anywhere, and the
 *  values of from: and subject: in those places. Negated terms are not marked. */
export interface Highlight { text: string[]; from: string[]; subject: string[] }

const MAX_MARK_WORDS = 12;
const highlights = new WeakMap<Query, Highlight>();
export function highlightOf(q: Query): Highlight {
  let h = highlights.get(q);
  if (h) return h;
  const pick = (op: Op) => {
    const out: string[] = [];
    for (const t of q.terms) if (t.op === op && !t.neg && t.value && !out.includes(t.value) && out.length < MAX_MARK_WORDS) out.push(t.value);
    return out.sort((a, b) => b.length - a.length);
  };
  h = { text: pick('text'), from: pick('from'), subject: pick('subject') };
  highlights.set(q, h);
  return h;
}

const MARK_SPAN = 4000;
/**
 * Where `words` occur in `s`, ignoring case, as [start, end) ranges in order
 * and never overlapping (a longer word first). Over the first MARK_SPAN
 * characters only. Case is folded one UTF-16 unit at a time, so the ranges
 * index `s` itself even where lowercasing would change a string's length.
 */
export function markRanges(s: string, words: string[]): Array<[number, number]> {
  if (!words.length || !s) return [];
  const src = s.length > MARK_SPAN ? s.slice(0, MARK_SPAN) : s;
  let low = src.toLowerCase();
  if (low.length !== src.length) {
    low = '';
    for (let k = 0; k < src.length; k++) { const c = src[k].toLowerCase(); low += c.length === 1 ? c : src[k]; }
  }
  const taken = new Uint8Array(src.length);
  const out: Array<[number, number]> = [];
  for (const w of [...words].sort((a, b) => b.length - a.length)) {
    if (!w) continue;
    let at = low.indexOf(w);
    while (at >= 0 && out.length < 500) {
      let free = true;
      for (let k = at; k < at + w.length; k++) if (taken[k]) { free = false; break; }
      if (free) { out.push([at, at + w.length]); taken.fill(1, at, at + w.length); }
      at = low.indexOf(w, at + (free ? w.length : 1));
    }
  }
  return out.sort((a, b) => a[0] - b[0]);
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
 * flat queries (no OR, braces or brackets) of plain positive substring terms and every term of `prev` has a term of the
 * same kind in `next` that contains it ("kiwi" → "kiwi3", "ana" → "ana board").
 * Then a search as you type only has to look again at what `prev` found.
 */
export function narrows(prev: Query, next: Query): boolean {
  // OR, braces and brackets: an added term can widen ("a" → "a OR b")
  if (prev.root || next.root) return false;
  for (const t of prev.terms) if (t.neg || !NARROWING.has(t.op)) return false;
  for (const t of next.terms) if (t.neg || !NARROWING.has(t.op)) return false;
  return prev.terms.every((a) => next.terms.some((b) => b.op === a.op && b.value.includes(a.value)));
}
