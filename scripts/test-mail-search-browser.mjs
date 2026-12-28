// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail search, driven from the keyboard in the BUILT shell: the words
// Gmail users know (OR, braces, brackets, relative dates, cc:, list:,
// filename:), the matched words marked in the rows, and the match count in
// the reader.
//
//   npm run build:single --prefix mail && node scripts/test-mail-search-browser.mjs
//
// What a query MATCHES is test-mail-thread.ts's (fast, under node). This rig
// holds what only a page shows:
//
//   1. typed with real key presses (/, the query, Enter), OR, braces, an
//      operator over a group, a bracket with a negation, older_than:, cc:,
//      list: and filename: keep the conversations they should;
//   2. the matched words in a row are <mark> elements whose text is the
//      matched text, and a subject that is markup stays text: marking it makes
//      no element from it;
//   3. the reader counts the matches ("3 matches") and leaves the message
//      frame exactly as it was: nothing is marked inside the sealed frame;
//   4. the shortcut sheet and the search field's help list the new words;
//   5. nothing is requested and no page error.
import { buildMessage, summarize } from '../mail/src/mime.ts'
import { hostileRaw, SUBJECT } from './lib/mail-hostile.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const DAY = 86400_000
const NOW = Date.now()
const stored = (id, raw, flags = {}) => ({ id, raw, sum: summarize(raw), flags, labels: [], added: 1 })
const MESSAGES = [
  stored('ana', buildMessage({
    from: { name: 'Ana Ruiz', addr: 'ana@example.org' }, to: [{ name: '', addr: 'you@example.com' }], cc: [{ name: 'Mei Tanaka', addr: 'mei@example.org' }],
    subject: 'Board pack for Lisbon', text: 'The Lisbon numbers are attached. See you in lisbon.\n', date: NOW - 2 * DAY, messageId: 'ana@example.org',
    attachments: [{ filename: 'Q3 Report.pdf', type: 'application/pdf', bytes: new Uint8Array([37, 80, 68, 70]) }],
  })),
  stored('bo', 'List-Id: Porto Walkers <walkers.lists.example.org>\r\n' + buildMessage({
    from: { name: 'Bo Lind', addr: 'bo@example.com' }, to: [{ name: '', addr: 'you@example.com' }],
    subject: 'Porto walk on Sunday', text: 'Meet at the river.\n', date: NOW - 3 * DAY, messageId: 'bo@example.com',
  })),
  stored('old', buildMessage({
    from: { name: 'Chidi', addr: 'chidi@example.com' }, to: [{ name: '', addr: 'you@example.com' }],
    subject: 'Lisbon, years ago', text: 'An old note.\n', date: NOW - 800 * DAY, messageId: 'old@example.com',
  })),
  stored('hostile', hostileRaw),
]

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const requests = [], errors = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  await context.routeWebSocket(/.*/, (ws) => { requests.push(ws.url()); ws.close() })
  const p = await context.newPage()
  p.setDefaultTimeout(5000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  await p.evaluate((messages) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    for (const c of d.calendars) c.events = []
    d.labels = []
    d.folders.find((f) => f.role === 'inbox').messages.push(...messages)
    window.bento.loadDoc(JSON.stringify(d))
  }, MESSAGES)
  await p.waitForSelector('.mv-row')
  // the split inbox (screener.ts) lists the mailing-list one under Newsletters, not People
  ok(await p.locator('.mv-row').count() === 3 && await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'inbox').messages.length) === 4,
    'the four conversations are in the inbox (People lists three)')

  const subjects = () => p.evaluate(() => [...document.querySelectorAll('.mv-row-subject')].map((n) => n.textContent).sort())
  // Search as a person does: / to the field, the query typed key by key, Enter.
  const search = async (query) => {
    await p.keyboard.press('Escape')
    await p.keyboard.press('/')
    await p.keyboard.press('ControlOrMeta+a')
    await p.keyboard.press('Backspace')
    await p.keyboard.type(query)
    await p.keyboard.press('Enter')
    await p.waitForTimeout(50)
    return subjects()
  }
  const cases = [
    ['from:ana OR from:bo', ['Board pack for Lisbon', 'Porto walk on Sunday']],
    ['{from:chidi from:bo}', ['Lisbon, years ago', 'Porto walk on Sunday']],
    ['from:(ana OR chidi) lisbon', ['Board pack for Lisbon', 'Lisbon, years ago']],
    ['(lisbon OR porto) -numbers', ['Lisbon, years ago', 'Porto walk on Sunday']],
    ['older_than:1y', ['Lisbon, years ago']],
    ['newer_than:1w lisbon', ['Board pack for Lisbon']],
    ['cc:mei', ['Board pack for Lisbon']],
    ['list:walkers', ['Porto walk on Sunday']],
    ['filename:"q3 report"', ['Board pack for Lisbon']],
  ]
  for (const [query, want] of cases) {
    const got = await search(query)
    ok(JSON.stringify(got) === JSON.stringify(want), `typed ${JSON.stringify(query)}: ${JSON.stringify(got)}`)
  }
  ok(await p.evaluate(() => !!document.activeElement?.closest('.mv-rows')), 'Enter in the field moves to the results')

  // ── the matched words, marked as text
  await search('lisbon OR porto')
  const marks = await p.evaluate(() => [...document.querySelectorAll('.mv-row mark.mv-hit')].map((m) => [m.parentElement.className, m.textContent]))
  ok(marks.some(([c, t]) => c === 'mv-row-subject' && t === 'Lisbon') && marks.some(([c, t]) => c === 'mv-row-subject' && t === 'Porto'),
    `the matched words in the subjects are marked, in the case written (${JSON.stringify(marks.slice(0, 6))})`)
  ok(marks.some(([c, t]) => c === 'mv-row-sniptext' && t === 'Lisbon'), 'and in the snippet')
  ok(await p.evaluate(() => { const n = [...document.querySelectorAll('.mv-row-subject')].find((x) => x.textContent.startsWith('Board')); return n && n.textContent === 'Board pack for Lisbon' && n.childNodes.length === 2 }),
    'a marked subject reads the same: text, then the mark')
  await search('-lisbon porto')
  ok(await p.evaluate(() => [...document.querySelectorAll('.mv-row mark')].map((m) => m.textContent).join()) === 'Porto', 'a negated word is never marked')
  await search('from:bo')
  ok(await p.evaluate(() => [...document.querySelectorAll('.mv-row-from mark')].map((m) => m.textContent).join()) === 'Bo', 'from: marks the sender')

  await search('onerror')
  const hostileRow = await p.evaluate(() => {
    const row = document.querySelector('.mv-row')
    const s = row?.querySelector('.mv-row-subject')
    return { text: s?.textContent, marks: [...(s?.querySelectorAll('mark') ?? [])].map((m) => m.textContent), imgs: row?.querySelectorAll('img, script, b').length, pwned: typeof window.PWNED }
  })
  ok(hostileRow.text === SUBJECT && JSON.stringify(hostileRow.marks) === '["onerror"]' && hostileRow.imgs === 0 && hostileRow.pwned === 'undefined',
    `a subject that is markup is marked as text: no element is made from it (${JSON.stringify(hostileRow)})`)
  await p.keyboard.press('j')
  await p.keyboard.press('Enter')
  await p.frameLocator('iframe.m-frame').locator('text=Visible text of the message.').waitFor()
  const frameMarks = await (await (await p.$('iframe.m-frame')).contentFrame()).evaluate(() => [document.querySelectorAll('mark').length, document.body.textContent.includes('Visible text of the message.')])
  ok(frameMarks[0] === 0 && frameMarks[1], `the sealed message frame is left as it was: nothing marked inside it (${frameMarks})`)

  // ── the count in the reader
  await search('lisbon')
  await p.locator('.mv-row', { hasText: 'Board pack' }).click()
  await p.waitForSelector('.mv-subject')
  const note = await p.locator('.mv-hits').textContent().catch(() => null)
  ok(note === '3 matches', `the reader counts the matches in the conversation: the subject and the text (${note})`)
  // The conversation stays open while the search changes: its count follows.
  const retype = async (query) => {
    await p.keyboard.press('/')
    await p.keyboard.press('ControlOrMeta+a')
    await p.keyboard.press('Backspace')
    if (query) await p.keyboard.type(query)
    await p.keyboard.press('Enter')
    await p.waitForTimeout(50)
    return p.locator('.mv-hits').allTextContents()
  }
  const renote = await retype('numbers')
  ok(JSON.stringify(renote) === '["1 match"]' && await p.locator('.mv-subject').isVisible(),
    `a new search with the conversation open recounts it, never keeping the last search's count (${JSON.stringify(renote)})`)
  const cleared = await retype('')
  ok(cleared.length === 0, `clearing the search takes the count away (${JSON.stringify(cleared)})`)
  await p.keyboard.press('Escape')
  await search('cc:mei')
  await p.locator('.mv-row', { hasText: 'Board pack' }).click()
  await p.waitForSelector('.mv-subject')
  ok(await p.locator('.mv-hits').count() === 0, 'a search with no words to count shows no count')

  // ── the sheet and the field's help
  await p.locator('.mv-search-input').press('Escape').catch(() => {})
  await p.locator('.mv-search-input').fill('')
  await p.locator('.mv-search-input').press('Escape')
  await p.keyboard.press('?')
  await p.waitForSelector('.m-sheet')
  const ops = await p.locator('.m-sheet-op').allTextContents()
  ok(['from:ana OR from:bo', '{ana bo}', 'newer_than:7d', 'filename:pdf', 'cc:mei', 'list:news.example.org', 'larger:5M'].every((o) => ops.includes(o)),
    `the shortcut sheet lists the new search words (${JSON.stringify(ops)})`)
  await p.keyboard.press('Escape')
  const help = await p.locator('.mv-search-input').getAttribute('title')
  ok(/ OR /.test(help) && /newer_than:/.test(help) && /filename:/.test(help), `the search field's help names them too (${help})`)

  await p.waitForTimeout(200)
  ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
