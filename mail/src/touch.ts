// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Swipe to triage, on the list's rows, and the Preferences rows that choose
// what a swipe does. The decisions (slop, angle, threshold, flick, the stored
// choice) are in swipe.ts and tested without a browser; this file only reads
// pointers and moves boxes.
//
// THE RULES IT KEEPS, each one a way touch lists go wrong:
// - Touch and pen only. A mouse drag does nothing here.
// - Rows are `touch-action: pan-y`: vertical scrolling stays the browser's
//   own, and when the browser takes a drag for a scroll it sends
//   pointercancel, which ends the gesture with nothing done.
// - Nothing runs on pointerdown or while the finger is down. A command runs
//   only on pointerup past the threshold. A tap is left alone, so it opens the
//   conversation through the list's ordinary click.
// - A completed swipe runs the command by id (commands.ts) on the swiped
//   row's conversation, never on whichever one happens to be open.
// - Reduced motion: the row still follows the finger (the person is moving
//   it), but the snap back and the fly out are instant.
//
// Nothing here reads message text: the strip shows a command's label.

import './touch.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';
import { icon, mem } from './mail-ui.ts';
import type { AppContext } from './ctx.ts';
import {
  intentOf, follow, commits, threshold, sideOf, parseSwipePrefs,
  SWIPE_CHOICES, SWIPE_KEY, type Intent, type SwipeChoice, type SwipePrefs,
} from './swipe.ts';

const LOOK: Record<Exclude<SwipeChoice, 'none'>, { icon: string; tone: string; leaves: boolean }> = {
  'mail.archive': { icon: 'archive', tone: 'good', leaves: true },
  'mail.delete': { icon: 'trash', tone: 'bad', leaves: true },
  'mail.read-toggle': { icon: 'mail', tone: 'blue', leaves: false },
  'mail.star': { icon: 'star', tone: 'accent', leaves: false },
};

export const swipePrefs = (): SwipePrefs => parseSwipePrefs(mem.get(SWIPE_KEY));

const reduced = (): boolean => {
  try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
};

/** Make the rows in `rowsBox` swipeable. `run` runs command `id` on the
 *  conversation whose row has data-key `key`. */
export function bindSwipe(rowsBox: HTMLElement, ctx: AppContext, run: (key: string, id: string) => void, busy: () => boolean): void {
  rowsBox.classList.add('mv-swipeable');
  interface Gesture {
    pid: number; row: HTMLElement; key: string;
    x0: number; y0: number; intent: Intent;
    dx: number; width: number; prefs: SwipePrefs;
    lastX: number; lastT: number; speed: number;
    strip: HTMLElement | null; armed: boolean;
  }
  let g: Gesture | null = null;
  /** a row is flying out or snapping back: no new gesture until it lands */
  let settling = false;

  const choiceFor = (gs: Gesture, dx: number): SwipeChoice => {
    const c = gs.prefs[sideOf(dx)];
    return c !== 'none' && ctx.commands.get(c) ? c : 'none';
  };

  const paintStrip = (gs: Gesture) => {
    const choice = choiceFor(gs, gs.dx);
    const side = sideOf(gs.dx);
    let s = gs.strip;
    if (!s) {
      s = gs.strip = el('div', 'mv-swipe');
      s.setAttribute('aria-hidden', 'true');
      s.style.top = `${gs.row.offsetTop}px`;
      s.style.height = `${gs.row.offsetHeight}px`;
      gs.row.before(s);
    }
    if (s.dataset.side !== side || s.dataset.choice !== choice) {
      s.dataset.side = side;
      s.dataset.choice = choice;
      if (choice === 'none') { s.dataset.tone = 'none'; s.replaceChildren(); }
      else {
        const look = LOOK[choice];
        s.dataset.tone = look.tone;
        const tag = el('span', 'mv-swipe-tag');
        tag.append(icon(look.icon, 18), el('span', 'mv-swipe-label', ctx.commands.get(choice)?.label() ?? ''));
        s.replaceChildren(tag);
      }
    }
    const armed = choice !== 'none' && Math.abs(gs.dx) >= threshold(gs.width);
    if (armed !== gs.armed) {
      gs.armed = armed;
      s.classList.toggle('mv-swipe-armed', armed);
      // the snap you feel, where the device has one
      if (armed) { try { navigator.vibrate?.(8); } catch { /* not allowed */ } }
    }
  };

  const place = (row: HTMLElement, x: number, ms: number, then?: () => void) => {
    const instant = ms <= 0 || reduced();
    row.style.transition = instant ? 'none' : `transform ${ms}ms cubic-bezier(.2,.8,.2,1)`;
    row.style.transform = x ? `translateX(${x}px)` : '';
    if (!then) return;
    if (instant) { then(); return; }
    let done = false;
    const finish = () => { if (done) return; done = true; row.removeEventListener('transitionend', finish); then(); };
    row.addEventListener('transitionend', finish);
    setTimeout(finish, ms + 80);
  };

  const tidy = (row: HTMLElement, strip: HTMLElement | null) => {
    row.classList.remove('mv-swiping');
    row.style.transition = '';
    row.style.transform = '';
    strip?.remove();
  };

  const snapBack = (row: HTMLElement, strip: HTMLElement | null, then?: () => void) => {
    settling = true;
    place(row, 0, 200, () => { tidy(row, strip); settling = false; then?.(); });
  };

  // A swipe ends in a pointerup over the row; the click that may follow is
  // not a tap and must not open anything. Only that click: the next finger
  // down is a new gesture, and its tap opens as usual.
  let unswallow: (() => void) | null = null;
  const swallowClick = () => {
    unswallow?.();
    const stop = (e: Event) => { e.stopPropagation(); e.preventDefault(); unswallow?.(); };
    const timer = setTimeout(() => unswallow?.(), 450);
    rowsBox.addEventListener('click', stop, { capture: true });
    unswallow = () => { clearTimeout(timer); rowsBox.removeEventListener('click', stop, { capture: true }); unswallow = null; };
  };

  rowsBox.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || !e.isPrimary) return;
    unswallow?.();
    // A new primary pointer means every earlier one has lifted. A gesture
    // still held here lost its pointerup (its row was redrawn away under the
    // finger): drop it rather than refuse every swipe after it.
    if (g) { const old = g; g = null; if (old.intent === 'swipe') tidy(old.row, old.strip); }
    if (settling || busy()) return;
    const row = (e.target as Element).closest<HTMLElement>('.mv-row');
    if (!row?.dataset.key || row.parentElement !== rowsBox) return;
    g = {
      pid: e.pointerId, row, key: row.dataset.key, x0: e.clientX, y0: e.clientY, intent: 'pending',
      dx: 0, width: row.offsetWidth || 1, prefs: swipePrefs(),
      lastX: e.clientX, lastT: e.timeStamp, speed: 0, strip: null, armed: false,
    };
  });

  rowsBox.addEventListener('pointermove', (e) => {
    const gs = g;
    if (!gs || e.pointerId !== gs.pid) return;
    const dx = e.clientX - gs.x0, dy = e.clientY - gs.y0;
    if (gs.intent === 'pending') {
      gs.intent = intentOf(dx, dy);
      if (gs.intent === 'scroll') { g = null; return; }
      if (gs.intent === 'pending') return;
      try { gs.row.setPointerCapture(gs.pid); } catch { /* already gone */ }
      gs.row.classList.add('mv-swiping');
    }
    const dt = e.timeStamp - gs.lastT;
    if (dt > 0) gs.speed = 0.6 * ((e.clientX - gs.lastX) / dt) + 0.4 * gs.speed;
    gs.lastX = e.clientX; gs.lastT = e.timeStamp;
    gs.dx = dx;
    paintStrip(gs);
    place(gs.row, follow(dx, gs.width, choiceFor(gs, dx) !== 'none'), 0);
  });

  const end = (e: PointerEvent, cancelled: boolean) => {
    const gs = g;
    if (!gs || e.pointerId !== gs.pid) return;
    g = null;
    if (gs.intent !== 'swipe') return;   // a tap or a scroll: not ours
    swallowClick();
    const { row, strip } = gs;
    const choice = choiceFor(gs, gs.dx);
    // a quick flick counts the speed toward the side it is on
    const speed = Math.sign(gs.dx) * gs.speed;
    if (cancelled || choice === 'none' || !commits(gs.dx, speed, gs.width, true)) { snapBack(row, strip); return; }
    const { key } = gs;
    if (!LOOK[choice].leaves) { snapBack(row, strip, () => run(key, choice)); return; }
    settling = true;
    place(row, Math.sign(gs.dx) * gs.width, 180, () => {
      settling = false;
      run(key, choice);
      // The command took the row away (the list redrew), or it did not: a
      // Trash confirmation dismissed, a conversation already archived.
      // Leaving (listsync.ts) is gone too: only its gap is still closing.
      if (row.isConnected && !row.classList.contains('mv-row-leaving')) snapBack(row, strip);
      else strip?.remove();
    });
  };
  rowsBox.addEventListener('pointerup', (e) => end(e, false));
  rowsBox.addEventListener('pointercancel', (e) => end(e, true));
}

/** Preferences: what a swipe right and a swipe left do. Kept on this device. */
export function swipePrefRows(ctx: AppContext): HTMLElement[] {
  const head = el('div', 'm-pref m-pref-head');
  head.append(el('span', 'm-pref-k', t('Swipe actions')), el('span', 'm-pref-note', t('On a touch screen, swipe a conversation in the list')));
  const row = (side: 'right' | 'left'): HTMLElement => {
    const box = el('div', 'm-pref');
    const name = side === 'right' ? t('Swipe right') : t('Swipe left');
    box.append(el('label', 'm-pref-k', name));
    const pick = el('select', 'mv-input m-pref-zone m-pref-swipe');
    pick.dataset.side = side;
    pick.setAttribute('aria-label', name);
    for (const c of SWIPE_CHOICES) {
      const label = c === 'none' ? t('Nothing') : ctx.commands.get(c)?.label();
      if (!label) continue;
      const o = el('option', '', label);
      o.value = c;
      pick.append(o);
    }
    pick.value = swipePrefs()[side];
    pick.addEventListener('change', () => {
      const next = { ...swipePrefs(), [side]: pick.value };
      mem.set(SWIPE_KEY, JSON.stringify(parseSwipePrefs(JSON.stringify(next))));
    });
    box.append(pick);
    return box;
  };
  return [head, row('right'), row('left')];
}
