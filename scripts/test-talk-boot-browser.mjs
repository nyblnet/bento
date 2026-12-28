// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk's headless load: the built shell boots, takes a message, and a
// saved copy of it opens with that message in it.
//
//   npm run build:single --prefix talk && node scripts/test-talk-boot-browser.mjs
//
// The quick check's one browser boot for this app (a few seconds). Everything
// else a browser can show about a talk is scripts/test-talk-browser.mjs.
//
// The shell is opened from file://, with every request refused and every
// socket closed: that is how a talk is opened when someone double-clicks it
// offline. The saved copy is then served to a second page from memory (a
// routed address, no server and no file), so the rig leaves nothing on disk.

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const SHELL = process.env.TALK_SHELL || new URL('../talk/dist-single/Bento_Talk.bento.html', import.meta.url).href
const SAVED = 'http://saved.talk.test/Saved.bento.html'

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } })
  let network = 0
  let saved = ''
  await ctx.route(/^https?:/, (r) => {
    if (r.request().url() === SAVED && saved) return r.fulfill({ contentType: 'text/html; charset=utf-8', body: saved })
    network++
    return r.abort()
  })
  await ctx.routeWebSocket(/.*/, (ws) => { network++; ws.close() })

  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  const loader = await p.evaluate(() => window.bento.loader)
  ok(loader?.path === 'inline' && errors.length === 0,
    `boots from file:// on the loader's inline path with no page error (path ${loader?.path}; errors ${JSON.stringify(errors)})`)
  ok(await p.evaluate(() => window.bento.format === 'bento/talk' && window.bento.doc.channels.length === 1) && (await p.$$('#tkList .tk-msg')).length > 0,
    'the starter talk is on screen')

  const id = await p.evaluate(() => window.bento.post('written before the save'))
  await p.waitForSelector(`#tkList .tk-msg[data-id="${id}"]`)
  ok(await p.$eval(`#tkList .tk-msg[data-id="${id}"] .tk-text`, (n) => n.textContent) === 'written before the save', 'a posted message is drawn')

  saved = await p.evaluate(() => window.bento.serialize())
  const docId = await p.evaluate(() => window.bento.doc.docId)
  await p.waitForTimeout(300)
  ok(network === 0, `the file:// open touched no network (${network} attempts)`)
  await p.close()

  const q = await ctx.newPage()
  q.on('pageerror', (e) => errors.push(e.message))
  await q.goto(SAVED)
  await q.waitForFunction(() => window.bento?.doc)
  ok(await q.evaluate((d) => window.bento.doc.docId === d, docId) && await q.$$eval('#tkList .tk-msg .tk-text', (ns) => ns.at(-1)?.textContent) === 'written before the save',
    'the saved file opens as the same talk, with the message in it')
  await q.waitForTimeout(400)
  ok(network === 0 && errors.length === 0, `and a never-live saved talk stays off the network when reopened (${network} attempts; errors ${JSON.stringify(errors)})`)
  await q.close()

  // A link to a message: it is on screen, and stays there when something finishes
  // loading before the browser has reported the scroll. That is a matter of a
  // frame, so the load is fired here, in the same task as the jump.
  const r = await ctx.newPage()
  r.on('pageerror', (e) => errors.push(e.message))
  await r.goto(SAVED)
  await r.waitForFunction(() => window.bento?.doc)
  for (const [what, tag] of [['an icon', 'svg'], ['a picture', 'img']]) {
    const s = await r.evaluate(async (tag) => {
      const scroll = document.getElementById('tkScroll')
      const frame = () => new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)))
      const ids = Array.from({ length: 60 }, (_, i) => window.bento.post('message ' + i))
      scroll.scrollTop = scroll.scrollHeight
      await frame()
      const left = () => Math.round(scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight)
      const before = left()
      await new Promise((done) => {
        window.addEventListener('hashchange', () => {
          const n = tag === 'svg' ? document.createElementNS('http://www.w3.org/2000/svg', 'svg') : document.createElement('img')
          document.getElementById('tkList').append(n)
          n.dispatchEvent(new Event('load'))
          n.remove()
          done()
        }, { once: true })
        location.hash = '#m=' + ids[5]
      })
      await frame()
      const row = document.querySelector(`#tkList .tk-msg[data-id="${ids[5]}"]`).getBoundingClientRect(), box = scroll.getBoundingClientRect()
      return { before, on: row.top >= box.top && row.bottom <= box.bottom, left: left() }
    }, tag)
    ok(s.before < 48 && s.on, `a link to a message brings it on screen, and ${what} loading at that moment does not take it away (${JSON.stringify(s)})`)
  }
  await r.close()
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
