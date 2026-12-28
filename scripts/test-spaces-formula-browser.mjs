// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Formula properties, driven in the BUILT spaces shell.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-formula-browser.mjs
//
// The language, the views' arithmetic, the agent verbs and what an older
// build does are scripts/test-spaces-formula.ts. This is the half only a
// browser can answer, with trusted input (page.keyboard, page.mouse), in light
// and dark:
//
//   1. "New property" → Formula opens the formula editor with the name typed;
//      typing `dateBetween(prop("Du` offers Due, Enter completes it, and the
//      preview shows the value on this page, typed Number — while Save stays
//      disabled for as long as the expression cannot be computed;
//   2. Save writes ONE schema entry (vt "formula", the expression) and NO page
//      value, in one commit: one undo restores the document exactly;
//   3. the page's header shows "Days left" with its value; the tracker's table
//      grows a Days left column whose cells are values, not controls;
//   4. editing Due — in a table cell, and in the header — updates Days left
//      LIVE, and one undo puts both back;
//   5. clicking the column header sorts by it, numerically, measured as row
//      positions (getBoundingClientRect), both directions;
//   6. an error says what and where, and a condition on the formula is kept in
//      the filter's `computed` list and narrows the table;
//   7. in the reading view the value shows and its name is not a control.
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

/** Three issues due in 10, 2 and -3 days from the reader's today, and a
 *  tracker page holding a table of them. Built from the shell's own starter. */
function loadFixture() {
  const doc = JSON.parse(JSON.stringify(window.bento.doc))
  doc.fields = [
    { key: 'status', label: 'Status', vt: 'select', def: 'todo', options: [
      { id: 'todo', label: 'Todo', color: '#5B8DEF', group: 'unstarted' },
      { id: 'done', label: 'Done', color: '#2FA37C', group: 'done' }] },
    { key: 'estimate', label: 'Estimate', vt: 'number' },
    { key: 'due', label: 'Due', vt: 'date' },
  ]
  const iso = (n) => {
    const d = new Date()
    d.setDate(d.getDate() + n)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  const issue = (id, title, st, due, est) => ({ id, title, blocks: [
    { id: `${id}-s`, type: 'prop', key: 'status', value: st, html: `Status: ${st === 'done' ? 'Done' : 'Todo'}` },
    { id: `${id}-d`, type: 'prop', key: 'due', value: due, html: `Due: ${due}` },
    { id: `${id}-e`, type: 'prop', key: 'estimate', value: est, html: `Estimate: ${est}` },
    { id: `${id}-p`, type: 'p', html: 'Notes.' }] })
  doc.pages = [
    { id: 'tracker', title: 'Tracker', blocks: [{ id: 'vt', type: 'view', layout: 'table', html: 'Table' }] },
    issue('i1', 'Ship the beta', 'todo', iso(10), 3),
    issue('i2', 'Fix login', 'todo', iso(2), 1),
    issue('i3', 'Write docs', 'done', iso(-3), 5),
  ]
  doc.home = 'tracker'
  return window.bento.loadDoc(JSON.stringify(doc))
}

const docJson = (p) => p.evaluate(() => JSON.stringify({ fields: window.bento.doc.fields, pages: window.bento.doc.pages }))
const isoIn = (p, n) => p.evaluate((k) => {
  const d = new Date()
  d.setDate(d.getDate() + k)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}, n)
async function go(p, id) {
  await p.evaluate((x) => { location.hash = `#p/${x}` }, id)
  await p.waitForTimeout(350)
}
async function clickCenter(p, loc) {
  await loc.scrollIntoViewIfNeeded()
  const r = await loc.boundingBox()
  await p.mouse.click(r.x + r.width / 2, r.y + r.height / 2)
  await p.waitForTimeout(150)
}
const undo = async (p) => { await p.evaluate(() => window.bento.undo()); await p.waitForTimeout(150) }
const redo = async (p) => { await p.evaluate(() => window.bento.redo()); await p.waitForTimeout(150) }
/** The Days left cell of a row, by the row's page link. */
const cellText = (p, title) => p.evaluate((t) => {
  const table = document.querySelector('.sp-view-table')
  if (!table) return null
  const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim())
  const col = heads.findIndex((h) => h.startsWith('Days left'))
  const row = [...table.querySelectorAll('tbody tr')].find((tr) => tr.querySelector('td')?.textContent.trim() === t)
  return col < 0 || !row ? null : row.children[col].textContent.trim()
}, title)
/** Row titles in the order they are DRAWN, top to bottom. */
const drawnOrder = (p) => p.evaluate(() => [...document.querySelectorAll('.sp-view-table tbody tr')]
  .map((tr) => ({ t: tr.querySelector('td').textContent.trim(), y: tr.getBoundingClientRect().top }))
  .sort((a, b) => a.y - b.y).map((r) => r.t))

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
    const step = async (name, fn) => {
      try { await fn() } catch (e) {
        ok(false, `${name}: ${String(e?.message ?? e).split('\n')[0]}`)
        await p.keyboard.press('Escape').catch(() => {})
      }
    }

    // ---- 1. New property → Formula → the editor ------------------------------
    let before = ''
    await step('1. the formula editor', async () => {
      await go(p, 'i1')
      const show = p.locator('button[aria-label^="Show properties"]').filter({ visible: true })
      if (await show.count()) await show.first().click()
      await p.locator('.sp-insp').filter({ visible: true }).first().waitFor()
      await p.locator('.sp-insp button', { hasText: 'Add property…' }).first().click()
      await p.waitForTimeout(150)
      await p.keyboard.type('Days left')
      await p.getByRole('radio', { name: 'Formula' }).click()
      ok(await p.getByRole('radio', { name: 'Formula' }).getAttribute('aria-checked') === 'true', '"New property" offers Formula, and it can be chosen')
      before = await docJson(p)
      await p.getByRole('button', { name: 'Add', exact: true }).filter({ visible: true }).first().click()
      await p.waitForTimeout(250)
      const dlg = p.getByRole('dialog', { name: 'New formula' })
      ok(await dlg.isVisible(), 'Add opens the formula editor, titled "New formula"')
      ok(await dlg.locator('input.sp-input').first().inputValue() === 'Days left', 'with the name already typed')
      ok(await p.evaluate(() => document.activeElement?.classList.contains('sp-fx-expr')), 'and the caret in the expression')
      ok(await docJson(p) === before, 'choosing Formula wrote nothing yet — no page value, no schema entry')
      ok(await dlg.getByRole('button', { name: 'Save' }).isDisabled(), 'Save is disabled while there is no formula')

      await p.keyboard.type('dateBetween(prop("Du')
      await p.waitForTimeout(100)
      const opts = await p.locator('.sp-fx-sugg [role="option"]').allTextContents()
      ok(opts.length === 1 && opts[0].startsWith('Due'), `typing prop("Du offers the property Due (${opts.join(' | ')})`)
      const list = await p.locator('.sp-fx-sugg').boundingBox()
      const area = await p.locator('.sp-fx-expr').boundingBox()
      ok(list && area && list.y >= area.y + area.height - 20 && list.width > 100, 'the suggestions are drawn under the expression, measured')
      ok(await dlg.getByRole('button', { name: 'Save' }).isDisabled(), 'Save stays disabled: the expression cannot be computed yet')
      if (SHOTS) await p.screenshot({ path: join(SHOTS, `formula-complete-${theme}.png`) })
      await p.keyboard.press('Enter')
      ok(await p.locator('.sp-fx-expr').inputValue() === 'dateBetween(prop("Due")', 'Enter completes the name and closes the call')
      ok(await p.locator('.sp-fx-sugg').isHidden(), 'and the list closes')
      await p.keyboard.type(', today(), "days")')
      await p.waitForTimeout(100)
      ok(await p.locator('.sp-fx-pval').textContent() === '10', `the preview shows the value on this page: 10 (${await p.locator('.sp-fx-pval').textContent()})`)
      ok(await p.locator('.sp-fx-ptype').textContent() === 'Number', 'typed Number')
      ok(await p.locator('.sp-fx-error').isHidden() && await p.locator('.sp-fx-where').isHidden(), 'with no error and no marker showing')
      ok(await dlg.getByRole('button', { name: 'Save' }).isEnabled(), 'Save is enabled once it computes')
      if (SHOTS) await p.screenshot({ path: join(SHOTS, `formula-editor-${theme}.png`) })
    })

    // ---- 2. Save: one schema entry, no page value, one undo ------------------
    await step('2. save is one commit', async () => {
      await p.getByRole('dialog', { name: 'New formula' }).getByRole('button', { name: 'Save' }).click()
      await p.waitForTimeout(250)
      const after = await docJson(p)
      const st = JSON.parse(after)
      const f = st.fields.find((x) => x.key === 'days-left')
      ok(f?.vt === 'formula' && f.formula === 'dateBetween(prop("Due"), today(), "days")' && f.label === 'Days left',
        `the schema gains { vt: "formula", formula } (${JSON.stringify(f)})`)
      ok(!st.pages.some((pg) => pg.blocks.some((b) => b.key === 'days-left')), 'and NO page stores a value for it')
      ok(JSON.stringify(st.pages) === JSON.stringify(JSON.parse(before).pages), 'no page changed at all')
      await undo(p)
      ok(await docJson(p) === before, 'ONE undo restores the document exactly')
      await redo(p)
      ok(await docJson(p) === after, 'and redo puts the formula back')
    })

    // ---- 3. header and table -------------------------------------------------
    await step('3. header and table', async () => {
      await go(p, 'i1')
      const chip = p.locator('.sp-props .sp-fx[data-formula="days-left"]')
      ok(await chip.count() === 1, 'the page header shows Days left')
      const r = await chip.boundingBox()
      const strip = await p.locator('.sp-props').first().boundingBox()
      ok(r && strip && r.width > 40 && r.y >= strip.y && r.y + r.height <= strip.y + strip.height + 1,
        'drawn inside the header strip, measured')
      ok((await chip.locator('.sp-fx-val').textContent()) === '10', `with its value, 10 (${await chip.locator('.sp-fx-val').textContent()})`)
      ok(await chip.locator('.sp-fx-val button, .sp-fx-val input:not([aria-readonly])').count() === 0, 'the value is not a control')
      if (SHOTS) await p.screenshot({ path: join(SHOTS, `formula-header-${theme}.png`), clip: { x: 0, y: 0, width: 1280, height: 260 } })
      await go(p, 'tracker')
      const heads = await p.locator('.sp-view-table thead th').allTextContents()
      ok(heads.some((h) => h.startsWith('Days left')), `the table grows a Days left column (${heads.join(' | ')})`)
      ok(await cellText(p, 'Ship the beta') === '10' && await cellText(p, 'Fix login') === '2' && await cellText(p, 'Write docs') === '-3',
        'each row shows its own value: 10, 2, -3')
      const cells = await p.locator('.sp-view-table .sp-fx-cell').count()
      ok(cells === 3 && await p.locator('.sp-view-table [data-cell-field="days-left"]').count() === 0,
        'its cells are values, never the button that edits a cell')
      if (SHOTS) await p.screenshot({ path: join(SHOTS, `formula-table-${theme}.png`) })
    })

    // ---- 4. edit Due → Days left follows, live --------------------------------
    await step('4. live updates', async () => {
      await go(p, 'tracker')
      const beforeEdit = await docJson(p)
      const cell = p.locator('.sp-view-table [data-cell-page="i2"][data-cell-field="due"]')
      await clickCenter(p, cell)
      const input = p.locator('.sp-pop input[type="date"]').filter({ visible: true }).first()
      await input.waitFor()
      await input.fill(await isoIn(p, 7))
      await input.press('Enter')
      await p.waitForTimeout(250)
      ok(await cellText(p, 'Fix login') === '7', `editing Due in a cell moves Days left to 7, without leaving the page (${await cellText(p, 'Fix login')})`)
      await undo(p)
      ok(await docJson(p) === beforeEdit && await cellText(p, 'Fix login') === '2', 'one undo restores Due and Days left (2)')

      await go(p, 'i1')
      const beforeHead = await docJson(p)
      await clickCenter(p, p.locator('.sp-props [data-field="due"] [data-edit-field]'))
      const hin = p.locator('.sp-pop input[type="date"]').filter({ visible: true }).first()
      await hin.waitFor()
      await hin.fill(await isoIn(p, 30))
      await hin.press('Enter')
      await p.waitForTimeout(250)
      ok(await p.locator('.sp-fx[data-formula="days-left"] .sp-fx-val').textContent() === '30',
        'editing Due in the header moves the header\'s Days left to 30, live')
      await undo(p)
      ok(await docJson(p) === beforeHead && await p.locator('.sp-fx[data-formula="days-left"] .sp-fx-val').textContent() === '10',
        'one undo restores both')
    })

    // ---- 5. sort by it --------------------------------------------------------
    await step('5. sort', async () => {
      await go(p, 'tracker')
      const sortB = p.locator('[data-sort-col="days-left"]')
      await clickCenter(p, sortB)
      ok((await drawnOrder(p)).join() === 'Write docs,Fix login,Ship the beta', `ascending: -3, 2, 10 — drawn top to bottom (${await drawnOrder(p)})`)
      ok(await p.evaluate(() => JSON.stringify(window.bento.doc.pages[0].blocks[0].sort)) === '[{"key":"days-left"}]', 'the view stores the sort by key')
      await clickCenter(p, p.locator('[data-sort-col="days-left"]'))
      ok((await drawnOrder(p)).join() === 'Ship the beta,Fix login,Write docs', 'descending: 10, 2, -3')
      ok(await p.locator('th[aria-sort="descending"]').filter({ hasText: 'Days left' }).count() === 1, 'and the header says so (aria-sort)')
      await clickCenter(p, p.locator('[data-sort-col="days-left"]'))
      ok(await p.evaluate(() => !('sort' in window.bento.doc.pages[0].blocks[0])), 'a third click is manual order again: the key is deleted')
    })

    // ---- 6. errors, and a filter on the formula --------------------------------
    await step('6. errors and filters', async () => {
      await go(p, 'i1')
      await clickCenter(p, p.locator('.sp-fx[data-formula="days-left"] [data-edit-formula]'))
      const dlg = p.getByRole('dialog', { name: 'Edit formula' })
      ok(await dlg.isVisible(), 'clicking the formula\'s name opens "Edit formula"')
      const expr = dlg.locator('.sp-fx-expr')
      await expr.press('ControlOrMeta+a')
      await p.keyboard.type('prop("Due") - 1')
      await p.waitForTimeout(100)
      const msg = await dlg.locator('.sp-fx-error').textContent()
      ok(/Wrong type for “-”: expected Number, got Date\./.test(msg) && /dateBetween\(\)/.test(msg),
        `a type error says what, and the way out (${msg})`)
      ok(await expr.getAttribute('aria-invalid') === 'true', 'the expression is marked invalid')
      ok(await dlg.locator('.sp-fx-where mark').textContent() === '-', 'and the place is marked in the expression')
      ok(await dlg.getByRole('button', { name: 'Save' }).isDisabled(), 'Save is disabled: a broken formula never reaches the file')
      if (SHOTS) await p.screenshot({ path: join(SHOTS, `formula-error-${theme}.png`) })
      await expr.press('ControlOrMeta+a')
      await p.keyboard.type('Estimate / 0')
      await p.waitForTimeout(100)
      ok(/Division by zero/.test(await dlg.locator('.sp-fx-pval').textContent()) && await dlg.getByRole('button', { name: 'Save' }).isEnabled(),
        'division by zero previews as empty with a hint, and is not an error')
      await p.keyboard.press('Escape')
      await p.waitForTimeout(150)
      ok(await p.getByRole('dialog').count() === 0, 'Escape closes the editor')
      ok(JSON.parse(await docJson(p)).fields.find((f) => f.key === 'days-left').formula.startsWith('dateBetween'), 'and keeps the formula as it was')

      await go(p, 'tracker')
      await clickCenter(p, p.locator('[data-view-filter]').first())
      await p.getByRole('menuitem', { name: 'Add condition' }).click()
      await p.waitForTimeout(150)
      const sels = p.locator('.sp-pop select')
      await sels.first().selectOption('days-left')
      ok((await sels.nth(1).locator('option').allTextContents()).includes('is less than'), 'a number formula is offered the number conditions')
      await sels.nth(1).selectOption('lt')
      await p.locator('.sp-pop input').first().fill('5')
      await p.getByRole('button', { name: 'Add condition' }).click()
      await p.waitForTimeout(250)
      const filter = await p.evaluate(() => window.bento.doc.pages[0].blocks[0].filter)
      ok(JSON.stringify(filter) === '{"computed":[{"key":"days-left","op":"lt","v":5}]}',
        `the condition is kept in "computed", where an older build skips it out loud (${JSON.stringify(filter)})`)
      ok((await drawnOrder(p)).sort().join() === 'Fix login,Write docs', 'and the table narrows to Days left < 5')
      await clickCenter(p, p.locator('[data-view-filter]').first())
      await p.getByRole('menuitem', { name: 'Clear filter' }).click()
      await p.waitForTimeout(250)
      ok((await drawnOrder(p)).length === 3 && await p.evaluate(() => !('filter' in window.bento.doc.pages[0].blocks[0])),
        '"Clear filter" clears a formula condition too, and the key is deleted')
      await undo(p)
      await undo(p)
      ok((await drawnOrder(p)).length === 3, 'one undo removes the condition')
    })

    // ---- 6b. a peer's schema edit while the editor is open ---------------------
    await step('6b. save keeps a field a peer added meanwhile', async () => {
      await go(p, 'i1')
      await clickCenter(p, p.locator('.sp-fx[data-formula="days-left"] [data-edit-formula]'))
      const dlg = p.getByRole('dialog', { name: 'Edit formula' })
      await dlg.waitFor()
      // a collaborator's edit lands on the document directly (store.ts), not
      // through this editor, and `fields` merges as ONE value (sync/crdt.ts):
      // the remote schema arrives as a NEW array. The dialog must not write
      // back the schema it saw when it opened.
      await p.evaluate(() => {
        const d = window.bento.doc
        d.fields = [...JSON.parse(JSON.stringify(d.fields)), { key: 'peer', label: 'Peer field', vt: 'text' }]
      })
      const expr = dlg.locator('.sp-fx-expr')
      await expr.press('ControlOrMeta+a')
      await p.keyboard.type('dateBetween(prop("Due"), today(), "weeks")')
      await p.waitForTimeout(100)
      await dlg.getByRole('button', { name: 'Save', exact: true }).click()
      await p.waitForTimeout(250)
      const st = JSON.parse(await docJson(p))
      ok(st.fields.some((f) => f.key === 'peer'), 'Save keeps the property a peer added while the editor was open')
      ok(st.fields.find((f) => f.key === 'days-left')?.formula.endsWith('"weeks")'), 'and writes the new expression')
      await undo(p)
      const back = JSON.parse(await docJson(p))
      ok(back.fields.find((f) => f.key === 'days-left')?.formula.endsWith('"days")') && back.fields.some((f) => f.key === 'peer'),
        'one undo restores the expression and still keeps the peer\'s property')
      await p.evaluate(() => { window.bento.doc.fields = window.bento.doc.fields.filter((f) => f.key !== 'peer') })
    })

    // ---- 7. reading view ---------------------------------------------------------
    await step('7. reading view', async () => {
      await go(p, 'i1')
      await p.locator('button', { hasText: 'Reading view' }).filter({ visible: true }).first().click()
      await p.waitForTimeout(300)
      const chip = p.locator('.sp-fx[data-formula="days-left"]')
      ok(await chip.locator('.sp-fx-val').textContent() === '10', 'the reading view shows the value')
      ok(await chip.locator('button').count() === 0, 'and its name is not a control there')
      await p.keyboard.press('Escape')
      await p.waitForTimeout(200)
    })

    await ctx.close()
  }
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
