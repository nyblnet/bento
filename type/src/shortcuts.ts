// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The word processor's style shortcuts: body text and headings, lists,
// strikethrough. Labels are the styles panel's own names (docstyles.ts).
// Alignment (⌘⇧L/E/R/J) and the page break (⌘⏎) live with the
// paragraph properties in layout.ts; ⌘B/I/U and ⌘Z are the editor's own.
//
// They are the shortcuts people already have in their hands from other word
// processors, so nobody has to learn ours. Each one is ONE undo step, and each
// is registered with a label, so a list of shortcuts can be read from the
// registry rather than written out by hand a second time.
//
// The digits are matched by PHYSICAL key (features.ts sameKey): ⌘⌥1 types "¡"
// on a Mac and ⌘⇧7 types "&", and a shortcut matched by character never fired.

import { registerKey, type FeatureContext } from './features.ts';
import { t } from './i18n.ts';
import type { BlockKind } from './model.ts';

// the editor's onChange repaginates; a second render here would drop the selection
const restyle = (kind: BlockKind, toggle = false) => (ctx: FeatureContext) => { ctx.editor.restyle(kind, toggle); };

for (const [key, kind, label] of [
  ['0', 'para', () => t('Body')],
  ['1', 'h1', () => t('Heading 1')],
  ['2', 'h2', () => t('Heading 2')],
  ['3', 'h3', () => t('Heading 3')],
] as const) {
  registerKey({ key, mod: true, alt: true, label, run: restyle(kind) });
}
registerKey({ key: '7', mod: true, shift: true, label: () => t('Numbered list'), run: restyle('ol', true) });
registerKey({ key: '8', mod: true, shift: true, label: () => t('Bulleted list'), run: restyle('ul', true) });
registerKey({ key: 'x', mod: true, shift: true, label: () => t('Strikethrough'), run: ctx => ctx.editor.toggle('s') });
