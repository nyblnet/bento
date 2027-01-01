#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// TYPED IN A PLACE THAT IS STILL OPEN WHILE SOMEBODY ELSE WRITES THERE, or takes it away: two people who are both there, the built app,
// real keys. Both texts are there afterwards, or she is shown hers and has it back with one press.
//
//   npm run build:single --prefix slides && node scripts/test-slides-open-places-browser.mjs [--only <words>] [--shell <file>]
//
// The rules without a screen: test-slides-open-places.ts. Two who are apart: test-slides-typed-stands-browser.mjs.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { mintCollab } = await import('../kernel/src/sync/online.ts')

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d }
const ONLY = arg('--only', ''), wait = (ms) => new Promise((r) => setTimeout(r, ms)), J = JSON.stringify
const shell = readFileSync(arg('--shell', new URL('../slides/dist-single/Bento_Slides.bento.html', import.meta.url)), 'utf8'), BLOCK = /(id="bento-doc"[^>]*>)([\s\S]*?)(<\/script>)/
const dir = mkdtempSync(join(tmpdir(), 'slides-open-')), world = relayWorld()
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND'] })
let n = 0
const put = (doc) => { const f = join(dir, `${++n}.bento.html`); writeFileSync(f, doc ? shell.replace(BLOCK, (_, a, _b, z) => a + J(doc).replace(/</g, '\\u003c') + z) : shell); return pathToFileURL(f).href }
async function person(tag, name, url) {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await c.route(/^https?:/, (r) => r.abort()); await world.attach(c, tag); await world.attachBlobs(c, tag)
  await c.addInitScript((name) => { try { localStorage.setItem('bento-auto-check', 'off'); localStorage.setItem('bento-author', name); localStorage.setItem('bento-notes-open', '1') } catch { /* none */ } }, name)
  const p = await c.newPage(); p.bad = []; p.on('pageerror', (e) => p.bad.push(String(e)))
  await p.goto(url); await p.waitForFunction(() => window.bento?.doc?.collab && document.querySelector('.ed-title')); await wait(900)
  return p
}
const doc = (p) => p.evaluate(() => window.bento.doc), on = (d, id) => d.slides.flatMap((s) => s.elements).find((e) => e.id === id), rows = (d) => on(d, 'tb')?.rows.map((r) => r.cells.map((c) => c.html).join('|'))
/** the other one writes: in the deck, and it goes out */
const bob = (f) => (B) => B.evaluate(`(() => { const d = window.bento.doc, on = (id) => d.slides.flatMap((s) => s.elements).find((e) => e.id === id), rows = (f) => { const r = JSON.parse(JSON.stringify(on('tb').rows)); f(r); on('tb').rows = r }, chart = (f) => { const o = JSON.parse(JSON.stringify(on('ch').option)); f(o); on('ch').option = o }; (${f})({ d, on, rows, chart }); window.bento.sync.flush() })()`)
const at = (p, sel, k = 0) => p.evaluate(([sel, k]) => { const r = document.querySelectorAll(sel)[k].getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] }, [sel, k])
const key = (p, k) => p.keyboard.press(k), type = (p, w) => p.keyboard.type(w), leave = async (p) => { await key(p, 'Escape'); await wait(150) }
const box = (id) => async (p) => { await p.mouse.dblclick(...await at(p, `.ed-scroll [data-el-id="${id}"]`)); await wait(300); await key(p, 'End') }
const cell = (k) => async (p) => { await p.mouse.dblclick(...await at(p, '.ed-scroll [data-el-id="tb"] td', k)); await wait(300); await key(p, 'End') }
const field = (sel, pick) => async (p) => { if (pick) { await p.mouse.click(...await at(p, `.ed-scroll [data-el-id="${pick}"]`)); await wait(400) } const f = p.locator(sel).first(); if (!await f.isVisible()) { await p.evaluate((sel) => document.querySelector(sel)?.closest('.ed-section-body')?.previousElementSibling?.click(), sel); await wait(500) } await f.scrollIntoViewIfNeeded(); await f.click(); await key(p, 'End') }
const notes = field('.ed-notespane-text'), value = (p, sel) => p.locator(sel).first().inputValue()
const undo = async (p) => { await p.evaluate(() => document.activeElement?.blur()); await key(p, 'ControlOrMeta+z'); await wait(400) }
/** a word composed by an input method: `mid` happens while it is */
const compose = async (p, w, mid) => {
  const s = await p.context().newCDPSession(p)
  for (let i = 1; i <= w.length; i++) { await s.send('Input.imeSetComposition', { text: w.slice(0, i), selectionStart: i, selectionEnd: i }); await wait(40); if (i === 1) await mid() }
  await s.send('Input.insertText', { text: w }); await wait(100)
}
const told = (p) => p.locator('.ed-words').allTextContents(), back = async (p) => { await p.locator('.ed-words .ed-btn-primary').last().click(); await wait(900) }

/** [name, she opens it and types, he does this, she goes on and leaves, what has to be (d: her deck; t: what she is shown)] */
const CASES = [
  ['a text box, he types in it', async (p) => { await box('t')(p); await type(p, ' ANNA') }, bob(`({ on }) => { on('t').html = 'BOB ' + on('t').html }`), leave, (d) => on(d, 't').html === 'BOB line ANNA', async (p) => { await undo(p); const d = await doc(p); return on(d, 't').html === 'BOB line' && 'undo takes back hers alone' }],
  ['a text box, he deletes it', async (p) => { await box('t')(p); await type(p, ' ANNA') }, bob(`({ d }) => { d.slides[0].elements = d.slides[0].elements.filter((e) => e.id !== 't') }`), leave, (d, t) => !on(d, 't') && /ANNA/.test(t), async (p) => { await back(p); return on(await doc(p), 't')?.html === 'line ANNA' && 'and back' }],
  ['a text box, he deletes the slide', async (p) => { await box('t')(p); await type(p, ' ANNA') }, bob(`({ d }) => { d.slides.shift() }`), leave, (d, t) => d.slides.length === 1 && /ANNA/.test(t), async (p) => { await back(p); const d = await doc(p); return d.slides[0].id === 's1' && on(d, 't').html === 'line ANNA' && on(d, 'tb') && 'and back' }],
  ['a text box, he makes it code', async (p) => { await box('t')(p); await type(p, ' ANNA') }, bob(`({ d }) => { const l = d.slides[0].elements, i = l.findIndex((e) => e.id === 't'); l[i] = { ...l[i], type: 'code', content: 'line', lang: 'js' }; delete l[i].html }`), leave, (d, t) => J(d).includes('ANNA') || /ANNA/.test(t)],
  ['a text box she only looked at, he types in it', box('t'), bob(`({ on }) => { on('t').html = 'BOB' }`), leave, (d, t) => on(d, 't').html === 'BOB' && !t],
  ['a word composed in a text box, he types in it', async (p, B) => { await box('t')(p); await type(p, ' '); await compose(p, 'ANNA', () => bob(`({ on }) => { on('t').html = 'BOB ' + on('t').html }`)(B)) }, async () => {}, leave, (d) => on(d, 't').html === 'BOB line ANNA'],
  ['code, he types in it', async (p) => { await box('cd')(p); await key(p, 'ControlOrMeta+End'); await type(p, ' // ANNA') }, bob(`({ on }) => { on('cd').content = 'const bob = 1\\n' + on('cd').content }`), leave, (d) => on(d, 'cd').content.trim() === 'const bob = 1\nlet a < b // ANNA'],
  ['a cell, he puts in a row above it', async (p) => { await cell(4)(p); await type(p, 'ANNA') }, bob(`({ rows }) => rows((r) => r.splice(1, 0, { cells: [{ html: 'new' }, { html: 'BOB' }, { html: '' }] }))`), async (p) => { await key(p, 'Tab'); await wait(300); await key(p, 'End'); await type(p, 'NEXT'); await leave(p) }, (d, t) => J(rows(d)) === J(['x|y|z', 'new|BOB|', '1|2ANNA|3NEXT', '4|5|6']) && !t],
  ['a cell, he writes in it', async (p) => { await cell(4)(p); await type(p, 'ANNA') }, bob(`({ rows }) => rows((r) => { r[1].cells[1].html = 'BOB' })`), leave, (d, t) => rows(d)[1] === '1|BOB|3' && /BOB.*2ANNA/.test(t), async (p) => { await back(p); const d = await doc(p); return rows(d)[1] === '1|2ANNA|3' && !(await told(p)).length && 'and back' }],
  ['a cell, he deletes its row', async (p) => { await cell(4)(p); await type(p, 'ANNA') }, bob(`({ rows }) => rows((r) => r.splice(1, 1))`), leave, (d, t) => J(rows(d)) === J(['x|y|z', '4|5|6']) && /2ANNA/.test(t), async (p) => { await back(p); return J(await doc(p)).includes('2ANNA') && 'and back' }],
  ['a cell, he deletes the table', async (p) => { await cell(4)(p); await type(p, 'ANNA') }, bob(`({ d }) => { d.slides[0].elements = d.slides[0].elements.filter((e) => e.id !== 'tb') }`), leave, (d, t) => !on(d, 'tb') && /ANNA/.test(t), async (p) => { await back(p); return rows(await doc(p))?.[1] === '1|2ANNA|3' && 'and back' }],
  ['the notes, he writes there, she types on', async (p) => { await notes(p); await type(p, 'ANNA'); await key(p, 'ArrowLeft'); await wait(200) }, bob(`({ d }) => { d.slides[0].notes = 'BOB ' + d.slides[0].notes }`), async (p) => { await type(p, '-'); await wait(200) }, (d) => d.slides[0].notes === 'BOB notes ANN-A', async (p) => { await undo(p); return (await doc(p)).slides[0].notes === 'BOB notes ANNA' && 'undo takes back what she typed since' }],
  ['a word composed in the notes, he writes there', async (p, B) => { await notes(p); await compose(p, 'ANNA', () => bob(`({ d }) => { d.slides[0].notes = 'BOB ' + d.slides[0].notes }`)(B)) }, async () => {}, async (p) => { await type(p, '!'); await wait(200) }, (d) => d.slides[0].notes === 'BOB notes ANNA!'],
  ['the notes, he deletes the slide, she types on', async (p) => { await notes(p); await type(p, 'ANNA'); await wait(200) }, bob(`({ d }) => { d.slides.shift() }`), async (p) => { await type(p, ' MORE'); await wait(100); await p.evaluate(() => document.activeElement?.blur()); await wait(200) }, (d, t) => d.slides.length === 1 && !d.slides[0].notes && /MORE/.test(t), async (p) => { await back(p); const d = await doc(p); return d.slides[0].notes === 'notes ANNA MORE' && 'and back' }],
  ['the title, he writes there', async (p) => { await field('.ed-title')(p); await type(p, ' ANNA') }, bob(`({ d }) => { d.title = 'BOB ' + d.title }`), (p) => key(p, 'Enter'), (d) => d.title === 'BOB Deck ANNA'],
  ['the title, both another', async (p) => { await field('.ed-title')(p); await key(p, 'ControlOrMeta+a'); await type(p, 'ANNA') }, bob(`({ d }) => { d.title = 'BOB' }`), (p) => key(p, 'Enter'), (d, t) => d.title === 'BOB' && /ANNA/.test(t), async (p) => { await back(p); return (await doc(p)).title === 'ANNA' && await value(p, '.ed-title') === 'ANNA' && 'and back' }],
  ['the alt text, he writes there', async (p) => { await field('.ed-a11y-alt', 'ch')(p); await type(p, 'ANNA') }, bob(`({ on }) => { on('ch').alt = 'BOB' }`), (p) => key(p, 'Tab'), (d, t) => on(d, 'ch').alt === 'BOB' && /ANNA/.test(t)],
  ['the alt text, he deletes the chart', async (p) => { await field('.ed-a11y-alt', 'ch')(p); await type(p, 'ANNA') }, bob(`({ d }) => { d.slides[0].elements = d.slides[0].elements.filter((e) => e.id !== 'ch') }`), () => {}, (d, t) => !on(d, 'ch') && /ANNA/.test(t)],
  ['the name of a series, he puts one in before it and a number', async (p) => { await field('.ed-series-name', 'ch')(p); await type(p, 'ANNA'); await wait(200) }, bob(`({ chart }) => chart((o) => { o.series.unshift({ type: 'bar', name: 'BOB', data: [7, 8] }); o.series[1].data[0] = 9 })`), async (p) => { await type(p, '2'); await key(p, 'Tab') }, (d) => { const s = on(d, 'ch').option.series; return s.length === 2 && s[0].name === 'BOB' && s[1].name === 'oneANNA2' && s[1].data[0] === 9 }],
  ['an answer to a remark, he deletes the remark', async (p) => { await p.evaluate(() => [...document.querySelectorAll('[class*=comment-pin],[class*=comment-mark],.ed-comment')].at(0)?.click()); await wait(300); await p.locator('.ed-comment-reply').click(); await type(p, 'ANNA') }, bob(`({ d }) => { delete d.slides[0].comments }`), async (p) => { await p.locator('.ed-comment-pop-foot button').first().click() }, (d, t) => !d.slides[0].comments && /ANNA/.test(t), async (p) => { await back(p); return (await doc(p)).slides[0].comments?.[0]?.text === 'ANNA' && 'and back' }],
  ['a text box, he deletes it and later the slide', async (p, B) => { await box('t')(p); await type(p, ' ANNA'); await bob(`({ d }) => { d.slides[0].elements = d.slides[0].elements.filter((e) => e.id !== 't') }`)(B); await wait(900); await leave(p); await wait(900) }, bob(`({ d }) => { d.slides.shift() }`), () => {}, (d, t) => d.slides.length === 1 && /ANNA/.test(t), async (p) => { await back(p); const d = await doc(p); return d.slides[0].elements.some((e) => e.html === 'line ANNA') && !(await told(p)).length && 'on the slide that is there' }],
  ['a notice, and then a show', async (p) => { await box('t')(p); await type(p, ' ANNA') }, bob(`({ d }) => { d.slides[0].elements = d.slides[0].elements.filter((e) => e.id !== 't') }`), leave, (d, t) => /ANNA/.test(t), async (p) => {
    await p.evaluate(() => { document.activeElement?.blur(); Element.prototype.requestFullscreen = () => Promise.reject(new Error('refused')) }); await key(p, 'F5'); await p.waitForSelector('.reveal', { timeout: 8000 }); await wait(700)
    const during = (await told(p)).length; await key(p, 'Escape'); await wait(300); if (await p.locator('.reveal').count()) await key(p, 'Escape'); await wait(1800)
    return !during && (await told(p)).length === 1 && 'not over the show, and there again after it'
  }],
  ['a text box he writes anew, a word of hers in it', async (p) => { await box('t')(p); await type(p, ' ANNA') }, bob(`({ on }) => { on('t').html = 'good morning' }`), leave, (d) => on(d, 't').html === 'good morning ANNA'],
  ['a text box, written in and left, open again, he deletes the slide', async (p) => { await box('t')(p); await type(p, ' ONE'); await leave(p); await wait(300); await box('t')(p); await type(p, ' TWO') }, bob(`({ d }) => { d.slides.shift() }`), leave, (d, t) => /ONE/.test(t) && /TWO/.test(t), async (p) => { await back(p); return on(await doc(p), 't')?.html === 'line ONE TWO' && !(await told(p)).length && 'and back, with one press' }],
  ['the notes, he deletes the slide and takes it back, she types on', async (p) => { await notes(p); await type(p, 'ANNA'); await wait(300) }, async (B) => { await B.locator('.ed-thumb').first().click(); await key(B, 'Delete') }, async (p, B) => { await wait(500); await type(p, ' MORE'); await key(B, 'ControlOrMeta+z'); await wait(900); await type(p, '!') }, (d, t) => d.slides[0].notes === 'notes ANNA MORE!' && !t],
  ['a number of a chart, he sets it while she types', async (p) => { await field('.ed-chart-grid tr:nth-child(2) td:nth-child(2) input', 'ch')(p); await key(p, 'ControlOrMeta+a'); await type(p, '12'); await wait(300) }, bob(`({ chart }) => chart((o) => { o.series[0].data[0] = 9 })`), async (p) => { await type(p, '345'); await key(p, 'Tab') }, (d, t) => on(d, 'ch').option.series[0].data[0] === 9 && /12345/.test(t), async (p) => { await back(p); return on(await doc(p), 'ch').option.series[0].data[0] === 12345 && 'and back' }],
  ['a chart as JSON, he puts a series in', async (p) => { const f = '.ed-chart-json'; await field(f, 'ch')(p); await p.locator(f).fill((await value(p, f)).replace('"one"', '"ANNA"')) }, bob(`({ chart }) => chart((o) => { o.series.push({ type: 'bar', name: 'BOB', data: [5, 6] }) })`), (p) => p.evaluate(() => document.activeElement.blur()), (d, t) => on(d, 'ch').option.series.map((s) => s.name).join() === 'ANNA,BOB' && !t],
  // nobody else does anything: as if this were not there
  ['alone: a row put in with Tab, and written in', async (p) => { await cell(8)(p); await key(p, 'Tab'); await wait(500); await type(p, 'n1'); await key(p, 'Tab'); await wait(400); await type(p, 'n2'); await key(p, 'Tab'); await type(p, 'n3') }, async () => {}, leave, (d, t) => J(rows(d)) === J(['x|y|z', '1|2|3', '4|5|6', 'n1|n2|n3']) && !t],
  ['alone: a chart as JSON, twice', async (p) => { const f = '.ed-chart-json'; for (const [a, b] of [['one', 'AA'], ['AA', 'BBBB']]) { await field(f, a === 'one' ? 'ch' : undefined)(p); await p.locator(f).fill((await value(p, f)).replace(`"${a}"`, `"${b}"`)); await field('.ed-series-name')(p); await wait(300) } }, async () => {}, () => {}, (d, t) => on(d, 'ch').option.series[0].name === 'BBBB' && !t],
  ['alone: the notes, another slide, one undo', async (p) => { await notes(p); await type(p, 'ANNA'); await wait(300); await p.locator('.ed-thumb').nth(1).click(); await wait(300) }, async () => {}, (p) => key(p, 'ControlOrMeta+z'), (d) => d.slides[0].notes === 'notes '],
]
const maker = await person('maker', 'Zoe', put(null)), base = await maker.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc))); await maker.context().close()
const text = (id, y, html) => ({ id, type: 'text', x: 100, y, w: 800, h: 70, rotation: 0, opacity: 1, html, fontSize: 32, color: '#111111', align: 'left', valign: 'top' })
async function play([name, ann, his, end, want, after]) {
  const tag = `${++n}`, c = { ...await mintCollab(), on: true, shared: true }
  const d = { ...base, docId: `open-${process.pid}-${tag}`, title: 'Deck', collab: c, slides: [{ ...base.slides[0], id: 's1', background: '#ffffff', notes: 'notes ', elements: [text('t', 60, 'line'),
    { id: 'cd', type: 'code', x: 100, y: 150, w: 800, h: 90, rotation: 0, opacity: 1, content: 'let a < b', lang: 'js', fontSize: 20 },
    { id: 'tb', type: 'table', x: 100, y: 300, w: 800, h: 300, rotation: 0, opacity: 1, columns: [{ w: 1 }, { w: 1 }, { w: 1 }], rows: [['x', 'y', 'z'], ['1', '2', '3'], ['4', '5', '6']].map((r) => ({ cells: r.map((html) => ({ html })) })), header: true, style: {} },
    { id: 'ch', type: 'chart', x: 950, y: 60, w: 300, h: 260, rotation: 0, opacity: 1, option: { xAxis: { type: 'category', data: ['a', 'b'] }, yAxis: { type: 'value' }, series: [{ type: 'bar', name: 'one', data: [1, 2] }] } }] },
  { ...base.slides[0], id: 's2', background: '#ffffff', notes: '', elements: [text('u', 60, 'the second slide')] }] }
  for (const x of d.slides) delete x.comments
  d.slides[0].comments = [{ id: 'r1', author: 'Bob', at: '2026-01-01T00:00:00Z', text: 'a remark' }]
  const url = put(d), A = await person(`a${tag}`, 'Ann', url), B = await person(`b${tag}`, 'Bob', url)
  try {
    await wait(9500) // both have been there for a while
    await ann(A, B); await his(B); await wait(900); await end(A, B); await wait(1800)
    const a = await doc(A), b = await doc(B), t = (await told(A)).join(' '), same = J([a.slides, a.title]) === J([b.slides, b.title]), fine = want(a, t)
    const more = fine && after ? await after(A) : '', now = after ? await doc(A) : a
    return { name, ok: same && fine && more !== false && !A.bad.length, say: `${same ? '' : 'NOT THE SAME; '}${more || (after && fine ? `AFTERWARDS ${J([now.slides, now.title]).slice(0, 700)}` : '')}${fine ? '' : `${J([a.slides.map((s) => [s.notes, ...s.elements.map((e) => e.html ?? e.content ?? e.rows?.map((r) => r.cells.map((c) => c.html).join('|')) ?? e.option)]), a.title])} shown: ${t}`}${A.bad.join()}` }
  } finally { await A.context().close(); await B.context().close() }
}
const jobs = CASES.filter((c) => c[0].includes(ONLY)), done = new Map()
await Promise.all(Array.from({ length: 4 }, async () => { while (jobs.length) { const j = jobs.shift(); done.set(j[0], await play(j).catch((e) => ({ ok: false, say: String(e).split('\n').slice(0, 2).join(' ') }))) } }))
let failures = 0
for (const [name] of CASES) { const r = done.get(name); if (!r) continue; if (!r.ok) failures++; console.log(`  ${r.ok ? 'ok  ' : 'FAIL'}  ${name}${r.say ? `: ${r.say}` : ''}`) }
await browser.close(); rmSync(dir, { recursive: true, force: true })
console.log(`\n${done.size - failures}/${done.size} checks passed`)
process.exit(failures ? 1 : 0)
