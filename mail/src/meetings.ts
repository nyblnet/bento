// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Meetings, the pure part: where an event's join link is, which meeting is
// next, and when a reminder is due. No DOM, no network, no clock of its own
// (every function is handed `now`), so it runs under node
// (scripts/test-mail-meetings.ts). The bar chip, the J key, the join dialog
// and the reminder timers are in meetings-ui.ts.
//
// HOSTILE INPUT. An event's place, notes, URL and unknown properties may come
// from a stranger's invitation. So a join link is only ever:
//   - https, parsed by URL (never a regex's say-so), with no user name or
//     password before an @ (https://meet.google.com@evil.example goes to
//     evil.example), and no port other than https' own;
//   - named after a service ONLY when the parsed host IS that service's host
//     or a subdomain of it: meet.google.com.evil.example is not Google Meet,
//     it is a plain link to evil.example, and the dialog shows that host;
//   - offered, never opened: meetings-ui.ts shows the host and waits for a
//     choice, as the mail reader does with a link in a message.
// Text is scanned up to a bound, so a 10 MB description costs no more than a
// short one.

import { durationMinutes, expand, type CalEvent, type Occurrence } from './ical.ts';

export type Service = 'meet' | 'zoom' | 'teams' | 'webex' | 'jitsi' | 'whereby' | 'goto' | 'link';

export interface JoinLink {
  /** the parsed, normalised https URL: what is opened */
  url: string;
  /** its host, as parsed (punycode for an international name) */
  host: string;
  service: Service;
}

/** The service's own name, as people say it. A brand: not translated. '' for a plain link. */
export const SERVICE_NAMES: Record<Service, string> = {
  meet: 'Google Meet', zoom: 'Zoom', teams: 'Microsoft Teams', webex: 'Webex',
  jitsi: 'Jitsi Meet', whereby: 'Whereby', goto: 'GoTo Meeting', link: '',
};

/** How far into a text the scan reads, and how many URLs it looks at. */
const SCAN_CHARS = 20000;
const MAX_URLS = 40;
const MAX_URL_LEN = 2048;

const hostIs = (host: string, base: string): boolean => host === base || host.endsWith(`.${base}`);

/** The service a parsed https URL belongs to; 'link' when none. */
function serviceOf(u: URL): Service {
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  const path = u.pathname;
  if (host === 'meet.google.com' && path.length > 1) return 'meet';
  if ((hostIs(host, 'zoom.us') || hostIs(host, 'zoomgov.com')) && /^\/(?:j|w|my|s|wc)\//i.test(path)) return 'zoom';
  if ((host === 'teams.microsoft.com' || host === 'teams.live.com') && /^\/(?:l\/meetup-join|meet)\//i.test(path)) return 'teams';
  if (hostIs(host, 'webex.com') && path.length > 1) return 'webex';
  if ((host === 'meet.jit.si' || host === '8x8.vc') && path.length > 1) return 'jitsi';
  if (hostIs(host, 'whereby.com') && path.length > 1) return 'whereby';
  if ((host === 'meet.goto.com' || hostIs(host, 'gotomeeting.com') || host === 'gotomeet.me') && path.length > 1) return 'goto';
  return 'link';
}

/**
 * One candidate string to a join link, or null. Strict: https only, parsed by
 * URL, no credentials, no port but 443, a real dotted host name.
 */
export function joinLinkFromUrl(raw: string): JoinLink | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s.length > MAX_URL_LEN || !/^https:\/\//i.test(s)) return null;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (u.port && u.port !== '443') return null;
  const host = u.hostname.toLowerCase();
  // a name, not an address: numbers and brackets are how lookalikes hide
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.startsWith('[')) return null;
  return { url: u.href, host: host.replace(/\.$/, ''), service: serviceOf(u) };
}

const URL_IN_TEXT = /https:\/\/[^\s<>"'`{}|\\^[\]]+/gi;

/** The https URLs in a text, in order, trailing punctuation trimmed. Bounded. */
export function urlsIn(text: string): string[] {
  if (typeof text !== 'string' || !text) return [];
  const out: string[] = [];
  for (const m of text.slice(0, SCAN_CHARS).matchAll(URL_IN_TEXT)) {
    let u = m[0];
    // a sentence's full stop, a bracket that closed around the link
    while (/[.,;:!?)]$/.test(u)) {
      if (u.endsWith(')') && (u.match(/\(/g)?.length ?? 0) >= (u.match(/\)/g)?.length ?? 0)) break;
      u = u.slice(0, -1);
    }
    out.push(u);
    if (out.length >= MAX_URLS) break;
  }
  return out;
}

/** Unknown properties that name a conference: Google's, Microsoft's, RFC 7986's CONFERENCE. */
const CONFERENCE_PROP = /^(?:X-GOOGLE-CONFERENCE|X-MICROSOFT-(?:SKYPETEAMSMEETINGURL|ONLINEMEETINGCONFLINK|ONLINEMEETINGURL|ONLINEMEETINGEXTERNALLINK)|X-ZOOM-[A-Z-]*URL|CONFERENCE)(?:;|$)/i;

export interface JoinSource {
  x?: unknown;
  url?: unknown;
  location?: unknown;
  notes?: unknown;
}

/**
 * The join link of an event's fields. A conference property first, then the
 * URL field, the place, the notes. Within those, the first link of a known
 * service wins; failing that, the first https link at all (a 'link').
 */
export function findJoinLink(src: JoinSource): JoinLink | null {
  const candidates: string[] = [];
  if (Array.isArray(src.x)) {
    let n = 0;
    for (const pair of src.x) {
      if (++n > 500) break;
      if (Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string' && CONFERENCE_PROP.test(pair[0])) {
        candidates.push(...urlsIn(pair[1]));
      }
    }
  }
  for (const f of [src.url, src.location, src.notes]) if (typeof f === 'string') candidates.push(...urlsIn(f));
  let fallback: JoinLink | null = null;
  for (const c of candidates) {
    const link = joinLinkFromUrl(c);
    if (!link) continue;
    if (link.service !== 'link') return link;
    fallback ??= link;
  }
  return fallback;
}

/** The join link of one occurrence: its own place and notes when it has them. */
export function joinLinkOf(ev: CalEvent, occKey?: string): JoinLink | null {
  if (!ev || typeof ev !== 'object') return null;
  const o = occKey && ev.overrides && typeof ev.overrides === 'object' ? ev.overrides[occKey] : undefined;
  return findJoinLink({
    x: ev.x, url: ev.url,
    location: typeof o?.location === 'string' ? o.location : ev.location,
    notes: typeof o?.notes === 'string' ? o.notes : ev.notes,
  });
}

// ─────────────────────────────────────────────────────── what is coming up

export interface Upcoming {
  calId: string;
  ev: CalEvent;
  occ: Occurrence;
  title: string;
}

interface CalLike { id: string; events: CalEvent[] }

/** How long one gathering may take, and how many occurrences it keeps. */
const BUDGET_MS = 150;
const MAX_UPCOMING = 2000;

/**
 * Every timed occurrence that has not ended by `from` and starts before `to`,
 * soonest first. All-day events and cancelled ones are not meetings. Bounded
 * by a count and a time budget (a huge calendar gives a partial answer, never
 * a hang).
 */
export function upcoming(calendars: readonly CalLike[], from: number, to: number, viewerTz: string,
                         clock: () => number = () => Date.now()): Upcoming[] {
  const out: Upcoming[] = [];
  const t0 = clock();
  let seen = 0;
  outer:
  for (const cal of Array.isArray(calendars) ? calendars : []) {
    if (!cal || !Array.isArray(cal.events)) continue;
    for (const ev of cal.events) {
      if ((++seen & 255) === 0 && clock() - t0 > BUDGET_MS) break outer;
      if (!ev || typeof ev !== 'object' || ev.allDay || ev.status === 'cancelled') continue;
      for (const occ of expand(ev, from, to, viewerTz, 20)) {
        if (occ.allDay || occ.end <= from || occ.start >= to) continue;
        const o = ev.overrides?.[occ.key];
        if ((o as { status?: string } | undefined)?.status === 'cancelled') continue;
        const title = (typeof o?.title === 'string' ? o.title : ev.title) || '';
        out.push({ calId: cal.id, ev, occ, title });
        if (out.length >= MAX_UPCOMING) break outer;
      }
    }
  }
  out.sort((a, b) => a.occ.start - b.occ.start || a.occ.end - b.occ.end);
  return out;
}

/** How soon a meeting about to start is preferred over one in progress. */
export const SOON_MS = 5 * 60000;

/**
 * The meeting to show in the bar and join with J: one in progress, or one
 * starting within `horizonMs`. When a meeting is in progress and another
 * starts within five minutes, the next one is the one to join; otherwise the
 * one in progress that started last. `list` is upcoming()'s, soonest first.
 */
export function nextMeeting(list: readonly Upcoming[], now: number, horizonMs = 60 * 60000): Upcoming | null {
  let running: Upcoming | null = null;
  let next: Upcoming | null = null;
  for (const u of list) {
    if (u.occ.end <= now) continue;
    if (u.occ.start <= now) { if (!running || u.occ.start >= running.occ.start) running = u; }
    else if (u.occ.start - now <= horizonMs && !next) next = u;
  }
  if (next && (!running || next.occ.start - now <= SOON_MS)) return next;
  return running ?? next;
}

// ─────────────────────────────────────────────────────────────── reminders

export interface Reminder {
  /** stable across recomputations: event, occurrence and lead time */
  key: string;
  /** when it is due (ms) */
  at: number;
  /** minutes before the start */
  before: number;
  item: Upcoming;
}

/**
 * The reminders of these occurrences. An event's own alarms (VALARM) are
 * used when it has any; otherwise `defaultBefore` minutes, or none when that
 * is null. Sorted by when they are due.
 */
export function reminders(list: readonly Upcoming[], defaultBefore: number | null): Reminder[] {
  const out: Reminder[] = [];
  for (const item of list) {
    const leads = new Set<number>();
    const alarms = Array.isArray(item.ev.alarms) ? item.ev.alarms.slice(0, 20) : [];
    for (const a of alarms) {
      const s = a && typeof a.before === 'string' ? a.before.trim() : '';
      let n = /^P/i.test(s) ? durationMinutes(s) : NaN;
      // durationMinutes reads anything unreadable as 0: only a written zero is "at the start"
      if (n === 0 && !/^P(?=[^1-9]*\d)[0DWTHMS]+$/i.test(s)) n = NaN;
      if (Number.isFinite(n) && n >= 0 && n <= 7 * 1440) leads.add(n);
    }
    if (!leads.size && defaultBefore !== null && Number.isFinite(defaultBefore) && defaultBefore >= 0) leads.add(defaultBefore);
    for (const before of leads) {
      out.push({ key: `${item.calId}|${item.ev.id}|${item.occ.key}|${before}`, at: item.occ.start - before * 60000, before, item });
    }
  }
  out.sort((a, b) => a.at - b.at);
  return out;
}

/**
 * Which reminders are due at `now` and not yet shown: due, and the meeting
 * has not started. A reminder whose time passed while the file was closed
 * still shows, once, as long as the meeting is still ahead.
 */
export function dueReminders(list: readonly Reminder[], now: number, shown: ReadonlySet<string>): Reminder[] {
  return list.filter((r) => r.at <= now && r.item.occ.start > now && !shown.has(r.key));
}
