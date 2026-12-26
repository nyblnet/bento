// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Values that cost more than themselves: with one of them in its place the file does not open, a view is not drawn, or it cannot be
// saved (test-dash-values-browser.mjs). THIS LIST MAY ONLY GET SHORTER. A damaged value should cost that value, and no more; as dash is
// now, these cost a view, a save or the file. (A pivot whose source, field or function is gone has nothing to show, and that will stay.)
//
// By the kinds of value (values-walk.mjs `formsOf`; `later`: a text in a file of a later version).

const BY = [
  ['text address style object list lists nothing number gone later', [
    'sheets.1', 'sheets.1.columns', 'sheets.1.columns.1', 'sheets.1.columns.1.id', 'sheets.1.comments.0.replies.0',
    'sheets.1.id', 'sheets.3', 'sheets.3.pivot', 'sheets.3.pivot.from', 'sheets.3.pivot.values', 'sheets.3.pivot.values.0',
    'sheets.3.pivot.values.0.col', 'sheets.3.pivot.values.0.fn', 'story.steps.0.filters.0'
  ]],
  ['text address style list lists nothing number gone later', [
    'sheets.1.columns.0', 'sheets.1.columns.2', 'sheets.1.columns.3', 'sheets.1.columns.4', 'sheets.1.columns.5',
    'sheets.1.columns.6', 'sheets.1.columns.7', 'sheets.1.columns.8', 'sheets.1.columns.9', 'sheets.1.columns.10',
    'sheets.1.columns.11', 'sheets.1.columns.12', 'sheets.1.columns.13', 'sheets.1.columns.14', 'sheets.1.columns.15'
  ]],
  ['text address style object list lists number later', ['sheets.1.comments.0.replies', 'story.steps.0.filters', 'views.0']],
  ['text address style object nothing number gone later', ['views.0.tiles']],
  ['object list lists nothing number gone', ['sheets.0.name', 'sheets.1.condfmt.t.0.expr', 'sheets.1.name', 'sheets.2.name', 'sheets.3.kind', 'sheets.3.name', 'title']],
  ['text address style object number later', ['sheets.3.pivot.filters', 'story.steps.0.highlight.values', 'views.0.tiles.0.bind.series', 'views.0.tiles.1.bind.series']],
  ['text address style list later', ['sheets.1.cells']],
  ['text address style object later', ['story.steps.0.chart.series', 'story.steps.0.sorts', 'views.0.tiles.3.bind.cols']],
  ['object list lists number', ['sheets.0.protectedRanges.0.desc', 'sheets.1.columns.1.format', 'sheets.1.columns.2.format']],
  ['text address style later', ['sheets.0.kind', 'sheets.1.kind', 'sheets.1.totals.m', 'sheets.1.totals.n']],
  ['list lists', ['story.steps.0.highlight', 'views']],
  ['nothing gone', [
    'sheets.1.comments.0.replies.0.text', 'sheets.1.condfmt.m.0.thresholds.0', 'sheets.1.condfmt.m.0.thresholds.1',
    'sheets.1.data.at.v', 'sheets.1.data.b.v', 'sheets.1.data.dt.v', 'sheets.1.data.du.v', 'sheets.1.data.e.dict',
    'sheets.1.data.e.idx', 'sheets.1.data.em.v', 'sheets.1.data.lk.v', 'sheets.1.data.lo.v', 'sheets.1.data.m.v',
    'sheets.1.data.mu.v', 'sheets.1.data.n.v', 'sheets.1.data.r.v', 'sheets.1.data.ro.v', 'sheets.1.data.t.v',
    'sheets.1.data.u.v', 'sheets.2.columns.0', 'sheets.2.data.x.v', 'story.steps.0.filters.0.pred', 'story.steps.0.sorts.0',
    'views.0.tiles.0', 'views.0.tiles.1', 'views.0.tiles.2', 'views.0.tiles.3', 'views.0.tiles.4'
  ]],
  ['object number', ['sheets.1.columns.6.formula', 'sheets.1.comments.0.mentions', 'sheets.1.tableViews.0.hidden']],
  ['later', [
    'sheets.0.cells.A1', 'sheets.0.cells.A2', 'sheets.0.cells.A3', 'sheets.0.cells.A4', 'sheets.0.cells.A5',
    'sheets.0.cells.B1', 'sheets.0.cells.B2', 'sheets.0.cells.B3', 'sheets.0.cells.B4', 'sheets.0.cells.B5',
    'sheets.0.cells.C3', 'sheets.0.cells.C4', 'sheets.0.cells.C5', 'sheets.0.cells.D1', 'sheets.1.cells.fx:3',
    'sheets.1.cells.n:2', 'sheets.1.cells.t:1'
  ]],
  ['nothing', [
    'sheets.1.data.at', 'sheets.1.data.b', 'sheets.1.data.dt', 'sheets.1.data.du', 'sheets.1.data.e', 'sheets.1.data.em',
    'sheets.1.data.fx', 'sheets.1.data.lk', 'sheets.1.data.lo', 'sheets.1.data.m', 'sheets.1.data.mu', 'sheets.1.data.n',
    'sheets.1.data.r', 'sheets.1.data.ro', 'sheets.1.data.t', 'sheets.1.data.u', 'sheets.2.data.x'
  ]],
]

export const COSTS = {}
for (const [forms, places] of BY) for (const f of forms.split(' ')) (COSTS[f] ??= []).push(...places)
