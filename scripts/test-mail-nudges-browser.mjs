// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail follow-up nudges, driven by keys and by hand in the built shell.
//   npm run build:single --prefix mail && node scripts/test-mail-nudges-browser.mjs
//
// The rules are in test-mail-nudges.ts (fast). Here, through the app:
//   - nudges are off until turned on in Preferences (⌘,), and while off the
//     inbox is exactly what it was: same rows, same order, no nudge line;
//   - on: a 5-day-old unanswered sent message is at the top of the inbox with
//     "Sent 5 days ago · no reply", a 6-day-old question to me under it with
//     "Received 6 days ago"; a Follow up list in the sidebar holds both;
//   - Shift+D on the conversation under the cursor dismisses it: the
//     dismissal is in what a save writes (serialize), ⌘Z brings it back;
//   - the × on the line dismisses too; e on a follow-up with nothing in the
//     inbox dismisses it and never moves mail out of Sent; e on a follow-up
//     whose conversation has inbox mail archives that mail and dismisses the
//     nudge in one undo step, so the row does not stay behind at the top;
//   - the sheet lists the key; nothing is requested; no page error.
import { buildMessage, summarize } from '../mail/src/mime.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)

const ME = 'you@example.com'
const DAY = 86_400_000
const NOW = Date.now()
function stored(id, { from = 'ana@example.org', to = [ME], subject, text = 'Hello.\n', at, mid = `${id}@example.net`, irt, refs }) {
  const raw = buildMessage({ from: { name: '', addr: from }, to: to.map((addr) => ({ name: '', addr })), subject, text, date: at, messageId: mid, inReplyTo: irt, references: refs })
  return { id, raw, sum: summarize(raw), flags: { seen: true }, labels: [], added: at }
}
const INBOX = [
  stored('i1', { subject: 'Lunch notes', at: NOW - 1 * DAY }),
  stored('i2', { from: 'bo@example.org', subject: 'Photos from the trip', at: NOW - 2 * DAY }),
  stored('q1', { from: 'carla@example.org', subject: 'Budget sign-off', text: 'Can you approve the budget by Friday?\n', at: NOW - 6 * DAY }),
  stored('r1', { from: 'dan@example.org', subject: 'Re: Venue', text: 'Booked, thanks.\n', at: NOW - 3 * DAY, mid: 'r1@example.net', irt: 'v1@example.net', refs: ['v1@example.net'] }),
]
const SENT = [
  stored('s1', { from: ME, to: ['erin@example.org'], subject: 'Quarterly numbers', text: 'Here are the numbers.\n', at: NOW - 5 * DAY, mid: 's1@example.net' }),
  stored('v1', { from: ME, to: ['dan@example.org'], subject: 'Venue', text: 'Did you book it?\n', at: NOW - 4 * DAY, mid: 'v1@example.net' }),
]

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'UTC' })
  const requests = [], errors = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  const p = await context.newPage()
  p.setDefaultTimeout(4000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  await p.evaluate(({ inbox, sent }) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    d.folders.find((f) => f.role === 'inbox').messages.push(...inbox)
    d.folders.find((f) => f.role === 'sent').messages.push(...sent)
    window.bento.loadDoc(JSON.stringify(d))
  }, { inbox: INBOX, sent: SENT })
  const subjects = () => p.evaluate(() => [...document.querySelectorAll('.mv-rows .mv-row .mv-row-subject')].map((n) => n.textContent))
  const lines = () => p.evaluate(() => [...document.querySelectorAll('.mv-rows .mv-row')].map((r) => r.querySelector('.mv-nudge-text')?.textContent ?? ''))
  const saved = () => p.evaluate(() => JSON.parse(window.bento.serialize()).nudges ?? null)
  const sentIds = () => p.evaluate(() => JSON.parse(window.bento.serialize()).folders.find((f) => f.role === 'sent').messages.map((m) => m.id).join())
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  const blur = () => p.evaluate(() => document.activeElement?.blur())

  H('off: nothing changes')
  const base = await subjects()
  ok(JSON.stringify(base) === JSON.stringify(['Lunch notes', 'Photos from the trip', 'Venue', 'Budget sign-off']), `the inbox, newest first (${JSON.stringify(base)})`)
  ok((await lines()).every((l) => !l) && await p.locator('.mv-side-nudges').count() === 0, 'no nudge line and no Follow up list while off')

  H('on, from Preferences')
  await p.keyboard.press(`${mod}+,`)
  const box = p.locator('.m-pref-nudges input')
  ok(await box.count() === 1 && !(await box.isChecked()), 'Preferences has a Follow-up nudges switch, off')
  await box.check()
  await p.keyboard.press('Escape')
  await p.locator('.mv-nudge').first().waitFor()
  const on = await subjects(), onLines = await lines()
  ok(on[0] === 'Quarterly numbers' && onLines[0] === 'Sent 5 days ago · no reply', `the unanswered sent message is at the top: "${onLines[0]}" (${JSON.stringify(on)})`)
  ok(on[1] === 'Budget sign-off' && onLines[1] === 'Received 6 days ago', `the unanswered question under it: "${onLines[1]}"`)
  ok(JSON.stringify(on.slice(2)) === JSON.stringify(['Lunch notes', 'Photos from the trip', 'Venue']) && onLines.slice(2).every((l) => !l),
    `the rest in their order, the answered Venue thread not nudged (${JSON.stringify(on.slice(2))})`)
  ok(await p.locator('.mv-side-nudges .mv-side-count').textContent() === '2', 'the Follow up list counts 2')
  ok(await p.evaluate(() => localStorage.getItem('bento-mail-nudges')) === '1' && await saved() === null, 'the switch is the viewer\'s (localStorage), the file is unchanged')

  H('Shift+D dismisses, ⌘Z brings it back')
  await blur()
  await p.keyboard.press('j')
  await p.keyboard.press('Shift+D')
  const afterD = await subjects()
  ok(!afterD.includes('Quarterly numbers') && afterD[0] === 'Budget sign-off', `dismissed: gone from the inbox (${JSON.stringify(afterD)})`)
  ok(JSON.stringify(await saved()) === JSON.stringify({ dismissed: ['s1@example.net'] }), `the dismissal is in what a save writes (${JSON.stringify(await saved())})`)
  await p.keyboard.press(`${mod}+z`)
  ok((await subjects())[0] === 'Quarterly numbers' && (await lines())[0] === 'Sent 5 days ago · no reply', 'undo: back at the top with its line')
  ok(JSON.stringify(await saved()) === JSON.stringify({ dismissed: [] }) || await saved() === null, `and out of the file (${JSON.stringify(await saved())})`)

  H('the × and e')
  await p.locator('.mv-row', { hasText: 'Budget sign-off' }).locator('.mv-nudge-x').click()
  const afterX = await subjects()
  ok(afterX.indexOf('Budget sign-off') === 4 && !(await lines()).some((l) => l.startsWith('Received')), `× dismisses: the question is back in date order with no line (${JSON.stringify(afterX)})`)
  await blur()
  for (let i = 0; i < 5; i++) await p.keyboard.press('k')   // the cursor to the top row
  ok(await p.evaluate(() => document.querySelector('.mv-row.mv-cursor .mv-row-subject')?.textContent) === 'Quarterly numbers', 'k to the top: the cursor is on the follow-up')
  await p.keyboard.press('e')
  ok(!(await subjects()).includes('Quarterly numbers'), 'e on a follow-up of mine takes it off the list')
  ok(await sentIds() === 's1,v1', `and leaves Sent as it was (${await sentIds()})`)
  ok(JSON.stringify((await saved())?.dismissed) === JSON.stringify(['q1@example.net', 's1@example.net']), `both dismissals in the file (${JSON.stringify(await saved())})`)
  await p.keyboard.press(`${mod}+z`)
  await p.click('.mv-side-nudges')
  ok(JSON.stringify(await subjects()) === JSON.stringify(['Quarterly numbers']) && await p.locator('#mv-list-title').textContent() === 'Follow up', `Follow up holds what is still waiting (${JSON.stringify(await subjects())})`)

  H('the sheet, and off again')
  await blur()
  await p.keyboard.press('?')
  ok(await p.locator('.m-sheet-row', { hasText: 'Dismiss follow-up nudge' }).count() === 1, 'the shortcut sheet lists Dismiss follow-up nudge')
  await p.keyboard.press('Escape')
  await p.keyboard.press(`${mod}+,`)
  await p.locator('.m-pref-nudges input').uncheck()
  await p.keyboard.press('Escape')
  await p.click('.mv-side-item[data-role="inbox"]')
  const off = await subjects()
  ok(JSON.stringify(off) === JSON.stringify(base) && (await lines()).every((l) => !l), `off: the inbox is exactly as before (${JSON.stringify(off)})`)
  ok(await p.locator('.mv-side-nudges').count() === 0, 'and the Follow up list is gone')

  H('snooze, reply later, a reminder, mute: each says it is dealt with, so no nudge')
  {
    const load = () => p.evaluate(({ inbox, sent }) => {
      const d = JSON.parse(window.bento.serialize())
      for (const f of d.folders) f.messages = []
      delete d.nudges
      d.folders.find((f) => f.role === 'inbox').messages.push(...inbox)
      d.folders.find((f) => f.role === 'sent').messages.push(...sent)
      window.bento.loadDoc(JSON.stringify(d))
    }, { inbox: INBOX, sent: SENT })
    await load()
    await p.keyboard.press(`${mod}+,`)
    await p.locator('.m-pref-nudges input').check()
    await p.keyboard.press('Escape')
    await p.locator('.mv-nudge').first().waitFor()
    const nudged = async () => (await p.locator('.mv-row:has(.mv-nudge) .mv-row-subject').allTextContents()).join()
    const count = async () => (await p.locator('.mv-side-nudges .mv-side-count').count()) ? p.locator('.mv-side-nudges .mv-side-count').textContent() : ''
    const cursorTo = async (subject) => {
      await blur()
      for (let i = 0; i < 6; i++) await p.keyboard.press('k')
      for (let i = 0; i < 8; i++) {
        if (await p.evaluate(() => document.querySelector('.mv-row.mv-cursor .mv-row-subject')?.textContent) === subject) return
        await p.keyboard.press('j')
      }
      throw new Error(`the cursor never reached ${subject}`)
    }
    const all = () => p.evaluate(() => JSON.parse(window.bento.serialize()).folders.flatMap((f) => f.messages.map((m) => m.id)).sort().join())
    const before = await all()
    ok(await nudged() === 'Quarterly numbers,Budget sign-off', `both are nudged to begin with (${await nudged()})`)
    // [key, what it opens, the list the conversation is then found in]
    for (const [name, subject, act, list] of [
      ['snooze', 'Budget sign-off', async () => { await p.keyboard.press('h'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter') }, '[data-virtual="snoozed"]'],
      ['snooze', 'Quarterly numbers', async () => { await p.keyboard.press('h'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter') }, '[data-virtual="snoozed"]'],
      ['reply later', 'Budget sign-off', () => p.keyboard.press('l'), '[data-virtual="later"]'],
      ['remind me', 'Quarterly numbers', async () => { await p.keyboard.press('b'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter') }, '[data-role="sent"]'],
      ['mute', 'Budget sign-off', () => p.keyboard.press('m'), '[data-list="muted"]'],
      ['mute', 'Quarterly numbers', () => p.keyboard.press('m'), '[data-list="muted"]'],
    ]) {
      const other = subject === 'Budget sign-off' ? 'Quarterly numbers' : 'Budget sign-off'
      await cursorTo(subject)
      await act()
      const left = await nudged(), n = await count()
      const found = p.locator(`.mv-side-item${list}`)
      const there = await found.count() ? (await found.click(), await subjects()) : []
      await p.click('.mv-side-item[data-role="inbox"]')
      ok(left === other && n === '1' && there.includes(subject) && await all() === before,
        `${name} on "${subject}": not nudged any more, and found under ${list} (nudged ${left}; count ${n}; there ${JSON.stringify(there)})`)
      await blur()
      await p.keyboard.press(`${mod}+z`)
      ok(await nudged() === 'Quarterly numbers,Budget sign-off', `  one ⌘Z brings the nudge back (${await nudged()})`)
    }
    // snooze, then mute: the mute wins, and the snooze does not bring it back
    await cursorTo('Budget sign-off')
    await p.keyboard.press('h'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter')
    await p.click('.mv-side-item[data-virtual="snoozed"]')
    await blur()
    await p.keyboard.press('j')
    await p.keyboard.press('m')
    const q = await p.evaluate(() => { const d = JSON.parse(window.bento.serialize()); const f = d.folders.find((x) => x.messages.some((m) => m.id === 'q1')); return { role: f.role, snooze: f.messages.find((m) => m.id === 'q1').snooze ?? null, mutes: d.mutes?.length } })
    ok(q.role === 'archive' && q.snooze === null && q.mutes === 1, `muting a snoozed conversation: archived, no snooze left to bring it back (${JSON.stringify(q)})`)
    await p.click('.mv-side-item[data-role="inbox"]')
    ok(await nudged() === 'Quarterly numbers' && !(await subjects()).includes('Budget sign-off'), 'and the inbox neither shows nor nudges it')
    await p.keyboard.press(`${mod}+,`)
    await p.locator('.m-pref-nudges input').uncheck()
    await p.keyboard.press('Escape')
  }

  H('e on a follow-up whose conversation is in the inbox: archived and off the list, one undo')
  await p.evaluate(({ inbox, sent }) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    delete d.nudges
    d.folders.find((f) => f.role === 'inbox').messages.push(...inbox)
    d.folders.find((f) => f.role === 'sent').messages.push(...sent)
    window.bento.loadDoc(JSON.stringify(d))
  }, {
    inbox: [stored('c1', { from: 'frank@example.org', subject: 'Contract', text: 'Can you sign?\n', at: NOW - 8 * DAY, mid: 'c1@example.net' }),
      stored('i3', { subject: 'Lunch notes', at: NOW - 1 * DAY })],
    sent: [stored('c2', { from: ME, to: ['frank@example.org'], subject: 'Re: Contract', text: 'Signed. Any news?\n', at: NOW - 4 * DAY, mid: 'c2@example.net', irt: 'c1@example.net', refs: ['c1@example.net'] })],
  })
  await p.keyboard.press(`${mod}+,`)
  await p.locator('.m-pref-nudges input').check()
  await p.keyboard.press('Escape')
  await p.locator('.mv-nudge').first().waitFor()
  ok(JSON.stringify(await subjects()) === JSON.stringify(['Contract', 'Lunch notes']) && (await lines())[0] === 'Sent 4 days ago · no reply', `the conversation I answered is at the top (${JSON.stringify(await subjects())})`)
  await blur()
  for (let i = 0; i < 3; i++) await p.keyboard.press('k')
  await p.keyboard.press('e')
  const folderOf = (id) => p.evaluate((id) => JSON.parse(window.bento.serialize()).folders.find((f) => f.messages.some((m) => m.id === id))?.role, id)
  ok(JSON.stringify(await subjects()) === JSON.stringify(['Lunch notes']), `e: the row leaves the inbox, not left behind as a follow-up (${JSON.stringify(await subjects())})`)
  ok(await folderOf('c1') === 'archive' && await folderOf('c2') === 'sent' && JSON.stringify((await saved())?.dismissed) === JSON.stringify(['c1@example.net']),
    `its inbox mail is archived, Sent untouched, the nudge dismissed (${await folderOf('c1')}, ${await folderOf('c2')}, ${JSON.stringify(await saved())})`)
  await p.keyboard.press(`${mod}+z`)
  ok(await folderOf('c1') === 'inbox' && (await subjects())[0] === 'Contract' && (await lines())[0] === 'Sent 4 days ago · no reply', 'one ⌘Z brings back both the mail and the nudge')

  ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} catch (e) {
  failures++
  console.log(`  FAIL  ${e.message}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
