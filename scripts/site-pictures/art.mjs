// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Paints the night train (dawn.html, drawn by code, nothing borrowed) into working/site-pictures/art/.
import { createRequire } from 'node:module'
import fs from 'node:fs'
const { chromium } = createRequire('/')('playwright')
const here = new URL('.', import.meta.url).pathname, out = new URL('../../working/site-pictures/art/', import.meta.url).pathname
fs.mkdirSync(out, { recursive: true })
const b = await chromium.launch()
await Promise.all([[12, '12'], [58, '58'], ['12&t=day', 'day'], ['33&t=gold', 'gold'], ['71&t=deep', 'deep'], ['12&train=0', 'empty'], ['12&t=day&train=0', 'day-empty'], ['12&only=train', 'train'], ['12&t=day&only=train', 'train-day']].map(async ([q, s]) => { const p = await b.newPage(); await p.goto(`file://${here}dawn.html?s=${q}`); const u = await p.evaluate(() => document.getElementById('c').toDataURL('image/png')); fs.writeFileSync(`${out}dawn-${s}.png`, Buffer.from(u.split(',')[1], 'base64')) }))
await b.close()
