// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Workshop tools for sticky-note sessions: dot voting, the facilitator's
// timer, and clustering stickies by colour. THE PURE HALF: no DOM, so the rig
// (scripts/test-draw-workshop.ts) runs all of it in Node. workshopui.ts is the
// chrome around it.
//
// THE FORMAT ADDITION, and why it is shaped this way (docs/DECISIONS.md,
// 2026-12-21, "bento/draw: dot votes"):
//
//   An item may carry `votes`, an object of voter id → whole number of dots:
//     { "id": "s1", "kind": "sticky", ..., "votes": { "v3k9x0a1b2c": 2 } }
//
//   - A MAP PER VOTER, never a total: two people voting on one note at once
//     each write their own key, so under sync the map merges per key (the
//     engine has to list `votes` as an item-level map; see kernelNeeds in the
//     change that added it) and no dot is lost.
//   - The voter id is a random per-browser id kept in localStorage. It names
//     nobody: it is never shown, and it is not derived from anything.
//   - Older builds keep the key untouched (unknown keys are kept), and never
//     draw it. Nothing about a vote session (how many dots, whether a vote is
//     open) is in the file: like the timer, that is the reader's until
//     there is a shared session to hold it.
//
//   A file is somebody else's: `votesOf` reads only what can be a vote (a
//   plain id, a whole number from 1 to MAX_DOTS) and ignores the rest. The
//   file itself is not rewritten on load; a vote cast here rewrites only the
//   caster's own entry on that item, and leaves every other entry as it was.

import type { Box, Page, Shape } from './model.ts'
import { isShape, shapeBounds, uid } from './model.ts'
import { STICKY_COLORS, lookOf } from './kinds.ts'
import { safeColor } from './svg.ts'
import { MAX_DOTS, isPlainKey, isVoterId, votesBy, votesOf, voteTotal } from './votes.ts'

// ──────────────────────────────────────────────────────────────── votes

export { MAX_DOTS, MAX_VOTERS, cleanCount, isVoterId, votesBy, votesOf, voteTotal } from './votes.ts'

/** Dots each person gets unless the facilitator says otherwise. */
export const DEFAULT_DOTS = 3

/** The dots `voter` has placed on the page. */
export function dotsUsed(page: Page, voter: string): number {
  let n = 0
  for (const it of page.shapes) if (isShape(it)) n += votesBy(it, voter)
  return n
}

/** Does any item on the page carry a vote? */
export const hasVotes = (page: Page): boolean => page.shapes.some((it) => isShape(it) && voteTotal(it) > 0)

/**
 * Set `voter`'s own entry on an item to `n` dots (0 removes it), and touch
 * NOTHING else in the map: another voter's entry stays exactly as the file
 * has it, even one this build would not count (an id or a count a newer
 * build allows, a voter past MAX_VOTERS). Under sync that is also the per-key
 * write the merge needs. Keys come out sorted, so the same votes are always
 * the same bytes; only prototype-named keys, which no build writes, are left
 * out.
 */
function writeOwn(it: Shape, voter: string, n: number): void {
  const raw = it.votes && typeof it.votes === 'object' && !Array.isArray(it.votes) ? it.votes as Record<string, unknown> : {}
  const keys = new Set(Object.keys(raw).filter(isPlainKey))
  if (n > 0) keys.add(voter)
  else keys.delete(voter)
  const o: Record<string, unknown> = {}
  for (const k of [...keys].sort()) o[k] = k === voter ? n : raw[k]
  if (keys.size) it.votes = o
  else delete it.votes
}

export type CastResult = 'ok' | 'none-left' | 'not-shape' | 'bad-voter'

/**
 * Add one of `voter`'s dots to item `id`, if they have one left of `dots`.
 * Edits the page in place; the caller wraps it in a store change.
 */
export function castVote(page: Page, id: string, voter: string, dots: number): CastResult {
  if (!isVoterId(voter)) return 'bad-voter'
  const it = page.shapes.find((s) => s.id === id)
  if (!it || !isShape(it)) return 'not-shape'
  if (dotsUsed(page, voter) >= Math.min(Math.max(1, Math.floor(dots) || 1), MAX_DOTS)) return 'none-left'
  const mine = votesBy(it, voter)
  if (mine >= MAX_DOTS) return 'none-left'
  writeOwn(it, voter, mine + 1)
  return 'ok'
}

/** Take back one of `voter`'s dots from item `id`. False if they had none there. */
export function retractVote(page: Page, id: string, voter: string): boolean {
  if (!isVoterId(voter)) return false
  const it = page.shapes.find((s) => s.id === id)
  if (!it || !isShape(it)) return false
  const mine = votesBy(it, voter)
  if (!mine) return false
  writeOwn(it, voter, mine - 1)
  return true
}

/** Remove every vote on the page. True if there was one. */
export function clearVotes(page: Page): boolean {
  let any = false
  for (const it of page.shapes) {
    if (!isShape(it) || !('votes' in it)) continue
    delete it.votes
    any = true
  }
  return any
}

/** Top to bottom in bands of 40 px, then left to right: the order Tab walks
 *  (canvas.ts readingOrder), with the id as the last word so a tie is never
 *  decided by array order. */
export const readingCmp = (a: Shape, b: Shape): number =>
  (Math.round(a.y / 40) - Math.round(b.y / 40)) || a.x - b.x || a.y - b.y || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

export interface Ranked {
  id: string
  /** 1-based; items with the same total share a rank (1, 2, 2, 4) */
  rank: number
  total: number
  /** the dots of the voter asked about */
  mine: number
}

/** The items with dots, most first; a tie goes in reading order. */
export function tally(page: Page, voter = ''): Ranked[] {
  const rows: Array<{ s: Shape; total: number; mine: number }> = []
  for (const it of page.shapes) {
    if (!isShape(it)) continue
    const v = votesOf(it)
    let total = 0
    for (const n of v.values()) total += n
    if (total > 0) rows.push({ s: it, total, mine: v.get(voter) ?? 0 })
  }
  rows.sort((a, b) => b.total - a.total || readingCmp(a.s, b.s))
  const out: Ranked[] = []
  rows.forEach((r, i) => {
    const rank = i > 0 && rows[i - 1].total === r.total ? out[i - 1].rank : i + 1
    out.push({ id: r.s.id, rank, total: r.total, mine: r.mine })
  })
  return out
}

/** A random voter id: not derived from anything, so it says nothing about
 *  who holds it. */
export const newVoterId = (): string => uid('v')

const VOTER_KEY = 'bento-draw:voter'
let memo = ''

/** This browser's voter id: kept in localStorage, or for this tab only when
 *  storage is refused (a private window, a sandboxed frame). */
export function voterId(): string {
  if (memo) return memo
  try {
    const kept = globalThis.localStorage?.getItem(VOTER_KEY)
    if (isVoterId(kept)) return (memo = kept)
    memo = newVoterId()
    globalThis.localStorage?.setItem(VOTER_KEY, memo)
  } catch {
    memo ||= newVoterId()
  }
  return memo
}

// ──────────────────────────────────────────────────────────────── timer

/** The longest timer: three hours. */
export const MAX_TIMER_MS = 3 * 60 * 60 * 1000

/**
 * What a person typed as a duration, in ms, or null. "5" is five minutes,
 * "2:30" two and a half, "1:00:00" an hour, "1.5" ninety seconds. Zero,
 * negative, beyond three hours or anything else: null.
 */
export function parseDuration(text: unknown): number | null {
  if (typeof text !== 'string') return null
  const s = text.trim().replace(',', '.')
  if (!s || s.length > 12) return null
  let ms: number
  if (/^\d+(\.\d+)?$/.test(s)) ms = Number(s) * 60_000
  else {
    const m = /^(?:(\d{1,2}):)?(\d{1,3}):(\d{2})$/.exec(s)
    if (!m) return null
    const sec = Number(m[3])
    if (sec >= 60 || (m[1] !== undefined && Number(m[2]) >= 60)) return null
    ms = ((Number(m[1] ?? 0) * 60 + Number(m[2])) * 60 + sec) * 1000
  }
  ms = Math.round(ms / 1000) * 1000
  return Number.isFinite(ms) && ms >= 1000 && ms <= MAX_TIMER_MS ? ms : null
}

/** Remaining time as a clock: "4:05", "0:09", "1:02:03". Whole seconds,
 *  rounded UP, so "0:00" shows only when the time is over. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil((Number.isFinite(ms) ? ms : 0) / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const ss = String(s).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

export type TimerState = 'idle' | 'running' | 'paused' | 'done'

/**
 * The facilitator's timer as a state machine over a clock the caller passes
 * in. Nothing here schedules anything: the chrome ticks it and acts on what
 * `tick` says, so a rig drives it with a number.
 */
export class TimerModel {
  state: TimerState = 'idle'
  /** the length it was started with, plus whatever was added */
  total = 0
  private endsAt = 0
  private left = 0

  start(ms: number, now: number): void {
    const len = Math.min(Math.max(1000, Math.round(ms)), MAX_TIMER_MS)
    this.total = len
    this.endsAt = now + len
    this.left = len
    this.state = 'running'
  }

  remaining(now: number): number {
    if (this.state === 'running') return Math.max(0, this.endsAt - now)
    if (this.state === 'paused') return this.left
    return 0
  }

  pause(now: number): void {
    if (this.state !== 'running') return
    this.left = Math.max(0, this.endsAt - now)
    this.state = 'paused'
  }

  resume(now: number): void {
    if (this.state !== 'paused') return
    this.endsAt = now + this.left
    this.state = 'running'
  }

  /** Add time (a minute, usually); a finished timer starts again with it. */
  add(ms: number, now: number): void {
    if (this.state === 'idle' || this.state === 'done') { this.start(ms, now); return }
    const room = MAX_TIMER_MS - this.remaining(now)
    const by = Math.max(0, Math.min(ms, room))
    this.total += by
    if (this.state === 'running') this.endsAt += by
    else this.left += by
  }

  stop(): void {
    this.state = 'idle'
    this.total = 0
  }

  /** Advance to `now`. True exactly once: on the tick that finds the time up. */
  tick(now: number): boolean {
    if (this.state !== 'running' || now < this.endsAt) return false
    this.state = 'done'
    return true
  }
}

// ──────────────────────────────────────────────────────────── clustering

/** Room between notes in a cluster, between clusters, and inside a frame. */
export const CLUSTER_GAP = 16
export const CLUSTER_SPACE = 64
export const FRAME_PAD = 24
/** The room a frame's title takes above it (kinds.ts frame textBox). */
const FRAME_TITLE = 26
const SNAP = 8

/** The colour a sticky is grouped by: its fill, lower case, or the kind's. */
export const fillKey = (s: Shape): string => safeColor(lookOf(s).fill, '#ffe08a').toLowerCase()

/** The palette's English name for a fill, or null for a colour of its own. */
export function colourName(fill: string): string | null {
  const c = STICKY_COLORS.find((x) => x.fill.toLowerCase() === fill.toLowerCase())
  return c ? c.name : null
}

export interface ClusterPlan {
  /** id → where its box goes */
  moves: Map<string, { x: number; y: number }>
  /** one per colour, in the order laid out */
  groups: Array<{ fill: string; ids: string[]; box: { x: number; y: number; w: number; h: number } }>
}

/** The stickies a cluster would move: the ones in `ids` (stickies inside a
 *  frame in `ids` count), else every one on the page. Locked notes stay. */
export function clusterable(page: Page, ids?: ReadonlySet<string> | null): Shape[] {
  const all = page.shapes.filter((s): s is Shape => isShape(s) && s.kind === 'sticky' && !s.locked)
  if (!ids || !ids.size) return all
  const frames = page.shapes.filter((s): s is Shape => isShape(s) && s.kind === 'frame' && ids.has(s.id))
  const inFrame = (s: Shape): boolean => frames.some((f) => {
    const cx = s.x + s.w / 2, cy = s.y + s.h / 2
    return cx >= f.x && cx <= f.x + f.w && cy >= f.y && cy <= f.y + f.h
  })
  const picked = all.filter((s) => ids.has(s.id) || inFrame(s))
  return picked.length >= 2 ? picked : all
}

/** What a cluster must not land on: every shape on the page that is not
 *  being moved, frames aside (a frame is a region, and notes may sit in it). */
export function obstaclesFor(page: Page, notes: Shape[]): Box[] {
  const moving = new Set(notes.map((s) => s.id))
  return page.shapes.filter((s): s is Shape => isShape(s) && s.kind !== 'frame' && !moving.has(s.id)).map(shapeBounds)
}

/**
 * Where each sticky goes when grouped by colour: one tidy grid per colour,
 * the grids side by side, starting at the top-left corner of the notes as
 * they are (snapped to the grid). The palette's colours come first in its
 * order, then any other colour by its value; inside a grid the notes keep
 * their reading order. DETERMINISTIC: the same notes give the same plan.
 * `frames` leaves room for a frame round each grid (and its title above).
 *
 * The grids never land on an `obstacle` (obstaclesFor): while they would,
 * the whole row moves down, below what it would cover. Null under two notes.
 */
export function planClusters(notes: Shape[], frames: boolean, obstacles: Box[] = []): ClusterPlan | null {
  if (notes.length < 2) return null
  const byFill = new Map<string, Shape[]>()
  for (const s of [...notes].sort(readingCmp)) {
    const k = fillKey(s)
    const g = byFill.get(k)
    if (g) g.push(s)
    else byFill.set(k, [s])
  }
  const palette = STICKY_COLORS.map((c) => c.fill.toLowerCase())
  const order = [...byFill.keys()].sort((a, b) => {
    const ia = palette.indexOf(a), ib = palette.indexOf(b)
    if (ia >= 0 || ib >= 0) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
    return a < b ? -1 : a > b ? 1 : 0
  })
  const snap = (v: number): number => Math.round(v / SNAP) * SNAP
  // laid out by what each note covers, its turn included (a note turned 45°
  // takes 1.4 times its width), so turned notes never overlap
  const bounds = new Map(notes.map((s) => [s.id, shapeBounds(s)]))
  const bx = (s: Shape): Box => bounds.get(s.id)!
  const x0 = snap(Math.min(...notes.map((s) => bx(s).x)))
  const y0 = snap(Math.min(...notes.map((s) => bx(s).y)))
  const pad = frames ? FRAME_PAD : 0
  const plan: ClusterPlan = { moves: new Map(), groups: [] }
  let x = x0
  for (const fill of order) {
    const g = byFill.get(fill)!
    const cols = Math.ceil(Math.sqrt(g.length))
    const rows = Math.ceil(g.length / cols)
    const cw = Math.ceil(Math.max(...g.map((s) => bx(s).w)))
    const ch = Math.ceil(Math.max(...g.map((s) => bx(s).h)))
    g.forEach((s, i) => {
      const c = i % cols, r = Math.floor(i / cols)
      const b = bx(s)
      // centred in its cell, so notes of different sizes still line up; the
      // shape's own x/y sits (s.x - b.x) inside what it covers
      plan.moves.set(s.id, {
        x: x + pad + c * (cw + CLUSTER_GAP) + Math.round((cw - b.w) / 2 + (s.x - b.x)),
        y: y0 + pad + r * (ch + CLUSTER_GAP) + Math.round((ch - b.h) / 2 + (s.y - b.y)),
      })
    })
    const w = cols * cw + (cols - 1) * CLUSTER_GAP + pad * 2
    const h = rows * ch + (rows - 1) * CLUSTER_GAP + pad * 2
    plan.groups.push({ fill, ids: g.map((s) => s.id), box: { x, y: y0, w, h } })
    x = snap(x + w + CLUSTER_SPACE)
  }
  // Down, past whatever the row would cover. Each pass moves below at least
  // one more obstacle, so it ends; at most once per obstacle.
  const title = frames ? FRAME_TITLE : 0
  const width = x - CLUSTER_SPACE - x0
  const height = Math.max(...plan.groups.map((g) => g.box.h))
  let dy = 0
  for (let pass = 0; pass <= obstacles.length; pass++) {
    const area = { x: x0 - CLUSTER_GAP, y: y0 + dy - title - CLUSTER_GAP, w: width + CLUSTER_GAP * 2, h: height + title + CLUSTER_GAP * 2 }
    const hit = obstacles.filter((b) => b.x < area.x + area.w && area.x < b.x + b.w && b.y < area.y + area.h && area.y < b.y + b.h)
    if (!hit.length) break
    dy = Math.ceil((Math.max(...hit.map((b) => b.y + b.h)) + CLUSTER_GAP + title - y0) / SNAP) * SNAP
  }
  if (dy) {
    for (const p of plan.moves.values()) p.y += dy
    for (const g of plan.groups) g.box.y += dy
  }
  return plan
}

/**
 * Carry out a plan on the page: move the notes and, with `frameName`, put a
 * frame round each group, titled with what `frameName` calls its colour,
 * behind everything. Returns the new frames' ids.
 */
export function applyClusters(page: Page, plan: ClusterPlan, frameName?: (fill: string) => string): string[] {
  for (const it of page.shapes) {
    const to = plan.moves.get(it.id)
    if (to && isShape(it)) { it.x = to.x; it.y = to.y }
  }
  if (!frameName) return []
  const made: Shape[] = plan.groups.map((g) => ({
    id: uid('s'), kind: 'frame', x: g.box.x, y: g.box.y, w: g.box.w, h: g.box.h, text: frameName(g.fill).slice(0, 200),
  }))
  // frames go behind what they hold
  page.shapes.unshift(...made)
  return made.map((f) => f.id)
}
