#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Deleted content, looked for in what built apps send and write.
//
//   npm run build:single --prefix <app>   (all five), then
//   node --no-warnings scripts/test-deleted-content-browser.mjs [slides|spaces|type|draw|talk …]
//
// In each app marked content is added, edited and deleted in a document nobody shared.
// Then it is saved, shared, saved again, sent as an invite copy; deleted from and saved
// at once; and deleted from after sharing was stopped. Every frame that reaches the relay
// (the REAL relay code, in this process) is decrypted with the document's own key, and
// every file unpacked: no mark may be in either. The engine's own rows are in
// scripts/test-deleted-content.ts.
//
// A picture whose element was deleted stays in the document's list of pictures, and what
// spaces and type keep as version history is part of the document: not looked at here.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const root = fileURLToPath(new URL('..', import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'bento-deleted-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const copy = (x) => JSON.parse(JSON.stringify(x))

const box = (id, o) => ({ id, x: 10, y: 10, w: 300, h: 80, rotation: 0, opacity: 1, ...o })
const text = (id, html) => box(id, { type: 'text', html, fontSize: 20, fontFamily: 'x', fontWeight: 400, color: '#000', align: 'left', valign: 'top', lineHeight: 1.2 })
const cell = (html) => ({ html }), comment = (t) => [{ id: 'c1', author: 'A', text: t, at: 1, ts: 1, time: 1 }]
const look = { headerBg: '#eee', headerColor: '#000', borderColor: '#000', borderWidth: 1, cellPadX: 4, cellPadY: 4, fontSize: 12, color: '#000', radius: 0 }
/** each app: a small document, marked content put into it, and an edit to what is deleted next */
const APPS = {
  slides: {
    clean: (d) => ({ ...d, assets: {}, slides: [{ id: 's1', background: '#fff', transition: 'fade', notes: 'plain', elements: [text('t1', 'one two'), box('ch', { type: 'chart', preset: 'bar', option: { series: [{ type: 'bar', data: [1] }] } }), box('tb', { type: 'table', header: true, columns: [{ w: 1 }, { w: 1 }], rows: [{ cells: [cell('a'), cell('b')] }], style: look })] }] }),
    add: (d) => { const s = d.slides[0]; d.slides.push({ id: 's2', background: '#fff', transition: 'fade', notes: 'GONEnotes', elements: [text('t2', 'GONEslide')] }); s.notes = 'plain GONEnoted'; s.elements[0].html = 'one GONEtyped two'; s.elements.push(text('t3', 'GONEelement')); s.elements[1].option = { series: [{ type: 'bar', name: 'GONEseries', data: [7] }] }; s.elements[2].rows = [{ cells: [cell('GONEcell'), cell('b')] }]; s.comments = comment('GONEcomment'); d.assets = { p1: 'data:image/png;base64,GONEpicture' } },
    edit: (d) => { d.slides[1].notes = 'GONElast'; d.slides[0].elements.find((e) => e.id === 't3').name = 'GONEname' },
  },
  spaces: {
    clean: (d) => ({ ...d, assets: {}, home: 'p1', pages: [{ id: 'p1', title: 'Home', blocks: [{ id: 'b1', type: 'p', html: 'one two' }] }] }),
    add: (d) => { const p = d.pages[0]; d.pages.push({ id: 'p2', title: 'GONEtitle', blocks: [{ id: 'b9', type: 'p', html: 'GONEpage' }] }); p.title = 'Home GONEtitled'; p.blocks[0].html = 'one GONEtyped two'; p.blocks.push({ id: 'b2', type: 'p', html: 'GONEblock' }); p.blocks[0].comments = comment('GONEcomment') },
    edit: (d) => { d.pages[1].title = 'GONElast' },
  },
  type: {
    clean: (d) => ({ ...d, footnotes: {}, revisions: [], body: [{ id: 'b1', kind: 'p', text: 'one two' }] }),
    add: (d) => { d.body.push({ id: 'b2', kind: 'p', text: 'GONEparagraph' }); d.body[0].text = 'one GONEtyped two'; d.footnotes = { f1: 'GONEfootnote' }; d.meta = { ...d.meta, author: 'GONEauthor' } },
    edit: (d) => { d.body[1].text = 'GONEparagraph GONElast' },
  },
  draw: {
    clean: (d) => ({ ...d, pages: [{ id: 'p1', name: 'P', shapes: [{ id: 'a', kind: 'rect', x: 0, y: 0, w: 90, h: 50, text: 'one two' }] }] }),
    add: (d) => { const p = d.pages[0]; d.pages.push({ id: 'p2', name: 'GONEname', shapes: [{ id: 'z', kind: 'rect', x: 0, y: 0, w: 90, h: 50, text: 'GONEpage' }] }); p.shapes[0].text = 'one GONEtyped two'; p.shapes.push({ id: 'b', kind: 'rect', x: 0, y: 90, w: 90, h: 50, text: 'GONEshape' }) },
    edit: (d) => { d.pages[1].name = 'GONElast' },
  },
  talk: {
    clean: (d) => ({ ...d, channels: [{ id: 'c1', name: 'general', messages: [{ id: 'm1', by: 'x', name: 'A', at: 1, text: 'one two' }] }] }),
    add: (d) => { const c = d.channels[0]; d.channels.push({ id: 'c2', name: 'GONEchannel', messages: [{ id: 'm9', by: 'x', name: 'A', at: 2, text: 'GONEinside' }] }); c.messages[0].text = 'one GONEtyped two'; c.messages.push({ id: 'm2', by: 'x', name: 'A', at: 3, text: 'GONEmessage' }); c.topic = 'GONEtopic' },
    edit: (d) => { d.channels[1].topic = 'GONElast' },
  },
}
const SHARE = ['Share', 'Not sharing yet', 'Live']
const HOW = {
  slides: { start: [SHARE, ['Go live']], invite: [SHARE, ['Invite to edit']], stop: [SHARE, ['Stop sharing']] },
  spaces: { start: [SHARE, ['Go live']], invite: [SHARE, ['Invite to edit']], stop: [SHARE, ['Stop sharing']] },
  type: { start: [SHARE, ['Go live']], invite: [SHARE, ['Invite to edit']], stop: [SHARE, ['Stop sharing']] },
  draw: { start: [['Share'], ['Start sharing']], invite: [['Share'], ['Save an invite copy']], stop: [['Share'], ['Stop sharing']] },
  talk: { start: [['Start live session', 'Go live']], invite: [['More', 'Menu'], ['Save an invite copy', 'Go live and save']], stop: [['Live'], ['Stop sharing']] },
}

async function press(p, steps) {
  for (const [i, names] of steps.entries()) {
    const hit = await p.evaluate(([names, next]) => {
      const all = [...document.querySelectorAll('button,[role=menuitem],.bkm-item')].filter((b) => b.offsetParent !== null)
      const label = (b) => [(b.textContent || '').trim(), b.getAttribute('aria-label') || '', b.title || '']
      if (next && all.some((b) => next.some((s) => label(b)[0].startsWith(s)))) return true // open already
      for (const s of names) { const b = all.find((b) => label(b).some((l) => l.startsWith(s))); if (b) { b.click(); return true } }
      return false
    }, [names, i === 0 ? steps[1] : null])
    if (!hit) throw new Error(`no button: ${names.join(' / ')}`)
    await p.waitForTimeout(350)
  }
}
async function download(p, act) {
  const got = p.waitForEvent('download', { timeout: 8000 }).catch(() => null)
  await act()
  let d = await Promise.race([got, p.waitForTimeout(1500).then(() => null)])
  if (!d) { await p.keyboard.press('Enter'); d = await got } // a question first
  if (!d) throw new Error('nothing was saved')
  const file = join(dir, `${Math.random().toString(36).slice(2)}.html`)
  await d.saveAs(file)
  return JSON.parse(readFileSync(file, 'utf8').match(/id="bento-doc"[^>]*>([\s\S]*?)<\/script>/)[1])
}
/** every text in a value, a word that is kept letter by letter included */
function marks(v) {
  const words = [JSON.stringify(v)]
  const walk = (x) => {
    if (!x || typeof x !== 'object') return
    if (Array.isArray(x) && x.length > 3) words.push(x.map((e) => (typeof e === 'string' ? e : e?.t ?? '')).join(''))
    for (const e of Object.values(x)) walk(e)
  }
  walk(v)
  return [...new Set(words.join('\n').match(/GONE[a-z]*/g) ?? [])].sort().join(' ') || 'nothing'
}
const bytes = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
async function open(frames, key) {
  const k = await crypto.subtle.importKey('raw', bytes(key), 'AES-GCM', false, ['decrypt']), out = []
  for (const f of frames) {
    let e; try { e = JSON.parse(f.text) } catch { continue }
    if (e.i && e.d) out.push(JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(e.i) }, k, bytes(e.d)))))
  }
  return out
}

const want = process.argv.slice(2)
try {
  for (const [app, a] of Object.entries(APPS)) {
    if (want.length && !want.includes(app)) continue
    const dist = join(root, app, 'dist-single'), how = HOW[app]
    if (!existsSync(dist)) { ok(false, `${app}: not built`); continue }
    console.log(`\n${app}`)
    const world = relayWorld(), ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } })
    try {
      await ctx.route(/^https?:/, (r) => r.abort()); await world.attach(ctx); await world.attachBlobs(ctx)
      await ctx.addInitScript(() => { delete window.showSaveFilePicker })
      const p = await ctx.newPage(); p.on('dialog', (d) => d.accept())
      await p.goto(pathToFileURL(join(dist, readdirSync(dist).find((f) => f.endsWith('.html')))).href)
      await p.waitForFunction(() => window.bento?.doc?.collab); await p.waitForTimeout(400)
      const clean = a.clean(await p.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc)))), dirty = copy(clean), later = copy(clean)
      a.add(dirty); a.add(later); a.edit(later)
      const put = async (d, wait = 700) => {
        await p.evaluate((j) => {
          const d = JSON.parse(j); d.collab = JSON.parse(JSON.stringify(window.bento.doc.collab))
          if (window.bento.format === 'bento/draw') window.bento.store.commit(() => { window.bento.store.doc.pages = d.pages }) // loadDoc opens another drawing there
          else window.bento.loadDoc(JSON.stringify(d))
        }, JSON.stringify(d))
        await p.waitForTimeout(wait)
      }
      const save = () => download(p, () => p.keyboard.press('Control+s')), state = (d) => marks(d.collab?.sync ?? {})
      await put(clean); await put(dirty); await put(later)
      const planted = marks(await p.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc)))).split(' ').length
      await put(clean)
      const first = await save()
      ok(planted >= 4 && state(first) === 'nothing', `${planted} marks written and deleted, and the file saved: ${state(first)} is left`)
      const from = world.log.frames.length
      await press(p, how.start); await p.waitForTimeout(1500); await p.keyboard.press('Escape')
      const sent = await open(world.log.frames.slice(from).filter((f) => f.dir === 'in'), clean.collab?.key ?? await p.evaluate(() => window.bento.doc.collab.key))
      const edits = sent.flatMap((f) => f.ops ?? []).length
      ok(edits >= 8 && marks(sent) === 'nothing', `shared: ${edits} edits go out, and ${marks(sent)} of it`)
      const own = await save()
      ok(!!own.collab.sync && state(own) === 'nothing', `the shared file: ${state(own)}`)
      const invite = await download(p, () => press(p, how.invite)); await p.keyboard.press('Escape'); await p.waitForTimeout(300)
      ok(!!invite.collab.sync && marks({ ...invite, revisions: 0 }) === 'nothing', `an invite copy: ${marks({ ...invite, revisions: 0 })}`)
      await put(later); await save(); await put(clean, 0)
      const quick = await save()
      ok(state(quick) === 'nothing', `deleted and saved at once: ${state(quick)}`)
      await put(later); await save(); await press(p, how.stop); await p.keyboard.press('Escape'); await p.waitForTimeout(300); await put(clean)
      const n = world.log.sockets.length, stopped = await save()
      ok(state(stopped) === 'nothing' && stopped.collab.on === false && world.log.sockets.length === n && Object.keys(stopped.collab).every((k) => k === 'on' || k in own.collab), `deleted after sharing was stopped: ${state(stopped)}, and the file is still a stopped one`)
    } catch (e) { ok(false, `${app}: ${String(e.message).split('\n')[0]}`) }
    await ctx.close()
  }
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
