// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Checkbox, URL, email and phone fields, driven in the BUILT spaces shell.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-field-types-browser.mjs
//
// The pure half (values, validation, filters, sort, readable form, the agent
// verbs, what an older build does) is scripts/test-spaces-field-types.ts. This
// is the half only a browser can answer, with trusted input (page.mouse and
// page.keyboard), in light and dark:
//
//   1. a box is a REAL checkbox in the header strip, a table cell and a card,
//      and one click toggles it: the value AND its readable html change in one
//      commit, and ONE undo puts the document back exactly — measured on the
//      pages' JSON, not on the box's own state;
//   2. a card dropped by its box moves column on a board grouped by the box —
//      measured with getBoundingClientRect, not a class read back;
//   3. a url typed into the picker is CHECKED: `javascript:alert(1)` is
//      refused in place (nothing written, the box stays open, marked invalid,
//      a sentence says why), and `example.org/docs` is written as
//      https://example.org/docs, rendered as a link with rel=noopener — and one
//      undo takes it back;
//   4. a hostile value already in the file (javascript:, data:, a non-address
//      email, a word for a phone) is drawn as TEXT: no anchor anywhere in the
//      document has a scheme outside http/https/mailto/tel/#;
//   5. in the reading view the address IS the link and the box is disabled;
//   6. the filter form offers "is checked" with no value box, and applying it
//      narrows the table to the ticked rows;
//   7. the board's group menu offers the box, and "New property" offers every
//      type as an icon and a name (a radio group), and adding a checkbox
//      property writes `vt: "checkbox"` and an unticked `false` value.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const SHELL = new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url).href
const SHOTS = process.env.SHOTS_DIR || ''
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

/** The fixture: a tracker page with a table, a board grouped by the box and a
 *  list, and three issues — one ticked with good addresses, one holding
 *  hostile values, one with nothing set. Built in the page from the shell's
 *  own starter so every other part of the document is the real thing. */
function loadFixture() {
  const doc = JSON.parse(JSON.stringify(window.bento.doc))
  const F = (key, label, vt, extra = {}) => ({ key, label, vt, ...extra })
  doc.fields = [
    F('status', 'Status', 'select', { def: 'todo', options: [
      { id: 'todo', label: 'Todo', color: '#5B8DEF', group: 'unstarted' },
      { id: 'doing', label: 'In progress', color: '#F7A600', group: 'started' },
      { id: 'done', label: 'Done', color: '#2FA37C', group: 'done' }] }),
    F('reviewed', 'Reviewed', 'checkbox'),
    F('site', 'Website', 'url'),
    F('mail', 'Email', 'email'),
    F('tel', 'Phone', 'phone'),
  ]
  const LABEL = { reviewed: 'Reviewed', site: 'Website', mail: 'Email', tel: 'Phone' }
  const prop = (id, key, value) => ({ id, type: 'prop', key, value, html: `${LABEL[key]}: ${value}` })
  const issue = (id, title, st, extra) => ({ id, title, blocks: [
    { id: `${id}-s`, type: 'prop', key: 'status', value: st, html: `Status: ${{ todo: 'Todo', doing: 'In progress', done: 'Done' }[st]}` },
    ...extra.map(([k, v]) => prop(`${id}-${k}`, k, v)),
    { id: `${id}-p`, type: 'p', html: 'Notes.' }] })
  doc.pages = [
    { id: 'tracker', title: 'Tracker', blocks: [
      { id: 'vt', type: 'view', layout: 'table', html: 'Table' },
      { id: 'vb', type: 'view', groupBy: 'reviewed', html: 'Board' },
    ] },
    issue('i1', 'Ship the beta', 'doing', [['reviewed', true], ['site', 'https://example.com/beta'],
      ['mail', 'ana@example.com'], ['tel', '+1 (555) 010-2000 ext 7']]),
    issue('i2', 'Hostile values', 'todo', [['reviewed', false], ['site', 'javascript:alert(1)'],
      ['mail', 'javascript:alert(2)'], ['tel', 'data:text/html,alert(4)']]),
    issue('i3', 'Write the docs', 'done', [['site', ' JaVaScRiPt:alert(3)']]),
  ]
  doc.home = 'tracker'
  return window.bento.loadDoc(JSON.stringify(doc))
}

const pagesJson = (p) => p.evaluate(() => JSON.stringify(window.bento.doc.pages))
const valueOf = (p, page, key) => p.evaluate(([pg, k]) => {
  const b = window.bento.doc.pages.find((x) => x.id === pg)?.blocks.find((x) => x.type === 'prop' && x.key === k)
  return b ? { value: b.value, html: b.html } : null
}, [page, key])
async function go(p, id) {
  await p.evaluate((x) => { location.hash = `#p/${x}` }, id)
  await p.waitForTimeout(350)
}
async function clickCenter(p, sel) {
  const loc = p.locator(sel).filter({ visible: true }).first()
  await loc.scrollIntoViewIfNeeded()
  const r = await loc.boundingBox()
  await p.mouse.click(r.x + r.width / 2, r.y + r.height / 2)
  await p.waitForTimeout(150)
}
const undo = async (p) => { await p.evaluate(() => window.bento.undo()); await p.waitForTimeout(150) }

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  for (const theme of ['light', 'dark']) {
    console.log(`\n${theme} theme\n`)
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, colorScheme: theme })
    await ctx.addInitScript((th) => { try { localStorage.setItem('bento-theme', th) } catch {} }, theme)
    await ctx.route(/^https?:/, (r) => r.abort())
    const p = await ctx.newPage()
    p.on('pageerror', (e) => ok(false, `no page error (${e.message})`))
    p.on('dialog', (d) => d.dismiss())
    await p.goto(SHELL)
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-mark'))
    ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the tab is visible (rAF is not throttled)')
    ok(await p.evaluate(loadFixture), 'the fixture loads through bento.loadDoc')
    // ONE SECTION'S MISSING CONTROL IS A RED ROW, NOT A CRASH. On a build
    // without these types a locator waits for a checkbox that is never drawn;
    // the step turns that wait into a FAIL row and the next section still runs.
    p.setDefaultTimeout(4000)
    let v
    await go(p, 'tracker')
    // Every section below starts from a box drawn as a checkbox. A build that
    // draws none (one older than these types) fails this row, and each section
    // then fails as a row of its own at once instead of waiting out its locators.
    const drawn = await p.locator('input.sp-view-check').count()
    ok(drawn === 3, `the table draws the box field as a checkbox in every row (${drawn})`)
    const step = async (name, fn) => {
      if (drawn === 0) { ok(false, `${name}: this build draws no checkbox`); return }
      try { await fn() } catch (e) {
        ok(false, `${name}: ${String(e?.message ?? e).split('\n')[0]}`)
        await p.keyboard.press('Escape').catch(() => {})
      }
    }

    // ---- 4. hostile values are text ----------------------------------------
    await step('4. hostile values are text', async () => {
      const anchors = await p.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')))
      const bad = anchors.filter((h) => !/^(https?:|mailto:|tel:|#)/i.test(h))
      ok(bad.length === 0, `no anchor in the tracker leaves the allowlist (${anchors.length} anchors${bad.length ? `; bad: ${bad.join(' ')}` : ''})`)
      const i2Site = await p.locator('td button[data-cell-page="i2"][data-cell-field="site"]').textContent()
      ok(i2Site.includes('javascript:alert(1)'), 'a javascript: url is still SHOWN, as text — nothing the file says is hidden')
      ok(await p.locator('td:has(button[data-cell-page="i2"][data-cell-field="site"]) a').count() === 0,
        'and its cell carries no link')

    })
    // ---- 1a. the table's box ------------------------------------------------
    await step('1a. the table\'s box', async () => {
      const cellBox = 'input.sp-view-check[data-cell-page="i3"][data-cell-field="reviewed"]'
      const geo = await p.locator(cellBox).boundingBox()
      ok(geo && geo.width >= 12 && geo.height >= 12, `the table cell holds a real, visible checkbox (${geo?.width}×${geo?.height})`)
      ok(await p.locator(cellBox).evaluate((n) => n.type === 'checkbox' && !n.checked && !n.disabled),
        'an issue that never carried the field shows an UNticked, live box')
      const before = await pagesJson(p)
      await clickCenter(p, cellBox)
      v = await valueOf(p, 'i3', 'reviewed')
      ok(v?.value === true && v?.html === 'Reviewed: true', `one click ticks it: value true, html "Reviewed: true" (${JSON.stringify(v)})`)
      ok(await p.locator(cellBox).evaluate((n) => n.checked), 'the repainted box is ticked')
      await undo(p)
      ok(await pagesJson(p) === before, 'ONE undo puts every page back exactly as it was')
      ok(await p.locator(cellBox).evaluate((n) => !n.checked), 'and the box is unticked again')

    })
    // ---- 1b + 2. the card's box, and the board's two columns -----------------
    await step('1b + 2. the card\'s box, and the board\'s two columns', async () => {
      const cols = await p.locator('.sp-view[data-block-id="vb"] .sp-col-head').allTextContents()
      ok(cols.length === 2 && /Checked/.test(cols[0]) && /Unchecked/.test(cols[1]),
        `a board grouped by a box has two columns, Checked then Unchecked (${cols.map((c) => c.trim()).join(' | ')})`)
      const card = '.sp-view[data-block-id="vb"] .sp-issue[data-issue="i1"]'
      const colX = async () => (await p.locator(card).boundingBox())?.x ?? -1
      const x0 = await colX()
      const before2 = await pagesJson(p)
      await clickCenter(p, `${card} label.sp-issue-check`)
      v = await valueOf(p, 'i1', 'reviewed')
      ok(v?.value === false && v?.html === 'Reviewed: false', `clicking the card's box unticks it (${JSON.stringify(v)})`)
      const x1 = await colX()
      ok(x1 > x0 + 100, `the card MOVED to the Unchecked column (x ${Math.round(x0)} → ${Math.round(x1)})`)
      ok(await p.evaluate(() => location.hash) === '#p/tracker', 'and clicking the box did not open the card')
      await undo(p)
      ok(await pagesJson(p) === before2, 'ONE undo restores it')
      ok(Math.abs(await colX() - x0) < 2, 'and the card is back in Checked')

    })
    // ---- 1d. the keyboard: Space ticks, and the focus STAYS on the box ------
    // A toggle repaints the page. Before the fix the focus fell to <body>, so
    // the second Space scrolled the page instead of unticking the box.
    await step('1d. Space toggles, and the focus stays on the box', async () => {
      const cellBox = 'input.sp-view-check[data-cell-page="i3"][data-cell-field="reviewed"]'
      const before5 = await pagesJson(p)
      await p.locator(cellBox).focus()
      await p.keyboard.press('Space')
      await p.waitForTimeout(150)
      v = await valueOf(p, 'i3', 'reviewed')
      ok(v?.value === true, `Space on the table's box ticks it (${JSON.stringify(v)})`)
      ok(await p.evaluate((sel) => document.activeElement === document.querySelector(sel), cellBox),
        'and the focus is on the SAME box after the repaint')
      await p.keyboard.press('Space')
      await p.waitForTimeout(150)
      v = await valueOf(p, 'i3', 'reviewed')
      ok(v?.value === false, `a second Space unticks it (${JSON.stringify(v)})`)
      await undo(p); await undo(p)
      ok(await pagesJson(p) === before5, 'two presses, two undo steps, back exactly')
      const cardBox = '.sp-view[data-block-id="vb"] input.sp-fcheck[data-set-field="i1-reviewed"]'
      await p.locator(cardBox).focus()
      await p.keyboard.press('Space')
      await p.waitForTimeout(150)
      ok((await valueOf(p, 'i1', 'reviewed'))?.value === false, 'Space on a card\'s box unticks it')
      ok(await p.evaluate((sel) => document.activeElement === document.querySelector(sel), cardBox),
        'and the focus followed the card into the other column')
      await undo(p)
    })
    // ---- 1e. a card's box is a CHIP like the others ---------------------------
    await step('1e. a card\'s box is a chip like its neighbours', async () => {
      const m = await p.evaluate(() => {
        const card = document.querySelector('.sp-view[data-block-id="vb"] .sp-issue[data-issue="i1"]')
        const box = card.querySelector('label.sp-issue-check')
        // a plain chip of the card's own, set beside it for the measurement
        // (this card's other values are not drawn as chips on a board)
        const set = document.createElement('span')
        set.className = 'sp-issue-chip'
        set.textContent = 'Todo'
        box.parentElement.append(set)
        const cs = getComputedStyle(box)
        const out = { fs: cs.fontSize, setFs: getComputedStyle(set).fontSize, h: box.getBoundingClientRect().height, setH: set.getBoundingClientRect().height }
        set.remove()
        return out
      })
      ok(m.fs === m.setFs, `the box's name is the card's chip type, not the bar's (${m.fs} vs ${m.setFs})`)
      ok(Math.abs(m.h - m.setH) <= 2, `and the height of the chips beside it (${m.h} vs ${m.setH})`)
    })
    // ---- 1f. a long address does not squeeze the table ------------------------
    await step('1f. a long address is capped in its cell', async () => {
      const long = 'https://example.com/' + 'a-very-long-path-segment/'.repeat(8)
      await p.evaluate((u) => window.bento.setField('i1', 'site', u), long)
      await p.waitForTimeout(200)
      const cell = p.locator('button[data-cell-page="i1"][data-cell-field="site"]')
      const w = (await cell.boundingBox())?.width ?? 0
      const fs = await cell.evaluate((n) => parseFloat(getComputedStyle(n).fontSize))
      ok(w > 40 && w <= 15 * fs + 1, `the address cell stops at 15em and ends in an ellipsis (${Math.round(w)}px)`)
      ok(await cell.getAttribute('title') === long, 'and its tooltip is the whole address')
      await undo(p)
    })
    // ---- 6. the filter form ---------------------------------------------------
    await step('6. the filter form', async () => {
      await clickCenter(p, '.sp-view[data-block-id="vt"] [data-view-filter]')
      await p.getByRole('menuitem', { name: /Add condition|condition/i }).filter({ visible: true }).first().click()
      await p.waitForTimeout(150)
      const form = p.locator('.sp-pop').filter({ visible: true }).last()
      await form.locator('select').first().selectOption('reviewed')
      await p.waitForTimeout(80)
      const opLabels = await form.locator('select').nth(1).locator('option').allTextContents()
      ok(opLabels.join('|') === 'is checked|is not checked', `the conditions for a box are "is checked" / "is not checked" (${opLabels.join(' | ')})`)
      ok(await form.locator('select, input').count() === 2, 'and there is no value box to fill in')
      await form.getByRole('button', { name: 'Add condition' }).click()
      await p.waitForTimeout(200)
      const filt = await p.evaluate(() => window.bento.doc.pages[0].blocks[0].filter)
      ok(JSON.stringify(filt?.where) === '[{"key":"reviewed","op":"eq","v":"true"}]',
        `it is stored as eq 'true' — no new operator in the file (${JSON.stringify(filt)})`)
      const rows = await p.locator('.sp-view[data-block-id="vt"] tbody tr').count()
      ok(rows === 1, `the table narrows to the one ticked issue (${rows} rows)`)
      await p.keyboard.press('Escape')
      await undo(p)
      ok(await p.locator('.sp-view[data-block-id="vt"] tbody tr').count() === 3, 'one undo removes the condition')

    })
    // ---- 7a. the group menu ---------------------------------------------------
    await step('7a. the group menu', async () => {
      await clickCenter(p, '.sp-view[data-block-id="vb"] [data-view-group]')
      const groupItems = await p.getByRole('menuitem').filter({ visible: true }).allTextContents()
      ok(groupItems.some((s) => s.includes('Reviewed')), `the group menu offers the box (${groupItems.map((s) => s.trim()).join(' | ')})`)
      await p.keyboard.press('Escape')

    })
    // ---- 1c. the header strip's box -------------------------------------------
    await step('1c. the header strip\'s box', async () => {
      await go(p, 'i2')
      const headBox = '.sp-props .sp-prop[data-field="reviewed"] input.sp-prop-check'
      ok(await p.locator(headBox).count() === 1, 'the header strip draws the field as a checkbox')
      const before3 = await pagesJson(p)
      await clickCenter(p, headBox)
      v = await valueOf(p, 'i2', 'reviewed')
      ok(v?.value === true && v?.html === 'Reviewed: true', `one click in the header ticks it (${JSON.stringify(v)})`)
      await undo(p)
      ok(await pagesJson(p) === before3, 'ONE undo restores it')

    })
    // ---- 3. editing a url -------------------------------------------------------
    await step('3. editing a url', async () => {
      ok(await p.locator('.sp-prop[data-field="site"] a').count() === 0, 'the hostile url in the header opens nothing')
      const before4 = await pagesJson(p)
      await clickCenter(p, '.sp-prop[data-field="site"] .sp-prop-val')
      const input = p.locator('.sp-pop input.sp-find').filter({ visible: true }).first()
      await input.waitFor()
      ok(await input.getAttribute('type') === 'url', 'the url picker is an <input type="url">')
      await input.fill('')
      await p.keyboard.type('javascript:alert(1)')
      await p.keyboard.press('Enter')
      await p.waitForTimeout(150)
      ok(await input.isVisible(), 'javascript: is REFUSED: the box stays open')
      ok(await input.getAttribute('aria-invalid') === 'true', 'marked aria-invalid')
      const note = await p.locator('.sp-pop .sp-fnote').filter({ visible: true }).first().textContent().catch(() => '')
      ok(/https:\/\//.test(note ?? ''), `and a sentence says what is accepted ("${note}")`)
      ok(await pagesJson(p) === before4, 'and nothing was written')
      await input.fill('')
      await p.keyboard.type('example.org/docs')
      await p.keyboard.press('Enter')
      await p.waitForTimeout(200)
      v = await valueOf(p, 'i2', 'site')
      ok(v?.value === 'https://example.org/docs' && v?.html === 'Website: https://example.org/docs',
        `a bare host is written as an https url, html in step (${JSON.stringify(v)})`)
      const open = p.locator('.sp-prop[data-field="site"] a.sp-fopen')
      ok(await open.count() === 1, 'the value now has its open mark')
      ok(await open.getAttribute('href') === 'https://example.org/docs', 'whose href is the url')
      ok(await open.getAttribute('rel') === 'noopener noreferrer' && await open.getAttribute('target') === '_blank',
        'opened with rel="noopener noreferrer", in a new tab')
      const valR = await p.locator('.sp-prop[data-field="site"] .sp-prop-val').boundingBox()
      const openR = await open.boundingBox()
      ok(valR && openR && Math.abs((valR.y + valR.height / 2) - (openR.y + openR.height / 2)) < 3 && openR.x > valR.x + valR.width - 1,
        'the mark sits on the value\'s line, after it (measured)')
      await undo(p)
      ok(await pagesJson(p) === before4, 'ONE undo puts the old value back')
      ok(await p.locator('.sp-prop[data-field="site"] a').count() === 0, 'and with it, no link')

    })
    // ---- 5. the reading view ------------------------------------------------------
    await step('5. the reading view', async () => {
      await go(p, 'i1')
      await clickCenter(p, 'button[aria-label="Reading view"]')
      await p.waitForTimeout(250)
      ok(await p.locator('.sp-app.sp-reading').count() === 1, 'the reading view is on')
      const link = p.locator('.sp-prop[data-field="site"] a.sp-prop-link')
      ok(await link.count() === 1 && await link.getAttribute('href') === 'https://example.com/beta',
        'in the reading view the url IS the link')
      ok(await link.getAttribute('rel') === 'noopener noreferrer', 'with rel="noopener noreferrer"')
      ok(await p.locator('.sp-prop[data-field="mail"] a').getAttribute('href') === 'mailto:ana@example.com', 'an email opens as mailto:')
      ok(await p.locator('.sp-prop[data-field="tel"] a').getAttribute('href') === 'tel:+15550102000;ext=7', 'a phone dials as tel: digits, with its extension')
      // READ-ONLY, not disabled: a disabled box is drawn washed out, and a
      // fact should read at full strength. Measured by what a click DOES.
      const roBox = p.locator('.sp-prop[data-field="reviewed"] input[type=checkbox]')
      ok(await roBox.evaluate((n) => n.checked && !n.disabled && n.getAttribute('aria-readonly') === 'true'),
        'and the box is a ticked, READ-ONLY checkbox (aria-readonly, not the washed-out disabled one)')
      const beforeRo = await pagesJson(p)
      await clickCenter(p, '.sp-prop[data-field="reviewed"] input[type=checkbox]')
      ok(await roBox.evaluate((n) => n.checked) && await pagesJson(p) === beforeRo,
        'clicking it in the reading view changes nothing: still ticked, nothing written')
      if (SHOTS) await p.screenshot({ path: join(SHOTS, `reading-${theme}.png`), clip: { x: 0, y: 0, width: 1280, height: 360 } })
      await p.keyboard.press('Escape')
      await p.waitForTimeout(200)
      ok(await p.locator('.sp-app.sp-reading').count() === 0, 'Esc leaves the reading view')

    })
    // ---- 7b. "New property": every type with its icon --------------------------
    await step('7b. "New property": every type with its icon', async () => {
      const show = p.locator('button[aria-label^="Show properties"]').filter({ visible: true })
      if (await show.count()) await show.first().click()
      await p.locator('.sp-insp').filter({ visible: true }).first().waitFor()
      await p.locator('.sp-insp button', { hasText: 'Add property…' }).first().click()
      await p.waitForTimeout(150)
      const radios = p.getByRole('radio')
      const names = await radios.allTextContents()
      // thirteen: relation and rollup, and formula, have rigs of their own
      ok(['Checkbox', 'URL', 'Email', 'Phone', 'Relation', 'Rollup', 'Formula'].every((n) => names.includes(n)) && names.length === 13,
        `the type picker offers all thirteen types (${names.join(', ')})`)
      ok(await radios.evaluateAll((rs) => rs.every((r) => r.querySelector('svg'))), 'each with its icon')
      ok(await p.getByRole('radio', { name: 'Text' }).getAttribute('aria-checked') === 'true', 'Text is chosen to begin with')
      await p.keyboard.type('Approved')
      await p.getByRole('radio', { name: 'Checkbox' }).click()
      ok(await p.getByRole('radio', { name: 'Checkbox' }).getAttribute('aria-checked') === 'true', 'clicking Checkbox chooses it')
      if (SHOTS) {
        const pop = p.locator('.sp-ftypes').first()
        const r = await pop.boundingBox()
        await p.screenshot({ path: join(SHOTS, `newprop-${theme}.png`), clip: { x: Math.max(0, r.x - 20), y: Math.max(0, r.y - 120), width: 360, height: r.height + 190 } })
      }
      await p.getByRole('button', { name: 'Add', exact: true }).filter({ visible: true }).first().click()
      await p.waitForTimeout(200)
      const added = await p.evaluate(() => ({
        field: window.bento.doc.fields.find((f) => f.key === 'approved'),
        prop: window.bento.doc.pages.find((x) => x.id === 'i1').blocks.find((b) => b.key === 'approved'),
      }))
      ok(added.field?.vt === 'checkbox', `the new field is vt "checkbox" (${JSON.stringify(added.field)})`)
      ok(added.prop?.value === false && added.prop?.html === 'Approved: false', `and the page gets it unticked, as false (${JSON.stringify(added.prop)})`)

    })
    if (SHOTS) {
      await go(p, 'tracker')
      await p.screenshot({ path: join(SHOTS, `tracker-${theme}.png`) })
    }
    await ctx.close()
  }
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
