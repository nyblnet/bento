#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail conversations and search rig.  node scripts/test-mail-thread.ts
//
// Three pure modules decide what a person sees in the list, and all read mail
// a stranger wrote:
//
//   1. mail/src/thread.ts: WHICH MESSAGES ARE ONE CONVERSATION. By reference
//      chain only (never by subject), the same way whatever folder a message
//      is filed in, with Trash and Spam kept apart so deleted mail never
//      reappears inside a thread and junk cannot join one by quoting its id.
//   2. mail/src/search.ts: WHAT A QUERY MATCHES. Every operator, negation,
//      phrases, day edges in a stated zone, and the body index; OR, braces
//      and brackets with Gmail's precedence, relative dates, the operators
//      that read the source (cc: bcc: list: filename: larger: smaller:), and
//      which words a row marks.
//   3. THE SHORTCUTS THAT KEEP IT FAST must give what the slow way gives: an
//      archive patches the conversations (moveInThreads) only when a rebuild
//      would make exactly the same ones, and search as you type narrows the
//      last results (narrows) only when no new match can be outside them.
//   4. mail/src/annotations.ts: WHICH CONVERSATION A NOTE, A SUBJECT OR A
//      HAND MERGE BELONGS TO, from Message-IDs alone, so it survives a reload
//      and the conversation changing around it. A merge is a join thread.ts
//      makes like a shared reference, never in Trash or Spam.
//
// The messages are real sources built by buildMessage and summarized by
// summarize, so the rows run on what the app would store.

import assert from 'node:assert';
import { buildMessage, summarize } from '../mail/src/mime.ts';
import type { Folder, Label, StoredMessage } from '../mail/src/model.ts';
import { buildThreads, threadsIn, threadsLabelled, threadUnread, threadStarred, moveInThreads, type ThreadIndex } from '../mail/src/thread.ts';
import { parseQuery, matches, dayStart, bodyText, narrows, daysBack, highlightOf, markRanges, type MatchContext } from '../mail/src/search.ts';
import { starterMail } from '../mail/src/mailstarter.ts';
import { threadKey, threadKeys, annotationIndex, resolve, joinsOf, setNote, setSubject, merge, unmerge } from '../mail/src/annotations.ts';
import { emptyDoc, type MailDoc } from '../mail/src/model.ts';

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
  cc?: string; files?: string[]; head?: string
}
function msg(s: Spec): StoredMessage {
  let raw = buildMessage({
    from: { name: s.name ?? '', addr: s.from ?? 'ana@example.org' },
    to: [{ name: '', addr: s.to ?? 'you@example.com' }],
    cc: s.cc ? [{ name: '', addr: s.cc }] : undefined,
    subject: s.subject ?? 'Hello', text: s.text ?? 'Body.\n', date: s.at ?? T0,
    messageId: s.mid ?? `${s.id}@example.com`, inReplyTo: s.irt, references: s.refs,
    attachments: s.files ? s.files.map((filename) => ({ filename, type: 'application/octet-stream', bytes: new Uint8Array([104, 105]) }))
      : s.att ? [{ filename: 'a.txt', type: 'text/plain', bytes: new Uint8Array([104, 105]) }] : undefined,
    calendar: s.cal ? { method: 'REQUEST', text: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n' } : undefined,
  });
  if (s.head) raw = s.head + raw;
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
  ok(!narrows(q('ana'), q('ana OR bo')) && !narrows(q('ana'), q('{ana bo}')) && !narrows(q('(a b)'), q('(a b) c')), 'OR, braces and brackets are never narrowed: an added term can widen');
}

H('OR, braces and brackets, as Gmail reads them');
{
  const shape = (q: string) => JSON.stringify(parseQuery(q).root ?? null, (k, v) => (k === 'term' ? `${v.neg ? '-' : ''}${v.op}:${v.value}` : v));
  ok(hit('from:ana OR from:bo', M) && hit('from:mei OR from:ana', M) && !hit('from:mei OR from:bo', M), 'OR: either side matches');
  ok(hit('{from:bo from:ana}', M) && !hit('{from:bo from:mei}', M), 'braces: any of the terms inside');
  ok(hit('{zebra lisbon}', M) && hit('{zebra lisbon} quarterly', M) && !hit('{zebra lisbon} marmot', M), 'braces of words, and with a term beside them');
  ok(hit('(lisbon OR porto) -zebra', M) && !hit('(lisbon OR porto) -quarterly', M) && !hit('(madrid OR porto) -zebra', M), 'brackets group: (a OR b) -c');
  ok(hit('zebra OR lisbon quarterly', M) && !hit('zebra OR lisbon marmot', M), 'OR binds tighter than the space: a OR b c is (a or b) and c');
  ok(hit('marmot lisbon OR zebra', M) === false && hit('quarterly zebra OR lisbon', M), 'and on the right: a b OR c is a and (b or c)');
  eq(shape('a b OR c'), JSON.stringify({ kind: 'and', kids: [ 'text:a', { kind: 'or', kids: ['text:b', 'text:c'], neg: false }], neg: false }).replace(/"(text:[abc])"/g, '{"kind":"term","term":"$1"}'), 'the tree of a b OR c');
  ok(hit('a OR b OR lisbon', M) && parseQuery('a OR b OR c').root?.kids.length === 1, 'a chain of ORs is one choice');
  ok(hit('lisbon AND quarterly', M) && !hit('lisbon AND zebra', M) && parseQuery('a AND b').terms.length === 2, 'AND may be written, and is not a word');
  ok(!hit('-{lisbon zebra}', M) && hit('-{marmot zebra}', M), 'a negated group: none of them');
  ok(!hit('-(lisbon quarterly)', M) && hit('-(lisbon zebra)', M), 'a negated bracket: not all of them');
  ok(hit('from:(bo OR ana)', M) && hit('from:{bo ruiz}', M) && !hit('from:(bo OR mei)', M), 'an operator over a group: from:(a OR b), from:{a b}');
  ok(!hit('from:(lisbon OR quarterly)', M), 'and the group\'s words are read as that operator, not as free text');
  ok(hit('is:unread OR is:starred', PLAIN) && hit('is:unread OR is:starred', M) && !hit('is:unread OR is:starred', INVITE), 'OR over flags');
  ok(hit('in:trash OR lisbon', M, TRASH), 'an in: inside an OR still opens Trash');
  eq(parseQuery('cake or lisbon').terms.map((t) => t.value), ['cake', 'or', 'lisbon'], 'lower-case or is a word, as in Gmail');
  ok(!hit('zebra or lisbon', M), 'and does not make a choice');
  eq(parseQuery('a OR').terms.map((t) => t.value), ['a'], 'a trailing OR (still being typed) is dropped');
  eq(parseQuery('OR a').terms.map((t) => t.value), ['a'], 'a leading OR is dropped');
  eq(parseQuery('(a b').terms.map((t) => t.value), ['a', 'b'], 'an unclosed bracket runs to the end');
  eq(parseQuery('a) (b').terms.map((t) => t.value), ['a)', 'b'], 'a closing bracket with nothing open is a letter');
  eq(parseQuery('()  {}').terms, [], 'empty groups are nothing');
  const deep = parseQuery('(((((((((((x))))))))))) lisbon');
  ok(deep.terms[0].value === '(((((x' && deep.terms.every((t) => t.op === 'text') && deep.terms[deep.terms.length - 1].value === 'lisbon',
    'nesting past the depth cap degrades to text and keeps going');
  ok(parseQuery('(a OR b) '.repeat(200)).terms.length <= 40, 'the term cap holds inside groups');
  let threw = 0;
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const bits = ['(', ')', '{', '}', ' OR ', ' AND ', '-', '"', 'from:', 'a', ' ', 'older_than:', 'larger:', 'b'];
  for (let k = 0; k < 2000; k++) {
    let q = '';
    for (let j = 0; j < 30; j++) q += bits[Math.floor(rnd() * bits.length)];
    try { matches(parseQuery(q), M, ctx(INBOX)); } catch { threw++; }
  }
  eq(threw, 0, '2,000 random malformed queries never throw');
  const t0 = performance.now();
  parseQuery('('.repeat(50_000) + '{'.repeat(50_000) + ' OR'.repeat(50_000));
  ok(performance.now() - t0 < 200, 'a 250 KB query of brackets and ORs parses in one pass');
}

H('relative dates, in days of the viewer\'s zone');
{
  const NOW = Date.UTC(2026, 11, 21, 12, 0, 0);          // Mon 21 Dec 2026 12:00 UTC
  const at = (y: number, mo: number, d: number, h = 12) => msg({ id: `r${y}${mo}${d}${h}`, at: Date.UTC(y, mo - 1, d, h) });
  const rel = (q: string, m: StoredMessage, tz = 'UTC') => matches(parseQuery(q), m, { ...ctx(INBOX, tz), now: NOW });
  eq(parseQuery('older_than:2y newer_than:3d').terms.map((t) => t.rel), [[2, 'y'], [3, 'd']], 'older_than: and newer_than: carry a count and a unit');
  eq(parseQuery('newer_than:3 older_than:yesterday').terms.map((t) => t.op), ['text', 'text'], 'a relative date that is not one is searched as text');
  ok(rel('newer_than:3d', at(2026, 12, 18, 0)) && !rel('newer_than:3d', at(2026, 12, 17, 23)), 'newer_than:3d starts at the beginning of the day three days ago');
  ok(rel('older_than:3d', at(2026, 12, 17, 23)) && !rel('older_than:3d', at(2026, 12, 18, 0)), 'older_than:3d is everything before it: the two split the mail');
  ok(rel('newer_than:3d', at(2026, 12, 18, 0)) === rel('after:2026-12-18', at(2026, 12, 18, 0)), 'the same day edge as after:');
  ok(rel('newer_than:1w', at(2026, 12, 14, 0)) && !rel('newer_than:1w', at(2026, 12, 13, 23)), 'w is seven days');
  ok(rel('older_than:2y', at(2024, 12, 20)) && !rel('older_than:2y', at(2024, 12, 21)), 'y is calendar years');
  eq(daysBack(Date.UTC(2027, 2, 31, 12), 'UTC', 1, 'm'), [2027, 2, 28], 'a month before 31 March is 28 February');
  eq(daysBack(Date.UTC(2028, 1, 29, 12), 'UTC', 1, 'y'), [2027, 2, 28], 'a year before 29 February is 28 February');
  eq(daysBack(Date.UTC(2026, 0, 2, 12), 'UTC', 3, 'd'), [2025, 12, 30], 'days back across a year');
  // 21 Dec 12:00 UTC is already 22 Dec in Auckland (+13): today is the 22nd there
  // so three days back is 19 Dec there, and 18 Dec 23:30 Auckland is outside
  const edge = msg({ id: 'akl', at: Date.UTC(2026, 11, 18, 10, 30) });   // 18 Dec 23:30 in Auckland
  ok(!rel('newer_than:3d', edge, 'Pacific/Auckland') && rel('newer_than:3d', edge, 'UTC'), 'today is the viewer\'s today: the edge moves with the zone');
  const undated = msg({ id: 'ud2' }); undated.sum.date = 0;
  ok(!rel('older_than:1d', undated) && !rel('newer_than:1d', undated), 'a message with no date matches neither');
  eq(parseQuery('before:2026/12/01 after:2026/1/5').terms.map((t) => t.day), [[2026, 12, 1], [2026, 1, 5]], 'slash dates: before:2026/12/01');
  ok(hit('before:2026/12/01', M) && !hit('after:2026/12/01', M), 'and they mean the same days');
}

H('operators that read the source: cc: bcc: list: filename: larger: smaller:');
{
  const C = msg({ id: 'cc1', from: 'ana@example.org', to: 'ben@example.com', cc: 'mei.tanaka@example.org', subject: 'Agenda',
    head: 'Bcc: Chidi <chidi@example.com>\r\nList-Id: Board News <board-news.lists.example.org>\r\n',
    files: ['Q3 Report.PDF', 'notes.docx'] });
  ok(hit('cc:mei', C) && hit('cc:mei.tanaka@example.org', C) && !hit('cc:ben', C), 'cc: a copied address');
  ok(!hit('cc:mei', M), 'cc: not on a message without Cc');
  ok(hit('bcc:chidi', C) && !hit('bcc:mei', C), 'bcc: from the Bcc header (a sent message keeps one)');
  ok(hit('to:mei', C) && hit('to:ben', C), 'to: also looks in Cc, as the sheet says ("To or copied to")');
  ok(hit('list:board-news', C) && hit('list:board-news@lists.example.org', C) && !hit('list:board-news', M), 'list: the List-Id, written as a list or as its address');
  ok(hit('filename:pdf', C) && hit('filename:"q3 report"', C) && hit('filename:docx', C) && !hit('filename:xlsx', C), 'filename: an attachment name, any case, quoted with a space');
  ok(!hit('filename:hello', M) && !hit('filename:pdf', PLAIN), 'filename: never the subject or body');
  ok(hit('-filename:pdf', PLAIN) && !hit('-filename:pdf', C), '-filename:');
  ok(hit('cc:mei OR bcc:nobody', C) && hit('{cc:nobody filename:pdf}', C), 'they combine with OR like any other term');
  const big = msg({ id: 'big', text: 'x'.repeat(300 * 1024) + '\n' });
  ok(hit('larger:200K', big) && !hit('larger:200K', PLAIN) && hit('smaller:200K', PLAIN) && !hit('smaller:200K', big), 'larger: and smaller: by the size of the source');
  ok(!hit('larger:1M', big) && hit('larger:0.25M', big) && hit('size:1000', big), 'M, decimals, and size: as larger: in bytes');
  eq(parseQuery('larger:5M smaller:200k larger:lots').terms.map((t) => [t.op, t.bytes ?? null]), [['larger', 5 * 1048576], ['smaller', 200 * 1024], ['text', null]], 'sizes parse; one that is not is text');
  ok(hit('label:two-words', { ...M, labels: ['l-two'] }) && !hit('label:two-word', { ...M, labels: ['l-two'] }), 'label: a hyphen stands for a space, as in Gmail');
  // the facts are read once per source and forgotten when the source changes
  const live = msg({ id: 'lv', cc: 'old@example.org' });
  ok(hit('cc:old', live), 'cc: read from the source');
  live.raw = msg({ id: 'lv2', cc: 'new@example.org' }).raw;
  ok(hit('cc:new', live) && !hit('cc:old', live), 'a changed source is read again, never a stale answer');
  eq(Object.keys(C.sum).sort(), ['att', 'cal', 'date', 'from', 'fromName', 'msgid', 'refs', 'snippet', 'subject', 'to'], 'the stored summary is unchanged: nothing new is written to the file');
}

H('the words a row marks');
{
  eq(highlightOf(parseQuery('Lisbon -zebra from:Ana subject:board -{porto faro} (cake OR "board pack")')),
    { text: ['board pack', 'lisbon', 'cake'], from: ['ana'], subject: ['board'] }, 'free words, from: and subject: values; never a negated one; longest first');
  eq(markRanges('Board pack for Lisbon, LISBON!', ['lisbon', 'board pack', 'pack']), [[0, 10], [15, 21], [23, 29]], 'any case, every occurrence, the longer word wins an overlap');
  eq(markRanges('nothing here', ['zebra']), [], 'no match, no ranges');
  const odd = 'İstanbul and Lisbon';                // İ lowercases to two units
  const r = markRanges(odd, ['lisbon']);
  eq(r.map(([a, b]) => odd.slice(a, b)), ['Lisbon'], 'ranges index the original text even where lowercasing changes its length');
  ok(markRanges('a'.repeat(100_000), ['a']).length <= 500, 'the number of marks is bounded');
}

// ───────────────────────────────────────────── notes, subjects and merges

H('a hand merge joins two conversations, and only those');
{
  const a1 = msg({ id: 'a1', mid: 'a1@x', at: T0 });
  const a2 = msg({ id: 'a2', mid: 'a2@x', irt: 'a1@x', refs: ['a1@x'], at: T0 + HOUR });
  const b1 = msg({ id: 'b1', mid: 'b1@x', at: T0 + 2 * HOUR });
  const c1 = msg({ id: 'c1', mid: '', at: T0 + 3 * HOUR });
  c1.sum.msgid = '';
  const inbox = folder('in', 'inbox', [a1, a2, b1, c1]);
  const plain = buildThreads([inbox]);
  eq(plain.threads.length, 3, 'three conversations before any merge');
  const merged = buildThreads([inbox], [['b1@x', 'a1@x']]);
  eq(merged.threads.length, 2, 'a join by Message-ID makes two of them one');
  eq(ids(merged.of.get('b1')!.items), ['a1', 'a2', 'b1'], 'oldest first, with the combined count');
  eq(merged.of.get('b1')!.id, 'a1', 'named after its oldest message, as any thread');
  eq(buildThreads([inbox], [['id:c1', 'a2@x']]).of.get('c1')!.items.length, 3, 'a message with no Message-ID is joined by its stored id');
  eq(buildThreads([inbox], [['nobody@x', 'b1@x']]).threads.length, 3, 'a join naming a message the file does not hold changes nothing');
  eq(buildThreads([inbox], [['', ''], ['b1@x', '']]).threads.length, 3, 'empty keys are ignored');
  const t1 = msg({ id: 't1', mid: 't1@x', at: T0 + 4 * HOUR });
  const withTrash = buildThreads([inbox, folder('tr', 'trash', [t1])], [['t1@x', 'a1@x']]);
  eq(withTrash.of.get('t1')!.items.length, 1, 'a join never reaches Trash: deleted mail stays out of the conversation');
  const before = JSON.stringify(inbox);
  buildThreads([inbox], [['b1@x', 'a1@x']]);
  eq(JSON.stringify(inbox), before, 'building threads with joins changes no message');
}

H('annotations are keyed by Message-ID and found from any message in the conversation');
{
  const a1 = msg({ id: 'a1', mid: 'a1@x', at: T0 });
  const a2 = msg({ id: 'a2', mid: 'a2@x', irt: 'a1@x', refs: ['a1@x'], at: T0 + HOUR });
  const a3 = msg({ id: 'a3', mid: 'a3@x', irt: 'a2@x', refs: ['a1@x', 'a2@x'], at: T0 + 2 * HOUR });
  const b1 = msg({ id: 'b1', mid: 'b1@x', at: T0 + 3 * HOUR });
  const doc: MailDoc = { ...emptyDoc(), folders: [folder('in', 'inbox', [a1, a2, a3, b1])] };
  const ix = () => buildThreads(doc.folders, joinsOf(doc));
  const A = () => ix().of.get('a1')!, B = () => ix().of.get('b1')!;
  const of = (th: ReturnType<typeof A>) => resolve(th, annotationIndex(doc), doc);
  eq(threadKey(A()), 'a1@x', 'a new annotation takes the root Message-ID');
  setNote(doc, A(), 'Call Ana  \n');
  eq(doc.threads, [{ key: 'a1@x', note: 'Call Ana' }], 'a note is one entry, trailing space trimmed');
  eq(of(A()).note, 'Call Ana', 'and is found');
  eq(of(B()).note, '', 'only on its own conversation');
  // the root is deleted: the replies still name it
  doc.folders[0].messages = doc.folders[0].messages.filter((m) => m.id !== 'a1');
  eq(of(ix().of.get('a2')!).note, 'Call Ana', 'it stays when the root message is deleted, found through References');
  eq(threadKey(ix().of.get('a2')!), 'a1@x', 'and the conversation still keys to its root');
  doc.folders[0].messages.unshift(a1);
  // a reply that arrives without the root keys by its own reference
  const lone = msg({ id: 'r1', mid: 'r1@x', irt: 'zz@x', refs: ['zz@x'], at: T0 });
  eq(threadKey(buildThreads([folder('in', 'inbox', [lone])]).threads[0]), 'zz@x', 'a reply whose root never arrived keys by the root it names');
  const nomid = msg({ id: 'n1', mid: '', at: T0 }); nomid.sum.msgid = '';
  const nt = buildThreads([folder('in', 'inbox', [nomid])]).threads[0];
  eq([threadKey(nt), [...threadKeys(nt)]], ['id:n1', ['id:n1']], 'a message with no Message-ID keys by its stored id');

  setSubject(doc, A(), '  Budget  ');
  eq(of(A()).subject, 'Budget', 'a subject of your own, trimmed');
  eq(doc.folders[0].messages.find((m) => m.id === 'a1')!.sum.subject, 'Hello', 'the mail keeps its subject');
  setSubject(doc, A(), '');
  eq(doc.threads, [{ key: 'a1@x', note: 'Call Ana' }], 'clearing it removes the field');

  setNote(doc, B(), 'Lunch');
  ok(merge(doc, B(), A()), 'merge B into A');
  eq(ix().threads.length, 1, 'they are one conversation');
  const both = of(A());
  ok(both.merged, 'which says it was merged by hand');
  eq(both.note, 'Call Ana\n\nLunch', 'both notes show, in file order');
  setNote(doc, A(), 'One note');
  eq(doc.threads!.map((e) => [e.key, e.note ?? '']), [['a1@x', 'One note'], ['b1@x', '']], 'the next edit writes to the first entry and clears the others');
  ok(!merge(doc, A(), A()), 'a conversation is not merged into itself');
  ok(unmerge(doc, A()), 'unmerge');
  eq(ix().threads.length, 2, 'splits it again');
  eq(doc.threads, [{ key: 'a1@x', note: 'One note' }], 'an entry left with nothing in it goes');
  setNote(doc, A(), '');
  ok(!('threads' in doc), 'and with no annotation left, the document has none, as before');
  const t1 = msg({ id: 't1', mid: 't1@x', at: T0 });
  const trashed = buildThreads([folder('tr', 'trash', [t1]), ...doc.folders]);
  ok(!merge(doc, trashed.of.get('t1')!, A()), 'mail in Trash is not merged');
}

H('search reads the note and the new subject');
{
  const base = ctx(INBOX, 'UTC');
  const with_ = (q: string, note: string, subject = '') => matches(parseQuery(q), PLAIN, { ...base, note, subject });
  ok(with_('note:budget', 'call about the budget'), 'note: finds a word in the note');
  ok(!with_('note:dinner', ''), 'note: never reads the message');
  ok(with_('budget', 'call about the budget'), 'free text finds the note');
  ok(with_('has:note', 'x') && !with_('has:note', ''), 'has:note');
  ok(with_('subject:board', '', 'board pack') && with_('subject:dinner', '', 'board pack'), 'subject: finds the new subject and still the original');
  ok(with_('-budget', '') && !with_('-budget', 'budget'), 'negation reads the note too');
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
