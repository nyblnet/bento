// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail notes, renamed subjects and merged conversations, driven by keys
// in the built shell.
//
//   npm run build:single --prefix mail && node scripts/test-mail-notes-browser.mjs
//
// A note written with w is saved in the file: it is in serialize(), it is in
// the HTML a save downloads, and that file opened again shows it, on the row
// and in the reader. Search finds it. ⇧T renames a conversation in the list
// and the reader with the original a click away. ⇧M merges two conversations
// into one row with the combined count, and Unmerge splits them. Every one is
// one undo step, and no message's source changes. A click or a tap that leaves
// the note field still lands, and ⌘S mid-typing saves what was typed. A note or a subject holding
// markup is shown as text. Every request is aborted and recorded; any is a
// failure. The rules themselves are in test-mail-thread.ts and
// test-mail-model.ts.
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildMessage, summarize } from '../mail/src/mime.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

const T0 = Date.UTC(2026, 10, 30, 12, 0, 0)
const HOUR = 3600_000
const mk = (id, subject, at, extra = {}) => {
  const raw = buildMessage({
    from: { name: extra.name ?? 'Ana Lima', addr: extra.from ?? 'ana@example.org' }, to: [{ name: '', addr: 'you@example.com' }],
    subject, text: `${subject} body.\n`, date: at, messageId: `${id}@example.org`,
    inReplyTo: extra.irt, references: extra.refs,
  })
  return { id, raw, sum: summarize(raw), flags: { seen: true }, labels: [], added: at }
}
// A: two messages; B and C: one each. Newest first in the list: C, B, A.
const MAIL = [
  mk('a1', 'Quarterly budget', T0),
  mk('a2', 'Re: Quarterly budget', T0 + HOUR, { irt: 'a1@example.org', refs: ['a1@example.org'], name: 'Ben Ode', from: 'ben@example.org' }),
  mk('b1', 'Lunch on Friday?', T0 + 2 * HOUR),
  mk('c1', 'Budget follow-up numbers', T0 + 3 * HOUR, { name: 'Cleo Park', from: 'cleo@example.org' }),
]

const dir = mkdtempSync(join(tmpdir(), 'bento-mail-notes-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })
  const requests = [], errors = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  await context.routeWebSocket(/.*/, (ws) => { requests.push(ws.url()); ws.close() })
  // a save is a download, so its bytes can be opened again
  await context.addInitScript(() => { delete window.showSaveFilePicker; delete Window.prototype.showSaveFilePicker })

  const start = async (url, mail) => {
    const p = await context.newPage()
    p.setDefaultTimeout(5000)
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(url)
    await p.waitForFunction(() => window.bento?.doc)
    if (mail) {
      await p.evaluate((mail) => {
        const d = JSON.parse(window.bento.serialize())
        for (const f of d.folders) f.messages = []
        d.folders.find((f) => f.role === 'inbox').messages.push(...mail)
        window.bento.loadDoc(JSON.stringify(d))
      }, mail)
    }
    await p.waitForSelector('.mv-row')
    return p
  }
  const rows = (p) => p.evaluate(() => [...document.querySelectorAll('.mv-row')].map((r) => ({
    subject: r.querySelector('.mv-row-subject').textContent,
    title: r.querySelector('.mv-row-subject').title,
    n: r.querySelector('.mv-row-n')?.textContent ?? '1',
    note: !!r.querySelector('.mv-note-mark'),
  })))
  const raws = (p) => p.evaluate(() => window.bento.doc.folders.flatMap((f) => f.messages.map((m) => m.raw)).sort().join('\u0001'))
  const undoTitle = (p) => p.locator('.m-history button').first().getAttribute('title')
  const blur = (p) => p.evaluate(() => document.activeElement?.blur?.())
  /** Esc until nothing is open, then the list has the focus */
  const home = async (p) => {
    for (let i = 0; i < 3; i++) await p.keyboard.press('Escape')
    await p.evaluate(() => document.activeElement?.blur?.())
  }

  let p = await start(SHELL, MAIL)
  const pristine = await raws(p)
  ok((await rows(p)).length === 3, 'three conversations to start')

  // ───────────────────────────────────────────────────────────── a note
  H('w writes a note, saved as one undo step')
  await p.keyboard.press('j'); await p.keyboard.press('j'); await p.keyboard.press('j')
  await p.keyboard.press('w')
  ok(await p.evaluate(() => document.activeElement?.classList.contains('mv-note-input')), 'w on the conversation under the cursor opens it with the note field focused')
  ok(await p.locator('.mv-subject').textContent() === 'Quarterly budget', 'it is the conversation the cursor was on')
  await p.keyboard.type('Call Ana: the budget needs sign-off by the 4th')
  await p.keyboard.press('Enter')
  await p.keyboard.type('Ask Ben for the numbers')
  ok(await p.evaluate(() => document.activeElement?.classList.contains('mv-note-input')), 'a save in a typing pause does not take the caret out of the field')
  await p.waitForTimeout(1100)
  ok(await p.evaluate(() => document.activeElement?.classList.contains('mv-note-input')), 'still typing in the field after the pause saved')
  ok(await p.evaluate(() => window.bento.doc.threads?.[0]?.note) === 'Call Ana: the budget needs sign-off by the 4th\nAsk Ben for the numbers', 'the pause saved what was typed')
  await p.keyboard.type(' today')
  await p.keyboard.press('Escape')
  const NOTE = 'Call Ana: the budget needs sign-off by the 4th\nAsk Ben for the numbers today'
  const saved = await p.evaluate(() => JSON.parse(window.bento.serialize()).threads)
  ok(saved.length === 1 && saved[0].note === NOTE && saved[0].key === 'a1@example.org',
    `the note is in serialize(), under the conversation's root Message-ID (${JSON.stringify(saved)})`)
  ok(/Edit note/.test(await undoTitle(p)), `Undo names it (${await undoTitle(p)})`)
  ok(await p.evaluate(() => document.querySelector('.mv-note-input').style.height !== '' && document.querySelector('.mv-note-input').getBoundingClientRect().height > 40),
    'the field grew to fit two lines')
  ok((await rows(p)).find((r) => r.subject === 'Quarterly budget')?.note, 'the row shows a note mark')
  ok(await raws(p) === pristine, 'no message source changed')

  H('search finds the note')
  await home(p)
  await p.keyboard.press('/')
  await p.keyboard.type('note:sign-off')
  await p.waitForTimeout(300)
  let r = await rows(p)
  ok(r.length === 1 && r[0].subject === 'Quarterly budget', `note:sign-off finds only the annotated conversation (${r.map((x) => x.subject)})`)
  await p.fill('.mv-search-input', 'has:note')
  await p.waitForTimeout(300)
  ok((await rows(p)).length === 1, 'has:note finds it')
  await p.fill('.mv-search-input', 'numbers')
  await p.waitForTimeout(300)
  r = await rows(p)
  ok(r.length === 2, `free text matches the note too: "numbers" is in C's subject and A's note (${r.map((x) => x.subject)})`)
  await p.fill('.mv-search-input', '')
  await p.waitForTimeout(300)
  await home(p)

  H('the note is in the saved file, and the file opened again shows it')
  const dl = p.waitForEvent('download')
  await p.keyboard.press(`${MOD}+s`)
  const file = join(dir, 'saved.bento.html')
  await (await dl).saveAs(file)
  const q = await start(pathToFileURL(file).href)
  r = await rows(q)
  ok(r.length === 3 && r.find((x) => x.subject === 'Quarterly budget')?.note, 'the reopened file lists the conversation with its note mark')
  await q.locator('.mv-row', { hasText: 'Quarterly budget' }).click()
  ok(await q.locator('.mv-note-input').inputValue() === NOTE && await q.locator('.mv-note').isVisible(), 'and the reader shows the note at the top')
  await q.close()

  H('undo takes the note back')
  await p.keyboard.press(`${MOD}+z`)
  ok(await p.evaluate(() => (window.bento.doc.threads ?? []).length === 0), 'one undo removes the whole note, saved twice in one sitting')
  ok(!(await rows(p)).some((x) => x.note), 'and the mark leaves the row')
  await p.keyboard.press(`${MOD}+Shift+z`)
  ok(await p.evaluate((n) => window.bento.doc.threads[0]?.note === n, NOTE), 'redo puts it back')

  H('a click while the note is being typed still lands')
  // Leaving the field saves the note, and a save redraws the list. The click
  // that left the field must still open the row it was on, and the note must
  // go to the conversation it was written on, not the one the click opened.
  await home(p)
  await p.locator('.mv-row', { hasText: 'Lunch on Friday?' }).click()
  await blur(p)
  await p.keyboard.press('w')
  await p.keyboard.type('Bring the receipts')
  await p.locator('.mv-row', { hasText: 'Budget follow-up numbers' }).click()
  await p.waitForTimeout(150)
  ok(await p.locator('.mv-subject').textContent() === 'Budget follow-up numbers', 'one click on another row while typing opens that row')
  ok(await p.evaluate(() => (window.bento.doc.threads ?? []).some((e) => e.key === 'b1@example.org' && e.note === 'Bring the receipts')),
    'and the note is saved on the conversation it was typed on')
  ok(await p.locator('.mv-note').isHidden(), 'the opened conversation, with no note, shows no note field')
  await p.keyboard.press(`${MOD}+z`)
  ok(await p.evaluate((n) => window.bento.doc.threads.length === 1 && window.bento.doc.threads[0].note === n, NOTE), 'one undo takes that note back')

  // ───────────────────────────────────────────────────────────── rename
  H('⇧T renames a conversation; the mail keeps its subject')
  await home(p)
  await p.locator('.mv-row', { hasText: 'Lunch on Friday?' }).click()
  await blur(p)
  await p.keyboard.press('Shift+T')
  ok(await p.locator('.mv-renamedlg').count() === 1, '⇧T opens the rename dialog')
  ok(await p.evaluate(() => document.activeElement?.value) === 'Lunch on Friday?', 'with the subject in the field')
  await p.keyboard.press(`${MOD}+a`)
  await p.keyboard.type('Team lunch: book a table')
  await p.keyboard.press('Enter')
  r = await rows(p)
  const renamed = r.find((x) => x.subject === 'Team lunch: book a table')
  ok(!!renamed && /Lunch on Friday\?/.test(renamed.title), `the list shows the new subject, the original in its tooltip (${JSON.stringify(renamed)})`)
  ok(await p.locator('.mv-subject').textContent() === 'Team lunch: book a table', 'and so does the reader')
  await p.click('.mv-renamed')
  ok(await p.locator('.mv-subject').textContent() === 'Lunch on Friday?', 'one click on Renamed shows the original subject')
  await p.click('.mv-renamed')
  ok(await p.locator('.mv-subject').textContent() === 'Team lunch: book a table', 'and another goes back')
  ok(/Rename conversation/.test(await undoTitle(p)), `Undo names it (${await undoTitle(p)})`)
  ok(await raws(p) === pristine, 'no message source changed')
  await home(p)
  await p.keyboard.press(`${MOD}+z`)
  ok((await rows(p)).some((x) => x.subject === 'Lunch on Friday?') && await p.evaluate(() => !window.bento.doc.threads.some((e) => e.subject)), 'undo brings the original subject back')

  // ────────────────────────────────────────────────────────────── merge
  H('⇧M merges two conversations into one')
  await p.locator('.mv-row', { hasText: 'Budget follow-up numbers' }).click()
  await blur(p)
  await p.keyboard.press('Shift+M')
  ok(await p.locator('.mv-mergedlg').count() === 1, '⇧M opens the picker')
  const listed = await p.locator('.mv-pick-row').count()
  ok(listed === 2, `it lists the other conversations, not this one (${listed})`)
  await p.keyboard.type('quarterly')
  ok(await p.locator('.mv-pick-row').count() === 1, 'typing filters it')
  await p.keyboard.press('Enter')
  r = await rows(p)
  ok(r.length === 2 && r.some((x) => x.n === '3'), `the list shows one conversation of three messages in place of two (${JSON.stringify(r.map((x) => [x.subject, x.n]))})`)
  ok(await p.locator('.mv-merged').count() === 1 && await p.locator('.mv-subject-n').textContent() === '3 messages', 'the open conversation is the merged one of three messages, marked Merged')
  ok(await p.evaluate(() => window.bento.doc.threads.some((e) => (e.merge ?? []).length)), 'the merge is in the file')
  ok(await raws(p) === pristine, 'no message source changed')
  ok(/Merge conversations/.test(await undoTitle(p)), `Undo names it (${await undoTitle(p)})`)
  await home(p)
  await p.keyboard.press(`${MOD}+z`)
  ok((await rows(p)).length === 3, 'undo splits them again')
  await p.keyboard.press(`${MOD}+Shift+z`)
  ok((await rows(p)).length === 2, 'redo merges them')

  H('Unmerge from the More menu')
  await p.locator('.mv-row', { hasText: 'Quarterly budget' }).click()
  await p.locator('.mv-toolbar button[aria-label="More"]').click()
  await p.locator('.mv-menu-item', { hasText: 'Unmerge' }).click()
  ok((await rows(p)).length === 3, 'Unmerge splits the conversation back into two')
  ok(await p.evaluate((n) => window.bento.doc.threads.length === 1 && window.bento.doc.threads[0].note === n && !window.bento.doc.threads[0].merge, NOTE),
    'and leaves the note where it was')
  await p.keyboard.press(`${MOD}+z`)
  ok((await rows(p)).length === 2, 'undo merges them again')

  H('a tap while the note is being typed still lands')
  {
    // a tap moves the focus after the pointer is up, with the mouse events
    const touch = await browser.newContext({ viewport: { width: 1280, height: 900 }, hasTouch: true })
    await touch.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
    const tp = await touch.newPage()
    tp.on('pageerror', (e) => errors.push(e.message))
    await tp.goto(SHELL)
    await tp.waitForFunction(() => window.bento?.doc)
    await tp.evaluate((mail) => {
      const d = JSON.parse(window.bento.serialize())
      for (const f of d.folders) f.messages = []
      d.folders.find((f) => f.role === 'inbox').messages.push(...mail)
      window.bento.loadDoc(JSON.stringify(d))
    }, MAIL)
    await tp.locator('.mv-row', { hasText: 'Lunch on Friday?' }).tap()
    await tp.evaluate(() => document.activeElement?.blur?.())
    await tp.keyboard.press('w')
    await tp.keyboard.type('Tapped away')
    await tp.locator('.mv-row', { hasText: 'Quarterly budget' }).tap()
    await tp.waitForTimeout(600)
    ok(await tp.locator('.mv-subject').textContent() === 'Quarterly budget', 'one tap on another row while typing opens that row')
    ok(await tp.evaluate(() => window.bento.doc.threads?.[0]?.key === 'b1@example.org' && window.bento.doc.threads[0].note === 'Tapped away'),
      'and the note is saved on the conversation it was typed on')
    await touch.close()
  }

  H('⌘S while typing saves the note typed since the last pause')
  {
    const s1 = await start(SHELL, MAIL)
    await s1.locator('.mv-row', { hasText: 'Lunch on Friday?' }).click()
    await blur(s1)
    await s1.keyboard.press('w')
    await s1.keyboard.type('Saved without a pause')
    const dl2 = s1.waitForEvent('download')
    await s1.keyboard.press(`${MOD}+s`)
    const file2 = join(dir, 'typing.bento.html')
    await (await dl2).saveAs(file2)
    ok(await s1.evaluate(() => document.activeElement?.classList.contains('mv-note-input')), 'the caret stays in the field')
    const s2 = await start(pathToFileURL(file2).href)
    ok((await s2.evaluate(() => JSON.parse(window.bento.serialize()).threads?.[0]?.note)) === 'Saved without a pause', 'the saved file has the note as typed')
    await s2.close()
    await s1.close()
  }

  // ───────────────────────────────────────────── text from a file is text
  H('a note and a subject from a file are shown as text')
  const evil = '<img src=x onerror="window.PWNED=1"><b>bold</b>'
  const h = await start(SHELL, MAIL)
  await h.evaluate((evil) => {
    const d = JSON.parse(window.bento.serialize())
    d.threads = [{ key: 'b1@example.org', note: evil, subject: evil, future: { kept: true } }]
    window.bento.loadDoc(JSON.stringify(d))
  }, evil)
  await h.locator('.mv-row', { hasText: '<img' }).click()
  ok(await h.locator('.mv-subject').textContent() === evil && await h.locator('.mv-note-input').inputValue() === evil, 'the markup is the text shown')
  ok(await h.evaluate(() => document.querySelectorAll('.mv img, .mv b').length === 0 && typeof window.PWNED === 'undefined'), 'and nothing in it became an element or ran')
  ok(await h.evaluate(() => JSON.parse(window.bento.serialize()).threads[0].future?.kept === true), 'a field this build does not know rides along')
  await h.close()

  await p.waitForTimeout(200)
  ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} catch (e) {
  ok(false, `the run stopped: ${String(e.message).split('\n')[0]}`)
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
