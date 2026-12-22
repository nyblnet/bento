#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces: features that meet each other, on the built shell, with trusted input.
//
// Every feature has its own rig, and each of those passes on a build that has
// only that feature. What this file holds is the behaviour that exists only
// where two of them meet: the same key, the same paste, the same menu row, the
// same file dropped on the window. Each row names the pair.
//
//   npm run build:single --prefix spaces
//   PLAYWRIGHT_MODULE=<path>/playwright/index.mjs node scripts/test-spaces-together-browser.mjs
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const SHELL = new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url).href
const W = 60
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
await ctx.route(/^https?:/, (r) => r.abort())

/** A fresh tab holding these pages, open on `home`. One tab per section, so no section depends on another. */
async function open(pages, extra = {}) {
  const p = await ctx.newPage()
  p.on('dialog', (d) => void d.accept())
  p.on('pageerror', (e) => ok(false, `no page error (${e.message})`))
  p.setDefaultTimeout(5000)
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-mark'))
  await p.evaluate(({ pages, extra }) => {
    const doc = JSON.parse(JSON.stringify(window.bento.doc))
    Object.assign(doc, extra, { pages })
    if (!window.bento.loadDoc(JSON.stringify(doc))) throw new Error('the rig space did not load')
  }, { pages, extra })
  await go(p, 'home')
  return p
}
const go = async (p, id) => {
  await p.evaluate((id) => { location.hash = `#p/${id}` }, id)
  await p.waitForFunction((id) => document.querySelector(`.sp-tree a.sp-here[href="#p/${id}"]`), id)
  await p.waitForTimeout(W)
}
const blocks = (p, id = 'home') => p.evaluate((id) => window.bento.doc.pages.find((x) => x.id === id)?.blocks ?? [], id)
const caretIn = async (p, id) => {
  await p.locator(`.sp-main [data-edit="${id}"]`).click()
  await p.keyboard.press('End')
  await p.waitForTimeout(W)
}
const section = async (name, run) => {
  console.log(`\n${name}`)
  try { await run() } catch (e) { ok(false, `${name}: the run reached its end (stopped at: ${String(e?.message ?? e).split('\n')[0]})`) }
}

// ---- block references × structured paste ------------------------------------
await section('copying blocks, and pasting them', async () => {
  const p = await open([
    { id: 'home', title: 'Home', blocks: [{ id: 'h1', type: 'p', html: 'Here: ' }, { id: 'h2', type: 'pagelink', page: 'other' }] },
    { id: 'other', title: 'Other', blocks: [{ id: 'o1', type: 'p', html: 'There' }] },
  ])
  // the page card, through the block menu's own Copy, and a real paste
  await p.locator('.sp-main [data-block-id="h2"]').hover()
  await p.locator('.sp-main [data-block-id="h2"] > .sp-gutter button[aria-label="Block options"]').click()
  await p.getByRole('menuitem', { name: 'Copy', exact: true }).click()
  await p.waitForTimeout(W)
  await caretIn(p, 'h1')
  await p.keyboard.press(`${MOD}+v`)
  await p.waitForTimeout(W * 3)
  const now = await blocks(p)
  ok(now.filter((b) => b.type === 'pagelink' && b.page === 'other').length === 2 && now.find((b) => b.id === 'h1').html.trim() === 'Here:',
    `a copied page card pastes as a page card, not as a link in the line (${now.map((b) => b.type).join(', ')}; ${JSON.stringify(now[0].html)})`)
  await p.close()
})

// ---- block references × the Trash --------------------------------------------
await section('a block of a page in the Trash', async () => {
  const p = await open([
    { id: 'home', title: 'Home', blocks: [{ id: 'h1', type: 'p', html: '' }, { id: 'h2', type: 'embed', page: 'old', block: 'o1', html: '<a href="#p/old/o1">Old plan</a>' }] },
    { id: 'old', title: 'Old plan', blocks: [{ id: 'o1', type: 'p', html: 'the hidden sentence' }] },
  ])
  const embed = () => p.locator('.sp-main [data-block-id="h2"]').innerText()
  ok((await embed()).includes('the hidden sentence'), 'control: the embed of one block shows it')
  await p.evaluate(() => window.bento.trashPage('old'))
  await p.waitForTimeout(W)
  ok(!(await embed()).includes('the hidden sentence') && /Trash/.test(await embed()), `the embed says the page is in the Trash and shows none of it (${JSON.stringify(await embed())})`)
  // reading view swallows ⌘Z, and a page in the Trash is locked like the reading view
  await p.evaluate(() => { location.hash = '#p/old' })
  await p.waitForTimeout(W)
  await p.keyboard.press(`${MOD}+z`)
  await p.waitForTimeout(W)
  ok(await p.evaluate(() => window.bento.trash().length) === 0, 'with the deleted page in view, ⌘Z takes the delete back')
  await p.close()
})

// ---- favorites and recents × the Trash ---------------------------------------
await section('a favorite that is deleted', async () => {
  const p = await open([
    { id: 'home', title: 'Home', blocks: [{ id: 'h1', type: 'p', html: 'x' }] },
    { id: 'star', title: 'Starred', blocks: [{ id: 's1', type: 'p', html: 'y' }] },
  ])
  await go(p, 'star')
  await p.keyboard.press(`${MOD}+Shift+f`)
  await go(p, 'home')
  const favs = () => p.locator('.sp-fav-row').allInnerTexts()
  const recent = async () => {
    await p.keyboard.press(`${MOD}+k`)
    await p.waitForTimeout(W * 2)
    const r = await p.locator('.sp-recent').allInnerTexts()
    await p.keyboard.press('Escape')
    await p.waitForTimeout(W)
    return r
  }
  const has = (l) => l.some((x) => x.includes('Starred'))
  ok(has(await favs()) && has(await recent()), 'control: the page is a favorite and a recent one')
  await p.evaluate(() => window.bento.trashPage('star'))
  await p.waitForTimeout(W)
  const f = await favs(), r = await recent()
  ok(!has(f) && !has(r), `in the Trash it is in neither list (${JSON.stringify([f, r])})`)
  await p.evaluate(() => window.bento.restorePage('star'))
  await p.waitForTimeout(W)
  ok(has(await favs()), 'restored, its star is back')
  await p.close()
})

// ---- the right-click menu × block references --------------------------------
await section('Copy link to block, from a right-click', async () => {
  const p = await open([
    { id: 'home', title: 'Home', blocks: [{ id: 'h1', type: 'p', html: 'See ' }] },
    { id: 'long', title: 'Long page', blocks: [...Array.from({ length: 60 }, (_, i) => ({ id: `l${i}`, type: 'p', html: `line ${i}` })), { id: 'far', type: 'p', html: 'the far line' }] },
  ])
  await go(p, 'long')
  await p.locator('.sp-main [data-edit="far"]').click({ button: 'right' })
  const rows = p.locator('.bkm-open > .bkm-menu .bkm-item', { hasText: 'Copy link to block' })
  ok(await rows.count() === 1, `the menu offers it once (${await rows.count()})`)
  await rows.first().click()
  await p.waitForTimeout(W)
  await go(p, 'home')
  await caretIn(p, 'h1')
  await p.keyboard.press(`${MOD}+v`)
  await p.waitForTimeout(W * 3)
  const html = (await blocks(p)).find((b) => b.id === 'h1').html
  ok((html.match(/href="#p\/long\/far"/g) ?? []).length === 1, `pasted, it is one link to that block (${html})`)
  await p.locator('.sp-main [data-edit="h1"] a').click()
  await p.waitForFunction(() => document.querySelector('.sp-main [data-edit="far"]'))
  await p.waitForTimeout(700)
  const at = await p.evaluate(() => { const r = document.querySelector('.sp-main [data-edit="far"]').getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: innerHeight } })
  ok(at.top >= 0 && at.bottom <= at.h, `and following it scrolls to the block (${JSON.stringify(at)})`)
  await p.close()
})

// ---- block selection × structured paste, and × the right-click menu ----------
await section('several blocks selected', async () => {
  const p = await open([
    { id: 'home', title: 'Home', blocks: [
      { id: 'a', type: 'callout', html: 'Mind this', tone: 'warning' }, { id: 'a1', type: 'p', html: 'inside', parent: 'a' },
      { id: 'b', type: 'todo', html: 'done one', done: true }, { id: 'c', type: 'p', html: '' },
    ] },
  ])
  const sel = () => p.locator('.sp-main [aria-selected="true"]').count()
  await p.locator('.sp-main [data-edit="a"]').click()
  await p.keyboard.press('Escape')
  await p.keyboard.press('Shift+ArrowDown')
  await p.keyboard.press('Shift+ArrowDown')
  await p.waitForTimeout(W)
  const n = await sel()
  ok(n >= 2, `Esc and ⇧↓ select them (${n})`)
  // the pair: a right-click on one of them is a menu for all of them
  await p.locator('.sp-main [data-edit="b"]').click({ button: 'right' })
  const menu = p.locator('.bkm-open > .bkm-menu')
  ok(/[23] blocks selected/i.test(await menu.innerText()), `a right-click inside the selection acts on the selection (${JSON.stringify((await menu.innerText()).split('\n')[0])})`)
  await p.keyboard.press('Escape')
  ok(await sel() === n, 'and closing that menu keeps it')
  await p.keyboard.press(`${MOD}+c`)
  await caretIn(p, 'c')
  await p.keyboard.press(`${MOD}+v`)
  await p.waitForTimeout(W * 3)
  const now = await blocks(p), copy = now.filter((b) => !['a', 'a1', 'b'].includes(b.id))
  const call = copy.find((b) => b.type === 'callout')
  ok(call?.tone === 'warning' && copy.some((b) => b.parent === call.id && b.html === 'inside') && copy.some((b) => b.type === 'todo' && b.done === true),
    `⌘C there pastes the same blocks: the callout with its tone and its child, the ticked to-do (${copy.map((b) => b.type + (b.parent ? '↳' : '')).join(', ')})`)
  await p.close()
})

// ---- foldable sections × links, the outline and the toc block ----------------
await section('a link into something folded', async () => {
  const lines = (k) => Array.from({ length: 30 }, (_, i) => ({ id: `${k}${i}`, type: 'p', html: `${k} ${i}` }))
  const p = await open([
    { id: 'home', title: 'Home', blocks: [
      { id: 'toc', type: 'toc', html: 'Contents' }, { id: 'one', type: 'h1', html: 'One' }, ...lines('x'),
      { id: 'sub', type: 'h2', html: 'Inside one' }, ...lines('y'),
      { id: 'th', type: 'h1', html: 'Closed', toggle: true, open: false }, { id: 'deep', type: 'p', html: 'in the toggle heading', parent: 'th' }, ...lines('z'),
    ] },
    { id: 'from', title: 'From', blocks: [{ id: 'f1', type: 'p', html: 'to <a href="#p/home/y5">y five</a> and <a href="#p/home/deep">deep</a>' }] },
  ])
  const seen = (id) => p.evaluate((id) => { const r = document.querySelector(`.sp-main [data-block-id="${id}"]`)?.getBoundingClientRect(); return !!r && r.height > 0 && r.top >= 0 && r.top < innerHeight }, id)
  const fold = async () => {
    await p.locator('.sp-main [data-block-id="one"]').hover()
    await p.locator('.sp-main [data-block-id="one"] .sp-fold').click()
    await p.waitForTimeout(W)
  }
  const top = () => p.evaluate(() => { document.querySelector('.sp-main').scrollTop = 0 })
  await fold()
  ok(!(await seen('sub')), 'control: the section is folded away')
  await p.locator('.sp-main a[data-toc="sub"]').click()
  await p.waitForTimeout(900)
  ok(await seen('sub'), 'the table of contents opens the section and goes to its heading')
  await top(); await fold()
  await p.locator('.sp-outline a', { hasText: 'Inside one' }).click()
  await p.waitForTimeout(900)
  ok(await seen('sub'), 'so does the outline')
  await top(); await fold()
  await go(p, 'from')
  await p.locator('.sp-main a', { hasText: 'y five' }).click()
  await p.waitForTimeout(900)
  ok(await seen('y5'), 'and a block link from another page')
  const before = JSON.stringify(await blocks(p))
  await go(p, 'from')
  await p.locator('.sp-main a', { hasText: 'deep' }).click()
  await p.waitForTimeout(900)
  ok(await seen('deep') && JSON.stringify(await blocks(p)) === before, 'a link into a closed toggle heading shows the block, and following it is not an edit')
  await p.close()
})

await browser.close()
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
