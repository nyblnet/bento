// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Custom number-format codes in the built shell: the cell panel's Custom…
// field, its live preview, and what the grid then PAINTS — text and colour.
//
//   npm run build:single --prefix dash && node scripts/test-dash-numfmt-browser.mjs
//
// node scripts/test-dash-numfmt.ts holds the Excel table; this proves the real
// panel reaches it. Measured, not read back: the painted cell's textContent
// and its COMPUTED colour, and the preview line while the code is still being
// typed (before anything is committed to the document).
import { NO_NET } from './lib/dash-no-net.mjs'
import { sampleShell } from './lib/dash-sample-shell.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = sampleShell(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href)
const SHOTS = process.env.SHOT_DIR

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const RED = 'rgb(255, 0, 0)'
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: NO_NET })
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(SHELL)
  await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
  await page.locator('.dx-tab', { hasText: 'Scratch' }).click()
  await page.waitForTimeout(300)
  ok(await page.evaluate(() => document.visibilityState) === 'visible', 'the page is visible (paint is not throttled)')

  const cellAt = (row, col) => page.locator(`.dg-row[data-row="${row}"] .dg-cell:not(.dg-gutter)`).nth(col)
  const painted = (row, col) => cellAt(row, col).evaluate((el) => {
    const v = el.querySelector('.dg-v') ?? el
    return { text: v.textContent, color: getComputedStyle(v).color }
  })
  const stored = (key) => page.evaluate((k) => {
    const s = window.bento.doc.sheets.find((x) => x.name === 'Scratch')
    return s.cells[k] ?? null
  }, key)
  const typeDown = async (row, col, list) => {
    await cellAt(row, col).click()
    for (const t of list) { await page.keyboard.type(t); await page.keyboard.press('Enter') }
    await page.waitForTimeout(250)
  }

  // ---- values in column F from row 3: a negative, a positive, a fraction, a duration
  await typeDown(2, 5, ['-1234.5', '1234.5', '2.3125', '1.5'])
  const plainColor = (await painted(3, 5)).color

  // ---- Custom… on F3, a code typed into the Pattern field
  const CODE = '#,##0.00;[Red](#,##0.00)'
  await cellAt(2, 5).click()
  await page.waitForTimeout(150)
  const fmtSelect = page.locator('.dp-panel select[data-dp-field="number-format"]').first()
  ok(await fmtSelect.count() === 1, 'the cell panel has a number-format control')
  ok(await fmtSelect.locator('option[value="custom"]').count() === 1, '…with a Custom… choice')
  await fmtSelect.selectOption('custom')
  await page.waitForTimeout(200)
  const pat = page.locator('.dp-panel input[data-dp-field="pattern"]').first()
  ok(await pat.count() === 1, 'Custom… reveals the Pattern field')
  ok(await pat.evaluate((el) => !!el.list && el.list.options.length >= 10), 'the field offers example codes')
  await pat.fill('')
  await pat.pressSequentially(CODE, { delay: 5 })
  const sample = page.locator('.dp-panel .dc-sample').first()
  const live = await sample.evaluate((el) => ({ text: el.textContent, color: getComputedStyle(el).color }))
  ok(live.text === '(1,234.50)', `the preview prints the negative section while the code is typed (got "${live.text}")`)
  ok(live.color === RED, `…in red (got ${live.color})`)
  ok((await stored('F3'))?.format !== CODE, 'nothing is committed until the field is left')
  await pat.press('Enter')
  await page.waitForTimeout(250)
  ok((await stored('F3'))?.format === CODE, `Enter stores the code on the cell (${JSON.stringify(await stored('F3'))})`)
  ok((await stored('F3'))?.v === -1234.5, 'and the value is untouched')

  const neg = await painted(2, 5)
  ok(neg.text === '(1,234.50)', `the grid paints the negative section (got "${neg.text}")`)
  ok(neg.color === RED, `in red, measured on the painted cell (got ${neg.color})`)

  // ---- the same code on a positive value: first section, no colour
  await page.evaluate((code) => {
    const s = window.bento.doc.sheets.find((x) => x.name === 'Scratch')
    window.bento.commit({ op: 'setCanvasCells', sheet: s.id, cells: {
      F4: { v: 1234.5, format: code },
      F5: { v: 2.3125, format: '# ??/16' },
      F6: { v: 1.5, format: '[h]:mm' },
      F7: { v: 'Ada', format: '0;-0;0;"Name: "@' },
      F8: { v: 1234567, format: '[Blue]0.0,,"M"' },
    } })
  }, CODE)
  await page.waitForTimeout(250)
  const pos = await painted(3, 5)
  ok(pos.text === '1,234.50', `a positive value takes the first section (got "${pos.text}")`)
  ok(pos.color === plainColor && pos.color !== RED, `and keeps the ordinary ink (got ${pos.color}, plain ${plainColor})`)
  ok((await painted(4, 5)).text === '2  5/16', `# ??/16 paints sixteenths (got "${(await painted(4, 5)).text}")`)
  ok((await painted(5, 5)).text === '36:00', `[h]:mm paints elapsed hours (got "${(await painted(5, 5)).text}")`)
  ok((await painted(6, 5)).text === 'Name: Ada', `a text section wraps text (got "${(await painted(6, 5)).text}")`)
  const m = await painted(7, 5)
  ok(m.text === '1.2M' && m.color === 'rgb(0, 0, 255)', `[Blue]0.0,,"M" paints 1.2M in blue (got "${m.text}" ${m.color})`)

  // ---- TEXT() in a formula: the same engine
  await typeDown(2, 6, ['=TEXT(F3,"#,##0.00;(#,##0.00)")', '=TEXT(F5,"# ?/8")', '=TEXT(1/3,"?/?")'])
  ok((await painted(2, 6)).text === '(1,234.50)', `TEXT() prints the negative section (got "${(await painted(2, 6)).text}")`)
  ok((await painted(3, 6)).text === '2 3/8', `TEXT() prints eighths (got "${(await painted(3, 6)).text}")`)
  ok((await painted(4, 6)).text === '1/3', `TEXT() prints a third (got "${(await painted(4, 6)).text}")`)

  // ---- untrusted: a colour that is not in the palette paints nothing new
  await page.evaluate(() => {
    const s = window.bento.doc.sheets.find((x) => x.name === 'Scratch')
    window.bento.commit({ op: 'setCanvasCells', sheet: s.id, cells: { F9: { v: 5, format: '[red;background:url(x)]0' } } })
  })
  await page.waitForTimeout(200)
  const bad = await cellAt(8, 5).evaluate((el) => ({ style: el.getAttribute('style'), bg: getComputedStyle(el).backgroundImage }))
  ok(!/url\(/.test(bad.style ?? '') && bad.bg === 'none', `a bracket that is not a colour never reaches the style (${bad.style})`)

  if (SHOTS) await page.screenshot({ path: `${SHOTS}/numfmt.png` })
  ok(errors.length === 0, `no page errors (${errors.join(' | ') || 'none'})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
