// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type ACCESSIBILITY — what a screen reader and a keyboard actually get.
//
//   npm run build:single --prefix type && node scripts/test-type-a11y-browser.mjs
//
// Read from Chromium's ACCESSIBILITY TREE (CDP Accessibility.getFullAXTree),
// not from attributes this rig would only be reading back: a role the browser
// discards, or a name it does not compute, fails here even if the attribute
// is set. Keyboard rows press real keys and check document.activeElement.
//
// WHAT THIS PROVES, and the failure each row guards (type/src/a11y.ts):
//   · every button, menu item and tab in the chrome has a non-empty name
//   · the editor is a multi-line textbox named after the document
//   · sidebar tabs and the Navigate views are tablists: one Tab stop, arrows
//     move AND switch, aria-selected follows
//   · menus open from the keyboard with focus inside, arrows/Home/End move,
//     Esc closes and returns focus to the trigger (it used to land on BODY)
//   · bar buttons the fold tier moved into ⋯ stop being menu items when they
//     come back to the bar
//   · Tab reaches every visible bar control
//   · the keyboard focus ring is visible (pixels change around the button) and
//     the ring and chrome text tokens clear 3:1 / 4.5:1 in both themes
//   · footnote markers are named "Footnote n"; a page-count change is
//     announced through a polite status region, and the status pill (which
//     repaints with a timing on every keystroke) is NOT a live region
//   · reduced motion turns chrome transitions off
//   · none of it reaches the saved document or the print
//
// Mutation (judged by exit code): drop the `import './a11y.ts'` line from
// type/src/registry.ts → the tab, menu, editor, footnote and live rows go red.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href

async function open(browser, opts = {}) {
  const p = await browser.newPage({ viewport: { width: 1600, height: 1000 }, ...opts })
  await p.route(/^https?:/, (r) => r.abort())
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p[data-kind=para]'))
  await p.waitForTimeout(400) // first pagination
  return p
}

async function axNodes(p) {
  const cdp = await p.context().newCDPSession(p)
  const { nodes } = await cdp.send('Accessibility.getFullAXTree')
  await cdp.detach()
  return nodes.filter((n) => !n.ignored)
}
const roleOf = (n) => n.role?.value
const nameOf = (n) => (n.name?.value ?? '').trim()
const prop = (n, k) => n.properties?.find((x) => x.name === k)?.value?.value

const activeInfo = (p) => p.evaluate(() => {
  const a = document.activeElement
  return { id: a?.id ?? '', role: a?.getAttribute('role') ?? '', text: (a?.textContent ?? '').trim().slice(0, 40), tag: a?.tagName ?? '' }
})

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const p = await open(browser)
  const vis = await p.evaluate(() => document.visibilityState)
  ok(vis === 'visible', `page is visible (rAF runs): ${vis}`)

  // ── names, roles ────────────────────────────────────────────────────────
  {
    const nodes = await axNodes(p)
    const unnamed = nodes.filter((n) => ['button', 'menuitem', 'tab', 'menuitemcheckbox'].includes(roleOf(n)) && !nameOf(n))
    ok(unnamed.length === 0, `every button/tab/menu item has a name (${unnamed.length} without: ${unnamed.slice(0, 5).map((n) => roleOf(n)).join(',')})`)
    const tb = nodes.find((n) => roleOf(n) === 'textbox' && prop(n, 'multiline') === true)
    ok(!!tb, 'the editor is a multi-line textbox in the accessibility tree')
    const title = await p.evaluate(() => window.bento.doc.title)
    ok(!!tb && nameOf(tb) === (title.trim() || 'Document'), `…named after the document ("${tb && nameOf(tb)}")`)
    ok(nodes.filter((n) => roleOf(n) === 'tablist').length >= 2, 'the sidebar tabs and the Navigate views are tablists')
    const notes = nodes.filter((n) => /^Footnote \d+$/.test(nameOf(n)))
    ok(notes.length >= 1, `footnote markers are named "Footnote n" (${notes.map(nameOf).join(', ')})`)
    const statusLive = await p.evaluate(() => document.getElementById('status')?.closest('[aria-live]'))
    ok(!statusLive, 'the status pill (repaints with a timing every keystroke) is not a live region')
    const live = await p.evaluate(() => { const l = document.getElementById('t-live'); return l && { role: l.getAttribute('role'), live: l.getAttribute('aria-live') } })
    ok(live?.role === 'status' && live?.live === 'polite', 'a polite status region exists for announcements')
  }

  // ── sidebar tabs ─────────────────────────────────────────────────────────
  {
    const stops = await p.evaluate(() => [...document.querySelectorAll('.t-tabs > button')].filter((b) => b.tabIndex === 0).length)
    ok(stops === 1, `sidebar tabs are ONE tab stop (${stops})`)
    await p.focus('.t-tabs > button.on')
    const before = await p.evaluate(() => document.activeElement.dataset.tab)
    await p.keyboard.press('ArrowRight')
    const after = await p.evaluate(() => {
      const a = document.activeElement
      const panel = document.getElementById(a.getAttribute('aria-controls'))
      return { tab: a.dataset.tab, sel: a.getAttribute('aria-selected'), shown: !!panel && panel.classList.contains('on') && panel.getAttribute('role') === 'tabpanel' }
    })
    ok(after.tab && after.tab !== before, `→ moves focus to the next tab (${before} → ${after.tab})`)
    ok(after.sel === 'true' && after.shown, '…selects it and shows its panel (aria-selected, tabpanel)')
    await p.keyboard.press('Home')
    ok((await p.evaluate(() => document.activeElement.dataset.tab)) === before, 'Home returns to the first tab')
    // the Navigate views
    await p.focus('#navSeg > button.on')
    await p.keyboard.press('End')
    const seg = await p.evaluate(() => ({ view: document.activeElement.dataset.view, sel: document.activeElement.getAttribute('aria-selected'),
      shown: document.querySelector(`.t-view[data-view="${document.activeElement.dataset.view}"]`).classList.contains('on') }))
    ok(seg.view === 'results' && seg.sel === 'true' && seg.shown, `End in the Navigate views selects the last (${seg.view})`)
    await p.keyboard.press('Home')
  }

  // ── menus from the keyboard ─────────────────────────────────────────────
  {
    await p.focus('#mark')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(100)
    let a = await activeInfo(p)
    const menuOpen = await p.evaluate(() => !document.getElementById('fileMenu').hidden)
    ok(menuOpen && a.role === 'menuitem', `Enter on the wordmark opens File with focus on its first item (${a.role}: ${a.text})`)
    ok(await p.evaluate(() => document.getElementById('mark').getAttribute('aria-expanded') === 'true'), '…and the trigger says it is expanded')
    const first = a.text
    await p.keyboard.press('ArrowDown')
    a = await activeInfo(p)
    ok(a.role === 'menuitem' && a.text !== first, `↓ moves to the next item (${a.text})`)
    await p.keyboard.press('End')
    const last = (await activeInfo(p)).text
    await p.keyboard.press('ArrowDown')
    ok((await activeInfo(p)).text === first, `↓ past the last (${last}) wraps to the first`)
    const tabbable = await p.evaluate(() => [...document.querySelectorAll('#fileMenu > button')].filter((b) => b.tabIndex >= 0).length)
    ok(tabbable === 0, `menu rows are out of the Tab order — arrows move within (${tabbable} tabbable)`)
    const firstLetter = await p.evaluate(() => {
      const items = [...document.querySelectorAll('#fileMenu > [role=menuitem]')]
      return items.length > 2 ? items[2].textContent.trim()[0] : ''
    })
    if (firstLetter) {
      await p.keyboard.press('Home')
      await p.keyboard.press(firstLetter.toLowerCase())
      const got = (await activeInfo(p)).text
      ok(got.toLowerCase().startsWith(firstLetter.toLowerCase()), `typing "${firstLetter}" jumps to an item starting with it (${got})`)
    }
    await p.keyboard.press('Escape')
    a = await activeInfo(p)
    const closed = await p.evaluate(() => document.getElementById('fileMenu').hidden)
    ok(closed && a.id === 'mark', `Esc closes and returns focus to the wordmark (focus: ${a.tag}#${a.id})`)
    ok(await p.evaluate(() => document.getElementById('mark').getAttribute('aria-expanded') === 'false'), '…and the trigger says it is collapsed')

    // Rows inside role="group" sections (a File menu may wrap each section in
    // one, named after its caption): decorated, and walked in document order.
    await p.focus('#mark')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(100)
    const g = await p.evaluate(async () => {
      const menu = document.getElementById('fileMenu')
      // the menu's own section groups are unwrapped: this row makes its own
      for (const g of menu.querySelectorAll(':scope > [role=group]')) g.replaceWith(...g.childNodes)
      const rows = [...menu.querySelectorAll(':scope > button')]
      // the first two existing rows move into a group, and a second group of
      // two fresh rows goes at the end
      const g1 = document.createElement('div'); g1.setAttribute('role', 'group'); g1.setAttribute('aria-label', 'First')
      menu.insertBefore(g1, rows[0]); g1.append(rows[0], rows[1])
      const g2 = document.createElement('div'); g2.setAttribute('role', 'group'); g2.setAttribute('aria-label', 'Probe')
      for (const name of ['Quokka probe', 'Zebra probe']) {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = name; g2.appendChild(b)
      }
      menu.appendChild(g2)
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      const probes = [...g2.children]
      return { roles: probes.map((b) => b.getAttribute('role')), tab: probes.map((b) => b.tabIndex), groupRole: g2.getAttribute('role'), first: rows[0].textContent.trim(), second: rows[1].textContent.trim(), third: rows[2]?.textContent.trim() }
    })
    ok(g.roles.every((r) => r === 'menuitem') && g.tab.every((x) => x === -1) && g.groupRole === 'group',
      `rows inside a role=group section are menu items out of the Tab order, and the group keeps its role (${JSON.stringify(g.roles)})`)
    await p.keyboard.press('Home')
    ok((await activeInfo(p)).text === g.first, `Home lands on the first grouped row (${g.first})`)
    await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown')
    ok((await activeInfo(p)).text === g.third, `↓ walks out of a group into the next row, in document order (${g.third})`)
    await p.keyboard.press('End')
    ok((await activeInfo(p)).text === 'Zebra probe', `End reaches the last row of the last group (${(await activeInfo(p)).text})`)
    await p.keyboard.press('ArrowUp')
    ok((await activeInfo(p)).text === 'Quokka probe', '↑ moves within a group')
    await p.keyboard.press('Home'); await p.keyboard.press('q')
    ok((await activeInfo(p)).text === 'Quokka probe', 'typeahead finds a grouped row')
    await p.keyboard.press('Escape')
    ok((await activeInfo(p)).id === 'mark', 'Esc from a grouped row returns to the trigger')

    // ↓ on a closed trigger opens it
    await p.focus('#saveMore')
    await p.keyboard.press('ArrowDown')
    await p.waitForTimeout(100)
    a = await activeInfo(p)
    ok(await p.evaluate(() => !document.getElementById('saveMenu').hidden) && a.role === 'menuitem', `↓ on Save ▾ opens it with focus inside (${a.text})`)
    await p.keyboard.press('Escape')
    ok((await activeInfo(p)).id === 'saveMore', 'Esc returns to Save ▾')

    // the Insert dropdown
    const ins = await p.evaluate(() => {
      const b = document.getElementById('insertMenuBtn'); const m = b?.parentElement.querySelector('.t-menu')
      return b && m && { pop: b.getAttribute('aria-haspopup'), role: m.getAttribute('role'), exp: b.getAttribute('aria-expanded') }
    })
    ok(ins && ins.pop === 'menu' && ins.role === 'menu' && ins.exp === 'false', `Insert is announced as a menu button (${JSON.stringify(ins)})`)
    await p.focus('#insertMenuBtn')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(100)
    a = await activeInfo(p)
    ok(a.role === 'menuitem', `Enter on Insert puts focus on its first item (${a.text})`)
    await p.keyboard.press('Escape')
    ok((await activeInfo(p)).id === 'insertMenuBtn' && await p.evaluate(() => document.getElementById('insertMenuBtn').parentElement.querySelector('.t-menu').hidden),
      'Esc closes Insert and returns focus to it')
  }

  // ── keyboard ACTIVATION, not just focus ─────────────────────────────────
  // Much of the chrome acts on mousedown (so the caret survives the press);
  // the keyboard's activation fires only click. These rows press the keys and
  // read the MODEL.
  {
    const caretIn = async () => {
      const bb = await p.locator('#paper p[data-kind=para]').first().boundingBox()
      await p.mouse.click(bb.x + 30, bb.y + bb.height / 2)
    }
    const blocks = () => p.evaluate(() => window.bento.doc.body.length)
    // Insert ▸ Table from the keyboard
    await caretIn()
    const before = await blocks()
    await p.focus('#insertMenuBtn')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(100)
    const row = await activeInfo(p)
    await p.keyboard.press('Enter')
    await p.waitForTimeout(300)
    const after = await blocks()
    ok(after > before, `Enter on Insert ▸ ${row.text} inserts it (${before} → ${after} blocks)`)
    const fa = await activeInfo(p)
    ok(fa.tag !== 'BODY', `…and focus is not dropped on BODY (${fa.tag}#${fa.id})`)
    // Undo from the keyboard (Space this time)
    await p.focus('#undo')
    await p.keyboard.press(' ')
    await p.waitForTimeout(200)
    ok((await blocks()) === before, `Space on Undo undoes it (${await blocks()} blocks)`)
    await p.focus('#redo')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(200)
    ok((await blocks()) === after, `Enter on Redo redoes it (${await blocks()} blocks)`)
    await p.focus('#undo'); await p.keyboard.press('Enter'); await p.waitForTimeout(200)
    // Bold from the keyboard, over a selected word
    const para = p.locator('#paper p[data-kind=para]').first()
    const pb = await para.boundingBox()
    await p.mouse.dblclick(pb.x + 30, pb.y + 8)
    const bid = await p.evaluate(() => document.getSelection().anchorNode.parentElement.closest('[data-id]').dataset.id)
    const bolds = () => p.evaluate((id) => (window.bento.doc.body.find((b) => b.id === id).marks ?? []).filter((m) => m.t === 'b').length, bid)
    const b0 = await bolds()
    await p.focus('#mark-b')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(200)
    const b1 = await bolds()
    ok(b1 !== b0, `Enter on the Bold button toggles bold on the selection (${b0} → ${b1} bold runs)`)
    await p.focus('#undo'); await p.keyboard.press('Enter'); await p.waitForTimeout(200)
    ok((await bolds()) === b0, '…and one keyboard Undo takes it back (no double-fire)')
  }

  // ── Tab reaches every bar control ───────────────────────────────────────
  {
    const want = await p.evaluate(() => [...document.querySelectorAll('.t-bar button, .t-bar select, .t-bar input')]
      .filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.t-menu') && !e.disabled)
      .map((e, i) => { e.dataset.a11yProbe = String(i); return String(i) }))
    // from the first control in the bar (the wordmark), forward through the bar
    await p.focus('#mark')
    const seen = new Set([await p.evaluate(() => document.activeElement?.dataset?.a11yProbe ?? '')].filter(Boolean))
    for (let i = 0; i < 40; i++) {
      await p.keyboard.press('Tab')
      const id = await p.evaluate(() => document.activeElement?.dataset?.a11yProbe ?? '')
      if (id) seen.add(id)
      if (seen.size === want.length) break
    }
    const missed = want.filter((w) => !seen.has(w))
    ok(missed.length === 0, `Tab reaches every visible bar control (${seen.size}/${want.length})`)
  }

  // ── a focus ring you can see ────────────────────────────────────────────
  {
    await p.evaluate(() => document.activeElement?.blur())
    const box = await p.locator('#print').boundingBox()
    const clip = { x: box.x - 6, y: box.y - 6, width: box.width + 12, height: box.height + 12 }
    const plain = await p.screenshot({ clip })
    await p.focus('#print')
    await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Tab') // keyboard modality → :focus-visible
    const ring = await p.evaluate(() => { const s = getComputedStyle(document.activeElement); return { id: document.activeElement.id, style: s.outlineStyle, w: parseFloat(s.outlineWidth), c: s.outlineColor } })
    const focused = await p.screenshot({ clip })
    ok(ring.id === 'print' && ring.style !== 'none' && ring.w >= 2, `a keyboard-focused bar button has a ≥2px outline (${ring.style} ${ring.w}px ${ring.c})`)
    let diff = 0
    for (let i = 0; i < Math.min(plain.length, focused.length); i++) if (plain[i] !== focused[i]) diff++
    ok(diff > 50 || plain.length !== focused.length, `…and pixels around it change (${diff} bytes differ)`)
  }

  // ── contrast of chrome tokens, both themes ──────────────────────────────
  for (const theme of ['light', 'dark']) {
    const r = await p.evaluate((theme) => {
      document.documentElement.dataset.theme = theme
      const probe = document.createElement('div')
      document.querySelector('.t-bar').appendChild(probe)
      const rgb = (v) => { probe.style.color = v; const m = getComputedStyle(probe).color.match(/[\d.]+/g).map(Number); return m.slice(0, 3) }
      const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
      const cr = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }
      const out = {}
      for (const fg of ['--ink', '--muted', '--accent-text']) for (const bg of ['--chrome', '--surface', '--chrome-2'])
        out[`${fg} on ${bg}`] = cr(`var(${fg})`, `var(${bg})`)
      probe.remove()
      return out
    }, theme)
    const text = Object.entries(r).filter(([k]) => !k.startsWith('--accent-text'))
    const low = text.filter(([, v]) => v < 4.5)
    ok(low.length === 0, `${theme}: chrome text tokens ≥ 4.5:1 (lowest ${Math.min(...text.map(([, v]) => v)).toFixed(2)})${low.length ? ' ' + low.map(([k, v]) => `${k}=${v.toFixed(2)}`).join(' ') : ''}`)
    const ringLow = Object.entries(r).filter(([k, v]) => k.startsWith('--accent-text') && v < 3)
    ok(ringLow.length === 0, `${theme}: the focus ring colour clears 3:1 on every chrome surface${ringLow.length ? ' ' + ringLow.map(([k, v]) => `${k}=${v.toFixed(2)}`).join(' ') : ''}`)
  }
  await p.evaluate(() => { delete document.documentElement.dataset.theme })

  // ── a page-count change is announced ────────────────────────────────────
  {
    await p.evaluate(() => {
      const d = JSON.parse(window.bento.serialize())
      const base = d.body.find((b) => b.kind === 'para')
      for (let i = 0; i < 60; i++) d.body.push({ ...base, id: `a11y${i}`, marks: [], notes: [] })
      window.bento.loadDoc(JSON.stringify(d))
    })
    const said = await p.waitForFunction(() => /\d+/.test(document.getElementById('t-live')?.textContent ?? ''), null, { timeout: 4000 })
      .then(() => p.evaluate(() => document.getElementById('t-live').textContent)).catch(() => '')
    ok(/\d/.test(said), `a page-count change is announced ("${said}")`)
  }

  // ── nothing reaches the document or the print ───────────────────────────
  {
    const r = await p.evaluate(() => ({ json: window.bento.serialize(), print: window.bento.printHtml() }))
    ok(!/aria-|data-a11y|role=/.test(r.json), 'the saved document JSON carries no a11y attributes')
    ok(!/data-a11y|t-live/.test(r.print), 'the print HTML carries none of the chrome semantics')
  }
  await p.close()

  // ── the fold tier: rows in ⋯, and back ──────────────────────────────────
  {
    const q = await open(browser, { viewport: { width: 560, height: 900 } })
    await q.waitForTimeout(300)
    const folded = await q.evaluate(() => !!document.querySelector('#moreMenu > button:not(.t-menu-sep)'))
    if (folded) {
      await q.focus('#more')
      await q.keyboard.press('Enter')
      await q.waitForTimeout(100)
      const a = await activeInfo(q)
      ok(a.role === 'menuitem', `folded: Enter on ⋯ focuses its first row (${a.text})`)
      await q.keyboard.press('Escape')
      await q.setViewportSize({ width: 1600, height: 1000 })
      await q.waitForTimeout(400)
      const strays = await q.evaluate(() => [...document.querySelectorAll('.t-bar [role=menuitem]')].filter((b) => !b.closest('.t-menu')).length)
      ok(strays === 0, `unfolded: bar buttons are buttons again, not menu items (${strays} strays)`)
      const nodes = await axNodes(q)
      ok(!nodes.some((n) => ['button', 'menuitem'].includes(roleOf(n)) && !nameOf(n)), 'unfolded: every button still has a name')
    } else ok(false, 'at 560px the bar folds into ⋯ (precondition)')
    await q.close()
  }

  // ── reduced motion ──────────────────────────────────────────────────────
  {
    const r = await open(browser, { reducedMotion: 'reduce' })
    const d = await r.evaluate(() => getComputedStyle(document.querySelector('.t-btn')).transitionDuration)
    ok(d.split(',').every((x) => parseFloat(x) === 0), `reduced motion: chrome transitions are off (${d})`)
    await r.close()
  }
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} passed`)
process.exit(failures ? 1 : 0)
