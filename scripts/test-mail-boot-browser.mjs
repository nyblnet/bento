// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail starts, and shows a hostile message safely: the quick check's one
// headless load for mail. Everything else about the reader, in two engines, is
// in test-mail-reader-browser.mjs (full tier).
//
//   npm run build:single --prefix mail && node scripts/test-mail-boot-browser.mjs
//
// Every request is aborted and recorded, and any is a failure.
//
// Then the bar, on the starter mailbox: the File menu on the wordmark, the
// shortcut sheet against the commands list, a single key doing what the sheet
// says, undo from the bar, Preferences on ⌘, and the title field.
import { summarize } from '../mail/src/mime.ts'
import { hostileRaw, greenPixels } from './lib/mail-hostile.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const requests = [], errors = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  await context.routeWebSocket(/.*/, (ws) => { requests.push(ws.url()); ws.close() })
  const p = await context.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  await p.evaluate((message) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    d.folders.find((f) => f.role === 'inbox').messages.push(message)
    window.bento.loadDoc(JSON.stringify(d))
  }, { id: 'm-hostile', raw: hostileRaw, sum: summarize(hostileRaw), flags: {}, labels: [], added: 1 })
  ok(await p.locator('.mv-row').count() === 1, 'the app starts and lists the message')
  await p.click('.mv-row')
  await p.frameLocator('iframe.m-frame').locator('text=Visible text of the message.').waitFor()
  const frame = await (await p.$('iframe.m-frame')).contentFrame()
  const sandbox = await p.evaluate(() => document.querySelector('iframe.m-frame').getAttribute('sandbox'))
  const hrefs = await frame.evaluate(() => [document.querySelectorAll('[href]').length, document.querySelectorAll('a[data-link]').length])
  ok(sandbox === '', `the message frame's sandbox is empty (${JSON.stringify(sandbox)})`)
  ok(hrefs[0] === 0 && hrefs[1] === 2, `no link in it has an href, and its two links are numbered instead (${hrefs})`)
  const green = await greenPixels(p, await p.locator('iframe.m-frame').screenshot())
  ok(green > 8000, `the message is really on screen (${green} pixels of its green block)`)
  await p.waitForTimeout(300)
  ok(requests.length === 0, `and nothing was requested (${JSON.stringify(requests)})`)
  ok(errors.length === 0 && await p.evaluate(() => typeof window.PWNED) === 'undefined', `nothing in it ran, and no page error (${JSON.stringify(errors)})`)

  // ── the bar. A missing control fails its row in seconds, not at the 30 s default.
  const q = await context.newPage()
  q.setDefaultTimeout(4000)
  try {
  q.on('pageerror', (e) => errors.push(e.message))
  await q.goto(SHELL)
  await q.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))
  await q.click('.m-logo')
  const fileRows = await q.locator('.mv-menu .mv-menu-label').allTextContents()
  ok(fileRows.some((r) => /\.mbox/.test(r) && /^Export/.test(r)) && fileRows.some((r) => /\.ics/.test(r) && /^Import/.test(r)) && fileRows.some((r) => /^About/.test(r)),
    `the wordmark opens the File menu: import, export .mbox, about (${JSON.stringify(fileRows)})`)
  await q.keyboard.press('Escape')
  ok(await q.locator('.mv-menu').count() === 0, 'Esc closes it')
  await q.keyboard.press('?')
  const sheet = await q.evaluate(() => [...document.querySelectorAll('.m-sheet-row .m-sheet-label')].map((n) => n.textContent))
  const keyed = await q.evaluate(() => window.bento.commands.all().filter((c) => c.keys?.length || c.shown).map((c) => c.label()))
  ok(keyed.length >= 25 && keyed.every((l) => sheet.includes(l)), `? opens the sheet, and it lists every keyed command (${keyed.length} commands, ${sheet.length} rows)`)
  ok(await q.locator('.m-sheet-op', { hasText: 'has:attachment' }).count() === 1, 'and the search words')
  await q.keyboard.press('Escape')
  ok(await q.locator('.m-sheet').count() === 0, 'Esc closes the sheet')
  ok(await q.locator('.m-bar button[aria-label^="Nothing to undo"]').isDisabled(), 'Undo is off with nothing to undo')
  const before = await q.locator('.mv-row').count()
  await q.keyboard.press('j')
  await q.keyboard.press('e')
  const after = await q.locator('.mv-row').count()
  ok(after === before - 1, `j then e archives the conversation under the cursor (${before} → ${after})`)
  const undo = q.locator('.m-history button').first()
  ok(await undo.isEnabled() && /Archive/.test(await undo.getAttribute('title')), `Undo turns on and names what it undoes (${await undo.getAttribute('title')})`)
  ok(await q.evaluate(() => document.querySelector('.m-dirty').classList.contains('on')), 'Save carries the unsaved dot')
  await undo.click()
  ok(await q.locator('.mv-row').count() === before, 'and the bar\'s Undo brings it back')
  await q.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
  ok(await q.locator('.m-prefs').count() === 1, '⌘, opens Preferences')
  const pick = await q.evaluate(() => document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark')
  await q.click(`.m-prefs [data-theme="${pick}"]`)
  ok(await q.evaluate(() => document.documentElement.dataset.theme) === pick, `and choosing ${pick} sets the theme`)
  await q.keyboard.press('Escape')
  await q.fill('.m-title', 'Case 2041')
  await q.keyboard.press('Enter')
  ok(await q.evaluate(() => window.bento.doc.title === 'Case 2041' && document.title.includes('Case 2041')), 'the title field renames the mailbox, and the tab follows')
  } catch (e) { ok(false, `the bar: ${String(e.message).split('\n')[0]}`) }
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
