#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// bento/spaces — getting around: favorites, recents, the outline and the
// `toc` block. The pure half (spaces/src/nav.ts), in node.
//
//   node scripts/test-spaces-nav.ts
//
// What is held here, each because it is a rule somebody could quietly break:
//   · the reader's lists are UNTRUSTED when read back (storage is shared by
//     every file on the origin and every build that ever ran there): any shape
//     becomes a clean, bounded state, never a throw;
//   · Recent: newest first, a repeat moves rather than duplicates, ten at most;
//   · Favorites: a new star goes last, unstar removes, drag reorders, and a
//     page that no longer exists is SKIPPED (not forgotten — undo brings it back);
//   · the outline: h1–h3 in order, the empty, the folded-away and the canvas
//     card's headings left out, markup and entities read as a reader sees them,
//     and a merged cycle in `parent` neither loops nor hides anything;
//   · the scroll-spy's choice of heading;
//   · Markdown: GitHub's anchors (and its `-1` for a repeat), the toc as a
//     marker plus a list of links, and the importer reading that back as ONE
//     live block rather than a stale bullet list;
//   · additivity: a document carrying a `toc` parses and keeps it byte for
//     byte, and its fallback is the readable line an older build shows;
//   · the lists never reach the document: navui.ts has no path that commits.
// The browser half — stars surviving a reload, a fresh profile seeing none,
// Recent in ⌘K, the spy under real scrolling, a sealed space writing nothing —
// is scripts/test-spaces-nav-browser.mjs.

import { readFileSync } from 'node:fs'
import {
  parseNav, pushRecent, toggleFav, moveFav, livePages, isFav, outlineOf, activeHeading,
  plainOf, slugger, tocToMd, TOC_MARK, TOC_FALLBACK, RECENT_CAP, FAV_CAP,
} from '../spaces/src/nav.ts'
import { SPEC, withBlockId } from '../spaces/src/blocks.ts'
import { parseNote } from '../spaces/src/markdown.ts'
import { parseDoc, type Block, type Page } from '../spaces/src/model.ts'
import { insertItems } from '../spaces/src/inserts.ts'
import { pageToDeck } from '../spaces/src/todeck.ts'

let failed = 0
let ran = 0
const ok = (cond: unknown, what: string, detail?: string) => {
  ran++
  if (cond) { console.log(`  ok    ${what}`); return }
  failed++
  console.log(`  FAIL  ${what}${detail ? `\n        ${detail}` : ''}`)
}
const eq = (a: unknown, b: unknown, what: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), what, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`)

const blk = (id: string, type: string, html: string, extra: Partial<Block> = {}): Block => ({ id, type, html, ...extra })
const page = (blocks: Block[], id = 'p1'): Page => ({ id, title: 'Page', blocks })

console.log('\nreader storage is untrusted')
eq(parseNav(null), { fav: [], recent: [] }, 'null is an empty state')
eq(parseNav('nonsense'), { fav: [], recent: [] }, 'a string is an empty state')
eq(parseNav({ fav: 'p1', recent: 7 }), { fav: [], recent: [] }, 'lists of the wrong type are empty')
eq(parseNav({ fav: ['a', 'a', 3, null, '', 'b', { x: 1 }], recent: ['c'] }), { fav: ['a', 'b'], recent: ['c'] },
  'non-strings, empties and duplicates are dropped, order kept')
eq(parseNav({ fav: ['x'.repeat(201)], recent: [] }).fav, [], 'an absurdly long id is not an id')
ok(parseNav({ fav: Array.from({ length: 500 }, (_, i) => `p${i}`), recent: Array.from({ length: 50 }, (_, i) => `p${i}`) }).fav.length === FAV_CAP,
  `stars are capped at ${FAV_CAP}`)
ok(parseNav({ recent: Array.from({ length: 50 }, (_, i) => `p${i}`) }).recent.length === RECENT_CAP,
  `Recent is capped at ${RECENT_CAP} on the way in`)
{
  const proto = JSON.parse('{"__proto__": {"fav": ["evil"]}, "fav": ["ok"]}')
  eq(parseNav(proto).fav, ['ok'], 'a __proto__ key in the stored JSON changes nothing')
}

console.log('\nRecent')
{
  let r: string[] = []
  for (const id of ['a', 'b', 'c']) r = pushRecent(r, id)
  eq(r, ['c', 'b', 'a'], 'newest first')
  r = pushRecent(r, 'a')
  eq(r, ['a', 'c', 'b'], 'opening a page again MOVES it to the front, never duplicates it')
  for (let i = 0; i < 20; i++) r = pushRecent(r, `x${i}`)
  ok(r.length === RECENT_CAP && r[0] === 'x19' && r[RECENT_CAP - 1] === 'x10', `the oldest fall off past ${RECENT_CAP}`)
  eq(pushRecent(['a'], ''), ['a'], 'an empty id is not a visit')
}

console.log('\nFavorites')
{
  let f: string[] = []
  f = toggleFav(f, 'a'); f = toggleFav(f, 'b'); f = toggleFav(f, 'c')
  eq(f, ['a', 'b', 'c'], 'a new star goes LAST: nothing the reader arranged moves')
  ok(isFav(f, 'b') && !isFav(f, 'z'), 'isFav answers')
  f = toggleFav(f, 'b')
  eq(f, ['a', 'c'], 'starring a starred page unstars it')
  eq(moveFav(['a', 'b', 'c'], 'c', 'a'), ['c', 'a', 'b'], 'drag before another star')
  eq(moveFav(['a', 'b', 'c'], 'a', null), ['b', 'c', 'a'], 'drag to the end')
  eq(moveFav(['a', 'b'], 'n', 'b'), ['a', 'n', 'b'], 'a page dropped in from the tree joins where it lands')
  eq(moveFav(['a', 'b'], 'n', 'gone'), ['a', 'b', 'n'], 'dropped before a star that is gone: to the end')
  const exists = (id: string) => id !== 'deleted'
  eq(livePages(['a', 'deleted', 'c'], exists), ['a', 'c'], 'a deleted page is SKIPPED at display')
  const stored = ['a', 'deleted', 'c']
  livePages(stored, exists)
  eq(stored, ['a', 'deleted', 'c'], '…and not forgotten: the stored list is untouched, so undo brings the star back')
}

console.log('\nthe outline')
{
  const p = page([
    blk('t', 'p', 'intro'),
    blk('h1', 'h1', 'Getting <b>start</b>ed'),
    blk('e', 'h2', '   '),
    blk('h2', 'h2', 'Tom &amp; Jerry &lt;3 &#8212; &#x1F600; &#0;'),
    blk('tg', 'toggle', 'Shut', { open: false }),
    blk('hidden', 'h2', 'Inside a shut fold', { parent: 'tg' }),
    blk('to', 'toggle', 'Open', { open: true }),
    blk('shown', 'h3', 'Inside an open fold', { parent: 'to' }),
    blk('cv', 'canvas', 'Board'),
    blk('card', 'h1', 'A card on a canvas', { parent: 'cv' }),
    blk('h3', 'h3', 'Last<br>line'),
  ])
  const o = outlineOf(p)
  eq(o.map((h) => h.id), ['h1', 'h2', 'shown', 'h3'], 'h1–h3 in reading order; empty, shut-fold and canvas-card headings left out')
  eq(o.map((h) => h.level), [1, 2, 3, 3], 'levels from the type')
  eq(o[0].text, 'Getting started', 'markup contributes nothing (Getting <b>start</b>ed is "Getting started")')
  eq(o[1].text, 'Tom & Jerry <3 — 😀 &#0;', 'entities decoded; &#0; is not a character and stays as written')
  eq(o[3].text, 'Last line', 'a <br> is a space')
  eq(outlineOf(undefined), [], 'no page, no outline')
  // two concurrent drags can leave A.parent=B, B.parent=A: the positional rule
  // (model.ts effectiveParents) makes that terminate, and hides nothing
  const cyc = page([blk('a', 'toggle', 'A', { parent: 'b', open: false }), blk('b', 'h1', 'B', { parent: 'a' })])
  eq(outlineOf(cyc).map((h) => h.id), [], 'a parent cycle terminates (b sits in a shut fold a; a\'s own parent is later, so ignored)')
  const cyc2 = page([blk('a', 'h1', 'A', { parent: 'b' }), blk('b', 'h1', 'B', { parent: 'a' })])
  eq(outlineOf(cyc2).map((h) => h.id), ['a', 'b'], 'headings in a parent cycle are both listed')
}

console.log('\nthe scroll-spy')
eq(activeHeading([], 72), -1, 'no headings, nothing active')
eq(activeHeading([200, 900, 1600], 72), 0, 'above the first heading, the first is current')
eq(activeHeading([-400, 30, 600], 72), 1, 'the last heading whose top has passed the line')
eq(activeHeading([-900, -300, -10], 72), 2, 'scrolled past them all: the last')
eq(activeHeading([-50, Number.POSITIVE_INFINITY, 300], 72), 0, 'a heading not on screen (Infinity) never wins')

console.log('\nGitHub anchors')
{
  const s = slugger()
  eq(['Hello World', 'Hello World', 'Hello World', 'Hello World-1'].map(s), ['hello-world', 'hello-world-1', 'hello-world-2', 'hello-world-1-1'],
    'a repeat gets -1, -2 (and a heading that IS "…-1" does not collide)')
  const t = slugger()
  eq(t('What’s new? (2026)'), 'whats-new-2026', 'punctuation dropped')
  eq(t('Über Café — naïve'), 'über-café--naïve', 'letters in any script kept, an em dash dropped between two spaces')
  eq(t('C++ & Rust_lang'), 'c--rust_lang', 'symbols dropped, the underscore kept')
  eq(t('日本語の見出し'), '日本語の見出し', 'CJK kept whole')
}

console.log('\nthe toc block out to Markdown')
{
  const spec = SPEC.get('toc')
  ok(!!spec && spec.custom === true && !spec.text && !!spec.toMd, 'toc is registered: custom, no text host, exports')
  const md = tocToMd([
    { level: 2, text: 'Intro', slug: 'intro' },
    { level: 3, text: 'A [bracketed] bit', slug: 'a-bracketed-bit' },
    { level: 2, text: 'End', slug: 'end' },
  ])
  eq(md, [TOC_MARK, '- [Intro](#intro)', '  - [A \\[bracketed\\] bit](#a-bracketed-bit)', '- [End](#end)'],
    'the marker, then a list nested RELATIVE to the shallowest level, brackets escaped')
  eq(tocToMd([], '  '), [`  ${TOC_MARK}`], 'no headings: the marker alone, at the block\'s indent')
  eq(tocToMd([], '', TOC_FALLBACK), [TOC_MARK], 'the default fallback line is not written into the marker')
  eq(tocToMd([], '', 'Inhalt "x" <b>'), ['<!-- bento:toc text="Inhalt x b" -->'],
    'a different line rides in the marker, with nothing that could end the attribute or the comment')
  const viaSpec = spec!.toMd!(blk('t', 'toc', 'Table of contents'), '', '', {
    titleOf: () => undefined, rowsOf: () => [], inline: (h) => h,
    headingsOf: () => [{ level: 1, text: 'One', slug: 'one' }],
  })
  eq(viaSpec, [TOC_MARK, '- [One](#one)'], 'the registry entry uses the export\'s own anchors')
  const noCtx = spec!.toMd!(blk('t', 'toc', 'Table of contents'), '', '', { titleOf: () => undefined, rowsOf: () => [], inline: (h) => h })
  eq(noCtx, [TOC_MARK], 'an exporter that cannot answer for headings still writes the marker')
}

console.log('\nthe toc block back in from Markdown')
{
  const md = ['# Note', '', 'before', '', TOC_MARK, '- [Intro](#intro)', '  - [A \\[b\\] bit](#a-b-bit)', '- [End](#end)', '', '## Intro', '', 'after'].join('\n')
  const back = parseNote(md, 'Note').blocks
  eq(back.map((b) => b.type), ['p', 'toc', 'h2', 'p'], 'the marker and its links come back as ONE toc block, not a bullet list')
  eq(back[1].html, TOC_FALLBACK, 'with the readable fallback line')
  const named = parseNote(['<!-- bento:toc text="Inhaltsverzeichnis" -->', '- [A](#a)'].join('\n'), 'N').blocks
  eq(named.map((b) => [b.type, b.html]), [['toc', 'Inhaltsverzeichnis']], 'a fallback line carried in the marker is restored')
  const hostile = parseNote('<!-- bento:toc text="&lt;img src=x onerror=1&gt;" -->', 'N').blocks
  ok(hostile[0]?.type === 'toc' && !/<img/i.test(hostile[0].html ?? ''), 'the carried line is escaped text, never markup')
  const stray = parseNote(['- [A](#a)', '- [B](#b)'].join('\n'), 'N').blocks
  eq(stray.map((b) => b.type), ['bullet', 'bullet'], 'a list of anchor links WITHOUT the marker is an ordinary list')
  const after = parseNote([TOC_MARK, '- [A](#a)', '- [Elsewhere](https://x.example)'].join('\n'), 'N').blocks
  eq(after.map((b) => b.type), ['toc', 'bullet'], 'only anchor links are read past: the next real list item is kept')
  // A TOC SOMETHING POINTS AT (a comment thread, a block link) carries its id
  // out as `{#id}`. On the last line — a derived link the importer reads past —
  // it came back as a stray bullet that took the toc's id; on the marker it
  // is the toc's.
  const anchoredToc = blk('tocA', 'toc', 'Table of contents')
  const out = withBlockId(anchoredToc, tocToMd([{ level: 1, text: 'A', slug: 'a' }, { level: 2, text: 'B', slug: 'b' }]))
  eq(out[0], `${TOC_MARK} {#tocA}`, 'an anchored toc writes its id on the marker line')
  const backA = parseNote([...out, '', '# A', '', '## B'].join('\n'), 'N').blocks
  eq(backA.map((b) => [b.type, b.type === 'toc' ? b.id : '']), [['toc', 'tocA'], ['h1', ''], ['h2', '']],
    'and comes back ONE toc holding that id, with no stray bullet')
}

console.log('\nadditivity')
{
  const json = JSON.stringify({
    format: 'bento/spaces', version: 1, docId: 'd', title: 'T', home: 'p1',
    pages: [{ id: 'p1', title: 'P', blocks: [{ id: 't1', type: 'toc', html: 'Table of contents', future: 1 }, { id: 'h', type: 'h1', html: 'H' }] }],
  })
  const r = parseDoc(json)
  ok(r.ok, 'a space carrying a toc parses')
  if (r.ok) {
    const t = r.doc.pages[0].blocks[0]
    eq([t.id, t.type, t.html, (t as { future?: unknown }).future], ['t1', 'toc', 'Table of contents', 1],
      'the toc keeps its id, type, fallback and any field a later build adds')
  }
  // What a build without the type shows is `html` (render.ts default case):
  // the browser rig measures it on a real shell; here, that the line is words.
  eq(plainOf(TOC_FALLBACK), TOC_FALLBACK, 'the fallback is plain readable text')
  const item = insertItems().find((i) => i.type === 'toc')
  ok(!!item, 'the toc is offered by the insert table (the bar\'s Text ▾ and the / menu)')
  const made = blk('n', 'toc', '')
  item?.init?.(made)
  eq(made.html, TOC_FALLBACK, 'inserting one writes the fallback line (in the author\'s language; English here)')
  // "Turn into" runs the same init on a block that already has words
  const turned = blk('w', 'toc', 'Keep <b>these</b> words')
  item?.init?.(turned)
  eq(turned.html, 'Keep <b>these</b> words', 'turning a line with words into a toc keeps them (they become its fallback), never overwrites them')
}

console.log('\na page out as a deck')
{
  const doc = JSON.parse(JSON.stringify({
    format: 'bento/spaces', version: 1, docId: 'd', title: 'T', home: 'p1',
    pages: [{ id: 'p1', title: 'Agenda page', blocks: [
      { id: 't1', type: 'toc', html: 'Table of contents' },
      { id: 'a', type: 'h2', html: 'Why <b>now</b>' }, { id: 'a1', type: 'p', html: 'x' },
      { id: 'b', type: 'h3', html: 'Costs &amp; risks' },
    ] }],
  }))
  const r = pageToDeck(doc, 'p1')
  const html = JSON.stringify(r.doc)
  ok(html.includes('<ul><li>Why now<ul><li>Costs &amp; risks</li></ul></li></ul>') || html.includes('<ul><li>Why now</li><ul><li>Costs &amp; risks</li></ul></ul>'),
    'a toc becomes the agenda: the headings as a nested list on the slide', html.match(/<ul>.*?<\/ul>(<\/ul>)?/)?.[0])
  ok(!r.notes.some((n) => n.code === 'unknown-block'), 'and it is not reported as a block the deck does not know')
}

console.log('\nthe reader\'s lists never reach the document')
{
  const src = readFileSync(new URL('../spaces/src/navui.ts', import.meta.url), 'utf8')
  const code = src.replace(/\/\/.*$/gm, '')
  ok(!/\.commit\(|\.runEdit\(|\.replaceDoc\(|\.doc\.[a-z]+\s*=|\.pages\.(push|splice)/.test(code),
    'navui.ts has no path that writes to the document (no commit, runEdit, replaceDoc or doc assignment)')
  ok(/isBodySealed\(\)/.test(code) && /lsDel\(this\.key\(\)\)/.test(code),
    'a sealed space keeps the lists in memory and deletes what an unsealed session stored')
  const inner = [...code.matchAll(/\.innerHTML\s*=\s*([^\n]+)/g)].map((m) => m[1].trim())
  ok(inner.length > 0 && inner.every((v) => /^(this\.host\.icon\(|ICONS\.)/.test(v)),
    'every innerHTML in navui.ts is an icon (the editor\'s escaping pageIcon, or the app\'s own set)', inner.join(' | '))
  const toc = readFileSync(new URL('../spaces/src/toc.ts', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '')
  ok(!/innerHTML/.test(toc), 'toc.ts draws every string from the file as textContent')
}

console.log(`\n${ran - failed}/${ran} checks passed`)
if (failed) process.exit(1)
