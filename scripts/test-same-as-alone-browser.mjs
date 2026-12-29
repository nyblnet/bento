#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// ONE PERSON GETS THE SAME, SHARED OR NOT.
//
//   npm run build:single --prefix spaces
//   node scripts/test-same-as-alone-browser.mjs --app spaces            [--rounds N] [--acts N] [--seed N] [--loud]
//   node scripts/test-same-as-alone-browser.mjs --app spaces --turns    two people who take turns
//
// The other sync rigs ask whether the copies agree. A session that makes something wrong of what ONE person does makes the same
// of it in every copy, and they all agree. So: the built app in windows of one file, the same random acts in each with a real
// mouse and keyboard (lib/same-acts.mjs: whatever the page offers), and the documents compared after every act.
//
//   (default)  one window with a live session and nobody else there, and one without. The cursor and the menus are compared, too.
//   --turns    two live windows whose people wait for each other, and one window without a session in which one does it all.
//              Without undo: each of the two has a history of their own. (test-spaces-undo.ts and its like have that.)
//   --plant    the live window gets a fault, and it must be found.
//
// "Without a session": every app makes one for every document, and it goes over each edit whether the document is shared or not.
// Here its `flush` does nothing. The live one talks to the real relay code (lib/relay-route.mjs), never to a network.
//
// Meant to differ, and left out (lib/same-acts.mjs readDoc): sharing itself, times, and in spaces who deleted a page, which is
// kept only where a space is shared; with --turns the records each copy keeps for itself (`trail`, `revisions`).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { relayWorld } from './lib/relay-route.mjs'
import { NEVER, chooser, commandsOf, listTargets, nextAct, perform, readDoc, readHands } from './lib/same-acts.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { mintCollab } = await import('../kernel/src/sync/online.ts')

const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d }
const APP = arg('--app', 'spaces'), ROUNDS = Number(arg('--rounds', 30)), ACTS = Number(arg('--acts', 50)), FROM = Number(arg('--seed', 1)), LOUD = process.argv.includes('--loud'), TURNS = process.argv.includes('--turns'), PLANT = process.argv.includes('--plant')
const SHELL = { spaces: 'spaces/dist-single/Bento_Spaces', slides: 'slides/dist-single/Bento_Slides', type: 'type/dist-single/Bento_Type' }[APP]
let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

const shell = readFileSync(new URL(`../${SHELL}.bento.html`, import.meta.url), 'utf8')
const OPEN = 'id="bento-doc">', at = shell.indexOf(OPEN) + OPEN.length, end = shell.indexOf('</' + 'script>', at)
const dir = mkdtempSync(join(tmpdir(), 'same-as-alone-')), world = relayWorld()
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND'] })
// (one name for all: a dragged link carries it)
const file = (d) => { const f = join(mkdtempSync(join(dir, 'd')), 'same.bento.html'); // readDoc leaves the folder out
  writeFileSync(f, shell.slice(0, at) + (d ? JSON.stringify(d).replace(/</g, '\\u003c') : shell.slice(at, end)) + shell.slice(end)); return pathToFileURL(f).href }

/** Every app makes a session for every document, shared or not, and it goes over each edit. `alone`: here it does not. */
async function open(url, alone) {
  const c = await browser.newContext({ viewport: { width: 1300, height: 900 }, bypassCSP: true, reducedMotion: 'reduce' })
  await c.route(/^https?:/, (r) => r.abort()); await world.attach(c, alone ? 'alone' : 'live')
  await c.addInitScript(({ alone, PLANT }) => {
    try { localStorage.setItem('bento-auto-check', 'off'); localStorage.setItem('bento-author', 'Ann') } catch { /* none */ }
    if (!alone && !PLANT) return
    const was = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'textContent')
    Object.defineProperty(HTMLScriptElement.prototype, 'textContent', { ...was, set(v) {
      const parts = String(v).split('flush(){if(this.applying)return;')
      if (parts.length === 2) { v = parts.join(alone ? 'flush(){return;' : `flush(){if(this.applying)return;{const d=this.store.doc,k=${PLANT};if(JSON.stringify(d)!==this.shadow&&(this.__n=(this.__n??0)+1)%3===0)(k[1]?d[k[0]][0][k[1]]:d[k[0]]).reverse()}`); window.__alone = true }
      was.set.call(this, v)
    } })
  }, { alone, PLANT: PLANT && JSON.stringify({ spaces: ['pages', 'blocks'], slides: ['slides', 'elements'], type: ['body'] }[APP]) })
  const p = await c.newPage()
  await c.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = '*,*::before,*::after{transition:none!important;animation-duration:0s!important;animation-delay:0s!important;scroll-behavior:auto!important;caret-color:transparent!important}'; document.head.append(s) }))
  p.errors = []
  p.on('pageerror', (e) => p.errors.push(e.message)); p.on('dialog', (d) => void d.accept(d.type() === 'prompt' ? d.defaultValue() || 'said in answer' : undefined).catch(() => {})); c.on('page', (q) => { if (q !== p) void q.close() })
  await p.goto(url); await p.waitForFunction(() => window.bento?.doc?.docId); await p.waitForTimeout(400)
  if (alone && !await p.evaluate(() => window.__alone)) throw new Error('the session could not be switched off')
  return p
}
const first = await open(file(null), true), base = await first.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc)))
const commands = (await commandsOf(first, APP)).filter((c) => !TURNS || !/undo|redo/i.test(c))
await first.context().close(); delete base.collab
if (LOUD) console.log(`        ${commands.length} commands: ${commands.join(', ')}`)
const ids = [...new Set(JSON.stringify(base).match(/[A-Za-z]+-(?:[0-9a-f]{8}|[0-9a-z]{7,9}-[0-9a-z]{4,9})(?![0-9a-z])/g) ?? [])]

// each round begins at another command: a step that shares no factor with their number comes to all of them
const gcd = (a, b) => (b ? gcd(b, a % b) : a), ran = new Set()
let STEP = 5
while (gcd(STEP, commands.length) > 1) STEP++
const did = {}, found = [], broken = []
let unlike = 0, skipped = 0, hands = 0
/** The same act needs the same picture: wait until nothing moves and all offer the same, at the same place. */
async function offered(pages, never, others = false) {
  let lists = []
  for (let t = 0, last = ''; t < 12; t++) {
    if (t) await wait(60)
    lists = await Promise.all(pages.map((p) => p.evaluate(listTargets, never)))
    const seen = lists.map((l) => JSON.stringify(l.map((q) => [q.key, q.n, Math.round(q.x), Math.round(q.y), Math.round(q.w)])))
    // where others are, their names and faces stand among the rest: then each window only has to be still
    if ((others || seen.every((x) => x === seen[0])) && seen.join() === last) return { lists, same: true }
    last = seen.join()
  }
  return { lists, same: false }
}
const unlikeness = (lists) => { const k = lists.map((l) => new Map(l.map((q) => [`${q.key}#${q.n}`, `${Math.round(q.x)},${Math.round(q.y)},${Math.round(q.w)}`]))); return JSON.stringify([[...k[0]].filter(([n, v]) => k[1].get(n) !== v).slice(0, 3), [...k[1]].filter(([n, v]) => k[0].get(n) !== v).slice(0, 3)]) }
const docs = (pages) => Promise.all(pages.map((p) => p.evaluate(readDoc, { known: ids, turns: TURNS })))
/** The documents, once they are the same, or as they are after `ms`. */
async function agreed(pages, ms) {
  let l = await docs(pages)
  for (const t = Date.now(); l.some((x) => x !== l[0]) && Date.now() - t < ms;) { await wait(80); l = await docs(pages) }
  return l
}
const shared = async () => { const c = { ...await mintCollab(), on: true }; delete c.shared; return file({ ...base, collab: c }) }
/** What an act changed, by the names of the fields: so that one sees what was never reached. */
const reached = {}
function tally(a, b) {
  const seen = new Set(), walk = (x, y, name) => {
    if (JSON.stringify(x) === JSON.stringify(y)) return
    const list = Array.isArray(x) && Array.isArray(y)
    if (list && x.every((v) => v?.id) && y.every((v) => v?.id)) {
      const p = new Map(x.map((v) => [v.id, v])), q = new Map(y.map((v) => [v.id, v]))
      for (const v of y) if (!p.has(v.id)) seen.add(`+${name}${v.type || v.kind ? `:${v.type ?? v.kind}` : ''}`)
      for (const v of x) if (!q.has(v.id)) seen.add(`-${name}`)
      if (x.filter((v) => q.has(v.id)).map((v) => v.id).join() !== y.filter((v) => p.has(v.id)).map((v) => v.id).join()) seen.add(`order of ${name}`)
      for (const v of y) if (p.has(v.id)) walk(p.get(v.id), v, name)
    } else if (!list && x && y && typeof x === 'object' && typeof y === 'object') for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) walk(x[k], y[k], k)
    else seen.add(name)
  }
  walk(JSON.parse(a), JSON.parse(b), 'doc')
  for (const k of seen) reached[k] = (reached[k] ?? 0) + 1
}
/** A live window that went offline on the way compares nothing any more. */
const stillLive = async (pages) => { for (const p of pages) if (await p.evaluate(() => localStorage.getItem('bento-offline') === 'on')) throw new Error('an act switched the network off: leave it out in lib/same-acts.mjs') }
const failed = (seed, i, act, story, was, a, b) => found.push({ seed, i, act, story: story.slice(-14), was, a, b })

/** One person, alone and with a live session. */
async function round(seed) {
  const pages = await Promise.all([open(file(base), true), open(await shared(), false)]), choose = chooser(seed), story = []
  let was = (await docs(pages))[0], changes = 0, runs = 0, last = ''
  try {
    for (let i = 0; i < ACTS; i++) {
      const { lists, same } = await offered(pages, NEVER)
      if (!same) unlike++
      const act = nextAct(choose, lists, { commands, turn: seed * STEP + runs, last })
      last = act.do
      if (act.do === 'command') { runs++; ran.add(act.text) }
      story.push(act.what); did[act.do] = (did[act.do] ?? 0) + 1
      await Promise.all(pages.map((p, n) => perform(p, act, n, APP)))
      const [a, b] = await agreed(pages, 2500)
      if (a !== b) { failed(seed, i, act.what, story, was, a, b); break }
      if (a !== was) { changes++; tally(was, a) }
      let h, k
      for (let t = 0; t < 8; t++) { if (t) await wait(80); [h, k] = await Promise.all(pages.map((p) => p.evaluate(readHands))); if (h === k) break }
      if (h !== k) { hands++; if (LOUD && hands < 12) console.log(`        seed ${seed}, act ${i}: screens ${parting(h, k).join('  ##  ')} after ${story.slice(-2).join(' · ')}`) }
      was = a
    }
    await stillLive([pages[1]])
    const [x, y] = pages.map((p) => p.errors.join())
    if (x !== y) failed(seed, ACTS, 'page errors', story, '', x, y)
  } finally { for (const p of pages) await p.context().close() }
  return changes
}

/**
 * Two people, each waiting until the other's work is here, and one person who does all of it.
 * Each has a screen and a cursor of their own, so a turn begins on a page named, with nothing open.
 */
const START = { spaces: '[data-page-title]', slides: '.ed-thumb', type: '#paper [data-id]' }[APP]
const OWN = `${NEVER}|favou?rite|page list|collapse|expand|\\bfold|sidebar|outline|panel|recent|undo|redo|show propert|hide propert|sorter|^(?:Format|Animate|Interact|Slides|Layers|Tokens|Slide|Layout|Theme|Deck|Code colors|Transition|Navigate|Review|Sources|Headings|Pages|Figures|Results)$`
async function begin(pages, where) {
  // nothing open, and the keyboard in the same place, whatever had it: the page's title, the slide in the list, a paragraph
  for (const p of pages) {
    for (let k = 0; k < 3; k++) await p.keyboard.press('Escape')
    await p.evaluate((n) => { const l = window.bento.doc.pages; if (l) location.hash = `#p/${l[n % l.length].id}` }, where)
  }
  await wait(80)
  const spot = await Promise.all(pages.map((p) => p.evaluate(([sel, n]) => {
    const l = [...document.querySelectorAll(sel)], e = l[n % l.length]
    if (!e) return null
    e.scrollIntoView({ block: 'center' })
    const r = e.getBoundingClientRect(), x = r.right - 4, y = r.top + r.height / 2
    return e.contains(document.elementFromPoint(x, y)) ? { x, y } : null
  }, [START, where])))
  if (spot.some((q) => !q)) return false
  for (const [k, p] of pages.entries()) await p.mouse.click(spot[k].x, spot[k].y)
  return true
}
async function turns(seed) {
  const url = await shared(), pages = await Promise.all([open(file(base), true), open(url, false), open(url, false)]), choose = chooser(seed), story = []
  let was = (await docs(pages))[0], changes = 0, runs = 0, last = ''
  try {
    for (let i = 0, t = 0; i < ACTS && t < ACTS; t++) {
      const who = 1 + choose.rnd(2), two = [pages[0], pages[who]], where = choose.rnd(997)
      if (!await begin(two, where)) { skipped++; continue }
      story.push(`== ${'XY'[who - 1]} at ${where}`); last = ''
      for (let n = 2 + choose.rnd(6); n > 0; n--) {
        const { lists, same } = await offered(two, OWN, true)
        if (!same) { skipped++; if (LOUD && skipped < 8) console.log(`        seed ${seed}, act ${i}: ${unlikeness(lists)} after ${story.slice(-3)}`); break }
        // (what one person left on their screen earlier the other does not have: then the turn ends here)
        let h, k
        for (let t = 0; t < 8; t++) { if (t) await wait(80); [h, k] = await Promise.all(two.map((p) => p.evaluate(readHands))); if (h === k) break }
        if (h !== k) { hands++; if (LOUD && hands < 12) console.log(`        seed ${seed}, act ${i}: hands ${parting(h, k).map((x) => x.slice(60, 230)).join('  ##  ')} after ${story.slice(-2).join(' · ')}`); break }
        const act = nextAct(choose, lists, { undo: false, commands, turn: seed * STEP + runs, last })
        last = act.do
        if (act.do === 'command') { runs++; ran.add(act.text) }
        i++; story.push(act.what); did[act.do] = (did[act.do] ?? 0) + 1
        await Promise.all(two.map((p, n) => perform(p, act, n, APP)))
        const [a, b] = await agreed(two, 2500)
        if (a !== b) { failed(seed, i, `${'XY'[who - 1]}: ${act.what}`, story, was, a, b); return changes }
        if (a !== was) { changes++; tally(was, a) }
        was = a
      }
      // whose turn it was puts down what they had in hand: slides writes a text when it is left, and type
      // keeps what somebody typed in the paragraph they are in, should the other one delete it
      for (const n of [1, 0]) await begin(two, n)
      // (spaces holds what arrives while something is dragged or picked, 30 s at most)
      const l = await agreed(pages, 40_000)
      if (l.some((x) => x !== l[0])) { story.push(`(X ${l[1] === l[0] ? 'has it' : 'has not'}, Y ${l[2] === l[0] ? 'has it' : 'has not'})`); failed(seed, i, 'the turn is over', story, was, l[0], l.find((x) => x !== l[0])); return changes }
    }
    await stillLive(pages.slice(1))
    const e = pages.map((p) => p.errors.join())
    if (e[1] !== e[0] || e[2] !== e[0]) failed(seed, ACTS, 'page errors', story, '', e[0], `${e[1]} / ${e[2]}`)
  } finally { for (const p of pages) await p.context().close() }
  return changes
}
/** Where two texts part, with what is around it. */
const parting = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return [a, b].map((x) => x.slice(Math.max(0, i - 120), i + 160)) }
let changes = 0
const queue = Array.from({ length: ROUNDS }, (_, i) => FROM + i), play = TURNS ? turns : round, once = []
/**
 * A real mouse and keyboard on a busy machine: now and then a click lands before a picture is drawn, in one window and not in
 * the other, whichever it is. What a session does wrong it does again. So a difference is played again five times, and counts
 * if the very same one comes back in three of them. The others are told of, and do not count.
 */
async function certain(f) {
  const same = (g) => g.i === f.i && g.a === f.a && g.b === f.b
  let n = 0
  for (let k = 0; k < 5; k++) { const at = found.length; await play(f.seed); if (found.splice(at).some(same)) n++ }
  return n
}
await Promise.all(Array.from({ length: Number(arg('--at-once', 3)) }, async () => {
  while (queue.length) {
    const seed = queue.shift()
    try { const n = await play(seed); changes += n; if (LOUD) console.log(`        seed ${seed}: ${n} changes`) } catch (e) { broken.push(`seed ${seed}: ${String(e).split('\n')[0]}`) }
  }
}))
for (const f of found.splice(0)) { const n = await certain(f); (n >= 3 ? found : once).push({ ...f, again: n }) }
await browser.close(); rmSync(dir, { recursive: true, force: true })
const tell = (f, how) => { const [a, b] = parting(f.a, f.b); console.log(`\n        seed ${f.seed}, act ${f.i}: ${f.act} (${how}; again in ${f.again} of 5)\n        before that: ${f.story.join(' · ')}\n          alone: ${a}\n          live:  ${b}`) }
if (!PLANT) for (const f of found.slice(0, 12)) tell(f, 'COUNTED')
if (PLANT) ok(found.length > ROUNDS / 2, `${APP}: a fault planted in the live session is found (in ${found.length} of ${ROUNDS} rounds)`)
else ok(!found.length, `${APP}: ${ROUNDS} times ${ACTS} acts: ${TURNS ? 'two people in turn make the same document as one person' : 'the same document with a live session as without'} (${found.length} differ; ${changes} acts changed it; ${TURNS ? `${skipped + hands} turns cut short` : `${unlike} times not the same picture, ${hands} times another cursor or menu`}; ${JSON.stringify(did)})`)
for (const f of once.slice(0, 6)) tell(f, 'NOT COUNTED')
if (!PLANT) ok(!broken.length && once.length <= Math.max(1, ROUNDS / 10), `every round was played to its end, and few differences came and went (${once.length})${broken.map((x) => `\n        ${x}`).join('')}`)
ok(world.log.sockets.filter((s) => s.tag === 'live').length >= ROUNDS && !world.log.sockets.some((s) => s.tag === 'alone'), `and one was live, the other not (${world.log.sockets.length} connections)`)
console.log(`        changed: ${Object.entries(reached).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')}`)
const not = commands.filter((c) => !ran.has(c))
if (not.length) console.log(`        ${not.length} of ${commands.length} commands not run: ${not.join(', ')}`)
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
