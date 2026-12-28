#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Structured paste and copy out (spaces/src/paste.ts): the parts that are
// pure, asserted in node.
//
//   node scripts/test-spaces-paste.ts
//
// What a clipboard turns into is a question with a right answer per input,
// and a wrong answer is SILENT — a list that arrives as one paragraph, a link
// that lost its address, a heading eaten as a page title, a `javascript:`
// href that made it into a file someone will mail. So this pins:
//
//  - when plain text is read as Markdown, and when it is NOT (the negative
//    cases are the point: a sentence with two asterisks stays a sentence);
//  - Markdown → blocks through the importer's own parser, with the two traps
//    a paste is not a file: a leading `# Heading` is a heading, not the page
//    title, and a leading `---` is a divider, not front matter;
//  - nothing is fetched: a web picture becomes a link, a `data:` one a block;
//  - the bento flavour is REBUILT: fresh ids, parents re-pointed, a per-type
//    field allowlist, hostile values (`javascript:`, remote pictures, unknown
//    types, `__proto__`) refused, comments never carried;
//  - the splice — where pasted blocks land relative to the caret — and the
//    cut, both of which run inside ONE commit, so what they leave behind is
//    what one ⌘Z undoes;
//  - the caps: a paste of fifty thousand lines ends in LIMITS.blocks blocks.
//
// The html walker needs a DOM parser, so its corpus (Google Docs, Word,
// GitHub, Notion, hostile markup) runs in Chromium, in
// scripts/test-spaces-paste-browser.mjs, against the browser's own parser.

import {
  looksLikeMarkdown, fromPlain, fromMarkdown, fromText, fromInternal, toInternal, toMarkdown,
  spliceInto, cutBlocks, sliceHtml, mergeFootnotes, withDescendants, copyOf, LIMITS,
  CARRY, NOT_CARRIED, tidyColumns,
} from '../spaces/src/paste.ts'
import { htmlToMd } from '../spaces/src/marks.ts'
import type { Block, Page, SpacesDoc } from '../spaces/src/model.ts'

let failures = 0
let checks = 0
function ok(cond: unknown, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
}
const eq = (a: unknown, b: unknown, msg: string) => {
  const ja = JSON.stringify(a), jb = JSON.stringify(b)
  ok(ja === jb, `${msg}\n        got      ${ja}\n        expected ${jb}`)
}
/** Blocks with ids replaced by their index, so a shape can be compared. */
function shape(blocks: Block[]): Array<Record<string, unknown>> {
  return blocks.map((b) => {
    const o: Record<string, unknown> = { ...b }
    delete o.id
    if (b.parent) o.parent = blocks.findIndex((x) => x.id === b.parent)
    return o
  })
}
const mdCtx = { titleOf: () => undefined, rowsOf: () => [], inline: htmlToMd }

// ---- detection --------------------------------------------------------------
console.log('\nlooksLikeMarkdown — block syntax decides, inline syntax only when unambiguous')
ok(looksLikeMarkdown('# Notes\nbody'), 'a heading')
ok(looksLikeMarkdown('intro\n- one\n- two'), 'a list')
ok(looksLikeMarkdown('```js\nx\n```'), 'a fence')
ok(looksLikeMarkdown('- [ ] task\n- [x] done'), 'task items')
ok(looksLikeMarkdown('| a | b |\n|---|---|\n| 1 | 2 |'), 'a pipe table')
ok(looksLikeMarkdown('see [the docs](https://example.com) first\nthen this'), 'a web link')
ok(looksLikeMarkdown('> quoted\n> more'), 'a quote')
ok(!looksLikeMarkdown('Dear Ana,\nthe meeting moved to 3pm.\nBest'), 'a letter is not Markdown')
ok(!looksLikeMarkdown('2*3*4 = 24\nand 5*5 = 25\nok'), 'arithmetic asterisks are not emphasis')
ok(!looksLikeMarkdown('snake_case_names\nand_more_of_them\nthird line'), 'underscores in identifiers are not emphasis')
ok(!looksLikeMarkdown('Price: $5 - $10\nsecond line\nthird line'), 'a dash inside a line is not a list')
ok(!looksLikeMarkdown('#hashtag at the start\nsecond\nthird'), 'a #tag is not a heading')

// ---- plain -------------------------------------------------------------------
console.log('\nfromPlain — one paragraph per line, text stays text')
{
  const r = fromPlain('first line\n\n  \nsecond <b>not bold</b>\nsee https://example.com/a?b=1, ok\r\nlast')
  eq(r.blocks.map((b) => b.type), ['p', 'p', 'p', 'p'], 'blank lines are skipped, every other line is a paragraph')
  eq(r.blocks[1].html, 'second &lt;b&gt;not bold&lt;/b&gt;', 'markup in plain text is text')
  eq(r.blocks[2].html, 'see <a href="https://example.com/a?b=1">https://example.com/a?b=1</a>, ok', 'a bare web address becomes a link, trailing comma left out')
  const js = fromPlain('click javascript:alert(1) now\nline two')
  ok(!js.blocks.some((b) => /href/.test(b.html ?? '')), 'javascript: in plain text is never a link')
  const big = fromPlain(Array.from({ length: 50_000 }, (_, i) => `line ${i}`).join('\n'))
  eq(big.blocks.length, LIMITS.blocks, `fifty thousand lines stop at LIMITS.blocks (${LIMITS.blocks})`)
  ok(big.truncated === true, '…and say so')
}

// ---- markdown ------------------------------------------------------------------
console.log('\nfromMarkdown — the importer\'s parser, minus what a paste is not')
{
  const md = [
    '# Heading', '', 'Some **bold**, *it*, `code`, ~~gone~~ and [a link](https://x.example).', '',
    '- one', '  - nested', '- [x] done', '- [ ] open', '', '1. first', '2. second', '',
    '```py', 'print("<hi>")', '', 'x = 1', '```', '', '> quoted', '', '---', '',
    '| a | b |', '|---|:-:|', '| 1 | **2** |', '', 'tail',
  ].join('\n')
  const r = fromMarkdown(md)
  eq(r.blocks.map((b) => b.type),
    ['h1', 'p', 'bullet', 'bullet', 'todo', 'todo', 'number', 'number', 'code', 'quote', 'divider', 'table', 'p'],
    'every construct is its block type')
  eq(r.blocks[0].html, 'Heading', 'a leading # heading is a HEADING, not eaten as a page title')
  eq(r.blocks[1].html, 'Some <strong>bold</strong>, <em>it</em>, <code>code</code>, <s>gone</s> and <a href="https://x.example">a link</a>.', 'inline marks')
  eq(r.blocks[3].parent, r.blocks[2].id, 'an indented item nests under the one above it')
  eq([r.blocks[4].done, r.blocks[5].done], [true, false], 'task state')
  eq([r.blocks[8].lang, r.blocks[8].html], ['py', 'print("&lt;hi&gt;")\n\nx = 1'], 'a fence keeps its language, its blank line and its text as text')
  eq(r.blocks[11].rows, [['a', 'b'], ['1', '<strong>2</strong>']], 'a pipe table is a table block')
  eq(r.blocks[11].colAlign, ['', 'center'], '…with its alignment')
  const fm = fromMarkdown('---\n\ntext between\n\n---\n')
  eq(fm.blocks.map((b) => b.type), ['divider', 'p', 'divider'], 'a leading --- is a divider, not front matter')
  const pics = fromMarkdown('![remote](https://cdn.example/a.png)\n\n![local](data:image/png;base64,iVBORw0KGgo=)\n\n![rel](img/x.png)')
  eq(pics.blocks.map((b) => b.type), ['p', 'image', 'p'], 'only a data: picture becomes an image block')
  eq(pics.blocks[0].html, '<a href="https://cdn.example/a.png">remote</a>', 'a web picture is a link to it, never loaded')
  ok(pics.remoteImages === 1, '…and is counted for the notice')
  ok(!pics.blocks.some((b) => String(b.src ?? '').startsWith('http')), 'no image block anywhere points at the web')
  const ids = fromMarkdown('para {#taken}\n\n- item {#also}')
  ok(ids.blocks.every((b) => b.id !== 'taken' && b.id !== 'also'), 'an id the text carries is never claimed: fresh ids always')
  const wiki = fromMarkdown('See [[Home]] and [[Nowhere]].\n\n[[home]]\n\n![[Home]]', {
    pageByName: (n) => (n.toLowerCase() === 'home' ? 'p-home' : undefined), pageExists: (id) => id === 'p-home',
  })
  eq(wiki.blocks[0].html, 'See <a href="#p/p-home">Home</a> and [[Nowhere]].', 'a wikilink to a page this space has links; a dangling one stays as written')
  eq([wiki.blocks[1].type, wiki.blocks[1].page], ['pagelink', 'p-home'], 'a wikilink alone on its line is a page card')
  eq([wiki.blocks[2].type, wiki.blocks[2].page], ['embed', 'p-home'], 'an ![[embed]] of a page this space has is an embed')
  const notes = fromMarkdown('Text with a note[^1].\n\n[^1]: The note.')
  eq(notes.footnotes, { 1: 'The note.' }, 'footnote definitions are taken out as notes')
  eq(notes.blocks.length, 1, '…and not left behind as paragraphs')
}

console.log('\nfromMarkdown — hostile text')
{
  const r = fromMarkdown([
    '[click](javascript:alert(1)) and [data](data:text/html,<script>alert(1)</script>)',
    '',
    '<script>alert(1)</script> <img src=x onerror="alert(1)"> <a href="javascript:x">raw</a> <b onclick="x">b</b>',
    '',
    '- [ok](https://fine.example)',
  ].join('\n'))
  const all = JSON.stringify(r.blocks)
  ok(!/javascript:/i.test(all.replace(/\[click\]\(javascript:alert\(1\)\)/, '')), 'no javascript: href survives (the author\'s markdown text may keep the words)')
  ok(!/href="javascript/i.test(all) && !/href="data:/i.test(all), 'no javascript: or data: link')
  ok(!/<script|onerror|onclick|<img/i.test(all), 'no script, no handler, no raw img')
  ok(/<strong>b<\/strong>/.test(all), 'an allowed raw tag keeps its meaning, never its attributes')
}

console.log('\nfromText — picks the path')
eq(fromText('just one line').blocks.map((b) => b.type), ['p'], 'one line, one paragraph')
eq(fromText('## Plan\nwords').blocks.map((b) => b.type), ['h2', 'p'], 'Markdown is read as Markdown')

// ---- the bento flavour ------------------------------------------------------------
console.log('\nbento flavour — lossless between two spaces, rebuilt on the way in')
const doc = {
  format: 'bento/spaces', version: 1, docId: 'doc-a', title: 'A', theme: {} as never,
  pages: [{ id: 'pa', title: 'Target', blocks: [] }],
  assets: { k1: 'data:image/png;base64,iVBORw0KGgo=' },
  footnotes: { n1: 'A <em>note</em>.' },
} as unknown as SpacesDoc
const source: Block[] = [
  { id: 's1', type: 'h2', html: 'Title' },
  { id: 's2', type: 'todo', html: 'Task[^n1]', done: true, comments: [{ id: 'c', author: 'x', at: '', text: 'private' }] },
  { id: 's3', type: 'bullet', html: 'child', parent: 's2' },
  { id: 's4', type: 'code', html: 'a &lt; b', lang: 'ts' },
  { id: 's5', type: 'callout', html: 'Careful', tone: 'warning', icon: '🎉' },
  { id: 's6', type: 'table', html: '', rows: [['h', 'i'], ['1', '<strong>2</strong>']], colAlign: ['', 'right'], header: false },
  { id: 's7', type: 'image', html: '', src: 'asset:k1', alt: 'pic', width: 50 },
  { id: 's8', type: 'link', html: '', url: 'https://example.com', title: 'Ex', desc: 'd' },
  { id: 's9', type: 'toggle', html: 'Fold', open: false },
  { id: 's10', type: 'pagelink', html: '', page: 'pa' },
  { id: 's11', type: 'divider', html: '' },
]
{
  const json = toInternal(source, doc)
  ok(!json.includes('private'), 'review threads never go onto the clipboard')
  ok(!json.includes('doc-a') && !('from' in JSON.parse(json)), 'nor the space\'s docId: a stable fingerprint every app could read')
  const r = fromInternal(json, { pageExists: (id) => id === 'pa' })!
  ok(!!r, 'the flavour reads back')
  eq(r.blocks.map((b) => b.type), source.map((b) => b.type), 'every type comes back as itself')
  ok(r.blocks.every((b, i) => b.id !== source[i].id), 'every id is fresh')
  eq(r.blocks[2].parent, r.blocks[1].id, 'a parent is re-pointed to the fresh id')
  eq([r.blocks[1].done, r.blocks[3].lang, r.blocks[4].tone, r.blocks[4].icon, r.blocks[8].open], [true, 'ts', 'warning', '🎉', false], 'per-type fields travel')
  eq([r.blocks[5].rows, r.blocks[5].colAlign, r.blocks[5].header], [[['h', 'i'], ['1', '<strong>2</strong>']], ['', 'right'], false], 'a table travels whole')
  eq([r.blocks[6].src, r.blocks[6].width, r.assets], ['asset:k1', 50, { k1: 'data:image/png;base64,iVBORw0KGgo=' }], 'an embedded picture travels with its bytes')
  eq([r.blocks[7].url, r.blocks[7].html], ['https://example.com', '<a href="https://example.com">Ex</a> — d'], 'a link card, with its readable fallback rewritten')
  eq(r.blocks[9].page, 'pa', 'a page card to a page this space has stays a card')
  eq(r.footnotes, { n1: 'A <em>note</em>.' }, 'the footnotes it cites travel')
  ok(!JSON.stringify(r.blocks).includes('comments'), 'no comments field on the way in either')
  const md = toMarkdown(r.blocks, mdCtx)
  ok(md.includes('## Title\n\n- [x] Task[^n1]\n  - child\n\n```ts\na < b\n```'), 'Markdown out: tight list, nested child, fenced code')
}
{
  const hostile = JSON.stringify({
    bento: 'spaces-blocks', v: 1,
    blocks: [
      { id: 'x1', type: 'link', url: 'javascript:alert(1)', title: 'bad' },
      { id: 'x2', type: 'image', src: 'https://tracker.example/p.png', alt: 'pixel' },
      { id: 'x3', type: 'image', src: 'asset:missing' },
      { id: 'x4', type: 'view', html: 'A board', source: 'everything', filter: [{ x: 1 }] },
      { id: 'x5', type: 'p', html: '<a href="javascript:alert(1)">js</a><a href="https://ok.example" onclick="x">ok</a>' },
      { id: 'x6', type: 'p', html: 'kid', parent: 'x99' },
      { id: 'x7', type: 'p', html: 'loop', parent: 'x7' },
      { id: 'x8', type: 'callout', html: 'c', tone: 'warning"><script>', icon: '<img src=x>' },
      { id: 'x9', type: 'pagelink', page: 'elsewhere', html: 'Other page' },
      { id: 'x10', type: 'todo', html: 'x', done: 'yes', PROTO: { polluted: true }, constructor: 'bad' },
      { id: 'x11', type: 'code', html: '<b>not</b> markup', lang: 'js" onload="x' },
      { id: 'x12', type: 'table', rows: [['<a href="javascript:x">c</a>']], cols: ['big'] },
    ],
  }).replace('"PROTO"', '"__proto__"')
  ok(hostile.includes('"__proto__"'), 'the payload really carries a __proto__ key')
  const r = fromInternal(hostile, { pageExists: () => false })!
  const all = JSON.stringify(r.blocks)
  ok(!/javascript/i.test(all), 'no javascript: anywhere')
  ok(!/tracker\.example/.test(r.blocks.map((b) => b.src ?? '').join(' ')), 'a remote picture is not an image source')
  ok(!r.blocks.some((b) => b.type === 'view'), 'a type outside the allowlist arrives as text')
  ok(r.blocks.some((b) => b.type === 'p' && b.html === 'A board'), '…its readable fallback, kept')
  ok(!/source|filter/.test(all), '…and none of its fields')
  ok(!r.blocks.some((b) => b.parent), 'a parent that is not an earlier block of the paste is dropped')
  const c = r.blocks.find((b) => b.type === 'callout')!
  ok(c.tone === undefined && c.icon === undefined, 'a tone or icon that is not a plain word is refused')
  ok(!r.blocks.some((b) => b.type === 'pagelink'), 'a page card to a page this space lacks is text')
  const t = r.blocks.find((b) => b.type === 'todo')!
  ok(t.done === undefined && !Object.hasOwn(t, 'constructor') && !Object.hasOwn(t, '__proto__')
    && (t as Record<string, unknown>).polluted === undefined && ({} as Record<string, unknown>).polluted === undefined,
  'wrong-typed and prototype keys are not taken, and nothing is polluted')
  const code = r.blocks.find((b) => b.type === 'code')!
  eq([code.html, code.lang], ['not markup', undefined], 'a code block is text; a language that is not a word is refused')
  eq(fromInternal('{"bento":"spaces-blocks","v":2,"blocks":[]}'), null, 'an unknown version is not read')
  eq(fromInternal('not json'), null, 'junk is not read')
  eq(fromInternal(JSON.stringify({ bento: 'spaces-blocks', v: 1, blocks: Array.from({ length: 5000 }, () => ({ type: 'p', html: 'x' })) }))!.blocks.length, LIMITS.blocks, 'a huge payload stops at LIMITS.blocks')
}

// ---- the splice -------------------------------------------------------------------
console.log('\nspliceInto — where the blocks land')
const pageOf = (...blocks: Block[]): Page => ({ id: 'pg', title: 't', blocks })
const P = (html: string, extra: Partial<Block> = {}): Block => ({ id: `n-${Math.random().toString(36).slice(2, 8)}`, type: 'p', html, ...extra })
{
  // one line of prose into a line with text: inline at the caret
  const t = P('Hello world', { id: 't' })
  const pg = pageOf(t)
  const at = spliceInto(pg, t, 'Hello ', 'world', [P('<strong>big</strong> ')])
  eq(pg.blocks.map((b) => b.html), ['Hello <strong>big</strong> world'], 'one paragraph is inserted inline')
  eq(at, { id: 't', offset: 10 }, 'the caret lands after it')
}
{
  // into an empty line: it becomes the first block
  const t = P('', { id: 't', type: 'bullet', parent: 'up' })
  const up = P('owner', { id: 'up', type: 'bullet' })
  const pg = pageOf(up, t)
  const pasted = [P('Head', { type: 'h2' }), P('body')]
  const at = spliceInto(pg, t, '', '', pasted)
  eq(shape(pg.blocks), [
    { type: 'bullet', html: 'owner' },
    { type: 'h2', html: 'Head', parent: 0 },
    { type: 'p', html: 'body', parent: 0 },
  ], 'an empty line takes the first block\'s type and keeps its id and place')
  eq(pg.blocks[1].id, 't', '…its id is kept')
  eq(at, { id: pasted[1].id, offset: 4 }, 'the caret lands at the end of the last block')
}
{
  // at the start of a line with text: above it
  const t = P('existing', { id: 't', type: 'h3' })
  const pg = pageOf(t)
  spliceInto(pg, t, '', 'existing', [P('a'), P('b')])
  eq(pg.blocks.map((b) => [b.type, b.html]), [['p', 'a'], ['p', 'b'], ['h3', 'existing']], 'blocks go in above the line')
}
{
  // in the middle: split; a leading paragraph joins the first half, the second half joins the last block
  const t = P('Start end', { id: 't' })
  const pg = pageOf(t, P('after'))
  const pasted = [P('one'), P('Two', { type: 'h2' }), P('three')]
  const at = spliceInto(pg, t, 'Start ', 'end', pasted)
  eq(pg.blocks.map((b) => [b.type, b.html]), [['p', 'Start one'], ['h2', 'Two'], ['p', 'threeend'], ['p', 'after']], 'split at the caret, edges joined')
  eq(at, { id: pasted[2].id, offset: 5 }, 'the caret lands between the pasted text and the rest of the line')
}
{
  // the tail stays a line of its own kind when the last block is not prose
  const t = P('Item tail', { id: 't', type: 'todo', done: true })
  const pg = pageOf(t)
  spliceInto(pg, t, 'Item ', 'tail', [P('x', { type: 'code' }), P('y', { type: 'divider' })])
  eq(pg.blocks.map((b) => [b.type, b.html, b.done]), [['todo', 'Item ', true], ['code', 'x', undefined], ['divider', 'y', undefined], ['todo', 'tail', false]], 'the rest of a to-do is a fresh, unticked to-do')
}
{
  // a nested paste keeps its own nesting under the target's parent
  const up = P('owner', { id: 'up', type: 'bullet' })
  const t = P('ab', { id: 't', type: 'bullet', parent: 'up' })
  const pg = pageOf(up, t)
  const a = P('x', { type: 'bullet' })
  const b = P('y', { type: 'bullet', parent: a.id })
  spliceInto(pg, t, 'ab', '', [a, b])
  eq(shape(pg.blocks), [
    { type: 'bullet', html: 'owner' }, { type: 'bullet', html: 'ab', parent: 0 },
    { type: 'bullet', html: 'x', parent: 0 }, { type: 'bullet', html: 'y', parent: 2 },
  ], 'pasted top-level blocks are siblings of the target, their own children stay theirs')
}
{
  // into a callout the blocks go IN, like ⏎
  const c = P('Note', { id: 'c', type: 'callout', tone: 'note' })
  const kid = P('existing child', { parent: 'c' })
  const pg = pageOf(c, kid)
  spliceInto(pg, c, 'Note', '', [P('Head', { type: 'h2' }), P('more')])
  eq(shape(pg.blocks), [
    { type: 'callout', html: 'Note', tone: 'note' }, { type: 'h2', html: 'Head', parent: 0 },
    { type: 'p', html: 'more', parent: 0 }, { type: 'p', html: 'existing child', parent: 0 },
  ], 'a paste in a callout lands inside it, first')
}
{
  // after the target's own children, never between it and them
  const t = P('parent', { id: 't', type: 'bullet' })
  const kid = P('kid', { type: 'bullet', parent: 't' })
  const pg = pageOf(t, kid)
  spliceInto(pg, t, 'parent', '', [P('A', { type: 'h3' }), P('B', { type: 'h3' })])
  eq(pg.blocks.map((b) => b.html), ['parent', 'kid', 'A', 'B'], 'blocks go after the line\'s own children')
}
{
  // plain lines into the middle of a list item are items of that list
  const t = P('Hello world', { id: 't', type: 'bullet' })
  const pg = pageOf(t)
  const pasted = [P('one'), P('two'), P('three')]
  const at = spliceInto(pg, t, 'Hello', ' world', pasted)
  eq(pg.blocks.map((b) => [b.type, b.html]), [['bullet', 'Helloone'], ['bullet', 'two'], ['bullet', 'three world']],
    'three lines into a bullet are three bullets, the line\'s halves joined to the first and last')
  eq(at, { id: pasted[2].id, offset: 5 }, '…and the caret lands after the pasted words')
}
{
  // …and into an empty to-do, unticked to-dos
  const t = P('', { id: 't', type: 'todo', done: false })
  const pg = pageOf(t)
  spliceInto(pg, t, '', '', [P('one'), P('two')])
  eq(pg.blocks.map((b) => [b.type, b.html, b.done]), [['todo', 'one', false], ['todo', 'two', false]], 'lines into an empty to-do are to-dos')
}
{
  // a paste with its own structure keeps it, even in a list item
  const t = P('Item', { id: 't', type: 'bullet' })
  const pg = pageOf(t)
  spliceInto(pg, t, 'Item', '', [P('Head', { type: 'h2' }), P('body')])
  eq(pg.blocks.map((b) => b.type), ['bullet', 'h2', 'p'], 'a heading and its paragraph stay a heading and a paragraph')
}
{
  // the rest of a heading joins a pasted PARAGRAPH, not a second heading
  const t = P('Hello world', { id: 't', type: 'h2' })
  const pg = pageOf(t)
  spliceInto(pg, t, 'Hello', ' world', [P('one'), P('two')])
  eq(pg.blocks.map((b) => [b.type, b.html]), [['h2', 'Helloone'], ['p', 'two world']], 'one¶two into a heading leaves "two world" a paragraph')
}
{
  // an empty canvas card keeps where it sits when a paste replaces it
  const cv = P('Board', { id: 'cv', type: 'canvas' })
  const t = P('', { id: 't', parent: 'cv', x: 50, y: 40 })
  const pg = pageOf(cv, t)
  spliceInto(pg, t, '', '', [P('Title', { type: 'h1' }), P('more')])
  eq([pg.blocks[1].type, pg.blocks[1].x, pg.blocks[1].y, pg.blocks[1].parent], ['h1', 50, 40, 'cv'], 'the card turns into the heading in the same spot')
}

// ---- cut -----------------------------------------------------------------------------
console.log('\ncutBlocks — one commit\'s worth of removal')
{
  const a = P('Alpha', { id: 'a' }), b = P('Beta', { id: 'b' }), c = P('Gamma', { id: 'c' })
  const pg = pageOf(a, b, c)
  const at = cutBlocks(pg, { ids: ['a', 'b', 'c'], head: { id: 'a', keep: 'Al' }, tail: { id: 'c', keep: 'mma' } })
  eq(pg.blocks.map((x) => [x.id, x.html]), [['a', 'Almma']], 'a partly selected first and last line are joined, the middle goes')
  eq(at, { id: 'a', offset: 2 }, 'the caret lands at the join')
  const pg2 = pageOf(P('only', { id: 'o' }))
  cutBlocks(pg2, { ids: ['o'] })
  eq(pg2.blocks.map((x) => [x.type, x.html]), [['p', '']], 'a page is never left with no block')
  const up = P('up', { id: 'up' }), k = P('kid', { id: 'k', parent: 'up' })
  const pg3 = pageOf(P('x', { id: 'x' }), up, k)
  cutBlocks(pg3, { ids: ['up'] })
  eq(shape(pg3.blocks), [{ type: 'p', html: 'x' }, { type: 'p', html: 'kid' }], 'a child left behind goes up a level, never orphaned')
}

console.log('\ncopy helpers')
{
  const t = P('top', { id: 't', type: 'toggle' }), k = P('in', { id: 'k', parent: 't' }), z = P('z', { id: 'z' })
  const pg = pageOf(t, k, z)
  eq(withDescendants(pg, ['t']), ['t', 'k'], 'a copied block carries what it holds, folded or not')
  const out = copyOf(pg, { ids: ['k', 'z'], head: { id: 'k', keep: '' } }, { head: 'n' })
  eq(out.map((b) => [b.html, b.parent]), [['n', undefined], ['z', undefined]], 'a parent outside the copy is dropped; a partial line is only its part')
  ok(pg.blocks[1].html === 'in', 'copying never touches the page')
  eq(sliceHtml('ab<strong>cd</strong>ef', 1, 3), 'b<strong>c</strong>', 'sliceHtml keeps marks, cut at the edges')
  eq(sliceHtml('a<br>b', 1, 3), '<br>b', 'a line break counts one character')
}

console.log('\nfootnotes — a clash is renamed, never answered by the wrong note')
{
  const d = { footnotes: { 1: 'Ours.' } } as unknown as SpacesDoc
  const pasted = { blocks: [P('See[^1].')], footnotes: { 1: 'Theirs.' } }
  mergeFootnotes(d, pasted)
  eq(d.footnotes, { 1: 'Ours.', '1-2': 'Theirs.' }, 'the pasted note is kept under a fresh label')
  eq(pasted.blocks[0].html, 'See[^1-2].', '…and the pasted reference follows it')
}

// ---- the block types that came after this format (integration) ---------------
{
  const { SPECS } = await import('../spaces/src/blocks.ts')
  const missing = SPECS.map((x: { type: string }) => x.type).filter((x: string) => !Object.hasOwn(CARRY, x) && !NOT_CARRIED.has(x))
  eq(missing, [], 'every registered block type is carried, or listed as not carried on purpose')
  const take = (blocks: unknown[]) => fromInternal(JSON.stringify({ bento: 'spaces-blocks', v: 1, blocks }), { pageExists: () => true })!.blocks as Array<Record<string, unknown>>
  const src = take([{ id: 'd', type: 'diagram', html: 'flowchart LR<br>  A[&quot;a&lt;br&gt;b&quot;] --&gt; B<script>x</script>' }, { id: 'm', type: 'math', html: 'a &lt; b \\\\ <i>c</i>' }])
  eq(src.map((b) => b.type), ['diagram', 'math'], 'a diagram and an equation arrive as themselves')
  ok(String(src[0].html).includes('<br>') && !/<(?!br>)/.test(String(src[0].html)) && String(src[0].html).includes('--&gt; B'), `the diagram's source keeps its lines and is text (${src[0].html})`)
  ok(!/<[a-z]/.test(String(src[1].html)) && String(src[1].html).includes('a &lt; b'), `the equation's source is text (${src[1].html})`)
  const th = take([{ id: 'h', type: 'h2', html: 'T', toggle: true, open: false }, { id: 'k', type: 'p', html: 'in', parent: 'h' }])
  ok(th[0].toggle === true && th[0].open === false && th[1].parent === th[0].id, 'a toggle heading stays one, with what it folds')
  ok(take([{ id: 'e', type: 'embed', page: 'x', block: 'b-1' }])[0].block === 'b-1' && take([{ id: 'e', type: 'embed', page: 'x', block: '"><img>' }])[0].block === undefined, 'an embed of one block stays one; a block id that is not one is dropped')
  const cols = [{ id: 'L', type: 'columns' }, { id: 'A', type: 'column', parent: 'L', weight: 2 }, { id: 'a', type: 'p', html: 'left', parent: 'A' }, { id: 'B', type: 'column', parent: 'L' }, { id: 'b', type: 'p', html: 'right', parent: 'B' }]
  const shape = (l: Array<Record<string, unknown>>) => l.map((b) => `${b.type}${b.parent ? '<' + l.find((x) => x.id === b.parent)?.type : ''}`).join(' ')
  eq(shape(tidyColumns(take(cols) as never) as never), 'columns column<columns p<column column<columns p<column', 'a layout pastes as a layout')
  ok(take(cols)[1].weight === 2, 'with its widths')
  eq(shape(tidyColumns(take(cols) as never, true) as never), 'p p', 'pasted inside a column, its blocks arrive without it')
  eq(shape(tidyColumns(take(cols.slice(1, 3)) as never) as never), 'p', 'a column on its own is what is in it')
  eq(shape(tidyColumns(take(cols.slice(0, 3)) as never) as never), 'p', 'and so is a layout of one')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
