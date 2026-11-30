// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// The MINIMUM COUNTERSIGN DATE. Nothing the directory signs may carry a time
// before MIN_COUNTERSIGN_AT (epoch ms, a [vars] value the maintainer sets once
// at launch): a bad clock or a restored backup can then never mint a
// pre-launch time, and the same value sits in the roster log's genesis leaf
// for good (rosterlog.js), where a later client reads it.
//
// All four signers call floor() with every instant their statement carries,
// BEFORE signing, so a refusal stores nothing, exactly as a missing
// DIR_KEY_JWK does:
//
//   rip.   requestedAt, ripenedAt              (roster.js countersign)
//   rdel.  requestedAt, deletedAt              (deletion.js signRecord)
//   inc.   from, to, issuedAt                  (obindex.js signIncident)
//   watt.  mb, loggedAt, expires               (browsers.js countersign)
//
// The sentinels are not instants and are never passed: watt. mb 0 (the
// mailbox is confirmed), inc. to null (the incident is open), rip. cause
// empty (not a time). Fails CLOSED: a floor that is missing or does not read
// refuses every countersign.

/** The floor, or a thrown Error when MIN_COUNTERSIGN_AT is missing or not a plain positive integer. */
export function floorOf(env) {
  const v = env && env.MIN_COUNTERSIGN_AT
  const n = typeof v === 'string' && /^[1-9][0-9]{0,15}$/.test(v) ? Number(v) : NaN
  if (!Number.isSafeInteger(n)) throw new Error('MIN_COUNTERSIGN_AT is not configured')
  return n
}

/** Throws unless every time is an integer at or after the floor. */
export function floor(env, ...times) {
  const f = floorOf(env)
  for (const t of times) if (!Number.isSafeInteger(t) || t < f) throw new Error('a countersigned time before MIN_COUNTERSIGN_AT')
}
