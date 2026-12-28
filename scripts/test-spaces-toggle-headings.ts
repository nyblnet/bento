#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces: toggle headings and section folding — the rules, in node.
//
//   node scripts/test-spaces.mjs toggle-headings
//
// (Bundled, not run directly: about.ts's exporter and the store have
// extensionless imports. See the runner.)
//
// WHAT THIS HOLDS (the browser half is test-spaces-toggle-headings-browser.mjs):
//   1. A heading's SECTION (sections.ts sectionRange): the next heading of the
//      same or a higher level at the same depth ends it, a container's edge
//      ends it, deeper headings and nested blocks are inside it.
//   2. Which headings can fold, what a set of folds hides, and that a STALE
//      fold — a heading deleted, emptied or made a toggle heading by somebody
//      else — hides nothing.
//   3. ⏎ placement around folds, the `> ` `# ` shortcut, and Turn into a
//      toggle heading taking its section with it while keeping pre-order.
//   4. The MODEL: a toggle heading is a heading with `toggle: true`, and only a
//      heading can be one.
//   5. MARKDOWN: a toggle heading leaves as `<details>` + `<summary><hN>`, comes
//      back as the same toggle heading with the same children and fold state,
//      and the second export is the first byte for byte.
//   6. AN OLDER BUILD: the load path keeps `toggle`, `open` and every child's
//      `parent` verbatim; an older build's registry opens no container for a
//      heading, so its forward pass draws every child once, at the top level,
//      straight after the heading; and an older importer reading the export
//      gets a toggle holding the same words and children.
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { toMarkdown } from '../spaces/src/about.ts'
import { parseNote, inlineHtml } from '../spaces/src/markdown.ts'
import { Store } from '../spaces/src/store.ts'
import { insertItems } from '../spaces/src/inserts.ts'
import { pageToDeck } from '../spaces/src/todeck.ts'
import { validateDoc } from '../spaces/src/agent.ts'
import { type Block, type Page, type SpacesDoc, defaultTheme, parseDoc, effectiveParents } from '../spaces/src/model.ts'

// THE TWO MODULES UNDER TEST ARE LOADED BY NODE, not bundled. Both are pure
// and import only extension-ful modules, so node's own TypeScript loader reads
// them from the checkout the rig runs in (the repo root is the working
// directory, in CI and in scripts/test-spaces.mjs). Bundled, a checkout that
// lacks sections.ts — the base of this change — stopped at esbuild's "Could not
// resolve" before a single row; loaded, it is node's "Cannot find module" for
// the file the change adds, which is the honest answer on that tree.
const src = (f: string) => pathToFileURL(join(process.cwd(), 'spaces/src', f)).href
type Blocks = typeof import('../spaces/src/blocks.ts')
type Sections = typeof import('../spaces/src/sections.ts')
const { SPEC, containerOf, isToggleHeading, headingLevel, mdLayout } = await import(src('blocks.ts')) as Blocks
const {
  sectionRange, foldableHeadings, foldedAway, foldsHiding, splitPlacement,
  toggleHeadingTrigger, applyToggleHeading, subtreeEnd, belowPlacement,
} = await import(src('sections.ts')) as Sections

let checks = 0
let failures = 0
function ok(cond: boolean, msg: string, detail?: string) {
  checks++
  if (cond) { console.log(`  ok    ${msg}`); return }
  failures++
  console.log(`  FAIL  ${msg}`)
  if (detail) console.log(detail.split('\n').map((l) => `          ${l}`).join('\n'))
}

const B = (id: string, type: string, html = '', extra: Record<string, unknown> = {}): Block =>
  ({ id, type, html, ...extra }) as Block
const page = (blocks: Block[], id = 'pg'): Page => ({ id, title: 'Plan', blocks })
const doc = (pages: Page[]): SpacesDoc =>
  ({ format: 'bento/spaces', version: 1, docId: 'rig-th', title: 'Rig', theme: defaultTheme(), home: pages[0].id, pages } as SpacesDoc)
const ids = (blocks: readonly Block[], r: { from: number; to: number }) => blocks.slice(r.from, r.to).map((b) => b.id)
const at = (blocks: readonly Block[], id: string) => blocks.findIndex((b) => b.id === id)

// ---- 1. the section -----------------------------------------------------------
console.log('the section a heading covers')
{
  const blocks = [
    B('intro', 'p', 'Lead'),
    B('g', 'h2', 'Goals'), B('g1', 'p', 'one'), B('g2', 'bullet', 'two'), B('g2a', 'bullet', 'nested', { parent: 'g2' }),
    B('d', 'h3', 'Details'), B('d1', 'p', 'deep'),
    B('r', 'h2', 'Rollout'), B('r1', 'p', 'week one'),
    B('top', 'h1', 'Appendix'), B('t1', 'p', 'end'),
  ]
  ok(JSON.stringify(ids(blocks, sectionRange(blocks, at(blocks, 'g')))) === JSON.stringify(['g1', 'g2', 'g2a', 'd', 'd1']),
    'an h2 runs to the next h2, taking the h3 under it and a nested list item', JSON.stringify(ids(blocks, sectionRange(blocks, 1))))
  ok(JSON.stringify(ids(blocks, sectionRange(blocks, at(blocks, 'd')))) === JSON.stringify(['d1']),
    'an h3 ends at the next h2 (a higher level)')
  ok(JSON.stringify(ids(blocks, sectionRange(blocks, at(blocks, 'r')))) === JSON.stringify(['r1']),
    'an h2 ends at an h1')
  ok(JSON.stringify(ids(blocks, sectionRange(blocks, at(blocks, 'top')))) === JSON.stringify(['t1']),
    'the last heading runs to the end of the page')
  const p = sectionRange(blocks, at(blocks, 'intro'))
  ok(p.from === p.to, 'a paragraph has no section')

  // a heading inside a container sections only what is in there with it
  const boxed = [
    B('c', 'callout', 'Box', { tone: 'note' }),
    B('ch', 'h3', 'Inside', { parent: 'c' }), B('c1', 'p', 'in the box', { parent: 'c' }),
    B('after', 'p', 'outside the box'),
  ]
  ok(JSON.stringify(ids(boxed, sectionRange(boxed, 1))) === JSON.stringify(['c1']),
    'a heading inside a callout stops at the callout\'s edge')

  // a heading one level DEEPER (inside a toggle within the section) is content
  const deeper = [
    B('h', 'h2', 'Plan'), B('t', 'toggle', 'More', { open: true }), B('th', 'h2', 'Nested h2', { parent: 't' }),
    B('tx', 'p', 'in the toggle', { parent: 't' }), B('n', 'h2', 'Next'),
  ]
  ok(JSON.stringify(ids(deeper, sectionRange(deeper, 0))) === JSON.stringify(['t', 'th', 'tx']),
    'an h2 nested inside a toggle in the section does not end the section')

  // a toggle heading of the same level ends a plain heading's section
  const mixed = [B('h', 'h2', 'Plain'), B('x', 'p', 'x'), B('tg', 'h2', 'Fold', { toggle: true, open: true }), B('y', 'p', 'y', { parent: 'tg' })]
  ok(JSON.stringify(ids(mixed, sectionRange(mixed, 0))) === JSON.stringify(['x']),
    'a toggle heading is a heading: it ends the section before it')

  // a merged document's dangling parent is sectioned as drawn (effective parent)
  const merged = [B('h', 'h2', 'A'), B('m', 'p', 'm', { parent: 'ghost' }), B('h2b', 'h2', 'B')]
  ok(JSON.stringify(ids(merged, sectionRange(merged, 0))) === JSON.stringify(['m']),
    'a block whose parent does not resolve is a top-level block of the section')
}

// ---- 2. foldable, hidden, stale -------------------------------------------------
console.log('what folds, and what a fold hides')
{
  const pg = page([
    B('g', 'h2', 'Goals'), B('g1', 'p', 'one'),
    B('e', 'h2', 'Empty'),
    B('tg', 'h2', 'Toggle', { toggle: true, open: true }), B('tg1', 'p', 'kid', { parent: 'tg' }),
    B('s', 'h3', 'Sub'), B('s1', 'p', 'sub one'),
  ])
  ok(JSON.stringify(foldableHeadings(pg)) === JSON.stringify(['g', 's']),
    'the foldable headings: ordinary headings with something under them (not an empty one, not a toggle heading)',
    JSON.stringify(foldableHeadings(pg)))
  const { hidden, counts } = foldedAway(pg, new Set(['g']))
  ok([...hidden].join() === 'g1' && counts.get('g') === 1, 'folding Goals hides its one block and counts it')
  const stale = foldedAway(pg, new Set(['g1', 'tg', 'e', 'nope']))
  ok(stale.hidden.size === 0 && stale.counts.size === 0,
    'a fold naming a paragraph, a toggle heading, an empty heading or a missing block hides NOTHING')
  ok(JSON.stringify(foldsHiding(pg, new Set(['g', 's']), 's1')) === JSON.stringify(['s']) &&
    foldsHiding(pg, new Set(['g']), 'g').length === 0,
    'the folds hiding a block are the ones whose section holds it — never the heading itself')
  // nested folds: an h2 folded over a folded h3 hides both
  const nest = page([B('a', 'h2', 'A'), B('b', 'h3', 'B'), B('b1', 'p', 'b1'), B('a2', 'p', 'a2')])
  const both = foldedAway(nest, new Set(['a', 'b']))
  ok(both.hidden.has('b') && both.hidden.has('b1') && both.hidden.has('a2'), 'a folded h2 hides a folded h3 under it and all of its content')
  ok(JSON.stringify(foldsHiding(nest, new Set(['a', 'b']), 'b1')) === JSON.stringify(['a', 'b']), 'and a hit in the h3\'s section opens both')
}

// ---- 3. ⏎, the shortcut, Turn into ----------------------------------------------
console.log('enter, the shortcut, and turning a heading into a toggle heading')
{
  const blocks = [
    B('open', 'h2', 'Open', { toggle: true, open: true }), B('o1', 'p', 'o1', { parent: 'open' }),
    B('shut', 'h2', 'Shut', { toggle: true, open: false }), B('s1', 'p', 's1', { parent: 'shut' }), B('s2', 'p', 's2', { parent: 's1' }),
    B('tog', 'toggle', 'T', { open: false }), B('t1', 'p', 't1', { parent: 'tog' }),
    B('plain', 'h2', 'Plain'), B('p1', 'p', 'p1'), B('p2', 'p', 'p2'),
    B('end', 'h1', 'End'),
  ]
  const o = splitPlacement(blocks, at(blocks, 'open'))
  ok(o.into && !o.above && o.at === 1, '⏎ on an OPEN toggle heading goes in, as its first child')
  const s = splitPlacement(blocks, at(blocks, 'shut'))
  ok(!s.into && s.at === at(blocks, 'tog'), '⏎ on a SHUT toggle heading lands after its whole subtree, grandchildren included')
  const tg = splitPlacement(blocks, at(blocks, 'tog'))
  ok(!tg.into && tg.at === at(blocks, 'plain'), '⏎ on a shut toggle lands after its body — never between the toggle and its children')
  // a section is positional: a line put "after" a folded section is IN it
  // (the next heading is what ends it), so the rule is the plain next line and
  // the editor opens the fold — never a placement that is born hidden
  const pu = splitPlacement(blocks, at(blocks, 'plain'))
  ok(!pu.into && !pu.above && pu.at === at(blocks, 'plain') + 1, '⏎ at the end of a plain heading is the next line, folded or not')
  const placed = [...blocks.slice(0, at(blocks, 'end')), B('new', 'p', ''), ...blocks.slice(at(blocks, 'end'))]
  ok(foldedAway(page(placed), new Set(['plain'])).hidden.has('new'),
    'why: a line put after a folded section and before the next heading is hidden by that fold')
  // ⏎ at the START of a title with words opens a line above and keeps the title
  for (const id of ['open', 'shut', 'tog', 'plain']) {
    const a = splitPlacement(blocks, at(blocks, id), true)
    ok(a.above && !a.into && a.at === at(blocks, id), `⏎ at the start of "${id}" opens a line above it, the title stays`)
  }
  ok(!splitPlacement(blocks, at(blocks, 'p1'), true).above, '⏎ at the start of a paragraph splits as it always did')
  ok(subtreeEnd(blocks, at(blocks, 'p1')) === at(blocks, 'p1') + 1, 'a leaf\'s subtree is itself')
  ok(belowPlacement(blocks, at(blocks, 'open')) === at(blocks, 'shut') &&
    belowPlacement(blocks, at(blocks, 'shut')) === at(blocks, 'tog') &&
    belowPlacement(blocks, at(blocks, 'plain')) === at(blocks, 'plain') + 1,
  '"Add below" lands past a fold\'s body, open or shut; otherwise on the next line (a folded section is opened instead)')

  // a heading that is a CARD on a canvas has no section: the blocks after it
  // are other cards
  const cv = page([B('cv', 'canvas', 'Board'), B('ch', 'h2', 'Card', { parent: 'cv' }), B('c2', 'p', 'other card', { parent: 'cv' }),
    B('c3', 'h3', 'card', { parent: 'cv' })])
  const cr = sectionRange(cv.blocks, 1)
  ok(cr.from === cr.to && foldableHeadings(cv).length === 0, 'a heading card on a canvas has no section to fold')
  const cvb = cv.blocks.map((b) => ({ ...b }))
  cvb[1].toggle = true
  applyToggleHeading(cvb, cvb[1], true)
  ok(cvb[2].parent === 'cv' && cvb[3].parent === 'cv', 'and turning it into a toggle heading takes no other card with it')

  ok(toggleHeadingTrigger('quote', '# ') === 'h1' && toggleHeadingTrigger('quote', '## ') === 'h2' &&
    toggleHeadingTrigger('quote', '### ') === 'h3', '`> ` then `# `/`## `/`### ` makes a toggle heading of that level')
  ok(toggleHeadingTrigger('h2', '> ') === 'h2', '`## ` then `> ` reads the same')
  ok(toggleHeadingTrigger('quote', '#### ') === null && toggleHeadingTrigger('p', '# ') === null &&
    toggleHeadingTrigger('quote', 'x # ') === null && toggleHeadingTrigger('p', '> ') === null,
  'and nothing else does: a deeper run, a paragraph, text before it, `> ` on a paragraph')

  // Turn into: a plain heading WITH a section takes it, deeper blocks keep theirs
  const conv = [
    B('lead', 'p', 'before'),
    B('h', 'h2', 'Rollout'), B('a', 'p', 'a'), B('l', 'bullet', 'l'), B('l1', 'bullet', 'l1', { parent: 'l' }),
    B('sub', 'h3', 'Sub'), B('sx', 'p', 'sx'),
    B('next', 'h2', 'Next'), B('n1', 'p', 'n1'),
  ]
  const h = conv[1]
  h.toggle = true
  applyToggleHeading(conv, h, true)
  const kids = conv.filter((x) => x.parent === 'h').map((x) => x.id)
  ok(JSON.stringify(kids) === JSON.stringify(['a', 'l', 'sub', 'sx']) && conv.find((x) => x.id === 'l1')!.parent === 'l',
    'Turn into a toggle heading takes the section\'s top-level blocks as children; a nested item keeps its own parent', JSON.stringify(kids))
  ok(h.open === true && !conv.find((x) => x.id === 'n1')!.parent && !conv.find((x) => x.id === 'lead')!.parent,
    'it starts open, and nothing outside the section moves')
  const eff = effectiveParents(page(conv))
  ok(conv.every((x) => (x.parent ?? undefined) === eff.get(x.id)), 'every parent it wrote is still an EARLIER block (pre-order holds)')
  const fresh = [B('e', 'h2', ''), B('x', 'p', 'x')]
  fresh[0].toggle = true
  applyToggleHeading(fresh, fresh[0], false)
  ok(!fresh[1].parent && fresh[0].open === true, 'a toggle heading being TYPED (not converted) takes nothing with it')
  const notTh = [B('q', 'p', 'para'), B('x', 'p', 'x')]
  applyToggleHeading(notTh, notTh[0], true)
  ok(!notTh[1].parent && notTh[0].open === undefined, 'and a block that is not a toggle heading is left alone')
}

// ---- 4. the model and the registry ------------------------------------------------
console.log('the model')
{
  ok(containerOf(B('a', 'h2', '', { toggle: true })) === 'fold' && containerOf(B('a', 'h2')) === undefined,
    'a heading with `toggle: true` is a fold; a plain heading owns nothing')
  ok(containerOf(B('a', 'p', '', { toggle: true })) === undefined && !isToggleHeading(B('a', 'bullet', '', { toggle: true })),
    '`toggle` means nothing on a block that is not a heading')
  ok(!isToggleHeading(B('a', 'h2', '', { toggle: 'yes' })), '`toggle` must be literally true (a hand-written string is not a fold)')
  ok(containerOf(B('a', 'toggle')) === 'fold' && containerOf(B('a', 'callout')) === 'always',
    'every other block answers from the registry, as before')
  ok(SPEC.get('h1')?.container === undefined && SPEC.get('h2')?.container === undefined && SPEC.get('h3')?.container === undefined,
    'the registry still says a heading TYPE owns nothing — which is all an older build ever asks')
  ok(headingLevel(B('a', 'h3')) === 3 && headingLevel(B('a', 'p')) === 0, 'heading levels')
  const rows = insertItems().filter((i) => i.key.endsWith(':toggle'))
  const made = rows.map((r) => { const b = B('n', r.type); r.init?.(b); return `${b.type}:${b.toggle}:${b.open}` })
  ok(JSON.stringify(made) === JSON.stringify(['h1:true:true', 'h2:true:true', 'h3:true:true']),
    'the / menu and the bar offer Toggle heading 1–3, each a heading with `toggle` set, born open', JSON.stringify(made))
}

// ---- 5. markdown ---------------------------------------------------------------------
console.log('markdown out and back')
const strip = (blocks: Block[]): string => {
  const pos = new Map(blocks.map((x, i) => [x.id, i]))
  return JSON.stringify(blocks.map((x) => {
    const { id: _id, parent, ...rest } = x as Record<string, unknown> & { id: string; parent?: string }
    const o: Record<string, unknown> = parent === undefined ? rest : { ...rest, parent: `#${pos.get(parent) ?? parent}` }
    return Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]))
  }))
}
const exportPage = (blocks: Block[], extra: Page[] = []) =>
  toMarkdown(new Store(doc([page(blocks), ...extra]) as never) as never, { page: 'pg' })
{
  const blocks = [
    B('lead', 'p', 'Lead'),
    B('ro', 'h2', 'Rollout <strong>now</strong>', { toggle: true, open: true }),
    B('r1', 'p', 'week one', { parent: 'ro' }),
    B('r2', 'bullet', 'invite', { parent: 'ro' }),
    B('rk', 'h3', 'Risks', { toggle: true, open: false }),
    B('k1', 'p', 'sync', { parent: 'rk' }),
    B('after', 'p', 'After the folds'),
    B('pl', 'h2', 'Plain heading'),
  ]
  const md = exportPage(blocks)
  ok(md.includes('<details open>\n<summary><h2>Rollout **now**</h2></summary>\n\nweek one\n\n- invite\n\n</details>'),
    'an open toggle heading leaves as <details open> whose summary is the heading, its children inside', md)
  ok(md.includes('<details>\n<summary><h3>Risks</h3></summary>\n\nsync\n\n</details>'), 'a shut one leaves without `open`', md)
  ok(md.includes('\n## Plain heading'), 'a plain heading is still `##`, exactly as before')
  const back = parseNote(md, 'Plan').blocks
  ok(strip(back) === strip(blocks.map((x) => ({ ...x, id: `x${x.id}`, ...(x.parent ? { parent: `x${x.parent}` } : {}) })) as Block[]),
    'it comes back as the same blocks: types, `toggle`, `open`, words and nesting', `${strip(back)}\n${strip(blocks)}`)
  const again = exportPage(back.map((x) => ({ ...x })))
  ok(again === md, 'and the second export is the first, byte for byte', again)

  // an id something points at rides on the <details> line and comes back
  const anchored = [B('ro', 'h2', 'Anchored', { toggle: true, open: true }), B('r1', 'p', 'kid', { parent: 'ro' }),
    B('ln', 'p', 'see <a href="#p/pg/ro">it</a>')]
  const amd = exportPage(anchored)
  ok(amd.includes('<details open> {#ro}\n<summary><h2>Anchored</h2></summary>'), 'a block id goes on the toggle heading\'s FIRST line, as a toggle\'s does', amd)
  const aback = parseNote(amd, 'Plan').blocks
  ok(aback[0]?.id === 'ro' && aback[0]?.toggle === true && aback[1]?.parent === 'ro', 'and the id, the flag and the child come back')

  // GitHub's own spelling of a collapsible section reads as a toggle heading
  const gh = parseNote('<details>\n<summary><h4 id="x" onclick="alert(1)">Setup</h4></summary>\n\nRun it.\n\n</details>\n', 'Note').blocks
  ok(gh[0]?.type === 'h3' && gh[0]?.toggle === true && gh[0]?.open === false && gh[0]?.html === 'Setup' && gh[1]?.parent === gh[0]?.id &&
    !/onclick|alert/.test(JSON.stringify(gh)),
  'a GitHub <summary><h4 …> reads as a shut toggle h3, no attribute copied', JSON.stringify(gh))
  // a toggle summary that is NOT only a heading stays a toggle
  const tog = parseNote('<details open>\n<summary>Words <h2>x</h2></summary>\n\nin\n\n</details>\n', 'Note').blocks
  ok(tog[0]?.type === 'toggle', 'a summary that merely contains a heading tag is a toggle, as before')

  // inside a callout, the fold is quoted with everything else in the box
  const boxed = [B('c', 'callout', 'Box', { tone: 'note' }), B('th', 'h2', 'In a box', { toggle: true, open: true, parent: 'c' }),
    B('t1', 'p', 'deep', { parent: 'th' })]
  const bmd = exportPage(boxed)
  const bback = parseNote(bmd, 'Plan').blocks
  ok(strip(bback) === strip(boxed), 'a toggle heading inside a callout round-trips inside it', `${bmd}\n${strip(bback)}`)
  const lay = mdLayout(boxed)
  ok(lay[2].indent === lay[1].indent, 'its children sit at its own indent (mdLevelChildren), never nested deeper')
}

// ---- 6. an older build ---------------------------------------------------------------------
console.log('what an older build does with it')
{
  const blocks = [
    B('ro', 'h2', 'Rollout', { toggle: true, open: false }),
    B('r1', 'p', 'week one', { parent: 'ro' }),
    B('r2', 'bullet', 'invite', { parent: 'ro' }),
    B('r3', 'bullet', 'nested', { parent: 'r2' }),
    B('after', 'p', 'After'),
  ]
  const d = doc([page(blocks)])
  const json = JSON.stringify(d)
  const parsed = parseDoc(json)
  ok(parsed.ok, 'the load path accepts a toggle heading')
  if (parsed.ok) {
    const out = parsed.doc.pages[0].blocks
    ok(JSON.stringify(out) === JSON.stringify(blocks),
      'and keeps `toggle`, `open` and every child\'s `parent` verbatim — the same code path an older build re-saves through',
      JSON.stringify(out))
  }

  // AN OLDER BUILD'S RENDERER, its forward pass run with its own question —
  // "does this TYPE open a container?" (render.ts before this change asked
  // exactly SPEC.get(type).container) — over the same blocks.
  const drawOld = (bs: Block[]) => {
    const stack: string[] = []
    const out: Array<{ id: string; depth: number }> = []
    for (const b of bs) {
      while (stack.length && stack[stack.length - 1] !== b.parent) stack.pop()
      out.push({ id: b.id, depth: stack.length })
      if (SPEC.get(b.type)?.container || SPEC.get(b.type)?.list) stack.push(b.id)
    }
    return out
  }
  const drawn = drawOld(blocks)
  ok(JSON.stringify(drawn.map((x) => x.id)) === JSON.stringify(blocks.map((x) => x.id)) &&
    drawn.find((x) => x.id === 'r1')!.depth === 0 && drawn.find((x) => x.id === 'r2')!.depth === 0 &&
    drawn.find((x) => x.id === 'r3')!.depth === 1,
  'an older build draws every child once, at the top level, straight after the heading (a nested item still nests) — a heading with its section',
  JSON.stringify(drawn))

  // AN OLDER IMPORTER reading this build's export: it knows `<details>` as a
  // toggle and runs the summary through the same inlineHtml, which drops the
  // heading tag and keeps the words
  ok(inlineHtml('<h2>Rollout **now**</h2>') === 'Rollout <strong>now</strong>',
    'an older importer reads the summary <h2>…</h2> as the words alone — a toggle with the heading\'s text and its children')

  // the deck and the validator
  const deck = pageToDeck(d, 'pg')
  const all = JSON.stringify(deck)
  ok(all.includes('Rollout') && all.includes('week one') && all.includes('invite'),
    'a page out as slides draws a toggle heading\'s title AND its children (a slide cannot fold, so it shows them)')
  const v = validateDoc(d)
  const bad = v.findings.filter((i) => i.severity === 'error' || i.severity === 'warning')
  ok(!bad.length, 'the agent validator raises nothing about a toggle heading', JSON.stringify(bad))
}

console.log(`\n${checks} checks, ${failures} failed`)
if (failures) process.exit(1)
