#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces BLOCK REFERENCES — the pure half, in node.
//
//   node scripts/test-spaces.mjs blockrefs
//
// (Bundled, not run directly: about.ts and store.ts import extensionless.)
//
// A link to ONE BLOCK is `#p/<page>/<block>` (no new attribute — every build
// since the resolver learned the two-segment form navigates it to the page),
// an embed of one block is an embed with `block`, and Markdown spells both
// Obsidian's way: `[[Page#^id]]`, `![[Page#^id]]`, and ` ^id` on the target.
// This rig holds:
//   1. the href split and the reference read, including a deleted target;
//   2. the backlink index naming the block, and the panel's grouping;
//   3. what the `[[Page#` / `[[Page#^` picker offers;
//   4. an embed of one block: what it shows, its cycle guard, its loop check;
//   5. Markdown OUT: the wikilink, the ` ^id`, and every fallback;
//   6. Markdown IN from an Obsidian vault: ^ids stripped and mapped, links and
//      embeds resolved, collisions, hostile ids, and the round trip;
//   7. extract and graft carrying block links and one-block embeds;
//   8. the stored addition (`block`) surviving a load untouched, and degrading.

import { toMarkdown } from '../spaces/src/about.ts'
import { planImport, parseNote } from '../spaces/src/markdown.ts'
import { Store } from '../spaces/src/store.ts'
import { buildIndex, parseDoc, refTarget, defaultTheme, type Block, type Page, type SpacesDoc } from '../spaces/src/model.ts'
import { viewEmbed, embedLoops, blockOf, parseEmbedLine, embedToMd, EMBED_MAX_DEPTH } from '../spaces/src/embed.ts'
import {
  readRef, blockHref, groupBacklinks, blockRefCounts, refCandidates, linkWords, blockPreview,
  wikiRef, wikiBlockLinks, referencedBlocks, withCaret,
} from '../spaces/src/blockrefs.ts'
import { validateDoc, outlineDoc } from '../spaces/src/agent.ts'
import { extractSpace, planGraft } from '../spaces/src/portable.ts'

let checks = 0
let failures = 0
const ok = (cond: unknown, msg: string, detail?: string): void => {
  checks++
  if (cond) console.log(`  ok    ${msg}`)
  else {
    failures++
    console.log(`  FAIL  ${msg}`)
    if (detail) console.log(detail.split('\n').map((l) => `          ${l}`).join('\n'))
  }
}

const blk = (id: string, type: string, html = '', extra: Record<string, unknown> = {}): Block => ({ id, type, html, ...extra })
const mkDoc = (pages: Page[]): SpacesDoc =>
  ({ format: 'bento/spaces', version: 1, docId: 'rig', title: 'Rig', theme: defaultTheme(), pages } as SpacesDoc)

/** Alpha holds the targets; Beta links and embeds them. */
function fixture(): SpacesDoc {
  return mkDoc([
    { id: 'pa', title: 'Alpha', blocks: [
      blk('a-ov', 'h2', 'Overview'),
      blk('a-p', 'p', 'The decision: ship on <b>Friday</b>.'),
      blk('a-kid', 'bullet', 'a nested reason', { parent: 'a-p' }),
      blk('a-risk', 'h2', 'Risks'),
      blk('a-tbl', 'table', '', { rows: [['Risk', 'Owner'], ['Late', 'Ana']] }),
      blk('a-prop', 'prop', 'Status: open', { key: 'status', value: 'open' }),
      blk('a-empty', 'p', ''),
    ] },
    { id: 'pb', title: 'Beta', blocks: [
      blk('b-1', 'p', 'see <a href="#p/pa/a-p">the decision</a> and again <a href="#p/pa/a-p">here</a>'),
      blk('b-2', 'embed', '<a href="#p/pa/a-p">The decision</a>', { page: 'pa', block: 'a-p' }),
      blk('b-3', 'p', 'the <a href="#p/pa">page</a>, <a href="#p/pa/a-risk">its risks</a> and <a href="#p/pa/gone">a gone one</a>'),
    ] },
    { id: 'pc', title: 'Planning', blocks: [blk('c-1', 'h1', 'Plan heading'), blk('c-2', 'p', 'also links <a href="#p/pa/a-p">it</a>')] },
    { id: 'pd', title: 'Plan', aliases: ['Roadmap'], blocks: [blk('d-1', 'h2', 'Goals'), blk('d-2', 'p', 'Goal words')] },
  ])
}

// ---- 1. the href ------------------------------------------------------------
console.log('\n1. the href, split and read')
{
  const pages = new Set(['p1', 'a/b'])
  const has = (id: string) => pages.has(id)
  ok(JSON.stringify(refTarget('p1', has)) === '{"page":"p1"}', 'a page link names the page and no block')
  ok(JSON.stringify(refTarget('p1/b9', has)) === '{"page":"p1","block":"b9"}', 'page/block splits at the last slash')
  ok(JSON.stringify(refTarget('a/b', has)) === '{"page":"a/b"}', 'an author-supplied page id holding a slash still wins whole')
  ok(refTarget('p1/', has).block === undefined && refTarget('/b', has).block === undefined, 'an empty half is no block')
  ok(blockHref('pa', 'a-p') === '#p/pa/a-p', 'blockHref writes the two-segment form')

  const ix = buildIndex(fixture())
  ok(JSON.stringify(readRef('#p/pa/a-p', ix)) === '{"page":"pa","block":"a-p"}', 'readRef: a live block')
  ok(JSON.stringify(readRef('#p/pa/gone', ix)) === '{"page":"pa","block":"gone","missing":true}',
    'readRef: a DELETED block still names its page, marked missing — the link degrades, it does not die')
  ok(readRef('#p/pa/b-1', ix)?.missing === true, 'readRef: a block that lives on ANOTHER page is not this page\'s block')
  ok(readRef('#p/nope/a-p', ix) === null && readRef('https://x.y', ix) === null && readRef('#p/', ix) === null,
    'readRef: no page, not #p/, empty — null, never a throw')
  ok(readRef('#p/__proto__/toString', ix) === null, 'readRef: prototype names are not pages')
}

// ---- 2. backlinks by block -----------------------------------------------------
console.log('\n2. the backlink index names the block; the panel groups by it')
{
  const doc = fixture()
  const ix = buildIndex(doc)
  const into = ix.backlinks.get('pa') ?? []
  ok(into.some((r) => r.blockId === 'b-1' && r.toBlock === 'a-p'), 'an inline block link backlinks the PAGE and names the block')
  ok(into.some((r) => r.blockId === 'b-2' && r.toBlock === 'a-p'), 'a one-block embed names its block too')
  ok(into.some((r) => r.blockId === 'b-3' && r.toBlock === undefined), 'a plain page link names no block')
  ok(!ix.backlinks.has('pa/a-p'), 'no backlink is keyed on "page/block"')

  const g = groupBacklinks(ix, 'pa')
  ok(g.page.length === 1 && g.page[0].blockId === 'b-3', 'page-level references stand apart from block ones', JSON.stringify(g.page))
  ok(g.blocks.map((x) => x.blockId).join(',') === 'a-p,a-risk,gone', 'groups in PAGE ORDER, a deleted target last', JSON.stringify(g.blocks.map((x) => x.blockId)))
  const ap = g.blocks[0]
  ok(ap.refs.map((r) => r.blockId).join(',') === 'b-1,b-2,c-2', 'a source linking twice counts once', JSON.stringify(ap.refs))
  ok(g.blocks[2].block === undefined && g.blocks[2].refs.length === 1, 'the gone block keeps its references, with no block')
  const counts = blockRefCounts(ix, 'pa')
  ok(counts.get('a-p')?.length === 3 && counts.get('a-risk')?.length === 1 && !counts.has('gone'),
    'the badge counts live blocks only', JSON.stringify([...counts].map(([k, v]) => [k, v.length])))
  ok(groupBacklinks(ix, 'nobody').blocks.length === 0, 'a page nothing links to has no groups')
}

// ---- 3. the picker ---------------------------------------------------------------
console.log('\n3. what [[Page# and [[Page#^ offer')
{
  const doc = fixture()
  ok(refCandidates(doc, 'Alpha', 'pb') === null, 'no # — the ordinary page search, not this')
  const heads = refCandidates(doc, 'Alpha#', 'pb')!
  ok(heads.map((c) => c.label).join('|') === 'Overview|Risks' && heads.every((c) => c.kind === 'heading'), 'Alpha# — its headings, in order')
  ok(refCandidates(doc, 'alpha#ris', 'pb')!.map((c) => c.blockId).join() === 'a-risk', 'case-insensitive page, heading filtered')
  const blocks = refCandidates(doc, 'Alpha#^', 'pb')!
  ok(blocks.every((c) => c.kind === 'block') && !blocks.some((c) => c.blockId === 'a-prop' || c.blockId === 'a-empty'),
    'Alpha#^ — its blocks, never a field value or an empty line', JSON.stringify(blocks.map((c) => c.blockId)))
  ok(blocks.find((c) => c.blockId === 'a-p')?.label === 'The decision: ship on Friday.', 'a block row reads as plain words')
  ok(blocks.find((c) => c.blockId === 'a-tbl')?.label === 'Risk · Owner · Late · Ana', 'a table row reads as its cells')
  ok(refCandidates(doc, 'Alpha#^frid', 'pb')!.map((c) => c.blockId).join() === 'a-p', '#^ filters by the words')
  ok(refCandidates(doc, 'Alpha#^a-ki', 'pb')!.map((c) => c.blockId).join() === 'a-kid', '…or by the start of the id')
  ok(refCandidates(doc, '#^', 'pb')!.every((c) => c.pageId === 'pb'), '#^ alone — the page being edited (Obsidian\'s [[#^)')
  ok(refCandidates(doc, 'Plan#', 'pb')!.every((c) => c.pageId === 'pd'), 'an EXACT title wins over a longer one containing it')
  ok(refCandidates(doc, 'Plann#', 'pb')!.every((c) => c.pageId === 'pc'), '…and a partial name still finds the page')
  ok(refCandidates(doc, 'roadmap#', 'pb', (p) => [p.title, ...(p.aliases ?? [])])!.map((c) => c.blockId).join() === 'd-1', 'an alias names the page too')
  ok(refCandidates(doc, 'toString#^', 'pb')!.length === 0 && refCandidates(doc, '__proto__#', 'pb')!.length === 0,
    'HOSTILE page names find nothing and throw nothing')
  ok(refCandidates(doc, 'Alpha#^', 'pb', undefined, 2)!.length === 2, 'the list is capped')

  ok(linkWords(doc, 'pa', 'a-risk', 'pb') === 'Alpha › Risks' && linkWords(doc, 'pa', 'a-risk', 'pa') === 'Risks',
    'a heading link reads Page › Heading, or the heading on its own page')
  ok(linkWords(doc, 'pa', 'a-p') === 'The decision: ship on Friday.' && linkWords(doc, 'pa', 'a-empty') === 'Alpha' && linkWords(doc, 'pa', 'nope') === 'Alpha',
    'a block link reads as the block\'s words, else the page title')
  ok(blockPreview(blk('x', 'p', 'a &amp; b &lt;c&gt;&nbsp;d &amp;nbsp;')) === 'a & b <c> d &nbsp;', 'a preview decodes entities, a no-break space included, and only once (it is shown as text)')
  ok(blockPreview(blk('x', 'p', 'word '.repeat(40)), 20).length === 20, 'a preview is bounded')
}

// ---- 4. embed one block ---------------------------------------------------------
console.log('\n4. an embed of one block')
{
  const doc = fixture()
  const e = doc.pages[1].blocks[1]
  ok(blockOf(e) === 'a-p' && blockOf(blk('x', 'pagelink', '', { block: 'a-p' })) === undefined, 'blockOf reads embeds only')
  const v = viewEmbed(e, doc, ['pb'])
  ok(v.ok && v.blocks.map((b) => b.id).join() === 'a-p,a-kid' && v.key === 'pa/a-p', 'it shows the block AND its children, keyed page/block', JSON.stringify(v))
  const gone = viewEmbed({ ...e, block: 'gone' }, doc, ['pb'])
  ok(!gone.ok && gone.why === 'no-block' && gone.page?.id === 'pa', 'a deleted block is a named note with a way to the page — not a throw, not the whole page')
  ok(viewEmbed({ ...e, page: 'nope' }, doc, ['pb']).ok === false, 'a missing page is still "missing"')
  // an OLDER build re-pointed this embed with its picker: `page` and `html`
  // moved to Planning, and `block` — a key it never heard of — stayed behind
  const stale = viewEmbed({ ...e, page: 'pc', html: '<a href="#p/pc">Planning</a>' }, doc, ['pb'])
  ok(stale.ok && stale.page.id === 'pc' && stale.blocks.length === 2 && stale.block === undefined,
    'a stale `block` an older build left behind is ignored: the embed shows the page it was re-pointed at', JSON.stringify(stale))

  // the same page may embed its own block — Obsidian's ![[#^id]]
  const self = mkDoc([{ id: 'p', title: 'P', blocks: [blk('x', 'p', 'quote me'), blk('e', 'embed', '', { page: 'p', block: 'x' })] }])
  ok(viewEmbed(self.pages[0].blocks[1], self, ['p']).ok, 'a page embedding ITS OWN block is no loop')
  ok(!embedLoops(self, self.pages[0], self.pages[0].blocks[1]), '…and the validator agrees')
  // an embed inside the block it embeds IS a loop — at render and in the validator
  const inner = mkDoc([{ id: 'p', title: 'P', blocks: [blk('x', 'toggle', 'fold', { open: true }), blk('e', 'embed', '', { page: 'p', block: 'x', parent: 'x' })] }])
  const ie = inner.pages[0].blocks[1]
  const first = viewEmbed(ie, inner, ['p'])
  ok(first.ok && first.key === 'p/x', 'its first level renders (the block is not the whole page)')
  ok(first.ok && viewEmbed(ie, inner, ['p', first.key]).ok === false && (viewEmbed(ie, inner, ['p', first.key]) as { why: string }).why === 'cycle',
    'the repeat is cut as a cycle: page/block is on the chain')
  ok(embedLoops(inner, inner.pages[0], ie), 'embedLoops sees an embed inside its own target')
  // across pages: A's block embeds B whole, and B embeds A's block
  const cross = mkDoc([
    { id: 'A', title: 'A', blocks: [blk('ax', 'p', 'x'), blk('ae', 'embed', '', { page: 'B', parent: 'ax' })] },
    { id: 'B', title: 'B', blocks: [blk('be', 'embed', '', { page: 'A', block: 'ax' })] },
  ])
  ok(embedLoops(cross, cross.pages[1], cross.pages[1].blocks[0]), 'B → A/ax → B: a loop through a whole-page embed')
  const sib = mkDoc([
    { id: 'A', title: 'A', blocks: [blk('ax', 'p', 'x'), blk('ay', 'p', 'y'), blk('ae', 'embed', '', { page: 'B' })] },
    { id: 'B', title: 'B', blocks: [blk('be', 'embed', '', { page: 'A', block: 'ax' })] },
  ])
  ok(!embedLoops(sib, sib.pages[1], sib.pages[1].blocks[0]), 'B → A/ax, which holds no embed: no loop, though A embeds B elsewhere')
  ok(viewEmbed(e, doc, ['a', 'b', 'c', 'd', 'e'].slice(0, EMBED_MAX_DEPTH + 1)).ok === false, 'the depth cap holds for one-block embeds too')

  // the validator
  const bad = fixture()
  bad.pages[1].blocks[1].block = 'gone'
  bad.pages.push({ id: 'pe', title: 'Loop', blocks: [blk('lx', 'toggle', 'f'), blk('le', 'embed', '', { page: 'pe', block: 'lx', parent: 'lx' })] })
  const found = validateDoc(bad).findings
  ok(found.some((f) => f.code === 'no-block' && f.severity === 'warning'), 'validate: an embed of a gone block is a WARNING (it still shows a way there)')
  ok(found.some((f) => f.code === 'missing-block' && f.severity === 'warning'), 'validate: an inline link to a gone block is a warning, not a broken link')
  ok(!found.some((f) => f.code === 'broken-link'), 'validate: no block link is reported as broken while its page exists', JSON.stringify(found.filter((f) => f.code === 'broken-link')))
  ok(found.some((f) => f.code === 'embed-cycle' && (f as { block?: string }).block === 'le'), 'validate: an embed inside its own target is a cycle', JSON.stringify(found.filter((f) => /embed/.test(f.code))))
  ok(!validateDoc(fixture()).findings.some((f) => f.code === 'embed-cycle'), 'validate: the fixture has no cycle')
  const links = outlineDoc(fixture()).tree.find((n) => n.id === 'pb')?.links ?? []
  ok(links.join() === 'pa', 'outline: a block link lists its PAGE id, once', JSON.stringify(links))
}

// ---- 5. Markdown OUT ------------------------------------------------------------
console.log('\n5. Markdown out — Obsidian\'s spelling')
const exportOf = (doc: SpacesDoc): string => toMarkdown(new Store(doc) as never)
{
  const doc = fixture()
  const md = exportOf(doc)
  ok(md.includes('see [[Alpha#^a-p|the decision]] and again [[Alpha#^a-p|here]]'), 'an inline block link is [[Page#^id|words]]', md)
  ok(md.includes('The decision: ship on **Friday**. ^a-p'), 'its target carries ^id at the end of its line', md)
  ok(md.includes('![[Alpha#^a-p]]'), 'a one-block embed is ![[Page#^id]]', md)
  ok(md.includes('[[Alpha#Risks|its risks]]') && /## Risks(?! \^)/.test(md), 'a link to a unique heading is [[Page#Heading]], and the heading carries no ^', md)
  ok(md.includes('[page](#p/pa)'), 'a page link is untouched by this', md)
  ok(md.includes('[a gone one](#p/pa/gone)'), 'a link to a block that does not exist is left as it was, not invented a ^', md)
  ok(md.includes('also links [[Alpha#^a-p|it]]'), 'every page\'s links are rewritten, not only one page\'s', md)

  const d2 = fixture()
  d2.pages[1].blocks.push(blk('b-4', 'p', 'the <a href="#p/pa/a-tbl">table</a>'))
  const md2 = exportOf(d2)
  ok(/\| Late \| Ana \|\n\n\^a-tbl\n/.test(md2), 'a table target takes ^id ALONE on the line after it (a suffix would break a row)', md2)

  const d3 = mkDoc([
    { id: 'pa', title: 'Has [brackets]', blocks: [blk('t', 'p', 'target')] },
    { id: 'pb', title: 'B', blocks: [blk('l', 'p', '<a href="#p/pa/t">x</a>')] },
  ])
  const md3 = exportOf(d3)
  ok(md3.includes('[x](#p/pa/t)') && md3.includes('target {#t}'), 'a title a wikilink cannot spell keeps the old form and {#id}', md3)

  const d4 = mkDoc([
    { id: 'pa', title: 'A', blocks: [blk('t_1', 'p', 'under score')] },
    { id: 'pb', title: 'B', blocks: [blk('l', 'p', '<a href="#p/pa/t_1">x</a>')] },
  ])
  const md4 = exportOf(d4)
  ok(md4.includes('under score {#t_1}') && md4.includes('[x](#p/pa/t_1)'), 'an id Obsidian cannot carry after ^ keeps {#id}', md4)

  const d5 = mkDoc([
    { id: 'pa', title: 'A', blocks: [blk('h1x', 'h2', 'Same'), blk('h2x', 'h2', 'same')] },
    { id: 'pb', title: 'B', blocks: [blk('l', 'p', '<a href="#p/pa/h2x">x</a>')] },
  ])
  const md5 = exportOf(d5)
  ok(md5.includes('[[A#^h2x|x]]') && md5.includes('## same ^h2x'), 'a heading whose name is not unique is linked by ^id', md5)

  ok(wikiBlockLinks('<a href="#p/pa/a-p">a ]] b</a>', fixture()) === '<a href="#p/pa/a-p">a ]] b</a>', 'words that would end a wikilink early keep the old form')
  ok(wikiRef(undefined, 'x') === null, 'wikiRef on no page is null')
  ok([...referencedBlocks(fixture())].sort().join() === 'a-p,a-risk,gone', 'referencedBlocks: links (cells included) and embeds', JSON.stringify([...referencedBlocks(fixture())]))
  ok(JSON.stringify(withCaret(blk('c', 'code', 'x'), ['```', 'x', '```'], false)) === 'null', 'a nested fence takes no ^ (the caller writes {#id})')
  ok(embedToMd('T', undefined, 'b1') === '![[T#^b1]]' && embedToMd('T', 'Sec') === '![[T#Sec]]', 'embedToMd spells both kinds')
}

// ---- 6. Markdown IN — an Obsidian vault -----------------------------------------------
console.log('\n6. Markdown in — an Obsidian vault')
{
  const vault = [
    { path: 'V/Note.md', text: [
      '# Note', '',
      'The paragraph to quote. ^quote-me', '',
      '- first item ^item1',
      '  - nested', '',
      '## A heading ^head', '',
      '| a | b |', '| --- | --- |', '| 1 | 2 ^not-an-id |', '',
      '^tbl', '',
      '```js', 'x = y ^not-in-code', '```', '',
      'An Obsidian random id. ^1a2b3c', '',
      'Same-note link to [[#^item1]] and [[#A heading]].', '',
      'Proto ^constructor', '',
      'Under ^a_b', '',
      'e = mc ^2 is an anchor in Obsidian too',
    ].join('\n') },
    { path: 'V/Other.md', text: [
      '# Other', '',
      'Quote: [[Note#^quote-me]] and [[Note#^quote-me|aliased]] and [[Note#A heading]] and [[Note#^missing]].', '',
      '![[Note#^quote-me]]', '',
      '![[Note#^missing]]', '',
      '![[Note#^tbl]]', '',
      'Mine too. ^quote-me', '',
      'Back to [[#^quote-me]] and the digits [[Note#^1a2b3c]].',
    ].join('\n') },
  ]
  const plan = planImport(vault, { rootTitle: 'V', idTaken: (id) => id === 'item1' })
  const note = plan.pages.find((p) => p.title === 'Note')!
  const other = plan.pages.find((p) => p.title === 'Other')!
  const all = plan.pages.flatMap((p) => p.blocks)
  const htmlOf = (p: Page) => p.blocks.map((b) => String(b.html ?? '')).join('\n')

  const q = note.blocks.find((b) => String(b.html).startsWith('The paragraph'))!
  ok(q.html === 'The paragraph to quote.' && q.id === 'quote-me', '` ^quote-me` is gone from the words, and became the block\'s id', JSON.stringify(q))
  const item = note.blocks.find((b) => b.html === 'first item')!
  ok(item && item.id !== 'item1', 'an id the space already uses is not taken — the block keeps a fresh one', JSON.stringify(item))
  const head = note.blocks.find((b) => b.type === 'h2')!
  ok(head.html === 'A heading' && head.id === 'head', 'a heading\'s ^id comes off it too')
  const tbl = note.blocks.find((b) => b.type === 'table')!
  ok(tbl.id === 'tbl', 'a ^id alone on the line after a table names the table', JSON.stringify(tbl))
  ok(JSON.stringify(tbl.rows).includes('2 ^not-an-id'), 'a caret inside a table row is content', JSON.stringify(tbl.rows))
  ok(note.blocks.some((b) => b.type === 'code' && String(b.html).includes('^not-in-code')), 'a caret inside a fence is content')
  const rnd = note.blocks.find((b) => String(b.html).startsWith('An Obsidian'))!
  ok(rnd.html === 'An Obsidian random id.' && rnd.id !== '1a2b3c', 'a digit-first ^id is stripped and mapped, not made an id', JSON.stringify(rnd))
  const proto = note.blocks.find((b) => String(b.html).startsWith('Proto'))!
  ok(proto.html === 'Proto' && proto.id !== 'constructor', 'HOSTILE ^constructor: stripped, never an id')
  ok(note.blocks.some((b) => b.html === 'Under ^a_b'), 'a ^name Obsidian could not write (underscore) is not an id — it stays words')
  ok(note.blocks.some((b) => b.html === 'e = mc ^2 is an anchor in Obsidian too'), 'a caret mid-line is words')
  ok(!/\^(quote-me|item1|head|tbl|1a2b3c|constructor)\b/.test(htmlOf(note).replace(/#\^/g, '')), 'no ^id is left as visible text', htmlOf(note))

  const same = note.blocks.find((b) => String(b.html).startsWith('Same-note'))!
  ok(same.html === `Same-note link to <a href="#p/${note.id}/${item.id}">first item</a> and <a href="#p/${note.id}/${head.id}">A heading</a>.`,
    '[[#^id]] and [[#Heading]] link within the same note, reading as words rather than addresses', same.html)

  const o = htmlOf(other)
  ok(o.includes(`<a href="#p/${note.id}/quote-me">Note</a>`), '[[Note#^quote-me]] → a link to that block, shown as the note\'s name', o)
  ok(o.includes(`<a href="#p/${note.id}/quote-me">aliased</a>`), '…with |alias, shown as the alias')
  ok(o.includes(`<a href="#p/${note.id}/${head.id}">Note#A heading</a>`), '[[Note#Heading]] → a link to the heading block')
  ok(o.includes(`<a href="#p/${note.id}">Note</a>`), '[[Note#^missing]] → the page, never a dead link')
  const embeds = other.blocks.filter((b) => b.type === 'embed')
  ok(embeds.length === 2 && embeds[0].page === note.id && embeds[0].block === 'quote-me' && embeds[0].anchor === undefined,
    '![[Note#^quote-me]] → an embed of that block', JSON.stringify(embeds))
  ok(embeds[1].page === note.id && embeds[1].block === 'tbl', '![[Note#^tbl]] → an embed of the table')
  const lost = other.blocks.find((b) => String(b.html).includes('#p/') && b.type === 'p' && !String(b.html).includes('Quote') && !String(b.html).includes('Back'))
  ok(lost && lost.type === 'p' && lost.block === undefined && String(lost.html).includes(`#p/${note.id}"`),
    '![[Note#^missing]] → a paragraph linking the page, not an embed of all of it', JSON.stringify(lost))
  const mine = other.blocks.find((b) => b.html === 'Mine too.')!
  ok(mine && mine.id !== 'quote-me', 'COLLISION: a second note\'s ^quote-me cannot take the id…', JSON.stringify(mine))
  const back = other.blocks.find((b) => String(b.html).startsWith('Back'))!
  ok(String(back.html).includes(`#p/${other.id}/${mine.id}`), '…but its own [[#^quote-me]] still lands on ITS block', back.html)
  ok(String(back.html).includes(`#p/${note.id}/${rnd.id}`), 'a digit-first ^id resolves through the mapping', back.html)
  ok(new Set(all.map((b) => b.id)).size === all.length, 'every id in the import is unique')

  const parsed = parseNote('# T ^tid\n\npara ^p1\n', 'T')
  ok(parsed.title === 'T' && parsed.blocks[0].id === 'p1' && parsed.carets?.get('p1') === parsed.blocks[0], 'the title line sheds a ^ too; carets map names to blocks')
  ok(JSON.stringify(parseEmbedLine('![[Note#^abc123]]')) === '{"target":"Note","block":"abc123"}', 'parseEmbedLine reads a ^block, never as a section')
  ok(parseEmbedLine('![[Note#^bad id]]')?.block === undefined, '…and only an Obsidian-shaped one')
}

// ---- the round trip ---------------------------------------------------------------
console.log('\n6b. out and back in')
{
  const doc = fixture()
  const md = exportOf(doc)
  // one note per page, as a vault would hold them
  const parts = md.split(/\n(?=# )/).map((s) => s.trim()).filter(Boolean)
  const files = parts.map((text) => ({ path: `V/${/^# (.+)$/m.exec(text)![1]}.md`, text }))
  const plan = planImport(files, { rootTitle: 'V' })
  const alpha = plan.pages.find((p) => p.title === 'Alpha')!
  const beta = plan.pages.find((p) => p.title === 'Beta')!
  const target = alpha.blocks.find((b) => String(b.html).startsWith('The decision'))!
  ok(target.id === 'a-p' && !/\^/.test(String(target.html)), 'the target comes back with ITS id and no ^ in its words', JSON.stringify(target))
  ok(String(beta.blocks[0].html).includes(`href="#p/${alpha.id}/a-p"`), 'the link comes back as a link to that block', String(beta.blocks[0].html))
  const emb = beta.blocks.find((b) => b.type === 'embed')
  ok(emb?.page === alpha.id && emb?.block === 'a-p', 'the one-block embed comes back as one', JSON.stringify(emb))
  const risk = alpha.blocks.find((b) => b.type === 'h2' && b.html === 'Risks')!
  ok(String(beta.blocks.find((b) => String(b.html).includes('its risks'))?.html).includes(`#p/${alpha.id}/${risk.id}`), 'the heading link lands on the heading')
}

// ---- 7. extract and graft -----------------------------------------------------------
console.log('\n7. extract and graft carry block references')
{
  const doc = fixture()
  doc.pages[1].parent = 'pa'
  const ex = extractSpace(doc, 'pa', { subtree: true, docId: 'x' } as never).doc
  const b1 = ex.pages.find((p) => p.id === 'pb')!.blocks[0]
  ok(String(b1.html).includes('href="#p/pa/a-p"'), 'extract: a block link whose page travels is kept', String(b1.html))
  const only = extractSpace(fixture(), 'pb', { subtree: false, docId: 'y' } as never).doc
  const cut = only.pages[0].blocks
  ok(String(cut[0].html).includes('[[Alpha') && !String(cut[0].html).includes('#p/pa'), 'extract: one whose page stays behind becomes the [[title]] text', String(cut[0].html))
  ok(cut[1].type === 'p' && cut[1].block === undefined && cut[1].page === undefined, 'extract: a one-block embed left behind is text, with no half-set fields', JSON.stringify(cut[1]))

  // graft into a host that already uses a-p, so the arriving block is renamed
  const host = mkDoc([{ id: 'h', title: 'Host', blocks: [blk('a-p', 'p', 'host owns this id')] }])
  const g = planGraft(host, fixture(), { under: 'h' })
  const ga = g.pages.find((p) => p.title === 'Alpha')!
  const gb = g.pages.find((p) => p.title === 'Beta')!
  const moved = ga.blocks.find((b) => String(b.html).startsWith('The decision'))!
  ok(moved.id !== 'a-p', 'graft: the colliding block id is renamed')
  ok(String(gb.blocks[0].html).includes(`href="#p/${ga.id}/${moved.id}"`), 'graft: the block link follows BOTH renames', String(gb.blocks[0].html))
  ok(gb.blocks[1].page === ga.id && gb.blocks[1].block === moved.id, 'graft: the one-block embed follows too', JSON.stringify(gb.blocks[1]))
}

// ---- 8. the format addition ------------------------------------------------------------
console.log('\n8. the stored addition — `block` on an embed')
{
  const json = JSON.stringify(fixture())
  const r = parseDoc(json)
  ok(r.ok && (r as { doc: SpacesDoc }).doc.pages[1].blocks[1].block === 'a-p', 'parseDoc keeps `block` (unknown fields are preserved by every build)')
  const re = r.ok ? JSON.parse(JSON.stringify(r.doc)) as SpacesDoc : null
  ok(re?.pages[1].blocks[1].block === 'a-p' && String(re?.pages[1].blocks[1].html).includes('#p/pa/a-p'),
    'and writes it back, with the html fallback linking the block — what a build without `block` renders and follows')
  // What a build WITHOUT the key does: it reads `page` and `anchor` only. Shown
  // by dropping `block` from a copy — the whole source page, attributed, never a
  // blank and never a different page.
  const old = { ...fixture().pages[1].blocks[1] }
  delete old.block
  const v = viewEmbed(old, fixture(), ['pb'])
  ok(v.ok && v.page.id === 'pa' && v.blocks.length === fixture().pages[0].blocks.length,
    'an older reader shows the whole SOURCE page under the same header — more than was asked, nothing lost')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
