// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// FLASH FILL in the built shell: type "John" beside "John Smith", press ctrl+E,
// and measure what the cells below now SHOW.
//
//   npm run build:single --prefix dash && node scripts/test-dash-flashfill-browser.mjs
//
// node scripts/test-dash-flashfill.ts holds the engine's corpus; this row
// proves the real keyboard, the Data menu button, the store, the paint and the
// undo stack reach it — on a spreadsheet AND on a dataset.
import { NO_NET } from './lib/dash-no-net.mjs'
import { sampleShell } from './lib/dash-sample-shell.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = sampleShell(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href)
const SHOTS = process.env.SHOT_DIR

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: NO_NET })
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(SHELL)
  await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
  // By data-ci, not by position: a long text cell overflowing to the right
  // (D1 on Scratch) leaves fewer cell boxes in its row than there are columns.
  const cellAt = (row, col) => page.locator(`.dg-row[data-row="${row}"] .dg-cell[data-ci="${col}"]`)
  const textAt = (row, col) => cellAt(row, col).evaluate((el) => el.textContent.trim())

  // ---- a SPREADSHEET: J2:J5 hold names, K2 gets the one example
  await page.locator('.dx-tab', { hasText: 'Scratch' }).click()
  await page.waitForTimeout(300)
  await cellAt(1, 9).click()
  for (const t of ['John Smith', 'Mary Jones', 'Ada Lovelace', 'Grace Hopper']) {
    await page.keyboard.type(t)
    await page.keyboard.press('Enter')
  }
  await cellAt(1, 10).click()
  await page.keyboard.type('John')
  await page.keyboard.press('Enter')
  await cellAt(1, 10).click()
  const before = await page.evaluate(() => document.visibilityState)
  await page.keyboard.press('Control+e')
  await page.waitForTimeout(300)
  const shown = []
  for (let r = 1; r <= 4; r++) shown.push(await textAt(r, 10))
  console.log(`  K2..K5 read: ${shown.join(' | ')} (tab ${before})`)
  ok(JSON.stringify(shown) === JSON.stringify(['John', 'Mary', 'Ada', 'Grace']),
    'ctrl+E fills K3:K5 with the first names, and the grid paints them')
  const stored = await page.evaluate(() => {
    const s = window.bento.doc.sheets.find((x) => x.name === 'Scratch')
    return ['K3', 'K4', 'K5', 'K6'].map((k) => s.cells[k]?.v ?? null)
  })
  ok(JSON.stringify(stored) === JSON.stringify(['Mary', 'Ada', 'Grace', null]),
    `and the document holds them, and nothing past the region (${JSON.stringify(stored)})`)
  // The filled cells are real, laid-out boxes on screen, under the example.
  const ex = await cellAt(1, 10).boundingBox()
  const last = await cellAt(4, 10).boundingBox()
  ok(ex && last && last.width > 0 && Math.abs(last.x - ex.x) < 1 && last.y > ex.y,
    'the last filled cell is laid out in the same column, below the example')
  const toast = page.locator('.dxs-toast')
  ok(await toast.count() === 1 && /Flash Fill changed 3 cells/.test(await toast.textContent()),
    `a toast says how many cells changed ("${(await toast.count()) ? await toast.textContent() : 'NO TOAST'}")`)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/flashfill-canvas.png` })

  // ONE undo takes the whole fill back, and the example stays.
  await cellAt(1, 10).click()
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(200)
  const undone = []
  for (let r = 1; r <= 4; r++) undone.push(await textAt(r, 10))
  ok(JSON.stringify(undone) === JSON.stringify(['John', '', '', '']),
    `one ctrl+Z undoes the whole fill and keeps the example (${undone.join(' | ')})`)

  // No pattern: a refusal in the findings strip, and nothing written.
  await cellAt(1, 11).click()
  await page.keyboard.type('xyz')
  await page.keyboard.press('Enter')
  await cellAt(1, 11).click()
  const docBefore = await page.evaluate(() => JSON.stringify(window.bento.doc))
  await page.keyboard.press('Control+e')
  await page.waitForTimeout(200)
  const strip = page.locator('.dx-findings')
  ok(await strip.isVisible() && /didn’t find a pattern/.test(await strip.textContent()),
    `an example no program explains: "${(await strip.textContent()).trim().slice(0, 80)}"`)
  ok(await page.evaluate(() => JSON.stringify(window.bento.doc)) === docBefore, 'and nothing is written')

  // ---- a DATASET, through the Data menu button
  await page.evaluate(() => window.bento.importCsv(
    'Email,User\njohn.smith@x.com,john.smith\nmary.jones@y.org,\nada@z.uk,\ngrace@navy.mil,\n', 'people'))
  await page.waitForTimeout(400)
  await page.locator('.dg-cell[data-col]').filter({ hasText: 'john.smith' }).filter({ hasNotText: '@' }).first().click()
  await page.locator('[data-dd="data"]').click()
  await page.locator('[data-act="flashfill"]').click()
  await page.waitForTimeout(300)
  const users = await page.evaluate(() => {
    const s = window.bento.doc.sheets.find((x) => x.kind === 'table' && x.columns.some((c) => c.name === 'User'))
    const c = s.columns.find((x) => x.name === 'User')
    const d = s.data[c.id]
    return d.enc === 'raw' ? d.v : d.idx.map((k) => (k == null ? null : d.dict[k]))
  })
  ok(JSON.stringify(users) === JSON.stringify(['john.smith', 'mary.jones', 'ada', 'grace']),
    `the Data menu's Flash Fill fills a dataset column (${JSON.stringify(users)})`)
  const painted = await page.locator('.dg-cell[data-col]').filter({ hasText: /^mary\.jones$/ }).count()
  ok(painted === 1, 'and the grid paints the new value')

  ok(errors.length === 0, `no page errors (${errors.join(' | ') || 'none'})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
