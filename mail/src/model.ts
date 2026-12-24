// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The `bento/mail` document model, format v1. This is the format.
//
// One file holds a mailbox: the messages themselves (their RFC 5322 source,
// untouched), the folders and labels that organise them, and the calendars
// beside them. Accounts are DESCRIPTORS of where mail comes from, never the
// means of getting it: a token or a password does not ride in a file that is
// copied, attached and backed up like any other document.
//
// Pure data and pure functions: no DOM, so the rig runs it under node.

import type { CalEvent, Attendee } from './ical.ts';
import { urlHoldsSecret } from './grants.ts';

export const FORMAT = 'bento/mail';
export const VERSION = 1;

/**
 * Where mail comes from. DESCRIPTORS ONLY: parseDoc keeps exactly these keys
 * and drops every other one on an account, whatever it is called, because a
 * credential must never ride in a file.
 */
export interface Account {
  id: string;
  kind: 'local' | 'jmap' | 'graph' | 'gmail' | 'imap';
  name: string;
  address?: string;
  session?: string;
  color?: string;
}

export interface MessageSummary {
  from: string;
  fromName: string;
  to: string[];
  subject: string;
  date: number;
  snippet: string;
  msgid: string;
  refs: string[];
  att: number;
  cal: boolean;
  /** Gmail's thread id (decimal digits), recorded by a Google Takeout import
   *  (takeout.ts) so its conversations come out as Gmail had them. Additive:
   *  absent on every other message. */
  gthr?: string;
}

export interface MessageFlags { seen?: boolean; star?: boolean; answered?: boolean; draft?: boolean }

/** A time a person picked (snooze.ts): wall time 'YYYY-MM-DDTHH:MM' and the
 *  IANA zone it was picked in, never an instant; `set` is the instant it was set. */
export interface PickedTime { wall: string; tz: string; set: number }
/** Why a conversation came back by itself ('snooze', 'remind'; a newer build
 *  may write another word), and when. */
export interface CameBack { why: string; at: number }

/** `raw` is the RFC 5322 source as a binary string (char codes 0..255). */
export interface StoredMessage {
  id: string;
  raw: string;
  sum: MessageSummary;
  flags: MessageFlags;
  labels: string[];
  added: number;
  /** out of the inbox until then (snooze.ts) */
  snooze?: PickedTime;
  /** back in the inbox then, unless someone else has written since `set` */
  remind?: PickedTime;
  /** in the Reply later list, since `set` */
  later?: { set: number };
  /** came back by itself; the inbox says why */
  back?: CameBack;
}

export type FolderRole = 'inbox' | 'archive' | 'sent' | 'drafts' | 'trash' | 'spam';

export interface Folder { id: string; name: string; role?: FolderRole; messages: StoredMessage[] }

export interface Label { id: string; name: string; color?: string }

/** An event as the file holds it: the calendar engine's own type (wall time
 *  plus an IANA zone, never an instant). Validated on load by readEvent. */
export type StoredEvent = CalEvent;

export interface Calendar { id: string; name: string; color: string; tz: string; events: StoredEvent[] }

/**
 * A rule: when a message matches, what happens to it. "A rule is a query":
 * `match.query` is search words (search.ts); `match.from` is an address or
 * `@domain` (that domain and its subdomains). A rule whose match holds a
 * condition this build does not know is kept and NEVER applied: it may be
 * narrower than what this build can read. Unknown fields ride along.
 * The engine is rules.ts.
 */
export interface RuleMatch { from?: string; query?: string; [k: string]: unknown }
export interface RuleAction {
  /** a split id: a built-in one (people, news, receipts) or one of `splits[]` */
  split?: string;
  label?: string;
  folder?: string;
  /** the screening answer for this sender */
  screen?: 'in' | 'out';
  [k: string]: unknown;
}
export interface Rule { id: string; match: RuleMatch; action: RuleAction; [k: string]: unknown }

/** A split of the inbox the person made. The built-in ones (BUILTIN_SPLITS) are not stored. */
export interface Split { id: string; name: string; [k: string]: unknown }

/** Screening new senders, a mailbox behaviour. Off unless the file says on. Mail that
 *  entered the file before `since` (ms) is from senders already let in. */
export interface ScreeningPref { on: boolean; since: number; [k: string]: unknown }

/** Split ids the app owns; a stored split may not take one. The ids are
 *  neutral; the names shown live in i18n (screener.ts). */
export const BUILTIN_SPLITS = ['people', 'news', 'receipts'] as const;

/**
 * What a person added to a conversation (annotations.ts): a private note, a
 * subject of their own, the conversations they joined to it by hand. Keyed by
 * a Message-ID (or `id:` and a stored id), never by a computed thread id.
 * Unknown fields ride along.
 */
export interface ThreadNote {
  key: string;
  note?: string;
  subject?: string;
  /** keys of conversations joined to this one */
  merge?: string[];
  [k: string]: unknown;
}
/** A saved search, shown as a smart folder (saved-search.ts). `query` is the
 *  search text exactly as typed. Unknown fields ride along. */
export interface SavedView { id: string; name: string; query: string; [k: string]: unknown }

/**
 * A snippet (Superhuman's word; Gmail says template): text inserted into a
 * message by typing `;` and its name or shortcut in the composer. The body is
 * plain text with variables (`{first_name}`, `{date}`, `{cursor}`; snippets.ts).
 * `subject`, `to` and `cc` fill the composer's fields when those are empty.
 */
export interface Template {
  id: string;
  name: string;
  shortcut?: string;
  subject?: string;
  body: string;
  to?: string;
  cc?: string;
  [k: string]: unknown;
}

/**
 * A signature, put below what you write. `from` is the address it belongs to
 * (absent: any address); `default` marks the one chosen for that address.
 */
export interface Signature {
  id: string;
  name: string;
  body: string;
  from?: string;
  default?: boolean;
  [k: string]: unknown;
}

/** A weekday key of working hours; the index in WEEKDAYS is the JS weekday (0 = Sunday). */
export type Weekday = 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat';
export const WEEKDAYS: readonly Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/**
 * The mailbox owner's working hours: wall-clock ranges per weekday, read in
 * `tz` ('' = whatever zone the viewer reads in). They describe the OWNER, not
 * a viewer, so they ride in the file (top level, optional: absent means "not
 * set"). Ranges are 'HH:MM' pairs, start before end, '24:00' allowed as an
 * end; a day that is absent or empty is not a working day.
 */
export interface WorkHours {
  tz: string;
  days: Partial<Record<Weekday, Array<[string, string]>>>;
  [k: string]: unknown;
}

/** A muted conversation, by its key: the root Message-ID (mute.ts). New mail
 *  that joins it by reference stays out of the inbox. */
export interface Mute { key: string; subject?: string; at?: number; [k: string]: unknown }

/** A blocked sender: the address only, lower case, never a display name.
 *  Their mail goes to Spam (mute.ts). */
export interface Block { address: string; at?: number; [k: string]: unknown }

export interface NudgeState { dismissed: string[]; [k: string]: unknown }

export interface MailDoc {
  format: typeof FORMAT;
  version: number;
  docId: string;
  title: string;
  created: string;
  modified: string;
  accounts: Account[];
  folders: Folder[];
  labels: Label[];
  calendars: Calendar[];
  rules: Rule[];
  /** optional: absent in files written before splits existed */
  splits?: Split[];
  /** optional: absent means screening is off */
  screening?: ScreeningPref;
  templates: Template[];
  signatures: Signature[];
  /** per-conversation annotations (annotations.ts); absent until the first one */
  threads?: ThreadNote[];
  /** saved searches. OPTIONAL: absent in a file that never saved one, and
   *  left absent on load (an older file is not damaged for lacking it) */
  views?: SavedView[];
  /** muted conversations (absent in files from before it: read as empty) */
  mutes: Mute[];
  /** blocked senders (absent in files from before it: read as empty) */
  blocks: Block[];
  /** follow-up nudges the person dismissed, by conversation key (nudges.ts).
   *  Absent until the first dismissal. */
  nudges?: NudgeState;
  /** optional; see WorkHours */
  workHours?: WorkHours;
  [k: string]: unknown;
}

export type ParseResult =
  | { ok: true; doc: MailDoc; repaired: string[] }
  | { ok: false; err: 'empty' | 'json' | 'shape' | 'format' | 'version'; detail: string };

// ─────────────────────────────────────────────────────────────── constants

const ACCOUNT_KINDS = ['local', 'jmap', 'graph', 'gmail', 'imap'] as const;
const ROLES = ['inbox', 'archive', 'sent', 'drafts', 'trash', 'spam'] as const;
const FLAGS = ['seen', 'star', 'answered', 'draft'] as const;
const ROLE_NAME: Record<FolderRole, string> = {
  inbox: 'Inbox', archive: 'Archive', sent: 'Sent', drafts: 'Drafts', trash: 'Trash', spam: 'Spam',
};
export const LOCAL_ACCOUNT_ID = 'a-local';
export const DEFAULT_CALENDAR_COLOR = '#3B82F6';

/** A colour a view may interpolate into a style: hex only, so a file cannot
 *  carry anything else into CSS through a colour field. */
const HEX = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
/** A binary string: every char code 0..255. */
const NOT_BINARY = /[^\u0000-ÿ]/;
/** A Gmail thread id as a Takeout export writes it. */
const GTHR = /^\d{1,20}$/;

/**
 * Keys never copied from a parsed file onto an object of ours. JSON.parse makes
 * `__proto__` an ordinary OWN property, and assigning it onto another object
 * (`out[k] = v`) would set that object's prototype instead.
 */
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

// ───────────────────────────────────────────────────────────────── helpers

export function uid(prefix = 'm'): string {
  const r = globalThis.crypto?.randomUUID?.();
  return r ? `${prefix}-${r.slice(0, 8)}` : `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

const newDocId = (): string => globalThis.crypto?.randomUUID?.() ?? uid('doc');

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isId = (v: unknown): v is string => typeof v === 'string' && v !== '';

/** FNV-1a, 32 bit, base 36: a short deterministic tag for derived ids. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

/** Repair notes: the list every repair is reported in, and the dropped-key count. */
interface Notes { repaired: string[]; forbidden: number }

/**
 * A deep copy of preserved (unknown) data, without the forbidden keys at any
 * depth. Everything parseDoc keeps that it does not understand goes through
 * here, so nothing it returns can carry a prototype-setting key.
 */
function clean(v: unknown, n: Notes): unknown {
  if (Array.isArray(v)) return v.map((x) => clean(x, n));
  if (!isObj(v)) return v;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v)) {
    if (FORBIDDEN.has(k)) { n.forbidden++; continue; }
    out[k] = clean(v[k], n);
  }
  return out;
}

/** The entries of `o` this version does not know, cleaned, to ride along
 *  (formats are additive: a newer writer's fields survive an older reader). */
function unknownOf(o: Record<string, unknown>, known: readonly string[], n: Notes): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(o)) {
    if (known.includes(k)) continue;
    if (FORBIDDEN.has(k)) { n.forbidden++; continue; }
    out[k] = clean(o[k], n);
  }
  return out;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isStr) : []);

/** The ids a list already carries, so a derived id never takes a real one. */
function realIds(list: unknown[]): Set<string> {
  const ids = new Set<string>();
  for (const v of list) if (isObj(v) && isId(v.id)) ids.add(v.id);
  return ids;
}

function derive(base: string, taken: Set<string>): string {
  let id = base;
  while (taken.has(id)) id += '~';
  taken.add(id);
  return id;
}

/** `v` as a list; anything else is an empty one, reported. */
function listOf(v: unknown, what: string, n: Notes, absentIsRepair = true): unknown[] {
  if (Array.isArray(v)) return v;
  if (v !== undefined || absentIsRepair) n.repaired.push(`${what} was not a list: read as empty`);
  return [];
}

// ─────────────────────────────────────────────────────────────── the parts

function readAccounts(raw: unknown, n: Notes): Account[] {
  const KEYS = ['id', 'kind', 'name', 'address', 'session', 'color'];
  const out: Account[] = [];
  const seen = new Set<string>();
  listOf(raw, 'accounts', n).forEach((a, i) => {
    if (!isObj(a)) { n.repaired.push(`accounts[${i}]: dropped, not an object`); return; }
    if (!isId(a.id)) { n.repaired.push(`accounts[${i}]: dropped, no id`); return; }
    const kind = ACCOUNT_KINDS.find((k) => k === a.kind);
    if (!kind) { n.repaired.push(`accounts[${i}]: dropped, unknown kind`); return; }
    if (seen.has(a.id)) { n.repaired.push(`accounts[${i}]: dropped, duplicate id ${JSON.stringify(a.id)}`); return; }
    seen.add(a.id);
    // An ALLOWLIST. The names of what was dropped are reported, never the values.
    const extra = Object.keys(a).filter((k) => !KEYS.includes(k));
    if (extra.length) {
      n.repaired.push(`accounts[${i}]: dropped ${extra.length} key(s) an account may not carry (${extra.map((k) => JSON.stringify(k)).join(', ')})`);
    }
    const acc: Account = { id: a.id, kind, name: isStr(a.name) ? a.name : a.id };
    if (!isStr(a.name)) n.repaired.push(`accounts[${i}]: name was not text, set to the id`);
    if (isStr(a.address)) acc.address = a.address;
    if (isStr(a.session)) {
      // a fixed sentence: the address is never quoted
      if (urlHoldsSecret(a.session)) n.repaired.push(`accounts[${i}]: dropped a session address that carries a sign-in`);
      else acc.session = a.session;
    }
    if (isStr(a.color) && HEX.test(a.color)) acc.color = a.color;
    else if (a.color !== undefined) n.repaired.push(`accounts[${i}]: dropped a colour that is not a hex colour`);
    out.push(acc);
  });
  if (!seen.has(LOCAL_ACCOUNT_ID)) {
    out.unshift({ id: LOCAL_ACCOUNT_ID, kind: 'local', name: 'On this file' });
    n.repaired.push(`re-added the missing ${LOCAL_ACCOUNT_ID} account`);
  }
  return out;
}

/**
 * The document as it may be WRITTEN (saved, or serialized for a script). The
 * account allowlist is applied on the way out as well as on the way in, so a
 * credential put on an account in memory, by any code or script, still never
 * reaches a file. It removes; it never refuses the save. The open document is
 * not changed.
 */
export function forFile(doc: MailDoc): MailDoc {
  return { ...doc, accounts: readAccounts(doc.accounts, { repaired: [], forbidden: 0 }) };
}

function readSummary(raw: unknown, where: string, n: Notes): MessageSummary {
  const KEYS = ['from', 'fromName', 'to', 'subject', 'date', 'snippet', 'msgid', 'refs', 'att', 'cal', 'gthr'];
  const s = isObj(raw) ? raw : {};
  if (!isObj(raw)) n.repaired.push(`${where}: summary missing, read as empty`);
  const text = (k: string): string => (isStr(s[k]) ? s[k] as string : '');
  const num = (k: string): number => (typeof s[k] === 'number' && Number.isFinite(s[k]) ? s[k] as number : 0);
  // a Gmail thread id is decimal digits; anything else is dropped, so a file
  // cannot join conversations through it with arbitrary text
  const gthr = isStr(s.gthr) && GTHR.test(s.gthr) ? s.gthr : undefined;
  if (s.gthr !== undefined && gthr === undefined) n.repaired.push(`${where}: dropped a Gmail thread id that is not one`);
  return {
    ...(gthr ? { gthr } : {}),
    ...unknownOf(s, KEYS, n),
    from: text('from'), fromName: text('fromName'), to: strings(s.to),
    subject: text('subject'), date: num('date'), snippet: text('snippet'),
    msgid: text('msgid'), refs: strings(s.refs),
    att: Math.max(0, Math.floor(num('att'))), cal: s.cal === true,
  };
}

/** A wall time to the minute, as a picked time stores it. */
const PICKED_WALL = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d$/;
const instant = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/**
 * The snooze, reminder, Reply later and came-back fields of a message. A
 * field that cannot say what it means (no wall time, no zone) is dropped and
 * reported; a missing or broken `set` / `at` is read as 0 and reported.
 * Unknown keys inside them ride along, as everywhere.
 */
function readMarks(m: Record<string, unknown>, out: StoredMessage, at: string, n: Notes): void {
  for (const k of ['snooze', 'remind'] as const) {
    const v = m[k];
    if (v === undefined) continue;
    if (!isObj(v) || !isStr(v.wall) || !PICKED_WALL.test(v.wall) || !isStr(v.tz) || !v.tz || v.tz.length > 64) {
      n.repaired.push(`${at}: dropped a ${k} that is not a wall time and a zone`);
      continue;
    }
    if (!instant(v.set)) n.repaired.push(`${at}: ${k} had no time it was set, read as 0`);
    out[k] = { ...unknownOf(v, ['wall', 'tz', 'set'], n), wall: v.wall, tz: v.tz, set: instant(v.set) ? v.set : 0 };
  }
  if (m.later !== undefined) {
    const v = m.later;
    if (!isObj(v)) n.repaired.push(`${at}: dropped a Reply later mark that is not an object`);
    else {
      if (!instant(v.set)) n.repaired.push(`${at}: later had no time it was set, read as 0`);
      out.later = { ...unknownOf(v, ['set'], n), set: instant(v.set) ? v.set : 0 };
    }
  }
  if (m.back !== undefined) {
    const v = m.back;
    if (!isObj(v) || !isId(v.why)) n.repaired.push(`${at}: dropped a came-back mark with no reason`);
    else {
      if (!instant(v.at)) n.repaired.push(`${at}: back had no time, read as 0`);
      out.back = { ...unknownOf(v, ['why', 'at'], n), why: v.why, at: instant(v.at) ? v.at : 0 };
    }
  }
}

function readMessages(raw: unknown, where: string, n: Notes): StoredMessage[] {
  const KEYS = ['id', 'raw', 'sum', 'flags', 'labels', 'added', 'snooze', 'remind', 'later', 'back'];
  const list = listOf(raw, `${where}.messages`, n);
  const taken = realIds(list);
  const seen = new Set<string>();
  const out: StoredMessage[] = [];
  list.forEach((m, i) => {
    const at = `${where}.messages[${i}]`;
    if (!isObj(m)) { n.repaired.push(`${at}: dropped, not an object`); return; }
    // The source IS the message. Without it, or with something that is not a
    // byte string, there is nothing to keep.
    if (!isStr(m.raw)) { n.repaired.push(`${at}: dropped, no source`); return; }
    if (NOT_BINARY.test(m.raw)) { n.repaired.push(`${at}: dropped, the source is not a byte string`); return; }
    const sum = readSummary(m.sum, at, n);
    let id: string;
    if (isId(m.id)) {
      id = m.id;
      if (seen.has(id)) { n.repaired.push(`${at}: dropped, duplicate id ${JSON.stringify(id)}`); return; }
    } else {
      id = derive(`m-${i}-${hash(sum.msgid)}`, taken);
      n.repaired.push(`${at}: no id, derived ${id}`);
    }
    seen.add(id);
    const flags: MessageFlags = {};
    if (isObj(m.flags)) for (const f of FLAGS) if (typeof m.flags[f] === 'boolean') flags[f] = m.flags[f] as boolean;
    const msg: StoredMessage = {
      ...unknownOf(m, KEYS, n),
      id, raw: m.raw, sum, flags, labels: strings(m.labels),
      added: typeof m.added === 'number' && Number.isFinite(m.added) ? m.added : 0,
    };
    readMarks(m, msg, at, n);
    out.push(msg);
  });
  return out;
}

function readFolders(raw: unknown, n: Notes): Folder[] {
  const KEYS = ['id', 'name', 'role', 'messages'];
  const list = listOf(raw, 'folders', n);
  const taken = realIds(list);
  const seen = new Set<string>();
  const roles = new Set<string>();
  const out: Folder[] = [];
  list.forEach((f, i) => {
    if (!isObj(f)) { n.repaired.push(`folders[${i}]: dropped, not an object`); return; }
    let role = ROLES.find((r) => r === f.role);
    if (f.role !== undefined && !role) n.repaired.push(`folders[${i}]: unknown role removed`);
    if (role && roles.has(role)) { n.repaired.push(`folders[${i}]: a second ${role} folder, role removed`); role = undefined; }
    let id: string;
    if (isId(f.id)) {
      id = f.id;
      if (seen.has(id)) { n.repaired.push(`folders[${i}]: dropped, duplicate id ${JSON.stringify(id)}`); return; }
    } else {
      id = derive(role ? `f-${role}` : `f-${i}-${hash(isStr(f.name) ? f.name : '')}`, taken);
      n.repaired.push(`folders[${i}]: no id, derived ${id}`);
    }
    seen.add(id);
    if (role) roles.add(role);
    const name = isStr(f.name) ? f.name : (role ? ROLE_NAME[role] : id);
    if (!isStr(f.name)) n.repaired.push(`folders[${i}]: name was not text, set to ${JSON.stringify(name)}`);
    const folder: Folder = { ...unknownOf(f, KEYS, n), id, name, messages: readMessages(f.messages, `folders[${i}]`, n) };
    if (role) folder.role = role;
    out.push(folder);
  });
  if (!roles.has('inbox')) {
    // A folder already called f-inbox with no role IS the inbox, its role lost.
    const stray = out.find((f) => f.id === 'f-inbox' && !f.role);
    if (stray) {
      stray.role = 'inbox';
      n.repaired.push('f-inbox had lost its role: set to inbox');
    } else {
      const id = derive('f-inbox', taken);
      out.unshift({ id, name: ROLE_NAME.inbox, role: 'inbox', messages: [] });
      n.repaired.push(`re-added the missing inbox as ${id}`);
    }
  }
  return out;
}

function readLabels(raw: unknown, n: Notes): Label[] {
  const KEYS = ['id', 'name', 'color'];
  const seen = new Set<string>();
  const out: Label[] = [];
  listOf(raw, 'labels', n).forEach((l, i) => {
    if (!isObj(l)) { n.repaired.push(`labels[${i}]: dropped, not an object`); return; }
    if (!isId(l.id)) { n.repaired.push(`labels[${i}]: dropped, no id`); return; }
    if (seen.has(l.id)) { n.repaired.push(`labels[${i}]: dropped, duplicate id ${JSON.stringify(l.id)}`); return; }
    seen.add(l.id);
    const label: Label = { ...unknownOf(l, KEYS, n), id: l.id, name: isStr(l.name) ? l.name : l.id };
    if (!isStr(l.name)) n.repaired.push(`labels[${i}]: name was not text, set to the id`);
    if (isStr(l.color) && HEX.test(l.color)) label.color = l.color;
    else if (l.color !== undefined) n.repaired.push(`labels[${i}]: dropped a colour that is not a hex colour`);
    out.push(label);
  });
  return out;
}

/** A wall time as an event stores it: a date, or a date and a time to the minute. */
const EVENT_START = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:T(?:[01]\d|2[0-3]):[0-5]\d)?$/;
const EVENT_STATUS = ['confirmed', 'tentative', 'cancelled'] as const;
const PART_STATUS = ['needs-action', 'accepted', 'declined', 'tentative'] as const;
const OVERRIDE_TEXT = ['title', 'start', 'dur', 'location', 'notes'] as const;

/**
 * One event. It must say WHEN in the form the engine reads (wall time, zone,
 * duration) and carry both its ids; without those there is nothing to draw
 * and nothing to match an update against, so it is dropped and reported.
 * `seq`, `title` and `allDay` are repaired. A known optional field of the
 * wrong type is dropped (the view and the engine trust these types); unknown
 * fields ride along.
 */
function readEvent(e: Record<string, unknown>, id: string, at: string, n: Notes): StoredEvent | null {
  const KEYS = ['id', 'uid', 'title', 'start', 'tz', 'dur', 'allDay', 'seq', 'rrule', 'exdates', 'rdates', 'overrides',
                'location', 'notes', 'url', 'status', 'stamp', 'organizer', 'attendees', 'alarms', 'x'];
  const missing = (['uid', 'start', 'tz', 'dur'] as const).filter((k) => !isStr(e[k]));
  if (missing.length) { n.repaired.push(`${at}: dropped, ${missing.join(', ')} ${missing.length > 1 ? 'were' : 'was'} not text`); return null; }
  if (!isId(e.uid)) { n.repaired.push(`${at}: dropped, an empty uid`); return null; }
  const start = e.start as string;
  if (!EVENT_START.test(start)) { n.repaired.push(`${at}: dropped, start is not a date or a date and time`); return null; }
  const fixed: string[] = [];
  const dateOnly = start.length === 10;
  if (!isStr(e.title)) fixed.push('title set to empty');
  if (typeof e.allDay !== 'boolean') fixed.push(`allDay read from the start (${dateOnly})`);
  const okSeq = typeof e.seq === 'number' && Number.isFinite(e.seq) && e.seq >= 0;
  if (!okSeq) fixed.push('seq set to 0');
  const ev: StoredEvent = {
    ...unknownOf(e, KEYS, n),
    id, uid: e.uid as string, title: isStr(e.title) ? e.title : '',
    start, tz: e.tz as string, dur: e.dur as string,
    allDay: typeof e.allDay === 'boolean' ? e.allDay : dateOnly,
    seq: okSeq ? Math.floor(e.seq as number) : 0,
  };
  const bad: string[] = [];
  for (const k of ['rrule', 'location', 'notes', 'url', 'stamp'] as const) {
    if (isStr(e[k])) ev[k] = e[k] as string; else if (e[k] !== undefined) bad.push(k);
  }
  for (const k of ['exdates', 'rdates'] as const) {
    if (Array.isArray(e[k])) ev[k] = (e[k] as unknown[]).filter(isStr); else if (e[k] !== undefined) bad.push(k);
  }
  if (e.status !== undefined) {
    const st = EVENT_STATUS.find((s) => s === e.status);
    if (st) ev.status = st; else bad.push('status');
  }
  if (isObj(e.overrides)) {
    const out: NonNullable<CalEvent['overrides']> = {};
    for (const k of Object.keys(e.overrides)) {
      const o = e.overrides[k];
      if (FORBIDDEN.has(k)) { n.forbidden++; continue; }
      if (!isObj(o)) continue;
      const item: Record<string, unknown> = {};
      for (const f of OVERRIDE_TEXT) if (isStr(o[f])) item[f] = o[f];
      const st = EVENT_STATUS.find((s) => s === o.status);
      if (st) item.status = st;
      out[k] = item;
    }
    ev.overrides = out;
  } else if (e.overrides !== undefined) bad.push('overrides');
  if (isObj(e.organizer) && isStr(e.organizer.addr)) {
    ev.organizer = { addr: e.organizer.addr, name: isStr(e.organizer.name) ? e.organizer.name : '' };
  } else if (e.organizer !== undefined) bad.push('organizer');
  if (Array.isArray(e.attendees)) {
    const list: Attendee[] = [];
    for (const a of e.attendees) {
      if (!isObj(a) || !isStr(a.addr)) continue;
      const who: Attendee = {
        ...unknownOf(a, ['addr', 'name', 'status', 'role', 'rsvp'], n),
        addr: a.addr, name: isStr(a.name) ? a.name : '',
        status: PART_STATUS.find((s) => s === a.status) ?? 'needs-action',
      };
      if (isStr(a.role)) who.role = a.role;
      if (typeof a.rsvp === 'boolean') who.rsvp = a.rsvp;
      list.push(who);
    }
    ev.attendees = list;
  } else if (e.attendees !== undefined) bad.push('attendees');
  if (Array.isArray(e.alarms)) {
    ev.alarms = e.alarms.filter((a): a is { before: string } => isObj(a) && isStr(a.before))
      .map((a) => ({ ...unknownOf(a, ['before'], n), before: a.before }));
  } else if (e.alarms !== undefined) bad.push('alarms');
  if (Array.isArray(e.x)) {
    ev.x = e.x.filter((p): p is [string, string] => Array.isArray(p) && p.length === 2 && isStr(p[0]) && isStr(p[1]))
      .map((p) => [p[0], p[1]]);
  } else if (e.x !== undefined) bad.push('x');
  if (bad.length) fixed.push(`dropped ${bad.join(', ')} of the wrong type`);
  if (fixed.length) n.repaired.push(`${at}: ${fixed.join('; ')}`);
  return ev;
}

function readCalendars(raw: unknown, n: Notes): Calendar[] {
  const KEYS = ['id', 'name', 'color', 'tz', 'events'];
  const seen = new Set<string>();
  const out: Calendar[] = [];
  listOf(raw, 'calendars', n).forEach((c, i) => {
    if (!isObj(c)) { n.repaired.push(`calendars[${i}]: dropped, not an object`); return; }
    if (!isId(c.id)) { n.repaired.push(`calendars[${i}]: dropped, no id`); return; }
    if (seen.has(c.id)) { n.repaired.push(`calendars[${i}]: dropped, duplicate id ${JSON.stringify(c.id)}`); return; }
    seen.add(c.id);
    const okColor = isStr(c.color) && HEX.test(c.color);
    if (!isStr(c.name)) n.repaired.push(`calendars[${i}]: name was not text, set to "Calendar"`);
    if (!okColor) n.repaired.push(`calendars[${i}]: colour was not a hex colour, set to the default`);
    if (!isStr(c.tz)) n.repaired.push(`calendars[${i}]: time zone was not text, cleared`);
    const evSeen = new Set<string>();
    const events: StoredEvent[] = [];
    listOf(c.events, `calendars[${i}].events`, n).forEach((e, j) => {
      const at = `calendars[${i}].events[${j}]`;
      if (!isObj(e) || !isId(e.id)) { n.repaired.push(`${at}: dropped, not an object with an id`); return; }
      if (evSeen.has(e.id)) { n.repaired.push(`${at}: dropped, duplicate id ${JSON.stringify(e.id)}`); return; }
      const ev = readEvent(e, e.id, at, n);
      if (!ev) return;
      evSeen.add(e.id);
      events.push(ev);
    });
    out.push({
      ...unknownOf(c, KEYS, n),
      id: c.id, name: isStr(c.name) ? c.name : 'Calendar',
      color: okColor ? c.color as string : DEFAULT_CALENDAR_COLOR,
      tz: isStr(c.tz) ? c.tz : '', events,
    });
  });
  return out;
}

const SCREENS = ['in', 'out'] as const;

/** One part of a rule (`match` or `action`): the known text fields kept when
 *  they are text, unknown fields carried along. A `match` condition of
 *  another type is KEPT as it is and not reported (`keepBad`), like a
 *  condition this build does not know: dropping it would leave the rule wider
 *  than its writer meant, while kept, the engine (rules.ts) never applies the
 *  rule. A wrong action is dropped and reported: that only does less. */
function rulePart(v: unknown, known: readonly string[], at: string, n: Notes, keepBad = false): Record<string, unknown> {
  if (!isObj(v)) {
    n.repaired.push(`${at} was not an object: read as empty, the rule does nothing`);
    return {};
  }
  const out = unknownOf(v, known, n);
  const bad: string[] = [];
  for (const k of known) {
    if (v[k] === undefined) continue;
    if (k === 'screen') { const s = SCREENS.find((x) => x === v[k]); if (s) out[k] = s; else bad.push(k); }
    else if (isId(v[k])) out[k] = v[k];
    else if (keepBad) out[k] = clean(v[k], n);
    else bad.push(k);
  }
  if (bad.length) n.repaired.push(`${at}: dropped ${bad.join(', ')} of the wrong type`);
  return out;
}

/**
 * The rules. Each needs an id (derived from its position and content when
 * missing, so every reader derives the same one); a duplicate id is dropped.
 * A rule with an empty or unreadable match is KEPT (it does nothing; a newer
 * build may read it).
 */
function readRules(raw: unknown, n: Notes): Rule[] {
  const KEYS = ['id', 'match', 'action'];
  const list = listOf(raw, 'rules', n);
  const taken = realIds(list);
  const seen = new Set<string>();
  const out: Rule[] = [];
  list.forEach((r, i) => {
    const at = `rules[${i}]`;
    if (!isObj(r)) { n.repaired.push(`${at}: dropped, not an object`); return; }
    let id: string;
    if (isId(r.id)) {
      id = r.id;
      if (seen.has(id)) { n.repaired.push(`${at}: dropped, duplicate id ${JSON.stringify(id)}`); return; }
    } else {
      id = derive(`r-${i}-${hash(JSON.stringify([r.match ?? null, r.action ?? null]))}`, taken);
      n.repaired.push(`${at}: no id, derived ${id}`);
    }
    seen.add(id);
    out.push({
      ...unknownOf(r, KEYS, n), id,
      match: rulePart(r.match, ['from', 'query'], `${at}.match`, n, true) as RuleMatch,
      action: rulePart(r.action, ['split', 'label', 'folder', 'screen'], `${at}.action`, n) as RuleAction,
    });
  });
  return out;
}

/**
 * Saved searches. Each needs a query that is non-empty text (a search for
 * nothing finds everything, which is not a folder anyone saved); without one
 * it is dropped. A missing id is derived from the position and the query; a
 * name that is not text, or is blank, becomes the query. Every repair is reported.
 */
function readViews(raw: unknown, n: Notes): SavedView[] {
  const KEYS = ['id', 'name', 'query'];
  const list = listOf(raw, 'views', n);
  const taken = realIds(list);
  const seen = new Set<string>();
  const out: SavedView[] = [];
  list.forEach((v, i) => {
    const at = `views[${i}]`;
    if (!isObj(v)) { n.repaired.push(`${at}: dropped, not an object`); return; }
    if (!isStr(v.query) || !v.query.trim()) { n.repaired.push(`${at}: dropped, no query`); return; }
    let id: string;
    if (isId(v.id)) {
      id = v.id;
      if (seen.has(id)) { n.repaired.push(`${at}: dropped, duplicate id ${JSON.stringify(id)}`); return; }
    } else {
      id = derive(`v-${i}-${hash(v.query)}`, taken);
      n.repaired.push(`${at}: no id, derived ${id}`);
    }
    seen.add(id);
    const named = isStr(v.name) && !!v.name.trim();
    if (!named) n.repaired.push(`${at}: ${isStr(v.name) ? 'name was empty' : 'name was not text'}, set to the query`);
    out.push({ ...unknownOf(v, KEYS, n), id, name: named ? v.name as string : v.query, query: v.query });
  });
  return out;
}

/**
 * Conversation annotations. An entry needs a key; without one it belongs to
 * nothing and is dropped. A known field of the wrong type is dropped; a second
 * entry under the same key is folded into the first (its note appended, its
 * merges added, a subject kept only if the first has none), so nothing a
 * person wrote is lost to a duplicate. Absent stays absent: a file with no
 * annotations round-trips byte for byte.
 */
function readThreadNotes(raw: unknown, n: Notes): ThreadNote[] {
  const KEYS = ['key', 'note', 'subject', 'merge'];
  const out: ThreadNote[] = [];
  const byKey = new Map<string, ThreadNote>();
  listOf(raw, 'threads', n, false).forEach((e, i) => {
    const at = `threads[${i}]`;
    if (!isObj(e)) { n.repaired.push(`${at}: dropped, not an object`); return; }
    if (!isId(e.key)) { n.repaired.push(`${at}: dropped, no key`); return; }
    const bad: string[] = [];
    const entry: ThreadNote = { ...unknownOf(e, KEYS, n), key: e.key };
    if (isStr(e.note)) { if (e.note) entry.note = e.note; } else if (e.note !== undefined) bad.push('note');
    if (isStr(e.subject)) { if (e.subject) entry.subject = e.subject; } else if (e.subject !== undefined) bad.push('subject');
    let extra = 0;
    if (Array.isArray(e.merge)) {
      const uniq = Array.from(new Set(e.merge.filter(isId))).filter((k) => k !== e.key);
      extra = e.merge.length - uniq.length;
      if (uniq.length) entry.merge = uniq;
    } else if (e.merge !== undefined) bad.push('merge');
    if (bad.length) n.repaired.push(`${at}: dropped ${bad.join(', ')} of the wrong type`);
    if (extra) n.repaired.push(`${at}: dropped ${extra} merge key(s) that were not keys, repeated, or its own`);
    const first = byKey.get(e.key);
    if (!first) { byKey.set(e.key, entry); out.push(entry); return; }
    if (entry.note) first.note = first.note ? `${first.note}\n\n${entry.note}` : entry.note;
    if (entry.subject && !first.subject) first.subject = entry.subject;
    if (entry.merge) first.merge = Array.from(new Set([...(first.merge ?? []), ...entry.merge]));
    for (const k of Object.keys(entry)) if (!KEYS.includes(k) && !Object.hasOwn(first, k)) first[k] = entry[k];
    n.repaired.push(`${at}: a second entry for the same conversation, folded into the first`);
  });
  return out;
}

function readSplits(raw: unknown, n: Notes): Split[] {
  const seen = new Set<string>(BUILTIN_SPLITS);
  const out: Split[] = [];
  listOf(raw, 'splits', n).forEach((s, i) => {
    if (!isObj(s)) { n.repaired.push(`splits[${i}]: dropped, not an object`); return; }
    if (!isId(s.id)) { n.repaired.push(`splits[${i}]: dropped, no id`); return; }
    if (seen.has(s.id)) {
      n.repaired.push(`splits[${i}]: dropped, ${(BUILTIN_SPLITS as readonly string[]).includes(s.id) ? 'a built-in' : 'duplicate'} id ${JSON.stringify(s.id)}`);
      return;
    }
    seen.add(s.id);
    if (!isStr(s.name)) n.repaired.push(`splits[${i}]: name was not text, set to the id`);
    out.push({ ...unknownOf(s, ['id', 'name'], n), id: s.id, name: isStr(s.name) ? s.name : s.id });
  });
  return out;
}

/**
 * Snippets and signatures. Plain text, so a wrong type is repaired, not
 * dropped: an entry that is an object keeps its text and its unknown fields.
 * A missing id is derived from the position and the name (deterministic), a
 * name that is not text is read from the shortcut or as empty, a body that is
 * not text is read as empty. Optional text fields of the wrong type are
 * dropped. For signatures, a second `default` for the same address loses it.
 */
function readTexts<T extends Template | Signature>(raw: unknown, what: 'templates' | 'signatures', n: Notes): T[] {
  const sig = what === 'signatures';
  const KEYS = sig ? ['id', 'name', 'body', 'from', 'default'] : ['id', 'name', 'shortcut', 'subject', 'body', 'to', 'cc'];
  const OPTIONAL = sig ? ['from'] : ['shortcut', 'subject', 'to', 'cc'];
  const list = listOf(raw, what, n);
  const taken = realIds(list);
  const seen = new Set<string>();
  const defaults = new Set<string>();
  const out: T[] = [];
  list.forEach((e, i) => {
    const at = `${what}[${i}]`;
    if (!isObj(e)) { n.repaired.push(`${at}: dropped, not an object`); return; }
    const fixed: string[] = [];
    const name = isStr(e.name) ? e.name : (!sig && isStr(e.shortcut) ? e.shortcut : '');
    if (!isStr(e.name)) fixed.push('name was not text');
    let id: string;
    if (isId(e.id) && !seen.has(e.id)) id = e.id;
    else {
      id = derive(`${sig ? 's' : 't'}-${i}-${hash(name)}`, taken);
      fixed.push(isId(e.id) ? `a duplicate id, derived ${id}` : `no id, derived ${id}`);
    }
    seen.add(id);
    if (!isStr(e.body)) fixed.push('body was not text, read as empty');
    const item: Record<string, unknown> = { ...unknownOf(e, KEYS, n), id, name, body: isStr(e.body) ? e.body : '' };
    const bad: string[] = [];
    for (const k of OPTIONAL) { if (isStr(e[k])) item[k] = e[k]; else if (e[k] !== undefined) bad.push(k); }
    if (sig) {
      if (typeof e.default === 'boolean') {
        const key = (isStr(e.from) ? e.from : '').trim().toLowerCase();
        if (e.default && defaults.has(key)) fixed.push('a second default for the same address, no longer the default');
        else { item.default = e.default; if (e.default) defaults.add(key); }
      } else if (e.default !== undefined) bad.push('default');
    }
    if (bad.length) fixed.push(`dropped ${bad.join(', ')} of the wrong type`);
    if (fixed.length) n.repaired.push(`${at}: ${fixed.join('; ')}`);
    out.push(item as T);
  });
  return out;
}

function readScreening(raw: unknown, n: Notes): ScreeningPref | undefined {
  if (!isObj(raw)) { n.repaired.push('screening was not an object: removed, screening is off'); return undefined; }
  const on = raw.on === true;
  if (typeof raw.on !== 'boolean') n.repaired.push('screening.on was not true or false: read as off');
  const okSince = typeof raw.since === 'number' && Number.isFinite(raw.since) && raw.since >= 0;
  if (!okSince) n.repaired.push('screening.since was not a time: read as 0');
  return { ...unknownOf(raw, ['on', 'since'], n), on, since: okSince ? raw.since as number : 0 };
}

/** 'HH:MM' on a 24-hour clock, or '24:00' (only meaningful as an end). */
const CLOCK_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/;
const clockMinutes = (s: string): number => +s.slice(0, 2) * 60 + +s.slice(3, 5);

function validZoneName(tz: string): boolean {
  if (tz === '' || tz === 'UTC') return true;
  if (tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

/**
 * Working hours, when the file has them. Absent stays absent (not a repair).
 * Anything else is repaired deterministically and reported: a non-object is
 * dropped; a zone this engine does not know becomes '' (the viewer's zone);
 * per day, a range that is not two clock times with the start before the end
 * is dropped, and the rest are sorted and overlapping ones joined. Unknown
 * keys, on the object and in `days`, ride along.
 */
function readWorkHours(raw: unknown, n: Notes): WorkHours | undefined {
  if (raw === undefined) return undefined;
  if (!isObj(raw)) { n.repaired.push('workHours: dropped, not an object'); return undefined; }
  let tz = '';
  if (isStr(raw.tz) && validZoneName(raw.tz)) tz = raw.tz;
  else n.repaired.push('workHours: time zone was not a known zone, read as the viewer\'s');
  const daysIn = isObj(raw.days) ? raw.days : {};
  if (!isObj(raw.days)) n.repaired.push('workHours: days was not an object, read as none');
  const days: WorkHours['days'] = unknownOf(daysIn, WEEKDAYS, n) as WorkHours['days'];
  for (const d of WEEKDAYS) {
    const v = daysIn[d];
    if (v === undefined) continue;
    const list = Array.isArray(v) ? v : [];
    const ok: Array<[number, number]> = [];
    let dropped = Array.isArray(v) ? 0 : 1;
    for (const r of list) {
      if (Array.isArray(r) && r.length === 2 && isStr(r[0]) && isStr(r[1]) && CLOCK_TIME.test(r[0]) && CLOCK_TIME.test(r[1])
          && clockMinutes(r[0]) < clockMinutes(r[1])) ok.push([clockMinutes(r[0]), clockMinutes(r[1])]);
      else dropped++;
    }
    ok.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const merged: Array<[number, number]> = [];
    for (const r of ok) {
      const last = merged.at(-1);
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else merged.push([r[0], r[1]]);
    }
    const fmt = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const out = merged.map((r): [string, string] => [fmt(r[0]), fmt(r[1])]);
    if (dropped) n.repaired.push(`workHours.days.${d}: dropped ${dropped} range(s) that were not two clock times, start before end`);
    else if (JSON.stringify(out) !== JSON.stringify(list)) n.repaired.push(`workHours.days.${d}: ranges sorted and overlapping ones joined`);
    days[d] = out;
  }
  return { ...unknownOf(raw, ['tz', 'days'], n), tz, days };
}

/**
 * Muted conversations. Each needs a non-empty text `key`; a second entry with
 * the same key is dropped. `subject` and `at` are kept when of their type.
 * Unknown fields ride along. Absent (a file from before mutes): empty, not a
 * repair.
 */
function readMutes(raw: unknown, n: Notes): Mute[] {
  const seen = new Set<string>();
  const out: Mute[] = [];
  listOf(raw, 'mutes', n, false).forEach((m, i) => {
    if (!isObj(m) || !isId(m.key)) { n.repaired.push(`mutes[${i}]: dropped, not an object with a key`); return; }
    if (seen.has(m.key)) { n.repaired.push(`mutes[${i}]: dropped, a second mute of the same conversation`); return; }
    seen.add(m.key);
    const mute: Mute = { ...unknownOf(m, ['key', 'subject', 'at'], n), key: m.key };
    if (isStr(m.subject)) mute.subject = m.subject;
    if (typeof m.at === 'number' && Number.isFinite(m.at)) mute.at = m.at;
    else if (m.at !== undefined) n.repaired.push(`mutes[${i}]: dropped an at that is not a time`);
    if (m.subject !== undefined && !isStr(m.subject)) n.repaired.push(`mutes[${i}]: dropped a subject that is not text`);
    out.push(mute);
  });
  return out;
}

/**
 * Blocked senders. An address is matched exactly, without regard to case, so
 * it is stored trimmed and lower case (a change is reported). An entry with no
 * address, or one with no "@", is dropped; a second entry for the same address
 * is dropped. Unknown fields ride along. Absent: empty, not a repair.
 */
function readBlocks(raw: unknown, n: Notes): Block[] {
  const seen = new Set<string>();
  const out: Block[] = [];
  listOf(raw, 'blocks', n, false).forEach((b, i) => {
    if (!isObj(b) || !isStr(b.address)) { n.repaired.push(`blocks[${i}]: dropped, not an object with an address`); return; }
    const address = b.address.trim().toLowerCase();
    if (!address.includes('@')) { n.repaired.push(`blocks[${i}]: dropped, not an address`); return; }
    if (seen.has(address)) { n.repaired.push(`blocks[${i}]: dropped, the address is blocked twice`); return; }
    if (address !== b.address) n.repaired.push(`blocks[${i}]: address set to lower case`);
    seen.add(address);
    const block: Block = { ...unknownOf(b, ['address', 'at'], n), address };
    if (typeof b.at === 'number' && Number.isFinite(b.at)) block.at = b.at;
    else if (b.at !== undefined) n.repaired.push(`blocks[${i}]: dropped an at that is not a time`);
    out.push(block);
  });
  return out;
}

/**
 * `nudges`: `{ dismissed: [conversation key, ...] }`. Absent stays absent. A
 * value that is not an object is dropped; a `dismissed` that is not a list is
 * read as empty; entries that are not text, and repeats, are dropped. Every
 * repair is reported; unknown keys beside `dismissed` ride along.
 */
function readNudges(raw: unknown, n: Notes): NudgeState | undefined {
  if (raw === undefined) return undefined;
  if (!isObj(raw)) { n.repaired.push('nudges was not an object: dropped'); return undefined; }
  const list = listOf(raw.dismissed, 'nudges.dismissed', n);
  const keys: string[] = [];
  let bad = 0;
  for (const k of list) { if (isId(k) && !keys.includes(k)) keys.push(k); else bad++; }
  if (bad) n.repaired.push(`nudges.dismissed: dropped ${bad} entr${bad === 1 ? 'y' : 'ies'} that were not text or were repeated`);
  return { ...unknownOf(raw, ['dismissed'], n), dismissed: keys };
}

// ───────────────────────────────────────────────────────────── the document

/** A new, empty mailbox. The only path to one is an absent or empty block. */
export function emptyDoc(): MailDoc {
  const now = new Date().toISOString();
  const folder = (role: FolderRole): Folder => ({ id: `f-${role}`, name: ROLE_NAME[role], role, messages: [] });
  return {
    format: FORMAT, version: VERSION, docId: newDocId(),
    title: 'Mailbox', created: now, modified: now,
    accounts: [{ id: LOCAL_ACCOUNT_ID, kind: 'local', name: 'On this file' }],
    folders: [folder('inbox'), folder('archive'), folder('sent'), folder('drafts'), folder('trash')],
    labels: [],
    calendars: [{ id: 'c-home', name: 'Calendar', color: DEFAULT_CALENDAR_COLOR, tz: '', events: [] }],
    rules: [], templates: [], signatures: [], mutes: [], blocks: [],
  };
}

/**
 * Read a document, repairing what can be repaired from the BYTES ALONE.
 *
 * THE LOAD CONTRACT. The result is tagged, never null: a caller that could
 * fall back to a new mailbox on any failure would present an EMPTY one over a
 * file it merely could not read, and the first save would write that to disk.
 * Only an absent or empty block ('empty') may start a new document. Malformed
 * JSON, another format, and a NEWER version are refusals.
 *
 * Repairs are deterministic (the same bytes give the same document, ids
 * included, every time) and every one is reported in `repaired`. The one
 * exception is a missing docId, which is minted here, once.
 *
 * Unknown fields are PRESERVED, at the top level and on folders, messages,
 * labels, calendars, events, snippets and signatures: formats are additive. Accounts are the
 * exception, an allowlist, because that is where a credential would be.
 */
export function parseDoc(text: string): ParseResult {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, err: 'empty', detail: 'the document block is empty' };

  let json: unknown;
  try { json = JSON.parse(trimmed); }
  catch (e) { return { ok: false, err: 'json', detail: (e as Error).message }; }
  if (!isObj(json)) return { ok: false, err: 'shape', detail: 'the document is not an object' };

  if (json.format !== FORMAT) {
    const found = isStr(json.format) ? json.format : '';
    return { ok: false, err: 'format', detail: `this file is ${found ? `a ${found} document` : 'not a Bento document'}` };
  }
  const n: Notes = { repaired: [], forbidden: 0 };
  let version = VERSION;
  if (typeof json.version === 'number' && Number.isInteger(json.version) && json.version >= 1) {
    if (json.version > VERSION) {
      return { ok: false, err: 'version',
               detail: `this mailbox was written by a newer bento/mail (format version ${json.version}; this one reads up to ${VERSION})` };
    }
    version = json.version;
  } else {
    n.repaired.push(`version was not a format version: read as ${VERSION}`);
  }

  const KEYS = ['format', 'version', 'docId', 'title', 'created', 'modified',
                'accounts', 'folders', 'labels', 'calendars', 'rules', 'templates', 'signatures',
                'splits', 'screening', 'threads', 'views', 'workHours', 'mutes', 'blocks', 'nudges'];
  let doc: MailDoc;
  try {
    const created = isStr(json.created) ? json.created : (isStr(json.modified) ? json.modified : '');
    doc = {
      ...unknownOf(json, KEYS, n),
      format: FORMAT, version,
      docId: isId(json.docId) ? json.docId : newDocId(),
      title: isStr(json.title) ? json.title : 'Mailbox',
      created,
      modified: isStr(json.modified) ? json.modified : created,
      accounts: readAccounts(json.accounts, n),
      folders: readFolders(json.folders, n),
      labels: readLabels(json.labels, n),
      calendars: readCalendars(json.calendars, n),
      rules: readRules(json.rules, n),
      templates: readTexts<Template>(json.templates, 'templates', n),
      signatures: readTexts<Signature>(json.signatures, 'signatures', n),
      mutes: readMutes(json.mutes, n),
      blocks: readBlocks(json.blocks, n),
    };
    // optional, additive: written only once used, so an older file reads unchanged
    if (json.splits !== undefined) doc.splits = readSplits(json.splits, n);
    if (json.screening !== undefined) { const s = readScreening(json.screening, n); if (s) doc.screening = s; }
    if (json.threads !== undefined) doc.threads = readThreadNotes(json.threads, n);
    // additive: a file from before saved searches has none, and stays so
    if (json.views !== undefined) doc.views = readViews(json.views, n);
    const nudges = readNudges(json.nudges, n);
    if (nudges) doc.nudges = nudges;
    const hours = readWorkHours(json.workHours, n);
    if (hours) doc.workHours = hours;
  } catch (e) {
    // the only throw the readers can make: recursion through hostile nesting
    if (e instanceof RangeError) return { ok: false, err: 'shape', detail: 'the document is nested too deeply to read' };
    throw e;
  }
  if (!isId(json.docId)) n.repaired.push('minted a missing docId');
  if (!isStr(json.title)) n.repaired.push('title was not text, set to "Mailbox"');
  if (!isStr(json.created)) n.repaired.push('created was not a date string');
  if (!isStr(json.modified)) n.repaired.push('modified was not a date string');
  if (n.forbidden) n.repaired.push(`dropped ${n.forbidden} key(s) named __proto__, constructor or prototype`);
  return { ok: true, doc, repaired: n.repaired };
}
