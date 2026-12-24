// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail people, driven by hand in the built shell: the composer's address
// suggestions and the person pane. The index itself is in test-mail-people.ts.
//
//   npm run build:single --prefix mail && node scripts/test-mail-people-browser.mjs
//
// Real key presses throughout. Every request is aborted and recorded, and any
// is a failure: nothing here may look anyone up.
import { buildMessage, summarize } from '../mail/src/mime.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)
/** run a block; a missing control fails its row instead of ending the rig.
 *  A build without the feature at all (no `mail.person` command, no combobox
 *  in the composer) fails every block at once rather than waiting out each
 *  block's timeouts, so a run against an older build ends in seconds. */
let absent = null
const step = async (name, fn) => {
  if (absent) { ok(false, `${name}: ${absent}`); return }
  try { await fn() } catch (e) { ok(false, `${name}: ${String(e.message).split('\n')[0]}`) }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
const requests = [], errors = []
async function open(viewport = { width: 1500, height: 900 }) {
  const context = await browser.newContext({ viewport })
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  await context.addInitScript(() => { try { localStorage.setItem('bento-mail-from', 'You <you@example.com>') } catch {} })
  const p = await context.newPage()
  p.setDefaultTimeout(4000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))
  return p
}
const listState = (p) => p.evaluate(() => {
  const input = document.activeElement
  const list = document.getElementById(input?.getAttribute('aria-controls') ?? '')
  const opts = list && !list.hidden ? [...list.querySelectorAll('[role=option]')] : []
  return {
    role: input?.getAttribute('role'), expanded: input?.getAttribute('aria-expanded'),
    active: input?.getAttribute('aria-activedescendant'), value: input?.value,
    options: opts.map((o) => ({ id: o.id, text: o.textContent, addr: (o.querySelector('.mv-ac-addr') ?? o.querySelector('.mv-ac-name')).textContent, selected: o.getAttribute('aria-selected'), mark: o.querySelector('mark')?.textContent ?? '' })),
    open: !!list && list.isConnected && !list.hidden,
  }
})

try {
  H('autocomplete in To: typing "an" proposes Ana, Enter takes her')
  const p = await open()
  if (!(await p.evaluate(() => window.bento.commands.all().some((c) => c.id === 'mail.person')))) absent = 'this build has no person pane (no mail.person command)'
  await step('compose', async () => {
    await p.keyboard.press('c')
    await p.locator('.mv-compose').waitFor()
    await p.keyboard.type('an')
    await p.waitForFunction(() => document.querySelector('.mv-ac [role=option]'))
    const s = await listState(p)
    ok(s.role === 'combobox' && s.expanded === 'true', `To is a combobox and says it is open (${s.role}, ${s.expanded})`)
    ok(/^Ana Ruiz/.test(s.options[0]?.text ?? '') && s.options[0].text.includes('ana@example.org'), `the first suggestion is Ana, by name and address (${JSON.stringify(s.options.map((o) => o.text))})`)
    ok(s.options[0]?.mark === 'An', `the typed part is highlighted (${JSON.stringify(s.options[0]?.mark)})`)
    ok(s.active === s.options[0]?.id && s.options[0]?.selected === 'true', 'aria-activedescendant names the selected option')
    await p.keyboard.press('Enter')
    const after = await listState(p)
    ok(after.value === 'Ana Ruiz <ana@example.org>, ', `Enter writes "Ana Ruiz <ana@example.org>, " (${JSON.stringify(after.value)})`)
    ok(!after.open && after.expanded === 'false', 'and closes the list')
    ok(await p.locator('.mv-compose').count() === 1, 'the composer is still open')

    await p.keyboard.type('m')
    await p.waitForFunction(() => document.querySelector('.mv-ac [role=option]'))
    const m = await listState(p)
    ok(!m.options.some((o) => o.text.includes('ana@example.org')), 'someone already in the line is not offered again')
    const n = m.options.length
    if (n > 1) {
      await p.keyboard.press('ArrowDown')
      const d = await listState(p)
      ok(d.active === d.options[1].id, '↓ moves the selection')
      await p.keyboard.press('ArrowUp')
    }
    const pick = (await listState(p)).options[0].addr
    await p.keyboard.press('Tab')
    const tabbed = await listState(p)
    ok(tabbed.value.startsWith('Ana Ruiz <ana@example.org>, ') && tabbed.value.endsWith(`<${pick}>, `),
      `Tab takes the selected one too (${JSON.stringify(tabbed.value)})`)
    ok(await p.evaluate(() => document.activeElement?.getAttribute('aria-label')) === 'To', 'and focus stays in To')

    await p.keyboard.type('ben')
    await p.waitForFunction(() => document.querySelector('.mv-ac [role=option]'))
    await p.keyboard.press('Escape')
    ok(!(await listState(p)).open, 'Esc closes the list')
    ok(await p.locator('.mv-compose').count() === 1, 'and only the list: the composer stays')
    await p.keyboard.type(';')
    ok(!(await listState(p)).open, 'a semicolon starts a new, empty fragment: no list')

    // Cc too
    await p.locator('.mv-compose input[aria-label="Cc"]').focus()
    await p.keyboard.type('chi')
    await p.waitForFunction(() => document.querySelector('.mv-ac [role=option]'))
    await p.keyboard.press('Enter')
    ok(/^Chidi Sato <chidi@example\.com>, $/.test(await p.locator('.mv-compose input[aria-label="Cc"]').inputValue()), 'Cc completes the same way')
  })

  H('a hostile name is text, and cut to the field')
  await step('hostile', async () => {
    const q = await open()
    const evil = `<img src=x onerror="window.PWNED=1">\u202Eevil ${'w'.repeat(200)}`
    const raw = buildMessage({ from: { name: evil, addr: 'evil@example.net' }, to: [{ name: 'You', addr: 'you@example.com' }], subject: 'hi', text: 'x\n', date: Date.now() - 3600_000, messageId: 'evil@example.net' })
    await q.evaluate((message) => {
      const d = JSON.parse(window.bento.serialize())
      d.folders.find((f) => f.role === 'inbox').messages.push(message)
      window.bento.loadDoc(JSON.stringify(d))
    }, { id: 'm-evil', raw, sum: summarize(raw), flags: { seen: true }, labels: [], added: 1 })
    await q.keyboard.press('c')
    await q.locator('.mv-compose').waitFor()
    await q.keyboard.type('evil')
    await q.waitForFunction(() => document.querySelector('.mv-ac [role=option]'))
    const r = await q.evaluate(() => {
      const opt = document.querySelector('.mv-ac [role=option]')
      const name = opt.querySelector('.mv-ac-name')
      const list = document.querySelector('.mv-ac').getBoundingClientRect()
      return {
        imgs: document.querySelectorAll('.mv-ac img').length, text: name.textContent,
        cut: name.scrollWidth > name.clientWidth, inside: opt.getBoundingClientRect().right <= list.right + 0.5,
      }
    })
    ok(r.imgs === 0 && r.text.startsWith('<img src=x'), `the name is shown as text, no element made from it (${JSON.stringify(r.text.slice(0, 30))})`)
    ok(!/[\u202a-\u202e]/.test(r.text), 'the right-to-left override is gone')
    ok(r.cut && r.inside, 'the long name is cut inside the list, not past it')
    await q.keyboard.press('Enter')
    const v = await q.locator('.mv-compose input[aria-label="To"]').inputValue()
    ok(v.includes('<evil@example.net>') && v.startsWith('"<img'), `it goes into To quoted, so it reads back as one address (${JSON.stringify(v.slice(0, 24))}…)`)
    ok(await q.evaluate(() => typeof window.PWNED) === 'undefined', 'nothing ran')
    await q.context().close()
  })

  H('the person pane: who a conversation is with')
  await step('pane', async () => {
    await p.keyboard.press('Escape')                  // the composer: it asks before discarding
    if (await p.locator('.mv-dialog .mv-danger').count()) await p.click('.mv-dialog .mv-danger')
    await p.locator('.mv-compose').waitFor({ state: 'detached' })
    await p.click('.mv-row:has-text("Lisbon")')
    await p.locator('.mv-subject').waitFor()
    ok(await p.locator('.mv-people').isHidden(), 'closed until asked for')
    await p.keyboard.press('i')
    await p.locator('.mv-people').waitFor()
    const pane = await p.evaluate(() => {
      const r = document.querySelector('.mv-people').getBoundingClientRect()
      const s = document.querySelector('.mv-read-scroll').getBoundingClientRect()
      const q = (sel) => [...document.querySelectorAll(sel)].map((n) => n.textContent)
      return {
        name: q('.mv-people-name')[0], addr: q('.mv-people-addr')[0],
        stats: q('.mv-people-stat-n'), threads: q('.mv-people-sec[data-kind=threads] .mv-people-row-t'),
        next: q('.mv-people-ev[data-kind=next] .mv-people-ev-title')[0], chips: q('.mv-people-chip'),
        beside: r.left >= s.right - 1 && r.width > 200, pressed: document.querySelector('.mv-people-toggle').getAttribute('aria-pressed'),
      }
    })
    ok(pane.name === 'Ana Ruiz' && pane.addr === 'ana@example.org', `i opens it on Ana, name and address (${pane.name}, ${pane.addr})`)
    ok(pane.beside, 'beside the conversation, not over it')
    ok(JSON.stringify(pane.stats) === '["1","2"]', `one message from you, two from her (${pane.stats})`)
    ok(pane.threads.includes('Invitation: Quarterly planning') && !pane.threads.some((t) => t.startsWith('Lisbon')), `her other conversation is listed (${JSON.stringify(pane.threads)})`)
    ok(pane.next === 'Quarterly review', `her next event, from the calendar (${pane.next})`)
    ok(pane.chips.length === 2 && pane.pressed === 'true', `the others in the thread can be chosen (${pane.chips}); the button shows it is on`)
    const remembered = await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('bento-mail-people-')).map((k) => localStorage.getItem(k)))
    ok(JSON.stringify(remembered) === '["1"]', `open is remembered on this device (${remembered})`)
    ok(!(await p.evaluate(() => window.bento.serialize())).includes('bento-mail-people'), 'and not in the file')

    await p.locator('.mv-people-chip', { hasText: 'Ben Okafor' }).click()
    await p.waitForFunction(() => document.querySelector('.mv-people-name')?.textContent === 'Ben Okafor')
    const files = await p.locator('.mv-people-sec[data-kind=files] .mv-people-row').allTextContents()
    ok(files.length === 1 && files[0].includes('thursday-notes.txt'), `Ben's file, by name and size (${JSON.stringify(files)})`)

    await p.locator('.mv-people-chip', { hasText: 'Ana Ruiz' }).click()
    await p.locator('.mv-people-sec[data-kind=threads] .mv-people-row').first().focus()
    await p.keyboard.press('Enter')
    await p.waitForFunction(() => document.querySelector('.mv-subject')?.textContent === 'Invitation: Quarterly planning')
    ok(true, 'Enter on a conversation in the pane opens it')
    ok(await p.locator('.mv-people').isVisible(), 'and the pane stays, for the new conversation')

    await p.keyboard.press('i')
    ok(await p.locator('.mv-people').isHidden(), 'i hides it again')
    ok(await p.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('bento-mail-people-'))?.[1]) === '0', 'and that is remembered')
    await p.locator('.mv-people-toggle').click()
    ok(await p.locator('.mv-people').isVisible(), 'the toolbar button opens it too')
    ok(await p.evaluate(() => window.bento.commands.all().some((c) => c.id === 'mail.person' && c.keys?.includes('i'))), 'i is a command, so the ? sheet lists it')
  })

  H('a laptop window: a drawer over the conversation, which keeps its width')
  await step('drawer', async () => {
    const r = await open({ width: 1280, height: 800 })
    await r.click('.mv-row:has-text("Lisbon")')
    await r.locator('.mv-subject').waitFor()
    const geo = () => r.evaluate(() => ({
      read: Math.round(document.querySelector('.mv-read-scroll').getBoundingClientRect().width),
      who: Math.round(Math.min(...[...document.querySelectorAll('.mv-msg-who')].map((n) => n.getBoundingClientRect().width))),
    }))
    const before = await geo()
    await r.keyboard.press('i')
    await r.locator('.mv-people').waitFor()
    const after = await geo()
    const d = await r.evaluate(() => {
      const p = document.querySelector('.mv-people').getBoundingClientRect()
      const bar = document.querySelector('.mv-read > .mv-toolbar').getBoundingClientRect()
      const read = document.querySelector('.mv-read').getBoundingClientRect()
      return { right: Math.round(p.right), readRight: Math.round(read.right), top: Math.round(p.top), barBottom: Math.round(bar.bottom), w: Math.round(p.width), focus: document.activeElement?.className }
    })
    ok(after.read === before.read && after.who >= 150, `the conversation keeps its width and its headers lay out (${JSON.stringify({ before, after })})`)
    ok(d.right === d.readRight && d.top >= d.barBottom && d.w >= 240, `a drawer on the reader's edge, under its toolbar (${JSON.stringify(d)})`)
    ok(/mv-people-close/.test(d.focus ?? ''), 'focus moves into it')
    await r.keyboard.press('Escape')
    ok(await r.locator('.mv-people').isHidden() && await r.locator('.mv-subject').isVisible(), 'Esc closes the drawer, and only the drawer')
    ok(/mv-people-toggle/.test(await r.evaluate(() => document.activeElement?.className ?? '')), 'and focus returns to its button')
    await r.keyboard.press('i')
    await r.locator('.mv-people').waitFor()
    await r.click('.mv-row:has-text("Notes from Thursday")')
    await r.waitForFunction(() => document.querySelector('.mv-subject')?.textContent === 'Notes from Thursday')
    ok(await r.locator('.mv-people').isHidden(), 'it is for one conversation: the next one opens without it')
    await r.context().close()
  })

  H('a conversation only Trash holds: the pane still shows who it is with')
  await step('trash', async () => {
    const r = await open()
    const raw = buildMessage({ from: { name: 'Sam Stranger', addr: 'sam@example.net' }, to: [{ name: 'You', addr: 'you@example.com' }], subject: 'Binned note', text: 'x\n', date: Date.now() - 3600_000, messageId: 'binned@example.net' })
    await r.evaluate((message) => {
      const d = JSON.parse(window.bento.serialize())
      d.folders.find((f) => f.role === 'trash').messages.push(message)
      window.bento.loadDoc(JSON.stringify(d))
    }, { id: 'm-binned', raw, sum: summarize(raw), flags: { seen: true }, labels: [], added: 1 })
    await r.locator('.mv-side >> text=Trash').first().click()
    await r.click('.mv-row:has-text("Binned note")')
    await r.locator('.mv-subject').waitFor()
    if (await r.locator('.mv-people').isHidden()) await r.keyboard.press('i')
    await r.locator('.mv-people').waitFor()
    const name = await r.locator('.mv-people-name').textContent().catch(() => null)
    ok(name === 'Sam Stranger', `Sam, by name, though Trash makes no one known (${name})`)
    ok(JSON.stringify(await r.locator('.mv-people-stat-n').allTextContents()) === '["0","0"]', 'with no counts')
    await r.context().close()
  })

  H('a phone: a sheet over the reader, for one conversation')
  await step('phone', async () => {
    // opened (and remembered) on a wide window, then the window becomes a phone's
    const r = await open()
    await r.click('.mv-row:has-text("Lisbon")')
    await r.locator('.mv-subject').waitFor()
    await r.keyboard.press('i')
    await r.locator('.mv-people').waitFor()
    await r.setViewportSize({ width: 390, height: 800 })
    await r.waitForTimeout(100)
    ok(await r.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('bento-mail-people-'))?.[1]) === '1' && await r.locator('.mv-subject').isVisible(),
      'remembered open, the conversation still showing')
    ok(await r.locator('.mv-people').isHidden(), 'it never opens by itself on a phone')
    // the button is in More on a phone: the toolbar holds seven
    await r.locator('.mv-toolbar button[aria-label="More"], .mv-toolbar button[title="More"]').first().click()
    await r.locator('.mv-menu-item', { hasText: 'About this person' }).click()
    await r.locator('.mv-people').waitFor()
    const g = await r.evaluate(() => {
      const b = document.querySelector('.mv-people').getBoundingClientRect()
      return { bottom: Math.round(b.bottom), w: Math.round(b.width), pos: getComputedStyle(document.querySelector('.mv-people')).position, wide: document.documentElement.scrollWidth }
    })
    ok(g.pos === 'fixed' && g.bottom === 800 && g.w === 390, `a sheet along the bottom, full width (${JSON.stringify(g)})`)
    ok(g.wide <= 390, 'no sideways scroll')
    await r.keyboard.press('Escape')
    ok(await r.locator('.mv-people').isHidden(), 'Esc closes the sheet')
    ok(await r.locator('.mv-subject').isVisible(), 'and only the sheet: the conversation stays open')
    await r.context().close()
  })

  await p.waitForTimeout(200)
  ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
