// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento-sync for bento/draw: the kernel engine, bound to this app's shape.
//
// A FACADE, as every app's sync/crdt.ts is. The engine lives in
// kernel/src/sync/crdt.ts and takes its document shape at construction.

export * from '../../../kernel/src/sync/crdt.ts'

import { SyncEngine, shape } from '../../../kernel/src/sync/crdt.ts'
import type { DocShape } from '../../../kernel/src/sync/crdt.ts'
import { DOC_MAPS, DRAW_FIELDS } from '../docclass.ts'

/**
 * bento/draw: the document holds `pages`, a page holds `shapes`, and an item's
 * `text` is the merged text.
 *
 * FROZEN from the first shared file. Every persisted sync state and every
 * relay frame is minted under these three names; changing one would fork a
 * drawing from its own copies.
 *
 * What this gives a drawing without one line of drawing-specific merge code
 * (it is why model.ts keeps one array per page and flat properties):
 *
 *   - an item is a node keyed page id + item id, so two people adding shapes
 *     at once both land, and a shape deleted while somebody edits it stays
 *     deleted;
 *   - each (item, key) is its own register, so one person moving a shape and
 *     another recolouring it both land: `x`, `y` and `fill` never compete.
 *     The other side of that coin: two people moving ONE shape at the same
 *     moment are settled per key, so `x` may come from one and `y` from the
 *     other. Both replicas still agree on where it is;
 *   - a label is a text merge: two people typing in one sticky note keep both
 *     their words;
 *   - z-order is the engine's position keys, never an index, so a re-stack
 *     and a concurrent add agree everywhere;
 *   - a connector end (`from`, `to`) and the waypoint list (`pts`) are each
 *     ONE register on purpose. Half of one person's end and half of another's
 *     is a line glued to nothing either of them drew, and a waypoint list
 *     merged number by number is not a path.
 *
 * A connector names the shape it is glued to by id and nothing enforces that
 * the shape exists: one person may delete a box while another draws a line to
 * it. The line keeps the id and router.ts falls back to the end's stored
 * point, which is why a glued end stores one (model.ts End).
 *
 * The class map is bound, so doc-level keys sync by ALLOWLIST: a replica emits
 * only what docclass.ts classes 'content' and never echoes a key a newer build
 * added. Keys on a page and on an item are not classed: every one travels, the
 * ones this build does not know included.
 */
export const DRAW_SHAPE: DocShape = shape('pages', 'shapes', 'text', DOC_MAPS, DRAW_FIELDS)

/** The engine bound to bento/draw. */
export class SyncState extends SyncEngine {
  constructor(actor: string) {
    super(actor, DRAW_SHAPE)
  }
}
