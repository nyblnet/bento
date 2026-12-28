// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Lists in the mail sidebar that are not folders: what a module works out
// (Scheduled: what the server holds for later, scheduled.ts) rather than
// mail stored in the document. mailview.ts draws each one under the folders
// when it is `shown()`, and when it is chosen hands the list pane to its
// `render()`. Nothing here is in the file.

export interface SideList {
  id: string;
  /** an icon name (mail-ui.ts icon()) */
  icon: string;
  name: () => string;
  /** the number beside it; 0 for none */
  count: () => number;
  /** whether it is in the sidebar now */
  shown: () => boolean;
  /** what the list head says beside the name */
  countText: () => string;
  /** fill the list pane (emptied first). Build with textContent only. */
  render: (box: HTMLElement) => void;
}

const lists: SideList[] = [];
const subs = new Set<() => void>();

export function registerSideList(l: SideList): void {
  const i = lists.findIndex((x) => x.id === l.id);
  if (i >= 0) lists.splice(i, 1, l); else lists.push(l);
  sideListsChanged();
}

export const sideLists = (): readonly SideList[] => lists;

/** A list's content or visibility changed: the sidebar and pane repaint. */
export function sideListsChanged(): void {
  for (const fn of subs) { try { fn(); } catch { /* a listener's own trouble */ } }
}

export function onSideLists(fn: () => void): () => void { subs.add(fn); return () => subs.delete(fn); }

let opener: ((id: string) => void) | null = null;
/** mailview.ts: how a list is opened from elsewhere (a command). */
export function setSideListOpener(fn: (id: string) => void): void { opener = fn; }
/** Show list `id` in the mail view. */
export function showSideList(id: string): void { opener?.(id); }
