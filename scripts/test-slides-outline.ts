#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Slides from an outline or Markdown (slides/src/outline.ts), the pure half.
//
//   node scripts/test-slides-outline.ts
//
// WHAT THIS PROVES.
//   - The grammar: `#`/`##` give a title slide then content slides, a later
//     `#` is a section divider, `##` alone is all content; `---` blocks take
//     their first line as the title; PowerPoint's indented outline works; a
//     fenced `# x` or `---` stays body text; Notes:/??? go to the speaker
//     notes and nowhere else; a `>` body with `— Name` is a quote slide; CRLF
//     and tabs; the 300-slide cap; front matter; the paste detector's
//     negatives (a sentence, a #hashtag, JSON, a code comment, a script).
//     Its edges: `Note:` (singular) stays on the slide, `– Name` attributes
//     a quote, a setext `===` is a heading, outline mode drops images.
//   - The build: layout element ids (so slides morph), deterministic output
//     for a counter id source, nothing dropped by the untrusted gate (and the
//     gate is a fixed point), markup escaped, {{page}} kept raw, RTL text
//     round-trips, and no slide has a duplicate id or morph-key clash.
//   - The fit, with a fake measurer: a slightly long body shrinks and stays
//     at or above its floor; a 40-bullet body splits onto continuation slides
//     whose lines concatenate to the original, with the same element ids and
//     title; a long title shrinks and is never split, and one too long even
//     at its floor is cut at a word with `…`, its full text in the notes.
//     A 2000-bullet body: every part fits, no bullet lost, the measuring
//     bounded per slide (it was cubic), and the gate's 64 KB html limit
//     never reached. Past the continuation cap, and for one line too long
//     for an empty slide, the result says `overflowing` (the editor tells).
//   - The deck's theme: on the starter deck (paper, navy ink, Instrument
//     Sans) outline slides wear its ground, ink and faces, not the built-in
//     layouts' white / #1E2A3A / system face, every colour bound to its
//     palette slot (a fixed point of resolveThemeRefs; a theme change
//     follows), the section divider on bg2 / tx2.
//   - The insertion point the editor uses keeps a parent with its states.
//   - Rich blocks (phase 2): a ``` fence is a Code element (its language),
//     `$$` maths a `$$…$$` text element, a pipe table a Table (alignment,
//     ragged rows, `\|`, >12 columns → code), an embedded picture an Image
//     with its alt (past the character cap, at most 40), a linked one only a
//     notes line; one block per slide (text around it rides along), a block
//     under a title on a follow-on slide, outline mode too; fixed `ol-*`
//     ids beside or below the text inside the body frame; long code and
//     tables pre-chunked; the gate a fixed point; markup escaped; fitRich
//     shrinks code/maths on both axes and sizes tables to their rows, batched,
//     counting what still overflows; fitSlides continuations carry the fitted
//     block; internOutlineImages interns identical pictures once.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  parseOutline, looksLikeOutline, outlineToSlides, fitSlides, fitFloor, OUTLINE_LIMITS, OUTLINE_LAYOUT,
  truncateHtml, htmlToPlain, type OverflowFn,
  wearTheme,
} from '../slides/src/outline.ts'
import * as O from '../slides/src/outline.ts'
import { builtinLayouts, newDoc, readableInk, type BentoDoc, type CodeElement, type ImageElement, type Slide, type TableElement, type TextElement } from '../slides/src/model.ts'
import { sanitizeSlide, withDropReport } from '../slides/src/untrusted.ts'
import { starterDoc } from '../slides/src/starterdeck.ts'
import { paletteOf, resolveThemeRefs } from '../slides/src/palette.ts'
import { parentOf, unitOf } from '../slides/src/editor/slidesel.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const deck = newDoc()
const counter = () => { let n = 0; return () => `s${++n}` }
const build = (md: string) => outlineToSlides(parseOutline(md), deck, counter())
const text = (s: Slide, id: string) => s.elements.find((e) => e.id === id) as TextElement | undefined
const kinds = (md: string) => parseOutline(md).map((s) => s.kind).join(',')

ok(typeof (O as Record<string, unknown>).fitRich === 'function' && typeof (O as Record<string, unknown>).internOutlineImages === 'function',
  'outline.ts exports fitRich and internOutlineImages (rich blocks)')

console.log('grammar\n')
const deckMd = '# Deck\nA subtitle\n\n## One\n- a\n- b\n\n## Two\n- c\n\n# Part two\nKICKER\n\n## Three\nplain'
ok(kinds(deckMd) === 'title,content,content,section,content', `# + ## → title, content…, a later # is a section (${kinds(deckMd)})`)
const p0 = parseOutline(deckMd)
ok(p0[0].title === 'Deck' && p0[0].subtitle === 'A subtitle', 'the title slide takes its first line as subtitle')
ok(p0[3].title === 'Part two' && p0[3].subtitle === 'KICKER', 'the section takes its first line as kicker')
ok(kinds('## A\n- x\n## B\n- y\n## C') === 'content,content,content', '## alone: every heading is a content slide')
ok(kinds('# A\n- x\n# B\n- y') === 'content,content', '# alone: every heading is a content slide')
const deep = parseOutline('# Deck\n## Slide\n### Detail\n- x')
ok(deep[1].body[0] === '**Detail**', 'a deeper heading is a bold body line')
const ext = parseOutline('First slide\n- a\n- b\n---\nSecond\n- c\n***\n\nThird')
ok(ext.length === 3 && ext.map((s) => s.title).join('|') === 'First slide|Second|Third', `--- / *** blocks take their first line as the title (${ext.map((s) => s.title).join('|')})`)
ok(ext[0].body.join('|') === '- a|- b', 'and the rest as body')
const ppt = parseOutline('Intro\n  Why we are here\n  What we will do\n    a detail\nResults\n  Up 20%\n')
ok(ppt.length === 2 && ppt[0].title === 'Intro' && ppt[1].title === 'Results', 'PowerPoint outline: flush lines are titles')
ok(ppt[0].body.join('|') === '- Why we are here|- What we will do|  - a detail', `PowerPoint outline: indented lines are bullets, two levels (${ppt[0].body.join('|')})`)
const fenced = parseOutline('## Code\n```\n# not a heading\n---\nNotes: not notes\n```\n## After')
ok(fenced.length === 2, `a fenced # and --- stay inside the slide (${fenced.length} slides)`)
ok(fenced[0].blocks?.[0]?.k === 'code' && (fenced[0].blocks[0] as { text: string }).text === '# not a heading\n---\nNotes: not notes' && !fenced[0].notes,
  'the fence is a code block, verbatim; a Notes: inside it is literal')
const unclosed = parseOutline('## A\n```\ncode\n## B')
ok(unclosed.length === 2, 'an unclosed fence is not a fence')
const noted = parseOutline('## A\n- shown\nNotes: say this\nand this\n## B\n- also\n???\nquiet')
ok(noted[0].notes === 'say this\nand this' && noted[1].notes === 'quiet', 'Notes: and ??? start the speaker notes')
const notedSlides = outlineToSlides(noted, deck, counter())
ok(!JSON.stringify(notedSlides.flatMap((s) => s.elements)).includes('say this') && notedSlides[0].notes === 'say this\nand this', 'notes reach slide.notes and no element html')
const quote = parseOutline('## Hamlet\n> To be, or not to be:\n> that is the question.\n— Shakespeare')
ok(quote[0].kind === 'quote' && quote[0].attribution === '— Shakespeare', 'a > body with — attribution is a quote slide')
const qs = outlineToSlides(quote, deck, counter())[0]
ok(!!text(qs, 'lq-quote')?.html.includes('that is the question.') && text(qs, 'lq-attr')?.html === '— Shakespeare' && qs.name === 'Hamlet',
  'quote → lq-quote / lq-attr, the heading becomes the slide name')
const mixed = outlineToSlides(parseOutline('## M\n- point\n> aside'), deck, counter())[0]
ok(text(mixed, 'ltc-body')!.html.includes('<i>aside</i>'), 'a > line in a mixed body is italic')
const crlf = parseOutline('## A\r\n\t- x\r\n## B\r\n- y')
ok(crlf.length === 2 && crlf[0].body[0] === '  - x' && !crlf.some((s) => /\r/.test(JSON.stringify(s))), 'CRLF and tabs are normalised')
const img = parseOutline('## A\n![chart](https://example.com/x.png)\n- kept')
ok(img[0].body.join('|') === '- kept', 'an image-only line is left out (never fetched)')
const front = parseOutline('---\nmarp: true\ntheme: gaia\n---\n# Deck\n## One')
ok(front.length === 2 && front[0].kind === 'title' && front[0].title === 'Deck', 'Marp/Slidev front matter is skipped')
ok(parseOutline(Array.from({ length: 400 }, (_, i) => `## S${i}`).join('\n')).length === OUTLINE_LIMITS.slides, 'at most 300 slides')
ok(parseOutline('').length === 0 && parseOutline('   \n\n ').length === 0, 'blank input → no slides')
ok(parseOutline('x'.repeat(OUTLINE_LIMITS.chars + 5000)).length === 1, 'input past the character cap is cut, not refused')

console.log('\nthe paste detector\n')
ok(looksLikeOutline(deckMd), 'a Markdown deck is an outline')
ok(looksLikeOutline('# One heading'), 'a single heading is an outline')
ok(looksLikeOutline('A\n- x\n---\nB\n- y'), 'two --- blocks are an outline')
ok(looksLikeOutline('Intro\n  why\nResults\n  up'), 'a PowerPoint outline is an outline')
ok(!looksLikeOutline('hello world'), 'a sentence is not')
ok(!looksLikeOutline('hello\nworld\nagain'), 'flush lines with nothing indented are not')
ok(!looksLikeOutline('#hashtag'), 'a #hashtag is not')
ok(!looksLikeOutline('{"__bento":"clip","kind":"slides","slides":[]}'), 'a JSON clip is not')
ok(!looksLikeOutline('```\n# code comment\n```'), 'a heading inside a fence is not')
ok(!looksLikeOutline('# TODO fix this\nx = 1'), 'a code comment over a line of code is not')
ok(!looksLikeOutline('#!/bin/bash\n# install\nnpm ci'), 'a shell script is not')
ok(looksLikeOutline('# Plan\n- one\n- two'), 'a # heading over bullets still is')

console.log('\nthe grammar\'s edges\n')
const noteSing = parseOutline('## Pricing\n- Plans start at $5\nNote: prices exclude VAT\n- Enterprise on request')
ok(noteSing[0].body.join('|') === '- Plans start at $5|Note: prices exclude VAT|- Enterprise on request' && !noteSing[0].notes,
  `a "Note:" line (singular) stays on the slide (${noteSing[0].body.join('|')})`)
const enQuote = parseOutline('## Q\n> Simplicity is the ultimate sophistication\n– Leonardo')
ok(enQuote[0].kind === 'quote' && enQuote[0].attribution === '— Leonardo', `an en-dash attribution makes a quote slide (${enQuote[0].kind})`)
const setext = parseOutline('Deck\n=====\nA subtitle\n\n## One\n- a')
ok(setext.length === 2 && setext[0].kind === 'title' && setext[0].title === 'Deck' && setext[0].subtitle === 'A subtitle',
  `a setext === underline is a # heading (${setext.map((x) => x.kind + ':' + x.title).join(' ')})`)
const pptImg = parseOutline('Intro\n  - point\n![logo](http://x/y.png)\n  - more')
ok(!JSON.stringify(pptImg).includes('!['), 'outline mode leaves image-only lines out too')

console.log('\nbuild\n')
const built = build(deckMd)
ok(built.length === 5, '5 slides built')
ok(built.map((s) => s.elements.map((e) => e.id).join(' ')).join(' | ').includes('ltc-title ltc-rule ltc-body'), 'content slides carry the layout ids ltc-title / ltc-body')
ok(text(built[0], 'lt-title')?.html === 'Deck' && text(built[0], 'lt-sub')?.html === 'A subtitle', 'title slide: lt-title / lt-sub')
ok(text(built[3], 'lsec-title')?.html === 'Part two' && built[3].background === '#1E2A3A', 'section slide: lsec-title on the section layout')
ok(built.map((s) => s.id).join(',') === 's1,s2,s3,s4,s5', 'slide ids come from newId alone')
const builtAgain = build(deckMd)
ok(JSON.stringify(built) === JSON.stringify(builtAgain), 'deterministic: two runs with a counter are identical')
ok(!built.some((s) => s.elements.some((e) => /-[a-z0-9]+-[a-z0-9]{5,}$/.test(e.id) && !e.id.startsWith('l'))), 'no element id is minted from a clock or random')
for (const [k, ly] of Object.entries(OUTLINE_LAYOUT)) ok(deck.slides.length >= 0 && typeof ly === 'string' && ly.startsWith('layout-'), `kind ${k} → ${ly}`)
const gate = withDropReport(() => built.map((s) => sanitizeSlide(s)))
ok(gate.dropped.length === 0, `the untrusted gate drops nothing (${gate.dropped.length})`)
ok(JSON.stringify(gate.result) === JSON.stringify(built), 'the gate is a fixed point: sanitizeSlide(s) deep-equals s')
const hostile = build('## <img src=x onerror=alert(1)>\n- <script>alert(1)</script>\n- page {{page}} of {{pages}}')
const hostileHtml = JSON.stringify(hostile[0].elements)
ok(!/<img|<script|onerror=alert\(1\)>/.test(hostileHtml.replace(/&lt;img|&lt;script/g, '')) && hostileHtml.includes('&lt;img') && hostileHtml.includes('&lt;script&gt;'), 'markup in the outline is escaped, not parsed')
ok(text(hostile[0], 'ltc-body')!.html.includes('{{page}}'), '{{page}} fields stay raw')
const heb = build('## שלום עולם\n- נקודה')
ok(text(heb[0], 'ltc-title')?.html === 'שלום עולם', 'a Hebrew title round-trips')
// validate.ts's duplicate-id and morph-key-collision rules, per slide (the
// validator itself needs a DOM; the browser rig runs bento.validate())
const all = built.concat(build('## Q\n> x\n— y'))
ok(all.every((s) => new Set(s.elements.map((e) => e.id)).size === s.elements.length), 'no slide has two elements with one id')
ok(all.every((s) => s.elements.every((e) => !('morphId' in e))), 'no morphId is set, so morph keys are the (unique) ids')

console.log('\nthe deck\'s theme\n')
{
  // The starter deck: paper ground, navy ink, Instrument Sans. The built-in
  // layouts are drawn white / #1E2A3A / the system face; an outline slide
  // must wear the DECK's theme instead, bound to it so a theme change follows.
  const sd = starterDoc()
  const pal = paletteOf(sd)
  const made = outlineToSlides(parseOutline('# Deck\nSub\n\n## One\n- a\n- b\n\n# Part two\nKICK\n\n## Said\n> Words.\n— Someone'), sd, counter())
  const [ttl, content, section, quote] = made
  const bodyFont = sd.theme.fontFamily
  const headFont = sd.theme.headingFamily ?? sd.theme.fontFamily
  ok(content.background === sd.theme.background && content.themeRefs?.background === 'bg1',
    `a content slide takes the deck's background, bound to bg1 (${content.background}, ${JSON.stringify(content.themeRefs)})`)
  ok(ttl.background === sd.theme.background && quote.background === sd.theme.background, 'so do the title and quote slides')
  ok(section.background === pal.bg2 && section.themeRefs?.background === 'bg2', `a section divider takes the dark ground, bg2 (${section.background})`)
  const ctitle = text(content, 'ltc-title')!
  ok(ctitle.color === sd.theme.color && ctitle.themeRefs?.color === 'tx1', `its title is the deck's ink, bound to tx1 (${ctitle.color})`)
  const sTitle = section.elements.find((e) => e.role === 'title') as TextElement
  ok(sTitle.color === pal.tx2 && sTitle.themeRefs?.color === 'tx2', `a section title is the light ink, tx2 (${sTitle.color})`)
  const texts = made.flatMap((s) => s.elements).filter((e): e is TextElement => e.type === 'text')
  ok(texts.every((e) => e.fontFamily === (e.role === 'title' || e.role === 'kicker' ? headFont : bodyFont)),
    `every text is set in the deck's faces (${[...new Set(texts.map((e) => e.fontFamily.slice(0, 16)))].join(' | ')})`)
  ok(texts.every((e) => !!e.themeRefs?.color), 'every text colour is bound to the palette')
  const fills = made.flatMap((s) => s.elements).filter((e) => e.type === 'shape')
  ok(fills.every((e) => !!e.themeRefs?.fill), `every layout shape fill is bound (${fills.length})`)
  // bound literals already equal their slot: a fixed point of the derive pass
  const probe = { ...sd, slides: JSON.parse(JSON.stringify(made)) as Slide[] }
  ok(!resolveThemeRefs(probe), 'every bound literal equals its slot already (resolveThemeRefs changes nothing)')
  ok(made.every((s) => sanitizeSlide(JSON.parse(JSON.stringify(s)))!.themeRefs?.background === s.themeRefs?.background), 'the untrusted gate keeps the bindings')
  // a theme change follows: rebind the palette and re-derive
  const re = { ...sd, theme: { ...sd.theme, background: '#101010', color: '#FAFAFA' }, slides: JSON.parse(JSON.stringify(made)) as Slide[] }
  resolveThemeRefs(re)
  const reTitle = re.slides[1].elements.find((e) => e.id === 'ltc-title') as TextElement
  ok(re.slides[1].background.toUpperCase() === '#101010' && reTitle.color.toUpperCase() === '#FAFAFA', `a later theme change re-colours them (${re.slides[1].background}, ${reTitle.color})`)
  ok(text(content, 'ltc-body')!.color === sd.theme.color && text(ttl, 'lt-sub')!.color === sd.theme.color,
    `body and subtitle are the deck's ink, never a shifted tint of it (${text(content, 'ltc-body')!.color})`)
  const kick = section.elements.find((e) => e.role === 'kicker') as TextElement
  ok(kick.color === pal.accent1 && kick.themeRefs?.color === 'accent1', `the section kicker is accent 1 (${kick.color})`)
  // a built-in that already binds its colours ends the same: no old literal
  // left sitting behind its ref
  const bound = JSON.parse(JSON.stringify(content)) as Slide
  const bt = text(bound, 'ltc-title')!, bb = text(bound, 'ltc-body')!
  bt.color = '#1E2A3A'; bt.themeRefs = { color: 'tx1' }
  bb.color = '#1E2A3AB3'; bb.themeRefs = { color: 'tx1 /a' }
  wearTheme(bound, sd.theme, pal)
  ok(bt.color === sd.theme.color && bb.color === sd.theme.color && bb.themeRefs?.color === 'tx1',
    `a layout colour that is already bound is resolved too (${bt.color}, ${bb.color})`)
  // a plain new deck still looks as before where it matters: ground and ink
  const plain = build('## One\n- a')[0]
  ok(plain.background === deck.theme.background && text(plain, 'ltc-title')!.color === deck.theme.color, 'a plain new deck: its own ground and ink')
}

console.log('\nfit (fake measurer)\n')
// A crude, deterministic line-wrap model: ~0.5em per character.
const strip = (h: string) => h.replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, 'x')
const heightOf = (el: TextElement) => {
  const perLine = Math.max(1, Math.floor(el.w / (el.fontSize * 0.5)))
  const lines = el.html.split(/<br\s*\/?>/i).reduce((n, l) => n + Math.max(1, Math.ceil(strip(l).length / perLine)), 0)
  return lines * el.fontSize * el.lineHeight
}
let calls = 0
const fake: OverflowFn = (els) => { calls++; return els.map((el) => Math.max(0, Math.ceil(heightOf(el) - el.h))) }
const ids = counter()
const fitId = () => `fit-${ids()}`

const slightly = build('## Slightly long\n' + Array.from({ length: 17 }, (_, i) => `- point number ${i + 1}`).join('\n'))
const b0 = text(slightly[0], 'ltc-body')!
const size0 = b0.fontSize
ok(fake([b0])[0] > 1, `precondition: the body overflows at ${b0.fontSize}px`)
const f1 = fitSlides(slightly, fake, fitId)
const b1 = text(f1.slides[0], 'ltc-body')!
ok(f1.slides.length === 1 && f1.split === 0, 'a slightly long body is not split')
ok(b1.fontSize < b0.fontSize && b1.fontSize >= fitFloor(b0), `it shrinks, and stays at or above the floor (${b0.fontSize} → ${b1.fontSize}, floor ${fitFloor(b0)})`)
ok(fake([b1])[0] <= 1, 'and it fits')
ok(b0.fontSize === size0 && text(slightly[0], 'ltc-body') === b0, 'the input is not mutated')

calls = 0
const forty = Array.from({ length: 40 }, (_, i) => `- bullet ${i + 1} with a few words`)
const long = build('## Long\n' + forty.join('\n'))
const f2 = fitSlides(long, fake, fitId)
const fitCalls = calls
ok(f2.slides.length >= 2 && f2.split === f2.slides.length - 1, `a 40-bullet body splits (${f2.slides.length} slides)`)
const bodies = f2.slides.map((s) => text(s, 'ltc-body')!)
ok(bodies.map((b) => b.html).join('<br>') === text(long[0], 'ltc-body')!.html, 'the parts, concatenated, are the original body')
ok(f2.slides.every((s) => s.elements.map((e) => e.id).join() === long[0].elements.map((e) => e.id).join()), 'every continuation has the same element ids (it morphs)')
ok(f2.slides.every((s) => text(s, 'ltc-title')!.html === 'Long'), 'and the same title')
ok(new Set(f2.slides.map((s) => s.id)).size === f2.slides.length && f2.slides[0].id === long[0].id, 'continuations get fresh slide ids; the first keeps its own')
ok(bodies.every((b) => fake([b])[0] <= 1), 'every part fits')
ok(bodies.every((b) => b.fontSize === bodies[0].fontSize), `every part is the same size (${bodies[0].fontSize}px)`)
ok(fitCalls <= 3 + f2.split, `measurement is batched (${fitCalls} calls for ${f2.split} splits)`)

const bigTitle = build('## ' + 'A very long title that keeps going '.repeat(3) + '\n- x')
const t0 = text(bigTitle[0], 'ltc-title')!
const f3 = fitSlides(bigTitle, fake, fitId)
const t3 = text(f3.slides[0], 'ltc-title')!
ok(f3.slides.length === 1 && t3.html === t0.html, 'a long title is never split')
ok(t3.fontSize < t0.fontSize && t3.fontSize >= fitFloor(t0), `it shrinks to its floor at most (${t0.fontSize} → ${t3.fontSize})`)
ok(truncateHtml('<b>one two</b> three', 1) === '<b>one…</b>' && truncateHtml('a <a href="https://x.y/">b c</a> d', 2) === 'a <a href="https://x.y/">b…</a>',
  'truncateHtml cuts at a word and closes what it opened')
ok(htmlToPlain('A &amp; B<br><b>C</b>&nbsp;D') === 'A & B\nC D', 'htmlToPlain: tags out, entities decoded')

const hugeTitleText = 'A very long title that keeps going '.repeat(20).trim()
const hugeTitle = build('## ' + hugeTitleText + '\n- x\nNotes: said aloud')
const f4 = fitSlides(hugeTitle, fake, fitId)
const t4 = text(f4.slides[0], 'ltc-title')!
ok(fake([t4])[0] <= 1 && t4.html.endsWith('…') && t4.fontSize === fitFloor(text(hugeTitle[0], 'ltc-title')!),
  `a title too long at its floor is cut with … so it fits (${t4.html.length} of ${hugeTitleText.length} chars)`)
ok(f4.slides[0].notes === 'said aloud\n\n' + hugeTitleText && f4.truncated === 1 && f4.overflowing === 0, 'its full text goes to the speaker notes, after the notes it had')

// a long body: the split measures a bounded number of boxes per part,
// however long the body (measuring every prefix was cubic and froze the tab)
let measured = 0
const counting: OverflowFn = (els) => { measured += els.length; return fake(els) }
const many = Array.from({ length: 2000 }, (_, i) => `- item ${i} with some words`)
const manyBuilt = build('## Many\n' + many.join('\n'))
const f5 = fitSlides(manyBuilt, counting, fitId)
const parts5 = f5.slides.map((s) => text(s, 'ltc-body')!)
ok(parts5.every((b) => fake([b])[0] <= 1) && f5.overflowing === 0, `2000 bullets: every part fits (${f5.slides.length} slides)`)
ok(parts5.map((b) => b.html).join('<br>').split('<br>').length === 2000, 'and every bullet is on exactly one of them')
ok(measured <= 12 * f5.slides.length, `the measuring is bounded: ${measured} boxes for ${f5.slides.length} slides`)
const gate5 = withDropReport(() => manyBuilt.map((s) => sanitizeSlide(s)))
ok(manyBuilt.length > 1 && gate5.dropped.length === 0, `a body past the gate's 64 KB html limit is built in parts, so the gate drops nothing (${manyBuilt.length} parts)`)

const tiny = Array.from({ length: 3000 }, () => '- a')
const f6 = fitSlides(build('## Tiny\n' + tiny.join('\n')), fake, fitId)
ok(f6.overflowing > 0 && f6.slides.map((s) => text(s, 'ltc-body')!.html).join('<br>').split('<br>').length === 3000,
  `past ${OUTLINE_LIMITS.splitsPerSlide} continuations the rest stays on the last one, counted as overflowing (${f6.overflowing}), no line lost`)
const oneLine = fitSlides(build('## One line\n' + 'word '.repeat(1200)), fake, fitId)
ok(oneLine.overflowing > 0, `a single line too long for an empty slide is counted as overflowing (${oneLine.overflowing})`)

const mixedFit = fitSlides([...build(deckMd), ...long], fake, fitId)
ok(mixedFit.slides.slice(0, 5).map((s) => s.id).join() === 's1,s2,s3,s4,s5' && mixedFit.slides.length === 5 + f2.slides.length, 'continuations go right after their own slide')

console.log('\nrich blocks: grammar\n')
// Run only where the exports exist: on the base the first row is already red,
// and the section must not crash the rig before its summary line.
if (typeof (O as Record<string, unknown>).fitRich === 'function') {
  type Blk = NonNullable<O.OutlineSlide['blocks']>[number]
  const blk = (md: string, slide = 0, i = 0): Blk | undefined => parseOutline(md)[slide]?.blocks?.[i]
  const g1 = blk('## C\n```js\nlet a = 1\n```')
  ok(g1?.k === 'code' && g1.lang === 'js' && g1.text === 'let a = 1', `G1 a \`\`\`js fence is a code block with its language (${JSON.stringify(g1)})`)
  const g1b = blk('## C\n```JavaScript\nx\n```')
  ok(g1b?.k === 'code' && g1b.lang === 'js', 'G1 ```JavaScript → js (codeLanguage aliases)')
  const g1c = blk('## C\n```foo\nx\n```')
  ok(g1c?.k === 'code' && !('lang' in g1c), 'G1 an unknown info string: code with no language')
  const g1d = parseOutline('## C\n- a\n```\n```\n- b')[0]
  ok(!g1d.blocks?.length && g1d.body.join('|') === '- a|- b', `G1 an empty fence is no block (${JSON.stringify(g1d)})`)

  const g2 = blk('## M\n$$\nx^2\n$$')
  ok(g2?.k === 'math' && g2.tex === 'x^2', `G2 $$ / x^2 / $$ is maths (${JSON.stringify(g2)})`)
  const g2b = blk('## M\n$$a+b$$')
  ok(g2b?.k === 'math' && g2b.tex === 'a+b', 'G2 a line that is only $$a+b$$ is maths')
  const g2c = parseOutline('## M\n$$\nx^2\n- more')[0]
  ok(!g2c.blocks?.length && g2c.body.join('|') === '$$|x^2|- more', `G2 an unclosed $$ stays body text (${g2c.body.join('|')})`)
  const g2d = blk('## M\n```\n$$\nx\n$$\n```')
  ok(g2d?.k === 'code' && g2d.text === '$$\nx\n$$', 'G2 $$ inside a ``` fence is code content')
  const g2e = blk('## M\n```math\n\\alpha + 1\n```')
  ok(g2e?.k === 'math' && g2e.tex === '\\alpha + 1', '```math is maths')
  const g2f = blk('## M\n$$\na \\\\\nb\n$$')
  ok(g2f?.k === 'math' && g2f.tex === 'a \\\\ b', 'G2 maths lines join with a space; \\\\ survives as TeX')
  const g2g = blk('## M\n$$\n' + 'x+'.repeat(1100) + '1\n$$')
  ok(g2g?.k === 'code' && g2g.lang === 'latex' && g2g.text === 'x+'.repeat(1100) + '1', 'a formula past 2 000 characters is a latex code block (lossless)')

  const g3 = blk('## T\n| Name | Price | Mid |\n|:--|--:|:-:|\n| a | 1 | x \\| y |\n| b |\n| c | 3 | p | q |')
  ok(g3?.k === 'table' && g3.align.join() === 'left,right,center', `G3 separator colons align the columns (${g3?.k === 'table' ? g3.align.join() : '-'})`)
  ok(g3?.k === 'table' && g3.header.join('|') === 'Name|Price|Mid' && g3.rows.length === 3, 'G3 the header and three rows')
  ok(g3?.k === 'table' && g3.rows[0][2] === 'x | y', 'G3 \\| is a literal pipe')
  ok(g3?.k === 'table' && g3.rows[1].length === 3 && g3.rows[1][1] === '' && g3.rows[1][2] === '', 'G3 a ragged row is padded')
  ok(g3?.k === 'table' && g3.rows[2].length === 3 && g3.rows[2][2] === 'p | q', 'G3 extra cells are joined into the last one (lossless)')
  const g3b = parseOutline('## T\n| a | b |\n| 1 | 2 |')[0]
  ok(!g3b.blocks?.length && g3b.body.length === 2, 'G3 pipes with no separator row stay body text')
  const wideRows = [Array.from({ length: 13 }, (_, i) => `c${i}`), Array.from({ length: 13 }, () => '---'), Array.from({ length: 13 }, (_, i) => `${i}`)]
  const wideLines = wideRows.map((r) => '| ' + r.join(' | ') + ' |')
  const g3c = blk('## T\n' + wideLines.join('\n'))
  ok(g3c?.k === 'code' && g3c.text === wideLines.join('\n'), 'G3 13 columns: a code block whose text is the raw lines')

  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP4z8AARwzEcQCukw/x0F8jngAAAABJRU5ErkJggg=='
  const g4 = blk(`## P\n![A red square](${PNG})\n- caption`)
  ok(g4?.k === 'image' && g4.alt === 'A red square' && g4.src === PNG, 'G4 an embedded picture is an image block with its alt')
  const bigSrc = 'data:image/png;base64,' + 'A'.repeat(300_000)
  const g4b = parseOutline(`## P\n![big](${bigSrc})\n- after\n## Next\n- kept`)
  ok(g4b[0].blocks?.[0]?.k === 'image' && (g4b[0].blocks[0] as { src: string }).src === bigSrc && g4b.length === 2 && g4b[1].body[0] === '- kept',
    `G4 a 300 000-character picture (past the ${OUTLINE_LIMITS.chars}-character cap) survives byte for byte, and so does the text after it`)
  const many41 = parseOutline('## P\n' + Array.from({ length: 41 }, (_, i) => `![p${i}](${PNG})`).join('\n'))
  ok(many41[0].blocks?.length === OUTLINE_LIMITS.images, `G4 41 pictures → ${OUTLINE_LIMITS.images} blocks (${many41[0].blocks?.length})`)
  ok(!parseOutline('## P\n![x](data:text/html;base64,PHNjcmlwdD4=)\n- y')[0].blocks?.length, 'a non-image data URI is left out')

  const g5 = parseOutline('## L\n![chart](https://example.com/x.png)\n- text')[0]
  ok(!g5.blocks?.length && g5.notes?.includes('chart <https://example.com/x.png>') && g5.linkedImages === 1 && g5.body.join('|') === '- text',
    `G5 a linked picture: no block, its link in the notes, counted (${JSON.stringify(g5)})`)

  const segMd = '## S\ntext A\n```\none\n```\ntext B\n```\ntwo\n```\ntext C\nNotes: said'
  const g6 = build(segMd)
  const code = (s: Slide) => s.elements.find((e) => e.id === O.OL_IDS.code) as CodeElement | undefined
  ok(g6.length === 2, `G6 text A / code / text B / code / text C → 2 slides (${g6.length})`)
  ok(text(g6[0], 'ltc-body')?.html === 'text A' && code(g6[0])?.content === 'one', 'G6 slide 1: text A + the first code block')
  ok(text(g6[1], 'ltc-body')?.html === 'text B<br>text C' && code(g6[1])?.content === 'two', `G6 slide 2: text B and the trailing text C + the second (${text(g6[1], 'ltc-body')?.html})`)
  ok(g6.every((s) => text(s, 'ltc-title')?.html === 'S') && g6[0].notes === 'said' && g6[1].notes === '', 'G6 same title; the notes only on the first')

  const g7 = parseOutline('# Deck\nsub\n```\ncode()\n```\n## X\n- y')
  ok(g7.map((s) => s.kind + ':' + s.title).join(',') === 'title:Deck,content:Deck,content:X' && g7[0].subtitle === 'sub' && g7[1].blocks?.[0]?.k === 'code',
    `G7 a block under the title heading goes on a follow-on content slide (${g7.map((s) => s.kind + ':' + s.title).join(',')})`)
  const g7b = outlineToSlides(g7, deck, counter())
  ok(!!code(g7b[1]) && text(g7b[1], 'ltc-title')?.html === 'Deck' && text(g7b[0], 'lt-title')?.html === 'Deck', 'G7 built: the title slide, then Deck with ol-code')

  const g8 = parseOutline('Intro\n  point\n  ```js\n  run()\n  ```\nNext\n  - y')
  ok(g8.length === 2 && g8[0].title === 'Intro' && g8[0].blocks?.[0]?.k === 'code' && (g8[0].blocks[0] as { text: string }).text === 'run()' && g8[0].body.join('|') === '- point',
    `G8 outline mode: an indented fence attaches a code block to its title (${JSON.stringify(g8[0])})`)

  const g9 = blk(`## F\n\`\`\`md\n![logo](${PNG})\n\`\`\``)
  ok(g9?.k === 'code' && g9.text === `![logo](${PNG})`, 'G9 an embedded picture inside a fence stays verbatim code content')

  ok(looksLikeOutline('# T\n| a | b |\n|---|---|\n| 1 | 2 |'), 'G10 # over a pipe table is an outline')
  ok(looksLikeOutline(`# T\n![x](${PNG})`), 'G10 # over a picture is an outline')
  ok(!looksLikeOutline('```\n# x\n```'), 'G10 a fenced # is still not')
  ok(!looksLikeOutline('# T\na | b'), 'G10 a stray pipe without a separator row is not')

  console.log('\nrich blocks: build\n')
  const KINDS = `## Code\nintro\n\`\`\`js\nlet x = 1\n\`\`\`\n## Maths\nwhy\n$$\nx^2\n$$\n## Table\nprices\n| a | b |\n|:-|-:|\n| 1 | 2 |\n## Picture\n- cap\n![pic](${PNG})`
  const rich = build(KINDS)
  const kindOf = { code: 'code', math: 'text', table: 'table', image: 'image' } as const
  for (const [k, id] of Object.entries(O.OL_IDS)) {
    const s = rich.find((x) => x.elements.some((e) => e.id === id))
    ok(!!s && s.elements.find((e) => e.id === id)!.type === kindOf[k as keyof typeof kindOf] && !!text(s, 'ltc-title'), `B1 ${k}: an ${id} ${kindOf[k as keyof typeof kindOf]} element beside ltc-title`)
  }
  ok(!rich.some((s) => s.elements.some((e) => /-[a-z0-9]+-[a-z0-9]{5,}$/.test(e.id))), 'B1 no element id is minted from a clock or random')
  ok(JSON.stringify(rich) === JSON.stringify(build(KINDS)), 'B1 deterministic: two runs are identical')

  const L = builtinLayouts(deck.size).find((l) => l.id === 'layout-title-content')!
  const LB = L.elements.find((e) => e.id === 'ltc-body')!
  const B = { x: LB.x, y: LB.y, w: LB.w, h: LB.h }
  const G = Math.round((40 * deck.size.width) / 1600)
  const frame = (e: { x: number; y: number; w: number; h: number }) => `${e.x},${e.y},${e.w},${e.h}`
  for (const md of ['## A\n```\nx\n```', '## A\n$$x$$', '## A\n| a | b |\n|-|-|\n| 1 | 2 |', `## A\n![p](${PNG})`]) {
    const s = build(md)[0]
    const el = s.elements.find((e) => e.id.startsWith('ol-'))!
    ok(!text(s, 'ltc-body') && frame(el) === frame(B), `B2 title + ${el.type} only: no ltc-body, the block takes the body frame (${frame(el)})`)
  }
  const inside = (e: { x: number; y: number; w: number; h: number }) => e.x >= B.x && e.y >= B.y && e.x + e.w <= B.x + B.w && e.y + e.h <= B.y + B.h
  const sCode = rich[0], sMath = rich[1], sTable = rich[2], sPic = rich[3]
  const bodyOf = (s: Slide) => text(s, 'ltc-body')!
  const elOf = (s: Slide, id: string) => s.elements.find((e) => e.id === id)!
  ok(bodyOf(sCode).x + bodyOf(sCode).w + G <= elOf(sCode, 'ol-code').x, 'B3 code: the text on the left, the code to its right')
  ok(bodyOf(sTable).x + bodyOf(sTable).w + G <= elOf(sTable, 'ol-table').x, 'B3 a narrow table: beside the text')
  ok(elOf(sPic, 'ol-image').x === B.x && bodyOf(sPic).x >= elOf(sPic, 'ol-image').x + elOf(sPic, 'ol-image').w + G, 'B3 a picture: on the left, the text to its right')
  ok(bodyOf(sMath).y + bodyOf(sMath).h <= elOf(sMath, 'ol-math').y, 'B3 maths: below the text')
  const wide6 = build('## W\ntext\n| a | b | c | d | e | f |\n|-|-|-|-|-|-|\n| 1 | 2 | 3 | 4 | 5 | 6 |')[0]
  ok(bodyOf(wide6).y + bodyOf(wide6).h <= elOf(wide6, 'ol-table').y, 'B3 a table of 5+ columns: below the text')
  ok(rich.concat(wide6).every((s) => s.elements.filter((e) => e.id.startsWith('ol-') || e.id === 'ltc-body').every(inside)), 'B3 everything lies inside the body frame')

  const all4 = build(KINDS + '\n' + segMd + '\n## W\n' + wideLines.join('\n'))
  const gate4 = withDropReport(() => all4.map((s) => sanitizeSlide(s)))
  ok(gate4.dropped.length === 0, `B4 the gate drops nothing (${JSON.stringify(gate4.dropped).slice(0, 200)})`)
  ok(JSON.stringify(gate4.result) === JSON.stringify(all4), 'B4 the gate is a fixed point for the new elements')

  const hostile5 = build('## H\n| a | b |\n|-|-|\n| <img src=x onerror=alert(1)> | 2 |\n## M\n$$a<b$$\n## C\n```\nif (a < b && c) {}\n```')
  const cell = (elOf(hostile5[0], 'ol-table') as TableElement).rows[1].cells[0].html
  ok(cell.includes('&lt;img') && !cell.includes('<img'), `B5 a cell's markup is escaped (${cell})`)
  ok((elOf(hostile5[1], 'ol-math') as TextElement).html === '$$a&lt;b$$', 'B5 maths is escaped: $$a&lt;b$$')
  ok((elOf(hostile5[2], 'ol-code') as CodeElement).content === 'if (a < b && c) {}', 'B5 code content is the raw text (the renderer tokenises it into DOM)')

  const sixty = Array.from({ length: 60 }, (_, i) => `line(${i})`)
  const b6 = build('## Long code\n```\n' + sixty.join('\n') + '\n```')
  ok(b6.length === 3 && b6.map((s) => (elOf(s, 'ol-code') as CodeElement).content.split('\n').length).join() === '24,24,12', `B6 60 lines of code → 3 slides, 24/24/12 (${b6.length})`)
  ok(b6.map((s) => (elOf(s, 'ol-code') as CodeElement).content).join('\n') === sixty.join('\n') && b6.every((s) => text(s, 'ltc-title')?.html === 'Long code'), 'B6 the parts join to the original; same title')
  const rows30 = Array.from({ length: 30 }, (_, i) => `| r${i} | ${i} |`)
  const b6t = build('## Long table\n| k | v |\n|-|-|\n' + rows30.join('\n'))
  const tbl = (s: Slide) => elOf(s, 'ol-table') as TableElement
  ok(b6t.length === 3 && b6t.every((s) => tbl(s).rows[0].cells.map((c) => c.html).join() === 'k,v'), `B6 a 30-row table → 3 slides, the header repeated (${b6t.length})`)
  ok(b6t.flatMap((s) => tbl(s).rows.slice(1).map((r) => r.cells[0].html)).join() === rows30.map((_, i) => `r${i}`).join(), 'B6 the body rows, concatenated, are the original')

  // validate.ts's duplicate-id and morph-key-collision rules, per slide (the
  // validator needs a DOM; the browser rig runs bento.validate() on these)
  ok(all4.every((s) => new Set(s.elements.map((e) => e.id)).size === s.elements.length && s.elements.every((e) => !('morphId' in e))),
    'B7 no slide has two elements with one id, and no morphId is set (morph keys are the ids)')

  const titleInk = text(sCode, 'ltc-title')!.color
  ok((elOf(sCode, 'ol-code') as CodeElement).color === titleInk && (elOf(sMath, 'ol-math') as TextElement).color === titleInk, 'B8 code and maths wear the title colour')
  // a slide on a dark background (a deck's own dark layout)
  const darkT = JSON.parse(JSON.stringify(build('## D')[0])) as Slide
  darkT.background = '#101820'
  O.placeBlock(darkT, { k: 'table', header: ['a', 'b'], rows: [['1', '2']], align: [undefined, undefined] }, deck)
  ok((elOf(darkT, 'ol-table') as TableElement).style.color === readableInk('#101820') && (elOf(darkT, 'ol-table') as TableElement).style.borderColor === 'rgba(255,255,255,0.16)',
    `B8 on a dark slide the table reads: style.color ${(elOf(darkT, 'ol-table') as TableElement).style.color}`)

  // a deck layout with no body slot: the block goes under the title
  const noBody = JSON.parse(JSON.stringify(build('## N')[0])) as Slide
  noBody.elements = noBody.elements.filter((e) => e.id !== 'ltc-body')
  O.placeBlock(noBody, { k: 'code', text: 'x' }, deck)
  const nt = text(noBody, 'ltc-title')!, nc = elOf(noBody, 'ol-code')
  ok(nc.x === nt.x && nc.w === nt.w && nc.y === nt.y + nt.h + G && nc.y + nc.h === deck.size.height - Math.round((72 * deck.size.height) / 900),
    `no body slot: the block takes the area under the title (${frame(nc)})`)

  const fakeDoc = { assets: {} } as unknown as BentoDoc
  const twoPics = JSON.parse(JSON.stringify([sPic, sPic])) as Slide[]
  const nI = O.internOutlineImages(fakeDoc, twoPics)
  const srcs = twoPics.map((s) => (elOf(s, 'ol-image') as ImageElement).src)
  ok(nI === 2 && Object.keys(fakeDoc.assets!).length === 1 && srcs.every((x) => x === `asset:${Object.keys(fakeDoc.assets!)[0]}`) && fakeDoc.assets![Object.keys(fakeDoc.assets!)[0]] === PNG,
    'B9 internOutlineImages: one asset for two identical pictures, both srcs asset:<key>')
  ok((elOf(sPic, 'ol-image') as ImageElement).alt === 'pic', 'the alt text rides on the image')

  console.log('\nrich blocks: fit (fake measurer)\n')
  let boxCalls = 0, tableCalls = 0
  const codeOver = (el: CodeElement | TextElement) => {
    if (el.type === 'code') {
      const ls = el.content.split('\n')
      return Math.max(0, Math.ceil(Math.max(ls.length * el.fontSize * el.lineHeight - el.h, Math.max(...ls.map((l) => l.length)) * 0.6 * el.fontSize - el.w)))
    }
    return Math.max(0, Math.ceil(el.html.length * 0.5 * el.fontSize - el.w))
  }
  const fakeRich: O.RichMeasure = {
    box: (els) => { boxCalls++; return els.map(codeOver) },
    tableHeight: (els) => { tableCalls++; return els.map((t) => t.rows.length * (t.style.fontSize * 1.3 + 2 * t.style.cellPadY)) },
  }
  const wideCode = build('## W\n```\n' + 'x'.repeat(110) + '\n```')
  const f0 = (elOf(wideCode[0], 'ol-code') as CodeElement).fontSize
  const fr1 = O.fitRich(wideCode, fakeRich)
  const c1 = elOf(fr1.slides[0], 'ol-code') as CodeElement
  ok(codeOver(elOf(wideCode[0], 'ol-code') as CodeElement) > 1 && c1.fontSize < f0 && c1.fontSize >= Math.max(12, Math.round(0.5 * f0)) && codeOver(c1) <= 1 && fr1.overflowing === 0,
    `F1 a wide code line shrinks until it fits (${f0} → ${c1.fontSize})`)
  const fr2 = O.fitRich(build('## W\n```\n' + 'x'.repeat(400) + '\n```'), fakeRich)
  ok((elOf(fr2.slides[0], 'ol-code') as CodeElement).fontSize === Math.max(12, Math.round(0.5 * f0)) && fr2.overflowing === 1, 'F2 code too wide even at its floor: at the floor, counted')
  const shortT = build('## T\n| a | b |\n|-|-|\n| 1 | 2 |')
  const t0 = elOf(shortT[0], 'ol-table') as TableElement
  const fr3 = O.fitRich(shortT, fakeRich)
  const t3 = elOf(fr3.slides[0], 'ol-table') as TableElement
  const nat = 2 * (t0.style.fontSize * 1.3 + 2 * t0.style.cellPadY)
  ok(t3.style.fontSize === t0.style.fontSize && t3.h === Math.ceil(nat) && t3.h < t0.h, `F3 a short table keeps its size and its box shrinks to its rows (h ${t0.h} → ${t3.h})`)
  const tallT = build('## T\n| a | b |\n|-|-|\n' + Array.from({ length: 12 }, (_, i) => `| ${i} | x |`).join('\n'))
  const tt0 = elOf(tallT[0], 'ol-table') as TableElement
  const fr4 = O.fitRich(tallT, fakeRich)
  const tt4 = elOf(fr4.slides[0], 'ol-table') as TableElement
  ok(13 * (tt0.style.fontSize * 1.3 + 2 * tt0.style.cellPadY) > tt0.h && tt4.style.fontSize < tt0.style.fontSize && tt4.style.cellPadY < tt0.style.cellPadY && tt4.h <= tt0.h && fr4.overflowing === 0,
    `F4 a tall table shrinks type and padding to fit (${tt0.style.fontSize} → ${tt4.style.fontSize}, h ${tt4.h} ≤ ${tt0.h})`)
  const hugeFit: O.RichMeasure = { ...fakeRich, tableHeight: (els) => els.map(() => 10_000) }
  ok(O.fitRich(tallT, hugeFit).overflowing === 1, 'F5 a table too tall even at its floor is counted')
  const longMath = build('## M\n$$' + 'a+'.repeat(60) + 'b$$')
  const m0 = elOf(longMath[0], 'ol-math') as TextElement
  const m6 = elOf(O.fitRich(longMath, fakeRich).slides[0], 'ol-math') as TextElement
  ok(codeOver(m0) > 1 && m6.fontSize < m0.fontSize, `F6 a long formula shrinks (${m0.fontSize} → ${m6.fontSize})`)
  boxCalls = 0; tableCalls = 0
  const ten = build(Array.from({ length: 10 }, (_, i) => i % 2 ? `## C${i}\n\`\`\`\n${'y'.repeat(100 + i)}\n\`\`\`` : `## T${i}\n| a | b |\n|-|-|\n| 1 | 2 |`).join('\n'))
  O.fitRich(ten, fakeRich)
  ok(ten.length === 10 && boxCalls <= 2 && tableCalls <= 1, `F7 batched: ${boxCalls} box calls and ${tableCalls} table call for 10 rich slides`)
  const withBody = build('## Both\n' + forty.join('\n') + '\n```\n' + 'z'.repeat(100) + '\n```')
  const r8 = O.fitRich(withBody, fakeRich)
  const f8 = fitSlides(r8.slides, fake, fitId)
  const codes8 = f8.slides.map((s) => elOf(s, 'ol-code') as CodeElement)
  ok(f8.slides.length >= 2 && codes8.every((c) => c && c.id === 'ol-code' && c.content === codes8[0].content && c.fontSize === codes8[0].fontSize),
    `F8 fitRich then fitSlides: every body continuation carries the same fitted ol-code (${f8.slides.length} slides)`)

  console.log('\nrich blocks: hardening (unreadable pictures, said not silent, portrait, one table size)\n')
  const hasDecodes = typeof (O as Record<string, unknown>).decodes === 'function'
  ok(hasDecodes, 'outline.ts exports decodes (a data URI payload check)')
  const bad = parseOutline('## Bad\n![bad](data:image/png;base64,abcde)\n- t')[0]
  ok(!bad.blocks?.length && bad.droppedImages === 1 && bad.body.join('|') === '- t',
    `H1 a malformed base64 picture never becomes a block (it would reach doc.assets and break the offload pass); counted (${JSON.stringify(bad)})`)
  const badPct = parseOutline('## Bad\n![bad](data:image/svg+xml,%E0%A4%A)\n- t')[0]
  ok(!badPct.blocks?.length && badPct.droppedImages === 1, 'H1 a non-base64 picture whose percent-encoding does not decode is left out and counted')
  const junk = parseOutline('## Bad\n![bad](data:image/png;base64,ab$d)\n- t')[0]
  ok(!junk.blocks?.length && junk.droppedImages === 1, 'H1 base64 with characters outside the alphabet is left out')
  ok(parseOutline(`## Good\n![ok](${PNG})`)[0].blocks?.[0]?.k === 'image', 'H1 a well-formed picture still becomes one')
  const over = parseOutline('## P\n' + Array.from({ length: OUTLINE_LIMITS.images + 2 }, (_, i) => `![p${i}](${PNG})`).join('\n'))
  ok(over[0].droppedImages === 2, `H2 pictures past the per-paste limit are counted for the toast (${over[0].droppedImages})`)
  const built2 = outlineToSlides(over, deck, counter())
  ok(built2.every((x) => !('droppedImages' in x) && !('linkedImages' in x)), 'H2 the counts never reach a built slide (no new document field)')
  const tok = parseOutline(`## T\nlook \uE0010\uE001 here\n![x](${PNG})`)
  ok(tok.every((o) => !o.body.join('').includes('data:') && !o.title.includes('data:')), `H3 a literal parking token in the text is not replaced by a picture's URI (${JSON.stringify(tok.map((o) => o.body))})`)
  const tall = JSON.parse(JSON.stringify(build('## Tall\n- some text')[0])) as Slide
  const tb = text(tall, 'ltc-body')!
  Object.assign(tb, { x: 60, y: 300, w: 900, h: 1400 })
  O.placeBlock(tall, { k: 'code', text: 'const answer = computeTheAnswerToEverything(42, options)' }, { ...deck, size: { width: 1080, height: 1920 } })
  const tc = elOf(tall, 'ol-code')
  ok(tc.x === 60 && tc.w === 900 && tc.y > tb.y + tb.h - 1 && tb.w === 900,
    `H4 a tall frame (portrait deck) stacks code below its text instead of squeezing it beside (${frame(tc)}; body ${frame(tb)})`)
  const t30 = build('## Big\n| a | b |\n|-|-|\n' + Array.from({ length: 30 }, (_, i) => `| ${i} | x |`).join('\n'))
  const rowsFit: O.RichMeasure = { ...fakeRich, tableHeight: (els) => els.map((t) => t.rows.length * (t.style.fontSize * 2.4 + 2 * t.style.cellPadY)) }
  const r30 = O.fitRich(t30, rowsFit).slides.map((x) => elOf(x, 'ol-table') as TableElement)
  ok(t30.length >= 3 && r30.every((x) => x.style.fontSize === r30[0].style.fontSize),
    `H5 the parts of one split table share one type size (${r30.map((x) => x.style.fontSize).join(', ')})`)
  const indep = O.fitRich([t30[0], ...build('## Other\n| a | b |\n|-|-|\n| 1 | 2 |')], rowsFit).slides.map((x) => elOf(x, 'ol-table') as TableElement)
  ok(indep[1].style.fontSize > indep[0].style.fontSize, `H5 a different table on the next slide keeps its own size (${indep.map((x) => x.style.fontSize).join(', ')})`)
} else ok(false, 'rich blocks: outline.ts has no fitRich (the section did not run)')

console.log('\ninsertion point (the editor\'s)\n')
const deckWithStates = [{ id: 'a' }, { id: 'b' }, { id: 'b1', stateOf: 'b' }, { id: 'b2', stateOf: 'b' }, { id: 'c' }]
const insertAt = (cur: number) => Math.max(...unitOf(deckWithStates, parentOf(deckWithStates, cur))) + 1
ok(insertAt(1) === 4 && insertAt(2) === 4 && insertAt(0) === 1 && insertAt(4) === 5, 'after the current slide\'s last state: [a,b,b1,b2,c] from b or b1 → 4')
const dlgSrc = readFileSync(join(root, 'slides/src/editor/outlinedialog.ts'), 'utf8')
ok(/Math\.max\(\.\.\.unit\)/.test(dlgSrc) && /unitOf\(all, parentOf\(all, store\.currentIndex\)\)/.test(dlgSrc), 'outlinedialog.ts inserts with that rule')
ok((dlgSrc.match(/store\.commit\(/g) ?? []).length === 1 && /store\.readOnly\) return null/.test(dlgSrc), 'one commit, and none on a read-only deck')
ok(!/innerHTML/.test(dlgSrc), 'the dialog never writes innerHTML')

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
