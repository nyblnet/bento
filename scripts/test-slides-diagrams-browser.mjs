// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Insert ▸ Diagram in Chromium: live previews, one click inserts a grouped
// diagram of ordinary elements, one ⌘Z takes it away.
//
//   npm run build:single --prefix slides && node scripts/test-slides-diagrams-browser.mjs
//
// WHAT THIS PROVES, on the shipped single file.
//   1. The topbar's insert group has a Diagram button with a tooltip.
//   2. It opens a popover of nine tiles, each a real preview (its shapes are
//      measured on screen), and the Items field redraws them.
//   3. A click on Process inserts twelve elements (six chevrons, six labels)
//      in one dg- group, selected; on the canvas the chevrons run left to
//      right and every label sits inside its chevron (measured).
//   4. One ⌘Z removes the whole diagram; ⇧⌘Z puts it back.
//   5. ⌘K "diagram" Enter opens the picker on a tile; → Enter inserts a
//      cycle whose arrows are anchored to its nodes, ends on their borders.
//   6. A read-only copy shows no Diagram button and ⌘K offers none.
//   7. At 390px, left-to-right and right-to-left, the picker opens from the
//      ＋ menu inside the window and nothing scrolls sideways.
//   8. No page errors.
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.SHELL_HTML || fileURLToPath(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url))

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const run = async (fn) => { try { await fn() } catch (e) { ok(false, `threw: ${String(e.message).split('\n')[0]}`) } }
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const canon = (v) => {
  if (!v || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']'
  return '{' + Object.keys(v).filter((k) => v[k] !== undefined && k !== 'modified').sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}'
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const errors = []
try {
  const fixture = async (p) => p.evaluate(() => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.slides = [{ id: 's1', background: '#FFFFFF', transition: 'fade', notes: '', elements: [
      { id: 'mine', type: 'shape', shape: 'rect', x: 40, y: 40, w: 80, h: 40, rotation: 0, opacity: 1, fill: '#12AB34', stroke: 'transparent', strokeWidth: 0, radius: 0 },
    ] }]
    return d
  })
  const open = async (width, file) => {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 })
    await ctx.addInitScript(() => { try { localStorage.setItem('bento-slideshow-started', '1') } catch {} })
    await ctx.route(/^https?:/, (r) => r.abort())
    const p = await ctx.newPage()
    p.setDefaultTimeout(5000)
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('dialog', (d) => d.dismiss())
    await p.goto('file://' + (file ?? SHELL))
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-topbar') && !document.getElementById('bento-splash'))
    if (!file) {
      const d = await fixture(p)
      await p.evaluate((d) => window.bento.loadDoc(JSON.stringify(d)), d)
    }
    await p.waitForTimeout(400)
    return { p, ctx }
  }
  const slideEls = (p) => p.evaluate(() => window.bento.doc.slides[0].elements)

  const { p, ctx } = await open(1440)
  ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the tab is visible (rAF runs)')

  console.log('\n1. the button\n')
  const button = '.ed-topbar .ed-insert [data-cmd="insert-diagram"]'
  await run(async () => {
    const b = await p.$(button)
    ok(!!b, 'the insert group has a Diagram button')
    if (!b) return
    ok(await b.isVisible(), 'it is on screen at 1440 wide')
    const title = await b.getAttribute('title')
    ok(!!title && /diagram/i.test(title), `with a tooltip (${title})`)
  })

  console.log('\n2. live previews\n')
  await run(async () => {
    await p.click(button)
    ok(await p.waitForSelector('.ed-diagrampick', { state: 'visible', timeout: 3000 }).then(() => true, () => false), 'the picker opens')
    ok(await p.$eval('.ed-diagrampick', (d) => d.getAttribute('role') === 'dialog' && !!d.getAttribute('aria-label')), 'a labelled dialog')
    const tiles = await p.$$eval('.ed-diagrampick-item', (t) => t.map((x) => {
      const surf = x.querySelector('.bento-thumb-surface')
      const parts = surf ? [...surf.querySelectorAll('[data-el-id^="dgprev-"]')].map((e) => e.getBoundingClientRect()) : []
      const box = surf?.getBoundingClientRect()
      return {
        kind: x.dataset.kind, name: x.textContent.trim(),
        drawn: parts.length > 0 && parts.every((r) => r.width > 0 && r.height > 0),
        inside: !!box && parts.every((r) => r.left >= box.left - 1 && r.right <= box.right + 1),
      }
    }))
    ok(tiles.length === 9, `nine tiles (${tiles.map((x) => x.kind)})`)
    ok(tiles.every((x) => x.drawn), `every tile draws its diagram (measured: ${tiles.filter((x) => !x.drawn).map((x) => x.kind) || 'all'})`)
    ok(tiles.every((x) => x.inside), 'inside its preview')
    ok(tiles.every((x) => x.name.length > 2), `and is named (${tiles.map((x) => x.name).join(', ')})`)
    ok(await p.$$eval('.ed-stage-scale [data-el-id^="dgprev-"]', (x) => x.length) === 0, 'no preview id reaches the canvas')
    ok(await p.evaluate(() => document.activeElement?.classList.contains('ed-diagrampick-item')), 'focus is on a tile')
    // six items: the process preview grows a sixth chevron
    await p.fill('.ed-diagrampick-count input', '6')
    await p.press('.ed-diagrampick-count input', 'Enter')
    await p.waitForTimeout(150)
    ok(await p.$$eval('.ed-diagrampick-item[data-kind="process"] [data-el-id$="-n5"]', (x) => x.length === 1 && x[0].getBoundingClientRect().width > 0), 'Items 6 redraws Process with a sixth chevron')
    ok(await p.$$eval('.ed-diagrampick-item[data-kind="venn"] [data-el-id$="-n3"]', (x) => x.length) === 0, 'while Venn stays at its most, three')
    ok(await p.evaluate(() => document.activeElement?.classList.contains('ed-diagrampick-item')), 'Enter in the field hands focus back to the tiles')
  })

  console.log('\n3. a click inserts one group\n')
  let snap = ''
  let inserted = []
  await run(async () => {
    const before = await slideEls(p)
    snap = canon(await p.evaluate(() => window.bento.doc))
    await p.click('.ed-diagrampick-item[data-kind="process"]')
    await p.waitForTimeout(300)
    ok(!(await p.$('.ed-diagrampick')), 'the picker closes')
    const after = await slideEls(p)
    inserted = after.slice(before.length)
    ok(after.length - before.length === 12, `twelve elements land (${after.length - before.length})`)
    const gid = inserted[0]?.groupId ?? ''
    ok(/^dg-/.test(gid) && inserted.every((e) => e.groupId === gid && e.id.startsWith(gid + '-')), `all in one dg- group (${gid})`)
    ok(inserted.every((e) => e.groupName === 'Process'), 'named Process in Layers')
    const sel = await p.evaluate(() => window.bento.selection)
    ok(canon([...sel].sort()) === canon(inserted.map((e) => e.id).sort()), 'and selected')
    // measured on the canvas, never read back from the model
    const geo = await p.evaluate((gid) => {
      const r = (id) => document.querySelector(`.ed-stage-scale [data-el-id="${CSS.escape(id)}"]`)?.getBoundingClientRect()
      const out = []
      for (let i = 0; i < 6; i++) out.push({ n: r(`${gid}-n${i}`), t: r(`${gid}-t${i}`) })
      return out.map(({ n, t }) => n && t ? { nx: n.left, nw: n.width, inside: t.left + t.width / 2 > n.left && t.left + t.width / 2 < n.right && t.top + t.height / 2 > n.top && t.top + t.height / 2 < n.bottom } : null)
    }, gid)
    ok(geo.every(Boolean) && geo.every((g) => g.nw > 20), 'every chevron and label is drawn on the canvas')
    ok(geo.every((g, i) => i === 0 || g.nx > geo[i - 1].nx), `chevrons run left to right (${geo.map((g) => g && Math.round(g.nx))})`)
    ok(geo.every((g) => g.inside), 'each label sits inside its chevron')
  })

  console.log('\n4. one undo step\n')
  await run(async () => {
    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(250)
    ok(canon(await p.evaluate(() => window.bento.doc)) === snap, '⌘Z removes the whole diagram at once')
    await p.keyboard.press(`${MOD}+Shift+z`); await p.waitForTimeout(250)
    const ids = (await slideEls(p)).map((e) => e.id)
    ok(inserted.length > 0 && inserted.every((e) => ids.includes(e.id)), '⇧⌘Z puts it back')
  })

  console.log('\n5. ⌘K and the keyboard\n')
  await run(async () => {
    await p.keyboard.press('Escape'); await p.waitForTimeout(100)
    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.press(`${MOD}+k`); await p.waitForTimeout(150)
    await p.keyboard.type('diagram'); await p.waitForTimeout(150)
    const first = await p.$eval('.ed-cmdk-list li[aria-selected="true"]', (li) => li.dataset.cmd).catch(() => '')
    ok(first === 'insert-diagram', `⌘K "diagram" offers Add a diagram… (${first})`)
    await p.keyboard.press('Enter')
    ok(await p.waitForSelector('.ed-diagrampick', { timeout: 3000 }).then(() => true, () => false), 'Enter opens the picker')
    ok(await p.evaluate(() => document.activeElement?.dataset?.kind) === 'process', 'focus is on the last kind used')
    await p.keyboard.press('+'); await p.waitForTimeout(100)
    ok(await p.$eval('.ed-diagrampick-count input', (i) => i.value) === '7', '+ raises the count')
    await p.keyboard.press('-'); await p.keyboard.press('-'); await p.waitForTimeout(100)
    ok(await p.$eval('.ed-diagrampick-count input', (i) => i.value) === '5', '− lowers it')
    const n = (await slideEls(p)).length
    await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowUp'); await p.keyboard.press('ArrowRight')
    ok(await p.evaluate(() => document.activeElement?.dataset?.kind) === 'cycle', 'arrows move through the grid')
    ok((await slideEls(p)).length === n, 'moving inserts nothing')
    await p.keyboard.press('Enter'); await p.waitForTimeout(300)
    const after = await slideEls(p)
    const cyc = after.slice(n)
    ok(cyc.length === 15 && /^dg-/.test(cyc[0]?.groupId ?? ''), `Enter inserts a five-item cycle (${cyc.length} elements)`)
    const byId = Object.fromEntries(after.map((e) => [e.id, e]))
    const links = cyc.filter((e) => /-c\d+$/.test(e.id))
    // the path's first and last on-curve points, in slide coordinates
    const ends = (el) => {
      const nums = el.d.match(/-?\d*\.?\d+(?:e-?\d+)?/g).map(Number)
      const [px, py, pw, ph] = el.pathBox
      const at = (x, y) => ({ x: el.x + (x - px) * el.w / pw, y: el.y + (y - py) * el.h / ph })
      return [at(nums[0], nums[1]), at(nums[nums.length - 2], nums[nums.length - 1])]
    }
    const onBorder = (pt, b) => {
      const inX = pt.x >= b.x - 2 && pt.x <= b.x + b.w + 2, inY = pt.y >= b.y - 2 && pt.y <= b.y + b.h + 2
      const edge = Math.min(Math.abs(pt.x - b.x), Math.abs(pt.x - b.x - b.w), Math.abs(pt.y - b.y), Math.abs(pt.y - b.y - b.h))
      return inX && inY && edge <= 2
    }
    ok(links.length === 5 && links.every((l) => l.from?.el && l.to?.el && byId[l.from.el] && byId[l.to.el]), 'five arrows, each anchored from one node to the next')
    ok(links.every((l) => { const [a, b] = ends(l); return onBorder(a, byId[l.from.el]) && onBorder(b, byId[l.to.el]) }), 'every arrow starts and ends on its nodes’ borders (within 2px)')
    ok(!(await p.$('.ed-diagrampick')), 'and the picker is gone')
    // Esc closes without inserting
    await p.keyboard.press(`${MOD}+k`); await p.waitForTimeout(150)
    await p.keyboard.type('diagram'); await p.keyboard.press('Enter'); await p.waitForTimeout(200)
    const m = (await slideEls(p)).length
    await p.keyboard.press('Escape'); await p.waitForTimeout(150)
    ok(!(await p.$('.ed-diagrampick')) && (await slideEls(p)).length === m, 'Esc closes it and inserts nothing')
    // a press on the picker's own padding drops focus to the page
    await p.keyboard.press(`${MOD}+k`); await p.waitForTimeout(150)
    await p.keyboard.type('diagram'); await p.keyboard.press('Enter'); await p.waitForTimeout(200)
    const pb = await p.locator('.ed-diagrampick').boundingBox()
    await p.mouse.click(pb.x + 4, pb.y + 4); await p.waitForTimeout(80)
    const lost = await p.evaluate(() => !!document.querySelector('.ed-diagrampick') && !document.activeElement?.closest('.ed-diagrampick'))
    await p.keyboard.press('Escape'); await p.waitForTimeout(150)
    ok(lost && !(await p.$('.ed-diagrampick')), `Esc closes it with focus on the page too (${lost ? 'focus had left' : 'focus never left'})`)
  })
  await ctx.close()

  console.log('\n6. a read-only copy\n')
  await run(async () => {
    const tmp = await open(1280)
    const doc = await fixture(tmp.p)
    await tmp.ctx.close()
    doc.collab = { role: 'reader', on: false }
    const shell = readFileSync(SHELL, 'utf8')
    const tag = '<script type="application/bento+json" id="bento-doc">'
    const at = shell.indexOf(tag) + tag.length
    const file = join(mkdtempSync(join(tmpdir(), 'bento-diagrams-')), 'reader.bento.html')
    writeFileSync(file, shell.slice(0, at) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(shell.indexOf('</' + 'script>', at)))
    const r = await open(1280, file)
    ok(await r.p.evaluate(() => document.body.classList.contains('ed-reader')), 'the copy is in reader mode')
    ok(await r.p.$$eval('[data-cmd="insert-diagram"]', (x) => x.filter((b) => b.getBoundingClientRect().width > 0).length) === 0, 'no Diagram button on screen')
    await r.p.evaluate(() => document.activeElement?.blur())
    await r.p.keyboard.press(`${MOD}+k`); await r.p.waitForTimeout(150)
    const offered = await r.p.$$eval('.ed-cmdk-list li', (li) => li.map((x) => x.dataset.cmd))
    ok(offered.length > 0 && !offered.includes('insert-diagram'), `⌘K offers no Add a diagram… (${offered.length} commands offered)`)
    await r.p.keyboard.press('Escape'); await r.p.waitForTimeout(100)
    await r.p.evaluate(() => document.querySelector('[data-cmd="insert-diagram"]')?.click()); await r.p.waitForTimeout(150)
    ok(!(await r.p.$('.ed-diagrampick')), 'and the picker will not open there, however it is asked')
    ok(await r.p.evaluate(() => window.bento.doc.slides[0].elements.length) === 1, 'the deck is untouched')
    await r.ctx.close()
  })

  console.log('\n7. a phone, both directions\n')
  for (const dir of ['ltr', 'rtl']) {
    await run(async () => {
      const m = await open(390)
      if (dir === 'rtl') {
        await m.p.evaluate(() => { try { window.bento.i18n?.setLocale('ar') } catch {} })
        await m.p.waitForTimeout(200)
        await m.p.evaluate(() => { document.documentElement.dir = 'rtl' })
      }
      const plus = await m.p.$('.ed-topbar .ed-dropdown.ed-phone-only:has([data-cmd="insert-diagram"]) > .ed-btn')
      ok(!!plus && await plus.isVisible(), `${dir}: the ＋ menu is on the bar`)
      await plus.click(); await m.p.waitForTimeout(150)
      await m.p.click('.ed-topbar [data-cmd="insert-diagram"]')
      ok(await m.p.waitForSelector('.ed-diagrampick', { timeout: 3000 }).then(() => true, () => false), `${dir}: Diagram in ＋ opens the picker`)
      const fit = await m.p.evaluate(() => {
        const pick = document.querySelector('.ed-diagrampick'), r = pick.getBoundingClientRect()
        const tiles = [...pick.querySelectorAll('.ed-diagrampick-item')].map((t) => t.getBoundingClientRect())
        return {
          page: document.scrollingElement.scrollWidth <= window.innerWidth,
          pick: r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight,
          tiles: tiles.every((t) => t.left >= r.left - 1 && t.right <= r.right + 1),
          cols: new Set(tiles.map((t) => Math.round(t.top))).size === 3,
          menu: !document.querySelector('.ed-topbar .ed-dropdown.open'),
        }
      })
      ok(fit.page && fit.pick && fit.tiles, `${dir}: inside the window, nothing scrolls sideways (${JSON.stringify(fit)})`)
      ok(fit.cols, `${dir}: three rows of three`)
      ok(fit.menu, `${dir}: the ＋ menu has closed under it`)
      await m.p.click(`.ed-diagrampick-item[data-kind="pyramid"]`); await m.p.waitForTimeout(250)
      const els = await m.p.evaluate(() => window.bento.doc.slides[0].elements)
      ok(els.length === 9, `${dir}: a tile inserts there too (${els.length - 1} elements)`)
      await m.ctx.close()
    })
  }

  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
