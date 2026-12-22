// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// WHEN A RIGHT-CLICK IS OURS, AND WHEN IT STAYS THE BROWSER'S.
//
// One rule, pure, so it is rigged in node (scripts/test-spaces-ctxmenu.ts)
// and the reasoning lives in one place (DECISIONS 2026-12-21).
//
// The browser's own menu is not a nuisance to be suppressed everywhere. Over
// text it carries things no app menu can: spelling suggestions for the word
// under the pointer, Look Up, Translate, the platform's Copy and Paste with
// their real clipboard permissions, and on a link "Open in new tab" and "Copy
// link address". Notion and Google Docs both leave it alone over selected text;
// slides leaves it alone while a text box is being edited. So:
//
//   · RIGHT-CLICK ON SELECTED TEXT  → the browser's menu. The selection is the
//     thing being pointed at, and every useful verb for a selection (copy,
//     look up, spell-check, search) is the browser's. "Selected" is measured at
//     the PRESS, before macOS's right-click selects the word under the pointer
//     — otherwise every right-click over a word on a Mac would count as one.
//   · RIGHT-CLICK ON A LINK IN TEXT → the browser's menu (open in a new tab,
//     copy the address). Rows of the page tree, cards and table rows are links
//     too, but they ARE the thing — those get ours.
//   · A TEXT FIELD (the title bar, a search box, a rename) → the browser's.
//   · SHIFT HELD                    → the browser's, everywhere: the escape
//     hatch for a spelling fix on an unselected word, the same modifier Google
//     Docs and VS Code use for it.
//   · ANYWHERE ELSE ON A BLOCK, A TREE ROW, A CARD, A TABLE ROW OR A CANVAS
//     → ours, opened at the pointer.
//   · NOTHING OURS UNDER THE POINTER (the bar, the grey around the page)
//     → the browser's: an empty menu of ours would be worse than theirs.

export type CtxKind = 'block' | 'page' | 'card' | 'row' | 'canvas'

export interface CtxInput {
  /** what is under the pointer, or null when nothing of ours is */
  kind: CtxKind | null
  shift: boolean
  /** the target is an <input>, <textarea>, <select> or the page title */
  inField: boolean
  /** the target is inside a link that is NOT itself the row/card/tree item */
  onTextLink: boolean
  /** a non-empty selection was under the pointer when the button went down */
  onSelection: boolean
}

/** True when the browser's own menu should open, untouched. */
export function wantsNative(i: CtxInput): boolean {
  if (!i.kind) return true
  if (i.shift) return true
  if (i.inField) return true
  // only text-carrying surfaces have text to select or links in their prose
  if (i.kind === 'block' || i.kind === 'canvas') {
    if (i.onSelection) return true
    if (i.onTextLink) return true
  }
  return false
}

/** The keyboard's two ways to ask for a context menu. */
export const isMenuKey = (e: { key: string; shiftKey: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }): boolean =>
  e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey)
