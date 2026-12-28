// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Spaces' right-click menus, in the built single file, driven by trusted input.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-ctxmenu-browser.mjs
//
// WHAT THIS PROVES, measured with getBoundingClientRect and the document, never
// by reading back a style:
//   1. a right-click on a block opens THE block menu at the pointer — the
//      popup's top-left corner is at the click, below it by the menu gap;
//   2. an action from it (Duplicate, Colour) is ONE commit: one ⌘Z restores
//      the page byte for byte;
//   3. Shift+F10 and the ContextMenu key open it from the keyboard, under the
//      caret, with focus inside the menu; Escape puts focus AND the caret back;
//   4. the browser keeps its own menu over selected text, on Shift, and in
//      reading view — our handler does not call preventDefault there;
//   5. a page-tree row, a board card, a table row and a canvas each get their
//      menu, and Duplicate / Move to / Rename / Delete / Add a card here each
//      do what they say and undo in one step; a card lands where the click was.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const SHELL = new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url).href
// every wait is a turn or two of the event loop: menus open and repaints land
// synchronously, focus returns on a timeout of 0
const W = 40
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
await ctx.route(/^https?:/, (r) => r.abort())
const p = await ctx.newPage()
const dialogs = []
p.on('dialog', (d) => { dialogs.push(d.message()); void d.accept() })
p.on('pageerror', (e) => ok(false, `no page error (${e.message})`))
// A missing control fails a row in seconds; it must never hang the run.
p.setDefaultTimeout(4000)
await p.goto(SHELL)
await p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-mark'))
try {
  ok(await p.evaluate(() => document.visibilityState === 'visible'), 'the tab is visible (rAF runs)')

  // Record whether OUR handler took each contextmenu (a window listener runs after it).
  await p.evaluate(() => {
    window.__ctx = []
    window.addEventListener('contextmenu', (e) => window.__ctx.push(e.defaultPrevented))
  })
  const lastCtx = () => p.evaluate(() => window.__ctx[window.__ctx.length - 1])

  // A table layout and a canvas beside the starter's board, through the app's own
  // Replace-from-JSON path.
  const loaded = await p.evaluate(() => {
    const doc = JSON.parse(JSON.stringify(window.bento.doc))
    const tr = doc.pages.find((x) => x.id === 'sd-tracker')
    tr.width = 'wide'
    tr.blocks.push(
      { id: 'rig-table', type: 'view', html: 'As a table', layout: 'table', groupBy: 'status' },
      { id: 'rig-cv', type: 'canvas', html: 'Rig canvas' },
      { id: 'rig-card', type: 'p', html: 'first card', parent: 'rig-cv', x: 4, y: 6 },
      { id: 'rig-code', type: 'code', html: 'let answer = 42', lang: 'js' },
    )
    return window.bento.loadDoc(JSON.stringify(doc))
  })
  ok(loaded, 'the rig space loads')

  const pagesJson = () => p.evaluate(() => JSON.stringify(window.bento.doc.pages))
  const menu = () => p.evaluate(() => {
    const pop = [...document.querySelectorAll('.bkm-open > .bkm-menu')].pop()
    if (!pop) return null
    const r = pop.getBoundingClientRect()
    return {
      left: r.left, top: r.top, right: r.right, bottom: r.bottom, role: pop.getAttribute('role'),
      label: pop.getAttribute('aria-label'),
      rows: [...pop.querySelectorAll('.bkm-item')].map((b) => b.querySelector('.bkm-text')?.textContent ?? ''),
      roles: [...pop.querySelectorAll('.bkm-item')].map((b) => b.getAttribute('role')),
      focusIn: pop.contains(document.activeElement),
    }
  })
  async function clickRow(label) {
    const c = await p.evaluate((label) => {
      const pop = [...document.querySelectorAll('.bkm-open > .bkm-menu')].pop()
      const b = [...(pop?.querySelectorAll('.bkm-item') ?? [])].find((x) => x.querySelector('.bkm-text')?.textContent === label || x.getAttribute('aria-label') === label)
      if (!b) return null
      b.scrollIntoView({ block: 'nearest' })
      const r = b.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    }, label)
    if (!c) { ok(false, `menu row "${label}" exists`); return false }
    await p.mouse.click(c.x, c.y)
    await p.waitForTimeout(W)
    return true
  }
  const go = async (id) => {
    await p.evaluate((id) => { location.hash = `#p/${id}` }, id)
    // the row marked as the page in view — the sidebar's own mark, so this
    // waits the same way on a build without the tree's aria
    await p.waitForFunction((id) => document.querySelector(`.sp-tree a.sp-here[href="#p/${id}"]`), id)
    await p.waitForTimeout(W)
  }
  const undo = async () => { await p.keyboard.press(`${MOD}+z`); await p.waitForTimeout(W) }
  const esc = async () => { await p.keyboard.press('Escape'); await p.waitForTimeout(W) }

  // ---- 1-2. a block ---------------------------------------------------------------
  console.log('\na block, by right-click')
  await go('sd-writing')
  const tgt = await p.evaluate(() => {
    const h = [...document.querySelectorAll('.sp-main [data-edit]')].find((x) => x.closest('[data-block-id]')?.matches('.sp-b-p, [data-type="p"]') || x.textContent.length > 60)
    const r = h.getBoundingClientRect()
    return { id: h.dataset.edit, x: Math.round(r.left + 30), y: Math.round(r.top + Math.min(10, r.height / 2)) }
  })
  let before = await pagesJson()
  await p.mouse.click(tgt.x, tgt.y, { button: 'right' })
  await p.waitForTimeout(W)
  let m = await menu()
  ok(m && m.label === 'Block options', `right-click opens the block menu (${m?.label})`)
  ok(m && Math.abs(m.left - tgt.x) <= 2 && m.top - tgt.y >= 0 && m.top - tgt.y <= 8,
    `…at the pointer: menu ${m && Math.round(m.left)},${m && Math.round(m.top)} vs click ${tgt.x},${tgt.y}`)
  ok(await lastCtx() === true, '…and the browser menu was suppressed (preventDefault)')
  ok(m && m.role === 'menu' && m.roles.every((r) => r === 'menuitem'), 'role=menu with menuitem rows')
  ok(m && ['Turn into…', 'Duplicate', 'Move up', 'Comment', 'Colour', 'Copy link to block', 'Delete'].every((x) => m.rows.includes(x)),
    `…the block menu's rows plus Colour and Copy link (${m?.rows.join(' | ')})`)
  ok(m && m.rows.indexOf('Delete') === m.rows.length - 1, 'Delete stays last')
  await esc()
  ok(await p.evaluate((id) => document.activeElement?.dataset?.edit === id, tgt.id), 'Escape returns focus to the block')
  ok(!(await menu()), 'Escape closed it')

  await p.mouse.click(tgt.x, tgt.y, { button: 'right' })
  await p.waitForTimeout(W)
  const nBlocks = await p.evaluate(() => window.bento.doc.pages.find((x) => x.id === 'sd-writing').blocks.length)
  await clickRow('Duplicate')
  ok(await p.evaluate(() => window.bento.doc.pages.find((x) => x.id === 'sd-writing').blocks.length) === nBlocks + 1, 'Duplicate adds the block')
  await undo()
  ok(await pagesJson() === before, 'one ⌘Z takes the duplicate back, byte for byte')

  console.log('\ncolour, the whole block')
  await p.mouse.click(tgt.x, tgt.y, { button: 'right' })
  await p.waitForTimeout(W)
  await clickRow('Colour')
  m = await menu()
  ok(m && m.label === 'Colour' && m.rows.filter((x) => x === 'Red').length === 2, 'Colour opens a palette: text and background')
  ok(m && m.focusIn, '…with focus inside it')
  await clickRow('Text · Red')
  ok(await p.evaluate((id) => /class="sp-fg-red"/.test(window.bento.doc.pages.find((x) => x.id === 'sd-writing').blocks.find((b) => b.id === id).html), tgt.id),
    'the block\'s text is red (an sp-fg-red span, the format bar\'s own mark)')
  ok(await p.evaluate((id) => {
    const h = document.querySelector(`[data-edit="${id}"]`)
    const s = h.querySelector('.sp-fg-red')
    return !!s && getComputedStyle(s).color !== getComputedStyle(h).color
  }, tgt.id), '…and renders red')
  await undo()
  ok(await pagesJson() === before, 'one ⌘Z takes the colour back')

  // ---- 3. the keyboard -----------------------------------------------------------
  console.log('\nthe keyboard: Shift+F10 and the ContextMenu key')
  await p.mouse.click(tgt.x + 40, tgt.y)
  await p.waitForTimeout(W)
  const caret = await p.evaluate(() => {
    const s = getSelection(); const r = s.getRangeAt(0).getBoundingClientRect()
    return { off: s.anchorOffset, node: s.anchorNode?.textContent?.slice(0, 20), left: r.left, bottom: r.bottom, top: r.top }
  })
  await p.keyboard.press('Shift+F10')
  await p.waitForTimeout(W)
  m = await menu()
  ok(m && m.label === 'Block options', 'Shift+F10 opens the block menu')
  ok(m && m.focusIn, '…with focus on its first row')
  ok(m && Math.abs(m.left - caret.left) <= 3 && m.top >= caret.bottom - 1 && m.top <= caret.bottom + 10,
    `…under the caret (menu ${m && Math.round(m.left)},${m && Math.round(m.top)}; caret ${Math.round(caret.left)},${Math.round(caret.bottom)})`)
  await p.keyboard.press('ArrowDown')
  ok(await p.evaluate(() => document.activeElement?.textContent?.includes('Add below')), 'ArrowDown walks the rows')
  await esc()
  const back = await p.evaluate(() => ({ edit: document.activeElement?.dataset?.edit, off: getSelection().anchorOffset, node: getSelection().anchorNode?.textContent?.slice(0, 20) }))
  ok(back.edit === tgt.id, 'Escape returns focus to the block')
  ok(back.off === caret.off && back.node === caret.node, `…with the caret where it was (offset ${back.off} vs ${caret.off})`)
  await p.keyboard.press('ContextMenu')
  await p.waitForTimeout(W)
  m = await menu()
  ok(m && m.label === 'Block options', 'the ContextMenu key opens it too')
  await esc()

  // ---- 4. the browser's own menu ---------------------------------------------------
  console.log('\nwhere the browser keeps its menu')
  await p.mouse.dblclick(tgt.x + 40, tgt.y)
  await p.waitForTimeout(W)
  const selected = await p.evaluate(() => !getSelection().isCollapsed)
  ok(selected, 'a word is selected (double-click)')
  await p.mouse.click(tgt.x + 40, tgt.y, { button: 'right' })
  await p.waitForTimeout(W)
  ok(!(await menu()) && await lastCtx() === false, 'right-click on selected text: the browser\'s menu (not prevented, ours not open)')
  // Placed from the measured glyphs, not a fixed offset: whether "40px in" lands
  // here depends on the machine's fonts, which is how CI found this and a laptop
  // did not. The far half of a word's last letter selects the SPACE beside it.
  const edge = await p.evaluate((id) => {
    const w = document.createTreeWalker(document.querySelector(`.sp-main [data-edit="${CSS.escape(id)}"]`), NodeFilter.SHOW_TEXT)
    const r = document.createRange()
    let best = null; let top = null
    for (let n = w.nextNode(); n; n = w.nextNode()) for (let i = 1; i < n.data.length; i++) {
      if (n.data[i] !== ' ' || !/[a-z]/i.test(n.data[i - 1])) continue
      r.setStart(n, i - 1); r.setEnd(n, i)
      const b = r.getBoundingClientRect()
      top ??= b.top
      if (Math.abs(b.top - top) < 2 && (!best || b.width > best.w)) best = { x: b.left + b.width * 0.6, y: b.top + b.height / 2, w: b.width, right: b.right }
    }
    return best
  }, tgt.id)
  await p.mouse.click(tgt.x, tgt.y)
  await p.waitForTimeout(600) // past the double-click time, so the next is a double and not a triple
  await p.mouse.dblclick(edge.x, edge.y)
  await p.waitForTimeout(W)
  const beside = await p.evaluate((x) => { const s = getSelection(); return { c: s.isCollapsed, gap: s.rangeCount ? s.getRangeAt(0).getBoundingClientRect().left - x : 0 } }, edge.x)
  ok(!beside.c && beside.gap > 2, `a double-click on the far half of a last letter selects the space beside it (${beside.gap.toFixed(1)}px from the pointer)`)
  await p.mouse.click(edge.x, edge.y, { button: 'right' })
  await p.waitForTimeout(W)
  ok(!(await menu()) && await lastCtx() === false, '…and a right-click there is still on selected text: the browser\'s menu')
  if (await menu()) await esc()
  await p.mouse.click(tgt.x, tgt.y)
  await p.keyboard.down('Shift')
  await p.mouse.click(tgt.x, tgt.y, { button: 'right' })
  await p.keyboard.up('Shift')
  await p.waitForTimeout(W)
  ok(!(await menu()) && await lastCtx() === false, 'Shift+right-click: the browser\'s menu')
  await p.click('.sp-readtoggle')
  await p.waitForTimeout(W)
  await p.mouse.click(tgt.x, tgt.y, { button: 'right' })
  await p.waitForTimeout(W)
  ok(!(await menu()) && await lastCtx() === false, 'reading view: a block has no menu of ours')
  await p.click('.sp-readtoggle')
  await p.waitForTimeout(W)

  // ---- 5. the page tree -------------------------------------------------------------
  console.log('\na page-tree row')
  before = await pagesJson()
  const row = async (id) => p.evaluate((id) => {
    const r = document.querySelector(`.sp-tree [data-tree-page="${id}"]`).getBoundingClientRect()
    return { x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2) }
  }, id)
  let at = await row('sd-inbox')
  await p.mouse.click(at.x, at.y, { button: 'right' })
  await p.waitForTimeout(W)
  m = await menu()
  ok(m && m.label === 'Page options' && Math.abs(m.left - at.x) <= 2 && m.top - at.y >= 0 && m.top - at.y <= 8, 'right-click on a row: the page menu at the pointer')
  ok(m && ['Open', 'New page inside', 'Rename', 'Duplicate', 'Move to…', 'Copy link', 'Move to Trash'].every((x) => m.rows.includes(x)), `…with the tree's verbs (${m?.rows.join(' | ')})`)
  await clickRow('Duplicate')
  const dup = await p.evaluate(() => ({ n: window.bento.doc.pages.length, title: document.querySelector('[data-page-title]')?.textContent }))
  ok(dup.n === JSON.parse(before).length + 1 && /Inbox/.test(dup.title ?? '') && /copy/.test(dup.title ?? ''), `Duplicate makes a copy and opens it ("${dup.title}")`)
  await undo()
  ok(await pagesJson() === before, 'one ⌘Z takes the copy back')

  at = await row('sd-inbox')
  await p.mouse.click(at.x, at.y, { button: 'right' })
  await p.waitForTimeout(W)
  await clickRow('Move to…')
  m = await menu()
  ok(m && m.label === 'Move to…' && m.rows.includes('Writing') && !m.rows.includes('Inbox'), 'Move to… lists the other pages, not itself')
  await clickRow('Writing')
  ok(await p.evaluate(() => window.bento.doc.pages.find((x) => x.id === 'sd-inbox').parent === 'sd-writing'), 'Move to → Writing nests the page')
  ok(await p.evaluate(() => document.querySelector('.sp-tree [data-tree-page="sd-inbox"]').getAttribute('aria-level') === '2'), '…and the tree shows it one level in')
  await undo()
  ok(await pagesJson() === before, 'one ⌘Z moves it back')

  await p.focus('.sp-tree [data-tree-page="sd-inbox"]')
  await p.keyboard.press('Shift+F10')
  await p.waitForTimeout(W)
  m = await menu()
  ok(m && m.label === 'Page options' && m.focusIn, 'Shift+F10 on a focused row opens its menu, focus inside')
  await esc()
  ok(await p.evaluate(() => document.activeElement?.dataset?.treePage === 'sd-inbox'), 'Escape returns focus to the row')

  await p.keyboard.press('F2')
  await p.waitForTimeout(60)
  ok(await p.evaluate(() => document.activeElement?.matches('.sp-tree-rename')), 'F2 renames in place (a field in the row)')
  await p.keyboard.press(`${MOD}+a`)
  await p.keyboard.type('Renamed inbox')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(W)
  ok(await p.evaluate(() => window.bento.doc.pages.find((x) => x.id === 'sd-inbox').title === 'Renamed inbox'), 'Enter renames the page')
  ok(await p.evaluate(() => document.activeElement?.dataset?.treePage === 'sd-inbox'), '…and focus is back on its row')
  await undo()
  ok(await pagesJson() === before, 'one ⌘Z restores the name')

  // Leaving the field by CLICKING into the page renames too, and focus stays
  // where the click put it — the tree must not pull it back.
  await p.evaluate(() => document.querySelector('.sp-tree [data-tree-page="sd-inbox"]').focus())
  await p.keyboard.press('F2')
  await p.waitForTimeout(60)
  await p.keyboard.press(`${MOD}+a`)
  await p.keyboard.type('Clicked away')
  const into = await p.evaluate(() => {
    const h = [...document.querySelectorAll('.sp-main [data-edit]')].find((x) => x.textContent.length > 20)
    const r = h.getBoundingClientRect()
    return { id: h.dataset.edit, x: Math.round(r.left + 20), y: Math.round(r.top + Math.min(10, r.height / 2)) }
  })
  await p.mouse.click(into.x, into.y)
  await p.waitForTimeout(W)
  ok(await p.evaluate(() => window.bento.doc.pages.find((x) => x.id === 'sd-inbox').title === 'Clicked away'), 'a click elsewhere renames the page')
  const fz = await p.evaluate(() => document.activeElement?.dataset?.edit ?? document.activeElement?.dataset?.treePage ?? document.activeElement?.tagName)
  ok(fz === into.id, `…and focus stays in the text that was clicked (${fz} vs ${into.id})`)
  ok(await p.evaluate(() => { const s = getSelection(); return !!s?.rangeCount && document.activeElement.contains(s.anchorNode) }),
    '…with the caret inside it (the repaint carried it across)')
  await undo()
  ok(await pagesJson() === before, 'one ⌘Z restores the name')

  // ---- a board card, a table row, a canvas -------------------------------------------
  console.log('\na card, a table row, a canvas')
  await go('sd-tracker')
  before = await pagesJson()
  const card = await p.evaluate(() => {
    const c = document.querySelector('.sp-board .sp-issue[data-issue="sd-2q"]')
    c.scrollIntoView({ block: 'center' })
    const r = c.getBoundingClientRect()
    return { x: Math.round(r.left + r.width - 20), y: Math.round(r.top + 8) }
  })
  await p.mouse.click(card.x, card.y, { button: 'right' })
  await p.waitForTimeout(W)
  m = await menu()
  ok(m && Math.abs(m.left - Math.min(card.x, 1440 - 8 - (m.right - m.left))) <= 2, 'right-click on a board card opens a menu at the pointer')
  ok(m && ['Open', 'Change Status', 'Copy link', 'Move to Trash'].every((x) => m.rows.includes(x)), `…Open, Change Status, Copy link, Move to Trash (${m?.rows.join(' | ')})`)
  await clickRow('Change Status')
  m = await menu()
  ok(m && m.label === 'Status' && m.rows.includes('Done'), `Change Status opens the status picker (${m?.rows.join(' | ')})`)
  await clickRow('Done')
  ok(await p.evaluate(() => window.bento.doc.pages.find((x) => x.id === 'sd-2q').blocks.find((b) => b.key === 'status')?.value === 'done'), '…and picking Done sets it')
  await undo()
  ok(await pagesJson() === before, 'one ⌘Z restores the status')
  await p.mouse.click(card.x, card.y, { button: 'right' })
  await p.waitForTimeout(W)
  dialogs.length = 0
  await clickRow('Move to Trash')
  await p.waitForTimeout(W)
  ok(dialogs.length === 0 && await p.evaluate(() => window.bento.trash().some((x) => x.id === 'sd-2q') && !document.querySelector('.sp-tree [data-tree-page="sd-2q"]')), 'Move to Trash moves the page there, with nothing to confirm')
  await undo()
  ok(await pagesJson() === before, 'one ⌘Z brings it back')

  const tr = await p.evaluate(() => {
    const r0 = [...document.querySelectorAll('[data-block-id="rig-table"] tbody tr')].find((x) => x.querySelector('[data-page="sd-38"]'))
    r0.scrollIntoView({ block: 'center' })
    const r = r0.querySelector('td:last-child').getBoundingClientRect()
    return { x: Math.round(r.left + 4), y: Math.round(r.top + r.height / 2) }
  })
  await p.mouse.click(tr.x, tr.y, { button: 'right' })
  await p.waitForTimeout(W)
  m = await menu()
  ok(m && m.rows.includes('Open') && m.rows.includes('Change Status'), 'right-click on a table row opens the row menu')
  await clickRow('Open')
  ok(await p.evaluate(() => document.querySelector('.sp-tree [aria-selected="true"]')?.dataset.treePage === 'sd-38'), 'Open goes to that row\'s page')

  await go('sd-tracker')
  before = await pagesJson()
  const cv = await p.evaluate(() => {
    const b = document.querySelector('[data-block-id="rig-cv"] .sp-canvas-body')
    b.scrollIntoView({ block: 'center' })
    const r = b.getBoundingClientRect()
    return { x: Math.round(r.left + r.width * 0.6), y: Math.round(r.top + r.height * 0.5), r: { left: r.left, top: r.top, w: r.width, h: r.height } }
  })
  await p.mouse.click(cv.x, cv.y, { button: 'right' })
  await p.waitForTimeout(W)
  m = await menu()
  ok(m && m.label === 'Canvas' && m.rows.includes('Add a card here'), 'right-click on an empty canvas: the canvas menu')
  await clickRow('Add a card here')
  const added = await p.evaluate(() => {
    const pg = window.bento.doc.pages.find((x) => x.id === 'sd-tracker')
    const cards = pg.blocks.filter((b) => b.parent === 'rig-cv')
    const c = cards[cards.length - 1]
    const el = document.querySelector(`[data-block-id="${c.id}"]`)
    const r = el.getBoundingClientRect()
    return { n: cards.length, x: c.x, y: c.y, left: r.left, top: r.top }
  })
  ok(added.n === 2, 'Add a card here adds a card')
  ok(Math.abs(added.left - cv.x) <= 3 && Math.abs(added.top - cv.y) <= 3,
    `…whose corner is where the click was (card ${Math.round(added.left)},${Math.round(added.top)} vs ${cv.x},${cv.y})`)
  await undo()
  ok(await pagesJson() === before, 'one ⌘Z removes it')

  // A code block holds TEXT, not inline html: no Colour row (the format bar
  // refuses marks there for the same reason), the rest of the block menu stays.
  const code = await p.evaluate(() => {
    const el = document.querySelector('.sp-main [data-block-id="rig-code"] code')
    el.scrollIntoView({ block: 'center' })
    const r = el.getBoundingClientRect()
    return { x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2) }
  })
  await p.mouse.click(code.x, code.y, { button: 'right' })
  await p.waitForTimeout(W)
  m = await menu()
  ok(m && m.label === 'Block options' && m.rows.includes('Duplicate') && !m.rows.includes('Colour'),
    `a code block's menu has no Colour row (${m?.rows.join(' | ')})`)
  await esc()

  // A PHONE: the same contextmenu (Android sends one for a long press) opens the
  // same menu as a bottom sheet, inside the screen.
  console.log('\nat phone width')
  await p.setViewportSize({ width: 390, height: 760 })
  // the panels become drawers (and the bar refits) on the resize
  await p.waitForFunction(() => document.querySelector('.sp-side')?.closest('.bkp')?.classList.contains('bkp-drawer'))
  await p.waitForTimeout(W)
  await go('sd-writing')
  const ph = await p.evaluate((id) => {
    const h = document.querySelector(`[data-edit="${id}"]`)
    h.scrollIntoView({ block: 'center' })
    const r = h.getBoundingClientRect()
    return { x: Math.round(r.left + 20), y: Math.round(r.top + 8) }
  }, tgt.id)
  await p.mouse.click(ph.x, ph.y, { button: 'right' })
  await p.waitForTimeout(W)
  const sheet = await p.evaluate(() => {
    const pop = [...document.querySelectorAll('.bkm-open > .bkm-menu')].pop()
    if (!pop) return null
    const r = pop.getBoundingClientRect()
    return { sheet: pop.classList.contains('sp-mn-sheet'), left: r.left, right: r.right, bottom: r.bottom, label: pop.getAttribute('aria-label') }
  })
  ok(sheet && sheet.label === 'Block options' && sheet.sheet, `the block menu opens as a bottom sheet (${JSON.stringify(sheet)} at ${ph.x},${ph.y})`)
  ok(sheet && sheet.left >= 0 && sheet.right <= 390 && sheet.bottom <= 760, '…inside the screen')
  await esc()

} catch (e) {
  ok(false, `the run reached its end (stopped at: ${String(e?.message ?? e).split('\n')[0]})`)
}
await browser.close()
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
