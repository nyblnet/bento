#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Check accessibility's rules, DOM-free (slides/src/a11y.ts).
//
//   node scripts/test-slides-a11y.ts
//
// WHAT THIS PROVES:
//   1. alt: a picture, diagram or chart with no alt is a finding; alt "" (Mark
//      decorative) and alt text are not; shapes, tables, media and hidden
//      elements never are; a full-bleed picture offers Mark decorative first;
//      a group is one finding.
//   2. alt "" is a VALUE everywhere it travels: the untrusted gate keeps it, the
//      compact form keeps it, and two sync replicas converge on it.
//   3. title: a linear slide without a title is a finding, a state is not; an
//      empty title is pointed at; the candidate is the biggest top text.
//   4. dup-title: a repeated title points at the first slide; {{page}} is
//      resolved before comparing; a hidden slide does not count.
//   5. contrast: judged with WCAG's large-text rule; text over a picture, and
//      text with no glyphs, are not judged.
//   6. small: in px at a 1280-wide slide, inline sizes and tables included.
//   7. order: paint order against the eye's (XY-cut: gutters, then bands; a
//      row of cards reads card by card, ambiguous boxes never count); the fix
//      reads title-first, keeps
//      overlapping boxes, frames, groups and entrance sequences as they were,
//      returns null when nothing better is possible, and reads RTL decks
//      right to left.
//   8. empty text, colour-only charts, endless motion, autoplay without
//      controls — each with its fix.
//      A label/value grid painted row by row is in order too (bands first is
//      the other sound reading), and the fix never makes it worse. An element
//      on a motion path, or one whose entrance travels, keeps its place
//      against what it crosses.
//   9. the list is deterministic: same keys, same order, run after run.
//  10. slide numbers are the sidebar's: states and unnumbered slides never
//      shift the numbers after them.
import { register } from 'node:module'
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { checkDeck, readingOrderFix, titleCandidate, visualOrder, deckDir, plainText, slideNumber } = await import('../slides/src/a11y.ts')
const { newDoc } = await import('../slides/src/model.ts')
const { parseDocInputReport } = await import('../slides/src/compactload.ts')
const { compactDoc, expandDoc } = await import('../slides/src/compact.ts')
const { SyncState } = await import('../slides/src/sync/crdt.ts')
const { resolveFields, fieldContext } = await import('../slides/src/render.ts')

let checks = 0, failures = 0
const ok = (cond: unknown, msg: string) => { checks++; if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`) }
const H = (s: string) => console.log(`\n${s}\n`)
type Rec = Record<string, any>
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x))

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg=='
const base = { rotation: 0, opacity: 1 }
const text = (id: string, html: string, o: Rec = {}) => ({ id, type: 'text', x: 100, y: 300, w: 600, h: 60, ...base, html, fontSize: 24, fontFamily: 'Inter', fontWeight: 400, color: '#111111', align: 'left', valign: 'top', lineHeight: 1.2, ...o })
const title = (id: string, html: string, o: Rec = {}) => text(id, html, { y: 40, fontSize: 44, role: 'title', ...o })
const image = (id: string, o: Rec = {}) => ({ id, type: 'image', x: 800, y: 300, w: 200, h: 150, ...base, src: PNG, fit: 'cover', radius: 0, ...o })
const svg = (id: string, o: Rec = {}) => ({ id, type: 'svg', x: 800, y: 500, w: 100, h: 100, ...base, svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', ...o })
const chart = (id: string, series: Rec[], o: Rec = {}) => ({ id, type: 'chart', x: 100, y: 400, w: 400, h: 250, ...base, option: { xAxis: { type: 'category', data: ['a', 'b'] }, yAxis: { type: 'value' }, series }, ...o })
const shape = (id: string, o: Rec = {}) => ({ id, type: 'shape', shape: 'rect', x: 0, y: 0, w: 300, h: 300, ...base, fill: '#eeeeee', stroke: 'transparent', strokeWidth: 0, radius: 0, ...o })
const media = (id: string, o: Rec = {}) => ({ id, type: 'media', kind: 'video', src: 'data:video/mp4;base64,AAAA', x: 700, y: 100, w: 300, h: 200, ...base, ...o })
const table = (id: string, fontSize = 18) => ({ id, type: 'table', x: 100, y: 500, w: 500, h: 100, ...base, columns: [{ w: 1 }], rows: [{ cells: [{ html: 'a' }] }], header: false, style: { headerBg: '#eee', headerColor: '#111', borderColor: '#ccc', borderWidth: 1, cellPadX: 8, cellPadY: 4, fontSize, color: '#111', radius: 0 } })
const slide = (id: string, elements: Rec[], o: Rec = {}) => ({ id, background: '#ffffff', transition: 'none', notes: '', elements, ...o })
const deck = (slides: Rec[], o: Rec = {}): Rec => { const d = newDoc() as Rec; d.slides = slides; return Object.assign(d, o) }
const run = (d: Rec, env: Rec = {}) => checkDeck(d as never, env)
const rules = (d: Rec, env: Rec = {}) => run(d, env).map((f: Rec) => `${f.rule}:${f.elId ?? ''}`)
const resolved = (d: Rec) => ({ text: (html: string, s: Rec) => resolveFields(html, fieldContext(d as never, s as never)) })

H('1. alt text')
{
  const d = deck([slide('s1', [title('t', 'Alt'), image('im'), svg('sv'), chart('ch', [{ type: 'bar', data: [1, 2] }]), image('dec', { alt: '' }), image('said', { alt: 'A cat' }),
    shape('sh'), table('tb'), media('md', { controls: true }), image('hid', { hidden: true })])])
  const f = run(d).filter((x: Rec) => x.rule === 'alt')
  ok(f.map((x: Rec) => x.elId).join() === 'im,sv,ch', `a picture, a diagram and a chart without alt are findings, nothing else (${f.map((x: Rec) => x.elId)})`)
  ok(f.every((x: Rec) => x.level === 0 && x.fixes.join() === 'alt-field,decorative'), 'each is an error offering Add alt text, then Mark decorative')
  const bleed = run(deck([slide('s1', [image('bg', { x: 0, y: 0, w: 1280, h: 720 }), title('t', 'Bleed')])])).find((x: Rec) => x.rule === 'alt')
  ok(bleed?.fixes[0] === 'decorative', 'a full-bleed picture offers Mark decorative first')
  const bokeh = run(deck([slide('s1', [title('t', 'G'), svg('b1', { groupId: 'G' }), svg('b2', { groupId: 'G', x: 900 }), svg('b3', { groupId: 'G', x: 1000 })])])).filter((x: Rec) => x.rule === 'alt')
  ok(bokeh.length === 1 && bokeh[0].ids.join() === 'b1,b2,b3' && bokeh[0].fixes.join() === 'decorative', 'a group is one finding, and Mark decorative covers every member')
  const inHiddenFrame = run(deck([slide('s1', [title('t', 'X'), shape('fr', { hidden: true, layout: { dir: 'row', gap: 0, pad: 0 } }), image('kid', { parentId: 'fr' })])]))
  ok(!inHiddenFrame.some((x: Rec) => x.rule === 'alt'), 'a picture inside a hidden frame is hidden too')
}

H('2. alt "" survives the gate, the compact form and sync')
{
  const d = deck([slide('s1', [title('t', 'Kept'), image('im', { alt: '' })])])
  const gated = parseDocInputReport(JSON.stringify(d), { live: newDoc(), fit: false })
  const g = gated?.doc.slides[0].elements.find((e: Rec) => e.id === 'im') as Rec | undefined
  ok(g && g.alt === '', `the untrusted gate keeps alt "" (${JSON.stringify(g?.alt)})`)
  ok(!run(gated!.doc as never).some((x: Rec) => x.rule === 'alt'), '…and it still reads as reviewed')
  const round = expandDoc(compactDoc(clone(d) as never) as never) as Rec
  ok(round.slides[0].elements.find((e: Rec) => e.id === 'im')?.alt === '', 'the compact form round-trips alt ""')
  const A = new SyncState('alice'), B = new SyncState('bob')
  const a = deck([slide('s1', [image('im')])]) as Rec; a.docId = 'same'
  const b = clone(a)
  A.adopt(a as never); B.adopt(b as never)
  const before = clone(a)
  a.slides[0].elements[0].alt = ''
  const ops = A.diff(before as never, a as never, { text: true })
  ok((ops as Rec[]).length > 0, `marking decorative mints ops (${(ops as Rec[]).length})`)
  B.apply(b as never, ops as never)
  ok(b.slides[0].elements[0].alt === '', `the other replica converges on alt "" (${JSON.stringify(b.slides[0].elements[0].alt)})`)
}

H('3. title')
{
  const d = deck([
    slide('s1', [text('big', 'Quarterly results', { y: 60, fontSize: 40 }), text('small', 'Q3', { y: 20, fontSize: 18 }), text('low', 'Footnote', { y: 600, fontSize: 60 })]),
    slide('st', [text('x', 'State')], { stateOf: 's1' }),
    slide('s3', [title('empty', '', { placeholder: 'Click to add title' }), text('b', 'Body', { role: 'body' })]),
    slide('s4', [text('only', 'Body text', { role: 'body', y: 40 })]),
  ])
  const f = run(d).filter((x: Rec) => x.rule === 'title')
  ok(f.map((x: Rec) => x.slideId).join() === 's1,s3,s4', `linear slides without a title are findings, the state is not (${f.map((x: Rec) => x.slideId)})`)
  const s1 = f.find((x: Rec) => x.slideId === 's1')!
  ok(s1.candidate === 'big' && s1.fixes.join() === 'use-title', `the biggest text in the top 40% is the candidate, offered as Use as title (${s1.candidate})`)
  const s3 = f.find((x: Rec) => x.slideId === 's3')!
  ok(s3.candidate === 'empty' && s3.fixes.length === 0, 'an empty title is pointed at, with nothing to promote')
  ok(f.find((x: Rec) => x.slideId === 's4')!.candidate === undefined, 'a body text is never promoted')
  ok(titleCandidate(d.slides[0] as never, undefined, 720) === 'big', 'titleCandidate on its own agrees')
  const tie = slide('tie', [text('a', 'A', { y: 200, fontSize: 40 }), text('b', 'B', { y: 100, fontSize: 40 })])
  ok(titleCandidate(tie as never, undefined, 720) === 'b', 'a tie goes to the higher one')
}

H('4. duplicate titles')
{
  const d = deck([
    slide('a', [title('t', 'Agenda')]), slide('b', [title('t', 'Next')]), slide('c', [title('t', '  agenda ')]),
    slide('h', [title('t', 'Next')], { hidden: true }),
    slide('p1', [title('t', 'Part {{page}}')]), slide('p2', [title('t', 'Part {{page}}')]),
  ])
  const raw = run(d).filter((x: Rec) => x.rule === 'dup-title')
  const f = run(d, resolved(d)).filter((x: Rec) => x.rule === 'dup-title')
  ok(f.length === 1 && f[0].slideId === 'c' && f[0].other === 0 && f[0].level === 1, `"agenda" repeats slide 1's title (${JSON.stringify(f.map((x: Rec) => [x.slideId, x.other]))})`)
  ok(!f.some((x: Rec) => x.slideId === 'h'), 'a hidden slide does not count')
  ok(raw.some((x: Rec) => x.slideId === 'p2') && !f.some((x: Rec) => x.slideId === 'p2'), '{{page}} is resolved before comparing')
}

H('5. contrast')
{
  const at = (o: Rec, els: Rec[] = []) => run(deck([slide('s', [title('t', 'C', { color: '#000000' }), ...els, text('x', 'Grey words', { color: '#777777', fontSize: 20, ...o })])])).find((x: Rec) => x.rule === 'contrast')
  const grey = at({})
  ok(grey && grey.ratio > 4.4 && grey.ratio < 4.5 && grey.need === 4.5 && grey.level === 0, `#777 on white at 20px fails 4.5:1 (${grey?.ratio})`)
  ok(!at({ fontSize: 24 }), 'the same grey at 24px is large text, which needs 3:1, and passes')
  ok(!at({ fontSize: 19, fontWeight: 700 }), 'bold at 18.66px and up is large text too')
  ok(!run(deck([slide('s', [title('t', 'W', { color: '#ffffff' })], { background: '#000000' })])).some((x: Rec) => x.rule === 'contrast'), 'white on black passes')
  ok(!at({}, [image('pic', { x: 0, y: 250, w: 900, h: 200, alt: '' })]), 'text over a picture is not judged (contrast.ts cannot sample it)')
  ok(!!at({}, [image('pic', { x: 900, y: 0, w: 100, h: 100, alt: '' })]), '…a picture elsewhere does not stop it')
  const none = run(deck([slide('s', [title('t', 'C'), text('x', 'Grey', { color: '#777777', fontSize: 20 })])]), { areas: () => null })
  ok(!none.some((x: Rec) => x.rule === 'contrast'), 'a text whose glyphs could not be found is skipped')
  const cardDeck = deck([slide('s', [title('t', 'C'), shape('card', { x: 600, y: 280, w: 200, h: 100, fill: '#777777' }), text('x', 'Grey', { color: '#777777', fontSize: 20 })])])
  const whole = run(cardDeck).find((x: Rec) => x.rule === 'contrast')
  const glyphs = run(cardDeck, { areas: (el: Rec) => [{ x: el.x, y: el.y, w: 100, h: 24 }] }).find((x: Rec) => x.rule === 'contrast')
  ok(whole && whole.ratio < 1.1 && glyphs && glyphs.ratio > 4.4, `judged where the glyphs are: a grey card under the empty end of the box does not count (${whole?.ratio} whole box, ${glyphs?.ratio} glyphs)`)
}

H('6. small text')
{
  const f = (d: Rec) => rules(d).filter((r: string) => r.startsWith('small:'))
  ok(f(deck([slide('s', [title('t', 'S'), text('x', 'Tiny', { fontSize: 10 })])])).join() === 'small:x', 'fontSize 10 on a 1280-wide slide is very small')
  ok(f(deck([slide('s', [title('t', 'S'), text('x', 'Tiny', { fontSize: 10 })])], { size: { width: 640, height: 360 } })).length === 0, '…on a 640-wide slide it draws at 20px and is not')
  ok(f(deck([slide('s', [title('t', 'S'), text('x', 'Big <span style="font-size: 9px">fine print</span>')])])).join() === 'small:x', 'an inline 9px span is very small')
  ok(f(deck([slide('s', [title('t', 'S'), table('tb', 11)])])).join() === 'small:tb', 'a table at 11px is very small')
  ok(f(deck([slide('s', [title('t', 'S'), text('x', '', { fontSize: 8 })])])).length === 0, 'an empty text is not judged for size')
}

H('7. reading order')
{
  const body = text('body', 'First point', { y: 300 })
  const d = deck([slide('s', [body, title('t', 'Title above, painted last')])])
  ok(rules(d).includes('order:'), 'a title painted after the body but placed above it is a finding')
  const fixed = readingOrderFix(d.slides[0] as never, 'ltr')
  ok(fixed && fixed.map((e: Rec) => e.id).join() === 't,body', `the fix reads the title first (${fixed?.map((e: Rec) => e.id)})`)
  ok(run(d).find((x: Rec) => x.rule === 'order')!.fixes.join() === 'order', 'and is offered as Fix order')
  // overlapping: the card under a text keeps painting under it
  const card = shape('card', { x: 80, y: 280, w: 700, h: 120 })
  const ov = deck([slide('s', [card, body, title('t', 'T')])])
  const ovFix = readingOrderFix(ov.slides[0] as never, 'ltr')!
  const ix = (id: string) => ovFix.findIndex((e: Rec) => e.id === id)
  ok(ovFix && ix('card') < ix('body') && ix('t') < ix('body'), `a card under a text stays under it (${ovFix?.map((e: Rec) => e.id)})`)
  // a full-slide card painted between them pins the body under it and the title over it
  const stuck = deck([slide('s', [body, shape('wash', { x: 0, y: 0, w: 1280, h: 720, fill: 'rgba(0,0,0,0.05)' }), title('t', 'Over')])])
  ok(readingOrderFix(stuck.slides[0] as never, 'ltr') === null, 'two touching boxes never trade places: nothing to offer (null)')
  ok(run(stuck).find((x: Rec) => x.rule === 'order')?.fixes.length === 0, '…so the finding has no fix')
  // frames: children keep their relative order (auto layout reads it)
  const fr = shape('fr', { x: 100, y: 300, w: 800, h: 200, layout: { dir: 'row', gap: 0, pad: 0 } })
  const k2 = text('k2', 'Second child', { x: 500, y: 300, w: 200, parentId: 'fr' })
  const k1 = text('k1', 'First child', { x: 100, y: 300, w: 200, parentId: 'fr' })
  const fd = deck([slide('s', [fr, k2, k1, title('t', 'Frames')])])
  const ff = readingOrderFix(fd.slides[0] as never, 'ltr')
  ok(ff && ff.map((e: Rec) => e.id).join() === 't,fr,k2,k1', `a frame moves as one, its children's order untouched (${ff?.map((e: Rec) => e.id)})`)
  // groups stay contiguous
  const g1 = text('g1', 'Grouped one', { y: 300, groupId: 'G' }), g2 = text('g2', 'Grouped two', { y: 400, groupId: 'G' })
  const gd = deck([slide('s', [g1, g2, title('t', 'Groups')])])
  const gf = readingOrderFix(gd.slides[0] as never, 'ltr')
  ok(gf && gf.map((e: Rec) => e.id).join() === 't,g1,g2', `a group moves as one block (${gf?.map((e: Rec) => e.id)})`)
  const split = deck([slide('s', [g1, text('mid', 'Between', { y: 600 }), g2, title('t', 'Split')])])
  ok(readingOrderFix(split.slides[0] as never, 'ltr') === null, 'an interleaved group is left alone (null)')
  // entrance sequences keep their order
  const an = deck([slide('s', [text('a1', 'Enters first', { y: 400, fx: { enter: 'fade' } }), text('a2', 'Enters second', { y: 300, fx: { enter: 'fade' } }), title('t', 'Animated')])])
  const af = readingOrderFix(an.slides[0] as never, 'ltr')
  ok(af && af.findIndex((e: Rec) => e.id === 'a1') < af.findIndex((e: Rec) => e.id === 'a2'), `entrances keep their sequence (${af?.map((e: Rec) => e.id)})`)
  ok(readingOrderFix({ ...d.slides[0], transition: 'morph' } as never, 'ltr') === null, 'a morph slide is left alone')
  // RTL: right to left within a row
  const r1 = text('r1', 'שלום', { x: 700, y: 300, w: 300 }), r2 = text('r2', 'עולם', { x: 100, y: 300, w: 300 })
  const rd = deck([slide('s', [title('t', 'כותרת'), r1, r2])])
  ok(deckDir(rd as never) === 'rtl', 'a Hebrew deck reads right to left')
  ok(visualOrder([r2, r1] as never, 'rtl').join() === 'r1,r2' && visualOrder([r1, r2] as never, 'ltr').join() === 'r2,r1', 'within a row: right first in RTL, left first in LTR')
  ok(!rules(rd).includes('order:'), 'an RTL deck painted right to left is in order')
  ok(rules(deck([slide('s', [title('t', 'כותרת'), r2, r1])])).includes('order:'), '…and painted left to right it is not')
  // a row of cards reads card by card: number, then its label, then the next card
  const cards = [['n1', '1', 96], ['l1', 'File to send', 96], ['n2', '0', 464], ['l2', 'Servers', 464]].map(([id, h, x], i) => text(id as string, h as string, { x, w: 352, y: i % 2 ? 564 : 352, h: i % 2 ? 30 : 188 }))
  ok(!rules(deck([slide('s', [title('t', 'Cards'), ...cards])])).includes('order:'), 'a row of cards painted card by card is in order (the gutter reads first)')
  // boxes no empty band separates (a caption tucked against a heading): either order is fine
  const tA = title('t', 'Ambiguous'), cap = text('cap', 'Caption', { x: 600, y: 80, w: 200, h: 30 })
  ok(!rules(deck([slide('s', [tA, cap])])).includes('order:') && !rules(deck([slide('s', [cap, tA])])).includes('order:'), 'boxes no band of space separates are never an order finding')
  const rows = deck([slide('s', [title('t', 'T'), text('lo', 'Low', { y: 500 }), text('hi', 'High', { y: 300 })])])
  ok(rules(rows).includes('order:'), 'a lower row read before a higher one is a finding')
  // a label/value grid painted row by row: each label then its value is the right reading
  const kv: Rec[] = []
  for (let i = 0; i < 4; i++) kv.push(text(`k${i}`, `Label ${i}`, { x: 100, w: 250, y: 200 + 80 * i, h: 40 }), text(`v${i}`, `Value ${i}`, { x: 400, w: 300, y: 200 + 80 * i, h: 40 }))
  const kvd = deck([slide('s', [title('t', 'Team'), ...kv])])
  ok(!rules(kvd).includes('order:'), 'a label/value grid painted row by row is in order (bands first is a sound reading)')
  ok(readingOrderFix(kvd.slides[0] as never, 'ltr') === null, '…and Fix order has nothing to offer it')
  // painted column by column, it is in order the other way (gutters first)
  const kvc = deck([slide('s', [title('t', 'Team'), ...kv.filter((e) => e.id[0] === 'k'), ...kv.filter((e) => e.id[0] === 'v')])])
  ok(!rules(kvc).includes('order:'), 'the same grid painted column by column is in order too')
  // shuffled, the fix restores a row-or-column reading, never a worse one
  const kvs = deck([slide('s', [title('t', 'Team'), kv[2], kv[3], kv[0], kv[1], kv[6], kv[7], kv[4], kv[5]])])
  ok(rules(kvs).includes('order:'), 'a grid painted with its rows out of order is a finding')
  const kvf = readingOrderFix(kvs.slides[0] as never, 'ltr')
  ok(kvf && kvf.map((e: Rec) => e.id).join() === 't,k0,v0,k1,v1,k2,v2,k3,v3', `…and Fix order reads it row by row, each label with its value (${kvf?.map((e: Rec) => e.id)})`)
  // an element on a motion path crosses what lies along its way: it never trades places
  const mover = image('mv', { alt: 'A comet', x: 1000, y: 600, w: 100, h: 80, fx: { loop: { type: 'motion-path', path: 'M0 0 C -300 -100 -600 -200 -900 -300', duration: 4 } } })
  const md = deck([slide('s', [mover, text('body', 'Body', { y: 300 }), title('t', 'Path')])])
  const mf = readingOrderFix(md.slides[0] as never, 'ltr')
  ok(!mf || mf.findIndex((e: Rec) => e.id === 'mv') < mf.findIndex((e: Rec) => e.id === 'body'), `a motion-path element keeps painting under the text it crosses (${mf?.map((e: Rec) => e.id)})`)
  // a slide-in entrance sweeps 120px: a box that close is touched on the way
  const sweep = image('sw', { alt: '', x: 100, y: 380, w: 300, h: 60, fx: { enter: 'slide-up' } })
  const sd = deck([slide('s', [text('body', 'Body', { y: 300, h: 60 }), sweep, title('t', 'Sweep')])])
  const sf = readingOrderFix(sd.slides[0] as never, 'ltr')
  ok(sf && sf.findIndex((e: Rec) => e.id === 'body') < sf.findIndex((e: Rec) => e.id === 'sw'), `a slide-in keeps painting over the box it sweeps across (${sf?.map((e: Rec) => e.id)})`)
}

H('8. empty text, colour-only charts, motion, autoplay')
{
  const d = deck([slide('s', [title('t', 'Misc'),
    text('e1', ''), text('e2', '&nbsp;'), text('e3', '\u200B'), text('ph', '', { placeholder: 'Click to add text' }), text('pg', '{{page}}', { y: 650 }),
    text('fc', '', { parentId: 'nofr' }),
    chart('c2', [{ type: 'bar', data: [1, 2] }, { type: 'bar', data: [2, 1] }]), chart('cl', [{ type: 'bar', data: [1, 2] }, { type: 'bar', data: [2, 1] }], { option: { legend: { bottom: 0 }, series: [{ type: 'bar' }, { type: 'bar' }] }, alt: '' }),
    chart('pie', [{ type: 'pie', data: [1, 2] }, { type: 'pie', data: [2, 1] }], { alt: '' }),
    shape('lp', { fx: { loop: { type: 'dash-march' } } }), image('kd', { alt: '', fx: { ambient: 'kenburns' } }), image('ko', { alt: '', fx: { ambient: 'kenburns', ken: { dir: 'out' } } }),
    media('ap', { autoplay: true }), media('apc', { autoplay: true, controls: true }),
  ])])
  const f = run(d, resolved(d))
  const of = (rule: string) => f.filter((x: Rec) => x.rule === rule)
  ok(of('empty').map((x: Rec) => x.elId).join() === 'e1,e2,e3', `empty, &nbsp; and zero-width texts are empty boxes; a placeholder, {{page}} and a frame child are not (${of('empty').map((x: Rec) => x.elId)})`)
  ok(of('empty').every((x: Rec) => x.fixes.join() === 'delete' && x.level === 1), 'each offers Delete')
  const locked = run(deck([slide('s', [title('t', 'L'), text('lk', '', { locked: true })])])).find((x: Rec) => x.rule === 'empty')
  ok(locked && locked.fixes.length === 0, 'a locked empty box is still a finding, but offers no Delete (the editor would refuse it)')
  ok(plainText('a&nbsp;\u200Bb') === 'a b', 'plainText reads entities and drops invisible spaces')
  ok(of('color-only').map((x: Rec) => x.elId).join() === 'c2' && of('color-only')[0].fixes.join() === 'legend', 'two series with no legend: Add legend; with a legend, or a pie, nothing')
  ok(of('motion').map((x: Rec) => `${x.elId}×${x.count}`).join() === 'lp×2', `a loop and an endless Ken Burns drift move without end, a once-only zoom does not: one finding for the slide (${of('motion').map((x: Rec) => `${x.elId}×${x.count}`)})`)
  ok(of('autoplay').map((x: Rec) => x.elId).join() === 'ap' && of('autoplay')[0].fixes.join() === 'controls', 'autoplay without controls: Show controls')
}

H('9. determinism')
{
  const d = deck([slide('b', [image('im'), text('x', 'Grey', { color: '#999999', fontSize: 12 })]), slide('a', [title('t', 'Second'), image('im2')])])
  const one = run(d), two = run(clone(d))
  ok(JSON.stringify(one) === JSON.stringify(two), 'two runs give the same list')
  ok(one.every((f: Rec, i: number) => i === 0 || one[i - 1].slideIndex < f.slideIndex || (one[i - 1].slideIndex === f.slideIndex && one[i - 1].level <= f.level)), 'by slide, then most severe first')
  ok(new Set(one.map((f: Rec) => f.key)).size === one.length && one.every((f: Rec) => f.key === `${f.rule}:${f.slideId}:${f.elId ?? ''}`), 'keys are unique and say rule:slide:element')
  ok(JSON.stringify(d) === JSON.stringify(clone(d)) && JSON.stringify(run(d)) === JSON.stringify(one), 'checking never writes to the document')
}

H('10. slide numbers are the sidebar\'s')
{
  const d = deck([slide('a', [title('t', 'One')]), slide('b', [title('t', 'Two')]), slide('bs', [], { stateOf: 'b' }), slide('bs2', [], { stateOf: 'b', name: 'Zoomed' }),
    slide('c', [title('t', 'Three')]), slide('u', [title('t', 'Aside')], { unnumbered: true }), slide('h', [title('t', 'Hidden')], { hidden: true }), slide('d', [title('t', 'One')])])
  ok([0, 1, 2, 3, 4, 5, 6, 7].map((i) => slideNumber(d as never, i)).join('|') === '1|2|⤷ 2|Zoomed|3|3·|—|4', `numbers skip states, unnumbered and hidden slides (${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => slideNumber(d as never, i)).join('|')})`)
  const dup = run(d).find((x: Rec) => x.rule === 'dup-title')
  ok(dup && slideNumber(d as never, dup.slideIndex) === '4' && slideNumber(d as never, dup.other) === '1', 'a repeated title on the sidebar\'s slide 4 points at its slide 1')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
