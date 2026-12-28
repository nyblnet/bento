#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type line numbers.  node scripts/test-type-linenums.ts
//
// What this exists to prevent, in order of how much it would cost:
//
//   1. AN OLD FILE THAT PRINTS DIFFERENTLY. `lineNumbers` is new; a document
//      without it must print BYTE-FOR-BYTE as before the field existed. Pinned
//      by a sha-256 of print output recorded on the base commit (5c68b8a9e: print as it was, with #1282, before running heads, watermarks and line numbers) — the
//      same fixture and golden as scripts/test-type-running.ts — not by
//      re-deriving the expectation from the code under test.
//   2. A HOSTILE VALUE. A synced document never passes parseDoc, so the reader
//      every renderer uses must be total: junk is "off" or "the default",
//      never an exception and never a value that reaches markup.
//   3. WRONG NUMBERS. Restart-per-page, continuous and count-by-N arithmetic,
//      over the same page windows pagination produces.
//   4. A FIELD AN OLDER BUILD DELETES, or one a signature does not cover, or
//      that does not sync.

import { createHash } from 'node:crypto';
import { buildPrintDocument } from '../type/src/print.ts';
import { emptyDoc, parseDoc, type TypeDoc } from '../type/src/model.ts';
import type { Metrics } from '../type/src/paginate.ts';
import {
  readLineNumbers, mergeLines, numberLines, setPassLines, passLines, EVERY_MAX,
} from '../type/src/linenumcore.ts';
import { TYPE_FIELDS } from '../type/src/docclass.ts';
import { SIGNED_EXCLUDE } from '../type/src/canon.ts';
import { SyncState } from '../type/src/sync/crdt.ts';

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
// recorded on the base commit (5c68b8a9e: print as it was, with #1282, before running heads, watermarks and line numbers); identical to test-type-running.ts's
const GOLDEN = {
  plain: '134af172e1ad866356bfb69820aa67e3f55eb364f9aed2c2746896118ff24e8f',
  options: '864b951b91903684c90359f95d9a87eb354957db1a996119fdbcc63154ddcb98',
};

H('a document without `lineNumbers` prints exactly as before the field existed');
{
  const { doc, metrics } = fixture();
  // even with a measured pass on file: absent setting means nothing is emitted
  setPassLines(metrics, [{ page: 0, top: 0, height: 20, n: 1 }]);
  const plain = buildPrintDocument(doc, metrics);
  const options = buildPrintDocument(doc, metrics, { pageNumbers: true, bareFirstPage: true });
  ok(plain.split(SPACES).length === 2 && options.split(SPACES).length === 2, 'print keeps spaces, said once');
  ok(sha(plain) === GOLDEN.plain, `default print output is byte-identical to the base commit's (${sha(plain).slice(0, 12)})`);
  ok(sha(options) === GOLDEN.options, `with print options too (${sha(options).slice(0, 12)})`);
  ok(!plain.includes('t-ln'), 'no line-number markup or stylesheet in an old file');
}

H('the reader is total');
{
  const junk: unknown[] = [undefined, null, 0, 5, 'page', true, [], [1], () => 1, { restart: 7 }, { every: 'x' },
    { every: 0 }, { every: -5 }, { every: 2.5 }, { every: 1e9 }, { every: NaN }, { every: Infinity }, { restart: { toString: () => 'continuous' } }];
  let threw = false;
  const outs = junk.map(j => { try { return readLineNumbers(j); } catch { threw = true; return 'THREW'; } });
  ok(!threw, 'no input throws');
  ok(outs.slice(0, 9).every(o => o === undefined), 'anything not a plain object is OFF');
  ok(outs.slice(9).every(o => typeof o === 'object' && o !== null && (o as { every: number }).every === 1 && (o as { restart: string }).restart === 'page'),
    'a plain object with junk values reads as the default (restart each page, every line)');
  ok(JSON.stringify(readLineNumbers({ restart: 'continuous', every: 5 })) === '{"restart":"continuous","every":5}', 'a valid setting reads as itself');
  ok(readLineNumbers({ every: EVERY_MAX })!.every === EVERY_MAX && readLineNumbers({ every: EVERY_MAX + 1 })!.every === 1, `every is capped at ${EVERY_MAX}`);
}

H('parseDoc keeps the stored value VERBATIM (signed content, additive)');
{
  const base = () => JSON.parse(JSON.stringify(emptyDoc()));
  const roundTrip = (ln: unknown) => {
    const d = base(); d.lineNumbers = ln;
    const r1 = parseDoc(JSON.stringify(d));
    if (!r1.ok) throw new Error('parse failed');
    const r2 = parseDoc(JSON.stringify(r1.doc));
    if (!r2.ok) throw new Error('reparse failed');
    return { once: JSON.stringify(r1.doc.lineNumbers), twice: JSON.stringify(r2.doc.lineNumbers), repaired: r1.repaired };
  };
  ok(roundTrip(undefined).once === undefined, 'absent stays absent');
  // values a NEWER build might write: an unknown restart mode, a larger step,
  // an extra key. Rewritten here, they would be lost on re-save and every
  // signature over the document would read "changed".
  const forward = { restart: 'section', every: 250, suppress: ['h1'], distance: 36 };
  const rt = roundTrip(forward);
  ok(rt.once === JSON.stringify(forward) && rt.twice === rt.once && rt.repaired.length === 0,
    `a newer build's value survives parse → save → parse byte-identically, with no repair (${rt.once})`);
  ok(JSON.stringify(readLineNumbers(forward)) === '{"restart":"page","every":1}', '…and renders here with the safe fallback (restart each page, every line)');
  ok(roundTrip({ restart: 'page', every: 1 }).once === '{"restart":"page","every":1}', 'explicit defaults are kept as written, not rewritten');
  ok(roundTrip('page').once === '"page"' && readLineNumbers('page') === undefined, 'even a non-object is kept verbatim — and reads as off');
  const { doc, metrics } = fixture();
  doc.lineNumbers = forward as never;
  setPassLines(metrics, [{ page: 0, top: 0, height: 27, n: 1 }]);
  ok(/class="t-ln"[^>]*>1</.test(buildPrintDocument(doc, metrics)), 'a forward value prints with the fallback, without throwing');
}

H('lines: rects merge into visual lines');
{
  // a line with a bold run (3 rects) and a raised footnote marker, then a second line
  const merged = mergeLines([
    { top: 0, bottom: 27 }, { top: 0.5, bottom: 27 }, { top: 0, bottom: 26.5 }, { top: -2, bottom: 9 },
    { top: 27.5, bottom: 54.5 }, { top: 28, bottom: 54 },
    { top: 80, bottom: 80 }, { top: NaN, bottom: 3 },
  ]);
  ok(merged.length === 2, `four rects on one line and two on the next make two lines (${merged.length})`);
  ok(merged[0].top === 0 && merged[0].bottom === 27, 'the first line is its tallest run, not dragged up by the raised marker');
  ok(merged[1].top === 27.5, 'adjacent lines that only touch are not merged');
}

H('numbering: restart, continuous, every N');
{
  const pages = [{ start: 0, end: 100 }, { start: 100, end: 200 }, { start: 200, end: Infinity }];
  const lines = Array.from({ length: 12 }, (_, i) => ({ top: i * 25, bottom: i * 25 + 20 }));   // 4 per page
  const r = numberLines(pages, lines, { restart: 'page', every: 1 });
  ok(r.map(l => `${l.page}:${l.n}`).join(' ') === '0:1 0:2 0:3 0:4 1:1 1:2 1:3 1:4 2:1 2:2 2:3 2:4', 'restart each page counts 1–4 on every page');
  const c = numberLines(pages, lines, { restart: 'continuous', every: 1 });
  ok(c.map(l => l.n).join(',') === '1,2,3,4,5,6,7,8,9,10,11,12', 'continuous counts on');
  const five = numberLines(pages, lines, { restart: 'continuous', every: 5 });
  ok(five.map(l => `${l.page}:${l.n}`).join(' ') === '1:5 2:10', 'counting by 5 shows 5 and 10 only, on the pages they fall on');
  const two = numberLines(pages, lines, { restart: 'page', every: 2 });
  ok(two.map(l => l.n).join(',') === '2,4,2,4,2,4', 'counting by 2, restarting each page');
  // a line at a break belongs to the page that starts there (breaks fall on line tops)
  const edge = numberLines([{ start: 0, end: 50 }, { start: 50, end: Infinity }], [{ top: 0, bottom: 20 }, { top: 49.7, bottom: 70 }], { restart: 'page', every: 1 });
  ok(edge.map(l => `${l.page}:${l.n}`).join(' ') === '0:1 1:1', 'a line starting at the break (within half a pixel) is the next page\'s first');
  ok(numberLines([], lines, { restart: 'page', every: 1 }).length === 0, 'no pages, no numbers');
  ok(numberLines(pages, [], { restart: 'page', every: 1 }).length === 0, 'no lines, no numbers');
}

H('print: numbers per page, from the pass that produced the metrics');
{
  const { doc, metrics } = fixture();
  doc.lineNumbers = {};
  ok(!buildPrintDocument(doc, metrics).includes('class="t-ln"'), 'no measured pass under these metrics: nothing printed (never a guess)');
  setPassLines(metrics, [
    { page: 0, top: 0, height: 27, n: 1 }, { page: 0, top: 27, height: 27, n: 2 },
    { page: 1, top: 700, height: 27, n: 1 },
  ]);
  const html = buildPrintDocument(doc, metrics);
  const secs = html.split('<section class="t-page">').slice(1);
  const nums = secs.map(s => [...s.matchAll(/<div class="t-ln" style="top:([\d.]+)px;[^"]*">(\d+)<\/div>/g)].map(m => `${m[1]}:${m[2]}`));
  ok(JSON.stringify(nums) === JSON.stringify([['104:1', '131:2'], ['104:1'], []]),
    `each page box holds its own lines, at marginTop + (line top − page start) (${JSON.stringify(nums)})`);
  ok(html.includes('.t-ln {'), 'the line-number stylesheet is added only when numbering is on');
  const other: Metrics = { ...metrics, pages: metrics.pages.map(p => ({ ...p })) };
  ok(passLines(other) === undefined, "another pass's metrics never find this pass's numbers");
  // hostile numbers in a pass (defence in depth): only finite numbers reach markup
  setPassLines(metrics, [{ page: 0, top: NaN, height: Infinity, n: NaN }]);
  const h2 = buildPrintDocument(doc, metrics);
  ok(/class="t-ln" style="top:\d+px;height:0px;line-height:0px">0</.test(h2), 'non-finite values print as 0, never as NaN or Infinity');
}

H('the field is content: signed, synced, kept by every copy');
{
  ok(TYPE_FIELDS.lineNumbers === 'content', 'docclass: content, like page and layout');
  ok(!SIGNED_EXCLUDE.has('lineNumbers'), 'a signature covers it');
  const A = new SyncState('a'), B = new SyncState('b');
  const dA = fixture().doc, dB = fixture().doc;
  A.adopt(dA as never); B.adopt(dB as never);
  const before = JSON.parse(JSON.stringify(dA));
  dA.lineNumbers = { restart: 'continuous', every: 5 };
  B.apply(dB as never, A.diff(before as never, dA as never, { text: true }));
  ok(JSON.stringify(dB.lineNumbers) === '{"restart":"continuous","every":5}', 'a peer receives the setting over sync');
  const before2 = JSON.parse(JSON.stringify(dA));
  delete dA.lineNumbers;
  B.apply(dB as never, A.diff(before2 as never, dA as never, { text: true }));
  ok(dB.lineNumbers === undefined, 'and turning it off reaches the peer too');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
