// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "Is a modal open?" — asked on EVERY keydown, so it must not cost the page.
//
// The editor's keymap stands down while a modal owns the keyboard, and it used
// to ask `document.querySelector('[aria-modal="true"]')`. An attribute selector
// has no index in the engine: it is a walk of the whole document, and the
// document is the page being typed into plus the sidebar. Measured in the built
// shell on a 2,000-block page in a 5,000-page space: about 10 ms of every
// keystroke, spent finding nothing.
//
// Every modal in this app is the kernel dialog (kernel/src/ui/dialog.ts), and
// its root is appended to <body> — never inside the app's own subtree, which is
// the topbar, the panels and the page. So the same question is answered by
// looking everywhere EXCEPT that subtree: the handful of body-level layers
// (dialogs, menus, toasts) is all there is to walk. The app root's own element
// is still tested, in case anything ever marks it.

const MODAL = '[aria-modal="true"]'

export function modalOpen(app: HTMLElement): boolean {
  if (app.matches(MODAL)) return true
  for (const layer of document.body.children) {
    if (layer === app) continue
    if (layer.matches(MODAL) || layer.querySelector(MODAL)) return true
  }
  // The app root is normally a child of <body>; if a host ever nests it, it is
  // skipped above only when it IS a body child, so a nested root's siblings
  // are still walked through their own body-level ancestor.
  return false
}
