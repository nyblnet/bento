// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Slide status and assignee, driven in the packaged editor.
//
//   npm run build:single --prefix slides && node scripts/test-slides-status-browser.mjs
//   SHOT_DIR=/some/dir … also writes screenshots of the chips, the menu and the dialog
//
// WHAT THIS PROVES, in dist-single/Bento_Slides.bento.html:
//   1. right-click a thumbnail ▸ In review sets the status; a chip appears on
//      THAT thumbnail, bottom-left, measured inside it and clear of the
//      comment badge, labelled In review;
//   2. on a sidebar multi-selection one menu pick sets every slide, and ONE
//      undo takes all of it back (the doc equals the snapshot, `modified` aside);
//   3. picking the value the slides already have adds no undo step;
//   4. Assign slide… offers the deck's author, applies a typed name on Enter —
//      markup in it stays text (no element, no script) — and Unassign clears it;
//   5. ⌘K lists Set slide status… and running it opens the status menu;
//   6. a status a newer build wrote ('blocked') is kept through load and save
//      and shown as its own word, neutrally;
//   7. the show never shows it: no chip, no label in the presentation;
//   8. a status arriving by a live-sync op re-labels the chip and is not an
//      undo step of this copy (undo takes back the local step before it);
//   9. a read-only copy shows the chips but offers no menu;
//  10. hostile STORED values (a crafted file): bidi overrides never reach the
//      chip or its tooltip, a huge status word cannot hide the assignee, the
//      '·' stays between label and an opposite-direction name (measured), a
//      non-string owner is no name in the dialog, and Apply on the untouched
//      field keeps a stored name longer than the dialog's cap;
//  11. the bytes of saved present-only, audience and template files: what each
//      leaves out of a slide (status, assignee, comments, notes) is in no slide,
//      variant, layout or embedded deck, what it keeps is there, and the open
//      deck keeps everything.
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const shell = readFileSync(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url), 'utf8')
const dir = mkdtempSync(join(tmpdir(), 'bento-status-'))
const shots = process.env.SHOT_DIR
if (shots) mkdirSync(shots, { recursive: true })

const slide = (id, extra = {}) => ({ id, background: '#ffffff', transition: 'none', notes: '', elements: [{ id: 't-' + id, type: 'text', x: 100, y: 100, w: 800, h: 120, html: `<p>Slide ${id}</p>` }], ...extra })
const deck = (over = {}) => ({
  format: 'bento/slides', version: 1, docId: 'status-rig', title: 'status', size: { width: 1280, height: 720 },
  meta: { author: 'Ana Autor' },
  theme: { background: '#ffffff', color: '#1E2A3A', accent: '#f7a600', fontFamily: 'system-ui' },
  slides: [
    slide('s0'),
    // an open comment: its badge owns the bottom-right corner
    slide('s1', { comments: [{ id: 'c1', x: 10, y: 10, author: 'Bo', text: 'hm', at: '2026-12-01T00:00:00Z' }] }),
    slide('s2'), slide('s3'), slide('s3a', { stateOf: 's3' }), slide('s4'),
  ],
  ...over,
})
const fileWith = (doc, name = 'deck') => {
  const open = '<script type="application/bento+json" id="bento-doc">', close = '</' + 'script>'
  const at = shell.indexOf(open) + open.length
  const file = join(dir, name + '.bento.html')
  writeFileSync(file, shell.slice(0, at) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(shell.indexOf(close, at)))
  return file
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const frame = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
async function open(file, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport })
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.addInitScript(() => { try { localStorage.setItem('bento-slideshow-started', '1'); localStorage.setItem('bento-lang', 'en') } catch {} })
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto('file://' + file)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-sidebar .ed-thumb'), null, { timeout: 20000 })
  await p.waitForTimeout(600)
  return { p, ctx, errors }
}
const thumbSel = (i) => `.ed-sidebar .ed-thumb[data-index="${i}"]`
/** a right-click as the browser sends it: a MouseEvent 'contextmenu' at the thumb's centre */
const rightClick = (p, i) => p.evaluate((sel) => {
  const el = document.querySelector(sel)
  const r = el.getBoundingClientRect()
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 2 }))
}, thumbSel(i))
const pick = async (p, cmd) => {
  await p.waitForSelector(`.ed-ctxmenu [data-cmd="${cmd}"]`, { timeout: 3000 })
  await p.click(`.ed-ctxmenu [data-cmd="${cmd}"]`)
  await frame(p)
}
const chip = (p, i) => p.evaluate((sel) => {
  const item = document.querySelector(sel)
  const c = item?.querySelector('.ed-thumb-status')
  if (!c) return null
  const r = c.getBoundingClientRect(), t = item.getBoundingClientRect()
  const b = item.querySelector('.ed-thumb-cmt')?.getBoundingClientRect()
  return {
    kind: c.dataset.status, label: c.querySelector('.ed-status-label')?.textContent ?? '', owner: c.querySelector('.ed-status-owner')?.textContent ?? '',
    title: c.title, imgs: c.querySelectorAll('img, script').length, html: c.innerHTML,
    r: { l: r.left, t: r.top, w: r.width, h: r.height, rr: r.right, b: r.bottom }, thumb: { l: t.left, t: t.top, w: t.width, h: t.height, rr: t.right, b: t.bottom },
    badge: b ? { l: b.left, t: b.top, rr: b.right, b: b.bottom } : null,
  }
}, thumbSel(i))
const strip = (d) => { const c = JSON.parse(JSON.stringify(d)); delete c.modified; return JSON.stringify(c) }
const docNow = (p) => p.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc)))
const shot = async (p, name, clip) => { if (shots) await p.screenshot({ path: join(shots, name + '.png'), ...(clip ? { clip } : {}) }) }
const sidebarClip = (p) => p.evaluate(() => { const r = document.querySelector('.ed-sidebar').getBoundingClientRect(); return { x: r.left, y: r.top, width: Math.min(r.width + 260, innerWidth), height: Math.min(r.height, 760) } })

try {
  for (const theme of ['light', 'dark']) {
    console.log(`\n— editor (${theme}) —\n`)
    const { p, ctx, errors } = await open(fileWith(deck()))
    await p.evaluate((th) => { document.documentElement.dataset.theme = th }, theme)

    // 1. one slide, from its menu
    await rightClick(p, 1)
    const rows = await p.evaluate(() => [...document.querySelectorAll('.ed-ctxmenu [data-cmd^="slide-status-"]')].map((b) => [b.dataset.cmd, b.getAttribute('aria-checked')]))
    ok(rows.map((r) => r[0]).join() === 'slide-status-none,slide-status-draft,slide-status-review,slide-status-done' && rows[0][1] === 'true',
      `the slide menu offers No status (checked), Draft, In review, Done (${rows.map((r) => r[0]).join(' ')})`)
    ok(!!(await p.$('.ed-ctxmenu [data-cmd="slide-assign"]')), 'and Assign slide…')
    if (theme === 'light') await shot(p, 'menu', await sidebarClip(p))
    await pick(p, 'slide-status-review')
    const st1 = await p.evaluate(() => window.bento.doc.slides[1].status)
    const c1 = await chip(p, 1)
    ok(st1 === 'review', `In review sets slides[1].status = 'review' (${st1})`)
    ok(!!c1 && c1.kind === 'review' && c1.label === 'In review', `a chip on thumb 1 reads In review (${c1?.label})`)
    const inside = c1 && c1.r.w > 0 && c1.r.h > 0 && c1.r.l >= c1.thumb.l && c1.r.rr <= c1.thumb.rr && c1.r.t >= c1.thumb.t && c1.r.b <= c1.thumb.b
    const bottomLeft = c1 && c1.r.l < c1.thumb.l + c1.thumb.w / 2 && c1.r.t > c1.thumb.t + c1.thumb.h / 2
    const clear = c1 && c1.badge && (c1.r.rr <= c1.badge.l || c1.r.b <= c1.badge.t)
    ok(inside && bottomLeft, `measured: the chip sits inside its thumbnail, bottom-left (${c1 && Math.round(c1.r.w)}×${c1 && Math.round(c1.r.h)} at ${c1 && Math.round(c1.r.l - c1.thumb.l)},${c1 && Math.round(c1.r.t - c1.thumb.t)})`)
    ok(!!clear, 'measured: it does not overlap the comment badge')
    ok(!(await p.$(thumbSel(0) + ' .ed-thumb-status')) && !(await p.$(thumbSel(2) + ' .ed-thumb-status')), 'no chip on slides without a status')
    ok(c1 && /In review/.test(c1.title), `the chip says what it is (title "${c1?.title}")`)
    await p.click(thumbSel(1) + ' .ed-thumb-status')
    await frame(p)
    const viaChip = await p.evaluate(() => document.querySelector('.ed-ctxmenu [data-cmd="slide-status-review"]')?.getAttribute('aria-checked'))
    ok(viaChip === 'true', 'clicking the chip opens the status menu for its slide')
    await p.keyboard.press('Escape')

    // 2. a multi-selection, one pick, one undo
    const before = strip(await docNow(p))
    await p.click(thumbSel(2))
    await p.click(thumbSel(3), { modifiers: ['ControlOrMeta'] })
    await frame(p)
    const selCount = await p.evaluate(() => document.querySelectorAll('.ed-sidebar .ed-thumb.selected').length)
    await rightClick(p, 3)
    await pick(p, 'slide-status-done')
    const both = await p.evaluate(() => [window.bento.doc.slides[2].status, window.bento.doc.slides[3].status, window.bento.doc.slides[4].status ?? null])
    ok(selCount >= 2 && both[0] === 'done' && both[1] === 'done' && both[2] === null, `on a two-slide selection, Done marks both (${both}) — the state slide is not expanded into`)
    const c3 = await chip(p, 3)
    ok(c3?.kind === 'done' && c3.label.startsWith('Done'), `their chips read Done (${c3?.label})`)
    await p.evaluate(() => window.bento.undo())
    await frame(p)
    ok(strip(await docNow(p)) === before, 'ONE undo takes both back (the doc equals the snapshot, modified aside)')
    ok(!(await p.$(thumbSel(2) + ' .ed-thumb-status')), 'and their chips go')
    await p.evaluate(() => window.bento.redo())
    await frame(p)

    // 3. the same value again is not a step
    await p.click(thumbSel(2))
    await p.click(thumbSel(3), { modifiers: ['ControlOrMeta'] })
    await frame(p)
    await rightClick(p, 2)
    const checked = await p.evaluate(() => document.querySelector('.ed-ctxmenu [data-cmd="slide-status-done"]')?.getAttribute('aria-checked'))
    ok(checked === 'true', 'the menu checks Done, the value the selection shares')
    await pick(p, 'slide-status-done')
    await p.evaluate(() => window.bento.undo())
    await frame(p)
    const after3 = await p.evaluate(() => [window.bento.doc.slides[2].status ?? null, window.bento.doc.slides[3].status ?? null, window.bento.doc.slides[1].status])
    ok(after3[0] === null && after3[1] === null && after3[2] === 'review', `re-picking Done added no step: the next undo takes back the earlier Done (${after3})`)
    await p.evaluate(() => window.bento.redo())
    await frame(p)
    // a mixed selection checks nothing
    await p.click(thumbSel(1))
    await p.click(thumbSel(2), { modifiers: ['ControlOrMeta'] })
    await frame(p)
    await rightClick(p, 2)
    const mixed = await p.evaluate(() => [...document.querySelectorAll('.ed-ctxmenu [data-cmd^="slide-status-"]')].filter((b) => b.getAttribute('aria-checked') === 'true').length)
    ok(mixed === 0, 'a selection with different statuses checks no row')
    await p.keyboard.press('Escape')
    await p.click(thumbSel(0))
    await frame(p)

    // 4. assign
    await rightClick(p, 1)
    await pick(p, 'slide-assign')
    await p.waitForSelector('dialog.ed-assign[open]', { timeout: 3000 })
    const names = await p.evaluate(() => [...document.querySelectorAll('dialog.ed-assign .ed-assign-name')].map((b) => b.textContent))
    ok(names.includes('Ana Autor'), `the dialog suggests the deck's author (${names.join(', ')})`)
    if (theme === 'light') await shot(p, 'assign-dialog')
    if (theme === 'dark') await shot(p, 'assign-dialog-dark')
    const evil = '<img src=x onerror=window.__x=1>'
    await p.fill('dialog.ed-assign input', evil)
    await p.press('dialog.ed-assign input', 'Enter')
    await frame(p)
    await p.waitForTimeout(100)
    const own = await p.evaluate(() => [window.bento.doc.slides[1].owner, window.__x, !!document.querySelector('dialog.ed-assign')])
    const c1b = await chip(p, 1)
    ok(own[0] === evil && !own[2], 'Enter applies the typed name as it is and closes the dialog')
    ok(c1b && c1b.owner === evil && c1b.imgs === 0 && own[1] === undefined, 'markup in a name is text: no element in the chip, nothing ran')
    ok(c1b && c1b.r.rr <= c1b.thumb.rr && c1b.r.w <= c1b.thumb.w - 20, `a long name is cut off inside the thumbnail (chip ${Math.round(c1b?.r.w)}px of ${Math.round(c1b?.thumb.w)}px)`)
    // a suggestion applies at once; Unassign clears
    await rightClick(p, 2)
    await pick(p, 'slide-assign')
    await p.waitForSelector('dialog.ed-assign[open]')
    ok(!(await p.$('dialog.ed-assign .ed-assign-clear')), 'no Unassign when the slide has no assignee')
    await p.click('dialog.ed-assign .ed-assign-name >> text=Ana Autor')
    await frame(p)
    ok(await p.evaluate(() => window.bento.doc.slides[2].owner === 'Ana Autor'), 'clicking a suggestion assigns it')
    const c2 = await chip(p, 2)
    ok(c2?.label.startsWith('Done') && c2.owner === 'Ana Autor', `the chip shows both, status and name (${c2?.label} · ${c2?.owner})`)
    await rightClick(p, 2)
    await pick(p, 'slide-assign')
    await p.waitForSelector('dialog.ed-assign[open]')
    const sugg2 = await p.evaluate(() => [...document.querySelectorAll('dialog.ed-assign .ed-assign-name')].map((b) => b.textContent))
    ok(sugg2.includes(evil), 'names already used in the deck are suggested too')
    await p.click('dialog.ed-assign .ed-assign-clear')
    await frame(p)
    ok(await p.evaluate(() => !('owner' in window.bento.doc.slides[2])), 'Unassign deletes the key')
    // Esc cancels without a change
    const pre = strip(await docNow(p))
    await rightClick(p, 0)
    await pick(p, 'slide-assign')
    await p.waitForSelector('dialog.ed-assign[open]')
    await p.fill('dialog.ed-assign input', 'Nobody')
    await p.keyboard.press('Escape')
    await frame(p)
    ok(strip(await docNow(p)) === pre && !(await p.$('dialog.ed-assign')), 'Esc closes the dialog and changes nothing')
    if (theme === 'light') await shot(p, 'chips', await sidebarClip(p))
    if (theme === 'dark') await shot(p, 'chips-dark', await sidebarClip(p))

    // 5. ⌘K
    await p.click('.ed-stage-scale', { position: { x: 5, y: 5 } }).catch(() => {})
    await p.keyboard.press('Escape')
    await p.keyboard.press('ControlOrMeta+k')
    await p.waitForSelector('.ed-cmdk input', { timeout: 3000 })
    await p.keyboard.type('slide status')
    await p.waitForTimeout(100)
    const listed = await p.$('.ed-cmdk li[data-cmd="slide-status"]')
    ok(!!listed, 'the palette lists Set slide status…')
    if (listed) await listed.click()
    await frame(p)
    const menu = await p.evaluate(() => {
      const m = document.querySelector('.ed-ctxmenu')
      const r = m?.getBoundingClientRect()
      return m ? { rows: m.querySelectorAll('[data-cmd^="slide-status-"]').length, vis: r.width > 0 && r.right <= innerWidth && r.bottom <= innerHeight } : null
    })
    ok(menu?.rows === 4 && menu.vis, 'running it opens the status menu, on screen')
    await p.keyboard.press('Escape')

    // 7. the show never shows it
    const vis = await p.evaluate(() => document.visibilityState)
    await p.keyboard.press('F5')
    await p.waitForSelector('.reveal .slides section', { timeout: 8000 })
    await p.waitForTimeout(400)
    const show = await p.evaluate(() => {
      const r = document.querySelector('.reveal')
      return { chips: r.querySelectorAll('.ed-thumb-status').length, text: /In review|Ana Autor|onerror/.test(r.textContent) }
    })
    ok(vis === 'visible' && show.chips === 0 && !show.text, `the presentation carries no chip and no status or name text (tab ${vis})`)
    await p.keyboard.press('Escape')
    await p.waitForTimeout(400)

    // 8. a remote status: the chip follows, this copy's undo does not take it
    await p.evaluate(() => {
      const ch = new BroadcastChannel(`bento-sync-${window.bento.doc.docId}`)
      ch.postMessage({ t: 'ops', a: 'peer-x', ops: [{ a: 'peer-x', s: 1, l: 900001, op: 'set', sl: 's0', k: 'status', v: 'draft' }], pv: 2 })
      ch.close()
    })
    const t0 = Date.now()
    await p.waitForFunction(() => document.querySelector('.ed-sidebar .ed-thumb[data-index="0"] .ed-thumb-status')?.dataset.status === 'draft', null, { timeout: 3000 }).catch(() => {})
    const took = Date.now() - t0
    const c0 = await chip(p, 0)
    ok(c0?.kind === 'draft' && took < 1000, `a status arriving by a sync op shows on its thumbnail (${took} ms)`)
    await p.evaluate(() => window.bento.undo())
    await frame(p)
    const r8 = await p.evaluate(() => [window.bento.doc.slides[0].status, window.bento.doc.slides[2].owner ?? null])
    ok(r8[0] === 'draft' && r8[1] === 'Ana Autor', `undo takes back this copy's own last step (the Unassign), not the peer's status (${r8})`)

    // 6. a newer build's status
    const blocked = deck({ docId: 'status-rig-2' })
    blocked.slides[0].status = 'blocked'
    await p.evaluate((j) => window.bento.loadDoc(j), JSON.stringify(blocked))
    await p.waitForTimeout(300)
    const cb = await chip(p, 0)
    const ser = await p.evaluate(() => window.bento.serialize())
    ok(cb?.kind === 'other' && cb.label === 'blocked', `a status this build does not know shows as its own word, neutrally (${cb?.kind} "${cb?.label}")`)
    ok(ser.includes('"status":"blocked"'), 'and is kept on save')
    await rightClick(p, 0)
    const none = await p.evaluate(() => [...document.querySelectorAll('.ed-ctxmenu [data-cmd^="slide-status-"]')].filter((b) => b.getAttribute('aria-checked') === 'true').length)
    ok(none === 0, 'the menu checks no row for it')
    await p.keyboard.press('Escape')

    ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors[0] : ''}`)
    await ctx.close()
  }

  // 9. read-only copy
  console.log('\n— read-only copy —\n')
  {
    const ro = deck({ docId: 'status-ro' })
    ro.slides[1].status = 'review'
    ro.slides[1].owner = 'Bo'
    ro.collab = { room: 'rtest', key: 'AAAAAAAAAAAAAAAAAAAAAA', on: false, role: 'reader' }
    const { p, ctx, errors } = await open(fileWith(ro, 'ro'))
    const c = await chip(p, 1)
    const readOnly = await p.evaluate(() => document.body.classList.contains('ed-reader'))
    ok(readOnly, 'the copy boots as a read-only viewer')
    await rightClick(p, 1)
    await frame(p)
    const menu = await p.$('.ed-ctxmenu')
    if (c) await p.click(thumbSel(1) + ' .ed-thumb-status').catch(() => {})
    await frame(p)
    const menu2 = await p.$('.ed-ctxmenu')
    ok(await p.evaluate(() => document.querySelector('.ed-sidebar .ed-thumb[data-index="1"]')?.classList.contains('active')), 'for a reader the chip is part of the thumbnail: clicking it opens that slide')
    ok(c?.kind === 'review' && c.owner === 'Bo', `a reader sees the chips (${c?.label} · ${c?.owner})`)
    ok(!menu && !menu2, 'but gets no status menu, from the thumbnail or its chip')
    ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors[0] : ''}`)
    await ctx.close()
  }

  // 10. hostile stored values
  console.log('\n— hostile stored values —\n')
  {
    const long = 'L'.repeat(120)
    const h = deck({ docId: 'status-hostile' })
    Object.assign(h.slides[0], { status: 'review', owner: long })
    Object.assign(h.slides[1], { status: 'draft', owner: 'abc\u202Eevil.exe' })
    Object.assign(h.slides[2], { status: 'x'.repeat(5000), owner: 'Bo' })
    Object.assign(h.slides[3], { owner: { a: 1 } })
    Object.assign(h.slides[5], { status: 'review', owner: 'محمد عبد الله' })
    const { p, ctx, errors } = await open(fileWith(h, 'hostile'))
    const c1 = await chip(p, 1)
    ok(c1 && !/[\u202a-\u202e\u2066\u2067]/.test(c1.owner + c1.title) && c1.owner === 'abcevil.exe', `a stored bidi override reaches neither the chip nor its tooltip ("${c1?.owner}")`)
    const geo = (i) => p.evaluate((sel) => {
      const c = document.querySelector(sel + ' .ed-thumb-status')
      const R = (q) => { const e = c?.querySelector(q); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, rr: r.right, w: r.width } }
      const cr = c?.getBoundingClientRect()
      return { chip: cr && { l: cr.left, rr: cr.right }, label: R('.ed-status-label'), sep: R('.ed-status-sep'), owner: R('.ed-status-owner'), title: c?.title.length ?? 0, labelCut: (() => { const e = c?.querySelector('.ed-status-label'); return e ? e.scrollWidth > e.clientWidth + 0.5 : null })() }
    }, thumbSel(i))
    const g2 = await geo(2)
    ok(g2.owner && g2.owner.w > 8 && g2.owner.l >= g2.chip.l && g2.owner.rr <= g2.chip.rr + 0.5, `measured: a 5000-character status word leaves the assignee visible inside the chip (owner ${g2.owner && Math.round(g2.owner.w)} px wide)`)
    ok(g2.title < 400, `and the tooltip stays short (${g2.title} characters)`)
    const g5 = await geo(5)
    ok(g5.label && g5.sep && g5.owner && g5.sep.l >= g5.label.rr - 0.5 && g5.owner.l >= g5.sep.rr - 0.5, 'measured: with a right-to-left name in a left-to-right UI the "·" sits between label and name')
    const g0 = await geo(0)
    ok(g0.labelCut === false && g0.owner && g0.owner.w > 8, 'measured: a long name never cuts a known status label ("In review" whole, the name ellipsized)')
    // Apply on the untouched field keeps a 120-character stored name
    await rightClick(p, 0)
    await pick(p, 'slide-assign')
    await p.waitForSelector('dialog.ed-assign[open]')
    await p.press('dialog.ed-assign input', 'Enter')
    await frame(p)
    const kept = await p.evaluate(() => [window.bento.doc.slides[0].owner.length, !!document.querySelector('dialog.ed-assign')])
    ok(kept[0] === 120 && !kept[1], `Enter on the untouched field closes the dialog and keeps the stored 120-character name (${kept[0]})`)
    // a non-string owner is no name
    await rightClick(p, 3)
    await pick(p, 'slide-assign')
    await p.waitForSelector('dialog.ed-assign[open]')
    const v3 = await p.evaluate(() => document.querySelector('dialog.ed-assign input').value)
    ok(v3 === '', `a non-string owner shows as an empty field, never "[object Object]" ("${v3}")`)
    await p.keyboard.press('Escape')
    ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors[0] : ''}`)
    await ctx.close()
  }

  // 11. copies are handed out: the team's workflow stays home
  console.log('\n— the copies for others —\n')
  {
    const work = (t) => ({ notes: `notes-${t}`, status: `status-${t}`, owner: `owner-${t}`, comments: [{ id: 'c', x: 1, y: 1, author: `commenter-${t}`, text: `comment-${t}`, at: '2026-12-01T00:00:00Z' }] })
    const inside = { format: 'bento/slides', version: 1, docId: 'docid-in', title: 'inside', collab: { room: 'room-in', key: 'key-in' }, slides: [slide('q', work('in'))], layouts: [] }
    const d = deck({ docId: 'status-handout' })
    Object.assign(d.slides[0], work('slide'))
    Object.assign(d.slides[4], work('variant'))
    d.slides[2].elements.push({ id: 'em', type: 'embed', x: 0, y: 0, w: 200, h: 100, app: 'bento/slides', view: '<svg xmlns="http://www.w3.org/2000/svg"/>', doc: inside })
    d.layouts = [{ ...slide('lay1'), name: 'Mine', ...work('layout') }]
    const { p, ctx, errors } = await open(fileWith(d, 'handout'))
    await ctx.routeWebSocket(/.*/, () => {}) // an audience copy goes live: nothing leaves this machine
    const now = () => p.evaluate(() => JSON.stringify([window.bento.doc.slides, window.bento.doc.layouts]))
    const before = await now(), at = ['slide', 'variant', 'layout', 'in']
    ok(at.every((t) => before.includes(`commenter-${t}`)), 'control: the open deck holds it all, the embedded deck too')
    await p.evaluate(() => { delete window.showSaveFilePicker }) // the download fallback
    for (const [label, gone] of [['Present-only file', ['status', 'owner', 'commenter', 'comment']], ['Audience copy', ['status', 'owner', 'commenter', 'comment', 'notes']], ['Template', ['status', 'owner']]]) {
      if (!await p.isVisible('.ed-share-pop')) await p.click('.ed-btn-share')
      const [got] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), p.locator('.ed-share-pop button', { hasText: label }).click()])
      const html = readFileSync(await got.path(), 'utf8')
      const words = (kinds) => kinds.flatMap((k) => at.map((t) => `${k}-${t}`)).filter((w) => html.includes(w))
      const stays = ['status', 'owner', 'commenter', 'comment', 'notes'].filter((k) => !gone.includes(k))
      ok(words(gone).length === 0 && !/docid-in|room-in|key-in/.test(html), `${label}: no ${gone.join(', ')} anywhere in its bytes, nor the embedded deck's keys (${words(gone).join(', ') || 'none'})`)
      ok(words(stays).length === stays.length * 4 && html.includes('Slide s3a') && html.includes('Slide q'), `${label}: every slide and the embedded deck are there${stays.length ? ', with ' + stays.join(', ') : ''}`)
      await p.waitForTimeout(300)
    }
    ok(await now() === before, 'the open deck keeps them')
    ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors[0] : ''}`)
    await ctx.close()
  }
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
