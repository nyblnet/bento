// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// LOCAL DEVELOPMENT ONLY: move this directory's clock on, so a person trying
// bento/id on their own machine (scripts/test-id-local-e2e.mjs) can see what
// happens after a 72-hour wait without waiting 72 hours. `wrangler dev` cannot
// move time, so the run restarts it (its state persists) with
//
//   --var DEV_CLOCK_SKEW_MS:<ms>     a whole number, 0 up to 30 days
//
// and every Date.now() in this isolate reads that much later. Honoured only
// when DEV is '1' AND MAILER is 'log' (a directory that never mails anyone, as
// devdrill.js requires): a deployed directory has MAILER 'ses' and no DEV
// (wrangler.toml), so there this does nothing. Installed once per isolate, from
// the first place the env is seen (the worker's fetch, or an object's
// constructor); a value that does not read is ignored.

const MAX_SKEW_MS = 30 * 24 * 3600_000
let installed = false, moved = 0

export function devClock(env) {
  if (installed || !env || env.DEV !== '1' || env.MAILER !== 'log' || env.DEV_CLOCK_SKEW_MS === undefined) return
  const skew = Number(env.DEV_CLOCK_SKEW_MS)
  if (!Number.isSafeInteger(skew) || skew < 0 || skew > MAX_SKEW_MS) return
  installed = true
  if (skew === 0) return
  moved = skew
  const real = Date.now.bind(Date)
  Date.now = () => real() + skew
}

/** The platform's time for this clock's `t`: alarms fire by the platform's clock, which nothing here moves. Deployed, it is `t`. */
export const platformTime = (t) => t - moved
