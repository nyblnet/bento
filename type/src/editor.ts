// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The editing loop.
//
// The browser lays out and the browser moves the caret; this file owns the
// MODEL. Three rules keep that honest:
//
//  1. THE CARET IS A MODEL POSITION — (block id, offset into that block's
//     text) — never a DOM position. Forced by measurement: with hyphenation on
//     the renderer inserts characters, so any address in rendered space drifts
//     (working/type-spike/RESULTS.md, C3). Footnote markers are skipped when
//     counting, for the same reason.
//  2. STRUCTURAL EDITS ARE INTERCEPTED. Splitting a paragraph and merging two
//     are done in the model and re-rendered, not left to contentEditable — the
//     browser's version invents elements with no id, and an id it invented is
//     a paragraph the redline cannot align.
//  3. UNDO IS OURS. The browser's contentEditable undo knows nothing about the
//     model, so it is suppressed and every ⌘Z goes through the store.

import { renderBody, renderBlock, readBlock, isNoteAtom, TAG } from './render.ts';
import { fillFields } from './fields.ts';
import { toggleMark, activeAt, setFont, fontAcross, normalize, type Mark, type MarkType, type FontAttrs } from './inline.ts';
import { isList, uid, spliceText, MAX_LIST_LEVEL, type Block, type TypeDoc } from './model.ts';
import type { Store } from './store.ts';
import { commentsOnEdit, commentsOnSplit, commentsOnMerge } from './comments.ts';
import { knownAuthor } from './comments.ts';
import { tracking, trackEdit, asTyped, editSpan, caretAfter } from './track.ts';
import { patchBody } from './patch.ts';
import { shift, type Pos, type RemoteChange, type Visit } from './follow.ts';
import { readTransfer, accepted, copiedCells, toClipboard, CLIP_MIME, type Frag } from './paste.ts';

export interface Caret {
  id: string; at: number; to?: number;
  /** the paragraph this was in is gone; the place is only the nearest one left */
  gone?: boolean;
}

/** Both ends of a selection in the document, in order. */
interface Ends { a: Pos; b: Pos; collapsed: boolean }

/** The kinds a paragraph style moves between (the bar's style picker). */
const RESTYLED: ReadonlySet<Block['kind']> = new Set(['para', 'h1', 'h2', 'h3', 'quote', 'ul', 'ol']);

export class Editor {
  readonly host: HTMLElement;
  readonly store: Store;
  /** fires after the model changed and the DOM was reconciled */
  onChange: (() => void) | null = null;
  /** fires when a peer deleted the paragraph being typed in, and what was typed was kept */
  onKept: (() => void) | null = null;
  /** fires when a paste had a picture that cannot go where it was pasted */
  onLeftOut: (() => void) | null = null;
  /** fires when a remote change had to be corrected here (#keep): the session does not
   *  listen while it applies one, so it has to be told that there is something to send */
  onCorrected: (() => void) | null = null;
  /** the sync engine's clock, for telling what was typed on this visit (follow.ts) */
  clock: () => number = () => 0;
  /** fires when the caret moves, so a toolbar can show what is active */
  onSelection: ((marks: Set<MarkType>) => void) | null = null;

  constructor(host: HTMLElement, store: Store) {
    this.host = host;
    this.store = store;
    // Editable only while the copy may write — and kept in step with the store,
    // because a receive-only copy can arrive AFTER boot (see Store.locked).
    const follow = () => { host.contentEditable = store.locked ? 'false' : 'true'; };
    follow();
    store.on(follow);
    host.spellcheck = true;
    this.render();
    host.addEventListener('beforeinput', this.#beforeInput);
    host.addEventListener('input', this.#input);
    host.addEventListener('keydown', this.#keydown);
    host.addEventListener('paste', this.#paste);
    host.addEventListener('copy', this.#copy);
    host.addEventListener('cut', this.#cut);
    host.addEventListener('dragstart', this.#dragstart);
    document.addEventListener('selectionchange', this.#selectionChange);
    host.addEventListener('compositionstart', this.#compose);
    host.addEventListener('compositionend', this.#compose);
    host.addEventListener('mousedown', this.#press);
    for (const k of ['mouseup', 'dragend', 'drop', 'blur']) addEventListener(k, this.#unpress, true);
    for (const k of ['mousemove', 'keydown']) addEventListener(k, this.#over, true);
    host.addEventListener('blur', this.#over);
  }

  render(): void {
    this.#behind = null;
    renderBody(this.store.doc, this.host);
  }

  // ─────────────────────────────────────────────────── somebody else's edit

  /**
   * Places the app is holding: every caret handed out by caret() that something
   * still refers to (an open menu, a dialog, the last caret before the chrome took
   * the focus), and every pin(). They are moved along with the text, so what is
   * done with one later lands where it was meant to.
   */
  #held: WeakRef<Caret>[] = [];
  #hold(c: Caret): Caret {
    if (this.#held.length > 200) this.#held = this.#held.filter(r => r.deref());
    this.#held.push(new WeakRef(c));
    return c;
  }
  /** A place that follows the text for as long as the object is kept. */
  pin(id: string, at: number, to?: number): Caret { return this.#hold(to === undefined ? { id, at } : { id, at, to }); }

  /** The same for a stretch of text a dialog is going to act on. */
  range(id: string, from: number, to: number): { readonly id: string; readonly from: number; readonly to: number } {
    const p = this.pin(id, from, to);
    return { get id() { return p.id; }, get from() { return p.at; }, get to() { return p.to!; } };
  }

  /** Letters moved after the words around them just now, and the block they were in. */
  #carried: { block: string; text: string; t: number }[] = [];
  /** The paragraph last kept from a deletion, and which one it was kept from. */
  #rescued: { from: string; id: string; text: string } | null = null;
  /** Where the person is, since when, and what the block said then. */
  #visit: Visit | null = null;
  #place: Caret | null = null;
  #arrive(id: string): void {
    if (this.#visit?.id === id) return;
    this.#visit = { id, since: this.clock(), text: this.store.block(id)?.text ?? '' };
  }
  /** I write at `p`, in the document, now. `selectionchange` says where I am too, but on a busy
   *  machine only after several letters, and until then nobody would look after them (#keep). */
  #writing(p: Pos): void {
    this.#place = this.#hold({ id: p.id, at: p.at });
    this.#arrive(p.id);
  }

  /** The engine's clock before each of the last few seconds' letters. */
  #typed: { t: number; clock: number }[] = [];
  #justNow(ms = 4000): number {
    const now = Date.now();
    this.#typed = this.#typed.filter(x => now - x.t < 4000);
    return this.#typed.find(x => now - x.t < ms)?.clock ?? Infinity;
  }

  /** The blocks in which places must be followed letter by letter. */
  near(): Set<string> {
    const out = new Set<string>();
    for (const p of this.#ends() ?? []) out.add(p.id);
    if (this.#behind) for (const list of this.#behind.at.values()) for (const p of list) out.add(p.id);
    if (this.#visit) out.add(this.#visit.id);
    for (const r of this.#held) { const c = r.deref(); if (c) out.add(c.id); }
    // the block before one can take its text in (a join)
    const body = this.store.doc.body;
    for (const id of [...out]) { const i = body.findIndex(b => b.id === id); if (i > 0) out.add(body[i - 1].id); }
    return out;
  }

  /** Both ends of the selection as they were made, as the page shows them. */
  #ends(): [Pos, Pos] | null {
    const sel = getSelection();
    if (!sel?.rangeCount || !sel.anchorNode || !sel.focusNode) return null;
    if (!this.host.contains(sel.anchorNode) || !this.host.contains(sel.focusNode)) return null;
    const back = !!(sel.anchorNode.compareDocumentPosition(sel.focusNode) & Node.DOCUMENT_POSITION_PRECEDING);
    const a = this.#resolve(sel.anchorNode, sel.anchorOffset, back ? 'end' : 'start');
    const f = sel.isCollapsed ? a : this.#resolve(sel.focusNode, sel.focusOffset, back ? 'start' : 'end');
    return a && f ? [a, f] : null;
  }

  /**
   * The page, while it must stand still: the browser is composing a character in it
   * (Japanese, a dead key), or a selection is being dragged. Touching the text under
   * either ends it. The document goes on taking everybody's edits; `at` says, for
   * every place in a block being written in, where it is in the document by now.
   * Null while the page shows the document as it is.
   */
  #behind: { shown: Map<string, string>; fields: Set<string>; at: Map<string, Pos[]> } | null = null;
  #composing = false;
  #pressed = false;

  /**
   * It must also end when its end is never told: a button let go outside the window, a
   * composition the browser dropped. Whatever shows that it is over ends it (`#over`),
   * and if nothing at all happens, time does.
   */
  #limit: ReturnType<typeof setTimeout> | undefined;
  #over = (e?: Event): void => {
    if (!this.#composing && !this.#pressed) return;
    const mouse = e instanceof MouseEvent, key = e instanceof KeyboardEvent;
    if (mouse && e.buttons & 1) { this.#watch(); return; }
    if (key && (e.isComposing || e.keyCode === 229)) { this.#watch(); return; }
    if (!mouse) this.#composing = false;
    if (!key) this.#pressed = false;
    setTimeout(this.#catchUp, 0);
  };
  #watch(): void {
    clearTimeout(this.#limit);
    this.#limit = setTimeout(() => this.#over(), this.#composing ? 60_000 : 10_000);
  }

  #compose = (e: Event): void => {
    this.#composing = e.type === 'compositionstart';
    this.#watch();
    if (!this.#composing) setTimeout(this.#catchUp, 0);     // after the browser's own last input event
  };
  #press = (e: MouseEvent): void => { if (e.button === 0) { this.#pressed = true; this.#watch(); } };
  #unpress = (e: Event): void => {
    if (!this.#pressed || (e.type === 'blur' && e.target !== window)) return;
    this.#pressed = false;
    setTimeout(this.#catchUp, 0);                           // after the click has placed the caret
  };

  /** Follow the places of a block the page shows, from now on. */
  #track(id: string): Pos[] {
    const b = this.#behind!;
    let list = b.at.get(id);
    if (!list) {
      const json = b.shown.get(id), text = json === undefined ? '' : (JSON.parse(json) as Block).text;
      b.at.set(id, list = Array.from({ length: text.length + 1 }, (_, at) => ({ id, at })));
    }
    return list;
  }

  /** From a place on the page to the same place in the document. */
  #real(p: Pos): Pos {
    const b = this.#behind;
    if (!b) return p;
    const list = b.at.get(p.id);
    if (list) return { ...list[Math.min(p.at, list.length - 1)] };
    // a block nobody was in when the page stopped: compare what it shows with what it says
    const was = b.shown.get(p.id), now = this.store.block(p.id);
    if (!was || !now) return p;
    return { id: p.id, at: shift((JSON.parse(was) as Block).text, now.text, p.at) };
  }

  /**
   * A collaborator's edit is in the document. Bring the page up to date around the
   * person working in it: the selection stays between the same letters, the text in
   * front of them stays where it is on the screen, and nothing they have open
   * notices. Without a change to go by (a picture's bytes arrived), all of it is drawn.
   */
  applyRemote(change?: RemoteChange): void {
    const ends = this.#ends();
    if (!change) {
      if (this.#composing || this.#pressed) { this.#stop(null); this.#behind!.fields.add('assets'); return; }
      const now = ends?.map(p => this.#real(p)) as [Pos, Pos] | undefined;
      this.#steady(now, () => this.render());
      return;
    }
    // as long as a letter may take to reach them; a sentence older than that they saw,
    // and where they left it is where it belongs
    change.just = this.#justNow(1500);
    if (this.#visit) this.#keep(change, this.#visit);
    const was = this.#visit, typed = was && this.#place && (change.removed.has(was.id) || change.edited.has(was.id)) ? change.typed(was) : [];
    for (const r of this.#held) {
      const c = r.deref();
      if (!c) continue;
      if (!change.kept.has(c.id) && change.goneFrom(c)) c.gone = true;
      const from = change.map(c, c.to !== undefined && c.to !== c.at);
      if (c.to !== undefined) { const to = change.map({ id: c.id, at: c.to }); c.to = to.id === from.id ? to.at : from.at; }
      c.id = from.id; c.at = from.at;
    }
    // still the same visit, wherever the cursor went with the words
    if (this.#visit && this.#place && this.#visit.id !== this.#place.id) {
      const id = this.#place.id, kept = change.kept.has(was!.id) && this.#rescued?.id === id;
      const brought = kept ? [] : typed.flatMap(([a, b]) => {
        const from = change.map({ id: was!.id, at: a }, true), to = change.map({ id: was!.id, at: b });
        return from.id === id && to.id === id && to.at > from.at ? [this.pin(id, from.at, to.at)] : [];
      });
      this.#visit = { ...this.#visit, id, text: this.store.block(id)?.text ?? '', brought };
    }

    if (this.#behind || this.#composing || this.#pressed) {
      this.#stop(change);
      for (const f of change.fields) this.#behind!.fields.add(f);
      for (const p of ends ?? []) if (!this.#behind!.at.has(p.id)) this.#track(p.id);
      for (const [id, list] of this.#behind!.at) this.#behind!.at.set(id, list.map(p => change.map(p)));
      if (!this.#composing && !this.#pressed) this.#catchUp();
      return;
    }
    const now = ends ? this.#mapEnds(ends, change) : undefined;
    this.#steady(now, () => { patchBody(this.store.doc, this.host, {
      shown: change.before.json, fields: change.fields, moved: change.moved || change.added.size > 0,
      changed: { has: id => change.touched(id) },
    }); });
  }

  #mapEnds([a, f]: [Pos, Pos], change: RemoteChange): [Pos, Pos] {
    const i = (p: Pos) => change.before.order.indexOf(p.id);
    const order = a.id === f.id ? a.at - f.at : i(a) - i(f);
    return [change.map(a, order < 0), change.map(f, order > 0)];
  }

  /** From a place in the document to the same place on a page that is behind. */
  #onPage(p: Pos): Pos {
    const b = this.#behind;
    if (!b) return p;
    for (const [id, list] of b.at) {
      const at = list.findIndex(x => x.id === p.id && x.at === p.at);
      if (at >= 0) return { id, at };
    }
    const was = b.shown.get(p.id), now = this.store.block(p.id);
    return was && now ? { id: p.id, at: shift(now.text, (JSON.parse(was) as Block).text, p.at) } : p;
  }

  /** The page stops following the document: remember what it shows. */
  #stop(change: RemoteChange | null): void {
    this.#behind ??= {
      shown: new Map(change?.before.json ?? this.store.doc.body.map(b => [b.id, JSON.stringify(b)])),
      fields: new Set(), at: new Map(),
    };
  }

  /**
   * For what rewrites a paragraph's markup without changing its text (micro.ts): the
   * selection is the same afterwards, whole and in its direction. While the page must
   * stand still it is not run; a layout pass follows, and with it another chance.
   */
  undisturbed(fn: () => void): void {
    if (this.#composing || this.#pressed) { this.#late = true; return; }
    // One that was between paragraphs already (after a load) is not the pass's to mend.
    const ends = this.#inBlocks() ? this.#ends() : null;
    fn();
    if (ends) this.#restore(ends);
  }
  #late = false;

  #restore(ends: [Pos, Pos]): void {
    const now = this.#ends(), same = (a: Pos, b: Pos) => a.id === b.id && a.at === b.at;
    // A selection whose paragraph was replaced is left BETWEEN paragraphs, which reads as
    // the right place (#resolve) and is not one: the next Backspace would be the browser's.
    if (this.#inBlocks() && now && same(now[0], ends[0]) && same(now[1], ends[1])) return;
    // Chrome moves the focus along with a selection: out of an open dialog, whose Enter
    // would then be typed into the text.
    const focus = document.activeElement;
    this.#select(ends[0], ends[1]);
    if (focus instanceof HTMLElement && focus !== document.activeElement && focus.isConnected) focus.focus({ preventScroll: true });
  }
  /** Are both ends of the selection in a paragraph, and not between two? */
  #inBlocks(): boolean {
    const sel = getSelection();
    return !!sel?.anchorNode && !!sel.focusNode && !!this.#blockOf(sel.anchorNode) && !!this.#blockOf(sel.focusNode);
  }

  /** And follows it again. */
  #catchUp = (): void => {
    if (this.#composing || this.#pressed) return;
    if (this.#late) { this.#late = false; this.host.dispatchEvent(new Event('t-relayout')); }
    const b = this.#behind;
    if (!b) return;
    const now = this.#ends()?.map(p => this.#real(p)) as [Pos, Pos] | undefined;
    this.#behind = null;
    this.#steady(now, () => { patchBody(this.store.doc, this.host, b); });
    this.onChange?.();
  };

  /** Redraw, with the selection at `ends` afterwards and the text in view unmoved. */
  #steady(ends: [Pos, Pos] | undefined, draw: () => void): void {
    const scroller = this.host.closest<HTMLElement>('.t-scroll');
    // what the reader is looking at: the line they are writing, if it is in view, else the top one
    const box = scroller?.getBoundingClientRect();
    const inView = (e: Element | null): e is HTMLElement => {
      if (!e || !box) return false;
      const r = e.getBoundingClientRect();
      return r.bottom > box.top && r.top < box.bottom;
    };
    const line = (p: Pos): number | null => {
      const el = this.#el(p.id), at = el && this.#pointAt(el, p.at);
      if (!at) return null;
      const r = document.createRange();
      r.setStart(at.node, at.offset);
      const c = r.getClientRects()[0] ?? el!.getBoundingClientRect();
      return c.top;
    };
    const old = this.#ends()?.[1];
    let seen: (() => number | null) | null = null, was: number | null = null;
    if (scroller && box) {
      const y = old && line(old);
      if (ends && y !== null && y !== undefined && y >= box.top && y < box.bottom) { was = y; seen = () => line(ends[1]); }
      else {
        const id = this.#firstInView(box, inView);
        if (id) { was = this.#el(id)!.getBoundingClientRect().top; seen = () => this.#el(id)?.getBoundingClientRect().top ?? null; }
      }
    }
    // Chrome keeps the place itself on some changes and not on others; doing it here
    // as well would count twice.
    const anchor = scroller?.style.overflowAnchor ?? '';
    if (scroller) scroller.style.overflowAnchor = 'none';
    draw();
    if (ends) {
      this.#restore(ends);
    }
    if (scroller) {
      const y = seen?.();
      if (was !== null && y !== null && y !== undefined && Math.abs(y - was) > 0.5) scroller.scrollTop += y - was;
      scroller.style.overflowAnchor = anchor;
    }
  }

  /** The first block in view that will still be there after the change. */
  #firstInView(box: DOMRect, inView: (e: Element | null) => boolean): string | null {
    const kids = this.host.children;
    let lo = 0, hi = kids.length;                            // top-level elements run down the page
    while (lo < hi) { const m = (lo + hi) >> 1; if (kids[m].getBoundingClientRect().bottom <= box.top) lo = m + 1; else hi = m; }
    for (let i = lo; i < kids.length && inView(kids[i]); i++) {
      const el = (kids[i] as HTMLElement).dataset.id ? kids[i] : kids[i].querySelector('[data-id]');
      const id = (el as HTMLElement | null)?.dataset.id;
      if (id && this.store.block(id)) return id;
    }
    return null;
  }

  /**
   * What I typed and a peer's edit would lose, because they had not seen it or
   * deleted the paragraph around it.
   *
   *   split, joined   my letters go to where the words around them went
   *   deleted         what I typed there since I came to the paragraph stays, as a
   *                   paragraph in the same place. Older text goes, as they meant.
   */
  #keep(change: RemoteChange, visit: Visit): void {
    // They took the deletion back: the paragraph is there again, with my words in it.
    const r = this.#rescued;
    if (r && change.added.has(r.from)) {
      this.#rescued = null;
      const copy = this.store.block(r.id), old = this.store.block(r.from), at = old?.text.indexOf(r.text.trim()) ?? -1;
      if (copy && old && at >= 0 && copy.text.trim() === r.text.trim()) {
        this.store.commit(d => { d.body = d.body.filter(b => b.id !== r.id); }, { undoable: false });
        change.kept.set(r.id, { id: r.from, at: n => Math.min(at + n, old.text.length) });
        change.dropped(r.id);
        this.onCorrected?.();
        return;
      }
    }
    // my letters, moved, are still my suggestion
    const mine = (d: TypeDoc, b: Block, at: number, text: string): Block => {
      const out = spliceText(b, at, 0, text);
      return tracking(d) ? asTyped(out, at, at + text.length, knownAuthor() || 'Anonymous', new Date().toISOString()) : out;
    };
    const now = Date.now();
    this.#carried = this.#carried.filter(x => now - x.t < 10_000);
    for (const x of this.#carried) {
      const p = change.twice(x.block, x.text);
      if (!p) continue;
      this.store.commit(d => { const i = d.body.findIndex(b => b.id === p.id); if (i >= 0) d.body[i] = spliceText(d.body[i], p.at, x.text.length, ''); }, { undoable: false });
      this.onCorrected?.();
    }
    const strays = change.strays(visit.id);
    const me = knownAuthor() || 'Anonymous';
    const marks = strays.length ? null : change.ownMarks(visit.id, m => m.by === me, this.#justNow());
    if (marks) {
      this.store.commit(d => {
        const b = d.body.find(x => x.id === visit.id);
        if (!b) return;
        if (marks.length) b.marks = marks; else delete b.marks;
      }, { undoable: false });
      this.onCorrected?.();
    }
    if (strays.length) {
      for (const x of strays) this.#carried.push({ block: x.block, text: x.text, t: now });
      this.onCorrected?.();
      this.store.commit(d => {
        const from = d.body.findIndex(b => b.id === strays[0].block), into = d.body.findIndex(b => b.id === strays[0].into);
        if (from < 0 || into < 0) return;
        for (const s of [...strays].reverse()) {
          d.body[from] = spliceText(d.body[from], s.from, s.text.length, '');
          d.body[into] = mine(d, d.body[into], s.at, s.text);
        }
      }, { undoable: false });
      return;
    }
    if (!change.removed.has(visit.id)) return;
    if (change.found(visit.id)) {
      const missing = change.missing(visit);
      if (!missing.length) return;
      this.onCorrected?.();
      this.store.commit(doc => {
        // from the end, so that one does not move the place of another
        for (const x of [...missing].sort((a, b) => b.at - a.at)) {
          const i = doc.body.findIndex(b => b.id === x.id);
          if (i >= 0) doc.body[i] = mine(doc, doc.body[i], x.at, x.text);
        }
      }, { undoable: false });
      return;
    }
    // Not when I have left the text for the panels and typed nothing lately: then I am
    // not in that paragraph any more, whatever the selection remembers.
    if (document.activeElement !== this.host && this.#justNow() === Infinity) return;
    const was = change.was(visit.id)!, typed = change.nowhere(visit);
    const text = typed.map(([a, b]) => was.text.slice(a, b)).join('');
    if (!text.trim()) return;
    const id = uid();
    this.store.commit(doc => {
      const order = change.before.order;
      let at = 0;
      for (let k = order.indexOf(visit.id) - 1; k >= 0; k--) {
        const i = doc.body.findIndex(b => b.id === order[k]);
        if (i >= 0) { at = i + 1; break; }
      }
      // never into the middle of a table
      const cell = doc.body[at - 1]?.cell?.table;
      while (cell && doc.body[at]?.cell?.table === cell) at++;
      const kind = was.kind === 'cell' ? 'para' : was.kind;
      const marks = tracking(doc) ? { marks: [{ t: 'ins' as const, from: 0, to: text.length, by: knownAuthor() || 'Anonymous', at: new Date().toISOString() }] } : {};
      doc.body.splice(at, 0, { id, kind, text, ...(was.level ? { level: was.level } : {}), ...marks });
    });
    change.kept.set(visit.id, { id, at: n => before(typed, n) });
    // It is kept once. If they delete this one too, only what I type in it from now on is.
    this.#visit = { id, since: this.clock(), text };
    this.#rescued = { from: visit.id, id, text };
    this.onKept?.();
    this.onCorrected?.();
  }

  // ───────────────────────────────────────────────────────── caret ↔ model

  /** Where the caret is, in the document's own coordinates. */
  caret(): Caret | null {
    const c = this.#shownCaret();
    if (!c) return null;
    if (this.#behind) {
      const a = this.#real(c), b = c.to === undefined ? undefined : this.#real({ id: c.id, at: c.to });
      return this.#hold(b && b.id === a.id ? { ...a, to: b.at } : a);
    }
    return this.#hold(c);
  }

  /** The caret in the page's own terms: the document's, unless it is behind. */
  #shownCaret(): Caret | null {
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return null;
    const r = sel.getRangeAt(0);
    if (!this.host.contains(r.startContainer)) return null;
    const startBlock = this.#blockOf(r.startContainer);
    if (!startBlock) return null;
    const at = this.#offsetIn(startBlock, r.startContainer, r.startOffset);
    if (sel.isCollapsed) return { id: startBlock.dataset.id!, at };
    const endBlock = this.#blockOf(r.endContainer);
    if (endBlock !== startBlock) return { id: startBlock.dataset.id!, at };   // cross-block: anchor only
    return { id: startBlock.dataset.id!, at, to: this.#offsetIn(startBlock, r.endContainer, r.endOffset) };
  }

  setCaret(c: Caret | null): void {
    if (!c) return;
    this.#catchUp();
    if (this.#behind) {                                      // it cannot yet: `c` is a place in the document
      const a = this.#onPage(c), b = c.to === undefined ? undefined : this.#onPage({ id: c.id, at: c.to });
      c = b && b.id === a.id ? { ...a, to: b.at } : a;
    }
    const block = this.#el(c.id);
    if (!block) return;
    const a = this.#pointAt(block, c.at);
    if (!a) return;
    const r = document.createRange();
    r.setStart(a.node, a.offset);
    if (c.to !== undefined && c.to !== c.at) {
      const b = this.#pointAt(block, c.to);
      if (b) r.setEnd(b.node, b.offset); else r.collapse(true);
    } else r.collapse(true);
    const sel = getSelection()!;
    sel.removeAllRanges();
    sel.addRange(r);
  }

  /** Select from one place to another, across blocks. */
  #select(a: { id: string; at: number }, b: { id: string; at: number }): void {
    const x = this.#el(a.id), y = this.#el(b.id);
    const from = x && this.#pointAt(x, a.at), to = y && this.#pointAt(y, b.at);
    if (!from || !to) return;
    getSelection()?.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
  }

  #el(id: string): HTMLElement | null {
    return this.host.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
  }
  #blockOf(node: Node): HTMLElement | null {
    let n: Node | null = node;
    while (n && n !== this.host) {
      if (n.nodeType === 1 && (n as HTMLElement).dataset?.id) return n as HTMLElement;
      n = n.parentNode;
    }
    return null;
  }
  /** Characters before (container, offset) inside this block — atoms excluded. */
  #offsetIn(block: HTMLElement, container: Node, offset: number): number {
    let count = 0, done = false;
    const walk = (n: Node): void => {
      if (done) return;
      if (n === container && n.nodeType !== 3) {
        // an element container: offset counts CHILDREN, not characters
        for (let i = 0; i < offset && i < n.childNodes.length; i++) walk(n.childNodes[i]);
        done = true; return;
      }
      if (n.nodeType === 3) {
        if (n === container) { count += Math.min(offset, n.nodeValue!.length); done = true; return; }
        count += n.nodeValue!.length; return;
      }
      if (n.nodeType === 1 && isNoteAtom(n as Element)) return;      // atoms are not characters
      for (const c of Array.from(n.childNodes)) { walk(c); if (done) return; }
    };
    // From the block ITSELF: a boundary can sit on the block element (Chrome's
    // triple-click ends at the next paragraph's element, offset 0), and a walk
    // over its children alone never met that container and counted the whole
    // block.
    walk(block);
    return count;
  }
  /** The DOM point `at` characters into this block. */
  #pointAt(block: HTMLElement, at: number): { node: Node; offset: number } | null {
    let count = 0;
    let last: { node: Node; offset: number } | null = null;
    const walk = (n: Node): { node: Node; offset: number } | null => {
      if (n.nodeType === 3) {
        const len = n.nodeValue!.length;
        if (count + len >= at) return { node: n, offset: at - count };
        count += len;
        last = { node: n, offset: len };
        return null;
      }
      if (n.nodeType === 1 && isNoteAtom(n as Element)) return null;
      for (const c of Array.from(n.childNodes)) { const r = walk(c); if (r) return r; }
      return null;
    };
    for (const c of Array.from(block.childNodes)) { const r = walk(c); if (r) return r; }
    return last ?? { node: block, offset: 0 };
  }

  // ─────────────────────────────────────────────────────────── input

  #runId: string | null = null;
  /**
   * Where the caret goes when the NEXT ⌘Z undoes an autoformat: after the
   * marker it put back, where the person's hands were. Valid only while the
   * undo stack is as deep as the autoformat left it and the block is as the
   * autoformat left it.
   */
  #undoCaret: { depth: number; caret: Caret; block: string } | null = null;

  #input = (e: Event): void => {
    this.#typed.push({ t: Date.now(), clock: this.clock() });
    if (this.#typed.length > 500) this.#justNow();
    const c = this.#shownCaret();
    if (!c) return;
    const el = this.#el(c.id);
    if (!el) return;
    // Tracked text is redrawn as it is typed, which would end a composition: hold it too.
    if (this.#composing && tracking(this.store.doc)) this.#stop(null);
    if (this.#behind) { this.#inputBehind(c, el); return; }
    this.#writing(c);
    const prev = this.store.block(c.id);
    if (!prev) return;
    const next = readBlock(el, prev);
    if (next.text === prev.text && JSON.stringify(next.marks) === JSON.stringify(prev.marks)) return;

    // TRACKED CHANGES are applied HERE, at the one point where the editor knows
    // both the before and the after of a block. Deleted characters are put
    // BACK and marked, so the DOM the browser just produced is no longer what
    // the model says — which is why this path re-renders and re-places the
    // caret, and the untracked path (overwhelmingly the common one) does not.
    const tracked = tracking(this.store.doc)
      ? trackEdit(prev, next, knownAuthor() || 'Anonymous', new Date().toISOString(), c.at)
      : next;
    // Re-render whenever tracking CHANGED anything — not only when it restored
    // deleted characters. An insertion leaves the text identical, so the first
    // version of this skipped the render and the new ins mark sat in the model
    // with nothing on screen to show for it: you typed into a tracked document
    // and saw ordinary text.
    const rerender = tracking(this.store.doc)
      && (tracked.text !== next.text
          || JSON.stringify(tracked.marks) !== JSON.stringify(next.marks));
    const span = editSpan(prev, next, c.at);
    // nothing but a space swapped by the browser: the caret has not moved
    const caretAt = !rerender ? undefined : span.added || span.removed ? caretAfter(span) : c.at;

    // one undo step per typing run, per block
    if (!this.#runId?.startsWith(`type:${c.id}:`)) this.#runId = `type:${c.id}:${Date.now()}`;
    this.store.commit(d => {
      const i = d.body.findIndex(b => b.id === c.id);
      if (i >= 0) d.body[i] = tracked;
      // INSIDE the commit deliberately: an anchor that moved outside it would
      // survive a ⌘Z that put the words back, leaving the comment pointing at
      // text nobody wrote. Returns false when the block carries no comment, so
      // an ordinary paragraph never widens anybody's undo scope.
      commentsOnEdit(d, c.id, prev.text, next.text);
    }, { scope: { block: c.id }, run: this.#runId });
    if (rerender) {
      // Just THIS block, not the whole body: tracking re-renders on nearly
      // every keystroke, and renderBody rebuilds every paragraph in the
      // document — on a long contract that is a visible stall per character.
      const fresh = renderBlock(tracked);
      // Derived content in the fresh block has to be filled, or it renders as
      // its placeholder: `blockHtml` emits a field atom UNRESOLVED and the
      // filler puts the value in (fields.ts, mirroring numberXrefs). renderBody
      // does that for a whole-document render; this path replaces one block and
      // never reaches it, so a field in a TRACKED document flashed back to its
      // own name on every keystroke in that paragraph.
      el.replaceWith(fresh);
      fillFields(fresh, this.store.doc);
      if (caretAt !== undefined) this.setCaret({ id: c.id, at: caretAt });
    }
    const ie = e as InputEvent;
    if (!rerender && ie.inputType === 'insertText' && !ie.isComposing
        && (ie.data === ' ' || ie.data === '\u00a0') && this.#autoformat(c)) return;
    this.onChange?.();
  };

  /**
   * Typing into a page that is behind the document (#behind). What the browser did is
   * read against what the page SHOWED, and made in the document where those letters
   * are by now; reading the whole block back would take out what others wrote in it.
   */
  #inputBehind(c: Caret, el: HTMLElement): void {
    const b = this.#behind!, json = b.shown.get(c.id);
    if (json === undefined) return;
    const list = this.#track(c.id);
    const prev = JSON.parse(json) as Block, next = readBlock(el, prev);
    if (next.text === prev.text) return;
    const s = editSpan(prev, next, c.at), was = s.head + s.removed.length;
    const start = list[s.head];
    // where the cursor is: a conversion can change only the beginning, and an Enter of theirs may lie between
    this.#writing(c.at <= s.head + s.added.length ? start : list[Math.min(c.at - s.added.length + s.removed.length, list.length - 1)]);
    if (!this.#runId?.startsWith(`type:${c.id}:`)) this.#runId = `type:${c.id}:${Date.now()}`;
    let grown = 0;
    this.store.commit(d => {
      // the letters taken out, one by one: a peer's may stand between them by now
      const gone: number[] = [];
      for (let i = s.head; i < was; i++) {
        const p = list[i + 1], blk = d.body.find(x => x.id === p.id);
        if (p.id === start.id && p.at > (list[i].id === p.id ? list[i].at : 0) && blk?.text[p.at - 1] === prev.text[i]) gone.push(p.at - 1);
      }
      const i = d.body.findIndex(x => x.id === start.id);
      if (i < 0) return;
      const old = d.body[i];
      let edit = old;
      for (const at of gone.reverse()) edit = spliceText(edit, at, 1, '');
      edit = spliceText(edit, start.at, 0, s.added);
      const out = tracking(d) ? trackEdit(old, edit, knownAuthor() || 'Anonymous', new Date().toISOString(), start.at + s.added.length) : edit;
      grown = out.text.length - old.text.length;
      commentsOnEdit(d, old.id, old.text, out.text);
      d.body[i] = out;
    }, { scope: { block: start.id }, run: this.#runId });
    const after = list.slice(was + 1).map(p => (p.id === start.id && p.at >= start.at ? { id: p.id, at: p.at + grown } : p));
    b.at.set(c.id, [...list.slice(0, s.head + 1), ...Array.from({ length: s.added.length }, (_, i) => ({ id: start.id, at: start.at + i + 1 })), ...after]);
    // It shows the letters typed now; that it differs from the document is what gets it redrawn.
    b.shown.set(c.id, JSON.stringify(next));
    this.onChange?.();
  }

  /**
   * Markdown-style autoformat: `# ` at the start of a paragraph makes it a
   * heading, `- ` or `* ` a bulleted list, `1. ` or `1) ` a numbered one, `> `
   * a quote. Fired by the space that completes the marker, and only when the
   * marker is everything before the caret.
   *
   * Its own undo step, AFTER the typing run that wrote the marker: one ⌘Z
   * gives back the paragraph with the marker as typed (so `# ` can be written
   * literally), a second takes the typing back.
   *
   * Only from a plain paragraph: a heading, list item or quote already has a
   * kind, and a table cell or caption must keep its own. Not in a tracked
   * document: the restyle is not a change the track can record, and the typed
   * marker is already there as a tracked insertion, so removing it would leave
   * an insertion nobody can see.
   */
  #autoformat(c: Caret): boolean {
    const doc = this.store.doc;
    const blk = this.store.block(c.id);
    if (!blk || blk.kind !== 'para' || tracking(doc)) return false;
    const kind = autoformatKind(blk.text.slice(0, c.at));
    if (!kind) return false;
    // a footnote, reference or field INSIDE the marker would be deleted with it
    if (ATOM_KEYS.some(key => (blk[key] ?? []).some(x => x.at > 0 && x.at < c.at))) return false;
    this.store.breakRun();
    this.#runId = null;
    this.store.commit(d => {
      const i = d.body.findIndex(b => b.id === c.id);
      if (i < 0) return;
      const prev = d.body[i];
      const next = spliceText(prev, 0, c.at, '');
      next.kind = kind;
      delete next.level;
      d.body[i] = next;
      commentsOnEdit(d, c.id, prev.text, next.text);
    }, { scope: { block: c.id } });
    // valid while the undo stack is as deep as this left it AND the block is as
    // this left it (a full stack keeps its depth while it takes new steps)
    const after = this.store.block(c.id);
    this.#undoCaret = { depth: this.store.undoDepth, caret: { id: c.id, at: c.at }, block: JSON.stringify(after) };
    this.render();
    this.setCaret({ id: c.id, at: 0 });
    this.onChange?.();
    return true;
  }

  /**
   * Structural edits are done in the MODEL, not by contentEditable.
   *
   * Left to itself the browser splits a paragraph by cloning the element —
   * including its `data-id`. Two blocks with one id is precisely what the
   * redline cannot align and what the model's own parse has to repair, so the
   * split is intercepted and the new block gets a fresh id here.
   */
  #beforeInput = (e: InputEvent): void => {
    // Paste and drop are model edits, always (see #insertTransfer). A paste
    // normally never gets here — the `paste` event takes it first — so this
    // is the drop, and any paste a browser delivers only as an input event.
    if (e.inputType.startsWith('insertFromPaste') || e.inputType === 'insertFromDrop') {
      e.preventDefault();
      if (this.store.locked) return;
      // The drop point, not wherever the selection was when the drag began. Read off the
      // page BEFORE it catches up with what others wrote: the redraw replaces its nodes.
      const t = e.inputType === 'insertFromDrop' ? e.getTargetRanges?.()[0] : undefined;
      const to = t && this.host.contains(t.startContainer) ? this.#resolve(t.startContainer, t.startOffset, 'start') : null;
      const drop = to && this.#real(to);
      this.#catchUp();
      const m = drop && this.#moving;
      this.#moving = null;
      if (m) { this.#move(m, drop, e.dataTransfer); return; }
      this.#insertTransfer(e.dataTransfer, drop ? { a: drop, b: drop, collapsed: true } : this.#selectionEnds());
      return;
    }
    // The first half of a drag within the page. Across paragraphs it is an edit of the
    // document, whose redraw would make Chrome give up the second half, and with it the
    // words: keep the place, and do both when the drop comes.
    this.#moving = null;
    if (e.inputType === 'deleteByDrag') {
      const s = this.#span();
      if (s) {
        e.preventDefault();
        if (!this.store.locked) this.#moving = { a: this.#real(s.a), b: this.#real(s.b) };
        return;
      }
    }
    if (e.inputType !== 'insertCompositionText') this.#catchUp();
    // A selection the single-block path cannot follow — one that crosses
    // blocks, or one with an end outside every block (Select All over a
    // document that starts or ends with a table) — is
    // edited HERE, in the model. Left to contentEditable, the browser deletes
    // the paragraphs between the ends and fuses the two it keeps into one
    // element, while `input` reads back only the block the caret lands in:
    // the screen shows one paragraph, the model still holds them all, and the
    // next render brings back everything the user deleted.
    const span = this.#span();
    if (span) {
      const kind = e.inputType;
      const text = kind === 'insertText' || kind === 'insertReplacementText' ? e.data ?? e.dataTransfer?.getData('text/plain') ?? ''
        : '';
      if (kind.startsWith('delete') || kind === 'insertParagraph' || kind === 'insertLineBreak'
          || kind === 'insertText' || kind === 'insertReplacementText') {
        e.preventDefault();
        this.#replaceSpan(span.a, span.b, text, kind === 'insertParagraph');
        return;
      }
      // Anything else (composition, formatting commands) is not ours to take
      // over yet; it keeps the browser's behaviour.
    }
    const c = this.caret();
    if (!c) return;
    if (e.inputType === 'insertParagraph') {
      e.preventDefault();
      // Enter on an EMPTY list item ends the list instead of adding another
      // empty one — outdenting a level at a time, then becoming a paragraph.
      // Every word processor does this and its absence is felt immediately:
      // without it there is no way out of a list except changing the kind by
      // hand.
      const blk = this.store.block(c.id);
      if (blk && isList(blk.kind) && blk.text === '') {
        this.#exitList(c);
        return;
      }
      this.#splitBlock(c);
      return;
    }
    if (e.inputType === 'insertLineBreak') {
      e.preventDefault();
      this.#lineBreak(c);
      return;
    }
    if (c.to !== undefined && c.to !== c.at) return;          // a range inside one block: the browser's
    const kind = e.inputType;
    // Backspace at the start of a block joins it onto the one before; forward
    // Delete at the END joins the next one onto it. Both are structural, so
    // both are model edits: the browser's own forward join moved the text on
    // screen and left the model with two blocks.
    if (kind.startsWith('delete') && kind.endsWith('Backward') && c.at === 0) {
      const i = this.store.doc.body.findIndex(b => b.id === c.id);
      // At the very start of the document there is nothing to join, and the
      // browser's own answer was to delete an empty first block's element:
      // gone on screen, still in the model.
      if (i >= 0) e.preventDefault();
      if (i > 0) this.#join(i);
      return;
    }
    if (kind.startsWith('delete') && kind.endsWith('Forward')) {
      const body = this.store.doc.body;
      const i = body.findIndex(b => b.id === c.id);
      if (i >= 0 && c.at >= body[i].text.length) {
        e.preventDefault();                       // at the very end of the document: nothing to join
        if (i + 1 < body.length) this.#join(i + 1);
      }
    }
  };

  // ─────────────────────────────────────────────────────────── clipboard

  /**
   * Paste is a MODEL edit. Left to contentEditable, a paste of several
   * paragraphs became one block on screen and something else in the model,
   * HTML never reached the model at all, and a one-line paste right before a
   * space lost the space. Here the clipboard is read into fragments
   * (paste.ts) and put into the document in one commit, one undo step.
   */
  #paste = (e: ClipboardEvent): void => {
    if (fieldTarget(e) || !this.#selectionEnds()) return;
    e.preventDefault();
    if (this.store.locked) return;
    this.#catchUp();
    this.#insertTransfer(e.clipboardData, this.#selectionEnds());
  };

  #copy = (e: ClipboardEvent): void => {
    this.#catchUp();
    const ends = this.#selectionEnds();
    if (fieldTarget(e) || !ends || ends.collapsed || !e.clipboardData) return;
    e.preventDefault();
    this.#write(e.clipboardData, ends.a, ends.b);
  };

  /** What is dragged carries what a copy would: the browser's own HTML loses edge spaces. */
  #dragstart = (e: DragEvent): void => {
    const ends = this.#selectionEnds();
    if (fieldTarget(e) || !ends || ends.collapsed || !e.dataTransfer) return;
    // a picture or a link dragged by itself is not the selection
    if (e.target instanceof Element && e.target.closest('img, a') && !getSelection()?.containsNode(e.target, true)) return;
    this.#write(e.dataTransfer, ends.a, ends.b);
  };

  #cut = (e: ClipboardEvent): void => {
    this.#catchUp();
    const ends = this.#selectionEnds();
    if (fieldTarget(e) || !ends || ends.collapsed || !e.clipboardData) return;
    e.preventDefault();
    this.#write(e.clipboardData, ends.a, ends.b);
    if (this.store.locked) return;
    this.#replaceSpan(ends.a, ends.b, '', false);
  };

  /**
   * Both ends of the selection in model coordinates, ordered — across blocks
   * or inside one, collapsed or not. Null when the selection is not on the
   * paper.
   */
  #selectionEnds(): Ends | null {
    const span = this.#span();
    if (span) return { ...span, collapsed: false };
    const c = this.caret();
    if (!c) return null;
    const lo = Math.min(c.at, c.to ?? c.at), hi = Math.max(c.at, c.to ?? c.at);
    return { a: { id: c.id, at: lo }, b: { id: c.id, at: hi }, collapsed: lo === hi };
  }

  /** Put the selection on a clipboard: plain text, HTML, and type's own fragment. */
  #write(dt: DataTransfer, a: { id: string; at: number }, b: { id: string; at: number }): void {
    const frags = this.#fragments(a, b);
    const out = toClipboard(frags);
    dt.setData('text/plain', out.plain);
    dt.setData('text/html', out.html);
    dt.setData(CLIP_MIME, out.clip);
  }

  /** The blocks from `a` to `b`, sliced at both ends, as a reader sees them. */
  #fragments(a: { id: string; at: number }, b: { id: string; at: number }): Frag[] {
    const body = this.store.doc.body;
    const i = body.findIndex(x => x.id === a.id), j = body.findIndex(x => x.id === b.id);
    if (i < 0 || j < i) return [];
    const out: Frag[] = [];
    for (let n = i; n <= j; n++) {
      const blk = body[n];
      if (!TEXT_KINDS.has(blk.kind)) { if (CARRIED.has(blk.kind)) out.push(accepted(blk)); continue; }
      const from = n === i ? Math.min(a.at, blk.text.length) : 0;
      const to = n === j ? Math.min(b.at, blk.text.length) : blk.text.length;
      const f = accepted(spliceKeep(blk, from, Math.max(from, to)));
      // the empty end of a selection that starts at a block's end, or ends at
      // the next one's start, is not a paragraph anybody copied
      if (!f.text && f.kind !== 'cell' && (n === i || n === j) && i !== j) continue;
      out.push(f);
    }
    // cells: where the first one sits in its row
    const first = body[i].cell && body.findIndex(x => x.cell?.table === body[i].cell!.table);
    return copiedCells(out, first === undefined ? 0 : i - first);
  }

  /** Read a clipboard or a drop and put it in place of the selection. */
  #insertTransfer(dt: DataTransfer | null, ends: Ends | null): void {
    if (!ends) return;
    const { frags, plain } = readTransfer(dt);
    if (!frags.length && ends.collapsed) return;
    this.#typed.push({ t: Date.now(), clock: this.clock() });   // mine, as typed letters are
    this.#replaceSpan(ends.a, ends.b, '', false, frags, plain);
  }

  #moving: { a: Pos; b: Pos } | null = null;

  /** Words dragged from a..b to `to`: one step, so one ⌘Z. */
  #move({ a, b }: { a: Pos; b: Pos }, to: Pos, dt: DataTransfer | null): void {
    const body = this.store.doc.body, i = (p: Pos) => body.findIndex(x => x.id === p.id);
    const order = (p: Pos, q: Pos) => i(p) - i(q) || p.at - q.at;
    if (i(a) < 0 || i(b) < 0 || i(to) < 0 || (order(to, a) >= 0 && order(to, b) <= 0)) return;   // dropped on itself
    if (!readTransfer(dt).frags.length) return;
    const at: Ends = { a: to, b: to, collapsed: true };
    this.store.together(() => {
      // the later place first: what is before it stays where it is
      if (order(to, a) < 0) { this.#replaceSpan(a, b, '', false); this.#insertTransfer(dt, at); return; }
      this.#insertTransfer(dt, at);
      const c = this.caret();
      this.#replaceSpan(a, b, '', false);
      if (c && this.#el(c.id)) this.setCaret(c);
    });
  }

  // ───────────────────────────────────────────────────── ranges across blocks

  /**
   * Both ends of the selection in model coordinates, when the single-block
   * path cannot handle it: the ends lie in different blocks, or one of them
   * sits outside every block.
   * Null for a caret, or for a selection inside one block.
   */
  #span(): { a: { id: string; at: number }; b: { id: string; at: number } } | null {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
    const r = sel.getRangeAt(0);
    if (!this.host.contains(r.startContainer) || !this.host.contains(r.endContainer)) return null;
    const inA = this.#blockOf(r.startContainer), inB = this.#blockOf(r.endContainer);
    if (inA && inA === inB) return null;
    const a = this.#resolve(r.startContainer, r.startOffset, 'start');
    const b = this.#resolve(r.endContainer, r.endOffset, 'end');
    if (!a || !b) return null;
    const body = this.store.doc.body;
    if (body.findIndex(x => x.id === a.id) > body.findIndex(x => x.id === b.id)) return null;   // nothing selected
    return { a, b };
  }

  /**
   * A selection boundary as (block id, offset). Inside a block it is the
   * caret's own reading; between blocks (Chrome puts Select All's end on the
   * paper itself when a table starts or ends the document) it snaps to the nearest block INSIDE the selection: the start to
   * the beginning of the next block, the end to the end of the previous one.
   */
  #resolve(node: Node, offset: number, side: 'start' | 'end'): { id: string; at: number } | null {
    const own = this.#blockOf(node);
    if (own) return { id: own.dataset.id!, at: this.#offsetIn(own, node, offset) };
    const point = document.createRange();
    point.setStart(node, offset);
    const els = [...this.host.querySelectorAll<HTMLElement>('[data-id]')].filter(el => this.#blockOf(el.parentNode!) === null);
    if (side === 'start') {
      const el = els.find(x => point.comparePoint(x, 0) >= 0);
      return el ? { id: el.dataset.id!, at: 0 } : null;
    }
    const el = els.filter(x => point.comparePoint(x, x.childNodes.length) <= 0).pop();
    return el ? { id: el.dataset.id!, at: this.#offsetIn(el, el, el.childNodes.length) } : null;
  }

  /**
   * Replace everything from `a` to `b` with `text` (and, for Enter, a split
   * after it) — ONE commit, so ONE ⌘Z puts back exactly what was selected.
   *
   * The first block keeps its identity and the last block's remainder is
   * joined onto it, the same rule Backspace at a block's start follows; the
   * blocks between are removed. Two cases keep the structure instead and only
   * clear the selected text: a range that touches a table (fusing a cell with a
   * paragraph would break the grid) and a tracked document (the deletion is
   * recorded as struck-through text, and a paragraph break cannot be).
   */
  #replaceSpan(a: { id: string; at: number }, b: { id: string; at: number }, text: string, split: boolean,
               frags?: Frag[], plain = false): void {
    const body = this.store.doc.body;
    const i = body.findIndex(x => x.id === a.id), j = body.findIndex(x => x.id === b.id);
    if (i < 0 || j < 0 || j < i) return;
    const collapsed = i === j && a.at === b.at;
    const tracked = tracking(this.store.doc);
    const keep = tracked || body.slice(i, j + 1).some(x => x.kind === 'cell');
    // pasted or dropped text arrives here as one line; a line break would need a split
    const line = text.replace(/\r?\n/g, ' ');
    let caret: Caret | null = null;
    const writes = !!line || !!frags?.length, since = this.clock();
    if (writes) this.#writing(a);
    this.store.breakRun();
    this.#runId = null;
    this.store.commit(d => {
      const by = knownAuthor() || 'Anonymous', when = new Date().toISOString();
      const put = (k: number, next: Block, caret?: number) => {
        const prev = d.body[k];
        const out = tracked ? trackEdit(prev, next, by, when, caret) : next;
        d.body[k] = out;
        commentsOnEdit(d, prev.id, prev.text, out.text);
        return out;
      };
      let at: number, k: number;
      if (collapsed) {
        // a caret: nothing to remove (a paste at a caret comes through here)
        k = i; at = Math.min(a.at, d.body[i].text.length);
      } else if (keep) {
        k = -1; at = 0;
        for (let n = i; n <= j; n++) {
          const blk = d.body[n];
          if (!TEXT_KINDS.has(blk.kind)) continue;
          const from = n === i ? Math.min(a.at, blk.text.length) : 0;
          const to = n === j ? Math.min(b.at, blk.text.length) : blk.text.length;
          if (to > from) put(n, spliceText(blk, from, to - from, ''));
          if (k < 0) { k = n; at = from; }
        }
        if (k < 0) return;                          // nothing editable in range
      } else {
        // A footnote, citation or field strictly inside the selection goes with
        // it; one exactly at either end stays (spliceKeep's rule for a split).
        // The typed text is appended to the head BEFORE the join, so it lands
        // after a marker that sat just before the selection and before one
        // that sat just after it, the way it reads on screen.
        const A = d.body[i], B = d.body[j];
        let head = TEXT_KINDS.has(A.kind) ? spliceKeep(A, 0, Math.min(a.at, A.text.length)) : null;
        if (line) head = { ...(head ?? { id: uid(), kind: 'para', text: '' }), text: (head?.text ?? '') + line };
        const tail = TEXT_KINDS.has(B.kind) ? spliceKeep(B, Math.min(b.at, B.text.length), B.text.length) : null;
        let merged: Block;
        if (i === j && head && tail) {
          // one block (Select All in a one-paragraph document): an edit, not a merge
          merged = joinBlocks(head, tail);
          commentsOnEdit(d, A.id, A.text, merged.text);
        } else if (head && tail) {
          commentsOnEdit(d, A.id, A.text, head.text);
          commentsOnEdit(d, B.id, B.text, tail.text);
          merged = joinBlocks(head, tail);
          commentsOnMerge(d, head.id, tail.id, head.text.length);
        } else {
          if (head) commentsOnEdit(d, A.id, A.text, head.text);
          if (tail) commentsOnEdit(d, B.id, B.text, tail.text);
          merged = head ?? tail ?? { id: uid(), kind: 'para', text: '' };
        }
        // a thread on a block that goes is detached, as one on deleted text is
        for (let n = i + 1; n < j; n++) commentsOnEdit(d, d.body[n].id, d.body[n].text, '');
        at = head ? head.text.length : 0;
        d.body.splice(i, j - i + 1, merged);
        k = i;
      }
      if (keep && line) {
        put(k, spliceText(d.body[k], at, 0, line));
        at += line.length;
      }
      caret = { id: d.body[k].id, at };
      if (frags?.length) caret = insertIn(d, k, at, frags, { plain, tracked, put, leftOut: () => this.onLeftOut?.() });
      if (split) {
        const tailId = splitIn(d, k, at);
        if (tailId) caret = { id: tailId, at: 0 };
      }
    });
    const end = caret as Caret | null;
    if (writes && end) {
      // in another paragraph than it began in: all before the cursor there is mine
      if (end.id !== a.id) this.#visit = { id: end.id, since, text: this.store.block(end.id)?.text.slice(end.at) ?? '' };
      this.#place = this.#hold({ id: end.id, at: end.at });
    }
    this.render();
    this.setCaret(caret);
    this.onChange?.();
  }

  /**
   * ⇧Enter: a break on the screen that the document does not have, gone at the next
   * redraw. That is what the browser did here while spaces collapsed. Now that they are
   * kept (styles.css) it would write a line feed into the text instead, which the
   * format does not define. Whether it should is open (docs/DECISIONS.md, 2026-12-25).
   */
  #lineBreak(c: Caret): void {
    if (c.to !== undefined && c.to !== c.at) {
      this.#replaceSpan({ id: c.id, at: Math.min(c.at, c.to) }, { id: c.id, at: Math.max(c.at, c.to) }, '', false);
    }
    const sel = getSelection();
    if (!sel?.rangeCount) return;
    const r = sel.getRangeAt(0), br = document.createElement('br');
    r.insertNode(br);
    // a break that ends the block shows no line of its own without a second one
    const after = document.createRange();
    after.setStartAfter(br);
    const el = this.#el(c.id);
    if (el) after.setEnd(el, el.childNodes.length);
    if (!after.toString()) br.after(document.createElement('br'));
    r.setStartAfter(br);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
  }

  #splitBlock(c: Caret): void {
    const i = this.store.doc.body.findIndex(b => b.id === c.id);
    if (i < 0) return;
    this.store.breakRun();
    this.#runId = null;
    let tailId: string | null = null;
    this.store.commit(d => { tailId = splitIn(d, i, c.at); });
    this.render();
    if (tailId) this.setCaret({ id: tailId, at: 0 });
    this.onChange?.();
  }

  /**
   * Join block `i` onto block `i - 1`: Backspace at the start of `i`, or
   * forward Delete at the end of `i - 1`. The earlier block keeps its identity.
   *
   * A table cell or a block with no text (a picture, a formula, a contents
   * list) is not joined: fusing a paragraph into a cell breaks the grid, and
   * fusing it into a picture put its words where nothing renders them. The
   * key does nothing there, as it does at a cell's edge in every word
   * processor.
   */
  #join(i: number): void {
    const body = this.store.doc.body;
    const prev = body[i - 1], cur = body[i];
    if (!prev || !cur) return;
    if (prev.kind === 'cell' || cur.kind === 'cell' || !TEXT_KINDS.has(prev.kind) || !TEXT_KINDS.has(cur.kind)) return;
    const at = prev.text.length;
    const merged = joinBlocks(prev, cur);
    this.store.breakRun();
    this.#runId = null;
    this.store.commit(d => {
      d.body.splice(i - 1, 2, merged);
      commentsOnMerge(d, prev.id, cur.id, at);
    });
    this.render();
    this.setCaret({ id: merged.id, at });
    this.onChange?.();
  }

  // ────────────────────────────────────────────────────────── formatting

  /** ⌘B and friends, applied to the model and re-rendered. */
  toggle(t: MarkType, href?: string): void {
    const c = this.caret();
    if (!c || c.to === undefined || c.to === c.at) return;   // nothing selected
    const from = Math.min(c.at, c.to), to = Math.max(c.at, c.to);
    const blk = this.store.block(c.id);
    if (!blk) return;
    this.store.breakRun();
    this.#runId = null;
    this.store.commit(d => {
      const i = d.body.findIndex(b => b.id === c.id);
      if (i < 0) return;
      const b = d.body[i];
      const marks = toggleMark(b.marks ?? [], b.text.length, from, to, t, href);
      if (marks.length) b.marks = marks; else delete b.marks;
    }, { scope: { block: c.id } });
    this.render();
    this.setCaret({ id: c.id, at: from, to });
    this.onChange?.();
  }

  /**
   * Set the typeface and/or size across the selection.
   *
   * Mirrors toggle(), but it is not a toggle: a font has a VALUE, so choosing
   * Verdana over a Georgia run replaces it rather than turning something on
   * and off. Pass null for an attribute to clear it back to the document
   * default; leave it undefined to change only the other one.
   */
  setFontOn(attrs: FontAttrs): void {
    const c = this.caret();
    if (!c || c.to === undefined || c.to === c.at) return;   // nothing selected
    const from = Math.min(c.at, c.to), to = Math.max(c.at, c.to);
    if (!this.store.block(c.id)) return;
    this.store.breakRun();
    this.#runId = null;
    this.store.commit(d => {
      const i = d.body.findIndex(b => b.id === c.id);
      if (i < 0) return;
      const b = d.body[i];
      const marks = setFont(b.marks ?? [], b.text.length, from, to, attrs);
      if (marks.length) b.marks = marks; else delete b.marks;
    }, { scope: { block: c.id } });
    this.render();
    this.setCaret({ id: c.id, at: from, to });
    this.onChange?.();
  }

  /** The typeface across the selection — a value, 'mixed', or nothing. */
  fontOfSelection(): { family: string | 'mixed' | undefined; size: number | 'mixed' | undefined } {
    const c = this.caret();
    const blk = c ? this.store.block(c.id) : undefined;
    if (!c || !blk) return { family: undefined, size: undefined };
    const from = Math.min(c.at, c.to ?? c.at), to = Math.max(c.at, c.to ?? c.at);
    return fontAcross(blk.marks ?? [], from, to);
  }

  /** Change a block's kind — paragraph, heading, quote. */
  /**
   * Insert a table at the caret: `rows` x `cols` empty cells, header row first.
   *
   * Every cell is a block, so this is an ordinary splice into `body` — nothing
   * about the caret, the redline or pagination has to learn what a table is.
   */
  insertTable(rows = 3, cols = 3): void {
    const c = this.caret();
    if (!c) return;
    const i = this.store.doc.body.findIndex(b => b.id === c.id);
    if (i < 0) return;
    const table = uid();
    const cells: Block[] = [];
    for (let r = 0; r < rows; r++) {
      for (let k = 0; k < cols; k++) {
        cells.push({ id: uid(), kind: 'cell', text: '',
                     cell: { table, cols, ...(r === 0 ? { head: true } : {}) } });
      }
    }
    this.store.breakRun();
    this.#runId = null;
    // An empty paragraph at the caret is consumed; anything with text keeps its
    // place and the table lands after it.
    const here = this.store.doc.body[i];
    const at = here.text === '' && here.kind === 'para' ? i : i + 1;
    const drop = here.text === '' && here.kind === 'para' ? 1 : 0;
    this.store.commit(d => { d.body.splice(at, drop, ...cells); });
    this.render();
    this.setCaret({ id: cells[0].id, at: 0 });
    this.onChange?.();
  }

  /**
   * Tab inside a table moves to the next cell, and off the last cell adds a
   * row — the behaviour every table editor has, and the one that makes a table
   * fillable without reaching for the mouse.
   */
  #nextCell(back: boolean): boolean {
    const c = this.caret();
    if (!c) return false;
    const body = this.store.doc.body;
    const i = body.findIndex(b => b.id === c.id);
    const here = body[i];
    if (i < 0 || here?.kind !== 'cell' || !here.cell) return false;
    const step = back ? -1 : 1;
    const next = body[i + step];
    if (next?.kind === 'cell' && next.cell?.table === here.cell.table) {
      this.setCaret({ id: next.id, at: 0 });
      return true;
    }
    if (back) return true;                       // at the first cell: stay put
    // off the end: append one row
    const { table, cols } = here.cell;
    const fresh: Block[] = Array.from({ length: cols }, () =>
      ({ id: uid(), kind: 'cell' as const, text: '', cell: { table, cols } }));
    this.store.breakRun();
    this.store.commit(d => { d.body.splice(i + 1, 0, ...fresh); });
    this.render();
    this.setCaret({ id: fresh[0].id, at: 0 });
    this.onChange?.();
    return true;
  }

  /** Insert a picture at the caret as its own block. */
  insertImage(image: { src: string; alt?: string }): void {
    const c = this.caret();
    if (!c) return;
    const i = this.store.doc.body.findIndex(b => b.id === c.id);
    if (i < 0) return;
    const here = this.store.doc.body[i];
    const block: Block = { id: uid(), kind: 'image', text: '', image: { ...image } };
    // a following paragraph, so there is somewhere to type after the picture —
    // an image as the last block leaves the caret nowhere to go
    const after: Block = { id: uid(), kind: 'para', text: '' };
    const empty = here.kind === 'para' && here.text === '';
    this.store.breakRun();
    this.#runId = null;
    this.store.commit(d => { d.body.splice(empty ? i : i + 1, empty ? 1 : 0, block, after); });
    this.render();
    this.setCaret({ id: after.id, at: 0 });
    this.onChange?.();
  }

  /** Empty list item + Enter: outdent one level, or leave the list entirely. */
  #exitList(c: Caret): void {
    this.store.breakRun();
    this.#runId = null;
    this.store.commit(d => {
      const b = d.body.find(x => x.id === c.id);
      if (!b) return;
      const lv = b.level ?? 0;
      if (lv > 0) b.level = lv - 1 || undefined;
      else { b.kind = 'para'; delete b.level; }
    }, { scope: { block: c.id } });
    this.render();
    this.setCaret(c);
    this.onChange?.();
  }

  /**
   * Indent or outdent a list item.
   *
   * An item may only ever be one level deeper than the item above it. Allowing
   * a jump would produce a list whose first child is nested two deep, which the
   * renderer has to express as two <ul>s with nothing between them — legal HTML
   * that reads as a bug.
   */
  indent(by: 1 | -1): boolean {
    const c = this.caret();
    if (!c) return false;
    const i = this.store.doc.body.findIndex(b => b.id === c.id);
    if (i < 0) return false;
    const b = this.store.doc.body[i];
    if (!isList(b.kind)) return false;
    const cur = b.level ?? 0;
    const prev = i > 0 ? this.store.doc.body[i - 1] : undefined;
    const ceiling = prev && isList(prev.kind) ? (prev.level ?? 0) + 1 : 0;
    const next = Math.max(0, Math.min(by > 0 ? ceiling : cur - 1, MAX_LIST_LEVEL));
    if (next === cur) return false;
    this.store.breakRun();
    this.store.commit(d => {
      const t = d.body.find(x => x.id === c.id);
      if (t) { if (next) t.level = next; else delete t.level; }
    }, { scope: { block: c.id } });
    this.render();
    this.setCaret(c);
    this.onChange?.();
    return true;
  }

  /**
   * Give every paragraph the selection reaches a style. With `toggle` (the list
   * shortcuts), one that is all `kind` already goes back to body text. A table cell,
   * a caption, a picture or a contents block keeps what it is.
   */
  setKind(kind: Block['kind'], toggle = false): void {
    const c = this.caret();
    if (!c) return;
    const span = this.#span();
    const body = this.store.doc.body;
    const at = (id: string) => body.findIndex(b => b.id === id);
    const ids = new Set((span
      ? body.slice(at(span.a.id), at(span.b.id) + 1)
      : body.filter(b => b.id === c.id)).filter(b => RESTYLED.has(b.kind)).map(b => b.id));
    if (!ids.size) return;
    if (toggle && body.every(b => !ids.has(b.id) || b.kind === kind)) kind = 'para';
    this.store.breakRun();
    this.#runId = null;
    this.store.commit(d => {
      for (const b of d.body) {
        if (!ids.has(b.id)) continue;
        b.kind = kind;
        // a level left behind on a paragraph is dead data that reappears the
        // moment somebody makes it a list again, at a depth they did not choose
        if (!isList(kind)) delete b.level;
      }
    }, { scope: span ? 'doc' : { block: c.id } });
    this.render();
    if (span) this.#select(span.a, span.b); else this.setCaret(c);
    this.onChange?.();
  }

  // ───────────────────────────────────────────────────────────── keys

  #keydown = (e: KeyboardEvent): void => {
    // Tab indents a list item. It is NOT swallowed elsewhere: in a document
    // that is not a list, Tab must still move focus out of the editor, which is
    // the only way a keyboard user leaves it.
    if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      // A table cell claims Tab first: inside a grid it means "next cell", and
      // indenting a cell would mean nothing.
      if (this.#nextCell(e.shiftKey) || this.indent(e.shiftKey ? -1 : 1)) e.preventDefault();
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    if (!mod) return;
    const k = e.key.toLowerCase();
    if (k === 'z') {
      e.preventDefault();
      let c = this.caret();
      const hint = this.#undoCaret;
      if (!e.shiftKey && hint && hint.depth === this.store.undoDepth
          && JSON.stringify(this.store.block(hint.caret.id)) === hint.block) {
        c = hint.caret;
        this.#undoCaret = null;
      }
      if (e.shiftKey) this.store.redo(); else this.store.undo();
      this.#runId = null;
      this.render();
      if (c && this.#el(c.id)) this.setCaret(c);
      this.onChange?.();
      return;
    }
    if (k === 'b' || k === 'i' || k === 'u') {
      e.preventDefault();
      this.toggle(k === 'b' ? 'b' : k === 'i' ? 'i' : 'u');
    }
  };

  /**
   * The marks in force at the caret.
   *
   * The same answer `onSelection` pushes, available to ASK for. A panel that
   * rebuilds itself needs the state at the moment it rebuilds, and a single
   * push callback can only have one subscriber — so a second consumer either
   * hijacks it or mirrors it into a variable that is stale by definition.
   */
  activeMarks(): Set<MarkType> {
    const c = this.caret();
    if (!c) return new Set();
    const blk = this.store.block(c.id);
    if (!blk) return new Set();
    return activeAt(blk.marks ?? [], c.to !== undefined ? Math.min(c.at, c.to) + 1 : c.at);
  }

  #selectionChange = (): void => {
    const at = this.#ends()?.[1];
    if (at) { this.#place = this.#hold(this.#real(at)); this.#arrive(this.#place.id); }
    if (!this.onSelection) return;
    const marks = this.activeMarks();
    if (!this.caret()) return;
    this.onSelection(marks);
  };

  destroy(): void {
    this.host.removeEventListener('beforeinput', this.#beforeInput);
    this.host.removeEventListener('input', this.#input);
    this.host.removeEventListener('keydown', this.#keydown);
    this.host.removeEventListener('paste', this.#paste);
    this.host.removeEventListener('copy', this.#copy);
    this.host.removeEventListener('cut', this.#cut);
    this.host.removeEventListener('dragstart', this.#dragstart);
    document.removeEventListener('selectionchange', this.#selectionChange);
    this.host.removeEventListener('compositionstart', this.#compose);
    this.host.removeEventListener('compositionend', this.#compose);
    this.host.removeEventListener('mousedown', this.#press);
    for (const k of ['mouseup', 'dragend', 'drop', 'blur']) removeEventListener(k, this.#unpress, true);
    for (const k of ['mousemove', 'keydown']) removeEventListener(k, this.#over, true);
    this.host.removeEventListener('blur', this.#over);
    clearTimeout(this.#limit);
  }
}

/** How many of the letters in `runs` come before `at`. */
const before = (runs: readonly (readonly [number, number])[], at: number): number =>
  runs.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, at) - a), 0);

/**
 * The kind a typed marker asks for: the text before the caret, which ends in
 * the space that completed it (a non-breaking one too: a browser types one at
 * the end of a line where a plain space would collapse).
 */
export function autoformatKind(before: string): Block['kind'] | null {
  const m = /^(#{1,3}|[-*]|1[.)]|>)[ \u00a0]$/.exec(before);
  if (!m) return null;
  const k = m[1];
  return k === '#' ? 'h1' : k === '##' ? 'h2' : k === '###' ? 'h3'
    : k === '-' || k === '*' ? 'ul' : k === '>' ? 'quote' : 'ol';
}

/** Blocks whose text the caret edits; the rest (picture, formula, contents) are atoms. */
const TEXT_KINDS: ReadonlySet<Block['kind']> = new Set<Block['kind']>(['para', 'h1', 'h2', 'h3', 'quote', 'ul', 'ol', 'cell', 'caption']);

/**
 * `cur` appended to `prev`, which keeps its identity, kind and paragraph
 * settings. Everything anchored by offset into `cur` — marks, footnotes,
 * cross-references, citations, fields — moves with its words. (The join this
 * replaced carried only marks and footnotes, so Backspace before a paragraph
 * with a citation in it dropped the citation.)
 */
function joinBlocks(prev: Block, cur: Block): Block {
  const at = prev.text.length;
  const out: Block = { ...prev, text: prev.text + cur.text };
  const marks = [...(prev.marks ?? []), ...(cur.marks ?? []).map(m => ({ ...m, from: m.from + at, to: m.to + at }))];
  if (marks.length) out.marks = marks; else delete out.marks;
  for (const key of ATOM_KEYS) {
    const list = [...(prev[key] ?? []), ...(cur[key] ?? []).map(x => ({ ...x, at: x.at + at }))];
    if (list.length) (out as Record<string, unknown>)[key] = list; else delete out[key];
  }
  return out;
}

/**
 * Split `d.body[i]` at `at`, in place, inside the caller's commit. Returns
 * the new tail block's id.
 */
function splitIn(d: TypeDoc, i: number, at: number): string | null {
  const src = d.body[i];
  if (!src) return null;
  const head = spliceKeep(src, 0, at);
  const tail: Block = {
    id: uid(),
    // a heading's continuation is a paragraph — nobody wants two headings;
    // a list item's continuation is another item at the same level, which is
    // what makes a list feel like a list rather than a kind you re-pick
    kind: src.kind === 'para' || src.kind === 'quote' || isList(src.kind) ? src.kind : 'para',
    text: src.text.slice(at),
  };
  if (isList(src.kind) && src.level) tail.level = src.level;
  Object.assign(tail, shiftPast(src, at));
  d.body.splice(i, 1, head, tail);
  commentsOnSplit(d, src.id, at, src.text.length, tail.id);
  return tail.id;
}

/** A clipboard event aimed at a form field on the paper (a dialog, an editor box) is that field's. */
const fieldTarget = (e: Event): boolean =>
  !!(e.target as Element | null)?.closest?.('input, textarea, select');

/** Blocks without a caret that a copy takes along. */
const CARRIED: ReadonlySet<Block['kind']> = new Set<Block['kind']>(['image', 'math', 'toc']);

/** A fragment that can share a block with the text around the caret. */
const joinable = (f: Frag): boolean => f.kind !== 'cell' && f.kind !== 'image' && TEXT_KINDS.has(f.kind);

/**
 * Put pasted fragments into `d.body[k]` at `at`, inside the caller's commit.
 * Returns where the caret goes: just after what was pasted.
 *
 * One line of text, or anything pasted into a heading, a table cell or a
 * caption, or into a tracked document, goes in INLINE: the fragments' text
 * (joined by spaces) and their marks, spliced into the block, so no new
 * structure appears where there can be none — and in a tracked document the
 * insertion is recorded the way typing is (`put` runs trackEdit), because a
 * paragraph break cannot be. Otherwise the block is split at the caret, as
 * Enter splits it: the first fragment joins the head, the last joins the
 * tail, and the ones between become blocks of their own with fresh ids.
 * Marks, atoms and comment threads on the split block follow splitIn's rules.
 */
function insertIn(d: TypeDoc, k: number, at: number, frags: Frag[],
                  o: { plain: boolean; tracked: boolean; put: (k: number, next: Block, caret?: number) => Block; leftOut: () => void }): Caret {
  const host = d.body[k];
  if (!host || !TEXT_KINDS.has(host.kind)) return { id: host?.id ?? '', at };
  let fs = frags.filter(f => f.kind === 'image' ? !!f.image : true);
  if (!fs.length) return { id: host.id, at };
  // a picture is a paragraph of its own; into a heading it goes as one, after it
  const picture = fs.some(f => f.kind === 'image');
  const intoInline = o.tracked || host.kind === 'cell' || host.kind === 'caption' || (/^h[1-3]$/.test(host.kind) && !picture);
  if (intoInline && picture) o.leftOut();
  if (intoInline || (fs.length === 1 && joinable(fs[0]))) {
    let text = '';
    const marks: Mark[] = [];
    for (const f of fs) {
      if (f.kind === 'image' || f.kind === 'toc') continue;
      if (text && f.text) text += ' ';
      for (const m of f.marks ?? []) marks.push({ ...m, from: m.from + text.length, to: m.to + text.length });
      if (f.kind === 'math') marks.push({ t: 'math', from: text.length, to: text.length + f.text.length });
      text += f.text;
    }
    if (!text) return { id: host.id, at };
    let next = insertInline(host, at, text, marks);
    // a heading, quote or list item pasted into an EMPTY paragraph becomes one
    const f = fs[0];
    if (!o.plain && !intoInline && host.kind === 'para' && host.text === '' && f.kind !== 'para') {
      next = { ...next, kind: f.kind, ...(f.caption ? { caption: f.caption } : {}) };
      if (f.level) next.level = f.level;
    }
    o.put(k, next, at + text.length);
    return { id: host.id, at: at + text.length };
  }
  // Plain lines continue the block they land in, the way Enter continues it:
  // in a list they are items at its level, in a quote more of the quote.
  if (o.plain) {
    const kind: Block['kind'] = host.kind === 'quote' || isList(host.kind) ? host.kind : 'para';
    fs = fs.map(f => ({ ...f, kind, ...(isList(kind) && host.level ? { level: host.level } : {}) }));
  }
  const blocks: Block[] = fs.map(f => ({ ...f, id: uid() }) as Block);
  const wasEmpty = host.text === '' && host.kind === 'para';
  const tailId = splitIn(d, k, at);
  if (!tailId) return { id: host.id, at };
  let head = d.body[k], tail = d.body[k + 1];
  // the first fragment joins the head (which keeps its id)
  if (joinable(blocks[0])) {
    const first = blocks.shift()!;
    let joined = joinBlocks(head, first);
    if (head.text === '' && head.kind === 'para' && first.kind !== 'para') {
      joined = { ...joined, kind: first.kind, ...(first.caption ? { caption: first.caption } : {}) };
      if (first.level) joined.level = first.level; else delete joined.level;
    }
    commentsOnEdit(d, head.id, head.text, joined.text);
    head = joined;
  }
  // the last joins the tail, which takes its kind: it is the pasted paragraph,
  // continued by the words that were after the caret
  let caret: Caret = { id: tail.id, at: 0 };
  if (blocks.length && joinable(blocks[blocks.length - 1])) {
    const last = blocks.pop()!;
    const joined = joinBlocks({ ...last, id: tail.id }, tail);
    commentsOnEdit(d, tail.id, tail.text, joined.text);
    caret = { id: tail.id, at: last.text.length };
    tail = joined;
  }
  // a table or a picture pasted into an empty paragraph takes its place
  const keepHead = !(wasEmpty && head.text === '' && !joinable(fs[0])
                     && !ATOM_KEYS.some(key => head[key]?.length));
  // not splice(…blocks): a long paste has more of them than a call takes arguments
  d.body = [...d.body.slice(0, k), ...(keepHead ? [head] : []), ...blocks, tail, ...d.body.slice(k + 2)];
  return caret;
}

/**
 * `text` (with its own `marks`) spliced into `b` at `at`. Formatting that
 * strictly surrounds the caret carries over the pasted words, as it would
 * over typed ones; formatting that merely ends or starts at the caret does
 * not. A tracked change is never stretched over the pasted words.
 */
function insertInline(b: Block, at: number, text: string, marks: Mark[]): Block {
  const out = spliceText(b, at, 0, text);
  const n = text.length;
  const kept: Mark[] = [];
  for (const m of b.marks ?? []) {
    if (m.to <= at) kept.push({ ...m });
    else if (m.from >= at) kept.push({ ...m, from: m.from + n, to: m.to + n });
    else if (m.t === 'ins' || m.t === 'del') kept.push({ ...m, to: at }, { ...m, from: at + n, to: m.to + n });
    else kept.push({ ...m, to: m.to + n });
  }
  for (const m of marks) kept.push({ ...m, from: m.from + at, to: m.to + at });
  const ms = normalize(kept, out.text.length);
  if (ms.length) out.marks = ms; else delete out.marks;
  return out;
}

/** Offset-anchored atoms on a block: each entry has an `at` into `text`. */
const ATOM_KEYS = ['notes', 'refs', 'cites', 'fields'] as const;

/**
 * The text from `from` to `to`, rebased to 0, with marks clipped to it and
 * every atom from `from` to `to` INCLUSIVE kept (an atom sits between two
 * characters, so one at either edge belongs to this piece).
 */
function spliceKeep(b: Block, from: number, to: number): Block {
  const text = b.text.slice(from, to);
  const out: Block = { ...b, text };
  const marks = (b.marks ?? [])
    .map(m => ({ ...m, from: Math.max(0, m.from - from), to: Math.min(to - from, m.to - from) }))
    .filter(m => m.to > m.from);
  if (marks.length) out.marks = marks; else delete out.marks;
  for (const key of ATOM_KEYS) {
    const list = (b[key] ?? []).filter(n => n.at >= from && n.at <= to).map(n => ({ ...n, at: n.at - from }));
    if (list.length) (out as Record<string, unknown>)[key] = list; else delete out[key];
  }
  return out;
}

/**
 * The tail of a split: marks and atoms from `at`, rebased to 0. An atom
 * exactly at the split stays with the head. (This carried only marks and
 * footnotes; cross-references, citations and fields stayed on the head at
 * offsets past its end.)
 */
function shiftPast(b: Block, at: number): Partial<Pick<Block, 'marks' | typeof ATOM_KEYS[number]>> {
  const len = b.text.length - at;
  const out: Record<string, unknown> = {};
  const marks = (b.marks ?? [])
    .map(m => ({ ...m, from: Math.max(0, m.from - at), to: Math.min(len, m.to - at) }))
    .filter(m => m.to > m.from);
  if (marks.length) out.marks = marks;
  for (const key of ATOM_KEYS) {
    const list = (b[key] ?? []).filter(n => n.at > at).map(n => ({ ...n, at: n.at - at }));
    if (list.length) out[key] = list;
  }
  return out;
}

export { TAG, renderBlock };
export type { TypeDoc };
