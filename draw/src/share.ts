// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The copies a shared drawing hands to other people. Pure: no DOM, no network.
//
// SHARING IS FILES. A shared drawing's `collab` holds its room, the room's read
// key and this copy's signing capability (docclass.ts: capability). A copy for
// somebody else is never the open document: it is projected from it through the
// kernel's field table (`projectForCopy`), which starts from an EMPTY object and
// carries a field only when the table says so for that tier.

import { withoutUnusedPictures } from './images.ts'
import { projectForCopy } from '../../kernel/src/docfields.ts'
import type { CollabInvite } from '../../kernel/src/sync/online.ts'
import type { DrawDoc } from './model.ts'
import { DRAW_FIELDS } from './docclass.ts'

const clone = (doc: DrawDoc): DrawDoc => JSON.parse(JSON.stringify(doc)) as DrawDoc

/** Is this copy the room's owner, the only one that can mint invites? */
export function isOwner(doc: DrawDoc): boolean {
  const c = doc.collab
  return !!(c && c.v === 2 && c.owner && c.ownerPriv)
}

/**
 * May THIS copy write to its room? An ALLOWLIST: a role invented later (the
 * kernel's 'audience' was) reads as view-only until it is taught here, a
 * visible and harmless failure, never a copy that edits and is refused.
 * Absent means writer: the owner copy is marked by its key, not a role.
 */
export function copyCanWrite(doc: DrawDoc): boolean {
  const c = doc.collab
  if (!c || typeof c !== 'object') return true
  if (!Object.prototype.hasOwnProperty.call(c, 'role')) return true
  return c.role === undefined || c.role === 'writer'
}

/** A copy that follows a live drawing and can never change it. */
export const isReaderCopy = (doc: DrawDoc): boolean => !!doc.collab && !copyCanWrite(doc)

/**
 * A copy that draws with this one live, WITHOUT becoming its owner: it carries
 * an owner-signed invite in place of the owner's private key, and every device
 * that opens it mints its own member key. Null unless this copy is the owner
 * and is shared.
 */
export function inviteCopy(doc: DrawDoc, invite: CollabInvite): DrawDoc | null {
  const c = doc.collab
  if (!c?.room || !c.key || !isOwner(doc)) return null
  const out = projectForCopy(clone(withoutUnusedPictures(doc)), DRAW_FIELDS, 'invite', { invite })
  if (out.collab) out.collab.on = true // live from the moment it opens
  return out
}

/**
 * A copy that FOLLOWS this drawing and can never change it: the room and the
 * read key, no private half. The relay drops anything it sends; the lock it
 * opens with is a courtesy, not the enforcement.
 */
export function readerCopy(doc: DrawDoc): DrawDoc | null {
  const c = doc.collab
  if (!c?.room || !c.key) return null
  const out = projectForCopy(clone(withoutUnusedPictures(doc)), DRAW_FIELDS, 'reader')
  if (out.collab) out.collab.on = true
  return out
}
