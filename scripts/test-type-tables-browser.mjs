// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The right-click menu and table structure, in the packaged editor.
//
//   npm run build:single --prefix type && node scripts/test-type-tables-browser.mjs
//
// The operations themselves are held to the model's rules by the node rig
// (test-type-tableops.ts). This one proves the part a node rig cannot see:
// that a real right-click on a cell opens OUR menu inside the viewport, that
// it is reachable and usable from the keyboard alone (arrows, Enter, Esc,
// Shift+F10), that a choice is ONE undo step whose result the page really
// draws (a <tr> more, a <th> row), that Esc gives focus and the caret back
// where they were — and that a right-click on plain TEXT is left to the
// browser, whose menu carries the spelling suggestions we cannot.
//
// Geometry is read from the rendered page (getBoundingClientRect, row counts),
// never from styles this code set.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
// a picture wider than the text column, so it is drawn at the column's width
const PNG = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="400"><rect width="1600" height="400" fill="#5b8def"/></svg>').toString('base64')

const browser = await chromium.launch({ headless: true })
const errors = []
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  p.on('pageerror', e => errors.push(String(e)))
  await p.route(/^https?:/, r => r.abort())
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p[data-kind=para]'))
  ok(await p.evaluate(() => document.visibilityState === 'visible'), 'the page is visible (rAF runs)')

  // a 3x3 table after the first paragraph, cells labelled so rows can be told apart
  const bb = await p.locator('#paper p[data-kind=para]').first().boundingBox()
  await p.mouse.click(bb.x + 4, bb.y + bb.height / 2)
  await p.evaluate(() => {
    const { editor, store } = window.bento
    editor.insertTable(3, 3)
    const cells = store.doc.body.filter(b => b.kind === 'cell')
    store.commit(d => { d.body.filter(b => b.kind === 'cell').forEach((b, i) => { b.text = `c${i}` }) })
    editor.render()
    return cells.length
  })
  await p.waitForTimeout(300)
  const rowsInDom = () => p.evaluate(() => document.querySelectorAll('#paper table tr').length)
  const rowsInModel = () => p.evaluate(() => {
    const cells = window.bento.doc.body.filter(b => b.kind === 'cell')
    return cells.length / cells[0].cell.cols
  })
  const bodyJson = () => p.evaluate(() => JSON.stringify(window.bento.doc.body))
  const menuState = () => p.evaluate(() => {
    const m = document.querySelector('.t-ctxmenu')
    if (!m) return null
    const r = m.getBoundingClientRect()
    return {
      role: m.getAttribute('role'),
      x: r.left, y: r.top, w: r.width, h: r.height,
      inView: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
      focused: document.activeElement?.closest('.t-ctxmenu') === m ? document.activeElement.textContent : null,
      labels: [...m.querySelectorAll('[role^=menuitem]')].map(b => b.querySelector('.t-ctxmenu-label').textContent),
    }
  })
  const cellBox = (text) => p.evaluate((t) => {
    const td = [...document.querySelectorAll('#paper td, #paper th')].find(c => c.textContent === t)
    const r = td.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width }
  }, text)
  const focusTo = async (label) => {
    for (let i = 0; i < 20; i++) {
      const s = await menuState()
      if (s?.focused?.includes(label)) return true
      await p.keyboard.press('ArrowDown')
    }
    return false
  }

  console.log('\na right-click on a cell opens our menu, inside the viewport')
  const before = await bodyJson()
  const rows0 = await rowsInDom()
  ok(rows0 === 3 && (await rowsInModel()) === 3, `3 rows to start (${rows0})`)
  const c4 = await cellBox('c4')
  await p.mouse.click(c4.x, c4.y, { button: 'right' })
  await p.waitForTimeout(100)
  let m = await menuState()
  ok(!!m && m.role === 'menu', 'a role=menu opened')
  ok(!!m && m.inView, `it lies inside the viewport (${m && [m.x, m.y, m.w, m.h].map(Math.round)})`)
  ok(!!m && Math.abs(m.x - c4.x) < 4 && Math.abs(m.y - c4.y) < 4, 'at the pointer')
  ok(!!m && !!m.focused, `a row has keyboard focus (${m?.focused})`)
  ok(!!m && ['Insert row above', 'Insert row below', 'Insert column left', 'Insert column right', 'Delete row', 'Delete column', 'Delete table'].every(l => m.labels.includes(l)),
    'it offers the table operations')

  console.log('\nkeyboard: arrows to "Insert row below", Enter')
  ok(await focusTo('Insert row below'), 'ArrowDown reaches "Insert row below"')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(300)
  ok(!(await menuState()), 'the menu closed')
  ok((await rowsInModel()) === 4, 'the model has one more row')
  ok((await rowsInDom()) === 4, 'and the page draws one more <tr>')
  const caretRow = await p.evaluate(() => {
    const c = window.bento.editor.caret()
    const cells = window.bento.doc.body.filter(b => b.kind === 'cell')
    const i = cells.findIndex(b => b.id === c?.id)
    return { row: Math.floor(i / 3), col: i % 3, text: cells[i]?.text }
  })
  ok(caretRow.row === 2 && caretRow.col === 1 && caretRow.text === '', `the caret is in the new row, same column (${JSON.stringify(caretRow)})`)

  console.log('\none undo restores it exactly')
  await p.keyboard.press(`${MOD}+z`)
  await p.waitForTimeout(300)
  ok((await bodyJson()) === before, 'the body is byte-identical to before')
  ok((await rowsInDom()) === 3, 'and the page draws 3 rows again')

  console.log('\nShift+F10 opens at the caret; Esc closes and gives the caret back')
  await p.mouse.click(c4.x, c4.y)
  await p.keyboard.press('End')
  const caretBefore = await p.evaluate(() => JSON.stringify(window.bento.editor.caret()))
  const caretRect = await p.evaluate(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(); return { x: r.left, y: r.bottom } })
  await p.keyboard.press('Shift+F10')
  await p.waitForTimeout(100)
  m = await menuState()
  ok(!!m && m.inView, 'Shift+F10 opened the menu')
  ok(!!m && Math.hypot(m.x - caretRect.x, m.y - caretRect.y) < 40, `near the caret (${m && Math.round(Math.hypot(m.x - caretRect.x, m.y - caretRect.y))}px)`)
  await p.keyboard.press('Escape')
  await p.waitForTimeout(100)
  ok(!(await menuState()), 'Esc closed it')
  const after = await p.evaluate(() => ({
    focus: document.activeElement === window.bento.editor.host,
    caret: JSON.stringify(window.bento.editor.caret()),
  }))
  ok(after.focus, 'focus is back in the document')
  ok(after.caret === caretBefore, `at the same caret (${after.caret})`)
  ok((await bodyJson()) === before, 'and nothing changed')

  console.log('\nthe header row, column delete, and a tracked document')
  await p.mouse.click(c4.x, c4.y, { button: 'right' })
  await focusTo('Header row')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(300)
  ok(await p.evaluate(() => document.querySelectorAll('#paper table th').length === 0), 'Header row unticked: no <th> drawn')
  await p.mouse.click(c4.x, c4.y, { button: 'right' })
  await focusTo('Header row')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(300)
  ok(await p.evaluate(() => document.querySelectorAll('#paper table th').length === 3), 'ticked again: the first row is 3 <th>')
  await p.mouse.click(c4.x, c4.y, { button: 'right' })
  await focusTo('Delete column')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(300)
  ok(await p.evaluate(() => document.querySelector('#paper table tr').children.length === 2 &&
    window.bento.doc.body.filter(b => b.kind === 'cell').every(b => b.cell.cols === 2)), 'Delete column: 2 columns drawn, cols=2 on every cell')
  ok(await p.evaluate(() => !window.bento.doc.body.some(b => b.text === 'c4' || b.text === 'c1' || b.text === 'c7')), 'the middle column\'s cells are gone')
  await p.keyboard.press(`${MOD}+z`)
  await p.waitForTimeout(300)
  await p.evaluate(() => { window.bento.store.commit(d => { d.track = true }) })
  const tracked = await bodyJson()
  await p.mouse.click(c4.x, c4.y, { button: 'right' })
  await focusTo('Delete table')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(300)
  ok((await bodyJson()) === tracked, 'tracking on: Delete table refused, body unchanged')
  ok(await p.evaluate(() => /Track changes/.test(document.body.innerText)), 'and a toast says why')
  // a refused operation leaves NO undo step behind it (inserts are refused
  // under tracking too: an untracked empty row would survive Reject all)
  const depth = await p.evaluate(() => window.bento.store.undoDepth)
  await p.mouse.click(c4.x, c4.y, { button: 'right' })
  await focusTo('Insert row below')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(300)
  ok((await bodyJson()) === tracked, 'tracking on: Insert row below refused too, body unchanged')
  ok(await p.evaluate(() => window.bento.store.undoDepth) === depth, 'a refused operation leaves the undo stack unchanged')
  await p.evaluate(() => { window.bento.store.commit(d => { delete d.track }) })

  console.log('\nplain text keeps the browser\'s menu; Alt keeps it in a cell')
  const prevented = (x, y, alt) => p.evaluate(([x, y, alt]) => {
    const t = document.elementFromPoint(x, y)
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, altKey: alt, button: 2 })
    t.dispatchEvent(ev)
    const open = !!document.querySelector('.t-ctxmenu')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    return { prevented: ev.defaultPrevented, open }
  }, [x, y, alt])
  const para = await p.locator('#paper p[data-kind=para]').nth(1).boundingBox()
  const onText = await prevented(para.x + 20, para.y + para.height / 2, false)
  ok(!onText.prevented && !onText.open, 'right-click on a paragraph: not intercepted (spelling suggestions survive)')
  const c4b = await cellBox('c4')
  const onCell = await prevented(c4b.x, c4b.y, false)
  ok(onCell.prevented && onCell.open, 'right-click on a cell (dispatched MouseEvent): ours')
  const altCell = await prevented(c4b.x, c4b.y, true)
  ok(!altCell.prevented && !altCell.open, 'Alt+right-click on a cell: the browser\'s')

  console.log('\nShift+F10 on selected text: Bold applies')
  await p.mouse.click(para.x + 4, para.y + para.height / 2)
  await p.keyboard.press('Home')
  await p.keyboard.press('Shift+ArrowRight')
  await p.keyboard.press('Shift+ArrowRight')
  await p.keyboard.press('Shift+ArrowRight')
  const sel = await p.evaluate(() => window.bento.editor.caret())
  await p.keyboard.press('Shift+F10')
  await p.waitForTimeout(100)
  m = await menuState()
  ok(!!m && m.labels.includes('Bold'), 'the text menu offers Bold')
  await focusTo('Bold')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(300)
  ok(await p.evaluate((s) => {
    const b = window.bento.doc.body.find(x => x.id === s.id)
    return (b.marks ?? []).some(mk => mk.t === 'b' && mk.from <= Math.min(s.at, s.to) && mk.to >= Math.max(s.at, s.to))
  }, sel), 'the selected characters are bold in the model')

  console.log('\na picture: width and alignment from its menu')
  await p.mouse.click(para.x + 4, para.y + para.height / 2)
  await p.evaluate((src) => { window.bento.editor.insertImage({ src, alt: 'dot' }) }, PNG)
  await p.waitForTimeout(400)
  const figBox = async () => p.evaluate(() => {
    const im = document.querySelector('#paper figure.t-figure img').getBoundingClientRect()
    const col = document.querySelector('#paper figure.t-figure').getBoundingClientRect()
    return { w: im.width, x: im.left, colX: col.left, colW: col.width }
  })
  const f0 = await figBox()
  await p.mouse.click(f0.x + f0.w / 2, (await p.locator('#paper figure.t-figure img').boundingBox()).y + 5, { button: 'right' })
  await p.waitForTimeout(100)
  m = await menuState()
  ok(!!m && m.labels.includes('Width 50%') && m.labels.includes('Delete picture'), 'a picture opens the picture menu')
  await focusTo('Width 50%')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(400)
  const f1 = await figBox()
  ok(Math.abs(f1.w - f0.w / 2) < 3, `Width 50% halves the drawn width (${Math.round(f0.w)} → ${Math.round(f1.w)})`)
  await p.screenshot({ path: process.env.SHOT || '/dev/null' }).catch(() => {})

  ok(errors.length === 0, `no page errors (${errors.join(' | ')})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
