// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail go-to keys, pressed for real in the built shell.
//
//   npm run build:single --prefix mail && node scripts/test-mail-goto-browser.mjs
//
// g then i shows the Inbox, g s the starred, g t Sent; the hint under the
// window lists the second keys after g and is gone when the wait runs out;
// g l opens the label picker, typing a name and Enter shows that label; g f
// the folder picker, with arrows; Esc cancels a half-typed g and does not
// close the open conversation; g i typed into the search field is text;
// ] and [ open the next and previous conversation; z undoes; the ? sheet
// lists "g then i". The rules themselves are in test-mail-keyseq.ts.
import { summarize, buildMessage } from '../mail/src/mime.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const row = async (m, fn) => { try { await fn() } catch (e) { ok(false, `${m}: ${String(e.message).split('\n')[0]}`) } }

const T0 = Date.UTC(2026, 10, 30, 12)
const msg = (id, subject, extra = {}) => {
  const raw = buildMessage({ from: { name: 'Ana Ruiz', addr: 'ana@example.org' }, to: [{ name: '', addr: 'you@example.com' }],
    subject, text: 'Body.\n', date: T0 - Number(id.slice(1)) * 3600_000, messageId: `${id}@example.org` })
  return { id, raw, sum: summarize(raw), flags: extra.flags ?? { seen: true }, labels: extra.labels ?? [], added: 1 }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  await context.route(/^https?:/, (r) => r.abort())
  const p = await context.newPage()
  p.setDefaultTimeout(4000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))
  await p.evaluate((m) => {
    const d = JSON.parse(window.bento.serialize())
    const by = (r) => d.folders.find((f) => f.role === r)
    for (const f of d.folders) f.messages = []
    d.labels = [{ id: 'l-travel', name: 'Travel', color: '#3E63DD' }, { id: 'l-receipts', name: 'Receipts' }]
    by('inbox').messages.push(m.a, m.b, m.c)
    by('sent').messages.push(m.s)
    by('archive')?.messages.push(m.r)
    d.folders.push({ id: 'f-projects', name: 'Projects', messages: [m.p] })
    window.bento.loadDoc(JSON.stringify(d))
  }, {
    a: msg('m1', 'Inbox one', { flags: { seen: true, star: true } }), b: msg('m2', 'Inbox two', { labels: ['l-travel'] }), c: msg('m3', 'Inbox three'),
    s: msg('m4', 'Sent one'), r: msg('m5', 'Archived one'), p: msg('m6', 'Project one'),
  })
  await p.waitForFunction(() => document.querySelectorAll('.mv-row').length === 3)
  ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the page is visible (timers and frames run)')
  const subjects = () => p.evaluate(() => [...document.querySelectorAll('.mv-row')].map((r) => r.textContent))
  const title = () => p.locator('.mv-list-title:visible').textContent()
  const hint = p.locator('.m-seqhint')

  await row('g t, then g i', async () => {
    await p.keyboard.press('g')
    await p.keyboard.press('t')
    const t1 = await title(), s1 = await subjects()
    ok(t1 === 'Sent' && s1.length === 1 && /Sent one/.test(s1[0]), `g then t shows Sent (${t1}: ${s1.length} rows)`)
    await p.keyboard.press('g')
    await p.keyboard.press('i')
    const t2 = await title(), s2 = await subjects()
    ok(t2 === 'Inbox' && s2.length === 3, `g then i shows the Inbox (${t2}: ${s2.length} rows)`)
  })

  await row('the hint', async () => {
    ok(await hint.isHidden(), 'no hint before g')
    await p.keyboard.press('g')
    await hint.waitFor({ state: 'visible', timeout: 500 })
    const text = await hint.textContent()
    ok(/Inbox/.test(text) && /Starred/.test(text) && /Sent/.test(text) && /Label/.test(text) && /Calendar/.test(text), `after g the hint lists the second keys (${text})`)
    const t0 = Date.now()
    await hint.waitFor({ state: 'hidden', timeout: 3000 })
    const gone = Date.now() - t0
    ok(gone > 700 && gone < 2500, `and is gone when the wait runs out (${gone} ms)`)
    await p.keyboard.press('i')
    ok(await title() === 'Inbox' && (await subjects()).length === 3, 'an i after the wait is an ordinary key: nothing moved')
  })

  await row('g s', async () => {
    await p.keyboard.press('g')
    await p.keyboard.press('s')
    const s = await subjects()
    ok(s.length === 1 && /Inbox one/.test(s[0]), `g then s shows the starred (${s.length} rows)`)
    ok(await p.inputValue('.mv-search-input') === 'is:starred', 'as the search is:starred, so Esc leaves it')
    await p.keyboard.press('Escape')
    ok((await subjects()).length === 3, 'Esc clears it')
  })

  await row('g l', async () => {
    await p.keyboard.press('g')
    await p.keyboard.press('l')
    await p.locator('.m-pick').waitFor()
    const field = p.locator('.m-pick-field')
    ok(await field.evaluate((n) => n === document.activeElement && n.getAttribute('role') === 'combobox'), 'g then l opens the label picker, its field focused')
    ok(await p.locator('.m-pick [role="listbox"] [role="option"]').count() === 2, 'listing both labels as options')
    await p.keyboard.type('trav')
    ok(await p.locator('.m-pick [role="option"]').count() === 1, 'typing filters it')
    await p.keyboard.press('Enter')
    ok(await p.locator('.m-pick').count() === 0, 'Enter closes it')
    const t1 = await title(), s1 = await subjects()
    ok(t1 === 'Travel' && s1.length === 1 && /Inbox two/.test(s1[0]), `and shows that label (${t1}: ${s1.length} rows)`)
  })

  await row('g f', async () => {
    await p.keyboard.press('g')
    await p.keyboard.press('f')
    await p.locator('.m-pick').waitFor()
    await p.keyboard.type('pro')
    await p.keyboard.press('Enter')
    ok(await title() === 'Projects', `g then f, "pro", Enter shows the folder (${await title()})`)
    await p.keyboard.press('g')
    await p.keyboard.press('f')
    await p.keyboard.press('ArrowDown')
    const active = await p.evaluate(() => document.getElementById(document.querySelector('.m-pick-field').getAttribute('aria-activedescendant'))?.textContent)
    await p.keyboard.press('Enter')
    ok(await title() === active, `↓ then Enter goes to the second folder (${active})`)
    await p.keyboard.press('g')
    await p.keyboard.press('f')
    await p.keyboard.press('Escape')
    ok(await p.locator('.m-pick').count() === 0 && await title() === active, 'Esc closes the picker and changes nothing')
  })

  await row('Esc and the open conversation', async () => {
    await p.keyboard.press('g')
    await p.keyboard.press('i')
    await p.keyboard.press('j')
    await p.keyboard.press('Enter')
    await p.locator('.mv-row.mv-open').waitFor()
    await p.keyboard.press('g')
    await p.keyboard.press('Escape')
    ok(await hint.isHidden(), 'Esc after g hides the hint')
    ok(await p.locator('.mv-row.mv-open').count() === 1 && await p.evaluate(() => document.querySelector('.mv').dataset.pane) === 'reader', 'and cancels only the g: the conversation stays open')
    await p.keyboard.press('g')
    await p.keyboard.press('e')
    ok((await subjects()).length === 3, 'g then e (no such sequence) archives nothing')
  })

  await row('[ and ]', async () => {
    const open = () => p.evaluate(() => document.querySelector('.mv-row.mv-open') && document.querySelector('.mv-subject')?.textContent)
    const before = await open()
    await p.keyboard.press(']')
    const after = await open()
    ok(before !== after && after === 'Inbox two', `] opens the next conversation (${before} → ${after})`)
    await p.keyboard.press('[')
    ok(before === 'Inbox one' && await open() === before, '[ opens the previous one')
  })

  await row('typing', async () => {
    await p.keyboard.press('g')
    await p.keyboard.press('t')
    await p.keyboard.press('/')
    await p.keyboard.type('gi')
    ok(await p.inputValue('.mv-search-input') === 'gi' && await hint.isHidden(), 'g i typed into the search field is text, with no hint')
    await p.keyboard.press('Escape')
    await p.keyboard.press('Escape')
    ok(await title() === 'Sent', `and went nowhere (${await title()})`)
  })

  await row('g c and g m', async () => {
    await p.keyboard.press('g')
    await p.keyboard.press('c')
    ok(await p.locator('.m-view-calendar').isVisible(), 'g then c shows the calendar')
    await p.keyboard.press('g')
    await p.keyboard.press('i')
    ok(await p.locator('.m-view-mail').isVisible() && await title() === 'Inbox', 'g then i from the calendar shows the Inbox')
  })

  await row('z', async () => {
    const n = (await subjects()).length
    await p.keyboard.press('j')
    await p.keyboard.press('e')
    const mid = (await subjects()).length
    ok(mid === n - 1, 'e archives')
    await p.keyboard.press('z')
    ok(mid === n - 1 && (await subjects()).length === n, 'z undoes it')
  })

  await row('a held g', async () => {
    await p.keyboard.press('g')
    await p.keyboard.press('t')
    await p.keyboard.down('g')
    const shown = []
    for (let i = 0; i < 3; i++) {
      await p.keyboard.down('g')   // the auto-repeat of a held key (repeat: true)
      shown.push(await hint.isVisible())
    }
    await p.keyboard.up('g')
    ok(shown.every(Boolean), `holding g a moment too long keeps the hint through every repeat (${shown})`)
    await p.keyboard.press('i')
    ok(await title() === 'Inbox', `and g i still goes to the Inbox (${await title()})`)
  })

  await row('the hint and the toast', async () => {
    await p.keyboard.press('j')
    await p.keyboard.press('e')
    await p.locator('.m-toast').waitFor()
    await p.keyboard.press('g')
    await hint.waitFor({ state: 'visible', timeout: 500 })
    const [h, b] = [await hint.boundingBox(), await p.locator('.m-toast').boundingBox()]
    ok(h && b && h.y + h.height <= b.y, `the hint stands above the toast, never over it (hint ends ${h && Math.round(h.y + h.height)}, toast starts ${b && Math.round(b.y)})`)
    await p.keyboard.press('Escape')
    await p.keyboard.press('z')
  })

  await row('the sheet', async () => {
    await p.keyboard.press('?')
    const seqs = await p.evaluate(() => [...document.querySelectorAll('.m-sheet .m-keys-seq')].map((n) => n.getAttribute('aria-label')))
    ok(seqs.includes('g then i') && seqs.includes('g then l'), `? lists "g then i" and "g then l" (${seqs.length} sequences)`)
    const undo = await p.evaluate(() => [...document.querySelectorAll('.m-sheet-row')].find((r) => r.querySelector('.m-sheet-label').textContent === 'Undo')?.querySelector('.m-keys').textContent)
    ok(/⌘Z/.test(undo) && /z$/.test(undo), `and Undo as ⌘Z or z (${undo})`)
    await p.keyboard.press('Escape')
  })
  await row('no labels at all', async () => {
    await p.evaluate(() => { const d = JSON.parse(window.bento.serialize()); d.labels = []; window.bento.loadDoc(JSON.stringify(d)) })
    await p.waitForFunction(() => !document.querySelector('.m-pick'))
    await p.keyboard.press('g')
    await p.keyboard.press('l')
    await p.locator('.m-pick').waitFor()
    const said = await p.locator('.m-pick-none').textContent()
    ok(await p.locator('.m-pick-none').isVisible() && /no labels yet/.test(said), `g then l with no labels says so, not "no match" (${said})`)
    await p.keyboard.press('Escape')
  })
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
