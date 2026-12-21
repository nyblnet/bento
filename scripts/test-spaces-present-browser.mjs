// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Present a page, in the packaged bento/spaces, driven with trusted input.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-present-browser.mjs [--full]
//
// WHAT THIS PROVES, measured (getBoundingClientRect, never a style read back;
// rows 1, 4's laser and 6 always, the rest with --full):
//   1. ⌥⌘P (Ctrl+Alt+P here) opens the show on the page in view, and slide 1
//      FILLS the stage: a 16:9 box as wide (or as tall) as the window, centred,
//      with the page's title drawn inside it; the counter says 1 / N for the N
//      sections the page has;
//   2. → , click and a leftward swipe advance; a closed toggle opens IN PLACE
//      first (a build step) and the slide stays; ← goes back; Home, End and a
//      typed number + ↵ jump;
//   3. a long section is fitted, not clipped: scaled down (never under the
//      floor), and where even the floor cannot hold it, it scrolls — every line
//      reachable;
//   4. the laser follows the mouse (the dot's centre within a pixel of the
//      pointer), and goes when L is pressed again; T shows a running clock;
//      B blacks the room out and → brings it back without moving on;
//   5. the counter and the progress bar leave when the pointer is still;
//   6. Esc ends the show and puts the page back at the SAME scroll position,
//      and the document is byte-identical and not dirty — presenting writes
//      nothing;
//   7. the Present pill and the page ⋯ menu start a show too (the menu's on
//      another page, which is where Esc then lands); a SEALED reading copy
//      presents; a German reader gets the catalog's words; reduced motion
//      turns the slide fade off; dark mode draws the slide dark;
//   8. FOLLOW-ME, over the real presence channel (two tabs of one space, which
//      the kernel session joins over BroadcastChannel): the second tab is
//      offered "Follow presenter", follows the presenter's slide as they move,
//      and its show ends when theirs does.
//
// Served from 127.0.0.1 so two tabs share an origin; every other request is
// refused, so the show is proven offline.
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const catalog = (loc, key) => {
  const src = readFileSync(new URL(`../spaces/src/i18n/${loc}.ts`, import.meta.url), 'utf8')
  const line = src.split('\n').find((l) => l.startsWith(`  ${JSON.stringify(key)}: `))
  return line ? JSON.parse(line.slice(line.indexOf(': ') + 2).replace(/,$/, '')) : undefined
}

// Plain, the quick check's rows — the shortcut, the stage filled, →, the
// laser, Esc back to the same scroll, nothing written — in about 3 s. With
// --full, all of it: follow-me, the sealed copy, the long section, the HUD's
// idle, the other ways in. That is the sweep's (scripts/lib/test-tiers.mjs).
const FULL = process.argv.includes('--full')
const shell = readFileSync(new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url), 'utf8')

// --- the space under test ----------------------------------------------------
let seq = 0
const blk = (type, html = '', extra = {}) => ({ id: `rb${++seq}`, type, html, ...extra })
const long = Array.from({ length: 46 }, (_, i) => blk('p', `Line ${i + 1} of a section far too long for one slide — it has to be fitted, and then it has to scroll.`))
const tog = blk('toggle', 'A detail, folded')
const talk = {
  id: 'p-talk', title: 'Quarterly talk', blocks: [
    blk('p', 'Where we are, in five slides.'),
    blk('h1', 'Agenda'), blk('bullet', 'Numbers'), blk('bullet', 'Plans'),
    blk('h2', 'Details'), tog, blk('p', 'Only seen once it is opened.', { parent: tog.id }), blk('p', 'After the toggle.'),
    blk('divider'), blk('p', 'After the rule, <b>untitled</b>.'),
    blk('h2', 'Long'), ...long,
  ],
}
const other = { id: 'p-other', title: 'Second page', blocks: [blk('h1', 'Only section'), blk('p', 'Text.')] }
// a page nobody named, holding only a heading nobody typed into
const blank = { id: 'p-blank', title: '', blocks: [blk('h1', ''), blk('p', '')] }
const SECTIONS = 6 // title, intro, Agenda, Details, after the rule, Long
const base = { format: 'bento/spaces', version: 1, docId: 'rig-present-space', title: 'Present rig', home: 'p-talk', pages: [talk, other, blank] }
const splice = (doc) => {
  const open = '<script type="application/bento+json" id="bento-doc">'
  const i = shell.indexOf(open) + open.length, j = shell.indexOf('</' + 'script>', i)
  return shell.slice(0, i) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(j)
}
const routes = new Map([
  ['/space.html', splice(base)],
  ['/sealed.html', splice({ ...base, docId: 'rig-present-sealed', readonly: true })],
])
const server = createServer((q, r) => {
  const body = routes.get(new URL(q.url, 'http://x').pathname)
  if (body === undefined) { r.writeHead(404); r.end(); return }
  r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); r.end(body)
})
await new Promise((res) => server.listen(0, '127.0.0.1', res))
const origin = `http://127.0.0.1:${server.address().port}`

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const W = 1280, H = 800
const errors = []
async function open(path, ctxOpts = {}, init) {
  const ctx = ctxOpts.__ctx ?? await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, ...ctxOpts })
  if (!ctxOpts.__ctx) await ctx.route((u) => !u.href.startsWith(origin), (r) => r.abort())
  if (init) await ctx.addInitScript(init)
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(`${path}: ${e.message}`))
  await p.goto(origin + path)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-page'))
  return { ctx, p }
}
const state = (p) => p.evaluate(() => {
  const o = document.querySelector('.sp-pres')
  if (!o) return null
  const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height } }
  const fit = o.querySelector('.sp-pres-fit')
  return {
    count: o.querySelector('.sp-pres-count')?.textContent,
    stage: r(o.querySelector('.sp-pres-stage')),
    overlay: r(o),
    title: o.querySelector('.sp-pres-frame .sp-title')?.textContent ?? null,
    titleRect: r(o.querySelector('.sp-pres-frame .sp-title')),
    scale: Number(fit?.dataset.scale),
    fitRect: r(fit),
    scroll: !!o.querySelector('.sp-pres-scroll'),
    closed: o.querySelectorAll('.sp-pres-frame .sp-twist[aria-expanded="false"]').length,
    text: o.querySelector('.sp-pres-frame')?.textContent ?? '',
  }
})
const press = async (p, key, wait = 120) => { await p.keyboard.press(key); await p.waitForTimeout(wait) }

try {
  console.log('\nopening the show (⌥⌘P)\n')
  const { ctx: ctxA, p } = await open('/space.html')
  const docBefore = await p.evaluate(() => JSON.stringify(window.bento.doc))
  await p.evaluate(() => { document.querySelector('.sp-main').scrollTop = 600 })
  await p.waitForTimeout(100)
  const scrolled = await p.evaluate(() => document.querySelector('.sp-main').scrollTop)
  ok(scrolled > 400, `the page is scrolled before the show (${scrolled}px)`)
  await press(p, 'Control+Alt+KeyP', 300)
  let s = await state(p)
  ok(!!s, 'the overlay is up')
  ok(s && Math.abs(s.overlay.w - W) <= 1 && Math.abs(s.overlay.h - H) <= 1 && s.overlay.x === 0 && s.overlay.y === 0, `it covers the window (${JSON.stringify(s?.overlay)})`)
  if (s) {
    const st = s.stage
    const fillsW = Math.abs(st.w - W) <= 1, fillsH = Math.abs(st.h - H) <= 1
    ok(fillsW || fillsH, `slide 1 fills the stage: ${Math.round(st.w)}×${Math.round(st.h)} in a ${W}×${H} window`)
    ok(Math.abs(st.w / st.h - 16 / 9) < 0.01, `and it is 16:9 (${(st.w / st.h).toFixed(3)})`)
    ok(Math.abs(st.x - (W - st.w) / 2) <= 1 && Math.abs(st.y - (H - st.h) / 2) <= 1, `centred (${Math.round(st.x)}, ${Math.round(st.y)})`)
    ok(s.title === 'Quarterly talk' && s.titleRect && s.titleRect.w > 0 && s.titleRect.x >= st.x && s.titleRect.y >= st.y &&
      s.titleRect.x + s.titleRect.w <= st.x + st.w + 1 && s.titleRect.y + s.titleRect.h <= st.y + st.h + 1,
    `the page's title is drawn INSIDE the stage (${JSON.stringify(s.titleRect)})`)
    ok(s.count === `1 / ${SECTIONS}`, `the counter reads 1 / ${SECTIONS} (${s.count})`)
  }
  const hit = await p.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.sp-pres-frame'), [W / 2, H / 2])
  ok(hit, 'the slide is what is on top at the centre of the window')
  const inert = await p.evaluate(() => ({ app: document.getElementById('app')?.inert, focus: !!document.activeElement?.closest('.sp-pres') }))
  ok(inert.app === true && inert.focus, `the app underneath is inert and the show has the focus (${JSON.stringify(inert)})`)

  console.log('\nmoving through it\n')
  await press(p, 'ArrowRight', 260)
  s = await state(p)
  ok(s.count === `2 / ${SECTIONS}` && /five slides/.test(s.text), `→ advances to the intro (${s.count})`)
  if (FULL) {
    await p.mouse.click(W / 2, H / 3)
    await p.waitForTimeout(260)
    s = await state(p)
    ok(s.count === `3 / ${SECTIONS}` && /Agenda/.test(s.text) && /Numbers/.test(s.text), `a click advances, to the Agenda (${s.count})`)
    await press(p, 'ArrowRight', 260)
    s = await state(p)
    const bodyHidden = () => p.evaluate(() => {
      const b = document.querySelector('.sp-pres-frame .sp-toggle-body')
      return b ? { hidden: b.hidden, h: b.getBoundingClientRect().height } : null
    })
    let tb = await bodyHidden()
    ok(s.count === `4 / ${SECTIONS}` && s.closed === 1 && tb?.hidden && tb.h === 0, `the Details slide arrives with its toggle CLOSED (${s.count}, body ${JSON.stringify(tb)})`)
    await press(p, 'ArrowRight', 200)
    s = await state(p); tb = await bodyHidden()
    ok(s.count === `4 / ${SECTIONS}` && tb && !tb.hidden && tb.h > 5, `→ opens the toggle in place first — a build step, same slide (${s.count}, body ${Math.round(tb?.h ?? 0)}px tall)`)
    await press(p, 'ArrowRight', 260)
    s = await state(p)
    ok(s.count === `5 / ${SECTIONS}` && /After the rule/.test(s.text) && !/Details/.test(s.text), `…then on: the rule's untitled slide, the divider itself not drawn (${s.count})`)
    await press(p, 'ArrowLeft', 260)
    s = await state(p); tb = await bodyHidden()
    ok(s.count === `4 / ${SECTIONS}` && tb && !tb.hidden, `← goes back, and arriving backwards the toggle is open (${s.count})`)

    console.log('\na section too long for one slide\n')
    await press(p, 'End', 300)
    s = await state(p)
    ok(s.count === `${SECTIONS} / ${SECTIONS}` && /Line 1 of/.test(s.text), `End jumps to the last slide (${s.count})`)
    ok(s.scale >= 0.6 && s.scale < 1, `it is scaled down to fit, never under the floor (scale ${s.scale})`)
    const reach = await p.evaluate(() => {
      const body = document.querySelector('.sp-pres-body')
      const last = [...document.querySelectorAll('.sp-pres-frame .sp-b-p')].pop()
      body.scrollTop = body.scrollHeight
      const br = body.getBoundingClientRect(), lr = last.getBoundingClientRect()
      return { scrolls: body.scrollHeight > body.clientHeight, lastIn: lr.bottom <= br.bottom + 1 && lr.top >= br.top - 1, text: last.textContent.split(' of ')[0] }
    })
    ok(s.scroll && reach.scrolls && reach.lastIn && reach.text === 'Line 46', `past the floor it SCROLLS: the last line can be brought into the slide (${JSON.stringify(reach)})`)
    await press(p, 'Home', 260)
    ok((await state(p)).count === `1 / ${SECTIONS}`, 'Home jumps to the first')
    await press(p, 'Digit3', 60); await press(p, 'Enter', 260)
    ok((await state(p)).count === `3 / ${SECTIONS}`, 'typing 3 then ↵ jumps to slide 3')
    const fitAgenda = await state(p)
    ok(fitAgenda.scale === 1 && fitAgenda.fitRect.y + fitAgenda.fitRect.h <= fitAgenda.stage.y + fitAgenda.stage.h, `a short section sits at full size, inside the slide (scale ${fitAgenda.scale})`)

  }
  console.log('\nthe presenter\'s tools\n')
  await press(p, 'KeyL', 150)
  const laserAt = async (x, y) => {
    await p.mouse.move(x, y, { steps: 3 })
    await p.waitForTimeout(80)
    return p.evaluate(() => {
      const d = document.querySelector('.sp-pres-laser')
      const r = d.getBoundingClientRect()
      return { cx: r.x + r.width / 2, cy: r.y + r.height / 2, on: d.classList.contains('sp-on'), op: Number(getComputedStyle(d).opacity) }
    })
  }
  let l1 = await laserAt(300, 220)
  let l2 = await laserAt(820, 510)
  ok(l1.on && Math.abs(l1.cx - 300) <= 1 && Math.abs(l1.cy - 220) <= 1, `L: the laser sits on the pointer (${l1.cx.toFixed(1)}, ${l1.cy.toFixed(1)} for 300, 220)`)
  ok(l2.on && Math.abs(l2.cx - 820) <= 1 && Math.abs(l2.cy - 510) <= 1, `…and follows it (${l2.cx.toFixed(1)}, ${l2.cy.toFixed(1)} for 820, 510)`)
  const cursor = await p.evaluate(() => getComputedStyle(document.querySelector('.sp-pres-frame')).cursor)
  ok(cursor === 'none', `the pointer itself is hidden while the laser is on (${cursor})`)
  await press(p, 'KeyL', 200)
  const l3 = await p.evaluate(() => document.querySelector('.sp-pres-laser').classList.contains('sp-on'))
  ok(!l3, 'L again: the laser goes')
  if (FULL) {
    await press(p, 'KeyT', 1200)
    const tm = await p.evaluate(() => { const e = document.querySelector('.sp-pres-timer'); const r = e.getBoundingClientRect(); return { text: e.textContent, w: r.width } })
    ok(/^\d\d:\d\d$/.test(tm.text) && tm.w > 0, `T: the elapsed time is on screen (${tm.text})`)
    await press(p, 'KeyB', 100)
    const black = await p.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return { blank: !!e?.classList.contains('sp-pres-blank'), bg: getComputedStyle(e).backgroundColor } }, [W / 2, H / 2])
    ok(black.blank && black.bg === 'rgb(0, 0, 0)', `B: the room goes black (${JSON.stringify(black)})`)
    await press(p, 'ArrowRight', 200)
    const after = await p.evaluate(() => ({ hidden: document.querySelector('.sp-pres-blank').hidden, count: document.querySelector('.sp-pres-count').textContent }))
    ok(after.hidden && after.count === `3 / ${SECTIONS}`, `→ brings the slide back without moving on (${after.count})`)
    await press(p, 'KeyW', 100)
    const white = await p.evaluate(([x, y]) => getComputedStyle(document.elementFromPoint(x, y)).backgroundColor, [W / 2, H / 2])
    ok(white === 'rgb(255, 255, 255)', `W: the room goes white (${white})`)
    await press(p, 'KeyW', 100)

    // the HUD: up while the pointer moves, gone when it is still
    await p.mouse.move(640, 300)
    await p.waitForTimeout(350)
    const hudUp = await p.evaluate(() => ({ hud: Number(getComputedStyle(document.querySelector('.sp-pres-hud')).opacity), bar: Number(getComputedStyle(document.querySelector('.sp-pres-progress')).opacity) }))
    await p.waitForTimeout(3000)
    const hudDown = await p.evaluate(() => ({ hud: Number(getComputedStyle(document.querySelector('.sp-pres-hud')).opacity), bar: Number(getComputedStyle(document.querySelector('.sp-pres-progress')).opacity) }))
    ok(hudUp.hud === 1 && hudUp.bar === 1 && hudDown.hud === 0 && hudDown.bar === 0, `the counter and progress bar show on a move and leave when the pointer is still (${JSON.stringify(hudUp)} → ${JSON.stringify(hudDown)})`)

    // a leftward swipe (synthesized TouchEvents: Playwright's touchscreen taps only)
    const swiped = await p.evaluate(() => {
      const o = document.querySelector('.sp-pres')
      const t = (x) => new Touch({ identifier: 1, target: o, clientX: x, clientY: 400 })
      o.dispatchEvent(new TouchEvent('touchstart', { touches: [t(900)], changedTouches: [t(900)], bubbles: true }))
      o.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [t(600)], bubbles: true }))
      return document.querySelector('.sp-pres-count').textContent
    })
    ok(swiped === `4 / ${SECTIONS}`, `a leftward swipe advances (${swiped})`)

  }
  console.log('\nthe way out\n')
  await press(p, 'Escape', 400)
  const outA = await p.evaluate(() => ({ gone: !document.querySelector('.sp-pres'), top: document.querySelector('.sp-main').scrollTop, fs: !!document.fullscreenElement, inert: document.getElementById('app')?.inert }))
  ok(outA.gone && !outA.fs && outA.inert === false, 'Esc ends the show (and fullscreen with it), and the app is live again')
  ok(Math.abs(outA.top - scrolled) <= 2, `the page is back at the same scroll position (${outA.top}px, was ${scrolled}px)`)
  const docAfter = await p.evaluate(() => JSON.stringify(window.bento.doc))
  const dirty = await p.evaluate(() => !!document.querySelector('.sp-dirty.sp-on'))
  ok(docAfter === docBefore && !dirty, 'the document is byte-identical and not dirty: presenting writes nothing')

  if (FULL) {
    console.log('\nthe other ways in\n')
    const pill = await p.evaluate(() => {
      const b = document.querySelector('.sp-presentfab'), r = b.getBoundingClientRect(), rr = document.querySelector('.sp-readfab').getBoundingClientRect()
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return { w: r.width, gap: rr.left - r.right, sameRow: Math.abs(r.bottom - rr.bottom) <= 1, topmost: b.contains(top), label: b.textContent.trim() }
    })
    ok(pill.w > 0 && pill.topmost && pill.sameRow && pill.gap >= 6 && pill.gap <= 10, `a Present pill sits beside Reading view, not under it (${JSON.stringify(pill)})`)
    await p.click('.sp-presentfab')
    await p.waitForTimeout(300)
    ok((await state(p))?.count === `1 / ${SECTIONS}`, 'the pill starts the show')
    await press(p, 'Escape', 300)
    await p.click('.sp-treelink[href="#p/p-other"] .sp-rowmore')
    await p.waitForTimeout(150)
    const row = p.locator('.sp-mn-anchored .bkm-item', { hasText: /^Present/ }).last()
    ok(await row.count() === 1, 'the page ⋯ menu has a Present row')
    await row.click()
    await p.waitForTimeout(300)
    s = await state(p)
    ok(s?.title === 'Second page' && s.count === '1 / 2', `…which presents THAT page (${s?.title}, ${s?.count})`)
    await press(p, 'Escape', 300)
    ok(await p.evaluate(() => document.querySelector('.sp-page .sp-title')?.textContent) === 'Second page', 'and Esc lands on it')
    // an untitled page with only an empty heading: ONE slide, under the
    // app's word for an untitled page — never a blank slide
    await p.evaluate(() => { location.hash = '#p/p-blank' })
    await p.waitForTimeout(200)
    await press(p, 'Control+Alt+KeyP', 300)
    s = await state(p)
    ok(s?.count === '1 / 1' && s.title === 'Untitled' && s.titleRect?.w > 0, `an untitled page presents under "Untitled", and its empty heading makes no blank slide (${s?.count}, ${JSON.stringify(s?.title)})`)
    await press(p, 'Escape', 300)
    await p.evaluate(() => { location.hash = '#p/p-talk' })
    await p.waitForTimeout(200)

    console.log('\nfollow-me, two tabs of one live space\n')
    {
      const { p: q } = await open('/space.html', { __ctx: ctxA })
      await p.bringToFront()
      await press(p, 'Control+Alt+KeyP', 300)
      await q.waitForSelector('.sp-pres-invite', { timeout: 8000 }).catch(() => {})
      const inv = await q.evaluate(() => document.querySelector('.sp-pres-invite')?.textContent ?? null)
      ok(!!inv && /is presenting/.test(inv) && /Follow presenter/.test(inv), `the second tab is offered "Follow presenter" (${inv})`)
      if (inv) {
        await q.click('.sp-pres-invite-go')
        await q.waitForTimeout(300)
        let f = await state(q)
        ok(f?.count === `1 / ${SECTIONS}` && f.title === 'Quarterly talk', `following: the same page, the same slide (${f?.count})`)
        await press(p, 'ArrowRight', 60); await press(p, 'ArrowRight', 60)
        await q.waitForFunction((want) => document.querySelector('.sp-pres-count')?.textContent === want, `3 / ${SECTIONS}`, { timeout: 7000 }).catch(() => {})
        f = await state(q)
        ok(f?.count === `3 / ${SECTIONS}` && /Agenda/.test(f.text), `the follower moves when the presenter does (${f?.count})`)
        const chip = await q.evaluate(() => document.querySelector('.sp-pres-chip')?.textContent)
        ok(/^Following /.test(chip ?? ''), `and says whom it follows (${chip})`)
        // BUILD STEPS TRAVEL: the presenter goes on to Details and opens its
        // toggle with →; the follower sees it open, not the slide folded
        const qToggle = () => q.evaluate(() => {
          const b = document.querySelector('.sp-pres-frame .sp-toggle-body')
          return b ? { hidden: b.hidden, h: Math.round(b.getBoundingClientRect().height) } : null
        })
        await press(p, 'ArrowRight', 60)
        await q.waitForFunction((want) => document.querySelector('.sp-pres-count')?.textContent === want, `4 / ${SECTIONS}`, { timeout: 7000 }).catch(() => {})
        const folded = await qToggle()
        await press(p, 'ArrowRight', 60)
        await q.waitForFunction(() => document.querySelector('.sp-pres-frame .sp-toggle-body')?.hidden === false, null, { timeout: 7000 }).catch(() => {})
        const opened = await qToggle()
        f = await state(q)
        ok(f?.count === `4 / ${SECTIONS}` && folded?.hidden === true && opened && !opened.hidden && opened.h > 5,
          `the presenter's build step reaches the follower: its toggle opens there too, same slide (${f?.count}, ${JSON.stringify(folded)} → ${JSON.stringify(opened)})`)
        // a key of the follower's own detaches it: the presenter moves on
        // without it, and the chip offers the way back
        await press(q, 'ArrowRight', 150)
        await press(p, 'ArrowRight', 60); await press(p, 'ArrowRight', 60)
        await p.waitForTimeout(1500)
        f = await state(q)
        const back = await q.evaluate(() => document.querySelector('.sp-pres-chip')?.textContent)
        ok(f?.count === `5 / ${SECTIONS}` && back === 'Follow presenter', `a key of the viewer's own detaches it: it stays on its slide (${f?.count}) and offers "${back}"`)
        // the HUD is up while the pointer moves (it leaves when still)
        await q.mouse.move(500, 300, { steps: 2 }); await q.waitForTimeout(250)
        await q.click('.sp-pres-chip')
        await q.waitForFunction((want) => document.querySelector('.sp-pres-count')?.textContent === want, `6 / ${SECTIONS}`, { timeout: 3000 }).catch(() => {})
        ok((await state(q))?.count === `6 / ${SECTIONS}`, `the chip re-attaches it, to where the presenter is now (${(await state(q))?.count})`)
        await press(p, 'Escape', 100)
        await q.waitForFunction(() => !document.querySelector('.sp-pres'), null, { timeout: 7000 }).catch(() => {})
        ok(await q.evaluate(() => !document.querySelector('.sp-pres')), 'the presenter ends; the follower\'s show ends with it')

        // A VIEWER IS NOT A PRESENTER. A follower that looks around on its
        // own must not announce a show of its own: were it to, the presenter's
        // tab would be invited to follow its own audience once its show ends
        // (and every other follower offered a second presenter).
        await p.bringToFront()
        await press(p, 'Control+Alt+KeyP', 300)
        await q.waitForSelector('.sp-pres-invite', { timeout: 8000 }).catch(() => {})
        if (await q.$('.sp-pres-invite')) {
          await q.click('.sp-pres-invite-go')
          await q.waitForTimeout(300)
          await press(q, 'ArrowRight', 150)
          await press(q, 'ArrowRight', 150)
          await press(p, 'Escape', 100)
          await p.waitForTimeout(2000)
          const leak = await p.evaluate(() => document.querySelector('.sp-pres-invite')?.textContent ?? null)
          const stay = await q.evaluate(() => ({ up: !!document.querySelector('.sp-pres'), chip: document.querySelector('.sp-pres-chip')?.hidden }))
          ok(leak === null, `a follower browsing on its own announces nothing: the presenter's tab is not invited to follow it (${leak})`)
          ok(stay.up && stay.chip === true, `the browsing viewer keeps its show, with nothing left to re-follow (${JSON.stringify(stay)})`)
          await press(q, 'Escape', 150)
        } else ok(false, 'the second show is offered to the other tab too')
      }
      await q.close()
    }
    await ctxA.close()

    console.log('\na sealed reading copy, a German reader, reduced motion, dark\n')
    {
      const { ctx, p: r } = await open('/sealed.html', { reducedMotion: 'reduce', colorScheme: 'dark' }, () => { try { localStorage.setItem('bento-lang', 'de') } catch { /* */ } })
      const v = await r.evaluate(() => {
        const fab = document.querySelector('.sp-presentfab'), read = document.querySelector('.sp-readfab')
        return { sealed: !!document.querySelector('.sp-app.sp-sealed'), pill: fab?.getBoundingClientRect().width ?? 0, label: fab?.textContent.trim(), read: read ? read.getBoundingClientRect().width : 0 }
      })
      ok(v.sealed && v.pill > 0 && v.read === 0, `a sealed copy has no Reading view pill, and still a Present pill (${JSON.stringify(v)})`)
      ok(v.label === catalog('de', 'Present'), `German: the pill says the catalog's "${catalog('de', 'Present')}" (${v.label})`)
      await press(r, 'Control+Alt+KeyP', 300)
      await press(r, 'ArrowRight', 250)
      const d = await r.evaluate(() => {
        const f = document.querySelector('.sp-pres-frame')
        const rgb = getComputedStyle(f).backgroundColor.match(/\d+/g).map(Number)
        return { count: document.querySelector('.sp-pres-count')?.textContent, anim: getComputedStyle(f).animationName, lum: (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255, aria: document.querySelector('.sp-pres-hud button')?.getAttribute('aria-label') }
      })
      ok(d.count === `2 / ${SECTIONS}`, `the sealed copy presents (${d.count})`)
      ok(d.anim === 'none', `reduced motion: no fade between slides (${d.anim})`)
      ok(d.lum < 0.3, `dark: the slide is drawn on the dark page colour (luminance ${d.lum.toFixed(2)})`)
      ok(d.aria === catalog('de', 'Previous slide'), `German: the controls speak German (${d.aria})`)
      await press(r, 'Escape', 200)
      await ctx.close()
    }
  }
  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
} finally {
  await browser.close()
  server.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
