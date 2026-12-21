// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw keyboard connecting rig.  node scripts/test-draw-keylink.ts
//
// draw/src/keylink.ts decides, from the page alone, which shape the connect
// cursor (Shift+C) offers first, where Tab and each arrow key take it, and
// what `I` and the outline say about a shape's connections. A wrong order
// fails quietly: a screen-reader user is offered the frame round everything
// first, or an arrow jumps to a shape on the far side. So:
//
//   - THE TAB ORDER: not yet joined, then already joined, then frames; within
//     a tier the nearest middle; a tie by id. Never the source, never free text.
//   - THE ARROWS: the nearest middle that way, a step across costing twice a
//     step along; a middle level with the cursor is not "that way"; frames
//     only when nothing else lies that way; a tie by id; null when nothing.
//   - DETERMINISM: the same answer whatever order the page lists its items in
//     (a seeded fuzz shuffles them), with no clock, DOM or randomness inside.
//   - THE WORDS: exact English sentences for ins and outs, labels, free ends,
//     a connector to itself, and a long list cut short.
//
// Each row was seen red with its rule broken in keylink.ts (see the commit
// that added this rig): sorting stepTarget by distance alone, dropping the
// tier, or breaking ties by page order.

import { describeEdge, describeLinks, fromPhrase, joinedTo, linkTargets, linksOf, stepTarget, wayOfKey, type Way } from '../draw/src/keylink.ts';
import type { Edge, Item, Page, Shape } from '../draw/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
const J = (v: unknown) => JSON.stringify(v);

const mulberry32 = (seed: number) => () => {
  let t = (seed += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const box = (id: string, x: number, y: number, extra: Partial<Shape> = {}): Shape => ({ id, kind: 'process', x, y, w: 100, h: 60, ...extra });
const edge = (id: string, from: string, to: string, extra: Partial<Edge> = {}): Edge => ({ id, kind: 'edge', from: { el: from }, to: { el: to }, ...extra });
const page = (shapes: Item[]): Page => ({ id: 'p', name: 'P', shapes });
const ids = (s: Shape[]) => s.map((x) => x.id);

// A in the middle; B right (200), C below (200), D right and below (212), E
// left (300); F a frame round everything; T free text right next to A.
const A = box('a', 0, 0, { text: 'Alpha' });
const B = box('b', 200, 0, { text: 'Beta' });
const C = box('c', 0, 200, { text: 'Gamma' });
const D = box('d', 150, 150, { text: '' });
const E = box('e', -300, 0, { text: 'Eps' });
const F: Shape = { id: 'f', kind: 'frame', x: -400, y: -100, w: 800, h: 500, text: 'All' };
const T: Shape = { id: 't', kind: 'text', x: 110, y: 0, w: 60, h: 30, text: 'note' };

H('the Tab order');
{
  const pg = page([F, A, B, C, D, E, T]);
  ok(J(ids(linkTargets(pg, 'a'))) === J(['b', 'c', 'd', 'e', 'f']), `nearest first (Beta and Gamma tie, by id), the frame last, never the source or free text (${J(ids(linkTargets(pg, 'a')))})`);
  pg.shapes.push(edge('x1', 'd', 'a'));
  ok(J(ids(linkTargets(pg, 'a'))) === J(['b', 'c', 'e', 'd', 'f']), `a shape already joined (either way) goes after those that are not (${J(ids(linkTargets(pg, 'a')))})`);
  ok(J([...joinedTo(pg, 'a')]) === J(['d']) && J([...joinedTo(pg, 'd')]) === J(['a']), `joinedTo reads both directions`);
  const tie = page([A, box('z', 200, 0), box('m', -200, 0), box('q', 0, 200)]);
  ok(J(ids(linkTargets(tie, 'a'))) === J(['m', 'q', 'z']), `equal distances fall to id order (${J(ids(linkTargets(tie, 'a')))})`);
  ok(linkTargets(pg, 'nope').length === 0 && linkTargets(pg, 'x1').length === 0, `no targets from something that is not a shape`);
  // a hair of float noise does not beat the id
  const noisy = page([A, box('y', 200.0000001, 0), box('k', -200, 0)]);
  ok(J(ids(linkTargets(noisy, 'a'))) === J(['k', 'y']), `distances compare at a thousandth of a pixel (${J(ids(linkTargets(noisy, 'a')))})`);
}

H('the arrows');
{
  const cands = linkTargets(page([F, A, B, C, D, E, T]), 'e');
  const from = (s: Shape, w: Way) => stepTarget(cands, s, w)?.id ?? null;
  ok(from(A, 'right') === 'b', `Right from Alpha: Beta, level with it, before D, nearer but far below (${from(A, 'right')})`);
  ok(from(A, 'down') === 'c', `Down from Alpha: Gamma straight below (${from(A, 'down')})`);
  ok(from(B, 'left') === 'a', `Left from Beta: Alpha, the nearer of the two level with it (${from(B, 'left')})`);
  const fromA = linkTargets(page([F, A, B, C, D, E, T]), 'a');
  ok(stepTarget(fromA, A, 'left')?.id === 'e', `Left from Alpha: Eps`);
  ok(stepTarget(fromA, B, 'right') === null, `Right from Beta: nothing, not the frame whose middle is level (null)`);
  ok(stepTarget(fromA, A, 'up')?.id === undefined, `Up from Alpha: nothing above; the frame's middle is below (${stepTarget(fromA, A, 'up')?.id})`);
  const steep = [B, box('x', 80, 120)];
  ok(stepTarget(steep, A, 'right')?.id === 'b', `Right prefers Beta, level, over a shape nearer (144 px) but mostly below (${stepTarget(steep, A, 'right')?.id})`);
  const onlyFrame = [F];
  ok(stepTarget(onlyFrame, box('w', -390, -90, { w: 10, h: 10 }), 'right')?.id === 'f', `a frame is offered when nothing else lies that way`);
  const twins = [box('n', 200, -50), box('g', 200, 50)];
  ok(stepTarget(twins, A, 'right')?.id === 'g' && stepTarget([...twins].reverse(), A, 'right')?.id === 'g', `two equally good shapes that way: the lower id, whatever the order`);
  ok(stepTarget([box('lvl', 0, 300)], A, 'right') === null, `a middle level with the cursor is not "that way"`);
  ok(wayOfKey('ArrowUp') === 'up' && wayOfKey('ArrowLeft') === 'left' && wayOfKey('Tab') === null, `wayOfKey maps the arrow keys only`);
}

H('determinism: the page order never matters (seeded fuzz)');
{
  const rnd = mulberry32(20261221);
  let same = 0, runs = 0;
  for (let k = 0; k < 300; k++) {
    const n = 3 + Math.floor(rnd() * 30);
    const shapes: Item[] = [];
    for (let i = 0; i < n; i++) {
      const kind = rnd() < 0.1 ? 'frame' : rnd() < 0.1 ? 'text' : 'process';
      // a coarse grid, so equal distances (ties) are common
      shapes.push({ id: `s${i}`, kind, x: Math.floor(rnd() * 8) * 50, y: Math.floor(rnd() * 8) * 50, w: 40, h: 40 } as Shape);
    }
    for (let i = 0; i < n / 2; i++) shapes.push(edge(`e${i}`, `s${Math.floor(rnd() * n)}`, `s${Math.floor(rnd() * n)}`));
    const shuffled = [...shapes];
    for (let i = shuffled.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
    const src = shapes.find((s) => s.kind === 'process') as Shape | undefined;
    if (!src) continue;
    runs++;
    const a = linkTargets(page(shapes), src.id), b = linkTargets(page(shuffled), src.id);
    const ways: Way[] = ['left', 'right', 'up', 'down'];
    const sa = ways.map((w) => stepTarget(a, a[0] ?? src, w)?.id ?? null);
    const sb = ways.map((w) => stepTarget([...b].reverse(), b[0] ?? src, w)?.id ?? null);
    if (J(ids(a)) === J(ids(b)) && J(sa) === J(sb)) same++;
  }
  ok(runs > 250 && same === runs, `${same}/${runs} shuffled pages give the same Tab order and the same arrow steps`);
}

H('the words');
{
  const pg = page([
    box('a', 0, 0, { text: 'Charge\n  card' }), box('s', 0, 0, { text: 'Start' }), box('k', 0, 0, { text: 'In stock?' }), box('r', 0, 0, { text: 'Ship' }),
    box('q', 0, 0), box('lone', 0, 0, { text: 'Lone' }),
    edge('1', 'k', 'a', { text: 'yes' }), edge('2', 's', 'a'), edge('3', 'a', 'r'),
    { id: '4', kind: 'edge', from: { x: 5, y: 5 }, to: { el: 'r' } } as Edge,
    edge('5', 'q', 'q'),
  ]);
  const sh = (id: string) => pg.shapes.find((x) => x.id === id) as Shape;
  ok(describeLinks(pg, sh('a')) === 'Charge card: 2 in, from In stock? (yes), Start; 1 out, to Ship', `a shape: its ins with labels, then its outs (${J(describeLinks(pg, sh('a')))})`);
  ok(describeLinks(pg, sh('r')) === 'Ship: 2 in, from Charge card, a free point', `a free end is "a free point" (${J(describeLinks(pg, sh('r')))})`);
  ok(describeLinks(pg, sh('lone')) === 'Lone: no connections', `nothing connected says so (${J(describeLinks(pg, sh('lone')))})`);
  ok(describeLinks(pg, sh('q')) === 'Process: 1 in, from Process; 1 out, to Process', `a connector to itself is in both; an unlabelled shape is named by its kind (${J(describeLinks(pg, sh('q')))})`);
  ok(describeEdge(pg, pg.shapes.find((x) => x.id === '1') as Edge) === 'Connector from In stock? to Charge card, label: yes', `a connector: its ends and its label`);
  ok(describeEdge(pg, pg.shapes.find((x) => x.id === '4') as Edge) === 'Connector from a free point to Ship', `a connector without a label or a glued start`);
  ok(fromPhrase(pg, sh('a')) === 'connected from In stock? (yes), Start' && fromPhrase(pg, sh('lone')) === '', `the outline's phrase (${J(fromPhrase(pg, sh('a')))})`);
  const { ins, outs } = linksOf(pg, 'a');
  ok(J(ins.map((e) => e.id)) === J(['1', '2']) && J(outs.map((e) => e.id)) === J(['3']), `linksOf keeps page order`);
  const hub = page([box('h', 0, 0, { text: 'Hub' }), ...Array.from({ length: 15 }, (_, i) => box(`n${i}`, 0, 0, { text: `N${i}` })), ...Array.from({ length: 15 }, (_, i) => edge(`x${i}`, `n${i}`, 'h'))]);
  const said = describeLinks(hub, hub.shapes[0] as Shape);
  ok(said === `Hub: 15 in, from ${Array.from({ length: 12 }, (_, i) => `N${i}`).join(', ')}, and 3 more`, `a long list stops after twelve names (${J(said)})`);
  ok(describeLinks(page([box('h', 0, 0, { text: '<b>x</b>' })]), box('h', 0, 0, { text: '<b>x</b>' })) === '<b>x</b>: no connections', `a label is kept as plain text (the caller puts it in textContent)`);
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
