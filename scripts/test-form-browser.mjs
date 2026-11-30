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
//
// Never skips: with no browser the import below throws and the rig fails.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const SHELL = process.env.FORM_SHELL || new URL('../form/dist-single/Bento_Form.bento.html', import.meta.url).href
const NAME = 'Ada Lovelace'
const CHOICE = 'Yes, I will be there'

const tmp = mkdtempSync(join(tmpdir(), 'bento-form-rig-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  // Everything the pages ask for, and nothing let out: http(s) is aborted and
  // sockets are closed, so a request is counted without ever leaving.
  const requests = []
  const sockets = []
  const errors = []
  context.on('request', (r) => requests.push(r.url()))
  await context.route(/^https?:/, (r) => r.abort())
  await context.routeWebSocket(/.*/, (ws) => { sockets.push(ws.url()); ws.close() })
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

  // ---- and through all of it
  ok(errors.length === 0, `no page or console error in any window (${JSON.stringify(errors)})`)
  ok(outside().length === 0 && sockets.length === 0,
    `no request left the file: ${requests.length} file/blob/data, ${outside().length} other, ${sockets.length} socket(s) ${JSON.stringify([...outside(), ...sockets])}`)
  await context.close()
} finally {
  await browser.close()
  rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
