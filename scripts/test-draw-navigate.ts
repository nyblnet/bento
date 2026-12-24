// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw: finding your way round a board, the pure half.
//   node scripts/test-draw-navigate.ts
//
// draw/src/navigate.ts decides what Find matches and in what order, where the
// camera goes to show a match, how the minimap maps the page, and which
// colours from a drawing reach the map. Each is wrong QUIETLY when it is
// wrong: a match that is never shown, a jump to the wrong place, a zoom that
// leaves a label unreadable, or a colour from a file painted somewhere it can
// reach the network. So each rule is a row here:
//
//   FOLD     case, accents (NFKD, marks dropped), compatibility forms and runs
//            of white space never stop a match; a query is a plain substring,
//            never a pattern.
//   MATCH    every page, every label (shapes, frames, notes, connectors), in
//            reading order: pages as listed, then 40 px bands, then x. Junk
//            items in a hostile file are skipped, not thrown on. Searching
//            does not change the document.
//   START    the first match is the first on the open page or after it.
//   CAMERA   a match in view does not move it; a small one far out zooms in
//            to 0.8 and no further; a big one zooms out to fit; Find never
//            zooms in past 1.5; otherwise only a pan, and the match is centred
//            in the part of the view the bars leave; a match under the
//            minimap (`cover`) is not in view.
//   MAP      page -> map -> page is the identity; the viewport and the content
//            are both inside the map; an empty page is a map of the viewport.
//   COLOUR   only safeColor's whitelist reaches the map: url(), expression(),
//            quotes and the like fall back to the outline or to grey.
//   MARK     the map fills only a known kind with a usable fill; a kind from a
//            newer build, a freehand stroke, a picture or an unfilled shape
//            is an outline (so ink is never a solid black bar), and its
//            colour is still only the whitelist's.
//
// The 7,000-item timing at the end is printed, never asserted.
//
// Mutations, each turns this rig red:
//   fold() without .normalize('NFKD')                  -> FOLD
//   findMatches() building a RegExp from the query     -> FOLD (".*")
//   drop the sort in findMatches                       -> MATCH
//   findCamera's `else if (z < READ)` removed          -> CAMERA
//   mapFill returning look.fill unchecked              -> COLOUR
//   findCamera ignoring `cover`                        -> CAMERA
//   mapMark filling every kind, or an unfilled one     -> MARK

import { READ, FIND_MAX, between, centreOn, findCamera, findMatches, firstFrom, fold, fromMap, mapFill, mapFrame, mapMark, toMap } from '../draw/src/navigate.ts';
import type { DrawDoc, Item } from '../draw/src/model.ts';
import { isDeepStrictEqual } from 'node:util';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
const J = (v: unknown) => JSON.stringify(v);
const near = (a: number, b: number, e = 1e-6) => Math.abs(a - b) <= e;

const doc = (pages: Array<{ id: string; shapes: unknown[] }>): DrawDoc => ({
  format: 'bento/draw', version: 1, docId: 'd', title: 't', router: 2,
  pages: pages.map((p) => ({ id: p.id, name: p.id, shapes: p.shapes as Item[] })),
} as unknown as DrawDoc);
const box = (id: string, x: number, y: number, text?: string, extra: Record<string, unknown> = {}) =>
  ({ id, kind: 'rect', x, y, w: 100, h: 60, ...(text === undefined ? {} : { text }), ...extra });

H('FOLD');
ok(fold('Résumé') === fold('RESUME'), 'accents and case fold away');
ok(fold('ﬁle') === 'file', 'a compatibility ligature folds to its letters');
ok(fold('Ａｂｃ') === 'abc', 'full-width letters fold to plain ones');
ok(fold('two\n  lines\tof') === 'two lines of', 'runs of white space are one space');
ok(fold('Straße').includes('straße'), 'a letter with no decomposition is kept');
{
  const d = doc([{ id: 'p', shapes: [box('a', 0, 0, 'Crème brûlée'), box('b', 200, 0, 'a.*b'), box('c', 400, 0, 'axxb')] }]);
  ok(J(findMatches(d, 'creme BRULEE').map((m) => m.id)) === J(['a']), 'a query without accents finds a label with them');
  ok(J(findMatches(d, 'brûlée').map((m) => m.id)) === J(['a']), 'and one with accents finds it too');
  ok(J(findMatches(d, '.*').map((m) => m.id)) === J(['b']), 'a query is a plain substring, never a pattern');
  ok(J(findMatches(d, '[').map((m) => m.id)) === J([]), 'a query that would be a broken pattern is just text');
  ok(findMatches(d, '').length === 0 && findMatches(d, '   ').length === 0, 'an empty query matches nothing');
}

H('MATCH');
{
  const d = doc([
    { id: 'p1', shapes: [
      box('late', 300, 200, 'plan C'),
      box('right', 300, 10, 'plan B'),
      box('left', 0, 0, 'Plan A'),
      box('none', 0, 300, 'nothing here'),
      { id: 'e1', kind: 'edge', from: { el: 'left' }, to: { el: 'late' }, text: 'plan arrow' },
      { id: 'fr', kind: 'frame', x: -50, y: 500, w: 400, h: 200, text: 'Planning' },
      null, 7, { id: 'odd', kind: 'rect', x: 0, y: 0, w: 1, h: 1, text: 42 },
      box('notext', 0, 0),
    ] },
    { id: 'p2', shapes: [box('other', 0, 0, 'PLAN D')] },
  ]);
  const before = J(d);
  const got = findMatches(d, 'plan');
  ok(J(got.map((m) => m.id)) === J(['left', 'right', 'e1', 'late', 'fr', 'other']),
    `reading order: bands of 40 px, then x; a connector at its halfway point; then the next page (${got.map((m) => m.id).join(' ')})`);
  ok(got.every((m) => (m.id === 'other') === (m.page === 'p2')), 'each match names its page');
  ok(J(d) === before, 'searching does not change the document');
  ok(findMatches(d, 'plan').length === got.length, 'searching again (from the fold cache) finds the same');
  (d.pages[0].shapes[2] as Item).text = 'Draft A';
  ok(!findMatches(d, 'plan').some((m) => m.id === 'left'), 'a label edited after a search is folded again');
  const broken = doc([{ id: 'p', shapes: 'no' as unknown as unknown[] }, { id: 'q', shapes: [box('ok', 0, 0, 'plan')] }]);
  ok(J(findMatches(broken, 'plan').map((m) => m.id)) === J(['ok']), 'a page without a shape list is skipped');

  H('START');
  ok(firstFrom(got, d, 'p2') === got.findIndex((m) => m.page === 'p2'), 'from the second page, the first match there');
  ok(firstFrom(got, d, 'p1') === 0, 'from the first page, the first match');
  const onlyFirst = got.filter((m) => m.page === 'p1');
  ok(firstFrom(onlyFirst, d, 'p2') === 0, 'with nothing on or after the open page, it wraps to the first');
  ok(firstFrom([], d, 'p1') === -1, 'no matches: none');
}

H('CAMERA');
{
  const W = 1000, Hh = 800;
  const small = { x: 5000, y: 5000, w: 100, h: 60 };
  ok(findCamera({ x: 4800, y: 4800, z: 1 }, W, Hh, small) === null, 'a match in view at a readable zoom does not move the camera');
  const far = findCamera({ x: 0, y: 0, z: 0.1 }, W, Hh, small)!;
  ok(near(far.z, READ), `from far out, a small match is shown at ${READ}, no closer (${far.z})`);
  const cx = far.x + W / 2 / far.z, cy = far.y + Hh / 2 / far.z;
  ok(near(cx, 5050) && near(cy, 5030), 'and centred');
  const close = findCamera({ x: 0, y: 0, z: 3 }, W, Hh, small)!;
  ok(close.z === 3, 'from close in, the zoom the person chose stays');
  const big = findCamera({ x: 0, y: 0, z: 1 }, W, Hh, { x: 0, y: 0, w: 4000, h: 3000 })!;
  ok(big.z < 1 && 4000 * big.z <= W && 3000 * big.z <= Hh, `a match larger than the view zooms out until it fits (${big.z.toFixed(3)})`);
  const huge = findCamera({ x: 0, y: 0, z: 0.01 }, W, Hh, { x: 0, y: 0, w: 4, h: 4 })!;
  ok(huge.z <= FIND_MAX && huge.z <= READ, 'Find never zooms in past 1.5 (nor past READ) to show a match');
  const zoomedIn = findCamera({ x: 0, y: 0, z: 6 }, W, Hh, { x: 0, y: 0, w: 900, h: 100 })!;
  ok(zoomedIn.z < 6 && zoomedIn.z <= FIND_MAX, 'zoomed in on a wide match, it zooms out to fit, to 1.5 at most');
  const inset = { top: 100, right: 0, bottom: 60, left: 0 };
  const under = findCamera({ x: 0, y: 0, z: 1 }, W, Hh, { x: 400, y: 20, w: 100, h: 40 }, inset)!;
  ok(under !== null, 'a match under the bars is not "in view"');
  const my = under.y + (100 + (Hh - 160) / 2) / under.z;
  ok(near(my, 40), 'it is centred in what the bars leave');
  // the minimap floats at the bottom right: a match under it is not in view
  const map = { x: 790, y: 600, w: 200, h: 136 };
  const hid = findCamera({ x: 4000, y: 4400, z: 1 }, W, Hh, { x: 4850, y: 5020, w: 60, h: 40 }, undefined, undefined, [map]);
  ok(hid !== null && near(hid.x + W / 2, 4880) && near(hid.y + Hh / 2, 5040) && hid.z === 1, 'a match under the minimap is centred, at the same zoom');
  ok(findCamera({ x: 4800, y: 4800, z: 1 }, W, Hh, small, undefined, undefined, [map]) === null, 'one clear of it still does not move the camera');
  const from = { x: 0, y: 0, z: 0.05 }, to = findCamera(from, W, Hh, small)!; // the match is on screen, small
  const at = { x: 5050, y: 5030 };
  let inView = true, zs: number[] = [];
  for (let k = 0; k <= 1.0001; k += 0.05) {
    const c = between(from, to, k, at);
    zs.push(c.z);
    const sx = (at.x - c.x) * c.z, sy = (at.y - c.y) * c.z;
    if (sx < 0 || sx > W || sy < 0 || sy > Hh) inView = false;
  }
  ok(zs.every((z, i) => i === 0 || z >= zs[i - 1]) && zs[0] === from.z && near(zs[zs.length - 1], to.z), 'a glide passes through the zooms in between, in order');
  ok(inView, 'and the match stays on screen all the way (it would leave it if the middle of the view moved instead)');
  ok(J(between(from, to, 1, at)) === J(to), 'it ends exactly where it was going');
}

H('MAP');
{
  const content = { x: -500, y: 200, w: 3000, h: 1200 };
  const view = { x: 0, y: 0, w: 1440, h: 900 };
  const f = mapFrame(content, view, 200, 136);
  const back = fromMap(f, toMap(f, { x: 1234.5, y: -77 }));
  ok(near(back.x, 1234.5) && near(back.y, -77), 'page -> map -> page is the identity');
  const inMap = (b: { x: number; y: number; w: number; h: number }) => {
    const a = toMap(f, b), c = toMap(f, { x: b.x + b.w, y: b.y + b.h });
    return a.x >= -1e-9 && a.y >= -1e-9 && c.x <= 200 + 1e-9 && c.y <= 136 + 1e-9;
  };
  ok(inMap(content) && inMap(view), 'the content and the viewport are both on the map');
  const farView = { x: 90000, y: -90000, w: 1440, h: 900 };
  const f2 = mapFrame(content, farView, 200, 136);
  ok((() => { const a = toMap(f2, farView); return a.x >= 0 && a.y >= 0 && a.x <= 200 && a.y <= 136; })(), 'a viewport far from everything is still on the map');
  const empty = mapFrame(null, view, 200, 136);
  const a = toMap(empty, view), c = toMap(empty, { x: view.x + view.w, y: view.y + view.h });
  ok(a.x >= 0 && c.x <= 200 && a.y >= 0 && c.y <= 136 && Number.isFinite(empty.s) && empty.s > 0, 'an empty page is a map of the viewport');
  const none = mapFrame(null, null, 200, 136);
  ok(Number.isFinite(none.s) && none.s > 0, 'nothing at all still gives a finite frame');
  const cam = centreOn({ x: 500, y: 300 }, 2, 1000, 800);
  ok(near(cam.x + 1000 / 2 / 2, 500) && near(cam.y + 800 / 2 / 2, 300), 'centreOn puts the point in the middle of the view');
}

H('COLOUR');
{
  const it = (fill: unknown, stroke?: unknown): Item => ({ id: 'x', kind: 'rect', x: 0, y: 0, w: 1, h: 1, fill, ...(stroke === undefined ? {} : { stroke }) } as unknown as Item);
  ok(mapFill(it('#FFE08A')) === '#FFE08A', 'a hex fill is the map colour');
  for (const bad of ['url(https://evil.example/x.png)', 'url(#x)', 'expression(alert(1))', 'red;background:url(//e)', '"red"', '#fff) url(//e', 'var(--x)']) {
    const got = mapFill(it(bad));
    ok(!/url|expression|[;"'()]/.test(got) || /^rgb/.test(got), `"${bad}" never reaches the map (${got})`);
  }
  ok(mapFill(it('url(https://evil.example/x)', 'url(https://e2)')) === '#9AA5B4', 'with both colours hostile, the map uses its own grey');
  ok(mapFill(it('none', '#2F6FED')) === '#2F6FED', 'an unfilled shape is its outline colour');
  ok(mapFill(it(42 as unknown as string)) !== '42' && !/url/.test(mapFill(it({} as unknown as string))), 'a fill that is not a string falls back');
}

H('MARK');
{
  const it = (kind: string, more: Record<string, unknown> = {}): Item => ({ id: 'x', kind, x: 0, y: 0, w: 1, h: 1, ...more } as unknown as Item);
  ok(isDeepStrictEqual(mapMark(it('rect', { fill: '#FFE08A' })), { fill: '#FFE08A' }), 'a known kind with a fill is a block of it');
  ok('fill' in mapMark(it('rect')), 'a known kind with its default fill is a block');
  ok(isDeepStrictEqual(mapMark(it('text')), { fill: '#8A96A8' }), 'a text item is the map\'s grey block');
  // (known or not to the build this runs in: a stroke has no fill either way)
  ok('outline' in mapMark(it('ink', { fill: 'none', stroke: '#1E2A3A', sw: 4 })), 'a freehand stroke is an outline, not a black bar');
  ok(isDeepStrictEqual(mapMark(it('from-the-future', { fill: '#000000', stroke: '#000000' })), { outline: '' }), 'any kind it does not know is an outline, whatever fill it claims');
  ok(isDeepStrictEqual(mapMark(it('ellipse', { fill: 'none', stroke: '#2F6FED' })), { outline: '#2F6FED' }), 'an unfilled known shape is an outline in its own colour');
  ok(isDeepStrictEqual(mapMark(it('rect', { fill: 'transparent', stroke: 'none' })), { outline: '' }), 'with neither fill nor outline, the map\'s own ink');
  const hostile = mapMark(it('ellipse', { fill: 'none', stroke: 'url(https://evil.example/x)' }));
  ok(isDeepStrictEqual(hostile, { outline: '' }), `a hostile outline colour never reaches the map (${JSON.stringify(hostile)})`);
  ok(isDeepStrictEqual(mapMark(it('toString')), { outline: '' }) && isDeepStrictEqual(mapMark(it(42 as unknown as string)), { outline: '' }), 'a kind named like an Object member, or not a string, is unknown');
}

H('7,000 items (timing printed, never asserted)');
{
  const shapes: unknown[] = [];
  for (let i = 0; i < 7000; i++) shapes.push(box(`s${i}`, (i % 100) * 140, Math.floor(i / 100) * 90, `Task ${i} — révision ${i % 7}`));
  const d = doc([{ id: 'p', shapes }]);
  let t0 = performance.now();
  const first = findMatches(d, 'revision 3');
  const cold = performance.now() - t0;
  t0 = performance.now();
  const again = findMatches(d, 'revision 3');
  const warm = performance.now() - t0;
  ok(first.length === 1000 && again.length === 1000, `every one of the 1,000 matches is found (${first.length})`);
  console.log(`        first search ${cold.toFixed(1)} ms, again ${warm.toFixed(1)} ms`);
}

console.log(`\n${failures ? 'FAILED' : 'PASSED'}: ${checks - failures}/${checks} checks`);
if (failures) process.exit(1);
