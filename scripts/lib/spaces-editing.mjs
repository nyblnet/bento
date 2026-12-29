// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The harness the spaces editing rigs share:
//   scripts/test-spaces-editing-browser.mjs  (typing, markdown, ⏎/⌫, /, [[, marks, reading view)
//   scripts/test-spaces-views-browser.mjs    (⌘K, ⌘F, drag-reorder, the page tree, board, tables)
//
// One headless Chromium on the BUILT single file, one fixture space loaded
// through bento.loadDoc, and a handful of helpers whose rule is that every wait
// is for a STATE (a model value, a DOM node) and never for a length of time.
//
// Input is TRUSTED: page.keyboard and page.mouse. The modifier is
// `ControlOrMeta`, which is ⌘ on a Mac and Ctrl elsewhere — the same split the
// editor makes (editor.ts CTRL, from navigator.platform), so the rig means the
// same keystroke on the release Mac and on the Linux runner.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

export const SHELL = new URL('../../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url).href
export const MOD = 'ControlOrMeta'

let checks = 0
let failures = 0
export function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
// A step that throws (an element that never appeared, a click with nothing to
// click) is a failed row, not a stack trace that reads like a broken harness.
process.on('uncaughtException', (e) => {
  console.log(`  FAIL  the rig stopped: ${String(e?.message ?? e).split('\n')[0]}`)
  console.log(`\n${checks - failures}/${checks} checks passed before it stopped`)
  process.exit(1)
})

export function done(what) {
  console.log(`\nspaces ${what}: ${checks - failures}/${checks} checks passed`)
  if (failures) process.exit(1)
}

/**
 * The fixture. Small on purpose: a link target with a distinctive word in it,
 * a board and a table view over four issues, and pages the tree rows can be
 * dragged between. Each scenario makes its own page beside these.
 */
export const FIXTURE = {
  format: 'bento/spaces', version: 1, title: 'Editing rig', home: 'p-home',
  pages: [
    { id: 'p-home', title: 'Rig home', blocks: [{ id: 'h1', type: 'p', html: 'The rig starts here.' }] },
    { id: 'p-zebra', title: 'Zebra crossing notes', blocks: [
      { id: 'z0', type: 'p', html: 'Stripes and pedestrians.' },
      ...Array.from({ length: 30 }, (_, i) => ({ id: `zf${i}`, type: 'p', html: `Filler line ${i + 1} so the hit below is off the first screen.` })),
      { id: 'z1', type: 'p', html: 'The word quagga lives only here.' },
    ] },
    { id: 'p-board', title: 'Board', blocks: [{ id: 'vb', type: 'view', layout: 'board', groupBy: 'status', html: 'Issues' }] },
    ...[['i1', 'First issue', 'todo'], ['i2', 'Second issue', 'todo'], ['i3', 'Third issue', 'doing'], ['i4', 'Fourth issue', 'done']]
      .map(([id, title, status]) => ({
        id, title, parent: 'p-board',
        blocks: [{ id: `${id}s`, type: 'prop', key: 'status', value: status, html: `Status: ${status}` }],
      })),
    { id: 'p-table', title: 'Table view', blocks: [{ id: 'vt', type: 'view', layout: 'table', groupBy: 'status', html: 'Issues' }] },
    // a merged document's leftover: `parent` names a block that sits LATER,
    // so the renderer (model.ts effectiveParents) draws the item top-level
    { id: 'p-stale', title: 'Stale parent', blocks: [
      { id: 'st0', type: 'bullet', html: 'first' },
      { id: 'st1', type: 'bullet', html: '', parent: 'st2' },
      { id: 'st2', type: 'bullet', html: 'later' },
    ] },
    { id: 'p-tree-a', title: 'Tree Alpha', blocks: [{ id: 'ta', type: 'p', html: 'a' }] },
    { id: 'p-tree-b', title: 'Tree Bravo', blocks: [{ id: 'tb', type: 'p', html: 'b' }] },
  ],
}

// Page-side helpers, installed before the app boots. They read the LIVE model
// through window.bento, so a callback handed to `until` can say what it waits
// for in the model's own terms.
function pageHelpers() {
  const all = () => window.bento.doc.pages.flatMap((pg) => pg.blocks)
  window.blockOf = (id) => all().find((b) => b.id === id)
  window.htmlOf = (id) => window.blockOf(id)?.html ?? ''
  window.typeOf = (id) => window.blockOf(id)?.type
  window.blocksOn = (pg) => window.bento.getPage(pg)?.blocks ?? []
  window.caretBlock = () => document.activeElement?.closest('[data-edit]')?.getAttribute('data-edit') ?? null
}

export async function boot({ viewport = { width: 1280, height: 900 }, colorScheme = 'light' } = {}) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
  const ctx = await browser.newContext({ viewport, colorScheme, deviceScaleFactor: 1 })
  // the shell's own launch check would ask bento.page for a manifest
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.addInitScript(pageHelpers)
  const p = await ctx.newPage()
  // A failing row should say so in a moment, not after Playwright's 30 s.
  p.setDefaultTimeout(2000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  // Booting is not a row: a 1 MB shell on a busy machine is given its time.
  await p.goto(SHELL, { timeout: 30000 })
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-mark'), null, { timeout: 30000 })
  const loaded = await p.evaluate((doc) => window.bento.loadDoc(JSON.stringify(doc)), FIXTURE)
  if (!loaded) throw new Error('the fixture did not load through bento.loadDoc')
  await p.waitForFunction(() => !!document.querySelector('[data-page-title="p-home"]'), null, { timeout: 10000 })

  /** Run `fn(arg)` in the page and return its result. */
  const model = (fn, arg) => p.evaluate(fn, arg)

  /** Wait until `fn(arg)` is truthy in the page. True if it became so, false on timeout. */
  // A second, not more: everything these rigs wait for follows a keystroke
  // within a frame or two. Measured with eight rigs running side by side, the
  // longest successful wait was 105 ms. A red row should cost little, because
  // the check runs this rig on the BASE too, where a dozen rows are red at once
  // and the whole run must still finish inside its time limit.
  const until = async (fn, arg, timeout = 1000) => {
    try { await p.waitForFunction(fn, arg, { timeout, polling: 'raf' }); return true } catch { return false }
  }

  const htmlOf = (id) => p.evaluate((x) => window.htmlOf(x), id)
  const types = (ids) => p.evaluate((xs) => xs.map((x) => window.typeOf(x)), ids)

  /** Open a page from the sidebar, the way a person does, and wait for it. */
  const open = async (pageId) => {
    await p.locator(`.sp-tree a.sp-treelink[href="#p/${pageId}"]`).click()
    await p.waitForFunction((pg) => !!document.querySelector(`[data-page-title="${pg}"]`), pageId)
  }

  let n = 0
  /**
   * A new page holding exactly `blocks`, open in the editor. Blocks may carry a
   * temporary `id` and refer to it as `parent`; the returned ids are the minted
   * ones, in the same order.
   */
  const fresh = async (title, blocks) => {
    const made = await p.evaluate(([title, blocks]) => {
      const id = window.bento.newPage(title)
      const blank = window.bento.getPage(id).blocks.map((b) => b.id)
      const ids = window.bento.insertBlocks(id, null, blocks)
      if (!ids) return null
      window.bento.removeBlocks(blank)
      return { pageId: id, ids }
    }, [`${title} ${++n}`, blocks])
    if (!made) throw new Error(`could not make the page "${title}"`)
    await open(made.pageId)
    await p.waitForFunction((xs) => xs.every((x) => document.querySelector(`[data-block-id="${x}"]`)), made.ids)
    return made
  }

  /**
   * Click at the END of a block's text, so the caret lands after its last
   * character. Measured from the rendered text, not assumed.
   */
  const focusEnd = async (id) => {
    const at = await p.evaluate((x) => {
      const host = document.querySelector(`[data-edit="${x}"]`)
      if (!host) return null
      host.scrollIntoView({ block: 'center' })
      const r = document.createRange()
      r.selectNodeContents(host)
      const rects = [...r.getClientRects()].filter((b) => b.width > 0)
      const last = rects[rects.length - 1]
      const box = host.getBoundingClientRect()
      return last
        ? { x: Math.min(last.right + 2, box.right - 1), y: last.top + last.height / 2 }
        : { x: box.left + 4, y: box.top + box.height / 2 }
    }, id)
    if (!at) throw new Error(`no editable host for block ${id}`)
    await p.mouse.click(at.x, at.y)
    await p.waitForFunction((x) => window.caretBlock() === x, id)
  }

  /** The centre of an element, in viewport coordinates. */
  const centre = async (selector) => {
    const b = await p.locator(selector).first().boundingBox()
    if (!b) throw new Error(`${selector} is not on screen`)
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }

  /**
   * An HTML5 drag with the real mouse: press on `from`, travel to `to` in
   * steps (Chromium starts a native drag only after the pointer has moved), and
   * release. Playwright turns trusted mouse moves into the dragstart/dragover/
   * drop sequence the editor listens for.
   */
  const drag = async (from, to) => {
    await p.mouse.move(from.x, from.y)
    await p.mouse.down()
    await p.mouse.move(from.x + 4, from.y + 4, { steps: 2 })
    await p.mouse.move(to.x, to.y, { steps: 8 })
    await p.mouse.up()
  }

  return { browser, ctx, p, errors, model, until, htmlOf, types, open, fresh, focusEnd, centre, drag, MOD }
}
