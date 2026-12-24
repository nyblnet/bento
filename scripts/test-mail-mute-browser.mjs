// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail Mute, Block and Report spam, driven by real key presses in the
// built shell.  npm run build:single --prefix mail && node scripts/test-mail-mute-browser.mjs
//
//   1. m mutes the conversation under the cursor: it leaves the inbox, the
//      Muted list holds it, and the mute is in serialize().
//   2. An imported .eml that replies to it (In-Reply-To only) does not reach
//      the inbox: it is in the conversation, and the toast counts it.
//   3. Shift+B blocks the sender: their mail already here is in Spam, a new
//      import from them lands in Spam, and the block is in serialize().
//   4. ! reports spam and offers to block; ! in Spam is Not spam.
//   5. Undo (⌘Z) takes back each, one step at a time.
//
// The matching itself is in test-mail-mute.ts (fast). Every request is
// aborted and recorded, and any is a failure.
import { buildMessage, summarize } from '../mail/src/mime.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const T0 = Date.UTC(2026, 11, 1, 9, 0, 0)
const HOUR = 3600_000
const raw = (o) => buildMessage({
  from: { name: o.name ?? '', addr: o.from }, to: [{ name: '', addr: 'you@example.com' }],
  subject: o.subject, text: 'Body.\n', date: o.at, messageId: o.mid, inReplyTo: o.irt, references: o.refs,
})
const stored = (id, o) => { const r = raw(o); return { id, raw: r, sum: summarize(r), flags: { seen: true }, labels: [], added: 1 } }

const INBOX = [
  stored('a', { from: 'ana@example.org', name: 'Ana', subject: 'Endless thread', mid: 'root@x', at: T0 }),
  stored('b', { from: 'ben@example.org', subject: 'Re: Endless thread', mid: 'b@x', irt: 'root@x', refs: ['root@x'], at: T0 + HOUR }),
  stored('p', { from: 'promo@shop.example', name: 'Shop', subject: 'Big sale', mid: 'p@x', at: T0 + 2 * HOUR }),
  stored('q', { from: 'odd@spam.example', subject: 'You won', mid: 'q@x', at: T0 + 3 * HOUR }),
  stored('f', { from: 'friend@example.org', name: 'promo@shop.example', subject: 'Lunch?', mid: 'f@x', at: T0 + 4 * HOUR }),
]
const ARCHIVE = [stored('p2', { from: 'PROMO@shop.example', subject: 'Older sale', mid: 'p2@x', at: T0 - HOUR })]

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const requests = [], errors = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  const p = await context.newPage()
  p.setDefaultTimeout(5000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  await p.evaluate(({ inbox, archive }) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    d.folders.find((f) => f.role === 'inbox').messages.push(...inbox)
    d.folders.find((f) => f.role === 'archive').messages.push(...archive)
    window.bento.loadDoc(JSON.stringify(d))
  }, { inbox: INBOX, archive: ARCHIVE })
  await p.waitForSelector('.mv-row')
  const keys = () => p.evaluate(() => [...document.querySelectorAll('.mv-row')].map((r) => r.dataset.key))
  const doc = () => p.evaluate(() => JSON.parse(window.bento.serialize()))
  const folderOf = (d, id) => d.folders.find((f) => f.messages.some((m) => m.id === id))?.role ?? ''
  const toast = () => p.evaluate(() => document.querySelector('.m-toast')?.textContent ?? '')
  /** put the cursor on a conversation with j, as a person would */
  const cursorTo = async (key) => {
    for (let i = 0; i < 12; i++) {
      if (await p.evaluate(() => document.querySelector('.mv-row.mv-cursor')?.dataset.key) === key) return true
      await p.keyboard.press('j')
    }
    return false
  }
  const goFolder = (role) => p.click(`.mv-side-item[data-role="${role}"]`)
  const eml = (name, o) => ({ name, mimeType: 'message/rfc822', buffer: Buffer.from(raw(o), 'latin1') })
  ok((await keys()).length === 4, `the inbox lists four conversations (${await keys()})`)

  // ── mute
  ok(await cursorTo('a'), 'j reaches the thread')
  await p.keyboard.press('m')
  let d = await doc()
  ok(!(await keys()).includes('a'), `m takes the conversation out of the inbox (${await keys()})`)
  ok(folderOf(d, 'a') === 'archive' && folderOf(d, 'b') === 'archive', 'both its messages are in Archive')
  ok(JSON.stringify(d.mutes?.map((m) => m.key)) === '["root@x"]', `the mute is in serialize(), keyed by the root Message-ID (${JSON.stringify(d.mutes)})`)
  ok(/Muted/.test(await toast()), `the toast says so (${await toast()})`)
  ok(await p.locator('.mv-side-item[data-list="muted"]').count() === 1, 'a Muted list appears in the sidebar')

  // an .eml replying to it, by In-Reply-To alone
  await p.setInputFiles('.mv-file', eml('reply.eml', { from: 'cy@example.org', subject: 'Re: Endless thread', mid: 'c@x', irt: 'b@x', at: T0 + 5 * HOUR }))
  await p.waitForFunction(() => /Imported/.test(document.querySelector('.m-toast')?.textContent ?? ''))
  d = await doc()
  const replyId = d.folders.flatMap((f) => f.messages).find((m) => m.sum.msgid === 'c@x')?.id
  ok(!!replyId && folderOf(d, replyId) === 'archive', `the imported reply is filed in Archive, not the inbox (${folderOf(d, replyId)})`)
  ok((await keys()).length === 3 && !(await keys()).includes('a'), `the inbox still does not show the conversation (${await keys()})`)
  ok(/1 to muted conversations/.test(await toast()), `the import toast counts it (${await toast()})`)
  await p.click('.mv-side-item[data-list="muted"]')
  ok(JSON.stringify(await keys()) === '["a"]', `the Muted list holds the conversation (${await keys()})`)
  await p.keyboard.press('j')
  await p.keyboard.press('Enter')
  ok(await p.locator('.mv-subject-n', { hasText: '3 messages' }).count() === 1, 'and the reply is in it: three messages')
  ok(await p.locator('.mv-pill-muted').count() === 1, 'the open conversation is marked Muted')
  await p.keyboard.press('Escape')

  // undo, step by step (opening the conversation read the new reply: that step first)
  await p.keyboard.press('Control+z')
  ok(!(await doc()).folders.some((f) => f.messages.some((m) => m.sum.msgid === 'c@x' && m.flags.seen)), 'undo: the reply is unread again')
  await p.keyboard.press('Control+z')
  d = await doc()
  ok(!d.folders.some((f) => f.messages.some((m) => m.sum.msgid === 'c@x')), 'undo takes the import back')
  await p.keyboard.press('Control+z')
  d = await doc()
  ok(folderOf(d, 'a') === 'inbox' && d.mutes.length === 0, 'undo again: the conversation is back in the inbox, unmuted')

  // m on a muted conversation unmutes it
  await goFolder('inbox')
  await cursorTo('a')
  await p.keyboard.press('m')
  await goFolder('archive')
  await cursorTo('a')
  await p.keyboard.press('m')
  d = await doc()
  ok(d.mutes.length === 0 && folderOf(d, 'a') === 'archive', 'm on a muted conversation unmutes it, and it stays filed where it is')
  await p.keyboard.press('Control+z')
  await p.keyboard.press('Control+z')

  // ── block
  await goFolder('inbox')
  ok(await cursorTo('p'), 'the cursor on the shop')
  await p.keyboard.press('Shift+B')
  d = await doc()
  ok(folderOf(d, 'p') === 'spam' && folderOf(d, 'p2') === 'spam', `Shift+B: their mail in the inbox and in Archive is in Spam (${folderOf(d, 'p')}, ${folderOf(d, 'p2')})`)
  ok(folderOf(d, 'f') === 'inbox', 'a sender whose display name is the blocked address is not touched')
  ok(JSON.stringify(d.blocks?.map((b) => b.address)) === '["promo@shop.example"]', `the block is in serialize() (${JSON.stringify(d.blocks)})`)
  ok(/2 messages moved to Spam/.test(await toast()), `the toast counts what moved (${await toast()})`)
  await p.setInputFiles('.mv-file', eml('sale.eml', { from: 'Promo@Shop.Example', subject: 'Another sale', mid: 'p3@x', at: T0 + 6 * HOUR }))
  await p.waitForFunction(() => /Imported/.test(document.querySelector('.m-toast')?.textContent ?? ''))
  d = await doc()
  const p3 = d.folders.flatMap((f) => f.messages).find((m) => m.sum.msgid === 'p3@x')?.id
  ok(!!p3 && folderOf(d, p3) === 'spam', `a new import from them lands in Spam (${folderOf(d, p3)})`)
  ok(/1 from blocked senders/.test(await toast()), `and the toast says so (${await toast()})`)
  await p.click('.mv-side-item[data-list="blocked"]')
  ok(await p.locator('.mv-blocked-addr', { hasText: 'promo@shop.example' }).count() === 1, 'Blocked senders lists the address')
  await p.keyboard.press('Escape')
  await p.keyboard.press('Control+z')
  await p.keyboard.press('Control+z')
  d = await doc()
  ok(d.blocks.length === 0 && folderOf(d, 'p') === 'inbox' && folderOf(d, 'p2') === 'archive' && !d.folders.some((f) => f.messages.some((m) => m.sum.msgid === 'p3@x')),
    'undo twice: the import and the block are taken back, each message where it was')

  // ── report spam, then block from the offer, then Not spam
  await goFolder('inbox')
  ok(await cursorTo('q'), 'the cursor on the prize mail')
  await p.keyboard.press('!')
  d = await doc()
  ok(folderOf(d, 'q') === 'spam' && !(await keys()).includes('q'), '! moves the conversation to Spam')
  ok(await p.locator('.mv-offer:not([hidden])', { hasText: 'odd@spam.example' }).count() === 1, 'and offers to block its sender')
  await p.keyboard.press('Shift+B')
  d = await doc()
  ok(JSON.stringify(d.blocks.map((b) => b.address)) === '["odd@spam.example"]' && await p.locator('.mv-offer:not([hidden])').count() === 0, 'Shift+B takes the offer: the sender is blocked')
  await goFolder('spam')
  ok(await cursorTo('q'), 'in Spam, the cursor on it')
  await p.keyboard.press('!')
  d = await doc()
  ok(folderOf(d, 'q') === 'inbox' && d.blocks.length === 0, `! in Spam is Not spam: back in the inbox, and unblocked (${folderOf(d, 'q')}, ${JSON.stringify(d.blocks)})`)
  await p.keyboard.press('Control+z')
  await p.keyboard.press('Control+z')
  await p.keyboard.press('Control+z')
  d = await doc()
  ok(folderOf(d, 'q') === 'inbox' && d.blocks.length === 0, 'three undos take back Not spam, the block and the report')

  // a snooze and a mute on one conversation: the mute wins, since coming back
  // to the inbox is what it refuses; and mail that opens in the place of a
  // muted conversation is marked read, as after Archive
  await goFolder('inbox')
  await p.evaluate(() => window.bento.store.commit((d) => {
    for (const f of d.folders) for (const m of f.messages) if (m.id === 'a' || m.id === 'b') { m.snooze = { wall: '2020-01-01T09:00', tz: 'UTC', set: 1 }; m.remind = { wall: '2020-01-02T09:00', tz: 'UTC', set: 1 } }
    for (const f of d.folders) for (const m of f.messages) if (m.id === 'p') m.flags.seen = false
  }, 'plant'))
  const thread = await p.evaluate(() => [...document.querySelectorAll('.mv-row')].find((r) => /Endless/.test(r.textContent))?.dataset.key)
  ok(!!thread && await cursorTo(thread), 'the cursor on the conversation that is snoozed')
  await p.keyboard.press('Enter')
  await p.keyboard.press('m')
  await p.waitForTimeout(150)
  d = await doc()
  const ab = d.folders.flatMap((f) => f.messages).filter((m) => m.id === 'a' || m.id === 'b')
  ok(d.mutes.length === 1 && ab.every((m) => !m.snooze && !m.remind && !m.back) && !(await p.evaluate(() => [...document.querySelectorAll('.mv-row')].some((r) => /Endless/.test(r.textContent)))),
    `muting a snoozed conversation ends the snooze and the reminder: nothing brings it back (${JSON.stringify(ab.map((m) => [m.id, m.snooze, m.remind]))})`)
  const openNow = await p.evaluate(() => document.querySelector('.mv-subject')?.textContent)
  const unreadOpen = d.folders.flatMap((f) => f.messages).filter((m) => m.sum.subject === openNow && !m.flags.seen).length
  ok(!!openNow && !/Endless/.test(openNow) && unreadOpen === 0, `the next conversation opened in its place, and is marked read (${openNow}, ${unreadOpen} unread)`)
  await p.click('.mv-side-item[data-list="muted"]')
  ok(await p.evaluate(() => [...document.querySelectorAll('.mv-row')].some((r) => /Endless/.test(r.textContent))), 'and the Muted list still finds it')
  await p.keyboard.press('Control+z')
  ok((await doc()).mutes.length === 0, 'one undo takes the mute back')
  await p.keyboard.press('Control+z')

  // undoing the report withdraws the offer: Shift+B must not then block the
  // sender of a report the person took back
  await goFolder('inbox')
  ok(await cursorTo('q'), 'the cursor on the prize mail again')
  await p.keyboard.press('!')
  ok(await p.locator('.mv-offer:not([hidden])').count() === 1, '! offers to block again')
  await p.keyboard.press('Control+z')
  d = await doc()
  ok(folderOf(d, 'q') === 'inbox' && await p.locator('.mv-offer:not([hidden])').count() === 0, 'undoing the report takes the offer down with it')

  // ── the sheet lists the keys
  await p.keyboard.press('?')
  const sheet = await p.evaluate(() => [...document.querySelectorAll('.m-sheet-row .m-sheet-label')].map((n) => n.textContent))
  ok(['Mute or unmute conversation', 'Report spam, or Not spam in Spam', 'Block or unblock sender'].every((l) => sheet.includes(l)), 'the shortcut sheet lists m, ! and Shift+B')
  await p.keyboard.press('Escape')

  ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
