// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "Your name": what this person typed, for cursors, People and comments.
//
// It is kept in this browser (`bento-author`) and read from there. Where a
// document has no storage (the sandboxed frame of bento/home), it is held in
// memory for this open, so the name is at least not lost as it is typed.
//
// Only what was TYPED is ever here. The address that stands in for a missing
// name in a live session (SyncSession.myName) is never set through this file:
// comments and every other place that writes a name into the document read
// this one, so an address gets into a document only when its owner types it.

import { lsGet, lsSet } from './storage.ts'

const KEY = 'bento-author'
/** the name typed in this open, only while the browser would not keep it */
let held = ''

/** The typed name, or '' where there is none. */
export const typedName = (): string => held || lsGet(KEY) || ''

/** Keep what was typed ('' forgets it). */
export function setTypedName(name: string): void {
  held = lsSet(KEY, name) ? '' : name
}
