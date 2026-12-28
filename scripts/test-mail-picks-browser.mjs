#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail: picking several, the command palette, and Undo on the toast.
//
//   npm run build:single --prefix mail && node scripts/test-mail-picks-browser.mjs
//
// The rule first: AN ACTION NEVER TOUCHES A CONVERSATION THE PERSON CANNOT SEE
// AS CHOSEN. An open conversation is acted on alone; the picks end with the
// list they were made in; the bar says how many there are. Then each action on
// several as one change, ⌘K and what Ctrl+K must stay on a Mac, and an Undo that
// brings back what was changed and nothing else: after a sync, with a snoozed
// conversation, and with a reply the server holds for later (a local JMAP mock).
//
// Real keys and real clicks on the built standalone file.
import { startJmapMock } from './lib/jmap-mock.mjs'
import { buildMessage, summarize } from '../mail/src/mime.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
/** One group of rows: what stops it is one failure, and the next still runs. */
const H = async (s, fn) => { console.log(`\n=== ${s} ===`); try { await fn() } catch (e) { ok(false, `stopped: ${String(e.message).split('\n').slice(0, 3).join(' | ')}`) } }

const NOW = Date.now(), DAY = 86_400_000
const ME = 'you@example.com'
const raw = (id, subject, { from = 'ana@example.org', to = ME, at = NOW - DAY, irt } = {}) => buildMessage({
  from: { name: '', addr: from }, to: [{ name: '', addr: to }], subject, text: `${subject}.\n`, date: at, messageId: `${id}@x.example`, inReplyTo: irt && `${irt}@x.example`,
})
const stored = (id, subject, o = {}) => {
  const r = raw(id, subject, o)
  return { id, raw: r, sum: summarize(r), flags: { seen: !o.unread, ...(o.star ? { star: true } : {}) }, labels: o.labels ?? [], added: o.at ?? NOW - DAY, ...(o.more ?? {}) }
}
const five = (o = {}) => ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'].map((s, i) => stored(s.toLowerCase(), s, { at: NOW - (i + 1) * DAY, ...o }))
const LABELS = [{ id: 'l1', name: 'Travel', color: '#3366cc' }]

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
const errors = [], stray = []

/** A page on the built file, and what the rows below ask of it. */
async function open({ apple = false, allow = '', viewport = { width: 1280, height: 900 }, ...more } = {}) {
  const context = await browser.newContext({ viewport, timezoneId: 'UTC', ...more })
  await context.route(/^https?:/, (r) => (allow && r.request().url().startsWith(allow) ? r.continue() : (stray.push(r.request().url()), r.abort())))
  await context.addInitScript((apple) => {
    try { localStorage.setItem('bento-mail-from', 'Me <you@example.com>') } catch { /* */ }
    Object.defineProperty(navigator, 'platform', { get: () => (apple ? 'MacIntel' : 'Linux x86_64') })
    // whether the app took a Ctrl+K for itself, read after every listener
    addEventListener('keydown', (e) => { if (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey)) setTimeout(() => { window.TOOK_K = e.defaultPrevented }, 0) }, true)
  }, apple)
  const p = await context.newPage()
  p.setDefaultTimeout(5000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  const load = async (box) => {
    await p.evaluate(({ box, labels }) => {
      const d = JSON.parse(window.bento.serialize())
      for (const f of d.folders) f.messages = []
      for (const [role, list] of Object.entries(box)) {
        if (!d.folders.some((f) => f.role === role)) d.folders.push({ id: `f-${role}`, name: role, role, messages: [] })
        d.folders.find((f) => f.role === role).messages.push(...list)
      }
      window.bento.loadDoc(JSON.stringify({ ...d, labels }))
    }, { box, labels: LABELS })
    await folder('inbox')
    await p.evaluate(() => document.activeElement?.blur())
  }
  const folder = (role) => p.locator(`.mv-side-item[data-role="${role}"]`).click()
  const subjects = () => p.locator('.mv-rows .mv-row .mv-row-subject').allTextContents()
  const picks = () => p.locator('.mv-row.mv-picked .mv-row-subject').allTextContents()
  const bar = () => p.evaluate(() => { const b = document.querySelector('.mv-bulk'); return b && b.getClientRects().length ? b.querySelector('.mv-bulk-count').textContent : '' })
  const box = async (role) => p.evaluate((r) => window.bento.doc.folders.filter((f) => f.role === r).flatMap((f) => f.messages.map((m) => m.sum.subject)).sort().join(), role)
  const keys = async (...ks) => { for (const k of ks) await p.keyboard.press(k) }
  /** the whole mail, for "exactly as it was" (when it was last changed aside) */
  const all = () => p.evaluate(() => { const { modified, ...d } = window.bento.doc; return JSON.stringify(d) })
  const undoes = () => p.locator('.m-toast-undo')
  return { p, context, load, folder, subjects, picks, bar, box, keys, all, undoes }
}

try {
  const a = await open()
  const { p, load, folder, subjects, picks, bar, box, keys, all, undoes } = a
  const row = (s) => p.locator('.mv-row', { hasText: s })

  await H('an open conversation is acted on alone', async () => {
    await load({ inbox: five() })
    await keys('j', 'x')
    ok((await picks()).join() === 'Alpha' && await bar() === '1 selected', `Alpha is picked and the bar counts it (${await picks()}; ${await bar()})`)
    await keys('j', 'j', 'Enter')
    ok(await p.locator('.mv-subject').textContent() === 'Charlie', 'Charlie is open')
    await keys('e')
    ok(await box('archive') === 'Charlie' && (await box('inbox')).includes('Alpha'), `e archives the open Charlie, not the picked Alpha (archive: ${await box('archive')})`)
    ok(await bar() === '1 selected' && (await picks()).join() === 'Alpha', `Alpha is still picked, and the bar says so (${await bar()})`)
    await keys('#')
    ok(await box('trash') === 'Delta', `# deletes the one that opened next, alone (trash: ${await box('trash')})`)
    await keys('Escape', 'Escape')
    ok(await bar() === '', 'Esc closes the conversation, a second Esc clears the picks')
  })

  await H('picking puts the open conversation away: then the picks are what is acted on', async () => {
    await load({ inbox: five() })
    await row('Echo').click()
    await row('Alpha').click({ modifiers: ['ControlOrMeta'] })
    await row('Bravo').click({ modifiers: ['ControlOrMeta'] })
    ok(!(await p.locator('.mv-toolbar').isVisible()) && await bar() === '2 selected', `Echo is no longer open, two are picked (${await bar()})`)
    await keys('e')
    ok(await box('archive') === 'Alpha,Bravo', `e archives those two (${await box('archive')})`)
  })

  await H('the picks end with the folder, the label, the search, and Files', async () => {
    for (const [name, go] of [
      ['another folder', () => folder('sent')],
      ['a label', () => p.locator('.mv-side-item[data-label="l1"]').click()],
      ['a search', async () => { await keys('/'); await p.keyboard.type('alpha'); await p.waitForFunction(() => document.querySelectorAll('.mv-row').length === 1) }],
    ]) {
      // in both lists, so that being in the next one cannot keep it picked
      await load({ inbox: [stored('alpha', 'Alpha', { labels: ['l1'] }), stored('two', 'Bravo', { labels: ['l1'], at: NOW - 2 * DAY }), stored('alpha2', 'Re: Alpha', { irt: 'alpha' })],
        sent: [stored('re', 'Re: Alpha', { from: ME, irt: 'alpha' })] })
      await keys('j', 'x')
      ok(await bar() === '1 selected', `control: one is picked before going to ${name}`)
      await go()
      ok((await subjects()).length > 0 && (await picks()).length === 0 && await bar() === '', `${name} ends the picks, though Alpha is there too (${await subjects()}; picked: ${await picks()})`)
    }
    await p.fill('.mv-search-input', '')
    await folder('inbox')
    await p.evaluate(() => document.activeElement?.blur())
    ok((await picks()).length === 0, 'back in the inbox nothing is picked')
    await keys('j', 'x')
    const n = await bar()
    await keys('F')
    await keys('Escape')
    ok(n === '1 selected' && (await picks()).length === 0, 'Files ends them too')
  })

  await H('the bar says how many, all of them, also past the rows drawn', async () => {
    await load({ inbox: Array.from({ length: 260 }, (_, i) => stored(`n${i}`, `Note ${i}`, { at: NOW - (i + 1) * 60_000 })) })
    await keys('*')
    const drawn = await p.locator('.mv-row').count()
    ok(await bar() === '260 selected' && drawn < 260, `* picks the whole list and says so: ${await bar()}, ${drawn} rows drawn`)
    await p.locator('.mv-row').first().click({ modifiers: ['ControlOrMeta'] })
    ok(await bar() === '259 selected', `one taken out again: ${await bar()}`)
    await keys('e')
    ok(await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'inbox').messages.length) === 1, 'and e archives as many as it said')
    ok(/^Archived 259 conversations\./.test(await p.locator('.m-toast').textContent()), `the toast says how many (${await p.locator('.m-toast').textContent()})`)
  })

  await H('a conversation that arrives, or leaves, is not picked behind one\'s back', async () => {
    await load({ inbox: five() })
    await keys('*')
    await p.evaluate((m) => window.bento.store.project((d) => { d.folders.find((f) => f.role === 'inbox').messages.push(m) }), stored('new', 'Newcomer', { at: NOW }))
    ok(await bar() === '5 selected' && !(await picks()).includes('Newcomer') && (await subjects())[0] === 'Newcomer', `new mail is in the list and not picked (${await bar()})`)
    await p.evaluate(() => window.bento.store.project((d) => { const f = d.folders.find((x) => x.role === 'inbox'); f.messages = f.messages.filter((m) => m.id !== 'bravo') }))
    ok(await bar() === '4 selected', `one that is gone is not counted (${await bar()})`)
  })

  await H('ranges, and a plain click', async () => {
    await load({ inbox: five() })
    await row('Bravo').hover()
    ok(await row('Bravo').locator('.mv-tick, .mv-pick').evaluate((n) => getComputedStyle(n).opacity) === '1', 'the box shows when the pointer is on the row')
    await row('Bravo').locator('.mv-tick, .mv-pick').click()
    await row('Delta').click({ modifiers: ['Shift'] })
    ok((await picks()).join() === 'Bravo,Charlie,Delta', `the box, then Shift-click: the range (${await picks()})`)
    ok(await p.evaluate(() => String(getSelection())) === '', 'and no text is selected by it')
    const at = () => p.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(); const row = r('.mv-row'), svg = r('.mv-tick svg'), main = r('.mv-row-main'); return { inside: svg.left >= row.left && main.left - svg.right >= 4, gap: main.left - svg.right, top: row.top } })
    const on = await at()
    ok(on.inside, `the box is inside the row, clear of the words (${on.gap} px)`)
    await keys('Escape')
    ok((await at()).top === on.top, 'the list does not move as the bar comes and goes')
    await row('Bravo').locator('.mv-tick, .mv-pick').click()
    await row('Delta').click({ modifiers: ['Shift'] })
    ok(await p.locator('.mv-rows').getAttribute('aria-multiselectable') === 'true' && await p.locator('.mv-row[aria-selected="true"]').count() === 3, 'a screen reader is told which are selected')
    await row('Echo').click()
    ok(await p.locator('.mv-subject').textContent() === 'Echo' && await bar() === '3 selected', 'a plain click still opens the one clicked')
  })

  await H('every action on several is one change, and one undo takes it back exactly', async () => {
    const menu = async (item) => { await p.locator('.mv-bulk button[aria-label="More"]').click(); await p.locator('.mv-menu-item', { hasText: item }).click() }
    for (const [name, act, check] of [
      ['e', () => keys('e'), async () => await box('archive') === 'Alpha,Charlie'],
      ['#', () => keys('#'), async () => await box('trash') === 'Alpha,Charlie'],
      ['!', () => keys('!'), async () => await box('spam') === 'Alpha,Charlie'],
      ['s', () => keys('s'), async () => (await subjectsWith((m) => m.flags.star)) === 'Alpha,Charlie'],
      ['I', () => keys('I'), async () => (await subjectsWith((m) => m.flags.seen)) === 'Alpha,Charlie'],
      ['l', () => keys('l'), async () => (await subjectsWith((m) => !!m.later)) === 'Alpha,Charlie'],
      ['Snooze in the bar\'s menu', async () => { await menu('Snooze'); await p.keyboard.type('tomorrow 9am'); await keys('Enter') }, async () => (await subjectsWith((m) => !!m.snooze)) === 'Alpha,Charlie'],
      ['Label in the bar', async () => { await p.locator('.mv-bulk button[aria-label="Label…"]').click(); await p.locator('.mv-menu-item', { hasText: 'Travel' }).click() }, async () => (await subjectsWith((m) => m.labels.includes('l1'))) === 'Alpha,Charlie'],
      ['Move to in the bar', async () => { await p.locator('.mv-bulk button[aria-label="Move to…"]').click(); await p.locator('.mv-menu-item', { hasText: 'Archive' }).click() }, async () => await box('archive') === 'Alpha,Charlie'],
    ]) {
      await load({ inbox: five({ unread: true }) })
      const before = await all()
      const step = await p.evaluate(() => window.bento.store.rev)
      await keys('j', 'x', 'j', 'j', 'x')
      await act()
      ok(await check() && await p.evaluate(() => window.bento.store.rev) === step + 1, `${name}: both, and only them, in one change`)
      await p.evaluate(() => document.activeElement?.blur())
      await keys('ControlOrMeta+z')
      ok(await all() === before, `${name}: one undo, and the mailbox is as it was`)
    }
  })
  async function subjectsWith(fn) {
    const ms = await p.evaluate(() => window.bento.doc.folders.flatMap((f) => f.messages.map(({ raw, ...m }) => m)))
    return ms.filter(fn).map((m) => m.sum.subject).sort().join()
  }

  await H('what can be done to one only says so, and does nothing to the row under the cursor', async () => {
    await load({ inbox: five() })
    await keys('j', 'x', 'j', 'x', 'j')
    const before = await all()
    for (const k of ['r', 'f', 'm', 'w']) {
      await p.evaluate(() => { document.querySelector('.m-toast').hidden = true })
      await keys(k)
      ok(/one conversation at a time/.test(await p.locator('.m-toast').textContent()) && await p.locator('.m-toast').isVisible() && await p.locator('.mv-overlay').count() === 0, `${k} with two picked says that it works on one`)
    }
    ok(await all() === before && await bar() === '2 selected', 'nothing was changed, and the picks stand')
  })

  await H('the tip about a key does not lie under the message with Undo', async () => {
    await load({ inbox: five() })
    await keys('j', 'x')
    await p.evaluate(() => localStorage.removeItem('bento-mail-keytips-day'))
    await p.locator('.mv-bulk button[aria-label^="Delete"]').click()
    const tip = p.locator('.m-keyhint')
    await tip.waitFor()
    const [a1, b1] = [await tip.boundingBox(), await p.locator('.m-toast').boundingBox()]
    ok(await undoes().isVisible() && a1.y + a1.height <= b1.y, `with a mouse both show, one above the other (${Math.round(b1.y - a1.y - a1.height)} px between)`)
  })

  await H('Merge still shows the conversations to merge with', async () => {
    await load({ inbox: five() })
    await keys('j', 'Shift+M')
    const r = p.locator('.mv-pick .mv-pick-row')
    ok(await r.count() === 4 && await r.first().evaluate((n) => { for (; n; n = n.parentElement) if (getComputedStyle(n).opacity === '0') return false; return true }), 'and they can be seen')
    await keys('Escape')
  })

  await H('Trash and other mail picked together: nothing is deleted for good unasked', async () => {
    await load({ trash: [stored('t', 'Zulu one')], archive: [stored('b', 'Zulu two')] })
    await keys('/')
    await p.keyboard.type('zulu in:anywhere')
    await p.waitForFunction(() => document.querySelectorAll('.mv-row').length === 2)
    await keys('Enter', '*', '#')
    ok(await box('trash') === 'Zulu one,Zulu two' && await p.locator('.mv-dialog').count() === 0, `the other one goes to Trash, the one there stays (${await box('trash')})`)
    await folder('trash')
    await p.evaluate(() => document.activeElement?.blur())
    await keys('*', '#')
    ok(/2 messages will be removed/.test(await p.locator('.mv-dialog').textContent()), 'in Trash it asks first, and says how many')
    await keys('Escape')
  })

  await H('the Undo on the toast takes back its own change only', async () => {
    await load({ inbox: five() })
    const before = await all()
    await keys('j', 'x', 'j', 'x', 'e')
    ok(await undoes().isVisible(), 'the toast has an Undo button')
    await undoes().click()
    ok(await all() === before && await p.locator('.m-toast').isHidden(), 'pressed, both are back exactly as they were')
    await keys('j', 'e')
    await keys('j', 's')
    ok(await undoes().isHidden(), 'after another change it is no longer offered')
    ok(await p.locator('.m-live').textContent() === 'Starred', 'and the star was said')
  })

  await H('undo with a snoozed conversation', async () => {
    const soon = { wall: '2099-01-01T09:00', tz: 'UTC', set: NOW }
    await load({ archive: [stored('z', 'Zulu', { more: { snooze: soon, later: { set: NOW } } })], inbox: five() })
    await p.locator('.mv-side-item[data-virtual="snoozed"]').click()
    await p.evaluate(() => document.activeElement?.blur())
    const before = await all()
    await keys('j', 'x', '#')
    ok(await p.evaluate(() => !window.bento.doc.folders.find((f) => f.role === 'trash').messages[0].snooze), 'control: deleting it ends the snooze')
    await undoes().click()
    ok(await all() === before, 'Undo brings back the conversation, its snooze and its Reply later')
    // another snooze ends between the change and its Undo
    await load({ inbox: [stored('due', 'Due', { more: { snooze: { wall: new Date(NOW + DAY).toISOString().slice(0, 16), tz: 'UTC', set: NOW } } }), ...five()] })
    await keys('j', 'x', 'e')
    await p.clock.install({ time: NOW + 2 * DAY })
    await p.evaluate(() => dispatchEvent(new Event('visibilitychange')))
    await p.waitForFunction(() => window.bento.doc.folders.some((f) => f.messages.some((m) => m.id === 'due' && m.back)))
    await keys('z')
    const due = await p.evaluate(() => window.bento.doc.folders.flatMap((f) => f.messages).find((m) => m.id === 'due'))
    ok(!(await box('archive')) && !!due.back && !due.snooze, `a snooze that ended meanwhile stays ended, and the archive is taken back (${await box('archive')}; ${JSON.stringify(due.back)})`)
  })
  await H('what the first review found', async () => {
    const pal = async (text) => { await keys('Control+k'); await p.keyboard.type(text); await keys('Enter') }
    await load({ inbox: five() })
    await folder('inbox')
    let before = await all()
    ok(await p.evaluate(() => !!document.activeElement?.closest('.mv-row')) && await p.locator('.mv-cursor').count() === 0, 'control: focus is on a row that is not chosen')
    await pal('delete')
    ok(await all() === before, 'Delete from ⌘K with nothing chosen deletes nothing')
    await keys('Control+k', 'Escape', 'e')
    ok(await all() === before, 'nor has ⌘K and Esc chosen the row for the next key')

    await keys('/')
    await p.keyboard.type('example')
    await p.waitForFunction(() => document.querySelector('.mv-list-title').textContent === 'Search results')
    await row('Bravo').click({ modifiers: ['Shift'] })
    await row('Delta').click({ modifiers: ['Shift'] })
    await keys('e')
    ok(await box('archive') === 'Bravo,Charlie,Delta' && await p.locator('.mv-search-input').inputValue() === 'example', `picked from the search box, e archives them and is no letter in the search (${await box('archive')})`)

    await load({ spam: five() })
    await p.evaluate(() => window.bento.store.commit((d) => { d.blocks = [{ address: 'ana@example.org', at: 1 }] }, 'rig'))
    await folder('spam')
    await p.evaluate(() => document.activeElement?.blur())
    await keys('*')
    await p.locator('.mv-bulk button[aria-label="More"]').click()
    await p.locator('.mv-menu-item', { hasText: 'Not spam' }).click()
    ok(/unblocked ana@example\.org/.test(await p.locator('.m-toast').textContent()), `Not spam on several says whom it unblocked (${await p.locator('.m-toast').textContent()})`)

    await load({ inbox: five() })
    await keys('j', 'x', 'j', 'x', 'B')
    ok(/one conversation at a time/.test(await p.locator('.m-toast').textContent()), 'B with two picked says that it works on one')
    await keys('Escape', 'j', 'e')
    await undoes().focus()
    await keys('Enter')
    ok(await p.evaluate(() => !!document.activeElement?.closest('.mv-row')), 'Undo pressed by keyboard leaves focus in the list')

    await load({ inbox: five({ unread: true }) })
    await row('Alpha').click()
    before = await all()
    for (const k of ['!', 'm', 'e']) {
      await keys(k)
      const next = await p.locator('.mv-subject').textContent()
      await p.waitForTimeout(20)
      await keys('z')
      ok(next === 'Bravo' && await all() === before, `${k} on an open one opens the next; one undo takes back both, its read mark too`)
      await row('Alpha').click()
    }
  })
  await a.context.close()

  await H('⌘K', async () => {
    const b = await open()
    await b.load({ inbox: five({ labels: ['l1'] }), archive: [stored('r', 'Rental car')] })
    const names = () => b.p.locator('.m-cmdk-label').allTextContents()
    await b.keys('Control+k')
    await b.p.keyboard.type('trav')
    ok((await names())[0] === 'Go to label Travel', `finds a label by name (${(await names()).slice(0, 2)})`)
    await b.keys('Enter')
    ok(await b.p.locator('.mv-list-title').first().textContent() === 'Travel', 'and goes there')
    await b.keys('Control+k')
    await b.p.keyboard.type('rental')
    ok((await names()).join() === 'Search mail for “rental”', `words that name no command are only a search, not Delete by scattered letters (${await names()})`)
    await b.keys('Enter')
    ok((await b.subjects()).join() === 'Rental car', `Enter searches (${await b.subjects()})`)
    await b.p.locator('.mv-search-input').click()
    await b.keys('Control+k')
    ok(await b.p.locator('.m-cmdk').isVisible() && await b.p.locator('.m-cmdk-input').inputValue() === '', 'from the search box it opens, empty')
    await b.keys('Escape')
    ok(await b.p.locator('.mv-search-input').inputValue() === 'rental' && await b.p.evaluate(() => document.activeElement?.matches('.mv-search-input')), 'and Esc goes back to the search, as it was')
    await b.keys('Control+k')
    await b.p.keyboard.type('trav')
    await b.keys('Enter', 'j')
    ok(await b.p.locator('.mv-list-title').first().textContent() === 'Travel' && await b.p.locator('.mv-cursor').count() === 1, 'going to a label from the search box, the next j is for its list')
    await b.folder('inbox')
    await b.p.evaluate(() => document.activeElement?.blur())
    await b.keys('*', 'Control+k')
    await b.p.keyboard.type('archive')
    ok((await names())[0] === 'Archive', `the command before the folder (${(await names()).slice(0, 2)})`)
    await b.keys('Enter')
    ok(await b.box('inbox') === '', 'a command run from it acts on what is picked')
    await b.keys('c')
    await b.keys('Control+k')
    ok(await b.p.locator('.m-cmdk').count() === 0 && await b.p.locator('.mv-compose').count() === 1, 'it does not open over a message being written')
    await b.context.close()
  })

  await H('on a Mac, Ctrl+K in a text field stays the field\'s own', async () => {
    const m = await open({ apple: true })
    await m.load({ inbox: five() })
    const took = async (k) => { await m.p.evaluate(() => { window.TOOK_K = undefined }); await m.keys(k); await m.p.waitForFunction(() => window.TOOK_K !== undefined); return m.p.evaluate(() => window.TOOK_K) }
    await m.p.locator('.mv-search-input').click()
    await m.p.keyboard.type('alpha')
    ok(await took('Control+k') === false && await m.p.locator('.m-cmdk').count() === 0, 'in the search box Ctrl+K is left alone')
    ok(await took('Meta+k') === true && await m.p.locator('.m-cmdk').count() === 1, '⌘K there opens the palette')
    await m.keys('Escape')
    await m.p.locator('.m-title').click()
    ok(await took('Control+k') === false && await m.p.locator('.m-cmdk').count() === 0, 'in the title field too')
    await m.p.evaluate(() => document.activeElement?.blur())
    await m.keys('c')
    await m.p.locator('.mv-rt-body').click()
    await m.p.keyboard.type('words')
    ok(await took('Control+k') === false && await m.p.locator('.mv-dialog').count() === 1, 'and in a message being written, where only ⌘K adds a link')
    ok(await took('Meta+k') === true && await m.p.locator('.mv-dialog').count() === 2, 'control: ⌘K does')
    await m.context.close()
  })

  await H('a phone: Select in the row\'s menu, then taps', async () => {
    const t = await open({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
    await t.p.evaluate(() => 0)
    await t.p.evaluate(({ list }) => {
      const d = JSON.parse(window.bento.serialize())
      for (const f of d.folders) f.messages = []
      d.folders.find((f) => f.role === 'inbox').messages.push(...list)
      window.bento.loadDoc(JSON.stringify(d))
    }, { list: five() })
    await t.p.locator('.mv-row').first().click({ button: 'right' })
    await t.p.locator('.m-ctx-item', { hasText: 'Select' }).tap()
    await t.p.locator('.mv-row').nth(2).tap()
    ok((await t.picks()).join() === 'Alpha,Charlie' && await t.bar() === '2 selected', `a tap picks once picking has begun (${await t.picks()}; ${await t.bar()})`)
    const fits = await t.p.evaluate(() => { const b = document.querySelector('.mv-bulk').getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth })
    ok(fits, 'and the bar fits the screen')
    await t.p.locator('.mv-bulk button[aria-label^="Archive"]').tap()
    ok(await t.box('archive') === 'Alpha,Charlie', `the bar archives them (${await t.box('archive')})`)
    // a mouse click on the same screen: what decides is that the screen is touched, not this press
    await t.p.locator('.mv-row').first().click({ button: 'right' })
    await t.p.locator('.m-ctx-item', { hasText: 'Select' }).click()
    await t.p.locator('.mv-bulk button[aria-label^="Delete"]').click()
    await t.p.waitForTimeout(50)
    ok(await t.box('trash') === 'Bravo' && await t.undoes().isVisible() && await t.p.locator('.m-keyhint').isHidden(), 'the message with Undo is there, and no tip about a key')
    await t.context.close()
  })

  await H('undo after a sync, with mail on a server', async () => {
    const mock = await startJmapMock({ futureRelease: 86400 })
    const S = mock.store
    const add = (id, subject, box, o = {}, kw = { $seen: true }) => S.addEmail(raw(id, subject, o), { mailbox: box, keywords: kw })
    const plan = add('s0', 'Plan', 'inbox', { at: NOW - DAY })
    // an answer the server holds for later is in Sent there (Send later); cancelling puts it back in Drafts
    const held = add('s1', 'Re: Plan', 'sent', { from: ME, to: 'ana@example.org', at: NOW - DAY / 2, irt: 's0' })
    const moved = add('s2', 'Moved meanwhile', 'inbox', { at: NOW - 2 * DAY })
    const read = add('s3', 'Read meanwhile', 'inbox', { at: NOW - 3 * DAY }, {})
    const w = await open({ allow: mock.url })
    await w.p.evaluate(() => { const d = JSON.parse(window.bento.serialize()); for (const f of d.folders) f.messages = []; window.bento.loadDoc(JSON.stringify(d)); window.bento.commands.run('app.accounts') })
    await w.p.locator('.m-acct-url').focus()
    await w.p.keyboard.type(mock.sessionUrl)
    await w.keys('Tab')
    await w.p.keyboard.type(mock.token)
    await w.keys('Enter')
    await w.p.waitForSelector('.m-sync[data-state="connected"]')
    await w.keys('Escape')
    await w.folder('inbox')
    await w.p.evaluate(() => document.activeElement?.blur())
    const at = (s) => w.p.evaluate((s) => window.bento.doc.folders.filter((f) => f.messages.some((m) => m.sum.subject === s)).map((f) => f.role).join(), s)
    const seen = (s) => w.p.evaluate((s) => !!window.bento.doc.folders.flatMap((f) => f.messages).find((m) => m.sum.subject === s).flags.seen, s)
    ok(await at('Plan') === 'inbox' && await at('Re: Plan') === 'sent', 'control: the conversation with a held answer is here')
    await w.keys('j', 'x', 'e')
    ok(await at('Plan') === 'archive', 'control: it is archived')
    // the server moves on: the held answer is cancelled, one is filed, one is read, one is new
    S.updateEmail(held, { mailboxIds: [S.mailboxId('drafts')], keywords: ['$seen', '$draft'] })
    S.updateEmail(moved, { mailboxIds: [S.mailboxId('archive')] })
    S.updateEmail(read, { keywords: ['$seen'] })
    add('s4', 'Fresh', 'inbox', { at: NOW })
    await w.p.evaluate(() => { document.activeElement?.blur() })
    await w.p.evaluate(() => window.bento.commands.run('mail.sync'))
    await w.p.waitForFunction(() => window.bento.doc.folders.some((f) => f.role === 'inbox' && f.messages.some((m) => m.sum.subject === 'Fresh')))
    ok(await at('Re: Plan') === 'drafts' && await at('Moved meanwhile') === 'archive' && await seen('Read meanwhile'), 'control: a sync shows what the server changed')
    ok(await at('Plan') === 'archive', 'control: and leaves the archived one where the person put it')
    ok(await w.undoes().isVisible(), 'Undo is still offered: a sync is not a change of the person\'s')
    await w.p.locator('.mv-row', { hasText: 'Fresh' }).click({ modifiers: ['ControlOrMeta'] })
    await w.p.locator('.mv-row', { hasText: 'Read meanwhile' }).click({ modifiers: ['ControlOrMeta'] })
    await w.undoes().click()
    ok((await w.picks()).join() === 'Fresh,Read meanwhile' && await w.bar() === '2 selected', `what is picked stays picked, the mail that came since too (${await w.picks()})`)
    await w.p.waitForFunction(() => window.bento.doc.folders.some((f) => f.role === 'inbox' && f.messages.some((m) => m.sum.subject === 'Fresh')))
    ok(await at('Plan') === 'inbox', 'the archive is taken back')
    ok(await at('Re: Plan') === 'drafts', `the answer whose sending was cancelled meanwhile stays a draft, not sent again (${await at('Re: Plan')})`)
    ok(await at('Moved meanwhile') === 'archive', `the one the server filed stays filed (${await at('Moved meanwhile')})`)
    ok(await seen('Read meanwhile'), 'the one read elsewhere stays read')
    ok(await at('Fresh') === 'inbox' && !(await w.p.evaluate(() => window.bento.serialize())).includes('Fresh'), 'the new one is still here, and none of it is in the file')
    ok(plan && S.emails.get(plan).mailboxIds.has(S.mailboxId('inbox')), 'control: nothing was changed on the server')
    await w.context.close()
    await mock.close()
  })
  ok(stray.length === 0, `nothing else was requested (${JSON.stringify(stray)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
