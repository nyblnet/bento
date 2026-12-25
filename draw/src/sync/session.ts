// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento-sync session for bento/draw: the kernel session, bound to this app.
//
// A FACADE. The engine, the transports, the differ, catch-up, gap recovery,
// blobs and the fork snapshot exchange all live in kernel/src/sync/. What is
// left here is what the kernel cannot know about a drawing: what "empty" is,
// where the reader is when the drawing changes underneath them, what presence
// says, which store events a remote change raises, and what media looks like.

export * from '../../../kernel/src/sync/session.ts'

import { SyncSession as KernelSession, type SyncHost } from '../../../kernel/src/sync/session.ts'
import type { Op } from '../../../kernel/src/sync/crdt.ts'
import { SyncState } from './crdt.ts'
import { FIRST_PAGE } from '../model.ts'
import type { RemoteMark, Store } from '../store.ts'

/** What a drawing knows about itself that the session cannot work out.
 *  `where` adds this tab's pointer and view to presence (presence.ts). */
export function drawHost(store: Store, where: () => string[] = () => []): SyncHost {
  return {
    store,
    engine: SyncState,

    // "Empty" for a drawing is ZERO PAGES: nowhere to draw. An empty page is a
    // drawing. The repair is the first page under its FIXED id (model.ts
    // FIRST_PAGE), never a fresh one: the kernel mints a repair as an ordinary
    // op and nothing deduplicates it, so two replicas healing at the same
    // moment must make the same node for the merge to collapse them.
    heal(): boolean {
      if (store.doc.pages.length > 0) return false
      store.doc.pages.push({ id: FIRST_PAGE, name: 'Page 1', shapes: [] })
      return true
    },

    // Measured BEFORE the change lands, because afterwards the question "what
    // did somebody else change, and what is this person in the middle of" has
    // no answer. store.ts settleRemote uses it to keep the undo history and
    // the shadow this person's alone.
    captureView: (): unknown => store.markRemote(),

    // A page deleted underneath this tab gives way to the page now in its
    // place; items deleted underneath leave the selection (and so end a text
    // edit on them, canvas.ts onView). An in-progress drag on something that
    // is gone is the canvas's to end, on 'remote'.
    clampView: (view?: unknown): boolean => store.settleRemote(view as RemoteMark | undefined),

    // The PAGE and the selection, and (presence.ts) the pointer and the view
    // as two marked entries after the ids: the kernel's frame has no field for
    // them. The selection changes at the rate of a click; the pointer is sent
    // at a bounded rate, on 'presence', only while somebody is there to see it.
    presence: () => ({ at: store.pageId, sel: [...store.selection, ...where()] }),

    // 'remote' is the repaint for somebody else's change, with `lastChange`
    // naming exactly what moved, so the canvas redraws only that. NOT 'doc':
    // that is the event the session itself listens to for LOCAL changes, and
    // the chrome reads it as "you edited something".
    changeEvents: ['remote'],
    structureEvents: [],
    presenceEvents: ['view', 'presence'],

    namesPictures: true,
    carriesMedia,
  }
}

/**
 * Does a refused op batch carry embedded media?
 *
 * Structural probe only: a refused batch can be megabytes, so nothing here
 * re-serialises it or walks deep. A drawing's bytes live in doc-level
 * `assets.<key>` data URIs (the kernel sends a large one as a blob); an item or
 * a page carries one only as a property a newer build added.
 */
export function carriesMedia(ops: Op[]): boolean {
  const isData = (v: unknown): boolean => typeof v === 'string' && v.startsWith('data:')
  const shallow = (n: unknown): boolean => !!n && typeof n === 'object' && Object.values(n as Record<string, unknown>).some(isData)
  return ops.some((o) => {
    if (o.op === 'set') return isData(o.v)
    if (o.op === 'ins') {
      const node = o.node as { shapes?: unknown[] }
      return shallow(o.node) || (Array.isArray(node.shapes) && node.shapes.some(shallow))
    }
    return false
  })
}

/** The session bound to bento/draw: `new SyncSession(store)`. */
export class SyncSession extends KernelSession {
  constructor(store: Store, where?: () => string[]) {
    super(drawHost(store, where))
  }
}
