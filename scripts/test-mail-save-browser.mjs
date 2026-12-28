// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail keeps a mailbox safe between saves (docs/PLATFORM.md §4): the
// `bento/enc` password envelope, and crash recovery. The built shell, served
// from a local http origin so IndexedDB lasts across pages, driven by keys.
//
//   npm run build:single --prefix mail && node scripts/test-mail-save-browser.mjs
//
// Rows:
//   · File ▸ Set password… (typed twice, Enter) saves the file sealed: the
//     block is a bento/enc envelope, and neither the title nor a message
//     subject is in the file as plain text;
//   · that file opens behind a gate (the loader's `locked` contract); a wrong
//     password is refused and changes nothing; the right one opens it with
//     every message; an edit saved again stays sealed and round-trips;
//   · a protected document leaves no plaintext recovery copy: turning the
//     password on deletes the one an edit had left, and edits made while it
//     is on write none;
//   · a crash (an edit, then the tab closed without saving) offers the edit
//     back on reopen, and Restore puts it back; Discard deletes the copy;
//   · Remove password saves the file plain again; until a save of it
//     succeeds the file is still encrypted, so still no plaintext copy;
//   · a recovery write IndexedDB never answers does not stop the copies;
//   · a file that is not readable is still refused, and an identity-sealed
//     envelope is refused rather than asked a password it cannot have.
// Every request outside the rig's own server is aborted and counted.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL_PATH = process.env.MAIL_SHELL_PATH || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url)
const shell = readFileSync(SHELL_PATH, 'utf8')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s) => console.log(`\n=== ${s} ===`)

// Files the rig serves, by path. A saved file is put back here to be reopened.
const files = new Map([['/shell.html', shell]])
const server = createServer((q, s) => {
  const body = files.get(new URL(q.url, 'http://x').pathname)
  if (body === undefined) return s.writeHead(404).end()
  s.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const BASE = `http://127.0.0.1:${server.address().port}`

const block = (html) => /<script type="application\/bento\+json" id="bento-doc">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? ''
const PASS = 'correct horse 42'
const TITLE = 'Ledger Quokka 7731'

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 900 } })
  const stray = [], errors = []
  await context.route(/^https?:/, (r) => (r.request().url().startsWith(BASE) ? r.continue() : (stray.push(r.request().url()), r.abort())))
  await context.routeWebSocket(/.*/, (ws) => { stray.push(ws.url()); ws.close() })
  // No File System Access: every save is a download the rig can read.
  await context.addInitScript(() => { delete window.showSaveFilePicker; delete Window.prototype.showSaveFilePicker })

  const open = async (path, { gate = false } = {}) => {
    const p = await context.newPage()
    p.setDefaultTimeout(8000)
    p.on('pageerror', (e) => errors.push(`${path}: ${e.message}`))
    p.downloads = []
    p.on('download', (d) => p.downloads.push(d))
    await p.goto(BASE + path)
    if (gate) await p.waitForSelector('.m-gate input[type=password]')
    else await p.waitForFunction(() => window.bento?.doc && document.querySelector('.m-bar'))
    return p
  }
  /** The file the last save downloaded. */
  const saved = async (p, n) => {
    for (let i = 0; i < 100 && p.downloads.length < n; i++) await p.waitForTimeout(50)
    const d = p.downloads[n - 1]
    return d ? readFileSync(await d.path(), 'utf8') : ''
  }
  /** Every record in mail's autosave database, as text. */
  const stored = (p) => p.evaluate(() => new Promise((resolve) => {
    const rq = indexedDB.open('bento-mail-autosave')
    rq.onerror = () => resolve({ recovery: [], versions: [] })
    rq.onsuccess = () => {
      const db = rq.result
      const out = { recovery: [], versions: [] }
      const names = [...db.objectStoreNames].filter((n) => n in out)
      if (!names.length) { db.close(); resolve(out); return }
      const t = db.transaction(names, 'readonly')
      for (const n of names) { const g = t.objectStore(n).getAll(); g.onsuccess = () => { out[n] = g.result.map((r) => JSON.stringify(r)) } }
      t.oncomplete = () => { db.close(); resolve(out) }
    }
  }))
  const recoveryFor = async (p, docId) => (await stored(p)).recovery.filter((r) => r.includes(docId))
  const rename = async (p, name) => {
    await p.click('.m-title')
    await p.keyboard.press('ControlOrMeta+a')
    await p.keyboard.type(name)
    await p.keyboard.press('Enter')
  }
  const fileMenu = async (p) => {
    await p.click('.m-logo')
    return p.locator('.mv-menu .mv-menu-label').allTextContents()
  }

  // ── a plain file with a docId: the starter mailbox, saved once
  H('a plain mailbox')
  let p = await open('/shell.html')
  await rename(p, TITLE)
  await p.keyboard.press('ControlOrMeta+s')
  const plain = await saved(p, 1)
  const docId = await p.evaluate(() => window.bento.doc.docId)
  const subjects = await p.evaluate(() => window.bento.doc.folders.flatMap((f) => f.messages.map((m) => m.sum.subject)).filter((s) => s.length > 6))
  const count = await p.evaluate(() => window.bento.doc.folders.reduce((n, f) => n + f.messages.length, 0))
  ok(block(plain).includes(TITLE) && subjects.length > 0, `control: a plain save holds the title and the mail as text (${subjects.length} subjects)`)
  await p.close({ runBeforeUnload: false })
  files.set('/plain.html', plain)

  // ── crash recovery
  H('a crash, then reopening')
  p = await open('/plain.html')
  ok(await p.locator('.m-recover').count() === 0, 'a file opened fresh offers nothing')
  await rename(p, 'Edited before the crash')
  await p.waitForTimeout(2600)
  const copies = await recoveryFor(p, docId)
  ok(copies.length === 1 && copies[0].includes('Edited before the crash'), 'an edit leaves one recovery copy of the mailbox in this browser')
  await p.close({ runBeforeUnload: false })        // the tab dies; nothing was saved
  p = await open('/plain.html')
  await p.waitForSelector('.m-recover')
  ok(await p.evaluate(() => window.bento.doc.title) === TITLE, 'reopened: the file is what opens, and the edit is offered')
  ok(await p.evaluate(() => document.activeElement?.textContent) === 'Restore', 'Restore has the focus')
  await p.keyboard.press('Enter')
  const restored = await p.evaluate(() => window.bento.doc.title === 'Edited before the crash' && window.bento.store.dirty && document.title.includes('Edited before the crash'))
  ok(restored, 'Enter restores the edit: on screen, in the tab, and unsaved until saved')
  ok(await p.locator('.m-recover').count() === 0, 'and the banner goes')
  await p.keyboard.press('ControlOrMeta+z')
  ok(restored && await p.evaluate(() => window.bento.doc.title) === TITLE, 'the restore is one undo step')
  await p.close({ runBeforeUnload: false })
  p = await open('/plain.html')
  await p.waitForSelector('.m-recover')
  await p.click('.m-recover button:has-text("Discard")')
  await p.waitForTimeout(200)
  ok((await recoveryFor(p, docId)).length === 0, 'Discard deletes the copy')
  await p.close({ runBeforeUnload: false })
  p = await open('/plain.html')
  await p.waitForTimeout(500)
  ok(await p.locator('.m-recover').count() === 0, 'and the next open offers nothing')

  // ── setting a password
  H('File ▸ Set password…')
  await rename(p, `${TITLE} draft`)
  await p.waitForTimeout(2600)
  ok((await recoveryFor(p, docId)).length === 1, 'control: an unprotected edit left a plaintext copy')
  const rows = await fileMenu(p)
  ok(rows.includes('Set password…') && !rows.includes('Remove password'), `the File menu offers Set password… (${JSON.stringify(rows)})`)
  await p.click('.mv-menu-item:has-text("Set password…")')
  await p.waitForSelector('.m-pass-dialog')
  await p.keyboard.type(PASS)
  await p.keyboard.press('Tab')
  await p.keyboard.type('a different one')
  await p.keyboard.press('Enter')
  ok(await p.locator('.m-pass-dialog').count() === 1 && /different/.test(await p.locator('.m-pass-dialog .m-gate-err').textContent()),
    'two passwords that differ are refused, and the dialog stays')
  await p.fill('.m-pass-dialog label:nth-of-type(2) input', PASS)
  await p.focus('.m-pass-dialog label:nth-of-type(2) input')
  await p.keyboard.press('Enter')
  const sealed = await saved(p, 1)
  const env = (() => { try { return JSON.parse(block(sealed)) } catch { return null } })()
  ok(env?.format === 'bento/enc' && env.v === 1 && !!env.data, 'it saves at once, and the block is a bento/enc envelope')
  ok(!sealed.includes(TITLE) && !subjects.some((s) => sealed.includes(s)), 'neither the title nor any subject is in the file as plain text')
  ok((await recoveryFor(p, docId)).length === 0, 'the plaintext recovery copy the edit left is deleted')
  await rename(p, `${TITLE} sealed edit`)
  await p.waitForTimeout(2600)
  const after = await stored(p)
  ok(!after.recovery.concat(after.versions).some((r) => r.includes(docId) || r.includes(TITLE)),
    'an edit while protected writes no recovery copy and no version: nothing of the mailbox is in IndexedDB')
  ok((await fileMenu(p)).includes('Remove password'), 'the File menu now offers Remove password')
  await p.keyboard.press('Escape')
  await p.close({ runBeforeUnload: false })
  files.set('/sealed.html', sealed)

  // ── opening it
  H('opening the protected file')
  p = await open('/sealed.html', { gate: true })
  ok(await p.evaluate(() => window.bento?.locked === true && !window.bento.doc && !document.querySelector('.m-bar')),
    'it waits at a password gate: bento.locked, no document and no app yet')
  ok(await p.evaluate((t) => !document.title.includes(t) && !document.body.textContent.includes(t), TITLE), 'the gate shows neither the title nor any mail')
  await p.keyboard.type('wrong password')
  await p.keyboard.press('Enter')
  await p.waitForFunction(() => document.querySelector('.m-gate-err')?.textContent)
  ok(await p.evaluate(() => window.bento.locked === true && !window.bento.doc && !!document.querySelector('.m-gate')),
    'a wrong password is refused: still locked, nothing opened')
  ok(await p.evaluate(() => document.activeElement?.type === 'password'), 'and the field keeps the focus to try again')
  ok(p.downloads.length === 0 && (await recoveryFor(p, docId)).length === 0, 'and nothing was written anywhere')
  await p.keyboard.press('ControlOrMeta+a')
  await p.keyboard.type(PASS)
  await p.keyboard.press('Enter')
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.m-bar'))
  ok(await p.evaluate(() => window.bento.doc.folders.reduce((n, f) => n + f.messages.length, 0)) === count
    && await p.evaluate(() => window.bento.doc.title) === `${TITLE} draft` && await p.evaluate((id) => window.bento.doc.docId === id, docId),
    `the right password opens it: the same mailbox, title, id and all ${count} messages`)
  ok(await p.evaluate(() => !document.querySelector('.m-gate') && !document.querySelector('input[type=password]')), 'and the gate and its field are gone')
  await p.waitForTimeout(500)
  ok(await p.locator('.m-recover').count() === 0, 'no recovery is offered for a protected mailbox')
  await rename(p, `${TITLE} round trip`)
  await p.waitForTimeout(2600)
  ok((await recoveryFor(p, docId)).length === 0, 'an edit after unlocking writes no plaintext copy')
  await p.keyboard.press('ControlOrMeta+s')
  const again = await saved(p, 1)
  ok(JSON.parse(block(again)).format === 'bento/enc' && !again.includes(TITLE), 'saving again stays sealed')
  await p.close({ runBeforeUnload: false })
  files.set('/again.html', again)
  p = await open('/again.html', { gate: true })
  await p.keyboard.type(PASS)
  await p.keyboard.press('Enter')
  await p.waitForFunction(() => window.bento?.doc)
  ok(await p.evaluate(() => window.bento.doc.title) === `${TITLE} round trip`, 'and it round-trips: reopened with the password, the edit is there')

  // ── removing it
  H('File ▸ Remove password')
  // The first try's save is cancelled (a file picker the person closes), so
  // the file on disk is still encrypted: it is still a protected mailbox.
  await p.evaluate(() => { window.showSaveFilePicker = async () => { throw new DOMException('The user aborted a request.', 'AbortError') } })
  await fileMenu(p)
  await p.click('.mv-menu-item:has-text("Remove password")')
  await p.click('.mv-dialog button:has-text("Remove password")')
  await p.waitForFunction(() => !document.querySelector('.m-alert').hidden)
  await rename(p, `${TITLE} removal unsaved`)
  await p.waitForTimeout(2600)
  ok(p.downloads.length === 0 && (await recoveryFor(p, docId)).length === 0,
    'a removal whose save was cancelled leaves the file encrypted, and an edit still writes no plaintext copy')
  await p.evaluate(() => { delete window.showSaveFilePicker })
  await p.keyboard.press('ControlOrMeta+s')
  const open2 = await saved(p, 1)
  ok(block(open2).includes(`${TITLE} removal unsaved`) && !block(open2).includes('bento/enc'), 'saving then writes the file plain')
  await rename(p, 'Unprotected again')
  await p.waitForTimeout(2600)
  ok((await recoveryFor(p, docId)).length === 1, 'and recovery copies are written again')
  await p.close({ runBeforeUnload: false })

  // ── a clear that fails
  H('a cache clear that fails')
  {
    const q = await context.newPage()
    q.setDefaultTimeout(8000)
    q.on('pageerror', (e) => errors.push(`cache: ${e.message}`))
    q.downloads = []
    q.on('download', (d) => q.downloads.push(d))
    // the mail cache's database cannot be opened, so its clear cannot be confirmed
    await q.addInitScript(() => {
      const real = IDBFactory.prototype.open
      IDBFactory.prototype.open = function (name, ...rest) {
        if (name === 'bento-mail-cache') throw new DOMException('refused by the rig', 'UnknownError')
        return real.call(this, name, ...rest)
      }
    })
    await q.goto(BASE + '/plain.html')
    await q.waitForFunction(() => window.bento?.doc && document.querySelector('.m-bar'))
    await fileMenu(q)
    await q.click('.mv-menu-item:has-text("Set password…")')
    await q.keyboard.type(PASS)
    await q.keyboard.press('Tab')
    await q.keyboard.type(PASS)
    await q.keyboard.press('Enter')
    await q.waitForFunction(() => !document.querySelector('.m-alert').hidden)
    await q.waitForTimeout(300)
    const alertText = await q.locator('.m-alert-text').textContent()
    ok(/not set/.test(alertText) && !alertText.includes(PASS), `the password is not set, and it says why (${JSON.stringify(alertText)})`)
    ok(q.downloads.length === 0 && (await fileMenu(q)).includes('Set password…'), 'nothing is saved, and nothing claims the mailbox is protected')
    await q.close({ runBeforeUnload: false })
  }

  // ── a write IndexedDB never answers (what Chromium does with a value over
  // its ~130 MB limit: the transaction aborts and the request fires nothing)
  H('a recovery write that never answers')
  {
    const q = await context.newPage()
    q.setDefaultTimeout(8000)
    q.on('pageerror', (e) => errors.push(`hung: ${e.message}`))
    await q.addInitScript(() => {
      const put = IDBObjectStore.prototype.put
      let first = true
      IDBObjectStore.prototype.put = function (...a) {
        if (this.name !== 'recovery' || !first) return put.apply(this, a)
        first = false
        this.transaction.abort()
        return {}                     // a request whose handlers never run
      }
    })
    await q.goto(BASE + '/plain.html')
    await q.waitForFunction(() => window.bento?.doc && document.querySelector('.m-bar'))
    await q.keyboard.press('Escape')
    await rename(q, 'After a write that never answered')
    let landed = false
    for (let i = 0; i < 40 && !landed; i++) {
      await q.waitForTimeout(500)
      landed = (await recoveryFor(q, docId)).some((r) => r.includes('After a write that never answered'))
    }
    ok(landed, 'the copy is made again rather than waited on for the rest of the session')
    await q.close({ runBeforeUnload: false })
  }

  // ── what is still refused
  H('files it cannot read')
  const withBlock = (body) => shell.replace(/(<script type="application\/bento\+json" id="bento-doc">)[\s\S]*?(<\/script>)/, (_m, a, b) => a + body + b)
  files.set('/broken.html', withBlock('{"format":"bento/mail","version":1,'))
  files.set('/idseal.html', withBlock(JSON.stringify({ format: 'bento/enc', v: 1, kdf: 'hkdf-kdoc', salt: 'AAAA', iv: 'AAAA', data: 'AAAA' })))
  for (const [path, what] of [['/broken.html', 'a block that is not JSON'], ['/idseal.html', 'an envelope sealed to a person, not a password']]) {
    const q = await context.newPage()
    const errs = []
    q.on('pageerror', (e) => errs.push(e.message))
    await q.goto(BASE + path)
    await q.waitForFunction(() => window.bento)
    await q.waitForTimeout(200)
    ok(await q.evaluate(() => window.bento.refused === true && !window.bento.doc && !document.querySelector('.m-gate') && /could not be opened/.test(document.body.textContent)),
      `${what}: refused with its own card, no gate, no mailbox`)
    await q.close()
  }

  ok(stray.length === 0, `no request to anywhere but the rig's own server (${JSON.stringify(stray)})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} finally {
  await browser.close()
  await new Promise((r) => server.close(r))
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
