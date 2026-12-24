// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail is fast where a person feels it: keypress to paint on a big mailbox.
//
//   npm run build:single --prefix mail && node scripts/test-mail-speed-browser.mjs
//
// Loads the BUILT shell with a generated mailbox of 20,000 messages (about
// 6,700 conversations, a quarter of them HTML) and measures, inside the page,
// from the keydown (or pointerdown, for a folder) to the first frame after the
// change is painted: the event's capture listener starts a requestAnimationFrame
// loop that waits until the screen shows the result, then one more frame, the
// "double rAF" that lands after the paint. Measured:
//
//   j / k          the cursor moves to the next / previous conversation
//   Enter          the conversation is open in the reader (its subject drawn)
//   e (list)       the row is gone and the cursor is on the next conversation
//   e (reader)     the next conversation is open in the reader
//   #              the row is gone and the cursor is on the next conversation
//   / and a word   the last keystroke's results are the list
//   folder switch  a click on Archive (and back on Inbox) draws that folder
//
// p50 and p95 of each are printed. A row passes when p50 < bound and p95 <
// 2 x bound. The bounds are generous: this container is slower than CI, and a
// frame or two (~17-33 ms) is part of every figure. They are scaled by a
// calibration loop (CALIBRATE_MS is what it took on the machine that set
// them), never below 1x.
//
// Measured on this container, 2026-12-21, p50 (origin/main → this change):
//   Enter 105 → 27-36 ms, e 99-113 → 26-34, # 94-97 → 24-27, search 169-198
//   → 38-51 (a 110 ms debounce, then a full search and 200 new rows per
//   keystroke), e in the reader: never showed the next conversation → 28-37,
//   folder switch 48-54 → 27-28. Bounds: 60 ms (Enter, e, #), 80 (e in the
//   reader), 90 (search): every one of these went red on origin/main.
// j / k (13 ms on both: one class change per row) and the folder switch (90 ms,
// passed on origin/main too) are regression guards with a bound they pass by
// a wide margin.
//
// Also checked, because fast must not mean wrong: archive and delete really
// move the messages, one ⌘Z takes one archive back, the inbox shows its empty
// state when it is emptied, and a search with no results echoes the query as
// text.
//
// Every http(s) request is aborted and recorded; any is a failure.
//
// Mutations (judged by exit code on a build that succeeded). All went red:
//   - the old 110 ms search debounce in place of the next frame: the search
//     row (p50 167 ms);
//   - every commit rebuilding everything (no hint: buildThreads, every row
//     redrawn) instead of the patch: the Enter, e and # rows (p50 99-106 ms);
//   - origin/main itself: no auto-advance (the e-in-the-reader row never
//     shows), no inbox zero, no query echo, and the rows above.
import { buildMessage, summarize } from '../mail/src/mime.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const SHELL = process.env.MAIL_SHELL || new URL('../mail/dist-single/Bento_Mail.bento.html', import.meta.url).href
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

// ── the mailbox: 20,000 messages in threads of three
const N = 20_000
const T0 = Date.UTC(2026, 0, 1)
const html = (i) => {
  const para = `<p style="margin:0 0 12px">Paragraph for message ${i}: the quarterly figures, the board pack and the minutes are attached as links below. <a href="https://example.org/doc/${i}">Open the document</a>.</p>`
  return `<!doctype html><html><head><style>p{font:14px sans-serif}</style></head><body><table width="100%"><tr><td>${para.repeat(12)}</td></tr></table></body></html>`
}
function raw(i) {
  const reply = i % 3 !== 0
  const thread = Math.floor(i / 3)
  const subject = `${reply ? 'Re: ' : ''}Plan ${thread} kiwi${thread % 50}`
  const base = buildMessage({
    from: { name: `Sender ${i % 97}`, addr: `sender${i % 97}@example.org` }, to: [{ name: '', addr: 'you@example.com' }],
    subject, text: `Message number ${i}.\nA second line of text for the snippet.\n`,
    date: T0 + i * 600_000, messageId: `big-${i}@example.org`, inReplyTo: reply ? `big-${i - 1}@example.org` : undefined,
  })
  if (thread % 4 !== 0) return base
  // a quarter of the mail is HTML, as real mail is: multipart/alternative
  const [head] = base.split('\r\n\r\n')
  const keep = head.split('\r\n').filter((l) => !/^Content-(Type|Transfer-Encoding):/i.test(l)).join('\r\n')
  return `${keep}\r\nContent-Type: multipart/alternative; boundary="b${i}"\r\n\r\n--b${i}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nMessage number ${i}.\r\nA second line of text for the snippet.\r\n--b${i}\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html(i)}\r\n--b${i}--\r\n`
}
const inbox = [], archive = [], projects = []
for (let i = 0; i < N; i++) {
  const r = raw(i)
  const m = { id: `m-${i}`, raw: r, sum: summarize(r), flags: { seen: i % 4 === 0 }, labels: [], added: 1 }
  const th = Math.floor(i / 3)
  ;(th % 10 < 6 ? inbox : th % 10 < 9 ? archive : projects).push(m)
}

const pct = (xs, q) => { const s = xs.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))] }
const fmt = (xs) => `p50 ${pct(xs, 0.5).toFixed(0)} ms, p95 ${pct(xs, 0.95).toFixed(0)} ms, n=${xs.length}`

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const requests = [], errors = []
  await context.route(/^https?:/, (r) => { requests.push(r.request().url()); return r.abort() })
  await context.routeWebSocket(/.*/, (ws) => { requests.push(ws.url()); ws.close() })
  const p = await context.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.bringToFront()
  await p.waitForFunction(() => window.bento?.doc)
  ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the page is visible, so requestAnimationFrame runs at the display rate')

  // calibration: a fixed amount of plain JavaScript work, timed in the page
  const calib = await p.evaluate(() => {
    const runs = []
    for (let r = 0; r < 5; r++) {
      const t0 = performance.now()
      let h = 0
      const m = new Map()
      for (let i = 0; i < 300_000; i++) { h = (h * 31 + i) | 0; m.set(`k${i & 4095}`, h) }
      runs.push(performance.now() - t0 + (h & 0) + (m.size & 0))
    }
    runs.sort((a, b) => a - b)
    return runs[2]
  })
  const CALIBRATE_MS = 30
  const scale = Math.max(1, calib / CALIBRATE_MS)
  console.log(`  calibration ${calib.toFixed(1)} ms (reference ${CALIBRATE_MS} ms): bounds x${scale.toFixed(2)}`)

  const loadMs = await p.evaluate(({ inbox, archive, projects }) => {
    const d = JSON.parse(window.bento.serialize())
    for (const f of d.folders) f.messages = []
    for (const c of d.calendars) c.events = []
    d.labels = []
    d.folders.find((f) => f.role === 'inbox').messages = inbox
    d.folders.find((f) => f.role === 'archive').messages = archive
    d.folders.push({ id: 'f-projects', name: 'Projects', messages: projects })
    const t0 = performance.now()
    window.bento.loadDoc(JSON.stringify(d))
    return performance.now() - t0
  }, { inbox, archive, projects })
  await p.waitForSelector('.mv-row')
  console.log(`  loadDoc of ${N.toLocaleString('en')} messages: ${loadMs.toFixed(0)} ms`)

  // ── the instrument. Armed before each input; the capture listener starts the
  // frame loop, so nothing between the rig and the page is in the figure.
  await p.evaluate(() => {
    const W = window
    const rowsBox = () => document.querySelector('.mv-rows')
    const cursorKey = () => rowsBox().querySelector('.mv-row.mv-cursor')?.dataset.key ?? ''
    const subject = () => (document.querySelector('.mv-read-scroll:not([hidden]) .mv-subject')?.textContent ?? '')
    const rowSubjects = (n) => Array.from(rowsBox().querySelectorAll('.mv-row')).slice(0, n).map((r) => r.querySelector('.mv-row-subject').textContent)
    W.__speed = {
      cursorKey, subject, rowSubjects,
      state: () => ({ cursor: cursorKey(), subject: subject(), keys: Array.from(rowsBox().querySelectorAll('.mv-row')).slice(0, 400).map((r) => r.dataset.key) }),
      preds: {
        cursorIs: (a) => cursorKey() === a.key,
        openIs: (a) => subject() === a.subject,
        goneAndCursor: (a) => !rowsBox().querySelector(`.mv-row[data-key="${a.gone}"]`) && cursorKey() === a.key,
        goneAndOpen: (a) => !rowsBox().querySelector(`.mv-row[data-key="${a.gone}"]`) && subject() === a.subject,
        searchShows: (a) => document.querySelector('.mv-search-input').value === a.word && document.querySelector('.mv-list-title').textContent === a.title &&
          rowSubjects(a.n).length === a.n && rowSubjects(a.n).every((s) => s.includes(a.word)),
        folderShows: (a) => document.querySelector('.mv-list-title').textContent === a.title && rowsBox().querySelector('.mv-row')?.dataset.key === a.first,
      },
      armed: null,
      result: null,
      arm(kind, pred, args) { this.result = null; this.armed = { kind, pred, args } },
    }
    const start = (e) => {
      const s = W.__speed
      const a = s.armed
      if (!a || a.kind !== e.type) return
      if (a.last && e.key !== a.last) return
      s.armed = null
      const t0 = performance.now()
      const deadline = t0 + 5000
      const check = () => {
        let yes = false
        try { yes = s.preds[a.pred](a.args) } catch { yes = false }
        if (yes) requestAnimationFrame(() => { s.result = performance.now() - t0 })
        else if (performance.now() > deadline) s.result = -1
        else requestAnimationFrame(check)
      }
      requestAnimationFrame(check)
    }
    addEventListener('keydown', start, true)
    addEventListener('pointerdown', start, true)
  })
  const arm = (kind, pred, args, last) => p.evaluate(({ kind, pred, args, last }) => { window.__speed.arm(kind, pred, args); window.__speed.armed.last = last }, { kind, pred, args, last })
  const result = async () => { await p.waitForFunction(() => window.__speed.result !== null, null, { timeout: 8000 }); return p.evaluate(() => window.__speed.result) }
  const state = () => p.evaluate(() => window.__speed.state())
  const settle = () => p.waitForTimeout(60)

  /** press `key`, wait for `pred`, return the latency (or -1 when it never showed) */
  async function timed(key, pred, args) {
    await arm('keydown', pred, args, key)
    await p.keyboard.press(key)
    return result()
  }

  // focus the list
  await p.locator('.mv-rows').focus()
  const bounds = {}
  const report = (name, xs, bound) => {
    const missed = xs.filter((x) => x < 0).length
    const real = xs.filter((x) => x >= 0)
    const b = bound * scale
    bounds[name] = b
    if (!real.length) { ok(false, `${name}: never showed (${missed} of ${xs.length})`); return }
    ok(missed === 0 && pct(real, 0.5) < b && pct(real, 0.95) < b * 2, `${name}: ${fmt(real)}${missed ? `, ${missed} never showed` : ''} (bound p50 < ${b.toFixed(0)} ms, p95 < ${(b * 2).toFixed(0)} ms)`)
  }

  // ── j / k
  {
    const js = [], ks = []
    for (let i = 0; i < 30; i++) {
      const s = await state()
      const idx = s.cursor ? s.keys.indexOf(s.cursor) : -1
      js.push(await timed('j', 'cursorIs', { key: s.keys[idx + 1] }))
      await settle()
    }
    for (let i = 0; i < 20; i++) {
      const s = await state()
      const idx = s.keys.indexOf(s.cursor)
      ks.push(await timed('k', 'cursorIs', { key: s.keys[idx - 1] }))
      await settle()
    }
    // regression guard: base is already fast here
    report('j (next conversation)', js, 60)
    report('k (previous conversation)', ks, 60)
  }

  // ── Enter opens, Escape goes back, j to the next
  {
    const xs = []
    for (let i = 0; i < 15; i++) {
      const s = await state()
      const want = await p.evaluate((k) => document.querySelector(`.mv-row[data-key="${k}"] .mv-row-subject`).textContent, s.cursor)
      xs.push(await timed('Enter', 'openIs', { subject: want.replace(/^Re: /, '') }))
      await settle()
      await p.keyboard.press('Escape')
      await p.keyboard.press('j')
      await settle()
    }
    report('Enter (open the conversation)', xs, 60)
  }

  // ── e and # from the list
  const triage = async (key, n) => {
    const xs = []
    for (let i = 0; i < n; i++) {
      const s = await state()
      const idx = s.keys.indexOf(s.cursor)
      xs.push(await timed(key, 'goneAndCursor', { gone: s.cursor, key: s.keys[idx + 1] }))
      await settle()
    }
    return xs
  }
  const inboxBefore = await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'inbox').messages.length)
  report('e (archive, list)', await triage('e', 15), 60)
  const inboxAfter = await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'inbox').messages.length)
  ok(inboxBefore - inboxAfter === 45, `the 15 archived conversations really left the inbox (${inboxBefore} → ${inboxAfter} messages)`)
  report('# (delete, list)', await triage('#', 10), 60)
  ok(await p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'trash').messages.length) === 30, 'the 10 deleted conversations are in Trash')

  // one ⌘Z takes back the last delete only
  {
    const s = await state()
    const trash = () => p.evaluate(() => window.bento.doc.folders.find((f) => f.role === 'trash').messages.length)
    await p.keyboard.press('Control+z')
    await settle()
    ok(await trash() === 27, 'one ⌘Z takes back one delete')
    const s2 = await state()
    ok(s2.keys.length >= s.keys.length, 'and its row is back in the list')
  }

  // ── e in the reader: the next conversation opens
  {
    const xs = []
    let s = await state()
    await p.keyboard.press('Enter')
    await settle()
    for (let i = 0; i < 12; i++) {
      s = await state()
      const idx = s.keys.indexOf(s.cursor)
      const next = await p.evaluate((k) => document.querySelector(`.mv-row[data-key="${k}"] .mv-row-subject`)?.textContent ?? '', s.keys[idx + 1])
      xs.push(await timed('e', 'goneAndOpen', { gone: s.cursor, subject: next.replace(/^Re: /, '') }))
      await settle()
      if (xs[xs.length - 1] < 0) break
    }
    report('e (archive in the reader, next conversation shown)', xs, 80)
    // what the reader advanced to was marked read in the same step as the archive
    const shown = await p.evaluate(() => ({ open: document.querySelectorAll('.mv-row.mv-open').length, unread: document.querySelectorAll('.mv-row.mv-open.mv-unread').length }))
    ok(shown.open === 1 && shown.unread === 0, `the conversation the reader advanced to is open and read (${JSON.stringify(shown)})`)
    // one ⌘Z takes back that one thing: the archive, and the reading it led to
    const msgsOf = (key) => p.evaluate((key) => {
      for (const f of window.bento.doc.folders) for (const m of f.messages) if (m.id === key) return { folder: f.role, seen: !!m.flags.seen }
      return null
    }, key)
    s = await state()
    const idx = s.keys.indexOf(s.cursor)
    const gone = s.cursor, nextKey = s.keys[idx + 1]
    const unreadNext = await p.evaluate((k) => window.bento.doc.folders.flatMap((f) => f.messages).filter((m) => m.id.startsWith('m-') && m.sum.subject.includes(document.querySelector(`.mv-row[data-key="${k}"] .mv-row-subject`).textContent.replace(/^Re: /, '')) && !m.flags.seen).length, nextKey)
    await p.keyboard.press('e')
    await settle()
    const archived = await msgsOf(gone)
    await p.keyboard.press('Control+z')
    await settle()
    const back = await msgsOf(gone)
    const unreadAgain = await p.evaluate((k) => window.bento.doc.folders.flatMap((f) => f.messages).filter((m) => m.sum.subject.includes(document.querySelector(`.mv-row[data-key="${k}"] .mv-row-subject`).textContent.replace(/^Re: /, '')) && !m.flags.seen).length, nextKey)
    ok(archived?.folder === 'archive' && back?.folder === 'inbox' && unreadAgain === unreadNext,
      `one ⌘Z after e in the reader puts the conversation back and the next one unread again (${archived?.folder} → ${back?.folder}; unread ${unreadNext} → ${unreadAgain})`)
    await p.keyboard.press('Escape')
    await settle()
  }

  // ── / and a word
  {
    const xs = []
    for (const word of ['kiwi37', 'kiwi12', 'kiwi45', 'kiwi8', 'kiwi29', 'kiwi41']) {
      await p.keyboard.press('/')
      await p.keyboard.press('Control+a')
      await p.keyboard.press('Backspace')
      await p.waitForTimeout(250)
      for (const ch of word.slice(0, -1)) { await p.keyboard.press(ch); await p.waitForTimeout(35) }
      const last = word.at(-1)
      await arm('keydown', 'searchShows', { word, title: 'Search results', n: 5 }, last)
      await p.keyboard.press(last)
      xs.push(await result())
      await p.waitForTimeout(250)
    }
    report('/ and a word (the last keystroke to its results)', xs, 90)
    // a search with no results says so, and echoes the query as text
    await p.keyboard.press('Control+a')
    await p.keyboard.type('<b>zz</b>nothing', { delay: 10 })
    await p.waitForTimeout(400)
    const none = await p.evaluate(() => {
      const box = document.querySelector('.mv-rows-none')
      return { text: box?.textContent ?? '', bold: !!box?.querySelector('b'), q: box?.querySelector('.mv-empty-query')?.textContent ?? '' }
    })
    ok(none.text.includes('No conversations match') && none.q.includes('<b>zz</b>nothing') && !none.bold, `a search with no results says so, with the query as text and a hint (${JSON.stringify(none)})`)
    await p.keyboard.press('Escape')
    await p.keyboard.press('Escape')
    await settle()
  }

  // ── folder switch, by click
  {
    const xs = []
    // the first row of each: drawn once, untimed
    const firstOf = async (role) => {
      await p.click(`.mv-side-item[data-role="${role}"]`)
      return p.evaluate(() => document.querySelector('.mv-rows .mv-row').dataset.key)
    }
    const arch = await firstOf('archive'), inb = await firstOf('inbox')
    const title = (role) => p.evaluate((role) => document.querySelector(`.mv-side-item[data-role="${role}"] .mv-side-name`).textContent, role)
    for (let i = 0; i < 6; i++) {
      await arm('pointerdown', 'folderShows', { title: await title('archive'), first: arch })
      await p.click('.mv-side-item[data-role="archive"]')
      xs.push(await result())
      await settle()
      await arm('pointerdown', 'folderShows', { title: await title('inbox'), first: inb })
      await p.click('.mv-side-item[data-role="inbox"]')
      xs.push(await result())
      await settle()
    }
    report('folder switch (click to the folder drawn)', xs, 90)
  }

  // ── the row collapses out: measured geometry, not a style read back
  const collapse = async (page) => {
    await page.locator('.mv-rows').focus()
    if (!(await page.evaluate(() => !!document.querySelector('.mv-row.mv-cursor')))) await page.keyboard.press('j')
    const h0 = await page.evaluate(() => document.querySelector('.mv-row.mv-cursor').getBoundingClientRect().height)
    await page.evaluate(() => {
      window.__hs = []
      addEventListener('keydown', () => {
        const t0 = performance.now()
        const tick = () => {
          const n = document.querySelector('.mv-rows .mv-row-leaving')
          window.__hs.push(n ? n.getBoundingClientRect().height : -1)
          if (performance.now() - t0 < 600) requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }, { once: true, capture: true })
    })
    await page.keyboard.press('e')
    await page.waitForTimeout(800)
    return { h0, hs: await page.evaluate(() => window.__hs), left: await page.evaluate(() => document.querySelectorAll('.mv-row-leaving').length) }
  }
  {
    const c = await collapse(p)
    const mid = c.hs.filter((h) => h > 1 && h < c.h0 - 1)
    const before = c.hs.slice(0, c.hs.indexOf(-1))
    ok(mid.length >= 2 && before.every((h) => h <= c.h0 + 1) && c.hs.at(-1) === -1 && c.left === 0,
      `an archived row collapses: its measured height passes through ${mid.length} values between 0 and ${c.h0.toFixed(0)} px, then it is gone (${c.hs.map((h) => h.toFixed(0)).join(' ')})`)
    const rp = await context.browser().newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }).then((x) => x.newPage())
    await rp.goto(SHELL)
    await rp.bringToFront()
    await rp.waitForFunction(() => window.bento?.doc && document.querySelector('.mv-row'))
    const r = await collapse(rp)
    ok(r.hs.length > 0 && r.hs.every((h) => h === -1), `with prefers-reduced-motion the row is simply gone (${r.hs.length} frames, none with a leaving row)`)
    await rp.context().close()
    await p.bringToFront()
  }

  // ── inbox zero: empty the inbox, see the calm state
  {
    await p.evaluate(() => {
      const d = JSON.parse(window.bento.serialize())
      const ib = d.folders.find((f) => f.role === 'inbox')
      d.folders.find((f) => f.role === 'archive').messages.push(...ib.messages.slice(1))
      ib.messages = ib.messages.slice(0, 1)
      window.bento.loadDoc(JSON.stringify(d))
    })
    await p.click('.mv-side-item[data-role="inbox"]')
    await p.locator('.mv-rows').focus()
    await p.keyboard.press('j')
    await p.keyboard.press('e')
    await p.waitForSelector('.mv-rows-none')
    const zero = await p.evaluate(() => {
      const box = document.querySelector('.mv-rows-none')
      return { zero: box.classList.contains('mv-zero'), text: box.textContent, svg: !!box.querySelector('svg'), time: box.querySelector('time')?.textContent ?? '' }
    })
    ok(zero.zero && zero.text.includes('all caught up') && zero.svg && /\d/.test(zero.time), `archiving the last conversation shows inbox zero, with the time and a drawing (${JSON.stringify(zero)})`)
    await p.click('.mv-side-item[data-role="drafts"]')
    const plain = await p.evaluate(() => { const b = document.querySelector('.mv-rows-none'); return { zero: b.classList.contains('mv-zero'), text: b.textContent } })
    ok(!plain.zero && plain.text.length > 0, `another empty folder has a plain empty state (${JSON.stringify(plain)})`)
  }

  await p.waitForTimeout(200)
  ok(requests.length === 0, `nothing was requested (${JSON.stringify(requests.slice(0, 3))})`)
  ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
