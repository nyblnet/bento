// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Who owns the keyboard: the canvas, or something shown over it.
//
// While a sheet, a dialog, the return gate, a context menu or an open topbar
// menu is up, a key pressed is that surface's — never the slide's behind it.
// Delete must not remove the selected element, an arrow must not nudge it, a
// letter must not arm a tool or open the text box, and Space must press the
// focused button rather than arm the hand tool.
//
// The editor's own sheets are `.ed-about-overlay`; the kernel's shared modal
// (kernel/src/ui/dialog.ts createDialog — Export slides as images, Compress
// pictures) mounts `.bkd-overlay`, which was once missing here, so every key
// typed in those two dialogs reached the canvas.
// scripts/test-slides-dialog-keys.ts holds this list to every overlay the
// editor can open; scripts/test-slides-dialog-keys-browser.mjs proves it.
//
// (The ⌘K palette keeps its keys to itself — its field stops them — and must
// still list the commands, so it is not one of these.)

export const MODAL = '.ed-about-overlay, .ed-gate-overlay, .bkd-overlay, .ed-ctxmenu, .ed-dropdown.open, dialog[open], .ed-diagrampick'

/** True while something shown over the canvas owns the keyboard. */
export function modalOpen(root: ParentNode = document): boolean {
  return root.querySelector(MODAL) !== null
}
