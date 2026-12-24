// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Password protection in bento/type: protect a document through the Save menu,
// save it, reopen the saved FILE behind its gate, unlock it, and take the
// password off again.
//
//   npm run build:single --prefix type && node scripts/test-type-password-browser.mjs
//
// WHAT THIS PROVES, in the packaged document served over http (the origin a
// real file gets IndexedDB on):
//   1. Save ▾ → "Save with password…" asks twice, refuses a mismatch, and the
//      save it then makes carries a bento/enc envelope and NO plaintext: not
//      the typed marker, not the title, no first-page preview;
//   2. plaintext snapshots autosave wrote BEFORE the password are purged, and
//      edits after it leave none (PLATFORM §4: encrypted docs are never
//      snapshotted to IndexedDB in plaintext);
//   3. the tab title goes neutral ("bento/type") the moment the password is set;
//   4. the saved file reopens behind the gate: the loader's `{ locked }` stub is
//      published before any password, the title is neutral, a wrong password
//      says so and opens nothing, the right one opens the document with its
//      marker;
//   5. after unlocking, a save is encrypted again (the password is held);
//   6. "Save without password" writes plaintext again.
//
// Mutations (run, judged by exit code): passwordGate never calling
// setEncryptionPassword → 5 red; passwordRows skipping the IndexedDB purge →
// 2 red; main.ts without the locked stub → 4 red; no gate at all (base) → the
// Save-menu row is missing and every row after it is red.
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = readFileSync(new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url), 'utf8')
const MARKER = 'zq-password-marker-4471'
const PASS = 'correct horse battery 9'

// One origin for every page: the shell at /, and whatever a test saved at /saved/<n>.
const files = new Map([['/', SHELL]])
const server = createServer((req, res) => {
  const body = files.get(req.url.split('?')[0])
  if (body === undefined) { res.writeHead(404); res.end(); return }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(body)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`

const docBlock = (html) => html.match(/<script[^>]*id="bento-doc"[^>]*>([\s\S]*?)<\/script>/)?.[1].trim() ?? ''

const scanIndexedDB = (page, m) => page.evaluate(async (m) => {
  const hits = []
  for (const { name } of await indexedDB.databases()) {
    if (!name) continue
    const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
    for (const store of db.objectStoreNames) {
      const all = await new Promise((res, rej) => { const r = db.transaction(store, 'readonly').objectStore(store).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
      if (all.some((rec) => { try { return JSON.stringify(rec).includes(m) } catch { return false } })) hits.push(`${name}/${store}`)
    }
    db.close()
  }
  return hits
}, m)

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
// No File System Access: every save is a download the rig can read.
const context = await browser.newContext({ acceptDownloads: true })
await context.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker })
const errors = []
let saved = 0
/** Run `act`, return the text of the file it downloads (null if none in time). */
const download = async (page, act) => {
  const d = page.waitForEvent('download', { timeout: 15000 }).catch(() => null)
  await act()
  const dl = await d
  if (!dl) return null
  const path = await dl.path()
  return path ? readFileSync(path, 'utf8') : null
}
const openSaveMenu = async (page) => {
  await page.click('#saveMore')
  await page.waitForSelector('#saveMenu:not([hidden])', { timeout: 5000 })
}
const menuRow = (page, label) => page.locator('#saveMenu [role=menuitem]', { hasText: label })

try {
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(base + '/')
  await page.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
  const title = await page.evaluate(() => window.bento.doc.title)

  // an edit, then the autosave debounce, so a plaintext snapshot exists to purge
  const bb = await page.locator('#paper p[data-kind=para]').first().boundingBox()
  await page.mouse.click(bb.x + 4, bb.y + bb.height / 2)
  await page.keyboard.press('End')
  await page.keyboard.type(' ' + MARKER)
  await page.waitForTimeout(4000)
  ok((await scanIndexedDB(page, MARKER)).length > 0, 'before a password, autosave holds the edit in IndexedDB (so the purge below is real)')

  // 1. Save ▾ → Save with password…
  await openSaveMenu(page)
  const row = menuRow(page, 'Save with password…')
  ok(await row.count() === 1, 'Save ▾ offers "Save with password…"')
  // without the row nothing below can run: say so as a failing row, not a timeout
  if (await row.count() !== 1) throw new Error('no "Save with password…" row')
  await row.click()
  await page.waitForSelector('.t-pwdlg', { timeout: 5000 })
  const [p1, p2] = await page.locator('.t-pwdlg input[type=password]').all()
  await p1.fill(PASS); await p2.fill(PASS + 'x')
  await page.locator('.t-pwdlg button[type=submit]').click()
  const mism = await page.locator('.t-pwdlg .t-pwerr').textContent()
  ok(/do not match/i.test(mism ?? '') && await page.locator('.t-pwdlg').count() === 1, `a mismatched confirmation is refused, dialog stays (${JSON.stringify(mism)})`)
  await p2.fill(PASS)
  const hint = await page.locator('.t-pwhint').textContent()
  ok(/strong/i.test(hint ?? ''), `a strength hint is shown (${JSON.stringify(hint)})`)
  const enc = await download(page, () => page.locator('.t-pwdlg button[type=submit]').click())
  ok(!!enc, 'setting the password saves the file')
  const block = enc ? docBlock(enc) : ''
  ok(/"format":"bento\/enc"/.test(block), 'the saved #bento-doc block is a bento/enc envelope')
  ok(!!enc && !enc.includes(MARKER) && !enc.includes(title) && !enc.includes('data-bento-preview'),
    `the saved bytes hold no plaintext: no marker (${enc?.includes(MARKER)}), no title (${enc?.includes(title)}), no preview (${enc?.includes('data-bento-preview')})`)

  // 2 + 3
  ok((await scanIndexedDB(page, MARKER)).length === 0, 'the plaintext snapshots from before the password are gone from IndexedDB')
  ok(await page.title() === 'bento/type', `the tab title went neutral (${JSON.stringify(await page.title())})`)
  await page.keyboard.type(' more-' + MARKER)
  await page.waitForTimeout(4000)
  ok((await scanIndexedDB(page, MARKER)).length === 0, 'edits after the password leave no plaintext in IndexedDB')

  // 4. reopen the saved file
  files.set('/saved/1', enc ?? '')
  const r = await context.newPage()
  r.on('pageerror', (e) => errors.push(String(e)))
  await r.goto(base + '/saved/1')
  await r.waitForSelector('.t-pwgate input[type=password]', { timeout: 15000 }).catch(() => {})
  const gate = await r.evaluate(() => ({
    gate: !!document.querySelector('.t-pwgate input[type=password]'),
    stub: JSON.stringify({ format: window.bento?.format, locked: window.bento?.locked, doc: !!window.bento?.doc }),
    title: document.title,
    focused: document.activeElement?.matches?.('.t-pwgate input') ?? false,
    text: document.body.innerText,
  }))
  ok(gate.gate, 'the saved file opens behind the password gate')
  ok(gate.stub === '{"format":"bento/type","locked":true,"doc":false}', `the loader's locked stub is published before unlock (${gate.stub})`)
  ok(gate.title === 'bento/type' && !gate.text.includes(MARKER) && !gate.text.includes(title), `while locked the page shows nothing of the document (title ${JSON.stringify(gate.title)})`)
  ok(gate.focused, 'the password field has focus')
  await r.fill('.t-pwgate input', 'wrong password')
  await r.keyboard.press('Enter')
  await r.waitForFunction(() => document.querySelector('.t-pwgate .t-pwerr')?.textContent, null, { timeout: 15000 }).catch(() => {})
  const wrong = await r.evaluate(() => ({ err: document.querySelector('.t-pwgate .t-pwerr')?.textContent, doc: !!window.bento?.doc }))
  ok(/wrong password/i.test(wrong.err ?? '') && !wrong.doc, `a wrong password says so and opens nothing (${JSON.stringify(wrong.err)})`)
  await r.fill('.t-pwgate input', PASS)
  await r.keyboard.press('Enter')
  await r.waitForFunction(() => window.bento?.doc, null, { timeout: 20000 }).catch(() => {})
  const opened = await r.evaluate((m) => ({
    gate: !!document.querySelector('.t-pwgate'),
    marker: JSON.stringify(window.bento?.doc ?? {}).includes(m),
    painted: document.querySelector('#paper')?.textContent.includes(m) ?? false,
    title: document.title,
  }), MARKER)
  ok(!opened.gate && opened.marker && opened.painted, `the right password opens the document with its text (gate gone ${!opened.gate}, marker ${opened.marker}, painted ${opened.painted})`)
  ok(opened.title === 'bento/type', `the unlocked document keeps a neutral tab title (${JSON.stringify(opened.title)})`)

  // 5. ⌘S after unlocking writes encrypted again
  await r.locator('#paper p[data-kind=para]').first().click()
  const again = await download(r, () => r.keyboard.press('ControlOrMeta+s'))
  ok(!!again && /"format":"bento\/enc"/.test(docBlock(again)) && !again.includes(MARKER), 'a save after unlocking is encrypted again, no plaintext')

  // 5b. a template is a NEW document: it does not inherit this file's password
  const t2 = await context.newPage()
  t2.on('pageerror', (e) => errors.push(String(e)))
  await t2.goto(base + '/saved/1')
  await t2.fill('.t-pwgate input', PASS)
  await t2.keyboard.press('Enter')
  await t2.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
  await t2.click('#mark')
  await t2.locator('#fileMenu button', { hasText: 'Start from a template' }).click()
  await t2.locator('[role=dialog] button', { hasText: 'Memo' }).first().click()
  await t2.locator('button', { hasText: 'Start new document' }).click()
  await t2.waitForFunction(() => window.bento.doc.title === 'Memo')
  const memo = await download(t2, () => t2.keyboard.press('ControlOrMeta+s'))
  ok(!!memo && /"format":"bento\/type"/.test(docBlock(memo)) && !memo.includes(MARKER), 'a template opened from a password-protected file saves without the old password, and with none of its text')
  await t2.close()

  // 6. Save without password
  await openSaveMenu(r)
  ok(await menuRow(r, 'Change password…').count() === 1, 'an encrypted document offers "Change password…"')
  const plain = await download(r, () => menuRow(r, 'Save without password').click())
  const pb = plain ? docBlock(plain) : ''
  ok(!!plain && /"format":"bento\/type"/.test(pb.replace(/\\u003c/g, '<')) && plain.includes(MARKER), 'Save without password writes the document as plain bento/type again')

  // 7. a password set, then the save cancelled: the file on disk is still plain,
  // so the document must not look saved
  const c = await context.newPage()
  c.on('pageerror', (e) => errors.push(String(e)))
  await c.addInitScript(() => { window.showSaveFilePicker = () => Promise.reject(new DOMException('cancelled', 'AbortError')) })
  await c.goto(base + '/')
  await c.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
  const clean = await c.locator('#save').innerText()
  await openSaveMenu(c)
  await menuRow(c, 'Save with password…').click()
  for (const i of await c.locator('.t-pwdlg input[type=password]').all()) await i.fill(PASS)
  await c.locator('.t-pwdlg button[type=submit]').click()
  await c.waitForTimeout(800)
  const after = await c.locator('#save').innerText()
  ok(/saved/i.test(clean) && !/saved/i.test(after), `a cancelled save after setting a password does not read as saved (${JSON.stringify(clean)} → ${JSON.stringify(after)})`)
  await c.close()

  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} catch (e) {
  ok(false, `the rig could not continue: ${e.message.split('\n')[0]}`)
} finally {
  await browser.close()
  server.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
