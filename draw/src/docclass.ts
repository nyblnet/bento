// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// How each TOP-LEVEL field of a bento/draw document is copied and synced: the
// drawing's row in the kernel's field classification (kernel/src/docfields.ts).
//
// THE MAP IS EXHAUSTIVE, and the compiler holds it to that: `satisfies` over
// the document's DECLARED keys fails tsc on a key that is missing here, so a
// new field cannot reach an invite copy, a reading copy or the sync stream
// without somebody deciding what it is.
//
// The class decides two things at once. A copy (share.ts) carries a field only
// when the kernel's table says that class goes on that kind of copy. And the
// sync engine (sync/crdt.ts) sends a doc-level key only when it is classed
// 'content', and refuses an incoming one this map knows as anything else.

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
  policy: 'content',
  title: 'content',
  created: 'content',
  modified: 'content',
  // Which routing rules draw the file. Content, because every copy must keep
  // it or its connectors would be drawn by guesswork. That also makes it a
  // synced value: the room agrees on one rule set, as it agrees on one title.
  router: 'content',
  pages: 'content',
  assets: 'content',
  blobs: 'content',
} satisfies Record<DeclaredKeys<DrawDoc>, FieldClass>

/** tsc fails here if the fields classed 'mode' stop being exactly the kernel's
 *  two (readonly, template). */
const _modeOk: ModeFieldsOk<typeof DRAW_FIELDS> = true
void _modeOk

/** Doc-level keys merged PER KEY by the sync engine rather than as one value.
 *  ONE list, read by sync/crdt.ts. Empty today: a drawing has no id-keyed map
 *  of its own yet (`assets` and `blobs` are per-key for every app, the engine
 *  adds them itself). `votes` will be the first: two people voting on one
 *  sticky note at the same moment must both keep theirs. */
export const DOC_MAPS = [] as const satisfies readonly string[]
