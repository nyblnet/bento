#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/spaces: which block types survive Markdown BYTE FOR BYTE.
//
//   node scripts/test-spaces.mjs md-strict
//
// (Bundled, not run directly: the app's imports are extensionless. See the
// runner.)
//
// THE STRICT BAR, per block type. One fixture per type in the registry →
// about.ts toMarkdown → markdown.ts parseNote, and a type QUALIFIES only when
// both of these hold:
//   · the blocks that come back are the blocks that went in, as JSON — ids
//     aside, and `parent` compared by POSITION, since ids are fresh on import;
//   · exporting what came back reproduces the first export's text exactly.
//
// test-spaces-roundtrip.ts is the LOOSE bar — words, on the whole starter —
// and says in its own header that type-for-type is not its business. This rig
// is that business. The two do not overlap: a callout that came back as a
// quote passes the loose rig (every word is there) and fails this one.
//
// A TYPE THAT DOES NOT QUALIFY IS PINNED, with the reason Markdown cannot yet
// carry it. The pin is two-sided on purpose: a pinned type that starts to
// qualify FAILS this rig too. So teaching the importer a new shape (toggles
// as <details>, props as front matter …) is a deliberate edit here — the pin
// comes out in the same PR that earns it — never a silent improvement that
// nobody records, and never a silent regression hidden among known losses.
//
// A block type with no fixture fails as well: a type added to blocks.ts has to
// be put on one side of this line or the other.
import { toMarkdown } from '../spaces/src/about.ts'
import { parseNote, planImport, resolvePageLinks, resolveWikilinks } from '../spaces/src/markdown.ts'
import { linkEmbeds } from '../spaces/src/embed.ts'
import { Store } from '../spaces/src/store.ts'
import { SPECS, CALLOUT_TONES } from '../spaces/src/blocks.ts'
import { DEFAULT_FIELDS, propBlock } from '../spaces/src/fields.ts'
import { type Block, type Page, type SpacesDoc, defaultTheme, writeTable, linkCard, linkCardHtml } from '../spaces/src/model.ts'

let checks = 0
let failures = 0
function ok(cond: boolean, msg: string, detail?: string) {
  checks++
  if (cond) { console.log(`  ok    ${msg}`); return }
  failures++
  console.log(`  FAIL  ${msg}`)
  if (detail) console.log(detail.split('\n').map((l) => `          ${l}`).join('\n'))
}

let n = 0
const id = () => `f-${++n}`
/** A block in the EDITOR's shape: model.newBlock always writes `html: ''`. */
const b = (type: string, html = '', extra: Record<string, unknown> = {}): Block =>
  ({ id: id(), type, html, ...extra }) as Block

const PAGE = 'fixture-page'
const TITLE = 'Fixture'

function doc(pages: Page[]): SpacesDoc {
  return { format: 'bento/spaces', version: 1, docId: 'fixture', title: TITLE, theme: defaultTheme(), pages } as SpacesDoc
}

interface Fixture { blocks: Block[]; extraPages?: Page[] }

// ONE PER TYPE. Each is what the editor would produce, with every field the
// type actually carries set — a fixture that leaves a field out cannot notice
// it being dropped.
const FIX: Record<string, () => Fixture> = {
  p: () => ({ blocks: [b('p', 'Plain <strong>bold</strong> <em>em</em> <code>code</code> text with a <a href="https://x.y/z">link</a>.')] }),
  h1: () => ({ blocks: [b('p', 'lead'), b('h1', 'A heading')] }),
  h2: () => ({ blocks: [b('h2', 'A heading')] }),
  h3: () => ({ blocks: [b('h3', 'A heading')] }),
  bullet: () => { const a = b('bullet', 'one'); return { blocks: [a, b('bullet', 'nested', { parent: a.id }), b('bullet', 'two')] } },
  number: () => ({ blocks: [b('number', 'first'), b('number', 'second')] }),
  todo: () => ({ blocks: [b('todo', 'open', { done: false }), b('todo', 'done', { done: true })] }),
  toggle: () => { const t = b('toggle', 'Fold me', { open: false }); return { blocks: [t, b('p', 'inside the fold', { parent: t.id })] } },
  // a callout with its own two lines AND a child: the child is what proves the
  // alert body is parsed as blocks, not flattened into the callout's text
  callout: () => { const c = b('callout', 'Mind the gap<br>and the step', { tone: 'warning' }); return { blocks: [c, b('p', 'body line', { parent: c.id })] } },
  quote: () => ({ blocks: [b('quote', 'Said once.<br>Said twice.')] }),
  code: () => ({ blocks: [b('code', 'const a = 1\nif (a &lt; 2) {}', { lang: 'ts' })] }),
  // Mermaid source as the editor stores it: escaped lines joined by <br>, a
  // literal `<br>` inside a label escaped like any other text
  diagram: () => ({ blocks: [b('diagram', 'flowchart LR<br>  A[&quot;a &amp; b&lt;br&gt;c&quot;] --&gt; B{Ok?}<br><br>  %% a comment'.replace(/&quot;/g, '"'))] }),
  // two lines, a `\\` row break, `&` and `<` (escaped, as typed source is
  // stored), and a paragraph with inline maths and a price beside it
  math: () => ({ blocks: [
    b('math', '\\begin{aligned} a &amp;= b_1 * c_2 \\\\\n &amp;&lt; \\{d\\} \\end{aligned}'),
    b('p', 'So $a_1 * b_2$ and $$\\frac{x}{y}$$, at $5 and $10.'),
  ] }),
  divider: () => ({ blocks: [b('p', 'above'), b('divider'), b('p', 'below')] }),
  // a table of contents: the marker and GitHub-anchor links out, ONE live
  // block back (the links are the page's own headings, derived — never kept)
  toc: () => ({ blocks: [b('toc', 'Table of contents'), b('h1', 'First part'), b('p', 'x'), b('h2', 'A detail'), b('h1', 'First part')] }),
  // alt, src, caption — `![alt](src "title")` — and the size as a Pandoc
  // attribute list, `{width=80% w=640 h=300}`
  image: () => ({ blocks: [b('image', '', { src: 'asset:abc', alt: 'A diagram', caption: 'Drawn, not "photographed"', width: 80, w: 640, h: 300 })] }),
  media: () => ({ blocks: [b('media', '', { kind: 'audio', src: 'asset:tone', alt: 'A tone', controls: true })] }),
  link: () => ({ blocks: [b('link', '<a href="https://bento.page">Bento</a> — desc', { url: 'https://bento.page', title: 'Bento', desc: 'desc', site: 'bento.page', icon: '🍱', image: 'asset:thumb' })] }),
  pagelink: () => ({ blocks: [b('pagelink', '', { page: 'other' })], extraPages: [{ id: 'other', title: 'Other page', blocks: [b('p', 'x')] }] }),
  // `![[Other page]]` — Obsidian's transclusion, which GitHub shows as text
  embed: () => ({ blocks: [b('embed', '<a href="#p/other">Other page</a>', { page: 'other' })], extraPages: [{ id: 'other', title: 'Other page', blocks: [b('p', 'x')] }] }),
  prop: () => ({ blocks: [propBlock(DEFAULT_FIELDS[0], 'doing', id())] }),
  table: () => {
    const t = b('table', '')
    writeTable(t, { rows: [['A', 'B'], ['1', '<strong>2</strong>']], cols: [1, 1], colAlign: ['', 'right'], header: true })
    return { blocks: [t] }
  },
  view: () => ({
    blocks: [b('view', 'Open <em>issues</em>', { layout: 'board', groupBy: 'status', filter: { is: { status: ['todo', 'doing'] } }, sort: { key: 'status', dir: 'desc' } })],
    extraPages: [{ id: 'iss1', title: 'Fix it', parent: PAGE, blocks: [propBlock(DEFAULT_FIELDS[0], 'todo', id()), b('p', 'body')] }],
  }),
  canvas: () => {
    const c = b('canvas', 'Roadmap', { ratio: 1 })
    const three = b('bullet', 'card three, a list', { parent: c.id, x: 12.5, y: 0 })
    return { blocks: [c, b('p', 'card one', { parent: c.id, x: 40, y: 60 }), b('p', 'card two', { parent: c.id, x: 300, y: 120 }),
      three, b('bullet', 'its own child', { parent: three.id }), b('p', 'card four, placed by slot', { parent: c.id }), b('p', 'after the canvas')] }
  },
  chart: () => ({ blocks: [b('chart', 'Burndown — Sprint 12 (1–14 Sept)', { kind: 'burndown', period: 'pd-1' })] }),
  // a layout of two UNEQUAL columns — the width rides as Pandoc's
  // `{.column width="60%"}` — holding a heading, a nested list and a callout,
  // with a paragraph after it that must come back OUTSIDE the layout
  columns: () => {
    const l = b('columns')
    const c1 = b('column', '', { parent: l.id, weight: 0.6 })
    const c2 = b('column', '', { parent: l.id, weight: 0.4 })
    const one = b('bullet', 'one', { parent: c1.id })
    const call = b('callout', 'Careful', { parent: c2.id, tone: 'warning' })
    return { blocks: [b('p', 'before'), l, c1, b('h3', 'Left', { parent: c1.id }), one, b('bullet', 'nested', { parent: one.id }),
      c2, b('p', 'Right <strong>side</strong>', { parent: c2.id }), call, b('p', 'in the callout', { parent: call.id }), b('p', 'after the layout')] }
  },
  // three EVEN columns write no width at all, and one of them is empty
  column: () => {
    const l = b('columns')
    const c1 = b('column', '', { parent: l.id }), c2 = b('column', '', { parent: l.id }), c3 = b('column', '', { parent: l.id })
    return { blocks: [l, c1, b('todo', 'a task', { parent: c1.id, done: false }), c2, c3, b('code', 'x = 1', { parent: c3.id, lang: 'py' })] }
  },
}

// THE PINS — the types Markdown cannot yet carry, each with why. The reason is
// the design brief's own row, so a reader of a failure knows what closing it
// would take. Removing a pin is the deliberate edit this rig asks for.
const PINNED: Record<string, string> = {
  chart: 'exports as the sentence the block carries (`**Burndown — Sprint 12**`) and comes back a paragraph: Markdown has no chart, and the record it draws (doc.trail, doc.periods) is document-level, not in the page',
  prop: 'exports as `**Status:** In progress` and comes back a paragraph; the natural form is front matter (`status: doing`), and value id vs label needs the schema',
}

// ---- the measurement --------------------------------------------------------

/** ids out, `parent` as the parent's position — ids are minted fresh on import */
function strip(blocks: Block[]): unknown[] {
  const pos = new Map(blocks.map((x, i) => [x.id, i]))
  return blocks.map((x) => {
    const { id: _id, parent, ...rest } = x as Record<string, unknown> & { id: string; parent?: string }
    return parent === undefined ? rest : { ...rest, parent: `#${pos.get(parent) ?? parent}` }
  })
}
/** a block carrying one review thread — what makes an id worth exporting */
const on2 = (x: Block): Block => Object.assign(x, { comments: [{ id: 'c', author: 'A', at: '2026-09-26T00:00:00Z', text: 't' }] })
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) =>
  x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]]))
    : x)

/** The fixture page's own section of an export: its body, without the `# Fixture` title. */
function section(md: string, others: Page[]): string {
  let s = md.slice(md.indexOf(`# ${TITLE}\n`))
  for (const p of others) {
    const at = s.search(new RegExp(`\\n#+ ${p.title}\\n`))
    if (at >= 0) s = s.slice(0, at + 1)
  }
  return s.replace(new RegExp(`^# ${TITLE}\\n\\n?`), '')
}

interface Trip { md: string; md2: string; inJson: string; outJson: string; back: Block[] }

function trip(fx: Fixture): Trip {
  const extra = fx.extraPages ?? []
  const exportOf = (blocks: Block[]) =>
    section(toMarkdown(new Store(doc([{ id: PAGE, title: TITLE, blocks }, ...extra]) as never) as never), extra)
  const md = exportOf(fx.blocks)
  const back = parseNote(md, TITLE).blocks
  // `[[Title]]` page links resolve once every page exists — planImport's job,
  // done here against the fixture's own pages by title
  const byTitle = new Map([{ id: PAGE, title: TITLE }, ...extra].map((p) => [p.title.toLowerCase(), p.id]))
  resolvePageLinks(back, (target) => byTitle.get(target.toLowerCase()))
  // …and the wikilinks in every block's html, then the embeds read their page
  // back off it: planImport's two steps, in its order (markdown.ts)
  for (const blk of back) if (blk.html) blk.html = resolveWikilinks(blk.html, (target) => byTitle.get(target.toLowerCase())).html
  linkEmbeds([{ id: PAGE, title: TITLE, blocks: back } as Page])
  return { md, md2: exportOf(back), inJson: canon(strip(fx.blocks)), outJson: canon(strip(back)), back }
}

const qualifies = (t: Trip): boolean => t.inJson === t.outJson && t.md === t.md2
const why = (t: Trip): string => [
  'markdown:', ...t.md.trimEnd().split('\n').map((l) => `  | ${l}`),
  ...(t.inJson !== t.outJson ? [`json in : ${t.inJson}`, `json out: ${t.outJson}`] : []),
  ...(t.md !== t.md2 ? ['re-exported:', ...t.md2.trimEnd().split('\n').map((l) => `  | ${l}`)] : []),
].join('\n')

// ---- per type ---------------------------------------------------------------

console.log('\nevery registered block type, exported and read back')
const types = SPECS.map((s) => s.type)
let exact = 0
for (const type of types) {
  const fx = FIX[type]
  if (!fx) { ok(false, `${type}: has a fixture (a new block type must be put on one side of the pin line)`); continue }
  const t = trip(fx())
  const q = qualifies(t)
  if (q) exact++
  const pin = PINNED[type]
  if (pin) {
    ok(!q, `${type}: pinned as lossy — ${pin}`,
      q ? 'it now round-trips byte for byte. Remove its pin from PINNED: that is the deliberate edit this rig exists to force.' : undefined)
  } else {
    ok(q, `${type}: byte-identical (JSON minus ids, and the re-exported text)`, q ? undefined : why(t))
  }
}
for (const type of Object.keys(PINNED)) {
  ok(types.includes(type), `pin "${type}" names a registered block type`)
}
for (const type of Object.keys(FIX)) {
  ok(types.includes(type), `fixture "${type}" names a registered block type`)
}
const expected = types.length - Object.keys(PINNED).length
ok(exact === expected, `${exact} of ${types.length} block types are byte-identical (expected ${expected}; ${Object.keys(PINNED).length} pinned)`)

// ---- a space with none of the lossless-family shapes -------------------------
// Every family below (toggles, sized images, cards, media, page links, views,
// canvases, block ids) changes how ITS OWN block exports. A space that has none
// of them must export exactly as it did before any family existed — byte for
// byte, marks and all — so a README someone keeps in git does not churn
// because the exporter learned a shape the document never used. The expected
// text was captured from the exporter BEFORE the first family landed.

console.log('\na space without any family shape exports byte-identically to before')
{
  const t = b('table', '')
  writeTable(t, { rows: [['A', 'B'], ['1', '<strong>2</strong>']], cols: [1, 1], colAlign: ['', 'right'], header: true })
  const blocks = [
    { id: 'g1', type: 'p', html: 'Plain <strong>bold</strong> <em>em</em> <u>u</u> <s>s</s> <sub>2</sub> <sup>3</sup> <code>c</code> <mark>hi</mark> <a href="https://x.y/z">link</a> and a <a href="#p/pg2">page link</a>.' },
    { id: 'g2', type: 'h1', html: 'One' }, { id: 'g3', type: 'h2', html: 'Two' }, { id: 'g4', type: 'h3', html: 'Three' },
    { id: 'g5', type: 'bullet', html: 'a' }, { id: 'g6', type: 'bullet', html: 'b', parent: 'g5' },
    { id: 'g7', type: 'number', html: 'n' }, { id: 'g8', type: 'todo', html: 't', done: true },
    t,
    { id: 'g10', type: 'callout', html: 'Careful', tone: 'warning' }, { id: 'g11', type: 'p', html: 'inside', parent: 'g10' },
    { id: 'g12', type: 'quote', html: 'q<br>r' },
    { id: 'g13', type: 'code', html: 'x &lt; 1', lang: 'js' },
    { id: 'g14', type: 'divider', html: '' },
    { id: 'g15', type: 'image', html: '', src: 'asset:k', alt: 'alt', caption: 'cap' },
    { id: 'g16', type: 'p', html: '<span class="sp-fg-red">red</span> <mark class="sp-bg-blue">band</mark> Last {not an attribute} [bracket] ==text== line' },
  ] as Block[]
  const d = { ...doc([{ id: 'pg', title: 'Plain', blocks }, { id: 'pg2', title: 'Second', parent: 'pg', blocks: [b('p', 'child page')] }]), docId: 'g', title: 'G' }
  const got = toMarkdown(new Store(d as never) as never)
  const want = "# Plain\n\nPlain **bold** *em* <u>u</u> ~~s~~ <sub>2</sub> <sup>3</sup> `c` ==hi== [link](https://x.y/z) and a [page link](#p/pg2).\n\n# One\n\n## Two\n\n### Three\n\n- a\n\n  - b\n\n1. n\n\n- [x] t\n\n| A | B |\n| --- | ---: |\n| 1 | **2** |\n\n> [!WARNING]\n> Careful\n>\n> inside\n\n> q\n> r\n\n```js\nx < 1\n```\n\n---\n\n![alt](asset:k \"cap\")\n\n<span class=\"sp-fg-red\">red</span> <mark class=\"sp-bg-blue\">band</mark> Last {not an attribute} [bracket] ==text== line\n\n## Second\n\nchild page\n"
  ok(got === want, 'export of a plain space is byte-identical to the pre-family exporter',
    got === want ? undefined : `want:\n${want}\ngot:\n${got}`)
}

// ---- the shapes one fixture per type does not reach -------------------------

console.log('\ncallouts: every tone, and a body that is more than one paragraph')
for (const { tone } of CALLOUT_TONES) {
  const c = b('callout', `A ${tone}`, { tone })
  const t = trip({ blocks: [c, b('p', 'first child', { parent: c.id }), b('p', 'after the box')] })
  ok(qualifies(t), `tone "${tone}" ⇄ > [!${tone.toUpperCase()}]`, qualifies(t) ? undefined : why(t))
}
{
  const c = b('callout', '', { tone: 'note' })
  const li = b('bullet', 'a point', { parent: c.id })
  const t = trip({ blocks: [c, b('p', 'one', { parent: c.id }), li, b('bullet', 'under it', { parent: li.id }), b('p', 'outside')] })
  ok(qualifies(t), 'an EMPTY callout whose body is a paragraph and a nested list', qualifies(t) ? undefined : why(t))
}
{
  const outer = b('callout', 'Outer', { tone: 'important' })
  const inner = b('callout', 'Inner', { tone: 'caution', parent: outer.id })
  const t = trip({ blocks: [outer, inner, b('p', 'deep', { parent: inner.id })] })
  ok(qualifies(t), 'a callout nested in a callout (> > [!CAUTION])', qualifies(t) ? undefined : why(t))
}
{
  const t = trip({ blocks: [b('callout', 'first', { tone: 'tip' }), b('callout', 'second', { tone: 'tip' })] })
  ok(qualifies(t), 'two adjacent callouts stay two', qualifies(t) ? undefined : why(t))
}

console.log('\nquotes and images at their edges')
{
  const t = trip({ blocks: [b('quote', 'stanza one<br><br>stanza two'), b('quote', 'a second quote')] })
  ok(qualifies(t), 'a quote holding a blank line, then a separate quote', qualifies(t) ? undefined : why(t))
}
{
  const t = trip({ blocks: [b('image', '', { src: 'asset:x', caption: 'a back\\slash' })] })
  ok(qualifies(t), 'a caption with a backslash and no alt', qualifies(t) ? undefined : why(t))
}
{
  const t = trip({ blocks: [b('image', '', { src: 'asset:x', alt: 'no caption' })] })
  ok(qualifies(t) && !t.md.includes('"'), 'an image without a caption exports no title', qualifies(t) ? undefined : why(t))
}
console.log('\nimage sizes: {width=N% w= h=}')
{
  const t = trip({ blocks: [b('image', '', { src: 'asset:abc', width: 62.5 }), b('image', '', { src: 'asset:d', alt: 'only px', w: 12, h: 34 })] })
  ok(qualifies(t) && t.md.includes('{width=62.5%}') && t.md.includes('{w=12 h=34}'),
    'a fractional width alone, and pixels alone, each round-trip', qualifies(t) ? undefined : why(t))
}
{
  const t = trip({ blocks: [b('image', '', { src: 'asset:x', width: 'wide', w: 'x', h: 3 } as never)] })
  ok(!/\{/.test(t.md), 'a size field holding a non-number is not written', t.md)
}
{
  const got = only('- ![a](asset:k){width=40%}\n')
  ok(got[0]?.type === 'image' && got[0].width === 40, 'a sized image as a list item keeps its size', JSON.stringify(got))
}
{
  const got = only('![a](pic.png){width=30% w=100}\n![b](pic.png){width=5%}\n![c](pic.png){width=300px height=200}\n')
  ok(got.length === 3 && got[0].width === 30 && got[0].w === undefined && got[1].width === undefined && got[2].width === undefined && got[2].w === undefined,
    'Pandoc-flavoured sizes outside the model (one of w/h, under 10%, px widths) are ignored, the image kept', JSON.stringify(got))
}
{
  const hostile = [
    '![x](a.png){width="><script>alert(1)</script>"}',
    '![x](a.png){width=100% onerror=alert(1) style="background:url(//t.invalid)"}',
    '![x](a.png){width=javascript:alert(1)}',
    '![x](a.png){width=50% w=1e9 h=-1}',
    '![x](a.png){width=50%" onload="alert(1)}',
  ]
  for (const line of hostile) {
    const got = only(`${line}\n`)
    const all = JSON.stringify(got)
    const img = got.find((x) => x.type === 'image')
    const keys = img ? Object.keys(img).filter((k) => !['id', 'type', 'html', 'src', 'alt', 'width'].includes(k)) : []
    ok(!/onerror|onload|style|javascript/i.test(Object.keys(img ?? {}).join(' ')) && keys.length === 0 &&
      (img?.width === undefined || img.width === 100 || img.width === 50) && !/<script/i.test(img?.alt ?? ''),
    `HOSTILE size: ${line} — no key but a validated width reaches the block`, all)
  }
}

console.log('\nlink cards: [title](url) — desc <!-- bento:card … -->')
{
  const card = (f: Record<string, unknown>) => {
    const x = b('link', '', f)
    x.html = linkCardHtml(linkCard(x))
    return x
  }
  const t = trip({ blocks: [
    card({ url: 'https://x.y/a b(c)', title: 'Tricky [title] with \\ and -- dashes', desc: 'says "hi" --> <b>not a tag</b>', site: 'x--y "site" >' }),
    card({ title: 'No url here', desc: 'still a card' }),
    card({ url: 'https://only.url/' }),
    card({ url: 'mailto:a@b.c', title: 'Mail', image: 'data:image/png;base64,iVBORw0KGgo=' }),
  ] })
  ok(qualifies(t), 'brackets, backslashes, dashes, quotes and a --> in the fields; a card with no url; an untitled one; a small data: thumbnail',
    qualifies(t) ? undefined : why(t))
  ok(t.md.split('\n').filter((l) => l.includes('<!-- bento:card')).every((l) => {
    const c = l.slice(l.lastIndexOf('<!-- bento:card') + 4)
    return c.indexOf('--') === c.length - 3 && !/[<>]/.test(c.slice(0, -1))
  }), 'no field can close or nest the marker comment: its only `--` is the closing one', t.md)
}
{
  // THE PINNED LOSS: a large data: thumbnail is left out of the export
  const big = `data:image/png;base64,${'A'.repeat(4000)}`
  const x = b('link', '', { url: 'https://big.img/', title: 'Big', image: big })
  x.html = linkCardHtml(linkCard(x))
  const t = trip({ blocks: [x] })
  ok(!t.md.includes('AAAA') && t.back[0]?.type === 'link' && t.back[0].image === undefined,
    'pinned: a data: thumbnail over CARD_IMAGE_MD_BUDGET does not leave (the card does, without it)', t.md)
}
{
  const got = only('[Docs](https://example.com) — the manual\n\n[Just a link](https://example.com)\n')
  ok(got.length === 2 && got.every((x) => x.type === 'p'), 'an UNMARKED lone link stays a paragraph', JSON.stringify(got))
}
{
  const hostile: Array<[string, (x: Block[]) => boolean]> = [
    ['[Click](javascript:alert(1)) <!-- bento:card -->', (x) => x[0]?.type === 'link' && x[0].url === undefined && !/javascript/i.test(x[0].html ?? '')],
    ['[Click]( JAVASCRIPT:alert(1)) <!-- bento:card -->', (x) => x[0]?.url === undefined && x[0]?.title === 'Click' && !/javascript/i.test(JSON.stringify(x))],
    ['[x](https://ok.example) <!-- bento:card image="https://tracker.invalid/p.png" -->', (x) => x[0]?.type === 'link' && x[0].image === undefined],
    ['[x](https://ok.example) <!-- bento:card image="data:image/svg+xml;base64,PHN2Zz4=" -->', (x) => x[0]?.image === undefined],
    ['[x](https://ok.example) <!-- bento:card image="javascript:alert(1)" onload="alert(1)" -->', (x) => x[0]?.image === undefined && !('onload' in (x[0] ?? {}))],
    ['[x](https://ok.example) <!-- bento:card site="a" --> <script>alert(1)</script> <!-- bento:card -->', (x) => !/<script/i.test(JSON.stringify(x))],
    ['[x](https://ok.example) <!-- bento:card site="<img src=x onerror=alert(1)>" -->', (x) => !/<img/i.test(JSON.stringify(x))],
    ['[x](https://ok.example) <!-- bento:card site="&lt;img src=x onerror=alert(1)&gt;" -->', (x) => x[0]?.type === 'link' && x[0].site === '<img src=x onerror=alert(1)>' && !/<img/i.test(x[0].html ?? '')],
    ['[x](https://ok.example) <!-- bento:other site="evil" -->', (x) => x[0]?.type === 'p'],
  ]
  for (const [line, fine] of hostile) {
    const got = only(`${line}\n`)
    ok(fine(got), `HOSTILE card: ${line}`, JSON.stringify(got))
  }
}

console.log('\nmedia: <video>/<audio> with a link inside')
{
  const t = trip({ blocks: [
    b('media', '', { kind: 'video', src: 'https://v.example/a%20b.mp4?x=1&y=2', alt: 'The <demo> & more', caption: 'A <strong>caption</strong>', poster: 'asset:still',
      controls: false, loop: true, muted: true, autoplay: true, width: 75, w: 1280, h: 720 }),
    b('media', '', { kind: 'audio', src: 'data:audio/mpeg;base64,SUQz', controls: true }),
  ] })
  ok(qualifies(t), 'a video carrying every field (controls off, loop, muted, autoplay, poster, sizes, caption) and an embedded audio clip',
    qualifies(t) ? undefined : why(t))
  ok(!/\sautoplay[\s>=]/.test(t.md) && t.md.includes('data-autoplay'),
    'autoplay is recorded as data-autoplay, so no other renderer plays the clip on the author\'s behalf', t.md)
  ok(/<a href="[^"]+">The &lt;demo&gt; &amp; more<\/a><\/video>/.test(t.md),
    'the element holds a link to the clip: a renderer that strips <video> still shows the old export', t.md)
}
{
  const got = only('<video controls width="640" height="360">\n  <source src="https://example.com/demo.mp4" type="video/mp4">\n  Your browser does not play video.\n</video>\n\nAfter.\n')
  ok(got.length === 2 && got[0].type === 'media' && got[0].src === 'https://example.com/demo.mp4' && got[0].controls === true &&
    got[0].w === 640 && got[1].html === 'After.', 'README: a multi-line <video> with a <source> child', JSON.stringify(got))
}
{
  const got = only('<audio src="https://example.com/a.mp3" autoplay></audio>\n')
  ok(got[0]?.type === 'media' && got[0].kind === 'audio' && got[0].autoplay === true && got[0].controls === false,
    'a real autoplay is recorded (and mediaPlayback never obeys it)', JSON.stringify(got))
}
{
  const hostile: Array<[string, (x: Block[]) => boolean]> = [
    ['<video src="javascript:alert(1)" controls><a href="javascript:alert(1)">x</a></video>', (x) => x[0]?.type === 'p' && x[0].src === undefined && /<code>javascript:alert\(1\)<\/code>/.test(x[0].html ?? '')],
    ['<video src=" JAVASCRIPT:alert(1)"></video>', (x) => x[0]?.type === 'p'],
    ['<audio src="file:///etc/passwd"></audio>', (x) => x[0]?.type === 'p'],
    ['<video src="clip.mp4"></video>', (x) => x[0]?.type === 'p' && (x[0].html ?? '').includes('<code>clip.mp4</code>')],
    ['<video src="https://ok.example/a.mp4" onerror="alert(1)" onloadstart=alert(2) style="x:url(//t.invalid)" poster="javascript:alert(3)"></video>',
      (x) => x[0]?.type === 'media' && x[0].poster === undefined && !/alert|onerror|style/i.test(JSON.stringify(x))],
    ['<video src="https://ok.example/a.mp4" poster="data:image/svg+xml;base64,PHN2Zz4="></video>', (x) => x[0]?.type === 'media' && x[0].poster === undefined],
    ['<video src="https://ok.example/a.mp4" data-caption="&lt;img src=x onerror=alert(1)&gt;"></video>',
      (x) => x[0]?.type === 'media' && x[0].caption === '<img src=x onerror=alert(1)>'],
    ['<video src="https://ok.example/a.mp4"><script>alert(1)</script></video>', (x) => x[0]?.type === 'media' && !/script/i.test(JSON.stringify(x))],
    ['<video src="https://ok.example/a.mp4">', (x) => x.every((y) => y.type === 'p') && !/<video/i.test(JSON.stringify(x))],
  ]
  for (const [line, fine] of hostile) {
    const got = only(`${line}\n`)
    ok(fine(got), `HOSTILE media: ${line}`, JSON.stringify(got))
  }
}

console.log('\ninline marks: every mark the model has, exported and read back')
{
  const MARKS: Array<[string, string]> = [
    ['strong', 'a <strong>bold</strong> word'],
    ['em', 'an <em>emphasised</em> word'],
    ['u', 'an <u>underlined</u> word'],
    ['s', 'a <s>struck</s> word'],
    ['sub', 'H<sub>2</sub>O'],
    ['sup', 'x<sup>2</sup>'],
    ['code', 'some <code>code</code> here'],
    ['a', 'a <a href="https://x.y/?a=1&amp;b=2">link</a> here'],
    ['mark (plain highlight, ==x==)', 'a <mark>highlighted</mark> word'],
    ['span (ink colour)', 'a <span class="sp-fg-red">red</span> word'],
    ['mark (band colour)', 'a <mark class="sp-bg-yellow">banded</mark> word'],
    ['nested marks', '<a href="https://x.y"><mark><span class="sp-fg-blue"><strong><em>all</em></strong></span></mark></a> of them'],
  ]
  for (const [name, html] of MARKS) {
    const t = trip({ blocks: [b('p', html)] })
    ok(qualifies(t), `${name}: byte-identical`, qualifies(t) ? undefined : why(t))
  }
  const hi = trip({ blocks: [b('p', 'a <mark>highlighted</mark> word')] })
  ok(hi.md.trim() === 'a ==highlighted== word', 'a plain highlight is written ==x==, Obsidian\'s spelling', hi.md)
}
{
  const got = only('[ink]{color=red} [band]{bg=yellow} [both]{color=blue bg=green}\n')
  ok(got[0]?.html === '<span class="sp-fg-red">ink</span> <mark class="sp-bg-yellow">band</mark> <mark class="sp-bg-green"><span class="sp-fg-blue">both</span></mark>',
    'Pandoc spans with palette colours read as the palette marks', JSON.stringify(got))
}
{
  const cases = [
    '[x]{color=coral}',
    '[x]{color="red;background:url(//t.invalid)"}',
    '[x]{bg=red onclick=alert(1)}',
    '[x]{color=red .evil}',
    '[x]{#id color=red}',
    '[x]{color=sp-fg-red}',
    '[x]{color=__proto__}',
    '[x]{color=toString}',
  ]
  for (const src of cases) {
    const got = only(`${src}\n`)
    ok(got.length === 1 && !/class=|<span|<mark/.test(got[0].html ?? ''),
      `HOSTILE colour: ${src} stays text, and no class is minted`, JSON.stringify(got))
  }
}

console.log('\npage links, views and canvases')
{
  const others: Page[] = [{ id: 'o1', title: 'Other page', blocks: [b('p', 'x')] }, { id: 'o2', title: 'Odd [title] | here', blocks: [b('p', 'y')] }]
  const t = trip({ blocks: [b('pagelink', '', { page: 'o1' }), b('pagelink', '', { page: 'o2' }), b('pagelink', '', { page: 'gone' })], extraPages: others })
  ok(t.back[0]?.type === 'pagelink' && t.back[0].page === 'o1' && t.md.startsWith('[[Other page]]\n'),
    'a page link is `[[Title]]` alone on its line, and resolves to the page', why(t))
  ok(t.back[1]?.type === 'p' && t.back[2]?.type === 'p' && t.md.includes('→ [[?]]'),
    'pinned: a title a wikilink cannot spell, and a missing page, keep the old `→ [[…]]` paragraph', why(t))
}
{
  const plan = planImport([{ path: 'v/A.md', text: '[[B]]\n\n[[Home]]\n\n[[Missing]]\n' }, { path: 'v/B.md', text: 'bee\n' }],
    { rootTitle: 'R', resolveExisting: (k) => (k === 'home' ? 'existing-home' : undefined) })
  const a = plan.pages.find((p) => p.title === 'A')!
  const bId = plan.pages.find((p) => p.title === 'B')!.id
  ok(a.blocks[0].type === 'pagelink' && a.blocks[0].page === bId && a.blocks[1].page === 'existing-home' &&
    a.blocks[2].type === 'p' && plan.stats.linked === 2 && plan.stats.dangling === 1,
  'planImport resolves a lone [[link]] to a page in the import, then to one the space already has, and counts a miss', JSON.stringify(a.blocks))
}
{
  const got = only('[[Nowhere]]\n\n[[A|alias]]\n\nSee [[B]] inline.\n')
  resolvePageLinks(got, () => undefined)
  ok(got.map((x) => x.type).join(' ') === 'p p p' && got[0].html === '[[Nowhere]]',
    'an unresolved lone link, an aliased one and an inline one are all paragraphs', JSON.stringify(got))
}
{
  const view = (body: string) => only('```bento-view\n' + body + '\n```\n')[0]
  const hostile: Array<[string, (x: Block) => boolean]> = [
    ['{"name":"x","id":"evil","type":"p","parent":"p1","html":"<img src=x onerror=alert(1)>","comments":[{"text":"x"}]}',
      (x) => x.type === 'view' && x.id !== 'evil' && x.parent === undefined && x.html === 'x' && x.comments === undefined],
    ['{"name":"<img src=x onerror=alert(1)>"}', (x) => x.type === 'view' && !/<img/i.test(x.html ?? '')],
    ['{"__proto__":{"polluted":1},"constructor":{"x":1},"layout":"list"}',
      (x) => x.type === 'view' && x.layout === 'list' && ({} as Record<string, unknown>).polluted === undefined && !Object.hasOwn(x, 'constructor')],
    ['not json at all', (x) => x.type === 'code' && x.lang === 'bento-view'],
    ['{"a":1}\n{"b":2}', (x) => x.type === 'code'],
    ['[1,2,3]', (x) => x.type === 'code'],
    ['{"name":"x","layout":"toString"}', (x) => x.type === 'view' && x.layout === 'toString'],
  ]
  for (const [body, fine] of hostile) {
    const got = view(body)
    ok(!!got && fine(got), `HOSTILE view fence: ${body.slice(0, 70)}`, JSON.stringify(got))
  }
  const cv = only('```bento-canvas\n{"name":"C","cards":[[1,2],"x",[1e999,3],[4,5,6]]}\n```\n\na\n\nb\n\nc\n\nd\n\ne\n')
  ok(cv[0].type === 'canvas' && cv.slice(1, 5).every((x) => x.parent === cv[0].id) && cv[5].parent === undefined &&
    cv[1].x === 1 && cv[2].x === undefined && cv[3].x === undefined && cv[4].x === undefined,
  'HOSTILE canvas positions: only [finite, finite] pairs place a card; the count still claims its cards', JSON.stringify(cv))
}

console.log('\nblock ids: {#id} on the blocks something points at')
{
  // A thread on every type that can carry an id; the export writes `{#id}` for
  // exactly those, and the import gives each block back its own id.
  const thread = [{ id: 'c1', author: 'A', at: '2026-09-26T00:00:00Z', text: 'look' }]
  const on = (x: Block): Block => Object.assign(x, { comments: thread })
  const li = on(b('bullet', 'a point'))
  const tg = on(b('toggle', 'fold', { open: true }))
  const cv = on(b('canvas', 'Map'))
  const blocks: Block[] = [
    on(b('h2', 'A heading')), on(b('p', 'two<br>lines')), li, on(b('bullet', 'its child', { parent: li.id })),
    on(b('todo', 'do it', { done: false })), on(b('callout', 'boxed', { tone: 'note' })), on(b('callout', '', { tone: 'tip' })),
    on(b('quote', 'said<br>twice')), on(b('code', 'x = 1', { lang: 'py' })), tg, on(b('p', 'folded', { parent: tg.id })),
    on(b('image', '', { src: 'asset:i', width: 50 })), on(b('media', '', { kind: 'audio', src: 'asset:a' })),
    on(b('link', '<a href="https://x.y">X</a>', { url: 'https://x.y', title: 'X' })),
    on(b('pagelink', '', { page: 'o1' })), on(b('view', 'Issues', { layout: 'list' })),
    cv, on(b('p', 'a card', { parent: cv.id, x: 5, y: 5 })),
    b('p', 'no thread, no id'),
  ]
  const t = trip({ blocks, extraPages: [{ id: 'o1', title: 'Other', blocks: [b('p', 'x')] }] })
  const want = blocks.map((x) => x.id)
  const got = t.back.map((x) => x.id)
  ok(t.back.length === blocks.length && want.slice(0, -1).every((id, k) => got[k] === id) && got.at(-1) !== want.at(-1),
    'every anchored block comes back with ITS id, and an unanchored one does not export one', `want ${want.join(' ')}\ngot  ${got.join(' ')}\n${t.md}`)
  ok(t.back[3].parent === li.id && t.back[10].parent === tg.id && t.back[17].parent === cv.id,
    '…and children point at the renamed parents (list, fold, canvas)', JSON.stringify(t.back.map((x) => [x.id, x.parent])))
  // THE THREADS THEMSELVES DO NOT TRAVEL: Markdown has no comments, so the
  // second export has nothing anchored and writes no ids. What the trip keeps
  // is the id, which is what a thread (or a later re-import) re-attaches by.
  ok(t.md2 === t.md.replace(/ \{#[^}]+\}/g, ''), '…and the second export is the first without the ids (the threads stayed home)', why(t))
  ok(!/\{#/.test(t.md.split('\n').filter((l) => l.includes('no thread')).join('')), 'a block nothing points at carries no id')
}
{
  const target = b('p', 'linked to')
  const t = trip({ blocks: [b('p', `see <a href="#p/${PAGE}/${target.id}">there</a>`), target] })
  // OBSIDIAN'S SPELLING since block references (src/blockrefs.ts): the link is
  // `[[Page#^id|words]]` and its target carries ` ^id` — which Obsidian
  // resolves, and which the importer reads back to the SAME id, as `{#id}` did.
  ok(t.md.includes(`linked to ^${target.id}`) && t.md.includes(`[[${TITLE}#^${target.id}|there]]`) && t.back[1].id === target.id,
    'a #p/<page>/<block> link makes its target carry ^id, and the id comes back', t.md)
  // the LINK resolves where every wikilink does — planImport, once pages exist
  const plan = planImport([{ path: `${TITLE}.md`, text: `# ${TITLE}\n\n${t.md}` }], { rootTitle: 'R' })
  const page = plan.pages.find((p) => p.title === TITLE)!
  ok(page.blocks[0].html === `see <a href="#p/${page.id}/${target.id}">there</a>` && page.blocks[1].id === target.id,
    '…and the link comes back as a link to that block', JSON.stringify(page.blocks))
}
{
  const t = trip({ blocks: [on2(b('table', '')), on2(b('divider'))] })
  ok(!/\{#/.test(t.md), 'pinned: a table and a divider never carry {#id} (a row or a rule would break)', t.md)
}
{
  const got = only('one {#dup-1}\n\ntwo {#dup-1}\n')
  ok(got[0].id === 'dup-1' && got[1].id !== 'dup-1' && got[1].html === 'two',
    'a duplicated block (same {#id} twice in a note) keeps its words; only the first keeps the id', JSON.stringify(got))
}
{
  const plan = planImport([{ path: 'n/A.md', text: 'alpha {#b-shared}\n\n- item {#b-mine}\n  - child\n' }, { path: 'n/B.md', text: 'beta {#b-shared}\n' }],
    { rootTitle: 'R', idTaken: (id) => id === 'b-mine' })
  const a = plan.pages.find((p) => p.title === 'A')!.blocks
  const bb = plan.pages.find((p) => p.title === 'B')!.blocks
  ok(a[0].id === 'b-shared' && bb[0].id !== 'b-shared', 'across notes: the first note keeps a shared id, the second is renamed', JSON.stringify([a, bb]))
  ok(a[1].id !== 'b-mine' && a[2].parent === a[1].id, 'an id the space already uses is renamed, and its children follow it', JSON.stringify(a))
}
{
  for (const src of ['x {#__proto__}', 'x {#constructor}', 'x {#"><script>alert(1)</script>}', 'x {#1abc}', 'x {#a b}', `x {#${'a'.repeat(80)}}`]) {
    const got = only(`${src}\n`)
    ok(got.length === 1 && got[0].id.startsWith('b-') && !/<script/i.test(got[0].html ?? ''),
      `HOSTILE id: ${src.slice(0, 50)} is not taken as an id`, JSON.stringify(got))
  }
}

console.log('\ntoggles: <details>, open or folded, holding anything')
{
  const t = trip({ blocks: [b('toggle', 'Open one', { open: true }), b('toggle', 'Shut one', { open: false })] })
  ok(qualifies(t) && t.md.includes('<details open>') && t.md.includes('<details>\n'),
    'an open and a folded toggle keep their state, and an empty one closes at once', qualifies(t) ? undefined : why(t))
}
{
  const outer = b('toggle', 'Outer &amp; more', { open: true })
  const inner = b('toggle', 'Inner <strong>bold</strong>', { open: false, parent: outer.id })
  const li = b('bullet', 'a point', { parent: inner.id })
  const t = trip({ blocks: [outer, inner, b('p', 'deep', { parent: inner.id }), li, b('bullet', 'under it', { parent: li.id }),
    b('p', 'back in outer', { parent: outer.id }), b('p', 'outside')] })
  ok(qualifies(t), 'a toggle in a toggle, holding a paragraph and a nested list, then prose after both', qualifies(t) ? undefined : why(t))
}
{
  const c = b('callout', 'Box', { tone: 'tip' })
  const tg = b('toggle', 'Fold in a box', { open: true, parent: c.id })
  const t = trip({ blocks: [c, tg, b('p', 'folded words', { parent: tg.id }), b('p', 'still in the box', { parent: c.id }), b('p', 'out')] })
  ok(qualifies(t), 'a toggle inside a callout closes inside the blockquote', qualifies(t) ? undefined : why(t))
}
{
  const tg = b('toggle', 'Holds a box', { open: false })
  const c = b('callout', 'Boxed', { tone: 'note', parent: tg.id })
  const t = trip({ blocks: [tg, c, b('p', 'box body', { parent: c.id }), b('p', 'after')] })
  ok(qualifies(t), 'a callout inside a toggle', qualifies(t) ? undefined : why(t))
}
{
  const tg = b('toggle', 'Code inside', { open: true })
  const t = trip({ blocks: [tg, b('code', 'x = 1\n\ny = 2', { lang: 'py', parent: tg.id })] })
  ok(qualifies(t), 'a code block with a blank line inside a toggle', qualifies(t) ? undefined : why(t))
}

console.log('\ntoggles written elsewhere, and hostile ones')
{
  // the shape GitHub's own docs show, summary indented on its own line
  const got = only('<details>\n  <summary>Click to expand</summary>\n\n  ### Heading\n  1. Foo\n  2. Bar\n\n</details>\n\nAfter.\n')
  ok(got.map((x) => `${x.type}${x.parent === got[0].id ? '^' : ''}`).join(' ') === 'toggle h3^ number^ number^ p' &&
    got[0].html === 'Click to expand' && got[0].open === false,
  'GitHub: a folded <details> with an indented summary holds its heading and list', JSON.stringify(got))
}
{
  const got = only('<details><summary><b>Why?</b></summary>Because.</details>\n\nNext.\n')
  ok(got.map((x) => `${x.type}${x.parent === got[0]?.id ? '^' : ''}`).join(' ') === 'toggle p^ p' &&
    got[0].html === '<b>Why?</b>' && got[1].html === 'Because.',
  'a one-line <details><summary>…</summary>body</details>', JSON.stringify(got))
}
{
  const got = only('<details open>\n<summary>Unclosed</summary>\n\nbody\n')
  ok(got.length === 2 && got[0].type === 'toggle' && got[0].open === true && got[1].parent === got[0].id,
    'a <details> never closed holds the rest of the note', JSON.stringify(got))
}
{
  const got = only('</details>\n\ntext\n')
  ok(got.length === 1 && got[0].type === 'p' && got[0].html === 'text', 'a stray </details> is dropped', JSON.stringify(got))
}
{
  const got = only('<details onclick="alert(1)" ontoggle=alert(2) title="open"><summary onmouseover="alert(3)">Hi <img src=x onerror=alert(4)></summary>\n\nbody\n\n</details>\n')
  const all = JSON.stringify(got)
  ok(got[0]?.type === 'toggle' && got[0].open === false && !/alert|onclick|ontoggle|onmouseover|onerror|<img/i.test(all),
    'HOSTILE: <details onclick ontoggle> and <summary onmouseover> carry no attribute or tag into the block, and `title="open"` is not the open flag', all)
}

// ---- Markdown this app did not write ----------------------------------------
// An importer that only reads its own exporter's spelling is a round trip, not
// an importer. These are alerts as GitHub documents them and as Obsidian writes
// callouts.

console.log('\nalerts written elsewhere')
function only(md: string) { return parseNote(md, 'Note').blocks }
{
  const got = only('> [!WARNING]\n> Critical content demanding immediate user attention due to potential risks.\n')
  ok(got.length === 1 && got[0].type === 'callout' && got[0].tone === 'warning' &&
    got[0].html === 'Critical content demanding immediate user attention due to potential risks.',
  'GitHub: `> [!WARNING]` then `> text` is a warning callout holding that text', JSON.stringify(got))
}
{
  const got = only('> [!NOTE]\n> Useful information.\n>\n> - one\n> - two\n\nAfter.\n')
  ok(got.map((x) => `${x.type}${x.parent === got[0].id ? '^' : ''}`).join(' ') === 'callout bullet^ bullet^ p',
    'GitHub: a multi-paragraph alert keeps its list inside the box, and the next line outside', JSON.stringify(got))
  ok(got[0].html === 'Useful information.', 'GitHub: the alert\'s first paragraph is the callout\'s own text', JSON.stringify(got[0]))
}
{
  const got = only('- item\n  > [!IMPORTANT]\n  > inside a list\n- next\n')
  ok(got.map((x) => x.type).join(' ') === 'bullet callout bullet' && got[1].parent === got[0].id &&
    got[1].html === 'inside a list' && got[2].parent === undefined,
  'an alert indented under a list item belongs to that item, and the list resumes after it', JSON.stringify(got))
}
{
  // a lazy line after the tag is NOT the callout's text: the box has ended
  const got = only('> [!NOTE]\nnot in the box\n')
  ok(got.length === 2 && got[0].type === 'callout' && got[0].html === '' && got[1].type === 'p' && !got[1].parent,
    'a line after the alert without `>` is not pulled into it', JSON.stringify(got))
}
{
  const got = only('> [!tip] Remember this\n> and this too\n')
  ok(got.length === 1 && got[0].type === 'callout' && got[0].tone === 'tip' && got[0].html === 'Remember this<br>and this too',
    'Obsidian: lower-case `[!tip] Title` on the tag line keeps the title as text', JSON.stringify(got))
}
{
  const got = only('> [!caution]- Folded\n> body\n')
  ok(got[0]?.type === 'callout' && got[0].tone === 'caution', 'Obsidian: a fold marker `[!caution]-` is still a caution callout', JSON.stringify(got))
}
{
  const got = only('> [!info] Not one of the five\n')
  ok(got.length === 1 && got[0].type === 'quote', 'an alert type outside the five stays a quote, word for word', JSON.stringify(got))
}
{
  const got = only('> Just a quote\n> [!NOTE] mid-quote is text\n')
  ok(got.length === 1 && got[0].type === 'quote', 'an alert tag that does not OPEN the blockquote is quote text', JSON.stringify(got))
}

console.log('\nblock references: Obsidian\'s [[Page#^id]], ![[Page#^id]] and ^id (src/blockrefs.ts)')
{
  const blk = (id: string, type: string, html = '', extra: Record<string, unknown> = {}): Block => ({ id, type, html, ...extra })
  const mkDoc = (pages: Page[]): SpacesDoc =>
    ({ format: 'bento/spaces', version: 1, docId: 'rig', title: 'Rig', theme: defaultTheme(), pages } as SpacesDoc)
  /** Alpha holds the targets; Beta links and embeds them. */
  function fixture(): SpacesDoc {
    return mkDoc([
      { id: 'pa', title: 'Alpha', blocks: [
        blk('a-ov', 'h2', 'Overview'),
        blk('a-p', 'p', 'The decision: ship on <b>Friday</b>.'),
        blk('a-kid', 'bullet', 'a nested reason', { parent: 'a-p' }),
        blk('a-risk', 'h2', 'Risks'),
        blk('a-tbl', 'table', '', { rows: [['Risk', 'Owner'], ['Late', 'Ana']] }),
        blk('a-prop', 'prop', 'Status: open', { key: 'status', value: 'open' }),
        blk('a-empty', 'p', ''),
      ] },
      { id: 'pb', title: 'Beta', blocks: [
        blk('b-1', 'p', 'see <a href="#p/pa/a-p">the decision</a> and again <a href="#p/pa/a-p">here</a>'),
        blk('b-2', 'embed', '<a href="#p/pa/a-p">The decision</a>', { page: 'pa', block: 'a-p' }),
        blk('b-3', 'p', 'the <a href="#p/pa">page</a>, <a href="#p/pa/a-risk">its risks</a> and <a href="#p/pa/gone">a gone one</a>'),
      ] },
      { id: 'pc', title: 'Planning', blocks: [blk('c-1', 'h1', 'Plan heading'), blk('c-2', 'p', 'also links <a href="#p/pa/a-p">it</a>')] },
      { id: 'pd', title: 'Plan', aliases: ['Roadmap'], blocks: [blk('d-1', 'h2', 'Goals'), blk('d-2', 'p', 'Goal words')] },
    ])
  }
  const exportOf = (doc: SpacesDoc): string => toMarkdown(new Store(doc) as never)
  {
    const doc = fixture()
    const md = exportOf(doc)
    ok(md.includes('see [[Alpha#^a-p|the decision]] and again [[Alpha#^a-p|here]]'), 'an inline block link is [[Page#^id|words]]', md)
    ok(md.includes('The decision: ship on **Friday**. ^a-p'), 'its target carries ^id at the end of its line', md)
    ok(md.includes('![[Alpha#^a-p]]'), 'a one-block embed is ![[Page#^id]]', md)
    ok(md.includes('[[Alpha#Risks|its risks]]') && /## Risks(?! \^)/.test(md), 'a link to a unique heading is [[Page#Heading]], and the heading carries no ^', md)
    ok(md.includes('[page](#p/pa)'), 'a page link is untouched by this', md)
    ok(md.includes('[a gone one](#p/pa/gone)'), 'a link to a block that does not exist is left as it was, not invented a ^', md)
    ok(md.includes('also links [[Alpha#^a-p|it]]'), 'every page\'s links are rewritten, not only one page\'s', md)

    const d2 = fixture()
    d2.pages[1].blocks.push(blk('b-4', 'p', 'the <a href="#p/pa/a-tbl">table</a>'))
    const md2 = exportOf(d2)
    ok(/\| Late \| Ana \|\n\n\^a-tbl\n/.test(md2), 'a table target takes ^id ALONE on the line after it (a suffix would break a row)', md2)

    const d3 = mkDoc([
      { id: 'pa', title: 'Has [brackets]', blocks: [blk('t', 'p', 'target')] },
      { id: 'pb', title: 'B', blocks: [blk('l', 'p', '<a href="#p/pa/t">x</a>')] },
    ])
    const md3 = exportOf(d3)
    ok(md3.includes('[x](#p/pa/t)') && md3.includes('target {#t}'), 'a title a wikilink cannot spell keeps the old form and {#id}', md3)

    const d4 = mkDoc([
      { id: 'pa', title: 'A', blocks: [blk('t_1', 'p', 'under score')] },
      { id: 'pb', title: 'B', blocks: [blk('l', 'p', '<a href="#p/pa/t_1">x</a>')] },
    ])
    const md4 = exportOf(d4)
    ok(md4.includes('under score {#t_1}') && md4.includes('[x](#p/pa/t_1)'), 'an id Obsidian cannot carry after ^ keeps {#id}', md4)

    const d5 = mkDoc([
      { id: 'pa', title: 'A', blocks: [blk('h1x', 'h2', 'Same'), blk('h2x', 'h2', 'same')] },
      { id: 'pb', title: 'B', blocks: [blk('l', 'p', '<a href="#p/pa/h2x">x</a>')] },
    ])
    const md5 = exportOf(d5)
    ok(md5.includes('[[A#^h2x|x]]') && md5.includes('## same ^h2x'), 'a heading whose name is not unique is linked by ^id', md5)

    // an id that would read back as an EXPONENT (`^12`) is never written as one
    const d6 = mkDoc([
      { id: 'pa', title: 'A', blocks: [blk('12', 'p', 'twelve')] },
      { id: 'pb', title: 'B', blocks: [blk('l', 'p', '<a href="#p/pa/12">x</a>')] },
    ])
    const md6 = exportOf(d6)
    ok(/^twelve$/m.test(md6) && md6.includes('[x](#p/pa/12)') && !md6.includes('^12'),
      'a short digit id is never written ` ^12` (it would come back as words): the link keeps its href form', md6)
  }
  // A TARGET OBSIDIAN CANNOT MARK, there and back: a fence inside a toggle
  // carries `{#id}` while its link is still `[[Page#^id]]` — the importer must
  // land that link on the block, not drop it to the page
  {
    const doc = mkDoc([
      { id: 'pa', title: 'Alpha', blocks: [
        blk('a-tg', 'toggle', 'Fold'),
        blk('a-code', 'code', 'let x = 1', { parent: 'a-tg' }),
        blk('a-tg2', 'toggle', 'Empty fold'),
      ] },
      { id: 'pb', title: 'Beta', blocks: [blk('b-1', 'p', '<a href="#p/pa/a-code">c</a> and <a href="#p/pa/a-tg2">t</a>')] },
    ])
    const md = exportOf(doc)
    const parts = md.split(/\n(?=# )/).map((x) => x.trim()).filter(Boolean)
    const plan = planImport(parts.map((text) => ({ path: `V/${/^# (.+)$/m.exec(text)![1]}.md`, text })), { rootTitle: 'V' })
    const alpha = plan.pages.find((p) => p.title === 'Alpha')!
    const beta = plan.pages.find((p) => p.title === 'Beta')!
    ok(md.includes('{#a-code}') && String(beta.blocks[0].html) === `<a href="#p/${alpha.id}/a-code">c</a> and <a href="#p/${alpha.id}/a-tg2">t</a>`,
      'a link to a nested fence and to an empty toggle comes back to THOSE blocks', `${md}\n${beta.blocks[0].html}`)
  }
  // …and back in, one note per page as a vault holds them
  {
    const doc = fixture()
    const md = exportOf(doc)
    // one note per page, as a vault would hold them
    const parts = md.split(/\n(?=# )/).map((s) => s.trim()).filter(Boolean)
    const files = parts.map((text) => ({ path: `V/${/^# (.+)$/m.exec(text)![1]}.md`, text }))
    const plan = planImport(files, { rootTitle: 'V' })
    const alpha = plan.pages.find((p) => p.title === 'Alpha')!
    const beta = plan.pages.find((p) => p.title === 'Beta')!
    const target = alpha.blocks.find((b) => String(b.html).startsWith('The decision'))!
    ok(target.id === 'a-p' && !/\^/.test(String(target.html)), 'the target comes back with ITS id and no ^ in its words', JSON.stringify(target))
    ok(String(beta.blocks[0].html).includes(`href="#p/${alpha.id}/a-p"`), 'the link comes back as a link to that block', String(beta.blocks[0].html))
    const emb = beta.blocks.find((b) => b.type === 'embed')
    ok(emb?.page === alpha.id && emb?.block === 'a-p', 'the one-block embed comes back as one', JSON.stringify(emb))
    const risk = alpha.blocks.find((b) => b.type === 'h2' && b.html === 'Risks')!
    ok(String(beta.blocks.find((b) => String(b.html).includes('its risks'))?.html).includes(`#p/${alpha.id}/${risk.id}`), 'the heading link lands on the heading')
  }
}

console.log(`\n${checks - failures}/${checks} checks passed · ${exact} of ${types.length} block types byte-identical`)
if (failures) process.exit(1)
