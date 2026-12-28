// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What a view is handed. The two views (mail, calendar) never import each
// other: anything one needs from the other is derived from the document.

import type { Store } from './store.ts';
import type { Chrome } from './chrome.ts';
import type { Commands } from './commands.ts';

export type ViewName = 'mail' | 'calendar';

export interface AppContext {
  store: Store;
  chrome: Chrome;
  /** a short message at the bottom of the window; gone after a few seconds.
   *  `undoable`: it carries an Undo button that takes the last change back. */
  toast(text: string, undoable?: boolean): void;
  /** switch the visible view */
  show(view: ViewName): void;
  /** the IANA zone the viewer reads times in (viewer state, never in the file) */
  viewerTz(): string;
  /** every keyed action; views add theirs (commands.ts) */
  commands: Commands;
  /** a viewer preference changed (time zone): repaint what shows it */
  prefsChanged(): void;
}

/** What a view gives back. */
export interface View {
  /** the view became visible (also called once at boot for the first one) */
  shown?(): void;
  /** a key the app did not use; return true when handled */
  key?(e: KeyboardEvent): boolean;
  /** true while one of the view's own dialogs or popovers is open: the
   *  app's single-key commands stay off until it closes */
  busy?(): boolean;
  /** run a search (the palette's "Search mail for …"); mail only */
  search?(q: string): void;
  /** put focus on the list, choosing nothing; mail only */
  focusList?(): void;
}
