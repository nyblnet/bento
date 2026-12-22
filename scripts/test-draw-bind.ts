// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw connector binding rig.  node scripts/test-draw-bind.ts
//
// draw/src/bind.ts decides what a dragged connector end WRITES when it is
// dropped on a shape (`side`, `at`, or neither) and where a dragged label
// sits along its line (`labelAt`). The keys are the format's own, read by the
// router as they always were; what this rig pins is the arithmetic that
// produces them:
//
//   1. `at` FROM A PAGE POINT, golden, for upright and turned boxes: the point
//      is turned back about the box centre, so a turned shape's top edge is
//      still v = 0. Clamped to the box, rounded to 0.01, never -0.
//   2. THE ROUND TRIP. atPoint is atOf's inverse, and it is where the router
//      draws an `at` end: rule set 2 for a turned shape, either set upright.
//   3. WHAT A DROP BINDS TO: a side's middle writes `side`; a box corner, the
//      exact point with Alt, or a point near the outline write `at`; the
//      middle of a shape writes neither. A turned shape under rule set 1 only
//      ever rides the outline.
//   4. labelAt FROM A POINT, golden: by length along the route, nearest point,
//      rounded to 0.01; a route of no length answers the default, 0.5.
//   5. THE CUE is computed markup: a hostile hint is escaped.

import { atOf, atPoint, bindAt, cueMarkup, frac, labelAtOf, snapsOf } from '../draw/src/bind.ts';
import { routeEdge } from '../draw/src/router.ts';
import type { Edge, Pt, Shape } from '../draw/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
const J = (v: unknown) => JSON.stringify(v);
const near = (a: Pt, b: Pt, by = 0.02) => Math.abs(a.x - b.x) <= by && Math.abs(a.y - b.y) <= by;
const eq = (a: unknown, b: unknown) => J(a) === J(b);

const rect = (rot?: number, kind = 'rect'): Shape => ({ id: 'r', kind, x: 100, y: 50, w: 200, h: 100, ...(rot ? { rot } : {}) });

H('1. at from a page point (golden)');
{
  const up = rect();
  ok(eq(atOf(up, { x: 150, y: 50 }), [0.25, 0]), `upright: a quarter along the top edge is [0.25, 0] (${J(atOf(up, { x: 150, y: 50 }))})`);
  ok(eq(atOf(up, { x: 300, y: 125 }), [1, 0.75]), `upright: on the right edge, three quarters down (${J(atOf(up, { x: 300, y: 125 }))})`);
  ok(eq(atOf(up, { x: 200, y: 100 }), [0.5, 0.5]), `upright: the centre is [0.5, 0.5]`);
  // turned a quarter clockwise about (200, 100): its own top edge is on the page's right
  const q = rect(90);
  ok(eq(atOf(q, { x: 250, y: 50 }), [0.25, 0]), `turned 90°: (250, 50) is its own top edge, a quarter along (${J(atOf(q, { x: 250, y: 50 }))})`);
  ok(eq(atOf(q, { x: 150, y: 200 }), [1, 1]), `turned 90°: (150, 200) is its own bottom-right corner (${J(atOf(q, { x: 150, y: 200 }))})`);
  const h = rect(180);
  ok(eq(atOf(h, { x: 250, y: 150 }), [0.25, 0]), `turned 180°: its own top edge is the page's bottom (${J(atOf(h, { x: 250, y: 150 }))})`);
  const t30 = rect(30);
  ok(eq(atOf(t30, { x: 181.70, y: 31.70 }), [0.25, 0]), `turned 30°: golden (181.70, 31.70) → [0.25, 0] (${J(atOf(t30, { x: 181.70, y: 31.70 }))})`);
  ok(near(atPoint(t30, [0.25, 0]), { x: 181.70, y: 31.70 }), `turned 30°: atPoint gives it back (${J(atPoint(t30, [0.25, 0]))})`);
  ok(eq(atOf(rect(-60), { x: 211.70, y: 3.30 }), atOf(rect(300), { x: 211.70, y: 3.30 })), `-60° and 300° are the same turn`);
}

H('1b. rounding and clamping');
{
  const up = rect();
  ok(eq(atOf(up, { x: 150.98, y: 50.4 }), [0.25, 0]), `rounded to 0.01: (150.98, 50.4) → [0.25, 0] (${J(atOf(up, { x: 150.98, y: 50.4 }))})`);
  ok(eq(atOf(up, { x: 151.02, y: 50 }), [0.26, 0]), `rounded up past the half: (151.02, 50) → [0.26, 0]`);
  ok(eq(atOf(up, { x: -1e9, y: 1e9 }), [0, 1]), `clamped to the box: far outside → [0, 1]`);
  const z = atOf(up, { x: 99.9, y: 49.9 });
  ok(eq(z, [0, 0]) && !Object.is(z[0], -0) && !Object.is(z[1], -0), `never -0 (${J(z)}, ${Object.is(z[0], -0)})`);
  ok(eq(atOf(up, { x: NaN, y: Infinity }), [0, 0]) , `a point that is not a number lands on the corner, finite (${J(atOf(up, { x: NaN, y: Infinity }))})`);
  ok(eq(atOf({ ...up, w: 0 }, { x: 100, y: 75 }), [0.5, 0.25]), `a box of no width answers the middle across it`);
  ok(frac(0.125) === 0.13 && frac(1.7) === 1 && frac(-3) === 0 && frac(0.004) === 0 && !Object.is(frac(-0.001), -0), `frac rounds, clamps and never gives -0`);
}

H('2. the round trip, and where the router draws it');
{
  const shapes = [rect(), rect(90), rect(30), rect(137), rect(359), { ...rect(45), w: 37, h: 211 }];
  let trips = 0, drawn = 0, n = 0;
  for (const s of shapes) for (const u of [0, 0.13, 0.25, 0.5, 0.87, 1]) for (const v of [0, 0.4, 1]) {
    n++;
    const at: [number, number] = [u, v];
    if (eq(atOf(s, atPoint(s, at)), at)) trips++;
    const e: Edge = { id: 'e', kind: 'edge', from: { el: s.id, at }, to: { x: 900, y: 900 } };
    const r = routeEdge(e, (id) => (id === s.id ? s : undefined), 2, () => [s]);
    if (near(r.a, atPoint(s, at))) drawn++;
  }
  ok(trips === n, `atOf(atPoint(at)) is at, for every shape and fraction (${trips}/${n})`);
  ok(drawn === n, `rule set 2 draws an 'at' end exactly at atPoint, turned shapes included (${drawn}/${n})`);
  const up = rect();
  const e1: Edge = { id: 'e', kind: 'edge', from: { el: 'r', at: [0.25, 0] }, to: { x: 150, y: -200 } };
  const r1 = routeEdge(e1, () => up, 1, () => [up]);
  ok(near(r1.a, { x: 150, y: 50 }), `rule set 1 draws an upright shape's 'at' end there too (${J(r1.a)})`);
}

H('3. what a drop binds to');
{
  const up = rect();
  const o = { precise: false, tol: 14, band: 8, router: 2 };
  const b = (s: Shape, p: Pt, more = {}) => bindAt(s, p, { ...o, ...more });
  const top = b(up, { x: 203, y: 46 });
  ok(eq(top.end, { side: 'top' }) && top.mode === 'snap' && near(top.pin!, { x: 200, y: 50 }), `near the top's middle: side 'top' (${J(top.end)}, ${top.mode})`);
  const corner = b(up, { x: 296, y: 147 });
  ok(eq(corner.end, { at: [1, 1] }) && corner.mode === 'snap', `near a box corner: at [1, 1] (${J(corner.end)})`);
  const exact = b(up, { x: 150, y: 52 }, { precise: true });
  ok(eq(exact.end, { at: [0.25, 0.02] }) && exact.mode === 'precise' && near(exact.pin!, { x: 150, y: 52 }), `Alt: the exact point, inside the shape too (${J(exact.end)})`);
  const deep = b(up, { x: 140, y: 120 }, { precise: true });
  ok(eq(deep.end, { at: [0.2, 0.7] }), `Alt, well inside: that point (${J(deep.end)})`);
  const snapWins = b(up, { x: 201, y: 51 }, { precise: true });
  ok(eq(snapWins.end, { side: 'top' }), `Alt still takes a snap target under the pointer (${J(snapWins.end)})`);
  const edge = b(up, { x: 150, y: 55 });
  ok(eq(edge.end, { at: [0.25, 0] }) && edge.mode === 'outline' && near(edge.pin!, { x: 150, y: 50 }), `near the outline: pinned to the outline point there (${J(edge.end)}, ${edge.mode})`);
  const mid = b(up, { x: 190, y: 105 });
  ok(eq(mid.end, {}) && mid.mode === 'auto' && mid.pin === null, `near the middle: rides the outline, writes neither key (${J(mid.end)})`);
  const small: Shape = { id: 's', kind: 'rect', x: 0, y: 0, w: 20, h: 20 };
  ok(bindAt(small, { x: 10, y: 9 }, { ...o, tol: 2 }).mode === 'auto', `a small shape's middle is never inside the outline band`);
  const turned = rect(90);
  const tb = b(turned, { x: 254, y: 50 });
  ok(eq(tb.end, { at: [0.25, 0] }) && tb.mode === 'outline', `turned 90°: near its own top edge pins its own [0.25, 0] (${J(tb.end)})`);
  const r1 = bindAt(turned, { x: 250, y: 50 }, { ...o, precise: true, router: 1 });
  ok(eq(r1.end, {}) && r1.mode === 'auto' && r1.snaps.length === 0, `rule set 1, turned: no snap, no pin, even with Alt (${J(r1.end)})`);
  const ell = rect(0, 'ellipse');
  ok(snapsOf(ell, 2).length === 4 && snapsOf(up, 2).length === 8, `an ellipse offers its four sides; a rectangle its corners too (${snapsOf(ell, 2).length}, ${snapsOf(up, 2).length})`);
  const eb = b(ell, { x: 200 + 100 * Math.cos(0.6), y: 100 + 50 * Math.sin(0.6) + 3 });
  const ep = atPoint(ell, eb.end.at ?? [0.5, 0.5]);
  const onEll = ((ep.x - 200) / 100) ** 2 + ((ep.y - 100) / 50) ** 2;
  ok(eb.mode === 'outline' && Math.abs(onEll - 1) < 0.03, `near an ellipse: pinned on the ellipse, not its box (${J(eb.end)}, ${onEll.toFixed(3)})`);
}

H('4. labelAt from a point (golden)');
{
  const flat: Pt[] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
  ok(labelAtOf(flat, { x: 50, y: 10 }) === 0.25, `a quarter of the way: 0.25 (${labelAtOf(flat, { x: 50, y: 10 })})`);
  ok(labelAtOf(flat, { x: 110, y: 50 }) === 0.75, `on the second leg: 0.75 (${labelAtOf(flat, { x: 110, y: 50 })})`);
  ok(labelAtOf(flat, { x: 400, y: 400 }) === 1 && labelAtOf(flat, { x: -50, y: -5 }) === 0, `past either end: 1 and 0`);
  ok(labelAtOf(flat, { x: 66.6, y: 0 }) === 0.33, `rounded to 0.01: 0.333 → 0.33 (${labelAtOf(flat, { x: 66.6, y: 0 })})`);
  ok(labelAtOf([{ x: 5, y: 5 }, { x: 5, y: 5 }], { x: 9, y: 9 }) === 0.5, `a route of no length: the default, 0.5`);
  ok(labelAtOf([], { x: 9, y: 9 }) === 0.5, `no route at all: 0.5`);
  const up = rect();
  const e: Edge = { id: 'e', kind: 'edge', route: 'straight', from: { x: 0, y: 0 }, to: { x: 400, y: 0 }, text: 'x' };
  const r = routeEdge(e, () => up, 2, () => []);
  const t = labelAtOf(r.flat, { x: 300, y: -20 });
  const moved = routeEdge({ ...e, labelAt: t }, () => up, 2, () => []);
  ok(t === 0.75 && near(moved.label, { x: 300, y: 0 }), `the router puts a label at that labelAt where it was dragged (${t}, ${J(moved.label)})`);
}

H('5. the cue');
{
  const up = rect();
  const b = bindAt(up, { x: 190, y: 105 }, { precise: false, tol: 14, band: 8, router: 2 });
  const m = cueMarkup(b, (p) => p, { x: 190, y: 105 }, '<img src=x onerror=1>"&');
  ok(!m.includes('<img') && m.includes('&#60;img') && (m.match(/<circle /g) ?? []).length === 8, `the hint is escaped and the eight targets are drawn (${m.length} chars)`);
  const p = cueMarkup(bindAt(up, { x: 150, y: 55 }, { precise: false, tol: 14, band: 8, router: 2 }), (q) => q, null, 'h');
  ok(p.includes('class="d-pin" cx="150" cy="50"'), `a pinned point shows a dot where the end will be`);
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
