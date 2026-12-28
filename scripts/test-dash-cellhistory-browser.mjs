// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Cell history and Show changes in the built shell, driven by hand.
//
//   npm run build:single --prefix dash && node scripts/test-dash-cellhistory-browser.mjs
//
//   1. A spreadsheet cell is typed four times with an autosave version FORCED
//      after each (Playwright's clock: the 2.5 s debounce and the two-minute
//      version throttle are jumped, the real IndexedDB write is waited for).
//      The panel's "Show edit history" opens the dialog: Now is the fourth
//      value and the three before it are listed newest first, each "recorded"
//      at a time. The writer is "you, in this tab". ⌘⌥⇧H opens the same dialog.
//      Then E21 is typed 0.5, 50%, $300.50, 2026-03-04 the same way: Now and
//      every listed value read exactly as the formula bar read at the time,
//      and 50% after 0.5 — the same stored number — is its own step.
//   2. A second tab on the same file (the BroadcastChannel session) writes a
//      cell; the first tab's Cell history names that tab's presence name, not
//      "you". CONTROL: the first tab's own cell still says "you".
//   3. Version history → "Show changes" on the oldest version marks the cells
//      that differ (measured: the marked cells' boxes are on screen and carry
//      the ring), the chip counts them, and Hide clears every mark. CONTROL:
//      an untouched cell is never marked.
//
// node scripts/test-dash-cellhistory.ts holds the full decision table; this
// row proves the real panel, keys, dialog, grid paint and IndexedDB reach it.
import { NO_NET } from './lib/dash-no-net.mjs'
import { sampleShell } from './lib/dash-sample-shell.mjs'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = sampleShell(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href)

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: NO_NET })
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.clock.install()
  await page.goto(SHELL)
  await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
  await page.locator('.dx-tab', { hasText: 'Scratch' }).click()
  await page.waitForTimeout(300)
  const cellAt = (p, row, col) => p.locator(`.dg-row[data-row="${row}"] .dg-cell:not(.dg-gutter)`).nth(col)
  const versionCount = (p) => p.evaluate(() => new Promise((res) => {
    const docId = window.bento.doc.docId
    const req = indexedDB.open('bento-dash-autosave')
    req.onsuccess = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('versions')) { res(-1); return }
      const r = db.transaction('versions').objectStore('versions').index('docId').count(IDBKeyRange.only(docId))
      r.onsuccess = () => { res(r.result); db.close() }
      r.onerror = () => res(-2)
    }
    req.onerror = () => res(-3)
  }))
  const dbName = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))
  console.log(`  IndexedDB databases at boot: ${JSON.stringify(dbName)}`)

  // ---- 1. four values, a forced version after each
  console.log('\nfour edits, four kept versions')
  const typeAt = async (row, col, text) => {
    await cellAt(page, row, col).click()
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
  }
  const values = ['first draft', 'second draft', 'third draft', 'final']
  let before = Math.max(0, await versionCount(page))
  const keepVersion = async (row, col, v) => {
    await typeAt(row, col, v)
    await page.clock.fastForward('00:03')          // the 2.5 s autosave debounce fires
    await page.waitForFunction(async (n) => {
      const c = await new Promise((res) => {
        const req = indexedDB.open('bento-dash-autosave')
        req.onsuccess = () => {
          const db = req.result
          try {
            const r = db.transaction('versions').objectStore('versions').index('docId').count(IDBKeyRange.only(window.bento.doc.docId))
            r.onsuccess = () => { res(r.result); db.close() }
            r.onerror = () => res(0)
          } catch { res(0) }
        }
        req.onerror = () => res(0)
      })
      return c > n
    }, before, { timeout: 5000 }).catch(() => {})
    const now = await versionCount(page)
    ok(now === before + 1, `a version was kept after "${v}" (${before} → ${now})`)
    before = now
    await page.clock.fastForward('02:05')          // past the two-minute version throttle
  }
  for (const v of values) await keepVersion(20, 3, v)   // D21
  ok(await page.evaluate(() => window.bento.doc.sheets.find((s) => s.name === 'Scratch').cells.D21?.v) === 'final',
    'D21 holds the last value typed')

  await cellAt(page, 20, 3).click()
  await page.waitForTimeout(200)
  const openBtn = page.locator('.dx-hist-open')
  ok(await openBtn.count() === 1, 'the Cell panel has "Show edit history"')
  ok(await openBtn.evaluate((b) => b.scrollWidth <= b.clientWidth), 'and its label stays inside the button')
  await openBtn.click()
  await page.waitForSelector('.dx-hist .dx-hist-item', { timeout: 5000 }).catch(() => {})
  const dlg = await page.evaluate(() => {
    const card = document.querySelector('.dx-hist')
    if (!card) return null
    return {
      now: card.querySelector('.dx-hist-now')?.textContent,
      items: [...card.querySelectorAll('.dx-hist-item')].map((li) => ({
        v: li.querySelector('.dx-hist-v')?.textContent, at: li.querySelector('.dx-hist-at')?.textContent,
        h: li.getBoundingClientRect().height,
      })),
      by: card.querySelector('.dx-hist-by')?.textContent ?? null,
      cell: card.textContent.includes('Scratch!D21'),
    }
  })
  console.log(`  dialog: ${JSON.stringify(dlg)}`)
  ok(dlg?.cell, 'the dialog names the cell, Scratch!D21')
  ok(dlg?.now === 'final', `Now is the current value ("${dlg?.now}")`)
  const got = (dlg?.items ?? []).map((i) => i.v)
  ok(JSON.stringify(got.slice(0, 3)) === JSON.stringify(['third draft', 'second draft', 'first draft']),
    `the three prior values, newest first: ${JSON.stringify(got)}`)
  ok(got.slice(3).every((v) => v === '(empty)'), 'anything older is the empty cell, nothing invented')
  ok((dlg?.items ?? []).slice(0, 3).every((i) => /^recorded /.test(i.at ?? '') && i.h > 8),
    'each prior value is rendered with the time a version recorded it')
  ok(dlg?.by === 'Last changed by you, in this tab.', `the writer is this tab ("${dlg?.by}")`)
  await page.keyboard.press('Escape')
  ok(await page.locator('.dx-hist').count() === 0, 'Escape closes it')

  await cellAt(page, 20, 3).click()
  await page.keyboard.press('Control+Alt+Shift+KeyH')
  await page.waitForTimeout(200)
  ok(await page.locator('.dx-hist').count() === 1, 'Ctrl+Alt+Shift+H opens Cell history from the grid')
  await page.keyboard.press('Escape')

  // a cell nobody touched: no history, no writer
  await cellAt(page, 30, 8).click()
  await page.locator('.dx-hist-open').click()
  await page.waitForTimeout(400)
  const blank = await page.evaluate(() => ({
    n: document.querySelectorAll('.dx-hist-item').length,
    by: document.querySelector('.dx-hist-by')?.textContent ?? null,
    says: document.querySelector('.dx-hist')?.textContent.includes('No earlier values of this cell'),
  }))
  ok(blank.n === 0 && blank.by === null && blank.says,
    `CONTROL: an untouched cell lists nothing and names nobody (${JSON.stringify(blank)})`)
  await page.keyboard.press('Escape')

  // ---- 1b. entries whose FORMAT is part of what was typed (review finding:
  // history showed 50% as 0.5 and a typed date as '2026-03-04)
  console.log('\nentries shown as typed, format and all')
  // what the formula bar showed for E21 after each entry — the yardstick
  const barAt = async () => {
    await cellAt(page, 20, 4).click()
    await page.waitForTimeout(150)
    return page.evaluate(() => document.querySelector('.dx-fx-input')?.value ?? null)
  }
  const bars = []
  for (const v of ['0.5', '50%', '$300.50', '2026-03-04']) {
    await keepVersion(20, 4, v)                    // E21
    bars.push(await barAt())
  }
  console.log(`  formula bar after each entry: ${JSON.stringify(bars)}`)
  const bar = bars[bars.length - 1]
  await page.locator('.dx-hist-open').click()
  await page.waitForSelector('.dx-hist .dx-hist-item', { timeout: 5000 }).catch(() => {})
  const typedDlg = await page.evaluate(() => ({
    now: document.querySelector('.dx-hist-now')?.textContent,
    items: [...document.querySelectorAll('.dx-hist-item .dx-hist-v')].map((e) => e.textContent),
  }))
  console.log(`  dialog: ${JSON.stringify(typedDlg)}; formula bar: ${JSON.stringify(bar)}`)
  ok(typedDlg.now === '2026-03-04', `Now is the date as typed, no apostrophe ("${typedDlg.now}")`)
  ok(bar === typedDlg.now, `…and agrees with the formula bar (${JSON.stringify(bar)})`)
  ok(JSON.stringify(typedDlg.items.slice(0, 3)) === JSON.stringify(bars.slice(0, 3).reverse()),
    `every earlier value reads as the formula bar read then, newest first: ${JSON.stringify(typedDlg.items)}`)
  ok(typedDlg.items[1] === '50%' && typedDlg.items[2] === '0.5',
    '50% is shown as 50%, and 50% after 0.5 (the same stored number) is its own step')
  await page.keyboard.press('Escape')

  // ---- 2. a second tab writes; the first names it
  console.log('\nanother tab on the same file')
  // The same WORKBOOK (same docId), as a saved file: the starter mints a new
  // identity on every open, so two tabs of the bare shell are two workbooks.
  const dir = mkdtempSync(join(tmpdir(), 'dash-cellhistory-'))
  const file = join(dir, 'Rig.bento.html')
  writeFileSync(file, await page.evaluate(() => window.bento.serialize()))
  // the second tab announces a name of its own (shared storage: set before it boots)
  await page.evaluate(() => localStorage.setItem('bento-author', 'Rig Peer'))
  const page2 = await ctx.newPage()
  page2.on('pageerror', (e) => errors.push(e.message))
  await page2.goto(pathToFileURL(file).href)
  await page2.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
  await page2.locator('.dx-tab', { hasText: 'Scratch' }).click()
  await page2.waitForTimeout(300)
  await page.clock.fastForward('00:05')            // a presence heartbeat or two
  await page.waitForTimeout(300)
  await cellAt(page2, 22, 3).click()               // D23
  await page2.keyboard.type('from the other tab')
  await page2.keyboard.press('Enter')
  await page.waitForFunction(() => window.bento.doc.sheets.find((s) => s.name === 'Scratch').cells.D23?.v === 'from the other tab',
    null, { timeout: 5000 }).catch(() => {})
  const synced = await page.evaluate(() => window.bento.doc.sheets.find((s) => s.name === 'Scratch').cells.D23?.v)
  ok(synced === 'from the other tab', `the first tab received the second tab's write ("${synced}")`)
  const peerName = await page.evaluate(() => window.__sync.peers().map((p) => p.name))
  const a2 = await page2.evaluate(() => window.__sync.actor)
  const nameOf2 = await page.evaluate((a) => window.__sync.peers().find((p) => p.actor === a)?.name ?? null, a2)
  console.log(`  peers seen by tab 1: ${JSON.stringify(peerName)}; tab 2 is ${a2} → ${nameOf2}`)
  await page.bringToFront()
  await cellAt(page, 22, 3).click()
  await page.locator('.dx-hist-open').click()
  await page.waitForTimeout(300)
  const by2 = await page.locator('.dx-hist-by').textContent().catch(() => null)
  ok(nameOf2 === 'Rig Peer' && by2 === 'Last changed by Rig Peer.', `the other tab's write names its presence name ("${by2}")`)
  ok(by2 !== 'Last changed by you, in this tab.', 'CONTROL: it is not attributed to this tab')
  await page.keyboard.press('Escape')
  await page2.close()
  rmSync(dir, { recursive: true, force: true })

  // ---- 3. Show changes
  console.log('\nShow changes against the oldest version')
  await page.locator('.dxs-caret').click()
  await page.waitForTimeout(150)
  await page.locator('.dxs-menu .dxs-item', { hasText: 'Version history…' }).click()
  await page.waitForSelector('.dx-about-vershow', { timeout: 5000 }).catch(() => {})
  const shows = page.locator('.dx-about-vershow')
  ok(await shows.count() >= 4, `each kept version has "Show changes" (${await shows.count()})`)
  await shows.last().click()                       // oldest: D21 = "first draft"
  await page.waitForTimeout(300)
  const marks = await page.evaluate(() => {
    const marked = [...document.querySelectorAll('.dg-row .dg-cell.dg-changed')]
    return {
      cells: marked.map((c) => {
        const r = c.getBoundingClientRect()
        const row = c.closest('.dg-row')?.dataset.row
        const col = [...c.parentElement.querySelectorAll('.dg-cell:not(.dg-gutter)')].indexOf(c)
        return { row: Number(row), col, w: r.width, h: r.height, ring: getComputedStyle(c).boxShadow }
      }),
      chip: document.querySelector('.dx-changes-chip')?.textContent ?? null,
    }
  })
  console.log(`  marks: ${JSON.stringify(marks)}`)
  const has = (row, col) => marks.cells.some((c) => c.row === row && c.col === col)
  ok(has(20, 3), 'D21 (changed since the oldest version) is marked')
  ok(has(22, 3), 'D23 (written after it, by the other tab) is marked')
  ok(has(20, 4), 'E21 (typed after the oldest version) is marked')
  ok(!has(30, 8) && !has(19, 3), 'CONTROL: untouched cells are not marked')
  ok(marks.cells.every((c) => c.w > 10 && c.h > 10 && c.ring && c.ring !== 'none'),
    'every marked cell is on screen with the ring painted')
  ok(/^3 cell\(s\) changed since /.test(marks.chip ?? ''), `the chip counts them ("${marks.chip}")`)
  await page.locator('.dx-changes-chip button').click()
  await page.waitForTimeout(200)
  ok(await page.locator('.dg-changed').count() === 0 && await page.locator('.dx-changes-chip').count() === 0,
    'Hide changes clears every mark and the chip')

  ok(errors.length === 0, `no page errors (${errors.join(' | ')})`)
} catch (e) {
  failures++
  console.log(`  FAIL  threw: ${e.stack || e}`)
} finally {
  await browser.close()
}

console.log(failures === 0 ? `\nALL PASS (${checks} checks)` : `\n${failures} FAILURES of ${checks} checks`)
process.exit(failures ? 1 : 0)
