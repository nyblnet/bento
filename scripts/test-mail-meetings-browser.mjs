// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail's meetings in the built shell: the next-meeting chip, the J key,
// the Join button in the event dialog, and reminders.
//
//   npm run build:single --prefix mail && node scripts/test-mail-meetings-browser.mjs
//
// The rules (which link, which meeting, when a reminder is due) are in
// scripts/test-mail-meetings.ts under node. This drives the screen, keys first:
//
//   1. a Zoom meeting five minutes away (one date of a daily series) shows
//      in the bar of both views; Shift+J asks first, showing the host; Enter
//      opens exactly that URL in a new tab with noopener,noreferrer; Esc
//      opens nothing;
//   2. a lookalike host (meet.google.com.evil.example) is never offered as
//      Google Meet: the dialog names the real host; a javascript: URL is no
//      link at all;
//   3. the event dialog's Join button, and a link typed into the place;
//   4. reminders off by default; turned on in Preferences, which asks for
//      notification permission; denied, the reminder is a message in the
//      window at exactly ten minutes before, not before; allowed, a system
//      notification instead;
//   5. at 380 px the chip shrinks to a camera and every bar button stays on
//      screen.
//
// The clock is installed (page.clock), window.open and Notification are
// recorded, every request is aborted and recorded, and any is a failure.

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)

const NOW = new Date('2026-12-21T09:55:00Z')     // Monday, 10:55 in Berlin
const MIN = 60000

/** window.open and Notification, recorded; `perm` is what Notification.permission says */
const hooks = (perm, answer = perm) => `
  window.__opened = [];
  window.open = (...a) => { window.__opened.push(a); return null; };
  window.__notes = []; window.__asked = 0; window.__perm = ${JSON.stringify(perm)};
  class FakeNotification {
    constructor(title, opts) { window.__notes.push({ title, body: opts && opts.body }); }
    close() {}
    static get permission() { return window.__perm; }
    static requestPermission() { window.__asked++; window.__perm = ${JSON.stringify(answer)}; return Promise.resolve(window.__perm); }
  }
  Object.defineProperty(window, 'Notification', { value: FakeNotification, configurable: true, writable: true });
`

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const requests = [], errors = []
try {
  async function openPage(perm, width = 1280, answer = perm) {
    const context = await browser.newContext({ viewport: { width, height: 800 }, timezoneId: 'Europe/Berlin', locale: 'en-GB' })
    await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
    await context.routeWebSocket(/.*/, (ws) => { requests.push(ws.url()); ws.close() })
    await context.addInitScript(hooks(perm, answer))
    const p = await context.newPage()
    p.on('pageerror', (e) => errors.push(e.message))
    await p.clock.install({ time: NOW })
    await p.goto(SHELL)
    await p.waitForFunction(() => window.bento?.doc)
    await p.evaluate(() => { try { localStorage.removeItem('bento-mail-remind') } catch {} })
    return p
  }
  const load = (p, events, view = 'mail') => p.evaluate(([events, view]) => {
    const d = JSON.parse(window.bento.serialize())
    d.calendars = [{ ...d.calendars[0], name: 'Work', tz: 'UTC', events }]
    window.bento.loadDoc(JSON.stringify(d))
    window.bento.show(view)
    document.activeElement?.blur?.()
  }, [events, view])
  const ev = (id, start, extra = {}) => ({ id, uid: `${id}@x`, title: id, start, tz: 'UTC', dur: 'PT30M', allDay: false, seq: 0, ...extra })
  const chip = (p) => p.evaluate(() => {
    const c = document.querySelector('.m-bar .m-meet')
    if (!c || c.hidden || !c.getBoundingClientRect().width) return null
    const j = c.querySelector('.m-meet-join')
    return { text: `${c.querySelector('.m-meet-title')?.textContent ?? ''} ${c.querySelector('.m-meet-when')?.textContent ?? ''}`, join: !!j && !j.hidden && j.getBoundingClientRect().width > 0, tip: j?.title ?? '' }
  })
  const dialog = (p) => p.evaluate(() => {
    const d = document.querySelector('.m-joindlg')
    return d ? { title: d.querySelector('.mv-dialog-title')?.textContent, host: d.querySelector('.mv-link-host')?.textContent, url: d.querySelector('.mv-link-url')?.textContent, focus: document.activeElement?.textContent } : null
  })
  const toast = (p) => p.evaluate(() => { const t = document.querySelector('.m-toast'); return t && !t.hidden ? t.textContent : '' })

  // ───────────────────────────────────────────────────────────────── 1
  H('the next meeting, joined by key')
  // notifications not yet asked about; asked, the answer is no
  let p = await openPage('default', 1280, 'denied')
  const ZOOM = 'https://acme.zoom.us/j/123456789?pwd=abc'
  await load(p, [
    ev('standup', '2026-12-14T10:00', { title: 'Standup', rrule: 'FREQ=DAILY', dur: 'PT15M', location: `Zoom: ${ZOOM}` }),
    ev('lunch', '2026-12-21T12:00', { title: 'Lunch' }),
  ])
  await p.clock.runFor(100)
  let c = await chip(p)
  ok(c?.text === 'Standup in 5 min' && c.join, `the mail view's bar shows "Standup in 5 min" with Join (${JSON.stringify(c)})`)
  await p.evaluate(() => window.bento.show('calendar'))
  c = await chip(p)
  ok(c?.text === 'Standup in 5 min', `and so does the calendar view's (${JSON.stringify(c)})`)
  await p.evaluate(() => { window.bento.show('mail'); document.activeElement?.blur?.() })
  ok((await p.evaluate(() => window.bento.commands.keyText('meet.join'))) === 'J', 'the key is a command, listed in the ? sheet as J')
  await p.keyboard.press('Shift+J')
  let d = await dialog(p)
  ok(d?.title === 'Join Zoom?' && d.host === 'acme.zoom.us' && d.url === ZOOM && d.focus === 'Join',
    `Shift+J asks first, naming the host, with Join focused (${JSON.stringify(d)})`)
  ok((await p.evaluate(() => window.__opened.length)) === 0, 'and has opened nothing yet')
  await p.keyboard.press('Enter')
  let opened = await p.evaluate(() => window.__opened)
  ok(opened.length === 1 && opened[0][0] === ZOOM && opened[0][1] === '_blank' && opened[0][2] === 'noopener,noreferrer',
    `Enter opens exactly that URL in a new tab, noopener,noreferrer (${JSON.stringify(opened)})`)
  ok(!(await dialog(p)), 'and the dialog is gone')
  await p.keyboard.press('Shift+J')
  await p.keyboard.press('Escape')
  ok(!(await dialog(p)) && (await p.evaluate(() => window.__opened.length)) === 1, 'Esc closes it and opens nothing')
  // Enter on a focused chip button is that button's, not the mail view's "open conversation"
  await p.evaluate(() => document.querySelector('.m-meet-join').focus())
  await p.keyboard.press('Enter')
  d = await dialog(p)
  ok(d?.host === 'acme.zoom.us', `Enter on the focused Join button asks to join (${JSON.stringify(d)})`)
  await p.keyboard.press('Escape')
  await p.evaluate(() => document.querySelector('.m-meet-what').focus())
  await p.keyboard.press('Enter')
  const seg = await p.evaluate(() => document.querySelector('.m-segbtn[aria-pressed="true"], .m-segbtn[aria-checked="true"]')?.textContent)
  ok(seg === 'Calendar', `Enter on the focused meeting opens the calendar (${seg})`)
  await p.evaluate(() => { window.bento.show('mail'); document.activeElement?.blur?.() })
  await p.clock.runFor(10 * MIN)
  c = await chip(p)
  ok(c?.text === 'Standup now', `in progress, the chip says so (${JSON.stringify(c)})`)
  await p.clock.runFor(10 * MIN)
  c = await chip(p)
  ok(c === null, `with nothing in the next hour, no chip (${JSON.stringify(c)})`)
  await p.keyboard.press('Shift+J')
  ok((await toast(p)) === 'No meeting in the next hour.' && !(await dialog(p)), 'and Shift+J says there is no meeting')

  // ───────────────────────────────────────────────────────────────── 2
  H('a lookalike host, and a javascript: URL')
  await p.clock.setSystemTime(NOW)
  await load(p, [ev('fake', '2026-12-21T10:00', { title: 'Phish', location: 'https://meet.google.com.evil.example/abc-defg-hij' })])
  await p.clock.runFor(100)
  c = await chip(p)
  ok(c?.join && !/Google Meet/.test(c.tip) && /meet\.google\.com\.evil\.example/.test(c.tip), `the chip's Join does not say Google Meet (${JSON.stringify(c)})`)
  await p.keyboard.press('Shift+J')
  d = await dialog(p)
  ok(d && d.title === 'Open this meeting link?' && d.host === 'meet.google.com.evil.example', `the dialog names the real host, not Google Meet (${JSON.stringify(d)})`)
  await p.keyboard.press('Escape')
  await load(p, [ev('js', '2026-12-21T10:00', { title: 'Script', url: 'javascript:window.PWNED=1', location: 'javascript:window.PWNED=2', notes: 'https://meet.google.com@evil.example/x' })])
  await p.clock.runFor(100)
  c = await chip(p)
  ok(c && !c.join, `a javascript: URL and a user-name trick give no Join (${JSON.stringify(c)})`)
  await p.keyboard.press('Shift+J')
  ok((await toast(p)) === 'Script has no join link.' && !(await dialog(p)), 'Shift+J says it has no join link')

  // ───────────────────────────────────────────────────────────────── 3
  H('the event dialog')
  await load(p, [ev('room', '2026-12-21T14:00', { title: 'Review', notes: 'Agenda https://docs.example/a\nJoin: https://teams.microsoft.com/l/meetup-join/19%3ameeting%40thread.v2/0' })], 'calendar')
  await p.click('[data-mode="agenda"]')
  await p.click('.cal-ev[data-ev="room"]')
  await p.waitForSelector('.cal-editor')
  let jb = await p.evaluate(() => { const b = document.querySelector('.cal-editor [data-act="join"]'); return b && b.offsetParent ? { text: b.textContent, host: document.querySelector('.cal-editor .m-joinhost')?.textContent } : null })
  ok(jb?.text === 'Join Microsoft Teams' && jb.host === 'teams.microsoft.com', `a Teams link in the notes gives "Join Microsoft Teams" (${JSON.stringify(jb)})`)
  await p.fill('.cal-editor [data-field="location"]', 'https://zoom.us.evil.example/j/1')
  await p.fill('.cal-editor [data-field="notes"]', '')
  jb = await p.evaluate(() => { const b = document.querySelector('.cal-editor [data-act="join"]'); return b && b.offsetParent ? { text: b.textContent, host: document.querySelector('.cal-editor .m-joinhost')?.textContent } : null })
  ok(jb?.text === 'Join meeting' && jb.host === 'zoom.us.evil.example', `a lookalike typed into the place is a plain link, its real host shown (${JSON.stringify(jb)})`)
  await p.fill('.cal-editor [data-field="location"]', 'https://acme.zoom.us/j/7')
  await p.click('.cal-editor [data-act="join"]')
  d = await dialog(p)
  ok(d?.title === 'Join Zoom?' && d.host === 'acme.zoom.us', `the button asks first too (${JSON.stringify(d)})`)
  await p.keyboard.press('Enter')
  opened = await p.evaluate(() => window.__opened)
  ok(opened.at(-1)?.[0] === 'https://acme.zoom.us/j/7' && opened.at(-1)?.[2] === 'noopener,noreferrer', `and opens the typed link (${JSON.stringify(opened.at(-1))})`)
  ok(await p.locator('.cal-editor').count() === 1, 'the event dialog is still open beneath')
  await p.keyboard.press('Escape')

  // ───────────────────────────────────────────────────────────────── 4
  H('reminders, notifications denied')
  await p.clock.setSystemTime(NOW)
  await load(p, [ev('plan', '2026-12-21T10:10', { title: 'Planning' })])
  await p.clock.runFor(6 * MIN)
  ok((await toast(p)) === '' && (await p.evaluate(() => window.__notes.length)) === 0, 'off by default: nothing at 10:01')
  await p.keyboard.press('Control+Comma')
  await p.waitForSelector('[data-pref="remind"]')
  ok((await p.inputValue('[data-pref="remind"]')) === 'off', 'Preferences show reminders off')
  await p.selectOption('[data-pref="remind"]', '10')
  ok((await p.evaluate(() => window.__asked)) === 1, 'turning them on asks for notification permission')
  await p.clock.runFor(10)
  ok(await p.locator('.m-pref-v .m-pref-note').isVisible(), 'and, denied, says reminders show in this window')
  // 10:01 UTC; the meeting is at 10:10, its reminder was due at 10:00: the meeting is still ahead, so it shows at once
  let tt = await toast(p)
  await p.keyboard.press('Escape')
  ok(/^Planning starts in 9 min/.test(tt), `a reminder missed while off shows once the meeting is still ahead (${tt})`)
  // a fresh meeting: 10:30 UTC, reminder at 10:20
  await p.evaluate(() => { document.querySelector('.m-toast').hidden = true })
  await load(p, [ev('plan', '2026-12-21T10:10', { title: 'Planning' }), ev('sync', '2026-12-21T10:30', { title: 'Sync' })])
  const at = await p.evaluate(() => Date.now())
  await p.clock.runFor(Date.UTC(2026, 11, 21, 10, 19, 50) - at)
  ok(!/Sync/.test(await toast(p)), `not before its time: nothing at 10:19:50 (${await toast(p)})`)
  await p.clock.runFor(11000)
  tt = await toast(p)
  ok(/^Sync starts in 10 min · 11:30$/.test(tt), `at 10:20 UTC, a message in the window: "${tt}"`)
  ok((await p.evaluate(() => window.__notes.length)) === 0, 'and no system notification, permission being denied')
  await p.evaluate(() => { document.querySelector('.m-toast').hidden = true })
  await p.clock.runFor(2 * MIN)
  ok((await toast(p)) === '', 'shown once')
  await p.context().close()

  H('reminders, notifications allowed')
  p = await openPage('granted')
  await p.evaluate(() => localStorage.setItem('bento-mail-remind', '10'))
  await load(p, [ev('sync', '2026-12-21T10:30', { title: 'Sync', alarms: [{ before: 'PT15M' }] })])
  await p.clock.runFor(Date.UTC(2026, 11, 21, 10, 14, 50) - NOW.getTime())
  ok((await p.evaluate(() => window.__notes.length)) === 0, 'nothing before the event\'s own alarm (15 min before; the 10-min default is not added)')
  await p.clock.runFor(11000)
  const notes = await p.evaluate(() => window.__notes)
  ok(notes.length === 1 && notes[0].title === 'Sync' && /^11:30 · Sync starts in 15 min$/.test(notes[0].body), `at 10:15 a system notification (${JSON.stringify(notes)})`)
  ok((await toast(p)) === '', 'and no message in the window as well')
  await p.clock.runFor(10 * MIN)
  ok((await p.evaluate(() => window.__notes.length)) === 1, 'the 10-minute default is not added to an event with its own alarm')
  await p.context().close()

  // ───────────────────────────────────────────────────────────────── 5
  H('phone width')
  p = await openPage('denied', 380)
  await load(p, [ev('standup', '2026-12-21T10:00', { title: 'A very long standup title that would never fit', location: ZOOM })])
  await p.clock.runFor(100)
  for (const view of ['mail', 'calendar']) {
    await p.evaluate((v) => window.bento.show(v), view)
    const m = await p.evaluate(() => {
      const vis = (b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
      const btns = Array.from(document.querySelectorAll('.m-bar button')).filter(vis)
      const off = btns.filter((b) => { const r = b.getBoundingClientRect(); return r.right > innerWidth + 0.5 || r.left < -0.5 }).map((b) => b.className)
      const j = document.querySelector('.m-meet-join'), w = document.querySelector('.m-meet-what')
      return { off, page: document.documentElement.scrollWidth, join: j && vis(j) ? Math.round(j.getBoundingClientRect().width) : 0, what: w && vis(w) }
    })
    ok(m.off.length === 0 && m.page <= 380 && m.join > 0 && m.join <= 34 && !m.what, `${view} at 380 px: the chip is a camera, every bar button on screen (${JSON.stringify(m)})`)
  }
  await p.evaluate(() => window.bento.show('mail'))
  await p.keyboard.press('Shift+J')
  ok((await dialog(p))?.host === 'acme.zoom.us', 'and Shift+J still joins')
  await p.context().close()

  ok(requests.length === 0, `the whole run made no request (${JSON.stringify(requests)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
