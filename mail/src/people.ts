// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// People: everyone the stored mail names, worked out from the file alone.
//
// No lookup, no directory, no network: an address is known because a message
// in this file has it in From, To, Cc or Bcc. For each one the index keeps a
// display name, how often the viewer wrote to them and how often they wrote,
// when, and which messages name them. The composer's autocomplete and the
// person pane read it; nothing here is ever written to the document.
//
// TRUST. Every name here was typed by whoever sent the message, so:
//   - a name the viewer wrote themselves (in mail they sent) beats one a
//     sender gave themselves, which beats one a third party wrote in To or Cc;
//     within a kind, the most recent wins;
//   - names are cleaned of control and direction-override characters and cut
//     to a length, so they can be shown as text and put in a header as-is;
//   - Trash and Spam are left out: junk does not become someone you know.
//
// RANKING (autocomplete) is frecency weighted toward the people the viewer
// writes to: a message the viewer sent counts several times one received,
// and every message counts less as it ages (a 30-day half-life).
//
// SPEED. A message's people come from its header block only (mime.ts
// headerPeople), cached per message for as long as its source is the same
// string, so a rebuild after an edit re-reads nothing it has read before.
// `peopleOf` keeps one index per store revision.
//
// Pure: no DOM, so the rig runs it under node.

import type { Calendar, Folder, StoredMessage } from './model.ts';
import { headerPeople, type Address } from './mime.ts';
import { isApart, when, type Thread, type ThreadMessage } from './thread.ts';
import { expand, type CalEvent, type Occurrence } from './ical.ts';

export interface Person {
  /** lower case */
  addr: string;
  /** cleaned display name, '' when none was ever given */
  name: string;
  /** messages the viewer sent that name them in To, Cc or Bcc */
  sent: number;
  /** messages they sent */
  received: number;
  /** messages from someone else that name them beside the viewer */
  seen: number;
  /** the latest message either way (ms) */
  last: number;
  /** the latest message the viewer sent them (ms), 0 for none */
  lastSent: number;
  /** frecency: the autocomplete's order */
  score: number;
  /** ids of the messages that name them, in file order */
  msgs: string[];
}

export interface People {
  /** best first */
  list: Person[];
  by: Map<string, Person>;
  /** the viewer's own addresses (lower case) */
  me: Set<string>;
}

export interface MessagePeople { from: Address[]; to: Address[]; cc: Address[]; bcc: Address[] }

const DAY = 86_400_000;
const HALF_LIFE = 30 * DAY;
const W_SENT = 4, W_RECEIVED = 1, W_SEEN = 0.25;
export const NAME_MAX = 80;

// ───────────────────────────────────────────────────────────── names

/** C0/C1 controls, bidi embeddings, overrides and isolates, marks, BOM. */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

/** A display name made safe to show as text and to write back into a header. */
export function cleanName(name: string, addr = ''): string {
  let s = (typeof name === 'string' ? name : '').replace(UNSAFE, '').replace(/\s+/g, ' ').trim();
  // quotes left over from a sloppy header: "'Ana'"
  if (s.length > 1 && /^['"].*['"]$/.test(s)) s = s.slice(1, -1).trim();
  if (!s || s.toLowerCase() === addr) return '';
  const cps = Array.from(s);
  return cps.length > NAME_MAX ? `${cps.slice(0, NAME_MAX - 1).join('').trimEnd()}…` : s;
}

/** `Name <addr>` as it goes into a To or Cc field (parseAddressList reads it back). */
export function addressText(name: string, addr: string): string {
  if (!name) return addr;
  const needsQuote = /[",;:<>()@[\]\\.]/.test(name);
  return needsQuote ? `"${name.replace(/["\\]/g, '\\$&')}" <${addr}>` : `${name} <${addr}>`;
}

/** An address that goes back into a To line as itself: no separator, quote,
 *  bracket or control character, so `"a,b"@x` cannot come back as two people. */
const plausible = (addr: string): boolean =>
  addr.length <= 254 && /^[^\s@<>()[\]\\,;:"\u0000-\u001f\u007f]+@[^\s@<>()[\]\\,;:"\u0000-\u001f\u007f]+$/.test(addr);

// ──────────────────────────────────────────────────────── header cache

/** Per-message people, kept while the message's source is the same string. */
export class HeaderCache {
  #m = new Map<string, { raw: string; p: MessagePeople }>();
  get(m: StoredMessage): MessagePeople {
    const hit = this.#m.get(m.id);
    if (hit && hit.raw === m.raw) return hit.p;
    const p = headerPeople(m.raw);
    // a message with no From header still has the summary's
    if (!p.from.length && m.sum.from) p.from = [{ name: m.sum.fromName, addr: m.sum.from }];
    this.#m.set(m.id, { raw: m.raw, p });
    return p;
  }
  /** forget messages that are no longer in the file */
  keep(live: Set<string>): void { for (const id of Array.from(this.#m.keys())) if (!live.has(id)) this.#m.delete(id); }
  get size(): number { return this.#m.size; }
}

// ───────────────────────────────────────────────────────────── the index

/**
 * Who the viewer is: the addresses they gave, plus whoever wrote the mail in
 * Sent (it was sent from this mailbox).
 */
export function whoIsMe(folders: Folder[], given: Iterable<string>, cache: HeaderCache): Set<string> {
  const me = new Set<string>();
  for (const a of given) if (a) me.add(a.toLowerCase());
  for (const f of folders) {
    if (f.role !== 'sent') continue;
    for (const m of f.messages) for (const a of cache.get(m).from) if (a.addr) me.add(a.addr);
  }
  return me;
}

export function buildPeople(folders: Folder[], given: Iterable<string>, now: number, cache = new HeaderCache()): People {
  const me = whoIsMe(folders, given, cache);
  const by = new Map<string, Person & { rank: number; nameAt: number }>();
  const live = new Set<string>();
  const touch = (a: Address, at: number, rank: number, id: string) => {
    const addr = a.addr;
    if (!addr || me.has(addr) || !plausible(addr)) return null;
    let p = by.get(addr);
    if (!p) {
      p = { addr, name: '', sent: 0, received: 0, seen: 0, last: 0, lastSent: 0, score: 0, msgs: [], rank: 0, nameAt: -Infinity };
      by.set(addr, p);
    }
    if (p.msgs[p.msgs.length - 1] !== id) p.msgs.push(id);
    const name = cleanName(a.name, addr);
    if (name && (rank > p.rank || (rank === p.rank && at >= p.nameAt))) { p.name = name; p.rank = rank; p.nameAt = at; }
    if (at > p.last) p.last = at;
    return p;
  };
  for (const f of folders) {
    const apart = isApart(f);
    for (const m of f.messages) {
      live.add(m.id);
      if (apart || m.flags.draft) continue;
      const hp = cache.get(m);
      const at = when(m);
      const age = Math.max(0, now - at);
      const decay = Math.pow(0.5, age / HALF_LIFE);
      const mine = f.role === 'sent' || hp.from.some((a) => me.has(a.addr));
      if (mine) {
        for (const a of [...hp.to, ...hp.cc, ...hp.bcc]) {
          const p = touch(a, at, 3, m.id);
          if (!p) continue;
          p.sent++;
          p.score += W_SENT * decay;
          if (at > p.lastSent) p.lastSent = at;
        }
      } else {
        for (const a of hp.from) {
          const p = touch(a, at, 2, m.id);
          if (!p) continue;
          p.received++;
          p.score += W_RECEIVED * decay;
        }
        for (const a of [...hp.to, ...hp.cc]) {
          const p = touch(a, at, 1, m.id);
          if (!p) continue;
          p.seen++;
          p.score += W_SEEN * decay;
        }
      }
    }
  }
  cache.keep(live);
  const list: Person[] = [];
  for (const p of by.values()) {
    const { rank: _r, nameAt: _n, ...person } = p;
    void _r; void _n;
    list.push(person);
  }
  list.sort((a, b) => b.score - a.score || b.last - a.last || (a.addr < b.addr ? -1 : 1));
  const out = new Map<string, Person>();
  for (const p of list) out.set(p.addr, p);
  return { list, by: out, me };
}

/** One index per store revision (and per "who am I"), built when first asked. */
interface Revisioned { doc: { folders: Folder[] }; rev: number }
const memo = new WeakMap<object, { rev: number; key: string; people: People; cache: HeaderCache }>();
export function peopleOf(store: Revisioned, given: string[], now = Date.now()): People {
  const key = given.join('\n');
  let m = memo.get(store);
  if (m && m.rev === store.rev && m.key === key) return m.people;
  const cache = m?.cache ?? new HeaderCache();
  const people = buildPeople(store.doc.folders, given, now, cache);
  memo.set(store, m = { rev: store.rev, key, people, cache });
  return people;
}

// ─────────────────────────────────────────────────────────── autocomplete

export interface Suggestion {
  person: Person;
  /** where the query matched, [start, end) in the shown name or address, or null */
  nameAt: [number, number] | null;
  addrAt: [number, number] | null;
}

const isWordChar = (c: string): boolean => /[\p{L}\p{N}]/u.test(c);

/** The first place `q` starts a word in `s` (both lower case), else -1. */
function wordStart(s: string, q: string): number {
  for (let i = s.indexOf(q); i >= 0; i = s.indexOf(q, i + 1)) if (i === 0 || !isWordChar(s[i - 1])) return i;
  return -1;
}

/**
 * The people a typed fragment could mean, best first. A match at the start of
 * a word (of the name or the address) ranks above one inside a word; within
 * that, frecency. `exclude` holds addresses already in the field.
 */
export function suggest(people: People, typed: string, limit = 8, exclude: Set<string> = new Set()): Suggestion[] {
  const q = typed.replace(/^[\s"'<]+/, '').replace(/[\s>]+$/, '').toLowerCase();
  if (!q) return [];
  const tiers: Suggestion[][] = [[], []];
  for (const person of people.list) {
    if (exclude.has(person.addr)) continue;
    const nameL = person.name.toLowerCase();
    const n0 = nameL ? wordStart(nameL, q) : -1;
    const a0 = wordStart(person.addr, q);
    if (n0 >= 0 || a0 >= 0) {
      tiers[0].push({ person, nameAt: n0 >= 0 ? [n0, n0 + q.length] : null, addrAt: a0 >= 0 ? [a0, a0 + q.length] : null });
      continue;
    }
    const n1 = nameL ? nameL.indexOf(q) : -1;
    const a1 = person.addr.indexOf(q);
    if (n1 >= 0 || a1 >= 0) tiers[1].push({ person, nameAt: n1 >= 0 ? [n1, n1 + q.length] : null, addrAt: a1 >= 0 ? [a1, a1 + q.length] : null });
  }
  return [...tiers[0], ...tiers[1]].slice(0, limit);
}

// ─────────────────────────────────────────────────────────── the pane

/** Everyone a message names, viewer included. */
export function namesIn(hp: MessagePeople): Address[] { return [...hp.from, ...hp.to, ...hp.cc, ...hp.bcc]; }

/**
 * Whom a conversation is with, most relevant first: the latest sender who is
 * not the viewer, then everyone else it names. Drafts count only for whom
 * they are addressed to.
 */
export function participants(items: ThreadMessage[], people: People, cache: HeaderCache): string[] {
  const out: string[] = [];
  // Not only the indexed: a conversation in Trash or Spam, or a draft to
  // someone new, is still with someone (personIn gives them zero counts).
  const add = (a: string) => { if (a && !people.me.has(a) && plausible(a) && !out.includes(a)) out.push(a); };
  for (let i = items.length - 1; i >= 0; i--) {
    const m = items[i].msg;
    if (!m.flags.draft) for (const a of cache.get(m).from) add(a.addr);
  }
  for (let i = items.length - 1; i >= 0; i--) for (const a of namesIn(cache.get(items[i].msg))) add(a.addr);
  return out;
}

/**
 * The person `addr` as the pane shows them: from the index, or, for someone
 * only Trash, Spam or a draft names, the latest name this conversation gives
 * them and no counts.
 */
export function personIn(addr: string, items: ThreadMessage[], people: People, cache: HeaderCache): Person | null {
  const known = people.by.get(addr);
  if (known) return known;
  if (!addr || people.me.has(addr) || !plausible(addr)) return null;
  let name = '';
  const msgs: string[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const a = namesIn(cache.get(items[i].msg)).find((x) => x.addr === addr);
    if (!a) continue;
    msgs.unshift(items[i].msg.id);
    if (!name) name = cleanName(a.name, addr);
  }
  if (!msgs.length) return null;
  return { addr, name, sent: 0, received: 0, seen: 0, last: 0, lastSent: 0, score: 0, msgs };
}

/** Their conversations, newest first, without `except`. */
export function conversationsWith(person: Person, threadOf: Map<string, Thread>, except = '', limit = 8): Thread[] {
  const seen = new Set<string>();
  const out: Thread[] = [];
  for (const id of person.msgs) {
    const th = threadOf.get(id);
    if (!th || th.id === except || seen.has(th.id)) continue;
    seen.add(th.id);
    out.push(th);
  }
  out.sort((a, b) => b.latest - a.latest);
  return out.slice(0, limit);
}

/** The messages they sent that carry attachments, newest first. */
export function filesFrom(person: Person, folders: Folder[], cache: HeaderCache, limit = 8): StoredMessage[] {
  const ids = new Set(person.msgs);
  const out: StoredMessage[] = [];
  for (const f of folders) {
    if (isApart(f)) continue;
    for (const m of f.messages) {
      if (!ids.has(m.id) || m.sum.att <= 0) continue;
      if (cache.get(m).from.some((a) => a.addr === person.addr)) out.push(m);
    }
  }
  out.sort((a, b) => when(b) - when(a));
  return out.slice(0, limit);
}

export interface EventWith { ev: CalEvent; cal: Calendar; occ: Occurrence }

const takesPart = (ev: CalEvent, addr: string): boolean =>
  ev.organizer?.addr?.toLowerCase() === addr || !!ev.attendees?.some((a) => a.addr?.toLowerCase() === addr);

/**
 * The next event with them (organiser or attendee) that has not ended, and the
 * last one that has, within a year either way. A series counts by occurrence.
 */
export function eventsWith(calendars: Calendar[], addr: string, now: number, viewerTz: string): { next: EventWith | null; last: EventWith | null } {
  let next: EventWith | null = null, last: EventWith | null = null;
  const from = now - 366 * DAY, to = now + 366 * DAY;
  for (const cal of calendars) {
    for (const ev of cal.events) {
      if (!ev || !takesPart(ev, addr)) continue;
      for (const occ of expand(ev, from, to, viewerTz, 800)) {
        if (occ.end > now) { if (!next || occ.start < next.occ.start) next = { ev, cal, occ }; }
        else if (!last || occ.start > last.occ.start) last = { ev, cal, occ };
      }
    }
  }
  return { next, last };
}
