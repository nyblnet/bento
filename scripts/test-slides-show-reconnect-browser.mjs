#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A live show in built slides: a presenter, and the audience copy that deck saved.
//
//   npm run build:single --prefix slides && node --no-warnings scripts/test-slides-show-reconnect-browser.mjs
//
// Both pages reach the REAL relay code in this process (lib/live-room.ts) and nothing
// else; the presenter's connection is cut and restored here. What the audience SEES is
// read from its page:
//   - edits made during the show, after earlier ones and to an older copy, are shown;
//   - a cut connection: the speaker view says that the audience is not receiving, and
//     afterwards the audience is on the presenter's slide, with the deck as it is now;
//   - a show ended while the connection was away does not come back;
//   - a deck that advances by itself: the audience keeps to the presenter's slide, and
//     once the show has ended its copy goes on by itself.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Relay, RoomSocket } from './lib/live-room.ts'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const SHELL = new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url).href
const dir = mkdtempSync(join(tmpdir(), 'bento-show-reconnect-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })

/** A page whose sockets go to the relay in this process, while `net.up`. */
async function page() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true })
  const net = { up: true, open: new Set() }
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.routeWebSocket(/^wss?:/, (ws) => {
    if (!net.up) { ws.close(); return }
    const name = new URL(ws.url()).pathname.replace(/^\/d\//, '')
    if (!Relay.rooms.has(name)) new Relay(name)
    const s = new RoomSocket(ws.url()), early = []
    net.open.add(ws)
    s.onopen = () => { for (const m of early.splice(0)) s.send(m) }
    s.onmessage = (e) => { try { ws.send(e.data) } catch { /* closed */ } }
    s.onclose = (e) => { net.open.delete(ws); try { ws.close({ code: e.code >= 4000 ? e.code : 1000, reason: e.reason ?? '' }) } catch { /* closed */ } }
    ws.onMessage((m) => { if (m === 'ping') ws.send('pong'); else if (s.readyState === 1) s.send(m); else if (!s.readyState) early.push(m) })
    ws.onClose(() => { net.open.delete(ws); s.cut() })
    ws.cutBoth = () => { s.cut(); ws.close() }
  })
  const p = await ctx.newPage()
  await p.addInitScript(() => { delete window.showSaveFilePicker })
  p.on('dialog', (d) => d.accept())
  return { ctx, p, cut: () => { net.up = false; for (const ws of [...net.open]) ws.cutBoth() }, restore: () => { net.up = true } }
}
const click = (p, starts) => p.evaluate((starts) => {
  const b = [...document.querySelectorAll('button,[role=menuitem],[role=button]')].filter((b) => b.offsetParent !== null)
    .find((b) => [(b.textContent || '').trim(), b.title || '', b.getAttribute('aria-label') || ''].some((l) => l.startsWith(starts)))
  b?.click(); return !!b
}, starts)
const wait = (p, f, arg, ms = 9000) => p.waitForFunction(f, arg, { timeout: ms }).then(() => true, () => false)

/** What the audience sees: the slide shown, and the text on it. */
const shown = (p, text) => wait(p, (t) => {
  const s = document.querySelector('.bento-present-overlay section.present')
  return !!s && s.textContent.includes(t) && s.getBoundingClientRect().width > 0
}, text)

async function show(present) {
  const x = await page(), p = x.p
  await p.goto(SHELL); await p.waitForFunction(() => window.bento?.doc?.collab); await p.waitForTimeout(300)
  // two plain slides, then the audience's copy of them
  await p.evaluate((present) => {
    const text = (html) => ({ id: 'e1', type: 'text', x: 100, y: 100, w: 900, h: 200, html })
    window.bento.loadDoc(JSON.stringify({ ...window.bento.doc, collab: undefined, present, slides: ['alpha', 'beta', ...(present ? ['gamma'] : [])].map((t, i) => ({ id: 's' + (i + 1), background: '#fff', transition: 'none', notes: 'SECRET', elements: [text(t)] })) }))
  }, present)
  const got = p.waitForEvent('download', { timeout: 15000 })
  await click(p, 'Not sharing yet'); await p.waitForTimeout(300); await click(p, 'Audience copy…')
  const file = join(dir, `${Math.random().toString(36).slice(2)}.bento.html`)
  await (await got).saveAs(file)
  const put = (i, t) => p.evaluate(([i, t]) => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.slides[i].elements[0].html = t; window.bento.loadDoc(JSON.stringify(d)) }, [i, t])
  await put(0, 'alpha changed after the copy')
  const popup = p.waitForEvent('popup', { timeout: 8000 })
  await p.keyboard.press('Escape'); await click(p, 'Slideshow'); await p.waitForSelector('.bento-present-overlay'); await p.waitForTimeout(900)
  await p.keyboard.press('s')
  const speaker = await popup
  await speaker.waitForSelector('[data-nav="live"]'); await speaker.waitForTimeout(300)
  const press = (k) => speaker.evaluate((k) => document.querySelector(`[data-nav="${k}"]`).click(), k)
  const says = (t) => wait(speaker, (t) => (document.querySelector('.sv-bcast-said')?.textContent ?? '').includes(t), t, 6000)
  const isLive = () => speaker.evaluate(() => document.querySelector('[data-nav="live"]').getAttribute('aria-pressed') === 'true')
  await press('live'); await wait(speaker, () => document.querySelector('[data-nav="live"]').getAttribute('aria-pressed') === 'true')
  const a = await page()
  await a.p.goto(pathToFileURL(file).href); await a.p.waitForSelector('.bento-present-overlay')
  return { x, p, a, put, press, says, isLive, speaker, close: async () => { await a.ctx.close(); await x.ctx.close() } }
}

try {
  {
    const s = await show()
    ok(await shown(s.a.p, 'alpha changed after the copy'), 'a copy saved before a change shows the deck as it is now')
    await s.put(0, 'alpha changed during the show')
    ok(await shown(s.a.p, 'alpha changed during the show'), 'an edit made during the show is shown')
    await s.put(1, 'beta changed too'); await s.press('next')
    ok(await shown(s.a.p, 'beta changed too'), 'and so is one to a slide that was not on screen, when the presenter gets there')
    await s.press('prev'); await shown(s.a.p, 'alpha')
    s.x.cut()
    ok(await s.says('the audience is not receiving') && await s.isLive(), 'the connection is cut: the speaker view says that the audience is not receiving')
    if (process.env.SHOT) await s.speaker.screenshot({ path: process.env.SHOT })
    await s.press('next'); await s.put(1, 'beta changed while away')
    s.x.restore()
    ok(await shown(s.a.p, 'beta changed while away'), 'and back: the audience is on the presenter\'s slide, with the deck as it is now')
    const quiet = await wait(s.speaker, () => !(document.querySelector('.sv-bcast-said')?.textContent), null, 6000)
    ok(quiet && await s.isLive(), 'the speaker view no longer says so')
    await s.press('prev')
    ok(await shown(s.a.p, 'alpha changed during the show'), 'and the audience follows again')
    // a slide put before the one on screen, and a build step still to come
    await s.p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.slides.unshift({ ...d.slides[1], id: 's0', elements: [{ ...d.slides[1].elements[0], html: 'zero' }] }); d.slides[1].elements.push({ ...d.slides[1].elements[0], id: 'e2', y: 500, html: 'ANSWER', fx: { step: 1 } }); window.bento.loadDoc(JSON.stringify(d)) })
    await wait(s.a.p, () => window.bento.doc.slides.length === 3 && document.querySelectorAll('.bento-present-overlay .slides > section').length === 3); await s.p.waitForTimeout(400)
    await s.p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.slides[1].elements[0].html = 'alpha again'; window.bento.loadDoc(JSON.stringify(d)) })
    const on = await shown(s.a.p, 'alpha again')
    const answer = await s.a.p.evaluate(() => { const e = [...document.querySelectorAll('.bento-present-overlay section.present [data-el-id="e2"]')][0]; return e && getComputedStyle(e).visibility + ' ' + getComputedStyle(e).opacity + ' ' + e.className })
    ok(on && /hidden|^visible 0 /.test(answer ?? ''), `a slide put before it does not move the audience, and an edit does not show a build step early (${answer})`)
    const leaked = await s.a.p.evaluate(() => JSON.stringify(window.bento.doc).includes('SECRET'))
    ok(!leaked, 'the audience was never sent the notes')
    await s.close()
  }
  {
    const s = await show(); await shown(s.a.p, 'alpha')
    s.x.cut(); await s.says('not receiving')
    await s.press('live') // ends it
    s.x.restore(); await s.p.waitForTimeout(3000)
    const card = await wait(s.a.p, () => /The show has ended/.test(document.querySelector('.bento-show-card')?.textContent ?? ''), null, 4000)
    ok(!(await s.isLive()) && card, 'ended while the connection was away: it does not come back, and the audience is told')
    await s.close()
  }
  {
    const s = await show({ autoAdvance: 1.5 })
    await s.press('auto') // the presenter holds
    await s.press('first')
    ok(await shown(s.a.p, 'alpha'), 'a deck that advances by itself, held by the presenter')
    await s.a.p.waitForTimeout(2500)
    ok(await shown(s.a.p, 'alpha'), 'the audience stays with the presenter')
    await s.press('next')
    ok(await shown(s.a.p, 'beta'), 'and follows')
    await s.press('live') // ends it
    const card = await wait(s.a.p, () => /The show has ended/.test(document.querySelector('.bento-show-card')?.textContent ?? ''), null, 4000)
    ok(card && await wait(s.a.p, () => /gamma/.test(document.querySelector('.bento-present-overlay section.present')?.textContent ?? ''), null, 5000), 'the show has ended: the copy goes on by itself')
    await s.close()
  }
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
