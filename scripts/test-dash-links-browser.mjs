// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Linked records, lookups, rollups and the other field kinds, driven through
// the BUILT shell's real UI: the header's type chip, the kind menu, the link
// picker, the rollup form, star clicks.
//
//   npm run build:single --prefix dash && node scripts/test-dash-links-browser.mjs
//
// node scripts/test-dash-links.ts holds the data model's table; this proves the
// grid reaches it — and that document text (a record's name, a URL cell) is
// painted as text: a `javascript:` URL is never a link, a name holding markup
// never becomes markup.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const HOSTILE = '<img src=x onerror="window.__pwned=1">'
const workbook = {
  format: 'bento/dash', version: 1, docId: 'links-rig', title: 'Links rig',
  created: '2026-12-01T00:00:00.000Z', modified: '2026-12-01T00:00:00.000Z',
  sheets: [
    {
      id: 'clients', name: 'Clients', kind: 'table', rids: [[1, 3]], nextRid: 4, steps: [],
      columns: [
        { id: 'name', name: 'Name', type: 'text' },
        { id: 'spent', name: 'Spent', type: 'number' },
      ],
      data: { name: { enc: 'raw', v: ['Ada', 'Bo', HOSTILE] }, spent: { enc: 'raw', v: [null, null, null] } },
    },
    {
      id: 'orders', name: 'Orders', kind: 'table', rids: [[10, 3]], nextRid: 13, steps: [],
      columns: [
        { id: 'item', name: 'Item', type: 'text' },
        { id: 'amount', name: 'Amount', type: 'number' },
        { id: 'client', name: 'Client', type: 'text' },
        { id: 'stars', name: 'Stars', type: 'number' },
        { id: 'site', name: 'Site', type: 'text' },
        // (choices and money, chosen by two people at one moment; and texts among money, from a file)
        { id: 'price', name: 'Price', type: 'money', kind: 'multi', options: ['2', '3'] },
        { id: 'paid', name: 'Paid', type: 'money' },
      ],
      data: {
        item: { enc: 'raw', v: ['Tea', 'Cake', 'Jam'] },
        amount: { enc: 'raw', v: [3, 5, 7] },
        client: { enc: 'raw', v: [null, null, null] },
        stars: { enc: 'raw', v: [2, null, null] },
        site: { enc: 'raw', v: ['javascript:window.__pwned=2', 'https://example.com/a', 'mailto:x@y.z'] },
        price: { enc: 'raw', v: [['2'], ['3'], null] },
        paid: { enc: 'raw', v: ['002', 5, 'x'] },
      },
    },
  ],
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' })
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {})
  const page = await ctx.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => d.dismiss())
  await page.goto(SHELL)
  await page.waitForFunction(() => window.bento?.doc && document.querySelector('.dg-cell'))
  // Appended to the starter workbook rather than loaded alone: loadDoc keeps
  // the grid on the sheet id it had, and a workbook without it throws there.
  ok(await page.evaluate((extra) => {
    const doc = JSON.parse(JSON.stringify(window.bento.doc))
    doc.sheets.push(...extra)
    return window.bento.loadDoc(JSON.stringify(doc))
  }, workbook.sheets), 'the two tables load beside the starter sheets')
  await page.waitForTimeout(200)

  const tab = async (name) => { await page.locator('.dx-tab', { hasText: name }).first().click(); await page.waitForTimeout(200) }
  const cell = (row, col) => page.locator(`.dg-row[data-row="${row}"] .dg-cell[data-col="${col}"]`)
  const text = (row, col) => cell(row, col).evaluate((el) => el.textContent.trim())
  const column = (sheet, col) => page.evaluate(([s, c]) =>
    JSON.parse(JSON.stringify(window.bento.doc.sheets.find((x) => x.id === s).columns.find((x) => x.id === c) ?? null)), [sheet, col])
  const stored = (sheet, col) => page.evaluate(([s, c]) => {
    const d = window.bento.doc.sheets.find((x) => x.id === s).data[c]
    if (!d) return null
    return d.enc === 'raw' ? JSON.parse(JSON.stringify(d.v)) : d.idx.map((i) => (i == null ? null : d.dict[i]))
  }, [sheet, col])
  // A click selects (and repaints); F2 edits — the keyboard path every
  // spreadsheet has, and the one a picker must answer as well as a mouse.
  const openCell = async (row, col) => {
    await cell(row, col).click({ position: { x: 4, y: 10 } })
    await page.waitForTimeout(80)
    if (!(await page.locator('.dk-pick').count())) await page.keyboard.press('F2')
    await page.waitForTimeout(80)
  }
  const chooseKind = async (col, kind) => {
    await page.locator(`.dg-h [data-retype="${col}"]`).click()
    await page.locator(`.dx-pop button[data-kind="${kind}"]`).click()
  }

  // ------------------------------------------------------------ make a link
  // One walk-through: each step needs the one before, so a missing control
  // (on a build without field kinds) ends it as a FAILED ROW, not a crash.
  try {
    console.log('\na link column, made from the header type chip')
    await tab('Orders')
    await chooseKind('client', 'link')
    await page.locator('.dk-float button[data-to="clients"]').click()
    await page.waitForTimeout(150)
    const link = await column('orders', 'client')
    ok(link?.kind === 'link' && link?.to === 'clients' && link?.type === 'text', `Orders.Client is a link to Clients, base type text (${JSON.stringify(link)})`)
    const mirror = await page.evaluate(() => JSON.parse(JSON.stringify(
      window.bento.doc.sheets.find((x) => x.id === 'clients').columns.find((c) => c.inverseOf) ?? null)))
    ok(mirror?.kind === 'link' && mirror?.inverseOf?.table === 'orders' && mirror?.inverseOf?.col === 'client',
      `Clients got the derived mirror column (${JSON.stringify(mirror)})`)
    ok(await page.locator('.dg-h [data-retype="client"]').evaluate((e) => e.textContent) === 'Link to another record', 'the header chip names the kind')

    // ------------------------------------------------------------ pick two records
    console.log('\nthe picker: open the cell, toggle two records')
    await openCell(0, 'client')
    await page.locator('.dk-pick').waitFor()
    await page.locator('.dk-pick .dk-item', { hasText: 'Ada' }).click()
    await page.locator('.dk-pick .dk-item', { hasText: 'Bo' }).click()
    ok(JSON.stringify((await stored('orders', 'client'))[0]) === JSON.stringify([1, 2]) ||
      (await stored('orders', 'client'))[0] === '1,2', `Tea now links Ada and Bo, as rids (${JSON.stringify(await stored('orders', 'client'))})`)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(100)
    ok(await page.locator('.dk-pick').count() === 0, 'Escape closes the picker')
    const chips = await cell(0, 'client').locator('.dk-chip').allTextContents()
    ok(JSON.stringify(chips) === '["Ada","Bo"]', `the cell shows the records as chips (${JSON.stringify(chips)})`)
    const chipBox = await cell(0, 'client').locator('.dk-chip').first().boundingBox()
    ok(chipBox && chipBox.width > 10 && chipBox.height > 10, `a chip has a real painted box (${JSON.stringify(chipBox)})`)

    // a third record via the search box + Enter, then undo it
    await openCell(1, 'client')
    await page.locator('.dk-pick .dk-q').fill('img')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(100)
    const hostileChip = await cell(1, 'client').locator('.dk-chip').allTextContents()
    ok(JSON.stringify(hostileChip) === JSON.stringify([HOSTILE]), `search + Enter links the matching record; its markup name is TEXT (${JSON.stringify(hostileChip)})`)
    ok(await cell(1, 'client').locator('img').count() === 0, 'and no element was made from it')
    await page.evaluate(() => window.bento.undo())
    await page.waitForTimeout(100)
    ok(await cell(1, 'client').locator('.dk-chip').count() === 0, 'undo takes the link back off')
    await page.evaluate(() => window.bento.redo())
    await page.waitForTimeout(100)
    ok(await cell(1, 'client').locator('.dk-chip').count() === 1, 'and redo puts it back')

    // ------------------------------------------------------------ the mirror and a rollup
    console.log('\nthe mirror on Clients, and a rollup that sums through it')
    await tab('Clients')
    const back = await cell(0, mirror.id).locator('.dk-chip').allTextContents()
    ok(JSON.stringify(back) === '["Tea"]', `Ada's backlinks: Tea (${JSON.stringify(back)})`)
    await chooseKind('spent', 'rollup')
    await page.locator('.dk-float select.dk-via').selectOption(mirror.id)
    await page.locator('.dk-float select.dk-field').selectOption('amount')
    await page.locator('.dk-float select.dk-agg').selectOption('sum')
    await page.locator('.dk-float .dk-apply').click()
    await page.waitForTimeout(150)
    const spent = await column('clients', 'spent')
    ok(spent?.kind === 'rollup' && spent.via === mirror.id && spent.field === 'amount' && spent.agg === 'sum',
      `Clients.Spent is a rollup (${JSON.stringify(spent)})`)
    ok(await text(0, 'spent') === '3' && await text(1, 'spent') === '3' && await text(2, 'spent') === '5',
      `the sums: Ada 3, Bo 3, the third 5 (${await text(0, 'spent')}, ${await text(1, 'spent')}, ${await text(2, 'spent')})`)

    // editing the mirror writes the owner
    await openCell(1, mirror.id)
    await page.locator('.dk-pick .dk-item', { hasText: 'Jam' }).click()
    await page.keyboard.press('Escape')
    await page.waitForTimeout(100)
    ok(JSON.stringify((await stored('orders', 'client'))[2]) === '[2]' || (await stored('orders', 'client'))[2] === '2',
      `ticking Jam on Bo's backlinks wrote Orders.Client for Jam (${JSON.stringify(await stored('orders', 'client'))})`)
    ok(await text(1, 'spent') === '10', `Bo's rollup follows: 3 + 7 = 10 (${await text(1, 'spent')})`)

    // a target value changes → the rollup follows
    await tab('Orders')
    await openCell(0, 'amount')
    await page.keyboard.press('Control+a')
    await page.keyboard.type('30')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(150)
    await tab('Clients')
    ok(await text(0, 'spent') === '30' && await text(1, 'spent') === '37',
      `Tea's amount 3 → 30 moves Ada to 30 and Bo to 37 (${await text(0, 'spent')}, ${await text(1, 'spent')})`)

    // ------------------------------------------------------------ copy and paste
    console.log('\ncopy and paste reach a link column as links, not text')
    await tab('Orders')
    await cell(0, 'item').click()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Control+c')
    await page.waitForTimeout(100)
    const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''))
    ok(clip.trim() === 'Ada, Bo', `a copied link cell carries its records' names (${JSON.stringify(clip)})`)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.evaluate((txt) => {
      const dt = new DataTransfer(); dt.setData('text/plain', txt)
      ;(document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }))
    }, 'Ada, Bo')
    await page.waitForTimeout(150)
    const jam = (await stored('orders', 'client'))[2]
    ok(JSON.stringify(jam) === '[1,2]' || jam === '1,2', `pasting it onto Jam links Ada and Bo, stored as rids (${JSON.stringify(jam)})`)
    ok(JSON.stringify(await cell(2, 'client').locator('.dk-chip').allTextContents()) === '["Ada","Bo"]', 'and the pasted cell shows both chips')

    console.log('\na rollup cannot be pasted over, and a formula reads it')
    await tab('Clients')
    await cell(0, 'name').click()
    await page.keyboard.press('ArrowRight')
    // find the Spent column by walking right until the selection is on it
    for (let i = 0; i < 6 && !(await page.evaluate(() => document.querySelector('.dg-cell.dg-cursor, .dg-cell[aria-selected="true"]')?.dataset.col === 'spent')); i++) await page.keyboard.press('ArrowRight')
    await page.evaluate(() => {
      const dt = new DataTransfer(); dt.setData('text/plain', '999')
      ;(document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }))
    })
    await page.waitForTimeout(150)
    const said = await page.evaluate(() => document.querySelector('.dxs-toast')?.textContent ?? '')
    ok(said.includes('cannot be typed over'), `the paste landed on the rollup and was refused aloud (${JSON.stringify(said)})`)
    ok(JSON.stringify(await stored('clients', 'spent')) === '[null,null,null]' && await text(0, 'spent') === '37',
      `nothing is stored under the rollup and it still shows its sum (${JSON.stringify(await stored('clients', 'spent'))}, ${await text(0, 'spent')})`)
    await page.evaluate(() => window.bento.commit({ op: 'addColumn', sheet: 'clients',
      column: { id: 'twice', name: 'Twice', type: 'number', formula: 'Spent * 2' } }))
    await page.waitForTimeout(150)
    ok(await text(0, 'twice') === '74' && await text(1, 'twice') === '74',
      `a formula column over the rollup computes from it: Spent * 2 = 74 (${await text(0, 'twice')}, ${await text(1, 'twice')})`)

    console.log('\nthe type menu on a kind column offers kinds, not base types')
    await page.locator('.dg-h [data-retype="spent"]').click()
    await page.waitForTimeout(80)
    ok(await page.locator('.dx-pop button[data-t]').count() === 0 && await page.locator('.dx-pop button[data-kind=""]').count() === 1,
      'no Number/Money/Date under a rollup — only the kinds and "Plain field"')
    await page.keyboard.press('Escape')
    await page.mouse.click(5, 5)
    await page.waitForTimeout(80)
    ok(JSON.stringify(await column('clients', 'spent')).includes('"kind":"rollup"'), 'the rollup is untouched')

    // ------------------------------------------------------------ rating
    console.log('\nrating: stars, click to set')
    await tab('Orders')
    await chooseKind('stars', 'rating')
    await page.waitForTimeout(150)
    ok(await cell(0, 'stars').locator('.dk-star').count() === 5 && await cell(0, 'stars').locator('.dk-star.dk-on').count() === 2,
      'five stars, two lit for the stored 2')
    await cell(0, 'stars').locator('.dk-star').nth(3).click()
    await page.waitForTimeout(100)
    ok((await stored('orders', 'stars'))[0] === 4 && await cell(0, 'stars').locator('.dk-star.dk-on').count() === 4,
      `clicking the fourth star stores 4 (${JSON.stringify(await stored('orders', 'stars'))})`)
    await cell(0, 'stars').locator('.dk-star').nth(3).click()
    await page.waitForTimeout(100)
    ok((await stored('orders', 'stars'))[0] === null, 'clicking the lit top star clears the rating')

    // ------------------------------------------------------------ url
    console.log('\nurl: only http(s), mailto and tel become links')
    await chooseKind('site', 'url')
    await page.waitForTimeout(150)
    ok(await cell(0, 'site').locator('a').count() === 0 && (await text(0, 'site')).startsWith('javascript:'),
      `a javascript: URL is shown as text, with no link (${await text(0, 'site')})`)
    ok(await cell(1, 'site').locator('a').getAttribute('href') === 'https://example.com/a', 'an https URL is a link')
    ok(await cell(1, 'site').locator('a').getAttribute('rel') === 'noopener noreferrer', 'opened without an opener')
    ok(await cell(2, 'site').locator('a').count() === 0, 'a mailto: in a URL field is not a web link either')

    // ------------------------------------------------------------ duration entry
    console.log('\nduration: h:mm:ss, typed as a clock')
    await chooseKind('amount', 'duration')
    await page.waitForTimeout(150)
    await openCell(1, 'amount')
    await page.keyboard.press('Control+a')
    await page.keyboard.type('1:30')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(150)
    ok((await stored('orders', 'amount'))[1] === 5400 && await text(1, 'amount') === '1:30:00',
      `1:30 is stored as 5400 seconds and shows 1:30:00 (${JSON.stringify(await stored('orders', 'amount'))}, ${await text(1, 'amount')})`)

    // ------------------------------------------------------------ texts among numbers
    console.log('\na column of money that holds texts')
    const marks = () => page.evaluate(() => [0, 1, 2].map((r) => { const e = document.querySelector(`.dg-row[data-row="${r}"] .dg-cell[data-col="paid"]`); return e?.classList.contains('dv-bad') ? e.title.split(',')[0] : '' }))
    await cell(0, 'paid').scrollIntoViewIfNeeded()
    ok(JSON.stringify(await marks()) === '["Text here","","Not a number — left out of totals"]', `a 2 that is text is marked like a word is (${JSON.stringify(await marks())})`)
    await cell(0, 'paid').click({ position: { x: 4, y: 10 } }); await page.waitForTimeout(80); await page.keyboard.type('2'); await page.keyboard.press('Enter'); await page.waitForTimeout(150)
    ok((await stored('orders', 'paid'))[0] === 2 && (await marks())[0] === '', `typed again it is a number, and the mark is gone (${JSON.stringify(await stored('orders', 'paid'))})`)
    await chooseKind('price', ''); await page.waitForTimeout(200)
    const told = await page.evaluate(() => document.body.innerText.includes('“Price” is a text column now.'))
    ok((await column('orders', 'price')).type === 'text' && told && JSON.stringify(await stored('orders', 'price')) === '["2","3",null]', 'choices taken off a column of money leave a column of text, and it says so')
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
    await page.keyboard.press('Control+z'); await page.waitForTimeout(150)
    const again = await column('orders', 'price')
    ok(again.type === 'money' && again.kind === 'multi' && JSON.stringify(await stored('orders', 'price')) === '[["2"],["3"],null]', `one undo brings the choices back (${JSON.stringify(again)})`)
    await chooseKind('price', ''); await page.waitForTimeout(200)
    await page.locator('.dg-h [data-retype="price"]').click(); await page.locator('.dx-pop button[data-t="money"]').click(); await page.waitForTimeout(150)
    ok(JSON.stringify(await stored('orders', 'price')) === '[2,3,null]', 'and Money, chosen in the same menu, makes numbers of them')

  } catch (e) {
    ok(false, `the walk-through stopped: ${String(e?.message ?? e).split('\n')[0]}`)
  }

  ok(await page.evaluate(() => window.__pwned === undefined), 'nothing from the document ran')
  ok(errors.length === 0, `no page errors (${errors.join(' | ')})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
