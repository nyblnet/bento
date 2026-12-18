// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Blueprint morph trajectories, token staggering, loop scheduling, and SVG
// overlay rendering for math and code `[data-sym]` morphs in present mode.

import { cubicAt } from '../../kernel/src/geom.ts'
import { anim, ease, parseColor, type Tween } from './anim'
import { isLightBg, type BentoDoc, type Morph, type Slide, type SlideElement } from './model'
import { cssColor } from './render'

export const MORPH_DURATION_DEFAULT = 0.65
export const MORPH_DURATION_MIN = 0.1
export const MORPH_DURATION_DECK_MAX = 6
export const MORPH_DURATION_MAX = 30
/**
 * Default seconds for a morph that draws its paths (`morph.animatePath`) when
 * neither the element nor the deck names a duration. The blueprint staggers
 * every token in reading order, draws each one's curve and frames what was
 * removed: at the deck's 0.65 s all of that is over before the eye can follow a
 * single path, which is the whole point of turning paths on.
 */
export const MORPH_PATHS_DURATION_DEFAULT = 1.6
/** Minimum travel distance (slide px) before a morph has a visible path vector. */
export const MORPH_PATH_EPSILON = 2
/** Classic architectural blueprint blue defaults (light vs dark slide). */
export const MORPH_PATH_BLUE_LIGHT = '#1D6FA5'
export const MORPH_PATH_BLUE_DARK = '#38BDF8'
/** Warm architectural redline defaults for disappearing tokens (light vs dark slide). */
export const MORPH_PATH_EXIT_LIGHT = '#C2572D'
export const MORPH_PATH_EXIT_DARK = '#FB923C'

/** Deck-wide default easing for morph geometry, paint, and overlay fades. */
export const MORPH_EASE = 'power2.inOut'
/** Tactile underdamped spring used for symbol trajectories and motion accents. */
export const MORPH_SPRING = 'spring'
/** Linear clock easing for multi-phase timelines that ease each sub-phase internally. */
export const MORPH_LINEAR = 'linear'

const SVG_NS = 'http://www.w3.org/2000/svg'
const MATH_NS = 'http://www.w3.org/1998/Math/MathML'
const MORPH_LOOP_HOLD = 0.8
const MORPH_COMET_TAIL = 0.68
const MORPH_COMET_SETTLE = 0.42
const MORPH_SYM_STAGGER_FRAC = 0.45
const MORPH_BOX_STAGGER_FRAC = 0.3
const MORPH_CROSSFADE_START = 0.25
const MORPH_CROSSFADE_SPAN = 0.55
const MORPH_TRAY_SCALE = 0.82
/** Inner padding (slide px) around deleted token runs inside their tray box. */
const MORPH_EXIT_PAD_X = 8
const MORPH_EXIT_PAD_Y = 5
/** Horizontal and vertical spacing (slide px) between chips in the removed tray. */
const MORPH_TRAY_GAP_X = 6
const MORPH_TRAY_GAP_Y = 5
/** Distance (slide px) between the element bounds and the removed tray. */
const MORPH_TRAY_OFFSET = 8
/**
 * The most tokens one element draws paths, ghosts or tray chips for. Each one
 * costs DOM nodes and per-frame writes, and past a few hundred nobody can
 * follow a path anyway: a 9,000-token code block with paths on froze the tab
 * for seconds per pass. Tokens past the cap (in reading order) morph as they
 * do without paths; removed tokens past it get no tray, and added ones fade in
 * together.
 */
export const MORPH_PATHS_MAX_TOKENS = 400
/** Minimum space (slide px) kept between the tray and any other element. */
const MORPH_TRAY_CLEARANCE = 6
/** Minimum inset (slide px) from the slide canvas edges when placing the tray. */
const MORPH_TRAY_EDGE_MARGIN = 12

const RAY_STOPS: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [0.35, 0.28], [0.75, 0.85], [0.98, 1], [1, 0],
]

export type Disposable = () => void

/** Collects teardown callbacks for one animation pass and runs them all on dispose. */
export interface DisposableScope {
  add(disposable: Disposable): void
  dispose(): void
}

export interface Point2D { x: number; y: number }

export interface SymbolRect { x: number; y: number; w: number; h: number }

export interface BezierControlPoints {
  control1: Point2D
  control2: Point2D
}

export interface BezierCurve extends BezierControlPoints {
  d: string
}

export interface StaggerWindow {
  delay: number
  duration: number
}

export interface TimedBox extends StaggerWindow {
  rect: SymbolRect
}

export interface TrayLayout {
  /** Where the tray sits against the element; `'none'` = no room anywhere, no tray. */
  side: 'below' | 'above' | 'right' | 'left' | 'none'
  scale: number
  slots: Point2D[]
}

export interface MorphSymbol {
  key: string
  src: SymbolRect
  dst: SymbolRect
  curve?: BezierControlPoints
  symbolDelay: number
  symbolDuration: number
}

export interface SymbolDiff {
  from: ReadonlyMap<string, SymbolRect>
  to: ReadonlyMap<string, SymbolRect>
  fromOrigin: Point2D
  toOrigin: Point2D
  /** Element-space region the removed tray should park cleanly outside of. */
  avoidRect?: SymbolRect
  /** Horizontal tray alignment (`left` for code blocks, `center` for math). */
  trayAlign?: 'left' | 'center'
  /** Slide-px boxes the removed tray must not touch (trayObstacles). */
  obstacles?: ReadonlyArray<SymbolRect>
}

export interface BlueprintConfig {
  doc: Pick<BentoDoc, 'size' | 'theme'>
  slide: Slide | undefined
  /** The morphing element's id on `slide`: every other element there is a tray obstacle. */
  elementId?: string
  host: HTMLElement
  fromNode?: HTMLElement
  toNode?: HTMLElement
  typeWriter?: boolean
  duration: number
  loop: boolean
  scope: DisposableScope
}

export interface Blueprint {
  /** Frame deleted tokens into a quiet margin tray and schedule pure fades for insertions. */
  animateBoxes(diff: SymbolDiff): void
  /** Stagger moving tokens in reading order, attach Bézier arcs, draw rays, and prepare cross-fade ghosts. */
  animateSymbols(symbols: ReadonlyArray<MorphSymbol>, fromOrigin: Point2D, toOrigin: Point2D): void
  /**
   * Advance a moving symbol's in-flight cross-fade (previous node morphing into
   * the current node) for the current animation frame.
   *
   * `progress` is the monotonic linear fraction (`0..1`) elapsed within this
   * symbol's staggered flight window `[symbolDelay, symbolDelay + symbolDuration]`.
   * It drives the `1 → 1.08 → 1` mid-flight scale lift and the previous-to-current
   * opacity cross-fade so neither overshoots.
   *
   * `springProgress` is `ease(MORPH_SPRING, progress)`, which follows an
   * underdamped spring curve that gently overshoots `1` before settling. It
   * drives the symbol's position along its Bézier arc and its size interpolation
   * (`src.h → dst.h`), while `box`, `sx`, and `sy` provide the parent element's
   * live frame and scale so the destination node aligns pixel-for-pixel with
   * the slide-space previous-node clone.
   */
  updateSymbol(
    sym: MorphSymbol,
    node: HTMLElement,
    progress: number,
    springProgress: number,
    box: SymbolRect,
    sx: number,
    sy: number,
  ): void
  /** Schedule removed-tray settle drift and overlay fade-out once the morph finishes. */
  finish(): void
}

export interface MorphLoop {
  /** Duration of one morph pass in seconds (the resting hold is added automatically). */
  duration: number
  /** Start one pass, registering its tweens and overlays on `scope`. */
  play(scope: DisposableScope): void
  /** Restore the element to its resting frame between passes and on stop. */
  reset(): void
  /** Guard returning true once the presentation has stopped or paused motion. */
  isStopped(): boolean
}

export function createDisposableScope(): DisposableScope {
  const disposables: Disposable[] = []
  return {
    add(disposable) { disposables.push(disposable) },
    dispose() {
      for (const disposable of disposables) {
        disposable()
      }
      disposables.length = 0
    },
  }
}

/** Return `el.morph` for text/code elements, or `undefined` for other element types. */
export function elementMorph(el?: SlideElement): Morph | undefined {
  return el && (el.type === 'text' || el.type === 'code') ? el.morph : undefined
}

/**
 * Resolve the morph duration (seconds) for an element or deck.
 * Per-element `morph.duration` clamps tightly to [0.1, 30]s; when absent,
 * falls back to `doc.present.morphSeconds` (clamped to [0.1, 6]s). With neither
 * set, the default is 0.65 s, or MORPH_PATHS_DURATION_DEFAULT when the element
 * draws its paths.
 */
export function resolveMorphDuration(doc: Pick<BentoDoc, 'present'>, morph?: Morph): number {
  const own = morph?.duration
  if (typeof own === 'number' && Number.isFinite(own)) {
    return Math.min(MORPH_DURATION_MAX, Math.max(MORPH_DURATION_MIN, own))
  }
  const deck = doc.present?.morphSeconds
  if (morph?.animatePath && typeof deck !== 'number') return MORPH_PATHS_DURATION_DEFAULT
  return Math.min(
    MORPH_DURATION_DECK_MAX,
    Math.max(MORPH_DURATION_MIN, deck ?? MORPH_DURATION_DEFAULT),
  )
}

/** True when `from` → `to` has a non-trivial path vector (moves at least 2 slide px). */
export function shouldAnimatePath(from: Point2D, to: Point2D): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) >= MORPH_PATH_EPSILON
}

/**
 * Resolve the blueprint morph-path ink for `slide`: `doc.theme.morphPathColor`
 * when set, else classic blueprint blue adapted to the slide's background.
 */
export function morphPathColorFor(
  doc: Pick<BentoDoc, 'theme'>,
  slide?: Pick<Slide, 'background'>,
): string {
  const own = doc.theme?.morphPathColor?.trim()
  if (own) return own
  return isLightBg(slide?.background ?? doc.theme?.background ?? '#FFFFFF')
    ? MORPH_PATH_BLUE_LIGHT
    : MORPH_PATH_BLUE_DARK
}

/**
 * Resolve the disappearing-token accent ink for `slide`: `doc.theme.morphExitColor`
 * when set, else architectural redline adapted to the slide's background.
 */
export function morphExitColorFor(
  doc: Pick<BentoDoc, 'theme'>,
  slide?: Pick<Slide, 'background'>,
): string {
  const own = doc.theme?.morphExitColor?.trim()
  if (own) return own
  return isLightBg(slide?.background ?? doc.theme?.background ?? '#FFFFFF')
    ? MORPH_PATH_EXIT_LIGHT
    : MORPH_PATH_EXIT_DARK
}

/**
 * The two inks the overlay paints with, through the colour gate (render.ts
 * cssColor): a theme colour that is not a plain colour (a url(), var() or
 * anything longer than a colour needs) falls back to the default for the
 * slide's background, never to a fetch.
 */
export function blueprintInks(
  doc: Pick<BentoDoc, 'theme'>,
  slide?: Pick<Slide, 'background'>,
): { path: string; exit: string } {
  const light = isLightBg(slide?.background ?? doc.theme?.background ?? '#FFFFFF')
  return {
    path: cssColor(morphPathColorFor(doc, slide), light ? MORPH_PATH_BLUE_LIGHT : MORPH_PATH_BLUE_DARK),
    exit: cssColor(morphExitColorFor(doc, slide), light ? MORPH_PATH_EXIT_LIGHT : MORPH_PATH_EXIT_DARK),
  }
}

/** Compare two rectangles in top-to-bottom, left-to-right reading order. */
function compareRectsReadingOrder(a: SymbolRect, b: SymbolRect): number {
  const lineH = Math.max(a.h, b.h, 1)
  const ay = a.y + a.h / 2
  const by = b.y + b.h / 2
  if (Math.abs(ay - by) > lineH * 0.6) return ay - by
  return a.x - b.x
}

/**
 * Sort `rects` once in reading order, merge adjacent same-line tokens into
 * padded union boxes, and assign staggered `(delay, duration)` windows in one
 * pass so no second sort is needed. `fraction` is the proportion of
 * `totalDuration` (0..1, e.g. `0.3` for 30%) reserved for launch delays.
 *
 * Consecutive tokens whose vertical spans share a line and whose horizontal
 * gap fits within roughly one character width collapse into one union box, so
 * an added or removed code line frames as a single blueprint callout while
 * separate lines or distant math terms stay distinct.
 */
export function layoutTokenBoxes(
  rects: ReadonlyArray<SymbolRect>,
  startDelay: number,
  totalDuration: number,
  fraction: number,
  padX = 4,
  padY = 2.5,
): TimedBox[] {
  const valid = rects.filter((r) => r.w > 0 && r.h > 0)
  if (!valid.length) return []
  const sorted = [...valid].sort(compareRectsReadingOrder)
  const merged: Array<{ x1: number; y1: number; x2: number; y2: number; h: number }> = []
  for (const r of sorted) {
    const prev = merged[merged.length - 1]
    if (prev) {
      const rMid = r.y + r.h / 2
      const prevMid = (prev.y1 + prev.y2) / 2
      const lineH = Math.max(prev.h, r.h, 1)
      const sameLine = Math.abs(rMid - prevMid) <= lineH * 0.6
      const gap = r.x - prev.x2
      if (sameLine && gap <= lineH * 0.9) {
        prev.x1 = Math.min(prev.x1, r.x)
        prev.y1 = Math.min(prev.y1, r.y)
        prev.x2 = Math.max(prev.x2, r.x + r.w)
        prev.y2 = Math.max(prev.y2, r.y + r.h)
        prev.h = Math.max(prev.h, r.h)
        continue
      }
    }
    merged.push({ x1: r.x, y1: r.y, x2: r.x + r.w, y2: r.y + r.h, h: r.h })
  }
  const spread = merged.length > 1 && fraction > 0 ? totalDuration * fraction : 0
  const moveDuration = totalDuration - spread
  const last = Math.max(1, merged.length - 1)
  return merged.map((b, i) => ({
    rect: {
      x: b.x1 - padX,
      y: b.y1 - padY,
      w: (b.x2 - b.x1) + padX * 2,
      h: (b.y2 - b.y1) + padY * 2,
    },
    delay: startDelay + (spread > 0 ? (i / last) * spread : 0),
    duration: moveDuration,
  }))
}

/** True when two rectangles overlap (touching edges do not count). */
function rectsOverlap(a: SymbolRect, b: SymbolRect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

/** True when `outer` covers all of `inner`. */
function rectContains(outer: SymbolRect, inner: SymbolRect): boolean {
  return outer.x <= inner.x && outer.y <= inner.y &&
    outer.x + outer.w >= inner.x + inner.w && outer.y + outer.h >= inner.y + inner.h
}

/** The axis-aligned box an element's frame covers once its rotation is applied. */
function rotatedBounds(el: Pick<SlideElement, 'x' | 'y' | 'w' | 'h' | 'rotation'>): SymbolRect {
  const r = ((el.rotation ?? 0) * Math.PI) / 180
  if (!r) return { x: el.x, y: el.y, w: el.w, h: el.h }
  const c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r))
  const w = el.w * c + el.h * s
  const h = el.w * s + el.h * c
  return { x: el.x + el.w / 2 - w / 2, y: el.y + el.h / 2 - h / 2, w, h }
}

/**
 * The boxes the removed tray must stay clear of: every other element shown on
 * `slide`, in slide px. An element whose box covers all of `region` (the
 * morphing element's own card, frame or backdrop) is a surface the tray sits
 * on, not a neighbour, so it is left out; so are hidden and hover-only ones.
 */
export function trayObstacles(
  slide: Pick<Slide, 'elements'> | undefined,
  selfId: string,
  region: SymbolRect,
): SymbolRect[] {
  const out: SymbolRect[] = []
  for (const el of slide?.elements ?? []) {
    if (el.id === selfId || el.hidden || el.showOnHover) continue
    if (!(el.w > 0 && el.h > 0)) continue
    const box = rotatedBounds(el)
    if (rectContains(box, region)) continue
    out.push(box)
  }
  return out
}

interface TrayRow { items: Array<{ index: number; w: number; h: number }>; width: number; height: number }

/** Pack `boxes` (scaled by `scale`) into rows no wider than `maxRowW`. */
function packTrayRows(boxes: ReadonlyArray<SymbolRect>, scale: number, maxRowW: number): TrayRow[] {
  const rows: TrayRow[] = []
  let current: TrayRow = { items: [], width: 0, height: 0 }
  boxes.forEach((box, index) => {
    const w = box.w * scale
    const h = box.h * scale
    const nextW = current.items.length ? current.width + MORPH_TRAY_GAP_X + w : w
    if (current.items.length && nextW > maxRowW) {
      rows.push(current)
      current = { items: [{ index, w, h }], width: w, height: h }
    } else {
      current.items.push({ index, w, h })
      current.width = nextW
      current.height = Math.max(current.height, h)
    }
  })
  if (current.items.length) rows.push(current)
  return rows
}

/** Tray scales tried in turn when the full-size tray fits nowhere. */
const MORPH_TRAY_SHRINK = [1, 0.8, 0.6]

/**
 * Arrange deleted token boxes into a quiet tray beside `avoid` (the morphing
 * element), inside the slide and clear of every box in `obstacles` (the other
 * elements on the slide, see trayObstacles). Tries below, then above, then
 * right, then left; then the same again at smaller scales; and when nothing
 * fits returns side `'none'` with no slots, so the removed tokens fade where
 * they stand instead of landing on someone else's content.
 */
export function removedLayoutTray(
  boxes: ReadonlyArray<SymbolRect>,
  avoid: SymbolRect,
  slideSize: { width: number; height: number },
  align: 'left' | 'center' = 'left',
  scale = MORPH_TRAY_SCALE,
  obstacles: ReadonlyArray<SymbolRect> = [],
): TrayLayout {
  if (!boxes.length) return { side: 'below', scale, slots: [] }
  const margin = MORPH_TRAY_EDGE_MARGIN
  const W = slideSize.width
  const H = slideSize.height
  const canvasSpan = Math.max(120, W - margin * 2)
  const gap = MORPH_TRAY_OFFSET
  const pad = MORPH_TRAY_CLEARANCE
  const near = obstacles.map((o) => ({ x: o.x - pad, y: o.y - pad, w: o.w + pad * 2, h: o.h + pad * 2 }))

  /** Place `rows` with their top at `startY`; `leftOf(row)` gives each row's x. */
  const place = (rows: TrayRow[], startY: number, leftOf: (row: TrayRow) => number) => {
    const slots: Point2D[] = new Array(boxes.length)
    const chips: SymbolRect[] = []
    let cursorY = startY
    for (const row of rows) {
      let cursorX = leftOf(row)
      for (const item of row.items) {
        const y = cursorY + (row.height - item.h) / 2
        slots[item.index] = { x: cursorX, y }
        chips.push({ x: cursorX, y, w: item.w, h: item.h })
        cursorX += item.w + MORPH_TRAY_GAP_X
      }
      cursorY += row.height + MORPH_TRAY_GAP_Y
    }
    return { slots, chips }
  }
  const height = (rows: TrayRow[]) =>
    rows.reduce((sum, row) => sum + row.height, 0) + Math.max(0, rows.length - 1) * MORPH_TRAY_GAP_Y
  /** Every chip inside the slide's margins and clear of the element and its neighbours. */
  const clear = (chips: SymbolRect[]) => chips.every((c) =>
    c.x >= margin - 1e-6 && c.y >= margin - 1e-6 &&
    c.x + c.w <= W - margin + 1e-6 && c.y + c.h <= H - margin + 1e-6 &&
    !rectsOverlap(c, avoid) && !near.some((o) => rectsOverlap(c, o)))

  for (const shrink of MORPH_TRAY_SHRINK) {
    const s = scale * shrink
    // below / above: rows as wide as the element (at least 360), aligned to it
    const vRows = packTrayRows(boxes, s, Math.min(canvasSpan, Math.max(avoid.w, 360)))
    const alignedLeft = (row: TrayRow) => {
      const raw = align === 'center' ? avoid.x + avoid.w / 2 - row.width / 2 : avoid.x
      return Math.max(margin, Math.min(Math.max(margin, W - margin - row.width), raw))
    }
    const vH = height(vRows)
    const vertical: Array<['below' | 'above', number]> = [
      ['below', avoid.y + avoid.h + gap],
      ['above', avoid.y - gap - vH],
    ]
    for (const [side, y] of vertical) {
      const { slots, chips } = place(vRows, y, alignedLeft)
      if (clear(chips)) return { side, scale: s, slots }
    }
    // right / left: rows as wide as the free strip, top-aligned with the element
    const rightX = avoid.x + avoid.w + gap
    const leftEdge = avoid.x - gap
    const sideways: Array<['right' | 'left', number, (row: TrayRow) => number]> = [
      ['right', W - margin - rightX, () => rightX],
      ['left', leftEdge - margin, (row) => leftEdge - row.width],
    ]
    for (const [side, room, leftOf] of sideways) {
      if (room <= 0) continue
      const rows = packTrayRows(boxes, s, room)
      const y = Math.max(margin, Math.min(H - margin - height(rows), avoid.y))
      const { slots, chips } = place(rows, y, leftOf)
      if (clear(chips)) return { side, scale: s, slots }
    }
  }
  return { side: 'none', scale, slots: [] }
}

/**
 * Spatial reading-order stagger for morphing items inside a `totalDuration`
 * budget. Sorts items top-to-bottom (row-banded by `bandPx`), then left-to-right;
 * reserves `fraction` of `totalDuration` (0..1, e.g. `0.45` for 45%) for launch
 * delays so every item moves over `(1 - fraction) * totalDuration` and finishes
 * at `totalDuration`.
 */
export function spatialStagger<T>(
  items: ReadonlyArray<T>,
  pointOf: (item: T) => Point2D,
  totalDuration: number,
  fraction: number,
  bandPx = 80,
): Map<T, StaggerWindow> {
  const out = new Map<T, StaggerWindow>()
  if (!items.length) return out
  if (items.length === 1 || fraction <= 0) {
    for (const item of items) out.set(item, { delay: 0, duration: totalDuration })
    return out
  }
  const ordered = [...items].sort((a, b) => {
    const pa = pointOf(a)
    const pb = pointOf(b)
    const rowDiff = Math.floor(pa.y / bandPx) - Math.floor(pb.y / bandPx)
    return rowDiff !== 0 ? rowDiff : pa.x - pb.x
  })
  const spread = totalDuration * fraction
  const moveDuration = totalDuration - spread
  const last = ordered.length - 1
  ordered.forEach((item, i) => {
    out.set(item, { delay: (i / last) * spread, duration: moveDuration })
  })
  return out
}

/**
 * Gentle cubic Bézier arc between `from` and `to`, bowed perpendicular to the
 * straight chord between them.
 *
 * Start with two base anchors at 1/3 and 2/3 along the chord `(dx, dy)` — a
 * cubic Bézier with control points there is a plain straight line. Rotating
 * `(dx, dy)` 90° clockwise in screen coordinates gives the perpendicular vector
 * `(-dy, dx)`, which is scaled by `bow` and added to both anchors.
 *
 * Pushing both anchors equally produces a symmetric arc peaking at
 * `0.75 * bow * length` at `t = 0.5`. Reversing `from` and `to` flips
 * `(-dy, dx)`, so swapping tokens automatically arc on opposite sides.
 */
export function morphCurve(from: Point2D, to: Point2D, bow = 0.2): BezierCurve {
  const dx = to.x - from.x
  const dy = to.y - from.y

  const bowX = -dy * bow
  const bowY = dx * bow

  // Place control1 and control2 at 1/3 and 2/3 along the chord, offset by bow:
  //
  //   from -------- 1/3 -------- 2/3 -------- to
  //     \            |            |           /
  //      \         +bow         +bow         /
  //       \          v            v         /
  //        '---- control1 --- control2 ----'
  const control1 = {
    x: from.x + (dx / 3) + bowX,
    y: from.y + (dy / 3) + bowY,
  }
  const control2 = {
    x: from.x + ((2 * dx) / 3) + bowX,
    y: from.y + ((2 * dy) / 3) + bowY,
  }

  const d = `M${from.x} ${from.y} C${control1.x} ${control1.y} ${control2.x} ${control2.y} ${to.x} ${to.y}`
  return { control1, control2, d }
}

/** Evaluate a morph Bézier arc at progress `p` in `[0, 1]`. */
export function evalMorphCurve(
  from: Point2D,
  curve: BezierControlPoints,
  to: Point2D,
  p: number,
): Point2D {
  return cubicAt(from, curve.control1, curve.control2, to, p)
}

/** Subtle mid-flight scale lift (`1 → 1.08 → 1`) so moving tokens read clearly above stationary ones. */
export function blueprintLift(u: number): number {
  const clamped = Math.max(0, Math.min(1, u))
  return 1 + 0.08 * Math.sin(Math.PI * clamped)
}

/** Remove all transient blueprint canvas, SVG and ghost overlays inside `scope`. */
export function clearBlueprintOverlays(scope: HTMLElement) {
  scope.querySelectorAll('.bento-morph-paths, .bento-morph-exit-svg, .bento-morph-ghosts').forEach((n) => n.remove())
}

/**
 * Run a single element's morph continuously in a loop, pausing `MORPH_LOOP_HOLD`
 * seconds between passes and tearing down cleanly when `parent` is disposed.
 */
export function runMorphLoop(loop: MorphLoop, parent: DisposableScope) {
  let alive = true
  let timer: Tween | undefined
  const scope = createDisposableScope()

  const resetLoop = () => {
    scope.dispose()
    loop.reset()
  }

  const startLoop = () => {
    if (!alive || loop.isStopped()) return
    loop.play(scope)
    timer = anim.to({}, {
      duration: loop.duration + MORPH_LOOP_HOLD,
      onComplete() {
        if (!alive || loop.isStopped()) return
        resetLoop()
        startLoop()
      },
    })
  }

  // Disposing `parent` cancels the loop mid-cycle (e.g. slide navigation or exit).
  parent.add(() => {
    alive = false
    timer?.kill()
    resetLoop()
  })

  startLoop()
}

/** Create a scoped Clean Drafting blueprint overlay for one math/code morph pass. */
export function createBlueprint(config: BlueprintConfig): Blueprint {
  return new BlueprintOverlay(config)
}

interface FlightEntry {
  fromCenter: Point2D
  toCenter: Point2D
  curve: BezierControlPoints
  sizeRatio: number
  prevGhost: HTMLDivElement | undefined
  flying: boolean
}

interface RaySpec {
  start: Point2D
  c1: Point2D
  c2: Point2D
  end: Point2D
  delay: number
  moveDuration: number
  guideLen: number
}

interface ExitSpec {
  box: SymbolRect
  delay: number
  markDur: number
  glideDur: number
  slot: Point2D | undefined
  trayScale: number
  perim: number
  frame: SVGElement
  ghosts: Array<{ el: HTMLDivElement; rect: SymbolRect }>
}

interface EnterSpec {
  delay: number
  duration: number
  nodes: HTMLElement[]
}

class BlueprintOverlay implements Blueprint {
  private readonly pathInk: string
  private readonly pathStopColors: string[] | null
  private readonly exitInk: string
  private readonly config: BlueprintConfig
  private readonly fromNodes: Map<string, HTMLElement>
  private readonly toNodes: Map<string, HTMLElement>
  private readonly flights = new Map<MorphSymbol, FlightEntry>()
  private readonly rays: RaySpec[] = []
  private readonly exits: ExitSpec[] = []
  private readonly enters: EnterSpec[] = []
  private canvas: HTMLCanvasElement | undefined
  private ctx: CanvasRenderingContext2D | null = null
  private exitSvg: SVGSVGElement | undefined
  private exitSvgTray: SVGGElement | undefined
  private ghostLayer: HTMLDivElement | undefined
  private exitGhostTray: HTMLDivElement | undefined
  private traySide: TrayLayout['side'] = 'below'
  private hasExits = false
  private hasEnters = false
  /** Computed font and colour of source tokens, read in one batch (readStyles). */
  private readonly styles = new Map<HTMLElement, GhostStyle>()

  /** Read the ghost styles of `nodes` now, all at once, before the caller writes. */
  private readStyles(nodes: ReadonlyArray<HTMLElement | undefined>) {
    for (const n of nodes) if (n && !this.styles.has(n)) this.styles.set(n, readGhostStyle(n))
  }

  constructor(config: BlueprintConfig) {
    this.config = config
    const inks = blueprintInks(config.doc, config.slide)
    this.pathInk = inks.path
    const rgba = parseColor(this.pathInk)
    this.pathStopColors = rgba
      ? RAY_STOPS.map(([, op]) => `rgba(${Math.round(rgba[0])}, ${Math.round(rgba[1])}, ${Math.round(rgba[2])}, ${(rgba[3] * op).toFixed(3)})`)
      : null
    this.exitInk = inks.exit
    this.fromNodes = buildSymbolNodeMap(config.fromNode)
    this.toNodes = buildSymbolNodeMap(config.toNode)
  }

  animateBoxes({ from, to, fromOrigin, toOrigin, avoidRect, trayAlign, obstacles }: SymbolDiff) {
    const { duration, doc } = this.config

    const exitItems = unmatchedEntries(from, to, fromOrigin)
      .filter((item) => isVisibleToken(this.fromNodes.get(item.key)))
    // over the cap: no tray (the removed tokens leave with the old slide, as without paths)
    this.hasExits = exitItems.length > 0 && exitItems.length <= MORPH_PATHS_MAX_TOKENS
    if (this.hasExits) {
      // every style the ghosts copy, read before this pass writes anything
      this.readStyles(exitItems.map((i) => this.fromNodes.get(i.key)))
      const exitMarkBudget = Math.min(duration * 0.35, Math.max(0.28, duration * 0.28))
      const exitRuns = layoutTokenBoxes(
        exitItems.map((i) => i.rect),
        0,
        exitMarkBudget,
        MORPH_BOX_STAGGER_FRAC,
        MORPH_EXIT_PAD_X,
        MORPH_EXIT_PAD_Y,
      )
      const avoid = avoidRect ?? unionSymbolRects(from, fromOrigin, to, toOrigin)
      const tray = removedLayoutTray(
        exitRuns.map((run) => run.rect),
        avoid,
        doc.size,
        trayAlign ?? 'center',
        undefined,
        obstacles ?? trayObstacles(this.config.slide, this.config.elementId ?? '', avoid),
      )
      this.traySide = tray.side
      exitRuns.forEach((box, idx) => {
        const items = exitItems.filter((i) => centerInside(i.rect, box.rect))
        // no room for a tray: the removed tokens fade where they stand
        this.drawTrayExit(box, items, tray.side === 'none' ? undefined : tray.slots[idx], tray.scale)
      })
    }

    const enterItems = unmatchedEntries(to, from, toOrigin)
    this.hasEnters = enterItems.length > 0
    if (this.hasEnters && !this.config.typeWriter) {
      const hasShared = from.size > exitItems.length
      const enterStart = hasShared ? duration * 0.55 : duration * 0.35
      const enterBudget = Math.max(0.3, duration - enterStart)
      if (enterItems.length > MORPH_PATHS_MAX_TOKENS) {
        // over the cap: one fade for all of them, no per-run stagger
        this.drawFadeEnter({ rect: { x: 0, y: 0, w: 0, h: 0 }, delay: enterStart, duration: enterBudget }, enterItems)
        return
      }
      const enterRuns = layoutTokenBoxes(enterItems.map((i) => i.rect), enterStart, enterBudget, MORPH_BOX_STAGGER_FRAC)
      for (const box of enterRuns) {
        const items = enterItems.filter((i) => centerInside(i.rect, box.rect))
        this.drawFadeEnter(box, items)
      }
    }
  }

  animateSymbols(symbols: ReadonlyArray<MorphSymbol>, fromOrigin: Point2D, toOrigin: Point2D) {
    const { duration, scope } = this.config
    const moveStart = this.hasExits ? duration * 0.14 : 0
    const moveEnd = this.hasEnters ? duration * 0.82 : duration
    const moveBudget = Math.max(0.1, moveEnd - moveStart)
    const timings = spatialStagger(symbols, (s) => s.src, moveBudget, MORPH_SYM_STAGGER_FRAC, 24)
    for (const sym of symbols) {
      const window = timings.get(sym)
      if (window) {
        sym.symbolDelay = moveStart + window.delay
        sym.symbolDuration = window.duration
      }
    }
    // Paths for the first MORPH_PATHS_MAX_TOKENS in reading order; the rest
    // travel straight (no curve, see present.ts applyAt).
    const flown = [...symbols].sort((a, b) => a.symbolDelay - b.symbolDelay).slice(0, MORPH_PATHS_MAX_TOKENS)
    // every style the ghosts copy, read before any of them is appended: a read
    // after a write forces a layout, and per token that froze the tab
    this.readStyles(flown.map((sym) => this.fromNodes.get(sym.key)))
    for (const sym of flown) {
      const fromRect: SymbolRect = {
        x: fromOrigin.x + sym.src.x,
        y: fromOrigin.y + sym.src.y,
        w: sym.src.w,
        h: sym.src.h,
      }
      const fromCenter = { x: fromRect.x + fromRect.w / 2, y: fromRect.y + fromRect.h / 2 }
      const toCenter = {
        x: toOrigin.x + sym.dst.x + sym.dst.w / 2,
        y: toOrigin.y + sym.dst.y + sym.dst.h / 2,
      }
      const srcNode = this.fromNodes.get(sym.key)
      const dstNode = this.toNodes.get(sym.key)
      if (!isVisibleToken(srcNode) && !isVisibleToken(dstNode)) continue
      if (shouldAnimatePath(fromCenter, toCenter)) {
        const slideCurve = morphCurve(fromCenter, toCenter)
        sym.curve = slideCurve
        this.drawRay(fromCenter, toCenter, sym.symbolDelay, sym.symbolDuration)
        const prevGhost = srcNode ? this.spawnGhost(srcNode, fromRect, 'move') : undefined
        if (prevGhost) {
          scope.add(() => prevGhost.remove())
        }
        const sizeRatio = sym.src.h > 0 && sym.dst.h > 0 ? sym.dst.h / sym.src.h : 1
        this.flights.set(sym, {
          fromCenter,
          toCenter,
          curve: slideCurve,
          sizeRatio,
          prevGhost,
          flying: false,
        })
      }
    }
  }

  updateSymbol(
    sym: MorphSymbol,
    node: HTMLElement,
    progress: number,
    springProgress: number,
    box: SymbolRect,
    sx: number,
    sy: number,
  ) {
    const flight = this.flights.get(sym)
    if (!flight) return
    const { fromCenter, toCenter, curve, sizeRatio, prevGhost } = flight

    if (progress >= 1) {
      if (flight.flying) {
        flight.flying = false
        node.style.willChange = ''
        if (prevGhost) prevGhost.style.willChange = ''
      }
      node.style.transform = ''
      node.style.opacity = ''
      if (prevGhost) prevGhost.style.opacity = '0'
      return
    }

    if (progress > 0 && !flight.flying) {
      flight.flying = true
      node.style.willChange = prevGhost ? 'transform, opacity' : 'transform'
      if (prevGhost) prevGhost.style.willChange = 'transform, opacity'
    }

    const center = evalMorphCurve(fromCenter, curve, toCenter, springProgress)
    const lift = blueprintLift(progress)
    const clampedSpring = clamp01(springProgress)

    // Place the destination node's center onto the exact slide-space curve point
    // so the previous clone and current node overlap pixel-for-pixel during flight.
    const restCenterX = box.x + (sym.dst.x + sym.dst.w / 2) * sx
    const restCenterY = box.y + (sym.dst.y + sym.dst.h / 2) * sy
    const localDx = (center.x - restCenterX) / sx
    const localDy = (center.y - restCenterY) / sy

    if (!prevGhost) {
      node.style.transform = `translate(${localDx}px, ${localDy}px) scale(${lift})`
      return
    }

    const blend = ease(MORPH_EASE, clamp01((progress - MORPH_CROSSFADE_START) / MORPH_CROSSFADE_SPAN))
    const prevScale = (1 + (sizeRatio - 1) * clampedSpring) * lift
    const invRatio = sizeRatio > 0 ? 1 / sizeRatio : 1
    const currScale = (invRatio + (1 - invRatio) * clampedSpring) * lift

    prevGhost.style.transform =
      `translate(${center.x - fromCenter.x}px, ${center.y - fromCenter.y}px) scale(${prevScale})`
    prevGhost.style.opacity = `${1 - blend}`

    // At progress = 0 the destination node stays hidden so frame 0 shows only the
    // exact previous node with zero overlap offset; once in flight it scales and fades in.
    node.style.transform =
      `translate(${localDx}px, ${localDy}px) scale(${currScale / sx}, ${currScale / sy})`
    node.style.opacity = `${blend}`
  }

  finish() {
    const { duration, loop, scope } = this.config
    const fadeDur = loop ? Math.min(0.3, Math.max(0.15, MORPH_LOOP_HOLD - MORPH_COMET_SETTLE)) : 0.4
    const fadeDelay = duration + MORPH_COMET_SETTLE * 0.5

    // One shared tween drives all Canvas 2D blueprint rays + comet tails.
    if (this.rays.length) {
      this.ensureCanvas()
      if (this.canvas) this.canvas.dataset.rayCount = String(this.rays.length)
      let maxRayEnd = 0
      for (const r of this.rays) {
        const end = r.delay + r.moveDuration + MORPH_COMET_SETTLE
        if (end > maxRayEnd) maxRayEnd = end
      }
      const rayDur = Math.max(0.05, maxRayEnd)
      const rayState = { elapsed: 0 }
      scope.add(() => anim.killTweensOf(rayState))
      this.renderRays(0)
      anim.to(rayState, {
        elapsed: rayDur,
        duration: rayDur,
        ease: MORPH_LINEAR,
        onUpdate: () => this.renderRays(rayState.elapsed),
        onComplete: () => this.renderRays(rayDur),
      })
    }

    // One shared tween drives all exit-tray frames & ghosts.
    if (this.exits.length) {
      let maxExitEnd = 0
      for (const ex of this.exits) {
        paintExitItem(ex, 0)
        const end = ex.delay + ex.glideDur
        if (end > maxExitEnd) maxExitEnd = end
      }
      const exitDur = Math.max(0.05, maxExitEnd)
      const exitState = { elapsed: 0 }
      scope.add(() => {
        anim.killTweensOf(exitState)
        for (const ex of this.exits) for (const { el } of ex.ghosts) el.remove()
      })
      anim.to(exitState, {
        elapsed: exitDur,
        duration: exitDur,
        ease: MORPH_LINEAR,
        onUpdate: () => {
          const e = exitState.elapsed
          for (const ex of this.exits) paintExitItem(ex, Math.max(0, Math.min(1, (e - ex.delay) / ex.glideDur)))
        },
        onComplete: () => {
          for (const ex of this.exits) paintExitItem(ex, 1)
        },
      })
    }

    // One shared tween drives all fresh-token fades.
    if (this.enters.length) {
      let maxEnterEnd = 0
      for (const en of this.enters) {
        const end = en.delay + en.duration
        if (end > maxEnterEnd) maxEnterEnd = end
      }
      const enterTotal = Math.max(0.05, maxEnterEnd)
      const enterState = { elapsed: 0 }
      const clearAll = () => {
        for (const en of this.enters) for (const n of en.nodes) n.style.opacity = ''
      }
      scope.add(() => {
        anim.killTweensOf(enterState)
        clearAll()
      })
      anim.to(enterState, {
        elapsed: enterTotal,
        duration: enterTotal,
        ease: MORPH_LINEAR,
        onUpdate: () => {
          const e = enterState.elapsed
          for (const en of this.enters) {
            if (e < en.delay) continue
            const p = ease(MORPH_EASE, Math.min(1, (e - en.delay) / en.duration))
            const op = `${p}`
            for (const n of en.nodes) n.style.opacity = op
          }
        },
        onComplete: clearAll,
      })
    }

    const fadeLayer = (layer: Element | undefined) => {
      if (!layer) return
      scope.add(() => { anim.killTweensOf(layer); layer.remove() })
      anim.to(layer, {
        opacity: 0,
        duration: fadeDur,
        delay: fadeDelay,
        ease: MORPH_EASE,
        onComplete() { layer.remove() },
      })
    }
    fadeLayer(this.canvas)
    fadeLayer(this.exitSvg)
    fadeLayer(this.ghostLayer)

    if (this.exitSvgTray || this.exitGhostTray) {
      const svgTray = this.exitSvgTray
      const ghostTray = this.exitGhostTray
      // a tray beside the element (or none) holds still; one below or above drifts away
      const dir = this.traySide === 'above' ? -1 : this.traySide === 'below' ? 1 : 0
      const settle = { p: 0 }
      scope.add(() => anim.killTweensOf(settle))
      anim.to(settle, {
        p: 1,
        duration: fadeDur,
        delay: fadeDelay,
        ease: MORPH_EASE,
        onUpdate() {
          const drift = settle.p * 6 * dir
          if (svgTray) svgTray.setAttribute('transform', `translate(0 ${drift})`)
          if (ghostTray) ghostTray.style.transform = `translateY(${drift}px)`
        },
      })
    }
  }

  private ensureCanvas(): CanvasRenderingContext2D | null {
    if (!this.canvas) {
      const { doc, host } = this.config
      const c = document.createElement('canvas')
      c.className = 'bento-morph-paths'
      c.setAttribute('data-bento-transient', '1')
      c.setAttribute('aria-hidden', 'true')
      const rect = host.getBoundingClientRect?.()
      const cssScale = rect && rect.width > 0 ? rect.width / Math.max(doc.size.width, 1) : 1
      const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1
      const scale = Math.min(3, Math.max(1, cssScale * dpr))
      c.width = Math.max(1, Math.round(doc.size.width * scale))
      c.height = Math.max(1, Math.round(doc.size.height * scale))
      host.appendChild(c)
      this.canvas = c
      this.ctx = c.getContext?.('2d') ?? null
      if (this.ctx) this.ctx.setTransform(scale, 0, 0, scale, 0, 0)
    }
    return this.ctx
  }

  private renderRays(elapsed: number) {
    const ctx = this.ctx
    if (!ctx) return
    const { width: W, height: H } = this.config.doc.size
    ctx.clearRect(0, 0, W, H)
    ctx.lineCap = 'round'

    // Pass 1: launched blueprint guide curves
    ctx.globalAlpha = 0.24
    ctx.lineWidth = 1
    ctx.strokeStyle = this.pathInk
    for (const r of this.rays) {
      if (elapsed <= r.delay) continue
      const u = clamp01((elapsed - r.delay) / r.moveDuration)
      const head = clamp01(ease(MORPH_SPRING, u))
      if (head <= 1e-4) continue
      ctx.setLineDash(head >= 0.999 ? [] : [r.guideLen * head, r.guideLen + 2])
      ctx.beginPath()
      ctx.moveTo(r.start.x, r.start.y)
      ctx.bezierCurveTo(r.c1.x, r.c1.y, r.c2.x, r.c2.y, r.end.x, r.end.y)
      ctx.stroke()
    }
    ctx.setLineDash([])

    // Pass 2: active comet halos + traces
    for (const r of this.rays) {
      if (elapsed <= r.delay) continue
      const local = elapsed - r.delay
      const u = clamp01(local / r.moveDuration)
      const collapseT = local > r.moveDuration
        ? clamp01((local - r.moveDuration) / MORPH_COMET_SETTLE)
        : 0
      if (collapseT >= 1) continue
      const head = clamp01(ease(MORPH_SPRING, u))
      const tail = collapseT > 0
        ? (1 - MORPH_COMET_TAIL) + MORPH_COMET_TAIL * ease(MORPH_EASE, collapseT)
        : Math.max(0, head - MORPH_COMET_TAIL)
      if (head - tail < 1e-4) continue

      const tailPt = cubicAt(r.start, r.c1, r.c2, r.end, tail)
      const headPt = cubicAt(r.start, r.c1, r.c2, r.end, head)
      let stroke: string | CanvasGradient = this.pathInk
      if (this.pathStopColors && Math.hypot(headPt.x - tailPt.x, headPt.y - tailPt.y) >= 1e-3) {
        const grad = ctx.createLinearGradient(tailPt.x, tailPt.y, headPt.x, headPt.y)
        for (let i = 0; i < RAY_STOPS.length; i++) grad.addColorStop(RAY_STOPS[i][0], this.pathStopColors[i])
        stroke = grad
      }
      const cometFade = 1 - collapseT * 0.25
      ctx.strokeStyle = stroke
      ctx.beginPath()
      ctx.moveTo(r.start.x, r.start.y)
      ctx.bezierCurveTo(r.c1.x, r.c1.y, r.c2.x, r.c2.y, r.end.x, r.end.y)
      ctx.globalAlpha = 0.18 * cometFade
      ctx.lineWidth = 5.5
      ctx.stroke()
      ctx.globalAlpha = 0.92 * cometFade
      ctx.lineWidth = 2.1
      ctx.stroke()

      if (collapseT <= 0) {
        const dotOp = 0.9 * Math.sin(Math.PI * u)
        if (dotOp > 0.005) {
          const leadPt = cubicAt(r.start, r.c1, r.c2, r.end, Math.max(0, head - 0.03))
          ctx.globalAlpha = dotOp
          ctx.fillStyle = this.pathInk
          ctx.beginPath()
          ctx.arc(leadPt.x, leadPt.y, 2.6, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }
    ctx.globalAlpha = 1
  }

  private ensureExitSvgTray(): SVGGElement {
    if (!this.exitSvgTray) {
      const { doc, host } = this.config
      this.exitSvg = svgEl('svg', {
        class: 'bento-morph-exit-svg',
        'data-bento-transient': '1',
        'aria-hidden': 'true',
        viewBox: `0 0 ${doc.size.width} ${doc.size.height}`,
        width: doc.size.width,
        height: doc.size.height,
      })
      this.exitSvg.style.setProperty('--bento-morph-exit-ink', this.exitInk)
      this.exitSvgTray = svgEl('g', { class: 'bento-morph-exit-tray' })
      this.exitSvg.appendChild(this.exitSvgTray)
      host.appendChild(this.exitSvg)
    }
    return this.exitSvgTray
  }

  private ensureGhostLayer(): HTMLDivElement {
    if (!this.ghostLayer) {
      this.ghostLayer = document.createElement('div')
      this.ghostLayer.className = 'bento-morph-ghosts'
      this.ghostLayer.setAttribute('data-bento-transient', '1')
      this.ghostLayer.setAttribute('aria-hidden', 'true')
      this.ghostLayer.style.setProperty('--bento-morph-ink', this.pathInk)
      this.ghostLayer.style.setProperty('--bento-morph-exit-ink', this.exitInk)
      this.config.host.appendChild(this.ghostLayer)
    }
    return this.ghostLayer
  }

  private ensureExitGhostTray(): HTMLDivElement {
    if (!this.exitGhostTray) {
      const layer = this.ensureGhostLayer()
      this.exitGhostTray = document.createElement('div')
      this.exitGhostTray.className = 'bento-morph-ghost-tray'
      layer.appendChild(this.exitGhostTray)
    }
    return this.exitGhostTray
  }

  private spawnGhost(srcNode: HTMLElement, rect: SymbolRect, kind: 'exit' | 'move'): HTMLDivElement {
    const parent = kind === 'exit' ? this.ensureExitGhostTray() : this.ensureGhostLayer()
    const wrap = document.createElement('div')
    wrap.className = `bento-morph-ghost bento-morph-ghost-${kind}`
    wrap.style.left = `${rect.x}px`
    wrap.style.top = `${rect.y}px`
    wrap.style.width = `${rect.w}px`
    wrap.style.height = `${rect.h}px`

    const cs = this.styles.get(srcNode) ?? readGhostStyle(srcNode)
    wrap.style.fontFamily = cs.fontFamily
    wrap.style.fontSize = cs.fontSize
    wrap.style.fontWeight = cs.fontWeight
    wrap.style.fontStyle = cs.fontStyle
    wrap.style.lineHeight = cs.lineHeight
    if (kind === 'move') wrap.style.color = cs.color

    const clone = srcNode.cloneNode(true) as Element
    stripSymbolAttributes(clone, kind === 'move')
    if (srcNode.namespaceURI === MATH_NS) {
      const math = document.createElementNS(MATH_NS, 'math')
      math.appendChild(clone)
      wrap.appendChild(math)
    } else {
      wrap.appendChild(clone)
    }
    parent.appendChild(wrap)
    return wrap
  }

  private drawTrayExit(
    { rect: box, delay, duration: markDur }: TimedBox,
    items: ReadonlyArray<KeyedRect>,
    slot: Point2D | undefined,
    trayScale: number,
  ) {
    const svgTray = this.ensureExitSvgTray()
    const ghosts: Array<{ el: HTMLDivElement; rect: SymbolRect }> = []
    for (const item of items) {
      const srcNode = this.fromNodes.get(item.key)
      if (srcNode) {
        ghosts.push({ el: this.spawnGhost(srcNode, item.rect, 'exit'), rect: item.rect })
      }
    }

    const perim = 2 * (box.w + box.h)
    const frame = svgEl('rect', {
      class: 'bento-morph-box bento-morph-box-exit',
      x: box.x,
      y: box.y,
      width: box.w,
      height: box.h,
      rx: 5,
      'stroke-dasharray': perim,
      'stroke-dashoffset': perim,
    })
    svgTray.appendChild(frame)

    const glideDur = Math.max(0.05, Math.min(this.config.duration - delay, Math.max(markDur * 1.45, 0.35)))
    this.exits.push({ box, delay, markDur, glideDur, slot, trayScale, perim, frame, ghosts })
  }

  private drawFadeEnter({ delay, duration: enterDur }: TimedBox, items: ReadonlyArray<KeyedRect>) {
    const tokenNodes: HTMLElement[] = []
    for (const item of items) {
      const node = this.toNodes.get(item.key)
      if (node) tokenNodes.push(node)
    }
    if (!tokenNodes.length) return
    for (const node of tokenNodes) node.style.opacity = '0'
    this.enters.push({ delay, duration: Math.max(0.05, enterDur), nodes: tokenNodes })
  }

  private drawRay(start: Point2D, end: Point2D, delay: number, moveDuration: number) {
    const { control1, control2 } = morphCurve(start, end)
    // computed, never measured: getTotalLength() forces a layout
    const guideLen = cubicLength(start, control1, control2, end)
    this.rays.push({
      start,
      c1: control1,
      c2: control2,
      end,
      delay,
      moveDuration: Math.max(0.01, moveDuration),
      guideLen,
    })
  }
}

function paintExitItem(ex: ExitSpec, t: number) {
  const { box, markDur, glideDur, slot, trayScale, perim, frame, ghosts } = ex
  const elapsed = t * glideDur
  const drawP = ease(MORPH_EASE, clamp01(elapsed / Math.max(markDur, 0.01)))
  const glideP = ease(MORPH_EASE, clamp01(elapsed / Math.max(glideDur, 0.01)))

  const sc = slot ? 1 + (trayScale - 1) * glideP : 1
  const curX = slot ? box.x + (slot.x - box.x) * glideP : box.x
  const curY = slot ? box.y + (slot.y - box.y) * glideP : box.y
  const tx = curX - box.x * sc
  const ty = curY - box.y * sc

  frame.setAttribute('stroke-dashoffset', `${perim * (1 - drawP)}`)
  frame.setAttribute('transform', `translate(${tx} ${ty}) scale(${sc})`)
  frame.style.opacity = `${0.54 * drawP * (slot ? 1 : 1 - glideP)}`

  const ghostOp = slot ? 0.88 - 0.36 * glideP : 0.88 * (1 - glideP)
  for (const { el, rect } of ghosts) {
    const relX = rect.x - box.x
    const relY = rect.y - box.y
    const dx = (curX + relX * sc) - rect.x
    const dy = (curY + relY * sc) - rect.y
    el.style.transform = `translate(${dx}px, ${dy}px) scale(${sc})`
    el.style.opacity = `${ghostOp}`
  }
}

interface KeyedRect {
  key: string
  rect: SymbolRect
}

interface GhostStyle {
  fontFamily: string
  fontSize: string
  fontWeight: string
  fontStyle: string
  lineHeight: string
  color: string
}

function readGhostStyle(node: HTMLElement): GhostStyle {
  const cs = getComputedStyle(node)
  return {
    fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight,
    fontStyle: cs.fontStyle, lineHeight: cs.lineHeight, color: cs.color,
  }
}

/** Length of a cubic Bézier, from 24 chords (well under a pixel off for these arcs). */
export function cubicLength(p0: Point2D, p1: Point2D, p2: Point2D, p3: Point2D): number {
  let len = 0
  let prev = p0
  for (let i = 1; i <= 24; i++) {
    const pt = cubicAt(p0, p1, p2, p3, i / 24)
    len += Math.hypot(pt.x - prev.x, pt.y - prev.y)
    prev = pt
  }
  return len
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

function isVisibleToken(node?: HTMLElement): boolean {
  return !node || (node.textContent?.trim() ?? '') !== ''
}

function unionSymbolRects(
  from: ReadonlyMap<string, SymbolRect>,
  fromOrigin: Point2D,
  to: ReadonlyMap<string, SymbolRect>,
  toOrigin: Point2D,
): SymbolRect {
  let x1 = Infinity
  let y1 = Infinity
  let x2 = -Infinity
  let y2 = -Infinity
  const include = (map: ReadonlyMap<string, SymbolRect>, origin: Point2D) => {
    for (const r of map.values()) {
      if (r.w <= 0 || r.h <= 0) continue
      x1 = Math.min(x1, origin.x + r.x)
      y1 = Math.min(y1, origin.y + r.y)
      x2 = Math.max(x2, origin.x + r.x + r.w)
      y2 = Math.max(y2, origin.y + r.y + r.h)
    }
  }
  include(from, fromOrigin)
  include(to, toOrigin)
  if (!Number.isFinite(x1)) return { x: toOrigin.x, y: toOrigin.y, w: 0, h: 0 }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}

function buildSymbolNodeMap(host?: HTMLElement): Map<string, HTMLElement> {
  const out = new Map<string, HTMLElement>()
  if (!host) return out
  for (const sym of Array.from(host.querySelectorAll<HTMLElement>('[data-sym]'))) {
    const key = sym.dataset.sym
    if (key) out.set(key, sym)
  }
  return out
}

function stripSymbolAttributes(el: Element, keepColor = false) {
  el.removeAttribute('data-sym')
  el.removeAttribute('data-msx')
  if (el instanceof HTMLElement || el instanceof SVGElement) {
    if (!keepColor) el.style.color = ''
    el.style.transform = ''
    el.style.opacity = ''
    el.style.willChange = ''
    el.style.clipPath = ''
  }
  for (const child of Array.from(el.children)) stripSymbolAttributes(child, keepColor)
}

function centerInside(inner: SymbolRect, outer: SymbolRect): boolean {
  const cx = inner.x + inner.w / 2
  const cy = inner.y + inner.h / 2
  return cx >= outer.x && cx <= outer.x + outer.w && cy >= outer.y && cy <= outer.y + outer.h
}

/** Collect keyed token rectangles present in `primary` but absent from `other`, shifted to slide coordinates. */
function unmatchedEntries(
  primary: ReadonlyMap<string, SymbolRect>,
  other: ReadonlyMap<string, SymbolRect>,
  origin: Point2D,
): KeyedRect[] {
  const out: KeyedRect[] = []
  for (const [key, r] of primary) {
    if (!other.has(key)) out.push({ key, rect: { x: origin.x + r.x, y: origin.y + r.y, w: r.w, h: r.h } })
  }
  return out
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, `${v}`)
  return el
}
