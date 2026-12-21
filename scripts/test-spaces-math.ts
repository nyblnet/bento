#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces maths, DOM-free: what decides whether a formula is safe and
// whether a file survives the trip.
//
//   node scripts/test-spaces-math.ts
//
// WHAT THIS PROVES
//   1. THE `$…$` RULE. Prices, shell variables and spaced dollars stay prose;
//      `$x$` and `$$x$$` are formulas; an escaped `\$` never opens one; the
//      live conversion never fires on a source starting with a digit.
//   2. THE ENGINE'S OUTPUT IS CHECKED. Every formula in the engine's own
//      fixtures that renders passes the allowlist (nothing legitimate is
//      refused), and hand-written hostile MathML — handlers, `javascript:`,
//      `url(` in a style, foreign elements, comments, odd entities — is
//      refused whole.
//   3. HOSTILE TeX IS HARMLESS AND BOUNDED. `\href{javascript:…}`, `<script>`,
//      a CSS-bearing colour, 100,000 characters, 4,000 nested braces, a macro
//      bomb and a seeded fuzz never throw, never put an author string in an
//      attribute outside the allowlist, and finish in bounded time; a length
//      or a size past what anyone types (\hspace{3000em}, \kern-30em, \Huge
//      compounded) is refused rather than laid out across the page.
//   4. MARKDOWN, BOTH WAYS. `$$…$$` lines import as an equation block and
//      export back the same; `$…$` keeps its TeX away from the emphasis rules;
//      prices import as prose; a `$` inside a link's address stays address.
//   5. THE DECK. An equation goes to bento/slides as `$$…$$` in a text
//      element, and slides' own resolver finds and renders it there.
//   6. AN OLDER BUILD. With `math` taken out of the registry — exactly what a
//      build from before this change has — the block's html is plain text
//      (what the default renderer shows), its Markdown is the source, and the
//      document round-trips byte for byte through the loader.
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  scanMath, mathEndingAt, texToTree, parseMathML, safeStyle, texLimit, walkTree, treeText,
  escSource, sourceOf, mathFits, MATH_BLOCK_MAX, MATH_INLINE_MAX, type MathTree,
} from '../spaces/src/mathtex.ts'
import { renderMath } from '../slides/src/maths/index.ts'
import { resolveMathHtml } from '../slides/src/maths/delimiters.ts'
import { inlineHtml, parseNote } from '../spaces/src/markdown.ts'
import { htmlToMd } from '../spaces/src/marks.ts'
import { SPEC, MD_SPECS } from '../spaces/src/blocks.ts'
import { insertFamilies } from '../spaces/src/inserts.ts'
import { pageToDeck } from '../spaces/src/todeck.ts'
import { parseDoc } from '../spaces/src/model.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
let checks = 0
let failures = 0
function ok(cond: boolean, msg: string, detail?: unknown) {
  checks++
  if (cond) { console.log(`  ok    ${msg}`); return }
  failures++
  console.log(`  FAIL  ${msg}${detail !== undefined ? `\n          ${JSON.stringify(detail)}` : ''}`)
}
const H = (s: string) => console.log(`\n=== ${s} ===`)
const srcs = (text: string) => scanMath(text).map((h) => (h.display ? `$$${h.src}$$` : `$${h.src}$`))

// ---------------------------------------------------------------------------
H('1. the $…$ rule')
const PROSE = [
  'it costs $5 and $10',
  'from $5-$10 a head',
  'USD$5, EUR$6',
  'use $ x $ with spaces',
  'escaped \\$5 and \\$6',
  'a lone $ sign',
  '$5 to $6 and $7',
  'between $1,000 and $2,000',
]
for (const p of PROSE) ok(scanMath(p).length === 0, `prose: ${JSON.stringify(p)}`, srcs(p))
const MATHS: Array<[string, string[]]> = [
  ['so $x^2$ grows', ['$x^2$']],
  ['$a$ and $b$', ['$a$', '$b$']],
  ['shown $$\\frac{a}{b}$$ here', ['$$\\frac{a}{b}$$']],
  ['$x$ costs $5', ['$x$']],
  ['an escaped \\$ inside $a \\$ b$', ['$a \\$ b$']],
  ['$$a$$ then $b$ and $$c$$', ['$$a$$', '$b$', '$$c$$']],
  ['$e^{i\\pi} + 1 = 0$.', ['$e^{i\\pi} + 1 = 0$']],
]
for (const [text, want] of MATHS) ok(JSON.stringify(srcs(text)) === JSON.stringify(want), `maths: ${JSON.stringify(text)}`, srcs(text))
ok(mathEndingAt('between $5-$', 12) === null, 'live: a source starting with a digit is never converted as it is typed')
ok(mathEndingAt('so $x^2$', 8)?.src === 'x^2', 'live: the `$` that closes `$x^2$` converts it')
ok(mathEndingAt('so $$x$$', 8) === null, 'live: a display `$$…$$` in a line is left to the render, not the keystroke')
ok(mathEndingAt('so $x^2$ more', 8)?.src === 'x^2' && mathEndingAt('so $x^2$ more', 6) === null, 'live: only a formula ending AT the caret')

// ---------------------------------------------------------------------------
H('2. the allowlist: everything legitimate passes')
const fx = (f: string) => JSON.parse(readFileSync(join(root, 'scripts/fixtures', f), 'utf8'))
const corpus: Array<[string, boolean]> = [
  ...fx('maths-coverage.json').forms.map((f: { src: string; display: boolean }) => [f.src, !!f.display]),
  ...fx('maths-common.json').mustRender.map((f: { src: string; display?: boolean }) => [f.src, !!f.display]),
  ...fx('maths-reference.json').formulas.map((f: { src?: string; tex?: string; display?: boolean }) => [f.src ?? f.tex ?? '', !!f.display]),
]
let rendered = 0
const refused: string[] = []
for (const [src, display] of corpus) {
  const ml = renderMath(src, { display, lenient: true })
  if (!ml) continue
  rendered++
  const tree = parseMathML(ml)
  if (!tree || !mathFits(tree)) refused.push(src)
}
ok(rendered > 1500, `the engine renders the fixture corpus (${rendered} formulas)`)
ok(refused.length === 0, `every one of them passes the allowlist and the size bounds (${refused.length} refused)`, refused.slice(0, 5))

H('2b. the allowlist: everything else is refused')
const M = (body: string) => `<math xmlns="http://www.w3.org/1998/Math/MathML">${body}</math>`
ok(!!parseMathML(M('<mi>x</mi>')), 'control: plain MathML passes')
const HOSTILE: Array<[string, string]> = [
  [M('<mi onclick="alert(1)">x</mi>'), 'an event handler'],
  [M('<mi href="javascript:alert(1)">x</mi>'), 'an href'],
  [M('<mtext><a href="javascript:alert(1)">x</a></mtext>'), 'an html element inside'],
  [M('<mi style="background:url(javascript:alert(1))">x</mi>'), 'url() in a style'],
  [M('<mi style="color:red;behavior:url(x)">x</mi>'), 'an unknown CSS property'],
  [M('<mi style="color:expression(alert(1))">x</mi>'), 'expression() in a style'],
  [M('<mi style="color:&quot;red&quot;">x</mi>'), 'a quote in a style'],
  [M('<mrow class="sp-evil">x</mrow>'), 'a class the engine never writes'],
  [M('<script>alert(1)</script>'), 'a script element'],
  [M('<!-- x --><mi>x</mi>'), 'a comment'],
  [M('<mi>&#x3c;script&#x3e;</mi>'), 'a numeric entity'],
  [M('<mi mathcolor=red>x</mi>'), 'an unquoted attribute'],
  [M('<mi mathcolor="red" mathcolor="blue">x</mi>'), 'a duplicate attribute'],
  [M('<mi>x</mi><mi>y'), 'an unclosed element'],
  [M('<svg><foreignObject><div>x</div></foreignObject></svg>'), 'foreignObject'],
  [M('<svg><path d="M0 0" onload="alert(1)"></path></svg>'), 'a handler on svg'],
  [M('<svg><use href="#x"></use></svg>'), 'svg <use>'],
  ['<math xmlns="http://evil.example/">x</math>', 'a foreign namespace'],
  ['<mi>x</mi>', 'no <math> root'],
  [M('<mi>x</mi>') + M('<mi>y</mi>'), 'two roots'],
  [M('<math><mi>x</mi></math>'), 'a nested <math>'],
  [M('<mi constructor="x">x</mi>'), 'an Object.prototype name as an attribute'],
  [M('<mi>x</mi><line x1="0"></line>'), 'an svg part outside an svg'],
  [M('<mrow>' + '<mrow>'.repeat(200) + '</mrow>'.repeat(200) + '</mrow>'), 'nesting past the depth limit'],
]
for (const [ml, why] of HOSTILE) ok(parseMathML(ml) === null, `refused: ${why}`)

H('2c. safeStyle')
for (const s of ['color:#D14343', 'padding:3pt;border:1px solid', 'text-align:-webkit-left;padding-left:0em',
  'background:linear-gradient(to top right,transparent 47%,currentColor 47%,currentColor 53%,transparent 53%)',
  'transform:translateX(-50%)', 'position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible', 'color:rgb(1, 2, 3)'])
  ok(safeStyle(s), `kept: ${s}`)
for (const s of ['background:url(x)', 'background:image(x)', 'color:red;}body{color:red', 'color:var(--x)',
  'font-family:"x"', 'content:attr(x)', 'color:red!important', 'background:\\75rl(x)', 'color:@x', 'top:calc(1px)'])
  ok(!safeStyle(s), `refused: ${s}`)

// ---------------------------------------------------------------------------
H('3. hostile TeX: harmless and bounded')
/** every attribute in a rendered tree is one the allowlist names, and no
 *  attribute VALUE carries a script scheme or a url() */
function clean(t: MathTree): boolean {
  let fine = true
  walkTree(t, (n) => {
    for (const [k, v] of n.attrs) {
      if (/^on/i.test(k) || /href|src/i.test(k)) fine = false
      if (/javascript:|url\(|expression\(/i.test(v)) fine = false
    }
  })
  return fine
}
const t0 = performance.now()
const cases: Array<[string, boolean, (r: ReturnType<typeof texToTree>) => boolean, string]> = [
  ['\\href{javascript:alert(1)}{click}', true, (r) => r.ok && clean(r.tree) && r.unknown, '\\href renders inert: its name in the warning colour, no link'],
  ['\\url{javascript:alert(1)}', true, (r) => r.ok && clean(r.tree), '\\url is inert'],
  ['<script>alert(1)</script>', true, (r) => r.ok && clean(r.tree) && treeText(r.tree).includes('script'), '<script> is characters'],
  ['\\text{<img src=x onerror=alert(1)>}', true, (r) => r.ok && clean(r.tree), 'markup in \\text is text'],
  ['\\textcolor{red;background:url(javascript:x)}{x}', true, (r) => r.ok && clean(r.tree), 'a colour with CSS in it is dropped'],
  ['\\mathrm{"onload="alert(1)}', true, (r) => r.ok && clean(r.tree), 'quotes cannot leave an attribute'],
  ['x'.repeat(100000), true, (r) => !r.ok && r.why === 'too-long', '100,000 characters: refused as too long, before the engine'],
  ['{'.repeat(4000) + 'x' + '}'.repeat(4000), true, (r) => !r.ok && r.why === 'too-deep', '4,000 nested braces: refused as too deep, before the engine'],
  ['\\frac'.repeat(3000) + 'x', true, (r) => !r.ok || clean(r.tree), '3,000 \\frac with no braces: bounded'],
  ['\\def\\a{xxxxxxxxxxxxxxxx}\\def\\b{\\a\\a\\a\\a\\a\\a\\a\\a}\\def\\c{\\b\\b\\b\\b\\b\\b\\b\\b}\\def\\d{\\c\\c\\c\\c\\c\\c\\c\\c}\\d\\d\\d\\d\\d\\d\\d\\d',
    true, (r) => !r.ok, 'a macro bomb is stopped'],
  ['\\def\\x{\\x}\\x', true, (r) => !r.ok, 'a self-referencing macro is stopped'],
  ['\\frac{a', true, (r) => !r.ok && r.why !== '', 'an unclosed brace says why'],
  ['', true, (r) => !r.ok && r.why === 'empty', 'empty is not an error, it is empty'],
  ['a'.repeat(MATH_INLINE_MAX + 1), false, (r) => !r.ok && r.why === 'too-long', 'the inline limit is tighter than the block one'],
  // LAYOUT, not markup: each of these rendered, passed the allowlist and, on a
  // page, made the column scroll 48,000px sideways, hid the formula behind a
  // negative kern, or asked for glyphs hundreds of ems tall
  ['\\hspace{3000em}x', false, (r) => !r.ok && r.why === 'too-large', '\\hspace{3000em}: refused as too large'],
  ['\\kern 100em x', true, (r) => !r.ok && r.why === 'too-large', '\\kern 100em: refused as too large'],
  ['\\mkern 9000mu x', true, (r) => !r.ok && r.why === 'too-large', '\\mkern 9000mu: refused (mu are counted)'],
  ['\\hspace{100cm}x', true, (r) => !r.ok && r.why === 'too-large', '\\hspace{100cm}: refused (cm are counted)'],
  ['\\overset{\\hspace{90em}}{x}', true, (r) => !r.ok && r.why === 'too-large', 'a long space hidden in a script: refused'],
  ['\\kern-30em \\text{PAY HERE}', false, (r) => !r.ok && r.why === 'too-large', 'a negative kern that pulls the formula away: refused'],
  ['\\Huge\\Huge\\Huge\\Huge x', false, (r) => !r.ok && r.why === 'too-large', '\\Huge compounded four deep: refused'],
  ['\\Huge{\\Huge{\\hspace{5em}}}', false, (r) => !r.ok && r.why === 'too-large', 'a space under a large size counts at its drawn size'],
  // …and the ordinary uses still draw
  ['\\hspace{2cm}x\\!y\\quad z', true, (r) => r.ok, 'control: \\hspace{2cm}, \\! and \\quad draw'],
  ['\\Huge\\Huge x', true, (r) => r.ok, 'control: \\Huge twice draws'],
  ['\\Bigg( \\frac{a}{b} \\Bigg)', true, (r) => r.ok, 'control: \\Bigg delimiters draw'],
]
for (const [src, display, test, msg] of cases) {
  let r: ReturnType<typeof texToTree> | null = null
  let threw = ''
  try { r = texToTree(src, display) } catch (e) { threw = String(e) }
  ok(!threw && !!r && test(r), msg, threw || (r && !r.ok ? r.why : undefined))
}
ok(texLimit('a'.repeat(MATH_BLOCK_MAX), true) === null && texLimit('a'.repeat(MATH_BLOCK_MAX + 1), true) === 'too-long', 'the block limit is exact')
ok(texLimit('\\{'.repeat(500), true) === null, 'escaped braces do not count as nesting')
// a seeded fuzz over TeX's own alphabet: never throws, and whatever renders is clean
let seed = 0x5eed
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32)
const ALPHA = ['\\frac', '\\sqrt', '{', '}', '^', '_', '&', '\\\\', 'x', '1', '+', '\\left(', '\\right)', '\\begin{matrix}', '\\end{matrix}',
  '\\text{', '\\color{', 'red', ';', 'url(', '"', '<', '>', '\\href', '\\def', '\\x', '#1', '\\xrightarrow{', '\\ce{', 'H2O', '->', ' ', '$', '\\mathbb{', 'typst:']
let fuzzBad = 0
for (let i = 0; i < 3000; i++) {
  let s = ''
  const n = 1 + Math.floor(rnd() * 24)
  for (let k = 0; k < n; k++) s += ALPHA[Math.floor(rnd() * ALPHA.length)]
  try {
    const r = texToTree(s, rnd() < 0.5)
    if (r.ok && !clean(r.tree)) fuzzBad++
  } catch { fuzzBad++ }
}
ok(fuzzBad === 0, `3,000 fuzzed formulas: none threw, every rendered one is clean (${fuzzBad} bad)`)
const ms = performance.now() - t0
ok(ms < 8000, `all of the hostile set and the fuzz in bounded time (${Math.round(ms)} ms)`)

// ---------------------------------------------------------------------------
H('4. Markdown, both ways')
const imp = (md: string) => parseNote(md, 'Note').blocks.map((b) => ({ type: b.type, html: b.html }))
const one = imp('$$\n\\frac{a}{b} &= c \\\\\n\\{d\\}\n$$')
ok(one.length === 1 && one[0].type === 'math' && one[0].html === '\\frac{a}{b} &amp;= c \\\\\n\\{d\\}',
  'a $$ fence imports as an equation, its TeX untouched by markdown escapes', one)
const line = imp('$$E = mc^2$$')
ok(line.length === 1 && line[0].type === 'math' && line[0].html === 'E = mc^2', 'a whole line of $$…$$ is an equation', line)
const open = imp('$$a\n= b$$')
ok(open.length === 1 && open[0].type === 'math' && open[0].html === 'a\n= b', 'content on the opening and closing lines is kept', open)
const never = imp('$$ never closes\n\nnext')
ok(never[0]?.type === 'p' && never.length === 2, 'a $$ that never closes is not maths', never)
const mid = imp('Text with $$x$$ in it')
ok(mid.length === 1 && mid[0].type === 'p' && mid[0].html === 'Text with $$x$$ in it', 'a $$…$$ inside a line stays in the line (display maths in text)', mid)
const inl = inlineHtml('So $a_1 * b_2$ and $\\{x\\}$, at $5 and *$10*.')
ok(inl === 'So $a_1 * b_2$ and $\\{x\\}$, at $5 and <em>$10</em>.',
  '$…$ is held away from emphasis and backslash escapes; a price is not', inl)
ok(inlineHtml('`$x$` in code') === '<code>$x$</code> in code', 'a formula inside a code span stays code')
ok(inlineHtml('$a < b$') === '$a &lt; b$', 'a formula is still escaped as text')
// A `$` IN AN ADDRESS IS THE ADDRESS: a formula held out of a link's
// destination left its placeholder (NULs) in the href
for (const [md, want, why] of [
  ['[see $a$](https://x.com/p?q=$b$c)', '<a href="https://x.com/p?q=$b$c">see $a$</a>', 'a link whose address has $…$ keeps its address'],
  ['[[Page $x$]]', '<a href="#w/Page%20%24x%24">Page $x$</a>', 'a wikilink to a page named with $…$ keeps its target'],
  ['<a href="https://x/$a$b">l</a>', '<a href="https://x/$a$b">l</a>', 'a raw link\'s href keeps its $…$'],
  ['<https://x.com/?$f=a&$t=1>', '<a href="https://x.com/?$f=a&amp;$t=1">https://x.com/?$f=a&amp;$t=1</a>', 'an autolink keeps its $…$'],
  ['$x<y$ and z>w', '$x&lt;y$ and z&gt;w', 'control: a `<` in a formula with a `>` later is still a formula, not a tag'],
] as const) {
  const got = inlineHtml(md)
  ok(got === want && !got.includes('\u0000'), why, got)
}
const mathSpec = SPEC.get('math')!
for (const src of ['\\frac{a}{b}', 'a &= b \\\\\n&< c', '\\{x\\} * y_1', 'typst: a/b']) {
  const html = escSource(src)
  const md = mathSpec.toMd!({ id: 'x', type: 'math', html }, htmlToMd(html), '', { titleOf: () => undefined, rowsOf: () => [], inline: htmlToMd })
  const back = imp(md.join('\n'))
  ok(back.length === 1 && back[0].type === 'math' && back[0].html === html, `round trip: ${JSON.stringify(src)}`, { md, back })
}
ok(htmlToMd('So $x^2$, at $5 and $10.') === 'So $x^2$, at $5 and $10.', 'inline maths and prices export as written')

H('4b. the registry')
const triggers = MD_SPECS.filter(([, type]) => type === 'math')
const fire = (text: string) => { for (const [re] of triggers) { const m = re.exec(text); if (m) return m } return null }
ok(!!fire('$$ ') && fire('$$ ')![1] === undefined, '`$$ ` on an empty line opens an empty equation')
ok(fire('$$E = mc^2$$')?.[1] === 'E = mc^2', 'a line that is all `$$…$$` becomes that equation')
ok(!fire('so $$x$$') && !fire('$$$$') && !fire('$$ $$'), 'not: text before it, nothing in it, only space in it')
const conv = { id: 'c', type: 'p', html: 'a <b>b</b> &lt; c' } as { id: string; type: string; html: string }
mathSpec.init!(conv)
ok(conv.html === 'a b &lt; c', 'a paragraph turned into an equation keeps its words as the source, without marks', conv)
mathSpec.init!(conv)
ok(conv.html === 'a b &lt; c', '…and converting again changes nothing')
const fam = insertFamilies().find((f) => f.id === 'code')
ok(!!fam && fam.items.map((i) => i.type).join() === 'code,math', 'the Code family now holds Code and Equation (inserts.ts reserved it)')

// ---------------------------------------------------------------------------
H('5. the deck')
const deckDoc = {
  format: 'bento/spaces', version: 1, docId: 'd', title: 'T', theme: {},
  pages: [{ id: 'p', title: 'Page', blocks: [
    { id: 'm1', type: 'math', html: '\\frac{a}{b} &lt; c' },
    { id: 'm2', type: 'math', html: '\\begin{aligned} a &amp;= b \\\\\n&amp;= c \\end{aligned}' },
    { id: 't1', type: 'p', html: 'Inline $x^2$ costs $5 and $10' },
  ] }],
}
const deck = pageToDeck(deckDoc as never, 'p', { docId: 'deck', now: '2026-01-01T00:00:00Z' })
const texts = deck.doc.slides.flatMap((s) => s.elements).filter((e) => e.type === 'text').map((e) => (e as { html: string }).html)
const f1 = texts.find((h) => h.startsWith('$$\\frac'))
ok(f1 === '$$\\frac{a}{b} &lt; c$$', 'an equation becomes $$…$$ in a text element, escaped', texts)
ok(texts.some((h) => h === '$$\\begin{aligned} a &amp;= b \\\\<br>&amp;= c \\end{aligned}$$'), 'a multi-line equation keeps its lines as <br>', texts)
ok(texts.some((h) => h.includes('Inline $x^2$ costs $5 and $10')), 'inline maths travels as the text it is')
ok(!deck.notes.some((n) => n.code === 'unknown-block'), 'nothing reported lost')
const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
const slidesDraw = (h: string) => resolveMathHtml(h, (s, d) => renderMath(decode(s).replace(/^typst:\s*/, ''), { display: d, lenient: true }))
ok(texts.filter((h) => h.startsWith('$$')).every((h) => slidesDraw(h).includes('<math')), 'slides\' own resolver renders every one of them')
ok(slidesDraw('costs $5 and $10') === 'costs $5 and $10', 'and leaves the prices alone there too')

// ---------------------------------------------------------------------------
H('6. an older build')
const fileDoc = {
  format: 'bento/spaces', version: 1, docId: 'old-build', title: 'T', home: 'p',
  pages: [{ id: 'p', title: 'P', blocks: [
    { id: 'm1', type: 'math', html: '\\frac{a}{b} &lt; c &amp; d' },
    { id: 't1', type: 'p', html: 'Inline $x^2$ here' },
  ] }],
}
const parsed = parseDoc(JSON.stringify(fileDoc))
ok(parsed.ok && JSON.stringify(parsed.doc.pages[0].blocks) === JSON.stringify(fileDoc.pages[0].blocks),
  'the loader keeps the equation and the inline token byte for byte')
// what a build without the type does: the registry has no `math`, so the
// renderer's default case draws the html as inline text and the exporter
// writes the text alone. Taken out of THIS registry, for real, then restored.
const registry = SPEC as Map<string, unknown>
const saved = registry.get('math')
registry.delete('math')
try {
  const html = fileDoc.pages[0].blocks[0].html
  ok(!/<[a-z!/]/i.test(html), 'the stored html has no markup: an older renderer shows it as text')
  ok(sourceOf(html) === '\\frac{a}{b} < c & d', '…and the text it shows is the TeX exactly as typed')
  ok(!SPEC.get('math') && htmlToMd(html) === '\\frac{a}{b} < c & d', 'an older Markdown export writes the source as a line of text')
  ok(htmlToMd(fileDoc.pages[0].blocks[1].html) === 'Inline $x^2$ here', 'an inline formula is its text in any build')
} finally {
  registry.set('math', saved)
}
ok(!!SPEC.get('math'), 'registry restored')

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
