// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail's invitation card, clicked in the built shell.
//
//   npm run build:single --prefix mail && node scripts/test-mail-invite-browser.mjs
//
// An invitation is mail from anyone, and From is not proof of who sent it:
//   1. the card shows the organiser's address and says the sender is not
//      verified; opening it changes nothing;
//   2. Accept, Maybe and Decline each take a click, and write the event (or
//      not) and a reply draft; with no account to send from, the card says
//      the reply is a draft, and a note added goes into it as COMMENT and
//      body text (the sent reply is scripts/test-mail-jmap-browser.mjs');
//   3. an update to a stored event lists what would change, on the card and in
//      a dialog, a note of the person's own included. Esc changes nothing,
//      the second click applies it, and one undo takes it back. Declining or
//      moving to another calendar is listed too;
//   4. if the calendar changes while the dialog is open, nothing is done;
//   5. a cancellation lists what it removes, and removes it only on the
//      second click;
//   6. another sender gets no buttons, even naming themselves organiser. A
//      FORGED From passes the rules (they cannot tell), and still changes
//      nothing without the list, the warning and a second click;
//   7. opening a message acts on nothing, whatever its method;
//   8. a repeating event: stored as one series, a changed rule is listed, a
//      message about one date is refused, a whole cancellation asks;
//   9. markup in every field is text, and nothing runs or is requested.
//
// Every request is aborted and recorded. BENTO_BROWSER=webkit runs WebKit.
import { buildMessage, summarize, parseMessage } from '../mail/src/mime.ts'
import { parseIcs } from '../mail/src/ical.ts'

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const ENGINE = process.env.BENTO_BROWSER === 'webkit' ? webkit : chromium
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)

const ORG = 'chidi@example.com'
const ics = (o = {}) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//x//EN', `METHOD:${o.method ?? 'REQUEST'}`, 'BEGIN:VEVENT',
  'UID:ev-1@example.com', 'DTSTAMP:20261201T080000Z', `DTSTART;TZID=Europe/Berlin:${o.start ?? '20261203T100000'}`, 'DURATION:PT1H',
  `SEQUENCE:${o.seq ?? 0}`, `SUMMARY:${o.title ?? 'Planning'}`, `LOCATION:${o.place ?? 'Room 4'}`, ...(o.notes ? [`DESCRIPTION:${o.notes}`] : []),
  ...(o.rule ? [`RRULE:${o.rule}`] : []), ...(o.oneDate ? [`RECURRENCE-ID;TZID=Europe/Berlin:${o.oneDate}`] : []),
  `ORGANIZER;CN=${o.orgName ?? 'Chidi'}:mailto:${o.org ?? ORG}`, 'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:you@example.com', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')
const mail = (o = {}) => buildMessage({ from: { name: o.name ?? 'Chidi', addr: o.from ?? ORG }, to: [{ name: '', addr: 'you@example.com' }],
  subject: 'Invitation', text: 'Please answer.', date: Date.UTC(2026, 11, 1), messageId: 'inv@example.com', calendar: { method: o.method ?? 'REQUEST', text: ics(o) } })
const stored = (o = {}) => ({ id: 'e-mine', uid: 'ev-1@example.com', title: 'Planning', start: '2026-12-03T10:00', tz: 'Europe/Berlin', dur: 'PT1H', allDay: false,
  seq: 0, location: 'Room 4', organizer: { addr: ORG, name: 'Chidi' }, attendees: [{ addr: 'you@example.com', name: '', status: 'accepted' }], ...o })

const browser = await ENGINE.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Europe/Berlin', locale: 'en-GB' })
  const requests = [], errors = [], popups = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  await context.routeWebSocket(/.*/, (ws) => { requests.push(ws.url()); ws.close() })
  const p = await context.newPage()
  p.setDefaultTimeout(8000)
  context.on('page', (pg) => { if (pg !== p) popups.push(pg.url()) })
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  await p.evaluate(() => localStorage.setItem('bento-mail-from', 'You <you@example.com>'))

  /** A mailbox with one message and these events in the first of two calendars; the message open. */
  const open = async (raw, events = []) => {
    await p.evaluate(({ message, events }) => {
      const d = JSON.parse(window.bento.serialize())
      for (const f of d.folders) f.messages = []
      d.folders.find((f) => f.role === 'inbox').messages.push(message)
      d.calendars = [{ id: 'c-home', name: 'Home', color: '#3B82F6', tz: 'Europe/Berlin', events }, { id: 'c-work', name: 'Work', color: '#E5484D', tz: 'Europe/Berlin', events: [] }]
      window.bento.loadDoc(JSON.stringify(d))
      window.bento.show('mail')
    }, { message: { id: `m-${Math.random().toString(36).slice(2)}`, raw, sum: summarize(raw), flags: { seen: true }, labels: [], added: 1 }, events })
    await p.locator('.mv-row').click()
    await p.waitForSelector('.iv-card')
  }
  const state = () => p.evaluate(() => ({
    events: window.bento.doc.calendars.flatMap((c) => c.events.map((e) => ({ cal: c.id, title: e.title, start: e.start, notes: e.notes ?? '', place: e.location ?? '', rule: e.rrule ?? '', overrides: Object.keys(e.overrides ?? {}).length, mine: e.attendees?.find((a) => a.addr === 'you@example.com')?.status }))),
    drafts: (window.bento.doc.folders.find((f) => f.role === 'drafts')?.messages ?? []).map((m) => m.sum.subject),
  }))
  const click = (name) => p.locator('.iv-card .iv-btn', { hasText: new RegExp(`^${name}$`) }).click()
  const dialog = () => p.evaluate(() => { const d = document.querySelector('.iv-confirm'); return d ? { text: d.textContent, lines: Array.from(d.querySelectorAll('.iv-change')).map((n) => n.textContent) } : null })
  const yes = (name) => p.locator('.iv-confirm button', { hasText: new RegExp(`^${name}$`) }).click()
  const J = JSON.stringify

  H(`a new invitation (${ENGINE.name()})`)
  for (const [button, status, subject, n] of [['Accept', 'accepted', 'Accepted: Planning', 1], ['Maybe', 'tentative', 'Tentative: Planning', 1], ['Decline', undefined, 'Declined: Planning', 0]]) {
    await open(mail({ name: 'Your Bank' }))
    const s0 = await state()
    const card = await p.locator('.iv-card').textContent()
    if (button === 'Accept') {
      ok(s0.events.length === 0 && s0.drafts.length === 0, 'opening the invitation adds nothing')
      ok(card.includes(`Chidi <${ORG}>`) && card.includes(`says it is from ${ORG}`) && card.includes('The sender is not verified.'), 'the card shows the organiser\'s address and says the sender is not verified')
    }
    await click(button)
    await p.waitForTimeout(150)
    const s = await state()
    ok(s.events.length === n && s.events[0]?.mine === status && J(s.drafts) === J([subject]) && await dialog() === null, `${button}: one click, ${n ? 'the event' : 'no event'} and the reply draft (${J(s)})`)
  }

  H('no account: the reply is a draft, with a note')
  await open(mail())
  ok(await p.locator('.iv-where').textContent() === 'Your reply is saved as a draft; connect an account to send it.', 'with no account to send from, the card says the reply will be a draft')
  ok(await p.locator('.iv-note').isHidden(), 'the note field waits behind Add a note')
  await p.locator('.iv-card .iv-btn', { hasText: 'Add a note' }).click()
  ok(await p.evaluate(() => document.activeElement?.classList.contains('iv-note')), 'Add a note opens the field, focused')
  await p.keyboard.type('Running 5 min late; <b>sorry</b>')
  await p.keyboard.press('Enter')
  await p.keyboard.type('Second line')
  ok((await state()).drafts.length === 0, 'typing a note (Enter included) answers nothing')
  await click('Accept')
  await p.waitForTimeout(150)
  const noted = await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'drafts')?.messages.map((m) => m.raw) ?? [])
  const np = noted.length === 1 ? parseMessage(noted[0]) : null
  const nev = np?.calendar[0] ? parseIcs(np.calendar[0].text) : null
  ok(nev?.method === 'REPLY' && /\nCOMMENT:Running 5 min late\\; <b>sorry<\/b>\\nSecond line\r?\n/.test(np.calendar[0].text.replace(/\r?\n[ \t]/g, '')),
    `the draft's REPLY carries the note as COMMENT, as text (${JSON.stringify(np?.calendar[0]?.text.match(/COMMENT[^\r]*/)?.[0])})`)
  ok(/Running 5 min late; <b>sorry<\/b>\nSecond line/.test(np?.text ?? '') && !np?.html, 'and as the body text, never markup')
  ok(np?.to.map((a) => a.addr).join() === ORG && nev?.events[0].attendees?.length === 1 && nev.events[0].attendees[0].status === 'accepted', 'to the organiser only, with one ATTENDEE')

  H('an update to an event already in the calendar')
  const update = mail({ seq: 2, start: '20261203T140000', place: 'Room 9' })
  const mine = stored({ notes: 'my own note' })
  const expect = ['Starts: 2026-12-03T10:00 → 2026-12-03T14:00', 'Where: Room 4 → Room 9', 'Notes: my own note → (empty)']
  await open(update, [mine])
  const before = J(await state())
  const onCard = await p.locator('.iv-diff .iv-change').allTextContents()
  ok(J([...onCard].sort()) === J([...expect].sort()), `the card lists every change before any click, the person's own note included (${J(onCard)})`)
  await click('Accept')
  const d1 = await dialog()
  ok(!!d1 && J([...d1.lines].sort()) === J([...expect].sort()) && d1.text.includes('The sender is not verified.') && J(await state()) === before,
    'Accept asks first, with the same list and the sender warning, and has changed nothing')
  await p.keyboard.press('Escape')
  ok(await dialog() === null && J(await state()) === before, 'Esc: nothing changed')
  await click('Accept')
  await yes('Change')
  await p.waitForTimeout(150)
  const s2 = await state()
  ok(s2.events.length === 1 && s2.events[0].start === '2026-12-03T14:00' && s2.events[0].place === 'Room 9' && s2.drafts.length === 1, `the second click applies it (${J(s2.events)})`)
  await p.evaluate(() => window.bento.store.undo())
  ok(J(await state()) === before, 'and one undo takes back the event and the reply together')

  await open(mail({ seq: 0 }), [stored()])
  ok(await p.locator('.iv-diff').count() === 0, 'control: the same version, with nothing different, lists no change')
  await click('Maybe')
  await p.waitForTimeout(150)
  const s3 = await state()
  ok(await dialog() === null && s3.events[0].mine === 'tentative', 'and changing only the answer does not ask')
  await open(mail({ seq: 0 }), [stored()])
  await p.selectOption('.iv-pick', 'c-work')
  await click('Accept')
  const d2 = await dialog()
  ok(J(d2?.lines) === J(['Moves from Home to Work']) && (await state()).events[0].cal === 'c-home', `choosing another calendar says it moves the event (${J(d2?.lines)})`)
  await yes('Change')
  await p.waitForTimeout(150)
  ok((await state()).events.map((e) => e.cal).join() === 'c-work', 'and then it does')
  await open(mail({ seq: 0 }), [stored(), stored({ id: 'e-two' })])
  await click('Accept')
  ok((await dialog())?.lines.includes('Replaces 2 copies with one'), 'two stored copies: it says they become one')
  await p.keyboard.press('Escape')
  await open(mail({ seq: 0 }), [stored()])
  await click('Decline')
  const d3 = await dialog()
  ok(d3?.lines.length === 1 && /^Removes “Planning” \(.+\) from Home$/.test(d3.lines[0]) && (await state()).events.length === 1, `declining an event you have says it removes it, first (${J(d3?.lines)})`)
  await yes('Remove')
  await p.waitForTimeout(150)
  const s4 = await state()
  ok(s4.events.length === 0 && J(s4.drafts) === J(['Declined: Planning']), 'and then removes it, with the reply')

  H('the calendar changes while the dialog is open')
  await open(update, [mine])
  await click('Accept')
  await p.waitForSelector('.iv-confirm')
  await p.evaluate(() => window.bento.store.commit((d) => { d.calendars[0].events[0].notes = 'a newer note' }))
  await yes('Change')
  await p.waitForTimeout(150)
  const s5 = await state()
  ok(s5.events[0].notes === 'a newer note' && s5.events[0].start === '2026-12-03T10:00' && s5.drafts.length === 0, `what was shown no longer holds, so nothing is done (${J(s5.events)})`)

  H('a cancellation')
  await open(mail({ method: 'CANCEL', seq: 3 }), [stored()])
  const lines = await p.locator('.iv-diff .iv-change').allTextContents()
  ok(lines.length === 1 && /^Removes “Planning”/.test(lines[0]), `the card says what it would remove (${J(lines)})`)
  await click('Remove from calendar')
  const d4 = await dialog()
  ok(J(d4?.lines) === J(lines) && (await state()).events.length === 1, 'the first click only asks')
  await p.keyboard.press('Escape')
  ok((await state()).events.length === 1, 'Esc keeps the event')
  await click('Remove from calendar')
  await yes('Remove')
  await p.waitForTimeout(150)
  ok((await state()).events.length === 0, 'the second click removes it')

  H('someone else')
  for (const method of ['REQUEST', 'CANCEL']) {
    await open(mail({ method, seq: 9, from: 'mallory@evil.example', name: 'Chidi' }), [stored()])
    const labels = await p.locator('.iv-card .iv-btn').allTextContents()
    const text = await p.locator('.iv-card').textContent()
    ok(!labels.some((x) => /Accept|Maybe|Decline|Remove/.test(x)) && text.includes('not from the organiser') && text.includes('says it is from mallory@evil.example') && (await state()).events.length === 1,
      `${method} from another address: no button acts, and the real address is shown (${J(labels)})`)
  }

  await open(mail({ seq: 9, from: 'mallory@evil.example', org: 'mallory@evil.example', start: '20261203T140000' }), [stored()])
  ok(!(await p.locator('.iv-card .iv-btn').allTextContents()).some((x) => /Accept|Maybe|Decline|Remove/.test(x)) && (await state()).events[0].start === '2026-12-03T10:00',
    'naming yourself organiser of somebody else\'s event gives no button either')

  H('a forged From, which the rules cannot tell from the organiser')
  // From is the organiser's address, so this is exactly what a forger sends.
  for (const [method, button, word] of [['REQUEST', 'Accept', 'Change'], ['CANCEL', 'Remove from calendar', 'Remove']]) {
    await open(mail({ method, seq: 5, start: '20261203T230000', name: 'Anyone' }), [stored()])
    await p.waitForTimeout(300)
    const opened = J(await state())
    const said = (await p.locator('.iv-card').textContent()).includes('The sender is not verified.')
    const listed = await p.locator('.iv-diff .iv-change').count()
    await click(button)
    const asked = await dialog()
    ok(said && listed > 0 && asked?.text.includes('The sender is not verified.') && J(await state()) === opened && JSON.parse(opened).drafts.length === 0 && JSON.parse(opened).events[0].start === '2026-12-03T10:00',
      `${method}: opening it and the first click change nothing and write no reply; both the card and the dialog say the sender is not verified and list the change`)
    ok(await p.locator('.iv-confirm button', { hasText: new RegExp(`^${word}$`) }).count() === 1, `${method}: only a second click on ${word} would act`)
    await p.keyboard.press('Escape')
  }

  H('opening a message never acts, whatever its method')
  for (const method of ['REQUEST', 'CANCEL', 'PUBLISH', 'REPLY', 'COUNTER', 'ADD', 'REFRESH', 'DECLINECOUNTER']) {
    await open(mail({ method, seq: 7, start: '20261203T230000' }), [stored()])
    await p.waitForTimeout(150)
    const now = await state()
    ok(now.events.length === 1 && now.events[0].start === '2026-12-03T10:00' && now.events[0].mine === 'accepted' && now.drafts.length === 0, `${method}: the event and your answer are as they were, and there is no reply draft`)
  }

  H('a repeating event')
  const WEEKLY = 'FREQ=WEEKLY;BYDAY=TH'
  await open(mail({ rule: WEEKLY }))
  const cardText = await p.locator('.iv-card').textContent()
  await click('Accept')
  await p.waitForTimeout(150)
  const w1 = await state()
  ok(cardText.includes('Repeats') && w1.events.length === 1 && w1.events[0].rule === WEEKLY, `the card says it repeats, and accepting stores one series (${J(w1.events)})`)
  const weekly = stored({ rrule: WEEKLY })
  await open(mail({ seq: 1, rule: 'FREQ=DAILY' }), [weekly])
  await click('Accept')
  const d6 = await dialog()
  ok(J(d6?.lines) === J([`Repeats: ${WEEKLY} → FREQ=DAILY`]) && (await state()).events[0].rule === WEEKLY, `a changed repeat rule is listed before anything changes (${J(d6?.lines)})`)
  await p.keyboard.press('Escape')
  await open(mail({ seq: 1 }), [weekly])
  await click('Accept')
  const d7 = await dialog()
  ok(J(d7?.lines) === J([`Repeats: ${WEEKLY} → (empty)`]), `so is an update that would end the series (${J(d7?.lines)})`)
  await p.keyboard.press('Escape')
  for (const method of ['REQUEST', 'CANCEL']) {
    await open(mail({ method, seq: 4, oneDate: '20261210T100000', start: '20261210T150000' }), [weekly])
    const labels = await p.locator('.iv-card .iv-btn').allTextContents()
    const now = await state()
    ok((await p.locator('.iv-card').textContent()).includes('one date of a repeating event') && !labels.some((x) => /Accept|Maybe|Decline|Remove/.test(x)) && now.events.length === 1 && now.events[0].rule === WEEKLY && now.events[0].overrides === 0,
      `${method} for one date, from the organiser: refused with the reason, no button acts, the series is untouched (${J(labels)})`)
  }
  await open(mail({ method: 'CANCEL', seq: 4, rule: WEEKLY }), [weekly])
  await click('Remove from calendar')
  ok((await state()).events.length === 1 && (await dialog())?.lines.length === 1, 'cancelling the whole series asks first')
  await yes('Remove')
  await p.waitForTimeout(150)
  ok((await state()).events.length === 0, 'and then removes it')

  H('markup in every field')
  const X = '<img src=https://evil.example/x onerror=window.PWNED=1>'
  await open(mail({ seq: 2, title: `${X}title`, place: `${X}place`, notes: `${X}notes`, orgName: '"<b>org</b>"' }), [stored()])
  const shownText = await p.locator('.iv-card').textContent()
  await click('Accept')
  const d5 = await dialog()
  const made = await p.evaluate(() => document.querySelectorAll('.iv-card img, .iv-card b, .iv-card script, .iv-confirm img, .iv-confirm b, .iv-confirm script').length)
  ok(shownText.includes(`${X}title`) && shownText.includes('<b>org</b>') && d5.lines.some((l) => l.includes(`${X}notes`)) && made === 0, `it is shown as its characters, on the card and in the dialog (${made} elements)`)
  await p.keyboard.press('Escape')
  await p.waitForTimeout(300)
  ok(await p.evaluate(() => typeof window.PWNED) === 'undefined' && requests.length === 0 && popups.length === 0, `nothing ran, was requested or opened (${J(requests)})`)
  ok(errors.length === 0, `no page error (${J(errors)})`)
} catch (e) {
  ok(false, `stopped: ${String(e.message).split('\n')[0]}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
