// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Facade: the i18n ENGINE lives in the shared kernel. This module registers
// the app with it at import time and re-exports the engine, so registration
// precedes the first t() call by ES module evaluation order, the arrangement
// every Bento app uses.
//
// ENGLISH-STRING-AS-KEY (gettext style): the source sentence IS the key, so a
// missing entry falls back to readable English. Never call t() in a
// module-level const: it would freeze at import time, before the viewer's
// locale is resolved.
//
// NO CATALOGS YET, on purpose. The string set is still moving, and translating
// it now would mean translating it twice. Every interface string already goes
// through t(), so catalogs can land later (in ./i18n/, registered here)
// without touching a call site. Until then the kernel resolves every key to
// its English source.

import { registerI18n } from '../../kernel/src/i18n.ts';
import type { LocaleChoice } from '../../kernel/src/i18n.ts';

const CHOICES: LocaleChoice[] = [{ code: 'en', label: 'English' }];

registerI18n({ choices: CHOICES });

export { t, locale, setLocale, localeChoices, i18nApi } from '../../kernel/src/i18n.ts';
export type { LocaleChoice } from '../../kernel/src/i18n.ts';
