// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail warns about a message that is not who it says it is, calmly, in
// words, and only then.
//
//   npm run build:single --prefix mail && node scripts/test-mail-trust-browser.mjs
//
// Loads the BUILT shell with a document of six messages and opens each from
// the keyboard (j to the row, Enter):
//
//   1. a message whose name says PayPal from another domain, with a link whose
//      text is https://www.paypal.com: the banner says why in plain words, the
//      link is flagged in the numbered list, and Details lists the results
//      "as reported by" the receiving server;
//   2. a clean newsletter (Gmail's header layout, all pass, a footer through a
//      click counter, its own site written as https://www…): NO banner, the
//      footer links only quietly flagged;
//   3. a plain-text message from a domain that looks like one the viewer has
//      written to (Sent): the banner names both;
//   4. the correspondent's real message: NO banner, and "Check sender" says
//      the absence of results is not a warning;
//   5. hostile header text (markup in the display name and in the authserv-id):
//      the banner and Details show it as TEXT, no element is made from it, and
//      nothing runs;
//   6. a message with a formatted and a plain part and a very long deceptive
//      link: the banner stays when the plain text is shown, nothing runs past
//      the edge at phone width, and every word is readable in the dark theme.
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
const BOTH = 'Two parts'
const LONG = `www.${'bank-of-somewhere-'.repeat(3)}x.${'secure-'.repeat(8)}y.example`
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
  ], 'text/html', '<p>New in this week.</p><p><a href="https://click.mailer.example/u/1">View in browser</a> - <a href="https://click.mailer.example/u/2">shop.example</a> - <a href="https://click.mailer.example/u/3">https://www.shop.example</a></p>', 21)),
  stored(msg(['From: Ana Lima <ana@ana-studi0.org>', `Subject: ${LOOK}`], 'text/plain', 'Please pay the attached invoice today.', 22)),
  stored(msg(['From: Ana Lima <ana@ana-studio.org>', `Subject: ${REAL}`], 'text/plain', 'Lunch on Friday? The usual place.', 23)),
  stored(msg([
    `Authentication-Results: ${MARKUP_BY}; dmarc=fail header.from=evil.example`,
    `From: "${MARKUP_NAME.replace(/"/g, '\\"')}" <billing@evil.example>`, `Subject: ${HOSTILE}`,
  ], 'text/plain', 'Pay now.', 24)),
  stored(msg(['From: Someone <hello@plain.example>', `Subject: ${BOTH}`], 'text/plain', '', 25)
    .replace('Content-Type: text/plain; charset=utf-8', 'Content-Type: multipart/alternative; boundary=bb')
    + ['--bb', 'Content-Type: text/plain', '', 'The plain part.', '--bb', 'Content-Type: text/html', '',
      `<p>The formatted part. <a href="https://evil.example/x">${LONG}</a></p>`, '--bb--', ''].join('\r\n')),
]
const sent = [stored(msg(['From: You <you@example.com>', 'Subject: Re: the studio'], 'text/plain', 'Thanks!', 10)
  .replace('To: you@example.com', 'To: Ana Lima <ana@ana-studio.org>'))]

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const p = await context.newPage()
  p.setDefaultTimeout(8000)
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
  // the inbox is split (screener.ts): list and automatic mail is under its own tab
  const splits = ['people', 'news', 'receipts']
  let shown = 0
  for (const s of splits) { await p.click(`.mv-split[data-split="${s}"]`); shown += await p.locator('.mv-row').count() }
  ok(shown === 6, `the document loads with its six conversations, across the splits (${shown})`)
  ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the page is visible')

  // From the keyboard: Escape out of the reader, j until the row, Enter.
  const open = async (subject) => {
    await p.keyboard.press('Escape')
    for (const s of splits) {
      await p.click(`.mv-split[data-split="${s}"]`)
      if (await p.locator('.mv-row', { hasText: subject }).count()) break
    }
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
  const odd = await p.locator('.mv-link-item-odd .mv-link-item-flag').allTextContents()
  ok(JSON.stringify(odd) === '["Not shop.example","Not shop.example"]', `its own site through a click counter, even written as https://www…, is only a quiet flag (${JSON.stringify(odd)})`)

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

  // 6. the plain text of a formatted message, phone width, dark theme
  await open(BOTH)
  ok(await banner().count() === 1, 'a deceptive link in the formatted part shows the banner')
  await p.setViewportSize({ width: 375, height: 760 })
  await p.waitForTimeout(150)
  const past = () => p.evaluate(() => {
    const card = document.querySelector('.mv-trust').parentElement.getBoundingClientRect()
    return [...document.querySelectorAll('.mv-trust, .mv-trust *, .mv-link-item, .mv-link-item *')]
      .filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.right > Math.min(card.right, innerWidth) + 1 || b.left < 0) }).map((e) => String(e.getAttribute('class')))
  })
  const over = await past()
  ok(over.length === 0, `at phone width nothing in the banner or the link list runs past the edge (${JSON.stringify(over)})`)
  for (const scheme of ['light', 'dark']) {
    await p.emulateMedia({ colorScheme: scheme })
    await p.evaluate((s) => { document.documentElement.dataset.theme = s; for (const d of document.querySelectorAll('.mv-trust-more')) d.open = true }, scheme)
    await p.waitForTimeout(400)
    const seen = await p.evaluate(() => {
      const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
      const paint = (list) => { c.clearRect(0, 0, 1, 1); for (const x of list) { c.fillStyle = x; c.fillRect(0, 0, 1, 1) } return [...c.getImageData(0, 0, 1, 1).data] }
      const lum = (v) => { const [r, g, b] = v.slice(0, 3).map((x) => x / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
      const of = (sel) => {
        const e = document.querySelector(sel); if (!e) return [sel, 0]
        const bgs = []; for (let n = e; n; n = n.parentElement) bgs.unshift(getComputedStyle(n).backgroundColor)
        const a = lum(paint([...bgs, getComputedStyle(e).color])), b = lum(paint(bgs))
        return [sel, Math.round((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) * 10) / 10]
      }
      return { bg: lum(paint([getComputedStyle(document.querySelector('.mv-trust')).backgroundColor])), list: ['.mv-trust-title', '.mv-trust-reason', '.mv-trust-summary', '.mv-trust-by', '.mv-link-item-bad .mv-link-item-flag'].map(of) }
    })
    ok((scheme === 'dark') === (seen.bg < 0.2) && seen.list.every(([, v]) => v >= 4.5), `every word of the warning is readable in the ${scheme} theme (${JSON.stringify(seen)})`)
    if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${scheme}.png` })
  }
  await p.setViewportSize({ width: 1440, height: 900 })
  await p.locator('.mv-plain-toggle').last().click()
  await p.waitForTimeout(150)
  ok(/The plain part\./.test(await p.locator('.mv-thread').innerText()) && await banner().count() === 1, 'and it stays when the plain text is shown instead')

  ok(requests.length === 0, `no network request (${JSON.stringify(requests)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
  await p.close()
} catch (e) {
  ok(false, `stopped: ${String(e.message).split('\n')[0]}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
