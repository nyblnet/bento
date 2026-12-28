#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Find and replace across the deck (slides/src/findreplace.ts), DOM-free.
//
//   node scripts/test-slides-find.ts
//
// WHAT THIS PROVES.
//   1. the query: literal by default (a dot is a dot), match case, whole
//      words on Unicode letter boundaries, regex with groups, an invalid
//      pattern reported rather than thrown, and a typed space finding the
//      NBSP contentEditable leaves behind;
//   2. rich text is read as a person sees it: a match runs across inline tags,
//      entities decode (named ones too; an unknown name is one character no
//      match enters), a line break is a wall, ^ and $ anchor at it, attribute
//      values are not text (a quoted '>' does not end a tag, a bare '<' is text);
//   3. field tokens and formulas are never found, so never changed — and the
//      field pattern is exactly the one render.ts resolves;
//   4. a replacement keeps the first character's formatting, is escaped (it
//      can never make a tag), expands $1 only in regex mode, and leaves every
//      byte outside a match alone;
//   5. the deck is walked in order through every searchable string — text,
//      cells, code, chart labels, notes, comments — and nothing else: not a
//      shape's carried html, not a linked chart's derived labels, not layouts;
//   6. Replace all writes every replaceable field in one pass, never a
//      comment, and a component copy agrees with its main after derive with
//      no override added;
//   7. a stale hit is refused, never applied to text that moved.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  FIELD_RE, compileQuery, expandReplacement, findAll, findInHtml, findInPlain, replaceAll, replaceHit, replaceInHtml, replaceInPlain,
  type FindOpts,
} from '../slides/src/findreplace.ts'
import { derive, deriveMemory } from '../slides/src/derive.ts'
import { makeComponent, instanceOf, components } from '../slides/src/components.ts'
import type { BentoDoc } from '../slides/src/model.ts'

let checks = 0
let failures = 0
const ok = (cond: boolean, msg: string) => { checks++; if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`) }
const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const LIT: FindOpts = { matchCase: false, wholeWord: false, regex: false }
const re = (q: string, o: Partial<FindOpts> = {}) => compileQuery(q, { ...LIT, ...o }).re!
const texts = (html: string, q: string, o: Partial<FindOpts> = {}) => findInHtml(html, re(q, o)).map((m) => m.match)

console.log('\nthe query\n')
ok(findInPlain('axb a.b', re('a.b')).length === 1, 'literal mode: "a.b" does not match "axb"')
ok(findInPlain('Cat cat', re('cat')).length === 2 && findInPlain('Cat cat', re('cat', { matchCase: true })).length === 1, 'match case narrows')
{
  const w = (s: string) => findInPlain(s, re('cat', { wholeWord: true })).length
  ok(w('concat') === 0 && w('cat,') === 1 && w('(cat)') === 1 && w('cats') === 0 && w('écat') === 0, 'whole words: not in "concat"/"cats"/"écat", but in "cat," and "(cat)"')
}
{
  const m = findInPlain('ann@x bob@y', re('(\\w+)@', { regex: true }))
  ok(m.length === 2 && m[0].m[1] === 'ann', 'regex mode: groups are captured')
}
ok(compileQuery('(', { ...LIT, regex: true }).error && compileQuery('(', { ...LIT, regex: true }).re === null, 'an invalid regex reports error, never throws')
ok(compileQuery('(', LIT).re !== null, 'the same text in literal mode is fine')
ok(compileQuery('', LIT).re === null && !compileQuery('', LIT).error, 'an empty query is no query')
ok(texts('two&nbsp;words', 'two words').length === 1 && findInPlain('two\u00a0words', re('two words')).length === 1, 'a typed space matches an NBSP')
ok(findInPlain('cafe\u0301', re('café')).length === 0 && findInPlain('café', re('cafe\u0301')).length === 1, 'the query is NFC-normalized')

console.log('\nrich text as a person reads it\n')
ok(texts('Hel<b>lo</b> world', 'hello')[0] === 'Hello', 'a match runs across inline tags: Hel<b>lo</b>')
ok(texts('Tom &amp; Jerry', '&').length === 1, '&amp; is found as "&"')
ok(texts('a &lt;b&gt; tag', '<b>').length === 1 && texts('a <b>bold</b>', '<b>').length === 0, '&lt;b&gt; is found as text; a real tag never is')
ok(texts('end<br>start', 'endstart').length === 0 && texts('end<br>start', 'start').length === 1, 'no match across <br>')
ok(texts('<p>one</p><p>two</p>', 'onetwo').length === 0 && texts('<ul><li>a</li><li>b</li></ul>', 'ab').length === 0, 'no match across paragraphs or list items')
ok(texts('<a href="https://example.com/cat">dog</a>', 'cat').length === 0 && texts('<a href="https://x/">dog</a>', 'dog').length === 1, 'attribute values are not text')
ok(texts('&#65;&#x42;C', 'abc').length === 1, 'numeric entities decode')
ok(texts('x &mdash; y &hellip; &copy; 2025 &rsquo;s &eacute;t&eacute;', '—').length === 1 && texts('x &mdash; y', 'mdash').length === 0
  && texts('&copy; 2025', '© 2025').length === 1 && texts('&eacute;t&eacute;', 'été').length === 1, 'named entities beyond the six decode (&mdash; is found as "—", never as "mdash")')
{
  // a name we do not carry is one opaque character: never found by its letters, never split
  ok(texts('a &bigstar; b', 'bigstar').length === 0 && texts('a &bigstar; b', 'a . b', { regex: true }).length === 0 && texts('a &bigstar; b', 'b').length === 1,
    'an unknown named entity is never matched into')
  ok(replaceInHtml('&copy; 2025 copy', re('copy'), 'duplicate', LIT).html === '&copy; 2025 duplicate'
    && replaceInHtml('x &mdash; y', re('mdash'), 'X', LIT).html === 'x &mdash; y'
    && replaceInHtml('a &bigstar; b', re('bigstar'), 'X', LIT).html === 'a &bigstar; b', 'Replace never rewrites the letters of an entity')
}
ok(texts('3 < 5 and 6 > 4', 'and').length === 1 && texts('3 < 5 and 6 > 4', '5 and 6').length === 1, "a '<' that starts no tag is text, as the browser reads it")
{
  const h = '<span title="x>hello">hi</span>'
  ok(texts(h, 'hello').length === 0 && texts(h, 'hi').length === 1, "a '>' inside a quoted attribute does not end the tag")
  ok(replaceInHtml(h, re('hello'), '" onclick="x', LIT).html === h, 'so a replacement never lands inside an attribute')
}
ok(texts('<p>cat</p><p>cat</p>', '^cat', { regex: true }).length === 2 && texts('<p>a cat</p><p>cat b</p>', 'cat$', { regex: true }).length === 1,
  'regex ^ and $ anchor at each line or paragraph')

console.log('\nfields and formulas are protected\n')
ok(texts('Page {{page:2}} of {{pages}}', 'page').length === 1, '"page" in prose is found, never inside {{page:2}} or {{pages}}')
ok(texts('{{date:M/D/YY}} is the date', 'date').length === 1, '"date" inside {{date:M/D/YY}} is not found')
ok(texts('$x^2$ and \\(x\\) and $$x$$ but x', 'x').length === 1, '"x" inside $…$, \\(…\\), $$…$$ is not found; the x in prose is')
ok(texts('$5 and $10', '5').length === 1 && texts('$5 and $10', 'and').length === 1, '"$5 and $10" stays searchable prose')
ok(texts('$$a<br>b$$ c', 'b').length === 0, 'a display formula spanning a line is protected')
{
  // the pattern IS render.ts's, character for character
  const render = readFileSync(join(root, 'slides/src/render.ts'), 'utf8')
  ok(render.includes(`html.replace(/${FIELD_RE.source}/gi,`), 'FIELD_RE is exactly the pattern render.ts resolveFields uses')
  const toks = ['{{page}}', '{{ pages }}', '{{title}}', '{{date:YYYY}}', '{{time:h:mm a}}', '{{AUTHOR}}', '{{company}}', '{{subject}}', '{{event}}', '{{page:3}}']
  ok(toks.every((tk) => texts(`a ${tk} b`, tk.replace(/[{}]/g, '').split(':')[0].trim()).length === 0), 'no field token name is ever found inside its token')
  ok(toks.every((tk) => texts(`a ${tk} b`, tk).length === 0), 'nor is the whole token')
}

console.log('\nreplacing\n')
{
  const r = replaceInHtml('Hel<b>lo</b> world', re('hello'), 'Bye', LIT)
  ok(r.count === 1 && r.html === 'Bye<b></b> world', `the first segment keeps the new text: ${r.html}`)
}
{
  const evil = '<img src=x onerror=alert(1)>'
  const r = replaceInHtml('say hi', re('hi'), evil, LIT)
  const tags = (s: string) => (s.match(/</g) ?? []).length
  ok(r.html === 'say &lt;img src=x onerror=alert(1)&gt;' && tags(r.html) === 0, 'the replacement is escaped: no tag is ever made')
}
ok(replaceInHtml('<i>a&amp;b</i> cat &nbsp; x', re('cat'), 'dog', LIT).html === '<i>a&amp;b</i> dog &nbsp; x', 'bytes outside a match are untouched (entities stay encoded)')
ok(replaceInPlain('ann@x', re('(\\w+)@', { regex: true }), '$1 at ', { ...LIT, regex: true }).text === 'ann at x', 'regex mode: $1 expands')
ok(replaceInPlain('ann@x', re('ann'), '$1$&', LIT).text === '$1$&@x', 'literal mode: $1 stays literal')
{
  const m = /(?<user>\w+)@(x)/u.exec('ann@x')!
  ok(expandReplacement('$<user>/$2/$$/$&/$9', m, { ...LIT, regex: true }) === 'ann/x/$/ann@x/$9', 'expansion: $<name>, $2, $$, $&; an absent group stays as written')
}
ok(replaceInPlain('a a a', re('a'), 'b', LIT, 1).text === 'a b a', '"only" replaces just the nth')
ok(replaceInHtml('Page {{page}} page', re('page'), 'Folio', LIT).html === 'Folio {{page}} Folio', 'replacing leaves the {{page}} token intact')
ok(replaceInHtml('<b>x</b><br>x', re('x'), 'y', LIT).html === '<b>y</b><br>y', 'markup around each match is kept')

console.log('\nthe deck, in order\n')
const base = () => ({
  format: 'bento/slides', version: 1, docId: 'd', title: 't', size: { width: 1280, height: 720 },
  theme: { background: '#ffffff', color: '#111111', accent: '#f7a600', fontFamily: 'Inter' },
})
const txt = (id: string, html: string, extra: Record<string, unknown> = {}) => ({ type: 'text', id, x: 0, y: 0, w: 200, h: 50, rotation: 0, opacity: 1, html, fontSize: 20, fontFamily: 'Inter', fontWeight: 400, color: '#000', align: 'left', valign: 'top', lineHeight: 1.2, ...extra })
const fixture = (): BentoDoc => ({
  ...base(),
  slides: [
    { id: 's1', background: '#fff', transition: 'none', notes: 'Say acme twice: ACME', elements: [
      txt('t1', 'Welcome to <b>Acme</b> — page {{page}}'),
      { type: 'shape', id: 'sh', shape: 'rect', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, fill: '#000', html: 'acme hidden layer' },
      txt('lk', 'Locked acme', { locked: true }),
    ], comments: [{ id: 'c1', elementId: 't1', author: 'Ann', text: 'is acme right?', at: '2026-01-01', replies: [{ id: 'r1', author: 'Bo', text: 'acme yes', at: '2026-01-01' }] }] },
    { id: 's2', background: '#fff', transition: 'none', notes: '', elements: [
      { type: 'table', id: 'tb', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, columns: [{ w: 1 }, { w: 1 }], header: true,
        rows: [{ cells: [{ html: 'Name' }, { html: 'Acme' }] }, { cells: [{ html: 'Q1' }, { html: '3' }] }], style: {} },
      { type: 'code', id: 'cd', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, content: 'const acme = 1', fontSize: 14, fontFamily: 'mono', align: 'left', valign: 'top', lineHeight: 1.4, color: '#000' },
      { type: 'chart', id: 'ch', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, option: {
        title: { text: 'Acme sales' }, xAxis: { data: ['Acme', { value: 'acme 2' }, 7] }, legend: { data: ['Acme'] },
        series: [{ name: 'Acme', type: 'bar', data: [1, 2] }, { type: 'pie', data: [{ name: 'acme pie', value: 3 }] }],
      } },
      { type: 'chart', id: 'lc', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, source: { tableId: 'tb' }, option: {
        title: { text: 'linked acme' }, xAxis: { data: ['Acme'] }, series: [{ name: 'Acme', data: [3] }],
      } },
    ] },
    { id: 's3', background: '#fff', transition: 'none', notes: '', stateOf: 's2', elements: [txt('st', 'state acme')] },
    { id: 's4', background: '#fff', transition: 'none', notes: '', hidden: true, elements: [txt('hd', 'hidden acme')] },
  ],
  layouts: [{ id: 'L', name: 'L', background: '#fff', elements: [txt('lt', 'layout acme')] }],
} as unknown as BentoDoc)
{
  const d = fixture()
  const hits = findAll(d, re('acme'))
  const where = hits.map((h) => {
    const f = h.field as Record<string, unknown>
    return f.kind === 'chart' ? `chart:${f.elId}:${(f.path as unknown[]).join('.')}` : f.kind === 'cell' ? `cell:${f.r},${f.c}` : f.kind === 'notes' ? `notes:${f.slideId}@${h.start}` : `${f.kind}:${f.elId ?? f.commentId}${f.replyId ? '/' + f.replyId : ''}`
  })
  const want = [
    'text:t1', 'text:lk', 'notes:s1@4', 'notes:s1@16', 'comment:t1', 'comment:t1/r1',
    'cell:0,1', 'code:cd', 'chart:ch:title.text', 'chart:ch:xAxis.data.0', 'chart:ch:xAxis.data.1.value', 'chart:ch:legend.data.0',
    'chart:ch:series.0.name', 'chart:ch:series.1.data.0.name', 'chart:lc:title.text',
    'text:st', 'text:hd',
  ]
  ok(JSON.stringify(where) === JSON.stringify(want), `deck order, every searchable string and nothing else\n          got  ${where.join(' ')}`)
  ok(hits.filter((h) => h.field.kind === 'comment').every((h) => !h.replaceable) && hits.filter((h) => h.field.kind !== 'comment').every((h) => h.replaceable), 'comments are found but not replaceable')
  ok(!where.some((w) => w.includes('sh') || w.includes('lt')), "a shape's carried html and the layouts are never searched")
  ok(findAll(d, re('a'), 3).length === 3, 'the hit list is capped')
}

console.log('\nReplace all\n')
{
  const d = fixture()
  const n = replaceAll(d, re('acme'), 'Globex', LIT)
  ok(n === 15, `every replaceable hit, once (${n})`)
  const t1 = (d.slides[0].elements[0] as { html: string }).html
  ok(t1 === 'Welcome to <b>Globex</b> — page {{page}}', `text keeps its markup and its field token: ${t1}`)
  ok(d.slides[0].notes === 'Say Globex twice: Globex', 'notes')
  ok(d.slides[0].comments![0].text === 'is acme right?' && d.slides[0].comments![0].replies![0].text === 'acme yes', 'comments are untouched')
  ok((d.slides[0].elements[1] as { html?: string }).html === 'acme hidden layer', "a shape's carried html is untouched")
  ok((d.layouts as unknown as Array<{ elements: Array<{ html: string }> }>)[0].elements[0].html === 'layout acme', 'layouts are untouched')
  const lc = (d.slides[1].elements[3] as { option: { title: { text: string }; xAxis: { data: string[] } } }).option
  ok(lc.title.text === 'linked Globex' && lc.xAxis.data[0] === 'Acme', "a linked chart's title is replaced, its derived labels left to its table")
  ok(((d.slides[1].elements[2] as { option: { xAxis: { data: unknown[] } } }).option.xAxis.data[2]) === 7, 'non-string chart values are left alone')
  ok(findAll(d, re('acme')).every((h) => h.field.kind === 'comment'), 'a second search finds only the comments')
}
{
  // a component: main + a copy that follows + a copy that overrides its text
  const d = { ...base(), slides: [{ id: 's1', background: '#fff', transition: 'none', notes: '', elements: [txt('m', 'Acme Corp')] }] } as unknown as BentoDoc
  makeComponent([d.slides[0].elements[0]], 'c', 'g')
  let k = 0
  d.slides[0].elements.push(...instanceOf(components(d)[0], () => `p${++k}`, 0, 100))
  d.slides[0].elements.push(...instanceOf(components(d)[0], () => `q${++k}`, 0, 200))
  const mem = deriveMemory(d)
  derive(d, mem)
  const els = d.slides[0].elements as unknown as Array<{ id: string; html: string; component: { over?: string[] } }>
  els[2].html = 'Acme Inc'
  derive(d, mem)
  ok(els[2].component.over?.includes('html') === true, 'fixture: the second copy overrides its text')
  replaceAll(d, re('acme'), 'Globex', LIT)
  derive(d, mem)
  ok(els[0].html === 'Globex Corp' && els[1].html === 'Globex Corp' && !els[1].component.over?.includes('html'), 'the main and a following copy agree, with no override added')
  ok(els[2].html === 'Globex Inc', 'an overriding copy keeps its own text, replaced')
  ok(!derive(d, mem), 'and a second derive changes nothing')
}

console.log('\nReplace one\n')
{
  const d = fixture()
  const r = re('acme')
  const hits = findAll(d, r)
  const notes2 = hits.find((h) => h.field.kind === 'notes' && h.ord === 1)!
  ok(replaceHit(d, notes2, r, 'Initech', LIT) === 'Initech'.length && d.slides[0].notes === 'Say acme twice: Initech', 'replaces exactly the hit, and reports the length written')
  const before = JSON.stringify(d)
  ok(replaceHit(d, notes2, r, 'X', LIT) === null && JSON.stringify(d) === before, 'a stale hit (its text moved) is refused and nothing changes')
  const com = hits.find((h) => h.field.kind === 'comment')!
  ok(replaceHit(d, com, r, 'X', LIT) === null && JSON.stringify(d) === before, 'a comment hit is never replaced')
  const cell = hits.find((h) => h.field.kind === 'cell')!
  ok(replaceHit(d, cell, r, 'Hooli', LIT) !== null && (d.slides[1].elements[0] as unknown as { rows: Array<{ cells: Array<{ html: string }> }> }).rows[0].cells[1].html === 'Hooli', 'a table cell')
  const ch = hits.find((h) => h.field.kind === 'chart' && (h.field as { path: unknown[] }).path.join('.') === 'series.1.data.0.name')!
  replaceHit(d, ch, r, 'Hooli', LIT)
  ok(JSON.stringify((d.slides[1].elements[2] as { option: unknown }).option).includes('"name":"Hooli pie"'), 'a pie slice name')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
