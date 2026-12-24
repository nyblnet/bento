// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Read a Mermaid flowchart: text in, laid-out bento/draw items out, and a list
// of what could not be carried. The rules are draw.io's (docs/DECISIONS.md,
// "how an imported drawing is read"):
//
//   - The text is untrusted, and only data comes out. Items are built FROM
//     EMPTY: a known kind, plain-text labels, our own ids, and numbers this
//     file computed. A label is never HTML: <br> becomes a line break, a few
//     formatting tags are dropped (and said), and any other '<' stays a
//     character, drawn as one.
//   - No regular expression runs over the whole text. A small cursor reads it
//     once, left to right; the few patterns used look at a short slice.
//   - Bounds are counts: the text's length, nodes, links, subgraphs, nesting
//     and label length. Past a count the import is refused whole, except
//     nesting, which is flattened and said.
//   - What is lost is listed, never silent: styles, classes, clicks, link
//     styles, configuration, shapes this app draws another way, and any line
//     it could not read, quoted as text.
//
// Laid out by layout.ts, one subgraph at a time from the inside out: a
// subgraph becomes a frame around its own laid-out contents, and takes part in
// its parent's layout as one box. The result starts at (0, 0); the caller
// moves it where it belongs.
//
// No DOM: scripts/test-draw-mermaid.ts runs this code under node.

import { kindOf, textBoxOf } from '../kinds.ts'
import { uid, type Edge, type End, type Item, type Shape, type Side, type Tip } from '../model.ts'
import { estimate, LINE_HEIGHT, wrapLines, type Measure } from '../svg.ts'
import { layered, type Dir, type LEdge, type LNode } from '../layout.ts'

export const MAX_TEXT = 1_000_000
export const MAX_NODES = 5_000
export const MAX_LINKS = 10_000
export const MAX_SUBGRAPHS = 1_000
export const MAX_DEPTH = 24
export const MAX_LABEL = 2_000

export class MermaidError extends Error {
  /** not-flowchart: Mermaid, but not a flowchart; too-big: past a count;
   *  empty: nothing to draw */
  code: 'not-flowchart' | 'too-big' | 'empty'
  constructor(code: MermaidError['code']) {
    super(code)
    this.code = code
  }
}

export type MermaidLostCode =
  | 'style' | 'link-style' | 'click' | 'config' | 'shape' | 'tip' | 'label-format' | 'label-long'
  | 'line' | 'nesting' | 'accessibility' | 'edge-id'

/** Something the drawing could not carry, how many times, and (for `shape`
 *  and `line`) the text's own words: only ever shown as text. */
export interface MermaidLost { code: MermaidLostCode; n: number; names: string[] }

export interface MermaidImport {
  /** frames first (outer before inner), then shapes, then connectors */
  items: Item[]
  nodes: number
  links: number
  frames: number
  /** the bounds of the items, from (0, 0) */
  w: number
  h: number
  lost: MermaidLost[]
}

class Losses {
  private by = new Map<MermaidLostCode, { n: number; names: Set<string> }>()
  add(code: MermaidLostCode, name?: string): void {
    let e = this.by.get(code)
    if (!e) this.by.set(code, (e = { n: 0, names: new Set() }))
    e.n++
    if (name && e.names.size < 12) e.names.add(name.trim().slice(0, 60))
  }
  list(): MermaidLost[] { return [...this.by].map(([code, e]) => ({ code, n: e.n, names: [...e.names] })) }
  /** take another's entries: a statement's losses count once it is read */
  merge(o: Losses): void {
    for (const [code, e] of o.by) {
      let m = this.by.get(code)
      if (!m) this.by.set(code, (m = { n: 0, names: new Set() }))
      m.n += e.n
      for (const n of e.names) if (m.names.size < 12) m.names.add(n)
    }
  }
}

// ─────────────────────────────────────────────────────────── recognising

/** Where the diagram starts: past a byte-order mark, blank lines, `%%`
 *  comments and directives, and YAML front matter. -1 if it never does. */
function bodyStart(text: string): { at: number; config: boolean } {
  let config = false
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0
  let first = true
  while (i < text.length) {
    // one line
    let e = text.indexOf('\n', i)
    if (e < 0) e = text.length
    const line = text.slice(i, Math.min(e, i + 400)).trim()
    if (first && line === '---') {
      // front matter, up to the next line that is only ---
      let j = e + 1
      for (;;) {
        if (j >= text.length) return { at: -1, config }
        let k = text.indexOf('\n', j)
        if (k < 0) k = text.length
        if (text.slice(j, k).trim() === '---') { i = k + 1; break }
        j = k + 1
      }
      first = false
      config = true
      continue
    }
    first = false
    if (line === '') { i = e + 1; continue }
    if (line.startsWith('%%{')) {
      const close = text.indexOf('}%%', i)
      if (close < 0) return { at: -1, config }
      i = close + 3
      config = true
      continue
    }
    if (line.startsWith('%%')) { i = e + 1; continue }
    return { at: i + (text.slice(i, e).length - text.slice(i, e).trimStart().length), config }
  }
  return { at: -1, config }
}

const HEADER = /^(flowchart|graph|flowchart-elk)(?:[ \t]+(TD|TB|BT|RL|LR|td|tb|bt|rl|lr))?[ \t]*(?:;|\r?\n|$)/

/** Text that is a Mermaid flowchart, as a paste is judged: `flowchart` or
 *  `graph` (and an optional direction) alone on its first line. "graph paper
 *  is cheap" is not one. */
export function looksLikeMermaid(text: string): boolean {
  if (typeof text !== 'string' || !text) return false
  const { at } = bodyStart(text.slice(0, 64 * 1024))
  return at >= 0 && HEADER.test(text.slice(at, at + 64))
}

// ─────────────────────────────────────────────────────────────── labels

const FORMAT_TAGS = new Set(['b', 'i', 'u', 's', 'em', 'strong', 'span', 'font', 'sub', 'sup', 'small', 'big', 'code', 'a', 'mark', 'del', 'ins', 'p', 'div'])
const NAMED: Record<string, string> = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", nbsp: ' ', '#39': "'" }

/** A Mermaid label as plain text. */
export function labelText(raw: string, lost: Losses): string {
  let s = raw
  if (s.length > MAX_LABEL * 4) { s = s.slice(0, MAX_LABEL * 4); lost.add('label-long') }
  let flattened = false
  // a markdown string: `...`
  if (s.length >= 2 && s.startsWith('`') && s.endsWith('`')) {
    const inner = s.slice(1, -1)
    const plain = inner.replace(/\*\*|__|\*/g, '')
    if (plain !== inner) flattened = true
    s = plain.replace(/[ \t]*\n[ \t]*/g, '\n')
  }
  let out = ''
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '<') {
      // a tag is looked at in a short slice, and only these come out
      const m = /^<(\/?)([a-zA-Z]{1,8})((?:\s[^<>]{0,200})?)\s*(\/?)>/.exec(s.slice(i, i + 240))
      if (m) {
        const tag = m[2].toLowerCase()
        if (tag === 'br') { out += '\n'; i += m[0].length - 1; continue }
        if (FORMAT_TAGS.has(tag)) { flattened = true; i += m[0].length - 1; continue }
      }
      out += c
      continue
    }
    if (c === '#' || c === '&') {
      // #quot; #35; &amp; &#39;
      const m = /^[#&](#?[a-zA-Z0-9]{1,8});/.exec(s.slice(i, i + 12))
      if (m) {
        const name = m[1]
        let ch: string | undefined
        if (Object.hasOwn(NAMED, name)) ch = NAMED[name]
        else if (/^#?\d{1,7}$/.test(name)) {
          const cp = Number(name.replace('#', ''))
          if (cp >= 0x20 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) && cp !== 0x7f) ch = String.fromCodePoint(cp)
        }
        if (ch !== undefined) { out += ch; i += m[0].length - 1; continue }
      }
    }
    // control characters other than a line break are dropped
    const code = c.charCodeAt(0)
    if ((code < 0x20 && c !== '\n') || code === 0x7f) continue
    out += c
  }
  if (flattened) lost.add('label-format')
  out = out.split('\n').map((l) => l.trim()).join('\n').trim()
  if (out.length > MAX_LABEL) { out = out.slice(0, MAX_LABEL); lost.add('label-long') }
  return out
}

// ───────────────────────────────────────────────────────────────── shapes

/** The classic bracket shapes: opener, closer, kind, and what was lost. Longest
 *  opener first. */
const BRACKETS: ReadonlyArray<[string, string, string, string?]> = [
  ['(((', ')))', 'ellipse', 'double circle'],
  ['((', '))', 'ellipse'],
  ['([', '])', 'terminator'],
  ['[[', ']]', 'predefined'],
  ['[(', ')]', 'database'],
  ['{{', '}}', 'hexagon'],
  ['[', ']', 'process'],
  ['(', ')', 'round'],
  ['{', '}', 'decision'],
  ['>', ']', 'process', 'asymmetric'],
]

/** The names of the `@{ shape: … }` syntax and the kinds they become. */
const SHAPE_NAMES: ReadonlyMap<string, string> = new Map([
  ['rect', 'process'], ['proc', 'process'], ['process', 'process'], ['rectangle', 'process'],
  ['rounded', 'round'], ['event', 'round'],
  ['stadium', 'terminator'], ['terminal', 'terminator'], ['pill', 'terminator'],
  ['fr-rect', 'predefined'], ['subprocess', 'predefined'], ['subproc', 'predefined'], ['framed-rectangle', 'predefined'], ['subroutine', 'predefined'],
  ['cyl', 'database'], ['db', 'database'], ['database', 'database'], ['cylinder', 'database'],
  ['circle', 'ellipse'], ['circ', 'ellipse'],
  ['diam', 'decision'], ['decision', 'decision'], ['diamond', 'decision'], ['question', 'decision'],
  ['hex', 'hexagon'], ['hexagon', 'hexagon'], ['prepare', 'preparation'],
  ['lean-r', 'data'], ['lean-right', 'data'], ['in-out', 'data'],
  ['trap-b', 'trapezoid'], ['priority', 'trapezoid'], ['trapezoid', 'trapezoid'], ['trapezoid-bottom', 'trapezoid'],
  ['trap-t', 'manualop'], ['manual', 'manualop'], ['inv-trapezoid', 'manualop'], ['trapezoid-top', 'manualop'],
  ['doc', 'document'], ['document', 'document'], ['docs', 'documents'], ['documents', 'documents'],
  ['st-doc', 'documents'], ['stacked-document', 'documents'],
  ['delay', 'delay'], ['half-rounded-rectangle', 'delay'],
  ['sl-rect', 'manual'], ['manual-input', 'manual'], ['sloped-rectangle', 'manual'],
  ['text', 'text'], ['cloud', 'cloud'], ['comment', 'note'], ['brace', 'note'],
  ['das', 'storeddata'], ['stored-data', 'storeddata'], ['bow-rect', 'storeddata'],
  ['win-pane', 'internal'], ['internal-storage', 'internal'], ['window-pane', 'internal'],
  ['curv-trap', 'display'], ['display', 'display'], ['curved-trapezoid', 'display'],
  ['tri', 'triangle'], ['triangle', 'triangle'], ['extract', 'triangle'],
  ['f-circ', 'endstate'], ['filled-circle', 'endstate'], ['junction', 'endstate'],
  ['sm-circ', 'onpage'], ['small-circle', 'onpage'], ['start', 'onpage'],
])

// ──────────────────────────────────────────────────────────────── parsing

interface MNode { id: string; label: string; kind: string; order: number; scope: Scope | null; seenIn: boolean }
interface Scope { id: string; title: string; dir: Dir | null; parent: Scope | null; order: number; depth: number; nodes: MNode[]; kids: Scope[] }
interface MLink { from: string; to: string; text: string; start: Tip; end: Tip; dash: 'solid' | 'dashed'; thick: boolean; hidden: boolean }

const DIRS: Record<string, Dir> = { TD: 'TB', TB: 'TB', BT: 'BT', LR: 'LR', RL: 'RL' }
const isIdChar = (c: string | undefined): boolean => !!c && /[\p{L}\p{N}_]/u.test(c)

class Reader {
  i = 0
  readonly s: string
  constructor(s: string) { this.s = s }
  get c(): string { return this.s[this.i] ?? '' }
  /** spaces and tabs only: a line break ends a statement */
  sp(): void { while (this.c === ' ' || this.c === '\t' || this.c === '\r') this.i++ }
  eos(): boolean { return this.i >= this.s.length || this.c === '\n' || this.c === ';' }
  /** to the end of the statement */
  rest(): string {
    const a = this.i
    while (!this.eos()) this.i++
    return this.s.slice(a, this.i)
  }
  /** to the end of the line, `;` included */
  line(): string {
    const a = this.i
    while (this.i < this.s.length && this.c !== '\n') this.i++
    return this.s.slice(a, this.i)
  }
  startsWith(t: string): boolean { return this.s.startsWith(t, this.i) }
  word(): string {
    const a = this.i
    while (/[A-Za-z]/.test(this.c)) this.i++
    return this.s.slice(a, this.i)
  }
}

class Fail extends Error {}

/** Parse and lay out. `measure` sizes labels (the canvas passes its own);
 *  `mint` makes ids (a rig passes a counter). Throws MermaidError. */
export function readMermaid(text: string, opts: { measure?: Measure; mint?: (prefix: string) => string } = {}): MermaidImport {
  if (typeof text !== 'string') throw new MermaidError('empty')
  if (text.length > MAX_TEXT) throw new MermaidError('too-big')
  const measure = opts.measure ?? estimate
  const mint = opts.mint ?? uid
  const lost = new Losses()
  const src = text.replace(/\r\n?/g, '\n')
  const { at, config } = bodyStart(src)
  if (at < 0) throw new MermaidError('empty')
  if (config) lost.add('config')
  const head = HEADER.exec(src.slice(at, at + 64))
  if (!head) throw new MermaidError('not-flowchart')

  const r = new Reader(src)
  r.i = at + head[0].length - (head[0].endsWith('\n') ? 1 : 0)
  const root: Scope = { id: '', title: '', dir: DIRS[(head[2] ?? 'TB').toUpperCase()] ?? 'TB', parent: null, order: 0, depth: 0, nodes: [], kids: [] }
  const nodes = new Map<string, MNode>()
  const scopes = new Map<string, Scope>()
  const links: MLink[] = []
  let order = 0
  let scope = root
  let pushedFlat = 0 // subgraphs past MAX_DEPTH, flattened: their `end`s close nothing

  const node = (id: string): MNode => {
    let n = nodes.get(id)
    if (!n) {
      if (nodes.size >= MAX_NODES) throw new MermaidError('too-big')
      n = { id, label: id, kind: 'process', order: order++, scope: null, seenIn: false }
      nodes.set(id, n)
    }
    // a node belongs to the first subgraph that names it
    if (scope !== root && !n.seenIn) {
      if (n.scope) n.scope.nodes.splice(n.scope.nodes.indexOf(n), 1)
      n.scope = scope; scope.nodes.push(n); n.seenIn = true
    } else if (!n.scope) { n.scope = root; root.nodes.push(n) }
    return n
  }

  // what a statement found, kept aside until all of it has been read: a line
  // that cannot be read adds nothing, and its losses are not counted
  let now = lost
  interface Ref { id: string; kind?: string; label?: string }

  /** where the line holding `i` ends */
  const eol = (i: number): number => { const k = r.s.indexOf('\n', i); return k < 0 ? r.s.length : k }
  /** the first `t` at or after `i` on the same line, or -1. Every search here
   *  stops at the line's end, so no line can cost the length of the text. */
  const onLine = (t: string, i: number): number => { const k = r.s.slice(i, eol(i)).indexOf(t); return k < 0 ? -1 : i + k }
  // a markdown string may run over lines; once a search for its closing
  // quote has failed from somewhere, it fails from anywhere after
  let quoteMiss = Infinity

  /** a quoted or bare label up to `close`; null when it never closes */
  const textUpTo = (close: string): string | null => {
    const s = r.s
    if (r.c === '"') {
      const md = s[r.i + 1] === '`'
      let j: number
      if (md) {
        if (r.i + 1 >= quoteMiss) return null
        j = s.indexOf('"', r.i + 1)
        if (j < 0) { quoteMiss = r.i + 1; return null }
      } else {
        j = onLine('"', r.i + 1)
        if (j < 0) return null
      }
      const inner = s.slice(r.i + 1, j)
      r.i = j + 1
      r.sp()
      if (!r.startsWith(close)) return null
      r.i += close.length
      return inner
    }
    const a = r.i
    for (; r.i < s.length; r.i++) {
      if (s[r.i] === '\n') return null
      if (s.startsWith(close, r.i)) { const inner = s.slice(a, r.i); r.i += close.length; return inner }
    }
    return null
  }

  /** [/…/] [\…\] [/…\] [\…/]: the closing slant decides */
  const slanted = (ref: Ref): boolean => {
    const save = r.i
    const lead = r.s[r.i + 1]
    r.i += 2
    let inner: string
    let tail: string
    if (r.c === '"') {
      const q = onLine('"', r.i + 1)
      if (q < 0) { r.i = save; return false }
      inner = r.s.slice(r.i + 1, q)
      r.i = q + 1
      r.sp()
      tail = r.c
      if ((tail !== '/' && tail !== '\\') || r.s[r.i + 1] !== ']') { r.i = save; return false }
      r.i += 2
    } else {
      const a = r.i
      while (r.i < r.s.length && r.c !== ']' && r.c !== '\n') r.i++
      if (r.c !== ']' || r.i - a < 1) { r.i = save; return false }
      tail = r.s[r.i - 1]
      if (tail !== '/' && tail !== '\\') { r.i = save; return false }
      inner = r.s.slice(a, r.i - 1)
      r.i++
    }
    ref.label = labelText(inner, now)
    if (lead === '/') ref.kind = tail === '/' ? 'data' : 'trapezoid'
    else if (tail === '/') ref.kind = 'manualop'
    else { ref.kind = 'data'; now.add('shape', 'parallelogram leaning left') }
    return true
  }

  /** a node reference with its optional shape and class */
  const nodeRef = (): Ref => {
    r.sp()
    const a = r.i
    while (r.i < r.s.length) {
      const c = r.c
      if (isIdChar(c)) { r.i++; continue }
      // a dash or dot inside an id, never the start of a link
      if ((c === '-' || c === '.') && isIdChar(r.s[r.i + 1]) && r.i > a) { r.i++; continue }
      break
    }
    const id = r.s.slice(a, r.i)
    if (!id) throw new Fail()
    const ref: Ref = { id }
    if (r.startsWith('@{')) {
      r.i += 2
      const body = textUpTo('}')
      if (body === null) throw new Fail()
      const head = body.slice(0, 2000)
      const shape = /(?:^|[,{\s])shape\s*:\s*([A-Za-z-]{1,40})/.exec(head)?.[1]?.toLowerCase()
      const label = /(?:^|[,{\s])label\s*:\s*"([^"\n]*)"/.exec(head)?.[1]
      if (shape) {
        const kind = SHAPE_NAMES.get(shape)
        if (kind) ref.kind = kind
        else { ref.kind = 'process'; now.add('shape', shape) }
      }
      if (label !== undefined) ref.label = labelText(label, now)
      if (/(?:^|[,{\s])(icon|img|pos|constraint)\s*:/.test(head)) now.add('shape', 'icon or image')
    } else if ((r.startsWith('[/') || r.startsWith('[\\')) && slanted(ref)) {
      // done
    } else {
      for (const [open, close, kind, why] of BRACKETS) {
        if (!r.startsWith(open)) continue
        const save = r.i
        r.i += open.length
        const t = textUpTo(close)
        if (t === null) { r.i = save; continue }
        ref.kind = kind
        ref.label = labelText(t, now)
        if (why) now.add('shape', why)
        break
      }
      // an opener that never closes
      if (r.c && '[({'.includes(r.c)) throw new Fail()
    }
    if (r.startsWith(':::')) {
      r.i += 3
      while (isIdChar(r.c) || r.c === '-') r.i++
      now.add('style')
    }
    return ref
  }

  /** a link, with its label; null when there is none here */
  const linkAt = (): Omit<MLink, 'from' | 'to'> | null => {
    r.sp()
    const s = r.s
    const a = r.i
    // an edge id: e1@-->
    const idm = /^[\p{L}\p{N}_]{1,40}@(?=[-=.~<ox])/u.exec(s.slice(a, a + 48))
    if (idm) r.i += idm[0].length
    let start: Tip = 'none'
    if (r.c === '<') { start = 'arrow'; r.i++ } else if ((r.c === 'o' || r.c === 'x') && /^[ox](--|==|-\.)/.test(s.slice(r.i, r.i + 4))) {
      start = r.c === 'o' ? 'dot' : 'bar'
      if (r.c === 'x') now.add('tip')
      r.i++
    }
    const b = r.i
    let style: 'solid' | 'dotted' | 'thick' | 'hidden'
    const run = (): void => {
      if (style === 'thick') while (r.c === '=') r.i++
      else if (style === 'solid') while (r.c === '-') r.i++
      else if (style === 'dotted') { if (r.c === '-') r.i++; while (r.c === '.') r.i++; if (r.c === '-') r.i++ }
    }
    if (r.startsWith('~~~')) { style = 'hidden'; while (r.c === '~') r.i++ }
    else if (r.startsWith('==')) style = 'thick'
    else if (r.startsWith('-.')) style = 'dotted'
    else if (r.startsWith('--')) style = 'solid'
    else { r.i = a; return null }
    if (idm) now.add('edge-id')
    run()
    let text = ''
    // a label between the halves: -- text -->, -. text .->, == text ==>
    const opened = s.slice(b, r.i)
    if ((opened === '--' || opened === '==' || opened === '-.') && (r.c === ' ' || r.c === '\t')) {
      const closer = style === 'thick' ? '==' : style === 'dotted' ? '.-' : '--'
      const k = onLine(closer, r.i)
      if (k < 0) throw new Fail()
      text = s.slice(r.i, k)
      r.i = k
      if (style === 'dotted') { r.i++; while (s[r.i] === '.') r.i++; if (s[r.i] === '-') r.i++ } else run()
    }
    let end: Tip = 'none'
    if (r.c === '>') { end = 'arrow'; r.i++ }
    else if ((r.c === 'o' || r.c === 'x') && !isIdChar(s[r.i + 1])) { end = r.c === 'o' ? 'dot' : 'bar'; if (r.c === 'x') now.add('tip'); r.i++ }
    r.sp()
    if (r.c === '|') {
      // a quoted label may hold a pipe: |"a | b"|
      let from = r.i + 1
      while (s[from] === ' ') from++
      if (s[from] === '"') { const q = onLine('"', from + 1); if (q > 0) from = q + 1 }
      const k = onLine('|', from)
      if (k < 0) throw new Fail()
      text = s.slice(r.i + 1, k)
      r.i = k + 1
    }
    const raw = text.trim()
    const quoted = raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw
    return {
      text: quoted ? labelText(quoted, now) : '', start, end,
      dash: style === 'dotted' ? 'dashed' : 'solid', thick: style === 'thick', hidden: style === 'hidden',
    }
  }

  const group = (): Ref[] => {
    const out = [nodeRef()]
    for (;;) {
      r.sp()
      if (r.c !== '&') return out
      r.i++
      out.push(nodeRef())
    }
  }

  /** one statement of nodes and links; adds nothing unless all of it reads */
  const chain = (): void => {
    const groups: Ref[][] = [group()]
    const joins: Array<Omit<MLink, 'from' | 'to'>> = []
    let count = links.length
    for (;;) {
      const l = linkAt()
      if (!l) break
      const right = group()
      count += groups[groups.length - 1].length * right.length
      if (count > MAX_LINKS) throw new MermaidError('too-big')
      joins.push(l)
      groups.push(right)
    }
    r.sp()
    if (!r.eos()) throw new Fail()
    for (const g of groups) for (const ref of g) {
      const n = node(ref.id)
      if (ref.kind) n.kind = ref.kind
      if (ref.label !== undefined) n.label = ref.label
    }
    joins.forEach((l, i) => {
      for (const a of groups[i]) for (const b of groups[i + 1]) links.push({ ...l, from: a.id, to: b.id })
    })
  }

  const skipped = (code: MermaidLostCode): void => { lost.add(code); r.rest() }

  while (r.i < src.length) {
    // between statements
    while (r.i < src.length && (r.c === '\n' || r.c === ';' || r.c === ' ' || r.c === '\t')) r.i++
    if (r.i >= src.length) break
    const lineStart = r.i
    if (r.startsWith('%%{')) {
      const k = src.indexOf('}%%', r.i)
      lost.add('config')
      r.i = k < 0 ? src.length : k + 3
      continue
    }
    if (r.startsWith('%%')) { r.line(); continue }
    const w = r.word()
    const bare = (): boolean => { const k = r.i; r.sp(); const done = r.eos(); r.i = k; return done }
    const kw = (r.c === ' ' || r.c === '\t' || (r.eos() && w !== '')) ? w : ''
    if (kw === 'end' && bare()) {
      if (pushedFlat) pushedFlat--
      else if (scope.parent) scope = scope.parent
      continue
    }
    if (kw === 'subgraph') {
      r.sp()
      const rest = r.rest().trim()
      let id = '', title = ''
      const m = /^([\p{L}\p{N}_-]{1,200})\s*\[(.*)\]$/su.exec(rest.slice(0, 4000))
      if (m) { id = m[1]; const tt = m[2].trim(); title = tt.startsWith('"') && tt.endsWith('"') && tt.length >= 2 ? tt.slice(1, -1) : tt }
      else if (rest.startsWith('"') && rest.endsWith('"') && rest.length >= 2) title = rest.slice(1, -1)
      else if (/^[\p{L}\p{N}_-]{1,200}$/u.test(rest)) { id = rest; title = rest }
      else title = rest
      if (scope.depth >= MAX_DEPTH) { pushedFlat++; lost.add('nesting'); continue }
      const known = id ? scopes.get(id) : undefined
      if (known) { scope = known; continue }
      if (scopes.size >= MAX_SUBGRAPHS) throw new MermaidError('too-big')
      const sc: Scope = { id: id || `\u0000${scopes.size}`, title: labelText(title, lost), dir: null, parent: scope, order: order++, depth: scope.depth + 1, nodes: [], kids: [] }
      scopes.set(sc.id, sc)
      scope.kids.push(sc)
      scope = sc
      continue
    }
    if (kw === 'direction') {
      r.sp()
      const d = DIRS[r.rest().trim().toUpperCase()]
      if (d) scope.dir = d
      else { r.i = lineStart; lost.add('line', r.rest()) }
      continue
    }
    if (kw === 'classDef' || kw === 'class' || kw === 'style') { skipped('style'); continue }
    if (kw === 'linkStyle') { skipped('link-style'); continue }
    if (kw === 'click' || kw === 'href' || kw === 'callback') { skipped('click'); continue }
    if (w === 'accTitle' || w === 'accDescr') {
      r.sp()
      if (r.c === '{') { const k = src.indexOf('}', r.i); r.i = k < 0 ? src.length : k + 1 } else r.line()
      lost.add('accessibility')
      continue
    }
    r.i = lineStart
    now = new Losses()
    try {
      chain()
      lost.merge(now)
    } catch (e) {
      if (!(e instanceof Fail)) throw e
      r.i = lineStart
      lost.add('line', r.line())
    } finally { now = lost }
  }

  // an id used both as a node and as a subgraph is the subgraph
  for (const sc of scopes.values()) {
    const n = nodes.get(sc.id)
    if (n && n.scope) { n.scope.nodes.splice(n.scope.nodes.indexOf(n), 1); nodes.delete(sc.id) }
  }
  if (!nodes.size && !scopes.size) throw new MermaidError('empty')
  return build(root, nodes, scopes, links, lost, measure, mint)
}

// ──────────────────────────────────────────────────────────────── layout

const GRID = 8
const up8 = (v: number): number => Math.ceil(v / GRID) * GRID
/** Around a frame's contents; the top leaves room for a nested frame's title. */
const PAD = 32
const PAD_TOP = 48

/** A shape's box for its label: at least the kind's own size, wide enough for
 *  its longest line up to a limit, then tall enough for what wraps. */
function boxFor(kind: string, label: string, measure: Measure): { w: number; h: number } {
  const k = kindOf(kind)
  const size = k.size
  const tb0 = textBoxOf({ id: '', kind, x: 0, y: 0, w: k.w, h: k.h })
  const fx = Math.max(0.2, tb0.w / k.w), fy = Math.max(0.2, tb0.h / k.h)
  let longest = 0
  for (const line of label.split('\n')) longest = Math.max(longest, measure(line, size, false) || 0)
  let w = Math.max(k.w, up8(Math.min(longest, 240) / fx + 8))
  const tb = textBoxOf({ id: '', kind, x: 0, y: 0, w, h: k.h })
  const lines = label ? wrapLines(label, tb.w, size, false, measure).length : 0
  let h = Math.max(k.h, up8((lines * size * LINE_HEIGHT) / fy + 8))
  if (k.outline === 'ellipse') { const m = Math.max(w, h); w = m; h = m }
  return { w, h }
}

function build(
  root: Scope, nodes: Map<string, MNode>, scopes: Map<string, Scope>, links: MLink[], lost: Losses,
  measure: Measure, mint: (prefix: string) => string,
): MermaidImport {
  const shapeId = new Map<string, string>()
  const sizeOf = new Map<string, { w: number; h: number }>()
  for (const n of nodes.values()) { shapeId.set(n.id, mint('s')); sizeOf.set(n.id, boxFor(n.kind, n.label, measure)) }
  for (const sc of scopes.values()) shapeId.set(sc.id, mint('s'))
  const scopeOfId = (id: string): Scope | null => scopes.get(id) ?? nodes.get(id)?.scope ?? null
  const chainOf = (sc: Scope | null): Scope[] => { const out: Scope[] = []; for (let s = sc; s; s = s.parent) out.push(s); return out }

  // positions, relative to the scope that holds them; filled from the inside out
  const rel = new Map<string, { x: number; y: number }>()
  const scopeBox = new Map<Scope, { w: number; h: number }>()
  const layerIn = new Map<string, number>()
  const dirOf = new Map<Scope, Dir>()
  const key = (o: number): string => String(o).padStart(7, '0')

  const layout = (sc: Scope, inherited: Dir): void => {
    const dir = sc.dir ?? inherited
    dirOf.set(sc, dir)
    for (const k of sc.kids) layout(k, dir)
    const members = new Map<string, string>() // layout key → item (node id or scope id)
    const lnodes: LNode[] = []
    for (const n of sc.nodes) { members.set(key(n.order), n.id); const b = sizeOf.get(n.id)!; lnodes.push({ id: key(n.order), w: b.w, h: b.h }) }
    for (const k of sc.kids) { members.set(key(k.order), k.id); const b = scopeBox.get(k)!; lnodes.push({ id: key(k.order), w: b.w, h: b.h }) }
    // a link takes part here when both its ends are inside sc, under different children
    const lift = (id: string): string | null => {
      // the member of sc that holds id, if any
      if (nodes.get(id)?.scope === sc) return key(nodes.get(id)!.order)
      const chain = chainOf(scopeOfId(id))
      if (scopes.has(id) && scopes.get(id)!.parent === sc) return key(scopes.get(id)!.order)
      const i = chain.indexOf(sc)
      if (i <= 0) return null
      return key(chain[i - 1].order)
    }
    const ledges: LEdge[] = []
    let labelled = false
    for (const l of links) {
      const a = lift(l.from), b = lift(l.to)
      if (a && b && a !== b) { ledges.push({ from: a, to: b }); if (l.text) labelled = true }
    }
    const horiz = dir === 'LR' || dir === 'RL'
    const lay = layered(lnodes, ledges, { dir, gap: horiz ? 32 : 48, rankGap: (horiz ? 80 : 64) + (labelled ? 32 : 0), compGap: 64 })
    for (const [k, p] of lay.pos) {
      const id = members.get(k)!
      rel.set(id, p)
      layerIn.set(id, lay.layer.get(k)!)
    }
    if (sc !== root) {
      const empty = !lnodes.length
      scopeBox.set(sc, {
        w: Math.max(empty ? 160 : 0, lay.w + PAD * 2, up8(measure(sc.title, 13, false) + 16)),
        h: Math.max(empty ? 96 : 0, lay.h + PAD_TOP + PAD),
      })
    }
  }
  layout(root, root.dir ?? 'TB')

  // absolute positions, from the outside in
  const abs = new Map<string, { x: number; y: number }>()
  const place = (sc: Scope, ox: number, oy: number): void => {
    for (const n of sc.nodes) { const p = rel.get(n.id)!; abs.set(n.id, { x: ox + p.x, y: oy + p.y }) }
    for (const k of sc.kids) {
      const p = rel.get(k.id)!
      abs.set(k.id, { x: ox + p.x, y: oy + p.y })
      place(k, ox + p.x + PAD, oy + p.y + PAD_TOP)
    }
  }
  place(root, 0, 0)

  // items: frames outer first, then shapes, then links
  const items: Item[] = []
  let W = 0, H = 0
  const grow = (s: Shape): void => { W = Math.max(W, s.x + s.w); H = Math.max(H, s.y + s.h) }
  const frameOrder: Scope[] = []
  const walk = (sc: Scope): void => { for (const k of sc.kids) { frameOrder.push(k); walk(k) } }
  walk(root)
  for (const sc of frameOrder) {
    const p = abs.get(sc.id)!, b = scopeBox.get(sc)!
    const f: Shape = { id: shapeId.get(sc.id)!, kind: 'frame', x: p.x, y: p.y, w: b.w, h: b.h }
    if (sc.title) f.text = sc.title
    items.push(f); grow(f)
  }
  const byOrder = [...nodes.values()].sort((a, b) => a.order - b.order)
  for (const n of byOrder) {
    const p = abs.get(n.id)!, b = sizeOf.get(n.id)!
    const s: Shape = { id: shapeId.get(n.id)!, kind: n.kind, x: p.x, y: p.y, w: b.w, h: b.h }
    if (n.label) s.text = n.label
    items.push(s); grow(s)
  }
  const OUT: Record<Dir, Side> = { TB: 'bottom', BT: 'top', LR: 'right', RL: 'left' }
  const IN: Record<Dir, Side> = { TB: 'top', BT: 'bottom', LR: 'left', RL: 'right' }
  const boxOf = (id: string): { x: number; y: number; w: number; h: number } => {
    const p = abs.get(id)!
    const b = sizeOf.get(id) ?? scopeBox.get(scopes.get(id)!)!
    return { x: p.x, y: p.y, w: b.w, h: b.h }
  }
  let drawn = 0
  for (const l of links) {
    if (l.hidden || !abs.has(l.from) || !abs.has(l.to)) continue
    const a = boxOf(l.from), b = boxOf(l.to)
    const end = (id: string, bx: { x: number; y: number; w: number; h: number }, side?: Side): End => {
      const e: End = { el: shapeId.get(id)!, x: bx.x + bx.w / 2, y: bx.y + bx.h / 2 }
      if (side) e.side = side
      return e
    }
    // pinned to the facing sides when both ends were laid out side by side
    // in one scope and the link runs forward there
    const sa = scopeOfId(l.from), sb = scopeOfId(l.to)
    const sameScope = (scopes.has(l.from) ? scopes.get(l.from)!.parent : sa) === (scopes.has(l.to) ? scopes.get(l.to)!.parent : sb)
    const holder = scopes.has(l.from) ? scopes.get(l.from)!.parent : sa
    const dir = holder ? dirOf.get(holder) ?? 'TB' : 'TB'
    const fwd = sameScope && l.from !== l.to && (layerIn.get(l.to) ?? 0) > (layerIn.get(l.from) ?? 0)
    const e: Edge = {
      id: mint('e'), kind: 'edge',
      from: end(l.from, a, fwd ? OUT[dir] : undefined), to: end(l.to, b, fwd ? IN[dir] : undefined),
    }
    if (l.end !== 'arrow') e.end = l.end
    if (l.start !== 'none') e.start = l.start
    if (l.dash !== 'solid') e.dash = l.dash
    if (l.thick) e.sw = 3
    if (l.text) e.text = l.text
    items.push(e)
    drawn++
  }
  return { items, nodes: nodes.size, links: drawn, frames: frameOrder.length, w: W, h: H, lost: lost.list() }
}
