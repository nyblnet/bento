#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The starter workbook — the first ten seconds, and for most people the last.
//
//   node scripts/test-dash-starter.ts     (Node ≥ 23.6 strips types natively)
//
// WHY THIS EXISTS. The starter ships INSIDE the shell: it is what bento.page
// shows and what every downloaded copy opens with. Nothing guarded it, and it
// is the one document in the repo that a stranger is guaranteed to see.
//
// Two families of check, and the second is the one that will actually catch
// something:
//
//   1. IT MUST BE A VALID, SELF-CONSISTENT WORKBOOK. A starter that trips
//      `validateDoc` ships the app's own warning banner to every new reader on
//      first open, which is worse than a plain grid.
//   2. THE NUMBERS ON SCREEN MUST BE RIGHT. The Scratch sheet reads across into
//      the dataset by ADDRESS — `Pipeline!D1:D8` — so the cross-sheet sums are
//      silently wrong if anybody reorders, inserts or hides a column over
//      there. Nothing about that is visible in a diff of `starter.ts`: the
//      columns array changes and two numbers on another sheet quietly start
//      describing the wrong data. So the addresses are pinned BY COLUMN NAME,
//      and the totals are computed through the shipping code and compared to
//      arithmetic done here.
//
// It also pins what the starter is FOR. It is a SHOWCASE — a dataset, a
// spreadsheet that teaches in its own cells, a pivot, a dashboard, a story and
// a comment — because the first ten seconds are the only ten seconds most
// readers give it, and a regression to "one table again" would pass every
// other rig in this repo. And it is LOCALISED: built in every locale, the
// formulas that name a translated sheet still compute the same numbers.

import { registerHooks } from 'node:module'
registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

import { readFileSync } from 'node:fs'
const { starterDoc } = await import('../dash/src/starter.ts')
const { parseDoc } = await import('../dash/src/model.ts')
const { validateDoc } = await import('../dash/src/validate.ts')
const { recalc } = await import('../dash/src/formula.ts')
const { recalcWorkbook, workbookSources, cellKey } = await import('../dash/src/cellformula.ts')
const { runPivot, readPivotSpec } = await import('../dash/src/pivot.ts')
const { deriveTile, viewsOf } = await import('../dash/src/dashboard.ts')
const { readStory, toFilters } = await import('../dash/src/story.ts')
const { setLocale, locale } = await import('../dash/src/i18n.ts')
const { PACKED_LOCALES } = await import('../dash/src/i18n/packed.ts')

let checks = 0
let failures = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const doc: any = starterDoc()
const pipeline: any = doc.sheets[0]
const scratch: any = doc.sheets[1]

console.log('1 · a workbook the app will not complain about')
{
  ok(parseDoc(JSON.stringify(doc)).ok, 'the starter parses as a bento/dash document')
  const findings = validateDoc(doc).findings
  ok(findings.length === 0,
    `and the validator is silent — a starter that trips it ships a warning banner to every ` +
    `new reader${findings.length ? ': ' + findings.map((f: any) => f.code).join(', ') : ''}`)
  ok(doc.docId !== starterDoc().docId,
    'each starter mints its own docId — a shared one would make recovery restore a stranger’s work')
  const a = starterDoc() as any
  a.sheets[0].data.value.v[0] = 999999
  ok((starterDoc() as any).sheets[0].data.value.v[0] === 12400,
    'and editing one starter does not reach the next — the arrays are copied, not handed out')
}

console.log('\n2 · a SHOWCASE: one of each thing dash does, each doing a job')
{
  ok(doc.sheets.length === 3, `the starter has three sheets (${doc.sheets.length})`)
  ok(pipeline.kind === 'table', 'the first is a DATASET — typed by column')
  ok(scratch.kind === 'canvas', 'the second is a SPREADSHEET — typed by cell, unbounded')
  ok(pipeline.name === 'Pipeline' && scratch.name === 'Welcome', 'and they are named for what they are for (Pipeline, Welcome)')
  ok(pipeline.id === 'sheet-pipeline' && scratch.id === 'sheet-scratch',
    'the ids are the ones the original starter shipped — ids are identity, and a rename must not change them')
  // Pipeline first is not arbitrary: preview.ts renders page one into the shell
  // for file-manager thumbnails, and a grid of real numbers says more at 200px
  // than a sheet of labels.
  ok(doc.sheets[0].kind === 'table', 'the DATASET is first, because that is what the file thumbnail draws')
  const pivot: any = doc.sheets[2]
  const spec = readPivotSpec(pivot)
  ok(pivot.kind === 'pivot' && pivot.name === 'By region' && !!spec,
    'the third is a PIVOT sheet, "By region" — a spec, never the numbers')
  ok(spec?.from === pipeline.id && spec.rows[0] === 'region' && spec.cols[0] === 'stage',
    'and it pivots Pipeline, region down and stage across')
  const views = viewsOf(doc)
  ok(views.length === 1 && views[0].tiles.length >= 5,
    `a DASHBOARD an author arranged, stored in the file (${views[0]?.tiles.length ?? 0} tiles)`)
  const kinds = new Set(views[0]?.tiles.map((x: any) => x.kind))
  ok(kinds.has('kpi') && kinds.has('chart') && kinds.has('table'), 'with KPIs, charts and a table')
  ok(new Set(views[0]?.tiles.map((x: any) => x.id)).size === views[0]?.tiles.length,
    'tile ids are unique — a cross-filter selection is keyed by them')
  ok(views[0]?.tiles.every((x: any) => x.x >= 0 && x.x + x.w <= views[0].w && x.y + x.h <= views[0].h),
    'every tile fits inside the declared grid')
  const story = readStory(doc)
  ok(story?.steps.length === 4, `a four-step STORY (${story?.steps.length ?? 0})`)
  ok(!!story && new Set(story.steps.map((x: any) => x.id)).size === 4 && story.steps.every((x: any) => x.sheet === pipeline.id && x.caption && x.chart),
    'every step has its own id, a caption and a chart over Pipeline')
  ok(Array.isArray(pipeline.comments) && pipeline.comments.length === 1 && pipeline.comments[0].replies?.length === 1,
    'and a comment THREAD — a question and its answer — on a Pipeline cell')
}

console.log('\n3 · the things a spreadsheet cannot do, actually doing something')
{
  const col = (id: string) => pipeline.columns.find((c: any) => c.id === id)
  ok(col('weighted')?.formula === 'value * prob',
    'a COLUMN formula — one expression for the column, not one per row filled down')
  ok(pipeline.data.weighted === undefined,
    'and it stores no values, so the bytes and the declaration cannot disagree')
  ok(pipeline.totals?.value === 'sum' && pipeline.totals?.weighted === 'sum',
    'a totals row that is a column PROPERTY, so it cannot fall out of range when a row is appended')
  ok(col('stage')?.validate?.kind === 'list',
    'a validation list on Stage — the column three people would otherwise spell three ways')
  ok(JSON.stringify(col('stage')?.validate?.list) === JSON.stringify(pipeline.data.stage.dict),
    'and the list is exactly the stages in the data — no row starts out failing its own column')
  ok(col('stage')?.validate?.on !== 'reject',
    'and it WARNS rather than rejects, because a reject on apply can discard a peer’s committed edit')
  ok(Array.isArray(pipeline.condfmt?.value) && pipeline.condfmt.value[0].kind === 'cellValue',
    'a conditional format of the most-used kind there is — highlight over a number')
  ok(pipeline.condfmt?.weighted?.[0]?.kind === 'dataBar',
    'and a data bar on the COMPUTED column')
  ok(pipeline.steps?.[0]?.op === 'import' && pipeline.steps[0].rows === pipeline.data.value.v.length,
    'and a provenance step, so the sheet answers "where did this come from?" from the first second')
  const c = pipeline.comments?.[0]
  const rids: number[] = []
  for (const [s0, n] of pipeline.rids) for (let i = 0; i < n; i++) rids.push(s0 + i)
  const row = rids.indexOf(c?.anchor?.rid)
  const VALUES: number[] = pipeline.data.value.v
  ok(c?.anchor?.kind === 'cell' && c.anchor.col === 'value' && row >= 0 && VALUES[row] === Math.max(...VALUES),
    `the comment is anchored by IDENTITY to the biggest deal (£${VALUES[row]}), as the Welcome tour says`)
}

console.log('\n4 · THE NUMBERS. Computed through the shipping code, checked against arithmetic')
const numbers = (d: any, tag: string) => {
  const pl = d.sheets[0], sc = d.sheets[1], pv = d.sheets[2]
  const VALUE: number[] = pl.data.value.v
  const PROB: number[] = pl.data.prob.v
  const stageOf = (i: number) => pl.data.stage.dict[pl.data.stage.idx[i]]
  const regionOf = (i: number) => pl.data.region.dict[pl.data.region.idx[i]]
  const N = VALUE.length
  const total = VALUE.reduce((a, b) => a + b, 0)
  const weightedTotal = VALUE.reduce((a, v, i) => a + v * PROB[i], 0)
  const won = VALUE.reduce((a, v, i) => a + (stageOf(i) === pl.data.stage.dict[0] ? v : 0), 0)

  const r: any = recalc(pl)
  const w: unknown[] = r.values.get('weighted') ?? []
  ok(r.cycles.length === 0 && Math.round(w.reduce((a: number, b) => a + (b as number), 0)) === Math.round(weightedTotal),
    `${tag}the Weighted column sums to ${Math.round(weightedTotal)}`)

  // THE ADDRESS CHECK. The Welcome sums name columns by POSITION, so assert
  // which column each letter is — by ID, so a reorder fails here rather than
  // silently re-pointing four numbers on another sheet.
  const idAt = (l: string) => pl.columns[l.charCodeAt(0) - 65]?.id
  ok(idAt('C') === 'stage' && idAt('D') === 'value' && idAt('G') === 'weighted',
    `${tag}Pipeline!C, D and G are still Stage, Value and Weighted (${idAt('C')}, ${idAt('D')}, ${idAt('G')})`)

  const rc: any = recalcWorkbook(workbookSources(d), d.modified)
  const cv = rc.get('sheet-scratch')
  const at = (a1: string) => cv?.values.get(cellKey(Number(a1.slice(1)) - 1, a1.charCodeAt(0) - 65))
  ok(new RegExp(`!D1:D${N}\\)$`).test(sc.cells.B4.f), `${tag}the ranges cover all ${N} deals (${sc.cells.B4.f})`)
  ok(at('B4') === total, `${tag}=SUM(…!D1:D${N}) is ${total}, the real total (${at('B4')})`)
  ok(Math.round(at('B5') as number) === Math.round(weightedTotal),
    `${tag}=SUM(…!G1:G${N}) is ${Math.round(weightedTotal)}, reading the COMPUTED column across sheets (${at('B5')})`)
  ok(Math.abs((at('B6') as number) - weightedTotal / total) < 1e-9, `${tag}=B5/B4 is the confidence ratio`)
  ok(at('B7') === won, `${tag}=SUMIF over the translated stage is ${won}, the won deals (${at('B7')})`)
  // The gap must be POSITIVE — a negative "Gap to target" reads as a mistake
  // in the first ten seconds, which is the only ten seconds this document gets.
  ok((at('B10') as number) > 0,
    `${tag}"Gap to target" is positive (${Math.round(at('B10') as number)}) — a negative gap reads as a bug`)

  // THE PIVOT AGREES WITH THE DATASET. Its grand total is the same deals.
  const res: any = runPivot(pl, readPivotSpec(pv)!)
  const grand = res.rows.find((x: any) => x.kind === 'grand')
  const gi = res.columns.findIndex((x: any) => x.kind === 'grand')
  ok(res.findings.length === 0 && grand?.cells[gi]?.v === total,
    `${tag}the pivot's grand total is the dataset's, ${total} (${grand?.cells[gi]?.v})`)
  const leaves = res.rows.filter((x: any) => x.kind === 'leaf')
  const byRegion = new Map<string, number>()
  VALUE.forEach((v, i) => byRegion.set(regionOf(i), (byRegion.get(regionOf(i)) ?? 0) + v))
  ok(leaves.length === 3 && leaves.every((x: any) => x.cells[gi].v === byRegion.get(String(x.path[0]))),
    `${tag}and each region's row is that region's deals (${leaves.map((x: any) => `${x.path[0]} ${x.cells[gi].v}`).join(', ')})`)

  // THE DASHBOARD DERIVES the same numbers
  const view = viewsOf(d)[0]
  const kpi = (id: string) => deriveTile(d, view.tiles.find((x: any) => x.id === id)!, null, r.values) as any
  ok(kpi('kpi-value').value === total, `${tag}the dashboard's Total value is ${total} (${kpi('kpi-value').value})`)
  ok(Math.round(kpi('kpi-weighted').value) === Math.round(weightedTotal),
    `${tag}its Weighted KPI reads the computed column (${kpi('kpi-weighted').value})`)
  ok(kpi('kpi-deals').value === N, `${tag}and it counts ${N} deals (${kpi('kpi-deals').value})`)

  // THE STORY's filters name a stage that is in the data, so they keep rows
  const story = readStory(d)!
  const pending = pl.data.stage.dict[1]
  const kept = VALUE.filter((_, i) => stageOf(i) === pending).length
  ok(story.steps.slice(2).every((x: any) => toFilters(x.filters).length === 1 && x.filters[0].pred.values[0] === pending) && kept > 0,
    `${tag}story steps 3–4 filter to "${pending}", which ${kept} deals are`)
}
numbers(doc, '')
{
  // Unchanged rows, so rigs elsewhere keep pointing at the same deals
  const v: number[] = pipeline.data.value.v
  ok(JSON.stringify(v.slice(0, 8)) === JSON.stringify([12400, 8200, 15600, 4300, 9100, 22750, 6400, 18300]),
    'the first eight deals are the original starter’s, in order')
  ok(v.length >= 20 && v.length <= 40, `${v.length} deals — enough for a pivot worth reading, small enough to stay bytes`)
  ok(v.indexOf(Math.max(...v)) === 5 && v.filter((x) => x === Math.max(...v)).length === 1,
    'and £22,750 (row 6) is still the one largest deal')
}

console.log('\n4b · LOCALISED: built in every locale, it still adds up')
{
  const was = locale()
  for (const loc of [...PACKED_LOCALES, 'x-pseudo']) {
    setLocale(loc)
    const d: any = starterDoc()
    const tag = `[${loc}] `
    ok(parseDoc(JSON.stringify(d)).ok && validateDoc(d).findings.length === 0,
      `${tag}parses, and the validator is silent${validateDoc(d).findings.map((f: any) => ` — ${f.code}`).join('')}`)
    ok(d.sheets[1].name !== 'Welcome' && d.sheets[2].name !== 'By region' && d.sheets[0].data.stage.dict[1] !== 'Pending',
      `${tag}its sheet names and stages are in the reader’s language (${d.sheets.map((s: any) => s.name).join(' · ')})`)
    const english = Object.values(d.sheets[1].cells).filter((c: any) => typeof c.v === 'string' && /^(Things to try|Type a new Target|Open the d)/.test(c.v))
    ok(english.length === 0, `${tag}and so is the tour on the Welcome tab`)
    numbers(d, tag)
  }
  setLocale(was)
}

console.log('\n5 · a wrapped cell in a tall row shows all of its text')
{
  // FOUND BY BUILDING THIS DOCUMENT, which is the argument for a starter that
  // uses the app rather than demonstrating it.
  //
  // The grid sets `line-height` to the ROW HEIGHT so one line sits centred in a
  // tall row. On a WRAPPED cell that becomes the height of every line: the
  // sentence in D1 measured 165px of content inside a 55px box and lines two
  // and three were not on screen at all. Nothing looked broken — the first line
  // rendered and stopped mid-sentence, which reads as text that was too long
  // rather than a layout that ate it.
  //
  // Row heights predate wrapping and each is right alone; they had simply never
  // met. Checked on the source because the collision is in the emitted style.
  const { lineCss } = await import('../dash/src/fonts.ts'), grid = readFileSync(new URL('../dash/src/grid.ts', import.meta.url), 'utf8')
  ok(/lineCss\(cell, h, ROW_H\)/.test(grid) && lineCss({}, 56, 20) === ';line-height:55px' && !lineCss({ wrap: true }, 56, 20).includes('px;align') && !/line-height:55px/.test(lineCss({ wrap: true }, 56, 20)),
    'a tall row only pins line-height when the cell does NOT wrap')
  ok(/line-height:1\.35/.test(lineCss({ wrap: true }, 56, 20)), 'and a wrapped cell gets normal leading instead, so every line is visible')

  const d1: any = (starterDoc() as any).sheets[1].cells.D1
  ok(d1?.wrap === true, 'the starter’s explanatory cell wraps rather than being trimmed to fit')
  ok(((starterDoc() as any).sheets[1].rows ?? {})['1'] > 40,
    'and its row is tall enough to hold the wrapped lines')
  ok(d1.v.length > 90,
    'the sentence is written for meaning, not tuned to a pixel width — it has to survive ' +
    'seven translations of the UI around it and a reader who enlarged their font')
}

console.log('\n6 · it stays small, because it is bytes in every shell')
{
  const bytes = JSON.stringify(doc).length
  ok(bytes < 8000, `the starter is ${bytes} bytes — boot was fought from 952ms to 93ms and this is on that path`)
  // the longest language is the one that has to fit
  const was = locale()
  let worst = 0, worstLoc = ''
  for (const loc of PACKED_LOCALES) {
    setLocale(loc)
    const b = JSON.stringify(starterDoc()).length
    if (b > worst) { worst = b; worstLoc = loc }
  }
  setLocale(was)
  ok(worst < 8000, `and in every language — the largest is ${worstLoc} at ${worst} bytes`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
