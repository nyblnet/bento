#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail files and saved-searches rig.  node scripts/test-mail-files.ts
//
// Two pure modules, both over mail a stranger wrote:
//
//   1. mail/src/files.ts: EVERY ATTACHMENT IN THE MAILBOX. Which files are
//      listed (not Trash, not Spam), in what order, what kind each is, what
//      a hostile name becomes (no path, no control or bidi characters, the
//      extension kept when it is cut), and that reading is LAZY (a message
//      with no attachment is never parsed; one already read is not read
//      again) and SLICED (it stops when told and goes on from there).
//   2. mail/src/saved-search.ts: SAVED SEARCHES. The unread count follows
//      the search's own rules; a name and query are checked; add, edit,
//      move and delete each change exactly one thing.
//
// The messages are real sources built by buildMessage and summarized by
// summarize, so the rows run on what the app would store. The format side
// of saved searches (doc.views) is in test-mail-model.ts.

import assert from 'node:assert';
import { buildMessage, summarize, parseMessage } from '../mail/src/mime.ts';
import { emptyDoc, type MailDoc, type StoredMessage } from '../mail/src/model.ts';
import { FileIndex, fileKind, fileName, filterFiles, attachmentBytes } from '../mail/src/files.ts';
import { unreadCount, viewProblem, addView, editView, removeView, moveView, viewsOf } from '../mail/src/saved-search.ts';
import { starterMail } from '../mail/src/mailstarter.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(a, b); } catch { same = false; }
  ok(same, same ? m : `${m}\n        got  ${JSON.stringify(a)}\n        want ${JSON.stringify(b)}`);
};
const H = (s: string) => console.log(`\n=== ${s} ===`);

const T0 = Date.UTC(2026, 10, 30, 12, 0, 0);
const HOUR = 3600_000;
const bytes = (s: string) => new TextEncoder().encode(s);
function msg(id: string, at: number, files: Array<[string, string, string]> = [], extra: Partial<StoredMessage> = {}, subject = `Subject ${id}`): StoredMessage {
  const raw = buildMessage({
    from: { name: `Sender ${id}`, addr: `${id}@example.org` }, to: [{ name: '', addr: 'you@example.com' }],
    subject, text: `Body ${id}.\n`, date: at, messageId: `${id}@example.org`,
    attachments: files.length ? files.map(([filename, type, text]) => ({ filename, type, bytes: bytes(text) })) : undefined,
  });
  return { id, raw, sum: summarize(raw), flags: {}, labels: [], added: at, ...extra };
}
function doc(): MailDoc {
  const d = emptyDoc();
  const box = (role: string) => d.folders.find((f) => f.role === role)!;
  box('inbox').messages.push(
    msg('a', T0, [['report.pdf', 'application/pdf', 'PDF-A'], ['photo.JPG', 'image/jpeg', 'JPEG']]),
    msg('b', T0 + HOUR, [['budget.xlsx', 'application/octet-stream', 'XLSX']]),
    msg('plain', T0 + 2 * HOUR),
  );
  box('archive').messages.push(msg('c', T0 - HOUR, [['notes.txt', 'text/plain', 'NOTES'], ['blob', 'application/x-thing', 'BLOB']]));
  box('trash').messages.push(msg('gone', T0 + 3 * HOUR, [['deleted.pdf', 'application/pdf', 'DEL']]));
  d.folders.push({ id: 'f-spam', name: 'Spam', role: 'spam', messages: [msg('junk', T0 + 4 * HOUR, [['junk.zip', 'application/zip', 'Z']])] });
  return d;
}

H('which files are listed, and in what order');
{
  const d = doc();
  const ix = new FileIndex((n) => `attachment ${n}`);
  const r = ix.collect(d);
  eq(r.files.map((f) => f.name), ['budget.xlsx', 'report.pdf', 'photo.JPG', 'notes.txt', 'blob'], 'every attachment outside Trash and Spam, newest message first, then in message order');
  ok(r.done && r.total === 3 && r.read === 3, `done, with the three messages that carry files read (${r.total}, ${r.read})`);
  eq(r.files.map((f) => f.kind), ['sheet', 'pdf', 'image', 'doc', 'other'], 'kinds by extension, any case');
  const a = r.files[1];
  eq([a.msgId, a.folderId, a.index, a.from, a.fromName, a.subject, a.date, a.size],
    ['a', 'f-inbox', 0, 'a@example.org', 'Sender a', 'Subject a', T0, 5], 'each carries its message, folder, position, sender, subject, date and size');
  ok(ix.parsed === 3, `the message with no attachment is never parsed (${ix.parsed} parsed)`);
  ix.collect(d);
  ok(ix.parsed === 3, 'a second look reads nothing again (cached by message id)');
  d.folders[0].messages[1] = msg('b', T0 + HOUR, [['budget-v2.xlsx', 'application/octet-stream', 'XLSX2']]);
  const r2 = ix.collect(d);
  ok(ix.parsed === 4 && r2.files[0].name === 'budget-v2.xlsx', 'a message whose source changed is read again');
  const archived = d.folders[1].messages.splice(0, 1);
  d.folders.find((f) => f.role === 'trash')!.messages.push(...archived);
  ok(!ix.collect(d).files.some((f) => f.msgId === 'c'), 'a message moved to Trash leaves the list');
}

H('reading is sliced: it stops when told and goes on from there');
{
  const d = emptyDoc();
  for (let i = 0; i < 50; i++) d.folders[0].messages.push(msg(`m${i}`, T0 + i * HOUR, [[`f${i}.pdf`, 'application/pdf', `x${i}`]]));
  const ix = new FileIndex((n) => `attachment ${n}`);
  let budget = 10;
  const first = ix.collect(d, () => budget-- > 0);
  ok(!first.done && first.read === 10 && first.total === 50 && first.files.length === 10, `a slice of ten (${first.read} of ${first.total})`);
  let slices = 1, last = first;
  while (!last.done && slices < 20) { budget = 10; last = ix.collect(d, () => budget-- > 0); slices++; }
  ok(last.done && slices === 5 && ix.parsed === 50 && last.files.length === 50, `five slices read all fifty, each once (${slices}, ${ix.parsed})`);
  ok(last.files[0].name === 'f49.pdf' && last.files[49].name === 'f0.pdf', 'and the list is newest first');
}

H('a hostile name becomes text that cannot mislead or escape');
{
  eq(fileName('invoice\u202Efdp.exe', 'x'), 'invoice_fdp.exe', 'a right-to-left override shows as _ instead of reversing the extension');
  eq(fileName('a\u2066b\u200Fc\u061Cd\uFEFF.txt', 'x'), 'a_b_c_d_.txt', 'every bidi and zero-width control likewise');
  eq(fileName('../../etc/passwd', 'x'), '_.._etc_passwd', 'no path: separators become _ and leading dots go');
  eq(fileName('<img src=x onerror=alert(1)>.png', 'x'), '_img src=x onerror=alert(1)_.png', 'markup characters that are reserved in file names become _ (and the rest is only ever text)');
  eq(fileName('tab\there\u0085.doc', 'x'), 'tab_here_.doc', 'C0 and C1 control characters become _');
  eq(fileName('   ', 'attachment 1'), 'attachment 1', 'an empty name gets the fallback');
  const long = fileName(`${'a'.repeat(300)}.pdf`, 'x');
  ok(long.length === 120 && long.endsWith('.pdf'), `a very long name is cut to 120 characters and keeps its extension (${long.length})`);
  const emoji = fileName(`${'😀'.repeat(100)}.pdf`, 'x');
  ok(emoji.length <= 120 && !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(emoji) && emoji.endsWith('.pdf'), 'and never cuts a character in half');
  eq([fileKind('x.PDF'), fileKind('x.tar.gz'), fileKind('noext', 'image/png'), fileKind('noext', 'text/csv'), fileKind('.png')], ['pdf', 'other', 'image', 'sheet', 'other'],
    'kind: the extension decides; a name without one falls back to the declared type');
  const d = emptyDoc();
  d.folders[0].messages.push(msg('h', T0, [['evil\u202Egpj.exe', 'image/jpeg', 'MZ']]));
  const f = new FileIndex((n) => `attachment ${n}`).collect(d).files[0];
  ok(f.name === 'evil_gpj.exe' && f.kind === 'other', `the listed name is the safe one, and its kind follows what it really ends in (${f.name}, ${f.kind})`);
}

H('the filter: a name substring and a kind');
{
  const files = new FileIndex((n) => `attachment ${n}`).collect(doc()).files;
  eq(filterFiles(files, 'REP', '').map((f) => f.name), ['report.pdf'], 'by name, any case');
  eq(filterFiles(files, '', 'image').map((f) => f.name), ['photo.JPG'], 'by kind');
  eq(filterFiles(files, 'o', 'doc').map((f) => f.name), ['notes.txt'], 'both at once');
  ok(filterFiles(files, '  ', '') === files, 'nothing to filter: the same list');
}

H('save reads the bytes again, exactly as the MIME part holds them');
{
  const d = doc();
  const a = d.folders[0].messages[0];
  const got = attachmentBytes(a, 1)!;
  const part = parseMessage(a.raw).attachments[1];
  ok(got.filename === 'photo.JPG' && Buffer.from(got.bytes).equals(Buffer.from(part.bytes)) && new TextDecoder().decode(got.bytes) === 'JPEG', 'the second attachment of a message, byte for byte');
  ok(attachmentBytes(a, 9) === null, 'a position that is not there: nothing');
}

H('the starter mailbox lists its one attachment');
{
  const d = emptyDoc();
  const start = starterMail(T0);
  d.folders.find((f) => f.role === 'inbox')!.messages.push(...start.inbox);
  d.folders.find((f) => f.role === 'sent')!.messages.push(...start.sent);
  const files = new FileIndex((n) => `attachment ${n}`).collect(d).files;
  eq(files.map((f) => [f.name, f.kind, f.fromName]), [['thursday-notes.txt', 'doc', files[0]?.fromName]], 'thursday-notes.txt, a document');
}

H('saved searches');
{
  const d = doc();
  d.folders[0].messages[0].flags.seen = true;
  ok(unreadCount(d, 'has:attachment', 'UTC') === 2, 'an unread count, by the search\'s own rules: Trash and Spam left out (2)');
  ok(unreadCount(d, 'has:attachment in:trash', 'UTC') === 1, 'unless an in: term asks for them');
  ok(unreadCount(d, '   ', 'UTC') === 0 && unreadCount(d, 'subject:zzz', 'UTC') === 0, 'a search for nothing, or with no hit, counts none');
  d.folders[0].messages[1].flags.draft = true;
  ok(unreadCount(d, 'has:attachment', 'UTC') === 1, 'a draft is never unread');
  ok(unreadCount(d, 'needle', 'UTC', (id) => (id === 'c' ? 'a needle in the body' : undefined)) === 1, 'body text counts when the index has it');
  eq([viewProblem(d, '', 'x'), viewProblem(d, 'N', '  '), viewProblem(d, 'N', 'x')], ['name', 'query', ''], 'a name and a query are needed');
  ok(viewsOf(d).length === 0 && d.views === undefined, 'a document with no saved search has no views field at all');
  const id1 = addView(d, '  Files  ', ' has:attachment ');
  const id2 = addView(d, 'Unread', 'is:unread');
  eq(viewsOf(d).map((v) => [v.name, v.query]), [['Files', 'has:attachment'], ['Unread', 'is:unread']], 'add trims the name and the query, in order');
  ok(/^v-/.test(id1) && id1 !== id2, 'each gets its own id');
  ok(viewProblem(d, 'files', 'x') === 'taken' && viewProblem(d, 'files', 'x', id1) === '', 'a second one may not take a name (any case), except its own');
  editView(d, id1, 'Attachments', 'has:attachment -from:ben');
  eq(viewsOf(d)[0], { id: id1, name: 'Attachments', query: 'has:attachment -from:ben' }, 'edit changes the name and the query, nothing else');
  ok(moveView(d, id2, -1) && viewsOf(d)[0].id === id2 && !moveView(d, id2, -1), 'move up, and not past the top');
  removeView(d, id2);
  eq(viewsOf(d).map((v) => v.id), [id1], 'delete removes that one');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
