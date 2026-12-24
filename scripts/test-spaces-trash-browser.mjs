// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The Trash in the packaged document, driven by trusted input (bento/spaces).
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-trash-browser.mjs
//
// The rules are asserted in node (scripts/test-spaces-trash.ts). This is the
// part node cannot see: that a person can do it, and that what they see says
// so. In Chromium, on the built single file, with Playwright's trusted mouse
// and keyboard:
//   1. a page's ⋯ → Move to Trash takes it and its subpage out of the tree
//      (the rows are MEASURED gone, not class-checked), the Trash row counts 1,
//      and the inline link to it is drawn struck through with "in Trash" after
//      it — read from the rendered ::after and from the link's own box, which
//      must have grown by the label's width — while a page card says it too;
//   2. ⌘Z puts it back in one step, ⌘⇧Z deletes it again in one step;
//   3. the Trash panel lists it with its subpage count; opening it shows the
//      band and a page nobody can type in; Restore puts it back IN PLACE —
//      between the same two rows, its subpage indented under it — and ⌘Z
//      undoes exactly that;
//   4. a subpage deleted on its own goes back under its old parent;
//   5. Delete forever (confirm accepted) removes the page from the document,
//      and ⌘Z brings it back to the Trash; Empty trash empties it, one ⌘Z.
//   6. a page dragged onto the Trash row goes to the Trash, one ⌘Z.
// And the deleted page in view is READ-ONLY in fact, not just in the band's
// words: no insert group on the bar, a to-do's box and ⌘B change nothing, no
// format bar over a selection.
// No runtime error anywhere.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const SHELL = new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url).href
const DOC = {
  format: 'bento/spaces', version: 1, docId: 'trash-browser', title: 'Trash rig', home: 'p-home',
  pages: [
    { id: 'p-home', title: 'Home', blocks: [
      { id: 'h1', type: 'p', html: 'See <a href="#p/p-b">the plan</a> today.' },
      { id: 'h2', type: 'pagelink', page: 'p-b' },
    ] },
    { id: 'p-b', title: 'Project B', blocks: [
      { id: 'b1', type: 'p', html: 'The plan.' },
      { id: 'b2', type: 'todo', html: 'A task on it' },
    ] },
    { id: 'p-c', title: 'Notes C', parent: 'p-b', blocks: [{ id: 'c1', type: 'p', html: 'Under B.' }] },
    { id: 'p-d', title: 'Other page', blocks: [{ id: 'd1', type: 'p', html: 'Other.' }] },
  ],
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 })
  await ctx.route(/^https?:/, (r) => r.abort())
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  let confirms = 0
  page.on('dialog', (d) => { confirms++; void d.accept() })
  await page.goto(SHELL)
  await page.waitForFunction(() => window.bento?.doc)
  ok(await page.evaluate((j) => window.bento.loadDoc(j), JSON.stringify(DOC)), 'the fixture space loads')
  // every repaint here is synchronous in the commit; one macrotask lets the
  // click's own handlers finish. No fixed sleeps: they made this rig slow.
  const settle = () => page.evaluate(() => new Promise((r) => setTimeout(r, 20)))

  /** The tree as drawn: label, and its left edge, for every visible row. */
  const tree = () => page.evaluate(() => [...document.querySelectorAll('.sp-tree .sp-treelink')]
    .filter((a) => a.getBoundingClientRect().height > 0)
    .map((a) => ({ t: a.textContent.trim(), x: Math.round(a.querySelector('.sp-tree-ico').getBoundingClientRect().left) })))
  const labels = async () => (await tree()).map((r) => r.t)
  const trashed = () => page.evaluate(() => window.bento.trash().map((e) => e.id).join())
  const undo = () => page.keyboard.press('ControlOrMeta+z')
  const redo = () => page.keyboard.press('ControlOrMeta+Shift+z')
  const linkLook = () => page.evaluate(() => {
    const a = document.querySelector('.sp-page [data-block-id="h1"] a[href="#p/p-b"]')
    if (!a) return null
    const after = getComputedStyle(a, '::after')
    return {
      line: getComputedStyle(a).textDecorationLine,
      after: after.content,
      w: Math.round(a.getBoundingClientRect().width),
      card: document.querySelector('.sp-page .sp-pagecard')?.className ?? '',
      cardText: document.querySelector('.sp-page .sp-pagecard')?.textContent ?? '',
    }
  })
  const home = () => page.evaluate(() => { const a = [...document.querySelectorAll('.sp-tree .sp-treelink')].find((x) => x.textContent.trim() === 'Home'); a?.click() })

  const start = await tree()
  ok(start.map((r) => r.t).join('|') === 'Home|Project B|Notes C|Other page', `the tree before (${start.map((r) => r.t).join('|')})`)
  const live = await linkLook()
  ok(live && !live.line.includes('line-through') && (live.after === 'none' || live.after === 'normal'),
    `control: the live link is not struck and has no label (${JSON.stringify(live)})`)

  // ---- 1. Move to Trash, from the page's ⋯ --------------------------------
  const rowB = page.locator('.sp-tree .sp-treelink', { hasText: 'Project B' })
  await rowB.hover()
  await rowB.locator('.sp-rowmore').click()
  const item = page.locator('.bkm-item', { hasText: 'Move to Trash' })
  const offered = await item.waitFor({ timeout: 3000 }).then(() => true, () => false)
  ok(offered, 'the page\'s ⋯ menu offers Move to Trash')
  if (!offered) throw new Error('no Move to Trash in the page menu')
  await item.click()
  await settle()
  ok((await labels()).join('|') === 'Home|Other page', `the page and its subpage left the tree (${(await labels()).join('|')})`)
  ok(await trashed() === 'p-b', 'and are one Trash entry')
  ok((await page.locator('.sp-trash-count').textContent())?.trim() === '1', 'the Trash row counts it')
  await home()
  await settle()
  const gone = await linkLook()
  ok(gone && gone.line.includes('line-through'), `the link to it is struck through (${gone?.line})`)
  ok(gone && /in Trash/.test(gone.after), `…and says "in Trash" after it (${gone?.after})`)
  // MEASURED, not read back: the label is drawn, so the link's box is wider
  ok(gone && live && gone.w > live.w + 20, `…and the label is really drawn: the link is ${live?.w}px → ${gone?.w}px wide`)
  ok(gone && gone.card.includes('sp-in-trash') && gone.cardText.includes('in Trash'), `the page card says it too (${gone?.cardText})`)
  const html = await page.evaluate(() => window.bento.doc.pages[0].blocks[0].html)
  ok(html === 'See <a href="#p/p-b">the plan</a> today.', 'nothing of the look reached the document')

  // ---- 2. one undo, one redo -----------------------------------------------
  await undo()
  await settle()
  ok((await labels()).join('|') === 'Home|Project B|Notes C|Other page' && await trashed() === '', '⌘Z: back in the tree, in one step')
  const plain = await linkLook()
  ok(plain && !plain.line.includes('line-through') && plain.w === live.w, '…and the link is plain again, its old width')
  await redo()
  await settle()
  ok((await labels()).join('|') === 'Home|Other page' && await trashed() === 'p-b', '⌘⇧Z: in the Trash again, in one step')

  // ---- 3. the panel ---------------------------------------------------------
  await page.locator('.sp-trash-open').click()
  const row = page.locator('.sp-trash-row')
  await row.first().waitFor()
  ok(await row.count() === 1, 'the panel lists one entry')
  const meta = await row.first().locator('.sp-result-txt').textContent()
  ok(/Project B/.test(meta) && /1 subpage/.test(meta) && /top level/.test(meta), `with its title, its subpage and where it goes back (${meta})`)
  await row.first().locator('.sp-trash-item').click()
  await settle()
  const band = await page.evaluate(() => ({
    band: document.querySelector('.sp-trash-band')?.textContent ?? '',
    title: document.querySelector('[data-page-title]')?.textContent ?? '',
    editable: [...document.querySelectorAll('.sp-page [contenteditable="true"]')].length,
  }))
  ok(/in the Trash/.test(band.band) && band.title === 'Project B', `opening it shows the band over the page (${band.band})`)
  ok(band.editable === 0, 'and nothing on it can be typed into')
  // …NOR CHANGED ANY OTHER WAY. The bar's insert buttons, a to-do's box and
  // the format bar all used to commit into a deleted page while the band said
  // it was read-only. Measured: the insert group's box, the doc before/after
  // a real click on the box, and the format bar's box after a real drag.
  const pageB = () => page.evaluate(() => JSON.stringify(window.bento.getPage('p-b')))
  const insertW = () => page.evaluate(() => Math.round(document.querySelector('.sp-group-insert')?.getBoundingClientRect().width ?? -1))
  ok(await insertW() === 0, `the bar's insert group leaves while a deleted page is in view (${await insertW()}px)`)
  const untouched = await pageB()
  const box = await page.locator('.sp-page [data-block-id="b2"] input[type="checkbox"], .sp-page [data-block-id="b2"] [role="checkbox"]').first().boundingBox()
  if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await settle()
  ok(box && await pageB() === untouched, 'a real click on its to-do box changes nothing')
  const para = await page.locator('.sp-page [data-block-id="b1"]').boundingBox()
  await page.mouse.move(para.x + 2, para.y + para.height / 2)
  await page.mouse.down()
  await page.mouse.move(para.x + 60, para.y + para.height / 2)
  await page.mouse.up()
  await settle()
  const fmt = await page.evaluate(() => { const f = document.querySelector('.sp-fmt'); const r = f?.getBoundingClientRect(); return !!(f && r.height > 0 && getComputedStyle(f).visibility !== 'hidden' && getComputedStyle(f).display !== 'none') })
  ok(!fmt, 'selecting its words brings up no format bar')
  await page.keyboard.press('ControlOrMeta+b')
  await settle()
  ok(await pageB() === untouched, '…and ⌘B does nothing to it')
  await page.locator('.sp-trash-band .sp-trash-restore').click()
  await settle()
  const back = await tree()
  ok(back.map((r) => r.t).join('|') === 'Home|Project B|Notes C|Other page', `Restore: back in place (${back.map((r) => r.t).join('|')})`)
  const xB = back.find((r) => r.t === 'Project B')?.x, xC = back.find((r) => r.t === 'Notes C')?.x
  ok(xC > xB, `…its subpage indented under it again (${xB} → ${xC})`)
  ok(await page.locator('.sp-trash-band').count() === 0, '…and the band is gone')
  ok(await insertW() > 100, `…and the insert group is back on the bar (${await insertW()}px)`)
  await undo()
  await settle()
  ok(await trashed() === 'p-b' && (await labels()).join('|') === 'Home|Other page', '⌘Z undoes exactly the restore')
  await redo()
  await settle()

  // ---- 4. a subpage on its own goes back under its parent -----------------
  const rowC = page.locator('.sp-tree .sp-treelink', { hasText: 'Notes C' })
  await rowC.hover()
  await rowC.locator('.sp-rowmore').click()
  await page.locator('.bkm-item', { hasText: 'Move to Trash' }).click()
  await settle()
  ok((await labels()).join('|') === 'Home|Project B|Other page', 'Notes C alone goes to the Trash')
  await page.locator('.sp-trash-open').click()
  await page.locator('.sp-trash-row').first().waitFor()
  const metaC = await page.locator('.sp-trash-row').first().locator('.sp-result-txt').textContent()
  ok(/from “Project B”/.test(metaC), `the panel says where it goes back (${metaC})`)
  await page.locator('.sp-trash-row .sp-trash-restore').first().click()
  await settle()
  ok(await page.locator('.sp-trash-row').count() === 0 && /empty/.test(await page.locator('.sp-trash .sp-noresult').textContent()),
    'the panel updates in place: empty')
  await page.keyboard.press('Escape')
  const backC = await tree()
  ok(backC.map((r) => r.t).join('|') === 'Home|Project B|Notes C|Other page'
    && backC.find((r) => r.t === 'Notes C').x > backC.find((r) => r.t === 'Project B').x, 'back under Project B')

  // ---- 5. delete forever, and empty ----------------------------------------
  await rowB.hover()
  await rowB.locator('.sp-rowmore').click()
  await page.locator('.bkm-item', { hasText: 'Move to Trash' }).click()
  await settle()
  await page.locator('.sp-trash-open').click()
  await page.locator('.sp-trash-row').first().waitFor()
  const before = confirms
  await page.locator('.sp-trash-row .sp-trash-del').first().click()
  await settle()
  ok(confirms === before + 1, 'Delete forever asks first')
  ok(await page.evaluate(() => !window.bento.doc.pages.some((p) => p.id === 'p-b' || p.id === 'p-c')), 'and the pages leave the document')
  await page.keyboard.press('Escape')
  await undo()
  await settle()
  ok(await trashed() === 'p-b' && await page.evaluate(() => window.bento.doc.pages.length) === 4, '⌘Z: back, still in the Trash')
  await page.locator('.sp-trash-open').click()
  await page.locator('.sp-trash-empty').click()
  await settle()
  ok(confirms === before + 2 && await page.evaluate(() => window.bento.doc.pages.length) === 2, 'Empty trash asks, then empties')
  await page.keyboard.press('Escape')
  await undo()
  await settle()
  ok(await trashed() === 'p-b', 'one ⌘Z brings the whole Trash back')

  // ---- 6. a page dragged onto the Trash row goes to the Trash --------------
  await page.locator('.sp-tree .sp-treelink', { hasText: 'Other page' }).dragTo(page.locator('.sp-trash-open'))
  await settle()
  ok((await trashed()).split(',').sort().join() === 'p-b,p-d' && !(await labels()).includes('Other page'),
    `a page dropped on the Trash row goes to the Trash (${await trashed()})`)
  await undo()
  await settle()
  ok(await trashed() === 'p-b' && (await labels()).includes('Other page'), '…and one ⌘Z brings it back')

  ok(errors.length === 0, `no runtime errors (${errors.join(' | ')})`)
} catch (e) {
  // a step that cannot happen is a red row, never a bare crash
  ok(false, `the walk reached its end (${String(e?.message ?? e).split('\n')[0]})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
