#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The typing run keeps the derived index only when a full rebuild would equal it.
//
//   node scripts/test-spaces.mjs liveindex
//
// (Bundled: store.ts imports './model' without an extension — see the undo rig.)
//
// WHY. `store.touch()` rebuilt the whole index — id maps, page tree, backlink
// scan — on every keystroke of a typing run, which at 5,000 pages was most
// of the cost of a keystroke. spaces/src/liveindex.ts
// now keeps the index when one pass over the edited page proves nothing it is
// derived from has moved, and rebuilds otherwise. A kept index that is wrong
// is a backlink panel, a graph and a `[[` picker quietly describing a document
// that no longer exists — so the claim is checked here the only way it can be:
// against a full rebuild, after every edit of long random sequences.
//
// WHAT.
//   1. Pure: random documents, random edits of every kind a run can make and
//      several it cannot. After each, `indexHolds` is asked; whenever it says
//      yes, the kept index must equal `buildIndex(doc)` — every map, in
//      iteration order, with the same object identities. Text-only edits must
//      say yes (else the fast path silently is not one); a link added,
//      removed or retargeted, a block added, removed or replaced, a page moved
//      must say no.
//   2. Through the store: random typing runs (`runEdit`) interleaved with
//      structural commits, undo and redo; after every step `store.index`
//      equals a rebuild, and across a text-only keystroke the index OBJECT is
//      the same one (it was kept, not rebuilt).
//   3. `store.tree()`, now cached per index and walked into one array, equals
//      the recursive walk it replaced, including the cycle fallback.
//   4. A planted defect: an `indexHolds` that ignores links would pass the
//      text-only rows and must fail the equality rows — the rig can see the
//      failure it exists for.

import { Store } from '../spaces/src/store.ts'
import { buildIndex, parseDoc, FORMAT, type SpacesDoc, type SpaceIndex, type Page, type Block } from '../spaces/src/model.ts'

let checks = 0
let failures = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

// Loaded, not linked: against a tree from before liveindex.ts the rows about it
// are red and the store's own rows (part 2) still run and say what is missing.
type Live = typeof import('../spaces/src/liveindex.ts')
const live: Live | null = await import('../spaces/src/liveindex.ts').catch(() => null)
ok(!!live, 'the keystroke check (liveindex.ts) is there to be tested')
const buildLiveIndex: Live['buildLiveIndex'] = live?.buildLiveIndex ?? ((doc) => buildIndex(doc))
const indexHolds: Live['indexHolds'] = live?.indexHolds ?? (() => false)

// seeded, so a failure is a seed you can rerun
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6D2B79F5) >>> 0
    let x = s
    x = Math.imul(x ^ (x >>> 15), x | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

/** The whole index as one string, identities included (by position in doc). */
function shape(ix: SpaceIndex, doc: SpacesDoc): string {
  const pageAt = new Map<Page, number>(doc.pages.map((p, i) => [p, i]))
  const blockAt = new Map<Block, string>()
  doc.pages.forEach((p, i) => p.blocks.forEach((b, j) => blockAt.set(b, `${i}.${j}`)))
  const out: string[] = []
  for (const [id, p] of ix.page) out.push(`P ${id}=${pageAt.get(p) ?? '?'}`)
  for (const [k, list] of ix.children) out.push(`C ${k}:${list.map((p) => pageAt.get(p) ?? '?').join(',')}`)
  for (const [id, e] of ix.block) out.push(`B ${id}=${blockAt.get(e.block) ?? '?'}@${e.pageId}`)
  for (const [k, list] of ix.backlinks) out.push(`L ${k}:${list.map((r) => `${r.pageId}/${r.blockId}`).join(',')}`)
  return out.join('\n')
}

const same = (ix: SpaceIndex, doc: SpacesDoc) => shape(ix, doc) === shape(buildIndex(doc), doc)

function makeDoc(r: () => number, n: number): SpacesDoc {
  const pages: unknown[] = []
  for (let i = 0; i < n; i++) {
    const blocks: unknown[] = []
    const k = 2 + Math.floor(r() * 6)
    for (let j = 0; j < k; j++) {
      const roll = r()
      const id = `b${i}_${j}`
      if (roll < 0.5) blocks.push({ id, type: 'p', html: `text ${i} ${j}` })
      else if (roll < 0.75) blocks.push({ id, type: 'p', html: `see <a href="#p/p${Math.floor(r() * n)}">x</a> and more` })
      else if (roll < 0.85) blocks.push({ id, type: 'pagelink', page: `p${Math.floor(r() * n)}`, html: '' })
      else if (roll < 0.92) blocks.push({ id, type: 'table', rows: [[`<a href="#p/p${Math.floor(r() * n)}">c</a>`, 'd']] })
      else blocks.push({ id, type: 'p', html: `deep <a href="#p/p${Math.floor(r() * n)}/b0_0">x</a>` })
    }
    const page: Record<string, unknown> = { id: `p${i}`, title: `Page ${i}`, blocks }
    if (i > 0 && r() < 0.7) page.parent = `p${Math.floor(r() * i)}`
    pages.push(page)
  }
  const res = parseDoc(JSON.stringify({ format: FORMAT, version: 1, docId: 'live', title: 'L', home: 'p0', pages }))
  if (!res.ok) throw new Error('fixture did not parse')
  return res.doc
}

type Kind = 'text' | 'title' | 'link-add' | 'link-drop' | 'link-retarget' | 'block-add' | 'block-drop'
  | 'block-replace' | 'parent' | 'rows' | 'pageref' | 'link-same'

/** One edit on one page; returns its kind. */
function edit(r: () => number, doc: SpacesDoc, page: Page, kind: Kind): void {
  const n = doc.pages.length
  const pick = () => page.blocks[Math.floor(r() * page.blocks.length)]
  const textBlock = () => page.blocks.find((b) => typeof b.html === 'string' && b.type === 'p') ?? page.blocks[0]
  switch (kind) {
    case 'text': {
      // what a keystroke does: text changes, no href does. Only into a block
      // that already HOLDS text — a table keeps its links in `rows` while it
      // has no `html`, so giving it html is a link change, not a keystroke.
      const b = page.blocks.find((x) => x.type === 'p' && typeof x.html === 'string')
      if (!b || typeof b.html !== 'string') { page.title += 't'; break }
      const at = b.html.lastIndexOf('<') >= 0 ? 0 : b.html.length
      b.html = b.html.slice(0, at) + String.fromCharCode(97 + Math.floor(r() * 26)) + b.html.slice(at)
      break
    }
    case 'title': page.title += 'x'; break
    case 'link-add': { const b = textBlock(); b.html = `${b.html ?? ''} <a href="#p/p${Math.floor(r() * n)}">new</a>`; break }
    case 'link-drop': {
      const b = page.blocks.find((x) => typeof x.html === 'string' && x.html.includes('href="#p/'))
      if (b) b.html = String(b.html).replace(/<a href="#p\/[^"]+">/, '<a>')
      else { const t = textBlock(); t.html = `${t.html ?? ''} <a href="#p/p0">z</a>` }
      break
    }
    case 'link-retarget': {
      const b = page.blocks.find((x) => typeof x.html === 'string' && x.html.includes('href="#p/'))
      if (b) b.html = String(b.html).replace(/href="#p\/[^"]+"/, `href="#p/p${Math.floor(r() * n)}"`)
      break
    }
    case 'link-same': {
      // text INSIDE a link changes; the target does not
      const b = page.blocks.find((x) => typeof x.html === 'string' && /<a href="#p\/[^"]+">/.test(x.html))
      if (b) b.html = String(b.html).replace(/(<a href="#p\/[^"]+">)/, '$1q')
      break
    }
    case 'block-add': page.blocks.splice(Math.floor(r() * (page.blocks.length + 1)), 0, { id: `nb${Math.floor(r() * 1e9)}`, type: 'p', html: 'new' }); break
    case 'block-drop': if (page.blocks.length > 1) page.blocks.splice(Math.floor(r() * page.blocks.length), 1); break
    case 'block-replace': { const i = Math.floor(r() * page.blocks.length); page.blocks[i] = { ...page.blocks[i] }; break }
    case 'parent': {
      const to = doc.pages[Math.floor(r() * n)]
      if (to !== page) page.parent = to.id
      else delete page.parent
      break
    }
    case 'rows': {
      const b = page.blocks.find((x) => x.type === 'table')
      if (b) (b as { rows: unknown[][] }).rows = [[`<a href="#p/p${Math.floor(r() * n)}">c</a>`]]
      else pick()
      break
    }
    case 'pageref': {
      const b = page.blocks.find((x) => x.type === 'pagelink')
      if (b) b.page = `p${Math.floor(r() * n)}`
      break
    }
  }
}

const KINDS: Kind[] = ['text', 'text', 'text', 'title', 'link-add', 'link-drop', 'link-retarget', 'link-same',
  'block-add', 'block-drop', 'block-replace', 'parent', 'rows', 'pageref']

console.log('bento/spaces live index\n')

// ---- 1. pure: kept ⇒ equal to a rebuild --------------------------------------
{
  let kept = 0
  let rebuilt = 0
  let keptWrong = 0
  let textRebuilt = 0
  let structuralKept = 0
  const SEEDS = Number(process.env.SEEDS ?? 60)
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = rng(seed)
    const doc = makeDoc(r, 6 + Math.floor(r() * 30))
    let ix = buildLiveIndex(doc)
    for (let step = 0; step < 120; step++) {
      const page = doc.pages[Math.floor(r() * doc.pages.length)]
      const kind = KINDS[Math.floor(r() * KINDS.length)]
      const before = shape(buildIndex(doc), doc)
      edit(r, doc, page, kind)
      const holds = indexHolds(ix, doc, [page.id])
      if (holds) {
        kept++
        if (!same(ix, doc)) { keptWrong++; if (keptWrong < 4) console.log(`    kept a stale index: seed ${seed} step ${step} ${kind}`) }
        // a structural change that left the derived index as it was is the
        // only legitimate way a non-text kind is kept
        if (kind !== 'text' && kind !== 'title' && kind !== 'link-same' && shape(buildIndex(doc), doc) !== before) structuralKept++
      } else {
        rebuilt++
        if (kind === 'text' || kind === 'title' || kind === 'link-same') textRebuilt++
        ix = buildLiveIndex(doc)
      }
    }
  }
  ok(keptWrong === 0, `a kept index always equals a full rebuild (${kept} kept, ${rebuilt} rebuilt)`)
  ok(textRebuilt === 0, 'every text-only edit keeps the index — the fast path is the path a keystroke takes')
  ok(structuralKept === 0, 'no edit that changes what the index derives is ever kept')
  ok(kept > 1000 && rebuilt > 500, 'both branches were exercised many times')
}

// ---- the specific refusals ---------------------------------------------------
{
  const r = rng(99)
  const base = () => makeDoc(rng(7), 12)
  const cases: Array<[Kind, string]> = [
    ['link-add', 'a link typed into the page'],
    ['link-drop', 'a link taken out'],
    ['link-retarget', 'a link pointed somewhere else'],
    ['block-add', 'a block inserted'],
    ['block-drop', 'a block removed'],
    ['block-replace', 'a block object replaced under the same id'],
    ['parent', 'the page moved in the tree'],
  ]
  for (const [kind, label] of cases) {
    const doc = base()
    const ix = buildLiveIndex(doc)
    const page = doc.pages.find((p) => p.blocks.some((b) => typeof b.html === 'string' && b.html.includes('href="#p/')) && p.parent) ?? doc.pages[1]
    edit(r, doc, page, kind)
    ok(!indexHolds(ix, doc, [page.id]) || same(ix, doc), `${label}: rebuilt (or provably unchanged)`)
  }
  {
    const doc = base()
    const ix = buildLiveIndex(doc)
    ok(!indexHolds(buildIndex(doc), doc, ['p0']), 'an index this module did not build is never vouched for')
    doc.pages.push({ id: 'extra', title: 'x', blocks: [] })
    ok(!indexHolds(ix, doc, ['p0']), 'a page added anywhere is a rebuild')
  }
  {
    const doc = base()
    const ix = buildLiveIndex(doc)
    const p = doc.pages[3]
    doc.pages.splice(3, 1)
    doc.pages.splice(5, 0, p)
    ok(!indexHolds(ix, doc, [p.id]), 'a page moved in the page order is a rebuild')
  }
}

// ---- 2. through the store ------------------------------------------------------
{
  let stepsOk = true
  let keptAcrossText = 0
  let textSteps = 0
  for (let seed = 1; seed <= 25; seed++) {
    const r = rng(1000 + seed)
    const s = new Store(makeDoc(r, 10 + Math.floor(r() * 20)))
    for (let step = 0; step < 80; step++) {
      const roll = r()
      const page = s.page!
      if (roll < 0.55) {
        // a typing run in a block of the page in view
        const b = page.blocks.find((x) => x.type === 'p') ?? page.blocks[0]
        const before = s.index
        s.runEdit(b.id, () => { b.html = `${b.html ?? ''}k` })
        textSteps++
        if (s.index === before) keptAcrossText++
      } else if (roll < 0.65) {
        // a run that types a LINK (paste, or the end of a typed tag)
        const b = page.blocks.find((x) => x.type === 'p') ?? page.blocks[0]
        s.runEdit(b.id, () => { b.html = `${b.html ?? ''}<a href="#p/${s.doc.pages[Math.floor(r() * s.doc.pages.length)].id}">l</a>` })
      } else if (roll < 0.72) {
        const b = page.blocks.find((x) => x.type === 'table')
        if (b) s.runEdit(`${b.id}:0:0`, () => { (b as { rows: unknown[][] }).rows = [[`<a href="#p/p1">c</a>`]] })
      } else if (roll < 0.8) {
        s.commit(() => { page.blocks.push({ id: `c${seed}_${step}`, type: 'p', html: `<a href="#p/p0">c</a>` }) })
      } else if (roll < 0.86) {
        s.undo()
      } else if (roll < 0.9) {
        s.redo()
      } else {
        s.goToPage(s.doc.pages[Math.floor(r() * s.doc.pages.length)].id, { push: false })
      }
      if (!same(s.index, s.doc)) { stepsOk = false; console.log(`    store index stale: seed ${seed} step ${step}`); break }
    }
    s.endRun()
  }
  ok(stepsOk, 'through runEdit, commit, undo, redo and navigation, store.index always equals a rebuild')
  ok(keptAcrossText > textSteps * 0.6, `a plain keystroke keeps the index object (${keptAcrossText} of ${textSteps})`)
}

// ---- 3. the tree ---------------------------------------------------------------
{
  /** The recursive walk store.tree() used to be, verbatim in behaviour. */
  function oldTree(s: Store, parent = '', depth = 0, seen: Set<string> = new Set()): Array<{ page: Page; depth: number }> {
    const out: Array<{ page: Page; depth: number }> = []
    for (const p of s.index.children.get(parent) ?? []) {
      if (seen.has(p.id)) continue
      seen.add(p.id)
      out.push({ page: p, depth })
      out.push(...oldTree(s, p.id, depth + 1, seen))
    }
    if (parent === '' && depth === 0) {
      for (const p of s.doc.pages) {
        if (p.archived || seen.has(p.id)) continue
        seen.add(p.id)
        out.push({ page: p, depth: 0 })
      }
    }
    return out
  }
  const flat = (rows: Array<{ page: Page; depth: number }>) => rows.map((x) => `${x.page.id}:${x.depth}`).join(' ')
  let good = true
  for (let seed = 1; seed <= 30; seed++) {
    const r = rng(500 + seed)
    const s = new Store(makeDoc(r, 5 + Math.floor(r() * 25)))
    for (let step = 0; step < 20; step++) {
      const a = s.doc.pages[Math.floor(r() * s.doc.pages.length)]
      const b = s.doc.pages[Math.floor(r() * s.doc.pages.length)]
      // cycles on purpose: two pages parented on each other is what a merge makes
      s.commit(() => {
        if (r() < 0.15) a.archived = !a.archived
        else if (a !== b) a.parent = b.id
      })
      if (flat(s.tree()) !== flat(oldTree(s))) { good = false; console.log(`    tree differs: seed ${seed} step ${step}`); break }
      if (s.tree() !== s.tree()) { good = false; console.log('    tree not cached'); break }
    }
  }
  ok(good, 'store.tree() equals the recursive walk it replaced, cycles and archived pages included')
  {
    const s = new Store(makeDoc(rng(3), 8))
    const t1 = s.tree()
    s.commit(() => { s.doc.pages[3].parent = s.doc.pages[1].id })
    ok(s.tree() !== t1, 'a commit makes a new index, and the tree is walked again')
    ok(flat(s.tree(s.doc.pages[1].id, 1)) === flat(oldTree(s, s.doc.pages[1].id, 1)), 'a subtree walk is the old walk too (and is not cached)')
  }
}

// ---- 4. planted: a check that ignores links ------------------------------------
{
  const blind = (ix: SpaceIndex, doc: SpacesDoc, ids: string[]) => {
    // structure only — the defect this rig must be able to see
    for (const id of ids) {
      const page = ix.page.get(id)
      if (!page) return false
      for (const b of page.blocks) if (ix.block.get(b.id)?.block !== b) return false
    }
    return doc.pages.length === ix.page.size
  }
  let caught = false
  for (let seed = 1; seed <= 20 && !caught; seed++) {
    const r = rng(seed)
    const doc = makeDoc(r, 10)
    const ix = buildLiveIndex(doc)
    const page = doc.pages.find((p) => p.blocks.some((b) => typeof b.html === 'string' && b.html.includes('href="#p/'))) ?? doc.pages[0]
    edit(r, doc, page, 'link-retarget')
    if (blind(ix, doc, [page.id]) && !same(ix, doc)) caught = true
  }
  ok(caught, 'planted: a check blind to links keeps a stale index, and the equality rows see it')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
