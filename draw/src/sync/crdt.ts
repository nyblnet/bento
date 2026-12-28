// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento-sync for bento/draw: the kernel engine, bound to this app's shape.
//
// A FACADE, as every app's sync/crdt.ts is. The engine lives in
// kernel/src/sync/crdt.ts and takes its document shape at construction.

export * from '../../../kernel/src/sync/crdt.ts'

import { SyncEngine, shape } from '../../../kernel/src/sync/crdt.ts'
import type { ApplyResult, DocShape, Op, SyncStateJSON } from '../../../kernel/src/sync/crdt.ts'
import { DOC_MAPS, DRAW_FIELDS } from '../docclass.ts'

/**
 * bento/draw: the document holds `pages`, a page holds `shapes` (every item:
 * shapes, notes, frames, free text AND connectors, in z-order), and an item's
 * `text` is the merged text.
 *
 * FROZEN from the first shared file. Every persisted sync state and every
 * relay frame is minted under these three names; changing one would fork a
 * drawing from its own copies (docs/DECISIONS.md, 2026-12-21).
 *
 * What this gives a whiteboard without one line of drawing-specific merge
 * code, because of how model.ts is shaped:
 *   - an item is a node keyed `pageId␟itemId`; z-order is its position key,
 *     so two people bringing different shapes to the front both land, in one
 *     order everywhere;
 *   - every property is its own register: `x`, `y`, `w`, `h`, `fill` are
 *     separate, so a move and a recolour of one box both land. A connector end
 *     (`from`, `to`) and the waypoint list (`pts`) are ONE register each: an
 *     end is glued or free as a whole, never half of each;
 *   - a label is a token RGA: two people typing in one label keep both;
 *   - a connector's line is derived (router.ts), so two people can never
 *     conflict over a line. An end glued to a shape somebody else deleted
 *     falls back to the free point it keeps (model.ts End), on every replica.
 *
 * The class map is bound, so doc-level keys sync by ALLOWLIST: a replica emits
 * only what docclass.ts classes 'content' and never echoes a key a newer build
 * added.
 */
export const DRAW_SHAPE: DocShape = shape('pages', 'shapes', 'text', DOC_MAPS, DRAW_FIELDS)

type Doc = { pages?: Array<{ shapes?: Array<Record<string, unknown>> }> }
type Pages = NonNullable<Doc['pages']>

/**
 * The same document, with every item's absent label as an empty one. Shallow:
 * only the arrays and the items that lacked a label are copied, so the live
 * drawing is never written to.
 */
function withLabels<T extends object>(doc: T): T {
  const d = doc as Doc
  if (!Array.isArray(d.pages)) return doc
  const pages = d.pages.map((p) => {
    if (!p || !Array.isArray(p.shapes) || p.shapes.every((it) => !it || typeof it !== 'object' || 'text' in it)) return p
    return { ...p, shapes: p.shapes.map((it) => (it && typeof it === 'object' && !('text' in it) ? { ...it, text: '' } : it)) }
  })
  return { ...doc, pages } as T
}

/** Give every item in `doc` a label, in place, and return a function that
 *  takes away again every empty label that was not there before. */
function lendLabels(...docs: object[]): () => void {
  const had = new WeakSet<object>()
  const each = (fn: (it: Record<string, unknown>) => void): void => {
    for (const doc of docs) for (const p of ((doc as Doc).pages ?? []) as Pages) for (const it of p?.shapes ?? []) if (it && typeof it === 'object') fn(it)
  }
  each((it) => { if (it.text === '') had.add(it); else if (!('text' in it)) it.text = '' })
  return () => each((it) => { if (it.text === '' && !had.has(it)) delete it.text })
}

/**
 * The engine bound to bento/draw.
 *
 * ONE ADAPTATION, and it is about labels. In a drawing a label is optional:
 * most shapes are made without one and get it later, and emptying a label
 * removes the key (model.ts). The kernel engine merges text character by
 * character only between two STRINGS: a label appearing or disappearing is a
 * whole-value set, and two kernel behaviours then lose typing for good
 * (measured by scripts/test-draw-sync.ts before this existed):
 *   - a text op whose generation was seeded from a set at the same lamport is
 *     compared with that set's ACTOR id, so it is dropped on every peer when
 *     the actor id sorts above the seed's content hash: half of all sessions;
 *   - a text op for an item that has no label on the receiving side is applied
 *     to the merge state but never written to the item.
 * So the engine is shown a drawing in which every item HAS a label, empty when
 * absent: a first label and an emptied one are character edits like any
 * other, and every peer's item can receive them. The drawing itself never
 * holds an empty label: it is taken away again the moment an apply is done.
 * Nothing on the wire changes shape; an item simply carries `text: ''` there.
 * The kernel fix is reported in the draw-sync PR; once it lands this can go.
 */
export class SyncState extends SyncEngine {
  constructor(actor: string) {
    super(actor, DRAW_SHAPE)
  }

  override diff(before: object, after: object, opts: { text?: boolean } = {}): Op[] {
    return super.diff(withLabels(before), withLabels(after), opts)
  }

  override apply(doc: object, ops: Op[]): ApplyResult {
    const give = lendLabels(doc)
    try { return super.apply(doc, ops) } finally { give() }
  }

  override mergeSnapshot(doc: object, rdoc: object, rstate: SyncStateJSON): ApplyResult {
    const give = lendLabels(doc, rdoc)
    try { return super.mergeSnapshot(doc, rdoc, rstate) } finally { give() }
  }

  override restoreLimbo(doc: object, ids: readonly string[]): boolean {
    const give = lendLabels(doc)
    try { return super.restoreLimbo(doc, ids) } finally { give() }
  }
}
