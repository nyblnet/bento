// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Live peer presence in the grid, between TWO REAL dash pages.
//
//   npm run build:single --prefix dash && node scripts/test-dash-presence-browser.mjs
//
// NO FAKE SESSION. Both pages open the same saved workbook (same docId) in one
// browser context, so the session's own same-machine transport — the
// BroadcastChannel every dash window joins (sync/session.ts) — connects them
// exactly as two windows on one computer are connected. The online relay is a
// different TRANSPORT for the same frames; nothing here depends on it.
//
// WHAT IT PROVES, each row against the rendered geometry (getBoundingClientRect)
// rather than any style this code wrote:
//   1. B's dataset cursor is ringed in A over THE SAME CELL, and B's name flag
//      rides on it — then B SORTS its own view and selects a record: A, unsorted,
//      rings that RECORD (rid + column id), not B's screen position;
//   2. a B range on the spreadsheet is outlined in A over exactly that range;
//   3. the overlay survives A scrolling away and back (the virtualised rows are
//      rebuilt; the layer is re-attached) — and B moving does NOT repaint A's
//      grid (no sizer rebuild per peer move: no repaint storm);
//   4. A's sheet tab for B's sheet carries B's dot; A's avatar strip shows B;
//   5. click-to-follow: A clicks B's avatar and lands on B's sheet AND cell,
//      keeps tracking B as B moves, and stops at A's own click — and the
//      avatar is updated IN PLACE as B moves, so its focus and a click whose
//      mousedown and mouseup straddle a peer frame both survive;
//   6. presence never touches the document: A's and B's workbooks serialize
//      identically before and after all of the above;
//   7. a HOSTILE peer frame (markup in the name, CSS in the colour, out-of-range
//      and non-numeric selection) draws text, a safe colour, and no box.
// DASH_SHELL=<path> runs it against another build (the fails-on-old-code check).
import { NO_NET } from './lib/dash-no-net.mjs'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = process.env.DASH_SHELL
  ? new URL(`file://${process.env.DASH_SHELL}`).href
  : new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href

const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: NO_NET })
const errors = []
const dir = mkdtempSync(join(tmpdir(), 'dash-presence-'))

// Each page reports its own name: the two share one localStorage (one context,
// which is what puts them on one BroadcastChannel), so the name is overridden
// per page before the app reads it.
const named = async (ctx, url, name) => {
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`))
  await page.addInitScript((n) => {
    const get = Storage.prototype.getItem
    Storage.prototype.getItem = function (k) { return k === 'bento-author' ? n : get.call(this, k) }
  }, name)
  await page.goto(url)
  await page.waitForSelector('.dg-sizer .dg-row[data-rid] .dg-cell[data-col]')
  return page
}
const box = (page, sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })
const near = (a, b, tol = 3) => Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol && Math.abs(a.w - b.w) <= tol && Math.abs(a.h - b.h) <= tol
const fmt = (r) => r ? `${r.x.toFixed(0)},${r.y.toFixed(0)} ${r.w.toFixed(0)}×${r.h.toFixed(0)}` : 'none'
async function clickAt(page, sel, mods = []) {
  // the two pages share a window: a click goes to the page in front
  await page.bringToFront()
  const r = await box(page, sel)
  for (const m of mods) await page.keyboard.down(m)
  await page.mouse.click(r.x + r.w / 2, r.y + r.h / 2)
  for (const m of mods) await page.keyboard.up(m)
}
/** wait until A's ring for `actor` sits over `sel` (or time out and report what is there) */
async function ringOver(page, actor, sel, part = 'cur') {
  let got = null, want = null
  await page.bringToFront() // a background page is not laid out on time
  for (let i = 0; i < 40; i++) {
    want = await box(page, sel).catch(() => null)
    got = await page.$eval(`.dx-peer-layer .dx-peer-${part}[data-actor="${actor}"]`, (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } }).catch(() => null)
    if (got && want && near(got, want)) return { hit: true, got, want }
    await page.waitForTimeout(50)
  }
  return { hit: false, got, want }
}
const docJson = (page) => page.evaluate(() => JSON.stringify(window.bento.doc))

try {
  // ---- one saved workbook, opened twice ------------------------------------
  const ctx0 = await browser.newContext()
  const p0 = await ctx0.newPage()
  await p0.goto(SHELL)
  await p0.waitForSelector('.dg-cell')
  const saved = await p0.evaluate(() => window.bento.serialize())
  await ctx0.close()
  const file = join(dir, 'Shared.bento.html')
  writeFileSync(file, saved)
  const url = new URL(`file://${file}`).href

  const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } })
  const A = await named(ctx, url, 'Ana')
  const B = await named(ctx, url, 'Bea')
  let bActor = null
  for (let i = 0; i < 60 && !bActor; i++) {
    bActor = await A.evaluate(() => window.__sync.peers().find((p) => p.name === 'Bea')?.actor ?? null)
    if (!bActor) await A.waitForTimeout(50)
  }
  ok(!!bActor, `control: A sees B as a peer over the same-machine channel (${bActor})`)
  // let the join handshake (hello, need, catch-up) settle before anybody moves
  await A.waitForTimeout(800)
  const docA0 = await docJson(A), docB0 = await docJson(B)

  // ---- 1. a dataset cursor, by record ---------------------------------------
  console.log('\n1. a dataset cursor lands on the same record')
  const cell = (rid, col) => `.dg-sizer .dg-row[data-rid="${rid}"] .dg-cell[data-col="${col}"]`
  const cols = await B.evaluate(() => window.bento.doc.sheets[0].columns.map((c) => c.id))
  const colX = cols[2]
  await clickAt(B, cell(4, colX))
  const bCur = await B.$eval('.dg-sizer .dg-cell.dg-cursor', (e) => `${e.closest('.dg-row').dataset.rid}/${e.dataset.col}`).catch(() => null)
  ok(bCur === `4/${colX}`, `control: B's own cursor is on rid 4 / ${colX} (${bCur})`)
  const r1 = await ringOver(A, bActor, cell(4, colX))
  ok(r1.hit, `B's cursor (rid 4, ${colX}) is ringed over the same cell in A — ring ${fmt(r1.got)}, cell ${fmt(r1.want)}`)
  // Found and measured in ONE step: every presence frame redraws the overlay,
  // and an element found just before a redraw measures 0 wide just after it.
  const flag = await A.evaluate((sel) => {
    const e = document.querySelector(sel)
    return e && { text: e.textContent, w: e.getBoundingClientRect().width }
  }, `.dx-peer-cur[data-actor="${bActor}"] .dx-peer-flag`)
  ok(flag?.text === 'Bea' && flag.w > 10, `the ring carries B's name flag, rendered (${JSON.stringify(flag)})`)
  const colour = await A.$eval(`.dx-peer-cur[data-actor="${bActor}"]`, (e) => getComputedStyle(e).borderTopColor).catch(() => '')
  ok(/^rgb/.test(colour) && colour !== 'rgb(136, 136, 136)', `…in B's own colour (${colour})`)

  // B sorts its OWN view by the first text column, descending, then selects a record
  const sortCol = cols[0]
  await clickAt(B, `.dg-filter[data-filter="${sortCol}"]`)
  await clickAt(B, '.dx-pop button[data-a="desc"]')
  await B.keyboard.press('Escape')
  await B.waitForTimeout(100)
  const bRow0 = await B.$eval('.dg-sizer .dg-row[data-row="0"]', (e) => Number(e.dataset.rid))
  const aRow0 = await A.$eval('.dg-sizer .dg-row[data-row="0"]', (e) => Number(e.dataset.rid))
  ok(bRow0 !== aRow0, `control: B's sort put a different record on its top row (B rid ${bRow0}, A rid ${aRow0})`)
  await clickAt(B, `.dg-sizer .dg-row[data-row="0"] .dg-cell[data-col="${colX}"]`)
  const r1b = await ringOver(A, bActor, cell(bRow0, colX))
  ok(r1b.hit, `A (unsorted) rings B's RECORD rid ${bRow0}, not B's screen row 1 — ring ${fmt(r1b.got)}, cell ${fmt(r1b.want)}`)

  // ---- 3. scroll survival, and no repaint storm -----------------------------
  console.log('\n3. the overlay survives scrolling; a peer moving does not repaint the grid')
  await A.$eval('.dg-scroll', (e) => { e.scrollTop = 4000 })
  await A.waitForTimeout(120)
  await A.$eval('.dg-scroll', (e) => { e.scrollTop = 0 })
  await A.waitForTimeout(120)
  const r3 = await ringOver(A, bActor, cell(bRow0, colX))
  ok(r3.hit, `after A scrolls away and back, B's ring is still over the cell — ${fmt(r3.got)}`)
  await A.evaluate(() => {
    window.__sizerRebuilds = 0
    new MutationObserver((ms) => { for (const m of ms) if ([...m.addedNodes].some((n) => n.classList?.contains('dg-row'))) window.__sizerRebuilds++ })
      .observe(document.querySelector('.dg-sizer'), { childList: true })
  })
  await B.bringToFront()
  for (let i = 0; i < 4; i++) { await B.keyboard.press('ArrowDown'); await B.waitForTimeout(30) }
  await A.waitForTimeout(250)
  const rebuilds = await A.evaluate(() => window.__sizerRebuilds)
  ok(rebuilds === 0, `B moving 4 cells rebuilt A's rows ${rebuilds} times (want 0)`)
  const bNow = await B.$eval('.dg-sizer .dg-row .dg-cell.dg-cursor', (e) => Number(e.closest('.dg-row').dataset.rid))
  const r3b = await ringOver(A, bActor, cell(bNow, colX))
  ok(bNow !== bRow0 && r3b.hit, `…while B's ring DID move, onto B's new record rid ${bNow} — ring ${fmt(r3b.got)}, cell ${fmt(r3b.want)}`)

  // ---- 2. a spreadsheet range -----------------------------------------------
  console.log('\n2. a spreadsheet range is outlined over exactly that range')
  await clickAt(A, '.dx-tab[data-sheet="sheet-scratch"]')
  await clickAt(B, '.dx-tab[data-sheet="sheet-scratch"]')
  await B.waitForSelector('.dg-cell[data-key="B2"]')
  await clickAt(B, '.dg-cell[data-key="B2"]')
  await clickAt(B, '.dg-cell[data-key="D5"]', ['Shift'])
  await A.waitForSelector('.dg-cell[data-key="D5"]')
  const want2 = await A.evaluate(() => {
    const a = document.querySelector('.dg-cell[data-key="B2"]').getBoundingClientRect()
    const b = document.querySelector('.dg-cell[data-key="D5"]').getBoundingClientRect()
    return { x: a.left, y: a.top, w: b.right - a.left, h: b.bottom - a.top }
  })
  let got2 = null
  for (let i = 0; i < 40; i++) {
    got2 = await A.$eval(`.dx-peer-box[data-actor="${bActor}"]`, (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } }).catch(() => null)
    if (got2 && near(got2, want2)) break
    await A.waitForTimeout(50)
  }
  ok(!!got2 && near(got2, want2), `B's B2:D5 is outlined over B2:D5 in A — box ${fmt(got2)}, cells ${fmt(want2)}`)
  const r2c = await ringOver(A, bActor, '.dg-cell[data-key="B2"]')
  ok(r2c.hit, `…with B's cursor ringed on B2 — ${fmt(r2c.got)}`)

  // ---- 4. tabs and avatars --------------------------------------------------
  console.log('\n4. who is where: tab dots and the avatar strip')
  await clickAt(A, '.dx-tab[data-sheet="sheet-pipeline"]')
  await A.waitForTimeout(150)
  const dots = await A.evaluate(() => Object.fromEntries([...document.querySelectorAll('.dx-tab[data-sheet]')]
    .map((t) => [t.dataset.sheet, t.querySelectorAll('.dx-tab-peer').length])))
  ok(dots['sheet-scratch'] === 1 && dots['sheet-pipeline'] === 0, `B's dot is on the Scratch tab only (${JSON.stringify(dots)})`)
  const dotBox = await box(A, '.dx-tab[data-sheet="sheet-scratch"] .dx-tab-peer').catch(() => null)
  ok(!!dotBox && dotBox.w >= 5 && dotBox.h >= 5, `…and it is drawn (${fmt(dotBox)})`)
  const av = await A.$$eval('.dx-peers .dx-peer-av', (els) => els.map((e) => ({ actor: e.dataset.actor, text: e.textContent, w: e.getBoundingClientRect().width })))
  ok(av.length === 1 && av[0].actor === bActor && av[0].text === 'B' && av[0].w > 10, `A's avatar strip shows B (${JSON.stringify(av)})`)

  // ---- 5. follow ------------------------------------------------------------
  console.log('\n5. click-to-follow')
  ok(await A.evaluate(() => document.querySelector('.dg-sizer .dg-cell[data-key]') === null), 'control: A is on the dataset, not B\'s sheet')
  await clickAt(A, `.dx-peer-av[data-actor="${bActor}"]`)
  await A.waitForSelector('.dg-cell[data-key="B2"]', { timeout: 2000 }).catch(() => {})
  const fRef = await A.evaluate(() => document.querySelector('.dg-cell.dg-cursor')?.dataset.key ?? null)
  ok(fRef === 'B2', `following jumps A to B's sheet and B's cell (A's cursor ${fRef})`)
  ok(await A.$eval('.dg-scroll', (e) => e.classList.contains('dx-following')), 'the grid wears the follow cue')
  await clickAt(B, '.dg-cell[data-key="F9"]')
  let tracked = null
  for (let i = 0; i < 40 && tracked !== 'F9'; i++) { await A.waitForTimeout(50); tracked = await A.evaluate(() => document.querySelector('.dg-cell.dg-cursor')?.dataset.key ?? null) }
  ok(tracked === 'F9', `A keeps tracking B as B moves (A's cursor ${tracked})`)
  await clickAt(A, '.dg-cell[data-key="A1"]')
  ok(!(await A.$eval('.dg-scroll', (e) => e.classList.contains('dx-following'))), 'A clicking a cell of its own stops following')
  await clickAt(B, '.dg-cell[data-key="C3"]')
  await A.waitForTimeout(400)
  const after = await A.evaluate(() => document.querySelector('.dg-cell.dg-cursor')?.dataset.key ?? null)
  ok(after === 'A1', `…and B's next move no longer moves A (A's cursor ${after})`)

  // ---- 5b. the avatar survives the peer moving -------------------------------
  // The session announces on every heartbeat and every (throttled) peer move.
  // An avatar strip rebuilt per announcement drops keyboard focus and loses a
  // click whose mouseup lands on a new node — click-to-follow failing exactly
  // while the person you want to follow is moving.
  console.log('\n5b. the avatar is stable while its peer moves')
  const ringAt = () => A.$eval(`.dx-peer-cur[data-actor="${bActor}"]`, (e) => { const r = e.getBoundingClientRect(); return `${r.left},${r.top}` }).catch(() => '')
  /** B moves one cell; resolves once A has drawn the move (the frame arrived) */
  const bMoves = async (key) => {
    const before = await ringAt()
    await B.keyboard.press(key)
    for (let i = 0; i < 40; i++) { if (await ringAt() !== before) return true; await A.waitForTimeout(50) }
    return false
  }
  await A.bringToFront()
  await A.evaluate((actor) => { window.__avNode = document.querySelector(`.dx-peer-av[data-actor="${actor}"]`) }, bActor)
  await A.focus(`.dx-peer-av[data-actor="${bActor}"]`)
  const moved1 = await bMoves('ArrowDown')
  ok(moved1, 'control: A drew B\'s move (a peer frame arrived)')
  const kept = await A.evaluate((actor) => ({
    same: window.__avNode === document.querySelector(`.dx-peer-av[data-actor="${actor}"]`),
    focus: document.activeElement?.classList.contains('dx-peer-av') && document.activeElement.dataset.actor === actor,
  }), bActor)
  ok(kept.same, 'B\'s avatar is the SAME node after B moved (updated in place, not rebuilt)')
  ok(kept.focus, 'keyboard focus on B\'s avatar survives B moving')
  const avR = await box(A, `.dx-peer-av[data-actor="${bActor}"]`)
  await A.mouse.move(avR.x + avR.w / 2, avR.y + avR.h / 2)
  await A.mouse.down()
  const moved2 = await bMoves('ArrowRight')
  await A.mouse.up()
  ok(moved2, 'control: a peer frame arrived between A\'s mousedown and mouseup')
  const fol = await A.evaluate(() => document.querySelector('.dg-scroll')?.classList.contains('dx-following') ?? false)
  ok(fol, 'a click on the avatar while B is moving still starts following')
  await clickAt(A, '.dg-cell[data-key="A1"]')

  // ---- 6. never the document ------------------------------------------------
  console.log('\n6. presence is not in the document')
  // the sort (B) and the sheet switches are view state too; nothing was edited
  ok(await docJson(A) === docA0, 'A\'s workbook is byte-identical after all of the above')
  ok(await docJson(B) === docB0, 'B\'s workbook is byte-identical after all of the above')
  const dirty = await A.evaluate(() => window.__sync.state.vv)
  ok(Object.keys(dirty).length === 0 || Object.values(dirty).every((n) => n === 0), `no CRDT op was minted (vv ${JSON.stringify(dirty)})`)

  // ---- 7. a hostile peer ----------------------------------------------------
  console.log('\n7. a hostile peer frame')
  await A.evaluate(() => {
    const doc = window.bento.doc
    const ch = new BroadcastChannel(`bento-sync-${doc.docId}`)
    const pv = window.__sync.state.toJSON().v
    ch.postMessage({
      t: 'p', a: 'evil01', pv,
      p: {
        name: '<img src=x onerror="window.__pwned=1">' + 'x'.repeat(500),
        color: 'red;background:url(https://evil.example/x)',
        sheet: 'sheet-scratch',
        sel: { k: 'cv', r: 1e12, c: -4, r0: NaN, c0: 0, r1: 'B', c1: 0 },
      },
    })
    ch.postMessage({ t: 'p', a: 'evil02', pv, p: { name: 'Eve', color: '#00ff00', sheet: 'sheet-scratch', sel: { k: 'cv', r: 2, c: 2, r0: 2, c0: 2, r1: 2, c1: 2 } } })
    ch.postMessage({ t: 'p', a: '<b>', pv, p: { name: 'bad actor id' } })
    ch.postMessage({ t: 'p', a: 'evil03', pv, p: 'not an object' })
    ch.close()
  })
  await A.waitForTimeout(300)
  const evil = await A.evaluate(() => {
    const p = window.__sync.peers().find((x) => x.actor === 'evil01')
    return {
      pwned: window.__pwned ?? 0,
      img: document.querySelectorAll('.dx-peers img, .dx-peer-layer img, .dx-tabs img').length,
      peer: p ? { nameLen: [...p.name].length, color: p.color, sel: p.sel ?? null } : null,
      evilBox: !!document.querySelector('.dx-peer-layer [data-actor="evil01"]'),
      eveBox: !!document.querySelector('.dx-peer-layer .dx-peer-cur[data-actor="evil02"]'),
      ids: window.__sync.peers().map((x) => x.actor),
      avText: document.querySelector('.dx-peer-av[data-actor="evil01"]')?.getAttribute('aria-label') ?? '',
    }
  })
  ok(evil.pwned === 0 && evil.img === 0, `markup in a name is text, never an element (pwned ${evil.pwned}, img ${evil.img})`)
  ok(evil.peer && evil.peer.nameLen <= 48, `the name is bounded (${evil.peer?.nameLen} characters)`)
  ok(evil.peer && /^#[0-9A-Fa-f]{6}$/.test(evil.peer.color), `a CSS-injection colour is replaced by a hex one (${evil.peer?.color})`)
  ok(evil.peer && evil.peer.sel === null && !evil.evilBox, 'an out-of-range / non-numeric selection is dropped: no box drawn')
  ok(evil.eveBox, 'control: a well-formed peer on the same sheet IS drawn')
  ok(!evil.ids.includes('<b>') && !evil.ids.includes('evil03'), `a bad sender id and a non-object presence are refused (${evil.ids.join(', ')})`)

  ok(errors.length === 0, `no page errors (${errors.join(' | ') || 'none'})`)
  await ctx.close()
} catch (e) {
  failures++
  console.log(`  FAIL  threw: ${e.stack || e}`)
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
console.log(`\ndash presence (browser): ${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
