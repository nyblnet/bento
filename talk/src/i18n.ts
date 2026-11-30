// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Facade over the kernel's i18n engine: the ENGINE is shared, the CATALOGS are
// this app's string data and live in ./i18n/. This module registers them at
// import time and re-exports the engine, so registration always precedes the
// first t() call (ES module evaluation order).
//
// ENGLISH-STRING-AS-KEY: the source sentence is the key, so a string with no
// translation reads as English rather than as a blank. Never call t() in a
// module-level const — it would freeze at import, before the reader's locale
// is resolved; that is why the bar's labels are set from script in view.ts.
//
// The per-locale catalogs in ./i18n/*.ts are the SOURCE OF TRUTH (what a
// translator reviews). What SHIPS is the key-once packing of them, generated
// by scripts/build-talk-i18n.mjs. Regenerate after editing a catalog or a
// t() string:
//
//     node scripts/build-talk-i18n.mjs
//
// A new UI string goes into EVERY catalog in the same change; `--check` (CI)
// fails on a missing key, a dead key, a dropped {placeholder}, and a catalog
// file the script's LOCALES does not list. `setLocale('x-pseudo')` is the
// audit that nothing on screen bypasses t().
//
// The language is the READER's (navigator.language, or the About picker's
// choice kept in this browser). It never enters the talk.

import { PACKED, PACKED_LOCALES } from './i18n/packed.ts'
import { registerI18n } from '../../kernel/src/i18n.ts'
import type { LocaleChoice } from '../../kernel/src/i18n.ts'

export type { Catalog } from '../../kernel/src/i18n.ts'

/** Each bundled language's name, in that language. */
const LABELS: Record<(typeof PACKED_LOCALES)[number], string> = {
  ja: '日本語',
  'zh-Hans': '简体中文',
  'zh-Hant': '繁體中文',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  it: 'Italiano',
  pt: 'Português',
}

// The picker is DERIVED from the packed columns, so a packed language cannot
// be missing from it; the Record type above makes a column with no label a
// type error rather than a silent gap.
const CHOICES: LocaleChoice[] = [
  { code: 'en', label: 'English' },
  ...PACKED_LOCALES.map((code) => ({ code, label: LABELS[code] })),
]

registerI18n({
  packed: {
    locales: PACKED_LOCALES,
    table: PACKED,
    // Regional codes a browser actually reports, mapped onto a bundled column.
    // Without these a zh-TW or zh-HK reader falls back to English with the
    // traditional catalog right there.
    alias: {
      zh: 'zh-Hans',
      'zh-CN': 'zh-Hans',
      'zh-SG': 'zh-Hans',
      'zh-TW': 'zh-Hant',
      'zh-HK': 'zh-Hant',
      'zh-MO': 'zh-Hant',
      // The bundled Portuguese is Brazilian in wording, as in bento/slides;
      // both regions get it rather than English.
      'pt-BR': 'pt',
      'pt-PT': 'pt',
    },
  },
  choices: CHOICES,
})

export { t, locale, setLocale, localeChoices } from '../../kernel/src/i18n.ts'
export type { LocaleChoice } from '../../kernel/src/i18n.ts'
