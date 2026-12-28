// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// In-cell formula help in the built shell: the function list under the cell
// editor and the formula bar, the argument tooltip, F4, and that point mode and
// committing still work around them.
//
//   npm run build:single --prefix dash && node scripts/test-dash-fnassist-browser.mjs
//
// The text rules (which word, which argument, what F4 writes) are pinned in
// node by scripts/test-dash-fnhint.ts; this rig proves the real keyboard,
// mouse, caret and paint reach them:
//
//   · =SU in a Scratch cell drops a listbox under the cell with SUM, SUMIF,
//     SUMPRODUCT…, the editor names the highlighted row (aria-activedescendant),
//     ↓ moves it, Tab writes SUM( and keeps editing;
//   · the tooltip bolds number1, then number2 after a comma;
//   · F4 on E13 writes $E$13; a click on a cell after the comma still points;
//   · Enter commits and the cell computes; Escape closes the list and keeps
//     the edit, a second Escape cancels it;
//   · a substring-only list (=Total → SUBTOTAL) does not take Enter;
//   · a mouse click on a row inserts it; the formula bar has the same help;
//   · pointing at G10 with ↓ or a click (G10 is inside LOG10) opens no list,
//     so the arrows keep pointing and Enter commits the reference;
//   · the list follows the theme (surface token differs light vs dark).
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
  ok(await page.evaluate(() => document.visibilityState) === 'visible', 'the page is visible (rAF runs)')
  const cellAt = (row, col) => page.locator(`.dg-row[data-row="${row}"] .dg-cell:not(.dg-gutter)`).nth(col)
  await page.locator('.dx-tab', { hasText: 'Scratch' }).click()
  await page.waitForTimeout(300)
  const stored = (key) => page.evaluate((k) => {
    const s = window.bento.doc.sheets.find((x) => x.name === 'Scratch')
    return s.cells[k] ?? null
  }, key)
  const editorText = () => page.evaluate(() => document.querySelector('.dg-editing')?.textContent ?? null)
  const listState = () => page.evaluate(() => {
    const l = [...document.querySelectorAll('.dx-ac')].find((x) => !x.hidden)
    const ed = document.querySelector('.dg-editing') ?? document.activeElement
    const act = ed?.getAttribute('aria-activedescendant')
    return {
      open: !!l,
      role: l?.getAttribute('role') ?? null,
      items: l ? [...l.querySelectorAll('.dx-ac-item')].map((x) => x.dataset.fn) : [],
      active: act ? document.getElementById(act)?.dataset.fn ?? '?' : null,
      controls: ed?.getAttribute('aria-controls') === l?.id,
    }
  })
  const tipState = () => page.evaluate(() => {
    const tip = [...document.querySelectorAll('.dx-ac-tip')].find((x) => !x.hidden)
    return tip ? { text: tip.textContent, bold: tip.querySelector('b')?.textContent ?? null } : null
  })

  // ---- two values to sum: E13 = 5, E14 = 7
  await cellAt(12, 4).click()
  await page.keyboard.type('5'); await page.keyboard.press('Enter')
  await page.keyboard.type('7'); await page.keyboard.press('Enter')
  await page.waitForTimeout(100)
  // the cursor is on E15 now
  await page.keyboard.type('=SU')
  await page.waitForTimeout(50)
  let L = await listState()
  ok(L.open && L.role === 'listbox', `=SU opens a listbox (${JSON.stringify(L.items.slice(0, 8))})`)
  ok(['SUM', 'SUMIF', 'SUMPRODUCT'].every((n) => L.items.includes(n)), 'it lists SUM, SUMIF and SUMPRODUCT')
  ok(L.active === L.items[0] && L.controls, `the editor's aria-activedescendant names the first row (${L.active}) and aria-controls the list`)
  // geometry: under the editing cell
  const geo = await page.evaluate(() => {
    const e = document.querySelector('.dg-editing').getBoundingClientRect()
    const l = [...document.querySelectorAll('.dx-ac')].find((x) => !x.hidden).getBoundingClientRect()
    return { eb: e.bottom, el: e.left, lt: l.top, ll: l.left, lh: l.height }
  })
  ok(geo.lt >= geo.eb - 1 && geo.lt <= geo.eb + 8 && Math.abs(geo.ll - geo.el) < 2 && geo.lh > 40,
    `the list sits under the cell (cell bottom ${geo.eb}, list top ${geo.lt}, height ${geo.lh})`)
  await page.keyboard.press('ArrowDown')
  L = await listState()
  ok(L.active === L.items[1], `↓ moves the highlight to the second row (${L.active})`)
  ok(await editorText() === '=SU', '…and leaves the text and the edit alone')
  await page.keyboard.type('M')
  await page.waitForTimeout(50)
  L = await listState()
  ok(L.items[0] === 'SUM' && L.active === 'SUM', `=SUM highlights SUM first (${L.active})`)
  await page.keyboard.press('Tab')
  await page.waitForTimeout(50)
  ok(await editorText() === '=SUM(', `Tab writes SUM( and keeps editing (${await editorText()})`)
  ok(!(await listState()).open, 'the list closes')
  let T = await tipState()
  ok(T?.text === 'SUM(number1, [number2], …)' && T?.bold === 'number1', `the tooltip shows the signature with number1 bold (${JSON.stringify(T)})`)
  const pointerNone = await page.evaluate(() => getComputedStyle(document.querySelector('.dx-ac-tip')).pointerEvents)
  ok(pointerNone === 'none', 'the tooltip never takes a click (point mode reaches the cells under it)')

  await page.keyboard.type('E13')
  await page.keyboard.press('F4')
  await page.waitForTimeout(50)
  ok(await editorText() === '=SUM($E$13', `F4 makes E13 absolute (${await editorText()})`)
  await page.keyboard.press('F4')
  ok(await editorText() === '=SUM(E$13', `F4 again: E$13 (${await editorText()})`)
  await page.keyboard.press('F4'); await page.keyboard.press('F4')
  ok(await editorText() === '=SUM(E13', `two more: back to E13 (${await editorText()})`)
  await page.keyboard.press('F4')
  await page.keyboard.type(',')
  await page.waitForTimeout(50)
  T = await tipState()
  ok(T?.bold === 'number2', `after a comma the tooltip bolds number2 (${JSON.stringify(T)})`)
  // point mode: click E14, the address goes in
  await cellAt(13, 4).click()
  await page.waitForTimeout(50)
  ok(await editorText() === '=SUM($E$13,E14', `clicking E14 still points (${await editorText()})`)
  await page.keyboard.type(')')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(200)
  ok(await page.evaluate(() => !document.querySelector('.dg-editing')), 'Enter commits')
  ok((await stored('E15'))?.f === '=SUM($E$13,E14)', `the formula is stored (${JSON.stringify(await stored('E15'))})`)
  const shown = (await cellAt(14, 4).textContent()).trim()
  ok(shown === '12', `the cell computes 12 (got "${shown}")`)
  ok(await page.evaluate(() => [...document.querySelectorAll('.dx-ac, .dx-ac-tip')].every((x) => x.hidden)), 'list and tooltip are gone after the commit')

  // ---- Escape closes the list, keeps the edit; a second Escape cancels
  await cellAt(15, 4).click()
  await page.keyboard.type('=VL')
  ok((await listState()).open, '=VL opens the list')
  await page.keyboard.press('Escape')
  ok(!(await listState()).open && await editorText() === '=VL', 'Escape closes the list and the edit stays open')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(100)
  ok(await page.evaluate(() => !document.querySelector('.dg-editing')) && (await stored('E16')) === null, 'a second Escape cancels the edit; nothing written')

  // ---- substring-only: nothing highlighted, Enter commits what was typed
  await cellAt(15, 4).click()
  await page.keyboard.type('=Total')
  L = await listState()
  ok(L.open && L.items.includes('SUBTOTAL') && L.active === null, `=Total lists SUBTOTAL with nothing highlighted (${JSON.stringify(L)})`)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(200)
  const k16 = await stored('E16')
  ok(k16?.f === '=Total', `Enter is the edit's, not the list's: =Total is committed as typed, no SUBTOTAL( (${JSON.stringify(k16)})`)

  // ---- a mouse click on a row inserts it, the editor keeps focus
  await cellAt(16, 4).click()
  await page.keyboard.type('=AVERAGEI')
  await page.locator('.dx-ac:not([hidden]) .dx-ac-item[data-fn="AVERAGEIF"]').click()
  await page.waitForTimeout(50)
  ok(await editorText() === '=AVERAGEIF(', `clicking AVERAGEIF writes it (${await editorText()})`)
  T = await tipState()
  ok(T?.bold === 'range', `…and the tooltip shows its first argument (${JSON.stringify(T)})`)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(100)

  // ---- the formula bar
  await cellAt(17, 4).click()
  const fx = page.locator('.dx-fx-input')
  await fx.click()
  await fx.fill('')
  await page.keyboard.type('=ROU')
  await page.waitForTimeout(50)
  L = await listState()
  ok(L.open && L.items[0] === 'ROUND' && L.active === 'ROUND', `the formula bar: =ROU lists ROUND first (${JSON.stringify(L.items)})`)
  const fgeo = await page.evaluate(() => {
    const e = document.querySelector('.dx-fx-input').getBoundingClientRect()
    const l = [...document.querySelectorAll('.dx-ac')].find((x) => !x.hidden).getBoundingClientRect()
    return { eb: e.bottom, lt: l.top }
  })
  ok(fgeo.lt >= fgeo.eb - 1 && fgeo.lt <= fgeo.eb + 8, `…under the bar (bar bottom ${fgeo.eb}, list top ${fgeo.lt})`)
  await page.keyboard.press('Tab')
  ok(await fx.inputValue() === '=ROUND(', `Tab writes ROUND( in the bar (${await fx.inputValue()})`)
  ok(await page.evaluate(() => document.activeElement === document.querySelector('.dx-fx-input')), 'focus stays in the bar')
  await page.keyboard.type('E13,')
  T = await tipState()
  ok(T?.bold === 'num_digits', `the bar's tooltip bolds num_digits after the comma (${JSON.stringify(T)})`)
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('F4')
  ok(await fx.inputValue() === '=ROUND($E$13,', `F4 in the bar (${await fx.inputValue()})`)
  await page.keyboard.press('End')
  await page.keyboard.type('0)')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(200)
  ok((await stored('E18'))?.f === '=ROUND($E$13,0)', `the bar commits the formula (${JSON.stringify(await stored('E18'))})`)
  ok((await cellAt(17, 4).textContent()).trim() === '5', 'and the cell computes 5')

  // ---- pointing at an address that spells part of a function name. G1, G10,
  // OG1 and OG10 are all inside LOG10; a list opened over the pointed address
  // used to take the next ↓ away from the pointer (and Enter/Tab then wrote
  // LOG10( over the reference).
  await cellAt(7, 6).click()                      // G8
  await page.keyboard.type('=SUM(')
  await page.waitForTimeout(50)
  for (let i = 0; i < 4; i++) { await page.keyboard.press('ArrowDown'); await page.waitForTimeout(30) }
  await page.waitForTimeout(50)
  ok(await editorText() === '=SUM(G12', `↓ ×4 from G8 points through G10 to G12 (${await editorText()})`)
  ok(!(await listState()).open, 'no function list opened over the pointed G10/G11/G12')
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp')
  await page.waitForTimeout(50)
  ok(await editorText() === '=SUM(G10' && !(await listState()).open, `↑ ×2 back to G10, still no list (${await editorText()})`)
  await page.keyboard.type(')')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(200)
  ok((await stored('G8'))?.f === '=SUM(G10)', `Enter commits the pointed G10, not LOG10( (${JSON.stringify(await stored('G8'))})`)
  // the mouse: click G10 while pointing
  await cellAt(8, 6).click()                      // G9
  await page.keyboard.type('=SUM(')
  await cellAt(9, 6).click()                      // G10
  await page.waitForTimeout(100)
  ok(await editorText() === '=SUM(G10' && !(await listState()).open, `clicking G10 points it with no list (${await editorText()})`)
  await page.keyboard.press('ArrowDown')
  await page.waitForTimeout(50)
  ok(await editorText() === '=SUM(G11', `…and ↓ keeps pointing (${await editorText()})`)
  await page.keyboard.press('Escape'); await page.waitForTimeout(100)
  // typing a name that LOOKS like an address still offers the list (LOG1 → LOG10)
  await cellAt(8, 6).click()
  await page.keyboard.type('=LOG1')
  await page.waitForTimeout(50)
  L = await listState()
  ok(L.open && L.items.includes('LOG10'), `typing =LOG1 still offers LOG10 (${JSON.stringify(L.items)})`)
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.waitForTimeout(100)

  // ---- theme: the list is drawn from tokens
  await cellAt(18, 4).click()
  await page.keyboard.type('=MA')
  const light = await page.evaluate(() => getComputedStyle([...document.querySelectorAll('.dx-ac')].find((x) => !x.hidden)).backgroundColor)
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  const dark = await page.evaluate(() => getComputedStyle([...document.querySelectorAll('.dx-ac')].find((x) => !x.hidden)).backgroundColor)
  ok(light !== dark && dark !== 'rgba(0, 0, 0, 0)', `the list follows the theme (light ${light}, dark ${dark})`)
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'))
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape')

  ok(errors.length === 0, `no page errors (${errors.join(' | ')})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
