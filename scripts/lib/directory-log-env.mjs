// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The roster-log configuration every rig that runs the real directory needs,
// from one place. The directory fails CLOSED without it (every countersign
// throws while MIN_COUNTERSIGN_AT is missing or does not read), so a rig that
// builds a directory env spreads this in first:
//
//   const env = { ...directoryLogEnv(), DIR_KID: 'dir-1', ... }
//
// TEST_MIN_COUNTERSIGN_AT sits before every rig's hand clock (the earliest is
// 2026-11-09) and before the real clock the browser rigs use. A rig that
// tests the floor itself overrides it.

export const TEST_MIN_COUNTERSIGN_AT = Date.parse('2026-01-01T00:00:00Z')

/** The env fields a directory under test needs for the roster log's rules. */
export function directoryLogEnv() {
  return { MIN_COUNTERSIGN_AT: String(TEST_MIN_COUNTERSIGN_AT) }
}
