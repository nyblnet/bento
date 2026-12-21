// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The open drawing: who is told when it changes, and how a change is undone.
//
// EVENTS, and what each one means. The canvas, the chrome and (later) the sync
// session hang off these names, so they are a contract:
//
//   'doc'    THIS person changed the drawing. `lastChange` says what moved.
//   'view'   this tab moved: another page, another selection. Never a change
//            to the drawing.
//   'dirty'  the unsaved mark changed.
//
// UNDO STORES CHANGES, NOT DOCUMENTS. bento/type kept whole-document snapshots
// at first and was left with an undo depth of nine on a large file. A drawing
// of five thousand shapes is the same trap: moving one box must not keep
// another copy of the other 4,999. So a step records, per item that actually
// changed, its JSON before and after, plus the page's order only when the
// order changed. Finding what changed costs one pass of JSON.stringify over
// the page (measured in scripts/test-draw-store.ts), which is paid per
// commit, never per pointer move: a drag commits once, on release.
//
// WHAT UNDO NEVER MOVES: identity and mode. `docId`, `readonly`, `template`
// and any capability a later build adds are the open file's. ⌘Z means "undo
// what I drew", not "undo who this file is". Steps only ever touch `title`,
// `router` (re-routing is an edit), the page list and the items, so that holds
// by construction.

import type { DrawDoc, Item, Page } from './model.ts'
import { FIRST_PAGE, frozenBy } from './model.ts'

type Fn = () => void

/** What the last 'doc' event changed, for a listener that repaints only that. */
export interface Change {
  /** the page whose items changed; null for a change to the page list or title */
  pageId: string | null
  /** items added, removed or edited */
  ids: Set<string>
  /** the page's z-order changed (an add and a remove count) */
  order: boolean
  /** everything may have changed: repaint from scratch */
  full: boolean
}

interface ItemStep {
  t: 'items'
  pageId: string
  /** id → JSON, or null when the item did not exist on that side */
  before: Record<string, string | null>
  after: Record<string, string | null>
  orderBefore?: string[]
  orderAfter?: string[]
  key?: string
  at: number
  bytes: number
}

/** The title, the routing rules and the page list, without any page's items. */
interface PageMeta { id: string; name: string; [extra: string]: unknown }
interface Skeleton { title: string; router: number; pages: PageMeta[] }

interface DocStep {
  t: 'doc'
  before: Skeleton
  after: Skeleton
  /** pages this step removed or added, kept whole so they can come back */
  stash: Map<string, Page>
  at: number
  bytes: number
}

type Step = ItemStep | DocStep

/** Steps kept, and the memory they may hold between them. */
const MAX_STEPS = 300
const MAX_BYTES = 16 * 1024 * 1024
/** Two changes with the same key this close together are one step (nudging). */
const COALESCE_MS = 700

const skeletonOf = (doc: DrawDoc): Skeleton => ({
  title: doc.title,
  router: doc.router,
  pages: doc.pages.map((p) => { const { shapes: _s, ...rest } = p; return JSON.parse(JSON.stringify(rest)) as PageMeta }),
})

export class Store {
  doc: DrawDoc
  /** What in the drawing is newer than this build (model.ts frozenBy). */
  readonly frozen: 'version' | 'router' | undefined
  /** No local edits: a reading copy, or a newer build's file. */
  readOnly = false
  /** Advances on EVERY change to the drawing. The save path compares it to know
   *  whether the bytes it wrote are still the drawing. */
  revision = 0
  dirty = false
  /** The page this tab is on, and what is selected on it. Viewer state: never
   *  saved in the file. */
  pageId: string
  selection = new Set<string>()
  lastChange: Change = { pageId: null, ids: new Set(), order: false, full: true }

  private listeners = new Map<string, Set<Fn>>()
  private undoStack: Step[] = []
  private redoStack: Step[] = []
  private bytes = 0
  /**
   * id → JSON of every item on a page as of the last commit.
   *
   * Kept for every page BEFORE anything can edit it, never built on demand at
   * commit time: a gesture edits the model in place while it runs and calls
   * `change(() => {})` at its end (canvas.ts), so the "before" side has to
   * exist already. Built lazily, a drag was compared with itself, recorded
   * nothing, and could not be undone.
   */
  private shadow = new Map<string, Map<string, string>>()

  constructor(doc: DrawDoc) {
    this.doc = doc
    this.frozen = frozenBy(doc)
    this.readOnly = !!this.frozen || doc.readonly === true
    this.pageId = doc.pages[0]?.id ?? FIRST_PAGE
    this.reshadow()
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

  get page(): Page {
    return this.doc.pages.find((p) => p.id === this.pageId) ?? this.doc.pages[0]
  }

  get canUndo(): boolean { return this.undoStack.length > 0 }
  get canRedo(): boolean { return this.redoStack.length > 0 }
  /** for diagnostics, and for proving the change-based claim in the rig */
  get undoDepth(): number { return this.undoStack.length }
  get undoBytes(): number { return this.bytes }

  // ───────────────────────────────────────────────────────────── changes

  private shadowOf(page: Page): Map<string, string> {
    let m = this.shadow.get(page.id)
    if (!m) {
      m = new Map()
      for (const it of page.shapes) m.set(it.id, JSON.stringify(it))
      this.shadow.set(page.id, m)
    }
    return m
  }

  /** Take the shadow of every page again, from the model as it is now. */
  private reshadow(): void {
    this.shadow.clear()
    for (const p of this.doc.pages) this.shadowOf(p)
  }

  /**
   * Change items on the current page as this person. `fn` mutates the page;
   * what it changed is found afterwards, recorded as one undo step, and
   * announced. Refused on a locked copy. Returns false when nothing changed.
   *
   * `key` joins this change to the previous one when both carry the same key
   * and follow closely: forty presses of an arrow key are one undo.
   */
  change(fn: () => void, key?: string): boolean {
    if (this.readOnly) return false
    const page = this.page
    const before = this.shadowOf(page)
    // The order as of the last commit, read from the shadow (built in page
    // order) and not from the page: a gesture may have added, removed or
    // re-stacked in place before calling. Read from the page, that add was
    // recorded with no order, and redo could not put the item back.
    const orderBefore = [...before.keys()]
    fn()
    const after = new Map<string, string>()
    for (const it of page.shapes) after.set(it.id, JSON.stringify(it))
    const step: ItemStep = { t: 'items', pageId: page.id, before: {}, after: {}, key, at: Date.now(), bytes: 0 }
    const ids = new Set<string>()
    for (const [id, json] of after) {
      const was = before.get(id)
      if (was === json) continue
      step.before[id] = was ?? null
      step.after[id] = json
      step.bytes += json.length + (was?.length ?? 0)
      ids.add(id)
    }
    for (const [id, was] of before) {
      if (after.has(id)) continue
      step.before[id] = was
      step.after[id] = null
      step.bytes += was.length
      ids.add(id)
    }
    const orderAfter = page.shapes.map((s) => s.id)
    const order = orderAfter.length !== orderBefore.length || orderAfter.some((id, i) => id !== orderBefore[i])
    if (order) {
      step.orderBefore = orderBefore
      step.orderAfter = orderAfter
      step.bytes += (orderBefore.length + orderAfter.length) * 12
    }
    this.shadow.set(page.id, after)
    if (!ids.size && !order) return false
    this.push(step)
    this.announce({ pageId: page.id, ids, order, full: false })
    return true
  }

  /** Change the title or the page list (add, remove, rename, reorder a page).
   *  Items are not this path's: use `change`. */
  changeDoc(fn: () => void): boolean {
    if (this.readOnly) return false
    const before = skeletonOf(this.doc)
    const pagesBefore = new Map(this.doc.pages.map((p) => [p.id, p]))
    fn()
    const after = skeletonOf(this.doc)
    const a = JSON.stringify(before)
    const b = JSON.stringify(after)
    if (a === b) return false
    const stash = new Map<string, Page>()
    const live = new Set(this.doc.pages.map((p) => p.id))
    let bytes = a.length + b.length
    for (const [id, p] of pagesBefore) {
      if (live.has(id)) continue
      stash.set(id, p)
      bytes += JSON.stringify(p.shapes).length
    }
    this.push({ t: 'doc', before, after, stash, at: Date.now(), bytes })
    for (const p of this.doc.pages) this.shadowOf(p)
    for (const id of stash.keys()) this.shadow.delete(id)
    this.clampPage()
    this.announce({ pageId: null, ids: new Set(), order: false, full: true })
    return true
  }

  /**
   * Change what the drawing keeps beside its pages that undo does not walk:
   * the shape library (libformat.ts). It is an edit, so it is refused on a
   * locked copy, marks the drawing unsaved and is announced as 'doc' (the
   * autosave hears it), with nothing for the canvas to repaint. Its own panel
   * offers the way back (a deleted entry's Undo), as Excalidraw's does.
   */
  changeMeta(fn: () => void): boolean {
    if (this.readOnly) return false
    fn()
    this.announce({ pageId: this.page.id, ids: new Set(), order: false, full: false })
    return true
  }

  private push(step: Step): void {
    const last = this.undoStack[this.undoStack.length - 1]
    if (step.t === 'items' && step.key && last?.t === 'items' && last.key === step.key
      && last.pageId === step.pageId && step.at - last.at < COALESCE_MS && !step.orderBefore && !last.orderBefore) {
      // join: keep the earliest "before" and take the newest "after"
      for (const [id, v] of Object.entries(step.before)) if (!(id in last.before)) last.before[id] = v
      Object.assign(last.after, step.after)
      last.at = step.at
      this.bytes += step.bytes
      last.bytes += step.bytes
    } else {
      this.undoStack.push(step)
      this.bytes += step.bytes
    }
    for (const s of this.redoStack) this.bytes -= s.bytes
    this.redoStack = []
    while (this.undoStack.length > MAX_STEPS || (this.bytes > MAX_BYTES && this.undoStack.length > 1)) {
      this.bytes -= this.undoStack.shift()!.bytes
    }
  }

  private announce(change: Change): void {
    this.lastChange = change
    this.doc.modified = new Date().toISOString()
    this.setDirty(true)
    this.emit('doc')
  }

  undo(): boolean { return this.travel(this.undoStack, this.redoStack, 'before') }
  redo(): boolean { return this.travel(this.redoStack, this.undoStack, 'after') }

  private travel(from: Step[], to: Step[], side: 'before' | 'after'): boolean {
    if (this.readOnly) return false
    const step = from.pop()
    if (!step) return false
    to.push(step)
    if (step.t === 'doc') {
      const sk = step[side]
      const live = new Map(this.doc.pages.map((p) => [p.id, p]))
      // a page leaving on this side is kept, so the opposite direction finds it
      for (const [id, p] of live) if (!sk.pages.some((x) => x.id === id)) step.stash.set(id, p)
      this.doc.title = sk.title
      this.doc.router = sk.router
      this.doc.pages = sk.pages.map((meta) => {
        const src = live.get(meta.id) ?? step.stash.get(meta.id)
        return { ...JSON.parse(JSON.stringify(meta)), shapes: src?.shapes ?? [] } as Page
      })
      this.reshadow()
      this.clampPage()
      this.selection.clear()
      this.announce({ pageId: null, ids: new Set(), order: false, full: true })
      this.emit('view')
      return true
    }
    const page = this.doc.pages.find((p) => p.id === step.pageId)
    if (!page) return true // its page is gone (a later step removed it); nothing to do
    const want = step[side]
    const byId = new Map(page.shapes.map((s) => [s.id, s]))
    for (const [id, json] of Object.entries(want)) {
      if (json === null) byId.delete(id)
      else byId.set(id, JSON.parse(json) as Item)
    }
    const order = side === 'before' ? step.orderBefore : step.orderAfter
    const next: Item[] = []
    if (order) {
      for (const id of order) { const it = byId.get(id); if (it) { next.push(it); byId.delete(id) } }
      // anything the recorded order does not name keeps its place at the end
      for (const it of byId.values()) next.push(it)
    } else {
      for (const s of page.shapes) { const it = byId.get(s.id); if (it) next.push(it) }
    }
    page.shapes = next
    this.shadow.delete(page.id)
    this.shadowOf(page)
    const ids = new Set(Object.keys(want))
    if (this.pageId !== page.id) { this.pageId = page.id; this.selection.clear() }
    // select what came back, so the person sees what the step did
    this.selection = new Set([...ids].filter((id) => want[id] !== null))
    this.announce({ pageId: page.id, ids, order: !!order, full: false })
    this.emit('view')
    return true
  }

  // ─────────────────────────────────────────────────────────────── state

  setDirty(v: boolean): void {
    if (v) this.revision++
    if (this.dirty === v) return
    this.dirty = v
    this.emit('dirty')
  }

  /** Swap in another drawing (Replace from JSON, a recovered snapshot). The
   *  undo history belongs to the drawing it was made on, so it is dropped.
   *
   *  THE ONLY WAY a whole drawing replaces another, so the lock is here: one
   *  from a newer build is refused, and nothing changes. Let in, it could be
   *  edited by a build that draws it wrong. Opening it as a file is the way to
   *  look at it. False when refused. */
  replaceDoc(doc: DrawDoc): boolean {
    if (frozenBy(doc)) return false
    this.doc = doc
    this.reshadow()
    this.undoStack = []
    this.redoStack = []
    this.bytes = 0
    this.selection.clear()
    this.clampPage()
    this.announce({ pageId: null, ids: new Set(), order: false, full: true })
    this.emit('view')
    return true
  }

  /** Keep `pageId` on a page that exists. True if it had to move. */
  clampPage(): boolean {
    if (this.doc.pages.some((p) => p.id === this.pageId)) return false
    this.pageId = this.doc.pages[0]?.id ?? FIRST_PAGE
    this.selection.clear()
    return true
  }

  openPage(id: string): void {
    if (id === this.pageId || !this.doc.pages.some((p) => p.id === id)) return
    this.pageId = id
    this.selection.clear()
    this.emit('view')
  }

  select(ids: Iterable<string>): void {
    const next = new Set(ids)
    if (next.size === this.selection.size && [...next].every((id) => this.selection.has(id))) return
    this.selection = next
    this.emit('view')
  }
}
