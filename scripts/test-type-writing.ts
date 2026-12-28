#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type writing mode — the arithmetic under focus.ts.  node scripts/test-type-writing.ts
//
// The browser rig (test-type-focus-browser.mjs) measures what reaches the
// screen; this one pins the rules it depends on, without a browser:
//
//   1. SENTENCES TILE THE BLOCK. The dimmed ranges are "everything before the
//      sentence" and "everything after it"; a gap or overlap in the tiling is a
//      run of text that is neither lit nor dimmed, or both.
//   2. A CARET ON A BOUNDARY BELONGS TO THE NEXT SENTENCE — where the next
//      typed character lands — and one at the very end to the last.
//   3. WORDS COUNT BY model.wordCount's RULE, so the chip and the status pill
//      never disagree about the same text.
//   4. A GOAL IS A POSITIVE WHOLE NUMBER, typed the way people type numbers.

import { sentences, sentenceAt, countWords, readingMinutes, parseGoal, READING_WPM } from '../type/src/writing.ts';
import { emptyDoc, wordCount } from '../type/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };

// 1. tiling
for (const text of [
  'One. Two two. Three three three!',
  'Dr. Smith paid $3.50 on 1 Jan. Then he left?',
  'No terminator at all',
  '契約は本日発効する。支払いは三十日以内。',
  '  leading space. trailing   ',
]) {
  const s = sentences(text, 'en');
  const tiles = s.length > 0 && s[0][0] === 0 && s[s.length - 1][1] === text.length && s.every((r, i) => i === 0 || r[0] === s[i - 1][1]);
  ok(tiles, `sentences tile ${JSON.stringify(text)} exactly (${s.length} of them)`);
}
ok(sentences('', 'en').length === 0, 'an empty block has no sentences');
ok(sentences('契約は本日発効する。支払いは三十日以内。', 'ja').length === 2, 'Japanese full stops end sentences');

// 2. which sentence a caret is in
const T = 'The first one. The second one. The third.';
const slice = (r: [number, number]) => T.slice(r[0], r[1]);
ok(slice(sentenceAt(T, 0, 'en')).startsWith('The first'), 'offset 0 is the first sentence');
ok(slice(sentenceAt(T, T.indexOf('second'), 'en')).startsWith('The second'), 'inside a sentence is that sentence');
ok(slice(sentenceAt(T, T.indexOf('The second'), 'en')).startsWith('The second'), 'on a boundary is the sentence AFTER it');
ok(slice(sentenceAt(T, T.length, 'en')) === 'The third.', 'at the very end is the last sentence');
ok(slice(sentenceAt(T, 999, 'en')) === 'The third.', 'past the end clamps to the last sentence');

// 3. words
const d = emptyDoc();
d.body = [
  { id: 'a', kind: 'para', text: 'Payment is due  within\t30 days.' },
  { id: 'b', kind: 'para', text: '   ' },
  { id: 'c', kind: 'h1', text: 'Fees' },
];
ok(countWords(d.body.map(b => b.text).join('\n')) === wordCount(d), `countWords agrees with model.wordCount (${wordCount(d)})`);
ok(countWords('') === 0 && countWords('  \n ') === 0, 'blank text has no words');
ok(readingMinutes(0) === 0, 'nothing to read takes no time');
ok(readingMinutes(1) === 1, 'anything to read takes at least a minute');
ok(readingMinutes(READING_WPM * 10) === 10, `${READING_WPM * 10} words read in 10 minutes`);

// 4. goals
ok(parseGoal('2000') === 2000 && parseGoal('2,000') === 2000 && parseGoal(' 1 500 ') === 1500 && parseGoal('1.500') === 1500, 'goals parse as typed: 2000, 2,000, "1 500", 1.500');
ok([ '', '0', '-5', 'abc', '12.5x', '1e9', '99999999999' ].every(s => parseGoal(s) === null), 'non-goals are refused: empty, zero, negative, words, absurd');

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
