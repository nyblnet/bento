// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The open talk, and who is told when it changes.
//
// EVENTS, and what each one means — the sync session and the view both hang
// off these names, so they are a contract:
//
//   'doc'     THIS person changed the talk (commit). The session diffs and
//             sends on it; the view repaints.
//   'remote'  somebody ELSE changed it (the session applied their ops straight
//             to `doc`). The view repaints; nothing is sent.
//   'view'    this tab moved: another channel, a search, a reply target.
//             Never a change to the talk.
//   'dirty'   the unsaved mark changed.
//
// There is no undo stack. A chat's undo is the explicit one each message has —
// edit and delete — and a ⌘Z that silently unsent a message other people have
// already read would be worse than none. The one ⌘Z there is belongs to the
// "Message deleted · Undo" toast (undotoast.ts), and only while it is up: it
// puts back a message its author has just deleted, as a new change.

import type { TalkDoc } from './model.ts'
import { isArchived, GENERAL } from './model.ts'

type Fn = () => void

export class Store {
  doc: TalkDoc
  /** No local edits: a reading copy, a view-only copy, or a newer build's file.
   *  Remote changes still arrive — the session writes to `doc` directly. */
  readOnly = false
  /** Advances on EVERY change to the talk, local or remote. The save queue
   *  compares it to know whether the bytes it wrote are still the talk. */
  revision = 0
  dirty = false
  /** The channel this tab is reading. Viewer state: never saved in the file. */
  channelId: string

  /** Runs inside every local change, after it, so what it tidies goes out with
   *  that change (main.ts: pins of deleted messages). */
  tidy: ((doc: TalkDoc) => void) | null = null

  private listeners = new Map<string, Set<Fn>>()

  constructor(doc: TalkDoc) {
    this.doc = doc
    this.channelId = doc.channels[0]?.id ?? GENERAL
  }

  on(event: string, fn: Fn): () => void {
    let set = this.listeners.get(event)
    if (!set) this.listeners.set(event, (set = new Set()))
    set.add(fn)
    return () => set.delete(fn)
  }

  emit(event: string): void {
    for (const fn of [...(this.listeners.get(event) ?? [])]) fn()
  }

  /** Change the talk as this person. Refused on a locked copy. */
  commit(fn: () => void): void {
    if (this.readOnly) return
    fn()
    this.tidy?.(this.doc)
    this.doc.modified = new Date().toISOString()
    this.setDirty(true)
    this.emit('doc')
  }

  /** Called by the session after a remote change too, so the revision moves
   *  for every change whoever made it. Clearing never advances it. */
  setDirty(v: boolean): void {
    if (v) this.revision++
    if (this.dirty === v) return
    this.dirty = v
    this.emit('dirty')
  }

  /** Swap in another document (Replace from JSON, a recovered snapshot). */
  replaceDoc(doc: TalkDoc): void {
    this.doc = doc
    this.clampChannel()
    this.setDirty(true)
    this.emit('doc')
    this.emit('view')
  }

  /** The view's: somebody is writing in the open channel (view.ts, "gone"). It
   *  then stays the open one though it is gone, until they choose to leave it. */
  hold?: () => boolean
  /** the channel clampChannel last left, until the view has said so */
  movedFrom = ''

  /** Keep `channelId` on a channel that exists. True if it had to move. */
  clampChannel(): boolean {
    if (this.doc.channels.some((c) => c.id === this.channelId) || this.hold?.()) return false
    this.movedFrom = this.channelId
    this.channelId = (this.doc.channels.find((c) => !isArchived(c)) ?? this.doc.channels[0])?.id ?? GENERAL
    return true
  }

  openChannel(id: string): void {
    if (id === this.channelId || !this.doc.channels.some((c) => c.id === id)) return
    this.channelId = id
    this.emit('view')
  }
}
