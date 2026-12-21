// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Live collaboration, wired to the open drawing.
//
// THE FILE IS THE CAPABILITY. A shared drawing carries its room and keys in
// `collab` (docclass.ts: capability, never content); the relay sees only
// ciphertext; the whole drawing stays in the local file.
//
// DORMANT BY DEFAULT. The kernel session mints credentials the moment it
// attaches, with `on: true`, and a saved file that carries live credentials
// joins the relay on its next open. For a drawing nobody shared that would be
// a drawing dialling out the first time its saved file is reopened. So a
// drawing that has never been live is written with `on: false` (`beforeWrite`,
// run before every write), and only starting a live session arms it: from then
// on every copy joins on open, because then the file really did arrive shared.
// A new drawing, the starter and a template never touch the network.
//
// The same-machine path needs no relay and no consent: two tabs of one file
// are kept in step over BroadcastChannel, which never leaves the browser.

import { joinFromDoc, onlineTransport, sharingOn } from '../../kernel/src/sync/online.ts'
import { offlineEnabled } from '../../kernel/src/update.ts'
import { SyncSession } from './sync/session.ts'
import type { Store } from './store.ts'

export interface Live {
  /** null for a copy that may send nothing: a newer build's file, or a sealed
   *  reading copy (no room to belong to) */
  session: SyncSession | null
  /** has this drawing been made live (by its holder, now or before)? */
  readonly armed: boolean
  /** before ANY write of the file: keep a never-shared drawing dormant, and
   *  stamp a shared one's sync state so the saved file rejoins as a fork */
  beforeWrite(): void
  /** connect to the relay if this drawing is armed and sharing is on */
  tryJoin(): void
  /** this drawing is now live by its holder's choice */
  arm(on: boolean): void
}

export function wireLive(store: Store): Live {
  const doc = store.doc
  // A reading copy with no room is sealed: there is nothing it may send and no
  // room it belongs to. A live reader (`collab.role === 'reader'`) does attach,
  // and only receives (the store is locked).
  const sealed = doc.readonly === true && !doc.collab
  const session = store.frozen || sealed ? null : new SyncSession(store)
  let armed = !!doc.collab && doc.collab.on !== false
  const live: Live = {
    session,
    get armed() { return armed },
    beforeWrite(): void {
      const c = store.doc.collab
      if (!c) return
      if (!armed) { c.on = false; delete c.sync; return }
      session?.stampInto(store.doc)
    },
    tryJoin(): void {
      if (!session || offlineEnabled()) return
      if (armed && sharingOn(store) && session.shareEligible() && !onlineTransport()) joinFromDoc(session, store)
    },
    arm(on: boolean): void { armed = on },
  }
  live.tryJoin()
  return live
}
