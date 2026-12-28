// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What a search shows besides the rows it keeps: the matched words marked in
// a row (sender, subject, snippet), and a count of matches over a
// conversation in the reader.
//
// Every string here came from a stranger. A row's text is re-made as text
// nodes and <mark> elements built with createElement and textContent, never
// as markup. A message body is NEVER marked: it lives in the sealed frame
// (frame.ts) and nothing reaches into it; the reader gets a count instead,
// read from the in-memory body index.

import './search.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';
import { count } from './mail-ui.ts';
import type { ThreadMessage } from './thread.ts';
import { highlightOf, markRanges, type Query } from './search.ts';

/** Re-make `node`'s text with each range of `words` in a <mark>. */
export function markText(node: Element | null, words: string[]): void {
  if (!node || !words.length) return;
  const s = node.textContent ?? '';
  const ranges = markRanges(s, words);
  if (!ranges.length) return;
  const out: Node[] = [];
  let at = 0;
  for (const [a, b] of ranges) {
    if (a > at) out.push(document.createTextNode(s.slice(at, a)));
    out.push(el('mark', 'mv-hit', s.slice(a, b)));
    at = b;
  }
  if (at < s.length) out.push(document.createTextNode(s.slice(at)));
  node.replaceChildren(...out);
}

/** Mark what `q` looked for in a list row. */
export function markRow(row: HTMLElement, q: Query): void {
  const h = highlightOf(q);
  if (!h.text.length && !h.from.length && !h.subject.length) return;
  markText(row.querySelector('.mv-row-from'), [...h.text, ...h.from]);
  markText(row.querySelector('.mv-row-subject'), [...h.text, ...h.subject]);
  markText(row.querySelector('.mv-row-sniptext'), h.text);
}

/** How many times the words of `q` occur in a conversation: its subject, each
 *  sender, and each body (indexed text, or the snippet until it is indexed). */
export function matchCount(items: ThreadMessage[], q: Query, body: (id: string) => string | undefined): number {
  const h = highlightOf(q);
  if (!items.length || (!h.text.length && !h.from.length && !h.subject.length)) return 0;
  let n = markRanges(items[0].msg.sum.subject, [...h.text, ...h.subject]).length;
  for (const { msg } of items) {
    n += markRanges(`${msg.sum.fromName}\n${msg.sum.from}`, [...h.text, ...h.from]).length;
    if (h.text.length) n += markRanges(body(msg.id) ?? msg.sum.snippet, h.text).length;
  }
  return n;
}

/** "3 matches" for the reader's heading, or null when there is nothing to count. */
export function matchNote(items: ThreadMessage[], q: Query | null, body: (id: string) => string | undefined): HTMLElement | null {
  if (!q) return null;
  const n = matchCount(items, q, body);
  if (!n) return null;
  const note = el('span', 'mv-subject-n mv-hits', n === 1 ? t('1 match') : t('{n} matches', { n: count(n) }));
  note.title = t('Matches for your search in the subject, the senders and the message text');
  return note;
}

/** Put the reader's count for `q` in `meta` (its heading's line under the
 *  subject), replacing the one already there: a new query, a cleared search
 *  or late body text must never leave the count of an earlier search. */
export function paintMatchNote(meta: Element | null, items: ThreadMessage[] | null, q: Query | null, body: (id: string) => string | undefined): void {
  if (!meta) return;
  meta.querySelector('.mv-hits')?.remove();
  const note = items ? matchNote(items, q, body) : null;
  if (note) meta.append(note);
}
