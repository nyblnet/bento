// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Chrome polish: where dragged slides land, tabs in narrow sidebars, hints in
// the speaker view, and a theme palette every colour picker can use.
//
//   npm run build:single --prefix slides && node scripts/test-slides-chrome-polish-browser.mjs
//
// WHAT THIS PROVES
//   1. Dragging slides in the list draws a thick accent line in the gap where
//      they will land — before a thumbnail when the pointer is above its
//      middle, after it below — moving with the pointer; no line where the
//      drop would change nothing; dropping lands exactly there (the end of the
//      list included); the line is gone after the drop.
//   2. Side and inspector tabs stay inside their own boxes at the narrowest
//      panel widths, in en, pt and de: no tab overlaps another or leaves the
//      bar, a cut label ends in an ellipsis, and every tab keeps its full name.
//   3. The speaker view's buttons explain themselves through the app's hint
//      (delayed, with the key as a chip), with no native title tooltip.
//   4. The Theme section is the brand palette: code colours have their own
//      section; Accent 2–6 can be added and removed; every colour picker
//      offers every palette colour; picking Accent 3 and then editing
//      Accent 3 re-colours the shape, one undo step each.
//   5. Every button in the dark notices (restore, updated, cannot save in place,
//      changed on disk) has at least 4.5:1 text at rest, hovered, focused and
//      pressed, in both themes; a filled one's edge and the focus ring 3:1.
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const { cases } = await import('./lib/rig-parallel.mjs')
const SHELL = process.env.SHELL_HTML || fileURLToPath(new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url))

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const run = async (fn) => { try { await fn() } catch (e) { ok(false, `threw: ${String(e.message).split('\n')[0]}`) } }
const rect = (id, x, extra = {}) => ({ id, type: 'shape', shape: 'rect', x, y: 100, w: 200, h: 100, rotation: 0, opacity: 1, fill: '#ff0000', stroke: 'transparent', strokeWidth: 0, radius: 0, ...extra })
const slide = (id, elements = [], extra = {}) => ({ id, background: '#ffffff', transition: 'none', notes: '', elements, ...extra })

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const open = async ({ locale = 'en-US', width = 1440, slides, storage = {} } = {}) => {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, locale })
  await ctx.addInitScript((storage) => { try { localStorage.setItem('bento-slideshow-started', '1'); for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v) } catch {} }, storage)
  await ctx.route(/^https?:/, (r) => r.abort())
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto('file://' + SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-props .ed-tabs'))
  if (slides) {
    // the fixtures bring their own slides onto a plain theme: the starter deck's palette slots and tokens (ae0942c4) are not theirs
    await p.evaluate((slides) => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.slides = slides; delete d.theme.palette; delete d.theme.tokens; window.bento.loadDoc(JSON.stringify(d)) }, slides)
    await p.waitForTimeout(400)
  }
  return { p, ctx, errors }
}
const order = (p) => p.evaluate(() => window.bento.doc.slides.map((s) => s.id))

// ---------------------------------------------------------------- 1
console.log('\n1. where dragged slides land\n')
await run(async () => {
  const { p, ctx, errors } = await open({ slides: [slide('a'), slide('b'), slide('b1', [], { stateOf: 'b' }), slide('c'), slide('d')] })
  const thumb = (i) => p.locator(`.ed-thumbs .ed-thumb[data-index="${i}"]`)
  const line = () => p.evaluate(() => {
    const g = document.querySelector('.ed-thumbs .ed-insertgap.drop')
    if (!g) return null
    const cs = getComputedStyle(g, '::before')
    return { at: g.getAttribute('data-at'), h: parseFloat(cs.height), bg: cs.backgroundColor, op: getComputedStyle(g).opacity, vis: getComputedStyle(g).visibility }
  })
  const box = async (i) => (await thumb(i).boundingBox())
  const a = await box(0)
  await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await p.mouse.down()
  // below the middle of b (whose state b1 follows it) → after the b unit = before c
  const b = await box(1)
  await p.mouse.move(b.x + b.width / 2, b.y + b.height * 0.8, { steps: 6 })
  await p.waitForTimeout(80)
  let l = await line()
  ok(l?.at === '3', `below b's middle the line sits after b and its state (before c) — at ${l?.at}`)
  ok(!!l && l.h >= 3 && l.op === '1' && l.vis === 'visible', `and it is a thick, visible line (${l?.h}px)`)
  const accent = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim())
  ok(!!l && l.bg !== 'rgba(0, 0, 0, 0)', `in a solid colour (${l?.bg}; accent ${accent})`)
  // above d's middle → before d
  const dd = await box(4)
  await p.mouse.move(dd.x + dd.width / 2, dd.y + dd.height * 0.2, { steps: 6 })
  await p.waitForTimeout(80)
  l = await line()
  ok(l?.at === '4', `above d's middle it moves to before d — at ${l?.at}`)
  // back over a itself → no-op, no line
  const a2 = await box(0)
  await p.mouse.move(a2.x + a2.width / 2, a2.y + a2.height * 0.3, { steps: 8 })
  await p.waitForTimeout(80)
  { const l0 = await line(); ok(l0 === null, `over its own place there is no line (the drop would change nothing) — ${JSON.stringify(l0)}`) }
  // past the last thumb → the end
  const d = await box(4)
  await p.mouse.move(d.x + d.width / 2, d.y + d.height * 0.9, { steps: 6 })
  await p.waitForTimeout(80)
  l = await line()
  ok(l?.at === '5', `below the last slide's middle the line is at the end — at ${l?.at}`)
  await p.mouse.up()
  await p.waitForTimeout(300)
  ok(JSON.stringify(await order(p)) === JSON.stringify(['b', 'b1', 'c', 'd', 'a']), `the drop lands at the end (${(await order(p)).join(',')})`)
  ok((await line()) === null && !(await p.locator('.ed-thumbs-dragging').count()), 'and the line is gone')
  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
  await ctx.close()
})

// ---------------------------------------------------------------- 2
console.log('\n2. tabs in the narrowest sidebars\n')
// the locales are separate contexts, side by side (lib/rig-parallel.mjs)
await cases(['en-US', 'pt-BR', 'de-DE'], async (locale, ok) => {
  {
    const { p, ctx } = await open({ locale, width: 1280 })
    await p.evaluate(() => document.querySelector('.ed-stage-scale [data-el-id]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    await p.waitForTimeout(300)
    // drag each resizer far past where it may go
    for (const [i, dx] of [[0, -600], [1, 600]]) {
      const h = await p.locator('.ed-resizer').nth(i).boundingBox()
      await p.mouse.move(h.x + h.width / 2, h.y + 200)
      await p.mouse.down()
      await p.mouse.move(h.x + h.width / 2 + dx, h.y + 200, { steps: 8 })
      await p.mouse.up()
      await p.waitForTimeout(250)
    }
    const bars = await p.evaluate(() => [...document.querySelectorAll('.ed-sidebar .ed-icon-tabs, .ed-props .ed-icon-tabs, .ed-props .ed-tabs')].filter((b, i, a) => a.indexOf(b) === i).map((bar) => {
      const r = bar.getBoundingClientRect()
      const panel = bar.closest('.ed-sidebar, .ed-props').getBoundingClientRect()
      const tabs = [...bar.querySelectorAll(':scope > button')].map((b) => {
        const br = b.getBoundingClientRect()
        const n = b.querySelector('.ed-tab-name')
        const shown = !!n && getComputedStyle(n).display !== 'none'
        return { l: br.left, r: br.right, on: b.getAttribute('aria-selected') === 'true', glyph: !!b.querySelector('svg'), shown, cut: shown && n.scrollWidth > n.clientWidth + 1, named: !!(b.getAttribute('aria-label') || b.title) }
      })
      return { side: !!bar.closest('.ed-sidebar'), w: Math.round(panel.width), l: r.left, r: r.right, tabs }
    }))
    ok(bars.length === 2, `${locale}: one icon-tab bar on each side (${bars.length})`)
    for (const bar of bars) {
      const where = `${locale} ${bar.side ? 'side' : 'inspector'} tabs at ${bar.w}px`
      ok(bar.w > 0 && bar.w < 400, `${where}: the drag stopped at the panel's minimum`)
      ok(bar.tabs.every((t) => t.glyph), `${where}: every tab has its glyph`)
      ok(bar.tabs.every((t) => t.l >= bar.l - 0.5 && t.r <= bar.r + 0.5) && bar.tabs.every((t, i) => i === 0 || t.l >= bar.tabs[i - 1].r - 0.5), `${where}: no tab over another or outside the bar`)
      const sel = bar.tabs.find((t) => t.on)
      ok(!!sel && sel.shown && !sel.cut, `${where}: the chosen tab's name shows whole`)
      const others = bar.tabs.filter((t) => !t.on)
      ok(others.every((t) => t.shown && !t.cut) || others.every((t) => !t.shown), `${where}: the other tabs are all named or all glyphs — never a cut word`)
      ok(bar.tabs.every((t) => t.named), `${where}: every tab keeps its full name for the hint and screen readers`)
    }
    await ctx.close()
  }
}, { jobs: 3, ok })

await run(async () => {
  const { p, ctx } = await open({ locale: 'pt-BR' })
  const tabs = await p.evaluate(() => [...document.querySelectorAll('.ed-props .ed-tabs > button')].map((b) => ({ glyph: !!b.querySelector('svg'), on: b.getAttribute('aria-selected') === 'true', name: getComputedStyle(b.querySelector('.ed-tab-name') ?? b).display !== 'none' })))
  ok(tabs.length === 3 && tabs.every((t) => t.glyph), 'the inspector tabs carry glyphs, like the side column')
  ok(!!tabs.find((t) => t.on)?.name && (tabs.every((t) => t.name) || tabs.filter((t) => t.name).length === 1), 'the chosen tab says its name; the others all do or none do')
  // the panel's resize edge: its hint sits beside the pointer, never over a tab bar
  const edge = p.locator('.ed-resizer').last()
  const eb = await edge.boundingBox()
  await p.mouse.move(eb.x + eb.width / 2, eb.y + 24)
  await p.waitForTimeout(800)
  const over = await p.evaluate((y) => {
    const t = document.querySelector('.ed-tip:not([hidden])')?.getBoundingClientRect()
    if (!t) return 'no hint'
    if (t.top < 0) return `off the top of the window (${Math.round(t.top)})`
    if (Math.abs((t.top + t.bottom) / 2 - y) > 30) return `away from the pointer (${Math.round(t.top)}–${Math.round(t.bottom)}, pointer ${y})`
    const hit = [...document.querySelectorAll('.ed-tabs')].some((bar) => { const r = bar.getBoundingClientRect(); return t.left < r.right && t.right > r.left && t.top < r.bottom && t.bottom > r.top })
    return hit ? 'over the tabs' : 'clear'
  }, Math.round(eb.y + 24))
  ok(over === 'clear', `the resize edge's hint sits beside the pointer, clear of the tabs (${over})`)
  await ctx.close()
})

// the sliding pill sits exactly on the chosen tab, on both bars
const pillOff = (p) => p.evaluate(() => [...document.querySelectorAll('.ed-sidebar .ed-icon-tabs, .ed-props .ed-icon-tabs')].map((bar) => {
  const on = bar.querySelector(':scope > [aria-selected="true"]')
  const ps = getComputedStyle(bar, '::before')
  const m = /matrix\(([^)]+)\)/.exec(ps.transform)
  const x = m ? parseFloat(m[1].split(',')[4]) : 0
  const b = bar.getBoundingClientRect(), r = on.getBoundingClientRect()
  return { side: bar.closest('.ed-sidebar') ? 'side' : 'inspector', dx: Math.abs(b.left + bar.clientLeft + x - r.left), dw: Math.abs(parseFloat(ps.width) - r.width) }
}))
await cases(['en-US', 'pt-BR', 'de-DE'].flatMap((locale) => [['narrow', { left: 110, right: 190 }], ['default', { left: 232, right: 264 }], ['wide', { left: 330, right: 440 }]].map((wp) => [locale, ...wp])), async ([locale, w, panels], ok) => {
  {
    {
      const { p, ctx } = await open({ locale, width: 1440, storage: { 'bento-ed-panels': JSON.stringify(panels) } })
      await p.evaluate(() => document.querySelector('.ed-stage-scale [data-el-id]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
      await p.waitForTimeout(500)
      const where = `${locale} ${w}`
      const fine = (rs) => rs.length === 2 && rs.every((r) => r.dx <= 0.5 && r.dw <= 0.5)
      const say = (rs) => rs.map((r) => `${r.side} ±${r.dx.toFixed(1)}/${r.dw.toFixed(1)}`).join(', ')
      let rs = await pillOff(p)
      ok(fine(rs), `${where}: after load the pill sits on the chosen tab (${say(rs)})`)
      // a web font arriving late reflows the tabs while the bar keeps its width
      await p.addStyleTag({ content: '.ed-icon-tabs button { font-family: Georgia, serif; font-size: 13px; letter-spacing: .04em; }' })
      await p.waitForTimeout(400)
      rs = await pillOff(p)
      ok(fine(rs), `${where}: after the tabs' font changes under it (${say(rs)})`)
      // across the name-fit threshold: drag both panels to their narrowest
      for (const [i, dx] of [[0, -600], [1, 600]]) {
        const h = await p.locator('.ed-resizer').nth(i).boundingBox()
        await p.mouse.move(h.x + h.width / 2, h.y + 200); await p.mouse.down()
        await p.mouse.move(h.x + h.width / 2 + dx, h.y + 200, { steps: 6 }); await p.mouse.up()
      }
      await p.waitForTimeout(400)
      rs = await pillOff(p)
      ok(fine(rs), `${where}: after resizing past the names' threshold (${say(rs)})`)
      // and after choosing another tab on each bar
      await p.locator('.ed-sidebar .ed-icon-tabs > button').nth(1).click()
      await p.locator('.ed-props .ed-icon-tabs > button').nth(1).click()
      await p.waitForTimeout(400)
      rs = await pillOff(p)
      ok(fine(rs), `${where}: after switching tabs (${say(rs)})`)
      await ctx.close()
    }
  }
}, { jobs: 3, ok })

// the inspector rebuilds its tab bar on every selection change: the pill must
// land on the new bar's chosen tab without anyone touching a resizer
await cases(['en-US', 'pt-BR'], async (locale, ok) => {
  {
    const { p, ctx } = await open({ locale, slides: [slide('s1', [rect('r', 100), { id: 't', type: 'text', x: 500, y: 100, w: 300, h: 80, rotation: 0, opacity: 1, html: 'Hello', fontSize: 32, fontFamily: 'system-ui', fontWeight: 400, color: '#111111', align: 'left', valign: 'top', lineHeight: 1.2 }])] })
    const fine = (rs) => rs.length === 2 && rs.every((r) => r.dx <= 0.5 && r.dw <= 0.5)
    const say = (rs) => rs.map((r) => `${r.side} ±${r.dx.toFixed(1)}/${r.dw.toFixed(1)}`).join(', ')
    const pick = async (id) => { await p.evaluate((id) => document.querySelector(`.ed-layer[data-id="${id}"]`)?.dispatchEvent(new MouseEvent('click', { bubbles: true })), id); await p.waitForTimeout(350) }
    const steps = [
      ['selecting a shape', () => pick('r')],
      ['deselecting', async () => { await p.mouse.click(5, 450); await p.waitForTimeout(350) }],
      ['selecting a text box', () => pick('t')],
      ['switching the inspector tab', async () => { await p.locator('.ed-props .ed-icon-tabs > button').nth(1).click(); await p.waitForTimeout(350) }],
      ['selecting the shape again', () => pick('r')],
    ]
    await p.click('.ed-side-tabs [data-view="layers"]'); await p.waitForTimeout(250)
    for (const [what, act] of steps) {
      await act()
      const rs = await pillOff(p)
      ok(fine(rs), `${locale}: after ${what}, with no resizing, the pill sits on the chosen tab (${say(rs)})`)
    }
    await ctx.close()
  }
}, { jobs: 2, ok })

// ---------------------------------------------------------------- 3
console.log('\n3. the speaker view explains itself with the app hint\n')
await run(async () => {
  const { p, ctx, errors } = await open({ slides: [slide('a', [rect('r', 100)]), slide('b')] })
  await p.keyboard.press('F5')
  await p.waitForTimeout(900)
  const [sv] = await Promise.all([ctx.waitForEvent('page', { timeout: 8000 }), p.keyboard.press('s')])
  await sv.waitForSelector('.sv-btn', { timeout: 8000 })
  const btn = sv.locator('.sv-btn[data-nav="laser"], .sv-btn').first()
  const name = await btn.getAttribute('aria-label')
  await btn.hover()
  await sv.waitForTimeout(150)
  const early = await sv.evaluate(() => { const t = document.querySelector('.ed-tip'); return !!t && !t.hidden })
  await sv.waitForTimeout(600)
  const tip = await sv.evaluate(() => { const t = document.querySelector('.ed-tip'); return t && !t.hidden ? { text: t.textContent, keys: t.querySelectorAll('kbd').length } : null })
  const titled = await btn.getAttribute('title')
  ok(!early, 'the hint waits for the pointer to rest (not shown at 150ms)')
  ok(!!tip && !!tip.text, `then the app's hint shows (${tip?.text ?? 'none'}) for "${name}"`)
  ok(titled === null, `and the native title is borrowed while it shows, so the browser draws no second tooltip (title=${titled})`)
  // any speaker button with a key in its name gets the key as a chip
  const keyed = sv.locator('.sv-btn[title*="("]').first()
  if (await keyed.count()) {
    await sv.mouse.move(0, 0); await sv.waitForTimeout(400)
    await keyed.hover(); await sv.waitForTimeout(700)
    const k = await sv.evaluate(() => document.querySelectorAll('.ed-tip:not([hidden]) kbd').length)
    ok(k > 0, 'a button with a shortcut shows it as a key chip')
  }
  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
  await ctx.close()
})

// ---------------------------------------------------------------- 4
console.log('\n4. one home for the deck\'s colours, and one token picker\n')
await run(async () => {
  const { p, ctx, errors } = await open({ slides: [slide('s1', [rect('r', 100)]), slide('s2')] })
  const el = () => p.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc.slides[0].elements[0])))
  const undo = async () => { await p.evaluate(() => window.bento.undo()); await p.waitForTimeout(250) }
  // the slide's Theme section: no colours, a way to where they live
  await p.evaluate(() => window.bento.store?.select?.([]))
  await p.mouse.click(5, 450) // nothing selected: the slide's panel
  await p.waitForTimeout(300)
  const theme = await p.evaluate(() => {
    const head = [...document.querySelectorAll('.ed-props .ed-section')].find((h) => h.dataset.key === 'Theme')
    const body = head?.nextElementSibling
    return head ? { colours: body?.querySelectorAll('input[type=color]').length ?? 0, link: !!body?.querySelector('.ed-theme-tokens') } : null
  })
  ok(!!theme && theme.colours === 0 && theme.link, `the slide's Theme section lists no colours, only the way to Tokens (${JSON.stringify(theme)})`)
  ok(!(await p.locator('.ed-props .ed-section[data-key="Code colors"]').count()), 'a deck with no code has no Code colors section')
  await p.locator('.ed-props .ed-theme-tokens').click()
  await p.waitForTimeout(250)
  ok((await p.getAttribute('.ed-sidebar', 'data-view')) === 'tokens', 'its link opens the Tokens view')

  // the Tokens view: the theme colours as a built-in group, a slot added from +
  const builtins = await p.evaluate(() => [...document.querySelectorAll('.ed-tokens-group[data-type="color"] .ed-token-builtin')].map((r) => r.dataset.slot))
  ok(JSON.stringify(builtins) === JSON.stringify(['bg1', 'tx1', 'accent1']), `Theme lists Background, Text, Accent 1 (${builtins.join(',')})`)
  ok(!(await p.locator('.ed-token-badge').count()), 'no per-row Theme badge — the group says it')
  await p.locator('.ed-tokens-sub .ed-tokens-subadd').click()
  await p.waitForTimeout(150)
  await p.locator('.ed-ctxmenu button, .ed-ctxmenu [role=menuitem]').filter({ hasText: /Accent 3/ }).first().click()
  await p.waitForTimeout(300)
  ok(await p.evaluate(() => !!window.bento.doc.theme.palette?.accent3), 'Theme ＋ adds Accent 3 to the palette')

  // the shape's fill follows Accent 3 from the picker — one undo step
  await p.evaluate(() => document.querySelector('.ed-layer[data-id="r"], .ed-side-layers [data-id="r"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  await p.evaluate(() => { const r = document.querySelector('.ed-stage-scale [data-el-id="r"]'); r?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 0, clientY: 0 })) })
  await p.evaluate(() => window.bento.select?.(['r']) ?? null)
  await p.waitForTimeout(300)
  if (!(await p.locator('.ed-props .ed-section[data-key="Fill"] .ed-sec-cat').count())) {
    const box = await p.locator('.ed-stage-scale [data-el-id="r"]').boundingBox()
    await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await p.waitForTimeout(300)
  }
  await p.locator('.ed-props .ed-section[data-key="Fill"] .ed-sec-cat').first().click()
  await p.waitForTimeout(250)
  const groups = await p.evaluate(() => [...document.querySelectorAll('.ed-tokpick .ed-morph-pick-h')].map((h) => h.textContent))
  ok(groups[0] === 'Theme', `the colour picker opens on the Theme group (${groups.join(' · ')})`)
  ok(!!(await p.locator('.ed-tokpick input[type=search]').count()) && !!(await p.locator('.ed-tokpick-foot').count()), 'with a search box, and its actions as a list at the foot')
  await p.locator('.ed-tokpick input[type=search]').fill('accent 3')
  ok((await p.locator('.ed-tokpick-opt:not([hidden])').count()) === 1, 'typing filters the rows')
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter')
  await p.waitForTimeout(300)
  let r = await el()
  ok(r.themeRefs?.fill === 'accent3' && r.fill.toLowerCase().startsWith(await p.evaluate(() => window.bento.doc.theme.palette.accent3.toLowerCase())), `picking Accent 3 makes the fill follow it (${r.themeRefs?.fill}, ${r.fill})`)
  ok(!!(await p.locator('.ed-props .ed-color-token-name').filter({ hasText: 'Accent 3' }).count()), 'the field shows Accent 3 as a pill')
  await undo()
  r = await el()
  ok(!r.themeRefs?.fill && r.fill === '#ff0000', 'one undo lets go of it')
  await p.evaluate(() => window.bento.redo()); await p.waitForTimeout(250)

  // editing Accent 3 in the Tokens view re-colours the shape — one undo step
  await p.click('.ed-side-tabs [data-view="tokens"]'); await p.waitForTimeout(250)
  const val = p.locator('.ed-token-builtin[data-slot="accent3"] .ed-token-value')
  await val.click()
  const field = p.locator('.ed-token-builtin[data-slot="accent3"] input.ed-edit-field')
  ok(await field.count() === 1, 'a click on the value turns the text into a field')
  await field.fill('123456'); await field.press('Enter')
  await p.waitForTimeout(400)
  ok(!(await p.locator('.ed-side-tokens input.ed-edit-field').count()), 'Enter commits and the field is text again')
  r = await el()
  ok(r.fill.toLowerCase().startsWith('#123456'), `the shape follows the new Accent 3 (${r.fill})`)
  await undo()
  r = await el()
  ok(!r.fill.toLowerCase().startsWith('#123456') && r.themeRefs?.fill === 'accent3', 'one undo puts Accent 3 and the shape back')

  // a number field: the dot opens the same picker; a made token binds; the pill reopens it
  await p.evaluate(() => { const d = window.bento.doc; d.theme.tokens = { set: { 'space.md': { type: 'number', values: { default: 24 } } } } })
  await p.evaluate(() => window.bento.store?.emit?.('doc'))
  const radius = p.locator('.ed-props .ed-mini:has(input[aria-label="Corner radius"]) .ed-token-dot')
  if (await radius.count()) {
    await radius.evaluate((d) => d.click()); await p.waitForTimeout(250)
    ok(!!(await p.locator('.ed-tokpick').count()), 'a number field\'s dot opens the same picker')
    await p.locator('.ed-tokpick-act').filter({ hasText: /token from this value/ }).click(); await p.waitForTimeout(300)
    r = await el()
    ok(/^\$/.test(r.themeRefs?.radius ?? ''), `"Make a token from this value" binds the field to a new token (${r.themeRefs?.radius})`)
    // named for its field (every number field used to make `space`), and the
    // toast counts one use as one
    const toast = await p.locator('.ed-toast').last().textContent().catch(() => '')
    ok(r.themeRefs?.radius === '$radius.corner' && /— 1 use follows it/.test(toast), `the token is named for the field and its one use reads as one (${r.themeRefs?.radius}; "${toast}")`)
    await p.locator('.ed-props .ed-token-pill-name').first().click(); await p.waitForTimeout(250)
    ok(!!(await p.locator('.ed-tokpick-opt[aria-selected="true"]').count()), 'the pill reopens the picker with its token checked')
    await p.keyboard.press('Escape')
  } else ok(false, 'the corner radius field has a token dot')

  // a token's name edits in place and returns to text
  await p.click('.ed-side-tabs [data-view="tokens"]'); await p.waitForTimeout(250)
  const nm = p.locator('.ed-token-row[data-token] .ed-token-name').first()
  const before = await nm.textContent()
  await nm.click()
  await p.locator('.ed-token-row[data-token] input.ed-edit-field').fill('space.lg'); await p.keyboard.press('Enter')
  await p.waitForTimeout(350)
  ok(!(await p.locator('.ed-side-tokens input.ed-edit-field').count()) && (await p.locator('.ed-token-row[data-token="space.lg"] .ed-token-name').textContent()) === 'space.lg', `a renamed token reads as text again (${before} → space.lg)`)
  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
  await ctx.close()
})

// the Tokens view in the inspector's grammar: one column grid, real section headers
for (const [w, left] of [['default', 188], ['wide', 330]]) {
  await run(async () => {
    const { p, ctx, errors } = await open({ storage: { 'bento-ed-panels': JSON.stringify({ left, right: 264 }) } })
    await p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.theme.tokens = { set: { 'space.md': { type: 'number', values: { default: 16 } }, 'color.brand.primary': { type: 'color', values: { default: '#e0457b' } }, 'font.body': { type: 'fontFamily', values: { default: 'Georgia, serif' } } } }; window.bento.loadDoc(JSON.stringify(d)) })
    await p.waitForTimeout(400)
    await p.click('.ed-side-tabs [data-view="tokens"]'); await p.waitForTimeout(300)
    const g = await p.evaluate(() => {
      const rows = [...document.querySelectorAll('.ed-side-tokens .ed-tokens-group .ed-token-row:not(.ed-token-adding)')]
      const edge = (r, sel, side) => { const e = r.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return Math.round((side === 'r' ? b.right : b.left) * 2) / 2 }
      const col = (sel, side) => [...new Set(rows.map((r) => edge(r, sel, side)).filter((x) => x !== null))]
      const insp = document.querySelector('.ed-props .ed-section'), tok = document.querySelector('.ed-side-tokens .ed-tokens-group > .ed-section')
      const st = (e) => { if (!e) return 'none'; const c = getComputedStyle(e); return [c.fontSize, c.fontWeight, c.letterSpacing, c.textTransform].join(' ') }
      const sub = document.querySelector('.ed-side-tokens .ed-tokens-sub')
      const side = document.querySelector('.ed-sidebar').getBoundingClientRect()
      return {
        rows: rows.length,
        valueRight: col('.ed-token-value', 'r'), lead: col(':scope > :first-child', 'l'), name: col('.ed-token-name', 'l'), uses: col('.ed-token-uses', 'l'), more: col('.ed-token-more, .ed-token-more-none', 'l'),
        header: [st(tok), st(insp)], sub: sub && tok ? [parseFloat(getComputedStyle(sub).fontSize), parseFloat(getComputedStyle(tok).fontSize), getComputedStyle(sub).color, getComputedStyle(tok).color] : [0, 0, '', ''],
        types: [...document.querySelectorAll('.ed-side-tokens .ed-tokens-group')].filter((gr) => gr.querySelector(':scope > .ed-section .ed-sec-act')).map((gr) => gr.dataset.type).join(','),
        addRow: !!document.querySelector('.ed-side-tokens .ed-tokens-addrow'),
        fill: rows.every((r) => { const b = r.getBoundingClientRect(); return b.width >= side.width - 24 - 16 }),
        modesInTitle: !!document.querySelector('.ed-side-tokens .ed-tokens-head .ed-tokens-modes'),
      }
    })
    const where = `Tokens view, ${w}`
    ok(g.rows >= 5, `${where}: rows to measure (${g.rows})`)
    ok(g.valueRight.length === 1, `${where}: every value ends on the same right edge (${g.valueRight.join(', ')})`)
    ok(g.lead.length === 1 && g.name.length === 1 && g.uses.length === 1 && g.more.length === 1, `${where}: preview, name, uses and ⋯ start at the same x on every row (${[g.lead, g.name, g.uses, g.more].map((c) => c.join('/')).join(' · ')})`)
    ok(g.header[0] === g.header[1], `${where}: a type group's header is the inspector's section header (${g.header[0]} vs ${g.header[1]})`)
    ok(g.sub[0] < g.sub[1] && g.sub[2] !== g.sub[3], `${where}: the Theme subheading is smaller and quieter (${g.sub[0]}px vs ${g.sub[1]}px)`)
    ok(g.types === 'color,number,fontSize,opacity,fontFamily,shadow' && !g.addRow, `${where}: every token type is its own section with a fold and + — no link row (${g.types})`)
    ok(g.fill, `${where}: rows use the column's full width`)
    ok(g.modesInTitle, `${where}: the modes sit on the title line`)
    ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
    await ctx.close()
  })
}

await run(async () => {
  // (b) a literal that already IS a theme colour binds to it, not to a twin token;
  // (a) a multi-selection binds every element and shows the shared pill
  const { p, ctx, errors } = await open({ slides: [slide('s1', [rect('a', 100, { fill: '#ff9e8a' }), rect('b', 400, { fill: '#ff9e8a' }), rect('c', 700)])] })
  await p.evaluate(() => { window.bento.doc.theme.accent = '#ff9e8a' })
  const els = () => p.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc.slides[0].elements)))
  const pickLayers = async (...ids) => { await p.evaluate((ids) => ids.forEach((id, i) => document.querySelector(`.ed-layer[data-id="${id}"]`)?.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: i > 0 }))), ids); await p.waitForTimeout(300) }
  await pickLayers('a')
  await p.locator('.ed-props .ed-section[data-key="Fill"] .ed-sec-cat').first().click(); await p.waitForTimeout(250)
  const acts = await p.locator('.ed-tokpick-act').allTextContents()
  ok(acts.some((a) => /Bind 2 uses to Accent 1/.test(a)) && !acts.some((a) => /Make a token/.test(a)), `a colour equal to Accent 1 offers to bind its uses to Accent 1 (${acts.join(' / ')})`)
  await p.locator('.ed-tokpick-act').filter({ hasText: /Bind 2 uses/ }).click(); await p.waitForTimeout(300)
  let e = await els()
  ok(e[0].themeRefs?.fill === 'accent1' && e[1].themeRefs?.fill === 'accent1' && !(await p.evaluate(() => Object.keys(window.bento.doc.theme.tokens?.set ?? {}).length)), 'both uses now follow Accent 1, and no duplicate token was made')
  await p.evaluate(() => window.bento.undo()); await p.waitForTimeout(250)
  e = await els()
  ok(!e[0].themeRefs?.fill && !e[1].themeRefs?.fill, 'one undo takes it back')
  // one use reads as one, in the offer and in its toast (not "1 uses")
  await p.evaluate(() => { window.bento.doc.slides[0].elements[1].fill = '#123456' })
  await pickLayers('c'); await pickLayers('a')
  await p.locator('.ed-props .ed-section[data-key="Fill"] .ed-sec-cat').first().click(); await p.waitForTimeout(250)
  const one = (await p.locator('.ed-tokpick-act').allTextContents()).find((a) => /^Bind/.test(a.trim())) ?? ''
  await p.locator('.ed-tokpick-act').filter({ hasText: /^Bind/ }).click(); await p.waitForTimeout(300)
  const said = await p.locator('.ed-toast').last().textContent().catch(() => '')
  ok(/Bind 1 use to Accent 1/.test(one) && /1 use now follows Accent 1/.test(said), `one use reads as one (${one.trim()}; "${said}")`)
  await p.evaluate(() => window.bento.undo()); await p.waitForTimeout(250)
  await p.evaluate(() => { window.bento.doc.slides[0].elements[1].fill = '#ff9e8a' })
  await pickLayers('a', 'b', 'c')
  const btn = p.locator('.ed-props [data-shared="fill"] button[aria-label="Colors & tokens"]')
  ok(await btn.count() === 1, 'a multi-selection\'s Fill has the token picker')
  await btn.click(); await p.waitForTimeout(250)
  await p.locator('.ed-tokpick-opt[data-key="accent1"]').click(); await p.waitForTimeout(300)
  e = await els()
  ok(e.every((x) => x.themeRefs?.fill === 'accent1'), 'picking Accent 1 binds all three')
  ok(await p.locator('.ed-props [data-shared="fill"] .ed-color-token-name').filter({ hasText: 'Accent 1' }).count() === 1, 'and the shared field shows the Accent 1 pill')
  await p.evaluate(() => window.bento.undo()); await p.waitForTimeout(250)
  e = await els()
  ok(e.every((x) => !x.themeRefs?.fill), 'one undo lets go of all three')
  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
  await ctx.close()
})

await run(async () => {
  const code = { id: 'c', type: 'code', x: 100, y: 100, w: 400, h: 200, rotation: 0, opacity: 1, code: 'let x = 1', lang: 'js', fontSize: 18, fontFamily: 'monospace' }
  const { p, ctx } = await open({ slides: [slide('s1', [code])] })
  await p.mouse.click(5, 450); await p.waitForTimeout(300)
  const sec = await p.evaluate(() => { const h = [...document.querySelectorAll('.ed-props .ed-section')].find((x) => x.dataset.key === 'Code colors'); return h ? { closed: h.classList.contains('closed'), rows: h.nextElementSibling?.querySelectorAll('input[type=color]').length } : null })
  ok(!!sec && sec.closed && sec.rows > 0, `a deck with code has its own Code colors section, folded (${JSON.stringify(sec)})`)
  await ctx.close()
})

// ---------------------------------------------------------------- 5
console.log('\n5. the buttons in the notices can be read\n')
const dir = mkdtempSync(join(tmpdir(), 'bento-notices-'))
if (process.env.SHOT_DIR) mkdirSync(process.env.SHOT_DIR, { recursive: true })
for (const theme of ['light', 'dark']) await run(async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.addInitScript((theme) => { delete window.showSaveFilePicker; localStorage.setItem('bento-slideshow-started', '1'); localStorage.setItem('bento-theme', theme) }, theme)
  const p = await ctx.newPage(); p.on('dialog', (d) => d.accept())
  const boot = async (go) => { await go(); await p.waitForFunction(() => window.bento?.doc && document.querySelector('.ed-props .ed-tabs')); await p.waitForTimeout(500) }
  /** text and edge contrast of a button as it is painted now, over the notice and any see-through layer */
  const look = (b) => b.evaluate((b) => {
    const rgba = (c) => { const m = c.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2], m[3] ?? 1] }
    const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3]))
    const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }
    const cs = getComputedStyle(b), bar = rgba(getComputedStyle(b.closest('.ed-recover')).backgroundColor).slice(0, 3)
    const back = over(rgba(cs.backgroundColor), bar)
    return { text: ratio(over(rgba(cs.color), back), back), edge: Math.max(ratio(over(rgba(cs.borderTopColor), back), bar), ratio(back, bar)), ring: cs.outlineStyle === 'none' ? 0 : ratio(over(rgba(cs.outlineColor), bar), bar), hovered: b.matches(':hover'), pressed: b.matches(':active') }
  })
  const measure = async (name, sel = '.ed-recover') => {
    await p.waitForSelector(sel, { timeout: 8000 })
    if (process.env.SHOT_DIR) { const r = await p.locator(sel).boundingBox(); await p.screenshot({ path: join(process.env.SHOT_DIR, `${name.replace(/\W+/g, '-')}-${theme}.png`), clip: { x: r.x - 30, y: r.y - 20, width: r.width + 60, height: r.height + 40 } }) }
    const buttons = await p.locator(`${sel} .ed-btn`).all(), got = []
    for (const b of buttons) {
      const label = (await b.textContent()).trim(), filled = await b.evaluate((b) => b.classList.contains('ed-btn-primary')), at = {}
      await p.mouse.move(5, 895); await p.waitForTimeout(60); at.rest = await look(b)
      await p.keyboard.press('Shift'); await b.focus(); at.focus = await look(b)
      const r = await b.boundingBox(); await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await p.waitForTimeout(60); at.hover = await look(b)
      await p.mouse.down(); at.press = await look(b); await p.mouse.move(5, 895); await p.mouse.up() // let go elsewhere: nothing is pressed
      const fine = Object.values(at).every((x) => x.text >= 4.5 && (!filled || x.edge >= 3)) && at.focus.ring >= 3 && at.hover.hovered && at.press.pressed
      got.push({ fine, said: `${label}: ${Object.entries(at).map(([k, x]) => `${k} ${x.text.toFixed(1)}`).join(', ')}${filled ? `, edge ${at.rest.edge.toFixed(1)}` : ''}, ring ${at.focus.ring.toFixed(1)}` })
    }
    ok(got.length > 0 && got.every((g) => g.fine), `${theme}, ${name}: ${got.map((g) => g.said).join(' | ')}`)
  }
  await boot(() => p.goto(pathToFileURL(SHELL).href))
  await measure('cannot save in place')
  await p.locator('.ed-recover .ed-btn').click()
  await ctx.addInitScript((key) => localStorage.setItem(key, 'seen'), 'bento-save-notice') // one notice at a time from here on
  await p.evaluate(() => sessionStorage.setItem('bento-just-updated', window.bento.updates.version))
  await boot(() => p.reload())
  await measure('updated')
  await p.locator('.ed-recover button').click()
  // a file with unsaved changes, opened again
  const [down] = await Promise.all([p.waitForEvent('download'), p.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s')])
  const file = join(dir, `${theme}.bento.html`); writeFileSync(file, readFileSync(await down.path()))
  await boot(() => p.goto(pathToFileURL(file).href))
  await p.evaluate(() => { const d = structuredClone(window.bento.doc); d.slides[0].notes = 'not saved'; window.bento.loadDoc(JSON.stringify(d)) }); await p.waitForTimeout(4000) // past the auto-save
  await boot(() => p.reload())
  await measure('restore')
  // changed on disk needs a file handle; the same notice, built as editor.ts showDiskChangedBanner does
  await p.evaluate(() => { document.querySelector('.ed-recover')?.remove(); const d = document.createElement('div'); d.className = 'ed-recover ed-disk-changed'; d.innerHTML = '<span>x.bento.html was changed by another program.</span><button class="ed-btn ed-btn-primary ed-disk-load">Load the version on disk</button><button class="ed-btn ed-disk-keep">Keep mine</button>'; document.body.appendChild(d) })
  await measure('changed on disk', '.ed-disk-changed')
  await ctx.close()
})
rmSync(dir, { recursive: true, force: true })

await browser.close()
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
