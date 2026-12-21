// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces COLUMNS on the built shell, in Chromium, with trusted input.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-columns-browser.mjs
//
// The model is pinned in node (test-spaces-columns.ts). This is the half only
// a browser can answer — do the GESTURES do it, does the page LOOK like it —
// and every geometric claim is measured with getBoundingClientRect, never read
// back from a style the code just wrote (CLAUDE.md, "testing gotcha"):
//
//   1. a block dragged by its grip onto the right edge of another (page.mouse,
//      the real HTML5 drag) → the two side by side: same top, left to right;
//      ONE ⌘Z puts the page back exactly;
//   2. onto the edge of a block already in a layout → a third column;
//   3. the gap handle dragged 120px → the left column ~120px wider, the right
//      one narrower, a weight in the file; ONE ⌘Z → even again;
//   4. the last block dragged out of a column → the column goes, and with one
//      column left the layout dissolves; ONE ⌘Z → back;
//   5. a phone (390px) stacks the columns; reading view keeps them side by side;
//   6. `/columns` builds a layout with the caret in column one; ↓ and → cross
//      into the next column; Tab and ⇧⇥ never take a block out of its column;
//      ⌫ on a column's only, empty line takes the column away;
//   7. THE OLDER-BUILD PATH, rendered: the same file with the two types renamed
//      to ones no build knows (what an older build sees) draws every block, in
//      order, at the top level — and saves byte for byte what it loaded.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg, detail) {
  checks++
  if (cond) console.log(`  ok    ${msg}`)
  else { failures++; console.log(`  FAIL  ${msg}`); if (detail !== undefined) console.log(`          ${JSON.stringify(detail)}`) }
}

const SHELL = new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url).href
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 })
// a space never phones home when it is opened; nor does this rig
await context.route(/^https?:/, (route) => route.abort())
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.goto(SHELL)
await page.waitForFunction(() => window.bento?.doc)

/** Replace the space with one page of `blocks` and open it. */
async function load(blocks, title = 'Columns') {
  await page.evaluate(({ blocks, title }) => {
    const d = structuredClone(window.bento.doc)
    d.pages = [{ id: 'pc', title, blocks }]
    d.home = 'pc'
    window.bento.loadDoc(JSON.stringify(d))
  }, { blocks, title })
  await page.waitForTimeout(60)
  await page.locator('.sp-treelink', { hasText: title }).first().click()
  await page.waitForSelector('.sp-page [data-block-id]')
  await page.waitForTimeout(60)
}
const model = () => page.evaluate(() => JSON.stringify(window.bento.doc.pages.find((p) => p.id === 'pc').blocks))
const blocksNow = async () => JSON.parse(await model())
const rect = (id) => page.evaluate((id) => {
  const r = document.querySelector(`.sp-page [data-block-id="${CSS.escape(id)}"]`)?.getBoundingClientRect()
  return r ? { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height } : null
}, id)
const typeOf = async (type) => (await blocksNow()).filter((b) => b.type === type)
const undo = async () => { await page.keyboard.press('Control+z'); await page.waitForTimeout(60) }

/** Drag block `id` by its grip — trusted mouse input, the real HTML5 drag — to (x, y). */
async function dragTo(id, x, y) {
  const r = await rect(id)
  await page.mouse.move(r.l + 12, r.t + r.h / 2)
  const g = await page.locator(`.sp-page [data-block-id="${id}"] > .sp-gutter .sp-ghost[draggable="true"]`).boundingBox()
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2)
  await page.mouse.down()
  await page.mouse.move(g.x + g.width / 2 + 8, g.y + g.height / 2 + 4, { steps: 3 })
  await page.mouse.move(x, y, { steps: 12 })
  await page.waitForTimeout(60)
  const bar = await page.evaluate(() => {
    const b = document.querySelector('.sp-coldrop')
    const r = b?.getBoundingClientRect()
    return r ? { l: r.left, t: r.top, w: r.width, h: r.height } : null
  })
  await page.mouse.up()
  await page.waitForTimeout(60)
  return bar
}

const FLAT = [
  { id: 'a', type: 'p', html: 'A paragraph that becomes the left column.' },
  { id: 'b', type: 'p', html: 'A second paragraph.' },
  { id: 'c', type: 'p', html: 'Drag me beside the first.' },
  { id: 'cc', type: 'bullet', html: 'and my child comes along', parent: 'c' },
]

// ---------------------------------------------------------------------------
console.log('\n1. a block dragged onto the right edge of another: two columns')
await load(FLAT)
const before = await model()
const ra = await rect('a')
const bar = await dragTo('c', ra.r - 14, ra.t + ra.h / 2)
ok(!!bar && Math.abs(bar.l - ra.r) < 10 && bar.h >= ra.h - 1, 'while dragging, a VERTICAL bar stands on the right edge of the target', { bar, ra })
let cols = await typeOf('column')
ok((await typeOf('columns')).length === 1 && cols.length === 2, 'the drop made one layout of two columns')
let A = await rect('a'), C = await rect('c'), CC = await rect('cc')
ok(A && C && Math.abs(A.t - C.t) < 2 && C.l >= A.r + 20, 'measured: the two blocks sit SIDE BY SIDE — same top, the dragged one to the right with a gap', { A, C })
ok(CC && CC.t > C.t && CC.l >= C.l, 'the dragged block\'s child came with it, under it, in its column')
ok(A.w > 250 && Math.abs(A.w - C.w) < 4, 'the two columns are the same width', { A: A.w, C: C.w })
ok(!(await page.locator('.sp-page .sp-b-columns > .sp-gutter, .sp-page .sp-b-column > .sp-gutter').count()), 'a layout and a column carry no grip of their own (the first line\'s is the only one there)')
await undo()
ok(await model() === before, 'ONE ⌘Z puts the page back exactly as it was')
await page.keyboard.press('Control+Shift+z')
await page.waitForTimeout(60)
ok((await typeOf('column')).length === 2, '…and redo brings the columns back')

// ---------------------------------------------------------------------------
console.log('\n2. onto the edge of a block already in a layout: a third column')
const rc = await rect('c')
await dragTo('b', rc.r - 12, rc.t + rc.h / 2)
cols = await typeOf('column')
const B = await rect('b')
A = await rect('a'); C = await rect('c')
ok(cols.length === 3 && Math.abs(B.t - A.t) < 2 && B.l > C.r && C.l > A.r, 'three columns in a row: a | c | b', { A, C, B })
await undo()

// ---------------------------------------------------------------------------
console.log('\n3. the gap handle: drag to resize, one commit')
const lay = (await typeOf('columns'))[0].id
const gap = page.locator(`.sp-page [data-block-id="${lay}"] > .sp-colgap[data-gap="0"]`)
const A0 = await rect(cols[0].id), C0 = await rect(cols[1].id)
const gb = await gap.boundingBox()
ok(!!gb && gb.x > A0.r - 2 && gb.x + gb.width < C0.l + 2, 'the handle sits in the gap between the two columns', { gb, A0: A0.r, C0: C0.l })
const preResize = await model()
await page.mouse.move(gb.x + gb.width / 2, gb.y + 20)
await page.mouse.down()
await page.mouse.move(gb.x + gb.width / 2 + 60, gb.y + 20, { steps: 5 })
await page.mouse.move(gb.x + gb.width / 2 + 120, gb.y + 20, { steps: 5 })
await page.mouse.up()
await page.waitForTimeout(60)
const A1 = await rect(cols[0].id), C1 = await rect(cols[1].id)
ok(Math.abs((A1.w - A0.w) - 120) < 12 && Math.abs((C0.w - C1.w) - 120) < 12, 'measured: the left column grew by the 120px dragged and the right shrank by as much', { left: A1.w - A0.w, right: C0.w - C1.w })
const w = (await typeOf('column')).map((c) => c.weight)
ok(w.every((x) => typeof x === 'number') && w[0] > w[1], 'the widths are in the file, as weights', w)
await undo()
ok(await model() === preResize, 'ONE ⌘Z undoes the whole drag (the live preview was never sixty commits)')
const A2 = await rect(cols[0].id)
ok(Math.abs(A2.w - A0.w) < 2, 'and the columns are even again on screen')
// a click (no drag) is the layout's menu — arriving from the LEFT column, the
// way the handle is on top (from the right, the right column's gutter is)
await page.mouse.move(A2.l + A2.w / 2, A2.t + 10)
await page.mouse.move(gb.x + gb.width / 2, gb.y + 10, { steps: 4 })
ok(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.sp-colgap'), { x: gb.x + gb.width / 2, y: gb.y + 10 }),
  'from the left column, the pointer in the gap is on the resize handle')
await gap.click()
await page.waitForTimeout(60)
const items = await page.getByRole('menuitem').allInnerTexts()
ok(['Add a column', 'Add a block below', 'Unwrap the columns', 'Delete the columns'].every((x) => items.some((i) => i.includes(x))), 'a click on the handle opens the layout\'s options', items)
await page.keyboard.press('Escape')
await page.waitForTimeout(60)

// THE GAP IS SHARED with the right column's gutter. Hovering a line in the
// right column shows its + and grip in the gap, where the resize handle also
// is: the + you can SEE must be the + you click (it opened the layout menu).
{
  const right = (await blocksNow()).find((b) => b.parent === cols[1].id).id
  const R = await rect(right)
  await page.mouse.move(R.l + 30, R.t + 8)
  await page.mouse.move(R.l + 4, R.t + 8, { steps: 3 })
  await page.waitForTimeout(150)
  const hits = await page.evaluate((id) => [...document.querySelectorAll(`.sp-page [data-block-id="${CSS.escape(id)}"] > .sp-gutter .sp-ghost`)].map((g) => {
    const r = g.getBoundingClientRect()
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return { cls: g.className, mine: !!at && g.contains(at), at: at?.className }
  }), right)
  ok(hits.length === 2 && hits.every((h) => h.mine), 'a hovered right-column line: its + and its grip, in the gap, are what a click there hits', hits)
}

// ---------------------------------------------------------------------------
console.log('\n4. the last block dragged out of a column')
await load([
  { id: 'L', type: 'columns', html: '' },
  { id: 'C1', type: 'column', parent: 'L', html: '' },
  { id: 'a', type: 'p', parent: 'C1', html: 'Left.' },
  { id: 'C2', type: 'column', parent: 'L', html: '' },
  { id: 'c', type: 'p', parent: 'C2', html: 'Right, and about to leave.' },
  { id: 'z', type: 'p', html: 'Below the layout.' },
])
const preOut = await model()
const rz = await rect('z')
await dragTo('c', rz.l + rz.w / 2, rz.b - 4)
let now = await blocksNow()
ok(!now.some((b) => b.type === 'columns' || b.type === 'column'), 'the column it left is gone, and with one column left the layout dissolved')
ok(now.map((b) => b.id).join() === 'a,z,c' && now.every((b) => b.parent === undefined), 'the page is plain blocks again, the dragged one below the target', now.map((b) => [b.id, b.parent]))
A = await rect('a'); const Z = await rect('z')
ok(Math.abs(A.w - Z.w) < 2, 'measured: the left column\'s block is full width again')
await undo()
ok(await model() === preOut, 'ONE ⌘Z restores the layout, both columns and the block in place')

// ---------------------------------------------------------------------------
console.log('\n5. narrow screens stack; reading view keeps the row')
await load([
  { id: 'L', type: 'columns', html: '' },
  { id: 'C1', type: 'column', parent: 'L', html: '' },
  { id: 'a', type: 'p', parent: 'C1', html: 'Column one.' },
  { id: 'C2', type: 'column', parent: 'L', html: '' },
  { id: 'c', type: 'p', parent: 'C2', html: 'Column two.' },
])
await page.locator('button', { hasText: 'Reading view' }).first().click()
await page.waitForTimeout(60)
const reading = await page.evaluate(() => !!document.querySelector('.sp-reading') && !document.querySelector('.sp-page [contenteditable="true"]'))
A = await rect('C1'); C = await rect('C2')
ok(reading && A && C && Math.abs(A.t - C.t) < 2 && C.l > A.r, 'reading view: still side by side (and nothing editable)', { reading, A, C })
ok(!(await page.locator('.sp-colgap').count()), 'reading view draws no handles')
await page.keyboard.press('Escape')
await page.waitForTimeout(60)
await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(60)
A = await rect('C1'); C = await rect('C2')
ok(A && C && C.t >= A.b - 1 && Math.abs(A.l - C.l) < 2 && Math.abs(A.w - C.w) < 2, 'measured at 390px: the columns STACK, column one on top, both full width', { A, C })
await page.setViewportSize({ width: 1280, height: 900 })
await page.waitForTimeout(60)
A = await rect('C1'); C = await rect('C2')
ok(Math.abs(A.t - C.t) < 2 && C.l > A.r, 'and side by side again on the next screen up — the file never changed')

// ---------------------------------------------------------------------------
console.log('\n6. /columns, and the keys')
await load([{ id: 'a', type: 'p', html: 'Above.' }, { id: 'e', type: 'p', html: '' }])
await page.locator('.sp-page [data-edit="e"]').click()
await page.keyboard.type('/')
await page.waitForSelector('.sp-result')
await page.keyboard.type('columns')
await page.waitForTimeout(60)
const offered = await page.locator('.sp-result').evaluateAll((ns) => ns.map((n) => n.dataset.insert))
ok(['columns:2', 'columns:3', 'columns:4'].every((k) => offered.includes(k)), '/columns offers 2, 3 and 4 columns', offered)
await page.locator('.sp-result[data-insert="columns:3"]').click()
await page.waitForTimeout(60)
cols = await typeOf('column')
const focusedId = () => page.evaluate(() => document.activeElement?.closest('[data-block-id]')?.dataset.blockId)
/** The caret lands a frame after a repaint (focusBlock waits for one): wait for it, briefly. */
const focusIs = (id) => page.waitForFunction((id) => document.activeElement?.closest('[data-block-id]')?.dataset.blockId === id, id, { timeout: 2000 })
  .then(() => true, () => false)
now = await blocksNow()
ok(cols.length === 3 && now.find((b) => b.id === 'e').parent === cols[0].id, 'three columns; the line it was typed on is column one\'s first line')
ok(await focusIs('e'), 'and the caret is in it')
await undo()
ok(!(await typeOf('columns')).length && (await blocksNow()).find((b) => b.id === 'e').parent === undefined, 'ONE ⌘Z takes the whole layout away again')
await page.keyboard.press('Control+Shift+z')
await page.waitForTimeout(60)
await page.locator('.sp-page [data-edit="e"]').click()
await page.keyboard.type('One')
const second = now.find((b) => b.parent === cols[1].id).id
await page.keyboard.press('ArrowRight')
ok(await focusIs(second), '→ at the end of column one goes to the top of column two')
await page.keyboard.type('Two')
await page.keyboard.press('ArrowUp')
ok(await focusIs('e'), '↑ from the top of column two comes back to column one (document order)')
await page.keyboard.press('ArrowDown')
ok(await focusIs(second), '↓ from the bottom of column one goes to column two')
const preKeys = JSON.stringify((await blocksNow()).map((b) => [b.id, b.parent]))
await page.keyboard.press('Tab')
await page.waitForTimeout(100)
await page.keyboard.press('Shift+Tab')
await page.waitForTimeout(60)
ok(JSON.stringify((await blocksNow()).map((b) => [b.id, b.parent])) === preKeys, 'Tab and ⇧⇥ on a column\'s first line leave it exactly where it is')
const status = await page.locator('.sp-status').innerText().catch(() => '')
ok(/stays in it/.test(status), '⇧⇥ says why', status)
// the third column's only line, empty: ⌫ takes the column away
const third = now.find((b) => b.parent === cols[2].id).id
await page.locator(`.sp-page [data-edit="${third}"]`).click()
const preBack = await model()
await page.keyboard.press('Backspace')
await page.waitForTimeout(60)
ok((await typeOf('column')).length === 2 && !(await blocksNow()).some((b) => b.id === third), '⌫ on a column\'s only, empty line takes the column away')
await undo()
ok(await model() === preBack, 'in one undo step')

// Tab on a later line nests it under the line above — and it STAYS in the column
await load([
  { id: 'L', type: 'columns', html: '' },
  { id: 'C1', type: 'column', parent: 'L', html: '' },
  { id: 'x', type: 'p', parent: 'C1', html: 'First line.' },
  { id: 'y', type: 'p', parent: 'C1', html: 'Second line, about to be indented.' },
  { id: 'C2', type: 'column', parent: 'L', html: '' },
  { id: 'w', type: 'p', parent: 'C2', html: 'The other column.' },
  { id: 'z', type: 'p', html: 'Below.' },
])
await page.locator('.sp-page [data-edit="y"]').click()
await page.keyboard.press('Tab')
await page.waitForTimeout(60)
const Y = await rect('y'), C1r = await rect('C1'), Zr = await rect('z')
ok((await blocksNow()).find((b) => b.id === 'y').parent === 'x', 'Tab nests the line under the one above it')
ok(Y && C1r && Y.l >= C1r.l - 1 && Y.r <= C1r.r + 1 && Y.b <= Zr.t, 'measured: the indented line is still drawn INSIDE its column, above what follows the layout', { Y, C1r })

// THE LINE BELOW A LAYOUT. Tab would nest it under the layout — beside the
// columns, in none of them — and ⌫ at its start would merge it up into the
// bottom of the LAST column (or into an empty column's own text). Neither.
const BELOW = [
  { id: 'L', type: 'columns', html: '' },
  { id: 'C1', type: 'column', parent: 'L', html: '' },
  { id: 'x', type: 'p', parent: 'C1', html: 'Left.' },
  { id: 'C2', type: 'column', parent: 'L', html: '' },
  { id: 'w', type: 'p', parent: 'C2', html: 'Right.' },
  { id: 'z', type: 'bullet', html: 'Below the layout.' },
]
await load(BELOW)
const preBelow = await model()
await page.locator('.sp-page [data-edit="z"]').click()
await page.keyboard.press('Tab')
await page.waitForTimeout(100)
ok(await model() === preBelow, 'Tab on the line below a layout leaves it where it is (never a child of the layout)', await blocksNow())
ok(/drag it there/.test(await page.locator('.sp-status').innerText().catch(() => '')), '…and says how a block gets into a column')
const Zb = await rect('z'), Lb = await rect('L')
ok(Zb.t >= Lb.b - 1 && Zb.w > Lb.w - 40, 'measured: it is still full width, below the columns', { Zb, Lb })
await page.keyboard.press('Home')
await page.keyboard.press('Backspace')
await page.waitForTimeout(100)
ok(await model() === preBelow, '⌫ at its start merges nothing into the last column')
ok(await focusIs('w'), '…and the caret steps up to the end of the layout\'s last line')
// an empty last column: the block before the line is the COLUMN itself, and
// a merge wrote the line's words into the column's own text
await load([...BELOW.slice(0, 4), { id: 'z', type: 'p', html: 'Below an empty column.' }, { id: 'zz', type: 'p', html: '' }])
const preEmpty = await model()
await page.locator('.sp-page [data-edit="z"]').click()
await page.keyboard.press('Home')
await page.keyboard.press('Backspace')
await page.waitForTimeout(100)
ok(await model() === preEmpty, '⌫ below an EMPTY last column leaves the words where they are (not in the column\'s own text)', await blocksNow())
// an empty line there simply goes
await page.locator('.sp-page [data-edit="zz"]').click()
await page.keyboard.press('Backspace')
await page.waitForTimeout(100)
now = await blocksNow()
ok(!now.some((b) => b.id === 'zz') && now.length === 5, 'an empty line below a layout is deleted like any empty line', now)
await undo()
ok(await model() === preEmpty, 'in one undo step')

// ---------------------------------------------------------------------------
console.log('\n7. what an OLDER build does with a file that has columns')
// The two types renamed to names no build knows: exactly what a build without
// them sees. (Measured once against the real pre-columns shell as well; see
// docs/DECISIONS.md 2026-12-21.)
const OLD = [
  { id: 'a', type: 'p', html: 'Before the layout.' },
  { id: 'L', type: 'columns-from-the-future', html: '' },
  { id: 'C1', type: 'column-from-the-future', parent: 'L', html: '', weight: 0.6 },
  { id: 'l1', type: 'h3', parent: 'C1', html: 'Left heading' },
  { id: 'l2', type: 'p', parent: 'C1', html: 'Left words.' },
  { id: 'C2', type: 'column-from-the-future', parent: 'L', html: '', weight: 0.4 },
  { id: 'r1', type: 'bullet', parent: 'C2', html: 'Right point' },
  { id: 'z', type: 'p', html: 'After the layout.' },
]
await load(OLD)
const order = await page.evaluate(() => [...document.querySelectorAll('.sp-page [data-block-id]')].map((n) => ({
  id: n.dataset.blockId, top: n.getBoundingClientRect().top, left: n.getBoundingClientRect().left, text: n.textContent.trim(),
  nested: !!n.parentElement.closest('[data-block-id]'),
})))
ok(order.map((o) => o.id).join() === 'a,L,C1,l1,l2,C2,r1,z', 'every block is drawn, in document order', order.map((o) => o.id))
ok(order.every((o) => !o.nested), 'all of them at the top level — an unknown type opens no container, so its children fall out to the page')
ok(order.every((o, i) => i === 0 || o.top > order[i - 1].top), 'measured: one after another down the page — column one\'s blocks, then column two\'s')
ok(['Left heading', 'Left words.', 'Right point'].every((t) => order.some((o) => o.text === t)), 'every word readable')
const html = await page.evaluate(() => window.bento.serialize())
const m = html.match(/<script[^>]*id="bento-doc"[^>]*>([\s\S]*?)<\/script>/)
const saved = m ? JSON.parse(m[1]).pages[0].blocks : []
ok(JSON.stringify(saved) === JSON.stringify(OLD), 'and the file it saves holds exactly what it opened: types, parents, weights', saved)

ok(!errors.length, 'no page errors', errors)
await browser.close()
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
