#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Replace fonts (slides/src/fontswap.ts), DOM-free:
//
//   node scripts/test-slides-fontswap.ts
//
// WHAT THIS PROVES. fontsInDeck finds every font site — theme, tokens (every
// mode), text, code, table, chart, layouts, inheriting boxes — grouped by first
// family, case- and quote-blind, with the right status. swapFirst replaces the
// first family and keeps a fallback, quotes what CSS needs quoted, holds the
// stack limit and refuses what the font gate refuses. replaceFonts writes every
// mapped site in one pass with no chaining, keeps token bindings (the bound
// literal equals the moved token, so derive never reads a hand edit), leaves
// inheriting boxes inheriting, gives component copies no new override, is
// idempotent, and leaves a deck derive settles in one pass. Collab: the ops
// one replica mints converge the other, and a concurrent insert keeps its
// font. validateDoc's font-not-embedded findings read the same truth.

const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
const { fontsInDeck, swapFirst, fontTargets, embeddedTarget, replaceFonts } = await import('../slides/src/fontswap.ts')
const { derive, deriveMemory } = await import('../slides/src/derive.ts')
const { SyncState } = await import('../slides/src/sync/crdt.ts')
const { validateDoc, familyStatus } = await import('../slides/src/validate.ts')
import type { BentoDoc } from '../slides/src/model.ts'

let failures = 0, checks = 0
const ok = (cond: boolean, msg: string) => { checks++; if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`) }
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const bare = (d: BentoDoc) => { const c = clone(d) as any; delete c.modified; return JSON.stringify(c) }

const LATO = "'Lato', Helvetica, sans-serif"
const GEORGIA = "Georgia, 'Times New Roman', serif"
const MONO = "ui-monospace, Menlo, monospace"
const box = { x: 100, y: 100, w: 400, h: 80, rotation: 0, opacity: 1 }
const text = (id: string, fontFamily: string, extra: Record<string, unknown> = {}) =>
  ({ type: 'text', id, ...box, html: id, fontSize: 24, fontFamily, color: '#111111', align: 'left', valign: 'top', lineHeight: 1.2, ...extra })

const deck = (): BentoDoc => ({
  format: 'bento/slides', version: 1, docId: 'fontswap', title: 't', size: { width: 1280, height: 720 },
  theme: {
    background: '#ffffff', color: '#111111', accent: '#f7a600', fontFamily: LATO, codeFontFamily: MONO, headingFamily: 'Lato',
    table: { fontFamily: 'Lato' },
    tokens: { mode: 'default', modes: ['default', 'dark'], set: {
      'font.body': { type: 'fontFamily', values: { default: "'Lato', sans-serif", dark: 'Georgia, serif' } },
      'radius.card': { type: 'number', values: { default: 8, dark: 8 } },
    } },
  },
  fonts: [{ family: 'Instrument Sans', asset: 'builtin:instrument-sans', weight: '400 700' }],
  slides: [
    { id: 's1', background: '#fff', transition: 'none', notes: '', elements: [
      text('bound', "'Lato', sans-serif", { themeRefs: { fontFamily: '$font.body' } }),
      text('t1', 'lato, Arial, sans-serif'),
      text('inherit', ''),
      text('inst', "'Instrument Sans', sans-serif"),
      { type: 'code', id: 'code', ...box, content: 'x', fontSize: 16, fontFamily: '', align: 'left', valign: 'top', lineHeight: 1.4, color: '#111' },
      text('main', LATO, { groupId: 'g1', component: { id: 'c1', key: 'k1', main: true } }),
    ] },
    { id: 's2', background: '#fff', transition: 'none', notes: '', elements: [
      { type: 'table', id: 'tbl', ...box, columns: [{ w: 1 }], rows: [{ cells: [{ html: 'a' }] }], header: false,
        style: { headerBg: '#eee', headerColor: '#111', borderColor: '#ccc', borderWidth: 1, cellPadX: 8, cellPadY: 4, fontSize: 18, fontFamily: 'Lato', color: '#111', radius: 0 } },
      { type: 'chart', id: 'ch', ...box, option: { textStyle: { fontFamily: 'Lato' }, xAxis: { data: ['a'] }, series: [{ type: 'bar', data: [1] }] } },
      text('helv', "'Helvetica Neue', Helvetica, sans-serif"),
    ] },
    { id: 's3', background: '#fff', transition: 'none', notes: '', elements: [
      text('t3', "'LATO', Verdana, sans-serif"),
      text('copy', LATO, { groupId: 'g2', component: { id: 'c1', key: 'k1' } }),
      text('copy2', 'Lato, serif', { groupId: 'g3', component: { id: 'c1', key: 'k1', over: ['fontFamily'] } }),
    ] },
    { id: 's3b', stateOf: 's3', background: '#fff', transition: 'none', notes: '', elements: [text('st', 'Lato')] },
  ],
  layouts: [{ id: 'L1', name: 'Title', background: '#fff', transition: 'none', notes: '', elements: [text('lt', 'Lato')] }],
} as unknown as BentoDoc)

const settled = (): BentoDoc => { const d = deck(); derive(d, deriveMemory(d)); return d }
const find = (d: BentoDoc, id: string): any => [...d.slides, ...(d.layouts ?? [])].flatMap((s) => s.elements).find((e) => e.id === id)
const mapOf = (o: Record<string, string>) => new Map(Object.entries(o))

console.log('\nfontsInDeck\n')
{
  const d = settled()
  ok(!derive(d, deriveMemory(d)), 'the fixture is a derive fixed point')
  const uses = fontsInDeck(d)
  const lato = uses.find((u) => u.key === 'lato')!
  ok(!!lato && uses.filter((u) => u.key === 'lato').length === 1, 'Lato, lato, LATO and quoted Lato are one row')
  // theme.fontFamily, headingFamily, table default, token default, bound, t1, inherit, main, tbl, ch, t3, copy, copy2, st, lt
  ok(lato.count === 15, `Lato counts every site, the inheriting box included (${lato.count})`)
  ok(lato.sites.some((s) => s.elementId === 'inherit' && s.inherited), 'the box with no font of its own is an inherited Lato site')
  ok(lato.sites.find((s) => s.elementId === 'bound')?.token === 'font.body', 'a bound site names its token')
  ok(JSON.stringify(lato.slideIds) === JSON.stringify(['s1', 's2', 's3', 's3b']), `slides in deck order (${lato.slideIds})`)
  ok(lato.layouts === 1 && lato.theme, 'one layout site, and the theme uses it')
  ok(lato.status === 'not-embedded' && lato.name === 'Lato', 'Lato is not embedded; its name as written')
  ok(lato.stack === 'Lato', `the most frequent stack represents the row: bare Lato x6 over the theme stack x3 (${lato.stack})`)
  ok(uses[0].key === 'lato', 'rows sort by use count')
  ok(uses.find((u) => u.key === 'instrument sans')?.status === 'embedded', 'Instrument Sans (doc.fonts) is embedded')
  ok(uses.find((u) => u.key === 'helvetica neue')?.status === 'system', 'Helvetica Neue first is a system font')
  ok(uses.find((u) => u.key === 'georgia')?.sites.every((s) => s.kind === 'token'), 'the dark-mode token value is a site too')
  const code = uses.find((u) => u.key === 'ui-monospace')!
  ok(code.sites.some((s) => s.elementId === 'code' && s.inherited), 'an empty code font inherits the code font')
  const before = JSON.stringify(d)
  fontsInDeck(d); fontTargets(d, uses)
  ok(JSON.stringify(d) === before, 'reading writes nothing')
  const targets = fontTargets(d, uses)
  ok(targets[0].kind === 'embedded' && targets[0].label === 'Instrument Sans' && targets[0].stack === "'Instrument Sans'", 'embedded fonts lead the picker, quoted')
  ok(targets.some((t) => t.kind === 'choice' && t.label === 'Georgia') && targets.some((t) => t.kind === 'deck' && t.label === 'Lato'), 'then the curated stacks, then the deck\'s own families')
  ok(new Set(targets.map((t) => t.stack.split(',')[0].toLowerCase())).size === targets.length, 'no family is offered twice')
}

console.log('\nswapFirst\n')
{
  ok(swapFirst(LATO, 'Inter') === 'Inter, Helvetica, sans-serif', 'a single family keeps the old fallbacks')
  ok(swapFirst(LATO, GEORGIA) === GEORGIA, 'a complete target (ends in a generic) is used as written')
  ok(swapFirst(LATO, 'Helvetica') === 'Helvetica, sans-serif', 'a fallback the target already names is not repeated')
  ok(swapFirst(LATO, 'Inter Display') === "'Inter Display', Helvetica, sans-serif", 'a multi-word family is quoted')
  ok(swapFirst(LATO, "Jo's Sans") === `"Jo's Sans", Helvetica, sans-serif`, 'a family with an apostrophe takes double quotes')
  ok(swapFirst(LATO, "'Inter'") === "'Inter', Helvetica, sans-serif", 'an already quoted family stays as written')
  const long = ['Lato', ...Array.from({ length: 40 }, (_, i) => `Fallback${i}`), 'sans-serif'].join(', ')
  const s = swapFirst(long, 'Inter')!
  ok(!!s && s.length <= 300 && s.startsWith('Inter, Fallback0'), `the result holds the 300-char stack limit (${s?.length})`)
  ok(swapFirst(LATO, 'x;}</style>') === null && swapFirst(LATO, 'a{b') === null, 'a target the font gate refuses is refused')
  ok(swapFirst('Lato, x;}</style>', 'Inter') === 'Inter', 'a hostile tail is dropped, the clean target stays')
  ok(swapFirst("'Foo, Bar', serif", 'Inter') === 'Inter, serif', 'a quoted first family holding a comma is replaced whole')
  ok(swapFirst("'Foo, serif", 'Inter') === null, 'an open quote in the old stack writes nothing')
  ok(swapFirst('sans-serif', 'Inter') === 'Inter, sans-serif', 'a bare generic stays as the fallback')
  ok(swapFirst('serif, Lato', 'Inter') === 'Inter, serif, Lato', 'a generic first family is kept, in order')
}

console.log('\nreplaceFonts\n')
{
  const d = settled()
  const before = clone(d)
  const n = replaceFonts(d, mapOf({ lato: GEORGIA }))
  ok(n > 0, `sites written (${n})`)
  ok(d.theme.fontFamily === GEORGIA && d.theme.headingFamily === GEORGIA && d.theme.table?.fontFamily === GEORGIA, 'theme font, heading and table default swapped')
  ok(d.theme.codeFontFamily === MONO, 'the code font is not Lato and is untouched')
  const tok = d.theme.tokens!.set['font.body'].values
  ok(tok.default === GEORGIA && tok.dark === 'Georgia, serif', 'the token\'s Lato mode is swapped, its other mode untouched')
  ok(find(d, 'bound').fontFamily === tok.default && find(d, 'bound').themeRefs?.fontFamily === '$font.body', 'the bound literal equals the moved token and stays bound')
  ok(find(d, 'inherit').fontFamily === '', 'an inheriting box stays inheriting')
  ok(find(d, 'code').fontFamily === '' && find(d, 'inst').fontFamily === "'Instrument Sans', sans-serif" && find(d, 'helv').fontFamily === before.slides[1].elements[2].fontFamily, 'other families untouched')
  ok(['t1', 't3', 'main', 'copy', 'copy2', 'st', 'lt'].every((id) => find(d, id).fontFamily === GEORGIA), 'every Lato text — states, layouts, components — is Georgia')
  ok(find(d, 'tbl').style.fontFamily === GEORGIA && find(d, 'tbl').style.headerBg === '#eee', 'the table style is swapped, the rest kept')
  ok(find(d, 'ch').option.textStyle.fontFamily === GEORGIA && find(d, 'ch').option.series[0].data[0] === 1, 'the chart font is swapped, the data kept')
  ok(find(before, 'ch').option.textStyle.fontFamily === 'Lato', 'the chart option is a new object, not an aliased edit')

  // the derive pass after the commit: follow-ups only, then a fixed point
  const mem = deriveMemory(before)
  derive(d, mem)
  ok(find(d, 'bound').themeRefs?.fontFamily === '$font.body' && find(d, 'bound').fontFamily === GEORGIA, 'after derive the binding survives (not read as a hand edit)')
  ok(!derive(d, mem), 'a second derive pass writes nothing')
  ok(!find(d, 'copy').component.over?.includes('fontFamily'), 'a component copy gains no fontFamily override')
  ok(find(d, 'copy2').component.over?.includes('fontFamily') && find(d, 'copy2').fontFamily === GEORGIA, 'an existing font override stays, swapped')
  ok(replaceFonts(d, mapOf({ lato: GEORGIA })) === 0, 'idempotent: the same map again writes nothing')
  const uses = fontsInDeck(d)
  ok(!uses.some((u) => u.key === 'lato'), 'no Lato is left anywhere')
}

console.log('\nno chaining\n')
{
  const d = settled()
  replaceFonts(d, mapOf({ lato: GEORGIA, georgia: 'Verdana, sans-serif' }))
  ok(['t1', 't3', 'lt'].every((id) => find(d, id).fontFamily === GEORGIA) && d.theme.fontFamily === GEORGIA, 'Lato → Georgia while Georgia → Verdana leaves the former Lato sites Georgia')
  ok(d.theme.tokens!.set['font.body'].values.dark === 'Verdana, sans-serif', 'the original Georgia token value moved to Verdana')
}

console.log('\none-click embedded font\n')
{
  const d = settled()
  delete (d as any).fonts
  const lato = fontsInDeck(d).find((u) => u.key === 'lato')!
  const t = embeddedTarget(d, lato)!
  ok(t?.kind === 'builtin' && t.font?.asset === 'builtin:instrument-sans' && t.font.family === 'Instrument Sans', 'no doc.fonts: the built-in body face')
  replaceFonts(d, mapOf({ lato: t.stack }), t.font)
  ok(d.fonts?.length === 1 && d.fonts[0].family === 'Instrument Sans' && d.fonts[0].weight === '400 700', 'apply adds exactly one doc.fonts entry')
  ok(find(d, 't1').fontFamily === "'Instrument Sans', Arial, sans-serif", 'and the text uses it, keeping its fallbacks')
  replaceFonts(d, mapOf({ lato: t.stack }), t.font)
  ok(d.fonts?.length === 1, 'a second run does not duplicate the entry')
  ok(familyStatus(d, 'instrument sans') === 'embedded', 'the family now reads as embedded')
  // a deck that names a face the shell carries, without declaring it
  const g = settled(); delete (g as any).fonts
  const inst = fontsInDeck(g).find((u) => u.key === 'instrument sans')!
  ok(inst.status === 'not-embedded', 'an undeclared Instrument Sans is not embedded')
  const self = embeddedTarget(g, inst)!
  ok(self?.kind === 'builtin' && self.font?.asset === 'builtin:instrument-sans', 'its one-click is the same face, from the shell')
  const gs = JSON.stringify(g.slides)
  ok(replaceFonts(g, mapOf({ 'instrument sans': self.stack }), self.font) === 1 && JSON.stringify(g.slides) === gs && g.fonts?.length === 1, 'applying it only declares the face: no text changes')
  ok(fontsInDeck(g).find((u) => u.key === 'instrument sans')?.status === 'embedded', 'and the row now reads embedded')
  const e = settled()
  ok(embeddedTarget(e, fontsInDeck(e).find((u) => u.key === 'lato')!)?.kind === 'embedded', 'a deck with an embedded font offers that font first')
  const m = settled(); delete (m as any).fonts
  m.theme.codeFontFamily = "'Fira Code', monospace"
  const fira = fontsInDeck(m).find((u) => u.key === 'fira code')!
  ok(fira?.status === 'not-embedded' && embeddedTarget(m, fira) === null, 'a code font gets no one-click: no offered face is monospace')
  const mono = fontsInDeck(m).find((u) => u.key === 'lato')!
  ok(embeddedTarget(m, mono)?.kind === 'builtin', 'a body font that code elements merely inherit still gets one')
}

console.log('\ncollab\n')
{
  const base = settled()
  const A = new SyncState('alice'); const a = clone(base); A.adopt(a as never)
  const B = new SyncState('bob'); const b = clone(base); B.adopt(b as never)
  const memA = deriveMemory(a), memB = deriveMemory(b)
  const beforeA = clone(a)
  replaceFonts(a, mapOf({ lato: GEORGIA })); derive(a, memA)
  const ops = A.diff(beforeA, a as never, { text: true })
  B.apply(b as never, ops as never)
  ok(!derive(b, memB), `the peer applies the ops (${ops.length}) and its derive writes nothing`)
  ok(bare(a) === bare(b), 'both replicas are equal')

  // concurrent: B inserts a Lato box while A replaces
  const C = new SyncState('carol'); const c = clone(base); C.adopt(c as never)
  const D = new SyncState('dave'); const e = clone(base); D.adopt(e as never)
  const memC = deriveMemory(c), memD = deriveMemory(e)
  const bc = clone(c), be = clone(e)
  replaceFonts(c, mapOf({ lato: GEORGIA })); derive(c, memC)
  e.slides[1].elements.push(text('late', 'Lato') as never); derive(e, memD)
  const opsC = C.diff(bc, c as never, { text: true }), opsD = D.diff(be, e as never, { text: true })
  C.apply(c as never, opsD as never); D.apply(e as never, opsC as never)
  derive(c, memC); derive(e, memD)
  ok(bare(c) === bare(e), 'after exchanging both ways the replicas are equal')
  ok(find(c, 'late')?.fontFamily === 'Lato' && find(c, 't1').fontFamily === GEORGIA, 'the concurrent box keeps its Lato; the replaced ones are Georgia')
  ok(fontsInDeck(c).find((u) => u.key === 'lato')?.count === 1, 'and reopening the dialog shows it')
}

console.log('\nuntrusted\n')
{
  const d = settled()
  find(d, 'ch').option.textStyle.fontFamily = 'Lato, x;}</style>'
  find(d, 'tbl').style.fontFamily = 'x;}</style>'
  replaceFonts(d, mapOf({ lato: 'Inter', 'x;}</style>': 'Inter' }))
  ok(find(d, 'ch').option.textStyle.fontFamily === 'Inter', 'a hostile chart tail is not carried into the write')
  ok(find(d, 'tbl').style.fontFamily === 'Inter', 'a hostile table value is replaced by a clean one')
  const e = settled(); const snap = JSON.stringify(e)
  ok(replaceFonts(e, mapOf({ lato: 'Bad{Font' })) === 0 && JSON.stringify(e) === snap, 'a target the gate refuses writes nothing')
  const f = settled()
  ok(replaceFonts(f, mapOf({ lato: 'Inter' }), { family: 'x}</style>', asset: 'builtin:instrument-sans' }) > 0 && f.fonts?.length === 1, 'a hostile doc.fonts entry to add is refused')
}

console.log('\nvalidate parity\n')
{
  const fonts = (d: BentoDoc) => validateDoc(d).findings.filter((x: any) => x.code === 'font-not-embedded').map((x: any) => `${x.path ?? ''}@${x.element ?? ''}`)
  const d = settled()
  ok(JSON.stringify(fonts(d)) === JSON.stringify(['theme.fontFamily@']), `one finding per family, at the theme font (${fonts(d)})`)
  ok(familyStatus(d, 'Lato') === 'not-embedded' && familyStatus(d, 'georgia') === 'system' && familyStatus(d, ' Instrument Sans ') === 'embedded', 'familyStatus reads the same rule')
  replaceFonts(d, mapOf({ lato: GEORGIA }))
  ok(fonts(d).length === 0, 'after replacing Lato with Georgia nothing is reported')
  const e = settled(); e.theme.fontFamily = 'Inter'; (e as any).fonts = [{ family: 'inter ', asset: 'a' }]
  ok(!fonts(e).includes('theme.fontFamily@'), 'a declared family matches case- and space-blind')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
