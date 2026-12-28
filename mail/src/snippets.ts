// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Snippets and signatures, the pure part: which snippets a typed `;query`
// finds, what a snippet's variables expand to, which signature belongs to a
// From address, and where a signature sits in a message (and how it is swapped
// for another without leaving two).
//
// The snippets and signatures themselves are in the document
// (`doc.templates`, `doc.signatures`; model.ts), so they travel with the
// mailbox. The composer side is snippets-ui.ts.
//
// Pure: no DOM, so the rig runs it under node (scripts/test-mail-snippets.ts).
// Everything here works on plain text; nothing is ever parsed as markup.

import type { Template, Signature } from './model.ts';
import type { Address } from './mime.ts';

// ─────────────────────────────────────────────────────────────── search

/** A shortcut as it is compared: lower case, without the `;` a person may have typed into it. */
export const normShortcut = (s: string | undefined): string => (s ?? '').trim().replace(/^;+/, '').toLowerCase();

/**
 * The snippets a typed query finds, best first: the exact shortcut, then a
 * shortcut that starts with it, a name that starts with it, a word of the
 * name that does, and last anything that contains it. Case does not matter.
 * An empty query lists them all, by name.
 */
export function matchSnippets(list: readonly Template[], query: string): Template[] {
  const q = query.trim().toLowerCase();
  const scored: Array<[number, Template]> = [];
  for (const s of list) {
    const sc = normShortcut(s.shortcut), name = s.name.toLowerCase();
    let score = -1;
    if (!q) score = 5;
    else if (sc && sc === q) score = 0;
    else if (sc.startsWith(q)) score = 1;
    else if (name.startsWith(q)) score = 2;
    else if (name.split(/[\s\-_/.,]+/).some((w) => w.startsWith(q))) score = 3;
    else if (name.includes(q) || sc.includes(q)) score = 4;
    if (score >= 0) scored.push([score, s]);
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name)).map((x) => x[1]);
}

// ─────────────────────────────────────────────────────────── variables

/** The variables a snippet may use, as the management sheet lists them. */
export const VARIABLES = ['first_name', 'last_name', 'name', 'email', 'my_name', 'my_email', 'date', 'weekday', 'cursor'] as const;

/** A display name as first and last: "Ana López", or "López, Ana". */
export function splitName(full: string): { first: string; last: string } {
  const name = full.replace(/["']/g, '').replace(/\s+/g, ' ').trim();
  if (!name) return { first: '', last: '' };
  const comma = name.indexOf(',');
  if (comma > 0) return { first: name.slice(comma + 1).trim().split(' ')[0] ?? '', last: name.slice(0, comma).trim() };
  const words = name.split(' ');
  return { first: words[0], last: words.slice(1).join(' ') };
}

export interface VarContext {
  /** the first To recipient, if there is one */
  to: Address | null;
  /** who the message is from */
  me: Address | null;
  /** now, and the zone and language it is written in */
  now: number;
  tz: string;
  locale?: string;
}

function inZone(now: number, tz: string, locale: string | undefined, o: Intl.DateTimeFormatOptions): string {
  try { return new Intl.DateTimeFormat(locale, { ...o, timeZone: tz }).format(now); }
  catch { return new Intl.DateTimeFormat(undefined, { ...o, timeZone: 'UTC' }).format(now); }
}

/**
 * What each variable stands for here. A variable with no value (a recipient
 * with no name gives no {first_name}) is absent, so the expansion leaves it
 * as typed for the writer to see and fill rather than writing "Hi ,".
 */
export function snippetVars(c: VarContext): Record<string, string> {
  const v: Record<string, string> = {};
  const put = (k: string, s: string | undefined) => { if (s && s.trim()) v[k] = s.trim(); };
  if (c.to) {
    const { first, last } = splitName(c.to.name);
    put('first_name', first); put('last_name', last);
    put('name', c.to.name.replace(/"/g, ''));
    put('email', c.to.addr);
  }
  if (c.me) { put('my_name', c.me.name); put('my_email', c.me.addr); }
  put('date', inZone(c.now, c.tz, c.locale, { year: 'numeric', month: 'long', day: 'numeric' }));
  put('weekday', inZone(c.now, c.tz, c.locale, { weekday: 'long' }));
  return v;
}

/**
 * A snippet body with its variables filled in. `{cursor}` marks where the
 * caret goes (the first one; every one is removed). A variable this does not
 * know, or one with no value, stays exactly as typed. Names are matched
 * without regard to case. The values are text and are inserted as text.
 */
export function expandSnippet(body: string, vars: Record<string, string>): { text: string; cursor: number } {
  let cursor = -1;
  let out = '';
  let last = 0;
  const re = /\{([A-Za-z_]+)\}/g;
  for (let m = re.exec(body); m; m = re.exec(body)) {
    out += body.slice(last, m.index);
    last = m.index + m[0].length;
    const k = m[1].toLowerCase();
    if (k === 'cursor') { if (cursor < 0) cursor = out.length; continue; }
    out += Object.hasOwn(vars, k) ? vars[k] : m[0];
  }
  out += body.slice(last);
  return { text: out, cursor: cursor < 0 ? out.length : cursor };
}

/** The ';query' being typed at `caret`, if the caret is in one: the `;` must
 *  start a word (start of text or after white space) and the query has no
 *  white space. Returns where the `;` is and the query after it. */
export function snippetQueryAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const m = /(^|\s);([^\s;]{0,40})$/.exec(before);
  if (!m) return null;
  return { start: caret - m[2].length - 1, query: m[2] };
}

// ─────────────────────────────────────────────────────────── signatures

const sameAddr = (a: string | undefined, b: string): boolean => !!a && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The signature for a From address: one made for that address (its default
 * first), else one made for any address (its default first), else none.
 */
export function pickSignature(list: readonly Signature[], from: string): Signature | null {
  const mine = list.filter((s) => sameAddr(s.from, from));
  const any = list.filter((s) => !(s.from ?? '').trim());
  for (const group of [mine, any]) {
    const d = group.find((s) => s.default) ?? group[0];
    if (d) return d;
  }
  return null;
}

/** The signature as it is put in a message: after the usual "-- " line, so
 *  mail programs know where it starts. Empty for no signature. */
export function signatureBlock(sig: Signature | null): string {
  const body = sig ? sig.body.replace(/\r\n?/g, '\n').replace(/\s+$/, '') : '';
  return body ? `\n\n-- \n${body}` : '';
}

/** Where a signature goes: at the end of a new message, or above the quoted
 *  text of a reply or forward (the text is written above it). */
export type SignatureAt = 'end' | 'above-quote';

/**
 * Put `next` (a signatureBlock) in place of `prev` (the block this composer
 * put in before; '' for none). When `prev` is still there exactly as it was
 * put, it is replaced, so switching never leaves two. When it is not (the
 * writer edited or removed it), `next` is added where a signature goes.
 */
export function swapSignature(text: string, prev: string, next: string, at: SignatureAt): string {
  const i = findSignature(text, prev, at);
  if (i >= 0) return text.slice(0, i) + next + text.slice(i + prev.length);
  if (!next) return text;
  return at === 'end' ? text + next : next + text;
}

/**
 * Where the block `prev` still stands whole, or -1. Whole means nothing was
 * typed onto its end: at the end of a message only white space may follow it,
 * above a quote a line break must. Otherwise a signature the writer added to
 * ("Acme" made "Acme Inc") would be matched as a prefix and swapping would
 * leave their addition behind under the other signature.
 */
export function findSignature(text: string, prev: string, at: SignatureAt): number {
  if (!prev) return -1;
  if (at === 'end') {
    const i = text.lastIndexOf(prev);
    return i >= 0 && !text.slice(i + prev.length).trim() ? i : -1;
  }
  for (let i = text.indexOf(prev); i >= 0; i = text.indexOf(prev, i + 1)) {
    const after = text.charAt(i + prev.length);
    if (after === '' || after === '\n') return i;
  }
  return -1;
}

