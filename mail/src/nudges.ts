// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Follow-up nudges: conversations waiting on someone, worked out locally from
// the file. No model, no server, nothing guessed that cannot be explained in
// one sentence.
//
//   WAITING ON THEM ('sent'): the conversation's newest message is one I sent
//   (filed in Sent, or from one of my addresses), not a draft, to someone
//   other than me who is not an automated address, in a conversation with no
//   list or machine mail in it (a post to a mailing list waits on no one), at
//   least `sentDays` calendar days ago. Nothing anyone else wrote is newer, by
//   construction.
//
//   WAITING ON ME ('received'): the newest message is from a person (no
//   List-Id, List-Unsubscribe, Auto-Submitted, Precedence bulk/list/junk, and
//   not a noreply-style address), it names me in To (not only Cc, Bcc or a
//   list), it is still in the Inbox, I have not answered it (no later message
//   from me, no Answered flag), it asks something (a question mark, or one of
//   a few request phrases in the snippet), and it is at least `replyDays`
//   calendar days old.
//
// Both stop after `maxDays`: an imported archive of years of mail would
// otherwise nudge about everything anyone ever left unanswered.
//
// Days are CALENDAR days in the viewer's zone: a message sent at 23:50 is one
// day old ten minutes later, as a person counts.
//
// A dismissal is kept in the file, per conversation, under the conversation's
// root Message-ID (the first entry of the oldest message's References, else
// its own Message-ID), so it holds whichever message of the thread the file
// happens to have first. `doc.nudges = { dismissed: [key, ...] }`; model.ts
// repairs it.
//
// Pure: no DOM, so the rig runs it under node. Never reads a body.

import type { StoredMessage, MailDoc } from './model.ts';
import { isApart, when, type Thread, type ThreadIndex, type ThreadMessage } from './thread.ts';

export type NudgeKind = 'sent' | 'received';

export interface Nudge {
  thread: Thread;
  kind: NudgeKind;
  /** the conversation key a dismissal is stored under */
  key: string;
  /** whole calendar days since the newest message, in the viewer's zone */
  days: number;
}

export interface NudgeOptions {
  now: number;
  /** IANA zone the days are counted in */
  tz: string;
  /** my addresses, lower case */
  me: Set<string>;
  /** conversation keys the person dismissed */
  dismissed: Set<string>;
  /** default 3 */
  sentDays?: number;
  /** default 5 */
  replyDays?: number;
  /** default 30: older than this is not nudged */
  maxDays?: number;
}

export const SENT_DAYS = 3;
export const REPLY_DAYS = 5;
export const MAX_DAYS = 30;

// ─────────────────────────────────────────────────────────────── days

const dayFmt = new Map<string, Intl.DateTimeFormat>();
function dayNumber(ms: number, tz: string): number {
  let f = dayFmt.get(tz);
  if (!f) {
    try { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric' }); }
    catch { f = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' }); }
    dayFmt.set(tz, f);
  }
  let y = 1970, m = 1, d = 1;
  for (const p of f.formatToParts(ms)) {
    if (p.type === 'year') y = +p.value;
    else if (p.type === 'month') m = +p.value;
    else if (p.type === 'day') d = +p.value;
  }
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Whole calendar days from `then` to `now` in `tz` (0 on the same day). */
export function calendarDays(then: number, now: number, tz: string): number {
  return dayNumber(now, tz) - dayNumber(then, tz);
}

// ─────────────────────────────────────────────────── who is automated

/** Local parts that never read a reply. */
const ROBOT = /^(?:no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer[-_.]?daemon|postmaster|notifications?|bounces?|auto[-_.]?(?:confirm|reply|mailer)?)(?:[-+_.].*)?$/i;

/** A noreply-style address: mail to it is never read, mail from it wants no answer. */
export function robotAddress(addr: string): boolean {
  const at = addr.lastIndexOf('@');
  return ROBOT.test(at < 0 ? addr : addr.slice(0, at));
}

/** The top header block, unfolded, names lower-cased. Reads at most 64 KB. */
function headerFacts(raw: string): Map<string, string> {
  const out = new Map<string, string>();
  const end = Math.min(raw.length, 65_536);
  let name = '';
  let pos = 0;
  while (pos < end) {
    let eol = raw.indexOf('\n', pos);
    if (eol < 0 || eol > end) eol = end;
    let le = eol;
    if (le > pos && raw.charCodeAt(le - 1) === 13) le--;
    if (le === pos) break;                               // the blank line: the body starts
    const c = raw.charCodeAt(pos);
    if ((c === 32 || c === 9) && name) out.set(name, `${out.get(name)} ${raw.slice(pos, le).trim()}`);
    else {
      const colon = raw.indexOf(':', pos);
      if (colon > pos && colon < le) {
        name = raw.slice(pos, colon).trim().toLowerCase();
        if (!out.has(name)) out.set(name, raw.slice(colon + 1, le).trim());
        else name = '';                                 // first occurrence wins
      } else name = '';
    }
    pos = eol + 1;
  }
  return out;
}

/**
 * True when the message came from a machine or a list: List-Id,
 * List-Unsubscribe, Auto-Submitted other than "no", Precedence bulk, list or
 * junk, or a noreply-style From.
 */
export function automated(m: StoredMessage): boolean {
  if (robotAddress(m.sum.from)) return true;
  const h = headerFacts(m.raw);
  if (h.has('list-id') || h.has('list-unsubscribe')) return true;
  const auto = (h.get('auto-submitted') ?? '').toLowerCase();
  if (auto && !auto.startsWith('no')) return true;
  if (/^(?:bulk|list|junk)\b/i.test(h.get('precedence') ?? '')) return true;
  return false;
}

/** A question, or one of a few plain requests: what makes a message one that waits on an answer. */
const REQUEST = /\?|\b(?:can|could|would|will) you\b|\bplease\b|\blet me know\b|\bget back to me\b|\bany (?:thoughts|update|news)\b/i;
export const asks = (text: string): boolean => REQUEST.test(text);

// ─────────────────────────────────────────────────────── the key

/** The conversation's key: its root Message-ID, else the oldest message's own. */
export function conversationKey(th: Thread): string {
  const first = th.items[0].msg;
  return first.sum.refs[0] || first.sum.msgid || `s:${first.id}`;
}

/** The dismissed keys the document holds (doc.nudges, repaired by model.ts). */
export function dismissedKeys(doc: MailDoc): Set<string> {
  const n = doc.nudges as { dismissed?: unknown } | undefined;
  return new Set(Array.isArray(n?.dismissed) ? n.dismissed.filter((k): k is string => typeof k === 'string') : []);
}

/** Add `key` to the document's dismissals, keeping any field a newer build put beside them. */
export function addDismissal(doc: MailDoc, key: string): void {
  const n = (doc.nudges && typeof doc.nudges === 'object' && !Array.isArray(doc.nudges) ? doc.nudges : {}) as Record<string, unknown>;
  const list = Array.isArray(n.dismissed) ? (n.dismissed as unknown[]).filter((k): k is string => typeof k === 'string') : [];
  if (!list.includes(key)) list.push(key);
  doc.nudges = { ...n, dismissed: list };
}

// ──────────────────────────────────────────────────────── the rules

const isMine = (it: ThreadMessage, me: Set<string>): boolean =>
  it.folder.role === 'sent' || me.has(it.msg.sum.from.toLowerCase());

/**
 * Every conversation waiting on someone, newest first. `automatedOf` lets a
 * caller cache the header check per message; it defaults to `automated`.
 */
export function findNudges(index: ThreadIndex, o: NudgeOptions, automatedOf: (m: StoredMessage) => boolean = automated): Nudge[] {
  const sentDays = o.sentDays ?? SENT_DAYS;
  const replyDays = o.replyDays ?? REPLY_DAYS;
  const maxDays = o.maxDays ?? MAX_DAYS;
  const oldest = o.now - (maxDays + 2) * 86_400_000;     // a cheap bound before any zone arithmetic
  const out: Nudge[] = [];
  for (const th of index.threads) {
    if (th.latest < oldest) break;                       // newest first: the rest are older still
    // The conversation as it stands: no drafts, nothing in Trash or Spam.
    let last: ThreadMessage | null = null;
    for (let i = th.items.length - 1; i >= 0; i--) {
      const it = th.items[i];
      if (it.msg.flags.draft || isApart(it.folder)) continue;
      last = it;
      break;
    }
    if (!last) continue;
    const at = when(last.msg);
    if (!(at > 0) || at > o.now) continue;
    const days = calendarDays(at, o.now, o.tz);
    if (days > maxDays) continue;
    const m = last.msg;
    if (isMine(last, o.me)) {
      if (days < sentDays) continue;
      // to a person: someone other than me, not a noreply address
      const to = m.sum.to.filter((a) => a && !o.me.has(a.toLowerCase()));
      if (!to.length || to.every(robotAddress)) continue;
      const key = conversationKey(th);
      if (o.dismissed.has(key)) continue;
      // a reply to a list, or to a machine, is not waiting on a person
      if (th.items.some((it) => !it.msg.flags.draft && automatedOf(it.msg))) continue;
      out.push({ thread: th, kind: 'sent', key, days });
    } else {
      if (days < replyDays) continue;
      if (last.folder.role !== 'inbox' || m.flags.answered) continue;
      if (!o.me.size || !m.sum.to.some((a) => o.me.has(a.toLowerCase()))) continue;
      if (!asks(`${m.sum.subject}\n${m.sum.snippet}`)) continue;
      const key = conversationKey(th);
      if (o.dismissed.has(key)) continue;
      if (automatedOf(m)) continue;
      out.push({ thread: th, kind: 'received', key, days });
    }
  }
  return out;
}

/** My addresses: the one I write as, and every sender of mail filed in Sent. */
export function myAddresses(doc: MailDoc, writeAs: string): Set<string> {
  const me = new Set<string>();
  if (writeAs) me.add(writeAs.toLowerCase());
  for (const f of doc.folders) {
    if (f.role !== 'sent') continue;
    for (const m of f.messages) if (m.sum.from) me.add(m.sum.from.toLowerCase());
  }
  return me;
}
