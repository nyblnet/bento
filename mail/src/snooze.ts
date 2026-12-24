// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Snooze, "remind me if no reply", and Reply later: the times and the rules.
//
// WHEN. A time a person picks is kept the way the calendar keeps one: a wall
// time ('YYYY-MM-DDTHH:MM') and the IANA zone it was picked in, never an
// instant. "Tomorrow 9am" picked in Lisbon stays 9am in Lisbon through a clock
// change, and the zone helpers are the calendar's (ical.ts, callayout.ts), so
// a skipped hour resolves the way an event's start does: forward by the gap.
// Nothing here reads the machine's zone; the viewer's is passed in.
//
// THE PARSER reads what a person types in the picker: "tomorrow", "mon 9am",
// "in 3 days", "next week", "tonight", "3pm", "dec 24", "2h", "this weekend",
// "2026-12-24 17:30". A day with no time is 08:00; a time with no day is the
// next time the clock shows it. An hour or a minute is a duration (two hours
// is two hours across a clock change); a day, a week or a month is a date on
// the calendar. Anything it does not fully understand is null: a half-read
// "mon 9 maybe" must never snooze to a time the person did not mean.
//
// WHERE IT IS KEPT. On the messages, one field each, written on every message
// of the conversation when it is set (bento/mail DECISIONS, 2026-12-21):
//
//   snooze: { wall, tz, set }   out of the inbox until then
//   remind: { wall, tz, set }   back then, unless someone else has written
//   later:  { set }             in the Reply later list
//   back:   { why, at }         came back on its own: the inbox shows why
//
// `set` is the instant it was set, so "has anyone replied since?" has an
// answer. A conversation's state is read from its messages outside Trash and
// Spam. A message that arrives later carries none of it, and a reply from
// someone else brings a snoozed conversation back early, as in Gmail.
//
// Pure: no DOM, so the rig runs it under node.

import { zonedToInstant, instantToWall } from './ical.ts';
import { dayOfInstant, dowOf, ymd, civilFromDay, dayFromCivil, daysInMonth, addMonths, MIN_MS, HOUR_MS } from './callayout.ts';
import type { Folder, MailDoc, StoredMessage, PickedTime, CameBack } from './model.ts';
import { isApart, type Thread, type ThreadIndex } from './thread.ts';

/** A time as a person picked it: wall time and zone (model.ts). */
export type Timed = PickedTime;
/** Why a conversation came back by itself. 'snooze' and 'remind' today; a
 *  newer build may write another, which reads as a plain "back". */
export type Back = CameBack;
export interface Later { set: number }

/** What the parser gives: the wall time in `tz`, and the instant it falls on. */
export interface When { wall: string; tz: string; at: number }

export const MORNING = 8 * 60;
const AFTERNOON = 13 * 60;
const EVENING = 18 * 60;
const TONIGHT = 20 * 60;
const NOON = 12 * 60;

const pad = (n: number): string => String(n).padStart(2, '0');

/** The instant a wall time and zone fall on (a skipped time resolves forward). */
export const instantOf = (w: { wall: string; tz: string }): number => zonedToInstant(w.wall, w.tz, w.tz);

/** A day and a minute of it, in `tz`, as a When. The wall is the one the
 *  clock really shows: a time inside a skipped hour moves forward by it. */
function at(day: number, minutes: number, tz: string): When {
  const wall = `${ymd(day)}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  const ms = zonedToInstant(wall, tz, tz);
  return { wall: instantToWall(ms, tz), tz, at: ms };
}

/** An instant as a When in `tz`, rounded up to the minute. */
function fromInstant(ms: number, tz: string): When {
  const up = Math.ceil(ms / MIN_MS) * MIN_MS;
  return { wall: instantToWall(up, tz), tz, at: up };
}

const minuteOfDay = (ms: number, tz: string): number => {
  const w = instantToWall(ms, tz);
  return +w.slice(11, 13) * 60 + +w.slice(14, 16);
};

// ──────────────────────────────────────────────────────────────── presets

export type PresetId = 'later' | 'tomorrow' | 'weekend' | 'nextweek';
export interface Preset { id: PresetId; when: When }

/** The next `dow` (0 = Sunday) strictly after `day`. */
const nextDow = (day: number, dow: number): number => day + (((dow - dowOf(day) + 7) % 7) || 7);

/**
 * The picker's quick choices, in the viewer's zone. Later today is three
 * hours on, on the hour, and only while that is still this evening (by
 * 21:00). This weekend is Saturday morning, offered Monday to Friday. Next
 * week is Monday morning.
 */
export function presets(now: number, tz: string): Preset[] {
  const today = dayOfInstant(now, tz);
  const out: Preset[] = [];
  const later = Math.ceil((minuteOfDay(now, tz) + 180) / 60) * 60;
  if (later <= 21 * 60) out.push({ id: 'later', when: at(today, later, tz) });
  out.push({ id: 'tomorrow', when: at(today + 1, MORNING, tz) });
  const dow = dowOf(today);
  if (dow >= 1 && dow <= 5) out.push({ id: 'weekend', when: at(nextDow(today, 6), MORNING, tz) });
  out.push({ id: 'nextweek', when: at(nextDow(today, 1), MORNING, tz) });
  return out;
}

// ───────────────────────────────────────────────────────────────── parser

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
};
const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10,
  nov: 11, november: 11, dec: 12, december: 12,
};
const PARTS: Record<string, number> = { morning: MORNING, afternoon: AFTERNOON, evening: EVENING, night: TONIGHT, noon: NOON };
const FILLER = new Set(['at', 'on', 'by', 'until', 'till', 'til', 'the', 'of', 'this']);

type Unit = 'min' | 'hour' | 'day' | 'week' | 'month';
const UNITS: Record<string, Unit> = {
  m: 'min', min: 'min', mins: 'min', minute: 'min', minutes: 'min',
  h: 'hour', hr: 'hour', hrs: 'hour', hour: 'hour', hours: 'hour',
  d: 'day', day: 'day', days: 'day',
  w: 'week', wk: 'week', wks: 'week', week: 'week', weeks: 'week',
  mo: 'month', mos: 'month', month: 'month', months: 'month',
};

/** "9", "9am", "9:30", "9:30pm", "21:00", "noon". Minutes of the day, and
 *  whether am/pm or a 24-hour form settled which half of the day it is. */
function readTime(tok: string): { min: number; sure: boolean } | null {
  if (tok === 'noon') return { min: NOON, sure: true };
  const m = /^(\d{1,2})(?::(\d{2}))?(am|pm|a|p)?$/.exec(tok);
  if (!m) return null;
  let h = +m[1];
  const mi = m[2] === undefined ? 0 : +m[2];
  if (mi > 59) return null;
  const ap = m[3]?.[0];
  if (ap) {
    if (h < 1 || h > 12) return null;
    if (h === 12) h = 0;
    if (ap === 'p') h += 12;
    return { min: h * 60 + mi, sure: true };
  }
  if (h > 23) return null;
  // a bare number is an hour of the day only with a colon or on its own
  return { min: h * 60 + mi, sure: h === 0 || h >= 13 || m[1].length === 2 && m[1][0] === '0' };
}

/** A bare hour with no am or pm, read the way people say it: 1 to 7 is the
 *  afternoon or evening ("at 3"), 8 to 12 the morning or noon; in the evening
 *  words ("tonight at 9") it is always the evening. */
function settle(min: number, sure: boolean, evening: boolean): number {
  if (sure) return min;
  const h = Math.floor(min / 60);
  if (evening && h < 12) return min + 12 * 60;
  if (h >= 1 && h <= 7) return min + 12 * 60;
  return min;
}

/**
 * Read a time a person typed, relative to `now` in the zone `tz`. Null when
 * any of it is not understood. The result may be in the past ("today 9am" in
 * the afternoon): check `at` against `now`.
 */
export function parseWhen(text: string, now: number, tz: string): When | null {
  let s = String(text ?? '').toLowerCase().trim();
  if (!s || s.length > 80) return null;
  s = s.replace(/[,.](?!\d)/g, ' ').replace(/\s+/g, ' ').trim();
  const today = dayOfInstant(now, tz);

  // ISO: 2026-12-24, 2026-12-24T09:30, 2026-12-24 9am
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[t ](.+))?$/.exec(s);
  if (iso) {
    const y = +iso[1], mo = +iso[2], d = +iso[3];
    if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
    let min = MORNING;
    if (iso[4] !== undefined) {
      const tm = readTime(iso[4].replace(/\s+(am|pm)$/, '$1').replace(/^at /, ''));
      if (!tm) return null;
      min = settle(tm.min, tm.sure, false);
    }
    return at(dayFromCivil(y, mo, d), min, tz);
  }

  // join "9 am" into "9am"; split "2h" / "3days" into number and unit
  s = s.replace(/(\d)\s+(am|pm|a\.m|p\.m)\b/g, '$1$2').replace(/\b(\d+)([a-z]+)\b/g, (all, n: string, u: string) => (UNITS[u] ? `${n} ${u}` : all));
  const words = s.split(' ');

  // a duration: [in] N unit [time]
  {
    let i = 0;
    if (words[i] === 'in') i++;
    const n = words[i] === 'a' || words[i] === 'an' ? 1 : /^\d{1,4}$/.test(words[i] ?? '') ? +words[i] : NaN;
    const unit = UNITS[words[i + 1] ?? ''];
    if (Number.isFinite(n) && unit) {
      const rest = words.slice(i + 2).filter((w) => !FILLER.has(w));
      if (unit === 'min' || unit === 'hour') {
        if (rest.length || n === 0) return null;
        return fromInstant(now + n * (unit === 'min' ? MIN_MS : HOUR_MS), tz);
      }
      let day = unit === 'day' ? today + n : unit === 'week' ? today + 7 * n : addMonths(today, n);
      if (n === 0) day = today;
      let min = MORNING;
      if (rest.length === 1) {
        const p = PARTS[rest[0]];
        const tm = p === undefined ? readTime(rest[0]) : { min: p, sure: true };
        if (!tm) return null;
        min = settle(tm.min, tm.sure, false);
      } else if (rest.length) return null;
      return at(day, min, tz);
    }
  }

  // a day and/or a time of day, in either order, with filler words between
  let day: number | null = null;
  let dayDefault = MORNING;
  let evening = false;
  let time: { min: number; sure: boolean } | null = null;
  let part: number | null = null;
  const setDay = (d: number, def = MORNING): boolean => { if (day !== null) return false; day = d; dayDefault = def; return true; };
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (FILLER.has(w)) continue;
    if (w === 'today') { if (!setDay(today, EVENING)) return null; continue; }
    if (w === 'tonight') { if (!setDay(today, TONIGHT)) return null; evening = true; continue; }
    if (w === 'tomorrow' || w === 'tmrw' || w === 'tmr' || w === 'tom') { if (!setDay(today + 1)) return null; continue; }
    if (w === 'weekend') {
      // on a Saturday, this weekend is tomorrow; on a Sunday, the next one
      const dow = dowOf(today);
      if (!setDay(dow === 6 ? today + 1 : nextDow(today, 6))) return null;
      continue;
    }
    if (w === 'next') {
      const nx = words[i + 1];
      if (nx === 'week') { if (!setDay(nextDow(today, 1))) return null; i++; continue; }
      if (nx === 'month') {
        const [y, m] = civilFromDay(today);
        if (!setDay(dayFromCivil(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1))) return null;
        i++; continue;
      }
      if (nx === 'weekend') { if (!setDay(nextDow(today, 6))) return null; i++; continue; }
      if (nx !== undefined && WEEKDAYS[nx] !== undefined) continue;   // "next mon" reads as "mon"
      return null;
    }
    if (WEEKDAYS[w] !== undefined) { if (!setDay(nextDow(today, WEEKDAYS[w]))) return null; continue; }
    const mon = MONTHS[w];
    const num = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(w);
    if (mon !== undefined || (num && MONTHS[words[i + 1] ?? ''] !== undefined)) {
      // "dec 24", "dec 24th 2027", "24 dec"
      let m: number, d: number;
      if (mon !== undefined) {
        const dn = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(words[i + 1] ?? '');
        if (!dn) return null;
        m = mon; d = +dn[1]; i += 1;
      } else { m = MONTHS[words[i + 1]]; d = +num![1]; i += 1; }
      let y = civilFromDay(today)[0];
      const yr = /^(\d{4})$/.exec(words[i + 1] ?? '');
      if (yr) { y = +yr[1]; i += 1; }
      if (d < 1 || d > daysInMonth(y, m)) return null;
      let dd = dayFromCivil(y, m, d);
      if (!yr && dd < today) {
        y += 1;
        if (d > daysInMonth(y, m)) return null;
        dd = dayFromCivil(y, m, d);
      }
      if (!setDay(dd)) return null;
      continue;
    }
    if (PARTS[w] !== undefined) {
      if (part !== null) return null;
      part = PARTS[w];
      if (w === 'evening' || w === 'night' || w === 'afternoon') evening = true;
      continue;
    }
    if (w === 'midnight') return null;
    const tm = readTime(w);
    if (tm) { if (time) return null; time = tm; continue; }
    return null;
  }
  if (day === null && time === null && part === null) return null;
  let min = time ? settle(time.min, time.sure, evening) : part ?? dayDefault;
  if (time && part !== null && !time.sure && part >= AFTERNOON) min = settle(time.min, false, true);
  if (day === null) {
    // a time on its own is the next time the clock shows it
    const t0 = at(today, min, tz);
    return t0.at > now ? t0 : at(today + 1, min, tz);
  }
  return at(day, min, tz);
}

// ─────────────────────────────────────────────────── a conversation's state

const WALL = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d$/;
export const isWall = (v: unknown): v is string => typeof v === 'string' && WALL.test(v);


/** Who wrote a message: the viewer (their address, Sent, Drafts) or not. */
export type IsMine = (m: StoredMessage, f: Folder) => boolean;
export const mineBy = (me: string): IsMine => (m, f) =>
  !!m.flags.draft || f.role === 'sent' || f.role === 'drafts' || (!!me && m.sum.from.toLowerCase() === me.toLowerCase());

function field<K extends 'snooze' | 'remind' | 'later' | 'back'>(th: Thread, k: K): NonNullable<StoredMessage[K]> | null {
  for (let i = th.items.length - 1; i >= 0; i--) {
    const it = th.items[i];
    if (isApart(it.folder)) continue;
    const v = it.msg[k];
    if (v) return v as NonNullable<StoredMessage[K]>;
  }
  return null;
}
export const snoozeOf = (th: Thread): Timed | null => field(th, 'snooze');
export const remindOf = (th: Thread): Timed | null => field(th, 'remind');
export const laterOf = (th: Thread): Later | null => field(th, 'later');
export const backOf = (th: Thread): Back | null => field(th, 'back');

/** Snoozed and not yet due: out of the inbox. */
export const snoozedNow = (th: Thread, now: number): boolean => { const s = snoozeOf(th); return !!s && instantOf(s) > now; };

/** Has someone other than the viewer written in the conversation since
 *  `since`? Judged by when a message reached the file (`added`), never by the
 *  Date its sender wrote: a stranger's clock, or a message dated next year,
 *  must not end a snooze the moment it is set. */
export function repliedSince(th: Thread, since: number, mine: IsMine): boolean {
  return th.items.some((it) => !isApart(it.folder) && !mine(it.msg, it.folder) && it.msg.added > since);
}

/** Where a conversation sorts in the inbox: when it came back, if it did (or
 *  when its snooze ended, if the check has not run since). */
export function inboxKey(th: Thread, now: number): number {
  const s = snoozeOf(th);
  const due = s ? instantOf(s) : Infinity;
  return Math.max(th.latest, backOf(th)?.at ?? 0, due <= now ? due : 0);
}

/**
 * The inbox as the person sees it: the conversations with mail in it that are
 * not snoozed, and every conversation that came back by itself (a reminder
 * on mail that is only in Sent included), newest arrival or return first.
 */
export function inboxRows(inInbox: Thread[], all: Thread[], now: number): Thread[] {
  const seen = new Set<string>();
  const out: Thread[] = [];
  for (const th of inInbox) if (!snoozedNow(th, now)) { out.push(th); seen.add(th.id); }
  for (const th of all) if (!seen.has(th.id) && backOf(th) && th.items.some((it) => !isApart(it.folder))) out.push(th);
  return out.map((th, i) => ({ th, i, k: inboxKey(th, now) })).sort((a, b) => b.k - a.k || a.i - b.i).map((x) => x.th);
}

/** The Snoozed list: what is snoozed or waiting on a reply, soonest first. */
export function snoozedRows(all: Thread[], now: number): Thread[] {
  const due = (th: Thread): number => {
    const s = snoozeOf(th), r = remindOf(th);
    return Math.min(s ? instantOf(s) : Infinity, r ? instantOf(r) : Infinity);
  };
  return all.filter((th) => (snoozedNow(th, now) || !!remindOf(th)))
    .map((th) => ({ th, k: due(th) })).sort((a, b) => a.k - b.k).map((x) => x.th);
}

/** The Reply later stack, in the order things were put on it. */
export function laterRows(all: Thread[]): Thread[] {
  return all.filter((th) => laterOf(th)).map((th) => ({ th, k: laterOf(th)!.set })).sort((a, b) => a.k - b.k).map((x) => x.th);
}

// ───────────────────────────────────────────────────── coming back, by time

/** One conversation that time (or a reply) has acted on. */
export interface Wake {
  /** which field ends */
  field: 'snooze' | 'remind';
  /** 'back': it returns to the inbox with a marker; 'clear': it just ends (a reply came) */
  then: 'back' | 'clear';
  /** every message of the conversation */
  ids: string[];
  /** the newest message, which carries the marker */
  newest: string;
  at: number;
}

/**
 * What is due at `now`: snoozes whose time has come or that someone has
 * replied to, and reminders whose time has come (back, if no one replied;
 * cleared quietly if someone did).
 */
export function dueWakes(index: ThreadIndex, now: number, mine: IsMine): Wake[] {
  const out: Wake[] = [];
  for (const th of index.threads) {
    const ids = th.items.map((it) => it.msg.id);
    const newest = th.items[th.items.length - 1].msg.id;
    const s = snoozeOf(th);
    if (s) {
      const due = instantOf(s);
      if (due <= now) out.push({ field: 'snooze', then: 'back', ids, newest, at: due });
      else if (repliedSince(th, s.set, mine)) out.push({ field: 'snooze', then: 'back', ids, newest, at: now });
    }
    const r = remindOf(th);
    if (r) {
      const due = instantOf(r);
      if (due <= now) out.push({ field: 'remind', then: repliedSince(th, r.set, mine) ? 'clear' : 'back', ids, newest, at: due });
    }
  }
  return out;
}

/**
 * Apply wakes to a document. Safe on any copy of it (the store applies it to
 * its undo snapshots too, so no undo brings back a snooze time has ended): a
 * message only loses a field it has, and the marker goes on only where the
 * field was.
 */
export function applyWakes(doc: MailDoc, wakes: Wake[]): void {
  if (!wakes.length) return;
  const byId = new Map<string, StoredMessage>();
  for (const f of doc.folders) for (const m of f.messages) byId.set(m.id, m);
  for (const w of wakes) {
    let had = false;
    for (const id of w.ids) {
      const m = byId.get(id);
      if (m && m[w.field]) { delete m[w.field]; had = true; }
    }
    const n = byId.get(w.newest);
    if (had && n && w.then === 'back') n.back = { why: w.field, at: w.at };
  }
}

// ───────────────────────────────────────────────────── what the keys change

/** Set (or, with null, clear) a field on every message in `ids`. */
export function setField(doc: MailDoc, ids: Set<string>, k: 'snooze' | 'remind', v: Timed | null): void;
export function setField(doc: MailDoc, ids: Set<string>, k: 'later', v: Later | null): void;
export function setField(doc: MailDoc, ids: Set<string>, k: 'back', v: null): void;
export function setField(doc: MailDoc, ids: Set<string>, k: 'snooze' | 'remind' | 'later' | 'back', v: Timed | Later | null): void {
  for (const f of doc.folders) {
    for (const m of f.messages) {
      if (!ids.has(m.id)) continue;
      const x = m as unknown as Record<string, unknown>;
      if (v) x[k] = { ...v }; else delete x[k];
    }
  }
}

/**
 * Moving a conversation: wherever it goes, the "came back" marker has done
 * its job. Into Trash or Spam it also stops being snoozed, waited on or kept
 * for later: deleted mail never comes back by itself.
 */
export function onMove(doc: MailDoc, ids: Set<string>, destRole: string | undefined): void {
  setField(doc, ids, 'back', null);
  if (destRole === 'trash' || destRole === 'spam') {
    setField(doc, ids, 'snooze', null);
    setField(doc, ids, 'remind', null);
    setField(doc, ids, 'later', null);
  }
}

/** A time from a When, stamped with when it was set. */
export const timed = (w: When, now: number): Timed => ({ wall: w.wall, tz: w.tz, set: now });
