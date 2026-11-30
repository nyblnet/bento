// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/form, the whole loop in the packaged shell: an owner file makes a form
// copy, somebody answers it, and the sealed response comes back.
//
//   npm run build:single --prefix form && node scripts/test-form-browser.mjs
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
//   6. the interface follows the READER's language and the file never learns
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

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const SHELL = process.env.FORM_SHELL || new URL('../form/dist-single/Bento_Form.bento.html', import.meta.url).href
const NAME = 'Ada Lovelace'
const CHOICE = 'Yes, I will be there'

const tmp = mkdtempSync(join(tmpdir(), 'bento-form-rig-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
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

  // ---- 6. the reader's language, and a file that never learns it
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

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
