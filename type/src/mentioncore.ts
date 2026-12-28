// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// @mentions and comment assignment — the pure half (mentions.ts is the UI).
//
// THERE ARE NO ACCOUNTS. A name here is what somebody calls themselves
// (localStorage 'bento-author', the same self-asserted byline comments and
// tracked changes already carry). So "@Dana" means "whoever calls themselves
// Dana", and "assigned to me" means "assigned to the name I typed". The UI says
// so; signatures (canon.ts) remain the only thing in a document that proves who.
//
// A MENTION IS TEXT, NOT MARKUP. A message stores "please check @Dana Lee" as
// plain characters, exactly as before this feature existed — no ids, no spans,
// no format change. The chip is drawn at RENDER time by matching the text
// against the names this document knows. That keeps the stored message honest
// (it says what was typed), keeps old builds reading it as ordinary text, and
// means a name nobody uses any more simply stops being a chip.
//
// Everything here is plain string work — no RegExp built from a name — because
// names come from the document and from peers, and both are untrusted.

import type { TypeDoc } from './model.ts';
import { cleanAssignee, assigneeName, readThreadsRaw, type CommentThread } from './comments.ts';

/** More names than this and the picker is not a picker any more. */
export const MAX_NAMES = 200;
/** How many suggestions the @-popover shows. */
export const MAX_SUGGESTIONS = 8;

/** A name, cleaned the way an assignee is: one line, trimmed, capped. */
export const cleanName = cleanAssignee;

/** Case- and normalization-insensitive name equality. */
export function sameName(a: string, b: string): boolean {
  return a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();
}

/**
 * Everyone this document knows by name: comment authors, tracked-change
 * authors, and whatever the caller adds (the viewer, live collaborators).
 * Deduplicated case-insensitively (the first spelling wins), capped, sorted.
 */
export function knownNames(doc: TypeDoc, extra: readonly unknown[] = []): string[] {
  const seen = new Map<string, string>();
  const add = (v: unknown) => {
    if (seen.size >= MAX_NAMES) return;
    const n = cleanName(v);
    if (!n || n === 'Anonymous') return;
    const k = n.toLowerCase();
    if (!seen.has(k)) seen.set(k, n);
  };
  for (const x of extra) add(x);
  for (const th of readThreadsRaw(doc)) {
    for (const m of th.messages) add(m.author);
    add(assigneeName(th));
  }
  for (const b of doc.body) for (const m of b.marks ?? []) if (m.t === 'ins' || m.t === 'del') add(m.by);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

// A letter, digit or mark — what a name or a word is made of.
const WORD = /[\p{L}\p{N}\p{M}]/u;
// What may sit right before an '@' that is an e-mail address, not a mention.
const EMAIL_LOCAL = /[\p{L}\p{N}\p{M}._%+\-]/u;

const isWord = (ch: string | undefined) => !!ch && WORD.test(ch);

export interface Mention { from: number; to: number; name: string }

/**
 * Every "@Name" in `text` that names someone in `names`, longest name first so
 * "@Dana Lee" is not read as "@Dana". `from` is the '@'. Not a mention:
 *  · an '@' preceded by an address character (dana@example.com)
 *  · a name that runs on into more letters ("@Danaher" is not "@Dana")
 * Linear in text × names, no RegExp built from untrusted input.
 */
export function findMentions(text: string, names: readonly string[]): Mention[] {
  const out: Mention[] = [];
  if (!text.includes('@') || !names.length) return out;
  const sorted = [...names].sort((a, b) => b.length - a.length);
  const lower = sorted.map(n => n.toLowerCase());
  for (let i = text.indexOf('@'); i >= 0; i = text.indexOf('@', i + 1)) {
    if (i > 0 && EMAIL_LOCAL.test(text[i - 1])) continue;
    for (let k = 0; k < sorted.length; k++) {
      const n = sorted[k];
      const slice = text.slice(i + 1, i + 1 + n.length);
      if (slice.length !== n.length || slice.toLowerCase() !== lower[k]) continue;
      if (isWord(text[i + 1 + n.length])) continue;
      out.push({ from: i, to: i + 1 + n.length, name: n });
      i += n.length;           // no mention starts inside this one
      break;
    }
  }
  return out;
}

/** Does `text` mention `me`? */
export const mentions = (text: string, me: string): boolean =>
  !!me && findMentions(text, [me]).length > 0;

/**
 * The mention being typed: an '@' at the start or after a non-address
 * character, followed by up to 40 characters with no line break and no second
 * '@'. Returns where the '@' is and the query after it, or null.
 */
export function mentionQuery(before: string): { start: number; query: string } | null {
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  if (at > 0 && EMAIL_LOCAL.test(before[at - 1])) return null;
  const query = before.slice(at + 1);
  if (query.length > 40 || /[\n\r@]/.test(query)) return null;
  // A space right after '@' is not a name, and one at the END is a name
  // already finished ("@Eve ") — reopening the list there is the popover
  // chasing a mention the person has moved on from.
  if (query.startsWith(' ') || /\s$/.test(query)) return null;
  return { start: at, query };
}

/** Names whose start, or the start of any word in them, matches `query`. */
export function suggest(names: readonly string[], query: string, max = MAX_SUGGESTIONS): string[] {
  const q = query.normalize('NFC').toLowerCase().trim();
  if (!q) return names.slice(0, max);
  const first: string[] = [], later: string[] = [];
  for (const n of names) {
    const l = n.toLowerCase();
    if (l.startsWith(q)) first.push(n);
    else if (l.split(/\s+/).some(w => w.startsWith(q))) later.push(n);
  }
  return [...first, ...later].slice(0, max);
}

/** The panel's filters. View state: never in the document. */
export type CommentFilter = 'all' | 'open' | 'resolved' | 'mine' | 'mentions';
export const FILTERS: readonly CommentFilter[] = ['all', 'open', 'resolved', 'mine', 'mentions'];

/** Does a thread pass a filter, for the viewer calling themselves `me`? */
export function passes(th: CommentThread, f: CommentFilter, me: string): boolean {
  switch (f) {
    case 'open': return !th.resolved;
    case 'resolved': return !!th.resolved;
    case 'mine': { const a = assigneeName(th); return !!me && !!a && sameName(a, me); }
    case 'mentions': return !!me && th.messages.some(m => mentions(m.text, me));
    default: return true;
  }
}
