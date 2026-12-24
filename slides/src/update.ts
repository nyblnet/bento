// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Facade: signed self-update lives in the shared kernel now
// (kernel/src/update.ts). App identity (manifest url, manifest `app` id) is
// supplied by configureApp() in main.ts — see docs/PLATFORM.md §6, §9.
export * from '../../kernel/src/update.ts'

import {
  applyUpdate as kernelApplyUpdate,
  applyUpdateInPlace as kernelApplyUpdateInPlace,
  buildUpdatedFile as kernelBuildUpdatedFile,
  type ReleaseInfo,
} from '../../kernel/src/update.ts'
import type { BentoDoc } from './model'
import { pruneUnusedAssets } from './assets'

// An update writes the file too: like a save (./save), without the pictures nothing names.
export const buildUpdatedFile = (release: ReleaseInfo, doc: BentoDoc) => kernelBuildUpdatedFile(release, pruneUnusedAssets(doc))
export const applyUpdate = (release: ReleaseInfo, doc: BentoDoc) => kernelApplyUpdate(release, pruneUnusedAssets(doc))
export const applyUpdateInPlace = (release: ReleaseInfo, doc: BentoDoc) => kernelApplyUpdateInPlace(release, pruneUnusedAssets(doc))
