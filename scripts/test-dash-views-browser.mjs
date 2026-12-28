// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Table views in the packaged document: the switcher, a saved grid view, a
// kanban and a calendar, driven with the real mouse and keyboard.
//
//   npm run build:single --prefix dash && node scripts/test-dash-views-browser.mjs
//
// WHAT THIS PROVES, on the starter workbook's Pipeline table:
//   1. a table shows the view bar ("All rows" pressed); a spreadsheet does not;
//   2. New view ▸ Kanban stacks by Stage (its validation list): lanes Won, Open,
//      Lost and No value, each card count equal to the rows holding it;
//   3. dragging a card to another lane with the MOUSE writes that row's Stage
//      cell — one patch — and ⌘Z puts it back (the board's keys pass undo);
//   4. ＋ Add a card in a lane adds ONE row holding the title and the lane;
//      one ⌘Z removes it;
//   5. a saved GRID view keeps a filter: filter Stage, make the view, switch to
//      All rows (every row back) and back (the filter is back), and the view
//      in the file holds it; Hide fields hides a column in that view only;
//   6. a calendar on Closed: drag a record to another day writes that day;
//   7. rename and delete a view; the document's view list is written each time
//      and the deleted view's chip goes;
//   8. leaving for a spreadsheet tab hides the bar, and coming back puts the
//      grid view's filter back (a sheet switch clears the grid's filters).
//   9. a collaborator's view write (a new view made the file's default) does
//      not switch THIS reader's screen onto it;
//  10. a row inserted while a card is in the air does not retarget the drop:
//      the dragged RECORD lands in the lane under the pointer, nothing else
//      changes.
// DASH_SHELL=<path> runs it against another build (the fails-on-old-code check).
import { NO_NET } from './lib/dash-no-net.mjs'
import { sampleShell } from './lib/dash-sample-shell.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const SHELL = process.env.DASH_SHELL
  ? new URL(`file://${process.env.DASH_SHELL}`).href
  : sampleShell(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href)
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: NO_NET })
const errors = []

async function fresh() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(SHELL)
  await page.waitForSelector('.dg-h[data-col]')
  await page.waitForTimeout(300)
  return { ctx, page }
}

async function center(page, loc) {
  const b = await loc.boundingBox()
  if (!b) throw new Error('no box')
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
/** a real press-move-release, in steps, so the drag threshold is crossed */
async function drag(page, from, to) {
  const a = await center(page, from)
  const b = await center(page, to)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(a.x + ((b.x - a.x) * i) / 8, a.y + ((b.y - a.y) * i) / 8)
  await page.mouse.up()
  await page.waitForTimeout(120)
}
const pipeline = (page) => page.evaluate(() => {
  const s = window.bento.doc.sheets.find((x) => x.id === 'sheet-pipeline')
  const read = (d, i) => d.enc === 'dict' ? (d.idx[i] === null ? null : d.dict[d.idx[i]]) : d.v[i]
  const rids = []
  for (const [st, n] of s.rids) for (let i = 0; i < n; i++) rids.push(st + i)
  return {
    rids,
    stage: rids.map((_, i) => read(s.data.stage, i)),
    region: rids.map((_, i) => read(s.data.region, i)),
    closed: rids.map((_, i) => read(s.data.closed, i)),
    views: s.tableViews ?? null,
  }
})
const lanes = (page) => page.$$eval('.dxv-lane', (els) => els.map((l) => ({
  name: l.querySelector('.dxv-lane-name').textContent,
  n: Number(l.querySelector('.dxv-lane-n').textContent),
  cards: l.querySelectorAll('.dxv-card').length,
})))
const gridRows = (page) => page.$$eval('.dg-sizer .dg-row[data-rid]', (els) => els.length)
const headers = (page) => page.$$eval('.dg-h[data-col]', (els) => els.map((e) => e.dataset.col))
const newView = async (page, kind) => {
  await page.locator('.dxv-new').click()
  await page.locator(`.dxv-pop [data-kind="${kind}"]`).click()
  await page.waitForTimeout(150)
}

try {
  {
    const { ctx, page } = await fresh()
    console.log('\nthe bar')
    ok(await page.locator('.dx-viewbar').isVisible(), 'a table shows the view bar')
    ok(await page.locator('.dxv-chip[data-view=""]').getAttribute('aria-pressed') === 'true', '"All rows" is the view on screen')

    console.log('\nkanban by Stage')
    const before = await pipeline(page)
    await newView(page, 'kanban')
    ok(await page.locator('.dxv-board').isVisible(), 'the board covers the grid')
    const l1 = await lanes(page)
    const count = (v) => before.stage.filter((x) => x === v).length
    ok(JSON.stringify(l1.map((l) => l.name)) === JSON.stringify(['Won', 'Open', 'Lost', 'No value']),
      `lanes are Stage's list in order, then No value (${l1.map((l) => l.name).join(', ')})`)
    ok(l1[0].n === count('Won') && l1[1].n === count('Open') && l1[2].n === count('Lost') && l1[3].n === 0,
      `lane counts are the rows holding each stage (${l1.map((l) => l.n).join(', ')} vs ${count('Won')}, ${count('Open')}, ${count('Lost')}, 0)`)
    ok(l1.every((l) => l.cards === l.n), 'every lane draws one card per row')
    const v1 = (await pipeline(page)).views
    ok(v1?.length === 1 && v1[0].kind === 'kanban' && v1[0].by === 'stage', `the file holds one kanban view by stage (${JSON.stringify(v1)})`)
    const title = await page.locator('.dxv-lane').nth(1).locator('.dxv-card-title').first().textContent()
    ok(before.region.includes(title), `a card's title is the record's first field (${title})`)

    console.log('\ndrag a card to another lane')
    const openCard = page.locator('.dxv-lane').nth(1).locator('.dxv-card').first()
    const row = Number(await openCard.getAttribute('data-row'))
    ok(before.stage[row] === 'Open', `the card is an Open row (row ${row})`)
    await drag(page, openCard, page.locator('.dxv-lane').nth(0).locator('.dxv-lane-body'))
    const after = await pipeline(page)
    ok(after.stage[row] === 'Won', `the drop wrote Stage = Won on that row (${after.stage[row]})`)
    ok(after.stage.filter((x, i) => x !== before.stage[i]).length === 1, 'and no other cell')
    const l2 = await lanes(page)
    ok(l2[0].n === count('Won') + 1 && l2[1].n === count('Open') - 1, `the card moved lanes (${l2.map((l) => l.n).join(', ')})`)
    await page.mouse.click(5, 890) // off the board: the keys are the app's
    await page.keyboard.press(`${MOD}+z`)
    await page.waitForTimeout(120)
    ok((await pipeline(page)).stage[row] === 'Open', '⌘Z puts the card back in one step')
    ok((await lanes(page))[1].n === count('Open'), 'and the board redraws it in Open')
    await page.keyboard.press('x')
    await page.waitForTimeout(80)
    ok(JSON.stringify((await pipeline(page)).region) === JSON.stringify(before.region) && !(await page.locator('.dg-editing').count()),
      'a letter typed with the board up does not edit the grid hidden under it')

    console.log('\nadd a card in a lane')
    await page.locator('.dxv-lane').nth(2).locator('.dxv-add').click()
    await page.keyboard.type('Zed')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(150)
    const added = await pipeline(page)
    ok(added.rids.length === before.rids.length + 1, `one row was added (${added.rids.length})`)
    ok(added.region.at(-1) === 'Zed' && added.stage.at(-1) === 'Lost', `holding the title and the lane (${added.region.at(-1)}, ${added.stage.at(-1)})`)
    ok((await lanes(page))[2].n === count('Lost') + 1, 'the card is in Lost')
    await page.keyboard.press(`${MOD}+z`)
    await page.waitForTimeout(120)
    ok((await pipeline(page)).rids.length === before.rids.length, 'one ⌘Z removes it')

    console.log('\na saved grid view keeps its filter')
    await page.locator('.dxv-chip[data-view=""]').click()
    await page.waitForTimeout(120)
    ok(!(await page.locator('.dxv-board').isVisible()), 'All rows puts the grid back')
    const all = await gridRows(page)
    await page.locator('.dg-filter[data-filter="stage"]').click()
    await page.waitForTimeout(200)
    // a tick applies at once (filterui.ts); Escape closes the menu
    await page.locator('.dfx-item:not(.dfx-all)', { hasText: 'Lost' }).locator('input').click()
    await page.waitForTimeout(100)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(150)
    const filtered = await gridRows(page)
    ok(filtered === all - count('Lost'), `the Stage filter hides the Lost rows (${filtered} of ${all})`)
    await newView(page, 'grid')
    const gv = (await pipeline(page)).views.find((v) => v.kind === 'grid')
    ok(gv?.filter?.[0]?.col === 'stage', `New view ▸ Grid saves the filter on screen (${JSON.stringify(gv?.filter)})`)
    await page.locator('.dxv-chip[data-view=""]').click()
    await page.waitForTimeout(120)
    ok(await gridRows(page) === all, `All rows shows every row again (${await gridRows(page)})`)
    await page.locator(`.dxv-chip[data-view="${gv.id}"]`).click()
    await page.waitForTimeout(120)
    ok(await gridRows(page) === filtered, `switching back restores the filter (${await gridRows(page)})`)

    console.log('\nhide a field in the grid view only')
    await page.locator('.dxv-hide').click()
    await page.locator('.dxv-fields input[data-col="owner"]').uncheck()
    await page.keyboard.press('Escape')
    await page.waitForTimeout(150)
    ok(!(await headers(page)).includes('owner'), 'Owner is hidden in this view')
    ok((await pipeline(page)).views.find((v) => v.id === gv.id)?.hidden?.includes('owner'), 'and the view in the file says so')
    await page.locator('.dxv-chip[data-view=""]').click()
    await page.waitForTimeout(120)
    ok((await headers(page)).includes('owner'), 'All rows still shows Owner')

    console.log('\na sort made in the view is saved into it')
    await page.locator(`.dxv-chip[data-view="${gv.id}"]`).click()
    await page.waitForTimeout(120)
    await page.locator('.dg-filter[data-filter="value"]').click()
    await page.waitForTimeout(150)
    await page.locator('.dx-pop.dfx button[data-a="asc"]').click()
    await page.waitForTimeout(200)
    const sorted = (await pipeline(page)).views.find((v) => v.id === gv.id)
    ok(sorted?.sort?.[0]?.col === 'value' && sorted.filter?.[0]?.col === 'stage', `the view now holds the sort and still the filter (${JSON.stringify(sorted?.sort)})`)
    await page.mouse.click(5, 890)
    await page.keyboard.press(`${MOD}+z`)
    await page.waitForTimeout(150)
    ok(!(await pipeline(page)).views.find((v) => v.id === gv.id)?.sort, '⌘Z takes the saved sort back out of the view')
    ok(await gridRows(page) === filtered, 'and the filter stays')

    console.log('\ncalendar on Closed')
    await newView(page, 'calendar')
    ok(await page.locator('.dxv-month').isVisible(), 'a month grid is drawn')
    const dated = before.closed.filter(Boolean)
    const first = dated[0].slice(0, 7)
    const onScreen = await page.$$eval('.dxv-day[data-day]', (els) => els.map((e) => e.dataset.day))
    ok(onScreen[0]?.startsWith(first), `it opens on the first record's month (${onScreen[0]})`)
    const firstDayWithCard = page.locator('.dxv-day[data-day]:has(.dxv-card)').first()
    const fromDay = await firstDayWithCard.getAttribute('data-day')
    const calCard = firstDayWithCard.locator('.dxv-card').first()
    const crow = Number(await calCard.getAttribute('data-row'))
    const target = onScreen.find((d) => d !== fromDay && !before.closed.includes(d))
    await drag(page, calCard, page.locator(`.dxv-day[data-day="${target}"]`))
    ok((await pipeline(page)).closed[crow] === target, `dragging the record to ${target} writes that day (${(await pipeline(page)).closed[crow]}, was ${fromDay})`)
    await page.mouse.click(5, 890)
    await page.keyboard.press(`${MOD}+z`)
    await page.waitForTimeout(120)
    ok((await pipeline(page)).closed[crow] === fromDay, '⌘Z moves it back')

    console.log('\nrename and delete')
    await page.locator('.dxv-more').click()
    await page.locator('.dxv-pop button', { hasText: /Rename/ }).click()
    await page.locator('.dxv-rename').fill('Close dates')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(120)
    ok((await pipeline(page)).views.some((v) => v.kind === 'calendar' && v.name === 'Close dates'), 'Rename writes the new name')
    ok(await page.locator('.dxv-chip[aria-pressed="true"] .dxv-name').textContent() === 'Close dates', 'and the chip shows it')
    await page.locator('.dxv-more').click()
    await page.locator('.dxv-pop .dxv-danger').click()
    await page.waitForTimeout(120)
    const left = (await pipeline(page)).views
    ok(left.length === 2 && !left.some((v) => v.kind === 'calendar'), `Delete removes the view (${left.map((v) => v.name).join(', ')})`)
    ok(await page.locator('.dxv-chip[data-view=""]').getAttribute('aria-pressed') === 'true', 'and All rows is on screen')

    console.log('\na spreadsheet has no view bar; coming back restores the view')
    await page.locator(`.dxv-chip[data-view="${gv.id}"]`).click()
    await page.waitForTimeout(120)
    await page.locator('.dx-tab', { hasText: 'Scratch' }).first().click()
    await page.waitForTimeout(150)
    ok(!(await page.locator('.dx-viewbar').isVisible()), 'the bar goes on a spreadsheet tab')
    await page.locator('.dx-tab', { hasText: 'Pipeline' }).first().click()
    await page.waitForTimeout(150)
    ok(await page.locator('.dxv-chip[aria-pressed="true"]').getAttribute('data-view') === gv.id, 'back on the table, its grid view is still the one up')
    ok(await gridRows(page) === filtered, `with its filter, which a sheet switch clears from the grid (${await gridRows(page)})`)
    await ctx.close()
  }

  {
    const { ctx, page } = await fresh()
    console.log('\na collaborator\'s view does not move this screen')
    // the same patch a peer's "New view ▸ Kanban" sends: the list plus `view`
    await page.evaluate(() => window.bento.commit({ op: 'setSheetProps', sheet: 'sheet-pipeline',
      props: { tableViews: [{ id: 'vpeer', name: 'Peer board', kind: 'kanban', by: 'stage' }], view: 'vpeer' } }))
    await page.waitForTimeout(150)
    ok(await page.locator('.dxv-chip[data-view="vpeer"]').count() === 1, 'the peer\'s view arrives as a chip')
    ok(!(await page.locator('.dxv-board').isVisible()), 'but no board covers this reader\'s grid')
    ok(await page.locator('.dxv-chip[data-view=""]').getAttribute('aria-pressed') === 'true', 'and All rows is still the view on screen')

    console.log('\na row inserted mid-drag does not retarget the drop')
    await page.locator('.dxv-chip[data-view="vpeer"]').click()
    await page.waitForTimeout(120)
    const before = await pipeline(page)
    const card = page.locator('.dxv-lane').nth(1).locator('.dxv-card').first()
    const row = Number(await card.getAttribute('data-row'))
    const rid = before.rids[row]
    const a = await center(page, card)
    const b = await center(page, page.locator('.dxv-lane').nth(2).locator('.dxv-lane-body'))
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    for (let i = 1; i <= 3; i++) await page.mouse.move(a.x + i * 8, a.y + i * 8)
    // a collaborator's row lands at the top while the card is in the air
    await page.evaluate(() => {
      const s = window.bento.doc.sheets.find((x) => x.id === 'sheet-pipeline')
      const max = Math.max(...s.rids.map(([st, n]) => st + n))
      window.bento.commit({ op: 'insertRows', sheet: 'sheet-pipeline', rids: [max + 1000], at: [0], values: { region: ['PEER'], stage: ['Open'] } })
    })
    await page.waitForTimeout(100)
    const sx = a.x + 24
    const sy = a.y + 24
    for (let i = 1; i <= 8; i++) await page.mouse.move(sx + ((b.x - sx) * i) / 8, sy + ((b.y - sy) * i) / 8)
    await page.mouse.up()
    await page.waitForTimeout(150)
    const after = await pipeline(page)
    const at = (st, r) => st.stage[st.rids.indexOf(r)]
    ok(at(after, rid) === 'Lost', `the dragged record (rid ${rid}) is now Lost (${at(after, rid)})`)
    const moved = before.rids.filter((r) => r !== rid && at(before, r) !== at(after, r))
    ok(moved.length === 0, `no other record changed stage (${JSON.stringify(moved)})`)
    ok(at(after, after.rids[0]) === 'Open' && after.region[0] === 'PEER', 'the collaborator\'s row is untouched')
    await ctx.close()
  }

  ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
