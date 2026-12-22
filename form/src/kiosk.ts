// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Kiosk mode: what a collector needs on a shared device at an event, a clinic
// or in the field. A start screen, an idle warning that clears an unfinished
// form, a countdown back to the start once a response is kept, and a full
// screen button. The collector (main.ts) decides WHEN; this module draws.
//
// Rules this module holds:
//
//   1. IT NEVER TOUCHES ANSWERS OR SAVES. Clearing an unfinished form is the
//      host's onExpire; whether the next person may start is the host's
//      canStart. Nothing here keeps, seals or stores anything.
//   2. EVERY TIMER IS A DEADLINE. A countdown reads the clock on each tick, so a
//      throttled or sleeping tab catches up instead of running slow.
//   3. NOTHING IS PARSED AS MARKUP. The title and description are the author's
//      words and reach the page through textContent only.

import { t } from './i18n.ts'
import type { FormDoc } from './model.ts'
import { applyTheme } from './theme.ts'

/** How long "Are you still there?" waits before the form clears itself. */
export const IDLE_GRACE_S = 30

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

export interface Countdown { stop(): void }

/** Call `show(n)` with the whole seconds left, now and every second, then
 *  `done()` once, at the deadline. */
export function countdown(seconds: number, show: (left: number) => void, done: () => void): Countdown {
  const end = Date.now() + seconds * 1000
  let over = false
  const tick = (): void => {
    if (over) return
    const left = Math.max(0, Math.ceil((end - Date.now()) / 1000))
    show(left)
    if (left > 0) return
    over = true
    window.clearInterval(timer)
    done()
  }
  const timer = window.setInterval(tick, 250)
  show(seconds)
  return { stop: () => { over = true; window.clearInterval(timer) } }
}

// ───────────────────────────────────────────────────────────── back to the start

export interface AutoReturn {
  /** the line to put on the confirmation: the countdown and "Start now" */
  el: HTMLElement
  /** true while the response is KEPT: the countdown runs (once, from the top);
   *  false stops it and hides the line */
  run(on: boolean): void
}

/** The countdown on a collector's confirmation, or null when the owner turned
 *  it off (no seconds) or the host cannot go back to the start. */
export function autoReturn(seconds: number | undefined, toStart: (() => void) | undefined): AutoReturn | null {
  if (!seconds || seconds <= 0 || !toStart) return null
  const el = h('div', 'fm-kiosk-back')
  el.dataset.kioskBack = ''
  el.hidden = true
  const words = h('span', 'fm-fill-mode')
  const now = h('button', 'fm-btn', t('Start now'))
  now.type = 'button'
  now.dataset.kioskNow = ''
  el.append(words, now)
  let tick: Countdown | null = null
  const off = (): void => { tick?.stop(); tick = null }
  now.addEventListener('click', () => { off(); toStart() })
  return {
    el,
    run(on) {
      el.hidden = !on
      if (!on) { off(); return }
      if (tick) return
      tick = countdown(seconds, (n) => {
        const s = t('Back to the start screen in {n} seconds.', { n })
        if (words.textContent !== s) words.textContent = s
      }, () => { tick = null; toStart() })
    },
  }
}

// ───────────────────────────────────────────────────────────── start screen

export interface StartOpts {
  doc: FormDoc
  /** responses on this device, as a count: they are unreadable here anyway */
  count(): number
  /** the next person may start (the last response is kept) */
  canStart(): boolean
  /** called whenever count() or canStart() may have changed; returns the unsubscribe */
  watch(fn: () => void): () => void
  start(): void
}

/** The screen a collector rests on between people. Returns the unmount. */
export function mountStart(root: HTMLElement, o: StartOpts): () => void {
  // fill mode's themed root and column (views.css), with the start screen as
  // its header card: the next person sees the form's own look from the start
  const themed = h('div', 'fm-fill')
  applyTheme(themed, o.doc.theme)
  const col = h('div', 'fm-fill-col')
  const box = h('div', 'fm-fill-head fm-kiosk-start')
  box.dataset.kioskStart = ''
  col.append(box)
  themed.append(col)
  const title = h('h1', 'fm-fill-title', o.doc.title.trim() || t('Untitled form'))
  title.dir = 'auto'
  box.append(title)
  if (o.doc.description) {
    const d = h('p', 'fm-fill-desc', o.doc.description)
    d.dir = 'auto'
    box.append(d)
  }
  const go = h('button', 'fm-btn fm-primary fm-kiosk-go', t('Start'))
  go.type = 'button'
  go.dataset.kioskGo = ''
  go.addEventListener('click', () => { if (o.canStart()) o.start() })
  const wait = h('p', 'fm-fill-mode')
  wait.setAttribute('role', 'status')
  const count = h('p', 'fm-kiosk-count')
  count.dataset.kioskCount = ''
  box.append(go, wait, count, h('p', 'fm-fill-mode', t("Your answers are sealed in this browser. Only the form's owner can open them.")))
  const update = (): void => {
    const ok = o.canStart()
    go.disabled = !ok
    const words = ok ? '' : t('The last response is not saved yet. The next person can start once it is.')
    if (wait.textContent !== words) wait.textContent = words
    count.textContent = t('Responses collected on this device: {n}', { n: o.count() })
  }
  const unwatch = o.watch(update)
  update()
  root.replaceChildren(themed)
  return () => { unwatch(); root.replaceChildren() }
}

// ───────────────────────────────────────────────────────────── idle warning

export interface IdleOpts {
  /** whole minutes without input before the warning; 0 = never */
  minutes: number
  /** whether an unfinished form is on the screen now */
  active(): boolean
  /** the page: activity anywhere in it counts, and it is what goes inert */
  page: HTMLElement
  /** the warning ran out: clear the form and go back to the start */
  expire(): void
}

export interface Idle {
  /** the warning is up */
  readonly warning: boolean
  /** forget any warning and start counting again (the screen changed) */
  reset(): void
}

const ACTIVITY = ['pointerdown', 'keydown', 'input', 'wheel', 'touchstart', 'scroll'] as const

/** Watch for a person who walked away from an unfinished form. */
export function watchIdle(o: IdleOpts): Idle {
  let timer: number | undefined
  let warn: { layer: HTMLElement; tick: Countdown; back: Element | null } | null = null

  const arm = (): void => {
    window.clearTimeout(timer)
    timer = undefined
    if (o.minutes > 0) timer = window.setTimeout(due, o.minutes * 60_000)
  }
  const due = (): void => {
    timer = undefined
    // not on an unfinished form (the start or the confirmation): look again later
    if (!o.active()) { arm(); return }
    show()
  }
  const hide = (): void => {
    if (!warn) return
    warn.tick.stop()
    warn.layer.remove()
    o.page.inert = false
    const back = warn.back
    warn = null
    if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true })
  }
  const show = (): void => {
    const layer = h('div', 'fm-kiosk-idle')
    layer.dataset.kioskIdle = ''
    const card = h('div', 'fm-kiosk-card')
    card.setAttribute('role', 'alertdialog')
    card.setAttribute('aria-modal', 'true')
    const head = h('h2', 'fm-fill-title', t('Are you still there?'))
    head.id = 'fm-kiosk-idle-h'
    const says = h('p', 'fm-kiosk-says')
    says.id = 'fm-kiosk-idle-d'
    card.setAttribute('aria-labelledby', head.id)
    card.setAttribute('aria-describedby', says.id)
    const num = h('p', 'fm-kiosk-num')
    num.setAttribute('aria-hidden', 'true')
    num.dataset.kioskLeft = ''
    const here = h('button', 'fm-btn fm-primary fm-kiosk-go', t("I'm still here"))
    here.type = 'button'
    here.dataset.kioskHere = ''
    here.addEventListener('click', () => { hide(); arm() })
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); hide(); arm() }
      // the only control: Tab stays on it
      if (e.key === 'Tab') { e.preventDefault(); here.focus() }
    })
    card.append(head, num, says, here)
    layer.append(card)
    const back = document.activeElement
    o.page.inert = true
    document.body.append(layer)
    const tick = countdown(IDLE_GRACE_S, (left) => {
      const n = String(left)
      if (num.textContent !== n) num.textContent = n
      const words = t('To keep these answers private, this form will be cleared in {n} seconds.', { n: left })
      if (says.textContent !== words) says.textContent = words
    }, () => {
      hide()
      o.expire()
      arm()
    })
    warn = { layer, tick, back }
    here.focus()
  }
  /** Input anywhere but the warning counts; the warning ends by its button only. */
  const seen = (e: Event): void => {
    if (warn) return
    if (e.target instanceof Node && !o.page.contains(e.target) && e.target !== document) return
    arm()
  }
  for (const k of ACTIVITY) window.addEventListener(k, seen, { capture: true, passive: true })
  arm()
  return {
    get warning() { return !!warn },
    reset: () => { hide(); arm() },
  }
}

// ───────────────────────────────────────────────────────────── full screen

/** Whether this browser lets the page take the whole screen. */
export const canFullscreen = (): boolean =>
  !!document.fullscreenEnabled && typeof document.documentElement.requestFullscreen === 'function'

export const isFullscreen = (): boolean => !!document.fullscreenElement

/** Enter or leave full screen. A refusal (no gesture, a policy) changes nothing. */
export async function toggleFullscreen(): Promise<void> {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen({ navigationUI: 'hide' })
  } catch { /* the browser said no: the page stays as it is */ }
}
