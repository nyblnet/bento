// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// bento/draw — Find on the canvas (⌘F / Ctrl+F while the canvas has focus).
//
// A small bar at the top right of the stage. Typing searches every label on
// every page (navigate.ts says how a label matches and in what order); the
// first match from the open page on is selected and shown. Enter and the
// down arrow go to the next one, Shift+Enter and the up arrow to the one
// before, across pages: the page is switched when the match is on another.
//
// RULES
//   - It never edits the drawing. It selects, switches the page and moves the
//     camera: all of that is the reader's view, none of it an undo step.
//   - The camera cuts to a match on another page (it is a different place),
//     and to one when motion is reduced or the tab cannot animate; otherwise
//     it glides there in a quarter of a second. navigate.ts findCamera keeps
//     the zoom readable: it zooms out for a match too big to see, in (to 0.8
//     at most) for a small one seen from far away, and otherwise only pans.
//   - The matches on the open page have a ring (Canvas.markFound).
//   - Escape closes the bar and returns the focus to the canvas, with the last
//     match still selected.
//   - On a large drawing, typing waits for a pause before it searches.
//   - Everything from the drawing reaches the screen as text (textContent).

import type { Canvas } from './canvas.ts'
import type { Store } from './store.ts'
import { isEdge, itemCount, itemOf, shapeBounds, type Box } from './model.ts'
import { between, findCamera, findMatches, firstFrom, type Cam, type Match } from './navigate.ts'
import { t } from './i18n.ts'

export interface FindHost {
  store: Store
  canvas: Canvas
  /** where the bar floats */
  stage: HTMLElement
  /** register words to say again when the language changes (main.ts `say`) */
  say: (fn: () => void) => void
  /** what floats over the canvas and can hide a match (the minimap) */
  covers?: () => HTMLElement[]
}

const icon = (body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
const ICON = {
  search: icon('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>'),
  up: icon('<path d="M6 15l6-6 6 6"/>'),
  down: icon('<path d="M6 9l6 6 6-6"/>'),
  close: icon('<path d="M6 6l12 12M18 6L6 18"/>'),
}

export interface Find {
  root: HTMLElement
  readonly isOpen: boolean
  open(): void
  close(): void
  /** go to the next match (or, with `back`, the one before) */
  step(back?: boolean): void
  /** the state, for scripts and the rig */
  state(): { query: string; matches: Match[]; index: number; count: string }
  /** search now for `q`, as typing it would after the pause */
  search(q: string): void
}

export function createFind(host: FindHost): Find {
  const { store, canvas, stage, say } = host
  const root = document.createElement('div')
  root.className = 'd-findbar'
  root.setAttribute('role', 'search')
  root.hidden = true
  const glass = document.createElement('span')
  glass.className = 'd-findico'
  glass.innerHTML = ICON.search // our own drawing
  const input = document.createElement('input')
  input.type = 'search'
  input.className = 'd-findq'
  input.dir = 'auto'
  input.spellcheck = false
  input.autocomplete = 'off'
  const count = document.createElement('span')
  count.className = 'd-findn'
  count.setAttribute('role', 'status')
  count.setAttribute('aria-live', 'polite')
  const btn = (ico: string, fn: () => void): HTMLButtonElement => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'd-btn'
    b.innerHTML = ico // our own drawing
    // a press must not take the focus from the field: typing goes on
    b.addEventListener('mousedown', (e) => e.preventDefault())
    b.addEventListener('click', fn)
    return b
  }
  const prev = btn(ICON.up, () => step(true))
  const next = btn(ICON.down, () => step(false))
  const shut = btn(ICON.close, () => close())
  root.append(glass, input, count, prev, next, shut)
  stage.append(root)
  const name = (b: HTMLElement, s: string): void => { b.title = s; b.setAttribute('aria-label', s) }
  let query = ''
  let matches: Match[] = []
  let index = -1
  /** the drawing changed since the matches were found */
  let stale = false
  let timer: ReturnType<typeof setTimeout> | undefined

  say(() => {
    root.setAttribute('aria-label', t('Find on the canvas'))
    input.placeholder = t('Find on the canvas')
    input.setAttribute('aria-label', t('Find on the canvas'))
    name(prev, t('Previous match (Shift+Enter)'))
    name(next, t('Next match (Enter)'))
    name(shut, t('Close (Esc)'))
    paintCount()
  })

  function paintCount(): void {
    if (!query.trim()) count.textContent = ''
    else if (!matches.length) count.textContent = t('No matches')
    else count.textContent = t('{i} of {n}', { i: String(index + 1), n: String(matches.length) })
    root.classList.toggle('d-none', !!query.trim() && !matches.length)
    prev.disabled = next.disabled = !matches.length
  }
  /** is the one match the one selected? */
  const shown = (): boolean => index >= 0 && store.pageId === matches[index].page && store.selection.has(matches[index].id)

  function mark(): void {
    if (root.hidden || !matches.length) { canvas.markFound(new Set()); return }
    const here = new Set<string>()
    for (const m of matches) if (m.page === store.pageId) here.add(m.id)
    canvas.markFound(here)
  }

  /** Find again from the text in the field. `move`: go to the first match. */
  function run(move: boolean): void {
    clearTimeout(timer)
    timer = undefined
    const was = index >= 0 ? matches[index] : null
    query = input.value
    matches = findMatches(store.doc, query)
    stale = false
    // after an edit, stay on the match we were on when it still matches
    const kept = was ? matches.findIndex((m) => m.id === was.id && m.page === was.page) : -1
    index = !move && kept >= 0 ? kept : firstFrom(matches, store.doc, store.pageId)
    if (move && index >= 0) go(index)
    else { paintCount(); mark() }
  }

  /** Search after a pause, longer for a larger drawing. */
  function queue(): void {
    clearTimeout(timer)
    const wait = itemCount(store.doc) > 2000 ? 160 : 60
    timer = setTimeout(() => run(true), wait)
  }

  function step(back = false): void {
    if (timer !== undefined || stale || input.value !== query) run(false)
    if (!matches.length) { paintCount(); return }
    // the first press shows the match the count already names
    if (!shown()) { go(Math.max(0, index)); return }
    go((index + (back ? -1 : 1) + matches.length) % matches.length)
  }

  function boxOf(id: string): Box | null {
    const it = itemOf(store.page, id)
    if (!it) return null
    if (isEdge(it)) return canvas.routeOf(it).box
    const b = shapeBounds(it)
    // a frame's name sits above it
    return it.kind === 'frame' ? { x: b.x, y: b.y - 26, w: b.w, h: b.h + 26 } : b
  }

  function go(i: number): void {
    index = i
    const m = matches[i]
    const away = m.page !== store.pageId
    if (away) store.openPage(m.page)
    store.select([m.id])
    place() // the selection's bar has just been painted for it
    const box = boxOf(m.id)
    if (box) look(box, away)
    paintCount()
    mark()
  }

  // ── the camera
  let glide = 0
  let gliding: Cam | null = null
  function look(box: Box, cut: boolean): void {
    cancelAnimationFrame(glide)
    gliding = null
    const W = canvas.root.clientWidth, H = canvas.root.clientHeight
    const bar = root.getBoundingClientRect()
    const top = root.hidden ? 0 : Math.max(0, bar.bottom - canvas.root.getBoundingClientRect().top) + 8
    const at = canvas.root.getBoundingClientRect()
    const cover = (host.covers?.() ?? []).filter((n) => !n.hidden).map((n) => {
      const r = n.getBoundingClientRect()
      return { x: r.left - at.left, y: r.top - at.top, w: r.width, h: r.height }
    })
    const to = findCamera(canvas.cam, W, H, box, { top, right: 8, bottom: 60, left: 8 }, canvas.small ? 0.001 : 0.05, cover)
    if (!to) return
    const still = cut || document.visibilityState !== 'visible' || matchMedia('(prefers-reduced-motion: reduce)').matches
    if (still) { canvas.setCamera(to); return }
    const from = { ...canvas.cam }
    const mid = { x: box.x + box.w / 2, y: box.y + box.h / 2 }
    const t0 = performance.now()
    const frame = (now: number): void => {
      // the person took the camera: let them have it
      if (gliding && (canvas.cam.x !== gliding.x || canvas.cam.y !== gliding.y || canvas.cam.z !== gliding.z)) { gliding = null; return }
      const k = (now - t0) / 240
      gliding = between(from, to, k, mid)
      canvas.setCamera(gliding)
      gliding = { ...canvas.cam }
      if (k < 1) glide = requestAnimationFrame(frame)
      else gliding = null
    }
    glide = requestAnimationFrame(frame)
  }

  input.addEventListener('input', queue)
  input.addEventListener('keydown', (e) => {
    // an input method's Enter and arrows choose its words, not a match
    if (e.isComposing || e.keyCode === 229) return
    const k = e.key
    if (k === 'Enter' || k === 'ArrowDown' || k === 'ArrowUp' || k === 'F3') {
      e.preventDefault()
      step(k === 'ArrowUp' || ((k === 'Enter' || k === 'F3') && e.shiftKey))
    } else if (k === 'Escape') {
      e.preventDefault()
      close()
    } else return
    e.stopPropagation()
  })

  store.on('doc', () => {
    if (root.hidden) return
    queuePlace()
    stale = true
    // the rings follow the edit; the count is found again on the next step
    clearTimeout(timer)
    timer = setTimeout(() => run(false), 200)
  })
  store.on('view', () => { if (!root.hidden) { mark(); queuePlace() } })

  /** Under the selection's bar while that is at the top and in the way,
   *  never over it. The number is ours, measured. */
  function place(): void {
    placing = 0
    if (root.hidden) return
    const p = stage.querySelector<HTMLElement>(':scope > .d-props')
    const s = stage.getBoundingClientRect()
    const b = root.getBoundingClientRect()
    let top = ''
    if (p && !p.hidden) {
      const a = p.getBoundingClientRect()
      if (a.height && a.top < s.top + s.height / 2 && a.right > b.left && a.left < b.right) top = `${Math.round(a.bottom - s.top + 8)}px`
    }
    root.style.top = top
  }
  let placing = 0
  const queuePlace = (): void => { if (!placing) placing = requestAnimationFrame(place) }
  addEventListener('resize', queuePlace)

  function open(): void {
    const was = root.hidden
    root.hidden = false
    place()
    input.focus()
    input.select()
    if (was && input.value) run(false)
  }

  function close(): void {
    if (root.hidden) return
    clearTimeout(timer)
    timer = undefined
    root.hidden = true
    canvas.markFound(new Set())
    canvas.root.focus()
  }

  return {
    root,
    get isOpen() { return !root.hidden },
    open, close, step,
    state: () => ({ query, matches: matches.slice(), index, count: count.textContent ?? '' }),
    search: (q: string) => { input.value = q; run(true) },
  }
}
