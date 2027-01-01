// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Present a page: fullscreen, one section per slide, from the same file.
//
// WHAT IT IS. A page split where its h1, h2 and dividers split it (the deck
// export's rule — presentplan.ts calls it, it does not copy it), each slide the
// REAL blocks drawn by the app's one renderer in read-only mode, in the page's
// own design, fitted to a 16:9 stage. Nothing is converted and nothing is
// written: presenting is a VIEW, like reading view, so the file a talk was
// given from is byte for byte the file it was before.
//
// WHAT IT TAKES FROM SLIDES, and only the pattern (slides/src/present.ts is
// another zone and is read, never imported): capture-phase keys so a stray
// focused field can never eat an arrow; requestFullscreen on the overlay,
// with the overlay itself as the fallback, and leaving fullscreen ends the
// show; a swipe past either end drops back to the page (phones have no Esc);
// the laser's look; B for black; reduced motion honoured.
//
// LEFT TO RIGHT, BY COORDINATES. The stage is placed and scaled with left/top
// and a transform, and the laser follows clientX/clientY, so the overlay is
// pinned `direction: ltr` (PLATFORM §8, "the present overlay"). The page's
// own content keeps the direction the renderer gives it (the inner column's
// theme.dir, every block's dir=auto); the controls follow the VIEWER's locale.
//
// FOLLOW-ME. A tab giving a show puts a token in its presence (presentmark.ts);
// a tab in the same live session that sees one is offered "Follow presenter",
// and a follower's show tracks the presenter's slide until they press a key of
// their own. Presence carries a beat, not a stream, so the laser is not sent.

import { t } from './i18n'
import { renderPage } from './render'
import { applyDesign, resolvePageDesign } from './designs.ts'
import { ICONS } from './icons'
import { keys } from './menus.ts'
import { shownName } from '../../kernel/src/ui/vouchstate.ts'
import { offlineEnabled } from '../../kernel/src/net.ts'
import { planSlides, type PresentSlide } from './presentplan.ts'
import { setPresenting, readPresentMark } from './presentmark.ts'
import type { Store } from './store'
import type { Page } from './model'
import type { SyncSession } from './sync/session.ts'
import './present.css'

/**
 * The stage's own coordinate space: 16:9, and sized for the page's OWN type.
 * The body is the app's 16px, exactly as the editor draws it, and the whole
 * slide is scaled to the window — so every block keeps its proportions (a code
 * well's 13px, a callout's label) instead of only the prose growing. 16px on
 * 486 is slides' 24pt-on-720 body, give or take a pixel.
 */
const STAGE_W = 864
const STAGE_H = 486
const PAD_X = 56
const PAD_Y = 40
/** Below this a long section stops shrinking and scrolls instead: fitted
 *  rather than clipped, and never so small it cannot be read from the back. */
const FIT_FLOOR = 0.6
/** HUD and progress bar leave after this long without the pointer moving. */
const IDLE_MS = 2600

export interface PresentHost {
  store: Store
  /** the editor's reading scroller, whose position Esc must give back */
  scroller(): HTMLElement | null
  /** the reader's consent to load a remote url (editor.allowedRemote) */
  allowRemote(src: string): boolean
  /** a page icon as markup (editor.ts pageIcon: a named icon or an escaped glyph) */
  pageIcon(icon: string | undefined): string
  /** the editor's notice pill, for what happens once the overlay is gone */
  notice(msg: string): void
}

const reduceMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

const isMac = (): boolean => /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent)

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

function hudBtn(icon: string, label: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', 'sp-pres-hbtn')
  b.type = 'button'
  b.innerHTML = icon
  b.title = label
  b.setAttribute('aria-label', label)
  b.addEventListener('click', (e) => { e.stopPropagation(); onClick() })
  return b
}

const ARROW_L = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>'
const ARROW_R = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>'
const CROSS = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>'

/** mm:ss, or h:mm:ss past the hour */
function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  const two = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${two(m)}:${two(r)}` : `${two(m)}:${two(r)}`
}

interface StartOpts {
  pageId?: string
  /** slide index to open on */
  at?: number
  /** build steps already taken on that slide (a presenter's, when following) */
  step?: number
  /** the actor id this show follows; absent = this tab's own show */
  follow?: { actor: string; name: string }
}

/** The one presentation this tab can be giving or following at a time. */
export class Presenter {
  private show: Show | null = null
  private session: SyncSession | null = null
  private invite: HTMLElement | null = null
  private inviteFor = ''
  private dismissed = new Set<string>()
  private pillRo: ResizeObserver | null = null

  constructor(private host: PresentHost) {
    // WINDOW, capture phase: before the editor's own document-level handler,
    // so while a show is up no key reaches the page underneath it, and ⌥⌘P is
    // never mistaken for ⌘P (print), which the editor tests by `key` alone.
    window.addEventListener('keydown', (e) => this.onKey(e), true)
    host.store.on('page', () => this.show?.docChanged())
  }

  get active(): boolean { return !!this.show }

  /** The way in from the page's corner, beside Reading view (slides' Slideshow pill). */
  pill(readB?: HTMLElement): HTMLButtonElement {
    const b = el('button', 'sp-btn sp-presentfab')
    b.type = 'button'
    b.innerHTML = ICONS.slideshow
    b.append(el('span', 'sp-btnlabel', t('Present')))
    const tip = `${t('Present this page')} (${keys('alt', 'mod', 'P')})`
    b.title = tip
    b.setAttribute('aria-label', tip)
    b.addEventListener('click', () => this.start())
    // The Reading view pill keeps its corner (14px in, test-spaces-chrome
    // holds it there); this one sits on its start side, 8px off, wherever its
    // localized width puts its edge. Measured, because CSS cannot read a
    // sibling's width; a sealed copy hides that pill and this one takes the corner.
    // The chrome is rebuilt on a language change, and with it this pill: the
    // previous pill's observer goes with it.
    this.pillRo?.disconnect()
    this.pillRo = null
    if (readB && typeof ResizeObserver === 'function') {
      const ro = this.pillRo = new ResizeObserver(() => {
        const w = readB.getBoundingClientRect().width
        b.style.setProperty('--sp-readfab-w', w > 0 ? `${Math.round(w) + 8}px` : '0px')
      })
      ro.observe(readB)
    }
    return b
  }

  /** The help sheet's group (editor openHelp). */
  helpGroup(M: (...p: string[]) => string): [string, Array<[string, string]>] {
    return [t('Presenting'), [
      [M('alt', 'mod', 'P'), t('Present this page')],
      [`${M('shift')}F5`, t('Present from the section in view')],
      ['→ / Space', t('Next slide, or open the next toggle')],
      ['←', t('Previous slide')],
      ['Home / End', t('First or last slide')],
      ['3 ↵', t('Type a number, then ↵: go to that slide')],
      ['L', t('Laser pointer')],
      ['T', t('Timer')],
      ['B / W', t('Black or white screen')],
      ['Esc', t('End the presentation')],
    ]]
  }

  /** Start presenting `pageId` (default: the page in view). */
  start(o: StartOpts = {}): void {
    const s = this.host.store
    if (this.show) return
    const pageId = o.pageId ?? s.pageId
    if (!s.index.page.get(pageId)) return
    this.closeInvite()
    // The scroll position belongs to the page in view; a show of ANOTHER page
    // (the tree's ⋯, a presenter's page) opens that page under the overlay, so
    // Esc lands on what was presented, from its top.
    const sc = this.host.scroller()
    const scroll = pageId === s.pageId && sc ? sc.scrollTop : 0
    if (pageId !== s.pageId) s.goToPage(pageId)
    this.show = new Show(this.host, pageId, o.at ?? 0, o.step ?? 0, o.follow ?? null, scroll, () => {
      this.show = null
      this.syncInvite()
    })
  }

  /** Bind the live session: a peer presenting is offered as "Follow presenter". */
  attachSession(session: SyncSession): void {
    this.session = session
    session.onPeers(() => this.onPeers())
  }

  private onKey(e: KeyboardEvent): void {
    if (this.show) { this.show.key(e); return }
    const mod = isMac() ? e.metaKey : e.ctrlKey
    const fromView = e.key === 'F5' && e.shiftKey && !mod && !e.altKey
    const go = (mod && e.altKey && !e.shiftKey && e.code === 'KeyP') ||
      (e.key === 'F5' && !mod && !e.altKey)
    if (!go) return
    // a dialog owns the keyboard (the editor's own rule)
    if (document.querySelector('[aria-modal="true"]')) return
    e.preventDefault()
    e.stopPropagation()
    this.start({ at: fromView ? this.sectionInView() : 0 })
  }

  /** The slide whose first block is the last one at or above the top of the view. */
  private sectionInView(): number {
    const s = this.host.store
    const page = s.page
    const sc = this.host.scroller()
    if (!page || !sc) return 0
    const top = sc.getBoundingClientRect().top + 80
    const slides = planSlides(page)
    let at = 0
    slides.forEach((sl, i) => {
      const first = sl.blocks[0]
      if (i === 0 || !first) return
      const n = sc.querySelector(`[data-block-id="${CSS.escape(first.id)}"]`)
      if (n && n.getBoundingClientRect().top <= top) at = i
    })
    return at
  }

  // --- follow-me ------------------------------------------------------------

  /**
   * A peer presenting a page this copy has: `actor` when that one still is
   * (the presenter a show follows, or followed), else the first one found.
   * Asking for THE followed presenter matters once two people present at the
   * same time: "the first one" is then whichever the peer list happens to
   * list first, and a follower must not lose its presenter to that order.
   */
  private presenter(actor?: string): { actor: string; name: string; pageId: string; index: number; step: number } | null {
    const s = this.host.store
    const peers = (this.session?.peers() ?? []) as Array<{ actor: string; name: string; slide: string; sel: unknown; away?: boolean }>
    let first: { actor: string; name: string; pageId: string; index: number; step: number } | null = null
    for (const p of peers) {
      const mark = readPresentMark(p.sel)
      if (!mark || !s.index.page.has(p.slide)) continue
      const found = { actor: p.actor, name: shownName(p.name, t('Guest')), pageId: p.slide, index: mark.index, step: mark.step }
      if (!actor || p.actor === actor) return found
      first ??= found
    }
    return actor ? null : first
  }

  private onPeers(): void {
    const show = this.show
    if (show?.following) {
      const still = this.presenter(show.following.actor)
      if (!still) {
        show.exit()
        this.host.notice(t('The presentation has ended'))
        return
      }
      show.followTo(still.pageId, still.index, still.step)
      return
    }
    if (show?.lastPresenter) {
      // a viewer looking around: keep "Follow presenter" pointing at where
      // the presenter is — or take it away once they have stopped
      const was = this.presenter(show.lastPresenter.actor)
      if (was) show.notePresenter(was.pageId, was.index, was.step)
      else show.forgetPresenter()
    }
    this.syncInvite()
  }

  /** Show, refresh or remove the "{name} is presenting" offer. */
  private syncInvite(p = this.presenter()): void {
    if (this.show || !p || this.dismissed.has(p.actor)) { this.closeInvite(); return }
    if (this.invite && this.inviteFor === p.actor) return
    this.closeInvite()
    const box = el('div', 'sp-pres-invite')
    box.setAttribute('role', 'status')
    box.append(el('span', 'sp-pres-invite-txt', t('{name} is presenting', { name: p.name })))
    const go = el('button', 'sp-pres-invite-go', t('Follow presenter'))
    go.type = 'button'
    go.addEventListener('click', () => {
      const now = this.presenter()
      if (!now) { this.closeInvite(); return }
      this.start({ pageId: now.pageId, at: now.index, step: now.step, follow: { actor: now.actor, name: now.name } })
    })
    const no = el('button', 'sp-pres-invite-no')
    no.type = 'button'
    no.innerHTML = CROSS
    no.title = t('Not now')
    no.setAttribute('aria-label', t('Not now'))
    no.addEventListener('click', () => { this.dismissed.add(p.actor); this.closeInvite() })
    box.append(go, no)
    document.body.append(box)
    this.invite = box
    this.inviteFor = p.actor
  }

  private closeInvite(): void {
    this.invite?.remove()
    this.invite = null
    this.inviteFor = ''
  }
}

/** One show: the overlay, from the moment it opens until Esc. */
class Show {
  private slides: PresentSlide[] = []
  private index = 0
  private overlay = el('div', 'sp-pres')
  private stage = el('div', 'sp-pres-stage')
  private hud = el('div', 'sp-pres-hud')
  private counter = el('span', 'sp-pres-count')
  private chip = el('button', 'sp-pres-chip')
  private bar = el('i')
  private timerEl = el('button', 'sp-pres-timer')
  private blankEl = el('div', 'sp-pres-blank')
  private toastEl = el('div', 'sp-pres-toast')
  private live = el('div', 'sp-vh')
  private laserDot = el('div', 'sp-pres-laser')
  private trail = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  private trailPts: Array<{ x: number; y: number; at: number }> = []
  private trailFrame = 0
  private laser = false
  private digits = ''
  private digitsTimer = 0
  private idleTimer = 0
  private toastTimer = 0
  private tick = 0
  private startedAt = performance.now()
  private wentFullscreen = false
  private exited = false
  private wakeLock: { release?: () => Promise<void> } | null = null
  private touch = { x: 0, y: 0, swiped: false }
  private returnFocus = document.activeElement as HTMLElement | null
  /** the app root this show made inert, to give back on exit */
  private app: HTMLElement | null = null
  private off: Array<() => void> = []
  /** set while this show tracks a presenter; cleared by a key of the viewer's own */
  following: { actor: string; name: string } | null
  /**
   * This tab is GIVING the show (it was not opened to follow somebody). Only
   * a show given here is announced in presence: a follower who looks around
   * on their own (a key of theirs detaches them) is still a VIEWER, and if
   * their show carried the token every other follower would be offered them
   * as a second presenter — and the presenter's own tab, once its show ended,
   * would be invited to follow its own audience.
   */
  private readonly giving: boolean
  /** the `index/total+step` presence last carried, so an edit re-announces only a change */
  private announced = ''
  /**
   * BUILD STEPS taken on this slide: how many toggles → has opened, in page
   * order (a slide arrived at backwards counts all of them). It travels in
   * presence, so a follower sees what the presenter has revealed, not the
   * slide folded. A toggle clicked by hand is the clicker's own business and
   * is not counted.
   */
  private step = 0
  /** the presenter this show followed, so "Follow presenter" can re-attach */
  lastPresenter: { actor: string; name: string; pageId?: string; index?: number; step?: number } | null

  constructor(
    private host: PresentHost,
    private pageId: string,
    at: number,
    step: number,
    follow: { actor: string; name: string } | null,
    private scroll: number,
    private onEnd: () => void,
  ) {
    this.following = follow
    this.lastPresenter = follow
    this.giving = !follow
    this.build()
    this.plan()
    this.go(Math.max(0, Math.min(at, this.slides.length - 1)), true)
    if (step) this.toStep(step)
    this.wake()
    void this.lock()
    if (this.overlay.requestFullscreen) {
      try {
        this.overlay.requestFullscreen({ navigationUI: 'hide' }).catch(() => { /* the overlay IS the fallback */ })
      } catch { /* a sandboxed frame throws instead of rejecting */ }
    }
  }

  // --- the overlay ----------------------------------------------------------

  private build(): void {
    const o = this.overlay
    // NOT a dialog (test-spaces-chrome: every modal is the kernel's
    // createDialog) — a surface that owns the keyboard, as slides' overlay
    // is. The app underneath is made inert for the length of the show, so
    // neither a screen reader nor Tab can wander into it.
    o.setAttribute('role', 'application')
    o.setAttribute('aria-label', t('Presentation'))
    o.tabIndex = -1
    // PLATFORM §8: a document-rendering surface placed by coordinates
    o.style.direction = 'ltr'
    if (reduceMotion()) o.classList.add('sp-pres-still')

    this.trail.classList.add('sp-pres-trail')
    this.trail.setAttribute('aria-hidden', 'true')
    this.laserDot.setAttribute('aria-hidden', 'true')
    this.blankEl.hidden = true
    this.live.setAttribute('aria-live', 'polite')

    // THE CONTROLS FOLLOW THE VIEWER (PLATFORM §8): the overlay is pinned ltr
    // for its coordinates; the HUD reads in the reader's own direction.
    const chromeDir = document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr'
    this.hud.dir = chromeDir
    this.timerEl.dir = chromeDir
    this.toastEl.dir = chromeDir
    this.hud.setAttribute('role', 'toolbar')
    this.hud.setAttribute('aria-label', t('Presentation'))
    const rtl = chromeDir === 'rtl'
    this.chip.type = 'button'
    this.chip.hidden = true
    this.chip.addEventListener('click', (e) => { e.stopPropagation(); this.refollow() })
    this.hud.append(
      hudBtn(rtl ? ARROW_R : ARROW_L, t('Previous slide'), () => { this.detach(); this.prev() }),
      this.counter,
      hudBtn(rtl ? ARROW_L : ARROW_R, t('Next slide'), () => { this.detach(); this.next() }),
      this.chip,
      hudBtn(CROSS, t('End the presentation'), () => this.exit()),
    )
    this.hud.addEventListener('pointerdown', (e) => e.stopPropagation())

    this.timerEl.type = 'button'
    this.timerEl.hidden = true
    this.timerEl.title = t('Elapsed time — click to reset')
    this.timerEl.addEventListener('click', (e) => { e.stopPropagation(); this.startedAt = performance.now(); this.paintTimer() })

    const progress = el('div', 'sp-pres-progress')
    progress.setAttribute('aria-hidden', 'true')
    progress.append(this.bar)

    o.append(this.stage, this.trail, this.laserDot, this.blankEl, progress, this.hud, this.timerEl, this.toastEl, this.live)
    document.body.append(o)
    this.app = document.getElementById('app')
    if (this.app && !this.app.inert) this.app.inert = true
    else this.app = null
    o.focus({ preventScroll: true })

    const on = <K extends keyof WindowEventMap>(t: Window | Document | HTMLElement, ev: K | string, fn: (e: any) => void, opt?: AddEventListenerOptions) => {
      t.addEventListener(ev, fn, opt)
      this.off.push(() => t.removeEventListener(ev, fn, opt))
    }
    on(window, 'resize', () => this.layout())
    on(document, 'fullscreenchange', () => {
      if (document.fullscreenElement === o) { this.wentFullscreen = true; this.layout() }
      else if (this.wentFullscreen && !this.exited) this.exit()
    })
    on(document, 'visibilitychange', () => { if (document.visibilityState === 'visible') void this.lock() })
    on(o, 'mousemove', (e: MouseEvent) => { this.wake(); if (this.laser) this.laserAt(e.clientX, e.clientY) })
    on(o, 'mouseleave', () => this.laserDot.classList.remove('sp-on'))
    on(o, 'click', (e: MouseEvent) => this.onClick(e))
    on(o, 'touchstart', (e: TouchEvent) => {
      const p = e.touches[0]
      if (p) this.touch = { x: p.clientX, y: p.clientY, swiped: false }
    }, { passive: true })
    on(o, 'touchend', (e: TouchEvent) => {
      const p = e.changedTouches[0]
      if (!p) return
      const dx = p.clientX - this.touch.x, dy = p.clientY - this.touch.y
      if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.2) return // a tap or a scroll
      this.touch.swiped = true
      // past either end drops back to the page, as slides' does: a phone has
      // no Esc. Leftward is forward, as in slides, whatever the locale: the
      // stage is laid out left to right.
      this.detach()
      if (dx < 0) { if (!this.next()) this.exit() } else if (!this.prev()) this.exit()
    }, { passive: true })
    // the elapsed time ticks only while it is on screen
    this.tick = window.setInterval(() => { if (!this.timerEl.hidden) this.paintTimer() }, 500)
  }

  /** Fit the 16:9 stage into the window: the largest box that fits, centred. */
  private layout(): void {
    const W = this.overlay.clientWidth || innerWidth
    const H = this.overlay.clientHeight || innerHeight
    const k = Math.min(W / STAGE_W, H / STAGE_H)
    const st = this.stage.style
    st.width = `${STAGE_W}px`
    st.height = `${STAGE_H}px`
    st.left = `${(W - STAGE_W * k) / 2}px`
    st.top = `${(H - STAGE_H * k) / 2}px`
    st.transform = `scale(${k})`
  }

  // --- slides ---------------------------------------------------------------

  private page(): Page | undefined {
    return this.host.store.index.page.get(this.pageId)
  }

  private plan(): void {
    const page = this.page()
    this.slides = page ? planSlides(page) : [{ kind: 'title', title: '', blocks: [] }]
  }

  /** Draw slide `i`. `open`: arriving backwards shows every toggle open. */
  private go(i: number, first = false, open = false): void {
    this.index = Math.max(0, Math.min(i, this.slides.length - 1))
    this.blank(null)
    this.render(open, !first)
    this.step = open ? this.stage.querySelectorAll('.sp-twist').length : 0
    this.layout()
    this.paintHud()
    this.announce()
  }

  /** Fold the slide, then take `k` build steps — where a presenter's `+k` leaves it. */
  private toStep(k: number): void {
    for (const tw of this.stage.querySelectorAll<HTMLElement>('.sp-twist')) this.setToggle(tw, false)
    let n = 0
    for (; n < k; n++) {
      const tw = this.nextClosedToggle()
      if (!tw) break
      this.setToggle(tw, true)
    }
    this.step = n
    this.fit()
  }

  /** Put this slide in presence — for a show given here, never one followed. */
  private announce(): void {
    if (!this.giving || this.exited) return
    this.announced = `${this.index}/${this.slides.length}+${this.step}`
    setPresenting({ index: this.index, total: this.slides.length, step: this.step })
    // presence is pushed on the store's selection event (sync/session.ts
    // presenceEvents); nothing selects anything, the beat just goes now
    this.host.store.emit('selection')
  }

  private render(open: boolean, animate: boolean): void {
    const s = this.host.store
    const page = this.page()
    const slide = this.slides[this.index]
    this.stage.replaceChildren()
    if (!page || !slide) return
    const design = resolvePageDesign(s.doc, page.id)
    const frame = el('div', 'sp-pres-frame')
    applyDesign(frame, s.doc, design)
    frame.classList.add(slide.kind === 'title' ? 'sp-pres-titleslide' : 'sp-pres-section')
    const lone = slide.kind === 'section' && slide.blocks.length === 1 && /^h[12]$/.test(slide.blocks[0].type)
    if (lone) frame.classList.add('sp-pres-lone')
    if (slide.kind === 'section' && !slide.title) frame.classList.add('sp-pres-untitled')
    if (animate && !reduceMotion()) frame.classList.add('sp-pres-in')
    frame.setAttribute('role', 'group')
    frame.setAttribute('aria-label', t('Slide {n} of {total}', { n: this.index + 1, total: this.slides.length }))

    // `sp-body` too: the app scopes inline marks, colours and code chips to
    // the content area by that class (styles.css), and a slide is content area
    const body = el('div', 'sp-pres-body sp-body')
    const fit = el('div', 'sp-pres-fit')
    // THE PAGE, as the renderer draws it — a page holding only this slide's
    // blocks. Its title and cover belong to the title slide alone.
    const synth: Page = { ...page, blocks: slide.blocks }
    if (slide.kind === 'section') { synth.title = ''; delete synth.cover }
    const art = renderPage(synth, s.doc, {
      editable: false,
      titleOf: (id) => s.index.page.get(id)?.title,
      allowRemote: (src) => this.host.allowRemote(src),
      readerWidth: 'full',
      design,
    })
    if (slide.kind === 'section') {
      art.querySelector('.sp-title')?.remove()
      art.querySelectorAll('.sp-cover').forEach((c) => c.remove())
      art.classList.remove('sp-has-cover')
    } else {
      // An untitled page presents under the word the app shows for it
      // elsewhere (the tree, the editor's placeholder), never a blank slide
      const ttl = art.querySelector<HTMLElement>('.sp-title')
      if (ttl && !String(page.title ?? '').trim()) {
        ttl.textContent = t('Untitled')
        ttl.classList.add('sp-pres-notitle')
      }
    }
    if (slide.kind === 'title' && page.icon) {
      const ico = el('div', 'sp-pres-icon')
      ico.setAttribute('aria-hidden', 'true')
      ico.innerHTML = this.host.pageIcon(page.icon)
      art.querySelector('.sp-title')?.before(ico)
    }
    // TOGGLES START CLOSED (build steps: → opens them in place, in order); a
    // slide arrived at BACKWARDS shows them all open, as a reveal step does in
    // slides — you are returning to something already said.
    for (const tw of art.querySelectorAll<HTMLElement>('.sp-twist')) this.setToggle(tw, open)
    fit.append(art)
    body.append(fit)
    frame.append(body)
    this.stage.append(frame)
    this.fit()
    // pictures and late fonts change the height after the first measure
    for (const img of frame.querySelectorAll('img')) if (!img.complete) img.addEventListener('load', () => this.fit(), { once: true })
    void document.fonts?.ready.then(() => { if (frame.isConnected) this.fit() })
    this.live.textContent = `${t('Slide {n} of {total}', { n: this.index + 1, total: this.slides.length })}${slide.title ? ` — ${slide.title}` : ''}`
  }

  /**
   * Fit the slide's content into the stage: the largest scale ≤ 1 at which it
   * fits, laid out WIDER as it shrinks so the text reflows instead of just
   * getting smaller. Below FIT_FLOOR it stops and the slide scrolls — a long
   * section is never cut off, it is never unreadably small either.
   */
  private fit(): void {
    const body = this.stage.querySelector<HTMLElement>('.sp-pres-body')
    const fit = this.stage.querySelector<HTMLElement>('.sp-pres-fit')
    if (!body || !fit) return
    const availW = STAGE_W - 2 * PAD_X
    const availH = STAGE_H - 2 * PAD_Y
    // A BOARD IS WIDE, NOT TALL: its columns scroll sideways inside their own
    // box, which a slide nobody is touching never does. So the fit also asks
    // every sideways scroller (board, wide table, code well, timeline) to show
    // all of itself — the same shrink-and-widen gives it the room.
    const sideways = [...fit.querySelectorAll<HTMLElement>('*')].filter((n) => {
      const o = getComputedStyle(n).overflowX
      return o === 'auto' || o === 'scroll'
    })
    const tryAt = (k: number): boolean => {
      fit.style.width = `${availW / k}px`
      fit.style.transform = k === 1 ? '' : `scale(${k})`
      return fit.offsetHeight * k <= availH + 0.5 &&
        sideways.every((n) => n.scrollWidth <= n.clientWidth + 1)
    }
    body.classList.remove('sp-pres-scroll')
    fit.style.marginBottom = ''
    let k = 1
    if (!tryAt(1)) {
      if (!tryAt(FIT_FLOOR)) {
        k = FIT_FLOOR
        body.classList.add('sp-pres-scroll')
      } else {
        let lo = FIT_FLOOR, hi = 1
        for (let n = 0; n < 7; n++) {
          const mid = (lo + hi) / 2
          if (tryAt(mid)) lo = mid; else hi = mid
        }
        k = lo
        tryAt(k)
      }
    }
    fit.dataset.scale = k.toFixed(3)
    // a transform does not shrink the layout box: give the scroller the
    // scaled height to scroll, not the unscaled one
    if (k < 1) fit.style.marginBottom = `${-fit.offsetHeight * (1 - k)}px`
  }

  private setToggle(twist: HTMLElement, open: boolean): void {
    // a toggle holds its body; a toggle heading's is beside it (render.ts)
    const el = twist.parentElement
    const body = el?.querySelector<HTMLElement>(':scope > .sp-toggle-body')
      ?? this.stage.querySelector<HTMLElement>(`[data-fold-of="${CSS.escape(el?.dataset.blockId ?? '')}"]`)
    twist.setAttribute('aria-expanded', String(open))
    if (body) body.hidden = !open
  }

  /** The first closed toggle a viewer can see (not inside another closed one). */
  private nextClosedToggle(): HTMLElement | null {
    for (const tw of this.stage.querySelectorAll<HTMLElement>('.sp-twist[aria-expanded="false"]')) {
      if (!tw.closest('[hidden]')) return tw
    }
    return null
  }

  /** Forward one step: the next toggle on this slide, else the next slide. */
  next(): boolean {
    if (this.unblank()) return true
    const tw = this.nextClosedToggle()
    if (tw) { this.setToggle(tw, true); this.fit(); this.step++; this.announce(); return true }
    if (this.index >= this.slides.length - 1) return false
    this.go(this.index + 1)
    return true
  }

  prev(): boolean {
    if (this.unblank()) return true
    if (this.index <= 0) return false
    this.go(this.index - 1, false, true)
    return true
  }

  // --- input ----------------------------------------------------------------

  /** Every key while the show is up. Handled ones are taken; none reach the page. */
  key(e: KeyboardEvent): void {
    e.stopPropagation()
    if (e.metaKey || e.ctrlKey || e.altKey) return // the browser's own (reload, zoom, …)
    const k = e.key
    const take = () => e.preventDefault()
    this.wake()
    if (k === 'Escape') {
      take()
      if (this.digits) { this.digits = ''; this.paintHud(); return }
      this.exit()
      return
    }
    if (/^[0-9]$/.test(k)) {
      take()
      this.digits = (this.digits + k).slice(-4)
      clearTimeout(this.digitsTimer)
      this.digitsTimer = window.setTimeout(() => { this.digits = ''; this.paintHud() }, 2500)
      this.paintHud()
      return
    }
    if (k === 'Enter' && this.digits) {
      take()
      const n = Number(this.digits)
      this.digits = ''
      this.detach()
      if (n >= 1) this.go(Math.min(n, this.slides.length) - 1); else this.paintHud()
      return
    }
    const body = this.stage.querySelector<HTMLElement>('.sp-pres-body.sp-pres-scroll')
    switch (k) {
      case 'ArrowRight': case 'PageDown': case ' ': case 'Enter': case 'Spacebar':
        take(); this.detach(); this.next(); return
      case 'ArrowLeft': case 'PageUp': case 'Backspace':
        take(); this.detach(); this.prev(); return
      case 'ArrowDown':
        take()
        // a slide that had to scroll scrolls first; then the arrow moves on
        if (body && body.scrollTop + body.clientHeight < body.scrollHeight - 1) { body.scrollBy({ top: 80 }); return }
        this.detach(); this.next(); return
      case 'ArrowUp':
        take()
        if (body && body.scrollTop > 0) { body.scrollBy({ top: -80 }); return }
        this.detach(); this.prev(); return
      case 'Home': take(); this.detach(); this.go(0); return
      case 'End': take(); this.detach(); this.go(this.slides.length - 1, false, true); return
      case 'l': case 'L': take(); if (!e.repeat) this.toggleLaser(); return
      case 't': case 'T': take(); this.timerEl.hidden = !this.timerEl.hidden; this.paintTimer(); return
      case 'b': case 'B': case '.': take(); this.blank(this.blankEl.hidden || !this.blankEl.classList.contains('sp-black') ? 'black' : null); return
      case 'w': case 'W': case ',': take(); this.blank(this.blankEl.hidden || !this.blankEl.classList.contains('sp-white') ? 'white' : null); return
      case 'f': case 'F':
        take()
        if (!document.fullscreenElement) this.overlay.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {})
        return
    }
  }

  private onClick(e: MouseEvent): void {
    if (this.touch.swiped) { this.touch.swiped = false; return }
    const target = e.target as HTMLElement | null
    if (!target || target.closest('.sp-pres-hud, .sp-pres-timer')) return
    const twist = target.closest<HTMLElement>('.sp-twist')
    if (twist && this.stage.contains(twist)) {
      this.setToggle(twist, twist.getAttribute('aria-expanded') !== 'true')
      this.fit()
      return
    }
    const a = target.closest<HTMLAnchorElement>('a[href]')
    if (a && this.stage.contains(a)) {
      e.preventDefault()
      // A LINK OPENS BESIDE THE TALK, never over it: a new tab, no opener, no
      // referrer — the file is the presentation, and a same-tab navigation
      // would end it. An in-space link (#p/…) does nothing; the sanitizer
      // already refused anything that is not a web or mail address.
      const href = a.getAttribute('href') ?? ''
      if (/^(https?:|mailto:)/i.test(href) && !offlineEnabled()) window.open(href, '_blank', 'noopener,noreferrer')
      return
    }
    if (target.closest('video, audio, input, select, textarea')) return
    this.detach()
    this.next()
  }

  // --- the presenter's tools -------------------------------------------------

  /** Show the HUD and cursor; they leave again after IDLE_MS of stillness. */
  private wake(): void {
    this.overlay.classList.add('sp-pres-awake')
    clearTimeout(this.idleTimer)
    this.idleTimer = window.setTimeout(() => {
      if (!this.digits) this.overlay.classList.remove('sp-pres-awake')
    }, IDLE_MS)
  }

  private paintHud(): void {
    const n = this.slides.length
    this.counter.textContent = this.digits
      ? t('Go to slide {n}', { n: this.digits })
      : `${this.index + 1} / ${n}`
    this.counter.setAttribute('aria-label', t('Slide {n} of {total}', { n: this.index + 1, total: n }))
    this.bar.style.width = `${n > 1 ? (this.index / (n - 1)) * 100 : 100}%`
    const f = this.following
    const back = !f && this.lastPresenter
    this.chip.hidden = !f && !back
    this.chip.textContent = f ? t('Following {name}', { name: f.name }) : back ? t('Follow presenter') : ''
    this.chip.classList.toggle('sp-on', !!f)
    this.chip.disabled = !!f
  }

  private paintTimer(): void {
    this.timerEl.textContent = clock(performance.now() - this.startedAt)
  }

  private toast(msg: string): void {
    this.toastEl.textContent = msg
    this.toastEl.classList.add('sp-on')
    clearTimeout(this.toastTimer)
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('sp-on'), 1600)
  }

  private blank(kind: 'black' | 'white' | null): void {
    this.blankEl.hidden = !kind
    this.blankEl.classList.toggle('sp-black', kind === 'black')
    this.blankEl.classList.toggle('sp-white', kind === 'white')
  }

  private unblank(): boolean {
    if (this.blankEl.hidden) return false
    this.blank(null)
    return true
  }

  private toggleLaser(): void {
    this.laser = !this.laser
    this.overlay.classList.toggle('sp-pres-laser-on', this.laser)
    if (!this.laser) {
      this.laserDot.classList.remove('sp-on')
      this.trailPts = []
      this.paintTrail()
    }
    this.toast(this.laser ? t('Laser pointer on') : t('Laser pointer off'))
  }

  /** The dot sits on the pointer; the trail is the last ~400 ms of its path. */
  private laserAt(x: number, y: number): void {
    this.laserDot.style.left = `${x}px`
    this.laserDot.style.top = `${y}px`
    this.laserDot.classList.add('sp-on')
    if (reduceMotion()) return
    this.trailPts.push({ x, y, at: performance.now() })
    if (!this.trailFrame) this.trailFrame = requestAnimationFrame(() => this.paintTrail())
  }

  private paintTrail(): void {
    this.trailFrame = 0
    const now = performance.now()
    this.trailPts = this.trailPts.filter((p) => now - p.at < 400)
    const pts = this.trailPts
    const segs: string[] = []
    for (let i = 1; i < pts.length; i++) {
      const age = (now - pts[i].at) / 400
      const w = (1 - age) * 5 + 0.5
      segs.push(`<line x1="${pts[i - 1].x.toFixed(1)}" y1="${pts[i - 1].y.toFixed(1)}" x2="${pts[i].x.toFixed(1)}" y2="${pts[i].y.toFixed(1)}" stroke-width="${w.toFixed(2)}" stroke-opacity="${(1 - age).toFixed(2)}"/>`)
    }
    // numbers only: nothing from a document or a peer reaches this markup
    this.trail.innerHTML = segs.join('')
    if (pts.length) this.trailFrame = requestAnimationFrame(() => this.paintTrail())
  }

  private async lock(): Promise<void> {
    try {
      const wl = (navigator as Navigator & { wakeLock?: { request(k: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock
      if (wl && !this.exited) this.wakeLock = await wl.request('screen')
    } catch { /* a talk without a wake lock still works; the screen may dim */ }
  }

  // --- follow-me --------------------------------------------------------------

  /** A key or click of the viewer's own ends following (they can re-attach). */
  private detach(): void {
    if (!this.following) return
    this.following = null
    this.paintHud()
  }

  private refollow(): void {
    const p = this.lastPresenter
    if (!p) return
    this.following = { actor: p.actor, name: p.name }
    if (p.pageId) this.followTo(p.pageId, p.index ?? 0, p.step ?? 0)
    else this.paintHud()
  }

  /** The presenter stopped while this viewer was looking around: nothing to re-follow. */
  forgetPresenter(): void {
    this.lastPresenter = null
    this.paintHud()
  }

  /** Where the presenter is now, remembered even while this viewer browses. */
  notePresenter(pageId: string, index: number, step = 0): void {
    if (this.lastPresenter) Object.assign(this.lastPresenter, { pageId, index, step })
  }

  /** The presenter moved: follow them, to another page if they went there. */
  followTo(pageId: string, index: number, step = 0): void {
    this.notePresenter(pageId, index, step)
    if (!this.following) return
    if (pageId !== this.pageId) {
      this.pageId = pageId
      this.host.store.goToPage(pageId)
      this.plan()
      this.go(index, true)
    } else if (index !== this.index) this.go(index, false, index < this.index)
    // the presenter's build steps on this slide, exactly: a follower who
    // arrived backwards (all open) folds to where the presenter is
    if (step !== this.step) this.toStep(step)
    this.paintHud()
  }

  /** The document changed under the show (a remote edit, a restore). */
  docChanged(): void {
    if (this.exited) return
    if (!this.page()) { this.exit(); return }
    // A REMOTE EDIT REDRAWS THE SLIDE, and must not fold up what the presenter
    // had opened: the toggles open now are open again after.
    const open = new Set<string>()
    for (const tw of this.stage.querySelectorAll<HTMLElement>('.sp-twist[aria-expanded="true"]')) {
      const id = tw.closest<HTMLElement>('[data-block-id]')?.dataset.blockId
      if (id) open.add(id)
    }
    this.plan()
    this.index = Math.min(this.index, this.slides.length - 1)
    this.render(false, false)
    for (const tw of this.stage.querySelectorAll<HTMLElement>('.sp-twist')) {
      const id = tw.closest<HTMLElement>('[data-block-id]')?.dataset.blockId
      if (id && open.has(id)) this.setToggle(tw, true)
    }
    if (open.size) this.fit()
    this.paintHud()
    // an edit can add or remove a section: followers clamp to the new count.
    // Only then — a peer's typing redraws this slide at typing speed, and
    // presence is worth a beat per slide, not per keystroke.
    if (this.announced !== `${this.index}/${this.slides.length}+${this.step}`) this.announce()
  }

  // --- the way out ----------------------------------------------------------

  exit(): void {
    if (this.exited) return
    this.exited = true
    for (const f of this.off) f()
    clearInterval(this.tick)
    clearTimeout(this.idleTimer)
    clearTimeout(this.digitsTimer)
    clearTimeout(this.toastTimer)
    cancelAnimationFrame(this.trailFrame)
    void this.wakeLock?.release?.().catch(() => {})
    if (document.fullscreenElement === this.overlay) document.exitFullscreen().catch(() => {})
    this.overlay.remove()
    if (this.app) this.app.inert = false
    if (this.giving) {
      setPresenting(null)
      this.host.store.emit('selection')
    }
    this.following = null
    // BACK WHERE THEY WERE. Leaving fullscreen resizes the window under the
    // page, and the browser may clamp the scroll while it does — so the
    // position is put back now and again once the resize has landed.
    const sc = this.host.scroller()
    const put = () => { if (sc && this.host.store.pageId === this.pageId) sc.scrollTop = this.scroll }
    put()
    requestAnimationFrame(put)
    setTimeout(put, 120)
    if (this.returnFocus?.isConnected) this.returnFocus.focus({ preventScroll: true })
    this.onEnd()
  }
}
