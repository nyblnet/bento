// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Two windows of one bento/type file, for the rigs that write in both at once.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

export function rig() {
  let checks = 0, failures = 0
  const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
  const run = async (name, f) => {
    console.log(`\n=== ${name} ===`)
    try { await f() } catch (e) { ok(false, `${name}: could not continue: ${String(e).split('\n')[0]}`) }
  }
  const done = () => { console.log(`\n${checks - failures}/${checks} checks passed`); process.exit(failures ? 1 : 0) }
  return { ok, run, done }
}

/** @param {{id: string, text?: string, kind?: string}[]} blocks @param {object} more other fields of the document */
export async function openPair(blocks, more = {}) {
  const shell = readFileSync(fileURLToPath(new URL('../../type/dist-single/Bento_Type.bento.html', import.meta.url)), 'utf8')
  let page = shell
  const server = createServer((_, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(page) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${server.address().port}/`
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
  // one saved file, so that both windows hold the same document from the start
  {
    const c = await browser.newContext({ acceptDownloads: true })
    await c.addInitScript(() => { delete window.showSaveFilePicker })
    const p = await c.newPage()
    await p.goto(url)
    await p.waitForFunction(() => window.bento?.doc?.collab, null, { timeout: 20000 })
    await p.evaluate(({ blocks, more }) => {
      const d = JSON.parse(window.bento.serialize())
      window.bento.loadDoc(JSON.stringify({ ...d, title: 'Two of us', footnotes: {}, comments: {}, ...more, body: blocks.map((b) => ({ kind: 'para', text: '', ...b })) }))
    }, { blocks, more })
    await p.waitForTimeout(700)
    const [d] = await Promise.all([p.waitForEvent('download'), p.keyboard.press('ControlOrMeta+s')])
    page = readFileSync(await d.path(), 'utf8')
    await c.close()
  }
  const errors = []
  // a window each: in one window, the tab behind has no focus and throttled timers
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.addInitScript(() => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', 'Ann') })
  // `window.__eat = 'mouseup'` loses that event before the app hears it, as happens when
  // the button is let go outside the window. A busy page hears `selectionchange` late: held back altogether here
  await context.addInitScript(() => { for (const k of ['mouseup', 'compositionend', 'selectionchange']) addEventListener(k, (e) => { if (window.__eat === k) e.stopImmediatePropagation() }, true) })
  // hold(p): what others send waits outside this window; release(p): it all comes at once
  await context.addInitScript(() => {
    const Real = window.BroadcastChannel, queue = []
    let holding = false
    window.BroadcastChannel = class extends Real { set onmessage(f) { super.onmessage = (e) => { if (holding) queue.push([f, e]); else f(e) } } }
    window.__hold = () => { holding = true }
    window.__release = () => { holding = false; for (const [f, e] of queue.splice(0)) f(e) }
  })
  const open = async () => {
    const p = await context.newPage()
    p.on('pageerror', (e) => errors.push(String(e)))
    p.on('console', (m) => { if (m.type() === 'error' && /bento-sync/.test(m.text())) errors.push(m.text()) })
    await p.goto(url)
    await p.waitForFunction(() => window.bento?.sync && window.bento?.editor, null, { timeout: 20000 })
    return p
  }
  const A = await open(), B = await open()
  for (const p of [A, B]) await p.waitForFunction(() => window.bento.sync.peers().length > 0, null, { timeout: 10000 })
  const body = (p) => p.evaluate(() => window.bento.doc.body)
  const settle = async () => {
    for (let i = 0; i < 40; i++) {
      await A.waitForTimeout(60)
      await Promise.all([A, B].map((p) => p.evaluate(() => window.bento.sync.flush())))
      await A.waitForTimeout(40)
      if (await same()) return
    }
  }
  /** Do both windows hold the same document, and does each show what it holds? */
  const same = async () => {
    const [a, b] = await Promise.all([A, B].map((p) => p.evaluate(() => {
      const shown = [...document.querySelectorAll('#paper [data-id]')].map((e) => { const c = e.cloneNode(true); c.querySelectorAll('[data-derived], sup.t-note, [data-field], .t-cite, .t-xref, .t-cap-num').forEach((x) => x.remove()); return `${e.dataset.id}|${c.textContent.replace(/\u00a0/g, ' ')}` })
      const held = window.bento.doc.body.map((b) => `${b.id}|${b.text.replace(/\u00a0/g, ' ')}`)
      return { held: held.join('\n'), drawn: shown.join('\n') === held.join('\n') }
    })))
    return a.held === b.held && a.drawn && b.drawn
  }
  const hold = (p) => p.evaluate(() => window.__hold()), release = (p) => p.evaluate(() => window.__release())
  const flush = async (p) => { await p.evaluate(() => window.bento.sync.flush()); await p.waitForTimeout(60) }
  /** Is the page what drawing it anew would give? (`same` looks at the words only.) */
  const drawn = (p) => p.evaluate(async () => {
    const paper = document.querySelector('#paper'), ed = window.bento.editor, at = ed.caret()
    const look = () => { const c = paper.cloneNode(true); c.querySelectorAll('.t-hang').forEach((e) => e.replaceWith(...e.childNodes)); c.normalize(); return c.innerHTML }
    window.bento.paginate()                                // the pass that follows by itself, a moment later
    const was = look(); ed.render(); window.bento.paginate(); const now = look()
    if (at) ed.setCaret(at)
    return was === now
  })
  const put = (p, id, at, to) => p.evaluate(({ id, at, to }) => { document.querySelector('#paper').focus(); window.bento.editor.setCaret({ id, at, ...(to === undefined ? {} : { to }) }) }, { id, at, to })
  const sel = (p) => p.evaluate(() => ({ ...window.bento.editor.caret(), focused: document.activeElement?.id === 'paper' }))
  const close = async () => { await browser.close(); server.close() }
  return { A, B, open, context, browser, errors, body, put, sel, same, drawn, hold, release, flush, settle, close, para: (id, text, more = {}) => ({ id, kind: 'para', text, ...more }) }
}
