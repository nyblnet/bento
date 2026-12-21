// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail: leaving Gmail with your labels, in the built shell.
//
//   npm run build:single --prefix mail && node scripts/test-mail-takeout-browser.mjs
//
// A generated Google Takeout-shaped .mbox (Gmail's X-GM-THRID and
// X-Gmail-Labels on every message) is given to the import button:
//   - before anything is added, a dialog says what it holds (messages,
//     labels, starred, unread), and Esc adds nothing;
//   - Enter on Import adds it: the labels appear in the sidebar with their
//     unread counts, a starred message is starred, an unread one unread,
//     archived mail is in Archive, spam in an added Spam folder;
//   - a label named with markup is shown as its text, and nothing is requested;
//   - importing the same file again adds nothing;
//   - one undo (⌘Z, named "Import from Gmail") takes the whole import back;
//   - an ordinary .eml still imports straight to the inbox with no question.
// And a file the mailbox cannot hold whole (capacity.ts), with the limit
// lowered for the test: the page is started with `window.__bentoMailLimit`
// set by an init script, a hook the app reads only to LOWER its limit
// (capacity.ts limitInForce). Then:
//   - a Takeout file bigger than the limit asks first and says how many of
//     how many will be imported, the newest first; a message nested past the
//     cap is counted as skipped; Import adds exactly those, the newest;
//   - the bar says the file is nearly full, and Save then succeeds (a
//     download, no picker) with a file within the limit;
//   - a plain .mbox past the limit asks too, and Esc adds nothing;
//   - when no new message fits, a dialog says nothing was imported.
// The rules themselves (the label list, precedence, caps, streaming, dedup,
// the estimator) are in test-mail-takeout.ts, test-mail-import-limits.ts and
// test-mail-mime.ts (fast).
import { buildMessage } from '../mail/src/mime.ts'
import { readFileSync } from 'node:fs'
import { docCost, savedChars, IMPORT_SLACK } from '../mail/src/capacity.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const T0 = Date.UTC(2026, 10, 30, 12, 0, 0)
const gmailMsg = (mid, labels, thr, at = T0) => `X-GM-THRID: ${thr}\r\nX-Gmail-Labels: ${labels}\r\n` + buildMessage({
  from: { name: 'Ana', addr: 'ana@example.org' }, to: [{ name: '', addr: 'you@example.com' }],
  subject: `About ${mid}`, text: `Body of ${mid}.\n`, date: at, messageId: mid,
})
const TAKEOUT = [
  gmailMsg('in1@g', 'Inbox,Opened,Category Promotions,Work/Projects', '100'),
  gmailMsg('in2@g', 'Inbox,Unread,Important,Work/Projects,"Travel, 2026"', '101'),
  gmailMsg('star@g', 'Starred,Opened,Receipts', '102'),
  gmailMsg('arch@g', 'Opened,Category Updates,Receipts', '103'),
  gmailMsg('sent@g', 'Sent,Opened,Work/Projects', '100', T0 + 3600_000),   // a reply with no References
  gmailMsg('spam@g', 'Spam,Unread', '106'),
  gmailMsg('evil@g', 'Inbox,Unread,"<img src=https://evil.example/x onerror=alert(1)>"', '107'),
]
const mbox = TAKEOUT.map((m) => `From 1@xxx Mon Nov 30 12:00:00 +0000 2026\r\n${m}\r\n`).join('')
const FILE = { name: 'All mail Including Spam and Trash.mbox', mimeType: 'application/mbox', buffer: Buffer.from(mbox, 'latin1') }

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const requests = [], errors = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  const p = await context.newPage()
  p.setDefaultTimeout(5000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  // an empty mailbox with the new file's folders (no Spam folder)
  await p.evaluate(() => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    d.folders = d.folders.filter((f) => f.role !== 'spam')
    d.labels = []
    window.bento.loadDoc(JSON.stringify(d))
  })
  const total = () => p.evaluate(() => window.bento.doc.folders.reduce((a, f) => a + f.messages.length, 0))
  const toast = () => p.locator('.m-toast').textContent()

  // ── the question, and Esc
  await p.setInputFiles('.mv-file', FILE)
  const asked = await p.locator('.mv-takeout').waitFor().then(() => true, () => false)
  ok(asked, 'a Takeout file opens a question before anything is added')
  if (!asked) throw new Error(`no question; the file now holds ${await total()} messages`)
  const sum = await p.locator('.mv-takeout .mv-takeout-sum').textContent()
  ok(sum === '7 messages, 4 labels, 1 starred, 3 unread', `a Takeout file says what it holds before anything is added (${JSON.stringify(sum)})`)
  ok(await total() === 0, 'and nothing is in the file yet')
  ok(await p.locator('.mv-progress').isHidden(), 'the reading progress (and its Cancel, which no longer does anything) is gone while it asks')
  await p.keyboard.press('Escape')
  await p.locator('.mv-takeout').waitFor({ state: 'detached' })
  ok(await total() === 0 && /cancelled/i.test(await toast()), 'Esc closes it and adds nothing')

  // ── Import, by keyboard
  await p.setInputFiles('.mv-file', FILE)
  await p.locator('.mv-takeout').waitFor()
  const focused = await p.evaluate(() => document.activeElement?.textContent)
  ok(focused === 'Import', `Import has the focus (${JSON.stringify(focused)})`)
  await p.keyboard.press('Enter')
  await p.locator('.mv-takeout').waitFor({ state: 'detached' })
  await p.waitForFunction(() => window.bento.doc.folders.reduce((a, f) => a + f.messages.length, 0) === 7)
  ok(true, 'Enter on Import adds all seven messages')

  const side = await p.evaluate(() => Array.from(document.querySelectorAll('.mv-side-item[data-label]')).map((b) =>
    [b.querySelector('.mv-side-name')?.textContent, b.querySelector('.mv-side-count')?.textContent ?? '']))
  const want = [['Receipts', ''], ['Travel, 2026', '1'], ['Work/Projects', '1'], ['<img src=https://evil.example/x onerror=alert(1)>', '1']]
  const sorted = (l) => [...l].sort((a, b) => (a[0] < b[0] ? -1 : 1))
  ok(JSON.stringify(sorted(side)) === JSON.stringify(sorted(want)), `the labels are in the sidebar with their unread counts (${JSON.stringify(side)})`)
  ok(await p.evaluate(() => document.querySelectorAll('.mv-side img, .mv-side [onerror]').length) === 0, 'a label named with markup is text: no element is made from it')
  ok(!side.some(([n]) => /Important|Opened|Category|Starred|Unread/.test(n)), 'Gmail\'s system labels are not labels here')

  const inboxRows = await p.evaluate(() => Array.from(document.querySelectorAll('.mv-row')).map((r) => [r.querySelector('.mv-row-subject')?.textContent.replace('About ', ''), r.classList.contains('mv-unread'), r.querySelector('.mv-row-n')?.textContent ?? '1']))
  ok(JSON.stringify(inboxRows.map((r) => r[0]).sort()) === JSON.stringify(['evil@g', 'in1@g', 'in2@g']), `the inbox holds Gmail's inbox mail (${JSON.stringify(inboxRows)})`)
  ok(inboxRows.find((r) => r[0] === 'in2@g')?.[1] === true && inboxRows.find((r) => r[0] === 'in1@g')?.[1] === false,
    'the Unread message is unread; the Opened one is read')

  await p.click('.mv-side-item[data-role="archive"]')
  await p.locator('.mv-row', { hasText: 'About star@g' }).waitFor()
  const arch = await p.evaluate(() => Array.from(document.querySelectorAll('.mv-row')).map((r) => [r.querySelector('.mv-row-subject')?.textContent.replace('About ', ''), r.querySelector('.mv-star')?.getAttribute('aria-pressed')]))
  ok(JSON.stringify(arch.map((r) => r[0]).sort()) === JSON.stringify(['arch@g', 'star@g']), `archived mail (no Inbox) is in Archive (${JSON.stringify(arch)})`)
  ok(arch.find((r) => r[0] === 'star@g')?.[1] === 'true' && arch.find((r) => r[0] === 'arch@g')?.[1] === 'false', 'the starred message is starred')
  ok(await p.locator('.mv-side-item[data-role="spam"]').count() === 1, 'a Spam folder was added for the spam')

  ok(inboxRows.find((r) => r[0] === 'in1@g')?.[2] === '2', 'a sent reply with no References is in its Gmail conversation (two messages, by Gmail\'s thread id)')

  // ── again: nothing added
  await p.setInputFiles('.mv-file', FILE)
  await p.waitForFunction(() => /skipped/.test(document.querySelector('.m-toast')?.textContent ?? ''))
  ok(await total() === 7 && await p.locator('.mv-takeout').count() === 0, `importing the same file again adds nothing and asks nothing (${await toast()})`)

  // ── one undo takes it all back
  const tip = await p.evaluate(() => document.querySelector('.m-bar [aria-label^="Undo"], .m-bar [title^="Undo"]')?.getAttribute('title') ?? document.querySelector('.m-bar [aria-label^="Undo"]')?.getAttribute('aria-label'))
  ok(/Import from Gmail/.test(tip ?? ''), `the undo step is named (${JSON.stringify(tip)})`)
  await p.locator('body').click({ position: { x: 640, y: 5 } }).catch(() => {})
  await p.keyboard.press('ControlOrMeta+z')
  await p.waitForFunction(() => window.bento.doc.folders.reduce((a, f) => a + f.messages.length, 0) === 0)
  const after = await p.evaluate(() => [window.bento.doc.labels.length, document.querySelectorAll('.mv-side-item[data-label]').length, window.bento.doc.folders.some((f) => f.role === 'spam')])
  ok(JSON.stringify(after) === '[0,0,false]', `one undo removes the messages, the labels and the added Spam folder (${JSON.stringify(after)})`)

  // ── an ordinary .eml: straight in, no question
  const eml = buildMessage({ from: { name: '', addr: 'e@example.org' }, to: [{ name: '', addr: 'you@example.com' }], subject: 'Plain eml', text: 'x\n', date: T0, messageId: 'eml@x' })
  await p.click('.mv-side-item[data-role="inbox"]')
  await p.setInputFiles('.mv-file', { name: 'one.eml', mimeType: 'message/rfc822', buffer: Buffer.from(eml, 'latin1') })
  await p.locator('.mv-row', { hasText: 'Plain eml' }).waitFor()
  ok(await p.locator('.mv-takeout').count() === 0 && await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'inbox').messages.length) === 1,
    'an .eml goes to the inbox with no question')

  // ── a file bigger than the (lowered) limit
  const big = (i, at) => `X-GM-THRID: ${5000 + i}\r\nX-Gmail-Labels: Inbox,Opened\r\n` + buildMessage({
    from: { name: 'Big', addr: 'big@example.org' }, to: [{ name: '', addr: 'you@example.com' }],
    subject: `Big ${i}`, text: `Long letter ${i}. `.repeat(3000), date: at, messageId: `big${i}@g`,
  })
  // 80 messages of about 60 KB, written in a shuffled date order
  const order = Array.from({ length: 80 }, (_, i) => (i * 17) % 80)
  let deep = 'Content-Type: text/plain\r\n\r\ninner\r\n'
  for (let d = 0; d < 30; d++) deep = `Content-Type: multipart/mixed; boundary="b${d}"\r\n\r\n--b${d}\r\n${deep}--b${d}--\r\n`
  const deepMsg = `X-Gmail-Labels: Inbox\r\nFrom: a@x\r\nSubject: deep\r\nMessage-ID: <deep@g>\r\n${deep}`
  const bigMbox = [...order.map((i) => big(i, T0 + i * 86400_000)), deepMsg].map((m) => `From 1@xxx Mon Nov 30 12:00:00 +0000 2026\r\n${m}\r\n`).join('')
  const empty = await p.evaluate(() => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    d.labels = []
    return JSON.stringify(d)
  })
  const LIMIT = savedChars(docCost(JSON.parse(empty)), false) + IMPORT_SLACK + 3_000_000
  const q = await context.newPage()
  q.setDefaultTimeout(10000)
  q.on('pageerror', (e) => errors.push(e.message))
  const downloads = []
  q.on('download', (d) => downloads.push(d))
  await q.addInitScript((limit) => {
    window.__bentoMailLimit = limit
    delete window.showSaveFilePicker; delete Window.prototype.showSaveFilePicker
  }, LIMIT)
  await q.goto(SHELL)
  await q.waitForFunction(() => window.bento?.doc)
  await q.evaluate((json) => window.bento.loadDoc(json), empty)
  const count2 = () => q.evaluate(() => window.bento.doc.folders.reduce((a, f) => a + f.messages.length, 0))
  await q.setInputFiles('.mv-file', { name: 'All mail Including Spam and Trash.mbox', mimeType: 'application/mbox', buffer: Buffer.from(bigMbox, 'latin1') })
  await q.locator('.mv-takeout').waitFor()
  const room = await q.locator('.mv-takeout .mv-import-room').textContent().catch(() => '')
  const m = /about ([\d,]+) more messages before it is too big to save\. ([\d,]+) of ([\d,]+) will be imported, the newest first; the rest are left out\./.exec(room ?? '')
  const keptN = m ? Number(m[2].replace(/,/g, '')) : -1
  ok(!!m && m[3] === '80' && keptN > 5 && keptN < 80 && m[1] === m[2], `a Takeout file past the limit says how many of how many come in, the newest first (${JSON.stringify(room)})`)
  const rej = await q.locator('.mv-takeout .mv-import-rejected').textContent().catch(() => '')
  ok(rej === '1 messages were too large or malformed and were skipped.', `a message nested past the cap is counted as skipped (${JSON.stringify(rej)})`)
  const sum2 = await q.locator('.mv-takeout .mv-takeout-sum').textContent()
  ok(sum2.startsWith(`${keptN} messages,`), `the summary counts what comes in (${JSON.stringify(sum2)})`)
  await q.keyboard.press('Enter')
  await q.locator('.mv-takeout').waitFor({ state: 'detached' })
  await q.waitForFunction((n) => window.bento.doc.folders.reduce((a, f) => a + f.messages.length, 0) === n, keptN)
  const kept = await q.evaluate(() => window.bento.doc.folders.flatMap((f) => f.messages).map((x) => Number(x.sum.msgid.replace(/\D/g, ''))).sort((a, b) => a - b))
  ok(JSON.stringify(kept) === JSON.stringify(Array.from({ length: keptN }, (_, i) => 80 - keptN + i)), `Import adds exactly the ${keptN} newest (${JSON.stringify(kept)})`)
  const bar = await q.evaluate(() => { const a = document.querySelector('.m-alert'); return a && !a.hidden ? a.textContent : '' })
  ok(/nearly as big as a file can be/.test(bar), `the bar says the file is nearly full (${JSON.stringify(bar)})`)

  await q.evaluate(() => window.bento.save())
  await q.waitForFunction(() => !window.bento.store.dirty).catch(() => {})
  const saved = downloads.length ? readFileSync(await downloads[0].path(), 'utf8') : ''
  ok(downloads.length === 1 && !(await q.evaluate(() => window.bento.store.dirty)), 'Save then succeeds: the file is written and the document is saved')
  ok(saved.length > 0 && saved.length <= LIMIT && kept.every((i) => saved.includes(`big${i}@g`)), `the saved file (${saved.length.toLocaleString()} chars) is within the limit (${LIMIT.toLocaleString()}) and holds every message`)
  const est = savedChars(docCost(JSON.parse(await q.evaluate(() => window.bento.serialize()))), false)
  ok(est >= saved.length && est - saved.length < 1_048_576, `the estimate (${est.toLocaleString()}) is above the real file by less than the shell bound`)

  // a plain .mbox past what is left: asks, and Esc adds nothing
  const n0 = await count2()
  const plain = (i) => buildMessage({ from: { name: '', addr: 'p@example.org' }, to: [{ name: '', addr: 'you@example.com' }], subject: `Plain ${i}`, text: `Words ${i}. `.repeat(800), date: T0 + i * 1000, messageId: `plain${i}@x` })
  const plainMbox = Array.from({ length: 30 }, (_, i) => `From 1@xxx Mon Nov 30 12:00:00 +0000 2026\r\n${plain(i)}\r\n`).join('')
  await q.setInputFiles('.mv-file', { name: 'other.mbox', mimeType: 'application/mbox', buffer: Buffer.from(plainMbox, 'latin1') })
  await q.locator('.mv-import-fit, .mv-import-full').first().waitFor()
  const fitText = await q.locator('.mv-import-fit .mv-import-room').textContent().catch(() => '')
  ok(/of 30 will be imported, the newest first; the rest are left out\./.test(fitText ?? ''), `a plain .mbox past the limit asks first too (${JSON.stringify(fitText)})`)
  await q.keyboard.press('Escape')
  await q.locator('.mv-import-fit').waitFor({ state: 'detached' })
  ok(await count2() === n0, 'Esc adds nothing')

  // nothing fits: a 1 MB letter
  const huge = buildMessage({ from: { name: '', addr: 'h@example.org' }, to: [{ name: '', addr: 'you@example.com' }], subject: 'Huge', text: 'A long one. '.repeat(90_000), date: T0, messageId: 'huge@x' })
  await q.setInputFiles('.mv-file', { name: 'huge.eml', mimeType: 'message/rfc822', buffer: Buffer.from(huge, 'latin1') })
  await q.locator('.mv-import-full').waitFor()
  const full = await q.locator('.mv-import-full .mv-import-room').textContent()
  ok(/too big to save with any more mail, so none of the 1 new messages was imported/.test(full) && await count2() === n0, `when nothing fits, it says nothing was imported, and nothing is (${JSON.stringify(full)})`)
  await q.keyboard.press('Escape')

  await p.waitForTimeout(200)
  ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} catch (e) {
  ok(false, `the run stopped: ${e.message.split('\n')[0]}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
