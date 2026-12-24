#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw shape library rig.  node scripts/test-draw-library.ts
//
// The library is two shelves of reusable items: one in the drawing
// (`doc.library`, draw/src/libformat.ts) and one in this browser's storage
// ("My library"). Both are read from places nobody vouches for. What this rig
// holds, with no DOM (the panel is section AJ of test-draw-editor-browser.mjs):
//
//   1. CLEANING. A library in a file is cleaned by parseDoc, its items by THE
//      loop that cleans a page's (the same item on a page and in an entry
//      comes out the same), with bounded counts, plain-text names, keys that
//      cannot reach a prototype and ends that cannot be glued outside their
//      entry. Every repair is reported and deterministic; a clean library
//      reads back unchanged, unknown keys included.
//   2. TAKING A SELECTION. A frame brings its members, connectors between
//      chosen shapes come along, an end glued to something left behind is a
//      free point where it was drawn, and what is kept starts at (0, 0).
//   3. INSERTING. Fresh ids, connectors glued among the copies, centred on
//      the point (on the grid when snapping), frames behind everything else,
//      ONE undo step through the store.
//   4. A FREE SPOT. The middle when it is free, a place that covers no shape
//      when it is not, frames not in the way; the same answer every time.
//   5. THUMBNAILS. svg.ts markup: deterministic, hostile words escaped,
//      hostile colours never written.
//   6. MY LIBRARY. Storage that holds garbage, a hostile entry or nothing at
//      all gives a clean library; a write that does not stick says so.
//   7. THE STORE. A library edit is an edit (dirty, announced, refused on a
//      locked copy) that undo does not walk.

import {
  FORMAT, VERSION, ROUTER, FIRST_PAGE, parseDoc, cleanItemList, shapeBounds, boxesTouch, isEdge,
  type DrawDoc, type Item, type Page, type Shape, type Edge,
} from '../draw/src/model.ts';
import { LIB_ENTRIES, LIB_ITEMS, LIB_NAME, LIB_TOTAL, cleanName } from '../draw/src/libformat.ts';
import {
  entryFrom, insertEntry, freeSpot, thumbSvg, readMine, writeMine, entriesOf, entryMatches, entrySize, suggestName, pickIds, MY_KEY,
  type LibEntry, type KeyStore,
} from '../draw/src/library.ts';
import { routerFor } from '../draw/src/scene.ts';
import { estimate, itemsBounds } from '../draw/src/svg.ts';
import { Store } from '../draw/src/store.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
const J = (v: unknown) => JSON.stringify(v);

type Obj = Record<string, unknown>;
const rect = (id: string, x: number, y: number, over: Obj = {}): Shape => ({ id, kind: 'rect', x, y, w: 100, h: 60, ...over });
const edge = (id: string, from: Obj, to: Obj, over: Obj = {}): Edge => ({ id, kind: 'edge', from, to, ...over } as Edge);
const docWith = (shapes: unknown[], library?: unknown): string => J({
  format: FORMAT, version: VERSION, docId: 'd-lib', title: 'L', router: ROUTER,
  pages: [{ id: FIRST_PAGE, name: 'Page 1', shapes }], ...(library === undefined ? {} : { library }),
});
const parse = (text: string) => {
  const r = parseDoc(text);
  if (!r.ok) throw new Error(`parse failed: ${r.detail}`);
  return r;
};

// ───────────────────────────────────────────── 1. cleaning
H('1. a library read from a file is cleaned the way a page is');
{
  const good = {
    'lib-a': { name: 'Two boxes', created: '2026-12-01T00:00:00.000Z', xEntry: { keep: 1 }, items: [
      rect('a', 0, 0), rect('b', 200, 0, { xItem: 7 }), edge('ab', { el: 'a', x: 100, y: 30 }, { el: 'b', x: 200, y: 30 }),
    ] },
  };
  const text = docWith([], good);
  const r = parse(text);
  ok(r.repaired.length === 0, `a clean library needs no repair (${J(r.repaired)})`);
  ok(J(r.doc.library) === J(good), 'a clean library reads back unchanged, unknown keys on the entry and its items included');
  ok(J(parse(J(r.doc)).doc) === J(r.doc), 'reading what was read again changes nothing');
  ok(!('library' in parse(docWith([])).doc), 'a drawing without a library gets none');

  // the same hostile items on a page and in an entry come out the same
  const hostile = [
    { id: 'x', kind: 'rect', x: 'NaN', y: 1e12, w: -5, h: null, text: 42 },
    { kind: 'ellipse', x: 1, y: 2, w: 3, h: 4 },
    { id: 'x', kind: 7, x: 0, y: 0, w: 10, h: 10 },
    'not an item',
    { id: 'e', kind: 'edge', from: 'nope', to: { el: 'x', at: [5, 'a'], side: 'middle' }, pts: [1, 2, 3] },
  ];
  const onPage = parse(docWith(hostile)).doc.pages[0].shapes;
  const inLib = parse(docWith([], { e1: { name: 'h', items: hostile } }));
  const libItems = inLib.doc.library!.e1.items;
  ok(J(libItems) === J(onPage), `an entry's items are cleaned exactly as a page's are (${J(libItems).slice(0, 160)}…)`);
  ok(inLib.repaired.some((x) => x.startsWith('library entry 0: item 0/0')), `and each repair is reported against the entry (${J(inLib.repaired.slice(0, 3))})`);
  ok(J(parse(docWith([], { e1: { name: 'h', items: hostile } })).doc) === J(inLib.doc), 'the repair is deterministic');
}
{
  const r = parse(docWith([], 'a string'));
  ok(!('library' in r.doc) && r.repaired.includes('the library was not an object and was dropped'), 'a library that is not an object is dropped, and said');
  const r2 = parse(docWith([], [1, 2]));
  ok(!('library' in r2.doc), 'an array is not a library');
}
{
  const lib = JSON.parse(`{
    "__proto__": { "name": "proto", "items": [{ "id": "p", "kind": "rect", "x": 0, "y": 0, "w": 9, "h": 9 }] },
    "constructor": { "name": "ctor", "items": [{ "id": "c", "kind": "rect", "x": 0, "y": 0, "w": 9, "h": 9 }] },
    "has space": { "name": 7, "items": [{ "id": "s", "kind": "rect", "x": 0, "y": 0, "w": 9, "h": 9 }] },
    "fine": { "name": "  <img src=x onerror=alert(1)>\\u0000\\n two  ", "created": 5, "items": [{ "id": "f", "kind": "rect", "x": 0, "y": 0, "w": 9, "h": 9 }] },
    "none": { "name": "empty", "items": [] },
    "bad": 3,
    "noitems": { "name": "x", "items": "rect" }
  }`);
  const text = docWith([], lib);
  const r = parse(text);
  const L = r.doc.library!;
  const keys = Object.keys(L);
  ok(Object.getPrototypeOf(L) === Object.prototype && !('name' in ({} as Obj)) && (({} as Obj).items === undefined), 'a "__proto__" entry reaches no prototype');
  ok(keys.every((k) => /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(k)) && keys.length === 4, `keys that are not plain are given position-derived ones (${J(keys)})`);
  ok(L.fine.name === '<img src=x onerror=alert(1)> two', `a name is one line of plain text, markup kept as characters (${J(L.fine.name)})`);
  ok(L.fine.created === undefined && r.repaired.includes('library entry 3 created'), 'a "created" that is not a short string goes');
  ok(Object.values(L).some((e) => e.name === '') , 'a name that is not a string becomes empty');
  ok(!Object.values(L).some((e) => e.name === 'empty' || e.name === 'x'), 'entries with no items, or items that are not a list, are dropped');
  ok(r.repaired.includes('library entry 5 was not an object and was dropped'), 'an entry that is not an object is dropped, and said');
  ok(J(parse(text).doc.library) === J(L), 'the same file is repaired the same way twice');
  ok(cleanName('x'.repeat(500)).length === LIB_NAME && Array.from(cleanName('😀'.repeat(200))).length === LIB_NAME && !/[\uD800-\uDBFF]$/.test(cleanName('😀'.repeat(200))),
    'a long name is cut to whole characters');
}
{
  const many = (n: number) => Array.from({ length: n }, (_, i) => rect(`r${i}`, i, 0));
  const big = parse(docWith([], { big: { name: 'big', items: many(LIB_ITEMS + 1) }, ok: { name: 'ok', items: many(3) } }));
  ok(!big.doc.library!.big && !!big.doc.library!.ok && big.repaired.includes('library entry 0 was too large and was dropped'), `an entry past ${LIB_ITEMS} items is dropped whole, never cut`);
  const lib: Obj = {};
  for (let i = 0; i < LIB_ENTRIES + 5; i++) lib[`e${i}`] = { name: `n${i}`, items: many(1) };
  const r = parse(docWith([], lib));
  ok(Object.keys(r.doc.library!).length === LIB_ENTRIES && r.repaired.some((x) => x.includes(`past ${LIB_ENTRIES}`)), `a library keeps at most ${LIB_ENTRIES} entries`);
  const heavy: Obj = {};
  const per = LIB_ITEMS;
  for (let i = 0; i < Math.ceil(LIB_TOTAL / per) + 2; i++) heavy[`h${i}`] = { name: `h${i}`, items: many(per) };
  const t0 = Date.now();
  const r2 = parse(docWith([], heavy));
  const total = Object.values(r2.doc.library!).reduce((n, e) => n + e.items.length, 0);
  ok(total <= LIB_TOTAL && total > 0, `a library holds at most ${LIB_TOTAL} items in all (${total}, read in ${Date.now() - t0} ms)`);
}
{
  const r = parse(docWith([], { g: { name: 'g', items: [rect('a', 0, 0), edge('e', { el: 'a', x: 1, y: 2 }, { el: 'elsewhere', x: 300, y: 40 }), edge('s', { el: 's', x: 5, y: 6 }, { x: 0, y: 0 })] } }));
  const items = r.doc.library!.g.items as Edge[];
  ok(items[1].from.el === 'a' && items[1].to.el === undefined && items[1].to.x === 300 && items[1].to.y === 40,
    `an end glued outside its entry is a free point where it fell back to (${J(items[1].to)})`);
  ok(items[2].from.el === undefined, 'an edge glued to itself is not');
}

// ───────────────────────────────────────────── 2. taking a selection
H('2. a selection as an entry');
{
  const page: Page = { id: 'p', name: 'P', shapes: [
    { id: 'f', kind: 'frame', x: 1000, y: 1000, w: 400, h: 300 } as Shape,
    rect('in', 1050, 1050), rect('in2', 1200, 1100), rect('out', 2000, 1000),
    edge('i', { el: 'in', side: 'right', x: 1150, y: 1080 }, { el: 'in2', side: 'left', x: 1200, y: 1130 }),
    edge('o', { el: 'in2', side: 'right', x: 1300, y: 1130 }, { el: 'out', side: 'left', x: 2000, y: 1030 }),
  ] };
  ok(J([...pickIds(page, new Set(['f']))].sort()) === J(['f', 'i', 'in', 'in2']), 'a frame brings its members and the connectors between them');
  const e = entryFrom(page, new Set(['f']), ROUTER, '  Frame  ', 'T') as LibEntry;
  const b = itemsBounds({ id: 'x', name: '', shapes: e.items }, routerFor(e.items, ROUTER))!;
  ok(b.x === 0 && b.y === 0, `what is kept starts at (0, 0) (${J(b)})`);
  ok(e.name === 'Frame' && e.created === 'T' && e.items.length === 4, 'with its name cleaned and its time');
  const ie = e.items.find((x) => x.id === 'i') as Edge;
  ok(ie.from.el === 'in' && ie.to.el === 'in2', 'a connector between two of them stays glued');
  ok(J(page.shapes.find((x) => x.id === 'f')) === J({ id: 'f', kind: 'frame', x: 1000, y: 1000, w: 400, h: 300 }), 'the page is not touched');

  const route = routerFor(page.shapes, ROUTER);
  const drawn = route(page.shapes.find((x) => x.id === 'o') as Edge);
  const e2 = entryFrom(page, new Set(['in2', 'o']), ROUTER, '', 'T') as LibEntry;
  const oe = e2.items.find((x) => x.id === 'o') as Edge;
  const in2 = e2.items.find((x) => x.id === 'in2') as Shape;
  const dx = in2.x - 1200, dy = in2.y - 1100;
  ok(oe.to.el === undefined && Math.abs((oe.to.x ?? 0) - (drawn.b.x + dx)) < 0.01 && Math.abs((oe.to.y ?? 0) - (drawn.b.y + dy)) < 0.01,
    `a chosen connector glued to something left behind keeps that end where it was drawn (${J(oe.to)})`);
  ok(entryFrom(page, new Set(['nothing']), ROUTER, '') === 'empty', 'nothing chosen is nothing to keep');
  const many: Page = { id: 'm', name: '', shapes: Array.from({ length: LIB_ITEMS + 1 }, (_, i) => rect(`m${i}`, i * 2, 0)) };
  ok(entryFrom(many, new Set(many.shapes.map((s) => s.id)), ROUTER, '') === 'too-big', `more than ${LIB_ITEMS} items is too big, and said`);
  ok(suggestName({ name: '', items: [rect('a', 0, 50, { text: 'Lower' }), rect('b', 0, 0, { text: '  Top\nline ' })] }) === 'Top line', 'the name offered is the first words on it');
  ok(suggestName({ name: '', items: [{ id: 'd', kind: 'decision', x: 0, y: 0, w: 10, h: 10 } as Shape] }) === 'Decision', 'or what its one shape is');
}

// ───────────────────────────────────────────── 3. inserting
H('3. inserting an entry');
{
  const entry: LibEntry = { name: 'pair', items: [
    { id: 'fr', kind: 'frame', x: 0, y: 0, w: 400, h: 200 } as Shape,
    rect('a', 20, 40), rect('b', 260, 40),
    edge('ab', { el: 'a', side: 'right', x: 120, y: 70 }, { el: 'b', side: 'left', x: 260, y: 70 }),
  ] };
  const page: Page = { id: 'p', name: 'P', shapes: [rect('a', 0, 0), rect('existing', 50, 50)] };
  const made = insertEntry(page, entry, { x: 1000, y: 500 }, ROUTER, true);
  const got = page.shapes.filter((s) => made.includes(s.id));
  ok(made.length === 4 && new Set(page.shapes.map((s) => s.id)).size === page.shapes.length && !made.some((id) => ['a', 'b', 'fr', 'ab'].includes(id)),
    `fresh ids, none colliding with the page (${J(made)})`);
  const e = got.find(isEdge)!;
  const ga = got.find((s) => s.kind === 'rect' && (s as Shape).x < 1000) as Shape;
  const gb = got.find((s) => s.kind === 'rect' && (s as Shape).x > 1000) as Shape;
  ok(e.from.el === ga.id && e.to.el === gb.id, 'the connector is glued to the copies');
  const box = itemsBounds({ id: 'q', name: '', shapes: got }, routerFor(page.shapes, ROUTER))!;
  ok(Math.abs(box.x + box.w / 2 - 1000) <= 4 && Math.abs(box.y + box.h / 2 - 500) <= 4 && box.x % 8 === 0 && box.y % 8 === 0,
    `centred on the point, on the grid (${J(box)})`);
  ok(page.shapes[0].kind === 'frame' && page.shapes[0].id === made[0], `a frame goes in behind what is already there (${J(page.shapes.map((s) => s.kind))})`);
  ok(J(entry.items[1]) === J(rect('a', 20, 40)), 'the entry is not touched');
  const p2: Page = { id: 'p', name: 'P', shapes: [] };
  insertEntry(p2, entry, { x: 3.3, y: 7.7 }, ROUTER, false);
  const b2 = itemsBounds(p2, routerFor(p2.shapes, ROUTER))!;
  ok(Math.abs(b2.x + b2.w / 2 - 3.3) < 0.02 && Math.abs(b2.y + b2.h / 2 - 7.7) < 0.02, `without snapping, exactly centred (${J(b2)})`);

  // through the store: one undo step
  const doc = parse(docWith([rect('keep', 0, 0)])).doc;
  const st = new Store(doc);
  let ids: string[] = [];
  const depth = st.undoDepth;
  st.change(() => { ids = insertEntry(st.page, entry, { x: 0, y: 0 }, ROUTER) });
  ok(st.undoDepth === depth + 1 && ids.every((id) => st.page.shapes.some((s) => s.id === id)), 'an insert is one undo step');
  st.undo();
  ok(J(st.page.shapes.map((s) => s.id)) === J(['keep']), 'and one undo takes all of it away');
  st.redo();
  ok(ids.every((id) => st.page.shapes.some((s) => s.id === id)), 'and redo brings all of it back');
}

// ───────────────────────────────────────────── 4. a free spot
H('4. a free spot');
{
  const view = { x: 0, y: 0, w: 1000, h: 800 };
  const size = { w: 200, h: 100 };
  const empty: Page = { id: 'e', name: '', shapes: [] };
  ok(J(freeSpot(empty, size, view)) === J({ x: 500, y: 400 }), 'an empty view: the middle');
  const busy: Page = { id: 'b', name: '', shapes: [rect('mid', 400, 350, { w: 200, h: 100 }), rect('n', 300, 200, { w: 400, h: 100 }), { id: 'fr', kind: 'frame', x: -2000, y: -2000, w: 9000, h: 9000 } as Shape] };
  const at = freeSpot(busy, size, view);
  const r = { x: at.x - size.w / 2, y: at.y - size.h / 2, w: size.w, h: size.h };
  ok(!busy.shapes.filter((s) => s.kind !== 'frame').some((s) => boxesTouch(shapeBounds(s as Shape), r)), `a busy middle: a place that covers no shape (${J(at)})`);
  ok(r.x >= view.x && r.y >= view.y && r.x + r.w <= view.w && r.y + r.h <= view.h, 'and still in view; a frame around everything is not in the way');
  ok(J(freeSpot(busy, size, view)) === J(at), 'the same answer every time');
  const full: Page = { id: 'f', name: '', shapes: [rect('all', -100, -100, { w: 1200, h: 1000 })] };
  const out = freeSpot(full, size, view);
  const ro = { x: out.x - 100, y: out.y - 50, w: 200, h: 100 };
  ok(!boxesTouch(shapeBounds(full.shapes[0] as Shape), ro), `a full view: the nearest free place outside it (${J(out)})`);
  // a dense drawing seen whole: every ring around the middle is taken, as far
  // as the rings reach. It must still land on no shape (it used to fall back
  // to the middle, on top of them).
  const dense: Page = { id: 'd', name: '', shapes: [] };
  for (let i = 0; i < 6000; i++) dense.shapes.push(rect(`h${i}`, (i % 80) * 60 - 2000, Math.floor(i / 80) * 60 - 2000, { w: 50, h: 50 }));
  const dv = { x: -2000, y: -2000, w: 4800, h: 4500 };
  const dsz = { w: 110, h: 50 };
  const d1 = freeSpot(dense, dsz, dv);
  const dr = { x: d1.x - dsz.w / 2, y: d1.y - dsz.h / 2, w: dsz.w, h: dsz.h };
  ok(!dense.shapes.some((s) => boxesTouch(shapeBounds(s as Shape), dr)), `a dense drawing with no room near the middle: still a place that covers no shape (${J(d1)})`);
  ok(J(freeSpot(dense, dsz, dv)) === J(d1), 'and the same answer every time');
}

// ───────────────────────────────────────────── 5. thumbnails
H('5. thumbnails');
{
  const hostile: LibEntry = { name: 'x', items: [
    rect('a', 0, 0, { text: '<script>alert(1)</script>&', fill: 'url(https://evil.example/x)', stroke: '"><img src=x>' }),
  ] };
  const svg = thumbSvg(hostile, ROUTER, estimate);
  ok(svg === thumbSvg(hostile, ROUTER, estimate), 'the same entry gives the same markup');
  ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"') && svg.endsWith('</svg>'), 'a standalone SVG');
  ok(!/<script|<img|url\(|evil\.example/i.test(svg) && svg.includes('&lt;script&gt;'), `hostile words are escaped and hostile colours never written (${svg.slice(0, 120)}…)`);
}

// ───────────────────────────────────────────── 6. My library
H('6. My library in this browser');
{
  const mem = new Map<string, string>();
  const st: KeyStore = { get: (k) => mem.get(k) ?? null, set: (k, v) => { mem.set(k, v); return true } };
  ok(J(readMine(st)) === '{}', 'nothing kept: an empty library');
  mem.set(MY_KEY, '{not json');
  ok(J(readMine(st)) === '{}', 'garbage: an empty library');
  mem.set(MY_KEY, J({ v: 1, entries: { '__proto__': { name: 'p', items: [rect('a', 0, 0)] }, k1: { name: '<b>n</b>', items: [{ id: 'q', kind: 'rect', x: 'no' }] } } }));
  const lib = readMine(st);
  ok(Object.getPrototypeOf(lib) === Object.prototype && lib.k1.name === '<b>n</b>' && (lib.k1.items[0] as Shape).x === 0 && (lib.k1.items[0] as Shape).w === 120,
    `what another page put there is cleaned like a file's (${J(lib)})`);
  ok(writeMine(st, lib) && J(readMine(st)) === J(lib), 'what is kept reads back the same');
  const full: KeyStore = { get: () => null, set: () => false };
  ok(writeMine(full, lib) === false, 'a write that does not stick says so');
  const order = entriesOf({ old: { name: 'b', items: [], created: '2026-01-01' }, nw: { name: 'a', items: [], created: '2026-06-01' }, z: { name: 'c', items: [] } });
  ok(J(order.map(([k]) => k)) === J(['nw', 'old', 'z']), 'newest first');
  ok(entryMatches({ name: 'Approval step', items: [rect('a', 0, 0, { text: 'Café' })] }, 'appro cafe') && !entryMatches({ name: 'x', items: [] }, 'y'),
    'found by its name or by the words on it, accents aside');
  ok(entrySize({ name: '', items: [rect('a', 0, 0)] }, ROUTER).w === 100, 'its size is what it draws');
}

// ───────────────────────────────────────────── 7. the store
H('7. a library edit through the store');
{
  const st = new Store(parse(docWith([rect('a', 0, 0)])).doc);
  let docs = 0;
  st.on('doc', () => { docs++ });
  const depth = st.undoDepth;
  const rev = st.revision;
  ok(st.changeMeta(() => { st.doc.library = { k: { name: 'n', items: [rect('a', 0, 0)] } } }), 'an edit to the library goes in');
  ok(st.dirty && st.revision > rev && docs === 1 && st.undoDepth === depth, 'marks the drawing unsaved, is announced, and is not an undo step');
  ok(st.lastChange.ids.size === 0 && !st.lastChange.full && st.lastChange.pageId === st.pageId, 'with nothing for the canvas to repaint');
  st.change(() => { st.page.shapes.push(rect('b', 0, 0)) });
  st.undo();
  ok(!!st.doc.library?.k, 'undoing a drawing edit leaves the library alone');
  const ro = new Store({ ...parse(docWith([])).doc, readonly: true } as DrawDoc);
  ok(!ro.changeMeta(() => { ro.doc.library = {} }) && ro.doc.library === undefined, 'refused on a reading copy');
}

// cleanItemList is what parseDoc hands the library: it must not need a page
ok(J(cleanItemList([rect('a', 0, 0)]).items) === J([rect('a', 0, 0)]), 'cleanItemList keeps a clean item as it is');
void (0 as unknown as Item);

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
