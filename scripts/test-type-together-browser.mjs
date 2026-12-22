#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type: features built apart, used together, in the packaged editor.
//   npm run build:single --prefix type && node scripts/test-type-together-browser.mjs
//
// Every row here is a defect no feature's own rig could see, because it needed
// two of them in one build.

import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const shell = readFileSync(fileURLToPath(new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url)))
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const server = createServer((_, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(shell) }).listen(0)
await new Promise((r) => server.on('listening', r))
const base = `http://127.0.0.1:${server.address().port}/`
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const errors = []
/** A fresh browser profile per section: view preferences are remembered. */
const open = async (doc) => {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
  await c.addInitScript(() => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', 'Ann') })
  const p = await c.newPage()
  p.on('pageerror', (e) => errors.push(String(e)))
  await p.goto(base)
  await p.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
  // every row below opens the File menu; without it, say so rather than time out
  if (!(await p.locator('#fileMenu').count())) { ok(false, 'the bar has a File menu'); process.exit(1) }
  if (doc) await p.evaluate((x) => window.bento.loadDoc(JSON.stringify({ ...JSON.parse(window.bento.serialize()), ...x })), doc)
  await p.waitForTimeout(400)
  return p
}
const section = async (name, f) => {
  console.log(`\n=== ${name} ===`)
  try { await f() } catch (e) { ok(false, `${name}: could not continue: ${String(e).split('\n')[0]}`) }
}
const para = (id, text, more = {}) => ({ id, kind: 'para', text, ...more })
const body = (p) => p.evaluate(() => window.bento.doc.body)
const fileRow = async (p, label) => { await p.click('#mark'); await p.locator('#fileMenu button', { hasText: label }).first().click() }

await section('typing with Track changes on', async () => {
  const orig = 'the degree of skill expected'
  const p = await open({ body: [para('a', orig)], track: true })
  const at = async (n) => { await p.evaluate((x) => { document.querySelector('#paper').focus(); window.bento.editor.setCaret({ id: 'a', at: x }) }, n) }
  await at(orig.indexOf('skill'))
  await p.keyboard.type('new words here ')
  await p.keyboard.press('Backspace'); await p.keyboard.type(' ')
  const b = (await body(p))[0]
  const drop = (kind) => { let s = b.text; for (const m of [...(b.marks ?? [])].filter((x) => x.t === kind).sort((x, y) => y.from - x.from)) s = s.slice(0, m.from) + s.slice(m.to); return s.replace(/\u00a0/g, ' ') }
  ok(drop('ins') === orig, `rejecting it leaves the original (${JSON.stringify(drop('ins'))})`)
  ok(drop('del') === 'the degree of new words here skill expected', `accepting it keeps every word typed (${JSON.stringify(drop('del'))})`)
  ok(!(b.marks ?? []).some((m) => m.t === 'del'), 'nothing is struck, because nothing was deleted')
  await p.context().close()
})

await section('Start from scratch', async () => {
  const doc = { body: [para('a', 'Some words.', { notes: [{ id: 'n1', at: 4 }] })], footnotes: { n1: 'a private note' } }
  let p = await open({ ...doc, track: true })
  await fileRow(p, 'Start from scratch')
  ok((await body(p))[0].text === 'Some words.', 'a tracked document is not emptied with nothing recorded')
  await p.context().close()
  p = await open(doc)
  await fileRow(p, 'Start from scratch')
  const s = await p.evaluate(() => window.bento.serialize())
  ok(!s.includes('Some words') && !s.includes('private note'), 'an ordinary one is emptied, footnotes included')
  await p.keyboard.press('ControlOrMeta+z')
  ok((await p.evaluate(() => window.bento.serialize())).includes('a private note'), 'and one ⌘Z brings both back')
  await p.context().close()
})

await section('the command palette after the bar moved', async () => {
  const p = await open()
  for (const [q, want] of [['snapshot', 'Snapshot'], ['review changes', 'Review changes'], ['sign', 'Sign'], ['about', 'About'], ['scratch', 'Start from scratch'], ['password', 'Save with password'], ['settings', 'Settings']]) {
    await p.keyboard.press('ControlOrMeta+Shift+p')
    await p.keyboard.type(q)
    const first = await p.evaluate(() => [...document.querySelectorAll('[role=option]')].map((o) => o.textContent))
    ok(first.some((x) => x.includes(want)), `“${q}” finds ${want} (${first.length} rows)`)
    await p.keyboard.press('Escape')
  }
  await p.context().close()
})

await section('a footnote marker in Reading view', async () => {
  const p = await open({ body: [para('a', 'Some words here.', { notes: [{ id: 'n1', at: 10 }] })], footnotes: { n1: 'the note' } })
  await fileRow(p, 'Reading view')
  await p.waitForTimeout(300)
  await p.locator('#paper sup.t-note').first().click()
  await p.waitForTimeout(200)
  const boxes = await p.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => getComputedStyle(e).position === 'fixed' && e.getClientRects().length && /the note/.test(e.textContent + [...e.querySelectorAll('textarea,input')].map((i) => i.value))).length)
  ok(boxes === 1, `opens one box, not two on top of each other (${boxes})`)
  await p.context().close()
})

await section('menus and dialogs', async () => {
  const p = await open()
  await p.click('#insertMenuBtn')
  await p.click('#mark')
  const shown = await p.evaluate(() => [...document.querySelectorAll('.t-menu')].filter((m) => m.getClientRects().length).map((m) => m.id || 'insert'))
  ok(shown.join() === 'fileMenu', `opening File closes Insert (${shown})`)
  await p.keyboard.press('Escape')
  await p.keyboard.press('ControlOrMeta+,'); await p.keyboard.press('ControlOrMeta+,')
  ok(await p.locator('.t-settings').count() === 1, 'asking for Settings twice opens it once')
  await p.context().close()
})

await section('switching language after a save that did not reach this file', async () => {
  const p = await open()
  await p.evaluate(() => window.bento.editor.setCaret({ id: window.bento.doc.body[2].id, at: 0 }))
  await p.locator('#paper').focus()
  await p.keyboard.type('KEEPME ')
  const dl = p.waitForEvent('download', { timeout: 15000 })
  await p.keyboard.press('ControlOrMeta+s'); await dl; await p.waitForTimeout(300)
  await p.keyboard.press('ControlOrMeta+,')
  await p.locator('#settingsLang').selectOption('de')
  await p.waitForTimeout(1500)
  const s = await p.evaluate(() => window.bento?.serialize?.() ?? '')
  ok(s.includes('KEEPME'), 'a downloaded copy is not this page: it does not reload and drop the words')
  await p.context().close()
  const q = await open()
  await q.keyboard.press('ControlOrMeta+,')
  await Promise.all([q.waitForNavigation({ timeout: 8000 }).catch(() => {}), q.locator('#settingsLang').selectOption('de')])
  await q.waitForFunction(() => window.bento?.doc)
  ok(await q.locator('#save').innerText() !== 'Saved', 'an untouched document still switches at once')
  await q.context().close()
})

await section('the selection, through the menus and the style picker', async () => {
  const three = { body: ['one two', 'three four', 'five six'].map((x, i) => para('abc'[i], x)) }
  const selected = (p) => p.evaluate(() => ({ text: String(getSelection()), inText: document.activeElement?.id === 'paper' }))
  let p = await open(three)
  await p.locator('[data-id=a]').dblclick({ position: { x: 8, y: 8 } })
  const before = (await selected(p)).text
  await p.click('#mark'); await p.click('#mark')
  let now = await selected(p)
  ok(before.trim() === 'one' && now.text === before && now.inText, `the File menu, opened and closed, leaves it (${JSON.stringify(now)})`)
  await p.focus('#mark'); await p.keyboard.press('ArrowDown'); await p.waitForTimeout(150)
  for (let i = 0; i < 40 && !(await p.evaluate(() => /smart quotes/.test(document.activeElement.textContent))); i++) await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Enter'); await p.waitForTimeout(200)
  now = await selected(p)
  ok(now.text === before && now.inText, `a row chosen from the keyboard goes back to it (${JSON.stringify(now)})`)

  const kinds = async () => (await body(p)).map((b) => b.kind).join()
  await p.evaluate(() => { const at = (id, n) => { const w = document.createTreeWalker(document.querySelector(`[data-id=${id}]`), NodeFilter.SHOW_TEXT); return [w.nextNode(), n] }
    document.querySelector('#paper').focus(); getSelection().setBaseAndExtent(...at('a', 1), ...at('b', 2)) })
  await p.waitForTimeout(100)
  await p.locator('#styleSel').selectOption('h2')
  ok(await kinds() === 'h2,h2,para', `a style reaches every selected paragraph (${await kinds()})`)
  ok(/two/.test((await selected(p)).text) && /th/.test((await selected(p)).text), 'and they stay selected')
  await p.keyboard.press('ControlOrMeta+z')
  ok(await kinds() === 'para,para,para', 'one ⌘Z takes it back')
  await p.context().close()

  p = await open(three)
  await p.locator('[data-id=c]').click()
  await p.focus('#styleSel')
  const seen = []
  for (let i = 0; i < 3; i++) { await p.keyboard.press('ArrowDown'); await p.waitForTimeout(80); seen.push((await body(p))[2].kind) }
  ok(new Set(seen).size === 3 && await p.evaluate(() => document.activeElement.id === 'styleSel'), `arrow keys walk the styles, one after another (${seen})`)
  await p.keyboard.press('Enter'); await p.keyboard.type('X')
  ok((await body(p))[2].text.includes('X'), 'and Enter goes back to typing where you were')
  await p.context().close()
})

await section('keys that belong to something else', async () => {
  const p = await open()
  await p.evaluate(() => { window.__prints = 0; new MutationObserver((r) => { for (const m of r) for (const n of m.addedNodes) if (n.tagName === 'IFRAME') window.__prints++ }).observe(document.body, { childList: true }) })
  await p.locator('#paper').focus()
  await p.keyboard.press('Control+Alt+p'); await p.waitForTimeout(300)
  ok(await p.evaluate(() => window.__prints) === 0, '"previous change" does not print')
  await p.keyboard.press('Control+p'); await p.waitForTimeout(300)
  ok(await p.evaluate(() => window.__prints) === 1, 'and ⌘P still does')
  await p.evaluate(() => { window.focus(); document.querySelector('#paper').focus() })   // back from the print frame
  await p.keyboard.press('ControlOrMeta+,')
  await p.keyboard.press('ControlOrMeta+Shift+p')
  await p.waitForTimeout(150)
  ok(await p.locator('.t-pal-overlay').count() === 1 && await p.locator('.t-settings').count() === 1, 'the palette opens over Settings')
  await p.keyboard.press('Escape')
  const open1 = await p.evaluate(() => [document.querySelectorAll('.t-pal-overlay').length, document.querySelectorAll('.t-settings').length].join())
  ok(open1 === '0,1', `Esc closes the palette on top, not the Settings under it (${open1})`)
  await p.context().close()
})

await section('a password, and the names given to earlier versions', async () => {
  const p = await open()
  const key = await p.evaluate(() => { const k = `bento-type-vnames-${window.bento.doc.docId}`; localStorage.setItem(k, '{"1700000000000":"Offer at 3M"}'); return k })
  await p.click('#saveMore')
  await p.locator('#saveMenu [role=menuitem]', { hasText: 'Save with password' }).click()
  for (const i of await p.locator('.t-pwdlg input[type=password]').all()) await i.fill('correct horse battery 9')
  const saved = p.waitForEvent('download', { timeout: 15000 })
  await p.locator('.t-pwdlg button[type=submit]').click()
  await saved
  ok(await p.evaluate((k) => localStorage.getItem(k), key) === null, 'the names do not stay behind in plain text')
  await p.context().close()
})

ok(errors.length === 0, `no page error (${errors.slice(0, 3).join(' | ')})`)
await browser.close(); server.close()
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
