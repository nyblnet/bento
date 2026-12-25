// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento-sync session for bento/talk — the kernel session, bound to this app.
//
// A FACADE. The engine, the transports, the differ, catch-up, gap recovery,
// blobs and the fork snapshot exchange all live in kernel/src/sync/. What is
// left here is what the kernel cannot know about a messenger.

export * from '../../../kernel/src/sync/session.ts'

import { SyncSession as KernelSession, type SyncHost } from '../../../kernel/src/sync/session.ts'
import type { Op } from '../../../kernel/src/sync/crdt.ts'
import { SyncState } from './crdt.ts'
import { GENERAL } from '../model.ts'
import type { Store } from '../store.ts'
import { authorId } from '../viewer.ts'

function talkHost(store: Store): SyncHost {
  return {
    store,
    engine: SyncState,

    // "Empty" for a talk is ZERO CHANNELS: a talk with nowhere to write. The
    // repair is the general channel under its FIXED id (model.ts GENERAL) —
    // never a fresh one. The kernel's contract is explicit that a repair is an
    // ordinary op and nothing deduplicates it, so two replicas healing at the
    // same moment must mint the same node for the merge to collapse them.
    heal(): boolean {
      if (store.doc.channels.length > 0) return false
      store.doc.channels.push({ id: GENERAL, name: 'general', messages: [] })
      return true
    },

    // A talk is read by channel IDENTITY, so the only question after a remote
    // change is whether the channel being read still exists. There is no
    // selection to prune.
    clampView(): boolean {
      if (store.clampChannel()) store.emit('view')
      return false
    },

    // The CHANNEL, never the message or the caret: presence is worth sending
    // when somebody moves between channels, not at typing speed.
    //
    // `sel` is "what this person has selected", and a talk has nothing to
    // select; it carries the one thing a mention needs to name someone who is
    // here and has not written yet: the author id this copy writes under. A
    // claim, as `Message.by` is.
    presence() {
      return { at: store.channelId, sel: [authorId()] }
    },

    // 'remote' is the repaint for somebody else's change. NOT 'doc': that is
    // the name the session itself listens to for LOCAL changes, and the view
    // treats it as "you changed something" (store.ts).
    changeEvents: ['remote'],
    structureEvents: [],
    // 'name': the reader's own name, and nothing else, is another one now
    presenceEvents: ['view', 'name'],

    carriesMedia,
  }
}

/**
 * Does a refused op batch carry embedded media?
 *
 * A message holds no bytes: an attachment is a doc-level `assets.<key>` data
 * URI (the kernel sends a large one as a blob). Structural probe only — a refused batch can be
 * megabytes, so nothing here re-serialises it.
 */
function carriesMedia(ops: Op[]): boolean {
  return ops.some((o) => o.op === 'set' && typeof o.v === 'string' && o.v.startsWith('data:'))
}

/** The session bound to bento/talk: `new SyncSession(store)`. */
export class SyncSession extends KernelSession {
  constructor(store: Store) {
    super(talkHost(store))
  }
}
