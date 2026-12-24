#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail snooze rig.  node scripts/test-mail-snooze.ts
//
// mail/src/snooze.ts decides two things a person relies on without watching:
//
//   1. WHAT TIME THEY MEANT. "tomorrow 9am", "mon", "in 3 days", "2h", "dec 24",
//      "this weekend", ISO dates, read in the VIEWER's zone (never the
//      machine's), DST correct: a skipped hour resolves forward, a repeated
//      one to its first occurrence, two hours is two hours across a change.
//      Anything half understood is null, never a guess.
//   2. WHEN A CONVERSATION COMES BACK. A snooze ends at its time, or early when
//      someone else writes; a reminder comes back if no one else wrote, and
//      ends quietly if someone did. What came back sorts to the top of the
//      inbox, a reminder on mail that is only in Sent included. Time passing
//      is not an undo step (Store.settle).
//
// The messages are real sources built by buildMessage and summarized by
// summarize, as in test-mail-thread.ts.

import assert from 'node:assert';
import { buildMessage, summarize } from '../mail/src/mime.ts';
import type { Folder, MailDoc, StoredMessage } from '../mail/src/model.ts';
import { emptyDoc } from '../mail/src/model.ts';
import { buildThreads } from '../mail/src/thread.ts';
import { Store } from '../mail/src/store.ts';
import { parseQuery, matches } from '../mail/src/search.ts';
import {
  parseWhen, presets, instantOf, inboxRows, snoozedRows, laterRows, dueWakes, applyWakes, mineBy, onMove, setField,
  snoozeOf, backOf, snoozedNow, timed,
} from '../mail/src/snooze.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(a, b); } catch { same = false; }
  ok(same, same ? m : `${m}\n        got  ${JSON.stringify(a)}\n        want ${JSON.stringify(b)}`);
};
const H = (s: string) => console.log(`\n=== ${s} ===`);

const NY = 'America/New_York';
const HOUR = 3600_000, MIN = 60_000;
// Mon 21 Dec 2026, 14:10 in New York (EST, UTC-5)
const NOW = Date.UTC(2026, 11, 21, 19, 10);
const wall = (text: string, now = NOW, tz = NY) => parseWhen(text, now, tz)?.wall ?? null;

// ───────────────────────────────────────────────────────────── the parser

H('days and times, Monday 21 Dec 2026 14:10 in New York');
{
  const rows: Array<[string, string | null]> = [
    ['tomorrow', '2026-12-22T08:00'],
    ['Tomorrow 9am', '2026-12-22T09:00'],
    ['tomorrow at 9:30 pm', '2026-12-22T21:30'],
    ['tmrw 9', '2026-12-22T09:00'],
    ['mon 9am', '2026-12-28T09:00'],
    ['9am mon', '2026-12-28T09:00'],
    ['monday', '2026-12-28T08:00'],
    ['next monday', '2026-12-28T08:00'],
    ['fri', '2026-12-25T08:00'],
    ['on friday at 3', '2026-12-25T15:00'],
    ['in 3 days', '2026-12-24T08:00'],
    ['3 days', '2026-12-24T08:00'],
    ['3d', '2026-12-24T08:00'],
    ['in 3 days 5pm', '2026-12-24T17:00'],
    ['next week', '2026-12-28T08:00'],
    ['in 2 weeks', '2027-01-04T08:00'],
    ['in a week', '2026-12-28T08:00'],
    ['in 1 month', '2027-01-21T08:00'],
    ['next month', '2027-01-01T08:00'],
    ['tonight', '2026-12-21T20:00'],
    ['tonight at 9', '2026-12-21T21:00'],
    ['today', '2026-12-21T18:00'],
    ['3pm', '2026-12-21T15:00'],
    ['at 3', '2026-12-21T15:00'],
    ['1pm', '2026-12-22T13:00'],
    ['noon', '2026-12-22T12:00'],
    ['21:00', '2026-12-21T21:00'],
    ['tomorrow morning', '2026-12-22T08:00'],
    ['tomorrow afternoon', '2026-12-22T13:00'],
    ['tomorrow evening', '2026-12-22T18:00'],
    ['mon evening 7', '2026-12-28T19:00'],
    ['dec 24', '2026-12-24T08:00'],
    ['Dec 24th, 5:30pm', '2026-12-24T17:30'],
    ['24 dec', '2026-12-24T08:00'],
    ['december 24 2027', '2027-12-24T08:00'],
    ['dec 1', '2027-12-01T08:00'],
    ['jan 5 10am', '2027-01-05T10:00'],
    ['this weekend', '2026-12-26T08:00'],
    ['weekend', '2026-12-26T08:00'],
    ['2026-12-24', '2026-12-24T08:00'],
    ['2026-12-24T09:30', '2026-12-24T09:30'],
    ['2026-12-24 5pm', '2026-12-24T17:00'],
  ];
  for (const [text, want] of rows) eq(wall(text), want, `${JSON.stringify(text)} → ${want}`);
}

H('durations are durations');
{
  eq(wall('2h'), '2026-12-21T16:10', '"2h" is two hours on');
  eq(wall('in 2 hours'), '2026-12-21T16:10', '"in 2 hours" the same');
  eq(wall('30m'), '2026-12-21T14:40', '"30m" is thirty minutes');
  eq(wall('in an hour'), '2026-12-21T15:10', '"in an hour"');
  eq(parseWhen('2h', NOW + 20_000, NY)?.at, NOW + 2 * HOUR + MIN, 'a duration from part way through a minute rounds up to the next minute');
}

H('what is not understood is null, never a guess');
{
  for (const text of ['', '   ', 'blah', 'mon 9 maybe', '25:00', '13pm', '0am', 'in 0 hours', '2h tomorrow', 'tomorrow tomorrow',
                      'mon tue', '2026-02-30', '2026-13-01', 'feb 30', 'feb 29', 'midnight', 'next', 'next blah', 'dec', '12:75', 'x'.repeat(90)]) {
    eq(parseWhen(text, NOW, NY), null, `${JSON.stringify(text.length > 20 ? text.slice(0, 12) + '…' : text)} is not a time`);
  }
}

H('a time that has passed is returned as passed, for the picker to say so');
{
  const r = parseWhen('today 9am', NOW, NY)!;
  ok(r.wall === '2026-12-21T09:00' && r.at < NOW, 'today 9am in the afternoon is earlier than now');
  ok(parseWhen('tonight', Date.UTC(2026, 11, 22, 2, 0), NY)!.at < Date.UTC(2026, 11, 22, 2, 0), 'tonight at 21:00 is already past');
}

H('the viewer\'s zone, not the machine\'s');
{
  // the same instant is already Tuesday 00:40 in Kolkata
  eq(wall('tomorrow 9am', NOW, 'Asia/Kolkata'), '2026-12-23T09:00', 'tomorrow in Kolkata is Wednesday');
  eq(parseWhen('tomorrow 9am', NOW, 'Asia/Kolkata')!.at, Date.UTC(2026, 11, 23, 3, 30), 'and 9am there is 03:30 UTC');
  eq(parseWhen('tomorrow 9am', NOW, NY)!.at, Date.UTC(2026, 11, 22, 14, 0), 'in New York it is 14:00 UTC');
  eq(parseWhen('tomorrow 9am', NOW, 'UTC')!.wall, '2026-12-22T09:00', 'and UTC reads UTC');
  const w = parseWhen('fri', NOW, 'Europe/Lisbon')!;
  ok(w.tz === 'Europe/Lisbon' && instantOf(w) === w.at, 'a When carries its zone, and its wall and zone give back its instant');
}

H('clock changes');
{
  // New York springs forward Sun 14 Mar 2027 02:00 → 03:00
  const sat = Date.UTC(2027, 2, 13, 17, 0);   // Sat 12:00 EST
  const gap = parseWhen('tomorrow 2:30am', sat, NY)!;
  eq(gap.wall, '2027-03-14T03:30', 'a time in the skipped hour moves forward by the gap, and the wall says so');
  eq(gap.at, Date.UTC(2027, 2, 14, 7, 30), 'to the instant that exists');
  eq(parseWhen('tomorrow noon', sat, NY)!.at, Date.UTC(2027, 2, 14, 16, 0), 'noon the day the clocks change is noon EDT');
  eq(wall('in 24 hours', sat), '2027-03-14T13:00', '24 hours across the change is 13:00 on the wall');
  eq(wall('in 1 day', sat), '2027-03-14T08:00', 'one day is a date: 08:00 on the wall');
  // New York falls back Sun 7 Nov 2027 02:00 → 01:00
  const before = Date.UTC(2027, 10, 6, 16, 0);  // Sat 12:00 EDT
  eq(parseWhen('tomorrow 1:30am', before, NY)!.at, Date.UTC(2027, 10, 7, 5, 30), 'a time that happens twice is the first one');
  eq(parseWhen('tomorrow', before, NY)!.at, Date.UTC(2027, 10, 7, 13, 0), 'tomorrow 08:00 after the change is 08:00 EST');
  const late = Date.UTC(2027, 10, 7, 4, 30);    // Sun 00:30 EDT
  eq(parseWhen('2h', late, NY)!.at, late + 2 * HOUR, 'two hours across the repeated hour is two hours');
  eq(wall('2h', late), '2027-11-07T01:30', 'and the wall reads 01:30 again, the second time');
  // Lisbon springs forward Sun 28 Mar 2027 01:00 → 02:00
  eq(wall('tomorrow 1:15am', Date.UTC(2027, 2, 27, 12, 0), 'Europe/Lisbon'), '2027-03-28T02:15', 'Lisbon\'s skipped hour too');
  // Lord Howe changes by half an hour (Sun 4 Apr 2027 02:00 → 01:30)
  eq(parseWhen('tomorrow 9am', Date.UTC(2027, 3, 3, 1, 0), 'Australia/Lord_Howe')!.at, Date.UTC(2027, 3, 3, 22, 30), 'a half-hour change: 9am is 22:30 UTC after it');
}

H('presets');
{
  const p = presets(NOW, NY);
  eq(p.map((x) => [x.id, x.when.wall]), [
    ['later', '2026-12-21T18:00'], ['tomorrow', '2026-12-22T08:00'], ['weekend', '2026-12-26T08:00'], ['nextweek', '2026-12-28T08:00'],
  ], 'Monday afternoon: later today on the hour three hours on, tomorrow, Saturday, next Monday');
  ok(!presets(Date.UTC(2026, 11, 22, 0, 30), NY).some((x) => x.id === 'later'), 'at 19:30 there is no "later today"');
  const sat = presets(Date.UTC(2026, 11, 26, 15, 0), NY);
  ok(!sat.some((x) => x.id === 'weekend') && sat.at(-1)!.when.wall === '2026-12-28T08:00', 'on a Saturday there is no "this weekend", and next week is Monday');
  eq(presets(Date.UTC(2026, 11, 21, 5, 0), 'Asia/Kolkata').find((x) => x.id === 'later')!.when.wall, '2026-12-21T14:00', 'a half-hour zone: later today is on the hour there (10:30 → 14:00)');
  ok(p.every((x) => x.when.at > NOW), 'every preset is in the future');
}

// ───────────────────────────────────────────────────── coming back

const ME = 'you@example.com';
interface Spec { id: string; from?: string; at?: number; mid?: string; irt?: string; added?: number }
function msg(s: Spec): StoredMessage {
  const raw = buildMessage({
    from: { name: '', addr: s.from ?? 'ana@example.org' }, to: [{ name: '', addr: ME }],
    subject: `About ${s.id}`, text: 'Body.\n', date: s.at ?? NOW - 3 * HOUR,
    messageId: s.mid ?? `${s.id}@x`, inReplyTo: s.irt, references: s.irt ? [s.irt] : undefined,
  });
  return { id: s.id, raw, sum: summarize(raw), flags: { seen: true }, labels: [], added: s.added ?? NOW - 3 * HOUR };
}
const folder = (id: string, role: Folder['role'], messages: StoredMessage[]): Folder => ({ id, name: id, role, messages });
function mailbox(inbox: StoredMessage[], sent: StoredMessage[] = [], archive: StoredMessage[] = []): MailDoc {
  const d = emptyDoc();
  d.folders = [folder('f-inbox', 'inbox', inbox), folder('f-sent', 'sent', sent), folder('f-archive', 'archive', archive), folder('f-trash', 'trash', [])];
  return d;
}
const mine = mineBy(ME);
const tomorrow9 = parseWhen('tomorrow 9am', NOW, NY)!;
const DUE = tomorrow9.at;
const idsOf = (d: MailDoc, ...xs: string[]) => new Set(xs.filter((x) => d.folders.some((f) => f.messages.some((m) => m.id === x))));
const inbox = (d: MailDoc, now: number) => {
  const ix = buildThreads(d.folders);
  return inboxRows(ix.threads.filter((t) => t.items.some((it) => it.folder.role === 'inbox')), ix.threads, now).map((t) => t.id);
};

H('a snooze takes a conversation out of the inbox until its time');
{
  const d = mailbox([msg({ id: 'a', at: NOW - 5 * HOUR }), msg({ id: 'a2', mid: 'a2@x', irt: 'a@x', at: NOW - 4 * HOUR }), msg({ id: 'b', at: NOW - HOUR })]);
  setField(d, idsOf(d, 'a', 'a2'), 'snooze', timed(tomorrow9, NOW));
  ok(d.folders[0].messages.slice(0, 2).every((m) => m.snooze?.wall === '2026-12-22T09:00' && m.snooze.tz === NY && m.snooze.set === NOW),
    'every message of the conversation carries the wall time, the zone and when it was set');
  eq(inbox(d, NOW), ['b'], 'it is not in the inbox');
  let ix = buildThreads(d.folders);
  eq(snoozedRows(ix.threads, NOW).map((t) => t.id), ['a'], 'it is in Snoozed');
  ok(snoozedNow(ix.threads.find((t) => t.id === 'a')!, NOW), 'snoozedNow says so');
  eq(dueWakes(ix, DUE - MIN, mine), [], 'a minute before its time nothing is due');
  eq(inbox(d, DUE), ['a', 'b'], 'at its time the inbox already shows it, before the check has run');
  const wakes = dueWakes(ix, DUE + 5 * MIN, mine);
  eq(wakes.map((w) => [w.field, w.then, w.newest, w.at]), [['snooze', 'back', 'a2', DUE]], 'at its time it is due, back, dated when its time came');
  applyWakes(d, wakes);
  ix = buildThreads(d.folders);
  const a = ix.threads.find((t) => t.id === 'a')!;
  ok(!snoozeOf(a) && d.folders[0].messages.every((m) => !m.snooze), 'the snooze is gone from every message');
  eq(backOf(a), { why: 'snooze', at: DUE }, 'the newest message says it came back, and when');
  eq(inbox(d, DUE + 5 * MIN), ['a', 'b'], 'it is at the top of the inbox, above newer mail');
  eq(dueWakes(ix, DUE + HOUR, mine), [], 'and nothing is due any more');
  eq(snoozedRows(ix.threads, DUE + HOUR), [], 'Snoozed is empty');
}

H('someone writing brings a snoozed conversation back early; the viewer writing does not');
{
  const d = mailbox([msg({ id: 'a' })]);
  setField(d, idsOf(d, 'a'), 'snooze', timed(tomorrow9, NOW));
  d.folders[1].messages.push(msg({ id: 'mine', from: ME, mid: 'mine@x', irt: 'a@x', at: NOW + HOUR, added: NOW + HOUR }));
  eq(dueWakes(buildThreads(d.folders), NOW + 2 * HOUR, mine), [], 'my own reply, in Sent, is not a reason to come back');
  d.folders[0].messages.push(msg({ id: 'r', from: 'ben@example.com', mid: 'r@x', irt: 'a@x', at: NOW - 10 * HOUR, added: NOW + 2 * HOUR }));
  const w = dueWakes(buildThreads(d.folders), NOW + 3 * HOUR, mine);
  eq(w.map((x) => [x.field, x.then, x.newest, x.at]), [['snooze', 'back', 'mine', NOW + 3 * HOUR]],
    'a reply that arrived after the snooze was set (even one dated earlier) brings it back now');
}

H('a message dated in the future is not a reply');
{
  // a stranger's clock is wrong, or a sender dates mail next year: it was in the file before the snooze
  const d = mailbox([msg({ id: 'f', at: NOW + 300 * 24 * HOUR, added: NOW - HOUR })]);
  setField(d, idsOf(d, 'f'), 'snooze', timed(tomorrow9, NOW));
  eq(dueWakes(buildThreads(d.folders), NOW + 30 * 1000, mine), [], 'a snooze on mail dated next year does not end the moment it is set');
  eq(inbox(d, NOW + MIN), [], 'and it stays out of the inbox');
  const r = mailbox([], [msg({ id: 's', from: ME })]);
  r.folders[0].messages.push(msg({ id: 'old', from: 'ben@example.com', mid: 'old@x', irt: 's@x', at: NOW + 300 * 24 * HOUR, added: NOW - HOUR }));
  setField(r, idsOf(r, 's', 'old'), 'remind', timed(tomorrow9, NOW));
  eq(dueWakes(buildThreads(r.folders), DUE, mine).map((x) => [x.field, x.then]), [['remind', 'back']], 'nor does it cancel a reminder: no one has written since it was set');
}

H('remind me if no reply');
{
  // I wrote; it is only in Sent
  const d = mailbox([], [msg({ id: 's', from: ME })]);
  setField(d, idsOf(d, 's'), 'remind', timed(tomorrow9, NOW));
  eq(inbox(d, NOW), [], 'waiting: not in the inbox');
  eq(snoozedRows(buildThreads(d.folders).threads, NOW).map((t) => t.id), ['s'], 'listed in Snoozed while it waits');
  const w = dueWakes(buildThreads(d.folders), DUE, mine);
  eq(w.map((x) => [x.field, x.then]), [['remind', 'back']], 'no reply by its time: it comes back');
  applyWakes(d, w);
  eq(backOf(buildThreads(d.folders).threads[0]), { why: 'remind', at: DUE }, 'marked "no reply"');
  eq(inbox(d, DUE), ['s'], 'and it is in the inbox, though its only message is in Sent');

  const e = mailbox([], [msg({ id: 's', from: ME })]);
  setField(e, idsOf(e, 's'), 'remind', timed(tomorrow9, NOW));
  e.folders[0].messages.push(msg({ id: 'r', from: 'ben@example.com', mid: 'r@x', irt: 's@x', at: NOW + HOUR, added: NOW + HOUR }));
  const w2 = dueWakes(buildThreads(e.folders), DUE, mine);
  eq(w2.map((x) => [x.field, x.then]), [['remind', 'clear']], 'a reply came: the reminder ends');
  applyWakes(e, w2);
  ok(e.folders.every((f) => f.messages.every((m) => !m.remind && !m.back)), 'quietly: no marker, no reminder left');
  eq(dueWakes(buildThreads(e.folders), DUE + HOUR, mine), [], 'nothing due after');
  ok(e.folders.some((f) => f.messages.some((m) => !mine(m, f))) && mine(e.folders[1].messages[0], e.folders[1]), 'mine: Sent is mine, a stranger is not');
}

H('applying a wake is safe on any copy of the document');
{
  const d = mailbox([msg({ id: 'a' })]);
  const plain = structuredClone(d);
  setField(d, idsOf(d, 'a'), 'snooze', timed(tomorrow9, NOW));
  const w = dueWakes(buildThreads(d.folders), DUE, mine);
  applyWakes(plain, w);
  ok(plain.folders[0].messages.every((m) => !m.back && !m.snooze), 'a copy from before the snooze gets no marker');
  applyWakes(d, w); applyWakes(d, w);
  eq(d.folders[0].messages[0].back, { why: 'snooze', at: DUE }, 'applying twice is applying once');
}

H('time passing is not an undo step');
{
  const s = new Store(mailbox([msg({ id: 'a' })]));
  s.commit((doc) => setField(doc, idsOf(doc, 'a'), 'snooze', timed(tomorrow9, NOW)), 'Snooze');
  s.commit((doc) => { doc.title = 'Later edit'; }, 'Rename');
  const w = dueWakes(buildThreads(s.doc.folders), DUE, mine);
  s.settle((doc) => applyWakes(doc, w));
  ok(s.undoLabel === 'Rename' && s.dirty, 'settle leaves the undo stack as it was, and the file unsaved');
  s.undo();
  ok(!s.doc.folders[0].messages[0].snooze && !!s.doc.folders[0].messages[0].back, 'undoing the rename does not bring the ended snooze back');
  s.undo();
  ok(!s.doc.folders[0].messages[0].snooze && s.undoLabel === '', 'undoing the snooze itself leaves no stale snooze either');
  s.redo();
  ok(!s.doc.folders[0].messages[0].snooze, 'nor does redo');
}

H('moving a conversation');
{
  const d = mailbox([msg({ id: 'a' })]);
  const ids = idsOf(d, 'a');
  setField(d, ids, 'snooze', timed(tomorrow9, NOW));
  setField(d, ids, 'later', { set: NOW });
  (d.folders[0].messages[0]).back = { why: 'snooze', at: NOW };
  onMove(d, ids, 'archive');
  const m = d.folders[0].messages[0];
  ok(!m.back && !!m.snooze && !!m.later, 'to Archive: the came-back marker goes, the snooze and Reply later stay');
  onMove(d, ids, 'trash');
  ok(!m.snooze && !m.later && !m.remind, 'to Trash: nothing of it comes back by itself');
}

H('the Reply later stack, and the Snoozed list order');
{
  const d = mailbox([msg({ id: 'a', at: NOW - HOUR }), msg({ id: 'b', at: NOW - 2 * HOUR }), msg({ id: 'c', at: NOW - 3 * HOUR })]);
  setField(d, idsOf(d, 'b'), 'later', { set: NOW });
  setField(d, idsOf(d, 'a'), 'later', { set: NOW + 1 });
  eq(laterRows(buildThreads(d.folders).threads).map((t) => t.id), ['b', 'a'], 'in the order they were put there');
  eq(inbox(d, NOW), ['a', 'b', 'c'], 'Reply later does not take mail out of the inbox');
  setField(d, idsOf(d, 'a'), 'snooze', timed(parseWhen('fri', NOW, NY)!, NOW));
  setField(d, idsOf(d, 'c'), 'snooze', timed(tomorrow9, NOW));
  eq(snoozedRows(buildThreads(d.folders).threads, NOW).map((t) => t.id), ['c', 'a'], 'Snoozed is soonest first');
}

H('trash and spam are left alone');
{
  const d = mailbox([]);
  d.folders[3].messages.push(msg({ id: 't' }));
  setField(d, idsOf(d, 't'), 'snooze', timed(tomorrow9, NOW));
  const ix = buildThreads(d.folders);
  ok(!snoozeOf(ix.threads[0]) && dueWakes(ix, DUE, mine).length === 0 && snoozedRows(ix.threads, NOW).length === 0, 'a snooze on mail in Trash is not read');
}

H('search: is:snoozed and is:later');
{
  const d = mailbox([msg({ id: 'a' }), msg({ id: 'b' })]);
  setField(d, idsOf(d, 'a'), 'snooze', timed(tomorrow9, NOW));
  setField(d, idsOf(d, 'b'), 'later', { set: NOW });
  const hit = (q: string) => d.folders[0].messages.filter((m) => matches(parseQuery(q), m, { folder: d.folders[0], labels: [], tz: NY })).map((m) => m.id);
  eq(hit('is:snoozed'), ['a'], 'is:snoozed');
  eq(hit('is:later'), ['b'], 'is:later');
  eq(hit('-is:snoozed'), ['b'], 'and negated');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
