#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// @-mentions in the BUILT spaces shell, driven with trusted input.
//
//   npm run build:single --prefix spaces
//   PLAYWRIGHT_MODULE=…/playwright/index.mjs node scripts/test-spaces-mentions-browser.mjs
//
// What a node rig cannot see, because it is the editor and the clock:
//
//  · typing `@tom` ⏎ puts a chip reading "Tomorrow" in the line — measured as
//    GEOMETRY (a box with width, the label in its shadow root), never as a
//    style read back — while the MODEL holds only the text token
//    `@2026-12-22`: no chip markup, no label, no attribute reaches the file;
//  · the pick is one commit, so one ⌘Z takes it back;
//  · "meet me @ home" opens the picker and loses nothing: the words come back
//    into the line when it closes;
//  · clicking the date opens that day's journal entry, made on that click;
//  · a reminder rings while the file is open, on a MOCKED clock (page.clock):
//    an in-app notice, once, and no permission prompt on load or on ring;
//  · a letter typed against a chip never breaks the token, Home reaches the
//    front of a line a chip opens, and copy/cut/paste carry the mention;
//  · a password space leaves no reminder date in localStorage and none of its
//    words in a system notification.
//
// Never skips: a missing Chromium or shell is a failure, as in every spaces
// browser rig.
import assert from 'node:assert/strict'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
let failed = false
const step = (msg) => console.log(`  ok    ${msg}`)
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 })
  await context.route(/^https?:/, (route) => route.abort())
  await context.addInitScript(() => {
    // the permission prompt must come only from an explicit click
    window.__permAsked = 0
    if ('Notification' in window) {
      const orig = Notification.requestPermission?.bind(Notification)
      Notification.requestPermission = (...a) => { window.__permAsked++; return orig ? orig(...a) : Promise.resolve('denied') }
    }
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  // Monday 21 December 2026, 10:00 on the page's own clock
  await page.clock.install({ time: new Date(2026, 11, 21, 10, 0) })
  await page.goto(new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url).href)
  await page.waitForFunction(() => window.bento?.doc)
  assert.equal(await page.evaluate(() => document.visibilityState), 'visible', 'the page is visible, so timers and frames run')

  // a fresh page with one empty line
  await page.keyboard.press('ControlOrMeta+Alt+n')
  await page.waitForTimeout(200)
  await page.keyboard.type('Plans')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(150)
  const pageId = await page.evaluate(() => window.bento.doc.pages.find((p) => p.title === 'Plans')?.id)
  assert.ok(pageId, 'the page exists')
  const blockHtml = () => page.evaluate((id) => window.bento.doc.pages.find((p) => p.id === id).blocks.map((b) => b.html).join('|'), pageId)
  const host = page.locator('[data-edit]').first()
  await host.click()

  // ---- @tom ⏎ -----------------------------------------------------------------
  await page.keyboard.type('Ship it ')
  await page.keyboard.type('@')
  const opened = await page.waitForSelector('.sp-atpop', { timeout: 5000 }).then(() => true, () => false)
  assert.ok(opened, 'typing @ opens the mention picker')
  await page.keyboard.type('tom')
  await page.waitForFunction(() => document.querySelector('.sp-atpop .sp-result.sp-sel strong')?.textContent === 'Tomorrow')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.sp-atpop', { state: 'detached' })
  const chip = page.locator('.sp-at-date').first()
  await chip.waitFor()
  const g = await chip.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const line = el.closest('[data-edit]').getBoundingClientRect()
    return { w: r.width, h: r.height, inLine: r.top >= line.top - 2 && r.bottom <= line.bottom + 2, label: el.shadowRoot?.textContent, editable: el.isContentEditable }
  })
  assert.ok(g.w > 40 && g.h > 10 && g.inLine, `the chip is drawn in the line (${JSON.stringify(g)})`)
  assert.equal(g.label, 'Tomorrow', 'the chip reads Tomorrow')
  assert.equal(g.editable, false, 'the chip is one atom, not text to type into')
  step('@tom ⏎ draws a Tomorrow chip in the line')
  assert.equal(await blockHtml(), 'Ship it @2026-12-22&nbsp;', 'the model holds the token and nothing else')
  step('the model holds the text token @2026-12-22 — no chip markup, no label')

  // typing on after it, and the chip survives the blur canonicalisation
  await page.keyboard.type('then rest.')
  await page.mouse.click(1100, 700)
  await page.waitForTimeout(200)
  assert.equal(await blockHtml(), 'Ship it @2026-12-22&nbsp;then rest.', 'typing after the chip appends text')
  assert.equal(await page.locator('.sp-at-date').count(), 1, 'one chip after the line settles')

  // ---- one pick is one undo step -------------------------------------------------
  await host.click()
  await page.keyboard.press('End')
  await page.keyboard.type(' ')
  await page.keyboard.type('@')
  await page.waitForSelector('.sp-atpop')
  await page.keyboard.type('fri')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.sp-atpop', { state: 'detached' })
  await page.waitForTimeout(100)
  assert.match(await blockHtml(), /@2026-12-25/, 'Friday is the 25th')
  await page.keyboard.press('ControlOrMeta+z')
  await page.waitForTimeout(200)
  const undone = await blockHtml()
  assert.ok(!undone.includes('@2026-12-25') && undone.includes('@2026-12-22'), `one ⌘Z takes back the pick and only the pick (${undone})`)
  step('a pick is one commit: one ⌘Z removes it')

  // ---- nothing typed after an @ is swallowed --------------------------------------
  await page.locator('[data-edit]').first().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(100)
  await page.keyboard.type('meet me @')
  await page.waitForSelector('.sp-atpop')
  await page.keyboard.type(' home')
  await page.waitForSelector('.sp-atpop', { state: 'detached' })
  await page.mouse.click(1100, 700)
  await page.waitForTimeout(200)
  assert.match((await blockHtml()).replace(/&nbsp;|\u00a0/g, ' '), /meet me @ home/, 'the words typed into the picker come back into the line')
  step('"meet me @ home": the picker closes and the words stay in the line')

  // ---- the @ is found again, whatever replaced the line's nodes meanwhile ---------------
  // Opening the picker blurs the line; the editor's blur settles #tag chips
  // (unwrap + normalize) and a collaborator's edit repaints the page. Both
  // replace the text node the @ was typed into. Measured before the fix: the
  // pick was appended to a detached copy and the line kept a stray @
  // ("#urgent ship @@2026-12-22").
  const lineHtml = (n) => page.evaluate(([id, n]) => window.bento.doc.pages.find((p) => p.id === id).blocks[n]?.html ?? '', [pageId, n])
  const lastIdx = async () => (await page.evaluate((id) => window.bento.doc.pages.find((p) => p.id === id).blocks.length, pageId)) - 1
  await page.locator('[data-edit]').last().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(150)
  await page.keyboard.type('#urgent ship ')
  await page.keyboard.type('@')
  await page.waitForSelector('.sp-atpop')
  await page.keyboard.type('tom')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.sp-atpop', { state: 'detached' })
  await page.waitForTimeout(100)
  let n = await lastIdx()
  assert.equal((await lineHtml(n)).replace(/&nbsp;/g, ' '), '#urgent ship @2026-12-22 ', 'a pick in a line with a #tag replaces the @ — no stray @')
  await page.keyboard.type('then ')
  await page.keyboard.type('@')
  await page.waitForSelector('.sp-atpop')
  await page.keyboard.type('fri')
  // a remote edit repaints the page while the picker is open (redo with
  // nothing to redo is exactly a repaint)
  await page.evaluate(() => window.bento.redo())
  await page.waitForTimeout(100)
  await page.keyboard.press('Enter')
  await page.waitForSelector('.sp-atpop', { state: 'detached' })
  await page.waitForTimeout(100)
  assert.equal((await lineHtml(n)).replace(/&nbsp;/g, ' '), '#urgent ship @2026-12-22 then @2026-12-25 ', 'a pick after a repaint lands in the live line, where the @ was')
  step('the pick replaces its @ even after the blur settled #tags or a repaint replaced the line')

  // mid-line: the chip takes the @'s place and one space separates it from the next word
  await page.keyboard.press('Enter')
  await page.waitForTimeout(150)
  await page.keyboard.type('Call about it')
  for (let i = 0; i < 'about it'.length; i++) await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('@')
  await page.waitForSelector('.sp-atpop')
  await page.keyboard.type('tom')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.sp-atpop', { state: 'detached' })
  await page.waitForTimeout(100)
  n = await lastIdx()
  assert.equal((await lineHtml(n)).replace(/&nbsp;/g, ' '), 'Call @2026-12-22 about it', 'mid-line: one space after the chip, none lost, none doubled')

  // AltGr: on Windows it arrives as Ctrl+Alt, and it is how @ is typed on the
  // de/fr/es/it/pt layouts. The keydown the browser sends, then the character.
  await page.keyboard.press('End')
  await page.keyboard.type(' ')
  await page.evaluate(() => {
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '@', code: 'KeyQ', ctrlKey: true, altKey: true, bubbles: true, cancelable: true }))
    document.execCommand('insertText', false, '@')
  })
  const altgr = await page.waitForSelector('.sp-atpop', { timeout: 3000 }).then(() => true, () => false)
  assert.ok(altgr, 'an @ typed with AltGr (Ctrl+Alt on Windows) opens the picker')
  await page.keyboard.press('Escape')
  await page.waitForSelector('.sp-atpop', { state: 'detached' })
  step('mid-line picks keep one space; AltGr (Ctrl+Alt) @ opens the picker')

  // ---- a person -----------------------------------------------------------------
  await page.locator('[data-edit]').last().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' with ')
  await page.keyboard.type('@')
  await page.waitForSelector('.sp-atpop')
  await page.keyboard.type('ad')
  await page.waitForFunction(() => document.querySelector('.sp-atpop .sp-result.sp-sel strong')?.textContent === 'Ada')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.sp-atpop', { state: 'detached' })
  const person = page.locator('.sp-at-person').first()
  const pg = await person.evaluate((el) => ({ w: el.getBoundingClientRect().width, dot: el.shadowRoot?.querySelector('.d')?.getBoundingClientRect().width, name: el.shadowRoot?.querySelector('.l')?.textContent }))
  assert.ok(pg.w > 20 && pg.dot > 6 && pg.name === 'Ada', `a person chip: the initial dot and the name (${JSON.stringify(pg)})`)
  assert.match(await blockHtml(), /with @Ada/, 'stored as @Ada')
  step('@ad ⏎ mentions Ada (a comment author in the starter): dot and name, stored as @Ada')

  // ---- clicking a date opens its journal entry, made on that click ---------------------
  assert.equal(await page.evaluate(() => window.bento.doc.pages.some((p) => p.journal === '2026-12-22')), false, 'no entry for the 22nd before the click')
  await page.locator('.sp-at-date').first().click()
  await page.waitForFunction(() => window.bento.doc.pages.some((p) => p.journal === '2026-12-22'))
  await page.waitForTimeout(200)
  const title = await page.locator('[data-page-title]').textContent()
  assert.match(title, /December 22, 2026/, `the journal entry for the 22nd is open (${title})`)
  // and the entry shows the line that mentions its day
  // the three lines that @-mention the 22nd: "Ship it…", "#urgent ship…" and "Call … about it"
  assert.equal(await page.locator('.sp-upcoming-card .sp-result').count(), 3, 'the entry lists the lines that mention its day')
  step('clicking the date opens the 22nd\'s journal entry, made on that click, listing what mentions it')

  // ---- a reminder rings on the (mocked) clock ------------------------------------------
  await page.evaluate((id) => { location.hash = '#p/' + id }, pageId)
  await page.waitForTimeout(200)
  await page.locator('[data-edit]').last().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' call ')
  await page.keyboard.type('@')
  await page.waitForSelector('.sp-atpop')
  await page.keyboard.type('10:30am remind')
  await page.waitForFunction(() => /Remind me/.test(document.querySelector('.sp-atpop .sp-result.sp-sel strong')?.textContent ?? ''))
  await page.keyboard.press('Enter')
  await page.waitForSelector('.sp-atpop', { state: 'detached' })
  assert.match(await blockHtml(), /⏰@2026-12-21 10:30/, 'stored as ⏰@2026-12-21 10:30')
  assert.equal(await page.locator('.sp-remind').count(), 0, 'nothing rings before its time')
  await page.clock.runFor(60_000)
  assert.equal(await page.locator('.sp-remind').count(), 0, 'still nothing at 10:01')
  await page.clock.fastForward('30:00')
  await page.clock.runFor(20_000)
  await page.waitForSelector('.sp-remind')
  const toast = await page.locator('.sp-remind').evaluate((el) => ({ text: el.textContent, r: el.getBoundingClientRect(), role: el.getAttribute('role') }))
  assert.ok(toast.r.width > 200 && toast.r.bottom <= 900 && toast.r.top > 0, `the notice is on screen (${JSON.stringify(toast.r)})`)
  assert.match(toast.text, /Reminder/, 'it says Reminder')
  assert.match(toast.text, /call/, 'it says what the line is about')
  assert.equal(toast.role, 'alert', 'announced')
  step('at 10:30 on the mocked clock the reminder rings: an in-app notice, on screen')
  await page.locator('.sp-remind-x').click()
  await page.clock.runFor(60_000)
  assert.equal(await page.locator('.sp-remind').count(), 0, 'a reminder rings once')
  assert.equal(await page.evaluate(() => window.__permAsked), 0, 'no notification permission was asked for, on load or on ring')
  step('it rings once, and never prompts for notification permission by itself')

  // ---- Upcoming lists it, and says how reminders work -------------------------------------
  // today's journal entry shows it, and its strip opens the whole list
  await page.keyboard.press('ControlOrMeta+Shift+j')
  await page.waitForSelector('.sp-upcoming-card')
  assert.match(await page.locator('.sp-upcoming-card').textContent(), /call/, "today's entry lists the reminder")
  const cardRows = await page.locator('.sp-upcoming-card .sp-result strong').allTextContents()
  assert.equal(new Set(cardRows).size, cardRows.length, `today's entry lists each line once, not under both "mentioned on this day" and "Upcoming" (${JSON.stringify(cardRows)})`)
  await page.locator('.sp-jupcoming').click()
  await page.waitForSelector('.sp-upcoming')
  const up = await page.locator('.sp-upcoming').textContent()
  assert.match(up, /Reminders this week/, 'the ring is listed')
  assert.match(up, /while this file is open/, 'and the dialog says reminders ring only while the file is open')
  await page.keyboard.press('Escape')
  step("today's journal entry lists it; Upcoming lists it and says reminders ring only while the file is open")
  await page.evaluate((id) => { location.hash = '#p/' + id }, pageId)
  await page.waitForTimeout(200)

  // ---- reading view draws chips too, as links you can reach by keyboard -------------------
  await page.locator('.sp-readtoggle').click()
  await page.waitForTimeout(200)
  const reading = await page.evaluate(() => [...document.querySelectorAll('.sp-at')].map((c) => ({ tab: c.tabIndex, ce: c.isContentEditable, w: c.getBoundingClientRect().width })))
  assert.ok(reading.length >= 3 && reading.every((c) => c.tab === 0 && !c.ce && c.w > 10), `reading view: chips drawn, focusable (${JSON.stringify(reading)})`)
  // ⏎ on a focused chip OPENS it, and is never the editor's "split this
  // line": before, the document-level keymap found the chip's [data-edit]
  // line and split it at a caret that was not there — the line went empty.
  const linesBefore = await blockHtml()
  await page.locator('.sp-at-date').first().focus()
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => /December 22, 2026/.test(document.querySelector('[data-page-title]')?.textContent ?? ''))
  assert.equal(await blockHtml(), linesBefore, 'Enter on a chip in reading view leaves every line of the page as it was')
  step('reading view draws the chips, each reachable by Tab; Enter opens one and edits nothing')
  await page.evaluate((id) => { location.hash = '#p/' + id }, pageId)
  await page.waitForTimeout(200)
  await page.locator('.sp-readtoggle').click()

  // ---- a file left open over midnight relabels its chips --------------------------------
  await page.waitForTimeout(200)
  const label = () => page.locator('.sp-at-date').first().evaluate((el) => el.shadowRoot?.querySelector('.l')?.textContent)
  assert.equal(await label(), 'Tomorrow', 'on the 21st the 22nd reads Tomorrow')
  await page.clock.fastForward('14:00:00')
  await page.clock.runFor(20_000)
  assert.equal(await label(), 'Today', 'past midnight the same chip, never repainted, reads Today')
  step('a file left open past midnight relabels its date chips in place')

  assert.deepEqual(errors, [], 'no runtime errors')
  await context.close()

  // ==== a second space: editing around a chip, the clipboard, and a sealed space ====
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 })
  await ctx2.route(/^https?:/, (route) => route.abort())
  await ctx2.addInitScript(() => {
    // a reader who has already said yes to system notifications
    window.__sys = []
    try { localStorage.setItem('bento-author', 'Tom Reed') } catch { /* a document with no storage yet */ }
    window.Notification = class extends EventTarget {
      static permission = 'granted'
      static requestPermission() { return Promise.resolve('granted') }
      constructor(title, o) { super(); window.__sys.push(JSON.stringify([title, o])) }
      close() {}
    }
  })
  const p2 = await ctx2.newPage()
  p2.on('pageerror', (e) => errors.push(e.message))
  await p2.clock.install({ time: new Date(2026, 11, 21, 10, 0) })
  await p2.goto(new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url).href)
  await p2.waitForFunction(() => window.bento?.doc)
  await p2.keyboard.press('ControlOrMeta+Alt+n')
  await p2.waitForTimeout(200)
  await p2.keyboard.type('Edges')
  await p2.keyboard.press('Enter')
  await p2.waitForTimeout(150)
  await p2.locator('[data-edit]').first().click()
  const lines = () => p2.evaluate(() => window.bento.doc.pages.find((p) => p.title === 'Edges').blocks.map((b) => b.html.replace(/&nbsp;|\u00a0/g, ' ')))
  const pick = async (q) => {
    await p2.keyboard.type('@')
    await p2.waitForSelector('.sp-atpop')
    await p2.keyboard.type(q)
    await p2.waitForTimeout(80)
    await p2.keyboard.press('Enter')
    await p2.waitForSelector('.sp-atpop', { state: 'detached' })
    await p2.waitForTimeout(80)
  }
  // the space after the chip deleted, then a letter: the date must stay a date
  await pick('fri')
  await p2.keyboard.press('Backspace')
  await p2.keyboard.type('x go')
  assert.deepEqual(await lines(), ['@2026-12-25 x go'], 'a letter typed against a chip is kept apart from its token')
  await p2.keyboard.press('Home')
  await p2.keyboard.type('Go')
  assert.deepEqual(await lines(), ['Go @2026-12-25 x go'], 'Home reaches the front of a line that opens with a chip, and typing there keeps the token')
  await p2.mouse.click(1100, 700)
  await p2.waitForTimeout(200)
  assert.equal(await p2.locator('.sp-at-date').count(), 1, 'still a chip once the line settles')
  step('typing against a chip, before or after, never breaks the mention')

  // cut a line with a chip and paste it: the browser alone drops the chip
  await p2.locator('[data-edit]').first().click()
  await p2.keyboard.press('Home')
  await p2.keyboard.press('Shift+End')
  await p2.keyboard.press('ControlOrMeta+x')
  await p2.waitForTimeout(100)
  assert.deepEqual((await lines()).map((l) => l.replace('<br>', '').trim()), [''], 'cut empties the line')
  await p2.keyboard.press('ControlOrMeta+v')
  await p2.waitForTimeout(100)
  assert.deepEqual((await lines()).map((l) => l.trim()), ['Go @2026-12-25 x go'], 'cut and paste carry the mention')
  step('cut and paste carry the mention')

  // "@tom" with a Tom in the space is Tom first, tomorrow second
  await p2.keyboard.press('End')
  await p2.keyboard.type(' ')
  await p2.keyboard.type('@')
  await p2.waitForSelector('.sp-atpop')
  await p2.keyboard.type('tom')
  await p2.waitForTimeout(80)
  assert.deepEqual(await p2.locator('.sp-atpop .sp-result strong').allTextContents(), ['Tom Reed', 'Tomorrow'], 'a person whose name was typed leads the dates')
  await p2.keyboard.press('Escape')
  await p2.waitForSelector('.sp-atpop', { state: 'detached' })
  step('a name typed in full puts the person before a date it also begins')

  // a second reminder never replaces an unanswered notice, and a sealed space
  // leaves nothing readable behind
  await p2.keyboard.press('End')
  await p2.keyboard.press('Enter')
  await p2.waitForTimeout(100)
  await p2.keyboard.type('alpha ')
  await pick('10:05am remind')
  await p2.keyboard.type('and beta ')
  await pick('10:10am remind')
  await p2.clock.fastForward('06:00')
  await p2.clock.runFor(16_000)
  await p2.waitForSelector('.sp-remind')
  const stored = () => p2.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => k.startsWith('bento-spaces-reminded:'))))
  assert.match(await stored(), /2026-12-21 10:05/, 'control: an ordinary space remembers the reminder by its key')
  assert.match((await p2.evaluate(() => window.__sys)).join(), /alpha/, 'control: an ordinary space\'s system notification says what it is about')
  await p2.locator('.sp-savemenu').click()
  await p2.getByText('Encrypt with password…', { exact: true }).click()
  const pw = p2.locator('input[type=password]')
  await pw.nth(0).fill('correct horse battery staple')
  await pw.nth(1).fill('correct horse battery staple')
  await pw.nth(1).press('Enter')
  await p2.waitForFunction(() => document.querySelectorAll('input[type=password]').length === 0)
  await p2.evaluate(() => { window.__sys.length = 0 })
  await p2.clock.fastForward('05:00')
  await p2.clock.runFor(16_000)
  assert.match(await p2.locator('.sp-remind').textContent(), /2 reminders/, 'a second reminder is added to an unanswered notice, never put in its place')
  assert.doesNotMatch(await stored(), /2026|⏰/, 'once a password is set, no reminder date is left in localStorage')
  const sys = (await p2.evaluate(() => window.__sys)).join()
  assert.ok(/reminder/i.test(sys) && !/alpha|beta|2026/.test(sys), `a sealed space's system notification carries none of its words (${sys})`)
  await p2.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  assert.match(await stored(), /,"\d+"\]\]$/, 'leaving a sealed space records only when it was left')
  step('a sealed space: no reminder date in localStorage, no words in a system notification')
  // a language change builds the window again: the chips in it still answer
  await p2.locator('.sp-lang').click()
  await p2.getByText('Deutsch', { exact: true }).click()
  await p2.waitForTimeout(200)
  const was = await p2.evaluate(() => location.hash)
  await p2.locator('.sp-at-date').first().click()
  await p2.waitForTimeout(200)
  assert.notEqual(await p2.evaluate(() => location.hash), was, 'after a language change, clicking a date still opens its journal entry')
  step('after a language change, clicking a date still opens its journal entry')
  assert.deepEqual(errors, [], 'no runtime errors in the second space')

  console.log('\nspaces @-mentions: picker, chips, storage, undo, journal, reminders — all in the built shell')
} catch (e) {
  failed = true
  // a row the check can read (scripts/lib/red-on-base.mjs), then the detail
  console.log(`  FAIL  ${String(e?.message ?? e).split('\n')[0]}`)
  console.error(e)
} finally {
  await browser.close()
}
if (failed) process.exit(1)
