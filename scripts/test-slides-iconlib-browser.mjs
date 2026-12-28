// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Insert ▸ Icon end to end in the built shell.
//
//   npm run build:single --prefix slides && node scripts/test-slides-iconlib-browser.mjs
//
// WHAT THIS PROVES.
//   1. The Icon button sits on the insert group right after Shape, with its
//      tooltip; the picker is NOT built until it is opened.
//   2. It opens a centred modal: search focused, 200+ tiles drawn with round
//      caps; typing filters (rocket first), ↓ enters the grid, → moves to the
//      next tile, Enter inserts. One result reads "1 icon"; an icon's own
//      hyphenated name ("arrow-up-right") finds it.
//   3. The insert is ONE element — a path shape in the deck's accent BY
//      REFERENCE, round caps/joins in the rendered svg, selected, centred on
//      the slide (getBoundingClientRect), with a visibly drawn path.
//   4. ⌘Z takes it back in one step (the doc equals the one before, minus
//      `modified`); redo restores it.
//   5. Moveable's box takes an icon — for a single-subpath upstream icon
//      (check) too — never the line/bezier editors or the path bar; a drag
//      of the se handle grows it with the ratio locked. The inspector offers
//      no line-end tips for it (its subpath ends are seams).
//   6. Keys in the picker never reach the canvas: arrows do not nudge the
//      selected element, Esc closes, focus returns to the button.
//   7. A category chip is pressed and filters to that category.
//   8. ⌘K "icon" offers the command and opens the picker; Esc inserts nothing.
//   9. A palette change recolours the icon; a save round-trip keeps
//      strokeCap/strokeJoin/pathBox.
//  10. A read-only (reader) copy offers no Icon button or command, and a
//      forced click opens nothing.
//  11. A held Enter (repeats) inserts one icon and does not reopen the picker.
//  12. At phone width the button is in the ＋ menu, the sheet fits the
//      screen, tiles are 44px touch targets, the category chips are one
//      sideways-scrolling row and filtering does not move the search field.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const SHELL = fileURLToPath(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url))
const frame = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
const noModified = (d) => { const c = JSON.parse(JSON.stringify(d)); delete c.modified; return JSON.stringify(c) }
const spliced = (doc, name) => {
  const shell = readFileSync(SHELL, 'utf8')
  const open = '<script type="application/bento+json" id="bento-doc">'
  const at = shell.indexOf(open) + open.length
  const file = join(mkdtempSync(join(tmpdir(), 'bento-iconlib-')), name)
  writeFileSync(file, shell.slice(0, at) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(shell.indexOf('</' + 'script>', at)))
  return 'file://' + file
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
  await ctx.route(/^https?:/, (r) => r.abort())
  const errors = []
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto('file://' + SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-stage-scale [data-el-id]'))
  ok(await p.evaluate(() => document.visibilityState === 'visible'), 'the tab is visible (rAF runs; geometry is real)')
  // one plain slide with one rectangle, so the canvas holds nothing else
  await p.evaluate(() => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.slides = [{ id: 's1', background: '#ffffff', notes: '', transition: 'none', elements: [
      { id: 'r1', type: 'shape', shape: 'rect', x: 100, y: 100, w: 200, h: 120, rotation: 0, opacity: 1, fill: '#5b8def', stroke: 'transparent', strokeWidth: 0, radius: 0 },
    ] }]
    window.bento.loadDoc(JSON.stringify(d))
  })
  await p.waitForTimeout(300)
  const els = () => p.evaluate(() => window.bento.doc.slides[0].elements)

  console.log('\n1. the button\n')
  const bar = await p.evaluate(() => {
    const b = document.querySelector('.ed-topbar .ed-insert [data-cmd="insert-icon"]')
    return { exists: !!b, afterShape: !!b?.previousElementSibling?.matches('.ed-dropdown') && !!b.previousElementSibling.querySelector('[data-cmd="tool-rect"]'), title: b?.title ?? '' }
  })
  ok(bar.exists, 'Insert ▸ Icon is a command button on the insert group')
  ok(bar.afterShape, 'it sits right after the Shape menu')
  ok(bar.title.includes('Add an icon'), `its tooltip explains it (${bar.title})`)
  ok(await p.evaluate(() => !document.querySelector('.ed-iconpick')), 'nothing of the picker exists before the first open')

  console.log('\n2. the picker\n')
  await p.click('[data-cmd="insert-icon"]')
  await p.waitForSelector('.bkd-card.ed-iconpick[role=dialog]')
  const opened = await p.evaluate(() => {
    const card = document.querySelector('.bkd-card.ed-iconpick')
    const tiles = [...card.querySelectorAll('.ed-iconpick-tile')].filter((t) => !t.hidden && t.getBoundingClientRect().width > 0)
    const r = card.getBoundingClientRect()
    return {
      focused: document.activeElement?.classList.contains('ed-iconpick-q'),
      tiles: tiles.length, cap: tiles[0]?.querySelector('svg path') ? tiles[0].querySelector('svg').getAttribute('stroke-linecap') : null,
      label: tiles[0]?.getAttribute('aria-label'), centre: [r.left + r.width / 2, innerWidth / 2], status: card.querySelector('.ed-iconpick-status')?.textContent,
    }
  })
  ok(opened.focused, 'the search field has focus')
  ok(opened.tiles >= 200, `200+ tiles drawn (${opened.tiles}; ${opened.status})`)
  ok(opened.cap === 'round' && opened.label === 'arrow up', `tiles draw with round caps and are named (${opened.cap}, ${opened.label})`)
  ok(Math.abs(opened.centre[0] - opened.centre[1]) < 2, 'the dialog is centred')
  await p.keyboard.type('rocket')
  await p.waitForTimeout(100)
  const found = await p.evaluate(() => {
    const vis = [...document.querySelectorAll('.ed-iconpick-tile')].filter((t) => !t.hidden)
    return { first: vis[0]?.dataset.icon, n: vis.length, status: document.querySelector('.ed-iconpick-status').textContent }
  })
  ok(found.first === 'rocket' && found.status.includes(String(found.n)), `"rocket" puts rocket first and the status counts (${found.first}; ${found.status})`)
  ok(found.n !== 1 || found.status === '1 icon', `one result reads in the singular (${found.n}: "${found.status}")`)
  for (let i = 0; i < 6; i++) await p.keyboard.press('Backspace')
  await p.keyboard.type('arrow-up-right')
  await p.waitForTimeout(100)
  const own = await p.evaluate(() => [...document.querySelectorAll('.ed-iconpick-tile')].filter((t) => !t.hidden)[0]?.dataset.icon)
  ok(own === 'arrow-up-right', `an icon's own hyphenated name finds it first (${own})`)
  for (let i = 0; i < 14; i++) await p.keyboard.press('Backspace')
  await p.keyboard.type('arrow')
  await p.keyboard.press('ArrowDown')
  const t1 = await p.evaluate(() => document.activeElement?.dataset.icon)
  await p.keyboard.press('ArrowRight')
  const t2 = await p.evaluate(() => document.activeElement?.dataset.icon)
  const vis2 = await p.evaluate(() => [...document.querySelectorAll('.ed-iconpick-tile')].filter((t) => !t.hidden).map((t) => t.dataset.icon))
  ok(t1 === vis2[0] && t2 === vis2[1], `↓ focuses the first result, → the next (${t1} → ${t2})`)
  const before = await p.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc)))
  await p.keyboard.press('Enter')
  await p.waitForTimeout(250)

  console.log('\n3. the insert\n')
  const after = await els()
  const icon = after.find((e) => !before.slides[0].elements.some((b) => b.id === e.id))
  const accent = before.theme.accent
  ok(!(await p.$('.ed-iconpick')), 'the dialog closed')
  ok(after.length === before.slides[0].elements.length + 1 && icon?.type === 'shape' && icon.shape === 'path' && icon.name === t2.replace(/-/g, ' '),
    `exactly one new path shape, named after the icon (${icon?.name})`)
  ok(icon?.stroke === accent && icon?.themeRefs?.stroke === 'accent1', `stroked in the accent BY REFERENCE (${icon?.stroke} / ${JSON.stringify(icon?.themeRefs)})`)
  const sel = await p.evaluate(() => window.bento.selection)
  ok(sel.length === 1 && sel[0] === icon?.id, `the icon is the selection (${sel})`)
  const geo = await p.evaluate((id) => {
    const stage = document.querySelector('.ed-stage-scale').getBoundingClientRect()
    const node = document.querySelector(`.ed-stage-scale [data-el-id="${id}"]`)
    const r = node.getBoundingClientRect()
    const path = node.querySelector('svg path')
    const pr = path.getBoundingClientRect()
    return {
      dx: (r.left + r.width / 2) - (stage.left + stage.width / 2), dy: (r.top + r.height / 2) - (stage.top + stage.height / 2),
      cap: path.getAttribute('stroke-linecap'), join: path.getAttribute('stroke-linejoin'),
      drawn: pr.width > 4 && pr.height > 4 && pr.left >= r.left - 8 && pr.right <= r.right + 8,
    }
  }, icon.id)
  ok(Math.abs(geo.dx) <= 1 && Math.abs(geo.dy) <= 1, `centred on the slide, measured (${geo.dx.toFixed(2)}, ${geo.dy.toFixed(2)})`)
  ok(geo.cap === 'round' && geo.join === 'round', `the rendered path has round caps and joins (${geo.cap}/${geo.join})`)
  ok(geo.drawn, 'the path draws inside its box')

  console.log('\n4. one undo step\n')
  await p.evaluate(() => document.activeElement?.blur())
  await p.keyboard.press(`${MOD}+z`)
  await p.waitForTimeout(250)
  const undone = await p.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc)))
  ok(!undone.slides[0].elements.some((e) => e.id === icon.id), 'one ⌘Z removes the icon')
  ok(noModified(undone) === noModified(before), 'the document is exactly as before the insert (minus `modified`)')
  await p.keyboard.press(`${MOD}+Shift+z`)
  await p.waitForTimeout(250)
  ok((await els()).some((e) => e.id === icon.id && e.strokeCap === 'round'), 'redo brings it back')

  console.log('\n5. resized by the box, not the path tools\n')
  const insertIcon = async (name) => {
    await p.evaluate(() => document.activeElement?.blur())
    await p.click('[data-cmd="insert-icon"]')
    await p.waitForSelector('.ed-iconpick')
    await p.keyboard.type(name)
    await p.keyboard.press('Enter')
    await p.waitForTimeout(250)
    const all = await els()
    return all[all.length - 1]
  }
  for (const name of ['check', 'heart']) {
    const el = await insertIcon(name)
    await frame(p)
    const ui = await p.evaluate(() => ({
      handles: document.querySelectorAll('.moveable-control-box .moveable-direction').length,
      line: !!document.querySelector('.ed-lineedit'), bez: !!document.querySelector('.ed-bezedit'),
      pathbar: (() => { const b = document.querySelector('.ed-pathbar'); return !!b && b.getBoundingClientRect().width > 0 && getComputedStyle(b).display !== 'none' })(),
    }))
    ok(el.name === name && ui.handles > 0 && !ui.line && !ui.bez && !ui.pathbar, `${name}: Moveable's handles, no line/bezier editor, no path bar (${JSON.stringify(ui)})`)
    // an icon's subpath ends are seams, not line ends: no start/end tips row
    ok(await p.evaluate(() => !document.querySelector('.ed-tips')), `${name}: the inspector offers no line-end tips`)
  }
  {
    const heart = (await els()).at(-1)
    const se = await p.evaluate(() => {
      const h = document.querySelector('.moveable-control-box .moveable-direction.moveable-se')
      const r = h?.getBoundingClientRect()
      return r ? [r.left + r.width / 2, r.top + r.height / 2] : null
    })
    ok(!!se, 'the se handle is there')
    if (se) {
      await p.mouse.move(se[0], se[1])
      await p.mouse.down()
      for (let i = 1; i <= 8; i++) await p.mouse.move(se[0] + i * 10, se[1] + i * 4)
      await p.mouse.up()
      await p.waitForTimeout(250)
      const grown = (await els()).find((e) => e.id === heart.id)
      ok(grown.w > heart.w + 20 && Math.abs(grown.w - grown.h) < 0.5, `a drag on the se handle grows it, ratio locked (${heart.w}→${grown.w.toFixed(1)}×${grown.h.toFixed(1)})`)
      ok(grown.strokeWidth === heart.strokeWidth, 'the stroke stays its px width (non-scaling)')
    }
  }

  console.log('\n6. keys stay in the picker\n')
  {
    // select the rectangle by a real click on it
    const box = await p.evaluate(() => { const r = document.querySelector('.ed-stage-scale [data-el-id="r1"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })
    await p.mouse.click(box[0], box[1])
    await frame(p)
    const x0 = (await els()).find((e) => e.id === 'r1').x
    const btn = p.locator('[data-cmd="insert-icon"]')
    await btn.focus()
    await btn.press('Enter')
    await p.waitForSelector('.ed-iconpick')
    await p.keyboard.press('ArrowDown')
    for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowRight')
    await p.keyboard.press('ArrowLeft')
    await p.keyboard.press('Escape')
    await p.waitForTimeout(150)
    const state = await p.evaluate(() => ({ x: window.bento.doc.slides[0].elements.find((e) => e.id === 'r1').x, editing: !!document.querySelector('.ed-stage-scale [contenteditable="true"]'), dlg: !!document.querySelector('.ed-iconpick'), focus: document.activeElement?.dataset.cmd }))
    ok(state.x === x0, `arrows in the picker did not nudge the selected rectangle (x ${x0} → ${state.x})`)
    ok(!state.editing && !state.dlg, 'Esc closed it; no text box opened')
    ok(state.focus === 'insert-icon', `focus went back to the button (${state.focus})`)
  }

  console.log('\n7. categories\n')
  {
    await p.click('[data-cmd="insert-icon"]')
    await p.waitForSelector('.ed-iconpick')
    await p.click('.ed-iconpick-cat[data-cat="money"]')
    const r = await p.evaluate(() => ({
      pressed: document.querySelector('.ed-iconpick-cat[data-cat="money"]').getAttribute('aria-pressed'),
      all: document.querySelector('.ed-iconpick-cat[data-cat=""]').getAttribute('aria-pressed'),
      text: document.querySelector('.ed-iconpick-cat[data-cat="money"]').textContent,
      vis: [...document.querySelectorAll('.ed-iconpick-tile')].filter((t) => !t.hidden).map((t) => t.dataset.icon),
    }))
    ok(r.pressed === 'true' && r.all === 'false' && r.text === 'Money & shopping', `the chip is pressed, All is not (${r.text})`)
    ok(r.vis.length >= 12 && r.vis.length <= 30 && r.vis[0] === 'dollar-sign' && r.vis.includes('piggy-bank') && !r.vis.includes('heart'), `only money icons, in their order (${r.vis.length}: ${r.vis.slice(0, 4).join(', ')}…)`)
    await p.keyboard.press('Escape')
  }

  console.log('\n8. the command palette\n')
  {
    const n0 = (await els()).length
    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.press('Meta+k'); await p.waitForTimeout(150)
    await p.keyboard.type('icon'); await p.waitForTimeout(100)
    const offered = await p.$$eval('.ed-cmdk-list li', (li) => li.map((x) => x.dataset.cmd))
    ok(offered.includes('insert-icon'), `⌘K "icon" offers Add an icon… (${offered.join(' ')})`)
    // pick it by its row
    await p.click('.ed-cmdk-list li[data-cmd="insert-icon"]')
    await p.waitForTimeout(150)
    ok(!!(await p.$('.ed-iconpick')), 'it opens the picker')
    await p.keyboard.press('Escape'); await p.waitForTimeout(100)
    ok((await els()).length === n0 && !(await p.$('.ed-iconpick')), 'Esc closes it with nothing inserted')
  }

  console.log('\n9. theme and save\n')
  {
    await p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.theme.accent = '#2A9D8F'; window.bento.loadDoc(JSON.stringify(d)) })
    await p.waitForTimeout(300)
    const st = await p.evaluate((id) => ({
      model: window.bento.doc.slides[0].elements.find((e) => e.id === id)?.stroke,
      drawn: document.querySelector(`.ed-stage-scale [data-el-id="${id}"] svg path`)?.getAttribute('stroke'),
    }), icon.id)
    ok(st.model?.toLowerCase() === '#2a9d8f' && st.drawn?.toLowerCase() === '#2a9d8f', `a new accent recolours the icon (${st.model}, drawn ${st.drawn})`)
    const saved = await p.evaluate(() => window.bento.serialize())
    const dir = mkdtempSync(join(tmpdir(), 'bento-iconlib-'))
    const file = join(dir, 'saved.bento.html')
    writeFileSync(file, saved)
    const q = await ctx.newPage()
    q.on('pageerror', (e) => errors.push(e.message))
    await q.goto('file://' + file)
    await q.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-stage-scale [data-el-id]'))
    const back = await q.evaluate((id) => window.bento.doc.slides[0].elements.find((e) => e.id === id), icon.id)
    ok(back?.strokeCap === 'round' && back?.strokeJoin === 'round' && JSON.stringify(back?.pathBox) === '[0,0,24,24]' && back?.themeRefs?.stroke === 'accent1',
      'a saved and reopened file keeps strokeCap, strokeJoin, pathBox and the theme reference')
    ok(await q.evaluate((id) => document.querySelector(`.ed-stage-scale [data-el-id="${id}"] svg path`)?.getAttribute('stroke-linecap') === 'round', icon.id), 'and draws it round-capped')
    await q.close()
  }

  console.log('\n10. a read-only deck\n')
  {
    const doc = await p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.collab = { role: 'reader', on: false }; return d })
    const r = await ctx.newPage()
    r.on('pageerror', (e) => errors.push(e.message))
    await r.goto(spliced(doc, 'reader.bento.html'))
    await r.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-topbar') && !document.getElementById('bento-splash'))
    const st = await r.evaluate(() => {
      const b = document.querySelector('[data-cmd="insert-icon"]')
      return { reader: document.body.classList.contains('ed-reader'), shown: !!b && b.getBoundingClientRect().width > 0, n: window.bento.doc.slides[0].elements.length }
    })
    ok(st.reader && !st.shown, `the reader copy hides the Icon button (reader ${st.reader}, shown ${st.shown})`)
    await r.evaluate(() => document.activeElement?.blur())
    await r.keyboard.press('Meta+k'); await r.waitForTimeout(150)
    await r.keyboard.type('icon'); await r.waitForTimeout(100)
    const offered = await r.$$eval('.ed-cmdk-list li', (li) => li.map((x) => x.dataset.cmd))
    ok(!offered.includes('insert-icon'), `⌘K offers no Add an icon… (${offered.join(' ') || 'nothing'})`)
    await r.keyboard.press('Escape')
    await r.evaluate(() => document.querySelector('[data-cmd="insert-icon"]')?.click())
    await r.waitForTimeout(150)
    ok(!(await r.$('.ed-iconpick')) && (await r.evaluate(() => window.bento.doc.slides[0].elements.length)) === st.n, 'a forced click opens nothing and adds nothing')
    await r.close()
  }

  console.log('\n11. a held Enter inserts once\n')
  {
    await p.evaluate(() => document.activeElement?.blur())
    const n0 = (await els()).length
    await p.click('[data-cmd="insert-icon"]')
    await p.waitForSelector('.ed-iconpick')
    await p.keyboard.type('star')
    // Playwright marks every keydown after the first as a repeat, as a held key is
    for (let i = 0; i < 6; i++) { await p.keyboard.down('Enter'); await p.waitForTimeout(40) }
    await p.keyboard.up('Enter')
    await p.waitForTimeout(300)
    const n1 = (await els()).length
    ok(n1 === n0 + 1, `one icon for one held press (${n1 - n0})`)
    ok(!(await p.$('.ed-iconpick')), 'and the picker did not reopen')
  }

  console.log('\n12. phone width\n')
  {
    const ph = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    await ph.route(/^https?:/, (r) => r.abort())
    const q = await ph.newPage()
    q.on('pageerror', (e) => errors.push(e.message))
    await q.goto('file://' + SHELL)
    await q.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-stage-scale [data-el-id]'))
    await q.waitForTimeout(400)
    const where = await q.evaluate(() => {
      const b = document.querySelector('[data-cmd="insert-icon"]')
      return { fold: document.querySelector('.ed-topbar')?.classList.contains('ed-bar-fold'), inMenu: !!b?.closest('.ed-menu') }
    })
    ok(where.fold && where.inMenu, `folded bar: the button lives in a menu (${JSON.stringify(where)})`)
    // open the menu that holds it, then the picker
    await q.evaluate(() => {
      const dd = document.querySelector('[data-cmd="insert-icon"]').closest('.ed-dropdown')
      dd?.querySelector(':scope > button')?.click()
    })
    await q.waitForTimeout(150)
    const visibleInMenu = await q.evaluate(() => { const r = document.querySelector('[data-cmd="insert-icon"]').getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth })
    ok(visibleInMenu, 'the ＋ menu shows it on screen')
    await q.locator('[data-cmd="insert-icon"]').click()
    await q.waitForSelector('.ed-iconpick')
    await q.waitForTimeout(150)
    const fit = await q.evaluate(() => {
      const r = document.querySelector('.ed-iconpick').getBoundingClientRect()
      const tiles = [...document.querySelectorAll('.ed-iconpick-tile')].filter((t) => !t.hidden).slice(0, 12).map((t) => t.getBoundingClientRect())
      return { l: r.left, r: r.right, t: r.top, b: r.bottom, h: innerHeight, minW: Math.min(...tiles.map((x) => x.width)), minH: Math.min(...tiles.map((x) => x.height)) }
    })
    ok(fit.l >= 0 && fit.r <= 390 && fit.t >= 0 && fit.b <= fit.h + 0.5, `the sheet fits the screen (${fit.l}..${fit.r} × ${fit.t.toFixed(0)}..${fit.b.toFixed(0)})`)
    ok(fit.minW >= 44 && fit.minH >= 44, `tiles are 44px touch targets (${fit.minW.toFixed(1)}×${fit.minH.toFixed(1)})`)
    const chips = await q.evaluate(() => {
      const c = document.querySelector('.ed-iconpick-cats')
      const tops = new Set([...c.children].map((b) => Math.round(b.getBoundingClientRect().top)))
      return { rows: tops.size, scrolls: c.scrollWidth > c.clientWidth, grid: document.querySelector('.ed-iconpick-grid').getBoundingClientRect().height }
    })
    ok(chips.rows === 1 && chips.scrolls, `the category chips are one row that scrolls sideways (${JSON.stringify(chips)})`)
    const gridH = async () => q.evaluate(() => document.querySelector('.ed-iconpick-q').getBoundingClientRect().top)
    const top0 = await gridH()
    await q.locator('.ed-iconpick-q').fill('rocket')
    await q.waitForTimeout(150)
    const top1 = await gridH()
    ok(Math.abs(top1 - top0) < 1, `filtering does not move the search field (${top0.toFixed(0)} → ${top1.toFixed(0)})`)
    await q.locator('.ed-iconpick-q').fill('')
    await q.waitForTimeout(150)
    const n0 = await q.evaluate(() => window.bento.doc.slides[0].elements.length)
    await q.locator('.ed-iconpick-tile[data-icon="star"]').tap()
    await q.waitForTimeout(250)
    const added = await q.evaluate(() => window.bento.doc.slides[0].elements.at(-1))
    ok((await q.evaluate(() => window.bento.doc.slides[0].elements.length)) === n0 + 1 && added.name === 'star', 'a tap on a tile inserts it')
    await ph.close()
  }

  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
