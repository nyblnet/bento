// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Working hours and "find a time", computed locally from the file. Pure (no
// DOM), so the rig runs it under node.
//
// THE RULES.
//  - Everything is an INSTANT interval [start, end) in ms. Working hours are
//    wall-clock ranges in a zone and become instants only through ical.ts
//    (zonedToInstant / dayStart), day by day, so a day the clocks change has
//    the hours it really has, and zones 30 or 45 minutes off the hour
//    (Kolkata, Kathmandu) land where their clocks say. The machine's zone is
//    never read: every zone is passed.
//  - Busy time is what the FILE knows. The owner is busy in every opaque,
//    non-cancelled event of every calendar they did not decline (recurrences
//    expanded by the engine). Anyone else is busy only in the events of the
//    file that name them as organiser, or as an attendee who did not decline:
//    an invitation received from them, a meeting both are in. That is
//    PARTIAL knowledge and the panel says so.
//  - An all-day event does not block time unless it says TRANSP:OPAQUE (a
//    holiday or a birthday must not hide a whole day); an event that says
//    TRANSP:TRANSPARENT never does.
//
// bento/mail's availability insert (availability.ts, a separate change) does
// slot arithmetic of its own; the two are meant to merge onto this module.

import { expand, instantToWall, zonedToInstant, type CalEvent } from './ical.ts';
import { dayOfInstant, dayStart, dowOf, wallMinutes, ymd, MIN_MS } from './callayout.ts';
import { WEEKDAYS, type MailDoc, type WorkHours } from './model.ts';

export type Iv = [number, number];

/** Monday to Friday, 09:00 to 17:00, in `tz` ('' = the viewer's zone). */
export function defaultHours(tz: string): WorkHours {
  const nine = (): Array<[string, string]> => [['09:00', '17:00']];
  return { tz, days: { mon: nine(), tue: nine(), wed: nine(), thu: nine(), fri: nine() } };
}

// ─────────────────────────────────────────────────────── interval algebra

/** Sorted, with overlapping and touching intervals joined; empty ones dropped. */
export function merge(list: readonly Iv[]): Iv[] {
  const s = list.filter((v) => v[1] > v[0]).map((v): Iv => [v[0], v[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Iv[] = [];
  for (const v of s) {
    const last = out.at(-1);
    if (last && v[0] <= last[1]) last[1] = Math.max(last[1], v[1]); else out.push(v);
  }
  return out;
}

/** `a` minus `b`. */
export function subtract(a: readonly Iv[], b: readonly Iv[]): Iv[] {
  const bb = merge(b);
  const out: Iv[] = [];
  for (const v of merge(a)) {
    let s = v[0];
    for (const x of bb) {
      if (x[1] <= s) continue;
      if (x[0] >= v[1]) break;
      if (x[0] > s) out.push([s, x[0]]);
      s = Math.max(s, x[1]);
      if (s >= v[1]) break;
    }
    if (s < v[1]) out.push([s, v[1]]);
  }
  return out;
}

/** Where `a` and `b` both are. */
export function intersect(a: readonly Iv[], b: readonly Iv[]): Iv[] {
  const aa = merge(a), bb = merge(b);
  const out: Iv[] = [];
  let i = 0, j = 0;
  while (i < aa.length && j < bb.length) {
    const s = Math.max(aa[i][0], bb[j][0]), e = Math.min(aa[i][1], bb[j][1]);
    if (e > s) out.push([s, e]);
    if (aa[i][1] < bb[j][1]) i++; else j++;
  }
  return out;
}

// ───────────────────────────────────────────────────────── working hours

/** The most days one call turns into intervals. */
const MAX_DAYS = 400;

/**
 * The working intervals of `hours` inside [from, to), as instants. A range is
 * read on the wall clock of `hours.tz` (or `fallbackTz` when that is ''), day
 * by day: on a day the clocks change, 09:00 to 17:00 is still 09:00 to 17:00
 * on the wall, and a range inside the skipped hour is empty.
 */
export function workIntervals(hours: WorkHours, from: number, to: number, fallbackTz: string): Iv[] {
  if (!(from < to)) return [];
  const z = hours.tz || fallbackTz || 'UTC';
  const d0 = dayOfInstant(from, z) - 1, d1 = Math.min(dayOfInstant(to, z) + 1, d0 + MAX_DAYS);
  if (Number.isNaN(d0) || Number.isNaN(d1)) return [];
  const out: Iv[] = [];
  for (let day = d0; day <= d1; day++) {
    const ranges = hours.days?.[WEEKDAYS[dowOf(day)]];
    if (!Array.isArray(ranges)) continue;
    for (const [a, b] of ranges) {
      const s = zonedToInstant(`${ymd(day)}T${a}`, z, z);
      const e = b === '24:00' ? dayStart(day + 1, z) : zonedToInstant(`${ymd(day)}T${b}`, z, z);
      if (Number.isFinite(s) && Number.isFinite(e) && e > s) out.push([Math.max(s, from), Math.min(e, to)]);
    }
  }
  return merge(out);
}

/** The parts of [from, to) outside the working hours: what the week grid shades. */
export function offHours(hours: WorkHours, from: number, to: number, fallbackTz: string): Iv[] {
  return subtract([[from, to]], workIntervals(hours, from, to, fallbackTz));
}

// ──────────────────────────────────────────────────────────────── busy time

const lower = (s: string): string => s.trim().toLowerCase();

/** The owner's own addresses: every account's. */
export function ownerAddresses(doc: MailDoc): Set<string> {
  const out = new Set<string>();
  for (const a of doc.accounts) if (typeof a.address === 'string' && a.address.includes('@')) out.add(lower(a.address));
  return out;
}

/** Does the event take time? TRANSP:TRANSPARENT never; all-day only with TRANSP:OPAQUE. */
export function blocksTime(ev: CalEvent): boolean {
  let transp = '';
  for (const p of ev.x ?? []) {
    if (Array.isArray(p) && typeof p[0] === 'string' && p[0].split(';')[0].trim().toUpperCase() === 'TRANSP') transp = String(p[1]).trim().toUpperCase();
  }
  if (transp === 'TRANSPARENT') return false;
  if (ev.allDay) return transp === 'OPAQUE';
  return true;
}

/** Leave this event out (the one being scheduled). */
export interface Exclude { id?: string; uid?: string }

const MAX_PER_EVENT = 500;

/**
 * Busy intervals inside [from, to): `owner` for the mailbox owner, and one
 * list per address in `people` (lowercased keys), from what the file knows.
 * `known` counts, per address, the events that told us anything.
 */
export function gatherBusy(doc: MailDoc, people: readonly string[], from: number, to: number, viewerTz: string,
                           exclude: Exclude = {}): { owner: Iv[]; people: Map<string, Iv[]>; known: Map<string, number> } {
  const me = ownerAddresses(doc);
  const want = new Set(people.map(lower));
  const owner: Iv[] = [];
  const per = new Map<string, Iv[]>();
  const known = new Map<string, number>();
  for (const p of want) { per.set(p, []); known.set(p, 0); }
  for (const cal of doc.calendars) {
    for (const ev of cal.events) {
      if (ev.status === 'cancelled') continue;
      if ((exclude.id && ev.id === exclude.id) || (exclude.uid && ev.uid === exclude.uid)) continue;
      const who = new Set<string>();
      let ownerDeclined = false;
      if (ev.organizer?.addr) who.add(lower(ev.organizer.addr));
      for (const a of ev.attendees ?? []) {
        const addr = lower(a.addr);
        if (me.has(addr) && a.status === 'declined') ownerDeclined = true;
        if (a.status !== 'declined') who.add(addr);
      }
      const mine = [...who].filter((a) => want.has(a));
      for (const a of mine) known.set(a, (known.get(a) ?? 0) + 1);
      const forOwner = !ownerDeclined;
      if ((!forOwner && !mine.length) || !blocksTime(ev)) continue;
      for (const o of expand(ev, from, to, viewerTz, MAX_PER_EVENT)) {
        if (!(o.end > o.start)) continue;
        const iv: Iv = [Math.max(o.start, from), Math.min(o.end, to)];
        if (forOwner) owner.push(iv);
        for (const a of mine) per.get(a)!.push(iv);
      }
    }
  }
  const people2 = new Map<string, Iv[]>();
  for (const [k, v] of per) people2.set(k, merge(v));
  return { owner: merge(owner), people: people2, known };
}

/** A zone this engine can read in (an invitation can carry any TZID text). */
function knownZone(tz: string): boolean {
  if (tz === 'UTC') return true;
  if (!tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

/**
 * The zone a person seems to keep: the zone of the latest timed event in the
 * file they ORGANISED (an invitation from them carries their clock). '' when
 * the file does not say, or names a zone this engine does not know.
 */
export function personZone(doc: MailDoc, addr: string, exclude: Exclude = {}): string {
  const a = lower(addr);
  let best = '', stamp = '';
  for (const cal of doc.calendars) {
    for (const ev of cal.events) {
      if ((exclude.id && ev.id === exclude.id) || (exclude.uid && ev.uid === exclude.uid)) continue;
      if (ev.allDay || !ev.tz || !knownZone(ev.tz) || !ev.organizer?.addr || lower(ev.organizer.addr) !== a) continue;
      const s = ev.stamp || ev.start;
      if (!best || s >= stamp) { best = ev.tz; stamp = s; }
    }
  }
  return best;
}

// ───────────────────────────────────────────────────────────────── slots

/** The first instant at or after `ms` whose wall clock in `tz` is on a multiple of `step` minutes. */
export function alignUp(ms: number, stepMin: number, tz: string): number {
  const m = Math.ceil(ms / MIN_MS) * MIN_MS;
  const step = Math.max(1, Math.floor(stepMin));
  const wm = wallMinutes(instantToWall(m, tz));
  if (Number.isNaN(wm)) return m;
  const want = Math.ceil(wm / step) * step;
  let r = m + (want - wm) * MIN_MS;
  // a clock change between m and r: read again from r
  const wr = wallMinutes(instantToWall(r, tz));
  if (wr % step !== 0) r += (Math.ceil(wr / step) * step - wr) * MIN_MS;
  return Math.max(r, m);
}

export interface SlotOpts {
  /** minutes the meeting lasts */
  durMin: number;
  /** slots start on multiples of this many minutes of `alignTz`'s wall clock */
  stepMin: number;
  alignTz: string;
  /** no slot starts before this instant */
  notBefore: number;
  limit: number;
}

/** Start instants of the slots that fit entirely inside `free`, in order. */
export function slotsIn(free: readonly Iv[], o: SlotOpts): number[] {
  const out: number[] = [];
  const dur = Math.max(1, o.durMin) * MIN_MS;
  const step = Math.max(5, o.stepMin);
  for (const [s, e] of merge(free)) {
    if (e <= o.notBefore) continue;
    let c = alignUp(Math.max(s, o.notBefore), step, o.alignTz);
    let guard = 0;
    while (c + dur <= e && out.length < o.limit && guard++ < 5000) {
      out.push(c);
      c = alignUp(c + step * MIN_MS, step, o.alignTz);
    }
    if (out.length >= o.limit) break;
  }
  return out;
}

export interface FindInput {
  doc: MailDoc;
  /** the attendees' addresses (the owner's own are ignored) */
  people: readonly string[];
  from: number;
  /** how many days on from `from` to look */
  days: number;
  durMin: number;
  stepMin: number;
  viewerTz: string;
  exclude?: Exclude;
  /** also keep within 09:00 to 17:00, Monday to Friday, in each attendee's known zone */
  theirHours?: boolean;
  limit?: number;
}

export interface PersonInfo { addr: string; zone: string; known: number; busy: Iv[] }

export interface FindResult {
  slots: Iv[];
  /** the owner's working intervals over the window */
  work: Iv[];
  owner: Iv[];
  people: PersonInfo[];
  /** working hours were set in the file (else Monday to Friday 09:00 to 17:00 was assumed) */
  hoursSet: boolean;
}

/** The next free slots for everyone, within the owner's working hours. */
export function findTimes(inp: FindInput): FindResult {
  const to = inp.from + Math.max(1, Math.min(60, inp.days)) * 86400000;
  const hours = inp.doc.workHours ?? defaultHours('');
  const me = ownerAddresses(inp.doc);
  const addrs = [...new Set(inp.people.map(lower))].filter((a) => a && !me.has(a));
  let work = workIntervals(hours, inp.from, to, inp.viewerTz);
  const busy = gatherBusy(inp.doc, addrs, inp.from, to, inp.viewerTz, inp.exclude);
  const people: PersonInfo[] = addrs.map((a) => ({
    addr: a, zone: personZone(inp.doc, a, inp.exclude), known: busy.known.get(a) ?? 0, busy: busy.people.get(a) ?? [],
  }));
  if (inp.theirHours) for (const p of people) if (p.zone) work = intersect(work, workIntervals(defaultHours(p.zone), inp.from, to, p.zone));
  const all = merge([...busy.owner, ...people.flatMap((p) => p.busy)]);
  const free = subtract(work, all);
  const starts = slotsIn(free, {
    durMin: inp.durMin, stepMin: inp.stepMin, alignTz: hours.tz || inp.viewerTz, notBefore: inp.from, limit: inp.limit ?? 12,
  });
  return {
    slots: starts.map((s): Iv => [s, s + Math.max(1, inp.durMin) * MIN_MS]),
    work, owner: busy.owner, people, hoursSet: !!inp.doc.workHours,
  };
}
