// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/home in a browser, built and served here: the deck open in it, and a file with other code
// than the release's, which it refuses to run.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { parseHeaders } from '../../home/web/serve.mjs'
const { chromium } = createRequire('/')('playwright')
const R = new URL('../..', import.meta.url).pathname, D = R + 'working/site-pictures/'
// the released bento/slides and its signed history, as bento.page has them
fs.mkdirSync(D + 'released', { recursive: true }); for (const [f, to] of [['history.json', 'history.json'], ['Bento_Slides.bento.html', 'shell.html']]) { const r = await fetch(`https://bento.page/releases/slides/${f}`); if (!r.ok) throw new Error(`${f}: ${r.status}`); fs.writeFileSync(D + 'released/' + to, await r.text()) }
execFileSync('node', [R + 'home/web/build.mjs', '--dev', '--library-origin', 'http://127.0.0.1:5310', '--frame-origin', 'http://localhost:5311', '--release-base', 'http://127.0.0.1:5312/releases/', '--history', D + 'released/history.json', '--out', D + 'home-web'], { stdio: 'ignore' })
const shell = fs.readFileSync(D + 'released/shell.html', 'utf8'), doc = fs.readFileSync(D + 'out/deck.html', 'utf8').match(/id="bento-doc">\s*([\s\S]*?)\s*<\/script>/)[1]
const file = shell.replace(/<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/, () => `<script type="application/bento+json" id="bento-doc">\n${doc}\n</script>`)
fs.writeFileSync(D + 'out/Winter_timetable_2027_28.bento.html', file); fs.writeFileSync(D + 'out/Changed.bento.html', file.replace('</body>', '<script>/* not from bento */</script></body>'))
const b = await chromium.launch({ args: ['--disable-features=IsolateOrigins,site-per-process', '--disable-site-isolation-trials'] }) // one process, or the picture of the frame is drawn at half its size
try {
  const c = await b.newContext({ viewport: { width: 1024, height: 640 }, deviceScaleFactor: 2, colorScheme: 'light', locale: 'en-US' }), p = await c.newPage()
  // the two sites of bento/home, each with the headers its build wrote
  for (const [origin, dir] of [['http://127.0.0.1:5310', 'library'], ['http://localhost:5311', 'frame']]) {
    const root = `${D}home-web/${dir}`, rules = parseHeaders(fs.readFileSync(`${root}/_headers`, 'utf8'))
    await c.route(`${origin}/**`, (r) => { const u = new URL(r.request().url()).pathname, f = `${root}${u === '/' ? '/index.html' : u}`; if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' }); const h = {}; for (const x of rules) if (x.pattern === u || x.pattern === '/*') for (const [k, v] of x.headers) h[k.toLowerCase()] = v; return r.fulfill({ body: fs.readFileSync(f), headers: { 'content-type': f.endsWith('.html') ? 'text/html; charset=utf-8' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream', ...h } }) })
  }
  await c.route('http://127.0.0.1:5312/**', (r) => r.fulfill({ status: 404, body: '' }))
  const open = async (f) => { await p.goto('http://127.0.0.1:5310/'); await p.waitForTimeout(600); await p.setInputFiles('input[type=file]', D + 'out/' + f) }
  await p.goto('http://127.0.0.1:5310/'); await p.waitForTimeout(600); await p.screenshot({ path: D + 'cap/home-start.png' })
  await open('Winter_timetable_2027_28.bento.html'); await p.waitForTimeout(6000); const f = p.frames().find((x) => x.url().includes('5311')); await f?.evaluate(() => document.querySelectorAll('.ed-sidebar .ed-thumb')[2]?.click()).catch(() => {}); await p.waitForTimeout(900); await p.screenshot({ path: D + 'cap/home-open.png' })
  await p.setViewportSize({ width: 1152, height: 720 }) // the whole answer in the picture
  await open('Changed.bento.html'); await p.waitForTimeout(5000); await p.screenshot({ path: D + 'cap/home-refused.png' }); console.log(await p.evaluate(() => document.body.innerText.slice(0, 900)))
} finally { await b.close() }
