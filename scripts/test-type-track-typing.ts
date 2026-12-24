#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type tracked typing, at random.  node scripts/test-type-track-typing.ts
//
// Whatever two people type and delete, in any order: REJECT ALL gives back the
// original exactly, and ACCEPT ALL gives what they see. It did neither. The
// browser writes a typed space as a no-break one and turns it back on the next
// key; that read as an edit and struck text nobody had touched, and a word of
// your own that you corrected stayed behind after a reject.

import { trackEdit, resolveAll } from '../type/src/track.ts';
import { emptyDoc, spliceText, type Block } from '../type/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const settle = (b: Block, accept: boolean): string => {
  const d = emptyDoc(); d.body = [structuredClone(b)]; resolveAll(d, accept); return d.body[0].text;
};
const NB = '\u00a0';
const sp = (s: string) => s.replace(/\u00a0/g, ' ');

/** One key, as Chrome does it: the caret says where, and spaces beside it flip. */
const key = (b: Block, at: number, by: string, del: number, add: string, swap = ''): [Block, number] => {
  let next = spliceText(b, at, del, add);
  const caret = at + add.length;
  if (swap) next = { ...next, text: [...next.text].map((c, i) => (Math.abs(i - caret) <= 1 && sp(c) === ' ' && i !== caret - 1 ? swap : c)).join('') };
  return [trackEdit(b, next, by, 'T', caret), caret];
};

{ // the reported case, key by key
  const orig = 'degree of skill and care';
  let b: Block = { id: 'a', kind: 'para', text: orig }, at = 10;
  for (const c of ['n', 'e', 'w', NB]) [b, at] = key(b, at, 'Ann', 0, c);
  // 'w' after the no-break space: the browser makes that one ordinary again
  const next = spliceText(b, at, 0, 'w'); next.text = next.text.replace(NB, ' ');
  b = trackEdit(b, next, 'Ann', 'T', at + 1); at++;
  for (const c of 'ords ') [b, at] = key(b, at, 'Ann', 0, c);
  ok(settle(b, false) === orig, `reject all restores the original (${JSON.stringify(settle(b, false))})`);
  ok(settle(b, true) === 'degree of new words skill and care', `accept all keeps every word typed (${JSON.stringify(settle(b, true))})`);
  ok((b.marks ?? []).filter(m => m.t === 'del').length === 0, 'and nothing is struck, because nothing was deleted');
}
{ // correcting your own typing
  let b: Block = { id: 'a', kind: 'para', text: 'aa' }, at = 1;
  for (const c of 'xa') [b, at] = key(b, at, 'Ann', 0, c);
  [b] = key(b, at - 1, 'Ann', 1, '');
  ok(settle(b, false) === 'aa' && settle(b, true) === 'axa' && b.text === 'axa', 'backspacing your own letter removes it; the equal letter beside it stays original');
}

// ── at random: two authors, a bold run, no-break spaces already in the text
let s = 7; const rnd = (n: number) => { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s >> 8) % n; };
let badReject = 0, badAccept = 0, badBold = 0, first = '';
const RUNS = 4000;
for (let r = 0; r < RUNS; r++) {
  const orig = ['aab b', 'the fee is due', `a${NB}b  c`, '', 'xx xx'][rnd(5)];
  let b: Block = { id: 'a', kind: 'para', text: orig };
  if (orig.length > 2) b.marks = [{ t: 'b', from: 1, to: 2 }];
  // the truth, one entry per character on screen
  let truth = [...orig].map((c, i) => ({ c, by: '', del: false, bold: orig.length > 2 && i === 1 }));
  for (let k = 0; k < 14; k++) {
    const by = rnd(4) ? 'Ann' : 'Bo', at = rnd(b.text.length + 1);
    if (rnd(5) < 3 || at >= b.text.length) {
      const c = ['a', 'b', 'x', NB][rnd(4)];
      [b] = key(b, at, by, 0, c, ['', ' ', NB][rnd(3)]);
      truth.splice(at, 0, { c, by, del: false, bold: false });
    } else {
      const n = 1 + rnd(Math.min(3, b.text.length - at));
      [b] = key(b, at, by, n, '', ['', ' ', NB][rnd(3)]);
      truth = truth.flatMap((x, i) => i < at || i >= at + n ? [x] : x.by === by ? [] : [{ ...x, del: true }]);
    }
  }
  const want = truth.filter(x => !x.del).map(x => x.c).join('');
  if (settle(b, false) !== orig) { badReject++; first ||= `reject ${JSON.stringify(orig)} → ${JSON.stringify(settle(b, false))}`; }
  if (sp(settle(b, true)) !== sp(want)) { badAccept++; first ||= `accept ${JSON.stringify(want)} → ${JSON.stringify(settle(b, true))}`; }
  const d = emptyDoc(); d.body = [structuredClone(b)]; resolveAll(d, false);
  if (orig.length > 2 && !(d.body[0].marks ?? []).some(m => m.t === 'b' && m.from <= 1 && m.to >= 2)) badBold++;
}
ok(badReject === 0, `reject all restores the original, character for character, in ${RUNS - badReject} of ${RUNS} random sessions`);
ok(badAccept === 0, `accept all is what they saw, in ${RUNS - badAccept} of ${RUNS} (${first || 'no difference'})`);
ok(badBold === 0, `rejecting a deletion brings its formatting back (${badBold} lost)`);

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
