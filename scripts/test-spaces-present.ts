#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces present mode, the pure half — where a page splits into slides,
// and the presence token a presenter carries for follow-me.
//
//   node scripts/test-spaces-present.ts      # or: node scripts/test-spaces.mjs present
//
// (Run directly, through scripts/lib/ts-resolve-hooks.mjs: presentplan.ts
// reaches fields.ts, which imports './model' without an extension. Not
// bundled, so a base without the present modules fails to load them BY NAME,
// which is what check.mjs --red-on-base reads as "did not exist on base".)
//
// WHAT THIS PROVES.
//   1. THE SPLIT. h1 and h2 open a slide and are ON it; a divider opens one and
//      is not drawn; h3 stays in the body; content before the first heading is
//      an untitled slide; a heading's nested children travel with it; nothing
//      inside a container (a toggle, a callout) breaks; the fields strip rides
//      on the title slide; a slide of nothing is dropped and a lone heading is
//      not; an empty heading breaks like a divider and is never a blank slide. An empty page and a page with only a title are one slide.
//   2. IT IS THE DECK EXPORT'S SPLIT, not a copy of it: on every page of the
//      starter space, the titled sections present opens are exactly the slide
//      titles "Export page as slides…" writes, in order — so if todeck.ts's
//      rule changes, both move, and if somebody forks the rule here, this fails.
//   3. THE TOKEN. presentMark/readPresentMark round-trip; anything that is not
//      exactly the token's shape — another prefix, a non-array, an index past
//      the total, a sign, a fraction, five-plus digits — is refused, because a
//      peer's presence is untrusted input; presentingSel() carries the token
//      only while a show is being given.
//   4. NOTHING IS WRITTEN. Planning a page leaves the document byte-identical.

import { register } from 'node:module'
import type { PresentSlide } from '../spaces/src/presentplan.ts'
import type { Page, Block } from '../spaces/src/model.ts'
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { planSlides } = await import('../spaces/src/presentplan.ts')
const { PRESENT_MARK, presentMark, readPresentMark, setPresenting, presentingSel } = await import('../spaces/src/presentmark.ts')
const { pageToDeck } = await import('../spaces/src/todeck.ts')
const { starterDoc } = await import('../spaces/src/starter.ts')

let checks = 0
let failures = 0
function ok(cond: unknown, msg: string): void {
  checks++
  if (cond) console.log(`  ok    ${msg}`)
  else { failures++; console.log(`  FAIL  ${msg}`) }
}

let n = 0
const b = (type: string, html = '', extra: Partial<Block> = {}): Block => ({ id: `b${++n}`, type, html, ...extra } as Block)
const page = (blocks: Block[], title = 'Talk'): Page => ({ id: 'p1', title, blocks } as Page)
/** a compact picture of a plan: kind:title[block ids] */
const shape = (slides: PresentSlide[]): string =>
  slides.map((s) => `${s.kind === 'title' ? 'T' : 'S'}:${s.title}[${s.blocks.map((x) => x.id).join(',')}]`).join(' | ')

console.log('\nthe split\n')
{
  const p = page([])
  const s = planSlides(p)
  ok(s.length === 1 && s[0].kind === 'title' && s[0].title === 'Talk' && s[0].blocks.length === 0,
    `an empty page presents as its title slide alone (${shape(s)})`)
}
{
  const s = planSlides(page([b('p', '')], 'Only a title'))
  ok(s.length === 1 && s[0].title === 'Only a title', `a page with only a title (and the empty line every page has) is one slide (${shape(s)})`)
}
{
  const s = planSlides({ id: 'p', title: 'x' } as Page)
  ok(s.length === 1, 'a page with no blocks array at all (a hand-written file) still presents, as one slide')
}
{
  n = 0
  const blocks = [b('p', 'Intro'), b('h1', 'First'), b('p', 'one'), b('h2', 'Second'), b('p', 'two'), b('h3', 'Sub'), b('p', 'three')]
  const s = planSlides(page(blocks))
  ok(shape(s) === 'T:Talk[] | S:[b1] | S:First[b2,b3] | S:Second[b4,b5,b6,b7]',
    `h1 and h2 open a slide and are on it; h3 stays in the body; the intro is untitled (${shape(s)})`)
}
{
  n = 0
  const blocks = [b('h1', 'A'), b('p', 'a'), b('divider'), b('p', 'after the rule')]
  const s = planSlides(page(blocks))
  ok(shape(s) === 'T:Talk[] | S:A[b1,b2] | S:[b4]', `a divider opens an untitled slide and is not drawn (${shape(s)})`)
}
{
  n = 0
  const blocks = [b('divider'), b('divider'), b('p', ''), b('h2', 'Alone'), b('divider'), b('p', '&nbsp;')]
  const s = planSlides(page(blocks))
  ok(shape(s) === 'T:Talk[] | S:Alone[b4]', `two rules in a row and a trailing empty line make no slide; a lone heading does (${shape(s)})`)
}
{
  n = 0
  const blocks = [b('h1', ''), b('h2', '<b> </b>&nbsp;'), b('p', 'after two empty headings'), b('h2', '<img src="data:image/png;base64,AA" alt="">')]
  const s = planSlides(page(blocks))
  ok(shape(s) === 'T:Talk[] | S:[b3] | S:[b4]',
    `an EMPTY heading breaks like a divider — not drawn, no stand-in title — so it never makes a blank slide; a heading holding only a picture is not empty (${shape(s)})`)
  ok(s.every((x) => x.title !== 'Untitled'), 'no slide is titled with the deck export\'s English stand-in')
}
{
  n = 0
  const h = b('h1', 'A')
  const tog = b('toggle', 'Details')
  const blocks = [h, tog, b('h2', 'Inside', { parent: tog.id }), b('p', 'folded', { parent: tog.id }), b('callout', 'note')]
  const call = blocks[4]
  blocks.push(b('h2', 'In the callout', { parent: call.id }), b('h1', 'B'))
  const s = planSlides(page(blocks))
  ok(shape(s) === 'T:Talk[] | S:A[b1,b2,b3,b4,b5,b6] | S:B[b7]',
    `a heading inside a toggle or a callout does not break — the container takes it along (${shape(s)})`)
}
{
  n = 0
  const h = b('h2', 'Parent')
  const blocks = [h, b('p', 'child', { parent: h.id }), b('bullet', 'item', { parent: h.id })]
  const l = b('bullet', 'outer')
  blocks.push(l, b('bullet', 'inner', { parent: l.id }))
  const s = planSlides(page(blocks))
  ok(shape(s) === 'T:Talk[] | S:Parent[b1,b2,b3,b4,b5]', `a heading's nested children and a nested list travel with their section (${shape(s)})`)
}
{
  n = 0
  const p0 = b('p', 'lead')
  const blocks = [p0, b('h2', 'Nested heading', { parent: p0.id }), b('p', 'under it')]
  const s = planSlides(page(blocks))
  ok(shape(s) === 'T:Talk[] | S:[b1] | S:Nested heading[b2,b3]',
    `a heading indented under a paragraph still breaks — the deck export's rule (no container owns it) (${shape(s)})`)
}
{
  n = 0
  const blocks = [b('prop', '', { key: 'status', value: 'todo' } as Partial<Block>), b('prop', '', { key: 'priority', value: 'high' } as Partial<Block>), b('h1', 'Body'), b('p', 'x')]
  const s = planSlides(page(blocks))
  ok(shape(s) === 'T:Talk[b1,b2] | S:Body[b3,b4]', `the fields strip rides on the title slide, under the title (${shape(s)})`)
}
{
  n = 0
  const blocks = [b('h1', '<b>Bold</b> &amp; plain'), b('h2', '')]
  const s = planSlides(page(blocks))
  ok(s.length === 2 && s[1].title === 'Bold & plain', `a section's title is its heading's words; an empty heading at the end makes no blank slide (${s.map((x) => JSON.stringify(x.title)).join(', ')})`)
}

console.log('\nthe same split as "Export page as slides…"\n')
{
  const doc = starterDoc()
  let pagesChecked = 0
  for (const pg of doc.pages) {
    const planned = planSlides(pg).filter((s) => s.kind === 'section' && s.title && s.blocks.length > 1).map((s) => s.title)
    const deck = pageToDeck(doc, pg.id, { docId: 'rig', now: '2026-01-01T00:00:00.000Z' })
    // Only titles that are HEADINGS: the export also titles a board's slide
    // with the board's own name when no heading is above it ("Issues"), which
    // is a label for a table standing in for the board, not a break.
    const headings = new Set(pg.blocks.filter((x) => x.type === 'h1' || x.type === 'h2')
      .map((x) => String(x.html ?? '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').trim()))
    const titles: string[] = []
    for (const sl of deck.doc.slides.slice(1)) {
      const t = sl.elements.find((e) => (e as { role?: string }).role === 'title') as { html?: string } | undefined
      const words = (t?.html ?? '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      if (words && headings.has(words) && titles[titles.length - 1] !== words) titles.push(words)
    }
    const same = JSON.stringify(planned) === JSON.stringify(titles)
    if (!same) console.log(`        ${pg.id}: present ${JSON.stringify(planned)} / deck ${JSON.stringify(titles)}`)
    ok(same, `${pg.title}: present opens ${planned.length} titled section(s) where the deck export opens its slides`)
    pagesChecked++
  }
  ok(pagesChecked >= 8, `checked every starter page (${pagesChecked})`)
}

console.log('\nnothing is written\n')
{
  const doc = starterDoc()
  const before = JSON.stringify(doc)
  for (const pg of doc.pages) planSlides(pg)
  ok(JSON.stringify(doc) === before, 'planning every page of the starter space leaves the document byte-identical')
}

console.log('\nthe presenter\'s token\n')
{
  const m = presentMark(3, 12)
  ok(m.startsWith(PRESENT_MARK) && /\u0001/.test(m), `the token starts with a control character no minted id contains (${JSON.stringify(m)})`)
  const r = readPresentMark(['b-17', m])
  ok(r?.index === 3 && r?.total === 12, 'it round-trips from a peer\'s sel, beside an ordinary selection')
  ok(readPresentMark(['b-17']) === null && readPresentMark([]) === null, 'an ordinary selection carries no show')
  const st = readPresentMark([presentMark(3, 12, 2)])
  ok(presentMark(3, 12, 0) === m && presentMark(3, 12, 2) === `${m}+2` && st?.index === 3 && st.step === 2 && r?.step === 0,
    `build steps ride as "+k", only when there are any (${JSON.stringify(presentMark(3, 12, 2))} → ${JSON.stringify(st)})`)
  ok(presentMark(0, 1, 5000).endsWith('+999'), 'a step count is clamped to three digits')
  const bad: unknown[] = [
    null, undefined, 'x', 7, { 0: m }, [PRESENT_MARK], [`${PRESENT_MARK}12/12`], [`${PRESENT_MARK}-1/3`],
    [`${PRESENT_MARK}1.5/3`], [`${PRESENT_MARK}1/0`], [`${PRESENT_MARK}123456/999999`], [`${PRESENT_MARK}1/3x`],
    [`present:1/3`], [`\u0002present:1/3`], [` ${PRESENT_MARK}1/3`], [42, `${PRESENT_MARK}1/3/4`],
    [`${PRESENT_MARK}1/3+`], [`${PRESENT_MARK}1/3+1000`], [`${PRESENT_MARK}1/3+-1`], [`${PRESENT_MARK}1/3+1.5`], [`${PRESENT_MARK}1/3 +1`],
  ]
  const accepted = bad.filter((v) => readPresentMark(v) !== null)
  ok(accepted.length === 0, `every malformed token is refused (${bad.length} shapes${accepted.length ? `; ACCEPTED ${JSON.stringify(accepted)}` : ''})`)
  ok(presentMark(-4, 0) === `${PRESENT_MARK}0/1` && readPresentMark([presentMark(-4, 0)])?.index === 0, 'presentMark clamps what it is given to a token the reader accepts')

  setPresenting(null)
  ok(presentingSel().length === 0, 'not presenting: presence carries no token')
  setPresenting({ index: 2, total: 5 })
  const sel = presentingSel()
  ok(sel.length === 1 && readPresentMark(sel)?.index === 2, 'presenting: presence carries exactly one token, for the slide on screen')
  setPresenting(null)
  ok(presentingSel().length === 0, 'the show over: the token is gone again')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
