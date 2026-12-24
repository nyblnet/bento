// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw: reading Mermaid flowcharts.  node scripts/test-draw-mermaid.ts
//
// Pasted text is untrusted, and an importer's quiet failures are the bad ones:
// a link that vanishes, a label that turns into markup, a line it could not
// read and did not say so. This rig holds:
//
//   1. WHAT A FLOWCHART BECOMES. A table of the syntax (headers, directions,
//      every bracket shape, quoted and markdown labels, each kind of link and
//      its label, chains, fan-out with &, subgraphs) against kinds, labels and
//      connectors.
//   2. WHAT IS LOST IS SAID: styles, classes, clicks, link styles, settings,
//      shapes drawn another way, and lines it could not read, quoted as text.
//   3. ONLY DATA COMES OUT. Labels are plain text (<br> is a line break, a
//      <script> stays characters), ids are ours, and the result passes the
//      app's own loader with nothing to repair.
//   4. LAID OUT. Shapes in one subgraph do not overlap, a frame holds its
//      members, frames are behind, links run forward with facing sides, and
//      the same text gives the same drawing.
//   5. HOSTILE TEXT: too long, too many nodes or links, deep nesting,
//      unbalanced brackets and long runs of one character are refused or
//      read, quickly, and never throw anything but the importer's own error.
//
// Node 22+; no DOM.

import { looksLikeMermaid, MAX_DEPTH, MAX_LINKS, MAX_NODES, MAX_TEXT, MermaidError, readMermaid, type MermaidImport } from '../draw/src/io/mermaid.ts'
import { FORMAT, ROUTER, VERSION, isEdge, isShape, parseDoc, type Edge, type Item, type Shape } from '../draw/src/model.ts'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const eq = (a: unknown, b: unknown, m: string): void => ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`}`)
const H = (s: string): void => console.log(`\n=== ${s} ===`)

const minter = () => { let n = 0; return (p: string): string => `${p}${++n}` }
const read = (text: string): MermaidImport => readMermaid(text, { mint: minter() })
const shapes = (r: MermaidImport): Shape[] => r.items.filter(isShape).filter((s) => s.kind !== 'frame')
const edges = (r: MermaidImport): Edge[] => r.items.filter(isEdge)
const byText = (r: MermaidImport, text: string): Shape | undefined => r.items.filter(isShape).find((s) => s.text === text)
const lostOf = (r: MermaidImport): Record<string, number> => Object.fromEntries(r.lost.map((l) => [l.code, l.n]))
/** each link as "from-label → to-label" */
const links = (r: MermaidImport): string[] => edges(r).map((e) => {
  const t = (id?: string): string => r.items.find((i) => i.id === id)?.text ?? '?'
  return `${t(e.from.el)}>${t(e.to.el)}${e.text ? `|${e.text}` : ''}`
})
const refusal = (text: string): string => { try { read(text); return 'read' } catch (e) { return e instanceof MermaidError ? e.code : `threw ${String(e)}` } }

// ─────────────────────────────────────────────────────────────────────────
H('recognising a paste')
{
  const yes = ['flowchart TD\nA-->B', 'graph LR;A-->B', 'graph\nA', '\ufeff%% a note\n\nflowchart\n  A', '---\ntitle: T\n---\nflowchart LR\nA', '%%{init: {"theme":"dark"}}%%\ngraph TD\nA', '  flowchart BT\n']
  const no = ['graph paper is cheap', 'flowcharts are fun\nA-->B', 'sequenceDiagram\nA->>B: hi', 'A --> B', '', 'grapH TD', '{"__bento":"draw-clip"}', 'flowchart TD A-->B']
  ok(yes.every(looksLikeMermaid), `a flowchart header, after comments, settings and front matter, is Mermaid (${yes.filter((x) => !looksLikeMermaid(x)).map((x) => JSON.stringify(x)).join(' ')})`)
  ok(no.every((x) => !looksLikeMermaid(x)), `ordinary text, and other Mermaid diagrams, are not (${no.filter(looksLikeMermaid).map((x) => JSON.stringify(x)).join(' ')})`)
  eq(refusal('sequenceDiagram\nA->>B: hi'), 'not-flowchart', 'another kind of Mermaid diagram is refused, as not a flowchart')
  eq(refusal('flowchart TD\n%% nothing\n'), 'empty', 'a flowchart with nothing in it is refused, as empty')
}

H('1. what a flowchart becomes')
{
  const cases: Array<[string, string, string]> = [
    ['A[Rectangle]', 'process', 'Rectangle'], ['A(Rounded)', 'round', 'Rounded'], ['A([Stadium])', 'terminator', 'Stadium'],
    ['A[[Subroutine]]', 'predefined', 'Subroutine'], ['A[(Database)]', 'database', 'Database'], ['A((Circle))', 'ellipse', 'Circle'],
    ['A(((Double)))', 'ellipse', 'Double'], ['A{Decision}', 'decision', 'Decision'], ['A{{Hexagon}}', 'hexagon', 'Hexagon'],
    ['A>Asymmetric]', 'process', 'Asymmetric'], ['A[/In out/]', 'data', 'In out'], ['A[\\Back\\]', 'data', 'Back'],
    ['A[/Trapezoid\\]', 'trapezoid', 'Trapezoid'], ['A[\\Manual/]', 'manualop', 'Manual'], ['A', 'process', 'A'],
    ['A["Quoted [brackets] (and) {braces}"]', 'process', 'Quoted [brackets] (and) {braces}'],
    ['A["`**Bold** and *it*`"]', 'process', 'Bold and it'], ['A[one<br>two<br/>three]', 'process', 'one\ntwo\nthree'],
    ['A[say #quot;hi#quot; #35;1 &amp; more]', 'process', 'say "hi" #1 & more'],
    ['A@{ shape: cyl, label: "Store" }', 'database', 'Store'], ['A@{ shape: doc }', 'document', 'A'],
    ['A@{ shape: notch-pent, label: "Odd" }', 'process', 'Odd'], ['my-node.v2[Dotted id]', 'process', 'Dotted id'],
    ['Ünïcode[Ü]', 'process', 'Ü'],
  ]
  const bad: string[] = []
  for (const [src, kind, label] of cases) {
    const r = read(`flowchart TD\n  ${src}`)
    const s = shapes(r)
    if (s.length !== 1 || s[0].kind !== kind || s[0].text !== label) bad.push(`${src} → ${JSON.stringify(s.map((x) => [x.kind, x.text]))}`)
  }
  ok(bad.length === 0, `${cases.length - bad.length} of ${cases.length} node shapes and labels read as their nearest kind ${bad.join('; ')}`)

  const linkCases: Array<[string, Partial<Edge> & { label?: string }]> = [
    ['A-->B', {}], ['A --- B', { end: 'none' }], ['A-.->B', { dash: 'dashed' }], ['A -.- B', { dash: 'dashed', end: 'none' }],
    ['A ==> B', { sw: 3 }], ['A === B', { sw: 3, end: 'none' }], ['A --o B', { end: 'dot' }], ['A --x B', { end: 'bar' }],
    ['A <--> B', { start: 'arrow' }], ['A o--o B', { start: 'dot', end: 'dot' }], ['A ----> B', {}], ['A -...-> B', { dash: 'dashed' }],
    ['A -->|yes| B', { label: 'yes' }], ['A -- no --> B', { label: 'no' }], ['A -. maybe .-> B', { label: 'maybe', dash: 'dashed' }],
    ['A == sure ==> B', { label: 'sure', sw: 3 }], ['A -->|"quoted | pipe"| B', { label: 'quoted | pipe' }], ['A-- text ---B', { label: 'text', end: 'none' }],
    ['A e1@--> B', {}],
  ]
  const badL: string[] = []
  for (const [src, want] of linkCases) {
    const r = read(`graph LR\n${src}`)
    const es = edges(r)
    const e = es[0]
    const got = e ? { end: e.end, start: e.start, dash: e.dash, sw: e.sw, label: e.text } : null
    const exp = { end: want.end, start: want.start, dash: want.dash, sw: want.sw, label: want.label }
    if (es.length !== 1 || JSON.stringify(got) !== JSON.stringify(exp) || shapes(r).length !== 2) badL.push(`${src} → ${JSON.stringify(got)} want ${JSON.stringify(exp)}`)
  }
  ok(badL.length === 0, `${linkCases.length - badL.length} of ${linkCases.length} kinds of link read with their tips, dashes, weight and label ${badL.join('; ')}`)
  const hidden = read('graph LR\nA ~~~ B')
  ok(edges(hidden).length === 0 && shapes(hidden).length === 2 && shapes(hidden)[1].x > shapes(hidden)[0].x, 'an invisible link draws nothing and still places its ends in order')

  const chain = read('flowchart LR\n  A --> B --> C')
  eq(links(chain), ['A>B', 'B>C'], 'a chain makes a link per step')
  const fan = read('flowchart TD\n  A & B --> C & D')
  eq(links(fan), ['A>C', 'A>D', 'B>C', 'B>D'], '& fans out on both sides')
  const decl = read('graph TD\n  A[First] --> B\n  A --> C\n  B[Second]')
  eq(shapes(decl).map((s) => s.text), ['First', 'Second', 'C'], 'a node keeps the label given where it is declared, wherever that is')
  const semi = read('graph TD;A-->B;B-->C;')
  eq(links(semi), ['A>B', 'B>C'], 'statements may be separated by semicolons on the header line')

  const sub = read([
    'flowchart TB', '  c1-->a2', '  subgraph one', '    a1-->a2', '  end', '  subgraph two [The second]', '    direction LR', '    b1-->b2', '  end',
    '  subgraph "Quoted title"', '    q1', '  end', '  one --> two', '  c1 --> b1',
  ].join('\n'))
  const frames = sub.items.filter((i): i is Shape => i.kind === 'frame')
  eq(frames.map((f) => f.text), ['one', 'The second', 'Quoted title'], 'subgraphs become frames, titled')
  const inFrame = (s: Shape | undefined, f: Shape | undefined): boolean => !!s && !!f && s.x >= f.x && s.y >= f.y && s.x + s.w <= f.x + f.w && s.y + s.h <= f.y + f.h
  ok(inFrame(byText(sub, 'a1'), frames[0]) && inFrame(byText(sub, 'a2'), frames[0]) && inFrame(byText(sub, 'b1'), frames[1]) && !inFrame(byText(sub, 'c1'), frames[0]),
    'a frame is sized around its members; a2, named outside first, moves into the subgraph that names it; c1 stays out')
  ok(byText(sub, 'b2')!.x > byText(sub, 'b1')!.x && byText(sub, 'b2')!.y === byText(sub, 'b1')!.y, 'a subgraph\'s own direction is followed inside it')
  const fe = edges(sub).find((e) => e.from.el === frames[0].id)
  ok(!!fe && fe.to.el === frames[1].id, 'a link between subgraphs joins their frames')
  ok(sub.items.findIndex((i) => i.kind !== 'frame') > sub.items.findLastIndex((i) => i.kind === 'frame') && sub.frames === 3, 'frames come first, behind everything')
  const nested = read('flowchart TD\nsubgraph outer\n  subgraph inner\n    x\n  end\n  y\nend')
  const [outer, inner] = nested.items.filter((i): i is Shape => i.kind === 'frame')
  ok(inFrame(inner, outer) && inFrame(byText(nested, 'x'), inner) && inner.y - outer.y >= 24, 'a nested subgraph sits inside its parent, with room above for its title')
}

H('2. what is lost is said')
{
  const r = read([
    '---', 'title: With settings', 'config:', '  theme: dark', '---',
    'flowchart LR', '%%{init: {"flowchart": {"curve": "basis"}}}%%',
    'A:::hot --> B', 'classDef hot fill:#f96', 'class B hot', 'style A stroke:#333', 'linkStyle 0 stroke:#f00',
    'click A "https://example.test" _blank', 'click B call doIt()', 'accTitle: Title', 'accDescr { long', 'description }',
    'C>Flag] --x D', 'this is not mermaid at all', 'E[unclosed --> F', 'G e9@--> H',
  ].join('\n'))
  const l = lostOf(r)
  eq([l.config, l.style, l['link-style'], l.click, l.accessibility, l.shape, l.tip, l.line, l['edge-id']], [2, 4, 1, 2, 2, 1, 1, 2, 1],
    'settings, styles and classes, link styles, clicks, accessibility text, a flag shape, an x tip, two unreadable lines and an edge name are each counted')
  const lines = r.lost.find((x) => x.code === 'line')!.names
  ok(lines.includes('this is not mermaid at all') && lines.some((x) => x.startsWith('E[unclosed')), `the lines it could not read are quoted (${JSON.stringify(lines)})`)
  ok(!shapes(r).some((s) => s.text === 'this' || s.text === 'E' || s.text === 'F'), 'a line that could not be read adds nothing')
  ok(!JSON.stringify(r.items).includes('example.test') && !JSON.stringify(r.items).includes('doIt'), 'a click\'s address and callback are nowhere in the drawing')
}

H('3. only data comes out')
{
  const r = read('flowchart TD\n  A["<script>alert(1)</script><img src=x onerror=alert(2)>"] --> B[<b>bold</b> <i>it</i>]\n  B -->|"<svg onload=alert(3)>"| C\n  subgraph S["<iframe src=https://example.test>"]\n  C\n  end')
  const a = shapes(r)[0], b = shapes(r)[1]
  ok(a.text === '<script>alert(1)</script><img src=x onerror=alert(2)>', `markup in a label stays characters (${JSON.stringify(a.text)})`)
  ok(b.text === 'bold it' && lostOf(r)['label-format'] === 1, `formatting tags are dropped, and said (${JSON.stringify(b.text)})`)
  ok(edges(r).some((e) => e.text === '<svg onload=alert(3)>') && r.items.find((i) => i.kind === 'frame')!.text === '<iframe src=https://example.test>', 'a link label and a frame title are text too')
  const keys = new Set<string>()
  for (const it of r.items) for (const k of Object.keys(it)) keys.add(k)
  eq([...keys].sort(), ['end', 'from', 'h', 'id', 'kind', 'text', 'to', 'w', 'x', 'y'].filter((k) => k !== 'end'), 'an item carries only the keys this importer writes')
  const ids = new Set(r.items.map((i) => i.id))
  ok(ids.size === r.items.length && [...ids].every((id) => /^[se]\d+$/.test(id)), 'every id is minted here, none is the text\'s own')
  const big = read('flowchart LR\nA[Start] --> B{OK?}\nB -->|yes| C([Done])\nB -->|no| A\nsubgraph G [Group]\nC\nend')
  const doc = { format: FORMAT, version: VERSION, docId: 'x', title: 't', router: ROUTER, pages: [{ id: 'p', name: 'P', shapes: big.items }] }
  const parsed = parseDoc(JSON.stringify(doc))
  ok(parsed.ok && parsed.repaired.length === 0 && JSON.stringify(parsed.doc.pages[0].shapes) === JSON.stringify(big.items), `the result passes the app's own loader with nothing to repair (${parsed.ok ? parsed.repaired.join(',') : parsed.err})`)
  const ctl = read('flowchart TD\nA[a\u0001b\u007fc #0; #7; #55296; #128512;]')
  eq(shapes(ctl)[0].text, 'abc #0; #7; #55296; 😀', 'control characters are dropped, and an entity that names one is left as written')
}

H('4. laid out')
{
  const r = read('flowchart TD\n  A --> B & C & D\n  B --> E\n  C --> E\n  D --> F\n  E --> G\n  F --> G\n  G --> A')
  const s = shapes(r)
  const hits: string[] = []
  for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) {
    const a = s[i], b = s[j]
    if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) hits.push(`${a.text}/${b.text}`)
  }
  ok(hits.length === 0, `no two shapes overlap (${hits.join(', ')})`)
  ok(byText(r, 'A')!.y < byText(r, 'B')!.y && byText(r, 'B')!.y < byText(r, 'E')!.y && byText(r, 'E')!.y < byText(r, 'G')!.y, 'top to bottom, the layers follow the links (the link back to A is drawn, laid out turned round)')
  const fwd = edges(r).filter((e) => e.from.side)
  ok(fwd.length === edges(r).length - 1 && fwd.every((e) => e.from.side === 'bottom' && e.to.side === 'top'), `links that run forward leave the bottom and enter the top; the one back rides the outline (${fwd.length} of ${edges(r).length})`)
  ok(r.items.every((i) => !isShape(i) || (Number.isInteger(i.x) && Number.isInteger(i.y) && i.x >= 0 && i.y >= 0)), 'every corner is a whole pixel, from (0, 0)')
  ok(JSON.stringify(read('flowchart LR\nA-->B\nB-->C\nC-->A').items) === JSON.stringify(read('flowchart LR\nA-->B\nB-->C\nC-->A').items), 'the same text gives the same drawing')
  const wide = read('flowchart LR\nA[This is a much longer label that should make its box wider than the default one, and then, once it is as wide as a box may be, taller too]')
  ok(shapes(wide)[0].w > 150 && shapes(wide)[0].w <= 280 && shapes(wide)[0].h > 72, `a long label widens its box up to a limit, then wraps taller (${shapes(wide)[0].w}×${shapes(wide)[0].h})`)
  eq([r.w, r.h].every((v) => v > 0), true, 'the bounds are reported')
}

H('5. hostile text')
{
  const timed = (name: string, text: string, want: string): void => {
    const t0 = performance.now()
    const got = refusal(text)
    const ms = performance.now() - t0
    ok(got === want && ms < 3000, `${name}: ${got} in ${ms.toFixed(0)} ms`)
  }
  timed('longer than the limit', `flowchart TD\n${'A-->B\n'.repeat(MAX_TEXT / 6 + 10)}`, 'too-big')
  timed('more nodes than the limit', `flowchart TD\n${Array.from({ length: MAX_NODES + 1 }, (_, i) => `n${i}`).join('\n')}`, 'too-big')
  timed('more links than the limit, by fan-out', `flowchart TD\n${Array.from({ length: 101 }, (_, i) => `a${i}`).join(' & ')} --> ${Array.from({ length: 101 }, (_, i) => `b${i}`).join(' & ')}`, 'too-big')
  ok(MAX_LINKS === 10_000, 'the link limit is the documented one')
  timed('subgraphs nested 200 deep', `flowchart TD\n${'subgraph s\n'.replace('s', 'x').repeat(1).slice(0, 0)}${Array.from({ length: 200 }, (_, i) => `subgraph g${i}`).join('\n')}\nleaf\n${'end\n'.repeat(200)}`, 'read')
  const deep = read(`flowchart TD\n${Array.from({ length: 60 }, (_, i) => `subgraph g${i}`).join('\n')}\nleaf\n${'end\n'.repeat(60)}after`)
  ok(deep.frames === MAX_DEPTH && deep.lost.some((l) => l.code === 'nesting' && l.n === 60 - MAX_DEPTH) && !!byText(deep, 'after'), `past ${MAX_DEPTH} levels subgraphs are flattened and said, and the lines after are still read`)
  for (const [name, body] of [
    ['a run of opening brackets', '['.repeat(400_000)], ['a run of dashes', 'A ' + '-'.repeat(400_000)], ['a run of quotes', 'A["' + '"'.repeat(400_000)],
    ['a run of less-than signs', 'A[' + '<'.repeat(400_000) + ']'], ['a run of hashes', 'A[' + '#'.repeat(400_000) + ']'], ['a run of pipes', 'A-->|' + '|'.repeat(400_000)],
    ['unbalanced brackets on many lines', 'A[(x\n'.repeat(80_000)], ['a run of subgraph ends', 'end\n'.repeat(200_000) + 'A'],
    ['a run of percent signs', '%%{' + '%'.repeat(400_000)], ['blank front matter that never ends', '---\n' + 'x\n'.repeat(200_000)],
    ['a markdown string that never closes', 'A["`' + 'x\n'.repeat(200_000)], ['a run of ampersands', 'A' + ' & A'.repeat(100_000)],
    // each of these, on every line, once searched to the end of the text
    ['markdown strings that never close, on every line', 'A["`x\n'.repeat(100_000)], ['labelled links that never close, on every line', 'A -- x\n'.repeat(100_000)],
    ['pipe labels that never close, on every line', 'A-->|x\n'.repeat(100_000)], ['quoted slants that never close, on every line', 'A[/"x\n'.repeat(100_000)],
    ['quotes that never close, on every line', 'A["x\n'.repeat(100_000)], ['shapes that never close, on every line', 'A@{ shape\n'.repeat(80_000)],
  ] as Array<[string, string]>) {
    const text = name.startsWith('blank front') ? body : `flowchart TD\n${body}`
    const t0 = performance.now()
    let res: string
    try { const r = readMermaid(text, { mint: minter() }); res = `read ${r.nodes} nodes, ${r.lost.map((l) => `${l.code}:${l.n}`).join(' ')}` } catch (e) { res = e instanceof MermaidError ? `refused ${e.code}` : `THREW ${String(e).slice(0, 80)}` }
    const ms = performance.now() - t0
    ok(!res.startsWith('THREW') && ms < 3000, `${name}: ${res} (${ms.toFixed(0)} ms)`)
  }
  let threw = ''
  for (const v of [null, undefined, 42, {}, 'flowchart', 'flowchart TD\n'] as unknown[]) {
    try { readMermaid(v as string) } catch (e) { if (!(e instanceof MermaidError)) threw += String(e) }
  }
  ok(threw === '', `nonsense input is refused with the importer's own error (${threw})`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
