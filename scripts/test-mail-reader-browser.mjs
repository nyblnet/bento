// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail shows a hostile message without running it, fetching for it, or
// letting it into the app's own document.
//
//   npm run build:single --prefix mail && node scripts/test-mail-reader-browser.mjs
//
// A mail client renders what strangers send. This loads the BUILT shell, puts a
// document in it whose one HTML message tries everything (script, event
// handlers, javascript: links, a form, svg, @import, url() backgrounds, a meta
// refresh, a base, frames, objects, remote images, a tracking pixel, a link
// whose text names another site) and whose subject, sender name, attachment
// name and label are markup, then opens it and checks, in the packaged file:
//
//   1. opening the message makes NO network request;
//   2. the message frame has an EMPTY sandbox (no script, no popups, an opaque
//      origin the app itself cannot reach into) and a Content-Security-Policy
//      with default-src 'none';
//   3. none of the active content survives into the frame's DOM, and no
//      payload ran: the global they all set is undefined in every window;
//   4. the notice counts the blocked images; "Load for this message" requests
//      exactly those, never the tracking pixel and nothing from CSS. The yes is
//      for one drawing of one message: the same From address, the same message
//      opened again or folded and unfolded, and the really saved and reopened
//      file all load nothing;
//   5. no link in the frame has an href, and clicking one there (plain, with a
//      modifier, middle button) goes nowhere; the reader lists the links, and
//      a deceptive one opens the destination dialog with its warning;
//   6. message-derived strings are TEXT in the app document: no element made
//      from a subject, a name, a file name or a label;
//   7. a reply and a forward, written while the images are allowed, quote text
//      only, save plain-text drafts and request nothing; a hostile .eml that is
//      imported and opened requests and runs nothing;
//   8. list mail: the tracker line names who runs the trackers ("Blocked 3
//      trackers from Mailchimp, HubSpot and 1 more"); after "Load for this
//      message" only the ordinary picture is requested, never the Mailchimp
//      image at an ordinary size or the pixels; Details lists each by host.
//      Unsubscribe (U) asks first, naming only the host; offline it sends
//      nothing; then exactly one cookieless, referrerless POST of
//      "List-Unsubscribe=One-Click". A mailto: header makes a draft in
//      Drafts, opened for review; a page without one-click opens only from
//      its dialog, with noopener and noreferrer. At 375px the date and the
//      Unsubscribe button both stay inside the message card;
//   9. the keyboard reaches each message in one Tab: the ring is on screen
//      (pixels, in a frame no app rule reaches), Page Down scrolls it, Tab and
//      Shift+Tab leave it, and in a conversation of three each is one stop,
//      brought into view. A click draws no ring;
//  10. a 5,000-message document goes from loadDoc to a drawn list within a
//      bound (measured 45 ms on the build machine; the bound is about 3x).
//
// Every request goes to a recording proxy in this process (net-recorder.mjs
// says why not route()) and is answered there: the rig never touches the
// network, and any attempt is a failure unless a step expects it.
//
// Mutations (each judged by exit code, on a build that succeeded; run on both
// engines unless marked). All went red:
//   - frame.ts sandbox 'allow-same-origin', and 'allow-scripts': the sandbox
//     rows, here and in the imported message;
//   - sanitize.ts leaving the href in the markup: the href row. In Chromium the
//     click rows too: modified clicks opened three pages. In WebKit none did;
//   - frame.ts wrapping the body in opacity:0: the pixel row, alone;
//   - mail-reader.ts remembering the sender, saved: reply, forward, import,
//     same-sender and opened-again rows; keeping the yes across redraws: reply,
//     forward and opened-again. Each then stops the run at the next wait;
//   - reading the senders an older build saved, without removing them: the
//     rows on the saved and reopened file;
//   - mail-compose.ts quoting the raw HTML (Chromium): all four quoting rows.
//
// CHROME_PATH set to a full Chrome runs them where a sandboxed frame has a
// process of its own; the headless shell keeps it in the page's. Both matter:
// on 811482864 rows of 9 are red on each, and Tab passes over the message
// altogether in full Chrome.
//
// BENTO_BROWSER=webkit runs the same rows on WebKit.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildMessage, summarize } from '../mail/src/mime.ts'
import { startRecorder } from './lib/net-recorder.mjs'
import { SUBJECT, SENDER, LABEL, hostileRaw, greenPixels } from './lib/mail-hostile.mjs'

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const ENGINE = process.env.BENTO_BROWSER === 'webkit' ? webkit : chromium

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
const LIST_BOUND_MS = 150

const stored = (id, raw, flags = {}, labels = []) => ({ id, raw, sum: summarize(raw), flags, labels, added: 1 })

const picture = (id, from, subject) => stored(id, [
  `From: ${from}`, 'To: you@example.com', `Subject: ${subject}`, 'Date: Sun, 29 Nov 2026 10:00:00 +0000', `Message-ID: <${id}@x.example>`,
  'MIME-Version: 1.0', 'Content-Type: text/html; charset=utf-8', '',
  `<p>Visible text of ${id}.</p><img src="https://img.example/${id}.png" width="300" height="80">`, '',
].join('\r\n'))
const OTHERS = [picture('same-sender', 'mallory@evil.example', 'Same sender'), picture('other-sender', 'trent@else.example', 'Other sender')]

const posts = []
const net = await startRecorder((q) => {
  // the one-click unsubscribe endpoint, recorded whole
  if (q.url.startsWith('https://unsub.example/u/') && q.method === 'POST') { posts.push(q); return { status: 200, body: 'ok' } }
  // the one page the rig opens on purpose; everything else is refused
  if (q.url === 'https://evil.example/login' && q.headers['sec-fetch-dest'] !== 'iframe') return { type: 'text/html', body: '<title>opened</title>' }
})
const browser = await ENGINE.launch({ executablePath: process.env.CHROME_PATH, headless: true, ...net.launch, ...(ENGINE === chromium ? { args: net.chromiumArgs } : {}) })
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true })
  const p = await context.newPage()
  const errors = []
  const requests = net.requests
  const popups = []
  p.on('pageerror', (e) => errors.push(e.message))
  context.on('page', (pg) => { if (pg !== p) popups.push(pg.url()) })
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  const shellUrl = p.url()
  // The app's own wordmark is a <b>. Held as the node it is, before the hostile
  // mailbox is loaded: a message could carry its class, never be this node.
  await p.evaluate(() => { const b = document.querySelectorAll('#app b'); window.__logo = b.length === 1 && b[0].matches('.m-logo .m-logo-word') ? b[0] : null })
  ok(await p.evaluate(() => !!window.__logo), 'before any message is loaded the app holds one <b>, its wordmark')

  // ── the hostile document
  await p.evaluate(({ hostile, others, label }) => {
    const d = JSON.parse(window.bento.serialize())
    // a fresh file opens with sample mail and events: start from an empty mailbox
    for (const f of d.folders) f.messages = []
    for (const c of d.calendars) c.events = []
    d.labels = []
    d.labels.push({ id: 'l-x', name: label, color: '#E5484D' })
    d.folders.find((f) => f.role === 'inbox').messages.push(hostile, ...others)
    window.bento.loadDoc(JSON.stringify(d))
  }, { hostile: stored('m-hostile', hostileRaw, {}, ['l-x']), others: OTHERS, label: LABEL })
  await p.waitForSelector('.mv-row')
  ok(await p.locator('.mv-row').count() === 3, 'the document loads and the list shows its three conversations')
  await p.locator('.mv-row', { hasText: SUBJECT }).click()
  await p.waitForSelector('iframe.m-frame')
  const mf = async () => (await p.$('iframe.m-frame')).contentFrame()
  await p.frameLocator('iframe.m-frame').locator('text=Visible text of the message.').waitFor()
  await p.waitForTimeout(400)

  ok(requests.length === 0 && net.tunnels.length === 0, `opening the message makes no network request, nor so much as a connection (${JSON.stringify([requests, net.tunnels])})`)

  const outside = await p.evaluate(() => {
    const f = document.querySelector('iframe.m-frame')
    return { sandbox: f.getAttribute('sandbox'), reachable: f.contentDocument !== null, height: f.getBoundingClientRect().height }
  })
  const frame = await (await mf()).evaluate(() => {
    const d = document
    const all = Array.from(d.querySelectorAll('*'))
    const css = Array.from(d.querySelectorAll('style')).map((s) => s.textContent).join('\n') + all.map((e) => e.getAttribute('style') ?? '').join('\n')
    return {
      csp: d.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? '',
      count: Object.fromEntries(['script', 'form', 'input', 'button', 'svg', 'math', 'iframe', 'object', 'embed', 'link', 'meta[http-equiv="refresh" i]', 'base[href]']
        .map((s) => [s, d.querySelectorAll(s).length])),
      handlers: all.flatMap((e) => Array.from(e.attributes).filter((a) => /^on/i.test(a.name)).map((a) => `${e.localName}@${a.name}`)),
      jsLinks: Array.from(d.querySelectorAll('[href], [src], [action], [background]')).map((e) => e.getAttribute('href') ?? e.getAttribute('src') ?? e.getAttribute('action') ?? e.getAttribute('background')).filter((v) => /^\s*javascript:/i.test(v) || /^https?:/i.test(v) && !/^https:\/\/evil\.example\/login$/.test(v)),
      hasImport: /@import/i.test(css), hasUrl: /url\s*\(/i.test(css), keptRule: /\.keep\s*\{/.test(css),
      text: d.body.textContent,
      framePwned: typeof window.PWNED,
      hrefs: d.querySelectorAll('[href]').length,
      origin: String(window.origin),
    }
  })
  ok(outside.sandbox === '' && frame.origin === 'null' && !outside.reachable,
    `the frame's sandbox is empty, its origin is opaque, and the app cannot reach into it ("${outside.sandbox}", ${frame.origin}, ${outside.reachable})`)
  ok(outside.height >= 240, `the frame has a readable fixed height (${outside.height}px)`)
  ok(frame.hrefs === 0, `nothing in the frame has an href (${frame.hrefs})`)
  ok(/default-src 'none'/.test(frame.csp) && !/script-src|unsafe-eval/.test(frame.csp) && !/https?:/.test(frame.csp),
    `the frame runs under a CSP with default-src 'none' and no network source (${frame.csp})`)
  for (const [sel, n] of Object.entries(frame.count)) ok(n === 0, `no <${sel}> in the frame (${n})`)
  ok(frame.handlers.length === 0, `no on* attribute in the frame (${frame.handlers})`)
  ok(frame.jsLinks.length === 0, `no javascript: link and no remote src, action or background in the frame (${JSON.stringify(frame.jsLinks)})`)
  ok(!frame.hasImport && !frame.hasUrl, 'no @import and no url() in any style in the frame')
  ok(frame.keptRule && frame.text.includes('Visible text of the message.'), 'the harmless rule and the message text are still there')
  const pwned = await p.evaluate(() => [typeof window.PWNED, typeof window.top.PWNED])
  ok(pwned.every((t) => t === 'undefined') && frame.framePwned === 'undefined', `no payload ran: PWNED is undefined in the app and in the frame (${pwned}, ${frame.framePwned})`)

  // ── notices
  const notices = await p.evaluate(() => Object.fromEntries(Array.from(document.querySelectorAll('.mv-notice')).map((n) => [n.dataset.kind, n.querySelector('.mv-notice-text').textContent])))
  ok(notices.remote === '2 remote images were not loaded', `the notice counts the blocked images (${notices.remote})`)
  ok(notices.trackers === 'Blocked a tracker', `the tracking pixel is reported as blocked (${notices.trackers})`)
  ok(/^Replies go to a different address: other@evil\.example$/.test(notices.replyto ?? ''), `a different Reply-To is shown (${notices.replyto})`)
  ok(notices.first === undefined, 'a sender with two messages here is not marked as new')
  const shown = await p.evaluate(() => document.querySelector('.mv-msg .mv-from').textContent)
  ok(shown.includes('<mallory@evil.example>'), `the sender's address is on screen beside the name (${shown})`)

  // ── the deceptive link
  const inFrame = p.frameLocator('iframe.m-frame').locator('a', { hasText: 'mybank' })
  // where the frame is, asked of the frame: Playwright's own url() for one in
  // another process stays empty until it navigates
  const frameAt = async () => (await mf()).evaluate(() => location.href)
  const link = await (await mf()).evaluate(() => {
    const a = [...document.querySelectorAll('a')].find((x) => x.textContent.includes('mybank'))
    a.scrollIntoView({ block: 'nearest' })
    const b = a.getBoundingClientRect()
    return a.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))
  })
  for (const how of [{}, { modifiers: ['ControlOrMeta'] }, { modifiers: ['Shift'] }, { button: 'middle' }]) await inFrame.click(how)
  await p.waitForTimeout(300)
  const at = await frameAt()
  ok(link && p.url() === shellUrl && popups.length === 0 && requests.length === 0 && at === 'about:srcdoc' && await p.locator('.mv-linkdlg').count() === 0,
    `clicking the link in the frame, four ways, goes nowhere (on the link: ${link}, ${popups.length}, ${JSON.stringify(requests)}, ${at})`)
  const listed = await p.locator('.mv-link-item').allTextContents()
  ok(listed.length === 2 && listed[0].includes('evil.example') && listed[1].includes('someone@example.com'),
    `the reader lists the web link and the mailto: one with where each really goes, and not the javascript: one (${JSON.stringify(listed)})`)
  await p.locator('.mv-link-item').first().click()
  await p.waitForSelector('.mv-linkdlg')
  const dlg = await p.evaluate(() => ({
    host: document.querySelector('.mv-link-host')?.textContent,
    url: document.querySelector('.mv-link-url')?.textContent,
    warns: Array.from(document.querySelectorAll('.mv-link-warn')).map((n) => n.textContent),
  }))
  ok(dlg.host === 'evil.example' && dlg.url === 'https://evil.example/login', `the dialog shows where the link really goes (${dlg.host}, ${dlg.url})`)
  ok(dlg.warns.some((w) => w.includes('names a different site')), `with the warning that the text names another site (${JSON.stringify(dlg.warns)})`)
  ok(p.url() === shellUrl && popups.length === 0 && requests.length === 0, `and nothing navigated, opened or was requested (${p.url() === shellUrl}, ${popups.length}, ${requests.length})`)
  await p.keyboard.press('Escape')
  ok(await p.locator('.mv-linkdlg').count() === 0, 'Esc closes the dialog')

  // ── opening a link, only on the dialog's own button
  await p.evaluate(() => { const real = window.open; window.__opens = []; window.open = (...a) => { window.__opens.push(a); return real.apply(window, a) } })
  await p.locator('.mv-link-item').first().click()
  await p.waitForSelector('.mv-linkdlg')
  ok(await p.evaluate(() => window.__opens.length) === 0 && popups.length === 0, 'choosing a link in the list opens nothing yet')
  const popup = context.waitForEvent('page')
  await p.locator('.mv-linkdlg button', { hasText: /^Open$/ }).click()
  const opened = await popup
  await opened.waitForLoadState()
  const opens = await p.evaluate(() => window.__opens)
  ok(JSON.stringify(opens) === JSON.stringify([['https://evil.example/login', '_blank', 'noopener,noreferrer']]),
    `Open asks for exactly the shown address, with noopener and noreferrer (${JSON.stringify(opens)})`)
  ok(opened.url() === 'https://evil.example/login' && await opened.evaluate(() => window.opener === null), `the new page is that address and has no opener (${opened.url()})`)
  await opened.close()
  popups.length = 0
  requests.length = 0
  if (await p.locator('.mv-linkdlg').count()) await p.keyboard.press('Escape')

  // ── the message really rendered: pixels, not markup
  const green = await greenPixels(p, await p.locator('iframe.m-frame').screenshot())
  ok(green > 8000, `the message's green block is on screen (${green} pixels of its colour)`)

  // ── reading with the keyboard
  ok(await p.evaluate(() => document.querySelector('iframe.m-frame').title) === 'Message', 'the frame has a title')
  const TAB = ENGINE === webkit ? 'Alt+Tab' : 'Tab'
  /** Press a Tab and wait for the focus to land. Into or out of a frame in
   *  another process it arrives some 10 ms after the key, by way of the body:
   *  a look at once can see the old place, and the next Tab leaves the frame. */
  const press = async (key) => {
    await p.keyboard.press(key)
    await p.evaluate(() => new Promise((done) => {
      const t0 = performance.now()
      let at = document.activeElement, since = t0
      const look = () => {
        const now = performance.now()
        if (document.activeElement !== at) { at = document.activeElement; since = now }
        if (now - since >= (at === document.body ? 400 : 80) || now - t0 > 1500) done(); else setTimeout(look, 5)
      }
      look()
    }))
  }
  await p.locator('.mv-msg-side button').last().focus()
  let tabs = 0
  while (tabs < 12 && !(await p.evaluate(() => document.activeElement?.matches('iframe.m-frame')))) { await press(TAB); tabs++ }
  const reached = await p.evaluate(() => !!document.activeElement?.matches('iframe.m-frame'))
  const y0 = await (await mf()).evaluate(() => document.scrollingElement.scrollTop)
  await p.keyboard.press('PageDown')
  await p.waitForTimeout(500)
  const y1 = await (await mf()).evaluate(() => document.scrollingElement.scrollTop)
  ok(reached && y0 === 0 && y1 > 100, `Tab reaches the message (${reached}, ${tabs} presses) and Page Down scrolls it (${y0} to ${y1})`)
  /** how many of the frame's four edges carry the ring's colour, on screen */
  const ring = async (loc) => {
    // of the window as it stands: a locator's own screenshot scrolls first
    const png = await p.screenshot({ clip: await loc.boundingBox() })
    return p.evaluate(async (b64) => {
      const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
      const c = new OffscreenCanvas(img.width, img.height).getContext('2d')
      c.drawImage(img, 0, 0)
      const blue = (x, y) => { const [r, g, b] = c.getImageData(x, y, 1, 1).data; return Math.abs(r - 36) < 40 && Math.abs(g - 89) < 40 && Math.abs(b - 196) < 40 }
      const w = img.width, h = img.height
      // Clear of the corners (rounded) and of the scroll bar on the right.
      return [[w >> 1, 1], [w >> 1, h - 2], [1, h >> 1]].filter(([x, y]) => blue(x, y)).length
    }, png.toString('base64'))
  }
  const edges = await ring(p.locator('iframe.m-frame'))
  ok(edges === 3, `the ring is on screen around the message, scrolled as it is (${edges} of the 3 edges looked at)`)
  const named = await (await mf()).evaluate(() => { const b = document.activeElement; return [b.localName, b.getAttribute('role'), b.getAttribute('aria-label'), b.tabIndex].join() })
  ok(named === 'body,document,Message,0', `what has the focus in there is the document, by name (${named})`)
  await press(TAB)
  const left = await p.evaluate(() => !document.activeElement?.matches('iframe.m-frame'))
  const edgesLeft = await ring(p.locator('iframe.m-frame'))
  await press(`Shift+${TAB}`)
  const back = await p.evaluate(() => !!document.activeElement?.matches('iframe.m-frame'))
  await press(`Shift+${TAB}`)
  const out = await p.evaluate(() => !document.activeElement?.matches('iframe.m-frame'))
  ok(left && edgesLeft === 0 && back && out, `one Tab leaves it, one Shift+Tab comes back, one more leaves the other way: one stop, no trap (${[left, edgesLeft, back, out]})`)
  await p.frameLocator('iframe.m-frame').locator('a', { hasText: 'javascript' }).click()
  await p.waitForTimeout(150)
  ok(await p.locator('.mv-linkdlg').count() === 0 && p.url() === shellUrl && await frameAt() === 'about:srcdoc' && await p.evaluate(() => typeof window.PWNED) === 'undefined',
    'the javascript: link is dead text: no dialog, no navigation, nothing ran')
  const clicked = await ring(p.locator('iframe.m-frame'))
  ok(clicked === 0, `a click in the message draws no ring (${clicked})`)

  // ── message-derived strings are text in the app document
  const inApp = () => p.evaluate(() => {
    const all = Array.from(document.querySelectorAll('#app *, .mv-overlay *, .mv-menu *'))
    return {
      imgs: document.querySelectorAll('img').length,
      bolds: [...document.querySelectorAll('#app b')].filter((b) => b !== window.__logo).length,
      scripts: document.querySelectorAll('#app script').length,
      handlers: all.filter((e) => Array.from(e.attributes).some((a) => /^on/i.test(a.name))).length,
      rowSubject: document.querySelector('.mv-row-subject').textContent,
      readSubject: document.querySelector('.mv-subject').textContent,
      rowFrom: document.querySelector('.mv-row-from').textContent,
      label: document.querySelector('.mv-side-item[data-label] .mv-side-name').textContent,
      att: document.querySelector('.mv-att-name').textContent,
    }
  })
  const app = await inApp()
  ok(app.imgs === 0 && app.bolds === 0 && app.scripts === 0 && app.handlers === 0,
    `no element in the app document was made from message text (img ${app.imgs}, b ${app.bolds} beside the wordmark, script ${app.scripts}, on* ${app.handlers})`)
  await p.evaluate(() => document.querySelector('.mv-subject').insertAdjacentHTML('beforeend', '<b class="m-logo-word" id="planted">x</b>'))
  const planted = await inApp()
  await p.evaluate(() => document.getElementById('planted').remove())
  ok(planted.bolds === 1 && (await inApp()).bolds === 0, `control: a <b> put into the subject is counted, even with the wordmark's class (${planted.bolds})`)
  ok(app.rowSubject === SUBJECT && app.readSubject === SUBJECT, `a subject that is markup is shown as its characters (${app.rowSubject})`)
  ok(app.rowFrom === SENDER.replace(/"/g, ''), `so is a sender name (${app.rowFrom})`)
  ok(app.label === LABEL, `and a label name (${app.label})`)
  ok(app.att.includes('img src=x onerror'), `and an attachment's file name, made safe to save under (${app.att})`)
  ok(await p.evaluate(() => typeof window.PWNED) === 'undefined', 'and still nothing ran')

  // ── loading images, on request
  await p.click('.mv-notice[data-kind="remote"] button:has-text("Load for this message")')
  await p.frameLocator('iframe.m-frame').locator('img[src^="https://img.example/"]').first().waitFor({ state: 'attached' })
  await p.waitForTimeout(600)
  const asked = [...new Set(requests)].sort()
  ok(JSON.stringify(asked) === JSON.stringify(['https://img.example/one.png', 'https://img.example/two.png']),
    `"Load for this message" requests exactly the two pictures: not the tracking pixel, and nothing from any style (${JSON.stringify(asked)})`)
  ok(await p.locator('.mv-notice[data-kind="remote"]').count() === 0 && await p.locator('.mv-notice[data-kind="trackers"]').count() === 1,
    'the blocked-images notice is gone; the tracker stays removed')
  ok(await p.locator('.mv-notice button').allTextContents().then((l) => !l.some((x) => /sender/i.test(x))), 'no choice is offered for a sender')

  // ── a reply and a forward, written while that message's images are allowed
  await p.evaluate(() => localStorage.setItem('bento-mail-from', 'Me <you@example.com>'))
  const drafts = () => p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'drafts')?.messages.map((m) => ({ raw: m.raw, subject: m.sum.subject })) ?? [])
  const inComposer = () => p.evaluate(() => {
    const c = document.querySelector('.mv-compose')
    // plain text, or the formatted body read as the text it shows
    return { text: c.querySelector('textarea')?.value ?? c.querySelector('.mv-rt-body').innerText, made: c.querySelectorAll('img, iframe, a, style, link, script, svg:not([aria-hidden]) script, object, embed').length, frames: document.querySelectorAll('.mv-compose iframe').length }
  })
  const noMarkup = (text) => !/https?:\/\/(?:img|track|evil)\.example|<img|<a\s|href\s*=|<style|style\s*=|url\(|@import|javascript:/i.test(text)
  // formatted (the default) and plain text: the composer's two bodies
  for (const [key, prefix0, mode] of [['r', 'Re:', 'rich'], ['f', 'Fwd:', 'rich'], ['r', 'Re:', 'plain'], ['f', 'Fwd:', 'plain']]) {
    const prefix = mode === 'plain' ? `${prefix0} (plain text)` : prefix0
    await p.evaluate((m) => localStorage.setItem('bento-mail-compose-format', m), mode)
    await p.locator('.mv-subject').click()
    requests.length = 0
    await p.keyboard.press(key)
    await p.waitForSelector('.mv-compose')
    const c = await inComposer()
    const body = c.text.split(/\n/).filter((l) => !/^(Subject|From|Date|To): /.test(l)).join('\n')
    ok(c.text.includes('Visible text of the message.') && noMarkup(body) && c.made === 0,
      `${prefix} the composer quotes the message's text, with no address, style or element from its HTML (${c.made} elements)`)
    const had = (await drafts()).length
    await p.locator('.mv-compose button', { hasText: 'Save draft' }).click()
    await p.waitForSelector('.mv-compose', { state: 'detached' })
    const saved = (await drafts()).slice(had)
    const raw = saved[0]?.raw ?? ''
    const decoded = raw.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    const content = decoded.slice(decoded.indexOf('\r\n\r\n'))
      .split(/\r?\n/).filter((l) => !/^(Subject|From|Date|To|Content-[A-Za-z-]+): |filename/.test(l)).join('\n')
    if (mode === 'plain' || key === 'f') {
      // a forward has no quote marks, so in the formatted body it has no
      // formatting either, and a message with none stays one text/plain part
      ok(saved.length === 1 && raw.includes('text/plain') && !/text\/html/i.test(raw) && content.includes('Visible text of the message.') && noMarkup(content),
        `${prefix} the saved draft is plain text: no HTML part, remote address, href or style`)
    } else {
      // the HTML part is the composer's own: the allowlist, with the message as text in a quote
      const html = content.slice(content.indexOf('<!DOCTYPE html>'))
      const tags = [...html.matchAll(/<\/?([a-zA-Z0-9]+)/g)].map((m) => m[1].toLowerCase())
      ok(saved.length === 1 && raw.includes('text/plain') && /text\/html/i.test(raw) && html.includes('Visible text of the message.') && noMarkup(content)
        && tags.includes('blockquote') && tags.every((t) => ['html', 'head', 'meta', 'body', 'div', 'br', 'blockquote'].includes(t)),
        `${prefix} the saved draft's HTML is the composer's own (${[...new Set(tags)].join(' ')}): the message as text, no remote address, href or style`)
    }
    await p.waitForTimeout(300)
    ok(requests.length === 0, `${prefix} writing and saving it requested nothing (${JSON.stringify(requests)})`)
  }

  // ── import
  const importedRaw = hostileRaw.replace('<hostile@evil.example>', '<imported@evil.example>').replace('Reply-To: other@evil.example\r\n', '').replace(/^Subject: .*$/m, 'Subject: Imported hostile')
  requests.length = 0
  await p.setInputFiles('.mv-file', { name: 'hostile.eml', mimeType: 'message/rfc822', buffer: Buffer.from(importedRaw, 'latin1') })
  await p.locator('.mv-row', { hasText: 'Imported hostile' }).waitFor()
  await p.waitForTimeout(300)
  const importedQuiet = requests.length
  const openMsg = async (page, subject, text) => {
    requests.length = 0
    await page.locator('.mv-row', { hasText: subject }).click()
    // a conversation that ends in a draft opens with the message folded
    const folded = page.locator('.mv-msg[data-id="m-hostile"][data-open="false"] .mv-from')
    if (subject === SUBJECT && await folded.count()) await folded.click()
    await page.frameLocator('iframe.m-frame').locator(`text=${text}`).waitFor()
    await page.waitForTimeout(400)
    return [...new Set(requests)]
  }
  const importedOpen = await openMsg(p, 'Imported hostile', 'Visible text of the message.')
  const importedFrame = await p.evaluate(() => document.querySelector('iframe.m-frame').getAttribute('sandbox'))
  ok(importedQuiet === 0 && importedOpen.length === 0 && importedFrame === '' && await p.evaluate(() => typeof window.PWNED) === 'undefined',
    `importing a hostile .eml and opening it requests nothing and runs nothing (${importedQuiet}, ${JSON.stringify(importedOpen)})`)

  // ── the choice covers one message while it is open: no sender, nothing saved
  const same = await openMsg(p, 'Same sender', 'Visible text of same-sender.')
  ok(same.length === 0, `another message from the same From address still loads nothing (${JSON.stringify(same)})`)
  const other = await openMsg(p, 'Other sender', 'Visible text of other-sender.')
  ok(await p.locator('.mv-notice[data-kind="first"]').textContent() === 'First message from this address', 'a first-time sender is marked')
  ok(other.length === 0, `and so does a different sender's (${JSON.stringify(other)})`)
  const again = await openMsg(p, SUBJECT, 'Visible text of the message.')
  ok(again.length === 0 && await p.locator('.mv-notice[data-kind="remote"]').count() === 1, `opening the allowed message again asks again (${JSON.stringify(again)})`)

  // Allow it, fold and unfold it: a redraw is not a second yes.
  await p.click('.mv-notice[data-kind="remote"] button:has-text("Load for this message")')
  await p.frameLocator('iframe.m-frame').locator('img[src^="https://img.example/"]').first().waitFor({ state: 'attached' })
  await p.waitForTimeout(300)
  const head = p.locator('.mv-msg[data-id="m-hostile"] .mv-from')
  await head.click()
  await p.locator('iframe.m-frame').waitFor({ state: 'detached' })
  requests.length = 0
  await head.click()
  await p.frameLocator('iframe.m-frame').locator('text=Visible text of the message.').waitFor()
  await p.waitForTimeout(400)
  ok(requests.length === 0 && await p.locator('.mv-notice[data-kind="remote"]').count() === 1, `folding and unfolding it asks again (${JSON.stringify(requests)})`)

  // Allow it again, then really save the file and open that file. The list an
  // earlier development build kept is planted too, naming this sender.
  await p.click('.mv-notice[data-kind="remote"] button:has-text("Load for this message")')
  await p.frameLocator('iframe.m-frame').locator('img[src^="https://img.example/"]').first().waitFor({ state: 'attached' })
  const legacy = await p.evaluate(() => {
    const k = `bento-mail-remote-${window.bento.doc.docId}`
    localStorage.setItem(k, JSON.stringify(['mallory@evil.example']))
    delete window.showSaveFilePicker
    return k
  })
  const dl = p.waitForEvent('download')
  await p.evaluate(() => { void window.bento.save() })
  const dir = mkdtempSync(join(tmpdir(), 'bento-mail-reader-'))
  try {
    const file = join(dir, 'saved.bento.html')
    writeFileSync(file, readFileSync(await (await dl).path()))
    const q = await context.newPage()
    popups.length = 0
    q.on('pageerror', (e) => errors.push(e.message))
    // Planted before the app starts, so this holds where each file has its own storage too.
    await q.addInitScript((k) => { if (window === top && !sessionStorage.planted) { sessionStorage.planted = '1'; localStorage.setItem(k, JSON.stringify(['mallory@evil.example'])) } }, legacy)
    await q.goto(pathToFileURL(file).href)
    await q.waitForSelector('.mv-row')
    const planted = await q.evaluate(() => sessionStorage.planted)
    for (const [subject, text] of [[SUBJECT, 'Visible text of the message.'], ['Same sender', 'Visible text of same-sender.']]) {
      const asked2 = await openMsg(q, subject, text)
      ok(asked2.length === 0 && await q.locator('.mv-notice[data-kind="remote"]').count() === 1, `after saving, closing and reopening the file, ${JSON.stringify(text)} still loads nothing (${JSON.stringify(asked2)})`)
    }
    ok(planted === '1' && await q.evaluate((k) => localStorage.getItem(k), legacy) === null, 'and an earlier build\'s list of senders is ignored and removed')
    await q.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  // ── a conversation of several messages: each open one is one stop
  {
    const part = (n) => stored(`th${n}`, [`From: P${n} <p${n}@else.example>`, 'To: you@example.com', `Subject: ${n > 1 ? 'Re: ' : ''}Long thread`, `Date: Mon, 0${n} Dec 2025 10:00:00 +0000`,
      `Message-ID: <th${n}@x.example>`, ...(n > 1 ? ['In-Reply-To: <th1@x.example>', 'References: <th1@x.example>'] : []), 'MIME-Version: 1.0', 'Content-Type: text/html; charset=utf-8', '',
      `<p>Part ${n}.</p><div style="height:2000px"></div><p>End.</p>`, ''].join('\r\n'), { seen: true })
    await p.evaluate((list) => {
      const d = JSON.parse(window.bento.serialize())
      for (const f of d.folders) f.messages = []
      d.folders.find((f) => f.role === 'inbox').messages.push(...list)
      window.bento.loadDoc(JSON.stringify(d))
    }, [1, 2, 3].map(part))
    await p.locator('.mv-row', { hasText: 'Long thread' }).click()
    await p.locator('.mv-msg').nth(2).waitFor()
    for (const id of ['th1', 'th2', 'th3']) if (await p.locator(`.mv-msg[data-id="${id}"][data-open="false"]`).count()) await p.locator(`.mv-msg[data-id="${id}"] .mv-from`).click()
    for (const n of [1, 2, 3]) await p.frameLocator(`.mv-msg[data-id="th${n}"] iframe.m-frame`).locator('text=End.').waitFor()
    ok(await p.locator('iframe.m-frame').count() === 3, 'three messages of a conversation are open, each in a frame')
    await p.locator('.mv-msg').first().locator('.mv-msg-side button').last().focus()
    const seen = []
    for (let i = 0; i < 40 && seen.filter((x) => x).length < 3; i++) {
      await press(TAB)
      const id = await p.evaluate(() => { const a = document.activeElement; return a?.matches('iframe.m-frame') ? a.closest('.mv-msg').dataset.id : '' })
      if (id) {
        await p.keyboard.press('PageDown')
        const inner = await (await p.$(`.mv-msg[data-id="${id}"] iframe.m-frame`)).contentFrame()
        let y = 0
        for (let k = 0; k < 30 && y <= 100; k++) { await p.waitForTimeout(50); y = await inner.evaluate(() => document.scrollingElement.scrollTop) }
        const inView = await p.evaluate(() => {
          const r = document.activeElement.getBoundingClientRect(), s = document.querySelector('.mv-read-scroll').getBoundingClientRect()
          return Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top)
        })
        seen.push(`${id}:${y > 100 && inView > 100}`)
      } else seen.push('')
    }
    await press(TAB)
    const gone = await p.evaluate(() => !document.activeElement?.matches('iframe.m-frame'))
    ok(seen.filter((x) => x).join() === 'th1:true,th2:true,th3:true' && gone, `Tab stops once in each, in order, brings it into view, Page Down scrolls that one, and Tab goes on after the last (${seen.filter((x) => x)}, ${gone})`)
  }

  // ── a sender's own style cannot take the keyboard or the ring away
  {
    const SHEETS = { contents: 'body{display:contents!important}', hidden: 'html body{visibility:hidden!important} body *{visibility:visible}', faded: 'body::after{opacity:0!important;border:0!important}',
      covered: 'html::after{content:"";position:absolute;inset:0;background:#fff;z-index:2147483647}', moved: 'body{transform:translateX(0);will-change:transform;filter:blur(0)}' }
    for (const [name, css] of Object.entries(SHEETS)) {
      const m = stored(`css-${name}`, ['From: C <c@else.example>', 'To: you@example.com', `Subject: Sheet ${name}`, 'Date: Mon, 01 Dec 2025 10:00:00 +0000', `Message-ID: <css-${name}@x.example>`, 'MIME-Version: 1.0',
        'Content-Type: text/html; charset=utf-8', '', `<html><head><style>${css}</style></head><body><p>Styled.</p><div style="height:2000px"></div></body></html>`, ''].join('\r\n'), { seen: true })
      await p.evaluate((m) => {
        const d = JSON.parse(window.bento.serialize())
        for (const f of d.folders) f.messages = []
        d.folders.find((f) => f.role === 'inbox').messages.push(m)
        window.bento.loadDoc(JSON.stringify(d))
      }, m)
      await p.locator('.mv-row', { hasText: `Sheet ${name}` }).click()
      await p.frameLocator('iframe.m-frame').locator('text=Styled.').waitFor({ state: 'attached' })
      const kept = await (await mf()).evaluate(() => [...document.querySelectorAll('body style')].map((s) => s.textContent).join('').length)
      await p.locator('.mv-msg-side button').last().focus()
      let hit = false
      for (let i = 0; i < 6 && !hit; i++) { await press(TAB); hit = await p.evaluate(() => !!document.activeElement?.matches('iframe.m-frame')) }
      const first = await ring(p.locator('iframe.m-frame'))
      await p.keyboard.press('PageDown')
      let y = 0
      for (let k = 0; k < 30 && y <= 100; k++) { await p.waitForTimeout(50); y = await (await mf()).evaluate(() => document.scrollingElement.scrollTop) }
      const after = await ring(p.locator('iframe.m-frame'))
      await press(TAB)
      const gone = await p.evaluate(() => !document.activeElement?.matches('iframe.m-frame'))
      ok(kept > 0 && hit && first === 3 && y > 100 && after === 3 && gone, `a message styled "${css}": Tab still reaches it, the ring stays on screen as it scrolls, Tab leaves (${[kept > 0, hit, first, y > 100, after, gone]})`)
    }
  }

  // ── list mail: named trackers and unsubscribe
  const MC = 'https://us1.list-manage.com/track/open.php?u=1&id=2'
  const listMsg = (id, subject, unsub, post, html) => stored(id, [
    'From: Shop News <news@shop.example>', 'To: you@example.com', `Subject: ${subject}`, 'Date: Tue, 1 Dec 2026 10:00:00 +0000',
    `Message-ID: <${id}@shop.example>`, `List-Unsubscribe: ${unsub}`, ...(post ? [`List-Unsubscribe-Post: ${post}`] : []),
    'MIME-Version: 1.0', 'Content-Type: text/html; charset=utf-8', '', html, '',
  ].join('\r\n'))
  const LIST = [
    listMsg('m-list', 'Weekly sale', '<mailto:leave@lists.shop.example?subject=unsubscribe>,\r\n <https://unsub.example/u/abc?t=secret-token>', 'List-Unsubscribe=One-Click',
      `<p>Visible text of the sale.</p><img src="https://img.example/news.png" width="300" height="80"><img src="${MC}" width="600" height="20">` +
      '<img src="https://t.hubspotemail.net/e2t/to/abc" width="1" height="1"><img src="https://px.example/p.gif" width="1" height="1">'),
    listMsg('m-list-mail', 'Other list', '<mailto:leave@lists.other.example?subject=Remove%20me&body=Please%20remove%20me.>', '', '<p>Visible text of the other list.</p>'),
    listMsg('m-list-page', 'Page list', '<http://unsub.example/page/xyz?who=you>', 'List-Unsubscribe=One-Click', '<p>Visible text of the page list.</p>'),
  ]
  await p.evaluate((list) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    d.folders.find((f) => f.role === 'inbox').messages.push(...list)
    window.bento.loadDoc(JSON.stringify(d))
  }, LIST)
  // list mail is in the inbox's Newsletters split (screener.ts), not People
  await p.click('.mv-split[data-split="news"]')
  await p.locator('.mv-row', { hasText: 'Weekly sale' }).waitFor()
  const toast = () => p.evaluate(() => document.querySelector('.m-toast')?.textContent ?? '')
  const sale = await openMsg(p, 'Weekly sale', 'Visible text of the sale.')
  const line = await p.locator('.mv-notice[data-kind="trackers"] .mv-notice-text').textContent()
  ok(line === 'Blocked 3 trackers from Mailchimp, HubSpot and 1 more', `the tracker line names who runs them (${line})`)
  ok(sale.length === 0, `opening list mail requests nothing (${JSON.stringify(sale)})`)
  requests.length = 0
  await p.click('.mv-notice[data-kind="remote"] button:has-text("Load for this message")')
  await p.frameLocator('iframe.m-frame').locator('img[src="https://img.example/news.png"]').waitFor({ state: 'attached' })
  await p.waitForTimeout(500)
  const allowed = [...new Set(requests)]
  ok(JSON.stringify(allowed) === JSON.stringify(['https://img.example/news.png']),
    `after "Load for this message" only the ordinary picture is requested: not the Mailchimp image at 600×20, nor the HubSpot or unknown pixel (${JSON.stringify(allowed)})`)
  ok(await p.locator('.mv-notice[data-kind="trackers"]').count() === 1, 'and the tracker line stays')
  await p.click('.mv-notice[data-kind="trackers"] button:has-text("Details")')
  await p.waitForSelector('.mv-trkdlg')
  const listed2 = await p.evaluate(() => Array.from(document.querySelectorAll('.mv-trk-item')).map((li) => [li.querySelector('.mv-trk-name').textContent, li.querySelector('.mv-trk-host').textContent, li.dataset.why]))
  ok(JSON.stringify(listed2) === JSON.stringify([['Mailchimp', 'us1.list-manage.com', 'host'], ['HubSpot', 't.hubspotemail.net', 'host'], ['Unknown tracker', 'px.example', 'pixel']]),
    `Details lists each tracker by name and host, never its path (${JSON.stringify(listed2)})`)
  await p.keyboard.press('Escape')

  ok(await p.locator('.mv-msg[data-id="m-list"] .mv-unsub').textContent() === 'Unsubscribe', 'list mail has an Unsubscribe button in its header')
  await p.locator('.mv-subject').click()
  requests.length = 0
  await p.keyboard.press('Shift+U')
  await p.waitForSelector('.mv-unsubdlg')
  const ask = await p.evaluate(() => ({ host: document.querySelector('.mv-unsubdlg .mv-link-host')?.textContent, all: document.querySelector('.mv-unsubdlg').textContent }))
  ok(ask.host === 'unsub.example' && !ask.all.includes('secret-token') && !ask.all.includes('/u/abc'), `U asks first, naming the host and not the address (${ask.host})`)
  ok(requests.length === 0 && posts.length === 0, 'asking sends nothing')
  // Offline, the browser refuses a request before the proxy could see it. This
  // one would be the app's own page asking, which route() does see.
  const tried = []
  const spy = (r) => { tried.push(r.request().url()); return r.abort() }
  await context.route(/^https?:/, spy)
  await context.setOffline(true)
  await p.locator('.mv-unsubdlg button', { hasText: /^Unsubscribe$/ }).click()
  await p.waitForTimeout(300)
  ok(tried.length === 0 && posts.length === 0 && requests.length === 0 && await toast() === 'You are offline. Nothing was sent.', `offline, nothing is even tried and it says so (${JSON.stringify(tried)}, ${await toast()})`)
  await context.setOffline(false)
  await context.unroute(/^https?:/, spy)
  await p.locator('.mv-msg[data-id="m-list"] .mv-unsub').click()
  await p.waitForSelector('.mv-unsubdlg')
  await p.locator('.mv-unsubdlg button', { hasText: /^Unsubscribe$/ }).click()
  await p.waitForFunction(() => document.querySelector('.m-toast')?.textContent.startsWith('Asked'))
  await p.waitForTimeout(200)
  const post = posts[0] ?? { headers: {} }
  ok(posts.length === 1 && post.url === 'https://unsub.example/u/abc?t=secret-token' && post.body === 'List-Unsubscribe=One-Click',
    `one POST of List-Unsubscribe=One-Click to the header's https address (${JSON.stringify(posts.map((x) => [x.url, x.body]))})`)
  ok(!post.headers.cookie && !post.headers.referer && /x-www-form-urlencoded/.test(post.headers['content-type'] ?? ''),
    `with no cookie and no referrer, as a form (${JSON.stringify(post.headers)})`)
  ok(await toast() === 'Asked unsub.example to unsubscribe you', `and says so (${await toast()})`)

  await openMsg(p, 'Other list', 'Visible text of the other list.')
  const draftsBefore = (await drafts()).length
  await p.locator('.mv-subject').click()
  await p.keyboard.press('Shift+U')
  await p.waitForSelector('.mv-compose')
  const draft = await p.evaluate(() => {
    const c = document.querySelector('.mv-compose')
    return { fields: Array.from(c.querySelectorAll('input.mv-input-line')).map((i) => i.value), text: c.querySelector('textarea').value, title: c.querySelector('.mv-dialog-title').textContent }
  })
  const saved = (await drafts()).slice(draftsBefore)
  ok(draft.fields[0] === 'leave@lists.other.example' && draft.fields[2] === 'Remove me' && draft.text === 'Please remove me.\n' && draft.title === 'Unsubscribe by email',
    `a mailto: header opens a draft to its address with its subject and body, for review (${JSON.stringify(draft)})`)
  ok(saved.length === 1 && saved[0].subject === 'Remove me' && /^To: leave@lists\.other\.example/m.test(saved[0].raw), `and it is already in Drafts (${saved.length})`)
  await p.keyboard.press('Escape')
  await p.locator('.mv-compose').waitFor({ state: 'detached' })

  await openMsg(p, 'Page list', 'Visible text of the page list.')
  await p.evaluate(() => { window.__opens = []; window.open = (...a) => { window.__opens.push(a); return null } })
  requests.length = 0
  const postsBefore = posts.length
  await p.locator('.mv-subject').click()
  await p.keyboard.press('Shift+U')
  await p.waitForSelector('.mv-unsubdlg')
  const page2 = await p.evaluate(() => ({ host: document.querySelector('.mv-unsubdlg .mv-link-host')?.textContent, warns: Array.from(document.querySelectorAll('.mv-unsubdlg .mv-link-warn')).map((n) => n.textContent), opens: window.__opens.length }))
  ok(page2.host === 'unsub.example' && page2.warns.some((w) => w.includes('not encrypted')) && page2.opens === 0,
    `an http address is never posted to: it is a page to open, with a warning, and nothing opens yet (${JSON.stringify(page2)})`)
  await p.locator('.mv-unsubdlg button', { hasText: /^Open$/ }).click()
  const opens2 = await p.evaluate(() => window.__opens)
  ok(JSON.stringify(opens2) === JSON.stringify([['http://unsub.example/page/xyz?who=you', '_blank', 'noopener,noreferrer']]) && posts.length === postsBefore && requests.length === 0,
    `Open asks for that address with noopener and noreferrer, and nothing is posted (${JSON.stringify(opens2)})`)
  // On a phone the Unsubscribe button must not push the date off the card.
  await p.setViewportSize({ width: 375, height: 760 })
  await p.waitForTimeout(200)
  const phone = await p.evaluate(() => {
    const card = document.querySelector('.mv-msg[data-id="m-list-page"]').getBoundingClientRect()
    const date = document.querySelector('.mv-msg[data-id="m-list-page"] .mv-msg-date').getBoundingClientRect()
    const unsub = document.querySelector('.mv-msg[data-id="m-list-page"] .mv-unsub').getBoundingClientRect()
    return { card: [card.left, card.right], date: [date.left, date.right], unsub: [unsub.left, unsub.right], visible: date.width > 0 && unsub.width > 0 }
  })
  ok(phone.visible && phone.date[0] >= phone.card[0] && phone.date[1] <= phone.card[1] && phone.unsub[0] >= phone.card[0] && phone.unsub[1] <= phone.card[1],
    `at 375px the date and Unsubscribe both fit inside the message card (${JSON.stringify(phone)})`)
  await p.setViewportSize({ width: 1440, height: 900 })

  // WebKit reports the rig's own contentDocument probe above as one page error.
  const probe = ENGINE === webkit ? errors.filter((e) => /^Blocked a frame .*lacks the "allow-same-origin" flag/.test(e)) : []
  ok(probe.length <= 1 && errors.length === probe.length, `no page error (${JSON.stringify(errors)})`)

  // ── a large mailbox draws within the bound
  const big = []
  for (let i = 0; i < 5000; i++) {
    const reply = i % 3 !== 0
    big.push(stored(`m-${i}`, buildMessage({
      from: { name: `Sender ${i % 40}`, addr: `sender${i % 40}@example.org` }, to: [{ name: '', addr: 'you@example.com' }],
      subject: `Subject ${reply ? i - (i % 3) : i}`, text: `Message number ${i}.\nA second line of text for the snippet.\n`,
      date: Date.UTC(2026, 0, 1) + i * 600_000, messageId: `big-${i}@example.org`, inReplyTo: reply ? `big-${i - 1}@example.org` : undefined,
    }), { seen: i % 4 === 0 }))
  }
  // back to the People split (the list mail above was read under Newsletters)
  await p.click('.mv-split[data-split="people"]')
  const before = requests.length
  const timing = await p.evaluate(async (messages) => {
    const d = JSON.parse(window.bento.serialize())
    // a fresh file opens with sample mail and events: start from an empty mailbox
    for (const f of d.folders) f.messages = []
    for (const c of d.calendars) c.events = []
    d.labels = []
    d.folders.find((f) => f.role === 'inbox').messages = messages
    const json = JSON.stringify(d)
    const t0 = performance.now()
    window.bento.loadDoc(json)
    const rows = document.querySelectorAll('.mv-row').length
    const built = performance.now() - t0
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    return { rows, built, painted: performance.now() - t0, count: document.querySelector('.mv-list-count').textContent, bytes: json.length }
  }, big)
  ok(timing.rows === 200 && timing.count === '1,667 conversations', `5,000 messages: the list draws a window of rows over all the conversations (${timing.rows} rows, ${timing.count})`)
  ok(timing.painted < LIST_BOUND_MS, `from loadDoc to a painted list in ${timing.painted.toFixed(0)} ms (rows built in ${timing.built.toFixed(0)} ms; bound ${LIST_BOUND_MS} ms; ${(timing.bytes / 1e6).toFixed(1)} MB document)`)
  await p.evaluate(() => { const b = document.querySelector('.mv-rows'); b.scrollTop = b.scrollHeight })
  await p.waitForFunction(() => document.querySelectorAll('.mv-row').length > 200)
  ok(await p.locator('.mv-row').count() === 400, 'scrolling to the end draws the next window of rows')
  ok(requests.length === before, 'and a large mailbox makes no request either')
  await p.close()
} finally {
  await browser.close()
  await net.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
