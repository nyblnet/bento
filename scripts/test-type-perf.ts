#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type: the word count on a long document.  node scripts/test-type-perf.ts
//
// The status line recounts the whole document on every keystroke. model.ts
// remembers each block's count against the block object, and this pins the two
// things that makes a promise:
//
//   1. THE COUNT IS NEVER STALE. A block edited in place — its text, or the
//      tracked deletions in its marks array — is recounted. A memo that
//      returned an old count would be a word processor misreporting a
//      contract's length, which is worse than being slow.
//   2. IT IS ACTUALLY REMEMBERED. Recounting an unchanged 20,000-block
//      document is many times cheaper than the first count, which is what
//      keeps typing in a 300-page contract from paying for every other block
//      (scripts/test-type-perf-browser.mjs has the end-to-end numbers).

import { emptyDoc, wordCount, readerText, type Block } from '../type/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };

// the reference: the definition the memo must agree with, computed fresh
const fresh = (body: Block[]) => body.reduce((n, b) => {
  const t = readerText(b).trim();
  return n + (t ? t.split(/\s+/).length : 0);
}, 0);

const doc = emptyDoc();
doc.body = [
  { id: 'a', kind: 'para', text: 'one two three' },
  { id: 'b', kind: 'para', text: 'four five six seven', marks: [{ t: 'del', from: 0, to: 5, by: 'A', at: '2026-01-01T00:00:00Z' }] },
  { id: 'c', kind: 'h1', text: '   ' },
];
ok(wordCount(doc) === fresh(doc.body) && wordCount(doc) === 6, `a tracked deletion's words are not counted (${wordCount(doc)})`);

// 1. edits in place are seen
doc.body[0].text = 'one two three four';
ok(wordCount(doc) === 7, `text edited in place is recounted (${wordCount(doc)})`);
doc.body[1].marks!.push({ t: 'del', from: 5, to: 10, by: 'A', at: '2026-01-01T00:00:00Z' });
ok(wordCount(doc) === fresh(doc.body) && wordCount(doc) === 6, `a deletion pushed onto the SAME marks array is seen (${wordCount(doc)})`);
doc.body[1].marks![0].to = 0;
ok(wordCount(doc) === fresh(doc.body), `a deletion's range changed in place is seen (${wordCount(doc)} vs ${fresh(doc.body)})`);
doc.body[1].marks = [{ t: 'b', from: 0, to: 4 }];
ok(wordCount(doc) === 4 + 4, `formatting marks do not change the count (${wordCount(doc)})`);
doc.body[2] = { ...doc.body[2], text: 'now it says something' };
ok(wordCount(doc) === fresh(doc.body), `a replaced block is counted afresh (${wordCount(doc)})`);

// randomised: in-place edits interleaved with counts never disagree with a fresh count
let seed = 11;
const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
const W = ['lorem', 'ipsum', 'dolor', 'sit', 'amet', '', ' ', 'a-b', 'é', '語'];
let agree = true;
for (let i = 0; i < 2000; i++) {
  const b = doc.body[rnd(doc.body.length)];
  const op = rnd(4);
  if (op === 0) b.text = Array.from({ length: rnd(8) }, () => W[rnd(W.length)]).join(' ');
  else if (op === 1) (b.marks ??= []).push({ t: 'del', from: rnd(b.text.length + 1), to: b.text.length, by: 'A', at: '2026-01-01T00:00:00Z' });
  else if (op === 2) b.marks = undefined;
  else doc.body.push({ id: `x${i}`, kind: 'para', text: W[rnd(W.length)] });
  if (wordCount(doc) !== fresh(doc.body)) { agree = false; break; }
}
ok(agree, 'two thousand random in-place edits: the count always equals a fresh count');

// 2. remembered
const big = emptyDoc();
big.body = Array.from({ length: 20000 }, (_, i) => ({ id: `p${i}`, kind: 'para' as const, text: 'The supplier shall deliver the services described in each statement of work agreed between the parties. '.repeat(3) }));
const time = (f: () => void) => { const t = performance.now(); f(); return performance.now() - t; };
const first = time(() => wordCount(big));
let again = Infinity;
for (let k = 0; k < 5; k++) again = Math.min(again, time(() => wordCount(big)));
ok(wordCount(big) === fresh(big.body), 'the large document counts the same as a fresh count');
ok(again * 3 < first, `an unchanged 20,000-block document recounts from memory (${first.toFixed(1)} ms first, ${again.toFixed(1)} ms after)`);

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
