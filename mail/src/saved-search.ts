// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Saved searches: a named query kept in the file (`doc.views`), shown in the
// sidebar under Searches with how much unread mail it finds. A smart folder
// is a search, never a copy: the mail stays where it is filed, and the list
// is worked out again from the query every time it is opened.
//
// They travel with the mailbox, which is the point: a Gmail filter view or an
// Outlook search folder stays behind on the server; this one is in the file.
//
// Pure: no DOM, so the rig runs it under node. The format side (what a file
// may hold, the repair) is in model.ts (`readViews`).

import type { MailDoc, SavedView } from './model.ts';
import { uid } from './model.ts';
import { parseQuery, matches, type Query } from './search.ts';

export const VIEW_NAME_MAX = 80;
export const VIEW_QUERY_MAX = 500;

/** A query that searches for something, or null when the text says nothing. */
export function viewQuery(text: string): Query | null {
  const q = parseQuery(text);
  return q.terms.length ? q : null;
}

/** How many unread messages a saved search finds now. The same rules as the
 *  search itself (search.ts): Trash and Spam only when an `in:` term asks. */
export function unreadCount(doc: MailDoc, text: string, tz: string, body?: (id: string) => string | undefined): number {
  const q = viewQuery(text);
  if (!q) return 0;
  let n = 0;
  for (const folder of doc.folders) {
    for (const m of folder.messages) {
      if (m.flags.seen || m.flags.draft) continue;
      if (matches(q, m, { folder, labels: doc.labels, tz, body })) n++;
    }
  }
  return n;
}

/** The views a document has, as a list (absent in a file that never saved one). */
export const viewsOf = (doc: MailDoc): SavedView[] => (Array.isArray(doc.views) ? doc.views : []);

/** Why a name and query cannot be saved, or '' when they can. */
export function viewProblem(doc: MailDoc, name: string, query: string, editing = ''): 'name' | 'query' | 'taken' | '' {
  if (!name.trim()) return 'name';
  if (!viewQuery(query)) return 'query';
  const lower = name.trim().toLowerCase();
  if (viewsOf(doc).some((v) => v.id !== editing && v.name.toLowerCase() === lower)) return 'taken';
  return '';
}

/** Mutators, each for one store.commit. */
export function addView(doc: MailDoc, name: string, query: string): string {
  const list = Array.isArray(doc.views) ? doc.views : (doc.views = []);
  let id = uid('v');
  while (list.some((v) => v.id === id)) id = uid('v');
  list.push({ id, name: name.trim().slice(0, VIEW_NAME_MAX), query: query.trim().slice(0, VIEW_QUERY_MAX) });
  return id;
}

export function editView(doc: MailDoc, id: string, name: string, query: string): void {
  const v = viewsOf(doc).find((x) => x.id === id);
  if (!v) throw new Error('bento/mail: the saved search is gone');
  v.name = name.trim().slice(0, VIEW_NAME_MAX);
  v.query = query.trim().slice(0, VIEW_QUERY_MAX);
}

export function removeView(doc: MailDoc, id: string): void {
  if (Array.isArray(doc.views)) doc.views = doc.views.filter((v) => v.id !== id);
}

/** Move one up (-1) or down (+1); false when it cannot move that way. */
export function moveView(doc: MailDoc, id: string, by: -1 | 1): boolean {
  const list = viewsOf(doc);
  const i = list.findIndex((v) => v.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return false;
  [list[i], list[j]] = [list[j], list[i]];
  return true;
}
