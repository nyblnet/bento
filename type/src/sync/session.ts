// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento-sync session for bento/type — the kernel session, bound to this app.
//
// The session moved into the kernel with a small host adapter for the five
// things it could not know: what an EMPTY document is, how to clamp a view
// onto a document that changed underneath it, where a person is for presence,
// which store events an editor listens to, and what embedded media looks like.
// This file answers those five for a word processor. Everything else — the
// differ, the shadow, catch-up, gap recovery, blobs, the fork snapshot
// exchange — is shared with bento/slides and got no type-specific code at all.
//
// The differences from slides are the interesting part, and none of them are
// cosmetic:
//
//   · EMPTY means no BLOCKS, and the repair is an empty paragraph — a document
//     always has somewhere to put the caret.
//   · WHERE YOU ARE is a block id, not a slide id. It rides the wire field
//     named `slide`, which is frozen (deployed clients and the relay read it)
//     and means "where this person is".
//   · type's Store has no per-event listeners and no dirty flag; it has one
//     listener list and scoped undo. The adapter bridges that rather than
//     asking the app to grow a slides-shaped store.

export * from '../../../kernel/src/sync/session.ts';

import {
  SyncSession as KernelSession,
  type HostStore,
  type SyncHost,
} from '../../../kernel/src/sync/session.ts';
import type { Op } from '../../../kernel/src/sync/crdt.ts';
import { SyncState } from './crdt.ts';
import type { Store } from '../store.ts';
import { encodeCaret } from '../caretpos.ts';
import { captureView, RemoteChange, type View } from '../follow.ts';

/**
 * type's Store, presented as the store the kernel session expects.
 *
 * `on` takes an EVENT in the kernel's interface and none in type's, because
 * type's editor re-renders from one signal rather than five. Only 'doc' has a
 * meaning here; the rest are accepted and dropped, which is the honest mapping
 * — an app is not obliged to have a 'slides' event.
 *
 * `onRemoteApplied` is separate from `store.on('doc', …)` on purpose: type's
 * Editor owns its contentEditable DOM directly (model.ts's caret-is-a-model-
 * position design) and never re-renders from a generic store listener — doing
 * so on every keystroke would fight the browser's own caret. `emit('doc')` is
 * called ONLY by the kernel session's `afterRemoteChange`, for a change that
 * did NOT originate from a local commit, so this is the one safe place to
 * tell the editor "the model moved under you, redraw". Exported so collab.ts
 * — the only other caller — can build the same wrapper for `startSharing` and
 * friends without duplicating it, though those never call `.emit()`.
 */
export function hostStore(store: Store, onRemoteApplied?: (change?: RemoteChange) => void, taken?: () => RemoteChange | undefined): HostStore {
  return {
    get doc() { return store.doc; },
    on(event: string, fn: () => void) {
      return event === 'doc' ? store.on(() => fn()) : () => {};
    },
    // A remote edit repaints but must NEVER push an undo entry — see
    // Store.touch. 'doc' is the only event type has.
    emit(event: string) {
      if (event !== 'doc') return;
      const change = taken?.();
      store.touch(change);
      onRemoteApplied?.(change);
    },
    // SYSTEM commits, never content edits — so they must get through a
    // receive-only copy's lock (see Store.commit). Two kinds reach here:
    //   · the session's blob bookkeeping (kernel session.ts offloadAssets /
    //     resolveBlobs — though kernel #604 moves resolveBlobs off commit);
    //   · the copy's own CONNECTION state, through collab.ts's use of this same
    //     wrapper: kernel online.ts startSharing / stopSharing / rotateKeys
    //     commit `doc.collab`. The share UI only offers those to writers, but
    //     `window.bento.sync.unshare()` is ungated — and a viewer choosing to
    //     disconnect is their preference, not an edit to the room. Without this
    //     flag it half-works: the transport drops, `collab.on` stays true, and
    //     the copy rejoins on its next open. test-type-store.ts pins that.
    commit(fn: () => void) { store.commit(() => fn(), { system: true }); },
    // type has no dirty flag: the document is saved from the editor's own
    // state, and a remote edit does not change whether THIS person has
    // unsaved work. Accepting and ignoring beats inventing a flag nothing reads.
    setDirty() {},
  };
}

/** What a word-processing document knows that the session cannot work out. */
/** Where this copy's caret is: a block id, and — when known — offsets into it. */
export interface TypeCaret { block: string; at?: number; to?: number }

function typeHost(store: Store, caret: () => TypeCaret, onRemoteApplied?: (change?: RemoteChange) => void,
                  caretMoves?: (fn: () => void) => () => void,
                  near: () => Iterable<string> = () => [], engine: () => SyncState | undefined = () => undefined): SyncHost {
  let change: RemoteChange | undefined;
  const base = hostStore(store, onRemoteApplied, () => { const c = change; change = undefined; return c; });
  return {
    // The one event besides 'doc' this host has: the caret moved. It is not a
    // document event, so it is answered here rather than taught to hostStore
    // (whose other callers, in collab.ts, have no caret).
    store: {
      get doc() { return base.doc; },
      on: (event: string, fn: () => void) =>
        event === 'caret' ? (caretMoves ? caretMoves(fn) : () => {}) : base.on(event, fn),
      emit: (event: string) => base.emit(event),
      commit: (fn: () => void) => base.commit(fn),
      setDirty: (v: boolean) => base.setDirty(v),
    } as HostStore,
    engine: SyncState,
    stateBeforeSharing: true,

    heal(): boolean {
      // A delete-everything race can leave a document with no blocks, which
      // gives the caret nowhere to live. One empty paragraph is the repair.
      if (store.doc.body.length > 0) return false;
      // DETERMINISTIC id, derived from docId. The repair is minted as an
      // ordinary local op and nothing deduplicates it, so a random id means
      // two replicas healing at once produce TWO empty paragraphs and the
      // CRDT keeps both. bento/slides tolerates that (a spare blank slide is
      // obvious and harmless); a spare empty paragraph in a contract is not —
      // it is invisible in the flow and changes the pagination.
      store.doc.body.push({ id: `heal-${store.doc.docId}`, kind: 'para', text: '' });
      return true;
    },

    /** Before a remote change, while the old letters can still be asked for. */
    captureView(): View { change = undefined; return captureView(store.doc, engine(), near()); },

    /** After it. What happened is worked out here and handed to the store (undo) and
     *  the editor (the page, the cursor) with the 'doc' event that follows. The
     *  session has no selection to announce: type's is not in the store. */
    clampView(view?: unknown): boolean {
      change = view ? new RemoteChange(view as View, store.doc, engine()) : undefined;
      return false;
    },

    presence() {
      // The offsets ride in `sel`, prefixed — see caretpos.ts for why there
      // and not in a field of their own.
      const c = caret();
      return { at: c.block, sel: c.at === undefined ? [] : encodeCaret({ id: c.block, at: c.at, to: c.to }) };
    },

    // type's editor re-renders from one signal, so a structural change needs
    // no extra events beyond the 'doc' the session already emits.
    changeEvents: ['doc'],
    structureEvents: [],
    // 'caret' is pushed by SyncSession.caretMoved — throttled there, because
    // the relay's budget (200 frames / 10 s per socket) is shared with ops.
    presenceEvents: ['caret'],

    carriesMedia(ops: Op[]): boolean {
      // A type document embeds fonts and images as doc-level assets rather
      // than as element properties, so the probe is simpler than slides': any
      // data: URI in a set op is the payload that made the batch too big.
      return ops.some(o => o.op === 'set' && typeof o.v === 'string' && o.v.startsWith('data:'));
    },
  };
}

/**
 * The session bound to bento/type.
 *
 * `caret` is a callback rather than a value because presence is pushed
 * whenever the session likes; the editor owns where the caret is and should
 * not have to mirror it into the session on every keystroke.
 *
 * `onRemoteApplied`, likewise, is a callback rather than an event because
 * type's editor has no event to subscribe to for "the model changed
 * remotely" — see `hostStore` above. collab.ts passes `editor.applyRemote`.
 */
export class SyncSession extends KernelSession {
  #caretFns: Set<() => void>;
  #last = '';
  #timer: ReturnType<typeof setTimeout> | null = null;
  #sentAt = 0;
  readonly #caret: () => TypeCaret;

  constructor(
    store: Store,
    caret: () => TypeCaret = () => ({ block: '' }),
    onRemoteApplied?: (change?: RemoteChange) => void,
    /** the blocks whose places the editor is holding (follow.ts) */
    near?: () => Iterable<string>,
  ) {
    const fns = new Set<() => void>();
    let self: { state?: SyncState } | undefined;               // the engine exists after super()
    super(typeHost(store, caret, onRemoteApplied, (fn) => { fns.add(fn); return () => fns.delete(fn); },
      near, () => self?.state));
    self = this as unknown as { state?: SyncState };
    this.#caretFns = fns;
    this.#caret = caret;
    this.#stayGone();
  }

  /**
   * A closing tab says `bye`, and THEN turns hidden, which makes the kernel
   * send one more presence frame: peers took it for a newcomer and kept the
   * caret of someone who had left on screen until the 75 s sweep. Say `bye`
   * again after that frame. This listener is added after the kernel's own, so
   * it runs after it. The right fix is in the kernel (no presence once the
   * page is leaving); this goes when that lands.
   */
  #stayGone(): void {
    if (typeof document === 'undefined') return;
    let leaving = false;
    addEventListener('beforeunload', () => {
      leaving = true;
      // "Leave site?" answered No: still here. Timers stop while it is asked,
      // and a page that does leave never reaches this one.
      setTimeout(() => { leaving = false; }, 1000);
    });
    document.addEventListener('visibilitychange', () => {
      if (!leaving || document.visibilityState !== 'hidden') return;
      (this as unknown as { broadcast(f: { t: 'bye'; a: string }): void }).broadcast({ t: 'bye', a: this.actor });
    });
  }

  /**
   * The local caret moved: push presence, at most once per CARET_PUSH_MS and
   * only when where it is actually changed. Leading edge so a click is seen at
   * once; trailing edge so the place a burst of arrow keys ENDS is the place
   * peers are shown. The relay allows 200 frames per 10 s per socket for ops
   * and presence together, and the heartbeat already spends one every 5 s.
   */
  caretMoved(): void {
    const c = this.#caret();
    const key = `${c.block}:${c.at ?? ''}:${c.to ?? ''}`;
    if (key === this.#last) return;
    const wait = this.#sentAt + CARET_PUSH_MS - Date.now();
    if (wait <= 0) { this.#fire(key); return; }
    if (this.#timer === null) {
      this.#timer = setTimeout(() => {
        this.#timer = null;
        const n = this.#caret();
        const k = `${n.block}:${n.at ?? ''}:${n.to ?? ''}`;
        if (k !== this.#last) this.#fire(k);
      }, wait);
    }
  }

  #fire(key: string): void {
    this.#last = key;
    this.#sentAt = Date.now();
    this.#caretFns.forEach(fn => { try { fn(); } catch { /* a presence push must not break typing */ } });
  }
}

/** Minimum gap between caret-driven presence frames: ≤ ~7 a second. */
export const CARET_PUSH_MS = 150;
