// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Protected sheets and ranges in the built shell, driven by keyboard, mouse
// and a real paste event.
//
//   npm run build:single --prefix dash && node scripts/test-dash-protect-browser.mjs
//
// On the starter's Scratch spreadsheet: untick Locked on B2 in the panel,
// protect the sheet (Block edits) from the panel. Then
//   · typing into A1 is refused BEFORE the editor opens, with Excel's message;
//   · B2 (Unlocked) takes a typed value;
//   · a paste over A1:B2 is refused whole — B2 is not half-written;
//   · the tab wears a lock;
//   · switched to Show a warning, typing into A1 asks "You are trying to edit a
//     protected cell": Cancel leaves A1 alone, Edit anyway writes it;
//   · a protected RANGE added through Protect range… (warn) on an unprotected
//     sheet fences its cells and not their neighbours, and Show protected
//     ranges hatches exactly those cells;
//   · unprotecting lets A1 be typed again.
// node scripts/test-dash-protect.ts holds the op-by-op guard table; this row
// proves the real editor, paste, panel and dialogs reach it.
import { NO_NET } from './lib/dash-no-net.mjs'
import { sampleShell } from './lib/dash-sample-shell.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = sampleShell(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href)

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
  ok(await page.evaluate(() => document.visibilityState) === 'visible', 'the page is visible (rAF is not throttled)')

  await page.locator('.dx-tab', { hasText: 'Scratch' }).click()
  await page.waitForTimeout(300)
  const cellAt = (row, col) => page.locator(`.dg-row[data-row="${row}"] .dg-cell:not(.dg-gutter)`).nth(col)
  const stored = (key) => page.evaluate((k) => {
    const s = window.bento.doc.sheets.find((x) => x.name === 'Scratch')
    return s.cells[k] ?? null
  }, key)
  const scratch = () => page.evaluate(() => {
    const s = window.bento.doc.sheets.find((x) => x.name === 'Scratch')
    return { protect: s.protect ?? null, ranges: s.protectedRanges ?? null }
  })
  const dialog = () => page.locator('.dx-protect-dialog')
  const closeDialog = async () => {
    if (await dialog().count()) await page.keyboard.press('Escape')
    await page.waitForTimeout(100)
  }
  const typeInto = async (row, col, text) => {
    await cellAt(row, col).click()
    await page.keyboard.type(text)
    await page.waitForTimeout(50)
    // the editor may have been refused before it opened; Enter is harmless then
    if (!(await dialog().count())) await page.keyboard.press('Enter')
    await page.waitForTimeout(250)
  }

  // ---- set up: A1 holds a value; B2 Unlocked; the sheet protected (block)
  await typeInto(0, 0, 'Rate')
  const a1Before = await stored('A1')
  ok(a1Before?.v === 'Rate', `A1 typed before protection (${JSON.stringify(a1Before)})`)

  await cellAt(1, 1).click()
  await page.waitForTimeout(200)
  const lockedBox = page.locator('[data-dp-field="locked"]')
  ok(await lockedBox.count() === 1, 'the panel shows a Locked checkbox for the cell')
  ok(await lockedBox.isChecked(), 'Locked is ticked by default, as in Excel')
  await lockedBox.click()
  await page.waitForTimeout(200)
  ok((await stored('B2'))?.unlocked === true, `unticking Locked stores unlocked:true on B2 (${JSON.stringify(await stored('B2'))})`)

  await page.locator('[data-dp-field="protect-sheet"]').selectOption('block')
  await page.waitForTimeout(250)
  ok(JSON.stringify((await scratch()).protect) === '{"mode":"block"}', `Protect sheet ▸ Block edits stores protect (${JSON.stringify((await scratch()).protect)})`)
  ok(await page.locator('.dx-tab', { hasText: 'Scratch' }).locator('.dx-tab-lock').count() === 1, 'the Scratch tab wears a lock badge')
  ok(await page.locator('[data-dp-field="locked"]').isDisabled(), 'Locked is greyed while the sheet is protected')

  // ---- typing into A1 is refused, with the message
  await typeInto(0, 0, 'overwritten')
  ok(await dialog().count() === 1 && await dialog().getAttribute('data-protect') === 'block', 'typing into A1 opens the protected-sheet refusal')
  const msg = await dialog().textContent()
  ok(/The cell or chart you’re trying to change is on a protected sheet/.test(msg ?? ''), `with Excel's message ("${(msg ?? '').slice(0, 90)}…")`)
  ok(!/password/i.test(msg ?? ''), 'and no promise of a password')
  await closeDialog()
  ok(JSON.stringify(await stored('A1')) === JSON.stringify(a1Before), `A1 is unchanged (${JSON.stringify(await stored('A1'))})`)
  ok(await page.locator('.dg-editing').count() === 0, 'no editor was left open on A1')

  // ---- B2 accepts
  await typeInto(1, 1, '42')
  ok(await dialog().count() === 0, 'typing into Unlocked B2 raises nothing')
  const b2 = await stored('B2')
  ok(b2?.v === 42 && b2?.unlocked === true, `B2 took 42 and stayed unlocked (${JSON.stringify(b2)})`)

  // ---- a paste over A1:B2 is refused whole
  await cellAt(0, 0).click()
  await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.setData('text/plain', 'p1\tp2\np3\tp4')
    const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
    ;(document.activeElement ?? document).dispatchEvent(ev)
  })
  await page.waitForTimeout(300)
  ok(await dialog().count() === 1 && await dialog().getAttribute('data-protect') === 'block', 'a paste over A1:B2 is refused with the same message')
  await closeDialog()
  ok((await stored('A1'))?.v === 'Rate' && (await stored('B2'))?.v === 42 && (await stored('A2')) === null && (await stored('B1')) === null,
    `nothing of the paste landed — not even B2, the unlocked one (A1 ${JSON.stringify(await stored('A1'))}, B2 ${JSON.stringify(await stored('B2'))})`)

  // ---- Delete on A1 is refused too (clear goes through the same seam)
  await cellAt(0, 0).click()
  await page.keyboard.press('Delete')
  await page.waitForTimeout(250)
  ok(await dialog().count() === 1, 'Delete on a locked cell is refused')
  await closeDialog()
  ok((await stored('A1'))?.v === 'Rate', 'A1 survived Delete')

  // ---- warn mode: Cancel, then Edit anyway
  await cellAt(1, 1).click()
  await page.waitForTimeout(150)
  await page.locator('[data-dp-field="protect-sheet"]').selectOption('warn')
  await page.waitForTimeout(250)
  await typeInto(0, 0, 'warned')
  ok(await dialog().count() === 1 && await dialog().getAttribute('data-protect') === 'warn', 'in warn mode, typing into A1 asks first')
  ok(/You are trying to edit a protected cell/.test(await dialog().textContent() ?? ''), 'with "You are trying to edit a protected cell"')
  await dialog().locator('button', { hasText: 'Cancel' }).click()
  await page.waitForTimeout(200)
  ok((await stored('A1'))?.v === 'Rate', 'Cancel leaves A1 as it was')
  await typeInto(0, 0, 'warned')
  await dialog().locator('[data-protect-act="anyway"]').click()
  await page.waitForTimeout(250)
  ok((await stored('A1'))?.v === 'warned', `Edit anyway writes it (${JSON.stringify(await stored('A1'))})`)
  ok(await page.evaluate(() => window.bento.doc.sheets.find((x) => x.name === 'Scratch').cells.A1.v) === 'warned' &&
    await cellAt(0, 0).evaluate((el) => el.textContent.trim()) === 'warned', 'and the grid paints it')

  // ---- unprotect; then a protected RANGE through the dialog
  await cellAt(1, 1).click()
  await page.waitForTimeout(150)
  await page.locator('[data-dp-field="protect-sheet"]').selectOption('off')
  await page.waitForTimeout(250)
  ok((await scratch()).protect === null, 'Off removes protect from the sheet (no empty object left behind)')
  await typeInto(0, 0, 'free again')
  ok(await dialog().count() === 0 && (await stored('A1'))?.v === 'free again', 'unprotected: A1 types normally')

  // select D4:E5 and protect it
  await cellAt(3, 3).click()
  await cellAt(4, 4).click({ modifiers: ['Shift'] })
  await page.waitForTimeout(200)
  await page.locator('[data-protect-act="add-range"]').click()
  await page.waitForTimeout(150)
  ok(await page.locator('[data-protect-field="ref"]').inputValue() === 'D4:E5', 'Protect range… starts from the selection (D4:E5)')
  await page.locator('[data-protect-field="desc"]').fill('Inputs <b onmouseover=alert(1)>')
  await page.locator('[data-protect-act="save-range"]').click()
  await page.waitForTimeout(250)
  const ranges = (await scratch()).ranges
  ok(Array.isArray(ranges) && ranges.length === 1 && ranges[0].ref === 'D4:E5' && ranges[0].mode === 'warn',
    `the range is stored (${JSON.stringify(ranges)})`)
  ok(await page.locator('.dx-protect-range b').count() === 0, 'its description is drawn as text, never markup')
  ok(await page.locator('.dx-tab', { hasText: 'Scratch' }).locator('.dx-tab-lock').count() === 1, 'a sheet with a protected range wears the lock too')

  await typeInto(3, 4, 'x')
  ok(await dialog().count() === 1 && await dialog().getAttribute('data-protect') === 'warn', 'E4 inside the range warns')
  ok((await dialog().textContent()).includes('Inputs <b onmouseover=alert(1)>'), 'the warning names the range by its description, as text')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(150)
  ok((await stored('E4')) === null, 'dismissed: E4 not written')
  await typeInto(5, 4, 'y')
  ok(await dialog().count() === 0 && (await stored('E6'))?.v === 'y', 'E6, just outside, is free')

  // ---- Show protected ranges hatches exactly the fenced cells
  await page.locator('[data-dp-field="show-protected"]').check()
  await page.waitForTimeout(250)
  const hatched = await page.evaluate(() => [...document.querySelectorAll('.dx-grid .dg-cell.dx-protected')].map((e) => e.dataset.key).sort())
  ok(JSON.stringify(hatched) === '["D4","D5","E4","E5"]', `Show protected ranges hatches D4:E5 and nothing else (${JSON.stringify(hatched)})`)
  const img = await page.locator('.dg-cell[data-key="D4"]').evaluate((el) => getComputedStyle(el).backgroundImage)
  ok(/repeating-linear-gradient/.test(img), 'the hatch is a painted stripe')
  const box = await page.locator('.dg-cell[data-key="D4"]').boundingBox()
  ok(!!box && box.width > 10 && box.height > 10, 'on a visible cell')
  await page.locator('[data-dp-field="show-protected"]').uncheck()
  await page.waitForTimeout(200)
  ok(await page.locator('.dx-grid .dg-cell.dx-protected').count() === 0, 'and unticking takes it off')

  ok(errors.length === 0, `no page errors (${errors.join(' | ')})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
