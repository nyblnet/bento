#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type Markdown in and out.  node scripts/test-type-markdown.ts
//
// markdown.ts is pure, so the whole contract is checked here without a browser:
//
//   1. md → doc → md is BYTE-EXACT for Markdown in the shape the writer emits.
//   2. doc → md → doc keeps every block's text and its marks (b, i, u, s, code,
//      link, math), including a 3,000-case fuzz of random marks over text full
//      of Markdown metacharacters. The writer's fallback to inline tags is what
//      makes the hard cases pass; this is what proves the fallback is reached.
//   3. Hostile input: javascript:/data:/vbscript: links lose the link and keep
//      the words, raw HTML stays text, images pass SAFE_IMG or become their alt,
//      and pathological inputs (50k delimiters, 50k-char lines, deep nesting)
//      finish in linear-ish time.
//   4. The coordinator's constraints: no imported block text ever holds "\n"
//      (hard breaks split into blocks of the same kind), and every table row
//      has the header's column count.

import { fromMarkdown, toMarkdown, exportMarkdown, parseInline, mdHref } from '../type/src/markdown.ts';
import { emptyDoc, type Block, type TypeDoc } from '../type/src/model.ts';
import type { Mark } from '../type/src/inline.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const quiet = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } };

let n = 0;
const mint = (p = 'b') => `${p}-${++n}`;
const docOf = (body: Block[], footnotes: Record<string, string> = {}, title = 'Untitled'): TypeDoc =>
  ({ ...emptyDoc(), title, body, footnotes });
const roundMd = (md: string): string => {
  const r = fromMarkdown(md, { mint });
  return toMarkdown(docOf(r.body, r.footnotes, r.title ?? 'Untitled'));
};
const mk = (m: Mark[]) => m.map(x => `${x.t}:${x.from}-${x.to}${x.href ? '@' + x.href : ''}`).sort().join(',');
const keep = new Set(['b', 'i', 'u', 's', 'code', 'link', 'math']);

// ── 1. md → doc → md, exact
console.log('md → doc → md');
const CORPUS: Array<[string, string]> = [
  ['headings and a paragraph', '# Master Services Agreement\n\n## 1. Scope of Work\n\n## Learn C\\#\n\nThe Supplier shall provide the services.\n\n### 1.1 Detail\n\nMore text.\n'],
  ['emphasis, strong, strike, code, underline', 'Payment is due within **30 days** of *invoice*, ~~without~~ `set-off` and <u>notice</u>.\n'],
  ['links', 'See [the site](https://example.com/a%20b) and [mail](mailto:a@example.com) and [here](#sec-2).\n'],
  ['lists with nesting', '- one\n- two\n    - two a\n        - two a i\n- three\n\n1. first\n2. second\n    1. inner\n    2. inner two\n3. third\n'],
  ['quote', '> Time for payment is of the essence.\n\n> A second quoted paragraph.\n'],
  ['footnotes', 'A claim[^1] and another[^2].\n\n[^1]: The first note.\n[^2]: The second note.\n'],
  ['table', '| Item | Price |\n| --- | --- |\n| Widget | 10 |\n| Gadget \\| deluxe | 20 |\n'],
  ['math', 'Euler: $e^{i\\pi}+1=0$ inline.\n\n$$\n\\sum_{k=1}^n k = \\frac{n(n+1)}{2}\n$$\n'],
  ['image', '![A chart](https://example.com/chart.png)\n'],
  ['toc', '# Report\n\n[TOC]\n\n## Part\n\nText.\n'],
  ['escapes', '\\# not a heading, 5 \\* 3, a_b\\_ c, \\[x\\], \\<tag>, \\$x and $5, 1. not a list\n'],
  ['front matter', '---\ntitle: "A Different Title"\n---\n\n# Heading\n\nBody.\n'],
  ['citations', 'As shown [@knuth84; @lamport94, p. 4] and [-@tufte].\n'],
  ['leading and trailing spaces kept', '&#32;indented and trailing&#32;\n'],
];
for (const [name, md] of CORPUS) {
  const out = roundMd(md);
  ok(out === md, name + (out === md ? '' : `\n--- want\n${md}--- got\n${out}`));
}

// ── 2. doc → md → doc
console.log('doc → md → doc');
const SAMPLE: Block[] = [
  { id: 'a', kind: 'h1', text: 'Master Services Agreement' },
  { id: 'b', kind: 'h2', text: '1. Scope of Work' },
  { id: 'c', kind: 'para', text: 'Payment is due within 30 days of invoice, without set-off.', marks: [{ t: 'b', from: 22, to: 29 }], notes: [{ id: 'n1', at: 37 }] },
  { id: 'd', kind: 'quote', text: 'Time for payment is of the essence.' },
  { id: 'e', kind: 'ul', text: 'First *star* item', marks: [{ t: 'i', from: 0, to: 5 }] },
  { id: 'f', kind: 'ul', level: 1, text: 'Nested item with a [bracket]' },
  { id: 'g', kind: 'ol', text: 'Numbered', marks: [{ t: 'link', from: 0, to: 8, href: 'https://example.com/' }] },
  { id: 'h', kind: 'para', text: 'Code: x_y = a*b and `tick`', marks: [{ t: 'code', from: 6, to: 26 }] },
  { id: 'i', kind: 'para', text: 'Mixed bold and italic overlap here', marks: [{ t: 'b', from: 6, to: 20 }, { t: 'i', from: 11, to: 27 }] },
  { id: 'j', kind: 'para', text: 'un"bold"y mid-word', marks: [{ t: 'b', from: 2, to: 8 }] },
];
const sample = docOf(SAMPLE, { n1: 'Calendar days.' }, 'Master Services Agreement');
const md = toMarkdown(sample);
const back = fromMarkdown(md, { mint });
ok(back.body.length === SAMPLE.length, `block count kept (${back.body.length})`);
for (let k = 0; k < SAMPLE.length; k++) {
  const a = SAMPLE[k], b = back.body[k];
  if (!b) break;
  ok(a.kind === b.kind && (a.level ?? 0) === (b.level ?? 0) && a.text === b.text && mk(a.marks ?? []) === mk(b.marks ?? []),
     `${a.kind} "${a.text.slice(0, 24)}" text, kind and marks`);
}
ok(back.body[2].notes?.length === 1 && back.body[2].notes![0].at === 37 && back.footnotes[back.body[2].notes![0].id] === 'Calendar days.',
   'footnote anchor offset and text survive');
ok(back.title === 'Master Services Agreement' && !md.startsWith('---'), 'title equal to the first heading needs no front matter');
ok(md.includes('<strong>') || md.includes('<em>'), 'unexpressible emphasis falls back to inline tags');

// tracked changes and what is lost
const tracked = docOf([{ id: 't', kind: 'para', text: 'Pay in thirty sixty days.', marks: [
  { t: 'del', from: 7, to: 14, by: 'A', at: 'x' }, { t: 'ins', from: 14, to: 20, by: 'A', at: 'x' }] },
{ id: 'e', kind: 'embed', text: '' }]);
tracked.comments = { c1: { id: 'c1', block: 't', from: 0, to: 3, quote: 'Pay', messages: [] } };
const ex = exportMarkdown(tracked);
ok(ex.md === 'Pay in sixty days.\n', 'tracked changes export as the reader sees them (deletion out, insertion in)');
ok(ex.report.tracked === 2 && ex.report.embeds === 1 && ex.report.comments === 1, 'report counts tracked changes, embeds and comments');
ok(!toMarkdown(docOf([{ id: 'x', kind: 'para', text: 'a\nb' }])).includes('a\nb'), 'a stray newline in a block never reaches the output as a line break');

// fuzz
const ALPH = ['a', 'b', 'c', ' ', ' ', '*', '_', '`', '[', ']', '(', ')', '!', '#', '\\', '<', '>', '$', '~', '&', '|', '"', '.', '1', 'é', '-'];
let seed = 42;
const rnd = (k: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % k; };
let fuzzFail = 0, fallback = 0;
for (let it = 0; it < 3000; it++) {
  const len = 1 + rnd(30);
  let text = '';
  for (let k = 0; k < len; k++) text += ALPH[rnd(ALPH.length)];
  const marks: Mark[] = [];
  const m = rnd(4);
  for (let k = 0; k < m; k++) {
    const from = rnd(len), to = from + 1 + rnd(len - from);
    const t = (['b', 'i', 'u', 's', 'code', 'link'] as const)[rnd(6)];
    marks.push(t === 'link' ? { t, from, to, href: 'https://example.com/' + rnd(3) } : { t, from, to });
  }
  const b: Block = { id: 'f', kind: (['para', 'h2', 'quote', 'ul'] as const)[rnd(4)], text, marks };
  const out = toMarkdown(docOf([b]));
  if (out.includes('<strong>') || out.includes('<em>') || out.includes('<code>')) fallback++;
  const r = fromMarkdown(out, { mint });
  // whitespace-only or empty text has no Markdown form beyond entities; still must match
  const got = r.body[0];
  const { normalize } = await import('../type/src/inline.ts');
  const want = mk(normalize(marks.filter(x => keep.has(x.t)), text.length));
  if (r.body.length !== 1 || got.text !== text || mk(got.marks ?? []) !== want || got.kind !== b.kind) {
    if (fuzzFail++ < 5) console.log(`  FAIL  fuzz ${JSON.stringify(b)}\n        md=${JSON.stringify(out)}\n        got=${JSON.stringify(r.body)}`);
  }
}
ok(fuzzFail === 0, `3000 random blocks round-trip text, kind and marks (${fallback} used the tag fallback)`);

// ── 3. hostile input
console.log('hostile input');
const one = (src: string) => fromMarkdown(src, { mint }).body;
for (const [href, name] of [['javascript:alert(1)', 'javascript:'], ['<JaVa\tScRiPt:alert(1)>', 'javascript: with a tab'],
                            ['data:text/html,<b>x</b>', 'data:'], ['vbscript:msgbox', 'vbscript:'], ['relative/path.md', 'a relative path'],
                            ['tel:123', 'tel:'], ['//evil.example', 'protocol-relative']]) {
  const b = one(`[click](${href})`)[0];
  ok(b.text === 'click' && !(b.marks ?? []).some(m => m.t === 'link'), `${name} link → plain text`);
}
ok(mdHref('https://example.com') !== null && mdHref('mailto:a@b.co') !== null && mdHref('#top') !== null, 'http(s), mailto and #anchors are kept');
const auto = one('<javascript:alert(1)> and <https://ok.example>')[0];
ok(!(auto.marks ?? []).some(m => m.href?.startsWith('javascript')) && (auto.marks ?? []).some(m => m.href === 'https://ok.example'), 'autolinks follow the same allowlist');
const scr = one('<script>alert(1)</script> <img src=x onerror=alert(1)>')[0];
ok(scr.text === '<script>alert(1)</script> <img src=x onerror=alert(1)>' && !scr.marks, 'raw HTML is text, never markup');
ok(one('![x](javascript:alert(1))')[0].kind === 'para', 'an image with an unsafe source becomes its alt text');
ok(one('![x](data:image/png;base64,AAAA)')[0].kind === 'image', 'an embedded data: image is kept');
ok(one('![x](data:text/html;base64,AAAA)')[0].kind === 'para', 'a data: source that is not an image is refused');

const timed = (name: string, src: string, budgetMs: number) => {
  const t0 = performance.now();
  const r = fromMarkdown(src, { mint });
  const t1 = performance.now();
  toMarkdown(docOf(r.body, r.footnotes));
  const ms = performance.now() - t0;
  ok(ms < budgetMs, `${name}: ${ms.toFixed(0)} ms (parse ${(t1 - t0).toFixed(0)} ms)`);
  return r;
};
timed('50,000 unmatched `*a`', '*a'.repeat(50_000), 3000);
timed('50,000 `_` delimiters', '_a_b '.repeat(25_000), 3000);
timed('50,000 `[` with no close', '['.repeat(50_000), 3000);
timed('50,000 `$` openers', '$a '.repeat(50_000), 3000);
timed('50,000 backticks of mixed runs', '` `` '.repeat(25_000), 3000);
timed('a 50,000-character line', 'word '.repeat(10_000), 3000);
timed('<u> tags never closed', '<u>x '.repeat(20_000), 3000);
const deep = timed('2,000-deep nested list', Array.from({ length: 2000 }, (_, k) => ' '.repeat(k * 2) + '- x').join('\n'), 3000);
ok(deep.body.every(b => (b.level ?? 0) <= 5), 'list nesting is clamped to MAX_LIST_LEVEL');
timed('1,000-deep quote', '>'.repeat(1000) + ' x', 3000);
const huge = timed('a 400-row, 30-column table', ['|' + ' h |'.repeat(30), '|' + ' --- |'.repeat(30), ...Array.from({ length: 400 }, () => '|' + ' c |'.repeat(30))].join('\n'), 3000);
ok(huge.body.every(b => b.cell?.cols === 20), 'a table wider than MAX_TABLE_COLS is clamped');

// every regex shape that can backtrack, at ~200 KB. Judged by GROWTH, not by
// a wall-clock number alone: the quick check runs rigs side by side, and a
// fixed 200 ms bound flaked under that load while the same rows took 30 ms
// alone. Each shape is timed at a quarter size and at full size (best of two):
// linear work grows about 4×, the quadratic ATX regex this replaced grew 16×
// (and took 2 s at 32 KB). A row passes under 10× growth (+30 ms of slack for
// timer noise on tiny numbers) and under 1 s outright.
console.log('linear on long lines (~200 KB)');
const SHAPES: Array<[string, (n: number) => string]> = [
  ['ATX heading: spaces, #, spaces, x', n => '# a' + ' '.repeat(n) + '#' + ' '.repeat(n) + 'x'],
  ['ATX heading: #, then a run of #', n => '# ' + '#'.repeat(2 * n) + 'x'],
  ['table delimiter row: spaces around a pipe', n => 'a|b\n' + ' '.repeat(n) + '|' + ' '.repeat(n) + '-x'],
  ['table delimiter row: many cells', n => 'a|b\n' + '|-'.repeat(n) + '|x'],
  ['thematic break: - - - … x', n => '- '.repeat(n) + 'x'],
  ['thematic break: ---, spaces, x', n => '---' + ' '.repeat(2 * n) + 'x'],
  ['setext underline: ===, spaces, x', n => 'para\n' + '='.repeat(n) + ' '.repeat(n) + 'x'],
  ['list marker after a run of spaces', n => ' '.repeat(2 * n) + 'x'],
  ['unclosed fence of backticks', n => '```' + '`'.repeat(2 * n)],
  ['image: ![ then a long run', n => '![' + 'a'.repeat(2 * n)],
  ['image: dest then unclosed title', n => '![a](' + 'b'.repeat(n) + ' "' + 'c'.repeat(n)],
  ['footnote definition of spaces', n => '[^a]:' + ' '.repeat(2 * n) + 'x'],
  ['$$ then spaces then x', n => '$$' + ' '.repeat(2 * n) + 'x'],
  ['link destination "[a](" repeated', n => '[a]('.repeat(n / 2)],
  ['link destination "[a](<" repeated', n => '[a](<'.repeat(Math.floor(n / 2.5))],
  ['link title "[a](x \"" repeated', n => '[a](x "'.repeat(Math.floor(n / 3.5))],
  ['hard break after spaces (backslash)', n => 'a' + ' '.repeat(2 * n) + 'b\\\nc'],
  ['hard break after spaces (<br>)', n => 'a' + ' '.repeat(2 * n) + 'b<br>c'],
  ['citation chains "[@a;" repeated', n => '[@a;'.repeat(n / 2)],
  ['entities "&#" repeated', n => '&#'.repeat(n)],
  ['quote markers "> " repeated', n => '> '.repeat(n)],
];
const cost = (src: string): number => {
  let best = Infinity;
  for (let k = 0; k < 2; k++) {
    const t0 = performance.now();
    const r = fromMarkdown(src, { mint });
    toMarkdown(docOf(r.body, r.footnotes));
    best = Math.min(best, performance.now() - t0);
  }
  return best;
};
for (const [name, make] of SHAPES) {
  const small = cost(make(25_000)), big = cost(make(100_000));
  ok(big < 10 * small + 30 && big < 1000, `${name}: ${small.toFixed(0)} ms at ~50 KB, ${big.toFixed(0)} ms at ~200 KB`);
}

// ── 4. coordinator constraints
console.log('constraints');
const hb = one('line one  \nline two\\\nline three<br>line four\nsoft');
ok(hb.length === 4 && hb.every(b => b.kind === 'para' && !b.text.includes('\n')) && hb[3].text === 'line four soft',
   'hard breaks split into blocks of the same kind; a soft break is a space');
const li = one('- item  \n  continued');
ok(li.length === 2 && li.every(b => b.kind === 'ul'), 'a hard break inside a list item is a further item');
const all = [...CORPUS.map(c => c[1]), '# a  \nb', '> q\\\nr', '| a<br>b | c |\n| --- | --- |\n| x |\n'];
ok(all.every(src => fromMarkdown(src, { mint }).body.every(b => !b.text.includes('\n'))), 'no imported block text contains a newline');
const rag = one('| a | b | c |\n| --- | --- | --- |\n| 1 |\n| 1 | 2 | 3 | 4 | 5 |\n');
const tids = new Set(rag.map(b => b.cell?.table));
ok(rag.length === 9 && tids.size === 1 && rag.every(b => b.kind === 'cell' && b.cell?.cols === 3), 'ragged rows are padded and truncated to the header');
ok(rag.slice(0, 3).every(b => b.cell?.head) && rag.slice(3).every(b => !b.cell?.head), 'the first row is the header row');
const cellBr = one('| a<br>b |\n| --- |\n');
ok(cellBr[0].text === 'a b', 'a <br> in a cell is a space, not a split');
ok(one('#### deep').every(b => b.kind === 'h3'), '#### and deeper are h3');
ok(one('Title\n=====\n\nSub\n---')[0].kind === 'h1' && one('Title\n=====\n\nSub\n---')[1].kind === 'h2', 'setext headings');
ok(one('```\nconst a = 1;\n```')[0].marks?.[0].t === 'code', 'a fenced code line is code-marked text');

{ // a block of a kind only a newer build knows is not dropped in silence
  const d = emptyDoc();
  d.body = [{ id: 'a', kind: 'para', text: 'before' }, { id: 'c', kind: 'callout', text: 'newer words' }, { id: 'b', kind: 'para', text: 'after' }] as unknown as typeof d.body;
  const x = exportMarkdown(d);
  ok(x.md === 'before\n\nnewer words\n\nafter\n' && x.report.newer === 1, `a newer build's block is written as a paragraph and reported (${JSON.stringify(x.md)})`);
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
