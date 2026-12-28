// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Find and Replace in the packaged document, by the keyboard: where the cursor goes, what the bar
// says, and that a large sheet does not stop the page. What is found and written cell by cell is
// in scripts/test-dash-findcells.ts.
//
//   npm run build:single --prefix dash && node scripts/test-dash-find-browser.mjs
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const eq = (got, want, msg) => { checks++; const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) console.log(`  ok    ${msg}`); else { failures++; console.log(`  FAIL  ${msg}\n          got ${a}\n         want ${b}`) } }
const SHELL = process.env.DASH_SHELL ? new URL(`file://${process.env.DASH_SHELL}`).href : new URL('../dash/dist-single/Bento_Dash.bento.html', import.meta.url).href
// (nobody is asked anything: every request goes to a door that is shut)
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: ['--proxy-server=http://127.0.0.1:9'] })
const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US' })).newPage()
page.setDefaultTimeout(6000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.goto(SHELL)
await page.waitForSelector('.dg-h[data-col]')
const wait = (ms = 200) => page.waitForTimeout(ms)
const load = async (sheets) => {
  await page.evaluate((sheets) => { const doc = JSON.parse(JSON.stringify(window.bento.doc)); for (const k of ['views', 'story', 'chart', 'measures', 'names']) delete doc[k]; window.bento.loadDoc(JSON.stringify({ ...doc, sheets })) }, sheets)
  await wait(300)
  await page.locator('.dx-tab').first().click(); await wait()
}
const press = async (...ks) => { for (const k of ks) { await page.keyboard.press(k); await wait(70) } }
const click = async (key) => { await page.locator(`.dg-sizer [data-key="${key}"]:not([aria-hidden])`).first().click(); await wait(80) }
/** the cell the cursor is on, what the bar counts and what it says */
const on = () => page.evaluate(() => [document.querySelector('.dg-cursor')?.dataset.key ?? null, document.querySelector('.dx-find-count').textContent, document.querySelector('.dx-find-note').hidden ? '' : document.querySelector('.dx-find-note').textContent])
const cell = (k, i = 0) => page.evaluate(([k, i]) => { const c = window.bento.doc.sheets[i].cells[k]; return c?.f ?? c?.v ?? null }, [k, i])
const type = async (text) => { await page.locator('.dx-find-q').fill(text); await wait(350) }
const shut = async () => { await press('Escape'); await wait(80) }

const cells = { A1: { v: 'lamp' }, B2: { v: 'Lamp, red' }, A4: { v: 12.5, format: '$#,##0.00' }, C5: { f: '="lamp "&A4' }, A40: { v: 'lamp' }, D3: { v: 'chair' }, A8: { v: 'lamp' } }
await load([
  { id: 'g', name: 'One', kind: 'canvas', cells, rowOutline: { hidden: [[7, 7]] }, protectedRanges: [{ id: 'r', ref: 'A40:A40' }] },
  { id: 'h', name: 'Two', kind: 'canvas', cells: { B3: { v: 'a lamp' } } },
  { id: 't', name: 'Set', kind: 'table', rids: [[1, 2]], nextRid: 3, columns: [{ id: 'a', name: 'Ware', type: 'text' }], data: { a: { enc: 'raw', v: ['bed', 'lamp'] } } },
])

console.log('going from match to match')
await click('B2')
await press('Control+f'); await type('lam')
eq(await on(), ['B2', '2 of 4', 'Not counted, because hidden: 1.'], 'the first match from the cursor on, and what a hidden row has is said')
await press('Enter'); eq((await on())[0], 'C5', 'Enter: the next one, an answer of a formula too')
await press('Enter'); eq(await page.evaluate(() => { const c = document.querySelector('.dg-find-cur')?.getBoundingClientRect(), s = document.querySelector('.dx-grid').getBoundingClientRect(); return !!c && c.top > s.top && c.bottom <= s.bottom ? true : [c, s] }), true, 'a match far below is scrolled to')
await press('Enter'); eq((await on()).slice(0, 2), ['A1', '1 of 4'], 'after the last the first')
await press('Shift+Enter'); eq((await on())[0], 'A40', 'and back')
await type('lamp, '); eq((await on()).slice(0, 2), ['B2', '1 of 1'], 'typing on goes on from where the cursor was')
await type('nothing like it'); eq((await on())[1], 'No matches', 'none')
await type('12.5'); eq((await on()).slice(0, 2), ['A4', '1 of 2'], 'an amount')
await shut(); await click('A1')
await press('F3'); eq((await on()).slice(0, 2), ['A4', '1 of 2'], 'F3 with the bar closed goes on with the last search')
await press('Control+g'); eq((await on())[0], 'C5', 'Ctrl+G: the next')

console.log('all sheets')
await click('A1'); await press('Control+f'); await page.selectOption('.dx-find-scope', 'book'); await type('a lamp')
eq([await page.locator('.dx-tab.on, .dx-tab[aria-selected="true"]').first().innerText().then((s) => s.trim().split('\n')[0]), ...await on()], ['Two', 'B3', '1 of 1', 'Two · B3'], 'the match on another sheet is gone to')
await type('lamp'); await press('Enter')
eq((await on())[2], 'Set · A2 · Not counted, because hidden: 1.', 'a dataset comes after it')
await page.locator('.dx-tab').first().click(); await wait()
eq((await on())[1], '6 found', 'back on the first tab by hand: nobody is moved, and the number stands')
await page.selectOption('.dx-find-scope', 'sheet'); await wait(300)

await type(''); await page.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.sheets[0].cells.G4 = { v: 'under the bar' }; window.bento.loadDoc(JSON.stringify(d)) }); await wait(300)
await type('under the'); eq(await page.evaluate(() => { const c = document.querySelector('.dg-find-cur').getBoundingClientRect(), b = document.querySelector('.dx-find').getBoundingClientRect(); return [c.right > b.left && c.left < b.right, c.bottom <= b.top || c.top >= b.bottom] }), [true, true], 'the bar goes out of the way of a match that lies under it')

console.log('replacing')
await shut(); await click('A1'); await press('Control+h'); await type('lamp')
await page.locator('.dx-find-r').fill('light'); await page.locator('.dx-find-r1').click(); await wait(250)
eq([await cell('A1'), (await on()).slice(0, 2)], ['light', ['B2', '1 of 3']], 'one, and on to the next')
await page.locator('.dx-find-ra').click(); await wait(300)
eq([await cell('B2'), await cell('A40'), await cell('A8'), await cell('C5'), (await on())[2]], ['light, red', 'lamp', 'lamp', '="lamp "&A4', '1 replaced · 1 hold formulas and were left alone · 1 in protected cells left alone · Not changed, because hidden: 1.'], 'all that may be, and what was left is said')
await shut(); await press('Control+z'); eq([await cell('B2'), await cell('A1')], ['Lamp, red', 'light'], 'one undo for all of them')
await press('Control+f'); await type('chair'); await click('D3'); await page.keyboard.type('stool'); await press('Enter'); await wait(250)
eq([await cell('D3'), await page.evaluate(() => document.querySelector('.dg-cursor')?.dataset.key), (await on())[1]], ['stool', 'D4', 'No matches'], 'somebody who types in the sheet with the bar open keeps the cursor')
await shut()

console.log('a large sheet')
await page.evaluate(() => {
  const doc = JSON.parse(JSON.stringify(window.bento.doc)), c = {}
  for (let r = 1; r <= 100000; r++) { c[`A${r}`] = { v: `Ware ${r}` }; c[`B${r}`] = { v: r * 1.5, format: '#,##0.00' }; c[`C${r}`] = { v: r % 7 } }
  window.bento.loadDoc(JSON.stringify({ ...doc, sheets: [{ id: 'big', name: 'Big', kind: 'canvas', cells: c }] }))
})
await wait(1500); await page.locator('.dx-tab').first().click(); await wait(300); await click('A1')
await press('Control+f')
await page.evaluate(() => { window.__gap = 0; let t = performance.now(); const f = () => { const n = performance.now(); window.__gap = Math.max(window.__gap, n - t); t = n; window.__tick = setTimeout(f, 0) }; f() })
const began = Date.now()
await page.locator('.dx-find-q').fill('ware 99999')
await page.waitForFunction(() => /^1 of 1$/.test(document.querySelector('.dx-find-count').textContent), null, { timeout: 20000 })
const took = Date.now() - began, gap = await page.evaluate(() => { clearTimeout(window.__tick); return Math.round(window.__gap) })
console.log(`        (${took} ms, the page stood still for ${gap} ms at most)`)
// (on a busy machine all of it takes longer, and in proportion)
eq([(await on())[0], gap < Math.max(700, took / 2)], ['A99999', true], 'found near the end of 100,000 rows, and the page goes on meanwhile')
await page.locator('.dx-find-q').fill('Ware'); await page.waitForFunction(() => /100000$/.test(document.querySelector('.dx-find-count').textContent), null, { timeout: 20000 })
await press('Control+h'); await page.locator('.dx-find-r').fill('Item')
const t1 = Date.now(); await page.locator('.dx-find-ra').click()
await page.waitForFunction(() => /^100000 replaced/.test(document.querySelector('.dx-find-note').textContent), null, { timeout: 60000 })
console.log(`        (all 100,000 replaced: ${Date.now() - t1} ms)`)
eq([await cell('A1'), await cell('A100000')], ['Item 1', 'Item 100000'], 'all of them replaced')

console.log('while a long search is under way')
const long = async () => {
  await page.evaluate(() => {
    const doc = JSON.parse(JSON.stringify(window.bento.doc)), c = {}, v = []
    for (let r = 1; r <= 60000; r++) { c[`A${r}`] = { v: `Ware ${r}` }; c[`B${r}`] = { v: r * 1.5, format: '#,##0.00' }; v.push(`ware ${r}`) }
    window.bento.loadDoc(JSON.stringify({ ...doc, sheets: [{ id: 'one', name: 'One', kind: 'canvas', cells: c }, { id: 'two', name: 'Two', kind: 'canvas', cells: { A1: { v: 'Ware on two' }, C3: { v: '25:30 h' } } }, { id: 'set', name: 'Set', kind: 'table', rids: [[1, 60000]], nextRid: 60001, columns: [{ id: 'a', name: 'Ware', type: 'text' }], data: { a: { enc: 'raw', v } } }] }))
  })
  await wait(900); await page.locator('.dx-tab').first().click(); await wait(300); await click('A1'); await press('Control+h')
  await page.selectOption('.dx-find-scope', 'sheet')
}
/** all in one go, so that the search has no time to end */
const now = (f, arg) => page.evaluate(f, arg)
const done = () => page.waitForFunction(() => /\d|No/.test(document.querySelector('.dx-find-count').textContent), null, { timeout: 20000 }).then(() => wait(400))
await long()
await now(() => { const q = document.querySelector('.dx-find-q'), r = document.querySelector('.dx-find-r'); r.value = 'Item'; q.value = 'ware'; q.dispatchEvent(new Event('input')); document.querySelector('.dx-find-ra').click(); [...document.querySelectorAll('.dx-tab')][1].dispatchEvent(new MouseEvent('click', { bubbles: true })) })
await done()
eq([await cell('A1', 0), await cell('A1', 1)], ['Ware 1', 'Ware on two'], 'another tab opened: what was asked of the first sheet is not done to the second')
await long()
await now(() => { const q = document.querySelector('.dx-find-q'), r = document.querySelector('.dx-find-r'); r.value = 'Item'; q.value = 'ware 5999'; q.dispatchEvent(new Event('input')); document.querySelector('.dx-find-ra').click(); q.value = 'W'; q.dispatchEvent(new Event('input')) })
await done()
eq([await cell('A1', 0), await cell('A5999', 0)], ['Ware 1', 'Ware 5999'], 'another word typed: nor to that')
await now(() => { const q = document.querySelector('.dx-find-q'); q.value = 'ware 3'; q.dispatchEvent(new Event('input')) }); await wait(135)
await click('E8'); await done(); await wait(400)
eq(await page.evaluate(() => document.querySelector('.dg-cursor')?.dataset.key), 'E8', 'whoever has gone to another cell meanwhile stays there')
await page.locator('.dx-tab').nth(2).click(); await wait(600); await press('Control+h'); await type('ware'); await done()
const twice = await now(() => new Promise((ok) => {
  const q = document.querySelector('.dx-find-q'); document.querySelector('.dx-find-r').value = 'item'; q.value = 'ware '; q.dispatchEvent(new Event('input')); document.querySelector('.dx-find-ra').click()
  setTimeout(() => { try { window.__sync.store.commit({ op: 'insertRows', sheet: 'set', rids: [60001], at: [0], values: { a: ['new'] } }); ok('put in') } catch (e) { ok(String(e)) } }, 20)
})).catch((e) => String(e))
await wait(1500); await done()
eq(await page.evaluate(() => { const s = window.bento.doc.sheets[2], v = s.data.a.v; let n = 0; s.rids.forEach(([a, k]) => { for (let i = 0; i < k; i++, n++) if (a + i <= 60000 && v[n] !== `item${a + i}` && v[n] !== `ware ${a + i}`) window.__bad = (window.__bad ?? 0) + 1 }); return [window.__bad ?? 0, s.rids.length > 1, v[0]] }), [0, true, 'new'], `a row put in meanwhile: every value stays with its record (${twice})`)
await page.locator('.dx-tab').first().click(); await wait(400); await press('Control+h'); await page.selectOption('.dx-find-scope', 'book'); await type(' h'); await page.locator('.dx-find-r').fill(''); await page.locator('.dx-find-ra').click(); await wait(900)
eq(await page.evaluate(() => { const c = window.bento.doc.sheets[1].cells.C3; return [c.v, c.format] }), [1.0625, '[h]:mm'], 'a text on a sheet that is not shown is read as on the one that is')
await page.selectOption('.dx-find-scope', 'sheet'); await page.locator('.dx-tab').nth(1).click(); await wait(300); await press('Control+h'); await type('two'); await page.locator('.dx-find-r').fill('2'); await page.locator('.dx-find-ra').dblclick(); await wait(400)
eq([await cell('A1', 1), (await on())[2]], ['Ware on 2', '1 replaced'], 'a double click on Replace all: it says what it did')
await page.locator('.dx-tab').first().click(); await wait(500); await press('Control+h')
// somebody else, who does not stop, and a step asked for meanwhile
await now(() => { let n = 0; window.__busy = setInterval(() => window.__sync.store.commit({ op: 'setCanvasCells', sheet: 'one', cells: { [`D${++n}`]: { v: n } } }), 60) })
await now(() => { const q = document.querySelector('.dx-find-q'), r = document.querySelector('.dx-find-r'); r.value = 'Thing'; q.value = 'ware'; q.dispatchEvent(new Event('input')); document.querySelector('.dx-find-ra').click(); document.querySelector('.dx-find-next').click() })
await wait(200); await press('Control+f')
const came = await page.waitForFunction(() => window.bento.doc.sheets[0].cells.A60000.v === 'Thing 60000', null, { timeout: 15000 }).then(() => true, () => false); await now(() => clearInterval(window.__busy)); await wait(900)
eq([came, await cell('A1', 0), await cell('D3', 0)], [true, 'Thing 1', 3], 'while somebody else goes on writing it comes all the same, and their cells stay')
// what was said of the search before goes at once with the next word, and not when that has been looked for
eq(await now(() => { const q = document.querySelector('.dx-find-q'), n = document.querySelector('.dx-find-note'), was = n.textContent; q.value = 'nothing at all'; q.dispatchEvent(new Event('input')); return [/replaced/.test(was), n.hidden, document.querySelector('.dx-find-count').textContent] }), [true, true, '…'], 'another word: "… replaced" of the one before is gone at once')
await page.locator('.dx-find-ra').click(); const none = await page.waitForFunction(() => { const n = document.querySelector('.dx-find-note'); return !n.hidden && n.textContent }, null, { timeout: 20000 }).then((h) => h.jsonValue(), () => 'nothing')
eq(none, '0 replaced', 'nothing found, nothing replaced, and that is said')

eq(errors, [], 'no error on the page')
await browser.close()
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
