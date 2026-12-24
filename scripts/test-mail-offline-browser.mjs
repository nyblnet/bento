#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail in offline mode.  node scripts/test-mail-offline-browser.mjs
//
// The switch is the kernel's and is flipped here as a person does it: in
// ANOTHER tab, while mail is open. Requests are counted where they arrive: at
// the local JMAP mock, and at a recording proxy for everything else (route()
// does not see what a message's frame loads in full Chrome; net-recorder.mjs).
//
//   1. pictures: none load while it is on, the notice says why and its button
//      is off; an open message drawn with them is drawn again without; turning
//      it off loads nothing until it is asked for;
//   2. links, an unsubscribe page and Join: not opened, the dialog says so and
//      offers the address; also when the switch went on under an open dialog;
//   3. one-click unsubscribe: nothing is sent; cut on its way, it says that
//      nobody knows whether it arrived;
//   4. sync: the account says Offline mode, Sync now asks nothing, and turning
//      it off syncs;
//   5. sending: on before it, nothing reaches the server and the message is in
//      Drafts; on during EmailSubmission/set, the server has exactly one
//      submission, the app says it does not know, and nothing is sent again.
//
// Every "nothing was asked" has a control: the same act with the switch off.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { startJmapMock } from './lib/jmap-mock.mjs'
import { startRecorder } from './lib/net-recorder.mjs'
import { buildMessage, summarize } from '../mail/src/mime.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = new URL(process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href)
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

let holdPost = null, holdPic = null, dropPost = false
const net = await startRecorder(async (q) => {
  if (q.method === 'POST' && holdPost) await holdPost
  if (holdPic && q.url.startsWith('https://img.example/')) await holdPic
  if (q.url.startsWith('https://img.example/')) return { type: 'image/png', body: '' }
  if (dropPost && q.method === 'POST') return { drop: true }
  if (/^https:\/\/unsub\.example\//.test(q.url)) return { body: 'ok' }
}, { direct: ['127.0.0.1'] })
const page = readFileSync(SHELL)
const web = createServer((_q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(page) })
await new Promise((r) => web.listen(0, '127.0.0.1', r))
const APP = `http://127.0.0.1:${web.address().port}/`
const mock = await startJmapMock({ futureRelease: 86400 })
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true, ...net.launch, args: net.chromiumArgs })
const errors = []
let closed = false
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'UTC', locale: 'en-US' })
  const p = await context.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.addInitScript(() => { window.OPENED = []; window.open = (...a) => { window.OPENED.push(a[0]); return null }
    // LATE: turn the switch on as the last body of a sync has been read, as another tab's change would
    const real = window.fetch
    window.fetch = async (u, init) => {
      const res = await real(u, init)
      if (window.LATE === true && typeof init?.body === 'string' && init.body.includes('EmailSubmission/query') && res.body) {
        const get = res.body.getReader.bind(res.body)
        Object.defineProperty(res.body, 'getReader', { configurable: true, value: (o) => {
          const rd = get(o), read = rd.read.bind(rd)
          rd.read = async () => { const x = await read(); if (x.done && window.LATE === true) { window.LATE = 'done'; localStorage.setItem('bento-offline', 'on'); dispatchEvent(new StorageEvent('storage', { key: 'bento-offline', newValue: 'on' })) } return x }
          return rd
        } })
      }
      return res
    }
  })
  await p.goto(APP)
  await p.waitForFunction(() => window.bento?.doc)
  // the other tab: a page of the same origin, no app in it
  const other = await context.newPage()
  await other.route('**/other', (r) => r.fulfill({ contentType: 'text/html', body: 'other' }))
  await other.goto(`${APP}other`)
  const flip = async (on) => { await other.evaluate((v) => localStorage.setItem('bento-offline', v), on ? 'on' : 'off'); await p.waitForTimeout(150) }
  await p.bringToFront()

  const AT = Date.UTC(2026, 11, 1, 9, 0, 0)
  const stored = (id, raw) => ({ id, raw, sum: summarize(raw), flags: { seen: true }, labels: [], added: AT })
  const html = (id, subject, body, extra = []) => stored(id, ['From: Ana <ana@example.org>', 'To: me@mock.test', `Subject: ${subject}`, 'Date: Tue, 01 Dec 2026 09:00:00 +0000', `Message-ID: <${id}@x.example>`, ...extra,
    'MIME-Version: 1.0', 'Content-Type: text/html; charset=utf-8', '', body, ''].join('\r\n'))
  const PIC = (n) => `<p>Text of ${n}.</p><img src="https://img.example/${n}.png" width="300" height="80"><a href="https://site.example/${n}">site</a>`
  const MAIL = [html('pic1', 'First pictures', PIC('one')), html('pic2', 'Second pictures', PIC('two')),
    html('many', 'Many pictures', Array.from({ length: 14 }, (_, i) => `<img src="https://img.example/m${i}.png" width="100" height="40">`).join('')),
    stored('inv', ['From: Ana <ana@example.org>', 'To: me@mock.test', 'Subject: Invited', 'Date: Tue, 01 Dec 2026 09:00:00 +0000', 'Message-ID: <inv@x.example>', 'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary="b"', '',
      '--b', 'Content-Type: text/html; charset=utf-8', '', '<p>Come.</p><img src="https://img.example/inv.png" width="300" height="80">', '--b', 'Content-Type: text/calendar; method=REQUEST; charset=utf-8', '',
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:inv@x', 'DTSTAMP:20261201T090000Z', 'DTSTART:20270115T100000Z', 'DTEND:20270115T110000Z', 'SUMMARY:Review', 'ORGANIZER:mailto:ana@example.org', 'ATTENDEE:mailto:me@mock.test', 'END:VEVENT', 'END:VCALENDAR', '--b--', ''].join('\r\n')),
    html('list1', 'One click list', '<p>List.</p>', ['List-Unsubscribe: <https://unsub.example/u/1>', 'List-Unsubscribe-Post: List-Unsubscribe=One-Click']),
    html('list2', 'Page list', '<p>List.</p>', ['List-Unsubscribe: <https://unsub.example/page/2>'])]
  await p.evaluate((list) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    for (const c of d.calendars) c.events = []
    d.folders.find((f) => f.role === 'archive').messages.push(...list)
    window.bento.loadDoc(JSON.stringify(d))
    localStorage.setItem('bento-mail-from', 'Me <me@mock.test>')
    localStorage.setItem('bento-mail-undo-send', '5')
  }, MAIL)
  const open = async (subject) => {
    await p.locator('.mv-side-item[data-role="archive"]').click()
    await p.locator('.mv-row', { hasText: subject }).click()
    await p.locator('.mv-subject', { hasText: subject }).waitFor()
    await p.waitForTimeout(250)
  }
  const asked = () => [...new Set(net.requests)]
  const inFrame = async (sel) => (await (await p.$('iframe.m-frame')).contentFrame()).evaluate((s) => document.querySelectorAll(s).length, sel)
  const load = p.locator('.mv-notice[data-kind="remote"] button')
  const notice = () => p.locator('.mv-notice[data-kind="remote"] .mv-notice-text').textContent()
  const toast = () => p.evaluate(() => document.querySelector('.m-toast')?.textContent ?? '')
  const api = () => mock.requests.length
  const pill = p.locator('.m-sync-label')
  const has = (s) => p.evaluate((s) => window.bento.doc.folders.some((f) => f.messages.some((m) => m.sum.subject === s)), s)
  const posts = () => net.requests.filter((u) => u.startsWith('https://unsub.example/u/')).length
  const dlg = async () => p.evaluate(() => { const d = document.querySelector('.mv-linkdlg'); return d && { focus: d.contains(document.activeElement), off: d.querySelector('.mv-link-off')?.textContent ?? '', buttons: [...d.querySelectorAll('.mv-dialog-foot button')].map((b) => b.textContent) } })
  const opened = () => p.evaluate(() => window.OPENED.splice(0))
  const closeAll = async () => { for (let i = 0; i < 8 && await p.locator('.mv-overlay, .cal-overlay, .cal-editor, .ma-scroll:visible').count(); i++) { await p.keyboard.press('Escape'); await p.waitForTimeout(60) } await p.evaluate(() => window.bento.commands.run('view.mail')) }
  const write = async (subject, held = false) => {
    await p.keyboard.press('Escape')
    await p.evaluate(() => { document.activeElement?.blur(); window.bento.commands.run('mail.compose') })
    await p.locator('.mv-compose .m-send-btn').waitFor()
    await p.keyboard.type('bo@example.org')
    await p.keyboard.press('Escape')                       // the address it suggests
    await p.locator('.mv-compose').getByLabel('Subject', { exact: true }).fill(subject)
    if (held) { await p.locator('.mv-compose .m-later-btn').click(); await p.locator('.m-later-preset[data-preset="hour"]').click() }
    else await p.locator('.mv-compose .m-send-btn').click()
    await p.locator('.m-sendbar').waitFor()
  }
  const drafts = (s) => p.evaluate((s) => JSON.parse(window.bento.serialize()).folders.find((f) => f.role === 'drafts').messages.filter((m) => m.sum.subject === s).length, s)
  const calls = (name) => mock.requests.filter((r) => r.kind === 'api' && r.body?.includes(name)).length
  const says = (re, timeout = 6000) => p.waitForFunction((src) => new RegExp(src).test(document.body.innerText), re.source, { timeout }).then(() => true, () => false)
  let joined = false
  /** connect the account, once */
  const connect = async () => {
    if (joined) return
    mock.store.addEmail(buildMessage({ from: { name: '', addr: 'bo@example.org' }, to: [{ name: '', addr: 'me@mock.test' }], subject: 'Server one', text: 'x\n', date: AT, messageId: 'srv1@x.example' }), { mailbox: 'inbox' })
    await p.evaluate(() => window.bento.commands.run('app.accounts'))
    await p.locator('.m-acct-url').focus()
    await p.keyboard.type(mock.sessionUrl)
    await p.keyboard.press('Tab')
    await p.keyboard.type(mock.token)
    await p.keyboard.press('Enter')
    await p.waitForSelector('.m-sync[data-state="connected"]')
    joined = true
    await p.keyboard.press('Escape')
  }
  /** Each part stands by itself: one that breaks does not hide the next. */
  const part = async (name, fn) => {
    console.log(`\n=== ${name} ===`)
    try {
      await context.setOffline(false)
      await flip(false)
      await closeAll()
      await fn()
    } catch (e) {
      ok(false, `${name}, stopped: ${String(e.stack).split('\n').filter((l) => !/node:internal/.test(l)).slice(0, 5).join(' | ').slice(0, 500)}`)
    }
  }


  await part('pictures', async () => {
  await open('First pictures')
  await load.click()
  await p.waitForTimeout(500)
  ok(asked().join() === 'https://img.example/one.png' && await inFrame('img[src^="https:"]') === 1, `control: with the switch off, the button loads the picture (${asked()})`)
  await flip(true)
  await p.waitForTimeout(200)
  ok(await inFrame('img[src^="https:"]') === 0 && await load.getAttribute('aria-disabled') === 'true', 'the switch goes on in another tab: the open message is drawn again without it')
  ok(await notice() === '1 remote image was not loaded. Offline mode is on, so remote images stay off.' && /Offline mode/.test(await load.getAttribute('title')), `and it says why (${await notice()})`)
  net.requests.length = 0
  await open('Second pictures')
  await load.evaluate((b) => { b.click(); b.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  await p.waitForTimeout(400)
  ok(asked().length === 0 && await load.getAttribute('aria-disabled') === 'true' && await inFrame('img[src^="https:"]') === 0, `another message, its button pressed all the same: nothing is requested (${asked()})`)
  await flip(false)
  await p.waitForTimeout(400)
  ok(asked().length === 0 && await load.getAttribute('aria-disabled') === 'false' && await notice() === '1 remote image was not loaded', `off again: the button is back, and nothing loaded by itself (${asked()}; ${await notice()})`)
  await open('First pictures')
  await p.waitForTimeout(300)
  ok(asked().length === 0, `nor in the message whose pictures had been on (${asked()})`)
  await load.click()
  await p.waitForTimeout(400)
  ok(asked().join() === 'https://img.example/one.png', `asked for again, they load (${asked()})`)

  // the button keeps the focus it has
  await flip(false)
  await open('Second pictures')
  await load.focus()
  await flip(true)
  ok(await load.evaluate((b) => b === document.activeElement), 'the switch goes on with the focus on the button: it keeps it')
  await flip(false)
  // pictures still on their way
  let letGo
  holdPic = new Promise((r) => { letGo = r })
  net.requests.length = 0
  await open('Many pictures')
  await load.click()
  for (let i = 0; i < 60 && !net.requests.length; i++) await p.waitForTimeout(50)
  await p.waitForTimeout(200)
  await flip(true)
  const then = net.requests.length
  letGo(); holdPic = null
  await p.waitForTimeout(700)
  ok(then > 0 && then < 14 && net.requests.length === then, `14 pictures, the first ${then} asked for and not answered: once it is on, no other is (${net.requests.length})`)
  // only the picture goes: what was typed on the card stays
  await flip(false)
  await open('Invited')
  await load.click()
  await p.locator('.iv-card button', { hasText: 'Add a note' }).click()
  await p.locator('.iv-card textarea').fill('Running late')
  await flip(true)
  ok(await inFrame('img[src^="https:"]') === 0 && await p.locator('.iv-card textarea').inputValue() === 'Running late' && await p.locator('.iv-card textarea').isVisible() && await p.locator('.mv-notice[data-kind="remote"]').count() === 1,
    'the picture is taken away and a note half typed to an organiser stays')
  // Answer Reply later draws messages too
  await flip(false)
  await p.evaluate(() => window.bento.store.commit((d) => { d.folders.find((f) => f.role === 'archive').messages.find((m) => m.id === 'pic1').later = { set: Date.now() } }, 'rig'))
  await p.evaluate(() => { document.activeElement?.blur(); window.bento.commands.run('mail.answer-later') })
  const there = p.locator('.ma-scroll .mv-notice[data-kind="remote"] button')
  await there.waitFor()
  await there.click()
  await p.waitForTimeout(400)
  const inAnswer = async () => (await (await p.$('.ma-scroll iframe.m-frame')).contentFrame()).evaluate(() => document.querySelectorAll('img[src^="https:"]').length)
  const wasThere = await inAnswer()
  await flip(true)
  ok(wasThere === 1 && await inAnswer() === 0 && await there.getAttribute('aria-disabled') === 'true', `in Answer Reply later as well (${wasThere})`)
  })

  await part('pages in a tab', async () => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: APP })
  const clip = () => p.evaluate(() => navigator.clipboard.readText())
  const SAY = 'Links are off in offline mode. You can copy the address instead.'
  const three = [
    ['a link in a message', async () => { await open('Second pictures'); await p.locator('.mv-link-item').first().click() }, 'Open', 'https://site.example/two'],
    ['an unsubscribe page', async () => { await open('Page list'); await p.locator('.mv-unsub').click() }, 'Open', 'https://unsub.example/page/2'],
    ['Join', async () => { await p.evaluate(() => window.bento.commands.run('view.calendar')); await p.locator('.cal-ev', { hasText: 'Standup' }).first().click(); await p.locator('[data-act="join"]').first().click() }, 'Join', 'https://acme.zoom.us/j/7'],
  ]
  await p.evaluate(() => window.bento.store.commit((d) => { const day = new Date().toISOString().slice(0, 10); d.calendars[0].events.push({ id: 'e1', uid: 'e1@x', title: 'Standup', start: `${day}T${new Date().getUTCHours() < 12 ? '20' : '03'}:00`, tz: 'UTC', dur: 'PT30M', allDay: false, seq: 0, location: 'https://acme.zoom.us/j/7' }) }, 'rig'))
  for (const [name, show, verb, url] of three) {
    await show()
    const before = await dlg()
    await flip(true)                                     // under the open dialog
    await p.locator('.mv-linkdlg button', { hasText: new RegExp(`^${verb}$`) }).click()
    await p.waitForTimeout(150)
    const after = await dlg(), none = await opened()
    ok(before?.off === '' && before.buttons.includes(verb) && none.length === 0 && after?.off === SAY && after.focus && !after.buttons.includes(verb), `${name}: the switch goes on while it asks, and ${verb} opens nothing but says so (${JSON.stringify([none, after])})`)
    await closeAll()
    await show()
    const on = await dlg()
    await p.locator('.mv-linkdlg button', { hasText: 'Copy address' }).click()
    await p.waitForTimeout(150)
    ok(on.off === SAY && !on.buttons.includes(verb) && await clip() === url && (await opened()).length === 0, `${name}, asked with it on: no ${verb}, and Copy address copies ${url} (${JSON.stringify(on)})`)
    await flip(false)
    await closeAll()
    await show()
    await p.locator('.mv-linkdlg button', { hasText: new RegExp(`^${verb}$`) }).click()
    ok((await opened()).join() === url, `control: off, ${verb} opens it`)
    await closeAll()
  }

  })

  await part('one-click unsubscribe', async () => {
  await open('One click list')
  await flip(true)
  await p.locator('.mv-unsub').click()
  await p.waitForTimeout(300)
  ok(posts() === 0 && await toast() === 'Offline mode is on. Nothing was sent.' && await dlg() === null, `with it on, nothing is sent and it says so (${await toast()})`)
  await flip(false)
  await p.locator('.mv-unsub').click()
  await flip(true)
  await p.locator('.mv-unsubdlg button', { hasText: /^Unsubscribe$/ }).click()
  await p.waitForTimeout(300)
  ok(posts() === 0 && await toast() === 'Offline mode is on. Nothing was sent.', `on while the dialog asks: the same (${await toast()})`)
  await flip(false)
  let release
  holdPost = new Promise((r) => { release = r })
  await p.locator('.mv-unsub').click()
  await p.locator('.mv-unsubdlg button', { hasText: /^Unsubscribe$/ }).click()
  for (let i = 0; i < 60 && !posts(); i++) await p.waitForTimeout(50)
  await flip(true)
  await p.waitForTimeout(200)
  ok(posts() === 1 && /It is not known whether the request arrived\.$/.test(await toast()), `cut while the site has it: one request, and it says that nobody knows (${posts()}, ${await toast()})`)
  release(); holdPost = null
  await flip(false)

  dropPost = true
  await p.locator('.mv-unsub').click()
  await p.locator('.mv-unsubdlg button', { hasText: /^Unsubscribe$/ }).click()
  ok(await says(/No answer from unsub\.example\. It is not known whether the request arrived\./) && posts() === 2, `the site takes it and the connection drops: not known either (${posts()}, ${await toast()})`)
  dropPost = false
  })

  await part('sync', async () => {
  await connect()
  ok(await pill.textContent() === 'Up to date', 'control: with the switch off the account syncs')
  await p.evaluate(() => window.bento.commands.run('app.accounts'))
  await flip(true)
  ok(await pill.textContent() === 'Offline mode' && /^Offline mode is on\./.test(await p.locator('.m-acct-status-text').first().textContent()), `the account says Offline mode, in the bar and in the sheet (${await pill.textContent()}; ${await p.locator('.m-acct-status-text').first().textContent()})`)
  mock.store.addEmail(buildMessage({ from: { name: '', addr: 'bo@example.org' }, to: [{ name: '', addr: 'me@mock.test' }], subject: 'Server two', text: 'x\n', date: AT, messageId: 'srv2@x.example' }), { mailbox: 'inbox' })
  const at0 = api()
  await p.locator('.m-acct-acts button', { hasText: 'Sync now' }).click()
  await p.waitForTimeout(500)
  ok(api() === at0 && await pill.textContent() === 'Offline mode', `Sync now asks the server nothing (${api() - at0} requests)`)
  await p.keyboard.press('Escape')
  ok(!(await has('Server two')), 'and what is new there is not here')
  await flip(false)
  await p.waitForSelector('.m-sync[data-state="connected"]')
  for (let i = 0; i < 60 && !(await has('Server two')); i++) await p.waitForTimeout(50)
  ok(await has('Server two') && await pill.textContent() === 'Up to date', 'off again: it syncs by itself')

  // the switch goes on in the last breath of a sync: nothing left to cut
  await p.evaluate(() => { window.LATE = true })
  await p.evaluate(() => window.bento.commands.run('app.accounts'))
  await p.locator('.m-acct-acts button', { hasText: 'Sync now' }).click()
  await p.waitForFunction(() => window.LATE === 'done')
  await p.waitForTimeout(500)
  await p.keyboard.press('Escape')
  ok(await pill.textContent() === 'Offline mode', `on after a sync's last answer: Offline mode, not Up to date (${await pill.textContent()})`)
  mock.store.addEmail(buildMessage({ from: { name: '', addr: 'bo@example.org' }, to: [{ name: '', addr: 'me@mock.test' }], subject: 'Server three', text: 'x\n', date: AT, messageId: 'srv3@x.example' }), { mailbox: 'inbox' })
  const s0 = mock.requests.filter((q) => q.kind === 'session' && q.method === 'GET').length
  await p.evaluate(() => { localStorage.setItem('bento-offline', 'off'); dispatchEvent(new StorageEvent('storage', { key: 'bento-offline', newValue: 'off' })) })
  for (let i = 0; i < 100 && !(await has('Server three')); i++) await p.waitForTimeout(50)
  await p.waitForTimeout(600)
  const s1 = mock.requests.filter((q) => q.kind === 'session' && q.method === 'GET').length - s0
  ok(await has('Server three') && s1 === 1, `off again it catches up, with one sync (${s1})`)
  // the composer and the card promise nothing
  await flip(true)
  await p.evaluate(() => { document.activeElement?.blur(); window.bento.commands.run('mail.compose') })
  await p.locator('.mv-compose .m-send-btn').waitFor()
  ok(await says(/Offline mode is on\. Send puts the message in Drafts; nothing leaves this computer\./), 'the composer says that Send goes to Drafts')
  await flip(false)
  ok(await says(/Sends through /), 'and, off again under it, that it sends')
  await closeAll()
  // signed out by the server: that is the person's to mend, and stays said
  mock.fail({ on: 'session', status: 401 })
  await p.evaluate(() => window.bento.commands.run('app.accounts'))
  await p.locator('.m-acct-acts button', { hasText: 'Sync now' }).click()
  await p.waitForSelector('.m-sync[data-state="error"]')
  await flip(true)
  const kept = await pill.textContent()
  const s2 = mock.requests.filter((q) => q.kind === 'session' && q.method === 'GET').length
  await flip(false)
  await p.waitForTimeout(400)
  ok(kept === 'Sync problem' && mock.requests.filter((q) => q.kind === 'session' && q.method === 'GET').length === s2, `a refused sign-in is still said with the switch on, and the token is not tried again when it goes off (${kept})`)
  await p.locator('.m-acct-acts button', { hasText: 'Sign in' }).click()
  await p.keyboard.type(mock.token)
  await p.keyboard.press('Enter')
  await p.waitForSelector('.m-sync[data-state="connected"]')
  await p.keyboard.press('Escape')
  // the Scheduled list's reason follows
  await context.setOffline(true)
  await p.locator('.mv-side-item[data-list="scheduled"]').click()
  await says(/Connect to the internet to see them\./)
  await flip(true)
  ok(await says(/Turn offline mode off to see them\./, 2000), 'Scheduled, open with the network lost, says offline mode once it is on')
  await context.setOffline(false)
  })

  await part('sending', async () => {
  await connect()
  await flip(true)
  const at1 = api()
  await write('While offline')
  await p.waitForFunction(() => /Not sent/.test(document.body.innerText), null, { timeout: 9000 })
  ok(api() === at1 && mock.store.submissions.length === 0 && await drafts('While offline') === 1 && await p.evaluate(() => document.body.innerText.includes('Not sent: offline mode is on. The message is in Drafts.')),
    `on before it: nothing reaches the server, the message is in Drafts and it says why (${api() - at1} requests)`)
  await open('Second pictures')
  await p.locator('.mv-link-item').first().click()
  await p.locator('.mv-linkdlg button', { hasText: 'Copy address' }).click()
  await p.waitForTimeout(200)
  ok(await p.evaluate(() => document.body.innerText.includes('Not sent: offline mode is on.')), 'copying a link leaves that said')
  await flip(false)
  await p.waitForSelector('.m-sync[data-state="connected"]')
  await p.waitForTimeout(600)
  ok(mock.store.submissions.length === 0, 'off again: it is not sent by itself')
  for (let i = 0; i < 6; i++) mock.fail({ on: 'api', delayMs: 700 })
  await write('Cut in the middle')
  for (let i = 0; i < 300 && !calls('EmailSubmission/set'); i++) await p.waitForTimeout(50)
  const inTime = mock.store.submissions.length === 0
  await flip(true)
  await p.waitForFunction(() => /It is not known whether the message was sent/.test(document.body.innerText), null, { timeout: 4000 })
  await p.waitForTimeout(1200)
  ok(inTime && calls('EmailSubmission/set') === 1 && mock.store.submissions.length === 1 && await drafts('Cut in the middle') === 1,
    `on while the server has the submission: it has exactly one, the app says it does not know, a copy is in Drafts (${[inTime, calls('EmailSubmission/set'), mock.store.submissions.length, await drafts('Cut in the middle')]})`)
  await flip(false)
  await p.waitForFunction(() => document.querySelector('.m-sync')?.dataset.state === 'connected', null, { timeout: 15000 })
  await p.waitForTimeout(800)
  ok(calls('EmailSubmission/set') === 1 && mock.store.submissions.length === 1, 'and it is not sent again when the switch goes off')

  })

  await part('cancelling a send the server holds', async () => {
  await connect()
  {
    const subs = () => mock.store.submissions.slice(1).map((s) => mock.store.undoStatus(s)).join()
    const later = async (subject) => {
      await write(subject, true)
      await p.locator('.mv-side-item[data-list="scheduled"]').click()
      await p.locator('.m-sched-row', { hasText: subject }).waitFor({ timeout: 15000 })
      await p.evaluate(() => window.bento.chrome?.alert?.(''))
    }
    const sayMaybe = () => p.waitForFunction(() => /It is not known whether the send was cancelled\. Look here again when you are connected\./.test(document.body.innerText), null, { timeout: 6000 }).then(() => true, () => false)
    const cancelling = async (subject) => {
      const n = calls('canceled')
      for (let i = 0; i < 4; i++) mock.fail({ on: 'api', delayMs: 700 })
      await p.locator('.m-sched-row', { hasText: subject }).locator('.m-sched-cancel').click()
      for (let i = 0; i < 200 && calls('canceled') === n; i++) await p.waitForTimeout(50)
      return calls('canceled') === n + 1
    }
    await later('Held one')
    let asked1 = await cancelling('Held one')
    await flip(true)
    let said = await sayMaybe()
    await p.waitForTimeout(900)
    ok(asked1 && said && subs() === 'canceled', `the switch goes on while the server is asked: it is not known, and it was in fact cancelled (${[asked1, said, subs()]})`)
    await flip(false)
    await p.locator('.m-sched-row', { hasText: 'Held one' }).waitFor({ state: 'detached', timeout: 15000 })
    ok(true, 'off again, the list shows what the server says')
    await later('Held lost')
    mock.fail({ on: 'api', transform: (d) => (JSON.stringify(d).includes('canceled') || d.methodResponses?.some?.((x) => x[0] === 'EmailSubmission/set') ? { nonsense: true } : d) })
    for (let i = 0; i < 1; i++) await p.locator('.m-sched-row', { hasText: 'Held lost' }).locator('.m-sched-cancel').click()
    const lost = await sayMaybe()
    await p.locator('.m-sched-row', { hasText: 'Held lost' }).waitFor({ state: 'detached', timeout: 6000 })
    ok(lost, 'an answer that cannot be read: not known, and the list is asked again and no longer says it will be sent')
    await later('Held two')
    asked1 = await cancelling('Held two')
    // the connection drops under it (the browser's own "offline" lets a
    // request already under way finish); last, for the server goes with it
    await mock.close()
    closed = true
    said = await sayMaybe()
    ok(asked1 && said, `a lost network says the same (${[asked1, said]})`)
  }

  })

  await part('started with the switch on', async () => {
    await flip(true)
    const text = await p.evaluate(() => window.bento.serialize())
    const n = mock.requests.length
    const q = await context.newPage()
    q.setDefaultTimeout(8000)
    q.on('pageerror', (e) => errors.push(e.message))
    await q.goto(APP)
    await q.waitForFunction(() => window.bento?.doc)
    await q.evaluate((t) => window.bento.loadDoc(t), text)
    await q.waitForFunction(() => document.querySelector('.m-sync-label')?.textContent === 'Offline mode')
    await q.evaluate(() => { document.activeElement?.blur(); window.bento.commands.run('mail.compose') })
    await q.locator('.mv-compose').waitFor()
    const note = await q.locator('.mv-compose').innerText()
    ok(mock.requests.length === n && /Offline mode is on, so .* cannot be asked whether it sends from me@mock\.test\./.test(note), `nothing is asked, and the composer says why it cannot tell (${note.split('\n').find((l) => /Offline/.test(l)) ?? note.slice(-200)})`)
    await q.close()
  })

  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} catch (e) {
  ok(false, `stopped: ${String(e.stack).split('\n').filter((l) => !/node:internal/.test(l)).slice(0, 6).join(' | ')}`)
} finally {
  await browser.close()
  await net.close()
  if (!closed) await mock.close()
  web.closeAllConnections?.()
  await new Promise((r) => web.close(r))
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
