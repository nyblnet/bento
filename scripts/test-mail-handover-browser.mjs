// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail: conversations saved as a mailbox of their own, and a
// conversation printed. On the built standalone file, by keyboard where the
// app has keys.
//
//   npm run build:single --prefix mail && node scripts/test-mail-handover-browser.mjs
//
// Save as new mailbox: a search that lists two conversations is saved from
// the list, and the file that comes out is opened in a page of its own. It
// shows exactly those conversations, has another docId and no account but
// the local one, and the event an invitation in them is about only when
// "Include calendars" was ticked. The open mailbox is unchanged and not
// marked as changed. Also from one conversation's More menu, and the File menu.
//
// Print: ⌘P/Ctrl+P on an open conversation puts its headers, its text and its
// attachment names in a print-only box, and in print media that box is all
// there is. A hostile HTML message prints as words: nothing runs and nothing
// is requested, and the box holds no element the app did not make.
//
// Every http(s) request is aborted and recorded, and any is a failure.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { summarize } from '../mail/src/mime.ts'
import { hostileRaw } from './lib/mail-hostile.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)
const OUT = mkdtempSync(join(tmpdir(), 'bento-mail-handover-'))
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
try {
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 900 } })
  const requests = [], errors = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  await context.routeWebSocket(/.*/, (ws) => { requests.push(ws.url()); ws.close() })
  // No File System Access: the new file comes out as a download the rig can read.
  await context.addInitScript(() => {
    delete window.showSaveFilePicker; delete Window.prototype.showSaveFilePicker
    window.__printed = 0
    window.print = () => { window.__printed++ }
  })
  const page = async (url) => {
    const p = await context.newPage()
    p.setDefaultTimeout(5000)
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(url)
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))
    return p
  }
  const subjects = (p) => p.evaluate(() => [...document.querySelectorAll('.mv-row .mv-row-subject')].map((n) => n.textContent))
  /** Run `go`, which ends in a download; the file's text and name. */
  const downloaded = async (p, go) => {
    const [d] = await Promise.all([p.waitForEvent('download'), go()])
    const path = join(OUT, d.suggestedFilename())
    await d.saveAs(path)
    return { name: d.suggestedFilename(), path, html: readFileSync(path, 'utf8') }
  }

  // A missing control fails a row (and stops the walk), never the rig unreported.
  try {
  H('a search, saved as a new mailbox')
  const p = await page(SHELL)
  // A work account (a descriptor), and the invitation's event in the calendar,
  // then marked saved: the starting point is an unchanged document.
  await p.evaluate(() => {
    const d = JSON.parse(window.bento.serialize())
    d.accounts.push({ id: 'acc-work', kind: 'jmap', name: 'Work', address: 'you@example.com' })
    const inv = d.folders.flatMap((f) => f.messages).find((m) => m.sum.cal)
    const uid = /UID:([^\r\n]+)/.exec(inv.raw)?.[1]
    d.calendars[0].events.push({ id: 'e-planning', uid, title: 'Quarterly planning', start: '2026-12-02T10:00', tz: 'UTC', dur: 'PT1H', allDay: false, seq: 0 })
    window.bento.loadDoc(JSON.stringify(d))
    window.bento.store.markSaved()
  })
  const original = await p.evaluate(() => ({ docId: window.bento.doc.docId, text: window.bento.serialize() }))
  await p.locator('body').click({ position: { x: 640, y: 5 } }).catch(() => {})
  await p.keyboard.press('/')
  await p.keyboard.type('to:ana')
  await p.keyboard.press('Enter')
  await p.waitForFunction(() => /Search results/.test(document.querySelector('.mv-list-title')?.textContent ?? ''))
  const listed = await subjects(p)
  ok(listed.length === 2, `the search lists two conversations (${JSON.stringify(listed)})`)
  await p.click('.mh-save-list')
  const title = p.locator('.mh-dialog .mh-title')
  ok(await title.inputValue() === '“to:ana” — 2 conversations', `the dialog offers a title from the search (${await title.inputValue()})`)
  ok(await p.evaluate(() => document.activeElement?.classList.contains('mh-title')), 'with the title field focused')
  const calBox = p.locator('.mh-dialog [data-opt="calendars"]')
  ok(await calBox.count() === 1 && !(await calBox.isChecked()), 'Include calendars is there, and off')
  ok(/1 event/.test(await p.locator('.mh-dialog .mh-check').first().textContent()), 'and says how many events it would bring')
  await p.keyboard.press(`${MOD}+a`)
  await p.keyboard.type('Acme handover')
  const first = await downloaded(p, () => p.keyboard.press('Enter'))
  ok(first.name === 'Acme handover.bento.html', `Enter saves it, named after the title (${first.name})`)
  ok(await p.locator('.mh-dialog').count() === 0, 'and the dialog closes')
  const after = await p.evaluate(() => ({ docId: window.bento.doc.docId, text: window.bento.serialize(), dirty: window.bento.store.dirty, dot: document.querySelector('.m-dirty')?.classList.contains('on') }))
  ok(after.docId === original.docId && after.text === original.text, 'the open mailbox is unchanged')
  ok(!after.dirty && !after.dot, 'and not marked as changed')

  H('the new file, opened on its own')
  const q = await page(pathToFileURL(first.path).href)
  const doc = await q.evaluate(() => window.bento.doc)
  ok(doc.docId && doc.docId !== original.docId, `it has a docId of its own (${doc.docId})`)
  ok(doc.title === 'Acme handover' && await q.evaluate(() => document.title.startsWith('Acme handover')), 'and the title given')
  ok(JSON.stringify(doc.accounts) === JSON.stringify([{ id: 'a-local', kind: 'local', name: 'On this file' }]) && !first.html.includes('acc-work'), 'no account but the local one')
  const src = JSON.parse(original.text)
  const srcMsgs = new Map(src.folders.flatMap((f) => f.messages).map((m) => [m.id, m]))
  const newMsgs = doc.folders.flatMap((f) => f.messages)
  ok(newMsgs.length >= 2 && newMsgs.every((m) => srcMsgs.get(m.id)?.raw === m.raw), `its ${newMsgs.length} messages are the source's, byte for byte`)
  await q.keyboard.press('/')
  await q.keyboard.type('in:anywhere')
  await q.keyboard.press('Enter')
  await q.waitForFunction(() => /Search results/.test(document.querySelector('.mv-list-title')?.textContent ?? ''))
  const theirs = await subjects(q)
  ok(JSON.stringify(theirs.slice().sort()) === JSON.stringify(listed.slice().sort()), `it shows exactly those conversations (${JSON.stringify(theirs)})`)
  ok(doc.calendars.every((c) => c.events.length === 0), 'calendars were not included: no event')
  await q.close()

  H('Include calendars')
  await p.click('.mh-save-list')
  await p.locator('.mh-dialog [data-opt="calendars"]').check()
  await p.fill('.mh-dialog .mh-title', 'With the meeting')
  const second = await downloaded(p, () => p.locator('.mh-dialog .mv-primary').click())
  const r = await page(pathToFileURL(second.path).href)
  const events = await r.evaluate(() => window.bento.doc.calendars.flatMap((c) => c.events.map((e) => e.title)))
  ok(JSON.stringify(events) === '["Quarterly planning"]', `ticked, the event the invitation is about comes along, and no other (${JSON.stringify(events)})`)
  ok(await r.evaluate(() => window.bento.doc.docId) !== await p.evaluate(() => window.bento.doc.docId), 'another new docId')
  await r.close()

  H('one conversation, from its More menu; the File menu')
  await p.keyboard.press('Escape')
  await p.locator('.mv-row').first().click()
  await p.locator('.mv-toolbar button[aria-label="More"]').click()
  await p.locator('.mv-menu-item', { hasText: 'Save as new mailbox' }).click()
  const subject = await p.locator('.mv-subject').textContent()
  ok(await p.locator('.mh-dialog .mh-title').inputValue() === subject, `the dialog offers the conversation's subject (${subject})`)
  ok(/^1 conversation,/.test(await p.locator('.mh-dialog .mh-what').textContent()), 'for one conversation')
  await p.keyboard.press('Escape')
  ok(await p.locator('.mh-dialog').count() === 0, 'Esc closes it, nothing written')
  await p.click('.m-logo')
  await p.locator('.mv-menu-item', { hasText: 'Save as new mailbox' }).click()
  ok(/^Inbox — \d+ conversations$/.test(await p.locator('.mh-dialog .mh-title').inputValue()), `the File menu offers what the list shows (${await p.locator('.mh-dialog .mh-title').inputValue()})`)
  await p.keyboard.press('Escape')
  await p.focus('.mh-save-list')
  await p.keyboard.press('Enter')
  ok(await p.locator('.mh-dialog').count() === 1, 'Enter on the focused save button opens the dialog (the page\'s Enter does not take it)')
  await p.keyboard.press('Escape')

  H('print')
  const t = await page(SHELL)
  await t.evaluate((message) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    d.folders.find((f) => f.role === 'inbox').messages.push(message)
    window.bento.loadDoc(JSON.stringify(d))
  }, { id: 'm-hostile', raw: hostileRaw, sum: summarize(hostileRaw), flags: {}, labels: [], added: 1 })
  await t.keyboard.press(`${MOD}+p`)
  ok(await t.evaluate(() => window.__printed) === 0 && await t.locator('.mh-print').count() === 0, 'with no conversation open, ⌘P is the browser\'s own (the app makes nothing)')
  await t.keyboard.press('j')
  await t.keyboard.press('Enter')
  await t.frameLocator('iframe.m-frame').locator('text=Visible text of the message.').waitFor()
  await t.keyboard.press(`${MOD}+p`)
  ok(await t.evaluate(() => window.__printed) === 1, '⌘P on the open conversation prints it')
  const box = await t.evaluate(() => {
    const b = document.querySelector('.mh-print')
    const tags = new Set([...b.querySelectorAll('*')].map((n) => n.tagName))
    return { text: b.textContent, tags: [...tags], attrs: [...b.querySelectorAll('*')].flatMap((n) => [...n.attributes].map((a) => a.name)) }
  })
  ok(box.text.includes('Visible text of the message.') && box.text.includes('The last line.'), 'the box holds the message\'s words')
  ok(box.text.includes('<img src=x onerror=window.PWNED=20>'), 'and its hostile subject, as text')
  ok(box.tags.every((x) => ['H1', 'P', 'ARTICLE', 'DL', 'DT', 'DD', 'DIV'].includes(x)) && box.attrs.every((a) => a === 'class'), `made only of the app's own elements, with no attribute but class (${box.tags})`)
  ok(/Attachments/.test(box.text) || !(await t.evaluate(() => window.bento.doc.folders[0].messages[0]?.sum.att)), 'attachment names, when there are any')
  ok(!(await t.locator('.mh-print').isVisible()), 'on screen the box is never seen')
  await t.emulateMedia({ media: 'print' })
  const printed = await t.evaluate(() => ({
    box: document.querySelector('.mh-print').getBoundingClientRect().height,
    bar: document.querySelector('.m-bar').getBoundingClientRect().height,
    app: document.querySelector('#app')?.getBoundingClientRect().height ?? 0,
    frames: document.querySelector('.mh-print').querySelectorAll('iframe').length,
  }))
  ok(printed.box > 100 && printed.bar === 0 && printed.app === 0 && printed.frames === 0, `in print, the box is all there is: no bar, no app, no frame (${JSON.stringify(printed)})`)
  await t.emulateMedia({ media: 'screen' })
  await t.evaluate(() => dispatchEvent(new Event('afterprint')))
  ok(await t.locator('.mh-print').count() === 0, 'after printing the box is gone')
  await t.locator('.mv-toolbar button[aria-label="More"]').click()
  await t.locator('.mv-menu-item', { hasText: 'Print' }).click()
  ok(await t.evaluate(() => window.__printed) === 2, 'Print… in the More menu prints too')
  await t.waitForTimeout(300)
  ok(await t.evaluate(() => typeof window.PWNED) === 'undefined', 'nothing in the message ran')
  const sheet = await t.evaluate(() => { const c = window.bento.commands.get('mail.print'); return c && c.shown === '⌘P' })
  ok(sheet, 'Print is a command with its key, so the shortcut sheet lists it')
  await t.keyboard.press('/')
  await t.keyboard.type('x')
  await t.keyboard.press(`${MOD}+p`)
  ok(await t.evaluate(() => window.__printed) === 3, 'it works from the search field too, as long as a conversation is open')

  } catch (e) { ok(false, `the walk stopped: ${String(e.message).split('\n')[0]}`) }
  ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
