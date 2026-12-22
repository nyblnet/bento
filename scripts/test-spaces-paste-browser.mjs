// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Structured paste in and copy out, in Chromium, against the real parser and
// the BUILT single-file shell.
//
//   PLAYWRIGHT_MODULE=…/playwright/index.mjs node scripts/test-spaces-paste-browser.mjs
//
// Two halves.
//
// THE HTML CORPUS runs spaces/src/paste.ts (bundled here with spaces' own
// esbuild) on a blank page, because what Google Docs, Word, GitHub and Notion
// put on a clipboard is only meaningful to the parser a browser has — node has
// none. Each dialect's real shape is pinned (the Docs `<b>` that means NOT
// bold, Word's list paragraphs with literal bullets, Docs' sibling sub-lists
// and ARIA checklists, GitHub's task inputs and language classes), and the
// hostile markup: script, style, iframe, object, svg, handlers, `javascript:`
// and `data:text/html` hrefs, nested tables, ten thousand nested lists and a
// fifty-thousand-paragraph paste inside a time budget.
//
// THE SHELL half drives the packaged editor with real ClipboardEvents carrying
// a DataTransfer, and with trusted keys (⌘V, ⌘X, ⌘Z) through the browser's
// own clipboard: a multi-block paste lands at the caret as ONE undo step; a
// hostile paste runs nothing and writes no handler, no script and no
// `javascript:` into the document; a web address over selected words links
// them; a single line of plain text still goes through the typing run; the
// block menu's Copy puts Markdown, html and the bento flavour on the clipboard
// and a SECOND space pastes it back losslessly (a callout's icon and a
// toggle's state, which Markdown cannot carry); a selection across blocks
// cuts as one commit.
//
// Never skips: without Chrome this fails.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const shell = join(root, 'spaces/dist-single/Bento_Spaces.bento.html')
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const esbuild = await import(pathToFileURL(join(root, 'spaces/node_modules/esbuild/lib/main.js')).href)

// SOFT checks, one row each, so a run on a build without the feature lists
// every row it fails rather than stopping at the first
let checks = 0
let failed = 0
const row = (good, msg, detail = '') => {
  checks++
  if (good) console.log(`  ok    ${msg}`)
  else { failed++; console.log(`  FAIL  ${msg}${detail ? `\n        ${detail}` : ''}`) }
}
const ok = (cond, msg) => row(!!cond, msg)
const eq = (a, b, msg) => {
  let same = true
  try { assert.deepEqual(a, b) } catch { same = false }
  row(same, msg, same ? '' : `got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`)
}
/** A section that cannot go on (a control missing, a timeout) is one FAIL row. */
const section = async (name, fn) => {
  console.log(`\n${name}`)
  try { await fn() } catch (e) { row(false, `${name}: ${String(e?.message ?? e).split('\n')[0]}`) }
}


const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  // ======================================================================
  // 1. the built shell (first: on a build without the feature its rows go red)
  // ======================================================================
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const requests = []
  await context.route(/^https?:/, (route) => { requests.push(route.request().url()); return route.abort() })
  const errors = []
  const open = async () => {
    const page = await context.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('dialog', (d) => d.dismiss())
    // a missing control fails its section in seconds, not after the default 30 s
    page.setDefaultTimeout(5000)
    await page.goto(pathToFileURL(shell).href)
    await page.waitForFunction(() => window.bento?.doc)
    return page
  }
  const seed = (page, blocks) => page.evaluate((bl) => {
    const d = JSON.parse(JSON.stringify(window.bento.doc))
    d.pages = [{ id: 'pg1', title: 'Paste test', blocks: bl }]
    d.home = 'pg1'
    window.bento.loadDoc(JSON.stringify(d))
  }, blocks)
  const blocksOf = (page) => page.evaluate(() => window.bento.doc.pages.find((p) => p.id === 'pg1').blocks.map((b) => {
    const o = { ...b }
    if (b.parent) o.parent = window.bento.doc.pages.find((p) => p.id === 'pg1').blocks.findIndex((x) => x.id === b.parent)
    delete o.id
    return o
  }))
  const rawBlocks = (page) => page.evaluate(() => JSON.stringify(window.bento.doc.pages.find((p) => p.id === 'pg1').blocks))
  /** Caret into a block's text at a character offset (trusted click, then keys). */
  const caretAt = async (page, id, offset) => {
    await page.locator(`[data-edit="${id}"]`).click()
    await page.keyboard.press('Home')
    for (let i = 0; i < offset; i++) await page.keyboard.press('ArrowRight')
  }
  /** A real ClipboardEvent carrying a DataTransfer, at the focused element. */
  const paste = (page, data) => page.evaluate((d) => {
    const dt = new DataTransfer()
    for (const [k, v] of Object.entries(d)) dt.setData(k, v)
    const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
    document.activeElement.dispatchEvent(ev)
    return ev.defaultPrevented
  }, data)
  const settle = (page) => page.waitForTimeout(250)
  const base = [
    { id: 'b1', type: 'p', html: 'Alpha omega' },
    { id: 'b2', type: 'p', html: 'Second line' },
  ]

  const page = await open()
  /** the page as seeded, for "one ⌘Z puts it back" */
  let before = ''
  const fresh = async () => { await seed(page, base); await settle(page); before = await rawBlocks(page) }
  await section('shell: Markdown at the caret, one undo', async () => {
    await fresh()
    await caretAt(page, 'b1', 6)
    ok(await paste(page, { 'text/plain': '# Heading\n\nSome **bold** text\n\n- a\n- b\n  - c\n\ntail' }), 'a multi-block paste is taken from the browser')
    await settle(page)
    eq((await blocksOf(page)).map((b) => [b.type, b.html, b.parent]), [
      ['p', 'Alpha ', undefined], ['h1', 'Heading', undefined], ['p', 'Some <strong>bold</strong> text', undefined],
      ['bullet', 'a', undefined], ['bullet', 'b', undefined], ['bullet', 'c', 4], ['p', 'tailomega', undefined],
      ['p', 'Second line', undefined],
    ], 'split at the caret: blocks between the two halves, the second half joined to the last pasted line')
    eq(await page.evaluate(() => [document.activeElement?.closest('[data-edit]')?.textContent, getSelection().getRangeAt(0).startOffset]), ['tailomega', 4], 'the caret lands after the pasted text')
    const rendered = await page.evaluate(() => {
      const bl = window.bento.doc.pages.find((p) => p.id === 'pg1').blocks
      const id = (html) => bl.find((b) => b.html === html).id
      const el = (html) => document.querySelector(`[data-block-id="${id(html)}"]`)
      const h = el('Heading')
      return {
        h: h?.getBoundingClientRect().height ?? 0,
        tag: h?.tagName,
        nested: el('c')?.parentElement?.closest('[data-block-id]')?.getAttribute('data-block-id') === id('b'),
        below: el('c').getBoundingClientRect().left > el('b').getBoundingClientRect().left,
      }
    })
    ok(rendered.h > 20 && rendered.tag === 'H1', `the heading is drawn as one (${JSON.stringify(rendered)})`)
    ok(rendered.nested && rendered.below, 'the sub-item is drawn inside its item, indented')
    await page.keyboard.press('Control+z')
    await settle(page)
    eq(await rawBlocks(page), before, 'ONE ⌘Z takes the whole paste back, byte for byte')

  })
  await section('shell: Google Docs html, a data: picture interned', async () => {
    await fresh()
    await caretAt(page, 'b2', 11)
    await paste(page, {
      'text/html': `<b style="font-weight:normal" id="docs-internal-guid-9"><p><span style="font-weight:700">Docs</span><span> line</span></p><ul><li role="checkbox" aria-checked="true"><p>done</p></li></ul><p><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" alt="dot"></p></b>`,
      'text/plain': 'Docs line\ndone',
    })
    await settle(page)
    const docs = await blocksOf(page)
    eq(docs.slice(1).map((b) => [b.type, b.html, b.done]), [['p', 'Second line<strong>Docs</strong> line', undefined], ['todo', 'done', true], ['image', '', undefined]], 'html beats plain text; a leading paragraph joins the line')
    ok(/^asset:/.test(docs[3].src) && await page.evaluate((k) => /^data:image\/png/.test(window.bento.doc.assets?.[k] ?? ''), docs[3].src.slice(6)), 'a pasted data: picture is interned in the asset pool, like an inserted one')
    await page.keyboard.press('Control+z')
    await settle(page)
    eq(await rawBlocks(page), before, 'one ⌘Z again')

  })
  await section('shell: a line a collaborator changed while a pasted picture was stored', async () => {
    await fresh()
    await caretAt(page, 'b1', 5)
    const res = await page.evaluate(() => {
      const dt = new DataTransfer()
      dt.setData('text/html', '<p>pic</p><p><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" alt="dot"></p>')
      document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
      // the picture is hashing (async); a peer's edit lands in that gap
      return window.bento.updateBlock('b1', { html: 'Rewritten by a peer' })
    })
    ok(res && res.ok !== false, `the peer's edit applied (${JSON.stringify(res)})`)
    await settle(page)
    const got = await blocksOf(page)
    eq(got.map((b) => [b.type, b.html]).slice(0, 2), [['p', 'Rewritten by a peerpic'], ['image', '']], 'the paste goes after the peer\'s text, never writes the old text back over it')
    await page.keyboard.press('Control+z')
    await settle(page)

  })
  await section('shell: hostile html', async () => {
    await fresh()
    await page.evaluate(() => { window.__pwned = 0 })
    const fetchedBefore = requests.length
    const svgsBefore = await page.evaluate(() => document.querySelectorAll('.sp-page svg').length)
    await caretAt(page, 'b1', 0)
    await page.keyboard.press('End')
    await paste(page, {
      'text/html': `<p onclick="window.__pwned++">One <a href="javascript:window.__pwned++">js</a> <img src=x onerror="window.__pwned++"></p><script>window.__pwned++</script><iframe srcdoc="<script>parent.__pwned++</script>"></iframe><p style="background:url(https://track.example/x)"><a href="https://ok.example" onmouseover="window.__pwned++">two</a></p><svg><image href="https://track.example/i"/></svg>`,
    })
    await settle(page)
    await page.mouse.move(640, 300)
    await page.waitForTimeout(200)
    eq(await page.evaluate(() => window.__pwned), 0, 'nothing in a hostile paste ran')
    const dom = await page.evaluate(() => {
      const main = document.querySelector('.sp-page')
      const handlers = [...main.querySelectorAll('*')].flatMap((e) => [...e.attributes].filter((a) => /^on/i.test(a.name)).map((a) => a.name))
      return { handlers, frames: main.querySelectorAll('iframe,script,object,embed').length, svgs: main.querySelectorAll('svg').length, json: JSON.stringify(window.bento.doc.pages[0].blocks) }
    })
    // the page's own icons are svg; the paste may add a gutter (and its icons)
    // per new block, never an svg of its own inside a block's text
    eq([dom.handlers, dom.frames], [[], 0], 'no handler attribute and no frame or script in the page')
    ok(await page.evaluate(() => !document.querySelector('.sp-page [data-edit] svg, .sp-page [data-edit] image')), `no pasted svg in any block's text (${svgsBefore} → ${dom.svgs} icons)`)
    ok(!/javascript|onclick|onerror|track\.example/i.test(dom.json), 'no hostile href, handler or tracker in the document')
    eq(requests.slice(fetchedBefore), [], 'nothing in the paste was fetched')
    await page.keyboard.press('Control+z')
    await settle(page)
    eq(await rawBlocks(page), before, 'and one ⌘Z removes it')

  })
  await section('shell: a web address over selected words', async () => {
    await fresh()
    await page.locator('[data-edit="b2"]').dblclick({ position: { x: 4, y: 8 } })
    await paste(page, { 'text/plain': 'https://example.com/docs' })
    await settle(page)
    eq((await blocksOf(page))[1].html, '<a href="https://example.com/docs" rel="noopener noreferrer" target="_blank">Second</a> line', 'the selected word becomes the link')
    await page.keyboard.press('Control+z')
    await settle(page)
    eq(await rawBlocks(page), before, 'one ⌘Z unlinks it')

  })
  await section('shell: one line of plain text stays the typing run', async () => {
    await fresh()
    await caretAt(page, 'b2', 6)
    const taken = await paste(page, { 'text/plain': 'plain words' })
    ok(!taken, 'a single plain line is left to the browser, which inserts it in the typing run as it always has')
    await caretAt(page, 'b1', 5)
    await page.evaluate(() => document.execCommand('insertText', false, ' typed'))
    await settle(page)
    eq((await blocksOf(page)).length, 2, 'no block was made')

  })
  await section('shell: ⇧⌘V pastes the lines as they are, ⌘V reads the Markdown', async () => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await seed(page, [{ id: 'v1', type: 'p', html: '' }, { id: 'v2', type: 'p', html: '' }])
    await settle(page)
    await page.evaluate(() => navigator.clipboard.writeText('# not a heading\n- not a bullet'))
    await page.locator('[data-edit="v1"]').click()
    await page.keyboard.press('Control+Shift+v')
    await settle(page)
    eq((await blocksOf(page)).map((b) => [b.type, b.html]), [['p', '# not a heading'], ['p', '- not a bullet'], ['p', '']], 'a trusted Ctrl+Shift+V: two lines of text, the Markdown left as typed')
    await page.locator('[data-edit="v2"]').click()
    await page.keyboard.press('Control+v')
    await settle(page)
    eq((await blocksOf(page)).slice(2).map((b) => [b.type, b.html]), [['h1', 'not a heading'], ['bullet', 'not a bullet']], 'a trusted Ctrl+V of the same text: a heading and a bullet')

  })
  await section('shell: a code block takes text only', async () => {
    await seed(page, [{ id: 'c1', type: 'code', html: 'x = 1', lang: 'py' }, { id: 'c2', type: 'p', html: 'after' }])
    await settle(page)
    await caretAt(page, 'c1', 5)
    await paste(page, { 'text/html': '<h1>Not</h1><ul><li>a list</li></ul>', 'text/plain': '\ny = <2>' })
    await settle(page)
    // (the engine keeps a trailing newline after a line typed at the very end
    // of a code block — the code block's own behaviour, not the paste's)
    eq((await blocksOf(page)).map((b) => [b.type, b.html.replace(/\n$/, '')]), [['code', 'x = 1\ny = &lt;2&gt;'], ['p', 'after']], 'the clipboard\'s plain text, as text, in the one block')

  })
  await section('shell: the block menu\'s Copy, and a second space pastes it back', async () => {
    await seed(page, [
      { id: 't1', type: 'toggle', html: 'Fold <em>me</em>', open: false },
      { id: 't2', type: 'callout', html: 'Party', tone: 'tip', icon: '🎉', parent: 't1' },
      { id: 't3', type: 'todo', html: 'Ship it', done: true, parent: 't1' },
      { id: 't4', type: 'p', html: 'not copied' },
    ])
    await settle(page)
    await page.evaluate(() => {
      window.__copied = null
      // after the app's own listener (on the document), so this reads what it wrote
      for (const kind of ['copy', 'cut']) {
        window.addEventListener(kind, (e) => {
          window.__copied = { kind, plain: e.clipboardData.getData('text/plain'), html: e.clipboardData.getData('text/html'), bento: e.clipboardData.getData('application/x-bento-spaces+json') }
        })
      }
    })
    await page.locator('[data-block-id="t1"]').first().hover()
    await page.locator('[data-block-id="t1"] > .sp-gutter button[aria-label="Block options"]').click()
    await page.getByRole('menuitem', { name: 'Copy', exact: true }).click()
    await page.waitForFunction(() => window.__copied, null, { timeout: 5000 })
    const copied = await page.evaluate(() => window.__copied)
    eq(copied.plain, '<details>\n<summary>Fold *me*</summary>\n\n> [!TIP]\n> Party\n\n- [x] Ship it\n\n</details>\n', 'text/plain is the page exporter\'s Markdown for the block and what it holds')
    ok(/^<details><summary>Fold <em>me<\/em><\/summary><blockquote><p>Party<\/p><\/blockquote><ul><li><input type="checkbox" disabled="" checked="">/.test(copied.html), `text/html is semantic markup: ${copied.html}`)
    const flavour = JSON.parse(copied.bento)
    eq(flavour.blocks.map((b) => b.type), ['toggle', 'callout', 'todo'], 'the bento flavour carries the block and its children, not the next block')
    const second = await open()
    await seed(second, [{ id: 'z1', type: 'p', html: '' }])
    await settle(second)
    await second.locator('[data-edit="z1"]').click()
    await second.keyboard.press('Control+v')
    await settle(second)
    eq((await blocksOf(second)).map((b) => [b.type, b.html, b.open, b.tone, b.icon, b.done, b.parent]), [
      ['toggle', 'Fold <em>me</em>', false, undefined, undefined, undefined, undefined],
      ['callout', 'Party', undefined, 'tip', '🎉', undefined, 0],
      ['todo', 'Ship it', undefined, undefined, undefined, true, 0],
    ], 'a real ⌘V in a second space takes the blocks whole: the fold state and the callout\'s icon, which Markdown cannot carry')
    ok(!(await rawBlocks(second)).includes('"t1"'), 'with fresh ids')
    await second.close()

  })
  await section('shell: a selection across blocks cuts as one commit', async () => {
    await seed(page, [
      { id: 'x1', type: 'p', html: 'Alpha <strong>beta</strong>' },
      { id: 'x2', type: 'h2', html: 'Middle' },
      { id: 'x3', type: 'bullet', html: 'Gamma delta' },
      { id: 'x4', type: 'p', html: 'Kept' },
    ])
    await settle(page)
    const cutBefore = await rawBlocks(page)
    await page.locator('[data-edit="x1"]').click()
    await page.evaluate(() => {
      const a = document.querySelector('[data-edit="x1"]').firstChild // "Alpha "
      const z = document.querySelector('[data-edit="x3"]').firstChild // "Gamma delta"
      getSelection().setBaseAndExtent(a, 2, z, 5)
    })
    await page.evaluate(() => { window.__copied = null })
    await page.keyboard.press('Control+x')
    await settle(page)
    const cut = await page.evaluate(() => window.__copied)
    eq(cut?.kind, 'cut', 'a trusted ⌘X raised cut')
    eq(cut?.plain, 'pha **beta**\n\n## Middle\n\n- Gamma\n', 'the cut carries exactly the selection, as Markdown')
    eq((await blocksOf(page)).map((b) => [b.type, b.html]), [['p', 'Al delta'], ['p', 'Kept']], 'the first and last line are joined, the middle is gone')
    await page.keyboard.press('Control+z')
    await settle(page)
    eq(await rawBlocks(page), cutBefore, 'ONE ⌘Z puts all three back')

  })
  await section('shell: a selection inside one table is the browser\'s to copy', async () => {
    await seed(page, [{ id: 'tb', type: 'table', html: '', rows: [['h1', 'h2'], ['c1', 'c2']] }, { id: 'tp', type: 'p', html: 'after' }])
    await settle(page)
    await page.locator('[data-cell="tb"][data-r="1"][data-c="0"]').click()
    await page.evaluate(() => {
      window.__copied = null
      const a = document.querySelector('[data-cell="tb"][data-r="0"][data-c="0"]').firstChild
      const z = document.querySelector('[data-cell="tb"][data-r="1"][data-c="1"]').firstChild
      getSelection().setBaseAndExtent(a, 0, z, 2)
    })
    await page.keyboard.press('Control+c')
    await settle(page)
    const tableCopy = await page.evaluate(() => window.__copied)
    eq(tableCopy?.bento, '', 'cells of one table are copied as the browser copies them, not taken over as a block')
    eq((await blocksOf(page)).length, 2, 'and nothing changed')

  })
  await section('shell: lines pasted into a list item are items of it', async () => {
    await seed(page, [{ id: 'l1', type: 'bullet', html: 'Hello world' }, { id: 'l2', type: 'p', html: 'after' }])
    await settle(page)
    const listBefore = await rawBlocks(page)
    await caretAt(page, 'l1', 5)
    await paste(page, { 'text/plain': 'one\ntwo\nthree' })
    await settle(page)
    eq((await blocksOf(page)).map((b) => [b.type, b.html]), [['bullet', 'Helloone'], ['bullet', 'two'], ['bullet', 'three world'], ['p', 'after']],
      'three lines into a bullet are three bullets, as Docs and Notion make them')
    const drawn = await page.evaluate(() => [...document.querySelectorAll('.sp-page [data-type="bullet"]')].map((e) => Math.round(e.getBoundingClientRect().left)))
    ok(drawn.length === 3 && new Set(drawn).size === 1, `…drawn as three items of one list (${drawn})`)
    await page.keyboard.press('Control+z')
    await settle(page)
    eq(await rawBlocks(page), listBefore, 'one ⌘Z takes them back')

  })
  await section('shell: lines pasted onto an empty canvas card', async () => {
    await seed(page, [{ id: 'cv', type: 'canvas', html: 'Board' }, { id: 'k1', type: 'p', html: '', parent: 'cv', x: 50, y: 40 }])
    await settle(page)
    await page.locator('[data-edit="k1"]').click()
    // a heading first, so the empty card BECOMES the pasted heading
    await paste(page, { 'text/plain': '# first card\n\nsecond card\n\nthird card' })
    await settle(page)
    const cards = await blocksOf(page)
    eq(cards.slice(1).map((b) => [b.type, b.html, b.parent]), [['h1', 'first card', 0], ['p', 'second card', 0], ['p', 'third card', 0]], 'each block is a card on the canvas')
    eq([cards[1].x, cards[1].y], [50, 40], 'the card pasted into stays where it was, though it became a heading')
    const boxes = await page.evaluate(() => [...document.querySelectorAll('[data-edit]')].filter((e) => /card/.test(e.textContent)).map((e) => {
      const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]
    }))
    const overlap = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
    ok(boxes.length === 3 && !boxes.some((a, i) => boxes.some((b, j) => i < j && overlap(a, b))), `…and the new cards are placed apart, not stacked (${JSON.stringify(boxes)})`)

  })
  await section('shell: reading view copies a drag across lines, and leaves one line to the browser', async () => {
    await seed(page, [
      { id: 'r1', type: 'p', html: 'First paragraph with <strong>bold</strong> words' },
      { id: 'r2', type: 'h2', html: 'A heading' },
      { id: 'r3', type: 'bullet', html: 'Item one' },
      { id: 'r4', type: 'p', html: 'Last' },
    ])
    await settle(page)
    await page.locator('button[aria-label="Reading view"]').first().click()
    await settle(page)
    await page.evaluate(() => {
      window.__readCopy = null
      window.addEventListener('copy', (e) => { window.__readCopy = { prevented: e.defaultPrevented, plain: e.clipboardData.getData('text/plain'), bento: e.clipboardData.getData('application/x-bento-spaces+json') } })
    })
    const box = (id) => page.locator(`[data-edit="${id}"]`).boundingBox()
    const a = await box('r1'), z = await box('r3')
    await page.mouse.move(a.x + 40, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(z.x + 30, z.y + z.height / 2, { steps: 8 })
    await page.mouse.up()
    await page.keyboard.press('Control+c')
    await settle(page)
    const drag = await page.evaluate(() => window.__readCopy)
    ok(drag?.prevented && /^\S.*\*\*bold\*\* words\n\n## A heading\n\n- It/.test(drag.plain) && drag.bento, `a mouse drag across lines in reading view copies them as Markdown and blocks: ${JSON.stringify(drag?.plain)}`)
    await page.evaluate(() => { window.__readCopy = null })
    await page.mouse.click(a.x + 20, a.y + a.height / 2, { clickCount: 3 })
    await page.keyboard.press('Control+c')
    await settle(page)
    const triple = await page.evaluate(() => window.__readCopy)
    ok(triple && !triple.prevented && !triple.bento, `a triple-clicked line is the browser's copy, not the line plus an empty "##" from the next one: ${JSON.stringify(triple)}`)
    await page.keyboard.press('Escape')
    await settle(page)

  })
  await section('shell: a whole line cut and pasted back', async () => {
    await seed(page, [{ id: 'w1', type: 'p', html: 'one <strong>bold</strong> line' }])
    await settle(page)
    await page.locator('[data-edit="w1"]').click()
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+End')
    await page.keyboard.press('Control+x')
    await settle(page)
    await page.keyboard.press('Control+v')
    await settle(page)
    eq((await blocksOf(page)).map((b) => b.html.replace(/&nbsp;/g, ' ')), ['one <strong>bold</strong> line'], 'it is the line it was, with no line break left behind it')
  })
  await section('shell: a paste too big for one go', async () => {
    await seed(page, [{ id: 'y1', type: 'p', html: '' }])
    await settle(page)
    await page.locator('[data-edit="y1"]').click()
    const t0 = Date.now()
    await paste(page, { 'text/plain': Array.from({ length: 20_000 }, (_, i) => `line ${i}`).join('\n') })
    await page.waitForFunction(() => window.bento.doc.pages[0].blocks.length >= 2000, null, { timeout: 15_000 })
    const took = Date.now() - t0
    eq((await blocksOf(page)).length, 2000, 'twenty thousand lines make 2000 blocks')
    ok(took < 8000, `…and the page is back in ${took} ms`)
    ok(/2000/.test(await page.locator('.sp-notice').textContent()), 'a notice says only the first 2000 came in')

  })
  eq(errors, [], 'the shell raised no page error')
  await context.close()

  // ======================================================================
  // 2. the html corpus, on the browser's own parser
  // ======================================================================
  await section('the html corpus', async () => {
    const bundle = esbuild.buildSync({
      entryPoints: [join(root, 'spaces/src/paste.ts')], bundle: true, format: 'iife', globalName: 'PASTE',
      write: false, logLevel: 'silent', platform: 'browser',
    }).outputFiles[0].text
      const page = await browser.newPage()
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.setContent('<!doctype html><meta charset="utf-8"><title>corpus</title>')
      await page.addScriptTag({ content: bundle })
      // A planted global: anything a pasted payload manages to RUN flips it.
      await page.evaluate(() => { window.__pwned = 0 })
      const run = (html, opts = {}) => page.evaluate(([h, o]) => {
        const t0 = performance.now()
        const r = PASTE.fromHtml(h, o)
        const ms = performance.now() - t0
        const blocks = r.blocks.map((b) => {
          const o2 = { ...b }
          delete o2.id
          if (b.parent) o2.parent = r.blocks.findIndex((x) => x.id === b.parent)
          return o2
        })
        return { ms, blocks, truncated: r.truncated, remoteImages: r.remoteImages ?? 0 }
      }, [html, opts])
      const types = (r) => r.blocks.map((b) => b.type)

      console.log('\nGoogle Docs')
      const gdocs = await run(`<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1a2b"><h1 dir="ltr"><span style="font-size:20pt;font-weight:400">Project plan</span></h1><p dir="ltr"><span style="font-weight:700">Bold</span><span style="font-weight:400"> then </span><span style="font-style:italic;font-weight:400">italic</span><span> and </span><a href="https://example.com"><span style="text-decoration:underline">a link</span></a><span style="font-family:'Courier New';font-weight:400"> code()</span></p><br><ul><li dir="ltr" aria-level="1"><p dir="ltr" role="presentation"><span>First</span></p></li><ul><li aria-level="2"><p role="presentation"><span>Nested</span></p></li></ul><li aria-level="1"><p role="presentation"><span>Second</span></p></li></ul><ul><li role="checkbox" aria-checked="true" aria-level="1"><img src="https://ssl.gstatic.com/box.png" width="11"><p role="presentation"><span>Done item</span></p></li><li role="checkbox" aria-checked="false"><img src="data:image/png;base64,iVBORw0KGgo=" width="11"><p><span>Open item</span></p></li></ul></b>`)
      eq(types(gdocs), ['h1', 'p', 'bullet', 'bullet', 'bullet', 'todo', 'todo'], 'Docs: heading, paragraph, nested list, checklist')
      eq(gdocs.blocks[1].html, '<strong>Bold</strong> then <em>italic</em> and <a href="https://example.com" rel="noopener noreferrer" target="_blank">a link</a> <code>code()</code>',
        'Docs: the whole-document <b> is NOT bold; weight/style spans are; a link is not underlined; a monospace run is code')
      eq(gdocs.blocks[3].parent, 2, 'Docs: a sibling sub-list belongs to the item before it')
      eq([gdocs.blocks[5].done, gdocs.blocks[5].html, gdocs.blocks[6].done], [true, 'Done item', false], 'Docs: an ARIA checklist is to-dos, its box image dropped')
      eq(gdocs.remoteImages, 0, 'Docs: a checkbox image is not a picture')

      // what Chrome itself puts on the clipboard for a word copied out of a
      // heading: the computed style, weight 700 included — the heading's
      // look, not a bold anyone chose
      const snap = 'color: rgb(30, 42, 58); font-size: 20px; font-style: normal; font-weight: 700; orphans: 2; text-indent: 0px; widows: 2; -webkit-text-stroke-width: 0px; display: inline !important;'
      const fromHeading = await run(`<span style="${snap}">Heading</span>`)
      eq(fromHeading.blocks.map((b) => b.html), ['Heading'], 'a browser\'s computed-style snapshot of a heading word is not bold')
      const snapStrong = await run(`<span style="${snap.replace('700', '400')}">plain </span><strong style="${snap}">chosen</strong>`)
      eq(snapStrong.blocks.map((b) => b.html), ['plain <strong>chosen</strong>'], '…while a <strong> in the same snapshot still is')

      console.log('Word')
      const word = await run(`<html xmlns:o="urn:schemas-microsoft-com:office:office"><body><div class=WordSection1><p class=MsoTitle>Report</p><p class=MsoNormal><b><span lang=EN-US>Strong</span></b><span> text<o:p></o:p></span></p><p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol;mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;</span></span><![endif]><span>Bullet one<o:p></o:p></span></p><p class=MsoListParagraphCxSpMiddle style='mso-list:l0 level2 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>o<span>&nbsp;</span></span><![endif]>Sub bullet</p><p class=MsoListParagraphCxSpLast style='mso-list:l1 level1 lfo2'><![if !supportLists]><span style='mso-list:Ignore'>1.<span>&nbsp;</span></span><![endif]>Numbered</p><p class=MsoNormal><o:p>&nbsp;</o:p></p><table class=MsoTableGrid border=1><tr><td><p class=MsoNormal>A</p></td><td><p class=MsoNormal>B</p></td></tr><tr><td><p>1</p></td><td><p>2</p></td></tr></table></div></body></html>`)
      eq(types(word), ['h1', 'p', 'bullet', 'bullet', 'number', 'table'], 'Word: title, paragraph, list paragraphs by level, table')
      eq(word.blocks.slice(2, 5).map((b) => b.html), ['Bullet one', 'Sub bullet', 'Numbered'], 'Word: the literal bullet and number markers are gone')
      eq(word.blocks[3].parent, 2, 'Word: level2 nests under level1')
      eq([word.blocks[5].rows, word.blocks[5].header], [[['A', 'B'], ['1', '2']], false], 'Word: a table without header cells is headerless')

      console.log('GitHub, Notion, the web')
      const gh = await run(`<div class="markdown-heading"><h2 class="heading-element">Install</h2><a class="anchor" href="#install"><svg><path d="M0"/></svg></a></div><ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" checked disabled> shipped</li><li class="task-list-item"><input type="checkbox" disabled> todo</li></ul><div class="highlight highlight-source-js"><pre>const x = 1;\nconsole.log(x)</pre></div><pre><code class="language-python">print("&lt;hi&gt;")</code></pre><div class="markdown-alert markdown-alert-warning"><p class="markdown-alert-title">Warning</p><p>Careful <code>now</code></p></div><blockquote><p>Quoted</p><p>Second</p></blockquote><hr><table><thead><tr><th>Name</th><th align="right">Qty</th></tr></thead><tbody><tr><td><strong>Apple</strong></td><td>3</td></tr></tbody></table>`)
      eq(types(gh), ['h2', 'todo', 'todo', 'code', 'code', 'callout', 'quote', 'divider', 'table'], 'GitHub: every construct')
      eq([gh.blocks[1].done, gh.blocks[2].done], [true, false], 'GitHub: task inputs')
      eq([gh.blocks[3].lang, gh.blocks[3].html, gh.blocks[4].lang, gh.blocks[4].html], ['js', 'const x = 1;\nconsole.log(x)', 'python', 'print("&lt;hi&gt;")'], 'GitHub: code keeps its lines, its language and its text as text')
      eq([gh.blocks[5].tone, gh.blocks[5].html], ['warning', 'Careful <code>now</code>'], 'GitHub: an alert is a callout of its tone')
      eq(gh.blocks[6].html, 'Quoted<br>Second', 'a quote holds lines')
      eq([gh.blocks[8].rows[1], gh.blocks[8].colAlign, gh.blocks[8].header], [['<strong>Apple</strong>', '3'], ['', 'right'], undefined], 'a table with a header row, aligned')
      const notion = await run(`<h1>Title</h1><p>Body <strong>bold</strong> <em>it</em> <s>gone</s></p><ul class="to-do-list"><li><div class="checkbox checkbox-on"></div><span class="to-do-children-checked">Task done</span></li></ul><details open><summary>Toggle head</summary><p>Inside</p></details><ol><li>one</li><li>two<ol><li>deeper</li></ol></li></ol>`)
      eq(types(notion), ['h1', 'p', 'todo', 'toggle', 'p', 'number', 'number', 'number'], 'Notion: to-do element, toggle, nested numbers')
      eq([notion.blocks[2].done, notion.blocks[3].open, notion.blocks[4].parent, notion.blocks[7].parent], [true, true, 3, 6], 'Notion: state and nesting')
      const web = await run(`<article><h4>Deep heading</h4><p>Para with <img src="https://cdn.example/pic.png" alt="A picture"> inline</p><figure><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" alt="dot"><figcaption>Caption <em>here</em></figcaption></figure><div><span>loose</span> text <br> next line</div></article>`)
      eq(types(web), ['h3', 'p', 'p', 'image', 'p'], 'web: h4 lands on h3, a picture is placed after its paragraph')
      eq(web.blocks[2].html, '<a href="https://cdn.example/pic.png" rel="noopener noreferrer" target="_blank">A picture</a>', 'web: a remote picture is a LINK to it, never fetched')
      eq(web.remoteImages, 1, 'web: …counted for the notice')
      eq([web.blocks[3].alt, web.blocks[3].caption, web.blocks[3].src.slice(0, 22)], ['dot', 'Caption <em>here</em>', 'data:image/png;base64,'], 'web: a data: picture in a figure is a captioned image')
      eq(web.blocks[4].html, 'loose text<br>next line', 'web: loose inline text is a paragraph, its line break kept')
      const vs = await run(`<div style="color:#d4d4d4;font-family:Menlo, Monaco, 'Courier New', monospace;white-space:pre;"><div><span style="color:#569cd6;">const</span><span> a = 1</span></div><div><span>  console.log(a)</span></div></div>`, { codeLang: 'typescript' })
      eq([types(vs), vs.blocks[0].html, vs.blocks[0].lang], [['code'], 'const a = 1\n  console.log(a)', 'typescript'], 'VS Code: a code block in its language, indentation kept')

      console.log('hostile markup')
      const hostile = await run(`<script>window.__pwned++</script><style>*{background:url(https://track.example/s)}</style><iframe src="https://evil.example" onload="window.__pwned++"></iframe><object data="x"></object><embed src="x"><p onclick="window.__pwned++" style="background:url(https://track.example/p)">Hi <a href="javascript:window.__pwned++">js</a> <a href="data:text/html,<script>window.__pwned++</script>">data</a> <a href=" JaVaScRiPt:window.__pwned++">ws</a> <a href="ja&#9;vascript:window.__pwned++">tab</a> <img src=x onerror="window.__pwned++"> <a href="https://ok.example/" onmouseover="window.__pwned++">ok</a></p><table><tr><td>a<table><tr><td>inner</td><td>x</td></tr></table></td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table><svg onload="window.__pwned++"><script>window.__pwned++</script><text>svgtext</text></svg><math><mi>x</mi></math><form action="https://evil.example"><input type="text" value="secret"><input type="image" src="https://track.example/i"><button>Go</button></form><details ontoggle="window.__pwned++" open><summary>s</summary>body</details><video src="https://track.example/v" autoplay></video>`)
      const all = JSON.stringify(hostile.blocks)
      await page.waitForTimeout(150)
      eq(await page.evaluate(() => window.__pwned), 0, 'hostile: nothing in the paste ever ran')
      ok(!/javascript|data:text|onclick|onerror|onload|onmouseover|ontoggle|<script|<iframe|<svg|<style|<object|<embed|track\.example|evil\.example|secret|svgtext/i.test(all), `hostile: no script, handler, frame, hostile href, tracker or form value reached a block: ${all}`)
      ok(hostile.blocks.some((b) => (b.html ?? '').includes('<a href="https://ok.example/" rel="noopener noreferrer" target="_blank">ok</a>')), 'hostile: the one good link survives, without its handler')
      const table = hostile.blocks.find((b) => b.type === 'table')
      eq(table?.rows, [['a<br>inner x', 'b'], ['c', 'd']], 'hostile: a nested table is flattened into its cell, one table block')

      console.log('size and depth')
      const huge = await run('<p>x <b>y</b></p>'.repeat(50_000))
      eq([huge.blocks.length, huge.truncated], [2000, true], 'fifty thousand paragraphs stop at 2000, and say so')
      ok(huge.ms < 3000, `…inside the time budget (${Math.round(huge.ms)} ms)`)
      const deepList = await run('<ul><li>item'.repeat(10_000))
      const depth = Math.max(...deepList.blocks.map((b, i) => { let d = 0; for (let p = b.parent; p !== undefined; p = deepList.blocks[p].parent) d++; void i; return d }))
      ok(depth <= 7, `ten thousand nested lists nest at most 8 levels (got ${depth + 1})`)
      ok(deepList.ms < 3000 && deepList.blocks.length > 0, `…and parse inside the budget (${Math.round(deepList.ms)} ms, ${deepList.blocks.length} blocks)`)
      const deepDiv = await run('<div>'.repeat(20_000) + 'deep' + '</div>'.repeat(20_000))
      eq(deepDiv.blocks.map((b) => b.html), ['deep'], 'twenty thousand nested divs are one paragraph')
      const bigImg = await run(`<img src="data:image/png;base64,${'A'.repeat(5 * 1024 * 1024)}" alt="big">`)
      ok(!bigImg.blocks.some((b) => b.type === 'image'), 'a picture over the embed budget is not embedded')
      eq(errors, [], 'the corpus raised no page error')
      await page.close()
  })
} finally {
  await browser.close()
}
console.log(`\nspaces paste (Chromium): ${checks - failed}/${checks} checks passed`)
if (failed) process.exit(1)
