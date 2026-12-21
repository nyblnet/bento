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
// The rules themselves (the label list, precedence, caps, streaming, dedup)
// are in test-mail-takeout.ts (fast).
import { buildMessage } from '../mail/src/mime.ts'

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
