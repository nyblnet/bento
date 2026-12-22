// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail with a keyboard and a screen reader's view of it, in the built
// shell (Chromium).
//
//   npm run build:single --prefix mail && node scripts/test-mail-a11y-browser.mjs
//
//   1. roles and names, read from the accessibility tree (getByRole): the
//      folders are a navigation landmark with the open one current; the list
//      is a listbox named by its folder, one option per conversation with a
//      name made of its sender, subject, date and state, its place in ALL the
//      conversations (aria-posinset/setsize, the list is drawn in windows),
//      and one tab stop (roving tabindex); the reader is a region named by
//      the subject;
//   2. keyboard only, real key presses: Tab lands on the list once, the
//      arrows and j/k move focus and selection, Enter opens, e archives and
//      the one live region says so (exactly one live element carries it: the
//      toast is for the eye), Tab reaches the reader, Esc comes back to the
//      row; u and s are announced too; focus put on the list (a folder
//      clicked with the mouse, Enter in the search field) leaves nothing
//      selected, so the next j selects row 1, and a clicked folder does not
//      keep the focus (j / Enter go to the list);
//   3. Enter and Space on a focused bar button (File, Preferences) work that
//      button instead of opening a conversation;
//   4. prefers-reduced-motion: no element has a transition or an animation
//      left (computed durations), while without it the progress bar's
//      transition is really there (so the measurement can see one);
//   5. the calendar: month is a grid of rows and gridcells named
//      "Monday 21 December, today, 2 events"; arrows, Home/End and
//      PageUp/PageDown move the focused day (measured by the focused cell's
//      date), crossing into the next month moves the month, t comes back to
//      today, Enter lists a day's events or adds one to an empty day; the
//      week view's headings are the same grid, and up/down walk the events.
//
// No axe-core: it is not in the repository and the rig makes no network
// request to fetch it. The checks here are the ones axe cannot make anyway
// (focus order, what a key does, what is announced when).
//
// The clock is fixed and the zone is stated. Every request is aborted and
// recorded, and any is a failure.
import { summarize } from '../mail/src/mime.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)
const NOW = new Date('2026-12-21T09:00:00Z')     // a Monday, 10:00 in Berlin

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
const requests = [], errors = []
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Berlin', locale: 'en-GB' })
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  await context.routeWebSocket(/.*/, (ws) => { requests.push(ws.url()); ws.close() })
  const open = async () => {
    const p = await context.newPage()
    p.setDefaultTimeout(4000)
    p.on('pageerror', (e) => errors.push(e.message))
    await p.clock.setFixedTime(NOW)
    await p.goto(SHELL)
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))
    return p
  }
  const row = (p) => p.evaluate(() => {
    const a = document.activeElement
    return a?.classList.contains('mv-row') ? { pos: +a.getAttribute('aria-posinset'), selected: a.getAttribute('aria-selected'), name: a.getAttribute('aria-label') } : null
  })
  /** Every element that would read `text` aloud: in a live region, or one itself. */
  const liveSaying = (p, text) => p.evaluate((text) => [...document.querySelectorAll('[aria-live], [role="status"], [role="alert"], [role="log"]')]
    .filter((n) => n.getAttribute('aria-live') !== 'off' && n.textContent.includes(text)).length, text)
  const tabUntil = async (p, pred, max = 40) => {
    for (let i = 0; i < max; i++) {
      await p.keyboard.press('Tab')
      if (await p.evaluate(pred)) return i + 1
    }
    return 0
  }

  // ─────────────────────────────────────────────────────── 1. roles and names
  H('roles and names')
  const p = await open()
  try {
    const nav = p.getByRole('navigation', { name: 'Folders and labels' })
    ok(await nav.count() === 1, 'the folders are a navigation landmark, named')
    ok(await nav.locator('[aria-current="true"]').innerText().then((s) => /Inbox/.test(s)), 'and the open folder is marked current')
    const list = p.getByRole('listbox', { name: 'Inbox' })
    ok(await list.count() === 1, 'the conversations are a listbox named by the folder')
    const opts = list.getByRole('option')
    const n = await opts.count()
    ok(n >= 5 && n === await p.locator('.mv-row').count(), `one option per conversation (${n})`)
    const names = await opts.evaluateAll((os) => os.map((o) => o.getAttribute('aria-label') ?? ''))
    const lisbon = names.find((s) => /Lisbon in March/.test(s)) ?? ''
    ok(/Ana/.test(lisbon) && /3 messages/.test(lisbon) && /2026/.test(lisbon), `a row is named by its sender, subject, size and date (${JSON.stringify(lisbon)})`)
    ok(names.filter((s) => /^Unread, /.test(s)).length === await p.locator('.mv-row.mv-unread').count() && names.some((s) => /^Unread, /.test(s)),
      'unread rows say so first, and only they do')
    const pos = await opts.evaluateAll((os) => os.map((o) => [o.getAttribute('aria-posinset'), o.getAttribute('aria-setsize')]))
    ok(pos.every(([i, s], k) => +i === k + 1 && +s === pos.length), `every option has its place and the list's size (${JSON.stringify(pos.slice(0, 3))}…)`)
    ok(await p.locator('.mv-row[tabindex="0"]').count() === 1 && await p.locator('.mv-star[tabindex="0"], .mv-star:not([tabindex])').count() === 0,
      'exactly one row is a tab stop, and the stars are out of the Tab order (s stars)')

    // a long list is drawn in windows: setsize is all of it
    await p.evaluate((msgs) => {
      const d = JSON.parse(window.bento.serialize())
      for (const f of d.folders) f.messages = []
      d.folders.find((f) => f.role === 'inbox').messages.push(...msgs)
      window.bento.loadDoc(JSON.stringify(d))
    }, Array.from({ length: 450 }, (_, i) => {
      const raw = `From: Sender ${i} <s${i}@example.com>\r\nTo: me@example.com\r\nSubject: Note ${i}\r\nDate: ${new Date(Date.UTC(2026, 11, 1, 0, i)).toUTCString()}\r\nMessage-ID: <n${i}@example.com>\r\n\r\nBody ${i}\r\n`
      return { id: `m-${i}`, raw, sum: summarize(raw), flags: { seen: true }, labels: [], added: i }
    }))
    const drawn = await p.locator('.mv-row').count()
    const sizes = await p.locator('.mv-row').evaluateAll((os) => [...new Set(os.map((o) => o.getAttribute('aria-setsize')))])
    const last = await p.locator('.mv-row').last().getAttribute('aria-posinset')
    ok(drawn < 450 && sizes.length === 1 && sizes[0] === '450' && +last === drawn, `${drawn} rows drawn of 450, each says "of 450" (${JSON.stringify(sizes)}, last ${last})`)
  } catch (e) { ok(false, `roles and names: ${String(e.message).split('\n')[0]}`) }
  await p.close()

  // ───────────────────────────────────────────────────────── 2. keyboard only
  H('keyboard only')
  const k = await open()
  try {
    await k.evaluate(() => document.activeElement?.blur())
    const tabs = await tabUntil(k, () => document.activeElement?.classList.contains('mv-row'))
    const first = await row(k)
    ok(tabs > 0 && first?.pos === 1, `Tab reaches the list on its first row (${tabs} presses, ${JSON.stringify(first)})`)
    await k.keyboard.press('Tab')
    ok(!(await row(k)), 'one more Tab leaves the list: it is one tab stop, not one per row')
    await k.keyboard.press('Shift+Tab')
    ok((await row(k))?.pos === 1, 'Shift+Tab comes back to the same row')
    await k.keyboard.press('ArrowDown')
    const second = await row(k)
    ok(second?.pos === 2 && second.selected === 'true', `↓ moves focus and selection to the next row (${JSON.stringify(second)})`)
    await k.keyboard.press('j')
    ok((await row(k))?.pos === 3, 'j moves on')
    await k.keyboard.press('k')
    ok((await row(k))?.pos === 2, 'k moves back')
    ok(await k.locator('.mv-row[aria-selected="true"]').count() === 1 && await k.locator('.mv-row[tabindex="0"][aria-selected="true"]').count() === 1,
      'one row is selected, and it is the tab stop')
    const subject = await k.locator('.mv-row[aria-selected="true"] .mv-row-subject').innerText()
    await k.keyboard.press('Enter')
    const region = k.getByRole('region', { name: subject })
    ok(await region.count() === 1 && await region.isVisible(), `Enter opens it, in a region named by its subject (${JSON.stringify(subject)})`)
    ok(await k.locator('iframe.m-frame').count() === 0 || await k.locator('iframe.m-frame').first().getAttribute('title') !== null, 'a message frame, if any, has a title')
    const before = await k.locator('.mv-row').count()
    await k.keyboard.press('e')
    await k.waitForTimeout(100)
    ok(await k.locator('.mv-row').count() === before - 1, 'e archives it')
    const said = await k.evaluate(() => document.querySelector('.m-live')?.textContent ?? '')
    ok(/^Archived 1 conversation/.test(said), `the live region says so (${JSON.stringify(said)})`)
    ok(await liveSaying(k, 'Archived') === 1, 'and exactly one live element says it: the toast is not read twice')
    ok(await k.evaluate(() => document.querySelector('.m-live').getAttribute('aria-live')) === 'polite', 'politely')
    ok((await row(k)) !== null, 'focus is on a row again, not lost to the page')
    await k.keyboard.press('Enter')
    const reach = await tabUntil(k, () => !!document.activeElement?.closest('.mv-read') && document.activeElement.tagName !== 'IFRAME', 20)
    ok(reach > 0, `Tab reaches the reader (${reach} presses)`)
    const cursor = await k.locator('.mv-row[aria-selected="true"]').getAttribute('data-key')
    await k.keyboard.press('Escape')
    ok(await k.evaluate(() => document.querySelector('.mv').dataset.pane) === 'list' && await k.locator('.mv-row[aria-current="true"]').count() === 0, 'Esc closes the conversation')
    ok(await k.evaluate(() => document.activeElement?.getAttribute('data-key')) === cursor, 'and focus is back on its row')
    await k.keyboard.press('u')
    await k.waitForTimeout(100)
    ok(await liveSaying(k, 'Marked as unread') === 1, 'u is announced: "Marked as unread"')
    await k.keyboard.press('s')
    await k.waitForTimeout(100)
    ok(await liveSaying(k, 'Starred') === 1, 's is announced: "Starred"')
    await k.keyboard.press('s')
    await k.waitForTimeout(100)
    ok(await liveSaying(k, 'Star removed') === 1, 'and again: "Star removed"')
    await k.keyboard.press('Control+z')
    await k.waitForTimeout(100)
    ok(await liveSaying(k, 'Undone: Remove star') === 1, `⌘Z says what it took back (${JSON.stringify(await k.evaluate(() => document.querySelector('.m-live')?.textContent))})`)
    await k.keyboard.press('Control+Shift+z')
    await k.waitForTimeout(100)
    ok(await liveSaying(k, 'Redone: Remove star') === 1, 'and ⇧⌘Z what it put back')
  } catch (e) { ok(false, `keyboard: ${String(e.message).split('\n')[0]}`) }

  // at phone width the list and the reader take turns: focus follows
  H('keyboard only, at phone width')
  const ph = await open()
  try {
    await ph.setViewportSize({ width: 390, height: 800 })
    await ph.evaluate(() => document.activeElement?.blur())
    ok(await tabUntil(ph, () => document.activeElement?.classList.contains('mv-row')) > 0, 'Tab reaches the list')
    const subject = await ph.locator('.mv-row[tabindex="0"] .mv-row-subject').innerText()
    await ph.keyboard.press('Enter')
    ok(await ph.evaluate(() => document.querySelector('.mv').dataset.pane) === 'reader'
      && await ph.evaluate(() => document.activeElement?.classList.contains('mv-read')) && await ph.getByRole('region', { name: subject }).count() === 1,
      'Enter opens the conversation and focus goes into it, not to nothing')
    await ph.keyboard.press('Escape')
    ok(await ph.evaluate(() => document.activeElement?.classList.contains('mv-row')), 'Esc brings focus back to the row')
  } catch (e) { ok(false, `phone: ${String(e.message).split('\n')[0]}`) }
  await ph.close()

  // focus put on the list (a mouse-picked folder, Enter in the search field)
  // lands on the first row without selecting it: the next j selects row 1,
  // it does not skip to row 2; and j / Enter go to the list, not to the
  // sidebar button that was clicked
  H('focus into the list')
  const fl = await open()
  try {
    await fl.click('.mv-side-item[data-role="inbox"]')
    ok(!(await fl.evaluate(() => !!document.activeElement?.closest('.mv-side'))), 'a folder clicked with the mouse does not keep the focus')
    await fl.keyboard.press('j')
    const r1 = await row(fl)
    ok(r1?.pos === 1 && r1.selected === 'true', `click a folder, then j: the first conversation is selected (${JSON.stringify(r1)})`)
    const subject = await fl.locator('.mv-row[aria-selected="true"] .mv-row-subject').innerText()
    await fl.keyboard.press('Enter')
    ok(await fl.locator('.mv-row[aria-current="true"]').count() === 1 && await fl.getByRole('region', { name: subject }).count() === 1,
      'and Enter opens it: the folder is not re-picked')
    await fl.keyboard.press('Escape')

    // a folder picked with the KEYBOARD keeps the focus across the redraw
    await fl.locator('.mv-side-item[data-role="sent"]').focus()
    await fl.keyboard.press('Enter')
    ok(await fl.evaluate(() => document.activeElement?.dataset.role) === 'sent', 'a folder picked with the keyboard keeps the focus')
    await fl.click('.mv-side-item[data-role="inbox"]')

    await fl.evaluate(() => document.activeElement?.blur())
    await fl.keyboard.press('/')
    await fl.keyboard.type('week')
    await fl.keyboard.press('Enter')
    const n = await fl.locator('.mv-row').count()
    const firstKey = await fl.locator('.mv-row').first().getAttribute('data-key')
    ok(n >= 2 && (await row(fl))?.pos === 1 && await fl.locator('.mv-row[aria-selected="true"]').count() === 0,
      `search, Enter: focus on the first of ${n} results, nothing selected yet`)
    await fl.keyboard.press('j')
    const r2 = await row(fl)
    ok(r2?.pos === 1 && r2.selected === 'true' && await fl.evaluate(() => document.activeElement?.dataset.key) === firstKey,
      `search, Enter, then j: the first result is selected (${JSON.stringify(r2)})`)
    // Enter (and o) on the focused, unselected first row selects and opens it
    for (const key of ['Enter', 'o']) {
      await fl.click('.mv-side-item[data-role="inbox"]')
      await fl.keyboard.press('/')
      await fl.keyboard.type('week')
      await fl.keyboard.press('Enter')
      const subj = await fl.locator('.mv-row').first().locator('.mv-row-subject').innerText()
      const unselected = await fl.locator('.mv-row[aria-selected="true"]').count() === 0
      await fl.keyboard.press(key)
      ok(unselected && await fl.locator('.mv-row').first().getAttribute('aria-current') === 'true'
        && await fl.locator('.mv-row').first().getAttribute('aria-selected') === 'true' && await fl.getByRole('region', { name: subj }).count() === 1,
        `search, Enter, then ${key}: the first result is selected and opens (${JSON.stringify(subj)})`)
      await fl.keyboard.press('Escape')
    }
    await fl.keyboard.press('j')
    // with a cursor, focus moving into the list stays on it
    await fl.keyboard.press('/')
    await fl.keyboard.press('Enter')
    ok((await row(fl))?.pos === 2, `with a row selected, Enter in the field puts focus back on it, not on row 1 (${JSON.stringify(await row(fl))})`)
  } catch (e) { ok(false, `focus into the list: ${String(e.message).split('\n')[0]}`) }
  await fl.close()

  // ───────────────────────────────────────── 3. Enter on a focused bar button
  H('Enter on a bar button')
  try {
    await k.keyboard.press('j')                    // a cursor row Enter could wrongly open
    const prefs = k.getByRole('button', { name: /^Preferences/ })
    await prefs.focus()
    await k.keyboard.press('Enter')
    ok(await k.locator('.m-prefs').count() === 1, 'Enter on the focused Preferences button opens Preferences')
    ok(await k.locator('.mv-row[aria-current="true"]').count() === 0, 'and does not open the conversation under the cursor')
    await k.keyboard.press('Escape')
    await k.locator('.m-logo').focus()
    await k.keyboard.press(' ')
    ok(await k.locator('.mv-menu').count() === 1 && await k.locator('.mv-row[aria-current="true"]').count() === 0, 'Space on the focused wordmark opens the File menu')
    await k.keyboard.press('Escape')
  } catch (e) { ok(false, `bar buttons: ${String(e.message).split('\n')[0]}`) }
  await k.close()

  // ───────────────────────────────────────────────────────── 4. reduced motion
  H('reduced motion')
  try {
    const durations = (pg) => pg.evaluate(() => {
      const moving = []
      const secs = (v) => Math.max(...v.split(',').map((x) => parseFloat(x) * (/ms$/.test(x.trim()) ? 0.001 : 1)))
      for (const n of document.querySelectorAll('*')) {
        for (const pseudo of [null, '::before', '::after']) {
          const cs = getComputedStyle(n, pseudo)
          if (secs(cs.transitionDuration) > 0 || (cs.animationName !== 'none' && secs(cs.animationDuration) > 0)) moving.push(`${n.className || n.tagName}${pseudo ?? ''}`)
        }
      }
      return { moving, fill: getComputedStyle(document.querySelector('.mv-progress-fill')).transitionDuration }
    })
    const m = await open()
    const normal = await durations(m)
    ok(normal.fill !== '0s', `without the preference the progress bar's transition is there to see (${normal.fill})`)
    await m.emulateMedia({ reducedMotion: 'reduce' })
    const calm = await durations(m)
    ok(calm.fill === '0s' && calm.moving.length === 0, `with prefers-reduced-motion nothing in mail moves (${calm.fill}; ${JSON.stringify(calm.moving.slice(0, 4))})`)
    await m.evaluate(() => window.bento.show('calendar'))
    const cal = await durations(m)
    ok(cal.moving.length === 0, `nor in the calendar (${JSON.stringify(cal.moving.slice(0, 4))})`)
    await m.close()
  } catch (e) { ok(false, `reduced motion: ${String(e.message).split('\n')[0]}`) }

  // ─────────────────────────────────────────────────────────── 5. the calendar
  H('the calendar')
  const c = await open()
  try {
    // two events on Monday 21 December, nothing else that week but Tuesday's
    await c.evaluate(() => {
      const d = JSON.parse(window.bento.serialize())
      const ev = (id, title, start, dur) => ({ id, uid: `${id}@a11y`, tz: 'Europe/Berlin', allDay: false, seq: 0, title, start, dur })
      d.calendars = [{ ...d.calendars[0], name: 'Home', tz: 'Europe/Berlin', events: [
        ev('e-plan', 'Planning', '2026-12-21T09:30', 'PT45M'), ev('e-lunch', 'Lunch', '2026-12-21T12:30', 'PT1H'), ev('e-tue', 'Dentist', '2026-12-22T08:00', 'PT30M'),
      ] }]
      window.bento.loadDoc(JSON.stringify(d))
      window.bento.show('calendar')
    })
    await c.click('[data-mode="month"]')
    const focusedDay = () => c.evaluate(() => {
      const a = document.activeElement
      return a?.getAttribute('role') === 'gridcell' ? a.dataset.day : a?.classList.contains('cal-block') ? `event:${a.dataset.ev}` : `(${a?.tagName}.${a?.className})`
    })
    const grid = c.getByRole('grid', { name: 'December 2026' })
    ok(await grid.count() === 1, 'month is a grid named by the month')
    ok(await grid.getByRole('row').count() === 7 && await grid.getByRole('columnheader').count() === 7 && await grid.getByRole('gridcell').count() === 42,
      'of a header row and six rows of seven gridcells')
    const today = grid.getByRole('gridcell', { name: 'Monday 21 December, today, 2 events' })
    ok(await today.count() === 1 && await today.getAttribute('aria-current') === 'date', `today's cell is named with its events and marked current (${await grid.locator('[aria-current="date"]').getAttribute('aria-label').catch(() => '?')})`)
    ok(await grid.getByRole('gridcell', { name: 'Wednesday 23 December, no events' }).count() === 1, 'an empty day says so')
    ok(await c.locator('.cal-month [role="gridcell"][tabindex="0"]').count() === 1, 'one cell is a tab stop')
    await c.evaluate(() => document.activeElement?.blur())
    const tabs = await tabUntil(c, () => document.activeElement?.getAttribute('role') === 'gridcell')
    ok(tabs > 0 && await focusedDay() === '2026-12-21', `Tab reaches the grid on today (${tabs} presses, ${await focusedDay()})`)
    const steps = [['ArrowRight', '2026-12-22'], ['ArrowDown', '2026-12-29'], ['ArrowLeft', '2026-12-28'], ['ArrowUp', '2026-12-21'], ['End', '2026-12-27'], ['Home', '2026-12-21'], ['PageDown', '2027-01-21'], ['PageUp', '2026-12-21']]
    for (const [key, want] of steps) {
      await c.keyboard.press(key)
      const got = await focusedDay()
      ok(got === want, `${key} moves the focused day to ${want} (${got})`)
    }
    await c.keyboard.press('ArrowDown'); await c.keyboard.press('ArrowDown')
    ok(await focusedDay() === '2027-01-04' && await c.getByRole('grid', { name: 'January 2027' }).count() === 1, `stepping off the month moves the month (${await focusedDay()})`)
    await c.keyboard.press('t')
    ok(await focusedDay() === '2026-12-21' && await c.getByRole('grid', { name: 'December 2026' }).count() === 1, `t comes back to today, focused (${await focusedDay()})`)
    await c.keyboard.press('Enter')
    ok(await c.locator('.cal-daylist .cal-ev').count() >= 1, 'Enter on a day with events lists them')
    await c.keyboard.press('Escape')
    ok(await c.locator('.cal-daylist').count() === 0 && await focusedDay() === '2026-12-21', 'Esc closes the list, and focus is back on the day')
    await c.keyboard.press('ArrowRight'); await c.keyboard.press('ArrowRight')
    await c.keyboard.press('Enter')
    ok(await c.locator('.cal-editor').count() === 1, 'Enter on an empty day adds an event to it')
    await c.keyboard.press('Escape')
    ok(await c.locator('.cal-editor').count() === 0, 'Esc leaves it unadded')
    // a day clicked is where the cursor is: the next arrow steps from it
    await c.locator('.cal-mcell[data-day="2026-12-10"]').click({ position: { x: 60, y: 70 } })
    await c.keyboard.press('Escape')
    await c.keyboard.press('ArrowRight')
    ok(await focusedDay() === '2026-12-11', `→ after clicking a day steps from that day (${await focusedDay()})`)
    await c.keyboard.press('t'); await c.keyboard.press('ArrowRight'); await c.keyboard.press('ArrowRight')
    // the week
    await c.click('[data-mode="week"]')
    await c.locator('.cal-wk-head [role="gridcell"][tabindex="0"]').focus()
    const wgrid = c.locator('.cal-wk-head')
    ok(await c.getByRole('grid').count() === 1 && await wgrid.getAttribute('role') === 'grid' && await c.getByRole('grid').getByRole('gridcell').count() === 7,
      'the week\'s day headings are a grid of seven gridcells')
    ok(await focusedDay() === '2026-12-23', `the week keeps the cursor day (${await focusedDay()})`)
    await c.keyboard.press('ArrowLeft'); await c.keyboard.press('ArrowLeft')
    ok(await focusedDay() === '2026-12-21', `← moves a day (${await focusedDay()})`)
    await c.keyboard.press('ArrowDown')
    const ev = await focusedDay()
    ok(ev.startsWith('event:'), `↓ goes to the day's first event (${ev})`)
    await c.keyboard.press('ArrowUp')
    ok(await focusedDay() === '2026-12-21', '↑ from it comes back to the day')
    await c.keyboard.press('PageDown')
    ok(await focusedDay() === '2026-12-28', `PageDown moves a week (${await focusedDay()})`)
    await c.keyboard.press('ArrowLeft')
    ok(await focusedDay() === '2026-12-27' && /21/.test(await c.locator('.cal-period').innerText()), `← off the week moves the week (${await focusedDay()})`)
    await c.locator('.cal-block[data-ev="e-lunch"]').focus()
    await c.keyboard.press('ArrowRight')
    ok(await focusedDay() === '2026-12-22', `→ from a focused event steps from that event's day (${await focusedDay()})`)
    // Day and 3 days are the same grid with fewer columns: the cursor works there too
    await c.keyboard.press('d')
    const drawn = () => c.evaluate(() => [...document.querySelectorAll('.cal-wk-head [role="gridcell"]')].map((n) => n.dataset.day).join())
    ok(await drawn() === '2026-12-22', `d opens the day the cursor is on (${await drawn()})`)
    await c.locator('.cal-wk-head [role="gridcell"]').focus()
    await c.keyboard.press('ArrowLeft')
    ok(await focusedDay() === '2026-12-21' && await drawn() === '2026-12-21', `← in Day is the day before, focused (${await focusedDay()})`)
    await c.keyboard.press('ArrowDown')
    ok((await focusedDay()).startsWith('event:'), `↓ in Day goes to the day's first event (${await focusedDay()})`)
    await c.keyboard.press('ArrowUp')
    await c.keyboard.press('x')
    ok(await drawn() === '2026-12-21,2026-12-22,2026-12-23', `x draws three days from the cursor (${await drawn()})`)
    await c.keyboard.press('End')
    ok(await focusedDay() === '2026-12-23', `End is the last day drawn (${await focusedDay()})`)
    await c.keyboard.press('ArrowRight')
    ok(await focusedDay() === '2026-12-24', `→ off the end moves on (${await focusedDay()})`)
  } catch (e) { ok(false, `calendar: ${String(e.message).split('\n')[0]}`) }
  await c.close()

  ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
