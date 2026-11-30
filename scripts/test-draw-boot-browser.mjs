// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw, the quick headless load: the packaged file boots, shows its
// starter drawing, saves itself into a file that opens again, and a drag is a
// real drag. This is the app's fast-tier browser rig; the slower proofs
// (connecting, text safety, keyboard, pages, scale, password, refusals) are in
// test-draw-editor-browser.mjs.
//
//   npm run build:single --prefix draw && node scripts/test-draw-boot-browser.mjs
//
// (PLAYWRIGHT_MODULE and CHROME_PATH choose the Playwright build and browser.)
//
// WHAT THIS PROVES, in the packaged document:
//   1. BOOT. The loader's inline path runs the bundle, with no page error and
//      no console error.
//   2. OFFLINE. No request of any kind leaves the page, at boot or while it is
//      used: http(s) and WebSockets are blocked AND counted, and the count is 0.
//   3. STARTER. Every starter item has a mounted node, and the node for
//      'check' holds its words.
//   4. SURFACE. window.bento: format, docId, serialize() equal to doc,
//      describe() as text.
//   5. ROUND TRIP. bento.file() written to disk opens as the same drawing with
//      the same docId; the splice-contract gate passes on that SAVED file; and
//      a second save from the reopened file has not grown.
//   6. DRAG. A pointer drag moves the node on screen (measured rectangles,
//      never a style read back), moves the model, carries the glued connector,
//      costs exactly one undo step, and Meta+Z / Control+Z put it back.
//   7. STILL. Every save carries one still of the first page, drawn with no
//      script running. An encrypted drawing carries none, and one that is
//      given a password loses the still it had.
//
// Mutations, each judged by exit code:
//   1. call `console.error('x')` at the top of mount() in draw/src/main.ts
//      -> 1 goes red.
//   2. add `void fetch('https://bento.page/x').catch(() => {})` to mount()
//      -> 2 goes red (and 1, on the console error of the blocked request).
//   3. skip every id in the mount loop of Canvas.cull() -> 3 goes red.
//   4. publish `describe: () => ''` on window.bento -> 4 goes red.
//   5. do not call `capturePristine()` in main.ts -> 5 goes red (the save
//      refuses, and the rig stops on its error).
//   6. empty the commit in the 'move' branch of Canvas.onUp (no
//      `store.change`) -> 6 goes red: no undo step is recorded.
//   7. take #bento-splash out of draw/index.html -> 7 goes red (the still lands
//      after the app, and a newly protected file is no longer tested).
//      Do not call registerPreview in main.ts -> 7 goes red. In the kernel's
//      save.ts, make previewAllowed return true -> 7 goes red (an encrypted
//      file gets a still); do the removal of the old still only when a new
//      one is allowed -> 7 goes red (a newly protected file keeps its old one).
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const SHELL = process.env.DRAW_SHELL || new URL('../draw/dist-single/Bento_Draw.bento.html', import.meta.url).href
const GATE = fileURLToPath(new URL('./shell-gate.mjs', import.meta.url))
const STARTER = ['frame', 'start', 'check', 'stock', 'pay', 'receipt', 'orders', 'sorry', 'done',
  'e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'n1', 'n2', 'n3', 'n4', 'title']

/** Run the splice-contract gate on a file; its exit code, and what it said. */
function gate(file) {
  try { execFileSync(process.execPath, [GATE, file], { stdio: 'pipe' }); return { code: 0, out: '' } } catch (e) {
    return { code: e.status ?? -1, out: String(e.stderr || e.stdout || e.message).trim().slice(0, 300) }
  }
}

const frames = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const rectOf = (p, id) => p.evaluate((id) => {
  const n = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id)
  if (!n) return null
  const r = n.getBoundingClientRect()
  return { x: r.x, y: r.y, w: r.width, h: r.height }
}, id)
/** The drawing without the stamp every edit moves. */
const content = (p) => p.evaluate(() => { const d = JSON.parse(window.bento.serialize()); delete d.modified; return d })

const dir = mkdtempSync(join(tmpdir(), 'bento-draw-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const requests = []
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.routeWebSocket(/.*/, (ws) => { requests.push(`socket ${ws.url()}`); ws.close() })
  ctx.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) requests.push(r.url()) })
  const errors = [], consoleErrors = []
  const open = async (url) => {
    const p = await ctx.newPage()
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()) })
    p.on('websocket', (ws) => requests.push(`socket ${ws.url()}`))
    await p.goto(url)
    return p
  }

  // 1. boot
  const p = await open(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  await frames(p)
  const loader = await p.evaluate(() => window.bento.loader)
  ok(loader?.path === 'inline' && errors.length === 0 && consoleErrors.length === 0,
    `the boot takes the loader's inline path with no page error and no console error (path ${loader?.path}; tried ${JSON.stringify(loader?.tried)}; errors ${JSON.stringify(errors)}; console ${JSON.stringify(consoleErrors)})`)

  // 3. the starter drawing is on screen
  const mounted = await p.evaluate(() => [...document.querySelectorAll('.d-world .d-item[data-id]')].map((n) => n.dataset.id))
  const missing = STARTER.filter((id) => !mounted.includes(id))
  ok(missing.length === 0 && mounted.length === STARTER.length,
    `every starter item has a mounted node (${mounted.length} of ${STARTER.length}; missing ${JSON.stringify(missing)})`)
  const checkText = await p.evaluate(() => [...document.querySelectorAll('.d-item')].find((n) => n.dataset.id === 'check')?.textContent ?? '')
  const checkRect = await rectOf(p, 'check')
  ok(/Validate\s*cart/.test(checkText) && checkRect && checkRect.w > 20 && checkRect.h > 10,
    `the node for 'check' holds "Validate cart" and has a size (${JSON.stringify(checkText)}; ${JSON.stringify(checkRect)})`)

  // 4. the scripting surface
  const s = await p.evaluate(() => ({
    format: window.bento.format, docId: window.bento.doc.docId, doc: JSON.parse(JSON.stringify(window.bento.doc)),
    back: JSON.parse(window.bento.serialize()), text: window.bento.describe(),
  }))
  ok(s.format === 'bento/draw' && typeof s.docId === 'string' && s.docId.length > 0, `window.bento names its format and a docId (${s.format}; ${JSON.stringify(s.docId)})`)
  ok(isDeepStrictEqual(s.back, s.doc) && s.doc.pages?.[0]?.shapes?.length === STARTER.length, `serialize() parses back to the open drawing (${s.doc.pages?.[0]?.shapes?.length} items)`)
  ok(s.text.includes('Validate cart') && s.text.includes('connects to'), `describe() tells the drawing as text (${JSON.stringify(s.text.slice(0, 90))}…)`)

  // 5. the round trip that makes it a Bento file
  const html1 = await p.evaluate(() => window.bento.file())
  const saved = await content(p)
  const file1 = join(dir, 'saved.bento.html')
  writeFileSync(file1, html1)
  const g1 = gate(file1)
  ok(g1.code === 0, `the splice-contract gate passes on the SAVED file (exit ${g1.code} ${g1.out})`)
  const before = errors.length
  const q = await open(pathToFileURL(file1).href)
  await q.waitForFunction(() => window.bento?.doc || window.bento?.refused || window.bento?.locked, null, { timeout: 15000 })
  const reopened = await q.evaluate(() => (window.bento.doc ? JSON.parse(window.bento.serialize()) : null))
  if (reopened) delete reopened.modified
  ok(!!reopened && reopened.docId === s.docId && isDeepStrictEqual(reopened, saved),
    `the saved file opens as the same drawing, same docId (${reopened?.docId}; ${reopened?.pages?.[0]?.shapes?.length} items)`)
  ok(errors.length === before, `no page error on reopen (${JSON.stringify(errors.slice(before))})`)
  const html2 = reopened ? await q.evaluate(() => window.bento.file()) : ''
  ok(html2.length > 0 && html2.length - html1.length <= 200,
    `a second save has not grown: ${html1.length} then ${html2.length} bytes (${html2.length - html1.length >= 0 ? '+' : ''}${html2.length - html1.length})`)
  await q.close()

  // 6. a drag is real
  await p.bringToFront()
  const z = await p.evaluate(() => window.bento.canvas.cam.z)
  const pay0 = await rectOf(p, 'pay')
  const e50 = await rectOf(p, 'e5')
  const model0 = await content(p)
  if (!pay0) throw new Error("the 'pay' shape has no node to drag")
  const at = { x: pay0.x + pay0.w / 2, y: pay0.y + pay0.h / 2 }
  await p.mouse.move(at.x, at.y)
  await p.mouse.down()
  for (let i = 1; i <= 5; i++) await p.mouse.move(at.x + 16 * i, at.y + 8 * i)
  await p.mouse.up()
  await frames(p)
  const pay1 = await rectOf(p, 'pay')
  const e51 = await rectOf(p, 'e5')
  const m = await p.evaluate(() => {
    const it = window.bento.doc.pages[0].shapes.find((x) => x.id === 'pay')
    return { x: it.x, y: it.y, depth: window.bento.store.undoDepth }
  })
  const dx = pay1.x - pay0.x, dy = pay1.y - pay0.y
  const slack = 8 * z + 1
  ok(Math.abs(dx - 80) <= slack && Math.abs(dy - 40) <= slack, `the node moved on screen by about (+80, +40): measured (${dx.toFixed(1)}, ${dy.toFixed(1)}) at zoom ${z.toFixed(2)}`)
  ok(m.x !== 344 && m.y !== 328 && Math.abs((m.x - 344) * z - dx) < 1 && Math.abs((m.y - 328) * z - dy) < 1, `the model moved with it (x 344 → ${m.x}, y 328 → ${m.y})`)
  ok(!isDeepStrictEqual(e50, e51), `the glued connector followed (e5 ${JSON.stringify(e50)} → ${JSON.stringify(e51)})`)
  ok(m.depth === 1, `the whole drag is one undo step (undoDepth ${m.depth})`)
  await p.keyboard.press('Meta+z')
  await frames(p)
  const afterMeta = await content(p)
  const payMeta = await rectOf(p, 'pay')
  ok(isDeepStrictEqual(afterMeta, model0) && Math.abs(payMeta.x - pay0.x) < 0.5 && Math.abs(payMeta.y - pay0.y) < 0.5, `Meta+Z puts the model and the node back exactly (node at ${payMeta.x.toFixed(1)}, ${payMeta.y.toFixed(1)})`)
  await p.keyboard.press('Shift+Meta+z')
  const redone = await p.evaluate(() => window.bento.doc.pages[0].shapes.find((x) => x.id === 'pay').x)
  await p.keyboard.press('Control+z')
  const afterCtrl = await content(p)
  ok(redone === m.x && isDeepStrictEqual(afterCtrl, model0), `redo brings the move back (x ${redone}) and Control+Z undoes it again`)

  // 7. the still for thumbnails
  const previews = (html) => (html.match(/<div data-bento-preview/g) ?? []).length
  const words = ['Validate cart', 'Order placed', 'Send receipt']
  const still = (html) => /<div data-bento-preview[\s\S]*?<script data-bento-preview/.exec(html)?.[0] ?? ''
  const plain = still(html1).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
  ok(previews(html1) === 1 && previews(html2) === 1 && /Validate cart|Validate.*cart/.test(plain), `every save carries one still of the page (${previews(html1)}, then ${previews(html2)})`)
  const still0 = html1.indexOf('<div data-bento-preview'), remover = html1.indexOf('<script data-bento-preview')
  ok(still0 > 0 && still0 < remover && remover < html1.indexOf('<div id="app"'), `it and the script that deletes it come before the app, so no reader sees it and no save copies it (at ${still0}, ${remover})`)
  const noJs = await browser.newContext({ viewport: { width: 800, height: 600 }, javaScriptEnabled: false })
  const n = await noJs.newPage()
  await n.goto(pathToFileURL(file1).href)
  const seen = await n.locator('[data-bento-preview] svg').boundingBox()
  const label = await n.locator('[data-bento-preview] svg text').first().boundingBox()
  ok(seen?.width === 800 && seen.height === 600 && label?.width > 5 && label.x >= 0 && label.y >= 0 && label.x < 800 && label.y < 600,
    `with no script, the still fills the window and its words are in it (${JSON.stringify(seen)}; ${JSON.stringify(label)})`)
  await noJs.close()

  // A copy whose still is NOT removed while it loads, so the copy of the page
  // that a save is made from holds it. That is the file a new password must
  // clean: an ordinary one has already dropped its still by then.
  const kept = join(dir, 'kept.bento.html')
  writeFileSync(kept, html1.replace(/<script data-bento-preview[\s\S]*?<\/script>/, ''))
  const k = await open(pathToFileURL(kept).href)
  await k.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
  const had = await k.evaluate(() => {
    const hosts = [...document.querySelectorAll('[data-bento-preview]')]
    for (const h of hosts) h.remove() // off the screen; the save's copy keeps its own
    return hosts.length
  })
  const before7 = await k.evaluate(() => window.bento.file())
  await k.click('button.bkm-trigger[aria-label="More"]')
  await k.getByRole('menuitem', { name: 'Protect with a password…' }).click()
  await k.fill('input[aria-label="New password"]', 'correct horse 42')
  await k.fill('input[aria-label="Repeat the password"]', 'correct horse 42')
  await k.getByRole('button', { name: 'Set password' }).click()
  await k.waitForFunction(() => !document.querySelector('[role="dialog"]'), null, { timeout: 3000 }).catch(() => {})
  const sealed = await k.evaluate(() => window.bento.file())
  const told = words.filter((w) => sealed.includes(w))
  ok(had === 1 && previews(before7) === 1, `control: the old still was there, and an unprotected save replaces it (${had}, ${previews(before7)})`)
  ok(/"format":\s*"bento\/enc"/.test(sealed) && !/data-bento-preview="1"/.test(sealed) && told.length === 0,
    `a drawing that is given a password loses its old still and gets no new one (${previews(sealed)} stills; words found ${JSON.stringify(told)})`)
  await k.close()
  const file3 = join(dir, 'sealed.bento.html')
  writeFileSync(file3, sealed)
  const l = await open(pathToFileURL(file3).href)
  await l.waitForFunction(() => window.bento?.locked, null, { timeout: 15000 })
  await l.fill('input[type="password"]', 'correct horse 42')
  await l.keyboard.press('Enter')
  await l.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
  const again = await l.evaluate(() => window.bento.file())
  ok(/"format":\s*"bento\/enc"/.test(again) && !/data-bento-preview="1"/.test(again) && !words.some((w) => again.includes(w)), 'an encrypted drawing, opened and saved again, still has none')
  await l.close()

  // 2. nothing left the page, through all of the above
  ok(requests.length === 0, `no network request of any kind left the page (${requests.length}: ${JSON.stringify(requests.slice(0, 5))})`)
  ok(errors.length === 0 && consoleErrors.length === 0, `no page error and no console error by the end (${JSON.stringify(errors)}; ${JSON.stringify(consoleErrors)})`)
  await ctx.close()
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
