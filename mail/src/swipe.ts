// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Swipe to triage: the decisions, with no DOM, so a node rig can hold them
// (scripts/test-mail-swipe.ts). touch.ts binds them to the list's rows.
//
// WHAT A SWIPE IS. A finger or a pen (never a mouse: a mouse drag over a list
// is a selection or nothing) goes down on a row and moves. Until it has moved
// SLOP pixels nothing is decided, so a tap stays a tap. Then the angle
// decides, once: close enough to horizontal and the row follows the finger;
// anything steeper is a scroll, and the gesture is over for good, however far
// it drifts sideways afterwards. Nothing is run while the finger is down. On
// release past the threshold (or a quick flick past half of it) the row's
// action runs, through the same command a key runs, so undo, the toast and the
// cursor behave exactly as they do for `e` or `#`.
//
// WHICH ACTION is the viewer's choice (Preferences, Swipe actions), kept on
// this device and never in the file, like the time zone.

/** pixels a finger may wander before anything is decided */
export const SLOP = 10;
/** the steepest a drag may be and still be a swipe: 30 degrees off horizontal */
export const MAX_ANGLE = 30;
/** a flick: at least this fast (px/ms) carries a swipe past half the threshold */
export const FLICK_SPEED = 0.6;

export type Intent = 'pending' | 'swipe' | 'scroll';

/** What the first SLOP pixels of a drag mean. Decided once, never revised. */
export function intentOf(dx: number, dy: number): Intent {
  if (Math.hypot(dx, dy) < SLOP) return 'pending';
  const ax = Math.abs(dx), ay = Math.abs(dy);
  return ay <= ax * Math.tan((MAX_ANGLE * Math.PI) / 180) ? 'swipe' : 'scroll';
}

/** How far a row must travel to commit, for a row this wide. */
export function threshold(width: number): number {
  return Math.round(Math.min(160, Math.max(72, width * 0.35)));
}

/** Where the row is drawn for a finger `dx` away. A side with no action
 *  resists: it moves a third as far, and never past a quarter of the
 *  threshold, so it reads as "nothing this way". */
export function follow(dx: number, width: number, hasAction: boolean): number {
  if (hasAction) return Math.max(-width, Math.min(width, dx));
  const cap = threshold(width) / 4;
  return Math.max(-cap, Math.min(cap, dx / 3));
}

/** On release: does it commit? `speed` is px/ms in the drag's direction
 *  (positive when moving the way dx points). */
export function commits(dx: number, speed: number, width: number, hasAction: boolean): boolean {
  if (!hasAction) return false;
  const th = threshold(width);
  const far = Math.abs(dx);
  return far >= th || (far >= th / 2 && speed >= FLICK_SPEED);
}

/** The side a drag is on. */
export const sideOf = (dx: number): 'left' | 'right' => (dx < 0 ? 'left' : 'right');

// ───────────────────────────────────────────────────── the viewer's choice

/** The commands a swipe may run, in the order Preferences lists them. Each is
 *  a command id (commands.ts); 'none' turns that side off. */
export const SWIPE_CHOICES = ['mail.archive', 'mail.delete', 'mail.read-toggle', 'mail.star', 'none'] as const;
export type SwipeChoice = typeof SWIPE_CHOICES[number];
export interface SwipePrefs { right: SwipeChoice; left: SwipeChoice }

export const SWIPE_DEFAULTS: SwipePrefs = { right: 'mail.archive', left: 'mail.delete' };
export const SWIPE_KEY = 'bento-mail-swipe';

const isChoice = (v: unknown): v is SwipeChoice => typeof v === 'string' && (SWIPE_CHOICES as readonly string[]).includes(v);

/** Read the stored preference. Anything unreadable or unknown (a newer build's
 *  command, a hand edit) falls back to the default for that side alone. */
export function parseSwipePrefs(text: string | null): SwipePrefs {
  let o: unknown = null;
  try { o = text ? JSON.parse(text) : null; } catch { o = null; }
  const r = (o && typeof o === 'object') ? o as Record<string, unknown> : {};
  return {
    right: isChoice(r.right) ? r.right : SWIPE_DEFAULTS.right,
    left: isChoice(r.left) ? r.left : SWIPE_DEFAULTS.left,
  };
}
