// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// When a document last changed (calc.ts). By itself, so that the store needs nothing else.

const editions = new WeakMap<object, number>()
let last = 0
/** This document is on screen, and it is not what it was. */
export function docChanged(doc: object): void { editions.set(doc, ++last) }
/** Changes whenever the document does; 0 for one nobody watches. */
export const editionOf = (doc: object): number => editions.get(doc) ?? 0
