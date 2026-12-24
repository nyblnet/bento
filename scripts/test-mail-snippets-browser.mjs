// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail snippets and signatures, driven by hand in the built shell.
//
//   npm run build:single --prefix mail && node scripts/test-mail-snippets-browser.mjs
//
// The rules themselves (search, variables, where a signature goes, repair)
// are in test-mail-snippets.ts (fast). This drives them through the app with
// real key presses:
//
//   - the "Snippets and signatures" sheet from the File menu: a snippet and two
//     signatures added (named, undoable commits); a delete undone;
//   - a new message carries the signature for its From address once; typing
//     `;thx` and Enter inserts the snippet with the recipient's first name and
//     the caret at {cursor}; Esc closes the search, keeps the `;` and leaves
//     the composer open; switching the signature never leaves two;
//   - the saved draft holds the snippet's text and the signature, and the saved
//     document holds the snippet;
//   - a reply puts the signature above the quoted text;
//   - a snippet that is markup is shown and inserted as its characters.
//
// Every request is aborted and recorded, and any is a failure.
import { readFileSync } from 'node:fs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
// Every row runs in both of the composer's bodies, with the same expectations:
// formatted (the default, a contenteditable) and plain text (a textarea).
for (const MODE of ['rich', 'plain']) {
  console.log(`\n############ ${MODE === 'rich' ? 'formatted' : 'plain text'}`)
  const BODY = MODE === 'rich' ? '.mv-compose .mv-rt-body' : '.mv-compose textarea'
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })
  const requests = [], errors = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  await context.routeWebSocket(/.*/, (ws) => { requests.push(ws.url()); ws.close() })
  await context.addInitScript((mode) => {
    localStorage.setItem('bento-mail-compose-format', mode)
    localStorage.setItem('bento-mail-from', 'Sam Writer <sam@acme.example>')
    delete window.showSaveFilePicker; delete Window.prototype.showSaveFilePicker
  }, MODE)
  const p = await context.newPage()
  p.setDefaultTimeout(4000)
  p.on('pageerror', (e) => errors.push(e.message))
  const downloads = []
  p.on('download', (d) => downloads.push(d))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))
  const doc = () => p.evaluate(() => JSON.parse(JSON.stringify({ templates: window.bento.doc.templates, signatures: window.bento.doc.signatures, undo: window.bento.store.undoLabel })))
  // the body as lines of text and the caret in them, read from the page: a
  // line is a paragraph, a quoted one starts with "> "
  const area = () => p.evaluate((sel) => {
    const a = document.querySelector(sel)
    if (!a) return null
    if (a.tagName === 'TEXTAREA') return { value: a.value, caret: a.selectionStart }
    const s = getSelection()
    let value = '', caret = -1
    ;[...a.querySelectorAll('p')].forEach((line, i) => {
      if (i) value += '\n'
      if (line.closest('blockquote')) value += '> '
      if (line.contains(s.focusNode)) { const r = document.createRange(); r.setStart(line, 0); r.setEnd(s.focusNode, s.focusOffset); caret = value.length + r.toString().length }
      value += line.textContent.replace(/\u00a0/g, ' ')
    })
    return { value, caret, loose: [...a.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) }
  }, BODY)
  const count = (s, part) => s.split(part).length - 1

  try {
    H('the sheet, from the File menu')
    await p.click('.m-logo')
    await p.locator('.mv-menu .mv-menu-item', { hasText: 'Snippets and signatures' }).click()
    await p.waitForSelector('.m-snip-dialog')
    ok(await p.evaluate(() => document.activeElement?.textContent === 'New snippet'), 'the sheet opens with New snippet focused')
    await p.keyboard.press('Enter')
    await p.waitForSelector('.m-snip-edit')
    await p.keyboard.type('Thanks')
    await p.keyboard.press('Tab')
    await p.keyboard.type(';thx')
    await p.keyboard.press('Tab')
    await p.keyboard.type('Thanks {first_name}, that works for me.{cursor}\n\nSee you {weekday}. Ref {ticket}')
    await p.keyboard.press(`${MOD}+Enter`)
    await p.waitForSelector('.m-snip-edit', { state: 'detached' })
    let d = await doc()
    ok(d.templates.length === 1 && d.templates[0].name === 'Thanks' && d.templates[0].shortcut === 'thx' && d.templates[0].body.startsWith('Thanks {first_name}'),
      `typed into the form, the snippet is in the document, its shortcut without the ; (${JSON.stringify(d.templates[0] ?? null)})`)
    ok(d.undo === 'Add snippet', `one named, undoable step (${d.undo})`)
    ok(await p.locator('.m-snip-dialog .m-snip-row-name', { hasText: 'Thanks' }).count() === 1, 'and the sheet lists it')

    const addSig = async (name, addr, isDefault, body) => {
      await p.locator('.m-snip-dialog button', { hasText: 'New signature' }).click()
      await p.waitForSelector('.m-snip-edit')
      await p.keyboard.type(name)
      await p.keyboard.press('Tab')
      if (addr) await p.keyboard.type(addr)
      await p.keyboard.press('Tab')
      if (isDefault) await p.keyboard.press('Space')
      await p.keyboard.press('Tab')
      await p.keyboard.type(body)
      await p.keyboard.press(`${MOD}+Enter`)
      await p.waitForSelector('.m-snip-edit', { state: 'detached' })
    }
    await addSig('Work', 'sam@acme.example', true, 'Sam Writer\nACME, Lisbon')
    await addSig('Personal', '', false, 'Sam')
    d = await doc()
    ok(d.signatures.length === 2 && d.signatures[0].from === 'sam@acme.example' && d.signatures[0].default === true && !d.signatures[1].from,
      `two signatures: one for the work address, by default, and one for any address (${JSON.stringify(d.signatures.map((s) => [s.name, s.from, s.default]))})`)

    // a delete is one undo away
    await p.locator('.m-snip-dialog .m-snip-row', { hasText: 'Personal' }).locator('button[aria-label^="Delete"]').click()
    d = await doc()
    ok(d.signatures.length === 1 && d.undo === 'Delete signature', `delete removes it as a named step (${d.undo})`)
    await p.keyboard.press(`${MOD}+z`)
    d = await doc()
    ok(d.signatures.length === 2 && await p.locator('.m-snip-dialog .m-snip-row-name', { hasText: 'Personal' }).count() === 1, '⌘Z brings it back, and the sheet shows it again')
    // the same from the keyboard: the focus stays in the sheet, not on the page behind it
    await p.locator('.m-snip-dialog .m-snip-row', { hasText: 'Personal' }).locator('button[aria-label^="Delete"]').focus()
    await p.keyboard.press('Enter')
    await p.waitForTimeout(50)
    const after = await p.evaluate(() => ({ inSheet: !!document.activeElement?.closest('.m-snip-dialog'), label: document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName }))
    d = await doc()
    ok(d.signatures.length === 1 && after.inSheet, `a delete from the keyboard leaves the focus in the sheet (${JSON.stringify(after)})`)
    await p.keyboard.press(`${MOD}+z`)
    d = await doc()
    ok(d.signatures.length === 2, 'and ⌘Z from there brings it back')
    await p.keyboard.press('Escape')
    ok(await p.locator('.m-snip-dialog').count() === 0, 'Esc closes the sheet')

    H('a new message')
    await p.keyboard.press('c')
    await p.waitForSelector('.mv-compose')
    let a = await area()
    ok(a && count(a.value, '-- \nSam Writer\nACME, Lisbon') === 1 && a.value.trimStart().startsWith('-- ') && count(a.value, '-- ') === 1,
      `the signature for the From address is in it, once, at the end (${JSON.stringify(a?.value)})`)
    ok(/Signature: Work/.test(await p.locator('.m-snip-sigbtn').textContent()), 'the composer names it')
    await p.keyboard.type('"Ana López" <ana@example.org>')
    await p.locator(BODY).focus()
    await p.keyboard.press(`${MOD}+Home`)
    await p.keyboard.type(';th')
    await p.waitForSelector('.m-snip-pop')
    const opts = await p.locator('.m-snip-pop .m-snip-opt-name').allTextContents()
    ok(opts.length === 1 && opts[0] === 'Thanks', `typing ;th opens the search under the caret, filtered (${JSON.stringify(opts)})`)
    const box = await p.locator('.m-snip-pop').boundingBox()
    const tbox = await p.locator(BODY).boundingBox()
    ok(box && tbox && box.y > tbox.y && box.y < tbox.y + 80 && box.x < tbox.x + 80, `and it is drawn at the caret, at the top of the text (${JSON.stringify(box)})`)
    await p.keyboard.type('x')
    await p.keyboard.press('Enter')
    ok(await p.locator('.m-snip-pop').count() === 0, 'Enter inserts it and closes the search')
    a = await area()
    const expected = 'Thanks Ana, that works for me.'
    ok(a.value.startsWith(`${expected}\n\nSee you `) && /See you (Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\. Ref \{ticket\}/.test(a.value) && !a.value.includes(';thx'),
      `;thx Enter: the snippet with the recipient's first name and today's weekday; an unknown variable stays as typed (${JSON.stringify(a.value.slice(0, 70))})`)
    ok(a.caret === expected.length, `the caret is where {cursor} was (${a.caret})`)
    ok(count(a.value, '-- \nSam Writer') === 1, 'the signature is still there once')
    ok(await p.locator('.mv-compose').count() === 1, 'Enter did not reach the dialog')
    await p.keyboard.press(`${MOD}+z`)
    a = await area()
    ok(a.value.startsWith(';thx') && !a.value.includes(expected), `the text field's own undo takes the snippet back out (${JSON.stringify(a.value.slice(0, 20))})`)
    await p.keyboard.press(`${MOD}+Shift+z`)
    a = await area()
    ok(a.value.startsWith(`${expected}\n\nSee you `) && count(a.value, '-- \nSam Writer') === 1, 'and redo puts it back')
    await p.keyboard.press(`${MOD}+Home`); await p.keyboard.press('End')

    // Esc keeps what was typed and the composer
    await p.keyboard.type(' ;zz')
    await p.waitForSelector('.m-snip-pop')
    ok(await p.locator('.m-snip-pop .m-snip-none').count() === 1, 'a query with no match says so')
    await p.keyboard.press('Escape')
    a = await area()
    ok(await p.locator('.m-snip-pop').count() === 0 && await p.locator('.mv-compose').count() === 1 && a.value.includes('me. ;zz'),
      'Esc closes the search, keeps the ; and what follows, and leaves the composer open')
    await p.keyboard.type('z')
    ok(await p.locator('.m-snip-pop').count() === 0, 'and it stays closed while that word is typed')
    for (let i = 0; i < 5; i++) await p.keyboard.press('Backspace')
    await p.keyboard.type('a;b')
    ok(await p.locator('.m-snip-pop').count() === 0, 'a ; inside a word opens nothing')
    for (let i = 0; i < 3; i++) await p.keyboard.press('Backspace')

    // switching the signature
    await p.click('.m-snip-sigbtn')
    await p.locator('.mv-menu .mv-menu-item', { hasText: /^Personal/ }).click()
    a = await area()
    ok(count(a.value, '-- ') === 1 && a.value.endsWith('-- \nSam') && !a.value.includes('ACME'), `switching to another signature replaces it: never two (${JSON.stringify(a.value.slice(-30))})`)
    await p.click('.m-snip-sigbtn')
    await p.locator('.mv-menu .mv-menu-item', { hasText: 'No signature' }).click()
    a = await area()
    ok(count(a.value, '-- ') === 0, '"No signature" takes it out')
    await p.click('.m-snip-sigbtn')
    await p.locator('.mv-menu .mv-menu-item', { hasText: /^Work/ }).click()
    a = await area()
    ok(count(a.value, '-- \nSam Writer\nACME, Lisbon') === 1 && count(a.value, '-- ') === 1 && a.value.startsWith(expected), 'and back to Work: once, below what is written')

    H('the draft and the document')
    const before = await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'drafts')?.messages.length ?? 0)
    await p.locator(BODY).focus()
    await p.keyboard.press(`${MOD}+Enter`)
    await p.waitForSelector('.mv-compose', { state: 'detached' })
    const draft = await p.evaluate((n) => {
      const m = window.bento.doc.folders.find((f) => f.role === 'drafts').messages[n]
      return m?.raw ?? ''
    }, before)
    const text = draft.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    const utf8 = Buffer.from(text, 'latin1').toString('utf8').replace(/\r\n/g, '\n')
    ok(utf8.includes(expected) && count(utf8, '-- \nSam Writer\nACME, Lisbon') === 1 && /^To: .*ana@example\.org/m.test(utf8),
      `the saved draft holds the snippet's text and the signature once (${JSON.stringify(utf8.slice(utf8.indexOf('\n\n'), utf8.indexOf('\n\n') + 80))})`)
    await p.evaluate(() => window.bento.save())
    await p.waitForTimeout(500)
    const file = downloads.length ? readFileSync(await downloads[0].path(), 'utf8') : ''
    ok(/"shortcut":\s*"thx"/.test(file) && file.includes('Thanks {first_name}') && /"from":\s*"sam@acme.example"/.test(file),
      `the saved document holds the snippet and the signature (${file.length} bytes)`)

    H('an edited draft')
    await p.locator('.mv-side-item', { hasText: 'Drafts' }).first().click()
    await p.locator('.mv-row', { hasText: 'Thanks Ana' }).first().click()
    await p.waitForSelector('.mv-compose')
    ok(/Signature: Work/.test(await p.locator('.m-snip-sigbtn').textContent()), 'reopened, the draft knows the signature it carries')
    await p.click('.m-snip-sigbtn')
    await p.locator('.mv-menu .mv-menu-item', { hasText: /^Personal/ }).click()
    a = await area()
    ok(count(a.value, '-- ') === 1 && a.value.endsWith('-- \nSam') && a.value.startsWith(expected), `and switching replaces it there too: never two (${JSON.stringify(a.value.slice(-40))})`)
    await p.locator('.mv-compose .mv-dialog-cancel').click()
    if (await p.locator('.mv-dialog').count() > 1) await p.locator('.mv-dialog .mv-danger').click()
    await p.locator('.mv-side-item', { hasText: 'Inbox' }).first().click()

    H('a reply')
    await p.locator('.mv-row').first().click()
    await p.waitForSelector('.mv-subject')
    await p.locator('.mv-subject').click()
    await p.keyboard.press('r')
    await p.waitForSelector('.mv-compose')
    a = await area()
    const sigAt = a.value.indexOf('-- \n'), quoteAt = a.value.search(/wrote:/)
    ok(sigAt > 0 && quoteAt > sigAt && count(a.value, '-- \nSam') === 1 && a.caret === 0,
      `the signature goes above the quoted text, and the caret above it (${sigAt} < ${quoteAt})`)
    await p.locator('.mv-compose .mv-dialog-cancel').click()
    if (await p.locator('.mv-dialog').count() > 1) await p.locator('.mv-dialog .mv-danger').click()

    H('a snippet is text')
    await p.evaluate(() => window.bento.store.commit((d) => {
      d.templates.push({ id: 't-evil', name: '<img src=x onerror="window.PWNED=1">', shortcut: 'evil', body: '<b>bold</b><img src=https://track.example/p.png onerror="window.PWNED=1">{cursor}' })
    }, 'plant'))
    await p.keyboard.press('c')
    await p.waitForSelector('.mv-compose')
    await p.locator(BODY).focus()
    await p.keyboard.press(`${MOD}+Home`)
    await p.keyboard.type(';evil')
    await p.waitForSelector('.m-snip-pop')
    const made = await p.evaluate(() => document.querySelectorAll('.m-snip-pop img, .m-snip-pop b, .m-snip-dialog img').length)
    ok(made === 0 && (await p.locator('.m-snip-pop .m-snip-opt-name').first().textContent()).startsWith('<img'), 'its name and text are shown as their characters')
    await p.keyboard.press('Enter')
    a = await area()
    ok(a.value.startsWith('<b>bold</b><img src=https://track.example/p.png') && await p.evaluate(() => typeof window.PWNED) === 'undefined', 'and inserted as them; nothing ran')
    await p.waitForTimeout(300)
    ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests)})`)
    await p.locator('.mv-compose .mv-dialog-cancel').click()
    if (await p.locator('.mv-dialog').count() > 1) await p.locator('.mv-dialog .mv-danger').click()

    H('the writer edits the signature')
    await p.keyboard.press('c')
    await p.waitForSelector('.mv-compose')
    await p.locator(BODY).focus()
    await p.keyboard.press(`${MOD}+End`)
    await p.keyboard.type(' (mobile)')
    await p.click('.m-snip-sigbtn')
    await p.locator('.mv-menu .mv-menu-item', { hasText: /^Personal/ }).click()
    a = await area()
    ok(a.value.includes('ACME, Lisbon (mobile)') && !a.value.includes('Sam (mobile)'),
      `what the writer added to a signature is not left behind under another one (${JSON.stringify(a.value)})`)
    await p.keyboard.press(`${MOD}+z`)
    a = await area()
    ok(a.value.endsWith('ACME, Lisbon (mobile)') && count(a.value, '-- ') === 1, `and the switch is one undo (${JSON.stringify(a.value.slice(-30))})`)
    await p.locator('.mv-compose .mv-dialog-cancel').click()
    if (await p.locator('.mv-dialog').count() > 1) await p.locator('.mv-dialog .mv-danger').click()

    if (MODE === 'rich') {
      H('around formatting')
      await p.keyboard.press('c')
      await p.waitForSelector('.mv-compose')
      await p.locator(BODY).focus()
      await p.keyboard.press(`${MOD}+Home`)
      await p.keyboard.type('Dear ')
      await p.keyboard.press(`${MOD}+b`); await p.keyboard.type('Ana'); await p.keyboard.press(`${MOD}+b`)
      await p.keyboard.type(', two things:')
      await p.keyboard.press('Enter')
      await p.keyboard.press(`${MOD}+Shift+Digit8`)
      await p.keyboard.type('one'); await p.keyboard.press('Enter'); await p.keyboard.type('two ;thx')
      await p.waitForSelector('.m-snip-pop')
      const at = await p.evaluate(() => { const r = document.querySelector('.m-snip-pop').getBoundingClientRect(), li = [...document.querySelectorAll('.mv-rt-body li')].at(-1).getBoundingClientRect(); return { dy: Math.round(r.top - li.bottom), dx: Math.round(r.left - li.left) } })
      ok(Math.abs(at.dy) < 24 && at.dx > 0 && at.dx < 120, `in a list, the search opens at the caret (${JSON.stringify(at)})`)
      await p.keyboard.press('Escape')
      for (let i = 0; i < 5; i++) await p.keyboard.press('Backspace')
      const shape = () => p.evaluate((q) => { const b = document.querySelector(q); return { bold: [...b.querySelectorAll('b,strong')].map((n) => n.textContent), items: [...b.querySelectorAll('li')].map((n) => n.textContent.trim()), sigs: (b.innerText.match(/^--\s*$/gm) ?? []).length, text: b.innerText } }, BODY)
      await p.click('.m-snip-sigbtn')
      await p.locator('.mv-menu .mv-menu-item', { hasText: /^Personal/ }).click()
      let s = await shape()
      ok(s.bold.join() === 'Ana' && s.items.join() === 'one,two' && s.sigs === 1 && !s.text.includes('ACME'), `switching the signature leaves the bold word and the list as they were (${JSON.stringify(s)})`)
      await p.keyboard.press(`${MOD}+z`)
      s = await shape()
      ok(s.bold.join() === 'Ana' && s.items.join() === 'one,two' && s.sigs === 1 && s.text.includes('ACME'), `and one undo brings the first one back (${JSON.stringify(s)})`)
      await p.locator('.mv-compose .mv-dialog-cancel').click()
      if (await p.locator('.mv-dialog').count() > 1) await p.locator('.mv-dialog .mv-danger').click()
    }

    H('from Preferences, and on the shortcut sheet')
    await p.locator('.mv-row').first().click()
    await p.keyboard.press(`${MOD}+Comma`)
    await p.waitForSelector('.m-prefs')
    await p.locator('.m-prefs button', { hasText: /^Manage…$/ }).focus()
    await p.keyboard.press('Enter')
    ok(await p.locator('.m-snip-dialog').count() === 1, 'Preferences opens the same sheet from the keyboard')
    await p.keyboard.press('Escape')
    await p.keyboard.press('Escape')
    await p.keyboard.press('?')
    ok(await p.locator('.m-sheet-row', { hasText: 'Insert a snippet' }).locator('kbd', { hasText: ';' }).count() === 1, 'the shortcut sheet lists ; for a snippet')
    await p.keyboard.press('Escape')

    H('at phone width')
    await p.setViewportSize({ width: 375, height: 760 })
    await p.keyboard.press('c')
    await p.waitForSelector('.mv-compose')
    const fits = (sel) => p.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), w: innerWidth } }, sel)
    let f = await fits('.mv-compose')
    const sb = await fits('.m-snip-sigbtn')
    ok(f.left >= 0 && f.right <= f.w && sb.right <= f.w, `the composer, signature control included, fits the screen (${JSON.stringify([f, sb])})`)
    await p.locator('.mv-compose .mv-dialog-cancel').click()
    if (await p.locator('.mv-dialog').count() > 1) await p.locator('.mv-dialog .mv-danger').click()
    await p.evaluate(() => window.bento.commands.run('mail.snippets'))
    await p.waitForSelector('.m-snip-dialog')
    f = await fits('.m-snip-dialog')
    ok(f.left >= 0 && f.right <= f.w, `so does the sheet (${JSON.stringify(f)})`)
    await p.keyboard.press('Escape')
  } catch (e) { ok(false, `snippets: ${String(e.message).split('\n')[0]}`) }
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
  await context.close()
}
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
