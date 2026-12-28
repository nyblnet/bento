#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// HOW LONG A SENTENCE THAT MATTERS CAN BE READ, measured on the screen.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-notice-browser.mjs
//
// After "Reset access" an older copy says in two lines that it is off and what
// to do. Every notice stood 3.6 s, and any other one took its place. The REAL
// relay code runs in this process, somebody else is in the session, and no
// request leaves the machine. Text and opacity are sampled every 25 ms, so a row
// says how long it was there to be read, not which function was called.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0, n = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const shell = fileURLToPath(new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'bento-notice-')), world = relayWorld()
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const OWN = 'This copy has the keys from before access was reset', INVITED = 'This copy was made before access was reset'

async function person() {
  const c = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 860 } })
  await c.route(/^https?:/, (r) => r.abort())
  await world.attach(c, `p${++n}`)
  await c.addInitScript(() => {
    delete window.showSaveFilePicker
    window.seen = {}
    let at = performance.now()
    setInterval(() => {
      const now = performance.now(), e = document.querySelector('.sp-notice'), t = e && +getComputedStyle(e).opacity > 0.9 ? e.textContent : ''
      if (t) window.seen[t] = (window.seen[t] ?? 0) + now - at
      at = now
    }, 25)
  })
  return c
}
async function open(c, file) {
  const p = await c.newPage()
  p.on('dialog', (d) => d.accept())
  await p.goto(pathToFileURL(file).href)
  await p.waitForFunction(() => window.bento?.doc)
  await wait(600)
  return p
}
async function press(p, ...steps) {
  await p.bringToFront()
  for (const names of steps) {
    const hit = await p.evaluate((names) => {
      const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent).find((x) => [x.textContent.trim(), x.getAttribute('aria-label') ?? '', x.title].some((l) => names.some((w) => l.startsWith(w))))
      b?.click()
      return !!b
    }, names)
    if (!hit) throw new Error(`no button: ${names.join(' / ')}`)
    await wait(300)
  }
}
async function save(p, how = () => p.keyboard.press('Control+s')) {
  await p.bringToFront()
  const got = p.waitForEvent('download', { timeout: 9000 })
  got.catch(() => {})
  await how()
  let d = await Promise.race([got, wait(1500).then(() => null)])
  if (!d) { await p.keyboard.press('Enter'); d = await got }
  const f = join(dir, `${++n}.bento.html`)
  await d.saveAs(f)
  return f
}
const SHARE = ['Share', 'Not sharing yet', 'Live', 'Connecting']
const readable = (p, says) => p.evaluate((says) => Math.round(Object.entries(window.seen).find(([t]) => t.startsWith(says))?.[1] ?? 0), says)

try {
  const c = await person()
  const fresh = await open(c, shell)
  const file = await save(fresh)
  await fresh.close()
  const a = await open(c, file)
  await press(a, SHARE, ['Go live'])
  await a.keyboard.press('Escape')
  await wait(500)
  const live = await save(a)
  const invite = await save(a, () => press(a, SHARE, ['Invite to edit']))
  await a.keyboard.press('Escape')
  const b = await open(c, live)
  await open(await person(), invite) // somebody else is there, and joins again and again
  await press(a, SHARE, ['Reset access'])
  await b.bringToFront()
  await open(await person(), invite)
  await wait(9500)
  const own = await readable(b, OWN)
  ok(own > 7500 && own < 8600, `a window that was open while access was reset: the sentence can be read for ${own} ms`)

  // an older file, opened now; then what comes by itself, and what answers the reader
  const o = await open(c, live)
  const other = await o.evaluate(async (says) => {
    const on = () => { const e = document.querySelector('.sp-notice'); return e?.classList.contains('sp-on') ? e.textContent : '' }
    const before = on()
    // an answer to something the reader did: the clipboard refuses
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    const pick = (sel, t) => [...document.querySelectorAll(sel)].find((x) => x.textContent.trim().startsWith(t))
    document.querySelector('.sp-save-caret, [aria-label^="Save as"]')?.click()
    await new Promise((r) => setTimeout(r, 200))
    pick('.bkm-item', 'Copy document JSON')?.click()
    await new Promise((r) => setTimeout(r, 100))
    return { before: before.startsWith(says), answer: on() }
  }, OWN)
  ok(other.before && /clipboard/.test(other.answer), `an answer to the reader gets through at once (${JSON.stringify(other)})`)
  await wait(13000)
  const again = await readable(o, OWN)
  ok(again > 7500, `and the sentence comes back after it: readable for ${again} ms in all`)

  const i = await open(c, invite)
  await wait(9000)
  const made = await readable(i, INVITED)
  ok(made > 7500 && made < 8600, `an older invite, opened in that browser: its own sentence, for ${made} ms`)
} catch (e) {
  ok(false, `the rig stopped: ${String(e?.message ?? e).split('\n')[0]}`)
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
