// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Large files between tabs of one talk on this machine.
//
// The sync session carries messages and small files from tab to tab, and
// leaves anything over BLOB_INLINE_MAX to the relay's blob route. A talk that
// is not live has no relay, so a tab asks the others for what it lacks here.
//
// WHAT COMES BACK IS CHECKED, like a blob is: the bytes must hash to the key a
// message named them by. A key with a `~n` is one whose plain key was already
// taken by other bytes (model.ts internAsset); its own bytes hash to the part
// before the `~`. Nothing is taken that this talk did not ask for, and
// taking it is not a change: the bytes are content-addressed, and the differ
// leaves a file this size out of the changes it sends.

import { BLOB_INLINE_MAX } from './sync/crdt.ts'
import { assetBytes, assetKey, fileRefusal, type TalkDoc } from './model.ts'
import { missingKeys, namedKeys } from './keep.ts'

interface Want { t: 'want'; keys: string[] }
interface Have { t: 'have'; key: string; uri: string }

/** Put `uri` in the pool as `key`, if a message names it, it is not here, it
 *  is a file the session would not carry, and its bytes are the ones the key
 *  says. False when any of that fails. */
export async function adoptFile(getDoc: () => TalkDoc, key: string, uri: unknown): Promise<boolean> {
  if (typeof uri !== 'string' || uri.length <= BLOB_INLINE_MAX || uri.length > 12 * 1024 * 1024) return false
  const wanted = (): boolean => missingKeys(getDoc()).includes(key)
  if (!wanted()) return false
  // read the way the view reads it, so only a base64 data: URI can pass
  const bytes = assetBytes({ assets: { [key]: uri } } as unknown as TalkDoc, key)
  if (!bytes || fileRefusal(bytes.length) !== null) return false
  if (await assetKey(bytes) !== key.split('~')[0]) return false
  // asked again: the message may have been deleted while this was hashed
  if (!wanted()) return false
  ;(getDoc().assets ??= {})[key] = uri
  return true
}

export class TabFiles {
  private ch: BroadcastChannel
  private getDoc: () => TalkDoc
  private asked = ''

  /** `got` runs after each file that arrives. */
  constructor(getDoc: () => TalkDoc, got: () => void) {
    this.getDoc = getDoc
    this.ch = new BroadcastChannel('bento-talk-files-' + getDoc().docId)
    this.ch.onmessage = (e) => {
      const f = e.data as { t?: unknown; keys?: unknown; key?: unknown; uri?: unknown } | null
      if (!f || typeof f !== 'object') return
      if (f.t === 'want' && Array.isArray(f.keys)) this.answer(f.keys)
      else if (f.t === 'have' && typeof f.key === 'string') {
        void adoptFile(this.getDoc, f.key, f.uri).then((ok) => { if (ok) got() })
      }
    }
  }

  /** Only what a message names: a tab hands out this talk's files, not its pool. */
  private answer(keys: unknown[]): void {
    const doc = this.getDoc()
    const named = namedKeys(doc)
    for (const key of new Set(keys.slice(0, 256))) {
      if (typeof key !== 'string' || !named.has(key) || !doc.assets || !Object.hasOwn(doc.assets, key)) continue
      this.ch.postMessage({ t: 'have', key, uri: doc.assets[key] } satisfies Have)
    }
  }

  /** Ask the other tabs for what this one lacks: once per set of missing
   *  files, unless `again` (a tab has just joined, or a save is waiting). */
  ask(again = false): void {
    const keys = missingKeys(this.getDoc())
    const sig = keys.join()
    if (!keys.length || (sig === this.asked && !again)) { this.asked = sig; return }
    this.asked = sig
    this.ch.postMessage({ t: 'want', keys } satisfies Want)
  }
}
