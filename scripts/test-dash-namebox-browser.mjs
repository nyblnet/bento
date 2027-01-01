// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The Name Box and the Name Manager in the built shell, driven with a real
// keyboard and mouse.
//
//   npm run build:single --prefix dash && node scripts/test-dash-namebox-browser.mjs
//
// Excel's gestures, in the order a person meets them: type J2 in the Name Box
// and land there; type J2:K4 and that range is selected (the highlighted cells
// are measured, not the model); with it selected type Sales and it is DEFINED;
// =SUM(Sales) works; a drag shows "3R x 2C" in the box while the button is
// down; Sales typed from another sheet goes back to it; the Name Manager
// renames it and every formula follows; Delete makes them #NAME?; undo brings
// it back; Create from selection names columns from their labels; a refused
// spelling says why; a note carrying markup is drawn as text.
//
// The rules themselves are node rows in scripts/test-dash-namebox.ts.
import { NO_NET } from './lib/dash-no-net.mjs'
import { sampleShell } from './lib/dash-sample-shell.mjs'
import { watchScreen } from './lib/dash-exact.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = sampleShell(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href)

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
  await page.locator('.dx-tab', { hasText: 'Scratch' }).click()
  await page.waitForTimeout(250)

  // A missing control must read as a red ROW, not a 30 s hang: short waits,
  // and a crash anywhere below is itself reported as a failed row.
  page.setDefaultTimeout(5000)
  const box = page.locator('.dx-ref')
  const nameBox = async (text) => {
    await box.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(150)
  }
  const selected = () => page.evaluate(() =>
    [...document.querySelectorAll('.dg-cell.dg-sel[data-key]')].map((e) => e.dataset.key).sort().join(','))
  const cursor = () => page.evaluate(() => document.querySelector('.dg-cell.dg-cursor[data-key]')?.dataset.key ?? '')
  const shown = (key) => page.evaluate((k) => document.querySelector(`.dg-cell[data-key="${k}"]`)?.textContent.trim() ?? null, key)
  const formula = (key) => page.evaluate((k) => window.bento.doc.sheets.find((s) => s.name === 'Scratch').cells[k]?.f ?? null, key)

  ok(await box.evaluate((e) => e.tagName === 'INPUT'), 'the Name Box is a field you can type in')
  try {

    // ---- go to a cell, type a block
    await nameBox('J2')
    ok(await cursor() === 'J2', `typing J2 + Enter puts the cursor on J2 (on "${await cursor()}")`)
    ok(await page.evaluate(() => !!document.activeElement?.closest('.dg-scroll, .dx-grid')),
      'and focus is back in the grid, so typing lands in the cell')
    for (const [a, b] of [['1', '2'], ['3', '4'], ['5', '6']]) {
      await page.keyboard.type(a); await page.keyboard.press('Tab')
      await page.keyboard.type(b); await page.keyboard.press('Enter')
    }
    await page.waitForTimeout(200)
    ok(await shown('J2') === '1' && await shown('K4') === '6', 'J2:K4 holds 1..6 typed after the jump')

    // ---- select a range
    await nameBox('J2:K4')
    ok(await selected() === 'J2,J3,J4,K2,K3,K4', `J2:K4 + Enter selects exactly J2:K4 (${await selected()})`)
    ok(await cursor() === 'J2', 'with the active cell at its top-left, as in Excel')
    const rect = await page.locator('.dg-cell[data-key="K4"]').boundingBox()
    ok(rect && rect.width > 0 && rect.y > 0 && rect.y < 900, 'and the range is on screen (measured)')

    // ---- define a name by typing it
    await nameBox('Sales')
    const def = await page.evaluate(() => window.bento.doc.names?.Sales)
    ok(def?.ref === 'Scratch!$J$2:$K$4', `typing Sales with J2:K4 selected DEFINES it as Scratch!$J$2:$K$4 (${JSON.stringify(def)})`)
    ok(await box.inputValue() === 'Sales', `the Name Box then shows the name the selection is ("${await box.inputValue()}")`)

    await nameBox('M2')
    await page.keyboard.type('=SUM(Sales)')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(200)
    ok(await shown('M2') === '21', `=SUM(Sales) reads 21 (got "${await shown('M2')}")`)

    // ---- the drag size, while the button is down
    const j2 = await page.locator('.dg-cell[data-key="J2"]').boundingBox()
    const k4 = await page.locator('.dg-cell[data-key="K4"]').boundingBox()
    await page.mouse.move(j2.x + 5, j2.y + 5)
    await page.mouse.down()
    await page.mouse.move(k4.x + 5, k4.y + 5, { steps: 6 })
    await page.waitForTimeout(100)
    const during = await box.inputValue()
    await page.mouse.up()
    await page.waitForTimeout(100)
    ok(during === '3R x 2C', `mid-drag the Name Box reads "3R x 2C" (got "${during}")`)
    ok(await box.inputValue() === 'Sales', `on release it reads the active cell — here the name J2:K4 is ("${await box.inputValue()}")`)

    // ---- a name from another sheet goes back to its sheet
    await page.locator('.dx-tab', { hasText: 'Pipeline' }).click()
    await page.waitForTimeout(250)
    await nameBox('sales')
    ok(await page.locator('.dx-tab[aria-selected="true"], .dx-tab.active, .dx-tab.on').first().textContent().then((s) => s.includes('Scratch')).catch(() => false) ||
      await page.evaluate(() => !!document.querySelector('.dg-cell[data-key="J2"]')),
      'typing sales (any case) on Pipeline goes back to Scratch')
    ok(await selected() === 'J2,J3,J4,K2,K3,K4', `…and selects its range (${await selected()})`)

    // ---- a refused spelling says why
    await box.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('R1C1')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(100)
    const tip = await page.locator('.dx-nb-tip').textContent().catch(() => '')
    ok(/cell reference/i.test(tip), `R1C1 is refused with the reason ("${tip}")`)
    ok(!(await page.evaluate(() => 'R1C1' in (window.bento.doc.names ?? {}))), 'and nothing was defined')
    await page.keyboard.press('Escape')
    ok(await page.locator('.dx-nb-tip').count() === 0, 'Escape clears it')

    // a sheet without cells of its own to go to: the cursor would land on the sheet in view, and typing overwrite that
    await page.evaluate(() => window.bento.commit({ op: 'setSheet', id: 'pvt', sheet: { id: 'pvt', name: 'Piv', kind: 'pivot', pivot: { from: 'x', rows: [], cols: [], values: [] } } }))
    const stood = await cursor()
    await box.click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('Piv!B2'); await page.keyboard.press('Enter'); await page.waitForTimeout(150)
    ok(await page.locator('.dx-nb-tip').count() === 1 && await cursor() === stood, `a cell of a pivot is refused, and the cursor stays on ${stood} (on "${await cursor()}")`)
    await page.keyboard.press('Escape')
    // a word the sync layer refuses as any part of a key, and Excel's TRUE/FALSE
    for (const word of ['a.constructor', 'TRUE']) {
      await nameBox('J2:K4')
      await box.click()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.type(word)
      await page.keyboard.press('Enter')
      await page.waitForTimeout(100)
      const why = await page.locator('.dx-nb-tip').textContent().catch(() => '')
      ok(/reserved/i.test(why), `${word} is refused with the reason ("${why}")`)
      ok(!(await page.evaluate((w) => Object.keys(window.bento.doc.names ?? {}).some((k) => k.toLowerCase() === w.toLowerCase()), word)),
        `and ${word} was not defined`)
      await page.keyboard.press('Escape')
    }

    // ---- the Name Manager: rename, then delete
    await page.evaluate(() => {
      const names = { ...window.bento.doc.names, Rate: { v: 0.2, note: '<img src=x onerror="window.__pwned=1">' } }
      window.bento.commit({ op: 'setDocProps', props: { names } })
    })
    await page.locator('.dx-nb-trig').click()
    ok(await page.locator('.dx-nb-menu .dx-nb-name').allTextContents().then((a) => a.join(',')) === 'Rate,Sales',
      'the ▾ lists the names')
    await page.locator('.dx-nb-menu .dx-btn', { hasText: 'Name Manager' }).click()
    await page.waitForSelector('.dx-nm')
    const rows = await page.locator('.dx-nm-row').count()
    ok(rows === 2, `the Name Manager lists both names (${rows})`)
    ok(await page.locator('.dx-nm img').count() === 0 && await page.evaluate(() => !window.__pwned),
      'a note carrying markup is drawn as text')
    ok((await page.locator('.dx-nm-row', { hasText: 'Rate' }).textContent()).includes('<img'), '…visibly, as the characters it is')
    await page.locator('.dx-nm-filter').fill('sal')
    ok(await page.locator('.dx-nm-row').count() === 1, 'the filter narrows the list')
    await page.locator('.dx-nm-row', { hasText: 'Sales' }).click()
    ok(await page.locator('.dx-nm-ref').inputValue() === '=Scratch!$J$2:$K$4', 'Refers to reads =Scratch!$J$2:$K$4')
    await page.locator('.dx-nm-name').fill('Revenue')
    await page.locator('.dx-nm-save').click()
    await page.waitForTimeout(200)
    ok(await formula('M2') === '=SUM(Revenue)', `renaming in the manager rewrites the formula (${await formula('M2')})`)
    await page.locator('.dx-nm-name').fill('A1')
    await page.locator('.dx-nm-save').click()
    ok(/cell reference/i.test(await page.locator('.dx-nm-err').textContent()), 'a cell-shaped rename is refused in the manager too')
    await page.locator('.dx-about-actions .dx-btn', { hasText: 'Close' }).click()
    await nameBox('M2')
    ok(await shown('M2') === '21', `and the number is unchanged (got "${await shown('M2')}")`)

    // Ctrl+F3 is Excel's door to the manager
    await page.keyboard.press('Control+F3')
    await page.waitForSelector('.dx-nm')
    await page.locator('.dx-nm-row', { hasText: 'Revenue' }).click()
    await page.locator('.dx-nm-del').click()
    await page.waitForTimeout(200)
    ok(!(await page.evaluate(() => 'Revenue' in (window.bento.doc.names ?? {}))), 'Delete removes it')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(100)
    ok(await page.locator('.dx-about-back').count() === 0, 'Escape closes the manager')
    ok(await shown('M2') === '#NAME?', `and =SUM(Revenue) reads #NAME? (got "${await shown('M2')}")`)
    await page.keyboard.press('ControlOrMeta+z')
    await page.waitForTimeout(200)
    ok(await shown('M2') === '21', `undo brings the name and the number back (got "${await shown('M2')}")`)

    // ---- Create from selection (Ctrl+Shift+F3)
    await nameBox('J1')
    await page.keyboard.type('North'); await page.keyboard.press('Tab')
    await page.keyboard.type('South'); await page.keyboard.press('Enter')
    await nameBox('J1:K4')
    await page.keyboard.press('Control+Shift+F3')
    await page.waitForSelector('.dx-nm-create')
    ok(await page.locator('.dx-nm-create [data-edge="top"] input').isChecked(), 'Excel\'s guess: the top row holds the labels')
    await page.locator('.dx-nm-ok').click()
    await page.waitForTimeout(200)
    const made = await page.evaluate(() => ({ n: window.bento.doc.names?.North?.ref, s: window.bento.doc.names?.South?.ref }))
    ok(made.n === 'Scratch!$J$2:$J$4' && made.s === 'Scratch!$K$2:$K$4', `top row names each column below it (${JSON.stringify(made)})`)
    await nameBox('M3')
    await page.keyboard.type('=SUM(North)')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(200)
    ok(await shown('M3') === '9', `=SUM(North) reads 9 (got "${await shown('M3')}")`)

  } catch (e) {
    ok(false, `the Name Box flow ran to the end (stopped at: ${String(e?.message ?? e).split('\n')[0]})`)
  }
  ok(errors.length === 0, `no page errors (${errors.join(' | ')})`)
} finally {
  await browser.close()
}
console.log(failures === 0 ? `\nALL PASS (${checks} checks)` : `\n${failures} FAILURES of ${checks} checks`)
process.exit(failures ? 1 : 0)
