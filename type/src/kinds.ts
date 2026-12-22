// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Which block kinds this build understands — in a module with NO imports, so
// every module may ask (fields.ts may not value-import model.ts: that is a
// cycle model.ts's header explains). model.ts re-exports both names.
import type { BlockKind } from './model.ts';

/** Every block kind THIS build understands. */
export const KNOWN_KINDS: readonly BlockKind[] = ['para', 'h1', 'h2', 'h3', 'quote', 'ul', 'ol', 'cell', 'image', 'caption', 'toc', 'math', 'embed'];

/**
 * Does this build understand the block's kind?
 *
 * A NEWER build may write a kind this one has never heard of ('callout',
 * 'h4', 'columns' …). parseDoc keeps such a block VERBATIM — kind, text, marks
 * and every field — instead of rewriting it as a paragraph, because rewriting
 * it loses the kind on the next save and breaks every signature over it (the
 * forward-compat rule, docs/DECISIONS.md 2026-12-21). The renderer shows it as
 * a read-only, paragraph-shaped block carrying its words (render.ts
 * renderUnknown); print and the preview print its words as a paragraph; the
 * editor never edits inside it (it is not a TEXT kind there) but can move or
 * delete it whole. This predicate is the one place that question is asked.
 */
export const isKnownKind = (k: unknown): k is BlockKind => typeof k === 'string' && (KNOWN_KINDS as readonly string[]).includes(k);
