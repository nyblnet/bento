// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// GETTING AROUND A SPACE, in the built shell: favorites, Recent, the outline
// and the `toc` block, driven with trusted input in headless Chromium.
//
//   npm run build:single --prefix spaces && npm run build:sealtest --prefix spaces \
//     && node scripts/test-spaces-nav-browser.mjs
//
// What it proves, each on the packaged document:
//   1. FAVORITES are the reader's: starred from a tree row's star, ⇧⌘F and the
//      page ⋯ menu; reordered by a real drag; still there after a reload in the
//      same profile; ABSENT in a fresh profile; stored as page ids only (no
//      title in storage); and a deleted page drops out of the list without an
//      error, and comes back with ⌘Z.
//   2. RECENT: ⌘K with nothing typed lists the pages opened last, newest
//      first, the page in view left out; the arrows and Enter open one.
//   3. THE OUTLINE floats in the margin beside the column (measured: never
//      over it), follows REAL wheel scrolling (the scroll-spy marks the
//      heading at the top), jumps on click (the heading lands at the top,
//      measured with getBoundingClientRect), shrinks to a rail that opens on
//      hover when the room is short, and is gone on a phone-width screen; the
//      page ⋯ → Outline menu jumps too.
//   4. THE TOC BLOCK lists the page's headings live, a click scrolls to the
//      heading without changing page, and one inserted from the / menu is a
//      real `toc` block with its readable fallback line.
//   5. ADDITIVITY: the shell's unknown-type path — the one every build without
//      `toc` takes — shows the fallback line and keeps the block through a
//      save. With SPACES_OLD_SHELL pointing at a build from before this
//      feature, the same rows run on that real older build.
//   6. A SEALED space (build:sealtest, identity seal) writes nothing about its
//      favorites or Recent to localStorage, and removes what an unsealed
//      session of the same space had stored.
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { openSealed, scanIndexedDB } from './lib/sealed-boot.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
const ok = (cond, what, detail) => {
  checks++
  if (cond) console.log(`  ok    ${what}`)
  else { failures++; console.log(`  FAIL  ${what}${detail !== undefined ? `\n        ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`) }
}

const SHELL = fileURLToPath(new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url))
const DOC_ID = `nav-rig-${Date.now()}`
const dir = mkdtempSync(join(tmpdir(), 'bento-spaces-nav-'))

// ---- the space under test ----------------------------------------------------
const LOREM = 'Bento keeps the whole space in one file, so a long page has to be easy to move around in. '.repeat(7)
const SECTIONS = ['Goals', 'Design', 'Rollout', 'Risks', 'Open questions']
function spaceDoc(docId = DOC_ID, tocType = 'toc') {
  const blocks = []
  let n = 0
  const b = (type, html, extra = {}) => blocks.push({ id: `b${++n}`, type, html, ...extra })
  b('p', `Intro. ${LOREM}`)
  blocks.push({ id: 'toc1', type: tocType, html: 'Table of contents' })
  for (const [i, sec] of SECTIONS.entries()) {
    blocks.push({ id: `h-${i}`, type: 'h1', html: sec })
    b('p', LOREM); b('p', LOREM)
    blocks.push({ id: `h-${i}-d`, type: 'h2', html: `${sec} in detail` })
    b('p', LOREM); b('p', LOREM)
  }
  b('p', 'The end.')
  return {
    format: 'bento/spaces', version: 1, docId, title: 'Nav rig', home: 'pa',
    pages: [
      { id: 'pa', title: 'Handbook', blocks },
      { id: 'pb', title: 'Second page', blocks: [{ id: 'c1', type: 'p', html: 'two' }] },
      { id: 'pc', title: 'Child page', parent: 'pb', blocks: [{ id: 'c2', type: 'p', html: 'three' }] },
      { id: 'pd', title: 'Fourth page', blocks: [{ id: 'c3', type: 'p', html: 'four' }] },
    ],
  }
}

/** A shell with a FIXED document (and so a fixed docId across reloads). */
function shellWith(doc, shellPath = SHELL, name = 'nav.bento.html') {
  const html = readFileSync(shellPath, 'utf8')
  const open = '<scr' + 'ipt type="application/bento+json" id="bento-doc">'
  const at = html.indexOf(open)
  const end = html.indexOf('</scr' + 'ipt>', at + open.length)
  if (at < 0 || end < 0) throw new Error('no #bento-doc block in the shell')
  const out = join(dir, name)
  writeFileSync(out, html.slice(0, at + open.length) + JSON.stringify(doc).replace(/</g, '\\u003c') + html.slice(end))
  return pathToFileURL(out).href
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const URL_A = shellWith(spaceDoc())

async function openSpace(context, url = URL_A) {
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => d.accept())
  // a control that is not there fails its section in seconds, not in 30
  page.setDefaultTimeout(8000)
  await page.goto(url)
  await page.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-doctitle'), null, { timeout: 30000 })
  return { page, errors }
}
const newContext = (o = {}) => browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, ...o })
const favTitles = (page) => page.$$eval('.sp-favs .sp-fav-row', (rs) => rs.map((r) => r.textContent.trim()))
const pageId = (page) => page.evaluate(() => document.querySelector('.sp-tree .sp-treelink.sp-here')?.getAttribute('href')?.slice(3))
const treeRow = (id) => `.sp-tree:not(.sp-fav-list) .sp-treelink[href="#p/${id}"]`

/**
 * One section of rows. A section that cannot finish — a control this build
 * does not have — is a RED ROW, never a crash, so every later section still
 * runs and a build without the feature reports what it lacks row by row.
 */
async function section(title, fn) {
  console.log(`\n${title}`)
  try { await fn() } catch (e) { ok(false, `${title}: could not finish — ${String(e.message).split('\n')[0]}`) }
}
let ctxA = null

try {
  ctxA = await newContext()
  await ctxA.route(/^https?:/, (r) => r.abort())

  // ==== 1. favorites ===========================================================
  await section('favorites — starred three ways, reordered, kept by this reader only', async () => {
  const { page, errors } = await openSpace(ctxA)
  ok(!(await page.$('.sp-favs')), 'no Favorites section until something is starred')
  ok(!(await page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('bento-sp-nav:')))),
    'opening a space and doing nothing writes nothing (a never-saved space mints a new docId every load)')

  await page.hover(treeRow('pb'))
  await page.click(`${treeRow('pb')} .sp-rowstar`)
  ok(JSON.stringify(await favTitles(page)) === '["Second page"]', 'a tree row\'s star adds the page', await favTitles(page))

  await page.locator('.sp-main').click({ position: { x: 20, y: 20 } })
  await page.keyboard.press('Control+Shift+F')
  ok(JSON.stringify(await favTitles(page)) === '["Second page","Handbook"]', '⇧⌘F stars the page in view, at the end', await favTitles(page))
  ok(await page.evaluate(() => !document.querySelector('.sp-findbar')), '⇧⌘F did not also open find (⌘F keeps it)')

  await page.hover(treeRow('pc'))
  await page.click(`${treeRow('pc')} .sp-rowmore`)
  await page.getByRole('menuitem', { name: 'Add to favorites' }).click()
  ok(JSON.stringify(await favTitles(page)) === '["Second page","Handbook","Child page"]', 'the page ⋯ menu\'s "Add to favorites" adds it', await favTitles(page))

  // a real drag (Playwright drives Chromium's own drag and drop)
  await page.dragAndDrop('.sp-fav-row[data-fav="pc"]', '.sp-fav-row[data-fav="pb"]', { targetPosition: { x: 30, y: 4 } })
  ok(JSON.stringify(await favTitles(page)) === '["Child page","Second page","Handbook"]', 'dragging a favorite onto another puts it before that one', await favTitles(page))

  // a fourth, then unstar it from the Favorites list itself
  await page.hover(treeRow('pd'))
  await page.click(`${treeRow('pd')} .sp-rowstar`)
  await page.hover('.sp-fav-row[data-fav="pd"]')
  await page.click('.sp-fav-row[data-fav="pd"] .sp-rowstar')
  ok(JSON.stringify(await favTitles(page)) === '["Child page","Second page","Handbook"]', 'the star on a favorite removes it', await favTitles(page))

  // a page dragged from the tree onto the list joins it where it is dropped
  await page.dragAndDrop(treeRow('pd'), '.sp-fav-row[data-fav="pb"]', { targetPosition: { x: 30, y: 4 } })
  ok(JSON.stringify(await favTitles(page)) === '["Child page","Fourth page","Second page","Handbook"]', 'a page dragged from the tree onto Favorites is starred there', await favTitles(page))
  ok(await page.evaluate(() => !window.bento.doc.pages.find((p) => p.id === 'pd').parent), '…and the drop did not also re-parent it in the tree')
  await page.hover('.sp-fav-row[data-fav="pd"]')
  await page.click('.sp-fav-row[data-fav="pd"] .sp-rowstar')

  // collapsible
  await page.click('.sp-favs-head')
  // the SECTION's height, not a row's: a closed <details> hides its content
  // through content-visibility, and a row inside keeps a layout box
  const shut = await page.$eval('.sp-favs', (d) => ({ open: d.open, h: d.getBoundingClientRect().height, head: d.querySelector('summary').getBoundingClientRect().height }))
  ok(!shut.open && shut.h <= shut.head + 1, 'the section collapses to its heading', shut)
  await page.click('.sp-favs-head')

  const stored = await page.evaluate((k) => localStorage.getItem(k), `bento-sp-nav:${DOC_ID}`)
  let parsed = null
  try { parsed = JSON.parse(stored) } catch { /* reported below */ }
  ok(JSON.stringify(parsed?.fav) === '["pc","pb","pa"]', 'stored under this space\'s docId, as page ids in the reader\'s order', stored)
  const allStorage = await page.evaluate(() => Object.keys(localStorage).map((k) => localStorage.getItem(k)).join('\n'))
  ok(!/Handbook|Second page|Child page/.test(allStorage), 'no page TITLE is anywhere in reader storage')
  const docJson = await page.evaluate(() => JSON.stringify(window.bento.doc))
  ok(!/"fav"|bento-sp-nav/.test(docJson) && !/favorite/i.test(docJson), 'nothing about the stars is in the document')

  await page.reload()
  await page.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-doctitle'))
  ok(JSON.stringify(await favTitles(page)) === '["Child page","Second page","Handbook"]', 'after a reload, the same profile sees the same favorites in the same order', await favTitles(page))

  // the browser keeps a bounded number of spaces' lists: past 100, those with
  // no stars go first, then the least recently used — never this space's
  await page.evaluate(() => {
    for (let i = 0; i < 120; i++) {
      localStorage.setItem(`bento-sp-nav:old-${i}`, JSON.stringify({ fav: i === 3 ? ['x'] : [], recent: ['y'], at: i }))
    }
  })
  await page.click(treeRow('pd'))
  const kept = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('bento-sp-nav:')))
  ok(kept.length === 100 && kept.includes(`bento-sp-nav:${DOC_ID}`) && kept.includes('bento-sp-nav:old-3') && !kept.includes('bento-sp-nav:old-0'),
    'at most 100 spaces\' lists are kept: this one, and a starred one, survive; the oldest unstarred go', kept.length)
  await page.evaluate(() => { for (let i = 0; i < 120; i++) localStorage.removeItem(`bento-sp-nav:old-${i}`) })
  await page.click(treeRow('pa'))

  {
    const fresh = await newContext()
    await fresh.route(/^https?:/, (r) => r.abort())
    const o = await openSpace(fresh)
    ok(!(await o.page.$('.sp-favs')), 'a FRESH profile opening the same file sees no favorites')
    await fresh.close()
  }

  // a deleted page drops out; ⌘Z brings the star back with the page
  await page.hover(treeRow('pc'))
  await page.click(`${treeRow('pc')} .sp-rowmore`)
  await page.getByRole('menuitem', { name: /^(Delete|Move to Trash)/ }).click()
  await page.waitForTimeout(150)
  ok(JSON.stringify(await favTitles(page)) === '["Second page","Handbook"]', 'deleting a favorited page drops it from Favorites', await favTitles(page))
  await page.locator('.sp-main').click({ position: { x: 20, y: 20 } })
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(150)
  ok(JSON.stringify(await favTitles(page)) === '["Child page","Second page","Handbook"]', '⌘Z restores the page, and its star with it', await favTitles(page))
  ok(errors.length === 0, 'no page errors', errors)

  await page.close()
  })

  // ==== 2. Recent ================================================================
  await section('Recent — ⌘K with nothing typed', async () => {
  const { page } = await openSpace(ctxA)
  await page.click(treeRow('pd'))
  await page.click(treeRow('pc'))
  await page.click(treeRow('pb'))
  await page.locator('.sp-main').click({ position: { x: 20, y: 20 } })
  await page.keyboard.press('Control+k')
  await page.waitForSelector('.sp-recent')
  const recent = await page.$$eval('.sp-recent strong', (s) => s.map((x) => x.textContent))
  ok(JSON.stringify(recent.slice(0, 3)) === '["Child page","Fourth page","Handbook"]', 'newest first, the page in view left out', recent)
  ok(await page.$eval('.sp-results-cap', (c) => c.textContent === 'Recent'), 'under a "Recent" caption')
  ok(await page.$eval('.sp-recent', (b) => b.querySelector('.sp-result-txt span').textContent === 'Second page'), 'a page shows where it lives (Child page, in Second page)')
  await page.keyboard.type('fourth')
  ok(!(await page.$('.sp-recent')) && (await page.$$('.sp-result')).length > 0, 'typing replaces Recent with the search')
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Backspace')
  ok((await page.$$('.sp-recent')).length === recent.length, 'clearing the query brings Recent back')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(100)
  ok((await pageId(page)) === 'pd', '↓ then Enter opens the second recent page', await pageId(page))
  ok(JSON.parse(await page.evaluate((k) => localStorage.getItem(k), `bento-sp-nav:${DOC_ID}`)).recent[0] === 'pd', 'and it is now the newest in storage')
  await page.close()
  })

  // ==== 3. the outline ===========================================================
  let page, errors
  await section('the outline — in the margin, following real scrolling', async () => {
  ;({ page, errors } = await openSpace(ctxA))
  await page.click(treeRow('pa'))
  await page.waitForSelector('.sp-outline:not([hidden])')
  const geo = await page.evaluate(() => {
    const ol = document.querySelector('.sp-outline').getBoundingClientRect()
    const col = document.querySelector('.sp-page-inner').getBoundingClientRect()
    const main = document.querySelector('.sp-main').getBoundingClientRect()
    return { ol: { l: ol.left, r: ol.right, w: ol.width, t: ol.top }, col: { r: col.right }, main: { r: main.right, t: main.top }, cls: document.querySelector('.sp-outline').className }
  })
  ok(/sp-ol-full/.test(geo.cls), 'at 1440px with the page list open, the full list', geo.cls)
  ok(geo.ol.l >= geo.col.r + 40 && geo.ol.r <= geo.main.r, 'it sits in the margin, clear of the column (and of the comment markers beside it)', geo)
  const rows = await page.$$eval('.sp-ol-row', (r) => r.map((x) => x.textContent))
  ok(JSON.stringify(rows) === JSON.stringify(SECTIONS.flatMap((s) => [s, `${s} in detail`])), 'it lists the page\'s headings in order', rows)

  /** wheel down until `id`'s heading is near the top of the scroller; real input */
  async function wheelTo(id) {
    await page.mouse.move(700, 500)
    for (let i = 0; i < 200; i++) {
      const top = await page.evaluate((h) => {
        const el = document.querySelector(`[data-block-id="${h}"]`)
        return el.getBoundingClientRect().top - document.querySelector('.sp-main').getBoundingClientRect().top
      }, id)
      if (top < 50) return top
      await page.mouse.wheel(0, Math.min(120, Math.max(20, top - 30)))
      await page.waitForTimeout(40)
    }
    return null
  }
  const active = () => page.$eval('.sp-ol-row.sp-on', (r) => r.textContent).catch(() => null)
  for (const [id, want] of [['h-1', 'Design'], ['h-2-d', 'Rollout in detail'], ['h-4', 'Open questions']]) {
    const top = await wheelTo(id)
    await page.waitForTimeout(80)
    ok(top !== null && (await active()) === want, `wheel-scrolled until "${want}" is at the top (${top === null ? 'never' : Math.round(top) + 'px'}): the spy marks it`, await active())
  }
  ok(await page.$eval('.sp-ol-row.sp-on', (r) => r.getAttribute('aria-current') === 'location'), 'the current row says so to a screen reader (aria-current)')
  const pinned = await page.$eval('.sp-outline', (n) => n.getBoundingClientRect().top - document.querySelector('.sp-main').getBoundingClientRect().top)
  ok(pinned >= 20 && pinned <= 40, 'scrolled down, the outline stays pinned near the top', pinned)

  await page.click('.sp-ol-row[data-heading="h-1-d"]')
  await page.waitForTimeout(900)
  const landed = await page.evaluate(() => document.querySelector('[data-block-id="h-1-d"]').getBoundingClientRect().top - document.querySelector('.sp-main').getBoundingClientRect().top)
  ok(landed >= 0 && landed <= 48, 'clicking a row scrolls its heading to the top (measured)', landed)
  ok((await active()) === 'Design in detail', 'and marks it', await active())

  // the page ⋯ → Outline menu
  await page.hover(treeRow('pa'))
  await page.click(`${treeRow('pa')} .sp-rowmore`)
  await page.getByRole('menuitem', { name: 'Outline' }).click()
  await page.getByRole('menuitem', { name: 'Risks in detail' }).click()
  await page.waitForTimeout(900)
  const viaMenu = await page.evaluate(() => document.querySelector('[data-block-id="h-3-d"]').getBoundingClientRect().top - document.querySelector('.sp-main').getBoundingClientRect().top)
  ok(viaMenu >= 0 && viaMenu <= 48, 'page ⋯ → Outline → a heading scrolls there', viaMenu)

  // less room: the rail, which opens on hover
  await page.setViewportSize({ width: 1180, height: 860 })
  await page.waitForTimeout(250)
  const rail = await page.$eval('.sp-outline', (n) => ({ cls: n.className, w: n.getBoundingClientRect().width, txt: n.querySelector('.sp-ol-txt').getBoundingClientRect().width }))
  ok(/sp-ol-mini/.test(rail.cls) && rail.w <= 32 && rail.txt === 0, 'with less room it is a rail of dashes, no words', rail)
  await page.hover('.sp-outline')
  await page.waitForTimeout(100)
  const opened = await page.$eval('.sp-outline', (n) => ({ w: n.getBoundingClientRect().width, txt: n.querySelector('.sp-ol-txt').getBoundingClientRect().width }))
  ok(opened.w > 200 && opened.txt > 0, 'hovering the rail opens it into the list', opened)
  await page.mouse.move(600, 500)

  await page.setViewportSize({ width: 700, height: 860 })
  await page.waitForTimeout(250)
  ok(await page.$eval('.sp-outline', (n) => n.getBoundingClientRect().width === 0), 'on a phone-width screen it is not drawn (page ⋯ → Outline is the way there)')
  await page.setViewportSize({ width: 1440, height: 900 })

  })

  // ==== 4. the toc block =======================================================
  await section('the toc block', async () => {
  if (!page) ({ page, errors } = await openSpace(ctxA))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => document.querySelector('.sp-main').scrollTo(0, 0))
  await page.waitForTimeout(100)
  const tocLinks = await page.$$eval('.sp-b-toc a', (a) => a.map((x) => [x.textContent, x.getAttribute('href')]))
  ok(tocLinks.length === 10 && tocLinks[0][0] === 'Goals' && tocLinks[0][1] === '#p/pa/h-0', 'it lists every heading as a block-anchor link', tocLinks.slice(0, 2))
  await page.click('.sp-b-toc a[data-toc="h-3"]')
  await page.waitForTimeout(900)
  const tocLanded = await page.evaluate(() => document.querySelector('[data-block-id="h-3"]').getBoundingClientRect().top - document.querySelector('.sp-main').getBoundingClientRect().top)
  ok(tocLanded >= 0 && tocLanded <= 48 && (await pageId(page)) === 'pa', 'clicking an entry scrolls to that heading, on the same page', tocLanded)

  // insert one from the / menu on a fresh line at the end of the page
  await page.locator('[data-edit]', { hasText: 'The end.' }).click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/')
  await page.waitForSelector('.sp-pop .sp-find')
  await page.keyboard.type('contents')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(200)
  const inserted = await page.evaluate(() => window.bento.doc.pages[0].blocks.filter((b) => b.type === 'toc').map((b) => ({ id: b.id, html: b.html })))
  ok(inserted.length === 2 && inserted[1].html === 'Table of contents', 'the / menu inserts a real toc block with its fallback line', inserted)
  const second = await page.$$eval('.sp-b-toc', (t) => t[1]?.querySelectorAll('a').length ?? 0)
  ok(second === 10, 'and it draws the page\'s headings straight away', second)

  // A HEADING RENAMED IN PLACE: typing commits without a repaint, so a list
  // drawn only at paint kept the old words until something else repainted
  await page.locator('[data-edit="h-1"]').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' notes')
  // a typing run closes after 600ms idle (store.ts RUN_IDLE_MS); that is the
  // moment the outline, and so the block, learn the new words
  await page.waitForTimeout(900)
  const live = await page.$eval('.sp-b-toc a[data-toc="h-1"]', (a) => a.textContent).catch(() => null)
  ok(live === 'Design notes', 'a heading typed in place is renamed in the toc block when the typing run closes, not at the next repaint', live)

  // BACKSPACE AT THE START OF THE LINE BELOW A TOC: the toc is not text, so
  // the line must not be merged into its hidden fallback (where it vanished)
  await page.evaluate(() => document.querySelector('.sp-main').scrollTo(0, 0))
  await page.locator('[data-edit="h-0"]').click()
  await page.keyboard.press('Home')
  await page.keyboard.press('Backspace')
  await page.waitForTimeout(150)
  const bs = await page.evaluate(() => {
    const bl = window.bento.doc.pages[0].blocks
    return { toc: bl.find((b) => b.id === 'toc1') ?? null, line: bl.find((b) => b.id === 'h-0')?.html ?? null }
  })
  ok(bs.line === 'Goals' && !(bs.toc && /Goals/.test(bs.toc.html)),
    'backspace at the start of the line below a toc keeps the line\'s words where they can be seen', bs)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(150)
  ok(await page.evaluate(() => window.bento.doc.pages[0].blocks.some((b) => b.id === 'toc1' && b.type === 'toc')), '…and ⌘Z brings the toc back')

  // TURN INTO on a line with words: they are kept (as the readable fallback),
  // not overwritten, and turning it back gives them back
  await page.locator('[data-edit="b2"]').click()
  await page.keyboard.press('Control+/')
  await page.getByText('Turn into…').click()
  await page.waitForSelector('.sp-pop .sp-find')
  await page.keyboard.type('contents')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(200)
  const turned = await page.evaluate(() => window.bento.doc.pages[0].blocks.find((b) => b.id === 'b2'))
  ok(turned?.type === 'toc' && /^Bento keeps/.test(turned.html), 'Turn into → Table of contents keeps the line\'s words as its fallback', turned && { type: turned.type, html: turned.html.slice(0, 20) })
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(150)
  ok(errors.length === 0, 'no page errors', errors)
  })
  await ctxA.close()

  // ==== 5. additivity ===========================================================
  await section('additivity — what a build without `toc` does with one', async () => {
  async function olderBuild(url, label, type) {
    const ctx = await newContext()
    await ctx.route(/^https?:/, (r) => r.abort())
    const o = await openSpace(ctx, url)
    const shown = await o.page.$eval('[data-block-id="toc1"]', (el) => el.textContent.trim()).catch(() => null)
    ok(shown === 'Table of contents', `${label}: the block is drawn as its readable line`, shown)
    const saved = await o.page.evaluate(async () => {
      const html = await window.bento.serialize()
      const m = html.match(/<script type="application\/bento\+json" id="bento-doc">([\s\S]*?)<\/script>/)
      return m ? JSON.parse(m[1]).pages[0].blocks.find((b) => b.id === 'toc1') : null
    })
    ok(!!saved && saved.type === type && saved.html === 'Table of contents',
      `${label}: a save keeps the block — id, type and line`, saved)
    ok(o.errors.length === 0, `${label}: no page errors`, o.errors)
    await ctx.close()
  }
  // the unknown-type path every build without the type takes (render.ts default)
  await olderBuild(shellWith(spaceDoc(`${DOC_ID}-u`, 'toc-from-a-later-build'), SHELL, 'unknown.bento.html'), 'this shell, a type it does not know', 'toc-from-a-later-build')
  if (process.env.SPACES_OLD_SHELL && existsSync(process.env.SPACES_OLD_SHELL)) {
    await olderBuild(shellWith(spaceDoc(`${DOC_ID}-o`), process.env.SPACES_OLD_SHELL, 'older.bento.html'), 'a real build from before toc', 'toc')
  } else {
    console.log('  --    a real pre-toc build: set SPACES_OLD_SHELL to its Bento_Spaces.bento.html to add those rows')
  }

  })

  // ==== 5b. a password set mid-session ============================================
  // Setting a password clears the space's versions and recovery copy at once
  // (doccmds.ts); its stored lists go with them, not at the next star.
  await section('a password set on an open space removes its stored lists at once', async () => {
    const ctx = await newContext()
    await ctx.route(/^https?:/, (r) => r.abort())
    const docId = `${DOC_ID}-pw`
    const { page, errors } = await openSpace(ctx, shellWith(spaceDoc(docId), SHELL, 'pw.bento.html'))
    const stored = () => page.evaluate((k) => localStorage.getItem(k), `bento-sp-nav:${docId}`)
    await page.hover(treeRow('pb'))
    await page.click(`${treeRow('pb')} .sp-rowstar`)
    ok(/"pb"/.test((await stored()) ?? ''), 'control: before the password, the star is stored')
    await page.locator('.sp-savemenu').click()
    await page.getByText('Encrypt with password…', { exact: true }).click()
    const pw = page.locator('input[type=password]')
    await pw.nth(0).fill('correct horse')
    await pw.nth(1).fill('correct horse')
    await pw.nth(1).press('Enter')
    await page.waitForFunction(() => document.querySelectorAll('input[type=password]').length === 0)
    ok((await stored()) === null, 'setting the password deletes this space\'s stored lists', await stored())
    await page.click(treeRow('pd'))
    await page.hover(treeRow('pd'))
    await page.click(`${treeRow('pd')} .sp-rowstar`)
    ok((await stored()) === null && JSON.stringify(await favTitles(page)) === '["Second page","Fourth page"]',
      'and from then on the lists are kept in memory only', [await stored(), await favTitles(page)])
    ok(errors.length === 0, 'no page errors', errors)
    await ctx.close()
  })

  // ==== 6. sealed ===============================================================
  await section('a sealed space keeps its lists in memory', async () => {
    const sealedDoc = spaceDoc(`${DOC_ID}-s`)
    const first = await openSealed(browser, 'spaces', { sealed: false, doc: sealedDoc, viewport: { width: 1440, height: 900 } })
    const key = `bento-sp-nav:${sealedDoc.docId}`
    await first.page.keyboard.press('Control+Shift+F')
    ok(!!(await first.page.evaluate((k) => localStorage.getItem(k), key)), 'control: UNSEALED, the same space stores its lists')
    await first.page.close()
    const sealed = await openSealed(browser, 'spaces', { context: first.context, url: first.url })
    const p = sealed.page
    ok(!(await p.evaluate((k) => localStorage.getItem(k), key)), 'a SEALED boot of the same space removes what the unsealed session stored')
    await p.click(treeRow('pb'))
    await p.hover(treeRow('pc'))
    await p.click(`${treeRow('pc')} .sp-rowstar`)
    ok(JSON.stringify(await favTitles(p)) === '["Child page"]', 'starring still works, for this tab', await favTitles(p))
    await p.keyboard.press('Control+k')
    await p.waitForSelector('.sp-recent')
    ok((await p.$$('.sp-recent')).length >= 1, 'and Recent fills in memory')
    await p.keyboard.press('Escape')
    const keys = await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('bento-sp-nav:')))
    ok(!keys.includes(key), 'nothing for this space in localStorage', keys)
    const idb = await scanIndexedDB(p, '"pc"')
    ok(idb.length === 0, 'and no IndexedDB record names a starred page', idb)
    await sealed.close()
    await first.context.close().catch(() => {})
  })
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
