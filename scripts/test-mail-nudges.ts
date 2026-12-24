#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail follow-up nudges rig.  node scripts/test-mail-nudges.ts
//
// mail/src/nudges.ts decides which conversations are waiting on someone:
//
//   - WAITING ON THEM: the newest message is mine, to a person, at least 3
//     calendar days old (in the viewer's zone), with nothing newer from anyone;
//   - WAITING ON ME: the newest message is from a person, to me in To, asks
//     something, is still in the Inbox, unanswered, at least 5 days old;
//   - never a newsletter or a machine (List-Id, List-Unsubscribe,
//     Auto-Submitted, Precedence bulk, noreply), never past 30 days;
//   - a dismissal is kept per conversation (root Message-ID) and holds as the
//     conversation grows; the file's `nudges` field is repaired and reported
//     like every other (model.ts), and an older field set survives.
//
// The messages are real sources built by buildMessage and summarized by
// summarize, so the rows run on what the app would store.

import { buildMessage, summarize } from '../mail/src/mime.ts';
import type { Folder, MailDoc, StoredMessage } from '../mail/src/model.ts';
import { parseDoc, emptyDoc } from '../mail/src/model.ts';
import { buildThreads } from '../mail/src/thread.ts';
import {
  findNudges, calendarDays, conversationKey, dismissedKeys, addDismissal, myAddresses, automated, asks, robotAddress,
  type NudgeOptions,
} from '../mail/src/nudges.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);

const ME = 'you@example.com';
const NOW = Date.UTC(2026, 11, 21, 15, 0, 0);          // Mon 21 Dec 2026 15:00 UTC
const DAY = 86_400_000;
interface Spec {
  id: string; from?: string; to?: string[]; cc?: string[]; subject?: string; text?: string; at: number
  mid?: string; irt?: string; refs?: string[]; flags?: StoredMessage['flags']; head?: string
}
function msg(s: Spec): StoredMessage {
  const raw = (s.head ?? '') + buildMessage({
    from: { name: '', addr: s.from ?? 'ana@example.org' },
    to: (s.to ?? [ME]).map((addr) => ({ name: '', addr })),
    cc: s.cc?.map((addr) => ({ name: '', addr })),
    subject: s.subject ?? 'Plans', text: s.text ?? 'Can you make Friday?\n', date: s.at,
    messageId: s.mid ?? `${s.id}@example.com`, inReplyTo: s.irt, references: s.refs,
  });
  return { id: s.id, raw, sum: summarize(raw), flags: s.flags ?? {}, labels: [], added: s.at };
}
const folder = (role: Folder['role'], messages: StoredMessage[]): Folder => ({ id: `f-${role}`, name: String(role), role, messages });
function box(inbox: StoredMessage[], sent: StoredMessage[] = [], archive: StoredMessage[] = [], trash: StoredMessage[] = []): Folder[] {
  return [folder('inbox', inbox), folder('sent', sent), folder('archive', archive), folder('drafts', []), folder('trash', trash)];
}
const opts = (o: Partial<NudgeOptions> = {}): NudgeOptions => ({ now: NOW, tz: 'UTC', me: new Set([ME]), dismissed: new Set(), ...o });
const run = (folders: Folder[], o: Partial<NudgeOptions> = {}) => findNudges(buildThreads(folders), opts(o));
const mine = (id: string, at: number, extra: Partial<Spec> = {}) => msg({ id, from: ME, to: ['ana@example.org'], text: 'Here is the draft.\n', at, ...extra });

// ───────────────────────────────────────────────────────── waiting on them

H('waiting on them: mail I sent that got no answer');
{
  const n = run(box([], [mine('s1', NOW - 5 * DAY)]));
  ok(n.length === 1 && n[0].kind === 'sent' && n[0].days === 5, `a 5-day-old sent message is nudged, 5 days (${JSON.stringify(n.map((x) => [x.kind, x.days]))})`);
}
{
  const a = mine('s1', NOW - 6 * DAY, { mid: 's1@x' });
  const r = msg({ id: 'r1', mid: 'r1@x', irt: 's1@x', refs: ['s1@x'], at: NOW - 5 * DAY, text: 'Thanks, looks good.\n' });
  const n = run(box([r], [a]));
  ok(!n.some((x) => x.kind === 'sent'), 'my sent mail with a later reply is not nudged as waiting on them');
  ok(n.length === 0, 'and the reply (no question in it) is not nudged as waiting on me either');
}
{
  ok(run(box([], [mine('s1', NOW - 2 * DAY)])).length === 0, '2 days: not yet');
  ok(run(box([], [mine('s1', NOW - 3 * DAY)])).length === 1, '3 days: nudged (the default threshold)');
  ok(run(box([], [mine('s1', NOW - 3 * DAY)]), { sentDays: 4 }).length === 0, 'with sentDays 4, 3 days is not yet');
  ok(run(box([], [mine('s1', NOW - 30 * DAY)])).length === 1, '30 days: still nudged');
  ok(run(box([], [mine('s1', NOW - 31 * DAY)])).length === 0, '31 days: past the window, an old archive does not nudge');
}
{
  ok(run(box([], [mine('s1', NOW - 5 * DAY, { to: ['no-reply@shop.example'] })])).length === 0, 'mail to a noreply address is not nudged');
  ok(run(box([], [mine('s1', NOW - 5 * DAY, { to: [ME] })])).length === 0, 'a note to myself is not nudged');
  ok(run(box([], [mine('s1', NOW - 5 * DAY, { to: [ME, 'bo@example.org'] })])).length === 1, 'to me and a person: nudged');
  ok(run(box([], [mine('s1', NOW - 5 * DAY, { flags: { draft: true } })])).length === 0, 'a draft is not sent mail');
  ok(run(box([], [], [], [mine('s1', NOW - 5 * DAY)])).length === 0, 'mail in Trash is not nudged');
}
{
  // in Sent even when my address is not known yet: Sent is mine by where it is filed
  const n = run(box([], [mine('s1', NOW - 5 * DAY)]), { me: new Set() });
  ok(n.length === 1 && n[0].kind === 'sent', 'mail filed in Sent is mine even with no address set');
  const me = myAddresses({ ...emptyDoc(), folders: box([], [mine('s1', NOW - 5 * DAY, { from: 'Me@Example.com' })]) }, '');
  ok(me.has('me@example.com'), `my addresses include Sent's senders, lower case (${[...me]})`);
}

// ─────────────────────────────────────────────────────────── waiting on me

H('waiting on me: a question to me left unanswered');
const ask = (id: string, at: number, extra: Partial<Spec> = {}) => msg({ id, at, ...extra });
{
  const n = run(box([ask('q1', NOW - 6 * DAY)]));
  ok(n.length === 1 && n[0].kind === 'received' && n[0].days === 6, `a 6-day-old question to me is nudged (${JSON.stringify(n.map((x) => [x.kind, x.days]))})`);
  ok(run(box([ask('q1', NOW - 4 * DAY)])).length === 0, '4 days: not yet (default 5)');
  ok(run(box([ask('q1', NOW - 5 * DAY)])).length === 1, '5 days: nudged');
  ok(run(box([ask('q1', NOW - 6 * DAY, { text: 'FYI, the report is attached.\n', subject: 'Report' })])).length === 0, 'no question and no request: not nudged');
  ok(run(box([ask('q1', NOW - 6 * DAY, { text: 'Please send the numbers.\n' })])).length === 1, '"please": a request, nudged');
  ok(run(box([ask('q1', NOW - 6 * DAY, { to: ['team@example.com'], cc: [ME] })])).length === 0, 'me only in Cc: not nudged');
  ok(run(box([ask('q1', NOW - 6 * DAY, { flags: { answered: true } })])).length === 0, 'answered elsewhere (the Answered flag): not nudged');
  ok(run(box([], [], [ask('q1', NOW - 6 * DAY)])).length === 0, 'archived: not nudged');
  ok(run(box([ask('q1', NOW - 6 * DAY)]), { me: new Set() }).length === 0, 'with no address of mine known, nothing waits on me');
}
{
  const q = ask('q1', NOW - 9 * DAY, { mid: 'q1@x' });
  const re = mine('a1', NOW - 8 * DAY, { mid: 'a1@x', irt: 'q1@x', refs: ['q1@x'] });
  const n = run(box([q], [re]));
  ok(n.length === 1 && n[0].kind === 'sent', `once I answered, it waits on them, not on me (${n.map((x) => x.kind)})`);
}

H('newsletters and machines are never nudged');
{
  const cases: Array<[string, Partial<Spec>]> = [
    ['List-Id', { head: 'List-Id: Weekly <weekly.example>\r\n' }],
    ['List-Unsubscribe', { head: 'List-Unsubscribe: <mailto:leave@weekly.example>\r\n' }],
    ['Auto-Submitted: auto-generated', { head: 'Auto-Submitted: auto-generated\r\n' }],
    ['Precedence: bulk', { head: 'Precedence: bulk\r\n' }],
    ['a noreply sender', { from: 'noreply@service.example' }],
    ['a notifications sender', { from: 'notifications@service.example' }],
  ];
  for (const [what, extra] of cases) {
    const m = ask('q1', NOW - 6 * DAY, { subject: 'Your weekly digest: what did you miss?', ...extra });
    ok(automated(m) && run(box([m])).length === 0, `${what}: never nudged`);
  }
  {
    // my reply to a mailing-list post: the list address is not noreply-style, but nobody owes me an answer
    const post = msg({ id: 'l1', from: 'bo@example.org', to: ['dev@lists.example.org'], mid: 'l1@x', at: NOW - 9 * DAY, head: 'List-Id: Dev <dev.lists.example.org>\r\n' });
    const re = mine('l2', NOW - 5 * DAY, { to: ['dev@lists.example.org'], mid: 'l2@x', irt: 'l1@x', refs: ['l1@x'] });
    ok(run(box([post], [re])).length === 0, 'my reply to a list conversation is not nudged as waiting on them');
    const robot = msg({ id: 'b1', from: 'billing@shop.example', mid: 'b1@x', at: NOW - 9 * DAY, head: 'Auto-Submitted: auto-generated\r\n' });
    const re2 = mine('b2', NOW - 5 * DAY, { to: ['billing@shop.example'], mid: 'b2@x', irt: 'b1@x', refs: ['b1@x'] });
    ok(run(box([robot], [re2])).length === 0, 'nor my reply to a machine\'s mail');
  }
  ok(!automated(ask('q1', NOW - 6 * DAY, { head: 'Auto-Submitted: no\r\n' })), 'Auto-Submitted: no is a person');
  ok(!robotAddress('noreen@example.org') && robotAddress('do-not-reply@x.example') && robotAddress('NoReply+abc@x.example'), 'noreply is the local part, not any name starting "no"');
  ok(asks('Are we on?') && asks('Could you look') && !asks('Thanks for lunch.'), 'what asks something');
}

// ──────────────────────────────────────────────────────────── days, zones

H('days are calendar days in the viewer\'s zone');
{
  const late = Date.UTC(2026, 11, 20, 23, 50);
  ok(calendarDays(late, Date.UTC(2026, 11, 21, 0, 10), 'UTC') === 1, '23:50 to 00:10 is one day, as a person counts');
  ok(calendarDays(late, Date.UTC(2026, 11, 21, 0, 10), 'America/Los_Angeles') === 0, 'and the same instants are one day in Los Angeles (both on the 20th there)');
  // sent 14:00 UTC on the 17th, now 15:00 UTC on the 21st: 4 days in UTC; in Tokyo, 23:00 on the 17th to 00:00 on the 22nd, 5 days
  const at = Date.UTC(2026, 11, 17, 14, 0);
  ok(run(box([], [mine('s1', at)]), { sentDays: 5 }).length === 0, 'in UTC: 4 calendar days, not yet nudged at 5');
  ok(run(box([], [mine('s1', at)]), { sentDays: 5, tz: 'Asia/Tokyo' }).length === 1, 'in Tokyo the same instants are 5 calendar days (it is already the 22nd there): nudged');
}

// ─────────────────────────────────────────────────────────── dismissals

H('a dismissal is per conversation and stays');
{
  const a = mine('s1', NOW - 10 * DAY, { mid: 's1@x' });
  const index = buildThreads(box([], [a]));
  const key = conversationKey(index.threads[0]);
  ok(key === 's1@x', `the key is the root Message-ID (${key})`);
  const doc: MailDoc = { ...emptyDoc(), folders: box([], [a]) };
  addDismissal(doc, key);
  addDismissal(doc, key);
  ok(JSON.stringify(doc.nudges) === JSON.stringify({ dismissed: ['s1@x'] }), `dismissing twice keeps one entry (${JSON.stringify(doc.nudges)})`);
  ok(findNudges(buildThreads(doc.folders), opts({ dismissed: dismissedKeys(doc) })).length === 0, 'dismissed: not nudged');
  // the conversation grows: they answer, I write again, it goes quiet again: still dismissed
  const r = msg({ id: 'r1', mid: 'r1@x', irt: 's1@x', refs: ['s1@x'], at: NOW - 9 * DAY, text: 'Hmm.\n' });
  const b = mine('s2', NOW - 8 * DAY, { mid: 's2@x', irt: 'r1@x', refs: ['s1@x', 'r1@x'] });
  doc.folders = box([r], [a, b]);
  ok(findNudges(buildThreads(doc.folders), opts({ dismissed: dismissedKeys(doc) })).length === 0, 'a dismissed conversation stays dismissed as it grows');
  // a file holding only the later messages (the root is gone) has the same key
  const partial = buildThreads(box([r], [b]));
  ok(conversationKey(partial.threads[0]) === 's1@x', 'without the root message, the key is still the root Message-ID (from References)');
  // the dismissal is in the file and survives a save and a reopen
  const back = parseDoc(JSON.stringify(doc));
  ok(back.ok && dismissedKeys(back.doc).has('s1@x') && back.repaired.length === 0, `round trip keeps the dismissal with nothing repaired (${back.ok ? back.repaired : back.err})`);
  // others are untouched
  const other = mine('s9', NOW - 5 * DAY, { mid: 's9@x' });
  doc.folders = box([r], [a, b, other]);
  const left = findNudges(buildThreads(doc.folders), opts({ dismissed: dismissedKeys(doc) }));
  ok(left.length === 1 && left[0].key === 's9@x', 'another conversation is still nudged');
}

// ─────────────────────────────────────────────────────────── the format

H('doc.nudges in the file: repaired, reported, additive');
{
  const base = JSON.parse(JSON.stringify(emptyDoc()));
  const read = (nudges: unknown) => { const d = { ...base }; if (nudges !== undefined) d.nudges = nudges; return parseDoc(JSON.stringify(d)); };
  const absent = read(undefined);
  ok(absent.ok && !('nudges' in absent.doc) && absent.repaired.length === 0, 'absent stays absent, nothing reported');
  const bad = read('yes');
  ok(bad.ok && !('nudges' in bad.doc) && bad.repaired.some((r) => r.startsWith('nudges')), `not an object: dropped and reported (${bad.ok && bad.repaired})`);
  const mixed = read({ dismissed: ['a@x', 7, 'a@x', '', 'b@x'], snoozedUntil: { 'c@x': 1 } });
  ok(mixed.ok && JSON.stringify(mixed.doc.nudges) === JSON.stringify({ snoozedUntil: { 'c@x': 1 }, dismissed: ['a@x', 'b@x'] }),
    `non-text, empty and repeated entries dropped, an unknown field kept (${mixed.ok && JSON.stringify(mixed.doc.nudges)})`);
  ok(mixed.ok && mixed.repaired.some((r) => r.includes('nudges.dismissed: dropped 3')), `and reported (${mixed.ok && mixed.repaired})`);
  const notList = read({ dismissed: 'a@x' });
  ok(notList.ok && JSON.stringify(notList.doc.nudges) === JSON.stringify({ dismissed: [] }) && notList.repaired.some((r) => r.startsWith('nudges.dismissed')), 'dismissed not a list: read as empty, reported');
  const evil = read(JSON.parse('{"dismissed":["a@x"],"__proto__":{"polluted":1}}'));
  ok(evil.ok && !({} as Record<string, unknown>).polluted && !Object.hasOwn(evil.doc.nudges as object, '__proto__'), 'a __proto__ key beside dismissed is dropped');
  // adding a dismissal keeps a newer build's field
  const doc = mixed.ok ? mixed.doc : emptyDoc();
  addDismissal(doc, 'z@x');
  ok(JSON.stringify(doc.nudges) === JSON.stringify({ snoozedUntil: { 'c@x': 1 }, dismissed: ['a@x', 'b@x', 'z@x'] }), 'a new dismissal keeps the field a newer build wrote');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
