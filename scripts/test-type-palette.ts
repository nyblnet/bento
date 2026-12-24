#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type command palette and "/" menu: the matching.  node scripts/test-type-palette.ts
//
// The palette and the "/" menu are chrome around four pure functions, held
// here without a browser (the UI is scripts/test-type-palette-browser.mjs):
//
//   1. fuzzy/rank: a query finds the command a person means — word starts beat
//      letters scattered through a long label, a translated label is still
//      found by its English name, and no match is no match (never "everything").
//   2. Recent commands lead an empty query, and break ties for a typed one.
//   3. splitKeys takes "(⌘K)" off a tool title so the chips are not shown twice
//      — and leaves "(figure)" alone, which is a word, not a shortcut.
//   4. slashOpensAt: "/" opens the menu only at the start of a block. A slash
//      in "and/or" or "21/12/2026" opening a menu is the failure that makes
//      people turn the feature off.
// Plus the guard every scorer here needs: a 50,000-character query or label
// returns at once.

import { fuzzy, rank, scoreEntry, pushRecent, splitKeys, slashOpensAt, type Entry } from '../type/src/palettematch.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };

console.log('fuzzy');
ok(fuzzy('', 'Heading 1') === 0, 'an empty query scores 0 (it matches everything, neutrally)');
ok(fuzzy('xyz', 'Heading 1') === -1, 'letters that are not there: no match');
ok(fuzzy('gnidaeh', 'Heading') === -1, 'letters out of order: no match');
ok(fuzzy('h1', 'Heading 1') > 0, 'subsequence across words matches');
ok(fuzzy('HEAD', 'heading') > 0, 'case does not matter');
ok(fuzzy('tab', 'Table') > fuzzy('tab', 'Insert a citation about the table'), 'a word start beats a match deep in a long label');
ok(fuzzy('bl', 'Bulleted list') > fuzzy('bl', 'Equation block'), 'word starts (B…l…) beat a run inside a word');
ok(fuzzy('page break', 'Page break') > 0, 'spaces in the query are ignored');
ok(fuzzy('toolongquery', 'short') === -1, 'a query longer than the label cannot match');

console.log('rank');
const E: Entry[] = [
  { id: 'style:h1', label: 'Überschrift 1', source: 'Heading 1', alias: 'h1 title' },
  { id: 'tool:table', label: 'Tabelle', source: 'Table', alias: 'grid' },
  { id: 'tool:image', label: 'Bild', source: 'Picture', alias: 'image photo' },
  { id: 'key:page-break', label: 'Seitenumbruch', source: 'Page break' },
  { id: 'tool:toc', label: 'Inhalt', source: 'Contents', alias: 'table of contents toc' },
];
ok(rank(E, 'heading')[0]?.id === 'style:h1', 'a translated label is found by its English name');
ok(rank(E, 'über')[0]?.id === 'style:h1', 'and by its translated name');
ok(rank(E, 'photo')[0]?.id === 'tool:image', 'an alias finds a command another tool names differently');
ok(rank(E, 'table')[0]?.id === 'tool:table', '"table" ranks Table above table of contents');
ok(rank(E, 'qqq').length === 0, 'no match lists nothing, not everything');
ok(rank(E, '').length === E.length && rank(E, '')[0].id === 'style:h1', 'an empty query lists all, in order');
ok(rank(E, '', ['tool:toc', 'tool:image'])[0].id === 'tool:toc' && rank(E, '', ['tool:toc', 'tool:image'])[1].id === 'tool:image',
   'an empty query lists recent commands first, most recent first');
const tie: Entry[] = [{ id: 'a:x', label: 'Insert table' }, { id: 'b:x', label: 'Insert table' }];
ok(rank(tie, 'table', ['b:x'])[0].id === 'b:x', 'recency breaks a tie for a typed query');
ok(scoreEntry({ id: 'tool:math-display', label: 'Equation block' }, 'math display') > 0, 'the id answers too (another tool\'s word)');

console.log('recent');
ok(JSON.stringify(pushRecent(['a', 'b', 'c'], 'b')) === '["b","a","c"]', 'a used command moves to the front, once');
ok(pushRecent(Array.from({ length: 20 }, (_, i) => `c${i}`), 'new').length === 8, 'the list is capped');

console.log('splitKeys');
ok(JSON.stringify(splitKeys('Link (⌘K)')) === JSON.stringify({ label: 'Link', keys: '⌘K' }), '"Link (⌘K)" → Link + ⌘K');
ok(splitKeys('Redo (⇧⌘Z)').keys === '⇧⌘Z', 'a two-modifier chord');
ok(splitKeys('Comment on the selected text (⌘⇧M)').label === 'Comment on the selected text', 'the label keeps its words');
ok(splitKeys('Caption (figure)').keys === undefined && splitKeys('Caption (figure)').label === 'Caption (figure)', 'a bracketed word is not a shortcut');
ok(splitKeys('Table').keys === undefined, 'no brackets, no keys');

console.log('slashOpensAt');
ok(slashOpensAt('/', 0), 'a "/" in an empty block opens');
ok(slashOpensAt('  /', 2), 'after leading whitespace it opens');
ok(!slashOpensAt('and/or', 3), '"and/or" does not open');
ok(!slashOpensAt('21/12/2026', 2), 'a date does not open');
ok(!slashOpensAt('x /', 2), 'after a word and a space it does not open');
ok(!slashOpensAt('abc', 1), 'no "/" there, nothing opens');

console.log('no catastrophic cases');
const big = 'a'.repeat(50_000);
let t0 = Date.now();
fuzzy(big, big); fuzzy('ab'.repeat(25_000), big); rank([{ id: 'x', label: big }], big.slice(0, 40_000));
splitKeys(`${'('.repeat(20_000)}⌘${')'.repeat(20_000)}`); slashOpensAt(' '.repeat(50_000) + '/', 50_000);
ok(Date.now() - t0 < 1000, `50,000-character inputs return at once (${Date.now() - t0} ms)`);

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
