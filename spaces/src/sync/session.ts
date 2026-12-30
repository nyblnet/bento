// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento-sync session for bento/spaces — the kernel session, bound to this app.
//
// A FACADE, like crdt.ts beside it. The engine, the transport, the differ, the
// shadow, catch-up, gap recovery, blobs and the fork snapshot exchange all live
// in kernel/src/sync/. What is left here is the five things the kernel cannot
// know: what "empty" means for a space, where the reader is when the document
// changes underneath them, what presence reports, which store events a remote
// change should raise, and what embedded media looks like in an op batch.
//
// The kernel's SyncHost comment says a word processor answers all five
// differently. So does a notes app, and three of the five below are NOT what
// the slides binding does.

export * from '../../../kernel/src/sync/session.ts'

import { SyncSession as KernelSession, type SyncHost } from '../../../kernel/src/sync/session.ts'
import type { Op } from '../../../kernel/src/sync/crdt.ts'
import { elKey, SyncState } from './crdt.ts'
import type { Letter } from '../remotetext.ts'
import { putAway, type Since, wordsOf } from '../lostwords.ts'
import { homePage, type Block, type Page } from '../model.ts'
import type { Store } from '../store.ts'
import { keepFields } from '../fields.ts'
import { presentingSel } from '../presentmark.ts'
import { capture, compare, type Capture } from '../arrival.ts'
import { placesOf } from '../ownplaces.ts'

/** Where this tab was looking, recorded BEFORE a remote change lands. */
interface ViewSnapshot {
  /** the page being read, by identity */
  pageId: string
  /** its ancestors, nearest first — the fallback when the page itself dies */
  ancestors: string[]
  /** selected block ids, by identity */
  sel: string[]
  /** the property schema as it was — see schemaChanged */
  fields: unknown
  /** what the edit may touch, to say afterwards what it did (arrival.ts) */
  cap: Capture | null
}

/**
 * The id of the page `heal()` mints.
 *
 * DERIVED, never generated. The kernel's heal() contract is explicit that the
 * repair is minted as an ordinary local op and nothing deduplicates it: two
 * replicas that heal at the same moment mint two nodes and the CRDT keeps
 * both. In a deck a spare blank slide is visible in the sidebar and deleted in
 * one click, which is why slides tolerates a random id. A spare page in a
 * space is a phantom — it sits in the tree with no content and nothing says
 * where it came from.
 *
 * The contract suggests `docId`. THIS APP MUST NOT USE IT, and the reason is
 * already written down beside `repairId` in model.ts: `template: true` re-mints
 * `docId` on every open, so a docId-derived id gives two readers of one file
 * DIFFERENT ids — the exact failure that derivation exists to prevent.
 *
 * The room is the right seed instead. Every replica that can race to heal is
 * by definition in the same room, the value is identical for all of them by
 * construction, and it does not move when a template is opened. Falling back
 * to docId is safe precisely because a document with no room has no second
 * replica to disagree with.
 */
function healId(store: Store): string {
  const collab = store.doc.collab as { room?: string } | undefined
  return `heal-${collab?.room || store.doc.docId || 'space'}`
}

/** A document nobody can compare is redrawn whole; it must not stop the sync,
 *  and the kernel calls this where a throw would. */
function captured(store: Store, pages: Set<string> | null): Capture | null {
  try { return capture(store.doc, pages && new Set([...pages, store.pageId])) } catch (err) { console.error('[bento-sync] capturing failed', err); return null }
}

/** The edit being applied: the pages it names (null: any), and who sent it. */
interface Touches { pages: Set<string> | null; by: string }

/** The ancestor chain of a page, nearest first, cycle-safe. */
function ancestorsOf(store: Store, id: string): string[] {
  const out: string[] = []
  const seen = new Set<string>([id])
  let cur = store.doc.pages.find((p) => p.id === id)?.parent ?? ''
  while (cur && !seen.has(cur)) {
    seen.add(cur)
    out.push(cur)
    cur = store.doc.pages.find((p) => p.id === cur)?.parent ?? ''
  }
  return out
}

/** What a space knows about itself that the session cannot work out. */
function spacesHost(store: Store, schemaChanged: (before: unknown) => void, touches: Touches): SyncHost {
  return {
    store,
    engine: SyncState,

    heal(): boolean {
      // "Empty" for a space is ZERO PAGES — not an empty page, and NOT a
      // dangling `doc.home`: model.ts homePage() already falls back to
      // pages[0], so a home pointing at a deleted page degrades correctly on
      // its own and needs no repair op.
      if (store.doc.pages.length > 0) return false
      const page: Page = { id: healId(store), title: '', blocks: [] }
      store.doc.pages.push(page)
      store.doc.home = page.id
      return true
    },

    // Spaces navigates by page IDENTITY (`#p/<id>`), so there is no index to
    // clamp — the question is only whether the page you are reading still
    // exists. Captured BEFORE the apply because afterwards the answer is gone.
    captureView(): unknown {
      const snap: ViewSnapshot = {
        pageId: store.pageId,
        ancestors: ancestorsOf(store, store.pageId),
        sel: store.selection.slice(),
        fields: (store.doc as { fields?: unknown }).fields,
        cap: captured(store, touches.pages),
      }
      store.emit('incoming')
      return snap
    },

    clampView(view?: unknown): boolean {
      // FIRST, and before anything reads the index. A remote apply writes
      // straight to `doc` — deliberately, so it never joins this person's undo
      // stack — which leaves `store.index` describing the document as it was.
      // Every `block(id)` and `page` read after that answers from the stale
      // copy: measured, a block that HAD arrived in `doc.pages[0].blocks` was
      // invisible to `store.block(id)` until this call. It is why store.ts
      // makes reindex() public.
      store.reindex()

      const snap = view as ViewSnapshot | undefined
      if (snap?.cap) try { store.noteArrival({ ...compare(snap.cap, store.doc), by: touches.by }, snap.cap) } catch (err) { console.error('[bento-sync] comparing failed', err) }
      // a remote change always REPLACES the schema value, never edits it in
      // place, so identity is the whole test
      if (snap?.fields !== undefined && snap.fields !== (store.doc as { fields?: unknown }).fields) schemaChanged(snap.fields)
      const live = (id: string): boolean => store.index.page.has(id)
      const before = store.selection

      // PARENT-FIRST, and this is the whole reason clampView is not just
      // reindex(). When somebody else deletes the subtree you are reading,
      // reindex()'s fallback sends you to the home page — out of the part of
      // the space you were working in. The nearest surviving ANCESTOR is where
      // a reader expects to surface, and only when the whole chain is gone is
      // home the honest answer.
      if (snap && !live(snap.pageId)) {
        const near = snap.ancestors.find(live) ?? homePage(store.doc)?.id ?? ''
        if (near && near !== store.pageId) {
          store.pageId = near
          store.emit('page')
          store.emit('tree')
        }
      }

      // Blocks someone else deleted must leave the selection, or the next
      // action operates on ids that are not in the document.
      const kept = before.filter((id) => !!store.block(id))
      if (kept.length !== before.length) {
        store.selection = kept
        return true
      }
      return false
    },

    presence() {
      // The PAGE, never the block. A block-level cursor would republish
      // presence at typing speed — store.ts's typing run exists precisely
      // because a notes app may never blur — while a page changes only when
      // somebody navigates, which is the rate presence is worth.
      //
      // A PRESENTER adds one token to `sel` (presentplan.ts says why `sel` and
      // why that shape): the kernel carries `at` and `sel` and nothing else,
      // and following a talk needs the slide number, not a new frame type.
      return { at: store.pageId, sel: [...store.selection, ...presentingSel()] }
    },

    // 'doc' is NOT a repaint signal in this app: editor.ts binds it to
    // status('Edited') + the unsaved dot + the undo buttons, so raising it for
    // a remote op would credit a colleague's typing to this user. The dot is
    // handled separately by the kernel's own setDirty(), which store.ts routes
    // to a 'dirty' event.
    //
    // But EVERY remote change still has to repaint, not just structural ones.
    // changeEvents was empty at first and a remote text edit then landed in the
    // model while the screen kept the old words — measured in two browser tabs:
    // `block.html` was the new sentence and the DOM was still the old one. Only
    // page-level structure (a new page, a delete) was repainting, because those
    // are the changes that happen to be flagged structural.
    //
    // 'remote' is that repaint. It was 'page', which rebuilds the whole page —
    // and with it the element holding the caret of whoever is reading this: the
    // next forty letters they typed went nowhere. editor.ts binds 'remote' to
    // remotepaint.ts, which redraws only what `store.arrival` says changed, and
    // passes it on as 'page' to the panels. 'tree' on top of it is what a
    // structural change needs when the current page is not the one that moved.
    changeEvents: ['remote'],
    structureEvents: ['tree'],
    presenceEvents: ['page', 'selection'],
    stateBeforeSharing: true,

    namesPictures: true,
    words: placesOf(() => store.doc),
    carriesMedia,
  }
}

/** How often a run is sent while it goes on, where sending is cheap. */
const SEND_EVERY_MS = 250

/** What joins a page id and a block id in an op's address. */
const SEP = elKey('', '')
/** The name wroteSince gives a line. */
export const blockKey = elKey
/** what somebody writes in a line, besides its text */
const WORDS = new Set(['html', 'rows', 'value', 'caption', 'alt', 'title', 'desc', 'url', 'comments', 'src'])

/** The pages a batch of ops names. (One op may wait in the engine for another
 *  and land with a later batch: the page in view is always captured, so the
 *  screen is right either way.) */
function pagesOf(ops: Op[]): Set<string> {
  const out = new Set<string>()
  for (const o of ops) {
    const x = o as { sl?: unknown; el?: unknown; id?: unknown }
    for (const v of [x.sl, x.el, x.id]) if (typeof v === 'string') out.add(v.split(SEP)[0])
  }
  return out
}

/**
 * Does a refused op batch carry embedded media?
 *
 * Structural probe only — a refused batch can be megabytes, so nothing here
 * re-serializes it or walks deep. App-shaped: in a SPACE an embedded blob is a
 * block with `type: 'image'` and a data: `src`, or a doc-level `assets.<key>`
 * (model.ts: `assets?: Record<string, string>`, content-addressed).
 *
 * The point is a message somebody can act on: "that image is too big to send"
 * rather than "the update was refused". Large assets travel out-of-band and
 * the relay stays blind (docs/DECISIONS.md, 2026-07-25) — this only names what
 * failed when one slips into a frame.
 */
function carriesMedia(ops: Op[]): boolean {
  const isData = (v: unknown): boolean => typeof v === 'string' && v.startsWith('data:')
  const inBlock = (n: unknown): boolean => {
    const b = n as Block | null
    return !!b && b.type === 'image' && isData(b.src)
  }
  return ops.some((o) => {
    if (o.op === 'set') return isData(o.v) // block src, or a doc-level assets.<k>
    if (o.op === 'ins') {
      const node = o.node as { blocks?: unknown[] }
      return inBlock(o.node) || !!node.blocks?.some(inBlock)
    }
    return false
  })
}

/**
 * The session bound to bento/spaces.
 *
 * Constructed as `new SyncSession(store)`, the same shape slides uses, so the
 * editor never sees the host.
 */
export class SyncSession extends KernelSession {
  constructor(store: Store) {
    const touches: Touches = { pages: null, by: '' }
    super(spacesHost(store, (before) => queueMicrotask(() => this.repairSchema(before)), touches))
    this.space = store
    this.touches = touches
    store.on('typed', () => this.typed())
    // sent by itself: what is typed next is not a part of what came back (kernel/src/ownletters.ts)
    const send = (): void => { this.undoing = true; try { this.flush() } finally { this.undoing = false } }
    let soon: ReturnType<typeof setTimeout> | undefined
    store.on('stepped', () => {
      clearTimeout(soon)
      // in a large space once for ⌘Z held down, and still before anybody types on
      if (this.sent.took > 12) soon = setTimeout(send, 25); else send()
    })
  }
  private readonly space: Store
  private readonly touches: Touches

  // ---- edits that arrive at a bad moment -------------------------------------
  //
  // An input method composing a word owns the text node it composes in, a drag
  // owns the element under the pointer, and a menu opened from the caret counts
  // letters from it. For as long as one of those lasts, what arrives waits here
  // and is applied in the order it came. Nothing is lost by waiting: the version
  // vector has not moved, so a peer asked in between sends it again. But a
  // snapshot of this copy claims everything the relay has delivered, and a saved
  // file is this copy as it is, so both take in what waits first. So does the question
  // which edits have no place here (unplaced), asked before a snapshot is stored.
  private readonly waiting: Array<() => void> = []
  private waitTimer: ReturnType<typeof setTimeout> | null = null
  private waitedSince = 0
  /** The editor's answer to "may the page change now?" */
  mayApply: () => boolean = () => true

  private whenFree(apply: () => void): void {
    if (!this.waiting.length && this.mayApply()) { apply(); return }
    if (!this.waiting.length) this.waitedSince = Date.now()
    this.waiting.push(apply)
    this.waitTimer ??= setTimeout(() => this.retry(), 60)
  }
  private retry(): void {
    this.waitTimer = null
    // a menu left open over lunch must not keep the page out of date for ever
    if (this.mayApply() || Date.now() - this.waitedSince > 30_000) this.takeIn()
    else if (this.waiting.length) this.waitTimer = setTimeout(() => this.retry(), 60)
  }
  /** Apply whatever is waiting, now. */
  takeIn(): void {
    // (a file that was shared says hello, with a snapshot, from the kernel's
    // constructor: before this class has its own fields)
    while (this.waiting?.length) {
      try { this.waiting.shift()!() } catch (err) { console.error('[bento-sync] a waiting edit failed', err) }
    }
  }

  // ---- typing that does not stop ---------------------------------------------
  //
  // A typing run ends when it pauses, and only its end is an edit ('doc'). So
  // somebody who wrote without a pause was seen by nobody until they stopped:
  // 40 letters at once after five seconds. While somebody else is here, a run is
  // sent as it goes. bento/type sends every 90 ms; a send compares the whole
  // document, which in a large space takes long enough to feel, so here it waits
  // for twenty times what the last one took: a twentieth of the time at most.
  private sendTimer: ReturnType<typeof setTimeout> | null = null
  private sent = { at: 0, took: 0 }

  private typed(least = 0): void {
    if (this.sendTimer || !this.peers().length) return
    const gap = Math.max(SEND_EVERY_MS, this.sent.took * 20)
    this.sendTimer = setTimeout(() => {
      this.sendTimer = null
      // a word being composed is not written yet: it goes with the next send
      if (this.mayApply()) this.flush(); else this.typed(SEND_EVERY_MS)
    }, Math.max(least, Math.min(gap, this.sent.at + gap - Date.now())))
  }
  override flush(): void {
    const t = performance.now()
    super.flush()
    // (the kernel's constructor may call this before there is a field to fill)
    if (this.sent) this.sent = { at: Date.now(), took: performance.now() - t }
  }

  override applyRemote(ops: Op[]): void {
    this.whenFree(() => {
      this.touches.pages = pagesOf(ops)
      this.touches.by = ops.find((o) => typeof o?.a === 'string')?.a ?? ''
      const dels = [...ops, ...super.unplaced()].filter((o) => o?.op === 'del')
      this.deletes = dels.length > 0
      this.deleters = [...new Set(dels.map((o) => o.a))].filter((a) => typeof a === 'string' && a !== this.actor)
      try { super.applyRemote(ops) } finally { this.touches.pages = null; this.touches.by = ''; this.deletes = true; this.deleters = []; this.space.arrival = null }
    })
  }
  override applySnapshot(...a: Parameters<KernelSession['applySnapshot']>): void {
    this.whenFree(() => { try { super.applySnapshot(...a) } finally { this.space.arrival = null } })
  }
  override snapshot(): ReturnType<KernelSession['snapshot']> { this.takeIn(); return super.snapshot() }
  override unplaced(): Op[] { this.takeIn(); return super.unplaced() }
  override stampInto(doc: Parameters<KernelSession['stampInto']>[0]): void { this.takeIn(); super.stampInto(doc); putAway(doc, this.away()) }
  /** What was written here while others may not have heard of it (lostwords.ts): the saved file says so. */
  away: () => Since[] = () => []

  /** The letters of a block as the engine keeps them, for a caret that has to
   *  stay beside one of them (remotetext.ts). */
  letters(pageId: string, blockId: string): readonly Letter[] | null {
    return this.state.txt[elKey(pageId, blockId)]?.toks ?? null
  }

  /** The engine's clock now: a letter written later has a later one. */
  clock(): number { return this.state.lamport }
  /** May what is being taken in delete something? A whole copy may. */
  deletes = true
  /** Who deletes something in what is being taken in; none for a whole copy. One batch may bring several people's changes. */
  deleters: string[] = []

  /** The lines these writers wrote in from their clocks on, by blockKey: the
   *  words, place by place, or null where the line as a whole is theirs. */
  wroteSince(list: readonly Since[]): Map<string, string[] | null> {
    const out = new Map<string, string[] | null>()
    const after = (l: number, a: string): boolean => list.some((s) => s.a === a && l > s.c)
    if (!list.some((s) => s.a !== this.actor || s.c < this.state.lamport)) return out
    for (const [k, r] of Object.entries(this.state.births)) if (k.includes(SEP) && after(r[0], r[1])) out.set(k, null)
    for (const [k, r] of Object.entries(this.state.regs)) {
      const cut = k.lastIndexOf(' '), key = k.slice(0, cut)
      if (WORDS.has(k.slice(cut + 1)) && key.includes(SEP) && after(r[0], r[1])) out.set(key, null)
    }
    for (const [k, x] of Object.entries(this.state.txt)) {
      if (!k.includes(SEP) || out.has(k)) continue
      const words = wordsOf(x.toks.filter((l) => !l.d).map((l) => { const [c, a] = l.id.split('.'); return { t: l.t, mine: !!a && after(Number(c), a) } }))
      if (words.length) out.set(k, words)
    }
    return out
  }

  /** Did this copy make this block, after the clock said `since`? */
  madeHere(pageId: string, blockId: string, since: number): boolean {
    const born = this.state.births[elKey(pageId, blockId)]
    return !!born && born[1] === this.actor && born[0] > since
  }

  /** Mint a change of this copy's own that is nobody's edit: no undo step, no "Edited". */
  repair(mutate: () => void): void {
    if (this.space.readOnly) return
    this.flush()
    mutate()
    this.flush()
    this.space.reindex()
  }

  /**
   * Put back the properties a collaborator's schema dropped (fields.ts
   * keepFields says which, and why it converges), as an ordinary local op.
   *
   * AFTER the remote change, never inside it. The host's heal() looks like the
   * place and is not: it flushes against a shadow taken before the remote batch,
   * so everything in that batch would be minted a second time as this copy's own.
   * By the microtask the shadow has moved, and the diff is this repair alone.
   *
   * Not a commit: it is nobody's edit, so it takes no undo step and never says
   * "Edited". A reading copy repairs nothing — it may not write.
   */
  private repairSchema(before: unknown): void {
    const s = this.space
    if (s.readOnly) return
    const fields = keepFields(before, s.doc)
    if (!fields) return
    this.repair(() => { s.doc.fields = fields })
    s.emit('remote')
  }
}
