// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
import type { ChartLook, ChartView } from './sheetchart.ts'

/** What a chart is called: its title, or the name of its only series (Excel). */
export function titleOf(look: ChartLook, v: ChartView): string {
  const own = look.title
  if (typeof own === 'string') return own
  return v.bind.series.length === 1 ? v.sheet.columns.find((c) => c.id === v.bind.series[0])?.name ?? '' : ''
}
