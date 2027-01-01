// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
import { inLinearFlow } from './model'
import type { BentoDoc, Slide, SlideElement } from './model'
import { applyBack, emptyDelta, fold, indexDoc, type Delta, type Index } from './undodelta'

export type StoreEvent =
  | 'doc'        // any document mutation
  | 'slides'     // slide list changed (add/remove/reorder) — sidebar rebuild
  | 'current'    // current slide switched
  | 'selection'  // selected element ids changed
  | 'dirty'      // dirty flag changed
  | 'replace'    // another document took this one's place (replaceDoc) — not undo/redo
  | 'stepped'    // an undo or a redo is done: the session sends it by itself
  | 'kept'       // an undo or redo left in place something someone else had changed since (keptCount)

type Listener = () => void

export type ViewSnapshot = {
  slideIds: string[]
  currentIndex: number
  currentId?: string
}

/** One undo (or redo) step: what it changed, place by place (undodelta.ts). */
type HistoryEntry = Delta & { view: ViewSnapshot }

const MAX_UNDO = 100

const fieldKey = (slideId: string, elId: string) => `${slideId}\u001f${elId}`

/** slide + element id -> the element's text field, for every element that has one. */
export function textFields(doc: BentoDoc): Map<string, string> {
  const out = new Map<string, string>()
  for (const s of doc.slides ?? []) {
    for (const e of s.elements ?? []) {
      const h = (e as { html?: unknown }).html
      if (typeof h === 'string') out.set(fieldKey(s.id, e.id), h)
    }
  }
  return out
}

/**
 * A box keeps its text field when its type changes under the same id (a
 * fence turning text into code, a layout, Replace from JSON, a version
 * restore, an undo), so the change and its undo reach collaborators as
 * ordinary text edits. An element that
 * had a text field before a LOCAL change and has none after gets an EMPTY
 * one, in the same change, so one flush carries the type change and the
 * emptying together. Never the old text and never a copy of the code: either
 * would be a hidden second copy in the document. (Like any deleted text, the
 * old text stays in a shared deck's sync history as deleted tokens.) Remote
 * changes never pass here. In place; returns how many elements it filled.
 */
export function carryTextFields(before: Map<string, string>, doc: BentoDoc): number {
  if (!before.size) return 0
  let n = 0
  for (const s of doc.slides ?? []) {
    for (const e of s.elements ?? []) {
      const rec = e as { html?: unknown }
      if (typeof rec.html === 'string') continue
      if (!before.has(fieldKey(s.id, e.id))) continue
      rec.html = ''
      n++
    }
  }
  return n
}

/** Central state: document, current slide, selection, undo/redo, dirty flag. */
export class Store {
  doc: BentoDoc
  currentIndex = 0
  selection: string[] = []
  dirty = false
  /** Advances on EVERY mutation — a local edit, a panel keystroke inside one
   *  undo group, a remote op — even while already dirty. The save queue
   *  (saving.ts) clears the dirty flag only if this has not moved since the
   *  bytes it wrote were taken. Never decreases; never saved. */
  revision = 0
  /** editor-only: which showOnHover set the canvas previews (never saved) */
  hoverPreview: string | null = null

  private undoStack: HistoryEntry[] = []
  private redoStack: HistoryEntry[] = []
  private listeners = new Map<StoreEvent, Set<Listener>>()
  /** The document as last seen by the history: every LOCAL change is the
   *  difference from here, folded into the open step; any other change (a
   *  collaborator's, a picture's bytes arriving) only moves this mark. */
  private seen: Index
  /** >0 while a local change is being announced (commit, touch, replaceDoc) */
  private local = 0
  private mutating = false
  /** set while undo/redo announce: their change is already in the other stack */
  private restoring = false
  /** A LOCAL change is being announced (commit, touch, replaceDoc) — not a
   *  remote op, not undo/redo. autofit.ts writes only then. */
  get announcingLocal(): boolean { return this.local > 0 && !this.restoring }
  /** how many added things the last undo or redo left in place ('kept') */
  keptCount = 0

  /** read-only viewer: block user edits (commit) while remote ops — which
   *  apply via the session's direct state.apply + emit, NOT commit — still
   *  flow, so a live viewer sees updates but can never author them. */
  readOnly = false

  constructor(doc: BentoDoc) {
    this.doc = doc
    this.seen = indexDoc(doc)
  }

  on(event: StoreEvent, fn: Listener): () => void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set())
    this.listeners.get(event)!.add(fn)
    return () => this.listeners.get(event)!.delete(fn)
  }

  emit(event: StoreEvent) {
    if (event === 'doc') this.revision++
    this.listeners.get(event)?.forEach((fn) => fn())
    // after the listeners, so what they derive from a local change (connectors,
    // linked charts, component copies) is part of that step
    if (event === 'doc') {
      if (this.local > 0 && !this.restoring) this.foldLocal()
      else this.seen = indexDoc(this.doc)
    }
  }

  /** Fold the local change since `seen` into the open step (if any). */
  private foldLocal() {
    const next = indexDoc(this.doc)
    const top = this.undoStack[this.undoStack.length - 1]
    if (top) fold(top, this.seen, next)
    this.seen = next
  }

  get slide(): Slide {
    return this.doc.slides[this.currentIndex]
  }

  slideById(slideId: string): Slide | undefined {
    return this.doc.slides.find(slide => slide.id === slideId)
  }

  element(id: string): SlideElement | undefined {
    return this.slide.elements.find((e) => e.id === id)
  }

  get selectedElements(): SlideElement[] {
    return this.selection
      .map((id) => this.element(id))
      .filter((e): e is SlideElement => !!e)
  }

  /**
   * Replace the whole document (AI/JSON round-trip import). Undoable —
   * ⌘Z restores the previous document wholesale.
   */
  replaceDoc(next: BentoDoc) {
    this.local++
    try { this.replaceDocLocal(next) } finally { this.local-- }
  }

  /**
   * Another FILE's document takes this window. Not undoable, unlike replaceDoc:
   * a step back would put the old deck's slides into the new deck, and the next
   * auto-save would write them into the new deck's file.
   */
  openDoc(next: BentoDoc) {
    this.replaceDoc(next)
    this.undoStack.length = 0
    this.redoStack.length = 0
  }

  private replaceDocLocal(next: BentoDoc) {
    this.checkpoint()
    // only for the same deck (a restore, Replace from JSON, the file as another
    // program left it): another deck opened here shares ids like s1 or title
    // by chance, and must arrive exactly as it is
    if (next.docId === this.doc.docId) carryTextFields(textFields(this.doc), next)
    this.doc = next
    this.currentIndex = 0
    this.selection = []
    this.setDirty(true)
    this.emit('replace')
    this.emit('slides')
    this.emit('current')
    this.emit('selection')
    this.emit('doc')
  }

  // --- history ------------------------------------------------------------

  /** Open a new undo step. Call BEFORE a mutation; the changes up to the next
   *  checkpoint (commit, touch, and what their listeners derive) are folded in. */
  checkpoint() {
    this.foldLocal() // an in-place change nobody announced belongs to the step before
    this.undoStack.push({ ...emptyDelta(), view: this.captureView() })
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift()
    this.redoStack.length = 0
  }

  /** checkpoint() + mutate + notify, in one call. */
  commit(mutate: () => void, event: StoreEvent = 'doc') {
    if (this.readOnly) return // live viewer — user edits are inert
    if (this.mutating) { mutate(); return } // one inside another is a part of it
    this.local++
    try { this.commitLocal(mutate, event) } finally { this.local-- }
  }

  private commitLocal(mutate: () => void, event: StoreEvent) {
    const view = this.captureView()
    this.checkpoint()
    const fields = textFields(this.doc)
    this.mutating = true
    try { mutate() } finally { this.mutating = false }
    carryTextFields(fields, this.doc)
    const { currentChanged, selectionChanged } = this.reconcileView(view)
    this.touch(event)
    if (currentChanged) this.emit('current')
    if (selectionChanged) this.emit('selection')
  }

  /**
   * A slide-list mutation and the view that points into it are one state
   * transition. Keep the same slide by id when it survives; otherwise choose
   * the next surviving neighbour (or the previous one at the end). This runs
   * before touch(), so no redraw listener can observe an invalid slide index.
   */
  captureView(): ViewSnapshot {
    return {
      slideIds: this.doc.slides.map((slide) => slide.id),
      currentIndex: this.currentIndex,
      currentId: this.doc.slides[this.currentIndex]?.id,
    }
  }

  reconcileView(
    before: ViewSnapshot,
    preferred: ViewSnapshot = before,
  ): { currentChanged: boolean; selectionChanged: boolean } {
    const slides = this.doc.slides
    const byId = new Map(slides.map((slide, index) => [slide.id, index]))

    let nextIndex = preferred.currentId == null ? undefined : byId.get(preferred.currentId)
    if (nextIndex == null) {
      const neighbourId = preferred.slideIds.slice(preferred.currentIndex + 1).find((id) => byId.has(id))
        ?? preferred.slideIds.slice(0, preferred.currentIndex).reverse().find((id) => byId.has(id))
      nextIndex = neighbourId == null
        ? Math.max(0, Math.min(preferred.currentIndex, slides.length - 1))
        : byId.get(neighbourId)!
    }

    this.currentIndex = nextIndex
    const currentChanged = slides[nextIndex]?.id !== before.currentId
    const selection = currentChanged
      ? []
      : this.selection.filter((id) => slides[nextIndex]?.elements.some((element) => element.id === id))
    const selectionChanged = currentChanged
      || selection.length !== this.selection.length
      || selection.some((id, index) => id !== this.selection[index])
    this.selection = selection
    if (currentChanged) this.hoverPreview = null
    return { currentChanged, selectionChanged }
  }

  /** Mark dirty and notify after an in-place mutation (no checkpoint). */
  touch(event: StoreEvent = 'doc') {
    this.local++
    try { this.touchLocal(event) } finally { this.local-- }
  }

  private touchLocal(event: StoreEvent) {
    this.doc.modified = new Date().toISOString()
    this.setDirty(true)
    this.emit('doc')
    if (event !== 'doc') this.emit(event)
  }

  /**
   * Undo this person's last step: every value still as that step left it goes
   * back; what someone else has changed since stays (undodelta.ts). Returns
   * how many things it added stay because someone changed them since (the
   * editor says so on 'kept'), or null when there was nothing to undo.
   */
  undo(): { kept: number } | null { return this.restore(this.undoStack, this.redoStack) }
  redo(): { kept: number } | null { return this.restore(this.redoStack, this.undoStack) }

  private restore(from: HistoryEntry[], to: HistoryEntry[]): { kept: number } | null {
    this.foldLocal() // an unannounced local change belongs to the step it follows
    const entry = from.pop()
    if (!entry) return null
    const before = this.captureView()
    const live = this.doc
    const fields = textFields(live)
    const { doc, inverse, kept, skipped } = applyBack(live, entry, (d) => { carryTextFields(fields, d) })
    to.push({ ...inverse, view: before })
    // identity and capability are never in a step, so the live docId, collab
    // and read-only mode stay as they are (restoregate's FROM_LIVE)
    this.doc = doc
    this.reconcileView(before, entry.view)
    this.restoring = true
    try {
      this.setDirty(true)
      this.emit('doc')
      this.emit('slides')
      this.emit('current')
      this.emit('selection')
    } finally { this.restoring = false }
    this.seen = indexDoc(this.doc)
    void skipped
    this.keptCount = kept
    this.emit('stepped')
    if (kept) this.emit('kept')
    return { kept }
  }

  setDirty(dirty: boolean) {
    // Remote apply marks dirty even when already dirty — that is a mutation too.
    if (dirty) this.revision++
    if (this.dirty === dirty) return
    this.dirty = dirty
    this.emit('dirty')
  }

  // --- navigation & selection ----------------------------------------------

  goTo(index: number) {
    const clamped = Math.max(0, Math.min(index, this.doc.slides.length - 1))
    if (clamped === this.currentIndex) return
    this.currentIndex = clamped
    this.selection = []
    this.hoverPreview = null
    this.emit('current')
    this.emit('selection')
  }

  /** Step forward/back one slide, skipping interactive states (stateOf) the way
   *  linear presentation does. dir = +1 next, -1 prev. */
  goToLinear(dir: 1 | -1) {
    const slides = this.doc.slides
    for (let i = this.currentIndex + dir; i >= 0 && i < slides.length; i += dir) {
      if (inLinearFlow(slides[i])) { this.goTo(i); return }
    }
  }

  select(ids: string[]) {
    this.selection = ids
    this.emit('selection')
  }
}
