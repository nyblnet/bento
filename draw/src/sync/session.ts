// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento-sync session for bento/draw: the kernel session, bound to this app.
//
// A FACADE. The engine, the transports, the differ, catch-up, gap recovery,
// blobs and the fork snapshot exchange all live in kernel/src/sync/. What is
// left here is what the kernel cannot know about a drawing.

export * from '../../../kernel/src/sync/session.ts'

import { SyncSession as KernelSession, type SyncHost } from '../../../kernel/src/sync/session.ts'
import type { Op } from '../../../kernel/src/sync/crdt.ts'
import { SyncState } from './crdt.ts'
import { ensurePage } from '../model.ts'
import type { Store } from '../store.ts'

function drawHost(store: Store): SyncHost {
  return {
    store,
    engine: SyncState,

    // "Empty" for a drawing is ZERO PAGES: nowhere to draw. The repair is the
    // first page under its FIXED id (model.ts ensurePage), never a fresh one.
    // The kernel's contract is explicit that a repair is an ordinary op and
    // nothing deduplicates it, so two replicas healing at the same moment must
    // mint the same node for the merge to collapse them.
    heal(): boolean {
      return ensurePage(store.doc)
    },

    // Called BEFORE a remote change touches the drawing. The view needs no
    // snapshot (the open page is held by id, and survives anything but its own
    // deletion); the store does, to tell the remote change apart from a
    // gesture this person has in flight (store.ts beforeRemote).
    captureView(): unknown {
      store.beforeRemote()
      return undefined
    },

    // Keep this tab on a page that exists, and its selection on items that
    // still do. The store tells the view ('view') AFTER it has repainted for
    // the remote change, not from here: a view told now would paint a
    // selection over shapes it has not yet redrawn.
    clampView(): boolean {
      return store.clampView()
    },

    // The PAGE and the selection: enough to show who is where and what they
    // hold. Never the pointer: presence is worth sending when somebody moves
    // between pages or picks something up, not at pointer speed.
    presence() {
      return { at: store.pageId, sel: [...store.selection] }
    },

    // 'remote' is the repaint for somebody else's change. NOT 'doc': that is
    // the name the session itself listens to for LOCAL changes, and the store
    // treats it as "you changed something" (store.ts).
    changeEvents: ['remote'],
    // None: the store works out for itself what a remote change touched, the
    // page list included, and says so in `lastChange`.
    structureEvents: [],
    presenceEvents: ['view'],

    carriesMedia,
  }
}

/**
 * Does a refused op batch carry embedded media?
 *
 * A drawing embeds nothing in an item today; what can be large is a doc-level
 * `assets.<key>` data URI. Structural probe only: a refused batch can be
 * megabytes, so nothing here re-serialises it.
 */
function carriesMedia(ops: Op[]): boolean {
  return ops.some((o) => o.op === 'set' && typeof o.v === 'string' && o.v.startsWith('data:'))
}

/** The session bound to bento/draw: `new SyncSession(store)`. */
export class SyncSession extends KernelSession {
  constructor(store: Store) {
    super(drawHost(store))
  }
}
