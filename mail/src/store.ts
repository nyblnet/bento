// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Document state, undo, and the unsaved flag.
//
// Undo is snapshot-based with a cap, and the snapshots SHARE the message
// sources. A mailbox is mostly `raw` strings, megabytes of them; strings are
// immutable, so a structural copy (new objects and arrays, the same string
// values) costs the size of the index rather than the size of the mail. A
// JSON round trip would copy every message on every edit.
//
// A message's summary (`sum`) is shared too: it is derived from `raw` and is
// REPLACED with a new object when the source changes, never edited in place
// (search.ts caches by its identity for the same reason). Sharing it halves
// the objects an edit copies on a large mailbox.
//
// Pure: no DOM, so the rig can run it under node.

import type { MailDoc } from './model.ts';
import { FROM_LIVE } from '../../kernel/src/docfields.ts';

/** `remote`: mail synced from an account was put into (or taken out of) the
 *  open document by `project`. Not an edit: no undo step, not unsaved. */
export type StoreEvent = 'commit' | 'undo' | 'redo' | 'replace' | 'saved' | 'remote';
export type Listener = (doc: MailDoc, why: StoreEvent) => void;

interface Snap { doc: MailDoc; label: string; step: number }

const LIMIT = 100;

/** A structural copy: containers are new, strings (and summaries) are shared.
 *  Written for speed: it runs on every edit, over every message. Primitives
 *  are copied without a call, arrays by index. */
function clone<T>(v: T): T {
  if (Array.isArray(v)) {
    const n = v.length;
    const out = new Array(n);
    for (let i = 0; i < n; i++) { const x = v[i]; out[i] = x === null || typeof x !== 'object' ? x : clone(x); }
    return out as unknown as T;
  }
  if (v !== null && typeof v === 'object') {
    const src = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k in src) {
      if (!Object.hasOwn(src, k) || k === '__proto__') continue;
      const x = src[k];
      out[k] = x === null || typeof x !== 'object' ? x : k === 'sum' && typeof src.raw === 'string' ? x : clone(x);
    }
    return out as T;
  }
  return v;
}

/**
 * Undo and redo move CONTENT. The open file's identity and capability
 * (kernel FROM_LIVE: docId, collab, readonly, template) stay the live
 * document's, so no snapshot can bring back an old id or a revoked key.
 */
function keepLive(restored: MailDoc, live: MailDoc): MailDoc {
  const r = restored as Record<string, unknown>;
  const l = live as Record<string, unknown>;
  for (const k of FROM_LIVE) {
    if (Object.hasOwn(l, k) && l[k] !== undefined) r[k] = l[k];
    else delete r[k];
  }
  return restored;
}

export class Store {
  #doc: MailDoc;
  #undo: Snap[] = [];
  #redo: Snap[] = [];
  #listeners = new Set<Listener>();
  #dirty = false;
  #rev = 0;
  #steps = 0;
  #also: ((doc: MailDoc) => void) | null = null;
  /** Brings a restored snapshot in step with what is not the person's doing
   *  and came since (a server's mail, sync.ts), before anyone sees it: else
   *  an undo would show, for a moment, a mailbox without the newest mail, and
   *  close what is open in it. */
  onRestore: ((doc: MailDoc) => void) | null = null;

  constructor(doc: MailDoc) { this.#doc = doc; }

  get doc(): MailDoc { return this.#doc; }
  /** True from the first change until `markSaved()`. */
  get dirty(): boolean { return this.#dirty; }
  /** Counts every change. A save notes it before writing and hands it back to
   *  `markSaved`, so an edit made while the write was in flight stays unsaved. */
  get rev(): number { return this.#rev; }
  get canUndo(): boolean { return this.#undo.length > 0; }
  get canRedo(): boolean { return this.#redo.length > 0; }
  /** What the next undo / redo would take back or reapply ('' when unnamed or none). */
  get undoLabel(): string { return this.#undo.at(-1)?.label ?? ''; }
  get redoLabel(): string { return this.#redo.at(-1)?.label ?? ''; }

  /** Which change the next undo takes back: a number no other step has, 0 for
   *  none. An Undo offered for one change (the toast, views.ts) holds while
   *  this is still that change: time passing (`settle`) and a sync (`project`)
   *  are no steps, so neither takes the offer away. */
  get undoStep(): number { return this.#undo.at(-1)?.step ?? 0; }

  /** Subscribe; returns the unsubscribe. */
  on(fn: Listener): () => void { this.#listeners.add(fn); return () => this.#listeners.delete(fn); }
  #emit(why: StoreEvent) { if (why !== 'saved' && why !== 'remote') this.#rev++; for (const fn of this.#listeners) fn(this.#doc, why); }

  #push(label: string) {
    this.#undo.push({ doc: clone(this.#doc), label, step: ++this.#steps });
    if (this.#undo.length > LIMIT) this.#undo.shift();
    this.#redo.length = 0;
  }

  /**
   * Mutate the document in place, as one undo step. `label` names the step
   * for an Undo menu. If the mutator throws, the document is put back and
   * nothing is recorded.
   */
  commit(mutator: (doc: MailDoc) => void, label = ''): void {
    const before = clone(this.#doc);
    const also = this.#also;
    this.#also = null;
    try { mutator(this.#doc); also?.(this.#doc); }
    catch (e) { this.#doc = before; throw e; }
    this.#undo.push({ doc: before, label, step: ++this.#steps });
    if (this.#undo.length > LIMIT) this.#undo.shift();
    this.#redo.length = 0;
    this.#doc.modified = new Date().toISOString();
    this.#dirty = true;
    this.#emit('commit');
  }

  /** `fn` goes into the commit that follows at once, so one undo takes both
   *  back. If none does, it is settled, as time passing is. */
  alsoNext(fn: (doc: MailDoc) => void): void {
    this.#also = fn;
    queueMicrotask(() => { if (this.#also === fn) { this.#also = null; this.settle(fn); } });
  }

  /**
   * A change no one made: time passing (a snooze ending, snooze.ts). It is
   * applied to the document AND to every undo and redo snapshot, and is not
   * an undo step: Undo takes back what the person did last, never the clock,
   * and no undo brings back a state time has already moved past. `mutator`
   * must therefore be safe on any copy of the document.
   */
  settle(mutator: (doc: MailDoc) => void): void {
    mutator(this.#doc);
    for (const s of this.#undo) mutator(s.doc);
    for (const s of this.#redo) mutator(s.doc);
    this.#doc.modified = new Date().toISOString();
    this.#dirty = true;
    this.#emit('commit');
  }

  /** Replace the whole document (loadDoc, Replace from JSON), undoably. */
  replace(doc: MailDoc, label = ''): void {
    this.#push(label);
    this.#doc = doc;
    this.#dirty = true;
    this.#emit('replace');
  }

  /**
   * Put what a provider account holds into the open document, or take it out
   * (sync.ts, through remote.ts). NOT an edit: no undo step, the unsaved flag
   * and `rev` are untouched, and none of it reaches a file (outgoing.ts leaves
   * projected mail out). Listeners hear 'remote', unless the mutator returns
   * false: nothing changed, so nothing is repainted.
   */
  project(mutator: (doc: MailDoc) => boolean | void): void {
    if (mutator(this.#doc) === false) return;
    this.#emit('remote');
  }

  undo(): boolean {
    const s = this.#undo.pop();
    if (!s) return false;
    this.#redo.push({ doc: clone(this.#doc), label: s.label, step: 0 });
    this.#doc = keepLive(s.doc, this.#doc);
    this.onRestore?.(this.#doc);
    this.#dirty = true;
    this.#emit('undo');
    return true;
  }

  /** Forget the redo step on top when it is `label`: what it did outside the
   *  document was called off (an invitation answer whose reply was not sent),
   *  so redoing it would bring back half of it. */
  dropRedo(label: string): void {
    if (label && this.#redo.at(-1)?.label === label) this.#redo.pop();
    this.#emit('undo');
  }

  redo(): boolean {
    const s = this.#redo.pop();
    if (!s) return false;
    this.#undo.push({ doc: clone(this.#doc), label: s.label, step: ++this.#steps });
    this.#doc = keepLive(s.doc, this.#doc);
    this.onRestore?.(this.#doc);
    this.#dirty = true;
    this.#emit('redo');
    return true;
  }

  /** The document reached its file. Pass the `rev` read before the write began:
   *  if the document has changed since, it is still unsaved. */
  markSaved(rev: number = this.#rev): void {
    if (rev === this.#rev) this.#dirty = false;
    this.#emit('saved');
  }
}
