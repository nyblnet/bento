#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail Google Takeout import rig.  node scripts/test-mail-takeout.ts
//
// Leaving Gmail with your labels. A Takeout export is one .mbox whose
// messages carry Gmail's X-Gmail-Labels and X-GM-THRID headers. This rig holds:
//
//   1. mail/src/takeout.ts: the label list parser (quoted labels with commas,
//      doubled quotes, encoded words, raw UTF-8), the first-header-wins reader,
//      and what each label means (folder by precedence, star, unread, the
//      labels that are read and not kept, nested user labels).
//   2. Hostile names: markup stays text, direction overrides and controls are
//      taken out, 10,000 labels on one message are capped and counted, and an
//      import creates at most MAX_NEW_LABELS labels.
//   3. mail/src/mail-import.ts: a generated Takeout mbox read through a real
//      File, streamed in small chunks to the same result as one big chunk,
//      placed by placeImport into folders with labels created once with ids
//      derived from the name; a re-import adds nothing (Message-ID + size);
//      an Outlook mbox and an .eml still go to the inbox as before.
//   4. Gmail's thread id joins what Gmail joined (thread.ts), and parseDoc
//      keeps a valid one and drops one that is not digits, reported.

import assert from 'node:assert';
import { buildMessage, summarize } from '../mail/src/mime.ts';
import { emptyDoc, parseDoc, type MailDoc, type StoredMessage } from '../mail/src/model.ts';
import { buildThreads } from '../mail/src/thread.ts';
import {
  splitGmailLabels, gmailHeaders, placeGmail, cleanLabelName, labelFor,
  MAX_PER_MESSAGE, MAX_NEW_LABELS, MAX_NAME,
} from '../mail/src/takeout.ts';
import { readMailFiles, placeImport, knownKeys, dupKey, type ImportResult } from '../mail/src/mail-import.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(a, b); } catch { same = false; }
  ok(same, same ? m : `${m}\n        got  ${JSON.stringify(a)}\n        want ${JSON.stringify(b)}`);
};
const H = (s: string) => console.log(`\n=== ${s} ===`);

const T0 = Date.UTC(2026, 10, 30, 12, 0, 0);

/** One Takeout-shaped message: Gmail's two headers on top, then the message. */
function gmailMsg(o: { mid: string; labels: string; thr?: string; subject?: string; refs?: string[]; at?: number; text?: string }): string {
  const body = buildMessage({
    from: { name: 'Ana', addr: 'ana@example.org' }, to: [{ name: '', addr: 'you@example.com' }],
    subject: o.subject ?? `About ${o.mid}`, text: o.text ?? `Body of ${o.mid}.\n`, date: o.at ?? T0,
    messageId: o.mid, references: o.refs, inReplyTo: o.refs?.at(-1),
  });
  return `X-GM-THRID: ${o.thr ?? '1700000000000000001'}\r\nX-Gmail-Labels: ${o.labels}\r\n${body}`;
}
const mbox = (msgs: string[]): string => msgs.map((m) => `From 1700000000000000001@xxx Mon Nov 30 12:00:00 +0000 2026\r\n${m.replace(/\r\nFrom /g, '\r\n>From ')}\r\n`).join('');
const file = (text: string, name: string) => new File([Buffer.from(text, 'latin1')], name);
const hooks = { progress() {}, cancelled: () => false };

async function importInto(doc: MailDoc, files: File[], chunk?: number): Promise<ImportResult> {
  const taken = new Set<string>();
  for (const f of doc.folders) for (const m of f.messages) taken.add(m.id);
  const res = await readMailFiles(files, knownKeys(doc), taken, hooks, chunk);
  placeImport(doc, res);
  return res;
}
const folderOf = (doc: MailDoc, mid: string) => doc.folders.find((f) => f.messages.some((m) => m.sum.msgid === mid));
const msgOf = (doc: MailDoc, mid: string): StoredMessage | undefined => doc.folders.flatMap((f) => f.messages).find((m) => m.sum.msgid === mid);
const labelNames = (doc: MailDoc, m: StoredMessage | undefined) => (m?.labels ?? []).map((id) => doc.labels.find((l) => l.id === id)?.name);

// ───────────────────────────────────────────────────── the label list

H('X-Gmail-Labels is a comma list with CSV quoting');
eq(splitGmailLabels('Inbox,Important,Opened,Category Promotions'), ['Inbox', 'Important', 'Opened', 'Category Promotions'], 'plain labels split on commas');
eq(splitGmailLabels('Inbox,"a, b",Work/Projects'), ['Inbox', 'a, b', 'Work/Projects'], 'a quoted label keeps its comma; a nested label keeps its /');
eq(splitGmailLabels('"say ""hi""",x'), ['say "hi"', 'x'], 'a doubled quote inside quotes is one quote');
eq(splitGmailLabels(' Inbox , ,Starred,'), ['Inbox', 'Starred'], 'items are trimmed and empty ones dropped');
eq(splitGmailLabels('"open, never closed'), ['open, never closed'], 'an unclosed quote runs to the end and does not throw');
eq(splitGmailLabels(''), [], 'an empty value is no labels');

H('Gmail\'s headers: from the header block only, the first one wins');
{
  const raw = 'X-GM-THRID: 123456789\r\nX-Gmail-Labels: Inbox,\r\n Starred\r\nX-Gmail-Labels: Trash\r\nSubject: s\r\n\r\nX-Gmail-Labels: Spam\r\n';
  const h = gmailHeaders(raw);
  eq(h.labels, 'Inbox, Starred', 'a folded value is unfolded');
  eq(placeGmail(h.labels!).role, 'inbox', 'a second X-Gmail-Labels further down does not override the first');
  eq(h.thread, '123456789', 'the thread id is read');
  eq(gmailHeaders('Subject: s\r\n\r\nX-Gmail-Labels: Spam\r\n').labels, null, 'a header in the body is not a header');
  eq(gmailHeaders('X-GM-THRID: 12; DROP\r\nSubject: s\r\n\r\n').thread, '', 'a thread id that is not digits is ignored');
  eq(gmailHeaders('x-gmail-labels: Sent\r\n\r\n').labels, 'Sent', 'the header name is matched in any case');
  // a stranger's message in an Apple Mail / Thunderbird export: the receiving
  // server's Received sits on top, the sender's own Gmail headers below it
  const planted = 'Return-Path: <a@x.example>\r\nReceived: from mx.x.example by me\r\nX-GM-THRID: 42\r\n' +
    'X-Gmail-Labels: Inbox,Starred,Verify your account\r\nSubject: s\r\n\r\nb\r\n';
  eq(gmailHeaders(planted), { labels: null, thread: '' }, 'Gmail headers below a Received header are the sender\'s and are not read');
  eq(gmailHeaders('X-GM-THRID: 7\r\nX-Gmail-Labels: Inbox\r\nDelivered-To: y@x\r\nReceived: by mx\r\nSubject: s\r\n\r\n'),
    { labels: 'Inbox', thread: '7' }, 'Takeout\'s own, above the Received headers, are read');
}

// ────────────────────────────────────────────────────────── the meaning

H('what each label means');
eq(placeGmail('Inbox,Opened').role, 'inbox', 'Inbox → the inbox');
eq(placeGmail('Sent,Opened').role, 'sent', 'Sent → Sent');
eq(placeGmail('Sent Mail').role, 'sent', 'the older "Sent Mail" → Sent');
eq(placeGmail('Drafts').role, 'drafts', 'Drafts → Drafts');
eq(placeGmail('Drafts').flags, { seen: true, draft: true }, 'a draft is marked a draft and is not unread');
eq(placeGmail('Trash,Inbox,Starred').role, 'trash', 'Trash wins over Inbox');
eq(placeGmail('Spam,Inbox').role, 'spam', 'Spam wins over Inbox');
eq(placeGmail('Inbox,Sent').role, 'inbox', 'mail to yourself (Inbox and Sent) is in the inbox');
eq(placeGmail('Opened,Category Updates,Important').role, 'archive', 'no Inbox, Sent, Drafts, Trash or Spam → Archive');
eq(placeGmail('Archived,Opened').role, 'archive', 'Archived → Archive');
eq(placeGmail('Inbox,Starred,Opened').flags, { seen: true, star: true }, 'Starred → the star; read when not Unread');
eq(placeGmail('Inbox,Unread').flags, { seen: false }, 'Unread → not seen');
eq(placeGmail('Inbox,Important,Opened,Category Promotions,Category Social,Chat,Starred,Unread').labels, [],
  'Important, Opened, Category …, Chat, Starred and Unread create no label');
eq(placeGmail('Inbox,Work/Projects,"a, b",Receipts,Receipts').labels, ['Work/Projects', 'a, b', 'Receipts'], 'user labels are kept by name, once, nested with /');
eq(placeGmail('INBOX,STARRED').flags.star, true, 'system labels are matched in any case');
eq(placeGmail('=?UTF-8?Q?Re=C3=A7us?=,Inbox').labels, ['Reçus'], 'an encoded-word label is decoded');
eq(placeGmail(`=?UTF-8?B?${Buffer.from('Reçus, 2026').toString('base64')}?=,Inbox`).labels, ['Reçus, 2026'],
  'an encoded-word label whose text holds a comma stays one label');
eq(placeGmail(Buffer.from('Inbox,Café', 'utf8').toString('latin1')).labels, ['Café'], 'a raw UTF-8 label is read as UTF-8');

H('a label name is text, and hostile names are cut down');
eq(placeGmail('Inbox,<img src=x onerror=alert(1)>').labels, ['<img src=x onerror=alert(1)>'], 'markup stays as the literal text of the name');
eq(cleanLabelName('abc\u202Egpj.exe'), 'abcgpj.exe', 'a right-to-left override is taken out');
eq(cleanLabelName('a\u0000b\u001bc\u200Fd\u2066e'), 'abcde', 'controls, marks and isolates are taken out');
eq(cleanLabelName('  Work/Projects\t\n '), 'Work/Projects', 'stray whitespace is trimmed; a nested name keeps its /');
eq(cleanLabelName('see https://x.example'), 'see https://x.example', 'a // in a name is kept as written');
eq(cleanLabelName('\u202E\u0007'), '', 'a name of nothing but controls is no name');
eq(cleanLabelName('x'.repeat(10_000)).length, MAX_NAME, `a name is capped at ${MAX_NAME} characters`);
eq(cleanLabelName('x'.repeat(MAX_NAME - 1) + '😀').length, MAX_NAME - 1, 'the cap never leaves half of a surrogate pair');
{
  const many = Array.from({ length: 10_000 }, (_, i) => `L${i}`).join(',');
  const t0 = performance.now();
  const g = placeGmail(`Inbox,${many}`);
  const ms = performance.now() - t0;
  eq([g.labels.length, g.over], [MAX_PER_MESSAGE, 10_000 - MAX_PER_MESSAGE], `10,000 labels on one message: ${MAX_PER_MESSAGE} kept, the rest counted`);
  ok(ms < 500, `and it takes ${ms.toFixed(0)} ms (under 500)`);
}

H('labels are created once, with ids derived from the name');
{
  const a = emptyDoc().labels, b = emptyDoc().labels;
  const ia = labelFor(a, 'Work/Projects'), ib = labelFor(b, 'Work/Projects');
  ok(ia === ib && /^l-g-/.test(ia), `the same name gives the same id in two files (${ia})`);
  eq(labelFor(a, 'Work/Projects'), ia, 'a second ask for the same name gives the same label');
  eq(a.length, 1, 'and creates nothing');
  const c = [{ id: ia, name: 'something else' }];
  ok(labelFor(c, 'Work/Projects') === `${ia}~`, 'an id taken by another label gets a ~');
  const d = [{ id: 'l-mine', name: 'Receipts' }];
  eq(labelFor(d, 'Receipts'), 'l-mine', 'a label the file already has by that name is used, not doubled');
}

// ─────────────────────────────────────────────────────────── the import

const TAKEOUT = [
  gmailMsg({ mid: 'in1@g', labels: 'Inbox,Opened,Category Promotions,Work/Projects', thr: '100' }),
  gmailMsg({ mid: 'in2@g', labels: 'Inbox,Unread,Important,Work/Projects,"Travel, 2026"', thr: '101' }),
  gmailMsg({ mid: 'star@g', labels: 'Starred,Opened,Receipts', thr: '102' }),
  gmailMsg({ mid: 'arch@g', labels: 'Opened,Category Updates,Receipts', thr: '103' }),
  gmailMsg({ mid: 'sent@g', labels: 'Sent,Opened,Work/Projects', thr: '100', subject: 'Changed subject, no References' }),
  gmailMsg({ mid: 'draft@g', labels: 'Drafts', thr: '104' }),
  gmailMsg({ mid: 'trash@g', labels: 'Trash,Opened,Receipts', thr: '105' }),
  gmailMsg({ mid: 'spam@g', labels: 'Spam,Unread', thr: '106' }),
  // the header is bytes: the override goes in as its UTF-8; the body has a bare "From " line (QP would hide it)
  gmailMsg({ mid: 'evil@g', labels: `Inbox,"<b onmouseover=alert(1)>x</b>",${Buffer.from('\u202Eevil', 'utf8').toString('latin1')}`, thr: '107', text: 'From the start of a line\nFrom here too\n' })
    .replace(/=46rom/g, 'From'),
];

await (async () => {
  H('a Takeout mbox is placed as Gmail had it');
  const doc = emptyDoc();
  ok(!doc.folders.some((f) => f.role === 'spam'), 'the new file has no Spam folder (control)');
  const res = await importInto(doc, [file(mbox(TAKEOUT), 'All mail Including Spam and Trash.mbox')]);
  eq(res.added.length, TAKEOUT.length, 'every message is read');
  eq(res.takeout, { messages: 9, labels: 5, starred: 1, unread: 2, labelsLeftOut: 0 }, 'the summary: messages, labels, starred, unread');
  eq(['in1@g', 'in2@g', 'evil@g'].map((m) => folderOf(doc, m)?.role), ['inbox', 'inbox', 'inbox'], 'Inbox mail is in the inbox');
  eq(folderOf(doc, 'star@g')?.role, 'archive', 'a starred message with no Inbox is in Archive');
  eq(folderOf(doc, 'arch@g')?.role, 'archive', 'an archived message is in Archive');
  eq(folderOf(doc, 'sent@g')?.role, 'sent', 'sent mail is in Sent');
  eq(folderOf(doc, 'draft@g')?.role, 'drafts', 'a draft is in Drafts');
  eq(folderOf(doc, 'trash@g')?.role, 'trash', 'trash is in Trash');
  eq(folderOf(doc, 'spam@g')?.role, 'spam', 'spam is in a Spam folder, added for it');
  eq(msgOf(doc, 'star@g')?.flags, { seen: true, star: true }, 'the starred message is starred and read');
  eq(msgOf(doc, 'in2@g')?.flags, { seen: false }, 'the unread message is unread');
  eq(msgOf(doc, 'draft@g')?.flags, { seen: true, draft: true }, 'the draft is a draft');
  eq(labelNames(doc, msgOf(doc, 'in2@g')), ['Work/Projects', 'Travel, 2026'], 'a message carries its user labels, a quoted one with its comma');
  eq(doc.labels.map((l) => l.name).sort(), ['<b onmouseover=alert(1)>x</b>', 'Receipts', 'Travel, 2026', 'Work/Projects', 'evil'].sort(),
    'each label is created once; Important, Opened, Category … are not labels; the override is gone');
  ok(doc.labels.every((l) => /^l-g-[0-9a-z]+~*$/.test(l.id)), 'every new label has a derived id');
  eq(doc.labels.map((l) => l.name), ['<b onmouseover=alert(1)>x</b>', 'Receipts', 'Travel, 2026', 'Work/Projects', 'evil'], 'new labels are added in name order');
  ok(!msgOf(doc, 'in1@g')?.raw.startsWith('From '), 'the stored source has no From_ line');
  ok(msgOf(doc, 'evil@g')!.raw.includes('\nFrom here too'), 'an escaped From in a body is unescaped');

  H('Gmail\'s thread id joins what Gmail joined');
  const ix = buildThreads(doc.folders);
  const th = ix.of.get(msgOf(doc, 'in1@g')!.id)!;
  eq(th.items.map((x) => x.msg.sum.msgid).sort(), ['in1@g', 'sent@g'], 'a reply with no References and a new subject stays in its Gmail conversation');
  eq(msgOf(doc, 'in1@g')?.sum.gthr, '100', 'the thread id is kept on the summary');
  const trashTh = ix.of.get(msgOf(doc, 'trash@g')!.id)!;
  eq(trashTh.items.length, 1, 'Trash is still kept apart');

  H('re-importing adds nothing');
  const before = JSON.stringify(doc);
  const again = await importInto(doc, [file(mbox(TAKEOUT), 'All mail Including Spam and Trash.mbox')]);
  eq([again.added.length, again.skipped], [0, TAKEOUT.length], 'the same export again: nothing added, every message skipped');
  eq(JSON.stringify(doc), before, 'and the document is unchanged');
  const edited = gmailMsg({ mid: 'in1@g', labels: 'Inbox', thr: '100', text: 'A different, longer body for the same id.\n' });
  const third = await importInto(doc, [file(mbox([edited]), 'x.mbox')]);
  eq(third.added.length, 1, 'the same Message-ID with a different size is a different message (Message-ID + size)');

  H('the file round-trips through parseDoc');
  const back = parseDoc(JSON.stringify(doc));
  ok(back.ok && back.repaired.length === 0, `an imported file opens with nothing to repair (${back.ok ? back.repaired.join('; ') : ''})`);
  if (back.ok) eq(back.doc.folders.flatMap((f) => f.messages).find((m) => m.sum.msgid === 'in1@g')?.sum.gthr, '100', 'the thread id survives a save and an open');
})();

await (async () => {
  H('streamed: small chunks give what one chunk gives');
  const text = mbox(TAKEOUT);
  const a = emptyDoc(), b = emptyDoc();
  const ra = await importInto(a, [file(text, 'a.mbox')]);
  const rb = await importInto(b, [file(text, 'a.mbox')], 700);
  eq(rb.added.map((m) => m.raw), ra.added.map((m) => m.raw), 'the same sources, byte for byte, read 700 bytes at a time');
  eq(rb.gmail.map((g) => g?.role), ra.gmail.map((g) => g?.role), 'and the same placement');
  const big = gmailMsg({ mid: 'big@g', labels: 'Inbox', text: 'y'.repeat(5000) + '\n' });
  const rc = await importInto(emptyDoc(), [file(mbox([TAKEOUT[0], big, TAKEOUT[2]]), 'b.mbox')], 512);
  eq(rc.added.map((m) => m.sum.msgid), ['in1@g', 'big@g', 'star@g'], 'a message ten times longer than a chunk is read whole');
  const progress: Array<[number, number]> = [];
  const many = Array.from({ length: 3000 }, (_, i) => gmailMsg({ mid: `n${i}@g`, labels: 'Inbox' }));
  await readMailFiles([file(mbox(many), 'm.mbox')], new Set(), new Set(), { progress: (d, t) => progress.push([d, t]), cancelled: () => false }, 64 * 1024);
  ok(progress.length > 1 && progress.at(-1)![0] === 3000 && progress.at(-1)![1] === 3000, `progress is reported while reading and ends at 3,000 of 3,000 (${progress.length} reports)`);
})();

await (async () => {
  H('an import creates at most MAX_NEW_LABELS labels');
  const msgs = Array.from({ length: 6 }, (_, i) => gmailMsg({ mid: `cap${i}@g`, labels: 'Inbox,' + Array.from({ length: 100 }, (_, j) => `L${i}-${j}`).join(',') }));
  const doc = emptyDoc();
  const res = await importInto(doc, [file(mbox(msgs), 'cap.mbox')]);
  eq(doc.labels.length, MAX_NEW_LABELS, `600 distinct labels: ${MAX_NEW_LABELS} created`);
  eq(res.takeout?.labelsLeftOut, 100, 'the other 100 are counted for the summary');
})();

await (async () => {
  H('other mail files work as before');
  const outlook = buildMessage({ from: { name: '', addr: 'o@example.org' }, to: [{ name: '', addr: 'you@example.com' }], subject: 'Outlook', text: 'x\n', date: T0, messageId: 'ol@x' });
  const eml = buildMessage({ from: { name: '', addr: 'e@example.org' }, to: [{ name: '', addr: 'you@example.com' }], subject: 'Eml', text: 'x\n', date: T0, messageId: 'eml@x' });
  const doc = emptyDoc();
  const res = await importInto(doc, [file(mbox([outlook]), 'Outlook.mbox'), file(eml, 'one.eml')]);
  eq(res.takeout, null, 'an mbox with no Gmail headers is not a Takeout');
  eq([folderOf(doc, 'ol@x')?.role, folderOf(doc, 'eml@x')?.role], ['inbox', 'inbox'], 'an Outlook mbox message and an .eml go to the inbox');
  eq([msgOf(doc, 'ol@x')?.flags, msgOf(doc, 'ol@x')?.labels], [{}, []], 'with no flags and no labels, as before');
  eq(doc.labels.length, 0, 'and no labels are created');
  const again = await importInto(doc, [file(eml, 'one.eml')]);
  eq(again.skipped, 1, 'an .eml imported twice is skipped');
  const noId = 'From: n@example.org\r\nSubject: no id\r\n\r\nbody\r\n';
  const d2 = emptyDoc();
  await importInto(d2, [file(noId, 'n.eml')]);
  eq((await importInto(d2, [file(noId, 'n.eml')])).skipped, 1, 'a message with no Message-ID is a duplicate by its bytes');
  ok(dupKey('', noId) !== dupKey('', noId.replace('body', 'bodx')), 'and a different body with no Message-ID is not');
  const cal = await readMailFiles([file('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n', 'x.txt')], new Set(), new Set(), hooks);
  eq(cal.calendars, 1, 'a calendar is still sent to the calendar');
  const junk = await readMailFiles([file('just some words\n', 'notes.txt')], new Set(), new Set(), hooks);
  eq(junk.notMail, ['notes.txt'], 'a file that is not mail is still named');
})();

H('the format: a Gmail thread id is additive and repaired');
{
  const doc = emptyDoc();
  const raw = 'Subject: s\r\nMessage-ID: <a@x>\r\n\r\nb\r\n';
  doc.folders[0].messages.push({ id: 'm1', raw, sum: { ...summarize(raw), gthr: '42' }, flags: {}, labels: [], added: 0 });
  doc.folders[0].messages.push({ id: 'm2', raw, sum: { ...summarize(raw), gthr: '<b>' } as StoredMessage['sum'], flags: {}, labels: [], added: 0 });
  const r = parseDoc(JSON.stringify(doc));
  ok(r.ok, 'the file opens');
  if (r.ok) {
    eq(r.doc.folders[0].messages.map((m) => m.sum.gthr), ['42', undefined], 'a digit thread id is kept; one that is not digits is dropped');
    ok(r.repaired.some((x) => /messages\[1\]: dropped a Gmail thread id/.test(x)), 'and the drop is reported');
  }
  const plain = parseDoc(JSON.stringify(emptyDoc()));
  ok(plain.ok && plain.doc.folders.every((f) => f.messages.every((m) => !('gthr' in m.sum))), 'mail with no thread id gets none');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
