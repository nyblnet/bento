// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento-sync for bento/talk — the kernel engine, bound to this app's shape.
//
// A FACADE, as every app's sync/crdt.ts is. The engine lives in
// kernel/src/sync/crdt.ts and takes its document shape at construction.

export * from '../../../kernel/src/sync/crdt.ts'

import { SyncEngine, shape } from '../../../kernel/src/sync/crdt.ts'
import type { DocShape } from '../../../kernel/src/sync/crdt.ts'
import { DOC_MAPS, TALK_FIELDS } from '../docclass.ts'

/**
 * bento/talk: the document holds `channels`, a channel holds `messages`, and a
 * message's `text` is the merged text.
 *
 * FROZEN from the first shared file. Every persisted sync state and every
 * relay frame is minted under these three names; changing one would fork a
 * talk from its own copies.
 *
 * What this gives a messenger without one line of messenger-specific merge
 * code: a message is a node keyed `channelId␟messageId`, so two people posting
 * at once both land, in the same order on every replica (position keys, never
 * clocks); an edit is a text delta on that node; a delete is a tombstone that
 * beats a concurrent edit; a channel deleted while someone posts into it stays
 * deleted. Reactions and pins merge per key through `DOC_MAPS`.
 *
 * The class map is bound, so doc-level keys sync by ALLOWLIST: a replica emits
 * only what docclass.ts classes 'content' and never echoes a key a newer build
 * added.
 */
export const TALK_SHAPE: DocShape = shape('channels', 'messages', 'text', DOC_MAPS, TALK_FIELDS)

/** The engine bound to bento/talk. */
export class SyncState extends SyncEngine {
  constructor(actor: string) {
    super(actor, TALK_SHAPE)
  }
}
