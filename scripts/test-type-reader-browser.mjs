// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type Reading view: one column instead of pages, for phones and drafts.
//
//   npm run build:single --prefix type && node scripts/test-type-reader-browser.mjs
//
// WHY. A contract emailed to someone opens on their phone as an 816px sheet
// beside a 250px sidebar: at 390px wide that is a sliver of text. Reading view
// (type/src/reader.ts) reflows the same editable flow into a column. Two
// things can go wrong, and this rig measures both with real geometry rather
// than reading back the class it set:
//
//   1. The VIEW does not do what it says: the page still overflows sideways,
//      the column is too wide to read, the page furniture still draws, or the
//      notes that hung in the margin are now nowhere.
//   2. It LEAKS into the document's promise. Pagination measures the live
//      flow, so a pass taken in the narrow column computes the column's pages.
//      Print and the scripting surface must still produce the real pages, the
//      document must be byte-identical after a round trip through the view,
//      and nothing about the view may enter the file.
//
// Mutations (run, judged by exit code): drop `setBeforeMeasure(liftForPass)`
// in reader.ts → the printHtml, pages, field, contents, saved-preview and
// ⌘P rows go red; drop
// `#deco { display: none }` → the furniture row goes red; remove the
// receive-only auto-enter → the view-only row goes red; remove the notes list
// → the notes rows go red.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL_PATH = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url)
const SHELL = SHELL_PATH.href
const shell = readFileSync(SHELL_PATH, 'utf8')
const dir = mkdtempSync(join(tmpdir(), 'bento-type-reader-'))
const withBlock = (name, block) => {
  const out = shell.replace(/(<script[^>]*id="bento-doc"[^>]*>)[\s\S]*?(<\/script>)/, (_m, a, b) => a + '\n' + block + '\n' + b)
  if (out === shell) throw new Error('could not find the #bento-doc block')
  const f = join(dir, name); writeFileSync(f, out); return 'file://' + f
}
const esc = (s) => s.replace(/</g, '\\u003c')

// The document minus what a live session stamps on its own (collab.sync after
// any edit, `modified`): the rows below are about the CONTENT.
const content = (ser) => { const d = JSON.parse(ser); delete d.collab; delete d.modified; return JSON.stringify(d) }
const isReading = async (p) => (await frame(p), p.evaluate(() => document.documentElement.classList.contains('t-reading')))
const settle = (p) => p.waitForTimeout(450)   // main.ts paginates 180 ms after a change
const boot = async (p, url = SHELL) => {
  await p.route(/^(https?|wss?):/, (r) => r.abort())
  await p.goto(url)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper [data-id]'))
  await p.waitForFunction(() => document.visibilityState === 'visible')
  await settle(p)
}
// A long document, so there is more than one page to keep honest, carrying
// everything whose TEXT comes from pagination: a {{page}} and {{pages}} field
// (fieldwire.ts measures them a microtask after each pass), a table of
// contents, and a cross-reference that names a page.
const longer = (p) => p.evaluate(() => {
  const d = JSON.parse(window.bento.serialize())
  const base = d.body.filter((b) => b.kind === 'para')
  for (let i = 0; i < 6; i++) for (const b of base) d.body.push({ ...b, id: `${b.id}-x${i}`, notes: undefined })
  const line = 'Page  of  — see the fee schedule on page '
  d.body.splice(1, 0,
    { id: 'rd-toc', kind: 'toc', text: '' },
    { id: 'rd-fields', kind: 'para', text: line,
      fields: [{ at: 5, name: 'page' }, { at: 9, name: 'pages' }],
      refs: [{ to: 'rd-cap', at: line.length, style: 'page' }] })
  d.body.push({ id: 'rd-cap', kind: 'caption', text: 'Fee schedule', caption: { kind: 'table' } })
  window.bento.loadDoc(JSON.stringify(d))
})
// Save through the download path and keep the static preview the file carries
// (preview.ts fills its fields from the live pagination).
const textOf = (html) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '')
const savedPreview = async (p) => {
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), p.evaluate(() => window.bento.save())])
  const h = readFileSync(await dl.path(), 'utf8')
  const at = h.indexOf('data-bento-preview'), end = h.indexOf('<script data-bento-preview')
  return at > 0 && end > at ? h.slice(h.lastIndexOf('<', at), end) : ''
}
// The class comes back in the frame after a pass; wait for one before asking.
const frame = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  // ─────────────────────────────────────────────── a phone
  {
    const ctx = await browser.newContext({ ...devices['iPhone 13'], acceptDownloads: true })
    const p = await ctx.newPage()
    await p.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await boot(p)
    await p.evaluate(() => { try { localStorage.removeItem('bento-type-reading') } catch {} })
    await longer(p); await settle(p)
    const fieldText = () => p.evaluate(() => ({
      line: document.querySelector('#paper [data-id="rd-fields"]').textContent,
      toc: document.querySelector('#paper [data-id="rd-toc"]').textContent,
    }))
    const before = await p.evaluate(() => ({ pages: window.bento.pages.length, ser: window.bento.serialize(), html: window.bento.printHtml() }))
    const beforeText = await fieldText()
    const beforePreview = await savedPreview(p)
    ok(new RegExp(`of ${before.pages}\\b`).test(beforeText.line), `the {{pages}} field reads the page count in Page view ("${beforeText.line}")`)
    ok(beforePreview.length > 0 && textOf(beforePreview).includes(`of ${before.pages}`), 'a save in Page view writes a preview carrying that count')
    ok(before.pages >= 2, `the long document has several pages in Page view (${before.pages})`)
    const sliver = await p.evaluate(() => document.querySelector('.t-scroll').scrollWidth > document.querySelector('.t-scroll').clientWidth)
    ok(sliver, 'Page view on a phone overflows sideways — the problem Reading view exists for')

    await p.keyboard.press('Control+Shift+F')
    await settle(p)
    ok(await isReading(p), '⌘⇧F (Ctrl+Shift+F) turns Reading view on')
    const g = await p.evaluate(() => {
      const sc = document.querySelector('.t-scroll'), paper = document.querySelector('#paper')
      const para = paper.querySelector('p[data-kind=para]').getBoundingClientRect()
      const deco = document.querySelector('#deco').getBoundingClientRect()
      return {
        docOver: document.scrollingElement.scrollWidth - innerWidth,
        scOver: sc.scrollWidth - sc.clientWidth,
        paraLeft: para.left, paraRight: para.right, iw: innerWidth,
        deco: deco.width * deco.height,
        rules: [...document.querySelectorAll('#deco .rule, #deco .sidenote')].filter((e) => e.getBoundingClientRect().width > 0).length,
        side: document.querySelector('.t-side').getBoundingClientRect().width,
        alignP: getComputedStyle(paper.querySelector('p[data-kind=para]')).textAlign,
      }
    })
    ok(g.docOver <= 0 && g.scOver <= 1, `no horizontal scroll at 390px (page ${g.docOver}, scroller ${g.scOver})`)
    ok(g.paraLeft >= 12 && g.paraRight <= g.iw - 12, `the text sits inside the screen with a margin (${g.paraLeft.toFixed(0)}–${g.paraRight.toFixed(0)} of ${g.iw})`)
    ok(g.deco === 0 && g.rules === 0, 'page rules, numbers and margin notes are not drawn')
    ok(g.side < 2, `the side panel gives the column the screen (${g.side}px)`)
    ok(g.alignP !== 'justify', `paragraphs are ragged-right in a narrow column (${g.alignP})`)

    // output keeps the REAL pages. On a phone the column is far narrower than
    // the page's text width, so a pass over the column would break differently.
    const out = await p.evaluate(() => ({ html: window.bento.printHtml(), pages: window.bento.pages.length }))
    ok(out.html === before.html, 'printHtml() from Reading view is the Page view print, byte for byte')
    ok(out.pages === before.pages, `bento.pages counts real pages in Reading view (${out.pages} = ${before.pages})`)
    ok(await isReading(p), 'and the view is still Reading view afterwards')
    await settle(p)
    // what a pass publishes for others: field page numbers, the contents, a
    // page cross-reference — on screen, in the saved file and in print
    await p.waitForTimeout(300)
    const readText = await fieldText()
    ok(readText.line === beforeText.line, `fields and the page cross-reference show the real pages in Reading view ("${readText.line}")`)
    ok(readText.toc === beforeText.toc, 'the contents show the real page numbers in Reading view')
    const readPreview = await savedPreview(p)
    ok(readPreview === beforePreview, 'a save from Reading view writes the same preview, byte for byte')
    ok(await p.evaluate(() => window.bento.printHtml()) === before.html, 'and printHtml() after the save is still the Page view print')
    // ⌘P prints (main.ts); every print path sees real pages because the fix is
    // in the pass itself. ⇧⌘P is the command palette and ⌘⌥P "previous
    // change"; test-type-together-browser.mjs holds that neither prints.
    for (const combo of ['Control+p']) {
      const n = await p.evaluate(() => document.querySelectorAll('iframe').length)
      await p.keyboard.press(combo)
      await p.waitForTimeout(250)
      const got = await p.evaluate((n) => { const f = [...document.querySelectorAll('iframe')].slice(n).pop(); try { return f ? f.contentDocument.querySelectorAll('.t-body').length : -1 } catch { return -2 } }, n)
      ok(got === before.pages, `${combo} from Reading view prints the real pages (${got} = ${before.pages})`)
      await p.evaluate(() => { window.focus(); document.querySelector('#paper').focus() })
    }
    ok(await isReading(p), 'printing leaves Reading view on')

    // the banner, with a real way back
    const ban = await p.evaluate(() => {
      const b = document.querySelector('.t-read-banner button')
      const r = b?.getBoundingClientRect()
      return b ? { h: r.height, text: b.textContent, inView: r.top >= 0 && r.bottom <= innerHeight } : null
    })
    ok(ban && ban.h >= 44 && ban.inView, `the "Page view" button is on screen with a 44px target (${ban?.h}px)`)

    // footnotes: the margin is gone, so the note is listed and opens from its marker
    const notes = await p.evaluate(() => {
      const box = document.querySelector('.t-read-notes')
      const items = box ? [...box.querySelectorAll('li')].map((li) => li.textContent) : []
      return { items, want: Object.values(window.bento.doc.footnotes) }
    })
    ok(notes.items.length === notes.want.length && notes.want.every((t, i) => notes.items[i].includes(t)),
      `every footnote is listed after the text (${notes.items.length}/${notes.want.length})`)
    await p.evaluate(() => document.querySelector('#paper sup.t-note').scrollIntoView({ block: 'center' }))
    await p.waitForTimeout(100)
    const sup = await p.evaluate(() => { const r = document.querySelector('#paper sup.t-note').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
    await p.mouse.click(sup.x, sup.y)
    await p.waitForTimeout(250)
    const pop = await p.evaluate(() => {
      const el = document.querySelector('.t-read-pop')
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { text: el.textContent, inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight }
    })
    const note1 = await p.evaluate(() => window.bento.doc.footnotes[document.querySelector('#paper sup.t-note').dataset.note])
    ok(pop && pop.text.includes(note1) && pop.inside, 'tapping a note marker opens its text, wholly on screen')

    // editing still works in the column, and it is one undo step
    const id = await p.evaluate(() => window.bento.doc.body.find((b) => b.kind === 'para').id)
    await p.evaluate((id) => document.querySelector(`#paper [data-id="${id}"]`).scrollIntoView({ block: 'center' }), id)
    await p.waitForTimeout(100)
    const bb = await p.locator(`#paper [data-id="${id}"]`).boundingBox()
    await p.mouse.click(bb.x + 8, bb.y + 6)
    await p.keyboard.type('Z')
    await settle(p)
    const typed = await p.evaluate((id) => window.bento.doc.body.find((b) => b.id === id).text, id)
    ok(typed.includes('Z'), 'typing in Reading view edits the document')
    // each pass puts the page box back to measure it; the reader must not see
    // that: the column is back by the next frame and nothing has moved
    const steady = await p.evaluate(async (id) => {
      const sc = document.querySelector('.t-scroll'), el = document.querySelector(`#paper [data-id="${id}"]`)
      const y0 = el.getBoundingClientRect().top
      const seen = []
      const tick = () => new Promise((r) => requestAnimationFrame(() => { seen.push(document.documentElement.classList.contains('t-reading')); r() }))
      window.bento.paginate()               // a pass, as typing schedules one
      for (let i = 0; i < 3; i++) await tick()
      return { moved: Math.abs(el.getBoundingClientRect().top - y0), seen, top: sc.scrollTop }
    }, id)
    ok(steady.seen.every(Boolean) && steady.moved < 1, `a pass leaves the column in place at every frame (moved ${steady.moved.toFixed(1)}px; frames ${steady.seen.join(',')})`)
    await p.keyboard.press('Control+z')
    await settle(p)
    const undone = await p.evaluate(() => window.bento.serialize())
    ok(content(undone) === content(before.ser), 'one ⌘Z takes the edit back exactly')

    // back to pages: the same place, the same pages, the same bytes
    const mark = await p.evaluate(() => {
      const sc = document.querySelector('.t-scroll')
      const b = window.bento.doc.body[Math.floor(window.bento.doc.body.length * 0.6)]
      const el = document.querySelector(`#paper [data-id="${b.id}"]`)
      sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 120
      return b.id
    })
    await p.waitForTimeout(100)
    await p.click('.t-read-banner button')
    await settle(p)
    const kept = await p.evaluate((id) => {
      const sc = document.querySelector('.t-scroll').getBoundingClientRect()
      const r = document.querySelector(`#paper [data-id="${id}"]`).getBoundingClientRect()
      return { top: r.top - sc.top, h: sc.height }
    }, mark)
    ok(kept.top > -40 && kept.top < kept.h / 2, `the paragraph being read is still in view in Page view (${kept.top.toFixed(0)}px from the top)`)
    const after = await p.evaluate(() => ({ pages: window.bento.pages.length, ser: window.bento.serialize() }))
    ok(!(await isReading(p)), 'the banner button returns to Page view')
    ok(after.pages === before.pages, `the page count is the one Page view had (${after.pages} = ${before.pages})`)
    ok(content(after.ser) === content(before.ser), 'the document is identical after the round trip through the view')
    ok(!/reading/i.test(after.ser), 'nothing about the view is in the document')
    ok(errors.length === 0, `no page errors (${errors.join('; ')})`)
    await ctx.close()
  }

  // ─────────────────────────────────────────────── a desktop: measure, print, remember
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const p = await ctx.newPage()
    await boot(p)
    await p.evaluate(() => { try { localStorage.removeItem('bento-type-reading') } catch {} })
    await longer(p); await settle(p)
    // a shared-capable document stamps its sync state 500 ms after a change
    await p.waitForTimeout(700)
    const page = await p.evaluate(() => ({ pages: window.bento.pages.length, html: window.bento.printHtml(), ser: window.bento.serialize() }))
    // the ⋯ menu re-reads its labels as it opens, so open it to read one
    const menuLabel = async () => {
      await p.click('#mark')
      const l = await p.evaluate(() => [...document.querySelectorAll('#fileMenu button')].map((b) => b.textContent).find((t) => t === 'Reading view' || t === 'Page view'))
      await p.keyboard.press('Escape')
      return l
    }
    ok(await menuLabel() === 'Reading view', 'the ⋯ menu offers "Reading view"')
    await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Reading view').click())
    await settle(p)
    ok(await isReading(p), 'the menu item turns Reading view on')
    ok(await menuLabel() === 'Page view', 'and then offers "Page view"')
    const m = await p.evaluate(() => {
      const para = document.querySelector('#paper p[data-kind=para]')
      const probe = document.createElement('span')
      probe.style.cssText = 'position:absolute;visibility:hidden;width:70ch'
      para.append(probe)
      const ch70 = probe.getBoundingClientRect().width
      probe.remove()
      return { w: para.getBoundingClientRect().width, ch70, banner: !!document.querySelector('.t-read-banner') }
    })
    ok(m.w <= m.ch70 + 2 && m.w >= m.ch70 * 0.7, `the measure is a reading measure: ${m.w.toFixed(0)}px against 70ch = ${m.ch70.toFixed(0)}px`)
    ok(!m.banner, 'no banner on a wide screen (the menu and ⌘⇧F are there)')

    // output keeps the real pages
    const viaApi = await p.evaluate(() => ({ html: window.bento.printHtml(), pages: window.bento.pages.length }))
    viaApi.reading = await isReading(p)
    ok(viaApi.html === page.html, 'on a wide screen too, printHtml() is the Page view print')
    ok(viaApi.pages === page.pages, `and bento.pages the real pages (${viaApi.pages} = ${page.pages})`)
    ok(viaApi.reading, 'and Reading view stays on')
    // the Print button: main.ts repaginates in the click; capture what it measured
    const printed = await p.evaluate(async () => {
      let seen = null
      // print.ts writes into a frame and prints there; read the frame's pages
      const before = new Set([...document.querySelectorAll('iframe')])
      document.querySelector('#print')?.click()
      await new Promise((r) => setTimeout(r, 300))
      const f = [...document.querySelectorAll('iframe')].find((x) => !before.has(x)) || [...document.querySelectorAll('iframe')].pop()
      try { seen = f?.contentDocument?.querySelectorAll('.t-body').length ?? null } catch { seen = null }
      return { seen }
    })
    printed.reading = await isReading(p)
    ok(printed.reading, 'the Print button leaves Reading view in place')
    ok(printed.seen === page.pages, `the Print button prints the real pages (${printed.seen} = ${page.pages})`)

    // a look, not an edit: on and off again leaves the very same bytes.
    // (print focused its frame; give the keyboard back to the document first)
    await p.evaluate(() => { window.focus(); document.querySelector('#paper').focus() })
    await p.keyboard.press('Control+Shift+F')
    await settle(p)
    const off = await p.evaluate(() => ({ ser: window.bento.serialize() }))
    off.reading = await isReading(p)
    ok(!off.reading && off.ser === page.ser, 'switching the view on and off changes not one byte of the document')
    await p.keyboard.press('Control+Shift+F')
    await settle(p)

    // remembered in this browser, never in the file
    await p.reload()
    await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper [data-id]'))
    await settle(p)
    ok(await isReading(p), 'the choice is remembered on reload (a viewer preference)')
    await p.keyboard.press('Control+Shift+F')
    await settle(p)
    ok(!(await isReading(p)), '⌘⇧F turns it off again')
    await ctx.close()
  }

  // ─────────────────────────────────────────────── a view-only copy, on a phone
  {
    const ctx = await browser.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce' })
    const p = await ctx.newPage()
    await boot(p)
    const doc = await p.evaluate(() => JSON.parse(window.bento.serialize()))
    doc.collab = { room: 'wss://relay.invalid/r', key: 'AAAAAAAAAAAAAAAAAAAAAA', v: 2, owner: 'AAAA', role: 'reader', on: false }
    const url = withBlock('viewonly.html', esc(JSON.stringify(doc)))
    const q = await ctx.newPage()
    await boot(q, url)
    ok(await isReading(q), 'a view-only copy opened on a phone starts in Reading view')
    const label = await q.evaluate(() => document.querySelector('.t-read-banner .t-read-label')?.textContent)
    ok(label === 'View-only copy', `its banner says what it is (${label})`)
    await q.evaluate(() => document.querySelector('#paper sup.t-note').scrollIntoView({ block: 'center' }))
    await q.waitForTimeout(100)
    const s = await q.evaluate(() => { const r = document.querySelector('#paper sup.t-note').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
    await q.mouse.click(s.x, s.y)
    await q.waitForTimeout(100)
    const anim = await q.evaluate(() => { const el = document.querySelector('.t-read-pop'); return el ? getComputedStyle(el).animationName : 'missing' })
    ok(anim === 'none', `the note popover does not animate under reduced motion (${anim})`)
    const pref = await q.evaluate(() => { try { return localStorage.getItem('bento-type-reading') } catch { return 'blocked' } })
    ok(pref === null, 'starting a view-only copy in Reading view is not saved as the reader\'s preference')
    await ctx.close()
  }
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
