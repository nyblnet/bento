// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type version history, driven in the packaged editor.
//
//   npm run build:single --prefix type && node scripts/test-type-versions-browser.mjs
//
// WHAT THIS PROVES, with real input and the real autosave timer (the clock is
// fast-forwarded past autosave's two-minute version throttle, never stubbed):
//
//   · ⌘⌥⇧H opens the drawer, listing this browser's autosaved versions AND the
//     file's own revisions, each labelled with where it lives;
//   · "Name current version…" records a revision IN THE FILE, off the undo
//     stack (a revision is signed history);
//   · picking a version paints the Review tab's read-only redline — the words
//     added since are ON SCREEN (measured rects, not a class read back);
//   · "Restore this version" brings that text back as ONE undo step, keeping
//     the document's identity, and one ⌘Z returns to where it was;
//   · a device version's name survives a reload, in this browser only (the
//     in-file version's survival is the saved document carrying it: loadDoc,
//     like Replace from JSON, deliberately installs no history);
//   · a view-only copy can browse but is offered no Restore and no naming;
//   · nothing of the drawer reaches the saved document.
//
// Mutations (run, judged by exit code): offer the row actions whatever
// store.locked says (history.ts row(): `canWrite` → true) → the view-only row
// goes red; restore with the CURRENT body instead of the version's → the
// restore rows go red; build the redline the wrong way round (live → version)
// → the "word added since" row goes red.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL = new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href
const DOC_ID = 'doc-versions-rig'

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await context.route(/^https?:/, (r) => r.abort())

async function boot(p, json) {
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('#paper p[data-kind=para]'), null, { timeout: 15000 })
  ok(await p.evaluate(() => document.visibilityState) === 'visible', 'the page is visible (rAF and timers run)')
  if (json) {
    await p.evaluate((j) => window.bento.loadDoc(j), json)
    await p.waitForTimeout(300)
  }
}
const firstText = (p) => p.evaluate(() => window.bento.doc.body.find((b) => b.kind === 'para').text)
async function typeAtStart(p, s) {
  const bb = await p.locator('#paper p[data-kind=para]').first().boundingBox()
  await p.mouse.click(bb.x + 2, bb.y + 6)
  await p.keyboard.press('Home')
  await p.keyboard.type(s)
}
const drawerOpen = (p) => p.evaluate(() => !!document.querySelector('.t-hist'))
/** ⌘⌥⇧H, then wait for rows — FALSE (a red row, not a crash) on a build without the drawer. */
async function openDrawer(p) {
  if (!(await drawerOpen(p))) await p.keyboard.press('Meta+Alt+Shift+KeyH')
  try { await p.waitForSelector('.t-hist .t-hist-row', { timeout: 4000 }); return true } catch { return false }
}
class NoDrawer extends Error {}
const need = (opened, where) => { ok(opened, `the drawer opens (${where})`); if (!opened) throw new NoDrawer() }

try {
  const p = await context.newPage()
  await p.clock.install()
  await boot(p)
  // a stable identity, so this browser's versions can be found again after a reload
  const seed = await p.evaluate((id) => { const d = JSON.parse(window.bento.serialize()); d.docId = id; return JSON.stringify(d) }, DOC_ID)
  await p.evaluate((j) => window.bento.loadDoc(j), seed)
  await p.waitForTimeout(300)
  const base = await firstText(p)

  // two autosaved versions, two minutes apart (autosave throttles versions to one per 2 min)
  await typeAtStart(p, 'Alpha ')
  await p.clock.runFor(3500)
  await p.clock.fastForward(130_000)
  await typeAtStart(p, 'Beta ')
  await p.clock.runFor(3500)
  const now = await firstText(p)
  ok(now.startsWith('Beta Alpha ') && now.endsWith(base), `two edits landed ("${now.slice(0, 20)}…")`)

  // ---- open with the keyboard
  need(await openDrawer(p), 'first open, ⌘⌥⇧H')
  const rows0 = await p.$$eval('.t-hist .t-hist-row', (rs) => rs.map((r) => r.textContent))
  ok(rows0.length >= 2, `⌘⌥⇧H opens the drawer with this browser's versions (${rows0.length})`)
  ok(rows0.every((t) => /This browser/.test(t)), 'each autosaved version says it lives in this browser')
  const box = await p.locator('.t-hist').boundingBox()
  ok(box && box.width > 200 && box.x + box.width <= 1440 && box.y >= 0, `the drawer is on screen (${box && Math.round(box.width)}px wide)`)
  ok(await p.evaluate(() => document.querySelector('.t-hist').hasAttribute('data-bento-transient')), 'the drawer is marked data-bento-transient')

  // ---- name the current version: a revision IN THE FILE
  await p.getByRole('button', { name: 'Name current version…' }).click()
  await p.keyboard.type('Sent to counsel')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(300)
  const revs = await p.evaluate(() => window.bento.doc.revisions.map((r) => r.label))
  ok(revs.length === 1 && revs[0] === 'Sent to counsel', `"Name current version…" records a revision in the file (${JSON.stringify(revs)})`)
  const fileRow = await p.$$eval('.t-hist .t-hist-row', (rs) => rs.map((r) => r.textContent).find((t) => /In the file/.test(t)) ?? '')
  ok(/Sent to counsel/.test(fileRow), 'the named version is listed as "In the file"')
  await p.evaluate(() => window.bento.store.undo())
  await p.waitForTimeout(200)
  const undone = await firstText(p)
  ok(await p.evaluate(() => window.bento.doc.revisions.length) === 1 && undone !== now,
    '⌘Z does not remove the named version (it is history, not an edit) — it undoes the last edit instead')
  await p.evaluate(() => window.bento.store.redo())
  await p.waitForTimeout(200)

  // ---- pick the OLDEST autosaved version: the redline shows what was added since
  need(await openDrawer(p), 'to pick a version')
  const deviceRows = p.locator('.t-hist .t-hist-row', { hasText: 'This browser' })
  const nDev = await deviceRows.count()
  await deviceRows.nth(nDev - 1).click()
  await p.waitForTimeout(400)
  const red = await p.evaluate(() => {
    const host = document.getElementById('redlinePanel')
    const ins = [...(host?.querySelectorAll('ins') ?? [])]
    const hit = ins.find((n) => /Beta/.test(n.textContent))
    const r = hit?.getBoundingClientRect()
    return { head: host?.querySelector('.t-hint')?.textContent ?? '', vis: !!r && r.width > 0 && r.height > 0 && r.x >= 0 && r.y >= 0 && r.y < innerHeight, accept: !!host && [...host.querySelectorAll('button')].some((b) => /^Accept/.test(b.textContent)) }
  })
  ok(/change/.test(red.head) && red.vis, `picking a version shows "${red.head}" with the word added since on screen`)
  ok(!red.accept, 'the redline is a view: no Accept/Reject offered')

  // ---- restore it: one undo step, identity kept
  const before = await p.evaluate(() => ({ id: window.bento.doc.docId, revs: window.bento.doc.revisions.length, text: window.bento.doc.body.find((b) => b.kind === 'para').text }))
  await p.getByRole('button', { name: 'Restore this version' }).click()
  await p.waitForTimeout(400)
  const after = await p.evaluate(() => ({ id: window.bento.doc.docId, revs: window.bento.doc.revisions.length, text: window.bento.doc.body.find((b) => b.kind === 'para').text }))
  ok(after.text.startsWith('Alpha ') && !after.text.startsWith('Beta'), `"Restore this version" brings that text back ("${after.text.slice(0, 16)}…")`)
  ok(after.id === DOC_ID && after.revs === before.revs, 'restoring keeps the document identity and its in-file revisions (history stays live)')
  const rendered = await p.evaluate(() => document.querySelector('#paper p[data-kind=para]').textContent)
  ok(rendered.startsWith('Alpha '), 'the page shows the restored text')
  const bb = await p.locator('#paper p[data-kind=para]').first().boundingBox()
  await p.mouse.click(bb.x + bb.width - 4, bb.y + 6)
  await p.keyboard.press('Meta+z')
  await p.waitForTimeout(300)
  ok((await firstText(p)) === before.text, 'one ⌘Z returns to the text before the restore')

  // ---- an in-file revision keeps the BODY only: a footnote deleted since must not come back dangling
  {
    const noteInfo = await p.evaluate(() => {
      const b = window.bento.doc.body.find((x) => x.notes?.length)
      return b ? { id: b.notes[0].id, block: b.id } : null
    })
    ok(!!noteInfo, 'the document has a footnote to delete')
    // named now, while the footnote exists
    need(await openDrawer(p), 'to name a version with a footnote')
    await p.getByRole('button', { name: 'Name current version…' }).click()
    await p.keyboard.type('With the note')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(300)
    // then the footnote is deleted (anchor and text), as one edit
    await p.evaluate(({ id, block }) => window.bento.store.commit((d) => {
      const b = d.body.find((x) => x.id === block)
      b.notes = b.notes.filter((n) => n.id !== id)
      if (!b.notes.length) delete b.notes
      delete d.footnotes[id]
    }), noteInfo)
    await p.waitForTimeout(300)
    need(await openDrawer(p), 'to restore the version with the note')
    await p.locator('.t-hist .t-hist-row', { hasText: 'With the note' }).click()
    await p.getByRole('button', { name: 'Restore this version' }).click()
    await p.waitForTimeout(400)
    const st = await p.evaluate(() => {
      const d = window.bento.doc
      const dangling = d.body.flatMap((b) => (b.notes ?? []).filter((n) => !(n.id in d.footnotes)))
      return { dangling: dangling.length, toast: [...document.body.querySelectorAll('div')].filter((n) => !n.childElementCount && n.closest('#app') === null).map((n) => n.textContent).find((t) => /Footnote text isn’t kept/.test(t ?? '')) ?? '' }
    })
    ok(st.dangling === 0, `restoring an in-file version leaves no footnote anchor pointing at a deleted note (${st.dangling})`)
    ok(/1 footnote/.test(st.toast), `and says so: "${st.toast.slice(0, 90)}…"`)
    const bb2 = await p.locator('#paper p[data-kind=para]').first().boundingBox()
    await p.mouse.click(bb2.x + bb2.width - 4, bb2.y + 6)
    await p.keyboard.press('Meta+z')
    await p.waitForTimeout(300)
  }

  // ---- name a device version; it survives a reload in this browser
  need(await openDrawer(p), 'to name a device version')
  await p.locator('.t-hist .t-hist-row', { hasText: 'This browser' }).first().click()
  await p.getByRole('button', { name: /^(Name|Rename)…$/ }).click()
  await p.keyboard.type('Before the call')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(300)
  ok(await p.locator('.t-hist .t-hist-row', { hasText: 'Before the call' }).count() === 1, 'a device version takes a name')
  const saved = await p.evaluate(() => window.bento.serialize())
  ok(!/t-hist|Before the call/.test(saved), 'nothing of the drawer, and no device-version name, reaches the saved document')
  ok(/Sent to counsel/.test(saved), 'the named in-file version IS in the saved document')

  const p2 = await context.newPage()
  await boot(p2, saved)
  need(await openDrawer(p2), 'after a reload')
  ok(await p2.locator('.t-hist .t-hist-row', { hasText: 'Before the call' }).count() === 1, 'after a reload, the device version keeps its name in this browser')
  await p2.keyboard.press('Escape')
  await p2.waitForTimeout(150)
  ok(!(await drawerOpen(p2)), 'Esc closes the drawer')
  await p2.close()

  // ---- a view-only copy browses, but cannot restore or name
  const p3 = await context.newPage()
  const viewOnly = JSON.parse(saved)
  viewOnly.collab = { room: 'wss://invalid.example/r', key: 'AAAAAAAAAAAAAAAAAAAAAA', role: 'reader', on: false }
  await boot(p3, JSON.stringify(viewOnly))
  const locked = await p3.evaluate(() => window.bento.store.locked)
  need(await openDrawer(p3), 'on a view-only copy')
  await p3.locator('.t-hist .t-hist-row').first().click()
  await p3.waitForTimeout(300)
  const offers = await p3.evaluate(() => [...document.querySelectorAll('.t-hist button')].map((b) => b.textContent))
  ok(locked && !offers.some((t) => /Restore this version|Name current version|^Name…$|^Rename…$/.test(t)),
    `a view-only copy is offered no Restore and no naming (locked=${locked})`)
  await p3.close()
  await p.close()
} catch (e) {
  if (!(e instanceof NoDrawer)) throw e
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
