// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// THE ONE LIVE REGION. Everything the app says to a screen reader without
// moving focus ("Archived 1 conversation", "Marked as unread", "Starred")
// goes through announce(), into a single polite, visually hidden region.
//
// ONE ANNOUNCEMENT PER ACTION. The toast is drawn for the eye and is NOT a
// live region itself: ctx.toast() hands its text here as well, so a toast is
// read once, not twice. Actions that draw no toast (a star, mark unread)
// announce directly. Never give another element role=status or aria-live for
// the same news.
//
// The same text twice in a row is still read: the region is cleared and
// refilled on the next frame (a region whose text does not change says
// nothing).

import './a11y.css';
import { t } from './i18n.ts';
import type { Store } from './store.ts';

let region: HTMLElement | null = null;
let timer = 0;

function ensure(): HTMLElement {
  if (region?.isConnected) return region;
  region = document.createElement('div');
  region.className = 'm-live';
  region.setAttribute('role', 'status');
  region.setAttribute('aria-live', 'polite');
  region.setAttribute('aria-atomic', 'true');
  region.dataset.live = 'mail';
  document.body.append(region);
  return region;
}

/** Say `text` politely to assistive technology. Text only, never markup. */
export function announce(text: string): void {
  const r = ensure();
  clearTimeout(timer);
  if (r.textContent === text) {
    r.textContent = '';
    timer = window.setTimeout(() => { r.textContent = text; }, 60);
  } else r.textContent = text;
}

/** The live region's current text (for rigs and the scripting surface). */
export function announced(): string { return region?.textContent ?? ''; }

/** Words for the triage actions, so every caller says them the same way. */
export const said = {
  starred: (): string => t('Starred'),
  unstarred: (): string => t('Star removed'),
  unread: (): string => t('Marked as unread'),
  labelled: (name: string): string => t('Label {name} added', { name }),
  unlabelled: (name: string): string => t('Label {name} removed', { name }),
  deleted: (n: number): string => (n === 1 ? t('Deleted 1 message for good') : t('Deleted {n} messages for good', { n })),
};

/**
 * Undo and redo say what they took back or put back ("Undone: Archive"),
 * however they were asked for (⌘Z, the bar's buttons, a command). The bar
 * shows it to the eye in its tooltips; this is the same news, spoken.
 */
export function speakUndo(store: Store): void {
  store.on((_doc, why) => {
    if (why === 'undo') announce(store.redoLabel ? t('Undone: {what}', { what: store.redoLabel }) : t('Undone'));
    else if (why === 'redo') announce(store.undoLabel ? t('Redone: {what}', { what: store.undoLabel }) : t('Redone'));
  });
}
