// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Toggle headings and section folding, in the BUILT shell, with trusted input.
//
//   npm run build:single --prefix spaces && \
//     PLAYWRIGHT_MODULE=…/playwright/index.mjs node scripts/test-spaces-toggle-headings-browser.mjs
//
// The rules are test-spaces-toggle-headings.ts (node). This is what a reader
// does with them, measured the way the CLAUDE.md testing note asks: a folded
// block is asserted by its RENDERED box (getBoundingClientRect height 0), never
// by reading back a class or a style the code just wrote.
//
//   1. a toggle heading saved shut draws its body hidden; open, shown;
//   2. hovering an ordinary heading shows its chevron, and clicking it (with
//      page.mouse) folds the section — every block to the next heading of the
//      same level has no box, the next section is untouched, a "{n} more" line
//      says what is folded — and the DOCUMENT is not touched: same JSON, not
//      dirty, nothing to undo;
//   3. a reload keeps this reader's fold; a fresh profile opens it unfolded;
//   4. ⌘F to a hit inside a folded section unfolds it;
//   5. ⌘⏎ in a heading folds its section, and following a `#p/<page>/<block>`
//      link into it unfolds it again;
//   6. ⌘⏎ in a toggle heading opens it — ONE commit, undone by one ⌘Z — and its
//      twist, clicked, shuts it;
//   7. `> ` then `## ` typed on an empty line makes a toggle heading;
//   8. Fold all / Unfold all from the page's ⋯ menu;
//   9. the reading view folds too;
//  9b. Backspace into a folded section opens it;
//  9c. ⏎ at the end of a folded heading opens the section and starts the line
//      directly under the heading — never a line born folded away;
//  9d. ⏎ at the start of a toggle heading opens a line above, the title stays;
//  9e. printing a folded section shows it in its own layout;
//  10. with the `toggle` field gone — what an older build sees — the children
//      are drawn at the top level, straight after a plain heading;
//  11. a toggle heading CARD on a canvas holds its body inside the card, and a
//      heading card has no section chevron.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg, detail) {
  checks++
  if (cond) { console.log(`  ok    ${msg}`); return }
  failures++
  console.log(`  FAIL  ${msg}`)
  if (detail !== undefined) console.log(`          ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
}

const SHELL = fileURLToPath(new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url))
const B = (id, type, html, extra = {}) => ({ id, type, html, ...extra })
const BLOCKS = [
  B('b0', 'p', 'Everything we need for the launch.'),
  B('h-goals', 'h2', 'Goals'),
  B('g1', 'p', 'Ship the beta to the first hundred teams.'),
  B('g2', 'bullet', 'Onboarding under five minutes'),
  B('g3', 'bullet', 'No data loss, ever'),
  B('h-detail', 'h3', 'Details'),
  B('g4', 'p', 'The quartz paragraph under an h3.'),
  B('h-roll', 'h2', 'Rollout', { toggle: true, open: true }),
  B('r1', 'p', 'Week one: invite the design partners.', { parent: 'h-roll' }),
  B('h-risk', 'h2', 'Risks', { toggle: true, open: false }),
  B('k1', 'p', 'Sync could diverge under load.', { parent: 'h-risk' }),
  B('h-after', 'h2', 'Afterwards'),
  B('td', 'todo', 'Book the retro room'),
  B('a1', 'p', 'Retro in the second week, see <a href="#p/p1/g4">the details</a>.'),
]

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const dir = mkdtempSync(join(tmpdir(), 'bento-folds-'))
const errors = []
const fresh = async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 })
  await context.route(/^https?:/, (r) => r.abort())
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => d.accept())
  return { context, page }
}
const boot = async (page, url) => {
  await page.goto(url)
  await page.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-main [data-block-id]'))
  // a hidden tab throttles rAF to nothing (CLAUDE.md), and afterPaint is rAF
  ok(await page.evaluate(() => document.visibilityState) === 'visible', 'the driven tab is visible')
}
/** rendered height of each block; 0 = no box (display:none here or above) */
const heights = (page, ids) => page.evaluate((ids) => Object.fromEntries(ids.map((id) => {
  const el = document.querySelector(`.sp-main [data-block-id="${id}"]`)
  return [id, el ? Math.round(el.getBoundingClientRect().height) : -1]
})), ids)
const shown = (h, ids) => ids.every((id) => h[id] > 0)
const gone = (h, ids) => ids.every((id) => h[id] === 0)
const GOALS = ['g1', 'g2', 'g3', 'h-detail', 'g4']
const docJson = (page) => page.evaluate(() => JSON.stringify(window.bento.doc))
const dirty = (page) => page.evaluate(() => !!document.querySelector('.sp-dirty.sp-on'))
const clickCenter = async (page, sel) => {
  // a long menu scrolls on a short window
  await page.locator(sel).first().scrollIntoViewIfNeeded()
  const box = await page.locator(sel).first().boundingBox()
  if (!box) throw new Error(`no box for ${sel}`)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.up()
}
/** put the caret at the end of a block's text with a real click */
const caretIn = async (page, id) => {
  const box = await page.locator(`.sp-main [data-edit="${id}"]`).boundingBox()
  await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2)
  await page.keyboard.press('End')
}

let url
try {
  // ---- the fixture space, spliced into the built shell: a FIXED docId, so a
  // reload is the same document to this reader's preferences
  {
    const { context, page } = await fresh()
    await boot(page, pathToFileURL(SHELL).href)
    const base = await page.evaluate(() => structuredClone(window.bento.doc))
    base.docId = 'rig-toggle-headings'
    delete base.collab
    base.pages = [{ id: 'p1', title: 'Launch plan', blocks: BLOCKS }]
    base.home = 'p1'
    const html = readFileSync(SHELL, 'utf8')
    const open = '<scr' + 'ipt type="application/bento+json" id="bento-doc">'
    const at = html.indexOf(open)
    const end = html.indexOf('</scr' + 'ipt>', at)
    const file = join(dir, 'folds.bento.html')
    writeFileSync(file, html.slice(0, at + open.length) + JSON.stringify(base).replace(/</g, '\\u003c') + html.slice(end))
    url = pathToFileURL(file).href
    await context.close()
  }

  const { context, page } = await fresh()
  await boot(page, url)

  console.log('1. a toggle heading draws its saved fold')
  {
    const h = await heights(page, ['h-roll', 'r1', 'h-risk', 'k1'])
    ok(h['h-roll'] > 0 && h.r1 > 0, 'an open toggle heading shows its body', h)
    ok(h['h-risk'] > 0 && h.k1 === 0, 'a shut one shows its heading and hides its body', h)
    const real = await page.evaluate(() => document.querySelector('.sp-main [data-block-id="h-risk"]').tagName)
    ok(real === 'H2', `a toggle heading is a real heading element (${real})`)
  }

  console.log('2. the chevron folds a section — for this reader only')
  let before = await docJson(page)
  {
    const g = await page.locator('.sp-main [data-block-id="h-goals"]').boundingBox()
    await page.mouse.move(g.x + 30, g.y + g.height / 2)
    await page.waitForTimeout(250)
    const chev = await page.evaluate(() => {
      const c = document.querySelector('.sp-main [data-block-id="h-goals"] > .sp-fold')
      const r = c?.getBoundingClientRect()
      const t = document.querySelector('.sp-main [data-edit="h-goals"]').getBoundingClientRect()
      return c ? { op: Number(getComputedStyle(c).opacity), right: r.right, left: t.left, w: r.width } : null
    })
    ok(!!chev && chev.op > 0.9 && chev.w > 0, 'hovering a heading shows its chevron', chev)
    ok(!!chev && chev.right <= chev.left + 1, 'the chevron sits in the margin before the words, not over them', chev)
    const roll = await page.evaluate(() => !!document.querySelector('.sp-main [data-block-id="h-roll"] > .sp-fold'))
    ok(!roll, 'a toggle heading has its twist instead — no second fold control')
    await clickCenter(page, '.sp-main [data-block-id="h-goals"] > .sp-fold')
    await page.waitForTimeout(150)
    const h = await heights(page, [...GOALS, 'h-goals', 'h-roll', 'r1', 'h-after', 'a1'])
    ok(gone(h, GOALS), 'every block of the section has no box: the paragraph, the list, the h3 and its text', h)
    ok(shown(h, ['h-goals', 'h-roll', 'r1', 'h-after', 'a1']), 'the heading and everything from the next h2 on are untouched', h)
    const list = await page.evaluate(() => Math.round(document.querySelector('.sp-main [data-block-id="g2"]').closest('.sp-list').getBoundingClientRect().height))
    ok(list === 0, 'the emptied list leaves no margin behind', list)
    const more = await page.evaluate(() => document.querySelector('.sp-main .sp-fold-more')?.textContent ?? '')
    ok(/5/.test(more), `a line under the heading says what is folded ("${more}")`)
    ok(await docJson(page) === before, 'the document is byte-for-byte what it was')
    ok(!(await dirty(page)), 'and it is not marked unsaved')
    const canUndo = await page.evaluate(() => !document.querySelector('.sp-group-history button')?.disabled)
    ok(!canUndo, 'and there is nothing to undo')
    const stored = await page.evaluate(() => localStorage.getItem('bento-sp-folds:rig-toggle-headings'))
    ok(stored === JSON.stringify({ p1: ['h-goals'] }), `the fold is this reader's: localStorage, by docId and page (${stored})`)
  }

  console.log('3. a reload keeps it; a fresh profile does not have it')
  {
    await page.reload()
    await page.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-main [data-block-id]'))
    const h = await heights(page, [...GOALS, 'h-goals'])
    ok(gone(h, GOALS) && h['h-goals'] > 0, 'after a reload the section is still folded for this reader', h)
    // the baseline again: a boot mints the session's dormant collab identity
    before = await docJson(page)
    const other = await fresh()
    await boot(other.page, url)
    const h2 = await heights(other.page, GOALS)
    ok(shown(h2, GOALS), 'a fresh profile opening the same file sees it unfolded', h2)
    await other.context.close()
  }

  console.log('4. find unfolds what it finds')
  {
    await page.keyboard.press('ControlOrMeta+f')
    await page.locator('.sp-findbar input.sp-find').first().fill('quartz')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(400)
    const h = await heights(page, ['g4', 'g1'])
    ok(h.g4 > 0 && h.g1 > 0, 'a ⌘F hit inside a folded section opens the section', h)
    ok(await docJson(page) === before && !(await dirty(page)), 'and opening it touched nothing in the document')
    await page.keyboard.press('Escape')
  }

  console.log('5. ⌘⏎ folds the heading at the caret; a link into it unfolds it')
  {
    await caretIn(page, 'h-goals')
    await page.keyboard.press('ControlOrMeta+Enter')
    await page.waitForTimeout(150)
    let h = await heights(page, GOALS)
    ok(gone(h, GOALS), '⌘⏎ in a heading folds its section', h)
    const focus = await page.evaluate(() => document.activeElement?.dataset?.edit)
    ok(focus === 'h-goals', `the caret stays in the heading (${focus})`)
    ok(await docJson(page) === before, 'still no change to the document')
    const ids = await page.evaluate(() => window.bento.doc.pages[0].blocks.map((b) => b.id).join())
    ok(ids === JSON.parse(before).pages[0].blocks.map((b) => b.id).join(), 'and ⌘⏎ made no new block')
    await clickCenter(page, '.sp-main [data-block-id="a1"] a')
    await page.waitForTimeout(400)
    h = await heights(page, ['g4'])
    ok(h.g4 > 0, 'following a link to a block inside the folded section unfolds it', h)
  }

  console.log('6. a toggle heading: ⌘⏎ and its twist are the author\'s fold — one commit each')
  {
    await caretIn(page, 'h-risk')
    await page.keyboard.press('ControlOrMeta+Enter')
    await page.waitForTimeout(150)
    let h = await heights(page, ['k1'])
    const open = await page.evaluate(() => window.bento.doc.pages[0].blocks.find((b) => b.id === 'h-risk').open)
    ok(h.k1 > 0 && open === true, '⌘⏎ in a shut toggle heading opens it, in the document', { h, open })
    ok(await dirty(page), 'which is an edit (unsaved)')
    await page.keyboard.press('ControlOrMeta+z')
    await page.waitForTimeout(150)
    h = await heights(page, ['k1'])
    const back = await page.evaluate(() => window.bento.doc.pages[0].blocks.find((b) => b.id === 'h-risk').open)
    ok(h.k1 === 0 && back === false, 'one ⌘Z shuts it again', { h, back })
    await clickCenter(page, '.sp-main [data-block-id="h-roll"] > .sp-twist')
    await page.waitForTimeout(150)
    h = await heights(page, ['r1', 'h-roll'])
    ok(h.r1 === 0 && h['h-roll'] > 0, 'clicking an open toggle heading\'s twist shuts it', h)
    await clickCenter(page, '.sp-main [data-block-id="h-roll"] > .sp-twist')
    await page.waitForTimeout(150)
  }

  console.log('7. `> ` then `## ` makes a toggle heading')
  {
    await caretIn(page, 'a1')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(150)
    await page.keyboard.type('> ')
    await page.waitForTimeout(150)
    await page.keyboard.type('## ')
    await page.waitForTimeout(150)
    await page.keyboard.type('Typed fold')
    await page.waitForTimeout(150)
    const made = await page.evaluate(() => {
      const bs = window.bento.doc.pages[0].blocks
      const b = bs[bs.length - 1]
      const el = document.querySelector(`.sp-main [data-block-id="${b.id}"]`)
      return { type: b.type, toggle: b.toggle, open: b.open, text: el?.textContent?.replace('▸', '').trim(), twist: !!el?.querySelector('.sp-twist'), tag: el?.tagName }
    })
    ok(made.type === 'h2' && made.toggle === true && made.open === true && made.twist && made.tag === 'H2' && made.text === 'Typed fold',
      'an empty line, `> `, `## `, words: an open toggle h2 with a twist', made)
    await page.keyboard.press('Enter')
    await page.keyboard.type('inside')
    await page.waitForTimeout(150)
    const kid = await page.evaluate(() => {
      const bs = window.bento.doc.pages[0].blocks
      return { parentType: bs.find((b) => b.id === bs[bs.length - 1].parent)?.type, html: bs[bs.length - 1].html }
    })
    ok(kid.parentType === 'h2' && /inside/.test(kid.html), '⏎ in an open toggle heading puts the next line inside it', kid)
  }

  console.log('8. Fold all / Unfold all')
  {
    const row = page.locator('.sp-side .sp-treelink').first()
    const box = await row.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForTimeout(150)
    await clickCenter(page, '.sp-side .sp-rowmore')
    await page.waitForTimeout(200)
    const labels = await page.evaluate(() => [...document.querySelectorAll('.bkm-item')].map((i) => i.textContent.trim()))
    ok(labels.some((l) => l.startsWith('Fold all sections')) && labels.some((l) => l.startsWith('Unfold all sections')),
      'the page menu offers Fold all sections and Unfold all sections', labels)
    await clickCenter(page, '.bkm-item >> text=/^Fold all sections/')
    await page.waitForTimeout(200)
    let h = await heights(page, [...GOALS, 'a1', 'h-goals', 'h-after', 'h-roll', 'r1'])
    ok(gone(h, [...GOALS, 'a1']) && shown(h, ['h-goals', 'h-after', 'h-roll', 'r1']),
      'every ordinary section folds; the toggle headings keep the state their author saved', h)
    await clickCenter(page, '.sp-side .sp-rowmore')
    await page.waitForTimeout(200)
    await clickCenter(page, '.bkm-item >> text=/^Unfold all sections/')
    await page.waitForTimeout(200)
    h = await heights(page, [...GOALS, 'a1'])
    ok(shown(h, [...GOALS, 'a1']), 'Unfold all opens them again', h)
  }

  console.log('9. the reading view folds too')
  {
    const eye = await page.getByRole('button', { name: 'Reading view' }).first().boundingBox()
    await page.mouse.click(eye.x + eye.width / 2, eye.y + eye.height / 2)
    await page.waitForTimeout(300)
    const reading = await page.evaluate(() => document.querySelector('.sp-app')?.classList.contains('sp-reading'))
    ok(!!reading, 'in the reading view')
    const g = await page.locator('.sp-main [data-block-id="h-goals"]').boundingBox()
    await page.mouse.move(g.x + 30, g.y + g.height / 2)
    await page.waitForTimeout(250)
    await clickCenter(page, '.sp-main [data-block-id="h-goals"] > .sp-fold')
    await page.waitForTimeout(150)
    const h = await heights(page, GOALS)
    ok(gone(h, GOALS), 'the chevron folds a section in the reading view as well', h)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(200)
  }

  console.log('9b. backspace into a folded section opens it rather than typing into the invisible')
  {
    ok(gone(await heights(page, GOALS), GOALS), 'back in the editor, the section folded in the reading view is still folded')
    await caretIn(page, 'h-roll')
    await page.keyboard.press('Home')
    await page.keyboard.press('Backspace')
    await page.waitForTimeout(250)
    const h = await heights(page, ['g4'])
    const g4 = await page.evaluate(() => window.bento.doc.pages[0].blocks.find((b) => b.id === 'g4').html)
    ok(h.g4 > 0 && /Rollout/.test(g4), 'the heading merges into the last block of the section, and that section opens to show it', { h, g4 })
    await page.keyboard.press('ControlOrMeta+z')
    await page.waitForTimeout(200)
  }

  console.log('9c. ⏎ at the end of a folded heading: the line is under it, and visible')
  {
    await caretIn(page, 'h-goals')
    if (!gone(await heights(page, GOALS), GOALS)) await page.keyboard.press('ControlOrMeta+Enter')
    await page.waitForTimeout(150)
    ok(gone(await heights(page, GOALS), GOALS), 'the Goals section is folded')
    await caretIn(page, 'h-goals')
    await page.waitForTimeout(150)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(150)
    await page.keyboard.type('Right under the heading')
    await page.waitForTimeout(250)
    const made = await page.evaluate(() => {
      const bs = window.bento.doc.pages[0].blocks
      const i = bs.findIndex((b) => /Right under/.test(b.html))
      const el = i < 0 ? null : document.querySelector(`.sp-main [data-block-id="${bs[i].id}"]`)
      return { i, after: bs[i - 1]?.id, h: el ? Math.round(el.getBoundingClientRect().height) : -1, focus: document.activeElement?.dataset?.edit === bs[i]?.id }
    })
    ok(made.i > 0 && made.after === 'h-goals' && made.h > 0 && made.focus,
      'the typed line is the block after the heading, has a box and holds the caret', made)
    ok(shown(await heights(page, GOALS), GOALS), 'and the section it landed in is open again', await heights(page, GOALS))
    const left = await page.evaluate(() => localStorage.getItem('bento-sp-folds:rig-toggle-headings'))
    ok(!/h-goals/.test(left ?? ''), `the reader's stored fold is gone with it (${left})`)
  }

  console.log('9d. ⏎ at the start of a toggle heading opens a line above it')
  {
    const before = await page.evaluate(() => window.bento.doc.pages[0].blocks.findIndex((b) => b.id === 'h-roll'))
    await caretIn(page, 'h-roll')
    await page.keyboard.press('Home')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(250)
    const r = await page.evaluate(() => {
      const bs = window.bento.doc.pages[0].blocks
      const i = bs.findIndex((b) => b.id === 'h-roll')
      return { i, html: bs[i].html, prev: bs[i - 1]?.html, prevParent: bs[i - 1]?.parent ?? null, kid: bs[i + 1]?.id,
        focus: document.activeElement?.dataset?.edit }
    })
    ok(r.i === before + 1 && r.html === 'Rollout' && r.prev === '' && r.prevParent === null && r.kid === 'r1',
      'an empty line above; the heading keeps its words and its body', r)
    ok(r.focus === 'h-roll', `the caret stays in the heading (${r.focus})`)
    await page.keyboard.press('ControlOrMeta+z')
    await page.waitForTimeout(200)
    const n = await page.evaluate(() => window.bento.doc.pages[0].blocks.findIndex((b) => b.id === 'h-roll'))
    ok(n === before, 'and one ⌘Z takes the line away')
  }

  console.log('9e. a folded section prints, in its own layout')
  {
    const row = (page) => page.evaluate(() => {
      const el = document.querySelector('.sp-main [data-block-id="td"]')
      const box = el.querySelector('.sp-check').getBoundingClientRect()
      const txt = el.querySelector('[data-edit]').getBoundingClientRect()
      return { h: Math.round(el.getBoundingClientRect().height), sameRow: Math.abs(box.top - txt.top) < txt.height / 2 && box.right <= txt.left }
    })
    await page.emulateMedia({ media: 'print' })
    const open = await row(page)
    await page.emulateMedia({ media: 'screen' })
    await caretIn(page, 'h-after')
    await page.keyboard.press('ControlOrMeta+Enter')
    await page.waitForTimeout(150)
    ok(gone(await heights(page, ['td', 'a1']), ['td', 'a1']), 'on screen the Afterwards section is folded')
    await page.emulateMedia({ media: 'print' })
    const folded = await row(page)
    await page.emulateMedia({ media: 'screen' })
    ok(folded.h > 0 && folded.sameRow && folded.h === open.h,
      'printed, the folded to-do is there with its box beside its words, exactly as unfolded', { open, folded })
    await caretIn(page, 'h-after')
    await page.keyboard.press('ControlOrMeta+Enter')
    await page.waitForTimeout(150)
  }

  console.log('10. what an older build draws: the same blocks without `toggle`')
  {
    const json = await page.evaluate((blocks) => {
      const d = structuredClone(window.bento.doc)
      d.pages[0].blocks = blocks.map((b) => { const x = { ...b }; delete x.toggle; return x })
      return JSON.stringify(d)
    }, BLOCKS)
    await page.evaluate(() => localStorage.removeItem('bento-sp-folds:rig-toggle-headings'))
    ok(await page.evaluate((j) => window.bento.loadDoc(j), json), 'loaded')
    await page.waitForTimeout(300)
    const h = await heights(page, ['h-roll', 'r1', 'h-risk', 'k1'])
    const flat = await page.evaluate(() => ['r1', 'k1'].every((id) => !document.querySelector(`.sp-main [data-block-id="${id}"]`).closest('.sp-th-body, .sp-toggle-body')))
    ok(shown(h, ['h-roll', 'r1', 'h-risk', 'k1']) && flat, 'every child is drawn, at the top level, after a plain heading — nothing is lost', h)
  }

  console.log('11. a toggle heading card on a canvas')
  {
    const json = await page.evaluate(() => {
      const d = structuredClone(window.bento.doc)
      d.pages[0].blocks = [
        { id: 'cv', type: 'canvas', html: 'Board' },
        { id: 'cc1', type: 'p', html: 'A card', parent: 'cv' },
        { id: 'cth', type: 'h2', html: 'A folding card', parent: 'cv', toggle: true, open: true },
        { id: 'ck', type: 'p', html: 'inside the folding card', parent: 'cth' },
        { id: 'chd', type: 'h3', html: 'A heading card', parent: 'cv' },
        { id: 'cc2', type: 'p', html: 'Another card', parent: 'cv' },
        { id: 'co', type: 'callout', html: 'A callout', tone: 'note' },
        { id: 'coh', type: 'h3', html: 'A heading in a callout', parent: 'co' },
        { id: 'cop', type: 'p', html: 'Its section', parent: 'co' },
      ]
      return JSON.stringify(d)
    })
    ok(await page.evaluate((j) => window.bento.loadDoc(j), json), 'loaded')
    await page.waitForTimeout(300)
    const r = await page.evaluate(() => {
      const box = (id) => document.querySelector(`.sp-main [data-block-id="${id}"]`).getBoundingClientRect()
      const card = box('cth'), kid = box('ck')
      return { inside: kid.height > 0 && kid.top >= card.top && kid.bottom <= card.bottom + 1 && kid.left >= card.left && kid.right <= card.right + 1,
        chevrons: document.querySelectorAll('.sp-main .sp-fold').length }
    })
    ok(r.inside, 'the body is drawn inside its card', r)
    ok(r.chevrons === 1, 'a heading card has no section to fold (the other cards are not its section) — only the callout\'s heading has a chevron', r)
    // the callout's heading: its chevron sits outside the callout's box,
    // between the grip and the border, not across the border
    const g = await page.locator('.sp-main [data-block-id="coh"]').boundingBox()
    await page.mouse.move(g.x + 30, g.y + g.height / 2)
    await page.waitForTimeout(250)
    const c = await page.evaluate(() => {
      const box = (sel) => document.querySelector(sel).getBoundingClientRect()
      const ch = box('.sp-main [data-block-id="coh"] > .sp-fold svg'), co = box('.sp-main [data-block-id="co"]')
      const grip = [...document.querySelectorAll('.sp-main [data-block-id="coh"] > .sp-gutter > *')].map((x) => x.getBoundingClientRect().right)
      return { chevron: [Math.round(ch.left), Math.round(ch.right)], callout: Math.round(co.left), grip: Math.round(Math.max(...grip)),
        op: Number(getComputedStyle(document.querySelector('.sp-main [data-block-id="coh"] > .sp-fold')).opacity) }
    })
    ok(c.op > 0.9 && c.chevron[1] <= c.callout && c.chevron[0] >= c.grip, 'in a callout the chevron sits between the grip and the callout\'s border', c)
  }

  ok(errors.length === 0, 'no runtime errors', errors)
  await context.close()
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}

console.log(`\n${checks} checks, ${failures} failed`)
if (failures) process.exit(1)
