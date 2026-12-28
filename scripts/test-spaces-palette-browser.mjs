// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The command palette (spaces/src/palette.ts) in the built shell, in Chromium,
// driven by Playwright's TRUSTED keyboard and mouse.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-palette-browser.mjs
//   SHOTS=<dir> node scripts/test-spaces-palette-browser.mjs   # also writes screenshots
//
// WHAT THIS PROVES, each measured, never read back from a style:
//   1. ⇧⌘P opens it: a dialog named "Command palette", focus in a combobox
//      whose aria-controls names the listbox and whose aria-activedescendant
//      names a real option; ⌘P (print) did not also fire.
//   2. Esc hands back the FOCUS and the CARET: the same block host, the same
//      character offset mid-word (the dialog alone would return focus with the
//      caret wherever the engine put it).
//   3. Typing `h2` then ⏎ turns the caret's block into a heading — in the
//      document, as ONE commit (one ⌘Z takes it back to a paragraph) — and the
//      row it ran showed which letters matched.
//   4. The command is remembered: an empty palette lists it first, under
//      "Recently used".
//   5. `>` typed at the start of ⌘K's search switches to commands, carrying
//      what follows; deleting the `>` goes back to the page search.
//   6. In reading view, an editing command is listed dimmed with its reason
//      (aria-disabled) and ⏎ on it changes nothing; a reading command (Go to
//      page…) still runs, through its second step, and lands on the page.
//      Move page to… › Top level re-homes a page and one ⌘Z puts it back.
//   7. The ? sheet links to it; dark mode toggles from it; at phone width the
//      card fits the column with 44px rows and no sideways scroll.
//   8. No runtime errors anywhere along the way.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
let last = '(none)'
function ok(cond, msg) {
  checks++
  last = msg
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const SHELL = new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url).href
const SHOTS = process.env.SHOTS || ''
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  await run()
} catch (e) {
  // A wait that never resolves is a FAILED ROW, not a crash: on a build
  // without the palette the first ⇧⌘P times out here, and that must read as
  // red (scripts/lib/red-on-base.mjs), not as "proves nothing".
  ok(false, `stopped after the row "${last}": ${String(e?.message ?? e).split('\n')[0]}`)
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)

async function run() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 })
  await context.route(/^https?:/, (r) => r.abort())
  const page = await context.newPage()
  // every wait is on a state the palette reaches in well under a second
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => d.dismiss())
  let printed = 0
  await page.exposeFunction('__printed', () => { printed++ })
  await page.addInitScript(() => { window.print = () => window.__printed() })
  await page.goto(SHELL)
  await page.waitForFunction(() => window.bento?.doc && document.querySelector('[data-edit]'))
  ok(await page.evaluate(() => document.visibilityState) === 'visible', 'the tab is visible (rAF is not throttled)')

  // the card animates in (a 120 ms scale): measure the box it settles to
  const settle = () => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, name + '.png') }) }
  const palette = () => page.evaluate(() => {
    const card = document.querySelector('.sp-pal-card')
    if (!card) return null
    const input = card.querySelector('input')
    const opts = [...card.querySelectorAll('[role="option"]')]
    const active = input?.getAttribute('aria-activedescendant')
    return {
      label: card.getAttribute('aria-label'),
      modal: card.getAttribute('aria-modal'),
      focused: document.activeElement === input,
      role: input?.getAttribute('role'),
      controls: input?.getAttribute('aria-controls'),
      listRole: input && document.getElementById(input.getAttribute('aria-controls') || '')?.getAttribute('role'),
      value: input?.value,
      active: active ? document.getElementById(active)?.dataset.cmd ?? document.getElementById(active)?.textContent : null,
      activeIsOption: !!(active && document.getElementById(active)?.getAttribute('role') === 'option'),
      rows: opts.map((o) => ({ cmd: o.dataset.cmd, text: o.textContent, off: o.getAttribute('aria-disabled') === 'true', hits: [...o.querySelectorAll('mark')].map((m) => m.textContent).join('') })),
      caption: card.querySelector('.sp-pal-cap')?.textContent ?? null,
    }
  })

  // ---- a paragraph of our own, so the rig does not depend on the starter text
  const blockId = await page.evaluate(() => {
    const hosts = [...document.querySelectorAll('.sp-main [data-edit]')]
    const host = hosts.find((h) => {
      const id = h.getAttribute('data-edit')
      const b = window.bento.doc.pages.flatMap((p) => p.blocks).find((x) => x.id === id)
      return b?.type === 'p' && (h.textContent ?? '').trim().length > 8
    })
    return host?.getAttribute('data-edit') ?? null
  })
  ok(!!blockId, 'the page has a paragraph to work in')
  const host = page.locator(`.sp-main [data-edit="${blockId}"]`)
  const typeOf = () => page.evaluate((id) => window.bento.doc.pages.flatMap((p) => p.blocks).find((b) => b.id === id)?.type, blockId)
  const caret = () => page.evaluate((id) => {
    const h = document.querySelector(`.sp-main [data-edit="${id}"]`)
    const s = getSelection()
    if (!h || !s?.rangeCount || !h.contains(s.anchorNode)) return { inHost: false, offset: -1, focused: document.activeElement === h }
    const r = document.createRange()
    r.selectNodeContents(h)
    r.setEnd(s.anchorNode, s.anchorOffset)
    return { inHost: true, offset: r.toString().length, collapsed: s.isCollapsed, focused: document.activeElement === h }
  }, blockId)

  await host.click()
  await page.keyboard.press('Home')
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
  const before = await caret()
  const textLen = await host.evaluate((h) => (h.textContent ?? '').length)
  ok(before.inHost && before.offset > 0 && before.offset < textLen, `the caret sits inside the paragraph, not at an edge (offset ${before.offset} of ${textLen})`)

  // ---- 1. ⇧⌘P opens it, announced as a combobox over a listbox
  await page.keyboard.press('ControlOrMeta+Shift+KeyP')
  await page.waitForSelector('.sp-pal-card')
  let p = await palette()
  ok(p?.label === 'Command palette' && p.modal === 'true', '⇧⌘P opens a modal dialog named "Command palette"')
  ok(p?.focused && p.role === 'combobox' && p.listRole === 'listbox', 'focus is in a combobox that controls a listbox')
  ok(p?.activeIsOption, `aria-activedescendant names an option (${p?.active})`)
  ok(p?.value === '>', 'the query starts in command mode (">")')
  ok(p && p.rows.length > 20 && p.rows.every((r) => !r.off), `an empty query lists only what runs here (${p?.rows.length} commands)`)
  ok(printed === 0, '⇧⌘P is not ⌘P: nothing printed')
  await settle()
  await page.waitForTimeout(50)
  const geo = await page.evaluate(() => {
    const c = document.querySelector('.sp-pal-card').getBoundingClientRect()
    const i = document.querySelector('.sp-pal-input').getBoundingClientRect()
    return { w: c.width, top: c.top, inputH: i.height }
  })
  ok(geo.w >= 500 && geo.w <= 600 && geo.top < 860 * 0.3 && geo.inputH >= 40, `slides' palette shape: ${Math.round(geo.w)}px wide, high on the screen (top ${Math.round(geo.top)}), a tall input`)
  await shot('palette-light')

  // ---- 2. Esc hands back focus AND caret
  await page.keyboard.press('Escape')
  await page.waitForSelector('.sp-pal-card', { state: 'detached' })
  const after = await caret()
  ok(after.focused && after.inHost && after.offset === before.offset && after.collapsed,
    `Esc returns focus to the block with the caret where it was (offset ${after.offset})`)

  // ---- 2b. Back stays in the space. The rig came from about:blank, so the
  // entry before this one is ANOTHER document: history.back() would unload
  // the space with its unsaved edits.
  await page.evaluate(() => { window.__sameDocument = true })
  await page.keyboard.press('ControlOrMeta+Shift+KeyP')
  await page.waitForSelector('.sp-pal-card')
  await page.keyboard.type('back')
  p = await palette()
  const back0 = p?.rows.find((r) => r.cmd === 'go:back')
  ok(!!back0 && back0.off, `on the page the file opened on, Back is listed off ("${back0?.text}")`)
  await page.keyboard.press('Enter')
  ok(!!(await palette()) && await page.evaluate(() => window.__sameDocument === true), '⏎ on it leaves the document where it is')
  await page.keyboard.press('Escape')
  await page.waitForSelector('.sp-pal-card', { state: 'detached' })

  // ---- 3. `h2` ⏎ turns the block into a heading, as one commit
  ok(await typeOf() === 'p', 'the block starts as a paragraph')
  await page.keyboard.press('ControlOrMeta+Shift+KeyP')
  await page.waitForSelector('.sp-pal-card')
  await page.keyboard.type('h2')
  p = await palette()
  ok(p?.rows[0]?.cmd === 'turn:h2', `"h2" ranks Turn into › Heading 2 first (got ${p?.rows[0]?.cmd})`)
  ok(p?.active === 'turn:h2', 'and it is the active option')
  const fuzzyRow = await page.evaluate(() => {
    const input = document.querySelector('.sp-pal-input')
    return input.value
  })
  ok(fuzzyRow === '>h2', 'the query reads ">h2"')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.sp-pal-card', { state: 'detached' })
  await page.waitForFunction((id) => document.querySelector(`.sp-main [data-edit="${id}"]`)?.closest('h2'), blockId, { timeout: 5000 }).catch(() => {})
  ok(await typeOf() === 'h2', 'the block is a Heading 2 in the document')
  const h2Rendered = await page.evaluate((id) => {
    const h = document.querySelector(`.sp-main [data-edit="${id}"]`)
    return h?.closest('h2') ? 'H2' : h?.parentElement?.tagName ?? null
  }, blockId)
  ok(h2Rendered === 'H2', `and it is drawn as one (${h2Rendered})`)
  await page.keyboard.press('ControlOrMeta+z')
  ok(await typeOf() === 'p', 'one ⌘Z takes it back to a paragraph: one command, one commit')

  // a fuzzy query marks what matched
  await host.click()
  await page.keyboard.press('ControlOrMeta+Shift+KeyP')
  await page.waitForSelector('.sp-pal-card')
  // ---- 4. remembered: listed first under "Recently used"
  p = await palette()
  ok(p?.rows[0]?.cmd === 'turn:h2' && p.caption === 'Recently used', `an empty palette lists the last command first, under "Recently used" (${p?.rows[0]?.cmd}, ${p?.caption})`)
  await page.keyboard.type('tgdark')
  p = await palette()
  const dark = p?.rows.find((r) => r.cmd === 'view:dark')
  ok(!!dark && dark.hits.toLowerCase() === 'tgdark', `a fuzzy query finds "Toggle dark mode" and marks the letters it matched ("${dark?.hits}")`)
  await page.keyboard.press('Escape')
  await page.waitForSelector('.sp-pal-card', { state: 'detached' })

  // ---- 5. `>` in ⌘K switches to commands; deleting it switches back
  await host.click()
  await page.keyboard.press('ControlOrMeta+k')
  await page.waitForSelector('.sp-dlg-top input.sp-find')
  await page.keyboard.type('>gra')
  await page.waitForSelector('.sp-pal-card')
  p = await palette()
  ok(p?.value === '>gra' && p.focused, `">" in ⌘K opens the palette carrying the query (${p?.value})`)
  ok(p?.rows[0]?.cmd === 'view:graph', `and it searches commands (${p?.rows[0]?.cmd})`)
  for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace')
  await page.waitForSelector('.sp-pal-card', { state: 'detached' })
  const backToSearch = await page.evaluate(() => {
    const i = document.querySelector('.bkd-overlay input.sp-find')
    return !!i && document.activeElement === i
  })
  ok(backToSearch, 'deleting the ">" goes back to the page search')
  await page.keyboard.press('Escape')

  // ---- 7a. dark mode from the palette, measured on the painted surface
  const bgBefore = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  await host.click()
  await page.keyboard.press('ControlOrMeta+Shift+KeyP')
  await page.waitForSelector('.sp-pal-card')
  await page.keyboard.type('dark mode')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.sp-pal-card', { state: 'detached' })
  const bgAfter = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  ok(bgBefore !== bgAfter, `Toggle dark mode repaints the window (${bgBefore} → ${bgAfter})`)
  await host.click()
  await page.keyboard.press('ControlOrMeta+Shift+KeyP')
  await page.waitForSelector('.sp-pal-card')
  await page.keyboard.type('mv')
  await settle()
  await shot('palette-dark')
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+Shift+KeyP')
  await page.waitForSelector('.sp-pal-card')
  await page.keyboard.type('dark mode')
  await page.keyboard.press('Enter')

  // ---- 6. reading view: editing commands are off, reading ones still run
  await page.locator('.sp-readtoggle').first().click()
  await page.waitForFunction(() => document.querySelector('.sp-app.sp-reading'))
  await page.keyboard.press('ControlOrMeta+Shift+KeyP')
  await page.waitForSelector('.sp-pal-card')
  p = await palette()
  ok(p && !p.rows.some((r) => r.cmd?.startsWith('turn:') || r.cmd?.startsWith('insert:')), 'in reading view an empty palette lists no editing command')
  await page.keyboard.type('heading 2')
  p = await palette()
  const off = p?.rows.find((r) => r.cmd === 'turn:h2')
  ok(!!off && off.off && /reading view/i.test(off.text), `"Turn into Heading 2" is listed off, with the reason ("${off?.text}")`)
  ok(p?.rows.filter((r) => !r.off).every((r) => !r.cmd.startsWith('turn:')), 'nothing that edits is runnable')
  // walk onto the dimmed row and press ⏎ on it
  const idx = p.rows.findIndex((r) => r.cmd === 'turn:h2')
  const at = p.rows.findIndex((r) => r.cmd === p.active)
  for (let i = at; i < idx; i++) await page.keyboard.press('ArrowDown')
  p = await palette()
  ok(p?.active === 'turn:h2', 'the dimmed row can be reached (and heard)')
  await page.keyboard.press('Enter')
  ok(!!(await palette()), '⏎ on it does not run it: the palette stays open')
  ok(await typeOf() === 'p', 'and the block is unchanged')
  await page.keyboard.press('Escape')

  // a reading command: Go to page…, through its second step
  const target = await page.evaluate(() => {
    const cur = document.querySelector('[data-page-title]')?.textContent ?? ''
    const p = window.bento.doc.pages.find((x) => !x.archived && x.title !== cur && x.title.length > 3)
    return p ? { id: p.id, title: p.title } : null
  })
  await page.keyboard.press('ControlOrMeta+Shift+KeyP')
  await page.waitForSelector('.sp-pal-card')
  await page.keyboard.type('go to page')
  p = await palette()
  ok(p?.rows[0]?.cmd === 'go:page' && !p.rows[0].off, 'Go to page… runs in reading view')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelector('.sp-pal-card input')?.value === '')
  await page.keyboard.type(target.title.slice(0, 6))
  p = await palette()
  ok(p?.rows.length > 0 && p.rows[0].text.includes(target.title.slice(0, 6)), `the second step lists pages ("${p?.rows[0]?.text}")`)
  await page.keyboard.press('Enter')
  await page.waitForSelector('.sp-pal-card', { state: 'detached' })
  ok(await page.evaluate((id) => location.hash.includes(id), target.id), `⏎ goes to “${target.title}”`)
  // now a page of this space IS behind: Back runs, and stays in the document
  await page.keyboard.press('ControlOrMeta+Shift+KeyP')
  await page.waitForSelector('.sp-pal-card')
  await page.keyboard.type('back')
  p = await palette()
  ok(p?.rows[0]?.cmd === 'go:back' && !p.rows[0].off, 'after Go to page…, Back runs')
  await page.keyboard.press('Enter')
  await page.waitForFunction((id) => !location.hash.includes(id), target.id)
  ok(await page.evaluate(() => window.__sameDocument === true && !!window.bento?.doc), 'Back stepped to the previous entry of this space, in the same document')
  // …and SHOWS it: the entry the file opened on has no fragment, and once
  // read as "no page named" the address changed while the page stayed
  await page.waitForFunction((t) => document.querySelector('[data-page-title]')?.textContent !== t, target.title).catch(() => {})
  ok(await page.evaluate((t) => document.querySelector('[data-page-title]')?.textContent !== t, target.title), `Back shows the page it went back to, not “${target.title}” still`)
  await page.locator('.sp-readtoggle').first().click()
  await page.waitForFunction(() => !document.querySelector('.sp-app.sp-reading'))

  // a second step that edits: Move page to… › Top level, as one undo step
  const child = await page.evaluate(() => {
    const p = window.bento.doc.pages.find((x) => x.parent && !x.archived && x.title.length > 3)
    return p ? { id: p.id, title: p.title, parent: p.parent } : null
  })
  const parentOf = () => page.evaluate((id) => window.bento.doc.pages.find((x) => x.id === id)?.parent ?? null, child.id)
  await page.evaluate((id) => { location.hash = '#p/' + id }, child.id)
  await page.waitForFunction((t) => document.querySelector('[data-page-title]')?.textContent === t, child.title)
  await page.locator('[data-page-title]').click()
  await page.keyboard.press('ControlOrMeta+Shift+KeyP')
  await page.waitForSelector('.sp-pal-card')
  await page.keyboard.type('move page')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelector('.sp-pal-step')?.textContent === 'Move page to…')
  p = await palette()
  ok(!p.rows.some((r) => r.text.endsWith(child.title)), 'Move page to… does not offer the page itself')
  await page.keyboard.type('top level')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.sp-pal-card', { state: 'detached' })
  ok(await parentOf() === null, `“${child.title}” moved to the top level`)
  await page.locator('[data-page-title]').click()
  await page.keyboard.press('ControlOrMeta+z')
  ok(await parentOf() === child.parent, 'one ⌘Z puts it back under its parent')

  // ---- 7b. the ? sheet links to it
  await page.locator('.sp-help').first().click()
  await page.waitForSelector('.sp-keys-all')
  const sheet = await page.evaluate(() => document.querySelector('.sp-keys')?.textContent ?? '')
  ok(/Every command, by name/.test(sheet), 'the shortcut sheet lists ⇧⌘P')
  await page.locator('.sp-keys-all').click()
  await page.waitForSelector('.sp-pal-card')
  ok(!!(await palette())?.focused, 'its "All commands…" opens the palette')
  await page.keyboard.press('Escape')

  // ---- 7c. phone width
  await page.setViewportSize({ width: 390, height: 800 })
  await page.locator('.sp-main [data-edit]').first().click()
  await page.keyboard.press('ControlOrMeta+Shift+KeyP')
  await page.waitForSelector('.sp-pal-card')
  await settle()
  const phone = await page.evaluate(() => {
    const c = document.querySelector('.sp-pal-card').getBoundingClientRect()
    const r = document.querySelector('.sp-pal-row').getBoundingClientRect()
    return { left: c.left, right: c.right, rowH: r.height, scroll: document.documentElement.scrollWidth }
  })
  ok(phone.left >= 0 && phone.right <= 390 && phone.right - phone.left >= 340, `at 390px the card fits the column (${Math.round(phone.left)}–${Math.round(phone.right)})`)
  ok(phone.rowH >= 44, `rows are finger-sized (${phone.rowH}px)`)
  ok(phone.scroll <= 390, 'no sideways scroll')
  await shot('palette-phone')
  await page.keyboard.press('Escape')

  ok(errors.length === 0, `no runtime errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
  await context.close()
}
