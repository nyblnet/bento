// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The first slide of each template, as presented (built by scripts/build-example-decks.mjs).
import { createRequire } from 'node:module'
const { chromium } = createRequire('/')('playwright')
const D = new URL('../../working/site-pictures/', import.meta.url).pathname
const b = await chromium.launch()
await Promise.all(['signal-editorial-type', 'terra-premium-product', 'orbital-dark-immersive', 'picnic-playful'].map(async (f) => {
  const c = await b.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 }); await c.route(/^https?:/, (r) => r.abort())
  const p = await c.newPage(); await p.goto(`file://${D}gallery/${f}.bento.html#present`); await p.waitForTimeout(5200)
  await p.addStyleTag({ content: '.slide-number,.progress{display:none!important}' }); await p.mouse.move(1279, 2); await p.waitForTimeout(400); await p.screenshot({ path: `${D}cap/g-${f.split('-')[0]}.png` })
}))
await b.close()
