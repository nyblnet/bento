// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail: the Files view and saved searches, driven by hand in the built
// single file (Chromium).
//
//   npm run build:single --prefix mail && node scripts/test-mail-files-browser.mjs
//
//   1. FILES. The starter mailbox lists its one attachment; a generated
//      mailbox lists every attachment outside Trash and Spam, newest first;
//      the name filter and the kind chips narrow it; j and Enter (real key
//      presses) open the conversation AT the message that carried the file;
//      d and the Save button download exactly the bytes of the MIME part.
//   2. HOSTILE NAMES are text: a right-to-left override, markup and a
//      600-character name show as text, with no element made from them, and
//      cut to the row's width.
//   3. 5,000 MESSAGES are read in slices: progress shows, the page keeps
//      answering (the longest stall is measured), and the full list arrives.
//   4. SAVED SEARCHES. Save search from the search field, by keyboard; it
//      shows under Searches with its unread count, runs on a click, survives
//      serialize() and loadDoc(), and undo takes it back.
//   4b. Leaving Files by keyboard: Esc, or Enter on a focused sidebar folder.
//   5. A phone-width window reaches Files from the folders pane with no
//      sideways scroll, and the dark theme really paints the rows dark.
//
// Every request is aborted and recorded; any is a failure.

import { buildMessage, summarize, parseMessage } from '../mail/src/mime.ts'
import { readFileSync } from 'node:fs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)

const T0 = Date.UTC(2026, 10, 30, 12, 0, 0)
const HOUR = 3600_000
const enc = (s) => new TextEncoder().encode(s)
const RLO = 'invoice\u202Efdp.exe'
const MARKUP = '<img src=x onerror="window.PWNED=1">.png'
const LONG = `${'very-long-name-'.repeat(40)}end.pdf`
function stored(id, at, files, { subject = `About ${id}`, thread, seen = true, from = `${id}@example.org`, name = `Sender ${id}` } = {}) {
  const raw = buildMessage({
    from: { name, addr: from }, to: [{ name: '', addr: 'you@example.com' }],
    subject, text: `Body of ${id}.\n`, date: at, messageId: `${id}@example.org`,
    inReplyTo: thread, references: thread ? [thread] : undefined,
    attachments: files.length ? files.map(([filename, type, bytes]) => ({ filename, type, bytes })) : undefined,
  })
  return { id, raw, sum: summarize(raw), flags: seen ? { seen: true } : {}, labels: [], added: at }
}
// a conversation of two: the attachment is on the FIRST message, so opening
// "at the message" is not the same as opening the newest one
const BIN = new Uint8Array(256).map((_, i) => i)
const mailbox = () => ({
  inbox: [
    stored('q1', T0 - 5 * HOUR, [['quarterly-report.pdf', 'application/pdf', BIN]], { subject: 'Quarter' }),
    stored('q2', T0 - 1 * HOUR, [], { subject: 'Re: Quarter', thread: 'q1@example.org' }),
    stored('ph', T0 - 2 * HOUR, [['beach.jpg', 'image/jpeg', enc('JPEGDATA')], ['budget.xlsx', 'application/octet-stream', enc('XLSX')]], { seen: false }),
    stored('ev', T0 - 3 * HOUR, [[RLO, 'image/jpeg', enc('MZ')], [MARKUP, 'image/png', enc('PNG')], [LONG, 'application/pdf', enc('LONG')]]),
    stored('nf', T0 - 4 * HOUR, []),
  ],
  trash: [stored('tr', T0, [['deleted.pdf', 'application/pdf', enc('DEL')]])],
})

async function loadBox(p, box) {
  await p.evaluate((box) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    for (const [role, list] of Object.entries(box)) d.folders.find((f) => f.role === role).messages.push(...list)
    window.bento.loadDoc(JSON.stringify(d))
  }, box)
}
const names = (p) => p.$$eval('.mvf-row .mvf-name', (n) => n.map((x) => x.textContent))
const filesDone = (p) => p.waitForFunction(() => { const s = document.querySelector('.mvf-status'); return s && s.hidden && document.querySelector('.mvf')?.hidden === false })

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
const requests = [], errors = []
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  const p = await context.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))

  H('the starter mailbox')
  await p.keyboard.press('Shift+F')
  const shown = await filesDone(p).then(() => true, () => false)
  ok(shown, 'Shift+F opens the Files view')
  if (!shown) throw new Error('no Files view: the rows after this one cannot run')
  ok(JSON.stringify(await names(p)) === JSON.stringify(['thursday-notes.txt']), `Shift+F opens Files, with the starter's one attachment (${JSON.stringify(await names(p))})`)
  ok(await p.locator('.mvf-side[aria-current="true"]').count() === 1, 'and Files is the current entry in the sidebar')
  const sheet = await p.evaluate(() => window.bento.commands.all().filter((c) => ['mail.files', 'mail.files-save'].includes(c.id)).map((c) => c.keys?.join()))
  ok(JSON.stringify(sheet) === JSON.stringify(['F', 'd']), `its keys are commands, so the ? sheet lists them (${sheet})`)

  H('a generated mailbox')
  const box = mailbox()
  await loadBox(p, box)
  await filesDone(p)
  const listed = await names(p)
  const want = ['beach.jpg', 'budget.xlsx', 'invoice_fdp.exe', '_img src=x onerror=_window.PWNED=1__.png', null, 'quarterly-report.pdf']
  ok(listed.length === 6 && want.every((w, i) => w === null || listed[i] === w), `every attachment outside Trash, newest message first (${JSON.stringify(listed)})`)
  ok(!listed.includes('deleted.pdf'), 'the one in Trash is not listed')
  ok(/^very-long-name-.*\.pdf$/.test(listed[4]) && listed[4].length === 120, `a 600-character name is cut to 120 and keeps .pdf (${listed[4].length})`)
  ok(await p.locator('.mvf-list img, .mvf-list [onerror]').count() === 0 && await p.evaluate(() => typeof window.PWNED) === 'undefined', 'a name with markup made no element and ran nothing')
  ok(!listed.join('').match(/[\u202A-\u202E\u2066-\u2069]/), 'no bidirectional control reached the screen: the override shows as _')
  const geom = await p.evaluate(() => {
    const n = [...document.querySelectorAll('.mvf-row .mvf-name')].find((x) => x.textContent.startsWith('very-long'))
    const row = n.closest('.mvf-row').getBoundingClientRect(), pane = document.querySelector('.mv-list').getBoundingClientRect()
    return { clipped: n.scrollWidth > n.clientWidth, inside: row.right <= pane.right + 1 && n.getBoundingClientRect().right <= row.right }
  })
  ok(geom.clipped && geom.inside, `and the long one is truncated inside its row (${JSON.stringify(geom)})`)
  const kinds = await p.$$eval('.mvf-row .mvf-ico', (n) => n.map((x) => x.className.replace(/.*mvf-k-/, '')))
  ok(JSON.stringify(kinds) === JSON.stringify(['image', 'sheet', 'other', 'image', 'pdf', 'pdf']), `a type icon by extension: the .exe is not an image whatever it claims (${kinds})`)

  H('the filter')
  await p.keyboard.press('/')
  ok(await p.evaluate(() => document.activeElement?.classList.contains('mvf-filter')), '/ focuses the filter')
  await p.keyboard.type('REPORT')
  await p.waitForTimeout(250)
  ok(JSON.stringify(await names(p)) === JSON.stringify(['quarterly-report.pdf']), 'a name substring, any case')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(50)
  ok((await names(p)).length === 6, 'Esc clears it')
  await p.click('.mvf-chip[data-kind="pdf"]')
  const pdfs = await names(p)
  ok(pdfs.length === 2 && pdfs.every((n) => n.endsWith('.pdf')), `the PDFs chip (${JSON.stringify(pdfs)})`)
  await p.click('.mvf-chip[data-kind="image"]')
  ok(JSON.stringify(await names(p)) === JSON.stringify(['beach.jpg', '_img src=x onerror=_window.PWNED=1__.png']), 'the Images chip')
  await p.click('.mvf-chip[data-kind="all"]')
  ok((await names(p)).length === 6, 'All again')

  H('Enter opens the conversation at that message')
  await p.locator('.mvf-list').focus()
  for (let i = 0; i < 5; i++) await p.keyboard.press('j')
  const cur = await p.$eval('.mvf-row.mv-cursor .mvf-name', (n) => n.textContent)
  ok(cur === 'quarterly-report.pdf', `j moves the cursor (${cur})`)
  await p.keyboard.press('Enter')
  await p.waitForSelector('.mv-msg')
  const opened = await p.evaluate(() => ({
    ids: [...document.querySelectorAll('.mv-msg')].map((n) => n.dataset.id),
    focus: document.querySelector('.mv-msg.mv-msg-focus')?.dataset.id,
    open: document.querySelector('.mv-msg[data-id="q1"]')?.dataset.open,
    subject: document.querySelector('.mv-subject')?.textContent,
  }))
  ok(JSON.stringify(opened.ids) === '["q1","q2"]' && opened.focus === 'q1' && opened.open === 'true',
    `the conversation of two opens, with the FIRST message (the one with the file) open and focused (${JSON.stringify(opened)})`)
  ok(await p.locator('.mvf').isVisible(), 'and Files stays in the list pane')
  await p.keyboard.press('Escape')
  ok(await p.locator('.mv-msg').count() === 0 && await p.locator('.mvf-row').count() === 6, 'Esc closes the conversation, back in Files')

  H('save downloads exactly the bytes of the MIME part')
  const part = parseMessage(box.inbox[0].raw).attachments[0]
  const [dl] = await Promise.all([p.waitForEvent('download'), p.keyboard.press('d')])
  const got = readFileSync(await dl.path())
  ok(dl.suggestedFilename() === 'quarterly-report.pdf' && Buffer.compare(got, Buffer.from(part.bytes)) === 0 && got.length === 256,
    `d saves the file under the cursor: its name, and all 256 bytes as the part holds them (${dl.suggestedFilename()}, ${got.length})`)
  const evPart = parseMessage(box.inbox[3].raw).attachments[0]
  const [dl2] = await Promise.all([p.waitForEvent('download'), p.locator('.mvf-row', { hasText: 'invoice_fdp.exe' }).locator('.mvf-save').click()])
  ok(dl2.suggestedFilename() === 'invoice_fdp.exe' && Buffer.compare(readFileSync(await dl2.path()), Buffer.from(evPart.bytes)) === 0,
    `the Save button: the safe name, never the reversed one, and the right bytes (${dl2.suggestedFilename()})`)
  ok(await p.locator('.mv-msg').count() === 0, 'saving opens nothing')

  H('back in Files, the mail keys have nothing to act on')
  {
    const where = () => p.evaluate(() => JSON.stringify(JSON.parse(window.bento.serialize()).folders.map((f) => [f.role ?? f.name, f.messages.map((m) => m.id)])))
    const before = await where()
    await p.evaluate(() => document.activeElement?.blur())
    for (const k of ['e', '#', 's', 'j', 'e']) await p.keyboard.press(k)
    ok(await where() === before && await p.locator('.mvf').isVisible(), `e, #, s after opening a file and going back: no conversation in the hidden list moved (${await where()})`)
    // archiving the conversation opened from Files goes back to Files, not on into the hidden list
    await p.locator('.mvf-row', { hasText: 'beach.jpg' }).click()
    await p.waitForSelector('.mv-subject')
    await p.keyboard.press('e')
    const now = await p.evaluate(() => JSON.parse(window.bento.serialize()).folders.find((f) => f.messages.some((m) => m.id === 'ph')).role)
    ok(now === 'archive' && await p.locator('.mvf').isVisible() && !(await p.locator('.mv-subject').isVisible()), `e on a conversation opened from Files archives it and closes it (${now})`)
    // as it was: the archive, then the read mark opening it left
    await p.keyboard.press('ControlOrMeta+z')
    await p.keyboard.press('ControlOrMeta+z')
  }

  H('leaving Files by keyboard')
  // Enter on a focused sidebar folder presses that folder: Files' own Enter
  // (open the file under the cursor) must not take it
  await p.locator('.mv-side-item[data-role="sent"]').focus()
  await p.keyboard.press('Enter')
  await p.waitForTimeout(100)
  ok(await p.locator('.mvf').isHidden() && await p.locator('.mv-msg').count() === 0 && await p.locator('.mv-side-item[data-role="sent"][aria-current="true"]').count() === 1,
    'Enter on a focused sidebar folder goes to that folder, and opens no file\'s conversation')
  await p.keyboard.press('Shift+F')
  await filesDone(p)
  await p.locator('.mvf-list').focus()
  await p.keyboard.press('Escape')
  ok(await p.locator('.mvf').isHidden() && await p.locator('.mv-search-input').isVisible() && await p.locator('.mvf-side[aria-current="true"]').count() === 0,
    'Esc with no filter and no conversation open leaves Files for the folder')

  H('saved searches')
  await p.click('.mv-side-item[data-role="inbox"]')
  ok(await p.locator('.mvf').isHidden() && await p.locator('.mv-search-input').isVisible(), 'a folder leaves Files')
  ok(await p.locator('.mvs-save').isHidden(), 'Save search is not offered with no search')
  await p.keyboard.press('/')
  await p.keyboard.type('has:attachment')
  await p.keyboard.press('Enter')
  await p.waitForSelector('.mvs-save:not([hidden])')
  await p.locator('.mv-search-input').focus()
  await p.keyboard.press('Tab')
  ok(await p.evaluate(() => document.activeElement?.classList.contains('mvs-save')), 'Tab from the search field reaches Save search')
  await p.keyboard.press('Enter')
  await p.waitForSelector('.mvs-dialog')
  await p.keyboard.press('ControlOrMeta+a')
  await p.keyboard.type('With files')
  await p.keyboard.press('Enter')
  await p.waitForSelector('.mvs-item')
  const item = await p.evaluate(() => { const b = document.querySelector('.mvs-item'); return { name: b.querySelector('.mv-side-name').textContent, count: b.querySelector('.mv-side-count')?.textContent, current: b.getAttribute('aria-current') } })
  ok(item.name === 'With files' && item.count === '1' && item.current === 'true', `it shows under Searches, current, with its unread count (${JSON.stringify(item)})`)
  ok(await p.evaluate(() => window.bento.store.undoLabel) === 'Save search', 'a named commit')
  await p.click('.mv-side-item[data-role="inbox"]')
  await p.click('.mvs-item')
  ok(await p.inputValue('.mv-search-input') === 'has:attachment' && await p.locator('.mv-row').count() === 3, `a click runs it (${await p.locator('.mv-row').count()} conversations)`)
  // mark the unread one read: the count follows
  await p.evaluate(() => { const id = 'ph'; window.bento.store.commit((d) => { for (const f of d.folders) for (const m of f.messages) if (m.id === id) m.flags.seen = true }, 'read') })
  ok(await p.locator('.mvs-item .mv-side-count').count() === 0, 'its count is live: reading the unread one clears it')
  const saved = await p.evaluate(() => window.bento.serialize())
  ok(JSON.parse(saved).views?.[0]?.name === 'With files' && JSON.parse(saved).views[0].query === 'has:attachment', 'it is in the file (serialize)')
  await p.evaluate(() => { const d = JSON.parse(window.bento.serialize()); d.views = []; window.bento.loadDoc(JSON.stringify(d)) })
  ok(await p.locator('.mvs-item').count() === 0, 'a document without it shows none')
  await p.evaluate((s) => window.bento.loadDoc(s), saved)
  ok(await p.locator('.mvs-item').count() === 1 && await p.locator('.mvs-item .mv-side-name').textContent() === 'With files', 'and it is back after loadDoc of the saved text')
  await p.locator('.mvs-item').locator('xpath=..').locator('.mv-side-edit').click()
  await p.waitForSelector('.mvs-dialog')
  await p.fill('.mvs-dialog .mvs-name', 'Attachments')
  await p.fill('.mvs-dialog .mvs-query', 'has:attachment is:unread')
  await p.keyboard.press('Enter')
  ok(await p.locator('.mvs-item .mv-side-name').textContent() === 'Attachments' && await p.evaluate(() => window.bento.store.undoLabel) === 'Edit saved search', 'edit renames it and changes its query, as one named step')
  await p.locator('.mvs-item').locator('xpath=..').locator('.mv-side-edit').click()
  await p.click('.mvs-dialog .mv-danger')
  ok(await p.locator('.mvs-item').count() === 0, 'delete removes it')
  await p.keyboard.press('ControlOrMeta+z')
  ok(await p.locator('.mvs-item').count() === 1, 'and undo brings it back')

  H('5,000 messages')
  const big = { inbox: [] }
  for (let i = 0; i < 5000; i++) {
    const files = i % 3 === 0 ? [[`file-${i}.${['pdf', 'png', 'docx', 'csv', 'bin'][i % 5]}`, 'application/octet-stream', enc(`data ${i} `.repeat(40))]] : []
    big.inbox.push(stored(`g${i}`, T0 - i * 60_000, files))
  }
  await p.click('.mv-side-item[data-role="inbox"]')
  await loadBox(p, big)
  await p.evaluate(() => {
    window.__gaps = { max: 0, last: performance.now(), on: true }
    const tick = () => { const now = performance.now(); window.__gaps.max = Math.max(window.__gaps.max, now - window.__gaps.last); window.__gaps.last = now; if (window.__gaps.on) setTimeout(tick, 4) }
    setTimeout(tick, 4)
  })
  const t0 = Date.now()
  await p.keyboard.press('Shift+F')
  const progress = await p.locator('.mvf-status').isVisible() ? await p.locator('.mvf-status-text').textContent() : ''
  await p.waitForFunction(() => document.querySelector('.mvf-status')?.hidden, null, { timeout: 60_000 })
  const took = Date.now() - t0
  const gap = await p.evaluate(() => { window.__gaps.on = false; return Math.round(window.__gaps.max) })
  ok(/Reading attachments: [\d,]+ of 1,667 messages/.test(progress), `progress shows while it reads (${JSON.stringify(progress)})`)
  ok(gap < 250, `the page keeps answering: the longest stall was ${gap} ms (bound 250), all read in ${took} ms`)
  ok(await p.locator('.mv-list-count').filter({ visible: true }).textContent() === '1,667 files' && await p.locator('.mvf-row').count() === 200,
    'all 1,667 files are listed, a window of 200 drawn')
  await p.locator('.mvf-list').evaluate((n) => { n.scrollTop = n.scrollHeight })
  await p.waitForFunction(() => document.querySelectorAll('.mvf-row').length > 200)
  ok(true, 'scrolling to the end draws more')

  H('phone width and the dark theme')
  const phone = await context.newPage()
  phone.setDefaultTimeout(8000)
  phone.on('pageerror', (e) => errors.push(e.message))
  await phone.setViewportSize({ width: 390, height: 800 })
  await phone.emulateMedia({ colorScheme: 'dark' })
  await phone.goto(SHELL)
  await phone.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))
  await loadBox(phone, mailbox())
  await phone.click('.mv-list .mv-list-head .mv-narrow-only')
  await phone.click('.mvf-side')
  await filesDone(phone)
  const ph = await phone.evaluate(() => ({
    rows: document.querySelectorAll('.mvf-row').length,
    visible: !!document.querySelector('.mvf-row')?.getClientRects().length,
    sideways: document.documentElement.scrollWidth - innerWidth,
    save: (() => { const r = document.querySelector('.mvf-save').getBoundingClientRect(); return r.right <= innerWidth && r.width >= 30 })(),
    bg: getComputedStyle(document.querySelector('.mvf-list').closest('.mv-list')).backgroundColor,
    ink: getComputedStyle(document.querySelector('.mvf-name')).color,
  }))
  const lum = (c) => { const [r, g, b] = c.match(/\d+/g).map(Number); return (r + g + b) / 3 }
  ok(ph.rows === 6 && ph.visible && ph.sideways <= 0 && ph.save, `at 390 px Files is reached from the folders pane, with no sideways scroll and Save on screen (${JSON.stringify(ph)})`)
  ok(lum(ph.bg) < 60 && lum(ph.ink) > 180, `the dark theme paints the list dark and the names light (${ph.bg}, ${ph.ink})`)
  await phone.click('.mvf-row >> nth=0')
  ok(await phone.evaluate(() => document.querySelector('.mv').dataset.pane) === 'reader' && await phone.locator('.mv-msg').count() >= 1, 'a tap opens the conversation in the reader pane')
  await phone.close()

  await p.waitForTimeout(200)
  ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests.slice(0, 3))})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} catch (e) {
  ok(false, `the rig ran to its end (${e.message.split('\n')[0]})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
