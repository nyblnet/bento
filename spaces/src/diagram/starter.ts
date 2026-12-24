// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The flowchart a new diagram block starts with, in the reader's language.
// Its own module because blocks.ts is the registry a node rig reads: the t()
// calls live here, inside a function (never at module scope — that would
// freeze the words before the reader's locale is known), and source.ts quotes
// and strips whatever the catalogue says before it reaches Mermaid.

import { t } from '../i18n.ts'
import { starterSource } from './source.ts'

export function starterDiagram(): string {
  return starterSource({
    idea: t('An idea'),
    worth: t('Worth doing?'),
    yes: t('Yes'),
    no: t('Not now'),
    plan: t('Plan it'),
    park: t('Park it'),
  })
}
