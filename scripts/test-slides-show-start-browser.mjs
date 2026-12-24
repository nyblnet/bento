#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Going live from the speaker view while the relay does not answer, in built slides.
//
//   npm run build:single --prefix slides && node scripts/test-slides-show-start-browser.mjs
//
// The relay is played in the page: it takes the connection and says nothing until
// told to, so no socket leaves the machine. The presenter
//   - sees that it is connecting, and can cancel with the same button;
//   - reads that the broadcast did not start when there is no connection, and can
//     try again;
//   - who cancelled, or left the show, is not live when the relay answers after all,
//     and the deck's sharing, here and in its other tabs, is as it was before.
// The session's half is scripts/test-show-start.ts.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const SHELL = new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url).href
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })

const dir = mkdtempSync(join(tmpdir(), 'bento-show-start-'))
{
  // a deck nobody has shared, as a file: two tabs of it are the same document
  const p = await browser.newPage()
  await p.route(/^https?:/, (r) => r.abort())
  await p.goto(SHELL); await p.waitForFunction(() => window.bento?.doc?.collab)
  writeFileSync(join(dir, 'deck.bento.html'), await p.evaluate(() => window.bento.serialize()))
  await p.close()
}
const FILE = pathToFileURL(join(dir, 'deck.bento.html')).href

async function deck() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const relay = { sockets: [], frames: [], answers: false }
  const ready = (ws) => { try { ws.send(JSON.stringify({ ctl: 'ready', q: 1, bc: 1, v: 2 })) } catch { /* closed */ } }
  relay.answer = () => { relay.answers = true; relay.sockets.forEach(ready) }
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.routeWebSocket(/^wss?:/, (ws) => {
    relay.sockets.push(ws)
    ws.onMessage((m) => { if (m === 'ping') { ws.send('pong'); return } const f = JSON.parse(m); if (['live', 'end', 'audsnap', 'nav'].includes(f.ctl) || f.s === 'aud') relay.frames.push(f.ctl ?? 'edit') })
    if (relay.answers) ready(ws)
  })
  const p = await ctx.newPage()
  await p.clock.install()
  await p.goto(FILE)
  await p.waitForFunction(() => window.bento?.doc?.collab)
  await p.waitForTimeout(300)
  const popup = p.waitForEvent('popup', { timeout: 8000 })
  await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Slideshow/.test(b.textContent + b.title))?.click())
  await p.waitForSelector('.bento-present-overlay'); await p.waitForTimeout(900)
  await p.keyboard.press('s')
  const speaker = await popup
  await speaker.waitForSelector('[data-nav="live"]'); await speaker.waitForTimeout(300)
  const view = () => speaker.evaluate(() => { const b = document.querySelector('[data-nav="live"]'); return { busy: b.getAttribute('aria-busy') === 'true', live: b.getAttribute('aria-pressed') === 'true', says: document.querySelector('.sv-bcast-said')?.textContent ?? '' } })
  const live = async () => { await speaker.evaluate(() => document.querySelector('[data-nav="live"]').click()); await p.waitForTimeout(400) }
  const sharing = (of = p) => of.evaluate(() => { const c = window.bento.doc.collab; return `on ${c.on}, shared ${c.shared}` })
  return { ctx, p, speaker, relay, view, live, sharing }
}

try {
  {
    const d = await deck(), before = await d.sharing(), other = await d.ctx.newPage()
    await other.goto(FILE); await other.waitForFunction(() => window.bento?.doc?.collab)
    await d.live()
    const v = await d.view()
    if (process.env.SHOT) await d.speaker.screenshot({ path: process.env.SHOT })
    ok(v.busy && !v.live && v.says.startsWith('Connecting') && d.relay.sockets.length === 1, `no answer yet: it says it is connecting, and how to cancel (“${v.says}”)`)
    await d.live()
    const w = await d.view(), after = await d.sharing(), there = await d.sharing(other)
    ok(!w.busy && !w.live && w.says === '' && after === before && there === before, `cancelled with the same button: sharing is as it was, here and in another tab (${after}; ${there})`)
    d.relay.answer(); await d.p.waitForTimeout(700)
    ok(!d.relay.frames.length && !(await d.view()).live, `the relay answers after all: nothing is broadcast (${d.relay.frames.join(' ') || 'nothing'})`)
    await d.live(); await d.p.waitForTimeout(400)
    const x = await d.view()
    ok(x.live && !x.busy && (await d.sharing(other)).startsWith('on true') && d.relay.frames.join(' ') === 'live audsnap nav', `and pressing it again goes live (${d.relay.frames.join(' ')})`)
    await d.live(); await d.p.waitForTimeout(200)
    ok(d.relay.frames.at(-1) === 'end' && !(await d.view()).live, 'and once more ends it')
    await d.ctx.close()
  }
  {
    const d = await deck(), before = await d.sharing()
    await d.live(); await d.p.clock.fastForward(50_000); await d.p.waitForTimeout(500)
    const v = await d.view(), after = await d.sharing()
    ok(!v.busy && !v.live && v.says.includes('did not start') && after === before, `no connection: it says so, and sharing is as it was (“${v.says}”, ${after})`)
    d.relay.answer(); await d.p.waitForTimeout(500)
    const late = d.relay.frames.length
    await d.live(); await d.p.waitForTimeout(400)
    const w = await d.view()
    ok(late === 0 && w.live && w.says === '', 'and trying again works')
    await d.ctx.close()
  }
  {
    const d = await deck(), before = await d.sharing()
    await d.live()
    await d.p.bringToFront(); await d.p.keyboard.press('Escape'); await d.p.waitForTimeout(500)
    const gone = await d.p.evaluate(() => !document.querySelector('.bento-present-overlay'))
    d.relay.answer(); await d.p.waitForTimeout(700)
    const after = await d.sharing()
    ok(gone && !d.relay.frames.length && after === before, `the show was left while it was connecting: nothing is broadcast (${d.relay.frames.join(' ') || 'nothing'}; ${after})`)
    await d.ctx.close()
  }
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
