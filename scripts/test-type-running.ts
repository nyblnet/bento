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
//      (5c68b8a9e: print as it was, with #1282, before running heads, watermarks and line numbers), not by re-deriving the expectation from the code under test.
//   2. A HOSTILE SLOT. Slot text is document text — attacker-controlled. It
//      must reach paper escaped, on one line, and capped.
//   3. A WRONG PAGE NUMBER. "Page 2 of 3" must be page 2 of 3 on page 2, with
//      the field resolver fields.ts already has, not a second engine.
//   4. A FIELD AN OLDER BUILD DELETES, or one a signature does not cover.

import { createHash } from 'node:crypto';
import { buildPrintDocument } from '../type/src/print.ts';
import { emptyDoc, parseDoc, type TypeDoc } from '../type/src/model.ts';
import type { Metrics } from '../type/src/paginate.ts';
import { readRunning, resolveSlot, cleanSlot, liveRunning, mergeIntoRaw, runningOf, SLOT_MAX, DEFAULT_RUNNING } from '../type/src/runhead.ts';
import { fieldContext } from '../type/src/fields.ts';
import { TYPE_FIELDS } from '../type/src/docclass.ts';
import { VOLATILE, newKey, newHistorySalt, sign, verify } from '../type/src/canon.ts';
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

// sha-256 of the print output for the fixture WITHOUT `running`, recorded by
// running this very fixture against print.ts on the base commit (5c68b8a9e: print as it was, with #1282, before running heads, watermarks and line numbers).
const GOLDEN: Record<string, string> = {
  plain: '134af172e1ad866356bfb69820aa67e3f55eb364f9aed2c2746896118ff24e8f',
  options: '864b951b91903684c90359f95d9a87eb354957db1a996119fdbcc63154ddcb98',
};

H('a document without `running` prints exactly as before the field existed');
{
  const { doc, metrics } = fixture();
  const plain = buildPrintDocument(doc, metrics);
  const options = buildPrintDocument(doc, metrics, { pageNumbers: true, bareFirstPage: true });
  if (process.env.PRINT_GOLDEN) console.log(JSON.stringify({ plain: sha(plain), options: sha(options) }));
  ok(plain.split(SPACES).length === 2 && options.split(SPACES).length === 2, 'print keeps spaces, said once');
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
    const live = liveRunning(d);
    ok(live?.foot?.l === 'a b c d', `read for rendering, line breaks become spaces (${JSON.stringify(live?.foot?.l)})`);
    ok((live?.foot?.r ?? '').length === SLOT_MAX, `read for rendering, a 10k slot is capped at ${SLOT_MAX}`);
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

H('the format: additive and STORED VERBATIM; cleaned only where it is read');
{
  const { doc } = fixture();
  const withRun = { ...doc, running: { head: { l: 'A', c: 'B', zz: 7 }, foot: { c: '{{page}}' }, first: 'bare', future: { even: true } } };
  const pr = parseDoc(JSON.stringify(withRun));
  ok(pr.ok && pr.repaired.length === 0, `a running field parses with no repairs (${pr.ok ? pr.repaired.join('; ') : ''})`);
  if (pr.ok) {
    ok(JSON.stringify(pr.doc.running) === JSON.stringify(withRun.running), 'it is kept exactly as written, unknown keys and all');
    const again = parseDoc(JSON.stringify(pr.doc));
    ok(again.ok && JSON.stringify(again.doc.running) === JSON.stringify(pr.doc.running), 'parse → serialize → parse is a fixed point');
  }
  // A NEWER build's value: a slot longer than this build's cap, a `first` it has
  // no word for, a slot key it does not know. Opening and saving must not
  // rewrite it — it is signed, and the newer build needs it back.
  const forward = { head: { l: 'L'.repeat(250), m: 'middle-left', c: 'Line one\nline two' }, foot: { c: '{{page}}' }, first: 'odd', gutter: 3 };
  const src = JSON.stringify({ ...doc, running: forward });
  const fp = parseDoc(src);
  ok(fp.ok && JSON.stringify(fp.doc.running) === JSON.stringify(forward),
     'a newer build\'s value (250-char slot, first:"odd", slot "m", a newline) survives parse → serialize byte for byte');
  if (fp.ok) {
    const live = liveRunning(fp.doc);
    ok(live?.head?.l?.length === SLOT_MAX && live?.first === undefined && live?.head?.c === 'Line one line two',
       'while what this build RENDERS is the cleaned reading of it');
  }
  const bad = parseDoc(JSON.stringify({ ...doc, running: 'junk' }));
  ok(bad.ok && bad.doc.running === 'junk' && liveRunning(bad.doc) === undefined && runningOf(bad.doc) === DEFAULT_RUNNING,
     'a junk value is kept as written and READ as the default, never trusted');
  const badFirst = readRunning({ first: 'sometimes', foot: { c: 1 } });
  ok(badFirst.repaired && badFirst.running?.first === undefined, 'reading: an unknown `first` means "same"');
  const none = parseDoc(JSON.stringify(doc));
  ok(none.ok && !('running' in none.doc), 'a document that never set it does not grow one');
  const unk = parseDoc(JSON.stringify({ ...doc, someFutureField: { x: 1 } }));
  ok(unk.ok && (unk.doc as Record<string, unknown>).someFutureField !== undefined,
     'unknown doc-level fields ride through parseDoc, which is how an older build keeps `running`');
}

H('a signature over a newer build\'s value still verifies after open and save');
{
  const { doc } = fixture();
  // signed BY THE NEWER BUILD, over its own value — before this build ever parses it
  const p0 = parseDoc(JSON.stringify(doc));
  if (!p0.ok) throw new Error('fixture did not parse');
  const signed = p0.doc;
  (signed as Record<string, unknown>).running = { head: { l: 'L'.repeat(250), m: 'x' }, first: 'odd' };
  signed.historySalt = newHistorySalt();
  const s = await sign(signed, await newKey(), { name: 'Alice' });
  // open and save: parse the saved JSON, serialize it again, parse again
  const opened = parseDoc(JSON.stringify(signed));
  const reopened = opened.ok ? parseDoc(JSON.stringify(opened.doc)) : opened;
  const v = reopened.ok ? await verify(reopened.doc, s) : { ok: false, why: 'parse' };
  ok(v.ok, `the signature verifies on the reopened copy (${v.why ?? 'ok'})`);
}

H('Apply writes back only what the person changed');
{
  const raw = { head: { l: 'L'.repeat(250), m: 'keep-me' }, foot: { c: 'Page {{page}}' }, first: 'odd', gutter: 3 };
  const doc0 = { ...fixture().doc, running: raw } as TypeDoc;
  const shown = runningOf(doc0);
  // the dialog's draft starts from what it shows; the person edits only the foot
  const draft = { head: { ...(shown.head ?? {}) }, foot: { c: 'Page {{page}} of {{pages}}' }, bare: shown.first === 'bare' };
  const out = mergeIntoRaw(doc0.running, shown, draft) as Record<string, any>;
  ok(out.head.l === raw.head.l && out.head.m === 'keep-me', 'an untouched over-long slot and an unknown slot are written back verbatim');
  ok(out.first === 'odd' && out.gutter === 3, 'an unknown `first` and unknown keys are written back verbatim');
  ok(out.foot.c === 'Page {{page}} of {{pages}}', 'the edited slot is written');
  const toggled = mergeIntoRaw(doc0.running, shown, { ...draft, bare: true }) as Record<string, any>;
  ok(toggled.first === 'bare', 'ticking "different first page" does write `first`');
  const fresh = mergeIntoRaw(undefined, DEFAULT_RUNNING, { head: { l: '{{title}}' }, foot: { c: '{{page}}', r: 'DRAFT' }, bare: false }) as Record<string, any>;
  ok(fresh.head.l === '{{title}}' && fresh.foot.c === '{{page}}' && fresh.foot.r === 'DRAFT',
     'on a document with no heads, the untouched default slots are written, not lost');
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
