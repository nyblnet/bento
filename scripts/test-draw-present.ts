// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw presenting rig.  node scripts/test-draw-present.ts
//
// draw/src/presentplan.ts decides what a talk made from a drawing is: which
// steps, in which order, and where the camera stands for each. None of it is
// stored, so it must come out the same for every reader and every replica of
// a shared drawing. What this holds:
//
//   ORDER   frames go in rows from the top, then left to right; a row drawn a
//           little out of line is still one row; the order never depends on
//           where an item is stored (every permutation of a page agrees).
//   PAGES   a page with frames gives its frames, one without gives itself,
//           an empty page gives nothing, pages keep their order.
//   CAMERA  a step's box is shown whole, centred, with padding; a frame's
//           title is kept on screen and the frame itself is centred; a whole
//           page is not blown up past twice its size.
//   TRAVEL  the tween starts exactly where the camera was and ends exactly on
//           the step, the easing runs 0 → 1 without going back, and a move
//           takes a bounded time.
//   HERE    "present from here" starts at the smallest frame holding the
//           middle of the view, else at the page's first step.
//   PAGE    F5 starts at the open page's first step, not the drawing's; an
//           empty page starts at a later page's first step, else the first.
//
// The browser half (the layer, keys, laser, read-only) is section AA of
// scripts/test-draw-editor-browser.mjs.

import { camAt, camFor, ease, framesInOrder, padFor, presentSteps, stepBox, stepHere, stepOfPage, travelMs, TITLE_ROOM } from '../draw/src/presentplan.ts';
import type { DrawDoc, Item, Page } from '../draw/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
const J = (v: unknown) => JSON.stringify(v);
const near = (a: number, b: number, by = 1e-6) => Math.abs(a - b) <= by;

const F = (id: string, x: number, y: number, w = 300, h = 200, text?: string): Item => ({ id, kind: 'frame', x, y, w, h, ...(text ? { text } : {}) });
const S = (id: string, x: number, y: number, w = 100, h = 60): Item => ({ id, kind: 'rect', x, y, w, h });
const page = (id: string, shapes: Item[]): Page => ({ id, name: id, shapes });
const doc = (pages: Page[]): DrawDoc => ({ format: 'bento/draw', version: 1, docId: 'd', title: 't', router: 2, pages } as DrawDoc);

const mulberry32 = (seed: number) => () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// ─────────────────────────────────────────────────────────────── order
H('ORDER');
{
  // a hand-drawn 2×3 grid: the second row's frames are not on one line, and
  // the first row's middle frame starts a little lower than its neighbours
  const p = page('p', [
    F('r2c3', 900, 520), F('r1c1', 0, 0), S('note', 10, 10), F('r2c1', 0, 500), F('r1c3', 900, 4),
    F('r1c2', 450, 40), F('r2c2', 450, 470),
  ]);
  const ids = framesInOrder(p).map((f) => f.id);
  ok(J(ids) === J(['r1c1', 'r1c2', 'r1c3', 'r2c1', 'r2c2', 'r2c3']), `rows from the top, left to right in each (${J(ids)})`);
  ok(!ids.includes('note'), 'only frames are steps');

  // a frame whose top is below the middle of the row's shortest frame starts a new row
  const q = page('q', [F('a', 0, 0, 300, 200), F('b', 400, 120, 300, 200), F('c', 0, 260, 300, 100)]);
  ok(J(framesInOrder(q).map((f) => f.id)) === J(['a', 'b', 'c']), 'a frame starting 60% down the row is the next row, read before the frame under the first');
  const q2 = page('q2', [F('a', 0, 0, 300, 200), F('b', 400, 99, 300, 200)]);
  ok(J(framesInOrder(q2).map((f) => f.id)) === J(['a', 'b']), 'a frame starting just above the middle joins the row');
  const q3 = page('q3', [F('a', 400, 0, 300, 200), F('b', 0, 101, 300, 200)]);
  ok(J(framesInOrder(q3).map((f) => f.id)) === J(['a', 'b']), 'a frame starting below the middle is the next row, even to the left');

  // storage order never matters
  const rnd = mulberry32(7);
  const base = framesInOrder(p).map((f) => f.id);
  let same = 0;
  for (let i = 0; i < 200; i++) {
    const shuffled = [...p.shapes];
    for (let k = shuffled.length - 1; k > 0; k--) { const j = Math.floor(rnd() * (k + 1)); [shuffled[k], shuffled[j]] = [shuffled[j], shuffled[k]]; }
    if (J(framesInOrder(page('p', shuffled)).map((f) => f.id)) === J(base)) same++;
  }
  ok(same === 200, `200 shuffles of the page give the same order (${same})`);
  // two frames in the very same place are ordered by id, whatever their storage
  const tie = [F('z', 0, 0), F('m', 0, 0)];
  ok(J(framesInOrder(page('t', tie)).map((f) => f.id)) === J(['m', 'z']) && J(framesInOrder(page('t', [...tie].reverse())).map((f) => f.id)) === J(['m', 'z']), 'frames in one place are ordered by id');
  ok(framesInOrder(page('e', [F('bad', 0, 0, 0, 100), { id: 'x', kind: 'edge', from: { x: 0, y: 0 }, to: { x: 1, y: 1 } } as Item])).length === 0, 'a frame with no area and a connector are not steps');
}

// ─────────────────────────────────────────────────────────────── pages
H('PAGES');
{
  const d = doc([
    page('one', [F('b', 500, 0), F('a', 0, 0), S('s', 50, 50)]),
    page('empty', []),
    page('board', [S('s1', 0, 0), S('s2', 200, 300)]),
    page('two', [F('c', 0, 0)]),
  ]);
  const steps = presentSteps(d);
  ok(J(steps) === J([{ pageId: 'one', frameId: 'a' }, { pageId: 'one', frameId: 'b' }, { pageId: 'board' }, { pageId: 'two', frameId: 'c' }]),
    `frames of each page, a page without frames as itself, an empty page skipped (${J(steps)})`);
  ok(presentSteps(doc([page('x', [])])).length === 0, 'a drawing with nothing on it has no steps');
  ok(presentSteps(d, (p) => p.id !== 'board').every((s) => s.pageId !== 'board'), 'a page the caller finds nothing on is skipped');
}

// ─────────────────────────────────────────────────────────────── camera
H('CAMERA');
{
  const W = 1280, Hh = 800;
  const p = page('p', [F('f', 100, 200, 800, 400, 'Title'), F('g', 0, 0, 400, 300)]);
  const box = stepBox(p, { pageId: 'p', frameId: 'f' }, () => null)!;
  ok(J(box) === J({ x: 100, y: 200 - TITLE_ROOM, w: 800, h: 400 + TITLE_ROOM * 2 }), `a titled frame keeps room for its title above and as much below (${J(box)})`);
  const plain = stepBox(p, { pageId: 'p', frameId: 'g' }, () => null)!;
  ok(J(plain) === J({ x: 0, y: 0, w: 400, h: 300 }), 'an untitled frame is its own box');
  ok(stepBox(p, { pageId: 'p', frameId: 'gone' }, () => null) === null, 'a frame that is gone has no box');
  ok(J(stepBox(p, { pageId: 'p' }, () => ({ x: 1, y: 2, w: 3, h: 4 }))) === J({ x: 1, y: 2, w: 3, h: 4 }), 'a whole page is its content');

  const cam = camFor(box, W, Hh, true);
  const pad = padFor(W, Hh);
  const sx = (x: number) => (x - cam.x) * cam.z, sy = (y: number) => (y - cam.y) * cam.z;
  const left = sx(100), right = W - sx(900), top = sy(200), bottom = Hh - sy(600);
  ok(near(left, right, 1e-6) && near(top, bottom, 1e-6), `the frame is centred (left ${left.toFixed(2)} right ${right.toFixed(2)} top ${top.toFixed(2)} bottom ${bottom.toFixed(2)})`);
  ok(Math.min(left, right) >= pad - 1e-6 && sy(200 - TITLE_ROOM) >= pad - 1e-6, `it and its title clear the padding of ${pad} px`);
  ok(near(Math.min(left, right), pad, 1e-6) || near(sy(200 - TITLE_ROOM), pad, 1e-6), 'and it is as large as fits: one side meets the padding');
  const tiny = camFor({ x: 0, y: 0, w: 10, h: 10 }, W, Hh, true);
  ok(tiny.z === 8, `a tiny frame stops at the largest zoom (${tiny.z})`);
  const note = camFor({ x: 0, y: 0, w: 100, h: 60 }, W, Hh, false);
  ok(note.z === 2, `a page of one small note is not blown up past twice its size (${note.z})`);
  const huge = camFor({ x: 0, y: 0, w: 1e6, h: 1e6 }, W, Hh, false, 0.05);
  ok(huge.z === 0.05, 'a huge page stops at the least zoom it is given');
  ok(padFor(360, 640) === 18 && padFor(1280, 800) === 40 && padFor(4000, 3000) === 64, `padding scales with the screen (${padFor(360, 640)}, ${padFor(1280, 800)}, ${padFor(4000, 3000)})`);
}

// ─────────────────────────────────────────────────────────────── travel
H('TRAVEL');
{
  const W = 1280, Hh = 800;
  const a = { x: -50, y: 20, z: 0.7 }, b = { x: 3000, y: 900, z: 1.9 };
  ok(J(camAt(a, b, 0, W, Hh)) === J(a) && J(camAt(a, b, 1, W, Hh)) === J(b), 'the move starts exactly where the camera was and ends exactly on the step');
  ok(J(camAt(a, b, -0.2, W, Hh)) === J(a) && J(camAt(a, b, 1.3, W, Hh)) === J(b), 'and stays there outside 0…1');
  let mono = true, prev = -1;
  for (let i = 0; i <= 1000; i++) { const e = ease(i / 1000); if (e < prev) mono = false; prev = e; }
  ok(mono && ease(0) === 0 && ease(1) === 1 && near(ease(0.5), 0.5), 'the easing runs from 0 to 1 and never goes back');
  // the middle of the screen moves along a straight line
  const mid = (c: { x: number; y: number; z: number }) => ({ x: c.x + W / 2 / c.z, y: c.y + Hh / 2 / c.z });
  const m0 = mid(a), m1 = mid(b);
  let straight = true;
  for (let i = 1; i < 10; i++) {
    const m = mid(camAt(a, b, i / 10, W, Hh));
    const cross = (m1.x - m0.x) * (m.y - m0.y) - (m1.y - m0.y) * (m.x - m0.x);
    if (Math.abs(cross) > 1e-3 * Math.hypot(m1.x - m0.x, m1.y - m0.y) * 100) straight = false;
  }
  ok(straight, 'the middle of the screen travels straight');
  const far = camAt({ x: 0, y: 0, z: 1 }, { x: 20000, y: 0, z: 1 }, 0.5, W, Hh);
  ok(far.z < 1, `a long way out of view pulls back in the middle (${far.z.toFixed(3)})`);
  const short = camAt({ x: 0, y: 0, z: 1 }, { x: 100, y: 0, z: 1 }, 0.5, W, Hh);
  ok(short.z === 1, 'a short way does not');
  const ms = [travelMs(a, b, W, Hh), travelMs(a, a, W, Hh), travelMs({ x: 0, y: 0, z: 0.01 }, { x: 1e7, y: 0, z: 8 }, W, Hh)];
  ok(ms.every((v) => v >= 400 && v <= 1100), `a move takes 0.4 to 1.1 s (${J(ms)})`);
}

// ─────────────────────────────────────────────────────────────── here
H('HERE');
{
  const d = doc([
    page('one', [F('a', 0, 0, 400, 300)]),
    page('two', [F('big', 0, 0, 1000, 1000), F('small', 100, 100, 200, 200), F('right', 1200, 0, 300, 300)]),
    page('three', [S('s', 0, 0)]),
  ]);
  const steps = presentSteps(d);
  const at = (pageId: string, x: number, y: number) => steps[stepHere(steps, d, pageId, { x, y })];
  ok(at('two', 150, 150)?.frameId === 'small', 'the smallest frame holding the middle of the view');
  ok(at('two', 1300, 100)?.frameId === 'right', 'another frame on the page');
  ok(at('two', 5000, 5000)?.frameId === 'big', 'nothing under the middle: the page\'s first step');
  ok(at('three', 0, 0)?.pageId === 'three' && !at('three', 0, 0)?.frameId, 'a page without frames: itself');
  ok(stepHere(steps, d, 'nope', { x: 0, y: 0 }) === 0, 'a page with no steps: the first step there is');
}

// ─────────────────────────────────────────────────────────────── page
H('PAGE');
{
  const d = doc([
    page('one', [F('a', 0, 0, 400, 300), F('b', 500, 0, 400, 300)]),
    page('empty', []),
    page('two', [F('c', 0, 0, 400, 300), F('d', 0, 500, 400, 300)]),
    page('three', [S('s', 0, 0)]),
  ]);
  const steps = presentSteps(d);
  const from = (pageId: string) => steps[stepOfPage(steps, d, pageId)];
  ok(stepOfPage(steps, d, 'one') === 0, 'on the first page: the first step');
  ok(from('two')?.frameId === 'c' && stepOfPage(steps, d, 'two') === 2, `on another page: that page's first frame, not the drawing's (${stepOfPage(steps, d, 'two')})`);
  ok(from('three')?.pageId === 'three' && !from('three')?.frameId, 'on a page without frames: that page, whole');
  ok(from('empty')?.frameId === 'c', 'on an empty page: the next page that has a step');
  const tail = doc([page('one', [F('a', 0, 0, 400, 300)]), page('last', [])]);
  ok(stepOfPage(presentSteps(tail), tail, 'last') === 0 && stepOfPage(presentSteps(tail), tail, 'nope') === 0, 'an empty last page, or a page that is not there: the first step there is');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
