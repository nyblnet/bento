// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail warns about a message that is not who it says it is, calmly, in
// words, and only then.
//
//   npm run build:single --prefix mail && node scripts/test-mail-trust-browser.mjs
//
// Loads the BUILT shell with a document of five messages and opens each from
// the keyboard (j to the row, Enter):
//
//   1. a message whose name says PayPal from another domain, with a link whose
//      text is https://www.paypal.com: the banner says why in plain words, the
//      link is flagged in the numbered list, and Details lists the results
//      "as reported by" the receiving server;
//   2. a clean newsletter (Gmail's header layout, all pass, a footer through a
//      click counter): NO banner;
//   3. a plain-text message from a domain that looks like one the viewer has
//      written to (Sent): the banner names both;
//   4. the correspondent's real message: NO banner, and "Check sender" says
//      the absence of results is not a warning;
//   5. hostile header text (markup in the display name and in the authserv-id):
//      the banner and Details show it as TEXT, no element is made from it, and
//      nothing runs.
//
// The rules themselves are in scripts/test-mail-trust.ts (fast). Every http(s)
// request is aborted and recorded: none is expected.
import { summarize } from '../mail/src/mime.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href

let n = 0
const stored = (raw, flags = { seen: true }) => ({ id: `m-${++n}`, raw, sum: summarize(raw), flags, labels: [], added: 1 })
const msg = (head, type, body, day) => [
  ...head, 'To: you@example.com', `Date: ${day} Nov 2026 10:00:00 +0000`, `Message-ID: <t${n}-${day}@x.example>`,
  'MIME-Version: 1.0', `Content-Type: ${type}; charset=utf-8`, '', body, '',
].join('\r\n')

const SPOOF = 'Your account is on hold'
const NEWS = 'This week at the shop'
const LOOK = 'Invoice for November'
const REAL = 'Lunch on Friday?'
const HOSTILE = 'Hostile headers'
const MARKUP_NAME = '<img src=x onerror="window.PWNED=1">PayPal <b>Billing</b>'
const MARKUP_BY = '<i>mx</i>.evil'

const inbox = [
  stored(msg([
    'Authentication-Results: mx.receiver.example; spf=pass smtp.mailfrom=paypal-secure-login.example; dkim=pass header.d=paypal-secure-login.example; dmarc=pass header.from=paypal-secure-login.example',
    'From: "PayPal" <service@paypal-secure-login.example>', `Subject: ${SPOOF}`,
  ], 'text/html',
  '<p>Please confirm your details.</p><p><a href="https://paypal-secure-login.example/signin">https://www.paypal.com/signin</a></p><p><a href="https://paypal-secure-login.example/help">Help</a></p>', 20)),
  stored(msg([
    'Delivered-To: you@example.com',
    'Received: by 2002:a05:7300:1234:b0:12a:3456:7890 with SMTP id x; Sat, 21 Nov 2026 02:00:00 -0800',
    'Received: from mail.shop.example (mail.shop.example. [198.51.100.7]) by mx.google.com with ESMTPS id y',
    'Authentication-Results: mx.google.com; dkim=pass header.i=@shop.example; spf=pass smtp.mailfrom=bounce@shop.example; dmarc=pass header.from=shop.example',
    'From: Shop Weekly <news@shop.example>', `Subject: ${NEWS}`,
  ], 'text/html', '<p>New in this week.</p><p><a href="https://click.mailer.example/u/1">View in browser</a> - <a href="https://click.mailer.example/u/2">shop.example</a></p>', 21)),
  stored(msg(['From: Ana Lima <ana@ana-studi0.org>', `Subject: ${LOOK}`], 'text/plain', 'Please pay the attached invoice today.', 22)),
  stored(msg(['From: Ana Lima <ana@ana-studio.org>', `Subject: ${REAL}`], 'text/plain', 'Lunch on Friday? The usual place.', 23)),
  stored(msg([
    `Authentication-Results: ${MARKUP_BY}; dmarc=fail header.from=evil.example`,
    `From: "${MARKUP_NAME.replace(/"/g, '\\"')}" <billing@evil.example>`, `Subject: ${HOSTILE}`,
  ], 'text/plain', 'Pay now.', 24)),
]
const sent = [stored(msg(['From: You <you@example.com>', 'Subject: Re: the studio'], 'text/plain', 'Thanks!', 10)
  .replace('To: you@example.com', 'To: Ana Lima <ana@ana-studio.org>'))]

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const p = await context.newPage()
  const errors = []
  const requests = []
  p.on('pageerror', (e) => errors.push(e.message))
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  await p.evaluate(({ inbox, sent }) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    for (const c of d.calendars) c.events = []
    d.folders.find((f) => f.role === 'inbox').messages.push(...inbox)
    d.folders.find((f) => f.role === 'sent').messages.push(...sent)
    window.bento.loadDoc(JSON.stringify(d))
  }, { inbox, sent })
  await p.waitForSelector('.mv-row')
  ok(await p.locator('.mv-row').count() === 5, 'the document loads with its five conversations')
  ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the page is visible')

  // From the keyboard: Escape out of the reader, j until the row, Enter.
  const open = async (subject) => {
    await p.keyboard.press('Escape')
    await p.locator('body').evaluate((b) => { if (document.activeElement && document.activeElement !== b) document.activeElement.blur() })
    for (let i = 0; i < 12; i++) {
      const at = await p.evaluate((subj) => {
        const rows = [...document.querySelectorAll('.mv-row')]
        return { cur: rows.findIndex((r) => r.classList.contains('mv-cursor')), want: rows.findIndex((r) => r.textContent.includes(subj)) }
      }, subject)
      if (at.cur === at.want) break
      await p.keyboard.press(at.cur < at.want ? 'j' : 'k')
    }
    await p.keyboard.press('Enter')
    await p.locator('.mv-read-head, .mv-thread').first().waitFor()
    await p.waitForFunction((s) => document.querySelector('.mv-read-scroll')?.textContent?.includes(s) || document.querySelector('.mv-thread .mv-msg') !== null, subject)
    await p.waitForTimeout(150)
  }
  // reads that do not wait, so on a build without the banner every row reports
  const has = async (sel) => (await p.locator(sel).count()) > 0
  const txt = async (sel) => (await p.locator(sel).allTextContents())[0] ?? ''
  const banner = () => p.locator('.mv-thread .mv-trust')

  // 1. the spoof
  await open(SPOOF)
  ok(await banner().count() === 1, 'a name that says PayPal from another domain shows the banner')
  const reasons = await p.locator('.mv-trust-reason').allTextContents()
  ok(reasons.includes('The name says PayPal, but this came from paypal-secure-login.example'), `the reason is said in plain words (${JSON.stringify(reasons)})`)
  ok(reasons.includes('A link shows paypal.com but opens paypal-secure-login.example'), 'and the deceptive link is a reason too')
  ok(await txt('.mv-trust-title') === 'Be careful with this message', 'under a calm title')
  const flagged = await p.locator('.mv-link-item').evaluateAll((list) => list.map((b) => b.classList.contains('mv-link-item-bad')))
  ok(JSON.stringify(flagged) === '[true,false]', `the numbered link list flags that link, and only it (${JSON.stringify(flagged)})`)
  ok(await txt('.mv-link-item-bad .mv-link-item-flag') === 'Not paypal.com', 'with what it is not')
  ok(!(await p.locator('.mv-trust-details').isVisible()), 'Details starts closed')
  if (await has('.mv-trust-summary')) await p.locator('.mv-trust-summary').focus()
  await p.keyboard.press('Enter')
  ok(await p.locator('.mv-trust-details').isVisible(), 'Enter on Details opens it')
  const by = await txt('.mv-trust .mv-trust-by')
  ok(by === 'As reported by mx.receiver.example', `Details says who reported the results (${by})`)
  const auth = (await p.locator('.mv-trust .mv-trust-auth').allInnerTexts())[0] ?? ''
  ok(/SPF\s+pass \(paypal-secure-login\.example\)/.test(auth) && /DMARC\s+pass/.test(auth), `and lists SPF, DKIM and DMARC as reported (${JSON.stringify(auth)})`)

  // 2. the clean newsletter
  await open(NEWS)
  await p.frameLocator('iframe.m-frame').locator('text=New in this week.').waitFor()
  ok(await banner().count() === 0, 'a clean newsletter shows no banner')
  ok(await p.locator('.mv-link-item-bad').count() === 0, 'and no link in it is flagged as deceptive')

  // 3. the lookalike of a correspondent
  await open(LOOK)
  ok(await banner().count() === 1, 'a domain like one the viewer writes to shows the banner')
  const look = await p.locator('.mv-trust-reason').allTextContents()
  ok(look.includes('The sender’s domain ana-studi0.org looks like ana-studio.org, but it is a different one'), `naming both domains (${JSON.stringify(look)})`)

  // 4. the real correspondent, and Check sender
  await open(REAL)
  ok(await banner().count() === 0, 'the correspondent\'s real address shows no banner, though it carries no results')
  await p.locator('.mv-msg-side button[title="More"]').last().click()
  const check = p.locator('.mv-menu [role="menuitem"], .mv-menu button').filter({ hasText: 'Check sender' })
  if (await check.count()) await check.first().click()
  const dlg = (await p.locator('.mv-trustdlg').allInnerTexts())[0] ?? ''
  ok(/not a warning/.test(dlg) && /About this sender/.test(dlg), `Check sender says missing results are not a warning (${JSON.stringify(dlg.slice(0, 120))})`)
  await p.keyboard.press('Escape')

  // 5. hostile header text
  await open(HOSTILE)
  ok(await banner().count() === 1, 'a message with hostile headers and a reported DMARC fail shows the banner')
  const hostileReasons = await p.locator('.mv-trust-reason').allTextContents()
  ok(hostileReasons.some((r) => r === 'evil.example says it did not send this message (DMARC failed)'), `the DMARC reason (${JSON.stringify(hostileReasons)})`)
  ok(hostileReasons.some((r) => r === 'The name says PayPal, but this came from evil.example'), 'the brand in a marked-up name is read from its text')
  if (await has('.mv-trust-summary')) await p.locator('.mv-trust-summary').click()
  ok(await txt('.mv-trust .mv-trust-by') === `As reported by ${MARKUP_BY}`, 'a marked-up authserv-id appears as text')
  const made = await p.evaluate(() => document.querySelectorAll('.mv-thread img, .mv-thread i, .mv-thread b').length)
  ok(made === 0, `no element is made from header text (${made})`)
  ok(await p.evaluate(() => typeof window.PWNED) === 'undefined', 'and nothing in it ran')

  ok(requests.length === 0, `no network request (${JSON.stringify(requests)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
  await p.close()
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
