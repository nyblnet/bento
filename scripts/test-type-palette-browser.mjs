// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The command palette (⇧⌘P) and the "/" menu, in the packaged editor.
//
//   npm run build:single --prefix type && node scripts/test-type-palette-browser.mjs
//
// The matching is held by scripts/test-type-palette.ts; this proves the
// surfaces with real input against the built single file:
//
//   · ⇧⌘P and Ctrl+Shift+P open a focused dialog — and do NOT also print
//     (main.ts's print handler reads any ⌘ with a "p");
//   · a command run from it acts at the caret the palette was opened from,
//     and is one ⌘Z; Esc hands the caret back where it was;
//   · "/" at the start of an empty paragraph opens a menu AT THE CARET
//     (measured, getBoundingClientRect), filtered by what follows; Enter
//     runs the insert and the "/query" text is gone; ONE ⌘Z returns the empty
//     paragraph — not the paragraph with "/table" in it;
//   · "/" mid-sentence, inside an IME composition, or after Esc opens or runs
//     nothing, and a space with no match closes the menu and keeps the text.
//
// Mutation (run, judged by exit code): drop the `undoable: false` in
// palette.ts chooseSlash → "a second ⌘Z does not bring /table back" goes red.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })

async function fresh() {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await p.route(/^https?:/, (r) => r.abort())
  const errors = []
  p.on('pageerror', (e) => errors.push(String(e)))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p[data-kind=para]'))
  ok(await p.evaluate(() => document.visibilityState === 'visible'), 'the page is visible (rAF is not throttled)')
  return { p, errors }
}
/** Put the caret at the end of the first body paragraph, and focus the paper. */
async function caretInFirstPara(p) {
  return p.evaluate(() => {
    const b = window.bento.doc.body.find((x) => x.kind === 'para' && x.text)
    document.getElementById('paper').focus()
    window.bento.editor.setCaret({ id: b.id, at: b.text.length })
    return b.id
  })
}
/** A new empty paragraph after the first body paragraph, caret in it. */
async function emptyPara(p) {
  await caretInFirstPara(p)
  await p.keyboard.press('Enter')
  await p.waitForTimeout(50)
  return p.evaluate(() => {
    const c = window.bento.editor.caret()
    const b = window.bento.doc.body.find((x) => x.id === c.id)
    return { id: c.id, kind: b.kind, text: b.text }
  })
}
const block = (p, id) => p.evaluate((id) => {
  const b = window.bento.doc.body.find((x) => x.id === id)
  return b ? { kind: b.kind, text: b.text } : null
}, id)
const slashOpen = (p) => p.evaluate(() => {
  const m = document.querySelector('.t-slash')
  if (!m) return null
  const r = m.getBoundingClientRect()
  return { top: r.top, left: r.left, w: r.width, h: r.height,
           items: [...m.querySelectorAll('[role=option]')].map((li) => li.textContent),
           sel: m.querySelector('[aria-selected=true]')?.dataset.cmd }
})
const caretRect = (p) => p.evaluate(() => {
  const r = getSelection().getRangeAt(0).cloneRange(); r.collapse(false)
  const rs = r.getClientRects(); const x = rs.length ? rs[rs.length - 1] : r.startContainer.parentElement.getBoundingClientRect()
  return { top: x.top, bottom: x.bottom, left: x.left }
})
const undo = (p) => p.keyboard.press(`${MOD}+z`)

try {
  // ───────────────────────────────────────────────────────── the palette
  {
    const { p, errors } = await fresh()
    const id = await caretInFirstPara(p)
    const frames = await p.evaluate(() => document.querySelectorAll('iframe').length)
    await p.keyboard.press('Meta+Shift+P')
    await p.waitForTimeout(100)
    const s = await p.evaluate(() => {
      const d = document.querySelector('.t-pal'), i = document.querySelector('.t-pal-input')
      const r = d?.getBoundingClientRect()
      return { shown: !!r && r.width > 200 && r.height > 40, role: d?.getAttribute('role'),
               focused: document.activeElement === i, rows: document.querySelectorAll('.t-pal-list [role=option]').length,
               transient: document.querySelector('.t-pal-overlay')?.hasAttribute('data-bento-transient') }
    })
    ok(s.shown && s.role === 'dialog' && s.focused, `⇧⌘P opens the palette: on screen (${s.shown}), a dialog, its box focused (${s.focused})`)
    ok(s.rows > 20, `it lists the app's commands (${s.rows})`)
    ok(s.transient, 'the overlay is marked transient, so a save while it is open cannot write it into the file')
    ok(await p.evaluate((n) => document.querySelectorAll('iframe').length === n, frames), '⇧⌘P did not also print')
    await p.keyboard.type('heading 1')
    await p.waitForTimeout(50)
    const first = await p.evaluate(() => document.querySelector('.t-pal-list [aria-selected=true]')?.dataset.cmd)
    ok(first === 'style:h1', `"heading 1" puts Heading 1 first (${first})`)
    await p.keyboard.press('Enter')
    await p.waitForTimeout(100)
    ok((await block(p, id)).kind === 'h1', 'Enter runs it at the caret the palette was opened from: the paragraph is a Heading 1')
    ok(await p.evaluate(() => !document.querySelector('.t-pal') && document.activeElement?.id === 'paper'),
      'the palette closed and the keyboard is back in the document')
    await undo(p)
    await p.waitForTimeout(50)
    ok((await block(p, id)).kind === 'para', 'one ⌘Z undoes it')

    // Ctrl+Shift+P, Esc restores the caret, recent first
    await caretInFirstPara(p)
    const before = await p.evaluate(() => window.bento.editor.caret())
    await p.keyboard.press('Control+Shift+P')
    await p.waitForTimeout(100)
    const recentFirst = await p.evaluate(() => document.querySelector('.t-pal-list [role=option]')?.dataset.cmd)
    ok(await p.evaluate(() => !!document.querySelector('.t-pal')), 'Ctrl+Shift+P opens it too')
    ok(recentFirst === 'style:h1', `with nothing typed, the command used last is first (${recentFirst})`)
    await p.keyboard.press('ArrowDown')
    const moved = await p.evaluate(() => {
      const i = document.querySelector('.t-pal-input'), sel = document.querySelector('.t-pal-list [aria-selected=true]')
      return i.getAttribute('aria-activedescendant') === sel?.id && sel !== document.querySelector('.t-pal-list [role=option]')
    })
    ok(moved, '↓ moves the selection and aria-activedescendant follows it')
    await p.keyboard.press('Escape')
    await p.waitForTimeout(50)
    const after = await p.evaluate(() => ({ c: window.bento.editor.caret(), open: !!document.querySelector('.t-pal') }))
    ok(!after.open && after.c?.id === before.id && after.c?.at === before.at, 'Esc closes it and the caret is where it was')

    // a query with no match
    await p.keyboard.press('Meta+Shift+P')
    await p.keyboard.type('qqqzzz')
    await p.waitForTimeout(50)
    ok(await p.evaluate(() => !document.querySelector('.t-pal-list [role=option]') && !!document.querySelector('.t-pal-empty')),
      'a query that matches nothing says so and lists nothing')
    await p.keyboard.press('Escape')

    // the ⋯ menu offers it, for anyone who does not know the chord
    await p.click('#mark')
    ok(await p.evaluate(() => [...document.querySelectorAll('#fileMenu button')].some((b) => /command/i.test(b.textContent))),
      'the ⋯ menu has "Find a command…"')
    await p.click('#mark')
    ok(!errors.length, `no page errors (${errors.join(' | ')})`)
    await p.close()
  }

  // ───────────────────────────────────────────────────────── the "/" menu
  {
    const { p, errors } = await fresh()
    const e = await emptyPara(p)
    ok(e.kind === 'para' && e.text === '', 'set up: the caret is in a new empty paragraph')
    await p.keyboard.type('/')
    await p.waitForTimeout(80)
    let m = await slashOpen(p)
    const cr = await caretRect(p)
    ok(!!m && m.items.length >= 6, `"/" in an empty paragraph opens the menu (${m?.items.length} inserts)`)
    ok(!!m && Math.abs(m.top - cr.bottom) < 40 && Math.abs(m.left - cr.left) < 40,
      `it opens at the caret (menu ${m && Math.round(m.left)},${m && Math.round(m.top)} vs caret ${Math.round(cr.left)},${Math.round(cr.bottom)})`)
    ok(await p.evaluate(() => document.activeElement?.id === 'paper'), 'the keyboard stays in the document while it is open')
    await p.keyboard.type('h2')
    await p.waitForTimeout(50)
    m = await slashOpen(p)
    ok(m?.sel === 'style:h2', `typing filters: "/h2" selects Heading 2 (${m?.sel})`)
    await p.keyboard.press('Enter')
    await p.waitForTimeout(100)
    let b = await block(p, e.id)
    ok(b.kind === 'h2' && b.text === '', `Enter makes the paragraph a Heading 2 and the "/h2" is gone (${b.kind}, "${b.text}")`)
    ok(!(await slashOpen(p)), 'the menu closed')
    await p.keyboard.type('Title')
    await p.waitForTimeout(50)
    ok((await block(p, e.id)).text === 'Title', 'typing goes on into the new heading at the caret')
    await undo(p)   // the typing
    await undo(p)   // the style
    await p.waitForTimeout(50)
    b = await block(p, e.id)
    ok(b.kind === 'para' && b.text === '', `⌘Z past the heading returns the empty paragraph, not "/h2" (${b.kind}, "${b.text}")`)

    // "/table": the paragraph is replaced by a table, in ONE step
    const cellsBefore = await p.evaluate(() => window.bento.doc.body.filter((x) => x.kind === 'cell').length)
    await p.evaluate((id) => { document.getElementById('paper').focus(); window.bento.editor.setCaret({ id, at: 0 }) }, e.id)
    await p.keyboard.type('/table')
    await p.waitForTimeout(50)
    m = await slashOpen(p)
    ok(m?.sel === 'tool:table', `"/table" selects Table (${m?.sel})`)
    await p.keyboard.press('Enter')
    await p.waitForTimeout(100)
    const t1 = await p.evaluate(() => ({ cells: window.bento.doc.body.filter((x) => x.kind === 'cell').length,
                                         slash: window.bento.doc.body.some((x) => x.text.includes('/table')) }))
    ok(t1.cells > cellsBefore && !t1.slash, `Enter inserts a table (${t1.cells - cellsBefore} cells) and no "/table" text is left`)
    await undo(p)
    await p.waitForTimeout(80)
    const t2 = await p.evaluate((id) => ({ cells: window.bento.doc.body.filter((x) => x.kind === 'cell').length,
                                           b: window.bento.doc.body.find((x) => x.id === id) }), e.id)
    ok(t2.cells === cellsBefore && t2.b?.text === '' && t2.b?.kind === 'para',
      `ONE ⌘Z removes the table and gives back the empty paragraph (cells ${t2.cells}, text "${t2.b?.text}")`)
    // and the "/table" itself is never a state ⌘Z returns to: a second ⌘Z goes
    // back past the typing, to before the "/" was typed
    await undo(p)
    await p.waitForTimeout(80)
    const t3 = await p.evaluate(() => window.bento.doc.body.some((x) => x.text.includes('/table')))
    ok(!t3, 'a second ⌘Z does not bring "/table" back')
    await p.keyboard.press(`${MOD}+Shift+z`)
    await p.waitForTimeout(50)

    // Esc closes and leaves the "/"
    await p.evaluate((id) => { document.getElementById('paper').focus(); window.bento.editor.setCaret({ id, at: 0 }) }, e.id)
    await p.keyboard.type('/')
    await p.waitForTimeout(50)
    await p.keyboard.press('Escape')
    await p.waitForTimeout(50)
    ok(!(await slashOpen(p)) && (await block(p, e.id)).text === '/', 'Esc closes the menu and keeps the "/" as text')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(50)
    ok(await p.evaluate((id) => window.bento.doc.body.find((x) => x.id === id).kind === 'para', e.id),
      'after Esc, Enter is an ordinary Enter (no insert ran)')

    // a space with nothing matching closes and keeps the text
    const e2 = await emptyPara(p)
    await p.keyboard.type('/zq ')
    await p.waitForTimeout(50)
    ok(!(await slashOpen(p)) && (await block(p, e2.id)).text.replace(/\u00a0/g, ' ') === '/zq ',
      'a space with no match closes the menu and keeps "/zq " as prose (a trailing space may be a no-break space: the browser\'s, not ours)')

    // mid-sentence
    await caretInFirstPara(p)
    await p.keyboard.type(' and/')
    await p.waitForTimeout(50)
    ok(!(await slashOpen(p)), 'a "/" mid-sentence ("and/") does not open the menu')

    // a "/" committed through an IME
    const e3 = await emptyPara(p)
    const cdp = await p.context().newCDPSession(p)
    await cdp.send('Input.imeSetComposition', { text: '／', selectionStart: 1, selectionEnd: 1 })
    await p.waitForTimeout(30)
    ok(!(await slashOpen(p)), 'an IME composition in progress opens nothing')
    await cdp.send('Input.insertText', { text: '/' })
    await p.waitForTimeout(80)
    const imeText = (await block(p, e3.id)).text
    ok(!(await slashOpen(p)), `a "/" committed by an IME is a character, not a command ("${imeText}")`)
    // and the guard itself: no menu while compositionstart has not ended
    const e4 = await emptyPara(p)
    await p.evaluate(() => document.getElementById('paper').dispatchEvent(new CompositionEvent('compositionstart', { data: '' })))
    await p.keyboard.type('/')
    await p.waitForTimeout(50)
    ok(!(await slashOpen(p)), 'between compositionstart and compositionend, "/" opens nothing')
    await p.evaluate(() => document.getElementById('paper').dispatchEvent(new CompositionEvent('compositionend', { data: '' })))
    void e4

    // not in a table cell
    await caretInFirstPara(p)
    await p.evaluate(() => window.bento.editor.insertTable(2, 2))   // puts the caret in the first cell
    await p.waitForTimeout(50)
    const inCell = await p.evaluate(() => { const c = window.bento.editor.caret(); return window.bento.doc.body.find((x) => x.id === c?.id)?.kind })
    await p.keyboard.type('/')
    await p.waitForTimeout(50)
    ok(inCell === 'cell' && !(await slashOpen(p)), `a "/" in a table cell does not open the block-insert menu (caret in a ${inCell})`)
    ok(!errors.length, `no page errors (${errors.join(' | ')})`)
    await p.close()
  }
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
