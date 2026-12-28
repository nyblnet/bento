// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail connects a JMAP account, read-only, in the built single file.
//
//   npm run build:single --prefix mail && node scripts/test-mail-jmap-browser.mjs
//
// The server is the rigs' mock (scripts/lib/jmap-mock.mjs), plain http on
// 127.0.0.1, which jmap.ts' endpoint rule allows only because the session
// address is on this machine. No real account, host or credential is involved.
// The page is the built shell opened from file://, so sign-ins and the mail
// cache are memory only, as on a person's disk. Every other request is aborted
// and recorded, and any is a failure.
//
// Rows, driven by real key presses where a person would type:
//   - a session that would send the token to another host asks first;
//   - the Accounts sheet from the File menu: a session address and an app
//     token typed, Enter connects; the bar says it is up to date;
//   - the server's mailboxes land in the right folders (inbox, archive, sent,
//     drafts, trash, junk as spam, a folder of its own for one with no role),
//     every message with its account; j and Enter open one, and the reader
//     shows the downloaded source in its sealed frame;
//   - the token went only in the Authorization header, to the mock;
//   - what is written out (serialize, a save) has the account's descriptor
//     and no token, and none of the server's mail;
//   - a server error is one of the app's own sentences: the server's text,
//     markup included, never reaches the page;
//   - Sync now uses Email/changes, and a new message shows up;
//   - the saved file reopened: the descriptor is there, the bar and the sheet
//     say sign in again, nothing is requested; signing in brings the mail back;
//   - Remove takes the mail out of view and the descriptor out of the file;
//   - the sheet from the bar by keyboard keeps focus through a repaint, shows
//     the host a token goes to, and the bar's status fits at phone width;
//   - Send (DECISIONS 2026-12-21, "sending is send-now"): with no account, or
//     a From no account sends as, the composer has no Send and says why;
//     with one, ⌘Enter closes the composer and holds the message: z or ⌘Z
//     within the hold reopens it intact and NOTHING is requested; left to go,
//     exactly one upload and one EmailSubmission/set, the token only in
//     Authorization, and a sync shows it in Sent; a server refusal puts it in
//     Drafts with a status; a draft sent is removed in one named step; a
//     message holding the token is never sent; closing the tab during the
//     hold sends nothing;
//   - an invitation addressed to the account's identity: the card says the
//     answer goes through the account; Accept (from the keyboard, with a
//     note) holds the reply with "Sending your reply…", and after the hold
//     exactly one EmailSubmission whose upload is an RFC 5546 REPLY with one
//     ATTENDEE (me, PARTSTAT=ACCEPTED), the UID, SEQUENCE, DTSTAMP and the
//     note, to the organiser only; Undo within the hold sends nothing and
//     puts the answer back to NEEDS-ACTION in one step, and Redo does not
//     answer again; a *@domain identity never makes a colleague on the
//     invitation "me", and the reply's name is the viewer's, never the
//     invitation's CN;
//   - Send later (DECISIONS 2026-12-21, "send later is held by the server"):
//     an account whose server holds no mail (maxDelayedSend 0) offers no Send
//     later and no Scheduled list; one that holds a day (86400) does: ⌘⇧↵
//     and the arrow keys pick Tomorrow 8:00 in the viewer's zone, the Undo
//     hold runs first, then exactly one EmailSubmission/set carries
//     HOLDUNTIL at that UTC instant; Monday 8:00 (past a day) is not offered,
//     nor a custom time past it; the Scheduled list shows the message with
//     its send time; Cancel send cancels the submission (undoStatus
//     canceled) and the message is back in Drafts; offline, the list says
//     the server holds them and shows nothing it cannot vouch for; a sheet
//     left open for hours still schedules In 1 hour an hour from the pick.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { startJmapMock } from './lib/jmap-mock.mjs'
import { buildMessage, parseMessage } from '../mail/src/mime.ts'
import { parseIcs } from '../mail/src/ical.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)

const crlf = (s) => s.replace(/\n/g, '\r\n')
const msg = (n, subject, body, from = 'ana@example.org', type = 'text/plain') => crlf(
`From: Ana <${from}>
To: me@mock.test
Subject: ${subject}
Date: Mon, 30 Nov 2026 1${n}:00:00 +0000
Message-ID: <rig-${n}@example.org>
MIME-Version: 1.0
Content-Type: ${type}; charset=utf-8

${body}
`)

const mock = await startJmapMock()
const S = mock.store
// A second identity of the account that covers a whole domain (*@team.test),
// as Fastmail offers a domain's owner: it must not make every colleague on an
// invitation "me".
S.identities.set('I2', { id: 'I2', name: 'Team', email: '*@team.test', replyTo: null, bcc: null, textSignature: '', htmlSignature: '', mayDelete: false })
S.addEmail(msg(0, 'Zebra quarterly plan', '<p>The plan for the quarter is attached in spirit.</p><script>window.PWNED=1</script>', 'ana@example.org', 'text/html'), { mailbox: 'inbox' })
S.addEmail(msg(1, 'Lunch Friday', 'Shall we have lunch on Friday?'), { mailbox: 'inbox', keywords: { $seen: true, $flagged: true } })
S.addEmail(msg(2, 'Old receipt', 'Your receipt.'), { mailbox: 'archive', keywords: { $seen: true } })
S.addEmail(msg(3, 'Sent by me', 'I sent this.', 'me@mock.test'), { mailbox: 'sent', keywords: { $seen: true } })
S.addEmail(msg(4, 'Unfinished', 'A draft.', 'me@mock.test'), { mailbox: 'drafts', keywords: { $draft: true } })
S.addEmail(msg(5, 'Deleted thing', 'Gone.'), { mailbox: 'trash' })
S.addEmail(msg(6, 'Win a prize', 'Spam.'), { mailbox: 'junk' })
S.addEmail(msg(7, 'Project kickoff', 'Project notes.'), { mailbox: 'mb-projects' })
const TOKEN = mock.token
const api = () => mock.requests.filter((r) => r.kind === 'api')
const methods = (from = 0) => api().slice(from).flatMap((r) => JSON.parse(r.body).methodCalls.map((c) => c[0]))

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })
  const stray = [], errors = []
  await context.route(/^https?:/, (r) => (r.request().url().startsWith(mock.url) ? r.continue() : (stray.push(r.request().url()), r.abort())))
  await context.routeWebSocket(/.*/, (ws) => { stray.push(ws.url()); ws.close() })
  await context.addInitScript(() => { delete window.showSaveFilePicker; delete Window.prototype.showSaveFilePicker })
  const p = await context.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  // Time flows as usual; the send rows jump it past the undo hold rather
  // than wait it out (clock.fastForward fires the hold's timer).
  await p.clock.install()
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))
  const remote = (page = p) => page.evaluate(() => {
    const out = {}
    for (const f of window.bento.doc.folders) for (const m of f.messages) if (m.acct) (out[f.role || f.name] ??= []).push(m.sum.subject)
    return out
  })

  H('send: no account, no Send')
  await p.evaluate(() => { localStorage.setItem('bento-mail-from', 'Me <me@mock.test>'); localStorage.setItem('bento-mail-undo-send', '5') })
  await p.keyboard.press('c')
  await p.locator('.mv-compose').waitFor()
  ok(await p.locator('.mv-compose .m-send-btn').count() === 0 && /no account to send from/.test(await p.locator('.mv-compose-note').textContent()),
    'with no account the composer has no Send, and says there is no account to send from')
  ok(await p.locator('.mv-compose .mv-dialog-foot .mv-primary').textContent() === 'Save draft', 'Save draft stays the main action')
  await p.keyboard.press('Escape')
  await p.locator('.mv-compose').waitFor({ state: 'detached' })

  H('add an account')
  ok(await p.locator('.m-sync').isHidden(), 'with no account the bar shows no sync status')
  await p.click('.m-logo')
  await p.locator('.mv-menu .mv-menu-label', { hasText: 'Accounts' }).click()
  ok(await p.locator('.m-accounts').count() === 1, 'the File menu opens the Accounts sheet')
  await p.locator('.m-acct-url').focus()
  await p.keyboard.type(mock.sessionUrl)
  await p.keyboard.press('Tab')
  await p.keyboard.type(TOKEN)
  ok(await p.locator('.m-acct-token').getAttribute('type') === 'password', 'the token is typed into a password field')
  await p.keyboard.press('Tab')
  await p.keyboard.type('Work')
  // A session naming a download host of another origin: asked about, never sent to.
  mock.fail({ on: 'session', transform: (d) => ({ ...d, downloadUrl: 'https://cdn.example.test/dl/{accountId}/{blobId}/{name}' }) })
  await p.keyboard.press('Enter')
  await p.locator('.m-acct-connect', { hasText: 'Allow cdn.example.test' }).waitFor()
  ok(/cdn\.example\.test/.test(await p.locator('.m-acct-err').textContent()) && await p.evaluate(() => !window.bento.doc.accounts.some((a) => a.kind === 'jmap')),
    'a session that sends the token to another host is not connected: the person is asked to allow that host')
  ok(stray.length === 0, 'and nothing went to that host')
  await p.keyboard.press('Enter')
  await p.waitForSelector('.m-sync[data-state="connected"]')
  ok(true, 'Enter connects, and the bar says the account is up to date')
  const rowText = await p.locator('.m-acct .m-acct-status-text').first().textContent()
  ok(/Connected · 8 messages/.test(rowText), `the sheet shows it connected, with its count (${rowText})`)
  ok(await p.locator('.m-acct .m-acct-name').first().textContent() === 'Work', 'under the name typed')
  ok(await p.locator('.m-acct-token').inputValue() === '', 'the token field is emptied once read')
  await p.keyboard.press('Escape')

  H('mailboxes and messages land in the right folders')
  const got = await remote()
  const want = { inbox: ['Zebra quarterly plan', 'Lunch Friday'], archive: ['Old receipt'], sent: ['Sent by me'], drafts: ['Unfinished'], trash: ['Deleted thing'], spam: ['Win a prize'], 'Archive / Projects': undefined, Projects: ['Project kickoff'] }
  for (const [k, v] of Object.entries(want)) {
    if (!v) continue
    const have = (got[k] ?? []).slice().sort()
    ok(JSON.stringify(have) === JSON.stringify(v.slice().sort()), `${k}: ${JSON.stringify(have)}`)
  }
  ok(await p.locator('.mv-side-item', { hasText: 'Projects' }).count() === 1, 'a mailbox with no role is a folder of its own in the sidebar')
  const flags = await p.evaluate(() => window.bento.doc.folders.flatMap((f) => f.messages).find((m) => m.sum.subject === 'Lunch Friday')?.flags)
  ok(flags?.seen === true && flags?.star === true, `the server's keywords are its flags (${JSON.stringify(flags)})`)
  const accts = await p.evaluate(() => new Set(window.bento.doc.folders.flatMap((f) => f.messages).filter((m) => m.acct).map((m) => m.acct)).size)
  ok(accts === 1, 'every synced message records its account')
  ok(await p.evaluate(() => window.bento.store.undoLabel === 'Add account' && window.bento.store.canUndo), 'syncing is not an edit: adding the account is the last undo step')

  H('the reader opens one')
  await p.locator('.mv-side-item', { hasText: 'Inbox' }).first().click()
  await p.locator('.mv-row', { hasText: 'Zebra quarterly plan' }).waitFor()
  const rows = await p.locator('.mv-row').allTextContents()
  const at = rows.findIndex((r) => r.includes('Zebra quarterly plan'))
  for (let i = 0; i <= at; i++) await p.keyboard.press('j')
  await p.keyboard.press('Enter')
  await p.frameLocator('iframe.m-frame').locator('text=The plan for the quarter').waitFor()
  ok(true, 'j and Enter open it, and the downloaded source is shown in the sealed frame')
  ok(await p.evaluate(() => document.querySelector('iframe.m-frame').getAttribute('sandbox')) === '' && await p.evaluate(() => typeof window.PWNED) === 'undefined', 'in a frame with an empty sandbox, and its script did not run')
  await p.keyboard.press('Escape')
  await p.locator('.mv-row', { hasText: 'Lunch Friday' }).click()
  ok(await p.locator('.mv-text', { hasText: 'Shall we have lunch on Friday?' }).count() === 1, 'a plain-text one is shown as text')

  H('the token goes only where it may')
  const withAuth = mock.requests.filter((r) => r.method !== 'OPTIONS')
  ok(withAuth.length > 0 && withAuth.every((r) => r.headers.authorization === `Bearer ${TOKEN}`), `every request carried it in Authorization (${withAuth.length} requests)`)
  ok(mock.requests.every((r) => !r.url.includes(TOKEN) && !(r.body ?? '').includes(TOKEN)), 'never in a URL or a body')
  ok(mock.requests.filter((r) => r.kind === 'download').length === 8, 'each source was downloaded once')
  ok(stray.length === 0, `nothing else was requested (${JSON.stringify(stray)})`)

  H('what is written out')
  const json = await p.evaluate(() => window.bento.serialize())
  const doc = JSON.parse(json)
  const acct = doc.accounts.find((a) => a.kind === 'jmap')
  ok(!json.includes(TOKEN), 'serialize() holds no token')
  ok(acct && acct.session === mock.sessionUrl && acct.name === 'Work' && acct.address === 'me@mock.test'
    && Object.keys(acct).sort().join() === 'address,id,kind,name,session', `the account is a descriptor only (${JSON.stringify(acct)})`)
  ok(!/Zebra quarterly plan|Project kickoff|rig-0@example/.test(json), 'and none of the server\'s mail')
  ok(!doc.folders.some((f) => f.id.startsWith('rf:')), 'nor the folders made for its mailboxes')
  const [dl] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => window.bento.save())])
  const savedPath = await dl.path()
  const saved = readFileSync(savedPath, 'latin1')
  ok(!saved.includes(TOKEN) && saved.includes(JSON.stringify(mock.sessionUrl).slice(1, -1)) && !saved.includes('Zebra quarterly plan'),
    'the saved file has the descriptor, and no token and no server mail')

  H('a server error is the app\'s own sentence')
  mock.fail({ on: 'session', status: 500, problem: 'serverFail', detail: '<img src=x onerror="window.PWNED=1">Server says boom' })
  await p.evaluate(() => window.bento.commands.run('mail.sync'))
  await p.waitForSelector('.m-sync[data-state="error"]')
  await p.click('.m-sync')
  const errText = await p.locator('.m-acct-status-text').first().textContent()
  ok(errText === 'The server answered with an error.', `the sheet says (${errText})`)
  ok(!(await p.content()).includes('Server says boom') && await p.evaluate(() => typeof window.PWNED) === 'undefined', 'the server\'s text and markup are nowhere on the page')
  ok(await remote().then((r) => r.inbox?.length === 2), 'and the mail already synced stays in view')
  await p.keyboard.press('Escape')

  H('Sync now is incremental')
  const from = api().length
  S.addEmail(msg(8, 'Fresh news', 'Just arrived.'), { mailbox: 'inbox' })
  await p.evaluate(() => window.bento.commands.run('mail.sync'))
  await p.waitForSelector('.m-sync[data-state="connected"]')
  const used = methods(from)
  ok(used.includes('Email/changes') && !used.includes('Email/query'), `it asks what changed, not for everything (${used.join(', ')})`)
  ok(await remote().then((r) => r.inbox?.includes('Fresh news')), 'and the new message is in the inbox')
  await p.locator('.mv-row', { hasText: 'Fresh news' }).waitFor()
  ok(true, 'and in the list')

  // synced mail is shown but never saved, so importing the same message must
  // put it IN the file, not be skipped as "already here"
  const fresh = await p.evaluate(() => window.bento.doc.folders.flatMap((f) => f.messages).find((m) => m.sum.subject === 'Fresh news').raw)
  ok(!(await p.evaluate(() => window.bento.serialize())).includes('Fresh news'), 'a synced message is not in what is saved')
  await p.setInputFiles('.mv-file', { name: 'fresh.eml', mimeType: 'message/rfc822', buffer: Buffer.from(fresh, 'latin1') })
  await p.waitForFunction(() => /Imported|skipped|already/.test(document.querySelector('.m-toast')?.textContent ?? ''))
  ok((await p.evaluate(() => window.bento.serialize())).includes('Fresh news'), `and importing it saves it in the file (${await p.locator('.m-toast').textContent()})`)
  await p.evaluate(() => window.bento.store.undo())

  H('send: From without an account')
  const sends = () => ({ up: mock.requests.filter((r) => r.kind === 'upload').length, sub: methods().filter((m) => m === 'EmailSubmission/set').length })
  const before0 = sends()
  const reqs0 = mock.requests.length
  const label0 = await p.evaluate(() => [window.bento.store.undoLabel, window.bento.store.rev].join('|'))
  await p.evaluate(() => localStorage.setItem('bento-mail-from', 'Me <me@elsewhere.test>'))
  await p.keyboard.press('c')
  await p.locator('.mv-compose').waitFor()
  ok(await p.locator('.mv-compose .m-send-btn').count() === 0, 'a From address no account sends as: no Send button')
  const why = await p.locator('.mv-compose-note').textContent()
  ok(/None of the connected accounts sends from me@elsewhere\.test/.test(why) && /draft/.test(why), `and the composer says why, and what it can do instead (${why})`)
  await p.keyboard.press('Escape')
  await p.locator('.mv-compose').waitFor({ state: 'detached' })

  H('send: Undo within the hold sends nothing')
  await p.evaluate(() => localStorage.setItem('bento-mail-from', 'Me <me@mock.test>'))
  const compose = async (toAddr, subj, body) => {
    await p.keyboard.press('c')
    await p.locator('.mv-compose .m-send-btn').waitFor()
    await p.keyboard.type(toAddr)
    await p.keyboard.press('Tab'); await p.keyboard.press('Tab')
    await p.keyboard.type(subj)
    await p.keyboard.press('Tab')
    await p.keyboard.type(body)
  }
  await compose('bo@example.org', 'Undo me', 'Second thoughts.')
  ok(/Sends through Work/.test(await p.locator('.mv-compose-note').textContent()), 'the From address belongs to the account: Send is there, and the note names the account')
  ok(await p.locator('.mv-compose .m-send-btn').count() === 1 && await p.locator('.mv-compose .m-later-btn').count() === 0 && await p.locator('.mv-side-item[data-list="scheduled"]').count() === 0,
    'a server that cannot hold mail (maxDelayedSend 0): no Send later in the composer, and no Scheduled list')
  await p.keyboard.press('ControlOrMeta+Enter')
  ok(await p.locator('.mv-compose').count() === 0, '⌘Enter closes the composer at once')
  ok(await p.locator('.m-sendbar').isVisible() && /Sending/.test(await p.locator('.m-sendbar').textContent()), `the toast says it is sending, with Undo (${await p.locator('.m-sendbar').textContent()})`)
  ok(await p.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); dispatchEvent(e); return e.defaultPrevented }), 'leaving now asks first')
  await p.waitForTimeout(600)
  await p.keyboard.press('z')
  await p.locator('.mv-compose').waitFor()
  const back = await p.evaluate(() => [...document.querySelectorAll('.mv-compose input, .mv-compose .mv-compose-text')].map((i) => i.value ?? i.innerText.trim()))
  ok(back.includes('bo@example.org') && back.includes('Undo me') && back.includes('Second thoughts.'), `z reopens the composer with everything as it was (${JSON.stringify(back)})`)
  ok(await p.locator('.m-sendbar').isHidden(), 'and the toast goes')
  // The message taken back exists nowhere else now: Esc must not drop it.
  await p.locator('.mv-compose .mv-compose-text').focus()
  await p.keyboard.press('Escape')
  await p.waitForTimeout(200)
  const asked = await p.locator('.mv-dialog', { hasText: 'Discard this message?' }).count()
  ok(asked === 1 && await p.locator('.mv-compose').count() === 1, 'Esc on the composer taken back asks before discarding it, untouched as it is')
  if (asked) { await p.keyboard.press('Escape'); await p.locator('.mv-dialog', { hasText: 'Discard this message?' }).waitFor({ state: 'detached' }) }
  if (!await p.locator('.mv-compose').count()) { await p.keyboard.press('c'); await p.locator('.mv-compose .m-send-btn').waitFor(); await p.keyboard.type('bo@example.org'); await p.keyboard.press('Tab'); await p.keyboard.press('Tab'); await p.keyboard.type('Undo me'); await p.keyboard.press('Tab'); await p.keyboard.type('Second thoughts.') }
  await p.locator('.mv-compose .mv-compose-text').focus()
  // formatting survives being taken back
  await p.keyboard.press('ControlOrMeta+a'); await p.keyboard.press('ControlOrMeta+b')
  // again, and take it back with ⌘Z this time
  await p.keyboard.press('ControlOrMeta+Enter')
  await p.locator('.m-sendbar').waitFor()
  await p.keyboard.press('ControlOrMeta+z')
  await p.locator('.mv-compose').waitFor()
  ok(await p.evaluate(() => { const b = document.querySelector('.mv-compose .mv-compose-text'); return b.value ?? b.innerText.trim() }) === 'Second thoughts.', '⌘Z while the toast shows does the same')
  ok(await p.evaluate(() => [...document.querySelectorAll('.mv-compose .mv-rt-body b, .mv-compose .mv-rt-body strong')].map((n) => n.textContent).join()) === 'Second thoughts.', 'with its formatting: the bold text is still bold')
  await p.clock.fastForward(5600)
  await p.waitForTimeout(300)
  const after0 = sends()
  ok(after0.up === before0.up && after0.sub === before0.sub && mock.requests.length === reqs0, `past the hold, nothing was requested at all (${JSON.stringify(after0)})`)
  ok(await p.evaluate(() => [window.bento.store.undoLabel, window.bento.store.rev].join('|')) === label0, 'and the document did not change')

  H('send: left to go, it goes once')
  const api0 = api().length
  await p.keyboard.press('ControlOrMeta+Enter')
  await p.locator('.m-sendbar').waitFor()
  await p.clock.fastForward(5100)
  await p.locator('.m-toast', { hasText: 'Message sent' }).waitFor()
  const after1 = sends()
  ok(after1.up === before0.up + 1 && after1.sub === before0.sub + 1, `exactly one upload and one EmailSubmission/set (${JSON.stringify(after1)})`)
  const subCall = api().slice(api0).map((r) => JSON.parse(r.body).methodCalls).flat().find((c) => c[0] === 'EmailSubmission/set')
  const upd = subCall && Object.values(subCall[1].onSuccessUpdateEmail ?? {})[0]
  ok(upd && upd['keywords/$draft'] === null && Object.entries(upd).some(([k, v]) => k.startsWith('mailboxIds/') && v === true), `the submission moves it to Sent and clears $draft (${JSON.stringify(upd)})`)
  const sentReqs = mock.requests.filter((r) => r.method !== 'OPTIONS')
  ok(sentReqs.every((r) => r.headers.authorization === `Bearer ${TOKEN}`) && mock.requests.every((r) => !r.url.includes(TOKEN) && !(r.body ?? '').includes(TOKEN)), 'the token went only in Authorization')
  const blob = [...S.blobs.values()].at(-1).bytes.toString('latin1')
  ok(/Subject: Undo me/.test(blob) && /To: bo@example\.org/.test(blob) && /From: Me <me@mock\.test>/.test(blob) && !blob.includes(TOKEN), 'what was uploaded is the message as written, and no token')
  ok(S.submissions.length === 1, 'the server has one submission')
  await p.waitForFunction(() => window.bento.doc.folders.find((f) => f.role === 'sent')?.messages.some((m) => m.acct && m.sum.subject === 'Undo me'))
  ok(true, 'a sync shows it in Sent')
  ok(await p.evaluate(() => [window.bento.store.undoLabel, window.bento.store.rev].join('|')) === label0, 'a new message sent leaves no step in the document')

  H('send: a server refusal comes back to Drafts')
  const ident = S.identities.get('I1')
  S.identities.delete('I1')
  const emails0 = S.emails.size
  await compose('cy@example.org', 'Refused one', 'This will bounce.')
  await p.keyboard.press('ControlOrMeta+Enter')
  await p.clock.fastForward(5100)
  await p.locator('.m-alert:not([hidden])').waitFor()
  const alertText = await p.locator('.m-alert-text').textContent()
  ok(/Not sent/.test(alertText) && /Drafts/.test(alertText), `a status that stays on screen says it was not sent and is in Drafts (${alertText})`)
  const local = await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'drafts')?.messages.filter((m) => !m.acct && m.sum.subject === 'Refused one').length)
  ok(local === 1, 'the message is in the document\'s Drafts')
  ok(await p.evaluate(() => window.bento.store.undoLabel) === 'Message not sent', 'as one named step')
  ok(S.emails.size === emails0 && S.submissions.length === 1, 'the server keeps no copy, and nothing was submitted')
  await p.waitForTimeout(1500)
  ok(S.submissions.length === 1 && sends().up === after1.up + 1 && await p.locator('.m-sendbar').isHidden(), 'and it is never retried by itself: nothing is held or sent again')
  await p.click('.m-alert-x')

  H('send: a draft sent is removed from Drafts')
  S.identities.set('I1', ident)
  await p.locator('.mv-side-item', { hasText: 'Drafts' }).first().click()
  await p.locator('.mv-row', { hasText: 'Refused one' }).click()
  await p.locator('.mv-compose .m-send-btn').waitFor()
  await p.locator('.mv-compose .m-send-btn').click()
  await p.clock.fastForward(5100)
  await p.locator('.m-toast', { hasText: 'Message sent' }).waitFor()
  ok(S.submissions.length === 2, 'Send from the button: submitted')
  ok(await p.evaluate(() => !window.bento.doc.folders.some((f) => f.messages.some((m) => !m.acct && m.sum.subject === 'Refused one'))), 'the local draft is gone')
  ok(await p.evaluate(() => window.bento.store.undoLabel) === 'Send message', 'in one named step')
  await p.waitForFunction(() => window.bento.doc.folders.find((f) => f.role === 'sent')?.messages.some((m) => m.acct && m.sum.subject === 'Refused one'))
  ok(true, 'and it is in Sent')

  H('invitation: Accept sends the reply through the account, once')
  const ORG = 'org@example.org'
  const invIcs = (uid, title) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//x//EN', 'METHOD:REQUEST', 'BEGIN:VEVENT',
    `UID:${uid}`, 'DTSTAMP:20261201T080000Z', 'DTSTART;TZID=Europe/Berlin:20261203T100000', 'DURATION:PT1H', 'SEQUENCE:2', `SUMMARY:${title}`, 'LOCATION:Room 4',
    `ORGANIZER;CN=Olu:mailto:${ORG}`, 'ATTENDEE;CN=Bo;PARTSTAT=ACCEPTED:mailto:bo@example.org', 'ATTENDEE;CN=Me;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:me@mock.test',
    'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')
  const invite = (uid, title, n) => buildMessage({ from: { name: 'Olu', addr: ORG }, to: [{ name: '', addr: 'me@mock.test' }, { name: 'Bo', addr: 'bo@example.org' }],
    subject: `Invitation: ${title}`, text: 'Please come.', date: Date.UTC(2026, 11, 1, n), messageId: `${uid}.msg`, calendar: { method: 'REQUEST', text: invIcs(uid, title) } })
  // Already in the calendar, unanswered (the same version, so answering asks nothing more).
  const seed = (uid, title) => p.evaluate(({ uid, title, ORG }) => window.bento.store.commit((d) => {
    d.calendars[0].events.push({ id: `e-${uid}`, uid, title, start: '2026-12-03T10:00', tz: 'Europe/Berlin', dur: 'PT1H', allDay: false, seq: 2, location: 'Room 4',
      organizer: { addr: ORG, name: 'Olu' }, attendees: [{ addr: 'bo@example.org', name: 'Bo', status: 'accepted' }, { addr: 'me@mock.test', name: 'Me', status: 'needs-action', rsvp: true }] })
  }, 'rig seed'), { uid, title, ORG })
  const partstat = (uid) => p.evaluate((uid) => window.bento.doc.calendars.flatMap((c) => c.events).filter((e) => e.uid === uid).map((e) => e.attendees.find((a) => a.addr === 'me@mock.test')?.status).join(), uid)
  const openInvite = async (subject) => {
    await p.evaluate(() => window.bento.commands.run('mail.sync'))
    await p.waitForSelector('.m-sync[data-state="connected"]')
    await p.locator('.mv-side-item', { hasText: 'Inbox' }).first().click()
    await p.locator('.mv-row', { hasText: subject }).click()
    await p.locator('.iv-card').waitFor()
  }
  await seed('rsvp-1@example.org', 'Roadmap review')
  S.addEmail(invite('rsvp-1@example.org', 'Roadmap review', 9), { mailbox: 'inbox' })
  await openInvite('Invitation: Roadmap review')
  const rs0 = sends(), drafts0 = await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'drafts').messages.filter((m) => !m.acct).length)
  const where = await p.locator('.iv-where').textContent()
  ok(/goes to the organiser through Work, as me@mock\.test/.test(where), `opening it sends nothing, and the card says the answer goes through the account (${where})`)
  const subs0 = S.submissions.length
  ok(await partstat('rsvp-1@example.org') === 'needs-action', 'opening it changed nothing')
  await p.locator('.iv-card .iv-btn', { hasText: 'Add a note' }).focus()
  await p.keyboard.press('Enter')
  await p.keyboard.type('Glad to; bringing the numbers.')
  for (let i = 0; i < 6 && await p.evaluate(() => document.activeElement?.textContent) !== 'Accept'; i++) await p.keyboard.press('Shift+Tab')
  ok(await p.evaluate(() => document.activeElement?.textContent) === 'Accept', 'Shift+Tab from the note reaches Accept')
  await p.keyboard.press('Enter')
  await p.locator('.m-sendbar').waitFor()
  ok(/Sending your reply/.test(await p.locator('.m-sendbar').textContent()), `Accept holds the reply: the toast says it is sending, with Undo (${await p.locator('.m-sendbar').textContent()})`)
  ok(await partstat('rsvp-1@example.org') === 'accepted' && await p.evaluate(() => window.bento.store.undoLabel) === 'Answer invitation', 'the calendar answer is applied at once, as one named step')
  ok(sends().sub === rs0.sub && sends().up === rs0.up, 'and nothing is requested during the hold')
  const rapi0 = api().length
  await p.clock.fastForward(5100)
  await p.locator('.m-toast', { hasText: 'Reply sent' }).waitFor()
  await p.waitForTimeout(300)
  const rs1 = sends()
  ok(rs1.sub === rs0.sub + 1 && rs1.up === rs0.up + 1 && S.submissions.length === subs0 + 1, `after the hold, exactly one upload and one EmailSubmission (${JSON.stringify([rs0, rs1, subs0, S.submissions.length])})`)
  const sub = S.submissions.at(-1)
  ok(JSON.stringify(sub.envelope.rcptTo.map((r) => r.email)) === JSON.stringify([ORG]) && sub.identityId === 'I1', `sent as the account's identity, to the organiser only (${JSON.stringify(sub.envelope.rcptTo)})`)
  const rraw = [...S.blobs.values()].at(-1).bytes.toString('latin1')
  const rp = parseMessage(rraw)
  const rcal = rp.calendar[0]
  const rics = rcal ? parseIcs(rcal.text) : null
  const rev0 = rics?.events[0]
  const unfold = (rcal?.text ?? '').replace(/\r?\n[ \t]/g, '')
  ok(/Content-Type: text\/calendar; method=REPLY/i.test(rraw) && rcal?.method === 'REPLY' && rics?.method === 'REPLY', 'the upload has a text/calendar; method=REPLY part, METHOD:REPLY')
  ok(rev0?.uid === 'rsvp-1@example.org' && rev0.seq === 2 && /\nDTSTAMP:\d{8}T\d{6}Z/.test(unfold) && rev0.organizer?.addr === ORG, 'with the UID, SEQUENCE, a DTSTAMP and the ORGANIZER')
  ok(JSON.stringify(rev0?.attendees?.map((a) => [a.addr, a.status])) === JSON.stringify([['me@mock.test', 'accepted']]) && /PARTSTAT=ACCEPTED/.test(unfold) && !unfold.includes('bo@example.org'),
    `exactly one ATTENDEE, me, PARTSTAT=ACCEPTED; the other attendee is not in it (${JSON.stringify(rev0?.attendees)})`)
  ok(/\nCOMMENT:Glad to\\; bringing the numbers\./.test(unfold) && /Glad to; bringing the numbers\./.test(rp.text), `the note is a COMMENT and body text (${JSON.stringify(unfold.match(/COMMENT.*/)?.[0])} ${JSON.stringify(rp.text)})`)
  ok(rp.to.map((a) => a.addr).join() === ORG && rp.cc.length === 0 && !/^(?:To|Cc):.*bo@example\.org/im.test(rraw) && rp.from[0]?.addr === 'me@mock.test', 'To is the organiser only, From is me')
  ok(rp.subject === 'Accepted: Roadmap review' && rp.inReplyTo === 'rsvp-1@example.org.msg', `a reply to the invitation (${rp.subject})`)
  ok(!rraw.includes(TOKEN) && mock.requests.every((r) => !r.url.includes(TOKEN) && !(r.body ?? '').includes(TOKEN)), 'and no token anywhere but Authorization')
  ok(await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'drafts').messages.filter((m) => !m.acct).length) === drafts0, 'no draft is left behind')
  ok(await partstat('rsvp-1@example.org') === 'accepted' && await p.evaluate(() => window.bento.store.undoLabel) === 'Answer invitation', 'the answer stays in the calendar')
  await p.waitForTimeout(1500)
  ok(S.submissions.length === subs0 + 1 && methods(rapi0).filter((m) => m === 'EmailSubmission/set').length === 1, 'and it was submitted once, never again')

  H('invitation: Undo within the hold sends nothing and takes the answer back')
  await seed('rsvp-2@example.org', 'Budget sync')
  S.addEmail(invite('rsvp-2@example.org', 'Budget sync', 10), { mailbox: 'inbox' })
  await openInvite('Invitation: Budget sync')
  const us0 = sends(), usubs0 = S.submissions.length
  const ulabel = await p.evaluate(() => window.bento.store.undoLabel)
  await p.locator('.iv-card .iv-btn', { hasText: /^Maybe$/ }).click()
  await p.locator('.m-sendbar').waitFor()
  ok(await partstat('rsvp-2@example.org') === 'tentative', 'Maybe: tentative in the calendar during the hold')
  await p.locator('.m-sendbar-undo').focus()
  await p.keyboard.press('z')
  await p.locator('.m-toast', { hasText: 'Reply not sent' }).waitFor()
  ok(await p.locator('.m-sendbar').isHidden(), 'z takes it back: the toast goes')
  ok(await partstat('rsvp-2@example.org') === 'needs-action' && await p.evaluate(() => window.bento.store.undoLabel) === ulabel, `and the answer is back to NEEDS-ACTION in one step (${await partstat('rsvp-2@example.org')})`)
  await p.clock.fastForward(6000)
  await p.waitForTimeout(400)
  ok(sends().sub === us0.sub && sends().up === us0.up && S.submissions.length === usubs0, `past the hold, no submission and no upload (${JSON.stringify(sends())})`)
  await p.locator('.iv-card .iv-btn', { hasText: /^Accept$/ }).focus()
  await p.keyboard.press('ControlOrMeta+Shift+Z')
  await p.waitForTimeout(100)
  ok(await partstat('rsvp-2@example.org') === 'needs-action' && sends().sub === us0.sub, `Redo after Undo send does not answer again without a reply (${await partstat('rsvp-2@example.org')})`)
  // A second answer while the first waits replaces it: only the last goes.
  await p.locator('.iv-card .iv-btn', { hasText: /^Accept$/ }).click()
  await p.locator('.m-sendbar').waitFor()
  await p.locator('.iv-card .iv-btn', { hasText: /^Decline$/ }).click()
  // declining removes a stored event: that still asks first, as without an account
  await p.locator('.iv-confirm button', { hasText: /^Remove$/ }).click()
  await p.waitForTimeout(100)
  ok(await partstat('rsvp-2@example.org') === '' && await p.locator('.m-sendbar').textContent().then((x) => !/messages/.test(x)), 'a second answer during the hold replaces the first: one reply waits')
  await p.clock.fastForward(5100)
  await p.locator('.m-toast', { hasText: 'Reply sent' }).waitFor()
  await p.waitForTimeout(300)
  const last = parseIcs(parseMessage([...S.blobs.values()].at(-1).bytes.toString('latin1')).calendar[0].text).events[0]
  ok(S.submissions.length === usubs0 + 1 && last.attendees[0].status === 'declined', `exactly one submission, the Decline (${S.submissions.length - usubs0}, ${last.attendees[0].status})`)

  H('invitation: who answers is the viewer, never a colleague or the invitation\'s words')
  const icsWith = (uid, title, attendees) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//x//EN', 'METHOD:REQUEST', 'BEGIN:VEVENT',
    `UID:${uid}`, 'DTSTAMP:20261201T080000Z', 'DTSTART;TZID=Europe/Berlin:20261204T100000', 'DURATION:PT1H', 'SEQUENCE:0', `SUMMARY:${title}`,
    `ORGANIZER;CN=Olu:mailto:${ORG}`, ...attendees, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')
  const inviteWith = (uid, title, n, attendees) => buildMessage({ from: { name: 'Olu', addr: ORG }, to: [{ name: '', addr: 'me@mock.test' }],
    subject: `Invitation: ${title}`, text: 'Please come.', date: Date.UTC(2026, 11, 1, n), messageId: `${uid}.msg`, calendar: { method: 'REQUEST', text: icsWith(uid, title, attendees) } })
  const sendIt = async () => {
    const n0 = S.submissions.length
    await p.locator('.iv-card .iv-btn', { hasText: /^Accept$/ }).click()
    await p.locator('.m-sendbar').waitFor()
    await p.clock.fastForward(5100)
    await p.locator('.m-toast', { hasText: 'Reply sent' }).last().waitFor()
    await p.waitForTimeout(300)
    const sub = S.submissions.at(-1)
    const raw = [...S.blobs.values()].at(-1).bytes.toString('latin1')
    return { n: S.submissions.length - n0, sub, msg: parseMessage(raw), ev: parseIcs(parseMessage(raw).calendar[0].text).events[0] }
  }
  // The account also sends as *@team.test; the invitation names two
  // colleagues there and not the viewer's own address.
  S.addEmail(inviteWith('rsvp-3@example.org', 'Team offsite', 11, ['ATTENDEE;CN=Alice;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:alice@team.test', 'ATTENDEE;CN=Carl;PARTSTAT=NEEDS-ACTION:mailto:carl@team.test']), { mailbox: 'inbox' })
  await openInvite('Invitation: Team offsite')
  const where3 = await p.locator('.iv-where').textContent()
  ok(/as me@mock\.test/.test(where3) && !/team\.test/.test(where3), `a domain-wide identity does not make a colleague "me": the card says the viewer's own address (${where3})`)
  const r3 = await sendIt()
  ok(r3.n === 1 && r3.sub.identityId === 'I1' && r3.msg.from[0]?.addr === 'me@mock.test' && JSON.stringify(r3.ev.attendees.map((a) => a.addr)) === JSON.stringify(['me@mock.test']),
    `the reply is from the viewer, never Alice's acceptance (${r3.sub.identityId} ${r3.msg.from[0]?.addr} ${JSON.stringify(r3.ev.attendees.map((a) => a.addr))})`)
  // The invitation names the viewer with a display name of its sender's choosing.
  S.addEmail(inviteWith('rsvp-4@example.org', 'Vendor call', 12, ['ATTENDEE;CN="Mallory Impostor";PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:me@mock.test']), { mailbox: 'inbox' })
  await openInvite('Invitation: Vendor call')
  const r4 = await sendIt()
  ok(r4.n === 1 && r4.msg.from[0]?.name === 'Me' && r4.ev.attendees[0]?.name === 'Me' && !/Mallory/.test(r4.msg.headers?.from ?? JSON.stringify(r4.msg.from)),
    `the reply carries the viewer's own name, not the invitation's (${JSON.stringify(r4.msg.from)} ${JSON.stringify(r4.ev.attendees)})`)

  H('send: a message holding the token is never sent')
  const up2 = sends().up
  await compose('dee@example.org', 'Leaky', `the key is ${TOKEN}`)
  await p.keyboard.press('ControlOrMeta+Enter')
  await p.waitForTimeout(300)
  ok(await p.locator('.mv-compose').count() === 1 && await p.locator('.m-sendbar').isHidden(), 'the composer stays open and nothing is held')
  ok(/message/.test(await p.locator('.m-alert-text').textContent()) && !(await p.locator('.m-alert-text').textContent()).includes(TOKEN), 'the alert names the place, never the token')
  ok(sends().up === up2, 'and nothing was uploaded')
  await p.locator('.mv-compose .mv-dialog-cancel').click()
  await p.click('.m-alert-x')

  H('send: the hold is a preference, and every key is listed')
  await p.keyboard.press('ControlOrMeta+,')
  ok(await p.locator('.m-pref-undo').inputValue() === '5', 'Preferences shows the undo window chosen')
  await p.locator('.m-pref-undo').selectOption('20')
  ok(await p.evaluate(() => localStorage.getItem('bento-mail-undo-send')) === '20', 'and keeps a new one on this device')
  await p.evaluate(() => localStorage.setItem('bento-mail-undo-send', '5'))
  await p.keyboard.press('Escape')
  await p.keyboard.press('?')
  const sheet = await p.locator('.mv-dialog').last().textContent()
  ok(/Undo send/.test(sheet) && /Send, in the composer/.test(sheet), 'the shortcut sheet lists z (Undo send) and ⌘↵ (Send)')
  await p.keyboard.press('Escape')

  H('the sheet by keyboard, and the bar on a phone')
  await p.locator('.m-sync').focus()
  await p.keyboard.press('Enter')
  await p.locator('.m-accounts').waitFor()
  ok(/127\.0\.0\.1/.test(await p.locator('.m-acct-addr').first().textContent()), 'each account shows the host its token goes to')
  await p.locator('.m-acct-acts [data-act="sync"]').first().focus()
  await p.keyboard.press('Enter')
  await p.waitForSelector('.m-sync[data-state="connected"]')
  await p.waitForTimeout(50)
  ok(await p.evaluate(() => document.activeElement?.dataset.act === 'sync'), 'Enter on Sync now keeps the focus there while the list repaints, not on the page behind the sheet')
  await p.keyboard.press('Escape')
  await p.setViewportSize({ width: 380, height: 800 })
  const overflow = await p.evaluate(() => [...document.querySelectorAll('.m-bar button')].filter((b) => b.offsetParent)
    .map((b) => b.getBoundingClientRect().right).filter((r) => r > innerWidth + 0.5).length)
  ok(overflow === 0 && await p.locator('.m-sync').isVisible(), `at phone width the status fits in the bar and pushes nothing off screen (${overflow} past the edge)`)
  // Fitting to the pixel is not fitting: the row above passed here and failed
  // on a machine with a wider font. So: a narrower phone, wider letters, and
  // the bar's own end padding still clear.
  const wide = await p.addStyleTag({ content: '.m-bar * { letter-spacing: .6px !important }' })
  await p.setViewportSize({ width: 360, height: 800 })
  const spare = await p.evaluate(() => innerWidth - Math.max(...[...document.querySelectorAll('.m-bar button')].filter((b) => b.offsetParent).map((b) => b.getBoundingClientRect().right)))
  ok(spare >= 13.5, `and with room to spare: 360 px wide, in wider letters, the last button clears the bar's padding (${spare.toFixed(1)}px left)`)
  await wide.evaluate((n) => n.remove())
  await p.setViewportSize({ width: 380, height: 800 })
  await p.setViewportSize({ width: 1280, height: 900 })

  H('send: closing the tab during the hold sends nothing')
  const gone0 = sends()
  const reqs1 = mock.requests.length
  await compose('eve@example.org', 'Closed tab', 'Never goes.')
  await p.keyboard.press('ControlOrMeta+Enter')
  await p.locator('.m-sendbar').waitFor()
  await p.close()
  await new Promise((r) => setTimeout(r, 1000))
  const gone1 = sends()
  ok(gone1.up === gone0.up && gone1.sub === gone0.sub && mock.requests.length === reqs1, `nothing was requested (${JSON.stringify(gone1)})`)

  H('the saved file, opened again')
  const before = mock.requests.length
  const q = await context.newPage()
  q.setDefaultTimeout(8000)
  q.on('pageerror', (e) => errors.push(e.message))
  const dir = mkdtempSync(join(tmpdir(), 'bento-mail-jmap-'))
  const reopened = join(dir, 'Saved.bento.html')
  writeFileSync(reopened, saved, 'latin1')
  await q.goto(pathToFileURL(reopened).href)
  await q.waitForFunction(() => window.bento?.doc)
  ok(await q.evaluate(() => window.bento.doc.accounts.some((a) => a.kind === 'jmap' && a.name === 'Work')), 'the account\'s descriptor is there')
  await q.waitForSelector('.m-sync[data-state="signedout"]')
  ok(/Sign in/.test(await q.locator('.m-sync').textContent()), 'the bar says sign in')
  await q.click('.m-sync')
  const st = await q.locator('.m-acct-status-text').first().textContent()
  ok(/Sign in again/.test(st), `the sheet says sign in again (${st})`)
  ok(mock.requests.length === before, 'and nothing was requested without a token')
  ok(Object.keys(await remote(q)).length === 0, 'no server mail is shown before signing in')
  await q.locator('.m-acct-acts button', { hasText: 'Sign in' }).click()
  ok(/127\.0\.0\.1/.test(await q.locator('.m-acct-where').textContent()), 'signing in says which host the token is sent to')
  await q.keyboard.type(TOKEN.slice(0, 6))
  // anything that repaints the list (here an edit) must not eat a half-typed token
  await q.evaluate(() => window.bento.store.commit((d) => { d.title = `${d.title} ` }, 'rig'))
  await q.waitForTimeout(50)
  ok(await q.evaluate(() => document.activeElement?.dataset.act === 'token' && document.activeElement.value.length === 6),
    'a repaint while the token is being typed keeps what was typed, and the focus')
  await q.keyboard.type(TOKEN.slice(6))
  await q.keyboard.press('Enter')
  await q.waitForSelector('.m-sync[data-state="connected"]')
  // two messages, Fresh news, and the four invitations
  ok(await remote(q).then((r) => r.inbox?.length === 7), 'signing in brings the mail back')

  H('a server draft edited here is kept in the file')
  await q.evaluate(() => localStorage.setItem('bento-mail-from', 'Me <me@mock.test>'))
  await q.keyboard.press('Escape')                // the accounts sheet
  await q.locator('.mv-overlay').waitFor({ state: 'detached' })
  await q.locator('.mv-side-item[data-role="drafts"]').click()
  await q.locator('.mv-row', { hasText: 'Unfinished' }).click()
  await q.locator('.mv-compose textarea:visible, .mv-compose [contenteditable="true"]:visible').first().focus()
  await q.keyboard.press('ControlOrMeta+Home')
  await q.keyboard.type('Finished at last. ')
  await q.locator('.mv-compose button', { hasText: /^Save draft$/ }).click()
  await q.waitForFunction(() => /Saved to Drafts/.test(document.querySelector('.m-toast')?.textContent ?? ''))
  const kept = await q.evaluate(() => JSON.parse(window.bento.serialize()).folders.find((f) => f.role === 'drafts')?.messages.map((m) => [m.raw.includes('Finished at last.'), 'acct' in m, m.id.startsWith('r:')]))
  ok(JSON.stringify(kept) === '[[true,false,false]]', `"Saved to Drafts" is true of the file: the edit is in it, as mail of its own (${JSON.stringify(kept)})`)
  ok((await remote(q)).drafts?.length === 1, 'and the server\'s draft is still shown as the server has it')

  H('remove')
  await q.evaluate(() => window.bento.commands.run('app.accounts'))
  await q.locator('.m-acct-acts button', { hasText: 'Remove' }).click()
  await q.locator('.mv-dialog .mv-danger').click()
  await q.waitForFunction(() => !window.bento.doc.accounts.some((a) => a.kind === 'jmap'))
  ok(Object.keys(await remote(q)).length === 0, 'Remove takes the account\'s mail out of view')
  ok(await q.locator('.m-sync').isHidden(), 'and the bar\'s status goes')
  ok(!(await q.evaluate(() => window.bento.serialize())).includes(mock.sessionUrl), 'and the descriptor leaves the file')
  H('send later: the server holds it')
  {
    // A server that holds mail for a day, and a viewer in Berlin on a Monday
    // afternoon. The mock's clock follows the page's, jumps included.
    const T = Date.parse('2026-12-21T14:00:00Z')            // Monday 15:00 in Berlin
    let jumped = 0
    const skew = T - Date.now()
    const m2 = await startJmapMock({ futureRelease: 86400, now: () => Date.now() + skew + jumped })
    const S2 = m2.store
    S2.addEmail(msg(0, 'Hello there', 'Hi.'), { mailbox: 'inbox' })
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Berlin', locale: 'en-US' })
    const stray2 = []
    await ctx2.route(/^https?:/, (r) => (r.request().url().startsWith(m2.url) ? r.continue() : (stray2.push(r.request().url()), r.abort())))
    const w = await ctx2.newPage()
    w.setDefaultTimeout(8000)
    w.on('pageerror', (e) => errors.push(e.message))
    await w.clock.install({ time: T })
    const ff = async (ms) => { jumped += ms; await w.clock.fastForward(ms) }
    await w.goto(SHELL)
    await w.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))
    await w.evaluate(() => { localStorage.setItem('bento-mail-from', 'Me <me@mock.test>'); localStorage.setItem('bento-mail-undo-send', '5') })
    await w.evaluate(() => window.bento.commands.run('app.accounts'))
    await w.locator('.m-acct-url').focus()
    await w.keyboard.type(m2.sessionUrl)
    await w.keyboard.press('Tab')
    await w.keyboard.type(m2.token)
    await w.keyboard.press('Enter')
    await w.waitForSelector('.m-sync[data-state="connected"]')
    await w.keyboard.press('Escape')
    const subs2 = (from = 0) => m2.requests.filter((r) => r.kind === 'api').slice(from).flatMap((r) => JSON.parse(r.body).methodCalls).filter((c) => c[0] === 'EmailSubmission/set')
    await w.locator('.mv-side-item[data-list="scheduled"]').waitFor()
    ok(true, 'a server that holds mail: the sidebar has a Scheduled list')

    await w.keyboard.press('c')
    await w.locator('.mv-compose .m-send-btn').waitFor()
    await w.keyboard.type('bo@example.org')
    await w.keyboard.press('Tab'); await w.keyboard.press('Tab')
    await w.keyboard.type('See you tomorrow')
    await w.keyboard.press('Tab')
    await w.keyboard.type('Morning note.')
    ok(await w.locator('.mv-compose .m-later-btn').count() === 1, 'the composer offers Send later… next to Send')
    await w.keyboard.press('ControlOrMeta+Shift+Enter')
    await w.locator('.m-later').waitFor()
    const presets = await w.locator('.m-later-preset').evaluateAll((bs) => bs.map((b) => [b.dataset.preset, b.disabled, b.textContent]))
    const tom = presets.find((x) => x[0] === 'tomorrow')
    ok(presets.length === 3 && tom[1] === false && /Tue, Dec 22, 2026, 8:00/.test(tom[2]),
      `⌘⇧↵ opens Send later; Tomorrow 8:00 is in the viewer's zone (${JSON.stringify(presets)})`)
    ok(presets.find((x) => x[0] === 'monday')[1] === true, 'Monday 8:00, past what the server holds, is not offered')
    // a custom time past the limit is refused, in words
    await w.locator('.m-later-input').fill('2026-12-23T09:00')
    await w.locator('.m-later .mv-dialog-foot .mv-primary').click()
    const lerr = await w.locator('.m-later-err').textContent()
    ok(/up to 24 hours ahead/.test(lerr) && await w.locator('.m-later').count() === 1, `a custom time past it is refused, and the sheet stays (${lerr})`)
    await w.locator('.m-later-preset[data-preset="hour"]').focus()
    await w.keyboard.press('ArrowDown')
    ok(await w.evaluate(() => document.activeElement?.dataset.preset) === 'tomorrow', 'the arrow keys move between the presets')
    const sub0 = subs2().length
    await w.keyboard.press('Enter')
    await w.locator('.m-later').waitFor({ state: 'detached' })
    await w.locator('.m-sendbar').waitFor()
    const bar = await w.locator('.m-sendbar').textContent()
    ok(await w.locator('.mv-compose').count() === 0 && /Scheduling/.test(bar), `Enter picks it: the composer closes and the Undo hold runs first (${bar})`)
    ok(subs2().length === sub0, 'nothing is submitted during the hold')
    await ff(5100)
    await w.locator('.m-toast', { hasText: 'Scheduled for' }).waitFor()
    const made = subs2().slice(sub0)
    const env = made[0]?.[1].create && Object.values(made[0][1].create)[0].envelope
    ok(made.length === 1 && env?.mailFrom.parameters.HOLDUNTIL === '2026-12-22T07:00:00Z',
      `exactly one EmailSubmission/set, HOLDUNTIL at 8:00 Berlin = 07:00Z (${JSON.stringify(made.map((c) => c[1].create))})`)
    ok(S2.submissions.length === 1 && S2.undoStatus(S2.submissions[0]) === 'pending', 'the server holds it')

    await w.locator('.mv-side-item[data-list="scheduled"]').click()
    await w.locator('.m-sched-row').waitFor()
    const row = await w.locator('.m-sched-row').textContent()
    ok(/See you tomorrow/.test(row) && /Sends Tue, Dec 22, 2026, 8:00/.test(row) && /bo@example\.org/.test(row),
      `the Scheduled list shows it with its send time (${row})`)
    ok(/1/.test(await w.locator('.mv-side-item[data-list="scheduled"]').textContent()) && /1 message/.test(await w.locator('.mv-list-count:visible').textContent()), 'and counts it')

    const api0 = m2.requests.filter((r) => r.kind === 'api').length
    await w.locator('.m-sched-cancel').focus()
    await w.keyboard.press('Enter')
    await w.locator('.m-toast', { hasText: 'Send cancelled' }).waitFor()
    const cancel = subs2(api0)
    ok(cancel.length === 1 && JSON.stringify(cancel[0][1].update) === JSON.stringify({ [S2.submissions[0].id]: { undoStatus: 'canceled' } }),
      `Cancel send: one EmailSubmission/set update undoStatus canceled (${JSON.stringify(cancel.map((c) => c[1].update))})`)
    const e2 = S2.emails.get(S2.submissions[0].emailId)
    ok(S2.submissions[0].undoStatus === 'canceled' && [...e2.mailboxIds].join() === S2.mailboxId('drafts') && e2.keywords.has('$draft'), 'the server has it back in Drafts, as a draft')
    await w.waitForFunction(() => window.bento.doc.folders.find((f) => f.role === 'drafts')?.messages.some((m) => m.acct && m.sum.subject === 'See you tomorrow'))
    ok(true, 'and a sync shows it in Drafts')
    await w.locator('.m-sched .mv-rows-none').waitFor()
    ok(/Nothing is scheduled/.test(await w.locator('.m-sched').textContent()), 'the Scheduled list is empty')

    // a sheet left open for two hours: In 1 hour is an hour from the pick,
    // never a time already past (which the server would send at once)
    await w.keyboard.press('c')
    await w.locator('.mv-compose .m-later-btn').waitFor()
    await w.keyboard.type('dee@example.org')
    await w.keyboard.press('Tab'); await w.keyboard.press('Tab')
    await w.keyboard.type('Left open')
    await w.keyboard.press('ControlOrMeta+Shift+Enter')
    await w.locator('.m-later').waitFor()
    await ff(2 * 3600000)
    const stalePick = await w.evaluate(() => Date.now())
    const subStale = S2.submissions.length
    ok(await w.evaluate(() => document.activeElement?.dataset.preset) === 'hour', 'the sheet opens on In 1 hour')
    await w.keyboard.press('Enter')
    await w.locator('.m-sendbar').waitFor()
    await ff(5100)
    await w.locator('.m-toast', { hasText: /Scheduled for|Message sent/ }).waitFor()
    const staleSub = S2.submissions[subStale]
    ok(!!staleSub && staleSub.sendAt - stalePick >= 3600000 && S2.undoStatus(staleSub) === 'pending',
      `left open for two hours, In 1 hour is still an hour from the pick and held (${staleSub && new Date(staleSub.sendAt).toISOString()}, picked ${new Date(stalePick).toISOString()})`)
    if (staleSub && S2.undoStatus(staleSub) === 'pending') {
      await w.locator('.m-sched-row', { hasText: 'Left open' }).waitFor()
      await w.locator('.m-sched-row', { hasText: 'Left open' }).locator('.m-sched-cancel').focus()
      await w.keyboard.press('Enter')
      await w.locator('.m-sched-row', { hasText: 'Left open' }).waitFor({ state: 'detached' })
    }

    // Undo send covers a Send later too: while it is held, z and ⌘Z take the
    // scheduling back, never the edit before it (once the server has it, the
    // way back is Cancel send, above)
    await w.locator('.mv-side-item[data-role="inbox"]').click()
    await w.evaluate(() => window.bento.store.commit((d) => { d.title = 'Edited before' }, 'Rename'))
    const steps = () => w.evaluate(() => window.bento.store.undoLabel)
    ok(await steps() === 'Rename', 'an edit is the last undo step')
    const lateSubs = S2.submissions.length
    for (const key of ['z', 'ControlOrMeta+z']) {
      await w.keyboard.press('c')
      await w.locator('.mv-compose .m-later-btn').waitFor()
      if (!await w.locator('.mv-compose').textContent().then((x) => /eve@example/.test(x))) {
        await w.keyboard.type('eve@example.org')
        await w.keyboard.press('Tab'); await w.keyboard.press('Tab')
        await w.keyboard.type(`Held ${key}`)
      }
      await w.keyboard.press('ControlOrMeta+Shift+Enter')
      await w.locator('.m-later').waitFor()
      await w.keyboard.press('Enter')
      await w.locator('.m-sendbar').waitFor()
      await w.keyboard.press(key)
      await w.locator('.mv-compose .m-later-btn').waitFor()
      const subj = await w.locator('.mv-compose input').evaluateAll((xs) => xs.map((x) => x.value).join('|'))
      await ff(6000)
      ok(await w.locator('.m-sendbar').isHidden() && subj.includes(`Held ${key}`) && S2.submissions.length === lateSubs && await steps() === 'Rename',
        `${key} while a Send later is held: back in the composer, nothing scheduled, the edit before it untouched (${subj}; ${await steps()})`)
      await w.keyboard.press('Escape')
      await w.locator('.mv-dialog', { hasText: 'Discard this message?' }).getByRole('button', { name: 'Discard' }).click()
      await w.locator('.mv-compose').waitFor({ state: 'detached' })
    }
    await w.evaluate(() => window.bento.store.undo())
    await w.locator('.mv-side-item[data-list="scheduled"]').click()

    // schedule again, then go offline: nothing is shown that cannot be vouched for
    await w.keyboard.press('c')
    await w.locator('.mv-compose .m-later-btn').waitFor()
    await w.keyboard.type('cy@example.org')
    await w.keyboard.press('Tab'); await w.keyboard.press('Tab')
    await w.keyboard.type('In an hour')
    const picked = await w.evaluate(() => Date.now())
    await w.locator('.mv-compose .m-later-btn').click()
    await w.locator('.m-later-preset[data-preset="hour"]').click()
    await ff(5100)
    await w.locator('.m-sched-row', { hasText: 'In an hour' }).waitFor()
    const hourAt = S2.submissions.at(-1).sendAt
    ok(hourAt - picked >= 3600000 && hourAt - picked < 3660000 + 2000, `In 1 hour is an hour from when it was picked (${new Date(hourAt).toISOString()})`)
    await ctx2.setOffline(true)
    await w.locator('.m-sched-unknown').waitFor()
    const unk = await w.locator('.m-sched-unknown').textContent()
    ok(/held by your server/.test(unk) && await w.locator('.m-sched-row').count() === 0, `offline, the list says the server holds them and shows none (${unk})`)
    await ctx2.setOffline(false)
    await w.locator('.m-sched-row', { hasText: 'In an hour' }).waitFor()
    ok(true, 'back online, it is asked again and shown')
    ok(stray2.length === 0, `nothing but the mock was requested (${JSON.stringify(stray2)})`)
    await ctx2.close()
    await m2.close()
  }

  ok(stray.length === 0, `nothing but the mock was ever requested (${JSON.stringify(stray)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
  rmSync(dir, { recursive: true, force: true })
} catch (e) {
  ok(false, `stopped: ${String(e.message).split('\n')[0]}`)
} finally {
  await browser.close()
  await mock.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
