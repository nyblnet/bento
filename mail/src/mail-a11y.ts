// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The conversation list as assistive technology meets it (mailview.ts draws
// it; this module names it and keeps its keyboard focus).
//
// A LISTBOX, NOT A GRID. A row is one thing you act on (open, archive, star):
// there are no cells to move between, so role=listbox with one option per
// conversation. The star inside a row is for the mouse; the keyboard has `s`,
// so the star is out of the Tab order and the option reads as one item.
//
// THE LIST IS DRAWN IN WINDOWS, so each option carries aria-setsize (every
// conversation in the list) and aria-posinset (its place in all of them), and
// a reader says "3 of 5,000", not "3 of 200".
//
// ROVING TABINDEX. Exactly one option is in the Tab order: the one under the
// cursor (the first when there is none). Tab lands on the list once; j, k and
// the arrows move the cursor and focus goes with it.
//
// NAMES ARE TEXT. A row's accessible name is assembled from the stored
// summary as a string and set with setAttribute: no message data is ever
// parsed as markup.

import { t } from './i18n.ts';

export interface RowFacts {
  who: string;
  subject: string;
  date: string;
  unread: boolean;
  starred: boolean;
  messages: number;
  attachment: boolean;
  invitation: boolean;
  draft: boolean;
}

/** "Unread, starred, Ana Lima, Quarterly numbers, 3 messages, has an attachment, Monday 21 December 2026 at 09:14" */
export function rowLabel(f: RowFacts): string {
  const parts: string[] = [];
  if (f.unread) parts.push(t('Unread'));
  if (f.starred) parts.push(t('Starred'));
  if (f.draft) parts.push(t('Draft'));
  parts.push(f.who, f.subject);
  if (f.messages > 1) parts.push(t('{n} messages', { n: f.messages }));
  if (f.attachment) parts.push(t('has an attachment'));
  if (f.invitation) parts.push(t('has an invitation'));
  parts.push(f.date);
  return parts.filter(Boolean).join(', ');
}

/** True when focus was lost: on nothing, the body, or an element that is gone or hidden. */
export function focusLost(n: Element | null): boolean {
  if (!n || n === document.body || n === document.documentElement || !n.isConnected) return true;
  if (n.closest('[hidden]')) return true;
  return (n as HTMLElement).getClientRects().length === 0;
}

/**
 * Keep the list's roving tabindex in step with the cursor: the cursor row (or
 * the first row) is the one tab stop. Returns that row.
 */
export function paintRoving(box: HTMLElement, cursorKey: string): HTMLElement | null {
  let stop: HTMLElement | null = null;
  let first: HTMLElement | null = null;
  for (const n of Array.from(box.children) as HTMLElement[]) {
    if (!n.dataset.key) continue;
    if (!first) first = n;
    const on = n.dataset.key === cursorKey;
    n.tabIndex = on ? 0 : -1;
    if (on) stop = n;
  }
  if (!stop && first) { first.tabIndex = 0; stop = first; }
  return stop;
}
