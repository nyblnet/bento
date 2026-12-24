// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Present results: the summary shown to a room, one question per slide, in
// the spirit of slides' present mode. Opened from Results; it reads the same
// document, the same filter and the same charts (charts.ts), drawn large.
//
// Rules this module holds:
//
//   1. A RESPONSE IS A STRANGER'S DATA, on a projector too. Every label and
//      every answer is textContent; the text wall clips each answer.
//   2. TEST RESPONSES NEVER REACH THE ROOM. The Results filter applies, with
//      `tests` forced off, whatever the owner ticked on Results.
//   3. IT IMPORTS NOTHING ITSELF. A paste or a drop while presenting is handed
//      to Results' own import (which hands it to the host, which owns the
//      key); the slide redraws on the store's 'doc' event like Results does.
//   4. MOTION IS DECORATION. A live update moves the columns from their old
//      heights only when the reader allows motion, and the numbers on screen
//      are right before, during and without it.
//   5. THE KEYS ARE SLIDES' KEYS. Right / Space / PageDown next, Left / PageUp
//      back (the arrows mirrored right to left), Home / End, Esc leaves and
//      gives focus back to the button that opened it. No single-letter keys.
//   6. A ROOM IS NOT THE OWNER. Email and phone answers are contact details
//      a respondent gave the owner, not the audience: their slide shows the
//      count and never the answers.
//   7. NO CODE IS DROPPED. Pastes and drops are handed on one at a time, in
//      the order they came, so codes pasted in quick succession all count.

import { t } from './i18n.ts'
import { OTHER_ID, questions, type Item } from './model.ts'
import { counted, summarize } from './results.ts'
import { headingOf } from './heading.ts'
import { columns, heatmap, slotClass, stacked } from './charts.ts'
import type { ItemSummary, OptionCount, ResultsFilter } from './contract.ts'
import type { Store } from './store.ts'

/** Answers on the text wall, newest first. */
export const WALL_MAX = 12
/** Characters of one answer on the wall; the rest is cut with an ellipsis. */
export const WALL_CHARS = 180
/** Room the presentation's larger chart labels take, in px. */
const PAD_TOP = 18
const PAD_FOOT = 16

export interface PresentOpts {
  store: Store
  /** The filter Results shows now (rule 2 forces tests off). */
  filter(): ResultsFilter
  /** Hand pasted or dropped responses to Results' import; resolves to the
   *  line Results reported ("Added 1."). */
  ingest(texts: string[], files: File[]): Promise<string>
  /** Where focus goes when the presentation ends. */
  opener: HTMLElement
  onClose?(): void
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

const fmt = (n: number): string => n.toLocaleString(undefined, { maximumFractionDigits: 2 })
const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s)

/** The fixed rows results.ts names in English, in the reader's language. */
function countLabel(item: Item, c: OptionCount): string {
  if (item.type === 'yesno') return c.id === 'yes' ? t('Yes') : t('No')
  if (item.type === 'consent') return t('Agreed')
  return c.id === OTHER_ID ? t('Other') : c.label
}

const CATEGORICAL: readonly Item['type'][] = ['choice', 'dropdown', 'yesno', 'multi', 'consent']
/** Rule 6: answers that are contact details stay off the screen. */
export const PRIVATE_TYPES: readonly Item['type'][] = ['email', 'phone']

/** Open the presentation over the page. Returns the function that closes it. */
export function openPresent(o: PresentOpts): () => void {
  const store = o.store
  let at = 0
  let hidden = false
  let closed = false
  let wentFullscreen = false
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')

  const overlay = h('div', 'fm-pr')
  overlay.dataset.present = ''
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-modal', 'true')
  overlay.setAttribute('aria-label', t('Present results'))
  overlay.dir = getComputedStyle(o.opener).direction

  const stage = h('div', 'fm-pr-stage')
  stage.tabIndex = -1
  const status = h('p', 'fm-pr-status')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')

  const bar = h('div', 'fm-pr-bar')
  const btn = (text: string, k: string): HTMLButtonElement => {
    const b = h('button', 'fm-pr-btn', text)
    b.type = 'button'
    b.dataset.k = k
    return b
  }
  const prevBtn = btn(t('Previous'), 'pr-prev')
  const nextBtn = btn(t('Next'), 'pr-next')
  const pos = h('span', 'fm-pr-pos')
  pos.setAttribute('aria-live', 'polite')
  const hideBtn = btn(t('Hide answers'), 'pr-hide')
  hideBtn.setAttribute('aria-pressed', 'false')
  const exitBtn = btn(t('Exit'), 'pr-exit')
  const nav = h('div', 'fm-pr-nav')
  nav.append(prevBtn, pos, nextBtn)
  bar.append(status, nav, hideBtn, exitBtn)
  overlay.append(stage, bar)

  prevBtn.addEventListener('click', () => go(at - 1))
  nextBtn.addEventListener('click', () => go(at + 1))
  hideBtn.addEventListener('click', () => {
    hidden = !hidden
    paint()
  })
  exitBtn.addEventListener('click', () => close())

  // ───────────────────────────────────────────────────────────── slides

  const filter = (): ResultsFilter => ({ ...o.filter(), tests: false })
  /** 'title', then one question id per slide */
  const slideIds = (): string[] => ['title', ...questions(store.doc).filter((q) => q.type !== 'hidden').map((q) => q.id)]

  function titleSlide(): HTMLElement {
    const n = counted(store.doc, filter()).length
    const s = h('section', 'fm-pr-slide fm-pr-title')
    const title = h('h2', 'fm-pr-h', store.doc.title.trim() || t('Untitled form'))
    title.dir = 'auto'
    const big = h('p', 'fm-pr-big')
    big.append(h('span', 'fm-pr-num', fmt(n)), h('span', 'fm-pr-unit', n === 1 ? t('response') : t('responses')))
    big.dataset.n = String(n)
    s.append(
      title, big,
      h('p', 'fm-pr-seal', t('Answers are sealed: only this file can read them.')),
      h('p', 'fm-pr-hint', t('Paste or drop response codes at any time to add them.')),
    )
    return s
  }

  /** The chart for one question, at presentation size. */
  function body(s: ItemSummary): HTMLElement {
    const box = h('div', 'fm-pr-body')
    const type = s.item.type
    const tall = Math.round(Math.max(160, Math.min(520, innerHeight * 0.46)))
    const rtl = overlay.dir === 'rtl' || getComputedStyle(overlay).direction === 'rtl'
    const chart = (svg: SVGSVGElement): void => {
      // the page's slim cap on a few columns is for a page, not a screen
      svg.style.maxWidth = ''
      // the labels are drawn larger here than the page's: give them room
      // above the tallest count and under the baseline
      const H = Number(svg.getAttribute('height')) || tall
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g')
      g.setAttribute('transform', `translate(0 ${PAD_TOP})`)
      g.append(...svg.childNodes)
      for (const tick of g.querySelectorAll('.fm-ch-tick')) tick.setAttribute('y', String(H - 6 + PAD_FOOT))
      svg.append(g)
      svg.setAttribute('height', String(H + PAD_TOP + PAD_FOOT))
      const wrap = h('div', 'fm-pr-chart')
      wrap.append(svg)
      box.append(wrap)
    }
    if (typeof s.mean === 'number' && !s.nps) {
      box.append(h('p', 'fm-pr-stat', t('Mean {mean} · Median {median}', { mean: fmt(s.mean), median: fmt(s.median ?? s.mean) })))
    }
    if (s.nps) {
      const n = s.nps
      const all = n.promoters + n.passives + n.detractors
      const share = (x: number): number => (all ? Math.round((x / all) * 100) : 0)
      const score = Math.round(n.score)
      const head = h('p', 'fm-pr-nps')
      head.append(h('span', 'fm-pr-num', score > 0 ? `+${score}` : score < 0 ? `\u2212${-score}` : '0'), h('span', 'fm-pr-unit', t('Net Promoter Score')))
      const parts = [
        { n: n.detractors, cls: 'fm-nps-d', text: t('Detractors (0–6): {n} ({share}%)', { n: n.detractors, share: share(n.detractors) }) },
        { n: n.passives, cls: 'fm-nps-p', text: t('Passives (7–8): {n} ({share}%)', { n: n.passives, share: share(n.passives) }) },
        { n: n.promoters, cls: 'fm-nps-g', text: t('Promoters (9–10): {n} ({share}%)', { n: n.promoters, share: share(n.promoters) }) },
      ]
      const strip = stacked(parts.map((p) => ({ n: p.n, cls: p.cls, tip: p.text })), { rtl })
      strip.setAttribute('height', '32')
      for (const r of strip.querySelectorAll('rect')) { r.setAttribute('height', '32'); r.setAttribute('rx', '6') }
      const wrap = h('div', 'fm-pr-chart fm-pr-strip')
      wrap.append(strip)
      const key = h('ul', 'fm-pr-key')
      for (const p of parts) {
        const li = h('li')
        const dot = h('span', `fm-pr-dot ${p.cls}`)
        dot.setAttribute('aria-hidden', 'true')
        li.append(dot, p.text)
        key.append(li)
      }
      box.append(head, wrap, key)
      return box
    }
    if (s.counts?.length) {
      const cat = CATEGORICAL.includes(type)
      const total = s.answered
      chart(columns(s.counts.map((c, i) => {
        const label = countLabel(s.item, c)
        const share = total ? Math.round((c.n / total) * 100) : 0
        return { n: c.n, label, tip: t('{n} ({share}%)', { n: c.n, share }), cls: cat ? slotClass(i) : undefined }
      }), { height: tall, ticks: 'all', rtl, label: s.counts.map((c) => `${countLabel(s.item, c)}: ${c.n}`).join(', ') }))
    }
    if (s.bins?.length) {
      const range = (b: { lo: number; hi: number }): string => (b.lo === b.hi ? fmt(b.lo) : `${fmt(b.lo)}–${fmt(b.hi)}`)
      chart(columns(s.bins.map((b) => ({ n: b.n, label: range(b) })), {
        height: tall, rtl, label: s.bins.map((b) => t('{range}: {n}', { range: range(b), n: b.n })).join(', '),
      }))
    }
    if (s.ranks?.length) {
      const list = h('ol', 'fm-pr-ranks')
      const k = Math.max(1, s.item.options?.length ?? 1)
      for (const r of s.ranks) {
        const li = h('li')
        const name = h('span', 'fm-pr-rank-name', r.label)
        name.dir = 'auto'
        const track = h('span', 'fm-pr-track')
        track.setAttribute('aria-hidden', 'true')
        const fill = h('span', 'fm-pr-fill')
        fill.style.width = `${Math.max(4, Math.round(((k - r.mean + 1) / k) * 100))}%`
        track.append(fill)
        li.append(name, track, h('span', 'fm-pr-rank-n', t('(average {n})', { n: fmt(r.mean) })))
        list.append(li)
      }
      box.append(list)
    }
    if (s.rows?.length && s.item.options?.length) {
      const wrap = h('div', 'fm-pr-heat')
      const table = heatmap(s.rows.map((r) => r.label), s.item.options.map((x) => x.label), s.rows.map((r) => r.counts.map((c) => c.n)))
      // here the grid is the only telling of the numbers (charts.ts rule 2)
      table.removeAttribute('aria-hidden')
      wrap.append(table)
      box.append(wrap)
    }
    if (PRIVATE_TYPES.includes(type)) {
      box.append(h('p', 'fm-pr-veil fm-pr-private', t('Contact details are not shown to the room.')))
      return box
    }
    if (type === 'signature' || type === 'file') {
      box.append(h('p', 'fm-pr-veil fm-pr-private', t('Signatures and files are not shown to the room.')))
      return box
    }
    const texts = s.texts?.length ? s.texts : s.otherTexts
    if (texts?.length) {
      const wall = h('ul', 'fm-pr-wall')
      for (const text of texts.slice(0, WALL_MAX)) {
        const li = h('li', 'fm-pr-card', clip(text, WALL_CHARS))
        li.dir = 'auto'
        li.title = text.length > WALL_CHARS ? clip(text, 2000) : ''
        wall.append(li)
      }
      box.append(wall)
      if (texts.length > WALL_MAX) box.append(h('p', 'fm-pr-hint', t('The newest {shown} of {n}.', { shown: WALL_MAX, n: texts.length })))
    }
    return box
  }

  function questionSlide(id: string, i: number, n: number): HTMLElement {
    const s = summarize(store.doc, filter()).find((x) => x.item.id === id)
    const sec = h('section', 'fm-pr-slide')
    if (!s) return sec
    const head = h('h2', 'fm-pr-h', headingOf(store.doc, s.item, t('Untitled question')))
    head.dir = 'auto'
    const count = h('p', 'fm-pr-count')
    count.dataset.n = String(s.answered)
    count.append(h('span', 'fm-pr-num', fmt(s.answered)), h('span', 'fm-pr-unit', s.answered === 1 ? t('answer') : t('answers')))
    sec.append(h('p', 'fm-pr-kicker', t('Question {n} of {m}', { n: i, m: n })), head, count)
    if (hidden) sec.append(h('p', 'fm-pr-veil', t('Answers are hidden.')))
    else if (!s.answered) sec.append(h('p', 'fm-pr-veil', t('No answers yet.')))
    else sec.append(body(s))
    return sec
  }

  // ───────────────────────────────────────────────────────────── painting

  /** The cards on the wall now, so a live redraw can bring the new ones in. */
  const cardsNow = (): Set<string> => new Set([...stage.querySelectorAll('.fm-pr-card')].map((c) => c.textContent ?? ''))

  /** Heights of the columns on screen now, so a live redraw can grow them. */
  function heights(): number[] {
    return [...stage.querySelectorAll<SVGRectElement>('.fm-ch-col')].map((g) => {
      const bar = g.querySelector<SVGRectElement>('.fm-ch-bar')
      return bar ? Number(bar.getAttribute('height')) || 0 : 0
    })
  }

  function paint(live = false): void {
    const ids = slideIds()
    at = Math.max(0, Math.min(ids.length - 1, at))
    const before = live ? heights() : []
    const oldCards = live ? cardsNow() : new Set<string>()
    const oldN = live ? stage.querySelector<HTMLElement>('[data-n]')?.dataset.n : undefined
    const slide = ids[at] === 'title' ? titleSlide() : questionSlide(ids[at], at, ids.length - 1)
    stage.replaceChildren(slide)
    pos.textContent = t('{n} / {m}', { n: at + 1, m: ids.length })
    stage.setAttribute('aria-label', t('Slide {n} of {m}', { n: at + 1, m: ids.length }))
    // a button about to switch off hands its focus to its twin
    const lost = document.activeElement
    prevBtn.disabled = at === 0
    nextBtn.disabled = at === ids.length - 1
    if (lost === prevBtn && prevBtn.disabled) nextBtn.focus()
    if (lost === nextBtn && nextBtn.disabled) prevBtn.focus()
    hideBtn.setAttribute('aria-pressed', String(hidden))
    hideBtn.textContent = hidden ? t('Show answers') : t('Hide answers')
    if (live) animate(before, oldN, oldCards)
  }

  /** Rule 4: grow the columns from where they were, and mark a changed count. */
  function animate(before: number[], oldN: string | undefined, oldCards: Set<string>): void {
    const num = stage.querySelector<HTMLElement>('[data-n]')
    const changed = !!num && oldN !== undefined && num.dataset.n !== oldN
    if (changed) num.classList.add('fm-pr-bump')
    // the wall turns over: a new answer comes in at the head, the oldest leaves
    const fresh = oldCards.size ? [...stage.querySelectorAll<HTMLElement>('.fm-pr-card')].filter((c) => !oldCards.has(c.textContent ?? '')) : []
    for (const c of fresh) c.classList.add('fm-pr-new')
    if (reduce.matches || typeof Element.prototype.animate !== 'function') return
    if (changed) num.querySelector('.fm-pr-num')?.animate([{ transform: 'scale(1.25)' }, { transform: 'scale(1)' }], { duration: 420, easing: 'ease-out' })
    const after = [...stage.querySelectorAll<SVGRectElement>('.fm-ch-col')]
    after.forEach((g, i) => {
      const bar = g.querySelector<SVGRectElement>('.fm-ch-bar')
      if (!bar) return
      const h1 = Number(bar.getAttribute('height')) || 0
      const h0 = before[i] ?? 0
      if (!h1 || Math.abs(h1 - h0) < 0.5) return
      bar.animate([{ transform: `scaleY(${h0 / h1})` }, { transform: 'scaleY(1)' }], { duration: 480, easing: 'cubic-bezier(.2,.8,.2,1)' })
    })
    for (const c of fresh) c.animate([{ opacity: 0, transform: 'translateY(-0.6em)' }, { opacity: 1, transform: 'none' }], { duration: 360, easing: 'ease-out' })
  }

  function go(i: number): void {
    const n = slideIds().length
    const to = Math.max(0, Math.min(n - 1, i))
    if (to === at) return
    at = to
    paint()
  }

  // ───────────────────────────────────────────────────────────── input

  const fields = (x: EventTarget | null): boolean =>
    x instanceof HTMLInputElement || x instanceof HTMLTextAreaElement || x instanceof HTMLSelectElement ||
    (x instanceof HTMLElement && x.isContentEditable)

  const onKey = (e: KeyboardEvent): void => {
    if (closed || e.altKey || e.ctrlKey || e.metaKey) return
    if (fields(e.target)) return
    const onButton = e.target instanceof HTMLButtonElement && overlay.contains(e.target)
    const rtl = getComputedStyle(overlay).direction === 'rtl'
    const k = e.key
    let to: number | null = null
    if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return }
    if (k === 'Tab') { trap(e); return }
    if (k === 'ArrowRight') to = at + (rtl ? -1 : 1)
    else if (k === 'ArrowLeft') to = at + (rtl ? 1 : -1)
    else if (k === 'PageDown' || (k === ' ' && !onButton)) to = at + 1
    else if (k === 'PageUp') to = at - 1
    else if (k === 'Home') to = 0
    else if (k === 'End') to = slideIds().length - 1
    else return
    e.preventDefault()
    e.stopPropagation()
    go(to)
  }

  /** Tab stays inside the presentation. */
  function trap(e: KeyboardEvent): void {
    const stops = [...overlay.querySelectorAll<HTMLElement>('button:not(:disabled)')]
    if (!stops.length) return
    const first = stops[0], last = stops[stops.length - 1]
    const a = document.activeElement
    if (e.shiftKey && (a === first || !overlay.contains(a) || a === stage)) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && (a === last || !overlay.contains(a))) { e.preventDefault(); first.focus() }
  }

  // rule 7: one hand-off at a time, in order
  let queue: Promise<unknown> = Promise.resolve()
  const ingest = (texts: string[], files: File[]): void => {
    status.textContent = t('Opening…')
    queue = queue
      .then(() => (closed ? '' : o.ingest(texts, files)))
      .then((line) => { if (!closed && line) status.textContent = line }, () => { /* Results reported it */ })
  }

  // Rule 3: a paste anywhere while presenting is an import. Capture, so the
  // Results view under the presentation does not take the same paste again.
  const onPaste = (e: ClipboardEvent): void => {
    if (closed || fields(e.target)) return
    e.stopPropagation()
    const files = [...(e.clipboardData?.files ?? [])]
    const text = e.clipboardData?.getData('text/plain') ?? ''
    if (files.length) { e.preventDefault(); ingest([], files) }
    else if (text.trim()) { e.preventDefault(); ingest([text], []) }
  }

  const carries = (dt: DataTransfer | null): boolean =>
    !!dt && [...dt.types].some((x) => x === 'Files' || x === 'text/plain')
  overlay.addEventListener('dragover', (e) => {
    if (!carries(e.dataTransfer)) return
    e.preventDefault()
    overlay.classList.add('fm-pr-drop')
  })
  overlay.addEventListener('dragleave', (e) => {
    if (!(e.relatedTarget instanceof Node) || !overlay.contains(e.relatedTarget)) overlay.classList.remove('fm-pr-drop')
  })
  overlay.addEventListener('drop', (e) => {
    if (!carries(e.dataTransfer)) return
    e.preventDefault()
    e.stopPropagation()
    overlay.classList.remove('fm-pr-drop')
    const files = [...(e.dataTransfer?.files ?? [])]
    const text = e.dataTransfer?.getData('text/plain') ?? ''
    if (files.length) ingest([], files)
    else if (text.trim()) ingest([text], [])
  })

  const onDoc = (): void => { if (!closed) paint(true) }
  const off = store.on('doc', onDoc)
  let resizeTimer = 0
  const onResize = (): void => {
    clearTimeout(resizeTimer)
    resizeTimer = window.setTimeout(() => { if (!closed) paint() }, 120)
  }

  // THE PAGE goes fullscreen, never the overlay: an element removed while the
  // browser is still entering can leave the window fullscreen with nothing to
  // exit (measured in Chromium's headless shell, Esc right after opening; not
  // confirmed in a windowed browser).
  const screen = document.documentElement
  const leaveFullscreen = (): void => {
    if (document.fullscreenElement === screen) document.exitFullscreen().catch(() => { /* already out */ })
  }

  // leaving fullscreen by the browser's own way (its Esc, its UI) ends the
  // show, as in slides; it never drops into a half-state
  const onFs = (): void => {
    if (document.fullscreenElement === screen) wentFullscreen = true
    else if (wentFullscreen && !closed) close()
  }

  function close(): void {
    if (closed) return
    closed = true
    off()
    clearTimeout(resizeTimer)
    document.removeEventListener('keydown', onKey, true)
    document.removeEventListener('paste', onPaste, true)
    document.removeEventListener('fullscreenchange', onFs)
    window.removeEventListener('resize', onResize)
    if (wentFullscreen) leaveFullscreen()
    overlay.remove()
    document.documentElement.classList.remove('fm-presenting')
    if (o.opener.isConnected) o.opener.focus()
    o.onClose?.()
  }

  document.addEventListener('keydown', onKey, true)
  document.addEventListener('paste', onPaste, true)
  document.addEventListener('fullscreenchange', onFs)
  window.addEventListener('resize', onResize)
  document.documentElement.classList.add('fm-presenting')
  document.body.append(overlay)
  paint()
  stage.focus()
  // the Fullscreen API when the page may use it; else the overlay already
  // fills the window. The answer can come after the show was left: then the
  // window is given back, unless another show has started since.
  if (!document.fullscreenElement && document.fullscreenEnabled && typeof screen.requestFullscreen === 'function') {
    screen.requestFullscreen({ navigationUI: 'hide' }).then(() => {
      if (!closed) wentFullscreen = true
      else if (!screen.classList.contains('fm-presenting')) leaveFullscreen()
    }).catch(() => { /* a full-window overlay it stays */ })
  }
  return close
}
