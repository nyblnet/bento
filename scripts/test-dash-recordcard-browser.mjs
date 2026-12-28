// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash RECORD CARD, in the packaged single file (Airtable's expanded record).
//
//   npm run build:single --prefix dash && node scripts/test-dash-recordcard-browser.mjs
//
// WHAT THIS PROVES, on the starter's Pipeline dataset, through real keys:
//   1. Space on a selected row opens the card in the properties panel; it lists
//      EVERY column by name with the row's values, the computed column read-only
//      with its formula, and the controls are labelled;
//   2. editing a number field and pressing Enter writes the GRID cell (the same
//      coercion: "12,345" lands as the number 12345 and prints £12,345), and ONE
//      undo takes exactly that field edit back;
//   3. Escape closes the card and puts focus back on the row's cell;
//   4. under an active sort, J (next record) moves to the next VISIBLE row — the
//      sorted order, not the file's — and the card follows it;
//   5. a hidden column is still listed, and marked;
//   6. the ⤢ in a hovered row's gutter opens that row's record;
//   7. a comment added in the card lands on that record and is listed there;
//   8. (review findings) typing a date's year writes NOTHING until the field is
//      left or Enter is pressed, and then exactly one undo step; Escape DISCARDS
//      a draft rather than saving it; a cell with its own formula shows its
//      source in a text input and the grid's result beside it.
import { NO_NET } from './lib/dash-no-net.mjs'
import { sampleShell } from './lib/dash-sample-shell.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}

const SHELL = sampleShell(new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href)
const browser = await chromium.launch({ args: NO_NET })

async function fresh(mutate) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(SHELL)
  await page.waitForFunction(() => window.bento && window.bento.doc, null, { timeout: 20000 })
  if (mutate) {
    await page.evaluate(mutate)
    await page.waitForTimeout(200)
  }
  return { ctx, page, errors }
}

const cellSel = (row, col) => `.dg-row[data-row="${row}"] .dg-cell[data-ci="${col}"]`
const cellAt = (page, row, col) => page.locator(`.dg-row[data-row="${row}"] .dg-cell:not(.dg-gutter)`).nth(col)

async function select(page, row, col) {
  await cellAt(page, row, col).click()
  await page.waitForTimeout(120)
}

/** The card's fields: label text, control kind and value, in order. */
const cardFields = (page) => page.evaluate(() => [...document.querySelectorAll('.drc .drc-field')].map((r) => {
  const ctl = r.querySelector('input, select, textarea')
  return {
    label: r.firstElementChild?.textContent.trim() ?? '',
    kind: ctl ? ctl.type : 'readonly',
    value: ctl ? (ctl.type === 'checkbox' ? String(ctl.checked) : ctl.value) : (r.querySelector('.dp-value')?.textContent.trim() ?? ''),
    labelled: ctl ? !!ctl.labels?.length && ctl.labels[0].contains(r.firstElementChild) : true,
  }
}))
const cardTitle = (page) => page.evaluate(() => document.querySelector('.drc-title')?.textContent ?? '')
const cursorRow = (page) => page.evaluate(() => {
  const c = document.querySelector('.dg-cursor, .dg-cell.dg-cur, [aria-selected="true"].dg-cell')
  return c ? Number(c.closest('.dg-row')?.dataset.row) : NaN
})

console.log('\n1 · Space opens the record with every field')
{
  const { ctx, page, errors } = await fresh()
  const cols = await page.evaluate(() => window.bento.doc.sheets[0].columns.map((c) => ({ name: c.name, formula: c.formula ?? '' })))
  await select(page, 1, 0)
  ok(await page.$('.drc') === null, 'control: no card before Space')
  await page.keyboard.press(' ')
  await page.waitForTimeout(150)
  ok(await page.$('.drc') !== null, 'Space opens the record card')
  ok(await page.evaluate(() => !!document.querySelector('.dp-right .drc') && !document.querySelector('.dp-right')?.classList.contains('dp-shut')),
    'it lives in the open properties panel')
  ok(await page.evaluate(() => document.querySelector('.dg-row[data-row="1"] .dg-cell[data-ci="0"]')?.textContent !== ' '),
    'Space did not type a space into the cell')
  const fields = await cardFields(page)
  const labels = fields.map((f) => f.label)
  ok(cols.every((c) => labels.includes(c.name)) && labels.length === cols.length,
    `every column is listed by name (${labels.join(', ')})`)
  ok(fields.every((f) => f.labelled), 'every control is labelled by its field name')
  const gridText = await page.evaluate(() => [...document.querySelectorAll('.dg-row[data-row="1"] .dg-cell:not(.dg-gutter)')].map((c) => c.textContent.trim()))
  const region = fields.find((f) => f.label === 'Region')
  ok(region?.value === gridText[0], `Region shows the row's value (${region?.value} = ${gridText[0]})`)
  const value = fields.find((f) => f.label === 'Value')
  ok(value && value.kind === 'text' && gridText[3].replace(/[^\d]/g, '') === value.value.replace(/[^\d]/g, ''),
    `Value is a number field holding the row's value (${value?.value} ~ ${gridText[3]})`)
  const closed = fields.find((f) => f.label === 'Closed')
  ok(closed?.kind === 'date', `Closed (a date column) is a date picker (${closed?.kind})`)
  const weighted = fields.find((f) => f.label === 'Weighted')
  ok(weighted?.kind === 'readonly' && weighted.value === gridText[6], `Weighted (computed) is read-only and shows ${gridText[6]} (${weighted?.value})`)
  ok(await page.evaluate(() => [...document.querySelectorAll('.drc-formula')].some((p) => p.textContent.includes('=value * prob'))),
    'the computed column shows its formula')
  ok(/Record 2 of 8/.test(await cardTitle(page)), `the heading says which record (${await cardTitle(page)})`)
  ok(await page.evaluate(() => document.querySelector('.drc')?.getAttribute('role') === 'region'
    && document.querySelector('.drc')?.closest('aside') !== null), 'the card is a labelled region inside the complementary panel')

  console.log('\n2 · editing a number field writes the grid cell, and undo takes it back')
  const before = await page.$eval(cellSel(1, 3), (e) => e.textContent.trim())
  const input = page.locator('.drc .drc-field', { has: page.locator('span:text-is("Value")') }).locator('input')
  await input.click()
  await input.fill('12,345')
  await input.press('Enter')
  await page.waitForTimeout(150)
  const stored = await page.evaluate(() => window.bento.doc.sheets[0].data.value.v[1])
  ok(stored === 12345, `the document holds the number 12345 (${JSON.stringify(stored)})`)
  const after = await page.$eval(cellSel(1, 3), (e) => e.textContent.trim())
  ok(after === '£12,345', `the grid cell updated (${before} → ${after})`)
  // the ENTERED form the grid's own editor shows for a money cell (datasetEntered)
  ok(/^£12,?345$/.test(await input.inputValue()), `the field reads back the entered form (${await input.inputValue()})`)
  await page.evaluate(() => window.bento.undo())
  await page.waitForTimeout(120)
  ok(await page.$eval(cellSel(1, 3), (e) => e.textContent.trim()) === before, `one undo restores the cell (${before})`)

  console.log('\n3 · Escape closes and returns focus to the row')
  await input.focus()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(150)
  ok(await page.$('.drc') === null, 'Escape closed the card')
  const focus = await page.evaluate(() => {
    const a = document.activeElement
    return { cell: !!a?.classList.contains('dg-cell'), row: a?.closest('.dg-row')?.dataset.row }
  })
  ok(focus.cell && focus.row === '1', `focus is back on the row's cell (${JSON.stringify(focus)})`)
  ok(errors.length === 0, `no page errors${errors.length ? ' — ' + errors.join('; ') : ''}`)
  await ctx.close()
}

console.log('\n4 · next record follows the active sort')
{
  const { ctx, page, errors } = await fresh()
  const valueCi = await page.evaluate(() => window.bento.doc.sheets[0].columns.findIndex((c) => c.id === 'value'))
  await page.click(`.dg-filter[data-filter="value"]`)
  await page.click('.dx-pop button[data-a="desc"]')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(120)
  const expected = await page.evaluate(() => {
    const sh = window.bento.doc.sheets[0]
    const vals = sh.data.value.v.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0])
    const dictAt = (d, i) => d.dict[d.idx[i]]
    return vals.slice(0, 3).map(([v, i]) => ({ v, region: dictAt(sh.data.region, i), owner: dictAt(sh.data.owner, i) }))
  })
  const grid0 = await page.$eval(cellSel(0, 0), (e) => e.textContent.trim())
  ok(grid0 === expected[0].region, `control: the sort put the biggest deal first (${grid0})`)
  ok(expected[1].v !== undefined && JSON.stringify(expected[0]) !== JSON.stringify(expected[1]), 'control: two different records lead the sort')
  await select(page, 0, 0)
  await page.keyboard.press(' ')
  await page.waitForTimeout(150)
  const valOf = async () => (await cardFields(page)).find((f) => f.label === 'Value')?.value.replace(/[^\d]/g, '')
  ok(await valOf() === String(expected[0].v), `the card opens on the top sorted record (${await valOf()})`)
  await page.focus('.drc')
  await page.keyboard.press('j')
  await page.waitForTimeout(150)
  ok(await valOf() === String(expected[1].v), `J moves to the next record IN THE SORT (${await valOf()} = ${expected[1].v})`)
  ok((await cardFields(page)).find((f) => f.label === 'Owner')?.value === expected[1].owner, 'and every field follows it')
  ok(/Record 2 of 8/.test(await cardTitle(page)), `heading follows (${await cardTitle(page)})`)
  const grid1 = await page.$eval(cellSel(1, 0), (e) => e.textContent.trim())
  ok(grid1 === expected[1].region, `the grid's row 2 is that record too (${grid1})`)
  await page.keyboard.press('ArrowDown')
  await page.waitForTimeout(150)
  ok(await valOf() === String(expected[2].v), `↓ moves on again (${await valOf()} = ${expected[2].v})`)
  await page.keyboard.press('k')
  await page.waitForTimeout(150)
  ok(await valOf() === String(expected[1].v), 'K moves back')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(150)
  const focus = await page.evaluate(() => document.activeElement?.closest('.dg-row')?.dataset.row)
  ok(focus === '1', `Escape returns focus to the record's row in the sorted view (row ${focus})`)
  ok(valueCi === 3, 'control: Value is the fourth column')
  ok(errors.length === 0, `no page errors${errors.length ? ' — ' + errors.join('; ') : ''}`)
  await ctx.close()
}

console.log('\n5 · hidden columns, the gutter ⤢, and a comment')
{
  const { ctx, page, errors } = await fresh(() => {
    const doc = JSON.parse(JSON.stringify(window.bento.doc))
    doc.sheets[0].columns.find((c) => c.id === 'owner').hidden = true
    window.bento.loadDoc(JSON.stringify(doc))
  })
  await page.hover(`.dg-row[data-row="2"] .dg-gutter`)
  await page.waitForTimeout(80)
  ok(await page.$('.dg-row[data-row="2"] .drc-expand') !== null, 'hovering a row offers the ⤢ in its gutter')
  await page.click('.dg-row[data-row="2"] .drc-expand')
  await page.waitForTimeout(150)
  ok(/Record 3 of 8/.test(await cardTitle(page)), `the ⤢ opens THAT row's record (${await cardTitle(page)})`)
  const labels = (await cardFields(page)).map((f) => f.label)
  ok(labels.includes('Owner (hidden)'), `the hidden column is listed and marked (${labels.join(', ')})`)
  const rid = await page.evaluate(() => window.bento.doc.sheets[0].rids[0][0] + 2)
  await page.fill('.drc-compose', 'Check this deal')
  await page.click('.drc-add')
  await page.waitForTimeout(150)
  const saved = await page.evaluate(() => window.bento.doc.sheets[0].comments ?? [])
  ok(saved.length === 1 && saved[0].anchor.kind === 'cell' && saved[0].anchor.rid === rid && saved[0].text === 'Check this deal',
    `the comment is anchored to this record (${JSON.stringify(saved.map((c) => c.anchor))})`)
  ok(await page.evaluate(() => [...document.querySelectorAll('.drc-comment .drc-text')].some((e) => e.textContent === 'Check this deal')),
    'and is listed in the card')
  ok(errors.length === 0, `no page errors${errors.length ? ' — ' + errors.join('; ') : ''}`)
  await ctx.close()
}

console.log('\n6 · a date commits once, when it is finished')
{
  const { ctx, page, errors } = await fresh()
  await select(page, 1, 0)
  await page.keyboard.press(' ')
  await page.waitForTimeout(150)
  const date = page.locator('.drc .drc-field', { has: page.locator('span:text-is("Closed")') }).locator('input')
  ok(await date.getAttribute('type') === 'date' && await date.inputValue() === '2026-02-03', 'control: Closed is a date picker on 2026-02-03')
  const closed = () => page.evaluate(() => window.bento.doc.sheets[0].data.closed.v[1])
  await date.focus()
  // the year segment: month → day → year
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  const seen = []
  for (const k of '2027') { await page.keyboard.type(k); await page.waitForTimeout(40); seen.push(await closed()) }
  ok(await date.inputValue() === '2027-02-03', `control: the picker now holds 2027-02-03 (${await date.inputValue()})`)
  ok(seen.every((v) => v === '2026-02-03'), `typing the year wrote nothing while it was half typed (${seen.join(', ')})`)
  await date.press('Enter')
  await page.waitForTimeout(150)
  ok(await closed() === '2027-02-03', `Enter commits the finished date (${await closed()})`)
  await page.evaluate(() => window.bento.undo())
  await page.waitForTimeout(120)
  ok(await closed() === '2026-02-03', `ONE undo takes the whole entry back (${await closed()})`)
  // leaving the field (blur) commits too — once
  await date.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type('2028')
  ok(await closed() === '2026-02-03', 'control: a second year typed, nothing written yet')
  await page.locator('.drc .drc-field', { has: page.locator('span:text-is("Owner")') }).locator('input').click()
  await page.waitForTimeout(150)
  ok(await closed() === '2028-02-03', `leaving the field commits it (${await closed()})`)
  await page.evaluate(() => window.bento.undo())
  await page.waitForTimeout(120)
  ok(await closed() === '2026-02-03', `…as one undo step (${await closed()})`)

  console.log('\n7 · Escape discards a draft')
  const region = page.locator('.drc .drc-field', { has: page.locator('span:text-is("Region")') }).locator('input')
  await region.click()
  await region.fill('DRAFTX')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(150)
  ok(await page.$('.drc') === null, 'Escape closed the card')
  ok(!(await page.evaluate(() => JSON.stringify(window.bento.doc.sheets[0].data))).includes('DRAFTX'), 'the draft was NOT written to the document')
  ok(await page.evaluate(() => document.activeElement?.classList.contains('dg-cell') && document.activeElement.closest('.dg-row')?.dataset.row === '1'),
    "focus is back on the row's cell")
  ok(errors.length === 0, `no page errors${errors.length ? ' — ' + errors.join('; ') : ''}`)
  await ctx.close()
}

console.log('\n8 · a cell with its own formula')
{
  const { ctx, page, errors } = await fresh(() => {
    const doc = JSON.parse(JSON.stringify(window.bento.doc))
    const sh = doc.sheets[0]
    const rid = sh.rids[0][0] + 1
    sh.cells = { ...(sh.cells ?? {}), [`value:${rid}`]: { f: '=1+1' }, [`closed:${rid}`]: { f: '="2027-05-05"' } }
    window.bento.loadDoc(JSON.stringify(doc))
  })
  const gridValue = await page.$eval(cellSel(1, 3), (e) => e.textContent.trim())
  const gridClosed = await page.$eval(cellSel(1, 4), (e) => e.textContent.trim())
  ok(gridValue === '£2', `control: the grid shows the formula's result (${gridValue})`)
  await select(page, 1, 0)
  await page.keyboard.press(' ')
  await page.waitForTimeout(150)
  const note = (label) => page.evaluate((l) => {
    const r = [...document.querySelectorAll('.drc .drc-field')].find((x) => x.firstElementChild?.textContent.trim() === l)
    const id = r?.querySelector('input')?.getAttribute('aria-describedby')
    return id ? document.getElementById(id)?.textContent ?? '' : ''
  }, label)
  const fields = await cardFields(page)
  const v = fields.find((f) => f.label === 'Value')
  const c = fields.find((f) => f.label === 'Closed')
  ok(v?.value === '=1+1', `Value edits the formula's source (${v?.value})`)
  ok(await note('Value') === gridValue, `and prints the grid's result beside it, not the stale stored value (${await note('Value')})`)
  ok(c?.kind === 'text' && c.value === '="2027-05-05"', `Closed is a text field holding the source, not a blank date picker (${c?.kind} ${c?.value})`)
  ok(await note('Closed') === gridClosed, `and prints the grid's result (${await note('Closed')} = ${gridClosed})`)
  ok(errors.length === 0, `no page errors${errors.length ? ' — ' + errors.join('; ') : ''}`)
  await ctx.close()
}

await browser.close()
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) { console.log(`\n${failures} FAILURE(S)`); process.exit(1) }
