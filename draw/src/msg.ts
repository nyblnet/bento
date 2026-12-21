// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors

/**
 * Mark a string that a table keeps in English and t() translates where it is
 * shown. It returns the string as it is, so it is safe in a module-level
 * const, where t() would freeze before the reader's language is known.
 * scripts/build-draw-i18n.mjs collects these as it does t() strings.
 */
export const msg = (en: string): string => en
