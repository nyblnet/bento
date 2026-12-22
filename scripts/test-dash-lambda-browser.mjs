// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// LET, LAMBDA, TEXTSPLIT and the array-shaping functions, TYPED into a
// spreadsheet cell of the built shell and read back off the painted grid.
//
//   npm run build:single --prefix dash && node scripts/test-dash-lambda-browser.mjs
//
// node scripts/test-dash-lambda.ts holds the full table of Excel's answers;
// this proves the real editor accepts what Excel accepts (an EMPTY argument,
// a LAMBDA called straight after itself — both used to be refused at entry as
// "cannot go there") and that a spilled answer is painted where Excel puts it,
// #N/A padding included.
import { sampleShell } from './lib/dash-sample-shell.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = sampleShell(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href)
const SHOTS = process.env.SHOT_DIR

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'en-US' })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(SHELL)
  await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
  await page.locator('.dx-tab', { hasText: 'Scratch' }).click()
  await page.waitForTimeout(300)
  const cellAt = (row, col) => page.locator(`.dg-row[data-row="${row}"] .dg-cell:not(.dg-gutter)`).nth(col)
  const textAt = (row, col) => cellAt(row, col).evaluate((el) => el.textContent.trim())
  const stored = (key) => page.evaluate((k) => {
    const s = window.bento.doc.sheets.find((x) => x.name === 'Scratch')
    return s.cells[k] ?? null
  }, key)

  // Columns E to H, rows 13 down, are empty on the starter's Scratch sheet.
  const typed = [
    // [row, col, formula, what Excel paints, as rows of text]
    [12, 6, '=LET(x,6,y,7,x*y)', [['42']]],
    [13, 6, '=LAMBDA(x,x+1)(2)', [['3']]],
    [14, 6, '=TEXTSPLIT("a,b;c",",",";")', [['a', 'b'], ['c', '#N/A']]],
    [16, 6, '=SEQUENCE(3,,5)', [['5'], ['6'], ['7']]],
    [19, 6, '=MAP(SEQUENCE(3),LAMBDA(v,v*v))', [['1'], ['4'], ['9']]],
    [12, 4, '=HSTACK(SEQUENCE(2),"x")', [['1', 'x'], ['2', '#N/A']]],
    [14, 4, '=TAKE(VSTACK(G17:G19,10),-2)', [['7'], ['10']]],
    [16, 4, '=TEXTAFTER("a-b-c","-",-1)', [['c']]],
    [17, 4, '=LAMBDA(x,x+1)', [['#CALC!']]],
  ]
  for (const [row, col, f] of typed) {
    await cellAt(row, col).click()
    await page.keyboard.type(f)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(60)
  }
  await page.waitForTimeout(300)
  ok(await page.locator('.dg-refuse-tip').count() === 0, 'none of them is refused at entry')
  const letters = 'ABCDEFGHIJKLMNOP'
  for (const [row, col, f, want] of typed) {
    const key = `${letters[col]}${row + 1}`
    const s = await stored(key)
    ok(s?.f === f, `${key} holds ${f} as typed (${JSON.stringify(s)})`)
    const got = []
    for (let r = 0; r < want.length; r++) {
      const line = []
      for (let c = 0; c < want[0].length; c++) line.push(await textAt(row + r, col + c))
      got.push(line)
    }
    ok(JSON.stringify(got) === JSON.stringify(want),
      `${f} paints ${want.map((l) => l.join(' ')).join(' / ')} (got ${got.map((l) => l.join(' ')).join(' / ')})`)
  }
  // the spill is computed, never stored: the padding cell holds nothing
  ok(await stored('H16') === null && await textAt(15, 7) === '#N/A',
    'TEXTSPLIT\'s #N/A pad is painted in H16 and is not written into the document')
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/lambda-arrays.png` })

  // An empty argument to an OLDER function is still refused: Excel reads
  // LEFT("abc",) as 0 characters (""), and dash would have read the default (1).
  await page.keyboard.press('Escape')
  await cellAt(22, 4).click()
  await page.keyboard.type('=LEFT("abc",)')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(200)
  const tip = await page.locator('.dg-refuse-tip').count()
  ok(tip > 0 && (await stored('E23')) === null,
    `=LEFT("abc",) is refused at entry and nothing is stored (tip shown: ${tip > 0}, E23: ${JSON.stringify(await stored('E23'))})`)
  await page.keyboard.press('Escape')

  ok(errors.length === 0, `no page errors (${errors.join(' | ') || 'none'})`)
} finally {
  await browser.close()
}
console.log(`\n${failures ? `${failures} FAILED` : `${checks}/${checks} checks passed`}`)
process.exit(failures ? 1 : 0)
