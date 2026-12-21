#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail working hours and "find a time" rig.  node scripts/test-mail-findtime.ts
//
// What this pins, and why each fails silently without it:
//
//   1. WORKING HOURS ARE WALL TIME IN A ZONE. 09:00 to 17:00 Berlin is 08:00Z
//      in winter and 07:00Z in summer; the day the clocks go forward has 23
//      hours and the day they go back 25; a range inside the skipped hour is
//      empty. Zones 30 and 45 minutes off the hour (Kolkata, Kathmandu) land
//      where their clocks say. Arithmetic in fixed offsets passes every row
//      that is not on one of these days, and books a meeting an hour off.
//   2. BUSY IS WHAT THE FILE KNOWS. The owner is busy in every event they did
//      not decline; an attendee only where an event names them. Transparent,
//      cancelled and all-day events take no time; a series is expanded by the
//      engine (exclusions honoured); the event being scheduled never blocks
//      itself.
//   3. SLOTS fit entirely inside free time, start on the step of the owner's
//      wall clock, and never before "now".
//   4. THE FORMAT IS ADDITIVE. `workHours` is optional, repaired
//      deterministically and reported, its unknown keys kept; a file without
//      it reads exactly as before.

import assert from 'node:assert';
import {
  alignUp, blocksTime, defaultHours, findTimes, gatherBusy, intersect, merge, offHours, personZone, slotsIn, subtract, workIntervals,
  type Iv,
} from '../mail/src/findtime.ts';
import { emptyDoc, parseDoc, type MailDoc, type WorkHours } from '../mail/src/model.ts';
import type { CalEvent } from '../mail/src/ical.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
const J = (v: unknown) => JSON.stringify(v);
const eq = (got: unknown, want: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(got, want); } catch { same = false; }
  ok(same, same ? m : `${m}\n          got  ${J(got)}\n          want ${J(want)}`);
};
/** an instant from a UTC wall string */
const Z = (s: string) => Date.parse(s + (s.length === 10 ? 'T00:00:00Z' : ':00Z'));
/** instants back to UTC wall strings, for readable rows */
const W = (ms: number) => new Date(ms).toISOString().slice(0, 16);
const WW = (list: Iv[]) => list.map(([a, b]) => [W(a), W(b)]);
const HOUR = 3600000;
const T0 = Date.now();

const hours = (tz: string, days: WorkHours['days']): WorkHours => ({ tz, days });
const ev = (o: Partial<CalEvent> & { id: string; start: string }): CalEvent =>
  ({ uid: `${o.id}@x`, title: o.id, tz: 'Europe/Berlin', dur: 'PT1H', allDay: false, seq: 0, ...o });
const docWith = (events: CalEvent[], extra: Partial<MailDoc> = {}): MailDoc => {
  const d = emptyDoc();
  d.accounts[0].address = 'me@example.com';
  d.calendars[0].tz = 'Europe/Berlin';
  d.calendars[0].events = events;
  return Object.assign(d, extra);
};

H('interval algebra');
{
  eq(merge([[5, 7], [1, 3], [2, 4], [7, 8], [9, 9]]), [[1, 4], [5, 8]], 'merge sorts, joins overlapping and touching, drops empty');
  eq(subtract([[0, 10], [20, 30]], [[2, 4], [8, 22], [29, 40]]), [[0, 2], [4, 8], [22, 29]], 'subtract cuts every hole');
  eq(subtract([[0, 10]], []), [[0, 10]], 'subtracting nothing changes nothing');
  eq(intersect([[0, 10], [20, 30]], [[5, 25]]), [[5, 10], [20, 25]], 'intersect keeps where both are');
  eq(intersect([[0, 10]], [[10, 20]]), [], 'touching intervals do not intersect');
}

H('working hours are wall time in their zone');
{
  const berlin = defaultHours('Europe/Berlin');
  eq(WW(workIntervals(berlin, Z('2026-12-07'), Z('2026-12-08'), 'UTC')), [['2026-12-07T08:00', '2026-12-07T16:00']], 'Monday 09:00 to 17:00 Berlin in winter is 08:00Z to 16:00Z');
  eq(WW(workIntervals(berlin, Z('2026-06-08'), Z('2026-06-09'), 'UTC')), [['2026-06-08T07:00', '2026-06-08T15:00']], 'and 07:00Z to 15:00Z in summer');
  eq(WW(workIntervals(berlin, Z('2026-12-05'), Z('2026-12-07'), 'UTC')), [], 'the weekend is not working time');
  eq(WW(workIntervals(berlin, Z('2026-03-27'), Z('2026-03-31'), 'UTC')),
    [['2026-03-27T08:00', '2026-03-27T16:00'], ['2026-03-30T07:00', '2026-03-30T15:00']], 'across the spring change: Friday at +1, Monday at +2');
  const allSun = hours('Europe/Berlin', { sun: [['00:00', '24:00']] });
  const spring = workIntervals(allSun, Z('2026-03-28'), Z('2026-03-30'), 'UTC');
  eq(spring.map(([a, b]) => (b - a) / HOUR), [23], 'the Sunday the clocks go forward is 23 hours long');
  const autumn = workIntervals(allSun, Z('2026-10-24'), Z('2026-10-26'), 'UTC');
  eq(autumn.map(([a, b]) => (b - a) / HOUR), [25], 'the Sunday they go back is 25 hours long');
  eq(workIntervals(hours('Europe/Berlin', { sun: [['02:00', '03:00']] }), Z('2026-03-28'), Z('2026-03-30'), 'UTC'), [], 'a range inside the skipped hour is empty');
  const ny = defaultHours('America/New_York');
  eq(WW(workIntervals(ny, Z('2026-03-06'), Z('2026-03-10'), 'UTC')),
    [['2026-03-06T14:00', '2026-03-06T22:00'], ['2026-03-09T13:00', '2026-03-09T21:00']], 'New York: a week whose Sunday changes the clocks');
  eq(WW(workIntervals(defaultHours('Asia/Kolkata'), Z('2026-12-07'), Z('2026-12-08'), 'UTC')), [['2026-12-07T03:30', '2026-12-07T11:30']], 'Kolkata (+5:30): 03:30Z to 11:30Z');
  eq(WW(workIntervals(defaultHours('Asia/Kathmandu'), Z('2026-12-07'), Z('2026-12-08'), 'UTC')), [['2026-12-07T03:15', '2026-12-07T11:15']], 'Kathmandu (+5:45): 03:15Z to 11:15Z');
  eq(WW(workIntervals(defaultHours(''), Z('2026-12-07'), Z('2026-12-08'), 'Asia/Tokyo')), [['2026-12-07T00:00', '2026-12-07T08:00']], 'zone \'\' reads in the viewer\'s zone (Tokyo)');
  eq(WW(workIntervals(hours('UTC', { mon: [['08:00', '12:00'], ['13:00', '17:00']] }), Z('2026-12-07T10:00'), Z('2026-12-07T14:00'), 'UTC')),
    [['2026-12-07T10:00', '2026-12-07T12:00'], ['2026-12-07T13:00', '2026-12-07T14:00']], 'split days, clipped to the window');
  eq(WW(offHours(berlin, Z('2026-12-06T23:00'), Z('2026-12-07T23:00'), 'UTC')),
    [['2026-12-06T23:00', '2026-12-07T08:00'], ['2026-12-07T16:00', '2026-12-07T23:00']], 'off hours of a Berlin day: before 09:00 and after 17:00');
  const across = intersect(workIntervals(berlin, Z('2026-12-07'), Z('2026-12-08'), 'UTC'), workIntervals(defaultHours('Asia/Kolkata'), Z('2026-12-07'), Z('2026-12-08'), 'UTC'));
  eq(WW(across), [['2026-12-07T08:00', '2026-12-07T11:30']], 'Berlin and Kolkata working hours overlap 09:00 to 12:30 Berlin');
}

H('slots');
{
  eq(W(alignUp(Z('2026-12-07T03:16'), 15, 'Asia/Kathmandu')), '2026-12-07T03:30', 'aligned on the Kathmandu wall clock: 09:01 there becomes 09:15 (03:30Z)');
  eq(W(alignUp(Z('2026-12-07T03:16'), 30, 'Asia/Kolkata')), '2026-12-07T03:30', 'and on Kolkata\'s: 08:46 becomes 09:00');
  eq(W(alignUp(Z('2026-12-07T08:00'), 30, 'Europe/Berlin')), '2026-12-07T08:00', 'an aligned instant stays');
  const kath = intersect(workIntervals(defaultHours('Europe/Berlin'), Z('2026-12-07'), Z('2026-12-08'), 'UTC'),
    workIntervals(defaultHours('Asia/Kathmandu'), Z('2026-12-07'), Z('2026-12-08'), 'UTC'));
  eq(slotsIn(kath, { durMin: 60, stepMin: 30, alignTz: 'Europe/Berlin', notBefore: 0, limit: 20 }).map(W),
    ['2026-12-07T08:00', '2026-12-07T08:30', '2026-12-07T09:00', '2026-12-07T09:30', '2026-12-07T10:00'], 'an hour inside Berlin ∩ Kathmandu, every 30 minutes: the last ends by 11:15Z');
  eq(slotsIn([[Z('2026-12-07T08:00'), Z('2026-12-07T09:00')]], { durMin: 30, stepMin: 15, alignTz: 'UTC', notBefore: Z('2026-12-07T08:20'), limit: 9 }).map(W),
    ['2026-12-07T08:30'], 'nothing before "now", and a slot must end inside the free time');
  eq(slotsIn([[0, 10 * HOUR]], { durMin: 15, stepMin: 15, alignTz: 'UTC', notBefore: 0, limit: 3 }).length, 3, 'the limit holds');
}

H('busy time: what the file knows');
{
  const d = docWith([
    ev({ id: 'mine', start: '2026-12-07T09:00' }),
    ev({ id: 'bob-declined', start: '2026-12-07T10:00', stamp: '2026-11-01T09:00:00Z', organizer: { addr: 'Bob@Example.com', name: 'Bob' },
         attendees: [{ addr: 'me@example.com', name: '', status: 'declined' }] }),
    ev({ id: 'bob-series', start: '2026-12-01T14:00', rrule: 'FREQ=DAILY;COUNT=10', exdates: ['2026-12-08T14:00'], tz: 'Asia/Kolkata',
         organizer: { addr: 'bob@example.com', name: 'Bob' }, stamp: '2026-11-30T10:00:00Z' }),
    ev({ id: 'ann-declined', start: '2026-12-07T13:00', attendees: [{ addr: 'ann@example.com', name: '', status: 'declined' }] }),
    ev({ id: 'free', start: '2026-12-07T15:00', x: [['TRANSP', 'TRANSPARENT']] }),
    ev({ id: 'holiday', start: '2026-12-07', allDay: true, tz: '', dur: 'P1D' }),
    ev({ id: 'busy-day', start: '2026-12-09', allDay: true, tz: '', dur: 'P1D', x: [['TRANSP', 'OPAQUE']] }),
    ev({ id: 'gone', start: '2026-12-07T16:00', status: 'cancelled' }),
    ev({ id: 'self', start: '2026-12-07T11:00', attendees: [{ addr: 'bob@example.com', name: '', status: 'accepted' }] }),
  ]);
  const b = gatherBusy(d, ['bob@example.com', 'ann@example.com', 'cy@example.com'], Z('2026-12-07'), Z('2026-12-10'), 'Europe/Berlin', { id: 'self' });
  eq(WW(b.owner.filter(([a]) => a < Z('2026-12-08'))), [['2026-12-07T08:00', '2026-12-07T09:30'], ['2026-12-07T12:00', '2026-12-07T13:00']],
    'the owner on Monday: their 09:00 Berlin and the 14:00 Kolkata series (08:30Z) joined, and the 13:00 Ann declined; not what they declined, not transparent, cancelled, all-day or the event being scheduled');
  eq(WW(b.people.get('bob@example.com')!.filter(([a]) => a < Z('2026-12-08'))),
    [['2026-12-07T08:30', '2026-12-07T10:00']], 'Bob on Monday: his series (08:30Z) and the 10:00 Berlin he organised, joined; the event being scheduled is not counted');
  eq(WW(b.people.get('bob@example.com')!.filter(([a]) => a >= Z('2026-12-08'))), [['2026-12-09T08:30', '2026-12-09T09:30']], 'the excluded date of his series is free (the 8th); the 9th is not');
  ok(b.owner.some(([a, e]) => a === Z('2026-12-08T23:00') && e === Z('2026-12-09T23:00')), 'an all-day event marked OPAQUE blocks its whole day');
  eq(b.people.get('ann@example.com'), [], 'Ann declined the one event naming her: nothing known busy');
  eq([b.known.get('bob@example.com'), b.known.get('ann@example.com'), b.known.get('cy@example.com')], [2, 0, 0], 'how much the file knows about each (partial knowledge)');
  eq([blocksTime(ev({ id: 'a', start: '2026-12-07T09:00' })), blocksTime(ev({ id: 'b', start: '2026-12-07T09:00', x: [['TRANSP;X=1', ' transparent ']] }))], [true, false], 'TRANSP read whatever its parameters and case');
  eq(personZone(d, 'BOB@example.com', { id: 'self' }), 'Asia/Kolkata', 'Bob\'s zone: from the latest event he organised');
  eq(personZone(d, 'ann@example.com'), '', 'unknown when the file does not say');
  const hostile = docWith([ev({ id: 'z', start: '2026-12-01T10:00', tz: 'Mars/Base"><img src=x>', organizer: { addr: 'eve@example.com', name: '' } })]);
  eq(personZone(hostile, 'eve@example.com'), '', 'a zone this engine does not know (any TZID text an invitation carries) is not a person\'s zone');
}

H('a series across a clock change');
{
  const d = docWith([ev({ id: 'weekly', start: '2026-03-23T10:00', rrule: 'FREQ=WEEKLY;COUNT=3' })]);
  eq(WW(gatherBusy(d, [], Z('2026-03-20'), Z('2026-04-10'), 'UTC').owner),
    [['2026-03-23T09:00', '2026-03-23T10:00'], ['2026-03-30T08:00', '2026-03-30T09:00'], ['2026-04-06T08:00', '2026-04-06T09:00']],
    'a weekly 10:00 Berlin is 09:00Z before the change and 08:00Z after');
}

H('find a time');
{
  const d = docWith([
    ev({ id: 'mine', start: '2026-12-07T09:00' }),
    ev({ id: 'bob', start: '2026-12-07T14:30', tz: 'Asia/Kolkata', organizer: { addr: 'bob@example.com', name: 'Bob' },
         attendees: [{ addr: 'me@example.com', name: '', status: 'declined' }] }),
    ev({ id: 'self', start: '2026-12-07T11:00', attendees: [{ addr: 'bob@example.com', name: '', status: 'needs-action' }] }),
  ], { workHours: defaultHours('Europe/Berlin') });
  const base = { doc: d, people: ['bob@example.com', 'me@example.com'], from: Z('2026-12-07T07:00'), days: 7, durMin: 60, stepMin: 30, viewerTz: 'Europe/Berlin', exclude: { id: 'self' } };
  const r = findTimes(base);
  eq(W(r.slots[0][0]), '2026-12-07T10:00', 'the first slot avoids the owner (09:00 Berlin) and Bob (14:30 Kolkata = 10:00 Berlin): 11:00 Berlin');
  eq(r.people.map((p) => [p.addr, p.zone, p.known]), [['bob@example.com', 'Asia/Kolkata', 1]], 'the owner is not an attendee to look up; Bob is, in Kolkata, partly known');
  ok(r.hoursSet && r.slots.every(([s, e]) => e - s === HOUR), 'working hours were the file\'s, and every slot lasts the duration');
  const theirs = findTimes({ ...base, theirHours: true, limit: 4 });
  eq(theirs.slots.map(([s]) => W(s)), ['2026-12-07T10:00', '2026-12-07T10:30', '2026-12-08T08:00', '2026-12-08T08:30'],
    'within Bob\'s working hours too: Monday ends at 12:30 Berlin (17:00 Kolkata)');
  const none = findTimes({ ...base, doc: docWith([]), people: [], from: Z('2026-12-07T15:30'), limit: 1 });
  ok(!none.hoursSet && W(none.slots[0][0]) === '2026-12-08T08:00', 'no working hours in the file: Monday to Friday 09:00 to 17:00 is assumed (an hour at 16:30 does not fit; Tuesday 09:00)');
}

H('the format: workHours is additive');
{
  const d = emptyDoc();
  const plain = parseDoc(JSON.stringify(d));
  ok(plain.ok && plain.doc.workHours === undefined && plain.repaired.length === 0, 'a file without working hours reads as before, nothing reported');
  const good = { ...d, workHours: { tz: 'Asia/Kathmandu', days: { mon: [['09:00', '12:00'], ['13:00', '17:30']], sat: [] }, note: 'kept', future: { a: 1 } } };
  const r1 = parseDoc(JSON.stringify(good));
  ok(r1.ok && r1.repaired.length === 0, 'valid working hours: nothing to repair');
  if (r1.ok) eq(r1.doc.workHours, good.workHours, 'and read back exactly, unknown keys included');
  const bad = { ...d, workHours: { tz: 'Mars/Olympus', days: { tue: [['17:00', '09:00'], ['09:00', '12:00'], ['11:00', '13:00'], 'x'], wed: [['13:00', '14:00'], ['08:00', '09:00']], fri: 'all', blursday: [1] } } };
  const r2 = parseDoc(JSON.stringify(bad));
  const r2b = parseDoc(JSON.stringify(bad));
  ok(r2.ok && r2b.ok && J(r2.doc.workHours) === J(r2b.doc.workHours) && J(r2.repaired) === J(r2b.repaired), 'repair is deterministic');
  if (r2.ok) {
    eq(r2.doc.workHours, { tz: '', days: { blursday: [1], tue: [['09:00', '13:00']], wed: [['08:00', '09:00'], ['13:00', '14:00']], fri: [] } },
      'an unknown zone reads as the viewer\'s; bad ranges dropped, the rest sorted and joined; an unknown day key kept');
    ok(r2.repaired.some((s) => s.includes('time zone')) && r2.repaired.some((s) => s.includes('days.tue: dropped 2'))
      && r2.repaired.some((s) => s.includes('days.wed: ranges sorted')) && r2.repaired.some((s) => s.includes('days.fri')), `every repair reported (${J(r2.repaired)})`);
  }
  const r3 = parseDoc(JSON.stringify({ ...d, workHours: 'nine to five' }));
  ok(r3.ok && r3.doc.workHours === undefined && r3.repaired.includes('workHours: dropped, not an object'), 'something that is not an object is dropped and reported');
  const text = JSON.stringify({ ...d, workHours: { tz: 'UTC', days: { mon: [['09:00', '17:00']], PROTO: { polluted: true } }, PROTO: { polluted: true } } }).replaceAll('"PROTO"', '"__proto__"');
  const r4 = parseDoc(text);
  ok(r4.ok && !('polluted' in ({} as Record<string, unknown>)) && Object.getPrototypeOf(r4.doc.workHours) === Object.prototype
    && Object.getPrototypeOf(r4.doc.workHours!.days) === Object.prototype && r4.repaired.some((s) => s.includes('__proto__')), 'a __proto__ key inside it sets nothing, and is reported');
}

const elapsed = Date.now() - T0;
ok(elapsed < 5000, `the whole rig ran in ${elapsed}ms (budget 5000)`);
console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
