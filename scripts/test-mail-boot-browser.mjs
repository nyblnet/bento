// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail starts, and shows a hostile message safely: the quick check's one
// headless load for mail. Everything else about the reader, in two engines, is
// in test-mail-reader-browser.mjs (full tier).
//
//   npm run build:single --prefix mail && node scripts/test-mail-boot-browser.mjs
//
// Every request is aborted and recorded, and any is a failure.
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
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
