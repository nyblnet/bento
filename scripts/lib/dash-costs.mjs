// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Values that cost more than themselves: with one of them in its place the file does not open, a view is not drawn, or it cannot be
// saved (test-dash-values-browser.mjs). THIS LIST MAY ONLY GET SHORTER. A damaged value should cost that value, and no more
// (dash/src/sound.ts).
//
// By the kinds of value (values-walk.mjs `formsOf`; `later`: a text in a file of a later version).

const BY = [
  ['text address style object list lists nothing number gone later', [
    'sheets.1', 'sheets.1.id', 'sheets.3', 'sheets.3.pivot', 'sheets.3.pivot.from', 'sheets.3.pivot.values',
    'sheets.3.pivot.values.0', 'sheets.3.pivot.values.0.col', 'sheets.3.pivot.values.0.fn'
  ]],
  ['text address style later', ['sheets.1.columns.1.id', 'sheets.1.kind']],
  ['nothing gone', ['sheets.1.condfmt.m.0.thresholds.0', 'sheets.1.condfmt.m.0.thresholds.1']],
  ['gone', ['sheets.3.kind']],
]

export const COSTS = {}
for (const [forms, places] of BY) for (const f of forms.split(' ')) (COSTS[f] ??= []).push(...places)
