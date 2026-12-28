// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/form, password protection of the OWNER FILE, in the packaged shell.
//
//   npm run build:single --prefix form && node scripts/test-form-password-browser.mjs
//
// WHAT THIS PROVES, in the built single file, opened from file://, driving the
// real menu, dialogs and Save button (a headless browser has no save picker,
// so every save is a download this rig reads):
//   1. the first response to arrive suggests a password, once: "Not now" is
//      remembered, and a second response does not ask again;
//   2. an unprotected form keeps a recovery snapshot in the browser (the
//      positive control for 3: the probe can see one);
//   3. setting a password (typed twice, a mismatch refused) deletes that
//      snapshot, and no plaintext snapshot is written while it is set;
//   4. the saved file's #bento-doc block is a bento/enc envelope, and neither
//      an answer, the private key nor the form's title is anywhere in its bytes;
//   5. the form copy saved from that protected owner file is NOT an envelope
//      (nor is the collector: a collecting device never needs the password),
//      holds no private key and no answers, and opens straight into fill mode;
//      the duplicate saved at the same moment IS an envelope (the control: the
//      password was held when the form copy was written plain);
//      The Send sheet says so and its Save writes the same plain copy.
//   6. the saved file reopens at a gate: window.bento is { format, version,
//      locked }, no builder exists, nothing of the form is on screen; a wrong
//      password stays locked and says so; the right one opens the builder with
//      the responses still there, and the next save is an envelope again;
//   7. removing the password makes the next save plain again;
//   8. no page error, and no request of any kind beyond the files themselves.
//
// Never skips: with no browser the import below throws and the rig fails.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const SHELL = process.env.FORM_SHELL || new URL('../form/dist-single/Bento_Form.bento.html', import.meta.url).href
// (long needles: a short word turns up in base64 by chance)
const TITLE = 'Quince Lantern Picnic'
const NAME = 'Persimmon Orchard Seventeen'
const NAME2 = 'Medlar Harbour Ninety'
const CHOICE = 'Yes, I will be there'
const PASS = 'correct horse battery staple'
const OPEN = '<script type="application/bento+json" id="bento-doc">'
const CLOSE = '</' + 'script>'
const blockOf = (html) => html.slice(html.indexOf(OPEN) + OPEN.length, html.indexOf(CLOSE, html.indexOf(OPEN)))
const parsed = (html) => { try { return JSON.parse(blockOf(html)) } catch { return null } }

const tmp = mkdtempSync(join(tmpdir(), 'bento-form-pw-rig-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })
  const requests = []
  const sockets = []
  const errors = []
  context.on('request', (r) => requests.push(r.url()))
  await context.route(/^https?:/, (r) => r.abort())
  await context.routeWebSocket(/.*/, (ws) => { sockets.push(ws.url()); ws.close() })
  // no save picker in a headless browser: every write is a download the rig reads
  await context.addInitScript(() => { delete window.showSaveFilePicker })
  const watch = (page, name) => {
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`))
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: console: ${m.text()}`) })
  }
  const outside = () => requests.filter((u) => !/^(?:file|blob|data):/.test(u))

  const downloadOf = async (page, act) => {
    const [dl] = await Promise.all([page.waitForEvent('download'), act()])
    return { html: readFileSync(await dl.path(), 'utf8'), name: dl.suggestedFilename() }
  }
  const menuItem = async (page, label) => {
    await page.click('.fm-right .bkm-trigger')
    await page.locator('.bkm-item', { hasText: label }).first().click()
  }
  const menuLabels = async (page) => {
    await page.click('.fm-right .bkm-trigger')
    const labels = await page.$$eval('.bkm-item .bkm-text', (ns) => ns.map((n) => n.textContent))
    await page.keyboard.press('Escape')
    return labels
  }
  const saveOf = (page) => downloadOf(page, () => page.click('.fm-right button[aria-label="Save"]'))
  /** this docId's recovery snapshot as the browser holds it, or null (never creates the database) */
  const recoveryOf = (page, docId) => page.evaluate(async (docId) => {
    if (!(await indexedDB.databases()).some((d) => d.name === 'bento-form-autosave')) return null
    const db = await new Promise((res, rej) => { const r = indexedDB.open('bento-form-autosave'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
    try {
      if (!db.objectStoreNames.contains('recovery')) return null
      const row = await new Promise((res, rej) => { const r = db.transaction('recovery').objectStore('recovery').get(docId); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
      return row ? row.json : null
    } finally { db.close() }
  }, docId)
  /** Open a form copy and answer the required questions through its controls. */
  const answer = async (file, name) => {
    const page = await context.newPage()
    watch(page, 'form copy')
    await page.goto(pathToFileURL(file).href)
    await page.waitForFunction(() => window.bento?.doc)
    const shape = await page.evaluate(() => ({
      mode: window.bento.mode, locked: window.bento.locked,
      fill: document.querySelectorAll('[data-fill]').length,
      gate: document.querySelectorAll('[data-gate]').length,
      builder: document.querySelectorAll('[data-builder]').length,
    }))
    await page.locator('[data-item="q-name"] input').fill(name)
    await page.locator('[data-item="q-coming"] label', { hasText: CHOICE }).click()
    for (let i = 0; i < 10; i++) {
      const next = page.locator('[data-fill] button', { hasText: /^Next$/ })
      if (await next.count() && await next.isVisible()) await next.click()
      else break
    }
    await page.locator('[data-fill] button[type="submit"]').click()
    await page.waitForSelector('[data-response-code]', { state: 'attached', timeout: 5000 }).catch(() => {})
    const code = await page.evaluate(() => document.querySelector('[data-response-code]')?.value ?? '')
    await page.close()
    return { shape, code }
  }
  const SUGGESTION = '[data-password-suggestion]'

  // ---- the owner file, a title of its own, and two answered copies
  const owner = await context.newPage()
  watch(owner, 'owner')
  await owner.goto(SHELL)
  await owner.waitForFunction(() => window.bento?.doc)
  await owner.waitForFunction(() => !!window.bento.doc.collect?.priv, null, { timeout: 5000 }).catch(() => {})
  await owner.evaluate((title) => window.bento.loadDoc({ ...window.bento.doc, title }), TITLE)
  const { docId, priv } = await owner.evaluate(() => ({ docId: window.bento.doc.docId, priv: window.bento.doc.collect.priv }))
  ok(typeof priv === 'string' && priv.length > 20, 'the owner file holds a private key (the needle for the saved bytes)')
  const plainCopy = join(tmp, 'plain-form.bento.html')
  writeFileSync(plainCopy, await owner.evaluate(() => window.bento.serializeCopy()))
  const one = await answer(plainCopy, NAME)
  const two = await answer(plainCopy, NAME2)
  ok(one.code.length > 40 && two.code.length > 40 && one.code !== two.code, 'two people answered the form copy')

  // ---- 1. the suggestion, once
  ok(await owner.locator(SUGGESTION).count() === 0, 'before any response there is no password suggestion')
  await owner.click('[data-tab="results"]')
  await owner.evaluate((c) => window.bento.importResponses([c]), one.code)
  const said = await owner.locator(SUGGESTION).first().textContent().catch(() => '')
  ok(await owner.locator(SUGGESTION).count() === 1 && /holds people's answers\. Set a password to protect it\./.test(said)
    && await owner.locator(`${SUGGESTION} button`, { hasText: 'Set password…' }).count() === 1,
  `the first response to arrive suggests a password, with a Set password… button ("${said}")`)
  await owner.locator(`${SUGGESTION} button`, { hasText: 'Not now' }).click()
  ok(await owner.locator(SUGGESTION).count() === 0 && await owner.evaluate(() => window.bento.sealed === false),
    '"Not now" dismisses it and sets nothing')
  const second = await owner.evaluate((c) => window.bento.importResponses([c]), two.code)
  ok(second.added === 1 && await owner.locator(SUGGESTION).count() === 0,
    `a second response is added and does not ask again (${JSON.stringify(second)})`)

  // ---- 2. unprotected: the browser keeps a recovery snapshot
  await owner.waitForTimeout(3200) // the snapshot is written 2.5 s after the last change
  ok((await recoveryOf(owner, docId))?.includes(NAME) === true,
    'before a password, the browser keeps a recovery snapshot holding the answers (the probe sees one)')
  ok((await menuLabels(owner)).includes('Set password…') && !(await menuLabels(owner)).includes('Remove password…'),
    'the menu offers Set password… and not the other two')

  // ---- 3. set a password through the menu and the dialog
  await menuItem(owner, 'Set password…')
  const pw = owner.locator('.bkd-card input[type=password]')
  await pw.nth(0).fill(PASS)
  await pw.nth(1).fill(PASS + ' typo')
  await owner.locator('.bkd-actions .fm-primary').click()
  ok(await owner.evaluate(() => window.bento.sealed === false && /do not match/.test(document.querySelector('.bkd-card [role=alert]').textContent))
    && await owner.$eval('.bkd-card', (n) => /cannot be recovered by anyone/.test(n.textContent))
    && await owner.$$eval('.bkd-card label input[type=password]', (ns) => ns.length) === 2,
  'the dialog asks twice in labelled fields, refuses two that differ, and says a lost password cannot be recovered by anyone')
  await pw.nth(1).fill(PASS)
  await owner.locator('.bkd-actions .fm-primary').click()
  await owner.waitForFunction(() => window.bento.sealed === true, null, { timeout: 5000 }).catch(() => {})
  const afterSet = await owner.evaluate(() => ({
    sealed: window.bento.sealed, status: document.querySelector('.fm-status').textContent,
    dirty: document.querySelector('.fm-right button[aria-label="Save"]').classList.contains('fm-dirty'), title: document.title,
    keys: Object.keys(window.bento).join(), json: JSON.stringify(window.bento.doc),
  }))
  ok(afterSet.sealed === true && afterSet.dirty && /applies from the next save/.test(afterSet.status) && !afterSet.title.includes(TITLE),
    `with a password set the form is unsaved, says it applies from the next save, and the tab drops the title ("${afterSet.status}")`)
  ok(!afterSet.keys.toLowerCase().includes('pass') && !afterSet.json.includes(PASS),
    `window.bento exposes no password (${afterSet.keys})`)
  const labels = await menuLabels(owner)
  ok(labels.includes('Change password…') && labels.includes('Remove password…') && !labels.includes('Set password…'),
    'the menu now offers Change password… and Remove password…')
  await owner.waitForTimeout(400)
  ok(await recoveryOf(owner, docId) === null, 'setting a password deletes the plaintext snapshot the browser was keeping')
  await owner.evaluate((title) => window.bento.loadDoc({ ...window.bento.doc, title }), TITLE + ' Two')
  await owner.waitForTimeout(3200)
  ok(await recoveryOf(owner, docId) === null && await owner.evaluate(() => window.bento.doc.title.endsWith('Two')),
    'an edit made while a password is set is not kept in the browser in the clear')

  // ---- 4. the saved owner file
  const sealed = await saveOf(owner)
  const env = parsed(sealed.html)
  ok(!!env && env.format === 'bento/enc' && env.v === 1 && env.data.length > 200 && Object.keys(env).sort().join() === 'data,format,it,iv,salt,v',
    `the saved block is a bento/enc envelope and nothing else (${env && Object.keys(env).sort().join()})`)
  const CLEAR = [NAME, NAME2, CHOICE, TITLE, priv, PASS, '"responses"', '"collect"']
  const leaks = (html) => CLEAR.filter((s) => html.includes(s))
  ok(leaks(sealed.html).length === 0 && !sealed.name.includes('Quince'),
    `no answer, no private key, no title and no password is anywhere in the saved bytes or the file name (${JSON.stringify(leaks(sealed.html).map((s) => s.slice(0, 12)))}, ${sealed.name})`)
  ok(!sealed.html.includes('data-bento-preview'),
    'the protected owner file carries no thumbnail preview at all (the kernel veto, repeated in form/src/preview.ts)')

  // ---- 5. the form copy is never encrypted; the duplicate is
  const copy = await downloadOf(owner, () => menuItem(owner, 'Save form for respondents…'))
  const copyDoc = parsed(copy.html)
  ok(!!copyDoc && copyDoc.format === 'bento/form' && copyDoc.copy === 'form' && !!copyDoc.collect?.pub && /^Quince_Lantern_Picnic_Two-form\.bento\.html$/.test(copy.name),
    `the form copy saved from a protected owner file is a plain bento/form document, not an envelope, under its own name (${copyDoc?.format}, ${copy.name})`)
  ok(!copy.html.includes(priv) && !copy.html.includes(PASS) && !copy.html.includes(NAME) && !('responses' in (copyDoc ?? {})) && !/"salt"|bento\/enc/.test(blockOf(copy.html)),
    'it holds no private key, no password, no answers and no mark of encryption')
  const collector = await downloadOf(owner, () => menuItem(owner, 'Save collector for one shared device…'))
  const colDoc = parsed(collector.html)
  ok(colDoc?.format === 'bento/form' && colDoc.copy === 'collector' && colDoc.collects === docId && JSON.stringify(colDoc.sealed) === '[]'
    && !collector.html.includes(priv) && !collector.html.includes(PASS) && !collector.html.includes(NAME),
  `the collector saved beside it is plain too, with no private key, password or answer (${colDoc?.format}, ${colDoc?.copy})`)
  // the "Send this form" sheet says so, and its Save writes the same plain copy
  const offered = (await menuLabels(owner)).includes('Send this form…')
  let pwNote = '', sent = { html: '', name: '' }
  if (offered) {
    await menuItem(owner, 'Send this form…')
    await owner.waitForSelector('[data-share]', { timeout: 5000 })
    pwNote = await owner.locator('[data-share-password]').textContent({ timeout: 2000 }).catch(() => '')
    await owner.waitForFunction(() => !document.querySelector('[data-share-save]')?.disabled, null, { timeout: 5000 }).catch(() => {})
    sent = await downloadOf(owner, () => owner.locator('[data-share-save]').click({ timeout: 5000 }))
    await owner.keyboard.press('Escape')
  }
  const sentDoc = parsed(sent.html)
  ok(offered && /form copy never does/.test(pwNote) && sentDoc?.format === 'bento/form' && sentDoc.copy === 'form' && sent.name === copy.name
    && !sent.html.includes(priv) && !sent.html.includes(PASS) && !sent.html.includes(NAME),
  `the Send sheet of a protected owner file says the copy is never encrypted, and its Save writes that plain copy (${JSON.stringify({ pwNote, format: sentDoc?.format, name: sent.name })})`)
  const dup = await downloadOf(owner, () => menuItem(owner, 'Duplicate as new form…'))
  ok(parsed(dup.html)?.format === 'bento/enc' && leaks(dup.html).length === 0,
    'the duplicate saved at the same moment IS an envelope: the password was held when the form copy was written plain')
  // a form from a template copies nothing from this file, so it is written plain
  // (docs/DECISIONS.md 2026-12-21), says so, and leaves this file's password held
  // (on a build without the gallery nothing downloads: the rows below go red at once)
  await owner.click('.fm-right .bkm-trigger')
  const hasRow = await owner.locator('.bkm-item', { hasText: 'New form from template…' }).count() > 0
  await owner.keyboard.press('Escape')
  const tpl = hasRow
    ? await downloadOf(owner, async () => {
      await menuItem(owner, 'New form from template…')
      await owner.locator('.fm-tpl[data-template="intake"]').click()
    })
    : { html: '', name: '' }
  const tplDoc = parsed(tpl.html)
  await owner.waitForFunction(() => /without this file's password/.test(document.querySelector('.fm-status')?.textContent ?? ''), null, { timeout: 3000 }).catch(() => {})
  const tplSaid = await owner.evaluate(() => document.querySelector('.fm-status')?.textContent ?? '')
  ok(tplDoc?.format === 'bento/form' && tplDoc.title === 'Health intake and consent' && tplDoc.docId !== docId && !!tplDoc.collect?.priv
    && tplDoc.collect.priv !== priv && [NAME, NAME2, TITLE, priv, PASS, '"responses"'].every((x) => !tpl.html.includes(x)) && !tpl.name.includes('Quince') && /without this file's password/.test(tplSaid),
  `a form from a template, made in a protected file, is a plain owner file with a key of its own and nothing of this file's, and the status line says it has no password (${tplDoc?.format}, ${tpl.name}, "${tplSaid}")`)
  const after = await saveOf(owner)
  ok(parsed(after.html)?.format === 'bento/enc' && leaks(after.html).length === 0, 'and this file still saves under its password afterwards')
  const copyFile = join(tmp, 'sent-form.bento.html')
  writeFileSync(copyFile, copy.html)
  const three = await answer(copyFile, 'Third Person')
  ok(three.shape.mode === 'fill' && three.shape.fill === 1 && three.shape.gate === 0 && three.shape.builder === 0 && three.shape.locked === undefined && three.code.length > 40,
    `that form copy opens straight into fill mode, no gate, and can be answered (${JSON.stringify(three.shape)})`)
  await owner.close()

  // ---- 6. reopen: the gate
  const sealedFile = join(tmp, 'owner-sealed.bento.html')
  writeFileSync(sealedFile, sealed.html)
  const g = await context.newPage()
  watch(g, 'gate')
  await g.goto(pathToFileURL(sealedFile).href)
  await g.waitForFunction(() => window.bento)
  await g.waitForSelector('[data-gate] input[type=password]')
  const gate = await g.evaluate(() => {
    const input = document.querySelector('[data-gate] input[type=password]')
    return {
      keys: Object.keys(window.bento).filter((k) => k !== 'loader').sort().join(), locked: window.bento.locked,
      builder: document.querySelectorAll('[data-builder], [data-fill], [data-results], [role="tab"]').length,
      text: document.body.innerText, title: document.title,
      label: document.querySelector(`label[for="${input.id}"]`)?.textContent ?? '',
      focused: document.activeElement === input,
      unlock: [...document.querySelectorAll('[data-gate] button')].map((b) => b.textContent).join(),
      live: document.querySelector('[data-gate] [aria-live]')?.textContent,
    }
  })
  ok(gate.locked === true && gate.keys === 'format,locked,version' && gate.builder === 0,
    `reopening shows the gate: window.bento is { ${gate.keys} }, and there is no builder, form or tab in the page`)
  ok(!gate.text.includes('Quince') && !gate.title.includes('Quince') && gate.title === 'bento/form',
    `nothing of the form is on screen or in the tab before unlocking ("${gate.title}")`)
  ok(gate.label === 'Password' && gate.focused && gate.unlock === 'Unlock' && gate.live === '',
    `the gate is one labelled password field with focus, an Unlock button and an empty live message (${JSON.stringify([gate.label, gate.focused, gate.unlock])})`)
  ok(await recoveryOf(g, docId) === null, 'and the browser holds no plaintext snapshot for this form')

  await g.fill('[data-gate] input', PASS + '!')
  await g.press('[data-gate] input', 'Enter')
  await g.waitForFunction(() => document.querySelector('[data-gate] [aria-live]')?.textContent, null, { timeout: 15000 }).catch(() => {})
  ok(await g.evaluate(() => window.bento.locked === true && !window.bento.doc && !!document.querySelector('[data-gate]')
    && !document.querySelector('[data-builder]') && /did not open/.test(document.querySelector('[data-gate] [aria-live]').textContent)),
  'a wrong password stays locked, with a message')
  await g.fill('[data-gate] input', PASS)
  await g.click('[data-gate] button[type=submit]')
  await g.waitForFunction(() => window.bento.doc, null, { timeout: 15000 }).catch(() => {})
  const opened = await g.evaluate(() => ({
    docId: window.bento.doc?.docId, n: Object.keys(window.bento.doc?.responses ?? {}).length, csv: window.bento.toCSV?.() ?? '',
    builder: document.querySelectorAll('[data-builder]').length, gate: document.querySelectorAll('[data-gate]').length,
    locked: window.bento.locked, sealed: window.bento.sealed, title: document.title,
    bar: document.querySelector('.fm-title')?.textContent, notices: document.querySelectorAll('.fm-notice').length,
  }))
  ok(opened.docId === docId && opened.builder === 1 && opened.gate === 0 && opened.locked === undefined,
    'the right password boots the same form into the builder')
  ok(opened.n === 2 && opened.csv.includes(NAME) && opened.csv.includes(NAME2) && opened.bar === TITLE + ' Two',
    `with both responses and the title still there (${opened.n} responses, "${opened.bar}")`)
  ok(opened.sealed === true && !opened.title.includes('Quince') && opened.notices === 0,
    'it still counts itself protected: neutral tab, and no recovery offer')
  // an edit, so the next save has something new to write
  await g.evaluate((title) => window.bento.loadDoc({ ...window.bento.doc, title }), TITLE + ' Three')
  const again = await saveOf(g)
  ok(parsed(again.html)?.format === 'bento/enc' && leaks(again.html).length === 0 && blockOf(again.html) !== blockOf(sealed.html),
    'saving after unlocking is still an envelope, sealed afresh (the held password)')

  // ---- 7. remove the password
  await menuItem(g, 'Remove password…')
  ok(await g.$eval('.bkd-card', (n) => /without a password/.test(n.textContent)), 'removing asks first, and says what the next save does')
  await g.locator('.bkd-actions .fm-primary').click()
  await g.waitForFunction(() => window.bento.sealed === false, null, { timeout: 5000 }).catch(() => {})
  ok((await menuLabels(g)).includes('Set password…') && await g.evaluate(() => document.title.includes('Quince')),
    'the menu offers Set password… again and the tab has its title back')
  const open = await saveOf(g)
  const openDoc = parsed(open.html)
  ok(openDoc?.format === 'bento/form' && openDoc.title === TITLE + ' Three' && Object.keys(openDoc.responses ?? {}).length === 2
    && open.html.includes(NAME) && openDoc.collect?.priv === priv,
  'the next save is a plain bento/form document again, answers and key included')
  const still = await g.evaluate((html) => {
    const p = new DOMParser().parseFromString(html, 'text/html').querySelector('div[data-bento-preview]')
    return p ? p.textContent : null
  }, open.html)
  ok(typeof still === 'string' && still.includes(TITLE + ' Three') && /\d+ questions?/.test(still) && !still.includes(NAME) && !still.includes(NAME2) && !still.includes(priv),
    `once plain again the owner file has a preview again: its title and question count, and no answer or key (${JSON.stringify(still)})`)

  // ---- 8. and through all of it
  ok(errors.length === 0, `no page or console error in any window (${JSON.stringify(errors)})`)
  ok(outside().length === 0 && sockets.length === 0,
    `no request left the file: ${requests.length} file/blob/data, ${outside().length} other, ${sockets.length} socket(s) ${JSON.stringify([...outside(), ...sockets])}`)
  await context.close()
} finally {
  await browser.close()
  rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
