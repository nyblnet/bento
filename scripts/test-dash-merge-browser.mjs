// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// MERGED CELLS in the built shell: the merge paints as ONE cell spanning its
// rectangle (measured with getBoundingClientRect against the column headers
// and row numbers, never by reading back a style this code wrote), a click
// anywhere in it selects the whole merge, arrows step over it as Excel's do,
// typing edits the anchor, a formula reads a covered cell as empty, a merge
// whose anchor is scrolled off still paints, one ⌘Z takes it all back, Tab
// and Enter inside a selected range walk a merge as one stop and wrap, and a
// ⌘-click multiple selection is refused rather than merged as one box.
//
//   npm run build:single --prefix dash && node scripts/test-dash-merge-browser.mjs
//
// node scripts/test-dash-merge.ts holds the model, the patches, the formula
// rule, the old-build round trip and the sync rows; this proves the grid.
import { NO_NET } from './lib/dash-no-net.mjs'
import { watchScreen } from './lib/dash-exact.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href
const SHOTS = process.env.SHOT_DIR

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol

const DOC = {
  format: 'bento/dash', version: 1, docId: 'merge-rig', title: 'Merges',
  created: '2026-12-01T00:00:00.000Z', modified: '2026-12-01T00:00:00.000Z',
  sheets: [{
    id: 'm', name: 'Merges', kind: 'canvas',
    cells: {
      B2: { v: 'Quarterly report', bold: true }, C2: { v: 'drop me' },
      B3: { v: 1 }, C3: { v: 2 }, D3: { v: 3 },
      A10: { v: 'A wide title that runs across the sheet' },
    },
    cols: { B: 120, C: 90, D: 140 },
    rows: { 3: 32 },
  }],
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: NO_NET })
await watchScreen(browser)
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US' })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const dialogs = []
  page.on('dialog', (d) => { dialogs.push(d.message()); void d.accept() })
  await page.goto(SHELL)
  await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
  // The starter workbook plus the fixture sheet (loadDoc keeps the open sheet,
  // so the fixture is ADDED and then opened from its tab).
  ok(await page.evaluate((sh) => {
    const doc = JSON.parse(JSON.stringify(window.bento.doc))
    doc.sheets.push(sh)
    return window.bento.loadDoc(JSON.stringify(doc))
  }, DOC.sheets[0]), 'the fixture workbook loads')
  await page.waitForTimeout(200)
  await page.locator('.dx-tab', { hasText: 'Merges' }).click()
  await page.waitForTimeout(300)
  ok(await page.evaluate(() => document.visibilityState) === 'visible', 'the tab is visible (rAF is not throttled)')

  const sheet = () => page.evaluate(() => window.bento.doc.sheets.find((x) => x.id === 'm'))
  const rect = (sel) => page.locator(sel).first().evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom }
  })
  const head = (ci) => rect(`.dg-h[data-ci="${ci}"]`)
  const gutter = (row) => rect(`[data-rowhead="${row}"]`)
  const cursorAt = () => page.evaluate(() => {
    const el = document.querySelector('.dg-cell.dg-cursor')
    if (!el) return null
    return { row: Number(el.dataset.row ?? el.parentElement.dataset.row), col: Number(el.dataset.ci), merge: el.classList.contains('dg-merge') }
  })

  const api = await page.evaluate(() => ['merge', 'unmerge', 'merges'].every((k) => typeof window.bento[k] === 'function'))
  ok(api, 'window.bento offers merge, unmerge and merges')
  if (!api) throw new Error('no merge commands in this build — nothing below can run')

  // ---- Merge & Centre over B2:D3, which discards C2 and C3/D3 — Excel asks
  ok(await page.evaluate(() => window.bento.merge('center', 'B2:D3')), 'Merge & centre over B2:D3 merges')
  ok(dialogs.length === 1 && dialogs[0] === 'Merging cells only keeps the upper-left value and discards other values.',
    `the reader was asked first, in Excel's words (${JSON.stringify(dialogs)})`)
  await page.waitForTimeout(200)
  let s = await sheet()
  ok(JSON.stringify(s.merges) === JSON.stringify([{ r0: 1, c0: 1, r1: 2, c1: 3 }]), `the sheet records the merge (${JSON.stringify(s.merges)})`)
  ok(s.cells.B2?.v === 'Quarterly report' && s.cells.B2?.align === 'center' && s.cells.B2?.bold === true,
    `the anchor keeps its value and format, centred (${JSON.stringify(s.cells.B2)})`)
  ok(!s.cells.C2 && !s.cells.C3 && !s.cells.D3, 'the other cells’ values are discarded')

  // ---- geometry: ONE cell spanning B..D × rows 2..3, measured against the headers
  const mergeEls = await page.locator('.dg-merge').count()
  ok(mergeEls === 1, `exactly one merged cell is painted (${mergeEls})`)
  const m = await rect('.dg-merge')
  const [hb, hd] = [await head(1), await head(3)]
  const [g2, g3] = [await gutter(1), await gutter(2)]
  ok(near(m.x, hb.x) && near(m.r, hd.r), `it spans columns B..D: x ${m.x.toFixed(1)}–${m.r.toFixed(1)} vs headers ${hb.x.toFixed(1)}–${hd.r.toFixed(1)}`)
  ok(near(m.w, 120 + 90 + 140), `its width is the three columns’ (${m.w} vs 350)`)
  ok(near(m.y, g2.y) && near(m.b, g3.b), `it spans rows 2..3: y ${m.y.toFixed(1)}–${m.b.toFixed(1)} vs row numbers ${g2.y.toFixed(1)}–${g3.b.toFixed(1)}`)
  ok(near(m.h, 20 + 32), `its height is the two rows’ (${m.h} vs 52)`)
  const txt = await rect('.dg-merge .dg-v')
  ok(near(txt.x + txt.w / 2, m.x + m.w / 2, 3), `the value is centred in the merge (text centre ${(txt.x + txt.w / 2).toFixed(1)}, merge centre ${(m.x + m.w / 2).toFixed(1)})`)
  ok(await page.locator('.dg-merge').textContent() === 'Quarterly report', 'it shows the anchor’s value')
  // and nothing of the covered cells shows through: the element on top at D3's centre IS the merge
  const topAtD3 = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('.dg-cell')?.classList.contains('dg-merge'), [hd.x + hd.w / 2, g3.y + g3.h / 2])
  ok(topAtD3 === true, 'the merge is what is on top over D3')
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/merge-centred.png` })

  // ---- click a COVERED cell: the whole merge is selected, the anchor is the cursor
  await page.mouse.click(hd.x + hd.w / 2, g3.y + g3.h / 2)
  await page.waitForTimeout(150)
  ok(JSON.stringify(await cursorAt()) === JSON.stringify({ row: 1, col: 1, merge: true }), `clicking D3 puts the cursor on the merge’s anchor B2 (${JSON.stringify(await cursorAt())})`)
  const out = await rect('.dg-outline')
  ok(near(out.x, m.x, 2.5) && near(out.r, m.r, 2.5) && near(out.y, m.y, 2.5) && near(out.b, m.b, 2.5),
    `the selection outline is the whole merge (${JSON.stringify(out)})`)
  ok(await page.locator('.dx-fx-input').inputValue() === 'Quarterly report', 'the formula bar shows the anchor')

  // ---- arrows step OVER it
  await page.keyboard.press('ArrowRight')
  ok(JSON.stringify(await cursorAt()) === JSON.stringify({ row: 1, col: 4, merge: false }), `→ from the merge lands on E2 (${JSON.stringify(await cursorAt())})`)
  await page.keyboard.press('ArrowLeft')
  ok(JSON.stringify(await cursorAt()) === JSON.stringify({ row: 1, col: 1, merge: true }), `← from E2 lands on the whole merge (${JSON.stringify(await cursorAt())})`)
  await page.keyboard.press('ArrowDown')
  ok(JSON.stringify(await cursorAt()) === JSON.stringify({ row: 3, col: 1, merge: false }), `↓ from the merge lands on B4, past both its rows (${JSON.stringify(await cursorAt())})`)
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Shift+ArrowRight')
  const ext = await page.evaluate(() => { const o = document.querySelector('.dg-outline').getBoundingClientRect(); return { x: o.left, r: o.right } })
  const he = await head(4)
  ok(near(ext.x, m.x, 2.5) && near(ext.r, he.r, 2.5), `shift+→ from the merge extends to B2:E3 (outline ${ext.x.toFixed(1)}–${ext.r.toFixed(1)})`)
  await page.keyboard.press('Shift+ArrowLeft')
  const back = await rect('.dg-outline')
  ok(near(back.r, m.r, 2.5), `shift+← gives the merge back, whole (outline right ${back.r.toFixed(1)} vs ${m.r.toFixed(1)})`)

  // ---- typing edits the ANCHOR
  await page.mouse.click(hd.x + hd.w / 2, g2.y + g2.h / 2)
  await page.keyboard.type('Annual report')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(150)
  s = await sheet()
  ok(s.cells.B2?.v === 'Annual report' && !s.cells.D2, `typing over the merge writes B2, never D2 (${JSON.stringify(s.cells.B2)})`)
  ok(JSON.stringify(await cursorAt()) === JSON.stringify({ row: 3, col: 1, merge: false }), `Enter leaves the merge downward, to B4 (${JSON.stringify(await cursorAt())})`)

  // ---- a formula reads a covered cell as EMPTY, whatever is stored there
  await page.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'm', cells: { C3: { v: 99 }, F2: { f: '=C3+1' }, F3: { f: '=IF(ISBLANK(C3),"blank","full")' }, F4: { f: '=B2' } } }))
  await page.waitForTimeout(150)
  const fval = (row) => page.locator(`.dg-row[data-row="${row}"] .dg-cell[data-ci="5"]`).textContent()
  ok(await fval(1) === '1', `=C3+1 reads covered C3 as empty → 1 (got "${await fval(1)}")`)
  ok(await fval(2) === 'blank', `=IF(ISBLANK(C3),…) says blank (got "${await fval(2)}")`)
  ok(await fval(3) === 'Annual report', `=B2 reads the anchor (got "${await fval(3)}")`)

  // ---- the panel offers the commands; Unmerge from it
  await page.mouse.click(hb.x + 5, g2.y + 5)
  await page.waitForTimeout(150)
  const unm = page.locator('button[data-merge="unmerge"]')
  if (await unm.count() && !(await unm.isVisible())) {
    await page.locator('.dp-right .dp-section', { hasText: 'Merge' }).first().click().catch(() => {})
    await page.waitForTimeout(100)
  }
  ok(await unm.count() === 1 && await unm.isEnabled(), 'the cell panel offers Unmerge cells over a merge')
  ok(await page.locator('button[data-merge="center"]').count() === 1 && await page.locator('button[data-merge="across"]').count() === 1 &&
    await page.locator('button[data-merge="cells"]').count() === 1, 'and Merge & centre, Merge across, Merge cells')
  await unm.click()
  await page.waitForTimeout(150)
  ok(await page.locator('.dg-merge').count() === 0 && !(await sheet()).merges, 'Unmerge removes it, and the key with it')
  ok(await fval(1) === '100', `the covered cell is a cell again, and the formula reads it (got "${await fval(1)}")`)

  // ---- undo: one step back to merged, a second back to before the merge
  await page.evaluate(() => window.bento.undo())   // unmerge
  await page.evaluate(() => window.bento.undo())   // the C3/F commit
  await page.evaluate(() => window.bento.undo())   // the typing
  await page.evaluate(() => window.bento.undo())   // the merge
  await page.waitForTimeout(150)
  s = await sheet()
  ok(!s.merges && s.cells.C2?.v === 'drop me' && s.cells.D3?.v === 3 && s.cells.B2?.align === undefined,
    `undo takes the merge, the discarded values and the centring back as ONE step (${JSON.stringify({ m: s.merges, C2: s.cells.C2, B2: s.cells.B2 })})`)
  await page.evaluate(() => window.bento.redo())
  s = await sheet()
  ok(s.merges?.length === 1 && !s.cells.C2, 'redo merges again')

  // ---- the anchor scrolled OFF: A10:Z10 still paints over the columns on screen
  ok(await page.evaluate(() => window.bento.merge('cells', 'A10:Z10')), 'Merge cells over A10:Z10 (nothing to discard, so no question)')
  ok(dialogs.length === 1, 'no question was asked for it')
  await page.evaluate(() => { const sc = document.querySelector('.dg-scroll'); sc.scrollLeft = 1400; sc.dispatchEvent(new Event('scroll')) })
  await page.waitForTimeout(250)
  const anchorPainted = await page.locator('.dg-row[data-row="9"] .dg-cell[data-ci="0"]').count()
  const wide = page.locator('.dg-merge[data-row="9"]')
  ok(anchorPainted === 0, 'column A is out of the painted window')
  ok(await wide.count() === 1, 'the merge is still painted')
  if (await wide.count()) {
    const w = await rect('.dg-merge[data-row="9"]')
    const g10 = await gutter(9)
    const vis = await page.evaluate(() => [...document.querySelectorAll('.dg-h[data-ci]')].map((h) => Number(h.dataset.ci)))
    const lastVis = Math.min(25, Math.max(...vis))
    const hl = await head(lastVis)
    ok(w.x < g10.r && w.r >= hl.r - 1.5, `it covers the visible columns up to ${lastVis} (merge ${w.x.toFixed(0)}–${w.r.toFixed(0)}, header right ${hl.r.toFixed(0)})`)
    ok(near(w.y, g10.y) && near(w.h, g10.h), 'on row 10’s line')
  }
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/merge-scrolled.png` })

  // ---- fill over a merge is refused with Excel's sentence
  await page.evaluate(() => { const sc = document.querySelector('.dg-scroll'); sc.scrollLeft = 0; sc.dispatchEvent(new Event('scroll')) })
  await page.waitForTimeout(200)
  await page.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'm', cells: { B8: { v: 7 } } }))
  await page.locator('.dg-row[data-row="7"] .dg-cell[data-ci="1"]').click()
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+d' : 'Control+d')
  await page.waitForTimeout(150)
  s = await sheet()
  const banner = await page.evaluate(() => document.body.innerText.includes('To do this, all the merged cells need to be the same size.'))
  ok(!s.cells.B9 && banner, `fill down into a merge is refused, and says why (B9 ${JSON.stringify(s.cells.B9)}, message shown: ${banner})`)

  // ---- Tab / Enter INSIDE a selected range that holds a merge: the merge is
  // ONE stop, and the cursor wraps — it used to step onto a covered cell, be
  // snapped back to the anchor at the next paint, and never leave.
  await page.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'm', cells: { B13: { v: 'a' }, C13: { v: 'b' }, B15: { v: 'c' }, B16: { v: 'd' } } }))
  ok(await page.evaluate(() => window.bento.merge('cells', 'C13:D13')) && await page.evaluate(() => window.bento.merge('cells', 'B16:B17')),
    'C13:D13 and B16:B17 merged (nothing to discard)')
  await page.waitForTimeout(150)
  await page.locator('.dg-row[data-row="12"] .dg-cell[data-ci="1"]').click()
  // ONE shift+→: it takes the whole merge, so the range is already B13:D13
  await page.keyboard.press('Shift+ArrowRight')
  const tabs = []
  for (let i = 0; i < 4; i++) { await page.keyboard.press('Tab'); tabs.push((await cursorAt())?.col) }
  ok(JSON.stringify(tabs) === JSON.stringify([2, 1, 2, 1]),
    `Tab in B13:D13 with C13:D13 merged walks B → merge → B → merge (columns ${JSON.stringify(tabs)}, want [2,1,2,1])`)
  await page.locator('.dg-row[data-row="14"] .dg-cell[data-ci="1"]').click()
  await page.keyboard.press('Shift+ArrowDown')
  const enters = []
  for (let i = 0; i < 4; i++) { await page.keyboard.press('Enter'); enters.push((await cursorAt())?.row) }
  ok(JSON.stringify(enters) === JSON.stringify([15, 14, 15, 14]),
    `Enter in B15:B17 with B16:B17 merged walks B15 → merge → B15 → merge (rows ${JSON.stringify(enters)}, want [15,14,15,14])`)

  // ---- ⌘-click two columns: Excel refuses to merge a multiple selection,
  // and merging the box around them would take every column between
  await page.keyboard.press('Escape')
  const before = JSON.stringify((await sheet()).merges)
  const asked = dialogs.length
  await page.locator('.dg-h[data-ci="5"]').click()
  await page.locator('.dg-h[data-ci="7"]').click({ modifiers: ['Control'] })
  await page.waitForTimeout(150)
  ok(await page.evaluate(() => window.bento.merge('cells')) === false, 'Merge cells over columns F and H ⌘-selected is refused')
  ok(JSON.stringify((await sheet()).merges) === before && dialogs.length === asked, 'no merge was made, and nothing was asked')
  const said = await page.evaluate(() => document.body.innerText.includes('This action won’t work on multiple selections.'))
  ok(said, 'and Excel’s sentence says why')
  const disabled = await page.locator('button[data-merge="cells"]').evaluateAll((bs) => bs.length > 0 && bs.every((b) => b.disabled))
  ok(disabled, 'the panel’s merge buttons are off for a multiple selection')

  ok(errors.length === 0, `no page errors (${errors.join(' | ') || 'none'})`)
} catch (e) {
  ok(false, `the rig ran to the end (${String(e?.message ?? e).split('\n')[0]})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
