// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// HYPERLINK typed into a spreadsheet cell of the built shell: the label is
// painted, a safe address opens (in a new tab, noopener + noreferrer) on the
// ↗ or a Ctrl/Cmd+click, and a javascript:, data: or other address NEVER
// becomes a link — it is plain text, it carries no href anywhere in the page,
// and clicking it in every way opens nothing.
//
//   npm run build:single --prefix dash && node scripts/test-dash-hyperlink-browser.mjs
//
// node scripts/test-dash-finance-date-fns.ts holds the full refusal table for
// `safeLink`; this proves the grid asks it, and nothing else, before opening.
// window.open is replaced by a recorder, so the rig needs no network and a
// refused address would show up as a recorded call rather than a navigation.
import { NO_NET } from './lib/dash-no-net.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href
const SHOTS = process.env.SHOT_DIR

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: NO_NET })
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await ctx.newPage()
  const errors = []
  const dialogs = []
  const requests = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss().catch(() => {}) })
  page.on('popup', (p) => requests.push(`popup ${p.url()}`))
  page.on('request', (r) => { if (!r.url().startsWith('file:') && !r.url().startsWith('data:')) requests.push(r.url()) })
  await page.goto(SHELL)
  await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
  await page.locator('.dx-tab[data-sheet="sheet-scratch"]').click()
  await page.waitForTimeout(300)
  // Record every window.open instead of letting it happen.
  await page.evaluate(() => {
    window.__opened = []
    window.open = (...a) => { window.__opened.push(a); return null }
  })
  const opened = () => page.evaluate(() => window.__opened.slice())
  const cellAt = (row, col) => page.locator(`.dg-row[data-row="${row}"] .dg-cell:not(.dg-gutter)`).nth(col)
  const textAt = (row, col) => cellAt(row, col).locator('.dg-v').evaluate((el) => el.textContent.trim())
  const isLink = (row, col) => cellAt(row, col).evaluate((el) => el.classList.contains('dg-link') && !!el.querySelector('.dg-linkgo'))

  // Column E (index 4), rows 13 down, are empty on the starter's Scratch sheet.
  const typed = [
    // [row, formula, label painted, may open]
    [12, '=HYPERLINK("https://example.com/report","Report")', 'Report', 'https://example.com/report'],
    [13, '=HYPERLINK("javascript:alert(document.domain)","Click me")', 'Click me', null],
    [14, '=HYPERLINK("data:text/html,<script>alert(1)</script>","Data")', 'Data', null],
    [15, '=HYPERLINK("JaVaScRiPt:alert(1)","Mixed case")', 'Mixed case', null],
    [16, '=HYPERLINK("vbscript:msgbox(1)")', 'vbscript:msgbox(1)', null],
    [17, '=HYPERLINK("mailto:team@example.com","Mail")', 'Mail', 'mailto:team@example.com'],
    [18, '=HYPERLINK("file:///etc/passwd","File")', 'File', null],
  ]
  for (const [row, f] of typed) {
    await cellAt(row, 4).click()
    await page.keyboard.type(f)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(60)
  }
  // An address read THROUGH A REFERENCE: D21 holds it as text, E21 links to it.
  await cellAt(20, 3).click()
  await page.keyboard.type('https://example.org/q')
  await page.keyboard.press('Enter')
  await cellAt(20, 4).click()
  await page.keyboard.type('=HYPERLINK(D21,"Via ref")')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  typed.push([20, '=HYPERLINK(D21,"Via ref")', 'Via ref', 'https://example.org/q'])

  ok(await page.locator('.dg-refuse-tip').count() === 0, 'every HYPERLINK formula is accepted at entry')
  for (const [row, f, label, to] of typed) {
    ok(await textAt(row, 4) === label, `${f} paints "${label}" (got "${await textAt(row, 4)}")`)
    ok(await isLink(row, 4) === (to !== null), `${to ? 'is' : 'is NOT'} styled as a link with a ↗: ${f}`)
  }

  // A LINK ON A CELL, whatever the cell says (Excel's): from a file, so any address may be in it.
  await page.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'sheet-scratch', cells: { G13: { v: 'Our site', link: 'https://example.com/cell' }, G14: { v: 'Not this', link: 'javascript:alert(1)' }, G15: { v: 5, link: 'mailto:cell@example.com' } } }))
  await page.waitForTimeout(200)
  ok(await isLink(12, 6) && await isLink(14, 6) && !await isLink(13, 6), 'a cell with a web or mail address on it is a link, one with a script is text')
  await cellAt(12, 6).locator('.dg-linkgo').click()
  ok((await opened()).at(-1)?.[0] === 'https://example.com/cell' && /noopener/.test((await opened()).at(-1)?.[2] ?? ''), 'and its arrow opens it')
  await cellAt(12, 6).click(); await page.keyboard.press('ControlOrMeta+c'); await cellAt(12, 7).click(); await page.keyboard.press('ControlOrMeta+v'); await page.waitForTimeout(200)
  ok(await isLink(12, 7), `a copy leads there too (${JSON.stringify(await page.evaluate(() => window.bento.doc.sheets.find((x) => x.id === 'sheet-scratch').cells.H13 ?? null))})`)
  await cellAt(12, 6).click(); await page.keyboard.type('New words'); await page.keyboard.press('Enter'); await page.waitForTimeout(150)
  ok(await isLink(12, 6) && await textAt(12, 6) === 'New words', 'typed over, it still does, as in Excel')
  await cellAt(12, 6).click({ button: 'right' }); await page.locator('.dx-pop [data-a="unlink"]').click(); await page.waitForTimeout(200)
  ok(!await isLink(12, 6) && await textAt(12, 6) === 'New words', 'Remove link leaves the words')
  await page.keyboard.press('ControlOrMeta+z'); await page.waitForTimeout(200)
  ok(await isLink(12, 6), 'and is one step to undo')
  await page.evaluate(() => { window.__opened = [] })

  // Nothing in the page carries any of these addresses as an attribute.
  const attrs = await page.evaluate(() => {
    const bad = []
    for (const el of document.querySelectorAll('*')) {
      for (const a of el.attributes) {
        if (/^(javascript|data:text|vbscript|file|mailto|https?:\/\/example)/i.test(a.value.trim())) bad.push(`${el.tagName}[${a.name}=${a.value}]`)
      }
    }
    return { bad, anchors: document.querySelectorAll('.dg-sizer a, .dg-sizer [href]').length }
  })
  ok(attrs.bad.length === 0, `no attribute anywhere holds a link address (${attrs.bad.join(', ') || 'none'})`)
  ok(attrs.anchors === 0, 'the grid contains no <a> and no href at all — the address is read back at click time')

  // Every way of clicking a refused cell opens nothing.
  for (const [row, f, , to] of typed) {
    if (to) continue
    await cellAt(row, 4).click({ modifiers: ['Control'] })
    await cellAt(row, 4).click({ modifiers: ['Meta'] })
    await cellAt(row, 4).click()
    await cellAt(row, 4).dblclick()
    await page.keyboard.press('Escape')
    ok((await opened()).length === 0, `Ctrl-, Cmd-, plain and double-click on ${f} open nothing`)
  }

  // A plain click on a good link SELECTS it, as in a spreadsheet.
  await cellAt(12, 4).click()
  ok((await opened()).length === 0, 'a plain click on a link cell selects it and opens nothing')
  // The ↗ opens it.
  await cellAt(12, 4).locator('.dg-linkgo').click()
  let o = await opened()
  ok(o.length === 1 && o[0][0] === 'https://example.com/report' && o[0][1] === '_blank' && o[0][2] === 'noopener,noreferrer',
    `the ↗ opens it in a new tab with noopener,noreferrer (${JSON.stringify(o)})`)
  // Ctrl+click opens it; Cmd+click opens the mailto.
  await cellAt(20, 4).click({ modifiers: ['Control'] })
  await cellAt(17, 4).click({ modifiers: ['Meta'] })
  o = await opened()
  ok(o.length === 3 && o[1][0] === 'https://example.org/q' && o[2][0] === 'mailto:team@example.com',
    `Ctrl+click follows the address read through a reference, Cmd+click the mailto (${JSON.stringify(o.slice(1))})`)

  // The ↗ is placed inside the cell, at its right edge — measured, not read back.
  const box = await cellAt(12, 4).boundingBox()
  const go = await cellAt(12, 4).locator('.dg-linkgo').boundingBox()
  ok(!!box && !!go && go.x >= box.x && go.x + go.width <= box.x + box.width + 0.5 && go.y >= box.y - 0.5 &&
    go.y + go.height <= box.y + box.height + 0.5, `the ↗ sits inside its cell (${JSON.stringify({ box, go })})`)

  // Only the label lives in the cell's value; the document stores the formula.
  const stored = await page.evaluate(() => window.bento.doc.sheets.find((x) => x.id === 'sheet-scratch').cells.E14)
  ok(stored?.f === '=HYPERLINK("javascript:alert(document.domain)","Click me")' && stored.v === undefined,
    `the document keeps the formula as typed and no computed address (${JSON.stringify(stored)})`)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/hyperlink.png` })

  ok(dialogs.length === 0, `no dialog ever opened (${dialogs.join(' | ') || 'none'})`)
  ok(requests.length === 0, `no request or popup left the page (${requests.join(' | ') || 'none'})`)
  ok(page.url() === SHELL, 'the page never navigated')
  ok(errors.length === 0, `no page errors (${errors.join(' | ') || 'none'})`)
} finally {
  await browser.close()
}
console.log(`\n${failures ? `${failures} FAILED` : `${checks}/${checks} checks passed`}`)
process.exit(failures ? 1 : 0)
