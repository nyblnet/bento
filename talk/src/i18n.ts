// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Facade over the kernel's i18n engine.
//
// ENGLISH-STRING-AS-KEY: the source sentence is the key, so a string with no
// translation reads as English rather than as a blank. Never call t() in a
// module-level const — it would freeze at import, before the reader's locale
// is resolved; that is why the bar's labels are set from script in view.ts.
//
// NO CATALOGS YET, deliberately. The string set of a first slice is still
// moving, and translating it now would be done twice. Every UI string already
// goes through t(), so the catalogs land in one change before a release —
// with `setLocale('x-pseudo')` as the audit that nothing was missed.

export { t, locale, setLocale, localeChoices } from '../../kernel/src/i18n.ts'
