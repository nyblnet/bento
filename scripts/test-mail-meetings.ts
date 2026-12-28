#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail meetings rig.  node scripts/test-mail-meetings.ts
//
// mail/src/meetings.ts decides three things from a calendar that may hold a
// stranger's invitation:
//
//   1. WHICH LINK JOINS A MEETING. https only, parsed by URL; a service's
//      name only for that service's own host (a lookalike such as
//      meet.google.com.evil.example, or a user-name trick such as
//      https://meet.google.com@evil.example, is never "Google Meet"); a
//      conference property before the URL field, the place and the notes.
//   2. WHICH MEETING IS NEXT: in progress, or within the hour, a series'
//      occurrence included; one about to start beats one running.
//   3. WHEN A REMINDER IS DUE: the event's own alarms, else the default;
//      once each; never after the meeting has started.

import assert from 'node:assert';
import type { CalEvent } from '../mail/src/ical.ts';
import { parseIcs } from '../mail/src/ical.ts';
import {
  dueReminders, findJoinLink, joinLinkFromUrl, joinLinkOf, nextMeeting, reminders, upcoming, urlsIn,
} from '../mail/src/meetings.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(a, b); } catch { same = false; }
  ok(same, same ? m : `${m}\n        got  ${JSON.stringify(a)}\n        want ${JSON.stringify(b)}`);
};
const H = (s: string) => console.log(`\n=== ${s} ===`);

const svc = (s: string) => joinLinkFromUrl(s)?.service ?? null;

H('services, by their own hosts');
eq(svc('https://meet.google.com/abc-defg-hij'), 'meet', 'Google Meet');
eq(svc('https://zoom.us/j/123456789?pwd=abc'), 'zoom', 'Zoom');
eq(svc('https://acme.zoom.us/j/123456789'), 'zoom', 'Zoom on a vanity subdomain');
eq(svc('https://us02web.zoom.us/w/88?tk=x'), 'zoom', 'Zoom webinar link');
eq(svc('https://acme.zoomgov.com/j/1'), 'zoom', 'ZoomGov');
eq(svc('https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d'), 'teams', 'Microsoft Teams meetup-join');
eq(svc('https://teams.live.com/meet/9876'), 'teams', 'Teams (personal)');
eq(svc('https://acme.webex.com/meet/jo'), 'webex', 'Webex');
eq(svc('https://meet.jit.si/SomeRoom'), 'jitsi', 'Jitsi');
eq(svc('https://whereby.com/room'), 'whereby', 'Whereby');
eq(svc('https://meet.goto.com/123456789'), 'goto', 'GoTo');
eq(svc('https://global.gotomeeting.com/join/123456789'), 'goto', 'GoToMeeting');
eq(svc('https://example.org/standup'), 'link', 'any other https URL is a plain link');
eq(svc('HTTPS://MEET.GOOGLE.COM/abc-defg-hij'), 'meet', 'case does not matter');
eq(joinLinkFromUrl('https://meet.google.com./abc-defg-hij')?.host, 'meet.google.com', 'a trailing dot is the same host');
eq(svc('https://zoom.us/'), 'link', 'a service\'s home page is not a meeting');

H('hostile links');
eq(joinLinkFromUrl('javascript:alert(1)'), null, 'javascript: is never a link');
eq(joinLinkFromUrl('data:text/html,<script>x</script>'), null, 'data: is never a link');
eq(joinLinkFromUrl('http://zoom.us/j/1'), null, 'http is not https');
eq(joinLinkFromUrl('vbscript:x'), null, 'vbscript: is never a link');
eq(joinLinkFromUrl('https://meet.google.com@evil.example/abc'), null, 'a user name before @ (the real host is evil.example) is refused');
eq(joinLinkFromUrl('https://user:pw@zoom.us/j/1'), null, 'credentials in the URL are refused');
eq(svc('https://meet.google.com.evil.example/abc-defg-hij'), 'link', 'meet.google.com.evil.example is a plain link, not Google Meet');
eq(joinLinkFromUrl('https://meet.google.com.evil.example/abc-defg-hij')?.host, 'meet.google.com.evil.example', 'and its real host is what is shown');
eq(svc('https://zoom.us.evil.example/j/1'), 'link', 'zoom.us.evil.example is not Zoom');
eq(svc('https://evilzoom.us/j/1'), 'link', 'evilzoom.us is not a subdomain of zoom.us');
eq(svc('https://teams.microsoft.com.evil.example/l/meetup-join/x'), 'link', 'a Teams lookalike is not Teams');
eq(svc('https://notwebex.com/meet/x'), 'link', 'notwebex.com is not Webex');
eq(joinLinkFromUrl('https://zoom.us:8443/j/1'), null, 'a port other than https\' own is refused');
eq(joinLinkFromUrl('https://192.168.1.4/j/1'), null, 'an address instead of a name is refused');
eq(joinLinkFromUrl('https://[::1]/j/1'), null, 'an IPv6 literal is refused');
eq(joinLinkFromUrl('https://localhost/x'), null, 'a single-label host is refused');
eq(svc('https://zооm.us/j/1'), 'link', 'Cyrillic о in zoom: punycode host, a plain link');
ok(joinLinkFromUrl('https://zооm.us/j/1')!.host.startsWith('xn--'), 'and its host is shown as punycode');
eq(joinLinkFromUrl('https://' + 'a'.repeat(3000) + '.com/'), null, 'an absurdly long URL is refused');
eq(joinLinkFromUrl(42 as unknown as string), null, 'not a string: nothing, no throw');

H('finding the link in an event\'s text');
eq(urlsIn('Join: https://zoom.us/j/123. Thanks!'), ['https://zoom.us/j/123'], 'a sentence\'s full stop is not part of the URL');
eq(urlsIn('(https://meet.google.com/abc-defg-hij)'), ['https://meet.google.com/abc-defg-hij'], 'a bracket around the link is not part of it');
eq(urlsIn('<https://teams.microsoft.com/l/meetup-join/x>'), ['https://teams.microsoft.com/l/meetup-join/x'], 'Outlook\'s <angle brackets>');
eq(urlsIn('https://en.wikipedia.org/wiki/Foo_(bar)'), ['https://en.wikipedia.org/wiki/Foo_(bar)'], 'a balanced bracket inside a URL stays');
eq(urlsIn('x'.repeat(30000) + ' https://zoom.us/j/1'), [], 'text past the scan bound is not read');
eq(urlsIn(Array(100).fill('https://a.example/x').join(' ')).length, 40, 'at most 40 URLs per field');
eq(findJoinLink({ notes: 'Agenda https://docs.example/agenda\nJoin https://acme.zoom.us/j/99' })?.service, 'zoom', 'a known service beats an earlier plain link');
eq(findJoinLink({ notes: 'Agenda https://docs.example/agenda' })?.url, 'https://docs.example/agenda', 'with no service, the first https link');
eq(findJoinLink({ location: 'Room 4', notes: 'no links here, http://zoom.us/j/1 is not https' }), null, 'nothing when there is no https link');
eq(findJoinLink({ url: 'javascript:window.PWNED=3', location: 'javascript:alert(1)' }), null, 'a javascript: URL field gives nothing');
eq(findJoinLink({ notes: 'click https://meet.google.com@evil.example/x' }), null, 'a userinfo trick in notes gives nothing');
eq(findJoinLink({ x: [['X-GOOGLE-CONFERENCE', 'https://meet.google.com/abc-defg-hij']], location: 'https://acme.zoom.us/j/1' })?.service, 'meet',
  'a conference property comes first');
eq(findJoinLink({ x: [['X-MICROSOFT-SKYPETEAMSMEETINGURL', 'https://teams.microsoft.com/l/meetup-join/x']] })?.service, 'teams', 'Microsoft\'s Teams property');
eq(findJoinLink({ x: [['CONFERENCE;VALUE=URI;FEATURE=VIDEO', 'https://meet.jit.si/Room']] })?.service, 'jitsi', 'RFC 7986 CONFERENCE');
eq(findJoinLink({ x: [['X-SOMETHING-ELSE', 'https://acme.zoom.us/j/1']] }), null, 'an unrelated unknown property is not read');
eq(findJoinLink({ x: 'garbage', url: 7, location: null, notes: {} }), null, 'malformed fields: nothing, no throw');

// from an .ics: Google's own invitation shape
const ics = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//x//EN', 'BEGIN:VEVENT', 'UID:g1@example', 'DTSTAMP:20261201T080000Z',
  'DTSTART:20261221T100000Z', 'DURATION:PT30M', 'SUMMARY:Standup',
  'X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij',
  'DESCRIPTION:Agenda: https://docs.example/a',
  'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT15M', 'END:VALARM',
  'END:VEVENT', 'END:VCALENDAR', '',
].join('\r\n');
const parsed = parseIcs(ics).events[0];
eq(joinLinkOf(parsed)?.url, 'https://meet.google.com/abc-defg-hij', 'an imported Google invitation joins by its conference property');

H('the next meeting');
const MIN = 60000;
const NOW = Date.UTC(2026, 11, 21, 9, 55);
const ev = (id: string, start: string, dur: string, extra: Partial<CalEvent> = {}): CalEvent =>
  ({ id, uid: `${id}@x`, title: id, start, tz: 'UTC', dur, allDay: false, seq: 0, ...extra });
const cals = [{ id: 'c1', events: [
  ev('standup', '2026-12-14T10:00', 'PT15M', { rrule: 'FREQ=DAILY', location: 'https://acme.zoom.us/j/42' }),
  ev('lunch', '2026-12-21T12:00', 'PT1H'),
  ev('allday', '2026-12-21', 'P1D', { allDay: true, tz: '' }),
  ev('gone', '2026-12-21T10:10', 'PT30M', { status: 'cancelled' }),
  ev('earlier', '2026-12-21T08:00', 'PT30M'),
] }];
const list = upcoming(cals, NOW, NOW + 26 * 60 * MIN, 'UTC');
eq(list.map((u) => u.ev.id), ['standup', 'lunch', 'standup'], 'today\'s and tomorrow\'s standup (a series), lunch; no all-day, cancelled or past event');
const nm = nextMeeting(list, NOW);
eq(nm && [nm.ev.id, nm.occ.start], ['standup', Date.UTC(2026, 11, 21, 10, 0)], 'the 10:00 standup, an occurrence of a daily series, is next at 9:55');
eq(nm && joinLinkOf(nm.ev, nm.occ.key)?.service, 'zoom', 'and joins by Zoom');
eq(nextMeeting(list, Date.UTC(2026, 11, 21, 8, 55)), null, 'nothing within the hour: no meeting');
eq(nextMeeting(upcoming(cals, NOW + 10 * MIN, NOW + 2000 * MIN, 'UTC'), NOW + 10 * MIN)?.ev.id, 'standup', 'in progress: still the meeting');
const overlap = [{ id: 'c', events: [ev('long', '2026-12-21T09:00', 'PT2H'), ev('soon', '2026-12-21T10:00', 'PT30M'), ev('later', '2026-12-21T10:30', 'PT30M')] }];
const ol = (at: number) => nextMeeting(upcoming(overlap, at, at + 26 * 60 * MIN, 'UTC'), at)?.ev.id;
eq(ol(Date.UTC(2026, 11, 21, 9, 50)), 'long', 'in a long meeting, one 10 minutes away does not take over');
eq(ol(Date.UTC(2026, 11, 21, 9, 56)), 'soon', 'but one 4 minutes away does');
const ovr = [{ id: 'c', events: [ev('s', '2026-12-14T10:00', 'PT15M', {
  rrule: 'FREQ=DAILY', location: 'https://acme.zoom.us/j/1',
  overrides: { '2026-12-21T10:00': { location: 'https://meet.google.com/xyz-abcd-efg', title: 'Moved to Meet' } },
})] }];
const ovn = nextMeeting(upcoming(ovr, NOW, NOW + 60 * MIN, 'UTC'), NOW)!;
eq([ovn.title, joinLinkOf(ovn.ev, ovn.occ.key)?.service], ['Moved to Meet', 'meet'], 'one date of a series with its own place joins by that place');
const huge = [{ id: 'h', events: Array.from({ length: 30000 }, (_, i) => ev(`e${i}`, '2026-12-21T10:00', 'PT30M')) }];
let tick = 0;
const t0 = Date.now();
const hugeList = upcoming(huge, NOW, NOW + 60 * MIN, 'UTC', () => (tick += 1));
ok(hugeList.length <= 2000 && Date.now() - t0 < 5000, `30,000 events: bounded by count and budget (${hugeList.length} kept)`);

H('reminders');
const rcal = [{ id: 'c', events: [
  ev('own', '2026-12-21T10:30', 'PT30M', { alarms: [{ before: 'PT15M' }, { before: 'P1D' }] }),
  ev('plain', '2026-12-21T10:00', 'PT30M'),
] }];
const rl = upcoming(rcal, NOW, NOW + 26 * 60 * MIN, 'UTC');
eq(reminders(rl, null).map((r) => [r.item.ev.id, r.before]), [['own', 1440], ['own', 15]], 'only the event\'s own: both its alarms, soonest due first; nothing for the plain one');
eq(reminders([{ ...rl[0], ev: { ...rl[0].ev, alarms: [{ before: 'PT0M' }] } }], null).map((r) => r.before), [0], 'an alarm at the start is kept');
eq(['PT0H0M', 'P0DT0H0M0S', 'PT0S', 'PT', 'P'].map((b) => reminders([{ ...rl[0], ev: { ...rl[0].ev, alarms: [{ before: b }] } }], null).map((r) => r.before)),
  [[0], [0], [0], [], []], 'any spelling of zero is at the start; an empty duration is no alarm');
eq(reminders(rl, 10).map((r) => [r.item.ev.id, r.before]).sort(), [['own', 15], ['own', 1440], ['plain', 10]].sort(),
  'with a 10-minute default: the plain event gets it, the event with alarms keeps its own');
const all = reminders(rl, 10);
const shownSet = new Set<string>();
const due0 = dueReminders(all, NOW, shownSet);
eq(due0.map((r) => [r.item.ev.id, r.before]), [['own', 1440], ['plain', 10]], 'at 9:55: the 10:00 meeting\'s reminder (missed while closed) and the day-early one are due');
for (const r of due0) shownSet.add(r.key);
eq(dueReminders(all, NOW + MIN, shownSet).length, 0, 'each only once');
eq(dueReminders(all, Date.UTC(2026, 11, 21, 10, 15), shownSet).map((r) => r.item.ev.id), ['own'], 'the 15-minute one at 10:15');
eq(dueReminders(all, Date.UTC(2026, 11, 21, 10, 31), new Set()).filter((r) => r.item.ev.id === 'own').length, 0, 'never once the meeting has started');
eq(reminders([{ ...rl[0], ev: { ...rl[0].ev, alarms: [{ before: 'garbage' }, null as never, { before: 'P30D' }] } }], null).length, 0,
  'unreadable or absurd alarms are ignored');

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
