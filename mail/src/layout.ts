// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// How the mail view is laid out for this viewer: where the reading pane sits
// (beside the list, under it, or off: the conversation replaces the list), how
// dense the list is, how many lines of each message it previews, and how big
// the list is beside the reader.
//
// VIEWER STATE, NEVER IN THE FILE. Every choice is kept in localStorage under
// one global key each (not per document: a layout is how a person reads mail,
// whichever mailbox is open). A file sent to someone else opens in their own
// layout, and saving writes nothing of this.
//
// THE LAYOUT IS CSS (layout.css), driven by three attributes on `.mv`
// (data-reading, data-density, data-preview) and two custom properties (the
// list's width beside the reader, its height above it). A phone-width window
// ignores the reading-pane choice: one pane at a time, as before. Density and
// preview lines change row height, so nothing here or in the list may assume
// one: rowHeight() measures a drawn row.
//
// Every label goes through t(); nothing here reads message text.

import './layout.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';

export type ReadingPane = 'right' | 'bottom' | 'off';
export type Density = 'comfortable' | 'compact';
export type PreviewLines = 0 | 1 | 2;

export interface LayoutPrefs {
  pane: ReadingPane;
  density: Density;
  preview: PreviewLines;
  /** the list's width beside the reader, px; 0: the default */
  listW: number;
  /** the list's share of the height above the reader, 0..1 */
  listH: number;
}

const K = {
  pane: 'bento-mail-reading-pane',
  density: 'bento-mail-density',
  preview: 'bento-mail-preview-lines',
  listW: 'bento-mail-list-width',
  listH: 'bento-mail-list-height',
} as const;

export const LIST_H_DEFAULT = 0.42;
const LIST_H_MIN = 0.15, LIST_H_MAX = 0.85;
const LIST_W_MIN = 240, LIST_W_MAX = 900;
/** what layout.css leaves the list and the reader, at least, one above the other */
const LIST_PX_MIN = 120, READ_PX_MIN = 160;
/** a narrower window than this is a phone: one pane at a time, whatever the choice */
export const NARROW = 800;

/** the list's column: the width chosen, never so wide the reader has under 320px */
const widthTrack = (px: number): string => `max(${LIST_W_MIN}px, min(${px}px, calc(100% - var(--mv-side-w, 212px) - 320px)))`;

// Storage can refuse (private mode, blocked, full). A choice it refused is held
// here, so it still applies until the page is closed.
const held = new Map<string, string | null>();
const get = (k: string): string | null => {
  const h = held.get(k);
  if (h !== undefined) return h;
  try { return localStorage.getItem(k); } catch { return null; }
};
const put = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v);
    held.delete(k);
  } catch { held.set(k, v); }
};
/** a stored number; NaN when there is none (Number('') would be 0) */
const num = (k: string): number => { const s = get(k)?.trim(); return s ? Number(s) : NaN; };

/** The viewer's layout. Anything unreadable falls back to the default. */
export function layoutPrefs(): LayoutPrefs {
  const pane = get(K.pane);
  const density = get(K.density);
  const preview = num(K.preview);
  const w = num(K.listW);
  const h = num(K.listH);
  return {
    pane: pane === 'bottom' || pane === 'off' ? pane : 'right',
    density: density === 'compact' ? 'compact' : 'comfortable',
    preview: preview === 0 || preview === 2 ? preview : 1,
    listW: Number.isFinite(w) && w > 0 ? Math.round(Math.min(LIST_W_MAX, Math.max(LIST_W_MIN, w))) : 0,
    listH: Number.isFinite(h) && h > 0 ? Math.min(LIST_H_MAX, Math.max(LIST_H_MIN, h)) : LIST_H_DEFAULT,
  };
}

const listeners = new Set<() => void>();
const notify = () => { for (const fn of Array.from(listeners)) fn(); };
// another window of this app changed a choice: follow it
if (typeof addEventListener === 'function') {
  addEventListener('storage', (e) => { if (e.key && (Object.values(K) as string[]).includes(e.key)) notify(); });
}

/** Change one choice; every mounted view follows at once. */
export function setLayoutPref<P extends keyof LayoutPrefs>(key: P, value: LayoutPrefs[P]): void {
  put(K[key], key === 'listW' && !value ? null : String(value));
  notify();
}

/** The height of one drawn row of the list, measured: density and preview lines change it. */
export function rowHeight(rowsBox: HTMLElement, fallback = 64): number {
  const row = rowsBox.querySelector('.mv-row');
  const h = row ? row.getBoundingClientRect().height : 0;
  return h > 0 ? h : fallback;
}

export interface LayoutHooks {
  /** the layout changed: rows may be a different height, and other panes on screen */
  changed(): void;
}

/**
 * Apply the viewer's layout to the mail view, and add the splitter between the
 * list and the reader: dragged, or focused and moved with the arrow keys.
 */
export function mountLayout(view: HTMLElement, listPane: HTMLElement, hooks: LayoutHooks): { prefs(): LayoutPrefs } {
  let prefs = layoutPrefs();

  const split = el('div', 'mv-divider');
  split.setAttribute('role', 'separator');
  split.tabIndex = 0;
  listPane.append(split);

  const rtl = () => getComputedStyle(view).direction === 'rtl';
  const sideWidth = (): number => (view.querySelector('.mv-side') as HTMLElement | null)?.getBoundingClientRect().width ?? 0;

  /** the list's share of the space it splits with the reader, in percent, as drawn */
  function percent(): number {
    if (prefs.pane === 'bottom') {
      const v = view.getBoundingClientRect().height, l = listPane.getBoundingClientRect().height;
      return Math.round((v > 0 && l > 0 ? l / v : prefs.listH) * 100);
    }
    const avail = view.getBoundingClientRect().width - sideWidth();
    const w = listPane.getBoundingClientRect().width;
    return avail > 0 && w > 0 ? Math.round((w / avail) * 100) : 0;
  }

  function paintSplit() {
    const bottom = prefs.pane === 'bottom';
    split.hidden = prefs.pane === 'off';
    // a splitter between a left and a right pane is a vertical line
    split.setAttribute('aria-orientation', bottom ? 'horizontal' : 'vertical');
    split.setAttribute('aria-label', bottom ? t('Height of the list') : t('Width of the list'));
    split.title = t('Drag, or use the arrow keys, to resize. Double-click to reset.');
    split.setAttribute('aria-valuemin', String(bottom ? LIST_H_MIN * 100 : 0));
    split.setAttribute('aria-valuemax', String(bottom ? LIST_H_MAX * 100 : 100));
    split.setAttribute('aria-valuenow', String(percent()));
  }

  function apply() {
    prefs = layoutPrefs();
    view.dataset.reading = prefs.pane;
    view.dataset.density = prefs.density;
    view.dataset.preview = String(prefs.preview);
    if (prefs.listW) view.style.setProperty('--mv-list-w', widthTrack(prefs.listW));
    else view.style.removeProperty('--mv-list-w');
    view.style.setProperty('--mv-list-h', `${+(prefs.listH * 100).toFixed(2)}%`);
    paintSplit();
    hooks.changed();
  }

  // ── resizing: the list's edge follows the pointer, or the arrow keys step it
  const currentW = () => Math.round(listPane.getBoundingClientRect().width);
  function setW(px: number, keep = true) {
    const max = Math.max(LIST_W_MIN, Math.min(LIST_W_MAX, view.getBoundingClientRect().width - sideWidth() - 320));
    const w = Math.round(Math.min(max, Math.max(LIST_W_MIN, px)));
    view.style.setProperty('--mv-list-w', widthTrack(w));
    prefs.listW = w;
    if (keep) put(K.listW, String(w));
    split.setAttribute('aria-valuenow', String(percent()));
  }
  function setH(frac: number, keep = true) {
    // no further than it is drawn, or the next key back would seem to do nothing
    const v = view.getBoundingClientRect().height || Infinity;
    const h = Math.max(LIST_H_MIN, LIST_PX_MIN / v, Math.min(LIST_H_MAX, 1 - READ_PX_MIN / v, frac));
    view.style.setProperty('--mv-list-h', `${+(h * 100).toFixed(2)}%`);
    prefs.listH = h;
    if (keep) put(K.listH, String(+h.toFixed(4)));
    split.setAttribute('aria-valuenow', String(percent()));
  }

  let dragging = false, moved = false, downX = 0, downY = 0;
  split.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragging = true;
    moved = false;
    downX = e.clientX;
    downY = e.clientY;
    split.classList.add('mv-divider-drag');
    try { split.setPointerCapture(e.pointerId); } catch { /* not a real pointer */ }
  });
  split.addEventListener('pointermove', (e) => {
    if (!dragging || (!moved && e.clientX === downX && e.clientY === downY)) return;
    moved = true;
    const r = listPane.getBoundingClientRect();
    if (prefs.pane === 'bottom') {
      const v = view.getBoundingClientRect();
      if (v.height > 0) setH((e.clientY - r.top) / v.height, false);
    } else setW(rtl() ? r.right - e.clientX : e.clientX - r.left, false);
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    split.classList.remove('mv-divider-drag');
    if (!moved) return;   // a click: the size stays the default, or as it was
    // remembered once, where the drag ends
    if (prefs.pane === 'bottom') setH(prefs.listH); else setW(currentW());
    hooks.changed();
  };
  split.addEventListener('pointerup', end);
  split.addEventListener('pointercancel', end);
  split.addEventListener('lostpointercapture', end);
  split.addEventListener('dblclick', () => {
    if (prefs.pane === 'bottom') setLayoutPref('listH', LIST_H_DEFAULT);
    else setLayoutPref('listW', 0);
  });

  // The window splitter pattern: the arrows across the line move it, Home and
  // End take it to its limits. Handled here and stopped, so the list's own
  // arrow keys do not also move the cursor.
  split.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const bottom = prefs.pane === 'bottom';
    const big = e.shiftKey;
    let by = 0, to: 'min' | 'max' | '' = '';
    if (bottom) {
      if (e.key === 'ArrowUp') by = -1; else if (e.key === 'ArrowDown') by = 1;
    } else {
      const flip = rtl() ? -1 : 1;
      if (e.key === 'ArrowLeft') by = -flip; else if (e.key === 'ArrowRight') by = flip;
    }
    if (e.key === 'Home') to = 'min'; else if (e.key === 'End') to = 'max';
    if (!by && !to && !/^Arrow/.test(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!by && !to) return;
    if (bottom) setH(to === 'min' ? LIST_H_MIN : to === 'max' ? LIST_H_MAX : prefs.listH + by * (big ? 0.1 : 0.02));
    else setW(to === 'min' ? LIST_W_MIN : to === 'max' ? LIST_W_MAX : currentW() + by * (big ? 64 : 16));
    hooks.changed();
  });

  listeners.add(apply);
  // the share in percent depends on the window's width
  addEventListener('resize', () => split.setAttribute('aria-valuenow', String(percent())));
  // becoming phone-width, or no longer: other panes are on screen now
  matchMedia(`(max-width: ${NARROW - 1}px)`).addEventListener('change', () => hooks.changed());
  apply();
  return { prefs: () => prefs };
}

/** Preferences rows for the layout: each choice shows at once, behind the dialog. */
export function layoutPrefRows(): HTMLElement[] {
  const seg = <V extends string | number>(label: string, tip: string, choices: Array<[V, string]>, now: () => V, set: (v: V) => void): HTMLElement => {
    const row = el('div', 'm-pref');
    row.append(el('span', 'm-pref-k', label));
    const box = el('div', 'm-seg m-pref-seg');
    box.setAttribute('role', 'radiogroup');
    box.setAttribute('aria-label', label);
    box.title = tip;
    const paint = () => {
      for (const b of box.querySelectorAll<HTMLButtonElement>('button')) b.setAttribute('aria-checked', String(b.dataset.v === String(now())));
    };
    for (const [v, text] of choices) {
      const b = el('button', 'm-btn m-segbtn', text);
      b.type = 'button';
      b.dataset.v = String(v);
      b.setAttribute('role', 'radio');
      b.addEventListener('click', () => { set(v); paint(); });
      box.append(b);
    }
    paint();
    row.append(box);
    return row;
  };
  return [
    seg<ReadingPane>(t('Reading pane'), t('Where an open conversation is shown. A narrow window always shows one pane at a time.'),
      [['right', t('Right')], ['bottom', t('Bottom')], ['off', t('Off')]],
      () => layoutPrefs().pane, (v) => setLayoutPref('pane', v)),
    seg<Density>(t('Density'), t('How much space each conversation in the list takes'),
      [['comfortable', t('Comfortable')], ['compact', t('Compact')]],
      () => layoutPrefs().density, (v) => setLayoutPref('density', v)),
    seg<PreviewLines>(t('Preview lines'), t('Lines of each message shown under its subject'),
      [[0, t('None')], [1, '1'], [2, '2']],
      () => layoutPrefs().preview, (v) => setLayoutPref('preview', v)),
  ];
}
