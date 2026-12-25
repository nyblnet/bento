#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type page watermarks — the data half.  node scripts/test-type-watermark.ts
//
// What this exists to prevent, in order of cost:
//
//   1. A FILE WITHOUT A WATERMARK PRINTING DIFFERENTLY. Pinned by a sha-256 of
//      print output recorded on the base commit (5c68b8a9e: print as it was, with #1282, before running heads, watermarks and line numbers) — the same fixture
//      and the same golden as scripts/test-type-running.ts, so the two pin one
//      thing.
//   2. MARKUP FROM THE DOCUMENT REACHING THE PRINTED PAGE. print.ts builds its
//      page as a string; the mark is document text, and may be a peer's.
//   3. A JUNK VALUE THROWING. A synced value never passes parseDoc, so the
//      cleaner runs at every read (liveWatermark) and is fuzzed here with
//      shapes that would break any code calling string methods on it.
//   4. LOSING DATA ACROSS VERSIONS: unknown keys inside the field survive.

import { createHash } from 'node:crypto';
import { buildPrintDocument } from '../type/src/print.ts';
import { emptyDoc, parseDoc, type TypeDoc } from '../type/src/model.ts';
import type { Metrics } from '../type/src/paginate.ts';
import { TYPE_FIELDS } from '../type/src/docclass.ts';
import { newHistorySalt, newKey, sign, verify } from '../type/src/canon.ts';
import { WM_MAX, cleanWmText, liveWatermark, readWatermark, wmFontSize, wmRotate } from '../type/src/wmark.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
// The one line print.ts gained since the recording (spaces are kept, 2026-12-25) is taken out
// first, so the hash still says that nothing ELSE changed; a second copy of it would show.
const SPACES = '[data-id] { white-space: pre-wrap; }   /* spaces are kept, as on screen (styles.css) */\n';
const sha = (s: string) => createHash('sha256').update(s.replace(SPACES, '')).digest('hex');

function fixture(): { doc: TypeDoc; metrics: Metrics } {
  const doc = emptyDoc();
  doc.docId = 'doc-fixed';
  doc.title = 'Master Services Agreement';
  doc.body = [
    { id: 'h1', kind: 'h1', text: 'Master Services Agreement' },
    { id: 'p1', kind: 'para', text: 'The parties agree as follows.', notes: [{ id: 'n1', at: 28 }] },
    { id: 'p2', kind: 'para', text: 'Payment is due within 30 days.', marks: [{ t: 'b', from: 22, to: 29 }] },
    { id: 'p3', kind: 'para', text: 'Governed by the laws of Sweden.' },
  ];
  doc.footnotes = { n1: 'The first note.' };
  const metrics: Metrics = {
    ms: 0,
    pages: [
      { n: 1, start: 0, end: 700, notes: ['n1'], reserved: 30 },
      { n: 2, start: 700, end: 1400, notes: [], reserved: 0 },
      { n: 3, start: 1400, end: Infinity, notes: [], reserved: 0 },
    ],
  };
  return { doc, metrics };
}

// recorded by running this fixture against print.ts on the base commit (5c68b8a9e: print as it was, with #1282, before running heads, watermarks and line numbers)
const GOLDEN = {
  plain: '134af172e1ad866356bfb69820aa67e3f55eb364f9aed2c2746896118ff24e8f',
  options: '864b951b91903684c90359f95d9a87eb354957db1a996119fdbcc63154ddcb98',
};

H('a document without a watermark prints exactly as before the field existed');
{
  const { doc, metrics } = fixture();
  const plain = buildPrintDocument(doc, metrics);
  const options = buildPrintDocument(doc, metrics, { pageNumbers: true, bareFirstPage: true });
  ok(plain.split(SPACES).length === 2 && options.split(SPACES).length === 2, 'print keeps spaces, said once');
  ok(sha(plain) === GOLDEN.plain, `default print output is byte-identical to the base commit's (${sha(plain).slice(0, 12)})`);
  ok(sha(options) === GOLDEN.options, `with print options too (${sha(options).slice(0, 12)})`);
  ok(!plain.includes('t-wm'), 'no watermark markup or rule at all');
}

H('a watermark is on every printed page, escaped');
{
  const { doc, metrics } = fixture();
  (doc as TypeDoc & { watermark?: unknown }).watermark = { text: 'DRAFT' };
  const html = buildPrintDocument(doc, metrics);
  const marks = html.match(/<div class="t-wm" aria-hidden="true"><span>DRAFT<\/span><\/div>/g) ?? [];
  ok(marks.length === 3, `one mark per page (${marks.length} of 3)`);
  const sections = html.split('<section class="t-page">').slice(1);
  ok(sections.every(s => s.startsWith('<div class="t-wm"')), 'painted FIRST in each page, under the flow');
  ok(/\.t-wm > span \{ transform: rotate\(-\d+\.\d\ddeg\)/.test(html), 'diagonal by default, along the page diagonal');
  ok(html.includes('.t-page > .t-flow, .t-page > .t-fn, .t-page > .t-run { z-index: 1; }'), 'text, notes and running heads stack above it');
  ok(html.includes('print-color-adjust: exact'), 'the page already asks for its colours to print');

  (doc as TypeDoc & { watermark?: unknown }).watermark = { text: 'DRAFT', angle: 'horizontal' };
  ok(buildPrintDocument(doc, metrics).includes('.t-wm > span { transform: none;'), 'horizontal is not rotated');

  const evil = '</div><script>alert(1)</script><img src=x onerror=alert(2)>"&';
  (doc as TypeDoc & { watermark?: unknown }).watermark = { text: evil };
  const bad = buildPrintDocument(doc, metrics);
  ok(!bad.includes('<script>alert') && !bad.includes('<img src=x'), 'hostile text never becomes markup');
  ok(bad.includes('&lt;/div&gt;&lt;script&gt;'), 'it is shown as the characters it is');
  ok((bad.match(/<section class="t-page">/g) ?? []).length === 3, 'the page structure is intact');
}

H('the cleaner — run at EVERY read, since a synced value never passed parseDoc');
{
  ok(cleanWmText('  DRAFT  ') === 'DRAFT', 'trimmed');
  ok(cleanWmText('line one\nline two') === 'line one line two', 'a newline becomes a space (one line, never "\\n")');
  ok(cleanWmText('a\u0000b\u0007c\u2028d') === 'abc d', 'control characters dropped');
  ok(cleanWmText('x'.repeat(10_000))!.length === WM_MAX, `capped at ${WM_MAX}`);
  ok(cleanWmText('   ') === undefined && cleanWmText('') === undefined, 'blank is nothing');
  for (const junk of [5, null, {}, [], ['DRAFT'], true, { text: 'x' }]) ok(cleanWmText(junk) === undefined, `non-string ${JSON.stringify(junk)} is nothing`);

  const { doc, metrics } = fixture();
  const shapes: unknown[] = [5, 'DRAFT', ['DRAFT'], null, {}, { text: 5 }, { text: { a: 1 } }, { text: ['x'] },
    { text: 'x'.repeat(2_000_000) }, { text: '\n\n' }, { text: 'OK', angle: 'sideways' }, { text: 'OK', angle: 7 }];
  for (const s of shapes) {
    (doc as TypeDoc & { watermark?: unknown }).watermark = s;
    let html = '', threw = false;
    try { html = buildPrintDocument(doc, metrics); liveWatermark(doc); } catch { threw = true; }
    const w = liveWatermark(doc);
    ok(!threw && (w === undefined || (typeof w.text === 'string' && w.text.length <= WM_MAX && !w.text.includes('\n'))),
      `junk ${JSON.stringify(s).slice(0, 40)} → ${w ? JSON.stringify(w.text).slice(0, 20) : 'none'}, print ok`);
    if (!w) ok(!html.includes('t-wm'), '  …and nothing drawn');
  }
  ok(liveWatermark({ ...fixture().doc, watermark: { text: 'OK', angle: 'sideways' } } as never)!.angle === undefined, 'an unknown angle reads as the default');
}

H('parseDoc keeps the value VERBATIM — it is signed content, and may be a newer build\'s');
{
  const { doc } = fixture();
  // a value a newer build might write: longer than 60, an angle we do not know,
  // keys we have no name for
  const forward = { text: 'CONFIDENTIAL — ATTORNEY–CLIENT PRIVILEGED — DO NOT FORWARD OUTSIDE', angle: 'vertical', opacity: 0.2, future: { x: [1, 2] } };
  (doc as TypeDoc & { watermark?: unknown }).watermark = forward;
  const r = parseDoc(JSON.stringify(doc));
  ok(r.ok, 'parses');
  if (r.ok) {
    ok(JSON.stringify(r.doc.watermark) === JSON.stringify(forward), 'a forward value survives parse → serialize byte-identically');
    ok(!r.repaired.some(x => /watermark/.test(x)), 'and is not "repaired" on open');
    const again = parseDoc(JSON.stringify(r.doc));
    ok(again.ok && JSON.stringify(again.doc.watermark) === JSON.stringify(forward), 'stable across a second open and save');
    const w = liveWatermark(r.doc)!;
    ok(w.text.length === WM_MAX && w.angle === undefined && w.opacity === 0.2, `RENDERING reads it sanitized (${w.text.length} chars, default angle, extra keys visible)`);
    const html = buildPrintDocument(r.doc, fixture().metrics);
    ok(html.includes(`<span>${w.text.replace(/&/g, '&amp;')}</span>`) && html.includes('transform: rotate('), 'and prints the cleaned mark, diagonal');
  }
  for (const junk of [42, 'DRAFT', ['x'], null, { text: 'two\nlines' }]) {
    (doc as TypeDoc & { watermark?: unknown }).watermark = junk;
    const rj = parseDoc(JSON.stringify(doc));
    ok(rj.ok && JSON.stringify(rj.doc.watermark) === JSON.stringify(junk), `even junk ${JSON.stringify(junk)} is kept as written (the file still opens; rendering ignores it)`);
  }
  delete (doc as TypeDoc & { watermark?: unknown }).watermark;
  const r4 = parseDoc(JSON.stringify(doc));
  ok(r4.ok && !('watermark' in r4.doc), 'absent stays absent');
  ok(readWatermark(undefined).repaired === false, 'absent is not a repair');
}

H('a signature over a forward watermark still verifies after open + save');
{
  const { doc } = fixture();
  (doc as TypeDoc & { watermark?: unknown }).watermark = { text: 'x'.repeat(65), angle: 'vertical', extra: true };
  doc.historySalt = newHistorySalt();
  const key = await newKey();
  const s = await sign(doc as never, key, { name: 'Alice' });
  ok((await verify(doc as never, s)).ok, 'signed as written');
  const reopened = parseDoc(JSON.stringify(doc));
  ok(reopened.ok && (await verify(reopened.doc as never, s)).ok, 'opening the file does not change what was signed');
  const resaved = parseDoc(JSON.stringify(reopened.ok ? reopened.doc : doc));
  ok(resaved.ok && (await verify(resaved.doc as never, s)).ok, 'nor does saving it again');
  const changed = parseDoc(JSON.stringify({ ...doc, watermark: { text: 'FINAL' } }));
  ok(changed.ok && !(await verify(changed.doc as never, s)).ok, 'while removing or changing the mark is reported (content-changed)');
}

H('classification and geometry');
{
  ok((TYPE_FIELDS as Record<string, string>).watermark === 'content', 'watermark is CONTENT — signed, synced, kept in shared copies (as page is)');
  ok((TYPE_FIELDS as Record<string, string>).page === 'content', '…consistent with page');
  const a = wmFontSize('DRAFT', undefined, 816, 1056), b = wmFontSize('STRICTLY CONFIDENTIAL — DO NOT DISTRIBUTE', undefined, 816, 1056);
  ok(a <= 140 && b >= 24 && a > b, `size fits the text (${a}px for DRAFT, ${b}px for a long mark)`);
  ok(wmRotate('diagonal', 816, 1056) === 'rotate(-52.31deg)', 'Letter portrait diagonal angle');
  ok(wmRotate('horizontal', 816, 1056) === 'none', 'horizontal');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
