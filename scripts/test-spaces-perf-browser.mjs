// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces at the size of a real vault: budgets, measured in the built shell.
//
//   npm run build:single --prefix spaces && node scripts/test-spaces-perf-browser.mjs
//   node scripts/test-spaces-perf-browser.mjs --measure 1000,5000,10000   # the table, no asserts
//   node scripts/test-spaces-perf-browser.mjs --profile 10000 <dir>      # + CPU profiles per step
//   BENTO_SPACES_SHELL=<other build>  measures that shell instead (a before/after)
//
// WHY. Obsidian's strength is that a ten-thousand-note vault still opens and
// types instantly; Notion's weakness is that it does not. A space is one file,
// so "large" here means one #bento-doc block holding every page, and every
// derived thing the editor keeps (the id index, backlinks, tags, the sidebar)
// is a pass over all of it. Every one of those passes is invisible at the
// starter's twelve pages and is the whole cost at ten thousand — so nothing but
// a space of that size can say whether one crept back into a keystroke.
//
// WHAT. A seeded generator writes a realistic space (a page tree six deep,
// thirty blocks a page with links, #tags and inline marks, half the pages
// tracker issues with status/priority/assignee/estimate, three 2,000-block
// pages and a board over every issue), splices it into a copy of the built
// shell exactly as a save would, and opens it from file:// in headless
// Chromium. Each step is timed from its trigger to the next frame (rAF, then a
// task — so style, layout and paint of the change are inside the number):
// boot, switching pages, opening the 2,000-block page, typing in it (trusted
// keystrokes, input to next frame, p95), ⌘K, the board, the graph,
// serialize, a structural commit and its undo, and the JS heap.
//
// BUDGETS are about three times what this machine measured after the fixes in
// the same PR (the table is in its body); BUDGET, below, says what each can see.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const SHELL = process.env.BENTO_SPACES_SHELL || new URL('../spaces/dist-single/Bento_Spaces.bento.html', import.meta.url)

// ---- the generator -----------------------------------------------------------
// Seeded (mulberry32), so every run and every machine builds the same space.
export function synthSpace(n, { seed = 7, bigPages = 3, bigBlocks = 2000, blocksPerPage = 30 } = {}) {
  let s = seed >>> 0
  const rnd = () => {
    s = (s + 0x6D2B79F5) >>> 0
    let x = s
    x = Math.imul(x ^ (x >>> 15), x | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
  const pick = (a) => a[Math.floor(rnd() * a.length)]
  const WORDS = ('the a of to and in that is for on with as it was by be at this from or an are have not but which '
    + 'design review launch budget roadmap customer meeting notes draft release feature migration index cache '
    + 'latency sidebar backlog query render schema export import theme garden recipe travel reading kernel '
    + 'retrospective onboarding hiring quarterly planning research interview prototype feedback').split(' ')
  const TAGS = ['project', 'idea', 'todo/later', 'recipe', 'meeting', 'reading', 'travel', 'q3', 'design', 'bug']
  const PEOPLE = ['ana', 'ben', 'chen', 'dara', 'eli', 'fay', 'gus', 'hana']
  const STATUS = ['backlog', 'todo', 'doing', 'review', 'done', 'cancelled']
  const PRIO = ['urgent', 'high', 'medium', 'low', 'none']
  const LABEL = { backlog: 'Backlog', todo: 'Todo', doing: 'In progress', review: 'In review', done: 'Done', cancelled: 'Cancelled',
    urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low', none: 'No priority' }
  const pages = []
  const depth = []
  const words = (k) => Array.from({ length: k }, () => pick(WORDS)).join(' ')
  const title = (i) => `${words(1)[0].toUpperCase()}${words(2).slice(1)} ${i}`
  let bid = 0
  const sentence = (pi) => {
    let out = words(8 + Math.floor(rnd() * 18))
    if (rnd() < 0.35 && pi > 0) {
      const to = Math.floor(rnd() * pi)
      out += ` see <a href="#p/p${to}">${pages[to].title}</a>`
    }
    if (rnd() < 0.25) out += ` #${pick(TAGS)}`
    if (rnd() < 0.3) out = out.replace(/ (\w+) /, ' <b>$1</b> ')
    if (rnd() < 0.15) out = out.replace(/ (\w+)$/, ' <i>$1</i>')
    return out + '.'
  }
  const bigAt = new Set(Array.from({ length: bigPages }, (_, k) => Math.floor((k + 1) * n / (bigPages + 1))))
  for (let i = 0; i < n; i++) {
    let parent
    if (i > 0 && rnd() > 0.06) {
      // mostly near the last few pages, so subtrees cluster the way notes do
      for (let tries = 0; tries < 8 && parent === undefined; tries++) {
        const j = rnd() < 0.7 ? Math.max(0, i - 1 - Math.floor(rnd() * 40)) : Math.floor(rnd() * i)
        if (depth[j] < 5) parent = j
      }
    }
    depth[i] = parent === undefined ? 0 : depth[parent] + 1
    const page = { id: `p${i}`, title: title(i), blocks: [] }
    if (parent !== undefined) page.parent = `p${parent}`
    if (rnd() < 0.2) page.icon = pick(['star', 'book', 'idea', 'flag', 'heart'])
    pages.push(page)
    const issue = i > 0 && i % 2 === 0
    if (issue) {
      const st = pick(STATUS), pr = pick(PRIO), who = pick(PEOPLE), est = 1 + Math.floor(rnd() * 8)
      page.blocks.push(
        { id: `b${bid++}`, type: 'prop', key: 'status', value: st, html: `Status: ${LABEL[st]}` },
        { id: `b${bid++}`, type: 'prop', key: 'priority', value: pr, html: `Priority: ${LABEL[pr]}` },
        { id: `b${bid++}`, type: 'prop', key: 'assignee', value: who, html: `Assignee: ${who}` },
        { id: `b${bid++}`, type: 'prop', key: 'estimate', value: est, html: `Estimate: ${est}` },
      )
    }
    const count = bigAt.has(i) ? bigBlocks : blocksPerPage - page.blocks.length
    let lastBullet = null
    for (let k = 0; k < count; k++) {
      const r = rnd()
      const b = { id: `b${bid++}` }
      if (k % 12 === 0) { b.type = k % 24 ? 'h2' : 'h1'; b.html = words(3 + Math.floor(rnd() * 3)); lastBullet = null }
      else if (r < 0.5) { b.type = 'p'; b.html = sentence(i); lastBullet = null }
      else if (r < 0.7) {
        b.type = 'bullet'; b.html = sentence(i)
        if (lastBullet && rnd() < 0.3) b.parent = lastBullet
        else lastBullet = b.id
      }
      else if (r < 0.82) { b.type = 'todo'; b.html = words(6); if (rnd() < 0.4) b.done = true; lastBullet = null }
      else if (r < 0.88) { b.type = 'quote'; b.html = sentence(i); lastBullet = null }
      else if (r < 0.93) { b.type = 'code'; b.lang = 'js'; b.html = `const x = ${k};\nfunction f(a) { return a * ${k} }`; lastBullet = null }
      else if (r < 0.97) { b.type = 'callout'; b.html = sentence(i); lastBullet = null }
      else { b.type = 'number'; b.html = sentence(i); lastBullet = null }
      page.blocks.push(b)
    }
  }
  // the board: every issue in the space, grouped by status (the default view)
  const board = { id: 'p-board', title: 'All issues', blocks: [
    { id: 'b-board-h', type: 'p', html: 'Every issue in this space.' },
    { id: 'b-board', type: 'view', html: 'Issues' },
  ] }
  pages.splice(1, 0, board)
  return {
    format: 'bento/spaces', version: 1, docId: `perf-${n}-${seed}`, title: `Perf ${n}`,
    home: 'p0', pages,
  }
}

/** The doc, spliced into a copy of the built shell exactly as a save writes it. */
function spliceShell(doc, dir) {
  const shell = readFileSync(SHELL, 'utf8')
  const json = JSON.stringify(doc).replace(/</g, '\\u003c')
  const open = '<script type="application/bento+json" id="bento-doc">'
  const at = shell.indexOf(open)
  assert(at > 0, 'the built shell has a #bento-doc block')
  const end = shell.indexOf('</script>', at)
  const out = shell.slice(0, at + open.length) + json + shell.slice(end)
  const file = join(dir, `perf-${doc.pages.length}.bento.html`)
  writeFileSync(file, out)
  return { file, bytes: out.length }
}

// ---- in-page instruments ----------------------------------------------------
// Everything a step is timed to: rAF then a task, i.e. after the frame that
// carries the change has been styled, laid out and painted.
const INSTRUMENTS = () => {
  // In the frame's rAF callback, layout is forced: the change is then styled
  // and laid out, which is what the reader waits for. A timer that runs after
  // the paint (the sync session's debounced diff) is NOT in the number — it is
  // measured on its own, as `flush`.
  window.__frame = () => new Promise((r) => requestAnimationFrame(() => { document.body.getBoundingClientRect(); r() }))
  window.__time = async (fn) => {
    const t0 = performance.now()
    await fn()
    const sync = performance.now() - t0
    await window.__frame()
    return { sync, frame: performance.now() - t0 }
  }
  // per-keystroke: keydown's own timestamp to the next frame
  window.__keys = []
  document.addEventListener('keydown', (e) => {
    if (!window.__keysOn) return
    const t0 = e.timeStamp
    requestAnimationFrame(() => { document.body.getBoundingClientRect(); window.__keys.push(performance.now() - t0) })
  }, true)
}

const pct = (xs, p) => {
  const a = [...xs].sort((x, y) => x - y)
  return a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : NaN
}

async function measureSize(browser, n, dir, { profileDir, checks } = {}) {
  const doc = synthSpace(n)
  const blocks = doc.pages.reduce((k, p) => k + p.blocks.length, 0)
  const { file, bytes } = spliceShell(doc, dir)
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 })
  await context.route(/^https?:/, (route) => route.abort())
  await context.addInitScript(INSTRUMENTS)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => d.accept())
  const cdp = await context.newCDPSession(page)
  await cdp.send('Performance.enable')
  const prof = async (name, fn) => {
    if (!profileDir) return fn()
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 })
    await cdp.send('Profiler.start')
    const out = await fn()
    const { profile } = await cdp.send('Profiler.stop')
    writeFileSync(join(profileDir, `${n}-${name}.cpuprofile`), JSON.stringify(profile))
    return out
  }

  const r = { n, pages: doc.pages.length, blocks, mb: +(bytes / 1048576).toFixed(1) }

  // BOOT: navigation start to an editable page with the tree drawn
  await prof('boot', async () => {
    await page.goto(pathToFileURL(file).href, { timeout: 180_000 })
    await page.waitForFunction(() => window.bento?.doc && document.querySelector('.sp-tree .sp-treelink')
      && document.querySelector('[data-edit]'), null, { timeout: 180_000, polling: 'raf' })
    await page.evaluate(() => window.__frame())
    r.boot = await page.evaluate(() => performance.now())
  })
  r.treeRows = await page.evaluate(() => document.querySelectorAll('.sp-tree .sp-treelink').length)

  // SWITCH between two ordinary pages, by the sidebar's own click path
  const switchTo = (id) => page.evaluate(async (id) => {
    const a = document.querySelector(`.sp-treelink[href="#p/${id}"]`)
    // a virtualised tree may not have the row drawn: the hash route is the
    // same goToPage the click runs
    return window.__time(() => { if (a) a.click(); else location.hash = `#p/${id}` })
  }, id)
  const mid = doc.pages[Math.floor(doc.pages.length / 2) + 1].id
  const other = doc.pages[Math.floor(doc.pages.length / 3) + 1].id
  const sw = []
  await prof('switch', async () => {
    for (let k = 0; k < 6; k++) sw.push((await switchTo(k % 2 ? mid : other)).frame)
  })
  r.switch = pct(sw, 0.5)

  // OPEN the 2,000-block page
  const big = doc.pages.find((p) => p.blocks.length >= 2000)
  r.openBig = (await prof('openbig', () => switchTo(big.id))).frame
  await page.waitForFunction((id) => document.querySelector(`[data-page-title="${id}"]`), big.id)

  // TYPE in it: a block in the middle, trusted keystrokes
  const target = big.blocks.find((b, k) => k > 1000 && b.type === 'p')
  await page.evaluate((id) => {
    const host = document.querySelector(`[data-edit="${id}"]`)
    host.scrollIntoView({ block: 'center' })
  }, target.id)
  await page.click(`[data-edit="${target.id}"]`)
  await page.keyboard.press('End')
  await page.evaluate(() => { window.__keys = []; window.__keysOn = true })
  await prof('type', async () => {
    for (const ch of ' quick brown fox jumps over the lazy dog again') {
      await page.keyboard.type(ch)
      await page.evaluate(() => window.__frame())
    }
  })
  const keys = await page.evaluate(() => { window.__keysOn = false; return window.__keys })
  r.keyP50 = pct(keys, 0.5)
  r.keyP95 = pct(keys, 0.95)
  // the run closes on idle (600 ms); let it, then autosave's debounce (2.5 s)
  await page.waitForTimeout(700)

  // ⌘K: open, then type a query; the last keystroke's input → results frame
  await page.keyboard.press('Escape')
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('ControlOrMeta+k')
  await page.waitForSelector('.sp-find')
  await page.evaluate(() => { window.__keys = []; window.__keysOn = true })
  await prof('search', async () => {
    for (const ch of 'roadmap') { await page.keyboard.type(ch); await page.evaluate(() => window.__frame()) }
  })
  const sk = await page.evaluate(() => { window.__keysOn = false; return window.__keys })
  r.searchKey = pct(sk, 0.95)
  r.searchHits = await page.locator('.sp-result').count()
  await page.keyboard.press('Escape')

  // BOARD over every issue
  r.board = (await prof('board', () => switchTo('p-board'))).frame
  r.cards = await page.evaluate(() => document.querySelectorAll('.sp-issue').length)

  // GRAPH
  // the dialog's first frame, then the picture: laid out, revealed and drawn.
  // A build without the sliced layout has no `ready` (it is laid out before
  // the first frame), so an absent flag reads as ready.
  // (BENTO_PERF_NO_GRAPH=1 skips it, for repeated --measure runs: the old
  // all-pairs layout takes minutes at 10,000 pages and says the same each time)
  if (!process.env.BENTO_PERF_NO_GRAPH) await prof('graph', async () => {
    const g = await page.evaluate(async () => {
      const t0 = performance.now()
      window.bento.graph()
      await window.__frame()
      const open = performance.now() - t0
      const card = () => document.querySelector('.sp-graph')?.__graph
      while (!card() || card().ready === false || card().reveal < 1) await new Promise((r) => setTimeout(r, 5))
      await window.__frame()
      return { open, ready: performance.now() - t0, nodes: card().nodes }
    })
    r.graph = g.open
    r.graphReady = g.ready
  })
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.__frame())

  // SERIALIZE: the save path's shell + splice
  r.serialize = (await prof('serialize', () => page.evaluate(() => window.__time(() => window.bento.serialize())))).sync

  // A STRUCTURAL EDIT (one commit, doc-scope undo) and its undo
  await switchTo(mid)
  r.commit = (await prof('commit', () => page.evaluate((id) => window.__time(() => {
    window.bento.updatePage(id, { title: 'Renamed by the perf rig' })
  }), mid))).frame
  // let the commit's debounced work pass, then take it back: ONE step, so the
  // number is the same question at every size (the undo budget is 24 MB, so
  // at 5,000 pages a whole-document step is the only one it holds)
  await page.waitForTimeout(400)
  r.undo = (await prof('undo', () => page.evaluate(() => window.__time(() => window.bento.undo())))).frame
  r.undoOk = await page.evaluate((id) => window.bento.getPage(id).title !== 'Renamed by the perf rig', mid)
  await page.waitForTimeout(400)

  // the longest task in the second after a commit: the sync session's diff
  // of the whole document (kernel/src/sync/session.ts flush), on a debounce
  r.flush = await page.evaluate(async (id) => {
    const long = []
    const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) long.push(e.duration) })
    po.observe({ type: 'longtask' })
    window.bento.updatePage(id, { title: 'Flush probe' })
    await new Promise((r) => setTimeout(r, 1000))
    po.disconnect()
    return Math.max(0, ...long)
  }, mid)

  // AUTOSAVE: the long tasks after an edit, through the 2.5 s debounce
  r.autosave = await page.evaluate(async (id) => {
    const long = []
    const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) long.push(e.duration) })
    po.observe({ type: 'longtask' })
    window.bento.updatePage(id, { title: 'Autosave probe' })
    await new Promise((r) => setTimeout(r, 4000))
    po.disconnect()
    return Math.max(0, ...long)
  }, mid)

  await cdp.send('HeapProfiler.collectGarbage')
  const { usedSize } = await cdp.send('Runtime.getHeapUsage')
  r.heapMB = +(usedSize / 1048576).toFixed(0)
  if (checks) await checks(page, doc, r)
  r.errors = errors
  await context.close()
  return r
}

const COLS = ['n', 'mb', 'blocks', 'treeRows', 'boot', 'switch', 'openBig', 'keyP50', 'keyP95', 'searchKey', 'board', 'cards', 'graph', 'graphReady', 'serialize', 'commit', 'flush', 'undo', 'undoOk', 'autosave', 'heapMB']
const fmt = (v) => typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(1)) : String(v)

// ---- the assertions (the default mode, what CI runs) ------------------------

let passed = 0
let failed = 0
function ok(cond, msg) {
  if (cond) { passed++; console.log(`  ok    ${msg}`) } else { failed++; console.log(`  FAIL  ${msg}`) }
}

/**
 * BUDGETS, ms, for 5,000 pages: about three times the median of three runs on
 * the machine that wrote them (the PR body has the table, before and after),
 * so a slower or busier machine does not flake them. The two regressions that
 * matter most are far outside: a whole-document pass back in a keystroke
 * measured 158 ms, the graph's all-pairs layout over a minute. A sidebar
 * drawing every row costs less than three times a page switch, so it is held
 * by its own row below (how many rows are drawn), not by a time.
 */
const BUDGET = {
  boot: 3900, switch: 1400, openBig: 1400, keyP95: 70, searchKey: 90, board: 1400,
  graph: 1100, graphReady: 32000, commit: 2300, undo: 3600,
}

/** What the speed must not have cost: each fix's behaviour, in the same shell. */
async function correctness(page, doc) {
  const total = doc.pages.length

  // ---- the page list, windowed ----
  const tree = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.sp-side > .sp-tree > li')]
    const side = document.querySelector('.sp-side')
    return {
      drawn: rows.length,
      // a tree says a row's place among its siblings (ctxmenu.ts): the model's
      wrong: rows.map((li) => li.querySelector('[role="treeitem"]')).filter((a) => {
        const me = window.bento.getPage(a?.dataset.treePage)
        const sibs = window.bento.pages().filter((x) => (x.parent ?? '') === (me?.parent ?? '') && !x.archived)
        return !me || a.getAttribute('aria-setsize') !== String(sibs.length) || a.getAttribute('aria-posinset') !== String(sibs.findIndex((x) => x.id === me.id) + 1)
      }).length,
      stops: document.querySelectorAll('.sp-side > .sp-tree [tabindex="0"]').length,
      // (the tab stop is drawn wherever it is, out of flow)
      pos: rows.filter((li) => li.style.position !== 'absolute').map((li) => Number(li.dataset.row) + 1),
      here: document.querySelectorAll('.sp-side .sp-treelink[aria-current="page"]').length,
      scrollH: side.scrollHeight,
      rowH: rows[0]?.getBoundingClientRect().height ?? 0,
      visible: document.visibilityState,
    }
  })
  ok(tree.visible === 'visible', 'the tab is visible (a hidden tab throttles rAF, and every number below would be wrong)')
  ok(tree.drawn > 10 && tree.drawn < 200, `the page list draws a window, not ${total} rows (${tree.drawn} drawn)`)
  ok(tree.wrong === 0, `every drawn row is a treeitem that says its place among ALL its siblings, drawn or not (${tree.wrong} wrong)`)
  ok(tree.stops === 1, `the list is one tab stop (${tree.stops})`)
  ok(tree.pos.every((p, i) => i === 0 || p === tree.pos[i - 1] + 1), 'the rows drawn are a contiguous run of the list')
  ok(Math.abs(tree.scrollH - total * tree.rowH) < tree.rowH * 40, `the list keeps its full height, so the scrollbar is the real one (${tree.scrollH}px for ${total} rows of ${tree.rowH.toFixed(1)}px)`)

  // scroll to the very end: the last page's row is drawn, laid out, on screen
  const last = await page.evaluate(async () => {
    const side = document.querySelector('.sp-side')
    side.scrollTop = side.scrollHeight
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    const rows = [...document.querySelectorAll('.sp-side > .sp-tree > li')]
    const end = rows[rows.length - 1]
    const box = end.getBoundingClientRect()
    const sb = side.getBoundingClientRect()
    return { pos: Number(end.dataset.row) + 1, inView: box.top >= sb.top - 1 && box.bottom <= sb.bottom + 1 && box.height > 0, text: end.textContent }
  })
  ok(last.pos === total && last.inView, `scrolled to the end, the last page is drawn and on screen (row ${last.pos})`)

  // focus survives a scroll: the focused row is never torn out
  const focus = await page.evaluate(async () => {
    const side = document.querySelector('.sp-side')
    side.scrollTop = Math.floor(side.scrollHeight / 2)
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    const links = [...document.querySelectorAll('.sp-side > .sp-tree .sp-treelink')]
    const mid = links[Math.floor(links.length / 2)]
    mid.focus()
    const before = document.activeElement
    side.scrollTop += 120
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    return { same: document.activeElement === before && before === mid, connected: mid.isConnected }
  })
  ok(focus.same && focus.connected, 'a focused row keeps focus while the list scrolls under it')

  // …and however far: past the window the row is pinned with its neighbours,
  // so a trusted ↓ goes to the NEXT PAGE's row, not to the top of the document
  const far = await page.evaluate(async () => {
    const two = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    const side = document.querySelector('.sp-side')
    const link = document.activeElement
    const li = link.closest('li')
    const listTop = () => li.parentElement.getBoundingClientRect().top
    const at = li.getBoundingClientRect().top - listTop()
    side.scrollTop = 0
    await two()
    const rows = [...li.parentElement.children]
    const pos = rows.map((x) => Number(x.dataset.row) + 1)
    return {
      same: document.activeElement === link && li.isConnected,
      moved: Math.abs(li.getBoundingClientRect().top - listTop() - at),
      ordered: pos.every((p, i) => i === 0 || p > pos[i - 1]),
      drawn: rows.length, pos: Number(li.dataset.row) + 1,
    }
  })
  ok(far.same && far.drawn < 200, `…and when it scrolls thousands of rows away (row ${far.pos}, ${far.drawn} drawn)`)
  ok(far.moved < 1.5 && far.ordered, `…at its own place in the list and in reading order (${far.moved.toFixed(2)}px off)`)
  await page.keyboard.press('ArrowDown')
  const at = () => page.evaluate(async () => {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    const li = document.activeElement?.closest('.sp-tree > li')
    const box = li?.getBoundingClientRect()
    return { pos: Number(li?.dataset.row) + 1, link: document.activeElement?.classList.contains('sp-treelink'),
      onScreen: !!box && box.top >= 0 && box.bottom <= innerHeight, flow: li?.style.position === '' }
  })
  const next = await at()
  ok(next.link && next.pos === far.pos + 1 && next.onScreen && next.flow, `↓ goes on to the next page's row and brings it on screen (row ${next.pos})`)
  await page.keyboard.press('End')
  const end = await at()
  ok(end.link && end.pos === total && end.onScreen, `End goes to the last page, thousands of rows away (row ${end.pos})`)
  await page.keyboard.press('Home')
  const home = await at()
  ok(home.link && home.pos === 1 && home.onScreen, `…and Home back to the first (row ${home.pos})`)
  // a branch folds, in a list that is only partly drawn
  const count = () => page.evaluate(() => { const l = document.querySelector('.sp-side > .sp-tree'); const li = l.querySelector('li'); return Math.round(l.getBoundingClientRect().height / li.getBoundingClientRect().height) })
  const kids = await page.evaluate(() => { const a = document.querySelector('.sp-side > .sp-tree .sp-haskids'); a.focus(); return window.bento.pages().filter((p) => p.parent === a.dataset.treePage).length })
  const open = await count()
  await page.keyboard.press('ArrowLeft')
  const shut = await count()
  const kept = await page.evaluate(() => document.activeElement?.getAttribute('aria-expanded'))
  await page.keyboard.press('ArrowRight')
  ok(kids > 0 && open - shut >= kids && kept === 'false' && await count() === open, `← folds a branch and → opens it, focus on its row (${open} → ${shut} rows, ${kids} children)`)

  // a trusted click on a row far down the list opens that page
  const target = await page.evaluate(() => {
    const links = [...document.querySelectorAll('.sp-side > .sp-tree .sp-treelink')]
    const a = links[Math.floor(links.length / 2) + 3]
    a.scrollIntoView({ block: 'center' })
    return a.getAttribute('href').slice(3)
  })
  await page.locator(`.sp-side .sp-treelink[href="#p/${target}"] > .sp-tree-label`).first().click()
  await page.waitForFunction((id) => document.querySelector(`[data-page-title="${id}"]`), target)
  ok(true, 'clicking a row in the middle of a 5,000-row list opens that page')
  const hereAfter = await page.evaluate((id) => document.querySelector('.sp-side .sp-treelink[aria-current="page"]')?.getAttribute('href') === `#p/${id}`, target)
  ok(hereAfter, '…and that row is the one marked as the current page')

  // ---- the sidebar drop: one gesture, one undo step, however many paints ----
  const drop = await page.evaluate(async () => {
    // eight paints of the sidebar first — each used to add a drop listener
    const ids = window.bento.pages().slice(1, 9).map((p) => p.id)
    for (const id of ids) { location.hash = `#p/${id}`; await new Promise((r) => setTimeout(r, 30)) }
    const child = window.bento.pages().find((p) => p.parent)
    const dt = new DataTransfer()
    dt.setData('text/bento-page', child.id)
    const side = document.querySelector('.sp-side')
    side.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
    const top = !window.bento.getPage(child.id).parent
    window.bento.undo()
    return { top, back: window.bento.getPage(child.id).parent === child.parent }
  })
  ok(drop.top, 'dropping a page on the sidebar below the list makes it top-level')
  ok(drop.back, '…and ONE undo puts it back, after eight repaints of the list')

  // ---- the plain-text sanitizer shortcut, against the browser's parser ----
  const src = readFileSync(new URL('../spaces/src/sanitize.ts', import.meta.url), 'utf8')
  const m = src.match(/export const PARSER_STABLE = (\/.*\/)\n/)
  ok(!!m, 'the shortcut regex is read from sanitize.ts itself')
  if (m) {
    // the literal's own characters, split into source and flags: the page
    // builds its RegExp from exactly what sanitize.ts says
    const cut = m[1].lastIndexOf('/')
    const lit = { source: m[1].slice(1, cut), flags: m[1].slice(cut + 1) }
    const bad = await page.evaluate(([source, flags]) => {
      const re = new RegExp(source, flags)
      let s = 7
      const rnd = () => { s = (s * 1103515245 + 12345) >>> 0; return s / 4294967296 }
      const alphabet = ['a', 'Z', ' ', '\t', '\n', '\r', '\f', '\v', '\0', '<', '>', '&', '"', "'", '\u00a0', '\u2028',
        '\ufeff', '\ud800', '\udc00', '😀', 'é', '#', ';', '=', '/', 'amp', 'lt;', '\u0085', '\u200b', '\u001b']
      const out = []
      let stable = 0
      for (let k = 0; k < 20000; k++) {
        let t = ''
        const len = Math.floor(rnd() * 12)
        for (let i = 0; i < len; i++) t += alphabet[Math.floor(rnd() * alphabet.length)]
        if (!re.test(t)) continue
        stable++
        const body = new DOMParser().parseFromString(t, 'text/html').body
        if (body.innerHTML !== t || body.textContent !== t) out.push(JSON.stringify(t))
      }
      return { out: out.slice(0, 5), stable }
    }, [lit.source, lit.flags])
    ok(bad.stable > 1000 && bad.out.length === 0,
      `every string the shortcut passes is one the parser hands back unchanged (${bad.stable} tried)${bad.out.length ? ': ' + bad.out.join(' ') : ''}`)
  }

  // ---- the graph opens at once and lays out in slices ----
  // THE EDITS ABOVE FIRST FINISH. A quarter second after one, the sync session
  // compares the whole document in a single task of half a second (the kernel's,
  // reported in DECISIONS), and it used to land in here and be counted as the
  // graph's: this waits until the tab has been idle for a second and a half.
  const quiet = await page.evaluate(async () => {
    let last = performance.now()
    const po = new PerformanceObserver(() => { last = performance.now() })
    po.observe({ type: 'longtask' })
    const from = last
    while (performance.now() - last < 1500 && performance.now() - from < 15000) await new Promise((r) => setTimeout(r, 50))
    po.disconnect()
    return performance.now() - last >= 1500
  })
  ok(quiet, 'the tab is idle before the graph is timed')
  const g = await page.evaluate(async () => {
    window.bento.graph()
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    // from here on: opening the dialog (which reads the space's tags) has its
    // own budget, `graph`; this is about the layout that runs after it
    const from = performance.now()
    const long = []
    const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.startTime >= from) long.push([e.startTime, e.duration]) })
    po.observe({ type: 'longtask' })
    const status = document.querySelector('.sp-graph [role="status"]')?.textContent ?? ''
    const card = () => document.querySelector('.sp-graph').__graph
    // the moment the layout lands: its last slice takes the status line down
    let laid = 0
    new MutationObserver(() => { if (!laid && !document.querySelector('.sp-graph [role="status"]')) laid = performance.now() })
      .observe(document.querySelector('.sp-graph'), { childList: true, subtree: true })
    while (card().ready === false || card().reveal < 1) await new Promise((r) => setTimeout(r, 20))
    po.disconnect()
    return { status, nodes: card().nodes, n: card().nodes.toLocaleString(), // a task that began before the layout was done is the layout's; the
      // reveal's frames after it are drawing (5,000 pages and 47,000 lines)
      longest: Math.max(0, ...long.filter(([at]) => !laid || at < laid).map(([, d]) => d)),
      frame: Math.max(0, ...long.filter(([at]) => laid && at >= laid).map(([, d]) => d)),
      gone: !document.querySelector('.sp-graph [role="status"]') }
  })
  ok(g.status.includes(g.n), `while it lays out, the graph says so ("${g.status}")`)
  ok(g.nodes === total && g.gone, 'it then draws every page, and the status line goes')
  ok(g.longest < 150, `no task blocks the tab for long while it lays out (longest ${g.longest.toFixed(0)} ms)`)
  ok(g.frame <= BUDGET.graph, `the slowest frame of its drawing ${g.frame.toFixed(0)} ms ≤ ${BUDGET.graph} ms`)
  await page.keyboard.press('Escape')
}

async function assertMode() {
  console.log('bento/spaces at 5,000 pages, in the built shell\n')
  const r = await measureSize(browser, 5000, dir, { checks: correctness })
  console.log('\n  measured: ' + COLS.map((c) => `${c}=${fmt(r[c])}`).join(' ') + '\n')
  for (const [k, max] of Object.entries(BUDGET)) ok(r[k] <= max, `${k} ${fmt(r[k])} ms ≤ ${max} ms`)
  ok(r.undoOk, 'undo takes back the step it was asked to')
  ok(r.cards >= 2400, `the board draws every issue (${r.cards})`)
  ok(r.errors.length === 0, `no runtime errors${r.errors.length ? ': ' + r.errors.join('; ') : ''}`)
  console.log(`\n${passed}/${passed + failed} checks passed`)
  if (failed) process.exitCode = 1
}

const argv = process.argv.slice(2)
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true,
  args: ['--js-flags=--max-old-space-size=4096', '--enable-precise-memory-info'] })
const dir = mkdtempSync(join(tmpdir(), 'bento-spaces-perf-'))
try {
  if (argv[0] === '--measure' || argv[0] === '--profile') {
    const sizes = String(argv[1] ?? '1000,5000,10000').split(',').map(Number)
    const profileDir = argv[0] === '--profile' ? (argv[2] ?? join(dir, 'profiles')) : undefined
    if (profileDir) mkdirSync(profileDir, { recursive: true })
    console.log('| ' + COLS.join(' | ') + ' |')
    console.log('|' + COLS.map(() => '---').join('|') + '|')
    for (const n of sizes) {
      const r = await measureSize(browser, n, dir, { profileDir })
      console.log('| ' + COLS.map((c) => fmt(r[c])).join(' | ') + ' |' + (r.errors.length ? ` errors: ${r.errors.join('; ')}` : ''))
    }
    if (profileDir) console.log(`profiles in ${profileDir}`)
  } else {
    await assertMode()
  }
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
