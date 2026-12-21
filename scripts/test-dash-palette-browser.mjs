// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// dash's command palette, driven in the packaged document: ⌘K / Ctrl+K and
// ⇧⌘P open it, typing finds a command, Enter runs it THROUGH THE SAME DOOR the
// menu uses, and Escape hands focus back to the grid.
//
//   npm run build:single --prefix dash && node scripts/test-dash-palette-browser.mjs
//   (DASH_SHELL=/path/to/Bento_Dash.bento.html to point it at another build)
//
// WHAT THIS PROVES, measured in the built shell (the registry itself is
// test-dash-palette.ts's):
//   1. Ctrl+K over the grid opens a modal dialog whose field is a combobox
//      over a listbox, with aria-activedescendant naming the selected option.
//   2. "freeze" + Enter FREEZES: the document's `frozen.cols` is set and the
//      grid draws frozen columns — and a frozen cell stays put (measured with
//      getBoundingClientRect) while the grid scrolls sideways under it.
//   3. "insert sheet" (Excel's words) + Enter adds a sheet and shows it.
//   4. On a spreadsheet, Chart is GREYED with the bar's own reason, and Enter on
//      it runs nothing.
//   5. A key route is the key: "find" + Enter opens the find bar.
//   6. Escape closes it and focus is back on the grid's cursor cell; Ctrl+Shift+P
//      opens it too, and ⌘K inside it closes it.
//   7. In Japanese the rows are Japanese, and both 固定 and the English "freeze"
//      find Freeze.
//   8. Dark mode: the box follows the theme tokens.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const SHELL = process.env.DASH_SHELL
  ? new URL(`file://${process.env.DASH_SHELL}`).href
  : new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })

async function fresh({ lang } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  if (lang) await ctx.addInitScript((l) => { try { localStorage.setItem('bento-lang', l) } catch {} }, lang)
  const p = await ctx.newPage()
  p.on('dialog', (d) => d.dismiss().catch(() => {}))
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForSelector('.dg-cell', { timeout: 15000 })
  await p.waitForTimeout(300)
  return { p, ctx, errors }
}

/** Click a body cell of the grid (a real, trusted click) so the grid has focus.
 *  `col` is the 1-based DATA column (aria-colindex 1 is the row gutter). */
async function focusCell(p, col = 2) {
  const cell = p.locator(`.dg-scroll [role="gridcell"][aria-colindex="${col + 1}"]`).first()
  await cell.click()
  await p.waitForTimeout(80)
}
/** Where focus is, as the grid addresses it. */
const where = (p) => p.evaluate(() => {
  const a = document.activeElement
  const row = a?.closest('[aria-rowindex]')
  return a?.closest('.dg-scroll') ? `${row?.getAttribute('aria-rowindex') ?? '?'}:${a.getAttribute('aria-colindex')}` : null
})

const state = (p) => p.evaluate(() => {
  const box = document.querySelector('.dx-cmdk')
  const input = box?.querySelector('input')
  const ad = input?.getAttribute('aria-activedescendant')
  const sel = ad ? document.getElementById(ad) : null
  return {
    open: !!box,
    role: box?.getAttribute('role'),
    modal: box?.getAttribute('aria-modal'),
    inputRole: input?.getAttribute('role'),
    listRole: box?.querySelector('ul')?.getAttribute('role'),
    focused: document.activeElement === input,
    ad,
    selRole: sel?.getAttribute('role'),
    selSelected: sel?.getAttribute('aria-selected'),
    first: box?.querySelector('[role="option"]')?.getAttribute('data-cmd') ?? null,
    rows: [...(box?.querySelectorAll('[role="option"]') ?? [])].map((li) => ({
      id: li.dataset.cmd, name: li.querySelector('.dx-cmdk-name')?.textContent,
      disabled: li.getAttribute('aria-disabled') === 'true',
      why: li.querySelector('.dx-cmdk-why')?.textContent ?? '',
      keys: [...li.querySelectorAll('kbd')].map((k) => k.textContent),
    })),
  }
})

// After one palette has failed to open, the rest wait only briefly: a build
// without a palette should report its red rows quickly, not wait out every one.
let everOpened = false
let missedOnce = false
async function palette(p, query, chord = 'Control+k') {
  await p.keyboard.press(chord)
  // A palette that never opens is a FAILED ROW below, not a crash here: every
  // check reads `state()`, which reports `open: false`.
  const wait = everOpened || !missedOnce ? 3000 : 150
  const opened = await p.waitForSelector('.dx-cmdk', { timeout: wait }).then(() => true, () => false)
  if (opened) everOpened = true
  else missedOnce = true
  if (query && opened) await p.keyboard.type(query)
  await p.waitForTimeout(50)
  return state(p)
}

// ============================================================ 1-3 · open, freeze, insert sheet
console.log('Ctrl+K, freeze, insert sheet')
{
  const { p, ctx, errors } = await fresh()
  const kind = await p.evaluate(() => window.bento.doc.sheets[0].kind)
  ok(kind === 'table', `the starter opens on a dataset (${kind})`)
  await focusCell(p, 2)

  const s0 = await palette(p, '')
  ok(s0.open && s0.role === 'dialog' && s0.modal === 'true', 'Ctrl+K opens a modal dialog')
  ok(s0.inputRole === 'combobox' && s0.listRole === 'listbox', 'a combobox over a listbox')
  ok(s0.focused, 'the field has focus')
  ok(s0.ad && s0.selRole === 'option' && s0.selSelected === 'true', `aria-activedescendant names the selected option (${s0.ad})`)
  ok(s0.rows.length >= 30, `an empty query lists the commands (${s0.rows.length})`)
  const save = s0.rows.find((r) => r.id === 'save')
  ok(save && save.keys.length === 1 && /S$/.test(save.keys[0]), `the shortcut shows beside the command (Save: ${JSON.stringify(save?.keys)})`)
  ok(!s0.rows.some((r) => r.id === 'chart' && r.disabled), 'on a dataset Chart is live')

  // ↓ moves the selection and the active descendant with it
  await p.keyboard.press('ArrowDown')
  const s1 = await state(p)
  ok(s1.ad === 'dx-cmdk-1' && s1.selSelected === 'true', 'ArrowDown moves aria-activedescendant to the next option')

  await p.keyboard.type('freeze')
  const s2 = await state(p)
  ok(s2.first === 'freeze', `"freeze" ranks Freeze first (${s2.rows.slice(0, 3).map((r) => r.id)})`)
  const before = await p.evaluate(() => window.bento.doc.sheets[0].frozen ?? null)
  await p.keyboard.press('Enter')
  await p.waitForTimeout(150)
  const after = await p.evaluate(() => ({
    frozen: window.bento.doc.sheets[0].frozen ?? null,
    open: !!document.querySelector('.dx-cmdk'),
    drawn: document.querySelectorAll('.dg-frozen').length,
    inGrid: !!document.activeElement?.closest('.dg-scroll'),
  }))
  ok(before === null && after.frozen && after.frozen.cols === 2, `Enter froze up to the cursor’s column (frozen ${JSON.stringify(before)} → ${JSON.stringify(after.frozen)})`)
  ok(!after.open && after.drawn > 0, `the palette closed and the grid draws frozen columns (${after.drawn} cells)`)
  ok(after.inGrid, 'focus went back to the grid')

  // GEOMETRY, not a class: scroll sideways and the frozen cell must not move.
  // A narrow window, so the sheet is wider than its viewport and can scroll.
  await p.setViewportSize({ width: 560, height: 800 })
  await p.waitForTimeout(200)
  const geo = await p.evaluate(async () => {
    // The grid REPAINTS on scroll, so cells are found again by address rather
    // than held across it.
    const sc = document.querySelector('.dg-scroll')
    const addr = (c) => [c.closest('[aria-rowindex]')?.getAttribute('aria-rowindex'), c.getAttribute('aria-colindex')]
    const find = ([r, col]) => sc.querySelector(`[aria-rowindex="${r}"] [aria-colindex="${col}"]`)
    const fz0 = sc.querySelector('[role="gridcell"].dg-frozen')
    if (!fz0) return { moved: 0, fz: 'none frozen', free: null }
    const free0 = [...sc.querySelectorAll('[role="gridcell"]')].find((c) =>
      !c.classList.contains('dg-frozen') && c.getBoundingClientRect().left > fz0.getBoundingClientRect().right + 150)
    const fa = addr(fz0), fb = free0 ? addr(free0) : null
    const a = fz0.getBoundingClientRect().left, b = free0?.getBoundingClientRect().left
    sc.scrollLeft = 120
    await new Promise((r) => setTimeout(r, 150))
    const fz1 = find(fa), free1 = fb ? find(fb) : null
    return {
      moved: sc.scrollLeft,
      fz: fz1 ? fz1.getBoundingClientRect().left - a : 'gone',
      free: free1 ? free1.getBoundingClientRect().left - b : 'gone',
    }
  })
  ok(geo.moved > 0 && geo.fz === 0 && typeof geo.free === 'number' && geo.free < 0,
    `a frozen cell stays put while the grid scrolls (scrolled ${geo.moved}px: frozen Δ${geo.fz}, free Δ${geo.free})`)
  await p.evaluate(() => { document.querySelector('.dg-scroll').scrollLeft = 0 })
  await p.setViewportSize({ width: 1280, height: 800 })
  await p.waitForTimeout(150)

  // ⌘Z takes it back: it was an ordinary commit
  await focusCell(p, 2)
  await p.keyboard.press('Control+z')
  await p.waitForTimeout(100)
  ok(await p.evaluate(() => window.bento.doc.sheets[0].frozen === undefined), 'Ctrl+Z undoes the freeze (one ordinary commit)')

  // insert sheet
  const n0 = await p.evaluate(() => window.bento.doc.sheets.length)
  await focusCell(p, 2)
  const s3 = await palette(p, 'insert sheet')
  ok(['new-dataset', 'new-spreadsheet'].includes(s3.first), `"insert sheet" finds the new-sheet commands (${s3.rows.slice(0, 3).map((r) => r.id)})`)
  await p.keyboard.press('Enter')
  await p.waitForTimeout(200)
  const ins = await p.evaluate(() => {
    const d = window.bento.doc
    const last = d.sheets[d.sheets.length - 1]
    return { n: d.sheets.length, last: last.name, kind: last.kind, menu: !!document.querySelector('.dx-tab-menu'), open: !!document.querySelector('.dx-cmdk') }
  })
  ok(ins.n === n0 + 1 && !ins.open && !ins.menu, `Enter inserted a sheet through the ＋ tab’s own row (${n0} → ${ins.n}, "${ins.last}", ${ins.kind})`)

  // ============================================================ 4 · greyed on a spreadsheet
  console.log('greyed on a spreadsheet')
  await focusCell(p, 2)
  await palette(p, 'new spreadsheet')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(200)
  const k2 = await p.evaluate(() => {
    const d = window.bento.doc
    return d.sheets[d.sheets.length - 1].kind
  })
  ok(k2 === 'canvas', `New spreadsheet made a spreadsheet (${k2})`)
  await p.locator('.dg-scroll .dg-cell').nth(3).click()
  const s4 = await palette(p, 'chart')
  const chart = s4.rows.find((r) => r.id === 'chart')
  ok(chart && chart.disabled && /spreadsheet/i.test(chart.why), `Chart is greyed, with the bar’s reason (“${chart?.why}”)`)
  ok(s4.rows.findIndex((r) => r.disabled) >= s4.rows.filter((r) => !r.disabled).length, 'greyed rows sort after the live ones')
  const freezeRow = (await (async () => { await p.keyboard.press('Control+a'); await p.keyboard.type('freeze'); return state(p) })()).rows.find((r) => r.id === 'freeze')
  ok(freezeRow?.disabled, 'Freeze is greyed on a spreadsheet too (it is a dataset verb)')
  // Enter on a greyed row runs nothing
  await p.keyboard.press('Control+a'); await p.keyboard.type('chart the')
  const s5 = await state(p)
  if (s5.first === 'chart') {
    await p.keyboard.press('Enter')
    await p.waitForTimeout(100)
    ok(await p.evaluate(() => !!document.querySelector('.dx-cmdk') && document.querySelector('.dx-chart').hidden), 'Enter on a greyed row keeps the palette open and draws no chart')
  } else ok(s5.rows.find((r) => r.id === 'chart')?.disabled, 'chart row greyed (ranked below live rows)')
  await p.keyboard.press('Escape')

  // ============================================================ 5 · a key route
  console.log('a key route is the key')
  await focusCell(p, 2)
  await palette(p, 'find')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(150)
  const fd = await p.evaluate(() => ({
    bar: !!document.querySelector('.dx-find-q') && document.querySelector('.dx-find-q').offsetParent !== null,
    focus: document.activeElement?.classList.contains('dx-find-q'),
  }))
  ok(fd.bar && fd.focus, 'Find opens the find bar with its field focused — the ⌘F listener ran')
  await p.keyboard.press('Escape')

  // ============================================================ 6 · Escape returns focus
  console.log('Escape returns focus to the grid')
  await focusCell(p, 3)
  const cellBefore = await where(p)
  await palette(p, 'piv', 'Control+Shift+P')
  ok((await state(p)).open, 'Ctrl+Shift+P opens it too')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(80)
  const esc = await p.evaluate(() => ({
    open: !!document.querySelector('.dx-cmdk'),
    inGrid: !!document.activeElement?.closest('.dg-scroll'),
    cursor: document.activeElement?.classList.contains('dg-cursor'),
  }))
  const cellAfter = await where(p)
  ok(!esc.open && esc.inGrid && esc.cursor, `Escape closes it and focus is on the grid’s cursor cell (${JSON.stringify(esc)})`)
  ok(cellBefore && cellAfter === cellBefore, `the same cell it left (${cellBefore} → ${cellAfter})`)
  // the grid took no keystroke while the palette was up: "piv" was not typed into a cell
  ok(!(await p.evaluate(() => !!document.querySelector('.dg-editor, .dg-cell [contenteditable="true"], .dg-scroll input'))), 'nothing typed into the palette reached the grid')
  await palette(p, '')
  await p.keyboard.press('Control+k')
  await p.waitForTimeout(50)
  ok(!(await state(p)).open, 'Ctrl+K inside the palette closes it')

  // ============================================================ 8 · dark mode
  console.log('dark mode')
  const bgLight = await (async () => { await palette(p, ''); return p.evaluate(() => { const b = document.querySelector('.dx-cmdk'); return b ? getComputedStyle(b).backgroundColor : 'no box' }) })()
  await p.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  const bgDark = await p.evaluate(() => { const b = document.querySelector('.dx-cmdk'); return b ? getComputedStyle(b).backgroundColor : 'no box' })
  const surf = await p.evaluate(() => { const d = document.createElement('div'); d.style.background = 'var(--surface)'; document.body.append(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c })
  ok(bgLight !== bgDark && bgDark === surf, `the box follows the theme (${bgLight} → ${bgDark})`)
  await p.keyboard.press('Escape')

  ok(errors.length === 0, `no page errors (${errors.join(' | ')})`)
  await ctx.close()
}

// ============================================================ 7 · Japanese
console.log('Japanese')
{
  const { p, ctx, errors } = await fresh({ lang: 'ja' })
  await focusCell(p, 2)
  const s = await palette(p, '固定')
  const fz = s.rows.find((r) => r.id === 'freeze')
  ok(fz && fz.name === 'この列までを固定', `固定 finds Freeze, labelled in Japanese (${fz?.name})`)
  await p.keyboard.press('Control+a')
  await p.keyboard.type('freeze')
  const s2 = await state(p)
  ok(s2.first === 'freeze' && s2.rows[0]?.name === 'この列までを固定', 'the English word finds the same row')
  ok(await p.evaluate(() => document.querySelector('.dx-cmdk-input')?.placeholder === 'コマンドを入力…'), 'the field’s prompt is Japanese')
  await p.keyboard.press('Escape')
  ok(errors.length === 0, `no page errors (${errors.join(' | ')})`)
  await ctx.close()
}

await browser.close()
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) { console.log(`${failures} FAILURE(S)`); process.exit(1) }
