#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail import limits rig.  node scripts/test-mail-import-limits.ts
//
// An import must never leave the person with an open mailbox that fails at
// Save, and must survive any file a stranger made. This rig holds:
//
//   1. mail/src/capacity.ts predicts the saved length EXACTLY for a plain
//      save: rawCost against JSON.stringify on binary sources, controls,
//      quotes, '<', non-Latin text and lone surrogates; docCost against the
//      kernel's own docText(outgoing('doc', doc)) with its '<' escape, on
//      generated mailboxes of 40 and 1,500 messages.
//   2. The password factor: the kernel's real encodeDocBody envelope is never
//      longer than the estimate, and the estimate is within 300 chars of it
//      (base64 of the UTF-8 JSON plus the 16-byte tag, no compression).
//   3. readMailFiles with a fit: the newest messages that fit are kept, every
//      older one is left out (counted), the result really saves within the
//      limit, a Takeout summary counts only what is kept; and when nothing
//      fits, nothing is added.
//   4. Hostile mbox files: deep multipart nesting, a 10,000-header message, a
//      megabyte header line, a message past 50 MB with no next "From " line
//      (skipped while streaming), each skipped and counted with the rest
//      imported; a missing final boundary and "From " lines inside bodies
//      (mboxrd ">From " and an unescaped one mid-paragraph) import as mail.

import assert from 'node:assert';
import { buildMessage, bytesToBinary, parseMessage, IMPORT_CAPS } from '../mail/src/mime.ts';
import { emptyDoc, type MailDoc, type StoredMessage } from '../mail/src/model.ts';
import { outgoing } from '../mail/src/outgoing.ts';
import {
  rawCost, docCost, savedChars, fill, messageCost, limitInForce, LIMIT, ENGINE_STRING_MAX, WARN_AT, IMPORT_SLACK,
  type Cost,
} from '../mail/src/capacity.ts';
import { readMailFiles, placeImport, knownKeys, type ImportFit, type ImportResult } from '../mail/src/mail-import.ts';
import { docText, encodeDocBody, setEncryptionPassword } from '../kernel/src/save.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(a, b); } catch { same = false; }
  ok(same, same ? m : `${m}\n        got  ${JSON.stringify(a)}\n        want ${JSON.stringify(b)}`);
};
const H = (s: string) => console.log(`\n=== ${s} ===`);

// a seeded generator, so a failure is the same failure every run
let seed = 0x2545f491;
const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 2 ** 32; };
const bytes = (n: number) => { const u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = Math.floor(rnd() * 256); return u; };

const T0 = Date.UTC(2026, 10, 30, 12, 0, 0);
const SHELL = 131_072;                          // a stand-in shell length: the estimate adds it as given

/** Mail of every shape that costs differently in JSON. */
function sampleMessage(i: number, at = T0 + i * 60_000): string {
  const kind = i % 5;
  const text = kind === 0 ? `Plain words ${i}. `.repeat(1 + (i % 40))
    : kind === 1 ? `Grüße, "quoted" \\ back\tslash <b>${i}</b> ☃ 😀\n`.repeat(1 + (i % 9))
    : kind === 2 ? 'line\r\n'.repeat(50) + '\x00\x01\x1f\x7f'
    : kind === 3 ? '<html><body><p>Newsletter</p></body></html>'.repeat(20)
    : 'x';
  const m = buildMessage({
    from: { name: kind === 1 ? 'Zoë 李 😀' : 'Ana', addr: `a${i}@example.org` }, to: [{ name: '', addr: 'you@example.com' }],
    subject: kind === 1 ? `Ünïcode <${i}> "q"` : `About ${i}`, text, date: at, messageId: `m${i}@x`,
    attachments: kind === 4 ? [{ filename: `f${i}.bin`, type: 'application/octet-stream', bytes: bytes(200 + Math.floor(rnd() * 4000)) }] : undefined,
  });
  // and 8-bit bytes in the raw source itself (a binary string: chars 0x80-0xFF)
  return kind === 2 ? m + bytesToBinary(bytes(300)) + '\r\n' : m;
}

function genDoc(n: number): MailDoc {
  const doc = emptyDoc();
  const inbox = doc.folders.find((f) => f.role === 'inbox') ?? doc.folders[0];
  for (let i = 0; i < n; i++) {
    const raw = sampleMessage(i);
    const m: StoredMessage = {
      id: `m${i}`, raw, sum: { from: `a${i}@example.org`, fromName: i % 3 ? 'Zoë 😀 <x>' : '', to: ['you@example.com'], subject: `S "${i}" <t>`, date: T0 + i, snippet: 'snip\u2028pet \ud800 lone', msgid: `m${i}@x`, refs: [], att: 0, cal: false },
      flags: { seen: i % 2 === 0, ...(i % 7 ? {} : { star: true }) }, labels: i % 4 ? [] : ['l1'], added: T0,
    };
    inbox.messages.push(m);
  }
  doc.labels.push({ id: 'l1', name: 'Work <&> "x"' });
  return doc;
}

/** What a plain save writes in #bento-doc: the kernel's own docText of outgoing(), '<'-escaped, between two line breaks. */
const plainBody = (doc: MailDoc) => { const s = docText(outgoing('doc', doc)); return '\n' + s.replace(/</g, '\\u003c') + '\n'; };

// ───────────────────────────────────────────── 1. exact for a plain save

H('rawCost is exactly what JSON.stringify costs');
{
  const cases: Array<[string, string]> = [
    ['ascii', 'hello world'],
    ['binary bytes 0x00-0xFF', bytesToBinary(Uint8Array.from({ length: 256 }, (_, i) => i))],
    ['random binary 64 KB', bytesToBinary(bytes(65536))],
    ['quotes, backslashes, <', '"\\<</script>'.repeat(30)],
    ['controls and named escapes', '\b\f\n\r\t\x00\x0b\x1f'],
    ['non-Latin text and a surrogate pair', 'Grüße 李 😀 \u2028'],
    ['lone surrogates', '\ud800x\udc00\ud83d'],
  ];
  for (const [what, s] of cases) {
    const j = JSON.stringify(s);
    const c = rawCost(s);
    let lt = 0; for (const ch of s) if (ch === '<') lt++;
    eq([c.json, c.lt, c.utf8], [j.length - 2, lt, Buffer.byteLength(j, 'utf8') - 2], `${what}: length, '<' and UTF-8 bytes`);
  }
}

H('docCost predicts the plain save exactly');
for (const n of [40, 1500]) {
  const doc = genDoc(n);
  const t0 = performance.now();
  const est = savedChars(docCost(doc), false, SHELL);
  const ms = performance.now() - t0;
  const real = SHELL + plainBody(doc).length;
  ok(est === real, `${n} messages: estimate ${est.toLocaleString()} = shell + the real #bento-doc text ${real.toLocaleString()} (off by ${est - real}; ${ms.toFixed(0)} ms)`);
}
{
  const doc = genDoc(200);
  const cache = new Map<string, Cost>();
  const a = docCost(doc, cache);
  const b = docCost(doc, cache);
  eq(b, a, 'a cache by message gives the same answer the second time');
  doc.folders[0].messages[0].raw += '<<"\x01';
  eq(docCost(doc, cache), docCost(doc), 'a changed source is costed again (the cache is keyed by id and length)');
}

// ───────────────────────────────────────────── 2. the password factor

H('the password envelope: base64 of the UTF-8 JSON, never longer than the estimate');
{
  setEncryptionPassword('correct horse');
  try {
    for (const n of [40, 400]) {
      const doc = genDoc(n);
      const env = await encodeDocBody(outgoing('doc', doc) as never);
      const real = SHELL + env.length + 2;
      const est = savedChars(docCost(doc), true, SHELL);
      const plain = savedChars(docCost(doc), false, SHELL);
      ok(est >= real && est - real < 300, `${n} messages: estimate ${est.toLocaleString()} >= the real envelope ${real.toLocaleString()} and within 300 (off by ${est - real})`);
      const factor = env.length / docCost(doc).json;
      ok(factor > 4 / 3 && factor < 1.6 && plain < real, `the envelope is ${factor.toFixed(3)}x the document JSON on this mail (x4/3 for base64, more for 8-bit bytes, which are two UTF-8 bytes), and longer than the plain save`);
    }
  } finally {
    setEncryptionPassword(null);
  }
}

H('the limit sits under the engine\'s longest string');
ok(LIMIT < ENGINE_STRING_MAX && ENGINE_STRING_MAX - LIMIT >= 60 * 2 ** 20, `LIMIT ${LIMIT.toLocaleString()} leaves ${(ENGINE_STRING_MAX - LIMIT).toLocaleString()} chars under 2^29 - 24`);
eq(limitInForce(), LIMIT, 'with no override, the limit in force is LIMIT');
(globalThis as { __bentoMailLimit?: number }).__bentoMailLimit = 2 * LIMIT;
eq(limitInForce(), LIMIT, 'an override can never raise it');
(globalThis as { __bentoMailLimit?: number }).__bentoMailLimit = 300_000;
eq(limitInForce(), 300_000, 'a test may lower it');
delete (globalThis as { __bentoMailLimit?: number }).__bentoMailLimit;
{
  const doc = genDoc(100);
  const chars = savedChars(docCost(doc), false);
  const f = fill(doc, false, Math.ceil(chars / 0.95));
  ok(f.share >= WARN_AT && f.share < 1 && f.room === Math.max(0, f.limit - f.chars - IMPORT_SLACK), `fill: share ${f.share.toFixed(3)}, room = limit - chars - slack`);
}

// ───────────────────────────────────────────── 3. the import keeps the newest that fit

const hooks = { progress() {}, cancelled: () => false };
const file = (text: string, name: string) => new File([Buffer.from(text, 'latin1')], name);
const mboxOf = (msgs: string[]) => msgs.map((m) => `From x@y Mon Nov 30 12:00:00 +0000 2026\r\n${m.replace(/\r\nFrom /g, '\r\n>From ')}\r\n`).join('');

async function importInto(doc: MailDoc, files: File[], fit?: ImportFit, chunk?: number): Promise<ImportResult> {
  const taken = new Set<string>();
  for (const f of doc.folders) for (const m of f.messages) taken.add(m.id);
  const res = await readMailFiles(files, knownKeys(doc), taken, hooks, chunk, fit);
  placeImport(doc, res);
  return res;
}
const all = (doc: MailDoc) => doc.folders.flatMap((f) => f.messages);

H('an import past the limit keeps the newest messages that fit, and the file saves');
{
  // 120 messages in a shuffled date order, about 2-6 KB each
  const order = Array.from({ length: 120 }, (_, i) => i).sort(() => rnd() - 0.5);
  const msgs = order.map((i) => `X-GM-THRID: ${1000 + i}\r\nX-Gmail-Labels: ${i % 3 ? 'Inbox' : 'Inbox,Starred'},L${i % 4}\r\n` + sampleMessage(i, T0 + i * 3600_000));
  const doc = emptyDoc();
  const base = docCost(doc);
  const before = savedChars(base, false);
  const limit = before + IMPORT_SLACK + 150_000;
  const fit: ImportFit = { base, password: false, limit };
  const res = await importInto(doc, [file(mboxOf(msgs), 'All mail.mbox')], fit, 20_000);
  const kept = all(doc).map((m) => m.sum.date).sort((a, b) => a - b);
  ok(res.leftOut > 0 && res.added.length > 0 && res.added.length + res.leftOut === 120, `${res.added.length} of 120 kept, ${res.leftOut} left out`);
  const newestLeftOut = Math.max(...order.map((i) => T0 + i * 3600_000).filter((d) => !kept.includes(d)));
  ok(newestLeftOut < kept[0], 'every message kept is newer than every message left out');
  const after = savedChars(docCost(doc), false);
  ok(after + IMPORT_SLACK <= limit, `the file after the import saves within the limit (${after.toLocaleString()} + slack <= ${limit.toLocaleString()})`);
  ok(after > limit - IMPORT_SLACK - 8_000, 'and it is not cut far short of it (within one message of full)');
  eq(res.takeout?.messages, res.added.length, 'the Takeout summary counts only what is kept');
  eq(res.takeout?.starred, res.gmail.filter((g) => g?.flags.star).length, 'and its stars');

  // the same in the password units
  const doc2 = emptyDoc();
  const fit2: ImportFit = { base: docCost(doc2), password: true, limit: savedChars(docCost(doc2), true) + IMPORT_SLACK + 150_000 };
  const res2 = await importInto(doc2, [file(mboxOf(msgs), 'All mail.mbox')], fit2);
  ok(res2.added.length < res.added.length && savedChars(docCost(doc2), true) + IMPORT_SLACK <= fit2.limit, `with a password fewer fit (${res2.added.length}) and the sealed file is within the limit`);

  // no fit: everything, as before
  const doc3 = emptyDoc();
  const res3 = await importInto(doc3, [file(mboxOf(msgs), 'All mail.mbox')]);
  eq([res3.added.length, res3.leftOut], [120, 0], 'without a fit, everything is imported');
}

H('when nothing fits, nothing is added');
{
  const doc = genDoc(30);
  const base = docCost(doc);
  const fit: ImportFit = { base, password: false, limit: savedChars(base, false) + IMPORT_SLACK + 100 };
  const msgs = [0, 1, 2].map((i) => sampleMessage(500 + i));
  const res = await importInto(doc, [file(mboxOf(msgs), 'more.mbox')], fit);
  eq([res.added.length, res.leftOut, all(doc).length], [0, 3, 30], 'no message fits: none is added, all three are counted as left out');
  const eml = await importInto(doc, [file(sampleMessage(900), 'one.eml')], fit);
  eq([eml.added.length, eml.leftOut], [0, 1], 'an .eml that does not fit is left out too');
}

H('one message is costed the way it will be stored');
{
  const m: StoredMessage = { id: 'm1', raw: sampleMessage(1), sum: { from: 'a', fromName: 'Zoë', to: [], subject: '<s>', date: 1, snippet: '', msgid: 'x', refs: [], att: 0, cal: false }, flags: { seen: true }, labels: [], added: T0 };
  const doc = emptyDoc();
  const base = docCost(doc);
  doc.folders[0].messages.push({ ...m, labels: ['l-g-abcdefg'] });
  const grown = docCost(doc);
  const c = messageCost(m, 1);
  ok(base.json + c.json >= grown.json && base.json + c.json - grown.json <= 16, `adding a message with one new label costs what messageCost said, or a little less (${base.json + c.json - grown.json} over)`);
}

// ───────────────────────────────────────────── 4. a hostile mbox

H('a hostile mbox: each bad message is skipped and counted, the rest come in');
{
  const good = (i: number) => sampleMessage(i);
  let deep = 'Content-Type: text/plain\r\n\r\ninner\r\n';
  for (let d = 0; d < 40; d++) deep = `Content-Type: multipart/mixed; boundary="b${d}"\r\n\r\n--b${d}\r\n${deep}--b${d}--\r\n`;
  const deepMsg = `From: a@x\r\nSubject: deep\r\nMessage-ID: <deep@x>\r\n${deep}`;
  const manyHeaders = 'From: a@x\r\nSubject: many\r\n' + 'X-H: v\r\n'.repeat(10_000) + '\r\nbody\r\n';
  const longLine = 'From: a@x\r\nSubject: long\r\nX-Long: ' + 'a'.repeat(1_100_000) + '\r\n\r\nbody\r\n';
  const manyParts = 'From: a@x\r\nSubject: parts\r\nContent-Type: multipart/mixed; boundary="p"\r\n\r\n' + '--p\r\nContent-Type: text/plain\r\n\r\nx\r\n'.repeat(1500) + '--p--\r\n';
  const noClose = 'From: a@x\r\nSubject: no close\r\nMessage-ID: <noclose@x>\r\nContent-Type: multipart/mixed; boundary="q"\r\n\r\n--q\r\nContent-Type: text/plain\r\n\r\nfirst part\r\n--q\r\nContent-Type: text/plain\r\n\r\nsecond, never closed\r\n';
  // mboxrd: a body line ">From " is a quoted "From "; one in mid-paragraph needs no quoting
  const fromBody = 'From: a@x\r\nSubject: from lines\r\nMessage-ID: <froms@x>\r\n\r\nHello\r\n>From the start, quoted\r\n>>From twice quoted\r\nand a line\r\nFrom here, not after an empty line\r\n';
  const text = [good(1), deepMsg, good(2), manyHeaders, longLine, manyParts, noClose, good(3)].map((m) => `From x@y Mon Nov 30 12:00:00 +0000 2026\r\n${m}\r\n`).join('')
    + `From x@y Mon Nov 30 12:00:00 +0000 2026\r\n${fromBody}\r\n`;
  const doc = emptyDoc();
  const t0 = performance.now();
  const res = await importInto(doc, [file(text, 'hostile.mbox')], undefined, 300_000);
  const ms = performance.now() - t0;
  eq(res.rejected, 4, 'four messages are over a cap (nesting 40 deep, 10,000 headers, a 1.1 MB header line, 1,500 parts) and are skipped');
  const ids = all(doc).map((m) => m.sum.msgid).sort();
  eq(ids, ['froms@x', 'm1@x', 'm2@x', 'm3@x', 'noclose@x'], 'the rest are imported');
  ok(ms < 5000, `the whole file took ${ms.toFixed(0)} ms`);
  const nc = parseMessage(all(doc).find((m) => m.sum.msgid === 'noclose@x')!.raw);
  ok(/first part/.test(nc.text) && /never closed/.test(nc.text), 'a multipart with no final boundary still reads both parts');
  const fb = all(doc).find((m) => m.sum.msgid === 'froms@x')!.raw;
  ok(fb.includes('\r\nFrom the start, quoted') && fb.includes('\r\n>From twice quoted') && fb.includes('\r\nFrom here, not after an empty line'),
    'mboxrd: one ">" comes off a quoted From line, and a From line in mid-paragraph stays in the body');
}

H('a message past 50 MB is skipped while it streams, and the next one still comes in');
{
  const big = 'From: a@x\r\nSubject: huge\r\n\r\n' + 'A'.repeat(IMPORT_CAPS.message + 3_000_000) + '\r\n';
  const text = `From x@y Mon Nov 30 12:00:00 +0000 2026\r\n${sampleMessage(1)}\r\nFrom x@y Mon Nov 30 12:00:00 +0000 2026\r\n${big}\r\nFrom x@y Mon Nov 30 12:00:00 +0000 2026\r\n${sampleMessage(2)}\r\n`;
  const doc = emptyDoc();
  const t0 = performance.now();
  const res = await importInto(doc, [file(text, 'big.mbox')]);
  eq([res.rejected, all(doc).map((m) => m.sum.msgid).sort()], [1, ['m1@x', 'm2@x']], `the 53 MB message is skipped and counted; the messages around it are imported (${(performance.now() - t0).toFixed(0)} ms)`);
  const eml = await importInto(emptyDoc(), [file(big, 'huge.eml')]);
  eq([eml.rejected, eml.added.length, eml.notMail], [1, 0, []], 'an .eml past 50 MB is skipped and counted, not read');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
