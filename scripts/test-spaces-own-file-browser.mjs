#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A SPACE IS ONLY WRITTEN TO ITS OWN FILE, and everything typed is in what is written.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-own-file-browser.mjs
//
// The built app in Chromium with REAL files (the origin-private file system: the
// same FileSystemFileHandle a picker, a drop or the launch queue returns), read
// back from disk after each step. Only what needs a person or a host is faked:
// the answer in the save dialog, the permission prompt, and who fills the launch
// queue. `--shell <file>` runs the rows on another build.
import { readFileSync } from 'node:fs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const at = process.argv.indexOf('--shell')
const shell = readFileSync(at > 0 ? process.argv[at + 1] : new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url), 'utf8')
const ORIGIN = 'https://files.test', OPEN = 'id="bento-doc">'
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND'] })
const P = (id, html, more = {}) => ({ id, type: 'p', html, ...more })
const space = (name, more = {}) => ({
  format: 'bento/spaces', version: 1, docId: `doc-${name}`, title: `Space ${name}`, home: 'pg', theme: {},
  fields: [{ key: 'status', label: 'Status', vt: 'text' }, { key: 'who', label: 'Who', vt: 'text' }],
  pages: [
    { id: 'pg', title: `Page ${name}`, blocks: [
      { id: 'pr', type: 'prop', key: 'status', value: 'open', html: 'Status: open' },
      P('a', `Text of ${name}`), P('b', 'second'), { id: 'tb', type: 'table', rows: [['r0', 'r1'], ['r2', 'r3']], html: 'r0' },
      { id: 'cv', type: 'canvas', html: 'Map', ratio: 1.6 }, { id: 'dg', type: 'diagram', html: 'graph TD<br>A--&gt;B' }, { id: 'mt', type: 'math', html: 'x^2' },
      { id: 'im', type: 'image', src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', caption: 'cap' }, P('z', 'last[^1]', { comments: [{ id: 'cm1', author: 'Ann', at: '2026-12-01T10:00:00Z', text: 'Hello' }] }),
    ] },
    { id: 'two', title: `Second ${name}`, blocks: [P('t', 'two')] },
  ], footnotes: { 1: 'A note' }, ...more,
})
const put = (d) => { const i = shell.indexOf(OPEN) + OPEN.length, j = shell.indexOf('</' + 'script>', i); return shell.slice(0, i) + JSON.stringify(d).replace(/</g, '\\u003c') + shell.slice(j) }

/** A `bento/enc` file, sealed the way the kernel does (PBKDF2, AES-GCM). */
async function seal(d, password) {
  const e = new TextEncoder(), salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)), b64 = (u) => Buffer.from(u).toString('base64')
  const base = await crypto.subtle.importKey('raw', e.encode(password), 'PBKDF2', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 1000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
  return { format: 'bento/enc', v: 1, it: 1000, salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, e.encode(JSON.stringify(d))))) }
}
const sealed = put(await seal(space('E', { template: true }), 'pw'))

/** A window on file `name`; `launch` hands its handle over as an installed app or a host does. */
async function open(name, { launch = false, files = {}, host = false } = {}) {
  const all = { A: put(space('A')), B: put(space('B')), T: put(space('T', { template: true })), ...files }
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  await ctx.route(/.*/, (r) => {
    const u = r.request().url()
    if (u === ORIGIN + '/blank') return r.fulfill({ contentType: 'text/html', body: '<p>blank</p>' })
    const f = u.startsWith(ORIGIN) && r.request().isNavigationRequest() && all[decodeURIComponent(u.split('/').pop()).split('.')[0]]
    return f ? r.fulfill({ contentType: 'text/html', body: f }) : r.abort()
  })
  await ctx.routeWebSocket(/.*/, (w) => w.close())
  await ctx.addInitScript(({ launch, host }) => {
    const t = window.__t = { refuse: [], picks: [], pick: null, handed: false }
    const F = FileSystemFileHandle.prototype
    F.queryPermission = F.requestPermission = async function () { return t.refuse.includes(this.name) ? 'denied' : 'granted' }
    const file = async (n, create = false) => (await navigator.storage.getDirectory()).getFileHandle(n, { create })
    window.showSaveFilePicker = async (o) => {
      t.picks.push({ id: o.id, name: o.suggestedName })
      if (host && o.id === 'bento-doc') return file(launch) // a host answers "this document" with the window's file
      if (!t.pick) throw new DOMException('cancelled', 'AbortError')
      return file(t.pick, true)
    }
    if (launch) {
      Object.defineProperty(window, 'launchQueue', { value: { setConsumer: (fn) => { setTimeout(async () => { await fn({ files: [await file(launch)] }); t.handed = true }, 50) } } })
    }
    t.read = async (n) => {
      try {
        const s = new DOMParser().parseFromString(await (await (await file(n)).getFile()).text(), 'text/html').querySelector('#bento-doc')?.textContent
        return s?.trim() ? JSON.parse(s) : null
      } catch { return null }
    }
    t.drop = async (n, how) => {
      const h = await file(n)
      DataTransferItem.prototype.getAsFileSystemHandle = async () => (how === 'none' ? null : h)
      t.refuse = how === 'refused' ? [n] : []
      const dt = new DataTransfer()
      dt.items.add(new File([await (await h.getFile()).text()], n, { type: 'text/html' }))
      document.querySelector('.sp-main').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
    }
  }, { launch: launch && `${name}.bento.html`, host })
  const p = await ctx.newPage(), errors = []
  p.setDefaultTimeout(6000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('dialog', (d) => d.accept())
  await p.goto(ORIGIN + '/blank')
  await p.evaluate(async (all) => { for (const [n, html] of Object.entries(all)) { const s = await (await (await navigator.storage.getDirectory()).getFileHandle(n + '.bento.html', { create: true })).createWritable(); await s.write(html); await s.close() } }, all)
  await p.goto(`${ORIGIN}/${name}.bento.html`)
  if (files[name]?.includes('bento/enc')) return { p, errors, close: () => ctx.close(), ...api(p) }
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-page-inner'))
  if (launch) await p.waitForFunction(() => window.__t.handed)
  await p.waitForTimeout(150)
  return { p, errors, close: () => ctx.close(), ...api(p) }
}
const api = (p) => ({
  file: (n) => p.evaluate((n) => window.__t.read(n + '.bento.html'), n),
  pick: (n) => p.evaluate((n) => { window.__t.pick = n && n + '.bento.html' }, n),
  picks: () => p.evaluate(() => window.__t.picks.splice(0)),
  save: async () => { await p.keyboard.press('ControlOrMeta+s'); await p.waitForTimeout(900) },
  drop: async (n, how = 'granted') => { await p.evaluate(([n, how]) => window.__t.drop(n + '.bento.html', how), [n, how]); await p.waitForTimeout(700) },
  type: async (id, text) => { await p.locator(`[data-edit="${id}"]`).click(); await p.keyboard.press('End'); await p.keyboard.type(text) },
  menu: async (label) => {
    await p.evaluate(() => document.querySelector('[aria-label^="Save as"]').click())
    await p.waitForTimeout(150)
    await p.evaluate((l) => [...document.querySelectorAll('.bkm-open .bkm-item')].find((b) => (b.getAttribute('aria-label') ?? b.textContent).startsWith(l)).click(), label)
    await p.waitForTimeout(900)
  },
})
const text = (d, id) => String(d?.pages.flatMap((x) => x.blocks).find((b) => b.id === id)?.html ?? '').replace(/&nbsp;/g, ' ')

async function row(name, args, fn) {
  console.log(`\n${name}\n`)
  let w
  try {
    w = await open(...args)
    await fn(w)
    ok(!w.errors.length, `no page errors ${w.errors.join('; ')}`)
  } catch (e) { ok(false, `${name}: ${String(e?.message ?? e).split('\n')[0]}`) } finally { await w?.close() }
}

try {
  await row('a space opened from its file (control)', ['A', { launch: true }], async (w) => {
    await w.type('a', ', edited'); await w.save()
    ok(text(await w.file('A'), 'a') === 'Text of A, edited' && !(await w.picks()).length, '⌘S writes it into that file and asks nothing')
  })

  for (const host of [false, true]) await row(`a template, opened ${host ? 'through a host' : 'from the launch queue'}`, ['T', { launch: true, host }], async (w) => {
    const id = await w.p.evaluate(() => [window.bento.doc.docId, window.bento.doc.template ?? null])
    ok(id[0] !== 'doc-T' && id[1] === null, `opening it makes a new space, which is no template (${id})`)
    const was = JSON.stringify(await w.file('T'))
    await w.type('a', ', mine'); await w.save()
    const p1 = await w.picks()
    ok(p1.length === 1 && p1[0].id !== 'bento-doc' && JSON.stringify(await w.file('T')) === was, `⌘S asks where, and the template stays as it is (${JSON.stringify(p1)})`)
    await w.pick('N'); await w.save(); await w.picks()
    await w.type('a', ' again'); await w.save()
    const n = await w.file('N')
    ok(text(n, 'a') === 'Text of T, mine again' && !(await w.picks()).length && JSON.stringify(await w.file('T')) === was, `the answer is its own file from then on (${text(n, 'a')})`)
  })
  await row('a template, written in and reloaded before the first save', ['T'], async (w) => {
    await w.type('a', ', mine'); await w.p.waitForTimeout(3300)
    const id = () => w.p.evaluate(() => window.bento.doc.docId), ids = [await id()]
    const again = async () => { await w.p.reload(); await w.p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-page-inner')); await w.p.waitForTimeout(900); ids.push(await id()) }
    const offered = () => w.p.evaluate(() => [...document.querySelectorAll('.sp-banner button')].some((b) => b.textContent === 'Restore'))
    const answer = async (l) => { await w.p.locator('.sp-banner button', { hasText: l }).first().click(); await w.p.waitForTimeout(500) }
    const says = () => w.p.evaluate(() => window.bento.doc.pages[0].blocks.find((b) => b.id === 'a').html.replace(/&nbsp;/g, ' '))
    await again()
    ok(await offered() && await says() === 'Text of T', 'what was written is offered again')
    await again()
    ok(await offered(), 'also after a second reload without an answer')
    await answer('Restore')
    ok(await says() === 'Text of T, mine' && await id() === ids[2] && !(await w.p.evaluate(() => window.bento.doc.template)), 'Restore brings the words, and the space keeps its own identity')
    await again()
    ok(await offered(), 'they are kept until they are in a file')
    await answer('Restore'); await w.pick('N'); await w.save(); await again()
    ok(!(await offered()) && text(await w.file('N'), 'a') === 'Text of T, mine', 'and once they are, nothing is offered')
    await w.type('a', ', saved'); await w.pick('M'); await w.save(); await w.type('a', ', and since'); await w.p.waitForTimeout(3300); await again()
    ok(await offered(), 'written after the first save, not saved: offered after a reload of the template')
    await answer('Discard'); await again()
    ok(!(await offered()), 'discarded: gone')
    ok(new Set(ids).size === ids.length, `every opening makes a space of its own (${ids.length})`)
  })
  await row('a template without an identity of its own', ['U', { files: { U: put(space('U', { template: true, docId: undefined })) } }], async (w) => {
    await w.type('a', ', mine'); await w.p.waitForTimeout(3300)
    await w.p.reload(); await w.p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-page-inner')); await w.p.waitForTimeout(900)
    ok(await w.p.evaluate(() => [...document.querySelectorAll('.sp-banner button')].some((b) => b.textContent === 'Restore')), 'what was written is offered again there, too')
  })
  await row('a template opened again in the tab in which one was made and never saved', ['T'], async (w) => {
    const id = () => w.p.evaluate(() => window.bento.doc.docId), a = await id()
    await w.type('a', ', mine'); await w.p.waitForTimeout(3300)
    await w.p.goto(`${ORIGIN}/blank`); await w.p.goto(`${ORIGIN}/T.bento.html`); await w.p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-page-inner')); await w.p.waitForTimeout(900)
    ok(await id() !== a && !(await w.p.evaluate(() => JSON.stringify(window.bento.doc))).includes('mine'), 'it is another space and has nothing of the first')
  })
  await row('two spaces from one template, in a browser that only downloads', ['T'], async (w) => {
    const ids = [], ready = () => w.p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-page-inner'))
    for (let i = 0; i < 2; i++) {
      if (i) { await w.p.goto(`${ORIGIN}/T.bento.html`); await ready() }
      await w.p.evaluate(() => { delete window.showSaveFilePicker })
      await w.type('a', ` note ${i}`); await w.save(); ids.push(await w.p.evaluate(() => window.bento.doc.docId))
    }
    await w.p.goto(`${ORIGIN}/T.bento.html`); await ready(); await w.pick('C'); await w.menu('Save a copy'); ids.push(await w.p.evaluate(() => window.bento.doc.docId))
    await w.p.goto(`${ORIGIN}/T.bento.html`); await ready(); ids.push(await w.p.evaluate(() => window.bento.doc.docId))
    ok(new Set(ids).size === 4, `each is a space of its own (${ids})`)
  })
  for (const [what, more] of [['of a later version', { version: 99 }], ['with rules of a later build', { policy: 'later' }]]) await row(`a sound file ${what}`, ['L', { launch: true, files: { L: put(space('L', more)) } }], async (w) => {
    const raw = () => w.p.evaluate(async () => (await (await (await navigator.storage.getDirectory()).getFileHandle('L.bento.html')).getFile()).text()), was = await raw()
    await w.save()
    ok(await raw() === was && await w.p.evaluate(() => window.bento.readonly), 'it is open read-only, and ⌘S writes nothing over it')
    await w.save()
    ok(await w.p.evaluate(() => document.querySelectorAll('.sp-banner').length) === 1, 'why is said in one strip, however often ⌘S is pressed')
  })
  await row('a template, opened by a double click', ['T'], async (w) => {
    const was = JSON.stringify(await w.file('T'))
    await w.type('a', ', mine'); await w.save()
    const p = await w.picks()
    ok(p.length === 1 && p[0].name !== 'T.bento.html' && JSON.stringify(await w.file('T')) === was, `⌘S does not propose the template's own name (${JSON.stringify(p)})`)
  })

  await row('a template behind a password', ['E', { launch: true, files: { E: sealed } }], async (w) => {
    await w.p.locator('input[type="password"]').fill('pw'); await w.p.keyboard.press('Enter')
    await w.p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-page-inner'))
    const raw = () => w.p.evaluate(async () => (await (await (await navigator.storage.getDirectory()).getFileHandle('E.bento.html')).getFile()).text())
    const was = await raw()
    await w.type('a', ', mine'); await w.pick('N'); await w.save()
    ok((await w.picks())[0]?.id === 'bento-copy' && await raw() === was && (await w.file('N'))?.format === 'bento/enc', 'the same: it asks, the template stays, and the new file has the password too')
  })

  for (const how of ['granted', 'refused', 'none']) await row(`a second space dropped on the window, leave to write: ${how}`, ['A', { launch: true }], async (w) => {
    const b = JSON.stringify(await w.file('B'))
    await w.type('b', ' typed just now')
    await w.drop('B', how)
    const got = await w.p.evaluate(() => [window.bento.doc.title, window.bento.doc.docId, window.bento.doc.pages.length])
    ok(got[0] === 'Space A' && got[1] === 'doc-A' && got[2] === 4, `its pages come in, and the window stays the space it was (${got})`)
    await w.p.keyboard.press('Escape'); await w.save()
    const a = await w.file('A')
    ok(a.docId === 'doc-A' && a.pages.length === 4 && text(a, 'b') === 'second typed just now' && JSON.stringify(await w.file('B')) === b, `⌘S writes into the first file, with what was typed; the dropped one stays as it is (${text(a, 'b')})`)
    await w.p.evaluate(() => window.bento.undo()); await w.save()
    const u = await w.file('A')
    ok(u.pages.length === 2 && text(u, 'b') === 'second typed just now', 'undo takes the pages out, and nothing that was typed')
  })
  await row('a template dropped on the window', ['A', { launch: true }], async (w) => {
    const t = JSON.stringify(await w.file('T'))
    await w.drop('T'); await w.p.keyboard.press('Escape'); await w.save()
    const a = await w.file('A')
    ok(a.docId === 'doc-A' && !a.template && a.pages.length === 4 && JSON.stringify(await w.file('T')) === t, 'its pages come in; the space does not become a template, and the template stays')
  })

  await row('a duplicate and a copy', ['A', { launch: true }], async (w) => {
    await w.pick('D'); await w.menu('Duplicate as new space')
    await w.pick('C'); await w.menu('Save a copy')
    await w.type('a', ', after'); await w.save()
    const [a, d, c] = [await w.file('A'), await w.file('D'), await w.file('C')]
    ok(text(a, 'a') === 'Text of A, after' && text(d, 'a') === 'Text of A' && text(c, 'a') === 'Text of A', 'what is written after them goes into the first file only')
    ok(d.docId !== 'doc-A' && c.docId === 'doc-A', 'the duplicate is a space of its own, the copy the same one')
  })

  await row('a version put in while typing', ['A', { launch: true }], async (w) => {
    await w.save()
    await w.type('a', ' one'); await w.save()
    await w.type('a', ' two')
    await w.menu('Versions in this file')
    await w.p.evaluate(() => { [...document.querySelectorAll('.sp-ab-version')].at(-1).click() })
    await w.p.waitForTimeout(500)
    const back = await w.p.evaluate(() => window.bento.doc.pages[0].blocks.find((b) => b.id === 'a').html)
    await w.p.evaluate(() => window.bento.undo())
    const undone = text(await w.p.evaluate(() => window.bento.doc), 'a')
    ok(!/two/.test(back) && undone === 'Text of A one two', `⌘Z after it brings back what was typed just before (“${back}”, “${undone}”)`)
    await w.p.keyboard.press('Escape'); await w.save()
    const a = await w.file('A')
    ok(a.docId === 'doc-A' && text(a, 'a') === 'Text of A one two', 'and ⌘S writes into the same file')
  })

  const damaged = (more = {}) => { const d = space('X', more); d.pages[0].blocks[1].html = { odd: 1 }; return put(d) }
  await row('a damaged value', ['X', { launch: true, files: { X: damaged() } }], async (w) => {
    const said = () => w.p.evaluate(() => [...document.querySelectorAll('.sp-banner')].map((b) => b.textContent).join(' | '))
    const raw = () => w.p.evaluate(async () => (await (await (await navigator.storage.getDirectory()).getFileHandle('X.bento.html')).getFile()).text()), was = await raw()
    ok(/left out \(1\): pages\.0\.blocks\.1\.html = “\{"odd":1\}”/.test(await said()), `the space opens without it, and says which it is (${(await said()).slice(0, 90)})`)
    await w.type('b', ', edited'); await w.p.waitForTimeout(3200)
    ok(await raw() === was, 'nothing is written over the file by itself')
    await w.save()
    ok(await raw() === was && /write over/i.test(await said()), '⌘S asks first')
    await w.p.locator('.sp-mark').click(); await w.p.waitForTimeout(300); await w.save()
    const box = await w.p.locator('.sp-banner[data-asks] button', { hasText: 'Save a copy' }).boundingBox()
    ok(await w.p.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.sp-banner'), [box.x + 5, box.y + 5]) && await w.p.locator('[aria-modal="true"]').count() === 1, 'also with a dialog open, above which it can be answered')
    await w.p.keyboard.press('Escape'); await w.p.waitForTimeout(200)
    await w.pick('Y'); await w.p.locator('.sp-banner button', { hasText: 'Save a copy' }).click(); await w.p.waitForTimeout(800)
    ok(text(await w.file('Y'), 'b') === 'second, edited' && await raw() === was, 'a copy has what is on screen, and the file stays as it is')
    await w.save(); await w.p.locator('.sp-banner button', { hasText: 'Write over the file' }).click(); await w.p.waitForTimeout(800)
    ok(text(await w.file('X'), 'b') === 'second, edited' && await raw() !== was, 'or it is written over, when that is chosen')
    await w.type('b', '!'); await w.save()
    ok(text(await w.file('X'), 'b') === 'second, edited!', 'and not asked again')
  })
  await row('a damaged value in what comes into an open space', ['A', { launch: true, files: { X: damaged() } }], async (w) => {
    await w.drop('X')
    ok(/1 damaged value\(s\) did not come along: pages\.0\.blocks\.1\.html/.test(await w.p.evaluate(() => document.body.innerText)), 'a dropped space: its report says which')
    await w.p.keyboard.press('Escape')
    const said = await w.p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.pages[0].icon = { odd: 1 }; return [window.bento.loadDoc(JSON.stringify(d)), document.querySelector('.sp-notice')?.textContent] })
    ok(said[0] === true && /pages\.0\.icon/.test(said[1]), 'and so does JSON put in its place')
  })
  await row('a damaged value in a file the app itself saved, which was never shared', ['A', { launch: true }], async (w) => {
    await w.type('b', ' one'); await w.save()
    const d = await w.file('A')
    ok(d.collab?.on === false && d.collab.shared === false && !!d.collab.sync, 'it has keys, as every saved space has')
    d.pages[0].blocks.find((b) => b.id === 'z').html = { odd: 1 }
    const v = await open('X', { launch: true, files: { X: put(d) } })
    const s = await v.p.evaluate(() => [window.bento.readonly, document.querySelector('.sp-banner')?.textContent.slice(0, 22)])
    ok(s[0] === false && s[1] === 'Damaged values of this', `it opens to be written in (${s})`)
    await v.type('a', ', on'); await v.save(); await v.p.locator('.sp-banner button', { hasText: 'Write over the file' }).click(); await v.p.waitForTimeout(800)
    ok(text(await v.file('X'), 'a') === 'Text of A, on' && text(await v.file('X'), 'b') === 'second one', 'and is written over when that is chosen')
    await v.close()
  })
  await row('a damaged value in a shared space', ['X', { launch: true, files: { X: damaged({ collab: { room: 'wss://relay.test/d/r', key: 'k', on: true } }) } }], async (w) => {
    const s = await w.p.evaluate(() => [window.bento.readonly, `${window.bento.doc.collab?.on} ${window.bento.doc.collab?.room.includes('relay.test')}`, document.querySelector('.sp-banner')?.textContent.slice(0, 40)])
    ok(s[0] === true && s[1] === 'false false' && /^This shared space has damaged/.test(s[2]), `it is open read-only and is not live (${s})`)
    const raw = () => w.p.evaluate(async () => (await (await (await navigator.storage.getDirectory()).getFileHandle('X.bento.html')).getFile()).text()), was = await raw()
    await w.save(); ok(await raw() === was && !(await w.p.locator('.sp-banner button', { hasText: 'Write over' }).count()), 'and saving does not write over it')
    await w.p.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^(Share|Not sharing yet)/.test(b.textContent.trim() || b.title))?.click()); await w.p.waitForTimeout(300)
    await w.p.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim().startsWith('Invite'))?.click()); await w.p.waitForTimeout(700)
    ok(!(await w.picks()).some((x) => x.id !== 'bento-doc') && /damaged/.test(await w.p.evaluate(() => document.querySelector('.sp-notice')?.textContent ?? '')), 'no invite is made of it, and it says why')
  })

  await row('a word after ⌘S', ['A', { launch: true }], async (w) => {
    await w.p.keyboard.press(']'); await w.p.locator('[data-block-id="im"]').click({ position: { x: 5, y: 5 } }); await w.p.waitForTimeout(200)
    const field = w.p.locator('.sp-insp .sp-insp-txt').first()
    await field.click(); await w.p.keyboard.type('a picture of '); await w.save(); await w.p.keyboard.type('cats'); await w.save()
    const alt = (await w.file('A')).pages[0].blocks.find((b) => b.id === 'im').alt
    ok(alt === 'a picture of cats', `keeps the space before it (“${alt}”)`)
    await w.p.locator('.sp-treelink.sp-here').focus(); await w.p.keyboard.press('F2'); await w.p.waitForTimeout(150); await w.p.keyboard.type('Named'); await w.save()
    ok((await w.file('A')).pages[0].title === 'Named' && await w.p.evaluate(() => !!document.activeElement?.closest('.sp-treelink')), 'a page renamed in the list: saved, and the focus is on its row')
  })
  console.log('\n⌘S while something is being typed\n')
  const panel = async (w, id, sel, nth) => {
    await w.p.keyboard.press(']'); await w.p.locator(`[data-block-id="${id}"]`).click({ position: { x: 5, y: 5 } }); await w.p.waitForTimeout(200)
    await w.p.locator('.sp-insp ' + sel).nth(nth).click(); await w.p.keyboard.press('End'); await w.p.keyboard.type('XY')
  }
  const FIELDS = {
    'a line': [async (w) => { await w.type('a', 'XY') }, (d) => text(d, 'a')],
    'the page title': [async (w) => { await w.p.locator('[data-page-title="pg"]').click(); await w.p.keyboard.press('End'); await w.p.keyboard.type('XY') }, (d) => d.pages[0].title],
    'the name of the space': [async (w) => { await w.p.locator('.sp-doctitle').click(); await w.p.keyboard.press('End'); await w.p.keyboard.type('XY') }, (d) => d.title],
    'a table cell': [async (w) => { await w.p.locator('[data-cell="tb"]').nth(1).click(); await w.p.keyboard.press('End'); await w.p.keyboard.type('XY') }, (d) => JSON.stringify(d.pages[0].blocks.find((b) => b.id === 'tb').rows)],
    'a property on the page': [async (w) => { await w.p.locator('[data-block-id="pr"] [data-edit-field]').first().click(); await w.p.waitForTimeout(250); await w.p.keyboard.type('XY') }, null],
    'the name of a page in the list': [async (w) => { await w.p.locator('.sp-treelink.sp-here').focus(); await w.p.keyboard.press('F2'); await w.p.waitForTimeout(150); await w.p.keyboard.press('End'); await w.p.keyboard.type('XY') }, (d) => d.pages[0].title, 'done'],
    'a footnote': [async (w) => { await w.p.locator('[data-edit-note]').first().click(); await w.p.keyboard.press('End'); await w.p.keyboard.type('XY') }, (d) => JSON.stringify(d.footnotes)],
    'the source of a diagram': [async (w) => { await w.p.locator('[data-block-id="dg"]').click(); await w.p.waitForTimeout(200); await w.p.keyboard.press('ControlOrMeta+End'); await w.p.keyboard.type('XY') }, (d) => text(d, 'dg')],
    'a formula': [async (w) => { await w.p.locator('[data-block-id="mt"]').click(); await w.p.waitForTimeout(200); await w.p.keyboard.press('End'); await w.p.keyboard.type('XY') }, (d) => text(d, 'mt')],
    'the name of a canvas': [async (w) => { const e = w.p.locator('[data-block-id="cv"] [contenteditable], [data-edit="cv"]').first(); await e.click(); await w.p.keyboard.press('End'); await w.p.keyboard.type('XY') }, (d) => text(d, 'cv')],
    'the description of a picture, in the panel': [async (w) => { await panel(w, 'im', '.sp-insp-txt', 0) }, (d) => String(d.pages[0].blocks.find((b) => b.id === 'im').alt)],
    'another name of the page, in the panel': [async (w) => { await panel(w, 'im', '.sp-insp-txt', 1) }, (d) => JSON.stringify(d.pages[0])],
    'the title in About': [async (w) => { await w.p.locator('.sp-mark').click(); await w.p.waitForTimeout(200); const i = w.p.locator('[aria-modal="true"] input[type="text"], [aria-modal="true"] input:not([type])').last(); await i.click(); await w.p.keyboard.press('End'); await w.p.keyboard.type('XY') }, (d) => d.title],
    // (the marker is there as the space opens: it used to wait for the next page)
    'an answer to a comment': [async (w) => { await w.p.evaluate(() => document.querySelector('.sp-cm-mark').click()); await w.p.waitForTimeout(250); await w.p.keyboard.type('XY') }, null],
  }
  for (const [name, [enter, read, done]] of Object.entries(FIELDS)) {
    let w
    try {
      w = await open('A', { launch: true })
      await enter(w)
      const native = w.p.evaluate(() => new Promise((r) => { window.addEventListener('keydown', (e) => { if (e.key === 's') setTimeout(() => r(e.defaultPrevented), 0) }, true) }))
      await w.p.waitForTimeout(50); await w.save()
      const handled = await Promise.race([native, w.p.waitForTimeout(300).then(() => 'no key')])
      const d = await w.file('A')
      const focus = await w.p.evaluate(() => document.activeElement?.tagName + '.' + (document.activeElement?.className ?? ''))
      await w.p.keyboard.type('Z')
      const typed = await w.p.evaluate(() => { const e = document.activeElement; return (e?.value ?? e?.textContent ?? '') })
      if (read) ok(handled === true && /XY/.test(read(d)) && (done || /XYZ/.test(typed)), `${name}: in the file${done ? '' : ', and one can go on typing'} (${handled}; “${read(d).slice(0, 60)}”; ${focus} “${typed.slice(-20)}”)`)
      else ok(handled === true && /XYZ/.test(typed), `${name}: still there, and one can go on typing (${handled}; ${focus} “${typed.slice(-20)}”)`)
      if (w.errors.length) ok(false, `${name}: ${w.errors.join('; ')}`)
    } catch (e) { ok(false, `${name}: ${String(e?.message ?? e).split('\n')[0]}`) } finally { await w?.close() }
  }
} finally { await browser.close() }
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
