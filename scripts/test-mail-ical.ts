#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail calendar rig.  node scripts/test-mail-ical.ts
//
// What this pins, and why each fails silently without it:
//
//   1. WALL TIME SURVIVES DST. "Thursdays 10:00 Berlin" must still read 10:00
//      after the clocks change, which means the UTC instant must MOVE by an
//      hour. A model that stores instants gets every row here right until
//      late March, then shows every meeting an hour off.
//
//   2. THE INPUT IS A STRANGER'S INVITE. A rule like FREQ=SECONDLY or
//      COUNT=999999999 is one line of text. Every hostile row carries a time
//      bound, and a seeded fuzz proves parse and expand never throw.
//
//   3. THE ROUND TRIP. What serializeIcs writes, parseIcs reads back to the
//      same model, with every line folded to 75 octets of UTF-8.
//
// No row depends on the machine's own zone: viewerTz is always passed.

import assert from 'node:assert';
import {
  parseIcs, serializeIcs, mapZone, zonedToInstant, instantToWall, zoneOffsetMinutes, addDuration, durationMinutes,
  expand, makeReply, describeRule, idForUid, type CalEvent, type Occurrence,
} from '../mail/src/ical.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
const J = (v: unknown) => JSON.stringify(v);
/** Deep equality as a row: prints both sides when it fails. */
const eq = (got: unknown, want: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(got, want); } catch { same = false; }
  ok(same, same ? m : `${m}\n          got  ${J(got)}\n          want ${J(want)}`);
};

const T0 = Date.now();
const U = (s: string) => Date.parse(s + (s.length === 10 ? 'T00:00:00Z' : ':00Z'));     // a UTC instant from 'YYYY-MM-DDTHH:MM'
const HOUR = 3600000, DAYMS = 86400000;
const cal = (...body: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//rig//EN', ...body, 'END:VCALENDAR'].join('\r\n') + '\r\n';
const vev = (...body: string[]) => ['BEGIN:VEVENT', 'DTSTAMP:20260101T000000Z', ...body, 'END:VEVENT'];
const mk = (over: Partial<CalEvent>): CalEvent => {
  const uid = over.uid || 'rig-1';
  return { id: idForUid(uid), uid, title: 'T', start: '2026-01-01T10:00', tz: 'Europe/Berlin', dur: 'PT1H', allDay: false, seq: 0, ...over };
};
const FAR = [U('1900-01-01'), U('2100-01-01')] as const;
const walls = (ev: CalEvent, from = FAR[0], to = FAR[1], viewer = 'UTC', limit?: number) => expand(ev, from, to, viewer, limit).map((o) => o.wallStart);
const dates = (ev: CalEvent, limit?: number) => walls(ev, FAR[0], FAR[1], 'UTC', limit).map((w) => w.slice(0, 10));
const timed = <R>(fn: () => R): [R, number] => { const t = performance.now(); const r = fn(); return [r, performance.now() - t]; };

H('unfolding and escaping');
{
  const src = cal(...vev(
    'UID:u1', 'DTSTART:20260305T090000Z', 'DTEND:20260305T100000Z',
    'SUMMARY:Lunch\\, then a very long', '  title\\; really',
    'DESCRIPTION:line one\\nline two\\\\ back', '\tslash',
    'LOCATION:Room 4\\; east wing',
    'ATTENDEE;CN="Doe, Jane";PARTSTAT=ACCEPTED:MAILTO:Jane.Doe@Example.COM',
  )).replace('PRODID:-//rig//EN', 'PRODID:-//rig//EN\r\nX-WR-CALNAME:Team\\, shared');
  for (const [label, text] of [['CRLF', src], ['bare LF', src.replace(/\r\n/g, '\n')]] as const) {
    const p = parseIcs(text);
    const e = p.events[0];
    ok(p.events.length === 1 && e.title === 'Lunch, then a very long title; really', `${label}: a space-folded line is rejoined and \\, \\; are unescaped`);
    ok(e.notes === 'line one\nline two\\ backslash', `${label}: a tab-folded line is rejoined; \\n is a newline and \\\\ one backslash`);
    ok(e.location === 'Room 4; east wing', `${label}: LOCATION is unescaped`);
    ok(p.name === 'Team, shared', `${label}: X-WR-CALNAME is the calendar name`);
    eq(e.attendees, [{ addr: 'jane.doe@example.com', name: 'Doe, Jane', status: 'accepted' }], `${label}: a quoted CN keeps its comma; MAILTO: is stripped and the address lowercased`);
  }
  const p = parseIcs(cal('this line is nonsense', ...vev('UID:u2', 'DTSTART:20260305T090000Z', 'SUMMARY:ok')));
  ok(p.events.length === 1 && p.notes.some((n) => /1 line/.test(n)), 'a bad line is skipped and counted in notes, the event beside it still loads');
  ok(parseIcs('').events.length === 0 && parseIcs('garbage').events.length === 0, 'empty and non-calendar text give no events and do not throw');
  const t = parseIcs(cal('BEGIN:VTODO', 'UID:t1', 'SUMMARY:todo', 'END:VTODO', 'BEGIN:VJOURNAL', 'UID:j1', 'END:VJOURNAL'));
  ok(t.events.length === 0 && t.notes.some((n) => /VTODO/.test(n)) && t.notes.some((n) => /VJOURNAL/.test(n)), 'VTODO and VJOURNAL are not events; each is counted in notes');
}

H('time forms: Z, TZID, Windows names, unknown zones');
{
  const one = (...lines: string[]) => parseIcs(cal(...vev('UID:z1', 'SUMMARY:S', ...lines)));
  let e = one('DTSTART:20260305T090000Z', 'DTEND:20260305T100000Z').events[0];
  ok(e.tz === 'UTC' && e.start === '2026-03-05T09:00' && e.dur === 'PT1H' && !e.allDay, "a Z time is wall time in tz 'UTC'");
  ok(e.id === idForUid('z1') && e.id !== idForUid('z2') && e.seq === 0 && e.stamp === '20260101T000000Z', 'id is derived from the UID; SEQUENCE defaults to 0; DTSTAMP is kept as written');

  e = one('DTSTART;TZID=Europe/Berlin:20260305T100000', 'DTEND;TZID=Europe/Berlin:20260305T113000').events[0];
  ok(e.tz === 'Europe/Berlin' && e.start === '2026-03-05T10:00' && e.dur === 'PT1H30M', 'TZID=Europe/Berlin keeps the wall time and the zone');
  ok(zonedToInstant(e.start, e.tz) === U('2026-03-05T09:00'), 'and 10:00 Berlin in winter is 09:00 UTC');

  e = one('DTSTART;TZID="W. Europe Standard Time":20260305T100000', 'DTEND;TZID="W. Europe Standard Time":20260305T110000').events[0];
  ok(e.tz === 'Europe/Berlin' && e.start === '2026-03-05T10:00', 'a Windows zone name on DTSTART maps to its IANA zone');

  const unk = one('DTSTART;TZID=Mars/Olympus_Mons:20260305T100000', 'DTEND;TZID=Mars/Olympus_Mons:20260305T110000');
  ok(unk.events[0].tz === '' && unk.events[0].start === '2026-03-05T10:00' && unk.events[0].dur === 'PT1H', 'an unknown TZID keeps the wall time as floating');
  ok(unk.notes.length === 1 && /Mars\/Olympus_Mons/.test(unk.notes[0]), 'and says so once in notes, naming the zone');

  e = one('DTSTART;TZID=America/New_York:20260305T090000', 'DTEND;TZID=Europe/Berlin:20260305T170000').events[0];
  ok(e.tz === 'America/New_York' && e.dur === 'PT2H', 'a DTEND in another zone is measured in the start zone (09:00 NY to 17:00 Berlin is two hours)');

  const win: Array<[string, string]> = [
    ['W. Europe Standard Time', 'Europe/Berlin'], ['Pacific Standard Time', 'America/Los_Angeles'],
    ['Eastern Standard Time', 'America/New_York'], ['GMT Standard Time', 'Europe/London'],
    ['Tokyo Standard Time', 'Asia/Tokyo'], ['China Standard Time', 'Asia/Shanghai'],
    ['India Standard Time', 'Asia/Kolkata'], ['AUS Eastern Standard Time', 'Australia/Sydney'],
    ['Romance Standard Time', 'Europe/Paris'], ['Central Standard Time', 'America/Chicago'],
  ];
  ok(win.every(([w, z]) => mapZone(w) === z), 'mapZone: ten common Windows names map to their zones');
  ok(mapZone('Europe/Berlin') === 'Europe/Berlin' && mapZone('europe/berlin') === 'Europe/Berlin', 'mapZone: an IANA name passes through, in canonical casing');
  ok(mapZone('Asia/Kolkata') === 'Asia/Kolkata' && mapZone('Asia/Calcutta') === 'Asia/Calcutta', 'mapZone: an accepted name is never swapped for its alias (round trips depend on it)');
  ok(mapZone('/freeassociation.sourceforge.net/Tzfile/Europe/Berlin') === 'Europe/Berlin'
    && mapZone('/mozilla.org/20050126_1/America/Argentina/Buenos_Aires') === 'America/Argentina/Buenos_Aires', 'mapZone: vendor path prefixes are stripped');
  ok(mapZone('(UTC+01:00) Amsterdam, Berlin, Bern, Rome, Stockholm, Vienna') === 'Europe/Amsterdam'
    && mapZone('(UTC-08:00) Pacific Time (US & Canada)') === 'America/Los_Angeles', 'mapZone: Outlook display names resolve by city or by name');
  ok(mapZone('UTC') === 'UTC' && mapZone('Etc/UTC') === 'UTC' && mapZone('Z') === 'UTC' && mapZone('UTC+02:00') === 'Etc/GMT-2', 'mapZone: UTC aliases and whole-hour offsets');
  ok(mapZone('Nowhere/Land') === '' && mapZone('') === '' && mapZone('Customized Time Zone') === '' && mapZone('x'.repeat(5000)) === '', "mapZone: unknown is ''");
}

H('all-day events and durations');
{
  const one = (...lines: string[]) => parseIcs(cal(...vev('UID:d1', 'SUMMARY:S', ...lines))).events[0];
  let e = one('DTSTART;VALUE=DATE:20260704', 'DTEND;VALUE=DATE:20260705');
  ok(e.allDay && e.start === '2026-07-04' && e.dur === 'P1D' && e.tz === '', 'a single all-day event is a date, one day long (DTEND is exclusive)');
  e = one('DTSTART;VALUE=DATE:20260704', 'DTEND;VALUE=DATE:20260707');
  ok(e.allDay && e.dur === 'P3D', 'a multi-day all-day event: exclusive DTEND 07-07 means three days');
  const o = expand(e, U('2026-07-01'), U('2026-08-01'), 'Europe/Berlin');
  ok(o.length === 1 && o[0].wallStart === '2026-07-04' && o[0].wallEnd === '2026-07-07' && o[0].allDay, 'expanded as dates, wallEnd exclusive');
  ok(o[0].start === U('2026-07-03T22:00') && o[0].end === U('2026-07-06T22:00'), "its instants are the viewer's midnights");
  ok(one('DTSTART;VALUE=DATE:20260704').dur === 'P1D', 'an all-day event with no end is one day');
  ok(one('DTSTART:20260704').allDay, 'a bare date without VALUE=DATE is still all-day');

  e = one('DTSTART:20260305T090000Z', 'DURATION:PT90M');
  ok(e.dur === 'PT90M' && durationMinutes(e.dur) === 90, 'DURATION is kept as written');
  e = one('DTSTART:20260305T090000Z', 'DTEND:20260305T103000Z');
  ok(e.dur === 'PT1H30M' && durationMinutes(e.dur) === 90, 'DTEND becomes the same length, in canonical spelling');
  ok(one('DTSTART:20260305T090000Z').dur === 'PT0M', 'a timed event with neither is an instant');
  ok(one('DTSTART:20260305T090000Z', 'DTEND:20260305T080000Z').dur === 'PT0M', 'an end before the start is not a negative length');

  ok(durationMinutes('P1D') === 1440 && durationMinutes('P1W') === 10080 && durationMinutes('P1DT2H30M') === 1590 && durationMinutes('PT45S') === 0, 'durationMinutes: days, weeks, mixed; seconds drop');
  ok(durationMinutes('nonsense') === 0 && durationMinutes('P') === 0 && durationMinutes('') === 0, 'durationMinutes: not a duration is 0');
  ok(addDuration('2026-01-31T10:00', 'PT1H') === '2026-01-31T11:00' && addDuration('2026-01-31T23:30', 'PT45M') === '2026-02-01T00:15', 'addDuration: hours and minutes on the wall clock, across midnight');
  ok(addDuration('2026-02-27', 'P2D') === '2026-03-01' && addDuration('2024-02-27', 'P2D') === '2024-02-29' && addDuration('2026-12-25', 'P1W') === '2027-01-01', 'addDuration: days and weeks on dates, across month, leap day and year');
  ok(addDuration('2026-03-28T10:00', 'P1D') === '2026-03-29T10:00', 'addDuration: a day is a day on the wall, even over a DST change');
  ok(addDuration('bad', 'PT1H') === 'bad' && addDuration('2026-01-01T10:00', 'bad') === '2026-01-01T10:00', 'addDuration: bad input is returned unchanged');
}

H('DST: the wall time holds, the instant moves');
{
  const weekly = mk({ start: '2026-01-01T10:00', rrule: 'FREQ=WEEKLY;BYDAY=TH' });
  let o = expand(weekly, U('2026-03-19'), U('2026-04-09'), 'UTC');
  eq(o.map((x) => x.wallStart), ['2026-03-19T10:00', '2026-03-26T10:00', '2026-04-02T10:00'], 'Berlin weekly across the March change: still 10:00 on the wall every week');
  eq(o.map((x) => x.start), [U('2026-03-19T09:00'), U('2026-03-26T09:00'), U('2026-04-02T08:00')], 'the instants are 09:00, 09:00, then 08:00 UTC');
  ok(o[2].start - o[1].start === 7 * DAYMS - HOUR, 'the week that crosses the change is one hour short in UTC terms');
  ok(o[2].end - o[2].start === HOUR && o[2].wallEnd === '2026-04-02T11:00', 'and the meeting is still an hour long');

  o = expand(weekly, U('2026-10-22'), U('2026-11-06'), 'UTC');
  eq(o.map((x) => x.wallStart), ['2026-10-22T10:00', '2026-10-29T10:00', '2026-11-05T10:00'], 'Berlin weekly across the October change: still 10:00');
  eq(o.map((x) => x.start), [U('2026-10-22T08:00'), U('2026-10-29T09:00'), U('2026-11-05T09:00')], 'the instants are 08:00, then 09:00 UTC');
  ok(o[1].start - o[0].start === 7 * DAYMS + HOUR, 'the week that crosses the change is one hour long in UTC terms');

  const call = mk({ start: '2026-01-01T16:00', rrule: 'FREQ=WEEKLY;BYDAY=TH' });
  const ny = (from: string, to: string) => expand(call, U(from), U(to), 'America/New_York').map((x) => instantToWall(x.start, 'America/New_York'));
  eq(ny('2026-03-05', '2026-04-03'), ['2026-03-05T10:00', '2026-03-12T11:00', '2026-03-19T11:00', '2026-03-26T11:00', '2026-04-02T10:00'],
    'a 16:00 Berlin call seen from New York: 10:00, then 11:00 for the three weeks only the US has changed, then 10:00');
  eq(ny('2026-10-22', '2026-11-06'), ['2026-10-22T10:00', '2026-10-29T11:00', '2026-11-05T10:00'], 'and 11:00 for the one autumn week only Europe has changed');

  ok(zonedToInstant('2026-03-29T02:30', 'Europe/Berlin') === U('2026-03-29T01:30'), 'DST gap: 02:30 Berlin on 29 March does not exist and moves forward by the gap');
  ok(instantToWall(zonedToInstant('2026-03-29T02:30', 'Europe/Berlin'), 'Europe/Berlin') === '2026-03-29T03:30', 'which reads 03:30 on the wall');
  ok(zonedToInstant('2026-03-29T01:59', 'Europe/Berlin') === U('2026-03-29T00:59') && zonedToInstant('2026-03-29T03:00', 'Europe/Berlin') === U('2026-03-29T01:00'), 'the minutes either side of the gap are untouched');
  ok(zonedToInstant('2026-10-25T02:30', 'Europe/Berlin') === U('2026-10-25T00:30'), 'DST overlap: 02:30 Berlin on 25 October happens twice and resolves to the EARLIER instant');
  ok(zonedToInstant('2026-03-08T02:30', 'America/New_York') === U('2026-03-08T07:30'), 'gap, New York: 02:30 on 8 March moves to 03:30 EDT');
  ok(zonedToInstant('2026-11-01T01:30', 'America/New_York') === U('2026-11-01T05:30'), 'overlap, New York: 01:30 on 1 November is the first one (EDT)');
  ok(zonedToInstant('2011-12-30T12:00', 'Pacific/Apia') === U('2011-12-30T22:00'), 'a whole skipped day (Samoa, 30 December 2011) moves forward by the gap too');
  const gap = expand(mk({ start: '2026-03-27T02:30', rrule: 'FREQ=DAILY;COUNT=4' }), FAR[0], FAR[1], 'UTC');
  eq(gap.map((x) => x.start), [U('2026-03-27T01:30'), U('2026-03-28T01:30'), U('2026-03-29T01:30'), U('2026-03-30T00:30')], 'a daily 02:30 event lands at 03:30 on the gap day and returns to 02:30 after it');

  ok(zoneOffsetMinutes(U('2026-01-15T12:00'), 'Europe/Berlin') === 60 && zoneOffsetMinutes(U('2026-07-15T12:00'), 'Europe/Berlin') === 120, 'zoneOffsetMinutes: Berlin is +60 in winter and +120 in summer');
  ok(zoneOffsetMinutes(U('2026-01-15T12:00'), 'Asia/Kolkata') === 330 && zoneOffsetMinutes(U('2026-01-15T12:00'), 'America/New_York') === -300 && zoneOffsetMinutes(0, 'UTC') === 0, 'zoneOffsetMinutes: half-hour and negative offsets');
  ok(instantToWall(U('2026-07-15T12:00'), 'Asia/Tokyo') === '2026-07-15T21:00' && instantToWall(U('2026-12-31T23:30'), 'Europe/Berlin') === '2027-01-01T00:30', 'instantToWall crosses the day and the year');
  ok(Number.isNaN(zonedToInstant('not a time', 'Europe/Berlin')) && zonedToInstant('2026-01-01T10:00', 'No/Such_Zone') === U('2026-01-01T10:00'), 'a bad wall time is NaN; an unusable zone reads as UTC; neither throws');
}

H('floating events');
{
  const f = mk({ start: '2026-06-01T09:00', tz: '' });
  const b = expand(f, FAR[0], FAR[1], 'Europe/Berlin'), n = expand(f, FAR[0], FAR[1], 'America/New_York');
  ok(b[0].wallStart === '2026-06-01T09:00' && n[0].wallStart === '2026-06-01T09:00', 'a floating event reads 09:00 for every viewer');
  ok(b[0].start === U('2026-06-01T07:00') && n[0].start === U('2026-06-01T13:00'), 'and is a different instant for Berlin (07:00 UTC) and New York (13:00 UTC)');
  ok(zonedToInstant('2026-06-01T09:00', '', 'Asia/Tokyo') === U('2026-06-01T00:00'), "zonedToInstant resolves tz '' in the viewer zone");
}

H('recurrence rules: exact dates');
{
  const r = (start: string, rrule: string, limit = 5) => dates(mk({ start: start + 'T10:00', rrule }), limit);
  eq(r('2026-01-30', 'FREQ=DAILY;INTERVAL=3;COUNT=4'), ['2026-01-30', '2026-02-02', '2026-02-05', '2026-02-08'], 'DAILY with INTERVAL=3');
  eq(r('2026-01-03', 'FREQ=DAILY;BYDAY=SA,SU;COUNT=4'), ['2026-01-03', '2026-01-04', '2026-01-10', '2026-01-11'], 'DAILY filtered by BYDAY');
  eq(r('2026-01-05', 'FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=5'), ['2026-01-05', '2026-01-07', '2026-01-09', '2026-01-12', '2026-01-14'], 'WEEKLY with BYDAY=MO,WE,FR');
  eq(r('2026-01-01', 'FREQ=WEEKLY;COUNT=3'), ['2026-01-01', '2026-01-08', '2026-01-15'], "WEEKLY with no BYDAY repeats on the start's weekday");
  eq(r('1997-08-05', 'FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=MO'), ['1997-08-05', '1997-08-10', '1997-08-19', '1997-08-24'], 'WEEKLY INTERVAL=2 with WKST=MO (the RFC 5545 example)');
  eq(r('1997-08-05', 'FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=SU'), ['1997-08-05', '1997-08-17', '1997-08-19', '1997-08-31'], 'the same rule with WKST=SU gives different days (the RFC 5545 example)');
  eq(r('2026-01-13', 'FREQ=MONTHLY;BYDAY=2TU', 4), ['2026-01-13', '2026-02-10', '2026-03-10', '2026-04-14'], 'MONTHLY on the 2nd Tuesday');
  eq(r('2026-01-30', 'FREQ=MONTHLY;BYDAY=-1FR', 4), ['2026-01-30', '2026-02-27', '2026-03-27', '2026-04-24'], 'MONTHLY on the last Friday');
  eq(r('2026-01-31', 'FREQ=MONTHLY;BYMONTHDAY=31', 4), ['2026-01-31', '2026-03-31', '2026-05-31', '2026-07-31'], 'MONTHLY on the 31st skips the short months');
  eq(r('2026-01-31', 'FREQ=MONTHLY', 4), ['2026-01-31', '2026-03-31', '2026-05-31', '2026-07-31'], 'and so does a plain MONTHLY that starts on the 31st');
  eq(r('2026-01-31', 'FREQ=MONTHLY;BYMONTHDAY=-1', 4), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'], 'MONTHLY with BYMONTHDAY=-1 is the last day of every month');
  eq(r('2026-01-01', 'FREQ=MONTHLY;BYMONTHDAY=1,15;COUNT=4'), ['2026-01-01', '2026-01-15', '2026-02-01', '2026-02-15'], 'MONTHLY with two month days');
  eq(r('2026-01-30', 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1'), ['2026-01-30', '2026-02-27', '2026-03-31', '2026-04-30', '2026-05-29'], 'MONTHLY BYSETPOS=-1 over the weekdays is the last weekday of the month');
  eq(r('2026-01-01', 'FREQ=MONTHLY;INTERVAL=2;BYMONTH=1,3,5;COUNT=4'), ['2026-01-01', '2026-03-01', '2026-05-01', '2027-01-01'], 'MONTHLY with INTERVAL and BYMONTH');
  eq(r('2024-02-29', 'FREQ=YEARLY', 3), ['2024-02-29', '2028-02-29', '2032-02-29'], 'YEARLY on 29 February happens in leap years only');
  eq(r('2026-05-05', 'FREQ=YEARLY;INTERVAL=2', 3), ['2026-05-05', '2028-05-05', '2030-05-05'], 'YEARLY with INTERVAL=2');
  eq(r('2026-03-10', 'FREQ=YEARLY;BYMONTH=3,9;COUNT=4'), ['2026-03-10', '2026-09-10', '2027-03-10', '2027-09-10'], 'YEARLY with BYMONTH');
  eq(r('2026-11-26', 'FREQ=YEARLY;BYMONTH=11;BYDAY=4TH', 3), ['2026-11-26', '2027-11-25', '2028-11-23'], 'YEARLY on the 4th Thursday of November');
  eq(r('1997-05-19', 'FREQ=YEARLY;BYDAY=20MO', 3), ['1997-05-19', '1998-05-18', '1999-05-17'], 'YEARLY on the 20th Monday of the year (the RFC 5545 example)');
  eq(r('2026-01-01', 'FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=-1;COUNT=2'), ['2026-01-01', '2026-01-31'], 'YEARLY with BYMONTH and a negative BYMONTHDAY; DTSTART is always occurrence one');
  const far = mk({ start: '1990-01-01T10:00', rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO' });
  eq(walls(far, U('2026-06-01'), U('2026-07-01')), ['2026-06-01T10:00', '2026-06-15T10:00', '2026-06-29T10:00'], 'a window decades after the start still lands on the right fortnight');
}

H('COUNT, UNTIL, exdates, rdates');
{
  const w = (rrule: string, extra: Partial<CalEvent> = {}) => dates(mk({ start: '2026-01-01T10:00', rrule, ...extra }), 20);
  eq(w('FREQ=WEEKLY;COUNT=3'), ['2026-01-01', '2026-01-08', '2026-01-15'], 'COUNT=3 is exactly three, the start included');
  eq(w('FREQ=WEEKLY;COUNT=1'), ['2026-01-01'], 'COUNT=1 is the start alone');
  eq(walls(mk({ rrule: 'FREQ=WEEKLY;COUNT=3' }), U('2026-01-16'), U('2027-01-01')), [], 'COUNT is counted from the start, not from the window');
  eq(w('FREQ=WEEKLY;UNTIL=20260129T090000Z'), ['2026-01-01', '2026-01-08', '2026-01-15', '2026-01-22', '2026-01-29'], 'UNTIL is inclusive: 09:00 UTC is exactly the 10:00 Berlin occurrence');
  eq(w('FREQ=WEEKLY;UNTIL=20260129T085900Z'), ['2026-01-01', '2026-01-08', '2026-01-15', '2026-01-22'], 'UNTIL one minute earlier excludes it');
  eq(w('FREQ=WEEKLY;UNTIL=20260129'), ['2026-01-01', '2026-01-08', '2026-01-15', '2026-01-22', '2026-01-29'], 'a DATE UNTIL includes that whole day');
  eq(w('FREQ=WEEKLY;UNTIL=20260128'), ['2026-01-01', '2026-01-08', '2026-01-15', '2026-01-22'], 'and the day before does not');
  eq(w('FREQ=WEEKLY;COUNT=10;UNTIL=20260115'), ['2026-01-01', '2026-01-08', '2026-01-15'], 'COUNT and UNTIL together: whichever ends first');

  eq(w('FREQ=WEEKLY;COUNT=4', { exdates: ['2026-01-08T10:00'] }), ['2026-01-01', '2026-01-15', '2026-01-22'], 'an exdate removes one occurrence and does not extend COUNT');
  eq(w('FREQ=WEEKLY;COUNT=4', { exdates: ['2026-01-08T11:00'] }), ['2026-01-01', '2026-01-08', '2026-01-15', '2026-01-22'], 'an exdate at a different wall time removes nothing');
  eq(w('FREQ=WEEKLY;COUNT=4', { exdates: ['2026-01-15'] }), ['2026-01-01', '2026-01-08', '2026-01-22'], 'a date-only exdate on a timed event removes that day');
  eq(w('FREQ=WEEKLY;COUNT=3', { exdates: ['2026-01-01T10:00'] }), ['2026-01-08', '2026-01-15'], 'the first occurrence can be excluded');
  const p = parseIcs(cal(...vev('UID:x1', 'DTSTART;TZID=Europe/Berlin:20260101T100000', 'DTEND;TZID=Europe/Berlin:20260101T110000', 'RRULE:FREQ=WEEKLY;COUNT=5',
    'EXDATE:20260108T090000Z', 'EXDATE;TZID=America/New_York:20260115T040000,20260122T040000', 'RDATE;TZID=Europe/Berlin:20260110T150000', 'RDATE;VALUE=PERIOD:20260111T140000Z/PT1H'))).events[0];
  eq(p.exdates, ['2026-01-08T10:00', '2026-01-15T10:00', '2026-01-22T10:00'], "parsed EXDATEs in Z and in another zone become wall times in the event's zone");
  eq(p.rdates, ['2026-01-10T15:00', '2026-01-11T15:00'], 'parsed RDATEs too, a PERIOD by its start');
  eq(walls(p), ['2026-01-01T10:00', '2026-01-10T15:00', '2026-01-11T15:00', '2026-01-29T10:00'], 'expanded: three exclusions gone, two extra dates in order');

  eq(walls(mk({ rdates: ['2026-02-01T09:00', '2026-01-01T10:00'] })), ['2026-01-01T10:00', '2026-02-01T09:00'], 'rdates work without a rule and do not duplicate the start');
  eq(walls(mk({ rrule: 'FREQ=WEEKLY;COUNT=2', rdates: ['2026-03-01T09:00'], exdates: ['2026-03-01T09:00'] })), ['2026-01-01T10:00', '2026-01-08T10:00'], 'an exdate also removes an rdate');
  const ad = mk({ start: '2026-01-01', tz: '', allDay: true, dur: 'P1D', rrule: 'FREQ=DAILY;COUNT=4', exdates: ['2026-01-02'] });
  eq(walls(ad, FAR[0], FAR[1], 'Asia/Tokyo'), ['2026-01-01', '2026-01-03', '2026-01-04'], 'an all-day series with a date exdate');
}

H('overrides');
{
  const B = 'TZID=Europe/Berlin';
  const master = vev('UID:o1', `DTSTART;${B}:20260101T100000`, `DTEND;${B}:20260101T110000`, 'RRULE:FREQ=WEEKLY;COUNT=5', 'SUMMARY:Standup', 'LOCATION:Room 1');
  const moved = vev('UID:o1', `RECURRENCE-ID;${B}:20260108T100000`, `DTSTART;${B}:20260109T140000`, `DTEND;${B}:20260109T150000`, 'SUMMARY:Standup', 'LOCATION:Room 1');
  const retitled = vev('UID:o1', 'RECURRENCE-ID:20260115T090000Z', `DTSTART;${B}:20260115T100000`, `DTEND;${B}:20260115T113000`, 'SUMMARY:Standup (long)');
  const cancelled = vev('UID:o1', `RECURRENCE-ID;${B}:20260122T100000`, `DTSTART;${B}:20260122T100000`, `DTEND;${B}:20260122T110000`, 'SUMMARY:Standup', 'STATUS:CANCELLED');
  const p = parseIcs(cal(...moved, ...master, ...retitled, ...cancelled));     // an override may come before its master
  const e = p.events[0];
  ok(p.events.length === 1 && e.id === idForUid('o1'), 'four VEVENTs sharing a UID are ONE event');
  eq(e.overrides, {
    '2026-01-08T10:00': { start: '2026-01-09T14:00' },
    '2026-01-15T10:00': { title: 'Standup (long)', dur: 'PT1H30M', location: '' },
  }, 'overrides are keyed by the ORIGINAL start and hold only what differs (a Z RECURRENCE-ID is read in the event zone)');
  eq(e.exdates, ['2026-01-22T10:00'], 'a cancelled instance becomes an exdate');
  const o = expand(e, FAR[0], FAR[1], 'UTC');
  eq(o.map((x) => [x.key, x.wallStart, x.override]), [
    ['2026-01-01T10:00', '2026-01-01T10:00', false], ['2026-01-08T10:00', '2026-01-09T14:00', true],
    ['2026-01-15T10:00', '2026-01-15T10:00', true], ['2026-01-29T10:00', '2026-01-29T10:00', false],
  ], 'expanded: the moved instance is returned at its new time under its original key');
  ok(o[1].start === U('2026-01-09T13:00') && o[2].end - o[2].start === 90 * 60000, 'with the new instant, and the retitled one with its own length');
  eq(walls(e, U('2026-01-09'), U('2026-01-10')), ['2026-01-09T14:00'], 'a window on the NEW day finds the moved instance');
  eq(walls(e, U('2026-01-08'), U('2026-01-09')), [], 'a window on the ORIGINAL day no longer does');
  eq(walls(mk({ rrule: 'FREQ=WEEKLY;COUNT=3', overrides: { '2026-01-08T10:00': { status: 'cancelled' } } })), ['2026-01-01T10:00', '2026-01-15T10:00'], 'an override with status cancelled removes the instance');
  eq(walls(mk({ rrule: 'FREQ=WEEKLY;COUNT=3', overrides: { '2026-06-01T10:00': { start: '2026-01-02T10:00' } } })), ['2026-01-01T10:00', '2026-01-08T10:00', '2026-01-15T10:00'], 'an override for a time that is not an occurrence invents nothing');

  const lone = parseIcs(cal(...moved));
  ok(lone.events.length === 1 && lone.events[0].start === '2026-01-09T14:00' && !lone.events[0].rrule, 'an override whose master is absent is a standalone event');
  ok(lone.events[0].id !== idForUid('o1') && lone.events[0].uid === 'o1', 'with its own id, so it cannot be mistaken for the series');
  eq(lone.events[0].x, [[`RECURRENCE-ID;${B}`, '20260108T100000']], 'and it remembers which occurrence it replaces');
  eq(parseIcs(serializeIcs(lone.events)).events, lone.events, 'which survives a round trip');
}

H('expand: window edges, sorting, limits');
{
  const e = mk({ start: '2026-05-01T09:00', tz: 'UTC', dur: 'PT2H' });
  const n = (from: string, to: string) => expand(e, U(from), U(to), 'UTC').length;
  ok(n('2026-05-01T10:00', '2026-05-01T12:00') === 1, 'an event that started before the window but is still running overlaps it');
  ok(n('2026-05-01T11:00', '2026-05-01T12:00') === 0, 'an event that ENDS exactly at the window start does not');
  ok(n('2026-05-01T08:00', '2026-05-01T09:00') === 0, 'an event that STARTS exactly at the window end does not (the window is half-open)');
  ok(n('2026-05-01T08:00', '2026-05-01T09:01') === 1, 'one minute later it does');
  const z = mk({ start: '2026-05-01T09:00', tz: 'UTC', dur: 'PT0M' });
  ok(expand(z, U('2026-05-01T09:00'), U('2026-05-01T10:00'), 'UTC').length === 1 && expand(z, U('2026-05-01T08:00'), U('2026-05-01T09:00'), 'UTC').length === 0, 'a zero-length event belongs to the window that contains its instant');
  const trip = mk({ start: '2026-04-29', tz: '', allDay: true, dur: 'P4D' });
  ok(expand(trip, U('2026-05-01T12:00'), U('2026-05-08'), 'UTC').length === 1 && expand(trip, U('2026-05-03'), U('2026-05-08'), 'UTC').length === 0, 'a multi-day event overlapping the window start is returned; one that ended at it is not');
  const long = mk({ start: '2026-04-27T22:00', tz: 'UTC', dur: 'PT3H', rrule: 'FREQ=DAILY' });
  eq(expand(long, U('2026-05-01'), U('2026-05-02'), 'UTC').map((o: Occurrence) => o.wallStart), ['2026-04-30T22:00', '2026-05-01T22:00'], 'a recurring occurrence that began the evening before is included');
  ok(expand(mk({ status: 'cancelled', rrule: 'FREQ=DAILY' }), FAR[0], FAR[1], 'UTC').length === 0, 'a cancelled event expands to nothing');
  ok(expand(mk({}), U('2026-02-01'), U('2026-01-01'), 'UTC').length === 0 && expand(mk({}), NaN, NaN, 'UTC').length === 0, 'an empty, inverted or NaN window is nothing');
  const d = mk({ rrule: 'FREQ=DAILY' });
  ok(expand(d, FAR[0], FAR[1], 'UTC').length === 1000 && expand(d, FAR[0], FAR[1], 'UTC', 7).length === 7 && expand(d, FAR[0], FAR[1], 'UTC', 0).length === 0, 'the limit defaults to 1000 and is honoured');
  const s = expand(mk({ rrule: 'FREQ=DAILY;COUNT=5', rdates: ['2026-01-03T08:00'] }), FAR[0], FAR[1], 'UTC');
  ok(s.every((o, i) => i === 0 || s[i - 1].start <= o.start) && s.length === 6, 'occurrences are sorted by instant, rdates interleaved');
}

H('hostile rules: bounded, never throwing');
{
  const rows: Array<[string, Partial<CalEvent>, number]> = [
    ['FREQ=SECONDLY gives the first occurrence only', { rrule: 'FREQ=SECONDLY' }, 1],
    ['FREQ=MINUTELY;INTERVAL=1;COUNT=999999999 too', { rrule: 'FREQ=MINUTELY;INTERVAL=1;COUNT=999999999' }, 1],
    ['FREQ=HOURLY too', { rrule: 'FREQ=HOURLY' }, 1],
    ['BYWEEKNO is not supported: first occurrence only', { rrule: 'FREQ=YEARLY;BYWEEKNO=20;BYDAY=MO' }, 1],
    ['BYYEARDAY is not supported: first occurrence only', { rrule: 'FREQ=YEARLY;BYYEARDAY=1,100,200' }, 1],
    ['DAILY;COUNT=999999999 stops at the limit', { rrule: 'FREQ=DAILY;COUNT=999999999' }, 1000],
    ['INTERVAL=0 is malformed: first occurrence only', { rrule: 'FREQ=DAILY;INTERVAL=0' }, 1],
    ['a rule that can never match (31 February) ends', { rrule: 'FREQ=MONTHLY;BYMONTH=2;BYMONTHDAY=31' }, 1],
    ['a rule of pure noise', { rrule: ';;=;FREQ;==;\u0000' }, 1],
    ['an absurdly long rule', { rrule: 'FREQ=DAILY;BYDAY=' + 'MO,'.repeat(50000) }, 1],
    ['a start in year 9999 with a daily rule', { start: '9999-12-30T10:00', rrule: 'FREQ=DAILY' }, 2],
    ['a start in year 0001', { start: '0001-01-01T00:00', rrule: 'FREQ=YEARLY;COUNT=3' }, 3],
    ['a malformed start is no occurrences', { start: '2026-13-45T99:99', rrule: 'FREQ=DAILY' }, 0],
    ['a malformed duration is treated as zero', { dur: 'forever', rrule: 'FREQ=DAILY;COUNT=2' }, 2],
    ['a gigantic duration', { dur: 'P999999999D', rrule: 'FREQ=DAILY;COUNT=3' }, 3],
    ['an unusable zone', { tz: 'Not/A_Zone', rrule: 'FREQ=DAILY;COUNT=3' }, 3],
    ['every weekday of every year, no end', { rrule: 'FREQ=YEARLY;BYDAY=MO,TU,WE,TH,FR,SA,SU' }, 1000],
    ['UNTIL in year 9999', { rrule: 'FREQ=YEARLY;UNTIL=99991231T235959Z' }, 1000],
  ];
  for (const [label, over, want] of rows) {
    let got = -1, threw = false;
    const [, ms] = timed(() => { try { got = expand(mk(over), -8.64e15, 8.64e15, 'Europe/Berlin').length; } catch { threw = true; } });
    ok(!threw && got === want && ms < 400, `${label} (${got} in ${ms.toFixed(0)}ms)`);
  }
  const [late, ms] = timed(() => expand(mk({ start: '1970-01-01T10:00', rrule: 'FREQ=DAILY;COUNT=999999999' }), U('9000-01-01'), U('9000-02-01'), 'UTC'));
  ok(late.length === 0 && ms < 400, `a counted series is not walked for seven thousand years: the period cap ends it (${ms.toFixed(0)}ms)`);
  const [jump, ms2] = timed(() => expand(mk({ start: '1970-01-01T10:00', rrule: 'FREQ=DAILY' }), U('9000-01-01'), U('9000-01-04'), 'UTC'));
  ok(jump.length === 3 && ms2 < 400, `an uncounted series jumps straight to a far window (${ms2.toFixed(0)}ms)`);
  const big = cal(...vev('UID:h1', 'DTSTART:99991231T235900Z', 'DTEND:99991231T235900Z', 'RRULE:FREQ=SECONDLY;COUNT=999999999', 'EXDATE:' + '20260101T000000Z,'.repeat(3000), 'SUMMARY:' + 'x'.repeat(100000)));
  const [bp, ms3] = timed(() => parseIcs(big));
  ok(bp.events.length === 1 && bp.events[0].exdates?.length === 1 && ms3 < 400, `a 150KB hostile VEVENT parses quickly (${ms3.toFixed(0)}ms)`);
  ok(bp.notes.some((x) => /not supported/.test(x)), 'and notes say its repeat rule is not supported');
  const [deep, ms4] = timed(() => parseIcs('BEGIN:VCALENDAR\r\n' + 'BEGIN:X\r\n'.repeat(20000) + 'END:Y\r\n'.repeat(20000)));
  ok(deep.events.length === 0 && ms4 < 400, `twenty thousand unclosed components do not go quadratic (${ms4.toFixed(0)}ms)`);
  const zs: string[] = [];
  for (let i = 0; i < 400; i++) zs.push(...vev(`UID:tz${i}`, `DTSTART;TZID=Fake/Zone_${i}:20260101T100000`));
  const [zp, ms5] = timed(() => parseIcs(cal(...zs)));
  ok(zp.events.length === 400 && zp.events.every((e) => e.tz === '') && zp.notes.length <= 51 && ms5 < 1000, `four hundred invented zones: all floating, notes capped (${zp.notes.length} notes, ${ms5.toFixed(0)}ms)`);
}

H('iTIP: REQUEST in, REPLY out');
{
  const req = parseIcs(['BEGIN:VCALENDAR', 'PRODID:-//Example//EN', 'VERSION:2.0', 'METHOD:REQUEST',
    ...vev('UID:meet-42@example.com', 'SEQUENCE:3', 'DTSTART;TZID=Europe/Berlin:20260312T140000', 'DTEND;TZID=Europe/Berlin:20260312T150000',
      'SUMMARY:Quarterly review', 'STATUS:CONFIRMED', 'URL:https://example.com/meet/42',
      'ORGANIZER;CN=Ana Org:mailto:Ana@Example.com',
      'ATTENDEE;CN=Ana Org;ROLE=CHAIR;PARTSTAT=ACCEPTED:mailto:ana@example.com',
      'ATTENDEE;CN="Lee, Bo";ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:MAILTO:Bo.Lee@example.com',
      'ATTENDEE;ROLE=OPT-PARTICIPANT;PARTSTAT=TENTATIVE;RSVP=FALSE:mailto:cy@example.com',
      'ATTENDEE;PARTSTAT=DELEGATED:mailto:dee@example.com',
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Reminder', 'TRIGGER:-PT10M', 'END:VALARM',
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER;RELATED=END:-PT5M', 'END:VALARM',
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER;VALUE=DATE-TIME:20260312T120000Z', 'END:VALARM',
      'X-MICROSOFT-CDO-BUSYSTATUS:BUSY', 'TRANSP:OPAQUE'),
    'END:VCALENDAR'].join('\r\n'));
  const e = req.events[0];
  ok(req.method === 'REQUEST' && e.seq === 3 && e.status === 'confirmed' && e.url === 'https://example.com/meet/42', 'METHOD, SEQUENCE, STATUS and URL are read');
  eq(e.organizer, { addr: 'ana@example.com', name: 'Ana Org' }, 'the organizer, address lowercased');
  eq(e.attendees, [
    { addr: 'ana@example.com', name: 'Ana Org', status: 'accepted', role: 'CHAIR' },
    { addr: 'bo.lee@example.com', name: 'Lee, Bo', status: 'needs-action', role: 'REQ-PARTICIPANT', rsvp: true },
    { addr: 'cy@example.com', name: '', status: 'tentative', role: 'OPT-PARTICIPANT', rsvp: false },
    { addr: 'dee@example.com', name: '', status: 'needs-action' },
  ], 'four attendees with name, PARTSTAT, ROLE and RSVP; an unmodelled PARTSTAT reads as needs-action');
  eq(e.alarms, [{ before: 'PT10M' }], 'only the start-relative alarm is kept; end-relative and absolute ones are dropped');
  eq(e.x, [['X-MICROSOFT-CDO-BUSYSTATUS', 'BUSY'], ['TRANSP', 'OPAQUE']], 'unknown properties are kept verbatim');

  const before = Date.now();
  const text = makeReply(e, 'Bo.Lee@Example.com', 'accepted');
  const rep = parseIcs(text);
  const r = rep.events[0];
  ok(rep.method === 'REPLY' && rep.events.length === 1, 'makeReply is a METHOD:REPLY calendar with one event');
  ok(r.uid === e.uid && r.seq === 3 && r.start === e.start && r.tz === e.tz && r.dur === e.dur, 'same UID, SEQUENCE and time');
  eq(r.organizer, e.organizer, 'same organizer');
  eq(r.attendees, [{ addr: 'bo.lee@example.com', name: 'Lee, Bo', status: 'accepted' }], 'exactly ONE attendee, the replier, with PARTSTAT=ACCEPTED and the name the invite used');
  ok((text.match(/\r\nATTENDEE/g) || []).length === 1 && /\r\nDTSTART;TZID=Europe\/Berlin:20260312T140000\r\n/.test(text) && /\r\nDTEND;TZID=Europe\/Berlin:20260312T150000\r\n/.test(text), 'the text itself has one ATTENDEE line and DTSTART/DTEND');
  const st = r.stamp || '';
  const stMs = Date.UTC(+st.slice(0, 4), +st.slice(4, 6) - 1, +st.slice(6, 8), +st.slice(9, 11), +st.slice(11, 13), +st.slice(13, 15));
  ok(st !== e.stamp && stMs >= before - 1000 && stMs <= Date.now() + 1000, 'DTSTAMP is fresh, not the invite\'s');
  eq(parseIcs(makeReply(e, 'new@example.com', 'declined', 'New Person')).events[0].attendees, [{ addr: 'new@example.com', name: 'New Person', status: 'declined' }], 'a replier who was not on the list, with a given name, declined');
  ok(parseIcs(makeReply(e, 'cy@example.com', 'tentative')).events[0].attendees?.[0].status === 'tentative', 'tentative');
  const B = 'TZID=Europe/Berlin';
  const inst = parseIcs(cal(...vev('UID:series', `RECURRENCE-ID;${B}:20260108T100000`, `DTSTART;${B}:20260109T140000`, `DTEND;${B}:20260109T150000`, 'ORGANIZER:mailto:a@example.com'))).events[0];
  ok(/\r\nRECURRENCE-ID;TZID=Europe\/Berlin:20260108T100000\r\n/.test(makeReply(inst, 'b@example.com', 'accepted')), 'a reply to one instance of a series names that instance');
  const noted = makeReply(e, 'bo.lee@example.com', 'tentative', undefined, ' Running late, ok; see you\r\nthere \u0007 ' + 'x'.repeat(90));
  const unfolded = noted.replace(/\r\n[ \t]/g, '');
  ok(/\r\nCOMMENT:Running late\\, ok\\; see you\\nthere  x{90}\r\n/.test(unfolded) && !/\u0007/.test(noted), 'a note is one COMMENT, escaped, folded, control characters dropped');
  ok(noted.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75), 'and every line of it fits 75 octets');
  ok(!/COMMENT/.test(makeReply(e, 'bo.lee@example.com', 'accepted', undefined, '  ')) && !/COMMENT/.test(text), 'no note, or only spaces: no COMMENT');
}

H('serialize -> parse round trip');
{
  const long = 'Ünïcödé Größe 日本語のタイトル 🎉🎈 — ' + 'a fairly long title that has to fold several times, '.repeat(4) + '終わり';
  const E = (uid: string, over: Partial<CalEvent>): CalEvent => mk({ uid, id: idForUid(uid), stamp: '20260102T030405Z', ...over });
  const events: CalEvent[] = [
    E('rich@example.com', {
      title: long, start: '2026-01-01T10:00', tz: 'Europe/Berlin', dur: 'PT1H',
      rrule: 'FREQ=WEEKLY;BYDAY=TH;UNTIL=20261231T225959Z',
      exdates: ['2026-02-05T10:00', '2026-02-12T10:00'], rdates: ['2026-02-07T15:30'],
      overrides: {
        '2026-03-05T10:00': { start: '2026-03-06T16:00', dur: 'PT30M' },
        '2026-03-12T10:00': { title: 'Retitled; with, punctuation\\ and 🙂', location: 'Elsewhere', notes: 'Bring\nnotes' },
        '2026-03-19T10:00': { location: '', status: 'tentative' },
        '2026-03-26T10:00': {},
      },
      location: 'Raum 4; Ostflügel, 2. Stock', notes: 'Zeile eins\nZeile zwei\\ mit Backslash; Semikolon, Komma\n\n🎉 ' + 'ß'.repeat(120),
      url: 'https://example.com/a?b=c;d=e,f', status: 'confirmed', seq: 4,
      organizer: { addr: 'ana@example.com', name: 'Ana "the boss" Örg: chair' },
      attendees: [
        { addr: 'ana@example.com', name: 'Ana Örg', status: 'accepted', role: 'CHAIR' },
        { addr: 'bo@example.com', name: 'Lee, Bo', status: 'needs-action', role: 'REQ-PARTICIPANT', rsvp: true },
        { addr: 'cy@example.com', name: '', status: 'declined', rsvp: false },
        { addr: 'dee@example.com', name: '日本 太郎', status: 'tentative' },
      ],
      alarms: [{ before: 'PT10M' }, { before: 'P1D' }, { before: 'PT0M' }],
      x: [['X-MICROSOFT-CDO-BUSYSTATUS', 'BUSY'], ['CATEGORIES', 'work,weekly'], ['X-NOTE;LANGUAGE=de;X-P="a;b"', 'raw \\, value: kept; as is'], ['TRANSP', 'OPAQUE']],
    }),
    E('utc@example.com', { title: 'UTC sync', start: '2026-06-01T12:00', tz: 'UTC', dur: 'PT45M', rrule: 'FREQ=DAILY;COUNT=3', exdates: ['2026-06-02T12:00'] }),
    E('float@example.com', { title: 'Floating', start: '2026-06-01T09:00', tz: '', dur: 'PT0M' }),
    E('trip@example.com', { title: 'Trip', start: '2026-07-04', tz: '', dur: 'P3D', allDay: true, status: 'tentative' }),
    E('bday@example.com', { title: 'Birthday', start: '2024-02-29', tz: '', dur: 'P1D', allDay: true, rrule: 'FREQ=YEARLY', exdates: ['2028-02-29'], rdates: ['2025-02-28'], overrides: { '2032-02-29': { title: 'Big one', start: '2032-03-01', dur: 'P2D' } } }),
    E('ny@example.com', { title: 'NY', start: '2026-03-08T09:00', tz: 'America/New_York', dur: 'PT90M', status: 'cancelled', seq: 1 }),
    E('weeks@example.com', { title: 'Sabbatical', start: '2026-09-01', tz: '', dur: 'P2W', allDay: true }),
    E('india@example.com', { title: 'IST', start: '2026-05-05T18:30', tz: 'Asia/Kolkata', dur: 'P1DT2H5M' }),
  ];
  const text = serializeIcs(events, { method: 'PUBLISH', name: 'Arbeit, privat; alles' });
  const back = parseIcs(text);
  eq(back.events, events, 'eight events (zoned, UTC, floating, all-day, recurring, overridden, unicode) come back identical');
  ok(back.method === 'PUBLISH' && back.name === 'Arbeit, privat; alles', 'method and calendar name too');
  eq(back.notes, [], 'and the parser has nothing to complain about in our own output');
  eq(parseIcs(serializeIcs(back.events)).events, events, 'a second trip changes nothing');

  const lines = text.split('\r\n');
  const widest = Math.max(...lines.map((l) => Buffer.byteLength(l, 'utf8')));
  ok(widest <= 75 && lines.length > 100, `every one of ${lines.length} lines is at most 75 octets of UTF-8 (widest ${widest})`);
  ok(!/[\r\n]/.test(lines.join('')) && text.endsWith('END:VCALENDAR\r\n'), 'line ends are CRLF only, with no stray CR or LF inside a line');
  ok(lines.filter((l) => /^[ \t]/.test(l)).length > 10 && !Buffer.from(text, 'utf8').toString('utf8').includes('�'), 'long lines were folded, and no multibyte character was split');
  ok(lines.slice(0, 3).join('|') === 'BEGIN:VCALENDAR|VERSION:2.0|PRODID:-//bento//mail//EN', 'the calendar opens with VERSION 2.0 and our PRODID');
  ok((text.match(/\r\nBEGIN:VEVENT\r\n/g) || []).length === 13, 'overrides are written back as RECURRENCE-ID VEVENTs (8 events + 5 instances)');
  ok(/\r\nRECURRENCE-ID;TZID=Europe\/Berlin:20260305T100000\r\nDTSTART;TZID=Europe\/Berlin:20260306T160000\r\nDTEND;TZID=Europe\/Berlin:20260306T163000\r\n/.test(text), 'a moved instance carries its original and its new time');
  ok(/\r\nDTSTART:20260601T120000Z\r\n/.test(text) && /\r\nDTSTART:20260601T090000\r\n/.test(text) && /\r\nDTSTART;VALUE=DATE:20260704\r\nDTEND;VALUE=DATE:20260707\r\n/.test(text),
    'UTC is written with Z, floating bare, all-day as dates with an exclusive end');
  ok(/\r\nDURATION:PT90M\r\n/.test(text) && /\r\nTRIGGER:-PT10M\r\n/.test(text), 'a non-canonical duration is written as DURATION so it comes back as spelled; alarms as VALARM triggers');

  const tzBlock = (z: string) => (text.split('BEGIN:VTIMEZONE\r\n').find((b) => b.startsWith(`TZID:${z}\r\n`)) || '').split('END:VTIMEZONE')[0];
  const berlin = tzBlock('Europe/Berlin');
  ok(/BEGIN:DAYLIGHT\r\nDTSTART:\d{4}0\d{3}T020000\r\nTZOFFSETFROM:\+0100\r\nTZOFFSETTO:\+0200\r\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU\r\nEND:DAYLIGHT/.test(berlin),
    'VTIMEZONE Europe/Berlin: DAYLIGHT from the last Sunday of March at 02:00, +0100 to +0200');
  ok(/BEGIN:STANDARD\r\nDTSTART:\d{8}T030000\r\nTZOFFSETFROM:\+0200\r\nTZOFFSETTO:\+0100\r\nRRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU\r\nEND:STANDARD/.test(berlin),
    'and STANDARD from the last Sunday of October at 03:00');
  const nyc = tzBlock('America/New_York');
  ok(/BYMONTH=3;BYDAY=2SU/.test(nyc) && /BYMONTH=11;BYDAY=1SU/.test(nyc) && /TZOFFSETFROM:-0500\r\nTZOFFSETTO:-0400/.test(nyc), 'VTIMEZONE America/New_York: second Sunday of March, first of November');
  ok(/BEGIN:STANDARD\r\nDTSTART:19700101T000000\r\nTZOFFSETFROM:\+0530\r\nTZOFFSETTO:\+0530\r\nEND:STANDARD/.test(tzBlock('Asia/Kolkata')), 'a zone without DST gets one fixed STANDARD observance');
  ok((text.match(/BEGIN:VTIMEZONE/g) || []).length === 3, 'one VTIMEZONE per zone in use; none for UTC, floating or all-day');

  const inj = serializeIcs([E('inj\r\nBEGIN:VEVENT', { title: 'a\r\nEND:VEVENT\r\nBEGIN:VEVENT', rrule: 'FREQ=DAILY\r\nATTENDEE:mailto:evil@example.com', tz: 'Europe/Berlin\r\nX:1',
    organizer: { addr: 'a@example.com\r\nX-EVIL:1', name: 'n\r\nX-EVIL:2' }, x: [['BEGIN', 'VEVENT'], ['X-OK\r\nX-EVIL', '3'], ['UID', 'other']] })]);
  const ip = parseIcs(inj);
  ok(ip.events.length === 1 && !ip.events[0].attendees && !/\r\nX-EVIL/.test(inj) && ip.events[0].title === 'a\nEND:VEVENT\nBEGIN:VEVENT', 'line breaks in model strings cannot inject properties or components');
  ok(parseIcs(serializeIcs([E('nostamp', { stamp: undefined })])).events[0].stamp !== undefined, 'an event without a stamp is written with a fresh DTSTAMP (the RFC requires one)');
  ok(serializeIcs([]) === 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//bento//mail//EN\r\nCALSCALE:GREGORIAN\r\nEND:VCALENDAR\r\n', 'an empty calendar is still a calendar');
}

H('describeRule');
{
  const rows: Array<[string, string]> = [
    ['FREQ=WEEKLY;BYDAY=TH', 'Every week on Thursday'],
    ['FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20261231T225959Z', 'Every 2 weeks on Mon, Wed until 31 Dec 2026'],
    ['FREQ=MONTHLY;BYDAY=2TU', 'Monthly on the 2nd Tuesday'],
    ['FREQ=YEARLY', 'Every year'],
    ['FREQ=DAILY', 'Every day'],
    ['FREQ=DAILY;INTERVAL=3;COUNT=10', 'Every 3 days, 10 times'],
    ['FREQ=WEEKLY', 'Every week'],
    ['FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'Every weekday'],
    ['FREQ=WEEKLY;BYDAY=SU,SA', 'Every week on Sat, Sun'],
    ['FREQ=MONTHLY', 'Every month'],
    ['FREQ=MONTHLY;BYDAY=-1FR', 'Monthly on the last Friday'],
    ['FREQ=MONTHLY;BYMONTHDAY=15', 'Monthly on day 15'],
    ['FREQ=MONTHLY;BYMONTHDAY=-1', 'Monthly on the last day'],
    ['FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', 'Monthly on the last weekday'],
    ['FREQ=MONTHLY;INTERVAL=3;BYDAY=1MO', 'Every 3 months on the 1st Monday'],
    ['FREQ=YEARLY;BYMONTH=11;BYDAY=4TH', 'Every year on the 4th Thursday of November'],
    ['FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=15', 'Every year on 15 March'],
    ['FREQ=YEARLY;INTERVAL=4;UNTIL=20400101', 'Every 4 years until 1 Jan 2040'],
    ['RRULE:FREQ=WEEKLY;BYDAY=TH', 'Every week on Thursday'],
    ['FREQ=HOURLY', 'Repeats'], ['FREQ=SECONDLY;COUNT=5', 'Repeats'], ['FREQ=YEARLY;BYWEEKNO=20', 'Repeats'],
    ['FREQ=YEARLY;BYYEARDAY=100', 'Repeats'], ['', 'Repeats'], ['nonsense', 'Repeats'], ['FREQ=WEEKLY;BYDAY=XX', 'Repeats'],
  ];
  for (const [rule, want] of rows) { const got = describeRule(rule); ok(got === want, `${J(rule)} -> ${J(want)}${got === want ? '' : `   (got ${J(got)})`}`); }
}

H('seeded fuzz: 500 mutated calendars');
{
  let seed = 0x2f6e2b1;
  const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = <X>(a: readonly X[]): X => a[Math.floor(rnd() * a.length)];
  const B = 'TZID=Europe/Berlin';
  const corpus = [
    cal('METHOD:REQUEST', ...vev('UID:f1', `DTSTART;${B}:20260101T100000`, `DTEND;${B}:20260101T110000`, 'RRULE:FREQ=WEEKLY;BYDAY=TH;UNTIL=20261231T225959Z', 'EXDATE:20260108T090000Z',
      'SUMMARY:Standup\\, daily', 'ORGANIZER;CN=Ana:mailto:ana@example.com', 'ATTENDEE;CN="Lee, Bo";PARTSTAT=ACCEPTED;RSVP=TRUE:mailto:bo@example.com',
      'BEGIN:VALARM', 'TRIGGER:-PT10M', 'ACTION:DISPLAY', 'END:VALARM'),
      ...vev('UID:f1', `RECURRENCE-ID;${B}:20260115T100000`, `DTSTART;${B}:20260116T140000`, 'DURATION:PT30M', 'SUMMARY:Moved')),
    cal(...vev('UID:f2', 'DTSTART;VALUE=DATE:20260704', 'DTEND;VALUE=DATE:20260707', 'RRULE:FREQ=YEARLY;BYMONTH=7;BYDAY=1SA', 'SUMMARY:Trip'),
      ...vev('UID:f3', 'DTSTART;TZID="Pacific Standard Time":20260308T013000', 'DURATION:P1DT2H', 'RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=40', 'RDATE:20260401T100000Z,20260501T100000Z')),
    cal('X-WR-CALNAME:Fuzz', ...vev('UID:f4', 'DTSTART:20260305T090000', 'RRULE:FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=-1,15;WKST=SU', 'DESCRIPTION:long ' + 'text '.repeat(40)),
      'BEGIN:VTODO', 'UID:t', 'END:VTODO', ...vev('UID:f5', 'DTSTART:20260305T090000Z', 'DTEND:20260305T100000Z', 'RRULE:FREQ=DAILY;INTERVAL=2;BYMONTH=3,4;COUNT=30')),
  ];
  const tokens = ['FREQ=SECONDLY', 'COUNT=999999999', 'INTERVAL=0', 'INTERVAL=999999', '99999999', '99991231T235959Z', '00000000T000000', ';', ':', '"', '\\', ',', '=', '\r\n', '\n ', '\t',
    'BEGIN:VEVENT\r\n', 'END:VEVENT\r\n', 'BEGIN:VALARM\r\n', 'END:VCALENDAR\r\n', 'RRULE:FREQ=DAILY;COUNT=999999999\r\n', 'RRULE:FREQ=YEARLY;BYDAY=-53SU,53MO\r\n', 'TZID=', 'TZID=Fake/Zone:',
    'VALUE=DATE:', 'BYSETPOS=-366,366', 'BYMONTHDAY=-31,31', 'UNTIL=1', 'DURATION:-P1D\r\n', 'DURATION:P999999999W\r\n', 'RECURRENCE-ID:20260101T100000Z\r\n', '__proto__', '\u0000', '\ud83c', '日本', '-', 'T', 'Z', '0'];
  const mutate = (s: string): string => {
    const n = 1 + Math.floor(rnd() * 6);
    for (let i = 0; i < n; i++) {
      const at = Math.floor(rnd() * (s.length + 1));
      const k = rnd();
      if (k < 0.35) s = s.slice(0, at) + pick(tokens) + s.slice(at);
      else if (k < 0.6) s = s.slice(0, at) + s.slice(at + 1 + Math.floor(rnd() * 12));
      else if (k < 0.8) s = s.slice(0, at) + String(Math.floor(rnd() * 10)) + s.slice(at + 1);
      else if (k < 0.9) { const ls = s.split('\r\n'); const j = Math.floor(rnd() * ls.length); ls.splice(Math.floor(rnd() * ls.length), 0, ls[j]); s = ls.join('\r\n'); }
      else { const ls = s.split('\r\n'); const a = Math.floor(rnd() * ls.length), b = Math.floor(rnd() * ls.length); [ls[a], ls[b]] = [ls[b], ls[a]]; s = ls.join('\r\n'); }
    }
    return s;
  };
  let threw = '', events = 0, occs = 0, worst = 0, wide = 0, unstable = 0;
  const t0 = performance.now();
  for (let i = 0; i < 500 && !threw; i++) {
    const text = mutate(pick(corpus));
    const t = performance.now();
    try {
      const p = parseIcs(text);
      events += p.events.length;
      for (const e of p.events) {
        occs += expand(e, U('2020-01-01'), U('2030-01-01'), 'America/New_York').length;
        occs += expand(e, -8.64e15, 8.64e15, 'Asia/Kolkata', 50).length;
        describeRule(e.rrule || '');
        makeReply(e, 'me@example.com', 'accepted');
      }
      const out = serializeIcs(p.events, { method: p.method, name: p.name });
      if (out.split('\r\n').some((l) => Buffer.byteLength(l, 'utf8') > 75)) wide++;
      const again = parseIcs(out);
      // Our own output must be a fixed point: parse(serialize(x)) serializes to the same text.
      if (serializeIcs(again.events, { method: again.method, name: again.name }) !== out) unstable++;
    } catch (err) { threw = `case ${i}: ${String(err)}\n${text}`; }
    worst = Math.max(worst, performance.now() - t);
  }
  const total = performance.now() - t0;
  ok(!threw, threw || 'parseIcs, expand, describeRule, makeReply and serializeIcs never threw');
  ok(events > 400 && occs > 5000, `the mutants were still calendars: ${events} events and ${occs} occurrences came out of them`);
  ok(wide === 0, 'every serialized mutant kept its lines within 75 octets');
  ok(unstable === 0, `serialized mutants re-serialize to the same text (${unstable} did not)`);
  ok(total < 3000 && worst < 500, `fast: ${total.toFixed(0)}ms for all 500, slowest case ${worst.toFixed(0)}ms`);
}

const elapsed = Date.now() - T0;
ok(elapsed < 5000, `the whole rig ran in ${elapsed}ms (budget 5000)`);
console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
