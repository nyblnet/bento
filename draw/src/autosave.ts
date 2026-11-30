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

import { addVersion, clearRecovery, getRecovery, pruneOld, putRecovery } from '../../kernel/src/autosave.ts'
import { isBodySealed } from '../../kernel/src/save.ts'
import { keepIdentity, parseDoc, type DrawDoc } from './model.ts'
import type { Store } from './store.ts'

const DEBOUNCE_MS = 2500
const VERSION_EVERY_MS = 5 * 60 * 1000

/** What two copies of a drawing are compared by: the content, without the
 *  stamp every save and every edit moves. */
export function contentKey(doc: DrawDoc): string {
  const { modified: _m, ...rest } = doc
  return JSON.stringify(rest)
}

/** A browser-kept snapshot made safe to restore over `live`, or null when it
 *  is not a drawing at all (then nothing is offered). */
export function gateRestored(json: string, live: DrawDoc): DrawDoc | null {
  const parsed = parseDoc(json)
  if (!parsed.ok) return null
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
  const later = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => { void write() }, DEBOUNCE_MS)
  }
  store.on('doc', later)
  // What a colleague drew while this tab was open is in memory and, until the
  // next save, nowhere else: it is kept like this person's own changes. The
  // snapshot never holds the room's keys (the kernel leaves `collab` out), and
  // a restore keeps the OPEN file's (keepIdentity).
  store.on('remote', later)
  void (async () => {
    const id = store.doc.docId
    if (isBodySealed()) { await clearRecovery(id); return }
    const snap = await getRecovery(id)
    if (!snap) return
    const recovered = gateRestored(snap.json, store.doc)
    if (!recovered || contentKey(recovered) === contentKey(store.doc)) return
    offer(
      () => { const again = gateRestored(snap.json, store.doc); if (again) store.replaceDoc(again) },
      () => { void clearRecovery(id) },
    )
  })()
}

/** After a real save the file holds everything: the recovery copy has nothing
 *  left to offer. */
export function savedNow(store: Store): void {
  void clearRecovery(store.doc.docId)
}
