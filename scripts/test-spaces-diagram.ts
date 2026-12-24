#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// bento/spaces — THE DIAGRAM BLOCK: Mermaid source in a block, drawn as svg.
//
//   node scripts/test-spaces-diagram.ts
//
// WHAT THIS PROVES, each half of it a way the feature fails quietly:
//
//   1. THE STORED FORM. Source → `html` → source is the identity for hostile
//      text (`<`, `&`, a literal `<br>` Mermaid uses inside labels, CRLF,
//      blank lines), and `html` carries no tag but `<br>`, so a build that
//      renders it as inline html shows the source line by line.
//   2. AN OLDER BUILD LOSES NOTHING. parseDoc (type-agnostic since 0.1.0)
//      keeps a `diagram` block, its html and a field it has never heard of,
//      byte for byte through a load and a save.
//   3. THE SVG IS BUILT, NOT PARSED. Through a fake document that records
//      every node, attribute and style: a `<script>` label is the text
//      `<script>`, no attribute carries a label, `url(` or `javascript:`, a
//      colour mermaid rejects never reaches a style, and every tag is from a
//      short allowlist.
//   4. GEOMETRY. Nodes do not overlap and sit inside the viewBox, each label's
//      drawn lines fit the box the layout sized for them, and a connector into
//      a diamond ends ON the diamond, not on its bounding box.
//   5. MARKDOWN. A diagram leaves as a ```mermaid fence and comes back the
//      same block; any ```mermaid (a sequence diagram too) imports as one.
//   6. THE DECK. todeck emits real slides shapes, text and connectors whose
//      `from`/`to` name elements on the same slide, with ids that stay unique
//      across two diagrams, and slides' own parseDoc keeps all of it; a kind
//      that cannot be drawn travels as its source, with a note.
//   7. COLLAB. The source is the CRDT's text: two people typing into one
//      diagram at once (different lines, and the same line) converge, and
//      both edits are in the merged source.
//
// Every checker in 3 and 4 is first run against a planted defect: a checker
// that cannot fail proves nothing.

// RUN DIRECTLY, not bundled: the app's extensionless imports go through the
// repo's own resolve hooks (scripts/lib/ts-resolve-hooks.mjs, esbuild per file),
// and every app module is imported AFTER they are registered. That also means
// a base without the diagram modules fails to LOAD them by name, which is what
// `check.mjs --red-on-base` reads as "the behaviour did not exist on base".
import { register } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { join, dirname } from 'node:path'
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
register(pathToFileURL(join(root, 'scripts/lib/ts-resolve-hooks.mjs')).href, import.meta.url)
const app = <T>(path: string): Promise<T> => import(pathToFileURL(join(root, path)).href) as Promise<T>

type Source = typeof import('../spaces/src/diagram/source.ts')
type Svg = typeof import('../spaces/src/diagram/svg.ts')
const { diagramHtml, diagramSource, diagramKind, diagramIssues, starterSource, isMermaidKind } = await app<Source>('spaces/src/diagram/source.ts')
const { diagramModel, diagramSvg, wrapLabel, labelText, inkOn, outlinePoint, THEMED } = await app<Svg>('spaces/src/diagram/svg.ts')
const { parseMermaid, estimateWidth, validColor } = await app<typeof import('../spaces/src/diagram/mermaid.ts')>('spaces/src/diagram/mermaid.ts')
const { SPEC, MD_SPECS } = await app<typeof import('../spaces/src/blocks.ts')>('spaces/src/blocks.ts')
const { insertFamilies } = await app<typeof import('../spaces/src/inserts.ts')>('spaces/src/inserts.ts')
const { parseNote } = await app<typeof import('../spaces/src/markdown.ts')>('spaces/src/markdown.ts')
const { pageToDeck } = await app<typeof import('../spaces/src/todeck.ts')>('spaces/src/todeck.ts')
const { parseDoc, defaultTheme } = await app<typeof import('../spaces/src/model.ts')>('spaces/src/model.ts')
const { parseDoc: slidesParseDoc } = await app<typeof import('../slides/src/model.ts')>('slides/src/model.ts')
const { SyncEngine } = await app<typeof import('../kernel/src/sync/crdt.ts')>('kernel/src/sync/crdt.ts')
const { SPACES_SHAPE } = await app<typeof import('../spaces/src/sync/crdt.ts')>('spaces/src/sync/crdt.ts')
type DShape = import('../spaces/src/diagram/mermaid.ts').DShape
type DText = import('../spaces/src/diagram/mermaid.ts').DText
type SvgHost = import('../spaces/src/diagram/svg.ts').SvgHost
type Block = import('../spaces/src/model.ts').Block
type SpacesDoc = import('../spaces/src/model.ts').SpacesDoc
type SyncEngineT = import('../kernel/src/sync/crdt.ts').SyncEngine

let checks = 0
let failures = 0
const ok = (cond: unknown, msg: string): void => {
  checks++
  if (cond) console.log(`  ok    ${msg}`)
  else { failures++; console.log(`  FAIL  ${msg}`) }
}
const section = (s: string) => console.log(`\n${s}`)

const FLOW = [
  'flowchart TD',
  '  A["Start <script>alert(1)</script>"] --> B{Ok?}',
  '  B -- yes --> C[Ship &amp; tell]',
  '  B -- "no <b>way</b>" --> D(("<img src=x onerror=alert(1)>"))',
  '  C --> D',
  '  style C fill:url(#steal);stroke:javascript:alert(1)',
  '  style D fill:#1a1a2e,color:red',
].join('\n')

// ---- 1. the stored form ------------------------------------------------------
section('1. source ⇄ html')
{
  const hostile = [
    FLOW,
    'graph LR\r\n  A --> B\r\n',
    'flowchart LR\n\n  A[a<br>b] --> B\n\n',
    'a & b < c > d &amp; &lt;br&gt; "q" \'s\' \u00a0nbsp\ttab',
    '%% comment\n---\ntitle: x\n---\nflowchart TB\n  X',
    '',
  ]
  for (const src of hostile) {
    const html = diagramHtml(src)
    const want = src.replace(/\r\n?/g, '\n')
    ok(diagramSource(html) === want, `round trip: ${JSON.stringify(src.slice(0, 40))}`)
    ok(!/<(?!br>)/.test(html), `no tag but <br> in the stored html (${JSON.stringify(html.slice(0, 60))})`)
    ok(html.split('<br>').length === want.split('\n').length, 'one <br> per line break, so an older build shows one statement to a line')
  }
  // a literal <br> in the source is TEXT, never a line separator
  ok(diagramSource(diagramHtml('A[x<br>y]')) === 'A[x<br>y]' && diagramHtml('A[x<br>y]') === 'A[x&lt;br&gt;y]',
    'Mermaid\'s own <br> inside a label is stored escaped and comes back as written')
  // reading is lenient: an older editor's <span>, a raw newline, numeric entities
  ok(diagramSource('graph TD<br><span class="x">A</span> --&gt; B\nB --&gt; C&#33;&#x21;') === 'graph TD\nA --> B\nB --> C!!',
    'other tags are dropped with their text kept; a raw \\n is a line; numeric entities decode')
  ok(diagramSource('&constructor; &__proto__; &#0; &#xFFFFFFF;') === '&constructor; &__proto__; &#0; &#xFFFFFFF;',
    'an entity name that is not ours (Object.prototype names included) stays literal')
  ok(diagramSource(undefined) === '' && diagramSource(42) === '', 'no html, or not a string, is an empty source')

  ok(diagramKind('flowchart LR').kind === 'flowchart' && diagramKind('  graph TD\nA').kind === 'flowchart'
    && diagramKind('%% hi\n---\ntitle: t\n---\nflowchart').kind === 'flowchart',
  'flowchart/graph, after comments and front matter, is a flowchart')
  ok(diagramKind('sequenceDiagram\n  A->>B: hi').kind === 'other' && diagramKind('sequenceDiagram').word === 'sequenceDiagram',
    'any other first word is another kind, and its name is kept for the note')
  ok(diagramKind('\n  \n%% only a comment').kind === 'empty', 'blank lines and comments are an empty diagram')
  // a kind Mermaid knows is NAMED as one; a first word it does not know (a
  // paragraph turned into a diagram, a flowchart missing its header) is not
  ok(['sequenceDiagram', 'gantt', 'pie', 'erDiagram', 'gitGraph', 'C4Context', 'stateDiagram-v2', 'xychart-beta', 'mindmap'].every(isMermaidKind),
    'Mermaid\'s own diagram kinds are recognised as kinds')
  ok(!['Hello', 'A', '/di', 'flowchar', 'constructor', '__proto__', ''].some(isMermaidKind),
    'any other first word is not called a kind of diagram (Object.prototype names included)')

  const issues = diagramIssues(parseMermaid('flowchart TD\n  A --> B\n  A -- \n  click A x\n').warnings)
  ok(issues.some((i) => i.error && i.line === 3) && issues.some((i) => !i.error && /click/.test(i.message)),
    `a statement that cannot be read is an ERROR on its line; an ignored decoration is a note (${JSON.stringify(issues)})`)

  const starter = starterSource({ idea: 'An idea', worth: 'Worth doing?', yes: 'Yes', no: 'Not now', plan: 'Plan it', park: 'Park it' })
  const sp = parseMermaid(starter)
  ok(sp.warnings.length === 0 && sp.ast.nodes.length === 4 && sp.ast.edges.length === 3 && sp.ast.edges.every((e) => e.to !== 'B' || e.label === ''),
    `the starter flowchart parses cleanly: 4 nodes, 3 edges (${sp.warnings.join('; ')})`)
  // a translation is data: one holding Mermaid's own delimiters still parses
  const evil = starterSource({ idea: 'a"]-->Z{', worth: '}}((x', yes: '|y|', no: '"; click B', plan: '[[p]]', park: '<b>q</b>' })
  const ep = parseMermaid(evil)
  ok(ep.ast.nodes.length === 4 && ep.ast.edges.length === 3 && !ep.warnings.some((w) => /could not read/.test(w)),
    `hostile catalogue words cannot break the starter (${ep.warnings.join('; ')})`)
}

// ---- 2. the block in the format ---------------------------------------------
section('2. the block in the format, and in an older build')
{
  const spec = SPEC.get('diagram')
  ok(!!spec && spec.custom === true && !spec.text && !spec.container, 'diagram is a registered custom block with no inline text host')
  const fresh = { id: 'x', type: 'diagram', html: '' } as Block
  spec?.init?.(fresh)
  ok(diagramKind(diagramSource(fresh.html)).kind === 'flowchart', 'a new diagram starts with the starter flowchart')
  const typed = { id: 'y', type: 'diagram', html: '' } as Block
  const rule = MD_SPECS.find(([re]) => re.test('```mermaid '))
  ok(!!rule && rule[1] === 'diagram', '```mermaid + space turns the block into a diagram, not a code block')
  rule?.[2](typed, '```mermaid '.match(rule[0]) ?? undefined)
  ok(typed.html === '', '…and starts empty: whoever typed the fence is writing their own')
  ok(MD_SPECS.find(([re]) => re.test('```ts '))?.[1] === 'code' && MD_SPECS.find(([re]) => re.test('``` '))?.[1] === 'code',
    'every other fence is still a code block')
  const kept = { id: 'z', type: 'diagram', html: 'graph TD<br>A --&gt; B' } as Block
  spec?.init?.(kept)
  ok(kept.html === 'graph TD<br>A --&gt; B', 'init never clobbers a block converted INTO a diagram')
  // …and the other way: a diagram TURNED INTO code keeps its lines. A code
  // block renders its html's textContent, where <br> is nothing, so without
  // this the source became one run-on line (and the next keystroke saved it)
  const asCode = { id: 'c', type: 'code', html: diagramHtml('graph TD\n  A["a < b & c"] --> B') } as Block
  SPEC.get('code')?.init?.(asCode)
  ok(asCode.html === 'graph TD\n  A["a &lt; b &amp; c"] --&gt; B', `a diagram turned into code keeps one line per line, escaped as code stores text (${JSON.stringify(asCode.html)})`)
  const code = { id: 'c2', type: 'code', html: 'x = 1\ny = &lt;br&gt;' } as Block
  SPEC.get('code')?.init?.(code)
  ok(code.html === 'x = 1\ny = &lt;br&gt;', 'a code block\'s own text (a literal <br> in it included) is left alone')
  const fam = insertFamilies().find((f) => f.id === 'diagram')
  ok(!!fam && fam.items.length === 1 && fam.items[0].type === 'diagram' && fam.icon === 'diagram',
    'the Insert table has the diagram family, one member: a plain button and a / row')

  // AN OLDER BUILD: parseDoc is the load path every build since 0.1.0 shares,
  // and it is type-agnostic. Load, re-serialize, load: the block is the same
  // bytes, unknown field included.
  const block = { id: 'dg1', type: 'diagram', html: diagramHtml(FLOW), fromTheFuture: { layout: { A: [1, 2] } } }
  const raw = { format: 'bento/spaces', version: 1, docId: 'd', title: 'T', theme: defaultTheme(), pages: [{ id: 'p', title: 'P', blocks: [block] }] }
  const r1 = parseDoc(JSON.stringify(raw))
  const r2 = r1.ok ? parseDoc(JSON.stringify(r1.doc)) : r1
  const back = r2.ok ? r2.doc.pages[0].blocks[0] : null
  ok(!!back && JSON.stringify(back) === JSON.stringify(block), 'a diagram block survives load → save → load byte for byte, unknown field included')
  // what an older build DRAWS: render.ts `default:` puts the html through the
  // inline sanitizer into a block host. Its allowlist has carried BR since
  // 0.1.0, so every line arrives as its own line of escaped text.
  const lines = block.html.split('<br>')
  ok(lines.length === FLOW.split('\n').length && lines.every((l) => !/[<>]/.test(l)),
    'the fallback is the source, one escaped line per statement, with nothing an inline sanitizer would strip')
}

// ---- 3. the svg, built through a recording document ----------------------------
section('3. the svg is built, never parsed')
interface Rec { tag: string; attrs: Record<string, string>; style: Record<string, string>; kids: Rec[]; text: string }
function fakeHost(): SvgHost & { all: Rec[] } {
  const all: Rec[] = []
  const mk = (tag: string): Rec & Element => {
    const rec: Rec = { tag, attrs: {}, style: {}, kids: [], text: '' }
    all.push(rec)
    const el = {
      ...rec,
      get rec() { return rec },
      setAttribute(k: string, v: string) { rec.attrs[k] = String(v) },
      getAttribute(k: string) { return rec.attrs[k] ?? null },
      appendChild(c: { rec: Rec }) { rec.kids.push(c.rec); return c },
      set textContent(v: string) { rec.text = String(v) },
      get textContent() { return rec.text },
      style: { setProperty(k: string, v: string) { rec.style[k] = v } },
    }
    return el as unknown as Rec & Element
  }
  return { all, createElementNS: (_ns: string, tag: string) => mk(tag) }
}
const TAGS = new Set(['svg', 'defs', 'marker', 'path', 'rect', 'ellipse', 'circle', 'g', 'text', 'tspan'])
/** Every way a node could carry something it should not. */
function audit(recs: Rec[]): string[] {
  const bad: string[] = []
  for (const r of recs) {
    if (!TAGS.has(r.tag)) bad.push(`tag <${r.tag}>`)
    for (const [k, v] of Object.entries(r.attrs)) {
      if (/^on/i.test(k) || k === 'href' || k === 'xlink:href' || k === 'style') bad.push(`attribute ${k}`)
      if (/[<>"]|script|javascript|alert/i.test(v)) bad.push(`${k}=${v.slice(0, 40)}`)
      if (/url\(/i.test(v) && !/^url\(#sp-dg\d+-m\d+\)$/.test(v)) bad.push(`${k}=${v}`)
    }
    for (const [k, v] of Object.entries(r.style)) {
      if (k !== 'fill' && k !== 'stroke') bad.push(`style ${k}`)
      if (!(/^var\(--sp-dg-[a-z-]+, [#\w(),. ]+\)$/.test(v) || validColor(v) === v)) bad.push(`style ${k}: ${v}`)
    }
  }
  return bad
}
{
  const model = diagramModel(FLOW)
  const host = fakeHost()
  diagramSvg(model, estimateWidth, host)
  const texts = host.all.filter((r) => r.tag === 'tspan').map((r) => r.text)
  ok(texts.some((t) => t.includes('<script>alert(1)</script>')),
    `a <script> label is drawn as its own characters, in text nodes (${texts.slice(0, 3).join(' | ')})`)
  ok(texts.some((t) => t.includes('<img src=x')) && texts.some((t) => t.includes('<b>way</b>')),
    'an <img onerror> node label and a <b> edge label are text too')
  const bad = audit(host.all)
  ok(bad.length === 0, `every node is an allowed svg tag, every attribute a number or a path, every colour ours or validated (${bad.slice(0, 6).join('; ') || 'clean'})`)
  // the url(#steal) fill was refused by mermaid; D's colours were accepted
  ok(!host.all.some((r) => Object.values(r.style).some((v) => /steal|javascript/.test(v))), 'a style statement carrying url( or javascript: reaches no paint')
  ok(host.all.some((r) => r.style.fill === '#1a1a2e') && host.all.some((r) => r.style.fill === 'red'),
    'an author\'s valid colours are drawn as written (fill #1a1a2e, label color red)')
  // NEGATIVE CONTROLS: the audit sees what it is meant to see
  const planted: Rec[] = [
    { tag: 'foreignObject', attrs: {}, style: {}, kids: [], text: '' },
    { tag: 'path', attrs: { d: 'M0 0', onclick: 'x' }, style: {}, kids: [], text: '' },
    { tag: 'text', attrs: { 'aria-label': '<script>' }, style: {}, kids: [], text: '' },
    { tag: 'rect', attrs: { fill: 'url(https://x)' }, style: {}, kids: [], text: '' },
    { tag: 'rect', attrs: {}, style: { fill: 'url(#x)' }, kids: [], text: '' },
    { tag: 'rect', attrs: {}, style: { background: 'red' }, kids: [], text: '' },
  ]
  ok(planted.every((p) => audit([p]).length > 0), 'negative control: the audit flags a foreign tag, an on* attribute, markup in an attribute, an external url(), a url() paint and a non-paint style')
}

// ---- 4. geometry ---------------------------------------------------------------
section('4. geometry')
{
  const src = [
    'flowchart LR',
    '  A[A long label that has to wrap onto more than one line, surely] --> B{Is a diamond?}',
    '  B -->|yes| C((A circle))',
    '  B -->|no| D{{Hexagon here}}',
    '  C --> E[/Lean/]',
    '  D --> E',
    '  subgraph S [A group]',
    '    E --> F[(Store)]',
    '  end',
  ].join('\n')
  const m = diagramModel(src)
  const shapes = m.elements.filter((e): e is DShape => e.type === 'shape')
  const nodes = shapes.filter((s) => !s.from && s.shape !== 'line' && s.role !== 'subgraph')
  ok(nodes.length === 6 && m.labels.length === 6, `six nodes drawn, six labels summarised (${nodes.length}, ${m.labels.length})`)
  const overlap = (a: DShape, b: DShape) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  const clash = nodes.flatMap((a, i) => nodes.slice(i + 1).filter((b) => overlap(a, b)).map((b) => `${a.id}/${b.id}`))
  ok(clash.length === 0, `no two nodes overlap (${clash.join(', ') || 'none'})`)
  const inside = (s: DShape) => s.x >= m.box.x && s.y >= m.box.y && s.x + s.w <= m.box.x + m.box.w && s.y + s.h <= m.box.y + m.box.h
  ok(shapes.filter((s) => s.shape !== 'line').every(inside), 'every shape sits inside the viewBox')
  // each label's DRAWN lines fit the box the layout sized for it
  const texts = m.elements.filter((e): e is DText => e.type === 'text')
  const over = texts.filter((t) => wrapLabel(labelText(t.html), t.fontSize, estimateWidth).length * t.fontSize * t.lineHeight > t.h + 0.5)
  ok(over.length === 0 && texts.length >= 9, `every label's lines fit its box (${over.map((t) => t.id).join(', ') || `${texts.length} labels`})`)
  ok(wrapLabel(labelText(texts.find((t) => t.id === 'A-label')!.html), 16, estimateWidth).length >= 2, 'a long node label wraps')
  // NEGATIVE CONTROL: a wrap that never breaks would overflow the long label
  const noWrap = texts.filter((t) => labelText(t.html).split('\n').length * t.fontSize * t.lineHeight > t.h + 0.5 || estimateWidth(labelText(t.html), t.fontSize) > t.w + 0.5)
  ok(noWrap.length > 0, 'negative control: drawing labels unwrapped would overflow a box')

  // a connector into a diamond ends ON the diamond (|dx|/rx + |dy|/ry = 1)
  const dia = nodes.find((s) => s.id === 'B')!
  const onDiamond = (p: { x: number; y: number }) => Math.abs((Math.abs(p.x - (dia.x + dia.w / 2)) / (dia.w / 2)) + (Math.abs(p.y - (dia.y + dia.h / 2)) / (dia.h / 2)) - 1) < 0.02
  const boxPt = { x: dia.x, y: dia.y + dia.h * 0.3 } // on the bounding box, off the outline
  ok(!onDiamond(boxPt) && onDiamond(outlinePoint(dia, boxPt)), 'a bounding-box end is pulled in onto the diamond\'s outline')
  const circ = nodes.find((s) => s.id === 'C')!
  const cp = outlinePoint(circ, { x: circ.x + circ.w, y: circ.y })
  const er = ((cp.x - circ.x - circ.w / 2) / (circ.w / 2)) ** 2 + ((cp.y - circ.y - circ.h / 2) / (circ.h / 2)) ** 2
  ok(Math.abs(er - 1) < 0.01, `…and onto a circle's (${er.toFixed(3)})`)
  const rect = nodes.find((s) => s.id === 'A')!
  const rp = { x: rect.x + rect.w, y: rect.y + 3 }
  ok(JSON.stringify(outlinePoint(rect, rp)) === JSON.stringify(rp), 'a rectangle\'s end stays where it is: its box IS its outline')

  ok(inkOn('#000000') === '#FFFFFF' && inkOn('#fff') === '#1E2A3A' && inkOn('rgb(20, 30, 40)') === '#FFFFFF' && inkOn('red') === null && inkOn(THEMED.fill) === null,
    'on an author\'s fill the label takes the ink that reads; on ours, or a colour name, the palette\'s')

  ok(diagramModel('sequenceDiagram\n  A->>B: hi').kind === 'other' && diagramModel('').kind === 'empty' && diagramModel('flowchart TD').elements.length === 0,
    'another kind, an empty source and a header alone draw nothing (and do not throw)')
}

// ---- 5. markdown ---------------------------------------------------------------
section('5. markdown')
{
  // The whole exporter (about.ts toMarkdown) is held by test-spaces-md-strict.ts,
  // whose diagram fixture round trips byte for byte; here, the block's own form.
  const html = diagramHtml('flowchart LR\n  A["a & <b>"] --> B\n  %% note')
  const lines = SPEC.get('diagram')!.toMd!({ id: 'b2', type: 'diagram', html } as Block, 'ignored', '', {} as never)
  const md = ['before', '', ...lines, '', 'after'].join('\n')
  ok(lines.join('\n') === '```mermaid\nflowchart LR\n  A["a & <b>"] --> B\n  %% note\n```', 'a diagram exports as a ```mermaid fence holding its source verbatim')
  const back = parseNote(md, 'Fixture').blocks
  const dg = back.find((b) => b.type === 'diagram')
  ok(!!dg && dg.html === html && back.length === 3, `…and imports back as the same diagram block (${JSON.stringify(dg)})`)
  const seq = parseNote('```mermaid\nsequenceDiagram\n  A->>B: hi\n```\n', 'x').blocks
  ok(seq.length === 1 && seq[0].type === 'diagram' && diagramSource(seq[0].html) === 'sequenceDiagram\n  A->>B: hi',
    'any ```mermaid fence imports as a diagram, its source kept whatever kind it is')
  const code = parseNote('```js\nconst a = 1\n```\n', 'x').blocks
  ok(code[0]?.type === 'code', 'other fences are still code blocks')
  const evil = parseNote('```mermaid\ngraph TD\n  A["</script><script>alert(1)</script>"]\n```\n', 'x').blocks[0]
  ok(evil?.type === 'diagram' && !/<script/i.test(evil.html ?? '') && diagramSource(evil.html).includes('<script>alert(1)</script>'),
    'a hostile fence is stored escaped: no tag reaches the html, the text is all there')
}

// ---- 6. the deck --------------------------------------------------------------------
section('6. page → slides deck')
{
  const two = 'flowchart LR\n  A[One] --> B{Two}\n  B -->|yes| C((Three))\n  subgraph G [Group]\n    C\n  end\n  style A fill:#ffcc00\n  style B fill:tomato'
  const doc: SpacesDoc = {
    format: 'bento/spaces', version: 1, docId: 'd', title: 'T', theme: defaultTheme(),
    pages: [{ id: 'p', title: 'Deck', blocks: [
      { id: 'h', type: 'h1', html: 'Flow' },
      { id: 'd1', type: 'diagram', html: diagramHtml(two) },
      { id: 'h2', type: 'h1', html: 'Again' },
      { id: 'd2', type: 'diagram', html: diagramHtml(two + '\n  A -- \n') },
      { id: 'h3', type: 'h1', html: 'Other' },
      { id: 'd3', type: 'diagram', html: diagramHtml('pie title Pets\n  "Dogs" : 386') },
      { id: 'd4', type: 'diagram', html: '' },
    ] }],
  } as SpacesDoc
  const out = pageToDeck(doc, 'p', { docId: 'deck', now: '2026-01-01T00:00:00Z' })
  const flow = out.doc.slides.filter((s) => s.elements.some((e) => e.type === 'shape' && (e as { from?: unknown }).from))
  ok(flow.length === 2, `each flowchart is a slide of its own (${flow.length})`)
  const s1 = flow[0]
  const ids = new Set(s1.elements.map((e) => e.id))
  const conns = s1.elements.filter((e) => e.type === 'shape' && ((e as { from?: unknown }).from || (e as { to?: unknown }).to)) as Array<{ from?: { el: string }; to?: { el: string } }>
  ok(conns.length === 2 && conns.every((c) => ids.has(c.from!.el) && ids.has(c.to!.el)), 'every connector\'s from/to names an element on its own slide')
  const nodeShapes = s1.elements.filter((e) => e.type === 'shape' && !(e as { from?: unknown }).from && (e as { shape: string }).shape !== 'line' && !/rule|accent/.test(e.id))
  ok(nodeShapes.length >= 4, `the nodes are shapes (and the group a rect), not a picture (${nodeShapes.length})`)
  ok(!s1.elements.some((e) => e.type === 'image'), 'no image of a diagram anywhere')
  const all = out.doc.slides.flatMap((s) => s.elements.map((e) => e.id))
  ok(new Set(all).size === all.length, `ids are unique across the whole deck, two diagrams naming A included (${all.length})`)
  const fills = s1.elements.filter((e) => e.type === 'shape').map((e) => (e as { fill: string }).fill)
  ok(fills.includes('#ffcc00') && !fills.includes('tomato'), 'an author\'s hex colour travels; a colour name slides would refuse becomes the palette\'s')
  const inSlide = (e: { type: string; x: number; y: number; w: number; h: number; shape?: string }) =>
    (e.type === 'shape' && e.shape === 'line') || (e.x >= 0 && e.y >= 0 && e.x + e.w <= 1280 + 0.5 && e.y + e.h <= 720 + 0.5)
  ok(s1.elements.every((e) => inSlide(e as never)),
    'the diagram is laid out inside the slide')
  const texts = s1.elements.filter((e) => e.type === 'text').map((e) => (e as { html: string }).html)
  ok(texts.includes('One') && texts.includes('yes'), 'node and edge labels are text elements')
  ok(out.notes.some((n) => n.code === 'diagram-partial') && out.notes.some((n) => n.code === 'diagram-source') && out.notes.some((n) => n.code === 'empty-block'),
    `a dropped line, an undrawable kind and an empty diagram are each reported (${out.notes.map((n) => n.code).join(', ')})`)
  const pie = out.doc.slides.find((s) => s.elements.some((e) => e.type === 'text' && /Dogs/.test((e as { html: string }).html)))
  ok(!!pie, 'a kind this app cannot draw travels as its source text')
  const loaded = slidesParseDoc(JSON.stringify(out.doc))
  const kept = loaded?.slides.flatMap((s) => s.elements) ?? []
  const keptConns = kept.filter((e) => e.type === 'shape' && (e as { from?: unknown }).from) as Array<{ from?: { el: string }; to?: { el: string } }>
  ok(!!loaded && loaded.slides.length === out.slides && keptConns.length === 4 && keptConns.every((c) => kept.some((e) => e.id === c.from!.el) && kept.some((e) => e.id === c.to!.el)),
    `bento/slides' own parseDoc loads the deck and keeps every connector attached (${keptConns.length})`)
}

// ---- 7. two people typing into one diagram ------------------------------------
section('7. collab: the source merges as text')
{
  type Doc = { pages: Array<{ id: string; blocks: Block[] }> } & Record<string, unknown>
  const base = (): Doc => JSON.parse(JSON.stringify({
    format: 'bento/spaces', version: 1, docId: 'd', title: 'T', theme: defaultTheme(),
    pages: [{ id: 'p', title: 'P', blocks: [{ id: 'dg', type: 'diagram', html: diagramHtml('flowchart LR\n  A[One] --> B[Two]') }] }],
  }))
  class Replica {
    doc = base()
    state: SyncEngineT
    shadow = ''
    constructor(actor: string) { this.state = new SyncEngine(actor, SPACES_SHAPE); this.state.adopt(this.doc as never); this.shadow = JSON.stringify(this.doc) }
    type(edit: (src: string) => string) {
      const b = this.doc.pages[0].blocks[0]
      b.html = diagramHtml(edit(diagramSource(b.html)))
      const ops = this.state.diff(JSON.parse(this.shadow), this.doc as never, { text: true })
      this.shadow = JSON.stringify(this.doc)
      return ops
    }
    receive(ops: unknown[]) { this.state.apply(this.doc as never, ops as never); this.shadow = JSON.stringify(this.doc) }
    get source() { return diagramSource(this.doc.pages[0].blocks[0].html) }
  }
  const a = new Replica('alice'), b = new Replica('bob')
  const oa = a.type((s) => s + '\n  B --> C[Three]')
  const ob = b.type((s) => s.replace('A[One]', 'A[One, renamed]'))
  a.receive(ob); b.receive(oa)
  ok(a.source === b.source && a.source.includes('A[One, renamed]') && a.source.includes('B --> C[Three]'),
    `two people editing different lines at once converge with both edits (${JSON.stringify(a.source)})`)
  const oa2 = a.type((s) => s.replace('[Three]', '[Three!]'))
  const ob2 = b.type((s) => s.replace('[Three]', '[Three?]'))
  a.receive(ob2); b.receive(oa2)
  ok(a.source === b.source && /Three[!?][!?]/.test(a.source), `…and typing on the SAME line merges character by character, not last-writer-wins (${JSON.stringify(a.source.split('\n').pop())})`)
  ok(diagramModel(a.source).issues.filter((i) => i.error).length === 0 && diagramModel(a.source).labels.length === 3, 'the merged source still draws')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) { console.log(`${failures} FAILED`); process.exit(1) }
