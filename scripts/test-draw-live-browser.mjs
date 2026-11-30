// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw, drawing together, in a real browser: when a drawing goes on the
// network and when it does not, two tabs of one file, undo beside a
// colleague, the copies somebody is handed, and what a peer may put on this
// person's screen. A full-tier rig; it takes about 6 seconds.
//
//   npm run build:single --prefix draw && node scripts/test-draw-live-browser.mjs
//
// (PLAYWRIGHT_MODULE and CHROME_PATH choose the Playwright build and browser.)
//
// NO NETWORK. Every browser context blocks http(s) and routes EVERY WebSocket,
// and both are counted. Sections A to C and F close any socket and expect to
// have seen none. Sections D and E hand the sockets to the REAL relay code
// (server/sync-worker's Room, served over routeWebSocket by
// scripts/lib/relay-route.mjs), so "live" here is the shipped client talking
// to the shipped relay logic, with nothing leaving the machine.
// Geometry is measured with getBoundingClientRect or read from the model,
// never from a style.
//
// WHAT THIS PROVES:
//   A. DORMANT. The starter drawing, opened, edited and with its Live dialog
//      opened, makes no request and opens no socket; the file it saves is
//      written with sharing off, and reopening that file is silent too.
//   B. SAME-MACHINE SYNC. Two tabs of one saved file, with no socket: a shape
//      added in one is in the other's model and mounted on its canvas; a drag
//      in the second moves it in the first; a label typed in the first arrives
//      in the second; a delete in the second removes it in the first; and what
//      the second tab has selected is outlined on the first's canvas, with
//      that person's name as text.
//   C. UNDO DOES NOT EAT A COLLEAGUE'S EDIT. One tab moves X, the other
//      recolours Y, the first undoes: X is back and Y keeps its colour in
//      both. Then the other order (recolour first, move after), which is the
//      one that fails when a remote change is not taken into the undo shadow.
//   E. STARTING IS WHAT CONNECTS. Opening the Live dialog dials nothing; the
//      Start live session button does, once, to the relay host, under a room
//      id that is not the docId; nothing the relay carried is readable.
//   D. COPIES. The invite copy holds an invite and no owner key, and the
//      person who opens it draws into the owner's drawing and is shown there
//      by name. The view-only copy holds no signing key of any kind, opens
//      locked, follows the owner live, and a drag on it changes nothing. The
//      reading copy has no room and opens locked with no session. The
//      duplicate has another docId and no room.
//   F. PEER NAMES ARE TEXT. A peer named with markup, and coloured with an
//      attribute breakout, makes no element and runs nothing, on the canvas
//      or in the people list.
//
// Mutations, each run and judged by exit code:
//   A. make `disarm` in draw/src/main.ts do nothing -> A goes red (the saved
//      file is written with sharing on, and reopening it dials the relay).
//   B. drop `canvas.setPeers(peers())` from paintLive in main.ts -> B goes red
//      (no outline, no name). And drop `store.on('remote', ...)` from the
//      Canvas constructor -> B goes red (the shape is in the model, unmounted).
//   C. drop `this.shadow.set(page.id, next)` from Store.absorbRemote -> C goes
//      red in its second half: the undo of a move takes back the recolour.
//   D. make buildCopy('viewonly') in main.ts return a plain clone of the
//      drawing -> D goes red (the owner key is in the view-only copy).
//   E. make the bar's Live button call startLive() before it opens the
//      dialog (`() => { startLive(); liveDialog() }`) -> E goes red (a socket
//      before Start was pressed).
//   F. in Canvas.peerMarkup write the name without esc() -> F goes red (an
//      img element appears in the overlay).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const SHELL_URL = process.env.DRAW_SHELL || new URL('../draw/dist-single/Bento_Draw.bento.html', import.meta.url).href
const RELAY = 'wss://sync.bento.page'
const section = (name) => console.log(`\n${name}`)

const dir = mkdtempSync(join(tmpdir(), 'bento-draw-live-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })

/**
 * One person: a browser profile of their own. Nothing reaches the network.
 * Without `world`, every socket is closed and counted; with it, sockets to
 * the relay host reach the real relay code and any other is counted.
 */
async function person(world = null) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
  const net = { requests: [], sockets: [], errors: [] }
  await ctx.route(/^https?:/, (r) => { net.requests.push(r.request().url()); return r.abort() })
  if (world) await world.attach(ctx)
  else await ctx.routeWebSocket(/.*/, (ws) => { net.sockets.push(ws.url()); ws.close() })
  // no save picker in a headless browser: every copy is a download the rig reads
  await ctx.addInitScript(() => { delete window.showSaveFilePicker })
  const open = async (url) => {
    const p = await ctx.newPage()
    p.on('pageerror', (e) => net.errors.push(e.message))
    await p.goto(url)
    await p.waitForFunction(() => window.bento?.doc || window.bento?.refused || window.bento?.locked, null, { timeout: 15000 })
    await frames(p)
    return p
  }
  return { ctx, net, open }
}

const frames = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const until = (p, fn, arg, timeout = 8000) => p.waitForFunction(fn, arg, { timeout }).then(() => true, () => false)
const itemOf = (p, id) => p.evaluate((id) => {
  const it = window.bento.store.page.shapes.find((x) => x.id === id)
  return it ? JSON.parse(JSON.stringify(it)) : null
}, id)
const rectOf = (p, id) => p.evaluate((id) => {
  const n = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id)
  if (!n) return null
  const r = n.getBoundingClientRect()
  return { x: r.x, y: r.y, w: r.width, h: r.height }
}, id)
/** The middle of a shape in viewport pixels, from the model and the camera. */
const midOf = (p, id) => p.evaluate((id) => {
  const c = window.bento.canvas
  const s = window.bento.store.page.shapes.find((x) => x.id === id)
  const r = c.root.getBoundingClientRect()
  const m = c.toScreen({ x: s.x + s.w / 2, y: s.y + s.h / 2 })
  return { x: r.left + m.x, y: r.top + m.y }
}, id)
const dragBy = async (p, id, dx, dy) => {
  const from = await midOf(p, id)
  await p.bringToFront()
  await p.mouse.move(from.x, from.y)
  await p.mouse.down()
  for (let i = 1; i <= 5; i++) await p.mouse.move(from.x + (dx * i) / 5, from.y + (dy * i) / 5)
  await p.mouse.up()
  await frames(p)
}
/** The drawing without the stamp every edit moves and without its sharing block. */
const content = (p) => p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); delete d.modified; delete d.collab; return d })
const OPEN = '<script type="application/bento+json" id="bento-doc">'
const blockOf = (html) => { const at = html.indexOf(OPEN); return at < 0 ? null : html.slice(at + OPEN.length, html.indexOf('</script>', at)) }
const docOf = (html) => JSON.parse(blockOf(html))
const save = (name, html) => { const f = join(dir, name); writeFileSync(f, html); return pathToFileURL(f).href }
const downloadOf = async (p, act) => {
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 8000 }), act()])
  return readFileSync(await dl.path(), 'utf8')
}
const moreItem = async (p, label) => {
  await p.getByRole('button', { name: 'More', exact: true }).click()
  await p.locator('.bkm-item', { hasText: label }).first().click()
}
const dialogButton = (p, label) => p.locator('.bkd-card button', { hasText: label }).first()
const closeDialog = (p) => dialogButton(p, 'Done').click()
/** Somebody else's outlines and name tags on this page's overlay. */
const peerMarks = (p) => p.evaluate(() => ({
  names: [...document.querySelectorAll('.d-overlay .d-peer-name')].map((n) => n.textContent),
  boxes: [...document.querySelectorAll('.d-overlay rect.d-peer')].map((n) => {
    const r = n.getBoundingClientRect()
    return { x: r.x, y: r.y, w: r.width, h: r.height, stroke: n.getAttribute('stroke') }
  }),
}))

try {
  // ───────────────────────────────────────────────────────────── A. dormant
  section('A. a drawing nobody shared stays on this machine')
  let savedUrl, savedDocId
  {
    const me = await person()
    const p = await me.open(SHELL_URL)
    const id = await p.evaluate(() => window.bento.add('rect', 420, 80, 'local only'))
    await dragBy(p, 'pay', 40, 24)
    await p.locator('.d-live').click()
    await p.waitForSelector('.bkd-card')
    const offered = await dialogButton(p, 'Start live session').isVisible()
    await closeDialog(p)
    // the credentials are minted off the main path: wait for them, so "dormant"
    // is said of a drawing that could have dialled
    const minted = await until(p, () => !!window.bento.doc.collab?.room)
    await p.waitForTimeout(300)
    const st = await p.evaluate(() => ({ live: window.bento.live(), session: !!window.bento.session, kinds: window.bento.session?.transportKinds }))
    ok(minted && st.session && st.live === 'off' && JSON.stringify(st.kinds) === '["local"]',
      `the starter has a session with only the same-machine transport, and reports itself not live (${JSON.stringify(st)}; credentials minted ${minted})`)
    ok(!!(await itemOf(p, id)) && offered && me.net.sockets.length === 0 && me.net.requests.length === 0,
      `opened, edited and with its Live dialog opened, it opened no socket and made no request (sockets ${me.net.sockets.length}, requests ${JSON.stringify(me.net.requests.slice(0, 3))})`)

    const html = await p.evaluate(() => window.bento.file())
    const saved = docOf(html)
    savedDocId = saved.docId
    ok(saved.collab?.room && saved.collab.on === false,
      `the file it saves carries its credentials with sharing OFF (on: ${JSON.stringify(saved.collab?.on)})`)
    savedUrl = save('saved.bento.html', html)
    const again = await me.open(savedUrl)
    await again.evaluate(() => window.bento.add('rect', 420, 200, 'after reopening'))
    await again.waitForTimeout(300)
    ok(await again.evaluate(() => window.bento.live()) === 'off' && me.net.sockets.length === 0 && me.net.requests.length === 0,
      `reopening that saved file and editing it is silent too (sockets ${JSON.stringify(me.net.sockets)}, requests ${me.net.requests.length})`)
    ok(me.net.errors.length === 0, `no page error (${JSON.stringify(me.net.errors)})`)
    await me.ctx.close()
  }

  // ─────────────────────────────────────── B, C, F. two tabs of one file
  {
    const me = await person()
    const a = await me.open(savedUrl)
    const b = await me.open(savedUrl)
    section('B. two tabs of one file, no server')
    const met = await until(a, () => window.bento.peers().length === 1) && await until(b, () => window.bento.peers().length === 1)
    ok(met, 'each tab sees the other as present')

    // a shape added in A
    const where = await a.evaluate(() => { const v = window.bento.canvas.viewBox(); return { x: Math.round(v.x + v.w * 0.82), y: Math.round(v.y + v.h * 0.2) } })
    const X = await a.evaluate((w) => window.bento.add('rect', w.x, w.y, 'made in A'), where)
    const arrived = await until(b, (id) => window.bento.store.page.shapes.some((s) => s.id === id)
      && [...document.querySelectorAll('.d-world .d-item')].some((n) => n.dataset.id === id), X)
    const bRect = await rectOf(b, X)
    ok(arrived && bRect && bRect.w > 20, `a shape added in one tab is in the other's model and mounted on its canvas (${JSON.stringify(bRect)})`)

    // a drag in B
    const x0 = (await itemOf(a, X)).x
    await dragBy(b, X, 64, 32)
    const xB = (await itemOf(b, X)).x
    const movedInA = await until(a, ([id, x]) => window.bento.store.page.shapes.find((s) => s.id === id)?.x === x, [X, xB])
    const aRect = await rectOf(a, X), bRect2 = await rectOf(b, X)
    ok(xB !== x0 && movedInA && aRect && bRect2 && Math.abs(aRect.x - bRect2.x) < 1 && Math.abs(aRect.y - bRect2.y) < 1,
      `a drag in the second tab moves it in the first, on screen as in the model (x ${x0} → ${xB}; nodes at ${aRect?.x.toFixed(1)} and ${bRect2?.x.toFixed(1)})`)

    // a label typed in A
    await a.bringToFront()
    await a.evaluate((id) => { window.bento.select([id]); window.bento.canvas.root.focus() }, X)
    await a.keyboard.press('Enter')
    await a.waitForSelector('.d-canvas textarea')
    await a.keyboard.press('ControlOrMeta+a')
    await a.keyboard.type('Typed in A')
    await a.keyboard.press('Escape')
    const typed = await until(b, (id) => window.bento.store.page.shapes.find((s) => s.id === id)?.text === 'Typed in A'
      && /Typed\s*in\s*A/.test([...document.querySelectorAll('.d-world .d-item')].find((n) => n.dataset.id === id)?.textContent ?? ''), X)
    ok(typed, `a label typed in the first tab arrives in the second, in the model and on the canvas (${JSON.stringify((await itemOf(b, X))?.text)})`)

    // B's selection, on A's canvas, under B's name
    await b.bringToFront()
    await b.locator('.d-live').click()
    await b.locator('.bkd-card input[type="text"]').fill('Ben Example')
    await b.locator('.bkd-card input[type="text"]').press('Enter')
    await closeDialog(b)
    await b.evaluate(() => window.bento.select(['check']))
    const shown = await until(a, () => [...document.querySelectorAll('.d-overlay .d-peer-name')].some((n) => n.textContent === 'Ben Example'))
    const marks = await peerMarks(a)
    const check = await rectOf(a, 'check')
    const box = marks.boxes[0]
    const around = !!box && !!check && box.x <= check.x + 2 && box.y <= check.y + 2 && box.x + box.w >= check.x + check.w - 2 && box.y + box.h >= check.y + check.h - 2
      && box.w < check.w + 24 && box.h < check.h + 24
    ok(shown && marks.boxes.length === 1 && around,
      `what the second tab holds is outlined on the first's canvas, around that shape, with the name as text (${JSON.stringify(marks.names)}; outline ${JSON.stringify(box)} around ${JSON.stringify(check)})`)
    ok(await a.evaluate(() => !window.bento.store.selection.has('check')) && await a.evaluate(() => !JSON.stringify(window.bento.doc).includes('Ben Example')),
      'it is their selection, not this tab\'s, and the name is not written into the drawing')

    // a delete in B
    await b.evaluate((id) => { window.bento.select([id]); window.bento.canvas.root.focus() }, X)
    await b.keyboard.press('Delete')
    const gone = await until(a, (id) => !window.bento.store.page.shapes.some((s) => s.id === id)
      && ![...document.querySelectorAll('.d-world .d-item')].some((n) => n.dataset.id === id), X)
    ok(gone, 'a delete in the second tab removes it from the first, model and canvas')
    ok(me.net.sockets.length === 0 && me.net.requests.length === 0,
      `none of it opened a socket or made a request (sockets ${me.net.sockets.length}, requests ${me.net.requests.length})`)

    // ─────────────────────────────────────────────────────────── C. undo
    section('C. undo does not eat a colleague\'s edit')
    const BLUE = '#B5D8FF', GREEN = '#BFE8B2'
    const recolour = async (p, id, name) => {
      await p.bringToFront()
      await p.evaluate((id) => window.bento.select([id]), id)
      await p.locator(`.d-props .d-swatch[aria-label="Fill: ${name}"]`).click()
    }
    const fillIs = (p, id, fill) => until(p, ([id, fill]) => window.bento.store.page.shapes.find((s) => s.id === id)?.fill === fill, [id, fill])
    const posIs = (p, id, at) => until(p, ([id, at]) => { const s = window.bento.store.page.shapes.find((s) => s.id === id); return s?.x === at.x && s?.y === at.y }, [id, at])
    const pos = async (p, id) => { const s = await itemOf(p, id); return { x: s.x, y: s.y } }
    await b.evaluate(() => window.bento.select([]))

    // A moves X, B recolours Y, A undoes
    const pay0 = await pos(a, 'pay')
    await dragBy(a, 'pay', 48, 24)
    const pay1 = await pos(a, 'pay')
    await posIs(b, 'pay', pay1)
    await recolour(b, 'stock', 'Blue')
    const blueInA = await fillIs(a, 'stock', BLUE)
    await a.bringToFront()
    await a.evaluate(() => window.bento.canvas.root.focus())
    await a.keyboard.press('ControlOrMeta+z')
    const backA = await posIs(a, 'pay', pay0), backB = await posIs(b, 'pay', pay0)
    await a.waitForTimeout(200)
    const fills1 = [(await itemOf(a, 'stock')).fill, (await itemOf(b, 'stock')).fill]
    ok(pay1.x !== pay0.x && blueInA && backA && backB, `the first tab's undo puts its own move back in both tabs (x ${pay1.x} → ${pay0.x})`)
    ok(fills1[0] === BLUE && fills1[1] === BLUE, `and the shape the other tab recoloured meanwhile keeps that colour in both (${JSON.stringify(fills1)})`)

    // the other order: B recolours Z first, A moves X after, A undoes
    await recolour(b, 'receipt', 'Green')
    const greenInA = await fillIs(a, 'receipt', GREEN)
    await dragBy(a, 'pay', -56, 24)
    const pay2 = await pos(a, 'pay')
    await posIs(b, 'pay', pay2)
    await a.evaluate(() => window.bento.canvas.root.focus())
    await a.keyboard.press('ControlOrMeta+z')
    const back2 = await posIs(a, 'pay', pay0) && await posIs(b, 'pay', pay0)
    await a.waitForTimeout(200)
    const fills2 = [(await itemOf(a, 'receipt')).fill, (await itemOf(b, 'receipt')).fill]
    ok(greenInA && pay2.x !== pay0.x && back2 && fills2[0] === GREEN && fills2[1] === GREEN,
      `a recolour that arrived BEFORE this tab's move is not taken back by undoing the move (${JSON.stringify(fills2)}; move back ${back2})`)
    const same = JSON.stringify(await content(a)) === JSON.stringify(await content(b))
    ok(same, 'after all of it the two tabs hold the same drawing')

    // ───────────────────────────────────────────────── F. names are text
    section('F. a peer\'s name is text, and its colour is a colour')
    const NAME = '<img src=x onerror="window.__pwned=1">'
    const imgs0 = await a.evaluate(() => document.querySelectorAll('img, script[data-x]').length)
    // A presence frame as another copy would send it, on the channel the tabs
    // already share. `pv` is the sync protocol version the session accepts.
    await b.evaluate(([docId, name]) => {
      const pv = 2
      const ch = new BroadcastChannel(`bento-sync-${docId}`)
      ch.postMessage({ t: 'p', a: 'zz-hostile', pv, p: { name, color: 'red" onmouseover="window.__pwned=2', slide: window.bento.store.pageId, sel: ['done'] } })
      window.__hostile = ch
    }, [savedDocId, NAME])
    const drawn = await until(a, (name) => [...document.querySelectorAll('.d-overlay .d-peer-name')].some((n) => n.textContent === name), NAME)
    await a.bringToFront()
    await a.locator('.d-live').click()
    await a.waitForSelector('.bkd-card .d-people')
    const seen = await a.evaluate((name) => ({
      listed: [...document.querySelectorAll('.d-people .d-who')].some((n) => n.textContent === name),
      imgs: document.querySelectorAll('img').length,
      handlers: document.querySelectorAll('.d-overlay [onmouseover], .d-overlay [onerror], .d-people [onerror]').length,
      strokes: [...document.querySelectorAll('.d-overlay rect.d-peer')].map((n) => n.getAttribute('stroke')),
      pwned: window.__pwned ?? null,
    }), NAME)
    await closeDialog(a)
    ok(drawn && seen.listed, `the name is on the canvas and in the people list, character for character (drawn ${drawn}, listed ${seen.listed})`)
    ok(seen.imgs === imgs0 && seen.handlers === 0 && seen.pwned === null,
      `it made no element and ran nothing (img ${imgs0} → ${seen.imgs}, handler attributes ${seen.handlers}, __pwned ${seen.pwned})`)
    ok(seen.strokes.length >= 1 && seen.strokes.every((s) => /^#[0-9a-f]{3,8}$/i.test(s)),
      `a colour that is not a colour is replaced, never written out (${JSON.stringify(seen.strokes)})`)
    ok(me.net.errors.length === 0 && me.net.sockets.length === 0, `no page error and still no socket (${JSON.stringify(me.net.errors)}; ${me.net.sockets.length})`)
    await me.ctx.close()
  }

  // ─────────────────────────────────── E, D. a live session, and the copies
  {
    const other = []
    const world = relayWorld({ onOther: (url) => other.push(url) })
    const anaP = await person(world)
    const ana = await anaP.open(SHELL_URL)
    await until(ana, () => !!window.bento.doc.collab?.room)
    const secret = await ana.evaluate(() => window.bento.add('rect', 420, 80, 'SECRETWORD in a box'))
    const identity = await ana.evaluate(() => ({ docId: window.bento.doc.docId, title: window.bento.doc.title, room: window.bento.doc.collab.room }))

    section('E. starting is what connects')
    await ana.locator('.d-live').click()
    await ana.waitForSelector('.bkd-card')
    await ana.locator('.bkd-card input[type="text"]').fill('Ana Example')
    await ana.locator('.bkd-card input[type="text"]').press('Enter')
    await ana.waitForTimeout(300)
    ok(world.log.sockets.length === 0 && other.length === 0 && await ana.evaluate(() => window.bento.live()) === 'off',
      `with the Live dialog open and a name given, nothing has been dialled (sockets ${world.log.sockets.length})`)
    ok(await dialogButton(ana, 'Save an invite copy…').isDisabled() && await dialogButton(ana, 'Save a view-only copy…').isDisabled(),
      'and no live copy is offered for a drawing that is not live')
    await dialogButton(ana, 'Start live session').click()
    const opened = await until(ana, () => window.bento.live() === 'open')
    const sock = world.log.sockets[0]
    ok(opened && world.log.sockets.length === 1 && other.length === 0,
      `pressing Start live session connects, once, and only to the relay (state ${await ana.evaluate(() => window.bento.live())}; sockets ${world.log.sockets.length}; elsewhere ${other.length}; refused ${JSON.stringify(world.log.refused)})`)
    const url = sock?.url ?? ''
    // the document stores its room as the whole address: host, /d/, room id
    ok(url.startsWith(RELAY + '/d/') && identity.room === `${RELAY}/d/${sock.name}` && sock.name.length >= 20 && sock.name !== identity.docId
      && !url.includes(identity.docId) && ![identity.title, 'SECRETWORD', 'Ana Example', 'Ana%20Example'].some((w) => url.includes(w) || url.includes(encodeURIComponent(w))),
      `its address is the relay host and a room id that is not the docId, with no drawing text in it (${url.slice(0, 48)}…)`)
    ok(await ana.locator('.d-live').getAttribute('data-state') === 'open' && await dialogButton(ana, 'Stop sharing').isVisible(),
      'the bar and the dialog both say the drawing is live')

    section('D. the copies')
    // the invite copy, and the person who opens it
    const inviteHtml = await downloadOf(ana, () => dialogButton(ana, 'Save an invite copy…').click())
    const inviteBlock = blockOf(inviteHtml), invite = docOf(inviteHtml)
    ok(!!invite.collab?.invite?.priv && invite.collab.on === true && invite.docId === identity.docId && !inviteBlock.includes('ownerPriv'),
      `the invite copy carries an invite for this drawing and no owner key (invite role ${invite.collab?.invite?.role})`)
    const benP = await person(world)
    const ben = await benP.open(save('invite.bento.html', inviteHtml))
    const benLive = await until(ben, () => window.bento.live() === 'open')
    ok(benLive && !!(await itemOf(ben, secret)) && await ben.evaluate(() => !window.bento.store.readOnly),
      `opening the invite copy joins the drawing, unlocked, holding what was drawn (refused ${JSON.stringify(world.log.refused)})`)
    await ben.locator('.d-live').click()
    await ben.locator('.bkd-card input[type="text"]').fill('Ben Example')
    await ben.locator('.bkd-card input[type="text"]').press('Enter')
    await closeDialog(ben)
    const fromBen = await ben.evaluate(() => window.bento.add('rect', 420, 200, 'drawn by the invited'))
    const reached = await until(ana, (id) => window.bento.store.page.shapes.some((s) => s.id === id)
      && [...document.querySelectorAll('.d-world .d-item')].some((n) => n.dataset.id === id), fromBen)
    await ben.evaluate((id) => window.bento.select([id]), fromBen)
    const named = await until(ana, () => [...document.querySelectorAll('.d-overlay .d-peer-name')].some((n) => n.textContent === 'Ben Example'))
    ok(reached && named, `what the invited person draws reaches the owner through the relay, and their selection is shown under their own name (${JSON.stringify((await peerMarks(ana)).names)})`)
    ok(/2/.test(await ana.locator('.d-live').getAttribute('aria-label')), `the bar counts the people here (${await ana.locator('.d-live').getAttribute('aria-label')})`)

    // the view-only copy
    await ana.bringToFront()
    await ana.locator('.d-live').click()
    const viewHtml = await downloadOf(ana, () => dialogButton(ana, 'Save a view-only copy…').click())
    const viewBlock = blockOf(viewHtml), view = docOf(viewHtml)
    const leaked = ['ownerPriv', 'writerPriv', 'invite'].filter((k) => viewBlock.includes(`"${k}"`))
    ok(leaked.length === 0 && view.collab?.role === 'reader' && !!view.collab.key && view.collab.room === identity.room,
      `the view-only copy holds the room and the read key and none of ownerPriv, writerPriv, invite (found ${JSON.stringify(leaked)})`)
    const eveP = await person(world)
    const eve = await eveP.open(save('view-only.bento.html', viewHtml))
    const eveLive = await until(eve, () => window.bento.live() === 'open')
    const eveState = await eve.evaluate(() => ({
      locked: window.bento.store.readOnly, status: document.querySelector('.d-status')?.textContent ?? '',
      save: [...document.querySelectorAll('.d-bar button')].some((b) => b.textContent === 'Save'), props: !document.querySelector('.d-props')?.hidden,
    }))
    ok(eveLive && eveState.locked && /View-only/.test(eveState.status) && !eveState.save && !eveState.props,
      `opened, it is locked and says so, with no Save and no selection bar (${JSON.stringify(eveState)})`)
    const before = JSON.stringify(await content(eve))
    const r0 = await rectOf(eve, 'pay')
    await dragBy(eve, 'pay', 60, 30)
    await eve.keyboard.press('Delete')
    const r1 = await rectOf(eve, 'pay')
    ok(JSON.stringify(await content(eve)) === before && r0 && r1 && Math.abs(r1.x - r0.x) < 0.5 && Math.abs(r1.y - r0.y) < 0.5
      && await eve.evaluate(() => window.bento.add('rect', 0, 0, 'let me in') && !window.bento.store.page.shapes.some((s) => s.text === 'let me in')),
      'a drag, a Delete and a scripted add on it change neither its model nor its canvas')
    const late = await ana.evaluate(() => window.bento.add('rect', 420, 320, 'for the reader too'))
    const followed = await until(eve, (id) => window.bento.store.page.shapes.some((s) => s.id === id)
      && [...document.querySelectorAll('.d-world .d-item')].some((n) => n.dataset.id === id), late)
    ok(followed, 'and a change the owner makes afterwards arrives in it, model and canvas')
    ok(await until(ana, (id) => !window.bento.store.page.shapes.some((s) => s.text === 'let me in') && window.bento.store.page.shapes.some((s) => s.id === id), late),
      'nothing the view-only copy tried reached the owner')

    // the reading copy
    const readHtml = await downloadOf(ana, () => moreItem(ana, 'Save a reading copy…'))
    const reading = docOf(readHtml)
    ok(reading.collab === undefined && reading.readonly === true && !blockOf(readHtml).includes(sock.name) && !!reading.pages[0].shapes.find((s) => s.id === secret),
      `the reading copy is the drawing with no sharing block at all (collab ${JSON.stringify(reading.collab)}, readonly ${reading.readonly})`)
    const loneP = await person()
    const lone = await loneP.open(save('reading.bento.html', readHtml))
    const loneBefore = JSON.stringify(await content(lone))
    await dragBy(lone, 'pay', 60, 30)
    await lone.waitForTimeout(300)
    const loneState = await lone.evaluate(() => ({ locked: window.bento.store.readOnly, session: window.bento.session, live: window.bento.live(), button: document.querySelector('.d-live')?.hidden }))
    ok(loneState.locked && loneState.session === null && loneState.live === 'off' && loneState.button === true && JSON.stringify(await content(lone)) === loneBefore
      && loneP.net.sockets.length === 0 && loneP.net.requests.length === 0,
      `opened, it is locked, has no session, offers no live control, ignores a drag and dials nothing (${JSON.stringify(loneState)}; sockets ${loneP.net.sockets.length})`)

    // the duplicate
    const dupHtml = await downloadOf(ana, () => moreItem(ana, 'Duplicate as a new drawing…'))
    const dup = docOf(dupHtml)
    ok(!!dup.docId && dup.docId !== identity.docId && !dup.collab?.room && !blockOf(dupHtml).includes(sock.name) && dup.readonly !== true
      && !!dup.pages[0].shapes.find((s) => s.id === secret),
      `the duplicate is the same drawing under another docId, with no room (${dup.docId.slice(0, 8)} vs ${identity.docId.slice(0, 8)}; collab ${JSON.stringify(Object.keys(dup.collab ?? {}))})`)
    ok(await ana.evaluate((id) => window.bento.doc.docId === id.docId && window.bento.doc.collab.room === id.room && !!window.bento.doc.collab.ownerPriv && !window.bento.store.readOnly, identity),
      'and the open drawing is still the owner\'s own, after every copy')

    // what a script and a clipboard are handed
    const handed = await ana.evaluate(() => JSON.stringify(window.bento.read()))
    ok(!/"collab"|ownerPriv|"key"/.test(handed) && handed.includes('SECRETWORD'), 'bento.read(), which is what Copy document JSON copies, is the drawing with no keys')

    // the relay saw ciphertext only
    const wire = world.log.frames.map((f) => f.text).join('\n')
    ok(world.log.frames.length > 4 && !/SECRETWORD|drawn by the invited|for the reader too|Ana Example|Ben Example|"shapes"|"pages"|"ops"/.test(wire),
      `nothing the relay carried holds a label, a person's name or the drawing's structure in the clear (${world.log.frames.length} frames)`)

    // stopping
    await ana.locator('.d-live').click()
    await dialogButton(ana, 'Stop sharing').click()
    const stopped = await until(ana, () => window.bento.live() === 'off')
    await closeDialog(ana)
    ok(stopped && docOf(await ana.evaluate(() => window.bento.file())).collab.on === false, 'Stop sharing takes this copy offline, and it saves dormant again')
    const requests = [anaP, benP, eveP, loneP].flatMap((x) => x.net.requests)
    const errors = [anaP, benP, eveP, loneP].flatMap((x) => x.net.errors)
    ok(requests.length === 0 && other.length === 0, `through all of it no http request left a page and no socket went anywhere but the relay (requests ${JSON.stringify(requests.slice(0, 3))}; other sockets ${other.length})`)
    ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
    for (const x of [anaP, benP, eveP, loneP]) await x.ctx.close()
  }
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
