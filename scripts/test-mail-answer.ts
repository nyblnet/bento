#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail Answer Reply later: the rules.  node scripts/test-mail-answer.ts
//
// mail/src/answer-core.ts decides what the Answer Reply later screen stacks
// and what one "Answer and clear" changes; mail/src/drafts.ts is where a
// draft is kept, for that screen and the composer alike:
//
//   - the stack is the Reply later list, in the order things were set aside,
//     each answering its newest message that is not a draft and not deleted;
//   - answered is read from the file: no live message keeps the flag;
//   - Answer and clear keeps the draft and clears the flag on every message
//     of the conversation, in one mutation, touching nothing else;
//   - a draft goes in Drafts (made when the file has none) under a fresh id,
//     or replaces the stored draft it was opened from.
//
// The messages are real sources built by buildMessage and summarized by
// summarize, so the rows run on what the app would store.

import { buildMessage, summarize } from '../mail/src/mime.ts';
import type { Folder, MailDoc, StoredMessage } from '../mail/src/model.ts';
import { emptyDoc } from '../mail/src/model.ts';
import { buildThreads } from '../mail/src/thread.ts';
import { answerStack, isAnswered, answeredCount, answerAndClear, replyBody, laterIds } from '../mail/src/answer-core.ts';
import { storeDraft, draftsFolder } from '../mail/src/drafts.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);

const T0 = Date.UTC(2026, 11, 21, 12, 0);
const HOUR = 3600_000;
const msg = (id: string, subject: string, at: number, o: { from?: string; irt?: string; refs?: string[]; later?: number; draft?: boolean } = {}): StoredMessage => {
  const raw = buildMessage({
    from: { name: '', addr: o.from ?? 'ana@example.org' }, to: [{ name: '', addr: 'you@example.com' }], subject,
    text: `About ${subject}.\n`, date: at, messageId: `${id}@x.example`, inReplyTo: o.irt, references: o.refs,
  });
  const m: StoredMessage = { id, raw, sum: summarize(raw), flags: { seen: true, ...(o.draft ? { draft: true } : {}) }, labels: [], added: at };
  if (o.later) m.later = { set: o.later };
  return m;
};

function doc(): MailDoc {
  const d = emptyDoc();
  const inbox = d.folders.find((f) => f.role === 'inbox')!;
  const trash = d.folders.find((f) => f.role === 'trash')!;
  const drafts = d.folders.find((f) => f.role === 'drafts')!;
  inbox.messages.push(
    msg('a', 'Alpha', T0 - 5 * HOUR, { later: T0 - 3 * HOUR }),
    msg('b1', 'Bravo', T0 - 6 * HOUR, { later: T0 - 2 * HOUR }),
    msg('b2', 'Re: Bravo', T0 - 4 * HOUR, { irt: 'b1@x.example', refs: ['b1@x.example'], later: T0 - 2 * HOUR }),
    msg('c', 'Charlie', T0 - 3 * HOUR, { later: T0 - 4 * HOUR }),
    msg('d', 'Delta', T0 - HOUR),
  );
  // a draft reply in Bravo, newer than b2, and a deleted message in Alpha that still carries the flag
  drafts.messages.push(msg('b3', 'Re: Bravo', T0 - 30 * 60_000, { from: 'you@example.com', irt: 'b2@x.example', refs: ['b1@x.example', 'b2@x.example'], draft: true }));
  trash.messages.push(msg('a2', 'Re: Alpha', T0 - 2 * HOUR, { irt: 'a@x.example', refs: ['a@x.example'], later: T0 - 3 * HOUR }));
  return d;
}

H('the stack');
{
  const d = doc();
  const stack = answerStack(buildThreads(d.folders).threads);
  ok(stack.map((s) => s.replyTo.msg.id).join() === 'c,a,b2', `in the order they were set aside, each answering its newest real message (${stack.map((s) => s.replyTo.msg.id)})`);
  const bravo = stack[2];
  ok(bravo.ids.slice().sort().join() === 'b1,b2,b3', `a conversation's ids are all of its messages (${bravo.ids})`);
  ok(bravo.shown.map((it) => it.msg.id).join() === 'b1,b2', 'the reader shows no draft');
  ok(stack[1].shown.map((it) => it.msg.id).join() === 'a', 'nor a deleted message');
  ok(!stack.some((s) => s.replyTo.msg.id === 'd'), 'what is not on Reply later is not stacked');
}

H('answered is read from the file');
{
  const d = doc();
  const stack = answerStack(buildThreads(d.folders).threads);
  ok(answeredCount(d, stack) === 0, 'none at first');
  const trash = d.folders.find((f) => f.role === 'trash')!;
  const alpha = stack[1];
  // clear the live message only: the flag left on the deleted one does not count
  delete d.folders.find((f) => f.role === 'inbox')!.messages.find((m) => m.id === 'a')!.later;
  ok(trash.messages[0].later !== undefined && isAnswered(d, alpha), 'a flag left on a deleted message does not keep it waiting');
  ok(answeredCount(d, stack) === 1, 'one of three');
  ok(isAnswered(d, { ids: ['gone'] }), 'a conversation whose mail is gone has nothing left to answer');
  const waiting = laterIds(d);
  ok(stack.every((it) => isAnswered(d, it, waiting) === isAnswered(d, it)) && answeredCount(d, stack, waiting) === 1,
    'one pass over the file (laterIds) answers the same as asking each conversation');
  ok(![...waiting].some((id) => trash.messages.some((m) => m.id === id)), 'and leaves out what is in Trash');
}

H('Answer and clear');
{
  const d = doc();
  const stack = answerStack(buildThreads(d.folders).threads);
  const bravo = stack[2];
  const raw = buildMessage({ from: { name: '', addr: 'you@example.com' }, to: [{ name: '', addr: 'ana@example.org' }], subject: 'Re: Bravo', text: 'Yes.\n', date: T0, inReplyTo: 'b2@x.example', references: ['b1@x.example', 'b2@x.example'] });
  const before = JSON.stringify(d.folders.find((f) => f.role === 'inbox')!.messages.filter((m) => !m.id.startsWith('b')));
  const id = answerAndClear(d, bravo, T0, { raw, sum: summarize(raw) });
  const drafts = d.folders.find((f) => f.role === 'drafts')!;
  const kept = drafts.messages.find((m) => m.id === id);
  ok(!!kept && kept.raw === raw && kept.flags.draft === true && kept.flags.seen === true && kept.added === T0, 'the reply is a draft in Drafts');
  ok(kept?.sum.subject === 'Re: Bravo', 'with its summary');
  ok(['b1', 'b2', 'b3'].every((x) => d.folders.every((f) => f.messages.every((m) => m.id !== x || !m.later))), 'the flag is gone from every message of the conversation');
  ok(isAnswered(d, bravo) && answeredCount(d, stack) === 1, 'it counts as answered');
  ok(JSON.stringify(d.folders.find((f) => f.role === 'inbox')!.messages.filter((m) => !m.id.startsWith('b'))) === before, 'nothing else changed');
  ok(new Set(d.folders.flatMap((f) => f.messages.map((m) => m.id))).size === d.folders.reduce((n, f) => n + f.messages.length, 0), 'ids stay unique');
  const none = answerAndClear(d, stack[0], T0);
  ok(none === '' && isAnswered(d, stack[0]) && drafts.messages.length === 2, 'without a reply it only clears the flag');
}

H('drafts');
{
  const d = emptyDoc();
  d.folders = d.folders.filter((f) => f.role !== 'drafts');
  const raw = buildMessage({ from: { name: '', addr: 'you@example.com' }, to: [], subject: 'x', text: 'one\n', date: T0 });
  const id = storeDraft(d, raw, summarize(raw), T0);
  const f = d.folders.find((x: Folder) => x.role === 'drafts');
  ok(!!f && f.messages.length === 1 && f.messages[0].id === id, 'a file with no Drafts folder gets one');
  ok(draftsFolder(d.folders) === f, 'and it is found again, not made twice');
  const raw2 = buildMessage({ from: { name: '', addr: 'you@example.com' }, to: [], subject: 'y', text: 'two\n', date: T0 });
  const again = storeDraft(d, raw2, summarize(raw2), T0 + 1, id);
  ok(again === id && f!.messages.length === 1 && f!.messages[0].raw === raw2 && f!.messages[0].added === T0 + 1, 'saving the draft it was opened from replaces it');
  const lost = storeDraft(d, raw2, summarize(raw2), T0 + 2, 'not-here');
  ok(lost !== 'not-here' && f!.messages.length === 2, 'a draft no longer in the file is saved as a new one');
}

H('the reply body');
{
  ok(replyBody('Yes, Friday.\r\n\n  ', '\n\nOn …, Ana wrote:\n> hi\n') === 'Yes, Friday.\n\nOn …, Ana wrote:\n> hi\n', 'what was typed, trimmed at the end, above the quote');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
