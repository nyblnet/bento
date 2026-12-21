#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type running heads and feet.  node scripts/test-type-running.ts
//
// What this exists to prevent, in order of how much it would cost:
//
//   1. AN OLD FILE THAT PRINTS DIFFERENTLY. `running` is new; a document
//      without it must print BYTE-FOR-BYTE as it did before the field existed —
//      its pagination and its paper are what the people who exchanged it agreed
//      on. Pinned by a sha-256 of print output recorded on the base commit
//      (2fffc69), not by re-deriving the expectation from the code under test.
//   2. A HOSTILE SLOT. Slot text is document text — attacker-controlled. It
//      must reach paper escaped, on one line, and capped.
//   3. A WRONG PAGE NUMBER. "Page 2 of 3" must be page 2 of 3 on page 2, with
//      the field resolver fields.ts already has, not a second engine.
//   4. A FIELD AN OLDER BUILD DELETES, or one a signature does not cover.

import { createHash } from 'node:crypto';
import { buildPrintDocument } from '../type/src/print.ts';
import { emptyDoc, parseDoc, type TypeDoc } from '../type/src/model.ts';
import type { Metrics } from '../type/src/paginate.ts';
import { readRunning, resolveSlot, cleanSlot, SLOT_MAX, DEFAULT_RUNNING } from '../type/src/runhead.ts';
import { fieldContext } from '../type/src/fields.ts';
import { TYPE_FIELDS } from '../type/src/docclass.ts';
import { VOLATILE } from '../type/src/canon.ts';
import { SyncState } from '../type/src/sync/crdt.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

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

// sha-256 of the print output for the fixture WITHOUT `running`, recorded by
// running this very fixture against print.ts on the base commit (2fffc69).
const GOLDEN: Record<string, string> = {
  plain: 'fde894e23fa4d0a21424837b1e08cd4666c37589760a96af21f05f17b8ec27c9',
  options: 'dd4ecb89cec8277cd4ee78fb84be8f50a8b59424084575e259b23c1f46f38693',
};

H('a document without `running` prints exactly as before the field existed');
{
  const { doc, metrics } = fixture();
  const plain = buildPrintDocument(doc, metrics);
  const options = buildPrintDocument(doc, metrics, { pageNumbers: true, bareFirstPage: true });
  if (process.env.PRINT_GOLDEN) console.log(JSON.stringify({ plain: sha(plain), options: sha(options) }));
  ok(sha(plain) === GOLDEN.plain, `default print output is byte-identical to the base commit's (${sha(plain).slice(0, 12)})`);
  ok(sha(options) === GOLDEN.options, `with print options too (${sha(options).slice(0, 12)})`);
  ok(!plain.includes('t-run3'), 'no running-head stylesheet is added to an old file');
}

H('slots resolve per page, through the fields resolver');
{
  const { doc, metrics } = fixture();
  doc.running = { head: { l: 'CONFIDENTIAL', r: '{{title}}' }, foot: { c: 'Page {{page}} of {{pages}}' } };
  const html = buildPrintDocument(doc, metrics);
  const feet = [...html.matchAll(/<div class="t-run t-run3 foot"><span>([^<]*)<\/span><span>([^<]*)<\/span><span>([^<]*)<\/span><\/div>/g)].map(m => m[2]);
  ok(feet.join('|') === 'Page 1 of 3|Page 2 of 3|Page 3 of 3', `every page's foot says which page it is (${feet.join(' | ')})`);
  const heads = [...html.matchAll(/<div class="t-run t-run3 head"><span>([^<]*)<\/span><span>([^<]*)<\/span><span>([^<]*)<\/span><\/div>/g)];
  ok(heads.length === 3, 'a head on every page (first page not bare by default)');
  ok(heads[0]?.[1] === 'CONFIDENTIAL' && heads[0]?.[3] === 'Master Services Agreement', 'left and right slots land left and right, {{title}} resolved');
  ok(html.includes('.t-run3'), 'the three-slot stylesheet is carried when the field is set');

  doc.running.first = 'bare';
  const bare = buildPrintDocument(doc, metrics);
  const sections = bare.split('<section class="t-page">').slice(1);
  ok(!sections[0].includes('t-run3') && sections[1].includes('t-run3 head') && sections[1].includes('t-run3 foot'),
     "first: 'bare' leaves page 1 clean and page 2 dressed");

  doc.running = { head: {}, foot: { r: '{{page:2}}' } };
  const pad = buildPrintDocument(doc, metrics);
  ok(!pad.includes('t-run3 head'), 'an empty head prints no head at all (empty means none, not the default)');
  ok(pad.includes('<span>03</span></div>'), 'a padded page token pads ({{page:2}} → 03)');

  doc.running = { foot: { c: 'v{{nosuchfield}}x {{ unbalanced' } };
  const unb = buildPrintDocument(doc, metrics);
  ok(unb.includes('<span>vx {{ unbalanced</span>'), 'an unbound field prints as nothing; an unbalanced {{ prints as written');

  doc.running = { foot: { c: 'Page {{page}}' } };
  ok(!buildPrintDocument(doc, metrics, { pageNumbers: false }).includes('t-run3 foot'), 'pageNumbers:false still suppresses the foot');
}

H('hostile slot text is escaped, one line, capped');
{
  const { doc, metrics } = fixture();
  const evil = '</div><script>alert(1)</script><img src=x onerror=alert(2)>"\'&';
  const pr = parseDoc(JSON.stringify({ ...doc, running: { head: { c: evil }, foot: { l: 'a\nb\r\nc\u2028d', r: 'x'.repeat(10_000) } } }));
  ok(pr.ok, 'parseDoc accepts a document with hostile slots');
  if (pr.ok) {
    const d = pr.doc;
    ok(d.running?.foot?.l === 'a b c d', `line breaks become spaces (${JSON.stringify(d.running?.foot?.l)})`);
    ok((d.running?.foot?.r ?? '').length === SLOT_MAX, `a 10k slot is capped at ${SLOT_MAX}`);
    const html = buildPrintDocument(d, metrics);
    ok(!html.includes('<script>alert') && !html.includes('<img src=x'), 'markup in a slot never becomes markup');
    ok(html.includes('&lt;/div&gt;&lt;script&gt;'), 'it is shown as the text it is');
  }
  ok(cleanSlot('\u0000\u0007ok') === 'ok', 'control characters are dropped');
  ok(cleanSlot('   ') === undefined && cleanSlot(42) === undefined, 'blank or non-string slots are nothing');
}

H('a peer\'s junk `running` (never through parseDoc) cannot break print');
{
  // Synced values arrive without parseDoc, so they are set on the doc directly here.
  const SHAPES: Array<[string, unknown]> = [
    ['a number slot', { head: { l: 5 }, foot: { c: '{{page}}' } }],
    ['an object slot', { head: { l: {}, c: { toString: 1 } } }],
    ['an array slot', { foot: { r: ['a', 'b'] } }],
    ['a null band', { head: null, foot: null }],
    ['an array band', { head: ['x'], foot: [1, 2, 3] }],
    ['nested junk', { head: { l: { deep: { deeper: [null] } } }, first: { bare: true } }],
    ['a huge string', { foot: { c: 'x'.repeat(2_000_000) + '{{page}}' } }],
    ['a number', 42],
    ['an array', [{ head: { l: 'a' } }]],
    ['null', null],
    ['a string', 'CONFIDENTIAL'],
  ];
  for (const [name, junk] of SHAPES) {
    const { doc, metrics } = fixture();
    (doc as Record<string, unknown>).running = junk;
    let html = '', threw = '';
    try { html = buildPrintDocument(doc, metrics); } catch (e) { threw = (e as Error).message; }
    ok(!threw && html.includes('class="t-page"'), `${name}: print still builds (${threw || 'no exception'})`);
    const longest = Math.max(0, ...[...html.matchAll(/<span>([^<]*)<\/span>/g)].map(m => m[1].length));
    ok(longest <= SLOT_MAX + 16, `${name}: no slot on paper is longer than the cap (${longest})`);
    ok(!/<span>(5|\[object Object\]|a,b)<\/span>/.test(html), `${name}: a non-string slot prints as nothing`);
  }
}

H('the format: additive, validated, preserved');
{
  const { doc } = fixture();
  const withRun = { ...doc, running: { head: { l: 'A', c: 'B', zz: 7 }, foot: { c: '{{page}}' }, first: 'bare', future: { even: true } } };
  const pr = parseDoc(JSON.stringify(withRun));
  ok(pr.ok && pr.repaired.length === 0, `a well-formed running field parses with no repairs (${pr.ok ? pr.repaired.join('; ') : ''})`);
  if (pr.ok) {
    ok(JSON.stringify(pr.doc.running) === JSON.stringify(withRun.running) ||
       (pr.doc.running?.head?.l === 'A' && pr.doc.running?.first === 'bare'), 'known keys survive');
    ok((pr.doc.running as Record<string, unknown>).future !== undefined && (pr.doc.running?.head as Record<string, unknown>).zz === 7,
       'UNKNOWN keys inside it survive (a newer build may add some)');
    const again = parseDoc(JSON.stringify(pr.doc));
    ok(again.ok && JSON.stringify(again.doc.running) === JSON.stringify(pr.doc.running), 'parse → serialize → parse is a fixed point');
  }
  const bad = parseDoc(JSON.stringify({ ...doc, running: 'junk' }));
  ok(bad.ok && bad.doc.running === undefined && bad.repaired.some(r => r.includes('running')), 'a junk value is dropped and reported, not trusted');
  const badFirst = readRunning({ first: 'sometimes', foot: { c: 1 } });
  ok(badFirst.repaired && badFirst.running?.first === undefined, 'an unknown `first` is dropped');
  const none = parseDoc(JSON.stringify(doc));
  ok(none.ok && !('running' in none.doc), 'a document that never set it does not grow one');
  // An OLDER build — one that predates this field — keeps it, because parseDoc
  // spreads unknown doc-level fields (PLATFORM §3). Pinned here by proving the
  // spread is still how parseDoc builds a document: an unknown sibling survives.
  const unk = parseDoc(JSON.stringify({ ...doc, someFutureField: { x: 1 } }));
  ok(unk.ok && (unk.doc as Record<string, unknown>).someFutureField !== undefined,
     'unknown doc-level fields ride through parseDoc, which is how an older build keeps `running`');
}

H('it is content: signed, synced, kept by a view-only copy');
{
  ok((TYPE_FIELDS as Record<string, string>).running === 'content', 'docclass: running is content (sync allowlist, reader copies)');
  ok(!VOLATILE.has('running'), 'canon: not volatile, so every signature covers it');
  // and it actually reaches a collaborator through the bound sync engine
  const A = new SyncState('a'), B = new SyncState('b');
  const dA = fixture().doc, dB = fixture().doc;
  A.adopt(dA as never); B.adopt(dB as never);
  const before = JSON.parse(JSON.stringify(dA));
  dA.running = { foot: { c: 'Page {{page}} of {{pages}}' }, first: 'bare' };
  B.apply(dB as never, A.diff(before as never, dA as never, { text: true }));
  ok(JSON.stringify(dB.running) === JSON.stringify(dA.running), 'a peer receives the running heads over sync');
}

H('the resolver is fields.ts\'s');
{
  const { doc } = fixture();
  const ctx = fieldContext(doc);
  ok(resolveSlot('{{page}}/{{pages}} {{title}}', ctx, 4, 9) === '4/9 Master Services Agreement', 'page, pages and title resolve');
  ok(resolveSlot('{{ PAGE : 3 }}', ctx, 7, 9) === '007', 'spacing and case are forgiven exactly as in body fields');
  ok(DEFAULT_RUNNING.head?.l === '{{title}}' && DEFAULT_RUNNING.foot?.c === '{{page}}', 'the dialog starts from what an old file prints');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
