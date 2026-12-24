// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Quick add: one line of plain words into an event draft.
//
//   "Lunch with Ana fri 1pm 90m"
//   "Standup every weekday 9:15"
//   "Flight to Lisbon dec 28 07:40 Europe/Lisbon"
//   "Dentist tomorrow 3-4pm at Main St 12"
//   "Offsite jan 5-7"
//   "call with Bo in 2 days 10am for 30 min"
//
// Pure: no DOM, no clock, no machine zone. The caller passes "now" as a WALL
// time in the viewer's zone and that zone; the draft is wall time plus a zone,
// exactly what the store keeps (ical.ts: CalEvent). DST is therefore not this
// module's business: "in 1 week 10am" is 10:00 on the wall whatever the clocks
// did in between, and the engine turns it into an instant last.
//
// The rules a person can predict (the rig holds each):
//  - Every recognised phrase is cut out of the text; what is left is the
//    title, and " at <place>" / " @ <place>" in what is left is the location.
//  - A time without am/pm: 1 to 7 means pm ("at 3" is 15:00); a leading zero
//    or an hour from 13 is a 24-hour clock ("07:40"); 8 to 12 are as written.
//    A bare number is a time only after "at" or "@" ("Main St 12" is not).
//  - "3-4pm": the suffix is shared; "11-1pm" is 11:00 to 13:00. An end at or
//    before the start runs past midnight.
//  - A weekday is the next one: today only while its time is still ahead;
//    "next fri" is never today. A date without a year is the next such date.
//  - No date: today while the time is ahead, else tomorrow. A date without a
//    time is all day; a range of dates ("jan 5-7") is all day over every day.
//  - The zone: an IANA name ("Europe/Lisbon"), "<city> time", or a zone
//    abbreviation right after a time ("3pm PST"). Otherwise the viewer's.
//  - "every day | weekday | week | month | year | monday[s] ..." is a simple
//    RRULE; the first occurrence is on a day the rule allows.
//
// The text is the viewer's own, but the result is still only ever text: the
// caller shows it with textContent.

import { civilFromDay, dayFromCivil, daysInMonth, dowOf, wallMinutes, wallFromMinutes, ymd, addMonths } from './callayout.ts';
import { fmtDuration } from './cal-edit.ts';

export interface QuickDraft {
  title: string
  /** wall time, 'YYYY-MM-DDTHH:MM', or 'YYYY-MM-DD' when all day */
  start: string
  /** IANA zone; '' for all day (floating), as the store keeps it */
  tz: string
  /** ISO 8601 duration ('PT1H30M', 'P3D') */
  dur: string
  allDay: boolean
  location?: string
  rrule?: string
  /** true when a day or a time was read from the text (else: the defaults) */
  dated: boolean
}

export interface QuickOptions {
  /** the viewer's wall clock now, 'YYYY-MM-DDTHH:MM' */
  now: string
  /** the viewer's zone */
  tz: string
}

const MAX_TEXT = 500;
const L = '(?<![\\p{L}\\p{N}_])';
const R = '(?![\\p{L}\\p{N}_])';
const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const DOW_NC = '(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)';
const ORD = '(?:st|nd|rd|th)?';
const AP = '(am|pm|a\\.m\\.|p\\.m\\.)';
const T = `(\\d{1,2})(?:[:.](\\d{2}))?\\s*${AP}?`;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const WORKDAYS = [1, 2, 3, 4, 5];
const WORDNUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

const monthOf = (s: string): number => MONTHS.indexOf(s.slice(0, 3).toLowerCase()) + 1;
const dowIndex = (s: string): number => DAYS.indexOf(s.slice(0, 3).toLowerCase());
const num = (s: string): number => (s in WORDNUM ? WORDNUM[s] : +s);

// ───────────────────────────────────────────────────────────────── zones

const ABBR: Record<string, string> = {
  UTC: 'UTC', GMT: 'UTC', Z: 'UTC',
  PT: 'America/Los_Angeles', PST: 'America/Los_Angeles', PDT: 'America/Los_Angeles',
  MT: 'America/Denver', MST: 'America/Denver', MDT: 'America/Denver',
  CT: 'America/Chicago', CST: 'America/Chicago', CDT: 'America/Chicago',
  ET: 'America/New_York', EST: 'America/New_York', EDT: 'America/New_York',
  BST: 'Europe/London', WET: 'Europe/Lisbon', WEST: 'Europe/Lisbon',
  CET: 'Europe/Berlin', CEST: 'Europe/Berlin', EET: 'Europe/Athens', EEST: 'Europe/Athens',
  IST: 'Asia/Kolkata', JST: 'Asia/Tokyo', KST: 'Asia/Seoul', SGT: 'Asia/Singapore',
  AEST: 'Australia/Sydney', AEDT: 'Australia/Sydney', NZST: 'Pacific/Auckland', NZDT: 'Pacific/Auckland',
};

/** Cities people say that are not the name of their zone. */
const CITY_ALIASES: Record<string, string> = {
  'nyc': 'America/New_York', 'boston': 'America/New_York', 'washington': 'America/New_York', 'miami': 'America/New_York', 'atlanta': 'America/New_York',
  'san francisco': 'America/Los_Angeles', 'sf': 'America/Los_Angeles', 'la': 'America/Los_Angeles', 'seattle': 'America/Los_Angeles',
  'austin': 'America/Chicago', 'dallas': 'America/Chicago', 'houston': 'America/Chicago',
  'munich': 'Europe/Berlin', 'frankfurt': 'Europe/Berlin', 'hamburg': 'Europe/Berlin', 'cologne': 'Europe/Berlin',
  'barcelona': 'Europe/Madrid', 'milan': 'Europe/Rome', 'geneva': 'Europe/Zurich', 'porto': 'Europe/Lisbon', 'edinburgh': 'Europe/London',
  'mumbai': 'Asia/Kolkata', 'delhi': 'Asia/Kolkata', 'new delhi': 'Asia/Kolkata', 'bangalore': 'Asia/Kolkata', 'bengaluru': 'Asia/Kolkata',
  'beijing': 'Asia/Shanghai', 'shenzhen': 'Asia/Shanghai', 'osaka': 'Asia/Tokyo', 'kyoto': 'Asia/Tokyo',
  'saigon': 'Asia/Ho_Chi_Minh', 'kiev': 'Europe/Kyiv', 'utc': 'UTC', 'gmt': 'UTC',
};

const zoneOk = new Map<string, boolean>();
export function validIana(tz: string): boolean {
  if (!tz || tz.length > 64) return false;
  let ok = zoneOk.get(tz);
  if (ok === undefined) {
    try { new Intl.DateTimeFormat('en', { timeZone: tz }); ok = true; } catch { ok = false; }
    if (zoneOk.size > 256) zoneOk.clear();
    zoneOk.set(tz, ok);
  }
  return ok;
}

let cities: Map<string, string> | null = null;
/** The zone a city name stands for, from the zones the runtime knows plus a few aliases; '' when none. */
export function cityZone(name: string): string {
  if (!cities) {
    cities = new Map();
    let list: string[] = [];
    try { list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? []; } catch { list = []; }
    for (const z of list) {
      const city = (z.split('/').pop() || '').replace(/_/g, ' ').toLowerCase();
      if (city && !cities.has(city) && z.includes('/')) cities.set(city, z);
    }
    for (const [k, v] of Object.entries(CITY_ALIASES)) if (validIana(v)) cities.set(k, v);
  }
  return cities.get(name.toLowerCase().replace(/[\s_-]+/g, ' ').trim()) ?? '';
}

// ──────────────────────────────────────────────────────────────── scanning

/** The text being read. A recognised phrase is cut out (replaced by a gap no
 *  later pattern can match across), so each phrase is read once. */
class Scan {
  s: string;
  constructor(s: string) { this.s = s; }
  take(src: string, accept?: (m: RegExpExecArray) => boolean, flags = 'giu'): RegExpExecArray | null {
    const re = new RegExp(src, flags);
    let m: RegExpExecArray | null;
    let guard = 0;
    while ((m = re.exec(this.s)) && guard++ < 200) {
      if (!m[0].length) { re.lastIndex++; continue; }
      if (!accept || accept(m)) {
        this.s = this.s.slice(0, m.index) + '\u0001'.repeat(m[0].length) + this.s.slice(m.index + m[0].length);
        return m;
      }
      re.lastIndex = m.index + 1;
    }
    return null;
  }
}

interface ClockTime { min: number; ap: '' | 'am' | 'pm'; literal: boolean }

/** One clock reading. `literal`: written on a 24-hour clock (leading zero, 0, or 13 and up). */
function clock(h: string, m: string | undefined, ap: string | undefined): ClockTime | null {
  const hh = +h, mm = m === undefined ? 0 : +m;
  if (!(mm >= 0 && mm < 60)) return null;
  const a = !ap ? '' : ap[0].toLowerCase() === 'a' ? 'am' : 'pm';
  if (a) {
    if (hh < 1 || hh > 12) return null;
    return { min: (hh % 12 + (a === 'pm' ? 12 : 0)) * 60 + mm, ap: a, literal: false };
  }
  if (hh > 24) return null;
  const literal = hh === 0 || hh >= 13 || (h.length === 2 && h[0] === '0');
  return { min: (hh % 24) * 60 + mm, ap: '', literal };
}

/** A lone time with no am/pm: 1 to 7 reads as the afternoon. */
const defaultHalf = (c: ClockTime): number => (!c.ap && !c.literal && c.min >= 60 && c.min < 8 * 60 ? c.min + 720 : c.min);

/** Read a range "a - b": a suffix on one side is shared when that keeps the order. */
function range(a: ClockTime, b: ClockTime): [number, number] {
  let s: number, e: number;
  if (!a.ap && !a.literal && b.ap) {
    // "3-4pm", "11-1pm": the latest reading of the start that is before the end
    const am = a.min % 720, pm = am + 720;
    e = b.min;
    s = pm < e ? pm : am < e ? am : (b.ap === 'pm' ? pm : am);
  } else if (a.ap && !b.ap && !b.literal) {
    s = a.min;
    const am = b.min % 720, pm = am + 720;
    e = am > s ? am : pm > s ? pm : am;
  } else {
    s = defaultHalf(a);
    e = b.min;
    if (!b.ap && !b.literal && e <= s && e < 720) e += 720;
  }
  if (e <= s) e += 1440;     // past midnight
  return [s, e];
}

const cleanTitle = (s: string): string => {
  const words = s.replace(/\u0001+/g, ' ').replace(/\s+/g, ' ').trim();
  const edge = /^(?:on|at|@|from|for|in|by|starting|,|-|–|—|·)\s+|\s+(?:on|at|@|from|for|in|by|starting|,|-|–|—|·)$|^[,\-–—·]+|[,\-–—·]+$/i;
  let out = words, prev = '';
  while (out !== prev) { prev = out; out = out.replace(edge, '').trim(); }
  return out;
};

// ───────────────────────────────────────────────────────────────── parse

export function parseQuickAdd(text: string, opts: QuickOptions): QuickDraft {
  // eslint-disable-next-line no-control-regex
  const input = String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, MAX_TEXT);
  const sc = new Scan(input);
  const nowMin = wallMinutes(opts.now);
  const today = Math.floor(nowMin / 1440);
  const nowTod = nowMin - today * 1440;
  const [thisYear] = civilFromDay(today);

  let tz = '';
  let allDay = false;
  let rrule = '';
  let ruleDays: number[] | null = null;   // the weekdays a first occurrence may fall on
  let day: number | null = null;          // an explicit or relative date
  let endDay: number | null = null;       // the last day of a date range
  let weekday: number | null = null;
  let weekdayMod = '';
  let startMin: number | null = null;     // minutes of the day
  let endMin: number | null = null;
  let durMin: number | null = null;
  let durDays: number | null = null;
  let defaultTime: number | null = null;  // "tonight"
  let exact: number | null = null;        // "in 2 hours": an absolute wall minute

  // zones
  sc.take(`${L}(?:in\\s+)?([A-Za-z]+(?:/[A-Za-z0-9_+\\-]+){1,2})${R}`, (m) => {
    if (!validIana(m[1])) return false;
    tz = m[1];
    return true;
  });
  if (!tz) {
    for (const n of [3, 2, 1]) {
      const words = Array.from({ length: n }, () => '\\p{L}+').join('[\\s_-]');
      if (sc.take(`${L}(?:in\\s+)?(${words})\\s+time${R}`, (m) => { const z = cityZone(m[1]); if (!z) return false; tz = z; return true; })) break;
    }
  }
  if (!tz) {
    sc.take(`(?<=(?:\\d|am|pm|a\\.m\\.|p\\.m\\.|noon|midnight|\\u0001)\\s?)(${Object.keys(ABBR).join('|')})(?![\\p{L}\\p{N}_])`, (m) => { tz = ABBR[m[1]]; return true; }, 'gu');
  }

  sc.take(`${L}all[\\s-]?day${R}`, () => { allDay = true; return true; });

  // repeats
  const setRule = (freq: string, other: boolean, byday?: number[]) => {
    rrule = `FREQ=${freq}${other ? ';INTERVAL=2' : ''}${byday ? `;BYDAY=${byday.map((d) => BYDAY[d]).join(',')}` : ''}`;
    if (byday) ruleDays = byday;
  };
  sc.take(`${L}(?:every|each)\\s+(other\\s+)?(day|weekday|week|month|year|${DOW_NC}s?(?:\\s*(?:,|and|&|\\+)\\s*${DOW_NC}s?)*)${R}`, (m) => {
    const what = m[2].toLowerCase(), other = !!m[1];
    if (what === 'day') setRule('DAILY', other);
    else if (what === 'weekday') setRule('WEEKLY', other, WORKDAYS);
    else if (what === 'week') setRule('WEEKLY', other);
    else if (what === 'month') setRule('MONTHLY', other);
    else if (what === 'year') setRule('YEARLY', other);
    else {
      const ds = [...new Set(what.split(/\s*(?:,|and|&|\+)\s*/).map(dowIndex).filter((d) => d >= 0))].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      setRule('WEEKLY', other, ds);
    }
    return true;
  });
  if (!rrule) {
    sc.take(`${L}(?:on\\s+)?(daily|weekly|monthly|yearly|annually|weekdays)${R}`, (m) => {
      const w = m[1].toLowerCase();
      if (w === 'weekdays') setRule('WEEKLY', false, WORKDAYS);
      else setRule(w === 'annually' ? 'YEARLY' : w.toUpperCase(), false);
      // "Weekly sync": the first word repeats the event AND stays its name
      return m.index !== 0;
    });
  }
  if (!rrule) {
    // "mondays and wednesdays": a plural weekday repeats
    sc.take(`${L}(?:on\\s+)?(${DOW_NC}s(?:\\s*(?:,|and|&|\\+)\\s*${DOW_NC}s)*)${R}`, (m) => {
      const ds = [...new Set(m[1].toLowerCase().split(/\s*(?:,|and|&|\+)\s*/).map(dowIndex).filter((d) => d >= 0))].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      if (!ds.length) return false;
      setRule('WEEKLY', false, ds);
      return true;
    });
  }

  // relative days and times
  sc.take(`${L}(?:the\\s+)?day\\s+after\\s+tomorrow${R}`, () => { day = today + 2; return true; });
  sc.take(`${L}(today|tonight|tomorrow|tmrw|tmr)${R}`, (m) => {
    const w = m[1].toLowerCase();
    day = w === 'today' || w === 'tonight' ? today : today + 1;
    if (w === 'tonight') defaultTime = 19 * 60;
    return true;
  });
  sc.take(`${L}in\\s+(\\d{1,3}|an?|one|two|three|four|five|six|seven|eight|nine|ten)\\s+(days?|weeks?|months?|hours?|hrs?|minutes?|mins?)${R}`, (m) => {
    const n = num(m[1].toLowerCase()), u = m[2].toLowerCase();
    if (!(n >= 0)) return false;
    if (u.startsWith('d')) day = today + n;
    else if (u.startsWith('w')) day = today + 7 * n;
    else if (u.startsWith('mo')) day = addMonths(today, n);
    else exact = nowMin + n * (u.startsWith('h') ? 60 : 1);
    return true;
  });
  sc.take(`${L}next\\s+(week|month)${R}`, (m) => {
    day = m[1].toLowerCase() === 'week' ? today - ((dowOf(today) + 6) % 7) + 7 : (() => { const [y, mo] = civilFromDay(addMonths(today, 1)); return dayFromCivil(y, mo, 1); })();
    return true;
  });

  // dates
  const yearFor = (mo: number, d: number, y?: string): number | null => {
    if (y) return +y;
    const cand = dayFromCivil(thisYear, mo, Math.min(d, daysInMonth(thisYear, mo)));
    return cand < today ? thisYear + 1 : thisYear;
  };
  const validDate = (y: number, mo: number, d: number): boolean => y >= 1 && y <= 9999 && mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
  const PRE = '(?:(?:on|from|starting)\\s+)?';
  sc.take(`${L}${PRE}(\\d{4})-(\\d{2})-(\\d{2})${R}`, (m) => {
    const y = +m[1], mo = +m[2], d = +m[3];
    if (!validDate(y, mo, d)) return false;
    day = dayFromCivil(y, mo, d);
    return true;
  });
  const setRange = (mo1: number, d1: number, mo2: number, d2: number, y?: string): boolean => {
    const y1 = yearFor(mo1, d1, y);
    if (y1 === null) return false;
    const y2 = mo2 < mo1 ? y1 + 1 : y1;
    if (!validDate(y1, mo1, d1) || !validDate(y2, mo2, d2)) return false;
    const a = dayFromCivil(y1, mo1, d1), b = dayFromCivil(y2, mo2, d2);
    if (b < a || b - a > 366) return false;
    day = a; endDay = b;
    return true;
  };
  const SEP = '\\s*(?:-|–|—|to|until|till|through|thru)\\s*';
  const NOT_TIME = '(?!\\s*(?:am|pm|a\\.m\\.|p\\.m\\.|:|\\.\\d))';
  if (day === null) {
    sc.take(`${L}${PRE}${MON}\\s+(\\d{1,2})${ORD}${SEP}(?:${MON}\\s+)?(\\d{1,2})${ORD}${NOT_TIME}(?:,?\\s+(\\d{4}))?${R}`, (m) =>
      setRange(monthOf(m[1]), +m[2], m[3] ? monthOf(m[3]) : monthOf(m[1]), +m[4], m[5]));
  }
  if (day === null) {
    sc.take(`${L}${PRE}(\\d{1,2})${ORD}(?:\\s+${MON})?${SEP}(\\d{1,2})${ORD}\\s+${MON}(?:,?\\s+(\\d{4}))?${R}`, (m) =>
      setRange(m[2] ? monthOf(m[2]) : monthOf(m[4]), +m[1], monthOf(m[4]), +m[3], m[5]));
  }
  const setDay = (mo: number, d: number, y?: string): boolean => {
    const yy = yearFor(mo, d, y);
    if (yy === null || !validDate(yy, mo, d)) return false;
    day = dayFromCivil(yy, mo, d);
    return true;
  };
  if (day === null) sc.take(`${L}${PRE}${MON}\\s+(\\d{1,2})${ORD}${NOT_TIME}(?:,?\\s+(\\d{4}))?${R}`, (m) => setDay(monthOf(m[1]), +m[2], m[3]));
  if (day === null) sc.take(`${L}${PRE}(\\d{1,2})${ORD}\\s+(?:of\\s+)?${MON}(?:,?\\s+(\\d{4}))?${R}`, (m) => setDay(monthOf(m[2]), +m[1], m[3]));

  // a weekday
  sc.take(`${L}(?:(on|this|next|coming)\\s+)?(${DOW_NC})${R}`, (m) => {
    weekday = dowIndex(m[2]);
    weekdayMod = (m[1] || '').toLowerCase();
    return weekday >= 0;
  });

  // durations
  sc.take(`${L}(?:for\\s+)?(\\d{1,3}(?:\\.\\d{1,2})?)\\s*(?:h|hrs?|hours?)(?:\\s*(?:and\\s+)?(\\d{1,2})\\s*(?:m|mins?|minutes?))?${R}`, (m) => {
    const v = Math.round(parseFloat(m[1]) * 60 + (m[2] ? +m[2] : 0));
    if (!(v > 0)) return false;
    durMin = v;
    return true;
  });
  if (durMin === null) {
    sc.take(`${L}(?:for\\s+)?(\\d{1,4})\\s*(?:m|mins?|minutes?)${R}`, (m) => { durMin = +m[1]; return durMin > 0; });
  }
  if (durMin === null) {
    sc.take(`${L}for\\s+(?:(half)\\s+an?|an?|one)\\s+hour${R}`, (m) => { durMin = m[1] ? 30 : 60; return true; });
  }
  sc.take(`${L}for\\s+(\\d{1,3}|two|three|four|five|six|seven)\\s+days?${R}`, (m) => { durDays = num(m[1].toLowerCase()); return durDays! >= 1; });

  // times
  sc.take(`${L}(?:(from|at|between)\\s+|@\\s*)?${T}\\s*(?:-|–|—|to|until|till|and)\\s*${T}${R}`, (m) => {
    const a = clock(m[2], m[3], m[4]), b = clock(m[5], m[6], m[7]);
    if (!a || !b) return false;
    const marked = m[3] !== undefined || m[4] !== undefined || m[6] !== undefined || m[7] !== undefined;
    if (!marked && !m[1] && !m[0].startsWith('@')) return false;
    if (/and/i.test(m[0]) && (m[1] || '').toLowerCase() !== 'between') return false;
    [startMin, endMin] = range(a, b);
    return true;
  });
  if (startMin === null) {
    sc.take(`${L}(?:(at)\\s+|(@)\\s*)?${T}${R}`, (m) => {
      const c = clock(m[3], m[4], m[5]);
      if (!c) return false;
      if (m[4] === undefined && m[5] === undefined && !m[1] && !m[2]) return false;
      startMin = defaultHalf(c);
      return true;
    });
  }
  if (startMin === null) {
    sc.take(`${L}(?:at\\s+)?(noon|midday|midnight)${R}`, (m) => { startMin = m[1].toLowerCase() === 'midnight' ? 0 : 720; return true; });
  }

  // ── assemble
  const timed = startMin !== null || exact !== null || (durMin !== null && !allDay) || defaultTime !== null;
  const dated = day !== null || weekday !== null || timed || allDay || rrule !== '';
  if (exact !== null) {
    if (day === null && weekday === null) { day = Math.floor(exact / 1440); startMin = exact - day * 1440; }
    else startMin = exact - Math.floor(exact / 1440) * 1440;
  }
  if (startMin === null && defaultTime !== null) startMin = defaultTime;
  const tod = startMin;
  /** may an event at `tod` still start on `d`? */
  const ahead = (d: number): boolean => d > today || (d === today && (tod === null || tod > nowTod));
  const allowed = (d: number): boolean => !ruleDays || ruleDays.includes(dowOf(d));

  if (day === null && weekday !== null) {
    let delta = (weekday - dowOf(today) + 7) % 7;
    if (delta === 0 && (weekdayMod === 'next' || !ahead(today))) delta = 7;
    day = today + delta;
  }
  if (day === null && ruleDays) {
    let d = today;
    for (let i = 0; i < 14 && !(allowed(d) && ahead(d)); i++) d++;
    day = d;
  }
  if (day === null) {
    if (tod !== null) day = ahead(today) ? today : today + 1;
    else day = today;
  }
  // an explicit date that a weekly rule does not allow: the next day it does
  for (let i = 0; i < 7 && !allowed(day); i++) day++;

  // a date and no time is all day; no date and no time is the next whole hour, as New event does
  let isAllDay = allDay || (tod === null && durMin === null && exact === null && dated);
  if (endDay !== null && tod !== null) isAllDay = false;
  let startWall: string, dur: string;
  if (isAllDay) {
    const days = endDay !== null ? endDay - day + 1 : durDays ?? 1;
    startWall = ymd(day);
    dur = fmtDuration(Math.max(1, days) * 1440, true);
  } else {
    let s = tod;
    if (s === null) {
      // a length but no time: the next whole hour today, nine o'clock on another day
      s = day === today ? Math.min(23 * 60, (Math.floor(nowTod / 60) + 1) * 60) : 9 * 60;
    }
    let len = endMin !== null ? endMin - s : durMin ?? 60;
    if (endDay !== null) len += (endDay - day) * 1440;
    if (durDays !== null && endMin === null && durMin === null) len = durDays * 1440;
    startWall = wallFromMinutes(day * 1440 + s);
    dur = fmtDuration(Math.max(1, len), false);
  }

  const rest = cleanTitle(sc.s);
  let title = rest, location = '';
  const at = /\s(?:at\s+|@\s*)(\S.*)$/i.exec(` ${rest}`);
  if (at) {
    title = cleanTitle(` ${rest}`.slice(0, at.index));
    location = cleanTitle(at[1]);
  }
  const out: QuickDraft = { title, start: startWall, tz: isAllDay ? '' : tz || opts.tz, dur, allDay: isAllDay, dated };
  if (location) out.location = location;
  if (rrule) out.rrule = rrule;
  return out;
}
