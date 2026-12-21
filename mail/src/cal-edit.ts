// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What an edit does to an event: the repeat presets and their RRULE text, and
// the two ways a change lands on a recurring event ("this event" as an
// override or an exclusion, "all events" on the master). Pure (no DOM).
//
// Every time here is WALL time in the event's own zone. Moving a series moves
// its wall clock; no instant is stored.

import type { CalEvent, Attendee } from './ical.ts';
import { civilFromDay, dayFromCivil, dayOfWall, daysInMonth, dowOf, wallMinutes, wallFromMinutes, ymd } from './callayout.ts';

const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const WEEKDAYS = 'MO,TU,WE,TH,FR';

export type RepeatKind = 'none' | 'daily' | 'weekly' | 'weekdays' | 'monthly' | 'monthly-nth' | 'yearly' | 'custom';
export type RepeatEnd = { kind: 'never' } | { kind: 'until'; date: string } | { kind: 'count'; n: number };
export interface Repeat { kind: RepeatKind; end: RepeatEnd; custom: string }

/** Which weekday of its month a day is: `2TH`, or `-1FR` for a fifth one (always the last). */
export function nthWeekday(day: number): string {
  const [y, m, d] = civilFromDay(day);
  const n = Math.floor((d - 1) / 7) + 1;
  const last = d + 7 > daysInMonth(y, m);
  return `${n >= 5 && last ? -1 : n}${WD[dowOf(day)]}`;
}

function endPart(end: RepeatEnd): string {
  if (end.kind === 'until' && /^\d{4}-\d{2}-\d{2}$/.test(end.date)) return `;UNTIL=${end.date.replace(/-/g, '')}`;
  if (end.kind === 'count' && end.n >= 1) return `;COUNT=${Math.min(9999, Math.floor(end.n))}`;
  return '';
}

/** The RRULE for a repeat choice on an event starting on `startDay`; '' for none. */
export function buildRule(r: Repeat, startDay: number): string {
  switch (r.kind) {
    case 'none': return '';
    case 'custom': return r.custom.trim().replace(/^RRULE:/i, '');
    case 'daily': return 'FREQ=DAILY' + endPart(r.end);
    case 'weekly': return 'FREQ=WEEKLY' + endPart(r.end);
    case 'weekdays': return `FREQ=WEEKLY;BYDAY=${WEEKDAYS}` + endPart(r.end);
    case 'monthly': return 'FREQ=MONTHLY' + endPart(r.end);
    case 'monthly-nth': return `FREQ=MONTHLY;BYDAY=${nthWeekday(startDay)}` + endPart(r.end);
    case 'yearly': return 'FREQ=YEARLY' + endPart(r.end);
  }
}

function parts(rrule: string): Map<string, string> | null {
  const out = new Map<string, string>();
  for (const p of rrule.trim().replace(/^RRULE:/i, '').split(';')) {
    if (!p) continue;
    const i = p.indexOf('=');
    if (i < 1) return null;
    const k = p.slice(0, i).toUpperCase();
    if (out.has(k)) return null;
    out.set(k, p.slice(i + 1).toUpperCase());
  }
  return out;
}

/** Read a rule back into the editor's choices. Anything the presets cannot say is 'custom', kept verbatim. */
export function readRule(rrule: string | undefined, startDay: number): Repeat {
  const none: Repeat = { kind: 'none', end: { kind: 'never' }, custom: '' };
  if (!rrule) return none;
  const custom: Repeat = { kind: 'custom', end: { kind: 'never' }, custom: rrule };
  const p = parts(rrule);
  if (!p) return custom;
  let end: RepeatEnd = { kind: 'never' };
  const count = p.get('COUNT'), until = p.get('UNTIL');
  if (count !== undefined && until !== undefined) return custom;
  if (count !== undefined) {
    if (!/^\d{1,4}$/.test(count) || +count < 1) return custom;
    end = { kind: 'count', n: +count };
  }
  if (until !== undefined) {
    const m = /^(\d{4})(\d{2})(\d{2})(?:T\d{6}Z?)?$/.exec(until);
    if (!m) return custom;
    end = { kind: 'until', date: `${m[1]}-${m[2]}-${m[3]}` };
  }
  for (const k of ['COUNT', 'UNTIL', 'WKST']) p.delete(k);
  if (p.get('INTERVAL') === '1') p.delete('INTERVAL');
  const freq = p.get('FREQ');
  p.delete('FREQ');
  const [, month, dom] = civilFromDay(startDay);
  const only = (...keys: string[]) => p.size === keys.length && keys.every((k) => p.has(k));
  let kind: RepeatKind = 'custom';
  if (freq === 'DAILY' && p.size === 0) kind = 'daily';
  else if (freq === 'WEEKLY' && p.size === 0) kind = 'weekly';
  else if (freq === 'WEEKLY' && only('BYDAY')) {
    const days = p.get('BYDAY')!.split(',').sort().join(',');
    if (days === WD[dowOf(startDay)]) kind = 'weekly';
    else if (days === WEEKDAYS.split(',').sort().join(',')) kind = 'weekdays';
  } else if (freq === 'MONTHLY' && p.size === 0) kind = 'monthly';
  else if (freq === 'MONTHLY' && only('BYMONTHDAY') && p.get('BYMONTHDAY') === String(dom)) kind = 'monthly';
  else if (freq === 'MONTHLY' && only('BYDAY')) {
    const v = p.get('BYDAY')!.replace(/^\+/, '');
    const n = Math.floor((dom - 1) / 7) + 1;
    if (v === nthWeekday(startDay) || v === `${n}${WD[dowOf(startDay)]}`) kind = 'monthly-nth';
  } else if (freq === 'YEARLY' && p.size === 0) kind = 'yearly';
  else if (freq === 'YEARLY' && (only('BYMONTH') || only('BYMONTH', 'BYMONTHDAY'))
    && p.get('BYMONTH') === String(month) && (p.get('BYMONTHDAY') ?? String(dom)) === String(dom)) kind = 'yearly';
  return kind === 'custom' ? custom : { kind, end, custom: '' };
}

/**
 * A series moved from `oldDay` to `newDay`: the parts of its rule that name
 * the old day follow it. A weekly rule's weekdays rotate, a monthly rule's
 * day of the month or nth weekday is re-read from the new date. Anything else
 * is left exactly as written.
 */
export function shiftRule(rrule: string, oldDay: number, newDay: number): string {
  if (!rrule || oldDay === newDay) return rrule;
  const p = parts(rrule);
  if (!p) return rrule;
  const freq = p.get('FREQ');
  const byDay = p.get('BYDAY');
  const set = (k: string, v: string) =>
    rrule.replace(/^RRULE:/i, '').split(';').map((s) => (s.toUpperCase().startsWith(k + '=') ? `${k}=${v}` : s)).join(';');
  if (freq === 'WEEKLY' && byDay && /^[A-Z]{2}(,[A-Z]{2})*$/.test(byDay)) {
    const shift = (((newDay - oldDay) % 7) + 7) % 7;
    if (!shift) return rrule;
    const idx = byDay.split(',').map((d) => WD.indexOf(d));
    if (idx.includes(-1)) return rrule;
    return set('BYDAY', idx.map((i) => (i + shift) % 7).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((i) => WD[i]).join(','));
  }
  if (freq === 'MONTHLY' && byDay && !p.has('BYMONTHDAY') && !p.has('BYSETPOS')) {
    const [, , dom] = civilFromDay(oldDay);
    const v = byDay.replace(/^\+/, '');
    if (v === nthWeekday(oldDay) || v === `${Math.floor((dom - 1) / 7) + 1}${WD[dowOf(oldDay)]}`) return set('BYDAY', nthWeekday(newDay));
    return rrule;
  }
  if (freq === 'MONTHLY' && !byDay && p.get('BYMONTHDAY') === String(civilFromDay(oldDay)[2])) {
    return set('BYMONTHDAY', String(civilFromDay(newDay)[2]));
  }
  if (freq === 'YEARLY' && !byDay && p.has('BYMONTH')) {
    const [, om, od] = civilFromDay(oldDay), [, nm, nd] = civilFromDay(newDay);
    if (p.get('BYMONTH') !== String(om)) return rrule;
    let out = set('BYMONTH', String(nm));
    if (p.get('BYMONTHDAY') === String(od)) out = out.split(';').map((s) => (s.toUpperCase().startsWith('BYMONTHDAY=') ? `BYMONTHDAY=${nd}` : s)).join(';');
    return out;
  }
  return rrule;
}

/** ISO 8601 duration for wall minutes: whole days for an all-day event. */
export function fmtDuration(minutes: number, allDay: boolean): string {
  if (allDay) return `P${Math.max(1, Math.round(minutes / 1440))}D`;
  const n = Math.max(0, Math.round(minutes));
  if (n === 0) return 'PT0M';
  const d = Math.floor(n / 1440), h = Math.floor((n % 1440) / 60), m = n % 60;
  return `P${d ? d + 'D' : ''}${h || m ? 'T' + (h ? h + 'H' : '') + (m ? m + 'M' : '') : ''}`;
}

/** A wall time moved by minutes, keeping its form (date, or date and time). */
export function shiftWall(wall: string, deltaMin: number): string {
  const m = wallMinutes(wall);
  if (Number.isNaN(m)) return wall;
  const dateOnly = wall.length === 10;
  return wallFromMinutes(dateOnly ? m + Math.round(deltaMin / 1440) * 1440 : m + deltaMin, dateOnly);
}

// ──────────────────────────────────────────────────────────── applying edits

/** What the editor (or a drag) wants an event to be. */
export interface EventPatch {
  title: string;
  location: string;
  notes: string;
  /** wall start of the event (or of the edited occurrence), in `tz` */
  start: string;
  dur: string;
  allDay: boolean;
  tz: string;
  /** the rule to store; only read when `ruleTouched` */
  rrule: string;
  ruleTouched: boolean;
  attendees?: Attendee[];
}

/** The occurrence an edit was made on: its key, and where it currently starts. */
export interface OccRef { key: string; wallStart: string }

/** The parts of an event an attendee's own calendar depends on. */
function schedule(ev: CalEvent): string {
  const ov: Record<string, unknown> = {};
  for (const k of Object.keys(ev.overrides || {}).sort()) {
    const o = ev.overrides![k];
    ov[k] = [o.start, o.dur, o.location, o.status];
  }
  return JSON.stringify([ev.start, ev.tz, ev.dur, ev.allDay, ev.rrule || '', [...(ev.exdates || [])].sort(), ov, ev.location || '']);
}

/** Run a change; when the event has attendees and its time, recurrence or location moved, bump `seq`. */
function withSeq(ev: CalEvent, change: () => void): void {
  const before = schedule(ev);
  change();
  if (ev.attendees && ev.attendees.length && schedule(ev) !== before) ev.seq = (Number.isFinite(ev.seq) ? ev.seq : 0) + 1;
}

const setOpt = <K extends 'location' | 'notes'>(ev: CalEvent, k: K, v: string): void => {
  if (v) ev[k] = v; else delete ev[k];
};

/** Is this event a series (so an edit must ask "this event" or "all events")? */
export const isSeries = (ev: CalEvent): boolean => !!ev.rrule || (Array.isArray(ev.rdates) && ev.rdates.length > 0);

/**
 * Apply a patch to the WHOLE event. For a series edited through one of its
 * occurrences, the patch's start is that occurrence's new start: the master
 * moves by the same amount on the wall clock, and its exclusions and
 * overrides move with it. A changed rule (or all-day switch) drops them, as
 * they name occurrences that may no longer exist.
 */
export function applyToAll(ev: CalEvent, occ: OccRef | null, p: EventPatch): void {
  withSeq(ev, () => {
    const oldStart = ev.start;
    const allDayChanged = ev.allDay !== p.allDay;
    const staysSeries = isSeries(ev) && (!p.ruleTouched || !!p.rrule);
    let delta = 0;
    if (occ && staysSeries && !allDayChanged) {
      delta = wallMinutes(p.start) - wallMinutes(occ.wallStart);
      if (Number.isNaN(delta)) delta = 0;
      ev.start = shiftWall(ev.start, delta);
    } else {
      ev.start = p.start;
    }
    ev.allDay = p.allDay;
    ev.dur = p.dur;
    ev.tz = p.allDay ? '' : p.tz;
    ev.title = p.title;
    setOpt(ev, 'location', p.location);
    setOpt(ev, 'notes', p.notes);
    if (p.attendees) { if (p.attendees.length) ev.attendees = p.attendees; else delete ev.attendees; }
    const rule = p.ruleTouched ? p.rrule : shiftRule(ev.rrule || '', dayOfWall(oldStart), dayOfWall(ev.start));
    if (rule) ev.rrule = rule; else delete ev.rrule;
    if (p.ruleTouched || allDayChanged) {
      delete ev.exdates;
      delete ev.overrides;
      if (!rule) delete ev.rdates;
    } else if (delta !== 0) {
      if (ev.exdates) ev.exdates = ev.exdates.map((x) => shiftWall(x, delta));
      if (ev.rdates) ev.rdates = ev.rdates.map((x) => shiftWall(x, delta));
      if (ev.overrides) {
        const next: NonNullable<CalEvent['overrides']> = {};
        for (const k of Object.keys(ev.overrides)) {
          const o = { ...ev.overrides[k] };
          if (o.start) o.start = shiftWall(o.start, delta);
          next[shiftWall(k, delta)] = o;
        }
        ev.overrides = next;
      }
    }
  });
}

/** Apply a patch to ONE occurrence of a series: an override keyed by the occurrence's original start. */
export function applyToOne(ev: CalEvent, occ: OccRef, p: EventPatch): void {
  withSeq(ev, () => {
    const was = ev.overrides?.[occ.key];
    const o: NonNullable<CalEvent['overrides']>[string] = {};
    if (was?.status) o.status = was.status;
    if (p.title !== ev.title) o.title = p.title;
    if (p.start !== occ.key) o.start = p.start;
    if (p.dur !== ev.dur) o.dur = p.dur;
    if (p.location !== (ev.location || '')) o.location = p.location;
    if (p.notes !== (ev.notes || '')) o.notes = p.notes;
    const overrides = { ...(ev.overrides || {}) };
    if (Object.keys(o).length) overrides[occ.key] = o; else delete overrides[occ.key];
    if (Object.keys(overrides).length) ev.overrides = overrides; else delete ev.overrides;
  });
}

/** Remove ONE occurrence of a series: an exclusion, and its override goes with it. */
export function deleteOne(ev: CalEvent, key: string): void {
  withSeq(ev, () => {
    const ex = new Set(ev.exdates || []);
    ex.add(key);
    ev.exdates = [...ex].sort();
    if (ev.overrides && key in ev.overrides) {
      const overrides = { ...ev.overrides };
      delete overrides[key];
      if (Object.keys(overrides).length) ev.overrides = overrides; else delete ev.overrides;
    }
  });
}

/** The patch that changes nothing: the event as it is, seen through one occurrence. */
export function patchOf(ev: CalEvent, occ: { key: string; wallStart: string } | null, durOverride?: string): EventPatch {
  const o = occ ? ev.overrides?.[occ.key] : undefined;
  return {
    title: o?.title ?? ev.title,
    location: o?.location ?? ev.location ?? '',
    notes: o?.notes ?? ev.notes ?? '',
    start: occ ? occ.wallStart : ev.start,
    dur: durOverride ?? o?.dur ?? ev.dur,
    allDay: ev.allDay, tz: ev.tz,
    rrule: ev.rrule || '', ruleTouched: false,
  };
}

/** The first day of the month after `day`'s, as 'YYYY-MM-DD' (a default "repeat until"). */
export function monthsOn(day: number, n: number): string {
  const [y, m, d] = civilFromDay(day);
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12), nm = (idx % 12) + 1;
  return ymd(dayFromCivil(ny, nm, Math.min(d, daysInMonth(ny, nm))));
}
