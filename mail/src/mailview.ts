// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The mail view. (Placeholder: the view lands in its own change.)

import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext, View } from './ctx.ts';

export function mountMailView(root: HTMLElement, _ctx: AppContext): View {
  root.append(el('p', 'm-empty', t('Mail')));
  return {};
}
