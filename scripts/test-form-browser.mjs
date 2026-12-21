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
//  6b. the builder on that form: outline, canvas and inspector side by side;
//      a card click selects it everywhere; the bar adds after the selection;
//      typing renames the outline row without redrawing the field; Alt+Up on a
//      row moves the question and undo puts it back; Logic adds a condition.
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
  // ---- 6b. the builder: an outline, the form as a canvas, an inspector, and
  //      the insert tools in the bar (on the "Every type" form section 6 loaded)
  {
    // every gesture is time-limited and its failure left to the row that reads
    // the result: on a build without this builder each row fails, none hangs
    const tap = (loc) => loc.click({ timeout: 3000 }).catch(() => {})
    await tap(owner.locator('[data-tab="build"]'))
    const geo = await owner.evaluate(() => {
      const r = (s) => document.querySelector(s)?.getBoundingClientRect()
      const o = r('.fmb-outline'), c = r('.fmb-canvas'), i = r('.fmb-insp')
      return o && c && i ? { o: [o.left, o.right, o.width], c: [c.left, c.right, c.width], i: [i.left, i.right, i.width] } : null
    })
    ok(!!geo && geo.o[2] > 150 && geo.c[2] > 300 && geo.i[2] > 200 && geo.o[1] <= geo.c[0] + 1 && geo.c[1] <= geo.i[0] + 1,
      `the builder lays out an outline, the canvas and an inspector side by side (${JSON.stringify(geo)})`)

    await tap(owner.locator('[data-item="t-rt"] .fmb-card-hit'))
    const picked = await owner.evaluate(() => ({
      on: [...document.querySelectorAll('.fmb-card.on')].map((c) => c.dataset.item).join(','),
      focus: document.activeElement?.dataset?.k ?? '',
      who: document.querySelector('.fmb-who-name')?.textContent ?? '',
      row: document.querySelector('[data-row="t-rt"]')?.getAttribute('aria-selected'),
    }))
    ok(picked.on === 't-rt' && picked.focus === 't-rt|label' && picked.who === 'Question 2' && picked.row === 'true',
      `a click on a card selects it everywhere: the card, its outline row and the inspector, with the caret in its label (${JSON.stringify(picked)})`)

    await tap(owner.locator('.fm-tool[data-add="date"]'))
    const added = await owner.evaluate(() => {
      const items = window.bento.doc.pages[0].items
      return { types: items.slice(0, 3).map((i) => i.type).join(','), id: items[2]?.id, on: document.querySelector('.fmb-card.on')?.dataset.item, focus: document.activeElement?.dataset?.k ?? '' }
    })
    ok(added.types === 'yesno,rating,date' && added.on === added.id && added.focus === `${added.id}|label`,
      `the bar's Date tool adds a date question right after the selected one, selected, with the caret in its label (${JSON.stringify(added)})`)

    await owner.evaluate(() => { if (document.activeElement) document.activeElement.__same = true })
    await owner.keyboard.type('When')
    const typed = await owner.evaluate((id) => ({
      label: window.bento.doc.pages[0].items[2]?.label,
      row: document.querySelector(`[data-row="${id}"] .fmb-row-label`)?.textContent,
      same: document.activeElement?.__same === true,
    }), added.id)
    ok(typed.label === 'When' && typed.row === 'When' && typed.same,
      `typing in a card renames its outline row as it goes, and never redraws the field being typed in (${JSON.stringify(typed)})`)

    await owner.locator(`[data-row="${added.id}"]`).focus({ timeout: 3000 }).catch(() => {})
    await owner.keyboard.press('Alt+ArrowUp')
    const moved = await owner.evaluate(() => window.bento.doc.pages[0].items.slice(0, 3).map((i) => i.type).join(','))
    const stillOn = await owner.evaluate(() => document.activeElement?.dataset?.row ?? '')
    await owner.keyboard.press('ControlOrMeta+z')
    const undone = await owner.evaluate(() => window.bento.doc.pages[0].items.slice(0, 3).map((i) => i.type).join(','))
    ok(moved === 'yesno,date,rating' && stillOn === added.id && undone === 'yesno,rating,date',
      `Alt+Up on an outline row moves the question up and keeps focus on its row; undo puts it back (${moved} → ${undone}, focus ${stillOn})`)

    await tap(owner.locator(`[data-row="${added.id}"]`))
    await tap(owner.locator('.fmb-tab', { hasText: 'Logic' }))
    await tap(owner.locator('.fmb-insp .fm-build-cond > button').first())
    const cond = await owner.evaluate((id) => ({
      showIf: window.bento.doc.pages[0].items.find((i) => i.id === id)?.showIf,
      badge: !!document.querySelector(`[data-row="${id}"] .fmb-badge-branch`),
    }), added.id)
    ok(cond.showIf?.all?.length === 1 && cond.showIf.all[0].q === 't-rt' && cond.badge,
      `the Logic tab adds a condition on the nearest earlier question, and the outline marks the row (${JSON.stringify(cond)})`)
  }
  // ---- 6c. building fast: "/" for a type, a pasted list or outline, a copy of
  //      a page, several items picked in the outline and their bulk actions, a
  //      context menu. Each by keyboard where it can be, each read back from the
  //      document, each one undo step. Every gesture is time-limited, so on a
  //      build without them each row fails and none hangs.
  {
    // on a build with no builder outline (main before #1141) every gesture
    // misses: wait a moment, not three seconds, so the rows fail fast
    const T = await owner.locator('[data-row]').count().catch(() => 0) ? 3000 : 300
    const tap = (loc) => loc.click({ timeout: T }).catch(() => {})
    const focus = (sel) => owner.locator(sel).first().focus({ timeout: T }).catch(() => {})
    const doc = () => owner.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc.pages)))
    const flat = (pages) => pages.flatMap((p) => p.items)
    /** ⌘Z/Ctrl+Z with focus off any text field (inside one it is the field's own undo) */
    const undo = async () => {
      await owner.evaluate(() => { const a = document.activeElement; if (a && a !== document.body) a.blur() })
      await owner.keyboard.press('ControlOrMeta+z')
    }
    /** a paste of `text` into the element `sel`, as a real paste event carries it */
    const paste = (sel, text) => owner.evaluate(([s, x]) => {
      const el = document.querySelector(s)
      if (!el) return false
      el.focus()
      const dt = new DataTransfer()
      dt.setData('text/plain', x)
      return !el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    }, [sel, text])
    const quick = () => owner.evaluate(() => {
      const q = document.querySelector('[data-quick]')
      return q ? { open: true, opts: [...q.querySelectorAll('[role="option"]')].map((o) => o.dataset.type), active: q.querySelector('[aria-selected="true"]')?.dataset.type ?? '', focus: document.activeElement?.getAttribute('role') ?? '' } : { open: false, focus: document.activeElement?.dataset?.k ?? '' }
    })

    await tap(owner.locator('[data-tab="build"]'))
    const fresh = await owner.evaluate(() => window.bento.loadDoc({
      ...JSON.parse(JSON.stringify(window.bento.doc)), title: 'Fast',
      pages: [
        { id: 'fp1', items: [
          { id: 'f-a', type: 'text', label: 'Alpha' },
          { id: 'f-b', type: 'choice', label: 'Beta', options: [{ id: 'fo1', label: 'Option 1' }, { id: 'fo2', label: 'Option 2' }] },
          { id: 'f-c', type: 'text', label: 'Gamma' },
        ] },
        { id: 'fp2', title: 'Second', items: [
          { id: 'f-d', type: 'choice', label: 'Delta', options: [{ id: 'fd1', label: 'Yes' }, { id: 'fd2', label: 'No' }] },
          { id: 'f-e', type: 'text', label: 'Epsilon', showIf: { all: [{ q: 'f-d', op: 'is', v: 'fd1' }] } },
        ] },
      ],
    }))
    ok(fresh === true, 'the building-fast rows start from a two-page form')

    // (1) "/" on a page's add button: a filtered type menu; Enter adds that type at the page's end
    await focus('[data-k="fp1|addq"]')
    await owner.keyboard.press('/')
    const q0 = await quick()
    await owner.keyboard.type('check')
    const q1 = await quick()
    await owner.keyboard.press('Enter')
    const afterAdd = flat(await doc())
    const addedQ = afterAdd[3]
    const focusAfterAdd = await owner.evaluate(() => document.activeElement?.dataset?.k ?? '')
    await undo()
    const undoneAdd = flat(await doc()).length
    ok(q0.open && q0.opts.length === 18 && q0.focus === 'combobox' && q1.opts[0] === 'multi' && q1.active === 'multi'
      && addedQ?.type === 'multi' && (await doc())[0].items.length === 3 && afterAdd.length === 6 && focusAfterAdd === `${addedQ?.id}|label` && undoneAdd === 5,
    `"/" on a page's Add question button opens every type, "check" filters to Checkboxes, Enter adds one at that page's end with the caret in its label, and undo takes it away (${JSON.stringify({ q0: q0.opts?.length, q1: q1.opts, added: addedQ?.type, focusAfterAdd, undoneAdd })})`)

    // (1) "/" in an empty question label: the type changes in place; arrows move, Enter chooses
    await tap(owner.locator('.fm-tool[data-add="text"]'))
    const blank = await owner.evaluate(() => document.activeElement?.dataset?.k?.split('|')[0] ?? '')
    await owner.keyboard.type('/')
    await owner.keyboard.type('ra')
    const q2 = await quick()
    await owner.keyboard.press('ArrowDown')
    const q3 = await quick()
    await owner.keyboard.press('ArrowUp')
    await owner.keyboard.press('Enter')
    const retyped = flat(await doc()).find((i) => i.id === blank)
    const caret = await owner.evaluate(() => document.activeElement?.dataset?.k ?? '')
    await undo()
    const unretyped = flat(await doc()).find((i) => i.id === blank)
    ok(!!blank && q2.open && q2.opts[0] === 'rating' && q2.opts.includes('paragraph') && q3.active === q2.opts[1]
      && retyped?.type === q2.opts[0] && retyped?.label === '' && caret === `${blank}|label` && unretyped?.type === 'text',
    `"/" typed into an empty label filters the types as you type, arrows move through them, Enter retypes the question in place with the caret back in its label, and undo restores the type (${JSON.stringify({ q2: q2.opts, q3: q3.active, type: retyped?.type, caret, undone: unretyped?.type })})`)

    // (1) Esc during an IME composition belongs to the composition, the next Esc closes the menu
    await focus(`[data-k="${blank}|label"]`)
    await owner.keyboard.type('/')
    const ime = await owner.evaluate(() => {
      const f = document.querySelector('[data-quick] input')
      if (!f) return null
      f.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))
      const esc = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', isComposing: true, keyCode: 229, bubbles: true, cancelable: true })
      f.dispatchEvent(esc)
      const still = !!document.querySelector('[data-quick]')
      f.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' }))
      return { still, taken: esc.defaultPrevented }
    })
    await owner.keyboard.press('Escape')
    const afterEsc = await quick()
    const blankNow = flat(await doc()).find((i) => i.id === blank)
    ok(!!ime && ime.still && !ime.taken && !afterEsc.open && afterEsc.focus === `${blank}|label` && blankNow?.type === 'text' && blankNow?.label === '',
      `an Esc that ends an IME composition is left to the composition and the menu stays; the next Esc closes it, back in the label, with nothing changed (${JSON.stringify({ ime, afterEsc, type: blankNow?.type })})`)
    await tap(owner.locator(`[data-item="${blank}"] [data-k="${blank}|del"]`))

    // (2) a list pasted into an option: one option per line, markers stripped, one undo step
    await tap(owner.locator('[data-item="f-b"] .fmb-card-hit'))
    const pastedList = await paste('[data-k="f-b|opt:fo1:label"]', '- Red\n* Green\n\n• Blue\n1. Cyan\na) Magenta\n')
    const opts = flat(await doc()).find((i) => i.id === 'f-b')?.options.map((o) => o.label)
    const optFocus = await owner.evaluate(() => document.activeElement?.value ?? '')
    await undo()
    const optsBack = flat(await doc()).find((i) => i.id === 'f-b')?.options.map((o) => o.label)
    ok(pastedList && JSON.stringify(opts) === '["Red","Green","Blue","Cyan","Magenta"]' && optFocus === 'Magenta' && JSON.stringify(optsBack) === '["Option 1","Option 2"]',
      `five lines pasted into a fresh question's first option make five options (bullets, numbers and letters stripped, the untouched "Option 2" gone), and one undo puts the two back (${JSON.stringify({ opts, optFocus, optsBack })})`)

    // (3) an outline pasted onto the form: questions after the selection, with a note of how many
    await tap(owner.locator('[data-row="f-a"]'))
    const pastedOutline = await paste('[data-row="f-a"]', '1. Which day?\n- Saturday\n- Sunday\n2. Your name *\n\n3. Bring what\n- [ ] Food\n- [ ] Drinks\n---')
    const made = (await doc())[0].items
    const toast = await owner.evaluate(() => document.querySelector('.fmb-toast')?.textContent ?? '')
    await undo()
    const madeBack = (await doc())[0].items.length
    ok(pastedOutline && made.length === 6 && made[1].type === 'choice' && made[1].label === 'Which day?' && made[1].options.map((o) => o.label).join() === 'Saturday,Sunday'
      && made[2].type === 'text' && made[2].label === 'Your name' && made[2].required === true && made[3].type === 'multi' && made[3].options.length === 2
      && /3/.test(toast) && madeBack === 3,
    `an outline pasted on the outline makes three questions after the selected one (options → choice, "[ ]" → checkboxes, a trailing * → required), says how many, and one undo takes all three away (${JSON.stringify({ made: made.map((i) => [i.type, i.label, i.required ?? false]), toast, madeBack })})`)

    // (3) into an empty label: the empty question becomes the first of them
    await tap(owner.locator('.fm-tool[data-add="text"]'))
    const empty = await owner.evaluate(() => document.activeElement?.dataset?.k?.split('|')[0] ?? '')
    const intoLabel = await paste(`[data-k="${empty}|label"]`, 'Colour?\n- Red\n- Blue\nSize')
    const labelled = flat(await doc())
    const at = labelled.findIndex((i) => i.id === empty)
    await undo()
    const labelBack = flat(await doc()).find((i) => i.id === empty)
    ok(intoLabel && at >= 0 && labelled[at].type === 'choice' && labelled[at].label === 'Colour?' && labelled[at + 1]?.label === 'Size' && labelBack?.type === 'text' && labelBack?.label === '',
      `an outline pasted into an empty label turns that question into the first of them, keeping its id, and undo brings the empty one back (${JSON.stringify({ at, first: labelled[at], next: labelled[at + 1]?.label })})`)
    await tap(owner.locator(`[data-item="${empty}"] [data-k="${empty}|del"]`))

    // (3) into the empty label of a question whose type was already chosen: plain lines keep that type, and Tab out of "/" keeps focus
    await tap(owner.locator('.fm-tool[data-add="rating"]'))
    const rated = await owner.evaluate(() => document.activeElement?.dataset?.k?.split('|')[0] ?? '')
    await owner.keyboard.type('/')
    const tabOpen = (await quick()).open
    await owner.keyboard.press('Tab')
    const tabbed = await quick()
    const intoRating = await paste(`[data-k="${rated}|label"]`, 'How was the venue?\nHow was the food? *')
    const ratedNow = flat(await doc())
    const ri = ratedNow.findIndex((i) => i.id === rated)
    await undo()
    ok(tabOpen && !tabbed.open && tabbed.focus === `${rated}|label` && intoRating && ratedNow[ri]?.type === 'rating' && ratedNow[ri]?.label === 'How was the venue?'
      && ratedNow[ri + 1]?.label === 'How was the food?' && ratedNow[ri + 1]?.required === true && flat(await doc()).find((i) => i.id === rated)?.label === '',
    `Tab closes the "/" menu back into the label it came from, and plain lines pasted into an empty Rating keep it a Rating, the next lines after it (${JSON.stringify({ tabbed, first: ratedNow[ri] && [ratedNow[ri].type, ratedNow[ri].label], next: ratedNow[ri + 1] && [ratedNow[ri + 1].type, ratedNow[ri + 1].label] })})`)
    await tap(owner.locator(`[data-item="${rated}"] [data-k="${rated}|del"]`))

    // (4) a page duplicated from its band: the copy's items get new ids, and a condition between them follows the copy
    await focus('[data-k="fp2|dup"]')
    await owner.keyboard.press('Enter')
    const dupPages = await doc()
    const cp = dupPages[2]
    await undo()
    const dupBack = (await doc()).length
    ok(dupPages.length === 3 && cp?.id !== 'fp2' && cp?.title === 'Second' && cp.items.length === 2 && !['f-d', 'f-e'].includes(cp.items[0].id)
      && cp.items[1].showIf?.all?.[0]?.q === cp.items[0].id && cp.items[1].showIf.all[0].v === cp.items[0].options[0].id && cp.items[0].options[0].id !== 'fd1'
      && dupBack === 2,
    `Duplicate page on a page band copies it right after itself under new ids, its inner condition pointing at the copies, and undo takes it away (${JSON.stringify({ pages: dupPages.map((p) => p.id), cond: cp?.items[1]?.showIf })})`)

    // (4 + 6) from the outline, by keyboard: Shift+F10 on a page row, Enter on "Duplicate page"
    await focus('[data-row="fp1"]')
    await owner.keyboard.press('Shift+F10')
    const ctxPage = await owner.evaluate(() => [...document.querySelectorAll('[data-ctx] .bkm-item')].map((b) => b.textContent))
    await owner.keyboard.press('Enter')
    const dup2 = await doc()
    await undo()
    ok(ctxPage[0] === 'Duplicate page' && dup2.length === 3 && dup2[1].items.length === 3 && dup2[1].items[0].label === 'Alpha' && (await doc()).length === 2,
      `Shift+F10 on a page's outline row opens its menu, and Enter on its first row duplicates the page (${JSON.stringify({ ctxPage, pages: dup2.length })})`)

    // (5) several picked in the outline: Ctrl-click, then Shift+Arrow from the keyboard
    await tap(owner.locator('[data-row="f-a"]'))
    await owner.locator('[data-row="f-c"]').click({ modifiers: ['ControlOrMeta'], timeout: T }).catch(() => {})
    const picked2 = await owner.evaluate(() => ({
      rows: [...document.querySelectorAll('.fmb-row-multi')].map((r) => r.dataset.row).join(','),
      bar: document.querySelector('.fmb-bulk-count')?.textContent ?? '',
    }))
    await tap(owner.locator('[data-row="f-a"]'))
    await focus('[data-row="f-a"]')
    await owner.keyboard.press('Shift+ArrowDown')
    await owner.keyboard.press('Shift+ArrowDown')
    const picked3 = await owner.evaluate(() => ({
      rows: [...document.querySelectorAll('.fmb-row-multi')].map((r) => r.dataset.row).join(','),
      focus: document.activeElement?.dataset?.row ?? '',
      multi: document.querySelector('[role="tree"]')?.getAttribute('aria-multiselectable'),
    }))
    ok(picked2.rows === 'f-a,f-c' && picked2.bar === '2 selected' && picked3.rows === 'f-a,f-b,f-c' && picked3.focus === 'f-c' && picked3.multi === 'true',
      `Ctrl/Cmd-click adds a row to the picked set and Shift+Arrow extends it from the keyboard (${JSON.stringify({ picked2, picked3 })})`)

    // (5) the bulk bar: Required on, by keyboard
    await focus('[data-k="bulk|req"]')
    await owner.keyboard.press('Enter')
    const req = (await doc())[0].items.map((i) => i.required === true).join()
    await undo()
    const reqBack = (await doc())[0].items.map((i) => i.required === true).join()
    ok(req === 'true,true,true' && reqBack === 'false,false,false',
      `Make required in the bulk bar makes all three required in one step, and undo makes them optional again (${req} → ${reqBack})`)

    // (5) Move to page…, by keyboard through its menu
    await tap(owner.locator('[data-row="f-a"]'))
    await focus('[data-row="f-a"]')
    await owner.keyboard.press('Shift+ArrowDown')
    await focus('[data-k="bulk|move"]')
    await owner.keyboard.press('ArrowDown')
    await owner.keyboard.press('ArrowDown')
    await owner.keyboard.press('Enter')
    const moved = await doc()
    await undo()
    const movedBack = await doc()
    ok(moved[0].items.map((i) => i.id).join() === 'f-c' && moved[1].items.map((i) => i.id).join() === 'f-d,f-e,f-a,f-b'
      && movedBack[0].items.map((i) => i.id).join() === 'f-a,f-b,f-c',
    `Move to page… moves the two picked questions, in order, to the end of the chosen page, and undo moves them back (${JSON.stringify(moved.map((p) => p.items.map((i) => i.id)))})`)

    // (5) Duplicate, then Delete (which asks, with the count), then undo
    await tap(owner.locator('[data-row="f-a"]'))
    await owner.locator('[data-row="f-b"]').click({ modifiers: ['Shift'], timeout: T }).catch(() => {})
    await focus('[data-k="bulk|dup"]')
    await owner.keyboard.press('Enter')
    const duped = (await doc())[0].items
    await undo()
    await tap(owner.locator('[data-row="f-a"]'))
    await owner.locator('[data-row="f-c"]').click({ modifiers: ['Shift'], timeout: T }).catch(() => {})
    let asked = ''
    owner.once('dialog', (d) => { asked = d.message(); void d.accept() })
    await focus('[data-row="f-c"]')
    await owner.keyboard.press('Delete')
    const deleted = (await doc())[0].items.length
    await undo()
    const restored = (await doc())[0].items.map((i) => i.label).join()
    ok(duped.length === 5 && duped[2].label === 'Alpha' && duped[3].label === 'Beta' && duped[2].id !== 'f-a'
      && /3/.test(asked) && deleted === 0 && restored === 'Alpha,Beta,Gamma',
    `Duplicate copies the picked questions after them; Delete on the outline asks with the count ("${asked}"), deletes all three, and one undo restores them (${JSON.stringify({ duped: duped.map((i) => i.label), deleted, restored })})`)

    // (6) a context menu on a canvas card from the keyboard, and on an outline row by right-click
    await tap(owner.locator('[data-row="f-a"]'))
    await focus('[data-item="f-c"] .fmb-card-hit')
    await owner.keyboard.press('Shift+F10')
    const ctxCard = await owner.evaluate(() => ({
      rows: [...document.querySelectorAll('[data-ctx] .bkm-item')].map((b) => b.textContent),
      focus: document.activeElement?.classList.contains('bkm-item') ?? false,
    }))
    await owner.keyboard.press('Enter')
    const cReq = flat(await doc()).find((i) => i.id === 'f-c')?.required
    await undo()
    await owner.locator('[data-row="f-b"]').click({ button: 'right', timeout: T }).catch(() => {})
    const ctxRow = await owner.evaluate(() => [...document.querySelectorAll('[data-ctx] .bkm-item')].map((b) => b.textContent))
    await owner.keyboard.press('Escape')
    const ctxGone = await owner.evaluate(() => ({ open: document.querySelectorAll('[data-ctx]').length, focus: document.activeElement?.dataset?.row ?? '' }))
    ok(JSON.stringify(ctxCard.rows) === '["Make required","Move to page…","Duplicate","Delete"]' && ctxCard.focus && cReq === true
      && ctxRow.length === 4 && ctxGone.open === 0 && ctxGone.focus === 'f-b',
    `Shift+F10 on a card opens its menu on the first row and Enter makes it required; a right-click on an outline row opens the same menu, and Esc closes it back onto the row (${JSON.stringify({ ctxCard, cReq, ctxRow, ctxGone })})`)

    // (1 + 3) on a phone: the type menu fits the screen, and a pasted outline still lands
    const phone = await context.newPage()
    watch(phone, 'owner (phone)')
    await phone.setViewportSize({ width: 390, height: 844 })
    await phone.goto(SHELL)
    await phone.waitForFunction(() => window.bento?.doc)
    const before = await phone.evaluate(() => window.bento.doc.pages.flatMap((p) => p.items).length)
    const pid = await phone.evaluate(() => window.bento.doc.pages[0].id)
    await phone.locator(`[data-k="${pid}|addq"]`).focus({ timeout: T }).catch(() => {})
    await phone.keyboard.press('/')
    const fit = await phone.evaluate(() => {
      const r = document.querySelector('[data-quick]')?.getBoundingClientRect()
      const o = document.querySelector('[data-quick] [role="option"]')?.getBoundingClientRect()
      return r ? { l: r.left, r: r.right, t: r.top, b: r.bottom, row: o?.height ?? 0, vw: document.documentElement.clientWidth } : null
    })
    await phone.screenshot({ path: process.env.FORM_SHOTS ? `${process.env.FORM_SHOTS}/fastbuild-phone.png` : join(tmp, 'phone.png') }).catch(() => {})
    await phone.keyboard.type('yes')
    await phone.keyboard.press('Enter')
    const phoneAdded = await phone.evaluate(() => window.bento.doc.pages[0].items.at(-1)?.type)
    ok(!!fit && fit.l >= 15 && fit.r <= fit.vw - 15 && fit.t >= 0 && fit.b <= 844 && fit.row >= 44 && phoneAdded === 'yesno'
      && await phone.evaluate(() => window.bento.doc.pages.flatMap((p) => p.items).length) === before + 1,
    `at 390×844 the "/" menu sits inside the screen with a 16px gutter and 44px rows, and choosing from it adds the type (${JSON.stringify({ fit, phoneAdded })})`)
    await phone.close()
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
