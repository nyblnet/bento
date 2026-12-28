// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Live collaboration, wired to the open drawing.
//
// THE FILE IS THE CAPABILITY. A shared drawing carries its room and keys in
// `collab` (docclass.ts: capability, never content); the relay sees only
// ciphertext; the whole drawing stays in the local file.
//
// DORMANT BY DEFAULT. The kernel mints a document's credentials switched OFF
// (`collab.on: false`, `shared: false`), and only starting a live session
// switches them on: from then on every copy joins on open, because then the
// file really did arrive shared. A new drawing, saved or not, the starter and a
// template never touch the network. `collab.on` is the ONE switch, read here
// and never kept in a flag beside it: the kernel also turns it on when another
// tab of this browser shares the drawing.
//
// The same-machine path needs no relay and no consent: two tabs of one file
// are kept in step over BroadcastChannel, which never leaves the browser.

import { joinFromDoc, onlineTransport, sharingOn, startSharing, stopSharing } from '../../kernel/src/sync/online.ts'
import { offlineEnabled, onOfflineSwitch } from '../../kernel/src/net.ts'
import { SyncSession } from './sync/session.ts'
import { copyCanWrite } from './share.ts'
import type { Store } from './store.ts'

/**
 * What this copy's connection is, in one word, and each is a different thing
 * to do next (the five states spaces and slides use):
 *   offline     the browser's no-network switch is on: nothing connects
 *   viewer      a view-only copy: it follows, it never sends
 *   live        connected to the relay
 *   connecting  dialling, or retrying after a drop: not a failure yet
 *   off         not shared (other tabs of this file on this computer still sync)
 */
export type LiveState = 'offline' | 'viewer' | 'live' | 'connecting' | 'off'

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
  state(): LiveState
  /** start sharing: arm, connect. False when this copy cannot (offline, no session). */
  start(): Promise<boolean>
  /** stop sharing: this copy goes offline and is written disarmed again */
  stop(): void
  /** another tab of this drawing started or stopped sharing, and this one followed */
  onSharing(fn: (on: boolean) => void): void
  /** the connection or the people changed */
  onChange(fn: () => void): () => void
  /** what presence adds after the selection (presence.ts sets it) */
  where: () => string[]
}

export function wireLive(store: Store): Live {
  const doc = store.doc
  // A reading copy with no room is sealed: there is nothing it may send and no
  // room it belongs to. A live reader (`collab.role === 'reader'`) does attach,
  // and only receives (the store is locked).
  const sealed = doc.readonly === true && !doc.collab
  const where = { fn: (): string[] => [] }
  const session = store.frozen || sealed ? null : new SyncSession(store, () => where.fn())
  const listeners = new Set<() => void>()
  const changed = (): void => { for (const fn of [...listeners]) { try { fn() } catch (e) { console.error(e) } } }
  let watched: unknown = null
  /** repaint on the CONNECTION, not only on people: a transport made after
   *  boot is a new object with its own callback slot */
  const watch = (): void => {
    const tr = onlineTransport()
    if (!tr || tr === watched) return
    watched = tr
    const prev = tr.onStatus
    tr.onStatus = (st) => { prev?.(st); changed() }
  }
  session?.onPeers(changed)
  const live: Live = {
    session,
    get armed() { return sharingOn(store) },
    beforeWrite(): void {
      const c = store.doc.collab
      if (!c) return
      if (!sharingOn(store)) { c.on = false; delete c.sync; return }
      session?.stampInto(store.doc)
    },
    tryJoin(): void {
      if (!session || offlineEnabled()) return
      if (sharingOn(store) && session.shareEligible() && !onlineTransport()) joinFromDoc(session, store)
      watch()
      changed()
    },
    state(): LiveState {
      if (offlineEnabled()) return 'offline'
      if (store.doc.collab && !copyCanWrite(store.doc)) return 'viewer'
      const tr = session ? onlineTransport() : null
      if (!tr || !sharingOn(store)) return 'off'
      return tr.status === 'open' ? 'live' : 'connecting'
    },
    async start(): Promise<boolean> {
      if (!session || offlineEnabled() || store.readOnly) return false
      session.enableSharing()
      await startSharing(session, store)
      if (session.staysOff()) return false
      session.tellTabs() // this browser's other tabs of the drawing go live too
      watch()
      changed()
      return true
    },
    stop(): void {
      if (!session) return
      stopSharing(session, store)
      watched = null
      changed()
    },
    onSharing(fn: (on: boolean) => void): void {
      session?.onSharing((on) => { if (!on) watched = null; watch(); changed(); fn(on) })
    },
    onChange(fn: () => void): () => void { listeners.add(fn); return () => listeners.delete(fn) },
    get where() { return where.fn },
    set where(fn: () => string[]) { where.fn = fn },
  }
  // another tab shared it: the kernel switched it on here and says 'doc'
  store.on('doc', () => { if (sharingOn(store) && !onlineTransport()) live.tryJoin() })
  // offline mode turned here or in another tab: join if shared, and say what holds now
  onOfflineSwitch((offline) => { if (offline) changed(); else live.tryJoin() })
  live.tryJoin()
  return live
}
