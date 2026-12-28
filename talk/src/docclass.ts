// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// How each TOP-LEVEL field of a bento/talk document is copied and synced — the
// talk's row in the kernel's field classification (kernel/src/docfields.ts).
//
// THE MAP IS EXHAUSTIVE, and the compiler holds it to that: `satisfies` over
// the document's DECLARED keys fails tsc on a key that is missing here, so a
// new field cannot reach an invite copy, a reading copy or the sync stream
// without somebody deciding what it is.

import type { FieldClass, ModeFieldsOk } from '../../kernel/src/docfields.ts'
import type { TalkDoc } from './model.ts'

/** The keys TalkDoc declares, its index signature removed (it would make
 *  `keyof` plain `string` and the map exhaustive over nothing). */
type DeclaredKeys<T> = keyof {
  [K in keyof T as string extends K ? never : number extends K ? never : K]: T[K]
}

export const TALK_FIELDS = {
  // identity — re-minted on a duplicate, never on any other copy
  docId: 'identity',
  // mode — SET per copy by the kernel's rules, never simply stripped
  readonly: 'mode',
  template: 'mode',
  // capability — the room, its keys, the stamped sync state
  collab: 'capability',
  // content — the talk itself
  format: 'content',
  version: 'content',
  policy: 'content',
  title: 'content',
  created: 'content',
  modified: 'content',
  channels: 'content',
  reacts: 'content',
  pins: 'content',
  votes: 'content',
  // whether the file's thumbnail shows messages (preview.ts): the talk's, so
  // every copy carries it and a live change reaches everyone
  previewText: 'content',
  // read receipts a reader chose to share (model.ts rule 8): the talk's, so
  // every copy of the file keeps them, as the opt-in says
  seen: 'content',
  assets: 'content',
  blobs: 'content',
} satisfies Record<DeclaredKeys<TalkDoc>, FieldClass>

/** tsc fails here if the fields classed 'mode' stop being exactly the kernel's
 *  two (readonly, template). */
const _modeOk: ModeFieldsOk<typeof TALK_FIELDS> = true
void _modeOk

/** Doc-level keys merged PER KEY by the sync engine rather than as one value.
 *  ONE list, read by sync/crdt.ts and by model.ts parseDoc (which folds back
 *  what a copy on an older shape wrote beside the map). `reacts` is here so two
 *  people reacting at the same moment both keep theirs (model.ts rule 3), and
 *  `pins` so two people pinning different messages do (rule 4), and `votes` so
 *  two people voting in one poll at the same moment do (rule 5), and `seen` so two readers'
 *  receipts never collide (rule 8).
 *
 *  ADDING A NAME HERE CHANGES WHAT SYNCS for every copy already out: read
 *  model.ts `foldDottedMapKeys` first. */
export const DOC_MAPS = ['reacts', 'pins', 'votes', 'seen'] as const
