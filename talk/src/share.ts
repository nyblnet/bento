// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The copies of a talk somebody else can be handed, and what each may do.
//
// THE FILE IS THE CAPABILITY (docs/PLATFORM.md §5). A talk is shared by giving
// someone a copy of it:
//
//   invite    joins the live talk and can write, under its OWN device key —
//             so the owner can remove one device without disturbing anyone
//   view-only follows the live talk and can never write: it holds the read key
//             and no signing key, and the relay drops what it sends
//   reading   a sealed archive of the conversation: no room at all
//
// Every copy is built FROM EMPTY by the kernel's copy table
// (kernel/src/docfields.ts projectForCopy) over this app's class map, so a
// field reaches a copy only because a rule says so.

import { projectForCopy } from '../../kernel/src/docfields.ts'
import { TALK_FIELDS } from './docclass.ts'
import { dropParked, newDocId, type TalkDoc } from './model.ts'

export type ShareKind = 'invite' | 'viewonly' | 'reading'

const clone = (doc: TalkDoc): TalkDoc => JSON.parse(JSON.stringify(doc)) as TalkDoc

/** Is this copy the room's owner — the only one that can mint an invite? */
export function isOwner(doc: TalkDoc): boolean {
  const c = doc.collab
  return !!(c && c.v === 2 && c.owner && c.ownerPriv)
}

/**
 * May THIS COPY write to its room? An ALLOWLIST, so a role invented later
 * shows view-only until it is taught here — the visible, harmless failure.
 * Absent means writer: the owner copy is marked by `ownerPriv`, not by a role.
 * Same shape and name as spaces' and type's.
 */
export function copyCanWrite(collab: TalkDoc['collab'] | undefined): boolean {
  if (!collab || typeof collab !== 'object') return false
  if (!Object.prototype.hasOwnProperty.call(collab, 'role')) return true
  return collab.role === undefined || collab.role === 'writer'
}

/** A live copy that follows the talk and cannot write to it. */
export function isReaderCopy(doc: TalkDoc): boolean {
  return !!doc.collab && !copyCanWrite(doc.collab)
}

/** An owner-signed invite, as the kernel mints it (sync/online.ts mintInvite). */
export type Invite = NonNullable<NonNullable<TalkDoc['collab']>['invite']>

/**
 * A copy that joins this talk live and can write. Null unless this copy is the
 * owner: only the owner's key can sign an invite.
 *
 * The invite is MINTED BY THE CALLER (main.ts, with the owner's key) and handed
 * in, so this module stays free of the transport: it is pure data in, pure
 * data out, and the rig drives it directly.
 */
export function inviteCopy(doc: TalkDoc, invite: Invite): TalkDoc | null {
  const c = doc.collab
  if (!c?.room || !c.key || !isOwner(doc)) return null
  const out = projectForCopy(clone(doc), TALK_FIELDS, 'invite', { invite })
  if (out.collab) {
    out.collab.on = true // live from the moment it opens
    delete out.collab.shared // and this is the sharing, if there was none before
  }
  return out
}

/** A copy that follows this talk and can never change it. */
export function readerCopy(doc: TalkDoc): TalkDoc | null {
  const c = doc.collab
  if (!c?.room || !c.key) return null
  const out = projectForCopy(clone(doc), TALK_FIELDS, 'reader')
  if (out.collab) out.collab.on = true
  return out
}

/** A sealed archive: the conversation, locked, with no room to join. */
export function readingCopy(doc: TalkDoc): TalkDoc {
  return projectForCopy(clone(doc), TALK_FIELDS, 'package')
}

/** The same talk under a NEW identity, with no route back to the room it came
 *  from. `keepMessages: false` is "start a fresh talk": the channels, empty. */
export function duplicateAsNew(doc: TalkDoc, keepMessages = true, now = new Date().toISOString()): TalkDoc {
  const out = projectForCopy(clone(doc), TALK_FIELDS, 'duplicate')
  out.docId = newDocId()
  out.created = now
  out.modified = now
  if (!keepMessages) {
    for (const c of out.channels) c.messages = []
    delete out.reacts
    // the files went with the messages that carried them: a fresh talk that
    // kept the pool would hand on every attachment of the old conversation
    delete out.assets
    delete out.blobs
    delete out.pins // they name the old talk's messages and people
    delete out.votes // and so do votes
    delete out.seen // and so do its read receipts
  }
  return out
}

/** What "Copy talk JSON" hands to a clipboard: content only, no keys. */
export function forClipboard(doc: TalkDoc): TalkDoc {
  return projectForCopy(clone(doc), TALK_FIELDS, 'copyJSON')
}

/** Stamp this replica's sync state into the document just before a write of
 *  THIS talk, so the saved file rejoins as a fork whose offline messages merge
 *  both ways. A locked copy never stamps: its `sync` is not ours to rewrite. */
export function stampSync(
  store: { readonly readOnly: boolean; readonly doc: TalkDoc },
  session: { stampInto(doc: TalkDoc): void } | null | undefined,
): void {
  if (!session || store.readOnly) return
  session.stampInto(store.doc)
  dropParked(store.doc) // no words of an expired message in the saved state
}
