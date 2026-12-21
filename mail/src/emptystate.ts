// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What the list says when it has nothing to show.
//
//   - the inbox, emptied: inbox zero. A calm drawing (inline SVG, drawn with
//     DOM calls, coloured by the theme's tokens), "You're all caught up" and
//     the time. Nothing is fetched;
//   - a search with no results: says so, echoes the query AS TEXT (it is
//     whatever was typed or pasted), and says what the operators are;
//   - any other empty folder or label: a plain line.
//
// Every string goes through t(); nothing here is markup.

import { el } from './chrome.ts';
import { t } from './i18n.ts';

const SVG = 'http://www.w3.org/2000/svg';
function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  return n;
}

/** A low sun over two hills and still water. Decorative: hidden from readers. */
function horizon(): SVGSVGElement {
  const s = svg('svg', { viewBox: '0 0 160 96', width: 160, height: 96, 'aria-hidden': 'true', class: 'mv-zero-art' });
  s.append(
    svg('circle', { cx: 80, cy: 58, r: 22, class: 'mv-zero-sun' }),
    svg('path', { d: 'M0 66 C 28 46, 52 46, 76 62 S 124 52, 160 64 L160 96 L0 96 Z', class: 'mv-zero-hill' }),
    svg('path', { d: 'M0 74 C 36 62, 70 66, 100 74 S 140 70, 160 72 L160 96 L0 96 Z', class: 'mv-zero-hill2' }),
    svg('path', { d: 'M46 84 H 114 M58 89 H 102', class: 'mv-zero-water' }),
  );
  return s;
}

/** Inbox zero. `time` is the clock as the list shows it ("4:12 PM"). */
export function inboxZero(time: string, fullTime: string): HTMLElement {
  const box = el('div', 'mv-rows-none mv-zero');
  box.setAttribute('role', 'status');
  const when = el('time', 'mv-zero-time', time);
  when.title = fullTime;
  box.append(horizon(), el('p', 'mv-zero-lead', t('You’re all caught up')), when,
    el('p', 'mv-zero-note', t('Nothing is waiting in your inbox.')));
  return box;
}

/** A search found nothing. The query is shown as text, never as markup. */
export function noMatches(query: string): HTMLElement {
  const box = el('div', 'mv-rows-none mv-nomatch');
  box.setAttribute('role', 'status');
  box.append(el('p', 'mv-rows-none-lead', t('No conversations match')), el('p', 'mv-empty-query', query),
    el('p', 'mv-empty-hint', t('Try fewer words, or an operator: from:, to:, subject:, has:attachment, is:unread, before:2026-12-01. Trash and Spam are searched only with in:trash, in:spam or in:anywhere.')));
  return box;
}

/** Any other empty list. */
export function nothingHere(mailboxEmpty: boolean): HTMLElement {
  const box = el('div', 'mv-rows-none');
  if (mailboxEmpty) {
    box.append(el('p', 'mv-rows-none-lead', t('This mailbox is empty.')),
      el('p', '', t('Drop .eml or .mbox files here, or use Import.')));
  } else box.append(el('p', '', t('Nothing here.')));
  return box;
}
