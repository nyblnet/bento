#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type remote carets: the wire encoding and its gate.  node scripts/test-type-carets.ts
//
// A collaborator's caret arrives inside presence `sel` (type/src/caretpos.ts
// says why there). A peer is anyone holding the room key and the relay is
// blind, so everything here is about what a HOSTILE `sel` can do: the gate
// must accept exactly the one shape, bound every number, refuse a block this
// copy does not have, and clamp offsets to the block's text — so the worst a
// lying peer achieves is a caret somewhere real.

import { encodeCaret, decodePeerCaret, safeColor, safeName, MAX_ENTRIES } from '../type/src/caretpos.ts';
import type { Block } from '../type/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const body: Block[] = [
  { id: 'b-1', kind: 'para', text: 'Payment is due in 30 days.' },
  { id: 'b-2', kind: 'h1', text: '' },
  { id: 'heal-7f2c1d3e-aaaa-bbbb-cccc-1234567890ab', kind: 'para', text: 'xyz' },
];
const doc = { body };

console.log('encode');
ok(eq(encodeCaret({ id: 'b-1', at: 3 }), ['@b-1:3:3']), 'a collapsed caret');
ok(eq(encodeCaret({ id: 'b-1', at: 9, to: 4 }), ['@b-1:4:9']), 'a range is sent start-first');
ok(eq(encodeCaret(null), []), 'no caret sends nothing');
ok(eq(encodeCaret({ id: 'has space', at: 1 }), []), 'an id the gate would refuse is not sent');
ok(eq(encodeCaret({ id: 'a:b', at: 1 }), []), 'an id with the separator is not sent');
ok(eq(encodeCaret({ id: 'b-1', at: -5, to: NaN }), ['@b-1:0:0']), 'nonsense numbers become 0');

console.log('round trip');
for (const c of [{ id: 'b-1', at: 0 }, { id: 'b-1', at: 26 }, { id: 'b-1', at: 4, to: 11 }, { id: body[2].id, at: 2 }]) {
  const d = decodePeerCaret(encodeCaret(c), doc);
  ok(!!d && d.block === c.id && d.at === Math.min(c.at, c.to ?? c.at) && d.to === Math.max(c.at, c.to ?? c.at), `${c.id}:${c.at}:${c.to ?? ''}`);
}
ok(eq(decodePeerCaret(['@b-2:0:0'], doc), { block: 'b-2', at: 0, to: 0 }), 'an empty block');

console.log('hostile sel');
const refuse = (sel: unknown, why: string) => ok(decodePeerCaret(sel, doc) === null, why);
refuse(undefined, 'undefined');
refuse('@b-1:1:1', 'a string, not an array');
refuse({ 0: '@b-1:1:1', length: 1 }, 'an array-like object');
refuse([], 'empty');
refuse(['b-1'], 'a bare element id (slides-style sel)');
refuse(['@nope:1:1'], 'a block this copy does not have');
refuse(['@b-1:1'], 'missing the end');
refuse(['@b-1:1:2:3'], 'an extra field');
refuse(['@b-1:-1:2'], 'a negative offset');
refuse(['@b-1:1.5:2'], 'a fractional offset');
refuse(['@b-1:1e3:2'], 'exponent notation');
refuse(['@b-1:0x10:2'], 'hex');
refuse(['@b-1:9999999999:1'], 'ten digits');
refuse(['@b-1: 1:2'], 'whitespace');
refuse(['@b-1:1:2\n'], 'a trailing newline');
refuse([' @b-1:1:2'], 'a leading space');
refuse(['@' + 'x'.repeat(300) + ':1:1'], 'an over-long entry');
refuse(['@__proto__:1:1'], '__proto__ is not a block');
refuse(['@constructor:1:1'], 'constructor is not a block');
refuse([1, null, {}, ['@b-1:1:1'], true], 'non-strings');
refuse([...Array(MAX_ENTRIES).fill('junk'), '@b-1:1:1'], `only the first ${MAX_ENTRIES} entries are examined`);
ok(eq(decodePeerCaret(['junk', 7, '@b-1:2:5'], doc), { block: 'b-1', at: 2, to: 5 }), 'junk before a valid entry is skipped');

console.log('clamping');
ok(eq(decodePeerCaret(['@b-1:999:9999'], doc), { block: 'b-1', at: 26, to: 26 }), 'offsets past the end clamp to the text');
ok(eq(decodePeerCaret(['@b-1:20:3'], doc), { block: 'b-1', at: 3, to: 20 }), 'a reversed range is normalised');
ok(eq(decodePeerCaret(['@b-2:4:9'], doc), { block: 'b-2', at: 0, to: 0 }), 'an empty block clamps to 0');

console.log('a huge sel does not cost a huge scan');
{
  const big = Array(1_000_000).fill('@nope:1:1');
  const t = performance.now();
  decodePeerCaret(big, doc);
  ok(performance.now() - t < 50, 'a million entries are not walked');
}

console.log('colour and name');
ok(safeColor('#e5484d') === '#e5484d', 'a hex colour passes');
ok(safeColor('hsl(210 80% 50%)') === 'hsl(210 80% 50%)', 'hsl passes');
ok(safeColor('rgb(1,2,3)') === 'rgb(1,2,3)', 'rgb passes');
ok(safeColor('url(https://evil.example/p.png)') === '#7a7a7a', 'url() is refused — a colour must not phone home');
ok(safeColor('red;background:url(x)') === '#7a7a7a', 'a declaration smuggled after a colour is refused');
ok(safeColor('var(--x)') === '#7a7a7a', 'var() is refused');
ok(safeColor(42) === '#7a7a7a', 'a number is refused');
ok(safeName('  Ada  ') === 'Ada', 'a name is trimmed');
ok(safeName('') === 'Guest' && safeName(undefined) === 'Guest', 'no name is Guest');
ok(safeName('', 'Gast') === 'Gast' && safeName('  ', 'Gast') === 'Gast', 'the fallback is the translated one the caller passes');
ok(safeName('x'.repeat(500)).length === 40, 'a name is bounded');
ok(safeName('Ada\u202eevil') === 'Adaevil', 'bidi overrides are removed');

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
