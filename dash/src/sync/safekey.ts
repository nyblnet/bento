// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Which strings may never be an object key here. Its own file because the store's
// side (commentparts.ts) asks too, and the engine imports the store.

const UNSAFE_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype'])
export const isUnsafeKey = (s: unknown): boolean =>
  typeof s === 'string' && s.split(/[^A-Za-z0-9_$]+/).some((seg) => UNSAFE_KEYS.has(seg))

/** A column's id, from its heading. "Constructor" and "Sales prototype" are headings like any other, and the
 *  id is what values are kept under, so there those words are written so that they are not a key of every object. */
export const columnId = (heading: string, i: number): string =>
  ((heading.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `col-${i + 1}`).slice(0, 40)
    .split('-').map((w) => (UNSAFE_KEYS.has(w) ? `${w}_` : w)).join('-'))
