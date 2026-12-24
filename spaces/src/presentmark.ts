// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Present a page, follow-me half: the token a presenter carries in presence.
//
// A module with NO imports, on purpose. The sync session (sync/session.ts)
// reads `presentingSel()` on every presence beat, and that session is loaded
// straight into node by the sync rigs — so this cannot pull in the renderer,
// the block registry or anything with an extensionless import behind it.

// HOW A SESSION LEARNS SOMEBODY IS PRESENTING, without a kernel change. The
// kernel's presence frame carries exactly what the app's SyncHost.presence()
// returns — `at` (the page; `slide` on the wire) and `sel` — and nothing else
// an app can add. `sel` is a list of strings this app's peers never read (the
// people panel and the tree read `slide`), so the presenter appends ONE token
// to it: a control character, the word, then `index/total`, and `+step` once
// the presenter has opened toggles on that slide (its build steps). No id this app
// mints contains a control character; a hand-written file COULD name a block
// that way, and the worst that buys is a spurious "Follow" offer while it is
// selected — nothing reads the token as anything but a slide number.
//
// An older build receiving it keeps it in a peer record and never looks; this
// build's follower reads it with `readPresentMark`, which refuses anything that
// is not exactly that shape. Peers are untrusted input: a forged token can at
// most offer a "Follow" toast for a page that exists in YOUR copy, at an index
// clamped to that page's slides.

/** The token's prefix. U+0001 is in no id this app mints. */
export const PRESENT_MARK = '\u0001present:'

/** Where a show is: the slide, the count, and the build steps taken on that slide. */
export interface PresentAt { index: number; total: number; step?: number }

/**
 * The token for "presenting, on slide `index` of `total`, `step` toggles
 * opened on it" — `step` written only when there is one, so a slide with no
 * build steps reads `i/n` exactly as before.
 */
export function presentMark(index: number, total: number, step = 0): string {
  const k = Math.min(999, Math.max(0, Math.floor(step) || 0))
  return `${PRESENT_MARK}${Math.max(0, Math.floor(index))}/${Math.max(1, Math.floor(total))}${k ? `+${k}` : ''}`
}

/** Read a peer's presenting token out of its `sel`, or null when it has none. */
export function readPresentMark(sel: unknown): { index: number; total: number; step: number } | null {
  if (!Array.isArray(sel)) return null
  for (const s of sel) {
    if (typeof s !== 'string' || !s.startsWith(PRESENT_MARK)) continue
    const m = /^(\d{1,5})\/(\d{1,5})(?:\+(\d{1,3}))?$/.exec(s.slice(PRESENT_MARK.length))
    if (!m) return null
    const index = Number(m[1]), total = Number(m[2]), step = m[3] ? Number(m[3]) : 0
    if (total < 1 || index >= total) return null
    return { index, total, step }
  }
  return null
}

/** This tab's own show, as presence should report it — null when not presenting. */
let live: PresentAt | null = null

/** Set by present.ts on every slide change of a show this tab is GIVING. */
export function setPresenting(v: PresentAt | null): void {
  live = v
}

/** The extra `sel` entries presence carries: the token while presenting, else none. */
export function presentingSel(): string[] {
  return live ? [presentMark(live.index, live.total, live.step)] : []
}
