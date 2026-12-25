// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// TWO PAGES SIDE BY SIDE — Obsidian's split panes and Notion's "open in side
// peek", the browser half. The rules (what opens where, what is stored, which
// ids get renamed) are splitstate.ts, in node.
//
// ONE EDITOR, TWO SURFACES. Every editing path in editor.ts — the keymap, the
// / menu, ⌘K, find, the properties panel, comments, the format bar, undo's
// page-scoped checkpoints — works on "the page in view" (`store.pageId`) inside
// "the page surface" (`editor.main`). A second editor would be a second copy of
// six thousand lines of state to keep in step. So there is no second editor:
// the pane with the FOCUS is the one the editor drives, and focus moves BEFORE
// anything inside a pane hears an event (capture phase, on the app root). The
// other pane is painted from the store whenever the store changes, so the same
// page open in both stays in step without either pane knowing about the other.
//
// What "the focused pane drives" therefore costs nothing per feature: the
// properties panel, find, ⌘K's link target, the page list's highlight and the
// presence other people see all read `store.pageId`, and that IS the focused
// pane. Moving the focus re-points both (`SplitHost.drive`) and announces
// 'selection', which the properties panel and the presence channel already
// listen to — never 'page', which would repaint the pane under the click that
// is moving the focus.
//
// THE LAYOUT IS THE READER'S (splitstate.ts): per docId, in reader storage, page
// ids only; a sealed space keeps it in memory and deletes what an unsealed
// session stored, as navui keeps favorites.

import type { Store } from './store'
import type { Page } from './model'
import { t } from './i18n'
import { ICONS, type IconName } from './icons'
import { lsDel, lsJson, lsSetJson } from '../../kernel/src/storage.ts'
import { isBodySealed } from '../../kernel/src/save.ts'
import {
  type PaneIndex, type SplitState, DEFAULT_RATIO, SIDE_SUFFIX,
  clampRatio, closePane, isPeek, isSideClick, navigate, openBeside, parseSplit, ratioAt,
  restoreSplit, retarget, serializeSplit, splitKey, splitKeyOf, stepRatio, withFocus,
} from './splitstate.ts'

const MAC = typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac')

/** The mark on the history entry a peek pushed (openBeside). */
const PEEK_ENTRY = 'bentoSpPeek'
const isPeekEntry = (v: unknown): boolean => !!v && typeof v === 'object' && (v as Record<string, unknown>)[PEEK_ENTRY] === true

/** What the editor lends the split — the one editor both panes share. */
export interface SplitHost {
  readonly store: Store
  readonly root: HTMLElement
  /** The `.sp-main` the editor drives now. */
  surface(): HTMLElement
  /** Drive `main`, showing `pageId`, WITHOUT painting it (its DOM is current). */
  drive(main: HTMLElement, pageId: string): void
  /** Paint the driven surface (`store.page` into `surface()`). */
  paint(): void
  /** Paint `pageId` into `main` without driving it: the pane without the focus. */
  paintAside(main: HTMLElement, pageId: string): void
  /** A second page surface was made: listen on it as on the window's own. */
  attach(main: HTMLElement): void
  /** Go to what a `#p/<page>/<block>` link names, in the driven surface. */
  follow(pageId: string, href: string): void
  paintTree(): void
  /** Put the page list away if it is a phone's drawer over the page. */
  closeDrawer(): void
  /** A modal or one of the editor's popovers owns the keyboard. */
  busy(): boolean
  pageLabel(page: Page): string
  /** a page's icon as markup — escaped by the editor (pageIcon) */
  pageIcon(icon: string | undefined): string
}

interface Pane {
  box: HTMLElement
  head: HTMLElement
  ico: HTMLElement
  title: HTMLElement
  main: HTMLElement
  /** the last thing that had the keyboard in this pane, to give it back */
  last: HTMLElement | null
}

/** The page a `#p/<id>` (or `#p/<id>/<block>`) link means, as the address bar resolves it. */
export function pageFromHref(href: string, exists: (id: string) => boolean): string | null {
  const m = href.match(/^#p\/(.+)$/)
  if (!m) return null
  const whole = m[1]
  if (exists(whole)) return whole
  const cut = whole.lastIndexOf('/')
  if (cut > 0 && exists(whole.slice(0, cut))) return whole.slice(0, cut)
  return null
}

/**
 * Give every id inside `root` the side pane's suffix, and point every reference
 * inside it at the renamed id (splitstate.ts `retarget` says why).
 */
export function uniquifyIds(root: HTMLElement): number {
  const renamed = new Map<string, string>()
  let fresh = 0
  for (const n of root.querySelectorAll<HTMLElement>('[id]')) {
    const id = n.id
    if (!id) continue
    if (id.endsWith(SIDE_SUFFIX)) { renamed.set(id.slice(0, -SIDE_SUFFIX.length), id); continue }
    const to = id + SIDE_SUFFIX
    n.id = to
    renamed.set(id, to)
    fresh++
  }
  if (!fresh) return 0
  for (const n of root.querySelectorAll('*')) {
    for (const a of [...n.attributes]) {
      const v = retarget(a.name, a.value, renamed)
      if (v !== null) n.setAttribute(a.name, v)
    }
  }
  return fresh
}

function button(icon: IconName, label: string, cls: string, run: () => void): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'sp-btn ' + cls
  b.innerHTML = ICONS[icon]
  b.title = label
  b.setAttribute('aria-label', label)
  b.addEventListener('click', (e) => { e.stopPropagation(); run() })
  return b
}

export class SplitView {
  private state: SplitState | null = null
  private wrap: HTMLElement | null = null
  private panes: [Pane, Pane] | null = null
  private rz: HTMLElement | null = null
  private peek = false
  private width = 0
  private ro: ResizeObserver | null = null
  private ids: MutationObserver | null = null
  private asideTimer: ReturnType<typeof setTimeout> | undefined
  private typingTimer: ReturnType<typeof setTimeout> | undefined
  /** the page a block drag started on — a block never lands on another page */
  private dragFrom: string | null = null
  /** a sealed space's layout, held here and never stored */
  private purged = false
  /**
   * The history entry a peek pushed (openBeside), so the system Back — a
   * phone's back gesture — closes the peek rather than walking the page under
   * it back through history while the peek stays put.
   */
  private peekEntry = false

  constructor(private h: SplitHost) {
    const s = h.store
    // PUT BACK THIS READER'S SPLIT before anything listens, so the boot paints
    // are the editor's own and nothing below mistakes them for navigation.
    const saved = this.load()
    const addressed = pageFromHref(location.hash, (id) => s.index.page.has(id))
    const back = restoreSplit(saved, addressed, (id) => s.index.page.has(id))
    if (back) {
      if (s.pageId !== back.pages[back.focus]) s.goToPage(back.pages[back.focus], { push: false })
      this.state = back
      this.establish()
    }

    s.on('page', () => this.onPage())
    s.on('doc', () => this.onDoc())

    const root = h.root
    // FOCUS FOLLOWS THE HAND, before the pane's own handlers hear the event:
    // capture on the root runs ahead of every listener inside it.
    for (const ev of ['mousedown', 'focusin', 'touchstart'] as const) {
      root.addEventListener(ev, (e) => {
        const i = this.paneOf(e.target)
        if (i === null) return
        const p = this.panes![i]
        if (ev === 'focusin' && e.target instanceof HTMLElement && p.main.contains(e.target)) p.last = e.target
        if (i !== this.state!.focus) this.focusTo(i)
      }, { capture: true, passive: ev === 'touchstart' })
    }

    // ⌘-CLICK OR MIDDLE-CLICK A PAGE opens it beside this one: a link in the
    // prose, a page-list row, a breadcrumb, a backlink, a card. They are all
    // `<a href="#p/…">`, so one listener on the root is every one of them, and
    // ⌘↵ on a focused link arrives here too (the browser's click carries ⌘).
    root.addEventListener('click', (e) => this.sideClick(e), true)
    root.addEventListener('auxclick', (e) => this.sideClick(e), true)
    // the middle button's own defaults — autoscroll, and on Linux pasting the
    // selection into the page under the pointer — never on a page link
    root.addEventListener('mousedown', (e) => {
      if (e.button === 1 && this.linkTarget(e.target)) e.preventDefault()
    }, true)

    // DRAGGING BETWEEN PANES. The pane the drag is over becomes the focused one
    // so the editor's drop handlers act on the page they are drawn on — the
    // same page in both panes reorders across them. A BLOCK never moves onto a
    // different page this way: the drop is refused (no drop line, no drop).
    root.addEventListener('dragstart', (e) => {
      const i = this.paneOf(e.target)
      this.dragFrom = i === null ? null : this.state!.pages[i]
    }, true)
    root.addEventListener('dragend', () => { this.dragFrom = null }, true)
    const refuse = (e: DragEvent): void => {
      const i = this.paneOf(e.target)
      if (i === null) return
      if (this.dragFrom && e.dataTransfer?.types.includes('text/bento-block') && this.state!.pages[i] !== this.dragFrom) {
        e.stopPropagation()
        return
      }
      if (i !== this.state!.focus) this.focusTo(i)
    }
    root.addEventListener('dragenter', refuse, true)
    root.addEventListener('dragover', refuse, true)
    root.addEventListener('drop', refuse, true)

    // THE SAME PAGE IN BOTH PANES, while somebody types. A typing run mutates
    // the store without an event per keystroke (store.runEdit), so the other
    // pane is repainted from the store a moment after the keys stop arriving.
    // The pane's own header follows a title being typed the same way: the run
    // has written it by then (this listener is capture, ahead of the editor's).
    root.addEventListener('input', (e) => {
      const st = this.state
      if (!st || this.paneOf(e.target) !== st.focus) return
      const other = st.focus === 0 ? 1 : 0
      const same = st.pages[other] === st.pages[st.focus]
      const title = e.target instanceof Element && !!e.target.closest('[data-page-title]')
      if (!same && !title) return
      clearTimeout(this.typingTimer)
      this.typingTimer = setTimeout(() => {
        if (!this.state) return
        this.paintHead(this.state.focus)
        if (same) this.paintOther()
      }, 120)
    }, true)

    // Reading view flips a class on the root and repaints the focused pane;
    // the other pane has to follow it out of (or into) editing.
    let reading = root.classList.contains('sp-reading')
    new MutationObserver(() => {
      const now = root.classList.contains('sp-reading')
      if (now !== reading) { reading = now; this.paintOther() }
    }).observe(root, { attributes: true, attributeFilter: ['class'] })

    // WINDOW, capture: ahead of the editor's own keymap (document, capture).
    window.addEventListener('keydown', (e) => this.onKey(e), true)

    // THE SYSTEM BACK LEAVES A PEEK. Capture, on the window: at the target a
    // capture listener runs before the editor's own popstate (which would
    // navigate the peek's page back through history and leave the peek up).
    window.addEventListener('popstate', (e) => {
      if (!this.peekEntry || !this.state || !this.peek) return
      if (isPeekEntry(history.state)) return
      e.stopImmediatePropagation()
      this.close(1)
    }, true)
  }

  // ---- commands ----------------------------------------------------------

  /** Open `pageId` beside the page in focus (splitstate.ts `openBeside`). */
  openBeside(pageId: string, href = ''): void {
    const s = this.h.store
    if (!s.index.page.has(pageId)) return
    s.endRun()
    const was = this.state
    if (!was) {
      this.mount()
      if (!this.panes) return
    }
    this.state = openBeside(was, s.pageId, pageId, !!was && this.peek)
    const i = this.state.focus
    const p = this.panes![i]
    this.h.drive(p.main, this.state.pages[i])
    this.h.paint()
    p.main.scrollTop = 0
    this.afterFocus()
    this.layout()
    this.h.closeDrawer()
    if (href.startsWith(`#p/${pageId}/`)) this.h.follow(pageId, href)
    // A NEW PEEK IS A STEP IN HISTORY, as it is on a phone: the entry under it
    // keeps the first page's address, and Back (the system's or the peek's
    // own) returns to it.
    if (!was && this.peek) {
      try {
        // never a peek's mark: closing a peek without Back leaves it on this
        // entry, and an entry under a peek that carries one never closes it. Any
        // other mark stays (palette.ts: the entry the file opened on)
        history.replaceState(isPeekEntry(history.state) ? null : history.state, '', `#p/${this.state.pages[0]}`)
        history.pushState({ [PEEK_ENTRY]: true }, '', `#p/${this.state.pages[1]}`)
        this.peekEntry = true
      } catch { /* opaque origin edge: Back in the header still closes it */ }
    }
  }

  /** Whether a click (or a ⌘↵ turned into one) means "open this to the side". */
  wantsSide(e: MouseEvent): boolean {
    return isSideClick(e, MAC)
  }

  /** ⌘\: split this page, or leave the split with the page in focus. */
  toggle(): void {
    const st = this.state
    if (st) this.close(st.focus === 0 ? 1 : 0)
    else this.openBeside(this.h.store.pageId)
  }

  /** Close pane `which`; the other becomes the window's one page. */
  close(which: PaneIndex): void {
    const st = this.state
    const panes = this.panes
    if (!st || !panes || !this.wrap) return
    // gone BEFORE endRun: its 'doc' reaches onDoc, which must not see a split
    // that is half closed (and close it again)
    this.state = null
    this.peekEntry = false
    this.h.store.endRun()
    const keep: PaneIndex = which === 0 ? 1 : 0
    const kept = closePane(st, which)
    const page = this.h.store.index.page.has(kept) ? kept : this.h.store.pageId
    const main = panes[0].main
    const top = panes[keep].main.scrollTop
    const hadFocus = panes[keep].main.contains(document.activeElement) ? panes[keep].last : null
    this.unmount()
    this.state = null
    this.h.drive(main, page)
    // The window's own `<main>` stays the window's one page, so a kept SECOND
    // pane is painted into it rather than promoted — one main landmark, and
    // the editor's surface is the element it built.
    if (keep === 1) { this.h.paint(); main.scrollTop = top }
    else if (hadFocus?.isConnected) hadFocus.focus({ preventScroll: true })
    this.afterFocus()
  }

  /** Move the focus to pane `i` — the page the editor drives from now on. */
  focusTo(i: PaneIndex, takeKeyboard = false): void {
    const st = this.state
    const panes = this.panes
    if (!st || !panes) return
    if (st.focus !== i) {
      this.h.store.endRun()
      this.state = withFocus(st, i)
      this.h.drive(panes[i].main, st.pages[i])
      this.afterFocus()
    }
    if (takeKeyboard) {
      const p = panes[i]
      const to = p.last?.isConnected && p.main.contains(p.last)
        ? p.last
        : p.main.querySelector<HTMLElement>('[data-page-title], [data-edit]')
      if (to) to.focus({ preventScroll: !!p.last })
      else { p.main.tabIndex = -1; p.main.focus({ preventScroll: true }) }
    }
  }

  /** The editor rebuilt its chrome (a language change): put the split back into it. */
  rebuilt(): void {
    if (!this.state) return
    this.wrap = null
    this.panes = null
    this.rz = null
    // the new wrap has no peek class yet: let layout() decide afresh
    this.peek = false
    this.establish()
  }

  // ---- store events --------------------------------------------------------

  private onPage(): void {
    const st = this.state
    const panes = this.panes
    if (!st || !panes) return
    const s = this.h.store
    const pid = s.pageId
    const other: PaneIndex = st.focus === 0 ? 1 : 0
    // UNDO LANDS WHERE THE EDIT WAS. The store moves the view to the page the
    // undone step was on; with that page open in the other pane, that pane is
    // where to look — and the editor has just painted it over the focused one,
    // which goes back to its own page.
    // (Not when the undone step MADE the focused page: it has nothing to go
    // back to, so the focused pane follows the undo as one page would.)
    if (s.restoring && pid !== st.pages[st.focus] && pid === st.pages[other] && s.index.page.has(st.pages[st.focus])) {
      // the pane it belongs to is under a peek: leave the peek for it — the
      // focused (peek) pane was painted with that page, the first pane was not
      if (this.peek) {
        this.close(1)
        this.h.paint()
        return
      }
      const was = st.focus
      this.state = withFocus(st, other)
      this.h.paintAside(panes[was].main, st.pages[was])
      this.h.drive(panes[other].main, pid)
      this.h.paint()
      this.afterFocus()
      return
    }
    if (pid !== st.pages[st.focus]) {
      this.state = navigate(st, pid)
      this.paintHead(st.focus)
      this.save()
    }
    if (this.dropGone()) return
    this.paintOtherSoon()
  }

  private onDoc(): void {
    const s = this.h.store
    if (isBodySealed() && !this.purged) { this.purged = true; lsDel(splitKey(s.doc.docId)) }
    const st = this.state
    if (!st) return
    // the store is the authority on the focused page: a commit that deleted
    // it has already moved the view home (store.reindex). Not while undo is
    // announcing a restore — its 'page' says which pane it belongs to (onPage).
    if (!s.restoring && st.pages[st.focus] !== s.pageId) { this.state = navigate(st, s.pageId); this.save() }
    if (this.dropGone()) return
    this.paintHead(st.focus)
    this.paintOtherSoon()
  }

  /** the other pane's page, while it is not in the Trash */
  private asideLive: string | null = null

  /** A page in the other pane that is deleted — to the Trash, or for good —
   *  closes that pane. One opened out of the Trash to be read stays. */
  private dropGone(): boolean {
    const st = this.state!
    const other: PaneIndex = st.focus === 0 ? 1 : 0
    const ix = this.h.store.index
    const id = st.pages[other]
    const binned = ix.trashed.has(id)
    if (ix.page.has(id) && !(binned && this.asideLive === id)) { this.asideLive = binned ? null : id; return false }
    this.close(other)
    return true
  }

  private paintOtherSoon(): void {
    clearTimeout(this.asideTimer)
    // a timeout, not a frame: a frame never comes in a hidden tab, and a pane
    // that stays stale until the tab is looked at is a pane that lied
    // (a collaborator types a letter at a time: once they pause is soon enough)
    this.asideTimer = setTimeout(() => this.paintOther(), this.h.store.arriving ? 200 : 0)
  }

  /** Repaint the pane without the focus from the store. */
  private paintOther(): void {
    clearTimeout(this.asideTimer)
    const st = this.state
    const panes = this.panes
    if (!st || !panes) return
    const i: PaneIndex = st.focus === 0 ? 1 : 0
    const p = panes[i]
    // never under the person using it: a pane holding the keyboard is the
    // focused one by construction, but a stray focus is not worth a lost caret
    if (p.main.contains(document.activeElement)) return
    const top = p.main.scrollTop
    this.h.paintAside(p.main, st.pages[i])
    p.main.scrollTop = top
    this.paintHead(i)
  }

  // ---- the DOM -------------------------------------------------------------

  /** The window's own `<main>` — the editor's surface whenever there is one pane. */
  private windowMain(): HTMLElement | null {
    return this.h.root.querySelector<HTMLElement>('main.sp-main')
  }

  /** Mount the split around the window's main and paint both panes for `state`. */
  private establish(): void {
    const st = this.state!
    this.mount()
    const panes = this.panes!
    // The window's main shows whatever the editor painted last — the focused
    // page. Pane 0 must show its own page, and the focused pane is driven.
    if (st.focus === 1) {
      this.h.paintAside(panes[0].main, st.pages[0])
      this.h.drive(panes[1].main, st.pages[1])
      this.h.paint()
    } else {
      this.h.drive(panes[0].main, st.pages[0])
      this.h.paintAside(panes[1].main, st.pages[1])
    }
    this.afterFocus()
    this.layout()
  }

  private mount(): void {
    const main = this.windowMain()
    if (!main) return
    const wrap = document.createElement('div')
    wrap.className = 'sp-panes'
    const side = document.createElement('div')
    side.className = 'sp-main'
    // ONE main landmark: the window's. The side page is a named region.
    side.setAttribute('role', 'region')
    this.h.attach(side)
    // into the window first, then into its pane: a pane takes `main` out of
    // wherever it is
    main.replaceWith(wrap)
    const a = this.pane(0, main)
    const b = this.pane(1, side)
    const rz = this.divider()
    wrap.append(a.box, rz, b.box)
    this.wrap = wrap
    this.panes = [a, b]
    this.rz = rz

    // EVERY ID IN THE SIDE PANE IS ITS OWN, whatever painted it and whenever:
    // the editor repaints a focused pane from many places, so this watches
    // the pane rather than trusting each paint to remember.
    this.ids?.disconnect()
    this.ids = new MutationObserver(() => uniquifyIds(side))
    this.ids.observe(side, { childList: true, subtree: true })

    this.ro?.disconnect()
    this.ro = new ResizeObserver(() => this.layout())
    this.ro.observe(wrap)
  }

  private unmount(): void {
    const panes = this.panes
    if (!panes || !this.wrap) return
    this.ids?.disconnect(); this.ids = null
    this.ro?.disconnect(); this.ro = null
    const main = panes[0].main
    main.removeAttribute('aria-label')
    this.wrap.replaceWith(main)
    this.wrap = null
    this.panes = null
    this.rz = null
    this.peek = false
  }

  private pane(i: PaneIndex, main: HTMLElement): Pane {
    const box = document.createElement('div')
    box.className = 'sp-pane'
    box.dataset.pane = String(i)
    const head = document.createElement('div')
    head.className = 'sp-panehead'
    // A PEEK'S WAY BACK, in the place a phone's back control is. Present on
    // the side pane only, and shown only while it is a peek (styles.css).
    if (i === 1) {
      const back = document.createElement('button')
      back.type = 'button'
      back.className = 'sp-btn sp-pane-back'
      back.innerHTML = ICONS.chevronLeft
      const l = document.createElement('span')
      l.textContent = t('Back')
      back.append(l)
      back.title = t('Back')
      back.addEventListener('click', (e) => {
        e.stopPropagation()
        // the peek's own entry: step back over it, and popstate closes the peek
        if (this.peekEntry && isPeekEntry(history.state)) history.back()
        else this.close(1)
      })
      head.append(back)
    }
    const ico = document.createElement('span')
    ico.className = 'sp-pane-ico'
    ico.setAttribute('aria-hidden', 'true')
    const title = document.createElement('span')
    title.className = 'sp-pane-title'
    const acts = document.createElement('span')
    acts.className = 'sp-pane-acts'
    acts.append(
      button('maximize', t('Keep only this page'), 'sp-pane-only', () => this.close(i === 0 ? 1 : 0)),
      button('close', t('Close this pane'), 'sp-pane-close', () => this.close(i)),
    )
    head.append(ico, title, acts)
    // the header is part of its pane: a click on it moves the focus there
    head.addEventListener('click', () => this.focusTo(i, true))
    box.append(head, main)
    return { box, head, ico, title, main, last: null }
  }

  private divider(): HTMLElement {
    const rz = document.createElement('div')
    rz.className = 'sp-panes-rz'
    rz.tabIndex = 0
    rz.setAttribute('role', 'separator')
    rz.setAttribute('aria-orientation', 'vertical')
    rz.setAttribute('aria-valuemin', '0')
    rz.setAttribute('aria-valuemax', '100')
    rz.setAttribute('aria-label', t('Resize the two pages'))
    rz.title = t('Drag to resize · double-click to reset')
    const rtl = () => !!this.wrap && getComputedStyle(this.wrap).direction === 'rtl'
    // pointer events: a finger or a pen on a tablet drags it too (styles.css
    // gives the grip `touch-action: none`, or the browser would pan instead)
    rz.addEventListener('pointerdown', (down) => {
      if (down.button !== 0 || !this.state || !this.wrap) return
      down.preventDefault()
      const box = this.wrap.getBoundingClientRect()
      document.body.classList.add('bkp-resizing')
      this.wrap.classList.add('sp-panes-dragging')
      const move = (e: PointerEvent) => {
        if (!this.state || e.pointerId !== down.pointerId) return
        const x = rtl() ? box.right - e.clientX : e.clientX - box.left
        this.state = { ...this.state, ratio: ratioAt(x, box.width) }
        this.layout()
      }
      const up = () => {
        document.removeEventListener('pointermove', move)
        document.removeEventListener('pointerup', up)
        document.removeEventListener('pointercancel', up)
        document.body.classList.remove('bkp-resizing')
        this.wrap?.classList.remove('sp-panes-dragging')
        this.save()
      }
      document.addEventListener('pointermove', move)
      document.addEventListener('pointerup', up)
      document.addEventListener('pointercancel', up)
    })
    rz.addEventListener('dblclick', () => {
      if (!this.state) return
      this.state = { ...this.state, ratio: DEFAULT_RATIO }
      this.layout()
      this.save()
    })
    rz.addEventListener('keydown', (e) => {
      if (!this.state) return
      const flip = rtl() ? -1 : 1
      let ratio: number | null = null
      if (e.key === 'ArrowLeft') ratio = stepRatio(this.state.ratio, (-1 * flip) as -1 | 1, this.width)
      else if (e.key === 'ArrowRight') ratio = stepRatio(this.state.ratio, (1 * flip) as -1 | 1, this.width)
      else if (e.key === 'Home') ratio = clampRatio(0, this.width)
      else if (e.key === 'End') ratio = clampRatio(1, this.width)
      else if (e.key === 'Enter') ratio = DEFAULT_RATIO
      if (ratio === null) return
      e.preventDefault()
      e.stopPropagation()
      this.state = { ...this.state, ratio }
      this.layout()
      this.save()
    })
    return rz
  }

  /** Draw the ratio at this width, and decide between columns and a peek. */
  private layout(): void {
    const st = this.state
    const wrap = this.wrap
    if (!st || !wrap) return
    this.width = wrap.clientWidth
    const peek = this.width > 0 && isPeek(this.width)
    const r = clampRatio(st.ratio, this.width)
    wrap.style.setProperty('--sp-panes-r', String(r))
    this.rz?.setAttribute('aria-valuenow', String(Math.round(r * 100)))
    if (peek !== this.peek) {
      this.peek = peek
      wrap.classList.toggle('sp-panes-peek', peek)
      // the page under a peek can be neither seen nor reached: no Tab, no find
      // landing in it, no screen reader reading it as the page in view
      if (this.panes) this.panes[0].box.inert = peek
      // a peek covers the first pane; what you can see is what you edit
      if (peek && st.focus === 0) this.focusTo(1)
    }
  }

  /** The pane header: the page's icon and name, and which pane has the focus. */
  private paintHead(i: PaneIndex): void {
    const st = this.state
    const p = this.panes?.[i]
    if (!st || !p) return
    const page = this.h.store.index.page.get(st.pages[i])
    p.ico.innerHTML = this.h.pageIcon(page?.icon)
    const name = page ? this.h.pageLabel(page) || t('Untitled') : ''
    p.title.textContent = name
    p.box.classList.toggle('sp-pane-on', st.focus === i)
    if (i === 1) p.main.setAttribute('aria-label', name)
  }

  /** Everything that follows the focus moving, or the split opening or closing. */
  private afterFocus(): void {
    const s = this.h.store
    const st = this.state
    if (st) {
      this.paintHead(0); this.paintHead(1)
      const aside = st.pages[st.focus === 0 ? 1 : 0]
      this.asideLive = s.index.trashed.has(aside) ? null : aside
      // THE KEYBOARD IS NEVER LEFT IN THE OTHER PANE. Keys typed there would
      // edit a page the editor is not driving — the store would checkpoint the
      // wrong page for undo. A click or a focus into a pane moves the focus
      // before this runs, so only a programmatic move (undo, a peek) drops it.
      const a = document.activeElement
      if (a instanceof HTMLElement) {
        const i = this.paneOf(a)
        if (i !== null && i !== st.focus) a.blur()
      }
    }
    // the address names the focused page, so a reload (and the restore above)
    // agrees with what the reader was looking at
    try { history.replaceState(history.state, '', `#p/${s.pageId}`) } catch { /* opaque origin edge */ }
    this.h.paintTree()
    // the properties panel and the presence channel both listen to this
    s.select([])
    this.save()
  }

  // ---- input ---------------------------------------------------------------

  private paneOf(target: EventTarget | null): PaneIndex | null {
    const panes = this.panes
    if (!panes || !(target instanceof Node)) return null
    if (panes[0].box.contains(target)) return 0
    if (panes[1].box.contains(target)) return 1
    return null
  }

  private linkTarget(target: EventTarget | null): { id: string; href: string } | null {
    const n = target instanceof Element ? target : target instanceof Node ? target.parentElement : null
    const a = n?.closest<HTMLAnchorElement>('a[href^="#p/"]')
    if (!a || !this.h.root.contains(a)) return null
    const href = a.getAttribute('href') ?? ''
    const id = pageFromHref(href, (x) => this.h.store.index.page.has(x))
    return id ? { id, href } : null
  }

  private sideClick(e: MouseEvent): void {
    if (!isSideClick(e, MAC)) return
    // `click` carries the primary button, `auxclick` the others: each once
    if ((e.type === 'click') !== (e.button === 0)) return
    const to = this.linkTarget(e.target)
    if (!to || this.h.busy()) return
    e.preventDefault()
    e.stopPropagation()
    this.openBeside(to.id, to.href)
  }

  private onKey(e: KeyboardEvent): void {
    // A KEY THAT REACHES A PANE IS ABOUT THAT PANE, whatever put the caret
    // there — moved here, ahead of the editor's keymap (document, capture).
    const at = this.paneOf(e.target)
    if (at !== null && this.state && at !== this.state.focus) this.focusTo(at)
    const k = splitKeyOf(e, MAC)
    if (!k || this.h.busy()) return
    if (k === 'toggle') {
      e.preventDefault()
      e.stopPropagation()
      this.toggle()
      return
    }
    const panes = this.panes
    if (!this.state || !panes || this.peek) return
    // ← and → are the panes as they are DRAWN, whatever the direction
    const x = (i: PaneIndex) => panes[i].box.getBoundingClientRect().left
    const leftmost: PaneIndex = x(0) <= x(1) ? 0 : 1
    const to: PaneIndex = k === 'left' ? leftmost : (leftmost === 0 ? 1 : 0)
    e.preventDefault()
    e.stopPropagation()
    this.focusTo(to, true)
  }

  // ---- reader storage -------------------------------------------------------

  private load(): SplitState | null {
    const key = splitKey(this.h.store.doc.docId)
    // a sealed space clears what an unsealed session stored for it, at once
    if (isBodySealed()) { this.purged = true; lsDel(key); return null }
    return parseSplit(lsJson<unknown>(key, null))
  }

  private save(): void {
    const key = splitKey(this.h.store.doc.docId)
    if (isBodySealed()) { this.purged = true; lsDel(key); return }
    if (this.state) lsSetJson(key, serializeSplit(this.state))
    else lsDel(key)
  }
}
