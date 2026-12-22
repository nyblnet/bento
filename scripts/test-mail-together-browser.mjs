#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail: features that meet on the screen.  node scripts/test-mail-together-browser.mjs
//
// Each feature has a rig of its own. These rows are for what one must know of
// another, on the built standalone file: printing and the Answer screen, a
// name given to a conversation and everything that prints or titles it, the
// Files view and a search key, a menu's dialog and the list's cursor, snoozed
// mail and the unread counts, a returned reminder and its nudge; and, against
// the local JMAP mock, what is said and what is written when a server's mail
// is snoozed, muted or handed over.
import { readFileSync } from 'node:fs'
import { startJmapMock } from './lib/jmap-mock.mjs'
import { buildMessage, summarize } from '../mail/src/mime.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)

const NOW = Date.now(), DAY = 86_400_000
const ME = 'you@example.com'
const raw = (id, subject, { from = 'ana@example.org', to = ME, at = NOW - DAY } = {}) => buildMessage({
  from: { name: '', addr: from }, to: [{ name: '', addr: to }], subject, text: `${subject}.\n`, date: at, messageId: `${id}@x.example`,
})
const stored = (id, subject, o = {}) => {
  const r = raw(id, subject, o)
  return { id, raw: r, sum: summarize(r), flags: { seen: !o.unread }, labels: [], added: o.at ?? NOW - DAY, ...(o.more ?? {}) }
}
const AWAY = { wall: '2099-01-01T09:00', tz: 'UTC', set: NOW }

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
const errors = []
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'UTC' })
  const requests = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  const p = await context.newPage()
  p.setDefaultTimeout(6000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.addInitScript(() => { window.print = () => { window.PRINTED = (window.PRINTED ?? 0) + 1 } })
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  const load = (box, more = {}) => p.evaluate(({ box, more }) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    for (const [role, list] of Object.entries(box)) d.folders.find((f) => f.role === role).messages.push(...list)
    window.bento.loadDoc(JSON.stringify({ ...d, threads: [], nudges: undefined, mutes: [], ...more }))
  }, { box, more })
  const subjects = () => p.locator('.mv-rows .mv-row .mv-row-subject').allTextContents()
  const cursor = () => p.evaluate(() => document.querySelector('.mv-row.mv-cursor .mv-row-subject')?.textContent ?? '')
  const blur = () => p.evaluate(() => document.activeElement?.blur())
  const saved = () => p.evaluate(() => JSON.parse(window.bento.serialize()))
  const folderOf = async (id) => (await saved()).folders.find((f) => f.messages.some((m) => m.id === id))?.role

  H('⌘P prints what is on screen')
  await load({ inbox: [stored('one', 'Private one'), stored('two', 'For later', { more: { later: { set: NOW } } })] })
  await p.locator('.mv-row', { hasText: 'Private one' }).click()
  await p.keyboard.press('ControlOrMeta+p')
  ok(await p.evaluate(() => window.PRINTED) === 1, 'control: the open conversation prints')
  await p.evaluate(() => dispatchEvent(new Event('afterprint')))
  await p.keyboard.press('Shift+L')
  await p.getByText('For later').last().waitFor()
  await blur()
  await p.keyboard.press('ControlOrMeta+p')
  ok(await p.evaluate(() => window.PRINTED) === 1 && await p.locator('.mh-print').count() === 0, 'over it, Answer Reply later: the conversation behind the screen is not printed')
  ok(await p.evaluate(() => window.bento.commands.get('mail.print').enabled()) === false, 'nor offered as a command')
  await p.evaluate(() => window.bento.commands.run('mail.print'))

  H('a conversation\'s own name is its name everywhere')
  await load({ inbox: [stored('one', 'Re: Fwd: RE: stuff')] }, { threads: [{ key: 'one@x.example', subject: 'Kitchen quotes' }] })
  ok((await subjects()).join() === 'Kitchen quotes', `the row shows the person's name for it (${await subjects()})`)
  await p.locator('.mv-row').click({ button: 'right' })
  ok(await p.locator('.m-ctx-title').textContent() === 'Kitchen quotes', 'so does its menu')
  await p.keyboard.press('Escape')
  await p.locator('.mv-row').click()
  await p.keyboard.press('ControlOrMeta+p')
  ok(await p.locator('.mh-print-subject').textContent() === 'Kitchen quotes', 'and the printed page')
  await p.evaluate(() => dispatchEvent(new Event('afterprint')))
  await p.locator('.mv-toolbar button[aria-label="More"]').click()
  await p.locator('.mv-menu-item', { hasText: 'Save as new mailbox' }).click()
  ok(await p.locator('.mh-title').inputValue() === 'Kitchen quotes', 'and the new mailbox it is offered as')
  ok(await p.locator('.mh-synced').count() === 0, 'control: with only this file\'s own mail, the dialog says nothing of a server')
  await p.keyboard.press('Escape')

  H('g s from Files shows the search it runs')
  await load({ inbox: [stored('s1', 'Starred'), stored('s2', 'Plain')] })
  await p.evaluate(() => window.bento.store.commit((d) => { d.folders.find((f) => f.role === 'inbox').messages[0].flags.star = true }, 'rig'))
  await blur()
  await p.keyboard.press('Shift+F')
  await p.locator('.mvf').waitFor()
  await p.keyboard.press('g')
  await p.keyboard.press('s')
  ok(!(await p.locator('.mvf').isVisible()) && await p.locator('.mv-rows').isVisible() && (await subjects()).join() === 'Starred', `Files gives way to the starred conversations (${await subjects()})`)

  H('Delete for good from a menu leaves the cursor where it was')
  await load({ trash: [1, 2, 3, 4].map((n) => stored(`t${n}`, `Trash ${n}`, { at: NOW - n * DAY })) })
  await p.locator('.mv-side-item[data-role="trash"]').click()
  await blur()
  await p.keyboard.press('j')
  const at = await cursor()
  await p.locator('.mv-row', { hasText: 'Trash 3' }).click({ button: 'right' })
  await p.locator('.m-ctx-item[data-cmd="mail.delete"]').click()
  await p.locator('.mv-dialog .mv-danger').click()
  ok((await subjects()).join() === 'Trash 1,Trash 2,Trash 4' && await cursor() === at && at === 'Trash 1', `the row is gone and the cursor is still on ${at} (${await cursor()}; ${await subjects()})`)

  H('unread counts are of what the inbox shows')
  await load({ inbox: [stored('u1', 'Asleep', { unread: true, more: { snooze: AWAY } }), stored('u2', 'Read')] })
  await p.locator('.mv-side-item[data-role="inbox"]').click()
  const nums = async () => [await p.locator('.mv-side-item[data-role="inbox"] .mv-side-count').allTextContents(), (await p.locator('.mv-split[data-split="people"]').textContent()).replace(/\D/g, '')].flat().join()
  ok((await subjects()).join() === 'Read' && await nums() === '', `a snoozed unread conversation counts in neither the sidebar nor the split's tab (${await nums()})`)
  await p.evaluate(() => window.bento.store.commit((d) => { delete d.folders.find((f) => f.role === 'inbox').messages[0].snooze }, 'rig'))
  ok(await nums() === '1,1', `control: awake it counts in both (${await nums()})`)

  H('archiving is being done with it: the nudge goes too, at once')
  const sent = (more) => ({ sent: [stored('p1', 'Proposal', { from: ME, to: 'bo@example.org', at: NOW - 5 * DAY, more })], inbox: [stored('u2', 'Other')] })
  await p.evaluate(() => localStorage.setItem('bento-mail-from', 'Me <you@example.com>'))
  await load(sent())
  await p.keyboard.press('ControlOrMeta+,')
  await p.locator('.m-pref-nudges input').check()
  await p.keyboard.press('Escape')
  await load(sent({ back: { why: 'remind', at: NOW - 1000 } }))
  await p.locator('.mv-side-item[data-role="inbox"]').click()
  ok((await subjects())[0] === 'Proposal', `a reminder came back on sent mail that is also unanswered (${await subjects()})`)
  await blur()
  for (let i = 0; i < 3; i++) await p.keyboard.press('k')
  await p.keyboard.press('e')
  ok((await subjects()).join() === 'Other' && await folderOf('p1') === 'sent', `one e takes it out of the inbox, and leaves Sent as it was (${await subjects()})`)
  await p.keyboard.press('ControlOrMeta+z')
  ok((await subjects())[0] === 'Proposal' && !(await saved()).nudges?.dismissed?.length, 'and one ⌘Z brings back both marks')
  await load({ inbox: [stored('c1', 'Contract', { from: 'bo@example.org', at: NOW - 8 * DAY })],
    sent: [{ ...stored('c2', 'Re: Contract', { from: ME, to: 'bo@example.org', at: NOW - 5 * DAY }), ...(() => { const r = buildMessage({ from: { name: '', addr: ME }, to: [{ name: '', addr: 'bo@example.org' }], subject: 'Re: Contract', text: 'Any news.\n', date: NOW - 5 * DAY, messageId: 'c2@x.example', inReplyTo: 'c1@x.example' }); return { raw: r, sum: summarize(r) } })() }] })
  await p.keyboard.press('/')
  await p.keyboard.type('contract')
  await p.keyboard.press('Enter')
  await p.waitForFunction(() => document.querySelectorAll('.mv-row').length === 1)
  await p.locator('.mv-row').click()
  await p.keyboard.press('e')
  ok(await folderOf('c1') === 'archive' && (await saved()).nudges?.dismissed?.length === 1, `archived from a search: the nudge is dismissed there too (${JSON.stringify((await saved()).nudges)})`)
  ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests)})`)
  await context.close()

  H('a server\'s mail: what is said is what happens')
  {
    const mock = await startJmapMock({ futureRelease: 86400 })
    for (const [i, s] of ['Zebra plan', 'Yak notes', 'Xerus list'].entries()) mock.store.addEmail(raw(`srv${i}`, s, { from: `s${i}@example.org`, at: NOW - (i + 1) * DAY }), { mailbox: 'inbox', keywords: { $seen: true } })
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })
    const stray = []
    await ctx2.route(/^https?:/, (r) => (r.request().url().startsWith(mock.url) ? r.continue() : (stray.push(r.request().url()), r.abort())))
    // no save picker: the file goes to a download the rig can read
    await ctx2.addInitScript(() => { delete window.showSaveFilePicker })
    const w = await ctx2.newPage()
    w.setDefaultTimeout(8000)
    w.on('pageerror', (e) => errors.push(e.message))
    await w.goto(SHELL)
    await w.waitForFunction(() => window.bento?.doc)
    await w.evaluate(() => { const d = JSON.parse(window.bento.serialize()); for (const f of d.folders) f.messages = []; window.bento.loadDoc(JSON.stringify(d)) })
    await w.evaluate(() => window.bento.commands.run('app.accounts'))
    await w.locator('.m-acct-url').focus()
    await w.keyboard.type(mock.sessionUrl)
    await w.keyboard.press('Tab')
    await w.keyboard.type(mock.token)
    await w.keyboard.press('Enter')
    await w.waitForSelector('.m-sync[data-state="connected"]')
    await w.keyboard.press('Escape')
    const toast = () => w.locator('.m-toast').textContent()
    const file = () => w.evaluate(() => window.bento.serialize())
    const open = async (s) => { await w.locator('.mv-side-item[data-role="inbox"]').click(); await w.locator('.mv-row', { hasText: s }).click() }

    await open('Zebra plan')
    await w.locator('.mv-toolbar button[aria-label="More"]').click()
    await w.locator('.mv-menu-item', { hasText: 'Save as new mailbox' }).click()
    const said = await w.locator('.mh-what').textContent()
    const synced = await w.locator('.mh-synced').allTextContents()
    ok(synced.length === 1 && /^1 of these messages is on your mail server.*will be stored in the new file/.test(synced[0]), `the dialog says the server's mail will be stored in the new file (${JSON.stringify(synced)})`)
    const [dl] = await Promise.all([w.waitForEvent('download'), w.locator('.mv-dialog .mv-primary').click()])
    const html = readFileSync(await dl.path(), 'utf8')
    const block = /<script[^>]*id="bento-doc"[^>]*>([\s\S]*?)<\/script>/.exec(html)
    const doc = JSON.parse(block[1])
    const got = doc.folders.flatMap((f) => f.messages)
    ok(/1 messages?/.test(said) && got.length === 1 && got[0].sum.subject === 'Zebra plan' && !html.includes(mock.token) && !block[1].includes(mock.url),
      `Save as new mailbox holds the message it counted, and neither the account nor its token (${got.length}: ${said})`)

    await open('Yak notes')
    await w.keyboard.press('h')
    await w.keyboard.press('ArrowDown')
    await w.keyboard.press('Enter')
    ok(/while this window stays open/.test(await toast()) && !/"snooze"/.test(await file()), `snoozed: the toast says it lasts as long as the window (${await toast()})`)
    await open('Xerus list')
    await w.keyboard.press('m')
    const f = await file()
    ok(/will still reach the inbox/.test(await toast()), `muted: the toast does not promise what the server will not do (${await toast()})`)
    ok(JSON.parse(f).mutes.length === 1 && !f.includes('Xerus') && !f.includes('Yak') && !f.includes('Zebra'), 'and no word of the server\'s mail is in the file, its subject included')
    await w.locator('.mv-side-item[data-role="archive"]').click()
    await w.locator('.mv-row', { hasText: 'Xerus list' }).click()
    await w.keyboard.press('Shift+B')
    ok(/server does not know/.test(await toast()), `blocked: the same (${await toast()})`)

    await open('Zebra plan')
    await w.keyboard.press('l')
    await w.locator('.mv-side-item[data-virtual="later"]').click()
    const answerAll = w.locator('.mv-list-head').getByRole('button', { name: /answer/i })
    const there = await answerAll.isVisible()
    await w.locator('.mv-side-item[data-list="scheduled"]').click()
    ok(there && !(await answerAll.isVisible()), 'Answer all belongs to Reply later, and is gone from Scheduled')
    ok(stray.length === 0, `nothing but the mock was requested (${JSON.stringify(stray)})`)
    await ctx2.close()
    await mock.close()
  }
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} catch (e) {
  ok(false, `stopped: ${String(e.stack).split('\n').slice(0, 9).join(' | ')}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
