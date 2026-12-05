// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw store rig.  node scripts/test-draw-store.ts
//
// draw/src/store.ts is DOM-free, so the whole undo contract runs under node.
// What this rig holds:
//
//   1. THE EVENT CONTRACT. One change is one undo step and one 'doc' event
//      whose `lastChange` names exactly the items that changed. A change that
//      changes nothing records nothing and announces nothing.
//
//   2. THE GESTURE CONTRACT. A drag edits the model IN PLACE while it runs and
//      calls `store.change(() => {})` on release. The store must already hold
//      the "before" side at that moment. It once built that side on demand, so
//      a drag was compared with itself, recorded nothing and could not be
//      undone. Pinned here on every path that gives the store a page: a fresh
//      store, a page added later, after undo, after redo, after replaceDoc.
//
//   3. UNDO IS EXACT. After undo the page is byte for byte what it was before
//      the change; after redo, byte for byte what it was after.
//
//   4. UNDO STORES CHANGES, NOT DOCUMENTS. Two hundred moves of one shape on a
//      page of five thousand cost a few kilobytes, not two hundred pages.
//
//   5. UNDO NEVER MOVES IDENTITY. docId, readonly, template and keys this
//      build does not know are untouched by any walk through the history.

import { Store } from '../draw/src/store.ts';
import { gateRestored } from '../draw/src/autosave.ts';
import { FORMAT, VERSION, ROUTER, NEW_ROUTER, emptyDoc, frozenBy, parseDoc, addPage, removePage, restack, moveItems, removeItems } from '../draw/src/model.ts';
import type { DrawDoc, Item, Shape, Edge, Page } from '../draw/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
const J = (v: unknown) => JSON.stringify(v);

type Obj = Record<string, unknown>;
const rect = (id: string, x: number, y: number, over: Obj = {}): Shape => ({ id, kind: 'rect', x, y, w: 100, h: 60, ...over });
const edge = (id: string, from: Obj, to: Obj): Edge => ({ id, kind: 'edge', from, to } as Edge);

const mkDoc = (shapes?: Item[]): DrawDoc => ({
  format: FORMAT, version: VERSION, docId: 'doc-store', title: 'T', router: ROUTER,
  pages: [{ id: 'p-1', name: 'Page 1', shapes: shapes ?? [
    rect('a', 0, 0), rect('b', 300, 0, { text: 'B', xItem: { k: 1 } }), rect('c', 600, 0),
    edge('ab', { el: 'a', x: 100, y: 30 }, { el: 'b', x: 300, y: 30 }),
  ] }],
});
const mk = (shapes?: Item[]): Store => new Store(mkDoc(shapes));
const sh = (s: Store, id: string): Shape => s.page.shapes.find((x) => x.id === id) as Shape;
const pj = (s: Store): string => J(s.page);
const order = (s: Store): string => s.page.shapes.map((x) => x.id).join(' ');
const setOf = (s: Set<string>): string => [...s].sort().join(' ');
/** The drawing without the save stamp, which every change rewrites. Keys are
 *  sorted so that only content is compared, never the order keys were set in. */
const dj = (s: Store): string => J(sortKeys({ ...s.doc, modified: undefined }));
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (!v || typeof v !== 'object') return v;
  const out: Obj = {};
  for (const k of Object.keys(v).sort()) out[k] = sortKeys((v as Obj)[k]);
  return out;
}
/** Count events, so "fires once" and "does not fire" are measured. */
const watch = (s: Store) => {
  const n = { doc: 0, view: 0, dirty: 0 };
  s.on('doc', () => { n.doc++; });
  s.on('view', () => { n.view++; });
  s.on('dirty', () => { n.dirty++; });
  return n;
};

H('change: one step, one event, exactly what changed');
{
  const s = mk();
  const n = watch(s);
  ok(s.revision === 0 && s.dirty === false && !s.canUndo && !s.canRedo && s.undoDepth === 0 && s.undoBytes === 0, 'a fresh store is clean with no history');
  ok(s.pageId === 'p-1' && s.page === s.doc.pages[0], 'and is on the first page');

  ok(s.change(() => { sh(s, 'a').x = 10; }) === true, 'a change that changes something returns true');
  ok(s.undoDepth === 1 && s.canUndo, 'and records one step');
  ok(n.doc === 1, "and emits 'doc' once");
  ok(s.lastChange.pageId === 'p-1' && setOf(s.lastChange.ids) === 'a' && s.lastChange.order === false && s.lastChange.full === false,
    'lastChange names the page and exactly the one item, with order false');
  ok(s.revision === 1 && s.dirty === true && n.dirty === 1, "revision advances and 'dirty' fires");
  ok(typeof s.doc.modified === 'string', 'the drawing is stamped as modified');

  ok(s.change(() => {}) === false, 'a change that does nothing returns false');
  ok(s.change(() => { sh(s, 'a').x = 10; }) === false, 'as does one that writes the value already there');
  ok(s.change(() => { sh(s, 'a').x = 99; sh(s, 'a').x = 10; }) === false, 'and one that changes a value and puts it back');
  ok(s.undoDepth === 1 && n.doc === 1 && s.revision === 1, 'none of those record a step, emit, or advance revision');

  s.change(() => { sh(s, 'a').y = 5; sh(s, 'c').fill = '#f00'; });
  ok(setOf(s.lastChange.ids) === 'a c' && s.lastChange.order === false, 'two items edited in one change: both named, nothing else');
  ok(s.undoDepth === 2 && n.doc === 2 && s.revision === 2, 'one step and one event for the two edits');
  ok(n.dirty === 1, "'dirty' fired once: it announces the mark changing, not every change");

  s.change(() => { s.page.shapes.push(rect('d', 0, 200)); });
  ok(setOf(s.lastChange.ids) === 'd' && s.lastChange.order === true, 'an add names the new item and counts as an order change');
  s.change(() => { removeItems(s.page, new Set(['c'])); });
  ok(setOf(s.lastChange.ids) === 'c' && s.lastChange.order === true, 'a remove names the removed item and counts as an order change');
  s.change(() => { restack(s.page, new Set(['a']), 'front'); });
  ok(s.lastChange.ids.size === 0 && s.lastChange.order === true, 'a pure restack names no item, only the order');
  s.change(() => { moveItems(s.page, new Set(['a']), 5, 5); });
  ok(setOf(s.lastChange.ids) === 'a ab' && s.lastChange.order === false, 'moving a shape names it and the edge whose end rode along, and no order change');
  ok(s.revision === 6 && n.doc === 6 && n.view === 0, "revision counts every change; a change never emits 'view'");

  s.setDirty(false);
  ok(n.dirty === 2 && s.revision === 6, 'clearing the mark fires dirty and leaves revision alone');
  s.change(() => { sh(s, 'a').x = 1; });
  ok(n.dirty === 3 && s.dirty, 'the next change marks it dirty again');
}

H('the gesture contract: edit in place, then change(() => {})');
{
  // Each case mutates the model directly, the way a drag does while it runs,
  // and only then tells the store. The store must find the difference.
  const drag = (s: Store, id: string, what: string): void => {
    const before = pj(s);
    const depth = s.undoDepth;
    sh(s, id).x += 50;
    sh(s, id).y -= 20;
    const after = pj(s);
    ok(s.change(() => {}) === true, `${what}: the in-place edit is seen`);
    ok(s.undoDepth === depth + 1 && setOf(s.lastChange.ids) === id && !s.lastChange.order, `${what}: one step, naming the dragged item`);
    ok(s.undo() === true && pj(s) === before, `${what}: undo restores the original`);
    ok(s.redo() === true && pj(s) === after, `${what}: redo brings the drag back`);
    s.undo();
  };

  drag(mk(), 'a', 'the very first change on a fresh store');

  {
    const s = mk();
    let added: Page | null = null;
    s.changeDoc(() => { added = addPage(s.doc, 'Second'); });
    s.openPage(added!.id);
    ok(s.page === added && s.page.shapes.length === 0, 'a page added with changeDoc is open and empty');
    // drawing a shape is a gesture too: it is put on the page, then announced
    s.page.shapes.push(rect('n', 5, 5));
    ok(s.change(() => {}) === true && setOf(s.lastChange.ids) === 'n' && s.lastChange.order, 'added page: a shape placed in place is seen as an add');
    ok(s.undo() && s.page.shapes.length === 0, 'added page: undo takes it off again');
    ok(s.redo() && order(s) === 'n', 'added page: redo puts it back');
    drag(s, 'n', 'added page');
  }
  {
    const s = mk();
    let added: Page | null = null;
    s.changeDoc(() => { added = addPage(s.doc); added.shapes.push(rect('born', 1, 1)); });
    s.openPage(added!.id);
    drag(s, 'born', 'a page added already holding a shape, first change on it');
  }
  {
    const s = mk();
    s.change(() => { sh(s, 'a').x = 500; });
    s.undo();
    drag(s, 'a', 'right after an undo');
    drag(s, 'b', 'right after an undo, a different item');
  }
  {
    const s = mk();
    s.change(() => { sh(s, 'a').x = 500; });
    s.undo();
    s.redo();
    drag(s, 'a', 'right after a redo');
  }
  {
    const s = mk();
    s.change(() => { sh(s, 'a').x = 500; });
    s.replaceDoc({ ...mkDoc([rect('r1', 1, 1), rect('r2', 2, 2)]), title: 'Replaced' });
    ok(!s.canUndo && !s.canRedo && s.undoBytes === 0, 'replaceDoc drops the history of the drawing it replaced');
    drag(s, 'r2', 'right after replaceDoc');
  }
  {
    const s = mk();
    s.changeDoc(() => { s.doc.pages[0].name = 'Renamed'; });
    drag(s, 'a', 'right after a page rename');
    s.undo();
    ok(s.page.name === 'Page 1', 'the rename is undone');
    drag(s, 'a', 'right after undoing a change to the page list');
    s.redo();
    drag(s, 'c', 'right after redoing a change to the page list');
  }
  {
    // A gesture may also take an item off the page or re-stack it in place.
    // The order before is then the order at the last commit, not the order
    // the page has when the store is told.
    const s = mk();
    const before = pj(s);
    s.page.shapes = s.page.shapes.filter((x) => x.id !== 'b');
    const gone = pj(s);
    ok(s.change(() => {}) === true && setOf(s.lastChange.ids) === 'b' && s.lastChange.order === true, 'an in-place removal is seen as a removal, with the order changed');
    ok(s.undo() && pj(s) === before, 'an in-place removal undoes to the original, the item back in its place');
    ok(s.redo() && pj(s) === gone, 'and redoes');
    s.undo();
    s.page.shapes.reverse();
    const flipped = pj(s);
    ok(s.change(() => {}) === true && s.lastChange.ids.size === 0 && s.lastChange.order === true, 'an in-place re-stack is seen as an order change');
    ok(s.undo() && pj(s) === before && s.redo() && pj(s) === flipped, 'and undoes and redoes');
    s.page.shapes.splice(1, 0, rect('mid', 3, 3));
    const withMid = pj(s);
    ok(s.change(() => {}) && s.undo() && pj(s) === flipped && s.redo() && pj(s) === withMid, 'an item placed in the middle in place comes back in the middle on redo');
  }
  {
    // two gestures in a row with nothing between: the second must be compared
    // with the state the first left, not with the state before both
    const s = mk();
    sh(s, 'a').x = 40;
    s.change(() => {});
    sh(s, 'a').x = 90;
    s.change(() => {});
    ok(s.undoDepth === 2, 'two drags in a row are two steps');
    s.undo();
    ok(sh(s, 'a').x === 40, 'undo of the second returns to where the first ended');
    s.undo();
    ok(sh(s, 'a').x === 0, 'undo of the first returns to the start');
  }
  {
    const s = mk();
    s.change(() => { sh(s, 'a').x = 1; }, 'nudge');
    drag(s, 'a', 'right after a keyed change');
  }
}

H('undo and redo are exact');
{
  const trip = (what: string, fn: (s: Store) => void, selAfterUndo: string, selAfterRedo: string): void => {
    const s = mk();
    const n = watch(s);
    const before = pj(s);
    ok(s.change(() => fn(s)) === true, `${what}: recorded`);
    const after = pj(s);
    const rev = s.revision;
    ok(before !== after, `${what}: the page changed`);
    ok(s.undo() === true && pj(s) === before, `${what}: after undo the page is byte for byte the page before`);
    ok(setOf(s.selection) === selAfterUndo, `${what}: undo selects what came back (${selAfterUndo || 'nothing'})`);
    ok(s.canRedo && !s.canUndo && s.revision === rev + 1, `${what}: undo is itself a change (revision advances), and can be redone`);
    ok(s.redo() === true && pj(s) === after, `${what}: after redo the page is byte for byte the page after`);
    ok(setOf(s.selection) === selAfterRedo, `${what}: redo selects what came back (${selAfterRedo || 'nothing'})`);
    ok(s.undo() && pj(s) === before && s.redo() && pj(s) === after && s.undo() && pj(s) === before, `${what}: and again, both ways`);
    ok(n.doc === 6 && n.view === 5, `${what}: every trip announces 'doc' and 'view'`);
    ok(s.undo() === false && pj(s) === before, `${what}: undo with nothing left returns false and changes nothing`);
  };
  trip('edit', (s) => { sh(s, 'b').x = 333; sh(s, 'b').text = 'new'; delete sh(s, 'b').xItem; }, 'b', 'b');
  trip('add', (s) => { s.page.shapes.push(rect('n', 9, 9)); }, '', 'n');
  trip('add in the middle', (s) => { s.page.shapes.splice(1, 0, rect('n', 9, 9)); }, '', 'n');
  trip('remove', (s) => { removeItems(s.page, new Set(['b'])); }, 'ab b', 'ab');
  trip('remove from the middle with its edge', (s) => { removeItems(s.page, new Set(['b', 'ab'])); }, 'ab b', '');
  trip('restack to front', (s) => { restack(s.page, new Set(['a']), 'front'); }, '', '');
  trip('restack to back', (s) => { restack(s.page, new Set(['ab', 'c']), 'back'); }, '', '');
  trip('a mix in one change', (s) => {
    sh(s, 'a').fill = '#0f0';
    removeItems(s.page, new Set(['c']));
    s.page.shapes.unshift(rect('n1', 1, 1));
    s.page.shapes.push(rect('n2', 2, 2));
    restack(s.page, new Set(['b']), 'front');
  }, 'a c', 'a n1 n2');
  trip('replace an item under the same id', (s) => { s.page.shapes[0] = { id: 'a', kind: 'ellipse', x: 1, y: 1, w: 5, h: 5 }; }, 'a', 'a');

  // a longer walk: every state on the way down is the state on the way back
  const s = mk();
  const states = [pj(s)];
  const steps: Array<() => void> = [
    () => { sh(s, 'a').x = 7; },
    () => { s.page.shapes.push(rect('n', 0, 0)); },
    () => { restack(s.page, new Set(['a']), 'front'); },
    () => { removeItems(s.page, new Set(['b'])); },
    () => { sh(s, 'n').text = 'hello'; moveItems(s.page, new Set(['a', 'c']), 3, 4); },
    () => { s.page.shapes.reverse(); },
  ];
  for (const f of steps) { s.change(f); states.push(pj(s)); }
  let exact = true;
  for (let i = steps.length - 1; i >= 0; i--) { s.undo(); if (pj(s) !== states[i]) exact = false; }
  ok(exact && !s.canUndo, 'six mixed steps undone one by one pass through each earlier state exactly');
  exact = true;
  for (let i = 1; i <= steps.length; i++) { s.redo(); if (pj(s) !== states[i]) exact = false; }
  ok(exact && !s.canRedo, 'and redone one by one pass through each later state exactly');

  // undo returns to the page the step was made on
  const t = mk();
  t.change(() => { sh(t, 'a').x = 77; });
  let p2: Page | null = null;
  t.changeDoc(() => { p2 = addPage(t.doc); });
  t.openPage(p2!.id);
  t.select(['whatever']);
  t.undo();
  t.undo();
  ok(t.pageId === 'p-1' && sh(t, 'a').x === 0 && setOf(t.selection) === 'a', 'undoing a step made on another page opens that page and selects what came back');
}

H('coalescing: a run of the same keyed change is one step');
{
  const s = mk();
  const start = pj(s);
  for (let i = 0; i < 40; i++) s.change(() => { sh(s, 'a').x += 1; }, 'nudge');
  ok(s.undoDepth === 1 && sh(s, 'a').x === 40, 'forty quick nudges are one step');
  s.change(() => { sh(s, 'b').y += 1; }, 'nudge');
  ok(s.undoDepth === 1, 'a nudge of another item with the same key joins too');
  const end = pj(s);
  ok(s.undo() && pj(s) === start, 'undo returns to the state before the first');
  ok(setOf(s.selection) === 'a b', 'and selects everything the run touched');
  ok(s.redo() && pj(s) === end, 'redo returns to the state after the last');

  const k = mk();
  k.change(() => { sh(k, 'a').x += 1; }, 'nudge');
  k.change(() => { sh(k, 'a').x += 1; }, 'resize');
  ok(k.undoDepth === 2, 'a different key does not join');
  k.change(() => { sh(k, 'a').x += 1; });
  ok(k.undoDepth === 3, 'a change with no key does not join a keyed one');
  k.change(() => { sh(k, 'a').x += 1; });
  ok(k.undoDepth === 4, 'two changes with no key do not join each other');
  k.change(() => { sh(k, 'a').x += 1; }, 'nudge');
  ok(k.undoDepth === 5, 'a keyed change does not join an unkeyed one before it');
  k.change(() => { sh(k, 'a').x += 1; }, 'nudge');
  ok(k.undoDepth === 5, 'but the next with the same key joins it');
  k.undo();
  ok(sh(k, 'a').x === 4, 'and undo of that pair goes back two nudges, no further');

  // The clock is the only thing that separates "one gesture" from "the same
  // key pressed again later", so it is driven here instead of slept on.
  const realNow = Date.now;
  try {
    let now = 1_000_000;
    Date.now = () => now;
    const c = mk();
    c.change(() => { sh(c, 'a').x += 1; }, 'nudge');
    now += 300;
    c.change(() => { sh(c, 'a').x += 1; }, 'nudge');
    ok(c.undoDepth === 1, 'the same key 300 ms later joins');
    now += 5000;
    c.change(() => { sh(c, 'a').x += 1; }, 'nudge');
    ok(c.undoDepth === 2, 'the same key five seconds later is a new step');
    c.undo();
    ok(sh(c, 'a').x === 2, 'whose undo leaves the earlier run in place');
  } finally { Date.now = realNow; }

  const p = mk();
  let p2: Page | null = null;
  p.changeDoc(() => { p2 = addPage(p.doc); p2.shapes.push(rect('z', 0, 0)); });
  p.change(() => { sh(p, 'a').x += 1; }, 'nudge');
  p.openPage(p2!.id);
  p.change(() => { sh(p, 'z').x += 1; }, 'nudge');
  ok(p.undoDepth === 3, 'the same key on another page does not join');

  const o = mk();
  o.change(() => { sh(o, 'a').x += 1; }, 'nudge');
  o.change(() => { sh(o, 'a').x += 1; restack(o.page, new Set(['a']), 'front'); }, 'nudge');
  ok(o.undoDepth === 2, 'a keyed change that also reorders is its own step');
  o.undo(); o.undo();
  ok(pj(o) === pj(mk()), 'and both undo cleanly');
}

H('changeDoc: the title and the page list');
{
  const s = mk();
  const n = watch(s);
  const d0 = dj(s);
  ok(s.changeDoc(() => {}) === false && s.undoDepth === 0 && n.doc === 0, 'a changeDoc that changes nothing records nothing');

  ok(s.changeDoc(() => { s.doc.title = 'New title'; }) === true && s.undoDepth === 1, 'a title change is one step');
  ok(s.lastChange.pageId === null && s.lastChange.full === true && n.doc === 1, 'announced as a full change with no page');
  const d1 = dj(s);
  ok(s.undo() && s.doc.title === 'T' && dj(s) === d0, 'undo restores the title');
  ok(s.redo() && s.doc.title === 'New title' && dj(s) === d1, 'redo sets it again');

  s.changeDoc(() => { s.doc.pages[0].name = 'Overview'; (s.doc.pages[0] as Obj).xPage = { grid: 8 }; });
  const d2 = dj(s);
  ok(s.undo() && s.doc.pages[0].name === 'Page 1' && !('xPage' in s.doc.pages[0]) && dj(s) === d1, 'undo restores a page name, and a page key this build does not know');
  ok(s.doc.pages[0].shapes.length === 4, 'the renamed page keeps its items through the undo');
  ok(s.redo() && s.doc.pages[0].name === 'Overview' && dj(s) === d2, 'redo renames it again');

  let p2: Page | null = null;
  s.changeDoc(() => { p2 = addPage(s.doc, 'Second'); });
  const p2id = p2!.id;
  const d3 = dj(s);
  ok(s.doc.pages.length === 2, 'a page is added');
  ok(s.undo() && s.doc.pages.length === 1 && dj(s) === d2, 'undo removes it');
  ok(s.redo() && s.doc.pages.length === 2 && s.doc.pages[1].id === p2id && dj(s) === d3, 'redo restores the same page, same id');

  // remove a page that has items on it
  s.openPage(p2id);
  s.change(() => { s.page.shapes.push(rect('x1', 1, 1), rect('x2', 2, 2, { xItem: [1] })); });
  s.select(['x1']);
  const d4 = dj(s);
  const pageJson = pj(s);
  ok(s.changeDoc(() => { removePage(s.doc, p2id); }) === true && s.doc.pages.length === 1, 'the page is removed');
  ok(s.pageId === 'p-1' && s.selection.size === 0, 'the open page moves to one that exists, and the selection is dropped');
  const d5 = dj(s);
  ok(s.undo() && s.doc.pages.length === 2 && dj(s) === d4, 'undo restores the page');
  ok(J(s.doc.pages[1]) === pageJson, 'WITH its items, byte for byte');
  ok(s.redo() && s.doc.pages.length === 1 && dj(s) === d5, 'redo removes it again');
  ok(s.undo() && J(s.doc.pages[1]) === pageJson, 'and a second undo still finds the items');
  s.openPage(p2id);
  s.undo();
  ok(s.page.shapes.length === 0 && s.pageId === p2id, 'the step before the removal (drawing on that page) still undoes on the restored page');
  s.redo();
  ok(J(s.doc.pages[1]) === pageJson, 'and redoes');

  // reorder pages
  const r = mk();
  r.changeDoc(() => { addPage(r.doc, 'B'); addPage(r.doc, 'C'); });
  const names = () => r.doc.pages.map((p) => p.name).join(' ');
  r.changeDoc(() => { r.doc.pages.reverse(); });
  ok(names() === 'C B Page 1' && r.undo() && names() === 'Page 1 B C' && r.doc.pages[0].shapes.length === 4, 'a page reorder undoes, items staying with their page');
  ok(r.redo() && names() === 'C B Page 1' && r.doc.pages[2].shapes.length === 4, 'and redoes');
}

H('changeDoc: an added page, drawn on, undone and redone loses nothing');
{
  const s = mk();
  const d0 = dj(s);
  let p2: Page | null = null;
  s.changeDoc(() => { p2 = addPage(s.doc, 'Second'); });
  const id = p2!.id;
  s.openPage(id);
  s.change(() => { s.page.shapes.push(rect('drawn', 5, 5, { text: 'kept' })); });
  s.change(() => { sh(s, 'drawn').x = 50; });
  const full = dj(s);
  const drawnPage = pj(s);
  ok(s.undo() && s.undo() && s.page.shapes.length === 0, 'the two drawing steps are undone first');
  ok(s.undo() && s.doc.pages.length === 1 && dj(s) === d0 && s.pageId === 'p-1', 'then the add: the drawing is as it began');
  ok(s.redo() && s.doc.pages.length === 2 && s.doc.pages[1].id === id && s.doc.pages[1].shapes.length === 0, 'redo restores the added page');
  ok(s.redo() && s.pageId === id && order(s) === 'drawn', 'redo of the first drawing step lands on it');
  ok(s.redo() && pj(s) === drawnPage && dj(s) === full, 'and after the last redo nothing drawn on it is lost');
  ok(!s.canRedo, 'with nothing left to redo');

  // the same walk, twice more: a stash that was good for one trip only would
  // lose the items on the second
  for (let i = 0; i < 2; i++) { s.undo(); s.undo(); s.undo(); s.redo(); s.redo(); s.redo(); }
  ok(dj(s) === full, 'two more full round trips leave it the same');

  // a gesture on the page that came back
  sh(s, 'drawn').y = 300;
  ok(s.change(() => {}) && s.undo() && pj(s) === drawnPage, 'a drag on the page redo brought back is recorded and undoes');
}

H('a new change clears redo; a locked copy refuses everything');
{
  const s = mk();
  s.change(() => { sh(s, 'a').x = 1; });
  s.change(() => { sh(s, 'a').x = 2; });
  s.undo();
  ok(s.canRedo, 'after an undo there is something to redo');
  const bytes = s.undoBytes;
  // the new step is the same size as the one it replaces (one digit for one
  // digit), so the bytes held must come out equal
  s.change(() => { sh(s, 'a').x = 9; });
  ok(!s.canRedo && s.redo() === false, 'a new change clears redo');
  ok(sh(s, 'a').x === 9 && s.undoDepth === 2, 'and the drawing is the new branch');
  ok(s.undoBytes === bytes, 'the dropped redo step no longer counts toward the memory held');
  s.undo();
  s.changeDoc(() => { s.doc.title = 'X'; });
  ok(!s.canRedo, 'a changeDoc clears redo too');
  s.undo(); s.undo();
  s.change(() => {});
  ok(s.canRedo, 'a change that changes nothing leaves redo alone');

  const r = mk();
  r.change(() => { sh(r, 'a').x = 1; });
  r.change(() => { sh(r, 'a').x = 2; });
  r.undo();
  const n = watch(r);
  const before = J(r.doc);
  const rev = r.revision;
  r.readOnly = true;
  let ran = 0;
  ok(r.change(() => { ran++; sh(r, 'a').x = 500; }) === false && ran === 0, 'readOnly: change is refused without running its function');
  ok(r.changeDoc(() => { ran++; r.doc.title = 'no'; }) === false && ran === 0, 'readOnly: changeDoc is refused without running its function');
  ok(r.canUndo && r.undo() === false, 'readOnly: undo is refused though there is a step');
  ok(r.canRedo && r.redo() === false, 'readOnly: redo is refused though there is a step');
  ok(J(r.doc) === before && r.revision === rev && n.doc === 0 && n.dirty === 0 && r.undoDepth === 1, 'readOnly: nothing moved, nothing was announced, the history is intact');
  r.readOnly = false;
  ok(r.redo() && sh(r, 'a').x === 2, 'unlocked, the history is where it was left');
}

H('undo stores changes, not documents');
{
  const N = 5000;
  const shapes: Item[] = [];
  for (let i = 0; i < N; i++) shapes.push(rect(`s${i}`, (i % 100) * 120, Math.floor(i / 100) * 80, { text: `Shape ${i}`, fill: '#FFFFFF', stroke: '#1E2A3A' }));
  const s = mk(shapes);
  const original = pj(s);
  const pageBytes = original.length;
  const target = 's2500';
  const times: number[] = [];
  let recorded = true;
  for (let i = 0; i < 200; i++) {
    const t0 = performance.now();
    if (!s.change(() => { sh(s, target).x += 1; })) recorded = false;
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  ok(recorded && s.undoDepth === 200, '200 moves of one shape on a 5,000-shape page are 200 steps');
  const kb = (s.undoBytes / 1024).toFixed(1);
  ok(s.undoBytes < 200 * 1024, `the history holds ${s.undoBytes} bytes (${kb} KB), under 200 KB`);
  ok(s.undoBytes < pageBytes / 4, `which is a fraction of ONE copy of the page (${(pageBytes / 1024).toFixed(0)} KB); 200 snapshots would be ${(200 * pageBytes / 1024 / 1024).toFixed(0)} MB`);
  console.log(`        report only: one change on a ${N}-shape page takes ${times[100].toFixed(2)} ms median, ${times[199].toFixed(2)} ms worst of 200`);
  const moved = pj(s);
  let all = true;
  for (let i = 0; i < 200; i++) if (!s.undo()) all = false;
  ok(all && !s.canUndo, 'all 200 undo');
  ok(pj(s) === original, 'and the page equals the original, byte for byte');
  for (let i = 0; i < 200; i++) s.redo();
  ok(pj(s) === moved && sh(s, target).x === (2500 % 100) * 120 + 200, 'all 200 redo to the moved page');
}

H('the step cap');
{
  const s = mk();
  for (let i = 0; i < 350; i++) s.change(() => { sh(s, 'a').x = i + 1; });
  ok(s.undoDepth <= 300, `after 350 steps the depth is ${s.undoDepth}, at or below 300`);
  ok(s.undoDepth === 300, 'and it keeps as many as the cap allows');
  const bytes = s.undoBytes;
  ok(s.undo() && sh(s, 'a').x === 349, 'undo still works at the cap');
  let n = 1;
  while (s.undo()) n++;
  ok(n === 300 && sh(s, 'a').x === 50, 'the 300 newest steps undo; the 50 oldest were let go, so the walk stops at step 50');
  ok(s.undoBytes === bytes, 'memory counted is the steps held, whichever stack they are on');
  while (s.redo()) n--;
  ok(n === 0 && sh(s, 'a').x === 350, 'and all 300 redo');
  s.change(() => { sh(s, 'a').x = 0; });
  ok(s.undoDepth === 300, 'one more step at the cap stays at the cap');
}

H('what undo never moves');
{
  const future = { nested: [1, 2] };
  const doc = { ...mkDoc(), docId: 'who-i-am', readonly: false, template: true, xFuture: future, collab: { room: 'r' } } as DrawDoc;
  const collab = doc.collab;
  const s = new Store(doc);
  const same = (): boolean => s.doc === doc && s.doc.docId === 'who-i-am' && s.doc.readonly === false && s.doc.template === true
    && s.doc.xFuture === future && J(future) === '{"nested":[1,2]}' && s.doc.collab === collab && s.doc.format === FORMAT
    && s.doc.version === VERSION && s.doc.router === ROUTER;
  ok(same(), 'the store holds the drawing it was given');
  let p2: Page | null = null;
  s.change(() => { sh(s, 'a').x = 5; });
  s.changeDoc(() => { s.doc.title = 'Two'; });
  s.changeDoc(() => { p2 = addPage(s.doc); });
  s.openPage(p2!.id);
  s.change(() => { s.page.shapes.push(rect('q', 0, 0)); });
  s.changeDoc(() => { removePage(s.doc, 'p-1'); });
  ok(same(), 'after edits, a title change, a page added and a page removed: identity and mode untouched');
  let held = true;
  while (s.undo()) if (!same()) held = false;
  ok(held && s.doc.title === 'T' && s.doc.pages.length === 1, 'through every undo, down to the start');
  while (s.redo()) if (!same()) held = false;
  ok(held && s.doc.title === 'Two' && s.doc.pages.length === 1 && s.doc.pages[0].id === p2!.id, 'and through every redo, back to the end');
  for (let i = 0; i < 3; i++) { s.undo(); s.undo(); s.redo(); s.undo(); s.redo(); s.redo(); if (!same()) held = false; }
  ok(held, 'and through a mixed walk back and forth');
  // Even a step that recorded a different identity cannot bring it back: steps
  // hold the title, the page list and items, and nothing else.
  s.change(() => { sh(s, 'q').x = 9; });
  (s.doc as Obj).docId = 'changed-by-something-else';
  s.undo();
  ok(s.doc.docId === 'changed-by-something-else', 'undo does not write docId at all, in either direction');
}

H('one lock for every way a whole drawing comes in');
{
  const newer: Array<[string, Obj]> = [['router', { router: ROUTER + 1 }], ['version', { version: VERSION + 1 }]];
  for (const [what, over] of newer) {
    const doc = { ...mkDoc(), ...over } as DrawDoc;
    const opened = new Store(doc);
    const was = dj(opened);
    opened.change(() => { sh(opened, 'a').x = 99; });
    opened.changeDoc(() => { opened.doc.title = 'no'; });
    ok(frozenBy(doc) === what && opened.frozen === what && opened.readOnly && !opened.canUndo && dj(opened) === was, `opening a drawing with a newer ${what} locks it`);

    const s = mk();
    s.change(() => { sh(s, 'a').x = 7; });
    const before = dj(s), undo = s.undoDepth, rev = s.revision;
    const took = s.replaceDoc(JSON.parse(J(doc)) as DrawDoc);
    ok(took === false && dj(s) === before && s.undoDepth === undo && s.revision === rev && !s.readOnly, `a drawing with a newer ${what} cannot replace the open one: nothing moves, not even undo`);
    ok(gateRestored(J(doc), s.doc) === null && gateRestored(J(mkDoc()), s.doc) !== null, `a kept copy with a newer ${what} is not offered, and one of ours is`);
  }
  const s = mk();
  ok(s.replaceDoc({ ...mkDoc(), router: 1 } as DrawDoc) === true && s.doc.router === 1 && !s.readOnly, 'an older drawing still replaces, and keeps its own rules');
  ok(new Store({ ...mkDoc(), readonly: true } as DrawDoc).readOnly, 'a reading copy is still locked');
  const none = parseDoc(J({ ...mkDoc(), router: undefined }));
  ok(none.ok && none.doc.router === 1 && emptyDoc().router === NEW_ROUTER && NEW_ROUTER === 2, 'a file that names no rules has rule set 1, and a new drawing has 2');
}

H('re-routing is one step');
{
  const s = new Store({ ...mkDoc(), router: 1 } as DrawDoc);
  s.change(() => { sh(s, 'a').x = 5; });
  const was = dj(s), depth = s.undoDepth;
  s.changeDoc(() => { s.doc.router = NEW_ROUTER; });
  const now = dj(s);
  ok(s.doc.router === 2 && s.undoDepth === depth + 1 && s.lastChange.full, 'it is one step, and everything is drawn again');
  s.undo();
  ok(s.doc.router === 1 && dj(s) === was, 'undo puts the old rules back, and nothing else');
  s.redo();
  ok(s.doc.router === 2 && dj(s) === now, 'redo takes the new ones');
  s.changeDoc(() => { s.doc.title = 'Later'; });
  s.undo();
  ok(s.doc.router === 2, 'undoing a later step leaves the rules alone');
}

console.log(`\ntest-draw-store: ${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}`);
if (failures) process.exit(1);
