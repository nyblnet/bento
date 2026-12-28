// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Paints the night train (dawn.html, drawn by code, nothing borrowed) into working/site-directions/art/.
import { createRequire } from 'node:module'
import fs from 'node:fs'
const { chromium } = createRequire('/')('playwright')
const here = new URL('.', import.meta.url).pathname, out = new URL('../../../working/site-directions/art/', import.meta.url).pathname
fs.mkdirSync(out, { recursive: true })
const b = await chromium.launch()
await Promise.all([12, 58].map(async (s) => { const p = await b.newPage(); await p.goto(`file://${here}dawn.html?s=${s}`); const u = await p.evaluate(() => document.getElementById('c').toDataURL('image/png')); fs.writeFileSync(`${out}dawn-${s}.png`, Buffer.from(u.split(',')[1], 'base64')) }))
await b.close()
