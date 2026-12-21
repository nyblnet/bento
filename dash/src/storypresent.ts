// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// STORY PRESENTER VIEW — the two-screen show, at parity with slides.
//
// slides' speaker view (slides/src/present.ts openSpeaker) is the reference:
// the presenter sees the current frame, the NEXT one, their notes, an elapsed
// timer and a counter; the room sees only the frame. Here the roles of the two
// windows are the other way round from slides, on purpose:
//
//   * THIS window becomes the presenter view. It already has the workbook, the
//     keyboard focus and the user's gesture.
//   * The AUDIENCE gets a pop-up — `window.open('', name)`, i.e. about:blank,
//     which inherits this document's origin even when the workbook was opened
//     from file:// (no URL is loaded, so nothing is fetched and nothing boots a
//     second app). The presenter OWNS that window's DOM directly, exactly as
//     slides owns its speaker window: one store, one renderer, no message
//     protocol to keep in step and no second copy of the document over there.
//
// THE NOTES NEVER CROSS. The audience document is built from a step's caption
// and highlight only; `notes` is read in exactly one place below (`paintNotes`)
// and it writes into THIS document. The browser rig asserts the audience
// window's whole HTML is free of the notes text.
//
// Same rules as story.ts: presenting mutates nothing, reduced motion is a
// viewer preference (and is honoured on both screens), and every piece of
// document content reaches the DOM through textContent.

import type { Story, StoryStep } from './model.ts'
import type { Store } from './store.ts'
import {
  createStage, paintCaption, reduceMotionNow, setMotionPref, sheetOf,
  storyKeyAction, toggleBlank, type StoryStage,
} from './story.ts'
import { t } from './i18n.ts'

export interface PresenterOpts {
  store: Store
  story: Story
  from?: number
  computed?: (sheetId: string) => Map<string, unknown[]> | undefined
  /** test seam: how the audience window is opened */
  openWindow?: () => Window | null
}

export interface StoryPresenter {
  close(): void
  next(): void
  prev(): void
  goTo(i: number): void
  readonly index: number
  /** the audience window, if one is open */
  readonly audience: Window | null
}

/** Window name: a second "Presenter view" re-uses the room's window, never stacks a new one. */
export const AUDIENCE_NAME = 'bento-dash-story-audience'

/** mm:ss, or h:mm:ss past the hour — the speaker-view timer format. */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0')
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

type Blank = '' | 'black' | 'white'

function el<K extends keyof HTMLElementTagNameMap>(d: Document, tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const n = d.createElement(tag)
  n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

/** The audience side: the frame, the caption, a blank-screen cover. Nothing else. */
interface Audience {
  win: Window
  stage: StoryStage
  capText: HTMLElement
  chips: HTMLElement
  blankEl: HTMLElement
  root: HTMLElement
  dispose(): void
}

export function openPresenterView(opts: PresenterOpts): StoryPresenter | null {
  const { store, story } = opts
  const steps = story.steps.filter((s) => sheetOf(store.doc, s.sheet))
  if (!steps.length) return null

  let index = Math.min(Math.max(opts.from ?? 0, 0), steps.length - 1)
  let reduce = reduceMotionNow()
  let blank: Blank = ''
  let closed = false
  let started = performance.now()

  // ---- the presenter view, in this document -------------------------------
  const d = document
  const root = el(d, 'div', 'ds-overlay ds-pv')
  root.tabIndex = -1
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-label', t('Presenter view'))

  const top = el(d, 'div', 'ds-pv-top')
  const timer = el(d, 'button', 'ds-btn ds-pv-timer', '00:00')
  timer.title = t('Elapsed time — click to reset')
  const count = el(d, 'span', 'ds-pv-count')
  const btn = (nav: string, glyph: string, title: string): HTMLButtonElement => {
    const b = el(d, 'button', 'ds-btn', glyph)
    b.dataset.nav = nav
    b.title = title
    b.setAttribute('aria-label', title)
    return b
  }
  const ctrls = el(d, 'div', 'ds-pv-ctrls')
  const audBtn = btn('audience', t('Audience window'), t('Open the audience window'))
  const blackBtn = btn('black', '■', t('Black screen (B)'))
  const whiteBtn = btn('white', '□', t('White screen (W)'))
  const motionBtn = btn('motion', '⏸', t('Reduced motion (M)'))
  ctrls.append(
    btn('first', '⇤', t('First step')), btn('prev', '‹', t('Previous')),
    btn('next', '›', t('Next')), btn('last', '⇥', t('Last step')),
    blackBtn, whiteBtn, motionBtn, audBtn, btn('close', '✕', t('Close (Esc)')),
  )
  const status = el(d, 'span', 'ds-pv-status')
  status.setAttribute('role', 'status')
  top.append(timer, count, ctrls, status)

  const main = el(d, 'div', 'ds-pv-main')
  const cur = el(d, 'section', 'ds-pv-cur')
  const curStageEl = el(d, 'div', 'ds-stage')
  const curCap = el(d, 'div', 'ds-caption')
  const curCapText = el(d, 'div', 'ds-cap-text')
  const curChips = el(d, 'div', 'ds-chips')
  curCap.append(curCapText, curChips)
  const curBlank = el(d, 'div', 'ds-pv-blanked')
  curBlank.hidden = true
  cur.append(curStageEl, curCap, curBlank)

  const side = el(d, 'aside', 'ds-pv-side')
  const nextWrap = el(d, 'div', 'ds-pv-next')
  const nextStageEl = el(d, 'div', 'ds-stage ds-pv-nextstage')
  const nextCap = el(d, 'div', 'ds-pv-nextcap')
  nextWrap.append(el(d, 'div', 'ds-pv-label', t('Next')), nextStageEl, nextCap)
  const notesWrap = el(d, 'div', 'ds-pv-noteswrap')
  const notesEl = el(d, 'div', 'ds-pv-notes')
  notesWrap.append(el(d, 'div', 'ds-pv-label', t('Speaker notes')), notesEl)
  side.append(nextWrap, notesWrap)
  main.append(cur, side)
  root.append(top, main)
  d.body.appendChild(root)
  root.classList.toggle('reduce-motion', reduce)

  const curStage = createStage(curStageEl, { store, computed: opts.computed, reduce: () => reduce })
  const nextStage = createStage(nextStageEl, { store, computed: opts.computed, live: false, reduce: () => true })

  // ---- the audience window --------------------------------------------------
  let aud: Audience | null = null

  const onKey = (e: KeyboardEvent) => {
    const act = storyKeyAction(e)
    if (!act) return
    // a key typed into a field is the field's (there are none today; cheap insurance)
    const tgt = e.target as HTMLElement | null
    if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA')) return
    e.preventDefault()
    e.stopPropagation()
    if (act === 'exit') close()
    else if (act === 'next') goTo(index + 1)
    else if (act === 'prev') goTo(index - 1)
    else if (act === 'first') goTo(0)
    else if (act === 'last') goTo(steps.length - 1)
    else if (act === 'black' || act === 'white') setBlank(toggleBlank(blank, act))
    else if (act === 'motion') toggleMotion()
  }

  const buildAudience = (win: Window): Audience => {
    const ad = win.document
    ad.title = `${store.doc.title || 'bento/dash'} — ${t('Audience')}`
    // The pop-up is about:blank; it needs this document's styles. Only <style>
    // elements: the single-file build inlines all CSS, and copying a <link>
    // would be a fetch.
    if (!ad.head.querySelector('style[data-ds-aud]')) {
      for (const st of d.querySelectorAll('style')) {
        const c = ad.importNode(st, true)
        c.setAttribute('data-ds-aud', '1')
        ad.head.appendChild(c)
      }
    }
    // Copy the theme hooks too, so `var(--accent)` resolves the same over there.
    ad.documentElement.className = d.documentElement.className
    for (const a of ['data-theme', 'lang', 'dir']) {
      const v = d.documentElement.getAttribute(a)
      if (v !== null) ad.documentElement.setAttribute(a, v)
    }
    ad.body.replaceChildren()
    ad.body.style.margin = '0'
    ad.body.style.background = '#0e1420'
    const r = el(ad, 'div', 'ds-overlay ds-aud')
    r.classList.toggle('reduce-motion', reduce)
    const stageEl = el(ad, 'div', 'ds-stage')
    const cap = el(ad, 'div', 'ds-caption')
    const capText = el(ad, 'div', 'ds-cap-text')
    const chips = el(ad, 'div', 'ds-chips')
    cap.append(capText, chips)
    const blankEl = el(ad, 'div', 'ds-blank')
    blankEl.hidden = true
    r.append(stageEl, cap, blankEl)
    ad.body.appendChild(r)
    // live: false — a live chart's tooltip would mount in THIS document
    const stage = createStage(stageEl, { store, computed: opts.computed, live: false, reduce: () => reduce })

    // Keys pressed while the audience window has focus (a clicker paired to
    // that screen, a presenter who clicked it) drive the same show.
    const onResize = () => stage.refresh()
    // Double-click is the audience screen's own gesture for full screen: a
    // request from the presenter's click would be refused (no activation there).
    const onDbl = () => {
      if (ad.fullscreenElement) void ad.exitFullscreen?.().catch(() => {})
      else void r.requestFullscreen?.().catch(() => {})
    }
    ad.addEventListener('keydown', onKey, true)
    win.addEventListener('resize', onResize)
    r.addEventListener('dblclick', onDbl)
    return {
      win, stage, capText, chips, blankEl, root: r,
      dispose: () => {
        stage.destroy()
        try {
          ad.removeEventListener('keydown', onKey, true)
          win.removeEventListener('resize', onResize)
          r.removeEventListener('dblclick', onDbl)
        } catch { /* window already gone */ }
      },
    }
  }

  const audienceOpen = (): boolean => !!aud && !aud.win.closed

  const openAudience = () => {
    if (audienceOpen()) { aud!.win.focus(); return }
    aud?.dispose()
    aud = null
    let win: Window | null = null
    try {
      win = opts.openWindow
        ? opts.openWindow()
        : window.open('', AUDIENCE_NAME, 'popup,width=1280,height=760')
    } catch { win = null }
    if (!win) {
      status.textContent = t('Pop-ups are blocked. Allow pop-ups for this file to open the audience window.')
      syncButtons()
      return
    }
    status.textContent = ''
    aud = buildAudience(win)
    paintAudience(false)
    syncButtons()
  }

  // ---- painting -------------------------------------------------------------

  const paintNotes = (step: StoryStep) => {
    const n = typeof step.notes === 'string' ? step.notes : ''
    notesEl.textContent = n || t('No notes for this step.')
    notesEl.classList.toggle('empty', !n)
  }

  const paintAudience = (animate: boolean) => {
    if (!audienceOpen()) return
    const step = steps[index]
    paintCaption(aud!.capText, aud!.chips, step)
    aud!.stage.show(step, animate)
    aud!.blankEl.hidden = !blank
    aud!.blankEl.dataset.blank = blank
    aud!.root.classList.toggle('reduce-motion', reduce)
  }

  const syncButtons = () => {
    blackBtn.setAttribute('aria-pressed', String(blank === 'black'))
    whiteBtn.setAttribute('aria-pressed', String(blank === 'white'))
    motionBtn.setAttribute('aria-pressed', String(reduce))
    audBtn.setAttribute('aria-pressed', String(audienceOpen()))
    curBlank.hidden = !blank
    curBlank.dataset.blank = blank
    curBlank.textContent = blank === 'black' ? t('The audience sees a black screen.') : blank === 'white' ? t('The audience sees a white screen.') : ''
  }

  const render = (animate: boolean) => {
    const step = steps[index]
    count.textContent = t('Step {n} of {total}', { n: index + 1, total: steps.length })
    paintCaption(curCapText, curChips, step)
    curStage.show(step, animate)
    const nx = steps[index + 1]
    if (nx) {
      nextStage.show(nx, false)
      nextCap.textContent = nx.caption ?? ''
      nextWrap.classList.remove('end')
    } else {
      nextStage.clear()
      nextStageEl.replaceChildren(el(d, 'div', 'ds-empty', t('End of story')))
      nextCap.textContent = ''
      nextWrap.classList.add('end')
    }
    paintNotes(step)
    paintAudience(animate)
    syncButtons()
  }

  const goTo = (i: number) => {
    if (closed) return
    const n = Math.min(Math.max(i, 0), steps.length - 1)
    if (n === index) return
    index = n
    render(true)
  }

  const setBlank = (b: Blank) => {
    blank = b
    if (audienceOpen()) {
      aud!.blankEl.hidden = !b
      aud!.blankEl.dataset.blank = b
    }
    syncButtons()
  }

  const toggleMotion = () => {
    reduce = !reduce
    setMotionPref(reduce)
    root.classList.toggle('reduce-motion', reduce)
    render(false)
  }

  root.addEventListener('click', (e) => {
    const nav = (e.target as HTMLElement).closest<HTMLElement>('[data-nav]')?.dataset.nav
    if (!nav) return
    if (nav === 'next') goTo(index + 1)
    else if (nav === 'prev') goTo(index - 1)
    else if (nav === 'first') goTo(0)
    else if (nav === 'last') goTo(steps.length - 1)
    else if (nav === 'black' || nav === 'white') setBlank(toggleBlank(blank, nav))
    else if (nav === 'motion') toggleMotion()
    else if (nav === 'audience') openAudience()
    else if (nav === 'close') close()
  })
  timer.addEventListener('click', () => { started = performance.now(); tick() })

  const tick = () => {
    timer.textContent = formatElapsed(performance.now() - started)
    // A window the presenter closed by hand: drop it, say so on the button.
    if (aud && aud.win.closed) { aud.dispose(); aud = null; syncButtons() }
  }
  const ticker = window.setInterval(tick, 1000)

  const onResize = () => { if (!closed) { curStage.refresh(); if (steps[index + 1]) nextStage.refresh() } }
  window.addEventListener('resize', onResize)
  d.addEventListener('keydown', onKey, true)
  const onUnload = () => close()
  window.addEventListener('pagehide', onUnload)

  function close(): void {
    if (closed) return
    closed = true
    window.clearInterval(ticker)
    curStage.destroy()
    nextStage.destroy()
    d.removeEventListener('keydown', onKey, true)
    window.removeEventListener('resize', onResize)
    window.removeEventListener('pagehide', onUnload)
    if (aud) {
      const w = aud.win
      aud.dispose()
      aud = null
      // We opened it, so we close it: an audience left showing the last step
      // after the presenter has gone back to the grid is a screen nobody owns.
      try { if (!w.closed) w.close() } catch { /* already gone */ }
    }
    root.remove()
  }

  render(false)
  // Open the room's window inside the gesture that opened this view.
  openAudience()
  root.focus()

  return {
    close,
    next: () => goTo(index + 1),
    prev: () => goTo(index - 1),
    goTo,
    get index() { return index },
    get audience() { return audienceOpen() ? aud!.win : null },
  }
}
