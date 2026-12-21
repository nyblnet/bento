// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw, the editor in a real browser: the gestures, the safety of text,
// the keyboard, pages, a large drawing, the password and the load contract.
// The full-tier companion of test-draw-boot-browser.mjs (which is the quick
// load); this one may take up to about 25 seconds.
//
//   npm run build:single --prefix draw && node scripts/test-draw-editor-browser.mjs
//
// (PLAYWRIGHT_MODULE and CHROME_PATH choose the Playwright build and browser.)
//
// Every section opens the packaged file in its own browser context, with
// http(s) and WebSockets blocked and counted. Geometry is measured with
// getBoundingClientRect or read from the model, never from a style.
//
// WHAT THIS PROVES:
//   A. CONNECT. Pulling a shape's connect dot onto another shape makes an edge
//      glued at both ends; it follows a moved shape; deleting the shape leaves
//      the edge, with a free end.
//   B. TEXT IS TEXT. Markup typed into a note stays characters; a hostile
//      drawing (fill, kind, id, page colour) makes no element, runs no script
//      and asks the network for nothing.
//   C. KEYBOARD. Tab selects and announces; arrows nudge and coalesce into one
//      undo step; Enter edits the label, Escape commits it.
//   D. PAGES. A page is added, drawn on, undone away and redone back with what
//      was drawn on it.
//   E. SCALE. Of 7,000 items only what the camera sees is in the DOM; a pan
//      changes that set; `1` fits everything. Timings are printed, never
//      asserted.
//   F. PASSWORD. A protected file holds no plaintext, passes the splice gate,
//      opens only with its password, and stays encrypted when saved again.
//   G. REFUSALS. Another app's document and unreadable JSON are refused, never
//      replaced by a new drawing; a newer version's drawing opens read-only.
//   H. ACCESSIBILITY SURFACE. The outline lists every shape and selects from a
//      row; every button and swatch has a name.
//   I. IMPORT. A draw.io file chosen from the menu adds its pages in one undo
//      step and leaves the open page alone; its markup makes no element, its
//      addresses are never asked for, and what was lost is listed as text. A
//      file that cannot be read changes nothing. Entities, addresses of every
//      kind and a 1 GB compressed body are tried, the last by what the
//      browser's own decompressor was fed and gave back.
//   J. TURNING, WAYPOINTS, TOUCH. Each is one undo step and Escape puts it
//      back, by pointer, by keyboard and by finger; a turned shape is still
//      sized along its own sides. A pinch moves only the camera: what the
//      first finger had started is put back, and nothing is placed.
//   K. LANGUAGES. Choosing a language changes the words already on screen and
//      is remembered, without editing the drawing or entering the file; in the
//      audit language every word of the chrome comes out wrapped.
//   L. THE STILL. Its deleting script follows it at once; it shows with script
//      off; a hostile drawing puts no script, handler, link or address in it;
//      it keeps to its budget; repeated saves never pile stills up; and an
//      encrypted drawing has none, before or after it is opened again.
//   M. THE AUDIT LANGUAGE ELSEWHERE. The same for the dialogs, the import and
//      password toasts, the outline and the password screen.
//   O. SHAPES. Found by name, group or English name and placed by keyboard
//      alone; every new kind is drawn as itself, turns, and is in the saved
//      file, its still, and an SVG that becomes a PNG.
//
//   N. PHONE WIDTH (360, 390 and 430 px). A drawing opens at a size its words
//      can be read at, and that view is not kept; "Fit the page" shows all of
//      it, clear of the bottom bar. The bar is one row, what can be pressed is
//      44 px and on screen, nothing scrolls sideways, and every tool and page
//      command is reached and named by keyboard. A wide window is as it was.
//   P. ROUTER. The golden routes, in this browser. A drawing with rule set 1
//      keeps it and its lines through a save; re-routing is asked for, by
//      keyboard, and is one undo step. A shape dragged into a line's way moves
//      the line while it is dragged, never the document. Turned shapes have
//      their dots. A newer build's drawing cannot get in by Replace from JSON,
//      bento.loadDoc or a kept copy, and opens read-only.
//   T. COMMANDS. A right-click on a shape, a connector and empty paper opens
//      that one's menu (the thing clicked is selected; paper clears it); a
//      row runs its command in one undo step; a right-drag pans and opens
//      nothing; Add here puts a shape where the menu was opened; a submenu
//      is walked by keyboard; Shift+F10 opens the selection's menu under it
//      and Escape closes only the menu. Lock shows a badge on the corner,
//      takes the handles away, refuses a drag, Delete and Enter, dims those
//      rows and says Unlock; ⇧⌘L and undo. ⌘K and / open the palette, which
//      runs by name and gives the focus back; ? opens the sheet with every
//      keyed command; tool letters; a long press by a finger; Shift+1 (a
//      French keyboard's 1) fits the page; another page closes an open menu.
//      In the audit language every word of all three is wrapped.
//   Tb. KEYS FROM ANYWHERE, THE MORE MENU, KEY HINTS. The canvas has the
//      focus once the file opens, so R works before any click; with the focus
//      on <body> a tool letter, Ctrl+D and Enter are the canvas's (Tab stays
//      the browser's); after a click on a chrome button a letter is the
//      canvas's and Enter the button's; a page added from the palette or
//      chosen from the pages menu leaves the focus on the canvas. The More
//      menu is in named sections, ends inside a 500 px window (and an
//      800 x 600 one, whose bar is two rows tall) and scrolls,
//      and its last row is reached by keyboard. Keys are written one way, at
//      the end of a row, Ctrl off a Mac (no name or tooltip says ⌘); a
//      touch-only tablet shows no key hint.
//   U. ARRANGE AND GROUPS. A marquee and the menu's Arrange › Align top line
//      three shapes up on screen in one step; Alt+Shift+X leaves equal gaps;
//      ⌘G draws one box round the group; a click takes the group, a drag
//      moves it whole, a double-click picks a member and the next edits it,
//      Ctrl-click picks one, also out of the group already selected; a copy
//      is a new group; ⇧⌘G and undo; one shape lines up in its frame, and
//      alone has no Arrange; the palette runs Arrange in a grid; the saved
//      file keeps the groups.
//   Ub. THE ARRANGE KEYS, CLEAR OF THE BROWSER'S. Alt+D, H, V and S (the
//      address bar, Firefox's menus) move nothing and are not held back;
//      Alt+Shift+D lines the right sides up on screen; the ? sheet lists
//      Arrange in a grid, Align right and Distribute with Shift+Alt, and no
//      "Tidy".
//   AM. CHANGE SHAPE. A right-click on a rectangle offers Change shape (the
//      picker, then a submenu per group, each kind with its outline drawn);
//      Flowchart › Decision makes it a decision in one undo step, keeping its
//      text, fill, box and an unknown key, and it is drawn as a diamond (a
//      corner of its box is outside the outline). The side-pinned connector
//      is still glued by its side and drawn to the diamond's left vertex; the
//      one that rides the outline starts on the diamond's edge, measured from
//      the drawn path. One undo gives the rectangle and its line back. The
//      palette's Change shape… opens the picker on screen with its field
//      focused and the kind in force marked; typing finds, Enter picks, the
//      arrows walk, Escape changes nothing, and each gives the focus back to
//      the canvas. A locked shape and a frame in the selection are left, and
//      a note says so; a frame's menu has no Change shape; a read-only file
//      offers none and its commands refuse. A window made smaller (a phone's
//      keyboard) keeps the picker open and on screen, and it still picks.
//      Text on a shape without words leaves it a rectangle (never an
//      invisible box), with no undo step, and a note says so.
//
// BENTO_BROWSER=webkit runs sections J, N, O and P in WebKit, and DRAW_SECTIONS=JL only
// those sections, by hand. Both say what they did not run.
//
// Mutations, each run and judged by exit code:
//   A. make Canvas.endAt return the free point where it now returns
//      `{ el: s.id, ... }` -> A goes red.
//   B. in svg.ts, write a label line into its tspan without esc() -> B goes
//      red (an img, a b and a script element appear).
//   C. drop the 'nudge' key from Canvas.nudge's store.change -> C goes red.
//   D. drop `store.openPage(id)` after "Add a page" in main.ts -> D goes red.
//   E. make Canvas.cull() query `grow(v, 1e9)` instead of the view -> E goes
//      red (7,000 of 7,000 mounted).
//   F. drop `setEncryptionPassword(a.value)` from the Set password handler in
//      main.ts -> F goes red.
//   G. in main.ts open(), start the starter for every parse failure
//      (`if (parsed.err)`) -> G goes red.
//   H. remove the title and aria-label from main.ts swatches() -> H goes red.
//   I. in main.ts lostDialog, write the line with innerHTML -> I goes red (an
//      img element). In importDrawio, push the pages without store.changeDoc
//      -> I goes red (the import cannot be undone). In io/drawio.ts: enqueue
//      all of `bytes` at once, or charge the budget after the loop -> I goes
//      red (fed whole; more than 72 MB came out). Return the value itself from
//      colorOf -> I goes red (an address reaches the page).
//      (Making svg.ts esc() return its argument is caught by the label
//      section before I is reached.)
//   J. each of these in canvas.ts turns J red: commit in onMove while turning;
//      skip the commit of a waypoint drag; do not put a turn or a waypoint
//      back in cancelDrag; resize in page coordinates, or keep the stored
//      corner, for a turned shape; give a finger the mouse's reach; place on
//      press; start a pinch without cancelDrag; leave out the point between
//      the fingers; turn frames; let Delete take the connector; give each
//      arrow press its own step.
//   K. do not run `spoken` in main.ts speak(), or drop its canvas.relabel(),
//      or forget the choice; call applyDirection() and set another lang
//      before capturePristine(); pass a button's tip as plain English.
//      Each turns K red.
//   J, the buttons: drop canvas.root.focus() from either one's action, give
//      either an empty name, or offer the turn button for a frame -> J goes red.
//   L. (Kernel mutants run in a scratch copy of the tree, never here.) In
//      save.ts: allow a still in an encrypted file; never remove the old one;
//      put a space between the still and its script. In preview.ts: add a
//      link or an onclick, or lift the budget. Each turns L red.
//   M. show the English without t() for: a toast in importRefused(), the
//      password dialog's hint, the empty outline, or the password screen's
//      wrong-password message -> M goes red.
//   N. start with fit(); keep the starting view; leave the corner empty when
//      nothing is in it; put the 76 px for the bottom bar back to 16; use the
//      native dropdown (WebKit only); drop the focus in paintProps; remove
//      the 44 px rule; show the page tabs on a phone -> N goes red.
//   O. do not search the English names in the shapes menu;
//      ignore Enter while a shape is in hand; leave a new kind out of
//      kinds.ts -> O goes red.
//   P. in canvas.ts: do not wake the lines near a moved shape, pass router 1,
//      or leave the dots upright; in store.ts: skip frozenBy in replaceDoc or
//      in the constructor; in autosave.ts: ignore its answer -> P goes red.
//   T. red on base: the build before commands.ts has no menu, palette, sheet
//      or lock badge, so every row but the pan goes red there. In
//      commands.ts matches(), make Shift count for a digit -> T goes red (the
//      French 1). In menus.ts, drop the 'view' listener that closes a menu
//      made for another page -> T goes red.
//   Tb. red on base (the build before the fix pass: 15 of its rows fail).
//      In menus.ts, return false at the top of forward() -> Tb goes red (the
//      body and button rows); drop focusBack() at the end of main.ts mount()
//      -> Tb goes red (the first row); take `bkm-scroll` out of the
//      More menu's menuClass -> Tb goes red (the 500 px row); drop the
//      --bkm-max-height measured from the button in moremenu.ts fill -> Tb
//      goes red (the 800 x 600 row, where the bar wraps onto two rows).
//   U. red on base: the build before arrange.ts has no Arrange, no groups and
//      no group box, so its rows go red there. In canvas.ts onDown, drop the
//      branch that lets Ctrl-click pick a member of the selected group -> U
//      goes red.
//   Ub. red on base: the build before the fix pass aligns on Alt+D and holds
//      it back, and its sheet says Tidy into a grid, so its rows fail. Give
//      align-right its Alt+D back in commands.ts -> Ub goes red.
//   AM. red on base: the build before swap.ts has no Change shape, so 14 of
//      its rows go red there. In menus.ts rowsOf,
//      drop `icon` -> AM goes red (the outlines). In kindpicker.ts close(),
//      do not give the focus back to `home` -> AM goes red (Escape). In swap.ts
//      changeKind, change a locked shape too -> AM goes red (and so does
//      test-draw-swap.ts).
//      In kindpicker.ts, close on resize again -> AM goes red (the smaller
//      window). In swap.ts, make blankForKind false -> AM goes red (Text) and
//      so does test-draw-swap.ts.
import { execFileSync } from 'node:child_process'
import { GOLDEN } from './lib/draw-golden.mjs'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { constants, deflateRawSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
const ENGINE = process.env.BENTO_BROWSER || 'chromium'
const WEBKIT = ENGINE === 'webkit'
const ONLY = process.env.DRAW_SECTIONS || '' // e.g. JL: for a short run by hand
const engine = (await import(process.env.PLAYWRIGHT_MODULE || 'playwright'))[ENGINE]

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const SHELL_URL = process.env.DRAW_SHELL || new URL('../draw/dist-single/Bento_Draw.bento.html', import.meta.url).href
const GATE = fileURLToPath(new URL('./shell-gate.mjs', import.meta.url))

function gate(file) {
  try { execFileSync(process.execPath, [GATE, file], { stdio: 'pipe' }); return { code: 0, out: '' } } catch (e) {
    return { code: e.status ?? -1, out: String(e.stderr || e.stdout || e.message).trim().slice(0, 300) }
  }
}

const dir = mkdtempSync(join(tmpdir(), 'bento-draw-'))
const browser = await engine.launch({ executablePath: WEBKIT ? undefined : process.env.CHROME_PATH, headless: true })

/** A fresh browser profile on `url`: nothing reaches the network, and what
 *  tried to is kept. Waits for the app to say how the open went. */
async function fresh(url = SHELL_URL) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const requests = [], errors = []
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.routeWebSocket(/.*/, (ws) => { requests.push(`socket ${ws.url()}`); ws.close() })
  ctx.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) requests.push(r.url()) })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url)
  await p.waitForFunction(() => window.bento?.doc || window.bento?.refused || window.bento?.locked, null, { timeout: 15000 })
  await frames(p)
  return { ctx, p, requests, errors }
}

const frames = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const rectOf = (p, id) => p.evaluate((id) => {
  const n = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id)
  if (!n) return null
  const r = n.getBoundingClientRect()
  return { x: r.x, y: r.y, w: r.width, h: r.height }
}, id)
/** A page point in viewport pixels, from the model and the camera. */
const toClient = (p, pt) => p.evaluate((pt) => {
  const c = window.bento.canvas
  const r = c.root.getBoundingClientRect()
  const s = c.toScreen(pt)
  return { x: r.left + s.x, y: r.top + s.y }
}, pt)
/** The middle of a shape, and the dot outside one of its sides, in viewport pixels. */
const midOf = (p, id) => p.evaluate((id) => {
  const c = window.bento.canvas
  const s = window.bento.store.page.shapes.find((x) => x.id === id)
  const r = c.root.getBoundingClientRect()
  const m = c.toScreen({ x: s.x + s.w / 2, y: s.y + s.h / 2 })
  const l = c.toScreen({ x: s.x, y: s.y + s.h / 2 })
  return { x: r.left + m.x, y: r.top + m.y, leftDot: { x: r.left + l.x - 16, y: r.top + l.y } }
}, id)
const items = (p) => p.evaluate(() => JSON.parse(JSON.stringify(window.bento.store.page.shapes)))
const item = async (p, id) => (await items(p)).find((x) => x.id === id)
const drag = async (p, from, to, steps = 6) => {
  await p.mouse.move(from.x, from.y)
  await p.mouse.down()
  for (let i = 1; i <= steps; i++) await p.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps)
  await p.mouse.up()
  await frames(p)
}
const blockOf = (html) => /<script type="application\/bento\+json" id="bento-doc">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? null
/** Start a section; false when this engine does not run it, which is said. */
const near = (a, b, by = 1.5) => Math.abs(a - b) <= by
const section = (name) => {
  const runs = (ONLY ? ONLY.includes(name[0]) : true) && (!WEBKIT || 'JNOP'.includes(name[0]))
  console.log(`\n${name}${runs ? '' : `  NOT RUN (${WEBKIT ? 'webkit runs only J, N, O and P' : `DRAW_SECTIONS=${ONLY}`})`}`)
  return runs
}

try {
  // ───────────────────────────────────────────────────────────── A. connect
  if (section('A. connect')) {
    const { ctx, p, errors } = await fresh()
    const n0 = (await items(p)).length
    const done = await midOf(p, 'done')
    const orders = await midOf(p, 'orders')
    await p.mouse.move(done.x, done.y)
    await frames(p)
    const dots = await p.evaluate(() => document.querySelectorAll('.d-overlay .d-h-connect').length)
    ok(dots === 4, `hovering a shape with nothing selected offers its four connect dots (${dots})`)
    await drag(p, done.leftDot, orders, 8)
    const after = await items(p)
    const made = after.filter((x) => x.kind === 'edge' && !/^e[1-7]$/.test(x.id))
    const edge = made[0]
    ok(after.length === n0 + 1 && made.length === 1, `one new edge exists (${n0} → ${after.length} items)`)
    ok(edge?.from?.el === 'done' && edge?.from?.side === 'left', `it leaves the left side of 'done' (from ${JSON.stringify(edge?.from)})`)
    ok(edge?.to?.el === 'orders', `it is glued to 'orders' (to ${JSON.stringify(edge?.to)})`)

    await p.keyboard.press('Escape')
    await frames(p)
    const r0 = edge ? await rectOf(p, edge.id) : null
    const o0 = await item(p, 'orders')
    const at = await midOf(p, 'orders')
    await drag(p, at, { x: at.x - 64, y: at.y - 40 })
    const r1 = edge ? await rectOf(p, edge.id) : null
    const o1 = await item(p, 'orders')
    ok(o1.x < o0.x && o1.y < o0.y, `'orders' moved by a drag (${o0.x},${o0.y} → ${o1.x},${o1.y})`)
    ok(!!r0 && !!r1 && !isDeepStrictEqual(r0, r1), `the new edge followed it on screen (${JSON.stringify(r0)} → ${JSON.stringify(r1)})`)

    await p.keyboard.press('Escape')
    await frames(p)
    const at2 = await midOf(p, 'orders')
    await p.mouse.click(at2.x, at2.y)
    await frames(p)
    const sel = await p.evaluate(() => [...window.bento.store.selection])
    ok(sel.length === 1 && sel[0] === 'orders', `a click selects 'orders' (${JSON.stringify(sel)})`)
    const beforeDel = await items(p)
    await p.keyboard.press('Delete')
    await frames(p)
    const afterDel = await items(p)
    const kept = afterDel.find((x) => x.id === edge?.id)
    const gone = beforeDel.map((x) => x.id).filter((id) => !afterDel.some((x) => x.id === id))
    ok(!!kept && kept.to.el === undefined && Number.isFinite(kept.to.x) && Number.isFinite(kept.to.y) && kept.from.el === 'done',
      `deleting 'orders' keeps the edge, its end now a free point (to ${JSON.stringify(kept?.to)})`)
    ok(isDeepStrictEqual(gone, ['orders']), `nothing else was deleted (${JSON.stringify(gone)})`)
    ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
    await ctx.close()
  }

  // ─────────────────────────────────────────────── B. notes, and text is text
  if (section('B. notes, and text is text')) {
    const { ctx, p, requests, errors } = await fresh()
    const TYPED = 'Hello <img src=x onerror="window.__pwned=1"> <b>x</b>'
    // empty paper: a page point with nothing on it, under no floating chrome
    const empty = await p.evaluate(() => {
      const c = window.bento.canvas
      const v = c.viewBox()
      const r = c.root.getBoundingClientRect()
      for (let fy = 0.9; fy > 0.5; fy -= 0.04) for (let fx = 0.3; fx < 0.7; fx += 0.05) {
        const pt = { x: v.x + v.w * fx, y: v.y + v.h * fy }
        const near = [[0, 0], [-110, -110], [110, 110], [-110, 110], [110, -110]].some(([dx, dy]) => c.hit({ x: pt.x + dx, y: pt.y + dy }))
        const s = c.toScreen(pt)
        const top = document.elementFromPoint(r.left + s.x, r.top + s.y)
        if (!near && top && c.root.contains(top) && !top.closest('.d-foot, .d-props')) return { x: r.left + s.x, y: r.top + s.y }
      }
      return null
    })
    ok(!!empty, `there is empty paper on screen to double-click (${JSON.stringify(empty)})`)
    const before = await items(p)
    await p.mouse.dblclick(empty.x, empty.y)
    await p.waitForFunction(() => document.querySelector('textarea.d-edit'), null, { timeout: 3000 }).catch(() => {})
    const mid = await items(p)
    const note = mid.find((x) => !before.some((b) => b.id === x.id))
    ok(mid.length === before.length + 1 && note?.kind === 'sticky', `a double-click on empty paper makes a sticky note (${note?.kind})`)
    await p.keyboard.type(TYPED)
    await p.keyboard.press('Escape')
    await frames(p)
    const typed = await p.evaluate((id) => {
      const it = window.bento.store.page.shapes.find((x) => x.id === id)
      const n = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id)
      return {
        text: it?.text, shown: n?.textContent ?? '', editor: !!document.querySelector('textarea.d-edit'),
        img: document.querySelectorAll('.d-world img, .d-world image').length, b: document.querySelectorAll('.d-world b').length,
        pwned: window.__pwned,
      }
    }, note?.id)
    ok(typed.text === TYPED && !typed.editor, `the note's text is exactly what was typed (${JSON.stringify(typed.text)})`)
    ok(typed.img === 0 && typed.b === 0, `no img and no b element was made from it (img ${typed.img}, b ${typed.b})`)
    ok(typed.shown.includes('<img') && typed.shown.includes('<b>'), `the mounted node shows the literal characters (${JSON.stringify(typed.shown.slice(0, 60))})`)
    ok(typed.pwned === undefined, `nothing ran (window.__pwned is ${typed.pwned})`)

    const hostileId = 'a" onload="window.__pwned=3'
    const loaded = await p.evaluate((hostileId) => {
      const d = JSON.parse(window.bento.serialize())
      d.pages = [{
        id: 'p-1', name: 'Hostile', bg: 'red;background:url(https://example.invalid/x)',
        shapes: [
          { id: hostileId, kind: '"><script>window.__pwned=2<' + '/script>', x: 0, y: 0, w: 200, h: 120, text: 'still drawn',
            fill: 'url(javascript:alert(1))', stroke: '"/><script>window.__pwned=4<' + '/script>', color: 'red" onload="window.__pwned=5' },
          { id: 'plain', kind: 'rect', x: 300, y: 0, w: 120, h: 80, text: 'beside it' },
          { id: 'he', kind: 'edge', from: { el: hostileId }, to: { el: 'plain' }, text: '<script>window.__pwned=6<' + '/script>',
            stroke: 'url(https://example.invalid/s)', end: '"><script>window.__pwned=7<' + '/script>' },
        ],
      }]
      return window.bento.loadDoc(JSON.stringify(d))
    }, hostileId)
    await frames(p)
    await frames(p)
    const h = await p.evaluate((hostileId) => {
      const root = document.querySelector('.d-canvas')
      const node = [...root.querySelectorAll('.d-item')].find((x) => x.dataset.id === hostileId)
      const handlers = [...root.querySelectorAll('*')].filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name))).length
      const urls = [...root.querySelectorAll('*')].filter((e) => [...e.attributes].some((a) => /javascript:|https?:\/\/example/i.test(a.value) && a.name !== 'data-id' && a.name !== 'aria-label')).length
      return {
        mounted: root.querySelectorAll('.d-item').length, node: !!node, scripts: root.querySelectorAll('script').length,
        handlers, urls, pwned: window.__pwned, bg: getComputedStyle(root).backgroundImage.includes('example.invalid'),
        text: node?.textContent ?? '',
      }
    }, hostileId)
    ok(loaded === true && h.mounted === 3 && h.node && h.text.includes('still drawn'), `the hostile drawing loads and IS drawn (${h.mounted} nodes; hostile shape mounted: ${h.node})`)
    ok(h.scripts === 0 && h.handlers === 0, `no script element and no event-handler attribute inside the canvas (scripts ${h.scripts}, handlers ${h.handlers})`)
    ok(h.urls === 0 && !h.bg, `no url from the drawing reached a paint attribute or the paper (attributes ${h.urls}, paper ${h.bg})`)
    ok(h.pwned === undefined, `nothing ran (window.__pwned is ${h.pwned})`)
    ok(requests.length === 0, `still zero network requests (${JSON.stringify(requests.slice(0, 5))})`)
    ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
    await ctx.close()
  }

  // ───────────────────────────────────────────────────────────── C. keyboard
  if (section('C. keyboard')) {
    const { ctx, p, errors } = await fresh()
    await p.evaluate(() => window.bento.canvas.root.focus())
    await p.keyboard.press('Tab')
    await frames(p)
    const t = await p.evaluate(() => {
      const sel = [...window.bento.store.selection]
      const it = window.bento.store.page.shapes.find((x) => x.id === sel[0])
      return { sel, text: it?.text, kind: it?.kind, x: it?.x, y: it?.y, live: document.querySelector('.d-sr[aria-live]')?.textContent ?? '', depth: window.bento.store.undoDepth }
    })
    ok(t.sel.length === 1 && t.kind !== 'edge', `Tab selects exactly one shape (${JSON.stringify(t.sel)})`)
    ok(t.live.trim().length > 0 && t.live.includes(t.text), `the live region names it (${JSON.stringify(t.live)})`)
    await p.keyboard.press('ArrowRight')
    const n1 = await p.evaluate((id) => ({ x: window.bento.store.page.shapes.find((x) => x.id === id).x, depth: window.bento.store.undoDepth }), t.sel[0])
    ok(n1.x === t.x + 8 && n1.depth === t.depth + 1, `ArrowRight moves it by 8 in the model, one undo step (x ${t.x} → ${n1.x}; depth ${t.depth} → ${n1.depth})`)
    for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowRight')
    const n4 = await p.evaluate((id) => ({ x: window.bento.store.page.shapes.find((x) => x.id === id).x, depth: window.bento.store.undoDepth }), t.sel[0])
    ok(n4.x === t.x + 32 && n4.depth === t.depth + 1, `three more presses move it and still cost one step (x ${n4.x}; depth ${n4.depth})`)
    await p.keyboard.press('Meta+z')
    const back = await p.evaluate((id) => window.bento.store.page.shapes.find((x) => x.id === id).x, t.sel[0])
    ok(back === t.x, `one undo takes all four nudges back (x ${back})`)
    // the undo selected everything the step had moved (a frame carries what it
    // holds); go back to the one shape before editing its label
    await p.keyboard.press('Escape')
    await p.keyboard.press('Tab')
    await frames(p)
    await p.keyboard.press('Enter')
    const editor = await p.evaluate(() => { const ta = document.querySelector('textarea.d-edit'); return { there: !!ta, focused: document.activeElement === ta, value: ta?.value } })
    ok(editor.there && editor.focused && editor.value === t.text, `Enter opens the text editor on the label (${JSON.stringify(editor)})`)
    await p.keyboard.type('Typed by keyboard')
    await p.keyboard.press('Escape')
    await frames(p)
    const done = await p.evaluate((id) => ({
      text: window.bento.store.page.shapes.find((x) => x.id === id).text, editor: !!document.querySelector('textarea.d-edit'),
      shown: [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id)?.textContent ?? '',
      focus: document.activeElement === window.bento.canvas.root,
    }), t.sel[0])
    ok(done.text === 'Typed by keyboard' && !done.editor, `typing and Escape commit the text (${JSON.stringify(done.text)})`)
    ok(done.shown.replace(/\s+/g, '').includes('Typedbykeyboard') && done.focus, `the node shows it and focus is back on the canvas (${JSON.stringify(done.shown)}; focus ${done.focus})`)
    ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
    await ctx.close()
  }

  // ──────────────────────────────────────────────────────────────── D. pages
  if (section('D. pages')) {
    const { ctx, p, errors } = await fresh()
    const state = () => p.evaluate(() => ({
      pages: window.bento.doc.pages.map((x) => ({ id: x.id, n: x.shapes.length, texts: x.shapes.map((s) => s.text).filter(Boolean) })),
      open: window.bento.store.pageId, tabs: document.querySelectorAll('.d-pages .d-tab').length,
      mounted: document.querySelectorAll('.d-world .d-item').length,
    }))
    const s0 = await state()
    await p.click('button[aria-label="Add a page"]')
    await frames(p)
    const s1 = await state()
    ok(s1.pages.length === 2 && s1.tabs === 2, `"Add a page" makes a second page (${s1.pages.length} pages, ${s1.tabs} tabs)`)
    ok(s1.open === s1.pages[1].id && s1.pages[1].n === 0 && s1.mounted === 0, `the new page is open and empty (${s1.pages[1].n} items, ${s1.mounted} nodes)`)
    await p.evaluate(() => { window.bento.add('rect', 100, 100, 'B') })
    await frames(p)
    const s2 = await state()
    ok(s2.pages[1].n === 1 && s2.mounted === 1, `a shape drawn on it is on it (${s2.pages[1].n} item, ${s2.mounted} node)`)
    await p.evaluate(() => window.bento.canvas.root.focus())
    await p.keyboard.press('Meta+z')
    await p.keyboard.press('Meta+z')
    await frames(p)
    const s3 = await state()
    ok(s3.pages.length === 1 && s3.pages[0].id === s0.pages[0].id && s3.pages[0].n === s0.pages[0].n && s3.tabs === 1 && s3.mounted === s0.mounted,
      `two undos lead back to the one page, drawn again (${s3.pages.length} page, ${s3.mounted} nodes)`)
    await p.keyboard.press('Shift+Meta+z')
    await p.keyboard.press('Shift+Meta+z')
    await frames(p)
    const s4 = await state()
    ok(s4.pages.length === 2 && s4.pages[1].id === s1.pages[1].id && s4.tabs === 2, `two redos bring the page back (${s4.pages.length} pages)`)
    ok(s4.pages[1]?.n === 1 && s4.pages[1]?.texts[0] === 'B', `and its shape with it (${JSON.stringify(s4.pages[1])})`)
    ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
    await ctx.close()
  }

  // ────────────────────────────────────────────────── E. scale and culling
  if (section('E. scale and culling')) {
    const { ctx, p, errors } = await fresh()
    const loadMs = await p.evaluate(async () => {
      const d = JSON.parse(window.bento.serialize())
      const shapes = []
      const COLS = 100, N = 5000
      for (let i = 0; i < N; i++) shapes.push({ id: `s${i}`, kind: i % 3 ? 'rect' : 'ellipse', x: (i % COLS) * 200, y: Math.floor(i / COLS) * 200, w: 120, h: 80, text: `Shape ${i}` })
      // 2,000 edges between neighbours: to the right, and every other one down
      for (let i = 0, made = 0; made < 2000; i++) {
        if (i % COLS === COLS - 1) continue
        const to = made % 2 ? i + COLS : i + 1
        shapes.push({ id: `c${made}`, kind: 'edge', from: { el: `s${i}` }, to: { el: `s${to}` } })
        made++
      }
      d.pages = [{ id: 'p-1', name: 'Big', shapes }]
      const json = JSON.stringify(d)
      const t0 = performance.now()
      window.bento.loadDoc(json)
      const t1 = performance.now()
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
      return { call: t1 - t0, settled: performance.now() - t0 }
    })
    // loadDoc fits the page; go to zoom 1 at the top-left corner of the grid
    await p.evaluate(() => window.bento.canvas.setCamera({ x: -40, y: -40, z: 1 }))
    await frames(p)
    const mountedIds = () => p.evaluate(() => [...document.querySelectorAll('.d-world .d-item')].map((n) => n.dataset.id).sort())
    const st = await p.evaluate(() => window.bento.stats())
    const ids0 = await mountedIds()
    ok(st.items === 7000 && st.zoom === 1, `the drawing holds 5,000 shapes and 2,000 edges, seen at zoom 1 (${st.items} items, zoom ${st.zoom})`)
    ok(st.mounted > 20 && st.mounted < 800, `only what the camera sees is mounted: ${st.mounted} of ${st.items}`)
    ok(st.mounted === ids0.length, `stats().mounted is the number of nodes in the DOM (${st.mounted} and ${ids0.length})`)
    const c = await p.evaluate(() => { const r = window.bento.canvas.root.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })
    await p.mouse.move(c.x, c.y)
    const cam0 = await p.evaluate(() => window.bento.canvas.cam.x)
    await p.mouse.wheel(9000, 0)
    await p.waitForFunction((x0) => window.bento.canvas.cam.x > x0 + 8000, cam0, { timeout: 3000 }).catch(() => {})
    await frames(p)
    const ids1 = await mountedIds()
    const shared = ids1.filter((id) => ids0.includes(id)).length
    const cam1 = await p.evaluate(() => window.bento.canvas.cam.x)
    ok(cam1 - cam0 === 9000 && shared === 0 && ids1.length > 20, `a wheel pan far to the right mounts a different set (camera +${cam1 - cam0}; ${ids1.length} nodes, ${shared} shared with before)`)
    ok(ids1.length < 800 && ids1.length === (await p.evaluate(() => window.bento.stats().mounted)), `and it is still a small one (${ids1.length})`)
    await p.evaluate(() => window.bento.canvas.root.focus())
    await p.keyboard.press('1')
    await frames(p)
    const fit = await p.evaluate(() => {
      const cv = window.bento.canvas
      const b = cv.contentBounds(), v = cv.viewBox()
      return { inside: b.x >= v.x && b.y >= v.y && b.x + b.w <= v.x + v.w && b.y + b.h <= v.y + v.h, z: cv.cam.z, w: b.w, h: b.h, mounted: cv.stats().mounted }
    })
    ok(fit.inside && fit.z < 0.2, `"1" fits the whole ${Math.round(fit.w)} by ${Math.round(fit.h)} page in view (zoom ${fit.z.toFixed(3)}; ${fit.mounted} mounted)`)

    // report only: one pan to the next frame, and one step of a 100-shape drag
    await p.evaluate(() => window.bento.canvas.setCamera({ x: -40, y: -40, z: 1 }))
    await frames(p)
    const panMs = await p.evaluate(async () => {
      const root = window.bento.canvas.root
      const r = root.getBoundingClientRect()
      const t0 = performance.now()
      root.dispatchEvent(new WheelEvent('wheel', { deltaX: 1200, deltaY: 600, clientX: r.left + 400, clientY: r.top + 300, bubbles: true, cancelable: true }))
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res())))
      return performance.now() - t0
    })
    await p.evaluate(() => window.bento.canvas.setCamera({ x: -40, y: -40, z: 1 }))
    await frames(p)
    await p.evaluate(() => window.bento.select(Array.from({ length: 100 }, (_, i) => `s${200 + i}`)))
    await frames(p)
    // the third row: the first sits under the floating selection toolbar
    const grab = await midOf(p, 's202')
    await p.mouse.move(grab.x, grab.y)
    await p.mouse.down()
    await p.mouse.move(grab.x + 24, grab.y + 16)
    const stepMs = await p.evaluate(async ({ x, y }) => {
      const root = window.bento.canvas.root
      const t0 = performance.now()
      root.dispatchEvent(new PointerEvent('pointermove', { clientX: x + 48, clientY: y + 32, bubbles: true, pointerId: 1, buttons: 1 }))
      const t1 = performance.now()
      await new Promise((res) => requestAnimationFrame(() => res()))
      return { handler: t1 - t0, frame: performance.now() - t0 }
    }, grab)
    await p.mouse.up()
    await frames(p)
    const dragged = await p.evaluate(() => {
      const sh = window.bento.store.page.shapes
      return { first: sh.find((x) => x.id === 's200').x, last: sh.find((x) => x.id === 's299').x, other: sh.find((x) => x.id === 's0').x, depth: window.bento.store.undoDepth }
    })
    ok(dragged.first === 48 && dragged.last === 99 * 200 + 48 && dragged.other === 0 && dragged.depth === 1,
      `a drag of 100 selected shapes moves all of them, on screen or not, as one undo step (${JSON.stringify(dragged)})`)
    ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
    console.log(`  time  loadDoc of 7,000 items: ${loadMs.call.toFixed(1)} ms for the call, ${loadMs.settled.toFixed(1)} ms until two frames later (report only)`)
    console.log(`  time  one wheel pan at zoom 1, to the frame after the cull: ${panMs.toFixed(1)} ms (report only)`)
    console.log(`  time  one pointer-move step of a 100-shape drag: ${stepMs.handler.toFixed(1)} ms in the handler, ${stepMs.frame.toFixed(1)} ms to the next frame (report only)`)
    await ctx.close()
  }

  // ───────────────────────────────────────────────────────────── F. password
  if (section('F. password')) {
    const PASSWORD = 'correct horse 42'
    const { ctx, p, errors } = await fresh()
    const docId = await p.evaluate(() => window.bento.doc.docId)
    const plain = await p.evaluate(() => window.bento.file())
    await p.click('button.bkm-trigger[aria-label="More"]')
    await p.getByRole('menuitem', { name: 'Protect with a password…' }).click()
    await p.fill('input[aria-label="New password"]', PASSWORD)
    await p.fill('input[aria-label="Repeat the password"]', PASSWORD)
    await p.getByRole('button', { name: 'Set password' }).click()
    await p.waitForFunction(() => !document.querySelector('[role="dialog"]'), null, { timeout: 3000 }).catch(() => {})
    const html = await p.evaluate(() => window.bento.file())
    // every label and the title, less any words the empty shell itself carries
    // (its licence notice shares a phrase with one of the starter's notes)
    const shellText = readFileSync(fileURLToPath(SHELL_URL), 'utf8')
    const words = await p.evaluate(() => [window.bento.doc.title, ...window.bento.doc.pages.flatMap((pg) => pg.shapes.map((x) => x.text))].filter((x) => x && x.length > 3))
    const LEAKS = [...words, ...words.map((w) => w.slice(0, 24))].filter((w) => !shellText.includes(w))
    const leaked = LEAKS.filter((s) => html.includes(s))
    ok(LEAKS.length >= 20 && LEAKS.includes('Validate cart') && LEAKS.every((s) => plain.includes(s)), `control: the unprotected file does hold the drawing's words in plain text (${LEAKS.length} phrases)`)
    ok(leaked.length === 0 && !html.includes(docId), `the protected file holds none of the drawing's words, nor its docId (found ${JSON.stringify(leaked)})`)
    let env = null
    try { env = JSON.parse(blockOf(html)) } catch { /* reported by the check */ }
    ok(env?.format === 'bento/enc', `its #bento-doc block is a bento/enc envelope (format ${JSON.stringify(env?.format)}; keys ${JSON.stringify(env && Object.keys(env))})`)
    const file = join(dir, 'protected.bento.html')
    writeFileSync(file, html)
    const g = gate(file)
    ok(g.code === 0, `the splice-contract gate passes on the protected file (exit ${g.code} ${g.out})`)
    await ctx.close()

    const b = await fresh(pathToFileURL(file).href)
    const locked = await b.p.evaluate(() => ({ locked: window.bento.locked, doc: window.bento.doc === undefined, items: document.querySelectorAll('.d-item').length, input: !!document.querySelector('input[type="password"]') }))
    ok(locked.locked === true && locked.doc && locked.items === 0 && locked.input, `opening it shows the gate and no drawing (${JSON.stringify(locked)})`)
    if (!locked.input) throw new Error('the protected file did not open at its password gate')
    await b.p.fill('input[type="password"]', 'not the password')
    await b.p.keyboard.press('Enter')
    await b.p.waitForFunction(() => document.querySelector('.d-err')?.textContent, null, { timeout: 10000 }).catch(() => {})
    const wrong = await b.p.evaluate(() => ({ err: document.querySelector('.d-err')?.textContent ?? '', locked: window.bento.locked, doc: window.bento.doc === undefined, items: document.querySelectorAll('.d-item').length }))
    ok(wrong.err.length > 0 && wrong.locked === true && wrong.doc && wrong.items === 0, `a wrong password says so and stays locked (${JSON.stringify(wrong)})`)
    await b.p.fill('input[type="password"]', PASSWORD)
    await b.p.keyboard.press('Enter')
    await b.p.waitForFunction(() => window.bento?.doc, null, { timeout: 10000 }).catch(() => {})
    await frames(b.p)
    const opened = await b.p.evaluate(() => ({ docId: window.bento.doc?.docId, items: document.querySelectorAll('.d-world .d-item').length, text: window.bento.describe?.() ?? '' }))
    ok(opened.docId === docId && opened.items === 21 && opened.text.includes('Validate cart'), `the right password opens the same drawing (docId match ${opened.docId === docId}; ${opened.items} nodes)`)
    const again = await b.p.evaluate(() => window.bento.file?.())
    let env2 = null
    try { env2 = JSON.parse(blockOf(again)) } catch { /* reported by the check */ }
    ok(env2?.format === 'bento/enc' && !LEAKS.some((s) => again.includes(s)), `a file saved from that session is still encrypted (format ${JSON.stringify(env2?.format)})`)
    ok(errors.length === 0 && b.errors.length === 0 && b.requests.length === 0, `no page error, no request (${JSON.stringify([...errors, ...b.errors])}; ${JSON.stringify(b.requests)})`)
    await b.ctx.close()
  }

  // ───────────────────────────────────────────── G. refusals (the load contract)
  if (section('G. refusals')) {
    const shell = readFileSync(fileURLToPath(SHELL_URL), 'utf8')
    const EMPTY = '<script type="application/bento+json" id="bento-doc"><' + '/script>'
    ok(shell.split(EMPTY).length === 2, 'the build ships exactly one, empty, #bento-doc block')
    const withBlock = (name, text) => {
      const file = join(dir, name)
      writeFileSync(file, shell.replace(EMPTY, () => EMPTY.replace('><', '>' + text.replace(/</g, '\\u003c') + '<')))
      return pathToFileURL(file).href
    }
    const starter = await (async () => { const a = await fresh(); const d = await a.p.evaluate(() => JSON.parse(window.bento.serialize())); await a.ctx.close(); return d })()
    const cases = [
      ['another app\'s document', withBlock('slides.bento.html', JSON.stringify({ format: 'bento/slides', version: 1, docId: 'x', title: 'A deck', slides: [{ id: 's1', elements: [] }] }))],
      ['unreadable JSON', withBlock('broken.bento.html', '{not json')],
    ]
    for (const [name, url] of cases) {
      const r = await fresh(url)
      const s = await r.p.evaluate(() => ({
        card: document.querySelector('.d-card h1')?.textContent ?? '', refused: window.bento.refused, doc: window.bento.doc,
        canvas: document.querySelectorAll('.d-canvas, .d-item').length, hasDoc: 'doc' in window.bento, save: typeof window.bento.save,
      }))
      ok(/could not be opened/.test(s.card), `${name}: the "could not be opened" card is shown (${JSON.stringify(s.card)})`)
      ok(s.refused === true && s.doc === undefined && !s.hasDoc && s.save === 'undefined', `${name}: window.bento says refused and offers no drawing and no save (${JSON.stringify(s)})`)
      ok(s.canvas === 0 && r.errors.length === 0, `${name}: no canvas is mounted, no page error (${s.canvas}; ${JSON.stringify(r.errors)})`)
      await r.ctx.close()
    }
    const r = await fresh(withBlock('newer.bento.html', JSON.stringify({ ...starter, version: 99 })))
    const v = await r.p.evaluate(() => ({
      doc: !!window.bento.doc, version: window.bento.doc?.version, ro: window.bento.store?.readOnly, items: document.querySelectorAll('.d-world .d-item').length,
      save: [...document.querySelectorAll('.d-bar button')].filter((b) => b.textContent.trim() === 'Save' || /^Save/.test(b.title)).length,
      buttons: document.querySelectorAll('.d-bar button').length, status: document.querySelector('.d-status')?.textContent ?? '',
    }))
    ok(v.doc && v.version === 99 && v.ro === true && v.items === 21, `a version-99 drawing opens, read-only, and is drawn (${JSON.stringify({ version: v.version, ro: v.ro, items: v.items })})`)
    ok(v.save === 0 && v.buttons > 0, `the Save button is absent (${v.save} of ${v.buttons} bar buttons)`)
    ok(/newer/.test(v.status), `the status says it was made by a newer version (${JSON.stringify(v.status)})`)
    const m0 = await items(r.p)
    const r0 = await rectOf(r.p, 'pay')
    const at = await midOf(r.p, 'pay')
    await drag(r.p, at, { x: at.x + 80, y: at.y + 40 })
    const m1 = await items(r.p)
    const r1 = await rectOf(r.p, 'pay')
    ok(isDeepStrictEqual(m0, m1) && isDeepStrictEqual(r0, r1), `a drag changes neither the model nor the node (${JSON.stringify(r0)} → ${JSON.stringify(r1)})`)
    ok(r.errors.length === 0, `no page error (${JSON.stringify(r.errors)})`)
    await r.ctx.close()
  }

  // ─────────────────────────────────────────────── H. accessibility surface
  if (section('H. accessibility surface')) {
    const { ctx, p, errors } = await fresh()
    const shapes = (await items(p)).filter((x) => x.kind !== 'edge')
    await p.click('button[aria-label^="Outline"]')
    await p.waitForFunction(() => document.querySelectorAll('.d-outline .d-row').length > 0, null, { timeout: 3000 }).catch(() => {})
    const rows = await p.evaluate(() => [...document.querySelectorAll('.d-outline .d-row')].map((r) => r.textContent))
    // OPEN: the brief for this rig said 15 rows; the starter has 14 shapes (a
    // frame, eight flowchart shapes, four notes, one free text) and 7 edges.
    ok(rows.length === shapes.length && rows.length === 14, `the outline lists one row per shape on the page (${rows.length} rows, ${shapes.length} shapes)`)
    const idx = rows.findIndex((t) => t.startsWith('Charge card'))
    ok(idx >= 0 && /connects to/.test(rows[idx]), `a row says what its shape connects to (${JSON.stringify(rows[idx])})`)
    await p.locator('.d-outline .d-row').nth(idx).click()
    await frames(p)
    const sel = await p.evaluate(() => ({ sel: [...window.bento.store.selection], on: document.querySelectorAll('.d-outline .d-row.on').length, outline: document.querySelectorAll('.d-overlay .d-sel').length }))
    ok(isDeepStrictEqual(sel.sel, ['pay']) && sel.outline === 1, `clicking a row selects that shape (${JSON.stringify(sel)})`)
    const unnamed = () => p.evaluate(() => {
      const all = [...document.querySelectorAll('.d-btn, .d-swatch')]
      const bad = all.filter((b) => !((b.getAttribute('aria-label') || '').trim() || (b.getAttribute('title') || '').trim() || (b.textContent || '').trim()))
      return { n: all.length, swatches: document.querySelectorAll('.d-swatch').length, bad: bad.map((b) => b.outerHTML.slice(0, 120)) }
    })
    const withShape = await unnamed()
    ok(withShape.swatches > 5 && withShape.bad.length === 0, `with a shape selected, all ${withShape.n} buttons and swatches (${withShape.swatches} swatches) have a name (${JSON.stringify(withShape.bad)})`)
    await p.evaluate(() => window.bento.select(['e3']))
    await frames(p)
    const withEdge = await unnamed()
    ok(withEdge.swatches > 3 && withEdge.bad.length === 0, `with a connector selected, all ${withEdge.n} have a name (${JSON.stringify(withEdge.bad)})`)
    ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
    await ctx.close()
  }

  // ────────────────────────────────────────────────────────────── I. import
  if (section('I. import')) {
    const { ctx, p, requests, errors } = await fresh()
    const doc = () => p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); delete d.modified; return d })
    const choose = async (name, text) => {
      await p.getByRole('button', { name: 'More', exact: true }).click()
      const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.locator('.bkm-item', { hasText: 'Import from draw.io…' }).click()])
      await chooser.setFiles({ name, mimeType: 'application/xml', buffer: Buffer.from(text) })
    }
    const before = await doc()
    const cell = (id, style, value, x) => `<mxCell id="${id}" value="${value}" style="${style}" vertex="1" parent="1"><mxGeometry x="${x}" y="0" width="120" height="60" as="geometry"/></mxCell>`
    const IMG = '&lt;img src=https://example.test/a.png onerror=window.__pwned=1&gt;'
    const xml = `<mxfile><diagram name="Imported"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>`
      + cell('a', 'html=1;', `One${IMG}`, 0) + cell('b', '', IMG, 300) + cell('c', `shape=${IMG};`, 'Three', 600)
      + cell('d', 'shape=image;image=https://example.test/b.png;', 'Four', 900)
      + '<mxCell id="e" edge="1" parent="1" source="a" target="b" style=""><mxGeometry relative="1" as="geometry"/></mxCell>'
      + '</root></mxGraphModel></diagram></mxfile>'
    const imgs0 = await p.evaluate(() => document.querySelectorAll('img').length)
    await choose('x.drawio', xml)
    await p.waitForSelector('.bkd-card .d-lost')
    await frames(p)
    const after = await doc()
    const got = await p.evaluate(() => ({
      name: window.bento.store.page.name, texts: window.bento.store.page.shapes.map((s) => s.text).filter(Boolean),
      mounted: document.querySelectorAll('.d-world .d-item').length, imgs: document.querySelectorAll('img').length,
      pwned: window.__pwned ?? null, lost: [...document.querySelectorAll('.d-lost li')].map((n) => n.textContent),
    }))
    ok(after.pages.length === before.pages.length + 1 && isDeepStrictEqual(after.pages[0], before.pages[0]) && after.docId === before.docId,
      `the import adds a page and leaves the page that was there, and the docId, alone (${after.pages.length} pages)`)
    ok(got.name === 'Imported' && got.mounted === 5 && got.texts.includes('One') && got.texts.some((x) => x.startsWith('<img')),
      `the new page is open with its five items drawn; a label that was markup is text (${JSON.stringify(got.texts)}; ${got.mounted} nodes)`)
    ok(got.imgs === imgs0 && got.pwned === null && requests.length === 0,
      `nothing in it became an element, ran, or was asked for (img ${imgs0} → ${got.imgs}, __pwned ${got.pwned}, requests ${JSON.stringify(requests)})`)
    ok(got.lost.some((x) => x.includes('<img src=')) && got.lost.some((x) => /picture/.test(x)),
      `what was lost is listed, a hostile shape name as text (${JSON.stringify(got.lost)})`)
    await p.locator('.bkd-card button', { hasText: 'Done' }).click()
    await p.evaluate(() => window.bento.canvas.root.focus())
    await p.keyboard.press('ControlOrMeta+z')
    await frames(p)
    ok(isDeepStrictEqual((await doc()).pages, before.pages), 'one undo takes the whole import back')
    await choose('bad.drawio', xml.slice(0, 300))
    const said = await p.waitForFunction(() => /damaged/.test(document.body.innerText), null, { timeout: 5000 }).then(() => true, () => false)
    ok(said && isDeepStrictEqual((await doc()).pages, before.pages), 'a damaged file is refused, in words, and changes nothing')
    const refusedAs = async (name, text, words) => {
      // an earlier refusal may still be on screen
      await p.waitForFunction((w) => !document.body.innerText.includes(w), words, { timeout: 15000 })
      await choose(name, text)
      const said = await p.waitForFunction((w) => document.body.innerText.includes(w), words, { timeout: 15000 }).then(() => true, () => false)
      return said && isDeepStrictEqual((await doc()).pages, before.pages)
    }
    ok(await refusedAs('x.drawio', `<!DOCTYPE mxfile SYSTEM "https://example.test/d.dtd" [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;"><!ENTITY x SYSTEM "https://example.test/x">]>${xml.replace('Three', '&b;&x;')}`, 'damaged'),
      'a file with its own entities (one of them an address) is refused and changes nothing')

    // every place the format keeps an address, drawn on screen
    const A = 'https://example.test/'
    await choose('urls.drawio', '<?xml-stylesheet href="https://example.test/pi.css"?><!DOCTYPE mxfile SYSTEM "https://example.test/ext.dtd">'
      + `<mxfile><diagram name="Addresses"><mxGraphModel background="url(${A}bg)" backgroundImage="{&quot;src&quot;:&quot;${A}bi.png&quot;}"><root><mxCell id="0"/><mxCell id="1" parent="0"/>`
      + cell('a', `fillColor=url(${A}f);strokeColor=url(${A}s);fontColor=url(${A}c);fontSource=${A}font`, 'A', 0)
      + cell('b', `html=1;shape=image;image=${A}i.png;link=${A}l`, `&lt;a href=javascript:window.__pwned=2&gt;B&lt;/a&gt;&lt;img src=${A}v&gt;&lt;iframe src=${A}n&gt;&lt;/iframe&gt;&lt;link rel=stylesheet href=${A}k&gt;&lt;style&gt;@import '${A}y'&lt;/style&gt;`, 300)
      + `<mxCell id="e" edge="1" parent="1" source="a" target="b" style="strokeColor=url(${A}g);link=${A}h"><mxGeometry relative="1" as="geometry"/></mxCell>`
      + '</root></mxGraphModel></diagram></mxfile>')
    await p.waitForFunction(() => window.bento.store.page.name === 'Addresses', null, { timeout: 5000 })
    await frames(p)
    await p.waitForTimeout(300)
    const urls = await p.evaluate(() => ({
      drawn: document.querySelectorAll('.d-world .d-item').length, pwned: window.__pwned ?? null,
      html: document.querySelector('.d-world').innerHTML, page: JSON.stringify(window.bento.store.page),
    }))
    ok(urls.drawn === 3 && urls.pwned === null && !/example\.test|javascript:/.test(urls.html + urls.page) && requests.length === 0,
      `a file full of links and picture addresses is drawn with none of them, and asks for nothing (${urls.drawn} drawn, requests ${JSON.stringify(requests)})`)
    await p.locator('.bkd-card button', { hasText: 'Done' }).click()
    await p.evaluate(() => window.bento.canvas.root.focus())
    await p.keyboard.press('ControlOrMeta+z')
    await frames(p)

    // 1 GB of spaces in about 1 MB. Counts what this browser's own decompressor
    // takes in: each byte of that is at most 1,032 bytes built in memory.
    const block = deflateRawSync(Buffer.alloc(1 << 20, 0x20), { finishFlush: constants.Z_FULL_FLUSH })
    const bomb = Buffer.concat([...Array(1024).fill(block), deflateRawSync(Buffer.alloc(0))])
    await p.evaluate(() => {
      const Real = window.DecompressionStream
      const seen = window.__inflate = { fed: 0, most: 0, made: 0 }
      window.DecompressionStream = function (how) {
        const real = new Real(how)
        const w = real.writable.getWriter(), r = real.readable.getReader()
        return {
          writable: new WritableStream({
            write(c) { seen.fed += c.length; seen.most = Math.max(seen.most, c.length); return w.write(c) },
            close: () => w.close(), abort: (why) => w.abort(why),
          }),
          readable: new ReadableStream({
            async pull(c) { const { done, value } = await r.read(); if (done) c.close(); else { seen.made += value.length; c.enqueue(value) } },
            cancel: (why) => r.cancel(why),
          }, { highWaterMark: 0 }),
        }
      }
    })
    const large = await refusedAs('bomb.drawio', `<mxfile><diagram>${bomb.toString('base64')}</diagram></mxfile>`, 'too large')
    const seen = await p.evaluate(() => window.__inflate)
    const MB = 1024 * 1024
    ok(large && seen.made > 64 * MB && seen.made < 72 * MB, `a body that would inflate to 1 GB is refused, and stopped at 64 MB (${(seen.made / MB).toFixed(1)} MB came out)`)
    ok(seen.most === 4096 && seen.fed < bomb.length / 4, `the decompressor was fed a little at a time (${seen.fed} of ${bomb.length} bytes, at most ${seen.most} at once)`)
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()
  }

  // ─────────────────────────────────────────── J. turning, waypoints, touch
  const J = section('J. turning, waypoints, touch')
  // one rectangle, a second one, a frame and a connector, seen at zoom 1
  const board = async (p) => {
    await p.evaluate(() => {
      const d = JSON.parse(window.bento.serialize())
      d.pages = [{ id: 'p-1', name: 'J', shapes: [
        { id: 'r', kind: 'rect', x: 400, y: 300, w: 160, h: 80, text: 'turn me' },
        { id: 'q', kind: 'rect', x: 880, y: 440, w: 160, h: 80, text: 'other' },
        { id: 'f', kind: 'frame', x: 0, y: 700, w: 200, h: 80 },
        { id: 'k', kind: 'edge', from: { el: 'r', side: 'right' }, to: { el: 'q', side: 'left' }, route: 'straight' },
      ] }]
      window.bento.loadDoc(JSON.stringify(d))
    })
    await frames(p) // loadDoc fits the page a frame later
    await p.evaluate(() => { window.bento.canvas.setCamera({ x: 0, y: 0, z: 1 }); window.bento.canvas.root.focus() })
    await frames(p)
  }
  const depth = (p) => p.evaluate(() => window.bento.store.undoDepth)
  const pick = async (p, ids) => { await p.evaluate((ids) => { window.bento.select(ids); window.bento.canvas.root.focus() }, ids); await frames(p) }
  /** The middle of the first overlay handle matching `sel`, in viewport pixels. */
  const handle = (p, sel, n = 0) => p.evaluate(([sel, n]) => {
    const h = document.querySelectorAll(`.d-overlay ${sel}`)[n]
    if (!h) return null
    const r = h.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  }, [sel, n])
  const undo = async (p) => { await p.keyboard.press('ControlOrMeta+z'); await frames(p) }
  if (J) {
    const { ctx, p, errors } = await fresh()
    await board(p)
    await pick(p, ['r'])
    const r0 = await rectOf(p, 'r')
    const mid = await midOf(p, 'r')
    const c = { x: r0.x + r0.w / 2, y: r0.y + r0.h / 2 }
    const d0 = await depth(p)
    await drag(p, await handle(p, '.d-h-rotate'), { x: c.x + 150, y: c.y })
    const r1 = await rectOf(p, 'r')
    const turned = await item(p, 'r')
    ok(turned.rot === 90 && near(r1.w, r0.h) && near(r1.h, r0.w) && near(r1.x + r1.w / 2, c.x), `the handle turns a shape about its middle, on screen too (rot ${turned.rot}; ${r0.w}×${r0.h} → ${r1.w}×${r1.h})`)
    ok(await depth(p) === d0 + 1, `as one undo step (${d0} → ${await depth(p)})`)

    // the east handle of a shape turned 90° points down the screen
    const east = await p.evaluate(() => {
      const c = window.bento.canvas, box = c.root.getBoundingClientRect()
      const s = window.bento.store.page.shapes.find((x) => x.id === 'r')
      const q = c.toScreen({ x: s.x + s.w / 2, y: s.y + s.h / 2 + s.w / 2 })
      return { x: box.left + q.x, y: box.top + q.y }
    })
    await drag(p, east, { x: east.x, y: east.y + 40 })
    const r2 = await rectOf(p, 'r')
    const sized = await item(p, 'r')
    ok(near(sized.w, 200) && near(sized.h, 80) && sized.rot === 90 && near(r2.y, r1.y) && near(r2.h, r1.h + 40),
      `a turned shape is sized along its own side, and its far side stays put (w ${sized.w}, top ${r1.y} → ${r2.y})`)
    await undo(p)
    await undo(p)
    const back = await item(p, 'r')
    ok(back.rot === undefined && isDeepStrictEqual(await rectOf(p, 'r'), r0), `two undos take the size and the turn back, and upright is not written (${JSON.stringify(back.rot)})`)

    await pick(p, ['r'])
    const grip = await handle(p, '.d-h-rotate')
    await p.mouse.move(grip.x, grip.y)
    await p.mouse.down()
    await p.mouse.move(c.x + 100, c.y + 20, { steps: 4 })
    const during = (await item(p, 'r')).rot
    await p.keyboard.press('Escape')
    await p.mouse.up()
    await frames(p)
    ok(during > 0 && (await item(p, 'r')).rot === undefined && await depth(p) === d0, `Escape during a turn puts it back and records nothing (was ${during}°)`)

    await pick(p, ['r', 'f'])
    await p.keyboard.press('.')
    await p.keyboard.press('.')
    await p.keyboard.press('<')
    await frames(p)
    ok((await item(p, 'r')).rot === 29 && (await item(p, 'f')).rot === undefined && await depth(p) === d0 + 1,
      `. turns by 15° and < back by 1°, joined into one step; a frame is not turned (${(await item(p, 'r')).rot}°)`)
    await undo(p)
    ok((await item(p, 'r')).rot === undefined && !!mid, 'one undo takes the keyboard turns back')

    // ── the toolbar buttons, by keyboard
    const toolbar = async (label) => {
      const b = p.locator('.d-props').getByRole('button', { name: label, exact: true })
      const n = await b.count()
      return { b, n, title: n ? await b.getAttribute('title') : null }
    }
    const inCanvas = () => p.evaluate(() => document.activeElement === window.bento.canvas.root)
    await pick(p, ['r'])
    const TURN = 'Turn 15° (. and , turn it back)'
    const turnBtn = await toolbar(TURN)
    const t0 = await depth(p)
    if (turnBtn.n) { await turnBtn.b.focus(); await p.keyboard.press('Enter') }
    await frames(p)
    const once = (await item(p, 'r')).rot
    const kept = await inCanvas()
    await p.keyboard.press(',')
    await frames(p)
    ok(turnBtn.n === 1 && turnBtn.title === TURN && once === 15 && kept, `the turn button is named, Enter on it turns 15°, and the keys still reach the canvas (${JSON.stringify([turnBtn.n, turnBtn.title, once, kept])})`)
    ok((await item(p, 'r')).rot === undefined, 'so the , key turns it straight back')
    while (await depth(p) > t0) await undo(p)
    await pick(p, ['f'])
    ok((await toolbar(TURN)).n === 0, 'a frame is not offered the turn button')
    await pick(p, ['k'])
    const ADD = 'Add a waypoint (Shift+W)'
    const addBtn = await toolbar(ADD)
    if (addBtn.n) { await addBtn.b.focus(); await p.keyboard.press('Space') }
    await frames(p)
    const made = (await item(p, 'k')).pts
    const there = await inCanvas()
    await p.keyboard.press('ArrowDown')
    await frames(p)
    const nudged = (await item(p, 'k')).pts
    ok(addBtn.n === 1 && addBtn.title === ADD && made?.length === 2 && there && nudged?.[1] === made[1] + 8,
      `the waypoint button is named, Space on it adds one, and the arrow keys move it (${JSON.stringify([addBtn.title, made, there, nudged])})`)
    while (await depth(p) > t0) await undo(p)
    await p.keyboard.press('Escape')

    // ── waypoints
    await pick(p, ['k'])
    const k0 = await item(p, 'k')
    const rk0 = await rectOf(p, 'k')
    const add = await handle(p, '.d-h-add')
    const d1 = await depth(p)
    await drag(p, add, { x: add.x, y: add.y + 160 })
    const k1 = await item(p, 'k')
    const rk1 = await rectOf(p, 'k')
    ok(k1.pts?.length === 2 && rk1.h > rk0.h + 60 && await depth(p) === d1 + 1,
      `dragging the middle of a connector makes a waypoint and bends the line on screen, one step (${JSON.stringify(k1.pts)}; height ${rk0.h} → ${rk1.h})`)
    const way = await handle(p, '.d-h-way')
    await drag(p, way, { x: way.x + 80, y: way.y - 40 })
    const k2 = await item(p, 'k')
    ok(k2.pts.length === 2 && k2.pts[0] === k1.pts[0] + 80 && k2.pts[1] === k1.pts[1] - 40 && await depth(p) === d1 + 2, `dragging the waypoint moves it, one step (${JSON.stringify(k2.pts)})`)
    const way2 = await handle(p, '.d-h-way')
    await p.mouse.move(way2.x, way2.y)
    await p.mouse.down()
    await p.mouse.move(way2.x + 90, way2.y + 50, { steps: 4 })
    const moved = (await item(p, 'k')).pts
    await p.keyboard.press('Escape')
    await p.mouse.up()
    await frames(p)
    ok(!isDeepStrictEqual(moved, k2.pts) && isDeepStrictEqual(await item(p, 'k'), k2) && await depth(p) === d1 + 2, 'Escape during a waypoint drag puts it back')
    const way3 = await handle(p, '.d-h-way')
    await p.mouse.dblclick(way3.x, way3.y)
    await frames(p)
    ok((await item(p, 'k')).pts === undefined && !(await p.$('textarea.d-edit')) && await depth(p) === d1 + 3, 'a double-click on a waypoint removes it, one step')
    await undo(p)
    await undo(p)
    await undo(p)
    ok(isDeepStrictEqual(await item(p, 'k'), k0), 'three undos bring the straight connector back')

    // ── waypoints by keyboard
    await pick(p, ['r'])
    const d2 = await depth(p)
    await p.keyboard.press('e')
    const sel = await p.evaluate(() => [...window.bento.store.selection])
    await p.keyboard.press('Shift+W')
    const live = await p.evaluate(() => document.querySelector('.d-sr[aria-live]').textContent)
    const a0 = (await item(p, 'k')).pts
    for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowDown')
    await frames(p)
    const a1 = (await item(p, 'k')).pts
    ok(isDeepStrictEqual(sel, ['k']) && a0?.length === 2 && /1 of 1/.test(live), `E reaches the shape's connector, Shift+W adds a waypoint and says so (${JSON.stringify(sel)}, ${JSON.stringify(live)})`)
    ok(a1[0] === a0[0] && a1[1] === a0[1] + 24 && await depth(p) === d2 + 2, `three arrow presses move the waypoint 24 down, one step (${JSON.stringify(a0)} → ${JSON.stringify(a1)})`)
    await undo(p)
    const undone = (await item(p, 'k')).pts
    await p.keyboard.press('Escape') // lets go of the waypoint, not the connector
    const still = await p.evaluate(() => [...window.bento.store.selection])
    await p.keyboard.press('w')
    await p.keyboard.press('Delete')
    await frames(p)
    ok(isDeepStrictEqual(undone, a0) && isDeepStrictEqual(still, ['k']) && !!(await item(p, 'k')) && (await item(p, 'k')).pts === undefined, `one undo takes the arrows back; W then Delete removes the waypoint, not the connector (${JSON.stringify([undone, await item(p, 'k')])})`)
    ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
    await ctx.close()
  }
  if (J) {
    // In Chromium, real touches through the browser's own input path. No
    // multi-touch input reaches Playwright's WebKit: there, the finger gestures
    // are synthetic pointer events, which prove this app's code in that engine
    // and NOT WebKit's touch handling (its own pan and pinch, touch-action,
    // pointercancel, capture). Only the single tap is real there.
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 }, hasTouch: true })
    const errors = []
    await ctx.route(/^https?:/, (r) => r.abort())
    await ctx.routeWebSocket(/.*/, (ws) => ws.close())
    const p = await ctx.newPage()
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(SHELL_URL)
    await p.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
    await board(p)
    const cdp = WEBKIT ? null : await ctx.newCDPSession(p)
    let down = []
    const touch = async (type, pts) => {
      if (cdp) await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((q, id) => ({ x: q.x, y: q.y, id })) })
      else {
        // which fingers went down, moved or lifted, as the browser would say it
        const send = (kind, id, q) => p.evaluate(([kind, id, q]) => {
          window.bento.canvas.root.dispatchEvent(new PointerEvent(kind, {
            pointerId: 100 + id, pointerType: 'touch', isPrimary: id === 0, clientX: q.x, clientY: q.y, button: kind === 'pointermove' ? -1 : 0, bubbles: true, cancelable: true,
          }))
        }, [kind, id, q])
        for (let id = 0; id < Math.max(down.length, pts.length); id++) {
          if (!pts[id]) await send('pointerup', id, down[id])
          else await send(down[id] ? 'pointermove' : 'pointerdown', id, pts[id])
        }
        down = pts
      }
      await frames(p)
    }
    const doc = () => p.evaluate(() => JSON.stringify(window.bento.store.page))
    const cam = () => p.evaluate(() => ({ ...window.bento.canvas.cam }))
    const pageAt = (q) => p.evaluate((q) => window.bento.canvas.toPage(q.x, q.y), q)
    const r = await rectOf(p, 'r')
    const m = { x: r.x + r.w / 2, y: r.y + r.h / 2 }
    const before = await doc()
    const d0 = await depth(p)

    // a finger starts to move a shape, and then a second one lands
    await touch('touchStart', [m])
    await touch('touchMove', [{ x: m.x + 40, y: m.y + 40 }])
    const mid = await doc()
    const A = { x: m.x + 40, y: m.y + 40 }, B = { x: m.x + 140, y: m.y + 40 }
    await touch('touchStart', [A, B])
    const held = await doc()
    const under = await pageAt({ x: (A.x + B.x) / 2, y: A.y })
    const A2 = { x: A.x - 20, y: A.y + 30 }, B2 = { x: A.x + 180, y: A.y + 30 }
    await touch('touchMove', [{ x: A.x - 10, y: A.y + 15 }, { x: A.x + 140, y: A.y + 15 }])
    await touch('touchMove', [A2, B2])
    const z1 = (await cam()).z
    const under1 = await pageAt({ x: (A2.x + B2.x) / 2, y: A2.y })
    ok(mid !== before && held === before, 'a second finger puts back what the first had started')
    ok(near(z1, 2, 0.05) && near(under1.x, under.x) && near(under1.y, under.y), `fingers twice as far apart zoom to twice the size, about the point between them (zoom ${z1.toFixed(2)}; ${JSON.stringify(under)} → ${JSON.stringify(under1)})`)
    await touch('touchEnd', [A2])
    const c1 = await cam()
    await touch('touchMove', [{ x: A2.x + 60, y: A2.y + 60 }])
    await touch('touchEnd', [])
    ok(isDeepStrictEqual(await cam(), c1) && await doc() === before && await depth(p) === d0, 'the finger left behind moves nothing; the drawing and its undo steps are as they were')

    await p.evaluate(() => { window.bento.canvas.setCamera({ x: 0, y: 0, z: 1 }); window.bento.canvas.setTool({ t: 'place', kind: 'rect' }) })
    await touch('touchStart', [{ x: 300, y: 600 }])
    await touch('touchStart', [{ x: 300, y: 600 }, { x: 400, y: 600 }])
    await touch('touchMove', [{ x: 320, y: 600 }, { x: 380, y: 600 }])
    await touch('touchEnd', [])
    ok(await doc() === before && await depth(p) === d0, 'a pinch with a shape tool chosen places nothing')
    await p.evaluate(() => window.bento.canvas.setCamera({ x: 0, y: 0, z: 1 }))
    await p.touchscreen.tap(300, 600)
    await frames(p)
    ok((await items(p)).length === 5 && await depth(p) === d0 + 1, 'a single tap still places it')
    await p.evaluate(() => { window.bento.canvas.root.focus() })
    await undo(p)

    await pick(p, ['r'])
    const grip = await handle(p, '.d-h-rotate')
    // a fingertip off the handle, where a mouse would miss
    await touch('touchStart', [{ x: grip.x + 12, y: grip.y }])
    const from = await p.evaluate((q) => { const b = window.bento.canvas.toPage(q.x, q.y); const s = window.bento.store.page.shapes.find((x) => x.id === 'r'); return Math.atan2(b.y - s.y - s.h / 2, b.x - s.x - s.w / 2) }, { x: grip.x + 12, y: grip.y })
    const to = { x: grip.x + 80, y: grip.y + 40 }
    const want = Math.round(((Math.atan2(to.y - m.y, to.x - m.x) - from) * 180) / Math.PI)
    await touch('touchMove', [to])
    await touch('touchEnd', [])
    ok((await item(p, 'r')).rot === want && want > 10 && await depth(p) === d0 + 1, `a finger turns a shape from near its handle, one step (${(await item(p, 'r')).rot}°, want ${want}°)`)
    await undo(p)

    await pick(p, ['k'])
    const add = await handle(p, '.d-h-add')
    await touch('touchStart', [{ x: add.x, y: add.y + 10 }])
    await touch('touchMove', [{ x: add.x, y: add.y + 60 }])
    await touch('touchMove', [{ x: add.x, y: add.y + 120 }])
    await touch('touchEnd', [])
    ok((await item(p, 'k')).pts?.length === 2 && await depth(p) === d0 + 1, `a finger makes a waypoint, one step (${JSON.stringify((await item(p, 'k')).pts)})`)
    await undo(p)
    ok(await doc() === before && errors.length === 0, `undo leaves the drawing as it was, and no page error (${JSON.stringify(errors)})`)
    await ctx.close()
  }

  // ─────────────────────────────────────────────────────────── K. languages
  if (section('K. languages')) {
    const { ctx, p, requests, errors } = await fresh()
    const doc = () => p.evaluate(() => JSON.stringify(window.bento.doc))
    const names = () => p.evaluate(() => ({
      undo: document.querySelector('.d-bar .d-btn[title*="Z)"]')?.title, save: document.querySelector('.d-bar .d-primary').textContent,
      shapes: document.querySelector('.bkm-trigger .bkm-label').textContent, canvas: window.bento.canvas.root.getAttribute('aria-label'),
      item: document.querySelector('.d-item[data-id="check"]').getAttribute('aria-label'), lang: document.documentElement.lang,
    }))
    const before = await doc()
    await p.click('button.bkm-trigger[aria-label="More"]')
    await p.getByRole('menuitem', { name: 'About bento/draw' }).click()
    await p.selectOption('.d-lang select', 'de')
    await frames(p)
    const de = await names()
    const again = await p.evaluate(() => [document.querySelector('[role="dialog"] h2')?.textContent, document.querySelector('.d-lang select')?.value])
    ok(de.lang === 'de' && /Rückgängig/.test(de.undo) && de.save === 'Speichern' && de.shapes === 'Formen' && de.canvas === 'Zeichenfläche' && de.item === 'Validate cart, Prozess',
      `choosing German in About changes the words already on screen (${JSON.stringify(de)})`)
    ok(/Über bento\/draw/.test(again[0] ?? '') && again[1] === 'de', `the dialog comes back in German (${JSON.stringify(again)})`)
    const state = await p.evaluate(() => ({ depth: window.bento.store.undoDepth, dirty: window.bento.store.dirty }))
    const html = await p.evaluate(() => window.bento.file())
    ok(await doc() === before && state.depth === 0 && !state.dirty && /^<!DOCTYPE html>\s*<html lang="en">/.test(html),
      `the drawing is not edited, and the choice is not in the saved file (${JSON.stringify(state)}; ${html.slice(0, 40).replace(/\s+/g, ' ')})`)
    const q = await ctx.newPage()
    await q.goto(SHELL_URL)
    await q.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
    ok(await q.evaluate(() => document.querySelector('.d-bar .d-primary').textContent) === 'Speichern', 'it is remembered by this browser')
    await q.close()

    // with another dialog open and half filled in
    await p.keyboard.press('Escape')
    await p.evaluate(() => window.bento.select(['check']))
    await p.locator('.d-bar .bkm-trigger').last().click()
    await p.getByRole('menuitem', { name: 'Mit Passwort schützen…' }).click()
    await p.locator('[role="dialog"] input').first().fill('half typed')
    await p.evaluate(() => window.bento.i18n.setLocale('fr'))
    await frames(p)
    const fr = await names()
    const held = await p.evaluate(() => ({
      dialogs: document.querySelectorAll('[role="dialog"]').length, typed: document.querySelector('[role="dialog"] input')?.value,
      props: document.querySelector('.d-props .d-caption')?.textContent, zoom: document.querySelector('.d-pct').title,
    }))
    ok(held.dialogs === 1 && held.typed === 'half typed' && fr.lang === 'fr' && /Annuler/.test(fr.undo) && fr.save === 'Enregistrer' && fr.shapes === 'Formes'
      && fr.canvas === 'Zone de dessin' && /Processus/.test(fr.item) && held.props === 'Remplissage' && held.zoom === 'Zoom à 100 %',
    `with a dialog open, the bar, the properties, the zoom and the canvas all change behind it, and it keeps what was typed (${JSON.stringify([fr, held])})`)

    // the audit: every word the app shows is wrapped, except what the drawing
    // says and the marks on a few buttons
    await p.keyboard.press('Escape')
    await p.evaluate(() => { window.bento.i18n.setLocale('x-pseudo'); window.bento.select(['check']) })
    await frames(p)
    const open = [() => p.evaluate(() => {}), () => p.evaluate(() => document.querySelectorAll('.d-bar .bkm-trigger')[0].click()),
      () => p.evaluate(() => [...document.querySelectorAll('.d-bar .bkm-trigger')].at(-1).click()), () => p.evaluate(() => window.bento.select(['e3']))]
    const loose = new Set()
    let heard = 0, rows = 0
    for (const step of open) {
      await step()
      await frames(p)
      const got = await p.evaluate(() => {
        const own = new Set(window.bento.doc.pages.flatMap((pg) => [pg.name, ...pg.shapes.map((s) => s.text)]).concat(window.bento.doc.title).filter(Boolean))
        const said = []
        for (const n of document.querySelectorAll('#app *')) {
          // a closed menu keeps its last rows, and is filled again when it opens
          if (n.closest('.d-world, svg') || !n.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue
          for (const a of ['title', 'aria-label', 'placeholder']) if (n.getAttribute(a)) said.push(n.getAttribute(a))
          // a key hint is a key (keyLabel), not a word, as in section T
          if (n.tagName === 'KBD') continue
          for (const c of n.childNodes) if (c.nodeType === 3 && c.data.trim()) said.push(c.data.trim())
        }
        const plain = (x) => !x.includes('⟦') && !own.has(x) && !/^(A−|A\+|↻|\+◦|[−+×]|\d+%)$/.test(x)
        return { n: said.length, rows: [...document.querySelectorAll('.bkm-item')].filter((n) => n.checkVisibility({ visibilityProperty: true, opacityProperty: true })).length, bad: said.filter(plain) }
      })
      heard += got.n
      rows += got.rows
      for (const x of got.bad) loose.add(x)
    }
    ok(heard > 100 && rows > 25 && loose.size === 0, `every word in the bar, the menus and the properties goes through t() (${heard} looked at, ${rows} of them menu rows; not: ${JSON.stringify([...loose])})`)
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()
  }

  // ─────────────────────────────────────────────────────────── L. the still
  if (section('L. the still')) {
    const { ctx, p, requests, errors } = await fresh()
    const write = (name, html) => { const f = join(dir, name); writeFileSync(f, html); return pathToFileURL(f).href }
    const REMOVER = /<script data-bento-preview[\s\S]*?<\/script>/
    /** The still in a saved file, read by a parser that runs nothing. */
    const read = (html) => p.evaluate((html) => {
      const d = new DOMParser().parseFromString(html, 'text/html')
      const all = [...d.querySelectorAll('[data-bento-preview]')]
      const host = all.find((n) => n.localName === 'div')
      const inside = host ? [...host.querySelectorAll('*')] : []
      const attrs = inside.flatMap((n) => [...n.attributes].map((a) => [a.name, a.value]))
      return {
        hosts: all.filter((n) => n.localName === 'div').length, removers: all.filter((n) => n.localName === 'script').length,
        next: host?.nextSibling?.nodeName === 'SCRIPT' && host.nextSibling.hasAttribute('data-bento-preview'),
        tags: [...new Set(inside.map((n) => n.localName))].sort(),
        bad: attrs.filter(([k, v]) => /^on/i.test(k) || /^(xlink:)?(href|src|srcset|action)$/i.test(k) || (k !== 'xmlns' && /url\(|https?:|javascript:|data:|@import/i.test(v))),
        bytes: host ? new TextEncoder().encode(host.innerHTML).length : 0, text: host?.textContent ?? '',
      }
    }, html)

    const plain = await p.evaluate(() => window.bento.file())
    const one = await read(plain)
    ok(one.hosts === 1 && one.removers === 1 && one.next, `the script that deletes the still follows it at once, with nothing between, not even space (${JSON.stringify([one.hosts, one.removers, one.next])})`)

    // script off in the engine itself, so no loader, app or remover runs
    const off = await ctx.newPage()
    const cdp = await ctx.newCDPSession(off)
    await cdp.send('Emulation.setScriptExecutionDisabled', { value: true })
    await off.goto(write('still.bento.html', plain))
    const svg = await off.locator('[data-bento-preview] svg').boundingBox()
    const word = await off.locator('[data-bento-preview] svg text').first().boundingBox()
    const ran = await off.locator('.d-canvas').count()
    ok(ran === 0 && svg?.width === 1440 && svg.height === 900 && word?.width > 5 && word.x >= 0 && word.y >= 0 && word.x < 1440 && word.y < 900,
      `with script off, the app does not run, and the still fills the window with its words on screen (${JSON.stringify([ran, svg, word])})`)
    await off.close()

    // hostile words, colours and paper
    const E = 'https://example.test/'
    await p.evaluate((E) => {
      const d = JSON.parse(window.bento.serialize())
      const evil = `"><script src=${E}s><` + `/script><img src=${E}i onerror=window.__pwned=1><a href=${E}a>`
      d.pages = [{ id: 'p-1', name: 'H', bg: `url(${E}b)`, shapes: [
        { id: 'a', kind: 'rect', x: 0, y: 0, w: 300, h: 200, text: evil, fill: `url(${E}f)`, stroke: evil, color: `red" onload="x` },
        { id: 'k', kind: 'edge', from: { el: 'a' }, to: { x: 600, y: 60 }, text: evil, stroke: `url(${E}k)` },
      ] }]
      window.bento.loadDoc(JSON.stringify(d))
    }, E)
    const evil = await read(await p.evaluate(() => window.bento.file()))
    ok(evil.hosts === 1 && evil.text.includes('onerror') && evil.bad.length === 0 && evil.tags.every((x) => ['div', 'g', 'path', 'rect', 'svg', 'text', 'tspan'].includes(x)),
      `a hostile drawing's words are in its still as text; no script, handler, link or address is (${JSON.stringify([evil.tags, evil.bad])})`)

    // past the budget with its words, then without them
    const sized = async (n, text) => {
      await p.evaluate(([n, text]) => {
        const d = JSON.parse(window.bento.serialize())
        d.pages = [{ id: 'p-1', name: 'B', shapes: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, kind: 'rect', x: (i % 40) * 160, y: Math.floor(i / 40) * 100, w: 120, h: 60, text: `${text} ${i}` })) }]
        window.bento.loadDoc(JSON.stringify(d))
      }, [n, text])
      return read(await p.evaluate(() => window.bento.file()))
    }
    const big = await sized(300, 'a fairly long label on every one of these shapes')
    const huge = await sized(1900, 'word')
    const LIMIT = 64 * 1024 + 1024 // and the element around the picture
    ok(big.hosts === 1 && big.bytes <= LIMIT && big.tags.includes('svg') && !big.tags.includes('text') && huge.hosts === 1 && huge.bytes <= LIMIT && !huge.tags.includes('svg'),
      `a large drawing's still stays in its budget: no words, then only the title (${big.bytes} and ${huge.bytes} bytes)`)

    // Each save reopened WITH its still in the page, so the next save starts
    // from a copy that holds one. A still that was added to would pile up.
    let html = plain
    const counts = []
    for (let i = 0; i < 3; i++) {
      const g = await ctx.newPage()
      await g.goto(write(`gen${i}.bento.html`, html.replace(REMOVER, '')))
      await g.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
      const had = await g.evaluate(() => document.querySelectorAll('div[data-bento-preview]').length)
      const twice = await g.evaluate(async () => { await window.bento.file(); return window.bento.file() })
      const got = await read(twice)
      counts.push([had, got.hosts, got.removers, twice.length])
      html = twice
      await g.close()
    }
    ok(counts.every(([had, h, r]) => had === 1 && h === 1 && r === 1) && Math.abs(counts[2][3] - counts[0][3]) < 200,
      `saving over and over never piles stills up (held before, stills, scripts, size: ${JSON.stringify(counts)})`)

    // encrypted, opened with its password, and saved again
    const PASSWORD = 'correct horse 42'
    const s = await fresh(write('plain.bento.html', plain))
    await s.p.click('button.bkm-trigger[aria-label="More"]')
    await s.p.getByRole('menuitem', { name: 'Protect with a password…' }).click()
    await s.p.fill('input[aria-label="New password"]', PASSWORD)
    await s.p.fill('input[aria-label="Repeat the password"]', PASSWORD)
    await s.p.getByRole('button', { name: 'Set password' }).click()
    await s.p.waitForFunction(() => !document.querySelector('[role="dialog"]'), null, { timeout: 3000 })
    const sealed = await s.p.evaluate(() => window.bento.file())
    await s.ctx.close()
    const u = await fresh(write('sealed.bento.html', sealed))
    await u.p.fill('input[type="password"]', PASSWORD)
    await u.p.keyboard.press('Enter')
    await u.p.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
    const again = await u.p.evaluate(() => window.bento.file())
    await u.ctx.close()
    const none = [await read(sealed), await read(again)]
    ok([sealed, again].every((x) => /"format":\s*"bento\/enc"/.test(x) && !x.includes('Validate cart')) && none.every((x) => x.hosts === 0 && x.removers === 0),
      `an encrypted drawing has no still, nor after it is opened and saved again (${JSON.stringify(none.map((x) => [x.hosts, x.removers]))})`)
    const asked = [...requests, ...s.requests, ...u.requests], broke = [...errors, ...s.errors, ...u.errors]
    ok(asked.length === 0 && broke.length === 0 && await p.evaluate(() => window.__pwned === undefined), `no request, no page error, and nothing ran (${JSON.stringify([asked, broke])})`)
    await ctx.close()
  }

  // ────────────────────────────────── M. every word, where K does not look
  if (section('M. the audit language elsewhere')) {
    const { ctx, p, requests, errors } = await fresh()
    /** What is on screen under `sel`: how many strings, and those that are
     *  neither wrapped nor the drawing's own, nor a language's own name. */
    const words = (q, sel) => q.evaluate((sel) => {
      const d = window.bento.doc
      const own = new Set((d ? [d.title, ...d.pages.flatMap((pg) => [pg.name, ...pg.shapes.map((x) => x.text)])] : []).filter(Boolean))
      const said = []
      for (const root of document.querySelectorAll(sel)) for (const n of [root, ...root.querySelectorAll('*')]) {
        if (n.closest('svg, .d-lang option') || !n.checkVisibility({ visibilityProperty: true })) continue
        for (const a of ['title', 'aria-label', 'placeholder']) if (n.getAttribute(a)) said.push(n.getAttribute(a))
        for (const c of n.childNodes) if (c.nodeType === 3 && c.data.trim()) said.push(c.data.trim())
      }
      return { n: said.length, bad: said.filter((x) => !x.includes('⟦') && !own.has(x) && x !== '×') }
    }, sel)
    const clean = (w, least) => w.n >= least && w.bad.length === 0
    await p.evaluate(() => window.bento.i18n.setLocale('x-pseudo'))

    const seen = {}
    const card = '.bkd-card'
    const shut = async () => { await p.keyboard.press('Escape'); await p.waitForFunction(() => !document.querySelector('[role="dialog"]'), null, { timeout: 3000 }) }
    const dialog = async (en) => {
      const name = await p.evaluate((en) => window.bento.i18n.t(en), en)
      await p.locator('.d-bar .bkm-trigger').last().click()
      await p.getByRole('menuitem', { name }).click()
      await p.waitForSelector(card)
    }
    await dialog('About bento/draw'); seen.about = await words(p, card); await shut()
    await dialog('Replace from JSON…'); seen.replace = await words(p, card); await shut()
    await dialog('Protect with a password…')
    await p.locator(`${card} .d-primary`).click()
    seen.short = await words(p, card)
    await p.locator(`${card} input`).first().fill('first one')
    await p.locator(`${card} .d-primary`).click()
    seen.differ = await words(p, card)
    const errs = [seen.short.n, seen.differ.n]
    await shut()
    const read = (xml) => p.evaluate((xml) => window.bento.importDrawio(new Blob([xml])).then((x) => !!x), xml)
    const file = (style, v = 'x') => `<mxfile><diagram name="D"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="a" value="${v}" style="${style}" vertex="1" parent="1"><mxGeometry width="90" height="40" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>`
    await read(file('shape=tape;gradientColor=#ff0000;link=x'))
    await p.waitForSelector(`${card} .d-lost`)
    seen.lost = await words(p, card)
    await shut()
    ok(clean(seen.about, 5) && clean(seen.replace, 4) && clean(seen.short, 6) && clean(seen.differ, 6) && clean(seen.lost, 5),
      `every word in the About, Replace, Password (with its errors) and import dialogs goes through t() (${JSON.stringify(seen)}; ${errs})`)

    const toasts = {}
    const toast = async (key, act) => {
      await p.evaluate(() => { document.querySelector('.d-toast').textContent = '' })
      await act()
      await p.waitForFunction(() => document.querySelector('.d-toast').textContent && !document.querySelector('.d-toast').hidden, null, { timeout: 5000 })
      toasts[key] = await words(p, '.d-toast')
    }
    await toast('imported', () => read(file('')))
    await toast('not-drawio', () => read('hello'))
    await toast('damaged', () => read('<mxfile><diagram>'))
    await toast('empty', () => read('<mxfile></mxfile>'))
    await toast('too-big', () => p.evaluate(() => window.bento.importDrawio(new Blob([new Uint8Array(33 * 1024 * 1024)])).then(() => {})))
    await dialog('Protect with a password…')
    for (const i of [0, 1]) await p.locator(`${card} input`).nth(i).fill('correct horse 42')
    await toast('password set', () => p.locator(`${card} .d-primary`).click())
    ok(Object.values(toasts).every((w) => w.n === 1 && w.bad.length === 0), `so do the import and password toasts (${JSON.stringify(toasts)})`)

    const sealed = await p.evaluate(() => window.bento.file())
    const outlineName = await p.evaluate(() => window.bento.i18n.t('Outline: the page as a list'))
    await p.getByRole('button', { name: outlineName, exact: true }).click()
    await p.evaluate(() => window.bento.store.openPage(window.bento.doc.pages[0].id))
    await frames(p)
    await frames(p)
    const full = await words(p, '.d-outline')
    await p.evaluate(() => { window.bento.store.changeDoc(() => { window.bento.doc.pages.push({ id: 'blank', name: 'Blank', shapes: [] }) }); window.bento.store.openPage('blank') })
    await frames(p)
    await frames(p)
    const blank = await words(p, '.d-outline')
    ok(clean(full, 20) && clean(blank, 3), `so does the outline, with shapes and empty (${JSON.stringify([full, blank])})`)

    // the password screen has no picker: it reads what this browser kept
    const f = join(dir, 'audit.bento.html')
    writeFileSync(f, sealed)
    const g = await ctx.newPage()
    g.on('pageerror', (e) => errors.push(e.message))
    await g.addInitScript(() => { try { localStorage.setItem('bento-lang', 'x-pseudo') } catch { /* no storage here: the check below fails */ } })
    await g.goto(pathToFileURL(f).href)
    await g.waitForFunction(() => window.bento?.locked, null, { timeout: 15000 })
    const ask = await words(g, '#app')
    await g.fill('input[type="password"]', 'not the password')
    await g.keyboard.press('Enter')
    await g.waitForFunction(() => document.querySelector('.d-err')?.textContent, null, { timeout: 10000 })
    const wrong = await words(g, '#app')
    ok(clean(ask, 4) && clean(wrong, ask.n + 1), `so does the password screen, and its wrong-password message (${JSON.stringify([ask, wrong])})`)
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()
  }

  // ──────────────────────────────────────────────────────── N. phone width
  if (section('N. phone width')) {
    const small = async (w = 390, h = 844, url = SHELL_URL) => {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true })
      const errors = []
      await ctx.route(/^https?:/, (r) => r.abort())
      await ctx.routeWebSocket(/.*/, (ws) => ws.close())
      const p = await ctx.newPage()
      p.on('pageerror', (e) => errors.push(e.message))
      await p.goto(url)
      await p.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
      await frames(p)
      await frames(p)
      return { ctx, p, errors }
    }
    const shapesOf = async (p, shapes) => {
      await p.evaluate((shapes) => {
        const d = JSON.parse(window.bento.serialize())
        d.pages = [{ id: 'p-1', name: 'N', shapes }]
        window.bento.loadDoc(JSON.stringify(d))
      }, shapes)
      await frames(p)
      await frames(p)
    }
    const cam = (p) => p.evaluate(() => ({ ...window.bento.canvas.cam }))
    const kept = async (p) => {
      await p.waitForTimeout(600) // the view is kept 400 ms after it moves
      return p.evaluate(() => JSON.parse(localStorage.getItem(`bento-draw-view-${window.bento.doc.docId}`) ?? '{}').cams ?? {})
    }
    /** What is wrong with the layout now: too small, off screen, or a thing that scrolls sideways. */
    const layout = (p) => p.evaluate(() => {
      const bad = []
      const shown = (n) => n.checkVisibility({ visibilityProperty: true })
      const name = (n) => n.getAttribute('aria-label') || n.textContent.trim() || n.className
      let n44 = 0
      for (const n of document.querySelectorAll('button, select, input, textarea')) {
        if (!shown(n)) continue
        const r = n.getBoundingClientRect()
        const scroller = n.closest('.bkm-menu, .d-props')
        if (r.left < 0 || r.right > innerWidth + 0.5) bad.push(`off screen: ${name(n)}`)
        if (!name(n)) bad.push('a control with no name')
        n44++
        if (n.classList.contains('d-swatch')) {
          n.scrollIntoView({ block: 'nearest' })
          const s = n.getBoundingClientRect(), cx = s.x + s.width / 2, cy = s.y + s.height / 2
          // what a finger anywhere in its 44 px would press
          for (const [dx, dy] of [[0, 0], [-21, 0], [21, 0], [0, -21], [0, 21]]) if (scroller && document.elementFromPoint(cx + dx, cy + dy) !== n) bad.push(`smaller than 44: ${name(n)} at ${dx},${dy}`)
        } else if (r.width < 43.5 || r.height < 43.5) bad.push(`smaller than 44: ${name(n)} ${Math.round(r.width)}x${Math.round(r.height)}`)
      }
      for (const n of document.querySelectorAll('html, body, body *')) {
        if (!shown(n) || n.closest('svg') || n.closest('.d-canvas') || n.matches('input, select, textarea, .d-sr, .d-status')) continue
        if (n.scrollWidth > n.clientWidth + 1 && n.clientWidth && /auto|scroll/.test(getComputedStyle(n).overflowX)) bad.push(`scrolls sideways: ${n.className || n.localName}`)
      }
      if (document.documentElement.scrollWidth > innerWidth) bad.push('the page is wider than the screen')
      return { bar: document.querySelector('.d-bar').offsetHeight, n: n44, bad }
    })

    // the starting view
    for (const w of [360, 390, 430]) {
      const { ctx, p, errors } = await small(w)
      const got = await p.evaluate(() => {
        const root = window.bento.canvas.root.getBoundingClientRect()
        const at = (id) => { const r = [...document.querySelectorAll('.d-item')].find((n) => n.dataset.id === id)?.getBoundingClientRect(); return r && { x: r.x - root.x, y: r.y - root.y, w: r.width } }
        return { frame: at('frame'), check: at('check'), size: document.querySelector('.d-item[data-id="check"] text').getBoundingClientRect().height, depth: window.bento.store.undoDepth, dirty: window.bento.store.dirty }
      })
      const views = await kept(p)
      ok(got.frame.x >= 0 && got.frame.x < 40 && got.frame.y >= 0 && got.frame.y < 60 && near(got.check.w, 152 * 0.8, 1) && got.size >= 9,
        `at ${w} px it opens at the top left, at a size its words can be read (${JSON.stringify(got)})`)
      ok(Object.keys(views).length === 0 && got.depth === 0 && !got.dirty && errors.length === 0, `at ${w} px that view is not kept, and the drawing is not edited (${JSON.stringify(views)})`)
      await ctx.close()
    }
    {
      const { ctx, p, errors } = await small()
      const box = (id, x, y, w = 160, h = 80) => ({ id, kind: 'rect', x, y, w, h, text: id })
      const inView = (p) => p.evaluate(() => {
        const root = window.bento.canvas.root.getBoundingClientRect(), foot = document.querySelector('.d-foot').getBoundingClientRect()
        const b = window.bento.canvas.contentBounds(), c = window.bento.canvas
        const a = c.toScreen({ x: b.x, y: b.y }), z = c.toScreen({ x: b.x + b.w, y: b.y + b.h })
        return { whole: a.x >= 0 && a.y >= 0 && z.x <= root.width && z.y + root.top <= foot.top, z: c.cam.z }
      })
      await shapesOf(p, [box('a', 0, 0), box('b', 40, 200)])
      const little = await inView(p)
      ok(little.whole && little.z === 1, `a drawing that fits is shown whole, at its own size (${JSON.stringify(little)})`)
      await shapesOf(p, [box('far', 3000, 0), box('low', 0, 3000)])
      const first = await rectOf(p, 'far')
      ok(first && first.x >= 0 && first.x + first.w <= 390, `a drawing with nothing in its top left corner opens at its first shape, not on blank paper (${JSON.stringify(first)})`)
      await shapesOf(p, [box('a', 0, 0), box('b', 24_000, 3000)])
      const opened = (await cam(p)).z
      await p.getByRole('button', { name: 'Fit the page (1)' }).click()
      const all = await inView(p)
      await p.getByRole('button', { name: 'Zoom out' }).click()
      const out = (await cam(p)).z
      ok(opened === 0.8 && all.whole && all.z < 0.05 && out <= all.z, `"Fit the page" shows all of a 24,000 px drawing, clear of the bottom bar, and zooming out from there never zooms in (${JSON.stringify([opened, all, out])})`)
      const moved = await kept(p)
      // a tall one, where it is the height that decides
      await shapesOf(p, [box('a', 0, 0), box('b', 0, 3000)])
      await p.getByRole('button', { name: 'Fit the page (1)' }).click()
      const tall = await inView(p)
      ok(tall.whole && tall.z > 0.2, `nor does a tall drawing end up under that bar (${JSON.stringify(tall)})`)
      ok(near(moved['p-1']?.z ?? 0, out, 0.001), `a view the reader chose is kept, as before (${JSON.stringify(moved)})`)
      ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
      await ctx.close()
    }

    // the layout: every width, the longest languages, everything opened
    for (const [w, lang] of [[360, 'en'], [360, 'de'], [360, 'fr'], [360, 'ja'], [390, 'en'], [430, 'pt']]) {
      const { ctx, p, errors } = await small(w, 740)
      await p.evaluate((lang) => window.bento.i18n.setLocale(lang), lang)
      const found = []
      let n = 0
      const look = async (what) => { await frames(p); const l = await layout(p); n += l.n; if (l.bar > 60) l.bad.push(`the bar is ${l.bar} px`); found.push(...l.bad.map((x) => `${what}: ${x}`)) }
      await look('open')
      const menus = await p.locator('.bkm-trigger:visible').count()
      for (let i = 0; i < menus; i++) { await p.locator('.bkm-trigger:visible').nth(i).click(); await look(`menu ${i}`); await p.keyboard.press('Escape') }
      for (const id of ['check', 'e3', 'n1']) {
        await p.evaluate((id) => window.bento.select([id]), id)
        await frames(p)
        if (id === 'check') { await look('selected'); await p.locator('.d-props .d-narrow').click() }
        await look(`style of ${id}`)
      }
      const covers = await p.evaluate(() => document.querySelector('.d-props').offsetHeight / document.querySelector('.d-stage').offsetHeight)
      ok(menus === 4 && n > 60 && found.length === 0 && covers < 0.5, `${w} px, ${lang}: one row, 44 px, on screen, named, nothing sideways, and styling covers under half (${n} controls, ${Math.round(covers * 100)}%; ${JSON.stringify(found.slice(0, 6))})`)
      if (errors.length) ok(false, `no page error (${JSON.stringify(errors)})`)
      await ctx.close()
    }

    // by keyboard alone
    {
      const { ctx, p, errors } = await small()
      p.on('dialog', (d) => void d.accept())
      const focus = () => p.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')
      const walk = []
      await p.locator('.d-title').focus()
      for (let i = 0; i < 5; i++) { walk.push(await focus()); await p.keyboard.press(WEBKIT ? 'Alt+Tab' : 'Tab') }
      // Undo is disabled in a new drawing, so it is not a stop
      ok(isDeepStrictEqual(walk, ['Title', 'Shapes', 'Tools', 'Save', 'More']), `Tab walks the bar in the order it is seen (${JSON.stringify(walk)})`)
      const choose = async (menu, row) => {
        await p.locator(`.bkm-trigger[aria-label^="${menu}"]`).focus()
        await p.keyboard.press('ArrowDown')
        const rows = await p.locator('.bkm-open .bkm-item').allTextContents()
        // whichever row the menu opens on, the arrows reach every one
        for (let i = 0; i < rows.length && await p.evaluate(() => document.activeElement.textContent) !== row; i++) await p.keyboard.press('ArrowDown')
        await p.keyboard.press('Enter')
        await frames(p)
        return rows
      }
      const rows = await choose('Tools', 'Pan (H, or hold Space)')
      const pan = await p.evaluate(() => [window.bento.canvas.tool.t, document.querySelector('.bkm-trigger[aria-label="Tools"]').classList.contains('on'), getComputedStyle(document.querySelector('.bkm-trigger[aria-label="Tools"]')).backgroundColor, getComputedStyle(document.querySelector('.bkm-trigger[aria-label="More"]')).backgroundColor])
      ok(rows.length === 8 && pan[0] === 'pan' && pan[1] && pan[2] !== pan[3], `the tools menu holds the other tools, and shows when one of them is in hand (${JSON.stringify([rows, pan])})`)
      await choose('Tools', 'Outline: the page as a list')
      ok(await p.locator('.d-outline').isVisible(), 'the outline opens from there')
      await choose('Tools', 'Outline: the page as a list')
      const tell = () => p.evaluate(() => [window.bento.doc.pages.map((x) => x.name), window.bento.store.page.name, document.querySelector('.d-pagesel .bkm-trigger').getAttribute('aria-label')])
      await choose('Pages', 'Add a page')
      const added = await tell()
      await choose('Pages', 'Rename this page…')
      await p.keyboard.type('Second')
      await p.keyboard.press('Enter')
      await frames(p)
      const named = await tell()
      await choose('Pages', 'Welcome')
      const went = await tell()
      await choose('Pages', 'Second')
      await choose('Pages', 'Delete this page')
      const gone = await tell()
      ok(added[0].length === 2 && named[0][1] === 'Second' && named[2] === 'Pages: Second' && went[1] === 'Welcome' && gone[0].length === 1 && gone[2] === 'Pages: Welcome',
        `pages are added, renamed, switched and deleted from the pages menu (${JSON.stringify([added, named, went, gone])})`)
      await p.evaluate(() => window.bento.select(['check']))
      await frames(p)
      await p.locator('.d-props .d-narrow').focus()
      const shut = await p.locator('.d-props .d-narrow').getAttribute('aria-expanded')
      await p.keyboard.press('Enter')
      const open = await p.locator('.d-props .d-narrow').getAttribute('aria-expanded')
      await p.locator('.d-swatch[aria-label="Fill: Pink"]').focus()
      await p.keyboard.press('Enter')
      await frames(p)
      const after = await focus()
      ok(shut === 'false' && open === 'true' && after === 'Fill: Pink' && (await item(p, 'check')).fill === '#FFC2D9' && await p.locator('.d-props.open').count() === 1,
        `styling opens by keyboard, says so, and stays open with the focus where it was after a change (${JSON.stringify([shut, open, after])})`)
      ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
      await ctx.close()
    }

    // a wide window is as it was
    {
      const { ctx, p } = await fresh()
      const wide = await p.evaluate(() => {
        const seen = (sel) => [...document.querySelectorAll(sel)].filter((n) => n.checkVisibility()).length
        const c = { ...window.bento.canvas.cam }
        window.bento.select(['check'])
        const props = document.querySelector('.d-props').offsetHeight
        window.bento.fit()
        return { narrow: seen('.d-narrow'), wide: seen('.d-wide'), all: document.querySelectorAll('.d-wide').length, save: document.querySelector('.d-primary').innerText, fit: JSON.stringify(c) === JSON.stringify(window.bento.canvas.cam), bar: document.querySelector('.d-bar').offsetHeight, props }
      })
      const views = await kept(p)
      ok(wide.narrow === 0 && wide.wide === wide.all && wide.all === 9 && wide.save === 'Save' && wide.fit && wide.bar === 45 && wide.props < 110 && Object.keys(views).length === 1,
        `at 1440 px there is no phone control, every button is back, and a drawing opens fitted (${JSON.stringify([wide, views])})`)
      await ctx.close()
    }
  }

  // ─────────────────────────────────────────────────────────── O. shapes
  if (section('O. shapes')) {
    const { ctx, p, requests, errors } = await fresh()
    const rows = () => p.locator('.d-shapes .bkm-item').allTextContents()
    const groups = () => p.locator('.d-shapes [role="group"]').evaluateAll((g) => g.map((x) => [x.getAttribute('aria-label'), x.childElementCount]))
    const shapes = p.locator('.d-bar .bkm-trigger').first()
    await shapes.click()
    await p.waitForFunction(() => document.activeElement?.classList.contains('d-find'))
    const all = await groups()
    ok(isDeepStrictEqual(all, [['Basic', 12], ['Flowchart', 17], ['UML', 9], ['Network and cloud', 10]]), `48 shapes in four named groups, and the field has the focus (${JSON.stringify(all)})`)
    await p.keyboard.type('FIRE')
    const one = await rows()
    await p.locator('.d-find').fill('uml')
    const byGroup = await rows()
    await p.locator('.d-find').fill('zzz')
    const none = await p.locator('.d-shapes [role="status"]').textContent()
    ok(isDeepStrictEqual(one, ['Firewall']) && byGroup.length === 9 && none === 'No shape matches.', `it finds by name in any case and by group, and says when nothing matches (${JSON.stringify([one, byGroup.length, none])})`)
    await p.locator('.d-find').fill('cloud')
    await p.keyboard.press('ArrowDown')
    const first = await p.evaluate(() => document.activeElement.textContent)
    await p.keyboard.press('Enter')
    const before = (await items(p)).length
    const d0 = await p.evaluate(() => [window.bento.canvas.tool.kind, document.activeElement === window.bento.canvas.root, window.bento.store.undoDepth])
    await p.keyboard.press('Enter')
    await frames(p)
    const now = await items(p)
    const put = now.at(-1)
    const mid = await p.evaluate((id) => { const n = [...document.querySelectorAll('.d-item')].find((x) => x.dataset.id === id).getBoundingClientRect(), r = window.bento.canvas.root.getBoundingClientRect(); return [n.x + n.width / 2 - r.x - r.width / 2, n.y + n.height / 2 - r.y - r.height / 2] }, put.id)
    ok(first === 'Cloud' && d0[0] === 'cloud' && d0[1] && now.length === before + 1 && put.kind === 'cloud' && mid.every((v) => Math.abs(v) < 12) && await p.evaluate(() => window.bento.store.undoDepth) === d0[2] + 1,
      `by keyboard alone: found, chosen, and placed in the middle of the view in one step (${JSON.stringify([first, d0, put.kind, mid])})`)
    await p.evaluate(() => window.bento.i18n.setLocale('de'))
    await shapes.click()
    await p.locator('.d-find').fill('schluss wolke')
    const no = await rows()
    await p.locator('.d-find').fill('wolke')
    const de = await rows()
    // only the English name says this: Sprechblase, under Grundformen
    await p.locator('.d-find').fill('speech')
    const both = await rows()
    ok(no.length === 0 && isDeepStrictEqual(de, ['Wolke']) && isDeepStrictEqual(both, ['Sprechblase']), `it finds in the reader's language, and still in English (${JSON.stringify([de, both])})`)
    await p.keyboard.press('Escape')
    await p.evaluate(() => window.bento.i18n.setLocale('en'))

    // every new kind: drawn, saved, opened again, in the still and in the export
    const NEW = ['trapezoid', 'star', 'callout', 'blockarrow', 'documents', 'offpage', 'preparation', 'manualop', 'display', 'storeddata', 'internal', 'umlclass', 'entity', 'package',
      'component', 'node', 'actor', 'usecase', 'note', 'endstate', 'cloud', 'internet', 'server', 'computer', 'phone', 'netrouter', 'firewall', 'balancer', 'queue', 'bucket']
    await p.evaluate((kinds) => {
      const d = JSON.parse(window.bento.serialize())
      d.pages = [{ id: 'p-1', name: 'O', shapes: [...kinds.map((kind, i) => ({ id: kind, kind, x: (i % 6) * 240, y: Math.floor(i / 6) * 200, w: 160, h: 120, text: `t${i}`, ...(i % 2 ? {} : { rot: 30 }) })),
        { id: 'e', kind: 'edge', from: { el: 'star', side: 'bottom' }, to: { el: 'cloud' } }] }]
      window.bento.loadDoc(JSON.stringify(d))
    }, NEW)
    await frames(p)
    await frames(p)
    const drawn = await p.evaluate(() => [...document.querySelectorAll('.d-world .d-item')].filter((n) => n.dataset.id !== 'e').map((n) => [n.dataset.id, n.querySelector('path').getAttribute('d'), n.querySelector('path').getBoundingClientRect().width]))
    const plain = drawn.filter(([, d]) => d === 'M0 0H160V120H0Z').map(([id]) => id)
    const turned = await rectOf(p, 'trapezoid'), upright = await rectOf(p, 'star')
    ok(drawn.length === 30 && plain.length === 0 && drawn.every((x) => x[2] > 20) && turned.h > upright.h * 1.2, `all 30 are drawn as themselves, and turn (${JSON.stringify([plain, turned, upright])})`)
    const saved = await p.evaluate(() => window.bento.file())
    const want = await p.evaluate(() => JSON.stringify(window.bento.doc.pages))
    const file = join(dir, 'shapes.bento.html')
    writeFileSync(file, saved)
    const q = await fresh(pathToFileURL(file).href)
    const still = /<div data-bento-preview[\s\S]*?<script data-bento-preview/.exec(saved)?.[0] ?? ''
    const svg = await p.evaluate(() => window.bento.exportSvg())
    const inBoth = drawn.filter(([, d]) => still.includes(d) && svg.includes(d)).length
    ok(await q.p.evaluate(() => JSON.stringify(window.bento.doc.pages)) === want && inBoth === 30, `they are saved and opened unchanged, and all 30 are in the still and the SVG (${inBoth})`)
    const png = await p.evaluate(async (svg) => {
      const img = new Image()
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
      await img.decode()
      const c = document.createElement('canvas')
      c.width = 600
      c.height = Math.round((600 * img.naturalHeight) / img.naturalWidth)
      const g = c.getContext('2d')
      g.drawImage(img, 0, 0, c.width, c.height)
      const px = g.getImageData(0, 0, c.width, c.height).data
      // nothing is behind the shapes, so what is solid is the shapes
      let solid = 0
      for (let i = 3; i < px.length; i += 4) if (px[i] > 200) solid++
      return { type: c.toDataURL('image/png').slice(0, 14), covered: solid / (px.length / 4) }
    }, svg)
    ok(png.type === 'data:image/png' && png.covered > 0.2 && png.covered < 0.7, `the SVG becomes a PNG in the browser (${JSON.stringify(png)})`)
    ok([...requests, ...q.requests].length === 0 && [...errors, ...q.errors].length === 0, `no request and no page error (${JSON.stringify([requests, errors, q.errors])})`)
    await q.ctx.close()
    await ctx.close()
  }

  // ─────────────────────────────────────────────────────────── P. router
  if (section('P. router')) {
    const { ctx, p, requests, errors } = await fresh()
    const put = async (q, router, shapes) => {
      await q.evaluate(([router, shapes]) => {
        const d = JSON.parse(window.bento.serialize())
        d.router = router
        d.pages = [{ id: 'p-1', name: 'P', shapes }]
        window.bento.loadDoc(JSON.stringify(d))
      }, [router, shapes])
      await frames(q)
      await frames(q)
    }
    const line = (q, id) => q.evaluate((id) => window.bento.canvas.routeOf(window.bento.store.page.shapes.find((e) => e.id === id)).d, id)
    /** The path on screen, which is what a person sees. */
    const seen = (q, id) => q.evaluate((id) => [...document.querySelectorAll('.d-item')].find((n) => n.dataset.id === id)?.querySelector('path').getAttribute('d'), id)
    const state = (q) => q.evaluate(() => ({ router: window.bento.doc.router, depth: window.bento.store.undoDepth, ro: window.bento.store.readOnly }))

    const kept = JSON.parse(readFileSync(new URL('./lib/draw-golden-routes.json', import.meta.url), 'utf8'))
    const moved = []
    let n = 0
    for (const g of GOLDEN) {
      await put(p, 2, g.shapes)
      const got = await p.evaluate(() => window.bento.store.page.shapes.filter((e) => e.kind === 'edge').map((e) => { const { d, flat, da, db, label } = window.bento.canvas.routeOf(e); return [e.id, { d, flat, da, db, label }] }))
      for (const [id, q] of got) { n++; if (!isDeepStrictEqual(q, kept[`${g.name} / ${id}`])) moved.push(`${g.name} / ${id}`) }
    }
    ok(n === Object.keys(kept).length && n >= 40 && moved.length === 0, `${n} golden routes are exactly the same in ${ENGINE} ${browser.version()} (moved: ${JSON.stringify(moved.slice(0, 4))})`)

    const box = (id, x, y, more = {}) => ({ id, kind: 'rect', x, y, w: 120, h: 80, text: id, ...more })
    const board = [box('a', 0, 0), box('b', 600, 0), box('x', 300, -60, { h: 200 }), { id: 'e', kind: 'edge', from: { el: 'a', x: 0, y: 0 }, to: { el: 'b', x: 0, y: 0 } }]
    const STRAIGHT = 'M 120 40 L 600 40'

    // a drawing that has rule set 1
    const starter = await (async () => { const a = await fresh(); const r = (await state(a.p)).router; await a.ctx.close(); return r })()
    await put(p, 1, board)
    const menu = async (q) => { await q.locator('.d-bar .bkm-trigger').last().click(); const rows = await q.locator('.bkm-open .bkm-item').allTextContents(); return rows }
    const file1 = join(dir, 'rules1.bento.html')
    writeFileSync(file1, await p.evaluate(() => window.bento.file()))
    const o = await fresh(pathToFileURL(file1).href)
    const first = [await seen(o.p, 'e'), (await state(o.p)).router]
    await o.p.evaluate(() => { window.bento.select(['b']); window.bento.canvas.nudge(8, 0); window.bento.store.undo() })
    const back = JSON.parse(blockOf(await o.p.evaluate(() => window.bento.file())))
    ok(starter === 2 && first[0] === STRAIGHT && first[1] === 1 && back.router === 1 && await seen(o.p, 'e') === STRAIGHT && back.pages[0].shapes.length === 4,
      `a new drawing has rule set 2; one with rule set 1 keeps it and its line, opened, edited and saved (${JSON.stringify([starter, first, back.router])})`)

    // asked for, by keyboard
    const before = await o.p.evaluate(() => JSON.stringify(window.bento.doc.pages))
    const d0 = (await state(o.p)).depth
    const choose = async () => {
      await o.p.locator('.d-bar .bkm-trigger').last().focus()
      await o.p.keyboard.press('ArrowDown')
      for (let i = 0; i < 20 && await o.p.evaluate(() => document.activeElement.textContent) !== 'Re-route the connectors…'; i++) await o.p.keyboard.press('ArrowDown')
      await o.p.keyboard.press('Enter')
      await o.p.waitForSelector('[role="dialog"]')
    }
    await choose()
    const says = await o.p.locator('[role="dialog"]').innerText()
    await o.p.keyboard.press('Escape')
    const no = await state(o.p)
    await choose()
    await o.p.locator('[role="dialog"]').getByRole('button', { name: 'Re-route', exact: true }).focus()
    await o.p.keyboard.press('Enter')
    await frames(o.p)
    const yes = await state(o.p)
    const round = await seen(o.p, 'e')
    const gone = (await menu(o.p)).includes('Re-route the connectors…')
    await o.p.keyboard.press('Escape')
    await o.p.evaluate(() => window.bento.canvas.root.focus())
    await o.p.keyboard.press('ControlOrMeta+z')
    await frames(o.p)
    const un = [await state(o.p), await seen(o.p, 'e')]
    await o.p.keyboard.press('ControlOrMeta+Shift+z')
    await frames(o.p)
    const re = [await state(o.p), await seen(o.p, 'e')]
    ok(/read-only/.test(says) && no.router === 1 && no.depth === d0 && yes.router === 2 && yes.depth === d0 + 1 && round !== STRAIGHT && !gone
      && un[0].router === 1 && un[1] === STRAIGHT && re[0].router === 2 && re[1] === round && await o.p.evaluate(() => JSON.stringify(window.bento.doc.pages)) === before,
      `re-routing says what older versions do, does nothing until agreed to, is one step that undo and redo carry, and changes no shape or connector (${JSON.stringify([no, yes, round, un, re[0]])})`)
    const html = await o.p.evaluate(() => window.bento.file())
    const still = /<div data-bento-preview[\s\S]*?<script data-bento-preview/.exec(html)?.[0] ?? ''
    ok(still.includes(round) && (await o.p.evaluate(() => window.bento.exportSvg())).includes(round) && JSON.parse(blockOf(html)).router === 2, 'the still and the SVG draw the same line as the canvas, and it is saved')
    await o.ctx.close()

    // dragged into the way: the line gives way during the drag, the document does not
    await put(p, 2, [box('a', 0, 0), box('b', 600, 0), box('x', 300, 260), { id: 'e', kind: 'edge', from: { el: 'a', x: 0, y: 0 }, to: { el: 'b', x: 0, y: 0 } }])
    await p.evaluate(() => window.bento.canvas.setCamera({ x: -200, y: -300, z: 1 }))
    await frames(p)
    const edge0 = await p.evaluate(() => JSON.stringify(window.bento.store.page.shapes.find((e) => e.id === 'e')))
    const at0 = await line(p, 'e')
    const m = await midOf(p, 'x')
    const dd = (await state(p)).depth
    await p.mouse.move(m.x, m.y)
    await p.mouse.down()
    await p.mouse.move(m.x, m.y - 250, { steps: 5 })
    const during = [await seen(p, 'e'), (await state(p)).depth, await p.evaluate(() => JSON.stringify(window.bento.store.page.shapes.find((e) => e.id === 'e')))]
    await p.keyboard.press('Escape')
    await frames(p)
    const put0 = await seen(p, 'e')
    await p.mouse.up()
    await p.mouse.move(m.x, m.y)
    await p.mouse.down()
    await p.mouse.move(m.x, m.y - 250, { steps: 5 })
    await p.mouse.up()
    await frames(p)
    const after = [await seen(p, 'e'), (await state(p)).depth]
    await p.evaluate(() => { window.bento.select(['x']); window.bento.canvas.deleteSelection() })
    await frames(p)
    const deleted = await seen(p, 'e')
    ok(at0 === STRAIGHT && during[0] !== STRAIGHT && during[1] === dd && during[2] === edge0 && put0 === STRAIGHT && after[0] === during[0] && after[1] === dd + 1 && deleted === STRAIGHT,
      `a shape dragged across a line it is not joined to moves the line at once; Escape and deleting it put the line back; the connector itself never changes (${JSON.stringify([at0, during[0], put0, after, deleted])})`)

    // turned shapes have their dots, and a connector made from one is glued
    const turned = [box('a', 0, 0, { rot: 30 }), box('b', 400, 0)]
    const dots = () => p.evaluate(() => [...document.querySelectorAll('.d-h-connect')].map((c) => [+c.getAttribute('cx'), +c.getAttribute('cy')]))
    await put(p, 1, turned)
    await p.evaluate(() => window.bento.select(['a']))
    await frames(p)
    const none = await dots()
    await put(p, 2, turned)
    await p.evaluate(() => { window.bento.canvas.setCamera({ x: -300, y: -300, z: 1 }); window.bento.select(['a']); window.bento.canvas.root.focus() })
    await frames(p)
    const four = await dots()
    const right = await p.evaluate(() => { const c = document.querySelectorAll('.d-h-connect')[1].getBoundingClientRect(); return { x: c.x + c.width / 2, y: c.y + c.height / 2 } })
    await drag(p, right, await midOf(p, 'b'), 8)
    const made = (await items(p)).find((e) => e.kind === 'edge')
    // the middle of its right side, turned by 30 degrees about (60, 40)
    const start = made && (await line(p, made.id)).split(' ').slice(1, 3).map(Number)
    ok(none.length === 0 && four.length === 4 && near(four[1][0], 300 + 60 + 76 * Math.cos(Math.PI / 6), 0.6) && near(four[1][1], 300 + 40 + 76 * Math.sin(Math.PI / 6), 0.6)
      && made?.from.el === 'a' && made.from.side === 'right' && made.to.el === 'b' && near(start[0], 60 + 60 * Math.cos(Math.PI / 6), 0.02) && near(start[1], 40 + 60 * Math.sin(Math.PI / 6), 0.02),
      `a turned shape has its four dots under rule set 2, where its sides are, and a line from one starts on that side (${JSON.stringify([none.length, four, made?.from, start])})`)

    // the lock: every way a newer build's drawing could come in
    const newer = await p.evaluate(() => { const d = JSON.parse(window.bento.serialize()); d.router = 3; d.title = 'From later'; return JSON.stringify(d) })
    const open = await p.evaluate(() => JSON.stringify(window.bento.doc))
    const depth0 = (await state(p)).depth
    await p.locator('.d-bar .bkm-trigger').last().click()
    await p.getByRole('menuitem', { name: 'Replace from JSON…' }).click()
    await p.locator('[role="dialog"] textarea').fill(newer)
    await p.locator('[role="dialog"]').getByRole('button', { name: 'Replace', exact: true }).click()
    // a dialog that took it has closed, and says nothing
    const told = await p.evaluate(() => document.querySelector('[role="dialog"] .d-err')?.textContent ?? '')
    await p.keyboard.press('Escape')
    const threw = await p.evaluate((j) => { try { window.bento.loadDoc(j); return 'took it' } catch (e) { return e.message } }, newer)
    const s1 = await state(p)
    ok(/newer bento\/draw/.test(told) && /newer/.test(threw) && await p.evaluate(() => JSON.stringify(window.bento.doc)) === open && s1.depth === depth0 && !s1.ro,
      `Replace from JSON and bento.loadDoc refuse it, say why, and change nothing (${JSON.stringify([told, threw, s1])})`)
    const file3 = join(dir, 'rules3.bento.html')
    const own = await p.evaluate(() => window.bento.file())
    writeFileSync(file3, own.replace(blockOf(own), () => `\n${newer.replace(/</g, '\\u003c')}\n`))
    const l = await fresh(pathToFileURL(file3).href)
    const locked = await state(l.p)
    await l.p.evaluate(() => { window.bento.select(['a']); window.bento.canvas.nudge(40, 0) })
    const same = JSON.parse(blockOf(await l.p.evaluate(() => window.bento.file())))
    ok(locked.ro && locked.router === 3 && same.router === 3 && same.pages[0].shapes[0].x === 0 && /newer/.test(await l.p.locator('.d-status').textContent()), `opened as a file it is shown, locked (${JSON.stringify(locked)})`)
    await l.ctx.close()

    // a copy this browser kept: ours is offered, a newer build's is not, and opening the file does not delete it
    const file0 = join(dir, 'kept.bento.html')
    writeFileSync(file0, own)
    const k = await fresh(pathToFileURL(file0).href)
    await k.p.evaluate(() => { window.bento.store.changeDoc(() => { window.bento.doc.title = 'Kept title' }) })
    const record = async (q, set) => q.evaluate(async ([id, set]) => {
      for (const { name } of await indexedDB.databases()) {
        const db = await new Promise((r, j) => { const o = indexedDB.open(name); o.onsuccess = () => r(o.result); o.onerror = () => j(o.error) })
        try {
          if (!db.objectStoreNames.contains('recovery')) continue
          const st = db.transaction('recovery', set ? 'readwrite' : 'readonly').objectStore('recovery')
          const ask = (r) => new Promise((y, z) => { r.onsuccess = () => y(r.result); r.onerror = () => z(r.error) })
          const row = await ask(st.get(id))
          if (!row) continue
          if (set) { const d = JSON.parse(row.json); d.router = set; row.json = JSON.stringify(d); await ask(st.put(row)) }
          return JSON.parse(row.json).router
        } finally { db.close() }
      }
      return null
    }, [await q.evaluate(() => window.bento.doc.docId), set])
    let wrote = null
    for (let i = 0; i < 40 && wrote === null; i++) { await k.p.waitForTimeout(200); wrote = await record(k.p) }
    const offered = async () => {
      const q = await k.ctx.newPage()
      await q.goto(pathToFileURL(file0).href)
      await q.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
      const shown = await q.waitForSelector('.d-note', { timeout: 1500 }).then(() => true, () => false)
      if (shown) { await q.locator('.d-note').getByRole('button', { name: 'Restore' }).click(); await frames(q) }
      const t = await q.evaluate(() => [window.bento.doc.title, window.bento.doc.router])
      const there = await record(q)
      await q.close({ runBeforeUnload: false })
      return [shown, ...t, there]
    }
    const ours = await offered()
    const changed = await record(k.p, 3)
    const theirs = await offered()
    ok(wrote === 2 && ours[0] && ours[1] === 'Kept title' && changed === 3 && !theirs[0] && theirs[1] !== 'Kept title' && theirs[2] === 2 && theirs[3] === 3,
      `a kept copy of ours is offered and restores; a newer build's is not offered, and not thrown away by opening the file (${JSON.stringify([wrote, ours, changed, theirs])})`)
    ok([...requests, ...o.requests, ...l.requests, ...k.requests].length === 0 && [...errors, ...o.errors, ...l.errors, ...k.errors].length === 0, `no request and no page error (${JSON.stringify([errors, o.errors, l.errors, k.errors])})`)
    await k.ctx.close()
    await ctx.close()
  }

  // ──────────────────────────── T. the right-click menu, the palette, the sheet
  if (section('T. commands: the menu, the palette, the sheet, lock')) {
    const { ctx, p, requests, errors } = await fresh()
    // a build without the feature fails a row here rather than stopping the rig
    try {
      const menuRows = () => p.evaluate(() => [...document.querySelectorAll('.d-ctx-root .d-ctx-item')].map((b) => b.dataset.cmd ?? b.querySelector('.d-ctx-text').textContent))
      const menuOpen = () => p.evaluate(() => document.querySelectorAll('.d-ctx').length)
      const sel = () => p.evaluate(() => [...window.bento.store.selection])
      const cam = () => p.evaluate(() => ({ ...window.bento.canvas.cam }))
      const clickRow = async (cmd) => {
        const r = await p.evaluate((cmd) => { const b = document.querySelector(`.d-ctx [data-cmd="${cmd}"]`); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 } }, cmd)
        if (!r) return false
        await p.mouse.click(r.x, r.y)
        await frames(p)
        return true
      }

      // a right-click on a shape: it is selected, and the menu is a shape's
      let check = await midOf(p, 'check')
      await p.mouse.click(check.x, check.y, { button: 'right' })
      await frames(p)
      const rows = await menuRows()
      ok(JSON.stringify(await sel()) === '["check"]' && JSON.stringify(rows) === JSON.stringify(['edit-label', 'Change shape', 'cut', 'copy', 'paste', 'duplicate', 'Arrange', 'front', 'back', 'lock', 'fit-selection', 'delete']),
        `a right-click on a shape selects it and opens a shape's menu (${JSON.stringify(rows)})`)
      const n0 = (await items(p)).length
      const depth0 = await p.evaluate(() => window.bento.store.undoDepth)
      ok(await clickRow('duplicate'), 'its Duplicate row is pressed')
      const after = await items(p)
      const copy = after.find((x) => !['check'].includes(x.id) && x.text === 'Validate cart')
      ok(after.length === n0 + 1 && !!copy && (await sel())[0] === copy.id && await menuOpen() === 0 && await p.evaluate(() => window.bento.store.undoDepth) === depth0 + 1,
        `it made one copy, selected it, in one undo step, and the menu closed (${after.length - n0} new)`)
      await p.keyboard.press('Control+z')
      await frames(p)

      // a right-drag pans and opens nothing
      const c0 = await cam()
      await p.mouse.move(1200, 760)
      await p.mouse.down({ button: 'right' })
      for (let i = 1; i <= 6; i++) await p.mouse.move(1200 - i * 20, 760 - i * 10)
      await p.mouse.up({ button: 'right' })
      await frames(p)
      const c1 = await cam()
      ok(c1.x > c0.x + 50 && await menuOpen() === 0, `a right-drag pans the canvas and opens no menu (${c0.x} → ${c1.x})`)

      // on empty paper: the paper's menu, and Add here puts a shape where it was opened
      const spot = { x: 1180, y: 720 }
      const page = await p.evaluate((s) => window.bento.canvas.toPage(s.x, s.y), spot)
      await p.mouse.click(spot.x, spot.y, { button: 'right' })
      await frames(p)
      const paper = await menuRows()
      ok(paper[0] === 'paste' && paper.includes('select-all') && paper.includes('fit') && paper.includes('shortcuts') && (await sel()).length === 0,
        `a right-click on empty paper clears the selection and opens the paper's menu (${JSON.stringify(paper)})`)
      const sub = await p.evaluate(() => { const b = document.querySelector('.d-ctx-root [aria-haspopup="menu"]'); const r = b?.getBoundingClientRect(); return r ? { x: r.x + 30, y: r.y + r.height / 2 } : { x: 1, y: 1 } })
      await p.mouse.move(sub.x, sub.y)
      await frames(p)
      ok(await clickRow('add-ellipse'), 'Add here › Ellipse is reached by pointing')
      const made = (await items(p)).find((x) => x.kind === 'ellipse')
      ok(!!made && Math.abs(made.x + made.w / 2 - page.x) <= 8 && Math.abs(made.y + made.h / 2 - page.y) <= 8 && (await sel())[0] === made.id,
        `the ellipse is centred where the menu was opened (${made && [made.x + made.w / 2, made.y + made.h / 2]} vs ${[Math.round(page.x), Math.round(page.y)]})`)
      await p.keyboard.press('Delete')

      // on a connector: its route and tips, by keyboard inside the menu
      const e5 = await toClient(p, { x: 544, y: 364 })
      await p.mouse.click(e5.x, e5.y, { button: 'right' })
      await frames(p)
      const erows = await menuRows()
      ok(JSON.stringify(await sel()) === '["e5"]' && erows.includes('Route') && erows.includes('End tip') && erows.at(-1) === 'delete', `a right-click on a connector opens a connector's menu (${JSON.stringify(erows)})`)
      await p.evaluate(() => [...document.querySelectorAll('.d-ctx-root .d-ctx-item')].find((b) => b.textContent.startsWith('Route'))?.focus())
      await p.keyboard.press('ArrowRight')
      await frames(p)
      const radios = await p.evaluate(() => [...document.querySelectorAll('.d-ctx[data-level="1"] [role="menuitemradio"]')].map((b) => `${b.dataset.cmd}:${b.getAttribute('aria-checked')}`))
      const focused = await p.evaluate(() => document.activeElement?.dataset.cmd)
      ok(JSON.stringify(radios) === JSON.stringify(['route-elbow:true', 'route-straight:false', 'route-curve:false']) && focused === 'route-elbow',
        `→ opens the Route submenu at its first row, Elbow marked as the route (${JSON.stringify(radios)}, focus ${focused})`)
      await p.keyboard.press('ArrowDown')
      await p.keyboard.press('Enter')
      await frames(p)
      ok((await item(p, 'e5')).route === 'straight' && await menuOpen() === 0, 'the arrows and Enter choose Straight, and the menu closes')
      ok(await p.evaluate(() => document.activeElement === window.bento.canvas.root), 'the focus is back on the canvas')

      // the keyboard: Shift+F10 opens the selection's menu at the selection
      await p.evaluate(() => window.bento.select(['pay']))
      await p.evaluate(() => window.bento.canvas.root.focus())
      await p.keyboard.press('Shift+F10')
      await frames(p)
      const kb = await p.evaluate(() => {
        const m = document.querySelector('.d-ctx-root')?.getBoundingClientRect()
        const n = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === 'pay').getBoundingClientRect()
        return { first: document.activeElement?.dataset.cmd, m: m && { x: m.x, y: m.y, b: m.bottom }, n: { l: n.left, r: n.right, t: n.top, b: n.bottom } }
      })
      const under = kb.m && kb.m.y >= kb.n.b - 1 && kb.m.y <= kb.n.b + 40
      const over = kb.m && kb.m.b <= kb.n.t + 1 && kb.m.b >= kb.n.t - 40
      ok(kb.first === 'edit-label' && (under || over) && kb.m.x >= kb.n.l - 1 && kb.m.x <= kb.n.r,
        `Shift+F10 opens the menu by the selected shape (under it, or above it when there is no room), never over it, its first row focused (${JSON.stringify(kb)})`)
      await p.keyboard.press('Escape')
      await frames(p)
      ok(await menuOpen() === 0 && JSON.stringify(await sel()) === '["pay"]' && await p.evaluate(() => document.activeElement === window.bento.canvas.root),
        'Escape closes the menu and only the menu: the selection stays, and the canvas has the focus')

      // lock: by the menu, a badge on the overlay, and it holds still
      await p.keyboard.press('1')
      await frames(p)
      check = await midOf(p, 'check')
      await p.mouse.click(check.x, check.y, { button: 'right' })
      await frames(p)
      await clickRow('lock')
      const locked = await item(p, 'check')
      const badge = await p.evaluate(() => { const b = document.querySelector('.d-overlay .d-lock'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width } })
      const box = await rectOf(p, 'check')
      ok(locked.locked === true && !!badge && near(badge.x, box.x + box.w, 2) && near(badge.y, box.y, 2) && badge.w >= 14,
        `Lock sets locked, and a lock badge sits on the shape's top right corner (${JSON.stringify([badge, box])})`)
      const handles = await p.evaluate(() => document.querySelectorAll('.d-overlay .d-h').length)
      ok(handles === 0, `a locked shape offers no handle to size, turn or connect it (${handles})`)
      await drag(p, check, { x: check.x + 120, y: check.y + 60 })
      const still = await item(p, 'check')
      await p.keyboard.press('Delete')
      await p.keyboard.press('Enter')
      await frames(p)
      ok(still.x === locked.x && still.y === locked.y && !!(await item(p, 'check')) && await p.evaluate(() => !document.querySelector('.d-edit')),
        'it cannot be dragged, deleted or edited, but it stays selected')
      await p.mouse.click(check.x, check.y, { button: 'right' })
      await frames(p)
      const unlockRow = await p.evaluate(() => document.querySelector('.d-ctx [data-cmd="lock"] .d-ctx-text')?.textContent)
      const offRows = await p.evaluate(() => [...document.querySelectorAll('.d-ctx [data-cmd]:disabled')].map((b) => b.dataset.cmd))
      ok(unlockRow === 'Unlock' && JSON.stringify(offRows) === JSON.stringify(['edit-label', 'cut', 'copy', 'duplicate', 'delete']),
        `its menu offers Unlock, and dims what a locked shape refuses (${unlockRow}; ${JSON.stringify(offRows)})`)
      await p.keyboard.press('Escape')
      await p.keyboard.press('Control+Shift+L')
      await frames(p)
      ok(!('locked' in (await item(p, 'check'))) && await p.evaluate(() => !document.querySelector('.d-overlay .d-lock')), '⇧⌘L unlocks it, and the badge goes')
      const ldepth = await p.evaluate(() => window.bento.store.undoDepth)
      await p.keyboard.press('Control+z')
      ok((await item(p, 'check')).locked === true && await p.evaluate(() => window.bento.store.undoDepth) === ldepth - 1, 'undo locks it again, in one step')
      await p.keyboard.press('Control+z')

      // the palette
      await p.evaluate(() => window.bento.select(['check']))
      await p.evaluate(() => window.bento.canvas.root.focus())
      const order0 = (await items(p)).map((x) => x.id)
      await p.keyboard.press('Control+k')
      await frames(p)
      const pal = await p.evaluate(() => ({ open: !!document.querySelector('.d-cmdk'), focus: document.activeElement?.className, n: document.querySelectorAll('.d-cmdk-row').length }))
      ok(pal.open && pal.focus === 'd-cmdk-input' && pal.n > 20, `⌘K opens the palette with its field focused (${JSON.stringify(pal)})`)
      await p.keyboard.type('bring front')
      const top = await p.evaluate(() => document.querySelector('.d-cmdk-row[aria-selected="true"]')?.dataset.cmd)
      await p.keyboard.press('Enter')
      await frames(p)
      const order1 = (await items(p)).map((x) => x.id)
      ok(top === 'front' && order1.at(-1) === 'check' && order0.at(-1) !== 'check' && await p.evaluate(() => !document.querySelector('.d-cmdk') && document.activeElement === window.bento.canvas.root),
        `"bring front" and Enter bring the shape to the front, close the palette and give the focus back (${top})`)
      await p.keyboard.press('/')
      await frames(p)
      await p.keyboard.type('zzzq')
      const none = await p.evaluate(() => document.querySelector('.d-cmdk-empty')?.textContent)
      await p.keyboard.press('Escape')
      ok(none === 'No command matches.' && await p.evaluate(() => !document.querySelector('.d-cmdk')), `/ opens it too; nothing found says so; Escape closes it (${none})`)
      await p.click('.d-title')
      await p.keyboard.press('End')
      await p.keyboard.type('/?')
      ok(await p.evaluate(() => !document.querySelector('.d-cmdk, .bkd-overlay') && document.querySelector('.d-title').value.endsWith('/?')), '/ and ? typed in the title are characters')
      await p.keyboard.press('Escape')
      await p.evaluate(() => { const t = document.querySelector('.d-title'); t.value = t.value.replace(/\/\?$/, ''); window.bento.canvas.root.focus() })

      // the sheet: every key the commands print, and the canvas's own
      await p.keyboard.press('?')
      await frames(p)
      const sheet = await p.evaluate(() => ({
        title: document.querySelector('[role="dialog"] h2')?.textContent, rows: document.querySelectorAll('.d-keysheet-row').length,
        keyed: window.bento.commands.list().filter((c) => c.keys.length).length,
        dup: [...document.querySelectorAll('.d-keysheet-row')].find((r) => r.querySelector('.d-keysheet-name').textContent === 'Duplicate')?.querySelector('.d-keys').textContent,
        groups: [...document.querySelectorAll('.d-keysheet-group h3')].map((h) => h.textContent),
      }))
      ok(sheet.title === 'Keyboard shortcuts' && sheet.rows === sheet.keyed + 11 && sheet.dup === 'CtrlD' && sheet.groups.join() === 'Tools,Edit,Connectors,Arrange,View,File,Help',
        `? opens the sheet: every command with keys and eleven gestures, by group (${JSON.stringify(sheet)})`)
      await p.keyboard.type('ctrl shift l')
      const found = await p.evaluate(() => [...document.querySelectorAll('.d-keysheet-row .d-keysheet-name')].map((n) => n.textContent))
      ok(JSON.stringify(found) === '["Lock or unlock"]', `its field finds a row by its keys (${JSON.stringify(found)})`)
      await p.keyboard.press('Escape')
      ok(await p.evaluate(() => !!document.querySelector('.bkd-overlay') && document.querySelector('.d-keysheet-search')?.value === ''), 'Escape empties the field first')
      await p.keyboard.press('Escape')
      ok(await p.evaluate(() => !document.querySelector('.bkd-overlay') && document.activeElement === window.bento.canvas.root), 'and then closes the sheet, the focus back on the canvas')

      // the tool letters
      await p.keyboard.press('Escape')
      await p.keyboard.press('r')
      const at = { x: 1150, y: 780 }
      const where = await p.evaluate((s) => window.bento.canvas.toPage(s.x, s.y), at)
      await p.mouse.click(at.x, at.y)
      await frames(p)
      const r = (await items(p)).find((x) => x.kind === 'rect' && Math.abs(x.x + x.w / 2 - where.x) < 16 && Math.abs(x.y + x.h / 2 - where.y) < 16)
      await p.keyboard.press('a')
      const tool = await p.evaluate(() => window.bento.canvas.tool.t)
      ok(!!r && tool === 'edge', `R then a click places a rectangle; A takes the connector (${JSON.stringify(r && [r.x, r.y])}, ${tool})`)
      await p.keyboard.press('Escape')

      // a long press with a finger opens the menu, and moves nothing
      const sorry = await midOf(p, 'sorry')
      const s0 = await item(p, 'sorry')
      await p.evaluate((q) => window.bento.canvas.root.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: q.x, clientY: q.y, button: 0, buttons: 1, bubbles: true, cancelable: true })), sorry)
      await p.evaluate((q) => window.bento.canvas.root.dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: q.x + 3, clientY: q.y + 2, button: -1, buttons: 1, bubbles: true, cancelable: true })), sorry)
      await p.waitForTimeout(700)
      const lp = await menuRows()
      await p.evaluate((q) => window.bento.canvas.root.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: q.x + 3, clientY: q.y + 2, button: 0, buttons: 0, bubbles: true, cancelable: true })), sorry)
      await frames(p)
      const s1 = await item(p, 'sorry')
      ok(lp[0] === 'edit-label' && JSON.stringify(await sel()) === '["sorry"]' && s1.x === s0.x && s1.y === s0.y && await menuOpen() === 1,
        `a finger held still opens the shape's menu, moves nothing, and the menu stays when it lifts (${JSON.stringify(lp.slice(0, 2))})`)
      await p.keyboard.press('Escape')

      // a French keyboard types 1 with Shift: it still fits the page
      const camKept = await cam()
      await p.evaluate(() => window.bento.canvas.setCamera({ x: 9000, y: 9000, z: 0.5 }))
      await p.evaluate(() => { const r = window.bento.canvas.root; r.focus(); r.dispatchEvent(new KeyboardEvent('keydown', { key: '1', code: 'Digit1', shiftKey: true, bubbles: true, cancelable: true })) })
      await frames(p)
      const fitCam = await cam()
      ok(fitCam.x < 5000 && fitCam.z !== 0.5, `Shift+1, the 1 of a French keyboard, fits the page (${JSON.stringify(fitCam)})`)
      await p.evaluate((c) => window.bento.canvas.setCamera(c), camKept)
      await frames(p)
      check = await midOf(p, 'check')

      // a menu is for one page: when the page changes under it, it closes
      await p.mouse.click(check.x, check.y, { button: 'right' })
      await frames(p)
      const openBefore = await menuOpen()
      const page0 = await p.evaluate(() => window.bento.store.pageId)
      await p.evaluate(() => window.bento.commands.run('add-page'))
      await frames(p)
      const page1 = await p.evaluate(() => window.bento.store.pageId)
      ok(openBefore === 1 && page1 !== page0 && await menuOpen() === 0, `another page closes the menu opened on this one (${openBefore} open, then ${await menuOpen()})`)
      await p.evaluate(() => window.bento.store.undo())
      await frames(p)
      if (await p.evaluate(() => window.bento.store.pageId) !== page0) await p.evaluate((id) => window.bento.store.openPage(id), page0)
      await frames(p)

      // in the audit language every word of the menu, the palette and the sheet is wrapped
      await p.evaluate(() => window.bento.i18n.setLocale('x-pseudo'))
      const loose = []
      await p.mouse.click(check.x, check.y, { button: 'right' })
      await frames(p)
      const words = () => p.evaluate(() => {
        const out = []
        for (const n of document.querySelectorAll('.d-ctx *, .d-cmdk *, .bkd-overlay *')) {
          if (n.tagName === 'KBD') continue
          for (const a of ['aria-label', 'placeholder', 'title']) if (n.getAttribute(a)) out.push(n.getAttribute(a))
          for (const c of n.childNodes) if (c.nodeType === 3 && c.data.trim()) out.push(c.data.trim())
        }
        return out
      })
      const plain = (x) => !x.includes('⟦') && !/^(✓|›|or)$/.test(x)
      for (const w of await words()) if (plain(w)) loose.push(w)
      await p.keyboard.press('Escape')
      await p.keyboard.press('Control+k')
      for (const w of await words()) if (plain(w)) loose.push(w)
      await p.keyboard.press('Escape')
      await p.keyboard.press('?')
      const sheetWords = await words()
      for (const w of sheetWords) if (plain(w) && !/^[A-Za-z]$/.test(w)) loose.push(w)
      await p.keyboard.press('Escape')
      ok(sheetWords.length > 50 && loose.length === 0, `in the audit language every word of the menu, the palette and the sheet goes through t() (not: ${JSON.stringify(loose)})`)
      ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    } catch (e) { ok(false, `section T stopped: ${e.message.split('\n')[0]}`) }
    await ctx.close()
  }

  // ──────────────────────────────────────────── U. arrange and groups
  if (section('U. arrange and groups')) {
    const { ctx, p, requests, errors } = await fresh()
    // a build without the feature fails a row here rather than stopping the rig
    try {
      const R = (id, x, y, w, h, over = {}) => ({ id, kind: 'rect', x, y, w, h, text: id.toUpperCase(), ...over })
      await p.evaluate((shapes) => window.bento.loadDoc(JSON.stringify({ format: 'bento/draw', version: 1, docId: 'arr', title: 'Arrange', router: 2, pages: [{ id: 'p-1', name: 'P', shapes }] })), [
        R('a', 0, 0, 100, 60), R('b', 200, 40, 60, 100), R('c', 400, 10, 80, 40),
        { id: 'ab', kind: 'edge', from: { el: 'a', x: 100, y: 30 }, to: { el: 'b', x: 200, y: 90 } },
        R('z', 0, 400, 80, 80), { id: 'F', kind: 'frame', x: 600, y: 300, w: 300, h: 200, text: 'Frame' }, R('s', 650, 350, 40, 40),
      ])
      await p.waitForTimeout(100)
      await frames(p)
      const sel = () => p.evaluate(() => [...window.bento.store.selection].sort())
      const xs = async (...ids) => { const all = await items(p); return ids.map((id) => { const s = all.find((x) => x.id === id); return [s.x, s.y] }) }
      const openSub = async (name) => {
        const r = await p.evaluate((name) => { const b = [...document.querySelectorAll('.d-ctx-root .d-ctx-item')].find((x) => x.querySelector('.d-ctx-text').textContent === name); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.x + 30, y: q.y + q.height / 2 } }, name)
        if (r) { await p.mouse.move(r.x, r.y); await frames(p) }
        return !!r
      }
      const clickRow = async (cmd) => {
        const r = await p.evaluate((cmd) => { const b = document.querySelector(`.d-ctx [data-cmd="${cmd}"]`); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 } }, cmd)
        if (r) { await p.mouse.click(r.x, r.y); await frames(p) }
        return !!r
      }

      // a marquee, then Arrange › Align top from the right-click menu
      const m0 = await toClient(p, { x: -30, y: -30 }), m1 = await toClient(p, { x: 520, y: 180 })
      await drag(p, m0, m1)
      ok(JSON.stringify(await sel()) === JSON.stringify(['a', 'ab', 'b', 'c']), `a marquee takes the three shapes and their connector (${JSON.stringify(await sel())})`)
      const depth0 = await p.evaluate(() => window.bento.store.undoDepth)
      const bm = await midOf(p, 'b')
      await p.mouse.click(bm.x, bm.y, { button: 'right' })
      await frames(p)
      ok(await openSub('Arrange') && await clickRow('align-top'), 'a right-click on the selection offers Arrange › Align top')
      const tops = await Promise.all(['a', 'b', 'c'].map((id) => rectOf(p, id)))
      ok(JSON.stringify(await xs('a', 'b', 'c')) === JSON.stringify([[0, 0], [200, 0], [400, 0]]) && tops.every((r) => near(r.y, tops[0].y, 1))
        && await p.evaluate(() => window.bento.store.undoDepth) === depth0 + 1,
        `they line up at the top, in the model and on screen, in one undo step (${JSON.stringify(tops.map((r) => Math.round(r.y)))})`)

      // by keyboard: distribute across, equal gaps on screen
      await p.keyboard.press('Alt+Shift+X')
      await frames(p)
      const rs = await Promise.all(['a', 'b', 'c'].map((id) => rectOf(p, id)))
      const g1 = rs[1].x - (rs[0].x + rs[0].w), g2 = rs[2].x - (rs[1].x + rs[1].w)
      ok(JSON.stringify(await xs('a', 'b', 'c')) === JSON.stringify([[0, 0], [220, 0], [400, 0]]) && near(g1, g2, 1) && g1 > 10,
        `Alt+Shift+X spaces them with equal gaps (${Math.round(g1)} and ${Math.round(g2)} px on screen)`)

      // group, and what a click, a drag, a double-click and Ctrl-click do to it
      await p.keyboard.press('Control+g')
      await frames(p)
      const grp = await p.evaluate(() => { const ids = ['a', 'b', 'c', 'ab']; const g = window.bento.store.page.shapes.find((s) => s.id === 'a').group; return { g, all: ids.every((id) => window.bento.store.page.shapes.find((s) => s.id === id).group === g), z: window.bento.store.page.shapes.find((s) => s.id === 'z').group } })
      const gb = await p.evaluate(() => { const r = document.querySelector('.d-overlay .d-group-box')?.getBoundingClientRect(); return r && { x: r.x, y: r.y, r: r.right, b: r.bottom } })
      const ra = await rectOf(p, 'a'), rc = await rectOf(p, 'c'), rb = await rectOf(p, 'b')
      ok(typeof grp.g === 'string' && grp.all && grp.z === undefined, `⌘G gives the four one group (${JSON.stringify(grp)})`)
      ok(!!gb && gb.x < ra.x && gb.r > rc.x + rc.w && gb.y < ra.y && gb.b > rb.y + rb.h, 'and one dashed box is drawn around all of it')
      await p.keyboard.press('Escape')
      const am = await midOf(p, 'a')
      await p.mouse.click(am.x, am.y)
      await frames(p)
      ok(JSON.stringify(await sel()) === JSON.stringify(['a', 'ab', 'b', 'c']), 'a click on one member selects the whole group')
      const before = await xs('a', 'b', 'c')
      await drag(p, am, { x: am.x + 60, y: am.y + 40 })
      const after = await xs('a', 'b', 'c')
      const dx = after[0][0] - before[0][0], dy = after[0][1] - before[0][1]
      ok(dx > 0 && dy > 0 && after.every((q, i) => q[0] - before[i][0] === dx && q[1] - before[i][1] === dy), `a drag moves the group as one (${dx}, ${dy})`)
      const bm2 = await midOf(p, 'b')
      await p.mouse.dblclick(bm2.x, bm2.y)
      await frames(p)
      const one = await sel()
      const noEdit = await p.evaluate(() => !document.querySelector('.d-edit'))
      await p.mouse.dblclick(bm2.x, bm2.y)
      await frames(p)
      const editing = await p.evaluate(() => !!document.querySelector('.d-edit'))
      ok(JSON.stringify(one) === '["b"]' && noEdit && editing, `a double-click picks the member; the next one edits its text (${JSON.stringify(one)}, ${noEdit}, ${editing})`)
      await p.keyboard.press('Escape')
      await p.keyboard.press('Escape')
      const cm = await midOf(p, 'c')
      await p.keyboard.down('Control')
      await p.mouse.click(cm.x, cm.y)
      await p.keyboard.up('Control')
      await frames(p)
      ok(JSON.stringify(await sel()) === '["c"]', `Ctrl-click picks one member (${JSON.stringify(await sel())})`)
      // and with the whole group already selected, Ctrl-click still picks the one
      await p.keyboard.press('Escape')
      await p.mouse.click(cm.x, cm.y)
      await frames(p)
      const whole = await sel()
      const am2 = await midOf(p, 'a')
      await p.keyboard.down('Control')
      await p.mouse.click(am2.x, am2.y)
      await p.keyboard.up('Control')
      await frames(p)
      ok(JSON.stringify(whole) === JSON.stringify(['a', 'ab', 'b', 'c']) && JSON.stringify(await sel()) === '["a"]',
        `Ctrl-click inside the selected group picks that member out of it (${JSON.stringify(whole)} → ${JSON.stringify(await sel())})`)
      await p.keyboard.press('Escape')

      // a copy of a group is a group of its own
      await p.mouse.click(am.x + 60, am.y + 40)
      await p.keyboard.press('Control+d')
      await frames(p)
      const copies = await p.evaluate(() => { const s = window.bento.store; return [...s.selection].map((id) => s.page.shapes.find((x) => x.id === id).group) })
      ok(copies.length === 4 && new Set(copies).size === 1 && copies[0] !== grp.g, `⌘D on a group makes a new group of copies (${JSON.stringify([...new Set(copies)])})`)
      await p.keyboard.press('Control+z')
      await frames(p)

      // ungroup, and undo
      await p.mouse.click(am.x + 60, am.y + 40)
      await p.keyboard.press('Control+Shift+G')
      await frames(p)
      await p.keyboard.press('Escape')
      await p.mouse.click(am.x + 60, am.y + 40)
      await frames(p)
      const lone = await sel()
      await p.keyboard.press('Control+z')
      await frames(p)
      ok(JSON.stringify(lone) === '["a"]' && await p.evaluate((g) => ['a', 'b', 'c', 'ab'].every((id) => window.bento.store.page.shapes.find((s) => s.id === id).group === g), grp.g),
        `⇧⌘G ungroups (a click then takes one shape), and undo groups them again (${JSON.stringify(lone)})`)

      // one shape lines up in its frame; outside one, Arrange is not offered
      const sm = await midOf(p, 's')
      await p.mouse.click(sm.x, sm.y, { button: 'right' })
      await frames(p)
      ok(await openSub('Arrange') && await clickRow('align-right'), 'a shape in a frame offers Arrange › Align right')
      ok(JSON.stringify(await xs('s')) === JSON.stringify([[860, 350]]), `it lines up with the frame's right side (${JSON.stringify(await xs('s'))})`)
      const zm = await midOf(p, 'z')
      await p.mouse.click(zm.x, zm.y, { button: 'right' })
      await frames(p)
      const zrows = await p.evaluate(() => [...document.querySelectorAll('.d-ctx-root .d-ctx-text')].map((n) => n.textContent))
      ok(!zrows.includes('Arrange') && zrows.includes('Duplicate'), `a shape on its own has no Arrange submenu: nothing in it would apply (${JSON.stringify(zrows)})`)
      await p.keyboard.press('Escape')

      // the palette reaches them too, and the saved file keeps the groups
      await p.evaluate(() => window.bento.select(['a', 'z', 's']))
      await p.evaluate(() => window.bento.canvas.root.focus())
      await p.keyboard.press('Control+k')
      await p.keyboard.type('arrange in a grid')
      await p.keyboard.press('Enter')
      await frames(p)
      const tidied = await xs('z', 's')
      ok(tidied[0][0] !== 0 || tidied[0][1] !== 400, `the palette finds and runs Arrange in a grid (${JSON.stringify(tidied)})`)
      const saved = await p.evaluate(() => window.bento.file())
      const block = JSON.parse(blockOf(saved).replace(/\\u003c/g, '<'))
      const kept = block.pages[0].shapes.filter((s) => s.group === grp.g).map((s) => s.id).sort()
      ok(JSON.stringify(kept) === JSON.stringify(['a', 'ab', 'b', 'c']), `the saved file keeps the group on each member (${JSON.stringify(kept)})`)
      ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    } catch (e) { ok(false, `section U stopped: ${e.message.split('\n')[0]}`) }
    await ctx.close()
  }

  // ──────────────────────────── Ub. the arrange keys, clear of the browser's
  if (section('Ub. the arrange keys, clear of the browser\'s')) {
    const { ctx, p, requests, errors } = await fresh()
    try {
      const R = (id, x, y, w, h) => ({ id, kind: 'rect', x, y, w, h, text: id.toUpperCase() })
      await p.evaluate((shapes) => window.bento.loadDoc(JSON.stringify({ format: 'bento/draw', version: 1, docId: 'arr2', title: 'Arrange', router: 2, pages: [{ id: 'p-1', name: 'P', shapes }] })), [
        R('a', 0, 0, 100, 60), R('b', 200, 40, 60, 100), R('c', 400, 10, 80, 40),
      ])
      await p.waitForTimeout(100)
      await frames(p)
      // what the app did with a press: a listener after the app's, on the window
      await p.evaluate(() => { window.__held = []; addEventListener('keydown', (e) => { if (e.altKey && e.key !== 'Alt' && e.key !== 'Shift') window.__held.push(e.defaultPrevented) }) })
      const rights = async () => Promise.all(['a', 'b', 'c'].map(async (id) => { const r = await rectOf(p, id); return Math.round(r.x + r.w) }))
      await p.evaluate(() => { window.bento.select(['a', 'b', 'c']); window.bento.canvas.root.focus() })
      await frames(p)
      const before = await rights()
      const depth = await p.evaluate(() => window.bento.store.undoDepth)
      for (const k of ['Alt+D', 'Alt+H', 'Alt+V', 'Alt+S']) await p.keyboard.press(k)
      await frames(p)
      const held = await p.evaluate(() => window.__held.splice(0))
      ok(JSON.stringify(await rights()) === JSON.stringify(before) && await p.evaluate(() => window.bento.store.undoDepth) === depth && held.length === 4 && held.every((x) => !x),
        `Alt+D, H, V and S are left to the browser: nothing moves and no press is held back (${JSON.stringify(held)})`)
      await p.evaluate(() => window.bento.canvas.root.focus())
      await p.keyboard.press('Alt+Shift+D')
      await frames(p)
      const after = await rights()
      ok(after.every((x) => near(x, after[0], 1)) && after[0] !== before[0],
        `Alt+Shift+D lines their right sides up on screen (${JSON.stringify(before)} → ${JSON.stringify(after)})`)
      // the sheet says what the keys are, and the grid is not a "Tidy"
      await p.keyboard.press('?')
      await frames(p)
      const sheet = await p.evaluate(() => [...document.querySelectorAll('.bkd-overlay [aria-label]')].map((n) => n.getAttribute('aria-label')))
      const line = (w) => sheet.find((x) => x.startsWith(`${w}:`)) ?? ''
      ok(/Shift Alt T$/.test(line('Arrange in a grid')) && /Shift Alt D$/.test(line('Align right')) && /Shift Alt X$/.test(line('Distribute horizontally')) && !sheet.some((x) => /^Tidy/.test(x)),
        `the sheet lists Arrange in a grid, Align right and Distribute with Shift+Alt (${JSON.stringify([line('Arrange in a grid'), line('Align right'), line('Distribute horizontally')])})`)
      await p.keyboard.press('Escape')
      ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    } catch (e) { ok(false, `section Ub stopped: ${e.message.split('\n')[0]}`) }
    await ctx.close()
  }

  // ───────────────────── Tb. keys from anywhere, the More menu, key hints
  if (section('Tb. keys from anywhere, the More menu in sections, key hints')) {
    const { ctx, p, requests, errors } = await fresh()
    const active = () => p.evaluate(() => { const a = document.activeElement; return a === document.body ? 'body' : a.classList.contains('d-canvas') ? 'canvas' : `${a.tagName}.${a.className}` })
    const tool = () => p.evaluate(() => JSON.stringify(window.bento.canvas.tool))
    const toSelect = async () => { await p.evaluate(() => window.bento.canvas.setTool({ t: 'select' })); await frames(p) }

    // the file has just opened: no click yet, and the keys already work
    ok(await active() === 'canvas', `the canvas has the focus once the drawing is open (${await active()})`)
    await p.keyboard.press('r')
    ok(await tool() === JSON.stringify({ t: 'place', kind: 'rect' }), `R, before any click, picks the rectangle (${await tool()})`)
    await toSelect()

    // the focus on <body>: a tool letter, Enter and a ⌘ chord are the canvas's
    await p.evaluate(() => document.activeElement.blur())
    await p.keyboard.press('o')
    ok(await tool() === JSON.stringify({ t: 'place', kind: 'ellipse' }) && await active() === 'canvas', `with the focus on <body>, O picks the ellipse and the canvas takes the focus (${await tool()}, ${await active()})`)
    await toSelect()
    await p.evaluate(() => { window.bento.select(['check']); document.activeElement.blur() })
    await frames(p)
    const n0 = (await items(p)).length
    await p.keyboard.press('Control+d')
    await frames(p)
    ok((await items(p)).length === n0 + 1, `with the focus on <body>, Ctrl+D duplicates the selection (${(await items(p)).length - n0} new)`)
    await p.keyboard.press('Control+z')
    await p.evaluate(() => { window.bento.select(['check']); document.activeElement.blur() })
    await frames(p)
    await p.keyboard.press('Enter')
    await frames(p)
    ok(await p.evaluate(() => !!document.querySelector('.d-canvas textarea')), 'with the focus on <body>, Enter edits the selected shape\'s text')
    await p.keyboard.press('Escape')
    await frames(p)
    // Tab on <body> stays the browser's: it selects no shape
    await p.evaluate(() => { window.bento.select([]); document.activeElement.blur() })
    await p.keyboard.press('Tab')
    await frames(p)
    ok((await p.evaluate(() => window.bento.store.selection.size)) === 0, 'Tab on <body> is left to the browser (no shape is selected)')

    // after a click on a button of the chrome: a letter is the canvas's, Enter the button's
    const zoomIn = await p.evaluate(() => { const b = [...document.querySelectorAll('.d-zoom .d-btn')].find((x) => x.getAttribute('aria-label') === 'Zoom in'); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
    await p.mouse.click(zoomIn.x, zoomIn.y)
    await frames(p)
    const z1 = await p.evaluate(() => window.bento.canvas.cam.z)
    const onButton = await active()
    await p.keyboard.press('Enter')
    await frames(p)
    const z2 = await p.evaluate(() => window.bento.canvas.cam.z)
    ok(onButton.startsWith('BUTTON') && z2 > z1 * 1.1, `Enter on a chrome button is still the button's (zoom ${z1.toFixed(2)} → ${z2.toFixed(2)}, focus ${onButton})`)
    await p.keyboard.press('t')
    ok(await tool() === JSON.stringify({ t: 'place', kind: 'text' }) && await active() === 'canvas', `after a click on a button, T picks the text tool and the canvas has the focus (${await tool()}, ${await active()})`)
    await toSelect()
    await p.keyboard.press('1')

    // a page added from the palette, or chosen from the pages menu, has the focus
    await p.evaluate(() => document.activeElement.blur())
    await p.keyboard.press('Control+k')
    await p.keyboard.type('add a page')
    await p.keyboard.press('Enter')
    await frames(p)
    const pages = await p.evaluate(() => window.bento.doc.pages.length)
    ok(pages === 2 && await active() === 'canvas', `a page added from the palette (opened from <body>) leaves the focus on the canvas (${pages} pages, ${await active()})`)
    await p.keyboard.press('n')
    ok(await tool() === JSON.stringify({ t: 'place', kind: 'sticky' }), `and N picks the sticky note at once (${await tool()})`)
    await toSelect()
    await p.setViewportSize({ width: 390, height: 800 })
    await frames(p)
    await p.click('.d-pagesel .bkm-trigger')
    const first = await p.evaluate(() => { const b = document.querySelector('.d-pagesel .bkm-menu .bkm-item'); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
    await p.mouse.click(first.x, first.y)
    await frames(p)
    ok(await p.evaluate(() => window.bento.store.pageId === window.bento.doc.pages[0].id) && await active() === 'canvas', `a page chosen from the pages menu leaves the focus on the canvas (${await active()})`)

    // the More menu: in sections, and every row within the window
    await p.setViewportSize({ width: 1440, height: 500 })
    await frames(p)
    await p.click('.d-bar [aria-label="More"]')
    await frames(p)
    const more = await p.evaluate(() => {
      const m = document.querySelector('.bkm-open > .bkm-menu')
      const r = m.getBoundingClientRect()
      return {
        bottom: r.bottom, vh: innerHeight, scrolls: m.scrollHeight > m.clientHeight && getComputedStyle(m).overflowY === 'auto',
        sections: [...m.querySelectorAll('.d-more-group')].map((g) => g.dataset.section),
        loose: [...m.querySelectorAll('.bkm-item')].filter((b) => !b.closest('.d-more-group')).length,
        named: [...m.querySelectorAll('.d-more-group')].every((g) => document.getElementById(g.getAttribute('aria-labelledby'))?.textContent),
        text: m.textContent,
      }
    })
    ok(more.bottom <= more.vh && more.scrolls, `the More menu ends inside a 500 px window and scrolls (bottom ${Math.round(more.bottom)} of ${more.vh})`)
    ok(JSON.stringify(more.sections) === JSON.stringify(['file', 'import', 'export', 'view', 'help']) && more.loose === 0 && more.named,
      `its rows are in named sections, in order (${JSON.stringify(more.sections)}, ${more.loose} outside one)`)
    await p.keyboard.press('ArrowUp') // from no row: the last
    await frames(p)
    const last = await p.evaluate(() => { const a = document.activeElement; const r = a.getBoundingClientRect(); return { text: a.textContent, top: r.top, bottom: r.bottom, vh: innerHeight } })
    ok(last.text === 'About bento/draw' && last.top >= 0 && last.bottom <= last.vh, `its last row, About, is reached by keyboard and is on screen (${JSON.stringify(last)})`)
    await p.keyboard.press('Enter')
    await frames(p)
    ok(await p.evaluate(() => !!document.querySelector('.bkd-overlay')), 'and it opens')
    await p.keyboard.press('Escape')
    await frames(p)
    // an 800 x 600 window wraps the bar onto two rows, so the button (and the
    // popup under it) sits lower: the menu still ends inside the window
    await p.setViewportSize({ width: 800, height: 600 })
    await frames(p)
    await p.click('.d-bar [aria-label="More"]')
    await frames(p)
    const low = await p.evaluate(() => {
      const t = document.querySelector('.d-bar [aria-label="More"]').getBoundingClientRect()
      const m = document.querySelector('.bkm-open > .bkm-menu').getBoundingClientRect()
      return { trigger: Math.round(t.bottom), bottom: Math.round(m.bottom), vh: innerHeight }
    })
    ok(low.bottom <= low.vh, `with the bar on two rows the More menu still ends inside the window (${JSON.stringify(low)})`)
    await p.keyboard.press('Escape')
    await p.setViewportSize({ width: 1440, height: 500 })
    await frames(p)

    // one way of writing a key, and never ⌘ off a Mac
    await p.click('.d-bar [aria-label="More"]')
    const hints = await p.evaluate(() => [...document.querySelectorAll('.bkm-open .d-more-key')].map((k) => k.textContent))
    const labels = await p.evaluate(() => [...document.querySelectorAll('[aria-label], [title]')].flatMap((n) => [n.getAttribute('aria-label'), n.getAttribute('title')]).filter(Boolean))
    ok(JSON.stringify(hints) === JSON.stringify(['Ctrl+Shift+S', 'Ctrl+K', '?']) && !/[⌘⇧]/.test(more.text) && !/\(⌘/.test(more.text),
      `the More menu shows keys at the end of a row, as the right-click menu does (${JSON.stringify(hints)})`)
    ok(labels.every((l) => !/[⌘⇧]/.test(l)) && labels.includes('Undo (Ctrl+Z)'), `no name or tooltip says ⌘ off a Mac; Undo says Ctrl+Z (${JSON.stringify(labels.filter((l) => /[⌘⇧]|Ctrl/.test(l)))})`)
    await p.keyboard.press('Escape')
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()

    // a touch-only device shows no key hints, a tablet's wide window too
    {
      const tctx = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true })
      const tp = await tctx.newPage()
      await tp.goto(SHELL_URL)
      await tp.waitForFunction(() => window.bento?.doc)
      await frames(tp)
      const coarse = await tp.evaluate(() => matchMedia('(pointer: coarse) and (not (any-pointer: fine))').matches)
      await tp.evaluate(() => { window.bento.select(['check']); window.bento.commands.run('context-menu') })
      await tp.evaluate(() => document.querySelector('.bkm .bkm-trigger[aria-label="More"]').click())
      await frames(tp)
      const shown = await tp.evaluate(() => [...document.querySelectorAll('.d-ctx-item kbd, .bkm-open .d-more-key')].filter((k) => k.getBoundingClientRect().width > 0).length)
      const rows = await tp.evaluate(() => document.querySelectorAll('.d-ctx-item kbd, .bkm-open .d-more-key').length)
      ok(coarse && rows > 3 && shown === 0, `with only a finger to point, no key hint is shown (${shown} shown, coarse ${coarse})`)
      await tctx.close()
    }
  }

  // ───────────────────────────────────────────────── AM. change shape
  if (section('AM. change shape')) {
    const { ctx, p, requests, errors } = await fresh()
    // a build without the feature fails a row here rather than stopping the rig
    try {
      const R = (id, x, y, over = {}) => ({ id, kind: 'rect', x, y, w: 140, h: 80, ...over })
      await p.evaluate((shapes) => window.bento.loadDoc(JSON.stringify({ format: 'bento/draw', version: 1, docId: 'swap', title: 'Swap', router: 2, pages: [{ id: 'p-1', name: 'P', shapes }] })), [
        R('a', 0, 0, { text: 'Order' }), R('q', 300, 0, { text: 'Approved?', fill: '#BFE8B2', rot: 0, future: 'kept' }),
        { id: 'pin', kind: 'edge', from: { el: 'a', side: 'right', x: 140, y: 40 }, to: { el: 'q', side: 'left', x: 300, y: 40 } },
        { id: 'ride', kind: 'edge', route: 'straight', from: { el: 'q', x: 370, y: 40 }, to: { x: 600, y: 220 } },
        R('L', 0, 260, { locked: true, text: 'Locked' }), { id: 'F', kind: 'frame', x: 600, y: 300, w: 300, h: 200, text: 'Frame' },
        R('B', 200, 260),
      ])
      await p.waitForTimeout(100)
      await frames(p)
      /** the drawn ends of a connector, and the drawn box of a shape, in viewport pixels */
      const ends = (id) => p.evaluate((id) => {
        const path = document.querySelector(`.d-world .d-item[data-id="${id}"] path`)
        if (!path) return null
        const m = path.getScreenCTM()
        const at = (l) => { const q = path.getPointAtLength(l); return { x: m.a * q.x + m.c * q.y + m.e, y: m.b * q.x + m.d * q.y + m.f } }
        return { a: at(0), b: at(path.getTotalLength()) }
      }, id)
      /** is the drawn outline of a shape filled at a corner of its box (a rectangle) or not (a diamond)? */
      const corner = (id) => p.evaluate((id) => {
        const path = document.querySelector(`.d-world .d-item[data-id="${id}"] path`)
        const pt = path.ownerSVGElement.createSVGPoint()
        pt.x = 4; pt.y = 4
        return path.isPointInFill(pt)
      }, id)
      const kindOf = async (id) => (await item(p, id))?.kind
      const depth = () => p.evaluate(() => window.bento.store.undoDepth)
      const openSub = async (name) => {
        const r = await p.evaluate((name) => { const b = [...document.querySelectorAll('.d-ctx .d-ctx-item')].reverse().find((x) => x.querySelector('.d-ctx-text').textContent === name); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.x + 30, y: q.y + q.height / 2 } }, name)
        if (r) { await p.mouse.move(r.x, r.y); await frames(p) }
        return !!r
      }
      const clickRow = async (cmd) => {
        const r = await p.evaluate((cmd) => { const b = document.querySelector(`.d-ctx [data-cmd="${cmd}"]`); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 } }, cmd)
        if (r) { await p.mouse.click(r.x, r.y); await frames(p) }
        return !!r
      }

      // before: a rectangle, and the line that rides its outline leaves by its bottom
      const box0 = await rectOf(p, 'q')
      const ride0 = await ends('ride')
      ok(await corner('q') && near(ride0.a.y, box0.y + box0.h, 1.5), `before: q is a rectangle, the riding line leaves by its bottom (${Math.round(ride0.a.y)} vs ${Math.round(box0.y + box0.h)})`)

      // right-click q → Change shape › Flowchart › Decision
      const d0 = await depth()
      const qm = await midOf(p, 'q')
      await p.mouse.click(qm.x, qm.y, { button: 'right' })
      await frames(p)
      const opened = await openSub('Change shape')
      const first = await p.evaluate(() => { const m = [...document.querySelectorAll('.d-ctx')].at(-1); return [...m.querySelectorAll('.d-ctx-item')].map((b) => b.querySelector('.d-ctx-text').textContent) })
      ok(opened && JSON.stringify(first) === JSON.stringify(['Find a shape…', 'Basic', 'Flowchart', 'UML', 'Network and cloud', 'Whiteboard']),
        `a right-click on a shape offers Change shape: the picker, then the groups (${JSON.stringify(first)})`)
      await openSub('Flowchart')
      const rows = await p.evaluate(() => { const m = [...document.querySelectorAll('.d-ctx')].at(-1); return [...m.querySelectorAll('.d-ctx-item')].map((b) => { const i = b.querySelector('.d-ctx-ico svg')?.getBoundingClientRect(); return { cmd: b.dataset.cmd, ico: !!i && i.width > 8 && i.height > 4 } }) })
      ok(rows.length >= 10 && rows.every((r) => r.ico) && rows.some((r) => r.cmd === 'shape-decision'), `Flowchart lists its kinds, each with its outline drawn (${rows.length} rows)`)
      ok(await clickRow('shape-decision'), 'and Decision is a row')
      const q1 = await item(p, 'q')
      ok(q1?.kind === 'decision' && q1.text === 'Approved?' && q1.fill === '#BFE8B2' && q1.future === 'kept' && q1.x === 300 && q1.w === 140 && await depth() === d0 + 1,
        `q is a decision, its text, fill, box and an unknown key kept, in one undo step (${JSON.stringify(q1)})`)
      ok(!(await corner('q')), 'it is drawn as a diamond: the corner of its box is outside the outline')
      ok(await p.evaluate(() => !document.querySelector('.d-ctx') && document.activeElement === window.bento.canvas.root), 'the menu is gone and the canvas has the focus')

      // the connectors: still glued, drawn to the diamond's outline
      const box1 = await rectOf(p, 'q')
      const pin1 = await ends('pin'), ride1 = await ends('ride')
      const e1 = await item(p, 'pin')
      ok(e1.to.el === 'q' && e1.to.side === 'left', 'the side-pinned connector is still glued to q, by its left side')
      ok(near(pin1.b.x, box1.x, 1.5) && near(pin1.b.y, box1.y + box1.h / 2, 1.5), `and is drawn to the diamond's left vertex (${Math.round(pin1.b.x)},${Math.round(pin1.b.y)} vs ${Math.round(box1.x)},${Math.round(box1.y + box1.h / 2)})`)
      const cx = box1.x + box1.w / 2, cy = box1.y + box1.h / 2
      const onDiamond = Math.abs(ride1.a.x - cx) / (box1.w / 2) + Math.abs(ride1.a.y - cy) / (box1.h / 2)
      ok(Math.abs(onDiamond - 1) < 0.04 && ride1.a.y < box0.y + box0.h - 8, `the riding connector now starts on the diamond's edge, not the old box's (${onDiamond.toFixed(3)})`)

      // one undo: the rectangle, and its lines, as they were
      await p.keyboard.press('Control+z')
      await frames(p)
      const ride2 = await ends('ride')
      ok(await kindOf('q') === 'rect' && await corner('q') && near(ride2.a.x, ride0.a.x, 1) && near(ride2.a.y, ride0.a.y, 1), 'one undo gives the rectangle back, and its line leaves by its bottom again')

      // the palette: Change shape… opens the picker, which finds by name
      await p.evaluate(() => window.bento.select(['q']))
      await frames(p)
      await p.keyboard.press('Control+k')
      await p.keyboard.type('change shape')
      await p.keyboard.press('Enter')
      await frames(p)
      const picker = await p.evaluate(() => {
        const w = document.querySelector('.d-kindpick .d-shapes')
        if (!w) return null
        const r = w.getBoundingClientRect()
        return { focus: document.activeElement?.classList.contains('d-find'), groups: [...w.querySelectorAll('.d-caption')].map((c) => c.textContent), on: w.querySelector('[aria-checked="true"]')?.dataset.kind, inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight }
      })
      ok(picker?.focus && picker.on === 'rect' && picker.inside && JSON.stringify(picker.groups) === JSON.stringify(['Basic', 'Flowchart', 'UML', 'Network and cloud', 'Whiteboard']),
        `the palette's Change shape… opens the picker on screen, its field focused, the rectangle marked (${JSON.stringify(picker)})`)
      const d1 = await depth()
      await p.keyboard.type('decis')
      const found = await p.evaluate(() => [...document.querySelectorAll('.d-kindpick .bkm-item')].map((b) => b.dataset.kind))
      await p.keyboard.press('Enter')
      await frames(p)
      ok(JSON.stringify(found) === '["decision"]' && await kindOf('q') === 'decision' && await depth() === d1 + 1, `typing finds Decision; Enter makes q one, one step (${JSON.stringify(found)})`)
      ok(await p.evaluate(() => !document.querySelector('.d-kindpick') && document.activeElement === window.bento.canvas.root), 'the picker is gone and the focus is back on the canvas')
      // by keyboard alone: ↓ into the list, an arrow, Enter
      await p.keyboard.press('Control+k')
      await p.keyboard.type('change shape')
      await p.keyboard.press('Enter')
      await p.keyboard.press('ArrowDown')
      await p.keyboard.press('ArrowRight')
      const second = await p.evaluate(() => document.activeElement?.dataset.kind)
      await p.keyboard.press('Enter')
      await frames(p)
      ok(second === 'round' && await kindOf('q') === 'round', `↓ and → walk the kinds; Enter picks (${second})`)
      // Escape closes it, changes nothing, and gives the focus back
      await p.keyboard.press('Control+k')
      await p.keyboard.type('change shape')
      await p.keyboard.press('Enter')
      await p.keyboard.press('Escape')
      await frames(p)
      ok(await p.evaluate(() => !document.querySelector('.d-kindpick') && document.activeElement === window.bento.canvas.root) && await kindOf('q') === 'round', 'Escape closes the picker, changes nothing, and the canvas has the focus')

      // a locked shape is left, and the person is told; a frame is never changed
      await p.evaluate(() => { document.querySelector('.d-toast').textContent = ''; window.bento.select(['q', 'L', 'F']) })
      await frames(p)
      ok(await p.evaluate(() => window.bento.commands.run('shape-ellipse')), 'a selection with a locked shape and a frame still takes Ellipse')
      await frames(p)
      const toastText = await p.evaluate(() => { const n = document.querySelector('.d-toast'); return n.hidden ? '' : n.textContent })
      ok(await kindOf('q') === 'ellipse' && await kindOf('L') === 'rect' && await kindOf('F') === 'frame' && /\(1\)/.test(toastText),
        `q becomes an ellipse; the locked one and the frame do not, and a note says one locked shape was left (${toastText})`)
      await p.evaluate(() => window.bento.select(['F']))
      await frames(p)
      const fm = await toClient(p, { x: 750, y: 300 })
      await p.mouse.click(fm.x, fm.y, { button: 'right' })
      await frames(p)
      ok(await p.evaluate(() => !!document.querySelector('.d-ctx-root') && ![...document.querySelectorAll('.d-ctx-root .d-ctx-text')].some((x) => x.textContent === 'Change shape')), 'a frame\'s menu has no Change shape')
      await p.keyboard.press('Escape')

      // a window that changes size (a phone's keyboard, called up by the
      // field) moves the picker back on screen; it does not close it
      await p.keyboard.press('Escape')
      await p.evaluate(() => window.bento.select(['q']))
      await frames(p)
      await p.evaluate(() => window.bento.commands.run('change-shape'))
      await frames(p)
      await p.setViewportSize({ width: 1440, height: 380 })
      await frames(p)
      const shrunk = await p.evaluate(() => {
        const w = document.querySelector('.d-kindpick .d-shapes')
        if (!w) return null
        const r = w.getBoundingClientRect()
        return { focus: document.activeElement?.classList.contains('d-find'), inside: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, h: Math.round(r.height) }
      })
      ok(shrunk?.focus && shrunk.inside, `a smaller window keeps the picker open, inside it, with its field focused (${JSON.stringify(shrunk)})`)
      await p.keyboard.type('hexag')
      await p.keyboard.press('Enter')
      await frames(p)
      ok(await kindOf('q') === 'hexagon', 'and it still picks')
      await p.setViewportSize({ width: 1440, height: 900 })
      await frames(p)

      // free text is only its words: a shape without any stays as it was
      await p.evaluate(() => { document.querySelector('.d-toast').textContent = ''; window.bento.select([]) })
      await frames(p)
      const d2 = await depth()
      const bm = await midOf(p, 'B')
      await p.mouse.click(bm.x, bm.y, { button: 'right' })
      await frames(p)
      await openSub('Change shape')
      await openSub('Whiteboard')
      ok(await clickRow('shape-text'), 'Whiteboard › Text is a row for a shape without words')
      const blankNote = await p.evaluate(() => { const n = document.querySelector('.d-toast'); return n.hidden ? '' : n.textContent })
      ok(await kindOf('B') === 'rect' && await depth() === d2 && /without text.*\(1\)/.test(blankNote),
        `it does not become an invisible text box: it stays a rectangle, no undo step, and a note says so (${blankNote})`)

      await p.keyboard.press('Escape')
    } catch (e) {
      ok(false, `the section ran to its end (${String(e?.message ?? e).split('\n')[0]})`)
    }
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()

    // a read-only drawing (the file's own mode, which loadDoc keeps): nothing to change
    const shell = readFileSync(fileURLToPath(SHELL_URL), 'utf8')
    const EMPTY = '<script type="application/bento+json" id="bento-doc"><' + '/script>'
    const file = join(dir, 'swap-ro.bento.html')
    const ro = JSON.stringify({ format: 'bento/draw', version: 1, docId: 'swap-ro', title: 'RO', router: 2, readonly: true, pages: [{ id: 'p-1', name: 'P', shapes: [{ id: 'a', kind: 'rect', x: 0, y: 0, w: 140, h: 80 }] }] })
    writeFileSync(file, shell.replace(EMPTY, () => EMPTY.replace('><', '>' + ro + '<')))
    const r = await fresh(pathToFileURL(file).href)
    const am = await midOf(r.p, 'a')
    await r.p.mouse.click(am.x, am.y, { button: 'right' })
    await frames(r.p)
    const roRows = await r.p.evaluate(() => [...document.querySelectorAll('.d-ctx-root .d-ctx-text')].map((x) => x.textContent))
    const ran = await r.p.evaluate(() => { window.bento.select(['a']); return window.bento.commands.run('change-shape') || window.bento.commands.run('shape-diamond') })
    ok(await r.p.evaluate(() => window.bento.store.readOnly) && roRows.length > 0 && !roRows.includes('Change shape') && !ran && (await item(r.p, 'a')).kind === 'rect',
      `a read-only drawing offers no Change shape, and the commands refuse (${JSON.stringify(roRows)})`)
    ok(r.errors.length === 0 && r.requests.length === 0, 'no page error, no request')
    await r.ctx.close()
  }
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
