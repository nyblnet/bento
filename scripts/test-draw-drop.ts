// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw drag-out-to-create rig.  node scripts/test-draw-drop.ts
//
// draw/src/drop.ts decides what the kind picker offers when a quick-connect
// arrow is let go on empty paper, what the viewer's remembered kinds may be,
// where the chosen shape goes and what it and its connector are. This rig
// holds it to the rules in its header:
//
//   1. WHAT IS OFFERED: the source's kind first (even one this build does not
//      know), then the recent kinds, then the defaults; each once, at most
//      eight; never a frame or free text.
//   2. RECENT KINDS: whatever storage gives back is read as untrusted (not
//      JSON, not a list, a frame, free text, a kind this build does not
//      know, `__proto__`, a number, a duplicate: each dropped, nothing
//      thrown); a choice goes first, once, at most four kept.
//   3. THE BOX: the source's own kind keeps the source's size, another kind
//      takes its default; centred on the drop point, snapped; pushed straight
//      out of the source's margin, each way, when it would come too close.
//   4. THE SHAPE: the source's kind is a quick copy (look, no words, turn,
//      lock); another kind carries nothing from the source.
//   5. THE CONNECTOR AND ONE STEP: from the arrow's side to the side facing
//      the source, glued, no route; shape and connector in one store change
//      that one undo takes back whole. Read by the shape's turn as quick.ts
//      reads it.
//
// Mutations, each judged by exit code: in drop.ts, put the recent kinds
// before the source's kind (1 red); drop the pickable() test in pickerKinds
// (1 red: a frame offered) or in readRecent (2 red); leave noteRecent's
// duplicate in (2 red); size another kind like the source (3 red); skip the
// push out of the source's margin (3 red); copy the source's look onto another
// kind (4 red); glue from the page direction instead of sideFacingDir (5 red).

import {
  DEFAULT_PICKS, PICK_MAX, RECENT_MAX, dropConnect, dropEnd, dropSize, kindDropBox, kindShape, noteRecent, pickable, pickerKinds, readRecent, stillThere,
} from '../draw/src/drop.ts';
import { QUICK_CLEAR } from '../draw/src/quick.ts';
import { KINDS } from '../draw/src/kinds.ts';
import { Store } from '../draw/src/store.ts';
import { emptyDoc, shapeBounds, type Box, type Edge, type Item, type Page, type Shape } from '../draw/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
const J = (v: unknown) => JSON.stringify(v);

type Obj = Record<string, unknown>;
const rect = (id: string, x: number, y: number, w = 120, h = 80, over: Obj = {}): Shape => ({ id, kind: 'rect', x, y, w, h, ...over });
const pageWith = (shapes: Item[]): Page => ({ id: 'p-1', name: 'Page 1', shapes });
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// ────────────────────────────────────────────────────────────────── 1
H('1. what is offered');
{
  const plain = pickerKinds('rect', []);
  ok(J(plain) === J(['rect', 'decision', 'terminator', 'ellipse', 'sticky', 'data', 'document', 'round']),
    `a rectangle: itself, then a flowchart's steps, once each (${J(plain)})`);
  const withRecent = pickerKinds('process', ['sticky', 'decision']);
  ok(J(withRecent.slice(0, 4)) === J(['process', 'sticky', 'decision', 'rect']) && withRecent.length === PICK_MAX && new Set(withRecent).size === PICK_MAX,
    `the source's kind, then the recent ones newest first, then the rest (${J(withRecent)})`);
  const own = pickerKinds('decision', ['decision', 'rect']);
  ok(own[0] === 'decision' && own.filter((k) => k === 'decision').length === 1 && own[1] === 'rect',
    `a recent kind that is the source's own is not offered twice (${J(own)})`);
  const odd = pickerKinds('from-a-later-build', []);
  ok(odd[0] === 'from-a-later-build' && odd.length === PICK_MAX, `a kind this build does not know is still offered first, to be copied as it is (${J(odd)})`);
  const bad = pickerKinds('rect', ['frame', 'text', 'nope', 'decision']);
  ok(!bad.includes('frame') && !bad.includes('text') && !bad.includes('nope') && bad[1] === 'decision',
    `never a frame, free text or an unknown recent kind (${J(bad)})`);
  ok(DEFAULT_PICKS.length >= PICK_MAX - 1 && DEFAULT_PICKS.every((k) => Object.hasOwn(KINDS, k) && pickable(k)),
    'every default is a kind this build knows and offers, and they fill the picker after the source');
  ok(!pickable('frame') && !pickable('text') && !pickable('__proto__') && !pickable('toString') && !pickable(7) && pickable('sticky'),
    'pickable: no frame, no free text, nothing from the prototype, nothing that is not a string');
}

// ────────────────────────────────────────────────────────────────── 2
H('2. the recent kinds are untrusted');
{
  ok(J(readRecent(null)) === '[]' && J(readRecent('')) === '[]' && J(readRecent('{not json')) === '[]' && J(readRecent('{"a":1}')) === '[]' && J(readRecent('"rect"')) === '[]',
    'nothing, not JSON, an object or a bare string: no recent kinds, nothing thrown');
  const mixed = readRecent(J(['decision', 'frame', 'text', '__proto__', 7, null, 'decision', 'x'.repeat(5000), 'sticky', 'ellipse', 'rect', 'data']));
  ok(J(mixed) === J(['decision', 'sticky', 'ellipse', 'rect']) && mixed.length === RECENT_MAX,
    `only kinds this build offers are kept, each once, at most ${RECENT_MAX} (${J(mixed)})`);
  ok(J(noteRecent([], 'decision')) === J(['decision']), 'a first choice is remembered');
  ok(J(noteRecent(['sticky', 'decision', 'rect'], 'decision')) === J(['decision', 'sticky', 'rect']), 'a choice moves to the front, once');
  ok(J(noteRecent(['rect', 'rect', 'sticky', 'rect'], 'ellipse')) === J(['ellipse', 'rect', 'sticky']), 'duplicates already there are not kept');
  ok(noteRecent(['rect', 'ellipse', 'sticky', 'data'], 'decision').length === RECENT_MAX && noteRecent(['rect', 'ellipse', 'sticky', 'data'], 'decision')[0] === 'decision',
    `at most ${RECENT_MAX}, the oldest dropped`);
  ok(J(noteRecent(['rect'], 'from-a-later-build')) === J(['rect']) && J(noteRecent(['rect'], 'frame')) === J(['rect']),
    'a kind this build does not offer (an unknown source copied as it is, a frame) is never remembered');
}

// ────────────────────────────────────────────────────────────────── 3
H('3. the box');
{
  const a = rect('a', 0, 0);
  ok(J(dropSize(a, 'rect')) === J({ w: 120, h: 80 }) && J(dropSize(a, 'decision')) === J({ w: 150, h: 100 }) && J(dropSize(a, 'sticky')) === J({ w: 160, h: 160 }),
    "the source's kind keeps the source's size; another kind takes its default");
  const d = kindDropBox(a, 'decision', { x: 400, y: 40 }, 8);
  ok(J(d) === J({ x: 328, y: -8, w: 150, h: 100 }), `centred on the drop point, its corner on the grid (${J(d)})`);
  const same = kindDropBox(a, 'rect', { x: 61, y: 337 }, 8);
  ok(J(same) === J({ x: 0, y: 296, w: 120, h: 80 }), `the source's own kind lands where a quick drop puts its copy (${J(same)})`);
  const free = kindDropBox(a, 'decision', { x: 401.234, y: 40 }, 0);
  ok(free.x === 326.23 && free.y === -10, `with the grid off the corner is kept to two decimals (${J(free)})`);
  // too close to the source: pushed out, each way, clear of its margin
  const sb = shapeBounds(a);
  const room = { x: sb.x - QUICK_CLEAR / 2, y: sb.y - QUICK_CLEAR / 2, w: sb.w + QUICK_CLEAR, h: sb.h + QUICK_CLEAR };
  const right = kindDropBox(a, 'sticky', { x: 200, y: 40 }, 8);
  const left = kindDropBox(a, 'sticky', { x: -80, y: 40 }, 8);
  const below = kindDropBox(a, 'sticky', { x: 60, y: 140 }, 8);
  const above = kindDropBox(a, 'sticky', { x: 60, y: -60 }, 8);
  ok([right, left, below, above].every((b) => !overlaps(b, room)),
    `a sticky note dropped close to the source is pushed clear of it, every way (${J([right, left, below, above])})`);
  ok(right.x === 128 && right.y === -40 && left.x === -168 && below.y === 88 && above.y === -168,
    `straight out along the axis the drop lies on, to the first grid line clear of the margin (${J([right.x, left.x, below.y, above.y])})`);
  ok([right, left, below, above].every((b) => b.x % 8 === 0 && b.y % 8 === 0), 'still on the grid');
  const mid = kindDropBox(a, 'sticky', { x: 60, y: 40 }, 8);
  ok(mid.x >= room.x + room.w && mid.y === -40, `a drop on the very middle goes right (${J(mid)})`);
  const clear = kindDropBox(a, 'decision', { x: 400, y: 40 }, 8);
  ok(J(clear) === J(d), 'a box already clear is not moved');
}

// ────────────────────────────────────────────────────────────────── 4
H('4. the shape');
{
  const a = rect('a', 0, 0, 120, 80, { text: 'Start', fill: '#ffeeaa', sw: 3, locked: false, rot: 30, later: { kept: 1 } });
  const b = { x: 300, y: 0, w: 120, h: 80 };
  const same = kindShape(a, 'rect', b, 'n');
  ok(same.kind === 'rect' && same.fill === '#ffeeaa' && same.sw === 3 && (same as Obj).later !== undefined && same.text === undefined && same.rot === undefined && !('locked' in same),
    `its own kind is a quick copy: look and unknown keys kept, never words, turn or lock (${J(same)})`);
  const other = kindShape(a, 'decision', { x: 300, y: 0, w: 150, h: 100 }, 'n');
  ok(J(other) === J({ id: 'n', kind: 'decision', x: 300, y: 0, w: 150, h: 100 }), `another kind carries nothing from the source (${J(other)})`);
  const pg = pageWith([a, rect('l', 500, 0, 120, 80, { locked: true }), { id: 'f', kind: 'frame', x: 0, y: 0, w: 900, h: 900 }]);
  ok(stillThere(pg, 'a')?.id === 'a' && stillThere(pg, 'gone') === null && stillThere(pg, 'l') === null && stillThere(pg, 'f') === null,
    'a source that is gone, locked or a frame can no longer grow one');
}

// ────────────────────────────────────────────────────────────────── 5
H('5. the connector, as one step');
{
  const doc = emptyDoc('drop');
  doc.pages[0].shapes.push(rect('a', 0, 0, 120, 80, { text: 'Start' }));
  const store = new Store(doc);
  const n0 = store.page.shapes.length, d0 = store.undoDepth;
  const src = store.page.shapes[0] as Shape;
  const box = kindDropBox(src, 'decision', { x: 400, y: 40 }, 8);
  store.change(() => { dropConnect(store.page, src, 'right', 'decision', box, { shape: 's-new', edge: 'e-new' }); });
  const s = store.page.shapes.find((x) => x.id === 's-new') as Shape;
  const e = store.page.shapes.find((x) => x.id === 'e-new') as Edge;
  ok(store.page.shapes.length === n0 + 2 && store.undoDepth === d0 + 1, `a shape and a connector, one undo step (${store.page.shapes.length - n0} items, ${store.undoDepth - d0} step)`);
  ok(s.kind === 'decision' && J([s.x, s.y, s.w, s.h]) === J([328, -8, 150, 100]), `the decision is in its box (${J(s)})`);
  ok(e.from.el === 'a' && e.from.side === 'right' && e.to.el === 's-new' && e.to.side === 'left' && !('route' in e),
    `glued from the arrow's side to the side facing the source, an elbow (${J(e)})`);
  ok(J([e.from.x, e.from.y, e.to.x, e.to.y]) === J([120, 40, 328, 42]), "its ends remember the sides' middles, for the day a shape is gone");
  ok(J(dropEnd(src, box)) === J({ x: e.to.x, y: e.to.y }), `the pending connector the picker draws ends where this one is glued (${J(dropEnd(src, box))})`);
  ok(store.page.shapes.indexOf(e) > store.page.shapes.indexOf(s), 'the connector is above the shape');
  store.undo();
  ok(store.page.shapes.length === n0, 'one undo takes both away');
  // dropped below and to the left: met from above
  const p2 = pageWith([rect('a', 0, 0)]);
  const a2 = p2.shapes[0] as Shape;
  const r2 = dropConnect(p2, a2, 'bottom', 'ellipse', kindDropBox(a2, 'ellipse', { x: -40, y: 400 }, 8), { shape: 's', edge: 'e' });
  ok(r2.edge.from.side === 'bottom' && r2.edge.to.side === 'top' && r2.shape.w === 140 && r2.shape.h === 90, `dropped below, it is met from its top (${J(r2.edge)})`);
  // a shape turned a quarter: the arrow drawn below it is its own right side
  const p3 = pageWith([rect('a', 0, 0, 120, 80, { rot: 90 })]);
  const a3 = p3.shapes[0] as Shape;
  const r3 = dropConnect(p3, a3, 'bottom', 'decision', kindDropBox(a3, 'decision', { x: 60, y: 400 }, 8), { shape: 's', edge: 'e' });
  ok(r3.edge.from.side === 'right' && r3.edge.to.side === 'top', `on a turned shape it leaves from the shape's own side that faces the drop (${J(r3.edge.from)})`);
  const r4 = dropConnect(pageWith([a3]), a3, 'bottom', 'decision', kindDropBox(a3, 'decision', { x: 60, y: 400 }, 8), { shape: 's', edge: 'e' }, 0);
  ok(r4.edge.from.side === 'bottom', 'under rule set 1 (read upright) it leaves from the bottom');
}

console.log(`\ntest-draw-drop: ${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}`);
if (failures) process.exit(1);
