// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Page types (collections), driven in the BUILT spaces shell.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-collections-browser.mjs
//
// The pure half (type CRUD, field subsets, values kept, views and relations of
// a type, Markdown, the agent verbs, an older build and an older sync peer,
// CRDT merges) is scripts/test-spaces-collections.ts. This is the half only a
// browser can answer, with trusted input (page.mouse, page.keyboard), light and
// dark:
//
//   1. a type is MADE in the Types manager, reached from the page list's ▾:
//      named, given an icon and a colour, two properties ticked and reordered
//      (once with the ↑ button, once by dragging the handle) — ONE commit, and
//      ONE undo puts the document back exactly;
//   2. the page list's ＋ offers "New Book"; the page it makes is a Book whose
//      header strip shows EXACTLY the type's fields, in the type's order, led
//      by the type's chip — one undo removes the page;
//   3. an untyped page with a value the type does not list is given the type
//      from its ⋯ menu: the type's fields appear, the other value waits behind
//      "More properties" — measured HIDDEN (zero box), then shown by a click —
//      and is still in the document; one undo restores the page exactly;
//   4. the type's chip opens the Type menu, and "No type" clears it (one undo);
//   5. a view whose source is set to the type (the view's own Pages menu)
//      lists exactly the type's pages, with the type's fields as its columns;
//   6. ⌘K "book" offers "New Book" after the pages it finds, and Enter on it
//      makes one;
//   7. the Types manager's "Make overview" makes a page holding a table of
//      the type, which becomes the type's home for new pages;
//   8. no page error, and the chip and the manager are screenshotted.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const SHELL = new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url).href
const SHOTS = process.env.SHOTS_DIR || ''
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

/** A small space with a schema, no types yet, an untyped page carrying a
 *  status, and a home page holding a table view of the backlog. */
function loadFixture() {
  const doc = JSON.parse(JSON.stringify(window.bento.doc))
  doc.fields = [
    { key: 'status', label: 'Status', vt: 'select', def: 'todo', options: [
      { id: 'todo', label: 'Todo', color: '#5B8DEF', group: 'unstarted' },
      { id: 'done', label: 'Done', color: '#2FA37C', group: 'done' }] },
    { key: 'author', label: 'Author', vt: 'text' },
    { key: 'rating', label: 'Rating', vt: 'number' },
    { key: 'read', label: 'Read', vt: 'checkbox' },
  ]
  delete doc.types
  doc.templates = []
  doc.pages = [
    { id: 'home', title: 'Home', blocks: [
      { id: 'v1', type: 'view', layout: 'table', html: 'Shelf' },
      { id: 'h2', type: 'p', html: 'Welcome.' }] },
    { id: 'dune', title: 'Dune', blocks: [
      { id: 'd-s', type: 'prop', key: 'status', value: 'done', html: 'Status: Done' },
      { id: 'd-b', type: 'p', html: 'A classic.' }] },
    { id: 'notes', title: 'Notes', blocks: [{ id: 'n-b', type: 'p', html: 'Just notes.' }] },
  ]
  doc.home = 'home'
  return window.bento.loadDoc(JSON.stringify(doc))
}

const docJson = (p) => p.evaluate(() => JSON.stringify({ pages: window.bento.doc.pages, types: window.bento.doc.types ?? null }))
const pageJson = (p, id) => p.evaluate((x) => JSON.stringify(window.bento.doc.pages.find((pg) => pg.id === x) ?? null), id)
async function go(p, id) {
  await p.evaluate((x) => { location.hash = `#p/${x}` }, id)
  await p.waitForTimeout(300)
}
async function clickCenter(p, loc) {
  const l = typeof loc === 'string' ? p.locator(loc) : loc
  const one = l.filter({ visible: true }).first()
  await one.scrollIntoViewIfNeeded()
  const r = await one.boundingBox()
  await p.mouse.click(r.x + r.width / 2, r.y + r.height / 2)
  await p.waitForTimeout(180)
}
const undo = async (p) => { await p.evaluate(() => window.bento.undo()); await p.waitForTimeout(200) }
/** The fields the header strip SHOWS, left to right — measured boxes, not attributes. */
const shownFields = (p) => p.evaluate(() => [...document.querySelectorAll('.sp-main .sp-props > .sp-prop')]
  .filter((n) => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 })
  .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top || a.getBoundingClientRect().left - b.getBoundingClientRect().left)
  .map((n) => n.dataset.field))

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  for (const theme of ['light', 'dark']) {
    console.log(`\n${theme} theme\n`)
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: theme })
    await ctx.addInitScript((th) => { try { localStorage.setItem('bento-theme', th) } catch {} }, theme)
    await ctx.route(/^https?:/, (r) => r.abort())
    const p = await ctx.newPage()
    p.on('pageerror', (e) => ok(false, `no page error (${e.message})`))
    p.on('dialog', (d) => d.accept())
    await p.goto(SHELL)
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-mark'))
    ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the tab is visible (rAF is not throttled)')
    ok(await p.evaluate(loadFixture), 'the fixture loads through bento.loadDoc')
    p.setDefaultTimeout(4000)
    const hasTypes = await p.evaluate(() => typeof window.bento.types === 'function')
    ok(hasTypes, 'this build has page types (bento.types)')
    const step = async (name, fn) => {
      if (!hasTypes) { ok(false, `${name}: this build has no page types`); return }
      try { await fn() } catch (e) {
        ok(false, `${name}: ${String(e?.message ?? e).split('\n')[0]}`)
        await p.keyboard.press('Escape').catch(() => {})
        await p.keyboard.press('Escape').catch(() => {})
      }
    }
    await go(p, 'home')

    // ---- 1. make a type in the manager ---------------------------------------
    await step('1. make a type', async () => {
      const before = await docJson(p)
      await clickCenter(p, '.sp-newsplit .sp-newmenu button')
      await clickCenter(p, p.getByRole('menuitem', { name: 'Types…' }))
      await p.locator('.sp-dlg').filter({ hasText: 'Types' }).waitFor()
      await clickCenter(p, p.locator('.sp-dlg button', { hasText: 'New type' }))
      ok(await p.evaluate(() => document.activeElement?.id === 'sp-ty-name'), 'the form opens with the name focused')
      await p.keyboard.type('Book')
      await clickCenter(p, '.sp-ty-iconopt[data-icon="book"]')
      await clickCenter(p, '.sp-ty-swatch[data-color="#A97BE0"]')
      ok(await p.locator('.sp-ty-iconopt[data-icon="book"]').getAttribute('aria-checked') === 'true', 'the icon picked is checked')
      await clickCenter(p, '.sp-ty-field[data-key="author"] input')
      await clickCenter(p, '.sp-ty-field[data-key="read"] input')
      await clickCenter(p, '.sp-ty-field[data-key="rating"] input')
      let order = await p.locator('.sp-ty-field.sp-on').evaluateAll((ls) => ls.map((l) => l.dataset.key))
      ok(order.join() === 'author,read,rating', `ticked properties line up in the order ticked (${order})`)
      // the ↑ button: Rating above Read
      await clickCenter(p, '.sp-ty-field[data-key="rating"] [data-move="-1"]')
      order = await p.locator('.sp-ty-field.sp-on').evaluateAll((ls) => ls.map((l) => l.dataset.key))
      ok(order.join() === 'author,rating,read', `↑ moves a property up (${order})`)
      // the handle: drag Author below Read (HTML5 drag, trusted mouse)
      await p.locator('.sp-ty-field[data-key="author"]').dragTo(p.locator('.sp-ty-field[data-key="read"]'),
        { targetPosition: { x: 40, y: 26 } })
      await p.waitForTimeout(150)
      order = await p.locator('.sp-ty-field.sp-on').evaluateAll((ls) => ls.map((l) => l.dataset.key))
      ok(order.join() === 'rating,read,author', `dragging the handle reorders too (${order})`)
      if (SHOTS) await p.screenshot({ path: join(SHOTS, `type-form-${theme}.png`) })
      await clickCenter(p, p.locator('.sp-dlg button', { hasText: 'Make type' }))
      const ty = await p.evaluate(() => window.bento.types())
      ok(ty.length === 1 && ty[0].name === 'Book' && ty[0].icon === 'book' && ty[0].color === '#A97BE0' && ty[0].fields.join() === 'rating,read,author',
        `the type is stored with its name, look and field order (${JSON.stringify(ty)})`)
      ok(await p.locator('.sp-types-row').count() === 1, 'the manager lists it')
      if (SHOTS) await p.screenshot({ path: join(SHOTS, `types-${theme}.png`) })
      await p.keyboard.press('Escape')
      await undo(p)
      ok(await docJson(p) === before, 'ONE undo removes it exactly')
      await p.evaluate(() => window.bento.redo())
      await p.waitForTimeout(150)
      ok((await p.evaluate(() => window.bento.types())).length === 1, 'and redo brings it back')
    })

    // ---- 2. a new page of the type ----------------------------------------
    let made = ''
    await step('2. a new page of the type, from ＋', async () => {
      const n0 = await p.evaluate(() => window.bento.doc.pages.length)
      await clickCenter(p, '.sp-newsplit .sp-newpage')
      await clickCenter(p, p.getByRole('menuitem', { name: 'New Book' }))
      await p.waitForTimeout(250)
      made = await p.evaluate(() => location.hash.replace('#p/', ''))
      const pg = JSON.parse(await pageJson(p, made))
      ok(pg?.type === 'ty-book', `the page is a Book (${pg?.type})`)
      ok(await p.evaluate(() => document.activeElement?.matches('[data-page-title]')), 'the caret is in its title')
      const shown = await shownFields(p)
      ok(shown.join() === 'rating,read,author', `its strip shows exactly the type's fields, in its order (${shown})`)
      const chip = p.locator('.sp-main .sp-type-chip')
      ok((await chip.textContent())?.includes('Book'), 'led by the type\'s chip')
      const tint = await chip.locator('.sp-ty-mark').evaluate((n) => getComputedStyle(n).color)
      ok(tint === 'rgb(169, 123, 224)', `the chip's mark wears the type's colour (${tint})`)
      ok(await p.locator('.sp-main .sp-props-more').count() === 0, 'nothing waits behind More properties')
      if (SHOTS) await p.screenshot({ path: join(SHOTS, `typed-page-${theme}.png`), clip: { x: 0, y: 0, width: 1280, height: 330 } })
      await undo(p)
      ok(await p.evaluate(() => window.bento.doc.pages.length) === n0, 'ONE undo removes the page')
      await p.evaluate(() => window.bento.redo())
      await p.waitForTimeout(150)
    })

    // ---- 3. give an untyped page the type ----------------------------------
    await step('3. type an existing page — no value lost', async () => {
      await go(p, 'dune')
      const before = await pageJson(p, 'dune')
      const row = p.locator('.sp-tree a[href="#p/dune"]')
      await row.hover()
      await clickCenter(p, row.locator('.sp-rowmore'))
      await clickCenter(p, p.getByRole('menuitem', { name: /^Page type/ }))
      await clickCenter(p, p.getByRole('menuitem', { name: 'Book' }))
      const pg = JSON.parse(await pageJson(p, 'dune'))
      ok(pg.type === 'ty-book' && pg.blocks.some((b) => b.key === 'status' && b.value === 'done'), 'the page is a Book and still holds its status')
      let shown = await shownFields(p)
      ok(shown.join() === 'rating,read,author', `the strip shows the type's fields (${shown})`)
      const statusBox = () => p.evaluate(() => {
        const n = document.querySelector('.sp-main .sp-props > .sp-prop[data-field="status"]')
        const r = n?.getBoundingClientRect()
        return r ? r.width * r.height : -1
      })
      ok(await statusBox() === 0, 'the status is drawn with a zero box — waiting behind More properties')
      const more = p.locator('.sp-main .sp-props-more')
      ok((await more.textContent())?.includes('1'), `the button counts it (${await more.textContent()})`)
      await clickCenter(p, more)
      ok(await statusBox() > 0, 'a click shows it')
      ok(await more.getAttribute('aria-expanded') === 'true', 'and the button says it is open')
      shown = await shownFields(p)
      ok(shown.slice(0, 3).join() === 'rating,read,author' && shown.includes('status'), `type fields first, then the extra (${shown})`)
      if (SHOTS) await p.screenshot({ path: join(SHOTS, `more-${theme}.png`), clip: { x: 0, y: 0, width: 1280, height: 330 } })
      await undo(p)
      ok(await pageJson(p, 'dune') === before, 'ONE undo restores the page exactly')
      await p.evaluate(() => window.bento.redo())
      await p.waitForTimeout(150)
    })

    // ---- 4. the chip opens the Type menu; No type clears it --------------------
    await step('4. the chip: Type menu, No type', async () => {
      await go(p, 'dune')
      const before = await pageJson(p, 'dune')
      await clickCenter(p, '.sp-main .sp-type-chip')
      const items = await p.getByRole('menuitem').allTextContents()
      ok(items.some((x) => x.includes('No type')) && items.some((x) => x.includes('Book')) && items.some((x) => x.includes('Manage types')),
        `the menu offers No type, the types and the manager (${items.length} rows)`)
      if (SHOTS) await p.screenshot({ path: join(SHOTS, `type-menu-${theme}.png`), clip: { x: 0, y: 0, width: 1280, height: 520 } })
      await clickCenter(p, p.getByRole('menuitem', { name: 'No type' }))
      const pg = JSON.parse(await pageJson(p, 'dune'))
      ok(!('type' in pg) && pg.blocks.some((b) => b.key === 'author'), 'No type deletes the key and keeps every value')
      ok(await p.locator('.sp-main .sp-type-chip').count() === 0, 'the chip is gone')
      ok((await shownFields(p)).includes('status'), 'and every value shows again, in page order')
      await undo(p)
      ok(await pageJson(p, 'dune') === before, 'ONE undo puts the type back')
    })

    // ---- 5. a view of the type ----------------------------------------------
    await step('5. a view whose source is the type', async () => {
      await go(p, 'home')
      const before = await pageJson(p, 'home')
      await clickCenter(p, '.sp-main [data-view-source]')
      await clickCenter(p, p.getByRole('menuitem', { name: /^Book/ }))
      const v = JSON.parse(await pageJson(p, 'home')).blocks.find((b) => b.id === 'v1')
      ok(JSON.stringify(v.source) === '{"type":"ty-book"}', `the view's source is the type (${JSON.stringify(v.source)})`)
      const rows = await p.locator('.sp-main .sp-view-table tbody a.sp-view-cellink').evaluateAll((as) => as.map((a) => a.dataset.page))
      const want = await p.evaluate(() => window.bento.doc.pages.filter((x) => x.type === 'ty-book' && !x.archived).map((x) => x.id))
      ok(rows.length === want.length && want.every((id) => rows.includes(id)), `it lists exactly the type's pages (${rows})`)
      const cols = await p.locator('.sp-main .sp-view-table thead th').evaluateAll((ths) => ths.map((th) => th.textContent.trim()))
      ok(cols.slice(0, 4).join('|') === 'Page|Rating|Read|Author', `its columns are the type's fields in order (${cols.join('|')})`)
      ok((await p.locator('.sp-main [data-view-source]').textContent())?.includes('Book'), 'the Pages button names the type')
      // the view's own New button: a Book, made where Books go, in one commit
      const n0 = await p.evaluate(() => window.bento.doc.pages.length)
      if (SHOTS) await p.screenshot({ path: join(SHOTS, `type-view-${theme}.png`) })
      await clickCenter(p, '.sp-main [data-view-new-type]')
      await p.waitForTimeout(200)
      const id = await p.evaluate(() => location.hash.replace('#p/', ''))
      ok(await p.evaluate((x) => window.bento.doc.pages.find((pg) => pg.id === x)?.type, id) === 'ty-book'
        && await p.evaluate(() => window.bento.doc.pages.length) === n0 + 1, 'the view\'s "New Book" makes a Book and opens it')
      await undo(p)
      ok(await p.evaluate(() => window.bento.doc.pages.length) === n0, 'ONE undo removes it')
      await go(p, 'home')
      await undo(p)
      ok(await pageJson(p, 'home') === before, 'ONE undo puts the view back')
    })

    // ---- 5b. editing a type keeps what the form cannot show -----------------
    await step('5b. Edit: rename a type changed underneath the form', async () => {
      await go(p, 'home')
      await clickCenter(p, '.sp-newsplit .sp-newmenu button')
      await clickCenter(p, p.getByRole('menuitem', { name: 'Types…' }))
      await clickCenter(p, p.locator('.sp-types-row button', { hasText: 'Edit' }))
      // meanwhile: an overview, a key from a newer build, a field not here yet
      await p.evaluate(() => {
        const ty = window.bento.doc.types['ty-book']
        window.bento.doc.types = { 'ty-book': { ...ty, overview: 'notes', template: 'tpl-later', future: 1, fields: [...ty.fields, 'later'] } }
      })
      await p.keyboard.press('Control+a')
      await p.keyboard.type('Novel')
      await p.keyboard.press('Enter')
      await p.waitForTimeout(150)
      const ty = await p.evaluate(() => window.bento.doc.types['ty-book'])
      ok(ty.name === 'Novel' && ty.overview === 'notes' && ty.template === 'tpl-later' && ty.future === 1 && ty.fields.join() === 'rating,read,author,later',
        `Save renames it and drops nothing it did not show (${JSON.stringify(ty)})`)
      await p.keyboard.press('Escape')
      await p.evaluate(() => { window.bento.putType({ id: 'ty-book', name: 'Book', icon: 'book', color: '#A97BE0', fields: ['rating', 'read', 'author'] }) })
      await p.waitForTimeout(150)
    })

    // ---- 6. ⌘K ---------------------------------------------------------------
    await step('6. ⌘K: New Book', async () => {
      await go(p, 'home')
      const n0 = await p.evaluate(() => window.bento.doc.pages.length)
      await p.keyboard.press('Control+k')
      await p.locator('.sp-dlg input.sp-find').waitFor()
      await p.keyboard.type('book')
      await p.waitForTimeout(150)
      const all = await p.locator('.sp-results .sp-result').allTextContents()
      const at = all.findIndex((x) => x.includes('New Book'))
      ok(at >= 0, `the palette offers New Book (${all.length} results)`)
      // pages first — Enter on a query that names a page opens the page — so
      // the arrows walk down to the action, as a person would
      for (let i = 0; i < at; i++) await p.keyboard.press('ArrowDown')
      ok((await p.locator('.sp-results .sp-result.sp-sel').textContent())?.includes('New Book'), 'the arrows reach it')
      await p.keyboard.press('Enter')
      await p.waitForTimeout(300)
      const id = await p.evaluate(() => location.hash.replace('#p/', ''))
      ok(await p.evaluate((x) => window.bento.doc.pages.find((pg) => pg.id === x)?.type, id) === 'ty-book' && await p.evaluate(() => window.bento.doc.pages.length) === n0 + 1,
        'Enter makes a Book')
      await undo(p)
    })

    // ---- 7. the overview -----------------------------------------------------
    await step('7. Make overview', async () => {
      await go(p, 'home')
      await clickCenter(p, '.sp-newsplit .sp-newmenu button')
      await clickCenter(p, p.getByRole('menuitem', { name: 'Types…' }))
      await clickCenter(p, p.locator('.sp-types-row button', { hasText: 'Make overview' }))
      await p.waitForTimeout(250)
      const id = await p.evaluate(() => location.hash.replace('#p/', ''))
      const info = await p.evaluate((x) => ({ page: window.bento.doc.pages.find((pg) => pg.id === x), ty: window.bento.types()[0] }), id)
      ok(info.page?.blocks.some((b) => b.type === 'view' && b.source?.type === 'ty-book' && b.layout === 'table'), 'it is a page holding a table of the type')
      ok(info.ty.overview === id && info.ty.parent === id, 'and it becomes the type\'s overview and its home for new pages')
      ok(await p.locator('.sp-main .sp-view-table tbody tr').count() >= 2, 'the table lists the Books')
      await undo(p)
      ok(await p.evaluate(() => !window.bento.types()[0].overview), 'ONE undo takes it all back')
    })
    await ctx.close()
  }
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
