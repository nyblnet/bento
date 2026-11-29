#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Saved files never carry a raw U+0000.
//
//   node scripts/test-save-no-nul.mjs            (needs the slides and spaces shells built)
//   node scripts/test-save-no-nul.mjs --mutants  (each mutant red on its row)
//
// WHY. Hosts refuse any file carrying a raw NUL (gate 1, kernel/src/gate1.ts).
// Document text can hold one: it arrives through Replace from JSON, loadDoc, or
// a collaborator's edit. The JSON data block escapes it, but a save also writes
// document text OUTSIDE the JSON, into the <title> and the first-page preview,
// and outerHTML keeps NUL raw there (measured: every app's title, and spaces'
// preview text). Without the mapping in kernel/src/save.ts, one character in a
// shared document would make everyone's next save "unknown" on every host.
//
// Two layers:
//   [harness]  kernel/src/save.ts bundled into a page (BENTO_KERNEL_SRC points it at
//              a mutated copy): serializeWith on a minimal shell, with a preview
//              provider that writes the document's title as text, as an
//              attribute value and as a comment. The mutation target.
//   [real]     the built slides and spaces shells: a clean save gives the pins
//              (scripts/lib/release-pins.mjs), then a document whose text holds
//              NUL is saved through the app, and gate 1 must still judge that
//              file the shell's own (checkAgainstPins), with no raw NUL in it.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const KSRC = process.env.BENTO_KERNEL_SRC || path.join(ROOT, 'kernel/src')
const ONLY = process.env.BENTO_NUL_ONLY || ''
const NUL = '\u0000'

// ---- mutants: each loosens one write path in a copy of kernel/src -------------------------
const MUTANTS = [
  { name: 'the title is written raw', row: '[harness] the <title>',
    from: '      ? noNul(doc.title) + \' — \' + appConfig().appName', to: '      ? doc.title + \' — \' + appConfig().appName' },
  { name: 'the preview is not scrubbed', row: '[harness] preview text',
    from: '  scrubNul(host)\n', to: '' },
  { name: 'attribute values are not scrubbed', row: '[harness] preview attribute',
    from: "      for (const a of Array.from((n as Element).attributes)) if (a.value.includes('\\u0000')) a.value = noNul(a.value)\n", to: '' },
  { name: 'text and comment nodes are not scrubbed', row: '[harness] preview text',
    from: "      if ((n as CharacterData).data.includes('\\u0000')) (n as CharacterData).data = noNul((n as CharacterData).data)\n", to: '' },
  { name: 'comments are skipped by the walk', row: '[harness] preview comment',
    from: 'doc.createTreeWalker(root, 0x1 | 0x4 | 0x80)', to: 'doc.createTreeWalker(root, 0x1 | 0x4)' },
]
const { anchors } = await import('./lib/mutant-anchors.mjs')
anchors('scripts/test-save-no-nul.mjs', MUTANTS.map((m) => ({ name: m.name, edits: [{ file: 'kernel/src/save.ts', from: m.from, to: m.to }] })))

if (process.argv.includes('--mutants')) {
  let killed = 0, checks = 0
  const run = (env) => spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { encoding: 'utf8', env: { ...process.env, BENTO_NUL_ONLY: 'harness', ...env }, timeout: 300_000 })
  const control = run({})
  const cOk = control.status === 0 && /checks passed/.test(control.stdout)
  console.log(`${cOk ? 'ok  ' : 'FAIL'}  positive control: the unmutated harness passes (${(control.stdout.match(/\d+\/\d+ checks passed/) ?? ['no count'])[0]})`)
  for (const m of MUTANTS) {
    checks++
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'save-no-nul-mut-'))
    fs.cpSync(path.join(ROOT, 'kernel/src'), path.join(d, 'kernel/src'), { recursive: true })
    const f = path.join(d, 'kernel/src/save.ts')
    const src = fs.readFileSync(f, 'utf8')
    const n = src.split(m.from).length - 1
    if (n !== 1) { console.log(`FAIL  ${m.name}: its anchor occurs ${n} times (exactly one expected)`); fs.rmSync(d, { recursive: true, force: true }); continue }
    fs.writeFileSync(f, src.replace(m.from, () => m.to))
    const r = run({ BENTO_KERNEL_SRC: path.join(d, 'kernel/src') })
    fs.rmSync(d, { recursive: true, force: true })
    const red = r.stdout.split('\n').filter((l) => l.includes('FAIL') && l.includes(m.row))
    const dead = r.status !== 0 && red.length > 0 && /checks passed/.test(r.stdout)
    if (dead) killed++
    console.log(`${dead ? 'killed  ' : 'SURVIVED'}  ${m.name}: ${red[0]?.trim() ?? `(exit ${r.status}, no FAIL on "${m.row}")`}`)
  }
  console.log(`\n${killed}/${checks} mutants killed`)
  process.exit(cOk && killed === checks ? 0 : 1)
}

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const rawNuls = (s) => (s.match(/\u0000/g) ?? []).length
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })

try {
  // ===== [harness] =========================================================================
  if (!ONLY || ONLY === 'harness') {
    console.log('\n=== [harness] kernel/src/save.ts, serializeWith on a minimal shell')
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'save-no-nul-'))
    const entry = path.join(tmp, 'entry.ts')
    fs.writeFileSync(entry, `
import { serializeWith, registerPreview } from ${JSON.stringify(path.join(KSRC, 'save.ts'))}
import { configureApp } from ${JSON.stringify(path.join(KSRC, 'app.ts'))}
configureApp({ appId: 'bento-test', appName: 'Bento Test', manifestUrl: 'https://example.invalid/manifest.json' })
registerPreview((doc: { title: string }) => {
  const d = document.createElement('div')
  const h = document.createElement('h1'); h.textContent = doc.title; d.appendChild(h)
  const p = document.createElement('p'); p.setAttribute('title', doc.title); p.textContent = 'x'; d.appendChild(p)
  d.appendChild(document.createComment(' ' + doc.title + ' '))
  return d
})
const SHELL = '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>t</title></head><body><div id="bento-splash"></div></body></html>'
;(window as any).saveWith = (title: string) => serializeWith(new DOMParser().parseFromString(SHELL, 'text/html'), { format: 'bento/test', docId: 'd1', title } as any)
`)
    const esbuild = process.env.ESBUILD || path.join(ROOT, 'slides/node_modules/.bin/esbuild')
    const js = execFileSync(esbuild, [entry, '--bundle', '--format=iife', '--target=es2022', '--log-level=error'], { encoding: 'utf8' })
    fs.rmSync(tmp, { recursive: true, force: true })
    const page = await browser.newPage()
    await page.setContent('<!DOCTYPE html><html><head></head><body></body></html>')
    await page.addScriptTag({ content: js })
    const title = `Q3${NUL}board`
    const html = await page.evaluate((t) => window.saveWith(t), title)
    const head = html.slice(0, html.indexOf('</title>') + 8)
    const host = /<div data-bento-preview="1">([\s\S]*?)<\/div><script data-bento-preview/.exec(html)?.[1] ?? ''
    const docBlock = /id="bento-doc">([\s\S]*?)<\/script/.exec(html)?.[1] ?? ''
    ok(host.length > 0, `control: the save carries a preview (${host.length} chars)`)
    ok(rawNuls(head) === 0 && head.includes('Q3�board'), `[harness] the <title> carries no raw NUL: U+FFFD in its place (${JSON.stringify(head.slice(head.indexOf('<title>'), head.indexOf('<title>') + 24))})`)
    const h1 = /<h1>([\s\S]*?)<\/h1>/.exec(host)?.[1] ?? ''
    ok(rawNuls(h1) === 0 && h1 === 'Q3�board', `[harness] preview text carries no raw NUL (${JSON.stringify(h1)})`)
    const attr = /<p title="([^"]*)"/.exec(host)?.[1] ?? ''
    ok(rawNuls(attr) === 0 && attr === 'Q3�board', `[harness] preview attribute values carry no raw NUL (${JSON.stringify(attr)})`)
    const comment = /<!--([\s\S]*?)-->/.exec(host)?.[1] ?? ''
    ok(rawNuls(comment) === 0 && comment.includes('Q3�board'), `[harness] preview comment carries no raw NUL (${JSON.stringify(comment)})`)
    ok(docBlock.includes('Q3\\u0000board'), '[harness] the document itself keeps the character: the data block holds it escaped (\\u0000)')
    ok(rawNuls(html) === 0, `[harness] the whole saved file carries no raw NUL (${rawNuls(html)})`)
    await page.close()
  }

  // ===== [real] ============================================================================
  if (!ONLY || ONLY === 'real') {
    const { derivePins, checkAgainstPins } = await import('./lib/release-pins.mjs')
    const { savedBy } = await import('./lib/saved-by.mjs')
    const { markupProblems } = await import(path.join(ROOT, 'kernel/src/gate1.ts'))
    for (const [app, file, inject] of [
      ['spaces', 'spaces/dist-single/Bento_Spaces.bento.html', 'pages'],
      ['slides', 'slides/dist-single/Bento_Slides.bento.html', 'title'],
    ]) {
      console.log(`\n=== [real] ${app}: a document whose text holds NUL, saved by the app`)
      const shellPath = path.join(ROOT, file)
      if (!fs.existsSync(shellPath)) { ok(false, `[real] ${app}: the shell is built (${file}; build:single first)`); continue }
      const shell = fs.readFileSync(shellPath, 'utf8')
      const pins = derivePins(shell, await savedBy(browser, shellPath))
      const ctx = await browser.newContext({ acceptDownloads: true })
      await ctx.route(/^https?:/, (r) => r.abort())
      await ctx.addInitScript(() => { window.showSaveFilePicker = undefined })
      const page = await ctx.newPage()
      page.on('dialog', (d) => d.accept())
      await page.goto('file://' + shellPath)
      await page.waitForFunction(() => window.bento && window.bento.loadDoc, null, { timeout: 20000 })
      await page.waitForTimeout(800)
      // the title always; for spaces also every page's text, which its preview writes as text
      const n = await page.evaluate(([how, nul]) => {
        const doc = JSON.parse(JSON.stringify(window.bento.doc))
        let k = 0
        doc.title = 'Plan' + nul + 'B'; k++
        if (how === 'pages') {
          const walk = (o) => { for (const key of Object.keys(o)) { const v = o[key]; if (typeof v === 'string' && (key === 'text' || key === 'title')) { o[key] = v + nul + 'x'; k++ } else if (v && typeof v === 'object') walk(v) } }
          walk(doc.pages ?? doc)
        }
        window.bento.loadDoc(JSON.stringify(doc))
        return k
      }, [inject, NUL])
      await page.waitForTimeout(1500)
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s').then(() => page.evaluate(() => window.bento.save && window.bento.save(false)).catch(() => {}))])
      const out = path.join(os.tmpdir(), `save-no-nul-${app}-${process.pid}.html`)
      await dl.saveAs(out)
      const saved = fs.readFileSync(out, 'utf8')
      fs.rmSync(out, { force: true })
      const docBlock = /id="bento-doc"[^>]*>([\s\S]*?)<\/script/.exec(saved)?.[1] ?? ''
      ok(n >= 1 && docBlock.includes('\\u0000'), `control: ${n} document strings hold NUL, and the saved data block keeps them escaped`)
      ok(rawNuls(saved) === 0, `[real] ${app}: the saved file carries no raw NUL (${rawNuls(saved)})`)
      const problems = [...markupProblems(saved), ...(await checkAgainstPins(saved, pins))]
      ok(problems.length === 0, `[real] ${app}: gate 1 judges the save the shell's own release (${problems.join('; ') || 'no problems'})`)
      await ctx.close()
    }
  }
} finally {
  await browser.close()
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
