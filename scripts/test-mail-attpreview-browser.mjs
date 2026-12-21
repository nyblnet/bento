// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail previews an attachment over the mailbox without running it,
// fetching for it, or trusting what it claims to be.
//
//   npm run build:single --prefix mail && node scripts/test-mail-attpreview-browser.mjs
//
// Loads the BUILT shell with one message carrying a real PNG, a CSV, an HTML
// page that tries to run and fetch, HTML bytes labelled image/png, a PNG whose
// header claims 30,000 x 30,000 pixels, and a name with a right-to-left
// override, then drives it by real key presses:
//
//   1. the strip: the PNG gets a thumbnail drawn on a canvas (no <img>, no
//      URL); the refused ones are marked; the override is gone from the name;
//   2. Space on the focused PNG opens the preview, showing an <img> of the
//      right natural size; Fit and Actual size measured by layout;
//   3. → shows the CSV as a table of text cells; → the HTML page has no
//      preview: no frame, no <img>, no script ran; → the mislabelled PNG is
//      refused and nothing is decoded; → the pixel bomb waits to be asked;
//   4. Esc closes, focus returns to the chip, and every blob: URL the preview
//      made was revoked (URL.createObjectURL / revokeObjectURL are counted);
//   5. not one network request in the whole run;
//   6. the ? sheet lists the preview's keys.
//
// Mutations (each went red): classify() trusting a declared image type over
// the bytes (the classification, mislabelled and no-URL rows); dropping
// revokeAll from the preview's onClose (the revoke row). On origin/main,
// before previews, the strip's rows fail and the run stops there.
import { deflateSync } from 'node:zlib'
import { buildMessage, summarize } from '../mail/src/mime.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href

// ── a real PNG, made here: one colour, w x h
function crc32(buf) {
  let c, crc = 0xffffffff
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crc = (crc >>> 8) ^ c
  }
  return (crc ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
function png(w, h, rgb = [40, 160, 90]) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  const row = Buffer.alloc(1 + w * 3)
  for (let x = 0; x < w; x++) row.set(rgb, 1 + x * 3)
  const raw = Buffer.concat(Array.from({ length: h }, () => row))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
// a header that claims 30,000 x 30,000 and nothing after it
const bomb = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', Buffer.from([0, 0, 0x75, 0x30, 0, 0, 0x75, 0x30, 8, 2, 0, 0, 0]))])

const W = 1600, H = 1000
const PAGE = '<!doctype html><html><body><script>window.top.PWNED=1;window.PWNED=1</script><img src="https://evil.example/pixel.png" onerror="window.PWNED=2"><iframe src="https://evil.example/"></iframe></body></html>'
const enc = (s) => new Uint8Array(Buffer.from(s, 'utf8'))
const RTL = 'invoice\u202Efdp.exe'
const raw = buildMessage({
  from: { name: 'Ana Ruiz', addr: 'ana@example.com' }, to: [{ name: '', addr: 'you@example.com' }],
  subject: 'Files for Thursday', date: Date.UTC(2026, 11, 20, 10), messageId: 'files@example.com',
  text: 'The files are attached.\n',
  attachments: [
    { filename: 'photo.png', type: 'image/png', bytes: new Uint8Array(png(W, H)) },
    { filename: 'budget.csv', type: 'text/csv', bytes: enc('item,cost\r\n"Venue, Lisbon",1200\r\n<b>Food</b>,300\r\n') },
    { filename: 'page.html', type: 'text/html', bytes: enc(PAGE) },
    { filename: 'cat.png', type: 'image/png', bytes: enc(PAGE) },
    { filename: 'huge.png', type: 'image/png', bytes: new Uint8Array(bomb) },
    { filename: RTL, type: 'application/octet-stream', bytes: enc('MZ not really') },
  ],
})

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined })
try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true })
  const requests = []
  const popups = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  await context.routeWebSocket(/.*/, (ws) => { requests.push(ws.url()); ws.close() })
  await context.addInitScript(() => {
    const made = [], gone = []
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = (b) => { const u = create(b); made.push(u); return u }
    URL.revokeObjectURL = (u) => { gone.push(u); return revoke(u) }
    window.__urls = { made, gone }
  })
  const p = await context.newPage()
  context.on('page', (pg) => { if (pg !== p) popups.push(pg.url()) })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  await p.evaluate(({ raw, sum }) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    d.folders.find((f) => f.role === 'inbox').messages.push({ id: 'm-files', raw, sum, flags: { seen: true }, labels: [], added: 1 })
    window.bento.loadDoc(JSON.stringify(d))
  }, { raw, sum: summarize(raw) })
  await p.locator('.mv-row').first().click()
  await p.waitForSelector('.mv-atts')
  ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the page is visible (a hidden one would not draw)')

  // ── 1. the strip
  await p.waitForFunction(() => document.querySelector('.mv-att-thumb')?.dataset.drawn, null, { timeout: 5000 }).catch(() => {})
  const strip = await p.evaluate(() => {
    const chips = Array.from(document.querySelectorAll('.mv-atts .mv-att'))
    const thumb = document.querySelector('.mv-att-thumb')
    let green = false
    if (thumb) {
      const px = thumb.getContext('2d').getImageData(thumb.width / 2, thumb.height / 2, 1, 1).data
      green = px[1] > 120 && px[0] < 80
    }
    return {
      kinds: chips.map((c) => `${c.dataset.kind}${c.dataset.refused ? `:${c.dataset.refused}` : ''}`),
      names: chips.map((c) => c.querySelector('.mv-att-name').textContent),
      drawn: thumb?.dataset.drawn, green, imgs: document.querySelectorAll('img').length, urls: window.__urls.made.length,
    }
  })
  ok(strip.kinds.join(' ') === 'image table none:html none:html image none', `each attachment is classified from its bytes (${strip.kinds.join(' ')})`)
  ok(strip.drawn === 'true' && strip.green, `the PNG has a thumbnail, really drawn (${strip.drawn}, green ${strip.green})`)
  ok(strip.imgs === 0 && strip.urls === 0, `the thumbnail is a canvas: no <img> and no blob: URL in the app (${strip.imgs}, ${strip.urls})`)
  ok(strip.names[5] === 'invoicefdp.exe' && !/[\u202a-\u202e\u2066-\u2069]/.test(strip.names.join('')), `a right-to-left override is removed from the shown name (${strip.names[5]})`)

  // ── 2. Space on the focused PNG
  if (!await p.locator('.mv-att[data-kind="image"]').count()) throw new Error('no previewable image chip: the rest cannot run')
  await p.focus('.mv-att[data-kind="image"]')
  await p.keyboard.press('Space')
  await p.waitForSelector('.mv-attp .mv-attp-img', { timeout: 3000 }).catch(() => {})
  await p.waitForFunction(() => document.querySelector('.mv-attp-stage')?.dataset.ready === 'true', null, { timeout: 3000 }).catch(() => {})
  const img = await p.evaluate(() => {
    const i = document.querySelector('.mv-attp .mv-attp-img')
    if (!i) return null
    const r = i.getBoundingClientRect()
    return { w: i.naturalWidth, h: i.naturalHeight, src: i.getAttribute('src'), shown: r.width, meta: document.querySelector('.mv-attp-meta').textContent, title: document.querySelector('.mv-attp-name').textContent }
  })
  ok(!!img && img.w === W && img.h === H, `Space on the focused PNG opens a preview of its natural size (${img ? `${img.w}x${img.h}` : 'no preview'})`)
  ok(!!img && img.src.startsWith('blob:') && img.title === 'photo.png' && /1,600 × 1,000/.test(img.meta), `from a blob: URL, with its name and decoded size (${img?.meta})`)
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/preview-image.png` })
  ok(!!img && img.shown > 0 && img.shown < W, `fit: the picture is scaled into the window (${img?.shown}px wide)`)
  if (img) {
    await p.locator('.mv-attp-zoom').click()
    const actual = await p.evaluate(() => document.querySelector('.mv-attp-img').getBoundingClientRect().width)
    ok(Math.round(actual) === W, `Actual size shows it at 100% (${actual}px)`)
    await p.locator('.mv-attp-stage').focus()
  } else ok(false, 'Actual size shows it at 100%')
  const firstUrl = img?.src

  // ── 3. → through the rest
  await p.keyboard.press('ArrowRight')
  const table = await p.evaluate(() => {
    const t = document.querySelector('.mv-attp-table')
    return t ? { cells: Array.from(t.querySelectorAll('th, td')).map((c) => c.textContent), bolds: t.querySelectorAll('b').length, imgs: document.querySelectorAll('.mv-attp img').length } : null
  })
  ok(!!table && table.cells.join('|') === 'item|cost|Venue, Lisbon|1200|<b>Food</b>|300', `→ shows the CSV as a table (${table?.cells.join('|')})`)
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/preview-table.png` })
  ok(!!table && table.bolds === 0 && table.imgs === 0, 'its cells are text: markup in a cell is characters')
  ok(await p.evaluate((u) => window.__urls.gone.includes(u), firstUrl), 'moving on revoked the picture\'s URL')

  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(300)
  const page = await p.evaluate(() => ({
    title: document.querySelector('.mv-attp-name')?.textContent,
    note: document.querySelector('.mv-attp-note-text')?.textContent ?? '',
    frames: document.querySelectorAll('.mv-attp iframe, .mv-attp object, .mv-attp embed, .mv-attp img').length,
    pwned: window.PWNED, made: window.__urls.made.length,
  }))
  ok(page.title === 'page.html' && /never shown/.test(page.note), `→ the HTML page has no preview (${page.title}: ${page.note})`)
  ok(page.frames === 0 && page.pwned === undefined, `nothing of it is rendered and nothing ran (${page.frames} elements, PWNED ${page.pwned})`)

  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(300)
  const fake = await p.evaluate(() => ({
    title: document.querySelector('.mv-attp-name')?.textContent,
    note: document.querySelector('.mv-attp-note-text')?.textContent ?? '',
    imgs: document.querySelectorAll('.mv-attp img').length, pwned: window.PWNED,
  }))
  ok(fake.title === 'cat.png' && /not the kind of file it claims/.test(fake.note) && fake.imgs === 0 && fake.pwned === undefined,
    `→ HTML labelled image/png is refused, and nothing is decoded (${fake.note})`)
  ok(await p.evaluate((n) => window.__urls.made.length === n, page.made), 'no URL was made for the refused ones')

  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(200)
  const big = await p.evaluate(() => ({
    waiting: document.querySelector('.mv-attp-stage')?.dataset.waiting, imgs: document.querySelectorAll('.mv-attp img').length,
    note: document.querySelector('.mv-attp-note-text')?.textContent ?? '',
  }))
  ok(big.waiting === 'size' && big.imgs === 0 && /30,000 × 30,000/.test(big.note), `→ a picture claiming 30,000 × 30,000 pixels waits to be asked (${big.note})`)
  await p.locator('.mv-attp-note .mv-btn', { hasText: 'Show it' }).click()
  await p.waitForTimeout(300)
  ok(await p.locator('.mv-attp-stage[data-waiting]').count() === 0, 'and is decoded only when asked')

  await p.keyboard.press('ArrowLeft')
  ok(await p.locator('.mv-attp-name').textContent() === 'cat.png', '← goes back')
  // close while a picture's URL is live: the one asked for is shown again at once
  const before = await p.evaluate(() => window.__urls.made.length)
  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(200)
  ok(await p.evaluate((n) => window.__urls.made.length === n + 1 && !document.querySelector('.mv-attp-stage[data-waiting]'), before),
    'a picture already asked for is shown again without asking')

  // ── 4. Esc
  await p.keyboard.press('Escape')
  await p.waitForTimeout(100)
  const closed = await p.evaluate(() => ({
    open: document.querySelectorAll('.mv-attp').length,
    focus: document.activeElement?.dataset?.kind ?? document.activeElement?.className,
    leaked: window.__urls.made.filter((u) => !window.__urls.gone.includes(u)),
    made: window.__urls.made.length,
  }))
  ok(closed.open === 0, 'Esc closes the preview')
  ok(closed.focus === 'image', `focus returns to the attachment it was opened from (${closed.focus})`)
  ok(closed.made >= 2 && closed.leaked.length === 0, `every blob: URL the preview made was revoked (${closed.made} made, ${closed.leaked.length} left)`)

  // a click opens it too, and the save button beside a chip saves without opening
  await p.locator('.mv-att[data-kind="table"]').click()
  ok(await p.locator('.mv-attp .mv-attp-table').count() === 1, 'a click on the CSV opens its preview')
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 3000 }).catch(() => null), p.locator('.mv-attp .mv-dialog-foot .mv-btn', { hasText: 'Save' }).click()])
  ok(!!dl && dl.suggestedFilename() === 'budget.csv', `Save in the preview saves the file (${dl?.suggestedFilename()})`)
  await p.keyboard.press('Escape')
  const [dl2] = await Promise.all([p.waitForEvent('download', { timeout: 3000 }).catch(() => null), p.locator('.mv-att[data-kind="none"][data-refused="html"]').first().click()])
  ok(!!dl2 && await p.locator('.mv-attp').count() === 0, 'the HTML attachment\'s chip only saves it')

  // ── 5. the network
  ok(requests.length === 0 && popups.length === 0, `not one request or new page in the whole run (${JSON.stringify(requests)} ${JSON.stringify(popups)})`)
  ok(await p.evaluate(() => window.PWNED) === undefined && errors.length === 0, `nothing ran, and no page error (${errors.join('; ')})`)

  // ── 6. the keys are commands
  await p.locator('.mv-subject').click()
  await p.keyboard.press('?')
  const sheet = await p.locator('.m-sheet').textContent().catch(() => '')
  ok(/Preview the focused attachment/.test(sheet) && /Next attachment/.test(sheet), 'the ? sheet lists the preview\'s keys')
} catch (e) {
  ok(false, `the run stopped: ${e.message.split('\n')[0]}`)
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
