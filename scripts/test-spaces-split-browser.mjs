// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Two pages side by side, in the packaged bento/spaces (spaces/src/split.ts).
//
//   npm run build:single --prefix spaces && npm run build:sealtest --prefix spaces \
//     && node scripts/test-spaces-split-browser.mjs
//
// Real input throughout (Playwright's keyboard and mouse), geometry from
// getBoundingClientRect, the model from window.bento.doc:
//   1. Ctrl-clicking a page link in the prose opens it in a second pane drawn
//      to the RIGHT of the first, which takes the focus (page list highlight,
//      address bar);
//   2. dragging the divider resizes both panes by what the hand moved;
//   3. a reload restores the split for this reader — pages, focus and width —
//      and nothing about it is written into the document;
//   4. typing in the second pane edits THAT page and nothing else;
//   5. ⌥Ctrl+← moves the focus (and the keyboard) to the first pane;
//   6. ⌘Z with the focus in the first pane undoes the second pane's typing in
//      the second pane: the first pane keeps its own page;
//   7. Ctrl+\ closes the split and opens it again on ONE page in both panes;
//      typing in either pane shows up in the other; no id is duplicated and
//      there is one <main>;
//   8. the header's × closes a pane and returns the window to one page, and
//      the stored layout goes with it; a page that renders ids (a generated
//      cover's gradient) open in both panes has each id once, and the second
//      pane's references resolve inside it; reading view reaches both panes;
//   9. a middle click on a page-list row opens that page to the side, and a
//      page deleted under the other pane closes that pane;
//      undoing a new page leaves no pane on a page that is gone; one board in
//      both panes is still one board to a drop; ⌘K's Ctrl+Enter opens a result
//      to the side; a pane header follows a title as it is typed;
//  10. at phone width the page menu's "Open to the side" is a full-screen peek
//      with a Back control, which returns to one page;
//      the system Back closes it too, and the page under it is inert;
//  11. a SEALED space stores nothing (the build:sealtest shell): an unsealed
//      control stores the layout, the sealed boot of the same document deletes
//      it, and splitting there still works and still stores nothing.
//
// Served from 127.0.0.1, offline.
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { openSealed } from './lib/sealed-boot.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const near = (a, b, tol = 6) => Math.abs(a - b) <= tol

const shell = readFileSync(new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url), 'utf8')
const routes = new Map([['/blank.html', shell]])
const server = createServer((q, r) => {
  const body = routes.get(new URL(q.url, 'http://x').pathname)
  if (body === undefined) { r.writeHead(404); r.end(); return }
  r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); r.end(body)
})
await new Promise((res) => server.listen(0, '127.0.0.1', res))
const base = `http://127.0.0.1:${server.address().port}`

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const newCtx = async (viewport = { width: 1440, height: 900 }) => {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 })
  await ctx.route((u) => !u.href.startsWith(base), (r) => r.abort())
  return ctx
}
const booted = (p) => p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-treelink'), null, { timeout: 30000 })

/** Everything a check reads about the split, in one round trip. */
const view = (p) => p.evaluate(() => {
  const panes = [...document.querySelectorAll('.sp-pane')]
  const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, top: r.top, height: r.height } }
  const ids = [...document.querySelectorAll('[id]')].map((e) => e.id)
  return {
    split: !!document.querySelector('.sp-panes'),
    peek: !!document.querySelector('.sp-panes-peek'),
    panes: panes.map((x) => ({
      rect: rect(x),
      title: x.querySelector('.sp-pane-title')?.textContent ?? '',
      on: x.classList.contains('sp-pane-on'),
      text: x.querySelector('.sp-main')?.textContent ?? '',
      hasKeyboard: x.contains(document.activeElement),
    })),
    focus: panes.findIndex((x) => x.classList.contains('sp-pane-on')),
    here: document.querySelector('.sp-treelink.sp-here')?.textContent?.trim() ?? '',
    hash: location.hash,
    mains: document.querySelectorAll('main').length,
    singleText: document.querySelector('main.sp-main')?.textContent ?? '',
    dupIds: ids.filter((x, i) => ids.indexOf(x) !== i),
    stored: Object.keys(localStorage).filter((k) => k.startsWith('bento-sp-split:')).map((k) => [k, localStorage.getItem(k)]),
  }
})
const pageTitle = (p, id) => p.evaluate((i) => window.bento.doc.pages.find((x) => x.id === i)?.title ?? null, id)
const pageText = (p, id) => p.evaluate((i) => JSON.stringify(window.bento.doc.pages.find((x) => x.id === i)?.blocks ?? []), id)

/** The end of the first plain text block in pane `i`, clicked with the real mouse. */
async function clickTextIn(p, i) {
  const host = p.locator(`.sp-pane[data-pane="${i}"] .sp-b-p [data-edit]`).first()
  await host.scrollIntoViewIfNeeded()
  await host.click()
  await p.keyboard.press('End')
}

try {
  // A space with a FIXED docId, so the layout stored for it survives a reload
  // (a fresh shell mints a new docId every load).
  let doc
  {
    const ctx = await newCtx()
    const p = await ctx.newPage()
    await p.goto(base + '/blank.html')
    await booted(p)
    doc = await p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.docId = 'rig-split-space'; delete d.collab; return d })
    await ctx.close()
  }
  const open = '<script type="application/bento+json" id="bento-doc">'
  const i0 = shell.indexOf(open) + open.length, j0 = shell.indexOf('</' + 'script>', i0)
  routes.set('/space.html', shell.slice(0, i0) + JSON.stringify(doc).replace(/</g, '\\u003c') + shell.slice(j0))

  const ctx = await newCtx()
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(base + '/space.html')
  await booted(p)

  console.log('\none page to start')
  let v = await view(p)
  ok(!v.split && v.mains === 1, 'no split, one main')

  console.log('\n1. Ctrl-click a page link in the prose')
  const link = p.locator('.sp-main .sp-page [data-edit] a[href^="#p/"]').first()
  const href = await link.getAttribute('href')
  const target = href.slice(3).split('/')[0]
  const targetTitle = await pageTitle(p, target)
  const firstTitle = v.here
  await link.click({ modifiers: ['Control'] })
  await p.waitForSelector('.sp-pane[data-pane="1"]')
  await p.waitForTimeout(150)
  v = await view(p)
  ok(v.split && v.panes.length === 2, 'two panes')
  ok(v.panes[1].rect.left >= v.panes[0].rect.right - 1 && v.panes[1].rect.width > 300,
    `the second pane is to the right (${Math.round(v.panes[0].rect.right)} → ${Math.round(v.panes[1].rect.left)})`)
  ok(near(v.panes[0].rect.top, v.panes[1].rect.top, 1) && near(v.panes[0].rect.height, v.panes[1].rect.height, 1), 'side by side, the same height')
  ok(v.panes[1].title === targetTitle && v.panes[0].title === firstTitle, `pane titles: "${v.panes[0].title}" | "${v.panes[1].title}"`)
  ok(v.focus === 1 && v.here === targetTitle && v.hash === `#p/${target}`,
    'the new pane has the focus: page list highlight and address follow it')
  ok(v.mains === 1 && v.dupIds.length === 0, 'still one <main>, no duplicate ids')

  console.log('\n2. drag the divider')
  const w0 = v.panes[0].rect.width
  const rz = await p.locator('.sp-panes-rz').boundingBox()
  await p.mouse.move(rz.x + rz.width / 2, rz.y + 300)
  await p.mouse.down()
  await p.mouse.move(rz.x + rz.width / 2 - 80, rz.y + 300, { steps: 4 })
  await p.mouse.move(rz.x + rz.width / 2 - 150, rz.y + 300, { steps: 4 })
  await p.mouse.up()
  v = await view(p)
  ok(near(v.panes[0].rect.width, w0 - 150), `the first pane narrowed by the drag (${Math.round(w0)} → ${Math.round(v.panes[0].rect.width)})`)
  ok(near(v.panes[1].rect.left, v.panes[0].rect.right + 6, 2), 'the second pane grew to meet it')
  const w1 = v.panes[0].rect.width
  const stored = v.stored.find(([k]) => k === 'bento-sp-split:rig-split-space')
  const saved = stored ? JSON.parse(stored[1]) : null
  ok(saved && saved.pages[1] === target && saved.focus === 1 && saved.ratio < 0.5,
    `stored for this reader, by docId: ${stored?.[1]}`)
  ok(!/"(split|panes?|ratio)"\s*:/.test(await p.evaluate(() => JSON.stringify(window.bento.doc))) 
    && !(await p.evaluate(() => !!document.querySelector('.sp-dirty.sp-on'))),
    'nothing about the split is in the document, and it is not an unsaved change')

  console.log('\n3. reload restores the split')
  await p.reload()
  await booted(p)
  await p.waitForSelector('.sp-pane[data-pane="1"]')
  await p.waitForTimeout(150)
  v = await view(p)
  ok(v.panes.length === 2 && v.panes[0].title === firstTitle && v.panes[1].title === targetTitle, 'the same two pages')
  ok(v.focus === 1 && v.here === targetTitle, 'the focus is where it was')
  ok(near(v.panes[0].rect.width, w1, 2), `the divider is where it was (${Math.round(v.panes[0].rect.width)})`)

  console.log('\n4. typing in the second pane edits that page')
  const firstId = await p.evaluate((t) => window.bento.doc.pages.find((x) => x.title === t)?.id, firstTitle)
  await clickTextIn(p, 1)
  await p.keyboard.type(' SPLITTYPE')
  await p.waitForTimeout(800)
  ok((await pageText(p, target)).includes('SPLITTYPE'), 'the second pane\'s page has the text')
  ok(!(await pageText(p, firstId)).includes('SPLITTYPE'), 'the first pane\'s page does not')
  v = await view(p)
  ok(v.focus === 1 && v.panes[1].hasKeyboard, 'the focus stayed in the second pane')

  console.log('\n5. ⌥Ctrl+← moves the focus to the first pane')
  await p.keyboard.press('Control+Alt+ArrowLeft')
  await p.waitForTimeout(100)
  v = await view(p)
  ok(v.focus === 0 && v.here === firstTitle && v.hash === `#p/${firstId}`, 'the first pane has the focus, the page list follows')
  ok(v.panes[0].hasKeyboard && !v.panes[1].hasKeyboard, 'and so has the keyboard')
  await p.keyboard.press('Control+Alt+ArrowRight')
  await p.waitForTimeout(100)
  v = await view(p)
  ok(v.focus === 1 && v.panes[1].hasKeyboard, '⌥Ctrl+→ goes back')
  await p.keyboard.press('Control+Alt+ArrowLeft')
  await p.waitForTimeout(100)

  console.log('\n6. undo from the first pane lands in the second')
  await p.keyboard.press('Control+z')
  await p.waitForTimeout(300)
  v = await view(p)
  ok(!(await pageText(p, target)).includes('SPLITTYPE'), 'the typing is undone')
  ok(v.panes[0].title === firstTitle && v.panes[1].title === targetTitle, 'each pane still shows its own page')
  ok(v.focus === 1 && !v.panes[0].hasKeyboard, 'the focus moved to the pane the undo happened in')
  ok(!v.panes[1].text.includes('SPLITTYPE'), 'and the pane shows the undone page')

  console.log('\n7. one page in both panes')
  await p.keyboard.press('Control+Backslash')
  await p.waitForTimeout(150)
  v = await view(p)
  ok(!v.split && v.mains === 1, 'Ctrl+\\ closes the split')
  await p.keyboard.press('Control+Backslash')
  await p.waitForSelector('.sp-pane[data-pane="1"]')
  await p.waitForTimeout(150)
  v = await view(p)
  ok(v.split && v.panes[0].title === v.panes[1].title && v.panes[0].title === targetTitle, 'Ctrl+\\ splits the page in view')
  ok(v.dupIds.length === 0, `the same page twice, and no id twice${v.dupIds.length ? ': ' + v.dupIds.join(' ') : ''}`)
  ok(v.mains === 1, 'one <main>: the side pane is a region')
  await clickTextIn(p, 0)
  await p.keyboard.type(' BOTHSIDES')
  await p.waitForTimeout(500)
  v = await view(p)
  ok(v.focus === 0 && v.panes[1].text.includes('BOTHSIDES'), 'typed on the left, shown on the right')
  await clickTextIn(p, 1)
  await p.keyboard.type(' MIRRORED')
  await p.waitForTimeout(500)
  v = await view(p)
  ok(v.focus === 1 && v.panes[0].text.includes('MIRRORED'), 'typed on the right, shown on the left')
  ok((await pageText(p, target)).includes('MIRRORED') && (await pageText(p, target)).includes('BOTHSIDES'), 'both edits are in the one page')
  ok(v.dupIds.length === 0, 'still no duplicate id after the repaints')

  console.log('\n8. × closes a pane')
  await p.locator('.sp-pane[data-pane="1"] .sp-pane-close').click()
  await p.waitForTimeout(150)
  v = await view(p)
  ok(!v.split && v.mains === 1 && v.singleText.includes('MIRRORED'), 'one page again, in the window\'s main')
  ok(v.stored.length === 0, 'the stored layout is gone with it')

  console.log('\n8b. a page that renders ids, in both panes')
  await p.locator('.sp-tree .sp-treelink', { hasText: firstTitle }).first().click()
  await p.waitForTimeout(150)
  await p.keyboard.press('Control+Backslash')
  await p.waitForSelector('.sp-pane[data-pane="1"]')
  await p.waitForTimeout(150)
  const ids = await p.evaluate(() => {
    const [a, b] = [...document.querySelectorAll('.sp-pane .sp-main')]
    const refs = (m) => [...m.querySelectorAll('[fill^="url(#"], [href^="#"]:not([href^="#p/"])')]
      .map((n) => (n.getAttribute('fill') || n.getAttribute('href')).replace(/^url\(#|\)$|^#/g, ''))
    return {
      left: [...a.querySelectorAll('[id]')].length,
      right: [...b.querySelectorAll('[id]')].map((n) => n.id),
      // every in-page reference in the right pane resolves INSIDE the right pane
      dangling: refs(b).filter((id) => !b.querySelector(`[id="${CSS.escape(id)}"]`)),
    }
  })
  v = await view(p)
  ok(ids.left > 0 && ids.right.length === ids.left, `"${firstTitle}" renders ${ids.left} id(s) in each pane`)
  ok(v.dupIds.length === 0 && ids.right.every((x) => x.endsWith('--side')), `none of them twice: ${ids.right.join(' ')}`)
  ok(ids.dangling.length === 0, 'the right pane\'s references point at its own renamed ids')
  const editable = () => p.evaluate(() => [...document.querySelectorAll('.sp-pane')]
    .map((x) => x.querySelectorAll('[contenteditable="true"]').length))
  await p.locator('.sp-readfab').click()
  await p.waitForTimeout(200)
  const reading = await editable()
  await p.locator('.sp-readfab').click()
  await p.waitForTimeout(200)
  const writing = await editable()
  ok(reading[0] === 0 && reading[1] === 0 && writing[0] > 0 && writing[1] > 0,
    `reading view reaches both panes, and leaving it too (${reading} → ${writing})`)
  await p.keyboard.press('Control+Backslash')
  await p.waitForTimeout(150)

  console.log('\n9. middle click a page-list row')
  const row = p.locator('.sp-tree .sp-treelink:not(.sp-here)').nth(2)
  const rowTitle = (await row.textContent()).trim()
  await row.click({ button: 'middle' })
  await p.waitForTimeout(200)
  v = await view(p)
  ok(v.split && v.panes[1].title === rowTitle && v.focus === 1, `"${rowTitle}" opened to the side`)

  console.log('\n9a. undoing the new page made in one pane, with its origin in the other')
  await p.keyboard.press('Control+Backslash')
  await p.waitForTimeout(150)
  await p.keyboard.press('Control+Backslash')
  await p.waitForSelector('.sp-pane[data-pane="1"]')
  await p.keyboard.press('Control+Alt+n')
  await p.waitForTimeout(250)
  v = await view(p)
  ok(v.panes[0].title === rowTitle && v.panes[1].title !== rowTitle && v.focus === 1, `a new page in the second pane, "${rowTitle}" in the first`)
  await p.keyboard.press('Control+z')
  await p.waitForTimeout(250)
  v = await view(p)
  ok(v.split && v.panes.every((x) => x.title === rowTitle && x.text.includes(rowTitle)), `no pane is left on the page that is gone (${v.panes.map((x) => x.title)})`)

  console.log('\n9a2. one board in both panes: a drop where the card already is')
  const bothOnBoard = async () => {
    for (const i of [1, 0]) {
      await p.locator(`.sp-pane[data-pane="${i}"] .sp-pane-title`).click()
      await p.evaluate(() => { location.hash = '#p/sd-home' })
      await p.waitForTimeout(100)
      await p.evaluate(() => { location.hash = '#p/sd-tracker' })
      await p.waitForTimeout(150)
    }
  }
  await bothOnBoard()
  const own = await p.evaluate(() => {
    const boards = [...document.querySelectorAll('.sp-pane')].map((x) => x.querySelectorAll('.sp-col .sp-issue[data-issue]').length)
    const col = [...document.querySelectorAll('.sp-pane[data-pane="0"] .sp-col[data-group]')].find((c) => c.querySelectorAll('.sp-issue[data-issue]').length > 1)
    const cards = [...col.querySelectorAll('.sp-issue[data-issue]')]
    return { boards, issue: cards[0].dataset.issue, next: cards[1].dataset.issue }
  })
  ok(own.boards[0] > 0 && own.boards[0] === own.boards[1], `the board is in both panes (${own.boards} cards)`)
  const pagesNow = () => p.evaluate(() => JSON.stringify(window.bento.doc.pages))
  // the column's two cards far apart in the page list, so only the COLUMN's
  // order can say that a card dropped above the second has not moved
  await p.evaluate((id) => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.pages.push(...d.pages.splice(d.pages.findIndex((x) => x.id === id), 1))
    window.bento.loadDoc(JSON.stringify(d))
  }, own.next)
  await p.waitForTimeout(150)
  await bothOnBoard()   // replacing the space goes to its home page
  // a step to look for afterwards: a drop that moves nothing is not one ⌘Z passes
  await p.evaluate(() => window.bento.insertBlocks('sd-tracker', null, [{ type: 'p', html: 'MARKERSTEP' }]))
  await p.waitForTimeout(150)
  const before = await pagesNow()
  await p.evaluate(() => { window.__drops = 0; document.addEventListener('drop', () => { window.__drops++ }, true) })
  const cardEl = p.locator(`.sp-pane[data-pane="0"] .sp-issue[data-issue="${own.issue}"]`)
  await cardEl.scrollIntoViewIfNeeded()
  const cb = await cardEl.boundingBox()
  await p.mouse.move(cb.x + 30, cb.y + cb.height * 0.3)
  await p.mouse.down()
  await p.mouse.move(cb.x + 36, cb.y + cb.height * 0.6, { steps: 4 })
  await p.mouse.move(cb.x + 34, cb.y + cb.height - 4, { steps: 4 })
  await p.mouse.up()
  await p.waitForTimeout(250)
  ok((await p.evaluate(() => window.__drops)) === 1 && (await pagesNow()) === before, 'dropped, and the pages did not change')
  await p.keyboard.press('Control+z')
  await p.waitForTimeout(200)
  ok(before.includes('MARKERSTEP') && !(await pagesNow()).includes('MARKERSTEP'), 'and it left no step on undo: ⌘Z takes back the edit before it')
  await p.evaluate(() => { location.hash = '#p/sd-home' })
  await p.waitForTimeout(150)
  // put the panes back as 9 left them: the first page | a page-list row
  await p.keyboard.press('Control+Backslash')
  await p.waitForTimeout(150)
  await p.locator('.sp-tree .sp-treelink', { hasText: firstTitle }).first().click()
  await p.waitForTimeout(150)

  console.log('\n9a3. ⌘K: Ctrl+Enter on a result opens it to the side')
  await p.keyboard.press('Control+k')
  await p.waitForTimeout(150)
  await p.keyboard.type('Inbox')
  await p.waitForTimeout(200)
  await p.keyboard.press('ArrowDown')
  const hit = await p.locator('.sp-result strong').nth(1).textContent()
  await p.keyboard.press('Control+Enter')
  await p.waitForTimeout(250)
  v = await view(p)
  ok(v.split && v.panes[0].title === firstTitle && v.focus === 1 && v.panes[1].title === hit && hit !== firstTitle, `"${v.panes[1]?.title}" beside "${v.panes[0]?.title}"`)
  await p.locator('.sp-pane[data-pane="1"] [data-page-title]').click()
  await p.keyboard.press('End')
  await p.keyboard.type(' ZZ')
  await p.waitForTimeout(300)
  v = await view(p)
  ok(v.panes[1].title === hit + ' ZZ', 'a title being typed shows in the pane header')

  console.log('\n9b. the page in the other pane is deleted')
  // Replace the space (window.bento.loadDoc, an undoable whole-document
  // replace) with one that no longer has the first pane's page: the view goes
  // home in the focused pane, and the pane whose page is gone closes.
  ok(v.panes[0].title === firstTitle, `the first pane shows "${firstTitle}"`)
  const gone = await p.evaluate((id) => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.pages = d.pages.filter((x) => x.id !== id)
    return window.bento.loadDoc(JSON.stringify(d))
  }, firstId)
  await p.waitForTimeout(200)
  v = await view(p)
  ok(gone !== false && !v.split && v.mains === 1, 'its pane closes; one page remains')
  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
  await ctx.close()

  console.log('\n10. a phone: open to the side is a peek')
  {
    const ctx = await newCtx({ width: 390, height: 844 })
    const p = await ctx.newPage()
    const errs = []
    p.on('pageerror', (e) => errs.push(e.message))
    await p.goto(base + '/space.html')
    await booted(p)
    await p.locator('.sp-panel-toggle').click()
    await p.waitForTimeout(300)
    const li = p.locator('.sp-tree li').filter({ has: p.locator('.sp-treelink:not(.sp-here)') }).nth(1)
    const t = (await li.locator('.sp-treelink').textContent()).trim()
    await li.locator('.sp-treelink').hover()
    await li.locator('.sp-rowmore').click()
    await p.getByRole('menuitem', { name: 'Open to the side' }).click()
    await p.waitForSelector('.sp-pane[data-pane="1"]')
    await p.waitForTimeout(300)
    let w = await view(p)
    ok(w.peek && w.focus === 1 && w.panes[1].title === t, `"${t}" opened as a peek`)
    ok(near(w.panes[1].rect.left, 0, 1) && near(w.panes[1].rect.width, 390, 1), `the peek covers the width (${Math.round(w.panes[1].rect.left)}, ${Math.round(w.panes[1].rect.width)})`)
    const top = await p.evaluate(() => {
      const r = document.querySelector('.sp-pane[data-pane="1"] .sp-main').getBoundingClientRect()
      return !!document.elementFromPoint(r.left + r.width / 2, r.top + 40)?.closest('.sp-pane[data-pane="1"]')
    })
    ok(top, 'and is on top of the first page')
    const back = p.locator('.sp-pane[data-pane="1"] .sp-pane-back')
    ok(await back.isVisible(), 'a Back control is shown')
    await back.click()
    await p.waitForTimeout(200)
    w = await view(p)
    ok(!w.split && w.mains === 1, 'Back returns to one page')

    // the phone's own back gesture, and a peek opened after one kept as the page
    const link = () => p.locator('.sp-main .sp-page [data-edit] a[href^="#p/"]').first()
    const under = w.hash
    await link().click({ modifiers: ['Control'] })
    await p.waitForSelector('.sp-panes-peek')
    await p.waitForTimeout(150)
    w = await view(p)
    const peeked = w.hash
    ok(await p.evaluate(() => document.querySelector('.sp-pane[data-pane="0"]').inert === true), 'the page under the peek is out of reach (inert)')
    await p.locator('.sp-pane[data-pane="1"] .sp-pane-only').click()
    await p.waitForTimeout(200)
    w = await view(p)
    ok(!w.split && w.hash === peeked && peeked !== under, 'Keep only this page leaves the peeked page')
    const row2 = p.locator('.sp-main .sp-page a[href^="#p/"]').first()
    await row2.click({ modifiers: ['Control'] })
    await p.waitForSelector('.sp-panes-peek')
    await p.goBack()
    await p.waitForTimeout(250)
    w = await view(p)
    ok(!w.split && w.hash === peeked, `the system Back closes the next peek, back on the page under it (${w.hash})`)
    await row2.click({ modifiers: ['Control'] })
    await p.waitForSelector('.sp-panes-peek')
    await p.waitForTimeout(150)
    const inner = p.locator('.sp-pane[data-pane="1"] .sp-page a[href^="#p/"]').first()
    const to = (await inner.getAttribute('href')).slice(3)
    await inner.click({ modifiers: ['Control'] })
    await p.waitForTimeout(200)
    w = await view(p)
    ok(w.peek && w.focus === 1 && w.hash === `#p/${to}` && w.panes[1].title === await pageTitle(p, to), `open to the side inside a peek shows the page (${w.panes[1]?.title})`)
    ok(errs.length === 0, `no page errors${errs.length ? ': ' + errs.join(' | ') : ''}`)
    await ctx.close()
  }

  console.log('\n11. a sealed space stores nothing')
  {
    const sealedDoc = { ...doc, docId: 'rig-split-sealed' }
    const first = await openSealed(browser, 'spaces', { sealed: false, doc: sealedDoc, viewport: { width: 1440, height: 900 } })
    await first.page.waitForSelector('.sp-treelink')
    await first.page.keyboard.press('Control+Backslash')
    await first.page.waitForSelector('.sp-pane[data-pane="1"]')
    let w = await view(first.page)
    ok(w.stored.some(([k]) => k === 'bento-sp-split:rig-split-sealed'), 'CONTROL: unsealed, the layout is stored')
    const second = await openSealed(browser, 'spaces', { context: first.context, url: first.url, viewport: { width: 1440, height: 900 } })
    await second.page.waitForSelector('.sp-treelink')
    w = await view(second.page)
    ok(!w.split, 'sealed: the stored layout is not restored')
    ok(w.stored.length === 0, 'sealed: what the unsealed session stored is deleted at boot')
    await second.page.keyboard.press('Control+Backslash')
    await second.page.waitForSelector('.sp-pane[data-pane="1"]')
    await second.page.waitForTimeout(150)
    w = await view(second.page)
    ok(w.split && w.panes.length === 2, 'sealed: the split still works')
    ok(w.stored.length === 0, 'sealed: and stores nothing')
    await second.close()
    await first.close()
  }
} catch (e) {
  failures++
  console.log(`  FAIL  ${e.stack || e}`)
} finally {
  await browser.close()
  server.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
