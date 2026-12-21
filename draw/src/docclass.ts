// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// How each TOP-LEVEL field of a bento/draw document is copied and synced: the
// drawing's row in the kernel's field classification (kernel/src/docfields.ts).
//
// THE MAP IS EXHAUSTIVE, and the compiler holds it to that: `satisfies` over
// the document's DECLARED keys fails tsc on a key that is missing here, so a
// new field cannot reach an invite copy, a reading copy or the sync stream
// without somebody deciding what it is. A key a NEWER build adds, which this
// map does not know, is kept in the file (model.ts, format rule) and never
// emitted by this build into a room (the kernel's sender rule).
//
// Items have no class map of their own: every key on an item is content and
// syncs as its own last-writer-wins register (model.ts rule 2), except `text`,
// which merges character by character (sync/crdt.ts).

import type { FieldClass, ModeFieldsOk } from '../../kernel/src/docfields.ts'
import type { DrawDoc } from './model.ts'

/** The keys DrawDoc declares, its index signature removed (it would make
 *  `keyof` plain `string` and the map exhaustive over nothing). */
type DeclaredKeys<T> = keyof {
  [K in keyof T as string extends K ? never : number extends K ? never : K]: T[K]
}

export const DRAW_FIELDS = {
  // identity: re-minted on a duplicate, never on any other copy
  docId: 'identity',
  // mode: SET per copy by the kernel's rules, never simply stripped
  readonly: 'mode',
  template: 'mode',
  // capability: the room, its keys, the stamped sync state
  collab: 'capability',
  // content: the drawing itself
  format: 'content',
  version: 'content',
  title: 'content',
  created: 'content',
  modified: 'content',
  // which connector rules draw the file: re-routing is an edit, and every
  // replica must draw the same lines, so it travels like any other content
  router: 'content',
  pages: 'content',
  assets: 'content',
  blobs: 'content',
  // review comments (comments.ts): content, merged per comment id (DOC_MAPS)
  comments: 'content',
  // the shape library kept in the drawing (libformat.ts): content, one value
  library: 'content',
} satisfies Record<DeclaredKeys<DrawDoc>, FieldClass>

/** tsc fails here if the fields classed 'mode' stop being exactly the kernel's
 *  two (readonly, template). */
const _modeOk: ModeFieldsOk<typeof DRAW_FIELDS> = true
void _modeOk

/** Doc-level keys merged PER KEY by the sync engine rather than as one value,
 *  beyond the kernel's own `assets` and `blobs`: `comments` (comments.ts), one
 *  entry per message keyed by id, so two people commenting at once both land.
 *
 *  ADDING A NAME HERE CHANGES WHAT SYNCS for every copy already shared: a
 *  replica that does not list it receives `<name>.<key>` as a literal key. */
export const DOC_MAPS = ['comments'] as const
