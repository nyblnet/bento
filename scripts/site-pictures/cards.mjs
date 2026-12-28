// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The cards that a link to bento.page shows elsewhere, 1200 by 630: one for each page, with its
// words, its hour and its app. site-src/og.png is the start page's (its address is old and stays);
// the others go to site-src/assets/og/.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
const { chromium } = createRequire('/')('playwright')
const S = new URL('../../site-src/', import.meta.url).pathname, D = new URL('../../working/site-pictures/cards/', import.meta.url).pathname; fs.mkdirSync(D, { recursive: true }); fs.mkdirSync(S + 'assets/og', { recursive: true })
const svg = fs.readFileSync(S + 'parts/mark.svg', 'utf8')
const CARDS = [['start', 'night', 'bento/.', 'An office suite, one file at a time.', 'slides-dark', 1], ['slides', 'night', 'bento/slides', 'Presentations that move.', 'slides-dark', 1], ['spaces', 'day', 'bento/spaces', 'Notes that find each other.', 'space-light', 0], ['dash', 'gold', 'bento/dash', 'Numbers that keep up.', 'book-light', 1], ['id', 'deep', 'bento/id', 'Show that it is you.', 'people', 1], ['home', 'far', 'bento/home', 'A careful place to open a file.', 'home-open', 1]]
const b = await chromium.launch()
await Promise.all(CARDS.map(async ([name, place, app, words, pic, dark]) => {
  const p = await b.newPage({ viewport: { width: 1200, height: 630 } }), file = `${D}${name}.html`
  fs.writeFileSync(file, `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="${S}assets/css/site.css"><style>
body{width:1200px;height:630px;overflow:hidden;position:relative;color:${dark ? '#fff' : '#0D1B2E'}}.bg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 100%}.veil{position:absolute;inset:0;background:linear-gradient(100deg,${dark ? 'rgba(7,13,24,.72),rgba(7,13,24,.3) 48%,rgba(7,13,24,0) 74%' : 'rgba(240,246,251,.78),rgba(240,246,251,.36) 48%,rgba(240,246,251,0) 74%'})}
.w{position:absolute;left:64px;top:56px;display:flex;align-items:center;gap:15px;font-size:32px;font-weight:650;letter-spacing:-.02em}.w svg{width:46px;height:46px}.w i{font-style:normal;color:${dark ? '#FF9E8A' : '#C9503A'}}
h1{position:absolute;left:64px;top:${words.length > 32 ? 150 : 168}px;width:470px;font-size:${words.length > 32 ? 70 : 76}px;line-height:1.02}.pic{position:absolute;left:${pic === 'people' ? 560 : 580}px;top:${pic === 'people' ? 190 : 118}px;width:${pic === 'people' ? 576 : 860}px;border-radius:14px;overflow:hidden;background:#fff;box-shadow:0 0 0 1px rgba(255,255,255,.14),0 40px 90px rgba(3,8,16,.6);${pic === 'people' ? 'padding:18px 24px' : ''}}.pic img{width:100%;display:block}</style>
<img class="bg" src="${S}assets/img/${place}.avif"><div class="veil"></div><div class="w">${svg}<span>${app.replace('/', '<i>/</i>')}</span></div><h1>${words}</h1><div class="pic"><img src="${S}assets/img/${pic}.avif"></div>`)
  await p.goto(`file://${file}`); await p.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode())])); await p.waitForTimeout(200); await p.screenshot({ path: `${D}${name}.png` }); await p.close()
}))
await b.close()
execFileSync('python3', ['-I', '-c', `
from PIL import Image
import sys
D, S = sys.argv[1:3]
Image.open(D + 'start.png').convert('RGB').quantize(256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG).save(S + 'og.png', optimize=True)
for n in ('slides', 'spaces', 'dash', 'id', 'home'): Image.open(D + n + '.png').convert('RGB').save(S + 'assets/og/' + n + '.jpg', quality=88, optimize=True, progressive=True)
`, D, S])
