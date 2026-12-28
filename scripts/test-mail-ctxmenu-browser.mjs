// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail's right-click menus and shortcut tips, driven by real input in
// the built shell (mail/src/ctxmenu.ts, mailctx.ts, calctx.ts, tips.ts).
//
//   npm run build:single --prefix mail && node scripts/test-mail-ctxmenu-browser.mjs
//
//   1. a right-click on a conversation that is NOT the one under the cursor
//      opens a menu that names it, lists Archive with its key, and Enter on
//      Archive archives THAT conversation: the cursor and the open one stay;
//   2. Esc closes a menu and focus goes back to the list; Shift+F10 opens the
//      menu on the cursor's conversation from the keyboard; type-ahead and
//      a submenu (Label ▸) by the arrows; a row that cannot run is greyed and
//      says why;
//   3. the reader's message menu and a label's menu in the sidebar;
//   4. a calendar event's Delete removes it and ⌘Z brings it back;
//   5. at 380 px the menu and its submenu stay on screen;
//   6. a toolbar button's tooltip, on hover and on keyboard focus, shows its
//      label and key; clicking Archive with the mouse shows "press e" once,
//      and the second click does not; with Show keyboard tips off in
//      Preferences no tip shows.
//
// Every request is aborted and recorded, and any is a failure.

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)
const row = async (p, m) => { try { await m() } catch (e) { ok(false, `${p}: ${String(e.message).split('\n')[0]}`) } }

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const requests = [], errors = []
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Berlin', locale: 'en-GB' })
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  await context.routeWebSocket(/.*/, (ws) => { requests.push(ws.url()); ws.close() })
  const fresh = async () => {
    const p = await context.newPage()
    p.setDefaultTimeout(4000)
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(SHELL)
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))
    await p.evaluate(() => { try { localStorage.clear() } catch {} })
    return p
  }
  const keyOf = (p, i) => p.locator('.mv-row').nth(i).getAttribute('data-key')
  const where = (p, key) => p.evaluate((key) => {
    // the folder role of every message of a conversation, by its row key (a message id)
    const ids = new Set()
    for (const f of window.bento.doc.folders) for (const m of f.messages) if (m.id === key) ids.add(f.role || f.id)
    return [...ids].join(',')
  }, key)

  H('a conversation\'s menu acts on that conversation')
  const p = await fresh()
  await row('right-click', async () => {
    // cursor on the first conversation and the second one open
    await p.keyboard.press('j')
    const first = await keyOf(p, 0)
    await p.locator('.mv-row').nth(1).click()
    const opened = await p.evaluate(() => document.querySelector('.mv-row.mv-open')?.dataset.key)
    await p.keyboard.press('Escape') // back to the list: the reader pane closes, the cursor is on row 2
    await p.keyboard.press('k')       // cursor back on the first row
    const cursor = await p.evaluate(() => document.querySelector('.mv-row.mv-cursor')?.dataset.key)
    ok(cursor === first, `the cursor is on the first conversation (${cursor})`)
    const n = await p.locator('.mv-row').count()
    const third = p.locator('.mv-row').nth(2)
    const thirdKey = await third.getAttribute('data-key')
    const thirdSubject = await third.locator('.mv-row-subject').textContent()
    await third.click({ button: 'right' })
    const menu = p.locator('.m-ctx-root')
    ok(await menu.count() === 1, 'a right-click on the third conversation opens a menu')
    ok((await menu.locator('.m-ctx-title').textContent()) === thirdSubject, `the menu names what it acts on (${thirdSubject})`)
    ok(await third.evaluate((n) => n.classList.contains('mv-ctx-target')), 'and the row is outlined while it is open')
    const labels = await menu.locator('.m-ctx-label').allTextContents()
    for (const want of ['Open', 'Reply', 'Reply all', 'Forward', 'Archive', 'Delete', 'Label', 'Move to', 'Export .eml']) {
      ok(labels.includes(want), `it lists ${want}`)
    }
    ok(labels.some((l) => /^Mark as (read|unread)$/.test(l)) && labels.some((l) => /star/i.test(l)), `and Mark read/unread and the star (${labels.join(' | ')})`)
    const archiveKey = await menu.locator('.m-ctx-item[data-cmd="mail.archive"] .m-ctx-key').textContent()
    ok(archiveKey === 'e', `Archive shows its key, e (${archiveKey})`)
    const box = await menu.boundingBox()
    ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 1280 && box.y + box.height <= 900, 'the menu is on screen')
    ok(await p.evaluate(() => document.activeElement?.classList.contains('m-ctx-item')), 'focus is in the menu')
    // to Archive with the arrows, then Enter
    for (let i = 0; i < 12; i++) {
      if (await p.evaluate(() => document.activeElement?.dataset.cmd) === 'mail.archive') break
      await p.keyboard.press('ArrowDown')
    }
    ok(await p.evaluate(() => document.activeElement?.dataset.cmd) === 'mail.archive', 'the arrows reach Archive')
    await p.keyboard.press('Enter')
    ok(await menu.count() === 0, 'Enter closes the menu')
    ok(await where(p, thirdKey) === 'archive', `Enter archived the third conversation (${await where(p, thirdKey)})`)
    ok(await where(p, first) === 'inbox', 'and not the one under the cursor')
    ok(await p.locator('.mv-row').count() === n - 1, 'one row fewer')
    const cursorAfter = await p.evaluate(() => document.querySelector('.mv-row.mv-cursor')?.dataset.key)
    ok(cursorAfter === first, `the cursor did not move (${cursorAfter})`)
    ok(opened && await where(p, opened) === 'inbox', 'the conversation that was open was not touched')
    ok(await p.evaluate(() => !!document.activeElement?.closest('.mv-rows')), 'focus is back on the list')
    await p.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    ok(await where(p, thirdKey) === 'inbox', 'one undo brings it back')
  })

  await row('esc and the keyboard', async () => {
    await p.locator('.mv-row').nth(1).click({ button: 'right' })
    ok(await p.locator('.m-ctx-root').count() === 1, 'a menu is open')
    await p.keyboard.press('Escape')
    ok(await p.locator('.m-ctx-root').count() === 0, 'Esc closes it')
    ok(await p.evaluate(() => !!document.activeElement?.closest('.mv-rows')), 'and focus returns to the list')
    ok(await p.evaluate(() => !document.querySelector('.mv-ctx-target')), 'and the outline goes')
    const before = await p.locator('.mv-row').count()
    await p.keyboard.press('e') // the menu is closed: keys are the app's again
    ok(await p.locator('.mv-row').count() === before - 1, 'e after Esc is the app\'s Archive again')
    await p.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')

    // the keyboard: Shift+F10 on the cursor's conversation
    await p.keyboard.press('j')
    const cur = await p.evaluate(() => document.querySelector('.mv-row.mv-cursor')?.dataset.key)
    const curSubject = await p.locator('.mv-row.mv-cursor .mv-row-subject').textContent()
    await p.keyboard.press('Shift+F10')
    ok(await p.locator('.m-ctx-root').count() === 1, 'Shift+F10 opens the menu')
    ok((await p.locator('.m-ctx-root .m-ctx-title').textContent()) === curSubject, 'on the conversation under the cursor')
    // type-ahead: "f" goes to Forward, and no single-key command runs
    await p.keyboard.press('f')
    ok(await p.evaluate(() => document.activeElement?.dataset.label) === 'Forward', `typing f jumps to Forward (${await p.evaluate(() => document.activeElement?.dataset.label)})`)
    ok(await p.locator('.mv-compose, .m-compose, .mv-composer').count() === 0, 'and does not start a forward')
    // Label ▸ by the arrows (after a pause: letters typed together are one word)
    await p.waitForTimeout(700)
    await p.keyboard.press('l')
    ok(await p.evaluate(() => document.activeElement?.dataset.label) === 'Label', 'typing l jumps to Label')
    await p.keyboard.press('ArrowRight')
    ok(await p.locator('.m-ctx-sub').count() === 1, '→ opens the Label submenu')
    ok(await p.evaluate(() => !!document.activeElement?.closest('.m-ctx-sub')), 'with focus in it')
    await p.keyboard.press('ArrowLeft')
    ok(await p.locator('.m-ctx-sub').count() === 0 && await p.evaluate(() => document.activeElement?.dataset.label) === 'Label', '← closes it and focus is back on Label')
    await p.keyboard.press('Escape')
    ok(await p.locator('.m-ctx-root').count() === 0, 'Esc closes the menu')
    ok(await where(p, cur) !== '', 'nothing was done')
    const sheet = await p.evaluate(() => window.bento.commands.get('mail.menu')?.shown)
    ok(sheet === '⇧F10', `the menu key is a command, so the ? sheet lists it (${sheet})`)
  })

  await row('a row that cannot run', async () => {
    // a conversation already in Archive: Archive is greyed and says why
    await p.locator('.mv-side-item[data-role="archive"]').click()
    if (await p.locator('.mv-row').count() === 0) {
      await p.locator('.mv-side-item[data-role="inbox"]').click()
      await p.locator('.mv-row').first().click({ button: 'right' })
      await p.locator('.m-ctx-item[data-cmd="mail.archive"]').click()
      await p.locator('.mv-side-item[data-role="archive"]').click()
    }
    await p.locator('.mv-row').first().click({ button: 'right' })
    const a = p.locator('.m-ctx-root .m-ctx-item[data-cmd="mail.archive"]')
    ok(await a.getAttribute('aria-disabled') === 'true' && /Archive/.test(await a.getAttribute('title') ?? ''), `Archive is greyed, and says why (${await a.getAttribute('title')})`)
    const opacity = await a.evaluate((n) => +getComputedStyle(n).opacity)
    ok(opacity < 0.7, `and drawn greyed (opacity ${opacity})`)
    await p.keyboard.press('Escape')
    await p.locator('.mv-side-item[data-role="inbox"]').click()
  })

  H('the reader and the sidebar')
  await row('reader', async () => {
    await p.locator('.mv-row').first().click()
    const card = p.locator('.mv-msg').last()
    await card.locator('.mv-msg-head').click({ button: 'right', position: { x: 120, y: 12 } })
    const labels = await p.locator('.m-ctx-root .m-ctx-label').allTextContents()
    ok(['Reply', 'Forward', 'View source', 'Export .eml', 'Copy address of sender'].every((l) => labels.includes(l)), `the open message's menu (${labels.join(' | ')})`)
    ok(/^Message from /.test(await p.locator('.m-ctx-root .m-ctx-title').textContent()), 'and names the message')
    await p.locator('.m-ctx-root .m-ctx-item', { hasText: 'View source' }).click()
    ok(await p.locator('.mv-source, .mv-dialog').count() >= 1, 'View source opens the source')
    await p.keyboard.press('Escape')
    await p.keyboard.press('Escape')
  })
  await row('sidebar', async () => {
    // a label to act on
    await p.evaluate(() => window.bento.store.commit((d) => { d.labels.push({ id: 'l-ctx', name: 'Ctx label', color: '#3E63DD' }); d.folders.find((f) => f.role === 'inbox').messages[0].labels.push('l-ctx') }, 'test'))
    const lab = p.locator('.mv-side-item[data-label="l-ctx"]')
    await lab.click({ button: 'right' })
    const labels = await p.locator('.m-ctx-root .m-ctx-label').allTextContents()
    ok(labels.includes('Mark all as read') && labels.includes('Rename…') && labels.includes('Delete label'), `a label's menu: ${labels.join(' | ')}`)
    await p.locator('.m-ctx-root .m-ctx-item', { hasText: 'Delete label' }).click()
    ok(await p.evaluate(() => !window.bento.doc.labels.some((l) => l.id === 'l-ctx')), 'Delete label deletes it')
    await p.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    ok(await p.evaluate(() => window.bento.doc.labels.some((l) => l.id === 'l-ctx')), 'and undo restores it')
    await p.locator('.mv-side-item[data-role="inbox"]').click({ button: 'right' })
    const folderRows = await p.locator('.m-ctx-root .m-ctx-label').allTextContents()
    ok(folderRows.includes('Mark all as read') && !folderRows.includes('Delete label'), `a folder's menu: ${folderRows.join(' | ')}`)
    const unread = () => p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'inbox').messages.filter((m) => !m.flags.seen && !m.flags.draft).length)
    const had = await unread()
    const item = p.locator('.m-ctx-root .m-ctx-item', { hasText: 'Mark all as read' })
    if (had) { await item.click(); ok(await unread() === 0, `Mark all as read marks the inbox read (${had} → 0)`) }
    else { ok(await item.getAttribute('aria-disabled') === 'true', 'Mark all as read is greyed with nothing unread'); await p.keyboard.press('Escape') }
  })

  H('a calendar event')
  await row('calendar', async () => {
    await p.keyboard.press('2')
    // an event of our own, today, so it is in view
    await p.evaluate(() => {
      const now = new Date()
      const ymd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
      window.bento.store.commit((d) => {
        if (!d.calendars.length) d.calendars.push({ id: 'c-x', name: 'Cal', color: '#3B82F6', tz: '', events: [] })
        d.calendars[0].events.push({ id: 'e-ctx', uid: 'ctx@test', title: 'Ctx event', start: `${ymd}T10:00`, tz: 'Europe/Berlin', dur: 'PT1H', allDay: false, seq: 0,
          organizer: { addr: 'chidi@example.org', name: 'Chidi' }, attendees: [{ addr: 'me@example.org', name: 'Me', status: 'accepted' }] })
      }, 'test')
    })
    await p.click('.cal-bar [data-mode="month"]')
    const ev = p.locator('.cal-ev[data-ev="e-ctx"]').first()
    await ev.click({ button: 'right' })
    const labels = await p.locator('.m-ctx-root .m-ctx-label').allTextContents()
    ok(['Edit', 'Duplicate', 'Delete', 'Export .ics'].every((l) => labels.includes(l)), `an event's menu (${labels.join(' | ')})`)
    ok(await p.locator('.m-ctx-root .m-ctx-title').textContent() === 'Ctx event', 'and it names the event')
    await p.locator('.m-ctx-root .m-ctx-item', { hasText: 'Duplicate' }).click()
    const count = () => p.evaluate(() => window.bento.doc.calendars.flatMap((c) => c.events).filter((e) => e.title === 'Ctx event').length)
    ok(await count() === 2, 'Duplicate makes a second one')
    const ids = await p.evaluate(() => window.bento.doc.calendars.flatMap((c) => c.events).filter((e) => e.title === 'Ctx event').map((e) => e.uid))
    ok(ids[0] !== ids[1], 'with its own UID')
    const twin = await p.evaluate(() => window.bento.doc.calendars.flatMap((c) => c.events).find((e) => e.title === 'Ctx event' && e.id !== 'e-ctx'))
    ok(twin && !twin.organizer && twin.attendees?.every((a) => a.status === 'needs-action'),
      `the copy is a new event of yours: no organiser, nobody has answered it (${JSON.stringify([twin?.organizer, twin?.attendees])})`)
    await p.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    await p.locator('.cal-ev[data-ev="e-ctx"]').first().click({ button: 'right' })
    await p.locator('.m-ctx-root .m-ctx-item', { hasText: 'Delete' }).click()
    const gone = await p.evaluate(() => !window.bento.doc.calendars.some((c) => c.events.some((e) => e.id === 'e-ctx')))
    ok(gone, 'Delete removes the event')
    ok(await p.locator('.cal-ev[data-ev="e-ctx"]').count() === 0, 'and it is gone from the month')
    await p.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    ok(await p.locator('.cal-ev[data-ev="e-ctx"]').count() >= 1, 'undo restores it')
    // the keyboard: Shift+F10 on a focused event
    await p.locator('.cal-ev[data-ev="e-ctx"]').first().focus()
    await p.keyboard.press('Shift+F10')
    ok(await p.locator('.m-ctx-root .m-ctx-title').textContent() === 'Ctx event', 'Shift+F10 on a focused event opens its menu')
    await p.keyboard.press('Escape')
    ok(await p.evaluate(() => document.activeElement?.dataset.ev) === 'e-ctx', 'Esc returns focus to the event')
    await p.keyboard.press('1')
  })
  await p.close()

  H('380 px wide')
  await row('phone', async () => {
    const q = await fresh()
    await q.setViewportSize({ width: 380, height: 700 })
    const r = q.locator('.mv-row').first()
    const b = await r.boundingBox()
    // near the right edge, where a menu would hang off
    await r.click({ button: 'right', position: { x: b.width - 12, y: 20 } })
    const box = await q.locator('.m-ctx-root').boundingBox()
    ok(box && box.x >= 0 && box.x + box.width <= 380 && box.y >= 0 && box.y + box.height <= 700,
      `the menu is on screen at 380 px (${JSON.stringify(box)})`)
    await q.locator('.m-ctx-root .m-ctx-item', { hasText: 'Move to' }).click()
    const sub = await q.locator('.m-ctx-sub').boundingBox()
    ok(sub && sub.x >= 0 && sub.x + sub.width <= 380 && sub.y >= 0 && sub.y + sub.height <= 700, `and so is its submenu (${JSON.stringify(sub)})`)
    ok(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll')
    await q.close()
  })

  H('a long press on a touch screen')
  await row('touch', async () => {
    const tctx = await browser.newContext({ viewport: { width: 380, height: 700 }, hasTouch: true, isMobile: true })
    await tctx.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
    const q = await tctx.newPage()
    q.setDefaultTimeout(4000)
    q.on('pageerror', (e) => errors.push(e.message))
    await q.goto(SHELL)
    await q.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))
    // synthetic touches: down, (optionally) a drift, hold, up
    const press = (drift, hold) => q.evaluate(async ([drift, hold]) => {
      const row = document.querySelectorAll('.mv-row')[1]
      const r = row.getBoundingClientRect()
      const x = r.left + 60, y = r.top + 20
      const touch = (yy) => new Touch({ identifier: 1, target: row, clientX: x, clientY: yy })
      row.dispatchEvent(new TouchEvent('touchstart', { touches: [touch(y)], changedTouches: [touch(y)], bubbles: true, cancelable: true }))
      if (drift) row.dispatchEvent(new TouchEvent('touchmove', { touches: [touch(y + drift)], changedTouches: [touch(y + drift)], bubbles: true, cancelable: true }))
      await new Promise((res) => setTimeout(res, hold))
      const open = !!document.querySelector('.m-ctx-root')
      row.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [touch(y + drift)], bubbles: true, cancelable: true }))
      return open
    }, [drift, hold])
    ok(await press(30, 700) === false, 'a finger that moves (a scroll) opens no menu')
    ok(await press(0, 200) === false, 'a short tap opens no menu')
    ok(await press(0, 700) === true, 'a press held in place opens the menu')
    const box = await q.locator('.m-ctx-root').boundingBox()
    ok(box && box.x >= 0 && box.x + box.width <= 380 && box.y >= 0 && box.y + box.height <= 700, 'on screen')
    const h = await q.locator('.m-ctx-root .m-ctx-item').first().evaluate((n) => n.getBoundingClientRect().height)
    ok(h >= 40, `with rows a finger can hit (${h} px)`)
    await tctx.close()
  })

  H('tips')
  await row('tooltips', async () => {
    const q = await fresh()
    await q.locator('.mv-row').first().click()
    const arch = q.locator('.mv-toolbar [data-cmd="mail.archive"]')
    await arch.hover()
    await q.waitForSelector('.m-tip:not([hidden])')
    ok((await q.locator('.m-tip .m-tip-label').textContent()) === 'Archive' && (await q.locator('.m-tip .m-tip-key').textContent()) === 'e',
      `hovering Archive shows its label and key (${await q.locator('.m-tip').textContent()})`)
    ok(await arch.getAttribute('title') === null, 'and the native tooltip is set aside while it shows')
    await q.mouse.move(5, 890)
    ok(await q.locator('.m-tip').isHidden() && await arch.getAttribute('title') === 'Archive (e)', 'leaving hides it and gives the title back')
    // keyboard focus
    await q.locator('.mv-toolbar [data-cmd="mail.star"]').focus()
    await q.keyboard.press('Tab')
    const shown = await q.evaluate(() => [document.activeElement?.dataset.cmd ?? '', document.querySelector('.m-tip')?.hidden, document.querySelector('.m-tip')?.textContent])
    ok(shown[1] === false && shown[2], `a toolbar button reached by Tab shows its tooltip (${JSON.stringify(shown)})`)
    // calendar bar
    await q.keyboard.press('Escape')
    await q.evaluate(() => window.bento.show('calendar'))
    await q.locator('.cal-bar [data-act="new"]').hover()
    await q.waitForSelector('.m-tip:not([hidden])')
    ok(/New event/.test(await q.locator('.m-tip').textContent()) && (await q.locator('.m-tip .m-tip-key').textContent()) === 'N', `the calendar's New event says N, as n is quick add (${await q.locator('.m-tip').textContent()})`)
    await q.mouse.move(5, 690)
    await q.waitForSelector('.m-tip', { state: 'hidden' })
    // Today's own title is the date: the tooltip names the action first
    await q.locator('.cal-bar [data-act="today"]').hover()
    await q.waitForSelector('.m-tip:not([hidden])')
    const today = await q.locator('.m-tip .m-tip-label').textContent()
    ok(/^Go to today\n/.test(today) && (await q.locator('.m-tip .m-tip-key').textContent()) === 't', `Today's tooltip says Go to today, then the date, with t (${JSON.stringify(today)})`)
    await q.mouse.move(5, 690)
    await q.close()
  })

  await row('keyboard tips', async () => {
    const q = await fresh()
    await q.locator('.mv-row').first().click()
    await q.locator('.mv-toolbar [data-cmd="mail.archive"]').click()
    await q.waitForTimeout(50)
    const hint = q.locator('.m-keyhint')
    ok(await hint.isVisible(), 'clicking Archive with the mouse shows a keyboard tip')
    const text = await hint.textContent()
    ok(/press/.test(text) && /Archive/.test(text) && (await hint.locator('kbd').textContent()) === 'e', `it names the key (${text})`)
    await q.evaluate(() => { document.querySelector('.m-keyhint').hidden = true })
    await q.locator('.mv-row').first().click()
    await q.locator('.mv-toolbar [data-cmd="mail.archive"]').click()
    await q.waitForTimeout(50)
    ok(await hint.isHidden(), 'the second click shows no tip: once per action a session')
    // pressing Enter on the button is the keyboard already: no tip
    await q.locator('.mv-row').first().click()
    await q.locator('.mv-toolbar [data-cmd="mail.star"]').focus()
    await q.keyboard.press('Enter')
    await q.waitForTimeout(50)
    ok(await hint.isHidden(), 'a button pressed with the keyboard teaches nothing')
    await q.close()

    // Preferences → Show keyboard tips, off
    const r = await fresh()
    await r.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
    const box = r.locator('.m-prefs input[data-pref="keytips"]')
    ok(await box.isChecked(), 'Preferences has Show keyboard tips, on by default')
    await box.uncheck()
    await r.keyboard.press('Escape')
    await r.locator('.mv-row').first().click()
    await r.locator('.mv-toolbar [data-cmd="mail.archive"]').click()
    await r.waitForTimeout(50)
    ok(await r.locator('.m-keyhint').isHidden(), 'with it off, clicking Archive shows no tip')
    await r.close()

    // the daily allowance
    const s = await fresh()
    await s.evaluate(() => localStorage.setItem('bento-mail-keytips-day', JSON.stringify({ day: new Date().toISOString().slice(0, 10), n: 5 })))
    await s.locator('.mv-row').first().click()
    await s.locator('.mv-toolbar [data-cmd="mail.archive"]').click()
    await s.waitForTimeout(50)
    ok(await s.locator('.m-keyhint').isHidden(), 'with today\'s tips used up, none shows')
    await s.close()
  })
} finally {
  await browser.close()
}
ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests)})`)
ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
