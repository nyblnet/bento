// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * Auto-advancing standalone slideshow engine (discussion #822).
 *
 * Pure and DOM-free so scripts/test-slides-autoadvance.ts can drive every
 * resolution rule and timer transition deterministically with fake timers.
 *
 * Timing resolution precedence for the slide on screen:
 *   1. Missing slide → 0 (manual).
 *   2. Explicit finite `slide.autoAdvance` → clamped to [0, 3600].
 *      Setting `0` on a slide explicitly holds manually even when a deck-wide
 *      `doc.present.autoAdvance` is configured.
 *   3. A slide outside the walk — an interactive state (`slide.stateOf`) or a
 *      hidden, link-only slide (`slide.hidden`) — without an explicit
 *      `slide.autoAdvance` → 0. Somebody went there on purpose, often to answer
 *      a question: it holds until they leave, unless the author gave that very
 *      slide a time.
 *   4. Deck-wide `doc.present.autoAdvance` > 0 → clamped to [0, 3600].
 *   5. Otherwise → 0 (manual).
 *
 * Strictly additive: older shells ignore `slide.autoAdvance`,
 * `doc.present.autoAdvance`, and `doc.present.loop` and play manually.
 */

import type { BentoDoc, Slide } from './model.ts'

export const AUTO_ADVANCE_MIN = 0
export const AUTO_ADVANCE_MAX = 3600

function clampSeconds(seconds: number): number {
  if (!Number.isFinite(seconds)) return 0
  return Math.min(AUTO_ADVANCE_MAX, Math.max(AUTO_ADVANCE_MIN, seconds))
}

/**
 * Effective auto-advance hold duration in seconds for `slide` within `doc`.
 * Returns `0` when the slide should wait for manual navigation.
 */
export function resolveAutoAdvanceSeconds(
  slide: Pick<Slide, 'autoAdvance' | 'stateOf' | 'hidden'> | undefined,
  doc: Pick<BentoDoc, 'present'>,
): number {
  if (!slide) return 0
  if (typeof slide.autoAdvance === 'number' && Number.isFinite(slide.autoAdvance)) {
    return clampSeconds(slide.autoAdvance)
  }
  if (slide.stateOf || slide.hidden) return 0
  const deck = doc.present?.autoAdvance
  if (typeof deck === 'number' && Number.isFinite(deck) && deck > 0) {
    return clampSeconds(deck)
  }
  return 0
}

/**
 * True when the deck uses auto-advance anywhere (deck-wide default > 0 or any
 * slide carrying an explicit `autoAdvance > 0`). Controls whether the present
 * mode `A` pause/resume shortcut and speaker-view toggle are active.
 */
export function isDeckAutoAdvanceEnabled(
  doc: Pick<BentoDoc, 'slides' | 'present'>,
): boolean {
  const deck = doc.present?.autoAdvance
  if (typeof deck === 'number' && Number.isFinite(deck) && deck > 0) return true
  for (const slide of doc.slides ?? []) {
    if (typeof slide.autoAdvance === 'number' && Number.isFinite(slide.autoAdvance) && slide.autoAdvance > 0) {
      return true
    }
  }
  return false
}

export interface AutoAdvanceTimers<Handle = ReturnType<typeof setTimeout>> {
  setTimeout: (fn: () => void, ms: number) => Handle
  clearTimeout: (handle: Handle) => void
}

const DEFAULT_TIMERS: AutoAdvanceTimers<ReturnType<typeof setTimeout>> = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle),
}

/**
 * Deterministic timer controller for presentation auto-advance.
 *
 * Separates user pause (`pause()`/`resume()`/`togglePause()`) from automatic
 * suspension (`setSuspended(true)` for blackout, hidden tab, overview, or
 * following a live broadcast) so lifting a suspension never overrides an
 * explicit user pause, and changing slides while paused/suspended records the
 * new slide's interval ready to arm once resumed/un-suspended.
 */
export class AutoAdvanceController<Handle = ReturnType<typeof setTimeout>> {
  private paused = false
  private suspended = false
  private disposed = false
  private delayMs = 0
  private handle: Handle | null = null
  private readonly onTick: () => void
  private readonly timers: AutoAdvanceTimers<Handle>

  constructor(
    onTick: () => void,
    timers: AutoAdvanceTimers<Handle> = DEFAULT_TIMERS as unknown as AutoAdvanceTimers<Handle>,
  ) {
    this.onTick = onTick
    this.timers = timers
  }

  get isPaused(): boolean {
    return this.paused
  }

  get isSuspended(): boolean {
    return this.suspended
  }

  get isActive(): boolean {
    return this.handle !== null
  }

  /** Suspended, and it will go on by itself once that is lifted. */
  get isWaiting(): boolean {
    return this.suspended && !this.paused && !this.disposed && this.delayMs > 0
  }

  get currentDelayMs(): number {
    return this.delayMs
  }

  private cancelTimer(): void {
    if (this.handle !== null) {
      this.timers.clearTimeout(this.handle)
      this.handle = null
    }
  }

  private arm(): void {
    this.cancelTimer()
    if (this.disposed || this.paused || this.suspended || this.delayMs <= 0) return
    const delay = this.delayMs
    this.handle = this.timers.setTimeout(() => {
      this.handle = null
      if (this.disposed || this.paused || this.suspended) return
      this.onTick()
    }, delay)
  }

  /**
   * Schedule the next advance after `seconds` (resetting any in-flight timer).
   * Passing `<= 0` or a non-finite value clears the schedule and holds manually.
   */
  schedule(seconds: number): void {
    if (this.disposed) return
    const s = typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0
      ? clampSeconds(seconds)
      : 0
    this.delayMs = Math.round(s * 1000)
    if (this.delayMs <= 0) {
      this.cancelTimer()
      return
    }
    this.arm()
  }

  /** User pause (e.g. `A` key or speaker-view toggle). */
  pause(): void {
    if (this.disposed || this.paused) return
    this.paused = true
    this.cancelTimer()
  }

  /** User resume; re-arms the current slide's interval if active and not suspended. */
  resume(): void {
    if (this.disposed || !this.paused) return
    this.paused = false
    this.arm()
  }

  /** Toggle user pause; returns the new `isPaused` state. */
  togglePause(): boolean {
    if (this.paused) this.resume()
    else this.pause()
    return this.paused
  }

  /**
   * Automatic suspension (blackout, hidden tab, overview, broadcast follow).
   * Re-arms when lifted unless the user has explicitly paused.
   */
  setSuspended(on: boolean): void {
    const next = !!on
    if (this.disposed || this.suspended === next) return
    this.suspended = next
    if (next) this.cancelTimer()
    else this.arm()
  }

  /** Clear any scheduled timer and forget the current slide's delay. */
  clear(): void {
    this.delayMs = 0
    this.cancelTimer()
  }

  /** Permanently stop and clear the controller (called on presentation exit). */
  dispose(): void {
    this.disposed = true
    this.delayMs = 0
    this.cancelTimer()
  }
}
