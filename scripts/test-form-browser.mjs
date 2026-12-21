// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/form, the whole loop in the packaged shell: an owner file makes a form
// copy, somebody answers it, and the sealed response comes back.
//
//   npm run build:single --prefix form && node scripts/test-form-browser.mjs
//   … --collector    the same, and all of 9 and 10 (full tier: they are slow)
//
// WHAT THIS PROVES, in the built single file, opened from file://:
//   1. it boots into the builder with no page error and NO request of any
//      kind beyond the file itself: a form never phones home, and this slice
//      has no network code to do it with;
//   2. the copy for respondents carries no private key and no responses, as
//      an object and as the bytes of the file that would be sent;
//   3. that file, opened on its own, is fill mode and nothing else: no
//      builder, no results, no tabs to reach them;
//   4. answering it through the real controls yields a response code the
//      owner file imports: one response, the answers in the CSV;
//   5. the same code again is a duplicate, and a response sealed for another
//      form (same key, another docId) is rejected.
//   6. a form holding one of each later question type (yes / no, rating,
//      ranking, grid, time, email, web address, phone, consent, and "Other")
//      is answered through its real controls, the ranking by keyboard alone,
//      and the row comes out of the owner's CSV as typed.
//   7. a collector: two people answer on one device; the confirmation shows no
//      code and no answer; a change of language keeps what is being typed and
//      never what was cleared; no storage of any kind holds anything typed (with a
//      form copy's draft as the control); the next person starts blank; a
//      reload brings the sealed responses back; its recovery snapshot is not
//      the owner's; and the owner file imports both ways it can be handed back.
//   9. (the first row in every run, the rest with --collector)
//      one collector in several windows over one file: the three ways the
//      first collector lost a response; no response is lost in either order,
//      at once, or when the file changes between the read and the write; a
//      file that is not this collector, cannot be read, or leaves no room is
//      left byte for byte; "saved" is read back, and looked at again; and while
//      a response is in the window only, a warning stays and closing asks.
//      The file is a fake behind showSaveFilePicker, held by this rig. It does
//      NOT prove how a real disk, permission prompt, synced folder or host
//      behaves, nor anything about a second device.
//  11. (with --collector) a save that does not finish, on the file or behind
//      a real transaction on the browser's store: the window that has the lock
//      keeps it and warns; the others stop waiting, write nothing, say "not
//      saved yet", never seal twice and never go back to the answers; a late
//      finish, a retry, an export and an import in either order lose and repeat
//      nothing; and the moment the lock and the wait's timer meet, a permission
//      prompt, a closed window and a browser with no locks.
//  10. (with --collector) the language picker is off while a response is being sealed.
//  12. a theme and one question at a time: the theme's colours are the ones
//      on the screen (read from rendered pixels, against an unthemed control);
//      the header, the cards and the progress bar are drawn where they belong
//      (measured boxes, never a style read back); one at a time, Enter goes
//      on, a required answer stops it with the error summary focused, a letter
//      picks an option and never while typing, Shift+Enter is a new line, a
//      hidden question is skipped, Back keeps answers, the transition runs and
//      is gone under reduced motion, nothing scrolls sideways at 320px, the
//      respondent can switch to all at once, and the response is sealed and
//      read by the owner file; a theme the owner's preview cannot use says so.
//  13. the builder's Design panel: a preset chosen by arrow keys alone is one
//      undoable commit each, and its colours are the ones on the screen in the
//      panel's preview, the Preview tab and a saved form copy (rendered pixels,
//      the builder chrome around it unchanged); a low-contrast accent typed in
//      is kept and the panel says "Too low" with its ratio; "One question at a
//      time" ticked by keyboard makes the saved copy show one question per
//      step; typing elsewhere leaves the verdicts' live regions quiet; Alt+Arrow
//      chooses no preset; Reset clears the theme; and at 390x844 nothing
//      scrolls sideways and every target is 44px.
//   8. the interface follows the READER's language and the file never learns
//      it: German chrome and German errors with `bento-lang` set to de, a
//      typed answer kept when the language is changed in the form copy's
//      header, no English left in fill mode under the audit locale, and a
//      form copy saved from a German window identical in its <html> and
//      <body> tags to the shell, with no language in its document.
//
// Never skips: with no browser the import below throws and the rig fails.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const engines = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const ENGINE = process.env.BENTO_BROWSER || 'chromium'

const COLLECTOR = process.argv.includes('--collector')
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const SHELL = process.env.FORM_SHELL || new URL('../form/dist-single/Bento_Form.bento.html', import.meta.url).href
const NAME = 'Ada Lovelace'
const CHOICE = 'Yes, I will be there'

const tmp = mkdtempSync(join(tmpdir(), 'bento-form-rig-'))
const browser = await engines[ENGINE].launch({ executablePath: ENGINE === 'chromium' ? process.env.CHROME_PATH : undefined, headless: true })
const engineName = `${browser.browserType().name()} ${browser.version()}`
try {
  // Everything the pages ask for, and nothing let out: http(s) is aborted and
  // sockets are closed, so a request is counted without ever leaving.
  const requests = []
  const sockets = []
  const errors = []
  const contexts = []
  /** A browser profile of its own (its own localStorage), under the same
   *  guards. `lang` is the reader's stored language choice, set before any
   *  page script runs: 'bento-lang' is the key kernel/src/i18n.ts reads. */
  const newContext = async (lang) => {
    const c = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    c.on('request', (r) => requests.push(r.url()))
    await c.route(/^https?:/, (r) => r.abort())
    await c.routeWebSocket(/.*/, (ws) => { sockets.push(ws.url()); ws.close() })
    if (lang) await c.addInitScript((l) => { try { localStorage.setItem('bento-lang', l) } catch { /* the checks below would show it */ } }, lang)
    contexts.push(c)
    return c
  }
  const context = await newContext()
  const watch = (page, name) => {
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`))
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: console: ${m.text()}`) })
  }
  const outside = () => requests.filter((u) => !/^(?:file|blob|data):/.test(u))

  // ---- 1. the owner file
  const owner = await context.newPage()
  watch(owner, 'owner')
  await owner.goto(SHELL)
  await owner.waitForFunction(() => window.bento?.doc)
  ok(await owner.locator('[data-builder]').count() > 0, 'a fresh shell boots into the builder')
  ok(await owner.locator('[role="tablist"] [role="tab"][data-tab]').count() === 3
    && await owner.locator('[data-tab="build"][aria-selected="true"]').count() === 1,
  'the owner file has the three tabs, Build selected')
  // the collection key is minted at boot (WebCrypto, so a moment later)
  await owner.waitForFunction(() => !!window.bento.doc.collect?.priv, null, { timeout: 5000 }).catch(() => {})
  const key = await owner.evaluate(() => ({ ...window.bento.doc.collect }))
  ok(!!key.pub && !!key.priv, 'the owner file holds a collection key pair')

  // ---- 2. the copy for respondents
  const copy = await owner.evaluate(() => window.bento.respondentCopy())
  ok(!!copy && copy.copy === 'form' && copy.collect?.pub === key.pub && !('priv' in copy.collect) && !('responses' in copy),
    'respondentCopy() has the public key, no private key and no responses')
  const html = await owner.evaluate(() => window.bento.serializeCopy())
  ok(typeof html === 'string' && html.includes(key.pub) && !!key.priv && !html.includes(key.priv),
    'the form copy\'s file does not contain the private key anywhere')
  const copyFile = join(tmp, 'picnic-form.bento.html')
  writeFileSync(copyFile, html)

  /** Open a form copy and answer the required questions through its controls. */
  const answer = async (file, name) => {
    const page = await context.newPage()
    watch(page, name)
    await page.goto(pathToFileURL(file).href)
    await page.waitForFunction(() => window.bento?.doc)
    const shape = await page.evaluate(() => ({
      mode: window.bento.mode,
      fill: document.querySelectorAll('[data-fill]').length,
      builder: document.querySelectorAll('[data-builder]').length,
      results: document.querySelectorAll('[data-results]').length,
      tabs: document.querySelectorAll('[role="tablist"], [role="tab"]').length,
      api: Object.keys(window.bento).sort().join(),
    }))
    await page.locator('[data-item="q-name"] input').fill(NAME)
    await page.locator('[data-item="q-coming"] label', { hasText: CHOICE }).click()
    // walk the pages: Next while there is one, then Submit
    for (let i = 0; i < 10; i++) {
      const next = page.locator('[data-fill] button', { hasText: /^Next$/ })
      if (await next.count() && await next.isVisible()) await next.click()
      else break
    }
    await page.locator('[data-fill] button[type="submit"]').click()
    await page.waitForSelector('[data-response-code]', { state: 'attached', timeout: 5000 }).catch(() => {})
    const code = await page.evaluate(() => document.querySelector('[data-response-code]')?.value ?? '')
    await page.close()
    return { shape, code }
  }

  // ---- 3 and 4. fill the copy, bring the response home
  const filled = await answer(copyFile, 'form copy')
  ok(filled.shape.mode === 'fill' && filled.shape.fill === 1 && filled.shape.builder === 0 && filled.shape.results === 0 && filled.shape.tabs === 0,
    `the form copy boots into fill mode and nothing else (${JSON.stringify(filled.shape)})`)
  // (`loader` is the shell loader's own note of the path it took)
  ok(filled.shape.api.replace(',loader', '') === 'doc,format,mode,version',
    `the form copy's scripting surface has none of the owner's calls (${filled.shape.api})`)
  ok(filled.code.length > 40, `submitting through the real controls gives a response code (${filled.code.length} characters)`)

  const first = await owner.evaluate((c) => window.bento.importResponses([c]), filled.code)
  ok(first.added === 1 && first.rejected === 0, `the owner file imports it: added 1 (${JSON.stringify(first)})`)
  const held = await owner.evaluate(() => ({
    n: Object.keys(window.bento.doc.responses ?? {}).length,
    tab: document.querySelector('[data-tab="results"]')?.textContent ?? '',
    csv: window.bento.toCSV(),
  }))
  ok(held.n === 1 && /1/.test(held.tab), `the owner file holds one response and the Results tab says so ("${held.tab}")`)
  const lines = held.csv.split(/\r?\n/).filter(Boolean)
  ok(lines.length === 2 && lines[1].includes(NAME) && lines[1].includes(CHOICE),
    `the CSV is a header and one row carrying the answers (${lines.length} lines; row ${JSON.stringify(lines[1] ?? '')})`)

  // the typed hand-off to bento/dash, from the same owner page
  const dash = await owner.evaluate(() => {
    const d = window.bento.toDashDoc()
    const s = d.sheets[0]
    return { format: d.format, sheets: d.sheets.length, runs: s.rids, json: JSON.stringify(d) }
  })
  ok(dash.format === 'bento/dash' && dash.sheets === 1 && JSON.stringify(dash.runs) === '[[1,1]]' && dash.json.includes(NAME),
    `toDashDoc() is a bento/dash document with one row carrying the answer (${dash.format}, rows ${JSON.stringify(dash.runs)})`)
  ok(outside().length === 0 && sockets.length === 0,
    `building it made no request: ${outside().length} non-file, ${sockets.length} socket(s)`)

  // ---- 5. again, and for another form
  const again = await owner.evaluate((c) => window.bento.importResponses([c]), filled.code)
  ok(again.added === 0 && again.duplicate === 1, `the same code again is a duplicate (${JSON.stringify(again)})`)

  // The same form copy under another docId: the key is right, the form is not.
  const otherId = '00000000-0000-4000-8000-00000000f0f0'
  const otherFile = join(tmp, 'other-form.bento.html')
  writeFileSync(otherFile, html.split(copy.docId).join(otherId))
  ok(html.includes(copy.docId) && copy.docId !== otherId, 'the second copy differs from the first in its docId only')
  const other = await answer(otherFile, 'other form')
  ok(other.code.length > 40 && other.code !== filled.code, 'the other form seals a response of its own')
  const foreign = await owner.evaluate((c) => window.bento.importResponses([c]), other.code)
  const after = await owner.evaluate(() => Object.keys(window.bento.doc.responses ?? {}).length)
  ok(foreign.rejected === 1 && foreign.added === 0 && after === 1,
    `a response sealed for another form is rejected (${JSON.stringify(foreign)}; ${after} held)`)

  // ---- 7. a collector (run here, while the owner file still asks the picnic's questions)
  {
    const colHtml = await owner.evaluate(() => window.bento.serializeCollector())
    ok(!!colHtml && colHtml.includes(key.pub) && !colHtml.includes(key.priv) && !colHtml.includes(NAME),
      'the collector file holds the public key, and neither the private key nor an answer')
    const colFile = join(tmp, 'picnic-collector.bento.html')
    writeFileSync(colFile, colHtml)
    /** Everything this browser holds for file:// pages, as text. */
    const stored = (page) => page.evaluate(async () => {
      const out = [JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage })]
      for (const { name } of await indexedDB.databases()) {
        const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
        for (const s of db.objectStoreNames) {
          out.push(JSON.stringify(await new Promise((res) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => res(r.result) })))
        }
        db.close()
      }
      return out.join('\n')
    })
    const typeName = (page, name) => page.locator('[data-item="q-name"] input').fill(name)

    // the control: a form copy DOES keep a draft, and the probe sees it
    const draft = await context.newPage()
    watch(draft, 'draft')
    await draft.goto(pathToFileURL(copyFile).href)
    await draft.waitForFunction(() => window.bento?.doc)
    await typeName(draft, 'Control Draft Person')
    await draft.waitForFunction(() => JSON.stringify({ ...localStorage }).includes('Control Draft Person'), null, { timeout: 4000 }).catch(() => {})
    ok((await stored(draft)).includes('Control Draft Person'), 'a form copy keeps a draft in the browser, and the probe sees it (the control)')
    await draft.close()

    const col = await context.newPage()
    watch(col, 'collector')
    await col.goto(pathToFileURL(colFile).href)
    await col.waitForFunction(() => window.bento?.mode === 'collector')
    const shape = await col.evaluate(() => ({
      api: Object.keys(window.bento).sort().join().replace(',loader', ''), docId: window.bento.doc.docId, collects: window.bento.doc.collects,
      owner: document.querySelectorAll('[data-builder], [data-results], [role="tab"]').length,
      off: document.querySelector('form[data-fill]')?.autocomplete,
    }))
    ok(shape.api === 'doc,format,mode,serialize,version' && shape.owner === 0 && shape.off === 'off',
      `the collector is fill mode with no owner call, and autofill is off (${JSON.stringify(shape)})`)
    ok(shape.collects === copy.docId && shape.docId !== copy.docId, 'it has its own docId and collects for the owner file\'s')

    // a change of language redraws the form: the answers cross it in memory only
    const LANG = 'Half Typed-Answer'
    await typeName(col, LANG)
    await col.waitForTimeout(500) // a pause: no draft timer (400 ms) is left pending to hand the answer over
    await col.locator('.fm-lang').selectOption('de')
    const inDe = { name: await col.locator('[data-item="q-name"] input').inputValue(), save: await col.locator('.fm-right .fm-primary').innerText(), stored: (await stored(col)).includes(LANG) }
    await col.locator('[data-clear-all]').click()
    await col.locator('.fm-lang').selectOption('en')
    const cleared = await col.locator('[data-item="q-name"] input').inputValue()
    ok(inDe.name === LANG && inDe.save === 'Speichern' && !inDe.stored && cleared === '',
      `changing the language keeps a half-typed answer without storing it, and never brings back a cleared one (${JSON.stringify({ ...inDe, cleared })})`)

    const person = async (name, dwell = 0) => {
      await typeName(col, name)
      if (dwell) await col.waitForTimeout(dwell)
      const typing = await stored(col)
      await col.locator('[data-item="q-coming"] label', { hasText: CHOICE }).click()
      for (let i = 0; i < 10; i++) {
        const next = col.locator('[data-fill] button', { hasText: /^Next$/ })
        if (await next.count() && await next.isVisible()) await next.click()
        else break
      }
      await col.locator('[data-fill] button[type="submit"]').click()
      await col.waitForSelector('.fm-fill-done[data-phase="kept"]', { timeout: 5000 })
      return { typing, text: await col.evaluate(() => document.documentElement.outerHTML), kept: await stored(col), saved: await col.evaluate(() => window.bento.serialize()) }
    }
    const P1 = 'Hedy Collector-One', P2 = 'Grace Collector-Two'
    const one = await person(P1, 700) // past the draft delay a form copy has
    const ct = await col.evaluate(() => window.bento.doc.sealed[0]?.ct ?? '')
    ok(!one.typing.includes(P1), 'what is being typed is never kept in the browser')
    ok(!one.text.includes(P1) && !one.text.includes('data-response-code'), 'after Submit the page holds no answer and no response code')
    ok(ct.length > 100 && one.kept.includes(ct) && !one.kept.includes(P1), 'the browser keeps the sealed envelope and no answer')
    ok(one.saved.includes(ct) && !one.saved.includes(P1) && !one.saved.includes(key.priv), 'and so do the bytes Save writes')
    await col.locator('[data-next-person]').click()
    ok(await col.locator('[data-item="q-name"] input').inputValue() === '' && await col.locator('[data-fill] input:checked').count() === 0,
      'the next person starts with a blank form')
    await typeName(col, 'Walked Away')
    await col.locator('[data-clear-all]').click()
    ok(await col.locator('[data-item="q-name"] input').inputValue() === '', '"Clear and start over" blanks a half-filled form')
    const two = await person(P2)
    ok(!two.kept.includes(P2) && !two.text.includes(P1) && !two.text.includes(P2), 'the second person\'s answers stay sealed too, and nothing of the first shows')

    const rows = await col.evaluate(async () => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('bento-form-autosave'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
      const all = await new Promise((res) => { const r = db.transaction('recovery').objectStore('recovery').getAll(); r.onsuccess = () => res(r.result) })
      db.close()
      return all.map((s) => ({ docId: s.docId, copy: JSON.parse(s.json).copy ?? 'owner' }))
    })
    ok(rows.some((r) => r.docId === shape.docId && r.copy === 'collector') && !rows.some((r) => r.docId === copy.docId && r.copy === 'collector'),
      `its recovery snapshot is its own, never the owner file's (${JSON.stringify(rows)})`)

    // the file on disk still holds none: a reload is the crash case
    col.once('dialog', (d) => { void d.accept() })
    await col.goto('about:blank')
    await col.goto(pathToFileURL(colFile).href)
    await col.waitForFunction(() => window.bento?.doc?.sealed?.length === 2, null, { timeout: 5000 }).catch(() => {})
    const back = await col.evaluate(() => ({ n: window.bento.doc.sealed.length, says: document.querySelector('[data-collected]')?.textContent ?? '' }))
    ok(back.n === 2 && /2/.test(back.says), `reopened without a save, both sealed responses are back (${JSON.stringify(back)})`)

    const dl = col.waitForEvent('download')
    await col.locator('[data-handover]').click()
    const handed = readFileSync(await (await dl).path(), 'utf8')
    ok(!handed.includes(P1) && !handed.includes(P2), 'the responses file handed over holds no answer in the clear')
    const whole = await col.evaluate(() => window.bento.serialize())
    await col.close()
    const got = await owner.evaluate((t) => window.bento.importResponses([t]), whole)
    const gotCsv = await owner.evaluate(() => window.bento.toCSV())
    ok(got.added === 2 && got.rejected === 0 && gotCsv.includes(P1) && gotCsv.includes(P2),
      `the owner file imports the collector file itself, both answers readable there (${JSON.stringify(got)})`)
    const twice = await owner.evaluate((t) => window.bento.importResponses([t]), handed)
    ok(twice.added === 0 && twice.duplicate === 2, `and the responses file is the same two again (${JSON.stringify(twice)})`)
  }

  // ---- 9. one collector, several windows, one file
  {
    const colPath = join(tmp, 'picnic-collector.bento.html')
    const url = pathToFileURL(colPath).href
    const base = readFileSync(colPath, 'utf8')
    const BLOCK = /(<script type="application\/bento\+json" id="bento-doc">)([^<]*)(<\/script>)/
    const docOf = (html) => { try { return JSON.parse(BLOCK.exec(html)[2]) } catch { return null } }
    /** The same collector file with its document changed. */
    const withDoc = (change) => base.replace(BLOCK, (_, a, body, z) => {
      const d = JSON.parse(body)
      change(d)
      return a + JSON.stringify(d).replace(/</g, '\\u003c') + z
    })
    const inFile = (disk, cts) => cts.every((ct) => (docOf(disk.text)?.sealed ?? []).some((e) => e.ct === ct))

    /** A context whose save picker hands out one file, held here. Like a real
     *  one: a write lands whole at close() with a new time, and getFile() is
     *  the file as it was when asked. */
    const desk = async ({ store = true, picker = true, slow = false, hollow = false, limit = 0, locks = 'real' } = {}) => {
      const c = await newContext('en')
      const disk = { text: '', at: 1, picks: 0, reads: 0, writes: 0, fail: '', onRead: null, hold: null, asked: 0, prompt: null, let: [] }
      const gate = () => new Promise((r) => { disk.let.push(r) })
      /** The next write (or permission question) waits for release(). */
      disk.stick = () => { disk.hold = gate() }
      disk.ask = () => { disk.prompt = gate() }
      disk.release = () => { for (const go of disk.let.splice(0)) go() }
      await c.exposeFunction('__ask', async () => { if (disk.prompt) { disk.asked++; await disk.prompt } })
      await c.exposeFunction('__pick', () => { disk.picks++ })
      await c.exposeFunction('__disk', () => {
        disk.reads++
        if (disk.fail === 'read') return null
        const now = { text: disk.text, at: disk.at }
        disk.onRead?.()
        return now
      })
      await c.exposeFunction('__write', async (text) => {
        disk.writes++
        const hold = disk.hold
        disk.hold = null // only the first write waits
        await hold
        if (disk.fail === 'write') return false
        if (disk.fail !== 'swallow') disk.text = text
        disk.at++
        return true
      })
      await c.addInitScript((o) => {
        if (o.picker) {
          window.showSaveFilePicker = async () => {
            await window.__pick()
            return {
              kind: 'file', name: 'shared.bento.html',
              getFile: async () => {
                const d = await window.__disk()
                if (!d) throw new DOMException('gone', 'NotFoundError')
                return new File([d.text], 'shared.bento.html', { lastModified: d.at })
              },
              createWritable: async () => {
                await window.__ask()
                const parts = []
                return { write: async (x) => { parts.push(x) }, close: async () => { if (!await window.__write(await new Blob(parts).text())) throw new Error('disk failed') }, abort: async () => {} }
              },
            }
          }
        } else delete window.showSaveFilePicker
        if (!o.store) Object.defineProperty(window, 'indexedDB', { value: undefined })
        // a store whose put() succeeds, with a key, and keeps nothing
        if (o.hollow) IDBObjectStore.prototype.put = function () { return this.count() }
        // every seal is counted; with `slow`, sealing waits until the rig lets it go
        const real = crypto.subtle.encrypt.bind(crypto.subtle)
        window.__seals = 0
        const gate = o.slow ? new Promise((go) => { window.__go = go }) : null
        crypto.subtle.encrypt = async (...a) => { window.__seals++; await gate; return real(...a) }
        // The app's 8 s limit, shortened HERE: the app has no switch for it.
        if (o.limit) {
          const set = window.setTimeout.bind(window)
          window.setTimeout = (fn, ms, ...a) => set(fn, ms === 8000 ? o.limit : ms, ...a)
        }
        window.__granted = 0
        window.__aborted = 0
        if (o.locks === 'none') Object.defineProperty(navigator, 'locks', { value: undefined })
        else if (o.locks !== 'real') {
          Object.defineProperty(navigator, 'locks', { value: { request: (name, opts, fn) => new Promise((res, rej) => {
            const grant = () => { window.__granted++; Promise.resolve().then(() => fn({ name })).then(res, rej) }
            opts.signal.addEventListener('abort', () => { window.__aborted++; if (o.locks === 'late') grant() })
            if (o.locks === 'first') grant()
          }) } })
        }
      }, { store, picker, slow, hollow, limit, locks })
      return { c, disk }
    }
    const win = async (c, name, at = url) => {
      const p = await c.newPage()
      watch(p, name)
      await p.goto(at)
      await p.waitForFunction(() => window.bento?.mode)
      return p
    }
    /** The owner file again, on its own, for an import that starts from what it holds. */
    const win2 = async (path) => {
      const p = await context.newPage()
      watch(p, 'owner copy')
      await p.goto(pathToFileURL(path).href)
      await p.waitForFunction(() => window.bento?.importResponses)
      return p
    }
    const fill = async (p) => {
      await p.locator('[data-item="q-name"] input').fill('Two Windows')
      await p.locator('[data-item="q-coming"] label', { hasText: CHOICE }).click()
    }
    /** Through the pages in whatever language, then Submit. */
    const send = async (p) => {
      for (let i = 0; i < 10; i++) {
        const next = p.locator('[data-fill] .fm-fill-nav button.fm-primary:not([type="submit"]):not([hidden])')
        if (await next.count()) await next.click()
        else break
      }
      await p.locator('[data-fill] button[type="submit"]').click()
    }
    /** The save after a Submit has ended, one way or the other. */
    const settled = (p) => p.waitForSelector('.fm-fill-done[data-phase]:not([data-phase="saving"])', { timeout: 12000 })
    /** Save the responses as their own file, and say it is there. Gives its text. */
    const exportAndCheck = async (p, check = true) => {
      const dl = p.waitForEvent('download', { timeout: 5000 })
      await p.locator('[data-export]').click({ timeout: 2000 })
      const text = readFileSync(await (await dl).path(), 'utf8')
      if (check) await p.locator('[data-checked]').check({ timeout: 2000 })
      return text
    }
    /** One person, start to finish; the new ciphertext. */
    const submit = async (p) => {
      // no next person: the row that needs this response fails, not the whole rig
      if (await p.locator('[data-next-person]').count() && !await p.locator('[data-next-person]').click({ timeout: 5000 }).then(() => true, () => false)) return '(no next person)'
      const had = await p.evaluate(() => window.bento.doc.sealed.map((e) => e.ct))
      await fill(p)
      await send(p)
      await settled(p)
      return p.evaluate((h) => window.bento.doc.sealed.map((e) => e.ct).filter((x) => !h.includes(x))[0], had)
    }
    const save = async (p) => {
      await p.evaluate(() => { document.querySelector('.fm-status').textContent = '' })
      await p.locator('.fm-right .fm-primary').click()
      await p.waitForFunction(() => /^(Saved|Downloaded|Could not)/.test(document.querySelector('.fm-status').textContent), null, { timeout: 5000 }).catch(() => {})
      return p.locator('.fm-status').innerText()
    }
    const warns = (p) => p.locator('.fm-collect-risk').isVisible()
    /** Whether closing this window asks first. It stays open either way. */
    const asksToClose = async (p) => p.evaluate(() => {
      const e = new Event('beforeunload', { cancelable: true })
      return !window.dispatchEvent(e)
    })

    // ---- the three ways the first collector lost a response
    const off = await desk({ store: false })
    const a = await win(off.c, 'window A'), b = await win(off.c, 'window B')
    const a1 = await submit(a), b1 = await submit(b)
    const s1 = [await save(a), await save(b)]
    ok(s1.join() === 'Saved,Saved' && inFile(off.disk, [a1, b1]),
      `path 1: window B picks the file window A saved, and both responses are in it (${s1.join()}; A's ${inFile(off.disk, [a1])}, B's ${inFile(off.disk, [b1])})`)
    if (COLLECTOR) {
    try { // a step that cannot go on fails here, and section 11 still runs
    const a2 = await submit(a)
    const s2 = await save(a)
    ok(s2 === 'Saved' && inFile(off.disk, [a1, b1, a2]), `path 2: window A can still save after that, and loses nothing ("${s2}")`)
    {
      const on = await desk()
      const c1 = await win(on.c, 'window C'), d1 = await win(on.c, 'window D')
      await submit(d1)
      await save(d1)
      const kept = await submit(c1) // in the browser's store only
      await submit(d1) // saves the file by itself
      ok(inFile(on.disk, [kept]), 'path 3: the save after a Submit carries what another window kept in the browser')
      await on.c.close()
    }

    // ---- either order, at once, and a conflict between the read and the write
    ok(await a.evaluate(() => !!navigator.locks), 'this browser has the lock the windows share (file://)')
    const b2 = await submit(b)
    const order = [await save(b), await save(a)]
    const [a3, b3] = [await submit(a), await submit(b)]
    const both = await Promise.all([save(a), save(b)])
    ok([...order, ...both].every((x) => x === 'Saved') && inFile(off.disk, [a1, b1, a2, b2, a3, b3]) && off.disk.picks === 2,
      `saving in the other order and at the same moment loses none of the six, with no new picker (${[...order, ...both].join()}; ${off.disk.picks} picks)`)
    {
      // A's write is held open while B saves: without the lock B reads the
      // file as it was, writes, reads its own write back, and then A's lands on it
      let go
      off.disk.hold = new Promise((r) => { go = r })
      const before = off.disk.writes
      const fromA = submit(a)
      // Bounded: a build that never writes fails this row instead of hanging the rig.
      for (let i = 0; i < 250 && off.disk.writes === before; i++) await new Promise((r) => setTimeout(r, 20))
      const wrote = off.disk.writes === before + 1
      const fromB = submit(b)
      await new Promise((r) => setTimeout(r, 700))
      const waited = off.disk.writes === before + 1
      go()
      const pair = await Promise.all([fromA, fromB])
      ok(wrote && waited && inFile(off.disk, pair), `a save waits for another window's save to finish, and both responses are in the file (A wrote ${wrote}, waited ${waited}, A's ${inFile(off.disk, [pair[0]])}, B's ${inFile(off.disk, [pair[1]])})`)
    }
    ok(!await warns(a) && !await warns(b) && !await asksToClose(a), 'with everything in the file nothing warns and closing does not ask')

    const env = docOf(off.disk.text).sealed[0]
    const made = (n) => ({ ...env, ct: String(n).padStart(8, 'Z') + env.ct.slice(8) })
    const outsider = made(1)
    off.disk.reads = 0
    off.disk.onRead = () => {
      off.disk.onRead = null
      off.disk.text = withDoc((d) => { d.sealed = [outsider] })
      off.disk.at += 5
    }
    const raced = await save(a)
    ok(raced === 'Saved' && inFile(off.disk, [a1, b1, a2, b2, a3, b3, outsider.ct]),
      `a file changed between the read and the write is read again, and both sides are kept ("${raced}")`)
    off.disk.reads = 0
    off.disk.onRead = () => { off.disk.at++ } // changes every time it is looked at
    const unsaved = await submit(a)
    off.disk.reads = 0
    const beaten = await save(a)
    off.disk.onRead = null
    ok(/^Could not save/.test(beaten) && off.disk.reads < 30 && !inFile(off.disk, [unsaved]) && await warns(a) && await asksToClose(a),
      `a file that never holds still ends in a warning, not a loop ("${beaten.slice(0, 30)}…", ${off.disk.reads} reads)`)
    ok(await save(a) === 'Saved' && inFile(off.disk, [unsaved]) && !await warns(a), 'and the next Save works')

    // ---- saved is only true while it stays true
    off.disk.text = withDoc((d) => { d.sealed = [outsider] }) // an older build, or another device
    off.disk.at++
    await a.evaluate(() => window.dispatchEvent(new Event('focus')))
    await a.waitForSelector('.fm-collect-risk:not([hidden])', { timeout: 3000 }).catch(() => {})
    ok(await warns(a) && await asksToClose(a), 'a file written over after it was saved no longer counts as saved, once somebody comes back to the window')
    ok(await save(a) === 'Saved' && inFile(off.disk, [a1, b1, a2, b2, a3, b3, outsider.ct]) && !await warns(a), 'and a Save puts everything back')
    const ghost = await submit(a)
    off.disk.text = withDoc((d) => { d.sealed = [outsider] })
    off.disk.at++
    off.disk.fail = 'swallow'
    const claimed = await save(a)
    ok(/^Could not save/.test(claimed) && !inFile(off.disk, [ghost]) && await warns(a), `a write that reports success and stored nothing is not "Saved" ("${claimed.slice(0, 40)}…")`)
    off.disk.fail = ''
    ok(await save(a) === 'Saved' && inFile(off.disk, [ghost]), 'and it is saved once the disk really writes')

    // ---- both places fail
    off.disk.fail = 'write'
    const lost = await submit(a)
    const risk = a.locator('.fm-collect-risk')
    const first = [await warns(a), await a.evaluate((x) => window.bento.doc.sealed.some((e) => e.ct === x), lost)]
    const shut = await a.locator('[data-next-person]').isDisabled()
    await exportAndCheck(a)
    await a.locator('[data-next-person]').click({ timeout: 5000 })
    await a.locator('.fm-lang').selectOption('de')
    const inGerman = await risk.innerText()
    await a.locator('.fm-lang').selectOption('en')
    const after = [await warns(a), await asksToClose(a)]
    let asked = 0
    a.once('dialog', (d) => { asked++; void d.dismiss() })
    await a.close({ runBeforeUnload: true })
    await new Promise((r) => setTimeout(r, 300))
    // Both bounded: a hidden warning fails the rows below instead of ending the rig.
    const dl = a.waitForEvent('download', { timeout: 5000 }).catch(() => null)
    await risk.locator('button').click({ timeout: 2000 }).catch(() => {})
    const got = await dl
    const rescued = got ? readFileSync(await got.path(), 'utf8') : ''
    ok([...first, shut, ...after].every(Boolean) && /heruntergeladen/.test(inGerman) && asked === 1 && !a.isClosed(),
      `with the file and the browser's store both failing, the response stays in the window, the next person waits for a checked file, the warning outlasts them and a change of language, and closing really asks (${[...first, shut, ...after].join()}, asked ${asked})`)
    ok(rescued.includes(lost) && await warns(a), 'its only button saves the responses as their own file, and a download does not count as saved')
    off.disk.fail = ''
    ok(await save(a) === 'Saved' && inFile(off.disk, [lost]) && !await warns(a), 'once the disk works, Save writes it and the warning goes')
    await off.c.close()

    {
      const x = await desk({ store: false, picker: false })
      const p = await win(x.c, 'no file access')
      await submit(p)
      const got = p.waitForEvent('download')
      const said = await save(p)
      await got
      ok(/^Downloaded/.test(said) && await warns(p) && /cannot check/.test(await p.locator('.fm-collect-risk').innerText()) && await asksToClose(p),
        'a browser that can only download is told the page cannot check the copy, and closing still asks')
      await x.c.close()
    }

    // ---- what is never written over
    const ownerHtml = await owner.evaluate(() => window.bento.serialize())
    const full = withDoc((d) => { d.sealed = Array.from({ length: 5000 }, (_, i) => made(i)) })
    for (const [what, text, why, fail] of [
      ['the owner file', ownerHtml, /not this collector/],
      ['some other page', '<!doctype html><p>somebody else\'s page', /not this collector/],
      ['another collector for the same form', withDoc((d) => { d.docId = '00000000-0000-4000-8000-00000000c0c0' }), /not this collector/],
      ['this collector from a newer version', withDoc((d) => { d.version = 99 }), /not this collector/],
      ['this collector with no room for the union', full, /full/],
      ['a file that cannot be read', 'anything', /could not be read/, 'read'],
    ]) {
      const x = await desk({ store: false })
      x.disk.text = text
      x.disk.fail = fail ?? ''
      const p = await win(x.c, `over ${what}`)
      const mine = await submit(p)
      const said = await save(p)
      const untouched = x.disk.text === text && x.disk.at === 1
      const own = await p.evaluate(() => window.bento.doc.sealed.map((e) => e.ct))
      ok(untouched && why.test(said) && own.join() === mine && await warns(p), `${what} is left byte for byte, the response stays here, and the page says why ("${said.slice(16, 60)}…")`)
      x.disk.text = ''
      x.disk.fail = ''
      const again = await save(p)
      ok(again === 'Saved' && x.disk.picks === 2 && inFile(x.disk, [mine]), `  and the next Save asks for another file (${again}, ${x.disk.picks} picks)`)
      await x.c.close()
    }

    {
      // saved to its own file, which is then swapped for something else
      const x = await desk({ store: false })
      const p = await win(x.c, 'swapped between saves')
      const one = await submit(p)
      const before = await save(p)
      const stranger = '<!doctype html><p>not a collector'
      x.disk.text = stranger
      x.disk.at++
      const two = await submit(p) // tries to save by itself
      const left = x.disk.text === stranger && await warns(p) && await asksToClose(p)
      const picks = x.disk.picks
      x.disk.text = ''
      const again = await save(p)
      ok(before === 'Saved' && left && picks === 1 && again === 'Saved' && x.disk.picks === 2 && inFile(x.disk, [one, two]),
        `its file swapped for another between two saves is left byte for byte; the window warns for both responses and the next Save asks for a file (${[before, left, again].join()}, ${x.disk.picks} picks)`)
      await x.c.close()
    }
    {
      const x = await desk({ picker: false, hollow: true })
      const p = await win(x.c, 'hollow store')
      await submit(p)
      ok(await warns(p) && await asksToClose(p), "a browser store that reports success and kept nothing does not count as kept")
      await x.c.close()
    }

    // ---- two windows with only the browser's store
    {
      const on = await desk()
      const c1 = await win(on.c, 'window E'), d1 = await win(on.c, 'window F')
      const cts = await Promise.all([submit(c1), submit(d1)])
      cts.push(await submit(c1))
      ok(!await warns(c1) && !await warns(d1), 'a response the browser really kept needs no warning')
      await c1.close()
      await d1.close()
      const e1 = await win(on.c, 'window G')
      await e1.waitForFunction(() => window.bento.doc.sealed.length >= 3, null, { timeout: 5000 }).catch(() => {})
      const back = await e1.evaluate(() => window.bento.doc.sealed.map((x) => x.ct))
      ok(back.length === 3 && cts.every((x) => back.includes(x)), `two windows sharing the browser's store lose nothing to each other (${back.length} of 3 back)`)
      await on.c.close()
    }

    // ---- a change of language while a response is being sealed sends it once
    for (const [what, at] of [['a collector', url], ['a form copy', pathToFileURL(copyFile).href]]) {
      const x = await desk({ slow: true })
      const p = await win(x.c, `sealing in ${what}`, at)
      await fill(p)
      await send(p)
      await p.waitForFunction(() => window.__seals === 1)
      const locked = await p.evaluate(() => {
        const s = document.querySelector('.fm-lang')
        if (s.disabled) return true
        // what a person could do if it were not off
        s.value = 'de'
        s.dispatchEvent(new Event('change'))
        return false
      })
      if (!locked) await send(p)
      await p.waitForTimeout(100)
      const seals = await p.evaluate(() => { window.__go(); return window.__seals })
      await p.waitForFunction(() => !document.querySelector('.fm-lang').disabled && document.querySelector('.fm-fill-done'), null, { timeout: 10000 })
      ok(locked && seals === 1, `${what}: the language picker is off while a response is sealed, so it is sent once (sealed ${seals}, picker off ${locked}), and back on after`)
      await x.c.close()
    }

    } catch (e) {
      ok(false, `the collector rows above did not finish (${String(e.message ?? e).split('\n')[0]})`)
    }

    // ---- 11. a save that does not finish, in one window, and what the others do
    {
      const ownerHtml = await owner.evaluate(() => window.bento.serialize())
      const LIMIT = 600
      const PLAIN = 'Two Windows' // what fill() types
      /** One scenario with its own time limit and its own windows. */
      const scenario = async (what, opts, run) => {
        const x = await desk({ limit: LIMIT, ...opts })
        let timer
        try {
          await Promise.race([run(x), new Promise((_, no) => { timer = setTimeout(() => no(new Error('scenario limit, 25 s')), 25000) })])
        } catch (e) {
          ok(false, `${what}: did not finish (${String(e.message ?? e).split('\n')[0]})`)
        } finally {
          clearTimeout(timer)
          x.disk.release()
          await x.c.close()
        }
      }
      const cts = (p) => p.evaluate(() => window.bento.doc.sealed.map((e) => e.ct))
      const state = (p) => p.evaluate(() => ({
        phase: document.querySelector('.fm-fill-done')?.dataset.phase ?? 'form',
        next: document.querySelector('[data-next-person]')?.disabled === false,
        retry: document.querySelector('[data-retry]')?.hidden === false,
        warning: document.querySelector('.fm-collect-risk').hidden ? '' : document.querySelector('.fm-collect-risk span').textContent,
        status: document.querySelector('.fm-status').textContent,
        fields: document.querySelectorAll('[data-item]').length,
        seals: window.__seals,
        asks: !window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
      }))
      const locks = (p) => p.evaluate(async () => {
        const q = await navigator.locks.query()
        const n = (l) => l.filter((k) => k.name.startsWith('bento-form-collector-')).length
        return `${n(q.held)} held, ${n(q.pending)} waiting`
      })
      const phase = (p, want) => p.waitForSelector(`.fm-fill-done[data-phase="${want}"]`, { timeout: 8000 })
      const start = async (p) => { await fill(p); await send(p) }
      /** Wherever this window could have left what was typed. */
      const leaves = (p) => p.evaluate(async (plain) => {
        const found = []
        const look = (where, text) => { if (text.includes(plain)) found.push(where) }
        look('page', document.documentElement.outerHTML)
        look('fields', [...document.querySelectorAll('input, textarea, select')].map((e) => e.value).join('\n'))
        look('document', JSON.stringify(window.bento.doc))
        try { look('localStorage', JSON.stringify({ ...localStorage })); look('sessionStorage', JSON.stringify({ ...sessionStorage })) } catch { /* none here */ }
        if (window.indexedDB?.databases) for (const { name } of await indexedDB.databases()) {
          const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
          for (const s of db.objectStoreNames) look(name, JSON.stringify(await new Promise((res) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => res(r.result) })))
          db.close()
        }
        return found.join()
      }, PLAIN)
      /** Nothing of the owner's and nothing typed in a file that leaves. */
      const clean = (text) => ![PLAIN, key.priv, '"priv"', '"correct"', '"responses"', 'bento/enc'].some((w) => text.includes(w))
      /** Stop the recovery store with a real transaction, kept alive by its own requests. */
      const holdStore = async (c) => {
        const h = await win(c, 'store holder')
        await h.evaluate(() => new Promise((res, rej) => {
          const r = indexedDB.open('bento-form-autosave')
          r.onerror = () => rej(r.error)
          r.onsuccess = () => {
            const s = r.result.transaction('recovery', 'readwrite').objectStore('recovery')
            window.__hold = true
            const spin = () => { if (window.__hold) s.count().onsuccess = spin }
            spin()
            res()
          }
        }))
        return () => h.evaluate(() => { window.__hold = false })
      }

      for (const kind of ['file', 'file, no browser store', 'browser store']) {
        await scenario(`stuck ${kind}`, { store: kind !== 'file, no browser store' }, async (x) => {
          const a = await win(x.c, 'window A'), b = await win(x.c, 'window B')
          let free = () => x.disk.release()
          if (kind === 'browser store') free = await holdStore(x.c)
          else {
            await save(a) // A has its file, and its status says "Saved"
            x.disk.stick()
          }
          const before = x.disk.text
          await start(a)
          await a.waitForSelector('.fm-collect-risk:not([hidden])', { timeout: 8000 }).catch(() => {}) // the row below checks it
          const sa = await state(a)
          if (kind === 'file') {
            ok(sa.phase === 'kept' && /kept in this browser, but not in the file/.test(sa.warning) && !sa.asks && sa.status === '',
              `stuck ${kind}: A's browser copy was read back, so A says it is there and not in the file, closing need not ask, and the old "Saved" is gone (${JSON.stringify(sa)})`)
          } else {
            ok(sa.phase === 'unsaved' && /taking a long time/.test(sa.warning) && sa.asks && sa.status === '' && !sa.next,
              `stuck ${kind}: A warns while its save is still running, closing asks, nobody goes on, and no old "Saved" stays (${JSON.stringify(sa)})`)
          }

          await start(b)
          await phase(b, 'unsaved').catch(() => {}) // the row below checks it
          const sb = await state(b)
          const mine = await cts(b)
          ok(!!sb.warning && sb.asks && !sb.next && sb.retry && sb.fields === 0 && sb.seals === 1 && mine.length === 1 && /another window/.test(sb.warning),
            `stuck ${kind}: B stops waiting and says "not saved yet", with the answers gone from the page and no way on (${JSON.stringify(sb)})`)
          const held = await locks(b)
          await b.locator('[data-retry]').click()
          await b.waitForFunction(() => document.querySelector('.fm-fill-done').dataset.phase === 'saving', null, { timeout: 2000 }).catch(() => {})
          await phase(b, 'unsaved')
          const tried = await state(b)
          ok(held === '1 held, 0 waiting' && await locks(b) === '1 held, 0 waiting' && x.disk.text === before && tried.seals === 1 && (await cts(b)).join() === mine.join(),
            `stuck ${kind}: A still holds the lock, B wrote nothing, and "Try again" sealed nothing again (${held}; ${tried.seals} seal)`)

          const picks = x.disk.picks
          const early = await exportAndCheck(b, false)
          const unticked = await state(b)
          await b.locator('[data-checked]').check({ timeout: 2000 }).catch(() => {}) // the row below checks it
          const ticked = await state(b)
          ok(early.includes(mine[0]) && clean(early) && !unticked.next && unticked.asks && /cannot check/.test(unticked.warning)
            && ticked.next && ticked.phase === 'unsaved' && ticked.asks && !!ticked.warning && x.disk.picks === picks,
          `stuck ${kind}: the exported file holds B's response and nothing plain or of the owner's; only a checked file lets the next person start, and it still does not count as saved (${JSON.stringify(ticked)})`)

          await b.locator('[data-next-person]').click()
          await start(b)
          await phase(b, 'unsaved')
          const second = await state(b)
          const both = await cts(b)
          const late = await exportAndCheck(b)
          ok(both.length === 2 && second.seals === 2 && !second.next && second.asks && both.every((ct) => late.includes(ct)) && clean(late),
            `stuck ${kind}: a second unsaved response follows the same rules, and its export has both (${JSON.stringify(second)})`)

          await free()
          await b.locator('[data-retry]').click({ timeout: 2000 }).catch(() => {}) // it may have retried already
          // with no browser store and no file yet, B has nowhere to keep it until Save
          const nowhere = kind === 'file, no browser store'
          if (nowhere) await settled(b)
          else await phase(b, 'kept')
          const lone = (await state(b)).phase
          await phase(a, 'kept')
          const saved = [await save(a), await save(b)]
          await phase(b, 'kept')
          ok(lone === (nowhere ? 'unsaved' : 'kept'), `stuck ${kind}: once A lets go, B's retry ${nowhere ? 'has nowhere to keep it and still says so, until Save picks a file' : 'keeps it'} (${lone})`)
          const all = [...new Set([...await cts(a), ...both])]
          const inDoc = docOf(x.disk.text).sealed.map((e) => e.ct)
          const after = [await state(a), await state(b)]
          ok(saved.join() === 'Saved,Saved' && all.length === 3 && inDoc.length === 3 && new Set(inDoc).size === 3 && all.every((ct) => inDoc.includes(ct))
            && after.every((s) => !s.warning && !s.asks),
          `stuck ${kind}: A finishes late, after B gave up and tried again, and all three responses are in the file once (${saved.join()}; ${inDoc.length} in the file)`)
          const left = [await leaves(a), await leaves(b)].join('')
          ok(left === '' && clean(x.disk.text), `stuck ${kind}: nothing typed is in either page, its storage or the file ("${left}")`)

          // the exported file and the collector file, imported in both orders
          const orders = []
          for (const texts of [[late, x.disk.text], [x.disk.text, late]]) {
            const path = join(tmp, `owner-${kind.replace(/\W+/g, '')}-${orders.length}.bento.html`)
            writeFileSync(path, ownerHtml)
            const o = await win2(path)
            const n0 = await o.evaluate(() => Object.keys(window.bento.doc.responses ?? {}).length)
            const got = []
            for (const text of texts) got.push(await o.evaluate((v) => window.bento.importResponses([v]), text))
            const n1 = await o.evaluate(() => Object.keys(window.bento.doc.responses ?? {}).length)
            orders.push(`${n1 - n0} new ids, ${got.map((g) => `${g.added}+${g.duplicate}`).join(' then ')}`)
            await o.close()
          }
          ok(orders[0] === '3 new ids, 2+0 then 1+2' && orders[1] === '3 new ids, 3+0 then 0+2',
            `stuck ${kind}: imported in either order, the export and the collector file give three responses, each once (${orders.join(' | ')})`)
        })
      }

      await scenario('B closed while it waits', { store: false, limit: 4000 }, async (x) => {
        const a = await win(x.c, 'window A'), b = await win(x.c, 'window B')
        await save(a)
        x.disk.stick()
        await start(a)
        await start(b)
        await phase(b, 'saving')
        const asks = (await state(b)).asks
        const waiting = await locks(a)
        await b.close()
        await new Promise((r) => setTimeout(r, 300))
        const gone = await locks(a)
        x.disk.release()
        await phase(a, 'kept')
        ok(asks && waiting === '1 held, 1 waiting' && gone === '1 held, 0 waiting' && await locks(a) === '0 held, 0 waiting' && inFile(x.disk, await cts(a)),
          `B, closed while it waits, was asked first, leaves the queue, and A finishes as usual (${waiting}; then ${gone})`)
      })

      await scenario('a queued Save outlives the Submit that gave up', { store: false, limit: 1500 }, async (x) => {
        const a = await win(x.c, 'window A'), b = await win(x.c, 'window B')
        await save(a)
        x.disk.stick()
        await start(a)
        await start(b)
        await new Promise((r) => setTimeout(r, 900))
        await b.evaluate(() => document.querySelector('.fm-right .fm-primary').click())
        await new Promise((r) => setTimeout(r, 900)) // Submit's wait is over; the Save's is not
        const mid = await locks(a)
        x.disk.release()
        await phase(b, 'kept')
        await phase(a, 'kept')
        const sealed = docOf(x.disk.text).sealed.map((e) => e.ct)
        ok(mid === '1 held, 1 waiting' && (await state(b)).seals === 1 && sealed.length === 2 && new Set(sealed).size === 2 && inFile(x.disk, await cts(b)),
          `a Save queued before B's Submit gave up still saves, and the response is in the file once (${mid}; ${sealed.length} in the file)`)
      })

      await scenario('the lock arrives just after the wait ran out', { store: false, locks: 'late' }, async (x) => {
        const p = await win(x.c, 'late lock')
        await start(p)
        await phase(p, 'unsaved')
        await p.locator('.fm-right .fm-primary').click()
        await p.waitForFunction(() => /Not saved yet/.test(document.querySelector('.fm-status').textContent), null, { timeout: 5000 }).catch(() => {})
        const s = await state(p)
        ok(await p.evaluate(() => window.__granted) >= 2 && x.disk.writes === 0 && /another window/.test(s.status) && s.asks && !!s.warning,
          `a lock given after the wait ran out is handed back unused: nothing is written and B says "not saved yet" (${x.disk.writes} writes, "${s.status}")`)
      })

      await scenario('the lock arrives first', { store: false, locks: 'first' }, async (x) => {
        const p = await win(x.c, 'early lock')
        await save(p)
        x.disk.stick()
        await start(p)
        await p.waitForSelector('.fm-collect-risk:not([hidden])', { timeout: 8000 }).catch(() => {}) // the row below checks it
        const s = await state(p)
        const aborted = await p.evaluate(() => window.__aborted)
        x.disk.release()
        await phase(p, 'kept')
        ok(aborted === 0 && /taking a long time/.test(s.warning) && !/another window/.test(s.warning + s.status) && inFile(x.disk, await cts(p)),
          `a save that has started is never cancelled by the wait's timer, and never reported as a wait (${aborted} cancelled, "${s.warning.slice(0, 40)}…")`)
      })

      await scenario('lock and timer together, for real', { store: false, limit: 250 }, async (x) => {
        const a = await win(x.c, 'window A'), b = await win(x.c, 'window B')
        await save(a)
        await save(b)
        let gave = 0
        for (let i = 0; i < 6; i++) {
          x.disk.stick()
          const n = x.disk.writes
          if (await a.locator('[data-next-person]').count()) await a.locator('[data-next-person]').click({ timeout: 5000 })
          await start(a)
          for (let k = 0; k < 100 && x.disk.writes === n; k++) await new Promise((r) => setTimeout(r, 10))
          if (await b.locator('[data-next-person]').count()) await b.locator('[data-next-person]').click({ timeout: 5000 })
          const t = new Promise((r) => setTimeout(r, 230 + i * 12)).then(() => x.disk.release())
          await start(b)
          await t
          await b.waitForSelector('.fm-fill-done[data-phase]:not([data-phase="saving"])', { timeout: 5000 })
          if ((await state(b)).phase === 'unsaved') { gave++; await b.locator('[data-retry]').click({ timeout: 2000 }).catch(() => {}) }
          await phase(b, 'kept')
          await phase(a, 'kept')
        }
        const sealed = docOf(x.disk.text).sealed.map((e) => e.ct)
        ok(sealed.length === 12 && new Set(sealed).size === 12 && (await state(b)).seals === 6,
          `with the real lock let go around the moment the wait ends, six rounds lose and repeat nothing (${sealed.length} of 12 in the file; B gave up ${gave} time(s))`)
      })

      await scenario('a permission prompt left open', { store: false }, async (x) => {
        const p = await win(x.c, 'permission prompt')
        await save(p)
        const n = x.disk.writes
        x.disk.ask()
        await start(p)
        await p.waitForSelector('.fm-collect-risk:not([hidden])', { timeout: 8000 }).catch(() => {}) // the row below checks it
        await new Promise((r) => setTimeout(r, LIMIT * 2))
        const s = await state(p)
        const held = await locks(p)
        const quiet = x.disk.writes === n && x.disk.asked === 1
        x.disk.release()
        await phase(p, 'kept')
        ok(quiet && held === '1 held, 0 waiting' && !/could not|failed|error/i.test(s.warning + s.status) && x.disk.writes === n + 1 && x.disk.asked === 1 && inFile(x.disk, await cts(p)),
          `a permission prompt can stay open past the limit: nothing is cancelled, repeated or called a failure, and it is written once when allowed ("${s.warning.slice(0, 44)}…"; ${x.disk.writes - n} write)`)
      })

      await scenario('no locks', { locks: 'none' }, async (x) => {
        const p = await win(x.c, 'no locks')
        await start(p)
        await phase(p, 'unsaved')
        const s = await state(p)
        ok(s.next && !!s.warning && s.asks && !/another window/.test(s.warning), `a browser with no locks is as it was: it warns, closing asks, and the next person can start (${JSON.stringify(s)})`)
      })
    }
    } else await off.c.close()
  }

  // ---- 6. one of each later question type, through the real controls
  {
    const tea = [{ id: 'a', label: 'Tea' }, { id: 'b', label: 'Coffee' }, { id: 'c', label: 'Water' }]
    const loaded = await owner.evaluate((options) => window.bento.loadDoc({
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-00000000a11a', title: 'Every type',
      collect: { ...window.bento.doc.collect },
      pages: [{ id: 'p1', items: [
        { id: 't-yn', type: 'yesno', label: 'Coming', required: true },
        { id: 't-rt', type: 'rating', label: 'Stars' },
        { id: 't-rk', type: 'ranking', label: 'Order', options },
        { id: 't-g', type: 'matrix', label: 'Grid', required: true, rows: [{ id: 'r1', label: 'Food' }, { id: 'r2', label: 'Venue' }], options: [{ id: 'c1', label: 'Bad' }, { id: 'c2', label: 'Good' }] },
        { id: 't-tm', type: 'time', label: 'At' },
        { id: 't-em', type: 'email', label: 'Email' },
        { id: 't-ur', type: 'url', label: 'Site' },
        { id: 't-ph', type: 'phone', label: 'Phone' },
        { id: 't-ok', type: 'consent', label: 'I agree', required: true },
        { id: 't-c', type: 'choice', label: 'Pick', other: true, options: [{ id: 'o1', label: 'One' }] },
        { id: 't-x', type: 'hologram', label: 'A type from the future', required: true },
      ] }],
    }), tea)
    ok(loaded === true, 'loadDoc takes a document holding one of each new type')
    ok(await owner.locator('[data-builder] [data-item]').count() === 11
      && await owner.locator('[data-builder] button', { hasText: /^(Yes \/ No|Rating|Ranking|Grid|Time|Email|Web address|Phone|Consent)$/ }).count() === 9,
    'the builder draws a card for each and offers the nine new types by plain names')
    const typesFile = join(tmp, 'every-type.bento.html')
    writeFileSync(typesFile, await owner.evaluate(() => window.bento.serializeCopy()))

    const page = await context.newPage()
    watch(page, 'every type')
    await page.goto(pathToFileURL(typesFile).href)
    await page.waitForFunction(() => window.bento?.doc)
    const q = (id) => page.locator(`[data-item="${id}"]`)

    // the grid is a real table when there is room, and one group per row on a phone
    const grid = () => q('t-g').evaluate((el) => ({
      tables: el.querySelectorAll('table').length,
      colHeads: el.querySelectorAll('thead th[scope="col"]').length,
      rowHeads: el.querySelectorAll('tbody th[scope="row"]').length,
      groups: el.querySelectorAll('fieldset fieldset').length,
      radios: el.querySelectorAll('input[type="radio"]').length,
    }))
    const wide = await grid()
    ok(wide.tables === 1 && wide.colHeads === 2 && wide.rowHeads === 2 && wide.groups === 0 && wide.radios === 4,
      `the grid is a table with column and row headers (${JSON.stringify(wide)})`)
    await page.getByRole('radio', { name: 'Food: Good' }).check()
    await page.setViewportSize({ width: 360, height: 800 })
    await page.waitForFunction(() => document.querySelectorAll('[data-item="t-g"] fieldset fieldset').length === 2)
    const narrow = await grid()
    ok(narrow.tables === 0 && narrow.groups === 2 && narrow.radios === 4
      && await q('t-g').locator('fieldset fieldset').first().locator('input:checked').count() === 1,
    `under 560px it is one group per row, the answer carried over (${JSON.stringify(narrow)})`)
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'and the page does not scroll sideways at 360px')
    await q('t-g').locator('fieldset fieldset').nth(1).locator('label', { hasText: 'Bad' }).click()
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => document.querySelectorAll('[data-item="t-g"] table').length === 1)
    ok(await page.getByRole('radio', { name: 'Venue: Bad' }).isChecked() && await page.getByRole('radio', { name: 'Food: Good' }).isChecked(),
      'back at full width both rows still hold their answers, named "row: option"')

    await q('t-yn').locator('label', { hasText: 'Yes' }).click()
    await q('t-rt').locator('label', { hasText: /^4$/ }).click()

    // ranking, by keyboard alone: Tea down twice. Focus has to follow Tea.
    const down = q('t-rk').locator('li').first().locator('button', { hasText: 'Move down' })
    ok((await down.getAttribute('aria-label')) === 'Move Tea down. It is number 1 of 3.'
      && await q('t-rk').locator('input[type="checkbox"]').isChecked() === false,
    'a ranking button names its option and position; the starting order is not yet an answer')
    await down.focus()
    await page.keyboard.press('Enter')
    const mid = await page.evaluate(() => ({
      focus: document.activeElement?.getAttribute('aria-label'),
      live: document.querySelector('[data-item="t-rk"] [aria-live]')?.textContent,
    }))
    ok(mid.focus === 'Move Tea down. It is number 2 of 3.' && mid.live === 'Tea is now number 2 of 3.',
      `Enter moves it, focus follows it and the new position is announced (${JSON.stringify(mid)})`)
    await page.keyboard.press('Enter')
    const end = await page.evaluate(() => ({
      order: [...document.querySelectorAll('[data-item="t-rk"] li .fm-fill-rank-name')].map((e) => e.textContent).join(),
      focus: document.activeElement?.getAttribute('aria-label'),
      kept: document.querySelector('[data-item="t-rk"] input[type="checkbox"]')?.checked,
    }))
    ok(end.order === 'Coffee,Water,Tea' && end.focus === 'Move Tea up. It is number 3 of 3.' && end.kept === true,
      `at the end focus turns to Move up rather than falling off, and the order now counts (${JSON.stringify(end)})`)

    await q('t-tm').locator('input[type="time"]').fill('14:30')
    await q('t-em').locator('input[type="email"]').fill('not an address')
    await q('t-ur').locator('input[type="url"]').fill('https://example.org/a')
    await q('t-ph').locator('input[type="tel"]').fill('555 0100')
    // typing beside "Other" chooses it
    await q('t-c').locator('input[type="text"]').fill('Something else')
    ok(await q('t-c').locator('input[type="radio"]').last().isChecked(), 'typing an "Other" answer chooses Other')
    ok(await q('t-x').locator('input, select, textarea, button').count() === 0 && (await q('t-x').textContent()) === 'A type from the future',
      'a type this build does not know is its label and no control')

    // the format check and the unticked consent stop the first Submit, in words
    await page.locator('[data-fill] button[type="submit"]').click()
    const stopped = await page.evaluate(() => ({
      links: [...document.querySelectorAll('.fm-fill-summary a')].map((a) => a.textContent),
      described: document.querySelector('[data-item="t-em"] input')?.getAttribute('aria-describedby') ?? '',
      invalid: document.querySelector('[data-item="t-em"] input')?.getAttribute('aria-invalid'),
      sealed: document.querySelectorAll('[data-response-code]').length,
    }))
    ok(stopped.links.length === 2 && /^Email: Enter an email address/.test(stopped.links[0]) && /^I agree: Tick the box/.test(stopped.links[1])
      && stopped.invalid === 'true' && /-err$/.test(stopped.described) && stopped.sealed === 0,
    `a malformed email and an unticked required consent are reported as text and nothing is sealed (${JSON.stringify(stopped)})`)
    await q('t-em').locator('input[type="email"]').fill('ada@example.org')
    await q('t-ok').locator('input[type="checkbox"]').check()
    await page.locator('[data-fill] button[type="submit"]').click()
    await page.waitForSelector('[data-response-code]', { state: 'attached', timeout: 5000 }).catch(() => {})
    const code = await page.evaluate(() => document.querySelector('[data-response-code]')?.value ?? '')
    await page.close()

    const got = await owner.evaluate((c) => window.bento.importResponses([c]), code)
    const csv = (await owner.evaluate(() => window.bento.toCSV())).split(/\r?\n/).filter(Boolean)
    // (replacing the questions keeps the responses already held, so the picnic's row is still there)
    const mine = csv.filter((l) => l.includes('ada@example.org'))
    ok(got.added === 1 && mine.length === 1, `the owner file imports it (${JSON.stringify(got)}; ${csv.length} CSV lines)`)
    ok(csv[0] === 'response,submitted,revision,Coming,Stars,Order: Tea,Order: Coffee,Order: Water,Grid: Food,Grid: Venue,At,Email,Site,Phone,I agree,Pick,Pick: Other,A type from the future',
      `the CSV has a column per option of the ranking, per row of the grid, and one for "Other" (${csv[0]})`)
    const cells = (mine[0] ?? '').split(',').slice(3).join(',')
    ok(cells === 'TRUE,4,3,1,2,Good,Bad,14:30,ada@example.org,https://example.org/a,555 0100,TRUE,Other,Something else,',
      `and the row holds every answer as it was given (${cells})`)
    await owner.locator('[data-tab="results"]').click()
    const summary = await owner.locator('[data-results]').innerText()
    ok(/Coffee\s*\(average 1\)/.test(summary) && /Food/.test(summary) && /Something else/.test(summary) && /Agreed/.test(summary),
      'the summary shows the average rank, the grid rows, the "Other" text and the consent count')
  }
  // ---- 12. a theme, and one question at a time
  {
    const zlib = await import('node:zlib')
    /** The colour on the screen at (x, y): one rendered pixel, decoded. A 1×1
     *  PNG's single row is its own pixel under every filter type. */
    const pixel = async (page, x, y) => {
      const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 }, scale: 'css' })
      const chunks = []
      for (let i = 8; i < png.length;) {
        const len = png.readUInt32BE(i), type = png.toString('ascii', i + 4, i + 8)
        if (type === 'IDAT') chunks.push(png.subarray(i + 8, i + 8 + len))
        i += 12 + len
      }
      const raw = zlib.inflateSync(Buffer.concat(chunks))
      return '#' + [...raw.subarray(1, 4)].map((b) => b.toString(16).padStart(2, '0')).join('')
    }
    // An action that cannot be done (a build without this feature) is noted,
    // not thrown, so every row below still reports for itself.
    const missed = []
    const act = async (f) => { try { await f() } catch (e) { missed.push(String(e.message).split('\n')[0]) } }
    const near = (a, b) => [1, 3, 5].every((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) <= 3)
    const OCEAN = { accent: '#0a6a94', background: '#e8f2f8', header: 'solid' }
    const loaded = await owner.evaluate((theme) => window.bento.loadDoc({
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-0000000001a7', title: 'One at a time',
      collect: { ...window.bento.doc.collect }, theme, settings: { oneAtATime: true },
      pages: [{ id: 'p1', items: [
        { id: 'n1', type: 'note', label: 'Hello there.' },
        { id: 'q-a', type: 'text', label: 'Name', required: true },
        { id: 'q-b', type: 'choice', label: 'Pick', required: true, options: [{ id: 'o1', label: 'Alpha' }, { id: 'o2', label: 'Bravo' }, { id: 'o3', label: 'Charlie' }] },
        { id: 'q-h', type: 'text', label: 'Why Charlie', showIf: { all: [{ q: 'q-b', op: 'is', v: 'o3' }] } },
        { id: 'q-p', type: 'paragraph', label: 'Notes' },
      ] }, { id: 'p2', items: [
        { id: 'q-m', type: 'multi', label: 'Extras', options: [{ id: 'x', label: 'Xray' }, { id: 'y', label: 'Yankee' }] },
      ] }],
    }), OCEAN)
    ok(loaded === true, 'loadDoc takes a form with a theme and settings.oneAtATime')
    const oneFile = join(tmp, 'one-at-a-time.bento.html')
    writeFileSync(oneFile, await owner.evaluate(() => window.bento.serializeCopy()))

    const page = await context.newPage()
    page.setDefaultTimeout(3000)
    watch(page, 'one at a time')
    await page.goto(pathToFileURL(oneFile).href)
    await page.waitForFunction(() => window.bento?.doc)
    const state = () => page.evaluate(() => {
      const box = (el) => { const r = el?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null }
      const cards = [...document.querySelectorAll('[data-fill] .fm-fill-q')]
      return {
        view: document.querySelector('form[data-fill]')?.dataset.view,
        shown: cards.map((c) => c.dataset.item),
        progress: document.querySelector('.fm-fill-progress-text')?.textContent ?? '',
        bar: box(document.querySelector('.fm-fill-bar')), fill: box(document.querySelector('.fm-fill-bar-fill')),
        root: box(document.querySelector('.fm-fill')), head: box(document.querySelector('.fm-fill-head')),
        card: box(cards[0]), label: box(cards[0]?.querySelector('.fm-fill-label, .fm-fill-note-text')),
        focus: document.activeElement?.closest('[data-item]')?.dataset.item ?? document.activeElement?.className ?? '',
        next: !document.querySelector('.fm-fill-nav .fm-primary:not([type="submit"])')?.hidden,
        submit: !document.querySelector('.fm-fill-nav [type="submit"]')?.hidden,
        back: !document.querySelector('.fm-fill-nav .fm-btn:not(.fm-primary)')?.hidden,
      }
    })
    const s0 = await state()
    ok(s0.view === 'one' && JSON.stringify(s0.shown) === '["n1"]' && s0.progress === 'Question 1 of 5' && !s0.back && s0.next && !s0.submit,
      `the owner's default opens it one question at a time, the hidden question not counted (${JSON.stringify({ view: s0.view, shown: s0.shown, progress: s0.progress })})`)
    // geometry: measured boxes, never a style read back
    const vw = page.viewportSize().width
    ok(!!(s0.root && s0.head && s0.bar && s0.card && s0.label) && s0.root.w >= vw - 1 && s0.head.w <= 721 && Math.abs((s0.head.x + s0.head.w / 2) - vw / 2) < 2 && s0.head.h > 60
      && s0.bar.y > s0.head.y + s0.head.h && s0.card.y > s0.bar.y && s0.card.h > 40 && s0.label.x - s0.card.x >= 12 && s0.label.y - s0.card.y >= 12,
    `the themed root spans the page, the header card is a centred column, the bar under it and the question a padded card under that (${JSON.stringify({ root: s0.root, head: s0.head, bar: s0.bar, card: s0.card, label: s0.label })})`)
    ok(!!(s0.bar && s0.fill) && s0.bar.h >= 4 && Math.abs(s0.fill.w - s0.bar.w / 5) <= 2 && s0.fill.x === s0.bar.x,
      `the progress bar is drawn, a fifth full on question 1 of 5 (${s0.fill?.w} of ${s0.bar?.w} px)`)
    const hb = s0.head ?? { x: 296, y: 65, w: 688, h: 160 }
    const bg = await pixel(page, 4, hb.y + 20)
    const headPx = await pixel(page, hb.x + hb.w - 6, hb.y + hb.h / 2)
    const plainPage = await context.newPage()
    await plainPage.goto(pathToFileURL(copyFile).href)
    await plainPage.waitForFunction(() => window.bento?.doc)
    const plainBg = await pixel(plainPage, 4, 200)
    await plainPage.close()
    ok(near(bg, OCEAN.background) && near(headPx, OCEAN.accent) && near(plainBg, '#f5f7fa'),
      `the theme's colours are the ones on the screen: page ${bg}, solid header ${headPx}; an unthemed copy's page ${plainBg} (the control)`)

    // Enter on a note goes on; a required answer stops Enter, in words, with the summary focused
    await act(() => page.locator('.fm-fill-nav .fm-primary:not([type="submit"])').click())
    const s1 = await state()
    await page.keyboard.press('Enter')
    const s2 = await page.evaluate(() => ({
      shown: [...document.querySelectorAll('[data-fill] .fm-fill-q')].map((c) => c.dataset.item),
      summary: !document.querySelector('.fm-fill-summary')?.hidden, focus: document.activeElement?.classList.contains('fm-fill-summary'),
      err: document.querySelector('[data-item="q-a"] .fm-fill-err')?.textContent ?? '',
    }))
    ok(JSON.stringify(s1.shown) === '["q-a"]' && s1.focus === 'q-a' && JSON.stringify(s2.shown) === '["q-a"]' && s2.summary && s2.focus && /^Error: /.test(s2.err),
      `Next shows the next question with focus in it; Enter on an empty required one stays, with the error summary focused (${JSON.stringify({ s1: s1.shown, s2 })})`)
    await act(() => page.locator('[data-item="q-a"] input').fill('Ada'))
    await page.keyboard.press('Enter')
    const anim = await page.evaluate(() => document.getAnimations().length)
    // the card's arrival and the bar's growth run their course before anything is measured
    await page.evaluate(() => Promise.all(document.getAnimations().map((x) => x.finished)))
    const s3 = await state()
    ok(JSON.stringify(s3.shown) === '["q-b"]' && s3.progress === 'Question 3 of 5' && !!(s3.fill && s3.bar) && Math.abs(s3.fill.w - s3.bar.w * 3 / 5) <= 2 && s3.focus === 'q-b',
      `Enter in a filled field goes on, and the bar follows (${JSON.stringify({ shown: s3.shown, progress: s3.progress, fill: s3.fill?.w, bar: s3.bar?.w })})`)

    // letters pick; a choice that shows a question adds it to the count
    const checked = () => page.evaluate(() => [...document.querySelectorAll('[data-fill] .fm-fill-q input:checked')].map((i) => i.closest('label')?.textContent ?? ''))
    await page.keyboard.press('b')
    const b = await checked()
    await page.keyboard.press('c')
    const c = { picked: await checked(), progress: (await state()).progress }
    await page.keyboard.press('a')
    const a = { picked: await checked(), progress: (await state()).progress }
    ok(JSON.stringify(b) === '["BBravo"]' && JSON.stringify(c.picked) === '["CCharlie"]' && c.progress === 'Question 3 of 6'
      && JSON.stringify(a.picked) === '["AAlpha"]' && a.progress === 'Question 3 of 5',
    `a letter picks the option beside it, and a choice that shows a question counts it (${JSON.stringify({ b, c, a })})`)
    await page.keyboard.press('Enter')
    // in a paragraph a letter is typed, Shift+Enter is a new line, and Enter goes on
    await page.keyboard.type('ab')
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.type('c')
    let para = ''
    await act(async () => { para = await page.locator('[data-item="q-p"] textarea').inputValue() })
    const stillB = await page.evaluate(() => !document.querySelector('[data-item="q-b"]'))
    await page.keyboard.press('Enter')
    const s5 = await state()
    ok(para === 'ab\nc' && stillB && JSON.stringify(s5.shown) === '["q-m"]' && s5.submit && !s5.next && s5.back,
      `a hidden question is skipped; letters type in a paragraph, Shift+Enter is a new line, Enter goes on to the last, which offers Submit (${JSON.stringify({ para, shown: s5.shown })})`)
    await act(() => page.locator('.fm-fill-nav .fm-btn:not(.fm-primary)').click())
    const back = { shown: (await state()).shown, text: '' }
    await act(async () => { back.text = await page.locator('[data-item="q-p"] textarea').inputValue() })
    await page.keyboard.press('Enter')
    ok(JSON.stringify(back.shown) === '["q-p"]' && back.text === 'ab\nc', `Back returns to the question before, answer kept (${JSON.stringify(back)})`)
    await page.keyboard.press('b')
    await page.keyboard.press('Enter')
    await page.waitForSelector('[data-response-code]', { state: 'attached', timeout: 5000 }).catch(() => {})
    const code = await page.evaluate(() => document.querySelector('[data-response-code]')?.value ?? '')
    const got = await owner.evaluate((x) => window.bento.importResponses([x]), code)
    // rows end in CRLF; the new line typed in the paragraph is a bare LF inside quotes
    const csvLines = (await owner.evaluate(() => window.bento.toCSV())).split('\r\n')
    const row = csvLines.find((l) => l.includes(',Ada,Alpha,')) ?? ''
    ok(code.length > 40 && got.added === 1 && csvLines[0].endsWith(',Notes,Extras: Xray,Extras: Yankee') && row.endsWith(',Ada,Alpha,,"ab\nc",FALSE,TRUE'),
      `on the last question a letter ticks a box and Enter submits; the sealed response reads in the owner file (${JSON.stringify(got)} ${JSON.stringify(row.slice(-60))})`)

    // the respondent's switch, motion and reflow
    const again = await context.newPage()
    again.setDefaultTimeout(3000)
    watch(again, 'one at a time (2)')
    await again.emulateMedia({ reducedMotion: 'reduce' })
    await again.goto(pathToFileURL(oneFile).href)
    await again.waitForFunction(() => window.bento?.doc)
    await act(() => again.locator('.fm-fill-nav .fm-primary:not([type="submit"])').click())
    const still = await again.evaluate(() => document.getAnimations().length)
    await act(() => again.locator('[data-one-at-a-time]').click())
    const all = await again.evaluate(() => ({
      view: document.querySelector('form[data-fill]')?.dataset.view,
      shown: [...document.querySelectorAll('[data-fill] .fm-fill-q')].map((c) => c.dataset.item),
      pressed: document.querySelector('[data-one-at-a-time]')?.getAttribute('aria-pressed'),
      focus: document.activeElement?.hasAttribute('data-one-at-a-time'),
      progress: document.querySelector('.fm-fill-progress-text')?.textContent,
    }))
    ok(anim > 0 && still === 0, `a step is a transition (${anim} running), and none under reduced motion (${still})`)
    ok(all.view === 'pages' && JSON.stringify(all.shown) === '["n1","q-a","q-b","q-p"]' && all.pressed === 'false' && all.focus && all.progress === 'Page 1 of 2',
      `the respondent switches to all of a page at once, focus staying on the switch (${JSON.stringify(all)})`)
    await act(() => again.locator('[data-one-at-a-time]').click())
    await again.setViewportSize({ width: 320, height: 640 })
    const narrow = await again.evaluate(() => ({
      view: document.querySelector('form[data-fill]')?.dataset.view,
      wide: document.documentElement.scrollWidth,
      rows: [...document.querySelectorAll('.fm-fill-head button, .fm-fill-nav button:not([hidden])')].map((b) => Math.round(b.getBoundingClientRect().height)),
    }))
    ok(narrow.view === 'one' && narrow.wide <= 320 && narrow.rows.every((h) => h >= 44),
      `and back; at 320px nothing scrolls sideways and every button is at least 44px tall (${JSON.stringify(narrow)})`)
    await again.close()
    await page.close()

    // the owner's preview says when a theme's colour is not used; a respondent is not told
    await owner.evaluate(() => {
      const d = JSON.parse(JSON.stringify(window.bento.doc))
      d.theme = { accent: '#ffff00' }
      window.bento.loadDoc(d)
    })
    await owner.locator('[data-tab="preview"]').click()
    const note = await owner.evaluate(() => [...document.querySelectorAll('.fm-fill-themenote')].filter((e) => !e.hidden && e.getClientRects().length).map((e) => e.textContent))
    const yellowFile = join(tmp, 'yellow.bento.html')
    writeFileSync(yellowFile, await owner.evaluate(() => window.bento.serializeCopy()))
    await owner.locator('[data-tab="build"]').click()
    const yp = await context.newPage()
    await yp.goto(pathToFileURL(yellowFile).href)
    await yp.waitForFunction(() => window.bento?.doc)
    const told = await yp.evaluate(() => [...document.querySelectorAll('.fm-fill-themenote')].filter((e) => !e.hidden).length)
    await yp.close()
    ok(note.length === 1 && /accent colour is not used/.test(note[0]) && told === 0,
      `a yellow accent on white is refused; the owner's preview says so and the form copy does not (${JSON.stringify(note)})`)
    ok(missed.length === 0, `every action of this section could be done (${JSON.stringify(missed)})`)
  }

  // ---- 8. the reader's language, and a file that never learns it
  const openIn = async (ctx, url, name) => {
    const page = await ctx.newPage()
    watch(page, name)
    await page.goto(url)
    await page.waitForFunction(() => window.bento?.doc)
    return page
  }
  const copyUrl = pathToFileURL(copyFile).href

  // German: the owner bar, then the form copy, where a typed answer has to
  // survive a change of language made in the header.
  const de = await newContext('de')
  const deOwner = await openIn(de, SHELL, 'owner (de)')
  const deSave = await deOwner.evaluate(() => {
    const b = document.querySelector('.fm-bar .fm-primary')
    return { text: b?.textContent ?? '', name: b?.getAttribute('aria-label') ?? '', lang: document.documentElement.lang }
  })
  const deFill = await openIn(de, copyUrl, 'form copy (de)')
  await deFill.locator('[data-item="q-name"] input').fill(NAME)
  await deFill.locator('.fm-lang').selectOption('ja')
  const ja = await deFill.evaluate(() => ({
    name: document.querySelector('[data-item="q-name"] input')?.value ?? '',
    next: [...document.querySelectorAll('[data-fill] button')].filter((b) => !b.hidden).map((b) => b.textContent).join('|'),
    lang: document.documentElement.lang,
  }))
  await deFill.locator('.fm-lang').selectOption('de')
  await deFill.locator('[data-fill] button', { hasText: /^Weiter$/ }).click()
  const deErr = await deFill.evaluate(() => ({
    name: document.querySelector('[data-item="q-name"] input')?.value ?? '',
    err: [...document.querySelectorAll('.fm-fill-err')].filter((e) => !e.hidden).map((e) => e.textContent).join('|'),
    summary: document.querySelector('.fm-fill-summary h2')?.textContent ?? '',
  }))
  ok(deSave.text === 'Speichern' && deSave.name === 'Speichern' && deSave.lang === 'de'
    && ja.name === NAME && ja.next === '次へ' && ja.lang === 'ja'
    && deErr.name === NAME && deErr.err === 'Fehler: Bitte wählen Sie eine Option.' && deErr.summary === 'Eine Antwort muss überprüft werden',
  `in German the Save button and a fill-mode error are German, and a typed answer survives changing the language in the header (${JSON.stringify({ deSave, ja, deErr })})`)

  // The audit locale wraps every string that went through t() in ⟦ ⟧. What is
  // left on the page, once the document's own words (what the author typed),
  // the wordmark and the language names are taken away, must hold no letter.
  const leftovers = async (page) => {
    // Next, whatever it is called in this language
    await page.locator('[data-fill] .fm-fill-nav button.fm-primary:not([type="submit"])').click()
    await page.waitForSelector('.fm-fill-summary:not([hidden])')
    return page.evaluate(() => {
      const doc = window.bento.doc
      const own = [doc.title, doc.description, doc.settings?.confirm]
      for (const p of doc.pages) {
        own.push(p.title)
        for (const i of p.items) own.push(i.label, i.help, i.minLabel, i.maxLabel, ...(i.options ?? []).map((o) => o.label))
      }
      const authored = own.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()).sort((a, b) => b.length - a.length)
      const found = []
      const visible = (el) => !el.closest('[hidden]') && el.getClientRects().length > 0
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const el = n.parentElement
        if (!el || el.closest('script, style, .fm-mark, .fm-lang') || !visible(el)) continue
        found.push(n.nodeValue)
      }
      for (const el of document.body.querySelectorAll('[aria-label], [title], [placeholder]')) {
        if (!visible(el)) continue
        for (const a of ['aria-label', 'title', 'placeholder']) if (el.hasAttribute(a)) found.push(el.getAttribute(a))
      }
      let wrapped = 0
      const left = []
      for (let text of found) {
        wrapped += (text.match(/⟦/g) ?? []).length
        text = text.replace(/⟦[^⟧]*⟧/g, '')
        for (const a of authored) text = text.split(a).join('')
        if (/\p{L}/u.test(text)) left.push(text.trim())
      }
      return { wrapped, left: [...new Set(left)] }
    })
  }
  const pseudo = await leftovers(await openIn(await newContext('x-pseudo'), copyUrl, 'form copy (x-pseudo)'))
  const pseudoCol = await leftovers(await openIn(await newContext('x-pseudo'), pathToFileURL(join(tmp, 'picnic-collector.bento.html')).href, 'collector (x-pseudo)'))
  ok(pseudoCol.left.length === 0 && pseudoCol.wrapped > pseudo.wrapped,
    `nor does the collector, its bar included (${pseudoCol.wrapped} wrapped, left over ${JSON.stringify(pseudoCol.left)})`)
  // the control: the same sweep over the English page must find the English
  const plain = await leftovers(await openIn(await newContext('en'), copyUrl, 'form copy (en)'))
  ok(pseudo.left.length === 0 && pseudo.wrapped >= 10 && plain.left.length >= 10 && plain.wrapped === 0,
    `under the audit locale fill mode's first page and error summary hold no interface string that missed t(): ${pseudo.wrapped} wrapped, left over ${JSON.stringify(pseudo.left)} (control: the English page leaves ${plain.left.length})`)

  // The language is the reader's. A form copy saved from the German window is
  // the shell's own <html> and <body> tags around a document with no language.
  const deCopy = await deOwner.evaluate(() => ({ html: window.bento.serializeCopy(), doc: window.bento.respondentCopy() }))
  const tags = (text) => [/<html[^>]*>/i, /<body[^>]*>/i].map((re) => re.exec(text)?.[0] ?? '(none)').join(' ')
  const shellTags = /^file:/.test(SHELL) ? tags(readFileSync(fileURLToPath(SHELL), 'utf8')) : tags(html)
  const langKeys = []
  const walk = (v, at) => {
    if (!v || typeof v !== 'object') return
    for (const [k, x] of Object.entries(v)) {
      if (/^(lang|language|locale|dir|direction)$/i.test(k)) langKeys.push(`${at}.${k}`)
      walk(x, `${at}.${k}`)
    }
  }
  walk(deCopy.doc, 'doc')
  ok(deSave.lang === 'de' && typeof deCopy.html === 'string' && tags(deCopy.html) === shellTags && !/\sdir=/.test(tags(deCopy.html))
    && langKeys.length === 0,
  `a form copy saved from a German window carries no lang or dir change and no locale (window lang "${deSave.lang}"; saved ${tags(deCopy.html)}; shell ${shellTags}; language keys in the document ${JSON.stringify(langKeys)})`)

  // ---- 13. the Design panel
  {
    const zlib = await import('node:zlib')
    const pixel = async (page, x, y) => {
      const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 }, scale: 'css' })
      const chunks = []
      for (let i = 8; i < png.length;) {
        const len = png.readUInt32BE(i), type = png.toString('ascii', i + 4, i + 8)
        if (type === 'IDAT') chunks.push(png.subarray(i + 8, i + 8 + len))
        i += 12 + len
      }
      const raw = zlib.inflateSync(Buffer.concat(chunks))
      return '#' + [...raw.subarray(1, 4)].map((b) => b.toString(16).padStart(2, '0')).join('')
    }
    const near = (a, b) => [1, 3, 5].every((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) <= 3)
    const missed = []
    // with no panel (a build without it) every action is noted at once, not
    // waited for, so the rows report inside the step's time budget
    let has = true
    const act = async (f) => {
      if (!has) { missed.push('no Design panel'); return }
      try { await f() } catch (e) { missed.push(String(e.message).split('\n')[0]) }
    }
    const OCEAN = { accent: '#0a6a94', background: '#e8f2f8', font: 'system', corners: 'soft', header: 'solid' }

    const ds = await context.newPage()
    ds.setDefaultTimeout(3000)
    watch(ds, 'design panel')
    await ds.goto(SHELL)
    await ds.waitForFunction(() => window.bento?.doc)
    const panel = () => ds.evaluate(() => {
      const radios = [...document.querySelectorAll('[data-design] [role="radiogroup"] [role="radio"]')]
      return {
        n: radios.length,
        stops: radios.filter((r) => r.tabIndex === 0).length,
        checked: radios.filter((r) => r.getAttribute('aria-checked') === 'true').map((r) => r.dataset.preset),
        focus: document.activeElement?.dataset?.preset ?? document.activeElement?.dataset?.k ?? '',
        theme: window.bento.doc.theme ?? null,
      }
    })
    const p0 = await panel()
    has = p0.n > 0
    const chromeBefore = await ds.evaluate(() => { const e = document.querySelector('[data-design]'); return e ? getComputedStyle(e).backgroundColor : '' })
    // keyboard alone: focus the group's one tab stop, then arrows choose
    await act(() => ds.locator('[data-design] [role="radio"][tabindex="0"]').focus())
    await ds.keyboard.press('ArrowRight')
    await ds.keyboard.press('ArrowRight')
    await ds.keyboard.press('ArrowLeft')
    const p1 = await panel()
    ok(p0.n === 6 && p0.stops === 1 && p0.checked.length === 0 && p0.theme === null
      && JSON.stringify(p1.checked) === '["ocean"]' && p1.focus === 'ocean' && p1.stops === 1 && JSON.stringify(p1.theme) === JSON.stringify(OCEAN),
    `the six presets are one radiogroup with one tab stop; arrow keys choose, focus following (${JSON.stringify({ p0, p1 })})`)
    await ds.keyboard.press('Control+z')
    const p2 = await panel()
    await ds.keyboard.press('Control+Shift+z')
    const p3 = await panel()
    ok(JSON.stringify(p2.checked) === '["forest"]' && p2.theme?.accent === '#2e6b3a' && JSON.stringify(p3.checked) === '["ocean"]' && p3.focus === 'ocean',
      `each choice is one undoable commit: undo goes back to the preset before, redo forward (${JSON.stringify({ undo: p2.checked, redo: p3.checked, focus: p3.focus })})`)

    // the preview card carries the theme; the builder around it does not
    const pvBox = await ds.evaluate(() => { const r = document.querySelector('[data-design-preview]')?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null })
    let pvPage = '', pvHead = '', chromePx = ''
    await act(async () => {
      await ds.locator('[data-design-preview]').scrollIntoViewIfNeeded()
      const b = await ds.evaluate(() => { const r = document.querySelector('[data-design-preview]').getBoundingClientRect(); const h = document.querySelector('.fm-design-pv-head').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, hy: h.y + h.height / 2, hx: h.x + h.width - 8 } })
      pvPage = await pixel(ds, b.x + 4, b.y + b.h - 4)
      pvHead = await pixel(ds, b.hx, b.hy)
      const s = await ds.evaluate(() => { const r = document.querySelector('[data-design] .fm-design-head').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 2 } })
      chromePx = await pixel(ds, s.x, s.y)
    })
    const chromeAfter = await ds.evaluate(() => { const e = document.querySelector('[data-design]'); return e ? getComputedStyle(e).backgroundColor : '' })
    ok(!!pvBox && near(pvPage, OCEAN.background) && near(pvHead, OCEAN.accent) && !!chromeBefore && chromeAfter === chromeBefore && !near(chromePx, OCEAN.background),
      `the preview card is drawn in the theme (page ${pvPage}, solid header ${pvHead}) and the builder around it is not (panel ${chromePx}, ${chromeAfter})`)

    // the Preview tab and a saved form copy carry it
    await act(() => ds.locator('[data-tab="preview"]').click())
    const tabPx = await pixel(ds, 4, 300)
    await act(() => ds.locator('[data-tab="build"]').click())
    const designFile = join(tmp, 'design.bento.html')
    writeFileSync(designFile, await ds.evaluate(() => window.bento.serializeCopy()))
    const dc = await context.newPage()
    await dc.goto(pathToFileURL(designFile).href)
    await dc.waitForFunction(() => window.bento?.doc)
    const copyPx = await pixel(dc, 4, 300)
    const copyFont = await dc.evaluate(() => window.bento.doc.theme?.header)
    await dc.close()
    ok(near(tabPx, OCEAN.background) && near(copyPx, OCEAN.background) && copyFont === 'solid',
      `the Preview tab (${tabPx}) and a saved form copy (${copyPx}) show the chosen preset's page`)

    // a low-contrast accent, typed: kept, and warned about in words with its ratio
    await act(async () => {
      const hex = ds.locator('[data-design] .fm-design-hex').first()
      await hex.focus()
      await ds.keyboard.press('Control+a')
      await ds.keyboard.type('#ffff00')
    })
    const low = await ds.evaluate(() => {
      const v = document.querySelector('[data-design] .fm-design-verdict')
      return { text: v?.textContent ?? '', state: v?.dataset.state, shown: !!v && !v.hidden && v.getClientRects().length > 0, accent: window.bento.doc.theme?.accent }
    })
    ok(low.shown && low.state === 'low' && /^Too low: 1\.\d:1, needs 3\.0:1\./.test(low.text) && low.accent === '#ffff00',
      `a yellow accent is kept as typed and the panel warns, in words and a ratio (${JSON.stringify(low)})`)
    await act(async () => {
      const hex = ds.locator('[data-design] .fm-design-hex').first()
      await ds.keyboard.press('Control+a')
      await ds.keyboard.type('#0a6a94')
      await hex.blur()
    })
    const fine = await ds.evaluate(() => document.querySelector('[data-design] .fm-design-verdict')?.textContent ?? '')
    ok(/^AA ok \(5\.\d:1\)$/.test(fine), `a readable accent says so ("${fine}")`)

    // the verdicts are live regions: typing elsewhere in the builder (the
    // title) repaints the preview but must not rewrite them, or a screen
    // reader repeats "AA ok" on every keystroke; a colour that changes them does
    const quiet = { title: '', pv: '', calm: -1, loud: -1 }
    await act(async () => {
      await ds.evaluate(() => {
        window.__liveMut = 0
        for (const r of document.querySelectorAll('[data-design] [aria-live]')) {
          new MutationObserver((l) => { window.__liveMut += l.length }).observe(r, { childList: true, characterData: true, subtree: true, attributes: true })
        }
      })
      await ds.locator('[data-k="form|title"]').focus()
      await ds.keyboard.press('End')
      await ds.keyboard.type(' 2027')
      quiet.calm = await ds.evaluate(() => window.__liveMut)
      quiet.title = await ds.evaluate(() => window.bento.doc.title)
      quiet.pv = await ds.evaluate(() => document.querySelector('[data-design-preview] .fm-design-pv-title')?.textContent ?? '')
      await ds.locator('[data-k="design|accent-hex"]').fill('#ffff00')
      quiet.loud = await ds.evaluate(() => window.__liveMut)
      await ds.locator('[data-k="design|accent-hex"]').fill('#0a6a94')
      await ds.locator('[data-k="design|accent-hex"]').blur()
    })
    ok(quiet.calm === 0 && quiet.loud > 0 && quiet.title.endsWith(' 2027') && quiet.pv === quiet.title,
      `typing the title repaints the preview but leaves the contrast verdicts' live regions alone; a colour change updates them (${JSON.stringify(quiet)})`)

    // Alt+Arrow on a swatch is the browser's Back/Forward, not a choice
    let altKept = null
    await act(async () => {
      await ds.locator('[data-design] [role="radio"][aria-checked="true"]').focus()
      const before = await ds.evaluate(() => JSON.stringify(window.bento.doc.theme))
      await ds.keyboard.press('Alt+ArrowRight')
      altKept = before === await ds.evaluate(() => JSON.stringify(window.bento.doc.theme))
    })
    ok(altKept === true, `Alt+Arrow on a theme swatch chooses nothing (theme unchanged: ${altKept})`)

    // one question at a time, by keyboard; the form copy then shows one question per step
    await act(async () => {
      await ds.locator('[data-design] [data-k="design|one"]').focus()
      await ds.keyboard.press('Space')
    })
    const oneOn = await ds.evaluate(() => window.bento.doc.settings?.oneAtATime === true)
    const oneFile = join(tmp, 'design-one.bento.html')
    writeFileSync(oneFile, await ds.evaluate(() => window.bento.serializeCopy()))
    const oc = await context.newPage()
    await oc.goto(pathToFileURL(oneFile).href)
    await oc.waitForFunction(() => window.bento?.doc)
    const oneView = await oc.evaluate(() => ({
      view: document.querySelector('form[data-fill]')?.dataset.view,
      shown: [...document.querySelectorAll('[data-fill] .fm-fill-q')].filter((c) => c.getClientRects().length).length,
    }))
    await oc.close()
    ok(oneOn && oneView.view === 'one' && oneView.shown === 1,
      `"One question at a time", ticked by keyboard, makes the form copy show one question per step (${JSON.stringify(oneView)})`)

    // reset
    const preReset = (await panel()).theme
    await act(() => ds.locator('[data-design] [data-k="design|reset"]').click())
    const p4 = await panel()
    ok(preReset !== null && p4.theme === null && p4.checked.length === 0, `Reset clears the theme (${JSON.stringify(preReset)} -> ${JSON.stringify(p4.theme)})`)

    // a phone
    await ds.setViewportSize({ width: 390, height: 844 })
    const phone = await ds.evaluate(() => {
      const r = (s) => document.querySelector(s)?.getBoundingClientRect()
      return {
        wide: document.documentElement.scrollWidth,
        swatches: [...document.querySelectorAll('[data-design] [role="radio"]')].map((b) => Math.round(b.getBoundingClientRect().height)),
        // the other things a finger aims at: the two colour pickers and the one-at-a-time row
        targets: [...document.querySelectorAll('[data-design] input[type="color"], [data-design] .fm-design-one')].map((b) => Math.round(b.getBoundingClientRect().height)),
        below: (r('[data-design-preview]')?.y ?? 0) > (r('[data-design] [data-k="design|one"]')?.y ?? 1e9),
        inside: (r('[data-design-preview]')?.right ?? 1e9) <= 390,
      }
    })
    ok(phone.wide <= 390 && phone.swatches.every((h) => h >= 44) && phone.targets.length === 3 && phone.targets.every((h) => h >= 44) && phone.below && phone.inside,
      `at 390x844 nothing scrolls sideways, every swatch, colour picker and the one-at-a-time row is at least 44px tall, the preview sits under the controls (${JSON.stringify(phone)})`)
    ok(missed.length === 0, `every action of the Design section could be done (${JSON.stringify(missed)})`)
    await ds.close()
  }

  // ---- and through all of it
  ok(errors.length === 0, `no page or console error in any window (${JSON.stringify(errors)})`)
  ok(outside().length === 0 && sockets.length === 0,
    `no request left the file: ${requests.length} file/blob/data, ${outside().length} other, ${sockets.length} socket(s) ${JSON.stringify([...outside(), ...sockets])}`)
  for (const c of contexts) await c.close()
} finally {
  await browser.close()
  rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${engineName}`)
console.log(`${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
