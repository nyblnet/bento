// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail Answer Reply later, driven by the keyboard in the built shell.
//
//   npm run build:single --prefix mail && node scripts/test-mail-answer-browser.mjs
//
// The rules (the stack, what counts as answered, Answer and clear as one
// mutation) are in test-mail-answer.ts (fast). This drives the screen: three
// conversations on Reply later, ⇧L opens them stacked, each with its reply
// box; Tab goes to the second, typing and ⌘↵ keep the reply in Drafts with
// the right In-Reply-To and References and take that conversation off Reply
// later, in one step that ⌘Z takes back whole. A hostile subject is text, an
// HTML body is in the reader's sandboxed frame, and a stack of a hundred
// draws its bodies only as they scroll near. Every request is aborted and
// recorded, and any is a failure.
import { buildMessage, summarize } from '../mail/src/mime.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const NOW = Date.UTC(2026, 11, 21, 15, 0)
const HOUR = 3600_000
const HOSTILE = '<img src=x onerror="window.__pwned=1">Charlie & co'
const ME = 'you@example.com'
const mail = (id, subject, at, o = {}) => {
  const raw = buildMessage({
    from: { name: o.name ?? '', addr: o.from ?? 'ana@example.org' }, to: [{ name: '', addr: ME }], subject,
    text: `About ${subject}.\n`, date: at, messageId: `${id}@x.example`, inReplyTo: o.irt, references: o.refs,
  })
  return { id, raw, sum: summarize(raw), flags: { seen: true }, labels: [], added: at, ...(o.later ? { later: { set: o.later } } : {}) }
}
/** An HTML message, written by hand: buildMessage writes plain text only. */
const htmlMail = (id, subject, at, later) => {
  const raw = [
    `Date: ${new Date(at).toUTCString().replace('GMT', '+0000')}`,
    'From: "Cleo" <cleo@example.org>', `To: ${ME}`, `Subject: ${subject}`, `Message-ID: <${id}@x.example>`,
    'MIME-Version: 1.0', 'Content-Type: text/html; charset=utf-8', '',
    '<p class="probe">Hello <b>there</b></p><script>parent.__pwned = 2</script><img src="https://tracker.example/p.gif">', '',
  ].join('\r\n')
  return { id, raw, sum: summarize(raw), flags: { seen: false }, labels: [], added: at, later: { set: later } }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Lisbon', locale: 'en-US' })
  const requests = [], errors = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  await context.addInitScript((me) => { try { localStorage.setItem('bento-mail-from', `You <${me}>`) } catch {} }, ME)
  const p = await context.newPage()
  p.setDefaultTimeout(5000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  const load = (inbox) => p.evaluate((inbox) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    d.folders.find((f) => f.role === 'inbox').messages.push(...inbox)
    window.bento.loadDoc(JSON.stringify(d))
  }, inbox)
  await load([
    mail('a', 'Alpha', NOW - 5 * HOUR, { later: NOW - 3 * HOUR }),
    mail('b1', 'Bravo', NOW - 6 * HOUR, { name: 'Ben', from: 'ben@example.org', later: NOW - 2 * HOUR }),
    mail('b2', 'Re: Bravo', NOW - 4 * HOUR, { name: 'Ben', from: 'ben@example.org', irt: 'b1@x.example', refs: ['b1@x.example'], later: NOW - 2 * HOUR }),
    htmlMail('c', HOSTILE, NOW - 3 * HOUR, NOW - HOUR),
    mail('d', 'Delta', NOW - HOUR),
  ])
  const msg = (id) => p.evaluate((id) => { for (const f of window.bento.doc.folders) for (const m of f.messages) if (m.id === id) return { ...m, folder: f.role }; return null }, id)
  const drafts = () => p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'drafts')?.messages ?? [])
  const progress = () => p.locator('.ma-progress').textContent()
  const active = () => p.evaluate(() => { const a = document.activeElement; const item = a?.closest('.ma-item'); return { cls: a?.className ?? '', i: item ? [...document.querySelectorAll('.ma-item')].indexOf(item) : -1 } })

  // ── the entry: a button on the Reply later list, and ⇧L
  await p.click('.mv-side-item[data-virtual="later"]')
  ok(await p.locator('.mv-rows .mv-row').count() === 3, 'Reply later lists three conversations')
  ok(await p.locator('.mv-list-head .ma-open').isVisible(), 'with an Answer all button at its top')
  await p.click('.mv-side-item[data-role="inbox"]')
  ok(!(await p.locator('.mv-list-head .ma-open').isVisible()), 'which the inbox does not show')
  await p.locator('.mv-rows').focus()
  await p.keyboard.press('Shift+L')
  ok(await p.locator('.ma').isVisible(), '⇧L opens Answer Reply later')
  const subjects = await p.locator('.ma-item .ma-subject').allTextContents()
  ok(subjects.join('|') === `Alpha|Re: Bravo|${HOSTILE}`, `the three are stacked in the order they were set aside (${subjects.join('|')})`)
  ok(await p.locator('.ma-item .ma-text').count() === 3, 'each with its reply box')
  ok(await progress() === '0 of 3 answered', `the progress line starts at none (${await progress()})`)
  let a = await active()
  ok(a.i === 0 && a.cls.includes('ma-text'), `the first reply box has the focus (${JSON.stringify(a)})`)

  // ── hostile content: the subject is text, the HTML body is in the sealed frame
  ok(await p.evaluate(() => !document.querySelector('.ma img')), 'the hostile subject made no element')
  const frame = await p.evaluate(() => { const f = document.querySelector('.ma-item:nth-child(3) .ma-body iframe'); return f ? { sandbox: f.getAttribute('sandbox'), srcdoc: !!f.getAttribute('srcdoc') } : null })
  ok(!!frame && frame.sandbox !== null && !/allow-scripts|allow-same-origin/.test(frame.sandbox), `the HTML body is in the reader's sandboxed frame (${JSON.stringify(frame)})`)
  ok(await p.locator('.ma-item').nth(1).locator('.mv-msg[data-open="true"]').count() === 1, 'history is folded: only the newest message is open')

  // ── Tab to the second, write, ⌘↵
  await p.keyboard.press('Tab')
  a = await active()
  ok(a.i === 1 && a.cls.includes('ma-text'), `Tab moves to the second reply box (${JSON.stringify(a)})`)
  await p.keyboard.type('Sounds good, see you then.')
  await p.keyboard.press('Control+Enter')
  const ds = await drafts()
  ok(ds.length === 1, `one draft is in Drafts (${ds.length})`)
  const raw = ds[0]?.raw ?? ''
  ok(/^In-Reply-To: <b2@x\.example>/m.test(raw), 'it answers the newest message (In-Reply-To)')
  ok(/^References: <b1@x\.example>\s+<b2@x\.example>/m.test(raw.replace(/\r\n[ \t]+/g, ' ')), 'and carries the conversation\'s References')
  ok(/^To: (?:"?Ben"? )?<?ben@example\.org>?/m.test(raw) && /^Subject: Re: Bravo/m.test(raw), 'to Ben, subject Re: Bravo')
  ok(/\r\n\r\nSounds good, see you then\.\r\n\r\nOn /.test(raw) && /> About Re: Bravo\./.test(raw), 'the reply above the quoted message')
  ok(!(await msg('b1')).later && !(await msg('b2')).later, 'the conversation is off Reply later')
  ok(!!(await msg('a')).later && !!(await msg('c')).later, 'the others are still on it')
  ok(await progress() === '1 of 3 answered', `progress says 1 of 3 (${await progress()})`)
  ok(await p.locator('.m-history button').first().getAttribute('title').then((s) => /^Undo Answer and clear/.test(s)), 'one undo step named Answer and clear')
  ok(await p.locator('.ma-item').nth(1).getAttribute('data-answered') === 'true', 'the conversation stays on the screen, marked answered')
  a = await active()
  ok(a.i === 2 && a.cls.includes('ma-text'), `the focus goes on to the next one waiting (${JSON.stringify(a)})`)

  // ── Esc to the conversation, k and j, ⌘Z takes back both halves
  await p.keyboard.press('Escape')
  a = await active()
  ok(a.i === 2 && a.cls.includes('ma-item'), `Esc in a reply box goes to its conversation (${JSON.stringify(a)})`)
  await p.keyboard.press('k')
  await p.keyboard.press('k')
  ok((await active()).i === 0, 'k goes up a conversation')
  await p.keyboard.press('j')
  ok((await active()).i === 1, 'j goes down one')
  await p.keyboard.press('Control+z')
  ok((await drafts()).length === 0, '⌘Z removes the draft')
  ok(!!(await msg('b1')).later && !!(await msg('b2')).later, 'and puts the conversation back on Reply later')
  ok(await progress() === '0 of 3 answered', `progress is back to none (${await progress()})`)
  ok(await p.locator('.ma-item').nth(1).locator('.ma-text').inputValue() === 'Sounds good, see you then.', 'the reply written is still in its box')

  // ── leaving with a reply not saved asks first; Esc leaves
  await p.keyboard.press('Escape')
  ok(await p.locator('.mv-dialog', { hasText: 'Leave without these replies?' }).count() === 1, 'Esc with an unsaved reply asks first')
  await p.keyboard.press('Escape')
  ok(await p.locator('.ma').isVisible(), 'Esc on that question stays')
  await p.keyboard.press('Enter')
  await p.keyboard.press('Control+a')
  await p.keyboard.press('Delete')
  await p.keyboard.press('Escape')
  await p.keyboard.press('Escape')
  ok(!(await p.locator('.ma').isVisible()), 'with the box emptied, Esc leaves')
  ok(await p.evaluate(() => window.__pwned === undefined), 'nothing in a message ran')

  // ── ⌘Z where the focus lands after answering (the next, untouched box) is
  // the file's Undo, as the toast says; the buttons under a box have keys
  await load([
    mail('p', 'Papa', NOW - 5 * HOUR, { later: NOW - 3 * HOUR }),
    mail('q', 'Quebec', NOW - 4 * HOUR, { name: 'Quinn', from: 'quinn@example.org', later: NOW - 2 * HOUR }),
    mail('r', 'Romeo', NOW - 3 * HOUR, { later: NOW - HOUR }),
  ])
  await p.locator('.mv-rows').focus()
  await p.keyboard.press('Shift+L')
  await p.keyboard.type('Yes.')
  await p.keyboard.press('Control+Enter')
  a = await active()
  ok(a.i === 1 && a.cls.includes('ma-text') && (await drafts()).length === 1, `answered, the focus is in the next box (${JSON.stringify(a)})`)
  await p.keyboard.press('Control+z')
  ok((await drafts()).length === 0 && !!(await msg('p')).later, '⌘Z there takes the answer back (no Escape first)')
  a = await active()
  ok(a.i === 0 && a.cls.includes('ma-text'), `and the focus goes back to the box answered (${JSON.stringify(a)})`)
  await p.keyboard.press('Tab')
  await p.keyboard.press('Control+Shift+z')
  ok((await drafts()).length === 1 && !(await msg('p')).later, '⇧⌘Z in an untouched box redoes it')
  ok(/in Drafts/.test(await p.locator('.ma-item').nth(0).locator('.ma-done-text').textContent()), 'and the redone one says its reply is in Drafts')
  await p.keyboard.press('Control+z')
  await p.keyboard.type('x')
  await p.keyboard.press('Control+z')
  ok((await drafts()).length === 0 && !!(await msg('p')).later, 'a box typed in keeps its own ⌘Z (the file is not undone again)')
  await p.keyboard.press('Control+a')
  await p.keyboard.press('Delete')
  await p.keyboard.press('Tab')
  await p.keyboard.press('Escape')
  ok((await active()).i === 1, 'Esc from the second box is on its conversation')
  await p.keyboard.press('a')
  ok(await p.locator('.ma-item').nth(1).locator('.ma-all').getAttribute('aria-pressed') === 'true', 'a on a conversation turns Reply all on')
  await p.keyboard.press('a')
  await p.keyboard.press('e')
  ok(!(await msg('q')).later && (await drafts()).length === 0, 'e on a conversation clears it without replying')
  ok(await progress() === '1 of 3 answered', `progress counts it (${await progress()})`)
  await p.keyboard.press('Escape')
  await p.keyboard.press('Escape')
  await p.keyboard.press('Escape')
  ok(!(await p.locator('.ma').isVisible()), 'Esc leaves')

  // ── a hundred: the heads at once, the bodies as they come near
  const many = []
  for (let i = 0; i < 100; i++) many.push(mail(`m${i}`, `Item ${i}`, NOW - (200 - i) * HOUR, { later: NOW - (100 - i) * 60_000 }))
  await load(many)
  const t0 = Date.now()
  await p.keyboard.press('Shift+L')
  await p.locator('.ma-item').nth(99).waitFor({ state: 'attached' })
  const took = Date.now() - t0
  ok(await p.locator('.ma-item').count() === 100, 'a hundred conversations are stacked')
  ok(took < 1500, `opening a hundred takes ${took} ms (under 1.5 s)`)
  const drawn = await p.locator('.ma-body .mv-thread').count()
  ok(drawn > 0 && drawn < 40, `only the bodies near the view are drawn (${drawn} of 100)`)
  await p.evaluate(() => { const s = document.querySelector('.ma-scroll'); s.scrollTop = s.scrollHeight })
  await p.waitForFunction(() => document.querySelectorAll('.ma-item')[99].querySelector('.ma-body .mv-thread'))
  ok(true, 'scrolled to the end, the last one is drawn')

  ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} catch (e) {
  ok(false, `answer: ${String(e.message).split('\n')[0]}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
