// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type: what the screen shows is what the document holds.
//
//   npm run build:single --prefix type && node scripts/test-type-fuzz-browser.mjs
//
// A randomized editing rig. Each seed boots the packaged document, loads a
// small mixed document (headings, paragraphs, a list, a quote, two footnotes),
// and drives it with REAL keystrokes from Playwright: typing, Enter,
// Backspace, Delete, selections inside one block and across blocks, Select
// All, bold, paste, undo/redo and Insert ▸ Table. After every step it takes
// two pictures of the paper:
//
//   screen — the block elements as the user sees them (id + text, and where
//            each footnote marker sits), any text sitting outside a block,
//            and any id the browser duplicated;
//   model  — the same, after a forced `editor.render()` from `bento.doc`.
//
// They must be equal. When they are not, the next redraw or save loses what
// the user sees: the failure class behind every editor-integrity bug in
// bento/type. The rig shrinks a failing run to a short op list and prints it
// with its seed, so `FUZZ_REPLAY='<json>'` reproduces it.
//
// TWO TIERS, both asserted:
//
//   HOLDS   — op classes the editor gets right today. A fuzz over all of them
//             must be clean. Any divergence is a regression.
//   BROKEN  — op classes known to desync (bold across blocks, typing
//             after Insert ▸ Table). Each must STILL be caught:
//             this is the rig's positive control, proving the comparison has
//             teeth. The PR that fixes one sees its row go red
//             ("no longer diverges") and moves the op into HOLDS, so the fuzz
//             guards it from then on. That is how Phase 1 is measured.
//
// THEN THE PASTE SHAPES (section 3): what a paste from Word, Google Docs or a
// web page puts in the document, the sanitizer's rows, and copy/cut out.
//
// Environment:
//   SEEDS (16)  STEPS (60)  SEED (first seed, 1)  — the HOLDS fuzz
//   FUZZ_OPS=a,b,c     fuzz only these ops (any tier); the run reports, and
//                      exits 1 on a divergence
//   FUZZ_REPLAY=<json> replay one printed op list and report
//   PASTE_ONLY=1       run only the paste-shape rows (section 3)
//   TYPE_SHELL         the shell under test (default: the type build)
//   CHROME_PATH        a system Chrome; unset = Playwright's bundled browser
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const SHELL = process.env.TYPE_SHELL || new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url).href
const SEEDS = +(process.env.SEEDS || 16)
const STEPS = +(process.env.STEPS || 60)
const SEED0 = +(process.env.SEED || 1)

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

// ─────────────────────────────────────────────────────────── op classes

/** Op classes the editor handles correctly today; the fuzz must stay clean. */
const HOLDS = ['type', 'enter', 'backspace', 'delete', 'deljoin', 'overtype', 'xdelete', 'xtype', 'xedge', 'selall', 'bold', 'paste1', 'pastesp', 'pasteN', 'undo', 'redo', 'undoredo', 'spaces', 'autoformat']
/** Known divergences, and the roadmap PR that owns each. */
const BROKEN = {
  xbold: 'A2 marks over ranges: bold over a selection that crosses blocks',
  table: 'A6 caret after Insert: Insert ▸ Table, then type into its first cell',
}

const seedDoc = () => ({
  title: 'Fuzz',
  body: [
    { id: 'h', kind: 'h1', text: 'Terms of the agreement' },
    { id: 'p1', kind: 'para', text: 'The supplier will deliver the work by the end of the month.',
      marks: [{ t: 'i', from: 4, to: 12 }, { t: 'u', from: 39, to: 52 }], notes: [{ id: 'n1', at: 25 }] },
    { id: 'p2', kind: 'para', text: 'Payment is due within thirty days.', marks: [{ t: 'b', from: 0, to: 7 }],
      notes: [{ id: 'n2', at: 14 }] },
    { id: 'l1', kind: 'ul', text: 'First point' },
    { id: 'l2', kind: 'ul', text: 'Second point, longer' },
    { id: 'h2', kind: 'h2', text: 'Notices' },
    { id: 'q', kind: 'quote', text: 'Notices are given in writing.' },
    { id: 'p3', kind: 'para', text: 'Signed on behalf of both parties.' },
  ],
  footnotes: { n1: 'Delivery is to the address on file.', n2: 'Thirty calendar days.' },
})

// ─────────────────────────────────────────────────────────── randomness

function rng(seed) {             // mulberry32: small, seedable, the same everywhere
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const WORDS = ['and', 'the', 'notice', 'x', 'clause', 'fee', 'a b', 'term', 'zq']
/** Markdown-style markers that restyle a paragraph, and the kind each asks for. */
const MARKERS = [['# ', 'h1'], ['## ', 'h2'], ['### ', 'h3'], ['- ', 'ul'], ['* ', 'ul'], ['1. ', 'ol'], ['1) ', 'ol'], ['> ', 'quote']]

/**
 * An op is a class plus raw random numbers. Positions are resolved against
 * the document AT THE TIME IT RUNS, so an op list stays valid when the
 * shrinker drops ops in front of it.
 */
function genOps(seed, steps, classes) {
  const r = rng(seed)
  return Array.from({ length: steps }, () => ({
    op: classes[Math.floor(r() * classes.length)],
    r: [r(), r(), r(), r()].map((x) => Math.round(x * 1e4) / 1e4),
  }))
}

// ─────────────────────────────────────────────────────────── in the page

/** Installed once per page: picture-taking and selection helpers. */
function install() {
  const paper = document.getElementById('paper')
  const norm = (s) => s.replace(/ /g, ' ')
  const atom = (n) => n.nodeType === 1 && n.getAttribute('contenteditable') === 'false'
  /**
   * A block's text plus how it LOOKS: per run, bold / italic / underline /
   * strike as the browser computes them. Text alone misses a paste that
   * rewrites <b> as a styled span the model can't read: same letters, and the
   * bold gone from the file.
   */
  const textOf = (el) => {
    let s = '', runs = '', last = '', marks = ''
    const look = (t) => {
      let u = '', e = t.parentElement
      const cs = getComputedStyle(e)
      if (+cs.fontWeight >= 600) u += 'B'
      if (cs.fontStyle === 'italic') u += 'I'
      for (; e && e !== el.parentElement; e = e.parentElement) {
        const d = getComputedStyle(e).textDecorationLine
        if (d.includes('underline') && !u.includes('U')) u += 'U'
        if (d.includes('line-through') && !u.includes('S')) u += 'S'
      }
      return u
    }
    const walk = (n) => {
      if (n.nodeType === 3) {
        if (!n.nodeValue) return
        const u = look(n)
        if (u !== last) { runs += `${s.length}${u || '-'} `; last = u }
        s += n.nodeValue; return
      }
      if (atom(n)) { if (n.dataset.note) marks += ` ^${n.dataset.note}@${s.length}`; return }
      for (const c of n.childNodes) walk(c)
    }
    walk(el)
    // footnote markers are pictured too: a marker gone from the screen and
    // kept in the model is the same desync as a word gone
    return norm(s) + (runs.trim() && runs.trim() !== '0-' ? `  ⟨${runs.trim()}⟩` : '') + (marks ? `  [${marks.trim()}]` : '')
  }
  /** What the paper shows: blocks in order, text outside any block, duplicated ids. */
  const picture = () => {
    const els = [...paper.querySelectorAll('[data-id]')]
    const seen = new Set(), dups = []
    for (const e of els) { if (seen.has(e.dataset.id)) dups.push(e.dataset.id); seen.add(e.dataset.id) }
    const blocks = els.map((e) => [e.dataset.id, e.dataset.atomic ? '<atomic>' : textOf(e)])
    let orphan = ''
    const walk = (n) => {
      if (n.nodeType === 1 && n.dataset?.id) return
      if (n.nodeType === 3) { if (n.nodeValue.trim()) orphan += norm(n.nodeValue) + '|'; return }
      if (atom(n)) return
      for (const c of n.childNodes) walk(c)
    }
    walk(paper)
    return { blocks, orphan, dups }
  }
  const textKinds = new Set(['para', 'h1', 'h2', 'h3', 'quote', 'ul', 'ol', 'cell', 'caption'])
  /** Editable text blocks in the model: [id, length, text]. */
  const blocks = () => window.bento.doc.body.filter((b) => textKinds.has(b.kind)).map((b) => [b.id, b.text.length, norm(b.text)])
  /** The DOM point `at` characters into block `id`, atoms skipped (the editor's own rule). */
  const point = (id, at) => {
    const el = paper.querySelector(`[data-id="${CSS.escape(id)}"]`)
    if (!el) return null
    let count = 0, last = null
    const walk = (n) => {
      if (n.nodeType === 3) {
        const len = n.nodeValue.length
        if (count + len >= at) return { node: n, offset: at - count }
        count += len; last = { node: n, offset: len }; return null
      }
      if (atom(n)) return null
      for (const c of n.childNodes) { const p = walk(c); if (p) return p }
      return null
    }
    for (const c of el.childNodes) { const p = walk(c); if (p) return p }
    return last ?? { node: el, offset: 0 }
  }
  const select = (a, b, edge) => {
    // edge: the end sits on the block ELEMENT at offset 0, not in its text,
    // which is how Chrome's triple-click ends a selection
    const p = point(a[0], a[1])
    const q = edge ? { node: paper.querySelector(`[data-id="${CSS.escape(b[0])}"]`), offset: 0 } : b ? point(b[0], b[1]) : p
    if (!p || !q) return false
    paper.focus()
    const range = document.createRange()
    range.setStart(p.node, p.offset)
    range.setEnd(q.node, q.offset)
    const s = getSelection()
    s.removeAllRanges(); s.addRange(range)
    return true
  }
  const body = () => window.bento.doc.body
  const text = (id) => { const b = body().find((x) => x.id === id); return b ? norm(b.text) : null }
  const cells = () => body().filter((b) => b.kind === 'cell').map((b) => [b.id, norm(b.text)])
  /** Characters selected from a to b (block-crossing), and how many carry bold. */
  const boldOver = (a, b) => {
    const bs = body(), i = bs.findIndex((x) => x.id === a[0]), j = bs.findIndex((x) => x.id === b[0])
    let chars = 0, bold = 0
    for (let k = i; k <= j && k >= 0; k++) {
      const blk = bs[k]
      if (!textKinds.has(blk.kind)) continue
      const from = k === i ? a[1] : 0, to = k === j ? b[1] : blk.text.length
      for (let c = from; c < to; c++) {
        chars++
        if ((blk.marks ?? []).some((m) => m.t === 'b' && m.from <= c && c < m.to)) bold++
      }
    }
    return { chars, bold }
  }
  /**
   * Each text block as the model holds it: per character, the marks over it;
   * and its footnote markers with their offsets. What a join or a range edit
   * must carry along with the words. (The screen check cannot see this: both
   * of its pictures are renders of the same model.)
   */
  const shapes = () => body().filter((b) => textKinds.has(b.kind)).map((b) => ({
    id: b.id,
    chars: Array.from(b.text, (_, c) => (b.marks ?? []).filter((m) => m.from <= c && c < m.to).map((m) => m.t).sort().join('') || '-'),
    notes: (b.notes ?? []).map((n) => [n.id, n.at]).sort((x, y) => x[1] - y[1]),
  }))
  let last = JSON.stringify(body())
  /** Did the document change since the last ask? Proof that a step did something. */
  const changed = () => { const now = JSON.stringify(body()); const c = now !== last; last = now; return c }
  /** The kind of each editable text block, in the order `blocks()` lists them. */
  const kinds = () => body().filter((b) => textKinds.has(b.kind)).map((b) => b.kind)
  window.__fz = { picture, blocks, kinds, shapes, select, text, cells, boldOver, changed, rerender: () => window.bento.editor.render() }
}

// ─────────────────────────────────────────────────────────── driving

const MOD = 'ControlOrMeta'
const TABLE_LABEL = 'Table'                 // English UI: the rig's context sets no locale
const pick = (x, n) => Math.min(n - 1, Math.floor(x * n))

/**
 * Run one op. Returns what it did, for the report, and optionally an INTENT
 * check: screen == model is necessary but not enough, because a keystroke can
 * land in the wrong place on screen and in the model alike (typing after
 * Insert ▸ Table does exactly that). An intent check reads the model after the
 * step and says what is wrong, or null.
 */
async function apply(p, { op, r }) {
  const blocks = await p.evaluate(() => window.__fz.blocks())
  if (!blocks.length) return { what: `${op}: no text block` }
  const [id, len, txt] = blocks[pick(r[0], blocks.length)]
  const at = Math.round(r[1] * len)
  const word = WORDS[pick(r[2], WORDS.length)]
  const caret = async (where) => p.evaluate(([a]) => window.__fz.select(a), [where])
  const range = async (a, b) => p.evaluate(([x, y]) => window.__fz.select(x, y), [a, b])
  const textOf = (bid) => p.evaluate((x) => window.__fz.text(x), bid)
  const texts = blocks.map((b) => b[2]), idx = blocks.findIndex(([b]) => b === id)
  /** The whole document's text after this op: block k replaced by `repl`. */
  const edit = (k, n, ...repl) => { const w = texts.slice(); w.splice(k, n, ...repl); return w }
  /**
   * Intent as the WHOLE document, block by block — not just the block touched.
   * A merge that leaves its source block behind gets the merged block right
   * and is still wrong (the M6 mutant survived a one-block check).
   */
  const docIs = (want) => async () => {
    const got = (await p.evaluate(() => window.__fz.blocks())).map((b) => b[2])
    if (got.length === want.length && got.every((t, k) => t === want[k])) return null
    let k = 0
    while (k < want.length && got[k] === want[k]) k++
    return `the document should have ${want.length} blocks, block ${k} ${JSON.stringify(want[k] ?? null)}; ` +
      `it has ${got.length}, block ${k} ${JSON.stringify(got[k] ?? null)}`
  }
  const shapes = await p.evaluate(() => window.__fz.shapes())
  /**
   * Formatting and footnote markers after a join or a range edit: block i's
   * head up to `a`, `mid` new characters (formatting not judged), block j's
   * tail from `b`. A marker strictly inside the range goes; one at either end
   * stays. Every other block keeps its own shape.
   */
  const carried = (i, a, j, b, mid) => {
    const A = shapes[i], B = shapes[j]
    const one = {
      id: A.id,                 // the first block keeps its identity, as Backspace's join always did
      chars: [...A.chars.slice(0, a), ...Array(mid).fill('*'), ...B.chars.slice(b)],
      notes: [...A.notes.filter(([, x]) => x <= a), ...B.notes.filter(([, x]) => x >= b).map(([n, x]) => [n, x - b + a + mid])],
    }
    const want = shapes.slice(); want.splice(i, j - i + 1, one)
    return async () => {
      const got = await p.evaluate(() => window.__fz.shapes())
      for (let k = 0; k < Math.max(got.length, want.length); k++) {
        const g = got[k], w = want[k]
        if (!g || !w) return `block ${k}: shape ${JSON.stringify(g ?? null)}, expected ${JSON.stringify(w ?? null)}`
        if (g.id !== w.id) return `block ${k}: id ${g.id}, expected ${w.id}`
        const charsOk = g.chars.length === w.chars.length && w.chars.every((c, n) => c === '*' || c === g.chars[n])
        if (!charsOk) return `block ${k}: formatting ${g.chars.join(' ')}, expected ${w.chars.join(' ')}`
        if (JSON.stringify(g.notes) !== JSON.stringify(w.notes)) return `block ${k}: footnotes ${JSON.stringify(g.notes)}, expected ${JSON.stringify(w.notes)}`
      }
      return null
    }
  }
  /** Both checks; the first that fails is reported. */
  const all = (...checks) => async () => { for (const c of checks) { const w = await c(); if (w) return w } return null }
  /** The two block ends of a random cross-block range, in order. */
  const cross = () => {
    let i = pick(r[0], blocks.length), j = pick(r[3], blocks.length)
    if (i === j) j = i + 1 < blocks.length ? i + 1 : i - 1
    if (i > j) [i, j] = [j, i]
    return [[blocks[i][0], Math.round(r[1] * blocks[i][1])], [blocks[j][0], Math.round(r[2] * blocks[j][1])]]
  }
  switch (op) {
    case 'type': {
      await caret([id, at]); await p.keyboard.type(word)
      return { what: `type ${JSON.stringify(word)} at ${id}:${at}`,
        intent: docIs(edit(idx, 1, txt.slice(0, at) + word + txt.slice(at))) }
    }
    case 'enter': {
      const listExit = len === 0 && /^(ul|ol)$/.test(await p.evaluate((x) => window.bento.store.block(x)?.kind, id))
      await caret([id, at]); await p.keyboard.press('Enter')
      return { what: `Enter at ${id}:${at}`,
        intent: docIs(listExit ? texts : edit(idx, 1, txt.slice(0, at), txt.slice(at))) }
    }
    case 'backspace': {
      const k = r[3] < 0.3 ? 0 : at
      const want = k > 0 ? edit(idx, 1, txt.slice(0, k - 1) + txt.slice(k))
        : idx > 0 ? edit(idx - 1, 2, texts[idx - 1] + txt) : texts
      await caret([id, k]); await p.keyboard.press('Backspace')
      return { what: `Backspace at ${id}:${k}`,
        intent: k === 0 && idx > 0 ? all(docIs(want), carried(idx - 1, blocks[idx - 1][1], idx, 0, 0)) : docIs(want) }
    }
    case 'delete': {            // forward Delete INSIDE a block (the end of a block is 'deljoin')
      if (len === 0) return { what: 'delete: empty block: no-op' }
      const k = Math.min(at, len - 1)
      if (shapes[idx].notes.some(([, x]) => x === k)) {
        // a marker right after the caret is what Delete removes, as one unit; the words stay
        await caret([id, k]); await p.keyboard.press('Delete')
        return { what: `Delete at ${id}:${k}, before a footnote marker`, intent: docIs(texts) }
      }
      await caret([id, k]); await p.keyboard.press('Delete')
      return { what: `Delete at ${id}:${k}`, intent: docIs(edit(idx, 1, txt.slice(0, k) + txt.slice(k + 1))) }
    }
    case 'spaces': {            // split right after a space, then type at the end of the first half
      const k = txt.indexOf(' ', at) >= 0 ? txt.indexOf(' ', at) + 1 : txt.lastIndexOf(' ') + 1
      if (k <= 0) return { what: 'spaces: no space in the block: no-op' }
      const head = txt.slice(0, k)
      await caret([id, k]); await p.keyboard.press('Enter')
      await caret([id, k]); await p.keyboard.type(word)
      return { what: `Enter after the space at ${id}:${k}, type ${JSON.stringify(word)} at the end`, intent: async () => {
        const t = await textOf(id)
        return t === head + word ? null : `${id} should read ${JSON.stringify(head + word)}: ${JSON.stringify(t)}`
      } }
    }
    case 'autoformat': {        // Enter at the end of a block, then a marker and a word
      const kind = await p.evaluate((x) => window.bento.store.block(x)?.kind, id)
      if (len === 0 || !/^(para|h1|h2|h3|ul|ol|quote)$/.test(kind)) return { what: `autoformat: ${kind} block ${id}: no-op` }
      const [mark, want] = MARKERS[pick(r[2], MARKERS.length)]
      // Enter after a paragraph or a heading opens a paragraph, and the marker
      // restyles it; after a list item or a quote it opens another of those,
      // which a marker never restyles (it is typed as text)
      const fires = /^(para|h1|h2|h3)$/.test(kind)
      await caret([id, len]); await p.keyboard.press('Enter'); await p.keyboard.type(mark + word)
      return { what: `Enter at the end of ${id}, type ${JSON.stringify(mark + word)}`,
        intent: all(docIs(edit(idx, 1, txt, fires ? word : mark + word)), async () => {
          const got = await p.evaluate((k) => window.__fz.kinds()[k], idx + 1)
          const expect = fires ? want : kind
          return got === expect ? null : `the new block should be ${expect}: ${got}`
        }) }
    }
    case 'deljoin': {           // forward Delete at the END of a block joins the next one onto it
      await caret([id, len]); await p.keyboard.press('Delete')
      return { what: `Delete at the end of ${id} (${len})`,
        intent: idx + 1 < texts.length ? all(docIs(edit(idx, 2, txt + texts[idx + 1])), carried(idx, len, idx + 1, 0, 0)) : docIs(texts) }
    }
    case 'overtype': case 'bold': {
      const a = Math.round(r[1] * len), b = Math.round(r[3] * len)
      const [from, to] = a <= b ? [a, b] : [b, a]
      if (from === to) return { what: `${op}: empty range: no-op` }
      const before = op === 'bold' ? await p.evaluate(([x, y]) => window.__fz.boldOver(x, y), [[id, from], [id, to]]) : null
      await range([id, from], [id, to])
      if (op === 'bold') {
        await p.keyboard.press(`${MOD}+b`)
        return { what: `bold ${id}:${from}-${to}`, intent: async () => {
          const after = await p.evaluate(([x, y]) => window.__fz.boldOver(x, y), [[id, from], [id, to]])
          const want = before.bold === before.chars ? 0 : after.chars
          return after.bold === want ? null : `${after.bold} of ${after.chars} selected characters bold, expected ${want}`
        } }
      }
      await p.keyboard.type(word)
      return { what: `overtype ${id}:${from}-${to} with ${JSON.stringify(word)}`,
        intent: docIs(edit(idx, 1, txt.slice(0, from) + word + txt.slice(to))) }
    }
    case 'xedge': {             // a range ending at the next block's element, offset 0 (triple-click's shape)
      const k = pick(r[0], blocks.length)
      if (k + 1 >= blocks.length) return { what: 'xedge: last block: no-op' }
      const a = Math.round(r[1] * len), want = edit(k, 2, texts[k].slice(0, a) + texts[k + 1])
      await p.evaluate(([x, y]) => window.__fz.select(x, y, true), [[blocks[k][0], a], [blocks[k + 1][0], 0]])
      await p.keyboard.press('Backspace')
      return { what: `Backspace over ${blocks[k][0]}:${a}…<${blocks[k + 1][0]}>:0`,
        intent: all(docIs(want), carried(k, a, k + 1, 0, 0)) }
    }
    case 'xdelete': case 'xtype': case 'xbold': {
      if (blocks.length < 2) return { what: `${op}: one block: no-op` }
      const [a, b] = cross()
      // what the range leaves behind: the first block's head joined to the last block's tail
      const i = blocks.findIndex(([x]) => x === a[0]), j = blocks.findIndex(([x]) => x === b[0])
      const joined = (mid) => edit(i, j - i + 1, texts[i].slice(0, a[1]) + mid + texts[j].slice(b[1]))
      const before = op === 'xbold' ? await p.evaluate(([x, y]) => window.__fz.boldOver(x, y), [a, b]) : null
      await range(a, b)
      const span = `${a.join(':')}…${b.join(':')}`
      if (op === 'xdelete') { await p.keyboard.press('Backspace'); return { what: `Backspace over ${span}`, intent: all(docIs(joined('')), carried(i, a[1], j, b[1], 0)) } }
      if (op === 'xtype') { await p.keyboard.type(word); return { what: `type ${JSON.stringify(word)} over ${span}`, intent: all(docIs(joined(word)), carried(i, a[1], j, b[1], word.length)) } }
      await p.keyboard.press(`${MOD}+b`)
      return { what: `bold over ${span}`, intent: async () => {
        const after = await p.evaluate(([x, y]) => window.__fz.boldOver(x, y), [a, b])
        // a toggle: all bold afterwards, unless it was all bold before
        const want = before.bold === before.chars ? 0 : after.chars
        return after.bold === want ? null : `${after.bold} of ${after.chars} selected characters bold, expected ${want}`
      } }
    }
    case 'selall': {            // Select All, then type: the whole document becomes the typed word
      await caret([id, at]); await p.keyboard.press(`${MOD}+a`); await p.keyboard.type(word)
      return { what: `Select All, type ${JSON.stringify(word)}`,
        intent: all(docIs([word]), carried(0, 0, blocks.length - 1, blocks[blocks.length - 1][1], word.length)) }
    }
    case 'paste1': case 'pastesp': case 'pasteN': {
      const text = op === 'pasteN' ? `one ${word}\ntwo\nthree` : `pasted ${word}`
      let k = at
      if (op === 'paste1' && txt[at] === ' ') return { what: `paste1: right before a space at ${id}:${at} (that is 'pastesp'): no-op` }
      if (op === 'pastesp') {
        k = txt.indexOf(' ', at) >= 0 ? txt.indexOf(' ', at) : txt.indexOf(' ')
        if (k < 0) return { what: 'pastesp: no space in the block: no-op' }
      }
      // several lines split the block around them, as Enter would; a heading
      // takes them inline (no new structure inside a heading)
      const inline = op === 'pasteN' && /^h[1-3]$/.test(await p.evaluate((x) => window.bento.store.block(x)?.kind, id))
      await caret([id, k]); await paste(p, text)
      return { what: `paste ${JSON.stringify(text)} at ${id}:${k}`,
        intent: docIs(op !== 'pasteN' ? edit(idx, 1, txt.slice(0, k) + text + txt.slice(k))
          : inline ? edit(idx, 1, txt.slice(0, k) + text.replace(/\n/g, ' ') + txt.slice(k))
          : edit(idx, 1, txt.slice(0, k) + `one ${word}`, 'two', 'three' + txt.slice(k))) }
    }
    case 'undo': await caret([id, at]); await p.keyboard.press(`${MOD}+z`); return { what: 'undo' }
    case 'redo': await caret([id, at]); await p.keyboard.press(`${MOD}+Shift+z`); return { what: 'redo' }
    case 'undoredo': {          // ⌘Z then ⇧⌘Z gives back exactly the document you had
      const body = () => p.evaluate(() => JSON.stringify(window.bento.doc.body))
      // with nothing to undo, ⌘Z does nothing and ⇧⌘Z replays a pending redo — correctly
      if (!(await p.evaluate(() => window.bento.store.canUndo))) return { what: 'undoredo: nothing to undo: no-op' }
      const before = await body()
      await caret([id, at]); await p.keyboard.press(`${MOD}+z`); await p.keyboard.press(`${MOD}+Shift+z`)
      return { what: 'undo, redo', intent: async () => (await body()) === before ? null : 'undo then redo changed the document' }
    }
    case 'table': {
      // the real path: the Insert button, then its Table row, with the mouse
      const cellsBefore = await p.evaluate(() => window.__fz.cells())
      await caret([id, at])
      await p.click('#insertMenuBtn')
      await p.locator('#gInsert .t-menu button', { hasText: TABLE_LABEL }).click()
      await p.keyboard.type(word)
      return { what: `Insert ▸ Table at ${id}:${at}, type ${JSON.stringify(word)}`, intent: async () => {
        const fresh = (await p.evaluate(() => window.__fz.cells())).filter(([c]) => !cellsBefore.some(([o]) => o === c))
        return fresh[0]?.[1] === word ? null
          : `the new table's first cell should hold ${JSON.stringify(word)}: ${JSON.stringify(fresh[0]?.[1] ?? 'no new cell')}`
      } }
    }
    default: throw new Error(`unknown op ${op}`)
  }
}

/**
 * A real paste: the system clipboard, then the paste shortcut — exactly what
 * a user does. (bento/type's paste handler puts it in the model; the shapes
 * a paste can take are test-type-paste-browser.mjs's.)
 */
async function paste(p, text) {
  await p.evaluate((t) => navigator.clipboard.writeText(t), text)
  await p.keyboard.press(`${MOD}+v`)
}

const frame = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())))

/** Compare the screen with a render of the model. Returns null, or what differs. */
async function compare(p) {
  const screen = await p.evaluate(() => window.__fz.picture())
  await p.evaluate(() => window.__fz.rerender())
  const model = await p.evaluate(() => window.__fz.picture())
  const diffs = []
  if (screen.dups.length) diffs.push(`duplicate block ids on screen: ${screen.dups.join(', ')}`)
  if (screen.orphan) diffs.push(`text outside any block on screen: ${JSON.stringify(screen.orphan)}`)
  const n = Math.max(screen.blocks.length, model.blocks.length)
  for (let i = 0; i < n; i++) {
    const s = screen.blocks[i], m = model.blocks[i]
    if (!s || !m || s[0] !== m[0] || s[1] !== m[1]) {
      diffs.push(`block ${i}: screen ${JSON.stringify(s ?? null)} ≠ model ${JSON.stringify(m ?? null)}`)
      if (diffs.length > 4) break
    }
  }
  return diffs.length ? diffs : null
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
/**
 * Every page gets a context of its own: its own IndexedDB. One shared context
 * leaked bento/type's crash-recovery snapshot (written 2.5 s after an edit,
 * keyed by the docId, which every boot of the seed file shares) into the next
 * boot, whose recovery banner then appeared mid-fuzz and took a click or a
 * keystroke meant for the paper (CI, seed 10). Requests off the page are
 * refused; sockets are refused with routeWebSocket (page.route never sees a
 * socket) and recorded, and a row asserts none was opened.
 */
const sockets = []
async function newPage() {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] })
  await c.route(/^https?:/, (r) => r.abort())
  await c.routeWebSocket(/.*/, (ws) => { sockets.push(ws.url()); ws.close() })
  const p = await c.newPage()
  const closePage = p.close.bind(p)
  p.close = async () => { await closePage(); await c.close() }
  return p
}
/** A recovery banner on screen (the "too large to back up" notice is not one). */
const banner = (p) => p.evaluate(() => !!document.querySelector('.t-recover:not(.t-recover-off)'))
let boots = 0, banners = 0

/**
 * The seed document as a FILE: the shell with the seed spliced into its
 * #bento-doc block, exactly as a saved document carries it. Loading it with
 * `loadDoc` instead would leave the sample document one ⌘Z behind every run,
 * and the fuzz's undo would walk into it.
 */
const tmp = mkdtempSync(join(tmpdir(), 'bento-type-fuzz-'))
async function seedFile(seed = seedDoc(), name = 'seed') {
  const p = await newPage()
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.editor && window.bento?.doc)
  const doc = await p.evaluate((d) => {
    const doc = JSON.parse(JSON.stringify(window.bento.doc))
    delete doc.collab                          // dormant: a seed never joins a relay
    return Object.assign(doc, d)
  }, seed)
  await p.close()
  const html = readFileSync(SHELL.startsWith('file:') ? fileURLToPath(SHELL) : SHELL, 'utf8')
  const block = '<script type="application/bento+json" id="bento-doc"></script>'
  if (!html.includes(block)) throw new Error('the shell has no empty #bento-doc block to seed')
  const json = JSON.stringify(doc).replace(/</g, '\\u003c')
  const file = join(tmp, `${name}.bento.html`)
  writeFileSync(file, html.replace(block, () => block.replace('></', `>${json}</`)))
  return pathToFileURL(file).href
}
let SEEDED

/** A booted page holding the seed document, with no undo history behind it. */
async function boot(url = SEEDED) {
  const p = await newPage()
  boots++
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url)
  await p.waitForFunction(() => window.bento?.editor && window.bento?.doc)
  const title = await p.evaluate(() => window.bento.doc.title)
  if (title !== 'Fuzz') throw new Error(`the seed document did not load (title ${JSON.stringify(title)})`)
  await p.evaluate(install)
  if (url !== SEEDED) return { p, errors }
  // the seed's marks must survive parseDoc and show, or every formatting check is vacuous
  const looks = await p.evaluate(() => window.__fz.picture().blocks.filter(([id]) => id === 'p1' || id === 'p2').map((b) => b[1]))
  if (!/⟨.*I.*U.*⟩/.test(looks[0] ?? '') || !/⟨0B /.test(looks[1] ?? '')) {
    throw new Error(`the seed document's formatting did not render: ${JSON.stringify(looks)}`)
  }
  return { p, errors }
}

/**
 * Run an op list from a fresh boot. Stops at the first divergence (the state
 * after it is already corrupt) and says where.
 */
const tally = { steps: 0, edits: 0 }    // fuzz steps run, and how many changed the document
async function run(ops, { log = false, count = false } = {}) {
  const { p, errors } = await boot()
  try {
    const first = await compare(p)
    if (first) return { step: -1, what: 'seed document', diffs: first }
    for (let i = 0; i < ops.length; i++) {
      const { what, intent } = await apply(p, ops[i])
      await frame(p)
      if (log) console.log(`        ${i}: ${what}`)
      if (process.env.FUZZ_DUMP) console.log('          ' + JSON.stringify(await p.evaluate(() => ({
        model: window.bento.doc.body.map((b) => [b.id, b.kind, b.text]),
        dom: [...document.querySelectorAll('#paper [data-id]')].map((e) => [e.dataset.id, e.tagName, e.textContent]),
        undo: window.bento.store.undoDepth }))))
      const diffs = await compare(p)
      if (errors.length) return { step: i, what, diffs: [`page error: ${errors.join(' | ')}`] }
      if (diffs) return { step: i, what, diffs }
      const wrong = intent && await intent()
      if (wrong) return { step: i, what, diffs: [`intent: ${wrong}`] }
      if (count) {
        tally.steps++
        if (await p.evaluate(() => window.__fz.changed())) tally.edits++
      }
    }
    return null
  } finally {
    if (await banner(p).catch(() => false)) banners++
    await p.close()
  }
}

/** Drop ops one at a time while the run still diverges; at most `budget` runs. */
async function shrink(ops, budget = 30) {
  let cur = ops
  for (let i = cur.length - 2; i >= 0 && budget > 0; i--, budget--) {
    const trial = cur.filter((_, k) => k !== i)
    if (await run(trial)) cur = trial
  }
  return cur
}

/**
 * Print a failure, shrunk. Shrinking replays the run up to 30 times, so only
 * the first failure in a pass is shrunk: a regression that breaks every seed
 * must still finish inside the CI job's timeout. The rest print their step and
 * a full-prefix replay.
 */
let shrunk = false
async function report(label, ops, fail, { always = false } = {}) {
  console.log(`        ${label}: step ${fail.step} (${fail.what})`)
  for (const d of fail.diffs) console.log(`          ${d}`)
  if (shrunk && !always) {
    console.log(`        replay: FUZZ_REPLAY='${JSON.stringify(ops.slice(0, fail.step + 1))}'`)
    return
  }
  shrunk = true
  const min = await shrink(ops.slice(0, fail.step + 1))
  const again = await run(min)
  console.log(`        minimal (${min.length} op${min.length === 1 ? '' : 's'}): FUZZ_REPLAY='${JSON.stringify(min)}'`)
  if (again) for (const d of again.diffs.slice(0, 2)) console.log(`          ${d}`)
}

// ───────────────────────────────────────────────── paste shapes (A3, A7)
//
// What a paste puts in the document, and what a copy carries out. A paste is
// a model edit (type/src/editor.ts #insertTransfer) reading the clipboard
// through an allowlist (type/src/paste.ts); the fuzz above holds 'pastesp'
// and 'pasteN' (plain text at a caret), these rows hold the shapes:
//   - clipboards shaped like Word (Windows and Mac), Google Docs and a web
//     page land as the right blocks (kinds, list levels, tables) with the
//     right marks and links. Each fixture is delivered as a paste event
//     carrying the flavours that application writes, raw, so nothing between
//     here and the parser rewrites it;
//   - the sanitizer: scripts, event handlers, styles, javascript:/data: links,
//     frames, SVG, templates and form controls contribute nothing (no script
//     runs, no request leaves, none of their text or attributes lands in the
//     document); type's own fragment is re-validated, not trusted;
//   - plain text: lines become paragraphs, a single line goes in inline with
//     the spaces around the caret kept, a list continues as a list, a heading,
//     a cell or a tracked document takes text inline (tracked: recorded as an
//     insertion);
//   - one ⌘Z undoes a whole paste; the caret lands after what was pasted;
//     comment threads and footnotes after the caret travel with their words;
//   - the REAL clipboard: multi-paragraph HTML written to the system clipboard
//     and pasted with the shortcut lands as blocks with marks; ⌘C from the
//     paper writes text/plain and text/html, ⌘X cuts through the model, and
//     copy → paste inside type is lossless (kinds, levels, marks, table cells).
// PASTE_ONLY=1 runs just these rows.

const CLIP = 'application/x-bento-type'
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// ─────────────────────────────────────────────────────────── fixtures

/** Word for Windows, as Chrome hands it over: the full CF_HTML document. */
const WORD_WIN = `<html xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns:m="http://schemas.microsoft.com/office/2004/12/omml" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta http-equiv=Content-Type content="text/html; charset=utf-8"><meta name=ProgId content=Word.Document>
<meta name=Generator content="Microsoft Word 15"><meta name=Originator content="Microsoft Word 15">
<link rel=File-List href="file:///C:/Users/x/AppData/Local/Temp/msohtmlclip1/01/clip_filelist.xml">
<!--[if gte mso 9]><xml><o:OfficeDocumentSettings><o:AllowPNG/></o:OfficeDocumentSettings></xml><![endif]-->
<style>
<!--
 /* Style Definitions */
 p.MsoNormal, li.MsoNormal, div.MsoNormal {margin:0in; font-size:11.0pt; font-family:"Calibri",sans-serif;}
@list l0:level1 {mso-level-number-format:bullet; mso-level-text:\\F0B7;}
-->
</style>
</head>
<body lang=EN-US style='tab-interval:.5in;word-wrap:break-word'>
<!--StartFragment-->
<h1>Terms of supply<o:p></o:p></h1>

<p class=MsoNormal>The supplier will <b>deliver</b> the <i>work</i> by the
<u>end</u> of the month.<o:p></o:p></p>

<p class=MsoNormal><o:p>&nbsp;</o:p></p>

<p class=MsoListParagraphCxSpFirst style='text-indent:-.25in;mso-list:l0 level1 lfo1'><![if !supportLists]><span
style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
</span></span></span><![endif]>First point<o:p></o:p></p>

<p class=MsoListParagraphCxSpMiddle style='margin-left:1.0in;mso-add-space:auto;text-indent:-.25in;mso-list:l0 level2 lfo1'><![if !supportLists]><span
style='font-family:"Courier New"'><span style='mso-list:Ignore'>o<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;
</span></span></span><![endif]>Nested point<o:p></o:p></p>

<p class=MsoListParagraphCxSpLast style='text-indent:-.25in;mso-list:l1 level1 lfo2'><![if !supportLists]><span><span
style='mso-list:Ignore'>1.<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
</span></span></span><![endif]>Numbered point<o:p></o:p></p>

<p class=MsoNormal>See <a href="https://example.com/terms">the terms</a> and <a href="javascript:alert(1)">this</a>.<o:p></o:p></p>
<!--EndFragment-->
</body>
</html>`
const WORD_WIN_WANT = [
  ['h1', 'Terms of supply'],
  ['para', 'The supplier will deliver the work by the end of the month.', 'b:deliver | i:work | u:end'],
  ['ul', 'First point'],
  ['ul', 'Nested point', '', 1],
  ['ol', 'Numbered point'],
  ['para', 'See the terms and this.', 'link:the terms=https://example.com/terms'],
]

/** Word for Mac: comment-form conditionals, a title, a lettered list, a table, hidden text. */
const WORD_MAC = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta name=Generator content="Microsoft Word 16"><style>@list l0:level1 {mso-level-number-format:alpha-lower;}</style></head>
<body lang=EN-GB style='tab-interval:36.0pt;word-wrap:break-word'>
<!--StartFragment-->
<p class=MsoTitle>Quarterly report<o:p></o:p></p>
<h2>Summary<o:p></o:p></h2>
<p class=MsoNormal><span style='font-weight:normal'>Revenue</span> <b><span lang=EN-US>rose</span></b> <s>sharply</s> by 4%.<o:p></o:p></p>
<p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><!--[if !supportLists]--><span
style='mso-fareast-font-family:Calibri'><span style='mso-list:Ignore'>a)<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
</span></span></span><!--[endif]-->Alpha<o:p></o:p></p>
<p class=MsoListParagraphCxSpLast style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><!--[if !supportLists]--><span><span
style='mso-list:Ignore'>b)<span style='font:7.0pt "Times New Roman"'>&nbsp; </span></span></span><!--[endif]-->Beta<o:p></o:p></p>
<table class=MsoTableGrid border=1 cellspacing=0 cellpadding=0 style='border-collapse:collapse;border:none;mso-yfti-tbllook:1184'>
 <tr style='mso-yfti-irow:0;mso-yfti-firstrow:yes'>
  <td width=301 valign=top style='width:150.5pt;border:solid windowtext 1.0pt;padding:0cm 5.4pt 0cm 5.4pt'><p class=MsoNormal><b>Region<o:p></o:p></b></p></td>
  <td width=301 valign=top style='width:150.5pt;border:solid windowtext 1.0pt'><p class=MsoNormal><b>Total<o:p></o:p></b></p></td>
 </tr>
 <tr style='mso-yfti-irow:1;mso-yfti-lastrow:yes'>
  <td width=301 valign=top><p class=MsoNormal>North<o:p></o:p></p></td>
  <td width=301 valign=top><p class=MsoNormal>12<o:p></o:p></p></td>
 </tr>
</table>
<p class=MsoNormal><span style='display:none;mso-hide:all'>hidden text </span>End.<o:p></o:p></p>
<!--EndFragment-->
</body></html>`
const WORD_MAC_WANT = [
  ['h1', 'Quarterly report'],
  ['h2', 'Summary'],
  ['para', 'Revenue rose sharply by 4%.', 'b:rose | s:sharply'],
  ['ol', 'Alpha'],
  ['ol', 'Beta'],
  ['cell', 'Region', 'b:Region', 0, 'T1/2'],
  ['cell', 'Total', 'b:Total', 0, 'T1/2'],
  ['cell', 'North', '', 0, 'T1/2'],
  ['cell', '12', '', 0, 'T1/2'],
  ['para', 'End.'],
]

/** Google Docs: the docs-internal-guid <b> wrapper (NOT bold), styled spans, aria-level lists. */
const S = 'font-size:11pt;font-family:Arial,sans-serif;color:#000000;background-color:transparent;font-variant:normal;vertical-align:baseline;white-space:pre;white-space:pre-wrap;'
const GDOCS = `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1a2b3c4d-7fff-1234-abcd-0123456789ab"><h1 dir="ltr" style="line-height:1.38;margin-top:20pt;margin-bottom:6pt;"><span style="font-size:20pt;font-family:Arial,sans-serif;color:#000000;font-weight:400;font-style:normal;text-decoration:none;">Project plan</span></h1><p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;"><span style="${S}font-weight:400;font-style:normal;text-decoration:none;">Plain then </span><span style="${S}font-weight:700;font-style:normal;text-decoration:none;">bold</span><span style="${S}font-weight:400;font-style:italic;text-decoration:none;">, italic</span><span style="${S}font-weight:400;font-style:normal;text-decoration:underline;-webkit-text-decoration-skip:none;text-decoration-skip-ink:none;"> and underlined</span><span style="${S}font-weight:400;font-style:normal;text-decoration:line-through;"> struck</span><span style="${S}font-weight:400;"> with </span><a href="https://www.example.org/x" style="text-decoration:none;"><span style="${S}font-weight:400;color:#1155cc;text-decoration:underline;-webkit-text-decoration-skip:none;">a link</span></a><span style="${S}font-weight:400;">.</span></p><br><ul style="margin-top:0;margin-bottom:0;padding-inline-start:48px;"><li dir="ltr" style="list-style-type:disc;font-size:11pt;" aria-level="1"><p dir="ltr" style="line-height:1.38;" role="presentation"><span style="${S}font-weight:400;">Top item</span></p></li><ul style="margin-top:0;margin-bottom:0;"><li dir="ltr" style="list-style-type:circle;" aria-level="2"><p dir="ltr" role="presentation"><span style="${S}font-weight:400;">Inner item</span></p></li></ul></ul><ol style="margin-top:0;margin-bottom:0;"><li dir="ltr" style="list-style-type:decimal;" aria-level="1"><p dir="ltr" role="presentation"><span style="${S}font-weight:400;">Step one</span></p></li></ol><div dir="ltr" style="margin-left:0pt;" align="left"><table style="border:none;border-collapse:collapse;"><colgroup><col width="100"><col width="100"></colgroup><tbody><tr style="height:0pt"><td style="border-left:solid #000000 1pt;"><p dir="ltr"><span style="${S}font-weight:400;">A1</span></p></td><td><p dir="ltr"><span style="${S}font-weight:700;">B1</span></p></td></tr><tr><td><p dir="ltr"><span style="${S}font-weight:400;">A2</span></p></td><td><br></td></tr></tbody></table></div></b><br class="Apple-interchange-newline">`
const GDOCS_WANT = [
  ['h1', 'Project plan'],
  ['para', 'Plain then bold, italic and underlined struck with a link.', 'b:bold | i:, italic | link:a link=https://www.example.org/x | s: struck | u: and underlined'],
  ['ul', 'Top item'],
  ['ul', 'Inner item', '', 1],
  ['ol', 'Step one'],
  ['cell', 'A1', '', 0, 'T1/2'],
  ['cell', 'B1', 'b:B1', 0, 'T1/2'],
  ['cell', 'A2', '', 0, 'T1/2'],
  ['cell', '', '', 0, 'T1/2'],
  ['para', ''],                 // a table at the end leaves somewhere to type after it
]

/** A web page: the sanitizer's rows. Every attack here must contribute nothing but its text. */
const WEB = `<html><head><style>body{color:red}</style><script>window.__pwned='script'</script><base href="https://evil.example/"></head>
<body onload="window.__pwned='onload'"><div class="article" style="background:url(https://evil.example/bg.png)">
<h4>Small heading</h4>
<p onclick="window.__pwned='onclick'" style="color:red">Text with <strong>strong</strong>, <em>em</em> and <a href="javascript:window.__pwned='href'">bad</a> <a href="  JaVa&#x09;script:alert(1)">tab</a> <a href="data:text/html,x">data</a> <a href="/relative">rel</a> <a href="mailto:a@b.example">mail</a> links.<img src="https://evil.example/i.png" onerror="window.__pwned='img'">After image.</p>
<blockquote><p>Quoted words</p></blockquote>
<pre>line one
line two</pre>
<table><tr><td>Layout only</td></tr></table>
<iframe src="https://evil.example/frame"></iframe><svg><text>svgtext</text><script>window.__pwned='svg'</script></svg><template><p>templtext</p></template><noscript>nostext</noscript><select><option>opttext</option></select><textarea>areatext</textarea><style>p{x:1}</style>
<p>Line<br>break</p>
<math><mi>mathtext</mi></math><object data="https://evil.example/o"></object>
</div></body></html>`
const WEB_WANT = [
  ['h3', 'Small heading'],
  ['para', 'Text with strong, em and bad tab data rel mail links.After image.', 'b:strong | i:em | link:mail=mailto:a@b.example'],
  ['quote', 'Quoted words'],
  ['para', 'line one'],
  ['para', 'line two'],
  ['para', 'Layout only'],
  ['para', 'Line'],
  ['para', 'break'],
]
const WEB_BANNED = ['javascript', 'evil.example', 'onclick', 'onerror', 'onload', 'color:red', '__pwned', 'svgtext', 'templtext',
  'nostext', 'opttext', 'areatext', 'mathtext', 'data:text', '<', 'relative']

/** type's own fragment, hostile: every field it carries is re-checked. */
const HOSTILE_CLIP = JSON.stringify({ format: 'bento/type-clip', v: 1, body: [
  { id: 'stolen-id', kind: 'para', text: 'clip text', notes: [{ id: 'n1', at: 2 }], refs: [{ to: 'x', at: 1 }], fields: [{ at: 0, name: 'page' }],
    marks: [{ t: 'link', from: 0, to: 4, href: 'javascript:alert(1)' }, { t: 'del', from: 5, to: 9, by: 'X' },
            { t: 'font', from: 0, to: 4, family: 'x;background:url(https://evil.example/f)' }, { t: 'b', from: 5, to: 9 },
            { t: 'constructor', from: 0, to: 2 }, { t: 'link', from: 5, to: 9, href: 'https://ok.example/' }],
    onclick: 'x', styleId: 'bad"id' },
  { kind: 'image', image: { src: 'javascript:alert(1)', alt: 'alt words' } },
  { kind: 'embed', text: 'embedded', embed: { doc: { collab: { ownerPriv: 'secret' } } } },
  { kind: 'h2', text: 'clip heading', level: 3 },
  { kind: 'ul', text: 'deep', level: 40 },
] })
const HOSTILE_WANT = [
  ['para', 'clip text', 'b:text | link:text=https://ok.example/'],
  ['para', 'alt words'],
  ['h2', 'clip heading'],
  ['ul', 'deep', '', 5],
]


const pasteRequests = []

async function pasteBoot() {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] })
  await c.route(/^https?:/, (r) => { pasteRequests.push(r.request().url()); return r.abort() })
  await c.routeWebSocket(/.*/, (ws) => { pasteRequests.push(ws.url()); ws.close() })
  const p = await c.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(SHELL)
  await p.waitForFunction(() => window.bento?.editor && window.bento?.doc)
  await p.evaluate(() => {
    const paper = document.getElementById('paper')
    const atom = (n) => n.nodeType === 1 && n.getAttribute('contenteditable') === 'false'
    const point = (id, at) => {
      const el = paper.querySelector(`[data-id="${CSS.escape(id)}"]`)
      if (!el) return null
      let count = 0, last = null
      const walk = (n) => {
        if (n.nodeType === 3) {
          const len = n.nodeValue.length
          if (count + len >= at) return { node: n, offset: at - count }
          count += len; last = { node: n, offset: len }; return null
        }
        if (atom(n)) return null
        for (const c of n.childNodes) { const q = walk(c); if (q) return q }
        return null
      }
      for (const c of el.childNodes) { const q = walk(c); if (q) return q }
      return last ?? { node: el, offset: 0 }
    }
    window.__pt = {
      load(body, extra = {}) {
        const doc = JSON.parse(JSON.stringify(window.bento.doc))
        delete doc.collab
        Object.assign(doc, { comments: undefined, footnotes: {}, track: undefined }, extra, { body })
        window.bento.loadDoc(JSON.stringify(doc))
      },
      select(a, b) {
        const p = point(a[0], a[1]), q = b ? point(b[0], b[1]) : p
        paper.focus()
        const r = document.createRange()
        r.setStart(p.node, p.offset); r.setEnd(q.node, q.offset)
        const s = getSelection(); s.removeAllRanges(); s.addRange(r)
      },
      /** a paste event carrying exactly these flavours, as an application wrote them */
      paste(flavours) {
        const dt = new DataTransfer()
        for (const [k, v] of Object.entries(flavours)) dt.setData(k, v)
        const target = getSelection().anchorNode?.parentElement ?? paper
        const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
        target.dispatchEvent(e)
        return e.defaultPrevented
      },
      /** a drop: the input event a browser sends, aimed at (id, at), whatever the selection */
      drop(flavours, id, at) {
        const dt = new DataTransfer()
        for (const [k, v] of Object.entries(flavours)) dt.setData(k, v)
        const q = point(id, at)
        const range = new StaticRange({ startContainer: q.node, startOffset: q.offset, endContainer: q.node, endOffset: q.offset })
        const e = new InputEvent('beforeinput', { inputType: 'insertFromDrop', dataTransfer: dt, targetRanges: [range], bubbles: true, cancelable: true })
        paper.dispatchEvent(e)
        return e.defaultPrevented
      },
      /** blocks as [kind, text, marks, level, table] — table as T<n>/<cols>(h), numbered in order */
      shape(from = 0, to) {
        const tables = new Map()
        return window.bento.doc.body.slice(from, to).map((b) => {
          // a mark as the words it covers: b:bold, link:words=https://…
          const marks = (b.marks ?? []).map((m) => `${m.t}:${b.text.slice(m.from, m.to)}${m.href ? '=' + m.href : ''}`).sort().join(' | ')
          if (b.cell && !tables.has(b.cell.table)) tables.set(b.cell.table, tables.size + 1)
          const t = b.cell ? `T${tables.get(b.cell.table)}/${b.cell.cols}${b.cell.head ? 'h' : ''}` : ''
          const row = [b.kind, b.text, marks, b.level ?? 0, t]
          while (row.length > 2 && (row[row.length - 1] === '' || row[row.length - 1] === 0)) row.pop()
          return row
        })
      },
      ids: () => window.bento.doc.body.map((b) => b.id),
      caret: () => window.bento.editor.caret(),
      screen: () => [...paper.querySelectorAll('[data-id]')].map((e) => e.dataset.id),
    }
  })
  return { p, errors, close: () => c.close() }
}

const EMPTY = [{ id: 'e', kind: 'para', text: '' }]
/** Paste flavours into an empty document; the blocks it ends up with. */
async function pasteInto(p, flavours, body = EMPTY, at = ['e', 0]) {
  await p.evaluate(([b]) => window.__pt.load(b), [body])
  await p.evaluate(([a]) => window.__pt.select(a), [at])
  const prevented = await p.evaluate((f) => window.__pt.paste(f), flavours)
  return { prevented, shape: await p.evaluate(() => window.__pt.shape()) }
}


async function pasteShapes() {
  const { p, errors, close } = await pasteBoot()

  // ── fixtures shaped like the applications people paste from
  console.log('HTML clipboards')
  for (const [name, html, plain, want] of [
    ['Word for Windows', WORD_WIN, 'Terms of supply\nThe supplier…', WORD_WIN_WANT],
    ['Word for Mac', WORD_MAC, 'Quarterly report\nSummary…', WORD_MAC_WANT],
    ['Google Docs', GDOCS, 'Project plan\nPlain then…', GDOCS_WANT],
    ['a web page', WEB, 'Small heading…', WEB_WANT],
  ]) {
    const { prevented, shape } = await pasteInto(p, { 'text/html': html, 'text/plain': plain })
    ok(prevented && same(shape, want), `${name}: ${same(shape, want) ? `${want.length} blocks, kinds, levels, marks and links` : `got ${JSON.stringify(shape)}\n          want ${JSON.stringify(want)}`}`)
  }
  {
    // the Google Docs wrapper is <b style="font-weight:normal">: plain text in it is NOT bold
    const shape = (await pasteInto(p, { 'text/html': GDOCS })).shape
    const bolds = shape.flatMap((r) => String(r[2] ?? '').split(' | ').filter((m) => m.startsWith('b:')))
    ok(same(bolds, ['b:bold', 'b:B1']), `Google Docs: the docs-internal-guid <b> wrapper makes nothing bold; only the 700-weight runs are (${JSON.stringify(bolds)})`)
  }

  // ── the sanitizer
  console.log('sanitizer')
  {
    await pasteInto(p, { 'text/html': WEB })
    await p.waitForTimeout(300)
    const state = await p.evaluate(() => ({ pwned: window.__pwned ?? null, json: JSON.stringify(window.bento.doc.body), html: document.getElementById('paper').innerHTML }))
    // positive control: the page's own words did land, so the rows below looked at a real paste
    ok(state.json.includes('Quoted words') && state.json.includes('Small heading'), `positive control: the web page's text reached the document`)
    ok(state.pwned === null, `no script, handler or javascript: link from the pasted page ran (${state.pwned})`)
    const hits = WEB_BANNED.filter((w) => state.json.includes(w))
    ok(!hits.length, `nothing but text and allowed marks reached the document${hits.length ? `: ${hits.join(', ')}` : ''}`)
    const live = /\son\w+=|javascript:|<script|<iframe|<img|<svg|<object|<style/i.exec(state.html)
    ok(!live, `the paper carries no handler, script, frame, image, SVG, object or style from the paste${live ? `: ${live[0]}` : ''}`)
    ok(!pasteRequests.length, `no request left the page while pasting (${pasteRequests.length}${pasteRequests.length ? ': ' + pasteRequests.slice(0, 3).join(', ') : ''})`)
  }
  {
    const { shape } = await pasteInto(p, { [CLIP]: HOSTILE_CLIP, 'text/html': '<p>html fallback</p>' })
    ok(same(shape, HOSTILE_WANT), `type's own fragment is re-validated: bad links, tracked marks, unsafe fonts, unknown marks, atoms, embeds and bad levels dropped${same(shape, HOSTILE_WANT) ? '' : `: ${JSON.stringify(shape)}`}`)
    const json = await p.evaluate(() => JSON.stringify(window.bento.doc))
    ok(json.includes('clip heading'), 'positive control: the fragment\'s text reached the document')
    const leaked = ['stolen-id', 'javascript', 'evil.example', 'secret', 'onclick', 'bad"id', '"notes"', '"refs"', '"fields"'].filter((w) => json.includes(w))
    ok(!leaked.length, `nothing from the hostile fragment beyond its text, kinds and safe marks is in the document${leaked.length ? `: ${leaked.join(', ')}` : ''}`)
    const bad = await pasteInto(p, { [CLIP]: '{"format":"not-type","body":[{"kind":"h1","text":"no"}]}', 'text/html': '<p>html <b>fallback</b></p>' })
    ok(same(bad.shape, [['para', 'html fallback', 'b:fallback']]), `a fragment that is not type's falls back to the HTML (${JSON.stringify(bad.shape)})`)
  }

  // ── plain text
  console.log('plain text')
  const P1 = [{ id: 'a', kind: 'para', text: 'Alpha beta gamma', marks: [{ t: 'b', from: 0, to: 5 }] }]
  {
    const { shape } = await pasteInto(p, { 'text/plain': 'one\r\n\r\ntwo\nthree' }, P1, ['a', 6])
    const want = [['para', 'Alpha one', 'b:Alpha'], ['para', 'two'], ['para', 'threebeta gamma']]
    ok(same(shape, want), `lines become paragraphs, blank lines collapse, the caret's block splits around them (${JSON.stringify(shape)})`)
    const ids = await p.evaluate(() => window.__pt.ids())
    ok(ids[0] === 'a' && new Set(ids).size === 3, `the first block keeps its id, the new ones are fresh and unique (${ids.join(', ')})`)
    const c = await p.evaluate(() => window.__pt.caret())
    ok(c?.id === ids[2] && c.at === 5, `the caret lands after the pasted text (${JSON.stringify(c)})`)
    await p.keyboard.type('Z')
    const t = await p.evaluate(() => window.bento.doc.body[2]?.text)
    ok(t === 'threeZbeta gamma', `typing goes on right after the paste (${JSON.stringify(t)})`)
    await p.keyboard.press(`${MOD}+z`); await p.keyboard.press(`${MOD}+z`)
    const back = await p.evaluate(() => window.__pt.shape())
    ok(same(back, [['para', 'Alpha beta gamma', 'b:Alpha']]), `⌘Z undoes the typing, then the whole paste in ONE step (${JSON.stringify(back)})`)
  }
  {
    const { shape } = await pasteInto(p, { 'text/plain': 'pasted' }, P1, ['a', 5])
    ok(same(shape, [['para', 'Alphapasted beta gamma', 'b:Alpha']]), `one line right before a space keeps the space, and the bold that ends at the caret does not spread (${JSON.stringify(shape)})`)
    const scr = await p.evaluate(() => document.querySelector('#paper [data-id="a"]').textContent)
    ok(scr === 'Alphapasted beta gamma', `the screen shows the same (${JSON.stringify(scr)})`)
  }
  {
    const L = [{ id: 'l1', kind: 'ul', text: 'first', level: 1 }, { id: 'l2', kind: 'ul', text: 'last', level: 1 }]
    const { shape } = await pasteInto(p, { 'text/plain': 'x\ny\nz' }, L, ['l1', 5])
    ok(same(shape, [['ul', 'firstx', '', 1], ['ul', 'y', '', 1], ['ul', 'z', '', 1], ['ul', 'last', '', 1]]), `plain lines in a list item stay items at its level (${JSON.stringify(shape)})`)
  }
  {
    const H = [{ id: 'h', kind: 'h2', text: 'Head' }]
    const { shape } = await pasteInto(p, { 'text/html': '<p>one <b>two</b></p><ul><li>three</li></ul>' }, H, ['h', 4])
    ok(same(shape, [['h2', 'Headone two three', 'b:two']]), `into a heading: text only, inline, marks kept (${JSON.stringify(shape)})`)
  }
  {
    const T = [{ id: 'c1', kind: 'cell', text: 'cell', cell: { table: 't', cols: 2 } }, { id: 'c2', kind: 'cell', text: '', cell: { table: 't', cols: 2 } }]
    const { shape } = await pasteInto(p, { 'text/plain': 'a\nb' }, T, ['c1', 4])
    ok(same(shape, [['cell', 'cella b', '', 0, 'T1/2'], ['cell', '', '', 0, 'T1/2']]), `into a table cell: text only, inline, no new blocks (${JSON.stringify(shape)})`)
  }
  {
    // tracked: the pasted words are an insertion by the author, never untracked text
    await p.evaluate(() => window.__pt.load([{ id: 'a', kind: 'para', text: 'Alpha beta' }], { track: true }))
    await p.evaluate(() => window.__pt.select(['a', 6]))
    await p.evaluate(() => window.__pt.paste({ 'text/html': '<p>new <i>words</i></p><p>more</p>' }))
    const b = await p.evaluate(() => window.bento.doc.body)
    const ins = (b[0].marks ?? []).filter((m) => m.t === 'ins')
    ok(b.length === 1 && b[0].text === 'Alpha new words morebeta' && ins.length === 1 && ins[0].from === 6 && ins[0].to === 20 && !!ins[0].by,
      `a tracked document records the paste as one insertion, inline (${JSON.stringify(b.map((x) => [x.text, x.marks]))})`)
  }
  {
    // over a range across blocks: the range goes, the paste takes its place, one undo step
    const B = [{ id: 'a', kind: 'para', text: 'Alpha beta' }, { id: 'm', kind: 'para', text: 'Middle' }, { id: 'c', kind: 'para', text: 'Gamma delta' }]
    await p.evaluate(([b]) => window.__pt.load(b), [B])
    await p.evaluate(() => window.__pt.select(['a', 6], ['c', 6]))
    await p.evaluate(() => window.__pt.paste({ 'text/plain': 'X\nY' }))
    const shape = await p.evaluate(() => window.__pt.shape())
    ok(same(shape, [['para', 'Alpha X'], ['para', 'Ydelta']]), `paste over a cross-block range replaces it (${JSON.stringify(shape)})`)
    await p.keyboard.press(`${MOD}+z`)
    const back = await p.evaluate(() => window.__pt.shape())
    ok(same(back, B.map((x) => [x.kind, x.text])), `one ⌘Z puts the range back (${JSON.stringify(back)})`)
  }
  {
    // a footnote and a comment thread after the caret travel with their words
    const th = { id: 't1', block: 'a', from: 11, to: 16, quote: 'gamma', messages: [{ id: 'm', author: 'A', at: '2026-12-10T00:00:00Z', text: 'x' }] }
    await p.evaluate(([b, x]) => window.__pt.load(b, x), [[{ id: 'a', kind: 'para', text: 'Alpha beta gamma', notes: [{ id: 'n1', at: 16 }] }], { footnotes: { n1: 'note' } }])
    // loadDoc keeps the running document's threads (the Replace from JSON rule), so the thread goes in as an edit
    await p.evaluate((t) => { window.bento.store.commit((d) => { d.comments = { t1: t } }); window.bento.editor.render() }, th)
    await p.evaluate(() => window.__pt.select(['a', 6]))
    await p.evaluate(() => window.__pt.paste({ 'text/plain': 'one\ntwo' }))
    const st = await p.evaluate(() => ({ body: window.bento.doc.body.map((b) => [b.id, b.text, b.notes]), th: window.bento.doc.comments?.t1 }))
    const tail = st.body[1]
    ok(st.body.length === 2 && tail[1] === 'twobeta gamma' && tail[2]?.[0]?.at === 13 && st.th?.block === tail[0] && st.th.from === 8 && st.th.to === 13 && !st.th.orphan,
      `the footnote and the thread after the caret move to the new block with their words (${JSON.stringify(st)})`)
  }
  {
    // a pasted table into an empty paragraph takes its place; there is a paragraph after it to type in
    const { shape } = await pasteInto(p, { 'text/html': '<table><tr><th>H1</th><th>H2</th></tr><tr><td>a</td><td>b</td></tr></table>' })
    ok(same(shape, [['cell', 'H1', '', 0, 'T1/2h'], ['cell', 'H2', '', 0, 'T1/2h'], ['cell', 'a', '', 0, 'T1/2'], ['cell', 'b', '', 0, 'T1/2'], ['para', '']]),
      `a pasted table is a real table, header row kept, with a paragraph after it (${JSON.stringify(shape)})`)
  }
  {
    // what a review of this found (2026-12-25)
    const row = async (what, data, want) => { const { shape } = await pasteInto(p, data); ok(same(shape.map((x) => x.slice(0, 2).concat(x[4] ?? [])), want), `${what} (${JSON.stringify(shape).slice(0, 300)})`) }
    await row('a cell over two rows leaves the place under it empty', { 'text/html': '<table><tr><th>Region</th><th>City</th></tr><tr><td rowspan="2">North</td><td>Oslo</td></tr><tr><td>Bergen</td></tr></table>' },
      [['cell', 'Region', 'T1/2h'], ['cell', 'City', 'T1/2h'], ['cell', 'North', 'T1/2'], ['cell', 'Oslo', 'T1/2'], ['cell', '', 'T1/2'], ['cell', 'Bergen', 'T1/2'], ['para', '']])
    await row('code keeps its indentation', { 'text/html': '<pre>if x:\n    return 1</pre>' }, [['para', 'if x:'], ['para', '    return 1']])
    await row('and from an editor that styles its lines', { 'text/html': '<div style="white-space: pre;"><div><span>if x:</span></div><div><span>    </span><span>return 1</span></div></div>' }, [['para', 'if x:'], ['para', '    return 1']])
    await row('part of a line keeps the space at its end', { 'text/html': '<meta charset="utf-8"><span>big </span>' }, [['para', 'big ']])
    await row('a no-break space inside a number stays one', { 'text/html': '<p>10&nbsp;000 is&nbsp; much</p>' }, [['para', '10\u00a0000 is much']])
    const clip = (body) => ({ 'application/x-bento-type': JSON.stringify({ format: 'bento/type-clip', v: 1, body }), 'text/plain': 'plain words' })
    const c = (text, table, cols) => ({ kind: 'cell', text, cell: { table, cols } })
    await row('a damaged fragment still makes whole tables', clip([c('1', 't', 3), c('2', 't', 2), c('3', 't', 3), c('4', 't', 3), { kind: 'para', text: 'x' }, c('5', 't', 2)]),
      [['cell', '1', 'T1/3'], ['cell', '2', 'T1/3'], ['cell', '3', 'T1/3'], ['cell', '4', 'T1/3'], ['cell', '', 'T1/3'], ['cell', '', 'T1/3'], ['para', 'x'], ['cell', '5', 'T2/2'], ['cell', '', 'T2/2'], ['para', '']])
    await row('one that cannot be read leaves the plain text', clip([{ kind: 'para', text: 'bad', marks: [{ t: 'link', from: 0, to: 3, href: {} }] }]), [['para', 'plain words']])
    const many = Array.from({ length: 12000 }, (_, i) => ({ kind: 'para', text: `n${i}` }))
    const { shape } = await pasteInto(p, clip(many))
    ok(shape.length === 12000 && shape[11999][1] === 'n11999', `12,000 paragraphs all arrive (${shape.length}, ending ${JSON.stringify(shape.at(-1))})`)
  }
  {
    // a drop lands where it was dropped, not where the selection was
    await p.evaluate(([b]) => window.__pt.load(b), [[{ id: 'a', kind: 'para', text: 'Alpha beta' }, { id: 'b', kind: 'para', text: 'Gamma' }]])
    await p.evaluate(() => window.__pt.select(['b', 2]))
    const prevented = await p.evaluate(() => window.__pt.drop({ 'text/html': '<p>one <i>two</i></p><p>three</p>' }, 'a', 6))
    const shape = await p.evaluate(() => window.__pt.shape())
    ok(prevented && same(shape, [['para', 'Alpha one two', 'i:two'], ['para', 'threebeta'], ['para', 'Gamma']]), `a drop goes into the model at the drop point (${JSON.stringify(shape)})`)
  }
  {
    const scr = await p.evaluate(() => window.__pt.screen())
    const ids = await p.evaluate(() => window.__pt.ids())
    ok(same(scr, ids), `the paper shows exactly the model's blocks after a paste (${scr.length} on screen, ${ids.length} in the model)`)
  }

  // ── the real clipboard
  console.log('the system clipboard')
  {
    await p.evaluate(([b]) => window.__pt.load(b), [[{ id: 'a', kind: 'para', text: 'Start end' }]])
    await p.evaluate(() => window.__pt.select(['a', 6]))
    const wrote = await p.evaluate(() => navigator.clipboard.write([new ClipboardItem({
      'text/html': new Blob(['<h2>Pasted title</h2><p>Some <b>bold</b> and <a href="https://example.net/">linked</a> words</p><ol><li>one</li><li>two</li></ol>'], { type: 'text/html' }),
      'text/plain': new Blob(['Pasted title\nSome bold and linked words\none\ntwo'], { type: 'text/plain' }),
    })]).then(() => true, (e) => String(e)))
    await p.keyboard.press(`${MOD}+v`)
    await p.waitForTimeout(100)
    const shape = await p.evaluate(() => window.__pt.shape())
    const want = [['para', 'Start Pasted title'], ['para', 'Some bold and linked words', 'b:bold | link:linked=https://example.net/'], ['ol', 'one'], ['ol', 'twoend']]
    ok(wrote === true && same(shape, want), `a real ⌘V of multi-paragraph HTML lands as blocks with marks (${wrote === true ? JSON.stringify(shape) : wrote})`)
  }
  {
    const SRC = [
      { id: 's1', kind: 'h2', text: 'Heading two' },
      { id: 's2', kind: 'para', text: 'Bold italic link', marks: [{ t: 'b', from: 0, to: 4 }, { t: 'i', from: 5, to: 11 }, { t: 'link', from: 12, to: 16, href: 'https://example.com/' }] },
      { id: 's3', kind: 'ul', text: 'Item', level: 0 },
      { id: 's4', kind: 'ul', text: 'Sub item', level: 1 },
      { id: 's5', kind: 'cell', text: 'c1', cell: { table: 'tt', cols: 2, head: true } },
      { id: 's6', kind: 'cell', text: 'c2', cell: { table: 'tt', cols: 2, head: true } },
      { id: 's7', kind: 'quote', text: 'Said so', marks: [{ t: 'u', from: 0, to: 4 }] },
      { id: 'dst', kind: 'para', text: '' },
    ]
    await p.evaluate(([b]) => window.__pt.load(b), [SRC])
    await p.evaluate(() => window.__pt.select(['s1', 0], ['s7', 7]))
    await p.keyboard.press(`${MOD}+c`)
    const flavours = await p.evaluate(async () => {
      const items = await navigator.clipboard.read()
      const out = {}
      for (const t of items[0].types) out[t] = await (await items[0].getType(t)).text()
      return out
    }).catch((e) => ({ error: String(e) }))
    ok(flavours['text/plain'] === 'Heading two\nBold italic link\nItem\nSub item\nc1\tc2\nSaid so', `⌘C writes text/plain: one line per block, a table row tab-separated (${JSON.stringify(flavours['text/plain'] ?? flavours)})`)
    const html = flavours['text/html'] ?? ''
    ok(/<h2>Heading two<\/h2>/.test(html) && /<strong>Bold<\/strong>/.test(html) && /<a href="https:\/\/example.com\/">link<\/a>/.test(html)
      && /<ul><li>Item<ul><li>Sub item<\/li><\/ul><\/li><\/ul>/.test(html) && /<th>c1<\/th>/.test(html) && /<blockquote>/.test(html),
      `⌘C writes semantic text/html: heading, marks, link, nested list, table, quote (${html.slice(0, 160)}…)`)
    const before = await p.evaluate(() => window.__pt.shape(0, 7))
    await p.evaluate(() => window.__pt.select(['dst', 0]))
    await p.keyboard.press(`${MOD}+v`)
    await p.waitForTimeout(100)
    const after = await p.evaluate(() => window.__pt.shape())
    const pasted = after.slice(7)
    const want = before.map((r) => r.map((x) => (x === 'T1/2h' ? 'T2/2h' : x)))
    ok(same(pasted.slice(0, 7), want), `copy → paste inside type is lossless: kinds, levels, marks, links, table cells (${same(pasted.slice(0, 7), want) ? '7 blocks' : JSON.stringify(pasted)})`)
    const ids = await p.evaluate(() => window.__pt.ids())
    ok(new Set(ids).size === ids.length, `every pasted block has a fresh id (${ids.length} blocks, ${new Set(ids).size} ids)`)
    // cut takes the selection out through the model, and the clipboard holds it
    await p.evaluate(() => window.__pt.select(['s2', 5], ['s3', 2]))
    await p.keyboard.press(`${MOD}+x`)
    const cut = await p.evaluate(() => window.__pt.shape(0, 3))
    const plain = await p.evaluate(() => navigator.clipboard.readText())
    ok(same(cut, [['h2', 'Heading two'], ['para', 'Bold em', 'b:Bold'], ['ul', 'Sub item', '', 1]]) && plain === 'italic link\nIt',
      `⌘X removes the selection as one model edit and puts it on the clipboard (${JSON.stringify(cut)} / ${JSON.stringify(plain)})`)
  }
  ok(!errors.length, `no page error (${errors.length ? errors.join(' | ') : 'none'})`)
  await close()
}

// ─────────────────────────────────────────────────────────── the runs

try {
  SEEDED = await seedFile()
  // The clipboard path is part of what is tested; say so if it is not there.
  {
    const { p } = await boot()
    const clip = await p.evaluate(() => navigator.clipboard.writeText('probe').then(() => true, (e) => String(e)))
    ok(clip === true, `the system clipboard is writable for real paste (${clip})`)
    await p.close()
  }
  // Isolation. An edit, then longer than the autosave debounce, so a recovery
  // snapshot is written; then two boots of the same file. In the SAME context
  // the snapshot is offered (positive control: it was written, and the banner
  // check sees it); in a fresh context, as every run gets, it is not.
  {
    const { p } = await boot()
    await p.evaluate(() => window.__fz.select(['p1', 0]))
    await p.keyboard.type('zq'); await frame(p)
    await p.waitForTimeout(3500)
    await p.goto(SEEDED)                                   // the same context: its IndexedDB holds the snapshot
    await p.waitForFunction(() => window.bento?.editor && window.bento?.doc)
    const same = await p.waitForSelector('.t-recover:not(.t-recover-off)', { timeout: 5000 }).then(() => true, () => false)
    await p.close()
    ok(same, `positive control: in the same context, a boot after an edit offers the recovery snapshot (${same ? 'banner shown' : 'no banner'})`)
    const { p: q } = await boot()
    await q.waitForTimeout(500)
    const leaked = await banner(q)
    await q.close()
    ok(!leaked, `no recovery banner at boot: a run's snapshot never reaches the next run (${leaked ? 'a banner showed' : 'none, 500 ms after boot'})`)
  }
  // positive control for the socket row at the end: a page's socket is recorded (and refused)
  {
    const { p } = await boot()
    await p.evaluate(() => { try { new WebSocket('ws://127.0.0.1:9/bento-fuzz-probe') } catch {} })
    for (let i = 0; i < 50 && !sockets.includes('ws://127.0.0.1:9/bento-fuzz-probe'); i++) await p.waitForTimeout(100)
    await p.close()
    ok(sockets.includes('ws://127.0.0.1:9/bento-fuzz-probe'), 'positive control: a socket a page opens is recorded and refused')
  }

  if (process.env.PASTE_ONLY) {
    await pasteShapes()
  } else if (process.env.FUZZ_REPLAY) {
    const ops = JSON.parse(process.env.FUZZ_REPLAY)
    console.log(`replay of ${ops.length} op(s):`)
    const fail = await run(ops, { log: true })
    if (fail) for (const d of fail.diffs) console.log(`          ${d}`)
    ok(!fail, fail ? `the replay diverges at step ${fail.step} (${fail.what})` : 'the replay keeps screen and model equal')
  } else if (process.env.FUZZ_OPS) {
    const classes = process.env.FUZZ_OPS.split(',').map((s) => s.trim()).filter(Boolean)
    for (const c of classes) if (!HOLDS.includes(c) && !(c in BROKEN)) throw new Error(`unknown op class ${c}`)
    console.log(`fuzz over ${classes.join(', ')}: ${SEEDS} seeds × ${STEPS} steps from seed ${SEED0}`)
    for (let s = SEED0; s < SEED0 + SEEDS; s++) {
      const ops = genOps(s, STEPS, classes)
      const fail = await run(ops)
      if (fail) await report(`seed ${s}`, ops, fail)
      ok(!fail, `seed ${s}: screen == model, every intent met, over ${STEPS} steps`)
    }
  } else {
    // 1. HOLDS: everything the editor already handles, mixed, must be clean.
    console.log(`HOLDS fuzz (${HOLDS.join(', ')}): ${SEEDS} seeds × ${STEPS} steps from seed ${SEED0}`)
    for (let s = SEED0; s < SEED0 + SEEDS; s++) {
      const ops = genOps(s, STEPS, HOLDS)
      const fail = await run(ops, { count: true })
      if (fail) await report(`seed ${s}`, ops, fail)
      ok(!fail, `seed ${s}: screen == model, every intent met, over ${STEPS} steps`)
    }

    // The fuzz is only evidence if its steps edited something. Most do; undo
    // with nothing to undo, or bold toggled twice, legitimately do not.
    ok(tally.steps > 0 && tally.edits >= tally.steps / 2,
      `the HOLDS steps ran and edited the document (${tally.edits} of ${tally.steps} steps changed it)`)

    // Select All over a document that starts or ends with a table: Chrome puts
    // that end of the selection on the paper itself, between blocks, which no
    // fuzz step reaches. The cells stay, emptied (a range never fuses a cell
    // into a paragraph); the typed word lands in the first text block.
    const cell = (id, head) => ({ id, kind: 'cell', text: `cell ${id}`, cell: { table: 't1', cols: 2, ...(head ? { head: true } : {}) } })
    for (const [name, body, want] of [
      ['table last', [{ id: 'a', kind: 'para', text: 'Before the table' }, cell('c1', 1), cell('c2', 1), cell('c3'), cell('c4')], ['zq', '', '', '', '']],
      ['table first', [cell('c1', 1), cell('c2', 1), { id: 'a', kind: 'para', text: 'After the table' }], ['zq', '', '']],
    ]) {
      const { p, errors } = await boot(await seedFile({ title: 'Fuzz', body }, name.replace(' ', '-')))
      const edge = await p.evaluate(() => { window.__fz.select([window.bento.doc.body[0].id, 0]); return true })
      await p.keyboard.press(`${MOD}+a`)
      const onPaper = await p.evaluate(() => { const r = getSelection().getRangeAt(0); return r.startContainer.id === 'paper' || r.endContainer.id === 'paper' })
      await p.keyboard.type('zq'); await frame(p)
      const diffs = await compare(p)
      const got = (await p.evaluate(() => window.__fz.blocks())).map((b) => b[2])
      ok(edge && onPaper && !diffs && !errors.length && JSON.stringify(got) === JSON.stringify(want),
        `Select All with the ${name}, type: ${onPaper ? 'an end on the paper' : 'NO end on the paper (the row no longer tests that)'}; ` +
        `${diffs ? diffs.join('; ') : errors.length ? errors.join(' | ') : `document ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? '' : `, expected ${JSON.stringify(want)}`}`}`)
      await p.close()
    }

    // Comment threads through a range delete: one before the range stays, one
    // after it moves onto the surviving block with its words, one on deleted
    // text or on a block that goes is detached (orphan) — and one ⌘Z puts back
    // the blocks and every thread exactly.
    {
      const th = (id, block, from, to) => ({ id, block, from, to, quote: '', messages: [{ id: `${id}m`, author: 'A', at: '2026-11-08T00:00:00Z', text: id }] })
      const body = [{ id: 'a', kind: 'para', text: 'Alpha beta gamma' }, { id: 'm', kind: 'para', text: 'Middle text' }, { id: 'c', kind: 'para', text: 'Delta epsilon zeta' }]
      const comments = { head: th('head', 'a', 0, 5), mid: th('mid', 'm', 0, 6), tail: th('tail', 'c', 14, 18), cut: th('cut', 'c', 0, 5) }
      const { p, errors } = await boot(await seedFile({ title: 'Fuzz', body, comments }, 'comments'))
      const state = () => p.evaluate(() => JSON.stringify({ body: window.bento.doc.body.map((b) => [b.id, b.text]),
        threads: Object.values(window.bento.doc.comments ?? {}).map((t) => [t.id, t.block, t.from, t.to, !!t.orphan]).sort() }))
      const before = await state()
      await p.evaluate(() => window.__fz.select(['a', 6], ['c', 6]))
      await p.keyboard.press('Backspace'); await frame(p)
      const after = JSON.parse(await state())
      const want = { body: [['a', 'Alpha epsilon zeta']],
        threads: [['cut', 'c', 0, 5, true], ['head', 'a', 0, 5, false], ['mid', 'm', 0, 6, true], ['tail', 'a', 14, 18, false]] }
      ok(JSON.stringify(after) === JSON.stringify(want) && !errors.length,
        `comment threads through a range delete: ${JSON.stringify(after)}${JSON.stringify(after) === JSON.stringify(want) ? '' : `, expected ${JSON.stringify(want)}`}`)
      await p.keyboard.press(`${MOD}+z`); await frame(p)
      const undone = await state()
      ok(undone === before, `one ⌘Z restores the blocks and every thread${undone === before ? '' : `: ${undone}, expected ${before}`}`)
      await p.close()
    }

    // Autoformat, with real keys. Each marker typed into an empty paragraph
    // restyles it and leaves it empty; typing goes on in the restyled block;
    // ⌘Z takes back the typing, the next ⌘Z gives back the marker as plain
    // text in a paragraph with the caret after it, and the next removes the
    // typed marker. The screen matches the model at every step.
    {
      const { p, errors } = await boot()
      const state = (id) => p.evaluate((x) => { const b = window.bento.store.block(x); return b ? `${b.kind}:${b.text}` : 'gone' }, id)
      const step = async (what, id, want) => {
        await frame(p)
        const diffs = await compare(p)
        const got = await state(id)
        ok(got === want && !diffs && !errors.length,
          `${what}: ${JSON.stringify(got)}${got === want ? '' : `, expected ${JSON.stringify(want)}`}${diffs ? ` (${diffs.join('; ')})` : ''}${errors.length ? ` (${errors.join(' | ')})` : ''}`)
      }
      // an empty paragraph at the end to type into
      await p.evaluate(() => window.__fz.select(['p3', window.bento.store.block('p3').text.length]))
      await p.keyboard.press('Enter'); await frame(p)
      const n = await p.evaluate(() => window.bento.doc.body.at(-1).id)
      for (const [mark, kind] of MARKERS) {
        await p.evaluate((x) => window.__fz.select([x, 0]), n)
        await p.keyboard.type(mark); await frame(p)
        const restyled = await state(n)
        ok(restyled === `${kind}:`, `"${mark}" restyles the paragraph as ${kind} and takes the marker out: ${JSON.stringify(restyled)}`)
        // no caret placed by the rig: the typing lands where the autoformat left it
        await p.keyboard.type('Word')
        await step(`  typing goes on at the start of the ${kind}`, n, `${kind}:Word`)
        await p.keyboard.press(`${MOD}+z`)
        await step('  ⌘Z takes the typing back', n, `${kind}:`)
        // (each step's screen check re-renders, which drops the selection: the
        // caret after this ⌘Z is the one the undo itself puts back)
        await p.keyboard.press(`${MOD}+z`); await frame(p)
        await p.keyboard.type('Q')
        await step('  ⌘Z gives the marker back as text, the caret after it', n, `para:${mark}Q`)
        await p.keyboard.press(`${MOD}+z`)
        await step('  ⌘Z takes that typing back', n, `para:${mark}`)
        await p.keyboard.press(`${MOD}+z`)
        await step('  ⌘Z removes the typed marker', n, 'para:')
      }
      // Where a marker is only text: not at the start, inside a heading, a
      // list item or a quote (they have a kind already), after a word.
      for (const [what, id, at, mark, want] of [
        ['inside a heading', 'h', 0, '# ', 'h1:# Terms of the agreement'],
        ['inside a list item', 'l1', 0, '- ', 'ul:- First point'],
        ['inside a quote', 'q', 0, '> ', 'quote:> Notices are given in writing.'],
        ['after the start of a paragraph', 'p3', 6, '# ', 'para:Signed#  on behalf of both parties.'],
      ]) {
        await p.evaluate(([x, k]) => window.__fz.select([x, k]), [id, at])
        await p.keyboard.type(mark)
        await step(`"${mark}" ${what} stays text`, id, want)
      }
      await p.close()
    }
    // ...and not in a table cell, a caption, or a tracked document.
    {
      const cell = (id, head) => ({ id, kind: 'cell', text: '', cell: { table: 't1', cols: 2, ...(head ? { head: true } : {}) } })
      for (const [what, extra, id] of [
        ['a table cell', { body: [{ id: 'a', kind: 'para', text: 'Before' }, cell('c1', 1), cell('c2', 1)] }, 'c1'],
        ['a caption', { body: [{ id: 'a', kind: 'para', text: 'Before' }, { id: 'cap', kind: 'caption', text: '', caption: { kind: 'table' } }] }, 'cap'],
        ['a tracked document', { track: true, body: [{ id: 'a', kind: 'para', text: 'Before' }, { id: 'e', kind: 'para', text: '' }] }, 'e'],
      ]) {
        const { p, errors } = await boot(await seedFile({ title: 'Fuzz', ...extra }, `af-${id}`))
        await p.evaluate((x) => window.__fz.select([x, 0]), id)
        await p.keyboard.type('# ')
        await frame(p)
        const b = await p.evaluate((x) => { const b = window.bento.store.block(x); return [b.kind, b.text] }, id)
        const kind = extra.body.find((x) => x.id === id).kind
        ok(b[0] === kind && b[1] === '# ' && !errors.length, `"# " in ${what} stays text: ${JSON.stringify(b)}`)
        await p.close()
      }
    }

    // Style shortcuts, with real keys: each restyles and is one ⌘Z.
    {
      const { p, errors } = await boot()
      const kinds = (ids) => p.evaluate((xs) => xs.map((x) => window.bento.store.block(x)?.kind).join(','), ids)
      const press = async (keys, ids, want, what) => {
        await p.keyboard.press(keys); await frame(p)
        const diffs = await compare(p)
        const got = await kinds(ids)
        ok(got === want && !diffs && !errors.length,
          `${what} (${keys.replace('ControlOrMeta', 'mod')}): ${got}${got === want ? '' : `, expected ${want}`}${diffs ? ` (${diffs.join('; ')})` : ''}`)
      }
      const at = (id) => p.evaluate((x) => window.__fz.select([x, 3]), id)
      await at('p1')
      await press(`${MOD}+Alt+Digit1`, ['p1'], 'h1', 'Heading 1')
      await at('p1'); await press(`${MOD}+Alt+Digit2`, ['p1'], 'h2', 'Heading 2')
      await at('p1'); await press(`${MOD}+Alt+Digit3`, ['p1'], 'h3', 'Heading 3')
      await at('p1'); await press(`${MOD}+z`, ['p1'], 'h2', 'one ⌘Z undoes one restyle')
      await at('p1'); await press(`${MOD}+Alt+Digit0`, ['p1'], 'para', 'Body')
      await at('p1'); await press(`${MOD}+Shift+Digit8`, ['p1'], 'ul', 'Bulleted list')
      await at('p1'); await press(`${MOD}+Shift+Digit8`, ['p1'], 'para', 'Bulleted list again: back to body')
      await at('p1'); await press(`${MOD}+Shift+Digit7`, ['p1'], 'ol', 'Numbered list')
      await at('l1'); await press(`${MOD}+Shift+Digit7`, ['l1'], 'ol', 'Numbered list on a bulleted item')
      // a selection across blocks: every paragraph in it, one undo step
      await p.evaluate(() => window.__fz.select(['p2', 2], ['p3', 4]))
      await press(`${MOD}+Shift+Digit8`, ['p2', 'l1', 'l2', 'h2', 'q', 'p3'], 'ul,ul,ul,ul,ul,ul', 'Bulleted list over a selection across six blocks')
      await press(`${MOD}+z`, ['p2', 'l1', 'l2', 'h2', 'q', 'p3'], 'para,ol,ul,h2,quote,para', 'one ⌘Z puts all six back')
      // strikethrough over a selection, and its undo
      const struck = () => p.evaluate(() => JSON.stringify((window.bento.store.block('p3').marks ?? []).filter((m) => m.t === 's').map((m) => [m.from, m.to])))
      await p.evaluate(() => window.__fz.select(['p3', 0], ['p3', 6]))
      await p.keyboard.press(`${MOD}+Shift+x`); await frame(p)
      const s1 = await struck()
      await p.keyboard.press(`${MOD}+z`); await frame(p)
      const s2 = await struck()
      ok(s1 === '[[0,6]]' && s2 === '[]' && !(await compare(p)), `⌘⇧X strikes the selection through (${s1}), one ⌘Z clears it (${s2})`)
      // the keyboard sheet lists them
      await p.keyboard.press(`${MOD}+/`); await frame(p)
      const sheet = await p.evaluate(() => Object.fromEntries([...document.querySelectorAll('.t-keys-row')].map((r) => [r.firstChild.textContent, r.lastChild.textContent])))
      await p.keyboard.press('Escape')
      const missing = ['Body', 'Title', 'Heading', 'Subheading', 'Numbered list', 'Bulleted list', 'Strikethrough'].filter((x) => !sheet[x])
      ok(!missing.length, `the keyboard sheet lists the shortcuts, under the bar's own names (${missing.length ? `missing ${missing}` : JSON.stringify(sheet.Title)})`)
      // A typing run is per block: type in one paragraph, then in another,
      // and ⌘Z takes back the second paragraph's words, not the first's.
      const texts = () => p.evaluate(() => ['p1', 'p2'].map((x) => window.bento.store.block(x).text.slice(0, 6)).join('|'))
      await p.evaluate(() => window.__fz.select(['p1', 0])); await p.keyboard.type('AA'); await frame(p)
      await p.evaluate(() => window.__fz.select(['p2', 0])); await p.keyboard.type('BB'); await frame(p)
      const typed = await texts()
      await p.keyboard.press(`${MOD}+z`); await frame(p)
      const undone = await texts()
      ok(typed === 'AAThe |BBPaym' && undone === 'AAThe |Paymen' && !(await compare(p)),
        `typing in two paragraphs is two undo steps: ⌘Z after "AA" in one and "BB" in the next gives ${JSON.stringify(undone)} (typed ${JSON.stringify(typed)})`)
      await p.close()
    }
    // How a key is matched, by platform. Synthetic events, as the operating
    // system would deliver them: a Mac's ⌘⌥1 reports "¡" and must still
    // restyle; off the Mac, Ctrl+Alt+2 that a layout turns into "²" (AltGr)
    // is typing and must not.
    for (const [platform, ev, want, what] of [
      ['MacIntel', { key: '¡', code: 'Digit1', metaKey: true, altKey: true }, 'h1', 'Mac: ⌘⌥1 arrives as "¡" and still makes a heading'],
      ['MacIntel', { key: '*', code: 'Digit8', metaKey: true, shiftKey: true }, 'ul', 'Mac: ⌘⇧8 by its physical key'],
      ['Win32', { key: '²', code: 'Digit2', ctrlKey: true, altKey: true }, 'para', 'Windows: AltGr+2 types "²" and does not restyle'],
      ['Win32', { key: '2', code: 'Digit2', ctrlKey: true, altKey: true }, 'h2', 'Windows: Ctrl+Alt+2 makes a heading'],
    ]) {
      const { p, errors } = await boot()
      await p.evaluate((pl) => {
        Object.defineProperty(Navigator.prototype, 'platform', { get: () => pl, configurable: true })
        Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => ({ platform: pl === 'MacIntel' ? 'macOS' : 'Windows' }), configurable: true })
      }, platform)
      await p.evaluate(() => window.__fz.select(['p1', 3]))
      await p.evaluate((e) => document.getElementById('paper').dispatchEvent(new KeyboardEvent('keydown', { ...e, bubbles: true, cancelable: true })), ev)
      await frame(p)
      const got = await p.evaluate(() => window.bento.store.block('p1').kind)
      ok(got === want && !errors.length, `${what}: ${got}`)
      await p.close()
    }

    // 2. BROKEN: each known divergence is still caught. Mixed with typing so a
    //    found case is a realistic one; a few short seeds are plenty.
    console.log('BROKEN (positive control: each must still be caught, minimal case shown)')
    for (const [cls, why] of Object.entries(BROKEN)) {
      let found = null
      for (let s = 1; s <= 6 && !found; s++) {
        const ops = genOps(1000 + s, 8, [cls, cls, 'type'])
        const fail = await run(ops)
        if (fail) { found = fail; await report(`${cls} seed ${1000 + s}`, ops, fail, { always: true }) }
      }
      ok(!!found, found
        ? `${cls} still diverges — ${why}`
        : `${cls} no longer diverges — ${why}. Fixed? Move '${cls}' from BROKEN to HOLDS in this rig, in the same PR`)
    }

    // 3. Paste shapes: what a paste puts in, what a copy carries out.
    await pasteShapes()
  }
  ok(banners === 0, `no run ended with a recovery banner on screen (${banners} of ${boots} boots)`)
  const stray = sockets.filter((u) => !u.includes('bento-fuzz-probe'))
  ok(stray.length === 0, `no page opened a socket (${stray.length}${stray.length ? ': ' + stray.slice(0, 3).join(', ') : ''})`)
} finally {
  await browser.close()
  rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
