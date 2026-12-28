// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Each app in a small window, so that its interface can be read on the page at nearly its own size.
import { createRequire } from 'node:module'
const { chromium } = createRequire('/')('playwright')
const D = new URL('../../working/site-pictures/', import.meta.url).pathname
const b = await chromium.launch()
const J = [
  ['slides', 'deck', async (p) => { await p.evaluate(() => window.bento.goto?.(2)); const t = p.locator('.ed-thumb, .ed-slide-thumb, [data-slide-id]').nth(2); await t.click({ timeout: 4000 }).catch(() => {}); await p.waitForTimeout(500); await p.mouse.click(235, 324); await p.waitForTimeout(500); await p.mouse.click(693, 324); await p.waitForTimeout(900) }],
  ['spaces', 'space', async (p) => { await p.locator('text=Launch board').first().click({ timeout: 4000 }).catch(() => {}); await p.waitForTimeout(500); await p.mouse.click(241, 324); await p.waitForTimeout(900) }],
  ['dash', 'book', async (p) => { await p.mouse.click(708, 317); await p.waitForTimeout(500); await p.mouse.click(420, 295); await p.waitForTimeout(500) }],
]
await Promise.all(J.flatMap(([n, f, act]) => [[960, 600, 2]].map(async ([w, h, dpr]) => {
  const c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, colorScheme: 'light', locale: 'en-US' }); await c.route(/^https?:/, (r) => r.abort()); await c.addInitScript(() => localStorage.setItem('bento-theme', 'light'))
  const p = await c.newPage(); await p.goto(`file://${D}out/${f}.html`); await p.waitForTimeout(1800); await act(p); await p.mouse.move(2, h - 2); await p.waitForTimeout(400); await p.screenshot({ path: `${D}cap/d-${n}.png` })
})))
await b.close()
