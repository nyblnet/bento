// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Block selection and the keyboard block operations, on the BUILT shell in
// Chromium, with Playwright's TRUSTED keyboard and mouse (spaces/src/blocksel.ts).
//
//   npm run build:single --prefix spaces
//   PLAYWRIGHT_MODULE=…/playwright/index.mjs node scripts/test-spaces-blocksel-browser.mjs
//
// WHAT IS MEASURED, AND HOW. A selection is asserted from what the page DRAWS
// (`.sp-bsel` nodes with aria-selected, the live region's words) and from the
// model (`bento.doc`), never from a class this rig wrote itself. The marquee is
// driven with real mouse moves from the margin and checked against
// getBoundingClientRect of the blocks it crossed. "One undo" is asserted the
// only way that means anything: after the gesture, ONE ⌘Z puts the page's
// blocks back exactly — a gesture split over two commits leaves the first half
// standing and fails the comparison.
//
// Never skips: no Chromium is a failure, not a pass.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const shell = new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url)
if (!existsSync(shell)) {
  console.error('spaces/dist-single/Bento_Spaces.bento.html is missing — run `npm run build:single --prefix spaces` first')
  process.exit(1)
}

// Scrollbars SHOWN, as on Windows and Linux: headless hides them by default,
// and a press on the page's own scrollbar is one of the things measured below.
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] })
let failed = 0
const check = async (name, fn) => {
  try { await fn(); console.log(`  ok  ${name}`) } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message.split('\n').join('\n       ')}`) }
}

// The page every case starts from. A nested list (c1 under c) proves children
// travel with their parent; the todo and the paragraphs give turn-into and the
// copy output something to say.
const BLOCKS = [
  { id: 'a', type: 'h1', html: 'Title' },
  { id: 'b', type: 'p', html: 'Alpha <b>bold</b>' },
  { id: 'c', type: 'bullet', html: 'One' },
  { id: 'c1', type: 'bullet', html: 'One point one', parent: 'c' },
  { id: 'd', type: 'bullet', html: 'Two' },
  { id: 'e', type: 'p', html: 'Beta' },
  { id: 'f', type: 'todo', html: 'Task', done: false },
  { id: 'g', type: 'p', html: 'Gamma' },
]

const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 })
await context.route(/^https?:/, (route) => route.abort())
await context.grantPermissions(['clipboard-read', 'clipboard-write'])
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('dialog', (d) => d.accept())
await page.goto(shell.href)
await page.waitForFunction(() => window.bento?.doc)
const MOD = await page.evaluate(() => (/mac/i.test(navigator.platform) ? 'Meta' : 'Control'))

async function reset() {
  await page.keyboard.press('Escape').catch(() => {})
  await page.evaluate((blocks) => {
    const doc = JSON.parse(JSON.stringify(window.bento.doc))
    const p = { id: 'p-test', title: 'Selection', blocks }
    doc.pages = [p]
    doc.home = 'p-test'
    if (!window.bento.loadDoc(JSON.stringify(doc))) throw new Error('loadDoc refused the test page')
  }, BLOCKS)
  await page.waitForSelector('[data-edit="g"]')
  await page.evaluate(() => document.activeElement?.blur?.())
}
const blocks = () => page.evaluate(() => window.bento.doc.pages.find((p) => p.id === 'p-test').blocks.map((b) => ({ id: b.id, type: b.type, parent: b.parent })))
const order = async () => (await blocks()).map((b) => b.id).join(' ')
const selected = () => page.evaluate(() => [...document.querySelectorAll('.sp-main .sp-bsel')].map((n) => n.dataset.blockId))
const live = () => page.evaluate(() => document.querySelector('.sp-bsel-sink')?.textContent ?? '')
/** Click into a block's text, at its end. */
async function caretIn(id) {
  const host = page.locator(`[data-edit="${id}"]`)
  const box = await host.boundingBox()
  await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2)
  await page.keyboard.press('End')
}
/** One ⌘Z restores the blocks exactly as they were before the gesture. */
async function oneUndo(before, what) {
  await page.keyboard.press(`${MOD}+z`)
  assert.deepEqual(await blocks(), before, `${what}: one ⌘Z must restore the page exactly`)
}

console.log('spaces block selection (Chromium, trusted input)')

await check('Esc selects the caret\'s block, drawn as a selection; Esc again lets go', async () => {
  await reset()
  await caretIn('b')
  await page.keyboard.press('Escape')
  assert.deepEqual(await selected(), ['b'])
  assert.equal(await page.getAttribute('[data-block-id="b"]', 'aria-selected'), 'true')
  assert.equal(await live(), '1 block selected')
  // not the caret any more: the keyboard is on the selection
  assert.equal(await page.evaluate(() => document.activeElement?.closest?.('[data-edit]') ?? null), null)
  // the highlight is a real painted box over the block, not a class nobody draws
  const paint = await page.evaluate(() => {
    const n = document.querySelector('[data-block-id="b"]')
    const st = getComputedStyle(n, '::before')
    return { content: st.content, bg: st.backgroundColor, w: n.getBoundingClientRect().width }
  })
  assert.notEqual(paint.content, 'none', 'the selection overlay is generated')
  assert.ok(!/rgba\(0, 0, 0, 0\)|transparent/.test(paint.bg), `the overlay is tinted (got ${paint.bg})`)
  await page.keyboard.press('Escape')
  assert.deepEqual(await selected(), [])
  assert.equal(await live(), '')
})

await check('↑ ↓ step one block; Shift+↑ ↓ extend from the anchor', async () => {
  await reset()
  await caretIn('b')
  await page.keyboard.press('Escape')
  await page.keyboard.press('ArrowDown')
  assert.deepEqual(await selected(), ['c'])
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  // c, c1, d, e in the range; c1 is inside c, so the roots drawn are c d e
  assert.deepEqual(await selected(), ['c', 'd', 'e'])
  assert.equal(await live(), '3 blocks selected')
  await page.keyboard.press('Shift+ArrowUp')
  assert.deepEqual(await selected(), ['c', 'd'])
  await page.keyboard.press('ArrowUp')
  assert.deepEqual(await selected(), ['b'], 'plain ↑ collapses to the block above the selection')
})

await check('shift-click extends from the caret\'s block; a click into text lets go', async () => {
  await reset()
  await caretIn('b')
  const e = await page.locator('[data-edit="e"]').boundingBox()
  // page.mouse takes no modifiers: hold the real key, as a hand does
  await page.keyboard.down('Shift')
  await page.mouse.click(e.x + 4, e.y + e.height / 2)
  await page.keyboard.up('Shift')
  assert.deepEqual(await selected(), ['b', 'c', 'd', 'e'])
  const g = await page.locator('[data-edit="g"]').boundingBox()
  await page.mouse.click(g.x + 4, g.y + g.height / 2)
  assert.deepEqual(await selected(), [])
  assert.equal(await page.evaluate(() => document.activeElement?.closest?.('[data-edit]')?.dataset.edit), 'g', 'the click put the caret in Gamma')
})

await check('a press outside the page lets go, so a later ⌫ deletes nothing', async () => {
  await reset()
  await caretIn('b')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+ArrowDown')
  assert.deepEqual(await selected(), ['b', 'c'])
  const head = await page.locator('.sp-side-title').boundingBox()
  await page.mouse.click(head.x + 2, head.y + head.height / 2)
  assert.deepEqual(await selected(), [])
  await page.keyboard.press('Backspace')
  assert.equal(await order(), 'a b c c1 d e f g')
})

await check('a drag from the margin draws a marquee and selects the blocks it crosses', async () => {
  await reset()
  const rect = (id) => page.evaluate((id) => {
    const r = document.querySelector(`[data-block-id="${id}"]`).getBoundingClientRect()
    return { left: r.left, top: r.top, bottom: r.bottom, right: r.right }
  }, id)
  const b = await rect('b'), d = await rect('d')
  const x = b.left - 90 // the page's margin, left of the gutter
  const hit = await page.evaluate(([x, y]) => {
    const n = document.elementFromPoint(x, y)
    return n?.className ?? String(n)
  }, [x, b.top + 4])
  assert.ok(/sp-page|sp-main/.test(hit), `the press lands in the margin (got ${hit})`)
  await page.mouse.move(x, b.top + 4)
  await page.mouse.down()
  await page.mouse.move(x + 200, (b.top + d.bottom) / 2, { steps: 6 })
  await page.mouse.move(b.left + 40, d.top + 4, { steps: 6 })
  const band = await page.evaluate(() => {
    const m = document.querySelector('.sp-marquee')
    return m ? m.getBoundingClientRect().toJSON() : null
  })
  assert.ok(band && band.height > 20 && band.width > 20, 'a marquee is drawn while dragging')
  await page.mouse.up()
  assert.equal(await page.locator('.sp-marquee').count(), 0, 'the marquee goes on release')
  // every block whose own line the band crossed, and no other
  const sel = await selected()
  assert.deepEqual(sel, ['b', 'c', 'd'])
  for (const id of sel) {
    const r = await rect(id)
    assert.ok(r.bottom > band.top && r.top < band.bottom, `${id} is inside the band's rows`)
  }
  const g = await rect('g')
  assert.ok(g.top > band.bottom, 'Gamma, below the band, is not selected')
  // and a plain click in the margin lets go
  await page.mouse.click(x, g.bottom + 40)
  assert.deepEqual(await selected(), [])
})

await check('a press on the page\'s scrollbar is not a margin: the caret stays, nothing is selected', async () => {
  await reset()
  // a page long enough to scroll, so the scrollbar is there to be pressed
  await page.evaluate(() => {
    const doc = JSON.parse(JSON.stringify(window.bento.doc))
    doc.pages[0].blocks = Array.from({ length: 60 }, (_, i) => ({ id: `L${i}`, type: 'p', html: `Line ${i}` }))
    window.bento.loadDoc(JSON.stringify(doc))
  })
  await page.waitForSelector('[data-edit="L59"]')
  await caretIn('L2')
  const bar = await page.evaluate(() => {
    const m = document.querySelector('.sp-main')
    const r = m.getBoundingClientRect()
    return { x: r.left + m.clientLeft + m.clientWidth, w: m.offsetWidth - m.clientWidth - m.clientLeft, top: r.top }
  })
  assert.ok(bar.w > 4, `the page has a scrollbar that takes room (${bar.w}px)`)
  await page.mouse.click(bar.x + bar.w / 2, bar.top + 200)
  assert.equal(await page.evaluate(() => document.activeElement?.closest?.('[data-edit]')?.dataset.edit), 'L2', 'the caret is still in its block')
  assert.deepEqual(await selected(), [])
})

await check('a marquee held at the bottom edge keeps scrolling and selecting, drawn inside the page', async () => {
  await reset()
  await page.evaluate(() => {
    const doc = JSON.parse(JSON.stringify(window.bento.doc))
    doc.pages[0].blocks = Array.from({ length: 60 }, (_, i) => ({ id: `L${i}`, type: 'p', html: `Line ${i}` }))
    window.bento.loadDoc(JSON.stringify(doc))
  })
  await page.waitForSelector('[data-edit="L59"]')
  await page.evaluate(() => { document.querySelector('.sp-main').scrollTop = 0 })
  const main = await page.evaluate(() => document.querySelector('.sp-main').getBoundingClientRect().toJSON())
  const l1 = await page.evaluate(() => document.querySelector('[data-block-id="L1"]').getBoundingClientRect().toJSON())
  const x = l1.left - 90
  await page.mouse.move(x, l1.top + 4)
  await page.mouse.down()
  await page.mouse.move(x + 150, main.bottom - 6, { steps: 4 })
  const first = (await selected()).length
  const top0 = await page.evaluate(() => document.querySelector('.sp-main').scrollTop)
  // the mouse does not move again: the page has to scroll by itself
  await page.waitForFunction((t) => document.querySelector('.sp-main').scrollTop > t + 150, top0, { timeout: 3000 })
  const later = (await selected()).length
  assert.ok(later > first, `more blocks are selected as the page scrolls (${first} → ${later})`)
  const band = await page.evaluate(() => document.querySelector('.sp-marquee').getBoundingClientRect().toJSON())
  assert.ok(band.top >= main.top - 0.5, `the band is cut at the page's top edge, not laid over the top bar (${band.top} vs ${main.top})`)
  // a move with no button held (the release happened outside the window)
  // ends the drag: the band goes, the selection stays
  await page.evaluate(([x, y]) => window.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, buttons: 0, bubbles: true })), [x + 100, main.top + 100])
  assert.equal(await page.locator('.sp-marquee').count(), 0, 'a buttonless move ends the marquee')
  const kept = (await selected()).length
  await page.mouse.up()
  await page.mouse.move(x + 120, main.top + 300, { steps: 3 })
  assert.equal((await selected()).length, kept, 'and moving afterwards selects nothing new')
})

await check('⌘/ on a selection of one opens that block\'s own menu', async () => {
  await reset()
  await caretIn('e')
  await page.keyboard.press('Escape')
  assert.deepEqual(await selected(), ['e'], 'a block selection, not a caret')
  await page.keyboard.press(`${MOD}+/`)
  const menu = page.locator('[role="menu"]:visible').last()
  await menu.waitFor({ timeout: 2000 })
  const text = await menu.textContent()
  assert.match(text, /Move up/)
  assert.doesNotMatch(text, /blocks selected/, 'one block: its own menu, not the group one')
  await page.keyboard.press('Escape')
})

await check('⌘A selects the block\'s text, a second ⌘A every block', async () => {
  await reset()
  await caretIn('e')
  await page.keyboard.press(`${MOD}+a`)
  assert.deepEqual(await selected(), [], 'the first ⌘A is the text')
  assert.equal(await page.evaluate(() => getSelection().toString()), 'Beta')
  await page.keyboard.press(`${MOD}+a`)
  assert.deepEqual(await selected(), ['a', 'b', 'c', 'd', 'e', 'f', 'g'])
})

await check('Enter puts the caret back into the first selected block', async () => {
  await reset()
  await caretIn('d')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Enter')
  assert.deepEqual(await selected(), [])
  assert.equal(await page.evaluate(() => document.activeElement?.closest?.('[data-edit]')?.dataset.edit), 'd')
  await page.keyboard.type('!')
  assert.match(await page.evaluate(() => document.querySelector('[data-edit="d"]').textContent), /Two!$/)
})

await check('⌫ deletes the selection with its children, in one undo', async () => {
  await reset()
  const before = await blocks()
  await caretIn('c')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowDown') // c, c1, d
  await page.keyboard.press('Backspace')
  assert.equal(await order(), 'a b e f g')
  await oneUndo(before, 'delete')
})

await check('⌘D duplicates the selection after itself, with fresh ids, in one undo', async () => {
  await reset()
  const before = await blocks()
  await caretIn('c')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowDown') // c (+c1), d
  await page.keyboard.press(`${MOD}+d`)
  const after = await blocks()
  assert.equal(after.length, before.length + 3)
  const ids = after.map((b) => b.id)
  assert.equal(new Set(ids).size, ids.length, 'every id is unique')
  // a b c c1 d [c' c1' d'] e f g — the copy of c1 nests under the copy of c
  const [c2, c12, d2] = after.slice(5, 8)
  assert.deepEqual([c2.type, c12.type, d2.type], ['bullet', 'bullet', 'bullet'])
  assert.equal(c12.parent, c2.id)
  assert.deepEqual(await selected(), [c2.id, d2.id], 'the copies are the new selection')
  await oneUndo(before, 'duplicate')
})

await check('⌘⇧↑ ↓ move the selection past a sibling, children along, one undo each', async () => {
  await reset()
  const before = await blocks()
  await caretIn('c')
  await page.keyboard.press('Escape')
  await page.keyboard.press(`${MOD}+Shift+ArrowDown`)
  assert.equal(await order(), 'a b d c c1 e f g')
  assert.deepEqual(await selected(), ['c'], 'the selection moves with the block')
  const y = await page.evaluate(() => document.querySelector('[data-block-id="c"]').getBoundingClientRect().top)
  const yd = await page.evaluate(() => document.querySelector('[data-block-id="d"]').getBoundingClientRect().top)
  assert.ok(y > yd, 'and it is drawn below Two now')
  await oneUndo(before, 'move down')
  await caretIn('e')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+ArrowDown') // e f
  await page.keyboard.press(`${MOD}+Shift+ArrowUp`)
  assert.equal(await order(), 'a b c c1 e f d g')
  await oneUndo(before, 'move up')
})

await check('Tab / Shift+Tab nest and un-nest the selection, one undo each', async () => {
  await reset()
  const before = await blocks()
  await caretIn('e')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+ArrowDown') // e f
  await page.keyboard.press('Tab')
  const nested = await blocks()
  // both go under Two, the block above the first
  assert.equal(nested.find((b) => b.id === 'e').parent, 'd')
  assert.equal(nested.find((b) => b.id === 'f').parent, 'd')
  assert.deepEqual(await selected(), ['e', 'f'])
  await oneUndo(before, 'indent')
  // un-nest c1 (the selection is c1 alone)
  await caretIn('c1')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+Tab')
  assert.equal((await blocks()).find((b) => b.id === 'c1').parent, undefined)
  await oneUndo(before, 'outdent')
  // refused, visibly: the first block has nothing above it
  await caretIn('a')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Tab')
  assert.deepEqual(await blocks(), before, 'a refused Tab changes nothing')
  assert.match(await page.evaluate(() => document.querySelector('.sp-status')?.textContent ?? ''), /nests under the one above/)
})

await check('⌘⌥digit turns every selected text block into the type, one undo', async () => {
  await reset()
  const before = await blocks()
  await caretIn('e')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowDown') // e f g
  await page.keyboard.press(`${MOD}+Alt+Digit2`)
  const types = (await blocks()).filter((b) => 'efg'.includes(b.id)).map((b) => b.type)
  assert.deepEqual(types, ['h2', 'h2', 'h2'])
  assert.equal(await page.locator('h2[data-block-id="e"], [data-block-id="e"].sp-b-h2').count(), 1, 'drawn as a heading')
  assert.deepEqual(await selected(), ['e', 'f', 'g'])
  await oneUndo(before, 'turn into')
  await caretIn('e')
  await page.keyboard.press('Escape')
  await page.keyboard.press(`${MOD}+Alt+Digit5`)
  assert.equal((await blocks()).find((b) => b.id === 'e').type, 'bullet')
})

await check('the grip menu of a selected block acts on the whole selection', async () => {
  await reset()
  await caretIn('e')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+ArrowDown') // e f
  const node = await page.locator('[data-block-id="f"]').boundingBox()
  await page.mouse.move(node.x + 20, node.y + node.height / 2)
  const grip = page.locator('[data-block-id="f"] > .sp-gutter > .sp-ghost[draggable]')
  await grip.click()
  const menu = page.locator('.bkm-menu:visible, [role="menu"]:visible').last()
  await menu.waitFor()
  assert.match(await menu.textContent(), /2 blocks selected/)
  await menu.getByRole('button', { name: 'Quote' }).click()
  const types = (await blocks()).filter((b) => 'ef'.includes(b.id)).map((b) => b.type)
  assert.deepEqual(types, ['quote', 'quote'])
})

await check('⌘C copies the selection as Markdown and safe html; ⌘X also removes it', async () => {
  await reset()
  const before = await blocks()
  await caretIn('b')
  await page.keyboard.press('Escape')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowDown') // b c c1 d e
  await page.keyboard.press(`${MOD}+c`)
  const clip = await page.evaluate(async () => {
    const items = await navigator.clipboard.read()
    const out = {}
    for (const it of items) for (const t of it.types) out[t] = await (await it.getType(t)).text()
    return out
  })
  // the exporter's own form (about.ts blocksToMd), blank line between blocks
  assert.equal(clip['text/plain'], 'Alpha **bold**\n\n- One\n\n  - One point one\n\n- Two\n\nBeta\n')
  assert.match(clip['text/html'], /<p>Alpha <(b|strong)>bold<\/(b|strong)><\/p><ul><li>One<ul><li>One point one<\/li><\/ul><\/li><li>Two<\/li><\/ul><p>Beta<\/p>/)
  assert.deepEqual(await blocks(), before, 'copy changes nothing')
  await page.keyboard.press(`${MOD}+x`)
  assert.equal(await order(), 'a f g')
  await oneUndo(before, 'cut')
})

await check('the caret\'s own block: ⌘⇧↓ moves it and keeps the caret, ⌘D duplicates, ⌘⌥1 turns it', async () => {
  await reset()
  const before = await blocks()
  const host = await page.locator('[data-edit="b"]').boundingBox()
  await page.mouse.click(host.x + 2, host.y + host.height / 2)
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight') // after "Al"
  await page.keyboard.press(`${MOD}+Shift+ArrowDown`)
  assert.equal(await order(), 'a c c1 b d e f g')
  await page.keyboard.type('X')
  assert.match(await page.evaluate(() => document.querySelector('[data-edit="b"]').textContent), /^AlXpha/, 'the caret came along, where it was')
  await page.keyboard.press(`${MOD}+z`) // the typing run
  await page.keyboard.press(`${MOD}+z`) // the move
  assert.deepEqual(await blocks(), before)
  await caretIn('g')
  await page.keyboard.press(`${MOD}+d`)
  const dup = await blocks()
  assert.equal(dup.length, before.length + 1)
  assert.equal(dup[dup.length - 1].type, 'p')
  await page.keyboard.press(`${MOD}+z`)
  await caretIn('g')
  await page.keyboard.press(`${MOD}+Alt+Digit1`)
  assert.equal((await blocks()).find((b) => b.id === 'g').type, 'h1')
  assert.equal(await page.evaluate(() => document.activeElement?.closest?.('[data-edit]')?.dataset.edit), 'g', 'the caret stays in the block')
})

await check('the reading view has no block selection', async () => {
  await reset()
  await caretIn('b')
  await page.keyboard.press('Escape')
  assert.deepEqual(await selected(), ['b'])
  await page.locator('.sp-readtoggle').click()
  assert.deepEqual(await selected(), [], 'entering the reading view lets go')
  await page.keyboard.press(`${MOD}+a`)
  await page.keyboard.press('Backspace')
  assert.equal(await order(), 'a b c c1 d e f g', 'nothing is deleted while reading')
  await page.locator('.sp-readtoggle').click()
})

await check('a selected block deleted under the selection leaves the rest selected, and nothing throws', async () => {
  // (1) through another writer's commit — the agent verbs, which repaint
  await reset()
  await caretIn('d')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+ArrowDown') // d e
  await page.evaluate(() => window.bento.removeBlocks(['d']))
  assert.deepEqual(await selected(), ['e'], 'the gone block leaves the selection')
  assert.equal(await live(), '1 block selected')
  await page.keyboard.press(`${MOD}+Shift+ArrowDown`)
  assert.equal(await order(), 'a b c c1 f e g')
  // (2) the way a REMOTE apply lands: written straight into the document, no
  // commit and no repaint yet (sync/session.ts) — the next gesture must act on
  // what is still there and never on the id that is not
  await reset()
  await caretIn('d')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+ArrowDown') // d e
  await page.evaluate(() => {
    const p = window.bento.doc.pages.find((x) => x.id === 'p-test')
    p.blocks = p.blocks.filter((b) => b.id !== 'd')
  })
  await page.keyboard.press(`${MOD}+d`)
  const after = await blocks()
  assert.equal(after.length, 8, 'only Beta was duplicated')
  assert.equal(after.filter((b) => b.type === 'p' && b.id !== 'b' && b.id !== 'g').length, 2)
  await page.keyboard.press('Backspace')
  assert.deepEqual(errors, [], 'no page errors')
})

await check('the block options menu and the help sheet name the shortcuts', async () => {
  await reset()
  await caretIn('b')
  await page.keyboard.press(`${MOD}+/`)
  const menu = page.locator('[role="menu"]:visible').last()
  await menu.waitFor()
  const text = await menu.textContent()
  assert.match(text, /⇧⌘↑/)
  assert.match(text, /⌘D/)
  await page.keyboard.press('Escape')
  await page.evaluate(() => document.activeElement?.blur?.())
  await page.keyboard.press('?')
  const sheet = page.locator('.sp-keys')
  await sheet.waitFor()
  const help = await sheet.textContent()
  assert.match(help, /Select the block — Esc again lets go/)
  assert.match(help, /⌥⌘0–⌥⌘8/)
  await page.keyboard.press('Escape')
})

assert.deepEqual(errors, [], 'no runtime errors')
await browser.close()
if (failed) { console.log(`\n${failed} failed`); process.exit(1) }
console.log('\nspaces block selection: every case passed')
