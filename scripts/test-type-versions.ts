#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type version history, the data half.  node scripts/test-type-versions.ts
//
// history.ts draws a timeline built by type/src/versions.ts from two sources
// that must never blur: in-file revisions (travel with every copy, signed
// history) and this browser's autosave versions. What this pins:
//
//   1. ONE timeline, newest first, word deltas against the next OLDER entry,
//      counted the way a reader counts (tracked deletions out) — a delta that
//      counted struck text would say a deletion ADDED words.
//   2. Day grouping by LOCAL calendar day: today / yesterday / earlier.
//   3. Names are labels: one line, no control characters, capped — and the
//      stored map is input like any other (file:// local storage is shared by
//      every page from disk), so junk in it is dropped, never trusted.

import { pruneNotes, buildTimeline, groupByDay, bodyWords, cleanName, parseNames, withName, deltaText, NAME_MAX, NAMES_MAX, type VersionIn } from '../type/src/versions.ts';
import type { Block } from '../type/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };

const para = (id: string, text: string, marks?: Block['marks']): Block => ({ id, kind: 'para', text, ...(marks ? { marks } : {}) });
const H = 3600_000;
const now = new Date(2026, 11, 21, 15, 0, 0).getTime();

// ---- words and deltas
ok(bodyWords([para('a', 'one two three'), para('b', '  '), para('c', 'four')]) === 4, 'bodyWords counts words across blocks, empty blocks add none');
ok(bodyWords([para('a', 'keep this gone', [{ t: 'del', from: 10, to: 14 }])]) === 2, 'bodyWords leaves tracked deletions out (readerText)');

const items: VersionIn[] = [
  { source: 'device', id: String(now - 1 * H), at: now - 1 * H, body: [para('a', 'one two three four five')] },
  { source: 'file', id: 'rev1', at: now - 30 * H, label: 'Sent to counsel', body: [para('a', 'one two')] },
  { source: 'device', id: String(now - 2 * H), at: now - 2 * H, body: [para('a', 'one two three')] },
  { source: 'device', id: 'bad', at: NaN, body: [para('a', 'x')] },
  { source: 'file', id: 'rev0', at: now - 80 * H, label: 'First draft', body: [para('a', 'one')] },
];
const tl = buildTimeline(items);
ok(tl.length === 4, 'an entry with an unusable time is dropped, not placed arbitrarily');
ok(tl.map(e => e.id).join(',') === `${now - H},${now - 2 * H},rev1,rev0`, 'newest first across both sources');
ok(tl[0].delta === 2 && tl[1].delta === 1 && tl[2].delta === 1, 'delta is against the next OLDER version');
ok(tl[3].delta === null, 'the oldest version has no delta');
ok(tl[2].source === 'file' && tl[2].label === 'Sent to counsel', 'source and label ride through');
const tie = buildTimeline([
  { source: 'device', id: '1', at: now, body: [] },
  { source: 'file', id: 'r', at: now, body: [] },
]);
ok(tie[0].source === 'file', 'a tie puts the in-file revision first');
const shrink = buildTimeline([
  { source: 'device', id: '2', at: now, body: [para('a', 'one two', [{ t: 'del', from: 3, to: 7 }])] },
  { source: 'device', id: '1', at: now - H, body: [para('a', 'one two')] },
]);
ok(shrink[0].delta === -1, 'a tracked deletion shows as words LOST, not gained');

// ---- day groups
const groups = groupByDay(tl, now);
ok(groups.map(g => g.kind).join(',') === 'today,yesterday,earlier', 'grouped today / yesterday / earlier');
ok(groups[0].entries.length === 2 && groups[1].entries.length === 1 && groups[2].entries.length === 1, 'each version in its own local day');
const midnightEdge = groupByDay(buildTimeline([
  { source: 'device', id: 'a', at: new Date(2026, 11, 21, 0, 0, 1).getTime(), body: [] },
  { source: 'device', id: 'b', at: new Date(2026, 11, 20, 23, 59, 59).getTime(), body: [] },
]), now);
ok(midnightEdge.length === 2 && midnightEdge[0].kind === 'today' && midnightEdge[1].kind === 'yesterday', 'two seconds across midnight are two days');

// ---- names
ok(cleanName('  Sent\nto\tcounsel  ') === 'Sent to counsel', 'a name is one line: newlines and tabs become single spaces');
ok(!/[\n\r\u2028]/.test(cleanName('a\r\nb\u2028c')), 'no line or paragraph separators survive');
ok(cleanName('\u0000\u0007x\u009f') === 'x', 'control characters go');
ok([...cleanName('é'.repeat(200))].length === NAME_MAX, `capped at ${NAME_MAX} characters`);
ok([...cleanName('😀'.repeat(100))].length === NAME_MAX, 'the cap counts characters, not UTF-16 units (no split surrogate)');
ok(cleanName(42) === '' && cleanName(null) === '', 'a non-string name is no name');
ok(cleanName('<img src=x onerror=alert(1)>') === '<img src=x onerror=alert(1)>', 'markup is kept as TEXT (the drawer renders with textContent)');

ok(Object.keys(parseNames('{"1700000000000":"Final","x":"bad","12":42,"__proto__":"p"}')).join() === '1700000000000', 'parseNames keeps only numeric keys with real names');
ok(Object.keys(parseNames('not json')).length === 0 && Object.keys(parseNames('[1,2]')).length === 0 && Object.keys(parseNames(null)).length === 0, 'junk storage reads as no names');
ok(parseNames('{"5":"a\\nb"}')['5'] === 'a b', 'stored names are cleaned on READ too');

let names: Record<string, string> = {};
names = withName(names, 1000.7, 'Draft');
ok(names['1000'] === 'Draft', 'withName keys by whole-ms time');
names = withName(names, 1000, '   ');
ok(!('1000' in names), 'an empty name clears it');
for (let i = 0; i < NAMES_MAX + 10; i++) names = withName(names, i + 1, `v${i}`);
ok(Object.keys(names).length === NAMES_MAX && names[String(NAMES_MAX + 10)] === `v${NAMES_MAX + 9}` && !('1' in names),
  `keeps the newest ${NAMES_MAX} names`);

// ---- footnote anchors on restoring an in-file revision (it keeps the body only)
{
  const body: Block[] = [
    { id: 'a', kind: 'para', text: 'one two', notes: [{ id: 'n1', at: 3 }, { id: 'gone', at: 7 }] },
    { id: 'b', kind: 'para', text: 'three', notes: [{ id: 'gone2', at: 5 }] },
    para('c', 'four'),
  ];
  const r = pruneNotes(body, { n1: 'kept note' });
  ok(r.dropped === 2, 'an anchor whose footnote was deleted since is counted as dropped');
  ok(r.body[0].notes?.length === 1 && r.body[0].notes[0].id === 'n1', 'an anchor whose footnote still exists is kept');
  ok(!('notes' in r.body[1]), 'a block left with no anchors carries no empty notes field');
  ok(r.body[2] === body[2] && body[0].notes!.length === 2, 'untouched blocks are shared and the input is not mutated');
  ok(r.body.every(b => (b.notes ?? []).every(n => n.id === 'n1')), 'no anchor is left dangling');
  ok(pruneNotes(body, { ['__proto__' as string]: 'x', toString: 'y' } as Record<string, string>).dropped === 3, 'only the footnotes object\'s OWN keys count (no prototype hits)');
}

// ---- delta text
ok(deltaText(12) === '+12' && deltaText(-3) === '\u22123' && deltaText(0) === '±0' && deltaText(null) === '', 'deltaText signs');

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
