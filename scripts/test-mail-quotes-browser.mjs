// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail folds the quoted history and signature at the end of a message
// behind one "•••" control, in the reader, by the keyboard, in the built file.
//
//   npm run build:single --prefix mail && node scripts/test-mail-quotes-browser.mjs
//
// The rules (what is a quote, what must never fold) are in
// scripts/test-mail-quotes.ts (node, fast). This drives the packaged reader:
//
//   1. a plain-text reply with 40 quoted lines shows only its new text and a
//      "•••" control; "." and then Enter on the focused control show and fold
//      the quote again. The stored bytes are the same afterwards;
//   2. a short quote that repeats the conversation folds; one with an answer
//      below it (inline replies) does not;
//   3. an HTML reply with a gmail_quote is folded INSIDE the sealed frame into
//      a <details>, which Tab and Enter open there with no script at all; the
//      control outside the frame and "." draw it open too;
//   4. the folded quote carries active content and remote images: nothing in
//      the frame runs or loads, folded or open (the sanitize rig's patterns);
//   5. an HTML answer written below a quote keeps the quote showing.
//
// Every http(s) request is aborted and recorded; any is a failure.
import { buildMessage, summarize } from '../mail/src/mime.ts'
import { PWN } from './lib/mail-hostile.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href

const T0 = Date.UTC(2026, 10, 30, 10, 0, 0)
const stored = (id, raw, flags = { seen: true }) => ({ id, raw, sum: summarize(raw), flags, labels: [], added: 1 })
const ANA = { name: 'Ana Lima', addr: 'ana@example.org' }
const YOU = { name: '', addr: 'you@example.com' }

// 1. plain text, 40 quoted lines
const QUOTED = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of the plan we discussed, with the budget and the slides.`)
const planRaw = buildMessage({ from: ANA, to: [YOU], subject: 'The plan', text: `${QUOTED.join('\n')}\n`, date: T0, messageId: 'plan@x' })
const replyText = `Sounds good, let's do it on Thursday.\n\nOn Mon, Nov 30, 2026 at 10:00 AM Ana Lima <ana@example.org> wrote:\n${QUOTED.map((l) => `> ${l}`).join('\n')}\n`
const replyRaw = buildMessage({ from: { name: 'Bob', addr: 'bob@example.org' }, to: [ANA], subject: 'Re: The plan', text: replyText, date: T0 + 3600_000, messageId: 'reply@x', inReplyTo: 'plan@x', references: ['plan@x'] })

// 2. short quotes: one repeating the conversation, one with inline answers
const askRaw = buildMessage({ from: ANA, to: [YOU], subject: 'Lunch', text: 'Lunch on Friday at the usual place?\nShall I book a table for four people?\nAna\n', date: T0, messageId: 'ask@x' })
const shortReply = 'Yes please, book it.\n\nOn Mon, Nov 30, 2026 at 10:00 AM Ana Lima <ana@example.org> wrote:\n> Lunch on Friday at the usual place?\n> Shall I book a table for four people?\n> Ana\n'
const shortRaw = buildMessage({ from: YOU, to: [ANA], subject: 'Re: Lunch', text: shortReply, date: T0 + 600_000, messageId: 'short@x', inReplyTo: 'ask@x', references: ['ask@x'] })
const inlineText = 'Answers below.\n\n> Lunch on Friday?\nYes.\n\n> Book a table?\nI will book it.\n> For four?\n> Or five?\n> Or six?\nFive, Carla joins.\n'
const inlineRaw = buildMessage({ from: YOU, to: [ANA], subject: 'Inline answers', text: inlineText, date: T0, messageId: 'inline@x' })

// 3, 4. HTML: Gmail's quote, full of things that must not run or load
const htmlMsg = (id, subject, html) => stored(id, [
  'From: Carla <carla@example.org>', 'To: you@example.com', `Subject: ${subject}`, 'Date: Mon, 30 Nov 2026 12:00:00 +0000', `Message-ID: <${id}@x>`,
  'MIME-Version: 1.0', 'Content-Type: text/html; charset=utf-8', '', html, '',
].join('\r\n'))
const GMAIL = `<div dir="ltr">New text of the HTML reply.</div><br>
<div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">On Mon, Nov 30, 2026 at 10:00 AM Ana Lima &lt;ana@example.org&gt; wrote:<br></div>
<blockquote class="gmail_quote" style="margin:0 0 0 .8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex">
<p id="old">Old quoted paragraph.</p>
<img src="https://img.example/quoted.png" width="300" height="80" alt="q" onerror="${PWN(31)}" onload="${PWN(31)}">
<img src="x" onerror="${PWN(32)}"><script>${PWN(33)}</script><svg onload="${PWN(34)}"></svg>
<iframe srcdoc="&lt;script&gt;${PWN(35)}&lt;/script&gt;"></iframe>
<details open ontoggle="${PWN(36)}"><summary>a sender's own details</summary>inside</details>
<a href="javascript:${PWN(37)}">js link</a>
<div style="background:url(https://evil.example/q-bg.png);height:20px">bg</div>
</blockquote></div>`
const OUTLOOK = `<div style="font-family:Aptos">Outlook new text.</div><div id="appendonsend"></div><hr style="display:inline-block;width:98%" tabindex="-1">
<div id="divRplyFwdMsg" dir="ltr"><b>From:</b> Ana Lima &lt;ana@example.org&gt;<br><b>Sent:</b> Monday, November 30, 2026 10:00<br><b>To:</b> You<br><b>Subject:</b> Plan</div>
<div><p>Outlook old text.</p><img src="https://img.example/outlook.png" width="200" height="60"></div>`
// thousands of quote blocks, each apart from the next: folding them from the
// last back once read to the end of the body each time (and moved nodes under
// a live Range each), minutes for this message; it must stay about a second
const MANY = `<p>Many quotes new text.</p>${'<blockquote type="cite">old</blockquote><span></span>'.repeat(4000)}`
const INLINE_HTML = `<div>Top line.</div><blockquote type="cite"><p>A question you asked.</p><p>And another.</p><p>And a third.</p></blockquote><div id="answer">My answer, written below the quote.</div>`

const browser = await chromium.launch({ headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const p = await context.newPage()
  const errors = []
  const requests = []
  p.on('pageerror', (e) => errors.push(e.message))
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)

  const messages = [
    stored('m-plan', planRaw), stored('m-reply', replyRaw),
    stored('m-ask', askRaw), stored('m-short', shortRaw), stored('m-inline', inlineRaw),
    htmlMsg('m-gmail', 'HTML reply', GMAIL), htmlMsg('m-below', 'HTML answer below', INLINE_HTML), htmlMsg('m-outlook', 'Outlook reply', OUTLOOK), htmlMsg('m-many', 'Many quotes', MANY),
  ]
  await p.evaluate((list) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    for (const c of d.calendars) c.events = []
    d.folders.find((f) => f.role === 'inbox').messages.push(...list)
    window.bento.loadDoc(JSON.stringify(d))
  }, messages)
  await p.waitForSelector('.mv-row')
  const rawOf = () => p.evaluate(() => window.bento.doc.folders.flatMap((f) => f.messages).map((m) => [m.id, m.raw]))
  const before = JSON.stringify(await rawOf())
  ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the page is visible (rAF runs)')

  // A section that cannot finish (a build without the feature) is one failure, and the next runs.
  const section = async (name, fn) => { try { await fn() } catch (e) { ok(false, `${name}: ${String(e.message ?? e).split('\n')[0]}`) } }
  p.setDefaultTimeout(5000)
  const fl = p.frameLocator('iframe.m-frame')
  const mf = async () => (await p.$('iframe.m-frame')).contentFrame()

  // ── 1. forty quoted lines
  await section('forty quoted lines', async () => {
    await p.locator('.mv-row[data-key="m-plan"]').click()
    const card = p.locator('.mv-msg[data-id="m-reply"]')
    await card.locator('.mv-text').waitFor()
    const text1 = await card.locator('.mv-text').innerText()
    const btn = card.locator('.mv-trim')
    ok(text1.includes("Sounds good, let's do it on Thursday.") && !text1.includes('Line 5 of the plan') && !text1.includes('wrote:'),
      `a reply with 40 quoted lines shows only its new text (${JSON.stringify(text1.slice(0, 80))})`)
    ok(await btn.count() === 1 && (await btn.innerText()).trim() === '•••' && await btn.getAttribute('aria-expanded') === 'false',
      'and one "•••" control, folded')
    ok(/Show trimmed content/.test(await btn.getAttribute('aria-label') ?? '') && /\(\.\)/.test(await btn.getAttribute('title') ?? ''), 'named for a screen reader, with its key in the tooltip')
    const h1 = (await card.boundingBox()).height
    await p.locator('.mv-subject').click()
    await p.keyboard.press('.')
    await card.locator('.mv-trimmed').waitFor()
    const text2 = await card.locator('.mv-text').innerText()
    const h2 = (await card.boundingBox()).height
    ok(text2.includes('Line 1 of the plan') && text2.includes('Line 40 of the plan') && text2.includes('wrote:') && await card.locator('.mv-trim').getAttribute('aria-expanded') === 'true',
      'pressing "." shows the whole quote')
    ok(h2 > h1 + 400, `and the message really grew on screen (${h1.toFixed(0)} to ${h2.toFixed(0)} px)`)
    await card.locator('.mv-trim').focus()
    await p.keyboard.press('Enter')
    await card.locator('.mv-trimmed').waitFor({ state: 'detached' })
    ok(await p.evaluate(() => document.activeElement?.classList.contains('mv-trim')) && await card.locator('.mv-trim').getAttribute('aria-expanded') === 'false',
      'Enter on the focused control folds it again, and focus stays on the control')
    await p.keyboard.press('Enter')
    await card.locator('.mv-trimmed').waitFor({ timeout: 3000 }).catch(() => {})
    ok(await card.locator('.mv-trimmed').count() === 1 && await card.locator('.mv-trim').getAttribute('aria-expanded') === 'true', 'and Enter again unfolds it')
    const plan = p.locator('.mv-msg[data-id="m-plan"]')
    ok(await plan.getAttribute('data-open') === 'false', 'the earlier message stays folded as a card; the last one is open')
  })

  // ── 2. short quotes
  await section('short quotes', async () => {
    await p.locator('.mv-row[data-key="m-ask"]').click()
    const short = p.locator('.mv-msg[data-id="m-short"]')
    await short.locator('.mv-text').waitFor()
    const st = await short.locator('.mv-text').innerText()
    ok(await short.locator('.mv-trim').count() === 1 && !st.includes('Shall I book'), `a three-line quote that repeats the earlier message folds (${JSON.stringify(st)})`)
    await p.locator('.mv-row[data-key="m-inline"]').click()
    const inl = p.locator('.mv-msg[data-id="m-inline"]')
    await inl.locator('.mv-text').waitFor()
    ok(await inl.locator('.mv-trim').count() === 0 && (await inl.locator('.mv-text').innerText()).includes('Five, Carla joins.'), 'inline answers between quotes: nothing folds')
  })

  // ── 3, 4. Gmail's HTML quote, inside the frame
  await section('the HTML quote', async () => {
    requests.length = 0
    await p.locator('.mv-row[data-key="m-gmail"]').click()
    await p.waitForSelector('iframe.m-frame')
    await fl.locator('text=New text of the HTML reply.').waitFor()
    await p.waitForTimeout(300)
    const inFrame = () => mf().then((f) => f.evaluate(() => {
      const d = document.querySelector('details[data-trim]')
      const old = document.getElementById('old') ?? Array.from(document.querySelectorAll('p')).find((x) => x.textContent === 'Old quoted paragraph.')
      const all = Array.from(document.querySelectorAll('*'))
      return {
        trims: document.querySelectorAll('details[data-trim]').length,
        open: !!d?.open,
        summary: d?.querySelector(':scope > summary')?.textContent ?? '',
        label: d?.querySelector(':scope > summary')?.getAttribute('aria-label') ?? '',
        newShown: document.querySelector('div[dir="ltr"]')?.getClientRects().length > 0,
        // a closed <details> keeps its content laid out but hidden (content-visibility):
        // ask whether it is visible, and measure how tall the fold is on screen
        oldShown: !!old && old.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true }),
        foldHeight: d ? d.getBoundingClientRect().height : -1,
        attrInside: !!d && /wrote:/.test(d.textContent),
        count: Object.fromEntries(['script', 'svg', 'iframe', 'img[src^="http"]', '[ontoggle]', '[onerror]', '[onload]', '[href]'].map((s) => [s, document.querySelectorAll(s).length])),
        handlers: all.flatMap((e) => Array.from(e.attributes).filter((a) => /^on/i.test(a.name)).map((a) => a.name)),
        dataQ: document.querySelectorAll('[data-q]').length,
        pwned: typeof window.PWNED,
        ownDetails: document.querySelectorAll('details:not([data-trim])').length,
      }
    }))
    const f1 = await inFrame()
    ok(f1.trims === 1 && !f1.open && f1.summary === '•••' && /Show trimmed content/.test(f1.label) && f1.attrInside,
      `the gmail_quote, with its "wrote:" line, is folded inside the frame into one closed <details> (${JSON.stringify({ trims: f1.trims, open: f1.open, summary: f1.summary })})`)
    ok(f1.newShown && !f1.oldShown && f1.foldHeight > 0 && f1.foldHeight < 40, `the new text shows and the quoted paragraph does not: the fold is one line tall (${f1.newShown}, ${f1.oldShown}, ${f1.foldHeight}px)`)
    const nothingRan = (f, when) => {
      ok(Object.values(f.count).every((n) => n === 0) && f.handlers.length === 0 && f.dataQ === 0 && f.ownDetails === 0,
        `${when}: no script, svg, frame, remote image, href or on* in the frame; the sender's own <details> is unwrapped; no marker left (${JSON.stringify(f.count)}, ${f.handlers}, ${f.ownDetails})`)
      ok(f.pwned === 'undefined', `${when}: nothing ran in the frame`)
    }
    nothingRan(f1, 'folded')
    const foot = p.locator('.mv-msg[data-id="m-gmail"] .mv-trim-html')
    ok(await foot.count() === 1 && (await foot.innerText()).trim() === 'Show trimmed content', 'a "Show trimmed content" control outside the frame too')

    // Keyboard into the frame: Tab reaches the frame, then its "•••"; Enter opens it, with no script.
    await p.locator('.mv-msg[data-id="m-gmail"] .mv-msg-side button').last().focus()
    let tabs = 0
    while (tabs < 10 && !(await mf().then((f) => f.evaluate(() => document.activeElement?.localName === 'summary')))) { await p.keyboard.press('Tab'); tabs++ }
    const onSummary = await mf().then((f) => f.evaluate(() => document.activeElement?.localName === 'summary'))
    await p.keyboard.press('Enter')
    await p.waitForTimeout(200)
    const f2 = await inFrame()
    ok(onSummary && f2.open && f2.oldShown && f2.foldHeight > 150, `Tab reaches the "•••" inside the sealed frame (${tabs} presses) and Enter shows the quote there, with no script (${onSummary}, ${f2.open}, ${f2.oldShown}, ${f2.foldHeight}px)`)
    nothingRan(f2, 'opened inside the frame')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(150)
    ok(!(await inFrame()).open, 'Enter again folds it')

    // "." from the app redraws the frame with the quote open
    await p.locator('.mv-subject').click()
    await p.keyboard.press('.')
    await p.locator('.mv-msg[data-id="m-gmail"] .mv-trim-html[aria-expanded="true"]').waitFor()
    await fl.locator('text=New text of the HTML reply.').waitFor()
    const f3 = await inFrame()
    ok(f3.trims === 1 && f3.open && f3.oldShown && (await foot.innerText()).trim() === 'Hide trimmed content', `"." draws the message again with the quote open (${f3.open}, ${f3.oldShown})`)
    nothingRan(f3, 'drawn open')
    await foot.click()
    await p.locator('.mv-msg[data-id="m-gmail"] .mv-trim-html[aria-expanded="false"]').waitFor()
    await fl.locator('text=New text of the HTML reply.').waitFor()
    ok(!(await inFrame()).open, 'the control outside the frame folds it again')
    await p.waitForTimeout(300)
    ok(requests.length === 0, `nothing was requested, folded or open (${JSON.stringify(requests)})`)
    const outside = await p.evaluate(() => [document.querySelector('iframe.m-frame').getAttribute('sandbox'), typeof window.PWNED])
    ok(outside[0] === '' && outside[1] === 'undefined', `the frame's sandbox is still empty and nothing ran in the app (${JSON.stringify(outside)})`)
  })

  // ── 5. an answer below an HTML quote
  await section('an answer below an HTML quote', async () => {
    await p.locator('.mv-row[data-key="m-below"]').click()
    await fl.locator('text=My answer, written below the quote.').waitFor()
    const f5 = await mf().then((f) => f.evaluate(() => ({ trims: document.querySelectorAll('details[data-trim]').length, q: Array.from(document.querySelectorAll('p')).find((x) => x.textContent === 'A question you asked.')?.getClientRects().length })))
    ok(f5.trims === 0 && f5.q > 0, `an answer written below a quote keeps the quote showing (${JSON.stringify(f5)})`)
    ok(await p.locator('.mv-msg[data-id="m-below"] .mv-trim-html').count() === 0, 'and offers no trimmed-content control')
  })

  // ── Outlook on the web: the history FOLLOWS its marker
  await section('an Outlook reply', async () => {
    await p.locator('.mv-row[data-key="m-outlook"]').click()
    await fl.locator('text=Outlook new text.').waitFor()
    const o = await mf().then((f) => f.evaluate(() => {
      const d = document.querySelector('details[data-trim]')
      const old = Array.from(document.querySelectorAll('p')).find((x) => x.textContent === 'Outlook old text.')
      return { trims: document.querySelectorAll('details[data-trim]').length, hrInside: !!d?.querySelector('hr'), fromInside: !!d && /Sent:/.test(d.textContent),
        oldInside: !!old && !!d?.contains(old), oldShown: !!old && old.checkVisibility({ contentVisibilityAuto: true }),
        newOutside: !d?.textContent.includes('Outlook new text.') }
    }))
    ok(o.trims === 1 && o.hrInside && o.fromInside && o.oldInside && !o.oldShown && o.newOutside,
      `Outlook's rule, header block and the history after it fold as one; the new text stays (${JSON.stringify(o)})`)
  })

  // ── a hostile number of quote blocks
  await section('thousands of quote blocks', async () => {
    const t0 = Date.now()
    await p.locator('.mv-row[data-key="m-many"]').click()
    await fl.locator('text=Many quotes new text.').waitFor({ timeout: 20_000 })
    const ms = Date.now() - t0
    const m = await mf().then((f) => f.evaluate(() => ({ trims: document.querySelectorAll('details[data-trim]').length, open: document.querySelectorAll('details[data-trim][open]').length })))
    ok(m.trims > 0 && m.open === 0 && ms < 5000, `4,000 separate quote blocks after the new text fold, and the message opens in ${ms} ms (${JSON.stringify(m)})`)
  })

  // ── the stored mail did not change
  ok(JSON.stringify(await rawOf()) === before, 'every stored message is byte for byte what it was')
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
  await p.close()
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
