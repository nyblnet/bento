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

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  parseOutline, looksLikeOutline, outlineToSlides, fitSlides, fitFloor, OUTLINE_LIMITS, OUTLINE_LAYOUT,
  truncateHtml, htmlToPlain, type OverflowFn,
  wearTheme,
} from '../slides/src/outline.ts'
import { newDoc, type Slide, type TextElement } from '../slides/src/model.ts'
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
ok(fenced[0].body.includes('# not a heading') && fenced[0].body.includes('---') && !fenced[0].notes, 'the fence is body text, verbatim; a Notes: inside it is literal')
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
