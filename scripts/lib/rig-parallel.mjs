// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Independent cases of one browser rig, side by side in one browser.
//
//   const { cases } = await import('./lib/rig-parallel.mjs')
//   await cases(list, async (item, ok, log) => { ... }, { jobs: 3, ok })
//
// WHY. Most of a slow browser rig's time is waiting: a fixed pause for a fetch
// that must NOT happen, a present-mode transition, a peer frame. Those waits
// cost no CPU, so cases that each have their own context (their own storage,
// their own request log) can wait at the same time, in one browser process.
//
// WHAT IT KEEPS. Each case gets its own `ok` and `log`, buffered, and a case's
// rows print together, in the list's order, after it ends, so the output reads
// as it did serially. A case that throws is a FAIL row naming it, never a
// silent skip. A case's page that is not visible (a hidden page throttles
// requestAnimationFrame to nothing, so every animation silently stalls) fails
// `visible(page)`; call it in each case that relies on animation.
//
// BENTO_RIG_JOBS sets how many cases run at once (1: one at a time, as before).

import { AsyncLocalStorage } from 'node:async_hooks'

// the case a call runs in: its own `ok` and `log` (see routed and queue)
const current = new AsyncLocalStorage()

export const rigJobs = (fallback) => Math.max(1, Number(process.env.BENTO_RIG_JOBS) || fallback)

/**
 * Run fn(item, ok, log, index) over items, `jobs` at a time; print each case's
 * buffered rows in order through `ok` (the rig's own counter) and console.log.
 */
export async function cases(items, fn, { jobs = 3, ok }) {
  const n = Math.max(1, Math.min(rigJobs(jobs), items.length))
  const bufs = items.map(() => [])
  let next = 0, printed = 0
  const done = new Array(items.length).fill(false)
  const flush = () => {
    while (printed < items.length && done[printed]) {
      for (const [kind, a, b] of bufs[printed]) kind === 'ok' ? ok(a, b) : console.log(a)
      bufs[printed] = null
      printed++
    }
  }
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) {
      const i = next++
      const buf = bufs[i]
      const cok = (c, m) => { buf.push(['ok', !!c, m]) }
      const log = (m) => { buf.push(['log', m]) }
      try { await current.run({ ok: cok, log }, () => fn(items[i], cok, log, i)) } catch (e) { cok(false, `case ${i + 1} threw: ${String(e?.message ?? e).split('\n')[0]}`) }
      done[i] = true
      flush()
    }
  }))
  flush()
}

/** The page is visible and its animation frames run (two frames within 2 s). */
export async function visible(page) {
  return page.evaluate(() => new Promise((resolve) => {
    if (document.visibilityState !== 'visible') return resolve(false)
    const t = setTimeout(() => resolve(false), 2000)
    requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); resolve(true) }))
  }))
}

/**
 * The rig's `ok`, routed: inside a case it is that case's buffered `ok`, outside
 * one it is the rig's own. A rig whose helpers call a module-level `ok` keeps
 * them as they are: `const ok = routed(okDirect)`.
 */
export const routed = (ok) => (c, m) => (current.getStore()?.ok ?? ok)(c, m)

/** console.log, buffered with the case's rows when called inside a case. */
export const say = (m) => { const c = current.getStore(); if (c) c.log(m); else console.log(m) }

/**
 * A rig of independent sections, queued and then run side by side:
 *   const q = queue(); q.head('\n1. ...\n'); q.run(async () => { ... }); ...
 *   await q.drain(okDirect, 4)
 * A header prints before the sections queued after it. A section that throws
 * is one FAIL naming what it threw, and the rest still run (as `run` did).
 */
export function queue() {
  const items = []
  return {
    head: (m) => { items.push({ m }) },
    run: (fn) => { items.push({ fn }) },
    drain: (ok, jobs = 4) => cases(items, async (item, cok, log) => {
      if (item.m !== undefined) return log(item.m)
      try { await item.fn() } catch (e) { cok(false, `threw: ${String(e?.message ?? e).split('\n')[0]}`) }
    }, { jobs, ok }),
  }
}
