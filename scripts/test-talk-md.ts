#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Message text → the tree bento/talk draws.
//
//   node scripts/test-talk-md.ts
//
// md.ts turns a message into DATA and view.ts builds DOM nodes from it with
// textContent, so this tree is the whole of what a message can make appear.
// The rig holds two things: the formatting people expect, and — more
// important — that NOTHING a peer types becomes anything but text, code, a
// mark, or a link to an http(s)/mailto address. Lossless too: flattening the
// tree gives back every character except the marks that were consumed.

import { parse, parseInline, safeHref, plain, type Inline, type Block } from '../talk/src/md.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const j = (v: unknown): string => JSON.stringify(v)
const flat = (ns: Inline[]): string => ns.map((n) => ('c' in n ? flat(n.c) : n.v)).join('')
const kinds = (ns: Inline[]): string => ns.map((n) => ('c' in n ? `${n.t}(${kinds(n.c)})` : n.t)).join(' ')
const links = (bs: Block[]): string[] => {
  const out: string[] = []
  const walk = (ns: Inline[]): void => { for (const n of ns) { if (n.t === 'link') out.push(n.href); else if ('c' in n) walk(n.c) } }
  for (const b of bs) if (b.t !== 'pre') walk(b.c)
  return out
}

console.log('bento/talk — message text\n')

// ---- formatting ----------------------------------------------------------------
ok(j(parseInline('plain words')) === j([{ t: 'text', v: 'plain words' }]), 'plain text is one text node')
ok(kinds(parseInline('a **b** c')) === 'text b(text) text', '**bold**')
ok(kinds(parseInline('a *b* c _d_')) === 'text i(text) text i(text)', '*italic* and _italic_')
ok(kinds(parseInline('~~gone~~')) === 's(text)', '~~strike~~')
ok(j(parseInline('use `a*b*c` here')[1]) === j({ t: 'code', v: 'a*b*c' }), 'inline code, with nothing inside it interpreted')
ok(kinds(parseInline('**bold and *both***')) === 'b(text i(text))', 'marks nest')
ok(flat(parseInline('2 * 3 * 4')) === '2 * 3 * 4' && kinds(parseInline('2 * 3 * 4')) === 'text', 'a star with spaces around it is a star')
ok(kinds(parseInline('snake_case_name and __dunder__')) === 'text', 'underscores inside or beside a word are not emphasis')
ok(flat(parseInline('\\*not italic\\*')) === '*not italic*' && kinds(parseInline('\\*not italic\\*')) === 'text', 'a backslash keeps a mark literal')
ok(kinds(parseInline('**unclosed')) === 'text' && flat(parseInline('**unclosed')) === '**unclosed', 'an unclosed mark is left as typed')

const blocks = parse('intro\nsecond line\n\n> quoted\n- one\n- two\n```\ncode <b>\n  kept\n```\nafter')
ok(blocks.map((b) => b.t).join() === 'p,quote,li,li,pre,p', `blocks: paragraph, quote, list, code, paragraph (${blocks.map((b) => b.t).join()})`)
ok(blocks[0].t === 'p' && flat(blocks[0].c) === 'intro\nsecond line', 'a line break inside a paragraph is kept')
ok(blocks[4].t === 'pre' && blocks[4].v === 'code <b>\n  kept', 'a fenced block keeps its text exactly')
ok(parse('```\nnever closed').map((b) => b.t).join() === 'p', 'an unclosed fence is a paragraph')
ok(parse('').length === 0 && parse('\n\n').length === 0, 'nothing in, nothing out')

// ---- links ------------------------------------------------------------------------
ok(safeHref('https://example.com/a?b=1#c') === 'https://example.com/a?b=1#c' && safeHref('HTTP://EXAMPLE.COM') === 'HTTP://EXAMPLE.COM', 'http and https are links')
ok(safeHref('mailto:a@example.com') === 'mailto:a@example.com', 'so is mailto')
for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<script>', 'file:///etc/passwd', 'vbscript:x', ' javascript:alert(1)', 'https://a b', 'https://x"onmouseover="y', 'blob:https://x', '//example.com', 'example.com']) {
  ok(safeHref(bad) === null, `not a link: ${bad}`)
}
const l1 = parseInline('see https://example.com/path, then (https://example.org/a_(b)) done.')
ok(j(l1.filter((n) => n.t === 'link').map((n) => n.t === 'link' && n.href)) === j(['https://example.com/path', 'https://example.org/a_(b)']),
  'a bare address becomes a link, without the sentence\'s punctuation')
ok(flat(l1) === 'see https://example.com/path, then (https://example.org/a_(b)) done.', 'and the sentence reads the same')

// ---- hostile input: everything is text ----------------------------------------------
const HOSTILE = [
  '<img src=x onerror=alert(1)>',
  '<script>alert(1)</scr' + 'ipt>',
  '[click](javascript:alert(1))',
  '<a href="javascript:alert(1)">x</a>',
  'javascript:alert(1)',
  '"><svg onload=alert(1)>',
  '&lt;b&gt; &amp; &#x3c;',
  '<!-- --> <![CDATA[x]]>',
  '`<img src=x>`',
  '```\n<script>x</scr' + 'ipt>\n```',
  'data:text/html;base64,PHNjcmlwdD4=',
  '‮rtl override \u0000 nul',
]
for (const h of HOSTILE) {
  const tree = parse(h)
  const ls = links(tree)
  const text = tree.map((b) => (b.t === 'pre' ? b.v : flat(b.c))).join('\n')
  ok(ls.length === 0, `no link from: ${j(h).slice(0, 48)}`)
  // every character survives as text or code (fences and backticks are the
  // only characters a hostile string can lose, and they are marks)
  ok(text.replace(/`/g, '') === h.replace(/```\n?/g, '').replace(/\n$/, '').replace(/`/g, ''), `and it reads as typed: ${j(text).slice(0, 48)}`)
}
const mixed = parse('ok https://example.com <b>x</b> javascript:alert(1)')
ok(j(links(mixed)) === j(['https://example.com']), 'beside hostile text, only the https address is a link')

// ---- bounded -----------------------------------------------------------------------
const deep = '*'.repeat(0) + Array.from({ length: 200 }, (_, i) => (i % 2 ? '**' : '*')).join('a') + 'x'
const t0 = performance.now()
parse(deep); parse('*a '.repeat(4000)); parse('`'.repeat(6000)); parse('https://'.repeat(3000)); parse('_'.repeat(6000))
const ms = performance.now() - t0
ok(ms < 1500, `pathological input parses in bounded time (${ms.toFixed(0)} ms)`)
const depthOf = (ns: Inline[]): number => Math.max(0, ...ns.map((n) => ('c' in n ? 1 + depthOf(n.c) : 0)))
ok(depthOf(parseInline('*a **b *c **d *e **f *g **h x** g* f** e* d** c* b** a*')) <= 6, 'nesting has a ceiling')

// ---- previews -----------------------------------------------------------------------
ok(plain('**hi** `there`\n\n> you') === 'hi there you', 'plain() drops the marks for previews')
ok(plain('x'.repeat(300), 20).length === 20 && plain('x'.repeat(300), 20).endsWith('…'), 'and truncates')

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
