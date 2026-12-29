// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Adding, deleting, reordering and undoing whole sheets converges between two
// live copies of one workbook — in the built shell.
//
//   npm run build:single --prefix dash && node scripts/test-dash-sheetsync-browser.mjs
//
// node scripts/test-dash-sheetsync.ts holds the engine's convergence rows; this
// proves the real app's path: two pages open the SAME file, so their sessions
// meet on the same-machine BroadcastChannel, and one of them changes the sheet
// list through the tab strip's ＋ menu and the store patches the tab strip,
// Convert to range and undo commit. After each step both copies must list the
// same sheets in the same order, and a deleted sheet must stay deleted.
//
// What it caught: a new sheet reached the other copy with no order key and
// sorted FIRST there; a deleted one was kept by the other copy; a reorder did
// not travel at all.
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { watchScreen } from './lib/dash-exact.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = fileURLToPath(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url))
const BLOCK = /<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const dir = mkdtempSync(join(tmpdir(), 'dash-sheetsync-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
await watchScreen(browser)
try {
  const ctx = await browser.newContext()
  // file:// only: the relay is never reached, the BroadcastChannel is the wire
  await ctx.route('**/*', (route) => (/^(file|data|blob):/.test(route.request().url()) ? route.continue() : route.abort()))
  await ctx.routeWebSocket(/.*/, (ws) => ws.close())

  // the starter workbook, under a docId of our own and without the starter's
  // collab block (two files sharing those credentials would be one room)
  const p0 = await ctx.newPage()
  await p0.goto('file://' + SHELL)
  await p0.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
  const starter = await p0.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc)))
  await p0.close()
  const { collab: _drop, ...rest } = starter
  const doc = {
    ...rest,
    docId: `zq-sheetsync-${Date.now().toString(36)}`,
    sheets: [
      ...rest.sheets,
      { id: 'zq-c2', name: 'Scratch', kind: 'canvas', cells: { A1: { v: 'note' } } },
      // sorts BEFORE zq-c2 by id: an order-key tie between them would be
      // broken the wrong way on the peer (step 7)
      { id: 'aa-c3', name: 'Later', kind: 'canvas', cells: { A1: { v: 'n3' } } },
    ],
  }
  const shell = readFileSync(SHELL, 'utf8')
  const json = JSON.stringify(doc).replace(/</g, '\\u003c')
  const out = shell.replace(BLOCK, () => '<script type="application/bento+json" id="bento-doc">\n' + json + '\n</scr' + 'ipt>')
  if (out === shell) throw new Error('splice failed')
  const file = join(dir, 'sheetsync.bento.html')
  writeFileSync(file, out)

  const A = await ctx.newPage()
  const B = await ctx.newPage()
  const errors = []
  for (const p of [A, B]) p.on('pageerror', (e) => errors.push(String(e)))
  await A.goto('file://' + file)
  await B.goto('file://' + file)
  for (const p of [A, B]) await p.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))

  const ids = (p) => p.evaluate(() => window.bento.doc.sheets.map((s) => s.id).join(','))
  /** wait until both copies list the same sheets; false on timeout */
  const agree = async (pred = () => true) => {
    for (let i = 0; i < 60; i++) {
      const [a, b] = [await ids(A), await ids(B)]
      if (a === b && pred(a)) return true
      await A.waitForTimeout(50)
    }
    return false
  }
  // let the two sessions find each other
  await A.waitForTimeout(300)
  const start = await ids(A)
  ok(start === (await ids(B)) && start.endsWith(',zq-c2,aa-c3'), `both copies open on the same sheets: ${start}`)

  // 1. ＋ through the tab strip (appends a spreadsheet in one click)
  await A.click('.dx-tab-add')
  const afterAdd = await ids(A)
  const added = afterAdd.split(',').find((id) => !start.split(',').includes(id))
  ok(!!added && afterAdd.endsWith(`,${added}`), `A added a spreadsheet at the end: ${afterAdd}`)
  ok(await agree((s) => s.includes(added)), `B lists it in the same place (A ${await ids(A)} / B ${await ids(B)})`)

  // 2. B writes into the new sheet; A sees it
  await B.evaluate((id) => window.bento.commit({ op: 'setCanvasCells', sheet: id, cells: { B2: { v: 4242 } } }), added)
  let seen = false
  for (let i = 0; i < 60 && !seen; i++) {
    seen = await A.evaluate((id) => window.bento.doc.sheets.find((s) => s.id === id)?.cells?.B2?.v === 4242, added)
    if (!seen) await A.waitForTimeout(50)
  }
  ok(seen, 'B\'s edit inside the new sheet reached A')

  // 3. A reorders (the tab drag commits this patch)
  const reversed = (await ids(A)).split(',').reverse()
  await A.evaluate((order) => window.bento.commit({ op: 'reorderSheets', order }), reversed)
  ok(await agree((s) => s === reversed.join(',')), `the reorder reached B and held on A (A ${await ids(A)} / B ${await ids(B)})`)

  // 4. A deletes the scratch sheet (the tab menu's Delete commits this patch)
  await A.evaluate(() => window.bento.commit({ op: 'setSheet', id: 'zq-c2', sheet: undefined }))
  ok(await agree((s) => !s.split(',').includes('zq-c2')), `the delete reached B (A ${await ids(A)} / B ${await ids(B)})`)
  // B keeps editing; the deleted sheet must not come back to either copy
  await B.evaluate((id) => window.bento.commit({ op: 'setCanvasCells', sheet: id, cells: { C3: { v: 1 } } }), added)
  await A.waitForTimeout(300)
  ok(!(await ids(A)).split(',').includes('zq-c2') && !(await ids(B)).split(',').includes('zq-c2'),
    `the deleted sheet stayed deleted on both (A ${await ids(A)} / B ${await ids(B)})`)

  // 5. undo the delete: back on both, in the same place
  const before = reversed.join(',')
  await A.evaluate(() => window.bento.undo())
  ok(await agree((s) => s === before), `undo restored it in place on both (A ${await ids(A)} / B ${await ids(B)})`)

  // 6. undo the reorder and the add: B follows. B has written in the added sheet, so it stays (docs/dash-collab.md §6.4)…
  await A.evaluate(() => window.bento.undo())
  await A.evaluate(() => { for (let i = 0; i < 6; i++) window.bento.undo() })
  ok(await agree((s) => s.split(',').includes(added)) && await A.evaluate((id) => window.bento.doc.sheets.find((s) => s.id === id)?.cells?.B2?.v === 4242, added), `undoing the add left the sheet that B has written in, on both (A ${await ids(A)} / B ${await ids(B)})`)
  // …and one that nobody has touched is gone from both
  await A.evaluate(() => window.bento.commit({ op: 'setSheet', id: 'fresh-1', sheet: { id: 'fresh-1', name: 'Fresh', kind: 'canvas', cells: {} } }))
  const came = await agree((s) => s.split(',').includes('fresh-1'))
  await A.evaluate(() => window.bento.undo())
  ok(came && await agree((s) => !s.split(',').includes('fresh-1')), `undoing the add of an untouched sheet removed it from B too (A ${await ids(A)} / B ${await ids(B)})`)

  // 7. two sheets deleted in ONE commit (Start from scratch's shape), then
  // undone: the undo re-adds both in one batch, and each re-insert needs its
  // own order key or B tie-breaks them by id (aa-c3 before zq-c2)
  const before7 = await ids(A)
  ok(await agree((s) => s === before7) && /zq-c2,aa-c3/.test(before7), `both copies agree before the batch delete: ${before7}`)
  // A is LOOKING at one of the two, so the grid has to flee past both
  // (tabs.ts beforePatch) — fleeing onto the other one threw mid-commit
  await A.click('.dx-tab[data-sheet="zq-c2"]')
  await A.waitForTimeout(100)
  await A.evaluate(() => window.bento.commit([{ op: 'setSheet', id: 'zq-c2', sheet: undefined }, { op: 'setSheet', id: 'aa-c3', sheet: undefined }]))
  ok(await agree((s) => !/zq-c2|aa-c3/.test(s)), `the batch delete reached B (A ${await ids(A)} / B ${await ids(B)})`)
  await A.evaluate(() => window.bento.undo())
  ok(await agree((s) => s === before7), `undoing it restored both sheets in their order on both (A ${await ids(A)} / B ${await ids(B)})`)
  // and a further edit from B (a structural re-sort on A) keeps it
  await B.evaluate(() => window.bento.commit({ op: 'setCanvasCells', sheet: 'aa-c3', cells: { B2: { v: 1 } } }))
  await A.waitForTimeout(300)
  ok((await ids(A)) === before7 && (await ids(B)) === before7, `the order held after a further edit (A ${await ids(A)} / B ${await ids(B)})`)

  // the tab strips show what the documents say
  const tabs = async (p) => p.evaluate(() => [...document.querySelectorAll('.dx-tab')].map((t) => t.textContent.trim()).join('|'))
  ok((await tabs(A)) === (await tabs(B)), `both tab strips show the same tabs in the same order (${await tabs(A)} / ${await tabs(B)})`)
  await A.click('.dx-tab[data-sheet="sheet-scratch"]') // (its formulas are looked at, at the end)
  // What somebody typed and a colleague deleted is said until it is answered: the next notice stands beside it, and neither goes by itself.
  {
    for (const n of ['gone1', 'gone2']) await A.evaluate((id) => window.bento.commit({ op: 'setSheet', id, sheet: { id, name: id, kind: 'canvas', cells: {} } }), n)
    await agree((s) => s.includes('gone2'))
    for (const n of ['gone1', 'gone2']) await B.evaluate((id) => window.bento.commit({ op: 'setCanvasCells', sheet: id, cells: { A1: { v: `typed <b>in</b> ${id}` } } }), n)
    await A.waitForTimeout(300)
    for (const n of ['gone1', 'gone2']) await A.evaluate((id) => window.bento.commit({ op: 'setSheet', id }), n)
    await agree((s) => !s.includes('gone'))
    const said = () => B.evaluate(() => [...document.querySelectorAll('.dx-findings .dx-f')].map((e) => e.textContent.match(/typed <b>in<\/b> (gone\d)/)?.[1] ?? ''))
    for (let i = 0; i < 40 && (await said()).length < 2; i++) await B.waitForTimeout(50)
    ok((await said()).join() === 'gone1,gone2', `B is told of both, as text: ${await said()}`)
    ok(await B.locator('.dx-findings .dx-f').first().isVisible(), 'and sees it')
    await B.locator('.dx-findings .dx-f-act').first().click()
    ok((await said()).join() === 'gone2', `OK takes away the one it stands at: ${await said()}`)
    await B.locator('.dx-findings .dx-f-act').first().click()
    ok((await said()).length === 0 && !(await B.locator('.dx-findings').isVisible()), 'and then the other')
  }

  ok(!errors.length, `no page errors: ${errors.join(' | ')}`)
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}

console.log(`\n${failures ? `${failures} FAILED` : 'all passed'} (${checks} checks)`)
if (failures) process.exit(1)
