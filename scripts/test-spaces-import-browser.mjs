// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A Notion export and an Obsidian vault, brought into the BUILT shell.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-import-browser.mjs
//
// The plan is pure and pinned in node (scripts/test-spaces-import-notion.ts).
// What only a browser can show is the rest of the way: a .zip dropped on the
// window is opened by the app's own reader (DecompressionStream, no network),
// the pages arrive in the tree, a database draws as a table with its rows,
// the report says what came in and what did not and why, ⌘Z takes the whole
// import back in ONE step, and a vault picked as a FOLDER (the real
// webkitdirectory path) brings its frontmatter in as fields.
//
// The archive is built here from scripts/fixtures/spaces-notion/notion, plus
// three hostile entries: a name that climbs out of the export, an absolute
// Windows path and a 3 MB run that compresses ~1000:1. None may arrive, each
// must be named in the report, and the page must raise no error. The same
// run as a .mp4 is an attachment: named, never inflated, never a bomb.
//
// Geometry is measured (getBoundingClientRect), never read back from a style.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeZip } from '../kernel/src/convert/zip.ts'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const here = fileURLToPath(new URL('.', import.meta.url))
const FIX = join(here, 'fixtures/spaces-notion')
const SHELL = new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url).href
const SHOTS = process.env.SPACES_IMPORT_SHOTS   // a folder: write screenshots there

// Rows print `ok` or `FAIL` and the run keeps going, so a missing feature
// reads as the rows it breaks (scripts/check.mjs --red-on-base reads them);
// a step that cannot continue without the one before ends that theme's run
// with a FAIL row of its own, never a bare stack trace.
let checks = 0
let failures = 0
const ok = (cond, msg) => {
  checks++
  if (cond) console.log(`  ok    ${msg}`)
  else { failures++; console.log(`  FAIL  ${msg}`) }
  return !!cond
}
class Stop extends Error {}
const need = (cond, msg) => { if (!ok(cond, msg)) throw new Stop(msg) }
// 6 s: the fixture imports in well under one here, and a build WITHOUT the
// feature must reach its FAIL rows inside red-on-base's limit (2 × the head's
// time + 15 s), not time out silently waiting for a report that never comes
const opened = (page) => page.waitForSelector('.sp-imp', { timeout: 6000 }).then(() => true, () => false)

const walk = (d) => readdirSync(d).flatMap((n) => statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)])
const notionRoot = join(FIX, 'notion')
const entries = walk(notionRoot).map((f) => ({ name: relative(notionRoot, f).split('\\').join('/'), data: new Uint8Array(readFileSync(f)) }))
entries.push({ name: '../evil.md', data: new TextEncoder().encode('# Evil\n\nClimbed out.\n') })
entries.push({ name: 'C:/Windows/evil.md', data: new TextEncoder().encode('# Evil too\n') })
entries.push({ name: 'Export-1a2b3c4d-0000-1111-2222-333344445555/bomb.md', data: new Uint8Array(3 * 1024 * 1024).fill(97) })
// the same ~1000:1 run as an ATTACHMENT: a file a space does not keep is
// listed by name and never inflated, so it is reported as an attachment and
// is not even looked at as a bomb (a workspace's recordings must not cost
// the import their size in memory, or crowd its notes out of the budget)
entries.push({ name: 'Export-1a2b3c4d-0000-1111-2222-333344445555/Home 0123456789abcdef0123456789abcdef/recording.mp4', data: new Uint8Array(3 * 1024 * 1024).fill(98) })
const zip = Buffer.from(await writeZip(entries)).toString('base64')

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  for (const theme of ['light', 'dark']) {
    console.log(`--- ${theme}`)
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1, colorScheme: theme })
    await ctx.route(/^https?:/, (r) => r.abort())
    try {
      const page = await ctx.newPage()
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('dialog', (d) => d.accept())
      await page.goto(SHELL)
      await page.waitForFunction(() => window.bento?.doc)
      if (theme === 'dark') await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
      const before = await page.evaluate(() => ({ pages: window.bento.doc.pages.length, fields: JSON.stringify(window.bento.doc.fields ?? null) }))

      // ---- 1. the Notion export, dropped as the .zip it downloaded as ----------
      await page.evaluate(async (b64) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
        const dt = new DataTransfer()
        dt.items.add(new File([bytes], 'Export-1a2b3c4d-0000-1111-2222-333344445555.zip', { type: 'application/zip' }))
        document.querySelector('.sp-main').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
      }, zip)
      need(await opened(page), 'a Notion .zip dropped on the window is imported, and the report opens')
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `import-report-${theme}.png`) })

      const rep = await page.evaluate(() => {
        const card = document.querySelector('.sp-imp')
        const tiles = [...card.querySelectorAll('.sp-imp-stat')].map((t) => [t.querySelector('span').textContent, Number(t.querySelector('strong').textContent)])
        const lists = [...card.querySelectorAll('.sp-imp-list')].map((d) => ({
          caption: d.querySelector('.sp-imp-sum span').textContent,
          items: [...d.querySelectorAll('li')].map((li) => [li.querySelector('.sp-imp-name')?.textContent, li.querySelector('.sp-imp-why')?.textContent ?? '']),
        }))
        const r = card.getBoundingClientRect()
        return { tiles: Object.fromEntries(tiles), lists, text: card.innerText, w: r.width, h: r.height, vh: innerHeight }
      })
      ok(rep.tiles.Pages === 9, `report: 9 pages (${rep.tiles.Pages})`)
      ok(rep.tiles.Databases === 1, 'report: 1 database')
      ok(rep.tiles['Links resolved'] >= 4, `report: links resolved (${rep.tiles['Links resolved']})`)
      const skipped = rep.lists.find((l) => l.caption === 'Files that were not imported')?.items ?? []
      const why = (name) => skipped.find(([n]) => n === name)?.[1] ?? ''
      ok(/outside the export/.test(why('../evil.md')), 'report: a name climbing out of the export is refused, and says so')
      ok(/outside the export/.test(why('C:/Windows/evil.md')), 'report: an absolute Windows path is refused, and says so')
      ok(/zip bomb/.test(why('Export-1a2b3c4d-0000-1111-2222-333344445555/bomb.md')), 'report: a ~1000:1 entry is refused as a possible zip bomb')
      ok(/attachment/.test(why('Home/report.pdf')), 'report: an attachment is listed under the name it would have had, with why')
      ok(/attachment/.test(why('Home/recording.mp4')), `report: an attachment is listed by name, never inflated, so never taken for a bomb (${why('Home/recording.mp4')})`)
      const dangling = rep.lists.find((l) => /not in the import/.test(l.caption))?.items.map(([n]) => n) ?? []
      ok(dangling.includes('Gone page'), 'report: the page missing from the export is named')
      ok(rep.h <= rep.vh && rep.w >= 500, `report: the card fits the window (${Math.round(rep.w)}×${Math.round(rep.h)})`)

      const doc = await page.evaluate(() => {
        const d = window.bento.doc
        const by = (t) => d.pages.find((p) => p.title === t)
        const tasks = by('Tasks'), spec = by('Write spec'), home = by('Home'), notes = by('Notes')
        const view = tasks?.blocks.find((b) => b.type === 'view')
        const prop = (p, k) => p?.blocks.find((b) => b.type === 'prop' && b.key === k)?.value
        return {
          titles: d.pages.map((p) => p.title),
          hex: d.pages.filter((p) => /[0-9a-f]{32}/.test(p.title)).length,
          view: view && { layout: view.layout, under: view.source?.under === tasks.id },
          rowsUnder: d.pages.filter((p) => p.parent === tasks?.id).map((p) => p.title),
          status: prop(spec, 'status'), due: prop(spec, 'due'), dueEnd: prop(spec, 'due-end'), est: prop(spec, 'estimate'),
          homeLinksNotes: !!home?.blocks.some((b) => (b.html ?? '').includes(`#p/${notes?.id}`)),
          homeLinksTasks: !!home?.blocks.some((b) => (b.html ?? '').includes(`#p/${tasks?.id}`)),
          image: home?.blocks.find((b) => b.type === 'image')?.src ?? '',
          evil: d.pages.some((p) => /Evil/.test(p.title)),
          fieldKeys: (d.fields ?? []).map((f) => f.key),
          polluted: ({}).polluted !== undefined || Object.prototype.hasOwnProperty.call(Object.prototype, 'x'),
          scripts: d.pages.some((p) => p.blocks.some((b) => /<(script|img|iframe|svg)\b/i.test(b.html ?? ''))),
        }
      })
      ok(doc.hex === 0, 'no page title keeps a Notion id')
      ok(doc.view?.layout === 'table' && doc.view.under, 'the database page holds a table view of the pages under it')
      ok(JSON.stringify(doc.rowsUnder) === JSON.stringify(['Write spec', 'Ship it', 'No page, yet']), `rows arrive in the CSV's order (${doc.rowsUnder.join(', ')})`)
      ok(doc.status === 'doing', 'a Notion "In progress" lands on the tracker\'s own option')
      ok(doc.due === '2023-12-01' && doc.dueEnd === '2023-12-05' && doc.est === 3, 'a date range becomes start + end dates; a number a number')
      ok(doc.homeLinksNotes && doc.homeLinksTasks, 'relative %20 links between pages and to the database CSV are page links')
      ok(/^asset:/.test(doc.image), 'the image inside the export is embedded, content-addressed')
      ok(!doc.evil, 'no refused entry became a page')
      ok(doc.fieldKeys.includes('due-end') && doc.fieldKeys.includes('proto') && doc.fieldKeys.includes('constructor-field'), 'hostile column names become ordinary, safe field keys')
      ok(!doc.polluted, 'nothing reached Object.prototype')
      ok(!doc.scripts, 'no markup from a file or a cell survived into the document')

      // the table, MEASURED: three rows on screen, inside the page column
      await page.keyboard.press('Escape')
      await page.locator('.sp-treelink', { hasText: /^Tasks$/ }).first().click()
      await page.waitForSelector('.sp-view-table tbody tr')
      const table = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('.sp-view-table tbody tr')]
        const heads = [...document.querySelectorAll('.sp-view-table thead th')].map((th) => th.textContent.trim())
        return { n: rows.length, h: rows.map((r) => r.getBoundingClientRect().height), heads }
      })
      ok(table.n === 3 && table.h.every((h) => h > 16), `the table view draws 3 rows with height (${table.h.map(Math.round).join(', ')})`)
      ok(['Status', 'Due', 'Estimate', 'Tags'].every((h) => table.heads.some((x) => x.startsWith(h))), `the table carries the columns (${table.heads.join(' · ')})`)
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `import-table-${theme}.png`) })

      // ---- 2. ONE undo takes all of it back ------------------------------------
      await page.locator('.sp-main').click({ position: { x: 5, y: 5 } })
      await page.keyboard.press('ControlOrMeta+z')
      await page.waitForFunction((n) => window.bento.doc.pages.length === n, before.pages, { timeout: 5000 })
      const undone = await page.evaluate(() => JSON.stringify(window.bento.doc.fields ?? null))
      ok(undone === before.fields, 'one ⌘Z removes every imported page AND the fields the import added')

      // ---- 3. an Obsidian vault, picked as a FOLDER ----------------------------
      await page.locator('button[aria-label^="Save as"]').filter({ visible: true }).first().click()
      await page.getByRole('menuitem', { name: /^Import Markdown/ }).filter({ visible: true }).first().click()
      const chooser = page.waitForEvent('filechooser')
      await page.getByRole('button', { name: /^Choose a folder/ }).click()
      await (await chooser).setFiles(join(FIX, 'vault'))
      need(await opened(page), 'a vault picked as a folder is imported, and the report opens')
      const vault = await page.evaluate(() => {
        const d = window.bento.doc
        const by = (t) => d.pages.find((p) => p.title === t)
        const alpha = by('Alpha'), beta = by('Beta'), gamma = by('Gamma')
        const props = (p) => Object.fromEntries((p?.blocks ?? []).filter((b) => b.type === 'prop').map((b) => [b.key, b.value]))
        const fm = (p) => p?.blocks.find((b) => b.type === 'code' && b.frontmatter)?.html ?? null
        return {
          alpha: props(alpha), beta: props(beta), gamma: props(gamma),
          aliases: alpha?.aliases ?? [],
          alphaYaml: fm(alpha), gammaYaml: fm(gamma), betaYaml: fm(beta),
          alphaTags: alpha?.blocks.some((b) => b.type === 'p' && b.html === '#project #draft'),
          aliasLink: beta?.blocks.some((b) => (b.html ?? '').includes(`#p/${alpha?.id}`)),
          status: d.fields?.find((f) => f.key === 'status')?.options?.map((o) => o.id) ?? [],
          rating: d.fields?.find((f) => f.key === 'rating')?.vt,
          created: d.fields?.find((f) => f.key === 'created')?.vt,
          text: document.querySelector('.sp-imp').innerText,
        }
      })
      ok(vault.alpha.status === 'draft' && vault.beta.status === 'published', 'a key with few values across notes becomes a select (the space\'s own Status, extended)')
      ok(vault.created === 'date' && vault.alpha.created === '2023-01-02', 'a date-like key becomes a date field')
      ok(vault.rating === 'text' && vault.alpha.rating === '4', 'a key that is a number in one note and a word in another stays text')
      ok(JSON.stringify(vault.aliases) === JSON.stringify(['The A', 'Alpha One']), 'Obsidian aliases become the page\'s aliases')
      ok(vault.aliasLink, 'a [[link]] by alias, inside the same vault, resolves')
      ok(vault.alphaTags, 'frontmatter tags become #tags in the page')
      ok(vault.alphaYaml && /nested:/.test(vault.alphaYaml) && /cssclasses/.test(vault.alphaYaml) && !/status:/.test(vault.alphaYaml),
        'only what could not be mapped stays in the folded yaml block')
      ok(vault.betaYaml === null, 'a note whose frontmatter all mapped keeps no yaml block')
      ok(/not a valid#tag/.test(vault.gammaYaml ?? ''), 'a tag this app cannot spell stays yaml, verbatim')
      ok(/frontmatter turned into properties/.test(vault.text), 'the report says frontmatter became properties')
      if (SHOTS) {
        await page.keyboard.press('Escape')
        await page.locator('.sp-treelink', { hasText: /^Alpha$/ }).first().click()
        await page.waitForTimeout(300)
        await page.screenshot({ path: join(SHOTS, `import-vault-${theme}.png`) })
      }
      ok(!errors.length, `no runtime errors${errors.length ? ` (${errors[0]})` : ''}`)
      await ctx.close()
    } catch (e) {
      if (!(e instanceof Stop)) ok(false, `${theme}: the run reached its end (${String(e?.message ?? e).split('\n')[0]})`)
      await ctx.close().catch(() => {})
    }
  }
} finally {
  await browser.close()
}
console.log(`spaces import (browser): ${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
