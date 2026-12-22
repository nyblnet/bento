// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Which strings may never be an object key here. Its own file because the store's
// side (commentparts.ts) asks too, and the engine imports the store.

const UNSAFE_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype'])
export const isUnsafeKey = (s: unknown): boolean =>
  typeof s === 'string' && s.split(/[^A-Za-z0-9_$]+/).some((seg) => UNSAFE_KEYS.has(seg))
