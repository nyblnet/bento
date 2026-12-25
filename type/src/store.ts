// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Document state and undo.
//
// TWO THINGS THIS GETS RIGHT ON PURPOSE.
//
// 1. SCOPED SNAPSHOTS. bento/spaces measured the naive version: stringifying
//    the whole document on every checkpoint left an undo depth of NINE on a
//    200-page handbook, because nine snapshots exhausted the memory budget. A
//    typing run here records only the BLOCK it touched. That is fast and deep —
//    and it is only correct while the mutation touched nothing else, so `doc`
//    stays the default and callers must ASK for the narrow scope.
//
// 2. PRESENTATION IS NOT AN EDIT. Repagination, typesetting and footnote
//    placement all mutate the DOM and none of them mutate the document, so they
//    cannot enter the undo stack — there is no path from them to `commit`. The
//    spike proved this matters: five typed characters must cost five undo
//    presses, not five plus however many times the page re-laid-out.

import type { Block, TypeDoc } from './model.ts';
import { copyIsReceiveOnly } from './model.ts';
import { spliceText } from './model.ts';
import { isKnownKind } from './kinds.ts';
import { edits, rebase, rebaseField, type RemoteChange } from './follow.ts';
import { shiftAnchor, textEdit } from './comments.ts';
import { FROM_LIVE, applyRestore, type RestoreDirection } from '../../kernel/src/docfields.ts';
import { RESTORE_RULES } from './restorerules.ts';

/** `theirs`: somebody else has since worked on what this step would take away. */
type Snap =
  | { kind: 'doc'; doc: TypeDoc; theirs?: true }
  | { kind: 'block'; id: string; index: number; block: Block; anchors: Anchors; theirs?: true };
/** Where the comments on a block stood in its text, by their key in the document. */
type Anchors = Record<string, { from: number; to: number; orphan?: true }>;

export type Scope = 'doc' | { block: string };
type Listener = (doc: TypeDoc) => void;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const LIMIT = 200;

/**
 * What undo and redo must NEVER move: the open file's identity and capability.
 *
 * A whole-document snapshot carries every field the document had, so swapping
 * one in used to roll these back too — measured on this code before the fix:
 * "Reset access" then ⌘Z put the REVOKED room key back (a copy you had just
 * cut off could rejoin the next time you went live), and "Stop sharing" then
 * ⌘Z turned sharing back on. ⌘Z means "undo what I wrote", not "undo who this
 * file is or who may reach it".
 *
 * So undo/redo move CONTENT and take these from the live document:
 *   docId    — identity; regenerating or reverting it orphans autosave,
 *              recovery and sync for the file
 *   collab   — the room, its keys and whether it is on: capability, and the
 *              thing #588's read-only lock reads, so undo can never unlock a
 *              view-only copy
 *   readonly — the file's mode
 * Now the shared kernel list (kernel/src/docfields.ts), re-exported here. The
 * kernel superset also carries `template`, which type has no field for — keeping
 * a field the document never has is a no-op.
 *
 * Consequence worth knowing: undoing a whole-document REPLACE (Replace from
 * JSON, loadDoc, restoring a recovery snapshot) brings back the earlier
 * CONTENT under the identity that replace brought in — identity is not
 * undoable, whichever action changed it. bento/slides behaves the same.
 */
export { FROM_LIVE };

export function keepLiveIdentity(doc: TypeDoc, live: TypeDoc): void {
  const d = doc as unknown as Record<string, unknown>;
  const l = live as unknown as Record<string, unknown>;
  for (const k of FROM_LIVE) {
    if (l[k] !== undefined) d[k] = l[k];
    else delete d[k];
  }
}

export class Store {
  #doc: TypeDoc;
  #undo: Snap[] = [];
  #redo: Snap[] = [];
  #listeners = new Set<Listener>();
  /** the open coalescing run, so a burst of typing is ONE undo step */
  #run: string | null = null;

  constructor(doc: TypeDoc) { this.#doc = doc; this.#relock(); }

  /**
   * True while the document is a RECEIVE-ONLY copy (a view-only reader, or a
   * live-show audience member). User edits are refused; see `commit`.
   *
   * DERIVED from the document and recomputed on every change, never set once
   * at boot. A copy can arrive in a running editor by load, by `loadDoc`, by
   * restoring a recovery snapshot, or by undoing a replace — and bento/slides
   * found the version of this lock that was decided only at build time, which
   * a dropped-in reader copy simply walked past. Deriving it means there is no
   * path to forget.
   */
  #locked = false;
  get locked(): boolean { return this.#locked; }
  #relock(): void { this.#locked = copyIsReceiveOnly(this.#doc.collab); }

  get doc(): TypeDoc { return this.#doc; }
  get canUndo(): boolean { return this.#undo.length > 0; }
  get canRedo(): boolean { return this.#redo.length > 0; }
  /** depth, for diagnostics and for proving the scoped-snapshot claim */
  get undoDepth(): number { return this.#undo.length; }

  on(fn: Listener): () => void { this.#listeners.add(fn); return () => this.#listeners.delete(fn); }
  #emit() { this.#relock(); for (const fn of this.#listeners) fn(this.#doc); }

  #snap(scope: Scope): Snap {
    if (scope === 'doc') return { kind: 'doc', doc: clone(this.#doc) };
    const index = this.#doc.body.findIndex(b => b.id === scope.block);
    if (index < 0) return { kind: 'doc', doc: clone(this.#doc) };
    return { kind: 'block', id: scope.block, index, block: clone(this.#doc.body[index]), anchors: this.#anchors(scope.block) };
  }

  #anchors(id: string): Anchors {
    const out: Anchors = {};
    for (const [k, th] of Object.entries(this.#doc.comments ?? {})) {
      if (th?.block === id) out[k] = { from: th.from, to: th.to, ...(th.orphan ? { orphan: true } : {}) };
    }
    return out;
  }

  /**
   * Put the comments on a block back where they stood in the text that comes back.
   * Only where they stand: what was said since, or resolved, stays, and a comment that
   * is gone stays gone. One made since the step moves along with its words.
   */
  #replaceAnchors(id: string, to: Anchors, text: string, back: string): void {
    const all = this.#doc.comments;
    if (!all) return;
    const e = textEdit(text, back), out = { ...all };
    let moved = false;
    for (const [k, th] of Object.entries(all)) {
      if (th?.block !== id) continue;
      const known = Object.hasOwn(to, k);
      if (!known && (th.orphan || !e)) continue;
      const a: Anchors[string] = known ? to[k] : shiftAnchor(th, e!.at, e!.removed, e!.added.length, back.length) ?? { from: th.from, to: th.to, orphan: true as const };
      if (a.from === th.from && a.to === th.to && !!a.orphan === !!th.orphan) continue;
      const { orphan: _was, ...rest } = th;
      out[k] = { ...rest, ...a };
      moved = true;
    }
    if (moved) this.#doc.comments = out;
  }

  #push(s: Snap) {
    this.#undo.push(s);
    if (this.#undo.length > LIMIT) this.#undo.shift();
    this.#redo.length = 0;
  }

  /**
   * Mutate the document.
   *
   * `run` names a coalescing group: successive commits with the SAME run share
   * one undo step, which is how a typed word is one press of ⌘Z rather than
   * five. Any commit without a run, or with a different one, closes the group.
   */
  commit(fn: (doc: TypeDoc) => void,
         opts: { scope?: Scope; run?: string; system?: boolean; undoable?: boolean } = {}): void {
    // A receive-only copy takes no USER edits — the relay would drop them, so
    // they would live only here and quietly diverge this file from the room it
    // claims to follow. `system` is for the sync session's own bookkeeping
    // (materialising a peer's published images, kernel session.ts
    // resolveBlobs), which a reader needs more than anyone: blocking it would
    // leave every reader looking at empty pictures.
    if (this.#locked && !opts.system) return;
    const scope = opts.scope ?? 'doc';
    const run = opts.run ?? null;
    // `undoable: false` is for HISTORY writes (⋯ → Snapshot): they are a record,
    // not an edit, so ⌘Z must not take them back. Safe only because a
    // document-level undo keeps history LIVE (#apply below): undoing an
    // earlier edit restores the content of before it, never the history.
    // A block of a kind only a NEWER build knows is read-only here (kinds.ts):
    // it may be moved or deleted whole, never changed. Enforced at the one door
    // every edit goes through, because some forty commands act on "the block at
    // the caret" (bold, alignment, style, insert …) and one that forgot to ask
    // would rewrite signed content this build cannot read. A remote edit
    // (touch) and a load (replace) do not come this way.
    const sealed = this.#unknownBlocks();
    if (scope !== 'doc' && sealed.has(scope.block)) return;
    if (opts.undoable !== false && !this.#together && (run === null || run !== this.#run)) this.#push(this.#snap(scope));
    this.#run = opts.undoable === false ? this.#run : run;
    fn(this.#doc);
    if (sealed.size) this.#doc.body.forEach((b, i) => {
      const was = sealed.get(b.id);
      if (was !== undefined && JSON.stringify(b) !== was) this.#doc.body[i] = JSON.parse(was) as Block;
    });
    this.#emit();
  }

  /** The blocks this build must not change, as they are now, by id. Empty — and
   *  cheap — for every document without one. */
  #unknownBlocks(): Map<string, string> {
    const out = new Map<string, string>();
    for (const b of this.#doc.body) if (!isKnownKind(b.kind)) out.set(b.id, JSON.stringify(b));
    return out;
  }

  #together = false;
  /** The edits `fn` makes are one undo step. */
  together(fn: () => void): void {
    if (this.#locked) return;
    this.#push(this.#snap('doc'));
    this.#together = true;
    try { fn(); } finally { this.#together = false; this.#run = null; }
  }

  /** End the current typing run, so the next edit starts a new undo step. */
  breakRun(): void { this.#run = null; }

  /**
   * Announce a change that was made to the document from OUTSIDE — a remote
   * collaborator's edit applied surgically by the sync session.
   *
   * Deliberately NOT `commit`: a remote edit must not land on this person's
   * undo stack. ⌘Z means "undo what I did", and pushing a snapshot here would
   * make it revert a colleague's paragraph instead — while also making their
   * edit re-appear on redo, which is worse.
   */
  touch(change?: RemoteChange): void {
    if (change) for (const s of [...this.#undo, ...this.#redo]) if (!s.theirs && !this.#rebase(s, change)) s.theirs = true;
    this.#emit();
  }

  /**
   * Make a peer's edit in a kept step too. A step holds a whole block, or the whole
   * document, as it was: put back unchanged, it would also take out everything
   * others wrote since, here and then in every other copy.
   *
   * False when that cannot be done: the step would remove the very paragraph they
   * wrote in (the second half of one I split), or we changed the same setting. Such a
   * step is refused when its turn comes (undo). An undo is done whole or not at all.
   */
  #rebase(s: Snap, c: RemoteChange): boolean {
    if (s.kind === 'block') {
      if (c.removed.has(s.id)) return false;
      const was = c.edited.has(s.id) ? c.was(s.id) : undefined, now = was && this.block(s.id);
      if (!was || !now) return true;
      const b = rebase(s.block, was, now, spliceText);
      if (!b) return false;
      for (const [k, a] of Object.entries(s.anchors)) {
        if (a.orphan) continue;
        let at: { from: number; to: number } | null = a;
        for (const e of edits(s.block.text, b.text).reverse()) at &&= shiftAnchor(at, e.from, e.to - e.from, e.text.length, Infinity);
        s.anchors[k] = at ? { from: at.from, to: at.to } : { ...a, orphan: true };
      }
      s.block = b;
      return true;
    }
    const d = s.doc as unknown as Record<string, unknown>, live = this.#doc as unknown as Record<string, unknown>;
    const fields: [string, unknown][] = [];
    for (const k of c.fields) {
      const old = c.before.fields.get(k), to = rebaseField(d[k], old ? JSON.parse(old) : undefined, live[k]);
      if (!to) return false;
      fields.push([k, to.value]);
    }
    let body = s.doc.body;
    const redone: [number, Block][] = [];
    for (const id of c.edited) {
      const n = this.#doc.body.findIndex(b => b.id === id), now = this.#doc.body[n], was = c.was(id);
      const i = body[n]?.id === id ? n : body.findIndex(b => b.id === id);      // mostly where it is now
      if (i < 0 || !now || !was) return false;
      const b = rebase(body[i], was, now, spliceText, true);
      if (!b) return false;
      redone.push([i, b]);
    }
    const at = c.removed.size || c.added.size ? new Set(body.map(b => b.id)) : new Set<string>();
    for (const id of c.removed) if (!at.has(id)) return false;
    for (const [i, b] of redone) body[i] = b;
    if (c.removed.size) body = body.filter(b => !c.removed.has(b.id));
    if (c.added.size) {
      body = [...body];
      this.#doc.body.forEach((b, i) => {
        if (!c.added.has(b.id) || at.has(b.id)) return;
        let to = 0;
        for (let k = i - 1; k >= 0; k--) {
          const j = body.findIndex(x => x.id === this.#doc.body[k].id);
          if (j >= 0) { to = j + 1; break; }
        }
        body.splice(to, 0, clone(b));
      });
    }
    for (const [k, v] of fields) if (v === undefined) delete d[k]; else d[k] = v;
    // A picture a peer added since: the step would drop its bytes (they are not among
    // the compared fields, being large). Kept by reference, never copied.
    for (const k of ['assets', 'blobs']) {
      const have = live[k] as Record<string, unknown> | undefined;
      if (have) d[k] = { ...have, ...(d[k] as Record<string, unknown> | undefined) };
    }
    s.doc.body = body;
    return true;
  }

  /** fires when an undo or redo was refused, so that the person can be told why */
  onRefused: (() => void) | null = null;
  /** A step that would take somebody else's work away is dropped, and nothing changes. */
  #refuse(s: Snap): boolean {
    if (!s.theirs) return false;
    this.#run = null;
    this.onRefused?.();
    return true;
  }

  /** Replace the whole document — loading a file, or restoring a revision. */
  /**
   * Restore a whole document, as ONE undoable step, in a direction:
   *   'back'     a version from About's version history
   *   'recover'  the crash-recovery banner's snapshot (a newer copy of this doc)
   * See restorerules.ts. A paste is not a restore — it uses replace().
   */
  restore(doc: TypeDoc, direction: RestoreDirection): void {
    this.#push({ kind: 'doc', doc: clone(this.#doc) });
    this.#run = null;
    this.#doc = applyRestore(this.#doc, doc, direction, RESTORE_RULES[direction]);
    this.#emit();
  }

  /**
   * Forget every undo and redo step.
   *
   * For an action that changes WHICH document this is — starting a new one
   * from a template. Undo restores content and keeps identity and history live
   * (see the header), so an undo step reaching back across an identity change
   * would bring the old text back under the new docId, without its signatures,
   * revisions or room: a detached copy that autosave files under the wrong id.
   * After a new document there is nothing to undo into.
   */
  clearHistory(): void {
    this.#undo.length = 0;
    this.#redo.length = 0;
    this.#run = null;
  }

  replace(doc: TypeDoc): void {
    this.#push({ kind: 'doc', doc: clone(this.#doc) });
    this.#run = null;
    this.#doc = doc;
    this.#emit();
  }

  #apply(s: Snap): Snap {
    if (s.kind === 'doc') {
      const inverse: Snap = { kind: 'doc', doc: clone(this.#doc) };
      // Going BACK (undo or redo): content follows the snapshot, history stays
      // live, identity/mode/capability stay live (restorerules.ts). So undo
      // can never discard a revision, and comments undo like any edit.
      this.#doc = applyRestore(this.#doc, s.doc, 'back', RESTORE_RULES.back);
      return inverse;
    }
    // A block snapshot restores that block in place. If the block is gone (a
    // later whole-doc edit removed it) fall back to re-inserting at the index
    // it had, rather than dropping the user's text on the floor.
    const at = this.#doc.body.findIndex(b => b.id === s.id);
    if (at >= 0) {
      const inverse: Snap = { kind: 'block', id: s.id, index: at, block: clone(this.#doc.body[at]), anchors: this.#anchors(s.id) };
      this.#replaceAnchors(s.id, s.anchors, inverse.block.text, s.block.text);
      this.#doc.body[at] = s.block;
      return inverse;
    }
    const index = Math.min(s.index, this.#doc.body.length);
    const inverse: Snap = { kind: 'doc', doc: clone(this.#doc) };
    this.#replaceAnchors(s.id, s.anchors, '', s.block.text);
    this.#doc.body.splice(index, 0, s.block);
    return inverse;
  }

  undo(): boolean {
    const s = this.#undo.pop();
    if (!s || this.#refuse(s)) return false;
    this.#redo.push(this.#apply(s));
    this.#run = null;
    this.#emit();
    return true;
  }

  redo(): boolean {
    const s = this.#redo.pop();
    if (!s || this.#refuse(s)) return false;
    this.#undo.push(this.#apply(s));
    this.#run = null;
    this.#emit();
    return true;
  }

  block(id: string): Block | undefined { return this.#doc.body.find(b => b.id === id); }
}
