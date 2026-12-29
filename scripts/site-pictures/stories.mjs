// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// What happens in each film of films.mjs. `file` is a document in working/site-pictures/out/;
// `before` sets the scene, unrecorded, and `act` is what is seen (without one there is only the still).
const press = (p, re) => p.evaluate((re) => { [...document.querySelectorAll('button')].find((e) => new RegExp(re).test(e.textContent.trim()))?.click() }, re)
/** dash without the panel of properties. */
const wide = (p) => p.evaluate(() => [...document.querySelectorAll('button')].find((e) => /Hide properties/.test(e.title || e.getAttribute('aria-label') || ''))?.click())
export const STORIES = {
  'slides-speaker': { file: 'deck',
    async before(p, a, c) {
      await p.evaluate(() => { for (const s of window.bento.doc.slides) if (s.id === 'v3') s.notes = 'Every month is ahead of last winter.\n\nThe N5 brings a quarter of the growth. Say it slowly: it is the new line.\n\nThen the fares.'; document.querySelectorAll('.ed-sidebar .ed-thumb')[2].click() }); await a.wait(400)
      await p.evaluate(() => document.querySelector('[aria-label*="lideshow options"],[title*="lideshow options"]')?.click() ?? [...document.querySelectorAll('button')].find((e) => /^Slideshow$/.test(e.textContent.trim()))?.nextElementSibling?.click()); await a.wait(400)
      const [w] = await Promise.all([c.waitForEvent('page'), p.evaluate(() => [...document.querySelectorAll('button')].find((e) => /speaker/i.test(e.textContent) && e.offsetParent)?.click())]); await w.setViewportSize({ width: 1024, height: 640 }); await w.waitForTimeout(600); await press(p, '^Slideshow$'); await w.waitForTimeout(2500); return w } },
  // keys: a whole picture every so many, because the page lets you pull this one back and forth.
  // Its clock (.8 rest, 1.4 with a glide of 1.3, .9 rest, the same again, .7 rest) is written into data-stops in slides.html.
  'slides-morph': { file: 'morph', size: [1280, 720], crf: 26, fps: 60, keys: 30, out: 1280,
    async before(p, a) { await p.mouse.move(2, 718); await press(p, '^Slideshow$'); await a.wait(1800); await p.evaluate(() => window.bento.anim.setManual(true)) },
    async act(p, a) { await a.wait(800); await p.keyboard.press('ArrowRight'); await p.waitForTimeout(150); await a.glide(1.4); await a.wait(900); await p.keyboard.press('ArrowRight'); await p.waitForTimeout(150); await a.glide(1.4); await a.wait(700) } },
  'slides-themes': { file: 'starter',
    async before(p, a) { await a.wait(200) },
    async act(p, a) {
      const t = await p.evaluateHandle(() => [...document.querySelectorAll('button')].find((e) => /Themes…/.test(e.textContent) && e.offsetParent)); await a.wait(400); await a.click(t.asElement()); await a.wait(500)
      for (const n of ['Swiss', 'Midnight', 'Dune']) { const c = p.locator(`text=${n}`).last(); await c.scrollIntoViewIfNeeded(); await a.wait(120); await a.click(c, .5, -1.6, 420); await a.wait(800) } } },
  'slides-assist': { file: 'assist', size: [1280, 720],
    async before(p, a) { console.log('assist', JSON.stringify(await p.evaluate(() => window.bento.validate())).slice(0, 200)); await p.evaluate(() => document.querySelectorAll('.ed-sidebar .ed-thumb')[3].click()); await a.wait(500); await press(p, '^Slideshow$'); await a.wait(2600); await p.addStyleTag({ content: '.slide-number,.progress{display:none!important}' }) } },
  'slides-chart': { file: 'deck', size: [1280, 720],
    async before(p, a) { await p.evaluate(() => document.querySelectorAll('.ed-sidebar .ed-thumb')[2].click()); await a.wait(500); await press(p, '^Slideshow$'); await a.wait(2600) },
    async act(p, a) { await a.to(300, 520); await a.wait(700); await a.to(480, 480); await a.wait(700); await a.to(760, 460); await a.wait(900) } },
  'spaces-write': { file: 'space',
    async before(p, a) { await p.locator('text=Minutes').first().click(); await a.wait(500) },
    async act(p, a) {
      await a.wait(300); await a.click(p.locator('[data-block-id]').last(), .45, .5); await p.keyboard.press('End'); await a.key('Enter', 200); await a.type('Mette walks the platform: [['); await a.wait(250); await a.type('stati'); await a.wait(450); await a.key('Enter', 500)
      await a.key('Enter'); await a.key('Enter', 200); await a.type('## Next week'); await a.key('Enter', 200); await a.type('[] Order the new signs'); await a.key('Enter', 200); await a.type('Call Hamburg'); await a.wait(900) } },
  'spaces-links': { file: 'space',
    async before(p, a) { await p.locator('text=N5 Stockholm').first().click(); await a.wait(500) },
    async act(p, a) {
      await a.wait(500); await a.click(p.locator('text=Crew plan, Stockholm').nth(1), .5, .5); await a.wait(800)
      const g = await p.evaluateHandle(() => [...document.querySelectorAll('button')].find((e) => /^Graph/.test(e.title || e.getAttribute('aria-label') || ''))); await a.click(g.asElement()); for (let i = 0; i < 14; i++) await a.wait(100, 90); await a.wait(700) } },
  'spaces-board': { file: 'space',
    async before(p, a) { await p.locator('text=Launch board').first().click(); await a.wait(700); await p.evaluate(() => document.activeElement?.blur()) },
    async act(p, a) { await a.wait(300); const c = await a.box('text=Station signs, Hamburg >> nth=1'); await a.to(c.x + 60, c.y + 10); await a.snap(150); await p.mouse.down(); await a.to(c.x + 90, c.y + 20, 200); await a.to(c.x + 260, c.y + 30, 700); await a.wait(250); await p.mouse.up(); await a.wait(900) } },
  'spaces-search': { file: 'space',
    async act(p, a) { await a.wait(300); await a.key('Control+k', 300); await a.type('platform 8', 90); await a.wait(800); await a.key('Enter'); await a.wait(1100) } },
  'dash-formula': { file: 'book', keeps: true,
    async before(p, a) { await wide(p); await a.wait(400) },
    async act(p, a) { await a.wait(300); await a.click(p.locator('text=Forecast, 3 September').first(), 2.9, .5); await a.type('=XLOOKUP("N3"', 85); await a.wait(500); await a.keep(); await a.type(',A8:A12,D8:D12)', 85); await a.wait(400); await a.key('Enter'); await a.wait(900) } },
  'dash-pivot': { file: 'book',
    async before(p, a) { await p.locator('text=By line').last().click(); await a.wait(500) },
    async act(p, a) { await a.wait(500); await a.click('.dpf-field[data-col=status]', .1, .5); await a.wait(900); await a.click('.dpf-field[data-col=month]', .1, .5); await a.wait(700); await a.click('.dpf-field[data-col=berths]', .1, .5); await a.wait(1100) } },
  'dash-views': { file: 'book', keeps: true,
    async before(p, a) { await wide(p); await p.locator('text=Bookings').last().click(); await a.wait(500) },
    async act(p, a) { await a.wait(400); await a.click('text=New view'); await a.wait(300); await a.click('text=Kanban'); await a.wait(1100); await a.keep(); await a.click('text=New view'); await a.wait(300); await a.click('text=Gallery'); await a.wait(1000); await a.click('text=All rows'); await a.wait(1100) } },
  'dash-sql': { file: 'book',
    async before(p, a) { await wide(p); await p.locator('text=Bookings').last().click(); await a.wait(300); await p.evaluate(() => [...document.querySelectorAll('button')].find((e) => /Ask the workbook a quest/.test((e.title || '') + (e.getAttribute('aria-label') || '')))?.click()); await a.wait(400) },
    async act(p, a) { await a.wait(300); await a.click('.dx-sql-input', .3, .4); await a.key('Control+a', 200); await p.evaluate(() => document.execCommand('insertText', false, 'SELECT Route, SUM(Revenue) AS Total\nFROM Bookings\nGROUP BY Route')); await a.wait(700); await a.key('Control+Enter'); await a.wait(700); await a.key('Control+End'); await a.type('\nORDER BY Total DESC', 60); await a.key('Control+Enter'); await a.wait(1200) } },
}
