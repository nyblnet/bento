#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail quick add and availability rig.  node scripts/test-mail-quickadd.ts
//
// Two pure modules turn plain words and the calendars into something a
// person acts on, so every rule they promise is a row here:
//
//   1. mail/src/quickadd.ts: ONE LINE OF WORDS INTO AN EVENT DRAFT. Dates,
//      weekdays, relative days, times and ranges, the am/pm defaults (1 to 7
//      without am/pm is the afternoon; a leading zero is a 24-hour clock),
//      durations, all-day ranges, zones (IANA, "<city> time", abbreviations),
//      repeats, places, and what is left as the title. Every draft must be
//      what the store keeps: a valid wall time, a zone, an ISO duration, an
//      RRULE the engine expands.
//   2. mail/src/availability.ts: THE FREE TIME IN THE NEXT WORKING DAYS. Busy
//      is what is not transparent, cancelled or declined; all-day entries
//      only when opaque; working hours are wall times in the viewer's zone,
//      also on the days the clocks change.
//
// "Now" and the zone are always passed: nothing reads the machine's clock or zone.

import assert from 'node:assert';
import { parseQuickAdd, cityZone, type QuickDraft } from '../mail/src/quickadd.ts';
import { freeTime, availabilityLines, isBusy } from '../mail/src/availability.ts';
import { expand, zonedToInstant, durationMinutes, type CalEvent } from '../mail/src/ical.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(a, b); } catch { same = false; }
  ok(same, same ? m : `${m}\n        got  ${JSON.stringify(a)}\n        want ${JSON.stringify(b)}`);
};
const H = (s: string) => console.log(`\n=== ${s} ===`);

// Thursday 24 December 2026, 10:00 on a Berlin wall clock
const NOW = { now: '2026-12-24T10:00', tz: 'Europe/Berlin' };
const q = (text: string, o = NOW): QuickDraft => parseQuickAdd(text, o);
/** the parts a row is about */
const pick = (d: QuickDraft, ...keys: Array<keyof QuickDraft>) => Object.fromEntries(keys.map((k) => [k, d[k]]));
const row = (text: string, want: Partial<QuickDraft>, o = NOW) => {
  const d = q(text, o);
  eq(pick(d, ...(Object.keys(want) as Array<keyof QuickDraft>)), want, `"${text}"`);
  return d;
};

H('the examples');
row('Lunch with Ana fri 1pm 90m', { title: 'Lunch with Ana', start: '2026-12-25T13:00', tz: 'Europe/Berlin', dur: 'PT1H30M', allDay: false });
row('Standup every weekday 9:15', { title: 'Standup', start: '2026-12-25T09:15', dur: 'PT1H', rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' });
row('Flight to Lisbon dec 28 07:40 Europe/Lisbon', { title: 'Flight to Lisbon', start: '2026-12-28T07:40', tz: 'Europe/Lisbon', allDay: false });
row('Dentist tomorrow 3-4pm at Main St 12', { title: 'Dentist', start: '2026-12-25T15:00', dur: 'PT1H', location: 'Main St 12' });
row('Offsite jan 5-7', { title: 'Offsite', start: '2027-01-05', tz: '', dur: 'P3D', allDay: true });
row('call with Bo in 2 days 10am for 30 min', { title: 'call with Bo', start: '2026-12-26T10:00', dur: 'PT30M' });

H('am and pm');
row('Coffee at 3', { start: '2026-12-24T15:00' });
row('Coffee at 7:30', { start: '2026-12-24T19:30' });
row('Coffee at 8', { start: '2026-12-25T08:00' });
row('Coffee at 12', { start: '2026-12-24T12:00' });
row('Coffee 07:30', { start: '2026-12-25T07:30' });
row('Coffee 3am', { start: '2026-12-25T03:00' });
row('Coffee 12am', { start: '2026-12-25T00:00' });
row('Coffee 12pm', { start: '2026-12-24T12:00' });
row('Coffee 3 p.m.', { start: '2026-12-24T15:00' });
row('Coffee 19:00', { start: '2026-12-24T19:00' });
row('Lunch at noon', { start: '2026-12-24T12:00' });
row('Brunch 11-1pm', { start: '2026-12-24T11:00', dur: 'PT2H' });
row('Talk 2-3', { title: 'Talk 2-3', allDay: false }, NOW);
row('Talk from 2 to 3', { title: 'Talk', start: '2026-12-24T14:00', dur: 'PT1H' });
row('Late 10pm-1am', { start: '2026-12-24T22:00', dur: 'PT3H' });
row('Review 14:30-15:15', { start: '2026-12-24T14:30', dur: 'PT45M' });
row('Review 9:30am to 11', { start: '2026-12-25T09:30', dur: 'PT1H30M' });
ok(q('Room 5 meeting').title === 'Room 5 meeting' && !q('Room 5 meeting').dated, 'a bare number is not a time without "at" (and nothing else was read)');
row('Visit Main St 12 at 12', { title: 'Visit Main St 12', start: '2026-12-24T12:00' });

H('days');
row('Meet thu 11am', { start: '2026-12-24T11:00' });
row('Meet thu 9am', { start: '2026-12-31T09:00' });
row('Meet thursday', { start: '2026-12-24', allDay: true });
row('Meet next thu 11am', { start: '2026-12-31T11:00' });
row('Meet on monday 10:00', { title: 'Meet', start: '2026-12-28T10:00' });
row('Party tonight', { start: '2026-12-24T19:00', allDay: false });
row('Party today', { start: '2026-12-24', allDay: true });
row('Thing the day after tomorrow 9am', { title: 'Thing', start: '2026-12-26T09:00' });
row('Retro in 1 week 4pm', { start: '2026-12-31T16:00' });
row('Retro in a month', { start: '2027-01-24', allDay: true });
row('Ping in 2 hours', { start: '2026-12-24T12:00', dur: 'PT1H' });
row('Plan next week', { start: '2026-12-28', allDay: true });
row('Plan next month', { start: '2027-01-01', allDay: true });
row('Review 2027-01-12 14:30-15:15', { title: 'Review', start: '2027-01-12T14:30', dur: 'PT45M' });
row('Gift dec 20', { start: '2027-12-20' });
row('Gift dec 24', { start: '2026-12-24' });
row('Gift 3rd of march', { title: 'Gift', start: '2027-03-03' });
row('Gift March 3, 2028', { title: 'Gift', start: '2028-03-03' });
row('Trip 28 dec - 2 jan', { title: 'Trip', start: '2026-12-28', dur: 'P6D', allDay: true });
row('Trip dec 30 to jan 2', { title: 'Trip', start: '2026-12-30', dur: 'P4D', allDay: true });
row('Holiday feb 30', { title: 'Holiday feb 30', allDay: false });
row('Ski trip jan 10 for 3 days', { title: 'Ski trip', start: '2027-01-10', dur: 'P3D', allDay: true });
row('Conference all day tomorrow', { title: 'Conference', start: '2026-12-25', allDay: true, tz: '' });
row('Thing', { title: 'Thing', start: '2026-12-24T11:00', dur: 'PT1H', allDay: false, dated: false });

H('durations');
row('Call 3pm 1h30m', { dur: 'PT1H30M' });
row('Call 3pm for 2 hours', { dur: 'PT2H' });
row('Call 3pm 1.5h', { dur: 'PT1H30M' });
row('Call 3pm for half an hour', { dur: 'PT30M' });
row('Call 3pm for an hour', { dur: 'PT1H' });
row('Call tomorrow 45 minutes', { start: '2026-12-25T09:00', dur: 'PT45M', allDay: false });

H('zones');
row('Sync 9am Tokyo time', { title: 'Sync', start: '2026-12-25T09:00', tz: 'Asia/Tokyo' });
row('Sync 9am New York time', { title: 'Sync', tz: 'America/New_York' });
row('Sync 9am in San Francisco time', { title: 'Sync', tz: 'America/Los_Angeles' });
row('Call 3pm PST', { title: 'Call', tz: 'America/Los_Angeles' });
row('Call 3pm UTC', { title: 'Call', tz: 'UTC' });
row('PT session 3pm', { title: 'PT session', tz: 'Europe/Berlin' });
row('Flight to Lisbon', { title: 'Flight to Lisbon', tz: 'Europe/Berlin' });
row('Notes and/or plans 3pm', { title: 'Notes and/or plans', tz: 'Europe/Berlin' });
ok(cityZone('Lisbon') === 'Europe/Lisbon' && cityZone('nowhere') === '', 'a city name is read from the zones the runtime knows');
row('Call 9am', { tz: 'America/New_York' }, { now: '2026-12-24T08:00', tz: 'America/New_York' });

H('repeats');
row('Gym every day 7am', { rrule: 'FREQ=DAILY', start: '2026-12-25T07:00' });
row('Retro every other fri 4pm', { rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=FR', start: '2026-12-25T16:00' });
row('Gym every monday and wednesday 7am', { title: 'Gym', rrule: 'FREQ=WEEKLY;BYDAY=MO,WE', start: '2026-12-28T07:00' });
row('Gym mondays and wednesdays 7am', { title: 'Gym', rrule: 'FREQ=WEEKLY;BYDAY=MO,WE', start: '2026-12-28T07:00' });
row('Planning every week tue 10:00', { title: 'Planning', rrule: 'FREQ=WEEKLY', start: '2026-12-29T10:00' });
row('Rent every month 1st jan', { title: 'Rent', rrule: 'FREQ=MONTHLY', start: '2027-01-01' });
row('Weekly sync tue 10:00', { title: 'Weekly sync', rrule: 'FREQ=WEEKLY', start: '2026-12-29T10:00' });
row('Standup every weekday 9:15', { start: '2026-12-28T09:15' }, { now: '2026-12-25T10:00', tz: 'Europe/Berlin' });
row('Standup every weekday 9:15', { start: '2026-12-28T09:15' }, { now: '2026-12-26T08:00', tz: 'Europe/Berlin' });
row('Standup every weekday 11:15', { start: '2026-12-24T11:15' });
{
  const d = q('Standup every weekday 9:15');
  const ev: CalEvent = { id: 'x', uid: 'x', title: d.title, start: d.start, tz: d.tz, dur: d.dur, allDay: d.allDay, seq: 0, rrule: d.rrule };
  const occ = expand(ev, zonedToInstant('2026-12-24T00:00', 'Europe/Berlin'), zonedToInstant('2027-01-04T00:00', 'Europe/Berlin'), 'Europe/Berlin');
  eq(occ.map((o) => o.wallStart), ['2026-12-25T09:15', '2026-12-28T09:15', '2026-12-29T09:15', '2026-12-30T09:15', '2026-12-31T09:15', '2027-01-01T09:15'],
    'the engine expands the repeat on weekdays only, from the first one');
}

H('places and titles');
row('Brunch @ Joe\'s sun 11-1pm', { title: 'Brunch', location: 'Joe\'s', start: '2026-12-27T11:00' });
row('Coffee at Blue Bottle tomorrow 9am', { title: 'Coffee', location: 'Blue Bottle', start: '2026-12-25T09:00' });
row('Fri 1pm', { title: '', start: '2026-12-25T13:00' });
row('<img src=x onerror=alert(1)> fri 1pm', { title: '<img src=x onerror=alert(1)>' });
ok(q('a\u0000b\u0001c tomorrow').title === 'a b c', 'control characters are not kept in a title');
ok(q('x'.repeat(5000) + ' fri').title.length <= 500, 'a very long line is read up to 500 characters');

H('daylight saving: wall time is kept');
// Berlin moves to summer time on Sunday 29 March 2026.
const MAR = { now: '2026-03-26T10:00', tz: 'Europe/Berlin' };
row('Retro in 1 week 10am', { start: '2026-04-02T10:00', tz: 'Europe/Berlin' }, MAR);
row('Brunch sun 2:30am', { start: '2026-03-29T02:30' }, MAR);
{
  const d = q('Call mon 9am 30m New York time', MAR);
  const s = zonedToInstant(d.start, d.tz);
  eq([d.start, d.tz, new Date(s).toISOString()], ['2026-03-30T09:00', 'America/New_York', '2026-03-30T13:00:00.000Z'],
    'a time in another zone becomes the right instant after both zones changed clocks');
  const b = q('Breakfast sun 9am', MAR);
  eq(new Date(zonedToInstant(b.start, b.tz)).toISOString(), '2026-03-29T07:00:00.000Z', '09:00 on the day the clocks change is 09:00 summer time');
}

H('every draft is what the store keeps');
const WALL = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/;
const corpus = ['Lunch with Ana fri 1pm 90m', 'Offsite jan 5-7', 'Late 10pm-1am', 'Thing', 'Call 3pm PST', 'Gym every day 7am', 'Trip 28 dec - 2 jan', 'x at 99', '25:00 meeting', 'every', 'at', '-', ''];
let good = 0;
for (const text of corpus) {
  const d = q(text);
  const fine = WALL.test(d.start) && (d.allDay ? d.start.length === 10 && d.tz === '' && /^P\d+D$/.test(d.dur) : d.start.length === 16 && !!d.tz && durationMinutes(d.dur) > 0)
    && typeof d.title === 'string';
  if (fine) good++; else console.log(`        bad draft for ${JSON.stringify(text)}: ${JSON.stringify(d)}`);
}
ok(good === corpus.length, `${good}/${corpus.length} drafts have a valid start, zone and duration`);

H('availability: what is busy');
const ev = (o: Partial<CalEvent>): CalEvent => ({ id: 'e', uid: 'e@x', title: '', start: '2026-12-28T10:00', tz: 'Europe/Berlin', dur: 'PT1H', allDay: false, seq: 0, ...o });
ok(isBusy(ev({})), 'an ordinary event is busy');
ok(!isBusy(ev({ x: [['TRANSP', 'TRANSPARENT']] })), 'TRANSP:TRANSPARENT is free');
ok(!isBusy(ev({ status: 'cancelled' })), 'a cancelled event is free');
ok(!isBusy(ev({ attendees: [{ addr: 'Me@Example.com', name: '', status: 'declined' }] }), ['me@example.com']), 'one I declined is free (addresses compared without case)');
ok(isBusy(ev({ attendees: [{ addr: 'other@example.com', name: '', status: 'declined' }] }), ['me@example.com']), 'one someone else declined is still busy');
ok(!isBusy(ev({ allDay: true, start: '2026-12-28', tz: '', dur: 'P1D' })), 'an all-day entry is free');
ok(isBusy(ev({ allDay: true, start: '2026-12-28', tz: '', dur: 'P1D', x: [['TRANSP', 'OPAQUE']] })), 'an all-day entry marked opaque is busy');

H('availability: the slots');
const BER = 'Europe/Berlin';
const at = (wall: string, tz = BER) => zonedToInstant(wall, tz);
const fmt = {
  day: (d: number) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d * 86400000),
  time: (ms: number) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: BER }).format(ms),
};
{
  const events = [
    ev({ start: '2026-12-29T09:00', dur: 'PT1H' }),
    ev({ start: '2026-12-29T11:30', dur: 'PT2H30M' }),
    ev({ start: '2026-12-29T05:00', tz: 'America/New_York', dur: 'PT30M' }),           // 11:00 Berlin
    ev({ start: '2026-12-30T08:00', dur: 'PT10H' }),                                    // the whole of Wednesday
    ev({ start: '2026-12-31T16:45', dur: 'PT15M' }),                                    // leaves 16:30–16:45: too short? no, 15 min before
    ev({ start: '2027-01-01T09:00', dur: 'PT1H', x: [['TRANSP', 'TRANSPARENT']] }),
    ev({ start: '2026-12-28T13:00', dur: 'PT1H', rrule: 'FREQ=DAILY;COUNT=10' }),       // lunch every day
  ];
  const free = freeTime(events, { now: at('2026-12-28T12:10'), tz: BER, days: 5 });
  const lines = availabilityLines(free, BER, fmt);
  eq(lines, [
    'Mon 28 Dec: 12:30–13:00, 14:00–17:00 (Europe/Berlin)',
    'Tue 29 Dec: 10:00–11:00, 14:00–17:00 (Europe/Berlin)',
    'Thu 31 Dec: 09:00–13:00, 14:00–16:45 (Europe/Berlin)',
    'Fri 1 Jan: 09:00–13:00, 14:00–17:00 (Europe/Berlin)',
  ], 'busy time is taken out, today starts at the next half hour, a fully booked day is left out');
  eq(free.map((d) => fmt.day(d.day)), ['Mon 28 Dec', 'Tue 29 Dec', 'Wed 30 Dec', 'Thu 31 Dec', 'Fri 1 Jan'], 'five working days, counted with the booked one');
  const evening = freeTime(events, { now: at('2026-12-28T17:30'), tz: BER, days: 1 });
  eq(evening.map((d) => fmt.day(d.day)), ['Tue 29 Dec'], 'after hours, today does not count');
  const weekend = freeTime([], { now: at('2026-12-26T10:00'), tz: BER, days: 2 });
  eq(availabilityLines(weekend, BER, fmt), ['Mon 28 Dec: 09:00–17:00 (Europe/Berlin)', 'Tue 29 Dec: 09:00–17:00 (Europe/Berlin)'], 'weekends are skipped');
  const short = freeTime([ev({ start: '2026-12-28T09:20', dur: 'PT7H30M' })], { now: at('2026-12-28T08:00'), tz: BER, days: 1 });
  eq(short[0].slots.length, 0, 'gaps shorter than 30 minutes are not offered');
  const custom = freeTime([], { now: at('2026-12-28T08:00'), tz: BER, days: 1, workStart: 10 * 60, workEnd: 12 * 60 + 30 });
  eq(availabilityLines(custom, BER, fmt), ['Mon 28 Dec: 10:00–12:30 (Europe/Berlin)'], 'working hours can be set');
  // the hours kept in the file (Preferences), the same ones Find a time uses
  const hours = { tz: BER, days: { mon: [['10:00', '12:00'], ['13:00', '15:00']] as Array<[string, string]>, sat: [['08:00', '09:00']] as Array<[string, string]> } };
  const own = freeTime([ev({ start: '2026-12-28T11:00', dur: 'PT3H' })], { now: at('2026-12-28T08:00'), tz: BER, days: 3, hours });
  eq(availabilityLines(own, BER, fmt), ['Mon 28 Dec: 10:00–11:00, 14:00–15:00 (Europe/Berlin)', 'Sat 2 Jan: 08:00–09:00 (Europe/Berlin)', 'Mon 4 Jan: 10:00–12:00, 13:00–15:00 (Europe/Berlin)'],
    'the file\'s own working hours decide the days and the hours, breaks included');
}
{
  // the viewer reads in Tokyo: the working day is Tokyo's, the Berlin event lands at Tokyo's time
  const TYO = 'Asia/Tokyo';
  const tfmt = { day: fmt.day, time: (ms: number) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TYO }).format(ms) };
  const free = freeTime([ev({ start: '2026-12-28T02:00', tz: BER, dur: 'PT2H' })], { now: zonedToInstant('2026-12-28T08:00', TYO), tz: TYO, days: 1 });
  eq(availabilityLines(free, TYO, tfmt), ['Mon 28 Dec: 09:00–10:00, 12:00–17:00 (Asia/Tokyo)'], 'working hours are the viewer\'s, events are read from their own zone');
}
{
  // the clocks change: Monday 30 March 2026 in Berlin is the first summer-time working day
  const free = freeTime([], { now: at('2026-03-27T18:00'), tz: BER, days: 1 });
  eq([free[0].slots[0].start, free[0].slots[0].end].map((ms) => new Date(ms).toISOString()), ['2026-03-30T07:00:00.000Z', '2026-03-30T15:00:00.000Z'],
    '09:00 to 17:00 on the wall after the clocks changed');
  const fall = freeTime([], { now: at('2026-10-23T18:00'), tz: BER, days: 1 });
  eq(new Date(fall[0].slots[0].start).toISOString(), '2026-10-26T08:00:00.000Z', 'and after they changed back');
}
{
  // a hostile calendar: a repeat with no end and thousands of events stay bounded
  const many = Array.from({ length: 5000 }, (_, i) => ev({ id: `m${i}`, start: '2020-01-01T09:00', rrule: 'FREQ=MINUTELY' }));
  many.push(ev({ start: '2000-01-01T09:00', rrule: 'FREQ=DAILY' }));
  const t0 = performance.now();
  const free = freeTime(many, { now: at('2026-12-28T08:00'), tz: BER, days: 5 });
  const ms = performance.now() - t0;
  ok(free.length === 5 && ms < 3000, `5,000 unsupported repeats and an endless daily one: answered in ${Math.round(ms)} ms`);
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
