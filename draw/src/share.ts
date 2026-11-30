// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The copies of a drawing somebody else can be handed, and what each may do.
//
// THE FILE IS THE CAPABILITY (docs/PLATFORM.md §5). A drawing is shared by
// giving someone a copy of it:
//
//   invite    joins the live drawing and can draw, under its OWN device key,
//             so the owner can remove one device without disturbing anyone
//   view-only follows the live drawing and can never change it: it holds the
//             read key and no signing key, and the relay drops what it sends
//   reading   the drawing as it is now, locked, with no room at all
//
// Every copy is built FROM EMPTY by the kernel's copy table
// (kernel/src/docfields.ts projectForCopy) over this app's class map, so a
// field reaches a copy only because a rule says so.
//
// Pure data in, pure data out. This module must not import the transport: the
// rig drives it under node, and the caller that holds the owner's key mints
// the invite.

import { projectForCopy } from '../../kernel/src/docfields.ts'
import { DRAW_FIELDS } from './docclass.ts'
import { newDocId, type DrawDoc } from './model.ts'

export type ShareKind = 'invite' | 'viewonly' | 'reading'

const clone = (doc: DrawDoc): DrawDoc => JSON.parse(JSON.stringify(doc)) as DrawDoc

/** Is this copy the room's owner, the only one that can mint an invite? */
export function isOwner(doc: DrawDoc): boolean {
  const c = doc.collab
  return !!(c && c.v === 2 && c.owner && c.ownerPriv)
}

/**
 * May THIS COPY write to its room? An ALLOWLIST, so a role invented later
 * shows view-only until it is taught here: the visible, harmless failure.
 * Absent means writer: the owner copy is marked by `ownerPriv`, not by a role.
 * Same shape and name as talk's, spaces' and type's.
 */
export function copyCanWrite(collab: DrawDoc['collab'] | undefined): boolean {
  if (!collab || typeof collab !== 'object') return false
  if (!Object.prototype.hasOwnProperty.call(collab, 'role')) return true
  return collab.role === undefined || collab.role === 'writer'
}

/** A live copy that follows the drawing and cannot change it. */
export function isReaderCopy(doc: DrawDoc): boolean {
  return !!doc.collab && !copyCanWrite(doc.collab)
}

/** An owner-signed invite, as the kernel mints it (sync/online.ts mintInvite). */
export type Invite = NonNullable<NonNullable<DrawDoc['collab']>['invite']>

/**
 * A copy that joins this drawing live and can draw. Null unless this copy is
 * the owner: only the owner's key can sign an invite.
 *
 * The invite is MINTED BY THE CALLER (with the owner's key) and handed in, so
 * this module stays free of the transport.
 */
export function inviteCopy(doc: DrawDoc, invite: Invite): DrawDoc | null {
  const c = doc.collab
  if (!c?.room || !c.key || !isOwner(doc)) return null
  const out = projectForCopy(clone(doc), DRAW_FIELDS, 'invite', { invite })
  if (out.collab) out.collab.on = true // live from the moment it opens
  return out
}

/** A copy that follows this drawing and can never change it. Null when this
 *  copy has no room to follow. */
export function readerCopy(doc: DrawDoc): DrawDoc | null {
  const c = doc.collab
  if (!c?.room || !c.key) return null
  const out = projectForCopy(clone(doc), DRAW_FIELDS, 'reader')
  if (out.collab) out.collab.on = true
  return out
}

/** A reading copy: the drawing, locked, with no room to join. */
export function readingCopy(doc: DrawDoc): DrawDoc {
  return projectForCopy(clone(doc), DRAW_FIELDS, 'package')
}

/** The same drawing under a NEW identity, with no route back to the room it
 *  came from. */
export function duplicateAsNew(doc: DrawDoc, now = new Date().toISOString()): DrawDoc {
  const out = projectForCopy(clone(doc), DRAW_FIELDS, 'duplicate')
  out.docId = newDocId()
  out.created = now
  out.modified = now
  return out
}

/** What "Copy drawing JSON" hands to a clipboard: content only, no keys. */
export function forClipboard(doc: DrawDoc): DrawDoc {
  return projectForCopy(clone(doc), DRAW_FIELDS, 'copyJSON')
}

/** Stamp this replica's sync state into the document just before a write of
 *  THIS drawing, so the saved file rejoins as a fork whose offline edits merge
 *  both ways. A locked copy never stamps: its `sync` is not ours to rewrite. */
export function stampSync(
  store: { readonly readOnly: boolean; readonly doc: DrawDoc },
  session: { stampInto(doc: DrawDoc): void } | null | undefined,
): void {
  if (!session || store.readOnly) return
  session.stampInto(store.doc)
}
