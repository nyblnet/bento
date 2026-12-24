#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail handover and print-text rig.  node scripts/test-mail-handover.ts
//
// Two pure modules:
//
//   1. mail/src/handover.ts: SOME CONVERSATIONS AS A NEW MAILBOX. Exactly the
//      messages of the chosen conversations, byte for byte, with fields this
//      version does not know; only the labels they use; the role folders; a
//      fresh docId (the caller's, never the source's); no account but the
//      local one; calendars, rules, templates and signatures only when asked;
//      none of the source's other top-level fields. parseDoc reads the result
//      with no repair, and the source is not changed.
//   2. mail/src/print-text.ts: AN HTML BODY AS TEXT for printing: tags,
//      styles, scripts and comments dropped, blocks as lines, references decoded.

import assert from 'node:assert';
import { buildMessage, summarize } from '../mail/src/mime.ts';
import { parseDoc, emptyDoc, type MailDoc, type StoredMessage } from '../mail/src/model.ts';
import { buildThreads } from '../mail/src/thread.ts';
import { handover, messagesOf, invitationUids } from '../mail/src/handover.ts';
import { htmlToText, decodeEntities, printableBody } from '../mail/src/print-text.ts';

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
const ICS = (uid: string) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'METHOD:REQUEST', 'BEGIN:VEVENT', `UID:${uid}`,
  'DTSTAMP:20261130T120000Z', 'DTSTART:20261202T100000Z', 'DTEND:20261202T110000Z', 'SUMMARY:Review',
  'ORGANIZER:mailto:ana@example.org', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');

function msg(id: string, o: { mid: string; irt?: string; at: number; subject: string; labels?: string[]; flags?: StoredMessage['flags']; cal?: string; extra?: Record<string, unknown>; bytes?: string }): StoredMessage {
  const raw = o.bytes ?? buildMessage({
    from: { name: 'Ana', addr: 'ana@example.org' }, to: [{ name: '', addr: 'you@example.com' }],
    subject: o.subject, text: `About ${o.subject}.\n`, date: o.at, messageId: o.mid,
    inReplyTo: o.irt, references: o.irt ? [o.irt] : undefined,
    calendar: o.cal ? { method: 'REQUEST', text: ICS(o.cal) } : undefined,
  });
  return { ...(o.extra ?? {}), id, raw, sum: summarize(raw), flags: o.flags ?? {}, labels: o.labels ?? [], added: T0 };
}

function source(): MailDoc {
  const d = emptyDoc();
  d.docId = 'source-doc-id';
  d.title = 'Everything';
  d.accounts.push({ id: 'acc-work', kind: 'jmap', name: 'Work', address: 'you@example.com', session: 'https://mail.example.com/jmap/session' });
  // Latin-1 bytes and a bare CR: the source must come through as the same string.
  const odd = 'From: Ben <ben@example.org>\r\nTo: you@example.com\r\nSubject: Caf\xe9 \xa3\r\nMessage-ID: <odd@x>\r\nDate: Mon, 30 Nov 2026 12:00:00 +0000\r\n\r\nBody \xff\xfe\rline\r\n';
  const inbox = d.folders.find((f) => f.role === 'inbox')!;
  const sent = d.folders.find((f) => f.role === 'sent')!;
  const archive = d.folders.find((f) => f.role === 'archive')!;
  inbox.messages.push(
    msg('a1', { mid: 'a1@x', at: T0, subject: 'Acme contract', labels: ['l-acme'], flags: { seen: true, star: true }, extra: { future: { kept: [1, 'two'] }, snoozeUntil: 5 } }),
    msg('b1', { mid: 'b1@x', at: T0 + HOUR, subject: 'Lunch', labels: ['l-personal'] }),
    msg('c1', { mid: 'c1@x', at: T0 + 2 * HOUR, subject: 'Acme review', cal: 'review-uid@x', labels: ['l-acme', 'l-urgent'] }),
    msg('o1', { mid: 'odd@x', at: T0, subject: '', bytes: odd }),
  );
  sent.messages.push(msg('a2', { mid: 'a2@x', irt: 'a1@x', at: T0 + 3 * HOUR, subject: 'Re: Acme contract', flags: { seen: true, answered: true } }));
  d.folders.push({ id: 'f-acme', name: 'Acme', messages: [msg('a3', { mid: 'a3@x', irt: 'a2@x', at: T0 + 4 * HOUR, subject: 'Re: Acme contract' })], colour: 'kept' } as never);
  d.folders.push({ id: 'f-other', name: 'Other', messages: [msg('z1', { mid: 'z1@x', at: T0, subject: 'Unrelated' })] });
  archive.messages.push(msg('d1', { mid: 'd1@x', at: T0, subject: 'Old' }));
  d.labels.push({ id: 'l-acme', name: 'Acme', color: '#E5484D', note: 'kept' } as never, { id: 'l-personal', name: 'Personal' }, { id: 'l-urgent', name: 'Urgent' }, { id: 'l-unused', name: 'Unused' });
  d.calendars[0].tz = 'Europe/Lisbon';
  d.calendars[0].events.push(
    { id: 'e-review', uid: 'review-uid@x', title: 'Review', start: '2026-12-02T10:00', tz: 'UTC', dur: 'PT1H', allDay: false, seq: 0 },
    { id: 'e-private', uid: 'private@x', title: 'Dentist', start: '2026-12-03T10:00', tz: 'UTC', dur: 'PT1H', allDay: false, seq: 0 },
  );
  d.calendars.push({ id: 'c-work', name: 'Work', color: '#30A46C', tz: 'UTC', events: [{ id: 'e-w', uid: 'w@x', title: 'Standup', start: '2026-12-02', tz: 'UTC', dur: 'P1D', allDay: true, seq: 0 }] });
  d.rules.push({ when: 'from:ana', then: 'label:acme' });
  d.templates.push({ name: 'Thanks' });
  d.signatures.push({ text: '-- me' });
  (d as Record<string, unknown>).collab = { room: 'secret-room', key: 'k' };
  d.mutes = [{ key: 'root@secret' }]; d.blocks = [{ address: 'nemesis@example.com' }];
  (d as Record<string, unknown>).readonly = true;
  (d as Record<string, unknown>).futureTop = { anything: 1 };
  // as a file would hold it: parsed once, so the source itself needs no repair
  const p = parseDoc(JSON.stringify(d));
  if (!p.ok) throw new Error('fixture did not parse');
  return p.doc;
}

const ids = (d: MailDoc) => d.folders.flatMap((f) => f.messages.map((m) => m.id)).sort();
const OPTS = { docId: 'new-doc-id', title: 'Acme handover — 2 conversations', now: '2026-12-21T10:00:00.000Z' };

H('the chosen conversations, and nothing else');
{
  const src = source();
  const before = JSON.stringify(src);
  const index = buildThreads(src.folders);
  const acme = index.of.get('a1')!.id, review = index.of.get('c1')!.id;
  const r = handover(src, [acme, review, 'no-such-thread'], OPTS);
  eq(ids(r.doc), ['a1', 'a2', 'a3', 'c1'], 'the whole Acme thread (Inbox, Sent and a folder of its own) and the review');
  eq([r.conversations, r.messages, r.events], [2, 4, 0], 'counted: 2 conversations, 4 messages, no events');
  ok(JSON.stringify(src) === before, 'the source is not changed');
  const byId = new Map(src.folders.flatMap((f) => f.messages).map((m) => [m.id, m]));
  ok(r.doc.folders.flatMap((f) => f.messages).every((m) => m.raw === byId.get(m.id)!.raw && m !== byId.get(m.id)),
    'every source is the same string, in a message object of its own');
  const a1 = r.doc.folders.flatMap((f) => f.messages).find((m) => m.id === 'a1')! as unknown as Record<string, unknown>;
  eq([a1.future, a1.snoozeUntil, a1.flags, a1.labels], [{ kept: [1, 'two'] }, 5, { seen: true, star: true }, ['l-acme']],
    'unknown fields on a kept message ride along, with its flags and labels');
  ok(a1.future !== (byId.get('a1') as unknown as Record<string, unknown>).future, 'and are copies, not shared with the open document');
  eq(r.doc.folders.map((f) => [f.id, f.role ?? '', f.messages.map((m) => m.id)]),
    [['f-inbox', 'inbox', ['a1', 'c1']], ['f-archive', 'archive', []], ['f-sent', 'sent', ['a2']], ['f-drafts', 'drafts', []], ['f-trash', 'trash', []], ['f-acme', '', ['a3']]],
    'every role folder (empty when nothing is in it), and only the other folders that hold a kept message');
  ok((r.doc.folders.find((f) => f.id === 'f-acme') as unknown as Record<string, unknown>).colour === 'kept', 'a kept folder keeps its unknown fields');
  eq(r.doc.labels.map((l) => l.id), ['l-acme', 'l-urgent'], 'labels pruned to the ones a kept message uses');
  ok((r.doc.labels[0] as unknown as Record<string, unknown>).note === 'kept', 'a kept label keeps its unknown fields');
}

H('a new document: its own id, no accounts, nothing of the source\'s own');
{
  const src = source();
  const th = buildThreads(src.folders).of.get('a1')!.id;
  const r = handover(src, [th], OPTS);
  ok(r.doc.docId === 'new-doc-id' && r.doc.docId !== src.docId, 'the docId is the fresh one given, never the source\'s');
  let threw = false;
  try { handover(src, [th], { ...OPTS, docId: src.docId }); } catch { threw = true; }
  ok(threw, 'reusing the source\'s docId is refused');
  threw = false;
  try { handover(src, [th], { ...OPTS, docId: '' }); } catch { threw = true; }
  ok(threw, 'and so is no docId');
  eq(r.doc.accounts, [{ id: 'a-local', kind: 'local', name: 'On this file' }], 'no account but the local one every file has');
  ok(!JSON.stringify(r.doc).includes('mail.example.com') && !JSON.stringify(r.doc).includes('acc-work'), 'nothing of the work account is in it');
  eq([r.doc.title, r.doc.created, r.doc.modified, r.doc.format, r.doc.version], [OPTS.title, OPTS.now, OPTS.now, 'bento/mail', 1], 'the title given, and created now');
  eq(Object.keys(r.doc).sort(), ['accounts', 'blocks', 'calendars', 'created', 'docId', 'folders', 'format', 'labels', 'modified', 'mutes', 'rules', 'signatures', 'templates', 'title', 'version'],
    'none of the source\'s other top-level fields (collab, readonly, an unknown one)');
  eq([r.doc.mutes, r.doc.blocks], [[], []], 'whom the owner muted or blocked is not handed over');
  eq([r.doc.rules, r.doc.templates, r.doc.signatures], [[], [], []], 'no rules, templates or signatures unless chosen');
  eq(r.doc.calendars, [{ id: 'c-home', name: 'Calendar', color: '#3B82F6', tz: 'Europe/Lisbon', events: [] }], 'calendars not chosen: one empty calendar, in the source\'s zone');
  const again = handover(src, [th], OPTS);
  ok(JSON.stringify(again.doc) === JSON.stringify(r.doc), 'deterministic: the same input gives the same document');
  const p = parseDoc(JSON.stringify(r.doc));
  ok(p.ok && p.repaired.length === 0, `parseDoc reads it back with no repair (${p.ok ? JSON.stringify(p.repaired) : p.err})`);
  eq(p.ok ? p.doc : null, JSON.parse(JSON.stringify(r.doc)), 'and the round trip is the same document');
}

H('calendars, rules, templates and signatures when chosen');
{
  const src = source();
  const index = buildThreads(src.folders);
  const review = index.of.get('c1')!.id, acme = index.of.get('a1')!.id;
  eq([...invitationUids(src.folders.flatMap((f) => f.messages))], ['review-uid@x'], 'the UIDs the invitations in these messages are about');
  const r = handover(src, [review, acme], { ...OPTS, calendars: true, rules: true, templates: true, signatures: true });
  eq(r.doc.calendars.map((c) => [c.id, c.events.map((e) => e.id)]), [['c-home', ['e-review']]],
    'only the event an invitation is about, in its own calendar; the dentist and the Work calendar stay behind');
  eq(r.events, 1, 'counted');
  eq([r.doc.rules, r.doc.templates, r.doc.signatures], [src.rules, src.templates, src.signatures], 'rules, templates and signatures copied');
  ok(r.doc.rules[0] !== src.rules[0], 'as copies');
  const p = parseDoc(JSON.stringify(r.doc));
  ok(p.ok && p.repaired.length === 0, 'and it still reads back with no repair');
  const none = handover(src, [acme], { ...OPTS, calendars: true });
  eq(none.doc.calendars.map((c) => c.events.length), [0], 'no invitation among them: one empty calendar');
  eq(handover(src, [], OPTS).messages, 0, 'no conversation: an empty mailbox, still a valid one');
  ok(parseDoc(JSON.stringify(handover(src, [], OPTS).doc)).ok, 'that reads back too');
}

H('messagesOf: a thread id names the whole conversation');
{
  const src = source();
  const th = buildThreads(src.folders).of.get('a3')!;
  const m = messagesOf(src, [th.id]);
  eq([[...m.ids].sort(), m.conversations], [['a1', 'a2', 'a3'], 1], 'every message of it, wherever it is filed');
  eq(messagesOf(src, ['a3']).conversations, 0, 'a message id that is not a thread id names nothing');
}

H('print-text: the words of an HTML body');
{
  eq(htmlToText('<p>Hello <b>Ana</b>,</p><p>The plan:</p><ul><li>one</li><li>two &amp; three</li></ul>'),
    'Hello Ana,\n\nThe plan:\n\n• one\n• two & three', 'paragraphs, a list, a reference');
  eq(htmlToText('<head><title>T</title><style>p{color:red}</style></head><script>alert(1)</script><!-- c --><div>Shown</div>'),
    'Shown', 'head, style, script and comments are not words');
  eq(htmlToText('a<br>b<br/>c'), 'a\nb\nc', 'line breaks');
  eq(htmlToText('1 &lt; 2 &gt; 0 &#169; &#x1F600; &unknown; &#0;'), '1 < 2 > 0 © 😀 &unknown; �', 'references decoded, unknown ones kept, a bad one replaced');
  eq(htmlToText('x < y and <3'), 'x < y and <3', 'a "<" that opens no tag is text');
  eq(htmlToText('<img src="http://track.example/p.gif" alt="">Text'), 'Text', 'an image is nothing in print');
  eq(htmlToText('<scr<script>ipt>alert(1)</script>ok'), 'ipt>alert(1)ok', 'a broken tag leaves text, which is only ever set as textContent');
  eq(decodeEntities('&AMP; &Nbsp;'), '&  ', 'names in any case');
  eq(printableBody('Plain\r\nwins\r\n', '<p>HTML</p>'), 'Plain\nwins', 'the plain part, when there is one');
  eq(printableBody('  ', '<p>Only <i>HTML</i></p>'), 'Only HTML', 'otherwise the words of the HTML');
  eq(printableBody('', ''), '', 'nothing: nothing');
  eq(htmlToText('a < b <p>c</p> d << e <!x f'), 'a < b\nc\n\nd << e <!x f', 'stray "<" among tags are text, and so is a "<!" that never closes');
}

H('print-text: a hostile body cannot stall the page');
{
  // A body of "<" with no ">" after them: reading it must take time in
  // proportion to its length. Measured as a ratio (8 times the text, best of
  // three each), so a slow machine does not fail it; rescanning the rest at
  // every "<" made it about 40 times slower, linear is about 8.
  const best = (s: string) => {
    let b = Infinity;
    for (let k = 0; k < 3; k++) { const t0 = performance.now(); htmlToText(s); b = Math.min(b, performance.now() - t0); }
    return b;
  };
  for (const unit of ['<', '< ']) {
    const small = best(unit.repeat(50_000 / unit.length)), big = best(unit.repeat(400_000 / unit.length));
    const ratio = big / Math.max(small, 5); // a few ms is timer noise
    ok(ratio < 22, `${JSON.stringify(unit)} repeated: 8 times the text takes ${ratio.toFixed(1)} times as long (${small.toFixed(0)} ms, ${big.toFixed(0)} ms), not the square`);
  }
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
