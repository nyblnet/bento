// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail writes formatted mail, and a paste cannot open a hole: the built
// shell, driven by real key presses.
//
//   npm run build:single --prefix mail && node scripts/test-mail-richtext-browser.mjs
//
// Every http(s) request is aborted and recorded.
//
//   1. Type a message, ⌘B a word, ⌘K a link, ⇧⌘8 a list. ⌘K typed in the
//      text never reaches an app-wide listener.
//   2. Paste hostile HTML (styles, an image, a javascript: link, svg, a frame,
//      a script, handlers), by a real ⌘V and by a paste event carrying the
//      markup unaltered: only the allowlist is left, no attribute but a
//      checked href, nothing runs and NOTHING IS REQUESTED. The control: the
//      same markup put into a page element the ordinary way is requested.
//   3. ⌘Enter saves the draft: multipart/alternative, a plain part with
//      *bold*, "text <url>" and "- " items, and an HTML part with <b>.
//      Reopening the draft shows the bold, the link and the list.
//   4. Download .eml from the reopened draft gives the same two parts.
//   5. Plain text turns formatting into marks, and back; a reply quotes the
//      message as text in a quote.
//   6. Editing holds together: a message with no formatting stays one
//      text/plain part (its "-- " intact); ⌘Z takes a whole paste back; Esc
//      in the link box keeps the selection; a link is edited and ⌘Z undoes
//      that; a drag within the text moves words. A 5,000-paragraph paste
//      lands in well under the half minute the editor's own insertion took.
//   7. A draft in the file whose HTML is hostile reopens with only the
//      allowlist and requests nothing; the shortcut sheet lists the keys.
import { readFileSync } from 'node:fs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)

const HOSTILE = `<meta charset="utf-8"><style>@import url(https://css.example/a.css); body{background:url(https://bg.example/b.png)}</style>
<p style="background:url(https://bg2.example/c.png)" onclick="window.PWNED=1" class="x">Pasted <b style="color:red">bold</b>
<a href="javascript:window.PWNED=1">js link</a> <a href="https://good.example/page" target="_blank" onmouseover="window.PWNED=1">good link</a></p>
<img src="https://img.example/pixel.gif" onerror="window.PWNED=1" srcset="https://img.example/2x.gif 2x">
<svg><image href="https://svg.example/i.png"/><a href="https://svg.example/"><text>svgtext</text></a><style>*{background:url(https://svgcss.example/x)}</style></svg>
<iframe src="https://frame.example/"></iframe><script>window.PWNED=1</script><object data="https://obj.example/o"></object>
<link rel="stylesheet" href="https://link.example/s.css"><video poster="https://poster.example/p.png"></video>
<ul><li>item <i>one</i></li></ul><table background="https://tbl.example/t.png"><tr><td>cell</td></tr></table>
<noscript><p title="</noscript><img src=https://mxss.example/x onerror=window.PWNED=1>"></p></noscript>`

// how long a row waits for a load that should not happen; the control row at
// the end waits the same and must see one, so a slower machine fails loudly
const WAIT_FOR_LOADS = 400
const ALLOWED = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'A', 'UL', 'OL', 'LI', 'P', 'BR', 'BLOCKQUOTE'])
const qp = (s) => s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
const partOf = (raw, type) => {
  const i = raw.indexOf(`Content-Type: ${type}`)
  if (i < 0) return ''
  const start = raw.indexOf('\r\n\r\n', i) + 4
  const end = raw.indexOf('\r\n--=_bento_', start)
  return Buffer.from(qp(raw.slice(start, end)), 'latin1').toString('utf8')
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })
  await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {})
  const requests = [], errors = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  await context.addInitScript(() => { try { localStorage.setItem('bento-mail-from', 'Me <me@example.com>') } catch { /* */ } })
  const p = await context.newPage()
  p.setDefaultTimeout(5000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))
  ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the page is visible (a hidden tab would not paint)')

  H('formatting by key')
  await p.locator('.mv-list-title').click().catch(() => {})
  await p.keyboard.press('c')
  await p.waitForSelector('.mv-compose')
  ok(await p.locator('.mv-compose .mv-rt-body[contenteditable="true"]').count() === 1 && await p.locator('.mv-compose textarea').count() === 0,
    'a new message opens with a formatted body')
  await p.keyboard.type('you@example.com')
  await p.keyboard.press('Tab')
  await p.keyboard.press('Tab')
  await p.keyboard.type('Rich test')
  await p.keyboard.press('Tab')
  ok(await p.evaluate(() => document.activeElement?.classList.contains('mv-rt-body')), 'Tab goes from Subject to the text')
  await p.keyboard.type('Hello world')
  for (let i = 0; i < 5; i++) await p.keyboard.press('Shift+ArrowLeft')
  await p.keyboard.press('Control+b')
  const bold = await p.evaluate(() => [...document.querySelectorAll('.mv-rt-body b, .mv-rt-body strong')].map((b) => b.textContent))
  ok(JSON.stringify(bold) === '["world"]', `⌘B makes the selected word bold (${JSON.stringify(bold)})`)
  ok(await p.locator('.mv-rt-btn[aria-label="Bold"]').getAttribute('aria-pressed') === 'true', 'and the Bold button shows it')
  await p.keyboard.press('End')
  await p.keyboard.press('Control+b')
  await p.keyboard.type(' see ')
  await p.evaluate(() => { window.__appK = 0; addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') window.__appK++ }) })
  await p.keyboard.press('Control+k')
  await p.waitForSelector('.mv-linkdlg')
  ok(await p.evaluate(() => window.__appK) === 0, '⌘K in the text opens the link box and never reaches an app-wide listener')
  await p.keyboard.type('javascript:alert(1)')
  await p.keyboard.press('Enter')
  ok(await p.locator('.mv-linkdlg .mv-field-err').textContent().then((s) => s.length > 0) && await p.locator('.mv-linkdlg').count() === 1,
    'a javascript: link is refused, with a reason, and the box stays open')
  await p.keyboard.press('Control+a')
  await p.keyboard.type('example.com/docs')
  await p.keyboard.press('Tab')
  await p.keyboard.type('the site')
  await p.keyboard.press('Enter')
  await p.waitForSelector('.mv-linkdlg', { state: 'detached' })
  await p.waitForFunction(() => document.querySelector('.mv-rt-body a'))
  const link = await p.evaluate(() => [...document.querySelectorAll('.mv-rt-body a')].map((a) => [a.textContent, a.getAttribute('href'), a.attributes.length]))
  ok(JSON.stringify(link) === '[["the site","https://example.com/docs",1]]', `the link is inserted with https:// added and nothing but an href (${JSON.stringify(link)})`)
  ok(await p.evaluate(() => document.activeElement?.classList.contains('mv-rt-body')), 'and the caret is back in the text')
  await p.keyboard.press('End')
  await p.keyboard.press('Enter')
  await p.keyboard.press('Control+Shift+Digit8')
  await p.keyboard.type('item one')
  await p.keyboard.press('Enter')
  await p.keyboard.type('item two')
  await p.keyboard.press('Enter')
  await p.keyboard.press('Enter')
  const items = await p.evaluate(() => [...document.querySelectorAll('.mv-rt-body ul > li')].map((li) => li.textContent))
  ok(JSON.stringify(items) === '["item one","item two"]', `⇧⌘8 starts a bulleted list (${JSON.stringify(items)})`)
  await p.keyboard.type('a quoted line')
  await p.keyboard.press('Control+Shift+Digit9')
  const quoted = await p.evaluate(() => [...document.querySelectorAll('.mv-rt-body blockquote')].map((q) => q.textContent))
  await p.keyboard.press('Control+Shift+Digit9')
  const unquoted = await p.evaluate(() => document.querySelectorAll('.mv-rt-body blockquote').length)
  ok(JSON.stringify(quoted) === '["a quoted line"]' && unquoted === 0, `⇧⌘9 quotes the line, and again takes the quote off (${JSON.stringify(quoted)}, then ${unquoted})`)
  await p.keyboard.press('Enter')

  H('a hostile paste')
  requests.length = 0
  let realPaste = false
  try {
    await p.evaluate(async (html) => {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob(['plain'], { type: 'text/plain' }) })])
    }, HOSTILE)
    await p.keyboard.press('Control+v')
    realPaste = true
  } catch (e) { console.log(`  note  no clipboard here (${String(e.message).split('\n')[0]}); the paste event row below still runs`) }
  // the same markup unaltered by the clipboard, in a paste event
  await p.evaluate((html) => {
    const box = document.querySelector('.mv-rt-body')
    const dt = new DataTransfer()
    dt.setData('text/html', html)
    dt.setData('text/plain', 'plain')
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, HOSTILE)
  await p.waitForTimeout(WAIT_FOR_LOADS)
  const after = await p.evaluate((allowed) => {
    const box = document.querySelector('.mv-rt-body')
    const tags = new Set(), attrs = new Set()
    for (const n of box.querySelectorAll('*')) {
      tags.add(n.tagName)
      for (const a of n.attributes) attrs.add(`${n.tagName}.${a.name}`)
    }
    const hrefs = [...box.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    return { bad: [...tags].filter((t) => !allowed.includes(t)), attrs: [...attrs], hrefs, text: box.textContent, pwned: typeof window.PWNED, toast: document.querySelector('.m-toast')?.textContent ?? '' }
  }, [...ALLOWED])
  ok(after.bad.length === 0, `only allowlisted elements are left (others: ${JSON.stringify(after.bad)})`)
  ok(after.attrs.every((a) => a === 'A.href'), `and no attribute but href (${JSON.stringify(after.attrs)})`)
  ok(after.hrefs.every((h) => h === 'https://example.com/docs' || h === 'https://good.example/page') && after.hrefs.includes('https://good.example/page'),
    `the https link is kept, the javascript: and svg ones are not (${JSON.stringify(after.hrefs)})`)
  ok(after.text.includes('Pasted bold') && after.text.includes('js link') && after.text.includes('item one') && after.text.includes('cell') && !after.text.includes('svgtext'),
    'the pasted words are there; svg content is not')
  ok(after.pwned === 'undefined' && errors.length === 0, `nothing in the paste ran (${JSON.stringify(errors)})`)
  ok(/[Pp]ictures/.test(after.toast), `the composer says pictures were left out (${JSON.stringify(after.toast)})`)
  ok(requests.length === 0, `a hostile paste${realPaste ? ' (by ⌘V and by event)' : ''} requested nothing (${JSON.stringify(requests)})`)
  ok(realPaste || !!process.env.BENTO_NO_CLIPBOARD, 'a real ⌘V paste ran (set BENTO_NO_CLIPBOARD=1 where there is no clipboard)')

  H('the draft')
  await p.keyboard.press('Control+Enter')
  await p.waitForSelector('.mv-compose', { state: 'detached' })
  const raw = await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'drafts')?.messages.find((m) => m.sum.subject === 'Rich test')?.raw ?? '')
  const text = partOf(raw, 'text/plain'), html = partOf(raw, 'text/html')
  ok(/^Content-Type: multipart\/alternative;/m.test(raw), 'the stored draft is multipart/alternative')
  ok(text.includes('Hello *world*') && text.includes('the site <https://example.com/docs>') && /^- item one$/m.test(text) && /^- item two$/m.test(text),
    `its plain part marks the bold, the link and the items (${JSON.stringify(text.slice(0, 160))})`)
  ok(html.includes('<b>world</b>') && html.includes('<a href="https://example.com/docs">the site</a>') && html.includes('<ul><li>item one</li><li>item two</li></ul>'),
    'its HTML part has the bold, the link and the list')
  const tagsInHtml = [...html.matchAll(/<\/?([a-zA-Z0-9]+)/g)].map((m) => m[1].toLowerCase())
  ok(tagsInHtml.every((t) => ['html', 'head', 'meta', 'body', 'b', 'i', 'u', 'a', 'ul', 'ol', 'li', 'div', 'br', 'blockquote'].includes(t)) && !/style|on[a-z]+=|javascript:|\.example\/(?!docs|page)/i.test(html),
    `and nothing else: no style, handler, script link or pasted address (${[...new Set(tagsInHtml)].join(' ')})`)

  await p.locator('.mv-side-item', { hasText: 'Drafts' }).first().click()
  await p.locator('.mv-row', { hasText: 'Rich test' }).click()
  await p.waitForSelector('.mv-compose .mv-rt-body')
  const reopened = await p.evaluate(() => {
    const box = document.querySelector('.mv-compose .mv-rt-body')
    return { b: [...box.querySelectorAll('b')].map((b) => b.textContent), a: [...box.querySelectorAll('a')].map((a) => a.getAttribute('href')), li: box.querySelectorAll('li').length }
  })
  ok(reopened.b.includes('world') && reopened.a.includes('https://example.com/docs') && reopened.li >= 2, `reopening the draft shows the bold, the link and the list (${JSON.stringify(reopened)})`)

  H('Download .eml')
  const [dl] = await Promise.all([p.waitForEvent('download'), p.locator('.mv-compose button', { hasText: 'Download .eml' }).click()])
  const eml = readFileSync(await dl.path()).toString('latin1')
  ok(/^Content-Type: multipart\/alternative;/m.test(eml) && partOf(eml, 'text/html').includes('<b>world</b>') && partOf(eml, 'text/plain').includes('*world*'),
    'the downloaded .eml carries both parts')

  H('plain text and back')
  await p.locator('.mv-compose .mv-rt-mode').click()
  await p.locator('.mv-dialog .mv-primary', { hasText: 'Plain text' }).click()
  await p.waitForSelector('.mv-compose textarea')
  const asPlain = await p.locator('.mv-compose textarea').inputValue()
  ok(asPlain.includes('Hello *world*') && asPlain.includes('the site <https://example.com/docs>') && await p.locator('.mv-compose .mv-rt-group').isHidden(),
    'Plain text turns the formatting into marks and hides the formatting buttons')
  await p.locator('.mv-compose .mv-rt-mode').click()
  ok(await p.locator('.mv-compose .mv-rt-body').count() === 1 && await p.locator('.mv-compose .mv-rt-mode').getAttribute('aria-pressed') === 'false', 'and back to formatted')
  await p.keyboard.press('Escape')
  await p.locator('.mv-dialog .mv-danger', { hasText: 'Discard' }).click().catch(() => {})
  await p.waitForSelector('.mv-compose', { state: 'detached' })

  H('a reply quotes text')
  await p.locator('.mv-side-item', { hasText: 'Inbox' }).first().click()
  await p.locator('.mv-row').first().click()
  await p.waitForSelector('.mv-subject')
  await p.locator('.mv-subject').click()
  requests.length = 0
  await p.keyboard.press('r')
  await p.waitForSelector('.mv-compose .mv-rt-body')
  const reply = await p.evaluate(() => {
    const box = document.querySelector('.mv-compose .mv-rt-body')
    return { quote: box.querySelector('blockquote')?.textContent.length ?? 0, a: box.querySelectorAll('a').length, focused: document.activeElement === box }
  })
  ok(reply.quote > 0 && reply.a === 0 && reply.focused, `a reply starts in the text, with the message quoted as text in a quote (${JSON.stringify(reply)})`)
  await p.keyboard.press('Escape')
  await p.waitForTimeout(200)

  H('editing holds together')
  const compose = async (subject) => {
    await p.locator('.mv-side-item', { hasText: 'Inbox' }).first().click()
    await p.locator('.mv-list-title').click().catch(() => {})
    await p.keyboard.press('c')
    await p.waitForSelector('.mv-compose .mv-rt-body')
    await p.keyboard.type('you@example.com')
    await p.keyboard.press('Tab')
    await p.keyboard.press('Tab')
    await p.keyboard.type(subject)
    await p.keyboard.press('Tab')
  }
  const bodyHtml = () => p.evaluate(() => document.querySelector('.mv-compose .mv-rt-body').innerHTML)
  const stored = (subject) => p.evaluate((s) => window.bento.doc.folders.find((f) => f.role === 'drafts')?.messages.find((m) => m.sum.subject === s)?.raw ?? '', subject)
  await compose('No formatting')
  await p.keyboard.type('Just words')
  await p.keyboard.press('Enter')
  await p.keyboard.type('-- ')
  await p.keyboard.press('Shift+Enter')
  await p.keyboard.type('Sig')
  await p.keyboard.press('Control+Enter')
  await p.waitForSelector('.mv-compose', { state: 'detached' })
  const unformatted = await stored('No formatting')
  ok(/^Content-Type: text\/plain; charset=utf-8/m.test(unformatted) && !/multipart|text\/html/i.test(unformatted),
    'a message with no formatting is saved as one text/plain part, as before')
  ok(/^-- (?:=20)?\r?$/m.test(unformatted.replace(/--=20/g, '-- ')), 'and the signature line keeps its "-- " (its space is what marks a signature)')

  await compose('Undo a paste')
  await p.keyboard.type('Before')
  const beforePaste = await bodyHtml()
  await p.evaluate(() => {
    const dt = new DataTransfer()
    dt.setData('text/html', '<p>one <b>bold</b></p><p>two</p><ul><li>three</li></ul>')
    dt.setData('text/plain', 'one bold two three')
    document.querySelector('.mv-compose .mv-rt-body').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  const pasted = await bodyHtml()
  await p.keyboard.press('Control+z')
  const undone = await bodyHtml()
  ok(pasted.includes('<b>bold</b>') && pasted.includes('three') && undone === beforePaste,
    `⌘Z takes a whole pasted block back, every paragraph of it (${JSON.stringify(undone)})`)
  await p.keyboard.press('Control+Shift+z')
  ok(await bodyHtml() === pasted, 'and ⇧⌘Z puts it back')

  await p.keyboard.press('Control+End')
  await p.keyboard.press('Enter')
  await p.keyboard.type('anchor')
  await p.keyboard.press('Shift+Home')
  await p.keyboard.press('Control+k')
  await p.waitForSelector('.mv-linkdlg')
  await p.keyboard.press('Escape')
  await p.waitForSelector('.mv-linkdlg', { state: 'detached' })
  await p.waitForTimeout(50)
  ok(await p.evaluate(() => document.activeElement?.classList.contains('mv-rt-body') && String(getSelection()) === 'anchor'),
    'Esc in the link box goes back to the text with the words still selected')
  await p.keyboard.press('Control+k')
  await p.waitForSelector('.mv-linkdlg')
  await p.keyboard.type('a@example.com')
  await p.keyboard.press('Enter')
  await p.waitForSelector('.mv-linkdlg', { state: 'detached' })
  await p.waitForFunction(() => document.querySelector('.mv-compose .mv-rt-body a'))
  await p.keyboard.press('ArrowLeft')
  await p.keyboard.press('Control+k')
  await p.waitForSelector('.mv-linkdlg')
  await p.keyboard.press('Control+a')
  await p.keyboard.type('example.org')
  await p.keyboard.press('Enter')
  await p.waitForSelector('.mv-linkdlg', { state: 'detached' })
  await p.waitForTimeout(50)
  const hrefs = async () => p.evaluate(() => [...document.querySelectorAll('.mv-compose .mv-rt-body a')].map((a) => `${a.textContent}=${a.getAttribute('href')}`))
  const edited = await hrefs()
  await p.keyboard.press('Control+z')
  const editUndone = await hrefs()
  ok(JSON.stringify(edited) === '["anchor=https://example.org/"]' && JSON.stringify(editUndone) === '["anchor=mailto:a@example.com"]',
    `⌘K on a link edits it, and ⌘Z takes the edit back (${JSON.stringify(edited)} then ${JSON.stringify(editUndone)})`)

  await p.evaluate(() => {
    const t = document.querySelector('.mv-compose .mv-rt-body p').firstChild
    const r = document.createRange()
    r.setStart(t, 0); r.setEnd(t, 6)
    getSelection().removeAllRanges(); getSelection().addRange(r)
  })
  const from = await p.locator('.mv-compose .mv-rt-body p').first().boundingBox()
  const to = await p.locator('.mv-compose .mv-rt-body a').boundingBox()
  await p.mouse.move(from.x + 8, from.y + from.height / 2)
  await p.mouse.down()
  await p.mouse.move(from.x + 30, from.y + from.height / 2, { steps: 4 })
  await p.mouse.move(to.x + to.width + 4, to.y + to.height / 2, { steps: 8 })
  await p.mouse.up()
  await p.waitForTimeout(100)
  const dragged = await p.evaluate(() => document.querySelector('.mv-compose .mv-rt-body').textContent)
  ok(dragged.split('Before').length === 2 && !dragged.startsWith('Before'), `dragging words within the text moves them, it does not copy them (${JSON.stringify(dragged)})`)
  await p.keyboard.press('Escape')
  await p.locator('.mv-dialog .mv-danger', { hasText: 'Discard' }).click().catch(() => {})
  await p.waitForSelector('.mv-compose', { state: 'detached' })

  H('a long paste')
  await compose('Long paste')
  await p.keyboard.type('abcdef')
  for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowLeft')
  const pasteTimed = (type, data) => p.evaluate(([type, data]) => {
    const dt = new DataTransfer()
    dt.setData(type, data)
    const t0 = performance.now()
    document.querySelector('.mv-compose .mv-rt-body').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    return performance.now() - t0
  }, [type, data])
  const htmlMs = await pasteTimed('text/html', Array.from({ length: 5000 }, (_, i) => `<p>line ${i} <b>x</b></p>`).join(''))
  await p.keyboard.type('Z')
  const longPaste = await p.evaluate(() => {
    const ps = [...document.querySelectorAll('.mv-compose .mv-rt-body > p')].map((x) => x.textContent)
    return { n: ps.length, first: ps.slice(0, 2), last: ps.slice(-2), b: document.querySelectorAll('.mv-compose .mv-rt-body b').length }
  })
  ok(htmlMs < 2000 && JSON.stringify(longPaste.first) === '["abc","line 0 x"]' && JSON.stringify(longPaste.last) === '["line 4999 xZ","def"]' && longPaste.b === 5000,
    `a 5,000-paragraph paste lands in ${Math.round(htmlMs)} ms (bound 2,000), at the caret, the line split around it (${JSON.stringify(longPaste)})`)
  await p.keyboard.press('Control+a')
  await p.keyboard.press('Delete')
  const textMs = await pasteTimed('text/plain', Array.from({ length: 5000 }, (_, i) => `plain ${i}`).join('\n'))
  const plainLines = await p.evaluate(() => [...document.querySelectorAll('.mv-compose .mv-rt-body p')].length)
  ok(textMs < 2000 && plainLines === 5000, `and 5,000 lines of plain text in ${Math.round(textMs)} ms, a paragraph each (${plainLines})`)
  await p.keyboard.press('Escape')
  await p.locator('.mv-dialog .mv-danger', { hasText: 'Discard' }).click().catch(() => {})
  await p.waitForSelector('.mv-compose', { state: 'detached' })

  H('a hostile draft in the file')
  requests.length = 0
  await p.evaluate((html) => {
    const raw = ['From: Me <me@example.com>', 'To: you@example.com', 'Subject: Planted draft', 'Message-ID: <planted@x>', 'MIME-Version: 1.0',
      'Content-Type: multipart/alternative; boundary="zz"', '', '--zz', 'Content-Type: text/plain; charset=utf-8', '', 'plain', '--zz',
      'Content-Type: text/html; charset=utf-8', '', html, '--zz--', ''].join('\r\n')
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.folders.find((f) => f.role === 'drafts').messages.push({ id: 'm-planted', raw, sum: { from: 'me@example.com', fromName: '', to: [], subject: 'Planted draft', date: 1, snippet: '', msgid: 'planted@x', refs: [], att: 0, cal: false }, flags: { seen: true, draft: true }, labels: [], added: 1 })
    window.bento.loadDoc(JSON.stringify(d))
    window.bento.show('mail')
  }, HOSTILE)
  await p.locator('.mv-side-item', { hasText: 'Drafts' }).first().click()
  await p.locator('.mv-row', { hasText: 'Planted draft' }).click()
  await p.waitForSelector('.mv-compose .mv-rt-body')
  await p.waitForTimeout(WAIT_FOR_LOADS)
  const planted = await p.evaluate((allowed) => {
    const box = document.querySelector('.mv-compose .mv-rt-body')
    return { bad: [...box.querySelectorAll('*')].filter((n) => !allowed.includes(n.tagName) || [...n.attributes].some((a) => !(n.tagName === 'A' && a.name === 'href'))).map((n) => n.tagName),
      hrefs: [...box.querySelectorAll('a')].map((a) => a.getAttribute('href')), text: box.textContent, pwned: typeof window.PWNED }
  }, [...ALLOWED])
  ok(planted.bad.length === 0 && JSON.stringify(planted.hrefs) === '["https://good.example/page"]' && planted.text.includes('Pasted bold') && planted.pwned === 'undefined',
    `a draft whose HTML is hostile reopens with only the allowlist (${JSON.stringify(planted)})`)
  ok(requests.length === 0, `and reopening it requested nothing (${JSON.stringify(requests)})`)
  await p.keyboard.press('Escape')
  await p.waitForTimeout(200)

  H('the sheet')
  await p.evaluate(() => document.activeElement?.blur())
  await p.keyboard.press('?')
  const sheet = await p.evaluate(() => [...document.querySelectorAll('.m-sheet-row')].map((r) => r.textContent))
  ok(['Bold⌘B', 'Italic⌘I', 'Underline⌘U', 'Add a link⌘K', 'Bulleted list⇧⌘8', 'Numbered list⇧⌘7', 'Quote⇧⌘9'].every((s) => sheet.some((r) => r.replace(/\s/g, '') === s.replace(/\s/g, ''))),
    'the shortcut sheet lists the formatting keys')
  await p.keyboard.press('Escape')
  ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests)})`)

  H('control: the instrument sees a load')
  requests.length = 0
  await p.evaluate((html) => { const d = document.createElement('div'); d.innerHTML = html; d.hidden = true; document.body.append(d) }, HOSTILE)
  await p.waitForTimeout(WAIT_FOR_LOADS)
  ok(requests.some((u) => u.includes('img.example')), `the same markup put into the page the ordinary way IS requested (${requests.length} requests)`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
