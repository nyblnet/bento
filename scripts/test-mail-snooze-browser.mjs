// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail snooze, remind me if no reply, and Reply later, driven by the
// keyboard in the built shell, with the page's clock in the rig's hands.
//
//   npm run build:single --prefix mail && node scripts/test-mail-snooze-browser.mjs
//
// The rules and the time parser are in test-mail-snooze.ts (fast). This drives
// the real keys: h opens the picker, "tomorrow 9am" shows the time it means as
// it is typed, Enter snoozes; the conversation leaves the inbox and is listed
// in Snoozed with its time; the clock moves past it and it is back at the top
// of the inbox, marked, with nothing left snoozed and Undo still naming what
// the person did last. b on a conversation no one answers comes back "No
// reply"; l puts one on Reply later. Every request is aborted and recorded,
// and any is a failure. The page runs in New York, whatever the machine's zone.
import { buildMessage, summarize } from '../mail/src/mime.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const NOW = Date.UTC(2026, 11, 21, 19, 10)  // Mon 21 Dec 2026, 14:10 in New York
const HOUR = 3600_000
const mail = (id, subject, at, from = 'ana@example.org') => {
  const raw = buildMessage({ from: { name: '', addr: from }, to: [{ name: '', addr: 'you@example.com' }], subject, text: `About ${subject}.\n`, date: at, messageId: `${id}@x.example` })
  return { id, raw, sum: summarize(raw), flags: { seen: true }, labels: [], added: at }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'America/New_York', locale: 'en-US' })
  const requests = [], errors = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  const p = await context.newPage()
  p.setDefaultTimeout(5000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.clock.install({ time: NOW })
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  await p.evaluate(({ inbox, sent }) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    d.folders.find((f) => f.role === 'inbox').messages.push(...inbox)
    d.folders.find((f) => f.role === 'sent').messages.push(...sent)
    window.bento.loadDoc(JSON.stringify(d))
  }, {
    inbox: [mail('a', 'Alpha', NOW - HOUR), mail('b', 'Bravo', NOW - 2 * HOUR), mail('c', 'Charlie', NOW - 3 * HOUR)],
    sent: [mail('s', 'Proposal', NOW - 4 * HOUR, 'you@example.com')],
  })
  // the clock stands at 14:11:00 from here, and moves only when the rig moves it
  await p.clock.pauseAt(NOW + 60_000)
  const subjects = () => p.locator('.mv-rows .mv-row .mv-row-subject').allTextContents()
  const undoTitle = () => p.locator('.m-history button').first().getAttribute('title')
  ok((await subjects()).join() === 'Alpha,Bravo,Charlie', `the inbox lists three conversations (${await subjects()})`)

  // ── h: snooze with a typed time
  await p.keyboard.press('j')
  await p.keyboard.press('h')
  ok(await p.locator('.ms-picker').count() === 1, 'h opens the snooze picker')
  const presetNames = await p.locator('.ms-preset-name').allTextContents()
  ok(presetNames.join() === 'Later today,Tomorrow,This weekend,Next week', `with the presets for a Monday afternoon (${presetNames})`)
  ok(await p.evaluate(() => document.activeElement?.classList.contains('ms-field')), 'and the field has the focus')
  await p.keyboard.type('tomorrow 9am')
  const said = await p.locator('.ms-said').textContent()
  ok(/Tue, Dec 22.*9:00\s?AM/.test(said), `it shows the time it read as it is typed (${said})`)
  await p.keyboard.press('Enter')
  ok(await p.locator('.ms-picker').count() === 0, 'Enter takes it and closes the picker')
  ok((await subjects()).join() === 'Bravo,Charlie', `the conversation leaves the inbox (${await subjects()})`)
  ok(/^Undo Snooze/.test(await undoTitle()), `Undo names it (${await undoTitle()})`)
  const stored = await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'inbox').messages.find((m) => m.id === 'a').snooze)
  ok(stored?.wall === '2026-12-22T09:00' && stored.tz === 'America/New_York' && stored.set === NOW + 60_000, `the file keeps the wall time and the zone (${JSON.stringify(stored)})`)
  ok(/^Snoozed until Tue, Dec 22/.test(await p.locator('.m-toast').textContent()), 'a toast says until when')

  // ── the Snoozed list
  await p.click('.mv-side-item[data-virtual="snoozed"]')
  ok((await subjects()).join() === 'Alpha', `Snoozed lists it (${await subjects()})`)
  const pill = await p.locator('.mv-row .ms-pill-snoozed').textContent()
  ok(/Snoozed · Tue, Dec 22, 9:00\s?AM/.test(pill), `with its time (${pill})`)
  await p.click('.mv-side-item[data-role="inbox"]')

  // ── is:snoozed
  await p.keyboard.press('/')
  await p.keyboard.type('is:snoozed')
  await p.keyboard.press('Enter')
  ok((await subjects()).join() === 'Alpha', `is:snoozed finds it (${await subjects()})`)
  await p.keyboard.press('Escape')
  await p.keyboard.press('Escape')

  // ── a preset by keyboard: Down, Enter is "Tomorrow"
  // (the inbox picked afresh: with the list's focus kept after the search
  // (mail-a11y.ts), the cursor would already be on its first row)
  await p.click('.mv-side-item[data-role="inbox"]')
  await p.keyboard.press('j')
  await p.keyboard.press('h')
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Enter')
  const b = await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'inbox').messages.find((m) => m.id === 'b').snooze)
  ok(b?.wall === '2026-12-22T08:00', `↓ then Enter on an empty field takes the second preset, tomorrow 08:00 (${JSON.stringify(b)})`)
  ok((await subjects()).join() === 'Charlie', `and that one leaves too (${await subjects()})`)
  await p.keyboard.press('Control+z')
  ok((await subjects()).join() === 'Bravo,Charlie', `⌘Z unsnoozes it (${await subjects()})`)

  // ── l: Reply later
  await p.keyboard.press('k')
  await p.keyboard.press('k')
  await p.keyboard.press('l')
  await p.click('.mv-side-item[data-virtual="later"]')
  ok((await subjects()).join() === 'Bravo', `l puts the conversation on Reply later (${await subjects()})`)
  await p.click('.mv-side-item[data-role="inbox"]')
  ok((await subjects()).includes('Bravo'), 'and it stays in the inbox')

  // ── b: remind me if no reply, on mail that is only in Sent
  await p.click('.mv-side-item[data-role="sent"]')
  await p.keyboard.press('j')
  await p.keyboard.press('b')
  ok(await p.locator('.ms-picker .mv-dialog-title').textContent() === 'Remind me if no reply by…', 'b opens the reminder picker')
  await p.keyboard.type('2h')
  ok(/4:11\s?PM/.test(await p.locator('.ms-said').textContent()), `"2h" reads as 16:11 (${await p.locator('.ms-said').textContent()})`)
  await p.keyboard.press('Enter')
  const r = await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'sent').messages[0].remind)
  ok(r?.wall === '2026-12-21T16:11', `the reminder is kept (${JSON.stringify(r)})`)
  await p.click('.mv-side-item[data-role="inbox"]')

  // ── time passes: the reminder (no reply) at 16:10, the snooze at 09:00 tomorrow
  const undoBefore = await undoTitle()
  await p.clock.fastForward('03:00:00')
  await p.waitForFunction(() => document.querySelector('.ms-pill-back'))
  ok((await subjects())[0] === 'Proposal', `no reply by 16:11: the sent proposal is back at the top of the inbox (${await subjects()})`)
  ok(await p.locator('.mv-row').first().locator('.ms-pill-back').textContent() === 'No reply', 'marked "No reply"')
  await p.clock.fastForward('17:00:00')
  await p.waitForFunction(() => document.querySelectorAll('.ms-pill-back').length === 2)
  const list = await subjects()
  ok(list[0] === 'Alpha' && list.length === 4, `at 09:00 the snoozed conversation is back, at the top (${list})`)
  ok(await p.locator('.mv-row').first().locator('.ms-pill-back').textContent() === 'Snoozed · back', 'marked "Snoozed · back"')
  ok(await p.evaluate(() => window.bento.doc.folders.every((f) => f.messages.every((m) => !m.snooze && !m.remind))), 'nothing is left snoozed or waiting in the file')
  ok(await undoTitle() === undoBefore, `time passing is not an undo step: Undo still names the last thing done (${await undoTitle()})`)
  await p.click('.mv-side-item[data-virtual="snoozed"]')
  ok(await p.locator('.mv-row').count() === 0, 'Snoozed is empty')
  await p.click('.mv-side-item[data-role="inbox"]')

  // ── opening it clears the marker; archiving the reminder only dismisses it
  await p.locator('.mv-row', { hasText: 'Alpha' }).click()
  await p.keyboard.press('Escape')
  ok(await p.locator('.mv-row', { hasText: 'Alpha' }).locator('.ms-pill-back').count() === 0, 'opening the conversation clears its marker')
  await p.locator('.mv-row', { hasText: 'Proposal' }).click()
  ok((await subjects()).includes('Proposal'), `the proposal, only in Sent, stays in the inbox while it is read (${await subjects()})`)
  await p.keyboard.press('Escape')
  ok(await p.locator('.mv-row', { hasText: 'Proposal' }).locator('.ms-pill-back').textContent() === 'No reply', 'and keeps "No reply" once read: a reminder stays until it is dealt with')
  await p.keyboard.press('e')
  ok((await subjects()).every((s) => s !== 'Proposal'), `e takes it out of the inbox (${await subjects()})`)
  ok(await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'sent').messages.length === 1), 'and it stays in Sent')

  // ── a conversation that came back, moved to a folder made for it, leaves the inbox
  await p.keyboard.press('ControlOrMeta+z')
  await p.locator('.mv-row', { hasText: 'Proposal' }).click()
  await p.click('.mv-toolbar button[title="Move to…"], .mv-toolbar button[aria-label="Move to…"]')
  await p.getByText('New folder…').click()
  await p.keyboard.type('Projects')
  await p.keyboard.press('Enter')
  ok((await subjects()).every((s) => s !== 'Proposal') && /Moved to Projects/.test(await p.locator('.m-toast').textContent()), `moved to a new folder, it is out of the inbox as the toast says (${await subjects()})`)
  await p.keyboard.press('Escape')

  // ── the unread count is of what the inbox shows
  await p.evaluate(() => window.bento.store.commit((d) => { const m = d.folders.find((f) => f.role === 'inbox').messages.find((x) => x.id === 'c'); m.flags = {} }, 'rig'))
  const inboxCount = () => p.locator('.mv-side-item[data-role="inbox"] .mv-side-count').allTextContents()
  const unreadBefore = await inboxCount()
  await p.evaluate(() => window.bento.store.commit((d) => { const m = d.folders.find((f) => f.role === 'inbox').messages.find((x) => x.id === 'c'); m.snooze = { wall: '2027-01-10T09:00', tz: 'America/New_York', set: Date.now() } }, 'rig'))
  const unreadAfter = await inboxCount()
  ok(unreadBefore.join() === '1' && unreadAfter.join() === '', `a snoozed unread conversation is not counted in the inbox (${JSON.stringify([unreadBefore, unreadAfter])})`)
  await p.evaluate(() => { window.bento.store.undo(); window.bento.store.undo() })

  // ── without a keyboard: the toolbar's More menu offers Remind me and Reply later
  await p.locator('.mv-row', { hasText: 'Charlie' }).click()
  await p.click('.mv-toolbar button[aria-label="More"], .mv-toolbar button[title="More"]')
  await p.getByText('Reply later (l)').click()
  ok(await p.evaluate(() => !!window.bento.doc.folders.find((f) => f.role === 'inbox').messages.find((m) => m.id === 'c').later), 'More, then Reply later, puts the open conversation on Reply later')
  await p.click('.mv-toolbar button[aria-label="More"], .mv-toolbar button[title="More"]')
  await p.getByText('Remind me if no reply (b)').click()
  ok(await p.locator('.ms-picker .mv-dialog-title').textContent() === 'Remind me if no reply by…', 'and Remind me opens its picker')
  await p.keyboard.press('Escape')

  ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} catch (e) {
  ok(false, `snooze: ${String(e.message).split('\n')[0]}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
