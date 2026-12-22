#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail calendar layout rig.  node scripts/test-mail-callayout.ts
//
// What this pins, and why each fails silently without it:
//
//   1. THE MACHINE'S ZONE NEVER LEAKS. Every row passes its zone. Run this
//      under TZ=Pacific/Auckland and TZ=America/Los_Angeles: the output is
//      the same, because nothing in the layout reads the local clock. A grid
//      built on Date's local methods passes on the author's machine and puts
//      every event on the wrong day for a reader twelve zones away.
//
//   2. A DAY IS NOT ALWAYS 24 HOURS. The week grid positions by instant and
//      labels by wall time. On the day the clocks change, 10:00 must still
//      sit on the 10:00 row, the skipped hour must be a hole and the repeated
//      hour a second row; a grid that assumes 24 rows draws the whole day an
//      hour off and nobody notices until the meeting.
//
//   3. OVERLAPS AND BARS. Side-by-side columns and bars that continue across
//      week rows are pure arithmetic here, so they can be wrong in exactly
//      one case that no screenshot happens to show.
//
//   5. A SEARCH FINDS EVERY DATE OF A SERIES, AND NOTHING ELSE. The search
//      field lists occurrences, so a weekly event that matches is every week
//      in the window, an override is searched by its own words, an event
//      repeating forever stops at the window and the hit limit, and a hidden
//      calendar is still searched.
//
//   4. AN EDIT LANDS WHERE IT WAS AIMED. "This event" is an override or an
//      exclusion, "all events" moves the series on its wall clock, and an
//      event with attendees bumps its sequence when its time changes.
//
//   5. THE KEYBOARD'S DAY CURSOR (cal-a11y.ts). Where each key takes it, when
//      a step leaves the drawn period, and what a day cell is called; the
//      browser half is in test-mail-a11y-browser.mjs.

import assert from 'node:assert';
import {
  DAY_MS, HOUR_MS, addMonths, axisIndex, civilFromDay, dayFromCivil, dayOfInstant, dayOfWall, daySlots, dayStart, daysInMonth, dowOf,
  instantOfRow, layoutColumns, monthGrid, placeWeekRow, rowOfInstant, wallFromMinutes, wallMinutes, weekAxis, weekStartOf, ymd,
  type RowItem,
} from '../mail/src/callayout.ts';
import {
  applyToAll, applyToOne, buildRule, deleteOne, fmtDuration, nthWeekday, patchOf, readRule, shiftRule, shiftWall, type Repeat,
} from '../mail/src/cal-edit.ts';
import { expand, instantToWall, zonedToInstant, type CalEvent } from '../mail/src/ical.ts';
import { starterEvents } from '../mail/src/calstarter.ts';
import { countByDay, cursorStep, dayInView, dayLabel } from '../mail/src/cal-a11y.ts';
import { eventMatches, firstUpcoming, fold, searchEvents, terms } from '../mail/src/calsearch.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
const J = (v: unknown) => JSON.stringify(v);
const eq = (got: unknown, want: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(got, want); } catch { same = false; }
  ok(same, same ? m : `${m}\n          got  ${J(got)}\n          want ${J(want)}`);
};
const U = (s: string) => Date.parse(s + (s.length === 10 ? 'T00:00:00Z' : ':00Z'));
const D = (s: string) => dayOfWall(s);
const T0 = Date.now();

H('civil dates — no Date local method anywhere');
{
  eq([dayFromCivil(1970, 1, 1), dayFromCivil(2000, 3, 1), dayFromCivil(2026, 12, 3)], [0, 11017, U('2026-12-03') / DAY_MS], 'day numbers count from 1970-01-01');
  let round = true;
  for (let n = -800000; n <= 800000; n += 997) { const [y, m, d] = civilFromDay(n); if (dayFromCivil(y, m, d) !== n) round = false; }
  ok(round, 'day number → date → day number is the identity across ±2000 years');
  eq([ymd(D('2024-02-29')), ymd(D('2024-02-29') + 1), ymd(D('1999-12-31') + 1)], ['2024-02-29', '2024-03-01', '2000-01-01'], 'leap day and year end');
  eq([dowOf(D('1970-01-01')), dowOf(D('2026-12-03')), dowOf(D('2026-03-29'))], [4, 4, 0], 'weekdays: 1970-01-01 and 2026-12-03 are Thursdays, 2026-03-29 a Sunday');
  eq([daysInMonth(2024, 2), daysInMonth(2026, 2), daysInMonth(1900, 2), daysInMonth(2026, 12)], [29, 28, 28, 31], 'month lengths');
  eq([wallMinutes('2026-12-03T10:30') - wallMinutes('2026-12-03'), wallFromMinutes(wallMinutes('2026-12-31T23:45') + 30), wallFromMinutes(wallMinutes('2026-03-05'), true)],
     [630, '2027-01-01T00:15', '2026-03-05'], 'wall minutes and back');
  ok(Number.isNaN(wallMinutes('yesterday')) && Number.isNaN(dayOfWall('')), 'something that is not a wall time is NaN, not a date');
  eq([ymd(addMonths(D('2026-01-31'), 1)), ymd(addMonths(D('2026-03-31'), -1)), ymd(addMonths(D('2026-12-15'), 1)), ymd(addMonths(D('2024-02-29'), 12))],
     ['2026-02-28', '2026-02-28', '2027-01-15', '2025-02-28'], 'a month on keeps the day, clamped to the month');
}

H('a day, in a zone that is not the machine\'s');
{
  // 2026-12-03T10:30Z is still the 3rd in Berlin and Los Angeles, already the 4th in Auckland
  const t = U('2026-12-03T10:30');
  eq([ymd(dayOfInstant(t, 'Europe/Berlin')), ymd(dayOfInstant(t, 'Pacific/Auckland')), ymd(dayOfInstant(t, 'America/Los_Angeles'))],
     ['2026-12-03', '2026-12-03', '2026-12-03'], 'one instant, read in three zones at 10:30Z');
  const late = U('2026-12-03T23:30');
  eq([ymd(dayOfInstant(late, 'Europe/Berlin')), ymd(dayOfInstant(late, 'Pacific/Auckland')), ymd(dayOfInstant(late, 'America/Los_Angeles'))],
     ['2026-12-04', '2026-12-04', '2026-12-03'], 'and at 23:30Z it is three different days');
  eq([dayStart(D('2026-12-03'), 'Europe/Berlin'), dayStart(D('2026-07-03'), 'Europe/Berlin'), dayStart(D('2026-12-03'), 'Asia/Tokyo'), dayStart(D('2026-12-03'), 'UTC')],
     [U('2026-12-02T23:00'), U('2026-07-02T22:00'), U('2026-12-02T15:00'), U('2026-12-03T00:00')], 'midnight in a zone is the right instant, winter and summer');
  // Cairo 2026-04-24: the clocks go from 00:00 to 01:00, so the day has no midnight
  const cairo = dayStart(D('2026-04-24'), 'Africa/Cairo');
  eq([instantToWall(cairo, 'Africa/Cairo'), (dayStart(D('2026-04-25'), 'Africa/Cairo') - cairo) / HOUR_MS], ['2026-04-24T01:00', 23],
     'a day whose midnight the clocks skip starts at its first real instant, and is 23 hours');
}

H('month grid — six weeks, any week start');
{
  const g = (y: number, m: number, ws: number) => { const x = monthGrid(y, m, ws); return [ymd(x.days[0]), ymd(x.days[41]), x.days.length]; };
  eq(g(2026, 12, 1), ['2026-11-30', '2027-01-10', 42], 'December 2026 from Monday');
  eq(g(2026, 12, 0), ['2026-11-29', '2027-01-09', 42], 'December 2026 from Sunday');
  eq(g(2026, 12, 6), ['2026-11-28', '2027-01-08', 42], 'December 2026 from Saturday');
  eq(g(2026, 2, 0), ['2026-02-01', '2026-03-14', 42], 'February 2026 from Sunday: the 1st IS a Sunday, so no leading days');
  eq(g(2026, 2, 1), ['2026-01-26', '2026-03-08', 42], 'February 2026 from Monday');
  eq(g(2027, 2, 1), ['2027-02-01', '2027-03-14', 42], 'February 2027 from Monday: exactly four weeks, still six rows');
  eq(g(2024, 2, 1), ['2024-01-29', '2024-03-10', 42], 'a leap February');
  eq(g(2026, 8, 1), ['2026-07-27', '2026-09-06', 42], 'August 2026 from Monday: a month that needs all six rows');
  let all = true;
  for (let y = 2020; y <= 2032; y++) for (let m = 1; m <= 12; m++) for (let ws = 0; ws < 7; ws++) {
    const x = monthGrid(y, m, ws);
    const first = dayFromCivil(y, m, 1), last = first + daysInMonth(y, m) - 1;
    if (dowOf(x.start) !== ws || x.start > first || x.start + 41 < last || first - x.start > 6) all = false;
    for (let i = 1; i < 42; i++) if (x.days[i] !== x.days[i - 1] + 1) all = false;
  }
  ok(all, '13 years × 12 months × 7 week starts: the grid starts on the week start, within 6 days before the 1st, and holds the whole month');
  eq([ymd(weekStartOf(D('2026-12-03'), 1)), ymd(weekStartOf(D('2026-12-03'), 0)), ymd(weekStartOf(D('2026-11-30'), 1)), ymd(weekStartOf(D('2026-12-03'), 4))],
     ['2026-11-30', '2026-11-29', '2026-11-30', '2026-12-03'], 'the week a day is in');
}

H('bars and chips in a row of days');
{
  const W = D('2026-11-30');                       // a Monday
  const it = (id: number, a: number, b: number, bar = true, order = id): RowItem => ({ id, startDay: W + a, endDay: W + b, bar, order });
  const by = (l: ReturnType<typeof placeWeekRow>) => Object.fromEntries(l.placed.map((p) => [p.id, [p.col0, p.col1, p.lane, p.contL, p.contR, p.hidden]]));

  const one = placeWeekRow([it(1, 1, 3)], W, 7, 9);
  eq(by(one), { 1: [1, 3, 0, false, false, false] }, 'a three-day bar inside the week: one segment, Tuesday to Thursday');
  const cross = [it(1, 5, 9)];                     // Saturday to the next Wednesday
  eq(by(placeWeekRow(cross, W, 7, 9)), { 1: [5, 6, 0, false, true, false] }, 'a bar that runs past Sunday is cut there, and marked as continuing');
  eq(by(placeWeekRow(cross, W + 7, 7, 9)), { 1: [0, 2, 0, true, false, false] }, 'and picks up on Monday of the next row, marked as continued');
  const long = [it(1, -10, 30)];
  eq([by(placeWeekRow(long, W, 7, 9)), by(placeWeekRow(long, W + 28, 7, 9))], [{ 1: [0, 6, 0, true, true, false] }, { 1: [0, 2, 0, true, false, false] }],
     'a bar longer than the whole grid fills each row and ends on its last day');
  eq(placeWeekRow([it(1, 7, 8), it(2, -3, -1)], W, 7, 9).placed, [], 'items outside the row are not placed');
  eq(placeWeekRow([it(1, 3, 1)], W, 7, 9).placed, [], 'an item that ends before it starts is not placed');

  const lanes = placeWeekRow([it(1, 0, 2), it(2, 2, 4), it(3, 3, 5), it(4, 0, 0, false), it(5, 5, 5, false)], W, 7, 9);
  eq(by(lanes), { 1: [0, 2, 0, false, false, false], 2: [2, 4, 1, false, false, false], 3: [3, 5, 0, false, false, false], 4: [0, 0, 1, false, false, false], 5: [5, 5, 1, false, false, false] },
     'bars take the first free lane and keep it across their days; chips fill in under them');
  eq(by(placeWeekRow([it(1, 2, 2, false, 5), it(2, 2, 2, false, 1), it(3, 1, 4)], W, 7, 9)), { 3: [1, 4, 0, false, false, false], 2: [2, 2, 1, false, false, false], 1: [2, 2, 2, false, false, false] },
     'a bar goes above chips whatever the input order; chips keep their time order');
  eq(by(placeWeekRow([it(1, 0, 1), it(2, 0, 3)], W, 7, 9)), { 2: [0, 3, 0, false, false, false], 1: [0, 1, 1, false, false, false] }, 'of two bars starting together the longer goes on top');

  // cap: Tuesday holds five things and three lanes are shown
  const busy = [it(1, 0, 4), it(2, 1, 1, false), it(3, 1, 1, false), it(4, 1, 1, false), it(5, 1, 1, false), it(6, 3, 3, false)];
  const capped = placeWeekRow(busy, W, 7, 3);
  eq(capped.more, [0, 3, 0, 0, 0, 0, 0], 'a day over the cap gives up its last lane for "+N more", and N counts what that lane held');
  eq(capped.placed.filter((p) => !p.hidden).map((p) => p.id), [1, 2, 6], 'the rest of the row is untouched');
  ok(capped.placed.filter((p) => !p.hidden && p.col0 <= 1 && p.col1 >= 1).every((p) => p.lane < 2), 'nothing visible sits where "+N more" goes');
  const barOver = placeWeekRow([it(1, 0, 6), it(2, 0, 6), it(3, 0, 6), it(4, 2, 2, false)], W, 7, 3);
  eq([barOver.more, barOver.placed.filter((p) => p.hidden).map((p) => p.id)], [[1, 1, 2, 1, 1, 1, 1], [3, 4]],
     'a bar pushed out by one crowded day is counted on EVERY day it covers, never drawn half');
  eq(placeWeekRow(busy, W, 7, 5).more, [0, 0, 0, 0, 0, 0, 0], 'at the cap exactly, nothing is hidden');
  const flood = Array.from({ length: 3000 }, (_, i) => it(i, 2, 2, false));
  const t = performance.now();
  const fl = placeWeekRow(flood, W, 7, 4);
  ok(fl.more[2] === 2997 && fl.placed.filter((p) => !p.hidden).length === 3 && performance.now() - t < 500, `3,000 events on one day: three shown, "+2997 more", in ${(performance.now() - t).toFixed(0)}ms`);
  eq(by(placeWeekRow([it(1, 0, 2)], W, 3, 9)), { 1: [0, 2, 0, false, false, false] }, 'a three-day row (the narrow week) works the same');
  eq(by(placeWeekRow([it(1, 0, 5)], W + 1, 3, 9)), { 1: [0, 2, 0, true, true, false] }, 'and cuts a bar at both of its edges');
}

H('overlap columns');
{
  const cols = (spans: Array<[number, number]>, min = 0) => layoutColumns(spans.map(([start, end]) => ({ start, end })), min).map((s) => [s.col, s.cols, s.span]);
  eq(cols([]), [], 'no events');
  eq(cols([[9, 10]]), [[0, 1, 1]], 'one event takes the whole width');
  eq(cols([[9, 10], [10, 11]]), [[0, 1, 1], [0, 1, 1]], 'events that touch do not overlap');
  eq(cols([[9, 11], [10, 12]]), [[0, 2, 1], [1, 2, 1]], 'two that overlap sit side by side');
  eq(cols([[9, 10], [9, 10], [9, 10]]), [[0, 3, 1], [1, 3, 1], [2, 3, 1]], 'identical events each get a column, in input order');
  eq(cols([[9, 17], [10, 11], [12, 13]]), [[0, 2, 1], [1, 2, 1], [1, 2, 1]], 'nested: the short ones share the second column');
  eq(cols([[9, 11], [10, 12], [11, 13]]), [[0, 2, 1], [1, 2, 1], [0, 2, 1]], 'chained: A overlaps B, B overlaps C, A and C reuse a column');
  eq(cols([[9, 12], [9, 10], [9, 10], [11, 12]]), [[0, 3, 1], [1, 3, 1], [2, 3, 1], [1, 3, 2]], 'an event with free room to its right widens across it');
  eq(cols([[11, 12], [9, 10], [9, 10]]), [[0, 1, 1], [0, 2, 1], [1, 2, 1]], 'a later, separate event starts a new group at full width (and input order does not matter)');
  eq(cols([[9, 9], [9, 9]]), [[0, 2, 1], [1, 2, 1]], 'zero-length events at one instant still sit side by side');
  eq(cols([[540, 540], [540, 600]]), [[1, 2, 1], [0, 2, 1]], 'a zero-length event beside one that starts with it: the longer one takes the first column');
  eq(cols([[9 * 60, 9 * 60], [9 * 60 + 20, 10 * 60]], 30), [[0, 2, 1], [1, 2, 1]], 'with a minimum drawn length, an event 20 minutes after a zero-length one is beside it, not on it');
  eq(cols([[9 * 60, 9 * 60], [9 * 60 + 30, 10 * 60]], 30), [[0, 1, 1], [0, 1, 1]], 'and one 30 minutes after is under it');
  const many = Array.from({ length: 400 }, (_, i): [number, number] => [i % 7, (i % 7) + 2]);
  const t = performance.now();
  const lay = layoutColumns(many.map(([start, end]) => ({ start, end })));
  let clash = 0;
  for (let i = 0; i < many.length; i++) for (let j = i + 1; j < many.length; j++) {
    if (lay[i].col === lay[j].col && many[i][0] < many[j][1] && many[j][0] < many[i][1]) clash++;
  }
  ok(clash === 0 && performance.now() - t < 1000, `400 events in a tangle: no two overlapping events share a column (${clash} clashes)`);
}

H('the hours of a day — 23, 24 and 25');
{
  const keys = (d: string, tz: string) => daySlots(D(d), tz).slots.map((s) => s.key);
  const std = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, '0')}#0`);
  eq(keys('2026-12-03', 'Europe/Berlin'), std, 'an ordinary day: 24 slots, 00 to 23');
  const spring = daySlots(D('2026-03-29'), 'Europe/Berlin');
  eq([spring.slots.length, (spring.end - spring.start) / HOUR_MS, spring.slots.map((s) => s.key).includes('02#0')], [23, 23, false],
     'Berlin, 29 March 2026: 23 hours, and no 02:00 slot');
  eq(spring.slots.slice(0, 4).map((s) => instantToWall(s.instant, 'Europe/Berlin').slice(11)), ['00:00', '01:00', '03:00', '04:00'], 'its slots are labelled by the wall: 01:00 is followed by 03:00');
  const autumn = daySlots(D('2026-10-25'), 'Europe/Berlin');
  eq([autumn.slots.length, (autumn.end - autumn.start) / HOUR_MS], [25, 25], 'Berlin, 25 October 2026: 25 hours');
  eq(autumn.slots.slice(1, 5).map((s) => s.key), ['01#0', '02#0', '02#1', '03#0'], 'the repeated hour is a second 02 slot');
  eq(autumn.slots[3].instant - autumn.slots[2].instant, HOUR_MS, 'one real hour after the first');
  eq(keys('2026-11-01', 'America/New_York').slice(0, 4), ['00#0', '01#0', '01#1', '02#0'], 'New York repeats 01:00, on 1 November 2026');
  eq(keys('2026-03-08', 'America/Los_Angeles').slice(0, 4), ['00#0', '01#0', '03#0', '04#0'], 'Los Angeles skips 02:00, on 8 March 2026');
  eq(keys('2026-09-27', 'Pacific/Auckland').slice(0, 4), ['00#0', '01#0', '03#0', '04#0'], 'Auckland skips 02:00 in its spring, on 27 September 2026');
  eq(keys('2026-03-29', 'Asia/Tokyo'), std, 'Tokyo never changes: 24 slots on the day Berlin has 23');
  eq(keys('2026-04-24', 'Africa/Cairo')[0], '01#0', 'Cairo, 24 April 2026: the day begins at 01:00');

  // a week with the 23-hour Sunday: Monday 23 March to Sunday 29 March
  const week = Array.from({ length: 7 }, (_, i) => daySlots(D('2026-03-23') + i, 'Europe/Berlin'));
  const axis = weekAxis(week), idx = axisIndex(axis);
  eq(axis, std, 'the spring week has the ordinary 24 rows: the other six days have a 02:00');
  const sun = week[6], mon = week[0];
  const at = (ds: typeof sun, wall: string) => rowOfInstant(ds, idx, zonedToInstant(wall, 'Europe/Berlin'));
  eq([at(mon, '2026-03-23T10:00'), at(sun, '2026-03-29T10:00'), at(sun, '2026-03-29T01:30'), at(sun, '2026-03-29T03:00'), at(sun, '2026-03-29T23:45')], [10, 10, 1.5, 3, 23.75],
     '10:00 sits on row 10 on the short day too; 03:00 sits on row 3, leaving row 2 a hole');
  eq([at(sun, '2026-03-29T00:00'), rowOfInstant(sun, idx, sun.end), rowOfInstant(sun, idx, sun.end + 5 * HOUR_MS), rowOfInstant(sun, idx, sun.start - 1)], [0, 24, 24, 0],
     'the day runs from row 0 to row 24, and instants outside it are clamped to its edges');
  const back = (row: number) => instantToWall(instantOfRow(sun, axis, row), 'Europe/Berlin').slice(11);
  eq([back(1.5), back(3.25), back(10), back(2), back(2.5), back(24)], ['01:30', '03:15', '10:00', '03:00', '03:00', '00:00'],
     'a row gives back its wall time; a point in the hole is the first instant after it');
  let inverse = true;
  for (let r = 0; r <= 24; r += 0.25) { if (r >= 2 && r < 3) continue; if (Math.abs(rowOfInstant(sun, idx, instantOfRow(sun, axis, r)) - r) > 1e-9) inverse = false; }
  ok(inverse, 'row → instant → row is the identity on every quarter hour of the short day');

  // the week with the 25-hour Sunday: Monday 19 October to Sunday 25 October
  const fall = Array.from({ length: 7 }, (_, i) => daySlots(D('2026-10-19') + i, 'Europe/Berlin'));
  const fAxis = weekAxis(fall), fIdx = axisIndex(fAxis);
  eq([fAxis.length, fAxis.slice(1, 5)], [25, ['01#0', '02#0', '02#1', '03#0']], 'the autumn week gains a row for the second 02:00');
  const fSun = fall[6], fMon = fall[0];
  const fAt = (ds: typeof fSun, wall: string) => rowOfInstant(ds, fIdx, zonedToInstant(wall, 'Europe/Berlin'));
  eq([fAt(fMon, '2026-10-19T02:30'), fAt(fMon, '2026-10-19T03:00'), fAt(fMon, '2026-10-19T10:00'), fAt(fSun, '2026-10-25T10:00')], [2.5, 4, 11, 11],
     '10:00 is on the same row every day of that week; on a 24-hour day the extra row is a hole');
  // 02:30 the first time round (CEST, 00:30Z) and the second (CET, 01:30Z)
  eq([rowOfInstant(fSun, fIdx, U('2026-10-25T00:30')), rowOfInstant(fSun, fIdx, U('2026-10-25T01:30'))], [2.5, 3.5], 'the two 02:30s of the long day are an hour apart on the grid: positioned by instant');
  eq([instantOfRow(fSun, fAxis, 2.5), instantOfRow(fSun, fAxis, 3.5), instantOfRow(fMon, fAxis, 3.5)], [U('2026-10-25T00:30'), U('2026-10-25T01:30'), zonedToInstant('2026-10-19T03:00', 'Europe/Berlin')],
     'and each row gives back its own instant (a 24-hour day has none on the extra row: the next one)');
  eq(weekAxis([fSun]).length, 25, 'a one-day view of the long day has 25 rows');
  eq(weekAxis([sun]).length, 23, 'and of the short day, 23');

  // an event across the change keeps its real length
  const ev: CalEvent = { id: 'e', uid: 'u', title: 'Night shift', start: '2026-03-28T22:00', tz: 'Europe/Berlin', dur: 'PT8H', allDay: false, seq: 0 };
  const occ = expand(ev, sun.start - DAY_MS, sun.end, 'Asia/Tokyo')[0];
  eq([(occ.end - occ.start) / HOUR_MS, rowOfInstant(sun, idx, occ.end)], [7, 6], 'a 22:00–06:00 event over the skipped hour is 7 real hours and still ends on the 06:00 row');
}

H('an event held in another zone, drawn in the viewer\'s');
{
  const ev: CalEvent = { id: 'e', uid: 'u', title: 'Review', start: '2026-12-03T10:00', tz: 'Europe/Berlin', dur: 'PT1H', allDay: false, seq: 0 };
  for (const viewer of ['Asia/Tokyo', 'America/Los_Angeles', 'Pacific/Auckland', 'Europe/Berlin']) {
    const day = dayOfInstant(zonedToInstant(ev.start, ev.tz), viewer);
    const ds = daySlots(day, viewer);
    const occ = expand(ev, ds.start, ds.end, viewer)[0];
    const idx = axisIndex(weekAxis([ds]));
    const want = { 'Asia/Tokyo': ['2026-12-03', 18], 'America/Los_Angeles': ['2026-12-03', 1], 'Pacific/Auckland': ['2026-12-03', 22], 'Europe/Berlin': ['2026-12-03', 10] }[viewer];
    eq([ymd(day), rowOfInstant(ds, idx, occ.start)], want, `10:00 Berlin is drawn at ${String(want![1]).padStart(2, '0')}:00 for a viewer in ${viewer}`);
  }
  const weekly: CalEvent = { ...ev, start: '2026-03-19T10:00', rrule: 'FREQ=WEEKLY;COUNT=3' };
  const rows = expand(weekly, U('2026-03-01'), U('2026-05-01'), 'Asia/Tokyo').map((o) => {
    const ds = daySlots(dayOfInstant(o.start, 'Asia/Tokyo'), 'Asia/Tokyo');
    return rowOfInstant(ds, axisIndex(weekAxis([ds])), o.start);
  });
  eq(rows, [18, 18, 17], 'Thursdays 10:00 Berlin, seen from Tokyo: 18:00, 18:00, then 17:00 once Berlin has changed its clocks (the event kept ITS clock)');
}

H('repeat presets and their rules');
{
  const TH = D('2026-12-03');                       // the first Thursday of December 2026
  const never = { kind: 'never' } as const;
  const r = (kind: Repeat['kind'], end: Repeat['end'] = never, custom = ''): Repeat => ({ kind, end, custom });
  eq([buildRule(r('none'), TH), buildRule(r('daily'), TH), buildRule(r('weekly'), TH), buildRule(r('weekdays'), TH), buildRule(r('monthly'), TH), buildRule(r('monthly-nth'), TH), buildRule(r('yearly'), TH)],
     ['', 'FREQ=DAILY', 'FREQ=WEEKLY', 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'FREQ=MONTHLY', 'FREQ=MONTHLY;BYDAY=1TH', 'FREQ=YEARLY'], 'each preset writes its rule');
  eq([buildRule(r('weekly', { kind: 'until', date: '2027-03-01' }), TH), buildRule(r('daily', { kind: 'count', n: 5 }), TH), buildRule(r('custom', never, ' rrule:FREQ=WEEKLY;INTERVAL=2 '), TH)],
     ['FREQ=WEEKLY;UNTIL=20270301', 'FREQ=DAILY;COUNT=5', 'FREQ=WEEKLY;INTERVAL=2'], 'ends on a date, ends after N, and a custom rule as typed');
  eq([nthWeekday(D('2026-12-03')), nthWeekday(D('2026-12-10')), nthWeekday(D('2026-12-24')), nthWeekday(D('2026-12-31')), nthWeekday(D('2026-12-28'))], ['1TH', '2TH', '4TH', '-1TH', '4MO'],
     'the nth weekday of a date; a fifth one is "the last"');
  for (const kind of ['daily', 'weekly', 'weekdays', 'monthly', 'monthly-nth', 'yearly'] as const) {
    for (const end of [never, { kind: 'until', date: '2027-06-30' }, { kind: 'count', n: 12 }] as const) {
      const back = readRule(buildRule(r(kind, end), TH), TH);
      eq([back.kind, back.end], [kind, end], `${kind}, ${end.kind}: the rule reads back as the same choice`);
    }
  }
  eq([readRule('FREQ=WEEKLY;BYDAY=TH', TH).kind, readRule('FREQ=WEEKLY;BYDAY=FR', TH).kind, readRule('FREQ=WEEKLY;INTERVAL=1;WKST=MO', TH).kind, readRule('FREQ=MONTHLY;BYMONTHDAY=3', TH).kind,
      readRule('FREQ=MONTHLY;BYMONTHDAY=4', TH).kind, readRule('FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=3', TH).kind, readRule('FREQ=WEEKLY;BYDAY=FR,MO,WE,TU,TH', TH).kind],
     ['weekly', 'custom', 'weekly', 'monthly', 'custom', 'yearly', 'weekdays'], 'what other calendars write for the same thing reads as the preset; anything that says more is custom');
  eq([readRule('FREQ=WEEKLY;INTERVAL=2', TH), readRule('FREQ=DAILY;COUNT=3;UNTIL=20270101', TH).kind, readRule('nonsense', TH).kind, readRule('FREQ=DAILY;UNTIL=20270101T120000Z', TH).end, readRule(undefined, TH).kind],
     [{ kind: 'custom', end: never, custom: 'FREQ=WEEKLY;INTERVAL=2' }, 'custom', 'custom', { kind: 'until', date: '2027-01-01' }, 'none'], 'a custom rule is kept verbatim');

  eq([shiftRule('FREQ=WEEKLY;BYDAY=TH', TH, TH + 1), shiftRule('FREQ=WEEKLY;BYDAY=MO,WE,FR', TH, TH + 1), shiftRule('FREQ=WEEKLY;BYDAY=SA', TH, TH + 2), shiftRule('FREQ=WEEKLY;BYDAY=TH', TH, TH + 7)],
     ['FREQ=WEEKLY;BYDAY=FR', 'FREQ=WEEKLY;BYDAY=TU,TH,SA', 'FREQ=WEEKLY;BYDAY=MO', 'FREQ=WEEKLY;BYDAY=TH'], 'a weekly series moved a day on: its weekdays move with it');
  eq([shiftRule('FREQ=MONTHLY;BYDAY=1TH', TH, TH + 8), shiftRule('FREQ=MONTHLY;BYMONTHDAY=3', TH, TH + 2), shiftRule('FREQ=MONTHLY;BYMONTHDAY=15', TH, TH + 2), shiftRule('FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=3', TH, D('2027-01-05'))],
     ['FREQ=MONTHLY;BYDAY=2FR', 'FREQ=MONTHLY;BYMONTHDAY=5', 'FREQ=MONTHLY;BYMONTHDAY=15', 'FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=5'], 'monthly and yearly parts that named the old date name the new one; parts that did not are left');
  eq([shiftRule('FREQ=DAILY;COUNT=4', TH, TH + 3), shiftRule('FREQ=WEEKLY', TH, TH + 3), shiftRule('FREQ=WEEKLY;BYDAY=TH;UNTIL=20270101', TH, TH + 1), shiftRule('', TH, TH + 1)],
     ['FREQ=DAILY;COUNT=4', 'FREQ=WEEKLY', 'FREQ=WEEKLY;BYDAY=FR;UNTIL=20270101', ''], 'a rule that names no day is untouched, and the rest of a rule survives');
  eq([fmtDuration(60, false), fmtDuration(90, false), fmtDuration(15, false), fmtDuration(0, false), fmtDuration(1500, false), fmtDuration(1440, true), fmtDuration(4320, true), fmtDuration(0, true)],
     ['PT1H', 'PT1H30M', 'PT15M', 'PT0M', 'P1DT1H', 'P1D', 'P3D', 'P1D'], 'durations');
  eq([shiftWall('2026-12-03T10:00', 90), shiftWall('2026-12-03T23:30', 60), shiftWall('2026-12-03', 1440), shiftWall('2026-12-03', -2880), shiftWall('junk', 5)],
     ['2026-12-03T11:30', '2026-12-04T00:30', '2026-12-04', '2026-12-01', 'junk'], 'a wall time moved keeps its form');
}

H('an edit lands where it was aimed');
{
  const series = (over: Partial<CalEvent> = {}): CalEvent => ({
    id: 'e', uid: 'u@x', title: 'Standup', start: '2026-12-03T10:00', tz: 'Europe/Berlin', dur: 'PT30M', allDay: false, seq: 2, rrule: 'FREQ=WEEKLY;BYDAY=TH', ...over,
  });
  const occs = (ev: CalEvent) => expand(ev, U('2026-12-01'), U('2027-01-01'), 'UTC').map((o) => o.wallStart);
  const second = { key: '2026-12-10T10:00', wallStart: '2026-12-10T10:00' };

  let ev = series();
  applyToOne(ev, second, { ...patchOf(ev, second), start: '2026-12-10T14:00' });
  eq([ev.overrides, ev.start, occs(ev)], [{ '2026-12-10T10:00': { start: '2026-12-10T14:00' } }, '2026-12-03T10:00', ['2026-12-03T10:00', '2026-12-10T14:00', '2026-12-17T10:00', '2026-12-24T10:00', '2026-12-31T10:00']],
     'this event: one override, keyed by the occurrence\'s ORIGINAL start; the master and the other occurrences do not move');
  const moved = { key: '2026-12-10T10:00', wallStart: '2026-12-10T14:00' };
  applyToOne(ev, moved, { ...patchOf(ev, moved), title: 'Standup (late)', dur: 'PT1H' });
  eq(ev.overrides, { '2026-12-10T10:00': { title: 'Standup (late)', start: '2026-12-10T14:00', dur: 'PT1H' } }, 'a second edit of the same occurrence keeps the first');
  applyToOne(ev, moved, { ...patchOf(ev, moved), title: 'Standup', start: '2026-12-10T10:00', dur: 'PT30M' });
  eq(ev.overrides, undefined, 'putting it back the way the series has it removes the override altogether');
  eq(ev.seq, 2, 'no attendees: the sequence is not bumped');

  ev = series();
  deleteOne(ev, '2026-12-17T10:00');
  eq([ev.exdates, occs(ev).length, occs(ev).includes('2026-12-17T10:00')], [['2026-12-17T10:00'], 4, false], 'delete this event: an exclusion, the rest of the series stays');
  ev = series({ overrides: { '2026-12-17T10:00': { start: '2026-12-17T15:00' } } });
  deleteOne(ev, '2026-12-17T10:00');
  eq([ev.exdates, ev.overrides], [['2026-12-17T10:00'], undefined], 'deleting a moved occurrence drops its override as well');

  // all events: the edit was made on the second occurrence, moved an hour later
  ev = series({ exdates: ['2026-12-17T10:00'], overrides: { '2026-12-24T10:00': { start: '2026-12-24T16:00', title: 'Eve' } } });
  applyToAll(ev, second, { ...patchOf(ev, second), start: '2026-12-10T11:00' });
  eq([ev.start, ev.exdates, ev.overrides, ev.rrule], ['2026-12-03T11:00', ['2026-12-17T11:00'], { '2026-12-24T11:00': { start: '2026-12-24T17:00', title: 'Eve' } }, 'FREQ=WEEKLY;BYDAY=TH'],
     'all events, an hour later: the MASTER moves an hour (not to the edited occurrence\'s date), and its exclusion and override move with it');
  eq(occs(ev), ['2026-12-03T11:00', '2026-12-10T11:00', '2026-12-24T17:00', '2026-12-31T11:00'], 'the series is the same series, an hour on');
  ev = series();
  applyToAll(ev, second, { ...patchOf(ev, second), start: '2026-12-11T10:00' });
  eq([ev.start, ev.rrule, occs(ev)], ['2026-12-04T10:00', 'FREQ=WEEKLY;BYDAY=FR', ['2026-12-04T10:00', '2026-12-11T10:00', '2026-12-18T10:00', '2026-12-25T10:00']],
     'all events, a day later: Thursdays become Fridays, with no stray first Thursday');
  ev = series({ exdates: ['2026-12-17T10:00'] });
  applyToAll(ev, second, { ...patchOf(ev, second), rrule: 'FREQ=DAILY;COUNT=3', ruleTouched: true });
  eq([ev.rrule, ev.exdates, ev.start], ['FREQ=DAILY;COUNT=3', undefined, '2026-12-03T10:00'], 'a new rule drops the exclusions (they name occurrences of the old one)');
  ev = series();
  applyToAll(ev, second, { ...patchOf(ev, second), rrule: '', ruleTouched: true });
  eq([ev.rrule, ev.start], [undefined, '2026-12-10T10:00'], 'turning the repeat off leaves ONE event, on the occurrence that was edited');
  ev = series({ rrule: undefined });
  applyToAll(ev, null, { ...patchOf(ev, null), start: '2026-12-05T09:00', dur: 'PT2H', title: 'Moved', location: 'Room 1', notes: 'n' });
  eq([ev.start, ev.dur, ev.title, ev.location, ev.notes], ['2026-12-05T09:00', 'PT2H', 'Moved', 'Room 1', 'n'], 'a single event simply takes the patch');
  applyToAll(ev, null, { ...patchOf(ev, null), location: '', notes: '' });
  ok(!('location' in ev) && !('notes' in ev), 'an emptied place or note is removed, not stored as empty');
  applyToAll(ev, null, { ...patchOf(ev, null), start: '2026-12-05', dur: 'P2D', allDay: true, tz: 'Europe/Berlin' });
  eq([ev.allDay, ev.tz, ev.start, ev.dur], [true, '', '2026-12-05', 'P2D'], 'an all-day event floats: it stores no zone');

  // the sequence, when someone else's calendar depends on this
  const guests = [{ addr: 'a@example.org', name: 'A', status: 'accepted' as const }];
  ev = series({ attendees: guests });
  applyToAll(ev, second, { ...patchOf(ev, second), title: 'Renamed', notes: 'new notes' });
  eq(ev.seq, 2, 'with attendees, a new title or note does not bump the sequence');
  applyToAll(ev, second, { ...patchOf(ev, second), start: '2026-12-10T10:30' });
  eq(ev.seq, 3, 'a new time does');
  applyToAll(ev, null, { ...patchOf(ev, null), location: 'Room 9' });
  eq(ev.seq, 4, 'a new place does');
  applyToAll(ev, null, { ...patchOf(ev, null), rrule: 'FREQ=WEEKLY;BYDAY=TH;COUNT=5', ruleTouched: true });
  eq(ev.seq, 5, 'a new rule does');
  applyToOne(ev, { key: '2026-12-10T10:30', wallStart: '2026-12-10T10:30' }, { ...patchOf(ev, null), start: '2026-12-10T12:00' });
  eq(ev.seq, 6, 'moving one occurrence does');
  deleteOne(ev, '2026-12-17T10:30');
  eq(ev.seq, 7, 'and so does removing one');
  applyToAll(ev, null, { ...patchOf(ev, null) });
  eq(ev.seq, 7, 'a save that changes nothing does not');
  ev = series({ attendees: guests, seq: 0 });
  applyToAll(ev, null, { ...patchOf(ev, null), dur: 'PT45M', attendees: [] });
  eq([ev.seq, 'attendees' in ev], [0, false], 'removing the last attendee leaves nobody to tell: no bump, and no empty list stored');
}

H('the starter calendar');
{
  const now = U('2026-12-03T09:00');
  const a = starterEvents(now, 'Europe/Berlin'), b = starterEvents(now, 'Europe/Berlin');
  eq(a, b, 'the same now and zone give the same events');
  ok(a.length >= 6 && new Set(a.map((e) => e.id)).size === a.length && new Set(a.map((e) => e.uid)).size === a.length, `${a.length} events, each with its own id and uid`);
  ok(a.some((e) => e.rrule?.startsWith('FREQ=WEEKLY')) && a.some((e) => e.allDay && e.dur === 'P1D') && a.some((e) => e.allDay && e.dur === 'P3D')
     && a.some((e) => !e.allDay && e.tz && e.tz !== 'Europe/Berlin') && a.some((e) => (e.attendees?.length ?? 0) > 1) && a.some((e) => !e.allDay && e.tz === ''),
     'a weekly series, an all-day event, one over several days, one in another zone, one with attendees, one floating');
  ok(a.every((e) => /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(e.start) && (e.start.length === 10) === e.allDay), 'every start is a wall time in the form its kind needs');
  const seen = a.flatMap((e) => expand(e, now - 7 * DAY_MS, now + 14 * DAY_MS, 'Europe/Berlin'));
  ok(seen.length >= 10, `they put ${seen.length} occurrences in the three weeks around now`);
  eq(starterEvents(now, 'Asia/Tokyo').find((e) => e.title === 'Design review')?.tz, 'America/New_York', 'for a viewer already in the other zone, the other zone is a different one');
  // 23:30 in Auckland on the 3rd is still the 3rd there, though the 3rd has barely begun in UTC
  const nz = starterEvents(U('2026-12-03T10:30'), 'Pacific/Auckland');
  eq(nz.find((e) => e.title === 'Lunch with Sam')?.start, '2026-12-03T12:30', '"today" is the viewer\'s today (23:30 on the 3rd in Auckland)');
  eq(starterEvents(U('2026-12-03T11:30'), 'Pacific/Auckland').find((e) => e.title === 'Lunch with Sam')?.start, '2026-12-04T12:30', 'and an hour later it is their tomorrow');
}

H('the keyboard\'s day cursor (cal-a11y.ts)');
{
  const d = (s: string) => dayOfWall(s);
  const mon = d('2026-12-21');
  eq(cursorStep('ArrowRight', 'month', mon, mon, 7), d('2026-12-22'), '→ is the next day');
  eq(cursorStep('ArrowDown', 'month', mon, mon, 7), d('2026-12-28'), '↓ in month is a week on');
  eq(cursorStep('ArrowDown', 'week', mon, mon, 7), null, '↓ in week is not a day step: it walks the day\'s events');
  eq(cursorStep('End', 'month', d('2026-12-23'), mon, 7), d('2026-12-27'), 'End is the last day of the week');
  eq(cursorStep('End', 'week', d('2026-12-23'), d('2026-12-23'), 3), d('2026-12-25'), 'and of the drawn span when the week view shows fewer days');
  eq(cursorStep('PageDown', 'month', d('2027-01-31'), d('2027-01-25'), 7), d('2027-02-28'), 'PageDown keeps the date, or the month\'s last day when it has no such date');
  eq(cursorStep('PageUp', 'week', mon, mon, 7), d('2026-12-14'), 'PageUp in week is a week back');
  eq(cursorStep('ArrowLeft', 'agenda', mon, mon, 7), null, 'the agenda has no day cursor');
  ok(dayInView(d('2026-12-31'), 'month', mon, mon, 7) && !dayInView(d('2027-01-01'), 'month', mon, mon, 7), 'month draws its own month: the next month\'s first is a step off it');
  ok(dayInView(d('2026-12-27'), 'week', mon, mon, 7) && !dayInView(d('2026-12-28'), 'week', mon, mon, 7), 'week draws its span');
  eq(countByDay([{ startDay: mon - 2, endDay: mon }, { startDay: mon, endDay: mon }, { startDay: mon + 6, endDay: mon + 9 }], mon, 7), [2, 0, 0, 0, 0, 0, 1],
    'an event is counted on every drawn day it covers, and only those');
  eq(dayLabel('Monday 21 December', 2, true), 'Monday 21 December, today, 2 events', 'a cell\'s name: the date, today, the count');
  eq(dayLabel('Tuesday 22 December', 1, false), 'Tuesday 22 December, 1 event', 'one event');
  eq(dayLabel('Wednesday 23 December', 0, false), 'Wednesday 23 December, no events', 'none');
}

H('event search (calsearch.ts)');
{
  const ev = (o: Partial<CalEvent> & { id: string; title: string; start: string }): CalEvent =>
    ({ uid: `${o.id}@x`, tz: 'Europe/Berlin', dur: 'PT1H', allDay: false, seq: 0, ...o });
  const cals = [
    { id: 'c-home', name: 'Home', color: '#3B82F6', tz: 'Europe/Berlin', events: [
      ev({ id: 'e-dent', title: 'Check-up', start: '2026-12-10T09:00', location: 'Dentist, Bergmannstraße 4' }),
      ev({ id: 'e-sync', title: 'Team sync', start: '2026-11-02T10:00', rrule: 'FREQ=WEEKLY;COUNT=10', notes: 'Dial-in on the wiki',
        attendees: [{ addr: 'zoe@example.org', name: 'Zoë Ålund', status: 'accepted' }],
        overrides: { '2026-11-23T10:00': { title: 'Dentist run (no sync)' } } }),
      ev({ id: 'e-anniv', title: 'Anniversary', start: '2015-06-01', tz: '', dur: 'P1D', allDay: true, rrule: 'FREQ=YEARLY' }),
    ] },
    { id: 'c-work', name: 'Work', color: '#22A06B', tz: 'Europe/Berlin', events: [
      ev({ id: 'e-daily', title: 'Daily stand-up', start: '2020-01-01T09:00', rrule: 'FREQ=DAILY' }),
      ev({ id: 'e-old', title: 'Dentist in 2020', start: '2020-03-01T09:00' }),
    ] },
  ];
  const now = U('2026-12-02T09:00');
  const win = { from: now - 366 * DAY_MS, to: now + 367 * DAY_MS, tz: 'Europe/Berlin' };
  const find = (q: string, extra = {}) => searchEvents(cals, q, { ...win, ...extra });
  const ids = (q: string) => find(q).hits.map((h) => `${h.ev.id}@${h.occ.key}`);

  eq([fold('Zoë ÅLUND'), terms('  Team   SYNC ')], ['zoe alund', ['team', 'sync']], 'folding drops case and accents; words split on any space');
  eq(ids('dentist'), ['e-sync@2026-11-23T10:00', 'e-dent@2026-12-10T09:00'],
    'a place matches ("Dentist" is only in the location), an override matches by its own title, and 2020 is outside the year either side');
  eq(ids('team sync').length, 9, 'a weekly series of ten matches on nine dates: the tenth has its own title that does not say "team"');
  eq(ids('sync').length, 10, 'and all ten when the override says the word too');
  eq([ids('dial wiki').length, ids('dial nowhere').length], [10, 0], 'every word must match; notes are searched, and an override that changes only the title keeps the series\' notes');
  eq(ids('zoe').length, 10, 'attendees are searched by name, accents ignored');
  eq(ids('zoe@example').length, 10, 'and by address');
  eq(ids('anniversary'), ['e-anniv@2026-06-01', 'e-anniv@2027-06-01'], 'a yearly event repeating forever: only the dates within a year either side of today');
  const daily = find('stand-up', { limit: 50 });
  eq([daily.hits.length, daily.truncated], [50, true], 'a daily event forever stops at the hit limit, and says it stopped');
  eq(find('stand-up').hits.length, 300, 'the default limit is 300 dates');
  const around = find('stand-up', { now, limit: 40 });
  const firstDay = (hs: typeof around.hits) => instantToWall(hs[firstUpcoming(hs, now)].occ.start, 'Europe/Berlin');
  eq([around.hits.length, around.truncated, firstDay(around.hits), instantToWall(around.hits[0].occ.start, 'Europe/Berlin')],
    [40, true, '2026-12-02T09:00', '2026-11-22T09:00'],
    'cut to the limit, the dates kept are around now (ten before it, today\'s next), not the oldest in the window');
  const capped = find('stand-up', { now, limit: 5000, perEvent: 100 });
  ok(capped.truncated && capped.hits.length === 200 && capped.hits.some((h) => h.occ.key === '2026-12-03T09:00'),
    `a series cut per event says so, and the cut drops far dates, never the next one (${capped.hits.length} kept)`);
  eq([find('').hits.length, find('   ').hits.length], [0, 0], 'an empty query finds nothing');
  ok(find('dentist').hits.every((h, i, a) => i === 0 || a[i - 1].occ.start <= h.occ.start), 'hits are in time order across calendars');
  eq(find('Dentist').hits.map((h) => [h.title, h.calId]), [['Dentist run (no sync)', 'c-home'], ['Check-up', 'c-home']], 'a hit carries the title it shows (the override\'s) and its calendar');
  eq([eventMatches(cals[0].events[0], 'bergmannstrasse'), eventMatches(cals[0].events[0], 'Bergmannstraße 4')], [false, true], 'no transliteration beyond accents: ß is not ss');
  const hits = find('team sync').hits;
  eq([firstUpcoming(hits, now), firstUpcoming(hits, U('2027-06-01T00:00')), firstUpcoming([], now)], [4, 8, -1],
    'the list opens on the first date not yet over (the 7 Dec meeting), else the last');
  const many = [{ id: 'c-big', name: 'Big', color: '#000', tz: '', events: Array.from({ length: 20000 }, (_, i) => ev({ id: `b${i}`, title: `Thing ${i}`, start: '2026-12-05T08:00' })) }];
  const t0 = Date.now();
  const big = searchEvents(many, 'thing 12345', { ...win });
  ok(big.hits.length === 1 && Date.now() - t0 < 1500, `20,000 events searched in ${Date.now() - t0}ms, one hit (${big.hits.length})`);
}

const elapsed = Date.now() - T0;
ok(elapsed < 5000, `the whole rig ran in ${elapsed}ms (budget 5000)`);
console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
