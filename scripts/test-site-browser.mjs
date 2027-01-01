#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The pages of bento.page as a person meets them, in a browser:
//
//   [fit]      at every size nothing is cut by the screen, no text lies over another, nothing
//              can be scrolled sideways; at the start and at every resting place of the film
//   [read]     the contrast of every text against the pixels that are really behind it
//   [keys]     every stop of the Tab key can be seen, the way into the page works, the
//              menu and the example open, close with Escape and give the focus back
//   [calm]     with reduced motion nothing runs by itself, and the film is a row of stills
//   [no-js]    without JavaScript every word of the page is there to read
//   [pull]     the film on the page of slides goes where its handle is
//   [wait]     the film waits for a picture that is not there yet
//   [load]     what the first view weighs, when its largest part stands, that nothing jumps
//   [quiet]    through the whole page no request to another site, and none that is not there
//
//   node scripts/test-site-browser.mjs                    everything
//   node scripts/test-site-browser.mjs --rows '[read]'    only the rows whose name has it
//   node scripts/test-site-browser.mjs --page id/index.html
//
// Sizes, colours and places are measured on what is drawn (boxes and pixels), never read
// back from a style that was just set. The apps' files are stand-ins (lib/site-served.mjs).
import { createRequire } from 'node:module'
import { builtSite, serveSite } from './lib/site-served.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright')

const arg = (n) => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1] }
const rows = arg('--rows'), only = arg('--page')
let checks = 0, failures = 0
const ok = (c, m, more = []) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`); if (!c) for (const l of more.slice(0, 14)) console.log(`          ${l}`) }
const run = async (name, fn) => { if (rows && !name.includes(rows)) return; console.log(`\n── ${name}`); await fn() }

const site = await builtSite({ slides: true }), web = await serveSite(site.out), browser = await chromium.launch()
const PAGES = Object.keys(site.pages).filter((p) => !only || p === only), url = (p) => `${web.origin}/${p.replace(/index\.html$/, '')}`
const open = async (p, size, more = {}) => { const { js = true, ...rest } = more, c = await browser.newContext({ viewport: { width: size[0], height: size[1] }, javaScriptEnabled: js, ...rest }), page = await c.newPage(); page.errors = []; page.on('pageerror', (e) => page.errors.push(e.message)); await page.goto(url(p), { waitUntil: 'load' }); await page.waitForTimeout(500); if (js) await page.evaluate(() => Promise.race([Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))), new Promise((r) => setTimeout(r, 3000))])); return page }
/** The film's resting places, or [null] on a page without one. */
const places = (page) => page.evaluate(() => (window.__at ? window.__at.HOLD : [null]))
const go = (page, q) => page.evaluate(async (q) => { if (q === null) scrollTo(0, 0); else { const f = document.querySelector('.film'); scrollTo(0, f.offsetTop + (f.offsetHeight - innerHeight) * q); await window.__at.ready(); window.__at(q) } await new Promise((r) => setTimeout(r, 380)) }, q)

/** In the page: every text that can be seen, with its box; what is cut, covered or half gone. */
const LOOK = (whole) => {
  const op = (e) => { let o = 1; for (let x = e; x; x = x.parentElement) { const c = getComputedStyle(x); if (c.visibility === 'hidden' || c.display === 'none') return 0; o *= +c.opacity } return o }
  const list = [], bad = [], clip = (e) => { for (let x = e.parentElement; x; x = x.parentElement) if (/auto|scroll/.test(getComputedStyle(x).overflowX)) return true; return false }
  for (const e of document.querySelectorAll('h1,h2,h3,p,a,button,dt,dd,li,b,span,small,code,q,figcaption,label')) {
    if (e.closest('.win,.src,.live,.vh,.skip,.sheet:not([open])') || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue
    if (!e.checkVisibility()) continue // folded away in a closed <details>: it has a place and is not drawn
    const o = op(e); if (o < .02) continue
    const own = [...e.childNodes].filter((k) => k.nodeType === 3 && k.textContent.trim()), g = document.createRange(); g.setStartBefore(own[0]); g.setEndAfter(own.at(-1)); const r = e.matches('.btn') ? e.getBoundingClientRect() : g.getBoundingClientRect(), lines = e.matches('.btn') ? [r] : [...g.getClientRects()]; if (r.width < 3) continue
    const said = e.innerText.trim().replace(/\s+/g, ' ').slice(0, 32), inFilm = !!e.closest('.stage') && !document.documentElement.classList.contains('flat'), bar = !!e.closest('.bar')
    if (!whole && !inFilm && !bar && r.top > innerHeight) continue
    if (whole && (inFilm || bar)) continue
    list.push([said, lines, e])
    if ((r.left < -.5 || r.right > innerWidth + .5) && !clip(e)) bad.push(`cut at the side: “${said}” ${Math.round(r.left)} to ${Math.round(r.right)}`)
    if (inFilm && !whole && (r.top < -.5 || r.bottom > innerHeight + .5)) bad.push(`cut below or above: “${said}” ${Math.round(r.top)} to ${Math.round(r.bottom)}`)
    const card = e.closest('.name'); if (card && r.right > card.getBoundingClientRect().right + .5) bad.push(`wider than its card: “${said}” by ${Math.round(r.right - card.getBoundingClientRect().right)}`)
    if (o < .55) bad.push(`half gone: “${said}” ${o.toFixed(2)}`)
  }
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const [a, A, x] = list[i], [b, B, y] = list[j]; if (x.contains(y) || y.contains(x)) continue
    if (x.closest('.bar') !== y.closest('.bar') && (document.documentElement.classList.contains('flat') || !(x.closest('.stage') || y.closest('.stage')))) continue // the bar passes over a page, not over the film
    if (A.some((p) => B.some((q) => Math.min(p.right, q.right) - Math.max(p.left, q.left) > 2 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 4))) bad.push(`one over the other: “${a}” and “${b}”`)
  }
  const wide = document.documentElement.scrollWidth - innerWidth; if (wide > 0) bad.push(`the page is ${wide} px wider than the screen`)
  return { bad, n: list.length }
}

// (the first four: between a phone and a tablet, where three files still stand side by side, the narrowest
// phone, and a low window; the last three: a phone on its side, a page zoomed to 200 %, and one to 400 %)
const SIZES = [[610, 900], [700, 1000], [320, 640], [1280, 570], [360, 640], [390, 844], [430, 932], [600, 960], [768, 1024], [820, 1180], [900, 700], [1024, 768], [1180, 820], [1280, 720], [1440, 900], [1920, 1080], [2560, 1440], [844, 390], [640, 400], [320, 256]]
await run('[fit] every size', async () => {
  for (const p of PAGES) {
    const bad = []; let n = 0
    for (let i = 0; i < SIZES.length; i += 5) await Promise.all(SIZES.slice(i, i + 5).map(async (s) => {
      const page = await open(p, s), at = `${s[0]}×${s[1]}`
      for (const q of await places(page)) { await go(page, q); const r = await page.evaluate(LOOK, false); n += r.n; bad.push(...r.bad.map((x) => `${at}${q === null ? '' : ` at ${q}`}: ${x}`)) }
      const r = await page.evaluate(LOOK, true); n += r.n; bad.push(...r.bad.map((x) => `${at}: ${x}`)); bad.push(...page.errors.map((e) => `${at}: error ${e}`)); await page.context().close()
    }))
    ok(!bad.length, `${p}: ${n} texts at ${SIZES.length} sizes`, bad)
  }
})

await run('[read] contrast', async () => {
  const meter = await browser.newPage(), limit = (t) => (t.size >= 24 || (t.size >= 18.66 && t.weight >= 700) ? 3 : 4.5)
  for (const p of PAGES) {
    const bad = []; let n = 0, worst = 99
    for (const s of [[1440, 900], [390, 844]]) {
      const page = await open(p, s), spots = (await places(page)).map((q) => ['film', q]), H = await page.evaluate(() => { const f = document.querySelector('.film'); return [f ? f.offsetTop + f.offsetHeight : 0, document.documentElement.scrollHeight] })
      for (let y = H[0]; y < H[1]; y += s[1] - 160) spots.push(['page', y])
      for (const [kind, v] of spots) {
        if (kind === 'film') await go(page, v); else { await page.evaluate((y) => scrollTo(0, y), v); await page.waitForTimeout(kind === 'page' ? 420 : 0) }
        const texts = await page.evaluate(() => {
          const out = [], solid = (e) => { for (let x = e; x; x = x.parentElement) { const c = getComputedStyle(x); if (c.visibility === 'hidden' || c.display === 'none' || +c.opacity < .7) return false } return true }
          for (const e of document.querySelectorAll('h1,h2,h3,p,a,button,dt,dd,li,b,strong,span,small,code,q,i,em')) {
            if (e.closest('.win,.src,.pane,.live,.vh,.brand,.which') || ![...e.childNodes].some((k) => k.nodeType === 3 && k.textContent.trim()) || !solid(e)) continue
            const g = document.createRange(), said = [...e.childNodes].filter((k) => k.nodeType === 3 && k.textContent.trim()); g.setStartBefore(said[0]); g.setEndAfter(said.at(-1)); const r = g.getBoundingClientRect(), c = getComputedStyle(e); if (r.width < 4 || r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) continue
            let o = 1; for (let x = e; x; x = x.parentElement) o *= +getComputedStyle(x).opacity
            if (!e.closest('.stage') && [.1, .5, .9].some((k) => { const u = document.elementFromPoint(r.left + Math.min(r.width, innerWidth) / 2, r.top + r.height * k); return u && !e.contains(u) && !u.contains(e) })) continue // it lies under the bar
            out.push({ said: e.innerText.trim().replace(/\s+/g, ' ').slice(0, 30), box: [r.left, r.top, r.right, r.bottom], ink: c.color, o, size: parseFloat(c.fontSize), weight: +c.fontWeight })
          }
          const st = document.createElement('style'); st.id = 'blank'; st.textContent = '*,::before,::after{color:transparent!important;-webkit-text-fill-color:transparent!important;text-decoration-color:transparent!important;transition:none!important}.go{background:none!important}'; document.head.append(st); return out
        })
        await page.waitForTimeout(60); const shot = (await page.screenshot()).toString('base64'); await page.evaluate(() => document.getElementById('blank').remove())
        const res = await meter.evaluate(async ({ shot, texts }) => {
          const i = new Image(); i.src = `data:image/png;base64,${shot}`; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(i, 0, 0)
          const lum = (v) => { const [r, g, b] = v.map((n) => { n /= 255; return n <= .03928 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4 }); return .2126 * r + .7152 * g + .0722 * b }, d = document.createElement('canvas').getContext('2d')
          return texts.map((t) => { d.clearRect(0, 0, 1, 1); d.fillStyle = t.ink; d.fillRect(0, 0, 1, 1); const ink = [...d.getImageData(0, 0, 1, 1).data], a = ink[3] / 255 * t.o, [l, tp, r, b] = t.box.map(Math.round), px = x.getImageData(l, tp, Math.max(1, r - l), Math.max(1, b - tp)).data, all = []
            for (let k = 0; k < px.length; k += 4 * 7) { const u = [px[k], px[k + 1], px[k + 2]], f = u.map((v, j) => v * (1 - a) + ink[j] * a), A = lum(f), B = lum(u); all.push((Math.max(A, B) + .05) / (Math.min(A, B) + .05)) }
            all.sort((m, n) => m - n); return all[Math.floor(all.length * .02)] ?? 99 })
        }, { shot, texts })
        texts.forEach((t, k) => { n++; worst = Math.min(worst, res[k]); if (res[k] < limit(t)) bad.push(`${s[0]} ${kind} ${v}: “${t.said}” ${res[k].toFixed(2)} (${t.size}px)`) })
      }
      await page.context().close()
    }
    ok(!bad.length, `${p}: ${n} texts, the lowest ${worst.toFixed(2)}`, [...new Set(bad)].sort((a, b) => parseFloat(a.match(/” ([\d.]+)/)[1]) - parseFloat(b.match(/” ([\d.]+)/)[1])))
  }
  await meter.close()
})

await run('[keys] the keyboard', async () => {
  for (const p of PAGES) {
    const page = await open(p, [1440, 900]), bad = []; let n = 0, last = null
    await page.keyboard.press('Tab'); ok(await page.evaluate(() => document.activeElement?.className === 'skip' && document.activeElement.getBoundingClientRect().top >= -1 || new Promise((r) => setTimeout(() => r(document.activeElement?.className === 'skip'), 200))), `${p}: the first stop leads past the bar`)
    for (; n < 160; n++) {
      await page.keyboard.press('Tab'); await page.waitForTimeout(25)
      const at = await page.evaluate(async () => {
        const e = document.activeElement; if (!e || e === document.body) return null
        await new Promise((r) => setTimeout(r, 90)); const r = e.getBoundingClientRect(), c = getComputedStyle(e); let o = 1; for (let x = e; x; x = x.parentElement) { const s = getComputedStyle(x); o *= s.visibility === 'hidden' ? 0 : +s.opacity }
        const name = (e.innerText || e.getAttribute('aria-label') || e.querySelector('img')?.alt || '').trim().replace(/\s+/g, ' ').slice(0, 36)
        return { name, line: c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) >= 2, seen: o > .5 && r.bottom > 0 && r.top < innerHeight && r.width > 0, tall: r.height, inline: c.display === 'inline', y: Math.round(r.top) }
      })
      if (!at) break
      if (!at.name) bad.push(`a stop without a name after “${last}”`); if (!at.line) bad.push(`no ring on “${at.name}”`); if (!at.seen) bad.push(`“${at.name}” has the focus and cannot be seen (${at.y})`); if (!at.inline && at.tall < 24) bad.push(`“${at.name}” is ${Math.round(at.tall)} px high`)
      last = at.name
    }
    ok(!bad.length && n > 8, `${p}: ${n} stops, each seen, named and with a ring`, bad)
    if (await page.$('[data-live]')) {
      await page.evaluate(() => { scrollTo(0, 0); window.__at?.(0) }); await page.waitForTimeout(200); await page.focus('[data-live]'); await page.keyboard.press('Enter'); await page.waitForSelector('.live iframe.on', { timeout: 15000 })
      const inside = await page.evaluate(() => { const d = document.querySelector('.live'); return d.open && d.contains(document.activeElement) }), { title, docId } = await (await page.$('.live iframe')).contentFrame().then((f) => f.evaluate(() => JSON.parse(document.getElementById('bento-doc').textContent)))
      ok(/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(docId ?? ''), `${p}: the file made there has a number of its own`, [`docId: ${docId}`])
      ok(inside && !!title, `${p}: the example opens with the focus inside, holding “${title}”`)
      await page.keyboard.press('Escape'); await page.waitForTimeout(100); ok(await page.evaluate(() => !document.querySelector('.live').open && document.activeElement?.hasAttribute('data-live')), `${p}: Escape closes it and gives the focus back`)
    }
    await page.context().close()
    const phone = await open(p, [390, 844]); if (await phone.$('.menu')) { await phone.click('.menu'); await phone.waitForTimeout(120); const o = await phone.evaluate(() => document.querySelector('.sheet').open); await phone.keyboard.press('Escape'); await phone.waitForTimeout(80); ok(o && await phone.evaluate(() => !document.querySelector('.sheet').open && document.activeElement?.className === 'menu'), `${p}: the menu on a phone opens, closes and gives the focus back`) } await phone.context().close()
  }
})

await run('[pull] the film with a handle', async () => {
  const p = 'apps/slides/index.html'; if (!PAGES.includes(p)) return
  const page = await open(p, [1280, 900], { reducedMotion: 'reduce' }), at = () => page.evaluate(() => [document.querySelector('.pull video, .demo:has(.pull) video').currentTime, +document.querySelector('.pull input').value, document.querySelector('.pull input').getAttribute('aria-valuetext')])
  await page.locator('.pull').scrollIntoViewIfNeeded(); await page.locator('.pull input').focus(); const stops = await page.evaluate(() => document.querySelector('.demo:has(.pull)').dataset.stops.split(' ').map(Number))
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(900); const two = await at(); ok(Math.abs(two[0] - stops[2]) < .05 && two[2] === 'Slide 2', `ten steps back from slide 3 the film stands on slide 2 (${two.join(', ')})`)
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(500); const one = await at(); ok(Math.abs(one[0] - stops[0]) < .05 && one[2] === 'Slide 1', `ten more, and it stands on slide 1 (${one.join(', ')})`)
  const long = await page.evaluate(() => document.querySelector('.demo:has(.pull) video').duration); ok(stops[3] < long && long - stops[3] < 1.2, `the stops written in the page are inside the film (${stops.join(' ')} of ${long.toFixed(2)})`)
  await page.locator('.pull .again').click(); await page.waitForTimeout(900); const on = await at(); ok(on[0] > one[0] + .3, 'the button plays on from there')
  const still = () => page.evaluate(() => document.querySelector('.demo:has(.pull) video').paused); await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(400); const away = await still(); await page.locator('.pull').scrollIntoViewIfNeeded(); await page.waitForTimeout(400); ok(away && !(await still()), 'out of sight it stops, and goes on when it is seen again'); await page.context().close()
})

await run('[calm] reduced motion', async () => {
  for (const p of PAGES) {
    const page = await open(p, [1280, 800], { reducedMotion: 'reduce' }), H = await page.evaluate(() => document.documentElement.scrollHeight), run = []
    for (let y = 0; y < H; y += 700) { await page.evaluate((y) => scrollTo(0, y), y); await page.waitForTimeout(60); const a = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getTiming().duration > 1).map((a) => `${a.animationName ?? a.transitionProperty} on ${a.effect.target?.className || a.effect.target?.id}`)); run.push(...a.map((x) => `${y}: ${x}`)) }
    ok(!run.length, `${p}: nothing runs by itself`, run)
    if (await page.evaluate(() => !!window.__at)) {
      const seen = await page.evaluate(async () => { const f = document.querySelector('.film'), w = document.getElementById('w'), out = new Set(); for (let i = 0; i <= 60; i++) { scrollTo(0, (f.offsetHeight - innerHeight) * i / 60); await new Promise((r) => setTimeout(r, 30)); const b = w.getBoundingClientRect(); out.add(`${Math.round(b.top)} ${Math.round(b.width)} ${getComputedStyle(document.getElementById('play')).visibility} ${getComputedStyle(document.getElementById('u2')).visibility} ${getComputedStyle(document.getElementById('u3')).visibility}`) } return [out.size, window.__at.HOLD.length] })
      ok(seen[0] <= seen[1], `${p}: the film is ${seen[0]} stills, not a movement`)
    }
    await page.context().close()
  }
})

await run('[no-js] without JavaScript', async () => {
  for (const p of PAGES) for (const s of [[1440, 900], [390, 844]]) {
    const page = await open(p, s, { js: false }), kept = await browser.newPage(); await kept.close()
    // the example needs its app, and an app needs scripts: its buttons are not shown
    const r = await page.evaluate(LOOK, true), t = await page.evaluate(() => { const gone = []; for (const e of document.querySelectorAll('main h1,main h2,main h3,main p,main dd,main .btn')) { const b = e.getBoundingClientRect(); let o = 1; for (let x = e; x; x = x.parentElement) { const c = getComputedStyle(x); o *= c.visibility === 'hidden' || c.display === 'none' ? 0 : +c.opacity } if ((o < .9 || b.width < 2) && !e.closest('[data-live]')) gone.push(e.textContent.trim().slice(0, 40)) } const blank = [...document.images].filter((i) => !i.getAttribute('src') && i.offsetParent).length, first = document.querySelector('h1').getBoundingClientRect(); return { gone, blank, first: first.top >= 0 && first.bottom <= innerHeight } })
    ok(!r.bad.length && !t.gone.length && !t.blank && t.first, `${p} at ${s[0]}: every word is there, no empty picture`, [...r.bad, ...t.gone.map((x) => `not to be seen: “${x}”`), ...(t.blank ? [`${t.blank} pictures without a source`] : []), ...(t.first ? [] : ['the heading is not in the first view'])]); await page.context().close()
  }
})

await run('[load] weight, speed, stillness', async () => {
  for (const p of PAGES) for (const [w, h, dpr, slow] of [[390, 844, 3, true], [1440, 900, 1, false]]) {
    const c = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: slow }), page = await c.newPage(), d = await c.newCDPSession(page); await d.send('Network.enable')
    // a phone of the middle class on a mobile network, as Lighthouse simulates it: four times slower, 1.6 Mbit/s, 150 ms
    if (slow) { await d.send('Emulation.setCPUThrottlingRate', { rate: 4 }); await d.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: .75e6 / 8 }) }
    // the first view is all that the page asks for before anybody scrolls, until the network has been quiet for a second
    let sum = 0, open = 0, last = Date.now(); const heard = () => { last = Date.now() }; d.on('Network.requestWillBeSent', () => { open++; heard() }); d.on('Network.loadingFailed', () => { open--; heard() }); d.on('Network.loadingFinished', (e) => { open--; heard(); sum += e.encodedDataLength })
    await page.addInitScript(() => { window.__lcp = 0; window.__cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime }).observe({ type: 'largest-contentful-paint', buffered: true }); new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value }).observe({ type: 'layout-shift', buffered: true }) })
    await page.goto(url(p)); for (const t0 = Date.now(); (open > 0 || Date.now() - last < 1000) && Date.now() - t0 < 15000;) await page.waitForTimeout(100); const first = sum, lcp = await page.evaluate(() => window.__lcp)
    await page.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += innerHeight / 2) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)) } }); const cls = await page.evaluate(() => window.__cls)
    const most = p === 'index.html' ? 200_000 : 260_000
    ok(first < most, `${p} at ${w}: the first view weighs ${Math.round(first / 1000)} KB (${most / 1000})`); if (slow) ok(lcp < 1500, `${p} at ${w}: its largest part stands after ${(lcp / 1000).toFixed(2)} s on a slow phone (1.50)`); ok(cls < .02, `${p} at ${w}: nothing jumps (${cls.toFixed(4)})`); await c.close()
  }
})

await run('[wait] the film waits for its pictures', async () => {
  const p = 'index.html'; if (!PAGES.includes(p)) return
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 } }), page = await c.newPage(); let let_go = null; const held = new Promise((r) => { let_go = r })
  await page.route(/book-light/, async (r) => { await held; await r.continue() }); await page.goto(url(p)); await page.waitForTimeout(600)
  const to = (q) => page.evaluate((q) => { const f = document.querySelector('.film'); scrollTo(0, f.offsetTop + (f.offsetHeight - innerHeight) * q) }, q), where = () => page.evaluate(() => window.__at.where())
  const asked = await page.evaluate(() => performance.getEntriesByType('resource').filter((e) => /slide1|space-light|book-light/.test(e.name)).length); ok(!asked, 'before anybody scrolls no picture of a later scene is asked for')
  await to(.87); await page.waitForTimeout(2600); const at = await where(); ok(at > .7 && at < .745, `without the picture of the workbook the film stands before its scene (${at.toFixed(3)})`)
  let_go(); await page.waitForTimeout(2600); const on = await where(); ok(Math.abs(on - .87) < .01, `with it the film goes on to where the page is (${on.toFixed(3)})`); await c.close()
})

await run('[quiet] no other site is asked', async () => {
  for (const p of PAGES) {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 } }), page = await c.newPage(), away = []; page.on('request', (r) => { if (/^(?:https?|wss?):/.test(r.url()) && !r.url().startsWith(web.origin)) away.push(r.url()) })
    web.missing.length = 0; await page.goto(url(p)); await page.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += innerHeight / 2) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 50)) } }); await page.waitForTimeout(300)
    ok(!away.length && !web.missing.length && !(await c.cookies()).length, `${p}: only its own files, no cookie`, [...away, ...web.missing.map((m) => `not there: ${m}`)]); await c.close()
  }
})

await browser.close(); await web.close(); site.done()
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
