// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * Where a version's release notes are. The tag is `spaces-vX.Y.Z`
 * (scripts/apps.mjs `tagPrefix`; scripts/test-spaces-release.ts holds the two
 * together): a bare `vX.Y.Z` is a release of bento/slides. This address is in
 * every shipped file, and a shipped file cannot be corrected.
 */
export const releasePage = (version: string): string =>
  `https://github.com/nyblnet/bento/releases/tag/spaces-v${encodeURIComponent(version)}`
