#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail conversations and search rig.  node scripts/test-mail-thread.ts
//
// Two pure modules decide what a person sees in the list, and both read mail
// a stranger wrote:
//
//   1. mail/src/thread.ts: WHICH MESSAGES ARE ONE CONVERSATION. By reference
//      chain only (never by subject), the same way whatever folder a message
//      is filed in, with Trash and Spam kept apart so deleted mail never
//      reappears inside a thread and junk cannot join one by quoting its id.
//   2. mail/src/search.ts: WHAT A QUERY MATCHES. Every operator, negation,
//      phrases, day edges in a stated zone, and the body index.
//   3. THE SHORTCUTS THAT KEEP IT FAST must give what the slow way gives: an
//      archive patches the conversations (moveInThreads) only when a rebuild
//      would make exactly the same ones, and search as you type narrows the
//      last results (narrows) only when no new match can be outside them.
//
// The messages are real sources built by buildMessage and summarized by
// summarize, so the rows run on what the app would store.

import assert from 'node:assert';
import { buildMessage, summarize } from '../mail/src/mime.ts';
import type { Folder, Label, StoredMessage } from '../mail/src/model.ts';
import { buildThreads, threadsIn, threadsLabelled, threadUnread, threadStarred, moveInThreads, type ThreadIndex } from '../mail/src/thread.ts';
import { parseQuery, matches, dayStart, bodyText, narrows, type MatchContext } from '../mail/src/search.ts';
import { starterMail } from '../mail/src/mailstarter.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(a, b); } catch { same = false; }
  ok(same, same ? m : `${m}\n        got  ${JSON.stringify(a)}\n        want ${JSON.stringify(b)}`);
};
const H = (s: string) => console.log(`\n=== ${s} ===`);

const T0 = Date.UTC(2026, 10, 30, 12, 0, 0);          // Mon 30 Nov 2026 12:00 UTC
const HOUR = 3600_000;
interface Spec {
  id: string; from?: string; name?: string; to?: string; subject?: string; text?: string; at?: number
  mid?: string; irt?: string; refs?: string[]; flags?: StoredMessage['flags']; labels?: string[]; att?: boolean; cal?: boolean
}
function msg(s: Spec): StoredMessage {
  const raw = buildMessage({
    from: { name: s.name ?? '', addr: s.from ?? 'ana@example.org' },
    to: [{ name: '', addr: s.to ?? 'you@example.com' }],
    subject: s.subject ?? 'Hello', text: s.text ?? 'Body.\n', date: s.at ?? T0,
    messageId: s.mid ?? `${s.id}@example.com`, inReplyTo: s.irt, references: s.refs,
    attachments: s.att ? [{ filename: 'a.txt', type: 'text/plain', bytes: new Uint8Array([104, 105]) }] : undefined,
    calendar: s.cal ? { method: 'REQUEST', text: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n' } : undefined,
  });
  return { id: s.id, raw, sum: summarize(raw), flags: s.flags ?? {}, labels: s.labels ?? [], added: T0 };
}
const folder = (id: string, role: Folder['role'] | undefined, messages: StoredMessage[], name = id): Folder => ({ id, name, role, messages });
const ids = (list: Array<{ msg: StoredMessage }>) => list.map((x) => x.msg.id);

// ───────────────────────────────────────────────────────────── threading

H('a chain is one conversation, oldest first');
{
  const a = msg({ id: 'a', mid: 'a@x', at: T0 });
  const b = msg({ id: 'b', mid: 'b@x', irt: 'a@x', refs: ['a@x'], at: T0 + HOUR });
  const c = msg({ id: 'c', mid: 'c@x', irt: 'b@x', refs: ['a@x', 'b@x'], at: T0 + 2 * HOUR });
  const ix = buildThreads([folder('in', 'inbox', [c, a, b])]);
  eq(ix.threads.length, 1, 'three messages joined by References are one thread');
  eq(ids(ix.threads[0].items), ['a', 'b', 'c'], 'its messages are oldest first, whatever order they are stored in');
  eq(ix.threads[0].id, 'a', 'the thread is named after its oldest message');
  eq(ix.threads[0].latest, T0 + 2 * HOUR, 'and dated by its newest');
  ok(ix.of.get('b') === ix.threads[0], 'every message id leads to its thread');
}

H('In-Reply-To alone is enough');
{
  const a = msg({ id: 'a', mid: 'a@x' });
  const b = msg({ id: 'b', mid: 'b@x', irt: 'a@x', at: T0 + HOUR });
  eq(buildThreads([folder('in', 'inbox', [a, b])]).threads.length, 1, 'a reply with In-Reply-To and no References joins its parent');
}

H('a missing middle message does not break the thread');
{
  const a = msg({ id: 'a', mid: 'a@x' });
  // b@x was never received; c names it and a
  const c = msg({ id: 'c', mid: 'c@x', irt: 'b@x', refs: ['a@x', 'b@x'], at: T0 + 2 * HOUR });
  // d names only the missing b
  const d = msg({ id: 'd', mid: 'd@x', irt: 'b@x', refs: ['b@x'], at: T0 + 3 * HOUR });
  const ix = buildThreads([folder('in', 'inbox', [a, c, d])]);
  eq(ix.threads.length, 1, 'two replies that both name a message the file does not hold are still one thread');
  eq(ids(ix.threads[0].items), ['a', 'c', 'd'], 'with the messages that are here');
}

H('the same subject is not the same conversation');
{
  const a = msg({ id: 'a', mid: 'a@x', subject: 'Invoice', from: 'ana@example.org' });
  const b = msg({ id: 'b', mid: 'b@x', subject: 'Invoice', from: 'ben@example.com', at: T0 + HOUR });
  const c = msg({ id: 'c', mid: 'c@x', subject: 'Re: Invoice', from: 'mei@example.org', at: T0 + 2 * HOUR });
  const ix = buildThreads([folder('in', 'inbox', [a, b, c])]);
  eq(ix.threads.length, 3, 'three messages with one subject and no references are three threads');
  eq(ix.threads.map((t) => t.id), ['c', 'b', 'a'], 'threads are newest first');
}

H('a message with no Message-ID stands alone');
{
  const a = msg({ id: 'a' }); a.sum.msgid = '';
  const b = msg({ id: 'b' }); b.sum.msgid = '';
  eq(buildThreads([folder('in', 'inbox', [a, b])]).threads.length, 2, 'two messages without ids are never joined to each other');
}

H('threads are the same whatever folder a message is filed in');
{
  const a = msg({ id: 'a', mid: 'a@x' });
  const b = msg({ id: 'b', mid: 'b@x', irt: 'a@x', refs: ['a@x'], from: 'you@example.com', at: T0 + HOUR });
  const c = msg({ id: 'c', mid: 'c@x', irt: 'b@x', refs: ['a@x', 'b@x'], at: T0 + 2 * HOUR });
  const other = msg({ id: 'o', mid: 'o@x', at: T0 + 5 * HOUR });
  const folders = [folder('in', 'inbox', [a, other]), folder('sent', 'sent', [b]), folder('arch', 'archive', [c])];
  const ix = buildThreads(folders);
  eq(ix.threads.length, 2, 'inbox, sent and archive copies of one exchange are one thread');
  const inbox = threadsIn(ix, 'in');
  eq(inbox.map((t) => ids(t.items)), [['o'], ['a', 'b', 'c']], 'the inbox lists the thread with its messages from Sent and Archive too');
  eq(threadsIn(ix, 'sent').map((t) => ids(t.items)), [['a', 'b', 'c']], 'and Sent lists the same thread, whole');
  eq(ix.threads[1].items.map((x) => x.folder.id), ['in', 'sent', 'arch'], 'each message remembers the folder it is in');
  const moved = buildThreads([folder('in', 'inbox', [other]), folder('sent', 'sent', [b]), folder('arch', 'archive', [c, a])]);
  eq(moved.threads.map((t) => ids(t.items)), ix.threads.map((t) => ids(t.items)), 'moving a message to another folder changes no thread');
}

H('Trash and Spam are kept apart');
{
  const a = msg({ id: 'a', mid: 'a@x' });
  const b = msg({ id: 'b', mid: 'b@x', irt: 'a@x', refs: ['a@x'], at: T0 + HOUR });
  const c = msg({ id: 'c', mid: 'c@x', irt: 'a@x', refs: ['a@x'], at: T0 + 2 * HOUR });
  const junk = msg({ id: 'j', mid: 'j@x', irt: 'a@x', refs: ['a@x'], at: T0 + 3 * HOUR });
  const folders = [folder('in', 'inbox', [a, c]), folder('trash', 'trash', [b]), folder('spam', 'spam', [junk])];
  const ix = buildThreads(folders);
  eq(threadsIn(ix, 'in').map((t) => ids(t.items)), [['a', 'c']], 'a deleted reply is not shown in the inbox thread');
  eq(threadsIn(ix, 'trash').map((t) => ids(t.items)), [['b']], 'Trash shows what is in Trash, alone');
  eq(threadsIn(ix, 'spam').map((t) => ids(t.items)), [['j']], 'junk that quotes a real Message-ID does not join the real thread');
  const b2 = msg({ id: 'b2', mid: 'b2@x', irt: 'b@x', refs: ['a@x', 'b@x'], at: T0 + 4 * HOUR });
  const ix2 = buildThreads([folder('in', 'inbox', [a]), folder('trash', 'trash', [b, b2])]);
  eq(threadsIn(ix2, 'trash').map((t) => ids(t.items)), [['b', 'b2']], 'two deleted messages of one exchange are still a thread inside Trash');
}

H('labels, unread and stars are read off the thread');
{
  const a = msg({ id: 'a', mid: 'a@x', flags: { seen: true }, labels: ['l1'] });
  const b = msg({ id: 'b', mid: 'b@x', irt: 'a@x', at: T0 + HOUR, flags: { star: true } });
  const d = msg({ id: 'd', mid: 'd@x', flags: { seen: true }, labels: ['l1'], at: T0 - HOUR });
  const ix = buildThreads([folder('in', 'inbox', [a, b]), folder('trash', 'trash', [d])]);
  eq(threadsLabelled(ix, 'l1').map((t) => t.id), ['a'], 'a label lists the threads carrying it, and leaves Trash out');
  ok(threadUnread(ix.of.get('a')!) && threadStarred(ix.of.get('a')!), 'one unread or starred message makes the thread unread or starred');
  ok(!threadUnread(ix.of.get('d')!), 'a thread of read messages is read');
  const draft = msg({ id: 'x', mid: 'x@x', flags: { draft: true } });
  ok(!threadUnread(buildThreads([folder('dr', 'drafts', [draft])]).threads[0]), 'a draft is never unread');
}

H('ten thousand messages thread quickly');
{
  const list: StoredMessage[] = [];
  const base = msg({ id: 'seed' });
  for (let i = 0; i < 10_000; i++) {
    const reply = i % 3 !== 0;
    list.push({ ...base, id: `m${i}`, sum: { ...base.sum, msgid: `g${i}@x`, refs: reply ? [`g${i - 1}@x`] : [], date: T0 + i * 1000 } });
  }
  const t = performance.now();
  const ix = buildThreads([folder('in', 'inbox', list)]);
  const ms = performance.now() - t;
  eq(ix.threads.length, 3334, '10,000 messages in chains of three are 3,334 threads');
  ok(ms < 500, `built in ${ms.toFixed(0)} ms (bound 500 ms)`);
}

// ─────────────────────────────────────────────────────────────── search

const LABELS: Label[] = [{ id: 'l-travel', name: 'Travel' }, { id: 'l-two', name: 'Two Words' }];
const INBOX = folder('f-in', 'inbox', [], 'Inbox');
const SENT = folder('f-sent', 'sent', [], 'Sent');
const TRASH = folder('f-trash', 'trash', [], 'Trash');
const SPAM = folder('f-spam', 'spam', [], 'Spam');
const PROJECT = folder('f-proj', undefined, [], 'Project Apollo');
const ctx = (f: Folder, tz = 'UTC', body?: MatchContext['body']): MatchContext => ({ folder: f, labels: LABELS, tz, body });
const hit = (q: string, m: StoredMessage, f: Folder = INBOX, tz = 'UTC', body?: MatchContext['body']) => matches(parseQuery(q), m, ctx(f, tz, body));

const M = msg({
  id: 'm1', from: 'ana.ruiz@example.org', name: 'Ana Ruiz', to: 'ben@example.com',
  subject: 'Board pack for Lisbon', text: 'The quarterly numbers are attached. Call me.\n',
  at: Date.UTC(2026, 10, 30, 23, 30, 0), labels: ['l-travel'], att: true,
});
const PLAIN = msg({ id: 'm2', from: 'mei@example.org', name: 'Mei Tanaka', subject: 'Dinner', text: 'Eight works.\n', flags: { seen: true, star: true } });
const INVITE = msg({ id: 'm3', from: 'chidi@example.com', subject: 'Planning', cal: true, flags: { seen: true } });

H('parseQuery');
{
  eq(parseQuery('  '), { terms: [] }, 'an empty query has no terms');
  eq(parseQuery('from:Ana  Lisbon').terms.map((t) => [t.op, t.value, t.neg]), [['from', 'ana', false], ['text', 'lisbon', false]], 'an operator and a free word, lowercased');
  eq(parseQuery('subject:"Board Pack" -"call me" -is:unread').terms.map((t) => [t.op, t.value, t.neg]),
    [['subject', 'board pack', false], ['text', 'call me', true], ['is', 'unread', true]], 'quoted phrases keep their spaces; a leading minus negates');
  eq(parseQuery('before:2026-12-01').terms[0].day, [2026, 12, 1], 'a date operator carries its day');
  eq(parseQuery('before:tomorrow has:cheese is:odd wat:ever').terms.map((t) => [t.op, t.value]),
    [['text', 'before:tomorrow'], ['text', 'has:cheese'], ['text', 'is:odd'], ['text', 'wat:ever']], 'an operator with a value that means nothing is searched for as the words typed');
  eq(parseQuery('a - b').terms.map((t) => t.value), ['a', '-', 'b'], 'a lone minus is a word, not a negation');
  eq(parseQuery('"unclosed phrase').terms.map((t) => t.value), ['unclosed phrase'], 'an unclosed quote runs to the end');
  ok(parseQuery('x '.repeat(500)).terms.length <= 40, 'the number of terms is capped');
}

H('free text: subject, sender, recipients, snippet');
{
  ok(hit('lisbon', M), 'a word in the subject');
  ok(hit('RUIZ', M), 'the sender name, any case');
  ok(hit('ana.ruiz@example.org', M), 'the sender address');
  ok(hit('ben@example.com', M), 'a recipient');
  ok(hit('quarterly', M), 'a word in the snippet');
  ok(!hit('zebra', M), 'a word that is nowhere');
  ok(hit('lisbon quarterly', M) && !hit('lisbon zebra', M), 'every term must match');
  ok(hit('"board pack"', M) && !hit('"pack board"', M), 'a phrase matches in order only');
}

H('operators');
{
  ok(hit('from:ana', M) && hit('from:"ana ruiz"', M) && !hit('from:ben', M), 'from: the sender name or address');
  ok(hit('to:ben', M) && !hit('to:ana', M), 'to: a recipient');
  ok(hit('subject:lisbon', M) && !hit('subject:quarterly', M), 'subject: the subject only, not the body');
  ok(hit('has:attachment', M) && !hit('has:attachment', PLAIN), 'has:attachment');
  ok(hit('has:invite', INVITE) && !hit('has:invite', M), 'has:invite');
  ok(hit('is:unread', M) && !hit('is:unread', PLAIN) && hit('is:read', PLAIN), 'is:unread and is:read');
  ok(hit('is:starred', PLAIN) && !hit('is:starred', M), 'is:starred');
  ok(hit('label:travel', M) && !hit('label:travel', PLAIN), 'label: by name, any case');
  ok(!hit('label:nosuch', M), 'label: an unknown label matches nothing');
  ok(hit('label:"two words"', { ...M, labels: ['l-two'] }), 'label: a quoted name with a space');
  ok(hit('in:inbox', M, INBOX) && !hit('in:inbox', M, SENT), 'in: a role');
  ok(hit('in:sent', M, SENT), 'in:sent');
  ok(hit('in:"project apollo"', M, PROJECT) && !hit('in:"project apollo"', M, INBOX), 'in: a folder by its name');
}

H('negation');
{
  ok(!hit('-lisbon', M) && hit('-zebra', M), 'a negated word');
  ok(!hit('-from:ruiz', M) && hit('-from:ruiz', PLAIN), 'a negated operator');
  ok(hit('lisbon -has:invite', M) && !hit('lisbon -has:attachment', M), 'negation combines with the other terms');
  ok(hit('-is:starred', M) && !hit('-is:starred', PLAIN), '-is:starred');
  ok(hit('-label:travel', PLAIN) && !hit('-label:travel', M), '-label:');
}

H('Trash and Spam are searched only when asked');
{
  ok(!hit('lisbon', M, TRASH) && !hit('lisbon', M, SPAM), 'a plain search leaves Trash and Spam out');
  ok(hit('lisbon in:trash', M, TRASH) && hit('in:spam', M, SPAM), 'in: opens them');
  ok(hit('lisbon in:anywhere', M, TRASH) && hit('in:anywhere', M, INBOX), 'in:anywhere looks everywhere');
  ok(!hit('-in:inbox', M, TRASH) && hit('-in:inbox', M, SENT), 'a negated in: does not open Trash');
}

H('date edges, in the viewer\'s zone');
{
  // M is dated 2026-11-30 23:30 UTC: still the 30th in UTC, already 1 Dec in
  // Berlin (00:30) and Tokyo (08:30), and the 30th in New York (18:30).
  ok(hit('after:2026-11-30', M, INBOX, 'UTC') && hit('before:2026-12-01', M, INBOX, 'UTC'), 'UTC: on the 30th, so after:11-30 and before:12-01');
  ok(!hit('after:2026-12-01', M, INBOX, 'UTC') && !hit('before:2026-11-30', M, INBOX, 'UTC'), 'UTC: not after:12-01, not before:11-30');
  ok(hit('after:2026-12-01', M, INBOX, 'Europe/Berlin') && !hit('before:2026-12-01', M, INBOX, 'Europe/Berlin'), 'Berlin: the same instant is 1 December');
  ok(hit('before:2026-12-01', M, INBOX, 'America/New_York') && !hit('after:2026-12-01', M, INBOX, 'America/New_York'), 'New York: it is still 30 November');
  ok(hit('after:2026-12-01 before:2026-12-02', M, INBOX, 'Asia/Tokyo'), 'Tokyo: a one-day window around 1 December');
  const midnight = msg({ id: 'mid', at: Date.UTC(2026, 11, 1, 0, 0, 0) });
  ok(hit('after:2026-12-01', midnight) && !hit('before:2026-12-01', midnight), 'the first instant of a day is after: that day and not before: it');
  const justBefore = msg({ id: 'jb', at: Date.UTC(2026, 11, 1, 0, 0, 0) - 1000 });
  ok(!hit('after:2026-12-01', justBefore) && hit('before:2026-12-01', justBefore), 'one second earlier is the day before');
  eq(dayStart(2026, 3, 29, 'Europe/Berlin'), Date.UTC(2026, 2, 28, 23, 0, 0), 'a day that begins before the clocks change starts at local midnight (Berlin, 29 March)');
  eq(dayStart(2026, 3, 30, 'Europe/Berlin'), Date.UTC(2026, 2, 29, 22, 0, 0), 'and the next day starts an hour earlier in UTC');
  eq(dayStart(2026, 11, 30, 'No/Such_Zone'), Date.UTC(2026, 10, 30), 'an unknown zone is read as UTC, without throwing');
  const undated = msg({ id: 'ud' }); undated.sum.date = 0;
  ok(!hit('before:2026-12-01', undated) && !hit('after:2020-01-01', undated), 'a message with no date matches neither date operator');
}

H('the body index');
{
  const body = (id: string) => (id === 'm1' ? 'far below the snippet the word marmalade appears' : undefined);
  ok(!hit('marmalade', M), 'without an index, a word deep in the body is not found');
  ok(hit('marmalade', M, INBOX, 'UTC', body), 'with the index, it is');
  ok(hit('"word marmalade"', M, INBOX, 'UTC', body), 'a phrase in the body');
  ok(!hit('marmalade', PLAIN, INBOX, 'UTC', body), 'a message that is not indexed yet simply does not match on body text');
  ok(!hit('subject:marmalade', M, INBOX, 'UTC', body) && !hit('from:marmalade', M, INBOX, 'UTC', body), 'operators never read the body');
  ok(hit('-marmalade', PLAIN, INBOX, 'UTC', body) && !hit('-marmalade', M, INBOX, 'UTC', body), 'negation reads the body too');
  eq(bodyText('  Plain TEXT  ', '<p>ignored</p>'), '  plain text  ', 'bodyText prefers the plain part, lowercased');
  eq(bodyText('', '<style>p{color:red}</style><p>Hello&nbsp;<b>World</b> &amp; all</p><script>x()</script>'), ' hello world & all ', 'HTML is read as text: tags, style and script content gone');
  ok(bodyText('', '<'.repeat(200_000)).length <= 40_000 && bodyText('x'.repeat(100_000), '').length === 40_000, 'body text is capped, and hostile markup costs one pass');
}

// ──────────────────────────────── moving without rebuilding (mailview speed)

// What a reader sees of an index: each thread's id, and its messages with
// the folder each is in, in order.
const shape = (ix: ThreadIndex) => ix.threads.map((t) => [t.id, t.items.map((x) => `${x.msg.id}@${x.folder.id}`).join(' '), t.latest]);
/** Move `moving` into `dest` as mailview does, then patch `ix`; returns what moveInThreads said. */
function moveAndPatch(ix: ThreadIndex, folders: Folder[], dest: Folder, moving: string[]): boolean {
  const set = new Set(moving);
  for (const f of folders) {
    if (f === dest) continue;
    const keep: StoredMessage[] = [];
    for (const m of f.messages) (set.has(m.id) ? dest.messages : keep).push(m);
    f.messages = keep;
  }
  return moveInThreads(ix, dest, set);
}
function moveWorld() {
  const a = msg({ id: 'a', mid: 'a@x', at: T0 });
  const b = msg({ id: 'b', mid: 'b@x', irt: 'a@x', refs: ['a@x'], at: T0 + HOUR });
  const c = msg({ id: 'c', mid: 'c@x', at: T0 + 2 * HOUR });
  const s1 = msg({ id: 's1', mid: 's1@x', irt: 'b@x', refs: ['a@x', 'b@x'], at: T0 + 3 * HOUR });
  const old = msg({ id: 'old', mid: 'old@x', irt: 'c@x', refs: ['c@x'], at: T0 - HOUR });
  const inbox = folder('in', 'inbox', [a, b, c]), sent = folder('sent', 'sent', [s1]);
  const archive = folder('arch', 'archive', []), trash = folder('tr', 'trash', [old]);
  const folders = [inbox, sent, archive, trash];
  return { folders, inbox, sent, archive, trash, ix: buildThreads(folders) };
}

H('an archive patches the conversations instead of rebuilding them');
{
  const w = moveWorld();
  const before = w.ix.threads;
  ok(moveAndPatch(w.ix, w.folders, w.archive, ['a', 'b']), 'moving messages between ordinary folders is patched');
  eq(shape(w.ix), shape(buildThreads(w.folders)), 'and the patched index is exactly what a rebuild makes');
  ok(w.ix.threads === before, 'the same index, updated in place');
}

H('into Trash: whole conversations, no merge; otherwise rebuild');
{
  const w = moveWorld();
  ok(moveAndPatch(w.ix, w.folders, w.trash, ['a', 'b', 's1']), 'a whole conversation into Trash is patched');
  eq(shape(w.ix), shape(buildThreads(w.folders)), 'and equals a rebuild');
  const w2 = moveWorld();
  const snap = shape(w2.ix);
  ok(!moveAndPatch(w2.ix, w2.folders, w2.trash, ['a']), 'part of a conversation into Trash is not (it splits there)');
  eq(shape(w2.ix), snap, 'and the index is left untouched for the rebuild');
  const w3 = moveWorld();
  ok(!moveAndPatch(w3.ix, w3.folders, w3.trash, ['c']), 'a conversation that would join one already in Trash is not (old@x names c@x)');
  const w4 = moveWorld();
  moveAndPatch(w4.ix, w4.folders, w4.trash, ['a', 'b', 's1']);
  w4.ix = buildThreads(w4.folders);
  ok(!moveAndPatch(w4.ix, w4.folders, w4.inbox, ['a', 'b', 's1']), 'out of Trash is never patched: the message may join a conversation');
  const w5 = moveWorld();
  ok(!moveAndPatch(w5.ix, w5.folders, w5.archive, ['nope']), 'an id the index does not know is not patched');
}

H('a tie in time is never patched: a rebuild orders ties by where the mail is filed');
{
  // Dates have one-second resolution: a reply and its original in the same
  // second, or two conversations ending in the same second, are ordinary.
  // buildThreads breaks such ties by file order, which a move changes.
  const q = msg({ id: 'q', mid: 'q@x', at: T0 });
  const p = msg({ id: 'p', mid: 'p@x', irt: 'q@x', refs: ['q@x'], at: T0 });
  const inbox = folder('in', 'inbox', [q]), archive = folder('arch', 'archive', [p]);
  const folders = [inbox, archive];
  const ix = buildThreads(folders);
  const patched = moveAndPatch(ix, folders, archive, ['q']);
  ok(!patched || JSON.stringify(shape(ix)) === JSON.stringify(shape(buildThreads(folders))),
    'two messages of one conversation in the same second: patched only if a rebuild agrees (thread id and order)');

  const a = msg({ id: 'ta', mid: 'ta@x', at: T0 + HOUR });
  const b = msg({ id: 'tb', mid: 'tb@x', at: T0 + HOUR });
  const in2 = folder('in', 'inbox', [a, b]), ar2 = folder('arch', 'archive', []);
  const f2 = [in2, ar2];
  const ix2 = buildThreads(f2);
  const patched2 = moveAndPatch(ix2, f2, ar2, ['ta']);
  ok(!patched2 || JSON.stringify(shape(ix2)) === JSON.stringify(shape(buildThreads(f2))),
    'two conversations ending in the same second: patched only if a rebuild orders them the same');

  const c = msg({ id: 'tc', mid: 'tc@x', at: T0 + 2 * HOUR });
  const d = msg({ id: 'td', mid: 'td@x', at: T0 + 3 * HOUR });
  const in3 = folder('in', 'inbox', [c, d]), ar3 = folder('arch', 'archive', []);
  const ix3 = buildThreads([in3, ar3]);
  ok(moveAndPatch(ix3, [in3, ar3], ar3, ['tc']), 'without a tie the same move is still patched');
}

H('typing on narrows the last search');
{
  const q = (s: string) => parseQuery(s);
  ok(narrows(q('kiwi'), q('kiwi3')), '"kiwi" → "kiwi3": only what kiwi found can match');
  ok(narrows(q('ana'), q('ana board')) && narrows(q('from:ana'), q('from:anabel subject:x')), 'an added term, and a longer operator value');
  ok(!narrows(q('ana board'), q('ana')), 'a shorter query widens');
  ok(!narrows(q('kiwi'), q('kiwi -x')) && !narrows(q('is:u'), q('is:unread')) && !narrows(q('has:attachment'), q('has:attachment x')),
    'a negation, is: and has: are not substring tests: searched again in full');
  ok(narrows(q('has:a'), q('has:att')), 'an unfinished operator is text, and narrows as text');
  ok(!narrows(q('ana'), q('ana in:anywhere')) && !narrows(q('before:2026-1'), q('before:2026-12-01')), 'in: widens to Trash and Spam, and dates are not substrings');
  ok(!narrows(q('from:ana'), q('to:ana')), 'the same word under another operator is another search');
}

// ─────────────────────────────────────────────────────── the starter mail

H('the starter mail');
{
  const now = Date.UTC(2026, 10, 30, 9, 0, 0);
  const a = starterMail(now), b = starterMail(now);
  eq(JSON.stringify(a), JSON.stringify(b), 'the same `now` gives the same bytes');
  const all = [...a.inbox, ...a.sent];
  ok(all.every((m) => /@example\.(?:com|org)$/.test(m.sum.from) && m.sum.to.every((t) => /@example\.(?:com|org)$/.test(t))), 'every address is on example.com or example.org');
  ok(new Set(all.map((m) => m.id)).size === all.length && all.every((m) => m.sum.msgid), 'ids are unique and every message has a Message-ID');
  const ix = buildThreads([folder('in', 'inbox', a.inbox), folder('sent', 'sent', a.sent)]);
  const lisbon = ix.threads.find((t) => t.items.length > 1);
  eq(lisbon?.items.map((x) => x.folder.id), ['in', 'sent', 'in'], 'one conversation runs inbox, sent, inbox');
  eq(ix.threads.length, all.length - 2, 'and every other message is its own thread');
  ok(a.inbox.some((m) => m.sum.att === 1) && a.inbox.some((m) => m.sum.cal), 'one message has an attachment and one an invitation');
  const invite = a.inbox.find((m) => m.sum.cal)!;
  const start = /DTSTART:(\d{8})T(\d{2})/.exec(invite.raw);
  const two = new Date(now + 2 * 86400_000);
  eq(start?.[1], `${two.getUTCFullYear()}${String(two.getUTCMonth() + 1).padStart(2, '0')}${String(two.getUTCDate()).padStart(2, '0')}`, 'the invitation is for two days after `now`');
  ok(/METHOD:REQUEST/.test(invite.raw), 'and it is a REQUEST');
  const news = a.inbox.find((m) => m.raw.includes('text/html'))!;
  ok(/<img src="https:\/\/[^"]+" width="1" height="1"/.test(news.raw) && /<a href="https:\/\/login\.example\.org\/account">www\.example\.com/.test(news.raw),
    'the newsletter carries a tracking pixel and a link whose text names another site');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
