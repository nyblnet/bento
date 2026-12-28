// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail checks everything it writes for a sign-in token the page holds:
// every way out, through the app's own code. The check is exact and has limits
// (an encoded token, one split across two values: see outgoing.ts), so this is
// not proof that a saved file cannot contain one.
//
//   npm ci --prefix mail && node scripts/test-mail-outgoing-browser.mjs
//
// Nothing in the app holds a token yet, and it exposes no way to add one. So
// this bundles the REAL mail/src/main.ts in one bundle with a test hook on the
// same grants.ts, and serves it as a page. The hook is not in the shipped app.
//
// Ways out today, each with a clean control and a held token:
//   save as a download; save in place and Save as (a fake file picker); the
//   Save button and Cmd/Ctrl+S; bento.serialize(); .ics export, all calendars
//   and one; a message as .eml, the mailbox as .mbox, a draft as .eml (formatted:
//   both parts), an attachment, a PDF attachment opened in a new tab, conversations saved as a
//   new mailbox, and the crash-recovery copy in IndexedDB. A password save is a
//   save (the same path); and a sender's address copied from the message's
//   right-click menu (the clipboard);
//   scripts/test-mail-grants.ts fails when a new way out appears.
//
// For each: nothing is written and no file picker opens, the document stays
// unsaved, and the place is named and the token is not. Also: JSON escapes and
// .ics line folding cannot hide a token; a field name counts; a token planted
// on an account is removed and the save goes on; and mail that only looks as if
// it holds a token saves.
//
// One row is a regression row, NOT proof: a token that arrives while the file
// picker is open. The kernel makes the file before it opens the picker, so the
// row passes even without outgoing()'s copy. The copy matters for the
// permission prompt the kernel shows before making the file, when it
// reconnects to a saved file, which a fake handle cannot reach here. The copy
// itself is tested in test-mail-grants.ts.
//
// Mutations (Chromium, judged by exit code): outgoing() skipping forFile,
// and outgoing() skipping the exact check, each turn rows red. See the PR.
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const ENGINE = process.env.BENTO_BROWSER === 'webkit' ? webkit : chromium
const MAIL = fileURLToPath(new URL('../mail/', import.meta.url))
const { build } = createRequire(new URL('../mail/package.json', import.meta.url))('esbuild')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)

const out = await build({
  stdin: { contents: "import './main.ts'; import * as grants from './grants.ts'; window.__grants = grants", resolveDir: `${MAIL}src`, loader: 'ts' },
  bundle: true, write: false, format: 'iife', target: 'es2022', outdir: '/out',
  define: { __APP_VERSION__: '"0.0.0"', __BENTO_TEST_SEAL__: 'false' },
})
const js = out.outputFiles.find((f) => f.path.endsWith('.js')).text.replace(/<\/script/gi, '<\\/script')
const css = out.outputFiles.find((f) => f.path.endsWith('.css'))?.text ?? ''
const page0 = readFileSync(`${MAIL}index.html`, 'utf8')
  .replace('</head>', () => `<style>${css}</style></head>`)
  .replace('<script type="module" src="/src/main.ts"></script>', () => `<script>${js}</script>`)
const server = createServer((q, s) => s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page0))
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const BASE = `http://127.0.0.1:${server.address().port}`

// Quotes, a backslash, a slash and length: JSON escapes it, .ics escapes and folds it.
const TOKEN = `fake-"quoted"\\slash/;comma,-${'0123456789'.repeat(9)}-end`
const PIECES = [TOKEN, JSON.stringify(TOKEN).slice(1, -1), '0123456789'.repeat(3)]

const browser = await ENGINE.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const context = await browser.newContext({ acceptDownloads: true })
  const stray = [], errors = [], logs = []
  await context.route(/^https?:/, (r) => (r.request().url().startsWith(BASE) ? r.continue() : (stray.push(r.request().url()), r.abort())))
  await context.routeWebSocket(/.*/, (ws) => { stray.push(ws.url()); ws.close() })
  /** A fresh app. `picker`: a fake file picker that records what is written. */
  const start = async (picker) => {
    const p = await context.newPage()
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (m) => logs.push(m.text()))
    p.downloads = []
    p.on('download', (d) => p.downloads.push(d))
    await p.addInitScript((fake) => {
      window.__picks = 0; window.__written = []
      delete window.showSaveFilePicker; delete Window.prototype.showSaveFilePicker
      if (!fake) return
      let disk = ''
      window.showSaveFilePicker = async () => {
        window.__picks++
        if (window.__onPick) await window.__onPick()
        return {
          kind: 'file', name: 'saved.bento.html',
          queryPermission: async () => 'granted', requestPermission: async () => 'granted', isSameEntry: async () => true,
          getFile: async () => new File([disk], 'saved.bento.html', { lastModified: window.__written.length }),
          createWritable: async () => {
            let buf = ''
            const take = async (d) => { const v = d && typeof d === 'object' && 'data' in d ? d.data : d; buf += typeof v === 'string' ? v : await new Blob([v]).text() }
            return { write: take, truncate: async () => {}, seek: async () => {}, abort: async () => {}, close: async () => { disk = buf; window.__written.push(buf) } }
          },
        }
      }
    }, picker)
    await p.goto(BASE)
    await p.waitForFunction(() => window.bento?.doc && window.__grants)
    return p
  }
  const hold = (p) => p.evaluate(async (token) => {
    window.__g = new window.__grants.Grants('doc-x', window.__grants.memoryBackend())
    await window.__g.put('acc-1', { token, kind: 'bearer', obtained: 1 })
  }, TOKEN)
  const plant = (p, where) => p.evaluate(({ token, where }) => {
    window.bento.store.commit((d) => {
      if (where === 'title') d.title = `About ${token}`
      if (where === 'field name') d[`x-${token}`] = 1
      if (where === 'event') d.calendars[0].events[0].notes = `notes ${token}`
      if (where === 'account') d.accounts.push({ id: 'acc-file', kind: 'jmap', name: 'Planted account', token, deep: { refreshToken: token } })
    }, 'plant')
  }, { token: TOKEN, where })
  const shown = (p) => p.evaluate(() => ({ text: document.querySelector('.m-alert-text')?.textContent ?? '', up: !document.querySelector('.m-alert')?.hidden, dirty: window.bento.store.dirty, page: document.body.textContent }))
  const stopped = async (p, what, place, quiet) => {
    const s = await shown(p)
    // the app's own page may show the planted text; the MESSAGE never may
    const leaked = PIECES.some((x) => s.text.includes(x))
    ok(quiet && s.up && s.text.includes(place) && !leaked && s.dirty, `${what}: nothing is written, the document stays unsaved, and the message names ${JSON.stringify(place)} and never the token`)
  }
  const settle = (p) => p.waitForTimeout(300)

  H(`save as a download (${ENGINE.name()})`)
  let p = await start(false)
  await hold(p)
  await plant(p, 'account')
  const inMemory = await p.evaluate((t) => JSON.stringify(window.bento.doc).includes(JSON.stringify(t).slice(1, -1)), TOKEN)
  await p.evaluate(() => window.bento.save()); await settle(p)
  const first = p.downloads.length ? readFileSync(await p.downloads[0].path(), 'utf8') : ''
  ok(inMemory && first.includes('Planted account') && !PIECES.some((x) => first.includes(x)), 'a token on an account is in memory (control), is removed, and the save goes on')
  await plant(p, 'title')
  for (const [what, go] of [
    ['bento.save()', () => p.evaluate(() => window.bento.save())],
    ['the Save button', () => p.click('.m-save')],
    ['Cmd/Ctrl+S', () => p.keyboard.press('ControlOrMeta+s')],
  ]) {
    await p.evaluate(() => document.querySelector('.m-alert-x').click())
    const n = p.downloads.length
    await go(); await settle(p)
    await stopped(p, `${what}, as a download`, 'title', p.downloads.length === n)
  }
  const ser = await p.evaluate(() => { try { return { text: window.bento.serialize() } } catch (e) { return { name: e.name, place: e.place, message: e.message } } })
  ok(ser.name === 'HeldTokenError' && ser.place === 'title' && !PIECES.some((x) => ser.message.includes(x)), `bento.serialize() throws, naming the place and not the token (${ser.name}, ${ser.place})`)
  await p.evaluate(() => window.bento.store.commit((d) => { d.title = 'Clean again' }))
  const n1 = p.downloads.length
  await p.evaluate(() => window.bento.save()); await settle(p)
  const s1 = await shown(p)
  ok(p.downloads.length === n1 + 1 && !s1.up && !s1.dirty, 'with the token taken out, the same save works, the message goes, and the document is saved')
  await plant(p, 'field name')
  const n2 = p.downloads.length
  await p.evaluate(() => window.bento.save()); await settle(p)
  await stopped(p, 'a token in a field name', 'a field name', p.downloads.length === n2)
  await p.evaluate(async () => { await window.__g.forget('acc-1') })
  await p.evaluate(() => window.bento.save()); await settle(p)
  ok(p.downloads.length === n2 + 1, 'control: once the token is forgotten it is no longer a token this page holds, and the save works')
  await p.close()

  H('save in place, and Save as')
  p = await start(true)
  await hold(p)
  await p.evaluate(() => window.bento.save()); await settle(p)
  const w = () => p.evaluate(() => [window.__picks, window.__written.length])
  ok(JSON.stringify(await w()) === '[1,1]', `control: a clean first save asks for a file once and writes it (${await w()})`)
  await plant(p, 'title')
  for (const [what, as] of [['save in place', false], ['Save as', true]]) {
    await p.evaluate((as) => window.bento.save(as), as); await settle(p)
    await stopped(p, what, 'title', JSON.stringify(await w()) === '[1,1]')
  }
  await p.close()

  H('a token that arrives while the file picker is open (a regression row)')
  p = await start(true)
  await hold(p)
  await p.evaluate((token) => {
    window.__onPick = async () => { window.bento.store.commit((d) => { d.folders[0].name = `late ${token}`; d.title = `late ${token}` }) }
  }, TOKEN)
  await p.evaluate(() => window.bento.save()); await settle(p)
  const late = await p.evaluate(() => ({ written: window.__written, title: window.bento.doc.title, dirty: window.bento.store.dirty }))
  ok(late.written.length === 1 && late.title.startsWith('late') && !PIECES.some((x) => late.written[0].includes(x)) && late.dirty,
    'a token that arrives while the file picker is open is in the document (control), not in the file, and the document stays unsaved')
  await p.close()

  H('.ics export')
  p = await start(false)
  await hold(p)
  await p.evaluate(() => window.bento.show('calendar'))
  const exportBy = async (act) => {
    const n = p.downloads.length
    await p.click('[data-act="export"]')
    await p.click(`[data-act="${act}"]`)
    await settle(p)
    return p.downloads.length - n
  }
  const one = await p.evaluate(() => `export-${window.bento.doc.calendars[0].id}`)
  ok(await exportBy('export-all') === 1 && await exportBy(one) === 1, 'control: clean calendars export, all of them and one')
  await plant(p, 'event')
  for (const act of ['export-all', one]) {
    const made = await exportBy(act)
    await stopped(p, `.ics export (${act === one ? 'one calendar' : 'all'}), a token that .ics escapes and folds`, 'calendar.events[0].notes', made === 0)
  }
  await p.close()

  H('Save as new mailbox')
  p = await start(true)
  p.setDefaultTimeout(5000)
  await hold(p)
  const handOver = async () => {
    await p.evaluate(() => document.querySelector('.m-alert-x').click())
    await p.click('.m-logo')
    await p.locator('.mv-menu-item', { hasText: 'Save as new mailbox' }).click()
    await p.locator('.mh-dialog .mv-primary').click()
    await settle(p)
  }
  try {
  await handOver()
  const ho = await p.evaluate(() => [window.__picks, window.__written.length, window.bento.store.dirty])
  ok(JSON.stringify(ho) === '[1,1,false]', `control: a clean mailbox is handed over, one file picked and written, and the open one is not marked changed (${ho})`)
  await p.evaluate((token) => window.bento.store.commit((d) => { d.folders.find((f) => f.role === 'inbox').messages[0].sum.subject = `About ${token}` }, 'plant'), TOKEN)
  await handOver()
  await stopped(p, 'Save as new mailbox', 'folders[0].messages[0].sum.subject', JSON.stringify(await p.evaluate(() => [window.__picks, window.__written.length])) === '[1,1]')
  } catch (e) { ok(false, `Save as new mailbox: ${String(e.message).split('\n')[0]}`) }
  await p.close()

  H('.eml and attachments, with the token hidden by base64')
  p = await start(false)
  const b64 = (t) => Buffer.from(t, 'latin1').toString('base64').replace(/(.{76})/g, '$1\r\n')
  const eml = (body, file) => ['From: a@example.com', 'To: you@example.com', 'Subject: Encoded', 'Message-ID: <enc@x>', 'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="b"', '', '--b', 'Content-Type: text/plain', 'Content-Transfer-Encoding: base64', '', b64(body),
    '--b', 'Content-Type: application/octet-stream', 'Content-Disposition: attachment; filename="f.bin"', 'Content-Transfer-Encoding: base64', '', b64(file), '--b--', ''].join('\r\n')
  const openEml = async (raw) => {
    await p.evaluate((raw) => {
      const d = JSON.parse(JSON.stringify(window.bento.doc))
      for (const f of d.folders) f.messages = []
      d.folders.find((f) => f.role === 'inbox').messages.push({ id: 'm-enc', raw, sum: { from: 'a@example.com', fromName: '', to: [], subject: 'Encoded', date: 1, snippet: '', msgid: 'enc@x', refs: [], att: 1, cal: false }, flags: { seen: true }, labels: [], added: 1 })
      window.bento.loadDoc(JSON.stringify(d))
      localStorage.setItem('bento-mail-from', 'Me <you@example.com>')
      window.bento.show('mail')
    }, raw)
    await p.locator('.mv-row').click()
    await p.waitForSelector('.mv-att')
  }
  const made = async (go) => {
    await p.evaluate(() => document.querySelector('.m-alert-x').click())
    const n = p.downloads.length
    await go(); await settle(p)
    return { made: p.downloads.length - n, alert: await shown(p) }
  }
  const saveEml = () => made(async () => { await p.locator('.mv-msg-side button').last().click(); await p.locator('.mv-menu-item', { hasText: 'Export .eml' }).click() })
  const saveFile = () => made(() => p.click('.mv-att'))
  const saveMbox = () => made(async () => { await p.click('.m-logo'); await p.locator('.mv-menu-item', { hasText: 'Export all mail' }).click() })
  const saveDraftEml = (text) => made(async () => {
    await p.locator('.mv-subject').click()
    await p.keyboard.press('c')
    await p.waitForSelector('.mv-compose')
    await p.fill('.mv-compose .mv-compose-text', text)
    await boldAll()
    await p.locator('.mv-compose button', { hasText: 'Download .eml' }).click()
  })
  // a draft with no formatting is one text/plain part: bold it, so the draft
  // has an HTML part for the token rows to cover
  const boldAll = async () => { await p.keyboard.press('Control+a'); await p.keyboard.press('Control+b') }
  await hold(p)
  await openEml(eml('clean body', 'clean file'))
  ok((await saveEml()).made === 1 && (await saveFile()).made === 1, 'control: a clean message and a clean attachment are saved')
  ok((await saveMbox()).made === 1, 'control: File ▸ Export all mail saves a clean mailbox')
  await openEml(eml(`body ${TOKEN}`, `file ${TOKEN}`))
  const hidden = await p.evaluate((t) => !window.bento.doc.folders.some((f) => f.messages.some((m) => m.raw.includes(t))), TOKEN)
  for (const [what, r, place] of [['a message as .eml', await saveEml(), 'message.decoded'], ['an attachment', await saveFile(), 'attachment.content'], ['the mailbox as .mbox', await saveMbox(), 'mailbox.decoded']]) {
    ok(hidden && r.made === 0 && r.alert.up && r.alert.text.includes(place) && !PIECES.some((x) => r.alert.text.includes(x)),
      `${what}: the token is only there once decoded, and nothing is saved (${place})`)
  }
  // A PDF opened in the browser's own viewer leaves the page like a save does.
  const pdfEml = (file) => eml('a pdf', file).replace('Content-Type: application/octet-stream', 'Content-Type: application/pdf').replace('filename="f.bin"', 'filename="f.pdf"')
  const openPdfTab = async () => {
    await p.evaluate(() => document.querySelector('.m-alert-x').click())
    const before = context.pages().length
    // a build with no previews has no PDF chip: the row is red, not a stalled run
    if (!await p.locator('.mv-att[data-kind="pdf"]').count()) return { opened: -1, alert: await shown(p) }
    await p.locator('.mv-att[data-kind="pdf"]').click()
    await p.locator('.mv-attp .mv-btn', { hasText: 'Open in a new tab' }).click()
    await p.locator('.mv-dialog .mv-btn', { hasText: /^Open$/ }).click()
    await settle(p)
    const opened = context.pages().length - before
    for (const pg of context.pages().slice(before)) await pg.close()
    await p.keyboard.press('Escape')
    return { opened, alert: await shown(p) }
  }
  await openEml(pdfEml('%PDF-1.4\nclean\n%%EOF'))
  ok((await openPdfTab()).opened === 1, 'control: a clean PDF attachment opens in a new tab')
  await openEml(pdfEml(`%PDF-1.4\n${TOKEN}\n%%EOF`))
  {
    const r = await openPdfTab()
    ok(r.opened === 0 && r.alert.up && r.alert.text.includes('attachment.content') && !PIECES.some((x) => r.alert.text.includes(x)),
      'a PDF attachment opened in a new tab: the token is only there once decoded, and no tab opens (attachment.content)')
  }
  ok((await saveDraftEml('a clean draft \u00fc')).made === 1, 'control: a clean draft downloads')
  const draftFile = readFileSync(await p.downloads[p.downloads.length - 1].path(), 'latin1')
  ok(/^Content-Type: multipart\/alternative;/m.test(draftFile) && draftFile.includes('Content-Type: text/html; charset=utf-8'),
    'and it is the formatted body: a plain part and an HTML part, so the token row below covers the HTML part too')
  await p.fill('.mv-compose .mv-compose-text', `a draft \u00fc ${TOKEN}`)
  await boldAll()
  const draft = await made(() => p.locator('.mv-compose button', { hasText: 'Download .eml' }).click())
  ok(draft.made === 0 && draft.alert.up && draft.alert.text.includes('message') && !PIECES.some((x) => draft.alert.text.includes(x)) && await p.locator('.mv-compose').count() === 1,
    'a draft as .eml: not downloaded, and the draft stays open')
  const onTop = await p.evaluate(() => {
    const r = document.querySelector('.m-alert-text').getBoundingClientRect()
    return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('.m-alert')
  })
  ok(onTop, 'and the message is really on top of the open draft, not behind it')
  await p.close()

  H('the crash-recovery copy')
  p = await start(false)
  await hold(p)
  const copies = () => p.evaluate(() => new Promise((resolve) => {
    const rq = indexedDB.open('bento-mail-autosave')
    rq.onerror = () => resolve([])
    rq.onsuccess = () => {
      const db = rq.result
      if (!db.objectStoreNames.contains('recovery')) { db.close(); resolve([]); return }
      const g = db.transaction('recovery', 'readonly').objectStore('recovery').getAll()
      g.onsuccess = () => { db.close(); resolve(g.result.filter((r) => r.docId === window.bento.doc.docId).map((r) => r.json)) }
      g.onerror = () => { db.close(); resolve([]) }
    }
  }))
  await plant(p, 'title')
  await p.waitForTimeout(2600)
  const heldCopies = await copies()
  ok(heldCopies.length === 0 && await p.evaluate(() => window.bento.store.dirty), 'an edit that put a held token in the document writes no recovery copy')
  await p.evaluate(() => window.bento.store.commit((d) => { d.title = 'Clean copy' }))
  await p.waitForTimeout(2600)
  const clean = await copies()
  ok(clean.length === 1 && clean[0].includes('Clean copy') && !PIECES.some((x) => clean[0].includes(x)), 'control: with the token taken out, the next edit writes one, without it')
  H('the clipboard: Copy address of sender')
  p = await start(false)
  p.setDefaultTimeout(4000) // a missing menu fails its row in seconds
  await hold(p)
  const copyFrom = async (from) => {
    await p.evaluate((from) => {
      window.__copied = []
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s) => { window.__copied.push(s) } } })
      document.execCommand = () => { window.__copied.push('execCommand'); return true }
      const raw = `From: ${from}\r\nTo: you@example.com\r\nSubject: Copy\r\nMessage-ID: <copy@x>\r\n\r\nbody\r\n`
      const d = JSON.parse(JSON.stringify(window.bento.doc))
      for (const f of d.folders) f.messages = []
      d.folders.find((f) => f.role === 'inbox').messages.push({ id: 'm-copy', raw, sum: { from, fromName: '', to: [], subject: 'Copy', date: 1, snippet: '', msgid: 'copy@x', refs: [], att: 0, cal: false }, flags: { seen: true }, labels: [], added: 1 })
      window.bento.loadDoc(JSON.stringify(d))
      window.bento.show('mail')
      document.querySelector('.m-alert-x')?.click()
    }, from)
    await p.locator('.mv-row').click()
    await p.locator('.mv-msg-head').last().click({ button: 'right', position: { x: 120, y: 12 } })
    await p.locator('.m-ctx-item', { hasText: 'Copy address of sender' }).click()
    await settle(p)
    return { copied: await p.evaluate(() => window.__copied), alert: await shown(p) }
  }
  try {
  const clean = await copyFrom('ana@example.com')
  ok(JSON.stringify(clean.copied) === '["ana@example.com"]' && !clean.alert.up, `control: a clean address is copied (${JSON.stringify(clean.copied)})`)
  const held = await copyFrom(`x${TOKEN}@example.com`)
  ok(held.copied.length === 0 && held.alert.up && held.alert.text.includes('sender address') && !PIECES.some((x) => held.alert.text.includes(x)),
    `an address holding the token: nothing reaches the clipboard, and the message names the place and never the token (${JSON.stringify(held.copied)})`)
  } catch (e) { ok(false, `the clipboard: ${String(e.message).split('\n')[0]}`) }
  await p.close()

  H('ordinary mail is never stopped')
  p = await start(false)
  await hold(p)
  await p.evaluate(() => window.bento.store.commit((d) => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk'
    d.folders[0].messages.push({ id: 'm-words', raw: `Subject: password\r\n\r\nAuthorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789\r\naccess_token=${jwt}\r\nfake-"quoted"`,
      sum: { from: 'it@example.com', fromName: '', to: [], subject: 'password', date: 1, snippet: jwt, msgid: '', refs: [], att: 0, cal: false }, flags: {}, labels: [], added: 1 })
  }))
  await p.evaluate(() => window.bento.save()); await settle(p)
  const mailFile = p.downloads.length ? readFileSync(await p.downloads[0].path(), 'utf8') : ''
  ok(mailFile.includes('abcdefghijklmnopqrstuvwxyz0123456789') && !(await shown(p)).up, 'mail with a bearer header, a JWT and the first part of the held token still saves, unchanged')
  ok(await p.evaluate(() => window.bento.serialize().includes('Bearer abcdefghij')), 'and serializes')
  await p.close()

  ok(stray.length === 0, `no request to anywhere but the rig's own server (${JSON.stringify(stray)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
  ok(!logs.some((l) => PIECES.some((x) => l.includes(x))), `the console never showed the token (${logs.length} lines)`)
} finally {
  await browser.close()
  await new Promise((r) => server.close(r))
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
