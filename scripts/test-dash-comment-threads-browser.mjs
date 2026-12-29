// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Threaded comments, driven like a person in the packaged document.
//
//   npm run build:single --prefix dash && node scripts/test-dash-comment-threads-browser.mjs
//
// In headless Chromium against dist-single/Bento_Dash.bento.html:
//   1. Ctrl+Alt+M on a cell opens the composer; the comment lands on that cell.
//   2. Shift+F2 (Excel's key) on the same cell OPENS that thread rather than
//      starting a second one.
//   3. Typing "@Bo" in the reply box shows a picker of names this workbook
//      knows (an author from the file); Enter inserts it; the reply records the
//      mention and renders it as a chip. A HOSTILE author name in the file is
//      offered as text and never becomes an element.
//   4. Edit your own comment: "(edited)" appears and the file says so.
//   5. Resolve; the Comments panel filtered to Open hides the thread, All and
//      Resolved show it; reopen from the panel and Open shows it again.
//   6. Escape closes the thread popover, and then the panel.
import { NO_NET } from './lib/dash-no-net.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

// DASH_SHELL=<path> runs it against another build (the fails-on-old-code check).
const SHELL = process.env.DASH_SHELL
  ? new URL(`file://${process.env.DASH_SHELL}`).href
  : new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: NO_NET })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.goto(SHELL)
await page.waitForFunction(() => window.bento && window.bento.doc, null, { timeout: 20000 })

const HOSTILE = '<img src=x onerror="window.__xss=1">Eve'
// Fixture: the starter workbook, its first sheet carrying one sheet-level
// thread whose authors are a plain name and a hostile one.
const sheetId = await page.evaluate((hostile) => {
  const doc = JSON.parse(JSON.stringify(window.bento.doc))
  const sh = doc.sheets.find((s) => s.kind === 'table')
  sh.comments = [{
    id: 'cmt-seed', anchor: { kind: 'sheet' }, author: 'Bob Stone', at: '2026-01-02T00:00:00Z',
    text: 'Seeded thread', replies: [{ id: 'cmt-seedr', author: hostile, at: '2026-01-03T00:00:00Z', text: 'hi' }],
  }]
  window.bento.loadDoc(JSON.stringify(doc))
  return sh.id
}, HOSTILE)
await page.waitForTimeout(300)

const threads = () => page.evaluate((id) => {
  const sh = window.bento.doc.sheets.find((s) => s.id === id)
  return JSON.parse(JSON.stringify(sh.comments ?? []))
}, sheetId)

const cell = page.locator('.dg-row[data-row="1"] .dg-cell:not(.dg-gutter)').nth(1)
await cell.click()
await page.waitForTimeout(150)

// 1. Ctrl+Alt+M → composer
await page.keyboard.press('Control+Alt+KeyM')
await page.waitForTimeout(150)
ok(await page.locator('.dxc-pop textarea.dxc-text').count() === 1, 'Ctrl+Alt+M opens the composer')
await page.locator('.dxc-pop .dxc-who input').fill('Ann')
await page.locator('.dxc-pop textarea.dxc-text').fill('Is this right?')
await page.locator('.dxc-pop .dxc-primary').click()
await page.waitForTimeout(150)
let list = await threads()
const mine = list.find((c) => c.text === 'Is this right?')
ok(!!mine && mine.anchor.kind === 'cell' && mine.author === 'Ann', 'the comment lands on the selected cell, signed Ann')
ok(await page.locator('.dxc-pop').count() === 0, 'and the composer closes')

// 2. Shift+F2 → the SAME thread opens
await cell.click()
await page.waitForTimeout(150)
await page.keyboard.press('Shift+F2')
await page.waitForTimeout(150)
ok(await page.locator(`.dxc-pop[data-thread="${mine?.id}"]`).count() === 1,
  'Shift+F2 on a commented cell opens its thread, not a second composer')
ok(await page.evaluate(() => !document.querySelector('.dg-editing')),
  'and does not start editing the cell (F2 alone would)')

// 3. @ picker
const reply = page.locator('.dxc-pop textarea.dxc-text').last()
await reply.click()
await reply.pressSequentially('Thanks @Bo')
await page.waitForTimeout(100)
const opts = await page.locator('.dxc-pop .dxc-mention:not([hidden]) .dxc-mopt').allTextContents()
ok(opts.includes('Bob Stone'), `typing "@Bo" offers a known author (${JSON.stringify(opts)})`)
await reply.fill('')
await reply.pressSequentially('@<im')
await page.waitForTimeout(100)
const hostileOpts = await page.locator('.dxc-pop .dxc-mention:not([hidden]) .dxc-mopt').allTextContents()
ok(hostileOpts.includes(HOSTILE), 'a hostile author name is offered as plain TEXT')
ok(await page.evaluate(() => !document.querySelector('.dxc-pop img, .dxc-panel img') && window.__xss === undefined),
  '…and never becomes an element')
await reply.fill('')
await reply.pressSequentially('Thanks @Bo')
await page.waitForTimeout(100)
await page.keyboard.press('Enter')
await page.waitForTimeout(50)
ok(await reply.inputValue() === 'Thanks @Bob Stone ', 'Enter inserts the picked name')
// Escape while the picker is open closes the PICKER, not the thread
await reply.pressSequentially('@Bo')
await page.waitForTimeout(80)
await page.keyboard.press('Escape')
await page.waitForTimeout(50)
ok(await page.locator('.dxc-pop').count() === 1 && await page.locator('.dxc-pop .dxc-mention:not([hidden])').count() === 0,
  'Escape with the picker open closes the picker and keeps the thread')
await reply.fill('Thanks @Bob Stone ')
await page.locator('.dxc-pop .dxc-foot .dxc-primary').click()
await page.waitForTimeout(150)
list = await threads()
const t1 = list.find((c) => c.id === mine.id)
ok(t1.replies?.length === 1 && JSON.stringify(t1.replies[0].mentions) === '["Bob Stone"]',
  'the reply lands and records whom it mentions')
ok(await page.locator(`.dxc-pop[data-thread="${mine.id}"] .dxc-chip`).allTextContents()
  .then((xs) => xs.includes('@Bob Stone')), 'the thread stays open and the mention renders as a chip')

// 4. edit own comment
await page.locator(`.dxc-pop[data-thread="${mine.id}"] .dxc-entry`).first().locator('.dxc-link', { hasText: /./ }).first().click()
await page.waitForTimeout(80)
await page.locator('.dxc-pop textarea.dxc-edit').fill('Is this right? Check Q3.')
await page.locator('.dxc-pop .dxc-entry .dxc-primary').click()
await page.waitForTimeout(150)
list = await threads()
ok(list.find((c) => c.id === mine.id).text === 'Is this right? Check Q3.' && typeof list.find((c) => c.id === mine.id).edited === 'string',
  'editing your own comment rewrites it and stamps `edited` in the file')
ok(await page.locator('.dxc-pop .dxc-edited').count() >= 1, '"(edited)" shows on it')
ok(await page.locator(`.dxc-pop .dxc-entry[data-reply="cmt-seedr"] .dxc-tools`).count() === 0,
  'someone else\'s entry offers no Edit/Delete')

// 5. resolve, then the panel filters
await page.locator('.dxc-pop .dxc-foot .dxc-btn', { hasText: /^Resolve$/ }).click()
await page.waitForTimeout(150)
list = await threads()
ok(list.find((c) => c.id === mine.id).resolved === true && list.find((c) => c.id === mine.id).resolvedBy === 'Ann',
  'Resolve marks it resolved, by Ann')
await page.keyboard.press('Escape')
await page.waitForTimeout(80)
ok(await page.locator('.dxc-pop').count() === 0, 'Escape closes the thread popover')

await page.locator('.dxc-pill').click()
await page.waitForTimeout(150)
const panel = page.locator('.dxc-panel')
const box = await panel.boundingBox()
ok(!!box && box.width > 200 && box.height > 200, `the Comments panel opens (${box && Math.round(box.width)}×${box && Math.round(box.height)})`)
const inPanel = () => page.locator(`.dxc-panel .dxc-pitem[data-thread="${mine.id}"]`).count()
ok(await page.locator('.dxc-panel .dxc-pstatus').inputValue() === 'open', 'the panel starts on Open')
ok(await inPanel() === 0, 'filtered to Open, the resolved thread is hidden')
ok(await page.locator('.dxc-panel .dxc-pitem[data-thread="cmt-seed"]').count() === 1, '…while the open one is listed')
await page.locator('.dxc-panel .dxc-pstatus').selectOption('all')
await page.waitForTimeout(80)
ok(await inPanel() === 1, 'All shows it')
await page.locator('.dxc-panel .dxc-pstatus').selectOption('resolved')
await page.waitForTimeout(80)
ok(await inPanel() === 1 && await page.locator('.dxc-panel .dxc-pitem[data-thread="cmt-seed"]').count() === 0,
  'Resolved shows only it')
ok(await page.evaluate(() => !document.querySelector('.dxc-panel img') && window.__xss === undefined),
  'no hostile name became an element in the panel')

// reopen from the panel
await page.locator(`.dxc-panel .dxc-pitem[data-thread="${mine.id}"]`).click()
await page.waitForTimeout(200)
ok(await page.locator(`.dxc-pop[data-thread="${mine.id}"]`).count() === 1, 'a panel row opens its thread')
ok(await page.locator('.dxc-pop').evaluate((el) => el.textContent.includes('Resolved by Ann')), 'which says who resolved it')
await page.locator('.dxc-pop .dxc-foot .dxc-btn', { hasText: /^Reopen$/ }).click()
await page.waitForTimeout(150)
list = await threads()
const re = list.find((c) => c.id === mine.id)
ok(!('resolved' in re) && !('resolvedBy' in re) && !('resolvedAt' in re), 'Reopen removes every resolution key')
await page.locator('.dxc-panel .dxc-pstatus').selectOption('open')
await page.waitForTimeout(80)
ok(await inPanel() === 1, 'and Open lists it again')

// 6. Escape closes the popover, then the panel
await page.keyboard.press('Escape')
await page.waitForTimeout(60)
await page.locator('.dxc-panel').focus()
await page.keyboard.press('Escape')
await page.waitForTimeout(60)
ok(await page.locator('.dxc-panel').count() === 0, 'Escape closes the panel')

// 7. AltGr+M types µ on a German keyboard, and Windows reports AltGr as
// Ctrl+Alt. A trusted keydown, then the character ONLY if the page let the key
// through — which is what the browser does on Windows; on Linux it will not
// insert text for Ctrl+Alt by itself, whatever the page says.
{
  const cdp = await page.context().newCDPSession(page)
  const altgr = async (key, code) => {
    const base = { modifiers: 3 /* Alt|Ctrl */, key, code, windowsVirtualKeyCode: 77 }
    await page.evaluate(() => { window.__down = null; addEventListener('keydown', (e) => { queueMicrotask(() => setTimeout(() => { window.__down = e.defaultPrevented }, 0)) }, { capture: true, once: true }) })
    await cdp.send('Input.dispatchKeyEvent', { ...base, type: 'rawKeyDown' })
    await page.waitForTimeout(40)
    if (await page.evaluate(() => window.__down) === false) await cdp.send('Input.dispatchKeyEvent', { type: 'char', text: key, key })
    await cdp.send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' })
    await page.waitForTimeout(80)
  }
  const pops = () => page.locator('.dxc-pop').count()
  const title = page.locator('input.dx-title')
  await title.click(); await page.keyboard.press('End')
  await altgr('µ', 'KeyM')
  ok((await title.inputValue()).endsWith('µ') && await pops() === 0, `µ goes into the title, and no comment opens (${await title.inputValue()})`)
  await page.keyboard.press('Escape')
  const cell = page.locator('.dg-sizer .dg-row[data-row="1"] .dg-cell[data-ci="0"]')
  await cell.click(); await page.keyboard.press('F2'); await page.waitForTimeout(80)
  await altgr('µ', 'KeyM')
  const inCell = await page.evaluate(() => document.activeElement?.classList.contains('dg-editing') ? document.activeElement.textContent : null)
  ok(inCell !== null && inCell.includes('µ') && await pops() === 0, `µ goes into a cell being edited, which stays open (${inCell})`)
  await page.keyboard.press('Escape')
  await altgr('m', 'KeyM')
  ok(await pops() === 1, 'control: Ctrl+Alt+M still opens a comment')
  await page.keyboard.press('Escape')
  await page.evaluate(() => document.querySelector('.dg-cursor').dispatchEvent(new KeyboardEvent('keydown', { key: 'µ', code: 'KeyM', metaKey: true, altKey: true, bubbles: true, cancelable: true })))
  await page.waitForTimeout(80)
  ok(await pops() === 1, 'control: ⌘⌥M opens one on a Mac, where the key reads µ')
  await page.keyboard.press('Escape')
}

ok(errors.length === 0, `no page errors (${errors.join(' | ')})`)
await browser.close()
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
