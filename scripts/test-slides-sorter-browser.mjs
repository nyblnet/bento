// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The slide sorter (G) and named sections, in the packaged document, with
// trusted mouse and keyboard input:
//
//   npm run build:single --prefix slides && node scripts/test-slides-sorter-browser.mjs
//
// WHAT THIS PROVES:
//   1. G opens a grid over the canvas and the notes; its tiles are the
//      PARENT slides only (a state is never a tile), and G / Esc close it;
//   2. click + Shift-click selects a range; dragging the selection after the
//      last tile moves it as one block, states right behind their parents,
//      and ONE undo puts the deck back exactly;
//   3. H hides the selection and ⌘D duplicates it, each one undo step, the
//      copies with new ids and no section of their own;
//   4. Add section names the slide's section (Enter = one commit, Esc =
//      none); the header shows in the sorter and in the slide list, with the
//      untitled section before it; collapsing it in the list hides its
//      thumbnails but keeps them in the DOM; Move section up from its header
//      menu swaps the blocks in one step; dragging a section by its header
//      moves it whole; deleting a selection takes the states along;
//      a section's first slide dropped after the previous section's last
//      slide joins it; "New slide" after a section's last slide stays in
//      that section; the toolbar's buttons and a header's caret answer
//      Enter and Space (the grid's Enter does not take them over);
//   5. a double-click opens a slide; validate() knows `section` and the
//      saved file keeps it;
//   6. read-only (a reader copy): the sorter opens to look around, and
//      nothing in it changes the deck.
//   7. (in 1) a kernel dialog or open dropdown keeps Esc from the sorter;
//      ⌘F / Ctrl+H close the sorter onto the selected slide (find works on
//      the slide view, its bar would be hidden under the grid).
// On a build without the sorter, G opens nothing and the rig stops at 1.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
  return !!cond
}
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const SHELL = fileURLToPath(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url))

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const errors = []
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  await ctx.route(/^https?:/, (r) => r.abort())
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('dialog', (d) => d.accept()) // the delete confirm
  await p.goto('file://' + SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelectorAll('.ed-sidebar .ed-thumb').length > 3)
  await p.waitForTimeout(500)

  const deck = () => p.evaluate(() => window.bento.doc.slides.map((s) => ({ id: s.id, stateOf: s.stateOf ?? null, hidden: !!s.hidden, section: s.section ?? null })))
  const json = () => p.evaluate(() => JSON.stringify(window.bento.doc.slides))
  const tile = (n) => p.locator('.ed-sorter-tile').nth(n)
  const tileIndex = (n) => tile(n).getAttribute('data-index').then(Number)
  const click = async (loc, mods = []) => {
    await loc.scrollIntoViewIfNeeded()
    const b = await loc.boundingBox()
    for (const m of mods) await p.keyboard.down(m)
    await p.mouse.click(b.x + b.width / 2, b.y + Math.min(b.height / 2, 40))
    for (const m of mods.reverse()) await p.keyboard.up(m)
    await p.waitForTimeout(120)
  }
  const undo = async () => { await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(250) }
  const contiguous = (d) => d.every((s, i) => !s.stateOf || (i > 0 && (d[i - 1].id === s.stateOf || d[i - 1].stateOf === s.stateOf)))

  console.log('\n1. G opens the sorter; its tiles are the parent slides\n')
  {
    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.press('g')
    await p.waitForTimeout(500)
    const r = await p.evaluate(() => {
      const s = document.querySelector('.ed-sorter'), c = document.querySelector('.ed-centre')
      if (!s) return null
      const a = s.getBoundingClientRect(), b = c.getBoundingClientRect()
      const slides = window.bento.doc.slides
      const idx = [...document.querySelectorAll('.ed-sorter-tile')].map((t) => Number(t.dataset.index))
      return {
        covers: Math.abs(a.left - b.left) < 1 && Math.abs(a.top - b.top) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1 && a.width > 300,
        tiles: idx.length, parents: slides.filter((x) => !x.stateOf).length, anyState: idx.some((i) => !!slides[i]?.stateOf),
        canvasHidden: getComputedStyle(document.querySelector('.ed-canvas-wrap')).visibility === 'hidden',
        pressed: document.querySelector('.ed-side-sorter')?.getAttribute('aria-pressed'),
        states: slides.filter((x) => x.stateOf).length,
      }
    })
    if (!ok(r, 'G opens a slide sorter')) throw new Error('no sorter: nothing else to check')
    ok(r.covers && r.canvasHidden, 'it covers the canvas and the notes, and the canvas underneath takes no clicks')
    ok(r.tiles === r.parents && !r.anyState && r.states > 0, `one tile per parent slide (${r.tiles} of ${r.parents}), none for the ${r.states} states`)
    ok(r.pressed === 'true', 'the sidebar\'s sorter button reads as pressed')
    // the pictures arrive in chunks: wait for all of them
    await p.waitForFunction(() => [...document.querySelectorAll('.ed-sorter-tile')].every((t) => t.querySelector('.bento-thumb-surface')))
    const box = await tile(0).locator('.bento-thumb-surface').boundingBox()
    ok(box && box.width > 150 && box.height > 80, `each tile shows the slide (${Math.round(box?.width)}×${Math.round(box?.height)})`)

    // a kernel dialog (.bkd-overlay) or an open dropdown owns its keys, as
    // the editor's MODAL says: Esc is the dialog's, not the sorter's
    for (const cls of ['bkd-overlay', 'ed-dropdown open']) {
      await p.evaluate((c) => { const d = document.createElement('div'); d.className = c; d.id = 'rig-modal'; document.body.append(d) }, cls)
      await p.keyboard.press('Escape')
      await p.waitForTimeout(150)
      const still = await p.evaluate(() => !!document.querySelector('.ed-sorter'))
      await p.evaluate(() => document.getElementById('rig-modal')?.remove())
      ok(still, `Esc under a .${cls.replace(' ', '.')} leaves the sorter open (the overlay owns its keys)`)
      if (!still) { await p.evaluate(() => document.activeElement?.blur()); await p.keyboard.press('g'); await p.waitForTimeout(400) }
    }

    // find (⌘F; Ctrl+H off a Mac) searches the slide view: the sorter steps
    // back to the selected slide and lets the chord through
    const chords = [`${MOD}+f`, ...(MOD === 'Control' ? ['Control+h'] : ['Meta+Alt+f'])]
    for (const chord of chords) {
      await p.keyboard.press('ArrowRight') // off the first slide, so "the slide it was on" means something
      await p.waitForTimeout(150)
      const cur = await p.evaluate(() => Number(document.querySelector('.ed-sidebar .ed-thumb.active')?.dataset.index ?? -1))
      await p.keyboard.press(chord)
      await p.waitForTimeout(250)
      const r2 = await p.evaluate(() => ({
        open: !!document.querySelector('.ed-sorter'),
        canvas: getComputedStyle(document.querySelector('.ed-canvas-wrap')).visibility,
        cur: Number(document.querySelector('.ed-sidebar .ed-thumb.active')?.dataset.index ?? -1),
      }))
      ok(!r2.open && r2.canvas !== 'hidden' && r2.cur === cur && cur > 0, `${chord} closes the sorter onto the slide it was on (${r2.cur})`)
      await p.keyboard.press('Escape') // a find bar, where there is one
      await p.evaluate(() => document.activeElement?.blur())
      await p.keyboard.press('g')
      await p.waitForTimeout(400)
      if (!ok(await p.evaluate(() => !!document.querySelector('.ed-sorter')), 'G opens it again')) throw new Error('sorter did not reopen')
    }
    await p.waitForFunction(() => [...document.querySelectorAll('.ed-sorter-tile')].every((t) => t.querySelector('.bento-thumb-surface')))
  }

  console.log('\n2. a range, dragged after the last tile, is one undo step\n')
  {
    const before = await json()
    await click(tile(1))
    await click(tile(3), ['Shift'])
    const sel = await p.evaluate(() => [...document.querySelectorAll('.ed-sorter-tile.selected')].map((t) => [Number(t.dataset.index), t.getAttribute('aria-selected')]))
    ok(sel.length === 3 && sel.every(([, a]) => a === 'true'), `click + Shift-click selects three tiles (${sel.map(([i]) => i)})`)
    const d0 = await deck()
    const movedIds = []
    for (const [i] of sel) { movedIds.push(d0[i].id); for (const s of d0) if (s.stateOf === d0[i].id) movedIds.push(s.id) }
    const last = tile(await p.locator('.ed-sorter-tile').count() - 1)
    await last.scrollIntoViewIfNeeded()
    const from = await tile(2).boundingBox()
    await p.mouse.move(from.x + from.width / 2, from.y + 30)
    await p.mouse.down()
    const to = await last.boundingBox()
    for (let k = 1; k <= 8; k++) await p.mouse.move(from.x + (to.x + to.width - 20 - from.x) * k / 8, from.y + 30 + (to.y + 30 - from.y - 30) * k / 8)
    await p.waitForTimeout(80)
    const marked = await p.evaluate(() => !!document.querySelector('.ed-sorter-tile.drop-after'))
    await p.mouse.up()
    await p.waitForTimeout(300)
    const d1 = await deck()
    const tail = d1.slice(d1.length - movedIds.length).map((s) => s.id)
    ok(marked, 'the drop point is drawn after the last tile while dragging')
    ok(JSON.stringify(tail) === JSON.stringify(movedIds), `the block lands at the end in its order, states included (${movedIds.length} slides)`)
    ok(contiguous(d1) && d1.length === d0.length, 'every state sits right behind its parent')
    const kept = await p.evaluate(() => document.querySelectorAll('.ed-sorter-tile.selected').length)
    ok(kept === 3, `the moved slides stay selected (${kept})`)
    await undo()
    ok(await json() === before, 'one undo puts the deck back exactly')
  }

  console.log('\n3. H hides, ⌘D duplicates; one undo step each\n')
  let plain = []
  {
    const d = await deck()
    // two plain slides (no states) next to each other, among the tiles
    const tiles = await p.evaluate(() => [...document.querySelectorAll('.ed-sorter-tile')].map((t) => Number(t.dataset.index)))
    const hasStates = (i) => d.some((s) => s.stateOf === d[i].id)
    for (let n = 1; n + 1 < tiles.length && !plain.length; n++) if (!hasStates(tiles[n]) && !hasStates(tiles[n + 1])) plain = [n, n + 1]
    const before = await json()
    await click(tile(plain[0]))
    await click(tile(plain[1]), [MOD])
    await p.keyboard.press('h')
    await p.waitForTimeout(250)
    const h = await deck()
    const ids = [d[tiles[plain[0]]].id, d[tiles[plain[1]]].id]
    ok(ids.every((id) => h.find((s) => s.id === id)?.hidden), 'H hides both selected slides')
    ok(await p.evaluate(() => document.querySelectorAll('.ed-sorter-tile.ed-sorter-hidden').length) >= 2, 'and their tiles are dimmed')
    await undo()
    ok(await json() === before, 'one undo shows both again')

    await click(tile(plain[0]))
    await click(tile(plain[1]), [MOD])
    await p.keyboard.press(`${MOD}+d`)
    await p.waitForTimeout(250)
    const c = await deck()
    const fresh = c.filter((s) => !d.some((x) => x.id === s.id))
    ok(c.length === d.length + 2 && fresh.length === 2 && fresh.every((s) => !s.section), `⌘D duplicates both: new ids, no section (${c.length - d.length} more)`)
    await undo()
    ok(await json() === before, 'one undo removes both copies')
  }

  console.log('\n4. sections\n')
  {
    const before = await json()
    // Esc on a new section's name adds nothing
    await click(tile(2))
    await p.locator('.ed-sorter-bar .ed-sorter-btn').first().click()
    await p.waitForTimeout(100)
    await p.keyboard.type('Nope')
    await p.keyboard.press('Escape')
    await p.waitForTimeout(150)
    ok(await json() === before && await p.evaluate(() => !!document.querySelector('.ed-sorter')), 'Esc in the new name adds nothing, and the sorter stays open')

    await click(tile(2))
    await p.locator('.ed-sorter-bar .ed-sorter-btn').first().click()
    await p.waitForTimeout(100)
    await p.keyboard.type('Intro')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(300)
    const i2 = await tileIndex(2)
    let d = await deck()
    ok(d[i2].section === 'Intro', `Add section names tile 3's slide "Intro" (${d[i2].section})`)
    const heads = await p.evaluate(() => ({
      sorter: [...document.querySelectorAll('.ed-sorter .ed-sec-head .ed-sec-name')].map((n) => n.textContent),
      side: [...document.querySelectorAll('.ed-sidebar .ed-sec-head .ed-sec-name')].map((n) => n.textContent),
    }))
    ok(heads.sorter.includes('Intro') && heads.side.includes('Intro'), 'its header shows in the sorter and in the slide list')
    ok(heads.sorter[0] === 'Untitled section' && heads.side[0] === 'Untitled section', 'the slides before it sit under "Untitled section"')
    await undo()
    ok(await json() === before, 'one undo removes the section')
    await p.keyboard.press(`${MOD}+Shift+z`)
    await p.waitForTimeout(250)
    ok((await deck())[i2].section === 'Intro', 'redo brings it back')

    // a second section further down
    const n = await p.locator('.ed-sorter-tile').count()
    const laterTile = Math.min(n - 2, 6)
    await click(tile(laterTile))
    await p.locator('.ed-sorter-bar .ed-sorter-btn').first().click()
    await p.waitForTimeout(100)
    await p.keyboard.type('Later')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(300)
    d = await deck()
    const laterId = d[await tileIndex(laterTile)].id

    // collapse "Intro" in the slide list: its thumbnails fold, the DOM keeps them
    const introKey = d[i2].id
    await p.locator(`.ed-sidebar .ed-sec-head[data-key="${introKey}"] .ed-sec-caret`).click()
    await p.waitForTimeout(150)
    const fold = await p.evaluate((key) => {
      const slides = window.bento.doc.slides
      const start = slides.findIndex((s) => s.id === key)
      let end = slides.findIndex((s, i) => i > start && !s.stateOf && s.section)
      if (end < 0) end = slides.length
      const thumbs = [...document.querySelectorAll('.ed-sidebar .ed-thumb')]
      const inside = thumbs.filter((t) => Number(t.dataset.index) >= start && Number(t.dataset.index) < end)
      const outside = thumbs.filter((t) => Number(t.dataset.index) < start)
      return {
        count: thumbs.length, n: slides.length, inside: inside.length,
        folded: inside.every((t) => t.getBoundingClientRect().height === 0),
        open: outside.every((t) => t.getBoundingClientRect().height > 0),
        expanded: document.querySelector(`.ed-sidebar .ed-sec-head[data-key="${key}"] .ed-sec-caret`).getAttribute('aria-expanded'),
        sorterFolded: [...document.querySelectorAll('.ed-sorter-tile')].filter((t) => Number(t.dataset.index) >= start && Number(t.dataset.index) < end).every((t) => t.getBoundingClientRect().height === 0),
      }
    }, introKey)
    ok(fold.inside > 0 && fold.folded && fold.open, `collapsing "Intro" folds its ${fold.inside} thumbnails to nothing, and only those`)
    ok(fold.count === fold.n && fold.expanded === 'false', `every thumbnail stays in the list (${fold.count} of ${fold.n}); the caret says collapsed`)
    ok(fold.sorterFolded, 'the sorter folds the same section')
    await p.locator(`.ed-sidebar .ed-sec-head[data-key="${introKey}"] .ed-sec-caret`).click()
    await p.waitForTimeout(150)

    // Move section up, from the header's ⋯ menu in the sorter
    const beforeMove = await json()
    await p.locator(`.ed-sorter .ed-sec-head[data-key="${laterId}"]`).hover()
    await p.locator(`.ed-sorter .ed-sec-head[data-key="${laterId}"] .ed-sec-more`).click()
    await p.waitForTimeout(100)
    await p.locator('.ed-ctxmenu [role="menuitem"]', { hasText: 'Move section up' }).click()
    await p.waitForTimeout(300)
    const m = await deck()
    const li = m.findIndex((s) => s.id === laterId), ii = m.findIndex((s) => s.id === introKey)
    ok(li < ii && m[li].section === 'Later' && m[ii].section === 'Intro' && contiguous(m), `"Later" now comes before "Intro", each name on its block's first slide (${li} < ${ii})`)
    await undo()
    ok(await json() === beforeMove, 'one undo swaps them back')

    // zoom out (⌘−) until the whole deck fits, then drag "Intro" by its
    // header onto the last tile: the section moves whole
    const w0 = (await tile(0).boundingBox()).width
    for (let k = 0; k < 6; k++) await p.keyboard.press(`${MOD}+Minus`)
    await p.waitForTimeout(150)
    const w1 = (await tile(0).locator('.bento-thumb-surface').boundingBox()).width
    ok(w1 < w0 - 60 && w1 >= 120, `⌘− zooms the tiles out, pictures and all (${Math.round(w0)} → ${Math.round(w1)}px)`)
    const pre = await deck()
    const introSize = pre.slice(pre.findIndex((s) => s.id === introKey), pre.findIndex((s) => s.id === laterId)).length
    const head = p.locator(`.ed-sorter .ed-sec-head[data-key="${introKey}"] .ed-sec-name`)
    const last = tile(await p.locator('.ed-sorter-tile').count() - 1)
    await last.scrollIntoViewIfNeeded()
    const hb = await head.boundingBox()
    const lb = await last.boundingBox()
    await p.mouse.move(hb.x + 10, hb.y + hb.height / 2)
    await p.mouse.down()
    for (let k = 1; k <= 8; k++) await p.mouse.move(lb.x + lb.width - 20, lb.y + 30 + (8 - k))
    await p.mouse.up()
    await p.waitForTimeout(300)
    const dr = await deck()
    const at = dr.findIndex((s) => s.id === introKey)
    ok(at === dr.length - introSize && dr[at].section === 'Intro' && dr.findIndex((s) => s.id === laterId) < at && contiguous(dr),
      `dragged by its header, "Intro" moves whole to the end (${introSize} slides from ${at})`)
    await undo()
    ok(await json() === beforeMove, 'one undo puts it back')
    await p.keyboard.press(`${MOD}+0`)
    await p.waitForTimeout(150)

    // delete a selection that includes a parent with states
    const d4 = await deck()
    const tiles = await p.evaluate(() => [...document.querySelectorAll('.ed-sorter-tile')].map((t) => Number(t.dataset.index)))
    const withStates = tiles.findIndex((i) => d4.some((s) => s.stateOf === d4[i].id))
    await click(tile(withStates))
    await click(tile(withStates - 1), [MOD])
    await p.keyboard.press('Delete')
    await p.waitForTimeout(300)
    const d5 = await deck()
    const gone = d4.length - d5.length
    ok(gone >= 3 && !d5.some((s) => s.stateOf && !d5.some((x) => x.id === s.stateOf)), `Delete removes both slides and the states with them (${gone} gone), no orphan state`)
    await undo()
    ok(d4.length === (await deck()).length, 'one undo restores them')
  }

  console.log('\n4b. at a section boundary; the sorter\'s own buttons by keyboard\n')
  {
    const sec = (d, id) => { // the section name a slide id belongs to, by the format rule
      let cur = null
      for (const s of d) { if (!s.stateOf && s.section) cur = s.section; if (s.id === id) return s.stateOf ? null : cur }
      return undefined
    }
    let d = await deck()
    const laterId = d.find((s) => s.section === 'Later')?.id
    const li = d.findIndex((s) => s.id === laterId)
    const tiles = await p.evaluate(() => [...document.querySelectorAll('.ed-sorter-tile')].map((t) => Number(t.dataset.index)))
    const lt = tiles.indexOf(li)
    ok(lt > 0 && tiles.filter((i) => i >= li).length >= 2, `"Later" starts at tile ${lt + 1} and has more than one slide`)

    // drag "Later"'s first slide onto the end half of the tile before it
    // (Intro's last slide): it joins Intro, and "Later" moves to the next slide
    const before = await json()
    await click(tile(lt))
    const from = await tile(lt).boundingBox()
    const to = await tile(lt - 1).boundingBox()
    await p.mouse.move(from.x + from.width / 2, from.y + 30)
    await p.mouse.down()
    for (let k = 1; k <= 8; k++) await p.mouse.move(from.x + from.width / 2 + (to.x + to.width - 20 - from.x - from.width / 2) * k / 8, to.y + 30)
    await p.waitForTimeout(80)
    const marked = await p.evaluate(() => !!document.querySelector('.ed-sorter-tile.drop-after'))
    await p.mouse.up()
    await p.waitForTimeout(300)
    d = await deck()
    const nextParent = d.find((s, i) => i > li && !s.stateOf)
    ok(marked, 'the drop point is drawn after the previous section\'s last slide')
    ok(sec(d, laterId) === 'Intro' && !d[li].section && nextParent?.section === 'Later',
      `"Later"'s first slide dragged after Intro's last joins Intro; "Later" goes on from the next slide (${sec(d, laterId)}, ${nextParent?.section})`)
    await undo()
    ok(await json() === before, 'one undo puts it back')

    // "New slide" from the slide list's menu on the slide right before
    // "Later" goes after that slide and stays in its section
    const prevSec = sec(d = await deck(), d[li - 1].stateOf ? d.find((s) => s.id === d[li - 1].stateOf).id : d[li - 1].id)
    const thumb = p.locator(`.ed-sidebar .ed-thumb[data-index="${li - 1}"]`)
    await thumb.scrollIntoViewIfNeeded()
    const tb = await thumb.boundingBox()
    await p.mouse.click(tb.x + tb.width / 2, tb.y + tb.height / 2, { button: 'right' })
    await p.waitForTimeout(150)
    await p.locator('.ed-ctxmenu [role="menuitem"]').filter({ hasText: 'New slide' }).first().click()
    await p.waitForTimeout(150)
    await p.locator('.ed-layoutpick-item').first().click()
    await p.waitForTimeout(300)
    d = await deck()
    const made = d[li]
    ok(d.length === JSON.parse(before).length + 1 && made && made.id !== laterId && !made.section && sec(d, made.id) === prevSec && d[li + 1]?.id === laterId && d[li + 1].section === 'Later',
      `"New slide" after a section's last slide stays in that section (${sec(d, made?.id)}), "Later" still starts with its own slide`)
    await undo()
    ok(await json() === before, 'one undo removes it')
    if (!(await p.evaluate(() => !!document.querySelector('.ed-sorter')))) { await p.evaluate(() => document.activeElement?.blur()); await p.keyboard.press('g'); await p.waitForTimeout(300) }

    // the toolbar's buttons and a header's caret work from the keyboard
    await click(tile(1))
    const n0 = (await deck()).length
    await p.locator('.ed-sorter-bar .ed-sorter-btn').nth(1).focus()
    await p.keyboard.press('Space')
    await p.waitForTimeout(250)
    const n1 = (await deck()).length
    ok(n1 === n0 + 1 && await p.evaluate(() => !!document.querySelector('.ed-sorter')), `Space on the focused Duplicate button duplicates (${n0} → ${n1})`)
    await undo()
    await click(tile(1))
    await p.locator('.ed-sorter-bar .ed-sorter-btn').nth(1).focus()
    await p.keyboard.press('Enter')
    await p.waitForTimeout(250)
    const n2 = (await deck()).length
    ok(n2 === n0 + 1 && await p.evaluate(() => !!document.querySelector('.ed-sorter')), `Enter on it duplicates too, and the sorter stays open (${n0} → ${n2})`)
    await undo()
    ok(await json() === before, 'each was one undo step')
    const caret = p.locator(`.ed-sorter .ed-sec-head[data-key="${laterId}"] .ed-sec-caret`)
    await caret.focus()
    await p.keyboard.press('Enter')
    await p.waitForTimeout(200)
    const folded = await caret.getAttribute('aria-expanded')
    ok(folded === 'false' && await p.evaluate(() => !!document.querySelector('.ed-sorter')), 'Enter on a header\'s caret collapses the section')
    await p.locator(`.ed-sorter .ed-sec-head[data-key="${laterId}"] .ed-sec-caret`).focus()
    await p.keyboard.press('Enter')
    await p.waitForTimeout(200)
    ok(await p.locator(`.ed-sorter .ed-sec-head[data-key="${laterId}"] .ed-sec-caret`).getAttribute('aria-expanded') === 'true', 'and Enter again expands it')
  }

  console.log('\n5. open a slide; the format\n')
  {
    const want = await tileIndex(4)
    await tile(4).scrollIntoViewIfNeeded()
    await tile(4).dblclick()
    await p.waitForTimeout(300)
    const r = await p.evaluate(() => ({ open: !!document.querySelector('.ed-sorter'), active: Number(document.querySelector('.ed-sidebar .ed-thumb.active')?.dataset.index), pressed: document.querySelector('.ed-side-sorter')?.getAttribute('aria-pressed') }))
    ok(!r.open && r.active === want && r.pressed === 'false', `a double-click opens that slide (${r.active}) and closes the sorter`)
    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.press('g')
    await p.waitForTimeout(200)
    const opened = await p.evaluate(() => !!document.querySelector('.ed-sorter'))
    await p.keyboard.press('Escape')
    await p.waitForTimeout(150)
    ok(opened && !(await p.evaluate(() => !!document.querySelector('.ed-sorter'))), 'G opens it again and Esc closes it')
    await p.keyboard.press('g'); await p.waitForTimeout(200); await p.keyboard.press('g'); await p.waitForTimeout(150)
    ok(!(await p.evaluate(() => !!document.querySelector('.ed-sorter'))), 'and G closes it too')
    const v = await p.evaluate(() => {
      const rep = window.bento.validate()
      const all = JSON.stringify(rep)
      return { unknown: /unknown-key[^"]*section|section[^"]*unknown-key/.test(all), file: window.bento.serialize().includes('"section":"Intro"') }
    })
    ok(!v.unknown, 'validate() knows Slide.section')
    ok(v.file, 'the saved file keeps the section names')
  }

  console.log('\n6. read-only: look, never change\n')
  {
    const doc = await p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.collab = { role: 'reader', on: false }; return d })
    const shell = readFileSync(SHELL, 'utf8')
    const open = '<script type="application/bento+json" id="bento-doc">'
    const at = shell.indexOf(open) + open.length
    const file = join(mkdtempSync(join(tmpdir(), 'bento-sorter-')), 'reader.bento.html')
    writeFileSync(file, shell.slice(0, at) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(shell.indexOf('</' + 'script>', at)))
    const r = await ctx.newPage()
    r.on('pageerror', (e) => errors.push(e.message))
    r.on('dialog', (dl) => dl.accept())
    await r.goto('file://' + file)
    await r.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-topbar') && !document.getElementById('bento-splash'))
    await r.waitForTimeout(300)
    ok(await r.evaluate(() => document.body.classList.contains('ed-reader')), 'the reader copy is read-only')
    const before = await r.evaluate(() => JSON.stringify(window.bento.doc.slides))
    await r.evaluate(() => document.activeElement?.blur())
    await r.keyboard.press('g')
    await r.waitForTimeout(400)
    const ro = await r.evaluate(() => ({
      open: !!document.querySelector('.ed-sorter'),
      disabled: [...document.querySelectorAll('.ed-sorter-bar .ed-sorter-btn')].every((b) => b.disabled),
      draggable: [...document.querySelectorAll('.ed-sorter-tile, .ed-sorter .ed-sec-head')].some((t) => t.draggable),
      menus: document.querySelectorAll('.ed-sec-more').length,
      heads: document.querySelectorAll('.ed-sorter .ed-sec-head').length,
    }))
    ok(ro.open && ro.heads >= 2, 'the sorter opens, with its sections')
    ok(ro.disabled && !ro.draggable && ro.menus === 0, 'its edit buttons are disabled, nothing drags, headers have no menu')
    const t1 = r.locator('.ed-sorter-tile').nth(1)
    const b1 = await t1.boundingBox()
    await r.mouse.click(b1.x + 20, b1.y + 20)
    await r.waitForTimeout(100)
    for (const k of ['Delete', 'h', `${MOD}+d`]) { await r.keyboard.press(k); await r.waitForTimeout(150) }
    await r.locator('.ed-sorter .ed-sec-head .ed-sec-name').nth(1).dblclick()
    await r.waitForTimeout(100)
    ok(!(await r.evaluate(() => !!document.querySelector('.ed-sec-rename'))), 'a double-click on a name does not rename it')
    ok(await r.evaluate(() => JSON.stringify(window.bento.doc.slides)) === before, 'Delete, H and ⌘D change nothing')
    await r.close()
  }

  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join('; ') : ''}`)
} catch (e) {
  if (!failures) ok(false, `the rig stopped: ${e.message}`)
  else console.log(`  (stopped: ${e.message})`)
} finally { await browser.close() }

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
