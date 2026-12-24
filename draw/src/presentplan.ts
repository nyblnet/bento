// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Presenting a drawing: which steps it has, where the camera stands for each,
// and how it travels between them. Pure (no DOM), so scripts/test-draw-present.ts
// holds it in node; present.ts is the screen around it.
//
// THE STEPS ARE COMPUTED, NEVER STORED. A page with frames contributes its
// frames, in reading order; a page with none contributes itself, whole; an
// empty page contributes nothing. Pages come in their own order. Nothing about
// a presentation is in the file: a frame's place on the page is its place in
// the talk, the way a frame's members are found from positions (model.ts).
//
// READING ORDER is rows from the top, then left to right inside a row. A frame
// joins the row being built when its top is above the middle of that row's
// shortest frame so far, so a row of frames drawn by hand a little out of line
// is still one row. Ties are broken by position and then by id, never by where
// an item is stored, so every reader, and every replica of a shared drawing,
// gets the same talk.

import { isShape, type Box, type DrawDoc, type Page, type Shape } from './model.ts'

export interface Step {
  pageId: string
  /** the frame this step shows; absent = the whole page */
  frameId?: string
}

export interface Cam { x: number; y: number; z: number }

/** Room above a frame for its title (kinds.ts puts it 22 px above), and the
 *  same below, so the frame itself sits in the middle of the screen. */
export const TITLE_ROOM = 26

/** The frames on a page, in reading order. */
export function framesInOrder(page: Page): Shape[] {
  const frames = page.shapes.filter((s): s is Shape => isShape(s) && s.kind === 'frame' && s.w > 0 && s.h > 0)
  const byPos = (a: Shape, b: Shape): number => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  frames.sort(byPos)
  const rows: Shape[][] = []
  let top = 0, least = 0
  for (const f of frames) {
    const row = rows[rows.length - 1]
    if (row && f.y < top + least / 2) { row.push(f); least = Math.min(least, f.h); continue }
    rows.push([f])
    top = f.y
    least = f.h
  }
  const inRow = (a: Shape, b: Shape): number => a.x - b.x || a.y - b.y || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  return rows.flatMap((r) => r.sort(inRow))
}

/** Every step of a drawing, page by page. `hasContent` says whether a page
 *  without frames has anything to show (the caller knows how to measure). */
export function presentSteps(doc: DrawDoc, hasContent: (p: Page) => boolean = (p) => p.shapes.length > 0): Step[] {
  const out: Step[] = []
  for (const page of doc.pages) {
    const frames = framesInOrder(page)
    if (frames.length) for (const f of frames) out.push({ pageId: page.id, frameId: f.id })
    else if (hasContent(page)) out.push({ pageId: page.id })
  }
  return out
}

/** The box a step frames: a frame with room for its title, or the page's
 *  content. Null when there is nothing to frame. */
export function stepBox(page: Page, step: Step, content: () => Box | null): Box | null {
  if (!step.frameId) return content()
  const f = page.shapes.find((s) => s.id === step.frameId)
  if (!f || !isShape(f)) return null
  const room = f.text?.trim() ? TITLE_ROOM : 0
  return { x: f.x, y: f.y - room, w: f.w, h: f.h + room * 2 }
}

/** How much space a step keeps clear around what it shows, px. */
export const padFor = (W: number, H: number): number => Math.round(Math.max(16, Math.min(64, Math.min(W, H) * 0.05)))

/** The camera that shows `box` whole and centred in a W×H screen. A frame is
 *  shown as large as it fits; a whole page no larger than twice its size, so
 *  one small note does not fill a wall. */
export function camFor(box: Box, W: number, H: number, frame: boolean, least = 0.01, most = 8): Cam {
  const pad = padFor(W, H)
  const fitW = (W - pad * 2) / Math.max(box.w, 1)
  const fitH = (H - pad * 2) / Math.max(box.h, 1)
  const z = Math.min(Math.max(Math.min(fitW, fitH), least), frame ? most : Math.min(most, 2))
  return { x: box.x + box.w / 2 - W / 2 / z, y: box.y + box.h / 2 - H / 2 / z, z }
}

/** Ease in and out: slow away, quick through the middle, slow to arrive. */
export const ease = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

/** How long a move between two cameras takes, ms: longer for a longer way,
 *  never so long that a talk waits on it. */
export function travelMs(a: Cam, b: Cam, W: number, H: number): number {
  const z = Math.min(a.z, b.z)
  const dist = Math.hypot((a.x + W / 2 / a.z) - (b.x + W / 2 / b.z), (a.y + H / 2 / a.z) - (b.y + H / 2 / b.z)) * z
  const zoom = Math.abs(Math.log(b.z / a.z))
  return Math.round(Math.min(1100, 420 + Math.min(dist / Math.max(W, H), 2) * 220 + Math.min(zoom, 2) * 120))
}

/**
 * The camera `t` of the way (0…1, already eased) from `a` to `b`, in a W×H
 * screen. The middle of the screen moves straight, and the zoom moves evenly
 * in scale (so zooming in and out feel the same speed). A long way out of
 * view also pulls back a little in the middle, so the reader sees where the
 * talk is going. t = 0 is exactly `a`, and t = 1 exactly `b`.
 */
export function camAt(a: Cam, b: Cam, t: number, W: number, H: number): Cam {
  if (t <= 0) return { ...a }
  if (t >= 1) return { ...b }
  const ca = { x: a.x + W / 2 / a.z, y: a.y + H / 2 / a.z }
  const cb = { x: b.x + W / 2 / b.z, y: b.y + H / 2 / b.z }
  const span = Math.hypot(ca.x - cb.x, ca.y - cb.y) * Math.min(a.z, b.z) / Math.max(W, H, 1)
  const back = span > 0.6 ? Math.min(0.45, (span - 0.6) * 0.3) : 0
  const z = Math.exp(Math.log(a.z) + (Math.log(b.z) - Math.log(a.z)) * t) * (1 - back * Math.sin(Math.PI * t))
  const cx = ca.x + (cb.x - ca.x) * t
  const cy = ca.y + (cb.y - ca.y) * t
  return { x: cx - W / 2 / z, y: cy - H / 2 / z, z }
}

/** The step to start from when presenting "from here": the smallest frame on
 *  the open page that holds the middle of the view, else the page's first
 *  step, else the first step there is. */
export function stepHere(steps: readonly Step[], doc: DrawDoc, pageId: string, mid: { x: number; y: number }): number {
  const page = doc.pages.find((p) => p.id === pageId)
  let first = -1, best = -1, area = Infinity
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]
    if (s.pageId !== pageId) continue
    if (first < 0) first = i
    const f = s.frameId ? page?.shapes.find((x) => x.id === s.frameId) : undefined
    if (f && isShape(f) && mid.x >= f.x && mid.x <= f.x + f.w && mid.y >= f.y && mid.y <= f.y + f.h && f.w * f.h < area) { best = i; area = f.w * f.h }
  }
  return best >= 0 ? best : Math.max(0, first)
}

/** The step F5 starts from: the open page's first step. An empty page (it has
 *  none) gives the first step of a later page, else the first step there is. */
export function stepOfPage(steps: readonly Step[], doc: DrawDoc, pageId: string): number {
  const i = steps.findIndex((s) => s.pageId === pageId)
  if (i >= 0) return i
  const from = doc.pages.findIndex((p) => p.id === pageId)
  if (from < 0) return 0
  const later = new Set(doc.pages.slice(from + 1).map((p) => p.id))
  return Math.max(0, steps.findIndex((s) => later.has(s.pageId)))
}
