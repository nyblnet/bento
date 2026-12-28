// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors

/** How long a browser store may take to open. Chromium can leave an open without any answer, when the site data are
 *  cleared just then (measured: 1 in some 250 such moments), and whoever waits for it would wait for good. */
export const OPEN_LIMIT_MS = 5000

/** Calls `giveUp` after `ms`, unless the returned function was called before. A page that was busy all that time (a
 *  large document) has the answer waiting behind this timer: so one more moment, in which it can come in. */
export function openLimit(giveUp: () => void, ms = OPEN_LIMIT_MS): () => void {
  let timer = setTimeout(() => { timer = setTimeout(giveUp, 200) }, ms)
  return () => clearTimeout(timer)
}
