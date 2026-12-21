// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Event search: which occurrences of which events match what was typed in the
// calendar's search field. Pure (no DOM), so the rig runs it under node.
//
// WHAT IS SEARCHED. Every calendar (a hidden one too: finding an event is how
// a person learns which calendar it is in), every occurrence of a series in
// the window asked for (the view asks for a year either side of today), and
// for each occurrence its title, place and notes (an override's own where it
// has one) and the names and addresses of its organiser and attendees. Every
// word typed must appear somewhere in those, case and accents ignored.
//
// HOSTILE INPUT. A calendar may hold 20,000 events from a stranger, and a
// rule may repeat every minute. The text test runs once per event before any
// expansion, so only an event that can match is expanded; each one expands
// under a limit, and the search keeps `limit` hits around now and says so.
//
// No zone is read from the machine: the window is instants, and `tz` is passed
// to the expansion as the viewer's zone (it only places floating times).

import { expand, type CalEvent, type Occurrence } from './ical.ts';
import type { Calendar } from './model.ts';

export interface EventHit { calId: string; ev: CalEvent; occ: Occurrence; title: string; location: string }
export interface EventSearch { hits: EventHit[]; truncated: boolean }

/** Lower case with accents taken off: "Zürich" is found by "zurich". */
export function fold(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
}

/** The words of a query, folded; empty when there is nothing to look for. */
export function terms(query: string): string[] {
  return fold(query).split(/\s+/).filter(Boolean).slice(0, 16);
}

type Over = NonNullable<CalEvent['overrides']>[string];

/** The text an occurrence is found by, folded. */
function haystack(ev: CalEvent, o?: Over): string {
  const parts: string[] = [o?.title ?? ev.title ?? '', o?.location ?? ev.location ?? '', o?.notes ?? ev.notes ?? ''];
  if (ev.organizer) parts.push(ev.organizer.name || '', ev.organizer.addr || '');
  for (const a of (Array.isArray(ev.attendees) ? ev.attendees : []).slice(0, 500)) parts.push(a?.name || '', a?.addr || '');
  return fold(parts.join('\n'));
}

const all = (hay: string, words: string[]): boolean => words.every((w) => hay.includes(w));

/** True when the event itself (no override) matches every word. */
export function eventMatches(ev: CalEvent, query: string): boolean {
  const words = terms(query);
  return words.length > 0 && all(haystack(ev), words);
}

/**
 * The occurrences in [from, to) that match `query`, in time order, at most
 * `limit` of them. When there are more, the ones kept are those around `now`
 * (a few before it, the rest after), never simply the oldest: a daily meeting
 * that matches has 700 dates in the window, and the one a person is looking
 * for is today's. Each event is expanded from `now` forwards and from `from`
 * up to `now` separately, so `perEvent` cuts the far past and the far future,
 * never the dates near today. Any cut is reported as `truncated`.
 */
export function searchEvents(
  calendars: readonly Calendar[], query: string,
  opts: { from: number; to: number; tz: string; now?: number; limit?: number; perEvent?: number },
): EventSearch {
  const words = terms(query);
  const limit = Math.max(1, opts.limit ?? 300);
  const perEvent = opts.perEvent ?? 800;
  const now = Math.min(opts.to, Math.max(opts.from, opts.now ?? opts.from + (opts.to - opts.from) / 2));
  const gather = Math.max(limit * 20, 20000);
  const found: EventHit[] = [];
  let truncated = false;
  if (!words.length) return { hits: found, truncated };
  outer: for (const cal of calendars) {
    for (const ev of cal.events) {
      const base = all(haystack(ev), words);
      const overrides = ev.overrides && typeof ev.overrides === 'object' ? ev.overrides : undefined;
      // an override may say what the event itself does not ("Dentist" moved in for one week)
      const someOverride = !base && !!overrides && Object.values(overrides).some((o) => all(haystack(ev, o), words));
      if (!base && !someOverride) continue;
      const seen = new Set<string>();
      for (const [a, b] of [[now, opts.to], [opts.from, now]] as const) {
        if (!(a < b)) continue;
        let occs: Occurrence[];
        try { occs = expand(ev, a, b, opts.tz, perEvent); } catch { continue; }
        if (occs.length >= perEvent) truncated = true;
        for (const occ of occs) {
          if (seen.has(occ.key)) continue;           // one that spans `now` comes back from both halves
          seen.add(occ.key);
          const o = overrides?.[occ.key];
          const match = o ? all(haystack(ev, o), words) : base;
          if (!match) continue;
          if (found.length >= gather) { truncated = true; break outer; }
          found.push({ calId: cal.id, ev, occ, title: (o?.title ?? ev.title) || '', location: (o?.location ?? ev.location) || '' });
        }
      }
    }
  }
  found.sort((a, b) => a.occ.start - b.occ.start || a.occ.end - b.occ.end);
  if (found.length <= limit) return { hits: found, truncated };
  // keep the dates around now: a quarter of the list before it, the rest after
  const at = firstUpcoming(found, now);
  const lo = Math.max(0, Math.min(at - Math.floor(limit / 4), found.length - limit));
  return { hits: found.slice(lo, lo + limit), truncated: true };
}

/** The hit a search opens on: the first that has not ended yet, else the last. */
export function firstUpcoming(hits: readonly EventHit[], now: number): number {
  if (!hits.length) return -1;
  const i = hits.findIndex((h) => Math.max(h.occ.end, h.occ.start) >= now);
  return i < 0 ? hits.length - 1 : i;
}
