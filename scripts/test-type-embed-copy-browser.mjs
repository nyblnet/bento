#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A bento/type document embedded in another: what of its past and its comments is in the
// file, in a view-only copy, and in that copy while it follows the live document.
//   npm run build:single --prefix type && node scripts/test-type-embed-copy-browser.mjs
//
// The document is embedded through the menu and the file picker, the copy saved through the
// Share panel, and the bytes searched for words. No relay: every WebSocket is answered here,
// and the copy follows the original over the same-machine channel.
// Fault injection: embed `parsed` as it is (embed.ts insertEmbed) → the file and the live
// rows go red; readerCopy without withoutEmbeddedHistory (share.ts) → the row on a document
// embedded earlier goes red.
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const SHELL = readFileSync(new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url), 'utf8')
const dir = mkdtempSync(join(tmpdir(), 'type-embed-'))
let page = SHELL
const server = createServer((_, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(page) })
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/`
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await ctx.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker })
await ctx.route(/^https:/, (r) => r.abort())
await ctx.routeWebSocket(/^wss?:/, (ws) => { let q = 0; ws.onMessage((m) => { if (m !== 'ping' && JSON.parse(m).p) ws.send(`{"ctl":"ack","q":${++q}}`) }); setTimeout(() => ws.send('{"ctl":"ready","q":0}'), 50) })
const open = async () => { const p = await ctx.newPage(); p.setDefaultTimeout(8000); await p.goto(url); await p.waitForFunction(() => window.bento?.doc?.collab, null, { timeout: 20000 }); return p }
const written = async (p, act) => { const [d] = await Promise.all([p.waitForEvent('download'), act()]); return readFileSync(await d.path(), 'utf8') }
const save = (p) => written(p, () => p.keyboard.press('ControlOrMeta+s'))
/** Of these words, the ones in it. */
const holds = (s, ...words) => words.filter((w) => s.includes(w)).join(', ') || 'none'

try {
  // the document to embed: a comment, and a named version with a word deleted since
  const inner = await open()
  await inner.evaluate(() => {
    window.bento.store.commit((d) => {
      d.body = [{ id: 'x', kind: 'para', text: 'STANDSNOW' }]
      d.revisions = [{ id: 'r', at: '2026-01-01T00:00:00.000Z', label: 'First', body: [{ id: 'x', kind: 'para', text: 'DRAFTWORD' }] }]
      d.comments = { k: { id: 'k', block: 'x', from: 0, to: 6, quote: 'STANDS', messages: [{ id: 'm', author: 'Ann', at: '2026-01-01T00:00:00.000Z', text: 'COMMENTWORD' }] } }
    })
  })
  const source = await save(inner), file = join(dir, 'inner.bento.html')
  writeFileSync(file, source)
  await inner.close()
  ok(holds(source, 'STANDSNOW', 'DRAFTWORD', 'COMMENTWORD') === 'STANDSNOW, DRAFTWORD, COMMENTWORD', 'the file to embed holds a draft and a comment')

  const p = await open()
  const embed = async () => {
    await p.locator('#paper [data-kind=para]').first().click()
    await p.getByRole('button', { name: 'Insert', exact: true }).click()
    const [pick] = await Promise.all([p.waitForEvent('filechooser'), p.getByText('Bento artifact').first().click()])
    await pick.setFiles(file)
    await p.waitForFunction(() => window.bento.doc.body.some((b) => b.kind === 'embed'))
  }
  await embed()
  const said = await p.evaluate(() => document.body.innerText)
  ok(/without its comments and saved versions/.test(said), 'embedding it says what was left out')
  ok(holds(await save(p), 'STANDSNOW', 'DRAFTWORD', 'COMMENTWORD') === 'STANDSNOW', 'the document it is in holds how it stands now, and neither')

  // one embedded before this rule: as a file from then holds it
  await p.evaluate(() => window.bento.store.commit((d) => {
    d.body.push({ id: 'old', kind: 'embed', text: '', embed: { app: 'bento/type', view: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"></svg>',
      doc: { format: 'bento/type', body: [{ id: 'y', kind: 'para', text: 'OLDKEPT' }], revisions: [{ id: 'r', at: 't', label: 'l', body: [{ id: 'y', kind: 'para', text: 'OLDDRAFT' }] }] } } })
  }))
  await p.evaluate(() => { window.bento.sync.share() })
  await p.waitForFunction(() => window.bento.sync.online() === 'open')
  page = await written(p, async () => { await p.click('.tc-share-btn'); await p.getByRole('button', { name: 'View-only copy…' }).click() })
  ok(holds(page, 'STANDSNOW', 'OLDKEPT') === 'STANDSNOW, OLDKEPT' && holds(page, 'DRAFTWORD', 'COMMENTWORD', 'OLDDRAFT') === 'none', `a view-only copy: both documents, neither draft nor comment, also of the one embedded before (${holds(page, 'DRAFTWORD', 'COMMENTWORD', 'OLDDRAFT')})`)

  // the copy, open while the original is edited: a block is sent whole
  const v = await open()
  await v.waitForFunction(() => window.bento.sync.peers().length > 0)
  await p.evaluate(() => { window.bento.store.commit((d) => { const b = d.body.find((x) => x.kind === 'embed' && x.id !== 'old'); b.embed = { ...b.embed, w: 321 } }); window.bento.sync.flush() })
  await v.waitForFunction(() => window.bento.doc.body.some((b) => b.embed?.w === 321))
  const live = await v.evaluate(() => window.bento.serialize())
  ok(holds(live, 'STANDSNOW', 'DRAFTWORD', 'COMMENTWORD') === 'STANDSNOW', `the copy, following the live document, is sent the embedded one again: neither is in it (${holds(live, 'DRAFTWORD', 'COMMENTWORD')})`)
} catch (e) { ok(false, `could not continue: ${String(e).split('\n')[0]}`) }
await browser.close()
server.close()
rmSync(dir, { recursive: true, force: true })
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
