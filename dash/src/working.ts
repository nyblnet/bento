// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A sign that dash is at work, for the few things that hold the page up for seconds.
//
// The page cannot draw while it calculates, so the sign has to be on screen BEFORE the
// work begins (two frames), and what moves in it must be something the browser moves by
// itself: a CSS transform animation, which goes on while the script is busy.

import { t } from './i18n.ts'

/** Do `work` under the sign, and take it down once the result has been drawn. `long`:
 *  whether it is worth one; a sign that flashes is worse than none. */
export async function working<T>(what: string, work: () => T | Promise<T>, long = true): Promise<T> {
  if (!long) return work()
  const el = document.createElement('div')
  el.className = 'dx-working'
  el.setAttribute('role', 'status')
  const spin = document.createElement('span')
  spin.className = 'dx-working-spin'
  spin.setAttribute('aria-hidden', 'true')
  const said = document.createElement('span')
  said.textContent = what || t('Working…')
  el.append(spin, said)
  document.body.append(el)
  await drawn()
  try { return await work() } finally {
    await drawn()
    el.remove()
  }
}
/** the next frame is on screen (a tab in the background draws none, and does not wait) */
const drawn = (): Promise<void> => new Promise((done) => {
  if (document.visibilityState === 'hidden' || typeof requestAnimationFrame !== 'function') { setTimeout(done, 0); return }
  requestAnimationFrame(() => requestAnimationFrame(() => done()))
})
