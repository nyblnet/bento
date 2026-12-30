// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The copy this browser keeps between saves, and the offer to take it back.
//
// The kernel owns the storage (kernel/src/autosave.ts: one latest recovery
// copy per docId and a capped version timeline, never written for a sealed
// body). What is left here is when to write, and what may come back.
//
// A SNAPSHOT IS FOREIGN INPUT. It lives in IndexedDB, and on file:// every
// local .bento.html shares one origin, so any other local page can write
// there. A restore therefore goes through parseDoc, the same check a file
// gets, and never brings its own identity or mode: docId, readonly and
// template are the OPEN FILE's, whatever the snapshot says.

import { addVersion, clearRecovery, clearVersions, getRecovery, pruneOld, putRecovery, onLateRecovery, type Snapshot } from '../../kernel/src/autosave.ts'
import { isBodySealed } from '../../kernel/src/save.ts'
import { frozenBy, keepIdentity, parseDoc, type DrawDoc } from './model.ts'
import { withoutUnusedPictures } from './images.ts'
import type { Store } from './store.ts'

const DEBOUNCE_MS = 2500
const VERSION_EVERY_MS = 5 * 60 * 1000

/** What two copies of a drawing are compared by: the content, without the
 *  stamp every save and every edit moves, and without the live-collaboration
 *  capability (docclass.ts), which the session writes on its own. */
export function contentKey(doc: DrawDoc): string {
  // (nor pictures nothing shows: the file was written without them)
  const { modified: _m, collab: _c, ...rest } = withoutUnusedPictures(doc)
  return JSON.stringify(rest)
}

/** A browser-kept snapshot made safe to restore over `live`, or null when it
 *  is not a drawing at all, or is a newer build's, which Store would refuse.
 *  Then nothing is offered. It is not thrown away either, but the next edit
 *  here writes this build's copy over it: there is one per drawing. */
export function gateRestored(json: string, live: DrawDoc): DrawDoc | null {
  const parsed = parseDoc(json)
  if (!parsed.ok || frozenBy(parsed.doc)) return null
  return keepIdentity(parsed.doc, live)
}

export function wireAutosave(store: Store, offer: (restore: () => void, discard: () => void) => void): void {
  if (store.readOnly) return
  void pruneOld()
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastVersion = 0
  const write = async (): Promise<void> => {
    if (isBodySealed() || store.readOnly) return
    const stored = await putRecovery(store.doc)
    if (!stored) return
    if (Date.now() - lastVersion > VERSION_EVERY_MS) {
      lastVersion = Date.now()
      await addVersion(store.doc)
    }
  }
  // a colleague's change is unsaved here too, until this copy is saved
  const queue = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => { void write() }, DEBOUNCE_MS)
  }
  store.on('doc', queue)
  store.on('remote', queue)
  // (`late`: a copy that could not be read when the drawing was opened, as `opened`)
  const check = async (late?: Snapshot, opened?: DrawDoc): Promise<void> => {
    const id = store.doc.docId
    if (isBodySealed()) { await forgetCopies(store); return } // (it may have got its password in an older version)
    const snap = late ?? await getRecovery(id, store.doc)
    if (!snap) return
    const file = opened ?? store.doc, recovered = gateRestored(snap.json, file)
    if (!recovered || contentKey(recovered) === contentKey(file)) return
    offer(
      () => { const again = gateRestored(snap.json, store.doc); if (again) store.replaceDoc(again) },
      () => { void clearRecovery(id, snap.at) },
    )
  }
  void check()
  onLateRecovery((snap, opened) => snap.docId === store.doc.docId && check(snap, opened as DrawDoc))
}

/** The drawing has a password now: no copy of it that can be read without one stays here. */
export async function forgetCopies(store: Store): Promise<void> {
  const id = store.doc.docId
  await Promise.all([clearRecovery(id), clearVersions(id)])
}

/** After a real save the file holds everything: the recovery copy has nothing
 *  left to offer. */
export function savedNow(store: Store): void {
  void clearRecovery(store.doc.docId)
}
