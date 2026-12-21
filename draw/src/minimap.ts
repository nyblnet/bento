// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// bento/draw — the minimap: the open page in small, at the bottom right of the
// stage, with the part the camera shows as a rectangle. Press or drag on it to
// look there; turn the wheel over it to zoom. Alt+Shift+M or the button in the
// zoom bar shows and hides it.
//
// RULES
//   - It is the READER's: shown or hidden is kept by this browser (try/catch
//     storage, kernel storage.ts), never in the file. It starts hidden, on
//     every screen, until the reader shows it: a corner of the board is not
//     ours to cover (at 1024 px it hid the welcome drawing's title).
//   - It is the app's chrome, so it takes the app's theme: its paper, ink and
//     viewport colours are CSS variables on .d-map (styles.css), dark in the
//     dark theme. A page colour the author chose is still the page's.
//   - What it does not specifically know it draws as a faint outline of the
//     bounds (navigate.ts mapMark): a kind from a newer build, a freehand
//     stroke or a picture never becomes a solid bar.
//   - It is presentational (aria-hidden). The outline is the accessible way
//     round a page; the toggle is an ordinary button with a name.
//   - TWO LAYERS, so 7,000 items cost nothing while panning. The items are
//     drawn as small rectangles into an offscreen canvas only when the
//     drawing or the page changes; a camera move only copies that picture and
//     strokes the viewport rectangle. Both wait for the next frame, once.
//   - A colour from the drawing reaches the canvas only through
//     navigate.ts mapFill (safeColor's whitelist), and the paper only as a
//     strict hex. No colour from the drawing ever goes into a style.
//   - While a press drags, the map holds still: its frame is the one the
//     press started on, so the rectangle stays under the pointer.

import type { Canvas } from './canvas.ts'
import type { Store } from './store.ts'
import { isEdge, type Box, type Pt } from './model.ts'
import { centreOn, fromMap, mapFrame, mapMark, toMap, type Frame } from './navigate.ts'
import { PAPER } from './canvas.ts'
import { lsJson, lsSetJson } from '../../kernel/src/storage.ts'

export interface MinimapHost {
  store: Store
  canvas: Canvas
  stage: HTMLElement
  /** shown or hidden changed (the toggle button follows it) */
  onShow: (on: boolean) => void
}

export interface Minimap {
  root: HTMLElement
  readonly on: boolean
  show(on: boolean): void
  toggle(): void
  /** the camera moved: Canvas hooks.onCamera calls this */
  camera(): void
  /** the page to map transform now, for the rig */
  frame(): Frame
}

const KEY = 'bento-draw-minimap'

/** The toggle's picture: a page with the viewport in its corner. */
export const MAP_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><rect x="12" y="11" width="6" height="6" rx="1"/></svg>'

export function createMinimap(host: MinimapHost): Minimap {
  const { store, canvas, stage } = host
  const root = document.createElement('div')
  root.className = 'd-map'
  root.setAttribute('aria-hidden', 'true')
  const cv = document.createElement('canvas')
  root.append(cv)
  stage.append(root)
  const base = document.createElement('canvas')

  const kept = lsJson<unknown>(KEY, null)
  const was = kept && typeof kept === 'object' ? (kept as { on?: unknown }).on : undefined
  let on = typeof was === 'boolean' ? was : false
  root.hidden = !on

  /** the map's size in CSS px, and the device pixels behind each */
  let W = 0, H = 0, dpr = 1
  /** content bounds and the frame the base layer was drawn in */
  let content: Box | null = null
  let baseFrame: Frame | null = null
  let baseStale = true
  let queued = false
  /** a press holds the frame still */
  let held: Frame | null = null
  let grab: Pt = { x: 0, y: 0 }

  /** the app's colours for the map, read from .d-map's CSS variables (the
   *  app's own stylesheet, never the drawing), re-read when the theme turns */
  const css = (name: string, d: string): string => {
    const v = getComputedStyle(root).getPropertyValue(name).trim()
    return /^(#[0-9a-fA-F]{3,8}|rgba?\([0-9.,\s/%]+\))$/.test(v) ? v : d
  }
  let ink = { paper: PAPER, line: 'rgb(91 107 130 / 0.55)', frame: 'rgb(255 255 255 / 0.55)', view: '#2F6FED' }
  const theme = (): void => {
    ink = {
      paper: css('--map-paper', PAPER), line: css('--map-ink', 'rgb(91 107 130 / 0.55)'),
      frame: css('--map-frame', 'rgb(255 255 255 / 0.55)'), view: css('--map-view', '#2F6FED'),
    }
  }
  new MutationObserver(() => { baseStale = true; queue() }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

  const view = (): Box => canvas.viewBox()
  const frame = (): Frame => held ?? mapFrame(content, view(), W, H)

  function size(): boolean {
    const r = root.getBoundingClientRect()
    const w = Math.round(r.width), h = Math.round(r.height), d = Math.min(3, window.devicePixelRatio || 1)
    if (w === W && h === H && d === dpr) return false
    W = w; H = h; dpr = d
    cv.width = base.width = Math.max(1, Math.round(W * dpr))
    cv.height = base.height = Math.max(1, Math.round(H * dpr))
    return true
  }

  /** The items, small, into the offscreen layer: only when the drawing or
   *  the page changed. */
  function drawBase(): void {
    baseStale = false
    theme()
    content = canvas.contentBounds()
    const f = (baseFrame = mapFrame(content, null, W, H))
    const g = base.getContext('2d')
    if (!g) return
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, base.width, base.height)
    if (!content) return
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    const page = store.page
    const least = 1 / dpr
    g.lineWidth = 1
    for (const it of page.shapes) {
      if (!it || typeof it !== 'object') continue
      if (isEdge(it)) {
        const pts = canvas.routeOf(it).flat
        if (pts.length < 2) continue
        g.strokeStyle = ink.line
        g.beginPath()
        const a = toMap(f, pts[0])
        g.moveTo(a.x, a.y)
        for (let i = 1; i < pts.length; i++) { const p = toMap(f, pts[i]); g.lineTo(p.x, p.y) }
        g.stroke()
        continue
      }
      const a = toMap(f, { x: it.x, y: it.y })
      const w = Math.max(least, it.w * f.s), h = Math.max(least, it.h * f.s)
      if (it.kind === 'frame') {
        g.strokeStyle = ink.line
        g.fillStyle = ink.frame
        g.fillRect(a.x, a.y, w, h)
        g.strokeRect(a.x + 0.5, a.y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1))
        continue
      }
      const mark = mapMark(it)
      if ('fill' in mark) {
        g.fillStyle = mark.fill
        g.fillRect(a.x, a.y, w, h)
      } else {
        // a faint outline of its bounds, never a solid block
        g.globalAlpha = 0.6
        g.strokeStyle = mark.outline || ink.line
        g.strokeRect(a.x + 0.5, a.y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1))
        g.globalAlpha = 1
      }
    }
  }

  function paint(): void {
    queued = false
    if (!on) return
    const resized = size()
    if (baseStale || resized) drawBase()
    const g = cv.getContext('2d')
    if (!g) return
    const f = frame()
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, cv.width, cv.height)
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    // the paper: a strict hex or the app's own, as the canvas paints it
    const bg = store.page.bg
    g.fillStyle = typeof bg === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(bg) ? bg : ink.paper
    g.fillRect(0, 0, W, H)
    if (content && baseFrame) {
      // the base layer was drawn for the content alone; place it in this frame
      const k = f.s / baseFrame.s
      const at = toMap(f, { x: baseFrame.x, y: baseFrame.y })
      g.drawImage(base, 0, 0, base.width, base.height,
        at.x - baseFrame.ox * k, at.y - baseFrame.oy * k, W * k, H * k)
    }
    const v = view()
    const a = toMap(f, { x: v.x, y: v.y })
    const w = v.w * f.s, h = v.h * f.s
    g.globalAlpha = 0.12
    g.fillStyle = ink.view
    g.fillRect(a.x, a.y, w, h)
    g.globalAlpha = 1
    g.strokeStyle = ink.view
    g.lineWidth = 1.5
    g.strokeRect(a.x, a.y, w, h)
  }

  function queue(): void {
    if (queued || !on) return
    queued = true
    requestAnimationFrame(paint)
  }

  store.on('doc', () => { baseStale = true; queue() })
  let shown = store.pageId
  store.on('view', () => { if (store.pageId !== shown) { shown = store.pageId; baseStale = true } queue() })
  new ResizeObserver(() => queue()).observe(root)

  // ── pressing, dragging and the wheel
  const local = (e: MouseEvent): Pt => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  const lookAt = (m: Pt): void => {
    const f = frame()
    const p = fromMap(f, m)
    canvas.setCamera(centreOn({ x: p.x - grab.x, y: p.y - grab.y }, canvas.cam.z, canvas.root.clientWidth, canvas.root.clientHeight))
  }
  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    held = mapFrame(content, view(), W, H)
    const p = fromMap(held, local(e))
    const v = view()
    // a press on the rectangle drags it from where it was taken; anywhere
    // else, the camera goes there first
    const inside = p.x >= v.x && p.x <= v.x + v.w && p.y >= v.y && p.y <= v.y + v.h
    grab = inside ? { x: p.x - (v.x + v.w / 2), y: p.y - (v.y + v.h / 2) } : { x: 0, y: 0 }
    root.setPointerCapture(e.pointerId)
    root.classList.add('d-dragging')
    lookAt(local(e))
  })
  root.addEventListener('pointermove', (e) => {
    if (!held || !root.hasPointerCapture(e.pointerId)) return
    lookAt(local(e))
  })
  const release = (e: PointerEvent): void => {
    if (!held) return
    held = null
    grab = { x: 0, y: 0 }
    root.classList.remove('d-dragging')
    if (root.hasPointerCapture(e.pointerId)) root.releasePointerCapture(e.pointerId)
    queue()
  }
  root.addEventListener('pointerup', release)
  root.addEventListener('pointercancel', release)
  root.addEventListener('wheel', (e) => {
    e.preventDefault()
    e.stopPropagation()
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY
    canvas.zoomAt(canvas.cam.z * Math.exp(-Math.max(-300, Math.min(300, dy)) * 0.002))
  }, { passive: false })
  root.addEventListener('contextmenu', (e) => e.preventDefault())

  function show(next: boolean): void {
    on = next
    root.hidden = !on
    lsSetJson(KEY, { on })
    host.onShow(on)
    if (on) { baseStale = true; queue() }
  }

  if (on) queue()
  return {
    root,
    get on() { return on },
    show,
    toggle: () => show(!on),
    camera: queue,
    frame,
  }
}
