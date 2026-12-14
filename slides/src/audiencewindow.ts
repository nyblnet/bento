// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Pure coordination rules for dual-window presenting (GitHub discussion #959):
// main window holds the speaker/presenter view, popup window holds the clean
// audience slide stage. DOM-free so the fast rig tests every transition directly.

/** Full-stage cover over the audience slides: normal show, black, or white. */
export type CurtainMode = 'none' | 'black' | 'white'

/** Toggle the requested curtain: pressing the active one returns to the show,
 *  pressing the other switches straight across without flashing the slide. */
export function toggleCurtain(current: CurtainMode, target: 'black' | 'white'): CurtainMode {
  return current === target ? 'none' : target
}

/** Actions a keyboard shortcut in speaker view or on the stage can trigger. */
export type PresentAction =
  | 'next'
  | 'prev'
  | 'first'
  | 'last'
  | 'black'
  | 'white'
  | 'laser'
  | 'reduce'
  | 'fullscreen'
  | 'grid'
  | 'speaker'
  | 'exit'
  | null

export interface KeyLike {
  key: string
  keyCode?: number
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  repeat?: boolean
}

const hasShortcutModifier = (ev: KeyLike): boolean => !!(ev.ctrlKey || ev.metaKey || ev.altKey)

/** Keyboard mapping inside the speaker/presenter view (both main-window dual
 *  mode and the legacy speaker popup). Modifiers stay with the browser. */
export function classifySpeakerKey(
  ev: KeyLike,
  opts: { gridOpen: boolean; isMainWindow: boolean },
): PresentAction {
  if (hasShortcutModifier(ev)) return null
  const k = ev.key
  if (k === 'ArrowRight' || k === 'PageDown' || k === ' ' || k === 'n') return 'next'
  if (k === 'ArrowLeft' || k === 'PageUp' || k === 'p') return 'prev'
  if (k === 'Home') return 'first'
  if (k === 'End') return 'last'
  if (k === 'b' || k === 'B') return 'black'
  if (k === 'w' || k === 'W') return 'white'
  if (k === 'g' || k === 'G') return 'grid'
  if (k === 'l' || k === 'L') return ev.repeat ? null : 'laser'
  if (k === 'm' || k === 'M') return 'reduce'
  if (k === 'Escape') {
    if (opts.gridOpen) return 'grid'
    return opts.isMainWindow ? 'exit' : null
  }
  return null
}

const LEGACY_STAGE_KEYS: Record<number, string> = {
  32: ' ',
  33: 'PageUp',
  34: 'PageDown',
  35: 'End',
  36: 'Home',
  37: 'ArrowLeft',
  39: 'ArrowRight',
}

/** Keyboard mapping on the audience slide stage (both single-window present
 *  and the dual-window audience popup). */
export function classifyStageKey(
  ev: KeyLike,
  opts: { overviewOpen: boolean; isAudiencePopup: boolean; isFullscreen?: boolean },
): PresentAction {
  if (hasShortcutModifier(ev)) return null
  const k = ev.key || (ev.keyCode ? LEGACY_STAGE_KEYS[ev.keyCode] : '') || ''
  if (k === 'Escape') {
    if (opts.overviewOpen) return null
    // In dual-window mode while fullscreen, Esc exits fullscreen first (the
    // browser handles it) rather than killing the whole presentation.
    if (opts.isAudiencePopup && opts.isFullscreen) return null
    return 'exit'
  }
  if (k === 's' || k === 'S') {
    // Never open a speaker popup on top of an audience-only window — the main
    // window is already showing speaker view.
    return opts.isAudiencePopup ? null : 'speaker'
  }
  if (k === 'f' || k === 'F') return 'fullscreen'
  if (k === 'm' || k === 'M') return 'reduce'
  if (k === 'l' || k === 'L') return ev.repeat ? null : 'laser'
  if (k === 'b' || k === 'B') return 'black'
  if (k === 'w' || k === 'W') return 'white'
  if (k === 'Home') return 'first'
  if (k === 'End') return 'last'
  if (k === 'ArrowRight' || k === 'PageDown' || k === ' ') return 'next'
  if (k === 'ArrowLeft' || k === 'PageUp') return 'prev'
  return null
}

/** Generous default popup dimensions for the audience window on the current
 *  display — no Window Management permission requested (see screens.ts). */
export function audienceWindowFeatures(availWidth = 1440, availHeight = 900): string {
  const w = Math.min(1280, Math.max(800, Math.round((availWidth || 1440) * 0.78)))
  const h = Math.min(800, Math.max(520, Math.round((availHeight || 900) * 0.78)))
  return `width=${w},height=${h}`
}

/** Leaving fullscreen ends a single-window fullscreen show, but in dual-window
 *  mode dropping the audience window out of fullscreen keeps the show alive so
 *  the presenter can drag or share it windowed. */
export function shouldExitOnFullscreenLeave(opts: {
  wentFullscreen: boolean
  exited: boolean
  openingSpeaker: boolean
  isAudiencePopup: boolean
}): boolean {
  if (opts.isAudiencePopup) return false
  return opts.wentFullscreen && !opts.exited && !opts.openingSpeaker
}

/** Whether the audience popup should show its unobtrusive fullscreen hint pill. */
export function shouldShowAudienceFsHint(opts: {
  isAudiencePopup: boolean
  isFullscreen: boolean
}): boolean {
  return opts.isAudiencePopup && !opts.isFullscreen
}

/** Session lifecycle state machine for dual-window presenting: handles popup
 *  blocking, current slide tracking, external popup close, and idempotent exit. */
export class DualWindowSession {
  active = false
  slideIndex = 0
  curtain: CurtainMode = 'none'
  audienceOpen = false

  start(openPopup: () => boolean, startIndex: number): { ok: true } | { ok: false; reason: 'already-active' | 'popup-blocked' } {
    if (this.active) return { ok: false, reason: 'already-active' }
    if (!openPopup()) return { ok: false, reason: 'popup-blocked' }
    this.active = true
    this.audienceOpen = true
    this.slideIndex = Math.max(0, startIndex)
    this.curtain = 'none'
    return { ok: true }
  }

  setSlide(index: number): void {
    if (!this.active) return
    this.slideIndex = Math.max(0, index)
  }

  toggleCurtain(target: 'black' | 'white'): CurtainMode {
    this.curtain = toggleCurtain(this.curtain, target)
    return this.curtain
  }

  /** Called when the audience popup is closed externally by the user. */
  onAudienceClosed(): { shouldExit: boolean; lastIndex: number } {
    this.audienceOpen = false
    if (!this.active) return { shouldExit: false, lastIndex: this.slideIndex }
    this.active = false
    this.curtain = 'none'
    return { shouldExit: true, lastIndex: this.slideIndex }
  }

  /** Idempotent exit requested from speaker view (Esc / End show) or teardown. */
  exit(): { wasActive: boolean; lastIndex: number; shouldCloseAudience: boolean } {
    if (!this.active) return { wasActive: false, lastIndex: this.slideIndex, shouldCloseAudience: false }
    const shouldCloseAudience = this.audienceOpen
    this.active = false
    this.audienceOpen = false
    this.curtain = 'none'
    return { wasActive: true, lastIndex: this.slideIndex, shouldCloseAudience }
  }
}
