// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail on a phone and a tablet: swipe to triage, driven by real touch
// input (CDP Input.dispatchTouchEvent, which goes through the browser's own
// gesture recognition, so `touch-action` and pointercancel are real), and the
// sizes and layouts a finger needs. The decisions themselves (slop, angle,
// threshold, flick, the stored choice) are in test-mail-swipe.ts.
//
//   npm run build:single --prefix mail && node scripts/test-mail-touch-browser.mjs
//
// Motion is MEASURED (getBoundingClientRect during the drag), never read back
// from the style the code wrote. Every request is aborted and recorded, and
// any is a failure.
import { summarize } from '../mail/src/mime.ts'

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const { chromium, devices } = pw
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

// Forty plain conversations, so the list scrolls on any screen.
const raw = (i) => [
  `From: Sender ${i} <s${i}@example.org>`, 'To: You <you@example.com>', `Subject: Conversation ${String(i).padStart(2, '0')}`,
  `Date: ${new Date(Date.UTC(2026, 11, 20, 12, 60 - i)).toUTCString()}`, `Message-ID: <c${i}@example.org>`,
  'Content-Type: text/plain; charset=utf-8', '', `Body of conversation ${i}.`, '',
].join('\r\n')
const MESSAGES = Array.from({ length: 40 }, (_, i) => { const r = raw(i + 1); return { id: `m${i + 1}`, raw: r, sum: summarize(r), flags: {}, labels: [], added: i + 1 } })

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const requests = [], errors = []

async function open(device, extra = {}) {
  const context = await browser.newContext({ ...device, ...extra })
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  await context.addInitScript(() => { try { localStorage.setItem('bento-mail-from', 'Me <me@example.com>') } catch { /* fine */ } })
  const p = await context.newPage()
  p.setDefaultTimeout(5000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))
  await p.evaluate((msgs) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    d.folders.find((f) => f.role === 'inbox').messages.push(...msgs)
    window.bento.loadDoc(JSON.stringify(d))
  }, MESSAGES)
  await p.waitForFunction(() => document.querySelectorAll('.mv-row').length >= 20)
  const cdp = await context.newCDPSession(p)
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(x), y: Math.round(y) }] })
  /** a finger from (x, y) by (dx, dy) in `steps` moves; `during` runs before it lifts */
  const drag = async (x, y, dx, dy, steps = 12, during) => {
    await touch('touchStart', x, y)
    for (let i = 1; i <= steps; i++) { await touch('touchMove', x + (dx * i) / steps, y + (dy * i) / steps); await p.waitForTimeout(16) }
    const seen = during ? await during() : undefined
    await touch('touchEnd')
    return seen
  }
  return { context, p, drag }
}

/** where a conversation is, in the file */
const folderOf = (p, subject) => p.evaluate((s) => window.bento.doc.folders.find((f) => f.messages.some((m) => m.sum.subject === s))?.role ?? null, subject)
const rowBox = (p, subject) => p.evaluate((s) => {
  const row = [...document.querySelectorAll('.mv-row')].find((r) => r.querySelector('.mv-row-subject')?.textContent === s)
  if (!row) return null
  const r = row.getBoundingClientRect()
  return { x: r.x, y: r.y, w: r.width, h: r.height }
}, subject)
const strip = (p) => p.evaluate(() => { const s = document.querySelector('.mv-swipe'); return s ? { text: s.textContent, armed: s.classList.contains('mv-swipe-armed'), side: s.dataset.side } : null })
const settle = (p) => p.waitForTimeout(450)

/** buttons in view that a finger can hit, smaller than 44 by 44 */
const smallTargets = (p, scope) => p.evaluate((scope) => [...document.querySelectorAll(scope)].filter((n) => {
  const r = n.getBoundingClientRect()
  if (!r.width || !r.height || getComputedStyle(n).visibility === 'hidden') return false
  return r.width < 44 || r.height < 44
}).map((n) => `${(n.getAttribute('aria-label') || n.title || n.className).split('\n')[0]} ${Math.round(n.getBoundingClientRect().width)}x${Math.round(n.getBoundingClientRect().height)}`)
  .filter((x, i, all) => all.indexOf(x) === i), scope)
const TARGETS = '.m-bar button, .mv-toolbar button, .mv-list-head button, .mv-row .mv-star, .mv-replybar button'
/** controls past the edge of the screen, and whether the page scrolls sideways */
const overflow = (p) => p.evaluate(() => {
  const W = innerWidth, out = []
  if (document.documentElement.scrollWidth > W) out.push(`page ${document.documentElement.scrollWidth} > ${W}`)
  for (const n of document.querySelectorAll('.m-bar button, .mv-toolbar button, .mv-list-head button, .mv-replybar button, .mv-search')) {
    const r = n.getBoundingClientRect()
    if (r.width && (r.right > W + 0.5 || r.left < -0.5)) out.push(`${n.getAttribute('aria-label') || n.className} at ${Math.round(r.left)}..${Math.round(r.right)}`)
  }
  return out
})

/** One section on a fresh page: an exception fails it alone, so every
 *  section reports, also against a build without the feature. */
async function section(title, device, extra, fn) {
  console.log(title)
  let context
  try {
    const s = await open(device, extra)
    context = s.context
    await fn(s)
  } catch (e) {
    ok(false, `${title}: ${String(e.message).split('\n')[0]}`)
  } finally { await context?.close() }
}
const S1 = 'Conversation 01', S2 = 'Conversation 02', S3 = 'Conversation 03'

try {
  // ───────────────────────────────────────────────────────────── a phone
  await section('iPhone 13: swipe right to archive, and Undo', devices['iPhone 13'], {}, async ({ p, drag }) => {
      ok(await p.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the page sees a touch screen')
      let b = await rowBox(p, S1)
      const y = b.y + b.h / 2
      // a right swipe past the threshold: the row follows, the strip says Archive
      const mid = await drag(40, y, 220, 4, 12, async () => ({ box: await rowBox(p, S1), strip: await strip(p) }))
      ok(mid.box && mid.box.x > 150, `the row follows the finger: it is drawn ${Math.round(mid.box?.x ?? 0)}px to the right while the finger is down`)
      ok(mid.strip?.text === 'Archive' && mid.strip.armed && mid.strip.side === 'right', `behind it the strip says Archive, armed past the threshold (${JSON.stringify(mid.strip)})`)
      ok(await folderOf(p, S1) === 'inbox', 'nothing has run while the finger is down')
      await settle(p)
      ok(await rowBox(p, S1) === null, 'a right swipe past the threshold archives: the row is gone')
      ok(await folderOf(p, S1) === 'archive', 'and the conversation is in Archive')
      const undo = p.locator('.m-history button').first()
      ok(await undo.isVisible() && /Archive/.test(await undo.getAttribute('title') ?? ''), `the phone's bar shows Undo, naming the archive (${await undo.getAttribute('title')})`)
      ok(/Archived/.test(await p.locator('.m-toast').textContent()), 'the toast says what happened, as for e')
      await undo.tap()
      ok(await folderOf(p, S1) === 'inbox' && await rowBox(p, S1) !== null, 'one tap on Undo brings it back')
      ok(await p.locator('.mv-swipe').count() === 0, 'and no strip is left behind')
  })

  await section('iPhone 13: what is not a swipe', devices['iPhone 13'], {}, async ({ p, drag }) => {
      let b

      // a short swipe: follows, then snaps back with nothing changed
      const rev = await p.evaluate(() => window.bento.store.rev)
      b = await rowBox(p, S2)
      const short = await drag(60, b.y + b.h / 2, 50, 0, 6, () => rowBox(p, S2))
      ok(short && short.x > 30 && short.x < 70, `a short swipe moves the row (${Math.round(short?.x ?? 0)}px)`)
      await settle(p)
      b = await rowBox(p, S2)
      ok(b && Math.abs(b.x) < 0.5, `and it snaps back on release (${b && Math.round(b.x)}px)`)
      ok(await folderOf(p, S2) === 'inbox' && await p.evaluate(() => window.bento.store.rev) === rev, 'with no change to the file')
      ok(await p.evaluate(() => document.querySelector('.mv')?.dataset.pane) === 'list', 'and it opened nothing')

      // a vertical scroll that drifts sideways is a scroll
      b = await rowBox(p, S3)
      const top0 = await p.evaluate(() => document.querySelector('.mv-rows').scrollTop)
      const drift = await drag(120, b.y + b.h / 2 + 200, 120, -260, 16, () => rowBox(p, S3))
      await settle(p)
      const top1 = await p.evaluate(() => document.querySelector('.mv-rows').scrollTop)
      ok(top1 > top0 + 100, `a vertical drag scrolls the list (${top0} → ${top1})`)
      ok(!drift || Math.abs(drift.x) < 0.5, `and a row under it never moved sideways (${drift && Math.round(drift.x)})`)
      ok(await p.evaluate(() => window.bento.store.rev) === rev && await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'archive')?.messages.length ?? 0) === 0,
        'and nothing was archived, although the finger drifted 120px to the right')
      await p.evaluate(() => { document.querySelector('.mv-rows').scrollTop = 0 })

      // a mouse drag is not a swipe
      b = await rowBox(p, S3)
      await p.mouse.move(40, b.y + b.h / 2); await p.mouse.down()
      for (let i = 1; i <= 10; i++) await p.mouse.move(40 + i * 25, b.y + b.h / 2)
      const mouseMid = await rowBox(p, S3)
      await p.mouse.up()
      await settle(p)
      ok(Math.abs(mouseMid.x) < 0.5 && await folderOf(p, S3) === 'inbox', `a mouse drag moves nothing and archives nothing (${Math.round(mouseMid.x)}px)`)
  })

  await section('iPhone 13: swipe left to delete', devices['iPhone 13'], {}, async ({ p, drag }) => {
      const b = await rowBox(p, S2)
      await drag(330, b.y + b.h / 2, -240, 0)
      await settle(p)
      ok(await folderOf(p, S2) === 'trash' && await rowBox(p, S2) === null, 'a left swipe past the threshold moves the conversation to Trash')
      // triage then open, quickly: the tap right after a swipe is a tap
      await drag(40, b.y + b.h / 2, 240, 0)
      // once the gap the row left has closed (under 200 ms), so the row aimed at is still
      await p.waitForFunction(() => !document.querySelector('.mv-swipe, .mv-row-leaving'))
      const next = await p.evaluate(() => document.querySelectorAll('.mv-row .mv-row-subject')[1].textContent)
      const nb = await rowBox(p, next)
      await p.touchscreen.tap(160, nb.y + nb.h / 2)
      await p.waitForTimeout(150)
      ok(await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'archive')?.messages.length ?? 0) === 1 &&
        await p.evaluate(() => document.querySelector('.mv')?.dataset.pane) === 'reader' && await p.locator('.mv-subject').textContent() === next,
        `a swipe archives, and a tap a moment later opens the next conversation (${next}; ${await p.evaluate(() => document.querySelector(".mv")?.dataset.pane)} ${await p.locator(".mv-subject").textContent().catch(() => "")} ${await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === "archive")?.messages.length)}): only the swipe's own click is swallowed`)
  })

  await section('iPhone 13: sizes, a tap, the composer', devices['iPhone 13'], {}, async ({ p }) => {
      let b
      // tap targets and overflow, on the list
      ok((await smallTargets(p, TARGETS)).length === 0, `every button in the bar, the list head and the rows is at least 44px (${JSON.stringify(await smallTargets(p, TARGETS))})`)
      ok((await overflow(p)).length === 0, `nothing in the list view is past the edge of the screen (${JSON.stringify(await overflow(p))})`)

      // a tap opens
      b = await rowBox(p, S3)
      await p.touchscreen.tap(160, b.y + b.h / 2)
      await p.waitForFunction(() => document.querySelector('.mv')?.dataset.pane === 'reader')
      ok(await p.locator('.mv-subject').textContent() === S3, 'a tap opens the conversation')
      ok(await folderOf(p, S3) === 'inbox', 'and does not triage it')
      ok((await smallTargets(p, TARGETS)).length === 0, `the reader's toolbar and reply buttons are at least 44px (${JSON.stringify(await smallTargets(p, TARGETS))})`)
      ok((await overflow(p)).length === 0, `and none is past the edge (${JSON.stringify(await overflow(p))})`)
      await p.locator('.mv-read .mv-narrow-only').tap()

      // the composer is the whole screen
      await p.evaluate(() => window.bento.commands.run('mail.compose'))
      const sheet = await p.evaluate(() => { const r = document.querySelector('.mv-compose').getBoundingClientRect(); return [r.x, r.y, r.width, r.height, innerWidth, innerHeight] })
      ok(sheet[0] === 0 && sheet[1] === 0 && Math.abs(sheet[2] - sheet[4]) < 1 && Math.abs(sheet[3] - sheet[5]) < 1, `the composer is a full-screen sheet (${sheet})`)
      await p.keyboard.press('Escape')
  })

  await section('iPhone 13: Preferences, Swipe actions', devices['iPhone 13'], {}, async ({ p, drag }) => {
      let b
      await p.evaluate(() => window.bento.commands.run('app.preferences'))
      const choices = await p.locator('.m-pref-swipe[data-side="right"] option').allTextContents()
      ok(choices.includes('Archive') && choices.includes('Delete') && choices.includes('Star or unstar') && choices.includes('Nothing'), `Preferences lists the swipe choices from the commands (${JSON.stringify(choices)})`)
      await p.selectOption('.m-pref-swipe[data-side="right"]', 'mail.star')
      ok(await p.evaluate(() => JSON.parse(localStorage.getItem('bento-mail-swipe')).right) === 'mail.star', 'the choice is kept on this device')
      ok(!JSON.stringify(await p.evaluate(() => window.bento.serialize())).includes('mail.star'), 'and never in the file')
      await p.keyboard.press('Escape')
      b = await rowBox(p, S3)
      const starMid = await drag(40, b.y + b.h / 2, 220, 0, 12, () => strip(p))
      await settle(p)
      ok(starMid?.text === 'Star or unstar', `the strip shows the chosen action (${JSON.stringify(starMid)})`)
      b = await rowBox(p, S3)
      ok(await p.evaluate(() => window.bento.doc.folders.flatMap((f) => f.messages).find((m) => m.sum.subject === 'Conversation 03').flags.star) === true && b && Math.abs(b.x) < 0.5,
        'and a right swipe now stars the conversation, which stays in the list')
  })

  // ─────────────────────────────────────── reduced motion: no snap animation
  await section('iPhone 13, reduced motion, dark', devices['iPhone 13'], { reducedMotion: 'reduce', colorScheme: 'dark' }, async ({ p, drag }) => {
      const b = await rowBox(p, 'Conversation 05')
      await drag(60, b.y + b.h / 2, 50, 0, 6)
      await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())))
      const after = await rowBox(p, 'Conversation 05')
      ok(after && Math.abs(after.x) < 0.5, `with reduced motion a short swipe is back in place at the next frame, not animated (${after && after.x})`)
      ok((await overflow(p)).length === 0 && (await smallTargets(p, TARGETS)).length === 0, 'the dark theme: nothing past the edge, every target 44px')
  })

  // ───────────────────────────────────────────────────────────── a tablet
  // the sync status and a meeting about to start share the bar with the rest
  await section('iPhone 13: the bar at its fullest', devices['iPhone 13'], {}, async ({ p }) => {
      await p.evaluate(() => {
        const d = JSON.parse(window.bento.serialize()), at = new Date(Date.now() + 5 * 60000).toISOString().slice(0, 16)
        d.calendars[0].events = [{ id: 'e1', uid: 'u1', title: 'Planning', start: at, tz: 'UTC', dur: 'PT30M', allDay: false, seq: 0, location: 'https://meet.google.com/abc-defg-hij' }]
        window.bento.loadDoc(JSON.stringify(d))
      })
      await p.locator('.m-meet-join').waitFor()
      await p.evaluate(() => { const s = document.querySelector('.m-sync'); s.hidden = false; s.dataset.state = 'connected' })
      await p.addStyleTag({ content: '.m-bar * { letter-spacing: .6px !important }' })   // a wider font than this machine's
      for (const width of [390, 360]) {
        await p.setViewportSize({ width, height: 700 })
        ok((await overflow(p)).length === 0 && (await smallTargets(p, '.m-bar button')).length === 0, `${width}px, sync status and Join both showing, in wider letters: nothing past the edge, all 44px (${JSON.stringify([await overflow(p), await smallTargets(p, '.m-bar button')])})`)
      }
      await p.evaluate(() => { document.querySelector('.m-meet').hidden = true })
      ok(await p.locator('.m-sync').isVisible() && (await overflow(p)).length === 0, `and the sync status alone fits at 360px (${JSON.stringify(await overflow(p))})`)
      await p.locator('.m-logo').tap()
      ok(await p.locator('.mv-menu-item', { hasText: 'Save as…' }).count() === 1, 'the Save caret made way, and Save as is in the File menu')
  })

  for (const [name, dev] of [['iPad (gen 7)', devices['iPad (gen 7)']], ['iPad (gen 7) landscape', devices['iPad (gen 7) landscape']]]) {
    for (const scheme of ['light', 'dark']) {
      await section(`${name}, ${scheme}`, dev, { colorScheme: scheme }, async ({ p, drag }) => {
        let b = await rowBox(p, 'Conversation 04')
        await p.touchscreen.tap(b.x + 80, b.y + b.h / 2)
        await p.waitForFunction(() => document.querySelector('.mv-subject')?.textContent === 'Conversation 04')
        const panes = await p.evaluate(() => {
          const w = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.width }
          return { list: w('.mv-list'), read: w('.mv-read') }
        })
        ok(panes.list >= 280 && panes.read >= 440, `the list and a reader wide enough to read side by side (${JSON.stringify(panes)})`)
        if (scheme === 'light') {
          const at = () => p.evaluate(() => { const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) } }; return { list: r('.mv-list'), read: r('.mv-read'), W: innerWidth } })
          const side = /landscape/.test(name) ? 150 : 0
          await p.evaluate(() => { document.querySelector('.mv').dataset.reading = 'bottom' })
          const under = await at()
          ok(under.read.y >= under.list.y + under.list.h - 1 && under.read.w >= under.W - 240 && under.list.w === under.read.w && under.read.x >= side && under.read.h > 150, `Reading pane Bottom works here too: the reader under the list, full width (${JSON.stringify(under)})`)
          await p.evaluate(() => { document.querySelector('.mv').dataset.reading = 'off' })
          const off = await at()
          ok(off.list.w === 0 && off.read.w >= off.W - 240, `and Off gives the conversation the width (${JSON.stringify(off)})`)
          await p.evaluate(() => { document.querySelector('.mv').dataset.reading = 'right' })
        }
        if (/landscape/.test(name)) {
          const side = await p.evaluate(() => document.querySelector('.mv-side').getBoundingClientRect().width)
          ok(side >= 150 && (await smallTargets(p, '.mv-side-item')).length === 0, `held sideways the folders stay beside the list, each a 44px target (${Math.round(side)}px wide)`)
        }
        ok((await smallTargets(p, TARGETS)).length === 0, `every button in the bar, the toolbar, the list and the rows is at least 44px (${JSON.stringify(await smallTargets(p, TARGETS))})`)
        ok((await overflow(p)).length === 0, `nothing is past the edge of the screen (${JSON.stringify(await overflow(p))})`)
        // swiping another row archives that one, never the open conversation
        b = await rowBox(p, 'Conversation 06')
        await drag(b.x + 30, b.y + b.h / 2, Math.min(260, b.w * 0.7), 0)
        await settle(p)
        ok(await folderOf(p, 'Conversation 06') === 'archive' && await folderOf(p, 'Conversation 04') === 'inbox', 'a swipe archives the swiped row, not the open conversation')
        ok(await p.locator('.mv-subject').textContent() === 'Conversation 04', 'which stays open')
      })
    }
  }
} catch (e) {
  ok(false, `the run: ${String(e.message).split('\n')[0]}`)
} finally {
  await browser.close()
}
ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests)})`)
ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
