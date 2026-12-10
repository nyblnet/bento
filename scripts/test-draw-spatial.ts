// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw spatial grid rig.  node scripts/test-draw-spatial.ts
//
// draw/src/spatial.ts answers "what is near this box?" for hit testing, the
// marquee and the visible set. An index that is wrong fails QUIETLY: a shape
// that cannot be clicked, or one that is left off the screen, with no error
// anywhere. So the one property that matters is proved against the slow,
// obviously right answer:
//
//   A QUERY RETURNS EXACTLY WHAT A SCAN OF EVERY BOX RETURNS, in id order,
//   after any sequence of inserts, moves and deletes: with negative
//   coordinates, boxes of no area, boxes that only share an edge, and boxes
//   too large to rasterise (the oversize list).
//
// The 5,000-box timing at the end is printed, never asserted: a slow machine
// must not fail a correct build.
//
// No Math.random: the fuzz is a seeded mulberry32, so a failure reproduces.

import { Grid } from '../draw/src/spatial.ts';
import { snapToGuides } from '../draw/src/guides.ts';

interface Box { x: number; y: number; w: number; h: number }

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
const J = (v: unknown) => JSON.stringify(v);

const mulberry32 = (seed: number) => () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const touch = (a: Box, b: Box): boolean =>
  a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
/** The slow, obviously right answer. */
const scan = (all: Map<string, Box>, q: Box): string[] =>
  [...all].filter(([, b]) => touch(b, q)).map(([id]) => id).sort();

H('the basics');
{
  const g = new Grid();
  ok(g.size === 0 && J(g.query({ x: -1e6, y: -1e6, w: 2e6, h: 2e6 })) === '[]', 'an empty grid answers nothing');
  g.set('b', { x: 0, y: 0, w: 10, h: 10 });
  g.set('a', { x: 5, y: 5, w: 10, h: 10 });
  g.set('c', { x: 1000, y: 1000, w: 10, h: 10 });
  ok(g.size === 3 && g.has('a') && !g.has('z'), 'size and has');
  ok(J(g.query({ x: 6, y: 6, w: 1, h: 1 })) === J(['a', 'b']), 'a query returns what it touches, sorted by id whatever the insert order');
  ok(J(g.query({ x: 10, y: 10, w: 0, h: 0 })) === J(['a', 'b']), 'touching is inclusive: a corner counts');
  ok(J(g.query({ x: 10.001, y: 0, w: 2, h: 4.99 })) === '[]', 'a box in the same cell that does not touch is NOT returned: the test is exact');
  ok(J(g.query({ x: 15, y: 0, w: 5, h: 100 })) === J(['a']), 'sharing an edge counts');

  g.set('c', { x: 7, y: 7, w: 1, h: 1 });
  ok(g.size === 3 && J(g.query({ x: 990, y: 990, w: 40, h: 40 })) === '[]' && J(g.query({ x: 7, y: 7, w: 0, h: 0 })) === J(['a', 'b', 'c']),
     'set on a known id MOVES it: gone from the old place, found at the new, counted once');
  g.set('c', { x: 7.5, y: 7.5, w: 1, h: 1 });
  ok(J(g.query({ x: 8.4, y: 8.4, w: 0.1, h: 0.1 })) === J(['a', 'b', 'c']) && J(g.query({ x: 7, y: 7, w: 0.4, h: 0.4 })) === J(['a', 'b']),
     'a move within the same cells still updates the stored box');

  g.delete('a');
  g.delete('never-there');
  ok(g.size === 2 && !g.has('a') && J(g.query({ x: 0, y: 0, w: 20, h: 20 })) === J(['b', 'c']), 'delete removes one; deleting an unknown id is a no-op');
  g.clear();
  ok(g.size === 0 && !g.has('b') && J(g.query({ x: 0, y: 0, w: 20, h: 20 })) === '[]', 'clear empties it');

  const order = new Grid();
  for (const id of ['s10', 's9', 'S1', 's1', 'é', 'a']) order.set(id, { x: 0, y: 0, w: 1, h: 1 });
  ok(J(order.query({ x: 0, y: 0, w: 1, h: 1 })) === J(['S1', 'a', 's1', 's10', 's9', 'é']), 'the order is by code unit, not by locale or by number');
}

H('negative coordinates, zero-size boxes, cell borders');
{
  const g = new Grid(100);
  g.set('neg', { x: -250, y: -250, w: 100, h: 100 });
  g.set('dot', { x: -100, y: -100, w: 0, h: 0 });
  g.set('edge', { x: 100, y: 100, w: 100, h: 100 });
  g.set('span', { x: -50, y: -50, w: 100, h: 100 });
  ok(J(g.query({ x: -300, y: -300, w: 60, h: 60 })) === J(['neg']), 'a box wholly in negative space is found there');
  ok(J(g.query({ x: -100, y: -100, w: 0, h: 0 })) === J(['dot']), 'a zero-size box is found by a zero-size query on the same point');
  ok(J(g.query({ x: -150, y: -150, w: 50, h: 50 })) === J(['dot', 'neg']), 'a zero-size box on a cell corner is found from the neighbouring cell');
  ok(J(g.query({ x: 0, y: 0, w: 0, h: 0 })) === J(['span']), 'a box across the origin is found at the origin');
  ok(J(g.query({ x: 50, y: 50, w: 50, h: 50 })) === J(['edge', 'span']), 'a query ending exactly on a cell border reaches the box that starts there');
  ok(J(g.query({ x: 60, y: 60, w: -20, h: -20 })) === J(['span']), 'a query drawn backwards (negative size) means the same box');
  g.set('back', { x: 500, y: 500, w: -40, h: -40 });
  ok(J(g.query({ x: 470, y: 470, w: 1, h: 1 })) === J(['back']), 'and so does a stored box with a negative size');
  const odd = new Grid(-5);
  odd.set('x', { x: 1, y: 1, w: 1, h: 1 });
  ok(J(odd.query({ x: 0, y: 0, w: 5, h: 5 })) === J(['x']), 'a nonsense cell size falls back to the default');
}

H('the oversize path');
{
  const g = new Grid(10);
  g.set('huge', { x: -1e6, y: -1e6, w: 2e6, h: 2e6 });        // 40 billion cells: never rasterised
  g.set('wide', { x: -50000, y: 0, w: 100000, h: 5 });        // 10,001 cells
  g.set('just', { x: 0, y: 0, w: 639, h: 639 });              // 64 x 64 = 4,096 cells: still in the grid
  g.set('small', { x: 300, y: 300, w: 5, h: 5 });
  ok(J(g.query({ x: 302, y: 302, w: 1, h: 1 })) === J(['huge', 'just', 'small']), 'an oversize box is found by a small query inside it');
  ok(J(g.query({ x: 40000, y: 2, w: 1, h: 1 })) === J(['huge', 'wide']), 'far from everything else');
  ok(J(g.query({ x: 2e6, y: 0, w: 1, h: 1 })) === '[]', 'and NOT returned by a query outside it: oversize boxes get the exact test too');
  ok(J(g.query({ x: -2e6, y: -2e6, w: 4e6, h: 4e6 })) === J(['huge', 'just', 'small', 'wide']), 'an enormous query returns everything, each once');
  g.set('huge', { x: 0, y: 0, w: 5, h: 5 });
  ok(J(g.query({ x: 9000, y: 9000, w: 1, h: 1 })) === '[]' && J(g.query({ x: 1, y: 1, w: 1, h: 1 })) === J(['huge', 'just', 'wide']), 'an oversize box shrunk to a small one moves into the cells');
  g.set('small', { x: -1e6, y: -1e6, w: 2e6, h: 2e6 });
  ok(J(g.query({ x: 9000, y: 9000, w: 1, h: 1 })) === J(['small']), 'and a small box grown huge moves out of them');
  g.delete('small'); g.delete('wide');
  ok(g.size === 2 && J(g.query({ x: 9000, y: 2, w: 1, h: 1 })) === '[]', 'an oversize box can be deleted');
  const t0 = performance.now();
  g.set('inf', { x: 0, y: 0, w: Infinity, h: 1 });
  g.set('nan', { x: NaN, y: 0, w: 1, h: 1 });
  const q = g.query({ x: 1e12, y: 0, w: 1, h: 1 });
  ok(performance.now() - t0 < 2000 && J(q) === J(['inf']) && g.size === 4, 'an infinite or NaN box is stored without walking cells; NaN touches nothing');
}

H('fuzz against a brute-force scan');
{
  const rnd = mulberry32(20261130);
  const int = (n: number) => Math.floor(rnd() * n);
  let ops = 0, queries = 0, wrong = 0, sizeWrong = 0, first = '';
  for (const cell of [16, 256, 1000]) {
    const g = new Grid(cell);
    const all = new Map<string, Box>();
    const box = (): Box => {
      const r = rnd();
      const x = (rnd() - 0.5) * 8000, y = (rnd() - 0.5) * 8000;
      if (r < 0.1) return { x, y, w: 0, h: 0 };                                   // a point
      if (r < 0.15) return { x: Math.round(x / cell) * cell, y: Math.round(y / cell) * cell, w: cell, h: cell };   // exactly on cell borders
      if (r < 0.19) return { x, y, w: rnd() * 60000, h: rnd() * 60000 };            // oversize at the small cell sizes
      if (r < 0.22) return { x, y, w: rnd() * 3000, h: 0 };                         // a line
      return { x, y, w: rnd() * 300, h: rnd() * 300 };
    };
    for (let i = 0; i < 4000; i++) {
      const r = rnd();
      const id = `s${int(600)}`;
      if (r < 0.55) { const b = box(); g.set(id, b); all.set(id, b); }
      else if (r < 0.7) { g.delete(id); all.delete(id); }
      ops++;
      if (g.size !== all.size || g.has(id) !== all.has(id)) sizeWrong++;
      const q = rnd() < 0.05 ? { x: -1e5, y: -1e5, w: 2e5, h: 2e5 } : box();
      const got = J(g.query(q)), want = J(scan(all, q));
      queries++;
      if (got !== want) { wrong++; if (!first) first = `cell ${cell} query ${J(q)}: got ${got} want ${want}`; }
    }
    // Empty it one by one: nothing may be left behind in a cell.
    for (const id of [...all.keys()]) { g.delete(id); all.delete(id); }
    if (g.size !== 0 || g.query({ x: -1e5, y: -1e5, w: 2e5, h: 2e5 }).length) sizeWrong++;
  }
  if (first) console.log(`  first failure  ${first}`);
  ok(wrong === 0, `${queries} queries over ${ops} inserts, moves and deletes all match the scan (${wrong} wrong)`);
  ok(sizeWrong === 0, `size and has stay right throughout, and a grid emptied one by one is empty (${sizeWrong} wrong)`);
}

H('5,000 boxes');
{
  const rnd = mulberry32(5000);
  const g = new Grid();
  const all = new Map<string, Box>();
  const t0 = performance.now();
  for (let i = 0; i < 5000; i++) {
    const b = { x: (rnd() - 0.5) * 40000, y: (rnd() - 0.5) * 40000, w: 20 + rnd() * 280, h: 20 + rnd() * 180 };
    g.set(`s${i}`, b); all.set(`s${i}`, b);
  }
  const t1 = performance.now();
  const qs: Box[] = [];
  for (let i = 0; i < 2000; i++) qs.push({ x: (rnd() - 0.5) * 40000, y: (rnd() - 0.5) * 40000, w: 1280, h: 720 });
  let hits = 0;
  const got = qs.map((q) => { const r = g.query(q); hits += r.length; return J(r); });
  const t2 = performance.now();
  const want = qs.map((q) => J(scan(all, q)));
  const t3 = performance.now();
  for (let i = 0; i < 5000; i++) { const b = all.get(`s${i}`)!; g.set(`s${i}`, { ...b, x: b.x + 37, y: b.y - 11 }); }
  const t4 = performance.now();
  ok(g.size === 5000 && got.every((s, i) => s === want[i]), `2,000 screen-sized queries over 5,000 boxes match the scan (${hits} hits)`);
  console.log(`  time  insert 5,000: ${(t1 - t0).toFixed(1)}ms   2,000 queries: ${(t2 - t1).toFixed(1)}ms (scan: ${(t3 - t2).toFixed(1)}ms)   move 5,000: ${(t4 - t3).toFixed(1)}ms   [report only]`);
}

H('smart guides (draw/src/guides.ts): what a dragged box snaps to');
{
  const T = 6;
  const a = { x: 0, y: 0, w: 100, h: 60 };
  // ALIGN: each of the box's three anchors to each of another's
  let g = snapToGuides({ x: 203, y: 300, w: 80, h: 40 }, [a, { x: 200, y: 0, w: 120, h: 60 }], T);
  ok(g.dx === -3 && g.dy === 0 && g.lines.length === 1 && g.lines[0].axis === 'x' && g.lines[0].at === 200 && g.lines[0].from === 0 && g.lines[0].to === 340,
    `a left edge 3 units off another's left edge snaps to it, and the line spans both boxes (${J(g)})`);
  g = snapToGuides({ x: 12, y: 200, w: 80, h: 40 }, [a], T);
  ok(g.dx === -2 && g.lines.some((l) => l.axis === 'x' && l.at === 50), `middles meet (centre 52 to 50) (${J(g)})`);
  g = snapToGuides({ x: 400, y: 64, w: 50, h: 50 }, [a], T);
  ok(g.dx === 0 && g.dy === -4 && g.lines.some((l) => l.axis === 'y' && l.at === 60), `a top edge meets a bottom edge on the other axis (${J(g)})`);
  g = snapToGuides({ x: 400, y: 300, w: 50, h: 50 }, [a], T);
  ok(g.dx === 0 && g.dy === 0 && g.lines.length === 0 && g.gaps.length === 0, 'nothing within reach: no nudge and nothing drawn');
  g = snapToGuides({ x: 207, y: 300, w: 80, h: 40 }, [{ x: 200, y: 0, w: 120, h: 60 }], T);
  ok(g.dx === 0 && g.lines.length === 0, 'seven units away is out of reach at a reach of six');
  // the nearest wins, whichever kind it is
  g = snapToGuides({ x: 101, y: 0, w: 50, h: 60 }, [a, { x: 105, y: 200, w: 10, h: 10 }], T);
  ok(g.dx === -1, `the nearest of several matches wins (right edge 100 at 1, not left edge 105 at 4) (${J(g)})`);
  // SPACE: centred between two in a row, with the two gaps marked
  const L = { x: 0, y: 0, w: 100, h: 50 }, R = { x: 300, y: 0, w: 100, h: 50 };
  g = snapToGuides({ x: 148, y: 500, w: 60, h: 50 }, [L, R], T);
  ok(g.dx === 0 && g.gaps.length === 0, 'a box in another row is not spaced between them');
  g = snapToGuides({ x: 148, y: 5, w: 60, h: 40 }, [L, R], T);
  ok(g.dx === 0 && g.gaps.length === 0, `22 units from the middle of its row is out of reach (${J(g)})`);
  const mid = snapToGuides({ x: 168, y: 5, w: 60, h: 40 }, [L, R], T);
  ok(mid.dx === 2 && mid.gaps.length === 2 && mid.gaps[0].a === 100 && mid.gaps[0].b === 170 && mid.gaps[1].a === 230 && mid.gaps[1].b === 300,
    `a box near the middle lands with equal gaps (70 and 70), both marked (${J(mid)})`);
  // SPACE: carry on the gap the row already has
  const A = { x: 0, y: 0, w: 50, h: 50 }, B = { x: 80, y: 0, w: 50, h: 50 };
  g = snapToGuides({ x: 162, y: 0, w: 50, h: 50 }, [A, B], T);
  ok(g.dx === -2 && g.gaps.length === 2 && g.gaps[1].a === 130 && g.gaps[1].b === 160, `after two with a 30 gap, it keeps 30 (${J(g)})`);
  g = snapToGuides({ x: 1, y: 162, w: 50, h: 50 }, [{ x: 0, y: 0, w: 50, h: 50 }, { x: 0, y: 80, w: 50, h: 50 }], T);
  ok(g.dy === -2 && g.gaps.every((q) => q.axis === 'y'), `and the same down a column (${J(g)})`);
  // Shift holds an axis: that axis is not nudged
  g = snapToGuides({ x: 203, y: 63, w: 80, h: 40 }, [{ x: 200, y: 0, w: 120, h: 60 }], T, false, true);
  ok(g.dx === -3 && g.dy === 0, `a held axis stays put while the other snaps (${J(g)})`);
  // deterministic and pure: the same input twice is the same answer, inputs untouched
  const ins = [{ x: 3, y: 4, w: 5, h: 6 }, { x: 40, y: 4, w: 5, h: 6 }];
  const before = J(ins);
  ok(J(snapToGuides({ x: 21, y: 4, w: 5, h: 6 }, ins, T)) === J(snapToGuides({ x: 21, y: 4, w: 5, h: 6 }, ins, T)) && J(ins) === before, 'the same boxes give the same answer, and none is changed');
  // 2,000 others: report only
  const rnd = mulberry32(77);
  const many = Array.from({ length: 2000 }, () => ({ x: rnd() * 4000, y: rnd() * 3000, w: 40 + rnd() * 200, h: 30 + rnd() * 120 }));
  const t0 = performance.now();
  for (let i = 0; i < 200; i++) snapToGuides({ x: rnd() * 4000, y: rnd() * 3000, w: 120, h: 60 }, many, T);
  console.log(`  time  200 snaps against 2,000 boxes: ${(performance.now() - t0).toFixed(1)}ms   [report only]`);
}

console.log(`\n${failures ? 'FAILED' : 'ok'}: ${checks - failures}/${checks} draw spatial checks passed`);
process.exit(failures ? 1 : 0);
