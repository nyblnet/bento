#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type find and replace in a TRACKED document.  node scripts/test-type-find-tracked.ts
//
// With `doc.track` on, a replace must be a tracked change — the old words kept
// and marked `del`, the new ones marked `ins`, by the person who replaced them.
// Before this, find.ts spliced the text directly: the one path by which a
// collaborator could make an UNTRACKED edit to a document everyone else
// believes is fully tracked (model.ts, the comment on `track`).
//
// The invariant that makes a tracked replace honest is the review round trip:
//   reject all  → exactly the document before the replace
//   accept all  → exactly what an untracked replace would have produced
// Both are asserted, on every case, against track.ts's own resolveAll.
//
// Also pinned: text already marked `del` is not matched (a reader does not see
// it), and an untracked document replaces byte-for-byte as it did before.

import { findMatches, replaceAll, replaceMatch, type TrackAs } from '../type/src/find.ts';
import { resolveAll } from '../type/src/track.ts';
import { emptyDoc, readerText, type Block, type TypeDoc } from '../type/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };

const ME: TrackAs = { by: 'Ana', at: '2026-12-21T10:00:00.000Z' };
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

function doc(blocks: Block[], track = true): TypeDoc {
  const d = emptyDoc();
  d.body = blocks;
  if (track) d.track = true;
  return d;
}
const para = (id: string, text: string, extra: Partial<Block> = {}): Block => ({ id, kind: 'para', text, ...extra });

/** Replace all in a copy, then check both review outcomes against the plain replace. */
function roundTrip(label: string, d: TypeDoc, q: string, r: string) {
  const before = clone(d);
  const tracked = clone(d);
  const res = replaceAll(tracked.body, q, r, {}, ME);
  tracked.body = res.body;

  const plain = clone(d);
  plain.body = replaceAll(plain.body, q, r).body;

  // Compare REVIEWED documents on both sides, so a document that already held
  // someone else's tracked changes is judged by what those resolve to as well.
  const rejected = clone(tracked); resolveAll(rejected, false);
  const rejected0 = clone(before); resolveAll(rejected0, false);
  const accepted = clone(tracked); resolveAll(accepted, true);
  const accepted0 = clone(plain); resolveAll(accepted0, true);
  ok(JSON.stringify(rejected.body) === JSON.stringify(rejected0.body), `${label}: reject all restores the original exactly`);
  ok(JSON.stringify(accepted.body) === JSON.stringify(accepted0.body),
     `${label}: accept all gives exactly the untracked replace (text and marks)`);
  return { tracked, res };
}

console.log('a tracked replace is a tracked change');
{
  const d = doc([para('p1', 'The Supplier shall deliver.')]);
  const { tracked, res } = roundTrip('single', d, 'Supplier', 'Vendor');
  const b = tracked.body[0];
  ok(res.count === 1, 'one match counted');
  const ins = b.marks?.find(m => m.t === 'ins');
  const del = b.marks?.find(m => m.t === 'del');
  ok(!!ins && b.text.slice(ins.from, ins.to) === 'Vendor', 'the replacement is marked ins');
  ok(!!del && b.text.slice(del.from, del.to) === 'Supplier', 'the original words stay, marked del');
  ok(ins?.by === 'Ana' && del?.by === 'Ana', 'both are attributed to the person who replaced');
  ok(ins?.at === ME.at && del?.at === ME.at, 'both carry the timestamp');
  ok(readerText(b) === 'The Vendor shall deliver.', 'a reader sees the replaced sentence');
}

console.log('replace all across a paragraph, a list item and a table cell');
{
  const d = doc([
    para('p1', 'Payment to Supplier; Supplier invoices.'),
    { id: 'l1', kind: 'ul', text: 'Supplier warrants title.' },
    { id: 'c1', kind: 'cell', text: 'Supplier', cell: { table: 't1', cols: 1 } },
    para('p2', 'No match here.'),
  ]);
  const { tracked, res } = roundTrip('three blocks', d, 'Supplier', 'Vendor');
  ok(res.count === 4, 'four matches across three blocks');
  ok(tracked.body.slice(0, 3).every(b => (b.marks ?? []).some(m => m.t === 'ins') && (b.marks ?? []).some(m => m.t === 'del')),
     'every touched block carries ins and del');
  ok(tracked.body[3] === res.body[3], 'an untouched block is the SAME object (cheap snapshot)');
  ok(readerText(tracked.body[0]) === 'Payment to Vendor; Vendor invoices.', 'two matches in one block both replaced, in place');
  ok(tracked.body[2].cell?.cols === 1, 'the cell keeps its table placement');
}

console.log('marks and footnotes follow the text');
{
  const d = doc([para('p1', 'Pay the Supplier now.', {
    marks: [{ t: 'b', from: 0, to: 3 }, { t: 'i', from: 17, to: 20 }],
    notes: [{ id: 'n1', at: 21 }],
  })]);
  d.footnotes = { n1: 'A note.' };
  const { tracked } = roundTrip('marks', d, 'Supplier', 'Vendor');
  const b = tracked.body[0];
  const it = b.marks?.find(m => m.t === 'i');
  ok(!!it && b.text.slice(it.from, it.to) === 'now', 'an italic run after the match still covers "now"');
  ok(b.notes?.[0].at === b.text.length, 'the footnote anchor still sits after the full stop');
}

console.log('the replacement keeps the formatting of the words it replaces');
{
  const d = doc([para('p1', 'a Supplier b', { marks: [{ t: 'link', from: 0, to: 12, href: 'https://example.com' }, { t: 'b', from: 2, to: 10 }] })]);  // in normalized (inline.ts) order
  const { tracked } = roundTrip('formatted', d, 'Supplier', 'Vendor');
  const b = tracked.body[0];
  const bold = b.marks?.find(m => m.t === 'b');
  ok(!!bold && b.text.slice(bold.from, bold.to) === 'SupplierVendor', 'bold covers both the struck original and the new word');
}

console.log('deleted text is not found and not replaced');
{
  // "Supplier" in the middle is already a tracked deletion by someone else.
  const text = 'Supplier and Supplier and Supplier';
  const d = doc([para('p1', text, { marks: [{ t: 'del', from: 13, to: 21, by: 'Ben', at: '2026-12-20T00:00:00Z' }] })]);
  const hits = findMatches(d.body, 'Supplier');
  ok(hits.length === 2 && hits.every(h => h.from !== 13), 'find skips the match inside deleted text');
  const { tracked, res } = roundTrip('del skipped', d, 'Supplier', 'Vendor');
  ok(res.count === 2, 'replace all counts only visible matches');
  const bens = tracked.body[0].marks?.filter(m => m.t === 'del' && m.by === 'Ben') ?? [];
  ok(bens.length === 1 && tracked.body[0].text.slice(bens[0].from, bens[0].to) === 'Supplier', "Ben's deletion is untouched");
  // a match that only PARTLY overlaps deleted text is not visible as such either
  const part = doc([para('p2', 'Supplier', { marks: [{ t: 'del', from: 0, to: 3, by: 'Ben', at: 'x' }] })]);
  ok(findMatches(part.body, 'Supplier').length === 0, 'a match overlapping a deletion is not found');
}

console.log('replacing your own tracked insertion just edits it');
{
  const d = doc([para('p1', 'Pay Vendor now.', { marks: [{ t: 'ins', from: 4, to: 10, by: 'Ana', at: ME.at }] })]);
  const before = clone(d);
  const out = replaceAll(d.body, 'Vendor', 'Seller', {}, ME).body[0];
  ok(readerText(out) === 'Pay Seller now.', 'reader sees the new word');
  ok(!(out.marks ?? []).some(m => m.t === 'del'), 'no deletion of your own unaccepted typing');
  const ins = out.marks?.find(m => m.t === 'ins');
  ok(!!ins && out.text.slice(ins.from, ins.to) === 'Seller', 'the insertion now reads "Seller"');
  const rej = clone(doc([out])); resolveAll(rej, false);
  const rej0 = clone(before); resolveAll(rej0, false);
  ok(JSON.stringify(rej.body[0].text) === JSON.stringify(rej0.body[0].text), 'rejecting it still yields the pre-insertion text');
}

console.log("replacing someone else's insertion is a tracked deletion of it");
{
  const d = doc([para('p1', 'Pay Vendor now.', { marks: [{ t: 'ins', from: 4, to: 10, by: 'Ben', at: 'x' }] })]);
  const out = replaceAll(d.body, 'Vendor', 'Seller', {}, ME).body[0];
  const del = out.marks?.find(m => m.t === 'del');
  ok(!!del && del.by === 'Ana' && out.text.slice(del.from, del.to) === 'Vendor', "Ben's word is struck by Ana, not silently removed");
}

console.log('replace one match');
{
  const d = doc([para('p1', 'one Supplier two Supplier')]);
  const m = findMatches(d.body, 'Supplier')[1];
  const out = replaceMatch(d.body[0], m, 'Vendor', ME);
  ok(readerText(out) === 'one Supplier two Vendor', 'only the chosen match changes');
  ok((out.marks ?? []).filter(x => x.t === 'ins' || x.t === 'del').length === 2, 'it is one ins and one del');
  // after a tracked replace, re-finding does not see the deleted word again
  ok(findMatches([out], 'Supplier').length === 1, 'the struck original is no longer a match (no re-replace loop)');
}

console.log('an untracked document replaces exactly as before');
{
  const d = doc([para('p1', 'a Supplier b', { marks: [{ t: 'b', from: 2, to: 10 }] })], false);
  const out = replaceAll(d.body, 'Supplier', 'Vendor').body[0];
  ok(JSON.stringify(out) === JSON.stringify({ id: 'p1', kind: 'para', text: 'a Vendor b', marks: [{ t: 'b', from: 2, to: 8 }] }),
     'no ins/del marks, the bold run follows the splice');
  const same = replaceAll(d.body, 'Supplier', 'Vendor', {}, undefined).body[0];
  ok(JSON.stringify(same) === JSON.stringify(out), 'passing no stamp is the untracked path');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
