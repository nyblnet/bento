// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A question's heading wherever the owner reads results: the summary, the
// table, the filter's question list, the Individual view and Present
// results. A hidden field is named by its name in the link; a label that
// recalls an answer shows the question it names, `[Q2]`, never the raw token.

import { t } from './i18n.ts'
import type { Item } from './model.ts'
import { headOf } from './results.ts'
import { recallReadable } from './recall.ts'

export function headingOf(doc: { pages: { items: Item[] }[] }, item: Item, fallback: string): string {
  if (item.type === 'hidden') return t('Hidden field: {name}', { name: headOf(item) })
  const label = item.label.trim()
  if (!label) return fallback
  const qs = doc.pages.flatMap((p) => p.items).filter((i) => i.type !== 'note')
  return recallReadable(label, (id) => {
    const n = qs.findIndex((i) => i.id === id)
    return n < 0 ? null : `Q${n + 1}`
  })
}
