// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Footnotes are inserted, edited and deleted in the packaged editor, by hand.
//
//   npm run build:single --prefix type && node scripts/test-type-footnote-browser.mjs
//
// WHY. The format, renderer, paginator and print all carried footnotes, and
// nothing let a person make one: a footnote existed only if the sample made it.
// type/src/footnote.ts adds the commands; type/src/notes.ts the edits (its own
// node rig, test-type-footnote.ts). This rig drives the real shell with real
// keys and measures what landed on the page:
//
//   - ⌘⌥F (Ctrl+Alt+F here) opens a focused note editor AT THE CARET, and
//     touches nothing until the note has words — Esc leaves the file byte-equal;
//   - the committed note's marker sits at the caret's offset (its rect is at the
//     right edge of the character before it), the page that holds the marker
//     lists the note, and printing puts the note text on that same page;
//   - numbering is derived: a note inserted earlier in the text takes 1 and the
//     old one becomes 2;
//   - ONE ⌘Z removes an insert entirely, anchor and body; edit and delete are
//     one step each;
//   - IME composition inside the editor commits the composed text and Enter
//     during composition does not save;
//   - a tracked document refuses (a note cannot be a tracked change yet), and
//     so does an editor that was opened BEFORE tracking was switched on: the
//     check is at the save, the words stay in the editor, nothing is written;
//   - a note's text from the file is TEXT: markup in it renders as characters.
//
// Mutation (run, judged by exit code): scope the insert commit in footnote.ts
// to its block instead of 'doc' (a block snapshot cannot restore
// doc.footnotes) → four undo rows go red.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const SHORTCUT = `${MOD}+Alt+f`

// A missing editor is a RED ROW, not a 30 s timeout: every later row depends on
// it, so the run stops there and reports what it had.
class Stop extends Error {}
async function popOpens(p, what) {
  const opened = await p.waitForSelector('.t-fn-pop', { timeout: 3000 }).then(() => true, () => false)
  ok(opened, `${what} opens the note editor`)
  if (!opened) throw new Stop()
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const errors = []
async function open() {
  const p = await browser.newPage({ viewport: { width: 1500, height: 900 } })
  p.on('pageerror', (e) => errors.push(e.message))
  await p.route(/^https?:/, (r) => r.abort())
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p[data-kind=para]'))
  ok(await p.evaluate(() => document.visibilityState === 'visible'), 'the page is visible (rAF is not throttled)')
  // A long document, so the note's page is not trivially page 1: 40 paragraphs,
  // the target near the end, and no notes at all to start with.
  await p.evaluate(() => {
    const d = JSON.parse(bento.serialize())
    const para = (i) => ({ id: `p${i}`, kind: 'para', text: `Clause ${i}. The Supplier shall perform the services with the care, skill and diligence of a competent supplier of comparable services, and shall keep records of them.` })
    d.body = [{ id: 'h', kind: 'h1', text: 'Agreement' }, ...Array.from({ length: 40 }, (_, i) => para(i))]
    d.footnotes = {}
    bento.loadDoc(JSON.stringify(d))
  })
  await p.waitForTimeout(400)
  return p
}
const caretAt = (p, id, at) => p.evaluate(({ id, at }) => {
  bento.editor.host.focus()
  bento.editor.setCaret({ id, at })
}, { id, at })
// The document as the person wrote it: `collab` (the sync session's own
// debounced stamp of its CRDT state) and `modified` move without anyone typing.
const state = (p) => p.evaluate(() => ({
  json: JSON.stringify({ ...JSON.parse(bento.serialize()), collab: undefined, modified: undefined }),
  notes: bento.doc.body.flatMap((b) => (b.notes ?? []).map((n) => ({ block: b.id, ...n }))),
  bodies: { ...bento.doc.footnotes },
  sups: [...document.querySelectorAll('#paper sup.t-note')].map((s) => ({ id: s.dataset.note, n: s.textContent })),
  pop: !!document.querySelector('.t-fn-pop'),
}))

try {
  const p = await open()
  const TARGET = 'p34'

  // ── open: focused, at the caret, and nothing written yet
  await caretAt(p, TARGET, 9)                     // "Clause 34|. The" — mid-token
  const before = await state(p)
  await p.keyboard.press(SHORTCUT)
  await popOpens(p, 'the shortcut')
  const geo = await p.evaluate(() => {
    const ta = document.querySelector('.t-fn-pop textarea')
    const box = document.querySelector('.t-fn-pop').getBoundingClientRect()
    const blk = document.querySelector('#paper [data-id="p34"]')
    const tn = blk.firstChild
    const r = document.createRange(); r.setStart(tn, 8); r.setEnd(tn, 9)
    const c = r.getBoundingClientRect()
    return { focused: document.activeElement === ta, popTop: box.top, popLeft: box.left, caretBottom: c.bottom, caretRight: c.right }
  })
  ok(geo.focused, 'the shortcut opens the note editor with the focus in it')
  ok(geo.caretBottom > 0 && geo.caretBottom < 900, `the caret was brought on screen (its bottom at ${geo.caretBottom.toFixed(0)}px)`)
  ok(geo.popTop >= geo.caretBottom - 1 && geo.popTop - geo.caretBottom < 40,
    `the editor opens just below the caret (${(geo.popTop - geo.caretBottom).toFixed(1)}px under it)`)
  ok(Math.abs(geo.popLeft - (geo.caretRight - 16)) < 30 || geo.popLeft === 8, `…and beside it horizontally (${geo.popLeft.toFixed(0)} vs caret ${geo.caretRight.toFixed(0)})`)
  ok((await state(p)).json === before.json, 'opening the editor writes nothing to the document')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(100)
  const afterEsc = await state(p)
  ok(!afterEsc.pop && afterEsc.json === before.json, 'Esc closes it and the file is byte-equal — no empty note left behind')

  // ── insert, through an IME composition
  await caretAt(p, TARGET, 9)
  await p.keyboard.press(SHORTCUT)
  await popOpens(p, 'the shortcut, again,')
  const cdp = await p.context().newCDPSession(p)
  await p.keyboard.type('See ')
  await cdp.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 })
  await cdp.send('Input.imeSetComposition', { text: 'にほん', selectionStart: 3, selectionEnd: 3 })
  // Enter while composing belongs to the IME: it must not save the note
  await p.evaluate(() => {
    const ta = document.querySelector('.t-fn-pop textarea')
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true, bubbles: true, cancelable: true }))
  })
  ok(await p.evaluate(() => !!document.querySelector('.t-fn-pop')), 'Enter during an IME composition does not save the note')
  await cdp.send('Input.insertText', { text: '日本' })
  await p.keyboard.type(' Schedule B.')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(500)
  const s1 = await state(p)
  const n1 = s1.notes.find((n) => n.block === TARGET)
  ok(!s1.pop, 'Enter saves and closes')
  ok(!!n1 && n1.at === 9, `one anchor, at the caret's offset (${n1?.at})`)
  ok(n1 && s1.bodies[n1.id] === 'See 日本 Schedule B.', `the composed text is the note's body (${JSON.stringify(n1 && s1.bodies[n1.id])})`)
  ok(Object.keys(s1.bodies).length === 1, 'exactly one body was added')

  // the marker is drawn AT that offset
  const mark = await p.evaluate((id) => {
    const sup = document.querySelector(`#paper sup.t-note[data-note="${id}"]`)
    const blk = sup.closest('[data-id]')
    const tn = blk.firstChild
    const r = document.createRange(); r.setStart(tn, 8); r.setEnd(tn, 9)
    const c = r.getBoundingClientRect(), s = sup.getBoundingClientRect()
    return { dx: s.left - c.right, dy: Math.abs(s.top - c.top), sup: sup.textContent, prev: tn.textContent }
  }, n1.id)
  ok(mark.prev === 'Clause 34' && Math.abs(mark.dx) < 3 && mark.dy < 12,
    `the marker sits right after "Clause 34" (dx ${mark.dx.toFixed(1)}px, dy ${mark.dy.toFixed(1)}px)`)
  ok(mark.sup === '1', 'it is numbered 1')

  // the page that holds the marker lists the note; print puts its text on that page
  const pg = await p.evaluate((id) => {
    const pages = bento.paginate().pages
    const paper = document.getElementById('paper')
    const y = document.querySelector(`#paper sup.t-note[data-note="${id}"]`).getBoundingClientRect().top - paper.getBoundingClientRect().top
    const holder = pages.find((pg) => y >= pg.start - 1 && y < pg.end)
    const listing = pages.find((pg) => pg.notes.includes(id))
    const doc = new DOMParser().parseFromString(bento.printHtml(), 'text/html')
    const sheets = [...doc.querySelectorAll('section.t-page')]
    const sheetWithText = sheets.findIndex((s) => s.querySelector('.t-fn')?.textContent.includes('See 日本 Schedule B.'))
    return { pages: pages.length, holder: holder?.n, listing: listing?.n, sheets: sheets.length, sheetWithText }
  }, n1.id)
  ok(pg.pages > 1 && pg.holder > 1, `the document spans ${pg.pages} pages and the marker is on page ${pg.holder}`)
  ok(pg.listing === pg.holder, `the paginator places the note on the marker's page (${pg.listing} = ${pg.holder})`)
  ok(pg.sheets === pg.pages && pg.sheetWithText === pg.holder - 1,
    `printing puts the note text at the foot of that same sheet (sheet ${pg.sheetWithText + 1} of ${pg.sheets})`)

  // ── a second note EARLIER in the text takes number 1
  await caretAt(p, TARGET, 6)
  await p.keyboard.press(SHORTCUT)
  await popOpens(p, 'the shortcut, at an earlier offset,')
  await p.keyboard.type('Earlier note.')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(400)
  const s2 = await state(p)
  const earlier = s2.notes.find((n) => n.at === 6)
  ok(!!earlier && s2.sups.find((x) => x.id === earlier.id)?.n === '1' && s2.sups.find((x) => x.id === n1.id)?.n === '2',
    `numbering follows the text: the new note is 1, the first one became 2 (${s2.sups.map((x) => x.n).join(',')})`)
  const side = await p.evaluate(() => [...document.querySelectorAll('.t-deco .sidenote')].map((x) => x.textContent))
  ok(side[0] === '1Earlier note.' && side[1] === '2See 日本 Schedule B.', 'the margin notes are renumbered too')

  // ── ONE ⌘Z removes that insert, anchor and body
  await p.evaluate(() => bento.editor.host.focus())
  await p.keyboard.press(`${MOD}+z`)
  await p.waitForTimeout(400)
  const s3 = await state(p)
  ok(s3.json === s1.json, 'one ⌘Z removes the second note entirely — the file is as it was before it')
  ok(s3.sups.length === 1 && s3.sups[0].n === '1', 'and the first note is number 1 again')

  // ── edit: click the marker, change, save — one step
  await p.click(`#paper sup.t-note[data-note="${n1.id}"]`)
  await popOpens(p, 'clicking the marker')
  ok(await p.evaluate(() => document.querySelector('.t-fn-pop textarea').value === 'See 日本 Schedule B.'), 'clicking the marker opens its note with its text')
  await p.fill('.t-fn-pop textarea', 'Line one\nline two.')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(400)
  const s4 = await state(p)
  ok(s4.bodies[n1.id] === 'Line one line two.', `the edit is saved, and a pasted line break became a space (${JSON.stringify(s4.bodies[n1.id])})`)
  await p.evaluate(() => bento.editor.host.focus())
  await p.keyboard.press(`${MOD}+z`)
  await p.waitForTimeout(400)
  ok((await state(p)).json === s1.json, 'one ⌘Z takes the edit back')

  // ── the margin note opens it too, and Delete removes anchor + body in one step
  await p.click(`.t-deco .sidenote[data-note="${n1.id}"]`)
  await popOpens(p, 'clicking the margin note')
  await p.click('.t-fn-pop .t-fn-rm')
  await p.waitForTimeout(400)
  const s5 = await state(p)
  ok(!s5.pop && s5.notes.length === 0 && Object.keys(s5.bodies).length === 0, 'Delete (from the margin note) removes the anchor and the body')
  await p.evaluate(() => bento.editor.host.focus())
  await p.keyboard.press(`${MOD}+z`)
  await p.waitForTimeout(400)
  ok((await state(p)).json === s1.json, 'one ⌘Z brings it back, text and all')

  // ── the Navigate ▸ Figures list
  await p.click('#navSeg button[data-view="figures"]')
  const list = await p.evaluate(() => [...document.querySelectorAll('.t-fn-item')].map((a) => ({ t: a.textContent, w: a.getBoundingClientRect().width })))
  ok(list.length === 1 && list[0].t === '1See 日本 Schedule B.' && list[0].w > 0, 'Navigate ▸ Figures lists the note, numbered, on screen')

  // ── the Insert menu reaches it too
  await caretAt(p, 'p2', 3)
  await p.click('#insertMenuBtn')
  const item = p.locator('.t-menu button', { hasText: /Footnote/ })
  ok(await item.count() === 1, 'Insert ▸ Footnote is in the Insert menu')
  await item.dispatchEvent('mousedown')
  await popOpens(p, 'Insert ▸ Footnote')
  await p.keyboard.press('Escape')

  // ── a second note at the SAME offset is refused (render keys atoms by offset)
  await caretAt(p, TARGET, 9)
  await p.keyboard.press(SHORTCUT)
  await p.waitForTimeout(150)
  ok(!(await state(p)).pop && (await p.evaluate(() => document.body.innerText.includes('There is already a footnote here'))),
    'a second note at the same offset is refused, with the reason')

  // ── tracking switched on WHILE the editor is open: the save is refused
  for (const mode of ['new', 'edit']) {
    if (mode === 'new') { await caretAt(p, 'p5', 4); await p.keyboard.press(SHORTCUT) }
    else await p.click(`#paper sup.t-note[data-note="${n1.id}"]`)
    await popOpens(p, mode === 'new' ? 'the shortcut (before tracking)' : 'the marker (before tracking)')
    await p.fill('.t-fn-pop textarea', 'Typed before tracking began.')
    const pre = (await state(p)).json
    // as a collaborator or the Review menu would: the document starts tracking
    await p.evaluate(() => bento.store.commit((d) => { d.track = true }))
    const tracked = (await state(p)).json
    await p.keyboard.press('Enter')
    await p.waitForTimeout(200)
    const after = await p.evaluate(() => ({
      open: !!document.querySelector('.t-fn-pop'),
      value: document.querySelector('.t-fn-pop textarea')?.value,
      readOnly: document.querySelector('.t-fn-pop textarea')?.readOnly,
      why: document.querySelector('.t-fn-pop .t-fn-why')?.textContent ?? '',
    }))
    ok((await state(p)).json === tracked, `${mode}: a save after tracking began writes nothing`)
    ok(after.open && after.value === 'Typed before tracking began.' && after.readOnly && /Track changes/.test(after.why),
      `${mode}: the editor stays open, read-only, with the words and the reason`)
    await p.mouse.click(5, 880)                   // a click outside now closes without writing
    await p.waitForTimeout(150)
    ok(!(await state(p)).pop && (await state(p)).json === tracked, `${mode}: a later click outside closes it, still writing nothing`)
    await p.evaluate(() => bento.store.commit((d) => { delete d.track }))
    ok((await state(p)).json === pre, `${mode}: (rig) tracking off again restores the starting point`)
  }

  // ── a tracked document refuses
  const pre = (await state(p)).json
  await p.evaluate(() => bento.store.commit((d) => { d.track = true }))
  await caretAt(p, 'p3', 4)
  await p.keyboard.press(SHORTCUT)
  await p.waitForTimeout(150)
  const tr = await state(p)
  ok(!tr.pop && JSON.parse(tr.json).body.find((b) => b.id === 'p3').notes === undefined,
    'in a tracked document the shortcut adds nothing')
  ok(await p.evaluate(() => document.body.innerText.includes('Track changes')), '…and says why')
  void pre
  await p.close()

  // ── a note's text from the file is text
  const q = await open()
  await q.evaluate(() => {
    const d = JSON.parse(bento.serialize())
    d.body[1].notes = [{ id: 'n-evil', at: 3 }]
    d.footnotes = { 'n-evil': '<img src=x onerror="window.__pwned=1"><b>bold</b>' }
    bento.loadDoc(JSON.stringify(d))
  })
  await q.waitForTimeout(400)
  await q.click('#navSeg button[data-view="figures"]')
  await q.click('#paper sup.t-note[data-note="n-evil"]')
  await popOpens(q, 'clicking a hostile note marker')
  const evil = await q.evaluate(() => ({
    pwned: !!window.__pwned,
    imgs: document.querySelectorAll('.t-fn-pop img, .t-fn-item img, .t-deco img').length,
    listText: document.querySelector('.t-fn-item span')?.textContent,
  }))
  ok(!evil.pwned && evil.imgs === 0 && evil.listText?.startsWith('<img'), 'markup in a note renders as characters, in the list, the margin and the editor')
  await q.close()

  ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)
} catch (e) {
  if (!(e instanceof Stop)) throw e
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
