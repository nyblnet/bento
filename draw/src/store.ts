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
//   'remote' SOMEBODY ELSE changed the drawing: the sync session applied their
//            change straight to `doc` (sync/session.ts). `lastChange` says what
//            moved, exactly as for 'doc'. It is never 'doc', because 'doc' is
//            what the session itself listens to for THIS person's changes, and
//            what the chrome reads as "you edited something".
//
// A REMOTE CHANGE IS NOT AN UNDO STEP, and it must not become part of one. The
// session measures the drawing just before it applies somebody else's change
// (`markRemote`) and again after (`settleRemote`): what moved in between is
// theirs, and it is folded into the shadow below field by field, so the next
// local commit compares against a "before" that already holds it. A gesture
// running at that moment keeps its own in-place edits on the local side.
// Undo then reverts only fields that still hold what the step left there: a
// colleague's recolour of the box you moved survives your undo of the move,
// and a box a colleague deleted is not brought back by undoing your edit to it.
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
// `router` (re-routing is an edit), the page list, the items and the review
// comments, so that holds by construction.

import { rebaseText } from './textmerge.ts'
import type { DrawDoc, Item, Page } from './model.ts'
import { FIRST_PAGE, frozenBy } from './model.ts'
import { settleRemoved } from './comments.ts'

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
  /** a remote change also changed the title or the page list (never set by a
   *  local change, whose page-list changes are `full`) */
  pages?: boolean
  /** an undo or a redo left something where it is, because somebody else has
   *  worked on it since */
  kept?: boolean
  /** a label being typed into (Store.typing): not a step yet, and the panels
   *  need not follow every letter */
  typing?: boolean
  /** a remote change to the page shown itself (its name, its colour), not to
   *  what is on it: its paper is painted again, and nothing under way ends */
  look?: boolean
  /** a remote change deleted the page this tab was on; another is shown now */
  gone?: boolean
  /** a remote change: per item on the current page that it edited (not added
   *  or removed), the keys it changed. A running gesture folds them into what
   *  it would put back. */
  keys?: Map<string, Set<string>>
  /** the review comments changed (and nothing else did) */
  comments?: boolean
}

/** The drawing as it was just before somebody else's change landed: per page,
 *  each item's JSON in page order, and the title and page list. */
export interface RemoteMark {
  pages: Map<string, Map<string, string>>
  meta: string
  /** (integration) the review comments, so a remote change to them repaints their UI */
  comments?: string
  pageId: string
  pageIndex: number
}

/**
 * `want` (a recorded order), with what it does not name kept where it now is.
 * `live` is the page's order now and `has` what will be on it. An item somebody
 * else added since the step was recorded stays after the item it now follows,
 * so an undo never re-stacks a colleague's work to the top. With nobody else
 * involved every live item is named by `want`, and this is `want` filtered.
 */
export function mergeOrder(want: readonly string[], live: readonly string[], has: ReadonlySet<string>): string[] {
  const out = want.filter((id) => has.has(id))
  const placed = new Set(out)
  let prev: string | null = null
  for (const id of live) {
    if (!has.has(id)) continue
    if (!placed.has(id)) {
      out.splice(prev === null ? 0 : out.indexOf(prev) + 1, 0, id)
      placed.add(id)
    }
    prev = id
  }
  for (const id of has) if (!placed.has(id)) out.push(id)
  return out
}

/**
 * What this person moved between two orders of the same ids: the fewest that
 * account for the difference (everything outside a longest common run).
 */
function movedBetween(from: readonly string[], to: readonly string[]): Set<string> {
  const at = new Map(from.map((id, i) => [id, i]))
  const seq = to.filter((id) => at.has(id))
  const ends: number[] = [] // index in seq of the smallest end of a run of each length
  const back = new Array<number>(seq.length).fill(-1)
  seq.forEach((id, i) => {
    const v = at.get(id)!
    let lo = 0
    let hi = ends.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (at.get(seq[ends[mid]])! < v) lo = mid + 1; else hi = mid }
    if (lo) back[i] = ends[lo - 1]
    ends[lo] = i
  })
  const moved = new Set(seq)
  for (let i = ends.length ? ends[ends.length - 1] : -1; i >= 0; i = back[i]) moved.delete(seq[i])
  return moved
}

/**
 * The order an undo or a redo leaves: `want` (that side of the step), when what
 * is there now is still in the order the step left (`prior`). If somebody else
 * has re-ordered since, only what the step moved goes back; theirs stays.
 */
function orderFor(want: readonly string[], prior: readonly string[], live: readonly string[], has: ReadonlySet<string>): string[] {
  const named = new Set(prior)
  const both = new Set(live.filter((id) => named.has(id)))
  const was = prior.filter((id) => both.has(id))
  const now = live.filter((id) => both.has(id))
  if (was.every((id, i) => id === now[i])) return mergeOrder(want, live, has)
  const theirs = movedBetween(was, now)
  const mine = movedBetween(was, want.filter((id) => both.has(id)))
  return mergeOrder(live.filter((id) => !mine.has(id) || theirs.has(id)), want, has)
}

/** The same thing, whatever order its keys are in. */
const canon = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
  : x))
/** A comment as somebody wrote it: where it points moves with the shapes. */
const saidIn = (c: object): string => { const { el: _e, x: _x, y: _y, ...rest } = c as Record<string, unknown>; return canon(rest) }

const jsonEq = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

const textIn = (o: Record<string, unknown>): string => (typeof o.text === 'string' ? o.text : '')
/** An emptied label is no label (model.ts). */
const putText = (o: Record<string, unknown>, v: string): void => { if (v) o.text = v; else delete o.text }

/**
 * Revert, on `cur`, the fields that still hold `from`'s value to `to`'s. A
 * field somebody else changed since keeps their value, except an item's label:
 * there the letters that are this person's go or come back, and the ones
 * somebody else typed or took away stay as they are. In place.
 */
function revertFields(cur: Record<string, unknown>, from: Record<string, unknown>, to: Record<string, unknown>, label = false): void {
  for (const k of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (k === 'id' || jsonEq(from[k], to[k])) continue
    if (!jsonEq(cur[k], from[k])) {
      if (label && k === 'text') putText(cur, rebaseText(textIn(from), textIn(to), textIn(cur)))
      continue
    }
    if (k in to) cur[k] = JSON.parse(JSON.stringify(to[k])) as unknown
    else delete cur[k]
  }
}

interface ItemStep {
  t: 'items'
  pageId: string
  /** id → JSON, or null when the item did not exist on that side */
  before: Record<string, string | null>
  after: Record<string, string | null>
  orderBefore?: string[]
  orderAfter?: string[]
  /** what this step would have taken away, but somebody else already had: the
   *  way back does not return it */
  gone?: Set<string>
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
  /** each page this step brought in, as it was then: one somebody else has
   *  worked on since is not taken away with the step */
  held: Map<string, string>
  gone?: Set<string>
  at: number
  bytes: number
}

/** Review comments (comments.ts): id → JSON, or null when absent. */
interface CommentStep {
  t: 'comments'
  before: Record<string, string | null>
  after: Record<string, string | null>
  gone?: Set<string>
  at: number
  bytes: number
}

type Step = ItemStep | DocStep | CommentStep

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

  /** Every item JSON undo and redo could bring back, handed to `fn` one at a
   *  time: what a save asks before it drops a picture nothing names
   *  (images.ts pruneAssets), so ⌘Z after a save still finds it. */
  eachInHistory(fn: (json: string) => void): void {
    for (const step of [...this.undoStack, ...this.redoStack]) {
      if (step.t === 'items') {
        for (const side of [step.before, step.after]) for (const v of Object.values(side)) if (v) fn(v)
      } else if (step.t === 'doc') for (const p of step.stash.values()) fn(JSON.stringify(p.shapes))
    }
  }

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
    this.settle(page.id, step.before, step.after)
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
    const held = new Map<string, string>()
    for (const p of this.doc.pages) if (!pagesBefore.has(p.id)) { const j = this.workOn(p); held.set(p.id, j); bytes += j.length }
    this.push({ t: 'doc', before, after, stash, held, at: Date.now(), bytes })
    for (const p of this.doc.pages) this.shadowOf(p)
    for (const id of stash.keys()) this.shadow.delete(id)
    this.clampPage()
    this.announce({ pageId: null, ids: new Set(), order: false, full: true })
    return true
  }

  /** Threads about an item this step removed keep the point where it was. */
  private settle(pageId: string, before: Record<string, string | null>, after: Record<string, string | null>): void {
    if (!this.doc.comments) return
    const gone = new Map<string, Item>()
    for (const [id, json] of Object.entries(after)) if (json === null && before[id]) gone.set(id, JSON.parse(before[id]!) as Item)
    settleRemoved(this.doc, pageId, gone, this.doc.pages.find((p) => p.id === pageId))
  }

  /**
   * Change the review comments (comments.ts) as this person: one undo step,
   * as in slides, where a comment is an edit like any other. Only the entries
   * that changed are recorded. Refused on a locked copy.
   */
  changeComments(fn: () => void): boolean {
    if (this.readOnly) return false
    const snap = (): Map<string, string> => new Map(Object.entries(this.doc.comments ?? {}).map(([k, v]) => [k, JSON.stringify(v)]))
    const was = snap()
    fn()
    if (this.doc.comments && !Object.keys(this.doc.comments).length) delete this.doc.comments
    const now = snap()
    const step: CommentStep = { t: 'comments', before: {}, after: {}, at: Date.now(), bytes: 0 }
    for (const id of new Set([...was.keys(), ...now.keys()])) {
      const a = was.get(id) ?? null, b = now.get(id) ?? null
      if (a === b) continue
      step.before[id] = a
      step.after[id] = b
      step.bytes += (a?.length ?? 0) + (b?.length ?? 0)
    }
    if (!step.bytes) return false
    this.push(step)
    this.announce({ pageId: this.pageId, ids: new Set(), order: false, full: false, comments: true })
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

  /** Puts back a gesture under way (canvas.ts), and says whether there was one.
   *  A gesture edits the model before it commits, so undo, redo and a page turn
   *  must take it back first: left alone, the half-done move became part of the
   *  drawing with no step to undo it. */
  dropGesture: (() => boolean) | null = null

  /** With a gesture under way, undo and redo only put that gesture back. */
  undo(): boolean { return this.dropGesture?.() || this.travel(this.undoStack, this.redoStack, 'before') }
  redo(): boolean { return this.dropGesture?.() || this.travel(this.redoStack, this.undoStack, 'after') }

  private travel(from: Step[], to: Step[], side: 'before' | 'after'): boolean {
    if (this.readOnly) return false
    const step = from.pop()
    if (!step) return false
    to.push(step)
    if (step.t === 'comments') {
      const map = (this.doc.comments ??= {})
      const left = step[side === 'before' ? 'after' : 'before']
      let kept = false
      for (const [id, json] of Object.entries(step[side])) {
        const cur = map[id]
        const prior = left[id] ?? null
        if (json === null) {
          if (!this.takeAway(step, id, !!cur)) continue
          // resolved, or answered, by somebody else since: it stays
          const answered = Object.entries(map).some(([k, c]) => c.parent === id && step[side][k] !== null)
          if (answered || prior === null || saidIn(cur) !== saidIn(JSON.parse(prior) as object)) { kept = true; continue }
          delete map[id]
        } else if (cur) {
          if (prior === null) continue
          if (JSON.stringify(cur) === prior) map[id] = JSON.parse(json)
          else revertFields(cur as unknown as Record<string, unknown>, JSON.parse(prior) as Record<string, unknown>, JSON.parse(json) as Record<string, unknown>)
        } else if (prior === null && !step.gone?.has(id)) map[id] = JSON.parse(json)
      }
      if (!Object.keys(map).length) delete this.doc.comments
      this.announce({ pageId: this.pageId, ids: new Set(), order: false, full: false, comments: true, ...(kept ? { kept } : {}) })
      return true
    }
    const other = side === 'before' ? 'after' : 'before'
    if (step.t === 'doc') {
      const kept = this.travelDoc(step, step[side], step[other])
      this.reshadow()
      this.clampPage()
      this.selection.clear()
      this.announce({ pageId: null, ids: new Set(), order: false, full: true, ...(kept ? { kept } : {}) })
      this.emit('view')
      return true
    }
    const page = this.doc.pages.find((p) => p.id === step.pageId)
    if (!page) return true // its page is gone (a later step removed it); nothing to do
    const want = step[side]
    const was = step[other]
    const byId = new Map(page.shapes.map((s) => [s.id, s]))
    const live = page.shapes.map((s) => s.id)
    const kept = new Set<string>()
    for (const [id, json] of Object.entries(want)) {
      const it = byId.get(id)
      const prior = was[id] ?? null
      if (json === null) {
        // The step made it (or a redo deletes it again): take it away, unless
        // somebody else has worked on it since. Their work would go with it.
        if (!this.takeAway(step, id, !!it)) continue
        if (prior !== null && canon(it) !== canon(JSON.parse(prior))) kept.add(id)
        else byId.delete(id)
        continue
      }
      if (!it) {
        // the step removed it, so the walk brings it back; but an item the step
        // only EDITED that is gone now was deleted by somebody else since, and
        // a delete wins over undoing an edit
        if (prior === null && !step.gone?.has(id)) byId.set(id, JSON.parse(json) as Item)
        continue
      }
      if (prior === null) continue // it stayed, or is back already: as it is now
      // As the step left it: put back exactly (byte for byte, key order and
      // all). Changed since by somebody else: only the fields still as the step
      // left them.
      if (JSON.stringify(it) === prior) byId.set(id, JSON.parse(json) as Item)
      else revertFields(it as Record<string, unknown>, JSON.parse(prior) as Record<string, unknown>, JSON.parse(json) as Record<string, unknown>, true)
    }
    const order = side === 'before' ? step.orderBefore : step.orderAfter
    const prior = side === 'before' ? step.orderAfter : step.orderBefore
    const has = new Set(byId.keys())
    const next: Item[] = (order && prior ? orderFor(order, prior, live, has) : mergeOrder(live, live, has)).map((id) => byId.get(id)!)
    page.shapes = next
    this.settle(page.id, was, Object.fromEntries(Object.entries(want).filter(([id]) => !kept.has(id))))
    this.shadow.delete(page.id)
    this.shadowOf(page)
    const touched = new Set(Object.keys(want))
    if (this.pageId !== page.id) { this.pageId = page.id; this.selection.clear() }
    // select what came back, so the person sees what the step did
    this.selection = new Set([...touched].filter((id) => (want[id] !== null || kept.has(id)) && byId.has(id)))
    this.announce({ pageId: page.id, ids: touched, order: !!order, full: false, ...(kept.size ? { kept: true } : {}) })
    this.emit('view')
    return true
  }

  /** Walk the title and the page list to `sk`, from `prior` (the other side of
   *  the step). Nobody else involved, it is exactly `sk`; otherwise what somebody
   *  else changed since stays theirs (a page they added, renamed or deleted,
   *  and a page of this step's that they have worked on). True when such a
   *  page stayed. */
  private travelDoc(step: DocStep, sk: Skeleton, prior: Skeleton): boolean {
    const live = new Map(this.doc.pages.map((p) => [p.id, p]))
    // a page leaving on this side is kept, so the opposite direction finds it
    const kept = new Set<string>()
    for (const { id } of prior.pages) {
      if (sk.pages.some((x) => x.id === id)) continue
      const p = live.get(id)
      if (!this.takeAway(step, id, !!p)) continue
      const held = step.held.get(id)
      if (held !== undefined && this.workOn(p!) !== held) kept.add(id)
      else step.stash.set(id, p!)
    }
    /** a page the step took away, back with what it held */
    const back = (meta: PageMeta): Page => {
      const p = { ...JSON.parse(JSON.stringify(meta)), shapes: step.stash.get(meta.id)?.shapes ?? [] } as Page
      step.held.set(meta.id, this.workOn(p))
      return p
    }
    if (!kept.size && !sk.pages.some((m) => !live.has(m.id) && step.gone?.has(m.id)) && JSON.stringify(skeletonOf(this.doc)) === JSON.stringify(prior)) {
      this.doc.title = sk.title
      this.doc.router = sk.router
      this.doc.pages = sk.pages.map((meta) => {
        const src = live.get(meta.id)
        return src ? { ...JSON.parse(JSON.stringify(meta)), shapes: src.shapes } as Page : back(meta)
      })
      return false
    }
    if (this.doc.title === prior.title) this.doc.title = sk.title
    if (this.doc.router === prior.router) this.doc.router = sk.router
    const priorMeta = new Map(prior.pages.map((m) => [m.id, m]))
    const keep = new Map<string, Page>()
    for (const meta of sk.pages) {
      const p = live.get(meta.id)
      const before = priorMeta.get(meta.id)
      if (!before) {
        // the step removed this page: it comes back with what it held, unless
        // it is there already, or somebody else had deleted it first
        if (p) keep.set(meta.id, p)
        else if (!step.gone?.has(meta.id)) keep.set(meta.id, back(meta))
        continue
      }
      if (!p) continue // somebody else deleted it since
      revertFields(p, before, meta)
      keep.set(meta.id, p)
    }
    // pages somebody else added since stay
    for (const [id, p] of live) if (kept.has(id) || !priorMeta.has(id) && !sk.pages.some((m) => m.id === id)) keep.set(id, p)
    this.doc.pages = orderFor(sk.pages.map((m) => m.id), prior.pages.map((m) => m.id), [...live.keys()], new Set(keep.keys())).map((id) => keep.get(id)!)
    return kept.size > 0
  }

  /** All that is on a page, and said about it. */
  private workOn(p: Page): string {
    return canon([p, Object.entries(this.doc.comments ?? {})
      .filter(([, c]) => (c.parent ? this.doc.comments![c.parent]?.page : c.page) === p.id)
      .map(([id, c]) => [id, saidIn(c)]).sort()])
  }

  /** Is `id` still there for a step to take away? What somebody else had already
   *  deleted is remembered, so that the way back does not return it. */
  private takeAway(step: Step, id: string, there: boolean): boolean {
    if (there) step.gone?.delete(id)
    else (step.gone ??= new Set()).add(id)
    return there
  }

  /**
   * This person is typing into item `id`: its label is already changed in
   * place, so that it is sent letter by letter. Announced as 'doc' (the session
   * sends it, the autosave hears it), with no step: that is the `change` that
   * ends the typing, as for any gesture that edits in place.
   */
  typing(id: string, order = false): void {
    if (this.readOnly) return
    this.announce({ pageId: this.pageId, ids: new Set([id]), order, full: false, typing: true })
  }

  // ───────────────────────────────────────────────────────────── remote

  /**
   * Measure the drawing just before somebody else's change lands. The sync
   * session calls this (its host's captureView) and hands the result back to
   * `settleRemote` once the change is in.
   */
  markRemote(): RemoteMark {
    this.emit('marking')
    const pages = new Map<string, Map<string, string>>()
    for (const p of this.doc.pages) {
      const m = new Map<string, string>()
      for (const it of p.shapes) m.set(it.id, JSON.stringify(it))
      pages.set(p.id, m)
    }
    return { pages, meta: JSON.stringify(skeletonOf(this.doc)), comments: JSON.stringify(this.doc.comments ?? null), pageId: this.pageId, pageIndex: this.doc.pages.findIndex((p) => p.id === this.pageId) }
  }

  /**
   * Somebody else's change is in `doc`. Fold it into the shadow (so it is never
   * recorded as this person's), keep this tab on a page that exists and its
   * selection on items that do, and say what moved in `lastChange`. Raises no
   * event for the change itself: the session raises 'remote' after this. A
   * page or selection that had to move raises 'view'. True when the selection
   * changed. Works on a locked copy too: a live reader receives.
   */
  settleRemote(mark?: RemoteMark): boolean {
    if (!mark) {
      // nothing to measure against: start the shadow again from the model
      this.reshadow()
      this.lastChange = { pageId: null, ids: new Set(), order: false, full: true, pages: true }
      return this.clampRemote(-1)
    }
    const livePages = new Set(this.doc.pages.map((p) => p.id))
    for (const id of [...this.shadow.keys()]) if (!livePages.has(id)) this.shadow.delete(id)
    let ids = new Set<string>()
    let order = false
    let full = false
    let look = false
    const edited = new Map<string, Set<string>>()
    for (const page of this.doc.pages) {
      const was = mark.pages.get(page.id)
      const old = this.shadow.get(page.id)
      if (!was || !old) {
        // a page that arrived, or came back: nothing local is pending on it
        this.shadow.delete(page.id)
        this.shadowOf(page)
        if (page.id === this.pageId) full = true
        continue
      }
      const now = new Map<string, string>()
      for (const it of page.shapes) now.set(it.id, JSON.stringify(it))
      const touched = new Set<string>()
      for (const [id, j] of now) if (was.get(id) !== j) touched.add(id)
      for (const id of was.keys()) if (!now.has(id)) touched.add(id)
      // the newest step may not swallow the next nudge across their change:
      // joined, its "before" would predate it, and undo would take it back
      const top = this.undoStack[this.undoStack.length - 1]
      if (top?.t === 'items' && top.key && top.pageId === page.id && [...touched].some((id) => id in top.after)) top.key = undefined
      const wasOrder = [...was.keys()]
      const nowOrder = [...now.keys()]
      const moved = wasOrder.length !== nowOrder.length || wasOrder.some((id, i) => id !== nowOrder[i])
      if (!touched.size && !moved) continue
      if (page.id === this.pageId) {
        ids = touched
        order = moved
        for (const id of touched) {
          const m = was.get(id)
          const n = now.get(id)
          if (m === undefined || n === undefined) continue
          const a = JSON.parse(m) as Record<string, unknown>
          const b = JSON.parse(n) as Record<string, unknown>
          edited.set(id, new Set([...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !jsonEq(a[k], b[k]))))
        }
      }
      const next = new Map<string, string>()
      for (const [id, j] of now) {
        const o = old.get(id)
        if (!touched.has(id)) { if (o !== undefined) next.set(id, o); continue }
        // arrived from somebody else (it was not here a moment ago, committed or not)
        if (o === undefined) { if (!was.has(id)) next.set(id, j); continue }
        // nothing of ours pending on it: the shadow is simply what is there now
        if (o === was.get(id)) { next.set(id, j); continue }
        // ours pending (a gesture is running on it): theirs folded in, field by field
        const s = JSON.parse(o) as Record<string, unknown>
        const m = JSON.parse(was.get(id)!) as Record<string, unknown>
        const n = JSON.parse(j) as Record<string, unknown>
        for (const k of new Set([...Object.keys(m), ...Object.keys(n)])) {
          if (jsonEq(m[k], n[k])) continue
          // a label this person is typing in: their letters, not this person's too
          if (k === 'text') { putText(s, rebaseText(textIn(m), textIn(n), textIn(s))); continue }
          if (k in n) s[k] = n[k]
          else delete s[k]
        }
        next.set(id, JSON.stringify(s))
      }
      // an item this person removed in place and has not committed yet stays
      // on the "before" side, where it was, so the commit records the removal
      let prev: string | null = null
      const keys = [...next.keys()]
      for (const [id, o] of old) {
        if (!was.has(id) && !now.has(id) && !next.has(id)) {
          const at = prev === null ? 0 : keys.indexOf(prev) + 1
          keys.splice(at, 0, id)
          next.set(id, o)
        }
        if (next.has(id)) prev = id
      }
      this.shadow.set(page.id, new Map(keys.map((id) => [id, next.get(id)!])))
    }
    const pages = JSON.stringify(skeletonOf(this.doc)) !== mark.meta
    if (pages) {
      // the page shown changed its own settings (its colour, its name)
      const meta = (sk: Skeleton): string => JSON.stringify(sk.pages.find((p) => p.id === this.pageId) ?? null)
      if (meta(JSON.parse(mark.meta) as Skeleton) !== meta(skeletonOf(this.doc))) look = true
    }
    const comments = mark.comments !== undefined && JSON.stringify(this.doc.comments ?? null) !== mark.comments
    this.lastChange = { pageId: this.pageId, ids, order, full, pages, keys: edited, ...(look ? { look } : {}), ...(comments ? { comments } : {}) }
    return this.clampRemote(mark.pageIndex)
  }

  /** After a remote change: a page that is gone gives way to the one now in its
   *  place, and the selection loses what no longer exists. */
  private clampRemote(index: number): boolean {
    if (!this.doc.pages.some((p) => p.id === this.pageId)) {
      const pages = this.doc.pages
      this.pageId = pages[Math.max(0, Math.min(index, pages.length - 1))]?.id ?? FIRST_PAGE
      this.selection.clear()
      this.lastChange = { ...this.lastChange, pageId: this.pageId, full: true, gone: true }
      this.emit('view')
      return true
    }
    const on = new Set(this.page.shapes.map((s) => s.id))
    const kept = [...this.selection].filter((id) => on.has(id))
    if (kept.length === this.selection.size) return false
    this.selection = new Set(kept)
    this.emit('view')
    return true
  }

  /**
   * A change to the document that is not a drawing edit and never an undo
   * step: the kernel session records a blob it offloaded (`blobs.<key>`), and
   * sharing writes its capability. Doc-level keys only; items go through
   * `change`. Announced as 'doc', so the session sends it.
   */
  commit(fn: () => void): void {
    if (this.readOnly) return
    fn()
    this.announce({ pageId: this.pageId, ids: new Set(), order: false, full: false })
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
    this.dropGesture?.()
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
