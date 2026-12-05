// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail: the invitation rules (mail/src/invite-core.ts).
//
//   node scripts/test-mail-invite.ts
//
// An invitation is mail from anyone. What this pins:
//   - a REQUEST for an event not in a calendar is offered, and nothing in the
//     document changes by reading it;
//   - an update or a cancellation changes a stored event only when it is from
//     the stored organiser, same UID, sequence not lower;
//   - the day beside the card is computed in the viewer's zone, whatever the
//     machine's zone, and marks only real overlaps.
import { buildMessage, parseMessage } from '../mail/src/mime.ts';
import { emptyDoc, type MailDoc } from '../mail/src/model.ts';
import { parseIcs, type CalEvent } from '../mail/src/ical.ts';
import { readInvitation, answerable, changes, dayAround, span } from '../mail/src/invite-core.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };

const ics = (o: { method: string; seq?: number; organizer?: string; uid?: string; start?: string; status?: string }) => [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN', `METHOD:${o.method}`,
  'BEGIN:VEVENT', `UID:${o.uid ?? 'ev-1@example.com'}`, 'DTSTAMP:20261201T080000Z',
  `DTSTART;TZID=Europe/Berlin:${o.start ?? '20261203T100000'}`, 'DURATION:PT1H',
  `SEQUENCE:${o.seq ?? 0}`, 'SUMMARY:Planning', ...(o.status ? [`STATUS:${o.status}`] : []),
  `ORGANIZER;CN=Chidi:mailto:${o.organizer ?? 'chidi@example.com'}`,
  'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:you@example.com',
  'END:VEVENT', 'END:VCALENDAR', '',
].join('\r\n');

const mail = (from: string, method: string, text: string) => parseMessage(buildMessage({
  from: { name: '', addr: from }, to: [{ name: '', addr: 'you@example.com' }], subject: 'x', text: 'x',
  calendar: { method, text },
}));

const withStored = (seq: number): MailDoc => {
  const d = emptyDoc();
  const ev = parseIcs(ics({ method: 'REQUEST', seq })).events[0];
  d.calendars[0].events.push(ev);
  return d;
};

console.log('=== a new request ===');
{
  const d = emptyDoc();
  const before = JSON.stringify(d);
  const inv = readInvitation(mail('chidi@example.com', 'REQUEST', ics({ method: 'REQUEST' })), d);
  ok(!!inv && inv.method === 'REQUEST' && inv.trusted && !inv.stored && !inv.newer, 'a request for an unknown event is offered');
  ok(inv?.event.title === 'Planning' && inv.event.tz === 'Europe/Berlin' && inv.event.start === '2026-12-03T10:00', 'the event is read as wall time plus zone');
  ok(JSON.stringify(d) === before, 'reading an invitation changes nothing in the document');
  ok(readInvitation(parseMessage(buildMessage({ from: { name: '', addr: 'a@example.com' }, to: [], subject: 's', text: 't' })), d) === null, 'a message with no calendar part has no invitation');
  ok(readInvitation(mail('a@example.com', 'REQUEST', 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n'), d) === null, 'a calendar part with no event has no invitation');
}

console.log('=== changes to a stored event ===');
{
  const d = withStored(1);
  const same = readInvitation(mail('chidi@example.com', 'REQUEST', ics({ method: 'REQUEST', seq: 1 })), d);
  ok(!!same?.stored && same.trusted && !same.newer, 'the same version from the organiser: trusted, not marked as an update');
  const upd = readInvitation(mail('chidi@example.com', 'REQUEST', ics({ method: 'REQUEST', seq: 2, start: '20261203T140000' })), d);
  ok(!!upd?.trusted && upd.newer, 'a higher sequence from the organiser is an update');
  const old = readInvitation(mail('chidi@example.com', 'REQUEST', ics({ method: 'REQUEST', seq: 0 })), d);
  ok(!!old && !old.trusted && /older version/.test(old.refusal), 'a lower sequence is refused, with the reason');
  const forged = readInvitation(mail('mallory@example.org', 'REQUEST', ics({ method: 'REQUEST', seq: 5 })), d);
  ok(!!forged && !forged.trusted && /not from the organiser/.test(forged.refusal), 'an update from another sender is refused, whatever its sequence');
  const claims = readInvitation(mail('mallory@example.org', 'REQUEST', ics({ method: 'REQUEST', seq: 5, organizer: 'mallory@example.org' })), d);
  ok(!!claims && !claims.trusted, 'naming yourself organiser in the new copy does not help: the STORED organiser decides');
  const other = readInvitation(mail('mallory@example.org', 'REQUEST', ics({ method: 'REQUEST', uid: 'other@example.org', organizer: 'mallory@example.org' })), d);
  ok(!!other && other.trusted && !other.stored, 'another UID is a different event, judged on its own');
}

console.log('=== cancellations ===');
{
  const d = withStored(1);
  const c = readInvitation(mail('chidi@example.com', 'CANCEL', ics({ method: 'CANCEL', seq: 2, status: 'CANCELLED' })), d);
  ok(!!c && c.method === 'CANCEL' && c.trusted && !!c.stored, 'a cancellation from the organiser is offered');
  const f = readInvitation(mail('mallory@example.org', 'CANCEL', ics({ method: 'CANCEL', seq: 9, status: 'CANCELLED' })), d);
  ok(!!f && !f.trusted, 'a cancellation from another sender is refused');
  const stale = readInvitation(mail('chidi@example.com', 'CANCEL', ics({ method: 'CANCEL', seq: 0, status: 'CANCELLED' })), d);
  ok(!!stale && !stale.trusted, 'a cancellation older than the stored copy is refused');
  const none = readInvitation(mail('chidi@example.com', 'CANCEL', ics({ method: 'CANCEL', status: 'CANCELLED' })), emptyDoc());
  ok(!!none && !none.trusted && /not in your calendar/.test(none.refusal), 'a cancellation of an unknown event offers nothing');
  ok(d.calendars[0].events.length === 1, 'none of this removed the stored event');
}

console.log('=== what no message may change ===');
{
  const own = withStored(0);
  delete own.calendars[0].events[0].organizer;
  for (const method of ['REQUEST', 'CANCEL']) {
    const inv = readInvitation(mail('chidi@example.com', method, ics({ method, seq: 9 })), own);
    ok(!!inv?.stored && !inv.trusted && /no organiser/.test(inv.refusal), `${method}: an event with no organiser cannot be changed by mail`);
  }
  const taken = readInvitation(mail('chidi@example.com', 'REQUEST', ics({ method: 'REQUEST', seq: 2, organizer: 'mallory@example.org' })), withStored(1));
  ok(!!taken && !taken.trusted && /different organiser/.test(taken.refusal), 'the organiser cannot be handed to someone else by mail');
  const oneDate = (method: string) => ics({ method, seq: 2 }).replace('SUMMARY:', 'RECURRENCE-ID;TZID=Europe/Berlin:20261203T100000\r\nSUMMARY:');
  const series = withStored(1);
  series.calendars[0].events[0].rrule = 'FREQ=WEEKLY';
  for (const method of ['REQUEST', 'CANCEL']) {
    const inv = readInvitation(mail('chidi@example.com', method, oneDate(method)), series);
    ok(!!inv?.stored && !inv.trusted && /one date/.test(inv.refusal), `${method} for one date does not change or remove the whole series`);
  }
  // Two copies: the first would allow it, the second (somebody else's) not.
  const two = withStored(1);
  two.calendars.push({ ...two.calendars[0], id: 'c-2', events: [{ ...two.calendars[0].events[0], id: 'e-2', organizer: { addr: 'dana@example.com', name: '' } }] });
  const both = readInvitation(mail('chidi@example.com', 'CANCEL', ics({ method: 'CANCEL', seq: 2 })), two);
  ok(!!both && !both.trusted, 'every stored copy must allow a change, not only the first');
  const counter = readInvitation(mail('chidi@example.com', 'COUNTER', ics({ method: 'COUNTER' })), emptyDoc());
  ok(!!counter && !answerable(counter), 'a counter-proposal is not something to accept');
  const request = readInvitation(mail('chidi@example.com', 'REQUEST', ics({ method: 'REQUEST' })), emptyDoc());
  ok(!!request && answerable(request), 'an invitation is');
}

console.log('=== what would change ===');
{
  const a = parseIcs(ics({ method: 'REQUEST', seq: 1 })).events[0];
  const b = parseIcs(ics({ method: 'REQUEST', seq: 2, start: '20261203T140000' })).events[0];
  ok(JSON.stringify(changes(a, b)) === JSON.stringify([{ key: 'start', from: '2026-12-03T10:00', to: '2026-12-03T14:00' }]), `only what differs is listed, not the version or the id (${JSON.stringify(changes(a, b))})`);
  ok(changes(a, { ...a, id: 'other', seq: 9, stamp: 'x', exdates: [], location: '' }).length === 0, 'an absent field, an empty one and an empty list are the same');
  ok(changes({ ...a, notes: 'my own note' }, a).some((c) => c.key === 'notes' && c.from === 'my own note' && c.to === ''), 'a note the person added, which the update would lose, is listed');
  ok(changes({ ...a, futureField: 1 } as CalEvent, a).some((c) => c.key === 'futureField'), 'so is a field this version does not know');
  ok(changes(a, { ...a, attendees: [...(a.attendees ?? []), { addr: 'new@example.com', name: '', status: 'needs-action' }] }).some((c) => c.key === 'attendees' && c.to.includes('new@example.com')), 'and a change in who is invited');
  const answered = { ...a, attendees: (a.attendees ?? []).map((x) => ({ ...x, status: 'accepted' as const })) };
  ok(changes(answered, a).length === 0, 'but an answer is not a change to the event');
}

console.log('=== the method ===');
{
  const d = emptyDoc();
  const inv = readInvitation(mail('chidi@example.com', 'REQUEST', ics({ method: 'CANCEL', status: 'CANCELLED' })), d);
  ok(inv?.method === 'REQUEST', 'the MIME part\'s method is the one used when it and the calendar disagree');
  const r = readInvitation(mail('you@example.com', 'REPLY', ics({ method: 'REPLY' })), withStored(0));
  ok(!!r && r.method === 'REPLY' && r.trusted, 'a reply is read as a reply (it is never applied to the event)');
}

console.log('=== the day beside the card ===');
{
  const ev = (o: Partial<CalEvent>): CalEvent => ({ id: o.uid ?? 'x', uid: 'u', title: 't', start: '2026-12-03T10:00', tz: 'Europe/Berlin', dur: 'PT1H', allDay: false, seq: 0, ...o });
  const d = emptyDoc();
  d.calendars[0].events.push(
    ev({ uid: 'a', title: 'Overlaps', start: '2026-12-03T10:30', dur: 'PT1H' }),
    ev({ uid: 'b', title: 'Touches', start: '2026-12-03T11:00', dur: 'PT30M' }),
    ev({ uid: 'c', title: 'Earlier', start: '2026-12-03T08:00', dur: 'PT30M' }),
    ev({ uid: 'd', title: 'Other day', start: '2026-12-04T10:00' }),
    ev({ uid: 'e', title: 'Tokyo', start: '2026-12-03T18:30', tz: 'Asia/Tokyo', dur: 'PT30M' }),          // 10:30 Berlin
    ev({ uid: 'f', title: 'Holiday', start: '2026-12-03', tz: '', dur: 'P1D', allDay: true }),
    ev({ uid: 'g', title: 'Weekly', start: '2026-11-05T09:00', dur: 'PT30M', rrule: 'FREQ=WEEKLY;BYDAY=TH' }),
    ev({ uid: 'inv', title: 'The invitation itself', start: '2026-12-03T10:00' }),
  );
  const inv = ev({ uid: 'inv', title: 'Planning' });
  const day = dayAround(d, inv, 'Europe/Berlin');
  const by = (t: string) => day.find((x) => x.title === t);
  ok(day.map((x) => x.title).join(',') === 'Holiday,Earlier,Weekly,Overlaps,Tokyo,Touches', `that day's events in order, all-day first, the invitation's own copy left out (${day.map((x) => x.title).join(',')})`);
  ok(by('Overlaps')!.clash && by('Tokyo')!.clash, 'an overlap is marked, including one stored in another zone');
  ok(!by('Touches')!.clash && !by('Earlier')!.clash && !by('Weekly')!.clash, 'an event that only touches the end, or sits elsewhere in the day, is not');
  ok(!by('Holiday')!.clash, 'an all-day event is never an overlap');
  const tokyo = dayAround(d, inv, 'Asia/Tokyo').map((x) => x.title).join(',');
  ok(tokyo === 'Holiday,Earlier,Weekly,Overlaps,Tokyo,Touches', `from Tokyo the invitation is at 18:00 on the 3rd, and that day holds the same events (${tokyo})`);
  const la = dayAround(d, inv, 'America/Los_Angeles').map((x) => x.title).join(',');
  ok(la === 'Holiday,Weekly,Overlaps,Tokyo,Touches', `from Los Angeles it is 01:00 on the 3rd: the 08:00 Berlin event belongs to the day before there and is left out (${la})`);
  const s = span(inv, 'America/Los_Angeles');
  ok(s.start === Date.UTC(2026, 11, 3, 9, 0) && s.end === Date.UTC(2026, 11, 3, 10, 0), 'the span is the event\'s own instants, whoever views it');
  const fl = span(ev({ tz: '' }), 'Asia/Tokyo');
  ok(fl.start === Date.UTC(2026, 11, 3, 1, 0), 'a floating event is at its clock time in the viewer\'s zone');
  const many = emptyDoc();
  for (let i = 0; i < 500; i++) many.calendars[0].events.push(ev({ uid: `m${i}`, start: '2026-12-03T10:00' }));
  const t0 = performance.now();
  const capped = dayAround(many, inv, 'Europe/Berlin');
  ok(capped.length <= 540 && performance.now() - t0 < 500, `a day with 500 events stays bounded (${capped.length} entries, ${Math.round(performance.now() - t0)} ms)`);
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
