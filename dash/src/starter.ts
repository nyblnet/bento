// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The workbook a fresh bento/dash file opens with.
//
// THIS IS THE FIRST TEN SECONDS, and for most people it is also the last. It
// ships inside the shell, so it is what bento.page/dash shows and what every
// downloaded copy opens with before anybody has typed anything.
//
// It used to be ONE table of eight sales rows, then two sheets — one of each
// kind. Both were honest and both hid most of the product: a reader saw a grid,
// concluded "a worse Excel", and never found the pivot, the dashboard or the
// story, because nothing on screen said they existed. slides' starter deck is
// the bar here: every claim it makes is proven by the feature making it.
//
// So it is now a SHOWCASE, and still one small, plausible workbook — a sales
// pipeline — where every feature is doing a job a person would want done:
//
//   · `Pipeline` is a DATASET (`kind:'table'`) — 24 deals, typed by COLUMN. A
//     column formula, a totals row that is a property rather than a range, a
//     validation list, two conditional formats, a provenance step, and a
//     comment thread on the biggest deal.
//   · `Welcome` is a SPREADSHEET (`kind:'canvas'`) — typed by CELL. It reads
//     ACROSS into the dataset (=SUM, =SUMIF) and it TEACHES IN ITS OWN CELLS:
//     a short list of things to try, every line an action, none of them chrome.
//   · `By region` is a PIVOT of Pipeline — region × stage — whose grand total
//     is the dataset's, because it stores a spec and never the numbers.
//   · `doc.views` is a DASHBOARD of KPIs, a bar, a pie and a table that
//     cross-filter each other.
//   · `doc.story` is a four-step STORY over the same deals.
//
// WHY PIPELINE STAYS FIRST, and Welcome second rather than first. preview.ts
// draws page one into the file-manager thumbnail, and a grid of real numbers
// says more at 200px than a sheet of sentences. The Welcome tab sits right next
// to it. (Every browser rig also opens on this dataset; moving it is a product
// decision with that cost, not a tidy-up.)
//
// LOCALISED, AND THAT IS A DELIBERATE EXCEPTION. Language never enters a
// document that somebody WROTE — chrome follows the viewer. But the starter is
// written by us, at the moment a reader with a language opens an empty file,
// and a German reader's first workbook should be in German. Every string below
// goes through `t()` at CALL time (never in a module const, which would freeze
// at import, before the locale is known). Once minted it is that reader's
// document and stays in that language, as a template from Excel would.
//
// Names that formulas spell (the sheet names, a stage in a SUMIF) are derived
// ONCE per call and reused, so a translated sheet name and the formula that
// names it cannot disagree; `quoteSheet` adds the quotes a name with a space
// or a non-ASCII letter needs.
//
// IT MUST STAY SMALL. This is bytes in every shell, and boot was fought from
// 952ms down to 93ms. scripts/test-dash-starter.ts pins the serialized size and
// scripts/test-dash-starter-browser.mjs pins boot. 24 deals is enough to make a
// pivot worth reading; a fixture with a thousand would cost every reader forever.
//
// BUILT TO BE EXTENDED. Each sheet is its own function so the open feature PRs
// can add their part without rewriting the rest — see the note at the foot.

import { FORMAT, FORMAT_VERSION, type CanvasSheet, type DashDoc, type PivotSheet, type TableSheet } from './model.ts'
import { quoteSheet } from './a1.ts'
import { t } from './i18n.ts'

const uid = (p: string): string =>
  `${p}-${(typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID().slice(0, 8)
    : Math.floor(Date.now() % 1e8).toString(36))}`

// --- the deals ----------------------------------------------------------------
//
// Stored as INDICES into the region / owner / stage dictionaries, which is
// exactly the dict encoding the file uses — so the module carries no English,
// and the words are looked up in the reader's language at call time.
//
// The first eight rows are the original starter's, unchanged: rigs across the
// repo point at them (row 6 is the one £22,750 deal and stays the largest).
// Deterministic — no random data — so every number on every sheet can be
// computed by hand and checked by test-dash-starter.ts.
//
// Probability is consistent with stage: Won is 1, Lost is 0, an open deal is
// somewhere between, which is what makes "Weighted" a number worth reading.

/** 0 North · 1 South · 2 East */
const REGION = [0, 1, 0, 2, 1, 0, 2, 1, 2, 0, 1, 2, 0, 1, 2, 0, 1, 2, 0, 1, 2, 0, 1, 2]
/** 0 Priya · 1 Sam · 2 Lee — people's names, so not translated */
const OWNER = [0, 1, 0, 2, 1, 2, 0, 1, 2, 1, 0, 1, 2, 2, 0, 0, 1, 2, 1, 0, 1, 2, 2, 0]
/** 0 Won · 1 Pending · 2 Lost */
const STAGE = [0, 1, 0, 1, 2, 0, 1, 0, 0, 1, 0, 2, 1, 0, 1, 0, 1, 0, 2, 1, 0, 1, 2, 1]
const VALUE = [
  12400, 8200, 15600, 4300, 9100, 22750, 6400, 18300,
  11800, 19500, 7300, 13200, 9800, 16900, 21400, 5600,
  12750, 8900, 6200, 14600, 10500, 17600, 4800, 7900,
]
const CLOSED = [
  '2026-01-14', '2026-02-03', '2026-02-19', '2026-03-02', '2026-03-11', '2026-03-24',
  '2026-04-08', '2026-04-21', '2026-04-29', '2026-05-06', '2026-05-12', '2026-05-15',
  '2026-05-21', '2026-05-27', '2026-06-02', '2026-06-05', '2026-06-10', '2026-06-16',
  '2026-06-19', '2026-06-24', '2026-06-26', '2026-06-29', '2026-06-30', '2026-06-30',
]
const PROB = [
  1, 0.4, 1, 0.25, 0, 1, 0.6, 1,
  1, 0.5, 1, 0, 0.7, 1, 0.3, 1,
  0.6, 1, 0, 0.4, 1, 0.2, 0, 0.8,
]
/** Rows in the dataset. Every range on the Welcome sheet is sized from this. */
export const STARTER_ROWS = VALUE.length

/** The Target on the Welcome sheet — above the weighted pipeline, so the gap
 *  under it is POSITIVE. A negative "gap to target" reads as a bug in the
 *  first ten seconds, which is the only ten seconds this document gets. */
export const STARTER_TARGET = 250000

/** Ids that other sheets, tiles and steps point at. Ids never translate. */
export const STARTER_IDS = {
  pipeline: 'sheet-pipeline',
  // the Welcome sheet keeps the id it had when it was called Scratch: ids are
  // identity, and rigs and any saved recovery point address it by id
  welcome: 'sheet-scratch',
  pivot: 'sheet-by-region',
  view: 'view-pipeline',
} as const

/** The words this call writes, in the reader's language, looked up ONCE. */
function words() {
  return {
    pipeline: t('Pipeline'),
    welcome: t('Welcome'),
    byRegion: t('By region'),
    regions: [t('North'), t('South'), t('East')],
    stages: [t('Won'), t('Pending'), t('Lost')],
  }
}
type Words = ReturnType<typeof words>

/**
 * The DATASET. Typed by column, and every column says what it is.
 *
 * Column order is load-bearing for the Welcome sheet: A1 addressing on a
 * dataset walks the VISIBLE columns, so Stage must stay C, Value D and Weighted
 * G, or the cross-sheet sums over there quietly point at the wrong data.
 * `test-dash-starter.ts` pins all three by id rather than trusting this comment.
 */
export function starterSheet(w: Words = words()): TableSheet {
  const n = STARTER_ROWS
  return {
    id: STARTER_IDS.pipeline,
    name: w.pipeline,
    kind: 'table',
    rids: [[1, n]],
    columns: [
      { id: 'region', name: t('Region'), type: 'text', role: 'label', w: 120 },
      { id: 'owner', name: t('Owner'), type: 'text', w: 110 },
      // A VALIDATION LIST, because a shared workbook is where this earns its
      // keep: three people typing "won", "Won" and "WON" is the reason a Stage
      // column is worth constraining. `warn` rather than `reject` — see
      // datavalid.ts on why a reject that ran on apply could discard a peer's
      // committed edit.
      {
        id: 'stage', name: t('Stage'), type: 'text', w: 110,
        validate: { kind: 'list', list: [...w.stages], on: 'warn' },
      },
      { id: 'value', name: t('Value'), type: 'money', unit: 'GBP', format: '£#,##0', w: 120 },
      { id: 'closed', name: t('Closed'), type: 'date', parsed: 'iso', w: 120 },
      { id: 'prob', name: t('Probability'), type: 'percent', format: '0%', w: 110 },
      // THE HEADLINE DIFFERENCE. Excel needs `=D2*F2` written once and filled
      // down, and it falls out of step the moment somebody inserts a row. This
      // is ONE expression for the column, written by column ID so a translated
      // column name never breaks it.
      {
        id: 'weighted', name: t('Weighted'), type: 'money', unit: 'GBP',
        format: '£#,##0', w: 120, formula: 'value * prob',
      },
    ],
    data: {
      // repetitive columns dictionary-encode; the numeric ones stay raw — the
      // same choice the importer makes, so the starter is shaped like
      // something you could actually have imported. Every array is a FRESH
      // copy: handing out the module constants made every starter share one
      // set of values (a rig that mutates one would measure the next).
      region: { enc: 'dict', dict: [...w.regions], idx: [...REGION] },
      owner: { enc: 'dict', dict: ['Priya', 'Sam', 'Lee'], idx: [...OWNER] },
      stage: { enc: 'dict', dict: [...w.stages], idx: [...STAGE] },
      value: { enc: 'raw', v: [...VALUE] },
      closed: { enc: 'raw', v: [...CLOSED] },
      prob: { enc: 'raw', v: [...PROB] },
      // `weighted` has NO stored data on purpose: a computed column keeps its
      // expression and nothing else.
    },
    // The Excel *table* total, not =SUM(D2:D25): it cannot fall out of range
    // when somebody appends a row, and it follows the FILTER (SUBTOTAL(109,…)).
    totals: { value: 'sum', weighted: 'sum', prob: 'avg' },
    condfmt: {
      // the most-used format in the world: highlight over a number
      value: [{
        kind: 'cellValue', op: '>', value: 15000,
        style: { bg: '#e7f5ec', color: '#14532d' },
      }],
      // and a data bar on the computed column — a format over a FORMULA
      // column, which a range-based format has to be re-applied to on every
      // fill and this one never does
      weighted: [{ kind: 'dataBar', color: '#FBD58A' }],
    },
    // steps[0] is ALWAYS the provenance record: a dash file answers "where did
    // this come from?". Here: typed, not imported, which is true.
    steps: [{
      op: 'import', from: t('the starter workbook'), at: '', rows: n,
      note: t('Typed in, not imported — replace it with your own data.'),
    }],
    // ONE THREAD, on the biggest deal, by column and row IDENTITY — so sorting
    // the sheet carries it with the deal. A fixed timestamp keeps the starter
    // deterministic; relTime() renders it in the reader's own terms.
    comments: [{
      id: 'cm-starter-1',
      anchor: { kind: 'cell', col: 'value', rid: 6 },
      author: 'Priya',
      at: '2026-03-20T09:30:00Z',
      text: t('Biggest deal of the quarter. Lee, can you confirm the close date?'),
      replies: [{
        id: 'cm-starter-1r',
        author: 'Lee',
        at: '2026-03-20T10:05:00Z',
        text: t('Confirmed with the customer: signing on the 24th.'),
      }],
    }],
  } as TableSheet
}

/**
 * The SPREADSHEET — the Welcome tab. Typed per CELL, unbounded, and it reaches
 * ACROSS with `Pipeline!D1:D24`, which is what makes the two kinds one
 * workbook rather than two applications.
 *
 * Two blocks. Column A/B is a live summary of the dataset with a what-if under
 * it. Column D is the tour: ONE SHORT LINE PER THING TO TRY, each an action
 * that works on THIS workbook, today. It is cells, so the tour is the product
 * — select a line and the formula bar shows a sentence; delete it and it is
 * gone, like anything else you typed.
 *
 * The A1 rule (docs/dash-sheet-kinds.md): a dataset's gutter counts DATA rows,
 * so `Pipeline!D1:D24` is the 24 deals and not 23 plus a heading.
 */
export function starterScratch(w: Words = words()): CanvasSheet {
  const n = STARTER_ROWS
  const P = quoteSheet(w.pipeline)
  const won = w.stages[0]
  // a stage is a STRING in a formula; Excel doubles an embedded quote
  const lit = (s: string) => `"${s.replace(/"/g, '""')}"`
  // A tip WRAPS, in a row tall enough for two lines: the longest of them is
  // two lines of German, and a column wide enough to hold it on one line
  // pushed the rest of the sheet off a laptop screen.
  const tip = (v: string): { v: string; wrap: true } => ({ v, wrap: true })
  const TIP_ROWS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13]
  return {
    id: STARTER_IDS.welcome,
    name: w.welcome,
    kind: 'canvas',
    cols: { A: 150, B: 130, C: 30, D: 430 },
    // Row 1 is tall because the sentence in D1 WRAPS — wrapping rather than
    // trimming, because it has to survive eight languages and a reader who
    // bumped their font size.
    rows: { '1': 56, ...Object.fromEntries(TIP_ROWS.map((r) => [String(r), 38])) },
    cells: {
      A1: { v: w.welcome, bold: true },
      D1: {
        v: t('This tab is a spreadsheet, typed by CELL: put anything anywhere, and =SUM( below the numbers. {sheet} is a dataset, typed by COLUMN: it knows exactly which rows exist.', { sheet: w.pipeline }),
        color: '#5B6B80', wrap: true,
      },

      A3: { v: t('From the pipeline'), bold: true },
      A4: { v: t('Total value') },
      B4: { f: `=SUM(${P}!D1:D${n})`, format: '£#,##0' },
      A5: { v: t('Weighted') },
      B5: { f: `=SUM(${P}!G1:G${n})`, format: '£#,##0' },
      A6: { v: t('Confidence') },
      B6: { f: '=B5/B4', format: '0%' },
      A7: { v: t('Won so far') },
      B7: { f: `=SUMIF(${P}!C1:C${n},${lit(won)},${P}!D1:D${n})`, format: '£#,##0' },

      A8: { v: t('What if'), bold: true },
      A9: { v: t('Target') },
      B9: { v: STARTER_TARGET, format: '£#,##0' },
      A10: { v: t('Gap to target') },
      // a formula UNDER the numbers, in a cell nobody created first
      B10: { f: '=B9-B5', format: '£#,##0', bold: true, bg: '#FFF4D6' },

      D3: { v: t('Things to try'), bold: true },
      D4: tip(t('Type a new Target in B9: the gap under it recalculates.')),
      D5: tip(t('Click B4. Its formula reaches across into the {sheet} tab.', { sheet: w.pipeline })),
      D6: tip(t('In an empty cell, type =SUM( then drag over B4:B5 and press Enter.')),
      D7: tip(t('On {sheet}, {col} is ONE formula for the whole column. Add a row and it fills itself.', { sheet: w.pipeline, col: t('Weighted') })),
      D8: tip(t('Click ▾ on {col} and keep only {stage}: the totals row follows the filter.', { col: t('Stage'), stage: won })),
      D9: tip(t('Type anything but {a}, {b} or {c} in {col}, and the column warns you.', { a: w.stages[0], b: w.stages[1], c: w.stages[2], col: t('Stage') })),
      D10: tip(t('{sheet} is a pivot of the same deals: add or remove a field to regroup them.', { sheet: w.byRegion })),
      // The FEATURE, not the button's word: the insert tools may go icon-only
      // (#1149 hides their labels), and their hover title names the feature.
      // test-dash-starter-browser.mjs §7 holds the tour to what is on screen.
      D11: tip(t('Open the dashboard from the top bar, then click a bar: every tile filters to it.')),
      D12: tip(t('Open the data story from the top bar, then press {present} to play four saved views of the pipeline.', { present: t('Present ▸').replace(/\s*▸$/, '') })),
      D13: tip(t('The biggest deal has a comment: click the triangle in its corner.')),
    },
  }
}

/**
 * The PIVOT — region down, stage across, value summed. A spec only: the
 * numbers are computed from Pipeline on every paint, so its grand total IS the
 * dataset's total and cannot drift from it.
 */
export function starterPivot(w: Words = words()): PivotSheet {
  return {
    id: STARTER_IDS.pivot,
    name: w.byRegion,
    kind: 'pivot',
    pivot: {
      from: STARTER_IDS.pipeline,
      rows: ['region'],
      cols: ['stage'],
      values: [{ col: 'value', fn: 'sum' }],
    },
  }
}

/**
 * The DASHBOARD. Layout is document data — an author arranged it — and every
 * number on it is derived from Pipeline at render. A click on a bar or a slice
 * filters every OTHER tile; the selection is viewer state and never dirties
 * the file.
 */
export function starterView() {
  const s = STARTER_IDS.pipeline
  return {
    id: STARTER_IDS.view,
    name: t('Pipeline overview'),
    w: 12,
    h: 7,
    tiles: [
      { id: 'kpi-value', kind: 'kpi', x: 0, y: 0, w: 4, h: 1, title: t('Total value'),
        bind: { sheet: s, col: 'value', agg: 'sum' }, compare: { of: 'all' } },
      { id: 'kpi-weighted', kind: 'kpi', x: 4, y: 0, w: 4, h: 1, title: t('Weighted'),
        bind: { sheet: s, col: 'weighted', agg: 'sum' }, compare: { of: 'all' } },
      { id: 'kpi-deals', kind: 'kpi', x: 8, y: 0, w: 4, h: 1, title: t('Deals'),
        bind: { sheet: s, col: 'value', agg: 'count' }, compare: { of: 'all' } },
      { id: 'chart-region', kind: 'chart', x: 0, y: 1, w: 7, h: 3, title: t('Value by region'),
        chart: 'bar', bind: { sheet: s, x: 'region', series: ['value', 'weighted'], agg: 'sum' } },
      { id: 'chart-stage', kind: 'chart', x: 7, y: 1, w: 5, h: 3, title: t('Value by stage'),
        chart: 'pie', bind: { sheet: s, x: 'stage', series: ['value'], agg: 'sum' } },
      { id: 'table-deals', kind: 'table', x: 0, y: 4, w: 12, h: 3, title: t('Deals'),
        bind: { sheet: s, by: 'region' } },
    ],
  }
}

/**
 * The STORY — four saved views of one dataset. The chart morphs between them
 * from the model; nothing here stores a number.
 */
export function starterStory(w: Words = words()) {
  const s = STARTER_IDS.pipeline
  const pending = w.stages[1]
  return {
    steps: [
      { id: 'st-1', sheet: s, caption: t('Every deal, by region.'),
        chart: { x: 'region', series: ['value'], kind: 'bar', aggregate: 'sum' } },
      { id: 'st-2', sheet: s, caption: t('Weighted by probability, the picture changes.'),
        chart: { x: 'region', series: ['value', 'weighted'], kind: 'bar', aggregate: 'sum' } },
      { id: 'st-3', sheet: s, caption: t('Only the deals still in play.'),
        filters: [{ col: 'stage', pred: { op: 'isOneOf', values: [pending] } }],
        chart: { x: 'region', series: ['value', 'weighted'], kind: 'bar', aggregate: 'sum' } },
      { id: 'st-4', sheet: s, caption: t('Who to call this week: the open deals, biggest first.'),
        filters: [{ col: 'stage', pred: { op: 'isOneOf', values: [pending] } }],
        sorts: [{ col: 'value', dir: 'desc' }],
        chart: { x: 'owner', series: ['value'], kind: 'bar', aggregate: 'sum' } },
    ],
  }
}

export function starterDoc(): DashDoc {
  const w = words()
  return {
    format: FORMAT,
    version: FORMAT_VERSION,
    policy: 'bento-dash-1',
    docId: uid('doc'),
    title: t('Untitled workbook'),
    // Pipeline FIRST: it is what the file-manager thumbnail renders (preview.ts
    // draws page one). Welcome is the tab right beside it.
    sheets: [starterSheet(w), starterScratch(w), starterPivot(w)],
    measures: {
      [t('Weighted pipeline')]: {
        name: t('Weighted pipeline'),
        expr: 'SUM(value * prob)',
        grain: STARTER_IDS.pipeline,
        additive: true,
        unit: 'GBP',
        desc: t('Open value discounted by probability. Won counts in full; lost counts nothing.'),
      },
    },
    views: [starterView()],
    story: starterStory(w),
    theme: {
      background: '#FFFFFF',
      color: '#1E2A3A',
      accent: '#F7A600',
      fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif",
    },
  } as DashDoc
}

// --- EXTENDING THE SHOWCASE ---------------------------------------------------
//
// Features in flight each have an obvious place here once they merge. Add the
// part, add its line to the Welcome tour (D14 onward, through t()), and add a
// row to test-dash-starter.ts that computes the number it shows:
//
//   · placed tables (#1218) — place a small "Targets by owner" table ON the
//     Welcome grid (`placed: { on: 'sheet-scratch', r, c }`) beside the summary.
//   · linked records / field kinds (#1256) — an `Accounts` dataset that
//     Pipeline's rows link to, so a deal shows its account's sector.
//   · table views / kanban (#1257) — a kanban view of Pipeline grouped by Stage:
//     dragging a card between columns is a stage change.
//   · record card (#1258) — a tour line: "double-click a deal to open its card".
//   · format-as-table (#1255), sparklines (#1221), icon sets (#1302) — a
//     styled range and a trend column on Welcome.
//   · command palette (#1214) — the tour's first line: "press ⌘K".
//   · icon-only insert tools (#1149) — nothing to change: the tour names the
//     dashboard and the story by FEATURE ("from the top bar"), never by a
//     button word that #1149 hides. Keep it that way; §7 of the browser rig
//     fails if a tour line quotes a bar label that is not visible.
