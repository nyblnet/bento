// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Bring the page up to date with the document by changing only what changed.
//
// renderBody (render.ts) replaces the whole paper. That is right after an edit of
// mine, which knows where to put the cursor back. A collaborator's edit has no
// business touching a paragraph it did not change: the cursor in it, a selection
// being dragged over it, a menu hanging from it and the reader's place on the page
// all belong to elements, and die with them. So this one keeps every element whose
// block is the same, and moves none it does not have to.

import { groupBlocks, renderBlock, renderBody, renderTable, blockHtml, numberNotes } from './render.ts';
import { numberXrefs } from './xref.ts';
import { paintCitations } from './cite.ts';
import { fillFields } from './fields.ts';
import { sectionSettings } from './sections.ts';
import { ensureStyleSheet } from './docstyles.ts';
import type { Block, TypeDoc } from './model.ts';

/** What the page shows, against what the document says. */
export interface Drawn {
  /** the blocks as they are on the page */
  shown: ReadonlyMap<string, string>;
  /** doc-level fields that differ */
  fields: Iterable<string>;
  /** the blocks that differ, where that is known; else each is compared */
  changed?: { has(id: string): boolean };
  /** and whether any stands in another place */
  moved?: boolean;
}

/** Fields no paragraph's markup is made from. Any other one redraws the paper. */
const QUIET = new Set(['title', 'comments', 'signatures', 'footnotes', 'docId', 'modified', 'track', 'readonly', 'template']);
const HEAD = new Set(['h1', 'h2', 'h3']);
const ATOMS = 'sup.t-note, span.t-xref, span.t-cap-num, span.t-cite, span[data-field]';

type Node_ = { block: Block } | { tag: 'ul' | 'ol'; kids: Node_[] } | { rows: Block[][]; head: boolean };

function tree(body: readonly Block[]): Node_[] {
  const root: Node_[] = [], stack: Node_[][] = [root];
  for (const tok of groupBlocks(body)) {
    const top = stack[stack.length - 1];
    if (tok.t === 'open') { const kids: Node_[] = []; top.push({ tag: tok.kind, kids }); stack.push(kids); }
    else if (tok.t === 'close') stack.pop();
    else if (tok.t === 'table') top.push({ rows: tok.rows, head: tok.head });
    else top.push({ block: tok.block });
  }
  return root;
}

const firstId = (n: Node_): string => ('block' in n ? n.block.id : 'rows' in n ? n.rows[0][0].id : firstId(n.kids[0]));

/** Returns true when the paper was redrawn whole after all. */
export function patchBody(doc: TypeDoc, host: HTMLElement, drawn: Drawn): boolean {
  const fields = [...drawn.fields];
  if (fields.some(f => !QUIET.has(f))) { renderBody(doc, host); return true; }

  const els = new Map<string, HTMLElement>();
  for (const el of host.querySelectorAll<HTMLElement>('[data-id]')) if (!els.has(el.dataset.id!)) els.set(el.dataset.id!, el);
  const ids = new Set<string>();
  const redraw = new Set<string>();
  let outline = false, toc = false;                 // did the headings change; is there a contents list
  for (const b of doc.body) {
    ids.add(b.id);
    if (b.kind === 'toc') toc = true;
    const was = drawn.shown.get(b.id);
    if ((drawn.changed ? !drawn.changed.has(b.id) : was === JSON.stringify(b)) && els.has(b.id)) continue;
    redraw.add(b.id);
    if (HEAD.has(b.kind) || (was !== undefined && HEAD.has((JSON.parse(was) as Block).kind))) outline = true;
  }
  // The same blocks in another order: notes, headings and references are counted anew.
  const moved = drawn.changed ? !!drawn.moved : [...drawn.shown.keys()].filter(id => ids.has(id)).join() !== doc.body.filter(b => drawn.shown.has(b.id)).map(b => b.id).join();
  if (moved) outline = true;
  let gone = false;
  for (const [id, was] of drawn.shown) if (!ids.has(id)) { gone = true; if (HEAD.has((JSON.parse(was) as Block).kind)) outline = true; }
  if (outline) {
    // a heading's number and the contents list come from the other headings
    const numbered = sectionSettings(doc).numbered;
    if (numbered || toc) for (const b of doc.body) if (b.kind === 'toc' || (numbered && HEAD.has(b.kind))) redraw.add(b.id);
  }
  if (redraw.size) ensureStyleSheet(doc);

  let atoms = gone || outline || fields.includes('title');      // a field can show the title
  const fresh = (b: Block): HTMLElement => {
    const el = renderBlock(b, doc);
    if (!atoms && el.querySelector(ATOMS)) atoms = true;
    return el;
  };
  // The common case by far, somebody typing: the same blocks in the same places, a few
  // with other words. Nothing needs to be put in order.
  const placed = (b: Block) => `${b.kind}|${b.level ?? ''}|${JSON.stringify(b.cell ?? null)}`;
  if (!gone && !outline && [...redraw].every(id => {
    const was = drawn.shown.get(id), b = was && doc.body.find(x => x.id === id);
    return !!b && els.has(id) && placed(JSON.parse(was) as Block) === placed(b);
  }) && (!drawn.changed || !drawn.moved)) {
    if (!drawn.changed) { const now = doc.body.map(b => b.id).join(); if (now !== [...drawn.shown.keys()].join()) return whole(); }
    for (const id of redraw) {
      const el = els.get(id)!, b = doc.body.find(x => x.id === id)!;
      if (el.querySelector(ATOMS)) atoms = true;
      if (b.kind === 'cell') { el.innerHTML = blockHtml(b); if (el.querySelector(ATOMS)) atoms = true; }
      else el.replaceWith(fresh(b));
    }
    derive();
    return false;
  }
  return whole();

  function whole(): boolean {
  const used = new Set<Node>();

  /** Make `parent` hold exactly `want`, in order. */
  const settle = (parent: Element, want: Node_[]): void => {
    const next: Element[] = want.map(n => {
      if ('block' in n) {
        const old = els.get(n.block.id);
        if (old && old.tagName !== 'TD' && old.tagName !== 'TH' && !redraw.has(n.block.id)) return old;
        if (old?.querySelector(ATOMS)) atoms = true;
        return fresh(n.block);
      }
      if ('rows' in n) return table(n);
      // the list its first item is in already, when nobody took that one
      const at = els.get(firstId(n))?.closest<HTMLElement>(n.tag);
      let list: HTMLElement | null = at && !used.has(at) && host.contains(at) ? at : null;
      // an item that is first here can sit deeper in the old page: its outermost list then
      while (list && list.parentElement !== parent && list.parentElement?.closest('ul, ol')) {
        const up: HTMLElement | null = list.parentElement.closest<HTMLElement>(n.tag);
        list = up && !used.has(up) ? up : null;
      }
      const el: HTMLElement = list ?? document.createElement(n.tag);
      used.add(el);
      settle(el, n.kids);
      return el;
    });
    // First out what goes, so what stays need not be moved to make the order right.
    const keep = new Set<Element>(next);
    const swap: Element[] = [];
    for (const c of Array.from(parent.childNodes)) if (!keep.has(c as Element)) swap.push(c as Element);
    for (const c of swap) c.remove();
    let at: ChildNode | null = parent.firstChild;
    // the longest run that is in order already is never touched
    const stay = inOrder(next.filter(e => e.parentElement === parent), parent);
    for (const e of next) {
      while (at && !stay.has(at as Element) && at !== e) at = at.nextSibling;
      if (e === at) { at = at.nextSibling; continue; }
      if (stay.has(e)) { at = e.nextSibling; continue; }
      parent.insertBefore(e, at);
    }
  };

  const table = (n: { rows: Block[][]; head: boolean }): Element => {
    const cells = n.rows.flat(), old = els.get(cells[0].id)?.closest('table') ?? null;
    const cols = n.rows[0].length;
    // The same grid as the one drawn: change the cells that differ, in place.
    const drawnCells = old ? Array.from(old.querySelectorAll<HTMLElement>('[data-id]')) : [];
    const grid = old && !used.has(old) && drawnCells.length === cells.length
      && cells.every((c, i) => drawnCells[i].dataset.id === c.id)
      && old.rows[0]?.cells.length === cols && !!old.tHead === n.head;
    if (!grid) { atoms = true; return renderTable(n.rows, n.head); }
    used.add(old);
    cells.forEach((c, i) => {
      if (!redraw.has(c.id)) return;
      if (drawnCells[i].querySelector(ATOMS)) atoms = true;
      drawnCells[i].innerHTML = blockHtml(c);
      if (drawnCells[i].querySelector(ATOMS)) atoms = true;
    });
    return old;
  };

  settle(host, tree(doc.body));
  derive();
  return false;
  }

  function derive(): void {
    if (!atoms) return;
    numberNotes(host, doc);
    numberXrefs(host, doc);
    paintCitations(host, doc);
    fillFields(host, doc);
  }
}

/** The largest set of `els` that already stand in this order under `parent`. */
function inOrder(els: Element[], parent: Element): Set<Element> {
  const at = new Map(Array.from(parent.children).map((c, i) => [c, i]));
  const seq = els.map(e => at.get(e)!);
  const tails: number[] = [], prev: number[] = [];
  seq.forEach((v, i) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (seq[tails[m]] < v) lo = m + 1; else hi = m; }
    prev[i] = lo ? tails[lo - 1] : -1;
    tails[lo] = i;
  });
  const out = new Set<Element>();
  for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = prev[k]) out.add(els[k]);
  return out;
}
