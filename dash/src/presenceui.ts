// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Live presence in the grid: who is here, where they are, and following them.
//
// GOOGLE SHEETS PARITY, end-to-end encrypted. Four things, all drawn from the
// session's peer map (session.ts), all view state — nothing here writes to the
// store, so nothing here can reach the file or the CRDT:
//
//   · each peer's selection as a coloured outline over the cells, with their
//     cursor cell ringed and a name flag on it (an overlay layer in the sizer);
//   · coloured dots on the sheet tabs, so you can see which sheet people are on;
//   · an avatar strip beside Share — click one to FOLLOW: jump to their sheet
//     and cell and keep tracking them until you click, type or scroll;
//   · join / leave toasts are shareui.ts's (PresenceToasts, flap-proof).
//
// UNTRUSTED. Every peer field was cleaned by `cleanPresence` before it reached
// the map; this file still builds every node with createElement/textContent,
// writes the colour only after re-checking it is a hex value, and positions by
// numbers the grid computed — never by anything a peer typed.
//
// NO REPAINT STORMS. A peer moving never repaints the grid: the overlay is one
// detached layer whose children this file rebuilds (a handful of divs), and the
// grid's paint only RE-ATTACHES it (the sizer's innerHTML is rebuilt by every
// paint, scroll included). Geometry is recomputed only when something that can
// move it changed: the peers, the document, the view, or the sheet.

import { shownName } from '../../kernel/src/ui/vouchstate.ts'
import { t } from './i18n.ts'
import type { Grid } from './grid.ts'
import type { Store } from './store.ts'
import type { Peer, SyncSession } from './sync/session.ts'
import { presenceColor } from './sync/presence.ts'
import './presence.css'

export interface PresenceHost {
  session: SyncSession
  grid: Grid
  store: Store
  toast(msg: string): void
  /** go to a sheet, the way the tabs do */
  goToSheet(id: string): void
}

const el = (tag: string, cls: string, text = ''): HTMLElement => {
  const n = document.createElement(tag)
  n.className = cls
  if (text) n.textContent = text
  return n
}
/** a typed name as it is shown (kernel ui/vouchstate.ts) */
const named = (p: { name: string }): string => shownName(p.name, t('Guest'))
const initial = (name: string): string => [...(name || '?').trim()][0]?.toUpperCase() ?? '?'
const MAX_TAB_DOTS = 3
const MAX_AVATARS = 6

export class PresenceUi {
  /** the avatar strip — main.ts puts it beside the Share button */
  readonly avatars: HTMLElement
  /** the overlay inside the grid's sizer */
  readonly layer: HTMLElement
  private host: PresenceHost
  private drawnKey = ''
  private gen = 0
  private following: string | null = null
  private followedAt = ''
  private tabObs: MutationObserver | null = null

  constructor(host: PresenceHost) {
    this.host = host
    this.avatars = el('div', 'dx-peers')
    this.avatars.setAttribute('role', 'group')
    this.avatars.setAttribute('aria-label', t('People here'))
    this.avatars.hidden = true
    this.layer = el('div', 'dx-peer-layer')
    this.layer.setAttribute('aria-hidden', 'true')

    const grid = host.grid
    // CHAINED, never replaced (comments.ts and others may hang off it too)
    const painted = grid.onPaint
    grid.onPaint = () => { painted?.(); this.attach() }
    host.session.onPeers(() => this.peersChanged())
    // the grid repaints on these BEFORE this listener runs (it subscribed
    // first), so the geometry is redrawn here rather than on the paint
    host.store.on('doc', () => { this.gen++; this.draw() })
    host.store.on('view', () => { this.gen++; this.draw() })

    // FOLLOWING ENDS WHEN YOU MOVE — a click, a key or a scroll of your own.
    // Capture phase, so a handler that stops propagation cannot keep you
    // following. The follow's own moves are programmatic and fire none of these.
    const stop = (e: Event) => {
      if (!this.following) return
      if (e.target instanceof Node && this.avatars.contains(e.target)) return
      this.unfollow()
    }
    document.addEventListener('mousedown', stop, true)
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return
      stop(e)
    }, true)
    document.addEventListener('wheel', stop, { capture: true, passive: true })
    document.addEventListener('touchstart', stop, { capture: true, passive: true })
    this.watchTabs()
    this.attach()
  }

  private peers(): Peer[] { return this.host.session.peers() }

  private peersChanged(): void {
    this.gen++
    this.draw()
    this.drawAvatars()
    this.drawTabs()
    const f = this.following
    if (!f) return
    const p = this.peers().find((x) => x.actor === f)
    if (!p) { this.unfollow(); return }
    this.track(p)
  }

  // --- the overlay -----------------------------------------------------------

  /** After every grid paint: put the layer back (the paint replaced its siblings). */
  private attach(): void {
    const sizer = this.host.grid.sizerEl
    if (this.layer.parentNode !== sizer || sizer.lastChild !== this.layer) sizer.appendChild(this.layer)
    this.draw()
  }

  private draw(): void {
    const grid = this.host.grid
    const sheet = grid.showingId()
    const key = `${sheet}|${this.gen}|${grid.frozenAt()}`
    if (key === this.drawnKey) return
    this.drawnKey = key
    this.layer.textContent = ''
    for (const p of this.peers()) {
      if (p.sheet !== sheet || !p.sel) continue
      const color = presenceColor(p.color)
      if (!color) continue
      let rects
      try { rects = grid.presenceRects(p.sel) } catch { rects = null }
      if (!rects || rects.box.width <= 2 || rects.box.height <= 2) continue // (under the frozen panes)
      const box = el('div', 'dx-peer-box')
      box.dataset.actor = p.actor
      box.style.setProperty('--peer', color)
      place(box, rects.box)
      const cur = el('div', 'dx-peer-cur')
      cur.dataset.actor = p.actor
      cur.style.setProperty('--peer', color)
      place(cur, rects.cur)
      // the flag sits ABOVE the cursor cell, and inside it when that would
      // be clipped by the top of the sheet
      const flag = el('span', 'dx-peer-flag', named(p))
      if (rects.cur.top < 16) flag.classList.add('below')
      cur.append(flag)
      this.layer.append(box, ...(rects.cur.width > 2 && rects.cur.height > 2 ? [cur] : []))
    }
  }

  // --- the avatar strip ------------------------------------------------------

  /** The avatar buttons, KEYED BY ACTOR and updated in place. The session
   *  emits on every heartbeat and every throttled peer move, so rebuilding the
   *  strip would drop keyboard focus every few seconds and swallow a click
   *  whose mouseup lands on a freshly built node (click-to-follow failing
   *  exactly while the person you want to follow is moving). Buttons are
   *  added only on join and removed only on leave. */
  private avatarEls = new Map<string, HTMLButtonElement>()
  private moreEl: HTMLElement | null = null

  private avatarFor(actor: string): HTMLButtonElement {
    let b = this.avatarEls.get(actor)
    if (b) return b
    b = document.createElement('button')
    b.type = 'button'
    b.className = 'dx-peer-av'
    b.dataset.actor = actor
    b.addEventListener('click', () => {
      if (this.following === actor) this.unfollow()
      else this.follow(actor)
    })
    this.avatarEls.set(actor, b)
    return b
  }

  private drawAvatars(): void {
    const peers = this.peers()
    this.avatars.hidden = peers.length === 0
    const shown = peers.slice(0, MAX_AVATARS)
    const keep = new Set(shown.map((p) => p.actor))
    for (const [actor, b] of this.avatarEls) {
      if (!keep.has(actor)) { b.remove(); this.avatarEls.delete(actor) }
    }
    const want: HTMLElement[] = []
    for (const p of shown) {
      const b = this.avatarFor(p.actor)
      setText(b, initial(named(p)))
      const color = presenceColor(p.color)
      if (color) b.style.setProperty('--peer', color)
      else b.style.removeProperty('--peer')
      const label = t('Follow {name}', { name: named(p) })
      if (b.title !== label) b.title = label
      setAttr(b, 'aria-label', label)
      setAttr(b, 'aria-pressed', String(this.following === p.actor))
      want.push(b)
    }
    if (peers.length > MAX_AVATARS) {
      this.moreEl ??= el('span', 'dx-peer-more')
      setText(this.moreEl, `+${peers.length - MAX_AVATARS}`)
      want.push(this.moreEl)
    } else if (this.moreEl) {
      this.moreEl.remove()
      this.moreEl = null
    }
    // touch the DOM order only when it differs: moving a node blurs it
    const cur = [...this.avatars.children]
    if (cur.length !== want.length || want.some((n, i) => cur[i] !== n)) {
      want.forEach((n, i) => {
        if (this.avatars.children[i] !== n) this.avatars.insertBefore(n, this.avatars.children[i] ?? null)
      })
    }
  }

  // --- the sheet tabs --------------------------------------------------------

  /** The strip is rebuilt whole by tabs.ts; re-decorate whenever it is. */
  private watchTabs(): void {
    const strip = document.querySelector('.dx-tab-strip')
    if (!strip || typeof MutationObserver === 'undefined') return
    // childList only: the dots go INSIDE the tabs, which this does not observe,
    // so decorating can never re-trigger it
    this.tabObs = new MutationObserver(() => this.drawTabs())
    this.tabObs.observe(strip, { childList: true })
  }

  private drawTabs(): void {
    if (!this.tabObs) this.watchTabs()
    const by = new Map<string, Peer[]>()
    for (const p of this.peers()) {
      if (!p.sheet) continue
      const list = by.get(p.sheet) ?? []
      list.push(p)
      by.set(p.sheet, list)
    }
    for (const tab of document.querySelectorAll<HTMLElement>('.dx-tab[data-sheet]')) {
      tab.querySelector('.dx-tab-peers')?.remove()
      const here = by.get(tab.dataset.sheet ?? '')
      if (!here?.length) continue
      const dots = el('span', 'dx-tab-peers')
      dots.title = here.map(named).join(', ')
      for (const p of here.slice(0, MAX_TAB_DOTS)) {
        const d = el('span', 'dx-tab-peer')
        const color = presenceColor(p.color)
        if (color) d.style.setProperty('--peer', color)
        dots.append(d)
      }
      if (here.length > MAX_TAB_DOTS) dots.append(el('span', 'dx-tab-peer-more', `+${here.length - MAX_TAB_DOTS}`))
      tab.append(dots)
    }
  }

  // --- follow ----------------------------------------------------------------

  private scroller(): HTMLElement | null { return this.host.grid.sizerEl.closest<HTMLElement>('.dg-scroll') }

  /** Who this reader is following, if anyone (the rig's question). */
  followingActor(): string | null { return this.following }

  follow(actor: string): void {
    const p = this.peers().find((x) => x.actor === actor)
    if (!p) return
    this.following = actor
    this.followedAt = ''
    // the scroller wears the peer's colour while you follow — the cue that
    // the view is not yours until you move
    const sc = this.scroller()
    const color = presenceColor(p.color)
    if (sc) {
      sc.classList.add('dx-following')
      if (color) sc.style.setProperty('--follow', color)
    }
    this.drawAvatars()
    this.host.toast(t('Following {name} — click or type to stop', { name: named(p) }))
    this.track(p)
  }

  unfollow(): void {
    if (!this.following) return
    this.following = null
    this.followedAt = ''
    this.scroller()?.classList.remove('dx-following')
    this.drawAvatars()
  }

  /** Go where the followed peer is — only when that changed, so a heartbeat
   *  that repeats the same place does not yank the view back. */
  private track(p: Peer): void {
    const at = `${p.sheet}|${p.sel ? JSON.stringify(p.sel) : ''}`
    if (at === this.followedAt) return
    this.followedAt = at
    const grid = this.host.grid
    if (p.sheet && p.sheet !== grid.showingId() && this.host.store.doc.sheets.some((s) => s.id === p.sheet)) {
      this.host.goToSheet(p.sheet)
    }
    if (p.sel && p.sheet === grid.showingId()) grid.revealPresence(p.sel)
  }
}

function setText(n: HTMLElement, text: string): void {
  if (n.textContent !== text) n.textContent = text
}
function setAttr(n: HTMLElement, name: string, value: string): void {
  if (n.getAttribute(name) !== value) n.setAttribute(name, value)
}

function place(n: HTMLElement, r: { left: number; top: number; width: number; height: number }): void {
  n.style.left = `${r.left}px`
  n.style.top = `${r.top}px`
  n.style.width = `${r.width}px`
  n.style.height = `${r.height}px`
}

export function mountPresence(host: PresenceHost): PresenceUi {
  return new PresenceUi(host)
}
