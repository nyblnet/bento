// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail: new-sender screening and the split inbox, driven by hand in the built
// shell.  npm run build:single --prefix mail && node scripts/test-mail-screener-browser.mjs
//
// The engine's rules are in test-mail-rules.ts (fast). Here, through the app:
//   - the inbox has tabs, People / Newsletters / Receipts; a newsletter is in
//     Newsletters and not in People; Tab and Shift+Tab are never taken: from
//     the list (j from nothing puts focus there), from nothing, from search or a
//     button they move focus and leave the split alone (no keyboard trap,
//     WCAG 2.1.2); } and { change split from anywhere in the mail view;
//   - the strip is a tablist: tabs with aria-selected and aria-controls on the
//     list, one Tab stop (roving tabindex), ←/→ Home/End move between tabs;
//   - screening is off until turned on; then mail imported from a
//     first-time sender waits in New senders instead of the inbox, as a card;
//   - y (Yes) lets the sender in: the rule is in what a save writes, and the
//     conversation is in the inbox; ⌘Z takes the decision back;
//   - n (No) keeps it out, in "Screened out";
//   - "Move sender to… Newsletters" on a conversation makes a rule and moves it;
//   - a sender's name with markup in it is shown as text, and nothing is
//     requested.
import { buildMessage, summarize } from '../mail/src/mime.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)

const T0 = Date.UTC(2026, 11, 1, 12)
let n = 0
function stored({ from, name = '', subject, head = '', added = 1 }) {
  n++
  const raw = head + buildMessage({ from: { name, addr: from }, to: [{ name: '', addr: 'you@example.com' }], subject, text: 'Hello.\n', date: T0 + n * 60_000, messageId: `m${n}@example.net` })
  return { id: `m-${n}`, raw, sum: summarize(raw), flags: {}, labels: [], added }
}
const ANA = stored({ from: 'ana@example.org', name: 'Ana Ruiz', subject: 'Lunch on Friday?' })
const NEWS = stored({ from: 'letters@weekly.example', name: 'The Weekly', subject: 'Issue 42', head: 'List-Unsubscribe: <mailto:leave@weekly.example>\r\nList-Id: Weekly <weekly.example>\r\n' })
const RECEIPT = stored({ from: 'receipts@shop.example', name: 'Shop', subject: 'Your receipt for order 1001' })
const STRANGER = buildMessage({ from: { name: '<img src=x onerror=window.PWNED=1>Zed', addr: 'zed@stranger.example' }, to: [{ name: '', addr: 'you@example.com' }], subject: 'A first hello', text: 'Hi, we have not met.\n', date: T0 + 3_600_000, messageId: 'zed1@stranger.example' })

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const requests = [], errors = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  const p = await context.newPage()
  p.setDefaultTimeout(4000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  await p.evaluate((msgs) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    d.folders.find((f) => f.role === 'inbox').messages.push(...msgs)
    window.bento.loadDoc(JSON.stringify(d))
  }, [ANA, NEWS, RECEIPT])
  const subjects = () => p.evaluate(() => [...document.querySelectorAll('.mv-rows .mv-row .mv-row-subject')].map((n) => n.textContent))
  const tab = () => p.evaluate(() => document.querySelector('.mv-split[aria-selected="true"]')?.dataset.split ?? '')
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

  H('the split inbox')
  try {
    const tabs = await p.evaluate(() => [...document.querySelectorAll('.mv-splits .mv-split')].map((b) => b.querySelector('.mv-split-name').textContent))
    ok(JSON.stringify(tabs) === JSON.stringify(['People', 'Newsletters', 'Receipts']), `the inbox has three tabs (${JSON.stringify(tabs)})`)
    ok(await tab() === 'people' && JSON.stringify(await subjects()) === JSON.stringify(['Lunch on Friday?']), `People holds the person, not the newsletter or the receipt (${JSON.stringify(await subjects())})`)
    // focus on nothing (just opened): Tab moves focus into the page as always, so it stays reachable
    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.press('Tab')
    ok(await tab() === 'people' && await p.evaluate(() => !!document.activeElement && document.activeElement !== document.body),
      `Tab with focus on nothing moves focus into the page and leaves the split alone (${await tab()})`)
    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.press('j')
    ok(await p.evaluate(() => !!document.activeElement?.closest('.mv-rows')), 'j from nothing puts the focus on the list')
    // no keyboard trap (WCAG 2.1.2): Tab from the list goes on through the
    // page and out of the list, and is never a split key. (Each row's star is a
    // Tab stop on this branch, so it may take a press per row; with the list as
    // one Tab stop it is one press.)
    const outOfList = () => p.evaluate(() => { const a = document.activeElement; return !!a && a !== document.body && !document.querySelector('.mv-rows').contains(a) })
    let presses = 0, splitKept = true
    while (presses < 20 && !(await outOfList())) { await p.keyboard.press('Tab'); presses++; if (await tab() !== 'people') splitKept = false }
    ok(await outOfList() && splitKept && await tab() === 'people',
      `Tab from the list moves focus out of the list, and the split does not change (${presses} presses, ${await tab()}, ${await p.evaluate(() => document.activeElement?.outerHTML.slice(0, 80))})`)
    await p.focus('.mv-rows')
    await p.keyboard.press('Shift+Tab')
    ok(await tab() === 'people' && await p.evaluate(() => { const a = document.activeElement; return !!a && a !== document.body && !document.querySelector('.mv-rows').contains(a) }),
      `Shift+Tab from the list moves focus out of the list too, and the split does not change (${await tab()})`)
    await p.focus('.mv-rows')
    await p.keyboard.press('}')
    ok(await tab() === 'news' && JSON.stringify(await subjects()) === JSON.stringify(['Issue 42']), `} : the next split, Newsletters, holding the newsletter (${await tab()}, ${JSON.stringify(await subjects())})`)
    ok(await p.evaluate(() => !!document.activeElement?.closest('.mv-rows')), 'and focus stays on the list')
    await p.keyboard.press('}')
    ok(await tab() === 'receipts' && JSON.stringify(await subjects()) === JSON.stringify(['Your receipt for order 1001']), `} again: Receipts, holding the receipt (${JSON.stringify(await subjects())})`)
    await p.keyboard.press('{')
    await p.keyboard.press('{')
    ok(await tab() === 'people', `{ twice: back to People (${await tab()})`)
    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.press('}')
    ok(await tab() === 'news', `} with focus on nothing changes split too (${await tab()})`)
    await p.keyboard.press('{')
    await p.focus('.mv-search-input')
    await p.keyboard.press('}')
    ok(await tab() === 'people', '} typed in the search box is text, not a split key')
    await p.fill('.mv-search-input', '')
    await p.evaluate(() => document.activeElement?.blur())
    const counts = await p.evaluate(() => Object.fromEntries([...document.querySelectorAll('.mv-split')].map((b) => [b.dataset.split, b.querySelector('.mv-split-count')?.textContent ?? ''])))
    ok(counts.people === '1' && counts.news === '1' && counts.receipts === '1', `each tab counts its unread conversations (${JSON.stringify(counts)})`)
    await p.focus('.mv-search-input')
    await p.keyboard.press('Tab')
    ok(await tab() === 'people', 'Tab while in the search box does not change split')
    await p.focus('.m-bar button')
    const before = await p.evaluate(() => document.activeElement.outerHTML.slice(0, 60))
    await p.keyboard.press('Tab')
    ok(await tab() === 'people' && await p.evaluate((b) => document.activeElement.outerHTML.slice(0, 60) !== b, before), 'Tab on a bar button moves focus, as Tab does, and leaves the split alone')
    // the strip is a tablist: one Tab stop, the arrows move within it
    const aria = await p.evaluate(() => {
      const list = document.querySelector('[role="tablist"]')
      const tabs = [...list.children]
      const rows = document.querySelector('.mv-rows')
      return {
        allTabs: tabs.every((b) => b.getAttribute('role') === 'tab'),
        controls: tabs.every((b) => rows.id && b.getAttribute('aria-controls') === rows.id),
        selected: tabs.map((b) => b.getAttribute('aria-selected')).join(),
        stops: tabs.map((b) => b.tabIndex).join(),
        // the list is named by its heading (the folder), then by the open tab
        labelled: document.getElementById(rows.getAttribute('aria-labelledby').split(' ').pop())?.dataset.split,
        folder: document.getElementById(rows.getAttribute('aria-labelledby').split(' ')[0])?.textContent,
        label: list.getAttribute('aria-label'),
      }
    })
    ok(aria.allTabs && aria.controls && aria.label, `the strip is a labelled tablist of tabs controlling the list (${JSON.stringify(aria)})`)
    ok(aria.selected === 'true,false,false' && aria.stops === '0,-1,-1' && aria.labelled === 'people' && aria.folder === 'Inbox', `aria-selected on the open tab, which is the one Tab stop and labels the list, after the folder's name (${JSON.stringify(aria)})`)
    await p.click('.mv-split[data-split="news"]')
    ok(await tab() === 'news', 'a click on a tab opens it')
    ok(await p.evaluate(() => document.activeElement?.dataset.split === 'news' && document.activeElement.tabIndex === 0), 'and focus is on it, now the Tab stop')
    // j from the tab goes into the list, and the cursor does not outlive its
    // split: a key must not act on a conversation the open split does not show
    const selected = () => p.evaluate(() => [...document.querySelectorAll('.mv-row[aria-selected="true"] .mv-row-subject')].map((n) => n.textContent).join())
    await p.keyboard.press('j')
    ok(await selected() === 'Issue 42' && await p.evaluate(() => !!document.activeElement?.closest('.mv-rows')), `j from a clicked tab selects its first conversation and puts focus there (${await selected()})`)
    await p.keyboard.press('}')
    await p.keyboard.press('e')
    const filed = await p.evaluate(() => JSON.parse(window.bento.serialize()).folders.find((f) => f.role === 'inbox').messages.length)
    ok(filed === 3 && await tab() === 'receipts' && await selected() === '', `j, } and e: nothing is selected in the new split, and the one left behind is not archived (${filed} in the inbox)`)
    await p.click('.mv-split[data-split="news"]')
    // the cursor must not act once the list stops showing its conversation
    const inInbox = () => p.evaluate(() => JSON.parse(window.bento.serialize()).folders.find((f) => f.role === 'inbox').messages.length)
    const had = await inInbox()
    await p.keyboard.press('j')
    await p.keyboard.press('}')
    await p.keyboard.press('e')
    ok(await inInbox() === had && await tab() === 'receipts', `j, } and e: the conversation left behind in the other split is not archived (${await inInbox()} of ${had} still in the inbox)`)
    await p.click('.mv-split[data-split="news"]')
    await p.keyboard.press('j')
    await p.keyboard.press('/')
    await p.keyboard.type('zzz-no-such-mail')
    await p.waitForFunction(() => !document.querySelector('.mv-row'))
    await p.keyboard.press('Enter')
    await p.keyboard.press('e')
    ok(await inInbox() === had, `j, then a search that hides it, then e: nothing is archived (${await inInbox()} of ${had})`)
    await p.fill('.mv-search-input', '')
    await p.waitForSelector('.mv-row')
    await p.click('.mv-split[data-split="news"]')
    await p.keyboard.press('ArrowRight')
    ok(await tab() === 'receipts' && await p.evaluate(() => document.activeElement?.dataset.split === 'receipts'), `→ on the focused tablist: the next tab, opened and focused (${await tab()})`)
    await p.keyboard.press('ArrowRight')
    ok(await tab() === 'people', `→ on the last tab wraps to the first (${await tab()})`)
    await p.keyboard.press('ArrowLeft')
    ok(await tab() === 'receipts', `← on the first wraps to the last (${await tab()})`)
    await p.keyboard.press('Home')
    ok(await tab() === 'people' && await p.evaluate(() => document.activeElement?.dataset.split === 'people'), `Home: the first tab (${await tab()})`)
    await p.keyboard.press('End')
    ok(await tab() === 'receipts' && await p.evaluate(() => document.activeElement?.dataset.split === 'receipts'), `End: the last tab (${await tab()})`)
    ok(await p.evaluate(() => [...document.querySelectorAll('[role="tab"]')].map((b) => b.tabIndex).join()) === '-1,-1,0', 'the roving tabindex follows the open tab')
    await p.keyboard.press('Tab')
    ok(await tab() === 'receipts' && await p.evaluate(() => document.activeElement?.getAttribute('role') !== 'tab'), 'Tab from a tab leaves the tablist in one step')
    await p.click('.mv-split[data-split="people"]')
    await p.keyboard.press('ArrowRight')
    ok(await tab() === 'news', '→ again: Newsletters')
    await p.focus('.mv-split[data-split="receipts"]')
    await p.keyboard.press(' ')
    ok(await tab() === 'receipts', 'Space on a focused tab opens it')
    await p.click('.mv-split[data-split="people"]')
    await p.focus('.mv-split[data-split="receipts"]')
    await p.keyboard.press('Enter')
    ok(await tab() === 'receipts' && await p.locator('.mv-read-empty:visible').count() === 1, 'Enter on a focused tab opens that tab, and opens no conversation')
    await p.click('.mv-split[data-split="people"]')
  } catch (e) { ok(false, `the split inbox: ${String(e.message).split('\n')[0]}`) }

  H('new-sender screening')
  try {
    ok(await p.evaluate(() => !window.bento.doc.screening), 'off for a mailbox that never turned it on')
    await p.click('.mv-side-item[data-list="new-senders"]')
    ok(await p.locator('.mv-rows-none', { hasText: 'Screening new senders is off.' }).count() === 1, 'its list says it is off, and how it works')
    await p.click('.mv-screen-on')
    ok(await p.evaluate(() => window.bento.doc.screening?.on === true), 'Turn on: the setting is in the file')
    await p.setInputFiles('.mv-file', { name: 'zed.eml', mimeType: 'message/rfc822', buffer: Buffer.from(STRANGER, 'latin1') })
    await p.waitForFunction(() => window.bento.doc.folders.find((f) => f.role === 'inbox').messages.length === 4)
    const cards = await p.evaluate(() => [...document.querySelectorAll('.mv-screen-card')].map((c) => c.dataset.sender))
    ok(JSON.stringify(cards) === JSON.stringify(['zed@stranger.example']), `mail imported from a first-time sender waits in New senders, one card (${JSON.stringify(cards)})`)
    ok(await p.locator('.mv-side-item[data-list="new-senders"] .mv-side-count').textContent() === '1', 'the sidebar counts one sender waiting')
    ok(await p.evaluate(() => document.querySelector('.mv-screen-name').textContent.startsWith('<img') && !document.querySelector('.mv-rows img')), 'a name with markup in it is shown as text')
    await p.click('.mv-side-item[data-role="inbox"]')
    ok(!(await subjects()).includes('A first hello'), `and not in the inbox (${JSON.stringify(await subjects())})`)
    ok(JSON.stringify(await subjects()) === JSON.stringify(['Lunch on Friday?']), 'everyone already in the mailbox is let in')
    const sideN = await p.evaluate(() => document.querySelector('.mv-side-item[data-role="inbox"] .mv-side-count')?.textContent ?? '')
    const unseen = await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'inbox').messages.filter((m) => !m.flags.seen).length)
    ok(sideN === String(unseen - 1), `the inbox's unread count leaves out the mail waiting in New senders (${sideN}, ${unseen} unread in the folder)`)

    await p.click('.mv-side-item[data-list="new-senders"]')
    await p.focus('.mv-rows')
    await p.keyboard.press('j')
    await p.keyboard.press('y')
    const rule = await p.evaluate(() => JSON.parse(window.bento.serialize()).rules)
    ok(rule.length === 1 && rule[0].match.from === 'zed@stranger.example' && rule[0].action.screen === 'in', `j then y: Yes, and the rule is in what a save writes (${JSON.stringify(rule)})`)
    // a row that leaves the list animates out first (listsync.ts), so wait for it
    await p.locator('.mv-screen-card').first().waitFor({ state: 'detached', timeout: 3000 }).catch(() => {})
    ok(await p.locator('.mv-screen-card').count() === 0, 'the card leaves New senders')
    ok(/is in/.test(await p.locator('.m-toast').textContent()), 'a toast says so, with how to undo')
    await p.click('.mv-side-item[data-role="inbox"]')
    ok((await subjects()).includes('A first hello'), `their mail is in the inbox (${JSON.stringify(await subjects())})`)

    await p.keyboard.press(`${mod}+z`)
    ok(await p.evaluate(() => window.bento.doc.rules.length === 0), '⌘Z takes the decision back: no rule')
    ok(!(await subjects()).includes('A first hello'), 'and the conversation leaves the inbox')
    await p.click('.mv-side-item[data-list="new-senders"]')
    ok(await p.locator('.mv-screen-card').count() === 1, 'and waits in New senders again')

    await p.focus('.mv-rows')
    await p.keyboard.press('j')
    await p.keyboard.press('n')
    ok(await p.evaluate(() => window.bento.doc.rules[0]?.action.screen === 'out'), 'n: No, a rule screening the sender out')
    await p.click('.mv-side-item[data-list="screened-out"]')
    ok(JSON.stringify(await subjects()) === JSON.stringify(['A first hello']), `the conversation is in Screened out (${JSON.stringify(await subjects())})`)
    ok(await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'inbox').messages.length === 4), 'and nothing was moved or deleted')
    const sheet = await p.evaluate(async () => { const c = window.bento.commands.all().filter((c) => (c.id.startsWith('mail.screen') || c.id.startsWith('mail.split')) && (c.keys?.length || c.shown)); return c.map((x) => x.keys?.[0] ?? x.shown) })
    ok(JSON.stringify(sheet) === JSON.stringify(['y', 'n', '}', '{']), `the keys are commands, so the shortcut sheet lists them (${JSON.stringify(sheet)})`)
  } catch (e) { ok(false, `new-sender screening: ${String(e.message).split('\n')[0]}`) }

  H('move a sender to a split')
  try {
    await p.click('.mv-side-item[data-role="inbox"]')
    await p.click('.mv-row:has-text("Lunch on Friday?")')
    await p.click('.mv-toolbar button[aria-label="More"]')
    await p.click('.mv-menu-item:has-text("Move sender to")')
    await p.click('.mv-menu-item:has-text("Newsletters")')
    const r = await p.evaluate(() => window.bento.doc.rules.find((r) => r.match.from === 'ana@example.org'))
    ok(r?.action.split === 'news', `"Move sender to… Newsletters" makes a rule (${JSON.stringify(r)})`)
    ok(!(await subjects()).includes('Lunch on Friday?'), 'the conversation leaves People')
    await p.click('.mv-split[data-split="news"]')
    ok((await subjects()).includes('Lunch on Friday?'), `and is in Newsletters (${JSON.stringify(await subjects())})`)
    await p.keyboard.press(`${mod}+z`)
    ok(await p.evaluate(() => !window.bento.doc.rules.some((r) => r.match.from === 'ana@example.org')), 'undo takes it back')
  } catch (e) { ok(false, `move sender: ${String(e.message).split('\n')[0]}`) }

  H('a split of your own is a search kept as a tab')
  try {
    await p.click('.mv-side-item[data-role="inbox"]')
    await p.click('.mv-split-add[aria-label="New split from a search"]')
    await p.fill('.mv-splitdlg input[aria-label="Split name"]', 'Shopping')
    await p.fill('.mv-splitdlg input[aria-label="Conversations that match"]', 'from:@shop.example')
    await p.keyboard.press('Enter')
    const saved = await p.evaluate(() => { const d = JSON.parse(window.bento.serialize()); return { splits: d.splits, rule: d.rules.find((r) => r.match.query) } })
    ok(saved.splits?.length === 1 && saved.splits[0].name === 'Shopping' && saved.rule?.match.query === 'from:@shop.example' && saved.rule.action.split === saved.splits[0].id,
      `the split and its query rule are in what a save writes (${JSON.stringify(saved)})`)
    ok(await tab() === saved.splits[0].id && JSON.stringify(await subjects()) === JSON.stringify(['Your receipt for order 1001']), `its tab opens, with the receipt in it (${JSON.stringify(await subjects())})`)
    await p.click('.mv-split[data-split="receipts"]')
    ok((await subjects()).length === 0, 'and the receipt has left Receipts')
  } catch (e) { ok(false, `a split of your own: ${String(e.message).split('\n')[0]}`) }

  await p.waitForTimeout(200)
  ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests)})`)
  ok(errors.length === 0 && await p.evaluate(() => typeof window.PWNED) === 'undefined', `nothing ran, no page error (${JSON.stringify(errors)})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
