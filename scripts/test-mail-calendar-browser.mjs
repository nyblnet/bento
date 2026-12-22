// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail's calendar, used with a mouse and a keyboard in the built shell.
//
//   npm run build:single --prefix mail && node scripts/test-mail-calendar-browser.mjs
//
// The layout and model rigs do the arithmetic under node. This drives the view:
//
//   1. create by clicking New event, filling the dialog and saving; create by
//      dragging in the week grid; Esc closes the dialog and changes nothing;
//      quick add: n, a line of words, a live preview, Enter (one undo step),
//      the event drawn at its time in the week it jumped to; Esc adds nothing;
//      the Quick add button, and the ⋯ menu on a phone, open the same field;
//      Insert availability in the composer writes the free time as text, and
//      one undo in the message takes it back;
//   2. edit through the dialog; an end before the start is refused;
//   3. move and resize by dragging. The event is in ANOTHER zone, so its wall
//      time must move and its zone must stay; the drawn block is measured;
//   4. one date of a series moved: an override, and the series is unmoved;
//   5. an untrusted .ics whose title, description, place, name and calendar
//      name are markup: shown as its characters in every view and in the
//      dialog, no element made from it, nothing run, nothing requested;
//      The file's and the calendar's names too, wherever they are shown;
//   6. export, then import into an empty document: the same events;
//   7. phone width (390 px): no sideways page scroll, the dialog fits, and
//      creating works; dark theme: the colours really painted change, and text
//      keeps a readable contrast with what is behind it;
//   8. the view keys, pressed: d is one column (today's event measured at its
//      hour), x three, w seven, m the month; the ? sheet lists them; / searches
//      every calendar (a series, a hidden calendar), ↓ and Enter show the hit
//      in the grid, focused and on screen; Esc clears; a markup title in the
//      results is text; a fresh viewer at 390 px opens on the day, at
//      1280 px on the month, and a mode chosen at 390 px is kept.
//
// Mutations (Chromium, each judged by exit code on a build that succeeded and
// changed: a mutant that does not compile leaves the previous build in place,
// and the rig then judges that one): week-block titles set with innerHTML (3
// rows), a drag using the viewer's zone (3), "This event" changing the whole
// series (1), the narrow layout off (3), an end before the start accepted (1).
//
// The clock is fixed and every zone is stated. Every request is aborted and
// recorded, and any is a failure. BENTO_BROWSER=webkit runs it on WebKit.
import { readFileSync } from 'node:fs'

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const ENGINE = process.env.BENTO_BROWSER === 'webkit' ? webkit : chromium
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)

const NOW = new Date('2026-12-02T09:00:00Z')     // a Wednesday, 10:00 in Berlin
const PWN = '<img src=https://evil.example/x onerror=window.PWNED=1>'
const ICS = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//x//EN', `X-WR-CALNAME:${PWN}`,
  'BEGIN:VEVENT', 'UID:hostile@evil.example', 'DTSTAMP:20261201T080000Z',
  'DTSTART;TZID=Europe/Berlin:20261203T140000', 'DURATION:PT2H',
  `SUMMARY:${PWN}title`, `DESCRIPTION:${PWN}<script>window.PWNED=2</script>notes`, `LOCATION:${PWN}place`,
  `ORGANIZER;CN="${PWN.replace(/[=]/g, '')}":mailto:mallory@evil.example`,
  'ATTENDEE;CN="<b>bold</b>";PARTSTAT=ACCEPTED:mailto:bob@evil.example',
  'URL:javascript:window.PWNED=3', 'ATTACH:https://evil.example/attachment',
  'END:VEVENT', 'END:VCALENDAR', '',
].join('\r\n')

const browser = await ENGINE.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Berlin', locale: 'en-GB', acceptDownloads: true })
  const requests = [], errors = [], popups = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  await context.routeWebSocket(/.*/, (ws) => { requests.push(ws.url()); ws.close() })
  const p = await context.newPage()
  p.setDefaultTimeout(8000)
  context.on('page', (pg) => { if (pg !== p) popups.push(pg.url()) })
  p.on('pageerror', (e) => errors.push(e.message))
  await p.clock.setFixedTime(NOW)
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)

  const load = (events) => p.evaluate((events) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    d.calendars = [{ ...d.calendars[0], name: 'Home', tz: 'Europe/Berlin', events }]
    window.bento.loadDoc(JSON.stringify(d))
    window.bento.show('calendar')
  }, events)
  const events = () => p.evaluate(() => window.bento.doc.calendars.flatMap((c) => c.events))
  const event = async (id) => (await events()).find((e) => e.id === id)
  const mode = async (m) => { await p.click(`[data-mode="${m}"]`); await p.waitForTimeout(50) }
  const field = (f) => p.locator(`.cal-editor [data-field="${f}"]`)
  const save = async () => { await p.click('.cal-editor [data-act="save"]') }
  const box = (sel) => p.locator(sel).first().boundingBox()
  const drag = async (x0, y0, x1, y1) => {
    await p.mouse.move(x0, y0); await p.mouse.down()
    await p.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, { steps: 4 })
    await p.mouse.move(x1, y1, { steps: 4 }); await p.mouse.up()
    await p.waitForTimeout(100)
  }
  const HOUR = 48

  H(`create (${ENGINE.name()})`)
  await load([])
  await mode('week')
  await p.click('[data-act="new"]')
  await p.waitForSelector('.cal-editor')
  ok(await p.evaluate(() => document.activeElement?.getAttribute('data-field') === 'title'), 'New event opens the dialog with the title focused')
  await p.keyboard.type('Typed by hand')
  await field('startDate').fill('2026-12-03')
  await field('startTime').fill('11:15')
  await field('endTime').fill('12:00')
  await field('location').fill('Room 4')
  await p.keyboard.press('Enter')
  await p.waitForSelector('.cal-editor', { state: 'detached' })
  let all = await events()
  ok(all.length === 1 && all[0].title === 'Typed by hand' && all[0].start === '2026-12-03T11:15' && all[0].tz === 'Europe/Berlin' && all[0].dur === 'PT45M' && all[0].location === 'Room 4',
    `saved as typed, in the viewer's zone, Enter saving (${JSON.stringify(all.map((e) => [e.title, e.start, e.tz, e.dur]))})`)
  await p.click('[data-act="new"]')
  await p.keyboard.type('Thrown away')
  await p.keyboard.press('Escape')
  ok(await p.locator('.cal-editor').count() === 0 && (await events()).length === 1, 'Esc closes the dialog and creates nothing')

  const col = await box('.cal-daycol[data-day="2026-12-04"]')
  const at = (hour) => col.y + hour * HOUR
  await drag(col.x + 60, at(10) + 2, col.x + 60, at(11.5))
  await p.waitForSelector('.cal-editor')
  await field('title').fill('Dragged out')
  await save()
  await p.waitForSelector('.cal-editor', { state: 'detached' })
  const dragged = (await events()).find((e) => e.title === 'Dragged out')
  ok(dragged?.start === '2026-12-04T10:00' && dragged?.dur === 'PT1H30M', `dragging from 10:00 to 11:30 makes that event (${dragged?.start}, ${dragged?.dur})`)

  H('edit')
  await p.locator(`.cal-block[data-ev="${dragged.id}"]`).focus()
  await p.keyboard.press('Enter')
  await p.waitForSelector('.cal-editor')
  ok(await field('title').inputValue() === 'Dragged out', 'Enter on a focused event opens it')
  await field('endTime').fill('09:00')
  await save()
  ok(await p.locator('.cal-error').isVisible() && (await event(dragged.id)).dur === 'PT1H30M', 'an end before the start is refused, and nothing is saved')
  await field('endTime').fill('12:00')
  await field('title').fill('Renamed')
  await field('notes').fill('Bring the plan')
  await save()
  await p.waitForSelector('.cal-editor', { state: 'detached' })
  const renamed = await event(dragged.id)
  ok(renamed.title === 'Renamed' && renamed.dur === 'PT2H' && renamed.notes === 'Bring the plan', `the edit is saved (${renamed.title}, ${renamed.dur})`)
  await p.evaluate(() => window.bento.store.undo())
  ok((await event(dragged.id)).title === 'Dragged out', 'one undo takes the whole edit back')

  H('quick add')
  // A section that cannot start (on a build without the feature) is a red
  // row, not a crash, and the rows after it still run.
  try {
    // n opens a one-line field; the words become an event, shown before it is
    // added; Enter adds it as one undo step and the grid shows it where it is.
    await load([])
    await mode('week')
    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.press('n')
    await p.waitForSelector('.cal-quickadd [data-field="quick"]', { timeout: 3000 })
    ok(await p.evaluate(() => document.activeElement?.getAttribute('data-field') === 'quick'), 'n opens quick add with the field focused')
    await p.keyboard.type('Lunch with Ana fri 1pm 90m')
    const preview = await p.locator('.cal-qa-preview').innerText()
    ok(preview.includes('Lunch with Ana') && preview.includes('Fri 4 Dec, 13:00–14:30 · Europe/Berlin'), `the preview says what will be added, as typed (${JSON.stringify(preview)})`)
    ok((await events()).length === 0, 'and nothing is added while typing')
    await p.keyboard.press('Enter')
    await p.waitForSelector('.cal-quickadd', { state: 'detached' })
    const quick = (await events())[0]
    ok((await events()).length === 1 && quick.title === 'Lunch with Ana' && quick.start === '2026-12-04T13:00' && quick.dur === 'PT1H30M' && quick.tz === 'Europe/Berlin' && !quick.allDay && /@bento\.mail$/.test(quick.uid),
      `Enter adds it: Friday 13:00 for 90 minutes in the viewer's zone (${JSON.stringify(quick && [quick.title, quick.start, quick.dur, quick.tz])})`)
    ok(await p.evaluate(() => window.bento.store.undoLabel) === 'Quick add event', 'as one named step')
    const qBlock = await box(`.cal-block[data-ev="${quick.id}"]`)
    const qCol = await box('.cal-daycol[data-day="2026-12-04"]')
    ok(qBlock && Math.abs(qBlock.y - qCol.y - 13 * HOUR) < 3 && Math.abs(qBlock.height - 1.5 * HOUR) < 4 && qBlock.x >= qCol.x - 1 && qBlock.x < qCol.x + qCol.width,
      `and it is drawn in Friday's column from 13:00, 90 minutes tall (${qBlock && Math.round(qBlock.y - qCol.y)} px, ${qBlock && Math.round(qBlock.height)} px)`)
    ok(await p.evaluate((id) => document.activeElement?.getAttribute('data-ev') === id, quick.id), 'the new event has the focus')
    await p.evaluate(() => window.bento.store.undo())
    ok((await events()).length === 0, 'one undo takes it back')

    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.press('n')
    await p.waitForSelector('.cal-quickadd')
    await p.keyboard.type('Thrown away tomorrow 9am')
    await p.keyboard.press('Escape')
    ok(await p.locator('.cal-quickadd').count() === 0 && (await events()).length === 0, 'Esc closes quick add and adds nothing')

    // another zone, and a jump: the grid goes to the event's week
    await p.keyboard.press('n')
    await p.waitForSelector('.cal-quickadd')
    await p.keyboard.type('Flight to Lisbon dec 28 07:40 Europe/Lisbon')
    const far = await p.locator('.cal-qa-when').innerText()
    ok(far.includes('Mon 28 Dec, 07:40–08:40 · Europe/Lisbon') && far.includes('08:40–09:40 Berlin'), `a stated zone is kept, and the viewer's own times shown beside it (${JSON.stringify(far)})`)
    await p.keyboard.press('Enter')
    await p.waitForSelector('.cal-quickadd', { state: 'detached' })
    const flight = (await events()).find((e) => e.title === 'Flight to Lisbon')
    const fBlock = await box(`.cal-block[data-ev="${flight?.id}"]`)
    const fCol = await box('.cal-daycol[data-day="2026-12-28"]')
    ok(flight?.start === '2026-12-28T07:40' && flight?.tz === 'Europe/Lisbon' && fBlock && fCol && Math.abs(fBlock.y - fCol.y - (8 + 40 / 60) * HOUR) < 3,
      `stored on Lisbon's clock, and the grid jumped to that week and draws it at 08:40 Berlin (${flight?.start} ${flight?.tz}, ${fBlock && fCol && Math.round(fBlock.y - fCol.y)} px)`)

    await p.keyboard.press('t')
    await p.keyboard.press('n')
    await p.waitForSelector('.cal-quickadd')
    await p.keyboard.type('Standup every weekday 9:15 at <b>Room</b>')
    await p.keyboard.press('Enter')
    await p.waitForSelector('.cal-quickadd', { state: 'detached' })
    const standup = (await events()).find((e) => e.title === 'Standup')
    ok(standup?.rrule === 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' && standup?.start === '2026-12-03T09:15' && standup?.location === '<b>Room</b>',
      `a repeat and a place (${JSON.stringify(standup && [standup.start, standup.rrule, standup.location])})`)
    const rep = await p.evaluate(() => ({ fri: document.querySelectorAll('.cal-daycol[data-day="2026-12-04"] .cal-block').length, b: document.querySelectorAll('#app b:not(.m-logo-word)').length, mode: document.querySelector('[data-mode][aria-pressed="true"]')?.dataset.mode }))
    ok(rep.fri >= 1 && rep.b === 0, `it repeats in the grid, and the place made no element (${JSON.stringify(rep)})`)

    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.press('N')
    await p.waitForSelector('.cal-editor')
    ok(true, 'Shift+N still opens the full New event dialog')
    await p.keyboard.press('Escape')
    await p.keyboard.press('n')
    await p.waitForSelector('.cal-quickadd')
    await p.keyboard.type('Offsite jan 5-7')
    await p.keyboard.press('Shift+Enter')
    await p.waitForSelector('.cal-editor')
    ok(await field('title').inputValue() === 'Offsite' && await field('startDate').inputValue() === '2027-01-05', 'Shift+Enter opens the full editor on the same draft')
    await p.keyboard.press('Escape')
    ok(!(await events()).some((e) => e.title === 'Offsite'), 'and closing it adds nothing')

    // the mouse has its way in too: the Quick add button beside New event
    await p.click('[data-act="quick"]')
    await p.waitForSelector('.cal-quickadd [data-field="quick"]', { timeout: 3000 })
    ok(await p.evaluate(() => document.activeElement?.getAttribute('data-field') === 'quick'), 'the Quick add button opens the same field, focused')
    await p.keyboard.press('Escape')
    await p.setViewportSize({ width: 820, height: 900 })
    await p.waitForTimeout(200)
    const bar820 = await p.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      out: Array.from(document.querySelectorAll('.cal-bar button')).filter((b) => { const q = b.getBoundingClientRect(); return q.width && (q.right > innerWidth + 1 || q.left < -1) }).length,
      more: document.querySelector('[data-act="more"]').getBoundingClientRect().width > 0,
    }))
    ok(bar820.page <= 820 && bar820.out === 0 && bar820.more, `at 820 px, just above the phone layout, every toolbar button is on screen and ⋯ (which lists quick add) is one of them (${JSON.stringify(bar820)})`)
    await p.click('[data-act="more"]')
    await p.locator('.cal-menu button', { hasText: 'Quick add event' }).click({ timeout: 3000 })
    await p.waitForSelector('.cal-quickadd [data-field="quick"]', { timeout: 3000 })
    await p.keyboard.press('Escape')
    await p.setViewportSize({ width: 1280, height: 900 })
    await p.waitForTimeout(200)
  } catch (e) {
    ok(false, `quick add: ${String(e.message).split('\n')[0]}`)
    for (let i = 0; i < 3; i++) {
      await p.keyboard.press('Escape')
      // a written message asks before it is thrown away
      if (await p.locator('.mv-dialog button', { hasText: 'Discard' }).count()) await p.locator('.mv-dialog button', { hasText: 'Discard' }).last().click()
    }
    await p.evaluate(() => window.bento.show('calendar'))
  }

  H('insert availability')
  // A section that cannot start (on a build without the feature) is a red
  // row, not a crash, and the rows after it still run.
  try {
    // A free/busy summary from the calendars into a message: busy is what is
    // not transparent, not declined; working hours 9 to 17 in the viewer's zone.
    await load([
      { id: 'a1', uid: 'a1@x', title: 'Busy', start: '2026-12-03T09:00', tz: 'Europe/Berlin', dur: 'PT1H', allDay: false, seq: 0 },
      { id: 'a2', uid: 'a2@x', title: 'NY call', start: '2026-12-03T06:00', tz: 'America/New_York', dur: 'PT2H', allDay: false, seq: 0 },
      { id: 'a3', uid: 'a3@x', title: 'Free', start: '2026-12-03T11:00', tz: 'Europe/Berlin', dur: 'PT1H', allDay: false, seq: 0, x: [['TRANSP', 'TRANSPARENT']] },
      { id: 'a4', uid: 'a4@x', title: 'Declined', start: '2026-12-04T09:00', tz: 'Europe/Berlin', dur: 'PT8H', allDay: false, seq: 0, attendees: [{ addr: 'you@example.com', name: '', status: 'declined' }] },
      { id: 'a5', uid: 'a5@x', title: 'Holiday', start: '2026-12-07', tz: '', dur: 'P1D', allDay: true, seq: 0 },
    ])
    await p.evaluate(() => { localStorage.setItem('bento-mail-from', 'Me <you@example.com>'); window.bento.show('mail') })
    await p.evaluate(() => document.activeElement?.blur())
    // formatted (the default) and plain text: the same lines, and one undo
    for (const mode of ['rich', 'plain']) {
    await p.evaluate((m) => localStorage.setItem('bento-mail-compose-format', m), mode)
    const BODY = mode === 'rich' ? '.mv-compose .mv-rt-body' : '.mv-compose textarea'
    const written = () => p.evaluate((q) => { const b = document.querySelector(q); return b.value ?? [...b.querySelectorAll('p')].map((x) => x.textContent.replace(/\u00a0/g, ' ')).join('\n') }, BODY)
    await p.keyboard.press('c')
    await p.waitForSelector('.mv-compose')
    await p.locator(BODY).focus()
    await p.keyboard.type('Hi Bo,')
    await p.keyboard.press('Enter')
    await p.locator('.mv-compose button', { hasText: 'Insert availability' }).click({ timeout: 3000 })
    const body = await written()
    const want = [
      'Hi Bo,',
      'Wed 2 Dec: 10:00–17:00 (Europe/Berlin)',
      'Thu 3 Dec: 10:00–12:00, 14:00–17:00 (Europe/Berlin)',
      'Fri 4 Dec: 09:00–17:00 (Europe/Berlin)',
      'Mon 7 Dec: 09:00–17:00 (Europe/Berlin)',
      'Tue 8 Dec: 09:00–17:00 (Europe/Berlin)',
    ].join('\n')
    ok(body.startsWith(want), `${mode}: the next five working days' free time is inserted as text (${JSON.stringify(body)})`)
    await p.keyboard.press('Control+z')
    ok(await written() === 'Hi Bo,\n', `${mode}: one undo in the message takes the insert back`)
    await p.keyboard.press('Escape')
    if (await p.locator('.mv-compose').count()) await p.locator('.mv-dialog button', { hasText: 'Discard' }).last().click()
    await p.waitForTimeout(100)
    }
    await p.evaluate(() => window.bento.show('calendar'))
  } catch (e) {
    ok(false, `insert availability: ${String(e.message).split('\n')[0]}`)
    for (let i = 0; i < 3; i++) {
      await p.keyboard.press('Escape')
      // a written message asks before it is thrown away
      if (await p.locator('.mv-dialog button', { hasText: 'Discard' }).count()) await p.locator('.mv-dialog button', { hasText: 'Discard' }).last().click()
    }
    await p.evaluate(() => window.bento.show('calendar'))
  }

  H('move and resize by dragging')
  await load([{ id: 'e-ny', uid: 'ny@x', title: 'New York call', start: '2026-12-03T04:00', tz: 'America/New_York', dur: 'PT1H', allDay: false, seq: 0 }])   // 10:00 Berlin
  await mode('week')
  const sel = '.cal-block[data-ev="e-ny"]'
  const b0 = await box(sel)
  const fri = await box('.cal-daycol[data-day="2026-12-04"]')
  ok(Math.abs(b0.y - (await box('.cal-daycol[data-day="2026-12-03"]')).y - 10 * HOUR) < 3, '04:00 in New York is drawn at 10:00 in Berlin')
  await drag(b0.x + 20, b0.y + 10, fri.x + 20, b0.y + 10 + 1.5 * HOUR)
  const moved = await event('e-ny')
  const b1 = await box(sel)
  ok(moved.start === '2026-12-04T05:30' && moved.tz === 'America/New_York' && moved.dur === 'PT1H', `moved one day and 1:30 later, still New York's clock (${moved.start} ${moved.tz} ${moved.dur})`)
  ok(b1.x > b0.x + b0.width / 2 && Math.abs(b1.y - b0.y - 1.5 * HOUR) < 3, `and the block is really drawn there (${Math.round(b1.x - b0.x)}, ${Math.round(b1.y - b0.y)} px)`)
  await drag(b1.x + 20, b1.y + b1.height - 2, b1.x + 20, b1.y + b1.height - 2 + HOUR)
  const resized = await event('e-ny')
  const b2 = await box(sel)
  ok(resized.dur === 'PT2H' && resized.start === '2026-12-04T05:30' && Math.abs(b2.height - b1.height - HOUR) < 3, `dragging its lower edge an hour makes it an hour longer (${resized.dur}, ${Math.round(b2.height - b1.height)} px)`)

  H('one date of a series')
  await load([{ id: 'e-s', uid: 's@x', title: 'Series', start: '2026-11-30T09:00', tz: 'Europe/Berlin', dur: 'PT1H', allDay: false, seq: 0, rrule: 'FREQ=DAILY;COUNT=5' }])
  await mode('week')
  const thu = await box('.cal-daycol[data-day="2026-12-03"] .cal-block')
  await drag(thu.x + 20, thu.y + 10, thu.x + 20, thu.y + 10 + 2 * HOUR)
  await p.waitForSelector('.cal-ask')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(100)
  const back = await box('.cal-daycol[data-day="2026-12-03"] .cal-block')
  ok(!(await event('e-s')).overrides && Math.abs(back.y - thu.y) < 1, 'dismissing the question changes nothing, and the block goes back')
  await drag(thu.x + 20, thu.y + 10, thu.x + 20, thu.y + 10 + 2 * HOUR)
  await p.click('.cal-ask [data-choice="one"]')
  await p.waitForTimeout(100)
  const series = await event('e-s')
  ok(series.start === '2026-11-30T09:00' && Object.values(series.overrides ?? {}).length === 1 && Object.values(series.overrides)[0].start === '2026-12-03T11:00',
    `"This event" writes one override and leaves the series alone (${JSON.stringify(series.overrides)})`)

  H('an untrusted .ics')
  await load([])
  await p.setInputFiles('[data-act="import-file"]', { name: '<img src=x onerror=window.PWNED=4>.ics', mimeType: 'text/calendar', buffer: Buffer.from(ICS) })
  await p.waitForFunction(() => window.bento.doc.calendars.some((c) => c.events.length))
  const hostile = (await events())[0]
  ok(hostile.title === `${PWN}title` && hostile.notes.includes('<script>'), 'control: the markup really arrived in the event')
  for (const m of ['month', 'week', 'agenda']) {
    await mode(m)
    const seen = await p.evaluate(() => document.querySelector('.cal-stage [data-ev] .cal-ev-title, .cal-stage [data-ev]')?.textContent ?? '')
    const made = await p.evaluate(() => document.querySelectorAll('#app img, #app script, #app b:not(.m-logo-word), #app a[href], body > img').length)
    ok(seen.includes(`${PWN}title`) && made === 0, `${m}: the title is shown as its characters, and made no element (${made})`)
  }
  await p.locator('.cal-stage [data-ev]').first().click()
  await p.waitForSelector('.cal-editor')
  const shown = { title: await field('title').inputValue(), notes: await field('notes').inputValue(), place: await field('location').inputValue(), people: await p.locator('.cal-person-name').allTextContents() }
  ok(shown.title === `${PWN}title` && shown.notes.includes('<script>window.PWNED=2</script>') && shown.place === `${PWN}place` && shown.people.some((x) => x.includes('<b>bold</b>')),
    `the dialog shows them all as text (${JSON.stringify(shown.people)})`)
  ok(await p.evaluate(() => document.querySelectorAll('.cal-editor img, .cal-editor script, .cal-editor b').length) === 0, 'and the dialog made no element from them')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(200)
  ok(await p.evaluate(() => typeof window.PWNED) === 'undefined' && requests.length === 0 && popups.length === 0, `nothing ran, was requested or opened (${JSON.stringify(requests)})`)

  // The names. A file's name is shown in the import notes; a calendar's name
  // in the sidebar, the agenda, the event dialog and the export menu. (The
  // name INSIDE an .ics, X-WR-CALNAME, is not shown anywhere: see below.)
  const made = () => p.evaluate(() => document.querySelectorAll('#app img, #app script, #app b:not(.m-logo-word), body > img').length)
  const FILE = '<img src=x onerror=window.PWNED=5>.ics'
  await p.setInputFiles('[data-act="import-file"]', { name: FILE, mimeType: 'text/calendar', buffer: Buffer.from('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n') })
  await p.waitForFunction((n) => document.querySelector('.cal-notes')?.textContent.includes(n), FILE)
  ok(await made() === 0, 'a file name that is markup is shown in the import notes as its characters')
  await p.evaluate((name) => window.bento.store.commit((d) => { d.calendars[0].name = name }), `${PWN}cal`)
  await mode('agenda')
  const names = await p.evaluate(() => ({ side: document.querySelector('.cal-cal-name')?.textContent, agenda: document.querySelector('.cal-ag-cal')?.textContent }))
  ok(names.side === `${PWN}cal` && names.agenda === `${PWN}cal` && await made() === 0, `so is a calendar name, in the sidebar and the agenda (${JSON.stringify(names)})`)
  await p.locator('.cal-stage [data-ev]').first().click()
  await p.waitForSelector('.cal-editor')
  const picked = await p.evaluate(() => document.querySelector('.cal-editor [data-field="calendar"] option').textContent)
  await p.keyboard.press('Escape')
  await p.click('[data-act="export"]')
  const item = await p.locator('.cal-menu [data-act^="export-"]').last().textContent()
  const named = p.waitForEvent('download')
  await p.locator('.cal-menu [data-act^="export-"]').last().click()
  const saved = (await named).suggestedFilename()
  ok(picked === `${PWN}cal` && item === `${PWN}cal` && await made() === 0, 'and in the event dialog and the export menu')
  ok(!/[<>"=:/\\]/.test(saved) && saved.endsWith('.ics'), `and the exported file's name drops the markup characters (${saved})`)
  const inside = await p.evaluate(() => ({ names: window.bento.doc.calendars.map((c) => c.name), text: document.body.textContent }))
  ok(ICS.includes('X-WR-CALNAME:') && inside.names.length === 1 && inside.names[0] === `${PWN}cal`, 'the calendar name inside the imported .ics (control: it has one) made no calendar and renamed none')
  await p.waitForTimeout(200)
  ok(await p.evaluate(() => typeof window.PWNED) === 'undefined' && requests.length === 0 && popups.length === 0, `still nothing ran, was requested or opened (${JSON.stringify(requests)})`)

  H('export and import')
  const two = [
    { id: 'e-1', uid: 'one@x', title: 'Plain; with, marks', start: '2026-12-03T10:00', tz: 'America/New_York', dur: 'PT1H30M', allDay: false, seq: 2, location: 'Here', notes: 'Line one\nLine two' },
    { id: 'e-2', uid: 'two@x', title: 'Weekly', start: '2026-12-01T09:00', tz: 'Europe/Berlin', dur: 'PT30M', allDay: false, seq: 0, rrule: 'FREQ=WEEKLY;BYDAY=TU' },
    { id: 'e-3', uid: 'three@x', title: 'Two days off', start: '2026-12-05', tz: '', dur: 'P2D', allDay: true, seq: 0 },
  ]
  const essence = (list) => JSON.stringify(list.map((e) => [e.uid, e.title, e.start, e.tz, e.dur, e.allDay, e.seq, e.rrule ?? '', e.location ?? '', e.notes ?? '']).sort())
  await load(two)
  const before = essence(await events())
  await p.click('[data-act="export"]')
  const dl = p.waitForEvent('download')
  await p.click('[data-act="export-all"]')
  const file = await dl
  const text = readFileSync(await file.path())
  ok(/\.ics$/.test(file.suggestedFilename()) && text.includes('BEGIN:VCALENDAR') && text.includes('TZID=America/New_York'), `Export writes a calendar file (${file.suggestedFilename()}, ${text.length} bytes)`)
  await load([])
  await p.setInputFiles('[data-act="import-file"]', { name: 'back.ics', mimeType: 'text/calendar', buffer: text })
  await p.waitForFunction(() => window.bento.doc.calendars.some((c) => c.events.length))
  const after = essence(await events())
  ok(after === before, `importing it gives the same three events (${after === before ? 'equal' : `${after} / ${before}`})`)

  H('dark theme')
  await mode('week')
  // The colour painted behind an element: the nearest ancestor with one.
  const paint = () => p.evaluate(() => {
    const rgb = (s) => {
      const c = document.createElement('canvas'); c.width = c.height = 1
      const g = c.getContext('2d'); g.fillStyle = s; g.fillRect(0, 0, 1, 1)
      return Array.from(g.getImageData(0, 0, 1, 1).data)
    }
    const behind = (e) => { for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] === 255) return c } return [255, 255, 255, 255] }
    const lum = (c) => { const [r, g, b] = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
    const out = { stage: behind(document.querySelector('.cal-stage')).slice(0, 3), ratios: {} }
    for (const q of ['.cal-period', '.cal-hourlabel', '.cal-block .cal-ev-title', '.cal-block .cal-ev-time']) {
      const e = document.querySelector(q)
      if (!e) { out.ratios[q] = 0; continue }
      const a = lum(rgb(getComputedStyle(e).color)), b = lum(behind(e))
      out.ratios[q] = Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100
    }
    return out
  })
  const theme = async (colorScheme) => { await p.emulateMedia({ colorScheme }); await p.waitForTimeout(300); return paint() }
  const light = await theme('light')
  const dark = await theme('dark')
  ok(light.stage[0] > 200 && dark.stage[0] < 80, `the grid is light in the light theme and dark in the dark one (${light.stage}, ${dark.stage})`)
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    ok(Object.values(t.ratios).every((r) => r >= 4.5), `${name}: text has at least 4.5:1 contrast (${JSON.stringify(t.ratios)})`)
  }

  H('view keys and event search')
  await p.emulateMedia({ colorScheme: 'light' })
  await load([
    { id: 'e-today', uid: 'today@x', title: 'Standing order', start: '2026-12-02T14:00', tz: 'Europe/Berlin', dur: 'PT1H', allDay: false, seq: 0 },
    { id: 'e-dent', uid: 'dent@x', title: 'Check-up', location: 'Dentist on Main Street', start: '2026-12-15T16:30', tz: 'Europe/Berlin', dur: 'PT45M', allDay: false, seq: 0 },
    { id: 'e-week', uid: 'week@x', title: 'Weekly review', start: '2026-11-02T09:00', tz: 'Europe/Berlin', dur: 'PT30M', allDay: false, seq: 0, rrule: 'FREQ=WEEKLY;COUNT=8', notes: 'agenda in the wiki' },
    { id: 'e-pwn', uid: 'pwn@x', title: `${PWN}findme`, start: '2026-12-04T08:00', tz: 'Europe/Berlin', dur: 'PT1H', allDay: false, seq: 0 },
  ])
  await mode('month')
  await p.locator('.cal-period').click()
  const cols = () => p.evaluate(() => [...document.querySelectorAll('.cal-stage .cal-daycol')].map((c) => c.dataset.day))
  await p.keyboard.press('t')      // a view opens on the cursor's day: put it on today
  await p.keyboard.press('d')
  await p.waitForTimeout(50)
  const dayCols = await cols()
  const geo = await p.evaluate(() => {
    const c = document.querySelector('.cal-daycol')?.getBoundingClientRect(), b = document.querySelector('.cal-block[data-ev="e-today"]')?.getBoundingClientRect()
    return b && c ? { dy: b.top - c.top, w: b.width, cw: c.width } : null
  })
  ok(JSON.stringify(dayCols) === '["2026-12-02"]' && await p.evaluate(() => document.querySelector('[data-mode="day"]')?.getAttribute('aria-pressed')) === 'true', `d shows one column, today's (${JSON.stringify(dayCols)})`)
  ok(geo && Math.abs(geo.dy - 14 * HOUR) < 3 && geo.cw > 600, `today's 14:00 event is drawn at 14:00 in a column the width of the grid (${JSON.stringify(geo)})`)
  await p.keyboard.press('x')
  await p.waitForTimeout(50)
  ok(JSON.stringify(await cols()) === '["2026-12-02","2026-12-03","2026-12-04"]', `x shows three columns from today (${JSON.stringify(await cols())})`)
  // the arrows walk the days (the day cursor); the page keys move the period
  await p.keyboard.press('PageDown')
  await p.waitForTimeout(50)
  ok((await cols())[0] === '2026-12-05', `PageDown in 3 days moves three days (${(await cols())[0]})`)
  await p.keyboard.press('t')
  await p.keyboard.press('w')
  await p.waitForTimeout(50)
  ok((await cols()).length === 7, 'w is the whole week again')
  await p.keyboard.press('m')
  await p.waitForTimeout(50)
  ok(await p.locator('.cal-stage .cal-month').count() === 1, 'm the month')
  const kept = await p.evaluate(() => JSON.parse(localStorage.getItem(`bento-mail-cal-${window.bento.doc.docId}`) || '{}').mode)
  ok(kept === 'month' && !(await p.evaluate(() => window.bento.serialize())).includes('"3day"'), `the mode is viewer state, kept beside the file, not in it (${kept})`)
  await p.keyboard.press('?')
  await p.waitForSelector('.m-sheet')
  const sheet = await p.locator('.m-sheet').textContent()
  ok(['Day', '3 days', 'Week', 'Month', 'Agenda', 'Search events', 'Go to today'].every((w) => sheet.includes(w)), 'the ? sheet lists the view keys and the search')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(50)

  // search: d first, so Enter must show the hit's own day
  await p.keyboard.press('d')
  await p.evaluate(() => { document.querySelector('.cal-cal-box')?.click() })   // hide the only calendar: search still finds it
  await p.waitForTimeout(50)
  await p.keyboard.press('/')
  ok(await p.evaluate(() => document.activeElement?.dataset.field) === 'cal-search', '/ puts the cursor in the search field')
  await p.keyboard.type('dentist')
  await p.waitForTimeout(50)
  const found = await p.evaluate(() => [...document.querySelectorAll('.cal-hit')].map((b) => [b.dataset.ev, b.dataset.day, b.querySelector('.cal-ev-title').textContent]))
  ok(JSON.stringify(found) === '[["e-dent","2026-12-15","Check-up"]]', `"dentist" lists the one event that says it, by its place (${JSON.stringify(found)})`)
  await p.keyboard.press('Enter')
  await p.waitForTimeout(100)
  const landed = await p.evaluate(() => {
    const a = document.activeElement, r = a?.getBoundingClientRect(), wk = document.querySelector('.cal-week')?.getBoundingClientRect()
    return { cols: [...document.querySelectorAll('.cal-daycol')].map((c) => c.dataset.day), ev: a?.dataset.ev, field: document.querySelector('[data-field="cal-search"]')?.value,
      onScreen: !!(r && wk && r.top >= wk.top && r.bottom <= wk.bottom), hidden: !document.querySelector('.cal-cal-box')?.checked }
  })
  ok(JSON.stringify(landed.cols) === '["2026-12-15"]' && landed.ev === 'e-dent' && landed.onScreen && landed.field === '' && !landed.hidden,
    `Enter shows its day, the event focused and scrolled into view, its calendar shown again (${JSON.stringify(landed)})`)
  await p.keyboard.press('/')
  await p.keyboard.type('wiki')
  await p.waitForTimeout(50)
  const weekly = await p.evaluate(() => [...document.querySelectorAll('.cal-hit')].map((b) => b.dataset.day))
  const active = await p.evaluate(() => document.querySelector('.cal-hit.cal-active')?.dataset.day)
  ok(weekly.length === 8 && active === '2026-12-07', `a weekly series is every date of it (${weekly.length}), the list opening on the next one (${active})`)
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(100)
  ok(JSON.stringify(await cols()) === '["2026-12-14"]' && await p.evaluate(() => document.activeElement?.dataset.key) === '2026-12-14T09:00', '↓ then Enter shows the date after it')
  await p.keyboard.press('/')
  await p.keyboard.type('findme')
  await p.waitForTimeout(50)
  const pwn = await p.evaluate(() => ({ text: document.querySelector('.cal-hit .cal-ev-title')?.textContent, made: document.querySelectorAll('#app img, body > img').length }))
  ok(pwn.text === `${PWN}findme` && pwn.made === 0, `a markup title in the results is its characters (${pwn.made} elements made)`)
  await p.keyboard.press('Escape')
  await p.waitForTimeout(50)
  ok(await p.locator('.cal-hit').count() === 0 && (await cols()).length === 1 && await p.evaluate(() => document.querySelector('[data-field="cal-search"]')?.value) === '', 'Esc clears the search and the day is back')
  // a daily meeting has 700 dates in the window: the list keeps the ones around today, not the oldest
  await load([{ id: 'e-std', uid: 'std@x', title: 'Daily stand-up', start: '2024-01-01T09:30', tz: 'Europe/Berlin', dur: 'PT15M', allDay: false, seq: 0, rrule: 'FREQ=DAILY' }])
  await p.locator('.cal-period').click()
  await p.keyboard.press('/')
  await p.keyboard.type('stand-up')
  await p.waitForTimeout(50)
  const daily = await p.evaluate(() => ({ n: document.querySelectorAll('.cal-hit').length, active: document.querySelector('.cal-hit.cal-active')?.dataset.day }))
  ok(daily.n === 300 && daily.active === '2026-12-03', `a daily meeting lists 300 dates around today and opens on the next one (${JSON.stringify(daily)})`)
  await p.keyboard.press('Tab')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(50)
  ok(await p.locator('.cal-hit').count() === 0 && await p.evaluate(() => document.querySelector('[data-field="cal-search"]')?.value) === '', 'with the cursor out of the field, Esc still clears the search')
  await p.waitForTimeout(200)
  ok(await p.evaluate(() => typeof window.PWNED) === 'undefined', 'nothing ran')

  H('a fresh viewer: the width picks the first mode')
  for (const [w, want] of [[390, 'day'], [1280, 'month']]) {
    const c2 = await browser.newContext({ viewport: { width: w, height: 800 }, timezoneId: 'Europe/Berlin', locale: 'en-GB' })
    await c2.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
    const q = await c2.newPage()
    q.setDefaultTimeout(8000)
    q.on('pageerror', (e) => errors.push(e.message))
    await q.clock.setFixedTime(NOW)
    await q.goto(SHELL)
    await q.waitForFunction(() => window.bento?.doc)
    await q.evaluate(() => window.bento.show('calendar'))
    await q.waitForTimeout(150)
    const seen = await q.evaluate(() => ({ pressed: document.querySelector('.cal-modes [aria-pressed="true"]')?.dataset.mode, cols: document.querySelectorAll('.cal-stage .cal-daycol').length, page: document.documentElement.scrollWidth }))
    ok(seen.pressed === want && (want !== 'day' || seen.cols === 1) && seen.page <= w, `${w} px: opens on ${want} (${JSON.stringify(seen)})`)
    if (w === 390) {
      await q.locator('.cal-period').click()
      await q.keyboard.press('m')
      // the same file opened again in this browser (a fresh page, the same docId)
      const same = await q.evaluate(() => window.bento.serialize())
      const q2 = await c2.newPage()
      q2.setDefaultTimeout(8000)
      await q2.clock.setFixedTime(NOW)
      await q2.goto(SHELL)
      await q2.waitForFunction(() => window.bento?.doc)
      await q2.evaluate((json) => { window.bento.loadDoc(json); window.bento.show('calendar') }, same)
      await q2.waitForTimeout(150)
      ok(await q2.evaluate(() => document.querySelector('.cal-modes [aria-pressed="true"]')?.dataset.mode) === 'month', 'a mode chosen on a phone is kept over the width, for that file')
    }
    await c2.close()
  }


  H('phone width')
  await p.setViewportSize({ width: 390, height: 800 })
  await p.waitForTimeout(300)
  for (const m of ['month', 'week', '3day', 'day', 'agenda']) {
    await mode(m)
    const w = await p.evaluate(() => {
      const r = document.querySelector('.cal-bar').getBoundingClientRect()
      const out = Array.from(document.querySelectorAll('.cal-bar button, .cal-bar input')).filter((b) => { const q = b.getBoundingClientRect(); return q.width && (q.right > innerWidth + 1 || q.left < -1) }).length
      return { page: document.documentElement.scrollWidth, bar: r.right, out }
    })
    ok(w.page <= 390 && w.bar <= 391 && w.out === 0, `${m}: no sideways page scroll, and every toolbar button and the search field is on screen (${JSON.stringify(w)})`)
  }
  await p.click('[data-act="new"]')
  await p.waitForSelector('.cal-editor')
  const fit = await box('.cal-editor')
  ok(fit.x >= 0 && fit.x + fit.width <= 391 && fit.y >= 0 && fit.y + fit.height <= 801, `the dialog fits (${JSON.stringify(fit)})`)
  await field('title').fill('From a phone')
  await p.locator('.cal-editor [data-act="save"]').scrollIntoViewIfNeeded()
  await save()
  await p.waitForSelector('.cal-editor', { state: 'detached' })
  ok((await events()).some((e) => e.title === 'From a phone'), 'and creating an event works there')
  try {
    // a phone has no n key: quick add is in the ⋯ menu, and its popover fits
    await p.click('[data-act="more"]')
    await p.locator('.cal-menu button', { hasText: 'Quick add event' }).click({ timeout: 3000 })
    await p.waitForSelector('.cal-quickadd [data-field="quick"]', { timeout: 3000 })
    await p.keyboard.type('Phone call tomorrow 4pm')
    const qfit = await box('.cal-quickadd')
    const qdoc = await p.evaluate(() => document.documentElement.scrollWidth)
    await p.click('.cal-quickadd [data-act="quick-add"]')
    await p.waitForSelector('.cal-quickadd', { state: 'detached' })
    const tapped = (await events()).find((e) => e.title === 'Phone call')
    ok(qfit.x >= 0 && qfit.x + qfit.width <= 391 && qdoc <= 390 && tapped?.start === '2026-12-03T16:00',
      `quick add from the ⋯ menu fits the phone and Add adds it (${JSON.stringify([qfit, qdoc, tapped?.start])})`)
  } catch (e) {
    ok(false, `quick add on a phone: ${String(e.message).split('\n')[0]}`)
    await p.keyboard.press('Escape')
  }

  ok(requests.length === 0 && popups.length === 0, `the whole run made no request and opened nothing (${JSON.stringify(requests)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} catch (e) {
  ok(false, `stopped: ${String(e.message).split('\n')[0]}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
