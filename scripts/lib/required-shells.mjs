// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Which built shells a rig's --require-built demands.
//
// In CI (no release named) every shell the rig checks is required: a missing
// one FAILS. In an app's release check, check.mjs names the app in
// BENTO_RELEASE_APP and builds only the shells its steps read (a per-shell
// scanner reads that app's: scripts/lib/check-plan.mjs releaseShells), so the
// released app's own shell is required and still FAILS when missing; the other
// apps' shells are their own releases' and are noted, not required. A release
// name the rig does not know requires them all.

/** The apps whose shell must be built: a Set of names from `apps`. */
export function requiredShells(apps, { requireBuilt, release }) {
  if (!requireBuilt) return new Set()
  if (release && apps.includes(release)) return new Set([release])
  return new Set(apps)
}
