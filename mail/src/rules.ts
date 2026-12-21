// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The rules engine: which split of the inbox a message belongs in, whether
// it waits as a new sender, and what a rule files or labels on arrival.
//
// THE RULES LIVE IN THE FILE (`doc.rules`, model.ts), so they travel with the
// mailbox: a copy of the file sorts its mail the same way on any machine,
// with no server keeping them. A rule is `{ match, action }`:
//
//   match.from    an address (ana@example.org) or a domain (@example.org,
//                 which also covers its subdomains)
//   match.query   search words, read by search.ts: A RULE IS A QUERY, the same
//                 words the search box takes
//   action.split  people, news, receipts, or the id of one of `doc.splits`
//   action.screen in / out: the screening answer for the sender
//   action.label, action.folder: applied to mail as it arrives (import)
//
// A rule whose match holds a condition this build does not know is never
// applied: it may be narrower than what this build can read, and applying it
// more widely than its writer meant is worse than not applying it.
//
// PRECEDENCE, for each action on its own: a rule for the exact address beats
// one for a domain (the longer domain first), which beats a query; among
// equals, the later rule in the list wins (the newer decision).
//
// WITHOUT A RULE the built-in splits read the message: `receipts` for
// receipts and notifications (a sender like notifications@ or receipts@, a
// subject like "Your receipt"), `news` for newsletters (List-Id,
// List-Unsubscribe or a bulk Precedence header), then `receipts` again for
// other automatic mail (no-reply senders, Auto-Submitted), `people` for the rest.
// The headers are read from the stored source lazily, once per message, and
// kept in memory: nothing is added to the stored summary.
//
// SCREENING NEW SENDERS holds a conversation in the inbox when its latest
// message is from a first-time sender (a plain address; see thread()): no screen decision for the address or its domain,
// no mail from me to them, no mail of theirs in the file from before
// screening was turned on, and no message from me in the conversation.
// Screened-out mail is not moved: it stays where it is and leaves the inbox's
// view, so taking the decision back (undo, or Yes later) loses nothing.
//
// Pure: no DOM, so the rig runs it under node.

import type { Folder, Label, MailDoc, Rule, StoredMessage } from './model.ts';
import { BUILTIN_SPLITS } from './model.ts';
import { parseQuery, matches, type Query } from './search.ts';
import { isApart, type Thread } from './thread.ts';

export type SplitId = string;
export type Screen = 'in' | 'out';

const MATCH_KNOWN = new Set(['from', 'query']);

interface Live {
  rule: Rule;
  order: number;
  addr?: string;
  domain?: string;
  query?: Query;
}

/** The address part, lowercased and trimmed. */
export const norm = (a: string): string => a.trim().toLowerCase();
const domainOf = (addr: string): string => addr.slice(addr.lastIndexOf('@') + 1);

/** What `match.from` names: an address, a domain, or nothing usable. */
export function fromTarget(v: string): { addr?: string; domain?: string } {
  const s = norm(v);
  if (/^@[^@\s]+\.[^@\s]+$/.test(s)) return { domain: s.slice(1) };
  if (/^[^@\s]+@[^@\s]+$/.test(s)) return { addr: s };
  return {};
}

/** The rules this build can apply, in list order. */
export function liveRules(rules: readonly Rule[]): Live[] {
  const out: Live[] = [];
  rules.forEach((rule, order) => {
    const m = rule.match ?? {};
    const keys = Object.keys(m);
    if (!keys.length || keys.some((k) => !MATCH_KNOWN.has(k))) return;
    const live: Live = { rule, order };
    if (m.from !== undefined) {
      if (typeof m.from !== 'string') return;
      const t = fromTarget(m.from);
      if (!t.addr && !t.domain) return;
      Object.assign(live, t);
    }
    if (m.query !== undefined) {
      if (typeof m.query !== 'string') return;
      const q = parseQuery(m.query);
      if (!q.terms.length) return;
      live.query = q;
    }
    out.push(live);
  });
  return out;
}

/** How specific a rule is: address 3, domain 2 (+ length), query 1. */
function rank(l: Live): number {
  if (l.addr) return 3e6;
  if (l.domain) return 2e6 + l.domain.length * 1e3;
  return 1e6;
}

// ───────────────────────────────────────────────────── the built-in splits

const RECEIPT_LOCAL = /^(?:notifications?|notify|receipts?|billing|invoices?|orders?|alerts?|security|accounts?|mailer-daemon|postmaster|bounces?|shipping|payments?)(?:[+._-]|$)/;
const NOREPLY_LOCAL = /^(?:no[-_.]?reply|do[-_.]?not[-_.]?reply|noreply|donotreply|automated|auto)(?:[+._-]|$)/;
const RECEIPT_SUBJECT = /\b(?:receipt|invoice|your order|order (?:confirmation|confirmed|#|number)|payment (?:received|confirmation|confirmed)|has shipped|shipping confirmation|booking confirmation|password reset|verify your|sign-in|security alert)\b/i;

interface Heads { n: number; list: boolean; auto: boolean }
const heads = new Map<string, Heads>();
const HEAD_CAP = 64 * 1024;

/** What the header block says about how the message was sent. Read once per
 *  message (by id and source length) and kept in memory only. */
export function headerHints(m: StoredMessage): { list: boolean; auto: boolean } {
  const hit = heads.get(m.id);
  if (hit && hit.n === m.raw.length) return hit;
  const crlf = m.raw.indexOf('\r\n\r\n');
  const lf = m.raw.indexOf('\n\n');
  const end = crlf < 0 ? lf : lf < 0 ? crlf : Math.min(crlf, lf);
  const head = m.raw.slice(0, Math.min(end < 0 ? m.raw.length : end, HEAD_CAP));
  // one pass for the common case: none of these headers at all
  const any = /^(?:list-|precedence|auto-submitted)/im.test(head);
  const list = any && (/^(?:list-id|list-unsubscribe|list-post)[ \t]*:/im.test(head)
    || /^precedence[ \t]*:[ \t]*(?:bulk|list|junk)\b/im.test(head));
  const autoHdr = any ? /^auto-submitted[ \t]*:[ \t]*([^\r\n]*)/im.exec(head) : null;
  const auto = !!autoHdr && !/^no\b/i.test(autoHdr[1].trim());
  const out = { n: m.raw.length, list, auto };
  heads.set(m.id, out);
  if (heads.size > 50_000) heads.delete(heads.keys().next().value!);
  return out;
}

/** The built-in split for a message no rule places. */
export function builtinSplit(m: StoredMessage): SplitId {
  const from = norm(m.sum.from);
  const at = from.lastIndexOf('@');
  const local = at < 0 ? from : from.slice(0, at);
  if (RECEIPT_LOCAL.test(local) || RECEIPT_SUBJECT.test(m.sum.subject)) return 'receipts';
  const h = headerHints(m);
  if (h.list) return 'news';
  if (NOREPLY_LOCAL.test(local) || h.auto) return 'receipts';
  return 'people';
}

// ─────────────────────────────────────────────────────────────── a verdict

export interface Verdict {
  split: SplitId;
  /** the screen decision a rule made, if any */
  screen: Screen | null;
  labels: string[];
  folder?: string;
}

export interface ThreadVerdict {
  /** the sender the conversation is screened by ('' when there is none) */
  sender: string;
  fromName: string;
  split: SplitId;
  /** out: screened out. waiting: in New senders. null: in the inbox */
  screen: 'out' | 'waiting' | null;
}

export interface ClassifyContext {
  /** the viewer's own address, '' when unknown */
  me: string;
  /** IANA zone a rule's date words are read in */
  tz: string;
}

export interface Classifier {
  /** what the rules (and the built-in splits) say about one message */
  message(m: StoredMessage, folder: Folder): Verdict;
  /** the screen decision for an address, from address and domain rules */
  screenOf(addr: string): Screen | null;
  /** where a conversation shows in the inbox, judged by its latest message there */
  thread(th: Thread): ThreadVerdict;
  /** every split a rule may name: the built-in ones, then the file's */
  splits: SplitId[];
  /** is screening on? */
  screening: boolean;
  /** Everything outside a conversation that its verdict depends on: the
   *  rules, splits, labels, folders, screening (with who I wrote to and who
   *  was in before), my address and the zone. Two classifiers with the same
   *  rev give the same verdict for a conversation whose messages, folders,
   *  flags and labels are the same, so a caller may keep verdicts across them. */
  rev: string;
}

export function classifier(doc: MailDoc, cx: ClassifyContext): Classifier {
  const live = liveRules(doc.rules ?? []);
  const splits: SplitId[] = [...BUILTIN_SPLITS, ...(doc.splits ?? []).map((s) => s.id)];
  const splitSet = new Set(splits);
  const labels: Label[] = doc.labels;
  const labelIds = new Set(labels.map((l) => l.id));
  const folderIds = new Set(doc.folders.map((f) => f.id));
  const me = norm(cx.me);

  const screening = doc.screening?.on === true;
  const since = doc.screening?.since ?? 0;
  // who I have written to, and who was in the file before screening
  const wroteTo = new Set<string>();
  const earlier = new Set<string>();
  // only screening needs these; a file with it off skips the walk
  if (screening) for (const f of doc.folders) {
    const sentBox = f.role === 'sent';
    for (const m of f.messages) {
      if (m.flags.draft) continue;
      const from = norm(m.sum.from);
      if (sentBox || (me && from === me)) for (const a of m.sum.to) wroteTo.add(norm(a));
      if (!isApart(f) && (m.added || 0) < since && from) earlier.add(from);
    }
  }

  const byAddrScreen = (addr: string): { screen: Screen; at: number } | null => {
    let best: { screen: Screen; at: number } | null = null;
    const dom = domainOf(addr);
    for (const l of live) {
      const s = l.rule.action.screen;
      if (s !== 'in' && s !== 'out') continue;
      if (l.query) continue;          // screen decisions by sender only here
      const ok = l.addr ? l.addr === addr : !!l.domain && (dom === l.domain || dom.endsWith(`.${l.domain}`));
      if (!ok) continue;
      const at = rank(l) + l.order;
      if (!best || at >= best.at) best = { screen: s, at };
    }
    return best;
  };

  function message(m: StoredMessage, folder: Folder): Verdict {
    const addr = norm(m.sum.from);
    const dom = domainOf(addr);
    let split: { v: string; at: number } | null = null;
    let screen: { v: Screen; at: number } | null = null;
    let fold: { v: string; at: number } | null = null;
    const lab: string[] = [];
    for (const l of live) {
      if (l.addr && l.addr !== addr) continue;
      if (l.domain && !(dom === l.domain || dom.endsWith(`.${l.domain}`))) continue;
      if (l.query && !matches(l.query, m, { folder, labels, tz: cx.tz })) continue;
      const at = rank(l) + l.order;
      const a = l.rule.action;
      if (typeof a.split === 'string' && splitSet.has(a.split) && (!split || at >= split.at)) split = { v: a.split, at };
      if ((a.screen === 'in' || a.screen === 'out') && (!screen || at >= screen.at)) screen = { v: a.screen, at };
      if (typeof a.folder === 'string' && folderIds.has(a.folder) && (!fold || at >= fold.at)) fold = { v: a.folder, at };
      if (typeof a.label === 'string' && labelIds.has(a.label) && !lab.includes(a.label)) lab.push(a.label);
    }
    const v: Verdict = { split: split?.v ?? builtinSplit(m), screen: screen?.v ?? null, labels: lab };
    if (fold) v.folder = fold.v;
    return v;
  }

  function thread(th: Thread): ThreadVerdict {
    let latest: { msg: StoredMessage; folder: Folder } | null = null;
    let mine = false;
    for (const it of th.items) {
      if (it.msg.flags.draft) continue;
      const from = norm(it.msg.sum.from);
      if (it.folder.role === 'sent' || (me && from === me)) { mine = true; continue; }
      if (it.folder.role === 'inbox') latest = it;
    }
    if (!latest) return { sender: '', fromName: '', split: 'people', screen: null };
    const v = message(latest.msg, latest.folder);
    // only a plain address is a sender a decision can name: a From of "@x.org"
    // would make a Yes or a No a rule for the whole domain, and one of "foo"
    // a rule nothing matches (a card that never leaves). Such mail has no
    // sender to sort by: rules still place it, screening does not hold it.
    const sender = fromTarget(latest.msg.sum.from).addr ?? '';
    let screen: ThreadVerdict['screen'] = null;
    if (v.screen === 'out') screen = 'out';
    else if (!v.screen && screening && sender && sender !== me && !mine && !wroteTo.has(sender) && !earlier.has(sender)) screen = 'waiting';
    return { sender, fromName: latest.msg.sum.fromName, split: v.split, screen };
  }

  const rev = JSON.stringify([
    doc.rules ?? [], doc.splits ?? [], labels.map((l) => [l.id, l.name]),
    doc.folders.map((f) => [f.id, f.role, f.name]), screening, since, me, cx.tz,
    screening ? [...wroteTo].sort() : [], screening ? [...earlier].sort() : [],
  ]);

  return {
    message, thread, splits, screening, rev,
    screenOf(addr) { return byAddrScreen(norm(addr))?.screen ?? null; },
  };
}

// ───────────────────────────────────────────────────── changing the rules

/** The rule that is exactly "mail from this address", if the file has one. */
export function senderRule(rules: readonly Rule[], addr: string): Rule | undefined {
  const a = norm(addr);
  for (let i = rules.length - 1; i >= 0; i--) {
    const r = rules[i];
    const keys = Object.keys(r.match ?? {});
    if (keys.length === 1 && keys[0] === 'from' && typeof r.match.from === 'string' && norm(r.match.from) === a) return r;
  }
  return undefined;
}

/**
 * Set actions on the sender's own rule, making it when there is none. Call
 * inside a store commit: one decision, one undo step. Returns the rule, or
 * null, changing nothing, when `addr` is not a plain address (an "@domain"
 * would turn one sender's decision into one for a whole domain).
 */
export function setSenderAction(doc: MailDoc, addr: string, action: Partial<Rule['action']>, newId: () => string): Rule | null {
  if (!fromTarget(addr).addr) return null;
  let r = senderRule(doc.rules, addr);
  if (!r) {
    let id = newId();
    while (doc.rules.some((x) => x.id === id)) id = newId();
    r = { id, match: { from: norm(addr) }, action: {} };
    doc.rules.push(r);
  }
  for (const [k, v] of Object.entries(action)) {
    if (v === undefined) delete r.action[k]; else r.action[k] = v;
  }
  return r;
}

/** The query rule that defines a split the person made, if any. */
export function splitQueryRule(rules: readonly Rule[], splitId: string): Rule | undefined {
  return rules.find((r) => {
    const keys = Object.keys(r.match ?? {});
    return keys.length === 1 && keys[0] === 'query' && r.action.split === splitId;
  });
}

/** Remove a split and every rule action that points at it (a rule left with
 *  no action is removed). Call inside a store commit. */
export function deleteSplit(doc: MailDoc, splitId: string): void {
  doc.splits = (doc.splits ?? []).filter((s) => s.id !== splitId);
  doc.rules = doc.rules.filter((r) => {
    if (r.action.split !== splitId) return true;
    delete r.action.split;
    return Object.keys(r.action).length > 0;
  });
}
