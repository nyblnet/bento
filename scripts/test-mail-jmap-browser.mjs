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
//     the host a token goes to, and the bar's status fits at phone width.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { startJmapMock } from './lib/jmap-mock.mjs'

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
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))
  const remote = (page = p) => page.evaluate(() => {
    const out = {}
    for (const f of window.bento.doc.folders) for (const m of f.messages) if (m.acct) (out[f.role || f.name] ??= []).push(m.sum.subject)
    return out
  })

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
  ok(await remote(q).then((r) => r.inbox?.length === 3), 'signing in brings the mail back')

  H('a server draft edited here is kept in the file')
  await q.evaluate(() => localStorage.setItem('bento-mail-from', 'Me <me@mock.test>'))
  await q.keyboard.press('Escape')                // the accounts sheet
  await q.locator('.mv-overlay').waitFor({ state: 'detached' })
  await q.locator('.mv-side-item[data-role="drafts"]').click()
  await q.locator('.mv-row', { hasText: 'Unfinished' }).click()
  await q.locator('.mv-compose textarea').focus()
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
