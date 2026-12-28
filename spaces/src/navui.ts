// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// GETTING AROUND A SPACE — the browser half: Favorites at the top of the page
// list, Recent in ⌘K, and the page's outline floating in the margin with a
// scroll-spy. The rules are nav.ts's (pure, tested in node); this file draws
// them and keeps the reader's lists.
//
// WHERE THE LISTS LIVE. Reader-local storage, one key per space
// (`bento-sp-nav:<docId>`), through the kernel's storage facade so a context
// without storage (an opaque origin, blocked site data) still opens the space —
// the lists just do not stick. Never the document: see nav.ts.
//
// A SEALED SPACE (a password, or the identity seal — kernel `isBodySealed`)
// keeps both lists IN MEMORY ONLY and deletes whatever an earlier, unsealed
// session stored for it. The lists are page ids, not titles, but "nothing
// about a sealed space lingers in plaintext storage" is the rule every other
// path here follows (main.ts autosave, the version store), and the cost is
// only that stars on a locked space do not outlive the tab.
//
// The editor calls in at five seams — the sidebar, a tree row, the page's ⋯
// menu, ⌘K with nothing typed, and the reading surface — and owns nothing of
// this module's state, so the edit to editor.ts stays a handful of lines.

import type { Store } from './store.ts'
import type { Page } from './model.ts'
import { t } from './i18n.ts'
import { ICONS } from './icons.ts'
import { row, keys, type Menu } from './menus.ts'
import {
  type NavState, type Heading, parseNav, emptyNav, pushRecent, toggleFav, moveFav,
  isFav, livePages, outlineOf, activeHeading, navKey, NAV_PREFIX,
} from './nav.ts'
import { scrollToHeading, refreshTocs } from './toc.ts'
import { lsGet, lsSet, lsJson, lsSetJson, lsDel } from '../../kernel/src/storage.ts'
import { isBodySealed } from '../../kernel/src/save.ts'

/** What the editor lends this module — nothing more. */
export interface NavHost {
  store: Store
  /** the reading surface (the editor's scroller) */
  main(): HTMLElement
  /** open a page, and put the drawer away on a phone */
  go(pageId: string): void
  /** follow a `#p/<page>/<block>` link, opening whatever fold hides the block */
  follow(href: string): void
  /** the reader's name for a page (a journal entry reads as a date) */
  label(page: Page): string
  /** a page icon as markup: a set icon, or the file's emoji ESCAPED (editor pageIcon) */
  icon(icon: string | undefined): string
  /** an anchored menu (a bottom sheet on a phone), as the editor's own */
  menu(anchor: HTMLElement, label: string, fill: (m: Menu) => void): void
  /** the transient status line in the bar */
  status(msg: string): void
  /** repaint the page list */
  paintTree(): void
}

/** Reader prefs that are about the reader, not about one space. */
const FAVS_SHUT = 'bento-sp-favs-shut'
const OUTLINE_OFF = 'bento-sp-outline-off'

/** Where the scroll-spy's "you are here" line sits, below the top of the scroller. */
const SPY_LINE = 72
/** The margin a comment marker can take beside the column (styles.css .sp-cm-mark). */
const MARK_ROOM = 60

export class NavUi {
  private state: NavState = emptyNav()
  /** the page last pushed onto Recent, so an edit's 'page' event is not a visit */
  private lastSeen = ''
  /**
   * The page the space OPENED on, held in memory until the reader does
   * something. Opening a file is not a decision to remember it: a fresh,
   * never-saved space mints a new docId on every load, and writing on boot
   * left one key per load behind. The first real change writes it too.
   */
  private bootVisit = ''
  private dock: HTMLElement | null = null
  private outlineEl: HTMLElement | null = null
  private heads: Heading[] = []
  private sig = ''
  private active = -1
  private watching: HTMLElement | null = null
  private ro: ResizeObserver | null = null
  private mo: MutationObserver | null = null
  private readonly onScroll = () => this.spy()
  private readonly onResize = () => this.fit()

  constructor(private host: NavHost) {
    this.state = this.read()
    const s = host.store
    // A VISIT is the page in view changing. 'page' also fires on edits, so the
    // id is compared rather than every event counted.
    const visit = () => {
      if (s.pageId && s.pageId !== this.lastSeen) {
        this.lastSeen = s.pageId
        this.update((st) => ({ ...st, recent: pushRecent(st.recent, s.pageId) }))
      }
    }
    s.on('page', () => { visit(); this.refreshSoon() })
    s.on('tree', () => this.refreshSoon())
    s.on('doc', () => this.refreshSoon())
    this.lastSeen = s.pageId
    this.bootVisit = s.pageId
    this.state = { ...this.state, recent: pushRecent(this.state.recent, s.pageId) }
    // a sealed space clears what an unsealed session stored for it, at once
    if (isBodySealed()) lsDel(this.key())
    // Another tab of the same file starred something: show it here too.
    addEventListener('storage', (e) => {
      if (e.key !== this.key() || isBodySealed()) return
      this.state = this.read()
      if (this.bootVisit) this.state = { ...this.state, recent: pushRecent(this.state.recent, this.bootVisit) }
      this.host.paintTree()
    })
    addEventListener('resize', this.onResize)
  }

  // ---- the lists ------------------------------------------------------------

  private key(): string { return navKey(this.host.store.doc.docId) }

  private read(): NavState {
    if (isBodySealed()) return this.state
    return parseNav(lsJson<unknown>(this.key(), null))
  }

  /**
   * Change the lists: read what is stored NOW (another tab may have written
   * since), apply, write back. Sealed: memory only, and anything an unsealed
   * session left for this space is removed.
   */
  private update(fn: (s: NavState) => NavState): void {
    if (isBodySealed()) {
      this.state = fn(this.state)
      lsDel(this.key())
      return
    }
    const exists = (id: string) => this.host.store.index.page.has(id)
    let cur = this.read()
    if (this.bootVisit) { cur = { ...cur, recent: pushRecent(cur.recent, this.bootVisit) }; this.bootVisit = '' }
    const next = fn(cur)
    // pruned on WRITE, never on display (nav.ts livePages): a page that is gone
    // when the reader next changes the list leaves it then
    this.state = { fav: livePages(next.fav, exists), recent: livePages(next.recent, exists) }
    lsSetJson(this.key(), { ...this.state, at: Date.now() })
    forgetOldSpaces(this.key())
  }

  /**
   * The pages of a list to draw. One in the Trash is hidden, not forgotten:
   * `update` keeps its id, so restoring the page brings its star back.
   */
  private shown(ids: readonly string[]): Page[] {
    const { page, trashed } = this.host.store.index
    return livePages(ids, (id) => page.has(id) && !trashed.has(id)).map((id) => page.get(id)!)
  }

  /** The starred pages that still exist, in the reader's order. */
  favorites(): Page[] {
    return this.shown(this.state.fav)
  }

  /** Recently opened pages that still exist, newest first. */
  recents(): Page[] {
    return this.shown(this.state.recent)
  }

  isFavorite(pageId: string): boolean { return isFav(this.state.fav, pageId) }

  /** Star or unstar — the ⋯ row, the tree's star, ⌘⇧F. */
  toggleFavorite(pageId: string): void {
    if (!this.host.store.index.page.has(pageId)) return
    const was = this.isFavorite(pageId)
    this.update((st) => ({ ...st, fav: toggleFav(st.fav, pageId) }))
    this.host.paintTree()
    this.host.status(was ? t('Removed from favorites') : t('Added to favorites'))
  }

  private placeFavorite(pageId: string, before: string | null): void {
    if (!this.host.store.index.page.has(pageId)) return
    this.update((st) => ({ ...st, fav: moveFav(st.fav, pageId, before) }))
    this.host.paintTree()
  }

  // ---- the page list --------------------------------------------------------

  /**
   * The Favorites section, for the top of the page list — or null when there
   * are none, so a reader who never stars anything never sees the heading.
   * Collapsible, and the collapse is the reader's (one preference for every
   * space, like the pane width).
   */
  favoritesSection(): HTMLElement | null {
    const favs = this.favorites()
    if (!favs.length) return null
    const s = this.host.store
    const det = document.createElement('details')
    det.className = 'sp-favs'
    det.open = lsGet(FAVS_SHUT) !== '1'
    // 'toggle' also fires for the assignment above (asynchronously); only a
    // change of state is the reader's choice
    det.addEventListener('toggle', () => {
      if ((lsGet(FAVS_SHUT) !== '1') !== det.open) lsSet(FAVS_SHUT, det.open ? '0' : '1')
    })
    const sum = document.createElement('summary')
    sum.className = 'sp-favs-head'
    sum.textContent = t('Favorites')
    det.append(sum)

    const list = document.createElement('ul')
    list.className = 'sp-tree sp-fav-list'
    for (const page of favs) {
      const li = document.createElement('li')
      const a = document.createElement('a')
      a.href = `#p/${page.id}`
      const here = page.id === s.pageId
      a.className = 'sp-treelink sp-fav-row' + (here ? ' sp-here' : '')
      if (here) a.setAttribute('aria-current', 'page')
      a.dataset.fav = page.id
      const ico = document.createElement('span')
      ico.className = 'sp-tree-ico'
      ico.innerHTML = this.host.icon(page.icon)
      const label = document.createElement('span')
      label.textContent = this.host.label(page)
      a.append(ico, label)
      a.addEventListener('click', (e) => { e.preventDefault(); this.host.go(page.id) })
      // REORDER BY DRAG, and a page dragged in from the tree below joins the
      // list where it is dropped. Its own data type, so the tree's re-parent
      // drop never mistakes a favorite for a page being moved.
      a.draggable = true
      a.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData('text/bento-fav', page.id)
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
      })
      a.addEventListener('dragover', (e) => {
        if (!dragged(e)) return
        e.preventDefault(); e.stopPropagation(); a.classList.add('sp-drop-before')
      })
      a.addEventListener('dragleave', () => a.classList.remove('sp-drop-before'))
      a.addEventListener('drop', (e) => {
        const id = dragged(e)
        a.classList.remove('sp-drop-before')
        if (!id) return
        e.preventDefault(); e.stopPropagation()
        if (id !== page.id) this.placeFavorite(id, page.id)
      })
      const un = document.createElement('button')
      un.type = 'button'
      un.className = 'sp-rowstar sp-fav-on'
      un.innerHTML = ICONS.star
      un.title = t('Remove from favorites')
      un.setAttribute('aria-label', t('Remove from favorites'))
      un.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); this.toggleFavorite(page.id) })
      a.append(un)
      li.append(a)
      list.append(li)
    }
    // dropped below the last row: to the end
    det.addEventListener('dragover', (e) => { if (dragged(e)) { e.preventDefault(); e.stopPropagation() } })
    det.addEventListener('drop', (e) => {
      const id = dragged(e)
      if (!id) return
      e.preventDefault(); e.stopPropagation()
      this.placeFavorite(id, null)
    })
    det.append(list)
    return det
  }

  /** The hover star on a page-list row (beside its ⋯). */
  starButton(pageId: string): HTMLButtonElement {
    const on = this.isFavorite(pageId)
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'sp-rowstar' + (on ? ' sp-fav-on' : '')
    b.innerHTML = ICONS.star
    const tip = on ? t('Remove from favorites') : t('Add to favorites')
    b.title = tip
    b.setAttribute('aria-label', tip)
    b.setAttribute('aria-pressed', String(on))
    // The page list is ONE tab stop (ctxmenu.ts), so its ⋯ and this are the
    // pointer's; the keyboard has ⇧⌘F and the page's menu.
    b.tabIndex = -1
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); this.toggleFavorite(pageId) })
    return b
  }

  /** The page ⋯ menu's rows: the star, and — for the page in view — its outline. */
  pageMenuRows(m: Menu, pageId: string, anchor: HTMLElement): void {
    const on = this.isFavorite(pageId)
    row(m, {
      icon: ICONS.star,
      label: on ? t('Remove from favorites') : t('Add to favorites'),
      kbd: pageId === this.host.store.pageId ? keys('shift', 'mod', 'F') : undefined,
      run: () => this.toggleFavorite(pageId),
    })
    if (pageId === this.host.store.pageId) {
      row(m, { icon: ICONS.toc, label: t('Outline'), run: () => {
        // a menu cannot hold a menu: the outline opens as its own, where this was
        queueMicrotask(() => this.openOutlineMenu(anchor))
      } })
    }
  }

  // ---- ⌘K with nothing typed --------------------------------------------------

  /**
   * Fill ⌘K's result list with the pages this reader opened last, the page in
   * view excepted (you are on it). Rows are `.sp-result` buttons, so the
   * search card's arrows and Enter already walk them.
   */
  recentRows(results: HTMLElement, close: () => void): void {
    const here = this.host.store.pageId
    const pages = this.recents().filter((p) => p.id !== here)
    if (!pages.length) return
    const cap = document.createElement('li')
    cap.className = 'sp-results-cap'
    cap.setAttribute('role', 'presentation')
    cap.textContent = t('Recent')
    results.append(cap)
    const ix = this.host.store.index.page
    for (const p of pages) {
      const li = document.createElement('li')
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'sp-result sp-recent'
      b.dataset.page = p.id
      const ico = document.createElement('span')
      ico.className = 'sp-result-ico'
      ico.innerHTML = this.host.icon(p.icon)
      const txt = document.createElement('span')
      txt.className = 'sp-result-txt'
      const name = document.createElement('strong')
      name.textContent = this.host.label(p)
      const where = document.createElement('span')
      // where it lives, so two "Notes" pages are told apart
      const parent = p.parent ? ix.get(p.parent) : undefined
      where.textContent = parent ? this.host.label(parent) : ''
      txt.append(name, where)
      b.append(ico, txt)
      b.addEventListener('click', () => { close(); this.host.go(p.id) })
      li.append(b)
      results.append(li)
    }
  }

  // ---- the outline -----------------------------------------------------------

  /** The headings of the page in view. */
  headings(): Heading[] { return outlineOf(this.host.store.page) }

  /** The page ⋯ → Outline menu: every heading, a jump; and the margin switch. */
  openOutlineMenu(anchor: HTMLElement): void {
    const heads = this.headings()
    this.host.menu(anchor, t('Outline'), (m) => {
      if (!heads.length) row(m, { label: t('No headings on this page'), off: true, run: () => {} })
      for (const h of heads) {
        const r = row(m, { icon: ICONS[`h${h.level}` as 'h1' | 'h2' | 'h3'], label: h.text, run: () => this.jump(h.id) })
        r.classList.add(`sp-ol-mrow-${h.level}`)
      }
      m.separator()
      const off = lsGet(OUTLINE_OFF) === '1'
      row(m, {
        icon: ICONS.panelRight, label: t('Show the outline in the margin'), selected: !off,
        run: () => { lsSet(OUTLINE_OFF, off ? '0' : '1'); this.refresh(true) },
      })
    })
  }

  /** Scroll a heading of the page in view to the top. */
  jump(id: string): void {
    const i = this.heads.findIndex((h) => h.id === id)
    if (i >= 0) this.mark(i)
    this.toHeading(id)
  }

  /** To a heading of this page, through whatever fold hides it. */
  private toHeading(id: string): void {
    if (!scrollToHeading(this.host.main(), id)) this.host.follow(`#p/${this.host.store.pageId}/${id}`)
  }

  /**
   * Put the floating outline in the reading surface's end corner. The editor
   * calls this from every build (a language change rebuilds the shell), so it
   * re-attaches to the new surface and lets the old one go.
   */
  mount(corner: HTMLElement): void {
    this.unwatch()
    this.dock = corner
    const nav = document.createElement('nav')
    nav.className = 'sp-outline'
    nav.hidden = true
    nav.setAttribute('aria-label', t('Outline'))
    // the mini form opens on hover and on keyboard focus, never on a click a
    // pointer did not mean
    nav.addEventListener('mouseenter', () => nav.classList.add('sp-ol-open'))
    nav.addEventListener('mouseleave', () => nav.classList.remove('sp-ol-open'))
    nav.addEventListener('focusin', () => nav.classList.add('sp-ol-open'))
    nav.addEventListener('focusout', (e) => {
      if (!nav.contains(e.relatedTarget as Node | null)) nav.classList.remove('sp-ol-open')
    })
    corner.append(nav)
    this.outlineEl = nav
    this.watch()
    this.sig = ''
    this.refresh(true)
  }

  /** The editor drives another surface (a split's other page, split.ts). */
  follow(): void {
    if (!this.outlineEl || this.watching === this.host.main()) return
    this.watch()
    this.sig = ''
    this.refresh(true)
  }

  private watch(): void {
    this.watching?.removeEventListener('scroll', this.onScroll)
    this.mo?.disconnect()
    this.ro?.disconnect()
    const main = this.host.main()
    this.watching = main
    main.addEventListener('scroll', this.onScroll, { passive: true })
    // a repaint replaces the page's DOM (and can change the column's width);
    // a panel opening or closing changes the room beside it
    this.mo = new MutationObserver(() => this.refreshSoon(true))
    this.mo.observe(main, { childList: true })
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(() => this.fit())
      this.ro.observe(main)
    }
  }

  private unwatch(): void {
    this.watching?.removeEventListener('scroll', this.onScroll)
    this.mo?.disconnect()
    this.ro?.disconnect()
    this.outlineEl?.remove()
    this.watching = null
    this.mo = null
    this.ro = null
    this.outlineEl = null
  }

  /**
   * ONCE per frame, whatever asked. A page switch says 'page' and 'tree' and
   * replaces the page's DOM, and each used to measure every heading and lay the
   * page out again: at 2,000 blocks, half the time of the switch. The timer is
   * for a hidden tab, where a frame never comes.
   */
  private refreshSoon(force = false): void {
    this.forced ||= force
    if (this.soon) return
    const run = (): void => {
      if (!this.soon) return
      cancelAnimationFrame(this.soon.raf); clearTimeout(this.soon.timer)
      this.soon = null
      const f = this.forced
      this.forced = false
      this.refresh(f)
    }
    this.soon = { raf: requestAnimationFrame(run), timer: setTimeout(run, 200) }
  }
  private soon: { raf: number; timer: ReturnType<typeof setTimeout> } | null = null
  private forced = false
  /** the headings' own elements, found in one walk of the page */
  private els: Array<HTMLElement | undefined> = []

  /** Rebuild the list when the headings changed (or when told to), then fit and spy. */
  refresh(force = false): void {
    const nav = this.outlineEl
    if (!nav) return
    const heads = this.headings()
    const sig = heads.map((h) => `${h.id}\u001F${h.level}\u001F${h.text}`).join('\u001E')
    if (force || sig !== this.sig) {
      // the page's `toc` blocks are the same list: a heading typed in place
      // changes it without a repaint, so they are redrawn here too (a forced
      // refresh follows a repaint, which drew them fresh already)
      if (!force && this.watching) refreshTocs(this.watching, this.host.store.doc)
      this.sig = sig
      this.heads = heads
      this.active = -1
      nav.replaceChildren()
      const cap = document.createElement('div')
      cap.className = 'sp-ol-cap'
      cap.textContent = t('Outline')
      const list = document.createElement('ol')
      list.className = 'sp-ol-list'
      const page = this.host.store.page
      const top = heads.length ? Math.min(...heads.map((h) => h.level)) : 1
      heads.forEach((h, i) => {
        const li = document.createElement('li')
        li.className = `sp-ol-l${h.level - top + 1}`
        const a = document.createElement('a')
        a.href = `#p/${page?.id ?? ''}/${h.id}`
        a.className = 'sp-ol-row'
        a.dataset.heading = h.id
        a.title = h.text
        const dash = document.createElement('span')
        dash.className = 'sp-ol-dash'
        dash.setAttribute('aria-hidden', 'true')
        const txt = document.createElement('span')
        txt.className = 'sp-ol-txt'
        txt.dir = 'auto'
        txt.textContent = h.text
        a.append(dash, txt)
        a.addEventListener('click', (e) => { e.preventDefault(); this.mark(i); this.toHeading(h.id) })
        li.append(a)
        list.append(li)
      })
      nav.append(cap, list)
    }
    this.fit()
    this.spy()
  }

  /**
   * Full list, the mini rail, or nothing — by the room beside the column.
   *
   * THE ROOM IS MEASURED, not guessed from the window: the page list, the
   * properties panel, the page's own width setting and the reader's "every
   * page wide" all change it, and every one of them is a rect away. A comment
   * marker's strip beside the column is left alone in both forms.
   */
  fit(): void {
    const nav = this.outlineEl
    const main = this.watching
    if (!nav || !main || !this.dock) return
    const col = main.querySelector<HTMLElement>('.sp-page-inner')
    const show = this.heads.length >= 2 && lsGet(OUTLINE_OFF) !== '1' && !!col && main.isConnected
    if (!show) { nav.hidden = true; return }
    const mr = main.getBoundingClientRect()
    const cr = col!.getBoundingClientRect()
    const bar = main.offsetWidth - main.clientWidth
    const rtl = getComputedStyle(this.dock).direction === 'rtl'
    const free = rtl ? cr.left - mr.left - bar : mr.right - bar - cr.right
    const room = free - MARK_ROOM - 16
    const mode = room >= 150 ? 'full' : room >= 28 ? 'mini' : ''
    nav.hidden = !mode
    if (!mode) return
    nav.classList.toggle('sp-ol-full', mode === 'full')
    nav.classList.toggle('sp-ol-mini', mode === 'mini')
    nav.style.setProperty('--sp-ol-gap', `${16 + bar}px`)
    nav.style.setProperty('--sp-ol-w', `${Math.min(240, Math.max(150, room))}px`)
  }

  /** The scroll-spy: which heading the reader is in. */
  private spy(): void {
    const nav = this.outlineEl
    const main = this.watching
    if (!nav || !main || nav.hidden || !this.heads.length) return
    const top = main.getBoundingClientRect().top
    this.place(main, top)
    if (this.els.length !== this.heads.length || this.els.some((x, i) => !x?.isConnected || x.dataset.blockId !== this.heads[i].id)) {
      const at = new Map<string, HTMLElement>()
      for (const x of main.querySelectorAll<HTMLElement>('[data-block-id]')) if (!at.has(x.dataset.blockId!)) at.set(x.dataset.blockId!, x)
      this.els = this.heads.map((h) => at.get(h.id))
    }
    const tops = this.els.map((el) => {
      return el ? el.getBoundingClientRect().top - top : Number.POSITIVE_INFINITY
    })
    this.mark(activeHeading(tops, SPY_LINE))
  }

  /**
   * Level with the page's title, and pinned near the top once the title has
   * scrolled past: so the outline starts where the writing does, below a
   * cover rather than over it, and is still there a screen further down.
   */
  private place(main: HTMLElement, mainTop: number): void {
    const nav = this.outlineEl
    const title = main.querySelector<HTMLElement>('.sp-title') ?? main.querySelector<HTMLElement>('.sp-page-inner')
    if (!nav || !title) return
    const y = Math.max(26, Math.round(title.getBoundingClientRect().top - mainTop))
    nav.style.top = `${y}px`
    nav.style.maxHeight = `calc(100% - ${y + 84}px)`
  }

  private mark(i: number): void {
    const nav = this.outlineEl
    if (!nav || i === this.active) return
    this.active = i
    const rows = nav.querySelectorAll<HTMLElement>('.sp-ol-row')
    rows.forEach((r, k) => {
      r.classList.toggle('sp-on', k === i)
      if (k === i) r.setAttribute('aria-current', 'location')
      else r.removeAttribute('aria-current')
    })
    // keep the current row inside a long outline's own scroll, without
    // scrolling anything else (scrollIntoView would move the page too)
    const list = nav.querySelector<HTMLElement>('.sp-ol-list')
    const cur = rows[i]
    if (list && cur && list.scrollHeight > list.clientHeight) {
      const lr = list.getBoundingClientRect(), rr = cur.getBoundingClientRect()
      if (rr.top < lr.top) list.scrollTop -= lr.top - rr.top + 8
      else if (rr.bottom > lr.bottom) list.scrollTop += rr.bottom - lr.bottom + 8
    }
  }
}

/**
 * Keep at most KEEP_SPACES spaces' lists in this browser.
 *
 * One key per space ever opened would grow without bound on an origin that is
 * shared by every file on the disk (`file://`). Past the cap, spaces with no
 * favorites go first (only a Recent list is lost), then the least recently
 * used. The kernel facade has no way to list keys, so this enumerates
 * localStorage itself, inside the same guard the facade uses.
 */
const KEEP_SPACES = 100
function forgetOldSpaces(current: string): void {
  try {
    const ls = globalThis.localStorage
    const all: Array<{ key: string; stars: boolean; at: number }> = []
    for (let i = 0; i < ls.length; i++) {
      const key = ls.key(i)
      if (!key || !key.startsWith(NAV_PREFIX) || key === current) continue
      const v = lsJson<{ fav?: unknown; at?: unknown }>(key, {})
      all.push({ key, stars: Array.isArray(v.fav) && v.fav.length > 0, at: typeof v.at === 'number' ? v.at : 0 })
    }
    if (all.length < KEEP_SPACES) return
    all.sort((a, b) => Number(a.stars) - Number(b.stars) || a.at - b.at)
    for (const e of all.slice(0, all.length - (KEEP_SPACES - 1))) lsDel(e.key)
  } catch { /* no storage, or it refused: nothing to tidy */ }
}

/** The page id a drag carries into the Favorites list: a favorite, or a tree row. */
function dragged(e: DragEvent): string {
  const dt = e.dataTransfer
  if (!dt) return ''
  if (dt.types.includes('text/bento-fav')) return dt.getData('text/bento-fav') || 'pending'
  if (dt.types.includes('text/bento-page')) return dt.getData('text/bento-page') || 'pending'
  return ''
}
