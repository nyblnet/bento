// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The starter showcase, in the packaged document: an empty file boots into a
// workbook that SHOWS the product, every part of it opens without an error,
// and it still boots inside its budget.
//
//   npm run build:single --prefix dash && node scripts/test-dash-starter-browser.mjs
//
// WHAT THIS PROVES, each with a measurement rather than a read-back:
//   1. BOOT. The single-file build with no document opens the showcase —
//      Pipeline, Welcome and By region tabs, a stored dashboard and a story —
//      with no page error, and the time from navigation to the first painted
//      cell is inside BOOT_BUDGET_MS (median of three) AND within
//      STARTER_OVERHEAD of the same shell booting a one-cell workbook in the
//      same browser — the relative bound is the one machine load cannot move.
//   2. PIPELINE renders all 24 deals, its totals row reads the dataset's sum,
//      and the biggest deal carries a comment marker that opens its thread.
//   3. WELCOME computes across sheets (B4, B7, B10 are the numbers
//      test-dash-starter.ts derives by arithmetic) and every line of its tour
//      is FULLY VISIBLE — measured as rendered width, in every locale, because
//      a sentence cut off at "fills its…" is a tour that does not teach.
//   4. BY REGION opens as a pivot whose grand total equals Pipeline's.
//   5. THE DASHBOARD paints bars with real height, and a trusted click ON a
//      bar cross-filters the KPIs to that region. (It did not: the bar was
//      drawn over its pick band and swallowed the click — dashboard.css.)
//   6. THE STORY presents, and its caption walks all four steps.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { watchScreen } from './lib/dash-exact.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const SHELL = new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href
/**
 * Navigation to the first painted cell. The starter was ~93 ms of a boot
 * measured at 250–450 ms end to end on a shared runner; this budget is the
 * line a starter that grew a thousand rows, or a sheet that computes on boot
 * what it should compute on open, would cross — not a tuning of today's noise.
 */
const BOOT_BUDGET_MS = 2000
/** What the showcase may cost over a one-sheet, one-row workbook: ×1.5 + 150 ms. */
const STARTER_OVERHEAD = (minimal) => minimal * 1.5 + 150
// the numbers test-dash-starter.ts computes by hand from the same 24 deals
const TOTAL = '£285,800'
const WON = '£130,050'
const GAP = '£65,395'

async function section(name, run) {
  console.log(`\n${name}\n`)
  try { await run() } catch (e) { ok(false, `the block ran to the end (${String(e?.message ?? e).split('\n')[0]})`) }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
await watchScreen(browser)

async function open(lang = 'en', url = SHELL) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.routeWebSocket(/.*/, (ws) => ws.close())
  await ctx.addInitScript((l) => {
    try { localStorage.setItem('bento-lang', l) } catch {}
    // the first painted cell, timed from navigation start by the page itself
    new MutationObserver((_, mo) => {
      if (document.querySelector('.dg-cell')) { window.__firstCell = performance.now(); mo.disconnect() }
    }).observe(document, { childList: true, subtree: true })
  }, lang)
  const page = await ctx.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => d.dismiss())
  await page.goto(url)
  const booted = await page.waitForFunction(() => window.bento?.doc && window.__firstCell, null, { timeout: 8000 })
    .then(() => true, () => false)
  await page.waitForTimeout(150)
  return { ctx, page, errors, booted }
}

const tab = (page, i) => page.locator('.dx-tab').nth(i).click().then(() => page.waitForTimeout(250))
const cellSel = (r, c) => `.dg-sizer .dg-row[data-row="${r}"] .dg-cell[data-ci="${c}"]`
const text = (page, sel) => page.$eval(sel, (e) => e.textContent.trim()).catch(() => null)

try {
  await section('1 · an empty file boots into the showcase, inside its budget', async () => {
    const times = []
    for (let i = 0; i < 3; i++) {
      const { ctx, page, errors, booted } = await open()
      const r = await page.evaluate(() => ({
        t: window.__firstCell,
        tabs: [...document.querySelectorAll('.dx-tab')].map((x) => x.textContent.trim()),
        kinds: window.bento.doc.sheets.map((s) => s.kind),
        views: (window.bento.doc.views ?? []).length,
        steps: (window.bento.doc.story?.steps ?? []).length,
        refused: /could not start/i.test(document.body.innerText),
      }))
      times.push(r.t)
      if (i === 0) {
        ok(booted && !r.refused && errors.length === 0, `the shell with no document boots (errors: ${errors.join(' | ') || 'none'})`)
        ok(r.tabs.length === 3 && /Pipeline/.test(r.tabs[0]) && /Welcome/.test(r.tabs[1]) && /By region/.test(r.tabs[2]),
          `three tabs: ${r.tabs.join(' · ')}`)
        ok(r.kinds.join() === 'table,canvas,pivot', `a dataset, a spreadsheet and a pivot (${r.kinds.join(', ')})`)
        ok(r.views === 1 && r.steps === 4, `a stored dashboard and a four-step story (${r.views}, ${r.steps})`)
      }
      await ctx.close()
    }
    times.sort((a, b) => a - b)
    ok(times[1] < BOOT_BUDGET_MS, `first painted cell at ${Math.round(times[1])} ms (median of ${times.map(Math.round).join(' / ')}), under ${BOOT_BUDGET_MS} ms`)

    // the same shell with a one-cell workbook spliced in, timed the same way
    const shell = readFileSync(fileURLToPath(SHELL), 'utf8')
    const BLOCK = /(<script type="application\/bento\+json" id="bento-doc">)([\s\S]*?)(<\/script>)/
    if (!BLOCK.test(shell)) throw new Error('#bento-doc not found in the built shell')
    const tiny = JSON.stringify({
      format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId: 'starter-rig-minimal', title: 'Minimal',
      sheets: [{ id: 'sh', kind: 'table', name: 'Data', rids: [[1, 1]], nextRid: 2, columns: [{ id: 'v', name: 'Value', type: 'number' }], data: { v: { enc: 'raw', v: [42] } }, steps: [] }],
    })
    const dir = mkdtempSync(join(tmpdir(), 'dash-starter-'))
    const file = join(dir, 'minimal.bento.html')
    writeFileSync(file, shell.replace(BLOCK, (_, a, _b, c) => a + tiny + c))
    const base = []
    for (let i = 0; i < 3; i++) {
      const o = await open('en', pathToFileURL(file).href)
      base.push(await o.page.evaluate(() => window.__firstCell))
      await o.ctx.close()
    }
    rmSync(dir, { recursive: true, force: true })
    base.sort((a, b) => a - b)
    ok(times[1] <= STARTER_OVERHEAD(base[1]),
      `and the showcase costs at most ×1.5 + 150 ms over a one-cell workbook (${Math.round(times[1])} vs ${Math.round(base[1])} ms)`)
  })

  await section('2 · Pipeline: every deal, its totals, and a comment', async () => {
    const { ctx, page, errors } = await open()
    const rows = await page.$$eval('.dg-sizer .dg-row[data-row]', (rs) => new Set(rs.map((r) => r.dataset.row)).size)
    ok(rows >= 24, `24 deals render (${rows} rows painted)`)
    const foot = await page.$$eval('.dg-agg', (a) => a.map((x) => x.parentElement.textContent.trim()))
    ok(foot.some((s) => s.includes(TOTAL)), `the totals row reads ${TOTAL} (${foot.filter(Boolean).join(' · ')})`)
    const mark = page.locator(`${cellSel(5, 3)} .dxc-mark`)
    ok(await mark.count() === 1, 'the biggest deal (row 6, Value) carries a comment marker')
    const box = await mark.boundingBox()
    ok(!!box && box.width > 2 && box.height > 2, `and the marker is on screen (${box ? `${Math.round(box.width)}×${Math.round(box.height)}` : 'no box'})`)
    await mark.click()
    await page.waitForTimeout(250)
    const thread = await page.$eval('.dxc-pop', (e) => e.textContent).catch(() => '')
    ok(/Biggest deal of the quarter/.test(thread) && /signing on the 24th/.test(thread),
      'clicking it opens the thread — the question and its answer')
    ok(errors.length === 0, `no page errors (${errors.join(' | ') || 'none'})`)
    await ctx.close()
  })

  await section('3 · Welcome: it computes across sheets, and its tour is readable in every language', async () => {
    const { ctx, page, errors } = await open()
    await tab(page, 1)
    ok(await text(page, cellSel(3, 1)) === TOTAL, `B4 =SUM(Pipeline!D1:D24) shows ${TOTAL} (${await text(page, cellSel(3, 1))})`)
    ok(await text(page, cellSel(6, 1)) === WON, `B7 =SUMIF(…"Won"…) shows ${WON} (${await text(page, cellSel(6, 1))})`)
    ok(await text(page, cellSel(9, 1)) === GAP, `B10, the gap to target, shows ${GAP} (${await text(page, cellSel(9, 1))})`)
    ok(errors.length === 0, `no page errors (${errors.join(' | ') || 'none'})`)
    await ctx.close()

    const LOCALES = ['en', 'de', 'es', 'fr', 'it', 'pt', 'ja', 'zh-Hans', 'zh-Hant']
    for (const lang of LOCALES) {
      const o = await open(lang)
      await tab(o.page, 1)
      const r = await o.page.evaluate(() => {
        const cut = []
        let n = 0
        for (let row = 2; row <= 12; row++) {
          const c = document.querySelector(`.dg-sizer .dg-row[data-row="${row}"] .dg-cell[data-ci="3"]`)
          if (!c || !c.textContent.trim()) continue
          n++
          // RENDERED geometry: the text's own box against the cell's box. A
          // tip wraps, so a line too long shows up as a THIRD line that falls
          // below the row, not as width.
          const range = document.createRange()
          range.selectNodeContents(c)
          const tr = range.getBoundingClientRect()
          const cr = c.getBoundingClientRect()
          if (tr.width > cr.width + 1 || tr.bottom > cr.bottom + 1 || tr.top < cr.top - 1 ||
            c.scrollWidth > c.clientWidth + 1 || c.scrollHeight > c.clientHeight + 1) {
            cut.push(`${row + 1}: ${c.textContent.slice(0, 40)}… (${Math.round(tr.width)}×${Math.round(tr.height)} in ${Math.round(cr.width)}×${Math.round(cr.height)})`)
          }
        }
        return { n, cut, total: document.querySelector('.dg-sizer .dg-row[data-row="3"] .dg-cell[data-ci="1"]')?.textContent.trim() }
      })
      ok(r.n >= 10 && r.cut.length === 0,
        `[${lang}] all ${r.n} lines of the tour fit their cell${r.cut.map((s) => `\n          cut: ${s}`).join('')}`)
      ok(/285/.test(r.total ?? '') && o.errors.length === 0,
        `[${lang}] the translated sheet name still computes the total (${r.total}), no page errors${o.errors.length ? ': ' + o.errors.join(' | ') : ''}`)
      await o.ctx.close()
    }
  })

  await section('4 · By region: a pivot whose grand total is the dataset’s', async () => {
    const { ctx, page, errors } = await open()
    await tab(page, 2)
    const grand = await page.evaluate(() => {
      const tr = [...document.querySelectorAll('.dx-pivotview .dxp-r.dxp-grand')].pop()
      const tds = tr ? tr.querySelectorAll('td') : []
      return tds.length ? tds[tds.length - 1].textContent.trim() : null
    })
    ok(grand === TOTAL, `the pivot's grand total is ${TOTAL} (${grand})`)
    const leaves = await page.$$eval('.dx-pivotview .dxp-r.dxp-leaf th', (t) => t.map((x) => x.textContent.trim()))
    ok(leaves.join('|') === 'North|South|East', `one row per region (${leaves.join(', ')})`)
    ok(errors.length === 0, `no page errors (${errors.join(' | ') || 'none'})`)
    await ctx.close()
  })

  await section('5 · the dashboard paints, and a click cross-filters', async () => {
    const { ctx, page, errors } = await open()
    await page.locator('[data-act="dashboard"]').click()
    await page.waitForTimeout(400)
    const kpi = () => page.$$eval('.dx-dash .dbx-value', (v) => v.map((x) => x.textContent.trim()))
    const before = await kpi()
    ok(before[0] === TOTAL && before[2] === '24', `the KPIs read ${TOTAL} and 24 deals (${before.join(' · ')})`)
    const bars = await page.$$eval('.dx-dash .dbx-bar', (b) => b.map((x) => x.getBoundingClientRect().height))
    ok(bars.length >= 6 && bars.every((h) => h > 4), `the region chart paints ${bars.length} bars, each with height (${bars.map(Math.round).join(', ')})`)
    // a TRUSTED click at the bar's centre — whatever the chart layers on top
    // of the bar to take the hit is what a reader's click reaches too
    const b0 = await page.locator('.dx-dash .dbx-bar').first().boundingBox()
    await page.mouse.click(b0.x + b0.width / 2, b0.y + b0.height / 2)
    await page.waitForTimeout(300)
    const after = await kpi()
    // ON the bar, not the empty band above it: the bar used to swallow the
    // click, so the one place a reader actually clicks did nothing
    ok(after[0] === '£109,450' && after[2] === '8',
      `clicking the North bar filters the other tiles to North — £109,450 over 8 deals (${after.join(' · ')})`)
    ok(errors.length === 0, `no page errors (${errors.join(' | ') || 'none'})`)
    await ctx.close()
  })

  await section('6 · the story presents all four steps', async () => {
    const { ctx, page, errors } = await open()
    await page.locator('[data-act="story"]').click()
    await page.waitForTimeout(300)
    await page.locator('.ds-editor [data-act="present"]').click()
    await page.waitForTimeout(400)
    const caps = []
    for (let i = 0; i < 4; i++) {
      caps.push(await page.$eval('.ds-overlay .ds-cap-text', (e) => e.textContent.trim()).catch(() => ''))
      await page.keyboard.press('ArrowRight')
      await page.waitForTimeout(500)
    }
    ok(caps.length === 4 && new Set(caps).size === 4 && caps.every(Boolean), `four captions, one per step:\n          ${caps.join('\n          ')}`)
    const stage = await page.$eval('.ds-overlay .ds-stage', (e) => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height } }).catch(() => null)
    ok(!!stage && stage.w > 200 && stage.h > 100, `the chart stage has a real size (${stage ? `${Math.round(stage.w)}×${Math.round(stage.h)}` : 'none'})`)
    ok(errors.length === 0, `no page errors while presenting (${errors.join(' | ') || 'none'})`)
    await ctx.close()
  })

  await section('7 · the tour names only what is on screen — today, and with the insert tools icon-only', async () => {
    // A tour line that says "Press Dashboard" is a lie once the bar hides that
    // word: #1149 makes the insert group icon-only, and clicking by data-act
    // (as §5 and §6 do) would stay green through it. So read the TOUR and the
    // BAR as a reader does: no line may quote a bar label whose word is not
    // visible, and the feature a line names must be the one the button's hover
    // title names. Run twice: as shipped, and with #1149's rule injected.
    const { ctx, page, errors } = await open()
    const audit = () => page.evaluate(() => {
      const tour = Object.entries(window.bento.doc.sheets[1].cells)
        .filter(([k, c]) => /^D\d+$/.test(k) && typeof c.v === 'string').map(([, c]) => c.v)
      const hidden = [...document.querySelectorAll('.dx-bar .dx-btn')].map((b) => {
        const s = b.querySelector(':scope > span')
        const r = s ? s.getBoundingClientRect() : null
        return { word: s?.textContent.trim() ?? '', seen: !!r && r.width > 0 && r.height > 0 }
      }).filter((x) => x.word && !x.seen).map((x) => x.word)
      const quoted = tour.flatMap((line) => hidden.filter((w) => new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'u').test(line)).map((w) => `${w} ← "${line}"`))
      const title = (act) => document.querySelector(`.dx-bar [data-act="${act}"]`)?.getAttribute('title') ?? ''
      return { tour, hidden, quoted, dash: title('dashboard'), story: title('story') }
    })
    const a = await audit()
    ok(a.tour.length >= 10, `the tour has its lines (${a.tour.length})`)
    ok(a.quoted.length === 0, `as shipped, no tour line quotes a hidden bar label (${a.quoted.join('; ') || 'none'})`)
    ok(a.tour.some((l) => /the dashboard from the top bar/.test(l)) && /dashboard/i.test(a.dash),
      `the tour's "dashboard" is what the button's hover title names ("${a.dash}")`)
    ok(a.tour.some((l) => /the data story from the top bar/.test(l)) && /data story/i.test(a.story),
      `the tour's "data story" is what the button's hover title names ("${a.story}")`)
    // #1149's rule, verbatim (origin/dash-format-strip dash/src/styles.css)
    await page.addStyleTag({ content: '.dx-bar .dx-insert > .dx-btn > span { display: none; }' })
    await page.waitForTimeout(50)
    const b = await audit()
    ok(b.hidden.includes('Dashboard') && b.hidden.includes('Story'), `with the insert tools icon-only, their words are gone (${b.hidden.join(', ')})`)
    ok(b.quoted.length === 0, `and still no tour line quotes one (${b.quoted.join('; ') || 'none'})`)
    ok(errors.length === 0, `no page errors (${errors.join(' | ') || 'none'})`)
    await ctx.close()
  })
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
