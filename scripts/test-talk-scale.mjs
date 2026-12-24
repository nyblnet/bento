// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk with a long history: how the built file behaves at 10,000 and
// 50,000 messages, and budgets that catch a regression without flaking.
//
//   npm run build:single --prefix talk && node scripts/test-talk-scale.mjs
//   TALK_SCALE_SIZES=10000 node scripts/test-talk-scale.mjs   # one size only
//
// A talk is generated here, seeded, so every run measures the same document:
// 20 channels, messages of realistic lengths (a word to a paragraph, some
// markdown and code), about one in seven a reply, one in five reacted to, one in
// twenty mentioning someone, and a few small files. It is written into the
// built shell the way a save writes it, served from memory to headless
// Chromium (no server, nothing on disk), and measured:
//
//   boot           navigation start → the open channel's messages on screen
//   switch         a click on another channel → its messages painted (median of 6)
//   search (ui)    typing a query into the search box → its results painted
//   search (model) model.search over the whole talk, in node (median of 5)
//   post           Enter in the composer → the new row painted (median of 5)
//   serialize      window.bento.serialize(): the bytes ⌘S writes, and their size
//   markdown       window.bento.markdown(): the whole talk as Markdown
//   tab → tab      a post in one tab → drawn in a second tab of the same file,
//                  through the BroadcastChannel two-tab sync, no server
//
// BUDGETS are several times what a laptop measures (talk/README.md has the
// numbers). They are there to catch an accidental O(n²), a paint that walks
// the whole talk once a row, or a sync that stalls — not to grade a machine. A
// CI runner is slower than a laptop and shares its cores, so each budget is
// about five times the slowest laptop run. A miss prints the whole table
// first, so a slow runner is told apart from a regression by every number
// together. TALK_SCALE_PROFILE=<dir> also writes CPU profiles of a post, a
// channel switch and an export there (for chrome://inspect).

import { performance } from 'node:perf_hooks'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { reactionsOf, search as modelSearch } from '../talk/src/model.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const SHELL = process.env.TALK_SHELL
  ? readFileSync(new URL(process.env.TALK_SHELL, 'file://' + process.cwd() + '/'), 'utf8')
  : readFileSync(new URL('../talk/dist-single/Bento_Talk.bento.html', import.meta.url), 'utf8')
const PROFILE = process.env.TALK_SCALE_PROFILE || ''
const SIZES = (process.env.TALK_SCALE_SIZES || '10000,50000').split(',').map(Number).filter((n) => n > 0)
// a TALK_SCALE_SIZES with no usable size would measure nothing and pass
if (!SIZES.length) { console.log('  FAIL  TALK_SCALE_SIZES names no size to run'); process.exit(1) }

// ms budgets per size. Each is about five times the slowest of several runs
// on a laptop after the fixes in this rig's pull request (talk/README.md has
// the table), rounded up. What each one is there to catch:
//   boot        parsing and first paint of the whole file growing worse than linear
//   switch      a channel paint that walks the talk once a row (it did: 0.9 s at 50k)
//   search      the in-memory search, model and paint
//   post        one local change; most of it at 50k is the kernel sync session
//               diffing the whole document (see the README), so this budget
//               is wide and the talk's own share is the paint
//   serialize   the save path's JSON and splice
//   markdown    the export (it took 114 s at 50k when every message walked the
//               whole reaction map)
//   tab → tab   two tabs through the BroadcastChannel session: a stall, not speed
const BUDGET = {
  boot: { 10000: 5000, 50000: 8000 },
  switch: { 10000: 1000, 50000: 1500 },
  searchUi: { 10000: 1000, 50000: 1500 },
  searchModel: { 10000: 200, 50000: 400 },
  post: { 10000: 1000, 50000: 2500 },
  serialize: { 10000: 1500, 50000: 2500 },
  markdown: { 10000: 1000, 50000: 2500 },
  tabToTab: { 10000: 3000, 50000: 5000 },
}

// ──────────────────────────────────────────────────────────── the talk

/** mulberry32: the same talk on every run */
function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const WORDS = ('the a to and of in it is that for on we this be with can i you have do not are will just so ' +
  'release build deploy review merge branch test flaky fix bug issue ticket design spec draft meeting ' +
  'tomorrow today yesterday monday friday lunch coffee budget invoice customer launch roadmap sprint ' +
  'quarter metrics dashboard latency cache server client browser file save sync relay key token ' +
  'thanks great sounds good agreed maybe later sure looks right wrong broken works again shipped').split(' ')
const PEOPLE = ['Ana', 'Bo', 'Chen', 'Dara', 'Eli', 'Femi', 'Gus', 'Hana', 'Ivo', 'Jun', 'Kai', 'Lea'].map((name, i) => ({ by: 'u' + String(i).padStart(4, '0') + 'scale', name }))
const CHANNELS = ['general', 'random', 'design', 'eng', 'release', 'support', 'sales', 'ops', 'hiring', 'docs',
  'qa', 'infra', 'mobile', 'web', 'data', 'security', 'legal', 'finance', 'events', 'watercooler']
const EMOJI = ['👍', '❤️', '😂', '🎉', '👀', '✅']

function sentence(r, n) {
  const w = []
  for (let i = 0; i < n; i++) w.push(WORDS[Math.floor(r() * WORDS.length)])
  w[0] = w[0][0].toUpperCase() + w[0].slice(1)
  return w.join(' ') + (r() < 0.2 ? '?' : '.')
}

function messageText(r) {
  const k = r()
  if (k < 0.35) return sentence(r, 1 + Math.floor(r() * 6))                      // short
  if (k < 0.8) return sentence(r, 6 + Math.floor(r() * 20))                       // a line or two
  if (k < 0.9) return sentence(r, 8) + ' **' + sentence(r, 3) + '** and `npm run build`'
  if (k < 0.96) return sentence(r, 30) + '\n\n' + sentence(r, 25) + '\n- ' + sentence(r, 4) + '\n- ' + sentence(r, 5)
  return 'Here:\n```\nconst x = load(file)\nif (!x.ok) throw new Error(x.why)\n```\n' + sentence(r, 10)
}

/** A talk of `n` messages over 20 channels, as a saved file holds it. */
export function generateTalk(n, base) {
  const r = rng(n)
  const start = Date.UTC(2026, 0, 5, 8)
  const step = Math.floor((330 * 86_400_000) / n)
  const channels = CHANNELS.map((name, i) => ({ id: i === 0 ? 'c-general' : 'c' + name.padEnd(8, 'x'), name, topic: i % 3 ? '' : sentence(r, 6), messages: [] }))
  const reacts = {}
  const assets = {}
  let at = start
  for (let i = 0; i < n; i++) {
    // general and a few busy channels get more of the traffic, as they do
    const c = r() < 0.4 ? channels[Math.floor(r() * 4)] : channels[Math.floor(r() * channels.length)]
    const who = PEOPLE[Math.floor(r() * PEOPLE.length)]
    at += Math.floor(step * (0.2 + r() * 1.6))
    const m = { id: 'm' + i.toString(36).padStart(8, '0') + 'sc', by: who.by, name: who.name, at, text: messageText(r) }
    const msgs = c.messages
    if (msgs.length > 3 && r() < 0.15) m.re = msgs[msgs.length - 1 - Math.floor(r() * Math.min(msgs.length, 30))].id
    if (r() < 0.05) {
      const to = PEOPLE[Math.floor(r() * PEOPLE.length)]
      m.text = '@' + to.name + ' ' + m.text
      m.mentions = [to.by]
    }
    if (r() < 0.03) m.edited = at + 60_000
    if (i % Math.floor(n / 4) === 7) {
      // a few small files: the bytes are in the pool once, named by the message
      const key = 's' + i.toString(36).padStart(10, '0') + 'scalefile'
      assets[key] = 'data:application/octet-stream;base64,' + Buffer.from('notes ' + i).toString('base64')
      m.files = [{ key, name: `notes-${i}.txt`, mime: 'text/plain', size: 6 + String(i).length }]
    }
    msgs.push(m)
    if (r() < 0.2) {
      const k = 1 + Math.floor(r() * 3)
      for (let j = 0; j < k; j++) reacts[`${m.id} ${EMOJI[Math.floor(r() * EMOJI.length)]} ${PEOPLE[Math.floor(r() * PEOPLE.length)].by}`] = at + 1000 * (j + 1)
    }
  }
  return { ...base, title: `Scale ${n}`, channels, reacts, assets, pins: { [channels[0].messages.at(-5).id]: { by: PEOPLE[0].by, at } } }
}

const OPEN = '<script type="application/bento+json" id="bento-doc">'
const CLOSE = '</scr' + 'ipt>'
function withDoc(html, body) {
  const at = html.indexOf(OPEN)
  const end = html.indexOf(CLOSE, at)
  if (at < 0 || end < 0) throw new Error('no #bento-doc block in the shell')
  return html.slice(0, at + OPEN.length) + JSON.stringify(body).replace(/</g, '\\u003c') + html.slice(end)
}
function docOf(html) {
  const at = html.indexOf(OPEN)
  return JSON.parse(html.slice(at + OPEN.length, html.indexOf(CLOSE, at)))
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }
const ms = (x) => (x < 10 ? x.toFixed(1) : String(Math.round(x)))

// ──────────────────────────────────────────────────────────── in the page

/** Two frames after `fn`: what it changed has been laid out and painted. */
const TIMED = `try { localStorage.setItem('bento-author', 'Scale') } catch {}
window.__timed = async (fn) => {
  const t0 = performance.now()
  await fn()
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  return performance.now() - t0
}`

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const rows = []
const closers = []
console.log('bento/talk — a long history in the built file\n')
try {
  // One origin on 127.0.0.1, served from memory: a secure context (the sync
  // session's keys need crypto.subtle), and one origin for both tabs of a file
  // so they share a BroadcastChannel. Every other request is refused.
  const pages = new Map()
  const server = createServer((req, res) => {
    const body = pages.get(new URL(req.url, 'http://x').pathname)
    if (body == null) { res.writeHead(404).end(); return }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body)
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  closers.push(() => server.close())
  const ORIGIN = `http://127.0.0.1:${server.address().port}`
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } })
  let network = 0
  await ctx.route((u) => u.origin !== ORIGIN, (r) => { network++; return r.abort() })
  await ctx.routeWebSocket(/.*/, (ws) => { network++; ws.close() })
  pages.set('/fresh.html', SHELL)
  const f = await ctx.newPage()
  await f.goto(ORIGIN + '/fresh.html')
  await f.waitForFunction(() => window.bento?.doc)
  const fresh = docOf(await f.evaluate(() => window.bento.serialize()))
  await f.close()

  for (const n of SIZES) {
    const doc = generateTalk(n, fresh)
    const path = `/talk-${n}.html`
    const url = ORIGIN + path
    const file = withDoc(SHELL, doc)
    pages.set(path, file)
    const row = { n, fileMB: file.length / 1e6 }
    console.log(`— ${n.toLocaleString('en')} messages, ${doc.channels.length} channels, ${Object.keys(doc.reacts).length} reactions, ${(file.length / 1e6).toFixed(1)} MB file`)

    // search in node: the model's own cost, with no page around it
    const words = ['release', 'deploy friday', 'zzznothing']
    const sm = []
    for (let i = 0; i < 5; i++) for (const q of words) { const t0 = performance.now(); modelSearch(doc, q); sm.push(performance.now() - t0) }
    row.searchModel = median(sm)

    const a = await ctx.newPage()
    const errors = []
    a.on('pageerror', (e) => errors.push(e.message))
    await a.addInitScript(TIMED)
    await a.goto(url)
    await a.waitForFunction(() => window.bento?.doc && document.querySelector('#tkList .tk-msg') && (window.__ready ??= performance.now()), null, { polling: 'raf', timeout: 120_000 })
    row.boot = await a.evaluate(() => window.__ready)
    ok(errors.length === 0 && await a.evaluate((k) => window.bento.doc.channels.reduce((s, c) => s + c.messages.length, 0) === k, n),
      `${n}: the talk opens whole, with no page error (${JSON.stringify(errors)})`)
    ok(await a.evaluate(() => document.visibilityState) === 'visible', `${n}: the page is visible, so frames are not throttled`)

    // the rows read their reactions from one index (model.ts reactionIndex):
    // what is drawn must be what reactionsOf says, row by row, at this size
    const drawn = await a.evaluate(() => [...document.querySelectorAll('#tkList .tk-msg')].map((r) =>
      [r.dataset.id, [...r.querySelectorAll('.tk-reacts .tk-chip')].map((c) => c.textContent).join(' ')]))
    const wrong = drawn.filter(([id, chips]) => chips !== reactionsOf(doc, id).map((x) => x.emoji + x.by.length).join(' '))
    const reacted = drawn.filter(([, chips]) => chips).length
    ok(drawn.length > 0 && reacted > 0 && wrong.length === 0,
      `${n}: every drawn row shows the reactions the model gives it (${drawn.length} rows, ${reacted} with reactions, ${wrong.length} wrong)`)

    // channel switch: a real click on the sidebar
    const sw = []
    for (const name of ['design', 'eng', 'random', 'general', 'support', 'watercooler']) {
      sw.push(await a.evaluate((nm) => window.__timed(() => {
        const b = [...document.querySelectorAll('#tkChannels .tk-ch')].find((x) => x.querySelector('.tk-ch-name')?.textContent === nm)
        b.click()
      }), name))
      ok(await a.evaluate((nm) => document.getElementById('tkChName').textContent === '#' + nm && document.querySelectorAll('#tkList .tk-msg').length > 0, name),
        `${n}: #${name} opens with its messages`)
    }
    row.switch = median(sw)
    row.switchMax = Math.max(...sw)

    // search in the page: the input event to the results drawn
    row.searchUi = await a.evaluate(() => window.__timed(() => {
      const s = document.getElementById('tkSearch')
      s.value = 'deploy friday'
      s.dispatchEvent(new Event('input', { bubbles: true }))
    }))
    const hits = await a.evaluate(() => document.querySelectorAll('#tkList .tk-hit').length)
    ok(hits > 0 && hits === Math.min(200, modelSearch(doc, 'deploy friday').length), `${n}: the search shows what the model finds (${hits} hits)`)
    await a.evaluate(() => {
      const s = document.getElementById('tkSearch')
      s.value = ''
      s.dispatchEvent(new Event('input', { bubbles: true }))
    })

    // posting: Enter in the composer, to the new row painted
    const po = []
    for (let i = 0; i < 5; i++) {
      po.push(await a.evaluate((k) => window.__timed(() => {
        const input = document.getElementById('tkInput')
        input.value = 'scale post ' + k
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      }), i))
      ok(await a.evaluate((k) => [...document.querySelectorAll('#tkList .tk-msg .tk-text')].at(-1)?.textContent === 'scale post ' + k, i),
        `${n}: post ${i + 1} is drawn last in the channel`)
    }
    row.post = median(po)
    if (PROFILE) {
      // TALK_SCALE_PROFILE=<dir>: a CPU profile of one post and one switch,
      // for chrome://inspect or a summary script; measures nothing
      const cdp = await ctx.newCDPSession(a)
      await cdp.send('Profiler.enable')
      await cdp.send('Profiler.setSamplingInterval', { interval: 100 })
      for (const [what, fn] of [
        ['post', () => a.evaluate(() => window.__timed(() => {
          const input = document.getElementById('tkInput')
          input.value = 'profiled post'
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
        }))],
        ['switch', () => a.evaluate(() => window.__timed(() => document.querySelectorAll('#tkChannels .tk-ch')[2].click()))],
        ['markdown', () => a.evaluate(() => { window.bento.markdown({ channelId: 'c-general' }) })],
      ]) {
        await cdp.send('Profiler.start')
        await fn()
        const { profile } = await cdp.send('Profiler.stop')
        writeFileSync(`${PROFILE}/talk-${n}-${what}.cpuprofile`, JSON.stringify(profile))
      }
      await a.evaluate(() => window.bento.open('c-general'))
    }

    // the bytes ⌘S writes, and the export
    const ser = await a.evaluate(() => { const t0 = performance.now(); const html = window.bento.serialize(); return { t: performance.now() - t0, size: html.length } })
    row.serialize = ser.t
    row.savedMB = ser.size / 1e6
    const md = await a.evaluate(() => { const t0 = performance.now(); const s = window.bento.markdown(); return { t: performance.now() - t0, size: s.length } })
    row.markdown = md.t
    ok(ser.size > file.length * 0.9 && md.size > 0, `${n}: serialize (${(ser.size / 1e6).toFixed(1)} MB) and markdown (${(md.size / 1e6).toFixed(1)} MB) hold the talk`)

    // two tabs of this file: a post in one is drawn in the other, no server
    const b = await ctx.newPage()
    b.on('pageerror', (e) => errors.push(e.message))
    await b.goto(url)
    await b.waitForFunction(() => window.bento?.doc && document.querySelector('#tkList .tk-msg'), null, { timeout: 120_000 })
    // the tabs find each other first (presence), so what is timed is one message
    await b.waitForFunction(() => window.bento.peers().length >= 1, null, { timeout: 30_000 }).catch(() => {})
    await a.evaluate(() => window.bento.open('c-general'))
    await b.evaluate(() => window.bento.open('c-general'))
    const tt = []
    for (let i = 0; i < 3; i++) {
      const text = `across tabs ${i} ${Date.now()}`
      const seen = b.evaluate((want) => new Promise((resolve) => {
        const list = document.getElementById('tkList')
        const look = () => [...list.querySelectorAll('.tk-msg .tk-text')].some((x) => x.textContent === want)
        const mo = new MutationObserver(() => { if (look()) { mo.disconnect(); resolve(Date.now()) } })
        mo.observe(list, { childList: true, subtree: true, characterData: true })
        setTimeout(() => { mo.disconnect(); resolve(0) }, 60_000)
      }), text)
      await b.waitForTimeout(50)
      const sent = await a.evaluate((x) => { const t0 = Date.now(); window.bento.post(x, 'c-general'); return t0 }, text)
      const got = await seen
      ok(got > 0, `${n}: a post in one tab is drawn in the other (${i + 1})`)
      tt.push(got ? got - sent : Infinity)
    }
    row.tabToTab = median(tt)
    ok(network === 0 && errors.length === 0, `${n}: no network, no page error (${network} attempts; ${JSON.stringify(errors)})`)
    await b.close()
    await a.close()
    pages.delete(path)
    rows.push(row)
    // a size over its budget stops the run: the next is five times larger and
    // can only be slower (on the build before this rig, its export took two
    // minutes at 50k)
    const missed = Object.keys(BUDGET).filter((k) => !(row[k] <= (BUDGET[k][n] ?? BUDGET[k][50000])))
    if (missed.length) { console.log(`  ${n}: over budget (${missed.join(', ')}); larger talks are not run`); break }
  }
} finally {
  await browser.close()
  for (const c of closers) c()
}

// ──────────────────────────────────────────────────────────── the table

const cols = [
  ['messages', (r) => r.n.toLocaleString('en')],
  ['file MB', (r) => r.fileMB.toFixed(1)],
  ['boot', (r) => ms(r.boot)],
  ['switch', (r) => ms(r.switch) + ' (max ' + ms(r.switchMax) + ')'],
  ['search ui', (r) => ms(r.searchUi)],
  ['search model', (r) => ms(r.searchModel)],
  ['post', (r) => ms(r.post)],
  ['serialize', (r) => ms(r.serialize)],
  ['saved MB', (r) => r.savedMB.toFixed(1)],
  ['markdown', (r) => ms(r.markdown)],
  ['tab → tab', (r) => ms(r.tabToTab)],
]
const cells = [cols.map(([h]) => h), ...rows.map((r) => cols.map(([, f]) => f(r)))]
const width = cols.map((_, i) => Math.max(...cells.map((c) => c[i].length)))
console.log('\n  times in ms (median); boot from navigation start')
for (const c of cells) console.log('  ' + c.map((x, i) => x.padStart(width[i])).join('  '))
console.log()

for (const r of rows) {
  for (const [k, per] of Object.entries(BUDGET)) {
    const limit = per[r.n] ?? per[50000]
    ok(r[k] <= limit, `${r.n}: ${k} ${ms(r[k])} ms within its ${limit} ms budget`)
  }
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
