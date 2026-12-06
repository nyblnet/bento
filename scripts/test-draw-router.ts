// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw router rig.  node scripts/test-draw-router.ts
//
// A drawing does not store how its connectors are drawn: draw/src/router.ts
// derives every path from the two ends, the style and the waypoints. So the
// routing rules are part of the FORMAT, and this rig holds them still:
//
//   1. EVERY END KIND LANDS WHERE THE FORMAT SAYS. Free, glued to a side, glued
//      at a fraction of the box, and riding the outline of a box, an ellipse
//      and a diamond. An ellipse end sits on the ellipse, not on its box.
//
//   2. EVERY STYLE IS PINNED. Straight, elbow and curve, each with and without
//      waypoints, checked against exact path data. A change to router 1 after
//      release redraws somebody's saved file; a pinned string is what notices.
//
//   3. NOTHING BREAKS IT. A seeded fuzz of random and hostile configurations
//      (zero-size shapes, NaN, missing shapes, ends on one spot) must always
//      return finite numbers, orthogonal elbows, and the same bytes twice.
//
// Mutations of the rule set 2 sections, all in router2.ts: turn the heap's
// tie round; treat the first block differently; read a clock; take away the
// step, shape or distance limit, or the engine's sine for ours; ignore turns;
// never shorten the run out of a shape; make TIGHT 1; drop a waypoint; leave
// the searched area out of `reach`. And change STUB in router.ts. Each goes
// red.
//
// Mutations of the kinds sections: give `triangle` a hull, or ignore hulls in
// endAnchor's side or outline branch, or set CUBIC_STEPS to 1: each goes red.
//
// No Math.random: the fuzz is a seeded mulberry32, so a failure reproduces.

import { routeEdge, endAnchor, distToRoute, pointAlong, STUB } from '../draw/src/router.ts';
import type { Edge, End, Shape, Routed, Pt, Side } from '../draw/src/model.ts';
import { KINDS } from '../draw/src/kinds.ts';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { FAR, MARGIN, MAX_NEAR, MAX_STEPS, REACH, boundsOf, routeEdge2, sinCos } from '../draw/src/router2.ts';
import { routerFor } from '../draw/src/scene.ts';
import { parseDoc, isEdge, isShape, type Item } from '../draw/src/model.ts';
import { GOLDEN } from './lib/draw-golden.mjs';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
const J = (v: unknown) => JSON.stringify(v);
const near = (a: number, b: number, eps = 0.011) => Math.abs(a - b) <= eps;

const mulberry32 = (seed: number) => () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const shapes: Record<string, Shape> = {
  A: { id: 'A', kind: 'rect', x: 0, y: 0, w: 100, h: 60 },
  B: { id: 'B', kind: 'rect', x: 300, y: 0, w: 100, h: 60 },
  C: { id: 'C', kind: 'rect', x: 300, y: 200, w: 100, h: 60 },
  N: { id: 'N', kind: 'rect', x: 110, y: 0, w: 100, h: 60 },
  E: { id: 'E', kind: 'ellipse', x: 300, y: 200, w: 140, h: 90 },
  D: { id: 'D', kind: 'diamond', x: 300, y: 200, w: 140, h: 100 },
};
const none = (): Shape[] => [];
const get = (id: string): Shape | undefined => (Object.hasOwn(shapes, id) ? shapes[id] : undefined);
const edge = (e: Partial<Edge> & { from: End; to: End }): Edge => ({ id: 'e', kind: 'edge', ...e });
const route = (e: Partial<Edge> & { from: End; to: End }): Routed => routeEdge(edge(e), get);

/** Every segment of a polyline runs along one axis. */
const orthogonal = (flat: Pt[]): boolean => flat.every((p, i) => i === 0 || p.x === flat[i - 1].x || p.y === flat[i - 1].y);

/** Every number anywhere in a route is finite, and the path data says so too. */
function finite(r: Routed): boolean {
  let good = !/NaN|Infinity|undefined/.test(r.d);
  const walk = (v: unknown): void => {
    if (typeof v === 'number') { if (!Number.isFinite(v)) good = false; }
    else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
  };
  walk(r);
  return good;
}

H('ends: where each kind of end sits');
{
  const far: Pt = { x: 1000, y: 30 };
  ok(J(endAnchor({ x: 12.345, y: -7 }, undefined, far)) === J({ pt: { x: 12.35, y: -7 }, side: null }),
     'a free end is its own point, rounded to 2 decimals, with no side');
  ok(J(endAnchor({ el: 'gone', x: 40, y: 50 }, undefined, far)) === J({ pt: { x: 40, y: 50 }, side: null }),
     'an end glued to a shape that no longer exists falls back to its stored point');
  ok(J(endAnchor({ el: 'A' }, shapes.A, far)) === J({ pt: { x: 100, y: 30 }, side: 'right' }),
     'an auto end on a box rides the border toward the other end');
  ok(J(endAnchor({ el: 'A' }, shapes.A, { x: 50, y: -500 })) === J({ pt: { x: 50, y: 0 }, side: 'top' }), 'and leaves by the top when the other end is above');
  ok(endAnchor({ el: 'A' }, shapes.A, { x: 50, y: 500 }).side === 'bottom' && endAnchor({ el: 'A' }, shapes.A, { x: -500, y: 30 }).side === 'left',
     'and by the bottom and the left likewise');
  ok(J(endAnchor({ el: 'A' }, shapes.A, { x: 50, y: 30 })) === J({ pt: { x: 100, y: 30 }, side: 'right' }),
     'an auto end facing its own centre leaves by the right instead of sitting on the centre');
  ok(endAnchor({ el: 'A' }, shapes.A, { x: 100, y: 0 }).side === 'top' && endAnchor({ el: 'A' }, shapes.A, { x: 100, y: 60 }).side === 'right',
     'a ray along a diagonal breaks the tie in top, right, bottom, left order');

  for (const s of ['top', 'right', 'bottom', 'left'] as const) {
    const want = { top: { x: 50, y: 0 }, right: { x: 100, y: 30 }, bottom: { x: 50, y: 60 }, left: { x: 0, y: 30 } }[s];
    ok(J(endAnchor({ el: 'A', side: s }, shapes.A, far)) === J({ pt: want, side: s }), `side '${s}' pins the middle of that side`);
  }

  ok(J(endAnchor({ el: 'A', at: [0.25, 1] }, shapes.A, far)) === J({ pt: { x: 25, y: 60 }, side: 'bottom' }), 'at [0.25, 1] is a quarter along the bottom');
  ok(J(endAnchor({ el: 'A', at: [0.9, 0.5] }, shapes.A, far)) === J({ pt: { x: 90, y: 30 }, side: 'right' }), 'an inner at point takes the nearest side');
  ok(endAnchor({ el: 'A', at: [0, 0] }, shapes.A, far).side === 'top' && endAnchor({ el: 'A', at: [1, 1] }, shapes.A, far).side === 'right',
     'a corner at point breaks the tie in top, right, bottom, left order');
  ok(J(endAnchor({ el: 'A', at: [7, -3] }, shapes.A, far).pt) === J({ x: 100, y: 0 }), 'an at fraction outside 0…1 is clamped onto the box');
  ok(J(endAnchor({ el: 'A', at: [0.25, 1], side: 'top' }, shapes.A, far).pt) === J({ x: 25, y: 60 }), 'at wins when an end carries both at and side');
}

H('ends: an auto end rides the OUTLINE, not the bounding box');
{
  const E = shapes.E, D = shapes.D;
  const cE = { x: E.x + E.w / 2, y: E.y + E.h / 2 };
  const cD = { x: D.x + D.w / 2, y: D.y + D.h / 2 };
  let onEllipse = true, offBox = true, onDiamond = true, n = 0;
  const rnd = mulberry32(7);
  for (let i = 0; i < 200; i++) {
    const t: Pt = { x: cE.x + (rnd() - 0.5) * 2000, y: cE.y + (rnd() - 0.5) * 2000 };
    const p = endAnchor({ el: 'E' }, E, t).pt;
    const k = ((p.x - cE.x) / (E.w / 2)) ** 2 + ((p.y - cE.y) / (E.h / 2)) ** 2;
    if (Math.abs(k - 1) > 0.002) onEllipse = false;
    // Away from the four axis points, a point of the ellipse is strictly inside the box.
    const dx = Math.abs(t.x - cE.x), dy = Math.abs(t.y - cE.y);
    if (dx > 50 && dy > 50) {
      n++;
      if (!(p.x > E.x && p.x < E.x + E.w && p.y > E.y && p.y < E.y + E.h)) offBox = false;
    }
    const q = endAnchor({ el: 'D' }, D, { x: cD.x + (t.x - cE.x), y: cD.y + (t.y - cE.y) }).pt;
    if (Math.abs(Math.abs(q.x - cD.x) / (D.w / 2) + Math.abs(q.y - cD.y) / (D.h / 2) - 1) > 0.002) onDiamond = false;
  }
  ok(onEllipse, '200 auto ends on an ellipse all satisfy the ellipse equation');
  ok(offBox && n > 50, `and the ${n} diagonal ones are strictly inside the bounding box`);
  ok(onDiamond, '200 auto ends on a diamond all lie on the rhombus');
  ok(J(endAnchor({ el: 'E' }, E, { x: 5000, y: cE.y })) === J({ pt: { x: 440, y: 245 }, side: 'right' }), 'an ellipse end straight to the right is the right-hand vertex');
  ok(J(endAnchor({ el: 'D' }, D, { x: cD.x, y: -5000 })) === J({ pt: { x: 370, y: 200 }, side: 'top' }), 'a diamond end straight up is the top vertex');
  const r = route({ route: 'straight', from: { el: 'A' }, to: { el: 'E' } });
  const k = ((r.b.x - cE.x) / 70) ** 2 + ((r.b.y - cE.y) / 45) ** 2;
  ok(Math.abs(k - 1) < 0.002 && r.b.y > E.y + 1, 'a routed edge into an ellipse ends on the ellipse, below the top of its box');
}

H('what an auto end faces');
{
  const both = route({ route: 'straight', from: { el: 'A' }, to: { el: 'C' } });
  ok(J(both.a) === J({ x: 95, y: 60 }) && J(both.b) === J({ x: 305, y: 200 }), 'two auto ends each face the other shape\'s CENTRE');
  const pinned = route({ route: 'straight', from: { el: 'A' }, to: { el: 'C', side: 'left' } });
  ok(J(pinned.b) === J({ x: 300, y: 230 }) && J(pinned.a) === J({ x: 87.5, y: 60 }), 'an auto end faces a pinned end\'s POINT, not its shape\'s centre');
  const free = route({ route: 'straight', from: { el: 'A' }, to: { x: 50, y: 500 } });
  ok(J(free.a) === J({ x: 50, y: 60 }), 'an auto end faces a free end\'s point');
  const gone = route({ route: 'straight', from: { el: 'A' }, to: { el: 'gone', x: 50, y: -500 } });
  ok(J(gone.a) === J({ x: 50, y: 0 }) && J(gone.b) === J({ x: 50, y: -500 }), 'a missing shape is a free end: its stored point is used and faced');
  const wp = route({ route: 'straight', from: { el: 'A' }, to: { el: 'C' }, pts: [50, -300, 350, 900] });
  ok(J(wp.a) === J({ x: 50, y: 0 }) && J(wp.b) === J({ x: 350, y: 260 }), 'with waypoints, from faces the first and to faces the last');
}

H('straight');
{
  const r = route({ route: 'straight', from: { x: 0, y: 0 }, to: { x: 30, y: 40 } });
  ok(r.d === 'M 0 0 L 30 40' && J(r.flat) === J([{ x: 0, y: 0 }, { x: 30, y: 40 }]), 'no waypoints: one segment');
  ok(J(r.da) === J({ x: 0.6, y: 0.8 }) && J(r.db) === J({ x: 0.6, y: 0.8 }), 'da and db are the unit direction of travel');
  ok(J(r.label) === J({ x: 15, y: 20 }) && J(r.box) === J({ x: 0, y: 0, w: 30, h: 40 }), 'label at the midpoint, box around the route');
  const w = route({ route: 'straight', from: { el: 'A' }, to: { el: 'C' }, pts: [200, 150] });
  ok(w.d === 'M 87.5 60 L 200 150 L 300 203.33', `with a waypoint: through it (${w.d})`);
  const dup = route({ route: 'straight', from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, pts: [0, 0, 5, 5, 5, 5] });
  ok(dup.d === 'M 0 0 L 5 5 L 10 0', 'repeated points are dropped');
  ok(route({ route: 'straight', from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, labelAt: 0.25 }).label.x === 25, 'labelAt moves the label along the route');
}

H('elbow (the default): fewest bends, pinned');
{
  const d = (e: Partial<Edge> & { from: End; to: End }) => route(e).d;
  ok(route({ from: { el: 'A' }, to: { el: 'B' } }).d === route({ route: 'elbow', from: { el: 'A' }, to: { el: 'B' } }).d, 'an absent route is elbow');
  ok(d({ from: { el: 'A' }, to: { el: 'B' } }) === 'M 100 30 L 300 30', '0 bends: aligned and facing');
  ok(d({ from: { el: 'A', side: 'right' }, to: { el: 'N', side: 'left' } }) === 'M 100 30 L 110 30', '0 bends across a gap narrower than two stubs');
  ok(d({ from: { el: 'A', side: 'right' }, to: { el: 'C', side: 'top' } }) === 'M 100 30 L 350 30 L 350 200', '1 bend: an L');
  ok(d({ from: { el: 'A', side: 'right' }, to: { el: 'C', side: 'left' } }) === 'M 100 30 L 200 30 L 200 230 L 300 230', '2 bends: a Z through the midpoint between the stubs');
  ok(d({ from: { el: 'A' }, to: { el: 'C' } }) === 'M 95 60 L 95 130 L 305 130 L 305 200', '2 bends: two auto ends, a Z through the middle');
  ok(d({ from: { el: 'A', side: 'right' }, to: { el: 'C', side: 'right' } }) === 'M 100 30 L 420 30 L 420 230 L 400 230', '2 bends: a U when both leave the same way');
  ok(d({ from: { el: 'A', side: 'top' }, to: { el: 'B', side: 'top' } }) === 'M 50 0 L 50 -20 L 350 -20 L 350 0', '2 bends: a U over the top');
  ok(d({ from: { el: 'A', side: 'left' }, to: { el: 'B', side: 'right' } }) === 'M 0 30 L -20 30 L -20 -20 L 420 -20 L 420 30 L 400 30',
     '4 bends: ends facing away go around, clearing both boxes by STUB');
  ok(d({ from: { x: 0, y: 0 }, to: { x: 100, y: 50 } }) === 'M 0 0 L 100 0 L 100 50', 'two free ends: an L, leaving along the longer axis');
  ok(d({ from: { x: 0, y: 0 }, to: { x: 50, y: 100 } }) === 'M 0 0 L 0 100 L 50 100', 'and vertical first when the other end is mostly below');
  ok(d({ from: { x: -100, y: 200 }, to: { el: 'A', side: 'bottom' } }) === 'M -100 200 L 50 200 L 50 60', 'a free end has no stub');
  ok(d({ from: { el: 'A', side: 'right' }, to: { x: 110, y: 100 } }) === 'M 100 30 L 110 30 L 110 100', 'a stub stops level with a free point just in front of it');
  ok(d({ from: { el: 'A', at: [0.25, 1] }, to: { el: 'C', at: [0, 0.2] } }) === 'M 25 60 L 25 212 L 300 212', 'at ends leave by their nearest side');
  ok(d({ from: { el: 'A', side: 'left' }, to: { x: 300, y: 30 } }) === 'M 0 30 L -20 30 L -20 -20 L 300 -20 L 300 30', 'an end leaving away from a free point goes around its OWN box, never back through it');
  ok(d({ from: { x: -200, y: 30 }, to: { el: 'A', side: 'right' } }) === 'M -200 30 L -200 -20 L 120 -20 L 120 30 L 100 30', 'and a route into the far side of a box goes around that box');
  ok(d({ from: { el: 'A', side: 'top' }, to: { x: 80, y: 200 } }) === 'M 50 0 L 50 -20 L 120 -20 L 120 200 L 80 200', 'the shorter L would cut down through the start\'s box, so the route takes the outside channel');
  ok(d({ from: { x: 80, y: 200 }, to: { el: 'A', side: 'top' } }) === 'M 80 200 L 120 200 L 120 -20 L 50 -20 L 50 0', 'and the same for the box at the far end');
  ok(STUB === 20, 'STUB is 20');

  const around = route({ from: { el: 'A', side: 'left' }, to: { el: 'B', side: 'right' } });
  const inside = (p: Pt, s: Shape) => p.x > s.x && p.x < s.x + s.w && p.y > s.y && p.y < s.y + s.h;
  let clear = true;
  for (let t = 0; t <= 1; t += 0.001) { const p = pointAlong(around.flat, t); if (inside(p, shapes.A) || inside(p, shapes.B)) clear = false; }
  ok(clear && around.flat.length === 6, 'the way around never passes through either box');
  ok(J(around.da) === J({ x: -1, y: 0 }) && J(around.db) === J({ x: -1, y: 0 }), 'da leaves a along its normal; db is the travel into b');

  const w = route({ from: { el: 'A' }, to: { el: 'C' }, pts: [200, 150, 250, 400] });
  ok(w.d === 'M 87.5 60 L 200 60 L 200 150 L 250 150 L 250 400 L 332.35 400 L 332.35 260', `waypoints: horizontal first between each pair (${w.d})`);
  ok(orthogonal(w.flat), 'and still orthogonal');
  ok(route({ from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, pts: [40, 0, 40, 0, 70, 0] }).d === 'M 0 0 L 100 0', 'collinear and repeated waypoints are removed');
  ok(route({ from: { x: 0, y: 0 }, to: { x: 50, y: 0 }, pts: [100, 0] }).d === 'M 0 0 L 100 0 L 50 0', 'a waypoint the route doubles back from is kept: somebody put it there');
}

H('curve');
{
  const r = route({ route: 'curve', from: { el: 'A', side: 'right' }, to: { el: 'C', side: 'left' } });
  ok(r.d === 'M 100 30 C 241.42 30 158.58 230 300 230', `glued ends leave along their normals, handle = half the distance (${r.d})`);
  ok(r.flat.length === 17 && J(r.flat[0]) === J(r.a) && J(r.flat[16]) === J(r.b), 'flat is the cubic at 16 steps, ending exactly on b');
  ok(J(r.da) === J({ x: 1, y: 0 }) && J(r.db) === J({ x: 1, y: 0 }), 'da and db follow the handles');
  ok(route({ route: 'curve', from: { x: 0, y: 0 }, to: { x: 100, y: 0 } }).d === 'M 0 0 C 50 0 50 0 100 0', 'free ends head straight for each other');
  ok(route({ route: 'curve', from: { x: 0, y: 0 }, to: { x: 10, y: 0 } }).d === 'M 0 0 C 30 0 -20 0 10 0', 'the handle is never shorter than 30');
  ok(route({ route: 'curve', from: { x: 0, y: 0 }, to: { x: 1000, y: 0 } }).d === 'M 0 0 C 200 0 800 0 1000 0', 'nor longer than 200');
  const w = route({ route: 'curve', from: { el: 'A' }, to: { el: 'C' }, pts: [200, 150] });
  ok(w.d === 'M 87.5 60 C 106.25 75 164.58 126.11 200 150 C 235.42 173.89 283.33 194.44 300 203.33', `waypoints: a smooth curve through them (${w.d})`);
  ok(w.flat.length === 33 && J(w.flat[16]) === J({ x: 200, y: 150 }), 'flat passes exactly through the waypoint');
  ok(distToRoute(w, { x: 200, y: 150 }) === 0 && distToRoute(w, { x: 0, y: 500 }) > 100, 'distToRoute reads the flattening');
}

H('the self-edge and coincident ends');
{
  const s = route({ from: { el: 'A' }, to: { el: 'A' } });
  ok(s.d === 'M 100 30 L 120 30 L 120 80 L 50 80 L 50 60', `a self-edge loops out of the right and back into the bottom (${s.d})`);
  ok(J(s.da) === J({ x: 1, y: 0 }) && J(s.db) === J({ x: 0, y: -1 }) && orthogonal(s.flat), 'leaving right, arriving upward');
  ok(route({ route: 'straight', from: { el: 'A' }, to: { el: 'A' } }).d === s.d, 'a straight self-edge takes the same loop (a chord through its own shape would be hidden)');
  const c = route({ route: 'curve', from: { el: 'A' }, to: { el: 'A' } });
  ok(c.d === 'M 100 30 C 130 30 50 90 50 60' && finite(c), `a curved self-edge is one cubic loop (${c.d})`);
  ok(route({ from: { el: 'A', side: 'bottom' }, to: { el: 'A' } }).b.x === 100, 'when from already holds the bottom, to takes the right');
  ok(finite(route({ from: { el: 'A', side: 'top' }, to: { el: 'A', side: 'top' } })), 'both ends pinned to one side of one shape still routes');

  for (const kind of ['straight', 'elbow', 'curve'] as const) {
    const z = route({ route: kind, from: { x: 5, y: 5 }, to: { x: 5, y: 5 } });
    ok(finite(z) && J(z.a) === J(z.b) && J(z.da) === J({ x: 1, y: 0 }) && J(z.db) === J({ x: 1, y: 0 }) && J(z.box) === J({ x: 5, y: 5, w: 0, h: 0 }) && z.flat.length === 2,
       `coincident ends, ${kind}: a zero-length route with da = db = (1, 0) (${z.d})`);
  }
  const zs: Shape = { id: 'Z', kind: 'ellipse', x: 10, y: 10, w: 0, h: 0 };
  ok(finite(routeEdge(edge({ from: { el: 'Z' }, to: { x: 90, y: 90 } }), () => zs)), 'a zero-size shape routes');
  const bad = { id: 'Q', kind: 'diamond', x: NaN, y: Infinity, w: -5, h: NaN } as Shape;
  ok(finite(routeEdge(edge({ route: 'curve', from: { el: 'Q' }, to: { el: 'Q', at: [NaN, 2] }, pts: [NaN, 1, 5] }), () => bad)), 'NaN and Infinity in a shape, an end and the waypoints still route');
  ok(finite(routeEdge({ id: 'e', kind: 'edge' } as unknown as Edge, get)), 'an edge with no ends at all still routes');
}

H('pointAlong and distToRoute');
{
  const flat = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
  ok(J(pointAlong(flat, 0)) === J(flat[0]) && J(pointAlong(flat, 1)) === J(flat[2]), 't = 0 and t = 1 are the ends');
  ok(J(pointAlong(flat, 0.5)) === J({ x: 100, y: 0 }) && J(pointAlong(flat, 0.75)) === J({ x: 100, y: 50 }), 't is measured by arc length');
  ok(J(pointAlong(flat, -3)) === J(flat[0]) && J(pointAlong(flat, 9)) === J(flat[2]) && J(pointAlong(flat, NaN)) === J(flat[0]), 't outside 0…1 is clamped');
  ok(J(pointAlong([], 0.5)) === J({ x: 0, y: 0 }) && J(pointAlong([{ x: 3, y: 4 }], 0.5)) === J({ x: 3, y: 4 }), 'an empty or one-point polyline has an answer');
  const r = route({ route: 'straight', from: { x: 0, y: 0 }, to: { x: 100, y: 0 } });
  ok(distToRoute(r, { x: 50, y: 7 }) === 7 && distToRoute(r, { x: -3, y: 4 }) === 5 && distToRoute(r, { x: 100, y: 0 }) === 0, 'distance to the nearest point of the route, ends included');
}

H('moving a shape moves its glued end; the router number does not change the rules');
{
  const before = route({ from: { el: 'A', side: 'right' }, to: { el: 'C', side: 'left' } });
  const kept = { ...shapes.C };
  shapes.C = { ...kept, x: kept.x + 40, y: kept.y - 25 };
  const after = route({ from: { el: 'A', side: 'right' }, to: { el: 'C', side: 'left' } });
  ok(J(after.b) === J({ x: before.b.x + 40, y: before.b.y - 25 }), 'the glued end follows the shape');
  ok(J(after.a) === J(before.a) && after.d !== before.d, 'the other end stays and the path is redrawn');
  const autoBefore = route({ route: 'straight', from: { el: 'A' }, to: { x: 500, y: 30 } }).a;
  shapes.A = { ...shapes.A, y: 400 };
  const autoAfter = route({ route: 'straight', from: { el: 'A' }, to: { x: 500, y: 30 } }).a;
  ok(J(autoBefore) === J({ x: 100, y: 30 }) && autoAfter.y >= 400 && J(autoAfter) !== J(autoBefore), 'an auto end re-rides the outline of the moved shape');
  shapes.A = { ...shapes.A, y: 0 };
  shapes.C = kept;
  const rot = route({ from: { el: 'A', side: 'right' }, to: { el: 'C', side: 'left' } });
  shapes.A = { ...shapes.A, rot: 45 };
  ok(J(route({ from: { el: 'A', side: 'right' }, to: { el: 'C', side: 'left' } })) === J(rot), 'router 1 ignores rotation: ends attach to the unrotated box');
  delete shapes.A.rot;

  let sameRules = true;
  for (const kind of ['straight', 'elbow', 'curve'] as const) {
    for (const pts of [undefined, [200, 150, 260, 90]]) {
      const e = edge({ route: kind, from: { el: 'A' }, to: { el: 'E' }, pts });
      const one = J(routeEdge(e, get, 1));
      const two = J(routeEdge(e, get, 2, none));
      if (J(routeEdge(e, get, 99, none)) !== two || J(routeEdge(e, get, undefined as unknown as number, none)) !== one || J(routeEdge(e, get, NaN, none)) !== one) sameRules = false;
    }
  }
  ok(sameRules, 'router = NaN and absent draw with rule set 1, and one newer than this build with its newest, for every style');
}

H('fuzz: 4,000 seeded configurations');
{
  const rnd = mulberry32(20261130);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
  const coord = () => (rnd() < 0.03 ? pick([NaN, Infinity, -Infinity, 1e300, 0]) : Math.round((rnd() - 0.5) * 240000) / 100);
  const KINDS = ['rect', 'round', 'ellipse', 'diamond', 'decision', 'onpage', 'frame', 'no-such-kind'];
  const N = 4000;
  const bad = { finite: 0, ortho: 0, ends: 0, unit: 0, label: 0, twice: 0, rounded: 0, router: 0 };
  let first = '';
  const counts: Record<string, number> = { straight: 0, elbow: 0, curve: 0, self: 0, waypoints: 0, missing: 0 };
  for (let i = 0; i < N; i++) {
    const pool: Record<string, Shape> = {};
    const n = 1 + Math.floor(rnd() * 4);
    for (let k = 0; k < n; k++) {
      const size = () => (rnd() < 0.05 ? pick([0, -10, NaN]) : Math.round(rnd() * 40000) / 100 + 1);
      pool[`s${k}`] = { id: `s${k}`, kind: pick(KINDS), x: coord(), y: coord(), w: size(), h: size(), ...(rnd() < 0.2 ? { rot: rnd() * 360 } : {}) };
    }
    const mkEnd = (): End => {
      const r = rnd();
      const el = rnd() < 0.08 ? 'missing' : `s${Math.floor(rnd() * n)}`;
      if (r < 0.2) return { x: coord(), y: coord() };
      if (r < 0.55) return { el, x: coord(), y: coord() };
      if (r < 0.75) return { el, side: pick(['top', 'right', 'bottom', 'left'] as const), x: coord(), y: coord() };
      return { el, at: [rnd() < 0.1 ? pick([NaN, -1, 2]) : rnd(), rnd()], x: coord(), y: coord() };
    };
    const from = mkEnd(), to = mkEnd();
    const nw = rnd() < 0.4 ? 1 + Math.floor(rnd() * 3) : 0;
    const pts: number[] = [];
    for (let k = 0; k < nw * 2; k++) pts.push(coord());
    // Sometimes on purpose: a waypoint on top of an end, and an odd trailing number.
    if (nw && rnd() < 0.2) { pts[0] = from.x ?? 0; pts[1] = from.y ?? 0; }
    if (nw && rnd() < 0.1) pts.push(5);
    const kind = pick(['straight', 'elbow', 'curve', undefined] as const);
    const e: Edge = { id: `e${i}`, kind: 'edge', from, to, ...(kind ? { route: kind } : {}), ...(nw ? { pts } : {}), ...(rnd() < 0.3 ? { labelAt: rnd() < 0.1 ? pick([NaN, -4, 9]) : rnd() } : {}) };
    const lookup = (id: string): Shape | undefined => (Object.hasOwn(pool, id) ? pool[id] : undefined);

    counts[kind ?? 'elbow']++;
    if (from.el && from.el === to.el) counts.self++;
    if (nw) counts.waypoints++;
    if (from.el === 'missing' || to.el === 'missing') counts.missing++;

    const frozen = J(e) + J(pool);
    const r = routeEdge(e, lookup);
    const fail = (k: keyof typeof bad) => { bad[k]++; if (!first) first = `${k}: ${J(e)} ${J(pool)} -> ${J(r)}`; };
    if (!finite(r)) { fail('finite'); continue; }
    if ((kind ?? 'elbow') === 'elbow' && !orthogonal(r.flat)) fail('ortho');
    if (r.flat.length < 2 || J(r.a) !== J(r.flat[0]) || J(r.b) !== J(r.flat[r.flat.length - 1])) fail('ends');
    if (Math.abs(Math.hypot(r.da.x, r.da.y) - 1) > 1e-4 || Math.abs(Math.hypot(r.db.x, r.db.y) - 1) > 1e-4) fail('unit');
    const eps = 1e-6;
    if (r.label.x < r.box.x - eps || r.label.x > r.box.x + r.box.w + eps || r.label.y < r.box.y - eps || r.label.y > r.box.y + r.box.h + eps) fail('label');
    // Rounded to 2 decimals: every point of the route survives a round trip through that rounding.
    if (![r.a, r.b, r.label, ...r.flat].every((p) => Math.round(p.x * 100) / 100 === p.x && Math.round(p.y * 100) / 100 === p.y)) fail('rounded');
    // Twice, the second time from a deep copy, and the inputs were not touched.
    const again = routeEdge(JSON.parse(J(e)) as Edge, lookup);
    const nanSafe = !/null/.test(J(e));   // JSON turns NaN into null, so only compare copies of clean edges
    if (J(routeEdge(e, lookup)) !== J(r) || (nanSafe && J(again) !== J(r)) || J(e) + J(pool) !== frozen) fail('twice');
    if (J(routeEdge(e, lookup, 99, () => Object.values(pool))) !== J(routeEdge(e, lookup, 2, () => Object.values(pool)))) fail('router');
  }
  console.log(`  mix   ${J(counts)}`);
  if (first) console.log(`  first failure  ${first}`);
  ok(bad.finite === 0, `every number finite (${bad.finite} bad)`);
  ok(bad.ortho === 0, `every elbow segment axis-aligned (${bad.ortho} bad)`);
  ok(bad.ends === 0, `a and b are the first and last of flat (${bad.ends} bad)`);
  ok(bad.unit === 0, `da and db are unit length (${bad.unit} bad)`);
  ok(bad.label === 0, `the label is inside the box (${bad.label} bad)`);
  ok(bad.rounded === 0, `every point is rounded to 2 decimals (${bad.rounded} bad)`);
  ok(bad.twice === 0, `routing twice gives identical JSON and leaves the inputs alone (${bad.twice} bad)`);
  ok(bad.router === 0, `router = 99 routes the same as router = 2 (${bad.router} bad)`);
  ok(counts.self > 100 && counts.waypoints > 1000 && counts.missing > 100 && counts.curve > 500 && counts.straight > 500,
     'the fuzz reached self-edges, waypoints, missing shapes and every style');
}

H('kinds: the first ones are met as they always were');
{
  // Every one of them, at two sizes, with each kind of end and style. The hash
  // was made with the code from BEFORE any kind had a hull: if it changes, the
  // connectors of drawings that exist have moved.
  const FIRST = ['rect', 'round', 'ellipse', 'diamond', 'triangle', 'hexagon', 'parallelogram', 'cylinder', 'process', 'decision', 'terminator',
    'data', 'document', 'predefined', 'manual', 'delay', 'database', 'onpage', 'sticky', 'text', 'frame'];
  const hash = createHash('sha256');
  for (const kind of FIRST) for (const [w, h] of [[150, 90], [37, 211]]) for (const rot of [undefined, 33]) {
    const s: Shape = { id: 's', kind, x: -40, y: 70, w, h, ...(rot ? { rot } : {}) };
    for (const from of [{ el: 's' }, { el: 's', side: 'left' as Side }, { el: 's', at: [0.2, 0.9] as [number, number] }]) {
      for (const r of ['straight', 'elbow', 'curve'] as const) for (const [x, y] of [[400, 90], [-300, -211], [35, 640], [-41, 71]]) {
        hash.update(J(routeEdge(edge({ from, to: { x, y }, route: r }), (id) => (id === 's' ? s : undefined), 1)));
      }
    }
  }
  const got = hash.digest('hex').slice(0, 16);
  ok(got === '0d677a35999444d1', `the routes of the first 21 kinds are unchanged (${got})`);
  ok(FIRST.every((k) => Object.hasOwn(KINDS, k) && !KINDS[k].hull), 'and none of them has a hull');
}

H('kinds: an end sits on the outline that is drawn');
{
  // The outline is read back from the path DATA, not from the hull, and cut
  // far finer, so the two can disagree.
  const drawn = (kind: string, w: number, h: number): Pt[] => {
    const first = /^[^Z]*Z/.exec(KINDS[kind].path(w, h))![0];
    const out: Pt[] = [];
    for (const m of first.matchAll(/([MLC])([^MLCZ]*)/g)) {
      const v = m[2].trim().split(/[ ,]+/).map(Number);
      const a = out[out.length - 1];
      if (m[1] !== 'C') { out.push({ x: v[0], y: v[1] }); continue; }
      for (let i = 1; i <= 200; i++) {
        const t = i / 200, u = 1 - t;
        out.push({ x: u * u * u * a.x + 3 * u * u * t * v[0] + 3 * u * t * t * v[2] + t * t * t * v[4], y: u * u * u * a.y + 3 * u * u * t * v[1] + 3 * u * t * t * v[3] + t * t * t * v[5] });
      }
    }
    return [...out, out[0]];
  };
  const off = (poly: Pt[], q: Pt): number => {
    let best = Infinity;
    for (let i = 1; i < poly.length; i++) {
      const a = poly[i - 1], b = poly[i], dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
      const k = len ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / len)) : 0;
      best = Math.min(best, Math.hypot(a.x + dx * k - q.x, a.y + dy * k - q.y));
    }
    return best;
  };
  const hulled = Object.keys(KINDS).filter((k) => KINDS[k].hull && k !== 'actor');
  let worst = 0, where = '', ends = 0;
  for (const kind of hulled) for (const [w, h] of [[KINDS[kind].w, KINDS[kind].h], [300, 80], [60, 220]]) {
    const s: Shape = { id: 's', kind, x: 500, y: -200, w, h };
    const poly = drawn(kind, w, h);
    const check = (end: End, to: Pt, what: string): void => {
      const q = endAnchor(end, s, to).pt;
      const d = off(poly, { x: q.x - s.x, y: q.y - s.y });
      ends++;
      if (d > worst) { worst = d; where = `${kind} ${w}x${h} ${what}`; }
    };
    for (const side of ['top', 'right', 'bottom', 'left'] as const) check({ el: 's', side }, { x: 0, y: 0 }, side);
    for (let i = 0; i < 40; i++) check({ el: 's' }, { x: s.x + w / 2 + (i < 20 ? 1000 : -1000), y: s.y + h / 2 + ((i % 20) - 9.5) * 230 }, `way ${i}`);
  }
  ok(hulled.length === 15 && ends > 1500 && worst < 0.75, `${ends} ends on ${hulled.length} kinds are within 0.75 px of the drawn line (worst ${worst.toFixed(2)}, ${where})`);
  const actor: Shape = { id: 's', kind: 'actor', x: 0, y: 0, w: 90, h: 140 };
  ok(J((['left', 'right'] as const).map((side) => endAnchor({ el: 's', side }, actor, { x: 0, y: 0 }).pt)) === J([{ x: 0, y: 70 }, { x: 90, y: 70 }]) && /L0 70/.test(KINDS.actor.path(90, 140)) && /L90 70/.test(KINDS.actor.path(90, 140)),
     'an actor is met at its hands');
  let odd = 0;
  for (const kind of Object.keys(KINDS)) for (const [w, h] of [[0, 0], [0, 50], [1, 1], [1e7, 1e7]]) for (const end of [{ el: 's' }, { el: 's', side: 'top' as Side }]) {
    const q = endAnchor(end, { id: 's', kind, x: 0, y: 0, w, h }, { x: 5, y: 9 }).pt;
    if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) odd++;
  }
  ok(odd === 0, `every kind gives a finite end at any size (${odd} bad)`);
}

/** The answers of rule set 2 that do not say what they depend on. */
const bare = (q: Routed): Routed => { const { reach: _, ...rest } = q; return rest; };
const spanBox = (f: Pt[]) => ({ x0: Math.min(...f.map((q) => q.x)), y0: Math.min(...f.map((q) => q.y)), x1: Math.max(...f.map((q) => q.x)), y1: Math.max(...f.map((q) => q.y)) });

H('rule set 2: golden routes');
{
  const FILE = new URL('./lib/draw-golden-routes.json', import.meta.url);
  const made: Record<string, unknown> = {};
  for (const g of GOLDEN) {
    const route2 = routerFor(g.shapes as Item[], 2);
    for (const e of (g.shapes as Item[]).filter(isEdge)) { const q = route2(e); made[`${g.name} / ${e.id}`] = { d: q.d, flat: q.flat, da: q.da, db: q.db, label: q.label }; }
  }
  if (process.argv.includes('--write-golden')) writeFileSync(FILE, `{\n${Object.entries(made).map(([k, v]) => `${J(k)}: ${J(v)}`).join(',\n')}\n}\n`);
  const kept = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {};
  const moved = [...new Set([...Object.keys(made), ...Object.keys(kept)])].filter((k) => J(made[k]) !== J(kept[k]));
  ok(Object.keys(kept).length >= 35 && moved.length === 0, `${Object.keys(kept).length} connectors in ${GOLDEN.length} drawings have exactly the points they had (moved: ${moved.slice(0, 5).join('; ')})`);
}

{
  // the names of the fallback drawings are claims, so they are checked
  const at = (name: string): { e: Edge; list: Shape[]; q: Routed } => {
    const items = GOLDEN.find((g) => g.name === name)!.shapes as Item[];
    const e = items.find(isEdge)!;
    return { e, list: items.filter(isShape), q: routerFor(items, 2)(e) };
  };
  for (const name of ['fallback: no way round', 'fallback: too many shapes', 'fallback: out of steps']) {
    const { e, list, q } = at(name);
    ok(J(bare(q)) === J(routeEdge(e, (id) => list.find((v) => v.id === id), 1, none)), `${name}: it is rule set 1's line`);
  }
  const { q } = at('fallback for one stretch only');
  ok(q.flat.some((v) => v.x === 250 && v.y === 200) && q.flat.every((v) => v.y > -700 && v.y < 900) && q.flat.some((v, i) => i > 0 && v.y === q.flat[i - 1].y && q.flat[i - 1].x < 300 && v.x > 380),
     'fallback for one stretch only: that stretch goes straight through, and the waypoint is kept');
  {
    // the same drawing with only the limit moved: it is the count that decides
    const { e, list, q: kept } = at('fallback: out of steps');
    const withSteps = (left: number) => { const work = { left, reach: { x0: 0, y0: 0, x1: 0, y1: 0 } }; const r = routeEdge2(e, (id) => list.find((v) => v.id === id), () => list, work); return { d: r.d, used: left - work.left }; };
    const all = withSteps(1e6);
    ok(all.used > MAX_STEPS && all.d !== kept.d && withSteps(all.used).d === all.d && withSteps(all.used - 1).d === kept.d && withSteps(MAX_STEPS).d === kept.d,
       `a way that takes ${all.used} steps is found with ${all.used} and not with ${all.used - 1}`);
  }
  const tall = (h: number): boolean => {
    const list: Shape[] = [{ id: 'a', kind: 'rect', x: 0, y: 0, w: 120, h: 80 }, { id: 'b', kind: 'rect', x: 600, y: 0, w: 120, h: 80 }, { id: 'w', kind: 'rect', x: 300, y: 40 - h, w: 80, h: h * 2 }];
    return routerFor(list, 2)(edge({ from: { el: 'a' }, to: { el: 'b' } })).flat.length > 2;
  };
  ok(tall(FAR - MARGIN) && !tall(FAR - MARGIN + 1), `a way round ${FAR} px out is taken, and one 1 px further is not`);
}

H('rule set 2: what it keeps, and what it does not cross');
{
  const rand = mulberry32(20261201);
  const num = (lo: number, hi: number) => Math.round((lo + rand() * (hi - lo)) * 100) / 100;
  const some = (n: number, turned: boolean): Shape[] => Array.from({ length: n }, (_, i) => ({
    id: `s${i}`, kind: ['rect', 'ellipse', 'diamond', 'cloud', 'star'][i % 5], x: num(0, 1100), y: num(0, 700), w: num(30, 130), h: num(30, 110),
    ...(turned && rand() < 0.5 ? { rot: num(-400, 400) } : {}),
  }));
  let kept = 0, plain = 0, order = 0, orderOf = 0, cut = 0, searched = 0, odd = 0, wayMissed = 0, ways = 0, offBy = 0, reach = 0, reachOf = 0, firstOrder = '';
  for (let t = 0; t < 400; t++) {
    const items: Item[] = some(2 + Math.floor(rand() * 18), t % 2 === 1);
    const e: Edge = edge({ from: { el: 's0' }, to: { el: 's1' }, ...(t % 3 === 0 ? { pts: [num(0, 1100), num(0, 700)] } : {}), ...(t % 5 === 0 ? { from: { el: 's0', side: (['top', 'right', 'bottom', 'left'] as const)[t % 4] } } : {}) });
    const list = items.filter(isShape);
    const q = routerFor(list, 2)(e);
    if (!finite(q) || !orthogonal(q.flat) || q.flat.some((v) => Math.abs(v.x * 100 - Math.round(v.x * 100)) > 1e-6)) odd++;
    if (e.pts) { ways++; if (distToRoute(q, { x: e.pts[0], y: e.pts[1] }) > 0.001) wayMissed++; }

    // with nothing else about and nothing turned, it is rule set 1's answer
    const two = list.slice(0, 2).map((v) => { const { rot: _, ...up } = v; return up as Shape; });
    const apart = two[0].x + two[0].w + 60 < two[1].x || two[1].x + two[1].w + 60 < two[0].x;
    if (apart && !e.pts) { plain++; if (J(bare(routerFor(two, 2)(e))) === J(routeEdge(e, (id) => two.find((v) => v.id === id), 1, none))) kept++; }

    // the same shapes in other orders, with and without the index
    for (let k = 0; k < 2; k++) {
      const mixed = [...list];
      for (let i = mixed.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [mixed[i], mixed[j]] = [mixed[j], mixed[i]]; }
      orderOf++;
      const other = k ? routeEdge(e, (id) => mixed.find((v) => v.id === id), 2, () => [...mixed, ...mixed]) : routerFor(mixed, 2)(e);
      if (J(other) !== J(q)) { order++; firstOrder ||= `case ${t}`; }
    }

    // a shape that moves outside `reach` cannot change the answer
    const b = q.reach!;
    const out: Shape = { id: 'late', kind: 'rect', x: b.x + b.w + 1, y: b.y - 40, w: 90, h: b.h + 80 };
    reachOf++;
    if (J(routerFor([...list, out], 2)(e)) !== J(q)) reach++;

    // where a line had to be looked for and was found, it crosses nothing
    if (!e.pts && J(q.flat) !== J(routeEdge(e, (id) => list.find((v) => v.id === id), 2, none).flat)) {
      searched++;
      const inner = q.flat;
      for (const v of list.slice(2)) {
        const w = boundsOf(v);
        const inside = (z: Pt) => z.x > w.x && z.x < w.x + w.w && z.y > w.y && z.y < w.y + w.h;
        // a line may only run through what one of its two shapes' edges is in
        if (inside(inner[0]) || inside(inner[inner.length - 1]) || list.slice(0, 2).some((v2) => { const m = boundsOf(v2); return m.x < w.x + w.w && w.x < m.x + m.w && m.y < w.y + w.h && w.y < m.y + m.h; })) continue;
        for (let i = 1; i < inner.length; i++) {
          const a = inner[i - 1], z = inner[i];
          if (Math.max(a.x, z.x) > w.x + 0.02 && Math.min(a.x, z.x) < w.x + w.w - 0.02 && Math.max(a.y, z.y) > w.y + 0.02 && Math.min(a.y, z.y) < w.y + w.h - 0.02) cut++;
        }
      }
    }
    const sp = spanBox(q.flat);
    if (Math.max(sp.x1 - sp.x0, sp.y1 - sp.y0) > 1e5) offBy++;
  }
  ok(odd === 0 && offBy === 0, `400 boards: every line is finite, level or upright, and in hundredths of a px (${odd} odd, ${offBy} far off)`);
  ok(plain > 60 && kept === plain, `with nothing in the way and nothing turned, it is rule set 1's answer byte for byte (${kept} of ${plain})`);
  ok(order === 0 && orderOf === 800, `the order shapes are stored in, a superset or a repeat changes nothing (${order} of ${orderOf}; ${firstOrder})`);
  ok(searched > 60 && cut === 0, `${searched} lines went round something, and none of them runs through a shape (${cut})`);
  ok(ways > 100 && wayMissed === 0, `every waypoint stays on its line (${ways - wayMissed} of ${ways})`);
  ok(reachOf === 400 && reach === 0, `nothing outside the area a line depends on changes it (${reach} of ${reachOf})`);
}

H('rule set 2: limits are counts, and turning needs no sine from the engine');
{
  const ends = (): Shape[] => [{ id: 'a', kind: 'rect', x: 0, y: 0, w: 120, h: 80 }, { id: 'b', kind: 'rect', x: 600, y: 0, w: 120, h: 80 }];
  const wall: Shape = { id: 'x', kind: 'rect', x: 300, y: -60, w: 100, h: 200 };
  const e = edge({ from: { el: 'a' }, to: { el: 'b' } });
  const filler = (n: number): Shape[] => Array.from({ length: n }, (_, i) => ({ id: `f${i}`, kind: 'rect', x: 10 + i * 12, y: 190, w: 8, h: 8 }));
  const at = (n: number): boolean => routerFor([...ends(), wall, ...filler(n)], 2)(e).flat.length > 2;
  const most = MAX_NEAR - 3; // the two ends and the wall count too
  ok(at(most) && !at(most + 1), `${MAX_NEAR} shapes near a stretch are searched and ${MAX_NEAR + 1} are not`);
  const src = ['router.ts', 'router2.ts'].map((f) => readFileSync(new URL(`../draw/src/${f}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')).join('\n');
  const banned = src.match(/Math\.(sin|cos|tan|asin|acos|atan|atan2|hypot|pow|exp|log|random|cbrt|sinh|cosh|tanh)\b|\*\*|Date\b|performance|localeCompare|setTimeout/g) ?? [];
  ok(banned.length === 0 && /Math\.sqrt/.test(src), `neither rule set reads a clock or calls a function engines may round differently (${banned.join(', ')})`);
  let worst = 0;
  for (let d = -720; d <= 720; d += 0.37) { const { s, c } = sinCos(d); worst = Math.max(worst, Math.abs(s - Math.sin((d * Math.PI) / 180)), Math.abs(c - Math.cos((d * Math.PI) / 180))); }
  ok(worst < 1e-10, `its own sine and cosine are right to ${worst.toExponential(1)}`);
  ok(J([0, 90, 180, 270, 360, -90].map((d) => { const { s, c } = sinCos(d); return [s + 0, c + 0]; })) === J([[0, 1], [1, 0], [0, -1], [-1, 0], [0, 1], [-1, 0]]), 'and exact at each quarter turn');
  const bits = createHash('sha256');
  const view = new DataView(new ArrayBuffer(16));
  for (let d = -400; d <= 400; d += 0.13) { const { s, c } = sinCos(d); view.setFloat64(0, s + 0); view.setFloat64(8, c + 0); bits.update(new Uint8Array(view.buffer)); }
  const got = bits.digest('hex').slice(0, 16);
  ok(got === '7e9e7fbf9be3b15d', `to the last bit (${got})`);
  ok(MAX_STEPS === 4000 && MARGIN === 10 && REACH === 160 && FAR === 600 && MAX_NEAR === 40, 'the numbers the rules are made of are the ones that are frozen');
}

console.log(`\n${failures ? 'FAILED' : 'ok'}: ${checks - failures}/${checks} draw router checks passed`);
process.exit(failures ? 1 : 0);
