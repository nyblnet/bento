// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw quick-connect rig.  node scripts/test-draw-quick.ts
//
// draw/src/quick.ts decides where a quick copy goes when a shape's arrow is
// pressed (or Ctrl/Cmd+arrow), what it carries, how it is joined, and where
// Alt+arrow walks. This rig holds it to the rules in its header:
//
//   1. WHICH SHAPES grow one: not frames, not free text, not locked ones.
//   2. WHERE: 80 px past the side, on the source's middle line; upright; the
//      source's size, kind and look, never its words, turn, lock or id.
//   3. A TAKEN SPOT: an unrelated shape pushes the copy further along; a
//      neighbour already joined that way stacks it beside them, across the
//      direction; a frame never counts as in the way.
//   4. DETERMINISTIC: the same page gives the same box, whatever order its
//      shapes are stored in.
//   5. ONE STEP: the copy and its connector are one store change, which one
//      undo takes back whole; the connector is glued at both ends to the
//      facing sides and stores no route (an elbow).
//   6. WALKING: Alt+arrow picks the joined shape straight ahead before a
//      nearer one at an angle, never one behind, never an unjoined one.
//   7. A TURNED SOURCE: an arrow on a turned shape's own side points that
//      side's way on the page (to the nearest quarter turn), and the
//      connector to a copy leaves from the side that faces it; under rule
//      set 1 (rot passed as 0) the shape is read upright.
//   8. SHOWN: panToShow moves the view the least it must, axis by axis, to
//      put a box inside it with a margin; a box already inside moves nothing;
//      one too big for the room is lined up with its start.
//
// Mutations, each judged by exit code: in quick.ts, drop the `QUICK_GAP` term
// from quickBox's distance (2 red); let isFree count frames (3 red); try the
// across offsets without `siblings` (3 red: an unrelated shape pushes the copy
// sideways); copy `text` (2 red); write `route: 'elbow'` in joinEdge (5 red);
// score `toward` by distance alone (6 red); glue quickConnect's connector
// from the page direction instead of sideFacingDir (1 red); leave joinEdge's
// `rot` at the shape's own turn under rule set 1 (1 red); centre the box in
// panToShow instead of the least move (8 red).

import {
  QUICK_GAP, OPPOSITE, cloneShape, dropBox, facing, isFree, joinEdge, linkedShapes, quickBox, quickConnect, quickable,
  panToShow, scanNear, sideFacingDir, sideMid, sideOfKey, toward, turnSide,
} from '../draw/src/quick.ts';
import { Store } from '../draw/src/store.ts';
import { emptyDoc, isEdge, type Edge, type Item, type Page, type Shape, type Side } from '../draw/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
const J = (v: unknown) => JSON.stringify(v);

type Obj = Record<string, unknown>;
const rect = (id: string, x: number, y: number, w = 120, h = 80, over: Obj = {}): Shape => ({ id, kind: 'rect', x, y, w, h, ...over });
const edge = (id: string, a: string, b: string): Edge => ({ id, kind: 'edge', from: { el: a }, to: { el: b } });
const pageWith = (shapes: Item[]): Page => ({ id: 'p-1', name: 'Page 1', shapes });
const box = (p: Page, src: Shape, side: Side) => quickBox(src, side, scanNear(p), linkedShapes(p, src.id));
const at = (b: { x: number; y: number }) => `${b.x},${b.y}`;

// ────────────────────────────────────────────────────────────────── 1
H('1. which shapes grow a copy');
ok(quickable(rect('a', 0, 0)) && quickable({ id: 's', kind: 'sticky', x: 0, y: 0, w: 160, h: 160 }) && quickable({ id: 'u', kind: 'from-a-later-build', x: 0, y: 0, w: 10, h: 10 }),
  'a rectangle, a sticky note and a kind this build does not know do');
ok(!quickable({ id: 'f', kind: 'frame', x: 0, y: 0, w: 400, h: 300 }) && !quickable({ id: 't', kind: 'text', x: 0, y: 0, w: 100, h: 20 }),
  'a frame and free text do not');
ok(!quickable(rect('l', 0, 0, 120, 80, { locked: true })) && !quickable(edge('e', 'a', 'b')) && !quickable(null),
  'a locked shape, a connector and nothing do not');
ok(sideOfKey('ArrowUp') === 'top' && sideOfKey('ArrowRight') === 'right' && sideOfKey('ArrowDown') === 'bottom' && sideOfKey('ArrowLeft') === 'left' && sideOfKey('a') === null,
  'each arrow key names its side');

// ────────────────────────────────────────────────────────────────── 2
H('2. where the copy goes');
{
  const a = rect('a', 0, 0);
  const p = pageWith([a]);
  const four = (['top', 'right', 'bottom', 'left'] as Side[]).map((s) => at(box(p, a, s)));
  ok(J(four) === J(['0,-160', '200,0', '0,160', '-200,0']),
    `80 px past each side, on the source's middle line (${J(four)})`);
  ok(QUICK_GAP === 80 && QUICK_GAP % 8 === 0, 'the gap is ten grid steps, so a source on the grid gives a copy on it');
  const b = box(p, a, 'right');
  ok(b.w === 120 && b.h === 80, `the copy has the source's size (${b.w}x${b.h})`);
  const tall = rect('t', 0, 0, 60, 200);
  ok(at(box(pageWith([tall]), tall, 'right')) === '140,0', 'a tall source: its copy keeps its own middle line');
  // turned 90°: its drawn box is 200 wide and 60 tall, about the same middle
  const turned = rect('r', 0, 0, 60, 200, { rot: 90 });
  const tb = box(pageWith([turned]), turned, 'right');
  ok(at(tb) === `${30 + 100 + 80},0`, `a turned source is measured by its drawn box (${at(tb)})`);
  const src = rect('s', 10, 20, 120, 80, { fill: '#ff0000', stroke: '#00ff00', sw: 3, dash: 'dashed', color: '#123456', size: 18, bold: true, align: 'left', opacity: 0.5, text: 'Start', rot: 30, locked: true, later: { keep: 1 } });
  const c = cloneShape(src, { x: 1, y: 2, w: 120, h: 80 }, 'c1');
  ok(J(c) === J({ id: 'c1', kind: 'rect', x: 1, y: 2, w: 120, h: 80, fill: '#ff0000', stroke: '#00ff00', sw: 3, dash: 'dashed', color: '#123456', size: 18, bold: true, align: 'left', opacity: 0.5, later: { keep: 1 } }),
    `the copy has the source's kind and look, and keys this build does not know; not its words, turn or lock (${J(c)})`);
  (src.later as Obj).keep = 2;
  ok((c.later as Obj).keep === 1, 'what it copies is its own, not shared with the source');
}

// ────────────────────────────────────────────────────────────────── 3
H('3. a spot that is taken');
{
  const a = rect('a', 0, 0);
  const blocker = rect('x', 210, 10, 40, 40);
  const p = pageWith([a, blocker]);
  ok(at(box(p, a, 'right')) === '400,0', `an unrelated shape in the spot pushes the copy one more step along (${at(box(p, a, 'right'))})`);
  const wall = [rect('x1', 200, 0), rect('x2', 400, 0), rect('x3', 600, 0)];
  ok(at(box(pageWith([a, ...wall]), a, 'right')) === '800,0', 'a row of them: past the whole row');
  const near = rect('n', 330, 0, 20, 20);
  ok(at(box(pageWith([a, near]), a, 'right')) === '400,0', 'within the clear margin (16 px) of a shape is taken too');
  const just = rect('j', 336, 0, 20, 20);
  ok(at(box(pageWith([a, just]), a, 'right')) === '200,0', 'exactly at the margin is still room');
  const frame: Shape = { id: 'f', kind: 'frame', x: -40, y: -40, w: 800, h: 400 };
  ok(at(box(pageWith([frame, a]), a, 'right')) === '200,0', 'a frame around both is never in the way');
  // a neighbour joined that way: stacked beside, below first, then above
  const n1 = rect('n1', 200, 0);
  const p1 = pageWith([a, n1, edge('e1', 'a', 'n1')]);
  const s1 = box(p1, a, 'right');
  ok(at(s1) === '200,120', `a neighbour already joined to the right: the copy goes beside it, below (${at(s1)})`);
  const n2 = rect('n2', 200, 120);
  const p2 = pageWith([a, n1, n2, edge('e1', 'a', 'n1'), edge('e2', 'n2', 'a')]);
  ok(at(box(p2, a, 'right')) === '200,-120', `then above, joined either way round (${at(box(p2, a, 'right'))})`);
  ok(at(box(p1, a, 'bottom')) === '0,160', 'a neighbour to the right does not move a copy downward');
  // the same spot taken by a shape NOT joined: along, not beside
  const p3 = pageWith([a, rect('u', 200, 0)]);
  ok(at(box(p3, a, 'right')) === '400,0', 'the same spot taken by an unjoined shape: further along');
  ok(isFree({ x: 200, y: 0, w: 120, h: 80 }, scanNear(pageWith([a]))) && !isFree({ x: 100, y: 0, w: 120, h: 80 }, scanNear(pageWith([a]))),
    'isFree: clear of the source at the gap, not when on it');
}

// ────────────────────────────────────────────────────────────────── 4
H('4. deterministic');
{
  const a = rect('a', 0, 0);
  const shapes: Item[] = [a, rect('n1', 200, 0), rect('n2', 200, 120), rect('x', 200, -120, 40, 40), edge('e1', 'a', 'n1'), edge('e2', 'a', 'n2')];
  const first = at(box(pageWith(shapes), a, 'right'));
  let same = true;
  // every rotation of the storage order, and its reverse
  for (let i = 0; i < shapes.length; i++) {
    const rot = [...shapes.slice(i), ...shapes.slice(0, i)];
    if (at(box(pageWith(rot), a, 'right')) !== first) same = false;
    if (at(box(pageWith([...rot].reverse()), a, 'right')) !== first) same = false;
  }
  ok(same && first === '200,240', `the same box whatever order the page stores its shapes in (${first})`);
}

// ────────────────────────────────────────────────────────────────── 5
H('5. one step, glued at both ends');
{
  const doc = emptyDoc('quick');
  const a = rect('a', 0, 0, 120, 80, { text: 'Start', fill: '#ffeeaa' });
  doc.pages[0].shapes.push(a);
  const store = new Store(doc);
  const n0 = store.page.shapes.length;
  const d0 = store.undoDepth;
  let made: { shape: Shape; edge: Edge } | null = null;
  store.change(() => { made = quickConnect(store.page, store.page.shapes[0] as Shape, 'right', { shape: 's-new', edge: 'e-new' }, scanNear(store.page)); });
  const m = made as unknown as { shape: Shape; edge: Edge };
  const e = store.page.shapes.find((x) => x.id === 'e-new') as Edge;
  ok(store.page.shapes.length === n0 + 2 && store.undoDepth === d0 + 1, `a copy and a connector, as one undo step (${n0} → ${store.page.shapes.length} items, ${store.undoDepth - d0} step)`);
  ok(m.shape.kind === 'rect' && m.shape.fill === '#ffeeaa' && m.shape.text === undefined && at(m.shape) === '200,0', `the copy: same kind and fill, no words, 80 px to the right (${J(m.shape)})`);
  ok(e.from.el === 'a' && e.from.side === 'right' && e.to.el === 's-new' && e.to.side === 'left' && !('route' in e),
    `the connector leaves the right side and meets the copy's left, an elbow by default (${J(e)})`);
  ok(J([e.from.x, e.from.y, e.to.x, e.to.y]) === J([120, 40, 200, 40]), 'its ends remember where they were, for the day a shape is gone');
  ok(store.page.shapes.indexOf(e) > store.page.shapes.indexOf(m.shape), 'the connector is above the copy');
  store.undo();
  ok(store.page.shapes.length === n0 && !store.page.shapes.some((x) => x.id === 's-new' || x.id === 'e-new'), 'one undo takes both away');
  store.redo();
  ok(store.page.shapes.some((x) => x.id === 's-new') && store.page.shapes.some((x) => x.id === 'e-new'), 'one redo brings both back');
  // a drop: the copy where it was let go, met from the side facing the source
  const p = pageWith([rect('a', 0, 0)]);
  const src = p.shapes[0] as Shape;
  const snap = (v: number) => Math.round(v / 8) * 8;
  const db = dropBox(src, { x: 103, y: 403 }, snap);
  ok(J(db) === J({ x: 40, y: 360, w: 120, h: 80 }), `a drop centres the copy on the point, on the grid (${J(db)})`);
  ok(dropBox(src, { x: 100, y: 60 }, snap) === null, 'a drop onto the source itself is refused, so the rules place it');
  const r = quickConnect(p, src, 'bottom', { shape: 'd', edge: 'de' }, scanNear(p), db!);
  ok(at(r.shape) === '40,360' && r.edge.from.side === 'bottom' && r.edge.to.side === 'top', `a dropped copy is met from the side that faces the source (${J(r.edge)})`);
  ok(facing({ x: 0, y: 0 }, { x: 300, y: 50 }) === 'left' && facing({ x: 0, y: 0 }, { x: -50, y: -300 }) === 'bottom', 'facing: the dominant axis decides');
  ok(OPPOSITE.top === 'bottom' && OPPOSITE.left === 'right', 'opposite sides');
  const t = rect('t', 0, 0, 100, 100, { rot: 90 });
  ok(J(sideMid(t, 'right')) === J({ x: 50, y: 100 }), `a turned shape's side middle is where its side is drawn (${J(sideMid(t, 'right'))})`);
  const j = joinEdge('j', rect('a', 0, 0), 'top', rect('b', 0, -160), 'bottom');
  ok(J(j) === J({ id: 'j', kind: 'edge', from: { el: 'a', side: 'top', x: 60, y: 0 }, to: { el: 'b', side: 'bottom', x: 60, y: -80 } }), 'joinEdge writes only the two glued ends');
}

// ────────────────────────────────────────────────────────────────── 6
H('6. walking the connections');
{
  const a = rect('a', 0, 0);
  const ahead = rect('ahead', 400, 0);
  const angled = rect('angled', 200, 160);
  const behind = rect('behind', -300, 0);
  const loose = rect('loose', 200, 0);
  const p = pageWith([a, ahead, angled, behind, loose, edge('e1', 'a', 'ahead'), edge('e2', 'angled', 'a'), edge('e3', 'a', 'behind')]);
  const linked = linkedShapes(p, 'a');
  ok(J(linked.map((s) => s.id)) === J(['ahead', 'angled', 'behind']), `joined shapes, either way round, in page order (${J(linked.map((s) => s.id))})`);
  ok(toward(a, 'right', linked)?.id === 'ahead', 'right: the one straight ahead, before a nearer one at an angle, and never an unjoined one');
  ok(toward(a, 'bottom', linked)?.id === 'angled', 'down: the one below');
  ok(toward(a, 'left', linked)?.id === 'behind', 'left: the one behind');
  ok(toward(a, 'top', linked) === null, 'up: nothing, so nothing is chosen');
  const self = pageWith([a, { id: 'loop', kind: 'edge', from: { el: 'a' }, to: { el: 'a' } } as Edge]);
  ok(linkedShapes(self, 'a').length === 0, 'a connector from a shape to itself joins it to nothing');
}

// ────────────────────────────────────────────────────────────────── 7
H('7. a turned source');
{
  ok(turnSide('right', 90) === 'bottom' && turnSide('top', 90) === 'right' && turnSide('left', -90) === 'bottom' && turnSide('right', 0) === 'right' && turnSide('right', 180) === 'left' && turnSide('top', 350) === 'top' && turnSide('top', 30) === 'top',
    'turnSide: the page way a turned side faces, to the nearest quarter turn');
  let inverse = true;
  for (const rot of [0, 30, 45, 90, 135, 180, 270, -90, 359, 720]) for (const s of ['top', 'right', 'bottom', 'left'] as Side[]) if (sideFacingDir(turnSide(s, rot), rot) !== s) inverse = false;
  ok(inverse, 'sideFacingDir undoes turnSide at every turn, so a pulled arrow glues to the side it was pulled from');
  // turned a quarter: its own top faces right on the page
  const a = rect('a', 0, 0, 120, 80, { rot: 90 });
  const p = pageWith([a]);
  const r = quickConnect(p, a, 'right', { shape: 'c', edge: 'ce' }, scanNear(p));
  ok(at(r.shape) === '180,0' && r.edge.from.side === 'top' && r.edge.to.side === 'left' && J([r.edge.from.x, r.edge.from.y]) === J([100, 40]),
    `a copy to the right of a shape turned a quarter is joined from its own top, which faces right (${J(r.edge.from)})`);
  const a1 = rect('a', 0, 0, 120, 80, { rot: 90 });
  const p1 = pageWith([a1]);
  const r1 = quickConnect(p1, a1, 'right', { shape: 'c', edge: 'ce' }, scanNear(p1), undefined, 0);
  ok(r1.edge.from.side === 'right' && J([r1.edge.from.x, r1.edge.from.y]) === J([120, 40]),
    `under rule set 1 (read upright) it is joined from its right, and its end falls back to the upright right side (${J(r1.edge.from)})`);
}

// ────────────────────────────────────────────────────────────────── 8
H('8. the copy is shown');
{
  const v = { x: 0, y: 0, w: 390, h: 700 };
  const m = { left: 16, top: 16, right: 16, bottom: 76 };
  ok(J(panToShow(v, { x: 100, y: 100, w: 120, h: 80 }, m)) === J({ x: 0, y: 0 }), 'a box already inside, margin and all, moves nothing');
  // past the right edge: the view moves just far enough that its right side is 16 in
  ok(J(panToShow(v, { x: 360, y: 100, w: 120, h: 80 }, m)) === J({ x: 106, y: 0 }), `past the right edge, the least move right (${J(panToShow(v, { x: 360, y: 100, w: 120, h: 80 }, m))})`);
  ok(J(panToShow(v, { x: -50, y: 100, w: 120, h: 80 }, m)) === J({ x: -66, y: 0 }), 'past the left edge, the least move left');
  // below: clear of the 76 at the bottom (the phone's bar)
  ok(J(panToShow(v, { x: 100, y: 600, w: 120, h: 80 }, m)) === J({ x: 0, y: 56 }), `below, clear of the bottom margin (${J(panToShow(v, { x: 100, y: 600, w: 120, h: 80 }, m))})`);
  ok(J(panToShow(v, { x: 100, y: -30, w: 120, h: 80 }, m)) === J({ x: 0, y: -46 }), 'above, the least move up');
  ok(J(panToShow(v, { x: 500, y: 0, w: 1000, h: 80 }, m)) === J({ x: 484, y: -16 }), 'wider than the room: its left edge is shown, 16 in (and its top, 16 down)');
  const mv = panToShow({ x: -200, y: 40, w: 390, h: 700 }, { x: 300, y: 900, w: 120, h: 80 }, m);
  ok(mv.x === 300 + 120 + 16 - 390 && mv.y === 900 + 80 + 76 - 700, `a view that is not at the origin moves from where it is (${J(mv)})`);
}

console.log(`\ntest-draw-quick: ${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}`);
if (failures) process.exit(1);
