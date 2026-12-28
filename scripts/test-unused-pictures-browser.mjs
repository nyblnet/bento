#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A deleted picture is in no file the built apps write, undo still finds it, and nobody else
// loses it.
//
//   npm run build:single --prefix <app>   (spaces, draw), then
//   node --no-warnings scripts/test-unused-pictures-browser.mjs [spaces|draw …]
//
// Two pictures are put into a document and one is deleted. Then every file the app writes
// (save, save a copy, invite, view-only, duplicate, with a password) is searched for the
// picture's BYTES, not only its key: they must be in no part of it. Undo, a colleague in
// another browser, and opening the file again are tried, too. The relay is the REAL relay
// code, in this process. The rule itself is in scripts/test-unused-pictures.ts.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'
const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { setEncryptionPassword, encodeDocBody, decryptEnvelope } = await import('../kernel/src/save.ts')
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const root = fileURLToPath(new URL('..', import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'bento-pictures-'))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const KEEP = `sha256-${'a'.repeat(64)}`, GONE = `sha256-${'b'.repeat(64)}`, PASSWORD = 'open sesame'
const box = { x: 40, y: 40, w: 90, h: 50, rotation: 0, opacity: 1 }
/** each app: a document with two pictures, how a person deletes the second, and its menus */
const APPS = {
  spaces: {
    add: (d, o) => { d.pages = [{ id: 'p1', title: 'Home', blocks: [{ id: 'k', type: 'image', src: `asset:${o.KEEP}` }, { id: 'g', type: 'image', src: `asset:${o.GONE}` }] }]; d.home = 'p1' },
    del: (p) => p.evaluate(() => { window.bento.removeBlocks(['g']) }),
    shows: (p) => p.evaluate(() => window.bento.doc.pages[0].blocks.length),
    invite: [['Share', 'Not sharing yet', 'Live'], ['Invite to edit']], view: [['Share', 'Not sharing yet', 'Live'], ['View-only copy']], live: ['Go live'],
    text: (p) => p.evaluate(() => window.bento.serialize()),
  },
  draw: {
    add: (d, o) => { d.pages = [{ id: 'p1', name: 'P', shapes: [{ id: 'k', kind: 'image', src: o.KEEP, ...o.box }, { id: 'g', kind: 'image', src: o.GONE, ...o.box, x: 300 }] }] },
    del: async (p) => { await p.evaluate(() => { window.bento.select(['g']); window.bento.canvas.root.focus() }); await p.waitForTimeout(200); await p.keyboard.press('Delete') },
    shows: (p) => p.evaluate(() => window.bento.doc.pages[0].shapes.length),
    invite: [['Share', 'Live', 'Connecting'], ['Save an invite copy']], view: [['Share', 'Live', 'Connecting'], ['Save a view-only copy']], live: ['Start sharing'],
    text: (p) => p.evaluate(() => window.bento.file()),
  },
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
const BLOCK = /(id="bento-doc"[^>]*>)([\s\S]*?)(<\/script>)/
let bytes
/** what a file's text holds, by the bytes of the two pictures */
function holds(text) {
  const has = Object.entries(bytes).filter(([, v]) => text.includes(v.slice(200, 1200))).map(([k]) => k)
  return has.join(' and ') || 'neither'
}
async function written(p, act) {
  const got = p.waitForEvent('download', { timeout: 8000 }).catch(() => null)
  await act()
  let d = await Promise.race([got, p.waitForTimeout(1500).then(() => null)])
  if (!d) { await p.keyboard.press('Enter'); d = await got } // a question first
  if (!d) throw new Error('nothing was saved')
  const file = join(dir, `${Math.random().toString(36).slice(2)}.html`)
  await d.saveAs(file)
  return file
}
const open = async (ctx, url) => { const p = await ctx.newPage(); p.on('dialog', (d) => d.accept()); await p.goto(url); await p.waitForFunction(() => window.bento); return p }
const ready = async (p) => { await p.waitForFunction(() => window.bento?.doc?.collab); await p.waitForTimeout(500) }
/** the menu's "Copy document JSON", as it reaches the clipboard */
async function copied(p) {
  await p.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.copiedText = t } } }) })
  await press(p, [['Save as…', 'More'], ['Copy document JSON']]); await p.waitForTimeout(300)
  return p.evaluate(() => window.copiedText ?? '')
}
const undo = (p) => p.evaluate(() => (window.bento.undo ?? (() => window.bento.store.undo()))())
const read = (f) => readFileSync(f, 'utf8'), kb = (f) => `${Math.round(statSync(f).size / 1024)} KB`

const want = process.argv.slice(2)
try {
  for (const [app, a] of Object.entries(APPS)) {
    if (want.length && !want.includes(app)) continue
    const dist = join(root, app, 'dist-single')
    if (!existsSync(dist)) { ok(false, `${app}: not built`); continue }
    console.log(`\n${app}`)
    const world = relayWorld(), context = async () => {
      const c = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } })
      await c.route(/^https?:/, (r) => r.abort()); await world.attach(c); await world.attachBlobs(c)
      await c.addInitScript(() => { delete window.showSaveFilePicker }); return c
    }
    const ctx = await context()
    try {
      const p = await open(ctx, pathToFileURL(join(dist, readdirSync(dist).find((f) => f.endsWith('.html')))).href); await ready(p)
      // two pictures of noise: about 45 KB each, no two parts alike
      bytes ??= await p.evaluate(() => { const one = () => { const c = document.createElement('canvas'); c.width = c.height = 105; const x = c.getContext('2d'), i = x.createImageData(105, 105); for (let k = 0; k < i.data.length; k++) i.data[k] = k % 4 === 3 ? 255 : Math.random() * 256; x.putImageData(i, 0, 0); return c.toDataURL('image/png') }; return { kept: one(), deleted: one() } })
      await p.evaluate(([f, o, b]) => {
        const put = (d) => { d.assets = { ...d.assets, [o.KEEP]: b.kept, [o.GONE]: b.deleted }; new Function(`return (${f})`)()(d, o) }, s = window.bento.store
        if (s) return s.commit(() => put(s.doc))
        const d = JSON.parse(JSON.stringify(window.bento.doc)); put(d); window.bento.loadDoc(JSON.stringify(d))
      }, [a.add.toString(), { KEEP, GONE, box }, bytes])
      await p.waitForTimeout(700)
      const save = (q) => written(q, () => q.keyboard.press('Control+s'))
      const both = await save(p)
      ok(holds(read(both)) === 'kept and deleted', `before the delete the file has both (${kb(both)})`)
      await press(p, [a.invite[0], a.live]); await p.waitForTimeout(1500); await p.keyboard.press('Escape'); await p.waitForTimeout(300)
      const inviteFile = await written(p, () => press(p, a.invite)); await p.keyboard.press('Escape')

      // somebody else is there when it is deleted
      const other = await context(), b = await open(other, pathToFileURL(inviteFile).href); await ready(b); await b.waitForTimeout(1200)
      // they delete it, this one saves, and they take the delete back
      await a.del(b); await b.waitForTimeout(900); await save(p); await p.waitForTimeout(900); await undo(b); await b.waitForTimeout(1200)
      const there = (q) => q.evaluate((k) => (window.bento.doc.assets?.[k] ?? '').length, GONE), sizes = [await there(p), await there(b), await a.shows(p)]
      ok(sizes[0] > 1000 && sizes[1] > 1000 && sizes[2] === 2, `somebody deletes it, another saves, the first undoes: the picture is there for both (${sizes.join(' ')})`)
      await a.del(p); await p.waitForTimeout(900)
      const seen = await a.shows(b)
      const file = await save(p)
      // spaces keeps a version history in the file, where the picture can still be seen
      const own = app === 'spaces' ? 'kept and deleted' : 'kept', words = app === 'spaces' ? ', which its version history still shows' : ''
      ok(holds(read(file)) === own, `deleted and saved: ${holds(read(file))}${words} (${kb(file)})`)
      ok(holds(await a.text(p)) === own, 'and the file as window.bento gives it')
      const json = await copied(p)
      ok(holds(json) === 'kept', `and the document copied as JSON: ${holds(json)}`)
      const view = await written(p, () => press(p, a.view)); await p.keyboard.press('Escape'); await p.waitForTimeout(300)
      ok(holds(read(view)) === 'kept', `a view-only copy: ${holds(read(view))} (${kb(view)})`)
      const inv = await written(p, () => press(p, a.invite)); await p.keyboard.press('Escape'); await p.waitForTimeout(300)
      ok(holds(read(inv)) === own, `an invite: ${holds(read(inv))}${words}`)

      // saving is no edit: the other copy still has the bytes, and hears nothing
      await p.waitForTimeout(700)
      const has = (q) => q.evaluate((k) => k in (window.bento.doc.assets ?? {}), GONE)
      ok(seen === 1 && await has(b) && await has(p), 'both open documents still have the picture after the save')
      await b.evaluate(([app, k, box]) => { if (app === 'spaces') return void window.bento.insertBlocks('p1', null, [{ type: 'image', src: `asset:${k}` }]); const s = window.bento.store; s.change(() => { s.doc.pages[0].shapes.push({ id: 'again', kind: 'image', src: k, ...box }) }) }, [app, GONE, box])
      await b.waitForTimeout(1200)
      const again = [await a.shows(b), await a.shows(p)].join(' ')
      ok(again === '2 2' && holds(read(await save(p))) === 'kept and deleted', `used again by the other: it is in both, and in the next file (${again})`)
      await undo(p); await p.waitForTimeout(600)
      ok(await a.shows(p) >= 2 && await has(p) && holds(read(await save(p))) === 'kept and deleted', 'undo of the delete: the picture is back, and in the file')
      await other.close()

      // opened again: nothing is offered that was not lost
      const alone = await context(), c = await open(alone, pathToFileURL(both).href); await ready(c)
      await a.del(c); const f2 = await save(c); await c.waitForTimeout(3500) // a recovery copy is made by now
      await c.close(); const d = await open(alone, pathToFileURL(f2).href); await ready(d); await d.waitForTimeout(800)
      const offered = await d.evaluate(() => [...document.querySelectorAll('button')].filter((x) => x.offsetParent !== null && /^(Restore|Discard|Recover)/.test(x.textContent.trim())).length)
      ok(offered === 0 && await a.shows(d) === 1, `the saved file opened again: no recovery is offered (${offered})`)
      await alone.close()

      // an earlier copy in this browser still shows the picture; the file that is opened has left it out
      const late = await context(), q = await open(late, pathToFileURL(both).href); await ready(q)
      await q.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.title = 'Kept in the browser'; window.bento.loadDoc(JSON.stringify(d)) }); await q.waitForTimeout(3500); await q.close()
      // (in spaces: after its version history was cleared, which had kept the picture there)
      const f5 = join(dir, `${app}-without.html`)
      writeFileSync(f5, read(f2).replace(BLOCK, (_, x, y, z) => { const d = JSON.parse(y); delete d.revisions; if (app === 'spaces') delete d.assets[GONE]; return x + JSON.stringify(d).replace(/</g, '\\u003c') + z }))
      const r = await open(late, pathToFileURL(f5).href); await ready(r); await r.waitForTimeout(800)
      const lacks = !await has(r), offer = r.getByRole('button', { name: /^Restore/ }).first(); await offer.click({ timeout: 4000 }); await r.waitForTimeout(600)
      ok(lacks && await a.shows(r) === 2 && holds(read(await save(r))) === 'kept and deleted', 'an earlier copy, restored into a file that has left the picture out, brings it along')
      await late.close()

      if (app === 'spaces') {
        // a page in the Trash that alone shows the picture, with somebody following by a view-only copy
        const own2 = await context(), t = await open(own2, pathToFileURL(both).href); await ready(t)
        await t.evaluate((k) => { const s = window.bento; const d = JSON.parse(JSON.stringify(s.doc)); d.pages[0].blocks.pop(); d.pages.push({ id: 'p2', title: 'Second', blocks: [{ id: 'g2', type: 'image', src: `asset:${k}` }] }); delete d.revisions; s.loadDoc(JSON.stringify(d)); s.trashPage('p2') }, GONE); await t.waitForTimeout(500)
        const f4 = holds(read(await save(t))), v4 = await written(t, async () => { await press(t, [a.view[0], a.live]); await t.waitForTimeout(1500); await t.keyboard.press('Escape'); await t.waitForTimeout(300); await press(t, a.view) })
        await t.keyboard.press('Escape'); await t.waitForTimeout(300)
        const i4 = holds(read(await written(t, () => press(t, a.invite)))); await t.keyboard.press('Escape'); const j4 = holds(await copied(t))
        ok(f4 === 'kept and deleted' && i4 === f4 && holds(read(v4)) === 'kept' && j4 === 'kept', `only a page in the Trash shows it: in the file and an invite, not in a view-only copy or the JSON (${[f4, i4, holds(read(v4)), j4].join(' | ')})`)
        const far = await context(), u = await open(far, pathToFileURL(v4).href); await ready(u); await u.waitForTimeout(1500)
        const got = await there(u), v5 = holds(read(await save(u)))
        ok(got > 1000 && v5 === 'kept', `whoever follows live has it, and does not save it into their copy (${got}, ${v5})`)
        await t.evaluate(() => window.bento.restorePage('p2')); await u.waitForTimeout(2000)
        ok((await there(u)) > 1000 && await u.evaluate(() => window.bento.doc.pages.find((x) => x.id === 'p2')?.trashed === undefined), `the page is taken out of the Trash: whoever follows sees the picture (${await there(u)})`)
        await far.close(); await own2.close()
      }

      // with a password
      setEncryptionPassword(PASSWORD); const locked = join(dir, `${app}-locked.html`)
      const sealed = await encodeDocBody(JSON.parse(read(both).match(BLOCK)[2])); setEncryptionPassword(null)
      writeFileSync(locked, read(both).replace(BLOCK, (_, x, y, z) => x + sealed + z))
      const priv = await context(), e = await open(priv, pathToFileURL(locked).href)
      await e.fill('input[type=password]', PASSWORD); await e.keyboard.press('Enter'); await ready(e)
      await a.del(e); await e.waitForTimeout(500)
      const f3 = await save(e), text = await decryptEnvelope(JSON.parse(read(f3).match(BLOCK)[2]), PASSWORD)
      ok(holds(read(f3)) === 'neither' && holds(text) === own, `with a password: ${holds(text)} inside${words}, and nothing outside`)
      await priv.close()
    } catch (e) { ok(false, `${app}: ${String(e.message).split('\n')[0]}`) }
    await ctx.close()
  }
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }) }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
