// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Relation and rollup properties, driven in the BUILT spaces shell.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-relation-browser.mjs
//
// The pure half (the model, the way back, every rollup, filters, sort, a
// board's columns and drops, Markdown, the agent verbs, what an older build
// does) is scripts/test-spaces-relation.ts. This is the half only a browser
// can answer, with trusted input (page.mouse and page.keyboard), light and dark:
//
//   1. a relation is ADDED through its picker — the `[[` search, typed and
//      taken with Enter — and the value AND its readable html change in one
//      commit; ONE undo puts every page back exactly (the pages' JSON, not a
//      chip read back). The picker only offers the pages the field's scope
//      admits;
//   2. the chip in the header NAVIGATES to the page it names;
//   3. the target page shows the way back — worked out, not stored: nothing
//      was written to it — as chips that navigate back;
//   4. a rollup over the way back updates LIVE when a related page's box is
//      ticked in a table on the same page: its text and its bar's measured
//      width (getBoundingClientRect, not a style read back) both move, and one
//      undo moves them back;
//   5. a page is REMOVED from the picker with its × and with Backspace, one
//      commit (one undo step) each;
//   6. a board grouped by the relation draws a column per project and a card
//      naming two projects in both; a table draws chips, a rollup column and a
//      way-back column, and a cell's picker writes the cell;
//   7. the reading view draws the chips as links and no edit button;
//   8. "New property" offers Relation and Rollup, shows each one's settings,
//      and a rollup made there shows up worked out on the project at once;
//   9. no anchor anywhere leaves the allowlist, and no page id is drawn as text;
//  10. a relation is a reference: its readable form is no "unlinked mention",
//      deleting a page it names says so in the warning, and Backspace in the
//      picker takes off the last page SHOWN (never an id whose page is gone);
//  11. printing the whole space draws every page's way back and rollups.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const SHELL = new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url).href
const SHOTS = process.env.SHOTS_DIR || ''
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

/** Two projects under "Projects", four tasks naming them, a project page that
 *  holds a table of its own tasks, and a home page with a table and a board. */
function loadFixture() {
  const doc = JSON.parse(JSON.stringify(window.bento.doc))
  doc.fields = [
    { key: 'status', label: 'Status', vt: 'select', def: 'todo', options: [
      { id: 'todo', label: 'Todo', color: '#5B8DEF', group: 'unstarted' },
      { id: 'doing', label: 'In progress', color: '#F7A600', group: 'started' },
      { id: 'done', label: 'Done', color: '#2FA37C', group: 'done' }] },
    { key: 'done', label: 'Done', vt: 'checkbox' },
    { key: 'estimate', label: 'Estimate', vt: 'number' },
    { key: 'project', label: 'Project', vt: 'relation', to: { under: 'projects' }, back: 'Tasks' },
    { key: 'progress', label: 'Progress', vt: 'rollup', rollup: { rel: 'project', back: true, of: 'done', fn: 'percent' } },
  ]
  const ST = { todo: 'Todo', doing: 'In progress', done: 'Done' }
  const TITLE = { web: 'Website relaunch', docs: 'Docs overhaul' }
  const P = (id, key, value, html) => ({ id, type: 'prop', key, value, html })
  const task = (id, title, st, done, est, proj) => ({ id, title, parent: 'tasks', blocks: [
    P(`${id}-s`, 'status', st, `Status: ${ST[st]}`),
    P(`${id}-d`, 'done', done, `Done: ${done}`),
    P(`${id}-e`, 'estimate', est, `Estimate: ${est}`),
    P(`${id}-p`, 'project', proj, `Project: ${proj.map((x) => `[[${TITLE[x]}]]`).join(', ') || '—'}`),
    { id: `${id}-b`, type: 'p', html: 'Notes.' }] })
  doc.pages = [
    { id: 'home', title: 'Home', blocks: [
      { id: 'vt', type: 'view', layout: 'table', html: 'All tasks' },
      { id: 'vb', type: 'view', groupBy: 'project', html: 'By project' }] },
    { id: 'projects', title: 'Projects', blocks: [{ id: 'pp', type: 'p', html: 'Every project.' }] },
    { id: 'web', title: 'Website relaunch', parent: 'projects', blocks: [
      { id: 'wb', type: 'p', html: 'The new site.' },
      { id: 'wv', type: 'view', layout: 'table', html: 'Its tasks',
        filter: { where: [{ key: 'project', op: 'eq', v: 'web' }] } }] },
    { id: 'docs', title: 'Docs overhaul', parent: 'projects', blocks: [{ id: 'db', type: 'p', html: 'Docs.' }] },
    { id: 'tasks', title: 'Tasks', blocks: [{ id: 'tb', type: 'p', html: 'Every task.' }] },
    task('t1', 'Design the homepage', 'done', true, 3, ['web']),
    task('t2', 'Write the copy', 'doing', false, 2, ['web', 'docs']),
    task('t3', 'Migrate the guides', 'todo', false, 5, ['docs']),
    task('t4', 'Unfiled idea', 'todo', false, 1, []),
  ]
  doc.home = 'home'
  return window.bento.loadDoc(JSON.stringify(doc))
}

const pagesJson = (p) => p.evaluate(() => JSON.stringify(window.bento.doc.pages))
const fieldsJson = (p) => p.evaluate(() => JSON.stringify(window.bento.doc.fields))
const valueOf = (p, page, key) => p.evaluate(([pg, k]) => {
  const b = window.bento.doc.pages.find((x) => x.id === pg)?.blocks.find((x) => x.type === 'prop' && x.key === k)
  return b ? { value: b.value, html: b.html } : null
}, [page, key])
async function go(p, id) {
  await p.evaluate((x) => { location.hash = `#p/${x}` }, id)
  await p.waitForTimeout(350)
}
async function clickCenter(p, sel) {
  const loc = p.locator(sel).filter({ visible: true }).first()
  await loc.scrollIntoViewIfNeeded()
  const r = await loc.boundingBox()
  await p.mouse.click(r.x + r.width / 2, r.y + r.height / 2)
  await p.waitForTimeout(180)
}
const undo = async (p) => { await p.evaluate(() => window.bento.undo()); await p.waitForTimeout(180) }
/** The rollup's bar, measured: the fill's rendered width over the track's. */
const barShare = (p, scope = '.sp-props') => p.evaluate((sc) => {
  const bar = document.querySelector(`${sc} .sp-prop-computed[data-field="progress"] .sp-rollup-bar`)
  const fill = bar?.querySelector('.sp-rollup-fill')
  if (!bar || !fill) return -1
  return fill.getBoundingClientRect().width / bar.getBoundingClientRect().width
}, scope)
const rollupText = (p) => p.locator('.sp-props .sp-prop-computed[data-field="progress"] .sp-rollup-txt').textContent()

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  for (const theme of ['light', 'dark']) {
    console.log(`\n${theme} theme\n`)
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: theme })
    await ctx.addInitScript((th) => { try { localStorage.setItem('bento-theme', th) } catch {} }, theme)
    await ctx.route(/^https?:/, (r) => r.abort())
    const p = await ctx.newPage()
    p.on('pageerror', (e) => ok(false, `no page error (${e.message})`))
    p.on('dialog', (d) => d.dismiss())
    await p.goto(SHELL)
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-mark'))
    ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the tab is visible (rAF is not throttled)')
    ok(await p.evaluate(loadFixture), 'the fixture loads through bento.loadDoc')
    p.setDefaultTimeout(4000)
    let v
    await go(p, 't4')
    // A build without relations draws no picker button; every section would
    // then wait out its locators. This row fails once, and the rest fail fast.
    const drawn = await p.locator('.sp-prop[data-field="project"] button.sp-rel-edit').count()
    ok(drawn === 1, `the header strip draws the relation's picker button (${drawn})`)
    const step = async (name, fn) => {
      if (drawn === 0) { ok(false, `${name}: this build draws no relation`); return }
      try { await fn() } catch (e) {
        ok(false, `${name}: ${String(e?.message ?? e).split('\n')[0]}`)
        await p.keyboard.press('Escape').catch(() => {})
      }
    }

    // ---- 1. add through the picker ------------------------------------------
    await step('1. add a page through the picker', async () => {
      const before = await pagesJson(p)
      await clickCenter(p, '.sp-prop[data-field="project"] button.sp-rel-edit')
      const pick = p.locator('.sp-relpick')
      await pick.waitFor()
      ok(await p.evaluate(() => document.activeElement?.matches('.sp-relpick input.sp-find')), 'the picker opens with the search focused')
      const offered = await pick.locator('.sp-result').evaluateAll((rs) => rs.map((r) => r.dataset.page))
      ok(offered.join(',') === 'web,docs', `it offers only the pages under Projects — the field's scope (${offered.join(',')})`)
      await p.keyboard.type('relaunch')
      const only = await pick.locator('.sp-result').evaluateAll((rs) => rs.map((r) => r.dataset.page))
      ok(only.join(',') === 'web', `typing narrows it, the [[ picker's way (${only.join(',')})`)
      await p.keyboard.press('Enter')
      await p.waitForTimeout(200)
      v = await valueOf(p, 't4', 'project')
      ok(JSON.stringify(v?.value) === '["web"]' && v?.html === 'Project: [[Website relaunch]]',
        `Enter adds it: value ["web"], html "Project: [[Website relaunch]]" (${JSON.stringify(v)})`)
      ok(await pick.isVisible(), 'the picker stays open for the next one')
      ok(await pick.locator('.sp-relpick-cur .sp-relchip').count() === 1, 'and lists the page it now points at')
      ok(await p.evaluate(() => document.activeElement?.matches('.sp-relpick input.sp-find')), 'with the typing still in the search')
      ok(await p.locator('.sp-props .sp-prop[data-field="project"] a.sp-relchip[data-page="web"]').count() === 1,
        'the header strip shows the page as a chip')
      if (SHOTS) {
        const r = await pick.boundingBox()
        await p.screenshot({ path: join(SHOTS, `picker-${theme}.png`), clip: { x: 360, y: 60, width: 900, height: Math.max(300, r.y + r.height - 50) } })
      }
      await p.keyboard.press('Escape')
      await p.waitForTimeout(150)
      ok(await pick.count() === 0, 'Escape closes it')
      await undo(p)
      ok(await pagesJson(p) === before, 'ONE undo puts every page back exactly as it was')
      await p.evaluate(() => window.bento.redo())
      await p.waitForTimeout(180)
      v = await valueOf(p, 't4', 'project')
      ok(JSON.stringify(v?.value) === '["web"]', 'and redo brings it back')
    })

    // ---- 2. the chip navigates ---------------------------------------------
    await step('2. a chip navigates', async () => {
      await clickCenter(p, '.sp-props .sp-prop[data-field="project"] a.sp-relchip[data-page="web"]')
      await p.waitForTimeout(250)
      ok(await p.evaluate(() => location.hash) === '#p/web', `clicking the chip opens the page (${await p.evaluate(() => location.hash)})`)
      ok((await p.locator('.sp-page h1, .sp-title').first().textContent())?.includes('Website relaunch'), 'whose title is on screen')
    })

    // ---- 3. the way back, worked out ----------------------------------------
    await step('3. the way back on the target', async () => {
      const back = p.locator('.sp-props .sp-prop-computed[data-computed="back"]')
      ok(await back.count() === 1, 'the project shows a worked-out "Tasks" line')
      ok((await back.locator('.sp-prop-key').textContent())?.trim() === 'Tasks', 'named by the field\'s `back`')
      const from = await back.locator('a.sp-relchip').evaluateAll((as) => as.map((a) => a.dataset.page))
      ok(from.join(',') === 't1,t2,t4', `listing every task that names it, the new one included (${from.join(',')})`)
      const stored = await p.evaluate(() => window.bento.doc.pages.find((x) => x.id === 'web').blocks.filter((b) => b.type === 'prop').length)
      ok(stored === 0, 'and NOTHING is stored on the project: it is read off the tasks')
      ok(await back.evaluate((n) => !n.querySelector('button') && !n.closest('[data-block-id]')),
        'it is not a block and has no control — there is nothing in the file to edit')
      await clickCenter(p, '.sp-props .sp-prop-computed[data-computed="back"] a.sp-relchip[data-page="t1"]')
      ok(await p.evaluate(() => location.hash) === '#p/t1', 'its chips navigate back to the task')
      await go(p, 'web')
    })

    // ---- 4. a rollup, live ---------------------------------------------------
    await step('4. the rollup updates live', async () => {
      const t0 = (await rollupText(p))?.trim()
      const w0 = await barShare(p)
      ok(t0 === '33%' && Math.abs(w0 - 1 / 3) < 0.03, `Progress reads 33% and its bar is a third full (${t0}, ${w0.toFixed(3)})`)
      if (SHOTS) await p.screenshot({ path: join(SHOTS, `project-${theme}.png`), clip: { x: 244, y: 46, width: 1036, height: 420 } })
      const before = await pagesJson(p)
      // tick t2's box in the project's OWN table of its tasks
      const box = '.sp-view[data-block-id="wv"] input.sp-view-check[data-cell-page="t2"][data-cell-field="done"]'
      ok(await p.locator(box).count() === 1, 'the project page holds a table of its tasks with their boxes')
      await clickCenter(p, box)
      v = await valueOf(p, 't2', 'done')
      ok(v?.value === true, 'one click ticks the task\'s box')
      const t1 = (await rollupText(p))?.trim()
      const w1 = await barShare(p)
      ok(t1 === '67%' && Math.abs(w1 - 2 / 3) < 0.03, `the rollup reads 67% at once, and the bar MOVED to two thirds (${t1}, ${w1.toFixed(3)})`)
      await undo(p)
      ok(await pagesJson(p) === before, 'ONE undo restores the document')
      const w2 = await barShare(p)
      ok((await rollupText(p))?.trim() === '33%' && Math.abs(w2 - w0) < 0.01, 'and the rollup and its bar with it')
    })

    // ---- 5. remove ------------------------------------------------------------
    await step('5. remove through the picker', async () => {
      await go(p, 't2')
      const before = await pagesJson(p)
      await clickCenter(p, '.sp-prop[data-field="project"] button.sp-rel-edit')
      const pick = p.locator('.sp-relpick')
      await pick.waitFor()
      ok(await pick.locator('.sp-relpick-cur .sp-relchip').count() === 2, 'the picker lists both projects')
      await clickCenter(p, '.sp-relpick .sp-relpick-x[aria-label="Remove Website relaunch"]')
      v = await valueOf(p, 't2', 'project')
      ok(JSON.stringify(v?.value) === '["docs"]' && v?.html === 'Project: [[Docs overhaul]]', `× removes one (${JSON.stringify(v)})`)
      const mid = await pagesJson(p)
      await p.locator('.sp-relpick input.sp-find').focus()
      await p.keyboard.press('Backspace')
      await p.waitForTimeout(180)
      v = await valueOf(p, 't2', 'project')
      ok(JSON.stringify(v?.value) === '[]' && v?.html === 'Project: —', `Backspace in the empty search removes the last (${JSON.stringify(v)})`)
      await p.keyboard.press('Escape')
      await undo(p)
      ok(await pagesJson(p) === mid, 'one undo takes back only the Backspace')
      await undo(p)
      ok(await pagesJson(p) === before, 'a second undo takes back the ×')
    })

    // ---- 6. views -------------------------------------------------------------
    await step('6. a board grouped by the relation, and a table', async () => {
      await go(p, 'home')
      const heads = await p.locator('.sp-view[data-block-id="vb"] .sp-col-head').allTextContents()
      ok(heads.length === 3 && /Website relaunch/.test(heads[0]) && /Docs overhaul/.test(heads[1]) && /No Project/.test(heads[2]),
        `the board has a column per project and one for none (${heads.map((h) => h.trim()).join(' | ')})`)
      const inCols = await p.evaluate(() => [...document.querySelectorAll('.sp-view[data-block-id="vb"] .sp-col')]
        .map((c) => [...c.querySelectorAll('.sp-issue')].map((i) => i.dataset.issue).join('+')))
      ok(inCols.join(' | ') === 't1+t2+t4 | t2+t3 | ', `a task naming two projects is a card in both (${inCols.join(' | ')})`)
      const x = await p.evaluate(() => [...document.querySelectorAll('.sp-view[data-block-id="vb"] .sp-issue[data-issue="t2"]')]
        .map((n) => Math.round(n.getBoundingClientRect().x)))
      ok(x.length === 2 && x[1] - x[0] > 150, `…drawn in two different columns, measured (${x.join(', ')})`)
      // a card DRAGGED from Docs to Website: moved, not copied — its value
      // swaps docs for web, in one commit (trusted mouse; Chromium's own DnD)
      const before0 = await pagesJson(p)
      // centred first: at the bottom edge the card sits under the floating
      // "Reading view" button, and a drag that starts there starts nothing
      await p.evaluate(() => document.querySelector('.sp-view[data-block-id="vb"] .sp-col[data-group="docs"] .sp-issue[data-issue="t3"]')
        .scrollIntoView({ block: 'center' }))
      await p.locator('.sp-view[data-block-id="vb"] .sp-col[data-group="docs"] .sp-issue[data-issue="t3"]')
        .dragTo(p.locator('.sp-view[data-block-id="vb"] .sp-col[data-group="web"]'))
      await p.waitForTimeout(250)
      v = await valueOf(p, 't3', 'project')
      ok(JSON.stringify(v?.value) === '["web"]' && v?.html === 'Project: [[Website relaunch]]',
        `a card dragged from Docs to Website MOVES: its value is ["web"] (${JSON.stringify(v?.value)})`)
      const xs = await p.evaluate(() => [...document.querySelectorAll('.sp-view[data-block-id="vb"] .sp-issue[data-issue="t3"]')]
        .map((n) => n.closest('.sp-col')?.dataset.group))
      ok(xs.join(',') === 'web', `and it is drawn in Website only (${xs.join(',')})`)
      await undo(p)
      ok(await pagesJson(p) === before0, 'one undo puts it back')
      const cells = await p.locator('.sp-view[data-block-id="vt"] th').allTextContents()
      ok(cells.some((c) => /Project/.test(c)), `the table has a Project column (${cells.map((c) => c.trim()).join(' | ')})`)
      const t2cell = await p.locator('.sp-view[data-block-id="vt"] tr:has(a[data-page="t2"]) .sp-view-rel a.sp-relchip').allTextContents()
      ok(t2cell.join(',') === 'Website relaunch,Docs overhaul', `a relation cell is its chips, by title (${t2cell.join(',')})`)
      // a cell's own picker
      const before = await pagesJson(p)
      await clickCenter(p, '.sp-view[data-block-id="vt"] button.sp-rel-edit[data-cell-page="t3"]')
      await p.locator('.sp-relpick').waitFor()
      await p.keyboard.type('website')
      await p.keyboard.press('Enter')
      await p.waitForTimeout(200)
      await p.keyboard.press('Escape')
      v = await valueOf(p, 't3', 'project')
      ok(JSON.stringify(v?.value) === '["docs","web"]', `the cell's picker adds to that row (${JSON.stringify(v?.value)})`)
      await undo(p)
      ok(await pagesJson(p) === before, 'one undo')
      // the projects' own table: a rollup column and a way-back column
      await p.evaluate(() => {
        const b = window.bento.doc.pages.find((x) => x.id === 'projects')
        window.bento.doc.pages.find((x) => x.id === 'projects').blocks.push({ id: 'pv', type: 'view', layout: 'table', html: 'Projects', source: { under: 'projects' } })
        return !!b
      })
      await go(p, 'home')
      await go(p, 'projects')
      const ph = await p.locator('.sp-view[data-block-id="pv"] th').allTextContents()
      ok(ph.map((h) => h.trim()).join('|') === 'Page|Progress|Tasks', `a table of projects has a Progress (rollup) column and a Tasks (way back) column (${ph.join('|')})`)
      const prog = await p.locator('.sp-view[data-block-id="pv"] tr:has(a[data-page="web"]) .sp-rollup-txt').textContent()
      ok(prog?.trim() === '33%', `the rollup cell reads 33% (${prog})`)
      if (SHOTS) {
        await go(p, 'home')
        await p.screenshot({ path: join(SHOTS, `home-${theme}.png`) })
      }
    })

    // ---- 7. reading view --------------------------------------------------------
    await step('7. the reading view', async () => {
      await go(p, 't2')
      await p.locator('button', { hasText: 'Reading view' }).filter({ visible: true }).first().click()
      await p.waitForTimeout(250)
      ok(await p.locator('.sp-app.sp-reading').count() === 1, 'the reading view is on')
      ok(await p.locator('.sp-prop[data-field="project"] a.sp-relchip').count() === 2, 'the chips are links there too')
      ok(await p.locator('.sp-prop[data-field="project"] button').count() === 0, 'and there is no picker button')
      await p.keyboard.press('Escape')
      await p.waitForTimeout(200)
    })

    // ---- 8. New property ----------------------------------------------------------
    await step('8. "New property": Relation and Rollup', async () => {
      await go(p, 'docs')
      const show = p.locator('button[aria-label^="Show properties"]').filter({ visible: true })
      if (await show.count()) await show.first().click()
      await p.locator('.sp-insp').filter({ visible: true }).first().waitFor()
      await p.locator('.sp-insp button', { hasText: 'Add property…' }).first().click()
      await p.waitForTimeout(150)
      const names = await p.getByRole('radio').allTextContents()
      ok(names.includes('Relation') && names.includes('Rollup'), `the type picker offers Relation and Rollup (${names.length} types)`)
      ok(await p.locator('.sp-newprop-extra').isHidden(), 'no extra settings for a text property')
      await p.keyboard.type('Remaining')
      await p.getByRole('radio', { name: 'Rollup' }).click()
      ok(await p.locator('.sp-newprop-roll').isVisible() && await p.locator('.sp-newprop-rel').isHidden(), 'Rollup shows its settings, and only its own')
      const overs = await p.locator('.sp-newprop-roll select').first().locator('option').allTextContents()
      ok(overs.join('|') === 'Project|Tasks', `it rolls up over the relation or its way back (${overs.join('|')})`)
      await p.locator('.sp-newprop-roll select').first().selectOption('back:project')
      if (SHOTS) {
        const r = await p.locator('.sp-ftypes').first().boundingBox()
        await p.screenshot({ path: join(SHOTS, `newprop-${theme}.png`), clip: { x: Math.max(0, r.x - 20), y: Math.max(0, r.y - 120), width: 360, height: r.height + 320 } })
      }
      const before = await fieldsJson(p)
      const pagesBefore = await pagesJson(p)
      await p.getByRole('button', { name: 'Add', exact: true }).filter({ visible: true }).first().click()
      await p.waitForTimeout(250)
      const f = await p.evaluate(() => window.bento.doc.fields.find((x) => x.key === 'remaining'))
      ok(f?.vt === 'rollup' && f.rollup?.rel === 'project' && f.rollup?.back === true && f.rollup?.fn === 'count',
        `the field is a rollup: count of the way back (${JSON.stringify(f)})`)
      ok(await pagesJson(p) === pagesBefore, 'and NO page was given a value for it — a rollup stores nothing')
      const rem = await p.locator('.sp-props .sp-prop-computed[data-field="remaining"] .sp-rollup-txt').textContent()
      ok(rem?.trim() === '2', `the project shows it worked out at once: 2 tasks (${rem})`)
      await undo(p)
      ok(await fieldsJson(p) === before, 'one undo takes the definition back')
      // a relation, with its scope and its way back
      await p.locator('.sp-insp button', { hasText: 'Add property…' }).first().click()
      await p.waitForTimeout(150)
      await p.keyboard.type('Blocks')
      await p.getByRole('radio', { name: 'Relation' }).click()
      ok(await p.locator('.sp-newprop-rel').isVisible(), 'Relation shows where its pages come from, and the way back\'s name')
      await p.locator('.sp-newprop-rel input').fill('Blocked by')
      await p.getByRole('button', { name: 'Add', exact: true }).filter({ visible: true }).first().click()
      await p.waitForTimeout(250)
      const rf = await p.evaluate(() => window.bento.doc.fields.find((x) => x.key === 'blocks'))
      ok(rf?.vt === 'relation' && rf.back === 'Blocked by' && !('to' in rf), `a relation to any page, called "Blocked by" back (${JSON.stringify(rf)})`)
      v = await valueOf(p, 'docs', 'blocks')
      ok(JSON.stringify(v?.value) === '[]' && v?.html === 'Blocks: —', 'the page gets it as an empty list')
      await undo(p)
      const close = p.locator('button[aria-label^="Hide properties"]').filter({ visible: true })
      if (await close.count()) await close.first().click()
    })

    // ---- 9. nothing unsafe, no ids ----------------------------------------------
    await step('9. links and text', async () => {
      for (const id of ['home', 'web', 't2']) {
        await go(p, id)
        const anchors = await p.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')))
        ok(anchors.every((h) => /^(https?:|mailto:|tel:|#)/i.test(h)), `no anchor on ${id} leaves the allowlist (${anchors.length})`)
        const text = await p.locator('.sp-page').innerText()
        ok(!/(^|[\s,])(t[1-4]|web|docs)(,|$|\s)/m.test(text), `no page id is drawn as text on ${id}`)
      }
    })

    // ---- 10. a relation is a reference ----------------------------------------
    await step('10. deleting, mentions, a deleted page in the picker', async () => {
      // the project lists its tasks in the header; their relation html (which
      // names it as words) is NOT offered as an "unlinked mention" to link
      await go(p, 'web')
      const mentions = await p.locator('.sp-mentions li').allTextContents()
      ok(!mentions.some((m) => /Project:/.test(m)), `no relation's readable form is an "unlinked mention" (${mentions.length})`)
      // a page in the Trash is shown by no relation; deleting it for good warns
      // about the relations that name it
      let said = ''
      const grab = (d) => { said = d.message() }
      p.on('dialog', grab)
      await p.evaluate(() => document.querySelector('.sp-rowmore') && [...document.querySelectorAll('a')].find((a) => a.getAttribute('href') === '#p/docs')?.scrollIntoView())
      const row = p.locator('a[href="#p/docs"]:has(.sp-rowmore)').first()
      await row.hover()
      await row.locator('.sp-rowmore').click()
      await p.locator('button', { hasText: /^Move to Trash/ }).filter({ visible: true }).first().click()
      await p.waitForTimeout(200)
      ok(said === '' && await p.evaluate(() => window.bento.trash().some((x) => x.id === 'docs')), 'Move to Trash asks nothing')
      await go(p, 't2')
      const chips = await p.locator('.sp-prop[data-field="project"] .sp-relchip').allTextContents()
      ok(chips.length === 1 && /Website/.test(chips[0]), `the task that names both shows only the page that is not in the Trash (${JSON.stringify(chips)})`)
      ok(JSON.stringify((await valueOf(p, 't2', 'project'))?.value) === '["web","docs"]', 'and its value still names both, for Restore')
      await p.locator('.sp-trash-open').click()
      await p.locator('.sp-trash-row .sp-trash-del').first().click()
      await p.waitForTimeout(200)
      p.off('dialog', grab)
      ok(/2 link\(s\) to it will stop working/.test(said), `the delete warning counts the two tasks that name it (${JSON.stringify(said)})`)
      ok(await p.evaluate(() => window.bento.doc.pages.some((x) => x.id === 'docs')), 'and dismissing it deletes nothing')
      await p.locator('.sp-trash-row .sp-trash-restore').first().click()
      await p.keyboard.press('Escape')
      await go(p, 't2')
      ok(await p.locator('.sp-prop[data-field="project"] .sp-relchip').count() === 2, 'restored, the relation shows it again')
      // Backspace in the picker takes off the last page SHOWN, not an id whose
      // page is gone (which would be a keypress that visibly does nothing)
      await p.evaluate(() => {
        const d = JSON.parse(JSON.stringify(window.bento.doc))
        d.pages.find((x) => x.id === 't3').blocks.find((b) => b.key === 'project').value = ['web', 'docs', 'gone']
        return window.bento.loadDoc(JSON.stringify(d))
      })
      await go(p, 't3')
      await clickCenter(p, '.sp-prop[data-field="project"] button.sp-rel-edit')
      await p.locator('.sp-relpick').waitFor()
      ok(await p.locator('.sp-relpick-cur .sp-relchip').count() === 2, 'the picker shows the two pages that exist, not the gone id')
      await p.keyboard.press('Backspace')
      await p.waitForTimeout(180)
      v = await valueOf(p, 't3', 'project')
      ok(JSON.stringify(v?.value) === '["web","gone"]', `Backspace takes off Docs overhaul, the last one SHOWN (${JSON.stringify(v?.value)})`)
      ok(await p.locator('.sp-relpick-cur .sp-relchip').count() === 1, 'and the picker shows one page left')
      await p.keyboard.press('Escape')
      await undo(p)
      v = await valueOf(p, 't3', 'project')
      ok(JSON.stringify(v?.value) === '["web","docs","gone"]', 'one undo restores it')
    })

    // ---- 11. printing the whole space -------------------------------------------
    await step('11. printing the whole space draws the worked-out lines', async () => {
      // print() is stubbed: what is measured is the tree printNow builds, which
      // shares ONE relation context across every page (render.ts relCtx)
      await p.evaluate(() => { window.__printed = null; window.print = () => {
        const root = document.querySelector('.sp-printroot')
        window.__printed = root ? [...root.querySelectorAll('.sp-prop-computed')].map((r) =>
          `${r.closest('[data-page-id], article')?.querySelector('.sp-title')?.textContent}|${r.dataset.field}|${r.textContent.trim()}`) : null
      } })
      // what the screen shows for the project, which the paper must match
      await go(p, 'web')
      const shown = (await rollupText(p))?.trim()
      await go(p, 'home')
      // the app's own shortcut (editor.ts: mod+P opens the print dialog)
      await p.keyboard.press('Control+p')
      await p.waitForTimeout(200)
      await p.locator('button', { hasText: 'Print…' }).filter({ visible: true }).first().click()
      await p.waitForTimeout(300)
      const printed = await p.evaluate(() => window.__printed)
      ok(Array.isArray(printed) && printed.some((x) => /^Website relaunch\|project\|Tasks/.test(x))
        && printed.some((x) => x === `Website relaunch|progress|Progress${shown}`)
        && printed.some((x) => /^Docs overhaul\|project\|Tasks/.test(x)),
      `every printed project carries its way back and its rollup, as on screen (${shown}; ${JSON.stringify(printed)})`)
    })
    await ctx.close()
  }
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
