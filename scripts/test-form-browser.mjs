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
//  12. Results: a chart for every question type, measured by its rendered
//      geometry; the filter (a question's answer, a day range, test responses)
//      moving the count, the summary and the downloaded CSV together, and
//      never the document; the Individual view paged by keyboard (mirrored
//      right to left), searched, marked and deleted; print emulation showing
//      the summary without the app's chrome, and one response alone.
//  13. the template gallery: opened from the menu by keyboard alone, arrows,
//      Home, End and Escape; Enter on a card downloads a NEW owner file with
//      that template's title, a new docId and a key of its own, while the
//      open form stays; and at 390x844 it fits, one card per row, none of it
//      under the Cancel row.
//  14. a saved form copy and collector carry a still for thumbnailers (title,
//      first questions, no script); the owner file's still has no response
//      text; Print blank form draws every question with an empty mark per
//      option and is gone after printing; the receipt holds the answers; and
//      the trust line shows the fingerprint the owner's Results shows.
//  15. validation rules and a closed form: at phone size a form copy asking for
//      two ticks refuses Next with that rule's words, a date outside its range
//      and a fraction where whole numbers are asked for are refused, a pattern
//      mismatch shows the author's hint; a closed form copy shows its message
//      as text and no questions; the owner's Preview still lets them try it;
//      the builder sets a rule, a format and "Accept responses" by keyboard;
//      Results mark a response timed after closing, as the respondent's clock.
//  16. branching and endings: the builder's rule, shortcut and ending editors
//      driven by keyboard; a form copy answered at 390px where No jumps past
//      page 2 (whose required question then blocks nothing), Back walks the
//      path back, and the matching ending shows as text, kept across a redraw.
//  17. where those features meet: the printed receipt holds the answers on
//      the respondent's branching path only, never one typed on a page the
//      path then skipped; a closed form with endings shows its closed message
//      and no question or ending; and a form that closes while it is being
//      answered shows the closed message at Submit, no ending, no code.
//  18. Present results: entered by keyboard, a slide per question with its
//      chart drawn large and measured, a code pasted while presenting moving
//      the count on screen, Hide answers, Tab kept inside, Esc giving focus
//      back, the filter applied with tests left out, and a phone held upright.
//  19. calculations: a variable and an option score added by keyboard; a
//      personality quiz with two outcome endings on the variable shows each
//      one for the right answers, the score filled in; the owner's CSV,
//      summary and table carry the computed value; a price form answered by
//      keyboard at 390px says "Your total: 42".
//  20. the keyboard shortcuts sheet: "?" outside a text field and the More
//      menu open it, with the current mode's keys and this platform's
//      modifier; "?" typed into a field stays a question mark. (The full
//      accessibility audit is scripts/test-form-a11y-browser.mjs.)
//  21. a signature drawn with the mouse and a small file attached, sealed,
//      imported into the owner file: the same strokes drawn there as SVG and
//      the file downloaded byte for byte under a safe name; the CSV says
//      "signed" and the file's name, defused; at 390px and by keyboard alone,
//      a typed name signs and a file is picked, removed and picked again; a
//      long or CJK typed name is measured inside the pad, and a refused pick
//      on an optional file question does not stop Submit.
//  22. answer recall, hidden fields and a prefilled link: a form copy opened
//      with #src=…&name=… fills them in, the hidden value is sealed and reaches
//      the owner's CSV; a recalled answer follows typing on its page, shows on
//      the next, and markup in it stays text; a draft wins over the link;
//      "Insert answer…" by keyboard at 390px; the "Prefilled link…" dialog;
//      and on a collector the next person gets the link's values afresh, and
//      the confirmation waiting for them recalls nothing of the last person.
//  23. a form in several CONTENT languages: a form copy opened by a German
//      browser shows the German questions and options, the header's picker
//      lists the form's languages and switching to English switches both the
//      content and the chrome; a German and an English response import and
//      summarise together, with a language column; the owner's Translate
//      view is opened and a label translated by keyboard alone, and at
//      390x844 it is one column with no sideways scroll; a collector's Next
//      person starts in the opening language and no choice is remembered.
//  24. version history in the owner file: versions kept as the author edits
//      and saves, listed newest first and restored by keyboard; the questions
//      revert, a response that arrived after the version stays, one Undo brings
//      the newer questions back; it fits a phone; a form copy has none; a
//      password deletes the kept versions and turns it off, in the open window
//      and in the encrypted file reopened at its gate.
//  25. "Send this form": opened by keyboard from the bar, the sheet saves a
//      form copy through a save picker (no private key, no response, under the
//      name it showed), copies an invitation holding the title and the key
//      fingerprint and nothing private, the copy shows the same key once,
//      under its title, a lint problem is listed with a way back to Build, and at
//      390 x 844 it fits with 44 px targets; a fresh form's sheet opens with
//      focus on its first step, mirrors right to left, and a message copied
//      before the key is saved says to save the owner file too.
//  26. a quiz, question by question: the builder's feedback fields; a practice
//      quiz answered by keyboard on a phone shows the score, then each graded
//      question right or wrong (a mark and a word), the answer, the right
//      answer and the author's feedback, as inert text; a graded quiz's copy
//      carries no feedback; the owner's summary names the most missed question;
//      a response's score report opens as a modal and saves as a static file
//      with no script that holds that response alone, and opens on its own.
//  27. where the features meet (2): one form with two content languages, a
//      recalled answer in a translated label, a calculation and ending, a
//      signature, a file, a hidden field from the link and a graded quiz,
//      answered in German: the label recalls through the translation (a
//      translation that dropped the token is not shown), the blank form and
//      the receipt print in German with no bytes and no hidden field, the
//      ending fills score and name; Results' Individual view, its score
//      report, the filtered CSV and Present results read it all safely; "?"
//      stays out of a presentation; and a collector's next person starts in
//      the opening language with nothing of the last.
//  28. "Draft with AI…", by keyboard alone: the prompt carries the description
//      and (to improve) the current form; a fenced reply pasted back previews
//      its counts; Replace warns about orphaned answers, then keeps docId, key
//      and responses and is undoable; a reply carrying "responses"/"collect"
//      cannot overwrite them; a malformed reply shows the error and changes
//      nothing; the dialog fits a 390x844 phone.
//  29. the owner's Preview at Desktop, Tablet or Mobile size, chosen by
//      keyboard: measured widths, fill's narrow layout inside a 390px screen on
//      a wide window, Dark, kept per viewer across a reload, never in the file.
//  30. "Email my response": an address typed in Build (keyboard only) reaches
//      Results' empty state and the preview (a disabled demo); a form copy
//      answered by keyboard on a 390 px phone offers a mailto: link first,
//      whose body holds the code, and the whole email pasted into Results
//      (headers, quoted-printable soft breaks) brings the response in; a code
//      too long for a link, or any code on Windows (Chromium opens no mailto:
//      past 2,048 characters there), downloads the file first; an address with "?bcc="
//      set via Replace from JSON is not offered; a collector never offers it.
//  31. kiosk mode on a collector, on the page's own clock (Playwright's): the
//      owner's timings set in Build, bounded; the start screen; the idle
//      warning at the threshold, "I'm still here" keeping the answers, expiry
//      leaving nothing typed in the page or any storage, in the device's own
//      language; a kept response returning to the start with the count up; and
//      no return while the response is not saved yet or still being saved.
//  32. where the features meet (3): a kiosk collector of a two-language form
//      returns to its start screen in the language it opened in, and the next
//      person gets the link's prefilled value afresh, with nothing of the last;
//      a form copy's done screen keeps one order (ending, score, "Email my
//      response", the question-by-question review) and the owner's preview
//      mirrors it; the Mobile device preview fits the signature pad and the
//      file input inside its 390px screen with no sideways scroll.
//  33. a theme and one question at a time: the theme's colours are the ones
//      on the screen (read from rendered pixels, against an unthemed control);
//      the header, the cards and the progress bar are drawn where they belong
//      (measured boxes, never a style read back); one at a time, Enter goes
//      on, a required answer stops it with the error summary focused, a letter,
//      only while its question has focus (and drawn only then),
//      picks an option and never while typing, Shift+Enter is a new line, a
//      hidden question is skipped, Back keeps answers, the transition runs and
//      is gone under reduced motion, nothing scrolls sideways at 320px, the
//      respondent can switch to all at once, and the response is sealed and
//      read by the owner file; a theme the owner's preview cannot use says so.
//  34. the builder's Design panel: a preset chosen by arrow keys alone is one
//      undoable commit each, and its colours are the ones on the screen in the
//      panel's preview, the Preview tab and a saved form copy (rendered pixels,
//      the builder chrome around it unchanged); a low-contrast accent typed in
//      is kept and the panel says "Too low" with its ratio; "One question at a
//      time" ticked by keyboard makes the saved copy show one question per
//      step; typing elsewhere leaves the verdicts' live regions quiet; Alt+Arrow
//      chooses no preset; Reset clears the theme; and at 390x844 nothing
//      scrolls sideways and every target is 44px.
//  35. the builder's review findings, each red before its fix: Esc in a
//      card's field and an input method's Esc leave the card open; the page
//      title's two inputs follow each other; tabs and "Add question" keep
//      their names in the accessibility tree at 1280 and 900px; Tab through a
//      title selects nothing, a click selects it and closes the open card; a
//      scale's picture follows the inspector; on a collector the next person
//      starts on the form's own view after Next person and the kiosk's return.
//  36. the review of the combined branch: a response that arrives while its
//      question is deleted keeps that answer, and Undo shows it; options a
//      rule names survive a pasted list; Replace questions keeps branching and
//      says when the old form's endings go; on a collector "Clear and start
//      over" and "Next person" go back to the opening language and view;
//      Ctrl+Z works from a list; Present results keeps hidden fields, files
//      and signatures off the screen; Preview follows the form's settings.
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

/** #1141's builder, by keyboard: into the outline (its one tab stop), then
 *  the arrows to the row of `id` ('form' for the form itself). Selecting a
 *  row is what puts its editors in the inspector. True when it got there. */
/** Open a builder side panel ('start' the outline, 'end' the inspector) by
 *  its own toggle, from the keyboard, when it is shut (a phone shuts them). */
const openPanel = async (p, side) => {
  const toggle = p.locator(`.fmb .bkp-${side} .bkp-toggle`).first()
  if (await toggle.getAttribute('aria-expanded', { timeout: 5000 }) === 'false') {
    await toggle.focus()
    await p.keyboard.press('Enter')
  }
}
const outlineTo = async (p, id) => {
  await openPanel(p, 'start')
  await p.locator('.fmb-tree .fmb-row[tabindex="0"]').focus({ timeout: 5000 })
  for (let i = 0; i < 400; i++) {
    const at = await p.evaluate(() => document.activeElement?.dataset?.row)
    // the selection's editors are in the inspector: open it too, if shut
    if (at === id) { await openPanel(p, 'end'); return true }
    const all = await p.evaluate(() => [...document.querySelectorAll('.fmb-tree .fmb-row')].map((r) => r.dataset.row))
    if (!all.includes(id)) return false
    await p.keyboard.press(all.indexOf(id) > all.indexOf(at) ? 'ArrowDown' : 'ArrowUp')
  }
  return false
}
/** An inspector tab (question, logic, form), by keyboard: the selected tab,
 *  then the arrows. True when it is showing. */
const inspectorTab = async (p, tab) => {
  await openPanel(p, 'end')
  await p.locator('.fmb-tabs [aria-selected="true"]').focus({ timeout: 5000 })
  for (let i = 0; i < 3; i++) {
    if (await p.evaluate(() => document.activeElement?.dataset?.k) === `tab:${tab}`) return true
    await p.keyboard.press('ArrowRight')
  }
  return await p.evaluate(() => document.activeElement?.dataset?.k) === `tab:${tab}`
}
/** Tab on from the focus until the control keyed `k` has it (at most `max`
 *  presses). The number of presses, or -1. */
const tabTo = async (p, k, max = 60) => {
  for (let i = 0; i <= max; i++) {
    if (await p.evaluate(() => document.activeElement?.dataset?.k) === k) return i
    await p.keyboard.press('Tab')
  }
  return -1
}

/** A collector opens on its start screen (kiosk mode): press Start. Anything
 *  else is left as it is. */
const pastStart = async (page) => {
  const go = page.locator('[data-kiosk-go]')
  if (await go.count()) await go.click({ timeout: 5000 }).catch(() => {})
}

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
  const newContext = async (lang, opts = {}) => {
    const c = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...opts })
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
    // The rows of 7, 9 and 11 are about keeping responses, timed in real time:
    // this collector has the kiosk timers off (0), so a confirmation never goes
    // back to the start screen under them. Section 31 runs the timers.
    const colHtml = await owner.evaluate(() => {
      const s = window.bento.doc.settings ?? {}
      const was = { ...s }
      window.bento.doc.settings = { ...s, kioskIdle: 0, kioskReturn: 0 }
      try { return window.bento.serializeCollector() } finally { window.bento.doc.settings = was }
    })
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
    await pastStart(col)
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

  /** Section 9's collector desk and helpers, for section 31 (kiosk mode). */
  let collectorKit = null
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
    /** A page in a browser window of its OWN. newPage() makes a tab, and in full
     *  Chrome (not the headless shell) a tab behind another draws about one
     *  frame a second once its page has redrawn. Playwright's click waits for
     *  frames, so each click there took 1.5 to 2 s: the rows below then timed
     *  the clicks, not the app's save. */
    const ownWindow = async (c) => {
      if (ENGINE !== 'chromium' || !c.pages().length) return c.newPage()
      const s = await c.newCDPSession(c.pages()[0])
      const { targetInfo } = await s.send('Target.getTargetInfo')
      await s.detach()
      const top = await browser.newBrowserCDPSession()
      const opened = c.waitForEvent('page', { timeout: 5000 })
      const [p] = await Promise.all([opened, top.send('Target.createTarget', { url: 'about:blank', browserContextId: targetInfo.browserContextId, newWindow: true })])
      await top.detach()
      return p
    }
    const win = async (c, name, at = url) => {
      const p = await ownWindow(c)
      watch(p, name)
      await p.goto(at)
      await p.waitForFunction(() => window.bento?.mode)
      await pastStart(p)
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
      // a kept response's confirmation goes back to the start screen by itself (kiosk)
      await pastStart(p)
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
      dl.catch(() => {}) // if the click fails, that row fails; the wait left behind must not end the rig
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
    collectorKit = { desk, docOf, fill, send, save }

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
      // said in the row: near 0 means the browser hardly draws window A, and its clicks are what is slow
      const drawn = await a.evaluate(() => new Promise((r) => {
        let n = 0
        const f = () => { n++; requestAnimationFrame(f) }
        requestAnimationFrame(f)
        setTimeout(() => r(n), 500)
      }))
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
      ok(wrote && waited && inFile(off.disk, pair), `a save waits for another window's save to finish, and both responses are in the file (A wrote ${wrote}, waited ${waited}, A drew ${drawn} frames in 0.5 s, A's ${inFile(off.disk, [pair[0]])}, B's ${inFile(off.disk, [pair[1]])})`)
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
    ok(q0.open && q0.opts.length === 21 && q0.focus === 'combobox' && q1.opts[0] === 'multi' && q1.active === 'multi'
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
    await pastStart(page)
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
        if (!el || el.closest('script, style, .fm-mark, .fm-lang, [data-key-fingerprint]') || !visible(el)) continue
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

  // ---- 12. Results: charts, the filter, one response at a time, printing
  {
    const { seal, encodeCode } = await import('../form/src/seal.ts')
    const res = await (await newContext()).newPage()
    watch(res, 'results')
    // a control that is not there fails its row in seconds, not the rig in minutes
    res.setDefaultTimeout(5000)
    try {
    await res.goto(SHELL)
    await res.waitForFunction(() => !!window.bento?.doc?.collect?.priv, null, { timeout: 5000 })
    const made = await res.evaluate(() => {
      const d = structuredClone(window.bento.doc)
      d.title = 'Offsite'
      d.pages = [{ id: 'p1', items: [
        { id: 'pet', type: 'choice', label: 'Pet', options: [{ id: 'c', label: 'Cat' }, { id: 'd', label: 'Dog' }, { id: 'f', label: 'Fish' }] },
        // "Coffee, hot.": an option label that ends in a neutral, which a right-to-left page would move to its far side
        { id: 'likes', type: 'multi', label: 'Drinks', options: [{ id: 'x', label: 'Tea' }, { id: 'y', label: 'Coffee, hot.' }] },
        { id: 'city', type: 'dropdown', label: 'City', options: [{ id: 'o', label: 'Oslo' }, { id: 'r', label: 'Rome' }] },
        { id: 'yn', type: 'yesno', label: 'Coming' },
        { id: 'nps', type: 'scale', label: 'Recommend', min: 0, max: 10 },
        { id: 'st', type: 'rating', label: 'Stars', max: 5 },
        { id: 'age', type: 'number', label: 'Age' },
        { id: 'rk', type: 'ranking', label: 'Order', options: [{ id: 'a', label: 'Tea' }, { id: 'b', label: 'Coffee' }] },
        { id: 'g', type: 'matrix', label: 'Grid', rows: [{ id: 'r1', label: 'Food' }, { id: 'r2', label: 'Venue' }], options: [{ id: 'c1', label: 'Good' }, { id: 'c2', label: 'Bad' }] },
        { id: 'why', type: 'paragraph', label: 'Why' },
      ] }]
      window.bento.loadDoc(d)
      return { docId: d.docId, pub: d.collect.pub }
    })
    // 12 responses over four days of December, by the respondent's local clock; one more is marked a test below
    const payloads = []
    for (let i = 0; i < 13; i++) {
      payloads.push({ rid: `res${String(i).padStart(2, '0')}`, at: new Date(2026, 11, 1 + (i % 4), 10 + (i % 6)).getTime(), rev: 'r', answers: {
        pet: ['c', 'd', 'd', 'f'][i % 4], likes: i % 3 ? ['x', 'y'] : ['y'], city: i % 2 ? 'o' : 'r', yn: i % 3 ? 'yes' : 'no',
        nps: [10, 9, 9, 8, 7, 6, 3, 10, 9, 0, 9, 10, 2][i], st: 1 + (i % 5), age: 18 + i * 3.5, rk: i % 2 ? ['a', 'b'] : ['b', 'a'],
        g: { r1: i % 2 ? 'c1' : 'c2', r2: 'c1' }, why: i === 12 ? '<img src=x onerror="window.__pwned=1">' : `Because ${i}`,
      } })
    }
    const codes = []
    for (const p of payloads) codes.push(encodeCode(await seal(p, { docId: made.docId, pub: made.pub })))
    const got = await res.evaluate((c) => window.bento.importResponses(c), codes)
    ok(got.added === 13, `results: thirteen sealed responses imported (${JSON.stringify(got)})`)
    await res.locator('[data-tab="results"]').click()
    const R = res.locator('#fm-panel-results')
    const tabIn = (name) => R.locator('.fm-res-tab', { hasText: name })

    // mark one as a test through the table, as an owner would
    await tabIn('Responses').click()
    await R.locator('[data-k="test:res12"]').check()
    await tabIn('Summary').click()
    const showing = () => R.locator('.fm-res-showing').innerText()
    ok(/Showing 12 of 13 responses/.test(await showing()), `the test response is left out by default: "${await showing()}"`)

    // (a) every chart is drawn, measured by its rendered geometry
    const geo = await res.evaluate(() => {
      const sec = (label) => [...document.querySelectorAll('#fm-panel-results .fm-res-q')].find((s) => s.querySelector('.fm-res-q-h')?.textContent === label)
      const box = (e) => { const r = e?.getBoundingClientRect(); return r ? { w: Math.round(r.width), h: Math.round(r.height) } : { w: 0, h: 0 } }
      const tall = (s, sel) => [...(s?.querySelectorAll(sel) ?? [])].filter((e) => { const b = box(e); return b.w > 0 && b.h > 0 }).length
      const out = {}
      for (const l of ['Pet', 'City', 'Coming']) {
        const s = sec(l)
        out[l] = { donut: box(s?.querySelector('.fm-ch-donut')), slices: tall(s, '.fm-ch-slice'), aria: s?.querySelector('.fm-ch-donut')?.getAttribute('aria-hidden') }
      }
      for (const l of ['Drinks', 'Stars', 'Age', 'Recommend']) out[l] = { bars: tall(sec(l), '.fm-ch-bar') }
      const nps = sec('Recommend')?.querySelector('.fm-res-nps')
      out.nps = { text: nps?.innerText ?? '', parts: tall(sec('Recommend'), '.fm-ch-part') }
      out.rank = [...(sec('Order')?.querySelectorAll('.fm-res-rank-track .fm-res-fill') ?? [])].map((e) => box(e).w)
      out.heat = [...(sec('Grid')?.querySelectorAll('.fm-ch-heat td') ?? [])].map((td) => ({ t: td.textContent, w: box(td).w }))
      const time = document.querySelector('#fm-panel-results .fm-res-time')
      out.time = { first: document.querySelector('#fm-panel-results .fm-res-panel > *') === time, bars: tall(time, '.fm-ch-bar'), text: time?.innerText ?? '', role: time?.querySelector('svg')?.getAttribute('role'), label: time?.querySelector('svg')?.getAttribute('aria-label') ?? '' }
      out.age = sec('Age')?.querySelector('svg')?.getAttribute('aria-label') ?? ''
      out.lists = ['Pet', 'Drinks', 'Coming', 'Stars'].every((l) => /\(\d+%\)/.test(sec(l)?.innerText ?? ''))
      return out
    })
    ok(['Pet', 'City', 'Coming'].every((l) => geo[l].donut.w > 100 && geo[l].donut.h > 100 && geo[l].slices >= 2 && geo[l].aria === 'true'),
      `choice, dropdown and yes / no draw a ring of measured slices, hidden from assistive tech (${JSON.stringify([geo.Pet, geo.City, geo.Coming])})`)
    ok(geo.Drinks.bars === 2 && geo.Stars.bars === 5 && geo.Recommend.bars >= 7 && geo.Age.bars >= 4,
      `multi, rating, the 0..10 scale and a number draw columns with height (${JSON.stringify([geo.Drinks, geo.Stars, geo.Recommend, geo.Age])})`)
    // 12 counted: 10,9,9,8,7,6,3,10,9,0,9,10 -> promoters 7, passives 2, detractors 3 -> +33
    ok(/\+33/.test(geo.nps.text) && /Promoters \(9–10\): 7 \(58%\)/.test(geo.nps.text) && /Detractors \(0–6\): 3 \(25%\)/.test(geo.nps.text) && geo.nps.parts === 3,
      `the 0..10 scale shows its NPS as a number, a stacked bar and words (${JSON.stringify(geo.nps)})`)
    ok(geo.rank.length === 2 && geo.rank.every((w) => w > 0), `ranking: a small bar per option (${geo.rank})`)
    ok(geo.heat.length === 4 && geo.heat.every((c) => c.w > 0 && /^\d+$/.test(c.t)) && geo.heat.map((c) => c.t).join(',') === '6,6,12,0',
      `matrix: a heatmap whose cells carry their counts as text (${JSON.stringify(geo.heat)})`)
    ok(geo.time.first && geo.time.bars === 4 && /respondent's clock/.test(geo.time.text) && geo.time.role === 'img' && /12 responses/.test(geo.time.label),
      `responses per day lead the summary, labelled as the respondent's clock, with a summary in words (${JSON.stringify(geo.time)})`)
    ok(/: \d/.test(geo.age) && geo.lists, 'the histogram is an image with its bins in words; every bar list still carries its counts as text')

    // (b) the filter: counts, the summary and the CSV move together
    const csvRows = () => res.evaluate(() => window.bento.toCSV().split('\r\n').filter(Boolean).length - 1)
    const downloadRows = async () => {
      const [dl] = await Promise.all([res.waitForEvent('download'), R.locator('.fm-res-bar button', { hasText: 'Export CSV' }).click()])
      const text = readFileSync(await dl.path(), 'utf8')
      return { rows: text.split('\r\n').filter(Boolean).length - 1, dogs: text.split('\r\n').filter((l) => /,Dog,/.test(l)).length, test: text.includes('res12') }
    }
    const before = { rows: await csvRows(), dl: await downloadRows() }
    const docBefore = await res.evaluate(() => JSON.stringify(window.bento.doc))
    await R.locator('.fm-res-filter select').first().selectOption({ label: 'Pet' })
    await R.locator('.fm-res-filter select').nth(1).selectOption({ label: 'Dog' })
    const dog = { showing: await showing(), rows: await csvRows(), dl: await downloadRows(), answered: await R.locator('.fm-res-q', { hasText: 'Coming' }).locator('.fm-res-dim').first().innerText(), op: await R.locator('.fm-res-op').innerText() }
    ok(before.rows === 12 && before.dl.rows === 12 && !before.dl.test && dog.showing.includes('Showing 6 of 13') && dog.rows === 6 && dog.dl.rows === 6 && dog.dl.dogs === 6 && /^6 answered/.test(dog.answered) && dog.op === 'is',
      `"Pet is Dog": the count, the summary and the downloaded CSV all narrow to 6 (${JSON.stringify({ before, dog })})`)
    await R.locator('.fm-res-filter select').first().selectOption({ label: 'Drinks' })
    ok(await R.locator('.fm-res-op').innerText() === 'includes' && /Showing \d+ of 13/.test(await showing()), 'a multi question reads "includes"')
    await R.locator('.fm-res-filter select').first().selectOption({ label: 'Any question' })
    await R.locator('.fm-res-filter input[type="date"]').nth(1).fill('2026-12-02')
    await R.locator('.fm-res-filter input[type="date"]').nth(1).dispatchEvent('change')
    const fromDay = { showing: await showing(), rows: await csvRows(), bars: await R.locator('.fm-res-time .fm-ch-bar').count() }
    ok(fromDay.showing.includes('Showing 6 of 13') && fromDay.rows === 6 && fromDay.bars === 2, `to Dec 2: 6 responses, two days on the timeline (${JSON.stringify(fromDay)})`)
    await R.locator('.fm-res-check input').first().check()
    const withTests = { showing: await showing(), dl: await downloadRows() }
    ok(withTests.showing.includes('Showing 7 of 13') && withTests.dl.rows === 7 && withTests.dl.test, `"Include test responses" brings the test one back, in the export too (${JSON.stringify(withTests)})`)
    const dash = await res.evaluate(() => window.bento.toDashDoc().sheets[0].rids)
    ok(JSON.stringify(dash) === '[[1,7]]', `the bento/dash hand-off takes the same filter (${JSON.stringify(dash)})`)
    ok(await res.evaluate(() => JSON.stringify(window.bento.doc)) === docBefore, 'the filter is view state: the document is byte for byte what it was')
    await R.locator('.fm-res-filter button', { hasText: 'Clear filter' }).click()
    ok((await showing()).includes('Showing 12 of 13') && await csvRows() === 12, 'Clear filter brings back the default')

    // (c) Individual, by keyboard alone
    await tabIn('Summary').focus()
    await res.keyboard.press('ArrowRight')
    await res.keyboard.press('ArrowRight')
    const pos = () => R.locator('.fm-res-pos').innerText()
    ok(await R.locator('.fm-res-tab[aria-selected="true"]').innerText() === 'Individual' && await pos() === 'Response 1 of 12',
      `arrow keys reach the Individual tab: "${await pos()}"`)
    await res.keyboard.press('Tab') // into the panel
    await res.keyboard.press('ArrowRight')
    await res.keyboard.press('ArrowRight')
    const at3 = { pos: await pos(), head: await R.locator('.fm-res-one .fm-res-q-h').innerText() }
    await res.keyboard.press('ArrowLeft')
    ok(at3.pos === 'Response 3 of 12' && await pos() === 'Response 2 of 12', `Right goes on, Left goes back (${at3.pos}, then ${await pos()})`)
    await res.evaluate(() => { document.documentElement.dir = 'rtl' })
    await res.keyboard.press('ArrowLeft')
    const rtl = await pos()
    await res.evaluate(() => { document.documentElement.dir = 'ltr' })
    ok(rtl === 'Response 3 of 12', `right to left, Left goes on (${rtl})`)
    const answers = await R.locator('.fm-res-one').innerText()
    // the third oldest is the fifth sealed (Dec 1, 14:00): Cat, 7, Coffee before Tea
    ok(/Pet\s*\nCat/.test(answers) && /Recommend\s*\n7/.test(answers) && /Order\s*\n1\. Coffee\s*\n2\. Tea/.test(answers), 'each question is shown with its answer')
    await R.locator('.fm-res-search').fill('because 7')
    ok(await pos() === 'Response 1 of 1' && /Because 7/.test(await R.locator('.fm-res-one').innerText()), `the search narrows to responses containing the text: "${await pos()}"`)
    await R.locator('.fm-res-search').fill('')
    // the stranger's markup is text, here as everywhere
    await R.locator('.fm-res-check input').first().check() // include tests: res12 is the 13th
    await R.locator('.fm-res-search').fill('onerror')
    const hostile = await res.evaluate(() => ({ imgs: document.querySelectorAll('#fm-panel-results img').length, pwned: window.__pwned ?? 0, text: document.querySelector('.fm-res-one')?.textContent ?? '' }))
    ok(hostile.imgs === 0 && hostile.pwned === 0 && hostile.text.includes('<img src=x') && /Test/.test(hostile.text), 'a response carrying markup is shown as text, marked Test')
    await R.locator('.fm-res-search').fill('')
    await R.locator('.fm-res-check input').first().uncheck()

    // the Test toggle and Delete commit like the table's
    const was = { pos: await pos(), head: await R.locator('.fm-res-one .fm-res-q-h').innerText() }
    const n = Number(/Response (\d+)/.exec(was.pos)?.[1])
    await R.locator('[data-k="one-test"]').check()
    const marked = await res.evaluate(() => Object.values(window.bento.doc.responses).filter((r) => r.test).length)
    ok(marked === 2 && (await R.locator('.fm-res-one .fm-res-q-h').innerText()) === `${was.head} Test` && await pos() === was.pos,
      `Test marks it and keeps it on screen (${marked} marked; ${await pos()})`)
    res.once('dialog', (d) => d.accept())
    await R.locator('[data-k="one-del"]').click()
    const left = await res.evaluate(() => Object.keys(window.bento.doc.responses).length)
    ok(left === 12 && await pos() === `Response ${Math.min(n, 11)} of 11` && await res.evaluate(() => document.activeElement?.dataset.k) === 'one-del',
      `Delete asks, removes it, and focus stays on the next one's Delete (${left} left; ${await pos()})`)

    // (d) print: a clean summary, and one response alone
    await tabIn('Summary').click()
    await res.emulateMedia({ media: 'print' })
    const printed = await res.evaluate(() => {
      const shown = (sel) => [...document.querySelectorAll(sel)].some((e) => e.getClientRects().length > 0)
      return { bar: shown('.fm-bar'), filter: shown('.fm-res-filter'), tabs: shown('.fm-res-tabs'), buttons: shown('.fm-res-bar button'),
        charts: [...document.querySelectorAll('#fm-panel-results .fm-ch-bar')].filter((e) => e.getBoundingClientRect().height > 0).length,
        text: shown('#fm-panel-results .fm-res-bars'), root: getComputedStyle(document.querySelector('.fm-root')).overflow,
        avoid: getComputedStyle(document.querySelector('#fm-panel-results .fm-res-q')).breakInside }
    })
    ok(!printed.bar && !printed.filter && !printed.tabs && !printed.buttons && printed.charts > 10 && printed.text && printed.root === 'visible' && printed.avoid === 'avoid',
      `printed, Results is the summary: no app chrome, charts and text kept, questions not split (${JSON.stringify(printed)})`)
    await res.emulateMedia({ media: 'screen' })
    await tabIn('Individual').click()
    await res.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++ } })
    await R.locator('[data-k="one-print"]').click()
    await res.emulateMedia({ media: 'print' })
    const one = await res.evaluate(() => {
      const shown = (sel) => [...document.querySelectorAll(sel)].some((e) => e.getClientRects().length > 0)
      return { printed: window.__printed, card: shown('.fm-res-one'), count: shown('.fm-res-count'), bar: shown('.fm-res-one-bar'), acts: shown('.fm-res-acts'), app: shown('.fm-bar') }
    })
    await res.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    const after = await res.evaluate(() => document.documentElement.classList.contains('fm-print-one'))
    await res.emulateMedia({ media: 'screen' })
    ok(one.printed === 1 && one.card && !one.count && !one.bar && !one.acts && !one.app && !after,
      `"Print this response" prints the one card and nothing else, and lets go after (${JSON.stringify({ ...one, after })})`)

    // a phone: the filter and the pager fit, at touch size
    await res.setViewportSize({ width: 390, height: 844 })
    const phone = await res.evaluate(() => {
      const over = [...document.querySelectorAll('.fm-res-filter, .fm-res-one-bar, .fm-res-one, .fm-res-time')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 0.5).length
      const small = [...document.querySelectorAll('.fm-res-one-bar button, .fm-res-one-bar input, .fm-res-filter input[type=date], .fm-res-filter select, .fm-res-filter button')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 44).map((e) => e.className)
      return { over, small, scroll: document.documentElement.scrollWidth <= window.innerWidth }
    })
    ok(phone.over === 0 && phone.small.length === 0 && phone.scroll, `at 390 px the filter and the pager fit, every control at least 44 px tall (${JSON.stringify(phone)})`)

    // right to left, the charts read from the right like the bar lists beside them (measured, not a style read)
    await res.setViewportSize({ width: 1280, height: 900 })
    const xsOf = () => res.evaluate(() => {
      const mid = (e) => { const b = e.getBoundingClientRect(); return Math.round(b.left + b.width / 2) }
      const time = [...document.querySelectorAll('#fm-panel-results .fm-res-time .fm-ch-bar')].map(mid)
      const nps = [...document.querySelectorAll('#fm-panel-results .fm-res-nps .fm-ch-part')].map(mid)
      return { time, nps }
    })
    await tabIn('Summary').click()
    const ltrXs = await xsOf()
    await res.evaluate(() => { document.documentElement.dir = 'rtl' })
    await tabIn('Responses').click()
    await tabIn('Summary').click()
    const rtlXs = await xsOf()
    // a tick label is the author's words: under a right-to-left page it still
    // reads in its own direction, the full stop after "hot", measured
    // by where the browser draws its first and last character
    const tickRtl = await res.evaluate(() => {
      const tx = [...document.querySelectorAll('#fm-panel-results .fm-ch-tick')].find((e) => e.textContent.startsWith('Coffee'))
      if (!tx || tx.getNumberOfChars() < 2) return { found: false }
      const n = tx.getNumberOfChars()
      return { found: true, text: tx.textContent, first: Math.round(tx.getStartPositionOfChar(0).x), last: Math.round(tx.getStartPositionOfChar(n - 1).x) }
    })
    ok(tickRtl.found && tickRtl.last > tickRtl.first,
      `right to left, a chart's tick label keeps its own direction: "Coffee, hot." ends in its full stop, not starts with it (${JSON.stringify(tickRtl)})`)
    await res.evaluate(() => { document.documentElement.dir = 'ltr' })
    const rising = (a) => a.length > 1 && a.every((x, i) => i === 0 || x > a[i - 1])
    const falling = (a) => a.length > 1 && a.every((x, i) => i === 0 || x < a[i - 1])
    ok(rising(ltrXs.time) && rising(ltrXs.nps) && falling(rtlXs.time) && falling(rtlXs.nps),
      `the first day and the detractors sit at the reading side: left to right, then right to left (${JSON.stringify({ ltrXs, rtlXs })})`)

    // a stranger's number and clock can be anything finite: 1e20 and the year 255,000 must not hang or break Results
    const wild = []
    wild.push(encodeCode(await seal({ rid: 'wild1', at: 8e15, rev: 'r', answers: { age: 1e20 } }, { docId: made.docId, pub: made.pub })))
    wild.push(encodeCode(await seal({ rid: 'wild2', at: -8e15, rev: 'r', answers: { age: -1e308 } }, { docId: made.docId, pub: made.pub })))
    const shownBefore = Number(/Showing (\d+)/.exec(await showing())?.[1])
    const wildGot = await res.evaluate((c) => window.bento.importResponses(c), wild)
    const t0 = Date.now()
    const wildView = await res.evaluate(() => {
      const sec = [...document.querySelectorAll('#fm-panel-results .fm-res-q')].find((s) => s.querySelector('.fm-res-q-h')?.textContent === 'Age')
      const bars = [...(sec?.querySelectorAll('.fm-ch-bar') ?? [])].filter((e) => e.getBoundingClientRect().height > 0).length
      return { bars, days: document.querySelectorAll('#fm-panel-results .fm-res-time .fm-ch-col').length, showing: document.querySelector('#fm-panel-results .fm-res-showing')?.textContent ?? '' }
    })
    ok(wildGot.added === 2 && Date.now() - t0 < 4000 && wildView.bars >= 1 && wildView.bars <= 11 && wildView.days === 4 && wildView.showing.includes(`Showing ${shownBefore + 2} of`),
      `an answer of 1e20 or -1e308 and a clock 250,000 years off: Results still draws, a few columns, the timeline its four days (${JSON.stringify(wildView)})`)
    } catch (e) {
      ok(false, `results: the rows stopped at a control that is not there (${String(e?.message ?? e).split('\n')[0]})`)
    }
    await res.close()
  }

  // ---- 13. the template gallery: by keyboard from the menu, a NEW file, and on a phone
  {
    // a browser with no save picker downloads, so the file written is the download
    const g = await newContext()
    await g.addInitScript(() => { delete window.showSaveFilePicker })
    const tp = await g.newPage()
    watch(tp, 'templates')
    await tp.goto(SHELL)
    await tp.waitForFunction(() => window.bento?.doc)
    const openId = await tp.evaluate(() => window.bento.doc.docId)
    const openTitle = await tp.evaluate(() => window.bento.doc.title)
    ok(await tp.locator('.fm-notice button', { hasText: 'Start from a template…' }).count() === 1,
      'a fresh starter offers "Start from a template…"')
    // keyboard only: focus the menu, ArrowDown opens it, walk to the row, Enter
    await tp.locator('.fm-right .bkm-trigger').focus()
    await tp.keyboard.press('ArrowDown')
    let row = ''
    for (let i = 0; i < 30 && row !== 'New form from template…'; i++) {
      row = await tp.evaluate(() => document.activeElement?.querySelector('.bkm-text')?.textContent ?? '')
      if (row !== 'New form from template…') await tp.keyboard.press('ArrowDown')
    }
    await tp.keyboard.press('Enter')
    await tp.waitForSelector('.fm-gallery-card', { timeout: 3000 }).catch(() => {})
    const opened = await tp.evaluate(() => ({
      cards: document.querySelectorAll('.fm-gallery-card .fm-tpl').length,
      modal: document.querySelector('.fm-gallery-card')?.getAttribute('aria-modal'),
      focus: document.activeElement?.dataset?.template ?? '',
      text: [...document.querySelectorAll('.fm-tpl')].map((c) => c.textContent).join(' | '),
    }))
    ok(row === 'New form from template…' && opened.cards >= 8 && opened.modal === 'true' && opened.focus === 'rsvp',
      `the menu row opens the gallery by keyboard: a modal with ${opened.cards} cards, the first focused (${opened.focus})`)
    ok(/Customer feedback/.test(opened.text) && /Quiz/.test(opened.text) && /\d+ questions/.test(opened.text),
      'each card has a name, a description and a question count')
    // the arrows move focus between cards; Escape closes and gives focus back
    await tp.keyboard.press('ArrowRight')
    const right = await tp.evaluate(() => document.activeElement?.dataset?.template)
    await tp.keyboard.press('End')
    const end = await tp.evaluate(() => document.activeElement?.dataset?.template)
    await tp.keyboard.press('Home')
    await tp.keyboard.press('ArrowDown')
    const down = await tp.evaluate(() => document.activeElement?.dataset?.template)
    await tp.keyboard.press('Escape')
    const closed = await tp.evaluate(() => ({ open: !!document.querySelector('.fm-gallery-card'), focus: document.activeElement?.className ?? '' }))
    ok(right === 'feedback' && end === 'picnic' && down !== 'rsvp' && !!down && !closed.open && /bkm-trigger/.test(closed.focus),
      `arrows, Home and End move between cards; Escape closes and focus goes back to the menu (${JSON.stringify({ right, end, down, closed })})`)

    // again, and Enter on a card: a download of a NEW owner file
    await tp.locator('.fm-right .bkm-trigger').focus()
    await tp.keyboard.press('ArrowDown')
    for (let i = 0; i < 30; i++) {
      if (await tp.evaluate(() => document.activeElement?.querySelector('.bkm-text')?.textContent) === 'New form from template…') break
      await tp.keyboard.press('ArrowDown')
    }
    await tp.keyboard.press('Enter')
    await tp.waitForSelector('.fm-gallery-card', { timeout: 3000 }).catch(() => {})
    await tp.keyboard.press('ArrowRight') // Customer feedback
    // (on a build without the gallery there is nothing to wait for: the rows below go red at once)
    const gallery = await tp.locator('.fm-gallery-card').count() > 0
    const dl = gallery ? tp.waitForEvent('download', { timeout: 8000 }).catch(() => null) : null
    await tp.keyboard.press('Enter')
    const got = await dl
    const written = got ? readFileSync(await got.path(), 'utf8') : ''
    const BLOCK = /<script type="application\/bento\+json" id="bento-doc">([^<]*)<\/script>/
    let doc = null
    try { doc = JSON.parse(BLOCK.exec(written)[1]) } catch { /* the check below says so */ }
    if (gallery) await tp.waitForFunction(() => /New form/.test(document.querySelector('.fm-status')?.textContent ?? ''), null, { timeout: 3000 }).catch(() => {})
    const after = await tp.evaluate(() => ({ docId: window.bento.doc.docId, title: window.bento.doc.title, status: document.querySelector('.fm-status')?.textContent ?? '', gallery: !!document.querySelector('.fm-gallery-card') }))
    ok(!!doc && doc.title === 'Customer feedback' && doc.docId !== openId && !!doc.collect?.pub && !!doc.collect?.priv && !doc.copy && !doc.responses,
      `Enter on a card writes a new owner file: that template's title, a new docId and a key of its own (${got?.suggestedFilename() ?? 'no download'}; "${doc?.title}")`)
    ok(after.docId === openId && after.title === openTitle && !after.gallery && /New form "Customer feedback" saved/.test(after.status),
      `the open form is not replaced, and the status line says where the new one went ("${after.status}")`)
    ok(!!doc && doc.collect.pub !== (await tp.evaluate(() => window.bento.doc.collect?.pub)), 'the new form\'s key is not the open form\'s')
    await tp.close()

    // on a phone: the gallery fits the screen and its cards are touch-sized
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true })
    await phone.route(/^https?:/, (r) => r.abort())
    contexts.push(phone)
    const pp = await phone.newPage()
    watch(pp, 'templates (phone)')
    await pp.goto(SHELL)
    await pp.waitForFunction(() => window.bento?.doc)
    await pp.locator('.fm-notice button', { hasText: 'Start from a template…' }).click({ timeout: 3000 }).catch(() => {})
    await pp.waitForSelector('.fm-gallery-card', { timeout: 3000 }).catch(() => {})
    const fit = await pp.evaluate(() => {
      if (!document.querySelector('.fm-gallery-card')) return { card: [0, 0], vw: innerWidth, cols: 0 }
      const card = document.querySelector('.fm-gallery-card').getBoundingClientRect()
      const tiles = [...document.querySelectorAll('.fm-tpl')].map((c) => c.getBoundingClientRect())
      return {
        card: [Math.round(card.left), Math.round(card.right)], vw: innerWidth, docW: document.documentElement.scrollWidth,
        cols: new Set(tiles.map((r) => Math.round(r.left))).size,
        minH: Math.min(...tiles.map((r) => r.height)), inside: tiles.every((r) => r.left >= card.left && r.right <= card.right),
        // the cards scroll inside the body; they never run on under Cancel
        clear: document.querySelector('.fm-gallery').getBoundingClientRect().bottom <= document.querySelector('.fm-gallery-card .bkd-actions').getBoundingClientRect().top + 0.5,
      }
    })
    if (process.env.FORM_SHOTS) await pp.screenshot({ path: `${process.env.FORM_SHOTS}/templates-phone.png` })
    ok(fit.card[0] >= 0 && fit.card[1] <= fit.vw && fit.docW <= fit.vw && fit.cols === 1 && fit.minH >= 44 && fit.inside && fit.clear,
      `at 390x844 the gallery fits the screen, one card per row, each at least 44px tall, none under the Cancel row (${JSON.stringify(fit)})`)
    await pp.locator('.fm-tpl[data-template="quiz"]').scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {})
    ok(await pp.locator('.fm-tpl[data-template="quiz"]').isVisible(), 'and a card further down can be scrolled to')
    await pp.close()
  }

  // ---- 14. the still in the file, paper, the receipt, and the trust line
  {
    const PAPER = 'Paper Picnic Quorum'
    const FIRST = 'Which dish will you bring along'
    const ANSWER = 'Quokka Answer Ninety-One'
    const BAIT = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>'
    const ctx = await newContext()
    // a build without these controls fails here in seconds, not at the default 30 s per step
    ctx.setDefaultTimeout(5000)
    const own = await openIn(ctx, SHELL, 'owner (paper)')
    await own.waitForFunction(() => !!window.bento.doc.collect?.priv, null, { timeout: 5000 }).catch(() => {})
    const opts = (...l) => l.map((label, i) => ({ id: `o${i}`, label }))
    const paperDoc = {
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-0000000fa9e5', title: PAPER, description: `Bring a plate ${BAIT}`,
      pages: [{ id: 'p1', items: [
        { id: 'k-ch', type: 'choice', label: FIRST, other: true, options: opts('Salad', 'Pie', 'Bread') },
        { id: 'k-tx', type: 'text', label: 'Your name', required: true },
        { id: 'k-mu', type: 'multi', label: 'Allergies', options: opts('Nuts', 'Gluten', 'Dairy', 'Eggs') },
        { id: 'k-dd', type: 'dropdown', label: 'Arrive', options: opts('Early', 'Late') },
        { id: 'k-nt', type: 'note', label: 'A short note between questions' },
        { id: 'k-pa', type: 'paragraph', label: 'Anything else' },
        { id: 'k-sc', type: 'scale', label: 'How hungry', min: 1, max: 5, minLabel: 'Barely', maxLabel: 'Starving' },
        { id: 'k-rt', type: 'rating', label: 'Last year', max: 4 },
      ] }, { id: 'p2', title: 'Afterwards', items: [
        { id: 'k-mx', type: 'matrix', label: 'Rate', rows: opts('Food', 'Venue'), options: opts('Bad', 'Fine', 'Good') },
        { id: 'k-rk', type: 'ranking', label: 'Order these', options: opts('Games', 'Music', 'Speeches') },
        { id: 'k-dt', type: 'date', label: 'Best date' },
        { id: 'k-tm', type: 'time', label: 'Best time' },
        { id: 'k-nu', type: 'number', label: 'Guests' },
        { id: 'k-yn', type: 'yesno', label: 'Again next year' },
        { id: 'k-ok', type: 'consent', label: 'Photos may be taken' },
      ] }],
    }
    const loadedPaper = await own.evaluate((d) => window.bento.loadDoc({ ...d, collect: { ...window.bento.doc.collect } }), paperDoc)
    ok(loadedPaper === true, 'the paper form loads into a fresh owner file')
    const ownKey = await own.evaluate(() => ({ ...window.bento.doc.collect }))

    // the still a thumbnailer draws, read out of the bytes of each copy
    const stillOf = (html) => own.evaluate((text) => {
      const d = new DOMParser().parseFromString(text, 'text/html')
      const p = d.querySelectorAll('div[data-bento-preview]')
      return p.length !== 1 ? { n: p.length } : {
        n: 1, text: p[0].textContent, scripts: p[0].querySelectorAll('script, img, style, link').length,
        styled: p[0].querySelectorAll('[style]').length, bullets: p[0].querySelectorAll('li').length,
      }
    }, html)
    const copyText = await own.evaluate(() => window.bento.serializeCopy())
    const still = await stillOf(copyText)
    ok(still.n === 1 && still.text.includes(PAPER) && still.text.includes(FIRST) && still.text.includes('Salad') && still.text.includes('Bring a plate')
      && still.text.includes(BAIT) && still.scripts === 0 && still.styled > 3 && still.bullets >= 3,
    `a saved form copy carries one still: the title, the description, the first question and its options as bullets, inline-styled, the author's markup as text and no script (${JSON.stringify({ ...still, text: still.text?.slice(0, 90) })})`)
    const colStill = await stillOf(await own.evaluate(() => window.bento.serializeCollector()))
    ok(colStill.n === 1 && colStill.text.includes(FIRST), 'so does a collector')

    const pFile = join(tmp, 'paper-form.bento.html')
    writeFileSync(pFile, copyText)
    // an answer to bring home, so the owner file has response text to leak
    const fillP = await openIn(ctx, pathToFileURL(pFile).href, 'paper form copy')
    const fp = await fillP.waitForFunction(() => document.querySelector('[data-trust] [data-key-fingerprint]')?.dataset.keyFingerprint, null, { timeout: 5000 }).then((h) => h.jsonValue()).catch(() => '')
    const trust = await fillP.locator('[data-trust]').innerText()
    ok(/^[0-9a-f]{4}(-[0-9a-f]{4}){3}$/.test(fp) && trust.includes("only the form's owner can read them") && trust.includes(fp),
      `the form copy says its answers are sealed to the owner, with the key's fingerprint (${JSON.stringify(trust)})`)

    // print the blank form from the form copy's header, by keyboard alone
    const stubPrint = (page) => page.evaluate(() => {
      window.__prints = []
      window.print = () => {
        const s = document.querySelector('.fm-print')
        const cs = (el) => (el ? getComputedStyle(el).display : 'none')
        const items = s ? [...s.querySelectorAll('[data-pr-item]')] : []
        window.__prints.push({
          kind: s?.dataset.printSheet, transient: s?.hasAttribute('data-bento-transient'), shown: cs(s) !== 'none',
          app: cs(document.getElementById('app')), text: s?.innerText ?? '',
          items: items.map((q) => ({ id: q.dataset.prItem, circle: q.querySelectorAll('[data-mark="circle"]').length, box: q.querySelectorAll('[data-mark="box"]').length, lines: q.querySelectorAll('.fm-pr-line').length, write: q.querySelectorAll('[data-mark="write"]').length })),
        })
      }
    })
    await stubPrint(fillP)
    await fillP.emulateMedia({ media: 'print' })
    await fillP.locator('[data-print-blank]').focus()
    await fillP.keyboard.press('Enter')
    const blank = (await fillP.evaluate(() => window.__prints))[0] ?? {}
    const by = Object.fromEntries((blank.items ?? []).map((q) => [q.id, q]))
    const want = paperDoc.pages.flatMap((p) => p.items.map((i) => i.id))
    ok(blank.kind === 'blank' && blank.transient && blank.shown && blank.app === 'none'
      && JSON.stringify((blank.items ?? []).map((q) => q.id)) === JSON.stringify(want),
    `Print blank form, under print media, shows the paper sheet alone with every question in order (${JSON.stringify({ kind: blank.kind, shown: blank.shown, app: blank.app, n: blank.items?.length })})`)
    ok(by['k-ch']?.circle === 4 && by['k-mu']?.box === 4 && by['k-dd']?.circle === 2 && by['k-sc']?.circle === 5 && by['k-rt']?.circle === 4
      && by['k-mx']?.circle === 6 && by['k-rk']?.box === 3 && by['k-yn']?.circle === 2 && by['k-ok']?.box === 1
      && by['k-tx']?.lines === 1 && by['k-pa']?.lines >= 4 && by['k-dt']?.write === 1 && by['k-tm']?.write === 1 && by['k-nu']?.write === 1
      && blank.text.includes('Starving') && blank.text.includes('Afterwards') && blank.text.includes('Speeches'),
    `every option has an empty mark of its kind, and every written answer a line or a box (${JSON.stringify(blank.items)})`)
    await fillP.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    ok(await fillP.evaluate(() => !document.querySelector('.fm-print') && !document.documentElement.classList.contains('fm-printing')),
      'after printing the sheet is gone from the page')
    await fillP.emulateMedia({ media: 'screen' })

    // answer, submit, and print the receipt
    await fillP.locator('[data-item="k-tx"] input').fill(ANSWER)
    await fillP.locator('[data-item="k-ch"] label', { hasText: 'Pie' }).click()
    await fillP.locator('[data-fill] button', { hasText: /^Next$/ }).click()
    // sealed on one day and printed on another: the receipt says when it was sealed
    const SEALED_AT = Date.UTC(2026, 2, 4, 12), PRINTED_AT = Date.UTC(2026, 8, 17, 12)
    await fillP.clock.setFixedTime(SEALED_AT)
    await fillP.locator('[data-fill] button[type="submit"]').click()
    await fillP.waitForSelector('[data-response-code]', { state: 'attached', timeout: 5000 }).catch(() => {})
    await fillP.clock.setFixedTime(PRINTED_AT)
    const [sealedDay, printedDay] = await fillP.evaluate(([a, b]) => [new Date(a).toLocaleDateString('en'), new Date(b).toLocaleDateString('en')], [SEALED_AT, PRINTED_AT])
    const code = await fillP.evaluate(() => document.querySelector('[data-response-code]')?.value ?? '')
    await fillP.emulateMedia({ media: 'print' })
    await fillP.locator('[data-print-receipt]').click()
    const receipt = (await fillP.evaluate(() => window.__prints))[1] ?? {}
    ok(receipt.kind === 'receipt' && receipt.shown && receipt.app === 'none' && receipt.text.includes(ANSWER) && receipt.text.includes('Pie') && receipt.text.includes('Your name')
      && !receipt.text.includes(code.slice(-24)) && !receipt.text.includes('Allergies'),
    `after Submit, Print my answers prints the questions answered and the answers given, not the response code (${JSON.stringify(receipt.text?.slice(0, 160))})`)
    ok(receipt.text?.includes(sealedDay) && !receipt.text?.includes(printedDay),
      `the receipt gives the time the answers were sealed, not the time it was printed (${sealedDay}, not ${printedDay})`)
    await fillP.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    ok(await fillP.locator('.fm-print').count() === 0, 'and the receipt is gone after printing')
    await fillP.emulateMedia({ media: 'screen' })

    // the owner file: import the answer, then its still holds no answer and no key
    const got = await own.evaluate((c) => window.bento.importResponses([c]), code)
    const ownStill = await stillOf(await own.evaluate(() => window.bento.serialize()))
    ok(got.added === 1 && ownStill.n === 1 && ownStill.text.includes(PAPER) && /14 questions/.test(ownStill.text)
      && !ownStill.text.includes(ANSWER) && !ownStill.text.includes(FIRST) && !ownStill.text.includes('Bring a plate') && !ownStill.text.includes(ownKey.priv),
    `the owner file's still is its title and question count only: no answer, no question, no key (${JSON.stringify(ownStill.text)})`)

    // the owner's side of the trust line, in Results, and the menu's paper form
    await own.locator('[data-tab="results"]').click()
    const ownerFp = await own.waitForFunction(() => document.querySelector('[data-owner-fingerprint]')?.dataset.keyFingerprint, null, { timeout: 5000 }).then((h) => h.jsonValue()).catch(() => '')
    ok(ownerFp === fp && (await own.locator('[data-owner-fingerprint]').innerText()).includes(fp),
      `the owner's Results shows the same key fingerprint the form copy showed (${ownerFp} / ${fp})`)
    await stubPrint(own)
    await own.click('.fm-right .bkm-trigger')
    await own.locator('.bkm-item', { hasText: 'Print blank form…' }).first().click()
    const fromMenu = (await own.evaluate(() => window.__prints))[0] ?? {}
    ok(fromMenu.kind === 'blank' && fromMenu.items?.length === want.length, `the owner's menu prints the same blank form (${fromMenu.items?.length} items)`)
    await own.evaluate(() => window.dispatchEvent(new Event('afterprint')))

    // the collector says the same, and a phone has room for it all
    const colFile2 = join(tmp, 'paper-collector.bento.html')
    writeFileSync(colFile2, await own.evaluate(() => window.bento.serializeCollector()))
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
    contexts.push(phone)
    await phone.route(/^https?:/, (r) => r.abort())
    const col = await openIn(phone, pathToFileURL(colFile2).href, 'paper collector (phone)')
    const colFp = await col.waitForFunction(() => document.querySelector('[data-trust] [data-key-fingerprint]')?.dataset.keyFingerprint, null, { timeout: 5000 }).then((h) => h.jsonValue()).catch(() => '')
    ok(colFp === fp, `the collector shows the same fingerprint (${colFp})`)
    const mob = await openIn(phone, pathToFileURL(pFile).href, 'paper form copy (phone)')
    await mob.waitForFunction(() => document.querySelector('[data-trust] [data-key-fingerprint]')?.dataset.keyFingerprint, null, { timeout: 5000 }).catch(() => {})
    const fit = await mob.evaluate(() => {
      const b = document.querySelector('[data-print-blank]').getBoundingClientRect()
      const tl = document.querySelector('[data-trust]').getBoundingClientRect()
      return { overflow: document.documentElement.scrollWidth - innerWidth, btn: [Math.round(b.left), Math.round(b.right), Math.round(b.height)], trust: [Math.round(tl.left), Math.round(tl.right)] }
    })
    ok(fit.overflow <= 0 && fit.btn[0] >= 0 && fit.btn[1] <= 390 && fit.btn[2] >= 44 && fit.trust[0] >= 0 && fit.trust[1] <= 390,
      `at 390x844 the print button and the trust line fit without a sideways scroll (${JSON.stringify(fit)})`)
    ok(await fillP.evaluate(() => window.__pwned === undefined) && await own.evaluate(() => window.__pwned === undefined), 'no author markup ran anywhere')
  }

  // ---- 15. response validation rules and a closed form
  {
    // Bounded, and a row when a control is missing: on a build without this
    // feature the default 30 s wait would outlast the red-on-base run.
    owner.setDefaultTimeout(5000)
    try {
    const RULES = (settings) => ({
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-0000000c1053', title: 'Rules',
      collect: { pub: window.bento.doc.collect.pub, v: 1 },
      ...(settings ? { settings } : {}),
      pages: [
        { id: 'p1', items: [
          { id: 'v-m', type: 'multi', label: 'Toppings', minPick: 2, options: [{ id: 'a', label: 'Cheese' }, { id: 'b', label: 'Olives' }, { id: 'c', label: 'Basil' }] },
          { id: 'v-d', type: 'date', label: 'Day', minDate: '2026-01-10', maxDate: '2026-01-20' },
        ] },
        { id: 'p2', items: [
          { id: 'v-t', type: 'text', label: 'Code', pattern: '[A-Z]{2}[0-9]{4}', patternHint: 'Two capitals and four digits, like AB1234' },
          { id: 'v-n', type: 'number', label: 'Guests', integer: true },
        ] },
      ],
    })
    const loadRules = async (settings) => {
      const ok1 = await owner.evaluate(([src, st]) => window.bento.loadDoc((0, eval)(`(${src})`)(st)), [RULES.toString(), settings])
      return ok1
    }
    ok(await loadRules(null) === true, 'loadDoc takes a form with validation rules')
    const rulesFile = join(tmp, 'rules.bento.html')
    writeFileSync(rulesFile, await owner.evaluate(() => window.bento.serializeCopy()))

    // a form copy, at phone size: two picks needed, one given, Next is refused with the rule's own words
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })
    phone.on('request', (r) => requests.push(r.url()))
    await phone.route(/^https?:/, (r) => r.abort())
    contexts.push(phone)
    const rp = await phone.newPage()
    watch(rp, 'rules copy (phone)')
    rp.setDefaultTimeout(5000)
    await rp.goto(pathToFileURL(rulesFile).href)
    await rp.waitForFunction(() => window.bento?.doc)
    const hints = await rp.evaluate(() => [...document.querySelectorAll('[data-fill] .fm-fill-help')].map((e) => e.textContent).join('|'))
    ok(/Choose at least 2\./.test(hints) && /A date from .*2026.* to .*2026/.test(hints), `the rules are said up front, under each question (${hints})`)
    const dateAttrs = await rp.evaluate(() => { const i = document.querySelector('[data-item="v-d"] input'); return `${i?.min} ${i?.max}` })
    ok(dateAttrs === '2026-01-10 2026-01-20', `the date input carries the range as min and max (${dateAttrs})`)
    await rp.locator('[data-item="v-m"] label', { hasText: 'Cheese' }).click()
    await rp.locator('[data-fill] button', { hasText: /^Next$/ }).click()
    const blocked = await rp.evaluate(() => ({
      err: document.querySelector('[data-item="v-m"] .fm-fill-err')?.textContent ?? '',
      summary: document.querySelector('.fm-fill-summary')?.hidden === false,
      stillHere: !!document.querySelector('[data-item="v-m"]') && !document.querySelector('[data-item="v-t"]'),
      wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }))
    ok(blocked.err === 'Error: Choose at least 2.' && blocked.summary && blocked.stillHere,
      `one pick of a minimum two: Next is refused, the question says "${blocked.err}", and page 1 stays`)
    ok(blocked.wide <= 0, `at 390px wide nothing scrolls sideways (${blocked.wide}px over)`)
    await rp.screenshot({ path: process.env.FORM_SHOTS ? join(process.env.FORM_SHOTS, 'validation-fill-phone.png') : join(tmp, 'v.png') })
    await rp.locator('[data-item="v-m"] label', { hasText: 'Basil' }).click()
    await rp.locator('[data-item="v-d"] input').fill('2026-01-25')
    await rp.locator('[data-fill] button', { hasText: /^Next$/ }).click()
    const late = await rp.evaluate(() => document.querySelector('[data-item="v-d"] .fm-fill-err')?.textContent ?? '')
    ok(/^Error: Enter .*2026.* or earlier\.$/.test(late) && await rp.locator('[data-item="v-t"]').count() === 0, `a date after the latest allowed is refused (${late})`)
    await rp.locator('[data-item="v-d"] input').fill('2026-01-15')
    await rp.locator('[data-fill] button', { hasText: /^Next$/ }).click()
    ok(await rp.locator('[data-item="v-t"]').count() === 1, 'two picks and a date in range: Next goes on')
    // the pattern's hint shows on a mismatch, by keyboard alone
    await rp.locator('[data-item="v-t"] input').focus()
    await rp.keyboard.type('ab12')
    await rp.keyboard.press('Tab')
    await rp.keyboard.type('2.5')
    await rp.keyboard.press('Enter')
    const mism = await rp.evaluate(() => ({
      t: document.querySelector('[data-item="v-t"] .fm-fill-err')?.textContent ?? '',
      n: document.querySelector('[data-item="v-n"] .fm-fill-err')?.textContent ?? '',
      done: !!document.querySelector('.fm-fill-done'),
    }))
    ok(mism.t === 'Error: Two capitals and four digits, like AB1234' && !mism.done, `a mismatch shows the author's hint (${mism.t})`)
    ok(mism.n === 'Error: Enter a whole number.', `a fraction where whole numbers are asked for is refused (${mism.n})`)
    await rp.locator('[data-item="v-t"] input').fill('AB1234')
    await rp.locator('[data-item="v-n"] input').fill('3')
    await rp.locator('[data-fill] button', { hasText: /^Submit$/ }).click()
    await rp.waitForSelector('[data-response-code]', { state: 'attached', timeout: 10000 })
    const code = await rp.locator('[data-response-code]').inputValue()
    ok(code.length > 20, 'with every rule met, the response is sealed')

    // a closed form copy: the message, as text, and no questions at all
    const hostile = '<img src=x onerror="window.__pwned=1">Closed for the season.'
    await loadRules({ closed: true, closedMessage: hostile })
    const closedFile = join(tmp, 'closed.bento.html')
    writeFileSync(closedFile, await owner.evaluate(() => window.bento.serializeCopy()))
    const cp = await context.newPage()
    watch(cp, 'closed copy')
    cp.setDefaultTimeout(5000)
    await cp.goto(pathToFileURL(closedFile).href)
    await cp.waitForFunction(() => window.bento?.doc)
    const shut = await cp.evaluate(() => ({
      msg: document.querySelector('[data-closed] .fm-fill-closed-msg')?.textContent ?? '',
      inputs: [...document.querySelectorAll('#app input, #app textarea, #app select, [data-fill]')].filter((e) => !e.closest('.fm-fillbar')).length,
      img: document.querySelectorAll('[data-closed] img').length,
      pwned: window.__pwned === 1,
    }))
    ok(shut.msg === hostile && shut.img === 0 && !shut.pwned, 'a closed form copy shows the closed message, as text and never as markup')
    ok(shut.inputs === 0, `and no questions: no form, no input of any kind (${shut.inputs})`)
    // the control: the default words when the author wrote none, and a closing time in the past closes too
    await loadRules({ closesAt: '2020-01-01T00:00:00.000Z' })
    const pastFile = join(tmp, 'past.bento.html')
    writeFileSync(pastFile, await owner.evaluate(() => window.bento.serializeCopy()))
    await cp.goto(pathToFileURL(pastFile).href)
    await cp.waitForFunction(() => window.bento?.doc)
    ok(await cp.locator('[data-closed]', { hasText: 'This form is no longer accepting responses.' }).count() === 1
      && await cp.locator('[data-fill]').count() === 0, 'a closing time already past closes it, with the default words')
    // a collector file of a closed form is closed the same way (the collector carries the settings too)
    await loadRules({ closed: true, closedMessage: hostile })
    const closedCol = join(tmp, 'closed-collector.bento.html')
    writeFileSync(closedCol, await owner.evaluate(() => window.bento.serializeCollector()))
    await cp.goto(pathToFileURL(closedCol).href)
    await cp.waitForFunction(() => window.bento?.doc)
    const colShut = await cp.evaluate(() => ({
      msg: document.querySelector('[data-closed] .fm-fill-closed-msg')?.textContent ?? '',
      inputs: document.querySelectorAll('[data-fill], [data-closed] input').length,
      pwned: window.__pwned === 1,
    }))
    ok(colShut.msg === hostile && colShut.inputs === 0 && !colShut.pwned, `a closed collector file shows the closed message as text and no questions (${colShut.inputs} inputs)`)
    await loadRules({ closesAt: '2020-01-01T00:00:00.000Z' })

    // the owner's Preview of a closed form says so and still lets them try it
    await owner.locator('[data-tab="preview"]').click()
    const prev = await owner.evaluate(() => ({
      note: document.querySelector('.fm-fill-closed-note')?.textContent ?? '',
      inputs: document.querySelectorAll('[data-fill] input').length,
    }))
    ok(/This form is closed/.test(prev.note) && prev.inputs > 0, `the owner's Preview of a closed form shows a notice and the questions (${prev.inputs} inputs)`)

    // the builder: a rule set by keyboard alone, and the form reopened
    await loadRules(null)
    await owner.locator('[data-tab="build"]').click()
    // the rules are in the inspector's Question tab once the question is selected
    await outlineTo(owner, 'v-m')
    await inspectorTab(owner, 'question')
    const hops = await tabTo(owner, 'v-m|maxPick', 40)
    await owner.keyboard.type('2')
    const maxPick = await owner.evaluate(() => window.bento.doc.pages[0].items[0].maxPick)
    ok(maxPick === 2, `"Most to tick" is reached by Tab and set by typing (${hops} tabs, maxPick ${maxPick})`)
    await owner.keyboard.press('Shift+Tab')
    await owner.keyboard.press('Control+A')
    await owner.keyboard.type('3')
    const bad = await owner.evaluate(() => ({
      min: window.bento.doc.pages[0].items[0].minPick,
      invalid: document.querySelector('[data-k="v-m|minPick"]')?.getAttribute('aria-invalid'),
    }))
    ok(bad.min === 2 && bad.invalid === 'true', `a minimum above the maximum is not stored, and the field says so (minPick ${bad.min}, aria-invalid ${bad.invalid})`)
    await owner.keyboard.press('Control+A')
    await owner.keyboard.type('1')
    await outlineTo(owner, 'v-t')
    await owner.locator('[data-k="v-t|format"]').focus()
    const was = await owner.evaluate(() => document.activeElement?.selectedOptions?.[0]?.textContent)
    await owner.keyboard.press('ArrowUp')
    const fmt = await owner.evaluate(() => ({ p: window.bento.doc.pages[1].items[0].pattern, hint: window.bento.doc.pages[1].items[0].patternHint, focus: document.activeElement?.dataset.k }))
    ok(was === 'Custom pattern' && fmt.p === '[\\p{L}\\p{M}\\p{Nd}]+' && fmt.focus === 'v-t|format' && /like AB1234/.test(fmt.hint ?? ''),
      `the answer-format select, by keyboard: a custom pattern shows as "${was}", one arrow picks the Letters and digits preset (${fmt.p}), focus stays (${fmt.focus}), the hint is kept`)
    // arrowing on to "Custom pattern" opens the pattern field but leaves focus on the select; Tab reaches the field
    await owner.keyboard.press('ArrowDown')
    const cust = await owner.evaluate(() => ({ focus: document.activeElement?.dataset.k, field: document.querySelector('[data-k="v-t|pattern"]')?.value }))
    await owner.keyboard.press('Tab')
    const next = await owner.evaluate(() => document.activeElement?.dataset.k)
    ok(cust.focus === 'v-t|format' && cust.field === '[\\p{L}\\p{M}\\p{Nd}]+' && next === 'v-t|pattern',
      `arrowing to "Custom pattern" keeps focus on the select (${cust.focus}), the field starts from the preset (${cust.field}), and Tab goes to it (${next})`)
    // Accept responses, ticked off by the keyboard: the doc closes and the builder says so
    await outlineTo(owner, 'form')
    await owner.locator('[data-k="form|accepting"]').focus()
    await owner.keyboard.press('Space')
    const sw = await owner.evaluate(() => ({ closed: window.bento.doc.settings?.closed, status: document.querySelector('.fm-build-closed')?.hidden === false }))
    ok(sw.closed === true && sw.status, 'unticking "Accept responses" closes the form and the builder says what that means')
    await owner.keyboard.press('Space')
    ok(await owner.evaluate(() => window.bento.doc.settings?.closed) === undefined, 'ticking it again reopens it, leaving no field behind')
    // "Close on", typed by keyboard alone: the document keeps the instant, and the builder says the form is closed
    await owner.locator('[data-k="form|closesAt"]').focus()
    await owner.keyboard.type('01022020')
    await owner.keyboard.press('ArrowRight')
    await owner.keyboard.type('1200P')
    const when = await owner.evaluate(() => ({
      at: window.bento.doc.settings?.closesAt, want: new Date('2020-01-02T12:00').toISOString(),
      status: document.querySelector('.fm-build-closed')?.hidden === false, focus: document.activeElement?.dataset.k,
    }))
    ok(when.at === when.want && when.status && when.focus === 'form|closesAt', `"Close on" set by keyboard is stored as the instant (${when.at}), the builder says it is closed, focus stays`)
    // right to left: the rules group's heading sits at the inline start (the right), measured, not read back
    await outlineTo(owner, 'v-m')
    const rtl = await owner.evaluate(() => {
      document.documentElement.dir = 'rtl'
      // the rules sit in the inspector, under the selected question
      const card = document.querySelector('.fmb-insp-body').getBoundingClientRect()
      const head = document.querySelector('.fmb-insp .fm-build-rules-h').getBoundingClientRect()
      const min = document.querySelector('[data-k="v-m|minPick"]').getBoundingClientRect()
      const max = document.querySelector('[data-k="v-m|maxPick"]').getBoundingClientRect()
      document.documentElement.dir = 'ltr'
      return { gap: card.right - head.right, half: card.width / 2, order: min.left > max.left }
    })
    ok(rtl.gap < rtl.half && rtl.order, `in a right-to-left page the rules heading starts on the right (${Math.round(rtl.gap)}px from the edge) and "Fewest" comes before "Most" reading right to left`)
    await owner.locator('[data-k="v-m|minPick"]').scrollIntoViewIfNeeded()
    await owner.locator('.fmb-insp').screenshot({ path: process.env.FORM_SHOTS ? join(process.env.FORM_SHOTS, 'validation-settings.png') : join(tmp, 's.png') })
    await owner.locator('[data-item="v-m"]').screenshot({ path: process.env.FORM_SHOTS ? join(process.env.FORM_SHOTS, 'validation-builder.png') : join(tmp, 'b.png') })

    // results: a response whose (respondent's) time is after closing is marked as such, and only that one
    await loadRules({ closesAt: '2099-01-01T00:00:00.000Z' })
    const imp = await owner.evaluate((c) => window.bento.importResponses([c]), code)
    ok(!!imp, 'the response sealed above imports into the owner file')
    const mark = async () => {
      await owner.locator('[data-tab="results"]').click()
      await owner.locator('.fm-res-tab', { hasText: 'Responses' }).click()
      return owner.evaluate(() => [...document.querySelectorAll('.fm-res-table tbody th')].map((th) => th.querySelector('.fm-res-late')?.textContent ?? '').join('|'))
    }
    const unmarked = await mark()
    ok(/^\|*$/.test(unmarked), `closing in 2099: no response is marked (control) (${JSON.stringify(unmarked)})`)
    await loadRules({ closesAt: '2020-01-01T00:00:00.000Z' })
    await owner.evaluate((c) => window.bento.importResponses([c]), code)
    const marked = await mark()
    const rowsMarked = marked.split('|')
    ok(rowsMarked.length === unmarked.split('|').length && rowsMarked.every((m) => m === "After closing (by the respondent's clock, which may be wrong)"),
      `closed in 2020: every response (all sent today) is marked after closing, saying the clock is the respondent's (${rowsMarked.length} rows: ${rowsMarked[0]})`)
    // the Individual view (bento/form results) makes the same claim for the one response it shows
    await owner.locator('.fm-res-tab', { hasText: 'Individual' }).click()
    const oneLate = await owner.evaluate(() => document.querySelector('.fm-res-one .fm-res-late')?.textContent ?? '')
    ok(oneLate === "After closing (by the respondent's clock, which may be wrong)",
      `the Individual view marks the response it shows as after closing, the same words as the table (${JSON.stringify(oneLate)})`)
    await loadRules({ closesAt: '2099-01-01T00:00:00.000Z' })
    await owner.evaluate((c) => window.bento.importResponses([c]), code)
    await owner.locator('[data-tab="results"]').click()
    await owner.locator('.fm-res-tab', { hasText: 'Individual' }).click()
    const oneOpen = await owner.evaluate(() => ({ card: !!document.querySelector('.fm-res-one .fm-res-q-h'), late: document.querySelectorAll('.fm-res-one .fm-res-late').length }))
    ok(oneOpen.card && oneOpen.late === 0, `closing in 2099: the Individual view shows the response and no mark (control) (${JSON.stringify(oneOpen)})`)
    await owner.locator('[data-tab="build"]').click()
    } catch (e) {
      ok(false, `validation: the rows stopped at a control that is not there (${String(e?.message ?? e).split('\n')[0]})`)
    }
    owner.setDefaultTimeout(30000)
  }

  // ---- 16. branching and endings: built by keyboard, answered along the path
  // A control that is not there fails this section's row at once rather than
  // waiting out the default 30s per step.
  try {
    const bo = await context.newPage()
    bo.setDefaultTimeout(4000)
    watch(bo, 'branching owner')
    await bo.goto(SHELL)
    await bo.waitForFunction(() => window.bento?.doc)
    await bo.waitForFunction(() => !!window.bento.doc.collect?.priv, null, { timeout: 5000 }).catch(() => {})
    const loaded = await bo.evaluate(() => window.bento.loadDoc({
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-0000000b4a4c', title: 'Pets',
      collect: { ...window.bento.doc.collect },
      pages: [
        { id: 'b1', title: 'You', items: [{ id: 'b-own', type: 'yesno', label: 'Do you have a pet?', required: true }] },
        { id: 'b2', title: 'Your pet', items: [{ id: 'b-name', type: 'text', label: 'Pet name', required: true }] },
        { id: 'b3', title: 'Contact', items: [{ id: 'b-mail', type: 'email', label: 'Email' }] },
      ],
    }))
    ok(loaded === true, 'loadDoc takes a three-page form')
    const jumpsOf = (pi) => bo.evaluate((i) => JSON.stringify(window.bento.doc.pages[i].jumps ?? null), pi)
    const focusedKey = () => bo.evaluate(() => document.activeElement?.dataset.k ?? '')
    const k = (key) => bo.locator(`[data-k="${key}"]`)

    // the shortcut on the yes/no question, by keyboard: one rule per answer.
    // Both live in the inspector's Logic tab, of the question or of the page.
    await outlineTo(bo, 'b-name')
    await inspectorTab(bo, 'logic')
    const noShortcut = await k('b-name|branch').count() === 0
    await outlineTo(bo, 'b3')
    const noAfter = await k('b3|jump:add').count() === 0
    ok(noShortcut && noAfter, 'a text question offers no answer shortcut, and the last page has no "After this page" editor')
    await outlineTo(bo, 'b-own')
    await k('b-own|branch').focus()
    await bo.keyboard.press('Enter')
    const madeJumps = await jumpsOf(0)
    const madeFocus = await focusedKey()
    await outlineTo(bo, 'b-own')
    const gaveWay = await k('b-own|branch').count() === 0
    await outlineTo(bo, 'b1')
    ok(madeJumps === JSON.stringify([
      { if: { all: [{ q: 'b-own', op: 'is', v: 'yes' }] }, to: 'b2' },
      { if: { all: [{ q: 'b-own', op: 'is', v: 'no' }] }, to: 'b2' },
    ]) && madeFocus === 'b1|jump:0:to' && gaveWay,
    `"Go to a page based on the answer" makes a rule per answer, focus on the first destination, and gives way to the rules (${madeJumps}, focus ${madeFocus})`)
    // the second rule (No) goes to page 3: arrow keys on its destination
    await k('b1|jump:1:to').focus()
    await bo.keyboard.press('ArrowDown')
    ok(JSON.parse(await jumpsOf(0))[1]?.to === 'b3', `ArrowDown on a destination picks the next later page (${await jumpsOf(0)})`)
    // the first rule (Yes -> page 2) is what happens anyway: remove it by keyboard
    await k('b1|jump:0:del').focus()
    await bo.keyboard.press('Enter')
    ok(await jumpsOf(0) === JSON.stringify([{ if: { all: [{ q: 'b-own', op: 'is', v: 'no' }] }, to: 'b3' }]),
      `Remove takes the rule out and leaves the other (${await jumpsOf(0)})`)
    const rule = await bo.locator('[data-after="b1"] [role="group"]').first().evaluate((el) =>
      [...el.querySelectorAll('select')].map((s) => s.options[s.selectedIndex]?.textContent).join(' | '))
    ok(rule === '1. Do you have a pet? | is | No | Page 3: Contact', `the rule reads as it works (${rule})`)
    // a rule from scratch on page 2, by keyboard
    await outlineTo(bo, 'b2')
    await k('b2|jump:add').focus()
    await bo.keyboard.press('Enter')
    ok(JSON.parse(await jumpsOf(1))?.length === 1 && await focusedKey() === 'b2|jump:0:q',
      `Add rule adds one and focuses its question (${await jumpsOf(1)}, focus ${await focusedKey()})`)
    await k('b2|jump:0:del').focus()
    await bo.keyboard.press('Enter')
    ok(await jumpsOf(1) === 'null' && await focusedKey() === 'b2|jump:add', 'removing the only rule leaves no jumps and focus on Add rule')
    const flow = await bo.locator('.fm-flow-map').innerText().catch(() => '')
    ok(/If Do you have a pet\? is No: Page 3: Contact/.test(flow) && /Otherwise: Page 2: Your pet/.test(flow),
      `the flow overview says where each page goes (${JSON.stringify(flow)})`)
    // author words that look like a slot stay the author's words (typed on
    // the question's card; its Logic tab shows the flow too)
    await outlineTo(bo, 'b-own')
    await k('b-own|label').fill('Pet {dest} {cond}?')
    const slotted = await bo.locator('.fm-flow-map').innerText().catch(() => '')
    ok(/If Pet \{dest\} \{cond\}\? is No: Page 3: Contact/.test(slotted), `a question named with "{dest}" keeps its name in the flow overview (${JSON.stringify(slotted)})`)
    await k('b-own|label').fill('Do you have a pet?')

    // an ending, by keyboard: title, text, and "show when" the answer is No
    // (the Form tab: the form's row in the outline)
    await outlineTo(bo, 'form')
    await k('form|ending:add').focus()
    await bo.keyboard.press('Enter')
    const eid = await bo.evaluate(() => window.bento.doc.endings?.[0]?.id ?? '')
    ok(!!eid && await focusedKey() === `${eid}|label`, 'Add ending adds one and focuses its title')
    await bo.keyboard.type('No pet, no problem')
    await bo.keyboard.press('Tab')
    await bo.keyboard.type('Thanks <b>anyway</b>!')
    await k(`${eid}|cond:add`).focus()
    await bo.keyboard.press('Enter')
    ok(await focusedKey() === `${eid}|cond:0:q`, 'its condition starts on a question, focused')
    await bo.keyboard.press('Home')
    await k(`${eid}|cond:0:op`).focus()
    await bo.keyboard.press('Home')
    await k(`${eid}|cond:0:v`).focus()
    await bo.keyboard.press('ArrowDown')
    await bo.keyboard.press('ArrowDown')
    const ending = await bo.evaluate(() => JSON.stringify(window.bento.doc.endings))
    ok(ending === JSON.stringify([{ id: eid, text: 'Thanks <b>anyway</b>!', title: 'No pet, no problem', showIf: { all: [{ q: 'b-own', op: 'is', v: 'no' }] } }]),
      `the ending holds its title, text and condition (${ending})`)
    await k('form|ending:add').focus()
    await bo.keyboard.press('Enter')
    await bo.keyboard.type('Thanks, pet people')
    ok(await bo.locator('.fmb-lint').isHidden(), 'nothing to fix')

    const file = join(tmp, 'pets-form.bento.html')
    writeFileSync(file, await bo.evaluate(() => window.bento.serializeCopy()))
    const copyDoc = await bo.evaluate(() => window.bento.respondentCopy())
    ok(copyDoc.pages[0].jumps?.[0]?.to === 'b3' && copyDoc.endings?.length === 2, 'the form copy carries the jump and both endings')

    // answered on a phone, along the path
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })
    phone.on('request', (r) => requests.push(r.url()))
    await phone.route(/^https?:/, (r) => r.abort())
    contexts.push(phone)
    const fp = await phone.newPage()
    fp.setDefaultTimeout(4000)
    watch(fp, 'branching form')
    await fp.goto(pathToFileURL(file).href)
    await fp.waitForFunction(() => window.bento?.doc)
    const where = () => fp.evaluate(() => ({
      heading: document.querySelector('.fm-fill-page')?.textContent ?? '',
      progress: document.querySelector('.fm-fill-progress')?.textContent ?? '',
      items: [...document.querySelectorAll('[data-fill] [data-item]')].map((e) => e.dataset.item).join(),
    }))
    ok(JSON.stringify(await where()) === JSON.stringify({ heading: 'You', progress: 'Page 1 of 3', items: 'b-own' }), 'page 1 of 3 to start')
    await fp.locator('[data-item="b-own"] label', { hasText: 'Yes' }).click()
    await fp.locator('[data-fill] button', { hasText: /^Next$/ }).click()
    ok((await where()).items === 'b-name', 'Yes: Next goes to page 2')
    await fp.locator('[data-fill] button', { hasText: /^Back$/ }).click()
    await fp.locator('[data-item="b-own"] label', { hasText: 'No' }).click()
    ok((await where()).progress === 'Page 1 of 2', 'answering No takes page 2 out of the count')
    await fp.locator('[data-fill] button', { hasText: /^Next$/ }).click()
    ok(JSON.stringify(await where()) === JSON.stringify({ heading: 'Contact', progress: 'Page 2 of 2', items: 'b-mail' }),
      `No: Next jumps past page 2 to page 3 (${JSON.stringify(await where())})`)
    await fp.locator('[data-fill] button', { hasText: /^Back$/ }).click()
    ok((await where()).items === 'b-own' && await fp.locator('[data-item="b-own"] input[type="radio"]').nth(1).isChecked(), 'Back returns to page 1, the answer kept')
    // by keyboard from here: focus Next, Enter, then submit
    await fp.locator('[data-fill] button', { hasText: /^Next$/ }).focus()
    await fp.keyboard.press('Enter')
    ok((await where()).items === 'b-mail', 'Next by keyboard follows the jump too')
    ok(await fp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll at 390px')
    await fp.locator('[data-fill] button[type="submit"]').click()
    await fp.waitForSelector('[data-response-code]', { state: 'attached', timeout: 5000 }).catch(() => {})
    const done = await fp.evaluate(() => ({
      title: document.querySelector('.fm-fill-done .fm-fill-title')?.textContent,
      text: document.querySelector('[data-ending]')?.textContent,
      tags: document.querySelectorAll('.fm-fill-done b').length,
      code: document.querySelector('[data-response-code]')?.value ?? '',
    }))
    ok(done.code !== '' && done.title === 'No pet, no problem' && done.text === 'Thanks <b>anyway</b>!' && done.tags === 0,
      `the required question on the skipped page does not block Submit, and the matching ending shows, as text (${JSON.stringify({ ...done, code: !!done.code })})`)
    // a redraw in another language keeps the ending
    await fp.locator('select.fm-lang').selectOption('de')
    await fp.waitForFunction(() => /Noch ein Schritt/.test(document.querySelector('.fm-fill-done')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => {})
    const kept = await fp.evaluate(() => ({ text: document.querySelector('[data-ending]')?.textContent, title: document.querySelector('.fm-fill-done .fm-fill-title')?.textContent, de: /Noch ein Schritt/.test(document.body.textContent ?? '') }))
    ok(kept.de && kept.text === 'Thanks <b>anyway</b>!' && kept.title === 'No pet, no problem', `a change of language after Submit shows the same ending (${JSON.stringify(kept)})`)
    const got = await bo.evaluate((c) => window.bento.importResponses([c]), done.code)
    const csv = (await bo.evaluate(() => window.bento.toCSV())).split(/\r?\n/).filter(Boolean)
    ok(got.added === 1 && csv.length === 2 && /,no,|,FALSE,/.test(csv[1]) && !/Rex/.test(csv[1]), `the owner file imports it (${csv[1]})`)
    await fp.close()
    await bo.close()
  } catch (e) {
    ok(false, `branching and endings ran to the end (${e.message.split('\n')[0]})`)
  }

  // ---- 17. where the features meet: branching, the receipt, endings and closing
  // The receipt prints the answers on the respondent's path only, and a closed
  // form shows its message in place of the questions even when it has endings.
  try {
    const mo = await context.newPage()
    mo.setDefaultTimeout(4000)
    watch(mo, 'meet owner')
    await mo.goto(SHELL)
    await mo.waitForFunction(() => window.bento?.doc)
    await mo.waitForFunction(() => !!window.bento.doc.collect?.priv, null, { timeout: 5000 }).catch(() => {})
    const meetDoc = (settings) => mo.evaluate((st) => window.bento.loadDoc({
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-00000000f17e', title: 'Pets again',
      collect: { ...window.bento.doc.collect },
      ...(st ? { settings: st } : {}),
      pages: [
        { id: 'm1', title: 'You', items: [{ id: 'm-own', type: 'yesno', label: 'Do you have a pet?', required: true }], jumps: [{ if: { all: [{ q: 'm-own', op: 'is', v: 'no' }] }, to: 'm3' }] },
        { id: 'm2', title: 'Your pet', items: [{ id: 'm-name', type: 'text', label: 'Pet name' }] },
        { id: 'm3', title: 'Contact', items: [{ id: 'm-mail', type: 'text', label: 'Your town' }] },
      ],
      endings: [{ id: 'e-no', title: 'No pet, no problem', text: 'Thanks anyway', showIf: { all: [{ q: 'm-own', op: 'is', v: 'no' }] } }, { id: 'e-yes', title: 'Thanks, pet people' }],
    }), settings)
    const copyFile = async (name, settings) => {
      ok(await meetDoc(settings) === true, `loadDoc takes the branching form (${name})`)
      const f = join(tmp, `${name}.bento.html`)
      writeFileSync(f, await mo.evaluate(() => window.bento.serializeCopy()))
      return f
    }
    const open = async (f, label) => {
      const p = await context.newPage()
      p.setDefaultTimeout(4000)
      watch(p, label)
      await p.goto(pathToFileURL(f).href)
      await p.waitForFunction(() => window.bento?.doc)
      return p
    }
    const next = (p) => p.locator('[data-fill] button', { hasText: /^Next$/ }).click()
    const back = (p) => p.locator('[data-fill] button', { hasText: /^Back$/ }).click()

    // the receipt: answer page 2, then go back and take the path that skips it
    const rp = await open(await copyFile('meet-open', null), 'meet receipt')
    await rp.locator('[data-item="m-own"] label', { hasText: 'Yes' }).click()
    await next(rp)
    await rp.locator('[data-item="m-name"] input').fill('Rex the dog')
    await back(rp)
    await rp.locator('[data-item="m-own"] label', { hasText: 'No' }).click()
    await next(rp)
    await rp.locator('[data-item="m-mail"] input').fill('Ghent')
    await rp.locator('[data-fill] button[type="submit"]').click()
    await rp.waitForSelector('[data-response-code]', { state: 'attached', timeout: 5000 }).catch(() => {})
    await rp.evaluate(() => {
      window.__prints = []
      window.print = () => { const s = document.querySelector('.fm-print'); window.__prints.push({ kind: s?.dataset.printSheet, text: s?.innerText ?? '' }) }
    })
    ok(await rp.locator('[data-ending]').innerText().catch(() => '') === 'Thanks anyway', 'the path that skipped page 2 reaches its own ending')
    await rp.locator('[data-print-receipt]').focus()
    await rp.keyboard.press('Enter')
    const rc = (await rp.evaluate(() => window.__prints))[0] ?? {}
    ok(rc.kind === 'receipt' && rc.text.includes('Do you have a pet?') && rc.text.includes('Ghent') && !rc.text.includes('Rex the dog') && !rc.text.includes('Pet name'),
      `Print my answers prints the answers on the path taken, not the one typed on the page it skipped (${JSON.stringify(rc.text?.slice(0, 200))})`)
    await rp.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    await rp.close()

    // closed, with endings: the closed message replaces the form, no ending, nothing to submit
    const cp = await open(await copyFile('meet-closed', { closed: true, closedMessage: 'We are full, sorry.' }), 'meet closed')
    const closed = await cp.evaluate(() => ({
      msg: document.querySelector('[data-closed] .fm-fill-closed-msg')?.textContent ?? '',
      items: document.querySelectorAll('[data-fill] [data-item]').length,
      ending: document.querySelectorAll('[data-ending]').length,
      submit: document.querySelectorAll('button[type="submit"]').length,
    }))
    ok(closed.msg === 'We are full, sorry.' && closed.items === 0 && closed.ending === 0 && closed.submit === 0,
      `a closed form with endings shows its closed message and nothing else (${JSON.stringify(closed)})`)
    await cp.close()

    // it closes while this person answers: Submit shows the closed message, not the ending, and seals nothing
    const SOON = Date.UTC(2030, 0, 1, 12)
    const lp = await context.newPage()
    lp.setDefaultTimeout(4000)
    watch(lp, 'meet closing')
    await lp.clock.setFixedTime(SOON - 60_000)
    await lp.goto(pathToFileURL(await copyFile('meet-closing', { closesAt: new Date(SOON).toISOString() })).href)
    await lp.waitForFunction(() => window.bento?.doc)
    await lp.locator('[data-item="m-own"] label', { hasText: 'No' }).click()
    await next(lp)
    await lp.clock.setFixedTime(SOON + 60_000)
    await lp.locator('[data-fill] button[type="submit"]').click()
    const late = await lp.evaluate(() => ({
      closed: !!document.querySelector('[data-closed]'),
      ending: document.querySelectorAll('[data-ending]').length,
      code: document.querySelectorAll('[data-response-code]').length,
    }))
    ok(late.closed && late.ending === 0 && late.code === 0,
      `closing between the first answer and Submit: the closed message, no ending and no response code (${JSON.stringify(late)})`)
    await lp.close()
    await mo.close()
  } catch (e) {
    ok(false, `where the features meet ran to the end (${e.message.split('\n')[0]})`)
  }

  // ---- 18. Present results: one question per slide, live as codes come in
  {
    const { seal, encodeCode } = await import('../form/src/seal.ts')
    const pc = await newContext()
    const pr = await pc.newPage()
    watch(pr, 'present')
    pr.setDefaultTimeout(5000)
    try {
    // The WINDOW's own state, from the browser: the page can say it is not
    // fullscreen while its window still is (Chromium only; elsewhere the page's word).
    const windowOf = async (page) => {
      if (ENGINE !== 'chromium') return () => page.evaluate(() => document.fullscreenElement ? 'fullscreen' : 'normal')
      const cdp = await page.context().newCDPSession(page)
      const { windowId } = await cdp.send('Browser.getWindowForTarget')
      return async () => (await cdp.send('Browser.getWindowBounds', { windowId })).bounds.windowState
    }
    const windowState = await windowOf(pr)
    /** Esc, then wait (bounded) until the window has STAYED an ordinary one for
     *  half a second: a single look can come before the browser has even begun
     *  to go fullscreen, and a resize is refused while it is. */
    const leave = async (page = pr, state = windowState) => {
      await page.keyboard.press('Escape')
      let now = ''
      for (let i = 0, calm = 0; i < 60 && calm < 10; i++) {
        now = await state()
        calm = now === 'normal' ? calm + 1 : 0
        await page.waitForTimeout(50)
      }
      return now
    }
    await pr.goto(SHELL)
    await pr.waitForFunction(() => !!window.bento?.doc?.collect?.priv, null, { timeout: 5000 })
    const made = await pr.evaluate(() => {
      const d = structuredClone(window.bento.doc)
      d.title = 'Town hall'
      d.pages = [{ id: 'p1', items: [
        { id: 'pet', type: 'choice', label: 'Pet', options: [{ id: 'c', label: 'Cat' }, { id: 'd', label: 'Dog' }, { id: 'f', label: 'Fish' }] },
        { id: 'nps', type: 'scale', label: 'Recommend', min: 0, max: 10 },
        { id: 'rk', type: 'ranking', label: 'Order', options: [{ id: 'a', label: 'Tea' }, { id: 'b', label: 'Coffee' }] },
        { id: 'why', type: 'paragraph', label: 'Why' },
      ] }]
      window.bento.loadDoc(d)
      return { docId: d.docId, pub: d.collect.pub }
    })
    const sealOne = async (i, extra = {}) => encodeCode(await seal({ rid: `pr${i}`, at: new Date(2026, 11, 3, 9, i).getTime(), rev: 'r', ...extra, answers: {
      pet: ['c', 'd', 'd', 'f'][i % 4], nps: [10, 9, 3, 8, 7, 6][i % 6], rk: i % 2 ? ['a', 'b'] : ['b', 'a'],
      why: i === 0 ? '<img src=x onerror="window.__pwned=1">' : `Reason ${i} ${'long '.repeat(i === 1 ? 200 : 1)}`,
    } }, { docId: made.docId, pub: made.pub }))
    const codes = []
    for (let i = 0; i < 8; i++) codes.push(await sealOne(i))
    codes.push(await sealOne(8, { test: true }))
    const got = await pr.evaluate((c) => window.bento.importResponses(c), codes)
    await pr.locator('[data-tab="results"]').click()
    const R = pr.locator('#fm-panel-results')
    const P = pr.locator('[data-present]')
    // mark the ninth a test through the table, as an owner would
    await R.locator('.fm-res-tab', { hasText: 'Responses' }).click()
    await R.locator('[data-k="test:pr8"]').check()
    await R.locator('.fm-res-tab', { hasText: 'Summary' }).click()
    ok(got.added === 9, `present: nine sealed responses imported, one marked a test (${JSON.stringify(got)})`)

    // (a) entered by keyboard alone
    await R.locator('[data-k="present"]').focus()
    await pr.keyboard.press('Enter')
    await P.waitFor()
    const title = await pr.evaluate(() => {
      const o = document.querySelector('[data-present]')
      const b = o.getBoundingClientRect()
      return { text: o.querySelector('.fm-pr-slide')?.innerText ?? '', n: o.querySelector('.fm-pr-big')?.dataset.n, dialog: o.getAttribute('role') === 'dialog' && o.getAttribute('aria-modal') === 'true',
        covers: b.width >= innerWidth - 1 && b.height >= innerHeight - 1, focus: o.contains(document.activeElement), pos: o.querySelector('.fm-pr-pos')?.textContent }
    })
    ok(title.dialog && title.covers && title.focus && /Town hall/.test(title.text) && title.n === '8' && /only this file can read them/.test(title.text) && title.pos === '1 / 5',
      `Enter on "Present results" opens a full-window presentation: the title, 8 responses (the test left out), the sealed line (${JSON.stringify(title)})`)

    // (b) stepping through, measuring each slide's chart
    const slide = () => pr.evaluate(() => {
      const o = document.querySelector('[data-present]')
      const box = (e) => { const r = e.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), l: Math.round(r.left), r: Math.round(r.right) } }
      const bars = [...o.querySelectorAll('.fm-ch-bar')].map(box).filter((b) => b.h > 0)
      const chart = o.querySelector('.fm-pr-chart svg')
      return { pos: o.querySelector('.fm-pr-pos')?.textContent, head: o.querySelector('.fm-pr-h')?.textContent, count: o.querySelector('.fm-pr-count')?.dataset.n,
        bars, chart: chart ? box(chart) : null, parts: [...o.querySelectorAll('.fm-ch-part')].filter((e) => box(e).w > 0).length,
        cards: [...o.querySelectorAll('.fm-pr-card')].map((c) => ({ t: c.textContent, h: box(c).h })), ranks: o.querySelectorAll('.fm-pr-ranks li').length,
        text: o.querySelector('.fm-pr-slide')?.innerText ?? '', vw: innerWidth, vh: innerHeight, over: document.documentElement.scrollWidth > innerWidth }
    })
    await pr.keyboard.press('ArrowRight')
    const pet = await slide()
    ok(pet.pos === '2 / 5' && pet.head === 'Pet' && pet.count === '8' && pet.bars.length === 3 && Math.max(...pet.bars.map((b) => b.h)) > 200 && pet.chart.w > pet.vw * 0.6,
      `Right: "Pet", 8 answers, three columns drawn large (tallest ${Math.max(...pet.bars.map((b) => b.h))} px, chart ${pet.chart?.w} of ${pet.vw} px)`)
    const dogs = pet.bars[1].h, cats = pet.bars[0].h
    ok(Math.abs(dogs - 2 * cats) <= 2, `the columns are to scale: Dog (4) twice Cat (2) (${dogs} / ${cats} px)`)
    await pr.keyboard.press(' ')
    const nps = await slide()
    ok(nps.pos === '3 / 5' && nps.head === 'Recommend' && nps.parts === 3 && /Net Promoter Score/.test(nps.text) && /Promoters \(9–10\)/.test(nps.text),
      `Space: the 0..10 scale as its NPS, a three-part bar and the groups in words (${nps.parts} parts)`)
    await pr.keyboard.press('PageDown')
    const rank = await slide()
    ok(rank.pos === '4 / 5' && rank.ranks === 2, `PageDown: the ranking, an average per option (${rank.ranks})`)
    await pr.keyboard.press('End')
    const wall = await slide()
    const hostile = await pr.evaluate(() => ({ imgs: document.querySelectorAll('[data-present] img').length, pwned: window.__pwned ?? 0 }))
    ok(wall.pos === '5 / 5' && wall.cards.length === 8 && wall.cards[wall.cards.length - 1].t.startsWith('<img src=x') && hostile.imgs === 0 && hostile.pwned === 0,
      `End: the text answers as a wall, newest first, markup shown as text (${wall.cards.length} cards)`)
    const long = wall.cards.find((c) => c.t.startsWith('Reason 1 '))
    ok(!!long && long.t.length <= 180 && long.t.endsWith('…') && long.h < 260, `a long answer is clipped on its card (${long?.t.length} characters, ${long?.h} px)`)
    await pr.keyboard.press('Home')
    ok((await slide()).pos === '1 / 5', 'Home goes back to the title')
    await pr.keyboard.press('ArrowRight')
    await pr.keyboard.press('ArrowLeft')
    const back = (await slide()).pos
    await pr.keyboard.press('PageDown')
    await pr.keyboard.press('PageUp')
    ok(back === '1 / 5' && (await slide()).pos === '1 / 5', 'Left and PageUp go back')
    await pr.evaluate(() => { document.querySelector('[data-present]').dir = 'rtl' })
    await pr.keyboard.press('ArrowLeft')
    const rtl = (await slide()).pos
    await pr.evaluate(() => { document.querySelector('[data-present]').dir = 'ltr' })
    ok(rtl === '2 / 5', `right to left, Left goes on (${rtl})`)

    // (c) live: a code pasted while presenting moves the count on screen and the columns
    const paste = (text) => pr.evaluate((t) => {
      const dt = new DataTransfer()
      dt.setData('text/plain', t)
      ;(document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    }, text)
    const pasted = await sealOne(9)
    await paste(pasted)
    await pr.waitForFunction(() => document.querySelector('[data-present] .fm-pr-count')?.dataset.n === '9', null, { timeout: 5000 }).catch(() => {})
    const after = await slide()
    const live = await pr.evaluate(() => ({ status: document.querySelector('[data-present] .fm-pr-status')?.textContent ?? '', bump: !!document.querySelector('[data-present] .fm-pr-bump'), n: Object.keys(window.bento.doc.responses).length, shown: document.querySelector('[data-present] .fm-pr-num')?.textContent }))
    ok(after.count === '9' && live.shown === '9' && live.n === 10 && /Added 1\./.test(live.status) && live.bump && after.bars[1].h > dogs - 1 && after.pos === '2 / 5',
      `a response code pasted while presenting: the count on screen goes 8 -> 9, imported once, "Added 1.", same slide (${JSON.stringify({ ...live, count: after.count, pos: after.pos })})`)
    await paste(pasted)
    await pr.waitForFunction(() => /already here/.test(document.querySelector('[data-present] .fm-pr-status')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => {})
    ok((await slide()).count === '9' && /1 already here/.test(await P.locator('.fm-pr-status').innerText()), 'the same code again counts once: "1 already here."')

    // (d) Hide answers: the question and the count stay, the chart goes
    await P.locator('[data-k="pr-hide"]').click()
    const veiled = await slide()
    const pressed = await P.locator('[data-k="pr-hide"]').getAttribute('aria-pressed')
    await P.locator('[data-k="pr-hide"]').click()
    ok(veiled.bars.length === 0 && veiled.count === '9' && /Answers are hidden/.test(veiled.text) && pressed === 'true' && (await slide()).bars.length === 3,
      `"Hide answers" hides the chart and keeps the question and its count; pressed again they come back (${pressed})`)

    // (e) Tab stays inside; Esc leaves and gives focus back to the button that opened it
    const inside = []
    for (let i = 0; i < 6; i++) { await pr.keyboard.press('Tab'); inside.push(await pr.evaluate(() => !!document.activeElement?.closest('[data-present]'))) }
    ok(inside.every(Boolean), `Tab cycles inside the presentation (${inside})`)
    const left = await leave()
    const out = await pr.evaluate(() => ({ gone: !document.querySelector('[data-present]'), focus: document.activeElement?.dataset.k, fs: !!document.fullscreenElement, cls: document.documentElement.classList.contains('fm-presenting') }))
    ok(out.gone && out.focus === 'present' && !out.fs && !out.cls && left === 'normal', `Esc leaves and focus is back on "Present results" (${JSON.stringify(out)})`)

    // (f) the Results filter applies, and test responses stay out even when Results includes them
    const opened = async () => {
      await R.locator('[data-k="present"]').click()
      const n = await pr.evaluate(() => document.querySelector('[data-present] .fm-pr-big')?.dataset.n)
      await leave()
      return n
    }
    await R.locator('.fm-res-check input').first().check()
    const withTests = { showing: await R.locator('.fm-res-showing').innerText(), shown: await opened() }
    await R.locator('.fm-res-filter select').first().selectOption({ label: 'Pet' })
    await R.locator('.fm-res-filter select').nth(1).selectOption({ label: 'Dog' })
    const dogOnly = await opened()
    await R.locator('.fm-res-filter button', { hasText: 'Clear filter' }).click()
    ok(/Showing 10 of 10/.test(withTests.showing) && withTests.shown === '9' && dogOnly === '5',
      `the Results filter applies ("Pet is Dog": ${dogOnly}); with tests included on Results the room still sees ${withTests.shown}, not 10`)

    // (g) a phone held upright: the slide and its controls fit, at touch size
    await pr.setViewportSize({ width: 390, height: 844 })
    await R.locator('[data-k="present"]').click()
    await pr.keyboard.press('ArrowRight')
    const phone = await pr.evaluate(() => {
      const o = document.querySelector('[data-present]')
      const wide = [...o.querySelectorAll('.fm-pr-slide, .fm-pr-slide *, .fm-pr-bar, .fm-pr-bar *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5 || e.getBoundingClientRect().left < -0.5).length
      const small = [...o.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().height < 44 || b.getBoundingClientRect().width < 44).length
      const bars = [...o.querySelectorAll('.fm-ch-bar')].filter((e) => e.getBoundingClientRect().height > 0).length
      const bar = o.querySelector('.fm-pr-bar').getBoundingClientRect()
      return { wide, small, bars, barIn: bar.bottom <= innerHeight + 0.5 }
    })
    await leave()
    await pr.setViewportSize({ width: 1280, height: 900 })
    ok(phone.wide === 0 && phone.small === 0 && phone.bars === 3 && phone.barIn, `at 390 x 844 the slide and its controls fit, every button at least 44 px (${JSON.stringify(phone)})`)

    // (h) codes pasted in quick succession all count, contact details stay off
    // the screen, and a new text answer comes in at the head of the wall
    await pr.evaluate(() => {
      const d = structuredClone(window.bento.doc)
      d.pages[0].items.push({ id: 'em', type: 'email', label: 'Email' })
      window.bento.loadDoc(d)
    })
    await R.locator('[data-k="present"]').click()
    await pr.keyboard.press('End')
    const before = Object.keys(await pr.evaluate(() => window.bento.doc.responses)).length
    const quick = [await sealOne(20), await sealOne(21)]
    // the extra answer: an email, sealed like any other
    const mail = encodeCode(await seal({ rid: 'pr22', at: new Date(2026, 11, 3, 10, 0).getTime(), rev: 'r', answers: { em: 'someone@example.org', why: 'Freshest reason' } }, { docId: made.docId, pub: made.pub }))
    await pr.evaluate((cs) => {
      for (const t of cs) {
        const dt = new DataTransfer()
        dt.setData('text/plain', t)
        document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
      }
    }, [...quick, mail])
    await pr.waitForFunction((n) => Object.keys(window.bento.doc.responses).length >= n + 3, before, { timeout: 8000 }).catch(() => {})
    const burst = await pr.evaluate(() => ({ n: Object.keys(window.bento.doc.responses).length, count: document.querySelector('[data-present] .fm-pr-count')?.dataset.n,
      text: document.querySelector('[data-present] .fm-pr-slide')?.innerText ?? '', head: document.querySelector('[data-present] .fm-pr-h')?.textContent }))
    ok(burst.n === before + 3 && burst.head === 'Email' && burst.count === '1',
      `three codes pasted back to back, faster than one can be opened, all count (${before} -> ${burst.n}, Email answered ${burst.count})`)
    ok(!/someone@example\.org/.test(burst.text) && /not shown to the room/.test(burst.text),
      `an email answer is counted on its slide and never shown to the room (${JSON.stringify(burst.text.slice(0, 160))})`)
    await pr.keyboard.press('ArrowLeft')
    const fresh = await pr.evaluate(() => [...document.querySelectorAll('[data-present] .fm-pr-card')].map((c) => c.textContent))
    ok(fresh[0] === 'Freshest reason' && fresh.length === 12, `the wall leads with the newest answer (${JSON.stringify(fresh.slice(0, 2))}, ${fresh.length} cards)`)
    await pr.keyboard.press('Escape')

    // (i) in a window that has never presented: Esc at once, before the
    // browser has finished going fullscreen, and the window still comes back
    const saved = await pr.evaluate(() => window.bento.serialize())
    const quickFile = join(tmp, 'present-quick.bento.html')
    writeFileSync(quickFile, saved)
    const qp = await (await newContext()).newPage()
    watch(qp, 'present, left at once')
    qp.setDefaultTimeout(5000)
    await qp.goto(pathToFileURL(quickFile).href)
    await qp.waitForFunction(() => window.bento?.doc)
    await qp.locator('[data-tab="results"]').click()
    const quickState = await windowOf(qp)
    await qp.locator('#fm-panel-results [data-k="present"]').click()
    const early = { state: await leave(qp, quickState), open: await qp.locator('[data-present]').count() }
    ok(early.open === 0 && early.state === 'normal', `left before the browser finished going full screen, the window is not stranded there (${JSON.stringify(early)})`)
    await qp.close()
    ok(outside().length === 0 && sockets.length === 0, 'presenting made no request')
    } catch (e) {
      ok(false, `present: the rows stopped at a control that is not there (${String(e?.message ?? e).split('\n')[0]})`)
    }
    await pr.close()
  }

  // ---- 19. calculations: a variable and an option score built by keyboard;
  // a personality quiz whose two outcome endings each come up; a price form
  // answered by keyboard at 390px that shows "Your total: 42"
  try {
    const co = await context.newPage()
    co.setDefaultTimeout(4000)
    watch(co, 'calculations owner')
    await co.goto(SHELL)
    await co.waitForFunction(() => window.bento?.doc)
    await co.waitForFunction(() => !!window.bento.doc.collect?.priv, null, { timeout: 5000 }).catch(() => {})
    const k = (key) => co.locator(`[data-k="${key}"]`)
    const focusedKey = () => co.evaluate(() => document.activeElement?.dataset.k ?? '')
    const lintText = () => co.locator('.fmb-lint').innerText().catch(() => '')
    ok(await co.evaluate(() => window.bento.loadDoc({
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-00000000ca1c', title: 'Which pet are you?',
      collect: { ...window.bento.doc.collect },
      pages: [{ id: 'c1', items: [
        { id: 'c-day', type: 'choice', label: 'A perfect Sunday', options: [{ id: 'c-nap', label: 'A long nap' }, { id: 'c-run', label: 'A long run' }] },
        { id: 'c-food', type: 'choice', label: 'Dinner', options: [{ id: 'c-fish', label: 'Fish' }, { id: 'c-meat', label: 'Anything' }] },
      ] }],
    })) === true, 'loadDoc takes a two-question quiz')

    ok(await co.locator('.fm-calc-open').count() === 0, 'with no calculation there is nothing to warn about')
    // a variable, by keyboard
    ok(await co.locator('[data-k$=":add:"]').count() === 0 && await co.locator('.fm-calc-adds').count() === 0, 'no "adds" rows while the form has no calculation')
    // the form's settings are the Form tab: its row in the outline
    await outlineTo(co, 'form')
    await k('form|var:add').focus()
    await co.keyboard.press('Enter')
    const vid = await co.evaluate(() => window.bento.doc.vars?.[0]?.id ?? '')
    ok(!!vid && await focusedKey() === `${vid}|label`, `Add calculation adds one and focuses its name (${vid}, focus ${await focusedKey()})`)
    await co.keyboard.press('ControlOrMeta+a')
    await co.keyboard.type('Cat points')
    ok(await co.evaluate(() => JSON.stringify(window.bento.doc.vars)) === JSON.stringify([{ id: vid, name: 'Cat points' }]), 'the name is typed in')
    ok(/No answer changes Cat points yet/.test(await lintText()), `a calculation nothing adds to is flagged (${JSON.stringify(await lintText())})`)
    ok(await co.locator('.fm-calc-token').first().textContent() === `{{var:${vid}}}`, 'its token is shown to copy into an ending')
    // what the owner is told must be what the copy does: the weights are in it, a graded quiz's points are not
    const told = await co.locator('.fm-calc-open').innerText()
    const sent = await co.evaluate((id) => {
      const d = structuredClone(window.bento.doc)
      const was = structuredClone(d)
      d.quiz = { on: true }
      Object.assign(d.pages[0].items[0], { points: 777123, correct: ['c-nap'] })
      d.pages[0].items[0].options[0].add = { [id]: 98765 }
      window.bento.loadDoc(d)
      const copy = JSON.stringify(window.bento.respondentCopy())
      window.bento.loadDoc(was)
      return { weight: copy.includes('98765'), points: copy.includes('777123'), key: copy.includes('"correct"') }
    }, vid)
    ok(/travels inside the form/.test(told) && /use points instead/.test(told) && sent.weight && !sent.points && !sent.key,
      `the owner is told that what an answer adds can be read in the copy and a graded quiz's points cannot, and so it is (${JSON.stringify(sent)})`)
    // an option score, by keyboard, in the question's Question tab
    await outlineTo(co, 'c-day')
    await inspectorTab(co, 'question')
    const addKey = `c-day|opt:c-nap:add:${vid}`
    ok(await k(addKey).count() === 1 && await k(addKey).getAttribute('aria-label') === 'A long nap adds to Cat points',
      `each option has an "adds" field named for the option and the calculation (${await k(addKey).getAttribute('aria-label')})`)
    await k(addKey).focus()
    await co.keyboard.type('1')
    await outlineTo(co, 'c-food')
    await k(`c-food|opt:c-fish:add:${vid}`).focus()
    await co.keyboard.type('1')
    const adds = await co.evaluate(() => JSON.stringify(window.bento.doc.pages[0].items.map((i) => i.options.map((o) => o.add ?? null))))
    ok(adds === JSON.stringify([[{ [vid]: 1 }, null], [{ [vid]: 1 }, null]]), `typed scores land on the options (${adds})`)
    ok(!/No answer changes/.test(await lintText()), 'and the warning goes')
    // a number past the bound keeps nothing, not the shorter number typed on the way to it
    const bigKey = `c-day|opt:c-run:add:${vid}`
    await outlineTo(co, 'c-day')
    await k(bigKey).focus()
    await co.keyboard.type('1e12')
    const big = await co.evaluate(() => JSON.stringify(window.bento.doc.pages[0].items[0].options[1].add ?? null))
    ok(big === 'null' && await k(bigKey).getAttribute('aria-invalid') === 'true' && await focusedKey() === bigKey,
      `a score too big to keep is not stored (not even "1e1" typed before it), the field says so, focus stays (${big})`)
    for (let i = 0; i < 4; i++) await co.keyboard.press('Backspace')

    // an outcome ending whose condition tests the calculation, by keyboard
    await outlineTo(co, 'form')
    await k('form|ending:add').focus()
    await co.keyboard.press('Enter')
    const eid = await co.evaluate(() => window.bento.doc.endings?.[0]?.id ?? '')
    await co.keyboard.type('You are a cat')
    await co.keyboard.press('Tab')
    await co.keyboard.type(`Cat points: {{var:${vid}}} of 2`)
    await k(`${eid}|cond:add`).focus()
    await co.keyboard.press('Enter')
    const groups = await k(`${eid}|cond:0:q`).evaluate((s) => [...s.querySelectorAll('optgroup')].map((g) => `${g.label}: ${[...g.children].map((o) => o.textContent).join()}`))
    ok(JSON.stringify(groups) === JSON.stringify(['Calculations: Cat points']), `the question list offers the calculation, marked (${JSON.stringify(groups)})`)
    await k(`${eid}|cond:0:q`).focus()
    await co.keyboard.press('End')
    ok(await focusedKey() === `${eid}|cond:0:q`, 'choosing it keeps focus on the select')
    const ops = await k(`${eid}|cond:0:op`).evaluate((s) => [...s.options].map((o) => o.textContent).join('|'))
    ok(ops === 'is|is less than|is more than', `a calculation offers is, less than, more than (${ops})`)
    await k(`${eid}|cond:0:v`).focus()
    await co.keyboard.type('1')
    const cond = await co.evaluate(() => JSON.stringify(window.bento.doc.endings[0].showIf))
    ok(cond === JSON.stringify({ all: [{ q: `var:${vid}`, op: 'gt', v: 1 }] }), `the ending shows when Cat points > 1 (${cond})`)
    await k('form|ending:add').focus()
    await co.keyboard.press('Enter')
    await co.keyboard.type('You are a dog')
    ok(await co.locator('.fmb-lint').isHidden(), `nothing to fix (${JSON.stringify(await lintText())})`)
    const quizFile = join(tmp, 'pet-quiz.bento.html')
    writeFileSync(quizFile, await co.evaluate(() => window.bento.serializeCopy()))

    // the quiz, answered twice on a phone: each outcome comes up
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })
    phone.on('request', (r) => requests.push(r.url()))
    await phone.route(/^https?:/, (r) => r.abort())
    contexts.push(phone)
    const take = async (file, picks) => {
      const p = await phone.newPage()
      p.setDefaultTimeout(4000)
      watch(p, 'calculations form')
      await p.goto(pathToFileURL(file).href)
      await p.waitForFunction(() => window.bento?.doc)
      for (const [item, label] of picks) await p.locator(`[data-item="${item}"] label`, { hasText: label }).click()
      await p.locator('[data-fill] button[type="submit"]').click()
      await p.waitForSelector('[data-response-code]', { state: 'attached', timeout: 5000 }).catch(() => {})
      const out = await p.evaluate(() => ({
        title: document.querySelector('.fm-fill-done .fm-fill-title')?.textContent ?? '',
        text: document.querySelector('[data-ending]')?.textContent ?? '',
        code: document.querySelector('[data-response-code]')?.value ?? '',
      }))
      return { p, ...out }
    }
    const cat = await take(quizFile, [['c-day', 'A long nap'], ['c-food', 'Fish']])
    ok(cat.title === 'You are a cat' && cat.text === 'Cat points: 2 of 2', `nap + fish: the cat ending, with the score filled in (${JSON.stringify({ ...cat, p: 0, code: !!cat.code })})`)
    await cat.p.close()
    const dog = await take(quizFile, [['c-day', 'A long nap'], ['c-food', 'Anything']])
    ok(dog.title === 'You are a dog', `nap + anything (1 point, not more than 1): the dog ending (${dog.title})`)
    await dog.p.close()
    const got = await co.evaluate((codes) => window.bento.importResponses(codes), [cat.code, dog.code])
    const csv = (await co.evaluate(() => window.bento.toCSV())).split(/\r?\n/).filter(Boolean)
    ok(got.added === 2 && csv[0].endsWith(',Cat points') && csv.slice(1).map((l) => l.split(',').at(-1)).sort().join() === '1,2',
      `the owner's CSV has a Cat points column with each response's score (${JSON.stringify(csv)})`)
    await co.locator('[data-tab="results"]').click()
    const stat = await co.locator('.fm-res-var').innerText().catch(() => '')
    ok(/Cat points/.test(stat) && /Mean\s*1\.5/.test(stat) && /Highest\s*2/.test(stat), `the summary has a stat block for it (${JSON.stringify(stat)})`)
    await co.locator('.fm-res-tab', { hasText: 'Responses' }).click()
    const head = await co.locator('.fm-res-table thead th').allTextContents()
    ok(head.includes('Cat points'), `the responses table has a computed column (${JSON.stringify(head)})`)

    // a price form, answered by keyboard alone: the total on the done screen
    ok(await co.evaluate(() => window.bento.loadDoc({
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-0000000c0575', title: 'Order',
      collect: { ...window.bento.doc.collect },
      vars: [{ id: 'total', name: 'Total' }],
      settings: { confirm: 'Your total: {{var:total}}' },
      pages: [{ id: 'o1', items: [
        { id: 'o-qty', type: 'number', label: 'How many tickets?', required: true, addAnswer: { total: 10 } },
        { id: 'o-park', type: 'yesno', label: 'Parking?', addYes: { total: 2 } },
      ] }],
    })) === true, 'loadDoc takes a price form')
    const priceFile = join(tmp, 'order.bento.html')
    writeFileSync(priceFile, await co.evaluate(() => window.bento.serializeCopy()))
    const fp = await phone.newPage()
    fp.setDefaultTimeout(4000)
    watch(fp, 'price form')
    await fp.goto(pathToFileURL(priceFile).href)
    await fp.waitForFunction(() => window.bento?.doc)
    await fp.locator('[data-item="o-qty"] input').focus()
    await fp.keyboard.type('4')
    await fp.keyboard.press('Tab')
    await fp.keyboard.press('Space')
    ok(await fp.locator('[data-item="o-park"] input[type="radio"]').first().isChecked(), 'Tab then Space picks Yes')
    await fp.locator('[data-item="o-qty"] input').focus()
    await fp.keyboard.press('Enter')
    await fp.waitForSelector('[data-response-code]', { state: 'attached', timeout: 5000 }).catch(() => {})
    const total = await fp.locator('.fm-fill-done .fm-fill-title').textContent().catch(() => '')
    ok(total === 'Your total: 42', `4 tickets at 10 and parking at 2: "Your total: 42" after Submit (${total})`)
    ok(await fp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll at 390px')
    await fp.close()
    await co.close()
  } catch (e) {
    ok(false, `calculations ran to the end (${e.message.split('\n')[0]})`)
  }

  // ---- 20. the keyboard shortcuts sheet ("?" outside a text field, and the More menu)
  {
    const sheetOf = (page) => page.evaluate(() => ({
      groups: [...document.querySelectorAll('.bkd-card [data-shortcuts] h3')].map((h) => h.textContent),
      keys: [...document.querySelectorAll('.bkd-card [data-shortcuts] [data-keys]')].map((k) => k.dataset.keys),
      title: document.querySelector('.bkd-card[role="dialog"] .bkd-title')?.textContent ?? '',
    }))
    const mod = process.platform === 'darwin' ? '⌘' : 'Ctrl'
    await owner.locator('[data-tab="build"]').click()
    await owner.locator('[data-tab="build"]').focus()
    await owner.keyboard.press('Shift+Slash')
    const built = await sheetOf(owner)
    ok(built.title === 'Keyboard shortcuts' && built.groups.join() === 'General,Building' && built.keys.includes(`${mod} S`) && built.keys.includes('?'),
      `"?" on the Build tab opens the shortcuts sheet: General and Building, ${mod} for this platform (${JSON.stringify(built)})`)
    await owner.keyboard.press('Escape')
    ok(await owner.evaluate(() => !document.querySelector('[data-shortcuts]') && document.activeElement?.dataset.tab === 'build'), 'Escape closes it and focus is back on the tab')
    await owner.locator('.fm-right [aria-haspopup]').click()
    const keysItem = owner.locator('[role="menuitem"]', { hasText: 'Keyboard shortcuts' })
    if (await keysItem.count()) await keysItem.click()
    else await owner.keyboard.press('Escape')
    ok((await sheetOf(owner)).groups.join() === 'General,Building', 'the More menu opens the same sheet')
    await owner.keyboard.press('Escape')

    const page = await context.newPage()
    watch(page, 'shortcuts')
    await page.goto(pathToFileURL(copyFile).href)
    await page.waitForFunction(() => window.bento?.doc)
    const field = page.locator('[data-item="q-name"] input')
    await field.focus()
    await page.keyboard.type('?')
    const typed = { value: await field.inputValue(), open: await page.locator('[data-shortcuts]').count() }
    await field.fill('')
    await page.evaluate(() => document.activeElement.blur())
    await page.keyboard.press('Shift+Slash')
    const filled = await sheetOf(page)
    ok(typed.value === '?' && typed.open === 0 && filled.groups.join() === 'General,Filling in' && !filled.keys.includes(`${mod} S`),
      `in a form copy "?" typed in a field is a question mark; outside one it lists the filling-in keys and no Save (${JSON.stringify({ typed, ...filled })})`)
    await page.close()
  }

  // ---- 21. a signature and a small file, sealed end to end
  {
    const SHOTS = process.env.FORM_SHOTS || ''
    const loaded = await owner.evaluate(() => window.bento.loadDoc({
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-00000000519a', title: 'Sign and attach',
      collect: { ...window.bento.doc.collect },
      pages: [{ id: 'p1', items: [
        { id: 's-who', type: 'text', label: 'Who' },
        { id: 's-sig', type: 'signature', label: 'Sign here', required: true },
        { id: 's-file', type: 'file', label: 'Your receipt', required: true, accept: ['.bin', 'image/png'], maxSize: 4096 },
        { id: 's-opt', type: 'file', label: 'Anything else', accept: ['.pdf'] },
      ] }],
    }))
    await owner.locator('[data-tab="build"]').click()
    ok(loaded === true && await owner.locator('[data-builder] button', { hasText: /^Signature$/ }).count() > 0
      && await owner.locator('[data-builder] button', { hasText: /^File upload$/ }).count() > 0,
    'the builder offers Signature and File upload')
    // a file question's options are in the inspector once it is selected
    await outlineTo(owner, 's-file')
    await inspectorTab(owner, 'question')
    const fileCard = owner.locator('[data-builder] .fmb-insp')
    const editor = { accept: await fileCard.locator('[data-k^="s-file|"]').evaluateAll((l) => l.map((i) => i.value)) }
    ok(editor.accept.includes('.bin, image/png') && editor.accept.includes('4'),
      `the file question's inspector shows its accepted types and its largest size in KB (${JSON.stringify(editor)})`)
    if (SHOTS) await fileCard.screenshot({ path: join(SHOTS, 'signature-builder.png') })
    // every hint the builder draws in an empty field (the file question's
    // largest size, the card's "Help text (optional)") is there to be read: at least 4.5:1 on the field, light and dark, measured
    // (the inspector holds it, once the question is selected)
    await outlineTo(owner, 's-opt')
    await inspectorTab(owner, 'question')
    const phContrast = () => owner.locator('[data-builder]').evaluate((card) => {
      const rgb = (s) => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = '#000'; c.fillStyle = s; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data] }
      const over = (top, under) => [0, 1, 2].map((i) => top[i] * (top[3] / 255) + under[i] * (1 - top[3] / 255))
      const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
      const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
      const bgOf = (el) => { for (let n = el; n; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c[3] === 255) return c.slice(0, 3) } return [255, 255, 255] }
      return [...card.querySelectorAll('input[placeholder], textarea[placeholder]')].filter((i) => !i.value && i.placeholder && i.getClientRects().length).map((i) => {
        const bg = bgOf(i)
        const ph = getComputedStyle(i, '::placeholder')
        const a = parseFloat(ph.opacity)
        const fg = rgb(ph.color)
        return Math.round(ratio(over([fg[0], fg[1], fg[2], fg[3] * (Number.isNaN(a) ? 1 : a)], bg), bg) * 100) / 100
      })
    })
    const phLight = await phContrast()
    await owner.emulateMedia({ colorScheme: 'dark' })
    await owner.waitForFunction(() => document.documentElement.dataset.theme === 'dark', null, { timeout: 3000 }).catch(() => {})
    const phDark = await phContrast()
    const darkOn = await owner.evaluate(() => document.documentElement.dataset.theme)
    await owner.emulateMedia({ colorScheme: 'light' })
    await owner.waitForFunction(() => document.documentElement.dataset.theme !== 'dark', null, { timeout: 3000 }).catch(() => {})
    ok(darkOn === 'dark' && phLight.length >= 3 && phDark.length === phLight.length && [...phLight, ...phDark].every((r) => r >= 4.5),
      `the builder's placeholders, the file question's included, read at 4.5:1 or more, light and dark (${JSON.stringify({ light: phLight, dark: phDark, theme: darkOn })})`)
    const sigFile = join(tmp, 'sign.bento.html')
    writeFileSync(sigFile, await owner.evaluate(() => window.bento.serializeCopy()))

    const page = await context.newPage()
    watch(page, 'sign and attach')
    await page.goto(pathToFileURL(sigFile).href)
    await page.waitForFunction(() => window.bento?.doc)
    await page.locator('[data-item="s-who"] input').fill('Mouse Signer')

    // a long typed name, and a wide one, is fitted into the pad: measured, not read back
    const nameIn = page.locator('[data-item="s-sig"] .fm-sig-name')
    const fit = []
    for (const nm of ['Maria Fernanda de los Angeles Gutierrez-Villanueva y Castellanos de la Torre Montenegro Saavedra', '\u5c71\u7530\u592a\u90ce\u5c71\u7530\u592a\u90ce\u5c71\u7530\u592a\u90ce\u5c71\u7530\u592a\u90ce']) {
      await nameIn.fill(nm, { timeout: 5000 }) // on a build without the pad this fails fast, red
      fit.push(await page.locator('[data-item="s-sig"]').evaluate((el) => {
        const tr = el.querySelector('svg text').getBoundingClientRect(), pr = el.querySelector('[data-sig-pad]').getBoundingClientRect()
        return { w: Math.round(tr.width), pad: Math.round(pr.width), inside: tr.left >= pr.left && tr.right <= pr.right }
      }))
    }
    ok(fit.every((f) => f.inside && f.w > f.pad * 0.5), `a long typed name and a wide (CJK) one are drawn inside the pad (${JSON.stringify(fit)})`)
    await page.locator('[data-item="s-sig"] .fm-fill-clear').click()

    // draw with the mouse: two strokes across the pad (trusted input: pointer events)
    const pad = page.locator('[data-item="s-sig"] [data-sig-pad]')
    const box = await pad.boundingBox({ timeout: 5000 })
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.6)
    await page.mouse.down()
    for (let i = 1; i <= 20; i++) await page.mouse.move(box.x + box.width * (0.1 + i * 0.035), box.y + box.height * (0.6 - Math.sin(i / 3) * 0.35))
    await page.mouse.up()
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.8, { steps: 6 })
    await page.mouse.up()
    const drawn = await pad.evaluate((el) => {
      const p = el.querySelector('path')
      const r = p.getBoundingClientRect(), pr = el.getBoundingClientRect()
      return { d: p.getAttribute('d'), w: r.width, h: r.height, padW: pr.width }
    })
    ok(/^M\d+ \d+(L\d+ \d+)+M\d+ \d+(L\d+ \d+)+$/.test(drawn.d) && drawn.w > drawn.padW * 0.5 && drawn.h > 20,
      `drawing with the mouse leaves two strokes on the pad, measured on screen (${drawn.w.toFixed(0)}x${drawn.h.toFixed(0)}px of ${drawn.padW.toFixed(0)}; ${drawn.d.length} chars)`)

    // a file: refused before it is read when it is the wrong type or too large
    const fileIn = page.locator('[data-item="s-file"] input[type="file"]')
    const errOf = () => page.locator('[data-item="s-file"] .fm-fill-err').evaluate((e) => (e.hidden ? '' : e.textContent))
    await fileIn.setInputFiles({ name: 'tool.exe', mimeType: 'application/x-msdownload', buffer: Buffer.from('MZ') })
    const wrongType = await errOf()
    await fileIn.setInputFiles({ name: 'big.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(5000, 7) })
    await page.waitForFunction(() => /too large/.test(document.querySelector('[data-item="s-file"] .fm-fill-err')?.textContent ?? ''))
    const tooBig = await errOf()
    ok(/not accepted.*\.bin, image\/png/.test(wrongType) && /too large\. Choose a file of 4 KB or less/.test(tooBig)
      && await page.locator('[data-item="s-file"] [data-file-chip]').isHidden(),
    `a wrong type and a file over the limit are refused at once and nothing is attached ("${wrongType}" / "${tooBig}")`)

    // every byte value, and a name a spreadsheet would run
    const bytes = Buffer.from(Array.from({ length: 1500 }, (_, i) => (i * 37 + 11) % 256))
    const FNAME = '=HYPERLINK("x").bin'
    await fileIn.setInputFiles({ name: FNAME, mimeType: '', buffer: bytes })
    await page.waitForSelector('[data-item="s-file"] .fm-fill-file-size')
    const chip = await page.locator('[data-item="s-file"] [data-file-chip]').innerText()
    ok(chip.includes(FNAME) && /1\.5 KB/.test(chip) && /Remove/.test(chip) && await errOf() === '',
      `a file that fits is attached: its name, its size and Remove are shown, the error is gone (${JSON.stringify(chip)})`)
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'signature-fill.png'), fullPage: true })
    // an optional file question: a refused pick is said at once, and does not stop the form being sent
    await page.locator('[data-item="s-opt"] input[type="file"]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') })
    const optErr = await page.locator('[data-item="s-opt"] .fm-fill-err').evaluate((e) => (e.hidden ? '' : e.textContent))

    await page.locator('[data-fill] button[type="submit"]').click()
    await page.waitForSelector('[data-response-code]', { state: 'attached', timeout: 5000 }).catch(() => {})
    const code = await page.evaluate(() => document.querySelector('[data-response-code]')?.value ?? '')
    ok(code.length > 2000 && /not accepted/.test(optErr), `Submit seals the signature and the file into one response code (${code.length} characters), though a file was refused for the optional question ("${optErr}")`)
    await page.close()

    const got = await owner.evaluate((c) => window.bento.importResponses([c]), code)
    const csv = (await owner.evaluate(() => window.bento.toCSV())).split(/\r?\n/).filter(Boolean)
    const row = csv.find((l) => l.includes('Mouse Signer')) ?? ''
    ok(got.added === 1 && csv[0].endsWith('Who,Sign here,Your receipt,Anything else') && row.endsWith(`Mouse Signer,signed,"'=HYPERLINK(""x"").bin",`),
      `the owner file imports it; the CSV says "signed" and the file's name, defused (${JSON.stringify(row)})`)

    await owner.locator('[data-tab="results"]').click()
    await owner.locator('.fm-res-tab').nth(1).click()
    const art = await owner.locator('[data-results] table [data-sig] svg path').first().evaluate((p) => {
      const r = p.getBoundingClientRect()
      return { d: p.getAttribute('d'), w: r.width, h: r.height, ns: p.namespaceURI }
    })
    ok(art.d === drawn.d && art.w > 60 && art.h > 8 && art.ns === 'http://www.w3.org/2000/svg',
      `the Responses table draws the same strokes as an SVG, measured on screen (${art.w.toFixed(0)}x${art.h.toFixed(0)}px)`)
    const dlBtn = owner.locator('[data-results] table button', { hasText: /^Download$/ })
    const dl = owner.waitForEvent('download')
    await dlBtn.click()
    const download = await dl
    const back = readFileSync(await download.path())
    ok(Buffer.compare(back, bytes) === 0 && download.suggestedFilename() === '=HYPERLINK(_x_).bin',
      `Download saves the file byte for byte, under a safe name (${back.length} bytes as "${download.suggestedFilename()}")`)
    if (SHOTS) await owner.screenshot({ path: join(SHOTS, 'signature-results.png'), fullPage: true })

    // a phone, and the keyboard alone: type to sign, pick, remove and pick a file, submit
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })
    contexts.push(phone)
    phone.on('request', (r) => requests.push(r.url()))
    await phone.route(/^https?:/, (r) => r.abort())
    const mob = await phone.newPage()
    watch(mob, 'sign on a phone')
    // Playwright starts catching file pickers when something first listens, and a
    // key pressed right after can get there first: a bare <input type=file> missed
    // 4 in 100. Listening from here on, the two waits below start nothing.
    mob.on('filechooser', () => {})
    await mob.goto(pathToFileURL(sigFile).href)
    await mob.waitForFunction(() => window.bento?.doc)
    const tabTo = async (pred) => {
      for (let i = 0; i < 30; i++) {
        await mob.keyboard.press('Tab')
        if (await mob.evaluate(pred)) return true
      }
      return false
    }
    const toName = await tabTo(() => document.activeElement?.classList.contains('fm-sig-name'))
    await mob.keyboard.type('Grace Keyboard')
    const typedArt = await mob.locator('[data-item="s-sig"] svg text').evaluate((e) => ({ text: e.textContent, w: e.getBoundingClientRect().width }))
    const toFile = await tabTo(() => document.activeElement?.type === 'file')
    const [chooser] = await Promise.all([mob.waitForEvent('filechooser'), mob.keyboard.press('Space')])
    await chooser.setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71, 1, 2, 3]) })
    await mob.waitForSelector('[data-item="s-file"] .fm-fill-file-size')
    const toRemove = await tabTo(() => /^Remove/.test(document.activeElement?.getAttribute('aria-label') ?? ''))
    await mob.keyboard.press('Enter')
    const removed = await mob.evaluate(() => ({ hidden: document.querySelector('[data-item="s-file"] [data-file-chip]')?.hidden, focus: document.activeElement?.type }))
    const [again] = await Promise.all([mob.waitForEvent('filechooser'), mob.keyboard.press('Space')])
    await again.setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71, 9]) })
    await mob.waitForSelector('[data-item="s-file"] .fm-fill-file-size')
    const wide = await mob.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth, pad: document.querySelector('[data-sig-pad]').getBoundingClientRect().width, pick: document.querySelector('.fm-fill-file-pick').getBoundingClientRect().height }))
    if (SHOTS) await mob.screenshot({ path: join(SHOTS, 'signature-phone.png'), fullPage: true })
    ok(toName && typedArt.text === 'Grace Keyboard' && typedArt.w > 50 && toFile && toRemove && removed.hidden === true && removed.focus === 'file'
      && wide.scroll <= wide.inner && wide.pad > 300 && wide.pick >= 44,
    `at 390px, by keyboard alone: typing a name signs (drawn ${typedArt.w.toFixed(0)}px wide), a file is picked, removed (focus back on the picker) and picked again; no sideways scroll, 44px targets (${JSON.stringify({ toName, toFile, toRemove, removed, wide })})`)
    await tabTo(() => document.activeElement?.type === 'submit')
    await mob.keyboard.press('Enter')
    await mob.waitForSelector('[data-response-code]', { state: 'attached', timeout: 5000 }).catch(() => {})
    const code2 = await mob.evaluate(() => document.querySelector('[data-response-code]')?.value ?? '')
    const got2 = await owner.evaluate((c) => window.bento.importResponses([c]), code2)
    await owner.locator('.fm-res-tab').nth(0).click()
    const summary = await owner.locator('[data-results]').innerText()
    const typedOwner = await owner.locator('[data-results] [data-sig] svg text').allTextContents()
    ok(got2.added === 1 && typedOwner.includes('Grace Keyboard') && /photo\.png/.test(summary) && /=HYPERLINK/.test(summary),
      `the owner imports it too; the summary draws the typed name and lists both files (${JSON.stringify({ got2, typedOwner })})`)

    // A file that takes a while to read (a phone, a synced folder), here 700 ms:
    // on a shared device it is never the next person's, and nobody's response
    // goes without the file they picked.
    const slowReads = (p) => p.evaluate(() => {
      const read = Blob.prototype.arrayBuffer
      File.prototype.arrayBuffer = function () { return new Promise((r) => setTimeout(r, 700)).then(() => read.call(this)) }
    })
    await owner.evaluate(() => window.bento.loadDoc({
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-00000000519b', title: 'Slow files', collect: { ...window.bento.doc.collect }, settings: { kioskReturn: 0 },
      pages: [{ id: 'p1', items: [{ id: 'w-who', type: 'text', label: 'Who' }, { id: 'w-file', type: 'file', label: 'Paper' }] }],
    }))
    const slowDoc = await owner.evaluate(() => structuredClone(window.bento.doc))
    const slowFile = join(tmp, 'slow-collector.bento.html')
    writeFileSync(slowFile, await owner.evaluate(() => window.bento.serializeCollector()))
    const sc = await (await newContext()).newPage()
    watch(sc, 'slow file on a collector')
    sc.setDefaultTimeout(5000)
    await sc.goto(pathToFileURL(slowFile).href)
    await sc.waitForFunction(() => window.bento?.doc)
    await pastStart(sc)
    await slowReads(sc)
    const pickOf = (n) => sc.locator('[data-item="w-file"] input[type="file"]').setInputFiles({ name: n, mimeType: 'application/pdf', buffer: Buffer.from(n) })
    await sc.locator('[data-item="w-who"] input').fill('Ann')
    await pickOf('ann-passport.pdf')
    const said = await sc.locator('[data-item="w-file"] [data-file-chip]').innerText()
    await sc.locator('[data-fill] button', { hasText: 'Clear and start over' }).click()
    await sc.waitForTimeout(900)
    const bobSees = await sc.locator('[data-item="w-file"]').innerText()
    await sc.locator('[data-item="w-who"] input').fill('Bob')
    await sc.locator('[data-fill] button[type="submit"]').click()
    await sc.waitForSelector('[data-next-person]:not([disabled])')
    await sc.locator('[data-next-person]').click()
    // the next one presses Submit before the read is done
    await sc.locator('[data-item="w-who"] input').fill('Cy')
    await pickOf('cy.pdf')
    await sc.locator('[data-fill] button[type="submit"]').click()
    const tooSoon = await sc.locator('[data-next-person]').count()
    await sc.waitForSelector('[data-next-person]:not([disabled])')
    await sc.locator('[data-next-person]').click()
    // a read left behind by somebody who cleared the form holds nobody up, and
    // does not let go of the next person's own hold when it ends
    await sc.evaluate(() => {
      const read = Blob.prototype.arrayBuffer
      File.prototype.arrayBuffer = function () { return new Promise((r) => setTimeout(r, Number(/\d+/.exec(this.name)?.[0] ?? 0))).then(() => read.call(this)) }
    })
    await sc.locator('[data-item="w-who"] input').fill('Eve')
    await pickOf('eve-1500.pdf')
    await sc.locator('[data-fill] button[type="submit"]').click()
    await sc.locator('[data-fill] button', { hasText: 'Clear and start over' }).click()
    await sc.locator('[data-item="w-who"] input').fill('Flo')
    const from = Date.now()
    await sc.locator('[data-fill] button[type="submit"]').click()
    await sc.waitForSelector('[data-next-person]:not([disabled])')
    const quick = Date.now() - from
    await sc.locator('[data-next-person]').click()
    // a second pick takes the place of one still being read: Submit goes with it, and does not wait for the first
    await sc.locator('[data-item="w-who"] input').fill('Gus')
    await pickOf('first-3000.pdf')
    await pickOf('second-200.pdf')
    const pressed = Date.now()
    await sc.locator('[data-fill] button[type="submit"]').click()
    const went = await sc.waitForSelector('[data-next-person]:not([disabled])').then(() => Date.now() - pressed, () => -1)
    if (went >= 0) await sc.locator('[data-next-person]').click()
    else await sc.locator('[data-fill] button', { hasText: 'Clear and start over' }).click()
    // the read belongs to the question, not to the control that was drawn when
    // it began: a file question hidden and shown again, then answered anew
    await owner.evaluate(() => window.bento.loadDoc({
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-00000000519c', title: 'Redrawn', collect: { ...window.bento.doc.collect },
      pages: [{ id: 'p1', items: [{ id: 'y', type: 'yesno', label: 'A paper?' }, { id: 'f', type: 'file', label: 'Paper', maxSize: 1000, showIf: { all: [{ q: 'y', op: 'is', v: 'yes' }] } }] }],
    }))
    const redrawn = join(tmp, 'redrawn.bento.html')
    writeFileSync(redrawn, await owner.evaluate(() => window.bento.serializeCopy()))
    const redraw = async (run) => {
      const p = await (await newContext()).newPage()
      watch(p, 'file question redrawn')
      p.setDefaultTimeout(5000)
      await p.goto(pathToFileURL(redrawn).href)
      await p.waitForFunction(() => window.bento?.doc)
      await p.evaluate(() => {
        const read = Blob.prototype.arrayBuffer
        File.prototype.arrayBuffer = function () { return /never/.test(this.name) ? new Promise(() => {}) : new Promise((r) => setTimeout(r, Number(/\d+/.exec(this.name)?.[0] ?? 0))).then(() => read.call(this)) }
      })
      const t = {
        p,
        yes: (on) => p.locator('[data-item="y"] input').nth(on ? 0 : 1).check(),
        pick: (n, size) => p.locator('[data-item="f"] input[type="file"]').setInputFiles({ name: n, mimeType: 'application/pdf', buffer: size ? Buffer.alloc(size) : Buffer.from(n) }),
        chip: () => p.locator('[data-item="f"] [data-file-chip]').innerText(),
        err: () => p.locator('[data-item="f"] .fm-fill-err').evaluate((e) => (e.hidden ? '' : e.textContent)),
        submit: () => p.locator('[data-fill] button[type="submit"]').click(),
        sent: async () => {
          const code = await p.waitForSelector('[data-response-code]', { state: 'attached', timeout: 3000 }).then((e) => e.inputValue(), () => '')
          if (!code) return '(not sent)'
          await owner.evaluate((c) => window.bento.importResponses([c]), code)
          return owner.evaluate((c) => { const all = Object.values(window.bento.doc.responses); return all[all.length - 1].answers.f?.name?.[0] ?? '(no file)' }, code)
        },
      }
      await t.yes(true)
      // a control that is not there fails its row, never the whole rig
      const out = await run(t).catch((e) => ({ stopped: String(e?.message ?? e).split('\n')[0] }))
      await p.close()
      // one response at a time, so `sent` reads its own
      await owner.evaluate(() => { const d = structuredClone(window.bento.doc); delete d.responses; window.bento.loadDoc(d) })
      return out
    }
    const swap = await redraw(async (t) => {
      await t.pick('A-900.pdf'); await t.yes(false); await t.yes(true)
      const reading = await t.chip()
      await t.pick('B-1.pdf')
      await t.p.waitForTimeout(1200)
      const screen = await t.chip()
      await t.submit()
      return { reading, screen, sent: await t.sent() }
    })
    ok(/Reading A-900\.pdf/.test(swap.reading) && /B-1\.pdf/.test(swap.screen) && swap.sent === 'B-1.pdf', `a file question redrawn during a read still shows it, and the file on the screen is the file sent (${JSON.stringify(swap)})`)
    const kept = await redraw(async (t) => {
      await t.pick('A-500.pdf'); await t.yes(false); await t.yes(true)
      await t.p.waitForSelector('[data-item="f"] .fm-fill-file-size')
      const screen = await t.chip()
      await t.p.locator('[data-item="f"] .fm-fill-file-remove').click()
      await t.submit()
      return { screen, sent: await t.sent() }
    })
    ok(/A-500\.pdf/.test(kept.screen) && kept.sent === '(no file)', `and one that came in after the redraw is on the screen and can be removed (${JSON.stringify(kept)})`)
    const second = await redraw(async (t) => {
      await t.pick('wrong-600.pdf'); await t.submit(); await t.pick('right.pdf', 5000)
      await t.p.waitForTimeout(900)
      return { done: await t.p.locator('[data-response-code]').count(), chip: await t.chip(), err: await t.err() }
    })
    ok(second.done === 0 && /too large/.test(second.err) && /wrong-600\.pdf/.test(second.chip), `a replacement that is refused stops the Submit that was waiting, and the refusal stays on the screen (${JSON.stringify(second)})`)
    const stuck = await redraw(async (t) => {
      await t.pick('never.pdf'); await t.submit()
      const langOff = await t.p.locator('.fm-lang').isDisabled()
      await t.p.locator('[data-item="f"] .fm-fill-file-remove').click()
      const langOn = !(await t.p.locator('.fm-lang').isDisabled())
      const waited = await t.p.locator('[data-response-code]').count()
      await t.submit()
      return { langOff, langOn, waited, sent: await t.sent() }
    })
    ok(stuck.langOff && stuck.langOn && stuck.waited === 0 && stuck.sent === '(no file)', `a read that never ends can be given up with Remove; the language picker, which would redraw the form, is off until then (${JSON.stringify(stuck)})`)
    const hid = await redraw(async (t) => {
      await t.p.evaluate(() => { File.prototype.arrayBuffer = () => new Promise((_, no) => setTimeout(() => no(new Error('gone')), 400)) })
      await t.pick('x.pdf'); await t.yes(false); await t.submit()
      return t.sent()
    })
    ok(hid === '(no file)', `a failed read on a question no longer asked holds nothing up (${hid})`)
    await owner.evaluate((d) => window.bento.loadDoc(d), slowDoc)

    // and a file that cannot be read stops the Submit that waited for it
    await sc.locator('[data-item="w-who"] input').fill('Dee')
    await sc.evaluate(() => { File.prototype.arrayBuffer = () => new Promise((_, no) => setTimeout(() => no(new Error('gone')), 300)) })
    await pickOf('dee.pdf')
    await sc.locator('[data-fill] button[type="submit"]').click()
    await sc.waitForFunction(() => document.querySelector('[data-item="w-file"] .fm-fill-err')?.hidden === false).catch(() => {})
    await sc.waitForTimeout(100)
    const dee = await sc.evaluate(() => ({ done: !!document.querySelector('[data-next-person]'), err: document.querySelector('[data-item="w-file"] .fm-fill-err')?.textContent ?? '' }))
    const slowAll = await sc.evaluate(() => window.bento.serialize())
    await sc.close()
    await owner.evaluate((x) => window.bento.importResponses([x]), slowAll)
    const who = await owner.evaluate(() => Object.fromEntries(Object.values(window.bento.doc.responses).filter((r) => r.answers['w-who']).map((r) => [r.answers['w-who'], r.answers['w-file']?.name ?? null])))
    ok(who.Bob === null && !/ann-passport/.test(bobSees) && /Reading ann-passport\.pdf/.test(said),
      `a file still being read when the form is cleared never reaches the next person's response (${JSON.stringify({ said, who })})`)
    ok(who.Cy?.[0] === 'cy.pdf' && tooSoon === 0, `Submit pressed while a file is being read waits for it (${JSON.stringify({ who, tooSoon })})`)
    ok(quick < 1000 && 'Flo' in who && who.Flo === null, `a read left over from a cleared form does not hold the next person's Submit (${quick} ms)`)
    ok(went >= 0 && went < 2000 && who.Gus?.[0] === 'second-200.pdf', `a file picked over one still being read is the one sent, without waiting for the first (${went} ms, ${JSON.stringify(who.Gus ?? null)})`)
    ok(!dee.done && !!dee.err && !('Dee' in who), `a file that cannot be read says so and holds the Submit that was waiting (${JSON.stringify(dee)})`)
  }

  // ---- 22. answer recall, hidden fields and a prefilled link
  {
    // Bounded, and a row when a control is missing: on a build without this
    // feature the default 30 s wait would outlast the red-on-base run.
    owner.setDefaultTimeout(5000)
    try {
    const MARKUP = '<img src=x onerror="window.__pwned=1">Ada'
    const loaded = await owner.evaluate(() => window.bento.loadDoc({
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-0000000eca11', title: 'Recall',
      collect: { ...window.bento.doc.collect },
      settings: { confirm: 'Thank you, {{r-name}}.' },
      pages: [
        { id: 'rp1', items: [
          { id: 'r-name', type: 'text', label: 'Your name', required: true },
          { id: 'r-src', type: 'hidden', label: '', param: 'src' },
          { id: 'r-city', type: 'text', label: 'Nice to meet you, {{r-name}}. Your city?' },
          { id: 'r-size', type: 'choice', label: 'Size', options: [{ id: 's', label: 'Small' }, { id: 'l', label: 'Large' }] },
        ] },
        { id: 'rp2', items: [
          { id: 'r-note', type: 'note', label: 'Hello {{r-name}} from {{r-src}}, you chose {{r-size}}. Later: {{r-last}}.' },
          { id: 'r-last', type: 'text', label: 'Anything else?' },
        ] },
      ],
    }))
    ok(loaded === true, 'loadDoc takes a form with a hidden field and recall tokens')
    const recallFile = join(tmp, 'recall.bento.html')
    writeFileSync(recallFile, await owner.evaluate(() => window.bento.serializeCopy()))
    const recallUrl = pathToFileURL(recallFile).href

    const page = await context.newPage()
    watch(page, 'recall')
    page.setDefaultTimeout(5000)
    await page.goto(`${recallUrl}#src=news%26letter&r-name=Grace&r-size=Large&nothing=1`)
    await page.waitForFunction(() => window.bento?.doc)
    const q = (id) => page.locator(`[data-item="${id}"]`)
    const first = await page.evaluate(() => ({
      name: document.querySelector('[data-item="r-name"] input')?.value,
      large: document.querySelectorAll('[data-item="r-size"] input:checked').length,
      hidden: document.querySelectorAll('[data-item="r-src"]').length,
      city: document.querySelector('[data-item="r-city"] .fm-fill-label')?.textContent,
      text: document.querySelector('[data-fill]')?.textContent ?? '',
    }))
    ok(first.name === 'Grace' && first.large === 1 && first.city === 'Nice to meet you, Grace. Your city?',
      `a link ending fills a text question, a choice by its label, and the label recalling it (${JSON.stringify(first)})`)
    ok(first.hidden === 0 && !first.text.includes('news') && !first.text.includes('src'), 'a hidden field puts nothing on the page, not even its name')

    // same page: the recalled words follow every keystroke; the field typed in is never rebuilt
    const field = q('r-name').locator('input')
    await field.evaluate((el) => { el.dataset.same = '1' })
    await field.fill(MARKUP)
    const live = await page.evaluate(() => ({
      city: document.querySelector('[data-item="r-city"] .fm-fill-label')?.textContent ?? '',
      imgs: document.querySelectorAll('[data-fill] img').length,
      same: document.querySelector('[data-item="r-name"] input')?.dataset.same,
      pwned: window.__pwned,
    }))
    ok(live.city.startsWith(`Nice to meet you, ${MARKUP}.`) && live.imgs === 0 && live.same === '1' && live.pwned === undefined,
      `markup typed into an answer is recalled as text, live, into the next label, and the field typed in stays the same node (${JSON.stringify(live)})`)

    await page.locator('[data-fill] button', { hasText: /^Next$/ }).click()
    const note = await q('r-note').textContent()
    ok(note === `Hello ${MARKUP} from news&letter, you chose Large. Later: ___.`,
      `on the next page a text block recalls the text answer, the hidden field and the option label; a later question reads as a blank (${note})`)
    ok(await page.evaluate(() => document.querySelectorAll('[data-fill] img').length === 0 && window.__pwned === undefined), 'and still no markup ran')

    await page.locator('[data-fill] button[type="submit"]').click()
    await page.waitForSelector('[data-response-code]', { state: 'attached', timeout: 5000 }).catch(() => {})
    const done = await page.evaluate(() => ({ head: document.querySelector('.fm-fill-done .fm-fill-title')?.textContent, code: document.querySelector('[data-response-code]')?.value ?? '' }))
    ok(done.head === `Thank you, ${MARKUP}.`, `the confirmation message recalls the answer as text (${done.head})`)
    await page.close()
    const got = await owner.evaluate((c) => window.bento.importResponses([c]), done.code)
    const csv = (await owner.evaluate(() => window.bento.toCSV())).split(/\r?\n/).filter(Boolean)
    const row = csv.find((l) => l.includes('news&letter')) ?? ''
    ok(got.added === 1 && /,Your name,src,/.test(csv[0]) && row.includes('news&letter') && row.includes('Large'),
      `the hidden field's value is sealed with the answers and the owner's CSV has it under its name (${csv[0]} / ${row})`)
    await owner.locator('[data-tab="results"]').click()
    const res = await owner.locator('[data-results]').innerText()
    ok(/Hidden field: src/.test(res) && /news&letter/.test(res) && /Nice to meet you, \[Q1\]\. Your city\?/.test(res),
      'Results show the hidden field by its name and a recall token as the question it names')

    // a draft the respondent typed wins over the link; a hidden field is the link's alone
    const again = await context.newPage()
    watch(again, 'recall draft')
    again.setDefaultTimeout(5000)
    await again.goto(recallUrl)
    await again.waitForFunction(() => window.bento?.doc)
    await again.locator('[data-item="r-name"] input').fill('Typed By Hand')
    await again.waitForTimeout(600)
    await again.goto(`${recallUrl}#r-name=From%20Link&src=second`)
    await again.reload()
    await again.waitForFunction(() => window.bento?.doc)
    ok(await again.locator('[data-item="r-name"] input').inputValue() === 'Typed By Hand', 'a draft already typed wins over the link ending')
    await again.close()

    // the builder at phone width, by keyboard: "Insert answer…" puts a token at
    // the caret. The label is edited on the question's card; "Insert answer…"
    // is in the inspector's Question tab (a drawer at this width).
    await owner.setViewportSize({ width: 390, height: 844 })
    await owner.locator('[data-tab="build"]').click()
    await owner.waitForFunction(() => document.querySelector('.fmb .bkp-end')?.classList.contains('bkp-drawer'), null, { timeout: 5000 }).catch(() => {})
    const hit = owner.locator('[data-item="r-last"] .fmb-card-hit')
    if (await hit.count()) { await hit.focus(); await owner.keyboard.press('Enter') }
    const label = owner.locator('[data-item="r-last"] textarea').first()
    await label.focus()
    await owner.keyboard.press('End')
    await owner.keyboard.type(' ')
    const props = owner.locator('.bkp-end .bkp-toggle')
    if (await props.getAttribute('aria-expanded') === 'false') { await props.focus(); await owner.keyboard.press('Enter') }
    await inspectorTab(owner, 'question')
    const trigger = owner.locator('.fmb-insp .fm-recall-btn').first()
    let reached = false
    for (let i = 0; i < 30 && !reached; i++) {
      reached = await trigger.evaluate((b) => b === document.activeElement).catch(() => false)
      if (!reached) await owner.keyboard.press('Tab')
    }
    ok(reached, 'from the inspector\'s Question tab, Tab reaches "Insert answer…" for the label')
    await owner.keyboard.press('ArrowDown')
    const offered = await owner.locator('.fmb-insp .bkm-open .bkm-item').allInnerTexts()
    ok(offered.length === 4 && /^1\. Your name$/.test(offered[0]) && offered.some((x) => /src/.test(x)) && !offered.some((x) => /Hello/.test(x)),
      `it offers the earlier questions and hidden field, not text blocks (${JSON.stringify(offered)})`)
    await owner.keyboard.press('Enter')
    const after = await owner.evaluate(() => {
      const it = window.bento.doc.pages[1].items.find((i) => i.id === 'r-last')
      const ta = document.querySelector('[data-item="r-last"] textarea')
      return { label: it.label, focus: document.activeElement === ta, caret: ta?.selectionStart, hint: document.querySelector('.fmb-insp .fm-recall-hint')?.textContent, wide: document.documentElement.scrollWidth <= window.innerWidth }
    })
    ok(after.label === 'Anything else? {{r-name}}' && after.focus && after.caret === after.label.length && after.hint === 'Respondents see: Anything else? [Q1: Your name]' && after.wide,
      `Enter inserts the token at the caret, focus goes back to the field, and the line under it reads the token at 390px with no sideways scroll (${JSON.stringify(after)})`)
    const lints = await owner.locator('.fmb-lint').textContent()
    ok(/recalls an answer that is not given until later/.test(lints), `the text block recalling a later question is listed to fix (${lints})`)

    // the form's own settings: Esc on the canvas, outside a field, selects the form
    await owner.locator('.fmb-card-hit').first().focus()
    await owner.keyboard.press('Escape')
    // "Prefilled link…": choose values, read the link ending
    await owner.locator('[data-k="form|prefill"]').click()
    const dlg = owner.locator('.bkd-card')
    await dlg.getByLabel('Hidden field: src').fill('mail out')
    await dlg.getByLabel('Size').selectOption({ label: 'Small' })
    const frag = await dlg.locator('.fm-prefill-out').inputValue()
    const outDir = await dlg.locator('.fm-prefill-out').evaluate((e) => {
      // under a right-to-left page, as an Arabic or Hebrew owner has it
      const html = document.documentElement
      const was = html.getAttribute('dir')
      html.setAttribute('dir', 'rtl')
      const dir = getComputedStyle(e).direction
      if (was === null) html.removeAttribute('dir')
      else html.setAttribute('dir', was)
      return dir
    })
    ok(frag === '#src=mail%20out&r-size=s' && outDir === 'ltr', `the dialog writes the link ending, choices by option id, left to right in any language (${frag}, ${outDir})`)
    await owner.keyboard.press('Escape')
    await owner.setViewportSize({ width: 1280, height: 900 })

    // COLLECTOR RULE: the next person gets the link's values afresh, never the last person's edits
    const colFile = join(tmp, 'recall-collector.bento.html')
    writeFileSync(colFile, await owner.evaluate(() => window.bento.serializeCollector()))
    const col = await context.newPage()
    watch(col, 'recall collector')
    col.setDefaultTimeout(5000)
    await col.goto(`${pathToFileURL(colFile).href}#r-name=Guest&src=kiosk`)
    await col.waitForFunction(() => window.bento?.mode === 'collector')
    await pastStart(col)
    ok(await col.locator('[data-item="r-name"] input').inputValue() === 'Guest', 'a collector opened with a link ending fills it in')
    await col.locator('[data-item="r-name"] input').fill('Alice First')
    await col.locator('[data-fill] button', { hasText: /^Next$/ }).click()
    await col.locator('[data-fill] button[type="submit"]').click()
    await col.waitForSelector('.fm-fill-done[data-phase="kept"]', { timeout: 5000 })
    // the screen now waits for the next person: the confirmation recalls nothing of this one
    const kept = await col.evaluate(() => ({ head: document.querySelector('.fm-fill-done .fm-fill-title')?.textContent, alice: document.body.innerText.includes('Alice') }))
    ok(kept.head === 'Thank you, ___.' && !kept.alice, `a collector's confirmation recalls no answer for the next person to read (${JSON.stringify(kept)})`)
    await col.locator('[data-next-person]').click()
    const next = await col.evaluate(() => ({ name: document.querySelector('[data-item="r-name"] input')?.value, city: document.querySelector('[data-item="r-city"] .fm-fill-label')?.textContent, page: document.documentElement.outerHTML.includes('Alice') }))
    ok(next.name === 'Guest' && next.city === 'Nice to meet you, Guest. Your city?' && !next.page,
      `the next person starts from the link again: its value back, nothing recalled from the last person (${JSON.stringify(next)})`)
    await col.locator('[data-fill] button', { hasText: /^Next$/ }).click()
    await col.locator('[data-fill] button[type="submit"]').click()
    await col.waitForSelector('.fm-fill-done[data-phase="kept"]', { timeout: 5000 })
    const whole = await col.evaluate(() => window.bento.serialize())
    await col.close()
    const colGot = await owner.evaluate((t) => window.bento.importResponses([t]), whole)
    const rs = await owner.evaluate(() => Object.values(window.bento.doc.responses).filter((r) => r.answers['r-src'] === 'kiosk').map((r) => r.answers['r-name']).sort())
    ok(colGot.added === 2 && JSON.stringify(rs) === '["Alice First","Guest"]', `both people's responses carry the hidden field from the link (${JSON.stringify(rs)})`)
    } catch (e) {
      ok(false, `recall: the rows stopped at a control that is not there (${String(e?.message ?? e).split('\n')[0]})`)
    }
    owner.setDefaultTimeout(30000)
  }

  // ---- 23. a form in several content languages
  {
    const SHOTS = process.env.FORM_SHOTS || ''
    const ML = {
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-0000000011a6', title: 'Team lunch',
      description: 'Tell us what you like.',
      languages: ['en', 'de'],
      tr: { de: { title: 'Teamessen', description: 'Sagen Sie uns, was Sie mögen.' } },
      pages: [{ id: 'p1', items: [
        { id: 'q-col', type: 'choice', label: 'Favourite colour', required: true,
          options: [{ id: 'red', label: 'Red' }, { id: 'blue', label: 'Blue' }],
          tr: { de: { label: 'Lieblingsfarbe', options: { red: 'Rot', blue: 'Blau' } } } },
        { id: 'q-why', type: 'text', label: 'Why?', tr: { de: {} } },
      ] }],
    }
    const loaded = await owner.evaluate((d) => window.bento.loadDoc({ ...d, collect: { ...window.bento.doc.collect } }), ML)
    ok(loaded === true, 'the owner file takes a form in English and German')
    const mlFile = join(tmp, 'team-lunch.bento.html')
    writeFileSync(mlFile, await owner.evaluate(() => window.bento.serializeCopy()))
    const mlUrl = pathToFileURL(mlFile).href
    const seen = (page) => page.evaluate(() => ({
      title: document.querySelector('.fm-fill-title')?.textContent ?? '',
      label: document.querySelector('[data-item="q-col"] .fm-fill-label')?.textContent ?? '',
      opts: [...document.querySelectorAll('[data-item="q-col"] .fm-fill-opt')].map((l) => l.textContent.trim()).join('|'),
      why: document.querySelector('[data-item="q-why"] .fm-fill-label')?.textContent ?? '',
      picker: [...document.querySelectorAll('.fm-lang option')].map((o) => `${o.value}=${o.textContent}${o.selected ? '*' : ''}`).join('|'),
      submit: document.querySelector('[data-fill] button[type="submit"]')?.textContent ?? '',
      lang: document.documentElement.lang,
    }))
    // by position, not by its words: on a build without content languages the
    // words differ, and the rows above, not a stuck click, should say so
    const submitCode = async (page, nth) => {
      await page.locator('[data-item="q-col"] .fm-fill-opt').nth(nth).click({ timeout: 3000 }).catch(() => {})
      await page.locator('[data-fill] button[type="submit"]').click()
      await page.waitForSelector('[data-response-code]', { state: 'attached', timeout: 5000 }).catch(() => {})
      return page.evaluate(() => document.querySelector('[data-response-code]')?.value ?? '')
    }

    // a German browser, no language ever chosen
    const deCtx = await newContext('', { locale: 'de-DE' })
    const deP = await openIn(deCtx, mlUrl, 'multilingual (de browser)')
    const de1 = await seen(deP)
    ok(de1.title === 'Teamessen' && de1.label.startsWith('Lieblingsfarbe') && de1.opts === 'Rot|Blau' && de1.why.startsWith('Why?'),
      `a German browser sees the German title, question and options, and an untranslated question falls back to English (${JSON.stringify(de1)})`)
    ok(de1.picker === 'en=English|de=Deutsch*' && de1.lang === 'de' && de1.submit === 'Absenden',
      `the header lists the form's languages, each in itself, German chosen, and the chrome is German (${JSON.stringify(de1)})`)
    // switch to English in the header: the questions AND the chrome follow
    await deP.locator('.fm-lang').selectOption('en')
    const en1 = await seen(deP)
    ok(en1.title === 'Team lunch' && en1.label.startsWith('Favourite colour') && en1.opts === 'Red|Blue' && en1.submit === 'Submit' && en1.lang === 'en' && en1.picker.endsWith('de=Deutsch'),
      `choosing English in the header switches the content and the chrome (${JSON.stringify(en1)})`)
    // the choice is remembered for this form in this browser
    await deP.reload()
    await deP.waitForFunction(() => window.bento?.doc)
    ok((await seen(deP)).label.startsWith('Favourite colour'), 'and is still English after a reload')
    // keyboard only: the picker is reached and changed with the keys
    await deP.locator('.fm-lang').focus()
    await deP.keyboard.press('ArrowDown')
    await deP.waitForFunction(() => document.querySelector('[data-item="q-col"] .fm-fill-label')?.textContent?.startsWith('Lieblingsfarbe'), null, { timeout: 3000 }).catch(() => {})
    const kb = await seen(deP)
    ok(kb.label.startsWith('Lieblingsfarbe') && await deP.evaluate(() => document.activeElement?.classList.contains('fm-lang')), `the language is changed from the keyboard, and focus stays on the picker (${kb.label})`)
    const deCode = await submitCode(deP, 1)

    // an English reader answers too
    const enCtx = await newContext('', { locale: 'en-GB' })
    const enP = await openIn(enCtx, mlUrl, 'multilingual (en browser)')
    ok((await seen(enP)).label.startsWith('Favourite colour'), 'an English browser sees the base text')
    const enCode = await submitCode(enP, 1)
    ok(deCode.length > 40 && enCode.length > 40, 'both readers get a response code')
    const got = await owner.evaluate((c) => window.bento.importResponses(c), [deCode, enCode])
    const csv = (await owner.evaluate(() => window.bento.toCSV())).split(/\r?\n/).filter(Boolean)
    ok(got.added === 2 && got.rejected === 0, `the owner imports the German and the English response (${JSON.stringify(got)})`)
    ok(csv[0].startsWith('response,submitted,revision,language,Favourite colour,') && csv.slice(1).map((l) => l.split(',').slice(3, 5).join(':')).filter((x) => x !== ':').sort().join(' ') === 'de:Blue en:Blue',
      `they merge by id: one column, the English label, and a language column, blank for the responses that came before (${JSON.stringify(csv)})`)
    await owner.locator('[data-tab="results"]').click()
    await owner.waitForSelector('.fm-res-langs', { timeout: 2000 }).catch(() => {})
    const summary = await owner.evaluate(() => ({
      langs: document.querySelector('.fm-res-langs')?.textContent ?? '',
      text: document.querySelector('[data-results]')?.textContent ?? '',
    }))
    ok(/German: 1/.test(summary.langs) && /English: 1/.test(summary.langs), `the summary says which languages the answers came in (${summary.langs})`)

    // a collector on one device: one person's language is not the next
    // person's, and the choice is not remembered in the browser either
    const mlColFile = join(tmp, 'team-lunch-collector.bento.html')
    writeFileSync(mlColFile, await owner.evaluate(() => window.bento.serializeCollector()))
    const cp = await openIn(await newContext('', { locale: 'de-DE' }), pathToFileURL(mlColFile).href, 'multilingual collector (de)')
    const colFirst = await cp.locator('.fm-lang').inputValue()
    await cp.locator('.fm-lang').selectOption('en')
    await cp.locator('[data-item="q-why"] textarea, [data-item="q-why"] input').first().fill('Bo was here')
    await submitCode(cp, 0)
    await cp.waitForSelector('[data-next-person]', { timeout: 6000 }).catch(() => {})
    await cp.waitForFunction(() => !document.querySelector('[data-next-person]')?.disabled, null, { timeout: 6000 }).catch(() => {})
    await cp.locator('[data-next-person]').click({ timeout: 3000 }).catch(() => {})
    await cp.waitForFunction(() => !!document.querySelector('[data-item="q-why"]'), null, { timeout: 4000 }).catch(() => {})
    const colNext = await cp.evaluate(() => ({
      lang: document.querySelector('.fm-lang')?.value ?? '',
      label: document.querySelector('[data-item="q-col"] .fm-fill-label')?.textContent ?? '',
      submit: document.querySelector('[data-fill] button[type="submit"]')?.textContent ?? '',
      why: document.querySelector('[data-item="q-why"] textarea, [data-item="q-why"] input')?.value ?? null,
      sealed: window.bento.doc.sealed?.length ?? 0,
    }))
    ok(colFirst === 'de' && colNext.lang === 'de' && colNext.label.startsWith('Lieblingsfarbe') && colNext.submit === 'Absenden' && colNext.why === '' && colNext.sealed === 1,
      `a collector's Next person starts in the language it opened in, chrome too, blank (${JSON.stringify({ colFirst, ...colNext })})`)
    await cp.locator('.fm-lang').selectOption('en')
    await cp.reload()
    await cp.waitForFunction(() => window.bento?.doc)
    ok(await cp.locator('.fm-lang').inputValue() === 'de', 'and a collector does not remember one person\'s language: reopened, it is German again')
    await cp.close()

    // the Translate view, by keyboard alone
    await owner.locator('[data-tab="build"]').click()
    const trigger = owner.locator('.fm-right [aria-haspopup="menu"]')
    await trigger.focus()
    await owner.keyboard.press('Enter')
    let found = false
    for (let i = 0; i < 30 && !found; i++) {
      await owner.keyboard.press('ArrowDown')
      found = await owner.evaluate(() => (document.activeElement?.textContent ?? '').startsWith('Translate…'))
    }
    await owner.keyboard.press('Enter')
    await owner.waitForSelector('.fm-tr-card', { timeout: 3000 }).catch(() => {})
    const opened = await owner.evaluate(() => ({
      open: !!document.querySelector('.fm-tr-card[role="dialog"]'),
      into: document.querySelector('[data-k="into"]')?.value ?? '',
      progress: document.querySelector('.fm-tr-progress')?.textContent ?? '',
      rows: document.querySelectorAll('.fm-tr-grid [role="listitem"]').length,
      dirs: [...document.querySelectorAll('.fm-tr-input')].every((i) => i.dir === 'auto' && i.lang === 'de'),
    }))
    ok(found && opened.open && opened.into === 'de' && opened.progress === '5 of 6 translated' && opened.rows === 6 && opened.dirs,
      `Translate… opens from the menu by keyboard: German, 5 of 6 strings translated, every string a row, inputs lang=de dir=auto (${JSON.stringify(opened)})`)
    // focus starts on the one string still to translate; Tab goes round the
    // view (a focus trap) and comes back to it
    const startsOn = await owner.evaluate(() => document.activeElement?.dataset?.k ?? '')
    let tabs = 0
    let reached = false
    for (; tabs < 40 && !reached; tabs++) {
      await owner.keyboard.press('Tab')
      reached = await owner.evaluate(() => document.activeElement?.dataset?.k === 'item:q-why:label')
    }
    ok(startsOn === 'item:q-why:label' && reached && tabs > 5, `the view opens on the first untranslated string, and Tab walks every control and comes back to it (${startsOn}, ${tabs} tabs)`)
    await owner.keyboard.type('Warum?')
    const typed = await owner.evaluate(() => ({
      tr: window.bento.doc.pages[0].items[1].tr?.de?.label,
      progress: document.querySelector('.fm-tr-progress')?.textContent ?? '',
      todo: document.querySelectorAll('.fm-tr-todo').length,
    }))
    ok(reached && typed.tr === 'Warum?' && typed.progress === '6 of 6 translated' && typed.todo === 0,
      `a label is translated by Tab and typing: the document holds it and the progress counts it (${JSON.stringify(typed)})`)
    await owner.keyboard.press('Escape')
    ok(await owner.locator('.fm-tr-card').count() === 0, 'Escape closes the view')
    // the translation reaches the next form copy
    writeFileSync(mlFile, await owner.evaluate(() => window.bento.serializeCopy()))
    const deP2 = await openIn(await newContext('', { locale: 'de-DE' }), mlUrl, 'multilingual again (de)')
    ok((await seen(deP2)).why.startsWith('Warum?'), 'and the next form copy shows it to a German reader')

    // a phone: the view is one column and nothing scrolls sideways
    const phone = await newContext('en', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true })
    const po = await openIn(phone, SHELL, 'owner (phone)')
    await po.waitForFunction(() => !!window.bento.doc.collect?.priv, null, { timeout: 5000 }).catch(() => {})
    await po.evaluate((d) => window.bento.loadDoc({ ...d, collect: { ...window.bento.doc.collect } }), ML)
    await po.locator('.fm-right [aria-haspopup="menu"]').click()
    await po.locator('.bkm-item', { hasText: 'Translate…' }).click({ timeout: 3000 }).catch(() => {})
    await po.waitForSelector('.fm-tr-card', { timeout: 3000 }).catch(() => {})
    const geo = await po.evaluate(() => {
      const card = document.querySelector('.fm-tr-card')
      const row = [...document.querySelectorAll('.fm-tr-grid [role="listitem"]')][1]
      if (!card || !row) return { open: false }
      const src = row.querySelector('.fm-tr-src').getBoundingClientRect()
      const inp = row.querySelector('.fm-tr-input').getBoundingClientRect()
      return {
        cardW: card.getBoundingClientRect().width, sideways: card.scrollWidth - card.clientWidth, page: document.documentElement.scrollWidth,
        stacked: inp.top >= src.bottom - 1, inputH: inp.height, inputW: inp.width,
      }
    })
    ok(geo.cardW <= 390 && geo.sideways <= 0 && geo.page <= 390 && geo.stacked && geo.inputH >= 44 && geo.inputW > 300,
      `at 390x844 the Translate view is one column, inputs full width and 44px tall, no sideways scroll (${JSON.stringify(geo)})`)
    if (SHOTS) await po.screenshot({ path: join(SHOTS, 'languages-translate-phone.png') })
    const pf = await openIn(await newContext('', { locale: 'de-DE', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }), mlUrl, 'multilingual (phone)')
    const pfGeo = await pf.evaluate(() => ({ page: document.documentElement.scrollWidth, lang: document.querySelector('.fm-lang').getBoundingClientRect().height }))
    ok(pfGeo.page <= 390, `the form copy with its language picker fits a phone (${JSON.stringify(pfGeo)})`)
    // the form says which language its words are in, so a screen reader
    // reads them in it; and an Arabic form runs right to left even though
    // bento/form has no Arabic catalog: measured, the radio sits at the right
    const AR = { ...ML, docId: '00000000-0000-4000-8000-0000000011a7', languages: ['en', 'ar'], tr: { ar: { title: 'غداء الفريق' } },
      pages: [{ id: 'p1', items: [{ ...ML.pages[0].items[0], tr: { ar: { label: 'اللون المفضل', options: { red: 'أحمر', blue: 'أزرق' } } } }] }] }
    await po.evaluate((d) => window.bento.loadDoc({ ...d, collect: { ...window.bento.doc.collect } }), AR)
    const arFile = join(tmp, 'team-lunch-ar.bento.html')
    writeFileSync(arFile, await po.evaluate(() => window.bento.serializeCopy()))
    const ar = await openIn(await newContext('', { locale: 'ar', viewport: { width: 390, height: 844 } }), pathToFileURL(arFile).href, 'multilingual (ar phone)')
    const arGeo = await ar.evaluate(() => {
      const main = document.querySelector('.fm-fillmain')
      const radio = document.querySelector('[data-item="q-col"] input[type="radio"]')?.getBoundingClientRect()
      const text = document.querySelector('[data-item="q-col"] .fm-fill-opt')?.getBoundingClientRect()
      return { lang: main?.lang, dir: main?.dir, radioX: radio ? Math.round(radio.left + radio.width / 2) : -1, textX: text ? Math.round(text.left) : -1, page: document.documentElement.scrollWidth,
        opt: document.querySelector('[data-item="q-col"] .fm-fill-opt')?.textContent?.trim() ?? '' }
    })
    await ar.locator('.fm-lang').selectOption('en')
    const arEn = await ar.evaluate(() => {
      const main = document.querySelector('.fm-fillmain')
      const radio = document.querySelector('[data-item="q-col"] input[type="radio"]')?.getBoundingClientRect()
      return { lang: main?.lang, dir: main?.dir, radioX: radio ? Math.round(radio.left + radio.width / 2) : -1 }
    })
    ok((await seen(pf)).label.startsWith('Lieblingsfarbe') && await pf.evaluate(() => document.querySelector('.fm-fillmain')?.lang) === 'de'
      && arGeo.lang === 'ar' && arGeo.dir === 'rtl' && arGeo.opt === 'أحمر' && arGeo.radioX > 195 && arGeo.page <= 390
      && arEn.lang === 'en' && arEn.dir === 'ltr' && arEn.radioX < 195,
    `the form is marked with its content language; Arabic lays out right to left (radio at the right) and English back left to right (${JSON.stringify({ arGeo, arEn })})`)
    if (SHOTS) {
      await ar.locator('.fm-lang').selectOption('ar')
      await ar.screenshot({ path: join(SHOTS, 'languages-fill-ar-phone.png') })
    }
    if (SHOTS && geo.cardW) {
      await pf.screenshot({ path: join(SHOTS, 'languages-fill-phone.png') })
      await owner.locator('.fm-right [aria-haspopup="menu"]').click()
      await owner.locator('.bkm-item', { hasText: 'Translate…' }).click()
      await owner.waitForSelector('.fm-tr-card')
      await owner.screenshot({ path: join(SHOTS, 'languages-translate-desktop.png') })
      await owner.keyboard.press('Escape')
    }
  }

  // ---- 24. version history: kept as the author edits, restored by keyboard,
  // and the responses never roll back
  {
    const hc = await newContext()
    // no save picker in a headless browser: a save is a download
    await hc.addInitScript(() => { delete window.showSaveFilePicker })
    const hp = await hc.newPage()
    watch(hp, 'history owner')
    await hp.goto(SHELL)
    await hp.waitForFunction(() => window.bento?.doc)
    await hp.waitForFunction(() => !!window.bento.doc.collect?.priv, null, { timeout: 5000 }).catch(() => {})
    const firstLabel = await hp.evaluate(() => window.bento.doc.pages[0].items.find((i) => i.type !== 'note'))
    const labelSel = `[data-k="${firstLabel.id}|label"]`
    /** an edit through the builder's own fields */
    const edit = async (title, label) => {
      await hp.locator('[data-k="form|title"]').fill(title)
      // a question's label is edited on its card, once the card is selected
      const hit = hp.locator(`[data-item="${firstLabel.id}"] .fmb-card-hit`)
      if (await hit.count()) await hit.click()
      await hp.locator(labelSel).fill(label)
      await hp.locator('[data-k="form|title"]').blur()
    }
    /** The rows the dialog lists, opened from the menu by keyboard alone. */
    const openHistory = async () => {
      await hp.locator('.fm-right .bkm-trigger').focus()
      await hp.keyboard.press('Enter')
      for (let i = 0; i < 12; i++) {
        const at = await hp.evaluate(() => document.activeElement?.textContent ?? '')
        if (at.startsWith('Version history')) break
        await hp.keyboard.press('ArrowDown')
      }
      const focused = await hp.evaluate(() => document.activeElement?.textContent ?? '')
      await hp.keyboard.press('Enter')
      await hp.waitForSelector('[data-version-history]', { timeout: 5000 }).catch(() => {})
      return focused
    }
    const rowsNow = () => hp.evaluate(() => [...document.querySelectorAll('[data-version-history] [role="option"]')].map((r) => ({
      text: r.textContent, selected: r.getAttribute('aria-selected') === 'true', focused: r === document.activeElement,
    })))

    await edit('History one', 'First wording')
    // the autosave keeps the first version 2.5s after the last change
    await hp.waitForTimeout(3500)
    await edit('History two', 'Second wording')
    // a save is a checkpoint of its own
    await Promise.all([hp.waitForEvent('download', { timeout: 5000 }).catch(() => null), hp.keyboard.press('Control+s')])
    await hp.waitForTimeout(300)
    await edit('History three', 'Third wording')
    // a response that arrives AFTER both versions
    const hCopy = join(tmp, 'history-form.bento.html')
    writeFileSync(hCopy, await hp.evaluate(() => window.bento.serializeCopy()))
    const hAns = await answer(hCopy, 'history copy')
    const hImp = await hp.evaluate((c) => window.bento.importResponses([c]), hAns.code)
    ok(hImp.added === 1, `a response is imported after the versions were kept (${JSON.stringify(hImp)})`)
    await hp.waitForTimeout(500)

    const menuRow = await openHistory()
    ok(menuRow.startsWith('Version history…'), `the owner menu offers "Version history…", reached by keyboard (${JSON.stringify(menuRow)})`)
    const listed = await rowsNow()
    ok(listed.length === 2 && /Latest/.test(listed[0].text) && listed[0].selected && listed[0].focused
      && listed.every((r) => /\d+ pages?\b/.test(r.text) && /\d+ questions?\b/.test(r.text) && /0 responses/.test(r.text)),
    `two versions, newest first and focused, each with its counts and the responses it held (${JSON.stringify(listed.map((r) => r.text))})`)
    const abs = await hp.evaluate(() => [...document.querySelectorAll('[data-version-history] time')].map((t) => t.dateTime))
    ok(abs.length === 2 && Date.parse(abs[0]) >= Date.parse(abs[1]), `each version shows its time, newest first (${abs.join(', ')})`)
    const note = await hp.evaluate(() => document.querySelector('[data-version-history]')?.textContent ?? '')
    ok(/Every response in this file stays/.test(note), 'the dialog says a restore keeps every response')
    // the file's key as it is before the restore (a version holds one too)
    const keyBefore = await hp.evaluate(() => window.bento.doc.collect?.priv)
    await hp.keyboard.press('ArrowDown')
    const detail = await hp.evaluate(() => document.querySelector('[data-version-detail]')?.textContent ?? '')
    const after = await rowsNow()
    ok(after[1].selected && after[1].focused && /History one/.test(detail) && /First wording/.test(detail),
      `ArrowDown selects the older version and its summary shows its title and questions (${JSON.stringify(detail.slice(0, 80))})`)
    await hp.keyboard.press('Enter')
    await hp.waitForSelector('[data-version-history]', { state: 'detached', timeout: 3000 }).catch(() => {})
    const restored = await hp.evaluate((id) => ({
      title: window.bento.doc.title,
      label: window.bento.doc.pages[0].items.find((i) => i.id === id)?.label,
      responses: Object.keys(window.bento.doc.responses ?? {}).length,
      priv: window.bento.doc.collect?.priv,
      status: document.querySelector('.fm-status')?.textContent ?? '',
      focus: document.activeElement?.matches('.fm-right .bkm-trigger') ?? false,
      held: 'fmHeldResponses' in window.bento.doc,
    }), firstLabel.id)
    ok(restored.title === 'History one' && restored.label === 'First wording',
      `Enter restores the older version's questions (${restored.title} / ${restored.label})`)
    ok(!restored.held, 'the count a version keeps in the browser never comes back into the form')
    ok(restored.responses === 1 && !!restored.priv && restored.priv === keyBefore,
      `the response that arrived after that version is still there, and the key is the file's (${restored.responses} held)`)
    ok(/Every response stayed/.test(restored.status), `the status line says so (${JSON.stringify(restored.status)})`)
    ok(restored.focus, 'after a restore the keyboard is back on the menu button that opened the dialog, not dropped on the page')
    await hp.locator('.fm-right .bkm-trigger').focus()
    await hp.keyboard.press('Control+z')
    const undone = await hp.evaluate(() => ({ title: window.bento.doc.title, responses: Object.keys(window.bento.doc.responses ?? {}).length }))
    ok(undone.title === 'History three' && undone.responses === 1,
      `one Undo brings the newer questions back, the response still held (${undone.title}, ${undone.responses})`)

    // on a phone: the dialog fits, its rows are touch-sized
    await hp.setViewportSize({ width: 390, height: 844 })
    await openHistory()
    const phone = await hp.evaluate(() => {
      const card = document.querySelector('.bkd-card').getBoundingClientRect()
      const rows = [...document.querySelectorAll('[data-version-history] [role="option"]')].map((r) => r.getBoundingClientRect().height)
      const btns = [...document.querySelectorAll('.fm-vh-card .bkd-actions button')].map((b) => b.getBoundingClientRect().height)
      return { left: card.left, right: card.right, scroll: document.documentElement.scrollWidth, rows, btns }
    })
    ok(phone.left >= 0 && phone.right <= 390 && phone.scroll <= 390 && phone.rows.every((x) => x >= 44) && phone.btns.every((x) => x >= 44),
      `at 390px the dialog fits and its rows and buttons are at least 44px (${JSON.stringify(phone)})`)
    if (process.env.FORM_SHOTS) await hp.screenshot({ path: join(process.env.FORM_SHOTS, 'history-phone.png') })
    await hp.keyboard.press('Escape')
    await hp.setViewportSize({ width: 1280, height: 900 })
    if (process.env.FORM_SHOTS) {
      await openHistory()
      await hp.screenshot({ path: join(process.env.FORM_SHOTS, 'history-desktop.png') })
      await hp.keyboard.press('Escape')
    }

    // a form copy has no version history at all
    const fc = await hc.newPage()
    watch(fc, 'history form copy')
    await fc.goto(pathToFileURL(hCopy).href)
    await fc.waitForFunction(() => window.bento?.doc)
    // every menu it has, opened: none of them offers it
    for (const trig of await fc.locator('.bkm-trigger').all()) { await trig.click(); await fc.waitForTimeout(50) }
    const copyRows = await fc.evaluate(() => ({
      text: document.body.innerText.includes('Version history'),
      rows: [...document.querySelectorAll('.bkm-item')].map((b) => b.textContent),
      fill: !!document.querySelector('[data-fill]'),
    }))
    ok(copyRows.fill && !copyRows.text && !copyRows.rows.some((r) => r.includes('Version history')),
      `a form copy offers no version history (${copyRows.rows.length} menu rows: ${JSON.stringify(copyRows.rows.slice(0, 4))})`)
    await fc.close()

    // a password: the versions this browser kept are deleted, none is listed,
    // and the menu says history is off
    /** How many versions the browser's store holds for this form (its own database). */
    const versionsHeld = (id) => hp.evaluate((docId) => new Promise((resolve) => {
      const req = indexedDB.open('bento-form-autosave')
      req.onsuccess = () => {
        const db = req.result
        const r = db.transaction('versions').objectStore('versions').index('docId').count(IDBKeyRange.only(docId))
        r.onsuccess = () => { resolve(r.result); db.close() }
        r.onerror = () => resolve(-1)
      }
      req.onerror = () => resolve(-1)
    }), id)
    const docId = await hp.evaluate(() => window.bento.doc.docId)
    const kept = await versionsHeld(docId)
    ok(kept === 2, `the positive control: this browser holds the two versions (${kept})`)
    // a version kept once a response is in the file holds how many there
    // were, never the answers: a response deleted from the file ("It cannot
    // be brought back") must not live on in the browser's versions
    await Promise.all([hp.waitForEvent('download', { timeout: 5000 }).catch(() => null), hp.keyboard.press('Control+s')])
    await hp.waitForFunction((id) => new Promise((resolve) => {
      const req = indexedDB.open('bento-form-autosave')
      req.onsuccess = () => {
        const r = req.result.transaction('versions').objectStore('versions').index('docId').count(IDBKeyRange.only(id))
        r.onsuccess = () => { resolve(r.result === 3); req.result.close() }
        r.onerror = () => resolve(false)
      }
      req.onerror = () => resolve(false)
    }), docId, { timeout: 5000 }).catch(() => {})
    const stored = await hp.evaluate((docId) => new Promise((resolve) => {
      const req = indexedDB.open('bento-form-autosave')
      req.onsuccess = () => {
        const r = req.result.transaction('versions').objectStore('versions').index('docId').getAll(IDBKeyRange.only(docId))
        r.onsuccess = () => { resolve(r.result.map((v) => v.json)); req.result.close() }
        r.onerror = () => resolve([])
      }
      req.onerror = () => resolve([])
    }), docId)
    const heldNow = stored.map((j) => JSON.parse(j)).map((d) => ({ responses: 'responses' in d, held: d.fmHeldResponses }))
    ok(stored.length === 3 && heldNow.some((v) => v.held === 1) && heldNow.every((v) => !v.responses) && !stored.some((j) => j.includes(NAME)),
      `a version keeps the number of responses, never a response or its answers (${JSON.stringify(heldNow)})`)
    const listed3 = (await openHistory(), await rowsNow())
    ok(listed3.length === 3 && /1 response\b/.test(listed3[0].text) && /0 responses/.test(listed3[1].text),
      `the dialog shows how many responses each version's form held (${JSON.stringify(listed3.map((r) => r.text))})`)
    await hp.keyboard.press('Escape')
    ok(await hp.evaluate(() => document.activeElement?.matches('.fm-right .bkm-trigger') ?? false),
      'Escape closes the dialog and gives the keyboard back to the menu button')
    await hp.locator('.fm-right .bkm-trigger').click()
    await hp.locator('.bkm-item', { hasText: 'Set password' }).click()
    const pw = hp.locator('.bkd-card input[type="password"]')
    await pw.nth(0).fill('correct horse')
    await pw.nth(1).fill('correct horse')
    await hp.locator('.bkd-card button', { hasText: /^Set password$/ }).click()
    await hp.waitForTimeout(300)
    const left = await versionsHeld(docId)
    ok(left === 0, `setting a password deletes every version this browser kept (${left} left)`)
    await hp.locator('.fm-right .bkm-trigger').click()
    const offRow = await hp.evaluate(() => {
      const r = [...document.querySelectorAll('.bkm-item')].find((b) => b.textContent.startsWith('Version history'))
      return r ? { text: r.textContent, off: r.getAttribute('aria-disabled') } : null
    })
    ok(!!offRow && offRow.off === 'true' && /off while a password is set/.test(offRow.text),
      `while a password is set the row is off and says why (${JSON.stringify(offRow)})`)
    await hp.keyboard.press('Escape')
    // the encrypted file, opened at its gate, says the same
    const sealedFile = join(tmp, 'history-sealed.bento.html')
    writeFileSync(sealedFile, await hp.evaluate(() => window.bento.serializeAuto()))
    const sp = await hc.newPage()
    watch(sp, 'history sealed')
    await sp.goto(pathToFileURL(sealedFile).href)
    await sp.waitForSelector('[data-gate] input')
    await sp.fill('[data-gate] input', 'correct horse')
    await sp.keyboard.press('Enter')
    await sp.waitForFunction(() => window.bento?.doc)
    await sp.locator('.fm-right .bkm-trigger').click()
    const sealedRow = await sp.evaluate(() => {
      const r = [...document.querySelectorAll('.bkm-item')].find((b) => b.textContent.startsWith('Version history'))
      return r ? { text: r.textContent, off: r.getAttribute('aria-disabled') } : null
    })
    ok(!!sealedRow && sealedRow.off === 'true' && /off while a password is set/.test(sealedRow.text),
      `an encrypted owner file shows version history as off (${JSON.stringify(sealedRow)})`)
    await hc.close()
    contexts.splice(contexts.indexOf(hc), 1)
  }

  // ---- 25. "Send this form": the sheet that hands the form out
  {
    // The owner file as it stands (the picnic's response is in it), opened in
    // a profile whose save picker and clipboard are this rig's: what a save
    // writes and what Copy message copies are read back here.
    const ownerFile = join(tmp, 'picnic-owner.bento.html')
    const ownerHtml = await owner.evaluate(() => window.bento.serialize())
    writeFileSync(ownerFile, ownerHtml)
    const sc = await newContext('en')
    await sc.addInitScript(() => {
      window.__saved = []
      window.__picked = []
      window.showSaveFilePicker = async (o) => {
        window.__picked.push(o?.suggestedName ?? '')
        const name = o?.suggestedName ?? 'x.bento.html'
        return {
          kind: 'file', name,
          createWritable: async () => {
            const parts = []
            return { write: async (x) => { parts.push(x) }, close: async () => { window.__saved.push(await new Blob(parts).text()) }, abort: async () => {} }
          },
        }
      }
      window.__clip = null
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__clip = t } } })
    })
    const sp = await sc.newPage()
    watch(sp, 'owner (send)')
    await sp.goto(pathToFileURL(ownerFile).href)
    await sp.waitForFunction(() => window.bento?.importResponses)
    const held = await sp.evaluate(() => ({ priv: window.bento.doc.collect?.priv ?? '', pub: window.bento.doc.collect?.pub ?? '', docId: window.bento.doc.docId, title: window.bento.doc.title, n: Object.keys(window.bento.doc.responses ?? {}).length }))
    ok(!!held.priv && held.n >= 1, `the owner file reopened holds its key and ${held.n} response(s)`)

    sp.setDefaultTimeout(5000)
    ok(await sp.locator('[data-send]').count() === 1, 'the owner file\'s bar has a Send button')
    try { // a step that cannot go on fails here, and the rest of the rig still runs
    // by keyboard: the bar's Send button, Enter, and focus is in the sheet
    await sp.locator('[data-send]').focus()
    await sp.keyboard.press('Enter')
    await sp.waitForSelector('[data-share]')
    await sp.waitForFunction(() => /^[0-9a-f]{4}(-[0-9a-f]{4}){3}$/.test(document.querySelector('[data-share-fingerprint]')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => {})
    const sheet = await sp.evaluate(() => ({
      inside: !!document.activeElement?.closest('[role="dialog"]'),
      title: document.querySelector('[role="dialog"] .bkd-title')?.textContent ?? '',
      fp: document.querySelector('[data-share-fingerprint]')?.textContent ?? '',
      steps: document.querySelectorAll('.fm-share-step').length,
      file: document.querySelector('.fm-share-file code')?.textContent ?? '',
      lint: document.querySelectorAll('[data-share-lint]').length,
      pw: document.querySelectorAll('[data-share-password]').length,
    }))
    ok(sheet.inside && sheet.title === 'Send this form' && sheet.steps === 5 && /^[0-9a-f]{4}(-[0-9a-f]{4}){3}$/.test(sheet.fp)
      && /-form\.bento\.html$/.test(sheet.file) && sheet.pw === 0,
    `Enter on the bar's Send opens the sheet with focus inside it: five steps, the copy's file name and the key fingerprint (${JSON.stringify(sheet)})`)

    // Save form copy, by keyboard, through the (fake) save picker
    await sp.locator('[data-share-save]').focus()
    await sp.keyboard.press('Enter')
    await sp.waitForFunction(() => window.__saved.length === 1, null, { timeout: 5000 }).catch(() => {})
    const saved = await sp.evaluate(() => ({ text: window.__saved[0] ?? '', picked: window.__picked[0] ?? '', said: document.querySelector('.fm-share-said')?.textContent ?? '' }))
    const BLOCK = /<script type="application\/bento\+json" id="bento-doc">([^<]*)<\/script>/
    let savedDoc = null
    try { savedDoc = JSON.parse(BLOCK.exec(saved.text)[1]) } catch { /* stays null: the row below fails */ }
    ok(!!savedDoc && savedDoc.copy === 'form' && savedDoc.collect?.pub === held.pub && !('priv' in savedDoc.collect) && !('responses' in savedDoc)
      && !saved.text.includes(held.priv) && !saved.text.includes(NAME) && saved.picked === sheet.file && /saved/i.test(saved.said),
    `"Save form copy…" in the sheet writes a form copy: the public key, no private key, no response, under the name the sheet showed (${JSON.stringify({ copy: savedDoc?.copy, picked: saved.picked, said: saved.said })})`)

    // Copy message: the title, the fingerprint, and nothing private
    await sp.locator('[data-share-copy]').focus()
    await sp.keyboard.press('Enter')
    await sp.waitForFunction(() => window.__clip !== null, null, { timeout: 3000 }).catch(() => {})
    const clip = await sp.evaluate(() => window.__clip ?? '')
    ok(clip.startsWith(held.title + '\n') && clip.includes(sheet.fp) && clip.includes(sheet.file)
      && !clip.includes(held.priv) && !clip.includes(held.pub) && !clip.includes(held.docId) && !clip.includes(NAME),
    `"Copy message" copies the title, the file name and the fingerprint, and no key, docId or answer (${JSON.stringify(clip)})`)

    // the respondent's copy shows the same key once, under its title
    const copyPath = join(tmp, 'sent-form.bento.html')
    writeFileSync(copyPath, saved.text)
    const rp = await openIn(sc, pathToFileURL(copyPath).href, 'sent form copy')
    // one place, the trust line under the title (#1178), which the message points to
    await rp.waitForFunction(() => /-/.test(document.querySelector('[data-trust] [data-key-fingerprint]')?.dataset.keyFingerprint ?? ''), null, { timeout: 5000 }).catch(() => {})
    const foot = await rp.evaluate(() => ({ fp: document.querySelector('[data-trust] [data-key-fingerprint]')?.dataset.keyFingerprint ?? '', lines: document.querySelectorAll('[data-key-fingerprint]').length, foot: document.querySelectorAll('[data-form-key]').length }))
    ok(foot.fp === sheet.fp && foot.lines === 1 && foot.foot === 0, `the form copy shows the same key once, under its title (${JSON.stringify(foot)})`)
    await rp.close()

    // Escape closes, and focus goes back to Send
    await sp.keyboard.press('Escape')
    const back = await sp.evaluate(() => ({ open: document.querySelectorAll('[data-share]').length, focus: document.activeElement?.hasAttribute('data-send') ?? false }))
    ok(back.open === 0 && back.focus, `Escape closes the sheet and focus returns to Send (${JSON.stringify(back)})`)

    // a form with a problem: the sheet lists it, and Fix in Build goes there
    await sp.locator('[data-tab="build"]').click()
    const firstQ = await sp.evaluate(() => window.bento.doc.pages.flatMap((p) => p.items).find((i) => i.type !== 'note')?.id ?? '')
    await sp.locator(`[data-k="${firstQ}|label"]`).fill('')
    await sp.locator('[data-send]').click()
    await sp.waitForSelector('[data-share-lint]', { timeout: 3000 }).catch(() => {})
    const lintText = await sp.locator('[data-share-lint] li').allTextContents()
    ok(lintText.some((l) => /^Question 1 has no label$/.test(l)), `a form with a problem lists it in the sheet (${JSON.stringify(lintText)})`)
    await sp.locator('[data-share-results]').click()
    const toResults = await sp.evaluate(() => ({ open: document.querySelectorAll('[data-share]').length, tab: document.querySelector('[role="tab"][aria-selected="true"]')?.dataset.tab, focus: document.activeElement?.dataset?.tab }))
    await sp.locator('[data-send]').click()
    await sp.locator('[data-share-build]').click()
    const toBuild = await sp.evaluate(() => ({ open: document.querySelectorAll('[data-share]').length, tab: document.querySelector('[role="tab"][aria-selected="true"]')?.dataset.tab }))
    ok(toResults.open === 0 && toResults.tab === 'results' && toResults.focus === 'results' && toBuild.open === 0 && toBuild.tab === 'build',
      `"Go to Results" and "Fix in Build" close the sheet and open that tab (${JSON.stringify({ toResults, toBuild })})`)
    // a quiz that shows the right answers as people go: the sheet says the key travels
    await sp.locator('[data-send]').click()
    await sp.waitForSelector('[data-share]')
    const noQuiz = await sp.locator('[data-share-key-travels]').count()
    await sp.keyboard.press('Escape')
    await sp.evaluate(() => window.bento.loadDoc({ ...window.bento.doc, quiz: { on: true, feedback: true } }))
    await sp.locator('[data-send]').click()
    const quizNote = await sp.locator('[data-share-key-travels]').count()
    await sp.keyboard.press('Escape')
    ok(noQuiz === 0 && quizNote === 1, `the sheet says the answer key travels only when the quiz gives feedback (${noQuiz} without, ${quizNote} with)`)
    await sp.close()

    // a phone: 390 x 844, the bar keeps Send, the sheet fits with no sideways scroll, 44 px targets
    const mob = await sc.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })
    mob.setDefaultTimeout(5000)
    watch(mob, 'owner (send, phone)')
    await mob.setViewportSize({ width: 390, height: 844 })
    await mob.goto(pathToFileURL(ownerFile).href)
    await mob.waitForFunction(() => window.bento?.importResponses)
    const sendBox = await mob.locator('[data-send]').boundingBox()
    await mob.locator('[data-send]').click()
    await mob.waitForSelector('[data-share]')
    await mob.waitForFunction(() => /-/.test(document.querySelector('[data-share-fingerprint]')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => {})
    const phone = await mob.evaluate(() => {
      const card = document.querySelector('[role="dialog"]')
      const r = card.getBoundingClientRect()
      const small = [...card.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().height < 44).map((b) => b.textContent)
      return { left: r.left, right: r.right, sideways: card.scrollWidth > card.clientWidth + 1 || document.documentElement.scrollWidth > 390, small }
    })
    if (process.env.FORM_SHOTS) {
      await mob.screenshot({ path: join(process.env.FORM_SHOTS, 'share-phone.png') })
      await mob.locator('[data-share]').evaluate((c) => { c.scrollTop = c.scrollHeight })
      await mob.screenshot({ path: join(process.env.FORM_SHOTS, 'share-phone-foot.png') })
    }
    ok(!!sendBox && sendBox.x >= 0 && sendBox.x + sendBox.width <= 390 && phone.left >= 0 && phone.right <= 390 && !phone.sideways && phone.small.length === 0,
      `at 390 x 844 Send is in the bar and the sheet fits with no sideways scroll, every button at least 44 px (${JSON.stringify({ sendBox, phone })})`)
    await mob.close()

    // a fresh form on a phone, right to left, by keyboard: the sheet opens on
    // its first step (not on a later button while the key is being read), the
    // number sits at the start (right) of each step, and a message copied
    // before the key is in a saved file says to save this file too
    const rtl = await sc.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })
    rtl.setDefaultTimeout(5000)
    await rtl.setViewportSize({ width: 390, height: 844 }) // a context's newPage takes no options
    watch(rtl, 'owner (send, rtl)')
    await rtl.goto(SHELL)
    await rtl.waitForFunction(() => window.bento?.importResponses && window.bento.doc.collect?.pub)
    await rtl.evaluate(() => { document.documentElement.dir = 'rtl'; window.__clip = null })
    await rtl.locator('[data-send]').focus()
    await rtl.keyboard.press('Enter')
    await rtl.waitForSelector('[data-share]')
    const opened = await rtl.evaluate(() => ({ focus: document.activeElement?.hasAttribute('data-share-save') ?? false, lint: document.querySelectorAll('[data-share-lint]').length }))
    await rtl.waitForFunction(() => /-/.test(document.querySelector('[data-share-fingerprint]')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => {})
    const side = await rtl.evaluate(() => {
      const h = document.querySelector('.fm-share-h')
      const n = h.querySelector('.fm-share-n').getBoundingClientRect(), w = h.lastElementChild.getBoundingClientRect()
      const sh = document.querySelector('[data-share]')
      return { numberRight: n.left > w.right, page: document.documentElement.scrollWidth, sheet: [sh.scrollWidth, sh.clientWidth], sideways: document.documentElement.scrollWidth > 390 || sh.scrollWidth > sh.clientWidth + 1 }
    })
    if (process.env.FORM_SHOTS) await rtl.screenshot({ path: join(process.env.FORM_SHOTS, 'share-phone-rtl.png') })
    await rtl.locator('[data-share-copy]').focus()
    await rtl.keyboard.press('Enter')
    await rtl.waitForFunction(() => window.__clip !== null, null, { timeout: 3000 }).catch(() => {})
    const fresh = await rtl.evaluate(() => ({ said: document.querySelector('.fm-share-said')?.textContent ?? '', clip: window.__clip ?? '' }))
    ok(opened.lint === 0 && opened.focus && side.numberRight && !side.sideways,
      `a fresh form's sheet, opened by Enter, has focus on "Save form copy…", and right to left at 390 x 844 it mirrors with no sideways scroll (${JSON.stringify({ opened, side })})`)
    ok(/Key fingerprint: [0-9a-f]{4}(-[0-9a-f]{4}){3}/.test(fresh.clip) && /Now save this file too/.test(fresh.said),
      `a message copied while the key is in no saved file says to save this file too ("${fresh.said}")`)
    await rtl.close()
    if (process.env.FORM_SHOTS) {
      const wide = await sc.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })
      await wide.goto(pathToFileURL(ownerFile).href)
      await wide.waitForFunction(() => window.bento?.importResponses)
      await wide.locator('[data-send]').click()
      await wide.waitForFunction(() => /-/.test(document.querySelector('[data-share-fingerprint]')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => {})
      await wide.screenshot({ path: join(process.env.FORM_SHOTS, 'share-desktop.png') })
      await wide.close()
    }
    } catch (err) {
      ok(false, `the Send sheet's rows could not go on: ${String(err?.message ?? err).split('\n')[0]}`)
    }
  }

  // ---- 26. a quiz, question by question: practice feedback and score reports
  {
    const qctx = await newContext()
    const qo = await qctx.newPage()
    watch(qo, 'quiz owner')
    await qo.goto(SHELL)
    await qo.waitForFunction(() => !!window.bento?.doc?.collect?.priv, null, { timeout: 5000 }).catch(() => {})
    const RIGHT_FB = 'Bravo <img src=x onerror="window.__pwned=1">'
    const WRONG_FB = 'Paris is the capital. <script>window.__pwned=2</script>'
    const quizDoc = (feedback) => ({
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-0000000071a5', title: 'Quiz <i>night</i>',
      quiz: { on: true, feedback },
      pages: [{ id: 'p1', items: [
        { id: 'qz-name', type: 'text', label: 'Your name' },
        { id: 'qz-cap', type: 'choice', label: 'Capital of France', options: [{ id: 'o-paris', label: 'Paris' }, { id: 'o-lyon', label: 'Lyon' }],
          correct: ['o-paris'], points: 2, feedbackRight: RIGHT_FB, feedbackWrong: WRONG_FB },
        { id: 'qz-sum', type: 'text', label: '2 + 2', correct: ['4'] },
      ] }],
    })
    const loaded = await qo.evaluate((d) => window.bento.loadDoc({ ...d, collect: { ...window.bento.doc.collect } }), quizDoc(true))
    // the builder path: the wrong-answer feedback of "2 + 2" is typed into its field
    // (#1141's inspector shows one question at a time: each is selected in turn)
    let fields = 0
    for (const id of ['qz-name', 'qz-cap', 'qz-sum']) {
      await outlineTo(qo, id).catch(() => false)
      await inspectorTab(qo, 'question').catch(() => false)
      fields += await qo.locator('[data-builder] .fmb-insp .fm-build-feedback textarea').count()
    }
    const fbField = qo.locator('[data-builder] .fmb-insp label.fm-build-feedback', { hasText: 'Feedback when wrong' }).locator('textarea')
    await fbField.fill('Count again.', { timeout: 3000 }).catch(() => {})
    const built = await qo.evaluate((n) => ({
      fields: n,
      sum: window.bento.doc.pages[0].items[2].feedbackWrong,
    }), fields)
    ok(loaded === true && built.fields === 6 && built.sum === 'Count again.',
      `a quiz's builder offers right / wrong feedback on every graded question, and typing there sets it (${JSON.stringify(built)})`)

    // practice: the key and the feedback travel; answered on a phone, by keyboard alone
    const practiceFile = join(tmp, 'quiz-practice.bento.html')
    writeFileSync(practiceFile, await qo.evaluate(() => window.bento.serializeCopy()))
    const phone = await qctx.newPage()
    await phone.setViewportSize({ width: 390, height: 844 })
    watch(phone, 'quiz practice (phone)')
    await phone.goto(pathToFileURL(practiceFile).href)
    await phone.waitForFunction(() => window.bento?.doc)
    await phone.locator('[data-item="qz-name"] input').focus()
    await phone.keyboard.type('Pat')
    await phone.keyboard.press('Tab') // the first radio, Paris
    await phone.keyboard.press('Space')
    await phone.keyboard.press('Tab') // "Clear answer"
    await phone.keyboard.press('Tab')
    await phone.keyboard.type('5')
    await phone.keyboard.press('Enter')
    await phone.waitForSelector('[data-quiz-review]', { timeout: 5000 }).catch(() => {})
    const practice = await phone.evaluate(() => {
      const li = (id) => document.querySelector(`[data-quiz-review] [data-item="${id}"]`)
      const text = (el, sel) => el?.querySelector(sel)?.textContent ?? null
      const cap = li('qz-cap'), sum = li('qz-sum')
      return {
        score: document.querySelector('.fm-fill-score')?.textContent ?? '',
        items: document.querySelectorAll('[data-quiz-review] > li').length,
        code: !!document.querySelector('[data-response-code]'),
        cap: { right: cap?.dataset.right, mark: text(cap, '.fm-quiz-mark'), word: text(cap, '.fm-quiz-word'), pts: text(cap, '.fm-quiz-pts'), given: text(cap, '.fm-quiz-given dd'), want: text(cap, '.fm-quiz-want dd'), fb: text(cap, '.fm-quiz-feedback') },
        sum: { right: sum?.dataset.right, mark: text(sum, '.fm-quiz-mark'), word: text(sum, '.fm-quiz-word'), given: text(sum, '.fm-quiz-given dd'), want: text(sum, '.fm-quiz-want dd'), fb: text(sum, '.fm-quiz-feedback') },
        markup: document.querySelectorAll('.fm-fill-done img, .fm-fill-done script, .fm-fill-done i').length,
        pwned: window.__pwned ?? null,
        wide: document.documentElement.scrollWidth,
      }
    })
    ok(practice.score === 'You scored 2 of 3' && practice.items === 2 && practice.code,
      `a practice quiz's done page shows the score, then each graded question, and still hands back the response (${JSON.stringify({ score: practice.score, items: practice.items })})`)
    ok(practice.cap.right === 'true' && practice.cap.mark === '\u2713' && practice.cap.word === 'Right' && practice.cap.pts === 'Points: 2 of 2'
      && practice.cap.given === 'Paris' && practice.cap.want === null && practice.cap.fb === RIGHT_FB,
    `a right answer: a mark and the word "Right", its points, the answer, and the right-answer feedback as text (${JSON.stringify(practice.cap)})`)
    ok(practice.sum.right === 'false' && practice.sum.mark === '\u2717' && practice.sum.word === 'Wrong' && practice.sum.given === '5'
      && practice.sum.want === '4' && practice.sum.fb === 'Count again.',
    `a wrong answer: a mark and the word "Wrong", the answer given, the right answer, and the wrong-answer feedback (${JSON.stringify(practice.sum)})`)
    ok(practice.items === 2 && practice.markup === 0 && practice.pwned === null && practice.wide <= 390,
      `markup in the feedback is inert text, and the review fits a 390px phone (${JSON.stringify({ markup: practice.markup, pwned: practice.pwned, wide: practice.wide })})`)
    if (process.env.FORM_SHOTS && practice.items) {
      await phone.locator('[data-quiz-review]').scrollIntoViewIfNeeded()
      await phone.screenshot({ path: join(process.env.FORM_SHOTS, 'quizfeedback-practice-phone.png'), fullPage: true })
    }
    await phone.close()

    // a practice collector: one screen, many people. The score may show; the
    // question by question review (answers, right answers) never stays on it.
    const pcolFile = join(tmp, 'quiz-practice-collector.bento.html')
    writeFileSync(pcolFile, await qo.evaluate(() => window.bento.serializeCollector()))
    const pcol = await qctx.newPage()
    watch(pcol, 'quiz practice collector')
    await pcol.goto(pathToFileURL(pcolFile).href)
    await pcol.waitForFunction(() => window.bento?.mode === 'collector')
    await pastStart(pcol)
    await pcol.locator('[data-item="qz-name"] input').fill('Kiosk-Person')
    await pcol.locator('[data-item="qz-cap"] label', { hasText: 'Lyon' }).click()
    await pcol.locator('[data-item="qz-sum"] input').fill('4')
    await pcol.locator('[data-fill] button[type="submit"]').click()
    await pcol.waitForSelector('[data-next-person]', { timeout: 5000 }).catch(() => {})
    const kiosk = await pcol.evaluate(() => ({
      done: !!document.querySelector('[data-next-person]'),
      review: document.querySelectorAll('[data-quiz-review], .fm-quiz-item').length,
      leak: ['Paris is the capital', 'Kiosk-Person', 'Lyon'].filter((s) => document.querySelector('.fm-fill-done')?.textContent.includes(s)),
    }))
    ok(kiosk.done && kiosk.review === 0 && kiosk.leak.length === 0,
      `a practice quiz's collector shows no question by question review for the next person to read (${JSON.stringify(kiosk)})`)
    await pcol.close()

    // graded: neither the key nor the feedback leaves; two people answer
    await qo.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.quiz.feedback = false; return window.bento.loadDoc(d) })
    const gradedHtml = await qo.evaluate(() => window.bento.serializeCopy())
    ok(!gradedHtml.includes('Bravo') && !gradedHtml.includes('Paris is the capital') && !gradedHtml.includes('Count again') && !gradedHtml.includes('feedbackWrong'),
      'a graded quiz\'s form copy carries no feedback text')
    const gradedFile = join(tmp, 'quiz-graded.bento.html')
    writeFileSync(gradedFile, gradedHtml)
    const take = async (name, cap, sum) => {
      const p = await qctx.newPage()
      watch(p, `quiz graded ${name}`)
      await p.goto(pathToFileURL(gradedFile).href)
      await p.waitForFunction(() => window.bento?.doc)
      await p.locator('[data-item="qz-name"] input').fill(name)
      await p.locator('[data-item="qz-cap"] label', { hasText: cap }).click()
      await p.locator('[data-item="qz-sum"] input').fill(sum)
      await p.locator('[data-fill] button[type="submit"]').click()
      await p.waitForSelector('[data-response-code]', { state: 'attached', timeout: 5000 }).catch(() => {})
      const out = await p.evaluate(() => ({ code: document.querySelector('[data-response-code]')?.value ?? '', review: document.querySelectorAll('[data-quiz-review], .fm-fill-score').length }))
      await p.close()
      return out
    }
    const alpha = await take('Respondent-Alpha <b>x</b>', 'Lyon', '4')
    const bravo = await take('Respondent-Bravo', 'Paris', '4')
    ok(alpha.review === 0 && bravo.review === 0, 'a graded quiz\'s done page shows no score and no review: the key is not in that copy')
    const imp = await qo.evaluate((c) => window.bento.importResponses(c), [alpha.code, bravo.code])
    ok(imp.added === 2, `the owner imports both (${JSON.stringify(imp)})`)

    // the summary: how often each graded question was right, worst first
    await qo.locator('[data-tab="results"]').click()
    await qo.waitForSelector('[data-results]')
    const sum = await qo.evaluate(() => ({
      missed: [...document.querySelectorAll('[data-most-missed] li')].map((li) => li.textContent),
      rates: [...document.querySelectorAll('.fm-quiz-rate')].map((p) => p.textContent),
    }))
    ok(JSON.stringify(sum.missed) === JSON.stringify(['Capital of France 50% right (1 of 2)'])
      && JSON.stringify(sum.rates) === JSON.stringify(['50% answered correctly (1 of 2)', '100% answered correctly (2 of 2)']),
    `the summary names the most missed question and says under each graded one how often it was right (${JSON.stringify(sum)})`)

    // the responses: a score report per response, by keyboard
    await qo.locator('.fm-res-tab', { hasText: 'Responses' }).click()
    const row = qo.locator('.fm-res-table tbody tr', { hasText: 'Respondent-Alpha' })
    const repBtn = row.locator('.fm-res-report')
    ok(await repBtn.count() === 1 && /^Score report for the response submitted /.test(await repBtn.getAttribute('aria-label') ?? ''),
      'each graded response has a "Score report…" button, named for its row')
    await repBtn.focus({ timeout: 3000 }).catch(() => {})
    await qo.keyboard.press('Enter')
    await qo.waitForSelector('[data-score-report]', { timeout: 3000 }).catch(() => {})
    const dlg = await qo.evaluate(() => {
      const r = document.querySelector('[data-score-report]')
      return {
        modal: r?.closest('[role="dialog"]')?.getAttribute('aria-modal') ?? null,
        text: r?.textContent ?? '',
        items: r?.querySelectorAll('.fm-quiz-item').length ?? 0,
        wrong: r?.querySelector('[data-item="qz-cap"]')?.dataset.right ?? null,
        fb: r?.querySelector('[data-item="qz-cap"] .fm-quiz-feedback')?.textContent ?? null,
        markup: r?.querySelectorAll('script, img, b').length ?? -1,
        focus: !!document.activeElement?.closest('[role="dialog"]'),
      }
    })
    ok(dlg.modal === 'true' && dlg.focus && dlg.items === 3 && dlg.wrong === 'false' && dlg.fb === WRONG_FB && dlg.text.includes('Score: 1 of 3 (33%)')
      && dlg.text.includes('Respondent-Alpha <b>x</b>') && !dlg.text.includes('Respondent-Bravo') && dlg.markup === 0,
    `the report opens as a modal holding that response alone: every question, right or wrong, the points and the feedback as text (${JSON.stringify({ ...dlg, text: dlg.text.slice(0, 80) })})`)
    if (process.env.FORM_SHOTS) await qo.screenshot({ path: join(process.env.FORM_SHOTS, 'quizfeedback-report-dialog.png') })
    const dl = qo.waitForEvent('download', { timeout: 5000 }).catch(() => null)
    await qo.locator('[data-report-save]').focus({ timeout: 3000 }).catch(() => {})
    await qo.keyboard.press('Enter')
    const download = await dl
    const bytes = download ? readFileSync(await download.path(), 'utf8') : ''
    ok(!!download && /score report .*\.html$/.test(download.suggestedFilename()) && /^<!doctype html>/i.test(bytes)
      && !/<script/i.test(bytes) && !/\son[a-z]+\s*=/i.test(bytes) && !/<img/i.test(bytes)
      && bytes.includes(`content="default-src 'none'; style-src 'unsafe-inline'`),
    `"Save score report" downloads a static HTML file: no script, no handler, no image, a CSP that forbids them (${download?.suggestedFilename()}, ${bytes.length} bytes)`)
    ok(bytes.includes('Respondent-Alpha &lt;b&gt;x&lt;/b&gt;') && !bytes.includes('Respondent-Bravo') && bytes.includes('Paris is the capital. &lt;script&gt;')
      && bytes.includes('Quiz &lt;i&gt;night&lt;/i&gt;') && !bytes.includes(key.priv ?? '\u0000'),
    'the file holds this response alone, every author and respondent text escaped')
    await qo.keyboard.press('Escape')
    ok(await qo.locator('[data-score-report]').count() === 0 && await qo.evaluate(() => document.activeElement?.classList.contains('fm-res-report')),
      'Escape closes the report and puts focus back on its button')

    // the saved file, opened on its own: it renders, runs nothing, asks for nothing
    const sheetFile = join(tmp, 'score-report.html')
    writeFileSync(sheetFile, bytes)
    const sheet = await qctx.newPage()
    await sheet.setViewportSize({ width: 390, height: 844 })
    watch(sheet, 'score report file')
    await sheet.goto(pathToFileURL(sheetFile).href)
    const opened = await sheet.evaluate(() => ({
      scripts: document.scripts.length, pwned: window.__pwned ?? null,
      title: document.title, items: document.querySelectorAll('.fm-quiz-item').length,
      verdicts: [...document.querySelectorAll('.fm-quiz-word')].map((e) => e.textContent),
      wide: document.documentElement.scrollWidth,
    }))
    ok(opened.scripts === 0 && opened.pwned === null && opened.title === 'Score report · Quiz <i>night</i>' && opened.items === 3
      && JSON.stringify(opened.verdicts) === '["Wrong","Right"]' && opened.wide <= 390,
    `the saved report opens anywhere as a plain page that fits a phone (${JSON.stringify(opened)})`)
    if (process.env.FORM_SHOTS) await sheet.screenshot({ path: join(process.env.FORM_SHOTS, 'quizfeedback-report-file.png'), fullPage: true })
    await sheet.close()
    await qo.close()
  }

  // ---- 27. where the features meet (2): every later PR against the others
  // One form holds them all: two content languages, a recalled answer in a
  // translated label, a calculation and an ending that shows it, a signature,
  // a file, a hidden field filled by the link, and a graded quiz. It is
  // answered in German through its real controls, printed, sealed, imported,
  // and read back in Results, the Individual view, a score report and Present
  // results; then a collector serves two people.
  try {
    const mc = await newContext()
    const mo = await mc.newPage()
    mo.setDefaultTimeout(5000)
    watch(mo, 'meet2 owner')
    await mo.goto(SHELL)
    await mo.waitForFunction(() => !!window.bento?.doc?.collect?.priv, null, { timeout: 5000 })
    const loaded = await mo.evaluate(() => window.bento.loadDoc({
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-0000000f1e27', title: 'Pet club',
      collect: { ...window.bento.doc.collect },
      languages: ['en', 'de'],
      quiz: { on: true },
      vars: [{ id: 's', name: 'Score' }],
      settings: { confirm: 'Thanks {{w-name}}' },
      pages: [{ id: 'w1', items: [
        { id: 'w-name', type: 'text', label: 'Your name', tr: { de: { label: 'Ihr Name' } } },
        { id: 'w-pet', type: 'choice', label: 'Which pet, {{w-name}}?', correct: ['d'], points: 1,
          options: [{ id: 'c', label: 'Cat', add: { s: 2 } }, { id: 'd', label: 'Dog', add: { s: 5 } }],
          tr: { de: { label: 'Welches Tier, {{w-name}}?', options: { c: 'Katze', d: 'Hund' } } } },
        { id: 'w-fav', type: 'text', label: 'Favourite toy of {{w-name}}', tr: { de: { label: 'Lieblingsspielzeug' } } },
        { id: 'w-sig', type: 'signature', label: 'Sign here', tr: { de: { label: 'Hier unterschreiben' } } },
        { id: 'w-file', type: 'file', label: 'A photo', tr: { de: { label: 'Ein Foto' } } },
        { id: 'w-src', type: 'hidden', label: '', param: 'source' },
      ] }],
      endings: [{ id: 'e1', title: 'Done {{w-name}}', text: 'Score {{var:s}}', tr: { de: { title: 'Fertig {{w-name}}', text: 'Punkte {{var:s}}' } } }],
    }))
    ok(loaded === true, 'the owner file takes a form with every later feature at once')
    const copyFile = join(tmp, 'meet2.bento.html')
    writeFileSync(copyFile, await mo.evaluate(() => window.bento.serializeCopy()))
    const deCtx = await newContext('', { locale: 'de-DE' })
    const fp = await deCtx.newPage()
    fp.setDefaultTimeout(5000)
    watch(fp, 'meet2 copy')
    await fp.goto(`${pathToFileURL(copyFile).href}#source=mail`)
    await fp.waitForFunction(() => window.bento?.doc)
    await fp.locator('[data-item="w-name"] input').fill('Ada')
    const said = await fp.evaluate(() => ({
      pet: document.querySelector('[data-item="w-pet"] legend, [data-item="w-pet"] .fm-fill-q')?.textContent ?? document.querySelector('[data-item="w-pet"]')?.textContent ?? '',
      fav: document.querySelector('[data-item="w-fav"]')?.textContent ?? '',
      hidden: document.querySelectorAll('[data-item="w-src"]').length,
    }))
    ok(said.pet.includes('Welches Tier, Ada?') && !said.pet.includes('{{'),
      `languages x recall: a German label recalls the answer typed above it, translated first, then filled in as text (${JSON.stringify(said.pet.slice(0, 60))})`)
    ok(said.fav.includes('Favourite toy of Ada') && !said.fav.includes('Lieblingsspielzeug'),
      `a translation that dropped the token is not shown: the base label keeps the recalled answer (${JSON.stringify(said.fav.slice(0, 60))})`)
    ok(said.hidden === 0, 'a hidden field draws nothing in the copy')
    await fp.locator('[data-item="w-pet"] label', { hasText: 'Hund' }).click()
    await fp.locator('[data-item="w-sig"] .fm-sig-name').fill('Ada L')
    await fp.locator('[data-item="w-file"] input[type="file"]').setInputFiles({ name: 'badge.txt', mimeType: 'text/plain', buffer: Buffer.from('BADGEBYTES') })
    await fp.evaluate(() => {
      window.__prints = []
      window.print = () => { const s = document.querySelector('.fm-print'); window.__prints.push({ kind: s?.dataset.printSheet, text: s?.innerText ?? '' }) }
    })
    await fp.locator('[data-print-blank]').click()
    const blank = (await fp.evaluate(() => window.__prints))[0] ?? {}
    ok(blank.kind === 'blank' && blank.text.includes('Ihr Name') && blank.text.includes('Welches Tier, ___?') && !blank.text.includes('{{') && !/source/.test(blank.text),
      `Print blank form prints in the content language chosen, a recalled answer as a blank, no hidden field (${JSON.stringify(blank.text?.slice(0, 160))})`)
    await fp.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    await fp.locator('[data-fill] button[type="submit"]').click()
    await fp.waitForSelector('[data-response-code]', { state: 'attached', timeout: 6000 })
    const done = await fp.evaluate(() => ({ title: document.querySelector('.fm-fill-done h1')?.textContent ?? '', ending: document.querySelector('[data-ending]')?.textContent ?? '' }))
    ok(done.title === 'Fertig Ada' && done.ending === 'Punkte 5',
      `endings x calculations x recall x languages: the German ending, its score and the recalled name, all as text (${JSON.stringify(done)})`)
    await fp.evaluate(() => { window.__prints = [] })
    await fp.locator('[data-print-receipt]').click()
    const rc = (await fp.evaluate(() => window.__prints))[0] ?? {}
    const B64 = Buffer.from('BADGEBYTES').toString('base64')
    ok(rc.kind === 'receipt' && rc.text.includes('Welches Tier, Ada?') && rc.text.includes('Hund') && rc.text.includes('Ada L') && rc.text.includes('badge.txt')
      && !rc.text.includes(B64) && !rc.text.includes('data:') && !rc.text.includes('typed:') && !/\bmail\b|source/.test(rc.text),
    `the receipt: a recalled label with the answer, the signature by its name, the file by its name, never its bytes, and no hidden field (${JSON.stringify(rc.text?.slice(0, 240))})`)
    await fp.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    const code = await fp.evaluate(() => document.querySelector('[data-response-code]')?.value ?? '')
    const imp = await mo.evaluate((c) => window.bento.importResponses([c]), code)
    ok(imp?.added === 1, `the sealed response comes home (${JSON.stringify(imp)})`)

    // Results: the Individual view
    await mo.locator('[data-tab="results"]').click()
    const R = mo.locator('#fm-panel-results')
    await R.locator('.fm-res-tab', { hasText: 'Individual' }).click()
    const one = await mo.evaluate(() => {
      const card = document.querySelector('.fm-res-one')
      return {
        text: card?.innerText ?? '',
        score: card?.querySelector('[data-var="s"] dd')?.textContent ?? '',
        dl: card?.querySelectorAll('[data-k^="dl:w-file"]').length ?? 0,
        sig: card?.querySelectorAll('[data-sig]').length ?? 0,
        report: card?.querySelectorAll('[data-k="one-report"]').length ?? 0,
      }
    })
    ok(one.text.includes('German') && one.score === '5' && one.text.includes('Hidden field: source') && one.text.includes('mail') && one.text.includes('Which pet, [Q1]?'),
      `Individual: the language, the calculation, the hidden field by its link name, a recall token as [Q1] (${JSON.stringify(one.text.slice(0, 300))})`)
    ok(one.dl === 1 && one.sig === 1 && !one.text.includes(B64) && one.report === 1,
      `Individual: the file as a Download button and the signature drawn, never the bytes; the table's Score report… is here too (${JSON.stringify({ ...one, text: undefined })})`)
    await R.locator('[data-k="one-report"]').click()
    const rep = await mo.evaluate(() => document.querySelector('[data-score-report]')?.innerText ?? '')
    ok(rep.includes('Ada L') && rep.includes('badge.txt') && rep.includes('Which pet, Ada?') && !rep.includes(B64) && !rep.includes('typed:') && !/\bmail\b|Hidden field/.test(rep),
      `the score report: the signature and the file by name, the recalled label with this person's answer, no hidden field (${JSON.stringify(rep.slice(0, 240))})`)
    await mo.keyboard.press('Escape')

    // the filter: the computed and Language columns stay in the CSV, signatures follow it
    await R.locator('.fm-res-tab', { hasText: 'Summary' }).click()
    await R.locator('.fm-res-filter select').first().selectOption('w-pet')
    await R.locator('.fm-res-filter select').nth(1).selectOption('d')
    const csvDog = await mo.evaluate(() => window.bento.toCSV())
    const sigsDog = await R.locator('.fm-res-sigs li').count()
    await R.locator('.fm-res-filter select').nth(1).selectOption('c')
    const csvCat = await mo.evaluate(() => window.bento.toCSV())
    const sigsCat = await R.locator('.fm-res-sigs li').count()
    const head = csvDog.split('\r\n')[0]
    ok(head.includes('language') && head.includes('Score') && csvDog.split('\r\n')[1]?.includes(',de,') && csvDog.split('\r\n')[1]?.endsWith(',5') && !csvDog.includes(B64)
      && csvCat.split('\r\n').filter(Boolean).length === 1,
    `filter x calculations x languages x files: the CSV under the filter keeps the Language and Score columns, the file by name (${JSON.stringify(csvDog.slice(0, 200))})`)
    ok(sigsDog === 1 && sigsCat === 0, `a signature question's summary follows the filter (${sigsDog} with Dog, ${sigsCat} with Cat)`)
    await R.locator('.fm-res-filter select').first().selectOption('')

    // Present results: headings read as on screen; "?" stays out of the presentation
    await R.locator('[data-k="present"]').click()
    await mo.waitForSelector('[data-present]', { timeout: 5000 })
    const heads = []
    for (let i = 0; i < 8; i++) {
      const hh = await mo.evaluate(() => document.querySelector('[data-present] .fm-pr-h')?.textContent ?? '')
      if (hh) heads.push(hh)
      await mo.keyboard.press('ArrowRight')
    }
    await mo.keyboard.press('Shift+Slash')
    const sheetInPresent = await mo.locator('[data-shortcuts]').count()
    ok(heads.length >= 3 && heads.every((x) => !x.includes('{{')) && heads.includes('Which pet, [Q1]?') && !heads.some((x) => /source|Hidden field/.test(x)),
      `present x recall x hidden fields: slide headings read [Q1], never a token, and the hidden field has no slide (${JSON.stringify(heads)})`)
    ok(sheetInPresent === 0, '"?" while presenting does not open the shortcuts sheet behind the presentation')
    await mo.keyboard.press('Escape')
    await mo.waitForFunction(() => !document.querySelector('[data-present]'), null, { timeout: 3000 }).catch(() => {})
    await mo.locator('[data-tab="results"]').focus()
    await mo.keyboard.press('Shift+Slash')
    const groups = await mo.evaluate(() => [...document.querySelectorAll('.bkd-card [data-shortcuts] h3')].map((x) => x.textContent))
    const rows = await mo.evaluate(() => document.querySelector('.bkd-card [data-shortcuts]')?.textContent ?? '')
    ok(groups.includes('Results') && groups.includes('Presenting results') && rows.includes('Individual'),
      `the shortcuts sheet on Results lists Individual's paging and the presentation's keys (${JSON.stringify(groups)})`)
    await mo.keyboard.press('Escape')

    // a collector: one person's language, answers and confirmation never reach the next
    const colFile = join(tmp, 'meet2-collector.bento.html')
    writeFileSync(colFile, await mo.evaluate(() => window.bento.serializeCollector()))
    const cp = await deCtx.newPage()
    cp.setDefaultTimeout(5000)
    watch(cp, 'meet2 collector')
    await cp.goto(`${pathToFileURL(colFile).href}#source=kiosk`)
    await cp.waitForFunction(() => window.bento?.doc)
    const first = await cp.locator('.fm-lang').inputValue()
    await cp.locator('.fm-lang').selectOption('en')
    await pastStart(cp)
    await cp.locator('[data-item="w-name"] input').fill('Bo')
    await cp.locator('[data-item="w-pet"] label', { hasText: 'Cat' }).click()
    await cp.locator('[data-fill] button[type="submit"]').click()
    await cp.waitForSelector('[data-next-person]', { timeout: 6000 })
    await cp.waitForFunction(() => !document.querySelector('[data-next-person]')?.disabled, null, { timeout: 6000 }).catch(() => {})
    const conf = await cp.evaluate(() => document.querySelector('.fm-fill-done')?.innerText ?? '')
    // the ending's number stays, as a practice quiz's score does on a collector;
    // a recalled answer does not (DECISIONS.md, recall)
    ok(conf.startsWith('Done ___') && !conf.includes('Bo') && !conf.includes('{{'),
      `collector x recall: the confirmation recalls nobody's answer, for whoever comes next (${JSON.stringify(conf.slice(0, 120))})`)
    await cp.locator('[data-next-person]').click()
    await cp.waitForFunction(() => !!document.querySelector('[data-item="w-name"] input'), null, { timeout: 4000 }).catch(() => {})
    const next = await cp.evaluate(() => ({
      lang: document.querySelector('.fm-lang')?.value ?? '',
      name: document.querySelector('[data-item="w-name"] input')?.value ?? null,
      pet: document.querySelector('[data-item="w-pet"]')?.textContent ?? '',
      sealed: window.bento.doc.sealed?.length ?? 0,
      focus: document.activeElement?.tagName ?? '',
    }))
    ok(first === 'de' && next.lang === 'de' && next.name === '' && next.pet.includes('Welches Tier, ___?') && next.sealed === 1,
      `collector x languages: Next person starts in the language it opened in, blank, with nothing recalled (${JSON.stringify(next)})`)
    await cp.close()
    await fp.close()
    await mo.close()
  } catch (e) {
    ok(false, `where the features meet (2) ran to the end (${e.message.split('\n')[0]})`)
  }

  // ---- 28. Draft with AI, by keyboard alone
  {
    const SHOTS = process.env.FORM_SHOTS
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {})
    await owner.bringToFront()
    // the picnic's questions again: the sections between left the owner file
    // holding other forms' questions, which no picnic response answers. Its
    // identity, key and responses stay (loadDoc keeps them).
    await owner.evaluate((c) => {
      const d = window.bento.doc
      const { copy: _mark, ...rest } = c
      return window.bento.loadDoc({ ...rest, docId: d.docId, collect: d.collect, responses: d.responses })
    }, copy)
    const live = () => owner.evaluate(() => {
      const d = window.bento.doc
      return { docId: d.docId, collect: JSON.stringify(d.collect), responses: JSON.stringify(d.responses ?? {}), pages: JSON.stringify(d.pages), title: d.title,
        n: Object.keys(d.responses ?? {}).length, qs: d.pages.flatMap((p) => p.items).filter((i) => i.type !== 'note').map((i) => i.id) }
    })
    const before = await live()
    const DIALOG = '.bkd-card [data-ai-draft]'
    const openDraft = async () => {
      await owner.keyboard.press('Escape')
      await owner.locator('button[aria-haspopup="menu"][aria-label="More"]').first().focus()
      await owner.keyboard.press('ArrowDown')
      for (let i = 0; i < 40; i++) {
        const at = await owner.evaluate(() => document.activeElement?.textContent ?? '')
        if (at.startsWith('Draft with AI')) break
        await owner.keyboard.press('ArrowDown')
      }
      await owner.keyboard.press('Enter')
      return owner.locator(DIALOG).waitFor({ timeout: 3000 }).then(() => true, () => false)
    }
    const opened = await openDraft()
    ok(opened && await owner.evaluate(() => document.activeElement?.classList.contains('fm-ai-desc')),
      'the menu opens "Draft with AI" by keyboard, with focus in the description')
    if (opened) {
    const DESC = 'a 5-question feedback form for a cooking class'
    await owner.keyboard.type(DESC)
    // to the mode radios, pick "Improve this form", back to the description, on to Copy prompt
    await owner.keyboard.press('Shift+Tab')
    await owner.keyboard.press('ArrowRight')
    const mode = await owner.evaluate(() => document.querySelector('.fm-ai input[value="improve"]').checked)
    await owner.keyboard.press('Tab')
    await owner.keyboard.press('Tab')
    await owner.keyboard.press('Enter')
    await owner.waitForFunction(() => document.querySelector('.fm-ai-note')?.textContent, null, { timeout: 3000 }).catch(() => {})
    const prompt = await owner.evaluate(async () => {
      const out = document.querySelector('.fm-ai-prompt')
      if (!out.hidden) return out.value
      try { return await navigator.clipboard.readText() } catch { return out.value }
    })
    ok(mode && prompt.includes(DESC) && prompt.includes(`"${before.qs[0]}"`) && prompt.includes('"rating"') && /ONE JSON OBJECT ONLY/.test(prompt),
      `Copy prompt hands over the description, the format and (Improve) the current form (${prompt.length} chars)`)
    const priv = JSON.parse(before.collect).priv
    ok(!!priv && !prompt.includes(priv) && !prompt.includes(before.docId) && !Object.keys(JSON.parse(before.responses)).some((rid) => prompt.includes(rid)),
      'and the prompt carries no private key, no docId and no responses')

    // a fenced reply that tries to take the file over
    const keepId = before.qs[0]
    const draft = { format: 'bento/form', version: 1, title: 'Cooking class feedback', docId: 'not-this-one',
      collect: { v: 1, pub: 'EVIL', priv: 'EVIL' }, responses: { zz: { rid: 'zz', at: 1, rev: 'r', answers: {} } },
      pages: [{ id: 'p1', items: [
        { id: keepId, type: 'text', label: 'Your name' },
        { id: 'qr', type: 'rating', label: 'How was the class?', max: 5, required: true },
        { id: 'qo', type: 'paragraph', label: '<img src=x onerror="window.__pwned=1">' },
      ] }, { id: 'p2', items: [{ id: 'qm', type: 'choice', label: 'Again?', options: [{ id: 'o1', label: 'Yes' }] }] }] }
    await owner.locator('.fm-ai-reply').focus()
    await owner.keyboard.insertText(`Here you go!\n\n\`\`\`json\n${JSON.stringify(draft, null, 2)}\n\`\`\`\n\nWant changes?`)
    const pv = await owner.evaluate(() => ({ text: document.querySelector('.fm-ai-preview').innerText, hidden: document.querySelector('.fm-ai-preview').hidden,
      img: document.querySelectorAll('.fm-ai-preview img').length, off: document.querySelector('.fm-ai-replace').disabled }))
    ok(!pv.hidden && /Cooking class feedback/.test(pv.text) && /Pages: 2 · Questions: 4/.test(pv.text) && !pv.off,
      `the pasted fenced reply previews its title and counts (${JSON.stringify(pv.text.slice(0, 80))})`)
    ok(/Again\? needs at least two options/.test(pv.text) && /Ignored from the answer: docId, collect, responses/.test(pv.text) && pv.img === 0,
      'the preview says what lint found and what was ignored, and markup stays text')
    if (SHOTS) await owner.screenshot({ path: `${SHOTS}/aidraft-desktop.png` })
    // Replace: the first press warns, by count, about answers no question shows any more
    await owner.locator('.fm-ai-replace').focus()
    await owner.keyboard.press('Enter')
    const warn = await owner.evaluate(() => ({ w: document.querySelector('.fm-ai-warn').hidden ? '' : document.querySelector('.fm-ai-warn').textContent, open: !!document.querySelector('.fm-ai'), btn: document.querySelector('.fm-ai-replace').textContent }))
    const after0 = await live()
    ok(before.n > 0 && warn.open && /^\d+ responses answered questions this draft drops/.test(warn.w) && warn.btn === 'Replace anyway' && after0.pages === before.pages,
      `with ${before.n} responses on file, Replace first warns with the count and changes nothing ("${warn.w.slice(0, 50)}")`)
    await owner.keyboard.press('Enter')
    const after = await live()
    ok(after.pages !== before.pages && after.title === 'Cooking class feedback' && after.qs.join() === `${keepId},qr,qo,qm`,
      'Replace anyway puts the draft\'s questions in')
    ok(after.docId === before.docId && after.collect === before.collect && after.responses === before.responses,
      'and keeps this file\'s docId, key and responses, whatever the reply said')
    ok(await owner.evaluate(() => !window.__pwned && !document.querySelector('.fm-ai')) && /Questions replaced/.test(await owner.locator('.fm-status').innerText()),
      'the dialog closes, the status says so, and nothing in the reply ran')
    ok(await owner.evaluate(() => document.activeElement?.getAttribute('aria-haspopup') === 'menu'),
      'and focus lands back on the menu that opened it, not on the page body')
    await owner.locator('.fm-bar-btn[aria-label="Undo"], .fm-bar-btn[title="Undo"]').first().click()
    const undone = await live()
    ok(undone.pages === before.pages && undone.title === before.title && undone.docId === before.docId && undone.responses === before.responses,
      'one Undo brings the old questions back, responses untouched')

    // a malformed reply shows the error and changes nothing
    await openDraft()
    await owner.locator('.fm-ai-reply').focus()
    await owner.keyboard.insertText('```json\n{ "title": "Broken", "pages": "lots" }\n```')
    const err = await owner.evaluate(() => ({ p: document.querySelector('.bkd-card [role=alert].fm-dialog-problem').textContent, off: document.querySelector('.fm-ai-replace').disabled && document.querySelector('.fm-ai-asnew').disabled }))
    await owner.locator('.fm-ai-replace').click({ force: true }).catch(() => {})
    await owner.locator('.fm-ai-reply').fill('{ "title": "half')
    const err2 = await owner.evaluate(() => document.querySelector('.bkd-card [role=alert].fm-dialog-problem').textContent)
    await owner.keyboard.press('Escape')
    const still = await live()
    ok(/not a form this file can use: .*no pages/.test(err.p) && err.off && /No JSON object/.test(err2) && still.pages === before.pages && still.title === before.title,
      `a malformed reply shows the error, offers no button and changes nothing ("${err.p}" / "${err2}")`)

    // the answer key: said before Copy prompt when the prompt will hold it, and only then
    const keyed = async (withKey) => {
      const was = await owner.evaluate((k) => {
        const old = structuredClone(window.bento.doc)
        const d = structuredClone(old)
        d.quiz = { on: true }
        if (k) d.pages[0].items.push({ id: 'zz-key', type: 'text', label: 'Capital of France?', points: 1, correct: ['Paris-the-key'] })
        window.bento.loadDoc(d)
        return old
      }, withKey)
      await openDraft()
      const look = () => owner.evaluate(() => {
        const n = document.querySelector('.fm-ai-key'), c = document.querySelector('.fm-ai-copy')
        return { seen: !!n && n.getBoundingClientRect().height > 0 ? n.textContent : '', said: c.getAttribute('aria-describedby') === n?.id, above: !!n && n.getBoundingClientRect().bottom <= c.getBoundingClientRect().top + 1 }
      })
      const fresh = await look()
      await owner.locator('.fm-ai input[value="improve"]').check()
      const better = await look()
      await owner.locator('.fm-ai-copy').click()
      const prompt = await owner.locator('.fm-ai-prompt').evaluate((e) => e.value)
      await owner.locator('.fm-ai input[value="new"]').check()
      const again = await look()
      await owner.keyboard.press('Escape')
      await owner.evaluate((d) => window.bento.loadDoc(d), was)
      return { fresh, better, again, holds: prompt.includes('Paris-the-key') }
    }
    const k1 = await keyed(true), k0 = await keyed(false)
    ok(/includes the correct answers\. They go to whichever assistant/.test(k1.better.seen) && k1.better.said && k1.better.above && k1.holds && !k1.fresh.seen && !k1.again.seen && !k1.again.said,
      `with an answer key, "Improve this form" says above Copy prompt, and to a screen reader, that the prompt includes it, as it does; "New form" does not (${JSON.stringify(k1)})`)
    ok(!k0.better.seen && !k0.better.said && !k0.holds, `with no answer key there is no such sentence (${JSON.stringify(k0)})`)

    // right to left: the JSON boxes stay left to right, the draft's title follows its own script
    await owner.evaluate(() => { document.documentElement.dir = 'rtl' })
    await openDraft()
    await owner.locator('.fm-ai-reply').fill(JSON.stringify({ title: 'استبيان الطبخ', pages: [{ id: 'p1', items: [{ id: 'a', type: 'text', label: 'A' }] }] }))
    const rtl = await owner.evaluate(() => {
      const reply = document.querySelector('.fm-ai-reply'), title = document.querySelector('.fm-ai-title'), card = document.querySelector('.bkd-card').getBoundingClientRect()
      const r = document.createRange(); r.selectNodeContents(title); const tr = r.getBoundingClientRect()
      return { reply: getComputedStyle(reply).direction, card: getComputedStyle(document.querySelector('.fm-ai')).direction, titleRight: Math.round(card.right - tr.right) }
    })
    await owner.keyboard.press('Escape')
    const back = await owner.evaluate(() => document.activeElement?.getAttribute('aria-haspopup'))
    await owner.evaluate(() => { document.documentElement.dir = 'ltr' })
    ok(rtl.card === 'rtl' && rtl.reply === 'ltr' && rtl.titleRight < 60 && back === 'menu',
      `under dir=rtl the dialog is right to left, the reply box stays left to right, an Arabic title sits at the right edge, and Escape returns focus to the menu (${JSON.stringify(rtl)}, ${back})`)

    // the phone
    await owner.setViewportSize({ width: 390, height: 844 })
    await openDraft()
    await owner.locator('.fm-ai-reply').fill(JSON.stringify(draft))
    const fit = await owner.evaluate(() => {
      const card = document.querySelector('.bkd-card').getBoundingClientRect()
      const btns = [...document.querySelectorAll('.bkd-card .bkd-actions button, .fm-ai-copy, .fm-ai-mode')].map((b) => b.getBoundingClientRect())
      return { left: card.left, right: card.right, scroll: document.documentElement.scrollWidth, minH: Math.min(...btns.map((b) => b.height)), out: btns.filter((b) => b.right > 390.5 || b.left < -0.5).length }
    })
    if (SHOTS) await owner.screenshot({ path: `${SHOTS}/aidraft-mobile.png` })
    ok(fit.left >= 0 && fit.right <= 390 && fit.scroll <= 390 && fit.out === 0 && fit.minH >= 44,
      `at 390x844 the dialog fits, nothing scrolls sideways and every control is 44px tall (${JSON.stringify(fit)})`)
    await owner.keyboard.press('Escape')
    await owner.setViewportSize({ width: 1280, height: 900 })
    } else await owner.keyboard.press('Escape')
  }

  // ---- 29. the owner's Preview at a device's size
  // Desktop | Tablet | Mobile, chosen by keyboard: the Mobile screen is 390px
  // wide by measurement and fill lays out inside it as on a 390px phone (the
  // grid becomes one group per row, the ranking's buttons share a row under
  // the name, the narrow title), nothing scrolls sideways, an answer typed in
  // the preview survives a change of device, Dark repaints the screen only,
  // the choice outlives a reload, and the document never hears of any of it.
  {
    const devCtx = await newContext()
    // a build without the preview fails these rows quickly rather than waiting out the defaults
    devCtx.setDefaultTimeout(5000)
    const dev = await devCtx.newPage()
    watch(dev, 'device preview')
    const DEV_DOC = {
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-00000000de71', title: 'Sizes',
      pages: [{ id: 'p1', items: [
        { id: 'd-name', type: 'text', label: 'Name' },
        { id: 'd-rk', type: 'ranking', label: 'Order', options: [{ id: 'a', label: 'Tea' }, { id: 'b', label: 'Coffee' }] },
        { id: 'd-g', type: 'matrix', label: 'Grid', rows: [{ id: 'r1', label: 'Food' }, { id: 'r2', label: 'Venue' }], options: [{ id: 'c1', label: 'Bad' }, { id: 'c2', label: 'Good' }] },
      ] }],
    }
    const open = async () => {
      await dev.waitForFunction(() => window.bento?.doc)
      await dev.evaluate((d) => window.bento.loadDoc({ ...d, collect: { ...window.bento.doc.collect } }), DEV_DOC)
      await dev.locator('[data-tab="preview"]').click()
      await dev.waitForSelector('[data-fill]')
    }
    /** what the preview looks like now, all by measurement */
    const measure = () => dev.evaluate(() => {
      const rect = (el) => (el ? el.getBoundingClientRect() : null)
      const screen = document.querySelector('.fm-dev-screen')
      const g = document.querySelector('[data-item="d-g"]')
      const row = document.querySelector('[data-item="d-rk"] .fm-fill-rank-row')
      const name = rect(row?.querySelector('.fm-fill-rank-name'))
      const btns = [...(row?.querySelectorAll('.fm-fill-rank-btn') ?? [])].map(rect)
      const radios = [...document.querySelectorAll('[role="radiogroup"] [role="radio"]')]
      return {
        checked: radios.filter((r) => r.getAttribute('aria-checked') === 'true').map((r) => r.dataset.device),
        radios: radios.length,
        focused: document.activeElement?.dataset?.device ?? null,
        screenW: Math.round(rect(screen)?.width ?? -1),
        overflow: screen ? screen.scrollWidth - screen.clientWidth : -1,
        pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
        tables: g?.querySelectorAll('table').length ?? -1,
        groups: g?.querySelectorAll('fieldset fieldset').length ?? -1,
        // stacked: both buttons on one row under the name, sharing it evenly
        rankStacked: !!name && btns.length === 2 && btns[0].top >= name.bottom - 1 && Math.abs(btns[0].top - btns[1].top) < 1
          && Math.abs(btns[0].width - btns[1].width) < 1,
        rankBeside: !!name && btns.length === 2 && btns[0].top < name.bottom && btns[0].left > name.left,
        rankBtnH: Math.min(...btns.map((b) => b.height)),
        titlePx: parseFloat(getComputedStyle(document.querySelector('.fm-fill-title') ?? document.body).fontSize),
        scheme: screen?.dataset.scheme ?? null,
        screenBg: screen ? getComputedStyle(screen).backgroundColor : '',
        bodyBg: getComputedStyle(document.body).backgroundColor,
        pressed: document.querySelector('.fm-dev-dark')?.getAttribute('aria-pressed') ?? null,
        optH: Math.min(...[...radios, document.querySelector('.fm-dev-dark')].filter(Boolean).map((b) => b.getBoundingClientRect().height)),
      }
    })
    try {
      await dev.goto(SHELL)
      await open()
      const docBefore = await dev.evaluate(() => JSON.stringify(window.bento.doc))
      const desk = await measure()
      ok(desk.radios === 3 && desk.checked.join() === 'desktop' && desk.tables === 1 && desk.groups === 0 && desk.rankBeside && desk.titlePx === 28,
        `Preview opens at Desktop: a Desktop | Tablet | Mobile radio group, the grid a table, the ranking's buttons beside the name (${JSON.stringify(desk)})`)

      await dev.locator('[data-item="d-name"] input').fill(NAME)
      // keyboard only: the group is one tab stop, and arrows move and select
      await dev.locator('.fm-dev-opt[aria-checked="true"]').focus()
      await dev.keyboard.press('ArrowRight')
      await dev.keyboard.press('ArrowRight')
      await dev.waitForFunction(() => document.querySelectorAll('[data-item="d-g"] fieldset fieldset').length === 2, null, { timeout: 3000 })
      const mob = await measure()
      ok(mob.checked.join() === 'mobile' && mob.focused === 'mobile' && mob.screenW === 390,
        `two presses of ArrowRight choose Mobile and keep focus on it; the screen is 390px wide by getBoundingClientRect (${mob.screenW})`)
      ok(mob.tables === 0 && mob.groups === 2 && mob.rankStacked && !mob.rankBeside && mob.titlePx === 22 && mob.rankBtnH >= 44,
        `inside it fill lays out as on a 390px phone at a 1280px window: grid one group per row, ranking buttons stacked under the name, 22px title, 44px targets (${JSON.stringify(mob)})`)
      ok(mob.overflow <= 0 && mob.pageOverflow <= 0, `nothing scrolls sideways inside the screen or on the page (${mob.overflow}, ${mob.pageOverflow})`)
      ok(await dev.locator('[data-item="d-name"] input').inputValue() === NAME, 'an answer typed in the preview survives the change of device')

      await dev.keyboard.press('ArrowLeft')
      await dev.waitForFunction(() => document.querySelectorAll('[data-item="d-g"] table').length === 1, null, { timeout: 3000 })
      const tab = await measure()
      ok(tab.checked.join() === 'tablet' && tab.screenW === 768 && tab.tables === 1 && tab.overflow <= 0,
        `ArrowLeft goes back to Tablet: 768px, wide enough for the grid's table (${JSON.stringify({ c: tab.checked, w: tab.screenW, t: tab.tables })})`)
      await dev.keyboard.press('ArrowRight')

      // the arrows wrap both ways, and follow the reading direction
      const onNow = () => dev.evaluate(() => [document.querySelector('.fm-dev-opt[aria-checked="true"]')?.dataset.device, document.activeElement?.dataset?.device].join('/'))
      await dev.keyboard.press('Home')
      const atHome = await onNow()
      await dev.keyboard.press('ArrowLeft')
      const wrapBack = await onNow()
      await dev.evaluate(() => { document.documentElement.dir = 'rtl' })
      await dev.keyboard.press('ArrowLeft')
      const rtlNext = await onNow()
      await dev.keyboard.press('ArrowRight')
      const rtlBack = await onNow()
      await dev.evaluate(() => { document.documentElement.dir = 'ltr' })
      ok(atHome === 'desktop/desktop' && wrapBack === 'mobile/mobile' && rtlNext === 'desktop/desktop' && rtlBack === 'mobile/mobile',
        `Home goes to Desktop; ArrowLeft from Desktop wraps to Mobile; right to left, ArrowLeft goes on to Desktop and ArrowRight back to Mobile (${[atHome, wrapBack, rtlNext, rtlBack].join(', ')})`)

      // Dark: the next tab stop, toggled with the keyboard
      const lightBg = (await measure()).screenBg
      await dev.keyboard.press('Tab')
      ok(await dev.evaluate(() => document.activeElement?.classList.contains('fm-dev-dark')), 'Tab moves from the group to the Dark toggle')
      await dev.keyboard.press('Space')
      const drk = await measure()
      ok(drk.pressed === 'true' && drk.scheme === 'dark' && drk.screenBg !== lightBg && drk.bodyBg !== drk.screenBg,
        `Dark repaints the screen and not the owner's chrome (${JSON.stringify({ lightBg, dark: drk.screenBg, body: drk.bodyBg })})`)

      const docAfter = await dev.evaluate(() => JSON.stringify(window.bento.doc))
      const saved = await dev.evaluate(() => window.bento.serialize())
      ok(docAfter === docBefore && !/fm-dev|"device"|bento-form-preview/.test(docAfter) && !saved.includes('bento-form-preview'),
        'nothing about the preview size or scheme is written to the document')
      const stored = await dev.evaluate(() => localStorage.getItem('bento-form-preview'))
      ok(stored === JSON.stringify({ device: 'mobile', dark: true }), `the choice is this viewer's, in localStorage (${stored})`)

      await dev.reload()
      await open()
      const back = await measure()
      ok(back.checked.join() === 'mobile' && back.screenW === 390 && back.groups === 2 && back.rankStacked && back.scheme === 'dark' && back.pressed === 'true',
        `after a reload Preview opens at Mobile, dark, already laid out narrow (${JSON.stringify(back)})`)

      // the owner on a phone: the controls fit, take a finger, and nothing scrolls sideways
      await dev.setViewportSize({ width: 390, height: 844 })
      await dev.waitForFunction(() => document.documentElement.scrollWidth <= window.innerWidth, null, { timeout: 3000 }).catch(() => {})
      const phone = await measure()
      ok(phone.pageOverflow <= 0 && phone.overflow <= 0 && phone.optH >= 44 && phone.screenW <= 390 && phone.screenW > 300 && phone.groups === 2,
        `on a 390x844 phone the preview fits the width, its controls are 44px tall, fill stays narrow (${JSON.stringify(phone)})`)
      if (process.env.FORM_SHOTS) {
        await dev.screenshot({ path: join(process.env.FORM_SHOTS, 'devicepreview-phone.png') })
        await dev.setViewportSize({ width: 1280, height: 900 })
        await dev.locator('.fm-dev-dark').click()
        await dev.screenshot({ path: join(process.env.FORM_SHOTS, 'devicepreview-mobile.png') })
        await dev.locator('.fm-dev-opt[data-device="tablet"]').click()
        await dev.screenshot({ path: join(process.env.FORM_SHOTS, 'devicepreview-tablet.png') })
      }
    } catch (e) {
      ok(false, `the device preview could not be driven: ${e.message.split('\n')[0]}`)
    }
  }

  // ---- 30. "Email my response": the address the owner chose, a mailto: link
  //      carrying only the sealed code, and the email pasted back whole.
  //      Short timeouts: a missing control is a red row, never a hung rig.
  try {
    const SHOTS = process.env.FORM_SHOTS || ''
    const RETURN_TO = 'answers+picnic@example.org'
    const mo = await newContext()
    mo.setDefaultTimeout(5000)
    const own = await mo.newPage()
    watch(own, 'returnmail owner')
    await own.goto(SHELL)
    await own.waitForFunction(() => !!window.bento?.doc?.collect?.priv, null, { timeout: 8000 })
    // Build, keyboard only: the form's row in the outline (its Form tab), then the field
    await outlineTo(own, 'form')
    const field = own.locator('[data-k="form|returnTo"]')
    ok(await field.count() === 1 && await field.getAttribute('type') === 'email',
      'Build has a "Responses come back to" email field')
    await field.focus()
    await own.keyboard.type('not an address?bcc=x')
    const badHint = await own.locator('#fm-returnto-hint').innerText()
    await field.fill('')
    await field.focus()
    await own.keyboard.type(RETURN_TO)
    const goodHint = await own.locator('#fm-returnto-hint').innerText()
    const stored = await own.evaluate(() => window.bento.doc.settings?.returnTo)
    ok(stored === RETURN_TO && /will not be offered/.test(badHint) && /only sealed text/.test(goodHint),
      `typing an address stores settings.returnTo, and the hint says when an address will not be offered (${JSON.stringify({ stored, badHint, goodHint })})`)
    if (SHOTS) await own.locator('.fmb-insp').screenshot({ path: join(SHOTS, 'returnmail-build.png') })

    // Results' empty state names it
    await own.locator('[data-tab="results"]').click()
    const emptyText = await own.locator('.fm-res-empty').innerText()
    ok(emptyText.includes(RETURN_TO), `Results' empty state says responses can arrive by email to the address ("${emptyText.split('\n').pop()}")`)

    // the owner's preview shows the action, switched off
    await own.locator('[data-tab="preview"]').click()
    await own.locator('[data-item="q-name"] input').fill(NAME)
    await own.locator('[data-item="q-coming"] label', { hasText: CHOICE }).click()
    for (let i = 0; i < 5; i++) {
      const next = own.locator('[data-fill] button', { hasText: /^Next$/ })
      if (await next.count() && await next.isVisible()) await next.click(); else break
    }
    await own.locator('[data-fill] button[type="submit"]').click()
    const demo = own.locator('[data-return-mail-demo]')
    ok(await demo.count() === 1 && await demo.isDisabled() && await own.locator('[data-return-mail]').count() === 0,
      'the owner\'s preview shows "Email my response" as a disabled demo, with no link')
    await own.locator('[data-tab="build"]').click()

    const copyHtml = await own.evaluate(() => window.bento.serializeCopy())
    const rmCopy = join(tmp, 'returnmail-form.bento.html')
    writeFileSync(rmCopy, copyHtml)

    // a phone, keyboard only
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
    phone.on('request', (r) => requests.push(r.url()))
    await phone.route(/^https?:/, (r) => r.abort())
    contexts.push(phone)
    phone.setDefaultTimeout(5000)
    /** Fill the copy by keyboard; `note` goes in the paragraph on page 2. */
    const fillByKeys = async (file, name, note, ctx = phone) => {
      const page = await ctx.newPage()
      watch(page, name)
      // the link is followed by an email app, not by this rig
      await page.addInitScript(() => document.addEventListener('click', (e) => {
        const a = e.target instanceof Element ? e.target.closest('a[href^="mailto:"]') : null
        if (a) { e.preventDefault(); window.__mailto = (window.__mailto ?? 0) + 1 }
      }))
      await page.goto(pathToFileURL(file).href)
      await page.waitForFunction(() => window.bento?.doc)
      await page.locator('[data-item="q-name"] input').focus()
      await page.keyboard.type(NAME)
      await page.locator('[data-item="q-coming"] input[type="radio"]').first().focus()
      await page.keyboard.press('Space')
      await page.locator('[data-item="q-name"] input').focus()
      await page.keyboard.press('Enter') // Next
      if (note) {
        await page.locator('[data-item="q-note"] textarea').focus()
        await page.keyboard.insertText(note)
      }
      await page.locator('[data-fill] button[type="submit"]').focus()
      await page.keyboard.press('Enter')
      await page.waitForSelector('[data-response-code]', { state: 'attached', timeout: 5000 }).catch(() => {})
      return page
    }

    const p1 = await fillByKeys(rmCopy, 'returnmail copy')
    const link = p1.locator('[data-return-mail]')
    const info = await p1.evaluate(() => {
      const a = document.querySelector('[data-return-mail]')
      const acts = a?.parentElement
      const r = a?.getBoundingClientRect()
      return {
        href: a?.getAttribute('href') ?? '', mode: a?.dataset.returnMail, text: a?.textContent ?? '',
        first: acts?.firstElementChild === a, code: document.querySelector('[data-response-code]')?.value ?? '',
        h: r?.height ?? 0, right: r?.right ?? 0, overflow: document.documentElement.scrollWidth > innerWidth,
        save: [...(acts?.children ?? [])].some((b) => /Save response file/.test(b.textContent)),
        copy: [...(acts?.children ?? [])].some((b) => /Copy response code/.test(b.textContent)),
      }
    })
    ok(await link.count() === 1 && info.first && info.mode === 'code' && info.text.includes(RETURN_TO) && info.save && info.copy,
      `after Submit in a form copy, the first action is "Email my response to ${RETURN_TO}", with Save and Copy still there (${info.text})`)
    ok(info.h >= 44 && info.right <= 390 && !info.overflow, `at 390 px it is a 44 px target and nothing scrolls sideways (${Math.round(info.h)} px tall, right edge ${Math.round(info.right)})`)
    await p1.keyboard.press('Tab')
    const tabbed = await p1.evaluate(() => document.activeElement?.hasAttribute('data-return-mail') && document.activeElement.matches(':focus-visible'))
    ok(tabbed, 'one Tab from the confirmation reaches it, with a visible focus')
    if (SHOTS) await p1.screenshot({ path: join(SHOTS, 'returnmail-done-390.png'), fullPage: true })

    const u = new URL(info.href)
    const to = decodeURIComponent(info.href.slice('mailto:'.length, info.href.indexOf('?')))
    const subject = u.searchParams.get('subject')
    const body = u.searchParams.get('body') ?? ''
    ok(u.protocol === 'mailto:' && to === RETURN_TO && JSON.stringify([...u.searchParams.keys()]) === '["subject","body"]' && /— response$/.test(subject ?? ''),
      `the link goes to the address with a subject and a body only (to ${to}; subject "${subject}")`)
    ok(body.includes(info.code) && !body.includes(NAME) && !body.includes(CHOICE),
      'its body holds the response code, and no answer in the clear')
    await p1.keyboard.press('Enter')
    ok(await p1.evaluate(() => window.__mailto) === 1, 'Enter on it follows the link (handed to the email app)')

    // the whole email, as an owner would paste it: headers, quoted-printable, soft breaks
    const qp = body.replace(/\r?\n/g, '\r\n').split('\r\n').map((l) => (l.match(/.{1,75}/g) ?? ['']).join('=\r\n')).join('\r\n')
    const email = `From: ${NAME} <ada@example.com>\r\nTo: ${RETURN_TO}\r\nSubject: ${subject}\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n${qp}`
    ok(!email.includes(info.code), 'the pasted email has the code broken across soft line breaks')
    await own.locator('[data-tab="results"]').click()
    await own.locator('.fm-res button', { hasText: 'Paste response codes…' }).click()
    await own.locator('.fm-res-codes').fill(email)
    await own.locator('.fm-res-paste button', { hasText: /^Add$/ }).click()
    await own.waitForFunction(() => Object.keys(window.bento.doc.responses ?? {}).length > 0, null, { timeout: 5000 }).catch(() => {})
    const got = await own.evaluate(() => ({ n: Object.keys(window.bento.doc.responses ?? {}).length, csv: window.bento.toCSV(), live: document.querySelector('.fm-res-live')?.textContent }))
    ok(got.n === 1 && got.csv.includes(NAME) && got.csv.includes(CHOICE),
      `the owner pastes the whole email into Results and the response comes in (${got.n}; "${got.live}")`)
    await p1.close()

    // too long for a link: the file goes first and the email asks for it
    const p2 = await fillByKeys(rmCopy, 'returnmail long', 'é'.repeat(2000))
    const long = await p2.evaluate(() => {
      const a = document.querySelector('[data-return-mail]')
      return { mode: a?.dataset.returnMail, len: a?.getAttribute('href')?.length ?? 0, code: document.querySelector('[data-response-code]')?.value.length ?? 0, note: document.querySelector('.fm-fill-mailnote')?.textContent ?? '' }
    })
    const dl = p2.waitForEvent('download', { timeout: 5000 }).catch(() => null)
    await p2.locator('[data-return-mail]').focus()
    await p2.keyboard.press('Enter')
    const download = await dl
    let fileCode = ''
    if (download) { const path = await download.path(); fileCode = path ? readFileSync(path, 'utf8') : '' }
    ok(long.mode === 'file' && long.code > 6000 && long.len < 1000 && /too long/.test(long.note),
      `a code too long for a link (${long.code} characters) gets a short link and says the file must be attached (link ${long.len})`)
    ok(!!download && /\.bento-response$/.test(download.suggestedFilename()) && fileCode.includes('"bento-form-response"') && await p2.evaluate(() => window.__mailto) === 1,
      `following it downloads the response file first (${download?.suggestedFilename()}), then hands over the link`)
    await p2.close()

    // Windows: Chromium opens no mailto: past 2,048 characters, so the file goes first there
    const win = await browser.newContext({ viewport: { width: 1024, height: 768 }, acceptDownloads: true,
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' })
    win.on('request', (r) => requests.push(r.url()))
    await win.route(/^https?:/, (r) => r.abort())
    contexts.push(win)
    win.setDefaultTimeout(5000)
    const pw = await fillByKeys(rmCopy, 'returnmail windows', '', win)
    const onWin = await pw.evaluate(() => {
      const a = document.querySelector('[data-return-mail]')
      return { mode: a?.dataset.returnMail, len: a?.getAttribute('href')?.length ?? 0, code: document.querySelector('[data-response-code]')?.value.length ?? 0, note: document.querySelector('.fm-fill-mailnote')?.textContent ?? '' }
    })
    const wdl = pw.waitForEvent('download', { timeout: 5000 }).catch(() => null)
    await pw.locator('[data-return-mail]').focus()
    await pw.keyboard.press('Enter')
    const wfile = await wdl
    ok(onWin.mode === 'file' && onWin.code < 6000 && onWin.len <= 2000 && /On this computer/.test(onWin.note) && !!wfile && await pw.evaluate(() => window.__mailto) === 1,
      `on Windows a short code (${onWin.code} characters) still goes the file way: a ${onWin.len}-character link, the file downloaded first (${wfile?.suggestedFilename()})`)
    await pw.close()

    // an address with injection characters, set via Replace from JSON: not offered
    const evil = 'owner@example.org?bcc=evil@example.com'
    const json = await own.evaluate((e) => JSON.stringify({ ...window.bento.doc, settings: { ...window.bento.doc.settings, returnTo: e } }), evil)
    await own.locator('.fm-bar button[aria-haspopup]').last().click()
    await own.getByRole('menuitem', { name: /Replace from JSON/ }).click()
    await own.locator('.fm-json').fill(json)
    await own.getByRole('button', { name: /^Replace$/ }).click()
    ok(await own.evaluate(() => window.bento.doc.settings?.returnTo) === evil, 'Replace from JSON sets an address with "?bcc=" in it')
    writeFileSync(rmCopy, await own.evaluate(() => window.bento.serializeCopy()))
    const p3 = await fillByKeys(rmCopy, 'returnmail evil')
    ok(await p3.locator('[data-response-code]').count() === 1 && await p3.locator('[data-return-mail]').count() === 0 && await p3.locator('.fm-fill-mailnote').count() === 0,
      'a form copy whose address carries injection characters is answered, and no email action is offered')
    await p3.close()

    // a collector never offers it
    await own.evaluate((a) => { window.bento.doc.settings.returnTo = a }, RETURN_TO)
    const rmCol = join(tmp, 'returnmail-collector.bento.html')
    writeFileSync(rmCol, await own.evaluate(() => window.bento.serializeCollector()))
    const cp = await mo.newPage()
    watch(cp, 'returnmail collector')
    await cp.goto(pathToFileURL(rmCol).href)
    await cp.waitForFunction(() => window.bento?.mode === 'collector')
    await pastStart(cp)
    ok(await cp.evaluate(() => window.bento.doc.settings?.returnTo) === RETURN_TO, 'the collector carries the address (it is a form copy)')
    await cp.locator('[data-item="q-name"] input').fill(NAME)
    await cp.locator('[data-item="q-coming"] label', { hasText: CHOICE }).click()
    for (let i = 0; i < 5; i++) {
      const next = cp.locator('[data-fill] button', { hasText: /^Next$/ })
      if (await next.count() && await next.isVisible()) await next.click(); else break
    }
    await cp.locator('[data-fill] button[type="submit"]').click()
    await cp.waitForSelector('[data-next-person]', { timeout: 8000 }).catch(() => {})
    ok(await cp.locator('[data-next-person]').count() === 1 && await cp.locator('[data-return-mail], [data-return-mail-demo]').count() === 0,
      'after Submit in a collector there is no email action')
    await cp.close()
  } catch (e) {
    ok(false, `"Email my response" rows stopped: ${String(e?.message ?? e).split('\n')[0]}`)
  }

  // ---- 31. kiosk mode on a collector: start screen, idle warning, return to the start
  // a step that cannot go on fails here as a row, and the rig goes on
  try {
    const { desk, docOf, fill, send } = collectorKit
    // the owner sets the timings in Build; out of bounds is brought within them.
    // Its own try: without the fields, the rows below still run (and say
    // what a build without kiosk mode does), each on its own.
    try {
      // the collector's timings are form settings: the Form tab
      await owner.bringToFront()
      await owner.locator('[data-tab="build"]').click({ timeout: 5000 })
      await outlineTo(owner, 'form')
      await owner.locator('[data-k="form|kioskIdle"]').fill('999', { timeout: 5000 })
      const clamped = await owner.evaluate(() => window.bento.doc.settings?.kioskIdle)
      await owner.locator('[data-k="form|kioskIdle"]').fill('2')
      await owner.locator('[data-k="form|kioskReturn"]').fill('5')
      const set = await owner.evaluate(() => ({ ...window.bento.doc.settings }))
      const bDoc = docOf(await owner.evaluate(() => window.bento.serializeCollector()))
      ok(clamped === 120 && set.kioskIdle === 2 && set.kioskReturn === 5 && bDoc?.settings?.kioskIdle === 2 && bDoc?.settings?.kioskReturn === 5,
        `Build sets the collector's idle minutes and return seconds, bounded, and the collector carries them (${JSON.stringify({ clamped, set: bDoc?.settings })})`)
      await owner.locator('[data-k="form|kioskIdle"]').fill('')
      await owner.locator('[data-k="form|kioskReturn"]').fill('')
      ok(await owner.evaluate(() => !('kioskIdle' in (window.bento.doc.settings ?? {})) && !('kioskReturn' in (window.bento.doc.settings ?? {}))),
        'emptied, the fields leave the defaults to the file (no key written)')
    } catch (e) {
      ok(false, `Build offers the collector's kiosk timings (${String(e.message ?? e).split('\n')[0]})`)
    }
    // the collector the rows below drive: 2 idle minutes, 5 seconds back
    const kHtml = await owner.evaluate(() => {
      const s = window.bento.doc.settings ?? {}
      const was = { ...s }
      window.bento.doc.settings = { ...s, kioskIdle: 2, kioskReturn: 5 }
      try { return window.bento.serializeCollector() } finally { window.bento.doc.settings = was }
    })
    const kDoc = docOf(kHtml)
    const kPath = join(tmp, 'kiosk-collector.bento.html')
    writeFileSync(kPath, kHtml)
    const kUrl = pathToFileURL(kPath).href
    const everything = (p) => p.evaluate(async () => {
      const out = [document.documentElement.outerHTML, JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage })]
      for (const { name } of await indexedDB.databases()) {
        const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
        for (const st of db.objectStoreNames) out.push(JSON.stringify(await new Promise((res) => { const r = db.transaction(st).objectStore(st).getAll(); r.onsuccess = () => res(r.result) })))
        db.close()
      }
      return out.join('\n')
    })
    /** A desk whose page clock the rig drives, on the kiosk collector, still on its start screen. */
    const kiosk = async (o, name, mobile = false) => {
      const x = await desk(o)
      await x.c.clock.install()
      const p = await x.c.newPage()
      watch(p, name)
      if (mobile) await p.setViewportSize({ width: 390, height: 844 })
      await p.goto(kUrl)
      await p.waitForFunction(() => window.bento?.mode === 'collector')
      return { x, p }
    }
    const count = (p) => p.locator('[data-kiosk-count]').innerText().catch(() => '(no start screen)')
    const onStart = (p) => p.locator('[data-kiosk-start]').count().then((n) => n === 1)

    // idle: on a phone, by keyboard alone
    {
      const { x, p } = await kiosk({}, 'kiosk idle', true)
      const first = await p.evaluate(() => ({
        start: !!document.querySelector('[data-kiosk-start]'), form: !!document.querySelector('[data-fill]'),
        title: document.querySelector('[data-kiosk-start] h1')?.textContent,
        focus: document.activeElement?.hasAttribute('data-kiosk-go') ?? false,
        go: document.querySelector('[data-kiosk-go]')?.getBoundingClientRect().height ?? 0,
        wide: document.documentElement.scrollWidth <= window.innerWidth,
      }))
      ok(first.start && !first.form && first.title === kDoc.title && first.focus && first.go >= 44 && first.wide && /: 0$/.test(await count(p)),
        `a collector opens on its start screen: the title, a focused Start of ${first.go}px, the count of responses and no form, within 390px (${JSON.stringify(first)})`)
      await p.keyboard.press('Enter')
      await p.waitForSelector('[data-fill]')
      const SECRET = 'Kiosk Walked-Away'
      await p.locator('[data-item="q-name"] input').focus()
      await p.keyboard.type(SECRET)
      await p.locator('.fm-lang').selectOption('de')
      await p.locator('[data-item="q-name"] input').focus()
      await p.evaluate(() => {
        window.__scrolls = 0
        window.addEventListener('scroll', () => { window.__scrolls++ }, true)
        window.scrollTo(0, document.documentElement.scrollHeight)
      })
      // a scroll event is dispatched on a later rendering step, which this
      // clock drives: the threshold counts from there
      for (let i = 0; i < 100 && !await p.evaluate(() => window.__scrolls > 0); i++) await p.clock.runFor(50)
      await p.clock.runFor(1000)
      await p.clock.runFor(2 * 60_000 - 3000)
      const early = await p.locator('[data-kiosk-idle]').count()
      await p.clock.runFor(3000)
      const warned = await p.evaluate(() => ({
        up: !!document.querySelector('[data-kiosk-idle] [role="alertdialog"]'),
        focus: document.activeElement?.hasAttribute('data-kiosk-here') ?? false,
        inert: document.querySelector('.fm-fillpage')?.inert === true,
        left: document.querySelector('[data-kiosk-left]')?.textContent,
        card: (() => { const r = document.querySelector('.fm-kiosk-card')?.getBoundingClientRect(); return r ? r.left >= 0 && r.right <= window.innerWidth : false })(),
      }))
      ok(early === 0 && warned.up && warned.focus && warned.inert && Number(warned.left) >= 28 && Number(warned.left) <= 30 && warned.card,
        `after the owner's 2 idle minutes, and not before, "Are you still there?" covers the form with a 30 second countdown, its button focused (${JSON.stringify({ early, ...warned })})`)
      await p.clock.runFor(10_000)
      await p.keyboard.press('Enter')
      const kept = await p.evaluate(() => ({ gone: !document.querySelector('[data-kiosk-idle]'), name: document.querySelector('[data-item="q-name"] input')?.value, inert: document.querySelector('.fm-fillpage')?.inert }))
      ok(warned.up && kept.gone && kept.name === SECRET && kept.inert === false, `"I'm still here" (Enter) keeps the answers and the form (${JSON.stringify(kept)})`)
      await p.clock.runFor(2 * 60_000 + 31_000)
      await p.waitForSelector('[data-kiosk-start]', { timeout: 3000 }).catch(() => {})
      const after = await p.evaluate(() => ({
        start: !!document.querySelector('[data-kiosk-start]'), fields: document.querySelectorAll('[data-fill], [data-item], input:not([type="checkbox"])').length,
        lang: document.documentElement.lang, stored: localStorage.getItem('bento-lang'), y: window.scrollY,
        focus: document.activeElement?.hasAttribute('data-kiosk-go') ?? false, warn: !!document.querySelector('[data-kiosk-idle]'),
      }))
      const all = await everything(p)
      ok(after.start && after.fields === 0 && !after.warn && !all.includes(SECRET) && after.lang === 'en' && after.stored === 'en' && after.y === 0 && after.focus,
        `left alone, the form clears itself: back on the start screen in the device's language, scrolled to the top, Start focused, nothing typed in the page or any storage (${JSON.stringify(after)}; typed text found ${all.includes(SECRET)})`)
      await p.keyboard.press('Enter')
      ok(await p.locator('[data-item="q-name"] input').inputValue() === '' && await p.evaluate(() => window.bento.doc.sealed.length) === 0,
        'the next person starts blank, and nothing was sealed for the one who walked away')
      await x.c.close()
    }

    // a kept response goes back to the start by itself; one not saved yet never does
    {
      const { x, p } = await kiosk({}, 'kiosk return')
      await pastStart(p)
      await fill(p)
      await send(p)
      await p.waitForSelector('.fm-fill-done[data-phase="kept"]', { timeout: 5000 })
      const says = await p.locator('[data-kiosk-back]').innerText().catch(() => '')
      await p.clock.runFor(4000)
      const still = !(await onStart(p))
      await p.clock.runFor(1500)
      await p.waitForSelector('[data-kiosk-start]', { timeout: 3000 }).catch(() => {})
      ok(/5 seconds/.test(says) && still && await onStart(p) && /: 1$/.test(await count(p)),
        `once kept, the confirmation counts down the owner's 5 seconds and goes back to the start, which counts 1 (${JSON.stringify({ says, still, count: await count(p) })})`)
      await x.c.close()
    }
    {
      // "Start now" skips the wait, by keyboard, and leaves the device as the start found it
      const { x, p } = await kiosk({}, 'kiosk start now')
      await pastStart(p)
      await fill(p)
      await send(p)
      await p.waitForSelector('.fm-fill-done[data-phase="kept"]', { timeout: 5000 })
      await p.locator('.fm-lang').selectOption('de')
      await p.locator('[data-kiosk-now]').focus({ timeout: 3000 })
      await p.keyboard.press('Enter')
      const now = await p.evaluate(() => ({
        start: !!document.querySelector('[data-kiosk-start]'), lang: document.documentElement.lang,
        focus: document.activeElement?.hasAttribute('data-kiosk-go') ?? false,
      }))
      ok(now.start && now.lang === 'en' && now.focus && /: 1$/.test(await count(p)),
        `"Start now" on the confirmation goes back to the start at once, in the device's language, Start focused (${JSON.stringify(now)})`)
      await x.c.close()
    }
    {
      const { x, p } = await kiosk({ store: false }, 'kiosk not saved')
      await pastStart(p)
      await fill(p)
      await send(p)
      await p.waitForSelector('.fm-fill-done[data-phase="unsaved"]', { timeout: 5000 }).catch(() => {})
      await p.clock.runFor(30_000)
      const held = await p.evaluate(() => ({ phase: document.querySelector('.fm-fill-done')?.dataset.phase, back: document.querySelector('[data-kiosk-back]')?.hidden, next: document.querySelector('[data-next-person]')?.disabled }))
      ok(held.phase === 'unsaved' && held.back === true && held.next === true && !(await onStart(p)),
        `"Not saved yet" holds the confirmation: 30 seconds later no countdown and no way on (${JSON.stringify(held)})`)
      await p.locator('.fm-right .fm-primary').click()
      await p.waitForSelector('.fm-fill-done[data-phase="kept"]', { timeout: 5000 }).catch(() => {})
      await p.clock.runFor(6000)
      await p.waitForSelector('[data-kiosk-start]', { timeout: 3000 }).catch(() => {})
      ok(await onStart(p) && /: 1$/.test(await count(p)), `once Save keeps it, the countdown runs and the start screen comes back (${await count(p)})`)
      // a save still under way (its write held open) holds it too, past the 8 s limit
      await pastStart(p)
      x.disk.stick()
      await fill(p)
      await send(p)
      await p.waitForSelector('.fm-fill-done[data-phase="saving"]', { timeout: 5000 }).catch(() => {})
      const during = await p.evaluate(() => document.querySelector('.fm-fill-done')?.dataset.phase)
      await p.clock.runFor(20_000)
      const stuck = !(await onStart(p)) && await p.locator('[data-kiosk-back]').isHidden()
      x.disk.release()
      await p.waitForSelector('.fm-fill-done[data-phase="kept"]', { timeout: 5000 }).catch(() => {})
      await p.clock.runFor(6000)
      await p.waitForSelector('[data-kiosk-start]', { timeout: 3000 }).catch(() => {})
      ok(during === 'saving' && stuck && await onStart(p) && /: 2$/.test(await count(p)),
        `a save under way holds the confirmation, and only its finish lets the start screen back (${JSON.stringify({ during, stuck, count: await count(p) })})`)
      await x.c.close()
    }
    {
      // the full screen button is there where the browser offers full screen, and named
      const { x, p } = await kiosk({}, 'kiosk full screen')
      const fs = await p.evaluate(() => ({ can: !!document.fullscreenEnabled, hidden: document.querySelector('[data-fullscreen]')?.hidden, name: document.querySelector('[data-fullscreen]')?.getAttribute('aria-label') }))
      ok(fs.hidden === !fs.can && (!fs.can || fs.name === 'Full screen'), `the collector offers "Full screen" where the browser can (${JSON.stringify(fs)})`)
      await x.c.close()
    }
  } catch (e) {
    ok(false, `the kiosk rows did not finish (${String(e.message ?? e).split('\n')[0]})`)
  }

  // ---- 32. where the features meet (3): kiosk x languages x recall, the done
  // screen's order, and the device preview's narrow frame x the attachments
  try {
    const kc = await newContext()
    const ko = await kc.newPage()
    ko.setDefaultTimeout(5000)
    watch(ko, 'meet3 owner')
    await ko.goto(SHELL)
    await ko.waitForFunction(() => !!window.bento?.doc?.collect?.priv, null, { timeout: 5000 })
    const MEET3 = (returnTo) => ({
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-0000000f1e32', title: 'Pet club',
      tr: { de: { title: 'Haustierklub' } },
      languages: ['en', 'de'],
      quiz: { on: true, feedback: true },
      settings: { kioskIdle: 0, kioskReturn: 1, ...(returnTo ? { returnTo } : {}) },
      pages: [{ id: 'k1', items: [
        { id: 'k-name', type: 'text', label: 'Your name', tr: { de: { label: 'Ihr Name' } } },
        { id: 'k-pet', type: 'choice', label: 'Which pet?', correct: ['d'], points: 1,
          options: [{ id: 'c', label: 'Cat' }, { id: 'd', label: 'Dog' }],
          tr: { de: { label: 'Welches Tier?', options: { c: 'Katze', d: 'Hund' } } } },
        { id: 'k-sig', type: 'signature', label: 'Sign here' },
        { id: 'k-file', type: 'file', label: 'A photo' },
      ] }],
      endings: [{ id: 'e1', title: 'Done', text: 'See you at the club' }],
    })
    const loaded = await ko.evaluate((d) => window.bento.loadDoc({ ...d, collect: { ...window.bento.doc.collect } }), MEET3('club@example.com'))
    ok(loaded === true, 'the owner file takes a two-language quiz with a return address and kiosk timings')

    // kiosk x languages x recall
    const colFile = join(tmp, 'meet3-collector.bento.html')
    writeFileSync(colFile, await ko.evaluate(() => window.bento.serializeCollector()))
    const deCtx = await newContext('', { locale: 'de-DE' })
    const cp = await deCtx.newPage()
    cp.setDefaultTimeout(6000)
    watch(cp, 'meet3 collector')
    await cp.goto(`${pathToFileURL(colFile).href}#k-name=Gast`)
    await cp.waitForFunction(() => window.bento?.mode === 'collector')
    const start0 = await cp.evaluate(() => ({ start: !!document.querySelector('[data-kiosk-start]'), title: document.querySelector('[data-kiosk-start] h1')?.textContent, lang: document.querySelector('.fm-lang')?.value }))
    ok(start0.start && start0.title === 'Haustierklub' && start0.lang === 'de',
      `kiosk x languages: the start screen shows the form's title in the language the device opened in (${JSON.stringify(start0)})`)
    await cp.locator('.fm-lang').selectOption('en')
    const start1 = await cp.evaluate(() => ({ start: !!document.querySelector('[data-kiosk-start]'), title: document.querySelector('[data-kiosk-start] h1')?.textContent }))
    ok(start1.start && start1.title === 'Pet club', `a person picks their language on the start screen, which stays (${JSON.stringify(start1)})`)
    await cp.locator('[data-kiosk-go]').click()
    ok(await cp.locator('[data-item="k-name"] input').inputValue() === 'Gast', 'kiosk x recall: Start opens the form with the link\'s value filled in')
    await cp.locator('[data-item="k-name"] input').fill('Bo Private')
    await cp.locator('[data-item="k-pet"] label', { hasText: 'Cat' }).click()
    await cp.locator('[data-fill] button[type="submit"]').click()
    await cp.waitForSelector('.fm-fill-done[data-phase="kept"]', { timeout: 6000 })
    const kept = await cp.evaluate(() => ({ mail: document.querySelectorAll('[data-return-mail]').length, review: document.querySelectorAll('[data-quiz-review]').length }))
    ok(kept.mail === 0 && kept.review === 0, `kiosk x returnmail x quiz: a collector's confirmation offers no email and keeps no review for the next person (${JSON.stringify(kept)})`)
    await cp.waitForSelector('[data-kiosk-start]', { timeout: 8000 })
    const back = await cp.evaluate(() => ({
      title: document.querySelector('[data-kiosk-start] h1')?.textContent, lang: document.querySelector('.fm-lang')?.value,
      htmlLang: document.documentElement.lang, bo: document.documentElement.outerHTML.includes('Bo Private'),
      count: document.querySelector('[data-kiosk-count]')?.textContent ?? '',
    }))
    ok(back.title === 'Haustierklub' && back.lang === 'de' && !back.bo && /1/.test(back.count),
      `the kept response goes back to the start screen by itself, in the language the device opened in, with nothing of the last person (${JSON.stringify(back)})`)
    await cp.locator('[data-kiosk-go]').click()
    const next = await cp.evaluate(() => ({ name: document.querySelector('[data-item="k-name"] input')?.value, label: document.querySelector('[data-item="k-name"]')?.textContent ?? '', ticked: document.querySelectorAll('[data-fill] input:checked').length }))
    ok(next.name === 'Gast' && next.label.includes('Ihr Name') && next.ticked === 0,
      `the next person starts from the link again, in German, blank (${JSON.stringify(next)})`)
    await cp.close()

    // the done screen's order: ending, score, the email action, the review
    const copyFile = join(tmp, 'meet3.bento.html')
    writeFileSync(copyFile, await ko.evaluate(() => window.bento.serializeCopy()))
    const fp = await kc.newPage()
    fp.setDefaultTimeout(6000)
    watch(fp, 'meet3 copy')
    await fp.goto(pathToFileURL(copyFile).href)
    await fp.waitForFunction(() => window.bento?.doc)
    await fp.locator('[data-item="k-name"] input').fill('Ada')
    await fp.locator('[data-item="k-pet"] label', { hasText: 'Dog' }).click()
    await fp.locator('[data-fill] button[type="submit"]').click()
    await fp.waitForSelector('[data-response-code]', { state: 'attached' })
    const ORDER = () => {
      const box = document.querySelector('.fm-fill-done')
      const at = (sel) => { const e = box?.querySelector(sel); return e ? [...box.querySelectorAll('*')].indexOf(e) : -1 }
      return { ending: at('[data-ending]'), score: at('.fm-fill-score'), mail: at('[data-return-mail], [data-return-mail-demo]'), review: at('[data-quiz-review]') }
    }
    const order = await fp.evaluate(ORDER)
    ok(order.ending >= 0 && order.ending < order.score && order.score < order.mail && order.mail < order.review,
      `returnmail x endings x quiz review: the done screen reads ending, score, "Email my response", then the review (${JSON.stringify(order)})`)
    const href = await fp.locator('[data-return-mail]').getAttribute('href')
    ok(/^mailto:club@example\.com\?/.test(href ?? '') && !/Ada|Dog/.test(decodeURIComponent(href ?? '')),
      'and the email carries the sealed code, never an answer in the clear')
    await fp.close()

    // the owner's preview mirrors it, then the Mobile frame and the attachments
    await ko.locator('[data-tab="preview"]').click()
    await ko.waitForSelector('[data-device]')
    await ko.locator('[data-device="mobile"]').click()
    const fit = await ko.evaluate(() => {
      const screen = document.querySelector('.fm-dev-screen')
      const sr = screen.getBoundingClientRect()
      const pad = document.querySelector('[data-item="k-sig"] .fm-sig-pad')?.getBoundingClientRect()
      const file = document.querySelector('[data-item="k-file"]')?.getBoundingClientRect()
      return {
        screen: Math.round(sr.width), pad: pad ? Math.round(pad.width) : -1, padIn: !!pad && pad.left >= sr.left - 1 && pad.right <= sr.right + 1,
        fileIn: !!file && file.left >= sr.left - 1 && file.right <= sr.right + 1, sideways: screen.scrollWidth - screen.clientWidth,
      }
    })
    ok(fit.screen === 390 && fit.pad > 200 && fit.padIn && fit.fileIn && fit.sideways <= 0,
      `devicepreview x attachments: in the Mobile frame the signature pad and the file input sit inside the 390px screen, no sideways scroll (${JSON.stringify(fit)})`)
    await ko.locator('[data-item="k-name"] input').fill('Ada')
    await ko.locator('[data-item="k-pet"] label', { hasText: 'Dog' }).click()
    await ko.locator('[data-fill] button[type="submit"]').click()
    await ko.waitForSelector('.fm-fill-done')
    const porder = await ko.evaluate(ORDER)
    ok(porder.ending >= 0 && porder.ending < porder.score && porder.score < porder.mail && porder.mail < porder.review,
      `the owner's preview done screen keeps the same order, the email as a demonstration (${JSON.stringify(porder)})`)
    await ko.close()
  } catch (e) {
    ok(false, `where the features meet (3) ran to the end (${String(e?.message ?? e).split('\n')[0]})`)
  }

  // ---- 33. a theme, and one question at a time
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

    // letters act only while the question has focus, and are drawn only then
    const lettersDoc = await owner.evaluate(() => structuredClone(window.bento.doc))
    await owner.evaluate(() => window.bento.loadDoc({
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-0000000331e7', title: 'Letters', description: 'Two minutes.',
      collect: { ...window.bento.doc.collect }, settings: { oneAtATime: true },
      pages: [{ id: 'p1', items: [
        { id: 'l-1', type: 'choice', label: 'First', required: true, options: [{ id: 'a', label: 'Red' }, { id: 'b', label: 'Blue' }] },
        { id: 'l-2', type: 'choice', label: 'Second', other: true, options: [{ id: 'a', label: 'Cat' }, { id: 'b', label: 'Dog' }] },
        { id: 'l-3', type: 'text', label: 'Third' },
        { id: 'l-4', type: 'dropdown', label: 'Fourth', options: [{ id: 'a', label: 'Zebra' }, { id: 'b', label: 'Yak' }] },
      ] }],
    }))
    const lettersFile = join(tmp, 'letters.bento.html')
    writeFileSync(lettersFile, await owner.evaluate(() => window.bento.serializeCopy()))
    await owner.evaluate((d) => window.bento.loadDoc(d), lettersDoc)
    const lp = await context.newPage()
    lp.setDefaultTimeout(3000)
    watch(lp, 'letters')
    await lp.goto(pathToFileURL(lettersFile).href)
    await lp.waitForFunction(() => window.bento?.doc)
    const L = () => lp.evaluate(() => {
      const q = document.querySelector('[data-fill] .fm-fill-q')
      return { q: q?.dataset.item, on: [...q.querySelectorAll('input:checked')].map((i) => i.closest('label').querySelector('span:not(.fm-fill-key)').textContent).join(),
        seen: [...q.querySelectorAll('.fm-fill-key')].filter((k) => k.checkVisibility({ visibilityProperty: true })).length,
        focus: document.activeElement === document.body ? 'page' : q.contains(document.activeElement) ? 'question' : document.activeElement.className.split(' ')[0] || document.activeElement.tagName }
    })
    const open0 = await L()
    // the order Tab reaches things in, from the top: what a screen reader steps through too
    const order = []
    for (let i = 0; i < 9; i++) {
      await lp.keyboard.press('Tab')
      const at = await lp.evaluate(() => { const e = document.activeElement; return e === document.body ? 'page' : e.closest('.fm-fill-q') ? `question:${e.type ?? e.tagName}` : e.matches('.fm-lang') ? 'language' : e.matches('[data-one-at-a-time]') ? 'view' : e.closest('.fm-fill-nav') ? 'next' : e.tagName })
      if (at === 'page') break
      order.push(at)
    }
    ok(open0.focus === 'page' && open0.seen === 0 && order.indexOf('language') >= 0 && order.indexOf('language') < order.indexOf('view') && order.indexOf('view') < order.indexOf('question:radio') && order.indexOf('question:radio') < order.indexOf('next'),
      `opening the form moves no focus past its title and description, and Tab goes from the top down: language, view, the question, Next (${JSON.stringify({ open0, order })})`)
    // from everywhere but the question a letter is nobody's
    const nowhere = {}
    for (const [name, sel] of [['page body', null], ['title', '.fm-fill-title'], ['language picker', '.fm-lang'], ['view switch', '[data-one-at-a-time]'], ['Next', '.fm-fill-nav .fm-primary:not([type="submit"])']]) {
      await lp.evaluate((x) => { document.activeElement?.blur?.(); if (x) { const e = document.querySelector(x); if (!e.matches('button, select, [tabindex]')) e.tabIndex = -1; e.focus() } }, sel)
      const lang = await lp.locator('.fm-lang').inputValue()
      await lp.keyboard.press('b')
      const st = await L()
      nowhere[name] = `${st.on || '-'}${st.seen ? ' badges' : ''}${await lp.locator('.fm-lang').inputValue() === lang ? '' : ' language changed'}${st.focus === 'question' ? ' focus moved' : ''}`
    }
    ok(Object.keys(nowhere).length === 5 && Object.values(nowhere).every((x) => x === '-'), `a letter pressed with focus outside the question picks nothing, and no letters are drawn (${JSON.stringify(nowhere)})`)
    // a click on the question's words is enough
    await lp.locator('[data-item="l-1"] legend').click()
    const clicked = await L()
    await lp.keyboard.press('b')
    const one = await L()
    ok(clicked.focus === 'question' && clicked.seen === 2 && clicked.on === '' && one.on === 'Blue', `a click anywhere in the question turns the letters on, and a letter picks (${JSON.stringify({ clicked, one })})`)
    // from there on, Next puts focus in the question: no click needed
    await lp.locator('.fm-fill-nav .fm-primary:not([type="submit"])').click()
    const second = await L()
    await lp.keyboard.press('b')
    const two = await L()
    ok(second.q === 'l-2' && second.focus === 'question' && second.seen === 3 && two.on === 'Dog', `after Next the letters work without a click (${JSON.stringify({ second, two })})`)
    // typing beside "Other", and in a text answer, is typing
    await lp.keyboard.press('c')
    const other = lp.locator('[data-item="l-2"] input[type="text"]')
    await other.focus()
    await lp.keyboard.type('ab')
    const typedOther = { text: await other.inputValue(), on: (await L()).on, seen: (await L()).seen }
    await lp.keyboard.press('Enter')
    await lp.keyboard.type('bab')
    const typedText = await lp.locator('[data-item="l-3"] input').inputValue()
    ok(typedOther.text === 'ab' && typedOther.on === 'Other' && typedOther.seen === 0 && typedText === 'bab', `letters typed beside "Other" and in a text answer are the answer, and none are drawn as keys (${JSON.stringify({ typedOther, typedText })})`)
    // a dropdown keeps the browser's own keys, and has no shortcut from outside
    await lp.keyboard.press('Enter')
    await lp.evaluate(() => { document.activeElement.blur() })
    await lp.keyboard.press('b')
    const drop = await lp.locator('[data-item="l-4"] select').inputValue()
    await lp.locator('[data-item="l-4"] select').focus()
    await lp.keyboard.press('y')
    const found = await lp.locator('[data-item="l-4"] select').evaluate((x) => x.selectedOptions[0].textContent)
    ok(drop === '' && found === 'Yak', `on a dropdown a letter is the browser's, finding "Yak" by Y, and nothing from outside it (${JSON.stringify({ drop, found })})`)
    if (process.env.FORM_SHOTS) {
      await lp.locator('.fm-fill-nav .fm-btn:not(.fm-primary)').click()
      await lp.locator('.fm-fill-nav .fm-btn:not(.fm-primary)').click()
      await lp.evaluate(() => Promise.all(document.getAnimations().map((x) => x.finished)))
      await lp.screenshot({ path: join(process.env.FORM_SHOTS, 'letters-on.png') })
      await lp.evaluate(() => document.activeElement.blur())
      await lp.screenshot({ path: join(process.env.FORM_SHOTS, 'letters-off.png') })
    }
    await lp.close()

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

  // ---- 34. the Design panel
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
    // the Design section is in the inspector's Form tab: the form's row in the outline
    await outlineTo(ds, 'form').catch(() => false)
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
      // in the inspector's column the section's head and the preview are not on screen together
      await ds.locator('[data-design] .fm-design-head').scrollIntoViewIfNeeded()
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
    await act(() => outlineTo(ds, 'form'))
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
    // at phone width the inspector is a drawer: opened by its own toggle, once
    // the resize has made it one
    await ds.waitForFunction(() => document.querySelector('.fmb .bkp-end')?.classList.contains('bkp-drawer'), null, { timeout: 5000 }).catch(() => {})
    await act(() => openPanel(ds, 'end'))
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

  // ---- 35. the builder's review findings (#1141, #1142), each held by a row
  //      that is red on the code before its fix. Bounded waits; a missing
  //      control fails its row and the section goes on.
  try {
    const rc = await newContext()
    const ro = await rc.newPage()
    ro.setDefaultTimeout(5000)
    watch(ro, 'review findings owner')
    await ro.goto(SHELL)
    await ro.waitForFunction(() => !!window.bento?.doc?.collect?.priv, null, { timeout: 8000 }).catch(() => {})
    const REVIEW = {
      format: 'bento/form', version: 1, docId: '00000000-0000-4000-8000-0000000e5c35', title: 'Review',
      pages: [
        { id: 'rv-p1', title: 'First', items: [
          { id: 'rv-q1', type: 'text', label: 'One' },
          { id: 'rv-q2', type: 'text', label: 'Two' },
          { id: 'rv-sc', type: 'scale', label: 'How much', min: 1, max: 5 },
        ] },
        { id: 'rv-p2', title: 'Second', items: [{ id: 'rv-q3', type: 'text', label: 'Three' }] },
      ],
    }
    const loaded = await ro.evaluate((d) => window.bento.loadDoc({ ...d, collect: { ...window.bento.doc.collect } }), REVIEW)
    const k = (key) => ro.locator(`[data-k="${key}"]`)
    const openCard = () => ro.evaluate(() => [...document.querySelectorAll('.fmb-card.on')].map((c) => c.dataset.item).join(','))

    // 1. Esc in a card's field leaves the card open; an input method's Esc is never taken
    let esc = {}
    try {
      await outlineTo(ro, 'rv-q1')
      await k('rv-q1|label').focus()
      await ro.keyboard.press('Escape')
      const afterField = { open: await openCard(), focus: await ro.evaluate(() => document.activeElement?.dataset?.k ?? '') }
      // from a still card's own button (not a field), an Esc that belongs to a composition
      await ro.locator('[data-item="rv-q2"] .fmb-card-hit').evaluate((b) => {
        b.focus()
        b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true }))
      })
      const afterIme = { open: await openCard() }
      esc = { afterField, afterIme }
    } catch (e) { esc = { error: String(e.message).split('\n')[0] } }
    ok(loaded === true && esc.afterField?.open === 'rv-q1' && esc.afterField?.focus === 'rv-q1|label' && esc.afterIme?.open === 'rv-q1',
      `Esc in a card's field leaves the card open with the caret where it was, and an Esc an input method sends while composing changes nothing (${JSON.stringify(esc)})`)

    // 2. the page title's two inputs, the page band and the inspector, follow each other
    let titles = {}
    try {
      await outlineTo(ro, 'rv-p1')
      await inspectorTab(ro, 'question')
      await k('rv-p1|title2').focus()
      await ro.keyboard.press('ControlOrMeta+a')
      await ro.keyboard.type('Alpha')
      const band = await k('rv-p1|title').inputValue()
      await k('rv-p1|title').focus()
      await ro.keyboard.press('End')
      await ro.keyboard.type(' Beta')
      const insp = await k('rv-p1|title2').inputValue()
      titles = { band, insp, doc: await ro.evaluate(() => window.bento.doc.pages[0].title) }
    } catch (e) { titles = { error: String(e.message).split('\n')[0] } }
    ok(titles.band === 'Alpha' && titles.insp === 'Alpha Beta' && titles.doc === 'Alpha Beta',
      `typing a page's title in the inspector shows in its band, and typing in the band shows in the inspector (${JSON.stringify(titles)})`)

    // 3. the tabs and the add buttons keep their names in the accessibility tree, wide and narrow
    const names = async () => {
      const cdp = await ro.context().newCDPSession(ro)
      const { nodes } = await cdp.send('Accessibility.getFullAXTree')
      await cdp.detach()
      const live = nodes.filter((n) => !n.ignored)
      const named = (n) => String(n.name?.value ?? '').trim() !== ''
      return {
        tabs: live.filter((n) => n.role?.value === 'tab').map((n) => n.name?.value ?? ''),
        unnamed: live.filter((n) => ['tab', 'tabpanel', 'button', 'treeitem'].includes(n.role?.value) && !named(n)).map((n) => n.role.value),
        add: live.filter((n) => n.role?.value === 'button' && /^Add question/.test(n.name?.value ?? '')).length,
      }
    }
    const axWide = await names().catch((e) => ({ error: String(e.message) }))
    await ro.setViewportSize({ width: 900, height: 900 })
    await ro.waitForTimeout(100)
    const axNarrow = await names().catch((e) => ({ error: String(e.message) }))
    await ro.setViewportSize({ width: 1280, height: 900 })
    const tabsOk = (a) => Array.isArray(a.tabs) && ['Build', 'Preview', 'Results'].every((x) => a.tabs.some((n) => n.startsWith(x))) && a.unnamed.length === 0 && a.add > 0
    ok(tabsOk(axWide) && tabsOk(axNarrow),
      `the view tabs, the inspector's tabs and panel and every "Add question" button have a name in the accessibility tree, at 1280px and at 900px where the tabs show only icons (${JSON.stringify({ axWide, axNarrow })})`)

    // 4. moving through a title by keyboard selects nothing; a click selects it and closes the open card;
    //    the open card's picture follows the inspector
    let titleSel = {}
    try {
      await outlineTo(ro, 'rv-q2')
      await k('rv-p2|title').focus()
      const tabbed = { open: await openCard(), who: await ro.locator('.fmb-who-name').textContent() }
      await k('rv-p2|title').click()
      const clicked = { open: await openCard(), who: await ro.locator('.fmb-who-name').textContent(), focus: await ro.evaluate(() => document.activeElement?.dataset?.k ?? '') }
      titleSel = { tabbed, clicked }
    } catch (e) { titleSel = { error: String(e.message).split('\n')[0] } }
    ok(titleSel.tabbed?.open === 'rv-q2' && /^Question/.test(titleSel.tabbed?.who ?? '') && titleSel.clicked?.open === '' && titleSel.clicked?.who === 'Page 2' && titleSel.clicked?.focus === 'rv-p2|title',
      `Tab into a page title leaves the selection as it was; a click in it selects the page, closes the open card and keeps the caret there (${JSON.stringify(titleSel)})`)
    let scale = {}
    try {
      await outlineTo(ro, 'rv-sc')
      await inspectorTab(ro, 'question')
      await k('rv-sc|max').focus()
      await ro.keyboard.press('ControlOrMeta+a')
      await ro.keyboard.type('7')
      scale = { doc: await ro.evaluate(() => window.bento.doc.pages[0].items[2].max), steps: await ro.locator('[data-item="rv-sc"] .fmb-pv-step').count() }
    } catch (e) { scale = { error: String(e.message).split('\n')[0] } }
    ok(scale.doc === 7 && scale.steps === 7, `a scale's top set in the inspector redraws the open card's picture at once (${JSON.stringify(scale)})`)

    // 5. on a collector one person's view (one question at a time or the whole
    //    page) is not the next person's: Next person and the kiosk's return reset it
    let views = {}
    try {
      const vDoc = { ...REVIEW, docId: '00000000-0000-4000-8000-0000000e5c36', settings: { kioskIdle: 0, kioskReturn: 2 }, pages: [REVIEW.pages[0]] }
      await ro.evaluate((d) => window.bento.loadDoc({ ...d, collect: { ...window.bento.doc.collect } }), vDoc)
      const vFile = join(tmp, 'review-views-collector.bento.html')
      writeFileSync(vFile, await ro.evaluate(() => window.bento.serializeCollector()))
      const vp = await rc.newPage()
      vp.setDefaultTimeout(5000)
      watch(vp, 'review views collector')
      await vp.goto(pathToFileURL(vFile).href)
      await vp.waitForFunction(() => window.bento?.mode === 'collector')
      const view = () => vp.evaluate(() => document.querySelector('form[data-fill]')?.dataset.view ?? '')
      const person = async () => {
        await pastStart(vp)
        const start = await view()
        await vp.locator('[data-one-at-a-time]').click()
        const switched = await view()
        for (let i = 0; i < 5; i++) {
          const next = vp.locator('[data-fill] button', { hasText: /^Next$/ })
          if (await next.count() && await next.isVisible()) await next.click(); else break
        }
        await vp.locator('[data-fill] button[type="submit"]').click()
        await vp.waitForSelector('.fm-fill-done[data-phase="kept"]', { timeout: 6000 })
        return { start, switched }
      }
      const first = await person()
      // Next person, pressed before the kiosk's return
      await vp.locator('[data-next-person]').click()
      const afterNext = await view()
      // the second person switches to one question at a time too, then the kiosk returns to the start by itself
      if (await view() !== 'one') await vp.locator('[data-one-at-a-time]').click()
      const secondSwitched = await view()
      for (let i = 0; i < 5; i++) {
        const next = vp.locator('[data-fill] button', { hasText: /^Next$/ })
        if (await next.count() && await next.isVisible()) await next.click(); else break
      }
      await vp.locator('[data-fill] button[type="submit"]').click()
      await vp.waitForSelector('[data-kiosk-start]', { timeout: 8000 })
      await pastStart(vp)
      const afterReturn = await view()
      views = { first, afterNext, secondSwitched, afterReturn }
      await vp.close()
    } catch (e) { views = { ...views, error: String(e.message).split('\n')[0] } }
    ok(views.first?.start === 'pages' && views.first?.switched === 'one' && views.afterNext === 'pages' && views.secondSwitched === 'one' && views.afterReturn === 'pages',
      `on a collector, the view one person switched to is not the next person's: Next person and the kiosk's return both start on the form's own (${JSON.stringify(views)})`)
    await ro.close()
  } catch (e) {
    ok(false, `the review-finding rows ran to the end (${String(e?.message ?? e).split('\n')[0]})`)
  }

  // ---- 36. the review of the combined branch
  try {
    const vc = await newContext()
    const v = await vc.newPage()
    v.setDefaultTimeout(5000)
    watch(v, 'combined review')
    await v.goto(SHELL)
    await v.waitForFunction(() => !!window.bento?.doc?.collect?.priv, null, { timeout: 8000 })
    const load = (d) => v.evaluate((x) => window.bento.loadDoc({ format: 'bento/form', version: 1, ...x, collect: { ...window.bento.doc.collect } }), d)
    const vk = (key) => v.locator(`[data-k="${key}"]`)
    const { seal, encodeCode } = await import('../form/src/seal.ts')
    const sealed = async (rid, answers) => {
      const to = await v.evaluate(() => ({ docId: window.bento.doc.docId, pub: window.bento.doc.collect.pub }))
      return encodeCode(await seal({ rid, at: 1e12, rev: 'r', answers }, to))
    }
    const undo = () => v.locator('.fm-bar-btn[aria-label="Undo"], .fm-bar-btn[title="Undo"], button[aria-label^="Undo"]').first().click()

    // an answer to a question that is deleted when it arrives
    await load({ docId: '00000000-0000-4000-8000-0000000e3601', title: 'Late', pages: [{ id: 'p1', items: [{ id: 'k-name', type: 'text', label: 'Name' }, { id: 'k-city', type: 'text', label: 'City' }] }] })
    const late = await sealed('late1', { 'k-name': 'Ann', 'k-city': 'Rome' })
    await v.locator('[data-tab="build"]').click()
    await outlineTo(v, 'k-name')
    await v.keyboard.press('Delete')
    const gone = await v.evaluate(() => window.bento.doc.pages[0].items.length)
    await v.locator('[data-tab="results"]').click()
    await v.locator('button', { hasText: 'Paste response codes' }).click()
    await v.locator('.fm-res-codes').fill(late)
    await v.locator('.fm-res-paste button', { hasText: /^Add$/ }).click()
    await v.waitForFunction(() => /Added 1/.test(document.querySelector('.fm-res-live')?.textContent ?? '')).catch(() => {})
    const told = await v.locator('.fm-res-live').innerText()
    await undo()
    const back = await v.evaluate(() => ({ csv: window.bento.toCSV().split(/\r?\n/)[1] ?? '', items: window.bento.doc.pages[0].items.length }))
    ok(gone === 1 && back.items === 2 && /Ann,Rome/.test(back.csv) && /no longer has: 1\./.test(told),
      `a response imported while its question is deleted keeps the answer: said on import, in the CSV after Undo (${JSON.stringify({ told, ...back })})`)

    // a list pasted over default options that rules, an ending and a weight name
    const O = (n) => ({ id: `d${n}`, label: `Option ${n}` })
    const PASTE = { docId: '00000000-0000-4000-8000-0000000e3602', title: 'Paste', vars: [{ id: 'w', name: 'Sum' }], endings: [{ id: 'e', text: 'Three', showIf: { all: [{ q: 'k-pick', op: 'is', v: 'd3' }] } }], pages: [
      { id: 'p1', jumps: [{ if: { all: [{ q: 'k-pick', op: 'is', v: 'd2' }] }, to: 'p2' }], items: [{ id: 'k-pick', type: 'choice', label: 'Drink', options: [O(1), O(2), O(3), { ...O(4), add: { w: 5 } }, O(5)] }] },
      { id: 'p2', items: [{ id: 'k-t', type: 'text', label: 'T' }] }] }
    await load(PASTE)
    await v.locator('[data-tab="build"]').click()
    await outlineTo(v, 'k-pick')
    await vk('k-pick|opt:d1:label').focus()
    await v.evaluate(() => {
      const dt = new DataTransfer()
      dt.setData('text/plain', 'Tea\nCoffee\nWater')
      document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    })
    const opts = await v.evaluate(() => window.bento.doc.pages[0].items[0].options.map((o) => (/^d\d$/.test(o.id) ? `${o.id}:` : '') + o.label))
    ok(opts.join() === 'd1:Tea,Coffee,Water,d2:Option 2,d3:Option 3,d4:Option 4', `a list pasted over default options keeps those a rule, an ending or a calculation names (${opts.join()})`)

    // Ctrl+Z from a list
    await inspectorTab(v, 'question')
    await vk('k-pick|type').selectOption({ label: 'Short answer' })
    const typed = await v.evaluate(() => ({ type: window.bento.doc.pages[0].items[0].type, on: document.activeElement?.tagName }))
    await v.keyboard.press('ControlOrMeta+z')
    const undone = await v.evaluate(() => window.bento.doc.pages[0].items[0].type)
    ok(typed.type === 'text' && typed.on === 'SELECT' && undone === 'choice', `Ctrl+Z with focus on a list undoes the change just made there (${JSON.stringify({ ...typed, undone })})`)

    // Replace questions, improving and replacing
    const draftWith = async (improve, reply) => {
      await v.locator('button[aria-haspopup="menu"][aria-label="More"]').first().click()
      await v.locator('[role^="menuitem"]', { hasText: 'Draft with AI' }).click()
      if (improve) await v.locator('.fm-ai input[value="improve"]').check()
      await v.locator('.fm-ai-reply').fill(JSON.stringify(reply))
      const notes = await v.locator('.fm-ai-preview').innerText()
      await v.locator('.fm-ai-replace').click()
      const d = await v.evaluate(() => ({ jumps: window.bento.doc.pages[0].jumps?.length ?? 0, endings: window.bento.doc.endings?.length ?? 0, add: window.bento.doc.pages[0].items[0].options?.find((o) => o.id === 'd4')?.add?.w ?? null }))
      await undo()
      return { notes, ...d }
    }
    await load(PASTE)
    const same = await v.evaluate(() => { const d = structuredClone(window.bento.doc.pages); delete d[0].jumps; for (const o of d[0].items[0].options) delete o.add; d[0].items[0].label = 'Your drink'; return d })
    const improved = await draftWith(true, { title: 'Better', pages: same })
    const swapped = await draftWith(false, { title: 'Cooking', pages: [{ id: 'p1', items: [{ id: 'q1', type: 'text', label: 'Dish' }] }] })
    ok(improved.jumps === 1 && improved.add === 5 && improved.endings === 1 && /Kept from this form because/.test(improved.notes) && !/A new form drops/.test(improved.notes), `an improved form keeps the jumps, weights and endings its reply left out, and says so (${JSON.stringify(improved)})`)
    ok(swapped.endings === 0 && swapped.jumps === 0 && /A new form drops this one's branching, endings/.test(swapped.notes), `a new form drops the old branching and endings, and the dialog says so first (${JSON.stringify(swapped)})`)

    // Ctrl+Z where an answer is being tried, not the form built
    await load({ docId: '00000000-0000-4000-8000-0000000e3606', title: 'Try', pages: [{ id: 'p1', items: [{ id: 'k-y', type: 'yesno', label: 'Yes?' }] }] })
    await v.locator('[data-tab="build"]').click()
    await outlineTo(v, 'k-y')
    await vk('k-y|label').fill('Yes? EDITED')
    await v.locator('[data-tab="preview"]').click()
    await v.locator('[data-fill] [data-item="k-y"] input').first().check()
    await v.keyboard.press('ControlOrMeta+z')
    const tried = await v.evaluate(() => ({ label: window.bento.doc.pages[0].items[0].label, ticked: document.querySelectorAll('[data-fill] [data-item="k-y"] input:checked').length }))
    ok(tried.label === 'Yes? EDITED' && tried.ticked === 1, `Ctrl+Z on an answer in Preview neither undoes an edit in Build nor clears the answer (${JSON.stringify(tried)})`)

    // the same words when a response file is dropped on the window
    const odd = await sealed('odd1', { 'k-y': 'yes', 'k-gone': 'kept', 'k-gone2': 'kept' })
    await v.locator('[data-tab="build"]').click()
    await v.evaluate((c) => {
      const dt = new DataTransfer()
      dt.items.add(new File([c], 'a.bento-response', { type: 'application/json' }))
      for (const type of ['dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }))
    }, odd)
    await v.waitForFunction(() => /added/.test(document.querySelector('.fm-status')?.textContent ?? '')).catch(() => {})
    const dropped = await v.locator('.fm-status').innerText()
    ok(/1 added/.test(dropped) && /no longer has: 2\./.test(dropped), `a response dropped on the window says which answers it kept too (${dropped})`)

    // Preview follows the setting again after its own switch was used
    await load({ docId: '00000000-0000-4000-8000-0000000e3603', title: 'Views', pages: [{ id: 'p1', items: [{ id: 'k-a', type: 'text', label: 'A' }, { id: 'k-b', type: 'text', label: 'B' }] }] })
    const shows = () => v.locator('[data-fill] [data-item]').count()
    await v.locator('[data-tab="preview"]').click()
    await v.locator('[data-one-at-a-time]').click()
    await v.locator('[data-one-at-a-time]').click()
    const whole = await shows()
    await v.locator('[data-tab="build"]').click()
    await v.evaluate(() => { const d = structuredClone(window.bento.doc); d.settings = { ...d.settings, oneAtATime: true }; window.bento.loadDoc(d) })
    await v.locator('[data-tab="preview"]').click()
    ok(whole === 2 && await shows() === 1, `Preview opened again shows the form as it is set, not as its own switch last had it (${whole} questions, then ${await shows()})`)

    // Present results: what is for the owner stays off the screen
    await load({ docId: '00000000-0000-4000-8000-0000000e3604', title: 'Room', pages: [{ id: 'p1', items: [{ id: 'k-h', type: 'hidden', label: '', param: 'cust' }, { id: 'k-s', type: 'signature', label: 'Sign' }, { id: 'k-n', type: 'text', label: 'Note' }] }] })
    const room = await sealed('room1', { 'k-h': 'customer-4711', 'k-s': 'typed:Ann Example', 'k-n': 'Fine' })
    await v.evaluate((c) => window.bento.importResponses([c]), room)
    await v.locator('[data-tab="results"]').click()
    await vk('present').click()
    const slides = []
    for (let i = 0; i < 6; i++) { slides.push(await v.locator('[data-present] .fm-pr-slide').innerText()); await v.keyboard.press('ArrowRight') }
    await v.keyboard.press('Escape')
    const all = slides.join(' ')
    ok(!/4711|cust/.test(all) && !/Ann Example/.test(all) && /Signatures and files are not shown to the room/.test(all) && /Fine/.test(all), 'Present results never shows a hidden field or a signature, and says so for the signature')

    // the collector: language and view belong to one person, on every way out
    await load({ docId: '00000000-0000-4000-8000-0000000e3605', title: 'Kiosk', settings: { kioskReturn: 0 }, pages: [{ id: 'p1', items: [{ id: 'k-a', type: 'text', label: 'A' }, { id: 'k-b', type: 'text', label: 'B' }] }] })
    const kioskFile = join(tmp, 'review-collector.bento.html')
    writeFileSync(kioskFile, await v.evaluate(() => window.bento.serializeCollector()))
    const kp = await vc.newPage()
    kp.setDefaultTimeout(5000)
    watch(kp, 'combined review collector')
    await kp.goto(pathToFileURL(kioskFile).href)
    await kp.waitForFunction(() => window.bento?.doc)
    await pastStart(kp)
    const now = () => kp.evaluate(() => ({ lang: document.querySelector('.fm-lang')?.value, submit: document.querySelector('.fm-fill-submit')?.textContent, shown: document.querySelectorAll('[data-fill] [data-item]').length, a: document.querySelector('[data-item="k-a"] input')?.value ?? null }))
    const first = await now()
    const settle = async () => { await kp.locator('.fm-lang').selectOption('de'); await kp.locator('[data-one-at-a-time]').click(); await kp.locator('[data-item="k-a"] input').fill('Ann') }
    await settle()
    const hers = await now()
    await kp.locator('[data-clear-all]').click()
    const cleared = await now()
    await settle()
    await kp.locator('[data-one-at-a-time]').click()
    await kp.locator('.fm-fill-submit').click()
    await kp.locator('[data-next-person]:not([disabled])').click()
    const following = await now()
    const wanted = JSON.stringify(first)
    ok(hers.lang === 'de' && hers.shown === 1 && first.shown === 2 && JSON.stringify(cleared) === wanted, `"Clear and start over" gives the next person the opening language and view (${JSON.stringify({ hers, cleared })})`)
    ok(JSON.stringify(following) === wanted, `and so does "Next person", on a form in one language (${JSON.stringify(following)})`)
    await vc.close()
  } catch (e) {
    ok(false, `combined review: the rows stopped at a control that is not there (${String(e?.message ?? e).split('\n')[0]})`)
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
