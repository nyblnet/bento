// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The one place the document is changed. Every edit goes through `commit`, so
// there is one undo stack, one revision counter for the save queue, and one
// `doc` event the views redraw on.
//
// Events: 'doc' (the document changed), 'dirty' (the unsaved mark flipped).

import type { FormDoc } from './model.ts'

type Fn = () => void

const UNDO_MAX = 100

/** Identity and capability never roll back with an undo: an undo must not
 *  bring back an old key pair or drop responses that arrived since. */
const LIVE_ON_UNDO = ['docId', 'collect', 'responses', 'copy', 'collab', 'readonly', 'template'] as const

export class Store {
  doc: FormDoc
  /** No local edits: a newer build's file. */
  readOnly = false
  /** Advances on EVERY change. The save queue compares it to know whether the
   *  bytes it wrote are still the document. */
  revision = 0
  dirty = false

  private listeners = new Map<string, Set<Fn>>()
  private undoStack: string[] = []
  private redoStack: string[] = []

  constructor(doc: FormDoc) {
    this.doc = doc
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

  private snapshot(): string {
    const { responses: _r, ...rest } = this.doc
    return JSON.stringify(rest)
  }

  /**
   * Change the form. `undoable: false` is for changes that are not the
   * author's edits (a response arriving, a key being minted): they move the
   * revision and mark the file unsaved, and ⌘Z does not take them back.
   */
  commit(fn: () => void, opts: { undoable?: boolean } = {}): void {
    if (this.readOnly) return
    const undoable = opts.undoable !== false
    const before = undoable ? this.snapshot() : ''
    fn()
    if (undoable) {
      this.undoStack.push(before)
      if (this.undoStack.length > UNDO_MAX) this.undoStack.shift()
      this.redoStack = []
    }
    this.doc.modified = new Date().toISOString()
    this.setDirty(true)
    this.emit('doc')
  }

  private restore(json: string): void {
    const live = this.doc as Record<string, unknown>
    const next = JSON.parse(json) as Record<string, unknown>
    for (const k of LIVE_ON_UNDO) {
      if (Object.hasOwn(live, k) && live[k] !== undefined) next[k] = live[k]
      else delete next[k]
    }
    this.doc = next as unknown as FormDoc
    this.doc.modified = new Date().toISOString()
    this.setDirty(true)
    this.emit('doc')
  }

  canUndo = (): boolean => this.undoStack.length > 0
  canRedo = (): boolean => this.redoStack.length > 0

  undo(): void {
    const prev = this.undoStack.pop()
    if (prev === undefined || this.readOnly) return
    this.redoStack.push(this.snapshot())
    this.restore(prev)
  }

  redo(): void {
    const next = this.redoStack.pop()
    if (next === undefined || this.readOnly) return
    this.undoStack.push(this.snapshot())
    this.restore(next)
  }

  /** Clearing never advances the revision. */
  setDirty(v: boolean): void {
    if (v) this.revision++
    if (this.dirty === v) return
    this.dirty = v
    this.emit('dirty')
  }

  /** Swap in another document (Replace from JSON, a recovered snapshot).
   *  Undoable; identity and responses stay the live ones. */
  replaceDoc(doc: FormDoc): void {
    if (this.readOnly) return
    this.undoStack.push(this.snapshot())
    this.redoStack = []
    this.restore(JSON.stringify(doc))
  }
}
