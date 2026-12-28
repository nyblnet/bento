#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces: features that meet each other, on the built shell, with trusted input.
//
// Every feature has its own rig, and each of those passes on a build that has
// only that feature. What this file holds is the behaviour that exists only
// where two of them meet: the same key, the same paste, the same menu row, the
// same file dropped on the window. Each row names the pair.
//
//   npm run build:single --prefix spaces
//   PLAYWRIGHT_MODULE=<path>/playwright/index.mjs node scripts/test-spaces-together-browser.mjs
import { crc32 } from 'node:zlib'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0
let failures = 0
function ok(cond, msg) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const SHELL = new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url).href
const W = 60
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
await ctx.route(/^https?:/, (r) => r.abort())

// a store-only .zip, built here so no archive is checked in
const te = new TextEncoder()
function zip(entries) {
  const chunks = []
  const cd = []
  let off = 0
  for (const e of entries) {
    const raw = typeof e.data === 'string' ? te.encode(e.data) : e.data
    const body = e.deflate ? raw : raw
    const name = te.encode(e.name)
    const crc = crc32(raw)
    const lh = new DataView(new ArrayBuffer(30))
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(8, e.deflate ? 8 : 0, true)
    lh.setUint32(14, crc, true); lh.setUint32(18, body.length, true); lh.setUint32(22, e.declare ?? raw.length, true); lh.setUint16(26, name.length, true)
    chunks.push(new Uint8Array(lh.buffer), name, body)
    const ch = new DataView(new ArrayBuffer(46))
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(10, e.deflate ? 8 : 0, true)
    ch.setUint32(16, crc, true); ch.setUint32(20, body.length, true); ch.setUint32(24, e.declare ?? raw.length, true)
    ch.setUint16(28, name.length, true); ch.setUint32(42, off, true)
    cd.push(new Uint8Array(ch.buffer), name)
    off += 30 + name.length + body.length
  }
  const cdSize = cd.reduce((n, c) => n + c.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true)
  end.setUint32(12, cdSize, true); end.setUint32(16, off, true)
  return Buffer.concat([...chunks, ...cd, new Uint8Array(end.buffer)])
}

/** Drop files on the page the way a person does. */
const drop = (p, files) => p.evaluate((fs) => {
  const dt = new DataTransfer()
  for (const f of fs) dt.items.add(new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name))
  const at = document.querySelector('.sp-page')
  for (const type of ['dragover', 'drop']) at.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }))
}, files.map((f) => ({ name: f.name, b64: Buffer.from(f.data).toString('base64') })))

/** A fresh tab holding these pages, open on `home`. One tab per section, so no section depends on another. */
async function open(pages, extra = {}) {
  const p = await ctx.newPage()
  p.on('dialog', (d) => void d.accept())
  p.on('pageerror', (e) => ok(false, `no page error (${e.message})`))
  p.setDefaultTimeout(5000)
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-mark'))
  await p.evaluate(({ pages, extra }) => {
    const doc = JSON.parse(JSON.stringify(window.bento.doc))
    Object.assign(doc, extra, { pages })
    if (!window.bento.loadDoc(JSON.stringify(doc))) throw new Error('the rig space did not load')
  }, { pages, extra })
  await go(p, 'home')
  return p
}
const go = async (p, id) => {
  await p.evaluate((id) => { location.hash = `#p/${id}` }, id)
  await p.waitForFunction((id) => document.querySelector(`.sp-tree a.sp-here[href="#p/${id}"]`), id)
  await p.waitForTimeout(W)
}
const blocks = (p, id = 'home') => p.evaluate((id) => window.bento.doc.pages.find((x) => x.id === id)?.blocks ?? [], id)
const caretIn = async (p, id) => {
  await p.locator(`.sp-main [data-edit="${id}"]`).click()
  await p.keyboard.press('End')
  await p.waitForTimeout(W)
}
const section = async (name, run) => {
  console.log(`\n${name}`)
  try { await run() } catch (e) { ok(false, `${name}: the run reached its end (stopped at: ${String(e?.message ?? e).split('\n')[0]})`) }
}

// ---- block references × structured paste ------------------------------------
await section('copying blocks, and pasting them', async () => {
  const p = await open([
    { id: 'home', title: 'Home', blocks: [{ id: 'h1', type: 'p', html: 'Here: ' }, { id: 'h2', type: 'pagelink', page: 'other' }] },
    { id: 'other', title: 'Other', blocks: [{ id: 'o1', type: 'p', html: 'There' }] },
  ])
  // the page card, through the block menu's own Copy, and a real paste
  await p.locator('.sp-main [data-block-id="h2"]').hover()
  await p.locator('.sp-main [data-block-id="h2"] > .sp-gutter button[aria-label="Block options"]').click()
  await p.getByRole('menuitem', { name: 'Copy', exact: true }).click()
  await p.waitForTimeout(W)
  await caretIn(p, 'h1')
  await p.keyboard.press(`${MOD}+v`)
  await p.waitForTimeout(W * 3)
  const now = await blocks(p)
  ok(now.filter((b) => b.type === 'pagelink' && b.page === 'other').length === 2 && now.find((b) => b.id === 'h1').html.trim() === 'Here:',
    `a copied page card pastes as a page card, not as a link in the line (${now.map((b) => b.type).join(', ')}; ${JSON.stringify(now[0].html)})`)
  await p.close()
})

// ---- block references × the Trash --------------------------------------------
await section('a block of a page in the Trash', async () => {
  const p = await open([
    { id: 'home', title: 'Home', blocks: [{ id: 'h1', type: 'p', html: '' }, { id: 'h2', type: 'embed', page: 'old', block: 'o1', html: '<a href="#p/old/o1">Old plan</a>' }] },
    { id: 'old', title: 'Old plan', blocks: [{ id: 'o1', type: 'p', html: 'the hidden sentence' }] },
  ])
  const embed = () => p.locator('.sp-main [data-block-id="h2"]').innerText()
  ok((await embed()).includes('the hidden sentence'), 'control: the embed of one block shows it')
  await p.evaluate(() => window.bento.trashPage('old'))
  await p.waitForTimeout(W)
  ok(!(await embed()).includes('the hidden sentence') && /Trash/.test(await embed()), `the embed says the page is in the Trash and shows none of it (${JSON.stringify(await embed())})`)
  // reading view swallows ⌘Z, and a page in the Trash is locked like the reading view
  await p.evaluate(() => { location.hash = '#p/old' })
  await p.waitForTimeout(W)
  await p.keyboard.press(`${MOD}+z`)
  await p.waitForTimeout(W)
  ok(await p.evaluate(() => window.bento.trash().length) === 0, 'with the deleted page in view, ⌘Z takes the delete back')
  await p.close()
})

// ---- favorites and recents × the Trash ---------------------------------------
await section('a favorite that is deleted', async () => {
  const p = await open([
    { id: 'home', title: 'Home', blocks: [{ id: 'h1', type: 'p', html: 'x' }] },
    { id: 'star', title: 'Starred', blocks: [{ id: 's1', type: 'p', html: 'y' }] },
  ])
  await go(p, 'star')
  await p.keyboard.press(`${MOD}+Shift+f`)
  await go(p, 'home')
  const favs = () => p.locator('.sp-fav-row').allInnerTexts()
  const recent = async () => {
    await p.keyboard.press(`${MOD}+k`)
    await p.waitForTimeout(W * 2)
    const r = await p.locator('.sp-recent').allInnerTexts()
    await p.keyboard.press('Escape')
    await p.waitForTimeout(W)
    return r
  }
  const has = (l) => l.some((x) => x.includes('Starred'))
  ok(has(await favs()) && has(await recent()), 'control: the page is a favorite and a recent one')
  await p.evaluate(() => window.bento.trashPage('star'))
  await p.waitForTimeout(W)
  const f = await favs(), r = await recent()
  ok(!has(f) && !has(r), `in the Trash it is in neither list (${JSON.stringify([f, r])})`)
  await p.evaluate(() => window.bento.restorePage('star'))
  await p.waitForTimeout(W)
  ok(has(await favs()), 'restored, its star is back')
  await p.close()
})

// ---- the right-click menu × block references --------------------------------
await section('Copy link to block, from a right-click', async () => {
  const p = await open([
    { id: 'home', title: 'Home', blocks: [{ id: 'h1', type: 'p', html: 'See ' }] },
    { id: 'long', title: 'Long page', blocks: [...Array.from({ length: 60 }, (_, i) => ({ id: `l${i}`, type: 'p', html: `line ${i}` })), { id: 'far', type: 'p', html: 'the far line' }] },
  ])
  await go(p, 'long')
  await p.locator('.sp-main [data-edit="far"]').click({ button: 'right' })
  const rows = p.locator('.bkm-open > .bkm-menu .bkm-item', { hasText: 'Copy link to block' })
  ok(await rows.count() === 1, `the menu offers it once (${await rows.count()})`)
  await rows.first().click()
  await p.waitForTimeout(W)
  await go(p, 'home')
  await caretIn(p, 'h1')
  await p.keyboard.press(`${MOD}+v`)
  await p.waitForTimeout(W * 3)
  const html = (await blocks(p)).find((b) => b.id === 'h1').html
  ok((html.match(/href="#p\/long\/far"/g) ?? []).length === 1, `pasted, it is one link to that block (${html})`)
  await p.locator('.sp-main [data-edit="h1"] a').click()
  await p.waitForFunction(() => document.querySelector('.sp-main [data-edit="far"]'))
  await p.waitForTimeout(700)
  const at = await p.evaluate(() => { const r = document.querySelector('.sp-main [data-edit="far"]').getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: innerHeight } })
  ok(at.top >= 0 && at.bottom <= at.h, `and following it scrolls to the block (${JSON.stringify(at)})`)
  await p.close()
})

// ---- block selection × structured paste, and × the right-click menu ----------
await section('several blocks selected', async () => {
  const p = await open([
    { id: 'home', title: 'Home', blocks: [
      { id: 'a', type: 'callout', html: 'Mind this', tone: 'warning' }, { id: 'a1', type: 'p', html: 'inside', parent: 'a' },
      { id: 'b', type: 'todo', html: 'done one', done: true }, { id: 'c', type: 'p', html: '' },
    ] },
  ])
  const sel = () => p.locator('.sp-main [aria-selected="true"]').count()
  await p.locator('.sp-main [data-edit="a"]').click()
  await p.keyboard.press('Escape')
  await p.keyboard.press('Shift+ArrowDown')
  await p.keyboard.press('Shift+ArrowDown')
  await p.waitForTimeout(W)
  const n = await sel()
  ok(n >= 2, `Esc and ⇧↓ select them (${n})`)
  // the pair: a right-click on one of them is a menu for all of them
  await p.locator('.sp-main [data-edit="b"]').click({ button: 'right' })
  const menu = p.locator('.bkm-open > .bkm-menu')
  ok(/[23] blocks selected/i.test(await menu.innerText()), `a right-click inside the selection acts on the selection (${JSON.stringify((await menu.innerText()).split('\n')[0])})`)
  await p.keyboard.press('Escape')
  ok(await sel() === n, 'and closing that menu keeps it')
  await p.keyboard.press(`${MOD}+c`)
  await caretIn(p, 'c')
  await p.keyboard.press(`${MOD}+v`)
  await p.waitForTimeout(W * 3)
  const now = await blocks(p), copy = now.filter((b) => !['a', 'a1', 'b'].includes(b.id))
  const call = copy.find((b) => b.type === 'callout')
  ok(call?.tone === 'warning' && copy.some((b) => b.parent === call.id && b.html === 'inside') && copy.some((b) => b.type === 'todo' && b.done === true),
    `⌘C there pastes the same blocks: the callout with its tone and its child, the ticked to-do (${copy.map((b) => b.type + (b.parent ? '↳' : '')).join(', ')})`)
  await p.close()
})

// ---- foldable sections × links, the outline and the toc block ----------------
await section('a link into something folded', async () => {
  const lines = (k) => Array.from({ length: 30 }, (_, i) => ({ id: `${k}${i}`, type: 'p', html: `${k} ${i}` }))
  const p = await open([
    { id: 'home', title: 'Home', blocks: [
      { id: 'toc', type: 'toc', html: 'Contents' }, { id: 'one', type: 'h1', html: 'One' }, ...lines('x'),
      { id: 'sub', type: 'h2', html: 'Inside one' }, ...lines('y'),
      { id: 'th', type: 'h1', html: 'Closed', toggle: true, open: false }, { id: 'deep', type: 'p', html: 'in the toggle heading', parent: 'th' }, ...lines('z'),
    ] },
    { id: 'from', title: 'From', blocks: [{ id: 'f1', type: 'p', html: 'to <a href="#p/home/y5">y five</a> and <a href="#p/home/deep">deep</a>' }] },
  ])
  const seen = (id) => p.evaluate((id) => { const r = document.querySelector(`.sp-main [data-block-id="${id}"]`)?.getBoundingClientRect(); return !!r && r.height > 0 && r.top >= 0 && r.top < innerHeight }, id)
  const fold = async () => {
    await p.locator('.sp-main [data-block-id="one"]').hover()
    await p.locator('.sp-main [data-block-id="one"] .sp-fold').click()
    await p.waitForTimeout(W)
  }
  const top = () => p.evaluate(() => { document.querySelector('.sp-main').scrollTop = 0 })
  await fold()
  ok(!(await seen('sub')), 'control: the section is folded away')
  await p.locator('.sp-main a[data-toc="sub"]').click()
  await p.waitForTimeout(900)
  ok(await seen('sub'), 'the table of contents opens the section and goes to its heading')
  await top(); await fold()
  await p.locator('.sp-outline a', { hasText: 'Inside one' }).click()
  await p.waitForTimeout(900)
  ok(await seen('sub'), 'so does the outline')
  await top(); await fold()
  await go(p, 'from')
  await p.locator('.sp-main a', { hasText: 'y five' }).click()
  await p.waitForTimeout(900)
  ok(await seen('y5'), 'and a block link from another page')
  const before = JSON.stringify(await blocks(p))
  await go(p, 'from')
  await p.locator('.sp-main a', { hasText: 'deep' }).click()
  await p.waitForTimeout(900)
  ok(await seen('deep') && JSON.stringify(await blocks(p)) === before, 'a link into a closed toggle heading shows the block, and following it is not an edit')
  await p.close()
})

// ---- Notion import × document import: one way in for a .zip -------------------
await section('a .zip dropped on the window', async () => {
  const id = 'a'.repeat(31)
  const notes = zip([{ name: `Trip ${id}1.md`, data: '# Trip\n\nPack light.\n' }, { name: `Trip ${id}1/Rome ${id}2.md`, data: '# Rome\n\nBy train.\n' }])
  const page = zip([{ name: 'Report.html', data: '<html><head><title>Report</title></head><body><h1>Findings</h1><p>All fine.</p></body></html>' }, { name: 'images/image1.png', data: 'x' }])
  const titles = (p) => p.evaluate(() => window.bento.doc.pages.map((x) => x.title))
  const p = await open([{ id: 'home', title: 'Home', blocks: [{ id: 'h1', type: 'p', html: 'x' }] }])
  await drop(p, [{ name: 'Export.zip', data: notes }])
  await p.waitForFunction(() => window.bento.doc.pages.some((x) => x.title === 'Rome'))
  let now = await titles(p)
  ok(now.includes('Trip') && now.includes('Rome'), `a zip of notes is a Notion export: its pages arrive (${now.join(', ')})`)
  await p.keyboard.press('Escape')
  await drop(p, [{ name: 'Report.zip', data: page }])
  await p.waitForFunction(() => window.bento.doc.pages.some((x) => x.blocks.some((b) => b.html === 'All fine.')))
  now = await titles(p)
  ok(!now.includes('Report.html'), `a zip of a web page is a document: one page of its words (${now.join(', ')})`)
  await p.keyboard.press('Escape')
  const n = now.length
  await drop(p, [{ name: 'Export.zip', data: zip([{ name: `Milan ${id}3.md`, data: '# Milan\n' }]) }, { name: 'Report.zip', data: page }])
  await p.waitForFunction(() => window.bento.doc.pages.some((x) => x.title === 'Milan'))
  await p.waitForTimeout(W * 3)
  const said = await p.locator('[role=dialog]').filter({ visible: true }).last().innerText()
  ok((await titles(p)).length >= n + 1 && said.includes('Report.zip'), 'both at once: the notes arrive, and the report names the document it left out')
  await p.close()
})

// ---- present × the newer blocks ---------------------------------------------
await section('presenting a page of the newer blocks', async () => {
  const p = await open([{ id: 'home', title: 'Home', blocks: [
    { id: 't', type: 'h1', html: 'Answer', toggle: true, open: false }, { id: 'in', type: 'p', html: 'forty-two', parent: 't' },
    { id: 'n', type: 'h1', html: 'Next' },
    { id: 'L', type: 'columns' }, { id: 'A', type: 'column', parent: 'L' }, { id: 'a', type: 'p', html: 'left $x^2$', parent: 'A' }, { id: 'B', type: 'column', parent: 'L' }, { id: 'b', type: 'diagram', html: 'flowchart LR<br>  A --&gt; B', parent: 'B' },
  ] }])
  await p.keyboard.press('F5')
  await p.waitForSelector('.sp-pres-stage, .sp-pres')
  await p.waitForTimeout(400)
  const text = () => p.evaluate(() => { const s = document.querySelector('.sp-pres'); return s ? s.innerText : '' })
  const step = async () => { await p.keyboard.press('ArrowRight'); await p.waitForTimeout(250) }
  for (let i = 0; i < 3 && !(await text()).includes('Answer'); i++) await step()
  ok(!(await text()).includes('forty-two'), 'a toggle heading starts folded')
  await step()
  ok((await text()).includes('forty-two') && (await text()).includes('Answer'), '→ opens it in place')
  await step()
  const at = await p.evaluate(() => {
    const s = document.querySelector('.sp-pres'), box = (q) => s.querySelector(q)?.getBoundingClientRect()
    const a = box('[data-block-id="A"]'), b = box('[data-block-id="B"]')
    return { side: !!a && !!b && a.width > 0 && b.left >= a.right - 1 && Math.abs(a.top - b.top) < 2, svg: (box('[data-block-id="b"] svg')?.width ?? 0) > 20, math: !!s.querySelector('math') || [...s.querySelectorAll('*')].some((x) => x.shadowRoot?.querySelector('math')) }
  })
  ok(at.side && at.svg && at.math, `columns stand side by side, with the diagram and the formula drawn (${JSON.stringify(at)})`)
  await p.close()
})

// ---- exports × the newer blocks: what only a browser draws --------------------
await section('exporting a page of the newer blocks', async () => {
  const p = await open([{ id: 'home', title: 'Home', blocks: [
    { id: 'L', type: 'columns' }, { id: 'A', type: 'column', parent: 'L' }, { id: 'a', type: 'p', html: 'left side', parent: 'A' }, { id: 'B', type: 'column', parent: 'L' }, { id: 'b', type: 'p', html: 'right side', parent: 'B' },
    { id: 'm', type: 'math', html: '\\sqrt{2}' }, { id: 'd', type: 'diagram', html: 'flowchart LR<br>  Start --&gt; Finish' },
  ] }])
  const save = async (row) => {
    await p.locator('button[aria-label^="Save as"]').filter({ visible: true }).first().click()
    await p.getByRole('menuitem', { name: row }).click()
    const got = p.waitForEvent('download')
    await p.locator('[role=dialog]').filter({ visible: true }).last().getByRole('button', { name: /^(Export|Download|Save)/ }).last().click()
    return (await import('node:fs')).readFileSync(await (await got).path())
  }
  const html = (await save(/^Export page as HTML/)).toString('utf8')
  const q = await ctx.newPage()
  await q.setContent(html)
  const see = await q.evaluate(() => {
    const box = (e) => { const r = e?.getBoundingClientRect(); return r && { x: r.left, y: r.top, w: r.width, h: r.height } }
    const cols = [...document.querySelectorAll('.col')].map(box), img = document.querySelector('.fig img')
    return { side: cols.length === 2 && cols[1].x >= cols[0].x + cols[0].w && cols[0].y === cols[1].y, math: box(document.querySelector('.math math')), img: box(img), svg: img?.src.startsWith('data:image/svg+xml') && atob(img.src.split(',')[1]).includes('Finish'), scripts: document.scripts.length }
  })
  ok(see.side && see.math?.h > 10 && see.img?.w > 80 && see.svg && see.scripts === 0, `the web page has the columns side by side, the formula and the diagram drawn (${JSON.stringify(see)})`)
  await q.close()
  const names = [...(await save(/^Export page as Word/)).toString('latin1').matchAll(/word\/media\/image\d+\.png/g)].map((m) => m[0])
  ok(new Set(names).size === 2, `the Word document carries both as pictures (${[...new Set(names)].join(', ')})`)
  await p.close()
})

await section('the palette and the features it grew up beside', async () => {
  const p = await open([
    { id: 'home', title: 'Home', blocks: [{ id: 'h', type: 'p', html: 'hello' }] },
    { id: 'kid', title: 'Kid', parent: 'home', blocks: [] },
    { id: 'gone', title: 'Gone', parent: 'home', blocks: [], trashed: { at: '2026-12-01T00:00:00.000Z' } },
  ])
  const run = async (q) => {
    await p.keyboard.press(`${MOD}+Shift+P`)
    await p.locator('.sp-pal-input').waitFor()
    await p.keyboard.type(q)
    await p.waitForTimeout(W)
  }
  await run('duplicate page')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(W)
  const pages = await p.evaluate(() => window.bento.doc.pages.map((x) => [x.title, x.parent ?? '', x.id]))
  const copy = pages.find((x) => x[0] === 'Home (copy)')
  ok(copy && pages.length === 5 && pages.some((x) => x[0] === 'Kid' && x[1] === copy[2]), `Duplicate page brings its subpages, not the deleted one (${JSON.stringify(pages.map((x) => x[0]))})`)
  await go(p, 'home')
  await run('go to page')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(W)
  const offered = await p.locator('.sp-pal-list [role=option]').allInnerTexts()
  ok(offered.length === 4 && !offered.some((x) => x.includes('Gone')), `Go to page… does not offer the Trash (${JSON.stringify(offered)})`)
  await p.keyboard.press('Escape')
  await run('move to trash')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(W)
  const cut = await p.evaluate(() => !!window.bento.doc.pages.find((x) => x.id === 'home').trashed)
  await p.evaluate(() => { location.hash = '#p/home' })
  await p.waitForTimeout(W)
  await run('undo')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(W)
  ok(cut && await p.evaluate(() => !window.bento.doc.pages.find((x) => x.id === 'home').trashed), 'Undo in the palette brings a deleted page back while it is in view')
  for (const [q, name] of [['export page as word', /Word/], ['trash', /Trash/], ['types', /Types|types/]]) {
    await run(q)
    await p.keyboard.press('Enter')
    const d = p.locator('[role=dialog]').filter({ visible: true }).last()
    await d.waitFor()
    const label = await d.getAttribute('aria-label') ?? await d.innerText()
    ok(name.test(label), `"${q}" opens its dialog (${label.slice(0, 40)})`)
    await p.keyboard.press('Escape')
    await p.waitForTimeout(W)
  }
  await p.close()
})

await section('copying a line that holds a date and a formula', async () => {
  const p = await open([{ id: 'home', title: 'Home', blocks: [
    { id: 'a', type: 'p', html: 'Ship @2026-12-24 with $x^2$ now' }, { id: 'f', type: 'p', html: 'Only $y^2$ here' },
    { id: 'H', type: 'h1', html: 'Section', toggle: true }, { id: 'in', type: 'p', html: '⏰@2099-01-02 10:00 folded', parent: 'H' },
  ] }])
  const copied = (from, to) => p.evaluate(([from, to]) => {
    const host = (id) => document.querySelector(`.sp-main [data-edit="${id}"]`)
    // focus inside one line clamps a selection to it, as the browser's own does
    // (and leaving a line redraws its chips, so before the range is made)
    if (from === to) host(from).focus(); else document.activeElement?.blur()
    const r = document.createRange()
    r.setStart(host(from), 0); r.setEnd(host(to), host(to).childNodes.length)
    getSelection().removeAllRanges(); getSelection().addRange(r)
    let got = null
    const see = (e) => { got = { types: [...e.clipboardData.types], text: e.clipboardData.getData('text/plain') } }
    window.addEventListener('copy', see)
    document.execCommand('copy')
    window.removeEventListener('copy', see)
    return got
  }, [from, to])
  const one = await copied('a', 'a')
  ok(one?.text === 'Ship @2026-12-24 with $x^2$ now', `inside one line both chips copy as what was typed (${JSON.stringify(one)})`)
  const f = await copied('f', 'f')
  ok(f?.text === 'Only $y^2$ here', `a formula alone copies its source (${JSON.stringify(f)})`)
  const many = await copied('a', 'f')
  ok(many?.types.some((x) => /bento/.test(x)) && many.text.includes('$y^2$'), `across lines the blocks themselves are copied, chips or not (${JSON.stringify(many?.types)})`)
  await p.close()
})

await section('two pages side by side, and the features beside them', async () => {
  const p = await open([
    { id: 'home', title: 'Home', blocks: [{ id: 'l', type: 'p', html: 'See <a href="#p/other/deep">deep</a> and <a href="#p/other">other</a>' }, { id: 'h2', type: 'h2', html: 'Only on home' }, { id: 'h3', type: 'h2', html: 'And this' }] },
    { id: 'other', title: 'Other', blocks: [
      { id: 'o1', type: 'p', html: 'first line' }, { id: 'o2', type: 'p', html: 'on @2026-12-24' }, { id: 'dg', type: 'diagram', html: 'flowchart LR<br>  A --&gt; B' },
      { id: 'oh', type: 'h2', html: 'Other heading' }, { id: 'oh2', type: 'h2', html: 'Second heading' },
      ...Array.from({ length: 30 }, (_, i) => ({ id: `f${i}`, type: 'p', html: `filler ${i}` })),
      { id: 'T', type: 'h1', html: 'Folded', toggle: true, collapsed: true }, { id: 'deep', type: 'p', html: 'the deep one', parent: 'T' },
    ] },
  ])
  const pane = (i) => p.locator(`.sp-pane[data-pane="${i}"] .sp-main`)
  await p.locator('.sp-main a', { hasText: 'deep' }).click({ modifiers: [MOD] })
  // (the scroll there is a smooth one)
  await p.waitForFunction(() => { const r = document.querySelector('[data-pane="1"] [data-block-id="deep"]')?.getBoundingClientRect(); return r?.height && r.bottom < innerHeight }, null, { timeout: 3000 }).catch(() => {})
  const deep = await pane(1).locator('[data-block-id="deep"]').boundingBox().catch(() => null)
  ok(deep && deep.height > 5 && deep.y > 0 && deep.y < 900, `a block link opened to the side arrives at its block, through the fold (${JSON.stringify(deep)})`)
  const outline = () => p.locator('.sp-outline').evaluate((n) => n.textContent)
  const side = await outline()
  await pane(0).locator('[data-edit="l"]').click({ position: { x: 5, y: 5 } })
  await p.waitForTimeout(W)
  const first = await outline()
  ok(side.includes('Other heading') && !side.includes('Only on home') && first.includes('Only on home') && !first.includes('Other heading'), `the outline is the focused page's (${JSON.stringify([side.slice(0, 40), first.slice(0, 40)])})`)

  // a section folds in the pane the key is pressed in, whichever was painted last
  await pane(1).locator('[data-edit="oh2"]').click()
  await p.keyboard.press(`${MOD}+Enter`)
  await p.waitForTimeout(W)
  const hid = await pane(1).locator('[data-block-id="f0"]').isVisible()
  await pane(1).locator('[data-edit="oh2"]').click()
  await p.keyboard.press(`${MOD}+Enter`)
  await p.waitForTimeout(W)
  ok(!hid && await pane(1).locator('[data-block-id="f0"]').isVisible(), '⌘⏎ folds and unfolds the section in the pane it is pressed in')

  // blocks selected in the second pane, while the other pane repaints
  await pane(1).evaluate((m) => { m.scrollTop = 0 })
  await pane(1).locator('[data-edit="o1"]').click()
  await p.keyboard.press('Escape')
  await p.waitForTimeout(W)
  const marked = () => p.evaluate(() => [...document.querySelectorAll('.sp-pane')].map((n) => [...n.querySelectorAll('.sp-bsel')].map((b) => b.dataset.blockId).join()))
  const sel = await marked()
  await p.evaluate(() => window.bento.setTitle?.('Renamed') ?? window.bento.commit?.(() => {}))
  await p.waitForTimeout(W * 2)
  const still = await marked()
  ok(sel.join('|') === '|o1' && still.join('|') === '|o1', `Esc selects the block in the second pane, and a repaint of the first leaves it selected (${JSON.stringify([sel, still])})`)
  const home = (await blocks(p)).length
  await p.keyboard.press('Delete')
  await p.waitForTimeout(W)
  ok(!(await blocks(p, 'other')).some((b) => b.id === 'o1') && (await blocks(p)).length === home, 'Delete takes it from the page it is on')

  // the same page in both panes: a diagram's source opens where it was clicked
  await pane(0).locator('a', { hasText: 'other' }).click()
  await p.waitForTimeout(W * 2)
  await pane(1).locator('[data-block-id="dg"] .sp-dg-body').click()
  await p.waitForTimeout(W * 2)
  const src = await p.evaluate(() => [...document.querySelectorAll('.sp-pane')].map((n) => n.querySelectorAll('.sp-dg-edit').length))
  ok(src.join() === '0,1', `a diagram's source opens in the pane it was clicked in (${src})`)
  await p.keyboard.type(' --> C')
  await p.waitForTimeout(500)
  ok((await blocks(p, 'other')).find((b) => b.id === 'dg').html.includes('C') && await p.evaluate(() => document.activeElement?.classList.contains('sp-dg-src')), 'and typing in it goes on while the other pane follows')

  // a date chip in the second pane answers
  await pane(1).locator('.sp-at-date').first().click()
  await p.waitForTimeout(W * 2)
  ok(await p.evaluate(() => window.bento.doc.pages.some((x) => x.journal === '2026-12-24')), 'a date in the second pane opens its journal entry')

  // the page of the other pane moved to the Trash
  await p.evaluate(() => { const i = document.querySelector('.sp-tree a[href="#p/other"]'); i.focus() })
  await p.locator('.sp-tree a[href="#p/other"]').first().click({ button: 'right' })
  await p.getByRole('menuitem', { name: 'Move to Trash' }).click()
  await p.waitForTimeout(W * 2)
  ok(await p.evaluate(() => !document.querySelector('.sp-pane') && !!window.bento.doc.pages.find((x) => x.id === 'other')?.trashed), 'moving the other pane’s page to the Trash closes that pane')
  await p.close()
})

await section('the window built again by a language change', async () => {
  const p = await open([{ id: 'home', title: 'Home', blocks: [{ id: 'a', type: 'p', html: 'one' }, { id: 'T', type: 'toggle', html: 'fold' }, { id: 'k', type: 'p', html: 'kid', parent: 'T' }] }])
  const speak = async (name) => {
    await p.locator('.sp-lang').click()
    await p.getByText(name, { exact: true }).click()
    await p.waitForTimeout(W * 2)
  }
  // ONE switch: after an even number of listeners a toggle toggles back
  await speak('Deutsch')
  const width = () => p.evaluate(() => Math.round(document.querySelector('.sp-side').getBoundingClientRect().width))
  await p.evaluate(() => document.activeElement?.blur())
  const wide = await width()
  await p.keyboard.press('[')
  await p.waitForTimeout(400)
  ok(await width() !== wide, `[ hides the page list (${wide} → ${await width()})`)
  await p.keyboard.press('[')
  await p.waitForTimeout(400)
  const count = () => p.evaluate(() => window.bento.doc.pages.length)
  const had = await count()
  await p.keyboard.press(`${MOD}+Alt+n`)
  await p.waitForTimeout(W * 2)
  ok(await count() === had + 1, `the New page key makes one page (${await count() - had})`)
  await drop(p, [{ name: 'Note.md', data: '# Note\n\nhi' }])
  await p.waitForTimeout(600)
  ok(await count() === had + 2, `a dropped note comes in once (${await count() - had - 1})`)
  await p.keyboard.press('Escape')
  await go(p, 'home')
  await speak('English')
  await caretIn(p, 'a')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(W)
  ok((await blocks(p)).length === 4, `Enter makes one block (${(await blocks(p)).length - 3})`)
  await caretIn(p, 'a')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(W)
  ok(await p.locator('.sp-main .sp-bsel').count() === 1, 'Esc still selects the block')
  await p.keyboard.press('Escape')
  const shown = () => p.locator('[data-block-id="k"]').isVisible()
  const was = await shown()
  await caretIn(p, 'T')
  await p.keyboard.press(`${MOD}+Enter`)
  await p.waitForTimeout(W)
  ok(await shown() === !was, 'the fold key folds, once')
  await p.close()
})

await section('selected blocks, layouts and toggle headings', async () => {
  const p = await open([{ id: 'home', title: 'Home', blocks: [
    { id: 'L', type: 'columns' }, { id: 'A', type: 'column', parent: 'L' }, { id: 'a', type: 'p', html: 'left', parent: 'A' }, { id: 'B', type: 'column', parent: 'L' }, { id: 'b', type: 'p', html: 'right', parent: 'B' },
    { id: 'T', type: 'h1', html: 'Fold', toggle: true, open: false }, { id: 'x', type: 'p', html: 'next' }, { id: 'H', type: 'h1', html: 'Turn me', toggle: true, open: true },
  ] }])
  const get = async (id) => (await blocks(p)).find((b) => b.id === id)
  const press = async (id, key) => { await caretIn(p, id); await p.keyboard.press('Escape'); await p.waitForTimeout(W); await p.keyboard.press(key); await p.waitForTimeout(W) }
  await press('a', 'Shift+Tab')
  const box = await p.locator('.sp-main [data-block-id="a"]').boundingBox()
  ok((await get('a')).parent === 'A' && box.width > 150, `Shift+Tab on a selected block leaves it in its column (${Math.round(box.width)}px wide)`)
  await press('x', 'Tab')
  ok((await get('x')).parent === 'T' && await p.locator('.sp-main [data-block-id="x"]').isVisible(), 'Tab under a folded toggle heading opens it: the block stays in sight')
  await press('H', `${MOD}+Alt+Digit2`)
  const h = await get('H')
  ok(h.type === 'h2' && !h.toggle, `turned into Heading 2, a toggle heading is a plain one (${JSON.stringify(h)})`)
  await p.close()
})

await section('a password, and what this reader has folded', async () => {
  const p = await open([
    { id: 'home', title: 'Home', blocks: [{ id: 'h', type: 'h2', html: 'Section' }, { id: 'u', type: 'p', html: 'under' }] },
    { id: 'kid', title: 'Kid', parent: 'home', blocks: [] },
  ])
  await caretIn(p, 'h')
  await p.keyboard.press(`${MOD}+Enter`)
  // the page in view is never folded away: fold its branch from the page itself
  await p.locator('.sp-tree a[href="#p/home"]').focus()
  await p.keyboard.press('ArrowLeft')
  await p.waitForTimeout(W)
  const left = () => p.evaluate(() => Object.keys(localStorage).filter((k) => /^bento-sp-(folds|folded):/.test(k) && k.endsWith(window.bento.doc.docId)))
  const had = await left()
  await p.locator('button[aria-label^="Save as"]').filter({ visible: true }).first().click()
  await p.getByRole('menuitem', { name: /^Encrypt with password/ }).click()
  const pw = p.locator('input[type=password]')
  await pw.nth(0).fill('correct horse battery'); await pw.nth(1).fill('correct horse battery')
  await pw.nth(1).press('Enter')
  await p.waitForFunction(() => !document.querySelector('input[type=password]'))
  const after = await left()
  await caretIn(p, 'h')
  await p.keyboard.press(`${MOD}+Enter`)
  await p.waitForTimeout(W)
  ok(had.length === 2 && after.length === 0 && (await left()).length === 0, `folds are kept in the browser, and not once the space has a password (${JSON.stringify([had.length, after, await left()])})`)
  await p.close()
})

await section('a canvas with a deleted page on it, as a picture', async () => {
  const p = await open([
    { id: 'home', title: 'Home', blocks: [{ id: 'cv', type: 'canvas' }, { id: 'c1', type: 'p', html: 'KEEPME', parent: 'cv', x: 5, y: 5 }, { id: 'c2', type: 'pagelink', page: 'gone', parent: 'cv', x: 40, y: 5 }, { id: 'c3', type: 'embed', page: 'gone', parent: 'cv', x: 5, y: 50 }] },
    { id: 'gone', title: 'ZZGONE', blocks: [{ id: 'g', type: 'p', html: 'ZZTEXT' }], trashed: { at: '2026-12-01T00:00:00.000Z' } },
  ])
  await p.locator('.sp-main [data-block-id="cv"]').hover({ position: { x: 5, y: 5 } })
  await p.locator('.sp-main [data-block-id="cv"] > .sp-gutter button[aria-label="Block options"]').click()
  const got = p.waitForEvent('download')
  await p.getByRole('menuitem', { name: 'Export as SVG' }).click()
  const svg = (await import('node:fs')).readFileSync(await (await got).path(), 'utf8')
  ok(svg.includes('KEEPME') && !svg.includes('ZZ'), `it is not in the picture (${svg.includes('KEEPME')}, ${(svg.match(/ZZ\w+/g) ?? []).join()})`)
  await p.close()
})

await browser.close()
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
