// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The open drawing: who is told when it changes, and how a change is undone.
//
// EVENTS, and what each one means. The canvas, the chrome and the sync session
// hang off these names, so they are a contract:
//
//   'doc'    THIS person changed the drawing. `lastChange` says what moved.
//            The session diffs and sends on it.
//   'remote' somebody ELSE changed the drawing; the session wrote to `doc`
//            directly. `lastChange` says what moved here too, worked out by
//            the store before any listener runs. Nothing is sent, and nothing
//            is added to this person's undo history.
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
// the page list and the items, so that holds by construction.
//
// UNDO WHILE OTHERS ARE DRAWING. A step puts back the recorded values of the
// items IT touched and nothing else, so ⌘Z never reverts a colleague's edit to
// some other shape. On the same shape it does: the step holds the whole item
// as it was, and restoring it overwrites what somebody changed on that item
// since. That is the documented last-writer-wins compromise, the same one
// bento/slides makes. For it to hold, the "before" side of the next step must
// already include every remote change, which is what `absorbRemote` is for.

import type { DrawDoc, Item, Page } from './model.ts'
import { FIRST_PAGE } from './model.ts'

type Fn = () => void

/** What the last 'doc' event changed, for a listener that repaints only that. */
export interface Change {
  /** the page whose items changed; null for a change to the page list or title */
  pageId: string | null
  /** items added, removed or edited */
  ids: Set<string>
  /** the page's z-order changed (an add and a remove count) */
  order: boolean
  /** everything may have changed: repaint from scratch. After a 'remote'
   *  event it means less and says so: the page list, a page's name or colour,
   *  or the title changed, or items changed on more than one page. `pageId`,
   *  `ids` and `order` are then still exact for the OPEN page, so a canvas in
   *  the middle of somebody's gesture can repaint what moved and keep going. */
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

/** The page list and title, without any page's items. */
interface PageMeta { id: string; name: string; [extra: string]: unknown }
interface Skeleton { title: string; pages: PageMeta[] }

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
  pages: doc.pages.map((p) => { const { shapes: _s, ...rest } = p; return JSON.parse(JSON.stringify(rest)) as PageMeta }),
})

type Obj = Record<string, unknown>
const has = (o: Obj, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)
/** Set an own property whatever the key is called. A plain assignment to a key
 *  named `__proto__` sets the prototype instead, and item keys come from files
 *  and from peers. */
const put = (o: Obj, k: string, v: unknown): void => {
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true })
}

/**
 * The shadow of one item after somebody else changed it WHILE this person has
 * an uncommitted edit to it in flight (a drag edits the model in place).
 *
 * `mine` is the item as of this person's last commit, `before` and `now` are
 * the item just before and just after the remote change, both of which already
 * contain the in-flight edit. The remote change is the difference between the
 * last two, key by key, and it is laid onto `mine`: so the gesture's eventual
 * undo step records this person's own change against a "before" that includes
 * the colleague's, and nothing else.
 */
function rebase(mine: string, before: string, now: string): string {
  const m = JSON.parse(mine) as Obj
  const b = JSON.parse(before) as Obj
  const n = JSON.parse(now) as Obj
  const out: Obj = {}
  for (const k of Object.keys(n)) {
    const remote = !has(b, k) || JSON.stringify(b[k]) !== JSON.stringify(n[k])
    if (remote) put(out, k, n[k])
    else if (has(m, k)) put(out, k, m[k])
    // else: a key the gesture itself added; it is not part of the last commit
  }
  // a key the gesture removed is still part of the last commit; a key the
  // remote change removed is not
  for (const k of Object.keys(m)) if (!has(n, k) && !has(b, k)) put(out, k, m[k])
  return JSON.stringify(out)
}

const sameList = (a: string[], b: string[]): boolean => a.length === b.length && a.every((id, i) => id === b[i])

export class Store {
  doc: DrawDoc
  /** No local edits: a reading copy, a view-only copy, or a newer build's file.
   *  Remote changes still arrive: the session writes to `doc` directly. */
  readOnly = false
  /** Advances on EVERY change to the drawing, local or remote. The save path
   *  compares it to know whether the bytes it wrote are still the drawing. */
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
  /** The title and the page list (no items) as of the last commit, as JSON:
   *  what a remote change is compared with to learn whether they moved. */
  private meta = ''
  /** Counts this person's commits. `beforeRemote` notes it, so a capture that
   *  a later commit has overtaken is never mistaken for the present. */
  private commits = 0
  /** Every page's items just before a remote change, when the session said one
   *  was coming (`beforeRemote`). */
  private pre: { at: number; pages: Map<string, Map<string, string>> } | null = null
  /** A remote change moved this tab's page or pruned its selection; 'view' is
   *  owed once the 'remote' listeners have repainted. */
  private viewMoved = false

  constructor(doc: DrawDoc) {
    this.doc = doc
    this.pageId = doc.pages[0]?.id ?? FIRST_PAGE
    this.reshadow()
  }

  on(event: string, fn: Fn): () => void {
    let set = this.listeners.get(event)
    if (!set) this.listeners.set(event, (set = new Set()))
    set.add(fn)
    return () => set.delete(fn)
  }

  /**
   * 'remote' is the one event the store does work for. The session emits it
   * after writing somebody else's change into `doc`; before any listener hears
   * it the store finds out what changed (`lastChange`) and takes it into the
   * shadow, and after the listeners have repainted it tells them if this tab's
   * page or selection had to move. Done here and not in a listener of its own
   * so the order cannot depend on who subscribed first.
   */
  emit(event: string): void {
    if (event === 'remote') this.absorbRemote()
    for (const fn of [...(this.listeners.get(event) ?? [])]) fn()
    if (event === 'remote' && this.viewMoved) {
      this.viewMoved = false
      this.emit('view')
    }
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
    this.meta = JSON.stringify(skeletonOf(this.doc))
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
    this.meta = b
    this.clampPage()
    this.announce({ pageId: null, ids: new Set(), order: false, full: true })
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

  /**
   * A change to the drawing that is neither an item nor the page list, made as
   * this person and not something ⌘Z should walk through: the sync session
   * uses it to record where an offloaded asset's bytes live (`blobs`).
   * Announced like any other change, so it is saved and sent. Named `commit`
   * because that is the name the session knows a store's change by.
   */
  commit(fn: () => void): void {
    if (this.readOnly) return
    fn()
    this.meta = JSON.stringify(skeletonOf(this.doc))
    this.announce({ pageId: null, ids: new Set(), order: false, full: false })
  }

  private announce(change: Change): void {
    this.commits++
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
      this.travelDoc(step, side)
      return true
    }
    const page = this.doc.pages.find((p) => p.id === step.pageId)
    // its page is gone (a later step removed it, or somebody else did): there
    // is nothing to put the items back onto, and nothing to announce
    if (!page) return true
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

  /**
   * Walk one page-list step. It applies what THE STEP changed and leaves the
   * rest of the page list as it is now: with nobody else drawing that is
   * exactly "put the recorded list back", and with somebody else drawing it
   * means undoing a rename does not delete the page a colleague just added.
   * A page the step expects and somebody else has since removed stays removed.
   */
  private travelDoc(step: DocStep, side: 'before' | 'after'): void {
    const want = step[side]
    const was = step[side === 'before' ? 'after' : 'before']
    const wasMeta = new Map(was.pages.map((m) => [m.id, JSON.stringify(m)]))
    const wantMeta = new Map(want.pages.map((m) => [m.id, m]))
    const live = new Map(this.doc.pages.map((p) => [p.id, p]))
    if (was.title !== want.title) this.doc.title = want.title
    // a page leaving on this side is kept, so the opposite direction finds it
    for (const id of wasMeta.keys()) {
      const p = live.get(id)
      if (p && !wantMeta.has(id)) { step.stash.set(id, p); live.delete(id) }
    }
    const pageFor = (meta: PageMeta): Page | undefined => {
      const cur = live.get(meta.id)
      const known = wasMeta.get(meta.id)
      if (cur) {
        // on both sides of the step: its name and colour move only if the step moved them
        if (known === JSON.stringify(meta)) return cur
        return { ...JSON.parse(JSON.stringify(meta)), shapes: cur.shapes } as Page
      }
      if (known !== undefined) return undefined
      return { ...JSON.parse(JSON.stringify(meta)), shapes: step.stash.get(meta.id)?.shapes ?? [] } as Page
    }
    const common = (sk: Skeleton, other: { has(id: string): boolean }): string[] =>
      sk.pages.filter((m) => other.has(m.id)).map((m) => m.id)
    const reordered = !sameList(common(was, wantMeta), common(want, wasMeta))
    const returning = want.pages.some((m) => !wasMeta.has(m.id))
    const pages: Page[] = []
    if (reordered || returning) {
      for (const meta of want.pages) {
        const p = pageFor(meta)
        if (p) { pages.push(p); live.delete(meta.id) }
      }
      // pages the step never knew (somebody else's) keep their order, after
      for (const p of this.doc.pages) if (live.has(p.id)) pages.push(p)
    } else {
      for (const p of this.doc.pages) {
        if (!live.has(p.id)) continue
        const meta = wantMeta.get(p.id)
        pages.push((meta && pageFor(meta)) || p)
      }
    }
    // the step's own page may be the only one left to it (the others were
    // removed elsewhere): a drawing keeps somewhere to draw, under the fixed id
    if (!pages.length) pages.push({ id: FIRST_PAGE, name: 'Page 1', shapes: [] })
    this.doc.pages = pages
    this.reshadow()
    this.clampPage()
    this.selection.clear()
    this.announce({ pageId: null, ids: new Set(), order: false, full: true })
    this.emit('view')
  }

  // ─────────────────────────────────────────────── somebody else's change
  //
  // The session applies a remote change straight to `doc`, then emits 'remote'.
  // Two things have to be true afterwards. The canvas must know WHICH items to
  // repaint (a colleague nudging one box must not rebuild five thousand). And
  // the shadow must hold the remote change, or this person's next gesture
  // would be recorded as having made it too, and undoing the gesture would
  // revert a colleague's work.

  /**
   * A remote change is about to be written into `doc` (the session calls this
   * through its host's captureView). Notes every page's items as they are NOW,
   * which is not always the shadow: a drag in flight has already moved its
   * shapes in place. Comparing with this, and not with the shadow, is what
   * keeps the drag's own movement out of what the remote change "did".
   *
   * Optional. Without it the shadow stands in, which is right whenever no
   * gesture is in flight.
   */
  beforeRemote(): void {
    const pages = new Map<string, Map<string, string>>()
    for (const p of this.doc.pages) {
      const m = new Map<string, string>()
      for (const it of p.shapes) m.set(it.id, JSON.stringify(it))
      pages.set(p.id, m)
    }
    this.pre = { at: this.commits, pages }
  }

  /** Find what the remote change did, say so in `lastChange`, and take it into
   *  the shadow. Never records an undo step: it was not this person's change. */
  private absorbRemote(): void {
    const pre = this.pre && this.pre.at === this.commits ? this.pre.pages : null
    this.pre = null
    const meta = JSON.stringify(skeletonOf(this.doc))
    let full = meta !== this.meta
    this.meta = meta
    const found: Change[] = []
    const live = new Set<string>()
    for (const page of this.doc.pages) {
      live.add(page.id)
      const shadow = this.shadow.get(page.id)
      if (!shadow) { this.shadowOf(page); full = true; continue } // a page that just arrived
      const was = pre?.get(page.id) ?? shadow
      const ids = new Set<string>()
      const next = new Map<string, string>()
      const here = new Set<string>()
      for (const it of page.shapes) {
        here.add(it.id)
        const now = JSON.stringify(it)
        const before = was.get(it.id)
        const mine = shadow.get(it.id)
        if (before === now) {
          // untouched by the remote change. An item the shadow does not hold
          // is this person's own, added in flight: it stays out until committed
          if (mine !== undefined) next.set(it.id, mine)
          continue
        }
        ids.add(it.id)
        next.set(it.id, before !== undefined && mine !== undefined && mine !== before ? rebase(mine, before, now) : now)
      }
      for (const id of was.keys()) if (!here.has(id)) ids.add(id) // removed
      const order = !sameList([...was.keys()], page.shapes.map((s) => s.id))
      this.shadow.set(page.id, next)
      if (ids.size || order) found.push({ pageId: page.id, ids, order, full: false })
    }
    for (const id of [...this.shadow.keys()]) if (!live.has(id)) { this.shadow.delete(id); full = true }
    if (found.length > 1) full = true
    const open = found.find((c) => c.pageId === this.pageId)
    if (full) this.lastChange = { pageId: this.pageId, ids: open?.ids ?? new Set(), order: open?.order ?? false, full: true }
    else this.lastChange = found[0] ?? { pageId: null, ids: new Set(), order: false, full: false }
  }

  /**
   * After a remote change: keep this tab on a page that exists and its
   * selection on items that still do. True if the SELECTION changed (the
   * session's host passes that on). The 'view' event this owes is emitted
   * after the 'remote' listeners have run, never from here.
   */
  clampView(): boolean {
    const had = this.selection.size
    const moved = this.clampPage()
    let pruned = moved && had > 0
    if (!moved && had) {
      const ids = new Set(this.page.shapes.map((s) => s.id))
      for (const id of [...this.selection]) if (!ids.has(id)) { this.selection.delete(id); pruned = true }
    }
    if (moved || pruned) this.viewMoved = true
    return pruned
  }

  // ─────────────────────────────────────────────────────────────── state

  /** Called by the session after a remote change too, so the revision moves
   *  for every change whoever made it. Clearing never advances it. */
  setDirty(v: boolean): void {
    if (v) this.revision++
    if (this.dirty === v) return
    this.dirty = v
    this.emit('dirty')
  }

  /** Swap in another drawing (Replace from JSON, a recovered snapshot). The
   *  undo history belongs to the drawing it was made on, so it is dropped. */
  replaceDoc(doc: DrawDoc): void {
    this.doc = doc
    this.reshadow()
    this.undoStack = []
    this.redoStack = []
    this.bytes = 0
    this.selection.clear()
    this.clampPage()
    this.announce({ pageId: null, ids: new Set(), order: false, full: true })
    this.emit('view')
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
