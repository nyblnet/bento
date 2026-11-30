// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What keeps a message's file and the document's pool in step. Pure and
// DOM-free: main.ts feeds it the document after every change and carries out
// what it says.
//
// A file's bytes and the message that names them are separate changes, and a
// large file's bytes are not a change at all (they travel as a blob, or from
// another tab). So there are moments when one is here and the other is not,
// and what to do depends on WHICH way round it happened:
//
//   NAMED, NOT HELD. Either the bytes are on their way, or someone deleted the
//   last message they knew of with the same bytes while this person was
//   sending another. The copy that SENT the message puts its own bytes back.
//   (For a large file that delete may take only its REFERENCE, so the sender
//   still holds bytes nobody else can fetch: then it offers them again.)
//   Until they are here, this copy must not be written over a fuller one.
//
//   HELD, NOT NAMED. Either the message has not arrived yet, or it was deleted
//   while its file was going up or coming down. A file no message here has
//   ever named is the first, and is left alone. One that was named and no
//   longer is, is the second, as far as THIS copy knows: somebody else's
//   message with the same bytes may still be on its way. So:
//     · a reference is dropped, for everyone, only by the copy that PUBLISHED
//       it (its upload finished after the delete);
//     · bytes with no reference (a fetch that finished after the delete) are
//       dropped here, at once, before the differ has seen them.

import { filesOf, type Message, type TalkDoc } from './model.ts'

const heldIn = (doc: TalkDoc, key: string): boolean =>
  !!doc.assets && Object.hasOwn(doc.assets, key) && typeof doc.assets[key] === 'string'

/** Every pool key a message names. */
export function namedKeys(doc: TalkDoc): Set<string> {
  const out = new Set<string>()
  for (const c of doc.channels) for (const m of c.messages) for (const f of filesOf(m)) out.add(f.key)
  return out
}

/** The files messages name whose bytes this document does not hold. */
export const missingKeys = (doc: TalkDoc): string[] => [...namedKeys(doc)].filter((k) => !heldIn(doc, k))

export interface Plan {
  /** bytes of this person's own messages to put back, as a change */
  restore: Array<[string, string]>
  /** files whose reference this copy published too late: drop, as a change */
  drop: string[]
  /** one of this person's own files lost its reference and not its bytes: the
   *  session should look again, and publish a new one if the talk is live.
   *  (Never the old one put back: it belongs to the room it was made in.) */
  offer: boolean
  /** bytes nothing points at: let go here, at once */
  forget: string[]
}

export class FileKeeper {
  /** every key a message here has named since this document was opened */
  private seen = new Set<string>()
  /** the bytes of files in this person's own messages: references to the
   *  pool's own strings, let go when no message names them */
  private own = new Map<string, string>()
  /** what the file lacked when it was opened: a save cannot lose these */
  private absent = new Set<string>()
  /** the references here at the last look, and those this copy published */
  private refs = new Set<string>()
  private published = new Set<string>()
  private doc: TalkDoc | null = null
  private mine: (m: Message) => boolean

  constructor(doc: TalkDoc, mine: (m: Message) => boolean) {
    this.mine = mine
    this.look(doc, false)
  }

  /** Take in the document as it is now, and say what it needs. `local`: the
   *  change was made by this copy, so a new reference is one it published. */
  look(doc: TalkDoc, local: boolean): Plan {
    if (doc !== this.doc) {
      // opened, or replaced whole: what it lacks now is what it came without
      this.doc = doc
      this.seen.clear()
      this.own.clear()
      this.published.clear()
      this.refs = new Set(Object.keys(doc.blobs ?? {}))
      this.absent = new Set(missingKeys(doc))
    }
    const named = namedKeys(doc)
    for (const k of named) {
      this.seen.add(k)
      if (heldIn(doc, k)) this.absent.delete(k)
    }
    for (const c of doc.channels) {
      for (const m of c.messages) {
        if (!this.mine(m)) continue
        for (const f of filesOf(m)) if (heldIn(doc, f.key)) this.own.set(f.key, doc.assets![f.key])
      }
    }
    for (const k of this.own.keys()) if (!named.has(k)) this.own.delete(k)

    const refs = new Set(Object.keys(doc.blobs ?? {}))
    if (local) for (const k of refs) if (!this.refs.has(k)) this.published.add(k)
    for (const k of this.published) if (!refs.has(k)) this.published.delete(k)
    const plan: Plan = { restore: [], drop: [], forget: [], offer: false }
    for (const k of this.refs) if (!refs.has(k) && this.own.has(k) && heldIn(doc, k)) plan.offer = true
    this.refs = refs

    for (const [k, uri] of this.own) if (!heldIn(doc, k)) plan.restore.push([k, uri])
    const stale = (k: string): boolean => this.seen.has(k) && !named.has(k)
    for (const k of this.published) if (stale(k)) plan.drop.push(k)
    for (const k of Object.keys(doc.assets ?? {})) if (!refs.has(k) && stale(k)) plan.forget.push(k)
    return plan
  }

  /** The files a save of `doc` would leave out that the file being saved over
   *  may hold: named, not here, and not already lacking when it was opened. */
  wouldLose(doc: TalkDoc): string[] {
    return missingKeys(doc).filter((k) => !this.absent.has(k))
  }
}

/** Carry out the part of a plan that is a change (not `forget`). */
export function applyPlan(doc: TalkDoc, plan: Pick<Plan, 'restore' | 'drop'>): void {
  for (const [k, uri] of plan.restore) (doc.assets ??= {})[k] = uri
  for (const k of plan.drop) {
    if (doc.assets) delete doc.assets[k]
    if (doc.blobs) delete doc.blobs[k]
  }
}
