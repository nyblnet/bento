#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// CHECKBOXES AND DROPDOWN CHIPS IN CELLS, in a real browser against the
// single-file build (dash/dist-single/Bento_Dash.bento.html).
//
//   cd dash && npm run build:single && cd .. && node scripts/test-dash-checkcell-browser.mjs
//
// The value semantics, the file and convergence are rigged in node
// (scripts/test-dash-checkcell.ts). This is what only a browser shows:
//
//   1. Insert ▸ Checkbox from the TOOLBAR turns a selected range into drawn
//      checkboxes (role="checkbox", measured with getBoundingClientRect — a
//      box of zero size is a checkbox nobody can click).
//   2. A REAL MOUSE CLICK on a box toggles it, Space toggles the selection,
//      and =COUNTIF(range,TRUE) in the next column repaints with the count.
//   3. ⌘Z / Ctrl+Z takes back exactly one toggle. Delete unticks a box: it
//      stays a checkbox holding FALSE and COUNTIF(…,FALSE) counts it.
//   4. A list-validated cell paints a CHIP, Alt+↓ opens the searchable
//      picker with focus in its search field, typing filters, ↓ and Enter
//      pick — and the cell holds the picked value, and focus is back on the
//      grid.

import { NO_NET } from './lib/dash-no-net.mjs'
import { sampleShell } from './lib/dash-sample-shell.mjs'
import { watchScreen } from './lib/dash-exact.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = sampleShell(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href)

class Stop extends Error {}
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: NO_NET })
await watchScreen(browser)
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(SHELL)
  await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
  ok(await page.evaluate(() => document.visibilityState) === 'visible', 'the page is visible (a hidden tab throttles frames)')

  await page.locator('.dx-tab', { hasText: 'Scratch' }).click()
  await page.waitForTimeout(300)
  const cell = (a1) => page.locator(`.dg-cell[data-key="${a1}"]`)
  const stored = (a1) => page.evaluate((k) => {
    const s = window.bento.doc.sheets.find((x) => x.name === 'Scratch')
    return s.cells[k] ?? null
  }, a1)
  const text = (a1) => cell(a1).evaluate((el) => el.textContent.trim())

  // ---- Insert ▸ Checkbox over B20:B22 (empty in the starter)
  await cell('B20').click()
  await cell('B22').click({ modifiers: ['Shift'] })
  const btn = page.locator('[data-act="checkbox"]')
  // A build without the action has nothing further to drive: say so as a row
  // and stop, rather than timing out on a button that is not there.
  ok(await btn.count() === 1, 'the toolbar has Insert ▸ Checkbox')
  if (!await btn.count()) throw new Stop()
  ok(await btn.isEnabled(), 'Insert ▸ Checkbox is enabled on a spreadsheet')
  await btn.click()
  await page.waitForTimeout(150)
  const k3 = await stored('B20')
  ok(k3?.check === true && k3?.v === false, `B20 is a checkbox holding FALSE (${JSON.stringify(k3)})`)
  const boxes = page.locator('.dg-cell[data-key^="B2"] .dg-check[role="checkbox"]')
  ok(await boxes.count() === 3, `three boxes drawn in B20:B22 (${await boxes.count()})`)
  const rect = await boxes.first().evaluate((el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height } })
  ok(rect.w >= 10 && rect.h >= 10, `the box has a real size (${rect.w}×${rect.h})`)
  ok(await boxes.first().getAttribute('aria-checked') === 'false', 'and starts aria-checked="false"')

  // ---- the counting formula beside it
  await cell('C20').click()
  await page.keyboard.type('=COUNTIF(B20:B22,TRUE)')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(150)
  ok(await text('C20') === '0', `=COUNTIF(B20:B22,TRUE) starts at 0 (${await text('C20')})`)

  // ---- a real click on the B20 box
  const box = cell('B20').locator('.dg-check')
  const bb = await box.boundingBox()
  await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2)
  await page.waitForTimeout(150)
  ok((await stored('B20'))?.v === true, `a click ticks B20 (${JSON.stringify(await stored('B20'))})`)
  ok(await cell('B20').locator('.dg-check').getAttribute('aria-checked') === 'true', 'and it reads aria-checked="true"')
  ok(await text('C20') === '1', `the COUNTIF repaints to 1 (${await text('C20')})`)

  // ---- Space on B21
  await cell('B21').click()
  await page.keyboard.press('Space')
  await page.waitForTimeout(150)
  ok((await stored('B21'))?.v === true, `Space ticks B21 (${JSON.stringify(await stored('B21'))})`)
  ok(await text('C20') === '2', `the COUNTIF reads 2 (${await text('C20')})`)
  ok(!await page.locator('.dg-cell.dg-editing').count(), 'Space toggled rather than opening the editor')

  // ---- one undo takes back one toggle
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(150)
  ok((await stored('B21'))?.v === false && (await stored('B20'))?.v === true, 'Ctrl+Z takes back the Space toggle only')
  ok(await text('C20') === '1', `the COUNTIF follows the undo to 1 (${await text('C20')})`)

  // ---- Space over the whole range (mixed) ticks all three
  await cell('B20').click()
  await cell('B22').click({ modifiers: ['Shift'] })
  await page.keyboard.press('Space')
  await page.waitForTimeout(150)
  ok(await text('C20') === '3', `Space over a mixed range ticks all: COUNTIF 3 (${await text('C20')})`)

  // ---- Delete unticks (Sheets): the box stays and holds FALSE, so a
  // COUNTIF(…,FALSE) agrees with the boxes drawn empty.
  await cell('D20').click()
  await page.keyboard.type('=COUNTIF(B20:B22,FALSE)')
  await page.keyboard.press('Enter')
  await cell('B20').click()
  await page.keyboard.press('Delete')
  await page.waitForTimeout(150)
  const del = await stored('B20')
  ok(del?.check === true && del?.v === false, `Delete leaves B20 a checkbox holding FALSE (${JSON.stringify(del)})`)
  ok(await cell('B20').locator('.dg-check').getAttribute('aria-checked') === 'false', 'drawn unticked')
  ok(await text('D20') === '1' && await text('C20') === '2',
    `COUNTIF FALSE 1 / TRUE 2 match the boxes (${await text('D20')} / ${await text('C20')})`)

  // ---- dropdown chips
  const sheetId = await page.evaluate(() => window.bento.doc.sheets.find((x) => x.name === 'Scratch').id)
  await page.evaluate((id) => {
    window.bento.commit({ op: 'setSheetProps', sheet: id, props: {
      validations: [{ ref: 'E20:E23', rule: { kind: 'list', list: ['Open', 'Won', 'Lost', 'Parked'], on: 'warn' } }],
    } })
    window.bento.commit({ op: 'setCanvasCells', sheet: id, cells: { E20: { v: 'Won' } } })
  }, sheetId)
  await page.waitForTimeout(200)
  const chip = cell('E20').locator('.dv-chip')
  ok(await chip.count() === 1 && await chip.getAttribute('data-dv-c') === '1', 'E20 ("Won") paints a chip in colour 1')
  const bg = await chip.evaluate((el) => getComputedStyle(el).backgroundColor)
  ok(bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent', `the chip is filled (${bg})`)

  await cell('E21').click()
  await page.keyboard.press('Alt+ArrowDown')
  await page.waitForTimeout(100)
  const search = page.locator('.dv-menu .dv-search')
  ok(await search.count() === 1, 'Alt+↓ opens the picker')
  ok(await page.evaluate(() => document.activeElement?.classList.contains('dv-search')), 'with focus in its search field')
  await page.keyboard.type('o')   // Open, Won, Lost — not Parked
  ok(await page.locator('.dv-menu .dv-opt:not(.dv-opt-clear):visible').count() === 3,
    `typing filters the options (${await page.locator('.dv-menu .dv-opt:not(.dv-opt-clear):visible').count()} of 4)`)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(150)
  ok(await page.locator('.dv-menu').count() === 0, 'Enter closes the picker')
  ok((await stored('E21'))?.v === 'Lost', `↓ ↓ Enter picked "Lost" (${JSON.stringify(await stored('E21'))})`)
  ok(await cell('E21').locator('.dv-chip').getAttribute('data-dv-c') === '2', 'and E21 now wears chip colour 2')
  ok(await page.evaluate(() => !!document.activeElement?.closest('.dg-scroll')), 'focus is back on the grid')

  // Escape closes without picking
  await page.keyboard.press('ArrowDown')   // E22
  await page.keyboard.press('Alt+ArrowDown')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(100)
  ok(await page.locator('.dv-menu').count() === 0 && (await stored('E22')) === null, 'Escape closes the picker and writes nothing')

  // undo the pick
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(150)
  ok((await stored('E21')) === null, 'one Ctrl+Z takes the pick back')

  ok(errors.length === 0, `no page errors (${errors.join(' | ')})`)
} catch (e) {
  if (!(e instanceof Stop)) throw e
} finally {
  await browser.close()
}

console.log(failures ? `\n${failures} of ${checks} FAILED` : `\n${checks}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
