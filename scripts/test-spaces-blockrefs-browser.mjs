// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces BLOCK REFERENCES in the built shell, in Chromium, with trusted
// input (Playwright's keyboard and mouse).
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-blockrefs-browser.mjs
//
// The pure half (href split, grouping, picker candidates, Markdown both ways)
// is scripts/test-spaces-blockrefs.ts. This is the half only a browser can
// show, and every claim is MEASURED rather than read back:
//   1. the block menu's "Copy link to block" (and ⌥⇧L) puts the in-space link
//      on the clipboard as html and the [[Page#^id]] wikilink as plain text;
//   2. pasting it with ⌘V into another page makes a LINK in the model;
//   3. clicking that link opens the target page with the target block inside
//      the viewport — getBoundingClientRect, after the scroll settles — and
//      flashed; a link to a deleted block opens the page and says so quietly;
//   4. the `[[` picker: `Alpha#^frid` lists the block, Enter links it;
//      `Alpha#Ri` lists the heading;
//   5. a one-block embed renders that block and its child, and nothing else,
//      and its header jumps to the source;
//   6. the target's count badge and the grouped backlinks panel are drawn, the
//      block's group listing as many places as the badge counts;
//   7. no page error anywhere, light and dark;
//   8. `/embed`, `Alpha#^nested`, ⏎ embeds that block from the keyboard alone;
//   9. on a phone the count stays on screen and the words stop short of it. Screenshots of both themes are
//      written beside the rig's temp folder for a person to look at.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg, detail) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}${detail ? `\n          ${detail}` : ''}`) } else console.log(`  ok    ${msg}`)
}

const SHELL = new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url).href
const shots = mkdtempSync(join(tmpdir(), 'sp-blockrefs-'))

const filler = (n, pre) => Array.from({ length: n }, (_, i) =>
  ({ id: `${pre}${i}`, type: 'p', html: `Filler ${i} — a line of words so the page is long enough to scroll.` }))
const DOC = {
  format: 'bento/spaces', version: 1, title: 'Refs', home: 'p-b',
  pages: [
    { id: 'p-a', title: 'Alpha', blocks: [
      { id: 'a-h', type: 'h2', html: 'Overview' },
      ...filler(40, 'fa'),
      { id: 'b-target', type: 'p', html: 'The decision: ship on <b>Friday</b>.' },
      { id: 'b-kid', type: 'bullet', html: 'with a nested reason', parent: 'b-target' },
      { id: 'a-risk', type: 'h2', html: 'Risks' },
      ...filler(30, 'fb'),
    ] },
    { id: 'p-b', title: 'Beta', blocks: [
      { id: 'b-p1', type: 'p', html: 'Paste here: ' },
      { id: 'b-emb', type: 'embed', page: 'p-a', block: 'b-target', html: '<a href="#p/p-a/b-target">The decision</a>' },
      { id: 'b-p2', type: 'p', html: 'and <a href="#p/p-a/gone">a gone one</a>' },
      { id: 'b-p3', type: 'p', html: 'Last line' },
    ] },
  ],
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  for (const theme of ['light', 'dark']) {
    console.log(`\n${theme} theme\n`)
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, colorScheme: theme })
    await ctx.addInitScript((th) => { try { localStorage.setItem('bento-theme', th) } catch {} }, theme)
    await ctx.route(/^https?:/, (r) => r.abort())
    const p = await ctx.newPage()
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(SHELL)
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-mark'))
    ok(await p.evaluate((j) => window.bento.loadDoc(j), JSON.stringify(DOC)), 'the fixture space loads')
    ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the tab is visible (a hidden tab throttles every frame)')
    const MOD = await p.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform)) ? 'Meta' : 'Control'
    const go = async (id) => { await p.evaluate((id) => { location.hash = `#p/${id}` }, id); await p.waitForTimeout(150) }
    const hostOf = (id) => `[data-block-id="${id}"] [data-edit="${id}"]`
    /** Where a block sits in the viewport, once the smooth scroll has stopped. */
    const settle = async (sel) => {
      let last = null
      for (let i = 0; i < 40; i++) {
        const r = await p.evaluate((s) => { const n = document.querySelector(s); if (!n) return null; const b = n.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, vh: innerHeight } }, sel)
        if (r && last && Math.abs(r.top - last.top) < 0.5) return r
        last = r
        await p.waitForTimeout(50)
      }
      return last
    }

    // ---- 6. the badge and the panel, before anything is touched -----------
    await go('p-a')
    const badge = await p.evaluate(() => {
      const m = document.querySelector('[data-block-id="b-target"] > .sp-ref-mark')
      if (!m) return null
      const r = m.getBoundingClientRect()
      const text = document.querySelector('[data-block-id="b-target"] [data-edit]').getBoundingClientRect()
      return { n: m.textContent.trim(), w: r.width, h: r.height, right: r.left >= text.right - 1, inModel: window.bento.doc.pages[0].blocks.find((b) => b.id === 'b-target').html.includes('sp-ref') }
    })
    ok(badge?.n === '1' && badge.w > 10 && badge.h > 10, 'the referenced block carries a count badge (1 place links to it)', JSON.stringify(badge))
    ok(badge?.right && !badge.inModel, '…drawn in the end margin, outside the text, and never into the model', JSON.stringify(badge))
    const panel = await p.evaluate(() => {
      const g = document.querySelector('.sp-backlinks .sp-backlink-group[data-target="b-target"]')
      const dead = document.querySelector('.sp-backlinks .sp-backlink-group[data-target="gone"] .sp-backlink-to.sp-dead')
      return { group: g?.querySelector('.sp-backlink-to')?.textContent, src: g?.querySelector('.sp-backlink-list a')?.textContent, dead: !!dead }
    })
    ok(panel.group?.includes('ship on Friday') && panel.src === 'Beta', 'the backlinks panel groups the reference under its target block', JSON.stringify(panel))
    ok(panel.dead, '…and names a reference to a deleted block as such', JSON.stringify(panel))

    // ---- 1. copy link to block, from the block menu ------------------------
    await p.evaluate(() => {
      window.__copied = null
      document.addEventListener('copy', (e) => { window.__copied = { plain: e.clipboardData.getData('text/plain'), html: e.clipboardData.getData('text/html') } })
    })
    await p.click(hostOf('b-target'))
    await p.keyboard.press(`${MOD}+/`)
    await p.waitForTimeout(150)
    const row = p.locator('.bkm-item', { hasText: 'Copy link to block' })
    ok(await row.count() === 1, 'the block menu offers "Copy link to block"')
    ok((await row.textContent()).includes('⌥⇧L'), '…with its key, ⌥⇧L')
    await row.click()
    await p.waitForTimeout(100)
    const copied = await p.evaluate(() => window.__copied)
    ok(copied?.plain === '[[Alpha#^b-target]]', 'plain text is the Obsidian wikilink', JSON.stringify(copied))
    ok(copied?.html === '<a href="#p/p-a/b-target">The decision: ship on Friday.</a>', 'html is the in-space link, in the block\'s words', JSON.stringify(copied))
    await p.evaluate(() => { window.__copied = null })
    await p.click(hostOf('a-risk'))
    await p.keyboard.press('Alt+Shift+L')
    await p.waitForTimeout(100)
    ok((await p.evaluate(() => window.__copied))?.plain === '[[Alpha#Risks]]', '⌥⇧L copies a heading as [[Page#Heading]]', JSON.stringify(await p.evaluate(() => window.__copied)))
    ok(!(await p.evaluate(() => window.bento.doc.pages[0].blocks.find((b) => b.id === 'a-risk').html)).includes('Ò'), '…and types nothing into the heading')

    // ---- 2. paste it into another page -----------------------------------
    // put the block link back on the clipboard, then paste with the real key
    await p.click(hostOf('b-target'))
    await p.keyboard.press('Alt+Shift+L')
    await go('p-b')
    await p.click(hostOf('b-p1'))
    await p.keyboard.press('End')
    await p.keyboard.press(`${MOD}+v`)
    await p.waitForTimeout(150)
    let pasted = await p.evaluate(() => window.bento.doc.pages[1].blocks[0].html)
    if (!pasted.includes('#p/')) {
      // A headless browser without a system clipboard delivers nothing on ⌘V;
      // the same handler is then driven with the copied text, which is what the
      // real paste would have carried. Recorded, not hidden.
      console.log('  note  no system clipboard here: pasting the copied text through a paste event')
      await p.evaluate(() => {
        const dt = new DataTransfer()
        dt.setData('text/plain', '[[Alpha#^b-target]]')
        document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
      })
      await p.waitForTimeout(100)
      pasted = await p.evaluate(() => window.bento.doc.pages[1].blocks[0].html)
    }
    ok(/Paste here:\s*(&nbsp;)?<a href="#p\/p-a\/b-target">The decision: ship on Friday\.<\/a>/.test(pasted), 'the pasted block link is a LINK in the model, in the block\'s words', pasted)
    await p.keyboard.press(`${MOD}+z`)
    await p.waitForTimeout(100)
    const undone = await p.evaluate(() => window.bento.doc.pages[1].blocks[0].html)
    ok(!undone.includes('b-target') && undone.startsWith('Paste here:'), 'one ⌘Z takes the pasted link away, and only it', undone)
    await p.keyboard.press(`${MOD}+Shift+z`)
    await p.waitForTimeout(100)

    // ---- 3. follow it -------------------------------------------------------
    await p.evaluate(() => window.scrollTo(0, 0))
    const link = p.locator('[data-block-id="b-p1"] a[href="#p/p-a/b-target"]')
    ok(await link.count() === 1, 'the link is on the page after redo')
    await link.click()
    await p.waitForTimeout(50)
    const at = await settle('[data-block-id="b-target"]')
    const page = await p.evaluate(() => document.querySelector('[data-page-title]')?.textContent)
    ok(page === 'Alpha', 'clicking it opens the target page', page)
    ok(at && at.top >= 0 && at.bottom <= at.vh, 'the target block is inside the viewport (getBoundingClientRect)', JSON.stringify(at))
    ok(at && Math.abs((at.top + at.bottom) / 2 - at.vh / 2) < at.vh * 0.3, '…near its middle, not merely at an edge', JSON.stringify(at))
    ok(await p.evaluate(() => document.querySelector('[data-block-id="b-target"]').classList.contains('sp-ref-flash')), '…and flashed')
    const flashBg = await p.evaluate(() => getComputedStyle(document.querySelector('[data-block-id="b-target"]')).backgroundColor)
    ok(flashBg !== 'rgba(0, 0, 0, 0)' && flashBg !== 'transparent', 'the flash is a visible accent fill, not a class with no paint', flashBg)
    await p.screenshot({ path: join(shots, `arrived-${theme}.png`) })

    // a link to a deleted block
    await go('p-b')
    await p.locator('[data-block-id="b-p2"] a').click()
    await p.waitForTimeout(150)
    const deadNav = await p.evaluate(() => ({ title: document.querySelector('[data-page-title]')?.textContent, status: document.querySelector('.sp-status')?.textContent }))
    ok(deadNav.title === 'Alpha' && /no longer/.test(deadNav.status ?? ''), 'a link to a deleted block opens its page and says so, quietly', JSON.stringify(deadNav))

    // ---- 4. the [[ picker ------------------------------------------------------
    await go('p-b')
    await p.click(hostOf('b-p3'))
    await p.keyboard.press('End')
    await p.keyboard.type(' [[')
    await p.waitForSelector('.sp-find')
    await p.keyboard.type('Alpha#^frid')
    await p.waitForTimeout(100)
    const rows = await p.evaluate(() => [...document.querySelectorAll('.sp-results .sp-result')].map((r) => r.textContent))
    ok(rows.length === 1 && rows[0].includes('ship on Friday') && rows[0].includes('Block on Alpha'), '[[Alpha#^frid lists that block, with where it lives', JSON.stringify(rows))
    ok(await p.evaluate(() => !!document.querySelector('.sp-ref-hint')), 'the picker says the # and #^ forms exist')
    await p.screenshot({ path: join(shots, `picker-${theme}.png`) })
    await p.keyboard.press('Enter')
    await p.waitForTimeout(150)
    const picked = await p.evaluate(() => window.bento.doc.pages[1].blocks[3].html)
    ok(/^Last line\s*<a href="#p\/p-a\/b-target">The decision: ship on Friday\.<\/a>/.test(picked), 'Enter links the block, and the [[ is gone', picked)

    await p.keyboard.type(' [[')
    await p.waitForSelector('.sp-find')
    await p.keyboard.type('Alpha#Ri')
    await p.waitForTimeout(100)
    const heads = await p.evaluate(() => [...document.querySelectorAll('.sp-results .sp-result')].map((r) => r.textContent))
    ok(heads.length === 1 && heads[0].includes('Risks') && heads[0].includes('Heading on Alpha'), '[[Alpha#Ri lists the heading', JSON.stringify(heads))
    await p.keyboard.press('Enter')
    await p.waitForTimeout(150)
    ok((await p.evaluate(() => window.bento.doc.pages[1].blocks[3].html)).includes('<a href="#p/p-a/a-risk">Alpha › Risks</a>'), '…and links it as Alpha › Risks')

    // ---- 5. the one-block embed -----------------------------------------------
    await go('p-b')
    await p.evaluate(() => window.scrollTo(0, 0))
    const emb = await p.evaluate(() => {
      const box = document.querySelector('[data-block-id="b-emb"] .sp-embed.sp-embed-one')
      if (!box) return null
      const body = box.querySelector('.sp-embed-body')
      return {
        text: body.textContent, head: box.querySelector('.sp-embed-src').getAttribute('href'),
        h: body.getBoundingClientRect().height, editable: !!body.querySelector('[contenteditable="true"]'),
        ids: body.querySelectorAll('[data-block-id]').length,
      }
    })
    ok(emb?.text.includes('ship on Friday') && emb.text.includes('nested reason') && !emb.text.includes('Filler'),
      'the embed shows that block and its child, and nothing else of the page', JSON.stringify(emb))
    ok(emb?.h > 30 && !emb.editable && emb.ids === 0, '…drawn (it has height), read-only, carrying no block ids', JSON.stringify(emb))
    await p.screenshot({ path: join(shots, `beta-${theme}.png`) })
    ok(emb?.head === '#p/p-a/b-target', 'its header links the block itself')
    await p.locator('[data-block-id="b-emb"] .sp-embed-src').click()
    const src = await settle('[data-block-id="b-target"]')
    ok(src && src.top >= 0 && src.bottom <= src.vh && await p.evaluate(() => document.querySelector('[data-page-title]')?.textContent) === 'Alpha',
      'the header jumps to the source, the block in view', JSON.stringify(src))

    // the panel and badge, for the eye
    await p.evaluate(() => document.querySelector('.sp-backlinks').scrollIntoView({ block: 'center' }))
    await p.waitForTimeout(100)
    await p.screenshot({ path: join(shots, `backlinks-${theme}.png`) })
    await p.evaluate(() => document.querySelector('[data-block-id="b-target"]').scrollIntoView({ block: 'center' }))
    await p.waitForTimeout(100)
    await p.locator('[data-block-id="b-target"] > .sp-ref-mark').click()
    await p.waitForTimeout(150)
    const pop = await p.evaluate(() => [...document.querySelectorAll('.sp-ref-pop .sp-result')].map((r) => r.textContent))
    ok(pop.length === 3 && pop.every((t) => t.startsWith('Beta')) && !pop.some((t) => t.includes('&nbsp;')),
      'the badge opens the list of places that link here — the paste, the embed and the picked link', JSON.stringify(pop))
    await p.screenshot({ path: join(shots, `badge-${theme}.png`) })
    await p.keyboard.press('Escape')
    await p.waitForTimeout(100)
    // the panel's group for the block lists every PLACE, as the badge counts them
    const groupRows = await p.evaluate(() => [...document.querySelectorAll('.sp-backlink-group[data-target="b-target"] .sp-backlink-list li')].map((li) => li.textContent))
    ok(groupRows.length === pop.length && groupRows.length === 3,
      'the panel\'s group for the block lists each referencing block — as many rows as the badge counts', JSON.stringify(groupRows))

    // ---- 8. the embed picker, from the keyboard alone -------------------------
    // (the header jump moved pages without touching the address, which still
    // reads #p/p-b — so step through Alpha for the hash to change at all)
    await go('p-a')
    await go('p-b')
    // on its first words: the middle of this line is now a link, which a click follows
    await p.click(hostOf('b-p3'), { position: { x: 4, y: 8 } })
    await p.keyboard.press('End')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(150)
    await p.keyboard.type('/')
    await p.waitForTimeout(150)
    await p.keyboard.type('embed')
    await p.waitForTimeout(150)
    await p.keyboard.press('Enter')
    await p.waitForSelector('.sp-find')
    await p.keyboard.type('Alpha#^nested')
    await p.waitForTimeout(100)
    await p.keyboard.press('Enter')
    await p.waitForTimeout(200)
    const made = await p.evaluate(() => window.bento.doc.pages[1].blocks.filter((b) => b.type === 'embed' && b.id !== 'b-emb'))
    ok(made.length === 1 && made[0].page === 'p-a' && made[0].block === 'b-kid',
      '/embed, Alpha#^nested, ⏎ — the keyboard alone embeds that one block', JSON.stringify(made))

    ok(errors.length === 0, 'no page error', errors.join(' | '))
    await ctx.close()
  }

  // ---- 9. a phone: no end margin, so the line gives way to the count ----------
  {
    console.log('\nphone width\n')
    const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 1 })
    await ctx.route(/^https?:/, (r) => r.abort())
    const p = await ctx.newPage()
    await p.goto(SHELL)
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-mark'))
    const long = { ...DOC, pages: [{ ...DOC.pages[0], blocks: DOC.pages[0].blocks.map((b) => b.id === 'b-target'
      // short words, so the first line runs right up to the column's edge
      // whatever the font: prose that happens to wrap early would prove nothing
      ? { ...b, html: `The decision: ${'go on '.repeat(30)}` } : b) }, DOC.pages[1]] }
    await p.evaluate((j) => window.bento.loadDoc(j), JSON.stringify(long))
    await p.evaluate(() => { location.hash = '#p/p-a' })
    await p.waitForTimeout(200)
    await p.evaluate(() => document.querySelector('[data-block-id="b-target"]').scrollIntoView({ block: 'center' }))
    const geo = await p.evaluate(() => {
      const m = document.querySelector('[data-block-id="b-target"] > .sp-ref-mark')?.getBoundingClientRect()
      const host = document.querySelector('[data-block-id="b-target"] > [data-edit]')
      if (!m || !host) return null
      // the right edge of the TEXT itself, line by line — not the host's box
      const r = document.createRange()
      r.selectNodeContents(host)
      const lines = [...r.getClientRects()].filter((q) => q.bottom > m.top && q.top < m.bottom)
      return { markLeft: m.left, markRight: m.right, vw: innerWidth, textRight: Math.max(0, ...lines.map((q) => q.right)) }
    })
    ok(geo && geo.markRight <= geo.vw && geo.textRight <= geo.markLeft + 0.5,
      'the count sits inside the screen and the words beside it stop short of it (getBoundingClientRect)', JSON.stringify(geo))
    await p.screenshot({ path: join(shots, 'phone.png') })
    await ctx.close()
  }
} finally {
  await browser.close()
}
console.log(`\nscreenshots: ${shots}`)
console.log(`${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
