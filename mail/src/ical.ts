// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// bento/mail calendar core: iCalendar (RFC 5545) in and out, iTIP replies
// (RFC 5546), recurrence expansion and time-zone arithmetic. Zero imports;
// runs in a browser bundle and under node's type stripping.
//
// THE DESIGN RULE. An event stores WALL TIME plus an IANA zone, never a bare
// UTC instant. "Thursdays 10:00 Berlin" is a statement about a wall clock, and
// only a wall clock survives a DST change. Recurrence is therefore computed in
// wall time and converted to instants last. tz '' is FLOATING: the same wall
// time wherever the viewer is. All-day events are dates and always float.
//
// Zone data comes only from Intl.DateTimeFormat. No tz database is shipped.
//
// EVERYTHING HERE READS HOSTILE INPUT (an invite from a stranger). No public
// function throws; every loop is bounded by a limit and a hard iteration cap.
//
// Choices a caller should know about:
//  - Durations are applied on the WALL clock (start 10:00 + PT1H ends 11:00
//    on the wall), which is what DTSTART/DTEND pairs mean. Wall times carry
//    minute resolution; seconds are dropped.
//  - DTSTART is always the first occurrence of a recurring event and counts
//    toward COUNT, whether or not it matches the rule's BY parts.
//  - Unsupported rules (FREQ HOURLY/MINUTELY/SECONDLY, BYWEEKNO, BYYEARDAY,
//    BYHOUR/BYMINUTE/BYSECOND, or anything malformed) yield just the first
//    occurrence, and describeRule() says 'Repeats'.
//  - expand() examines at most MAX_PERIODS recurrence periods per call.
//  - serializeIcs() writes every zoned time as TZID + a VTIMEZONE generated
//    from Intl (a yearly RRULE pair when the zone's rule is regular, an
//    explicit list of observances when it is not). UTC events are written 'Z'.

export interface Attendee { addr: string; name: string; status: 'needs-action' | 'accepted' | 'declined' | 'tentative'; role?: string; rsvp?: boolean }
export interface CalEvent {
  id: string
  uid: string
  title: string
  start: string
  tz: string
  dur: string
  allDay: boolean
  rrule?: string
  exdates?: string[]
  rdates?: string[]
  overrides?: Record<string, Partial<Pick<CalEvent, 'title' | 'start' | 'dur' | 'location' | 'notes' | 'status'>>>
  location?: string
  notes?: string
  url?: string
  status?: 'confirmed' | 'tentative' | 'cancelled'
  seq: number
  stamp?: string
  organizer?: { addr: string; name: string }
  attendees?: Attendee[]
  alarms?: Array<{ before: string }>
  x?: Array<[string, string]>
}
export interface ParsedCalendar { method: string; name: string; events: CalEvent[]; notes: string[] }
export interface Occurrence { key: string; start: number; end: number; wallStart: string; wallEnd: string; allDay: boolean; override: boolean }

type Override = NonNullable<CalEvent['overrides']>[string];

const DAY = 86400000;
const MIN = 60000;
const MAX_YEAR = 9999;
const MAX_PERIODS = 100000;      // recurrence periods examined per expand()
const MAX_LIMIT = 100000;        // ceiling for expand()'s limit
const MAX_NOTES = 50;
const MAX_EVENTS = 20000;
const MAX_ZONE_LOOKUPS = 64;     // distinct TZIDs resolved per parse
const SLACK = 36 * 3600000;      // wall vs instant can differ by at most a zone offset plus a DST shift

const floor = Math.floor;
const mod = (a: number, b: number): number => ((a % b) + b) % b;
const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

// ---------------------------------------------------------------------------
// Civil calendar arithmetic (proleptic Gregorian, pure integers, no Date)
// ---------------------------------------------------------------------------

function daysFromCivil(y: number, m: number, d: number): number {
  y -= m <= 2 ? 1 : 0;
  const era = floor(y / 400);
  const yoe = y - era * 400;
  const doy = floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + floor(yoe / 4) - floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function civilFromDays(z: number): [number, number, number] {
  z += 719468;
  const era = floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = floor((doe - floor(doe / 1460) + floor(doe / 36524) - floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + floor(yoe / 4) - floor(yoe / 100));
  const mp = floor((5 * doy + 2) / 153);
  const d = doy - floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m, d];
}

const isLeap = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysInMonth = (y: number, m: number): number => (m === 2 ? (isLeap(y) ? 29 : 28) : m === 4 || m === 6 || m === 9 || m === 11 ? 30 : 31);
/** 0 = Sunday. */
const dowOf = (day: number): number => mod(day + 4, 7);

const MIN_WALL = daysFromCivil(1, 1, 1) * DAY;
const MAX_WALL = daysFromCivil(MAX_YEAR, 12, 31) * DAY + 1439 * MIN;
const MAX_DAY = daysFromCivil(MAX_YEAR, 12, 31);

// ---------------------------------------------------------------------------
// Wall time: 'YYYY-MM-DDTHH:MM' or 'YYYY-MM-DD'. Internally a "wall ms": the
// number Date.UTC would give for those fields. It is NOT an instant.
// ---------------------------------------------------------------------------

const WALL_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/;

function parseWall(wall: unknown): number {
  const m = typeof wall === 'string' ? WALL_RE.exec(wall) : null;
  if (!m) return NaN;
  const y = +m[1], mo = +m[2], d = +m[3];
  const h = m[4] === undefined ? 0 : +m[4], mi = m[5] === undefined ? 0 : +m[5];
  if (y < 1 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo) || h > 23 || mi > 59) return NaN;
  return daysFromCivil(y, mo, d) * DAY + (h * 60 + mi) * MIN;
}

function fmtWall(ms: number, dateOnly: boolean): string {
  if (!(ms >= MIN_WALL)) ms = MIN_WALL;
  if (ms > MAX_WALL) ms = MAX_WALL;
  const day = floor(ms / DAY);
  const [y, m, d] = civilFromDays(day);
  const date = `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
  if (dateOnly) return date;
  const mins = floor((ms - day * DAY) / MIN);
  return `${date}T${pad(floor(mins / 60))}:${pad(mins % 60)}`;
}

/** iCalendar basic form of a wall ms: 'YYYYMMDD' or 'YYYYMMDDTHHMM00'. */
function fmtBasic(ms: number, dateOnly: boolean): string {
  const w = fmtWall(ms, false);
  const date = w.slice(0, 4) + w.slice(5, 7) + w.slice(8, 10);
  return dateOnly ? date : `${date}T${w.slice(11, 13)}${w.slice(14, 16)}00`;
}

// ---------------------------------------------------------------------------
// Zones (Intl only)
// ---------------------------------------------------------------------------

const fmtCache = new Map<string, Intl.DateTimeFormat | null>();

function zoneFmt(tz: string): Intl.DateTimeFormat | null {
  let f = fmtCache.get(tz);
  if (f !== undefined) return f;
  f = null;
  if (typeof tz === 'string' && tz.length > 0 && tz.length <= 64) {
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, hourCycle: 'h23',
        year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
      });
    } catch { f = null; }
  }
  if (fmtCache.size >= 512) fmtCache.clear();   // hostile TZIDs must not grow this without bound
  fmtCache.set(tz, f);
  return f;
}

const validZone = (tz: string): boolean => tz === 'UTC' || zoneFmt(tz) !== null;

let runtimeZoneCache = '';
function runtimeZone(): string {
  if (!runtimeZoneCache) {
    try { runtimeZoneCache = new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { runtimeZoneCache = 'UTC'; }
    if (!validZone(runtimeZoneCache)) runtimeZoneCache = 'UTC';
  }
  return runtimeZoneCache;
}

/** The zone a wall time is actually resolved in. Never fails: unknown -> UTC. */
function resolveZone(tz: string | undefined, viewerTz?: string): string {
  const z = tz || viewerTz || runtimeZone();
  return validZone(z) ? z : 'UTC';
}

const MIN_INSTANT = MIN_WALL + DAY;
const MAX_INSTANT = MAX_WALL - DAY;

function offsetMin(ms: number, z: string): number {
  if (z === 'UTC') return 0;
  const f = zoneFmt(z);
  if (!f || !Number.isFinite(ms)) return 0;
  const t = floor(Math.min(MAX_INSTANT, Math.max(MIN_INSTANT, ms)) / 1000) * 1000;
  let y = 1970, mo = 1, d = 1, h = 0, mi = 0, s = 0;
  for (const p of f.formatToParts(t)) {
    switch (p.type) {
      case 'year': y = +p.value; break;
      case 'month': mo = +p.value; break;
      case 'day': d = +p.value; break;
      case 'hour': h = +p.value % 24; break;
      case 'minute': mi = +p.value; break;
      case 'second': s = +p.value; break;
      default: break;
    }
  }
  const local = daysFromCivil(y, mo, d) * DAY + h * 3600000 + mi * MIN + s * 1000;
  return Math.round((local - t) / MIN);
}

/** Wall ms -> instant in a RESOLVED zone. Gap: forward by the gap. Overlap: the earlier instant. */
function wallToInstant(w: number, z: string): number {
  if (z === 'UTC') return w;
  const a = offsetMin(w - DAY, z);          // offset in force before any nearby transition
  const b = offsetMin(w + DAY, z);          // ...and after it
  if (a === b) return w - a * MIN;
  const ta = w - a * MIN, tb = w - b * MIN;
  const va = offsetMin(ta, z) === a, vb = offsetMin(tb, z) === b;
  if (va && vb) return Math.min(ta, tb);    // overlap: first occurrence
  if (va) return ta;
  if (vb) return tb;
  return ta;                                // gap: the pre-transition offset lands the same distance past it
}

export function zoneOffsetMinutes(ms: number, tz: string): number {
  return offsetMin(ms, resolveZone(tz));
}

export function zonedToInstant(wall: string, tz: string, viewerTz?: string): number {
  const w = parseWall(wall);
  if (Number.isNaN(w)) return NaN;
  return wallToInstant(w, resolveZone(tz, viewerTz));
}

export function instantToWall(ms: number, tz: string): string {
  if (!Number.isFinite(ms)) return '';
  const z = resolveZone(tz);
  return fmtWall(ms + offsetMin(ms, z) * MIN, false);
}

// Windows zone names (CLDR windowsZones, the territory-001 mapping) and the
// display names Outlook writes after a "(UTC+01:00) " prefix. Keys lowercased.
const WINDOWS_ZONES: Record<string, string> = {
  'dateline standard time': 'Etc/GMT+12', 'utc-11': 'Etc/GMT+11', 'hawaiian standard time': 'Pacific/Honolulu',
  'alaskan standard time': 'America/Anchorage', 'pacific standard time': 'America/Los_Angeles',
  'pacific standard time (mexico)': 'America/Tijuana', 'us mountain standard time': 'America/Phoenix',
  'mountain standard time': 'America/Denver', 'mountain standard time (mexico)': 'America/Mazatlan',
  'central standard time': 'America/Chicago', 'central standard time (mexico)': 'America/Mexico_City',
  'canada central standard time': 'America/Regina', 'central america standard time': 'America/Guatemala',
  'eastern standard time': 'America/New_York', 'us eastern standard time': 'America/Indiana/Indianapolis',
  'sa pacific standard time': 'America/Bogota', 'venezuela standard time': 'America/Caracas',
  'atlantic standard time': 'America/Halifax', 'sa western standard time': 'America/La_Paz',
  'pacific sa standard time': 'America/Santiago', 'newfoundland standard time': 'America/St_Johns',
  'e. south america standard time': 'America/Sao_Paulo', 'argentina standard time': 'America/Argentina/Buenos_Aires',
  'sa eastern standard time': 'America/Cayenne', 'greenland standard time': 'America/Godthab',
  'montevideo standard time': 'America/Montevideo', 'utc-02': 'Etc/GMT+2',
  'azores standard time': 'Atlantic/Azores', 'cape verde standard time': 'Atlantic/Cape_Verde',
  'utc': 'UTC', 'coordinated universal time': 'UTC',
  'gmt standard time': 'Europe/London', 'greenwich standard time': 'Atlantic/Reykjavik',
  'morocco standard time': 'Africa/Casablanca', 'w. europe standard time': 'Europe/Berlin',
  'central europe standard time': 'Europe/Budapest', 'romance standard time': 'Europe/Paris',
  'central european standard time': 'Europe/Warsaw', 'w. central africa standard time': 'Africa/Lagos',
  'gtb standard time': 'Europe/Bucharest', 'e. europe standard time': 'Europe/Chisinau',
  'fle standard time': 'Europe/Kiev', 'egypt standard time': 'Africa/Cairo',
  'south africa standard time': 'Africa/Johannesburg', 'israel standard time': 'Asia/Jerusalem',
  'jordan standard time': 'Asia/Amman', 'middle east standard time': 'Asia/Beirut',
  'turkey standard time': 'Europe/Istanbul', 'russian standard time': 'Europe/Moscow',
  'belarus standard time': 'Europe/Minsk', 'arab standard time': 'Asia/Riyadh', 'arabic standard time': 'Asia/Baghdad',
  'e. africa standard time': 'Africa/Nairobi', 'iran standard time': 'Asia/Tehran',
  'arabian standard time': 'Asia/Dubai', 'azerbaijan standard time': 'Asia/Baku',
  'georgian standard time': 'Asia/Tbilisi', 'caucasus standard time': 'Asia/Yerevan',
  'afghanistan standard time': 'Asia/Kabul', 'pakistan standard time': 'Asia/Karachi',
  'west asia standard time': 'Asia/Tashkent', 'india standard time': 'Asia/Kolkata',
  'sri lanka standard time': 'Asia/Colombo', 'nepal standard time': 'Asia/Kathmandu',
  'central asia standard time': 'Asia/Almaty', 'bangladesh standard time': 'Asia/Dhaka',
  'myanmar standard time': 'Asia/Rangoon', 'se asia standard time': 'Asia/Bangkok',
  'china standard time': 'Asia/Shanghai', 'singapore standard time': 'Asia/Singapore',
  'w. australia standard time': 'Australia/Perth', 'taipei standard time': 'Asia/Taipei',
  'tokyo standard time': 'Asia/Tokyo', 'korea standard time': 'Asia/Seoul',
  'cen. australia standard time': 'Australia/Adelaide', 'aus central standard time': 'Australia/Darwin',
  'e. australia standard time': 'Australia/Brisbane', 'aus eastern standard time': 'Australia/Sydney',
  'tasmania standard time': 'Australia/Hobart', 'west pacific standard time': 'Pacific/Port_Moresby',
  'central pacific standard time': 'Pacific/Guadalcanal', 'new zealand standard time': 'Pacific/Auckland',
  'fiji standard time': 'Pacific/Fiji', 'tonga standard time': 'Pacific/Tongatapu', 'samoa standard time': 'Pacific/Apia',
  'eastern time (us & canada)': 'America/New_York', 'central time (us & canada)': 'America/Chicago',
  'mountain time (us & canada)': 'America/Denver', 'pacific time (us & canada)': 'America/Los_Angeles',
  'eastern time': 'America/New_York', 'central time': 'America/Chicago', 'mountain time': 'America/Denver',
  'pacific time': 'America/Los_Angeles', 'alaska': 'America/Anchorage', 'hawaii': 'Pacific/Honolulu', 'arizona': 'America/Phoenix',
};
const UTC_ALIASES = new Set(['utc', 'z', 'gmt', 'etc/utc', 'etc/gmt', 'etc/zulu', 'zulu', 'etc/uct', 'uct', 'etc/universal', 'universal']);
const CITY_AREAS = ['Europe', 'America', 'Asia', 'Australia', 'Africa', 'Pacific', 'Atlantic'];

const mapCache = new Map<string, string>();

/** An accepted zone id in its canonical casing, without swapping it for an alias. */
function acceptZone(name: string): string {
  if (!/^[A-Za-z0-9_+\-/]{1,64}$/.test(name)) return '';
  const f = zoneFmt(name);
  if (!f) return '';
  let resolved = '';
  try { resolved = f.resolvedOptions().timeZone; } catch { resolved = ''; }
  return resolved.toLowerCase() === name.toLowerCase() ? resolved : name;
}

function mapZoneUncached(raw: string): string {
  let s = raw.trim().replace(/^"+|"+$/g, '').trim();
  if (!s || s.length > 200) return '';
  if (UTC_ALIASES.has(s.toLowerCase())) return 'UTC';
  let z = acceptZone(s);
  if (z) return z;
  const win = (k: string): string => {
    const hit = Object.prototype.hasOwnProperty.call(WINDOWS_ZONES, k) ? WINDOWS_ZONES[k] : '';
    return hit && validZone(hit) ? hit : '';
  };
  z = win(s.toLowerCase());
  if (z) return z;
  // '/freeassociation.sourceforge.net/Tzfile/Europe/Berlin', '/mozilla.org/20050126_1/Europe/Berlin', ...
  if (s.startsWith('/')) {
    const segs = s.split('/').filter(Boolean);
    for (let i = Math.max(1, segs.length - 3); i < segs.length; i++) {
      z = acceptZone(segs.slice(i).join('/'));
      if (z) return z;
    }
    return '';
  }
  // Outlook display names: '(UTC+01:00) Amsterdam, Berlin, Bern, Rome, Stockholm, Vienna'
  const disp = /^\((?:UTC|GMT)\s*([+-]\d{1,2}(?::?\d{2})?)?\)\s*(.*)$/i.exec(s);
  if (disp) {
    s = disp[2].trim();
    if (!s) return disp[1] ? fixedOffsetZone(disp[1]) : 'UTC';
    z = win(s.toLowerCase());
    if (z) return z;
    for (const city of s.split(',').slice(0, 6)) {
      const c = city.trim().replace(/\s+/g, '_');
      if (!/^[A-Za-z_]{2,30}$/.test(c)) continue;
      for (const area of CITY_AREAS) {
        z = acceptZone(`${area}/${c}`);
        if (z) return z;
      }
    }
    return '';
  }
  const fixed = /^(?:UTC|GMT)\s*([+-]\d{1,2}(?::?\d{2})?)$/i.exec(s);
  if (fixed) return fixedOffsetZone(fixed[1]);
  return '';
}

/** '+01:00' -> 'Etc/GMT-1' (POSIX sign). Whole hours only; anything else is unknown. */
function fixedOffsetZone(off: string): string {
  const m = /^([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(off);
  if (!m || (m[3] !== undefined && m[3] !== '00')) return '';
  const h = +m[2];
  if (h === 0) return 'UTC';
  if (h > 14) return '';
  return acceptZone(`Etc/GMT${m[1] === '+' ? '-' : '+'}${h}`);
}

export function mapZone(tzid: string): string {
  if (typeof tzid !== 'string') return '';
  const hit = mapCache.get(tzid);
  if (hit !== undefined) return hit;
  let z = '';
  try { z = mapZoneUncached(tzid); } catch { z = ''; }
  if (mapCache.size >= 512) mapCache.clear();
  if (tzid.length <= 200) mapCache.set(tzid, z);
  return z;
}

// ---------------------------------------------------------------------------
// Durations
// ---------------------------------------------------------------------------

const DUR_RE = /^([+-])?P(?:(\d{1,9})W)?(?:(\d{1,9})D)?(?:T(?:(\d{1,9})H)?(?:(\d{1,9})M)?(?:(\d{1,9})S)?)?$/i;

/** Signed whole minutes (a day is 1440 on the wall), or NaN when not a duration. */
function durMin(dur: unknown): number {
  const m = typeof dur === 'string' ? DUR_RE.exec(dur.trim()) : null;
  if (!m) return NaN;
  if (m[2] === undefined && m[3] === undefined && m[4] === undefined && m[5] === undefined && m[6] === undefined) return NaN;
  const n = +(m[2] || 0) * 10080 + +(m[3] || 0) * 1440 + +(m[4] || 0) * 60 + +(m[5] || 0) + floor(+(m[6] || 0) / 60);
  return m[1] === '-' ? -n : n;
}

/** The canonical spelling parseIcs produces from a DTSTART/DTEND pair. */
function fmtDur(minutes: number, allDay: boolean): string {
  if (allDay) return `P${Math.max(1, Math.round(minutes / 1440))}D`;
  if (!(minutes > 0)) return 'PT0M';
  const d = floor(minutes / 1440), h = floor((minutes % 1440) / 60), m = minutes % 60;
  return `P${d ? d + 'D' : ''}${h || m ? 'T' + (h ? h + 'H' : '') + (m ? m + 'M' : '') : ''}`;
}

export function durationMinutes(dur: string): number {
  const n = durMin(dur);
  return Number.isNaN(n) ? 0 : n;
}

export function addDuration(wall: string, dur: string): string {
  const w = parseWall(wall);
  const n = durMin(dur);
  if (Number.isNaN(w) || Number.isNaN(n)) return wall;
  const dateOnly = wall.length === 10 && n % 1440 === 0;
  return fmtWall(w + n * MIN, dateOnly);
}

// ---------------------------------------------------------------------------
// Recurrence rules
// ---------------------------------------------------------------------------

type Freq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
interface Rule {
  freq: Freq
  interval: number
  count: number                   // 0 = none
  until: number                   // NaN = none; otherwise the UNTIL digits read as a wall ms
  untilZ: boolean                 // UNTIL was a UTC date-time
  untilDate: boolean              // UNTIL was a DATE
  byDay: Array<[number, number]>  // [ordinal (0 = every), weekday 0..6 Sunday-based]
  byMonthDay: number[]
  byMonth: number[]
  bySetPos: number[]
  wkst: number
}

const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const ICAL_TIME_RE = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?)?(Z)?$/i;

/** Parses 'YYYYMMDD[THHMM[SS]][Z]'. */
function parseBasic(v: string): { ms: number; date: boolean; z: boolean } | null {
  const m = ICAL_TIME_RE.exec(v.trim());
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const date = m[4] === undefined;
  const h = date ? 0 : +m[4], mi = date ? 0 : +m[5];
  if (y < 1 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo) || h > 23 || mi > 59) return null;
  return { ms: daysFromCivil(y, mo, d) * DAY + (h * 60 + mi) * MIN, date, z: !!m[7] && !date };
}

function intList(v: string, lo: number, hi: number, allowNeg: boolean): number[] | null {
  const out: number[] = [];
  for (const part of v.split(',')) {
    if (!/^[+-]?\d{1,4}$/.test(part)) return null;
    const n = +part;
    const a = Math.abs(n);
    if (n === 0 || a < lo || a > hi || (n < 0 && !allowNeg)) return null;
    if (!out.includes(n)) out.push(n);
    if (out.length > 400) return null;
  }
  return out;
}

/** null = unsupported or malformed: the caller treats the event as a single occurrence. */
function parseRule(rrule: unknown): Rule | null {
  if (typeof rrule !== 'string' || rrule.length > 2000) return null;
  const r: Rule = { freq: 'DAILY', interval: 1, count: 0, until: NaN, untilZ: false, untilDate: false, byDay: [], byMonthDay: [], byMonth: [], bySetPos: [], wkst: 1 };
  let haveFreq = false;
  for (const part of rrule.trim().replace(/^RRULE:/i, '').split(';')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq < 1) return null;
    const k = part.slice(0, eq).trim().toUpperCase();
    const v = part.slice(eq + 1).trim().toUpperCase();
    switch (k) {
      case 'FREQ':
        if (v !== 'DAILY' && v !== 'WEEKLY' && v !== 'MONTHLY' && v !== 'YEARLY') return null;
        r.freq = v; haveFreq = true;
        break;
      case 'INTERVAL':
        if (!/^\d{1,6}$/.test(v) || +v < 1) return null;
        r.interval = +v;
        break;
      case 'COUNT':
        if (!/^\d{1,15}$/.test(v) || +v < 1) return null;
        r.count = +v;
        break;
      case 'UNTIL': {
        const t = parseBasic(v);
        if (!t) return null;
        r.until = t.ms; r.untilZ = t.z; r.untilDate = t.date;
        break;
      }
      case 'WKST': {
        const i = WD.indexOf(v);
        if (i < 0) return null;
        r.wkst = i;
        break;
      }
      case 'BYDAY':
        for (const tok of v.split(',')) {
          const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(tok);
          if (!m) return null;
          const ord = m[1] === undefined ? 0 : +m[1];
          if (m[1] !== undefined && (ord === 0 || Math.abs(ord) > 53)) return null;
          r.byDay.push([ord, WD.indexOf(m[2])]);
          if (r.byDay.length > 100) return null;
        }
        break;
      case 'BYMONTHDAY': { const l = intList(v, 1, 31, true); if (!l) return null; r.byMonthDay = l; break; }
      case 'BYMONTH': { const l = intList(v, 1, 12, false); if (!l) return null; r.byMonth = l.sort((a, b) => a - b); break; }
      case 'BYSETPOS': { const l = intList(v, 1, 366, true); if (!l) return null; r.bySetPos = l; break; }
      case 'BYWEEKNO': case 'BYYEARDAY': case 'BYHOUR': case 'BYMINUTE': case 'BYSECOND':
        return null;                 // not supported: first occurrence only
      default:
        if (!/^X-[A-Z0-9-]+$/.test(k)) return null;
        break;
    }
  }
  return haveFreq ? r : null;
}

const uniqSorted = (a: number[]): number[] => {
  a.sort((x, y) => x - y);
  let n = 0;
  for (let i = 0; i < a.length; i++) if (i === 0 || a[i] !== a[i - 1]) a[n++] = a[i];
  a.length = n;
  return a;
};

/** Day numbers in month (y, m) picked by BYDAY / BYMONTHDAY, or the default day-of-month. */
function monthCands(y: number, m: number, r: Rule, defaultDay: number, out: number[]): void {
  const dim = daysInMonth(y, m);
  const first = daysFromCivil(y, m, 1);
  const fdow = dowOf(first);
  const mdOk = (d: number): boolean => r.byMonthDay.length === 0 || r.byMonthDay.includes(d) || r.byMonthDay.includes(d - dim - 1);
  if (r.byDay.length) {
    for (const [ord, wd] of r.byDay) {
      const d1 = 1 + mod(wd - fdow, 7);            // first such weekday
      if (ord === 0) { for (let d = d1; d <= dim; d += 7) if (mdOk(d)) out.push(first + d - 1); continue; }
      let d: number;
      if (ord > 0) d = d1 + (ord - 1) * 7;
      else { const last = d1 + floor((dim - d1) / 7) * 7; d = last + (ord + 1) * 7; }
      if (d >= 1 && d <= dim && mdOk(d)) out.push(first + d - 1);
    }
  } else if (r.byMonthDay.length) {
    for (const n of r.byMonthDay) { const d = n > 0 ? n : dim + n + 1; if (d >= 1 && d <= dim) out.push(first + d - 1); }
  } else if (defaultDay >= 1 && defaultDay <= dim) {
    out.push(first + defaultDay - 1);            // the 31st simply does not happen in a short month
  }
}

function yearCands(y: number, r: Rule, sm: number, sd: number, out: number[]): void {
  if (r.byMonth.length) { for (const m of r.byMonth) monthCands(y, m, r, sd, out); return; }
  if (r.byDay.length) {
    if (r.byDay.every(([ord]) => ord === 0)) { for (let m = 1; m <= 12; m++) monthCands(y, m, r, 0, out); return; }
    // ordinals count within the YEAR when there is no BYMONTH
    const jan1 = daysFromCivil(y, 1, 1), len = isLeap(y) ? 366 : 365;
    for (const [ord, wd] of r.byDay) {
      const f = jan1 + mod(wd - dowOf(jan1), 7);
      if (ord === 0) { for (let d = f; d < jan1 + len; d += 7) out.push(d); continue; }
      const last = f + floor((jan1 + len - 1 - f) / 7) * 7;
      const d = ord > 0 ? f + (ord - 1) * 7 : last + (ord + 1) * 7;
      if (d >= jan1 && d < jan1 + len) out.push(d);
    }
    return;
  }
  if (r.byMonthDay.length) { for (let m = 1; m <= 12; m++) monthCands(y, m, r, 0, out); return; }
  monthCands(y, sm, r, sd, out);                 // 29 Feb: leap years only
}

/**
 * Walks the rule's occurrences as DAY NUMBERS in ascending order, calling
 * emit() for those in [lowDay, highDay]. COUNT and UNTIL are honoured over the
 * whole series, not just the window. emit() returns false to stop.
 */
function walkRule(r: Rule, startDay: number, tod: number, untilWall: number, lowDay: number, highDay: number, emit: (day: number) => boolean): void {
  const [sy, sm, sd] = civilFromDays(startDay);
  const sdow = dowOf(startDay);
  let produced = 1;                              // DTSTART is occurrence 1
  if (!(startDay * DAY + tod > untilWall) && startDay >= lowDay && startDay <= highDay && !emit(startDay)) return;
  if (r.count === 1) return;
  const week0 = startDay - mod(sdow - r.wkst, 7);
  const month0 = sy * 12 + sm - 1;
  let k = 0;
  if (!r.count) {                                // nothing to count: jump to just before the window
    if (r.freq === 'DAILY') k = floor((lowDay - startDay) / r.interval) - 1;
    else if (r.freq === 'WEEKLY') k = floor((lowDay - week0) / (7 * r.interval)) - 1;
    else {
      const [ly, lm] = civilFromDays(lowDay);
      k = r.freq === 'MONTHLY' ? floor((ly * 12 + lm - 1 - month0) / r.interval) - 1 : floor((ly - sy) / r.interval) - 1;
    }
    if (!(k > 0)) k = 0;
  }
  const cands: number[] = [];
  for (let iter = 0; iter < MAX_PERIODS; iter++, k++) {
    cands.length = 0;
    let periodStart: number;
    if (r.freq === 'DAILY') {
      const day = startDay + k * r.interval;
      periodStart = day;
      if (day <= MAX_DAY) {
        const [, m, d] = civilFromDays(day);
        const dim = r.byMonthDay.length ? daysInMonth(civilFromDays(day)[0], m) : 0;
        if ((r.byMonth.length === 0 || r.byMonth.includes(m))
          && (r.byMonthDay.length === 0 || r.byMonthDay.includes(d) || r.byMonthDay.includes(d - dim - 1))
          && (r.byDay.length === 0 || r.byDay.some(([, wd]) => wd === dowOf(day)))) cands.push(day);
      }
    } else if (r.freq === 'WEEKLY') {
      const ws = week0 + k * 7 * r.interval;
      periodStart = ws;
      if (ws <= MAX_DAY) {
        if (r.byDay.length) for (const [, wd] of r.byDay) cands.push(ws + mod(wd - r.wkst, 7));
        else cands.push(ws + mod(sdow - r.wkst, 7));
        if (r.byMonth.length) for (let i = cands.length - 1; i >= 0; i--) if (!r.byMonth.includes(civilFromDays(cands[i])[1])) cands.splice(i, 1);
      }
    } else if (r.freq === 'MONTHLY') {
      const idx = month0 + k * r.interval;
      const y = floor(idx / 12), m = (idx % 12) + 1;
      if (y > MAX_YEAR) return;
      periodStart = daysFromCivil(y, m, 1);
      if (r.byMonth.length === 0 || r.byMonth.includes(m)) monthCands(y, m, r, sd, cands);
    } else {
      const y = sy + k * r.interval;
      if (y > MAX_YEAR) return;
      periodStart = daysFromCivil(y, 1, 1);
      yearCands(y, r, sm, sd, cands);
    }
    if (periodStart > highDay || periodStart > MAX_DAY) return;
    uniqSorted(cands);
    if (r.bySetPos.length && cands.length) {
      const picked: number[] = [];
      for (const p of r.bySetPos) { const c = p > 0 ? cands[p - 1] : cands[cands.length + p]; if (c !== undefined) picked.push(c); }
      cands.length = 0;
      for (const c of uniqSorted(picked)) cands.push(c);
    }
    for (const c of cands) {
      if (c <= startDay) continue;
      if (c > MAX_DAY || c * DAY + tod > untilWall) return;
      if (r.count && produced >= r.count) return;
      produced++;
      if (c > highDay) return;
      if (c >= lowDay && !emit(c)) return;
    }
    if (r.count && produced >= r.count) return;
  }
}

export function expand(ev: CalEvent, fromMs: number, toMs: number, viewerTz?: string, limit?: number): Occurrence[] {
  try { return expandInner(ev, fromMs, toMs, viewerTz, limit); } catch { return []; }
}

function expandInner(ev: CalEvent, fromMs: number, toMs: number, viewerTz: string | undefined, limit: number | undefined): Occurrence[] {
  if (!ev || ev.status === 'cancelled') return [];
  if (!(fromMs < toMs)) return [];               // also rejects NaN
  const lim = limit === undefined || !Number.isFinite(limit) ? 1000 : Math.max(0, Math.min(MAX_LIMIT, floor(limit)));
  if (lim === 0) return [];
  const allDay = !!ev.allDay;
  let startMs = parseWall(ev.start);
  if (Number.isNaN(startMs)) return [];
  if (allDay) startMs = floor(startMs / DAY) * DAY;
  const zone = resolveZone(allDay ? '' : ev.tz, viewerTz);
  const startDay = floor(startMs / DAY);
  const tod = startMs - startDay * DAY;
  const snap = (ms: number): number => (allDay ? floor(ms / DAY) * DAY : ms);
  const durOf = (d: unknown): number => { const n = durMin(d); return Number.isNaN(n) || n < 0 ? NaN : n; };
  let baseDur = durOf(ev.dur);
  if (Number.isNaN(baseDur)) baseDur = allDay ? 1440 : 0;
  if (allDay) baseDur = Math.max(1440, Math.ceil(baseDur / 1440) * 1440);

  // Overrides, keyed by the wall ms of the ORIGINAL occurrence.
  const ovs = new Map<number, Override>();
  let maxDur = baseDur;
  const lo0 = Math.max(fromMs, MIN_WALL) - SLACK, hi0 = Math.min(toMs, MAX_WALL) + SLACK;
  let low = lo0 - maxDur * MIN, high = hi0;
  if (ev.overrides && typeof ev.overrides === 'object') {
    let n = 0;
    for (const key of Object.keys(ev.overrides)) {
      if (++n > 5000) break;
      const k = parseWall(key), o = ev.overrides[key];
      if (Number.isNaN(k) || !o || typeof o !== 'object') continue;
      ovs.set(snap(k), o);
      const od = durOf(o.dur);
      if (od > maxDur) maxDur = od;
    }
    low = lo0 - maxDur * MIN;
    // An occurrence MOVED into the window must be generated even though its original time is outside it.
    for (const [k, o] of ovs) {
      const ns = parseWall(o.start);
      if (Number.isNaN(ns) || ns === k) continue;
      if (ns < hi0 && ns + maxDur * MIN > lo0 - maxDur * MIN) { if (k < low) low = k; if (k + 1 > high) high = k + 1; }
    }
  }

  const ex = new Set<number>(), exDays = new Set<number>();
  if (Array.isArray(ev.exdates)) for (const e of ev.exdates) {
    const w = parseWall(e);
    if (Number.isNaN(w)) continue;
    if (allDay || e.length === 10) exDays.add(floor(w / DAY)); else ex.add(w);
  }

  const out: Occurrence[] = [];
  const seen = new Set<number>();
  const collect = (keyMs: number): void => {
    if (seen.has(keyMs)) return;
    seen.add(keyMs);
    if (ex.has(keyMs) || exDays.has(floor(keyMs / DAY))) return;
    const o = ovs.get(keyMs);
    if (o && o.status === 'cancelled') return;
    let ws = keyMs, dur = baseDur;
    if (o) {
      const ns = parseWall(o.start);
      if (!Number.isNaN(ns)) ws = snap(ns);
      const od = durOf(o.dur);
      if (!Number.isNaN(od)) dur = allDay ? Math.max(1440, Math.ceil(od / 1440) * 1440) : od;
    }
    const we = Math.min(MAX_WALL, ws + dur * MIN);
    if (ws >= hi0 || we < lo0) return;          // cheap wall-space reject before touching Intl
    const start = wallToInstant(ws, zone);
    const end = Math.max(start, wallToInstant(we, zone));
    if (!(start < toMs) || !(end > fromMs || (end === start && start >= fromMs))) return;
    out.push({ key: fmtWall(keyMs, allDay), start, end, wallStart: fmtWall(ws, allDay), wallEnd: fmtWall(we, allDay), allDay, override: !!o });
  };

  const rule = ev.rrule ? parseRule(ev.rrule) : null;
  if (rule) {
    let untilWall = Infinity;
    if (!Number.isNaN(rule.until)) {
      if (rule.untilDate) untilWall = rule.until + DAY - 1;                       // the whole UNTIL day is included
      else if (rule.untilZ && !allDay && ev.tz) untilWall = rule.until + offsetMin(rule.until, zone) * MIN;
      else untilWall = rule.until;
      if (allDay) untilWall = floor(untilWall / DAY) * DAY + DAY - 1;
    }
    const clampDay = (ms: number): number => Math.max(-800000, Math.min(MAX_DAY + 1, floor(ms / DAY)));
    walkRule(rule, startDay, tod, untilWall, clampDay(low), clampDay(high), (day) => { collect(day * DAY + tod); return out.length < lim; });
  } else {
    collect(startMs);
  }
  if (Array.isArray(ev.rdates)) {
    let n = 0;
    for (const rd of ev.rdates) {
      if (++n > 20000) break;
      const w = parseWall(rd);
      if (!Number.isNaN(w)) collect(snap(w));
    }
  }
  out.sort((a, b) => a.start - b.start || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  if (out.length > lim) out.length = lim;
  return out;
}

// ---------------------------------------------------------------------------
// describeRule
// ---------------------------------------------------------------------------

const DAY_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function ordinal(n: number): string {
  if (n === -1) return 'last';
  if (n < 0) return `${ordinal(-n)} to last`;
  const t = n % 100;
  return n + (t >= 11 && t <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th');
}

export function describeRule(rrule: string): string {
  let parsed: Rule | null = null;
  try { parsed = parseRule(rrule); } catch { parsed = null; }
  if (!parsed) return 'Repeats';
  const r: Rule = parsed;
  const unit = r.freq === 'DAILY' ? 'day' : r.freq === 'WEEKLY' ? 'week' : r.freq === 'MONTHLY' ? 'month' : 'year';
  const every = r.interval === 1 ? `Every ${unit}` : `Every ${r.interval} ${unit}s`;
  const plain = r.byDay.every(([ord]) => ord === 0);
  const wds = uniqSorted(r.byDay.map(([, wd]) => mod(wd - 1, 7))).map((i) => (i + 1) % 7);   // Monday first
  const dayNames = wds.length === 1 ? DAY_FULL[wds[0]] : wds.map((d) => DAY_SHORT[d]).join(', ');
  const weekdays = plain && wds.length === 5 && !wds.includes(0) && !wds.includes(6);
  const monthDays = (): string => {
    const l = r.byMonthDay;
    if (l.length === 1) return l[0] === -1 ? ' on the last day' : l[0] < 0 ? ` on the ${ordinal(l[0])} day` : ` on day ${l[0]}`;
    return ' on days ' + l.map((n) => (n < 0 ? ordinal(n) : String(n))).join(', ');
  };
  const nthDays = (): string => ' on the ' + r.byDay.map(([ord, wd]) => `${ordinal(ord)} ${DAY_FULL[wd]}`).join(' and ');
  let s: string;
  if (r.freq === 'DAILY' || r.freq === 'WEEKLY') {
    if (weekdays && r.interval === 1) s = 'Every weekday';
    else s = every + (r.byDay.length ? ' on ' + dayNames : '');
  } else if (r.freq === 'MONTHLY') {
    const head = r.interval === 1 ? 'Monthly' : every;
    if (r.bySetPos.length === 1 && r.byDay.length && plain) s = `${head} on the ${ordinal(r.bySetPos[0])} ${weekdays ? 'weekday' : wds.length === 7 ? 'day' : dayNames}`;
    else if (r.bySetPos.length) s = every;
    else if (r.byDay.length && !plain && r.byDay.every(([ord]) => ord !== 0)) s = head + nthDays();
    else if (r.byDay.length) s = `${head} on ${dayNames}`;
    else if (r.byMonthDay.length) s = head + monthDays();
    else s = every;
  } else {
    const months = r.byMonth.map((m) => MONTH_FULL[m - 1]).join(', ');
    if (r.bySetPos.length) s = every;
    else if (r.byMonth.length && r.byDay.length && r.byDay.every(([ord]) => ord !== 0)) s = `${every}${nthDays()} of ${months}`;
    else if (r.byMonth.length === 1 && r.byMonthDay.length === 1 && r.byMonthDay[0] > 0 && !r.byDay.length) s = `${every} on ${r.byMonthDay[0]} ${months}`;
    else if (r.byMonth.length && !r.byDay.length && !r.byMonthDay.length) s = `${every} in ${months}`;
    else s = every;
  }
  if (r.count) s += r.count === 1 ? ', once' : `, ${r.count} times`;
  if (!Number.isNaN(r.until)) {
    const [y, m, d] = civilFromDays(floor(r.until / DAY));
    s += ` until ${d} ${MONTH_SHORT[m - 1]} ${y}`;
  }
  return s;
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

interface Prop { name: string; params: Record<string, string>; head: string; value: string }
interface TimeVal { ms: number; date: boolean; tz: string }
interface Raw { ev: CalEvent; rid: TimeVal | null; ridProp: Prop | null; cancelled: boolean }
interface Ctx { notes: string[]; dropped: number; zones: Map<string, string> }

function addNote(ctx: Ctx, s: string): void {
  if (ctx.notes.includes(s)) return;
  if (ctx.notes.length < MAX_NOTES) ctx.notes.push(s.length > 200 ? s.slice(0, 200) + '…' : s);
  else ctx.dropped++;
}

/** Deterministic local id for a UID (53-bit string hash; not a security boundary). */
export function idForUid(uid: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < uid.length; i++) {
    const c = uid.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 'ev-' + (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

function parseLine(line: string): Prop | null {
  const n = line.length;
  let i = 0;
  while (i < n && line[i] !== ';' && line[i] !== ':') i++;
  if (i === 0 || i >= n) return null;
  const name = line.slice(0, i).toUpperCase();
  if (!/^[A-Z0-9-]+$/.test(name)) return null;
  const params = Object.create(null) as Record<string, string>;
  while (line[i] === ';') {
    i++;
    let j = i;
    while (j < n && line[j] !== '=' && line[j] !== ';' && line[j] !== ':') j++;
    const pn = line.slice(i, j).toUpperCase();
    let pv = '';
    if (line[j] === '=') {
      j++;
      for (;;) {
        if (line[j] === '"') {
          const e = line.indexOf('"', j + 1);
          if (e < 0) return null;
          pv += line.slice(j + 1, e);
          j = e + 1;
        } else {
          let e = j;
          while (e < n && line[e] !== ';' && line[e] !== ':' && line[e] !== ',') e++;
          pv += line.slice(j, e);
          j = e;
        }
        if (line[j] === ',') { pv += ','; j++; continue; }
        break;
      }
    }
    if (pn && !(pn in params)) params[pn] = pv;
    i = j;
  }
  if (line[i] !== ':') return null;
  return { name, params, head: line.slice(0, i), value: line.slice(i + 1) };
}

const unescapeText = (s: string): string => s.replace(/\\([\\;,:"'nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
const decodeParam = (s: string): string => s.replace(/\^([n'^])/g, (_, c: string) => (c === 'n' ? '\n' : c === "'" ? '"' : '^'));

/** 'MAILTO:Jane@Example.com' -> 'jane@example.com'. Other URIs are kept, lowercased. */
function parseAddr(v: string): string {
  return v.trim().replace(/^mailto:/i, '').trim().toLowerCase();
}

function resolveTzid(tzid: string, ctx: Ctx): string {
  const hit = ctx.zones.get(tzid);
  if (hit !== undefined) return hit;
  let z = '';
  if (ctx.zones.size < MAX_ZONE_LOOKUPS) z = mapZone(tzid);
  if (!z) addNote(ctx, `Unknown time zone "${tzid.slice(0, 60)}": its times are kept as written, without a zone`);
  if (ctx.zones.size < MAX_ZONE_LOOKUPS * 4) ctx.zones.set(tzid, z);
  return z;
}

function parseTime(value: string, params: Record<string, string>, ctx: Ctx): TimeVal | null {
  const t = parseBasic(value);
  if (!t) return null;
  if (t.date) return { ms: t.ms, date: true, tz: '' };
  if (t.z) return { ms: t.ms, date: false, tz: 'UTC' };
  const tzid = params.TZID;
  return { ms: t.ms, date: false, tz: tzid ? resolveTzid(tzid, ctx) : '' };
}

/** A time value expressed as wall ms in the event's zone. */
function toEventWall(v: TimeVal, evTz: string): number {
  if (v.date || v.tz === evTz || !v.tz || !evTz) return v.ms;
  const inst = wallToInstant(v.ms, resolveZone(v.tz));
  return inst + offsetMin(inst, resolveZone(evTz)) * MIN;
}

const STATUS_IN: Record<string, CalEvent['status']> = { CONFIRMED: 'confirmed', TENTATIVE: 'tentative', CANCELLED: 'cancelled' };
const PARTSTAT_IN: Record<string, Attendee['status']> = { 'NEEDS-ACTION': 'needs-action', ACCEPTED: 'accepted', DECLINED: 'declined', TENTATIVE: 'tentative' };
const own = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

function buildEvent(props: Prop[], alarms: Prop[][], ctx: Ctx): Raw | null {
  const first = new Map<string, Prop>();
  for (const p of props) if (!first.has(p.name)) first.set(p.name, p);
  const text = (n: string): string => { const p = first.get(n); return p ? unescapeText(p.value) : ''; };
  const title = text('SUMMARY');
  const label = title ? `"${title.slice(0, 40)}"` : 'an untitled event';

  const ds = first.get('DTSTART');
  const st = ds ? parseTime(ds.value, ds.params, ctx) : null;
  if (!st) { addNote(ctx, `Skipped ${label}: it has no readable start time`); return null; }
  const allDay = st.date;
  const tz = allDay ? '' : st.tz;
  const startMs = st.ms;

  let dur = '';
  const de = first.get('DTEND');
  const en = de ? parseTime(de.value, de.params, ctx) : null;
  if (en) {
    const endMs = toEventWall(en, tz);
    if (allDay) dur = fmtDur(floor(endMs / DAY) * DAY > startMs ? (floor(endMs / DAY) * DAY - startMs) / MIN : 1440, true);
    else dur = fmtDur(Math.max(0, Math.round((endMs - startMs) / MIN)), false);
  } else {
    const dp = first.get('DURATION');
    const n = dp ? durMin(dp.value) : NaN;
    if (dp && !Number.isNaN(n) && n >= 0) dur = dp.value.trim().toUpperCase().replace(/^\+/, '');
    else dur = allDay ? 'P1D' : 'PT0M';
  }

  let uid = (first.get('UID')?.value || '').trim();
  if (!uid) {
    uid = 'no-uid-' + idForUid(`${ds ? ds.value : ''}\n${title}`).slice(3);
    addNote(ctx, `${label} had no UID; one was derived from its start and title`);
  }

  const ev: CalEvent = { id: idForUid(uid), uid, title, start: fmtWall(startMs, allDay), tz, dur, allDay, seq: 0 };

  const rr = first.get('RRULE');
  if (rr && rr.value.trim()) {
    ev.rrule = rr.value.trim();
    if (!parseRule(ev.rrule)) addNote(ctx, `${label} repeats in a way that is not supported; only its first occurrence is shown`);
  }
  const loc = text('LOCATION'); if (loc) ev.location = loc;
  const desc = text('DESCRIPTION'); if (desc) ev.notes = desc;
  const url = (first.get('URL')?.value || '').trim(); if (url) ev.url = url;
  const statusKey = (first.get('STATUS')?.value || '').trim().toUpperCase();
  if (own(STATUS_IN, statusKey)) ev.status = STATUS_IN[statusKey];
  const seq = (first.get('SEQUENCE')?.value || '').trim();
  if (/^\d{1,9}$/.test(seq)) ev.seq = +seq;
  const stamp = (first.get('DTSTAMP')?.value || '').trim().toUpperCase();
  if (/^\d{8}T\d{6}Z$/.test(stamp)) ev.stamp = stamp;
  const org = first.get('ORGANIZER');
  if (org) { const addr = parseAddr(org.value); if (addr) ev.organizer = { addr, name: decodeParam(org.params.CN || '') }; }

  const exdates: string[] = [], rdates: string[] = [], attendees: Attendee[] = [], x: Array<[string, string]> = [];
  let extraRules = 0;
  for (const p of props) {
    switch (p.name) {
      case 'EXDATE': case 'RDATE': {
        const list = p.name === 'EXDATE' ? exdates : rdates;
        for (const piece of p.value.split(',')) {
          if (list.length >= 20000) break;
          const v = parseTime(piece.split('/')[0], p.params, ctx);       // RDATE may carry a PERIOD
          if (!v) { if (piece.trim()) addNote(ctx, `${label}: ignored an unreadable ${p.name} value`); continue; }
          // A DATE exclusion on a timed event removes that whole day; everything else is a wall time in the event's zone.
          const s = allDay || (v.date && p.name === 'EXDATE') ? fmtWall(v.ms, true) : fmtWall(toEventWall(v, tz), false);
          if (!list.includes(s)) list.push(s);
        }
        break;
      }
      case 'ATTENDEE': {
        const addr = parseAddr(p.value);
        if (!addr || attendees.length >= 5000) break;
        const ps = (p.params.PARTSTAT || '').toUpperCase();
        const a: Attendee = { addr, name: decodeParam(p.params.CN || ''), status: own(PARTSTAT_IN, ps) ? PARTSTAT_IN[ps] : 'needs-action' };
        if (p.params.ROLE) a.role = p.params.ROLE.toUpperCase();
        if (p.params.RSVP !== undefined) a.rsvp = p.params.RSVP.toUpperCase() === 'TRUE';
        attendees.push(a);
        break;
      }
      case 'RRULE': if (++extraRules === 2) addNote(ctx, `${label} has more than one repeat rule; only the first is used`); break;
      case 'UID': case 'SUMMARY': case 'DTSTART': case 'DTEND': case 'DURATION': case 'RECURRENCE-ID': case 'LOCATION':
      case 'DESCRIPTION': case 'URL': case 'STATUS': case 'SEQUENCE': case 'DTSTAMP': case 'ORGANIZER': case 'BEGIN': case 'END':
        break;
      default:
        if (x.length < 500) x.push([p.head, p.value]);
        break;
    }
  }
  if (exdates.length) ev.exdates = exdates;
  if (rdates.length) ev.rdates = rdates;
  if (attendees.length) ev.attendees = attendees;

  const al: Array<{ before: string }> = [];
  for (const a of alarms) {
    const t = a.find((p) => p.name === 'TRIGGER');
    if (!t) continue;
    const n = durMin(t.value);
    const rel = (t.params.RELATED || 'START').toUpperCase();
    // Only "this long before the start" fits the model; absolute, end-relative and after-start triggers are dropped.
    if (Number.isNaN(n) || n > 0 || rel !== 'START' || (t.params.VALUE || 'DURATION').toUpperCase() !== 'DURATION') continue;
    const before = t.value.trim().toUpperCase().replace(/^[+-]/, '');
    if (al.length < 20 && !al.some((q) => q.before === before)) al.push({ before });
  }
  if (al.length) ev.alarms = al;
  if (x.length) ev.x = x;

  const rp = first.get('RECURRENCE-ID') || null;
  const rid = rp ? parseTime(rp.value, rp.params, ctx) : null;
  return { ev, rid, ridProp: rid ? rp : null, cancelled: ev.status === 'cancelled' };
}

export function parseIcs(text: string): ParsedCalendar {
  const cal: ParsedCalendar = { method: '', name: '', events: [], notes: [] };
  const ctx: Ctx = { notes: cal.notes, dropped: 0, zones: new Map() };
  try { parseInto(typeof text === 'string' ? text : String(text ?? ''), cal, ctx); } catch { addNote(ctx, 'The calendar could not be read completely'); }
  if (ctx.dropped) cal.notes.push(`…and ${ctx.dropped} more`);
  return cal;
}

function parseInto(text: string, cal: ParsedCalendar, ctx: Ctx): void {
  const raws: Raw[] = [];
  const stack: string[] = [];
  let skipDepth = 0, todos = 0, journals = 0, badLines = 0, tooMany = false;
  let cur: Prop[] | null = null, curAlarms: Prop[][] = [], alarm: Prop[] | null = null;

  const finish = (): void => {
    if (!cur) return;
    if (raws.length < MAX_EVENTS) { const r = buildEvent(cur, curAlarms, ctx); if (r) raws.push(r); } else tooMany = true;
    cur = null; curAlarms = []; alarm = null;
  };
  const handle = (line: string): void => {
    if (!line.trim()) return;
    const p = parseLine(line);
    if (!p) { badLines++; return; }
    if (p.name === 'BEGIN') {
      const c = p.value.trim().toUpperCase();
      if (stack.length >= 16) { skipDepth++; return; }
      const parent = stack[stack.length - 1];
      stack.push(c);
      if (c === 'VEVENT' && !cur) { cur = []; curAlarms = []; }
      else if (c === 'VALARM' && cur && parent === 'VEVENT') alarm = [];
      else if (c === 'VTODO' && !cur) todos++;
      else if (c === 'VJOURNAL' && !cur) journals++;
      return;
    }
    if (p.name === 'END') {
      if (skipDepth > 0) { skipDepth--; return; }
      const c = p.value.trim().toUpperCase();
      const at = stack.lastIndexOf(c);
      if (at < 0) { badLines++; return; }
      stack.length = at;
      if (alarm && !stack.includes('VALARM')) { curAlarms.push(alarm); alarm = null; }
      if (cur && !stack.includes('VEVENT')) finish();
      return;
    }
    if (skipDepth > 0) return;
    const top = stack[stack.length - 1];
    if (cur) {
      if (alarm) { if (top === 'VALARM' && alarm.length < 50) alarm.push(p); }
      else if (top === 'VEVENT' && cur.length < 50000) cur.push(p);
      return;
    }
    if (top === 'VCALENDAR' || top === undefined) {
      if (p.name === 'METHOD' && !cal.method) cal.method = p.value.trim().toUpperCase().replace(/[^A-Z-]/g, '').slice(0, 40);
      else if (p.name === 'X-WR-CALNAME' && !cal.name) cal.name = unescapeText(p.value);
    }
  };

  // Unfold: CRLF, LF or CR line ends; a line starting with a space or tab continues the previous one.
  let pending: string[] | null = null;
  let pos = 0;
  const len = text.length;
  while (pos <= len) {
    let e = pos;
    while (e < len) { const ch = text.charCodeAt(e); if (ch === 10 || ch === 13) break; e++; }
    const line = text.slice(pos, e);
    pos = e < len && text.charCodeAt(e) === 13 && text.charCodeAt(e + 1) === 10 ? e + 2 : e + 1;
    const c0 = line.charCodeAt(0);
    if ((c0 === 32 || c0 === 9) && pending) { pending.push(line.slice(1)); continue; }
    if (pending) handle(pending.length === 1 ? pending[0] : pending.join(''));
    pending = [line];
  }
  if (pending) handle(pending.length === 1 ? pending[0] : pending.join(''));
  if (cur) { addNote(ctx, 'The calendar ends in the middle of an event'); finish(); }

  if (badLines) addNote(ctx, `Ignored ${badLines} line${badLines === 1 ? '' : 's'} that could not be read`);
  if (todos) addNote(ctx, `Skipped ${todos} task${todos === 1 ? '' : 's'} (VTODO)`);
  if (journals) addNote(ctx, `Skipped ${journals} journal entr${journals === 1 ? 'y' : 'ies'} (VJOURNAL)`);
  if (tooMany) addNote(ctx, `Only the first ${MAX_EVENTS} events were read`);

  // Fold detached overrides (RECURRENCE-ID) into their master.
  const masters = new Map<string, CalEvent>();
  let dupes = 0;
  for (const r of raws) {
    if (r.rid) continue;
    const have = masters.get(r.ev.uid);
    if (!have) { masters.set(r.ev.uid, r.ev); cal.events.push(r.ev); continue; }
    dupes++;
    if (r.ev.seq >= have.seq) {                  // a later copy with the same or a newer SEQUENCE replaces the earlier one
      cal.events[cal.events.indexOf(have)] = r.ev;
      masters.set(r.ev.uid, r.ev);
    }
  }
  if (dupes) addNote(ctx, `${dupes} event${dupes === 1 ? ' was' : 's were'} listed more than once; the newest copy was kept`);
  for (const r of raws) {
    if (!r.rid || !r.ridProp) continue;
    const m = masters.get(r.ev.uid);
    if (!m) {                                    // no master in this file: a standalone event that remembers what it replaces
      const ev = r.ev;
      ev.id = idForUid(`${ev.uid}\n${r.ridProp.value.trim()}`);
      (ev.x ||= []).push([r.ridProp.head, r.ridProp.value]);
      cal.events.push(ev);
      continue;
    }
    const keyMs = m.allDay ? floor(r.rid.ms / DAY) * DAY : toEventWall(r.rid, m.tz);
    const key = fmtWall(keyMs, m.allDay);
    if (r.cancelled) {
      if (!(m.exdates ||= []).includes(key)) m.exdates.push(key);
      if (m.overrides && own(m.overrides, key)) delete m.overrides[key];
      continue;
    }
    const o = r.ev;
    const ov: Override = {};
    if (o.title !== m.title) ov.title = o.title;
    const oStartMs = parseWall(o.start);
    const oStart = fmtWall(m.allDay ? floor(oStartMs / DAY) * DAY : toEventWall({ ms: oStartMs, date: o.allDay, tz: o.tz }, m.tz), m.allDay);
    if (oStart !== key) ov.start = oStart;
    if (o.dur !== m.dur) ov.dur = o.dur;
    if ((o.location || '') !== (m.location || '')) ov.location = o.location || '';
    if ((o.notes || '') !== (m.notes || '')) ov.notes = o.notes || '';
    if (o.status && o.status !== m.status) ov.status = o.status;
    (m.overrides ||= {})[key] = ov;
  }
}

// ---------------------------------------------------------------------------
// Serializing
// ---------------------------------------------------------------------------

const escText = (s: string): string => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');

function paramVal(s: string): string {
  // eslint-disable-next-line no-control-regex
  const v = String(s).replace(/\^/g, '^^').replace(/\r\n|\r|\n/g, '^n').replace(/"/g, "^'").replace(/[\u0000-\u001f\u007f]/g, '');
  return /[;:,]/.test(v) ? `"${v}"` : v;
}

function addrUri(addr: string): string {
  const a = String(addr).replace(/\s+/g, '');
  return /^[a-z][a-z0-9+.-]*:/i.test(a) ? a : 'mailto:' + a;
}

/** Folds one content line at 75 octets of UTF-8, never inside a character. */
function fold(line: string): string {
  // eslint-disable-next-line no-control-regex
  if (line.length <= 75 && !/[^\u0000-\u007f]/.test(line)) return line;
  let out = '', bytes = 0;
  for (const ch of line) {
    const cp = ch.codePointAt(0) as number;
    const b = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    if (bytes + b > 75) { out += '\r\n '; bytes = 1; }
    out += ch;
    bytes += b;
  }
  return out;
}

function nowStamp(): string {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

function timeProp(name: string, ms: number, tz: string, allDay: boolean): string {
  if (allDay) return `${name};VALUE=DATE:${fmtBasic(ms, true)}`;
  if (tz === 'UTC') return `${name}:${fmtBasic(ms, false)}Z`;
  if (!tz) return `${name}:${fmtBasic(ms, false)}`;
  return `${name};TZID=${tz}:${fmtBasic(ms, false)}`;
}

function timeList(name: string, walls: string[] | undefined, tz: string, allDay: boolean, out: string[]): void {
  if (!Array.isArray(walls)) return;
  const dates: string[] = [], times: string[] = [];
  for (const w of walls) {
    const ms = parseWall(w);
    if (Number.isNaN(ms)) continue;
    if (allDay || w.length === 10) dates.push(fmtBasic(ms, true)); else times.push(fmtBasic(ms, false) + (tz === 'UTC' ? 'Z' : ''));
  }
  if (dates.length) out.push(`${name};VALUE=DATE:${dates.join(',')}`);
  if (times.length) out.push(`${name}${tz && tz !== 'UTC' ? ';TZID=' + tz : ''}:${times.join(',')}`);
}

/** The zone a model event is written in: '' for floating/all-day/unusable ids. */
function writeZone(ev: CalEvent): string {
  if (ev.allDay || !ev.tz) return '';
  if (ev.tz === 'UTC') return 'UTC';
  return acceptZone(ev.tz) === ev.tz ? ev.tz : '';
}

const STATUS_OUT: Record<string, string> = { confirmed: 'CONFIRMED', tentative: 'TENTATIVE', cancelled: 'CANCELLED' };
const PARTSTAT_OUT: Record<string, string> = { 'needs-action': 'NEEDS-ACTION', accepted: 'ACCEPTED', declined: 'DECLINED', tentative: 'TENTATIVE' };
const RESERVED = new Set(['BEGIN', 'END', 'UID', 'SUMMARY', 'DTSTART', 'DTEND', 'DURATION', 'RRULE', 'EXDATE', 'RDATE', 'LOCATION',
  'DESCRIPTION', 'URL', 'STATUS', 'SEQUENCE', 'DTSTAMP', 'ORGANIZER', 'ATTENDEE']);

function timeLines(ev: CalEvent, startMs: number, tz: string, out: string[]): void {
  out.push(timeProp('DTSTART', startMs, tz, ev.allDay));
  const n = durMin(ev.dur);
  if (Number.isNaN(n) || n < 0) out.push(timeProp('DTEND', startMs + (ev.allDay ? DAY : 0), tz, ev.allDay));
  else if (fmtDur(n, ev.allDay) === ev.dur) out.push(timeProp('DTEND', startMs + n * MIN, tz, ev.allDay));
  else out.push('DURATION:' + ev.dur.trim().toUpperCase().replace(/^\+/, ''));   // keeps a non-canonical spelling exact
}

function organizerLine(o: { addr: string; name: string }): string {
  return `ORGANIZER${o.name ? ';CN=' + paramVal(o.name) : ''}:${addrUri(o.addr)}`;
}

function attendeeLine(a: Attendee): string {
  let s = 'ATTENDEE';
  if (a.name) s += ';CN=' + paramVal(a.name);
  const role = a.role ? String(a.role).toUpperCase().replace(/[^A-Z0-9-]/g, '') : '';
  if (role) s += ';ROLE=' + role;
  s += ';PARTSTAT=' + (own(PARTSTAT_OUT, a.status) ? PARTSTAT_OUT[a.status] : 'NEEDS-ACTION');
  if (a.rsvp !== undefined) s += ';RSVP=' + (a.rsvp ? 'TRUE' : 'FALSE');
  return `${s}:${addrUri(a.addr)}`;
}

/** One VEVENT. ridMs = the original occurrence when this is a detached override. */
function vevent(ev: CalEvent, ridMs: number, stamp: string, out: string[]): void {
  let startMs = parseWall(ev.start);
  if (Number.isNaN(startMs)) return;
  if (ev.allDay) startMs = floor(startMs / DAY) * DAY;
  const tz = writeZone(ev);
  out.push('BEGIN:VEVENT', 'UID:' + String(ev.uid), 'DTSTAMP:' + (ev.stamp && /^\d{8}T\d{6}Z$/.test(ev.stamp) ? ev.stamp : stamp));
  out.push('SEQUENCE:' + (Number.isFinite(ev.seq) && ev.seq > 0 ? floor(ev.seq) : 0));
  if (!Number.isNaN(ridMs)) out.push(timeProp('RECURRENCE-ID', ridMs, tz, ev.allDay));
  timeLines(ev, startMs, tz, out);
  if (ev.title) out.push('SUMMARY:' + escText(ev.title));
  if (ev.location) out.push('LOCATION:' + escText(ev.location));
  if (ev.notes) out.push('DESCRIPTION:' + escText(ev.notes));
  if (ev.url) out.push('URL:' + String(ev.url));
  if (ev.status && own(STATUS_OUT, ev.status)) out.push('STATUS:' + STATUS_OUT[ev.status]);
  if (ev.rrule) out.push('RRULE:' + String(ev.rrule));
  timeList('EXDATE', ev.exdates, tz, ev.allDay, out);
  timeList('RDATE', ev.rdates, tz, ev.allDay, out);
  if (ev.organizer && ev.organizer.addr) out.push(organizerLine(ev.organizer));
  if (Array.isArray(ev.attendees)) for (const a of ev.attendees) if (a && a.addr) out.push(attendeeLine(a));
  if (Array.isArray(ev.x)) for (const pair of ev.x) {
    if (!Array.isArray(pair) || typeof pair[0] !== 'string' || typeof pair[1] !== 'string') continue;
    const m = /^([A-Za-z0-9-]+)(;.*)?$/.exec(pair[0]);
    if (!m || RESERVED.has(m[1].toUpperCase())) continue;
    if (m[1].toUpperCase() === 'RECURRENCE-ID' && !Number.isNaN(ridMs)) continue;
    out.push(`${pair[0]}:${pair[1]}`);
  }
  if (Array.isArray(ev.alarms)) for (const a of ev.alarms) {
    const n = a ? durMin(a.before) : NaN;
    if (Number.isNaN(n) || n < 0) continue;
    out.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Reminder', 'TRIGGER:-' + a.before.trim().toUpperCase().replace(/^\+/, ''), 'END:VALARM');
  }
  out.push('END:VEVENT');
}

function eventLines(ev: CalEvent, stamp: string, out: string[]): void {
  vevent(ev, NaN, stamp, out);
  if (!ev.overrides || typeof ev.overrides !== 'object') return;
  for (const key of Object.keys(ev.overrides).sort()) {
    const o = ev.overrides[key];
    let k = parseWall(key);
    if (Number.isNaN(k) || !o || typeof o !== 'object') continue;
    if (ev.allDay) k = floor(k / DAY) * DAY;
    const inst: CalEvent = {
      id: ev.id, uid: ev.uid, tz: ev.tz, allDay: ev.allDay, seq: ev.seq, stamp: ev.stamp,
      title: o.title !== undefined ? o.title : ev.title,
      start: o.start !== undefined && !Number.isNaN(parseWall(o.start)) ? o.start : fmtWall(k, ev.allDay),
      dur: o.dur !== undefined ? o.dur : ev.dur,
      location: o.location !== undefined ? o.location : ev.location,
      notes: o.notes !== undefined ? o.notes : ev.notes,
      status: o.status !== undefined ? o.status : ev.status,
      url: ev.url, organizer: ev.organizer, attendees: ev.attendees,
    };
    vevent(inst, k, stamp, out);
  }
}

// --- VTIMEZONE, generated from Intl ---

interface Transition { at: number; from: number; to: number }
const transCache = new Map<string, Transition[]>();

/** Offset changes of zone z during a UTC year, each located to the minute. */
function transitions(z: string, year: number): Transition[] {
  const ck = `${z}|${year}`;
  const hit = transCache.get(ck);
  if (hit) return hit;
  const out: Transition[] = [];
  const t0 = daysFromCivil(year, 1, 1) * DAY, t1 = daysFromCivil(year + 1, 1, 1) * DAY;
  let prev = offsetMin(t0, z);
  for (let t = t0 + DAY; t <= t1 && out.length < 8; t += DAY) {
    const cur = offsetMin(t, z);
    if (cur === prev) continue;
    let lo = t - DAY, hi = t;
    while (hi - lo > MIN) {
      const mid = lo + floor((hi - lo) / (2 * MIN)) * MIN;
      if (offsetMin(mid, z) === prev) lo = mid; else hi = mid;
    }
    out.push({ at: hi, from: prev, to: offsetMin(hi, z) });
    prev = cur;
  }
  if (transCache.size >= 256) transCache.clear();
  transCache.set(ck, out);
  return out;
}

function utcOffset(minutes: number): string {
  const a = Math.abs(minutes);
  return `${minutes < 0 ? '-' : '+'}${pad(floor(a / 60))}${pad(a % 60)}`;
}

/** 'FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU|<minutes into the day>' for a transition's local onset. */
function yearlyRuleOf(t: Transition): string {
  const local = t.at + t.from * MIN;
  const day = floor(local / DAY);
  const [y, m, d] = civilFromDays(day);
  const ord = d > daysInMonth(y, m) - 7 ? -1 : Math.ceil(d / 7);
  return `FREQ=YEARLY;BYMONTH=${m};BYDAY=${ord}${WD[dowOf(day)]}|${local - day * DAY}|${t.from}|${t.to}`;
}

function vtimezone(z: string, minYear: number, maxYear: number, out: string[]): void {
  const ref = Math.max(1970, Math.min(2200, minYear - 1));
  const a = transitions(z, ref), b = transitions(z, ref + 1);
  out.push('BEGIN:VTIMEZONE', 'TZID:' + z);
  const obs = (t: Transition, rule: string): void => {
    const comp = t.to > t.from ? 'DAYLIGHT' : 'STANDARD';
    out.push('BEGIN:' + comp, 'DTSTART:' + fmtBasic(t.at + t.from * MIN, false), 'TZOFFSETFROM:' + utcOffset(t.from), 'TZOFFSETTO:' + utcOffset(t.to));
    if (rule) out.push('RRULE:' + rule);
    out.push('END:' + comp);
  };
  const fixed = (off: number): void => {
    out.push('BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:' + utcOffset(off), 'TZOFFSETTO:' + utcOffset(off), 'END:STANDARD');
  };
  if (a.length === 2 && b.length === 2 && yearlyRuleOf(a[0]) === yearlyRuleOf(b[0]) && yearlyRuleOf(a[1]) === yearlyRuleOf(b[1])) {
    for (const t of a) obs(t, yearlyRuleOf(t).split('|')[0]);      // a regular zone: two observances that recur yearly
  } else {
    fixed(offsetMin(daysFromCivil(ref, 1, 1) * DAY, z));             // no DST, or an irregular zone: list what happens
    const last = Math.min(Math.max(maxYear, minYear) + 1, ref + 25);
    for (let y = ref; y <= last; y++) for (const t of transitions(z, y)) obs(t, '');
  }
  out.push('END:VTIMEZONE');
}

function collectZones(events: CalEvent[]): Map<string, [number, number]> {
  const zones = new Map<string, [number, number]>();
  for (const ev of events) {
    if (!ev || typeof ev !== 'object') continue;
    const tz = writeZone(ev);
    if (!tz || tz === 'UTC') continue;
    const s = parseWall(ev.start);
    if (Number.isNaN(s)) continue;
    const y0 = civilFromDays(floor(s / DAY))[0];
    const y1 = ev.rrule ? y0 + 5 : y0;
    const have = zones.get(tz);
    if (have) { have[0] = Math.min(have[0], y0); have[1] = Math.max(have[1], y1); } else zones.set(tz, [y0, y1]);
  }
  return zones;
}

function finishCalendar(lines: string[]): string {
  // eslint-disable-next-line no-control-regex
  return lines.map((l) => fold(l.replace(/[\r\n\u0000]/g, ''))).join('\r\n') + '\r\n';
}

export function serializeIcs(events: CalEvent[], opts?: { method?: string; name?: string }): string {
  const L: string[] = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//bento//mail//EN', 'CALSCALE:GREGORIAN'];
  try {
    const method = opts && opts.method ? String(opts.method).toUpperCase().replace(/[^A-Z-]/g, '') : '';
    if (method) L.push('METHOD:' + method);
    if (opts && opts.name) L.push('X-WR-CALNAME:' + escText(opts.name));
    const list = Array.isArray(events) ? events.filter((e) => e && typeof e === 'object') : [];
    for (const [z, [y0, y1]] of collectZones(list)) vtimezone(z, y0, y1, L);
    const stamp = nowStamp();
    for (const ev of list) {
      const at = L.length;
      try { eventLines(ev, stamp, L); } catch { L.length = at; }       // a broken event is left out, never half-written
    }
  } catch { /* a calendar with what was written so far is still valid */ }
  L.push('END:VCALENDAR');
  return finishCalendar(L);
}

export function makeReply(ev: CalEvent, attendeeAddr: string, status: 'accepted' | 'declined' | 'tentative', name?: string, comment?: string): string {
  const L: string[] = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//bento//mail//EN', 'CALSCALE:GREGORIAN', 'METHOD:REPLY'];
  try {
    const addr = parseAddr(String(attendeeAddr ?? ''));
    let startMs = parseWall(ev.start);
    if (!Number.isNaN(startMs) && addr) {
      if (ev.allDay) startMs = floor(startMs / DAY) * DAY;
      const tz = writeZone(ev);
      for (const [z, [y0, y1]] of collectZones([ev])) vtimezone(z, y0, y1, L);
      const n = durMin(ev.dur);
      const endMs = startMs + (Number.isNaN(n) || n < 0 ? (ev.allDay ? DAY : 0) : n * MIN);
      L.push('BEGIN:VEVENT', 'UID:' + String(ev.uid), 'DTSTAMP:' + nowStamp(), 'SEQUENCE:' + (Number.isFinite(ev.seq) && ev.seq > 0 ? floor(ev.seq) : 0));
      // A reply to one instance of a series (an override that arrived without its master) must name that instance.
      if (Array.isArray(ev.x)) for (const pair of ev.x) if (Array.isArray(pair) && /^RECURRENCE-ID(;|$)/i.test(String(pair[0]))) { L.push(`${pair[0]}:${pair[1]}`); break; }
      L.push(timeProp('DTSTART', startMs, tz, ev.allDay), timeProp('DTEND', endMs, tz, ev.allDay));
      if (ev.title) L.push('SUMMARY:' + escText(ev.title));
      if (ev.organizer && ev.organizer.addr) L.push(organizerLine(ev.organizer));
      const known = Array.isArray(ev.attendees) ? ev.attendees.find((a) => a && a.addr === addr) : undefined;
      L.push(attendeeLine({ addr, name: name !== undefined ? name : known ? known.name : '', status: own(PARTSTAT_OUT, status) ? status : 'tentative' }));
      // The replier's note to the organiser (RFC 5546 allows COMMENT in a REPLY). Text only.
      // eslint-disable-next-line no-control-regex
      const note = typeof comment === 'string' ? comment.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim() : '';
      if (note) L.push('COMMENT:' + escText(note));
      L.push('END:VEVENT');
    }
  } catch { /* fall through with a valid, empty reply */ }
  L.push('END:VCALENDAR');
  return finishCalendar(L);
}
