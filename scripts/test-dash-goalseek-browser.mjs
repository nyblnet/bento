// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Goal Seek in the built shell: Data ▸ Goal Seek… on a spreadsheet.
//
//   npm run build:single --prefix dash && node scripts/test-dash-goalseek-browser.mjs
//
// The review's case: B1 = A1^2, Goal Seek B1 to 49 by changing A1 → 7, within
// Excel's 0.001; Cancel on the status card writes nothing; OK writes ONE patch
// that one Undo takes back. Plus Excel's two refusals in the real dialog, and
// the menu entry gated off on a dataset with its reason.
//
// node scripts/test-dash-goalseek.ts holds the solver and the workbook cases;
// this proves the real menu, dialog, keyboard, commit and paint reach them.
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
  const cellAt = (row, col) => page.locator(`.dg-row[data-row="${row}"] .dg-cell:not(.dg-gutter)`).nth(col)
  const textAt = (row, col) => cellAt(row, col).evaluate((el) => el.textContent.trim())
  const stored = (key) => page.evaluate((k) => {
    const s = window.bento.doc.sheets.find((x) => x.name === 'Scratch')
    return s.cells[k] ?? null
  }, key)
  const btn = page.locator('[data-act="goalseek"]')
  const openMenu = async () => {
    await page.locator('[data-dd="data"]').click()
    await page.waitForTimeout(100)
  }

  // ---- on a dataset the entry is there, greyed, and says why
  await page.locator('.dx-tab', { hasText: 'Pipeline' }).click()
  await page.waitForTimeout(200)
  ok(await btn.count() === 1, 'Data menu has a Goal Seek… entry')
  ok(await btn.isDisabled() && /spreadsheet/i.test(await btn.getAttribute('title')),
    `on a dataset it is disabled and says why ("${await btn.getAttribute('title')}")`)

  // ---- B1 = A1^2 on the spreadsheet
  await page.locator('.dx-tab', { hasText: 'Scratch' }).click()
  await page.waitForTimeout(300)
  ok(!(await btn.isDisabled()), 'on a spreadsheet it is enabled')
  await cellAt(0, 0).click()
  await page.keyboard.type('3')
  await page.keyboard.press('Enter')
  await cellAt(0, 1).click()
  await page.keyboard.type('=A1^2')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(200)
  ok(await textAt(0, 1) === '9', `B1 = A1^2 shows 9 (got "${await textAt(0, 1)}")`)

  // ---- open it with B1 selected: Set cell is prefilled, as in Excel
  await cellAt(0, 1).click()
  await openMenu()
  await btn.click()
  const dlg = page.locator('.dx-goalseek')
  await dlg.waitFor()
  const box = await dlg.boundingBox()
  ok(box && box.width > 200 && box.height > 100 && box.y >= 0 && box.y + box.height <= 900,
    `the dialog is on screen (${box && `${Math.round(box.width)}×${Math.round(box.height)} at y=${Math.round(box.y)}`})`)
  const setIn = dlg.locator('[data-gs="set"]')
  const toIn = dlg.locator('[data-gs="to"]')
  const changeIn = dlg.locator('[data-gs="change"]')
  ok(await setIn.inputValue() === 'B1', `Set cell is the selection, B1 (got "${await setIn.inputValue()}")`)
  ok(await page.evaluate(() => document.activeElement?.dataset?.gs) === 'to', 'the caret is in To value')

  // ---- Excel's refusals, in the real dialog
  const err = dlg.locator('[data-gs="error"]')
  await toIn.fill('49')
  await changeIn.fill('B1')
  await dlg.locator('[data-gs="ok"]').click()
  ok(await err.isVisible() && await err.textContent() === 'Cell must contain a value.',
    `a formula as By changing cell: "${await err.textContent()}"`)
  await setIn.fill('A1')
  await changeIn.fill('A1')
  await dlg.locator('[data-gs="ok"]').click()
  ok(await err.textContent() === 'Cell must contain a formula.',
    `a value as Set cell: "${await err.textContent()}"`)
  ok(await page.evaluate(() => document.activeElement?.dataset?.gs) === 'set', 'and the caret goes to the field at fault')

  // ---- solve, then Cancel: nothing written
  await setIn.fill('B1')
  await changeIn.fill('A1')
  await changeIn.press('Enter')
  const status = dlg.locator('[data-gs="status"]')
  await status.waitFor()
  ok(await status.textContent() === 'Goal Seeking with Cell B1 found a solution.', `"${await status.textContent()}"`)
  ok(await dlg.locator('[data-gs="target"]').textContent() === '49', 'Target value: 49')
  const current = Number(await dlg.locator('[data-gs="current"]').textContent())
  ok(Math.abs(current - 49) <= 0.001, `Current value: ${current}`)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/goalseek-status.png` })
  ok((await stored('A1'))?.v === 3, 'while the status card is up, A1 still holds 3 — nothing was committed per iteration')
  await dlg.locator('[data-gs="restore"]').click()
  ok(await dlg.count() === 0, 'Cancel closes the card')
  ok((await stored('A1'))?.v === 3 && await textAt(0, 1) === '9', 'and A1 is still 3, B1 still 9')

  // ---- again, and OK keeps it
  await cellAt(0, 1).click()
  await openMenu()
  await btn.click()
  await dlg.waitFor()
  await toIn.fill('49')
  await changeIn.fill('A1')
  await dlg.locator('[data-gs="ok"]').click()
  await dlg.locator('[data-gs="keep"]').click()
  await page.waitForTimeout(200)
  const a1 = (await stored('A1'))?.v
  ok(typeof a1 === 'number' && Math.abs(a1 - 7) <= 0.001, `OK writes A1 = ${a1} (7 within 0.001)`)
  ok(Math.abs(Number(await textAt(0, 1)) - 49) <= 0.001, `B1 paints ${await textAt(0, 1)}`)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/goalseek-kept.png` })

  // ---- one undo restores
  await page.locator('[data-act="undo"]').click()
  await page.waitForTimeout(200)
  ok((await stored('A1'))?.v === 3 && await textAt(0, 1) === '9',
    `ONE undo restores A1 = 3 and B1 = 9 (A1 ${JSON.stringify(await stored('A1'))}, B1 "${await textAt(0, 1)}")`)
  await page.locator('[data-act="redo"]').click()
  await page.waitForTimeout(200)
  ok(Math.abs((await stored('A1'))?.v - 7) <= 0.001, 'and redo puts the answer back')

  // ---- Escape closes without writing
  await openMenu()
  await btn.click()
  await dlg.waitFor()
  await page.keyboard.press('Escape')
  ok(await dlg.count() === 0, 'Escape closes the dialog')

  // ---- its neighbour, Recalculate everything: by hand and by Excel's key, and it is no edit
  await page.evaluate(() => { window.bentoCalcCheck = true }) // (what is worked out in part is held against all of it)
  for (const [n, want] of [['5', '25'], ['6', '36'], ['8', '64']]) {
    await cellAt(0, 0).click(); await page.keyboard.type(n); await page.keyboard.press('Enter'); await page.waitForTimeout(100)
    ok(await textAt(0, 1) === want, `A1 = ${n} gives ${want} (got "${await textAt(0, 1)}")`)
  }
  const modified = await page.evaluate(() => window.bento.doc.modified), said = page.locator('.dxs-toast')
  await openMenu()
  await page.locator('[data-act="recalc"]').click()
  ok(/same as before/.test(await said.textContent()) && await textAt(0, 1) === '64', `Data ▸ Recalculate everything says that nothing changed ("${await said.textContent()}")`)
  await page.evaluate(() => { document.querySelector('.dxs-toast')?.remove() })
  await cellAt(2, 1).click()
  await page.keyboard.press('Control+Alt+F9')
  ok(await said.count() === 1 && await page.evaluate(() => window.bento.doc.modified) === modified, 'Ctrl+Alt+F9 does the same, and is no edit')
  await page.evaluate(() => { const is = Object.is; Object.is = () => false; document.querySelector('[data-act="recalc"]').click(); Object.is = is })
  const banner = await page.locator('.dx-findings, .dx-f').allTextContents()
  ok(banner.some((x) => /were wrong and are right now \(\d+ cells\)/.test(x)), `a result that was wrong is said in the banner (${JSON.stringify(banner).slice(0, 140)})`)

  ok(errors.length === 0, `no page errors (${errors.join(' | ') || 'none'})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
