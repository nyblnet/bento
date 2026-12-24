// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The deck-building features used one after another, in the packaged document.
//
// Each has its own rig; this one holds what only shows when they meet:
//
//   1. a gallery theme with a backdrop, then slides from an outline and from a
//      template: the new slides wear the same backdrop, under their content,
//      in the same undo step;
//   2. Suggest layouts on such a slide leaves the backdrop full-bleed at the
//      bottom, and undoes in one step;
//   3. a theme change re-dresses all of them, and one undo restores the deck
//      exactly, a "Shrink text on overflow" box included;
//   4. Check accessibility never reports the backdrop itself, sits clear of
//      the find bar, and comes into view when asked for from the sorter;
//   5. the find bar numbers slides as the sidebar does;
//   6. none of it shares the deck: every feature used, a slideshow, a save, and
//      no socket was ever asked for, sharing still off in the deck and the file.
//
// Run: (cd slides && npm run build:single) && node scripts/test-slides-together-browser.mjs
import { readFileSync } from 'node:fs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (cond, msg) => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok  ' : 'FAIL'}  ${msg}`) }
const text = (id, y, h, html, extra = {}) => ({ id, type: 'text', x: 90, y, w: 900, h, rotation: 0, opacity: 1, html, fontFamily: 'system-ui, sans-serif', fontSize: 30, fontWeight: 400, color: '#1E2A3A', align: 'left', valign: 'top', lineHeight: 1.4, ...extra })
const DOC = {
  format: 'bento/slides', version: 1, title: 'Together', size: { width: 1280, height: 720 },
  theme: { background: '#FFFFFF', color: '#1E2A3A', accent: '#F7A600', fontFamily: 'system-ui, sans-serif' },
  slides: [{ id: 's1', background: '#FFFFFF', transition: 'fade', notes: '', elements: [
    text('ttl', 60, 80, 'A title', { role: 'title', fontSize: 48 }),
    text('fit700', 300, 60, 'Words that fill this small box and a good deal more, so it has to be shrunk.', { w: 700, fontSize: 21, autofit: { mode: 'shrink', base: 30 } }),
    text('fit560', 300, 60, 'Words that fill this small box and a good deal more, so it has to be shrunk.', { w: 560, fontSize: 21, autofit: { mode: 'shrink', base: 30 } }),
    text('fit640', 300, 60, 'Words that fill this small box and a good deal more, so it has to be shrunk.', { w: 640, fontSize: 21, autofit: { mode: 'shrink', base: 30 } }),
    text('fit', 180, 60, 'Words that fill this small box and a good deal more, so that it has to be shrunk to stay inside it.', { fontSize: 21, autofit: { mode: 'shrink', base: 30 } }),
  ] }],
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const errors = []
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true })
  await ctx.route(/^https?:/, (r) => r.abort())
  const sockets = []
  await ctx.routeWebSocket(/.*/, (ws) => { sockets.push(ws.url()) }) // answered here, never connected
  // ⌘S downloads, so the file can be read; that browser's first-run notice is dismissed
  await ctx.addInitScript(() => { delete window.showSaveFilePicker; try { localStorage.setItem('bento-save-notice', 'seen') } catch {} })
  const p = await ctx.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url).href)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-stage-scale [data-el-id]'))
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  await p.evaluate((j) => window.bento.loadDoc(j), JSON.stringify(DOC))
  await p.waitForTimeout(300)

  const run = async (label, id) => {
    await p.mouse.click(700, 890)
    await p.keyboard.press(`${mod}+k`)
    await p.waitForSelector('.ed-cmdk')
    await p.keyboard.type(label)
    await p.waitForTimeout(80)
    const got = await p.$eval('.ed-cmdk-list li[aria-selected="true"]', (li) => li.dataset.cmd).catch(() => null)
    if (got !== id) throw new Error(`⌘K "${label}" found ${got}, not ${id}`)
    await p.keyboard.press('Enter')
  }
  // `modified` is a timestamp; keys sorted, since undo may write them in another order
  const snap = () => p.evaluate(() => JSON.stringify({ ...window.bento.doc, modified: 0 }, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v))
  const slides = () => p.evaluate(() => window.bento.doc.slides.map((s) => ({ id: s.id, ref: s.themeRefs?.background ?? '', first: s.elements[0]?.id, own: s.elements.filter((e) => e.role !== 'backdrop').length,
    back: s.elements.map((e, i) => [e, i]).filter(([e]) => e.role === 'backdrop').map(([e, i]) => ({ i, x: e.x, y: e.y, w: e.w, h: e.h })) })))
  const undo = () => p.evaluate(() => { window.bento.undo() })
  const theme = async (id) => {
    await run('Themes', 'themes')
    await p.click(`.ed-theme-tile[data-theme="${id}"]`)
    await p.waitForTimeout(250)
    await p.keyboard.press('Escape')
    await p.waitForSelector('.ed-theme-tile', { state: 'detached' })
  }
  // every slide on one of the theme's own colours wears the backdrop, lowest
  const dressed = (list) => list.length > 0 && list.every((s) => s.back.length > 0 && s.back.every((b, k) => b.i === k) && s.own > 0)

  console.log('\n1. a theme, then an outline and a template\n')
  await theme('aurora')
  ok(dressed(await slides()), 'Aurora lays its backdrop on the slide')
  // the layout kept for older builds is not offered here: Blank already is it
  await p.click('.ed-sidebar .ed-thumb-add, .ed-sidebar button:has-text("New slide")'); await p.waitForSelector('.ed-layoutpick-item')
  const offered = await p.evaluate(() => ({ kept: (window.bento.doc.layouts ?? []).map((l) => l.id).join(), names: [...document.querySelectorAll('.ed-layoutpick-name')].map((e) => e.textContent), heads: [...document.querySelectorAll('.ed-layoutpick-h')].length }))
  ok(offered.kept === 'layout-theme-backdrop' && offered.names.length === 9 && !offered.names.some((n) => /backdrop/i.test(n)) && offered.heads === 1, `the layout kept for older builds is not in the picker (${offered.names.length} layouts, ${offered.heads} heading)`)
  await p.keyboard.press('Escape'); await p.mouse.click(700, 890)
  const beforeOutline = await snap()
  await run('Slides from outline', 'slides-from-outline')
  await p.waitForSelector('.ed-outline-text')
  await p.fill('.ed-outline-text', '# Deck\n\n## One\n- a\n- b\n- c\n\n# Part two\n\n## Two\n- d\n- e')
  await p.click('.bkd-actions .ed-btn-primary')
  await p.waitForFunction(() => window.bento.doc.slides.length > 1 && !document.querySelector('.bkd-card'))
  const out = (await slides()).slice(1)
  ok(out.length === 4 && dressed(out), `outline slides wear it too, under their text (${out.map((s) => s.back.length).join()})`)
  const seen = await p.$eval('.ed-stage-scale .bento-slide', (s) => {
    const r = s.getBoundingClientRect(), b = s.querySelector('[data-el-id="theme-backdrop"]')?.getBoundingClientRect()
    return b ? Math.max(Math.abs(b.left - r.left), Math.abs(b.right - r.right), Math.abs(b.top - r.top), Math.abs(b.bottom - r.bottom)) : 999
  })
  ok(seen < 2, `and it is drawn to the slide's edges (${seen.toFixed(1)}px off)`)
  const withOutline = await snap()
  await undo()
  ok(await snap() === beforeOutline, 'one undo takes slides and backdrops back')
  await p.keyboard.press(`${mod}+Shift+z`); await p.waitForTimeout(150)
  ok(await snap() === withOutline, 'and redo returns them')

  const n = (await slides()).length
  await run('New from template', 'new-from-template')
  await p.click('[data-template="lesson"]'); await p.waitForTimeout(120)
  await p.click('[data-action="add"]')
  await p.waitForFunction((k) => window.bento.doc.slides.length > k, n)
  const all = await slides()
  const bound = all.filter((s) => s.ref === 'bg1' || s.ref === 'bg2')
  ok(all.length > n + 3 && bound.length > n && dressed(bound), `template slides on the theme's colours wear it as well (${bound.length} of ${all.length})`)

  console.log('\n2. Suggest layouts\n')
  const at = all.findIndex((s, i) => i > 0 && i <= 4 && s.own >= 2 && s.ref === 'bg1')
  await p.locator(`.ed-sidebar .ed-thumb[data-index="${at}"]`).scrollIntoViewIfNeeded()
  await p.click(`.ed-sidebar .ed-thumb[data-index="${at}"]`); await p.waitForTimeout(200)
  await run('Suggest lay', 'suggest-layouts')
  const offers = await p.waitForSelector('.ed-suggest-item', { timeout: 3000 }).then(() => true, () => false)
  ok(offers, 'the slide gets suggestions')
  if (offers) {
    const pre = await snap(), was = (await slides())[at]
    await p.click('.ed-suggest-item'); await p.waitForTimeout(200)
    const now = (await slides())[at]
    ok(await snap() !== pre && JSON.stringify(now.back) === JSON.stringify(was.back) && now.own === was.own, 'one re-arranges the content and leaves the backdrop where it was')
    await undo()
    ok(await snap() === pre, 'one undo')
  }

  console.log('\n3. another theme\n')
  const pre = await snap()
  await theme('swiss')
  await p.waitForTimeout(300)
  ok((await slides()).every((s) => s.back.length === 0), 'a flat theme takes every backdrop off')
  await undo(); await p.waitForTimeout(200)
  ok(await snap() === pre, 'one undo restores the deck exactly, the shrunk box included')
  for (const id of ['paper', 'terminal', 'aurora']) await theme(id)
  const boxes = await p.evaluate(() => window.bento.doc.slides[0].elements.filter((x) => x.id.startsWith('fit')).map((e) => ({ base: e.autofit?.base, size: e.fontSize })))
  ok(boxes.length === 4 && boxes.every((b) => b.base === 30 && b.size < 30), `three themes later the shrunk boxes still know the author's size (${boxes.map((b) => `${b.size}/${b.base}`).join(' ')})`)
  // a tile shows the sizes its click gives: a size stored elsewhere that the
  // theme does not touch, and a component's copy
  const beforeTiles = await snap()
  const w = 'Words that fill this small box and a good deal more, so it has to be shrunk.'
  const comp = (main) => ({ component: { id: 'c1', key: 'k', ...(main ? { main: true } : { off: [0, 200] }) } })
  await p.evaluate((j) => window.bento.loadDoc(j), JSON.stringify({ ...DOC, slides: [{ ...DOC.slides[0], elements: [
    text('own', 60, 60, w, { w: 640, fontFamily: 'Georgia, serif', fontSize: 18, autofit: { mode: 'shrink', base: 30 } }),
    text('cm', 200, 60, w, { w: 640, fontSize: 18, autofit: { mode: 'shrink', base: 30 }, ...comp(true) }),
    text('cc', 400, 60, w, { w: 640, fontSize: 18, autofit: { mode: 'shrink', base: 30 }, ...comp(false) }),
  ] }] }))
  await p.waitForTimeout(300)
  await run('Themes', 'themes'); await p.waitForSelector('.ed-theme-tile[data-theme="terminal"] [data-el-id="cc"]'); await p.waitForTimeout(400)
  const tile = await p.evaluate(() => ['own', 'cm', 'cc'].map((id) => { const e = document.querySelector(`.ed-theme-tile[data-theme="terminal"] [data-el-id="${id}"]`); return parseFloat(getComputedStyle(e.querySelector('.bento-text-inner') ?? e).fontSize) }))
  await p.click('.ed-theme-tile[data-theme="terminal"]'); await p.waitForTimeout(400)
  const applied = await p.evaluate(() => ['own', 'cm', 'cc'].map((id) => window.bento.doc.slides[0].elements.find((e) => e.id === id).fontSize))
  ok(tile.join() === applied.join() && applied[1] !== 18, `a tile shows the sizes its click gives (${tile.join(' ')} / ${applied.join(' ')})`)
  await p.keyboard.press('Escape'); await p.waitForSelector('.ed-theme-tile', { state: 'detached' })
  await p.evaluate((j) => window.bento.loadDoc(j), beforeTiles); await p.waitForTimeout(300)

  console.log('\n4. Check accessibility\n')
  await run('Check access', 'a11y-check')
  await p.waitForSelector('.ed-a11y-pane'); await p.waitForTimeout(400)
  const keys = await p.$$eval('.ed-a11y-pane .ed-a11y-row', (r) => r.map((x) => x.dataset.key))
  ok(!keys.some((k) => k.includes('theme-backdrop')), `the backdrop is never a finding (${keys.length} others)`)
  const contrast = keys.filter((k) => k.startsWith('contrast:') && all.slice(1, 5).some((s) => k.includes(s.id)))
  ok(contrast.length === 0, `outline text reads on it (${contrast.join() || 'no contrast finding'})`)
  const over = async (sel) => p.$eval(sel, (e) => { const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!top && (e === top || e.contains(top)) })
  const meet = () => p.evaluate(() => { const a = document.querySelector('.ed-find').getBoundingClientRect(), b = document.querySelector('.ed-a11y-pane').getBoundingClientRect(); return !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top) })
  await p.mouse.click(300, 800)
  await p.keyboard.press(`${mod}+f`); await p.waitForSelector('.ed-find-q'); await p.waitForTimeout(350)
  ok(!(await meet()) && await over('.ed-find-q'), 'the find bar is not under the pane')
  for (const w of [1440, 760]) {
    await p.setViewportSize({ width: w, height: 900 })
    await p.fill('.ed-find-q', 'title'); await p.focus('.ed-find-q'); await p.keyboard.press('Enter'); await p.waitForTimeout(350)
    const hit = await p.$eval('.ed-find-where', (e) => !e.hidden && !!e.textContent)
    ok(hit && !(await meet()), `nor with a match found, ${w}px wide`)
  }
  await p.setViewportSize({ width: 1440, height: 900 }); await p.waitForTimeout(200); await p.focus('.ed-find-q')
  await p.keyboard.press('Escape'); await p.waitForTimeout(100)
  await p.keyboard.press(mod === 'Meta' ? 'Meta+Alt+f' : 'Control+h'); await p.waitForSelector('.ed-find-r'); await p.waitForTimeout(350)
  ok(!(await meet()), 'nor with its Replace row')
  await p.setViewportSize({ width: 600, height: 800 }); await p.waitForTimeout(300)
  ok(!(await meet()), 'nor on a narrow screen')
  await p.setViewportSize({ width: 1440, height: 900 }); await p.waitForTimeout(200)
  await p.focus('.ed-find-q'); await p.keyboard.press('Escape')
  await run('Slide sorter', 'toggle-sorter')
  await run('Check access', 'a11y-check'); await p.waitForTimeout(300)
  ok(await p.$eval('.ed-a11y-pane', (e) => getComputedStyle(e).visibility === 'visible').catch(() => false), 'asked for from the sorter, the pane comes into view')

  const sorting = () => p.evaluate(() => !!document.querySelector('.ed-centre.ed-sorting'))
  for (const [label, id, n] of [['Add a table', 'insert-table', 1], ['Add a code', 'insert-code', 1], ['Rectangle', 'tool-rect', 0]]) {
    await p.keyboard.press('Escape'); await p.waitForTimeout(80)
    await run('Slide sorter', 'toggle-sorter')
    const was = await sorting(), els = await p.evaluate(() => window.bento.doc.slides.reduce((k, s) => k + s.elements.length, 0))
    await run(label, id); await p.waitForTimeout(250)
    const now = await p.evaluate(() => window.bento.doc.slides.reduce((k, s) => k + s.elements.length, 0))
    ok(was && !(await sorting()) && now === els + n, `"${label}" from the sorter shows the slide it works on (+${now - els})`)
  }
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape')
  await run('Slide sorter', 'toggle-sorter')
  await p.click('.ed-topbar .ed-shape-trigger'); await p.getByText('Connector', { exact: true }).first().click(); await p.waitForTimeout(150)
  ok(!(await sorting()), 'so does a drawing tool from the Shape menu')
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape')
  await run('Slide sorter', 'toggle-sorter')
  await run('Comment mode', 'comment'); await p.waitForTimeout(150)
  ok(!(await sorting()), 'and Comment mode')
  await p.keyboard.press('Escape'); await p.waitForTimeout(80)
  await run('Slide sorter', 'toggle-sorter')
  await run('Themes', 'themes'); await p.waitForSelector('.ed-theme-tile'); await p.waitForTimeout(200)
  ok(!(await sorting()) && await p.$eval('.ed-stage-scale', (e) => getComputedStyle(e).visibility === 'visible'), 'Themes from the sorter shows the canvas its preview is drawn on')
  await p.keyboard.press('Escape')
  await p.waitForSelector('.ed-theme-tile', { state: 'detached' })

  console.log('\n5. find numbers slides as the sidebar does\n')
  await p.evaluate((j) => window.bento.loadDoc(j), JSON.stringify({ ...DOC, slides: [{ ...DOC.slides[0], id: 'h', hidden: true, elements: [] }, DOC.slides[0]] })); await p.waitForTimeout(300)
  await p.keyboard.press(`${mod}+f`); await p.fill('.ed-find-q', 'title'); await p.keyboard.press('Enter'); await p.waitForTimeout(200)
  const where = await p.$eval('.ed-find-where', (e) => e.textContent), num = await p.$eval('.ed-sidebar .ed-thumb[data-index="1"] .ed-thumb-num', (e) => e.textContent.trim()).catch(() => '?')
  ok(where === `Slide ${num}`, `"${where}", and the sidebar says ${num}`)
  await p.focus('.ed-find-q'); await p.keyboard.press('Escape')

  console.log('\n6. nothing here shares the deck\n')
  const count = () => p.evaluate(() => window.bento.doc.slides.reduce((k, s) => k + s.elements.length, 0))
  const c0 = await count()
  await run('Add an icon', 'insert-icon'); await p.waitForSelector('.bkd-card'); await p.keyboard.type('rocket'); await p.waitForTimeout(150); await p.keyboard.press('Enter'); await p.waitForTimeout(250)
  const c1 = await count()
  await run('Add a diagram', 'insert-diagram'); await p.waitForSelector('.ed-diagrampick'); await p.keyboard.press('Enter'); await p.waitForTimeout(250)
  const c2 = await count()
  await run('Set slide status', 'slide-status'); await p.waitForSelector('.ed-ctxmenu'); await p.getByText('In review', { exact: true }).first().click(); await p.waitForTimeout(150)
  await run('Replace fonts', 'replace-fonts'); await p.waitForSelector('.bkd-card'); await p.keyboard.press('Escape')
  await p.keyboard.press('F5'); await p.waitForSelector('.bento-present-overlay'); await p.keyboard.press('Escape'); await p.waitForSelector('.bento-present-overlay', { state: 'detached' })
  ok(c1 > c0 && c2 > c1 && await p.evaluate(() => window.bento.doc.slides.some((s) => s.status === 'review')), 'an icon, a diagram, a status, Replace fonts and a slideshow all ran')
  const [dl] = await Promise.all([p.waitForEvent('download'), p.keyboard.press(`${mod}+s`)])
  const file = readFileSync(await dl.path(), 'utf8')
  const kept = JSON.parse(/id="bento-doc"[^>]*>([\s\S]*?)<\/script>/.exec(file)[1])
  await p.waitForTimeout(1500)
  const live = await p.evaluate(() => ({ on: window.bento.doc.collab?.on, shared: window.bento.doc.collab?.shared, transports: window.bento.sync.transports() }))
  ok(sockets.length === 0 && !live.transports.includes('online'), `no socket was asked for, before the save or after it (${sockets.length})`)
  ok(live.on === false && live.shared === false && kept.collab?.on === false && kept.collab?.shared === false, `sharing is still off, in the deck and in the file (${JSON.stringify(live)})`)
  // control: the same page does ask for one once someone shares
  await p.evaluate(() => { window.bento.sync.share() }); await p.waitForTimeout(1500)
  ok(sockets.length > 0, `and it is asked for once someone shares (${sockets.length})`)
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT })
  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors[0] : ''}`)
} catch (e) {
  ok(false, `the flow ran to its end (stopped at: ${String(e.message).split('\n')[0]})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
