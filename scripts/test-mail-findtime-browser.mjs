// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail working hours and Find a time, driven by keyboard in the built shell.
//
//   npm run build:single --prefix mail && node scripts/test-mail-findtime-browser.mjs
//
// The arithmetic is pinned under node (test-mail-findtime.ts). This drives
// the view with real key presses:
//
//   1. Preferences (⌘, / Ctrl+,): set working hours, change Monday's end, turn
//      Saturday off; it is saved IN THE FILE (one undo step each) and read back
//      by serialize();
//   2. the week view shades the hours outside them: the shaded elements are
//      MEASURED (getBoundingClientRect against the day column), not read back
//      from the style that was written; an undo repaints the grid;
//   3. an event with an attendee who is busy elsewhere in the file: ⌥F opens
//      Find a time, the first slot avoids both the owner's and the attendee's
//      busy time, shows the attendee's zone, arrows move between slots, Enter
//      applies; saved, the block is drawn at the new hour (measured); a new
//      start date re-bases the list on that day;
//   4. the shortcut sheet lists the command; no request is made, nothing
//      thrown.
//
// The clock is fixed and every zone is stated.

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)

const NOW = new Date('2026-12-07T06:00:00Z')     // Monday, 07:00 in Berlin
const HOUR = 48
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, timezoneId: 'Europe/Berlin', locale: 'en-GB' })
  const requests = [], errors = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  const p = await context.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.clock.setFixedTime(NOW)
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)

  await p.evaluate(() => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    d.accounts[0].address = 'me@example.com'
    const e = (o) => ({ uid: `${o.id}@x`, title: o.id, tz: 'Europe/Berlin', dur: 'PT1H', allDay: false, seq: 0, ...o })
    d.calendars = [{ ...d.calendars[0], name: 'Home', tz: 'Europe/Berlin', events: [
      e({ id: 'mine', title: 'Focus', start: '2026-12-07T09:00' }),
      // an invitation from Bob, in his zone: 14:30 Kolkata is 10:00 Berlin; the owner declined it
      e({ id: 'bob', title: 'Bob review', start: '2026-12-07T14:30', tz: 'Asia/Kolkata', organizer: { addr: 'bob@example.com', name: '<b>Bob</b>' },
          attendees: [{ addr: 'me@example.com', name: '', status: 'declined' }] }),
      e({ id: 'plan', title: 'Planning', start: '2026-12-07T13:00', attendees: [{ addr: 'bob@example.com', name: '', status: 'needs-action' }] }),
    ] }]
    delete d.workHours
    window.bento.loadDoc(JSON.stringify(d))
    window.bento.show('calendar')
  })
  await p.keyboard.press('w')
  await p.waitForSelector('.cal-daycol[data-day="2026-12-07"]')
  ok(await p.locator('.cal-off').count() === 0, 'no working hours in the file: nothing is shaded')

  H('working hours in Preferences, by keyboard')
  await p.keyboard.press(`${MOD}+Comma`)
  await p.waitForSelector('.m-prefs')
  const control = await p.locator('[data-act="work-hours"]').count()
  ok(control === 1, 'Preferences has a working hours control')
  if (!control) throw new Error('no working hours control: the rows after this one cannot run')
  await p.locator('[data-act="work-hours"]').focus()
  await p.keyboard.press('Enter')
  await p.waitForSelector('.wh-grid')
  let wh = await p.evaluate(() => window.bento.doc.workHours)
  ok(wh && wh.tz === '' && JSON.stringify(wh.days.mon) === '[["09:00","17:00"]]' && !wh.days.sat, `Set working hours: Monday to Friday 09:00 to 17:00 in the reader's zone (${JSON.stringify(wh)})`)
  ok(await p.evaluate(() => document.activeElement?.dataset.act === 'work-hours'), 'focus stays on the button after the grid appears')
  const monEnd = p.locator('[data-field="wh-mon-0-end"]')
  await monEnd.focus()
  await p.keyboard.type('1600')
  await p.keyboard.press('Tab')
  wh = await p.evaluate(() => window.bento.doc.workHours)
  ok(JSON.stringify(wh.days.mon) === '[["09:00","16:00"]]', `typing 16:00 into Monday's end saves it (${JSON.stringify(wh.days.mon)})`)
  const friOn = p.locator('.wh-day[data-day="fri"] input[type="checkbox"]')
  await friOn.focus()
  await p.keyboard.press('Space')
  wh = await p.evaluate(() => window.bento.doc.workHours)
  ok(JSON.stringify(wh.days.fri) === '[]', 'Space on Friday\'s box turns Friday off')
  await p.keyboard.press('Space')
  wh = await p.evaluate(() => window.bento.doc.workHours)
  ok(JSON.stringify(wh.days.fri) === '[["09:00","17:00"]]', 'and on again')
  const wedAdd = p.locator('.wh-day[data-day="wed"] .wh-add')
  await wedAdd.focus()
  await p.keyboard.press('Enter')
  const wedRanges = () => p.locator('.wh-day[data-day="wed"] .wh-range').count()
  const added = [await p.evaluate(() => window.bento.doc.workHours.days.wed.length), await wedRanges()]
  await p.locator('.wh-day[data-day="wed"] .wh-add').focus()
  await p.keyboard.press(`${MOD}+KeyZ`)
  const undone = [await p.evaluate(() => window.bento.doc.workHours.days.wed.length), await wedRanges()]
  ok(JSON.stringify(added) === '[2,2]' && JSON.stringify(undone) === '[1,1]',
    `+ adds a range to Wednesday, and ${MOD}+Z takes it back in the file AND in the grid (added ${JSON.stringify(added)}, undone ${JSON.stringify(undone)})`)
  ok(await p.evaluate(() => document.activeElement?.dataset.focus === 'wed-add'), 'focus stays on the + it was on after the grid repaints')
  const saved = await p.evaluate(() => JSON.parse(window.bento.serialize()).workHours)
  ok(JSON.stringify(saved?.days?.mon) === '[["09:00","16:00"]]', 'it is in the file that is written (serialize)')
  await p.keyboard.press('Escape')
  await p.waitForSelector('.m-prefs', { state: 'detached' })

  H('the week view shades outside them (measured)')
  await p.waitForTimeout(50)
  const shade = (day) => p.evaluate((day) => {
    const col = document.querySelector(`.cal-daycol[data-day="${day}"]`)
    const c = col.getBoundingClientRect()
    return [...col.querySelectorAll('.cal-off')].map((o) => { const r = o.getBoundingClientRect(); return [Math.round(r.top - c.top), Math.round(r.height), Math.round(r.width - c.width)] })
  }, day)
  const mon = await shade('2026-12-07')
  ok(JSON.stringify(mon) === JSON.stringify([[0, 9 * HOUR, -1], [16 * HOUR, 8 * HOUR, -1]]) || JSON.stringify(mon) === JSON.stringify([[0, 9 * HOUR, 0], [16 * HOUR, 8 * HOUR, 0]]),
    `Monday: shaded from midnight to 09:00 and from 16:00, across the column (${JSON.stringify(mon)})`)
  const tue = await shade('2026-12-08')
  ok(tue.length === 2 && tue[1][0] === 17 * HOUR && tue[1][1] === 7 * HOUR, `Tuesday ends at 17:00 (${JSON.stringify(tue)})`)
  const sat = await shade('2026-12-12')
  ok(sat.length === 1 && sat[0][0] === 0 && sat[0][1] === 24 * HOUR, `Saturday is shaded all day (${JSON.stringify(sat)})`)
  const hit = await p.evaluate(() => {
    const col = document.querySelector('.cal-daycol[data-day="2026-12-07"]')
    const r = col.getBoundingClientRect()
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + 7.5 * 48)
    return at === col || at?.classList.contains('cal-daycol')
  })
  ok(hit, 'the shading takes no clicks: a drag to create still starts on the column')

  H('Find a time, by keyboard')
  const block = p.locator('.cal-block[data-ev="plan"]')
  await block.focus()
  await p.keyboard.press('Enter')
  await p.waitForSelector('.cal-editor')
  await p.keyboard.press('Alt+KeyF')
  await p.waitForSelector('.ft-slot')
  const first = await p.evaluate(() => ({
    focused: document.activeElement?.classList.contains('ft-slot') && document.activeElement === document.querySelector('.ft-slot'),
    start: +document.querySelector('.ft-slot').dataset.start,
    text: document.querySelector('.ft-slot').textContent,
  }))
  ok(first.focused, '⌥F opens the panel with the first slot focused')
  ok(new Date(first.start).toISOString() === '2026-12-07T10:00:00.000Z',
    `the first slot avoids your 09:00 and Bob's 10:00 (from his invitation, though you declined it): 11:00 Berlin (${new Date(first.start).toISOString()})`)
  ok(/11:00/.test(first.text) && /15:30 Kolkata/.test(first.text), `the slot is shown in your zone and Bob's (${first.text})`)
  const tl = await p.evaluate(() => [...document.querySelectorAll('.ft-person')].map((r) => r.textContent))
  ok(tl.length === 2 && /You/.test(tl[0]) && /bob@example\.com/.test(tl[1]) && /partial/.test(tl[1]) && /Kolkata/.test(tl[1]), `a timeline row for you and for Bob, marked partial, in Kolkata (${JSON.stringify(tl)})`)
  ok(await p.evaluate(() => !document.querySelector('.cal-editor b, .cal-editor img')), 'a name with markup makes no element')
  await p.keyboard.press('ArrowDown')
  const second = await p.evaluate(() => +document.activeElement?.dataset.start)
  ok(new Date(second).toISOString() === '2026-12-07T10:30:00.000Z', `↓ moves to the next slot, 11:30 Berlin (${new Date(second).toISOString()})`)
  await p.keyboard.press('ArrowUp')
  await p.keyboard.press('Enter')
  const fields = await p.evaluate(() => ['startDate', 'startTime', 'endTime'].map((f) => document.querySelector(`.cal-editor [data-field="${f}"]`).value))
  ok(JSON.stringify(fields) === '["2026-12-07","11:00","12:00"]', `Enter puts the event at the slot, keeping its length (${JSON.stringify(fields)})`)
  ok(await p.locator('.cal-editor').count() === 1 && await p.evaluate(() => document.activeElement?.getAttribute('aria-selected') === 'true'), 'Enter on a slot does not save the dialog; the slot is marked chosen')
  const fits = await p.evaluate(() => { const c = document.querySelector('.cal-editor'); return c.scrollWidth <= c.clientWidth + 1 })
  ok(fits, 'the panel fits the dialog\'s width')
  await p.click('.cal-editor [data-act="save"]')
  await p.waitForSelector('.cal-editor', { state: 'detached' })
  const plan = await p.evaluate(() => window.bento.doc.calendars[0].events.find((e) => e.id === 'plan'))
  ok(plan.start === '2026-12-07T11:00' && plan.dur === 'PT1H' && plan.tz === 'Europe/Berlin', `saved at 11:00 Berlin (${plan.start}, ${plan.dur})`)
  const geo = await p.evaluate(() => {
    const col = document.querySelector('.cal-daycol[data-day="2026-12-07"]').getBoundingClientRect()
    const b = document.querySelector('.cal-block[data-ev="plan"]').getBoundingClientRect()
    return [Math.round(b.top - col.top), Math.round(b.height)]
  })
  ok(geo[0] === 11 * HOUR && geo[1] >= HOUR - 4, `the grid draws it from 11:00 (${JSON.stringify(geo)})`)

  H('the search follows the start date')
  await p.locator('.cal-block[data-ev="plan"]').focus()
  await p.keyboard.press('Enter')
  await p.waitForSelector('.cal-editor')
  await p.keyboard.press('Alt+KeyF')
  await p.waitForSelector('.ft-slot')
  const sd = p.locator('.cal-editor [data-field="startDate"]')
  await sd.focus()
  await sd.fill('2026-12-14')
  await p.waitForTimeout(50)
  const moved = await p.evaluate(() => +document.querySelector('.ft-slot')?.dataset.start)
  ok(new Date(moved).toISOString() === '2026-12-14T08:00:00.000Z', `a new start date re-bases the free times on that day: Monday 14th, 09:00 Berlin (${new Date(moved).toISOString()})`)
  await p.keyboard.press('Escape')
  await p.waitForTimeout(50)
  if (await p.locator('.cal-editor').count()) await p.locator('.cal-editor [data-act="cancel"], .cal-editor .cal-cancel').first().click().catch(() => {})
  await p.waitForSelector('.cal-editor', { state: 'detached', timeout: 2000 }).catch(() => {})
  ok(await p.evaluate(() => window.bento.doc.calendars[0].events.find((e) => e.id === 'plan').start) === '2026-12-07T11:00', 'closing without saving leaves the event where it was')

  H('listed, quiet')
  await p.keyboard.press('?')
  await p.waitForSelector('.m-sheet-dialog')
  ok(await p.evaluate(() => [...document.querySelectorAll('.m-sheet-row')].some((r) => /Find a time/.test(r.textContent) && /⌥F/.test(r.textContent))), 'the shortcut sheet lists Find a time (⌥F)')
  await p.keyboard.press('Escape')
  ok(requests.length === 0, `no request was made (${requests.join(', ')})`)
  ok(errors.length === 0, `nothing thrown (${errors.join(' | ')})`)
} catch (e) {
  ok(false, `the rig stopped: ${e.message.split('\n')[0]}`)
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
