#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type smart typography rules.  node scripts/test-type-smartype.ts
//
// The rules are a pure function of the text before the caret, so every
// context is pinned here without a browser: which way a quote faces, the
// apostrophe cases Word gets wrong ('90s, rock 'n' roll), the dashes, the
// ellipsis, and what is deliberately NOT converted ((c), fractions). Plus the
// guard that decides whether an edit may be applied: never across an atom,
// never in code or math, never over a tracked deletion, and in a tracked
// document only inside the author's own pending insertion — which is what keeps
// "reject all" giving back exactly the original.

import { smartRule, inLiteralToken } from '../type/src/smartype-rules.ts';
import { editAllowed, applyEdit } from '../type/src/smartype.ts';
import { resolveAll } from '../type/src/track.ts';
import { emptyDoc, type Block } from '../type/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };

/** Type `s` one character at a time, applying every rule as it fires. */
function typeOut(s: string): string {
  let text = '';
  for (const ch of s) {
    text += ch;
    const e = smartRule(text);
    if (e) text = text.slice(0, e.from) + e.insert + text.slice(e.to);
  }
  return text;
}
const eq = (input: string, want: string) => {
  const got = typeOut(input);
  ok(got === want, `${JSON.stringify(input)} → ${JSON.stringify(want)}${got === want ? '' : ` (got ${JSON.stringify(got)})`}`);
};

console.log('quotes');
eq('"Hello," she said.', '\u201cHello,\u201d she said.');
eq('"', '\u201c');
eq('He said "yes"', 'He said \u201cyes\u201d');
eq('("quoted")', '(\u201cquoted\u201d)');
eq('["x"]', '[\u201cx\u201d]');
eq('{"x"}', '{\u201cx\u201d}');
eq('a \u2014"b"', 'a \u2014\u201cb\u201d');
eq('"She said \'no\' twice"', '\u201cShe said \u2018no\u2019 twice\u201d');
eq("'single'", '\u2018single\u2019');
eq('word."', 'word.\u201d');
eq('5\'10"', '5\u201910\u201d');
console.log('apostrophes');
eq("it's", 'it\u2019s');
eq("don't", 'don\u2019t');
eq("O'Neil", 'O\u2019Neil');
eq("the '90s", 'the \u201990s');
eq("'90s", '\u201990s');
eq("rock 'n' roll", 'rock \u2019n\u2019 roll');
eq("the girls' room", 'the girls\u2019 room');
eq("'twas", '\u2018twas');          // documented: only a digit turns ‘ round
console.log('dashes and ellipsis');
eq('word--word', 'word\u2014word');
eq('--', '\u2014');
eq('a---b', 'a\u2014-b');
eq('1990 - 1995', '1990 \u2013 1995');
eq('- item', '- item');              // a list marker is #1148's
eq('x - ', 'x \u2013 ');
eq('a-b', 'a-b');
eq('wait...', 'wait\u2026');
eq('wait....', 'wait\u2026.');
eq('..', '..');
eq('Brand(tm)', 'Brand\u2122');
eq('Brand(TM)', 'Brand\u2122');
console.log('deliberately not converted');
eq('(a) (b) (c) (r)', '(a) (b) (c) (r)');
eq('1/2', '1/2');
eq('a -> b', 'a -> b');
eq('plain words', 'plain words');
eq('', '');

console.log('literal tokens');
ok(inLiteralToken('see https://example.com/a--b'), 'a URL being typed is literal');
ok(inLiteralToken('www.x.org/..'), 'www. is literal');
ok(inLiteralToken('mailto:a'), 'mailto: is literal');
ok(!inLiteralToken('it was--'), 'ordinary words are not');
ok(!inLiteralToken('https: is a scheme --'), 'only the current word counts');

console.log('the guard');
const blk = (text: string, extra: Partial<Block> = {}): Block => ({ id: 'b1', kind: 'para', text, ...extra });
const dash = { from: 2, to: 4, insert: '\u2014' };
ok(editAllowed(blk('ab--'), dash, false, 'A'), 'plain text: allowed');
ok(!editAllowed(blk('ab--', { marks: [{ t: 'code', from: 0, to: 4 }] }), dash, false, 'A'), 'inside code: refused');
ok(!editAllowed(blk('ab--', { marks: [{ t: 'math', from: 3, to: 4 }] }), dash, false, 'A'), 'overlapping math: refused');
ok(!editAllowed(blk('ab--', { notes: [{ id: 'n', at: 3 }] }), dash, false, 'A'), 'a footnote anchor inside the span: refused');
ok(editAllowed(blk('ab--', { notes: [{ id: 'n', at: 2 }] }), dash, false, 'A'), 'an anchor at the span start is untouched: allowed');
ok(!editAllowed(blk('ab--', { fields: [{ at: 3, name: 'page' } as never] }), dash, false, 'A'), 'a field atom inside: refused');
ok(!editAllowed(blk('ab--', { marks: [{ t: 'del', from: 2, to: 3, by: 'A', at: 'x' }] }), dash, false, 'A'), 'over a tracked deletion: refused');
ok(editAllowed(blk('ab--', { marks: [{ t: 'ins', from: 0, to: 4, by: 'A', at: 'x' }] }), dash, true, 'A'), 'tracked, own insertion: allowed');
ok(!editAllowed(blk('ab--', { marks: [{ t: 'ins', from: 3, to: 4, by: 'A', at: 'x' }] }), dash, true, 'A'), 'tracked, half pre-existing text: refused');
ok(!editAllowed(blk('ab--', { marks: [{ t: 'ins', from: 0, to: 4, by: 'B', at: 'x' }] }), dash, true, 'A'), 'tracked, someone else\'s insertion: refused');
ok(!editAllowed(blk('ab--'), dash, true, 'A'), 'tracked, untracked text: refused');

console.log('applying');
const bold = applyEdit(blk('ab--cd', { marks: [{ t: 'b', from: 2, to: 6 }], notes: [{ id: 'n', at: 6 }] }), dash);
ok(bold.text === 'ab\u2014cd', 'text replaced');
ok(JSON.stringify(bold.marks) === JSON.stringify([{ t: 'b', from: 2, to: 5 }]), 'a mark over the span keeps covering it');
ok(bold.notes?.[0].at === 5, 'a footnote after the span moves with the text');

// Reject-all after a tracked substitution inside the author's own typing gives
// back the block as it was before any of it was typed.
const doc = emptyDoc();
const typedTracked = blk('Hi ab--', { marks: [{ t: 'ins', from: 3, to: 7, by: 'A', at: 'x' }] });
const after = applyEdit(typedTracked, { from: 5, to: 7, insert: '\u2014' });
doc.body = [after];
resolveAll(doc, false);
ok(doc.body[0].text === 'Hi ', `reject-all after a tracked substitution gives the original (got ${JSON.stringify(doc.body[0].text)})`);
const doc2 = emptyDoc();
doc2.body = [applyEdit(typedTracked, { from: 5, to: 7, insert: '\u2014' })];
resolveAll(doc2, true);
ok(doc2.body[0].text === 'Hi ab\u2014' && !doc2.body[0].marks?.length, 'accept-all keeps the substitution, unmarked');

console.log('no newline ever');
for (const s of ['"a"', "'b'", 'c--d', 'e...', 'f - g', 'h(tm)', "the '90s", "rock 'n' roll"]) {
  ok(!typeOut(s).includes('\n'), `no "\\n" from ${JSON.stringify(s)}`);
}

console.log('linear time');
const t0 = performance.now();
let long = '';
for (let i = 0; i < 20000; i++) long += i % 7 === 0 ? '"' : i % 11 === 0 ? '-' : 'a';
typeOut(long.slice(0, 5000));
ok(performance.now() - t0 < 2000, 'typing 5,000 characters through the rules stays fast');

console.log(`\n${checks - failures}/${checks} passed`);
if (failures) process.exit(1);
