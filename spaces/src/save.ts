// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// What spaces hands the kernel to write. Every path that writes a space as a file (⌘S, the
// copies, the share copies, the update, window.bento.serialize) goes through here, so that
// none of them writes a picture nothing names any more (assets.ts withoutUnusedAssets).
import { saveFile as kernelSaveFile, serializeAuto as kernelSerializeAuto, serializeFile as kernelSerializeFile } from '../../kernel/src/save.ts'
import { applyUpdate as kernelApplyUpdate, applyUpdateInPlace as kernelApplyUpdateInPlace, type ReleaseInfo } from '../../kernel/src/update.ts'
import type { SpacesDoc } from './model.ts'
import { withoutUnusedAssets } from './assets.ts'

export const saveFile = (doc: SpacesDoc, forcePicker = false) => kernelSaveFile(withoutUnusedAssets(doc), forcePicker)
export const serializeAuto = (doc: SpacesDoc) => kernelSerializeAuto(withoutUnusedAssets(doc))
export const serializeFile = (doc: SpacesDoc) => kernelSerializeFile(withoutUnusedAssets(doc))
export const applyUpdate = (release: ReleaseInfo, doc: SpacesDoc) => kernelApplyUpdate(release, withoutUnusedAssets(doc))
export const applyUpdateInPlace = (release: ReleaseInfo, doc: SpacesDoc) => kernelApplyUpdateInPlace(release, withoutUnusedAssets(doc))
