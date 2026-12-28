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
//   6. the ? sheet lists the preview's keys;
//   7. thumbnails are decoded one at a time, and never a huge one by itself;
//   8. Tab, Shift+Tab and a click on the title stay in the preview, also when
//      there is one attachment and its previous/next buttons are hidden;
//   9. at phone width a wide table stays inside the preview, and a name padded
//      to push its extension out of view still shows it.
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
    // how many thumbnails are decoded at once, and how many pixels in one
    const dec = window.createImageBitmap.bind(window), seen = window.__decodes = { now: 0, peak: 0, all: 0, pixels: 0 }
    window.createImageBitmap = async (...a) => {
      seen.all++; seen.now++; seen.peak = Math.max(seen.peak, seen.now)
      try { const b = await dec(...a); seen.pixels = Math.max(seen.pixels, b.width * b.height); return b } finally { seen.now-- }
    }
  })
  const p = await context.newPage()
  context.on('page', (pg) => { if (pg !== p) popups.push(pg.url()) })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc)
  const openRaw = async (raw) => {
    await p.evaluate(({ raw, sum }) => {
      const d = JSON.parse(window.bento.serialize())
      for (const f of d.folders) f.messages = []
      d.folders.find((f) => f.role === 'inbox').messages.push({ id: `m-files-${sum.messageId ?? ''}-${raw.length}`, raw, sum, flags: { seen: true }, labels: [], added: 1 })
      window.bento.loadDoc(JSON.stringify(d))
    }, { raw, sum: summarize(raw) })
    await p.locator('.mv-row').first().click()
    await p.waitForSelector('.mv-atts')
  }
  await openRaw(raw)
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
  await p.keyboard.press('Escape')

  // ── 7. pictures are decoded one at a time, and none that is huge
  const solo = (attachments, n) => buildMessage({ from: { name: 'Ana Ruiz', addr: 'ana@example.com' }, to: [{ name: '', addr: 'you@example.com' }],
    subject: `More files ${n}`, date: Date.UTC(2026, 11, 20, 11), messageId: `more${n}@example.com`, text: 'Attached.\n', attachments })
  const pic = (name, w, h) => ({ filename: name, type: 'image/png', bytes: new Uint8Array(png(w, h)) })
  await p.evaluate(() => Object.assign(window.__decodes, { now: 0, peak: 0, all: 0, pixels: 0 }))
  await openRaw(solo([pic('wall.png', 7000, 7000), ...[1, 2, 3, 4].map((n) => pic(`p${n}.png`, 1500, 1500))], 1))
  await p.waitForFunction(() => document.querySelectorAll('.mv-att-thumb').length >= 4 && Array.from(document.querySelectorAll('.mv-att-thumb')).every((c) => c.dataset.drawn), null, { timeout: 15000 }).catch(() => {})
  const dec = await p.evaluate(() => window.__decodes)
  ok(dec.all >= 4 && dec.peak === 1, `thumbnails are decoded one at a time (${dec.all} decoded, ${dec.peak} at once)`)
  ok(dec.all >= 4 && dec.pixels <= 25_000_000, `a 49-megapixel picture gets no thumbnail by itself (largest decoded: ${dec.pixels} pixels)`)

  // ── 8. one attachment: the keys stay in the preview
  await openRaw(solo([pic('one.png', 300, 200)], 2))
  await p.focus('.mv-att[data-kind="image"]')
  await p.keyboard.press('Space')
  const inside = () => p.evaluate(() => !!document.activeElement?.closest('.mv-attp'))
  const stays = []
  for (const k of ['Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab']) { await p.keyboard.press(k); stays.push(await inside()) }
  ok(stays.every(Boolean), `Tab and Shift+Tab never leave a preview of one attachment (${stays.map((x) => (x ? 'in' : 'OUT')).join(' ')})`)
  await p.locator('.mv-attp-name').click()
  ok(await inside(), 'nor does a click on its title')
  await p.keyboard.press('Shift+Tab')
  ok(await inside(), 'and Shift+Tab from there stays in it')
  await p.keyboard.press('Escape')

  // a file longer than the screen: the preview stays on it, and scrolls inside
  await openRaw(solo([{ filename: 'long.log', type: 'text/plain', bytes: enc('one line of a log\n'.repeat(3000)) }], 4))
  await p.locator('.mv-att[data-kind="text"]').click()
  const log = await p.evaluate(() => { const r = document.querySelector('.mv-attp').getBoundingClientRect(), s = document.querySelector('.mv-attp-stage'); return { t: r.top, b: r.bottom, scrolls: s.scrollHeight > s.clientHeight } })
  ok(log.t >= 0 && log.b <= 900 && log.scrolls, `a long text file scrolls inside the preview, which stays on screen (${JSON.stringify(log)})`)
  await p.keyboard.press('Escape')

  // ── 9. phone width
  await p.setViewportSize({ width: 360, height: 700 })
  const csv = Array.from({ length: 60 }, (_, r) => Array.from({ length: 30 }, (_, c) => `cell ${r} ${c}`).join(',')).join('\n')
  await openRaw(solo([
    { filename: `invoice.pdf${'\u00a0'.repeat(40)}.exe`, type: 'application/octet-stream', bytes: enc('MZ') },
    { filename: `invoice.pdf${'\u00a0'.repeat(40)}.csv`, type: 'text/csv', bytes: enc(csv) },
  ], 3))
  // the last character of a name, laid out: is it inside the box that clips it?
  const tail = (sel) => p.evaluate((sel) => {
    const name = document.querySelector(sel)
    const w = document.createTreeWalker(name, NodeFilter.SHOW_TEXT)
    let last = null
    while (w.nextNode()) last = w.currentNode
    const r = document.createRange()
    r.setStart(last, last.length - 4); r.setEnd(last, last.length)
    const a = r.getBoundingClientRect(), b = name.getBoundingClientRect()
    return { text: r.toString(), seen: a.width > 0 && a.left >= b.left - 1 && a.right <= b.right + 1 && b.right <= innerWidth }
  }, sel)
  const chip = await tail('.mv-att[data-kind="none"] .mv-att-name')
  ok(chip.text === '.exe' && chip.seen, `on a phone, a padded name still shows its real extension (${chip.text}, ${chip.seen})`)
  await p.locator('.mv-att[data-kind="table"]').click()
  const box = await p.evaluate(() => { const r = document.querySelector('.mv-attp').getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom } })
  ok(box.l >= 0 && box.r <= 360 && box.t >= 0 && box.b <= 700, `a wide table scrolls inside the preview, which stays on screen (${JSON.stringify(box)})`)
  const cellH = await p.evaluate(() => { const c = document.querySelector('.mv-attp-table td'), r = document.createRange(); r.selectNodeContents(c); return r.getClientRects().length })
  ok(cellH === 1, `and a short cell keeps to one line instead of a letter a line (${cellH} lines)`)
  const head = await tail('.mv-attp-name')
  ok(head.text === '.csv' && head.seen, `and the preview's title shows the extension (${head.text}, ${head.seen})`)
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/preview-phone.png` })
  await p.keyboard.press('Escape')
  ok(requests.length === 0 && popups.length === 0, 'and still nothing was requested')
} catch (e) {
  ok(false, `the run stopped: ${e.message.split('\n')[0]}`)
} finally {
  await browser.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
