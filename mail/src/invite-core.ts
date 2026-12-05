// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The invitation rules, with no DOM: what a message's calendar part is, judged
// against the calendars in the document, and what else is on that day.
//
// Trust rules, because an invitation is mail from anyone:
//   - Nothing is added to a calendar until the person answers.
//   - A change or a cancellation to an event already in a calendar is offered
//     only when the message is FROM the stored organiser, for the same UID,
//     with a sequence that is not lower. EVERY stored copy must allow it, and
//     an event with no organiser (one the person made) allows nobody.
//   - The organiser cannot be changed by a message, and a message about one
//     date of a series never changes or removes the whole series.
//   - `From` is not proof: these rules stop a stranger who knows a UID, not a
//     forged sender. The card says who it is from and the person decides.

import type { Calendar, MailDoc } from './model.ts';
import type { ParsedMessage } from './mime.ts';
import { parseIcs, expand, zonedToInstant, instantToWall, addDuration, type CalEvent } from './ical.ts';

export interface Invitation {
  method: string;
  event: CalEvent;
  /** the copy already in a calendar, if any */
  stored: CalEvent | null;
  storedIn: Calendar | null;
  /** may this message change the stored copy? */
  trusted: boolean;
  /** why not, as a fixed English sentence, or '' */
  refusal: string;
  /** a newer version of the stored copy (a higher sequence) */
  newer: boolean;
}

/** Which date of a series this is alone, or '' for a whole event. A file that
 *  holds only the changed date gives an event that remembers it in `x`. */
function oneDate(ev: CalEvent): string {
  const hit = (ev.x ?? []).find(([name]) => /^RECURRENCE-ID(?:;|$)/i.test(name));
  return hit ? `${hit[0]}:${hit[1]}` : '';
}

/** Why `event` from `sender` may not replace or remove `stored`, or ''. */
function refusalFor(stored: CalEvent, event: CalEvent, sender: string): string {
  const organiser = (stored.organizer?.addr ?? '').toLowerCase();
  if (!organiser) return 'The event in your calendar has no organiser, so a message cannot change it.';
  if (sender.toLowerCase() !== organiser) return 'This message is not from the organiser of the event in your calendar, so it cannot change it.';
  if ((event.organizer?.addr ?? '').toLowerCase() !== organiser) return 'This message names a different organiser, so it cannot change the event in your calendar.';
  if ((event.seq ?? 0) < (stored.seq ?? 0)) return 'This is an older version of an event already in your calendar.';
  if (oneDate(event) !== oneDate(stored)) return 'This is about one date of a repeating event. Change that date in your calendar yourself.';
  return '';
}

/** Read the first invitation a message carries, judged against the document. Pure. */
export function readInvitation(parsed: ParsedMessage, doc: MailDoc): Invitation | null {
  for (const part of parsed.calendar) {
    const cal = parseIcs(part.text);
    const event = cal.events[0];
    if (!event) continue;
    const method = (part.method || cal.method || 'PUBLISH').toUpperCase();
    const copies: Array<{ ev: CalEvent; cal: Calendar }> = [];
    for (const c of doc.calendars) for (const e of c.events) if (e.uid === event.uid) copies.push({ ev: e, cal: c });
    const stored = copies[0]?.ev ?? null;
    const storedIn = copies[0]?.cal ?? null;
    const sender = parsed.from[0]?.addr ?? '';
    let trusted = true;
    let refusal = '';
    if (stored) {
      // Answering or removing touches every copy, so every copy has a say. A
      // reply is only shown, never applied.
      if (method !== 'REPLY') for (const c of copies) refusal ||= refusalFor(c.ev, event, sender);
      trusted = refusal === '';
    } else if (method === 'CANCEL') {
      trusted = false;
      refusal = 'This cancels an event that is not in your calendar.';
    }
    const newer = !!stored && (event.seq ?? 0) > (stored.seq ?? 0);
    return { method, event, stored, storedIn, trusted, refusal, newer };
  }
  return null;
}

/** May the person answer this (put it in a calendar)? Only an invitation. */
export const answerable = (inv: Invitation): boolean =>
  inv.trusted && (inv.method === 'REQUEST' || inv.method === 'PUBLISH');

/** One thing answering would change in a stored event. `key` names the field;
 *  the values are the event's own text, for display only. */
export interface Change { key: string; from: string; to: string }

/** Not shown as changes: our own id, the version, and answers (the person's
 *  own answer is what they are giving). Who is invited IS compared. */
const NOT_SHOWN = new Set(['id', 'uid', 'seq', 'stamp', 'attendees']);

/**
 * Everything that replacing `stored` with `event` would change. A field this
 * does not know by name is still listed, so nothing changes without being
 * shown (a note the person added, for example). Pure.
 */
export function changes(stored: CalEvent, event: CalEvent): Change[] {
  const a = stored as unknown as Record<string, unknown>, b = event as unknown as Record<string, unknown>;
  // an absent field, an empty one and an empty list are the same thing
  const text = (v: unknown): string =>
    v === undefined || v === null || v === false || (typeof v === 'object' && Object.keys(v).length === 0) ? ''
      : typeof v === 'object' ? JSON.stringify(v) : String(v);
  const out: Change[] = [];
  for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])]) {
    if (NOT_SHOWN.has(key)) continue;
    const from = text(a[key]), to = text(b[key]);
    if (from !== to) out.push({ key, from, to });
  }
  const who = (e: CalEvent): string => (e.attendees ?? []).map((x) => x.addr.toLowerCase()).sort().join(', ');
  if (who(stored) !== who(event)) out.push({ key: 'attendees', from: who(stored), to: who(event) });
  return out;
}

/** Every stored copy of an event: answering replaces them all, removing
 *  removes them all. */
export function copiesOf(doc: MailDoc, uid: string): Array<{ calendar: Calendar; event: CalEvent }> {
  return doc.calendars.flatMap((c) => c.events.filter((e) => e.uid === uid).map((event) => ({ calendar: c, event })));
}

/** The instants one event (its first occurrence) covers, in the viewer's zone. */
export function span(ev: CalEvent, viewerTz: string): { start: number; end: number } {
  const wall = ev.allDay ? `${ev.start.slice(0, 10)}T00:00` : ev.start;
  const start = zonedToInstant(wall, ev.tz, viewerTz);
  const end = zonedToInstant(addDuration(wall, ev.dur || (ev.allDay ? 'P1D' : 'PT0M')), ev.tz, viewerTz);
  return { start, end: Math.max(end, start) };
}

export interface DayEntry { title: string; start: number; end: number; allDay: boolean; color: string; clash: boolean }

/** What the calendars hold on the day the invitation starts, in the viewer's zone. Pure. */
export function dayAround(doc: MailDoc, inv: CalEvent, viewerTz: string): DayEntry[] {
  const at = span(inv, viewerTz);
  const day = instantToWall(at.start, viewerTz).slice(0, 10);
  const from = zonedToInstant(`${day}T00:00`, viewerTz);
  const to = zonedToInstant(addDuration(`${day}T00:00`, 'P1D'), viewerTz);
  const out: DayEntry[] = [];
  for (const c of doc.calendars) {
    for (const e of c.events) {
      if (e.uid === inv.uid) continue;
      for (const o of expand(e, from, to, viewerTz, 50)) {
        const title = (o.override && e.overrides?.[o.key]?.title) || e.title;
        out.push({
          title, start: o.start, end: o.end, allDay: o.allDay, color: c.color,
          clash: !o.allDay && !inv.allDay && o.start < at.end && o.end > at.start,
        });
        if (out.length >= 40) break;
      }
    }
  }
  return out.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start);
}
