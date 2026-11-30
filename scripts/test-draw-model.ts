// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw model rig.  node scripts/test-draw-model.ts
//
// draw/src/model.ts IS the file format, so what it does to a file on load is
// something a shipped drawing can never be talked out of. This rig holds:
//
//   1. THE LOAD CONTRACT. Only a block that is truly empty may become a new
//      drawing. Anything else that fails to read is somebody's work: it is
//      refused with its own error, never swapped for a fresh drawing that the
//      first save would then write over the original.
//
//   2. REPAIRS ARE DETERMINISTIC AND REPORTED. Two readers of one damaged file
//      must repair it to the same bytes (ids come from positions, never from a
//      random source), and every repair is named in `repaired`.
//
//   3. FORMATS ARE ADDITIVE. Keys this build does not know, on the document, a
//      page, an item and inside a connector end, come back out unchanged. A
//      newer build's file opens locked rather than being rewritten.
//
//   4. THE PURE ACTIONS do what their comments promise: moving, removing,
//      duplicating and restacking keep connectors attached the way a person
//      expects, and deleting a box never deletes somebody's arrows.
//
//   5. NOTHING BREAKS THE LOADER. A seeded fuzz of damaged documents never
//      makes parseDoc throw, and whatever it accepts is drawable.
//
// No Math.random: the fuzz is a seeded mulberry32, so a failure reproduces.

import {
  parseDoc, emptyDoc, FORMAT, VERSION, ROUTER, FIRST_PAGE, LIMIT,
  moveItems, removeItems, duplicateItems, restack, frameMembers, edgesOf,
  shapeBounds, unionBox, addPage, removePage, keepIdentity, describe,
  isEdge, isShape, itemOf, itemCount,
} from '../draw/src/model.ts';
import type { DrawDoc, Page, Item, Shape, Edge, ParseResult } from '../draw/src/model.ts';
import { starterDoc } from '../draw/src/starter.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
const J = (v: unknown) => JSON.stringify(v);
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;

const mulberry32 = (seed: number) => () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

type Obj = Record<string, unknown>;
const rect = (id: string, x: number, y: number, w = 100, h = 60, over: Obj = {}): Shape => ({ id, kind: 'rect', x, y, w, h, ...over });
const edge = (id: string, from: Obj, to: Obj, over: Obj = {}): Edge => ({ id, kind: 'edge', from, to, ...over } as Edge);
const pageWith = (shapes: Item[]): Page => ({ id: 'p-1', name: 'Page 1', shapes });
const ids = (...a: string[]) => new Set(a);
const order = (p: Page) => p.shapes.map((s) => s.id).join(' ');

/** A well-formed drawing as text, with fixed identity so runs are comparable. */
const docText = (over: Obj = {}) => J({
  format: FORMAT, version: VERSION, docId: 'doc-fixed', title: 'T', router: ROUTER,
  pages: [{ id: 'p-1', name: 'Page 1', shapes: [rect('a', 0, 0), rect('b', 300, 0), edge('e', { el: 'a', x: 100, y: 30 }, { el: 'b', x: 300, y: 30 })] }],
  ...over,
});
const must = (r: ParseResult): { doc: DrawDoc; repaired: string[]; frozen?: string } => {
  if (!r.ok) throw new Error(`expected the drawing to open, got ${r.err}: ${r.detail}`);
  return r;
};
const errOf = (text: string): string => { const r = parseDoc(text); return r.ok ? 'ok' : r.err; };
const has = (list: string[], part: string) => list.some((s) => s.includes(part));

H('the load contract: an unreadable file never becomes a new drawing');
{
  ok(errOf('') === 'empty', 'an empty block reads as empty');
  ok(errOf('  \n\t ') === 'empty', 'whitespace alone is empty too');

  const refusals: Array<[string, string, string]> = [
    ['{not json', 'json', 'malformed JSON'],
    [J('just some text'), 'shape', 'a JSON string instead of an object'],
    [docText().slice(0, 60), 'json', 'a drawing cut short mid-file'],
    ['[]', 'shape', 'an array'],
    ['null', 'shape', 'null'],
    ['42', 'shape', 'a number'],
    [J({ format: 'bento/slides', slides: [] }), 'format', 'a bento/slides document'],
    [J({ pages: [] }), 'format', 'an object with no format at all'],
    [J({ format: 7, pages: [] }), 'format', 'a format that is not a string'],
    [J({ format: FORMAT }), 'shape', 'a drawing with no page list'],
    [J({ format: FORMAT, pages: {} }), 'shape', 'a page list that is an object'],
    [J({ format: FORMAT, pages: 'none' }), 'shape', 'a page list that is a string'],
  ];
  for (const [text, want, what] of refusals) {
    let r: ParseResult | null = null;
    let threw = false;
    try { r = parseDoc(text); } catch { threw = true; }
    ok(!threw && !!r && !r.ok && r.err === want, `${what} is refused as '${want}'`);
    ok(!!r && !r.ok && typeof r.detail === 'string' && r.detail.length > 0, `  and says why in plain words`);
    ok(!!r && !('doc' in r), `  and hands back no drawing to fall back on`);
  }
  const named = parseDoc(J({ format: 'bento/slides', slides: [] }));
  ok(!named.ok && named.detail.includes('bento/slides'), 'the format refusal names the format it found');
  ok(new Set(refusals.map((r) => r[1])).size === 3 && !refusals.some((r) => r[1] === 'empty'),
    'json, format and shape are three different errors, and none of them is empty');

  const good = must(parseDoc(docText()));
  ok(good.repaired.length === 0 && good.frozen === undefined && good.doc.pages[0].shapes.length === 3, 'a well-formed drawing opens with no repairs');
  ok(J(good.doc) === docText(), 'and comes back out as the same bytes');
}

H('repairs: derived from positions, the same for every reader, and all listed');
{
  const damaged = J({
    format: FORMAT, version: VERSION, docId: 'doc-fixed', title: 'T', router: ROUTER,
    pages: [
      { id: 'p-1', name: 'One', shapes: [
        rect('a', 0, 0),
        rect('a', 10, 10),
        { kind: 'rect', x: 1, y: 2, w: 3, h: 4 },
        { id: '', kind: 'rect', x: 1, y: 2, w: 3, h: 4 },
        { id: 9, kind: 'rect', x: 1, y: 2, w: 3, h: 4 },
        'not an item', null, 17, ['x'],
      ] },
      { id: 'p-1', name: 'Two', shapes: [rect('a', 0, 0)] },
      { name: 'Three', shapes: [] },
      'not a page', null,
    ],
  });
  const one = must(parseDoc(damaged));
  const two = must(parseDoc(damaged));
  ok(J(one.doc) === J(two.doc) && J(one.repaired) === J(two.repaired), 'the same damaged text parsed twice gives identical JSON and the same repair list');
  const p0 = one.doc.pages[0];
  ok(order(p0) === 'a s-r0-1 s-r0-2 s-r0-3 s-r0-4', 'duplicate, missing, empty and non-string ids get ids from (page, position)');
  ok(p0.shapes.length === 5, 'the four entries that were not objects are dropped');
  ok(J(one.doc.pages.map((p) => p.id)) === J(['p-1', 'p-r1', 'p-r2']), 'a duplicate and a missing page id get ids from the page position');
  ok(one.doc.pages.length === 3, 'the two pages that were not objects are dropped');
  ok(one.doc.pages[1].shapes[0].id === 'a', 'an id that repeats on ANOTHER page is not a duplicate (ids are per page)');
  for (const part of ['item 0/1 id', 'item 0/2 id', 'item 0/3 id', 'item 0/4 id', 'item 0/5 was not an object', 'item 0/6 was not an object',
    'item 0/7 was not an object', 'item 0/8 was not an object', 'page 1 id', 'page 2 id', 'page 3 was not an object', 'page 4 was not an object']) {
    ok(has(one.repaired, part), `repaired lists "${part}"`);
  }
  ok(one.repaired.length === 12, `and lists nothing else (${one.repaired.length} entries)`);

  // A repaired id must not land on an id another item on the page already
  // holds, or the repair has made a second duplicate.
  const clash = must(parseDoc(docText({ pages: [
    { id: 'p-r1', name: 'A', shapes: [rect('s-r0-1', 0, 0), { kind: 'rect', x: 0, y: 0, w: 1, h: 1 }, rect('s-r0-1', 5, 5)] },
    { name: 'B', shapes: [] },
  ] })));
  const clashIds = clash.doc.pages[0].shapes.map((s) => s.id);
  ok(new Set(clashIds).size === clashIds.length, `a position-derived id never collides with one already on the page (${clashIds.join(' ')})`);
  ok(new Set(clash.doc.pages.map((p) => p.id)).size === 2, `nor does a position-derived page id (${clash.doc.pages.map((p) => p.id).join(' ')})`);
  ok(J(must(parseDoc(J(clash.doc))).repaired) === '[]', 'and the repaired drawing needs no second repair');

  const boxes = must(parseDoc(docText({ pages: [{ id: 'p-1', name: 'P', shapes: [
    { id: 'n', kind: 'rect', x: 'NaN', y: null, w: 'Infinity', h: {} },
    { id: 'z', kind: 'rect', x: 5, y: 6, w: 0, h: -40 },
    { id: 'm', kind: 'rect' },
    { id: 'big', kind: 'rect', x: 1e300, y: -1e300, w: 1e300, h: 50 },
    { id: 'tiny', kind: 'rect', x: 0, y: 0, w: 1e-9, h: 50 },
    { id: 'rot', kind: 'rect', x: 0, y: 0, w: 10, h: 10, rot: 'sideways' },
    { id: 'k', x: 0, y: 0, w: 10, h: 10 },
    { id: 't', kind: 'rect', x: 0, y: 0, w: 10, h: 10, text: 42 },
  ] }] })));
  const b = (id: string) => itemOf(boxes.doc.pages[0], id) as Shape;
  ok(J([b('n').x, b('n').y, b('n').w, b('n').h]) === '[0,0,120,120]', 'a box of strings, null and objects becomes 0, 0, 120, 120');
  ok(J([b('z').x, b('z').y, b('z').w, b('z').h]) === '[5,6,120,120]', 'a zero or negative size is repaired, the good position is kept');
  ok(J([b('m').x, b('m').y, b('m').w, b('m').h]) === '[0,0,120,120]', 'a shape with no box at all gets one');
  ok(b('big').x === LIMIT && b('big').y === -LIMIT && b('big').w === LIMIT, 'a huge coordinate or size is held to LIMIT');
  ok(b('tiny').w === 1, 'a positive size under one pixel is held to 1');
  ok(!('rot' in b('rot')), 'a rotation that is not a number is dropped');
  ok(b('k').kind === 'rect' && has(boxes.repaired, 'item 0/6 kind'), 'a missing kind becomes rect, and is listed');
  ok(b('t').text === '42' && has(boxes.repaired, 'item 0/7 text'), 'a label that is not text becomes text, and is listed');
  for (const part of ['item 0/0 x', 'item 0/0 y', 'item 0/0 w', 'item 0/0 h', 'item 0/1 w', 'item 0/1 h', 'item 0/2 x', 'item 0/2 w']) {
    ok(has(boxes.repaired, part), `repaired lists "${part}"`);
  }
  ok(!has(boxes.repaired, 'item 0/1 x') && !has(boxes.repaired, 'item 0/1 y'), 'a good coordinate beside a bad size is not listed');

  // JSON has no Infinity, but 1e999 parses to it: the only way a non-finite
  // number reaches the loader from a file.
  const inf = must(parseDoc(`{"format":"bento/draw","version":1,"docId":"d","title":"T","router":1,"pages":[{"id":"p-1","name":"P","shapes":[{"id":"i","kind":"rect","x":1e999,"y":-1e999,"w":1e999,"h":1e999}]}]}`));
  ok(J(inf.doc.pages[0].shapes[0]) === J({ id: 'i', kind: 'rect', x: 0, y: 0, w: 120, h: 120 }) && inf.repaired.length === 4,
    'a number that overflows to Infinity is repaired like any other bad value');

  const ends = must(parseDoc(docText({ pages: [{ id: 'p-1', name: 'P', shapes: [
    rect('a', 0, 0),
    { id: 'e0', kind: 'edge', from: 'left side', to: { el: 'a', x: 1, y: 2 } },
    { id: 'e1', kind: 'edge', to: [1, 2] },
    { id: 'e2', kind: 'edge', from: { el: 5, side: 'diagonal', at: [0.5], x: 'NaN', y: 7 }, to: { el: 'a', at: [-3, 9], x: 1e300, y: 2 } },
    { id: 'e3', kind: 'edge', from: { x: 0, y: 0 }, to: { x: 9, y: 9 }, pts: [1, 2, 3] },
    { id: 'e4', kind: 'edge', from: { x: 0, y: 0 }, to: { x: 9, y: 9 }, pts: [1, 'two'] },
    { id: 'e5', kind: 'edge', from: { x: 0, y: 0 }, to: { x: 9, y: 9 }, pts: 'none' },
    { id: 'e6', kind: 'edge', from: { x: 0, y: 0 }, to: { x: 9, y: 9 }, pts: [1, 2, 3, 4] },
  ] }] })));
  const e = (id: string) => itemOf(ends.doc.pages[0], id) as Edge;
  ok(J(e('e0').from) === '{"x":0,"y":0}' && J(e('e0').to) === '{"el":"a","x":1,"y":2}', 'an end that is a string becomes a free point; the good end beside it is untouched');
  ok(J(e('e1').from) === '{"x":0,"y":0}' && J(e('e1').to) === '{"x":0,"y":0}', 'a missing end and an array end both become free points');
  ok(J(e('e2').from) === '{"x":0,"y":7}', 'a bad el, side and at are removed from an end and a bad x becomes 0');
  ok(J(e('e2').to) === J({ el: 'a', at: [0, 1], x: LIMIT, y: 2 }), 'an out-of-range at is held to 0..1 and a huge x to LIMIT');
  ok(!('pts' in e('e3')) && !('pts' in e('e4')) && !('pts' in e('e5')), 'odd-length, non-numeric and non-array waypoints are dropped');
  ok(J(e('e6').pts) === '[1,2,3,4]', 'good waypoints are kept');
  for (const part of ['edge 0/4 waypoints', 'edge 0/5 waypoints', 'edge 0/6 waypoints']) ok(has(ends.repaired, part), `repaired lists "${part}"`);
  ok(!has(ends.repaired, 'edge 0/7'), 'good waypoints are not listed');
  ok(has(ends.repaired, '0/1 from') && has(ends.repaired, '0/2 from') && has(ends.repaired, '0/2 to'),
    'an end replaced by a free point is listed, naming the edge and which end');
  ok(!has(ends.repaired, '0/1 to'), 'the good end beside a replaced one is not listed');

  const none = must(parseDoc(docText({ pages: [] })));
  ok(J(none.doc.pages) === J([{ id: FIRST_PAGE, name: 'Page 1', shapes: [] }]) && FIRST_PAGE === 'p-1', 'a drawing with no pages gains the fixed first page');
  ok(none.repaired.length === 1 && has(none.repaired, 'no page'), 'and that is listed');
  const allBad = must(parseDoc(docText({ pages: ['x', 3] })));
  ok(allBad.doc.pages.length === 1 && allBad.doc.pages[0].id === FIRST_PAGE && allBad.repaired.length === 3, 'a page list of nothing usable gains it too, after listing each drop');

  const pg = must(parseDoc(docText({ pages: [{ id: 'p-1' }, { id: 'p-2', name: '', shapes: 'none' }] })));
  ok(pg.doc.pages[0].name === 'Page 1' && pg.doc.pages[1].name === 'Page 2' && Array.isArray(pg.doc.pages[1].shapes), 'a page with no name or item list gets both');
  ok(has(pg.repaired, 'page 0 name') && has(pg.repaired, 'page 0 shapes') && has(pg.repaired, 'page 1 name') && has(pg.repaired, 'page 1 shapes'), 'and each is listed');

  const head = must(parseDoc(J({ format: FORMAT, version: 'one', router: null, title: 5, pages: [] })));
  ok(head.doc.version === VERSION && head.doc.router === 1 && head.doc.title === 'Untitled drawing', 'a bad version, router and title get defaults');
  ok(['version', 'router', 'title', 'docId'].every((k) => head.repaired.includes(k)), 'and each is listed');
}

H('docId: kept when present, minted only when missing');
{
  const kept = must(parseDoc(docText({ docId: 'my-own-id' })));
  ok(kept.doc.docId === 'my-own-id' && !kept.repaired.includes('docId'), 'a docId in the file is kept as it is');
  ok(must(parseDoc(J(kept.doc))).doc.docId === 'my-own-id', 'and survives a second load');
  const src = JSON.parse(docText()) as Obj;
  delete src.docId;
  const m1 = must(parseDoc(J(src)));
  const m2 = must(parseDoc(J(src)));
  ok(typeof m1.doc.docId === 'string' && m1.doc.docId.length >= 8 && m1.repaired.includes('docId'), 'a missing docId is minted, and listed');
  ok(m1.doc.docId !== m2.doc.docId, 'a minted docId is random: identity is never derived from content');
  for (const bad of ['', 7, null, { a: 1 }]) {
    const r = must(parseDoc(docText({ docId: bad })));
    ok(typeof r.doc.docId === 'string' && r.doc.docId.length >= 8 && r.repaired.includes('docId'), `a docId of ${J(bad)} is replaced`);
  }
  // Even a heavily repaired file keeps who it is.
  const rough = must(parseDoc(docText({ docId: 'keep-me', pages: ['junk', { shapes: [null, { w: -1 }] }] })));
  ok(rough.doc.docId === 'keep-me' && rough.repaired.length > 3, 'a drawing that needs many repairs still keeps its docId');
}

H('format additivity: what this build does not know comes back out unchanged');
{
  const future = {
    format: FORMAT, version: VERSION, docId: 'doc-fixed', title: 'T', router: ROUTER,
    xDoc: { nested: [1, 'two', { three: null }] }, collab: { room: 'r1' },
    pages: [{
      id: 'p-1', name: 'P', xPage: { grid: 8 }, bg: '#fff',
      shapes: [
        { id: 'a', kind: 'rect', x: 1, y: 2, w: 3, h: 4, xItem: ['kept'], link: { to: 'p-2' } },
        { id: 'h', kind: 'hologram', x: 5, y: 6, w: 7, h: 8, depth: 3, layers: [{ z: 1 }] },
        { id: 'e', kind: 'edge', from: { el: 'a', x: 1, y: 2, xEnd: 'kept', port: { n: 2 } }, to: { x: 9, y: 9, magnet: true }, xEdge: 1, route: 'spline' },
      ],
      trailing: 'after shapes',
    }],
    xLast: true,
  };
  const text = J(future);
  const first = must(parseDoc(text));
  ok(first.repaired.length === 0, 'unknown keys and an unknown kind are not damage: zero repairs');
  ok(J(first.doc) === text, 'parse then stringify is byte for byte the input');
  const second = must(parseDoc(J(first.doc)));
  ok(J(second.doc) === text && second.repaired.length === 0, 'and a second round trip is too');
  const d = second.doc;
  const p = d.pages[0];
  ok(J(d.xDoc) === J(future.xDoc) && d.xLast === true && J(d.collab) === J(future.collab), 'unknown keys on the document survive');
  ok(J(p.xPage) === '{"grid":8}' && p.trailing === 'after shapes', 'unknown keys on a page survive');
  ok(J(p.shapes[0].xItem) === '["kept"]' && J(p.shapes[0].link) === '{"to":"p-2"}', 'unknown keys on an item survive');
  ok(p.shapes[1].kind === 'hologram' && p.shapes[1].depth === 3 && J(p.shapes[1].layers) === '[{"z":1}]', 'an item of an unknown kind survives with its own keys');
  const fe = p.shapes[2] as Edge;
  ok(fe.from.xEnd === 'kept' && J((fe.from as Obj).port) === '{"n":2}' && (fe.to as Obj).magnet === true, 'unknown keys inside an End survive');
  ok(fe.route === ('spline' as string) && fe.xEdge === 1, 'an unknown route name on an edge survives');

  const newer = must(parseDoc(docText({ version: VERSION + 1, xNew: 1 })));
  ok(newer.frozen === 'version' && newer.doc.version === VERSION + 1 && newer.doc.pages[0].shapes.length === 3, 'a newer version opens, frozen, with its content and its version number');
  const routed = must(parseDoc(docText({ router: ROUTER + 1 })));
  ok(routed.frozen === 'router' && routed.doc.router === ROUTER + 1, 'a newer router opens frozen as router');
  ok(must(parseDoc(docText({ version: VERSION + 3, router: ROUTER + 3 }))).frozen === 'version', 'when both are newer, version is the reason given');
  ok(must(parseDoc(docText())).frozen === undefined, 'the current version and router are not frozen');
  ok(must(parseDoc(docText({ version: VERSION + 0.5 }))).frozen === 'version', 'any version above this build, whole or not, is frozen');
}

H('moveItems');
{
  const mk = () => pageWith([
    rect('a', 0, 0), rect('b', 300, 0), rect('c', 600, 0),
    edge('ab', { el: 'a', x: 100, y: 30 }, { el: 'b', x: 300, y: 30, xEnd: 1 }, { pts: [200, 80, 250, 90] }),
    edge('ac', { el: 'a', x: 100, y: 30 }, { el: 'c', x: 600, y: 30 }, { pts: [350, 120] }),
    edge('af', { el: 'a', x: 50, y: 60 }, { x: 50, y: 400 }, { pts: [50, 200] }),
    edge('free', { x: 10, y: 500 }, { x: 90, y: 500 }, { pts: [50, 520] }),
  ]);
  let p = mk();
  moveItems(p, ids('a', 'b'), 10, -5);
  const g = (id: string) => itemOf(p, id) as Shape & Edge;
  ok(g('a').x === 10 && g('a').y === -5 && g('b').x === 310 && g('b').y === -5, 'listed shapes move');
  ok(g('c').x === 600 && g('c').y === 0, 'a shape that is not listed stays');
  ok(J(g('ab').pts) === '[210,75,260,85]', 'an edge with both ends on moved shapes moves its waypoints');
  ok(J(g('ab').from) === '{"el":"a","x":110,"y":25}' && J(g('ab').to) === '{"el":"b","x":310,"y":25,"xEnd":1}', 'and its stored fallback points, keeping glue and unknown end keys');
  ok(J(g('ac').pts) === '[350,120]', 'an edge with one end on a shape left behind keeps its waypoints');
  ok(g('ac').from.x === 110 && g('ac').to.x === 600, 'its riding end follows, its other end stays');
  ok(J(g('af').pts) === '[50,200]' && J(g('af').to) === '{"x":50,"y":400}', 'a free end of an edge that is not listed stays where it is');
  ok(J(g('free')) === J(itemOf(mk(), 'free')), 'an unrelated free edge is untouched');

  p = mk();
  moveItems(p, ids('free'), 7, 3);
  ok(J(g('free').from) === '{"x":17,"y":503}' && J(g('free').to) === '{"x":97,"y":503}' && J(g('free').pts) === '[57,523]', 'a listed free edge moves both ends and its waypoints');
  ok(g('a').x === 0, 'and nothing else');

  p = mk();
  moveItems(p, ids('a', 'af'), 10, 10);
  ok(J(g('af').to) === '{"x":60,"y":410}' && J(g('af').pts) === '[60,210]', 'an edge listed with the shape it is glued to travels whole');

  p = mk();
  const before = J(p);
  moveItems(p, ids('a', 'b'), 0, 0);
  ok(J(p) === before, 'a move by nothing changes nothing');
  moveItems(p, ids('a'), 0.123456, 0.1 + 0.2);
  ok(g('a').x === 0.12 && g('a').y === 0.3, 'positions are kept to two decimals');
}

H('removeItems');
{
  const mk = () => pageWith([
    rect('a', 0, 0), rect('b', 300, 0),
    edge('ab', { el: 'a', side: 'right', x: 100, y: 30 }, { el: 'b', x: 300, y: 30 }),
    edge('gone', { el: 'a', x: 1, y: 1 }, { el: 'b', x: 2, y: 2 }),
    edge('bare', { el: 'a' }, { x: 5, y: 5 }),
  ]);
  let p = mk();
  const asked: string[] = [];
  removeItems(p, ids('a', 'gone'), (e, end) => { asked.push(`${e.id}.${end}`); return e.id === 'ab' ? { x: 104.126, y: 31 } : null; });
  const g = (id: string) => itemOf(p, id) as Edge;
  ok(order(p) === 'b ab bare', 'the shape and the listed edge are removed; edges glued to the shape survive');
  ok(J(g('ab').from) === '{"x":104.13,"y":31}', 'the survivor end becomes a free point where `where` says it was drawn');
  ok(J(g('ab').to) === '{"el":"b","x":300,"y":30}', 'its other end stays glued');
  ok(J(g('bare').from) === '{"x":0,"y":0}', 'when `where` has no answer and nothing is stored the end falls to 0, 0');
  ok(J(asked) === '["ab.from","bare.from"]', '`where` is asked only about ends of surviving edges that lose their shape');

  p = mk();
  removeItems(p, ids('a'));
  ok(J(g('ab').from) === '{"x":100,"y":30}' && J(g('gone').from) === '{"x":1,"y":1}', 'without `where` the end falls back to its stored x and y');
  ok(order(p) === 'b ab gone bare', 'and no edge is removed');

  p = mk();
  removeItems(p, ids('a', 'b'));
  ok(order(p) === 'ab gone bare' && !g('ab').from.el && !g('ab').to.el, 'an edge that loses both shapes survives with two free ends');

  p = mk();
  const before = J(p);
  removeItems(p, ids('nobody'));
  ok(J(p) === before, 'removing an id that is not there changes nothing');
}

H('duplicateItems');
{
  const p = pageWith([
    rect('a', 0, 0, 100, 60, { xItem: { k: 1 } }), rect('b', 300, 0), rect('c', 600, 0),
    edge('ab', { el: 'a', x: 100, y: 30 }, { el: 'b', x: 300, y: 30 }, { pts: [200, 80] }),
    edge('ac', { el: 'a', x: 100, y: 30 }, { el: 'c', x: 600, y: 30 }),
  ]);
  const before = J(p.shapes);
  const made = duplicateItems(p, ids('a', 'b', 'ab', 'ac'), 20, 30);
  ok(made.length === 4 && p.shapes.length === 9, 'four items copied, appended to the page');
  ok(J(p.shapes.slice(0, 5)) === before, 'the originals are untouched');
  ok(new Set(p.shapes.map((s) => s.id)).size === 9 && made.every((id) => !['a', 'b', 'c', 'ab', 'ac'].includes(id)), 'every copy has a fresh id');
  ok(J(p.shapes.slice(5).map((s) => s.id)) === J(made), 'the new ids are returned in z-order');
  const [ca, cb, cab, cac] = made.map((id) => itemOf(p, id) as Shape & Edge);
  ok(ca.x === 20 && ca.y === 30 && cb.x === 320 && cb.y === 30, 'copies are offset');
  ok(J(ca.xItem) === '{"k":1}' && ca.xItem !== (p.shapes[0] as Shape).xItem, 'unknown keys are copied, deeply');
  ok(cab.from.el === ca.id && cab.to.el === cb.id, 'an edge between two copied shapes joins the copies');
  ok(J(cab.pts) === '[220,110]' && cab.from.x === 120 && cab.from.y === 60, 'its waypoints and stored points are offset');
  ok(cac.from.el === ca.id && cac.to.el === 'c', 'an edge to a shape left behind still points at the original');
  ok(isEdge(cab) && isShape(ca) && cab.id.startsWith('e') && ca.id.startsWith('s'), 'copies keep their kind');
  ok(duplicateItems(p, ids('nobody'), 1, 1).length === 0 && p.shapes.length === 9, 'duplicating nothing adds nothing');

  const lone = pageWith([rect('a', 0, 0), rect('b', 300, 0), edge('ab', { el: 'a', x: 100, y: 30 }, { el: 'b', x: 300, y: 30 })]);
  const [only] = duplicateItems(lone, ids('ab'), 10, 10);
  const le = itemOf(lone, only) as Edge;
  ok(le.from.el === 'a' && le.to.el === 'b', 'an edge copied alone stays glued to the original shapes');
}

H('restack');
{
  const mk = (...list: string[]) => pageWith(list.map((id) => rect(id, 0, 0, 10, 10, id.startsWith('f') ? { kind: 'frame' } : {})));
  let p = mk('f1', 'a', 'b', 'c');
  ok(restack(p, ids('a'), 'front') === true && order(p) === 'f1 b c a', 'front: the item goes on top');
  ok(restack(p, ids('a'), 'front') === false && order(p) === 'f1 b c a', 'front again: nothing changes, and it says so');
  ok(restack(p, ids('a'), 'back') === true && order(p) === 'a f1 b c', 'back: the item goes underneath everything');
  ok(restack(p, ids('a'), 'back') === false, 'back again: false');
  p = mk('a', 'x', 'b', 'y');
  ok(restack(p, ids('a', 'b'), 'front') && order(p) === 'x y a b', 'several items keep their order among themselves going front');
  p = mk('x', 'a', 'y', 'b');
  ok(restack(p, ids('b', 'a'), 'back') && order(p) === 'a b x y', 'and going back');
  p = mk('f1', 'f2', 'a', 'b');
  ok(restack(p, ids('f1'), 'front') && order(p) === 'f2 f1 a b', 'a frame sent to the front rises above other frames but stays behind every non-frame');
  ok(restack(p, ids('f1'), 'front') === false, 'and a frame already as far forward as a frame may go reports no change');
  p = mk('f1', 'f2', 'a', 'b');
  ok(restack(p, ids('f1', 'a'), 'front') && order(p) === 'f2 f1 b a', 'a mixed selection: the frame joins the frames, the shape goes on top');
  p = mk('f1', 'a');
  ok(restack(p, ids('f1'), 'front') === false && order(p) === 'f1 a', 'a lone frame under shapes cannot be brought over them');
  p = mk('f1', 'f2');
  ok(restack(p, ids('f1'), 'front') && order(p) === 'f2 f1', 'with only frames on the page, front is the top');
  p = mk('a', 'b');
  ok(restack(p, ids(), 'front') === false && restack(p, ids('nobody'), 'back') === false && order(p) === 'a b', 'no ids, or ids that are not on the page, change nothing');
  ok(restack(p, ids('a', 'b'), 'front') === false, 'restacking everything changes nothing');
}

H('frameMembers, edgesOf');
{
  const frame = rect('f', 0, 0, 200, 200, { kind: 'frame' });
  const p = pageWith([
    frame,
    rect('in', 50, 50, 40, 40),
    rect('straddle', 150, 150, 90, 90),
    rect('mostlyOut', 160, 160, 100, 100),
    rect('out', 500, 500, 40, 40),
    rect('onEdge', 180, 80, 40, 40),
    rect('fIn', 20, 120, 60, 60, { kind: 'frame' }),
    rect('fPart', 100, 20, 120, 60, { kind: 'frame' }),
    edge('e', { el: 'in', x: 0, y: 0 }, { x: 100, y: 100 }),
  ]);
  const got = frameMembers(p, frame).map((s) => s.id).join(' ');
  ok(got === 'in straddle onEdge fIn', `members are decided by centre for shapes and by being wholly inside for frames (${got})`);
  ok(!got.includes('mostlyOut') && !got.includes('out'), 'a shape whose centre is outside is not a member, however much overlaps');
  ok(!got.includes('fPart'), 'a frame whose centre is inside but which pokes out is not a member');
  ok(!got.split(' ').includes('f') && !got.split(' ').includes('e'), 'the frame itself and edges are never members');

  const q = pageWith([
    rect('a', 0, 0), rect('b', 300, 0), rect('c', 600, 0),
    edge('ab', { el: 'a' }, { el: 'b' }), edge('bc', { el: 'b' }, { el: 'c' }),
    edge('cf', { el: 'c' }, { x: 1, y: 1 }), edge('ff', { x: 0, y: 0 }, { x: 1, y: 1 }),
  ]);
  const eo = (...a: string[]) => edgesOf(q, ids(...a)).map((x) => x.id).join(' ');
  ok(eo('a') === 'ab' && eo('b') === 'ab bc' && eo('c') === 'bc cf', 'edgesOf finds every edge with either end glued to a listed shape');
  ok(eo('a', 'c') === 'ab bc cf' && eo('ff') === '' && eo() === '', 'each edge once; a free edge and an empty list match nothing');
}

H('shapeBounds, unionBox');
{
  ok(J(shapeBounds(rect('a', 10, 20, 100, 60))) === '{"x":10,"y":20,"w":100,"h":60}', 'no rotation: the box itself');
  ok(J(shapeBounds(rect('a', 10, 20, 100, 60, { rot: 0 }))) === '{"x":10,"y":20,"w":100,"h":60}', 'rot 0: the box itself');
  const q = shapeBounds(rect('a', 10, 20, 100, 60, { rot: 90 }));
  ok(near(q.x, 30) && near(q.y, 0) && near(q.w, 60) && near(q.h, 100), 'rot 90: width and height swap about the centre');
  const h = shapeBounds(rect('a', 10, 20, 100, 60, { rot: 180 }));
  ok(near(h.x, 10) && near(h.y, 20) && near(h.w, 100) && near(h.h, 60), 'rot 180: the same bounds');
  const d = shapeBounds(rect('a', 0, 0, 100, 100, { rot: 45 }));
  const side = 100 * Math.SQRT2;
  ok(near(d.w, side) && near(d.h, side) && near(d.x, 50 - side / 2) && near(d.y, 50 - side / 2), 'rot 45 of a square: the diagonal, centred on the same point');
  const n = shapeBounds(rect('a', 0, 0, 100, 60, { rot: -30 }));
  const p = shapeBounds(rect('a', 0, 0, 100, 60, { rot: 30 }));
  ok(near(n.w, p.w) && near(n.h, p.h) && near(n.x, p.x), 'a negative angle bounds the same as its mirror');
  ok(near(p.x + p.w / 2, 50) && near(p.y + p.h / 2, 30), 'the centre never moves');

  ok(unionBox([]) === null, 'the union of nothing is null');
  ok(J(unionBox([{ x: 1, y: 2, w: 3, h: 4 }])) === '{"x":1,"y":2,"w":3,"h":4}', 'the union of one box is that box');
  ok(J(unionBox([{ x: 0, y: 0, w: 10, h: 10 }, { x: -5, y: 20, w: 5, h: 5 }, { x: 30, y: 2, w: 1, h: 1 }])) === '{"x":-5,"y":0,"w":36,"h":25}', 'the union spans every box');
}

H('pages, identity');
{
  const d = emptyDoc('D');
  ok(d.pages.length === 1 && d.pages[0].id === FIRST_PAGE && d.format === FORMAT && d.version === VERSION && d.router === ROUTER, 'an empty drawing has the fixed first page');
  ok(removePage(d, FIRST_PAGE) === false && d.pages.length === 1, 'the last page cannot be removed');
  const p2 = addPage(d);
  const p3 = addPage(d, '  Plans  ');
  ok(p2.name === 'Page 2' && p3.name === 'Plans' && d.pages.length === 3, 'a new page is named by its position, or by the trimmed name given');
  ok(addPage(d, '   ').name === 'Page 4', 'a blank name falls back to the position');
  ok(new Set(d.pages.map((p) => p.id)).size === 4 && d.pages.every((p) => typeof p.id === 'string' && p.id.length > 0 && Array.isArray(p.shapes)), 'page ids are unique');
  p2.shapes.push(rect('a', 0, 0));
  ok(itemCount(d) === 1, 'itemCount counts across pages');
  ok(removePage(d, 'no-such-page') === false && d.pages.length === 4, 'removing a page that does not exist is refused');
  ok(removePage(d, p2.id) === true && d.pages.length === 3 && !d.pages.includes(p2), 'a page can be removed while others remain');
  ok(removePage(d, FIRST_PAGE) === true && d.pages[0] === p3, 'the first page is not special once there are others');
  removePage(d, d.pages[1].id);
  ok(d.pages.length === 1 && removePage(d, d.pages[0].id) === false, 'and whichever page is last stays');

  const live = { ...emptyDoc('Live'), docId: 'live-id', readonly: true, collab: { room: 'r' } } as DrawDoc;
  const incoming = { ...emptyDoc('Incoming'), docId: 'other-id', template: true, collab: { room: 'theirs' }, xKept: 1 } as DrawDoc;
  const out = keepIdentity(incoming, live);
  ok(out === incoming, 'keepIdentity returns the incoming drawing');
  ok(out.docId === 'live-id', 'which now carries the open file\'s docId');
  ok(out.readonly === true && !('template' in out), 'takes the open file\'s mode: readonly copied, a template flag the open file lacks removed');
  ok((out.collab as Obj) === (live.collab as Obj), 'and the open file\'s capability, not the incoming one');
  ok(out.title === 'Incoming' && out.xKept === 1, 'content and unknown keys are the incoming drawing\'s');
  const plain = keepIdentity({ ...emptyDoc(), readonly: true, template: true, collab: {} } as DrawDoc, emptyDoc());
  ok(!('readonly' in plain) && !('template' in plain) && !('collab' in plain), 'content cannot make an ordinary file a reading copy, a template or a shared one');
}

H('describe');
{
  const markup = '<b>Pay</b> & "ship" <script>x</script>';
  const d = { ...emptyDoc('Flow'), pages: [
    { id: 'p-1', name: 'Main', shapes: [
      rect('a', 0, 0, 100, 60, { text: 'Start', kind: 'terminator' }),
      rect('b', 0, 100, 100, 60, { text: markup }),
      rect('c', 0, 200),
      edge('ab', { el: 'a' }, { el: 'b' }),
      edge('ac', { el: 'a' }, { el: 'c' }, { text: 'maybe' }),
      edge('bf', { el: 'b' }, { x: 9, y: 9 }),
      edge('bx', { el: 'b' }, { el: 'deleted' }),
    ] as Item[] },
    { id: 'p-2', name: 'Notes', shapes: [rect('n', 0, 0, 100, 60, { kind: 'sticky', text: '  two\n  lines ' })] as Item[] },
  ] } as DrawDoc;
  const lines = describe(d).split('\n');
  ok(lines[0] === '# Flow' && lines.includes('## Main') && lines.includes('## Notes'), 'the title and every page are headed');
  ok(lines.includes(`- Start [terminator]: connects to ${markup}, rect (maybe)`), 'a shape lists what it connects to, by label or by kind, with the edge label');
  ok(lines.includes(`- ${markup} [rect]: connects to a free point, a free point`), 'an edge to a free point, or to a shape that is gone, says a free point');
  ok(lines.includes('- (no text) [rect]'), 'a shape with no label and no outgoing edge is still listed');
  ok(lines.includes('- two lines [sticky]'), 'line breaks in a label read as one line');
  ok(describe(d).includes(markup), 'text from the drawing appears verbatim: it is plain text, never escaped or parsed');
  ok(lines.filter((l) => l.startsWith('- ')).length === 4, 'edges are not listed as entries of their own');
  ok(lines.indexOf('## Notes') > lines.indexOf('## Main'), 'pages come in order');
}

H('the starter drawing is a clean file');
{
  const s = starterDoc();
  const text = J(s);
  const r = must(parseDoc(text));
  ok(r.repaired.length === 0, `the starter passes the loader with zero repairs (${r.repaired.join('; ') || 'none'})`);
  ok(r.frozen === undefined, 'and is not frozen');
  ok(J(r.doc) === text, 'and comes back out byte for byte');
  const p = s.pages[0];
  const all = p.shapes.map((x) => x.id);
  ok(new Set(all).size === all.length && all.every((id) => typeof id === 'string' && id.length > 0), `all ${all.length} ids are unique`);
  const edges = p.shapes.filter(isEdge);
  const dangling = edges.flatMap((e) => [e.from, e.to]).filter((end) => !end.el || !p.shapes.some((x) => x.id === end.el && isShape(x)));
  ok(edges.length > 0 && dangling.length === 0, `every end of its ${edges.length} edges names a shape that exists`);
  ok(s.pages.length === 1 && s.pages[0].id === FIRST_PAGE, 'it has the fixed first page');
  ok(starterDoc().docId !== s.docId, 'each fresh starter is its own document');
  const again = starterDoc();
  ok(J(again.pages) === J(s.pages), 'but the same drawing');
  ok(describe(s).includes('- Order placed [terminator]: connects to Validate cart'), 'and it reads as text');
}

H('seeded fuzz: damaged drawings never throw, and whatever opens is drawable');
{
  const rnd = mulberry32(0xD4A3);
  const int = (n: number) => Math.floor(rnd() * n);
  const pick = <T>(a: readonly T[]): T => a[int(a.length)];
  // a fresh copy each time: a shared object planted twice would let one
  // mutation edit two places, or plant a value inside itself
  const junkValue = (): unknown => JSON.parse(J(pick(junk)));
  // The quoted sentinels are swapped for 1e999 in the TEXT: the one way a real
  // Infinity reaches the loader, since JSON.stringify cannot write one.
  const junk: readonly unknown[] = [
    null, true, false, 0, -1, -0.5, 1e308, -1e308, 5e-324, 2 ** 53, 'NaN', 'Infinity', '-Infinity', '1e999', '', ' ', 'edge', 'frame',
    'a', 'p-1', 's-r0-1', 's-r0-0', 'p-r1', [], {}, [1, 'a'], [null], { x: 'NaN' }, { el: 5 }, { el: '' }, [[[]]], '@@INF@@', '@@NINF@@',
    '__proto__', 'constructor', { __x: 1 }, 1e7 + 1, -1e7 - 1, 0.5, [0.5, 0.5], [9, -9], 'top', 'x'.repeat(300),
  ];
  const base = (): Obj => ({
    format: FORMAT, version: VERSION, docId: 'doc-fuzz', title: 'Fuzz', router: ROUTER, xDoc: { k: 1 },
    pages: [
      { id: 'p-1', name: 'One', xPage: 1, shapes: [
        rect('a', 0, 0), rect('b', 300, 0, 80, 80, { rot: 30, text: 'B' }), rect('f', -50, -50, 600, 300, { kind: 'frame' }),
        { id: 'h', kind: 'hologram', x: 5, y: 6, w: 7, h: 8, depth: 3 },
        edge('e1', { el: 'a', side: 'right', x: 100, y: 30 }, { el: 'b', at: [0, 0.5], x: 300, y: 40 }, { pts: [200, 100, 220, 110] }),
        edge('e2', { x: 1, y: 2 }, { el: 'h', x: 5, y: 6, xEnd: true }, { route: 'curve', text: 'label' }),
      ] },
      { id: 'p-2', name: 'Two', shapes: [rect('a', 9, 9), edge('e1', { x: 0, y: 0 }, { x: 5, y: 5 })] },
    ],
  });
  const slots = (root: unknown): Array<[Obj | unknown[], string | number]> => {
    const out: Array<[Obj | unknown[], string | number]> = [];
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach((x, i) => { out.push([v, i]); walk(x); });
      else if (v && typeof v === 'object') for (const k of Object.keys(v)) { out.push([v as Obj, k]); walk((v as Obj)[k]); }
    };
    walk(root);
    return out;
  };
  const RUNS = 600;
  let threw = 0, opened = 0, refusedN = 0, repairedN = 0, firstBad = '';
  let drawable = true, unique = true, twoEnds = true, same = true, settled = true, refusedRight = true, listed = true;
  const note = (what: string, text: string) => { if (!firstBad) firstBad = `${what}: ${text.slice(0, 400)}`; };
  for (let run = 0; run < RUNS; run++) {
    const doc = base();
    const n = 1 + int(6);
    for (let m = 0; m < n; m++) {
      const all = slots(doc);
      const [box, key] = pick(all);
      const how = int(10);
      const cur = (box as Obj)[key as string];
      if (how < 2) { if (Array.isArray(box)) box.splice(key as number, 1); else delete box[key as string]; }
      else if (how < 7) (box as Obj)[key as string] = junkValue();
      else if (how === 7 && Array.isArray(cur)) cur.push(junkValue(), junkValue());
      else if (how === 7 && Array.isArray(box)) box.push(JSON.parse(J(cur ?? null)));
      else if (how === 8) {
        // make two things claim one id, the damage a bad merge or a paste makes
        const idSlots = all.filter(([, k]) => k === 'id' || k === 'el');
        if (idSlots.length > 1) { const [b2, k2] = pick(idSlots); (b2 as Obj)[k2 as string] = (pick(idSlots)[0] as Obj).id ?? 'a'; }
      } else (box as Obj)[key as string] = typeof cur === 'number' ? pick([cur * -1, cur * 1e300, cur / 1e300, String(cur)]) : junkValue();
    }
    const text = J(doc).replaceAll('"@@INF@@"', '1e999').replaceAll('"@@NINF@@"', '-1e999');
    let r: ParseResult, r2: ParseResult;
    try { r = parseDoc(text); r2 = parseDoc(text); } catch (e) { threw++; note(`threw ${(e as Error).message}`, text); continue; }
    if (!r.ok) {
      refusedN++;
      if (r.err === 'empty' || !['json', 'format', 'shape'].includes(r.err) || typeof r.detail !== 'string' || !r.detail) { refusedRight = false; note('bad refusal', text); }
      continue;
    }
    opened++;
    if (r.repaired.length) repairedN++;
    if (!Array.isArray(r.repaired) || !r.repaired.every((s) => typeof s === 'string' && s.length > 0)) { listed = false; note('bad repair list', text); }
    const d = r.doc;
    const strip = (x: ParseResult) => (x.ok ? J({ ...x.doc, docId: x.repaired.includes('docId') ? '' : x.doc.docId }) + J(x.repaired) + (x.frozen ?? '') : '');
    if (strip(r) !== strip(r2)) { same = false; note('two parses differ', text); }
    if (!Array.isArray(d.pages) || !d.pages.length) { drawable = false; note('no pages', text); continue; }
    const pageIds = d.pages.map((p) => p?.id);
    if (new Set(pageIds).size !== pageIds.length || !pageIds.every((id) => typeof id === 'string' && id)) { unique = false; note('page ids', text); }
    for (const p of d.pages) {
      if (typeof p.name !== 'string' || !Array.isArray(p.shapes)) { drawable = false; note('page shape', text); continue; }
      const seen = new Set<string>();
      for (const it of p.shapes) {
        if (!it || typeof it !== 'object' || Array.isArray(it)) { drawable = false; note('item not an object', text); continue; }
        if (typeof it.id !== 'string' || !it.id || seen.has(it.id)) { unique = false; note(`item id ${J(it.id)}`, text); }
        seen.add(it.id);
        if (typeof it.kind !== 'string' || !it.kind) { drawable = false; note('kind', text); }
        if (it.text !== undefined && typeof it.text !== 'string') { drawable = false; note('text', text); }
        if (isEdge(it)) {
          for (const end of [it.from, it.to]) {
            if (!end || typeof end !== 'object' || Array.isArray(end) || !Number.isFinite(end.x) || !Number.isFinite(end.y)) { twoEnds = false; note('edge end', text); continue; }
            if (end.el !== undefined && (typeof end.el !== 'string' || !end.el)) { twoEnds = false; note('end el', text); }
            if (end.at !== undefined && !(Array.isArray(end.at) && end.at.length === 2 && end.at.every((v) => Number.isFinite(v) && v >= 0 && v <= 1))) { twoEnds = false; note('end at', text); }
          }
          if (it.pts !== undefined && !(Array.isArray(it.pts) && it.pts.length % 2 === 0 && it.pts.every((v) => Number.isFinite(v)))) { twoEnds = false; note('pts', text); }
        } else {
          const s = it as Shape;
          const fine = Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.w) && Number.isFinite(s.h) && s.w > 0 && s.h > 0
            && Math.abs(s.x) <= LIMIT && Math.abs(s.y) <= LIMIT && s.w <= LIMIT && s.h <= LIMIT;
          if (!fine) { drawable = false; note(`box ${J([s.x, s.y, s.w, s.h])}`, text); }
          if (s.rot !== undefined && !Number.isFinite(s.rot)) { drawable = false; note('rot', text); }
        }
      }
    }
    // A repaired drawing is a clean one: saving it and opening it again must
    // find nothing more to repair, and must not move anything.
    let back: ParseResult;
    try { back = parseDoc(J(d)); } catch (e) { threw++; note(`re-parse threw ${(e as Error).message}`, text); continue; }
    if (!back.ok || back.repaired.length || J(back.doc) !== J(d)) { settled = false; note(`not settled (${back.ok ? back.repaired.join('; ') : back.err})`, text); }
    // and the pure readers cope with whatever opened
    try { describe(d); for (const p of d.pages) for (const it of p.shapes) if (isShape(it)) { shapeBounds(it); frameMembers(p, it); } }
    catch (e) { threw++; note(`a reader threw ${(e as Error).message}`, text); }
  }
  ok(threw === 0, `parseDoc never throws across ${RUNS} damaged drawings`);
  ok(opened > RUNS / 3 && refusedN > 10 && repairedN > RUNS / 6, `the fuzz reaches both outcomes (${opened} opened, ${repairedN} of them repaired, ${refusedN} refused)`);
  ok(refusedRight, 'every refusal is json, format or shape with a reason, never empty');
  ok(drawable, 'every shape that opens has a finite position and a positive finite size within LIMIT');
  ok(unique, 'every page id is unique, and every item id is non-empty and unique on its page');
  ok(twoEnds, 'every edge that opens has two End objects with finite points and clean glue');
  ok(listed, 'the repair list is always a list of non-empty strings');
  ok(same, 'parsing the same damaged text twice gives the same drawing and the same repair list');
  ok(settled, 'a repaired drawing, saved and reopened, needs no further repair and does not change');
  if (firstBad) console.log(`        first counterexample: ${firstBad}`);
}

console.log(`\ntest-draw-model: ${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}`);
if (failures) process.exit(1);
