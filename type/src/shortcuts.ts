// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The word processor's style shortcuts: body text and headings, lists,
// strikethrough. They are the ones people already have in their hands from other
// word processors, and each is ONE undo step. Alignment (⌘⇧L/E/R/J) and the page
// break (⌘⏎) live with the paragraph properties in layout.ts; ⌘B/I/U and ⌘Z are
// the editor's own. The keyboard sheet that lists them is in appdialogs.ts.
//
// The digits are matched by PHYSICAL key (features.ts sameKey): ⌘⌥1 types "¡"
// on a Mac and ⌘⇧7 types "&", and a shortcut matched by character never fired.

import { registerKey } from './features.ts';
import type { BlockKind } from './model.ts';

const STYLE_KEYS: ReadonlyArray<[string, BlockKind]> = [['0', 'para'], ['1', 'h1'], ['2', 'h2'], ['3', 'h3']];
for (const [key, kind] of STYLE_KEYS) {
  registerKey({ key, mod: true, alt: true, run: ctx => ctx.editor.setKind(kind) });
}
registerKey({ key: '7', mod: true, shift: true, run: ctx => ctx.editor.setKind('ol', true) });
registerKey({ key: '8', mod: true, shift: true, run: ctx => ctx.editor.setKind('ul', true) });
registerKey({ key: 'x', mod: true, shift: true, run: ctx => ctx.editor.toggle('s') });
