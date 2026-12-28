#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail people rig.  node scripts/test-mail-people.ts
//
// mail/src/people.ts works out everyone the stored mail names, from the file
// alone, for the composer's autocomplete and the person pane. It reads names
// a stranger wrote, so this holds it to:
//
//   1. WHO: every address in From, To, Cc and Bcc (headers, not only the
//      summary), the viewer never among them, Trash, Spam and drafts left out;
//   2. NAMES: the viewer's own beats the sender's, which beats a third
//      party's; control and direction-override characters gone, long names
//      cut; a name written back into a field reads back as the same address;
//   3. ORDER: a word-start match before one inside a word, then frecency
//      weighted toward people the viewer wrote to;
//   4. THE PANE: a conversation's people, their other conversations, the
//      files they sent and their next calendar event, on the starter file;
//   5. SPEED: 20,000 messages, built once, rebuilt after an edit from cache.

import assert from 'node:assert';
import { buildMessage, summarize, parseAddressList, headerPeople, type Address } from '../mail/src/mime.ts';
import type { Folder, StoredMessage } from '../mail/src/model.ts';
import { buildThreads } from '../mail/src/thread.ts';
import {
  buildPeople, peopleOf, suggest, cleanName, addressText, HeaderCache, participants, personIn,
  conversationsWith, filesFrom, eventsWith, NAME_MAX,
} from '../mail/src/people.ts';
import { starterDoc } from '../mail/src/starter.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(a, b); } catch { same = false; }
  ok(same, same ? m : `${m}\n        got  ${JSON.stringify(a)}\n        want ${JSON.stringify(b)}`);
};
const H = (s: string) => console.log(`\n=== ${s} ===`);

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0);
const DAY = 86_400_000;
const ME: Address = { name: 'You', addr: 'you@example.com' };
let n = 0;
function msg(from: Address, to: Address[], at: number, extra: { cc?: Address[]; flags?: StoredMessage['flags']; att?: boolean; id?: string } = {}): StoredMessage {
  const id = extra.id ?? `m${++n}`;
  const raw = buildMessage({
    from, to, cc: extra.cc, subject: `s ${id}`, text: 'Body.\n', date: at, messageId: `${id}@example.com`,
    attachments: extra.att ? [{ filename: 'plan.pdf', type: 'application/pdf', bytes: new Uint8Array(1234) }] : undefined,
  });
  return { id, raw, sum: summarize(raw), flags: extra.flags ?? {}, labels: [], added: at };
}
const folder = (id: string, role: Folder['role'] | undefined, messages: StoredMessage[]): Folder => ({ id, name: id, role, messages });

// ───────────────────────────────────────────────────────────── who

H('every address the mail names, from the headers; the viewer is not a person');
{
  const ana: Address = { name: 'Ana Ruiz', addr: 'ana@example.org' };
  const ben: Address = { name: 'Ben Okafor', addr: 'ben@example.com' };
  const m1 = msg(ana, [ME], NOW - DAY, { cc: [ben] });
  eq(headerPeople(m1.raw).cc, [ben], 'headerPeople reads Cc with its name (the summary has no Cc)');
  const p = buildPeople([folder('in', 'inbox', [m1]), folder('sent', 'sent', [msg(ME, [ana], NOW)])], [], NOW);
  ok(p.me.has('you@example.com'), 'whoever wrote the mail in Sent is the viewer');
  ok(!p.by.has('you@example.com'), 'the viewer is not offered as a person');
  eq([...p.by.keys()].sort(), ['ana@example.org', 'ben@example.com'], 'From and Cc are both people');
  const a = p.by.get('ana@example.org')!;
  eq([a.received, a.sent, a.seen], [1, 1, 0], 'Ana: one from her, one from the viewer');
  eq(p.by.get('ben@example.com')!.seen, 1, 'Ben was copied beside the viewer');
  eq(a.lastSent, NOW, 'when the viewer last wrote to Ana');
  const given = buildPeople([folder('in', 'inbox', [msg({ name: 'Me Too', addr: 'me2@example.com' }, [ana], NOW)])], ['ME2@example.com'], NOW);
  eq(given.by.get('ana@example.org')?.sent, 1, 'a given address of the viewer (any case) makes its mail "sent"');
}

H('Trash, Spam and drafts do not make anyone known');
{
  const junk = { name: 'Totally Your Bank', addr: 'bank@example.net' };
  const p = buildPeople([
    folder('spam', 'spam', [msg(junk, [ME], NOW)]),
    folder('trash', 'trash', [msg({ name: 'Old', addr: 'old@example.net' }, [ME], NOW)]),
    folder('drafts', 'drafts', [msg(ME, [{ name: 'Draft', addr: 'draft@example.net' }], NOW, { flags: { draft: true } })]),
  ], ['you@example.com'], NOW);
  eq(p.list.length, 0, 'nobody');
}

// ───────────────────────────────────────────────────────────── names

H('names: the viewer\'s own beats the sender\'s, which beats a third party\'s');
{
  const addr = 'mira@example.org';
  const p = buildPeople([
    folder('in', 'inbox', [
      msg({ name: 'Mira K. (via a list)', addr: 'list@example.org' }, [ME, { name: 'Somebody Typed This', addr }], NOW - 1 * DAY),
      msg({ name: 'Mira Kovač', addr }, [ME], NOW - 3 * DAY),
    ]),
  ], ['you@example.com'], NOW);
  eq(p.by.get(addr)!.name, 'Mira Kovač', 'her own From name beats a newer third-party To name');
  const q = buildPeople([
    folder('in', 'inbox', [msg({ name: 'Mira Kovač', addr }, [ME], NOW)]),
    folder('sent', 'sent', [msg(ME, [{ name: 'Mira', addr }], NOW - 5 * DAY)]),
  ], [], NOW);
  eq(q.by.get(addr)!.name, 'Mira', 'what the viewer called her beats what she calls herself');
}

H('hostile names are made into plain text');
{
  eq(cleanName('Ana\u202Egnp.exe\u202C Ruiz'), 'Anagnp.exe Ruiz', 'right-to-left override and pop removed');
  eq(cleanName('A\u0000na\r\n Ruiz\u2066'), 'Ana Ruiz', 'controls and isolates removed, whitespace collapsed');
  eq(cleanName('<img src=x onerror=alert(1)>'), '<img src=x onerror=alert(1)>', 'markup stays text (it is shown with textContent)');
  eq(cleanName('"Ana"'), 'Ana', 'stray quotes');
  eq(cleanName('ana@example.org', 'ana@example.org'), '', 'a name that is only the address is no name');
  const long = cleanName('x'.repeat(500));
  ok(Array.from(long).length === NAME_MAX && long.endsWith('…'), `a 500-character name is cut to ${NAME_MAX}`);
  const p = buildPeople([folder('in', 'inbox', [msg({ name: `Evil\u202E${'y'.repeat(300)}`, addr: 'evil@example.net' }, [ME], NOW)])], ['you@example.com'], NOW);
  const e = p.by.get('evil@example.net')!;
  ok(!/[\u202a-\u202e]/.test(e.name) && Array.from(e.name).length <= NAME_MAX, 'the index holds only the cleaned name');
}

H('a name written into a field reads back as the same address');
{
  for (const [name, addr] of [
    ['Ana Ruiz', 'ana@example.org'], ['Ruiz, Ana', 'ana@example.org'], ['Ana "the boss" Ruiz', 'ana@example.org'],
    ['Back\\slash; semi', 'b@example.org'], ['', 'plain@example.org'], ['<script>', 'x@example.org'],
  ] as Array<[string, string]>) {
    eq(parseAddressList(addressText(name, addr)), [{ name, addr }], `round trip: ${JSON.stringify(name)}`);
  }
}

// ───────────────────────────────────────────────────────────── order

H('ranking: a word start first, then frecency weighted toward people the viewer wrote to');
{
  const wrote = { name: 'Anders Berg', addr: 'anders@example.org' };
  const wroteMe = { name: 'Anika Holm', addr: 'anika@example.org' };
  const inside = { name: 'Joanna Fry', addr: 'jo@example.org' };
  const p = buildPeople([
    folder('in', 'inbox', [msg(wroteMe, [ME], NOW - DAY), msg(wroteMe, [ME], NOW - DAY), msg(inside, [ME], NOW)]),
    folder('sent', 'sent', [msg(ME, [wrote], NOW - DAY)]),
  ], [], NOW);
  const s = suggest(p, 'an');
  eq(s.map((x) => x.person.addr), ['anders@example.org', 'anika@example.org', 'jo@example.org'],
    'one message to Anders outranks two from Anika; "Joanna" (inside a word) comes last');
  eq(s[0].nameAt, [0, 2], 'the match is placed for highlighting');
  eq(s[2].nameAt, [2, 4], 'inside a word too');
  eq(suggest(p, 'berg').map((x) => x.person.addr), ['anders@example.org'], 'a later word of the name');
  eq(suggest(p, 'example.org', 8).length, 3, 'the domain of the address');
  eq(suggest(p, '"an').length, 3, 'a leading quote is not part of the query');
  eq(suggest(p, 'an', 8, new Set(['anders@example.org'])).map((x) => x.person.addr)[0], 'anika@example.org', 'addresses already in the field are not offered');
  eq(suggest(p, '   '), [], 'nothing for nothing');
  eq(suggest(p, 'an', 1).length, 1, 'the limit');

  const old = buildPeople([
    folder('in', 'inbox', [msg({ name: 'Annie Old', addr: 'annie@example.org' }, [ME], NOW - 400 * DAY), msg({ name: 'Anton New', addr: 'anton@example.org' }, [ME], NOW - DAY)]),
    folder('sent', 'sent', [msg(ME, [{ name: 'Annie Old', addr: 'annie@example.org' }], NOW - 400 * DAY)]),
  ], [], NOW);
  eq(suggest(old, 'an')[0].person.addr, 'anton@example.org', 'a year-old exchange fades below last week\'s message');
}

// ─────────────────────────────────────────────────────────── the pane

H('the starter file: Ana, her other conversation, Ben\'s file, Ana\'s next event');
{
  const doc = starterDoc(NOW, 'UTC');
  const p = buildPeople(doc.folders, [], NOW);
  const ana = p.by.get('ana@example.org');
  ok(!!ana, 'Ana is known');
  eq(ana && [ana.name, ana.received, ana.sent], ['Ana Ruiz', 2, 1], 'two from Ana, one to her');
  const first = suggest(p, 'an')[0];
  eq(first?.person.addr, 'ana@example.org', 'typing "an" proposes Ana first');
  eq(first && addressText(first.person.name, first.person.addr), 'Ana Ruiz <ana@example.org>', 'and she is written as "Ana Ruiz <ana@example.org>"');
  const index = buildThreads(doc.folders);
  const lisbon = index.threads.find((t) => t.items[0].msg.sum.subject.startsWith('Lisbon'))!;
  const cache = new HeaderCache();
  eq(participants(lisbon.items, p, cache), ['ana@example.org', 'ben@example.com'], 'the Lisbon thread is with Ana, then Ben');
  eq(conversationsWith(ana!, index.of, lisbon.id).map((t) => t.items[0].msg.sum.subject), ['Invitation: Quarterly planning'],
    'Ana\'s other conversation: the invitation she was sent with the viewer');
  const ben = p.by.get('ben@example.com')!;
  eq(filesFrom(ben, doc.folders, cache).map((m) => m.sum.subject), ['Notes from Thursday'], 'the message Ben sent with a file');
  const ev = eventsWith(doc.calendars, 'ana@example.org', NOW, 'UTC');
  eq(ev.next?.ev.title, 'Quarterly review', 'Ana\'s next event, from the starter calendar');
  eq(ev.last, null, 'and none in the past');
  ok(eventsWith(doc.calendars, 'mei@example.org', NOW, 'UTC').next === null, 'Mei has none');
}

H('a conversation only Trash or Spam holds is still with someone');
{
  const stranger: Address = { name: 'Sam \u202EStranger', addr: 'sam@example.net' };
  const m = msg(stranger, [ME], NOW, { id: 'm-trash' });
  const folders = [folder('trash', 'trash', [m]), folder('sent', 'sent', [msg(ME, [{ name: 'Ana', addr: 'ana@example.org' }], NOW)])];
  const p = buildPeople(folders, [], NOW);
  ok(!p.by.has('sam@example.net'), 'Trash does not make Sam known');
  const th = buildThreads(folders).threads.find((t) => t.items[0].msg.id === 'm-trash')!;
  const cache = new HeaderCache();
  eq(participants(th.items, p, cache), ['sam@example.net'], 'but the conversation is with Sam');
  const sam = personIn('sam@example.net', th.items, p, cache);
  eq(sam && [sam.name, sam.sent, sam.received, sam.msgs], ['Sam Stranger', 0, 0, ['m-trash']], 'shown with this conversation\'s cleaned name and no counts');
  eq(personIn('you@example.com', th.items, p, cache), null, 'the viewer is never the person');
}

H('an address that would not read back as itself is not a person');
{
  const raw = 'From: "evil,boss"@example.net\r\nTo: you@example.com\r\nCc: Ana Ruiz <ana@example.org>\r\nSubject: x\r\nDate: Mon, 21 Dec 2026 10:00:00 +0000\r\n\r\nx\r\n';
  const odd: StoredMessage = { id: 'm-odd', raw, sum: summarize(raw), flags: {}, labels: [], added: NOW };
  const p = buildPeople([folder('in', 'inbox', [odd])], ['you@example.com'], NOW);
  eq([...p.by.keys()], ['ana@example.org'], 'no address with a separator or quote in it; the plain one beside it stays');
  for (const q of p.list) eq(parseAddressList(addressText(q.name, q.addr)).map((a) => a.addr), [q.addr], `${q.addr} reads back as one address`);
}

H('a series counts by occurrence: the next and the last');
{
  const doc = starterDoc(NOW, 'UTC');
  doc.calendars[0].events.push({
    id: 'e-x', uid: 'x@example', title: 'Standup', start: '2026-11-02T09:00', tz: 'UTC', dur: 'PT15M', allDay: false, seq: 0,
    rrule: 'FREQ=WEEKLY;BYDAY=MO', attendees: [{ addr: 'DEE@example.com', name: 'Dee', status: 'accepted' }],
  });
  const ev = eventsWith(doc.calendars, 'dee@example.com', NOW, 'UTC');
  eq(ev.next?.occ.wallStart, '2026-12-28T09:00', 'the next Monday after Monday 21 December, noon');
  eq(ev.last?.occ.wallStart, '2026-12-21T09:00', 'that morning\'s is the last (attendee address in any case)');
}

// ─────────────────────────────────────────────────────────── speed

H('20,000 messages: built once, rebuilt from cache, memoized by revision');
{
  const ppl: Address[] = Array.from({ length: 1500 }, (_, i) => ({ name: `Person ${i} Name`, addr: `p${i}@example${i % 7}.org` }));
  const inbox: StoredMessage[] = [], sent: StoredMessage[] = [];
  for (let i = 0; i < 20_000; i++) {
    const a = ppl[(i * 7919) % ppl.length], b = ppl[(i * 104729) % ppl.length];
    if (i % 5 === 0) sent.push(msg(ME, [a], NOW - (i % 900) * DAY, { cc: [b] }));
    else inbox.push(msg(a, [ME], NOW - (i % 900) * DAY, { cc: [b] }));
  }
  const store = { doc: { folders: [folder('in', 'inbox', inbox), folder('sent', 'sent', sent)] }, rev: 1 };
  let t0 = performance.now();
  const p1 = peopleOf(store, []);
  const first = performance.now() - t0;
  t0 = performance.now();
  const same = peopleOf(store, []);
  const hit = performance.now() - t0;
  ok(same === p1, 'the same revision gives the same index');
  store.rev++;
  inbox[0] = msg({ name: 'Newcomer', addr: 'new@example.org' }, [ME], NOW);
  t0 = performance.now();
  const p2 = peopleOf(store, []);
  const again = performance.now() - t0;
  ok(p2 !== p1 && p2.by.has('new@example.org'), 'a new revision is rebuilt and sees the change');
  t0 = performance.now();
  for (const q of ['p', 'pe', 'per', 'person 1', 'example3', 'zz']) suggest(p2, q);
  const typing = (performance.now() - t0) / 6;
  console.log(`        ${p2.list.length} people; first build ${first.toFixed(0)} ms, memo hit ${hit.toFixed(2)} ms, rebuild after an edit ${again.toFixed(0)} ms, a keystroke ${typing.toFixed(1)} ms`);
  ok(p2.list.length === 1501, 'everyone is indexed');
  ok(first < 4000, `the first build of 20,000 messages is under 4 s (${first.toFixed(0)} ms)`);
  ok(again < 400, `a rebuild re-reads only what changed: under 400 ms (${again.toFixed(0)} ms)`);
  ok(again < first, 'and is cheaper than the first build');
  ok(typing < 30, `a keystroke's suggestions take under 30 ms (${typing.toFixed(1)} ms)`);
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
