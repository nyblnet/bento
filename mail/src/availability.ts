// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Share availability: the free time in the next working days, from the
// document's calendars, as plain lines a person pastes into a message.
//
//   Mon 29 Dec: 10:00–11:30, 14:00–17:00 (Europe/Berlin)
//
// Pure: no DOM, no clock, no machine zone. Every instant comes from the
// engine (ical.ts) with the viewer's zone passed explicitly, and working
// hours are WALL times in that zone, so a day the clocks change on still has
// its 09:00 and its 17:00 where the wall says.
//
// What is busy:
//  - every timed occurrence, except an event marked TRANSP:TRANSPARENT
//    ("show me as free"), a cancelled one, and one the viewer declined (an
//    attendee whose address is one of `me` with PARTSTAT=DECLINED);
//  - an all-day event only when it is marked TRANSP:OPAQUE. All-day entries
//    are mostly markers (a birthday, a holiday elsewhere, "Offsite"), and
//    calendars write them as free unless told otherwise.
//
// Today counts as a working day only while some of its working hours are
// still ahead (from now, rounded up to the next half hour). Slots shorter
// than `minSlot` are not offered. Events are hostile input: expansion is
// bounded per event and in total.

import { expand, instantToWall, zonedToInstant, type CalEvent } from './ical.ts';
import { dayOfWall, dowOf, wallMinutes, ymd } from './callayout.ts';
import { workIntervals } from './findtime.ts';
import type { WorkHours } from './model.ts';

export interface AvailabilityOptions {
  /** the instant now */
  now: number
  /** the viewer's zone: working hours are read in it */
  tz: string
  /** how many working days to offer (default 5) */
  days?: number
  /** the owner's own working hours, when the file has them: used instead of the three below */
  hours?: WorkHours
  /** working hours, minutes after midnight on the wall (default 9:00 to 17:00) */
  workStart?: number
  workEnd?: number
  /** working weekdays, 0 = Sunday (default Monday to Friday) */
  workdays?: number[]
  /** the shortest slot offered, minutes (default 30) */
  minSlot?: number
  /** the viewer's own addresses, for "declined" */
  me?: string[]
}

export interface Slot { start: number; end: number }
export interface DayFree { day: number; slots: Slot[] }

const MIN = 60000;
const MAX_OCC_PER_EVENT = 200;
const MAX_BUSY = 20000;

function prop(ev: CalEvent, name: string): string {
  if (!Array.isArray(ev.x)) return '';
  const re = new RegExp(`^${name}(?:;|$)`, 'i');
  for (const pair of ev.x) if (Array.isArray(pair) && re.test(String(pair[0]))) return String(pair[1] ?? '').trim().toUpperCase();
  return '';
}

/** Does this event make its time busy for the viewer? */
export function isBusy(ev: CalEvent, me: string[] = []): boolean {
  if (!ev || ev.status === 'cancelled') return false;
  const transp = prop(ev, 'TRANSP');
  if (transp === 'TRANSPARENT') return false;
  if (ev.allDay && transp !== 'OPAQUE') return false;
  const mine = new Set(me.map((a) => a.trim().toLowerCase()).filter(Boolean));
  if (mine.size && Array.isArray(ev.attendees) && ev.attendees.some((a) => a && mine.has(String(a.addr).toLowerCase()) && a.status === 'declined')) return false;
  return true;
}

const pad = (n: number): string => String(n).padStart(2, '0');
const at = (day: number, min: number, tz: string): number => zonedToInstant(`${ymd(day)}T${pad(Math.floor(min / 60))}:${pad(min % 60)}`, tz, tz);

/** The free slots in the next working days. Days with no free slot are listed with none. */
export function freeTime(events: CalEvent[], o: AvailabilityOptions): DayFree[] {
  const tz = o.tz;
  const want = Math.max(1, Math.min(30, Math.floor(o.days ?? 5)));
  const ws = o.workStart ?? 9 * 60, we = o.workEnd ?? 17 * 60;
  const workdays = o.workdays ?? [1, 2, 3, 4, 5];
  const minSlot = Math.max(5, o.minSlot ?? 30);
  if (!o.hours && (!(we > ws) || !workdays.length)) return [];

  const nowWall = instantToWall(o.now, tz);
  const today = dayOfWall(nowWall);
  const nowMin = wallMinutes(nowWall) - today * 1440;
  const from = Math.ceil(nowMin / 30) * 30;

  // the working windows, as instants
  const working = (d: number): Slot[] => (o.hours
    ? workIntervals(o.hours, at(d, 0, tz), at(d + 1, 0, tz), tz).map(([start, end]) => ({ start, end }))
    : workdays.includes(dowOf(d)) ? [{ start: at(d, ws, tz), end: at(d, we, tz) }] : []);
  const windows: Array<{ day: number; spans: Slot[] }> = [];
  for (let d = today; windows.length < want && d < today + 120; d++) {
    // today from the next half hour; nothing of it is left when that is midnight
    if (d === today && from >= 1440) continue;
    const first = d === today ? at(d, from, tz) : -Infinity;
    const spans = working(d).map((w) => ({ start: Math.max(w.start, first), end: w.end })).filter((w) => w.end > w.start);
    if (spans.length) windows.push({ day: d, spans });
  }
  if (!windows.length) return [];
  const lo = windows[0].spans[0].start, hi = windows[windows.length - 1].spans.at(-1)!.end;

  const busy: Slot[] = [];
  for (const ev of events) {
    if (busy.length >= MAX_BUSY) break;
    if (!isBusy(ev, o.me)) continue;
    for (const occ of expand(ev, lo, hi, tz, MAX_OCC_PER_EVENT)) {
      if (occ.end > occ.start && occ.end > lo && occ.start < hi) busy.push({ start: occ.start, end: occ.end });
    }
  }
  busy.sort((a, b) => a.start - b.start);

  return windows.map(({ day, spans }) => ({ day, slots: spans.flatMap((w) => {
    const slots: Slot[] = [];
    let cur = w.start;
    for (const b of busy) {
      if (b.end <= cur) continue;
      if (b.start >= w.end) break;
      if (b.start > cur && b.start - cur >= minSlot * MIN) slots.push({ start: cur, end: Math.min(b.start, w.end) });
      cur = Math.max(cur, b.end);
      if (cur >= w.end) break;
    }
    if (w.end > cur && w.end - cur >= minSlot * MIN) slots.push({ start: cur, end: w.end });
    return slots;
  }) }));
}

/** The lines to paste: one per day that has a free slot. */
export function availabilityLines(free: DayFree[], tz: string, fmt: { day(day: number): string; time(ms: number): string }): string[] {
  return free.filter((d) => d.slots.length)
    .map((d) => `${fmt.day(d.day)}: ${d.slots.map((s) => `${fmt.time(s.start)}–${fmt.time(s.end)}`).join(', ')} (${tz})`);
}
