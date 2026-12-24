// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// THE DIAGRAM BLOCK'S TEXT — how Mermaid source lives in `Block.html`.
//
// Pure and DOM-free: blocks.ts (the registry, which a node rig reads), the
// Markdown importer, the deck exporter and the renderer all go through here,
// so there is exactly one spelling of a diagram in the format.
//
// THE SOURCE IS THE BLOCK'S `html`, because `html` is the property the kernel
// CRDT merges as text (spaces/src/sync/crdt.ts: SPACES_SHAPE names it). Two
// people typing into one diagram's source at once therefore merge character
// by character, exactly as two people typing into one paragraph do — a field
// of its own (`b.src`) would be a last-writer-wins register, and one of them
// would lose their edit.
//
// ONE LINE OF SOURCE PER LINE OF HTML: each line is escaped text (`&`, `<`,
// `>`, as a code block stores it) and the lines are joined with `<br>`. Not a
// raw `\n`, as a code block has, and the difference is what an OLDER BUILD
// shows. A build without the diagram type renders an unknown block as its
// html, inline (render.ts `default:`), where a `\n` collapses to a space — so
// a whole flowchart arrived as one run-on line. `<br>` is in every build's
// inline allowlist (sanitize.ts ALLOWED), so the same build shows the source
// one statement to a line: readable, and the block keeps every byte on
// re-save because nothing in that path rewrites a field it does not know.
// scripts/test-spaces-diagram.ts and the browser rig prove both halves.
//
// A literal `<br>` INSIDE the source (Mermaid's own label line break) is
// text, so it is stored escaped (`&lt;br&gt;`) and never confused with a line
// separator. Reading is lenient the other way: a raw `\n` (an agent writing
// html by hand) is a line break too, and any other tag an older build's editor
// might have left behind is dropped and its text kept.

/** `&`, `<`, `>` — the three a text node needs (sanitize.ts escText). */
const escLine = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Mermaid source → the block's stored `html`. */
export function diagramHtml(src: string): string {
  return String(src ?? '').replace(/\r\n?/g, '\n').split('\n').map(escLine).join('<br>')
}

/**
 * Lines of html (`<br>`-separated: a diagram's source, a paragraph's soft
 * breaks) → a CODE block's stored html: escaped text, lines joined by `\n`.
 * A code block renders its html's textContent, where `<br>` contributes
 * nothing, so a diagram turned into code without this became one run-on line
 * — and the next keystroke in it wrote that line back for good.
 */
export function codeHtmlOf(html: unknown): string {
  return diagramSource(html).split('\n').map(escLine).join('\n')
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }

/** The block's stored `html` → Mermaid source. Never throws, never evaluates. */
export function diagramSource(html: unknown): string {
  if (typeof html !== 'string' || !html) return ''
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    // any other tag: drop the tag, keep its text (an older editor's <span>)
    .replace(/<\/?[A-Za-z][^>]*>/g, '')
    .replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]+\d*);/gi, (m, n: string) => {
      if (n[0] !== '#') return Object.hasOwn(NAMED, n.toLowerCase()) ? NAMED[n.toLowerCase()] : m
      const code = n[1] === 'x' || n[1] === 'X' ? parseInt(n.slice(2), 16) : Number(n.slice(1))
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m
    })
}

/**
 * Which Mermaid diagram the source says it is.
 *
 * `flowchart` for `flowchart`/`graph` (the subset mermaid.ts draws), `empty`
 * for nothing but blank lines, comments and front matter, and `other` for
 * every other kind — `sequenceDiagram`, `gantt`, `pie` — which the block keeps
 * and shows as its source with a note, never as a broken picture.
 */
export type DiagramKind = 'flowchart' | 'empty' | 'other'

/**
 * The first words Mermaid itself knows (mermaid.js's detectors, as of v11).
 * A source starting with one of these IS a diagram of another kind, and is
 * named as one; a source starting with anything else (a paragraph turned into
 * a diagram, `A --> B` with no header) is not a diagram yet, and the note says
 * how to start one instead of calling "Hello" a kind of diagram.
 */
const MERMAID_KINDS = new Set([
  'sequencediagram', 'classdiagram', 'classdiagram-v2', 'statediagram', 'statediagram-v2', 'erdiagram',
  'journey', 'gantt', 'pie', 'quadrantchart', 'requirementdiagram', 'requirement', 'gitgraph', 'mindmap',
  'timeline', 'zenuml', 'sankey', 'sankey-beta', 'xychart', 'xychart-beta', 'block', 'block-beta', 'packet',
  'packet-beta', 'kanban', 'architecture', 'architecture-beta', 'radar', 'radar-beta', 'treemap', 'treemap-beta',
  'c4context', 'c4container', 'c4component', 'c4dynamic', 'c4deployment', 'info',
])
/** Is `word` (diagramKind's `word` for an `other`) one of Mermaid's diagram kinds? */
export function isMermaidKind(word: string): boolean {
  return MERMAID_KINDS.has(word.toLowerCase().replace(/:$/, ''))
}
export function diagramKind(src: string): { kind: DiagramKind; word: string } {
  let front = false
  for (const raw of String(src ?? '').split('\n')) {
    const s = raw.trim()
    if (!s || s.startsWith('%%')) continue
    if (s === '---') { front = !front; continue }
    if (front) continue
    const word = s.split(/[\s;]/)[0]
    return /^(flowchart(-elk)?|graph)$/i.test(word) ? { kind: 'flowchart', word } : { kind: 'other', word: word.slice(0, 40) }
  }
  return { kind: 'empty', word: '' }
}

/**
 * A parser warning, split into its line and its message.
 *
 * mermaid.ts words every warning `line N: …` when it knows the line. An ERROR
 * is a statement it could not read at all — dropped whole, so the drawing is
 * missing something the author wrote — or a structural slip (`end` with no
 * subgraph, a subgraph never closed). Everything else (an unsupported style
 * key, `click`) is a NOTE: the drawing is right, it just ignores a decoration.
 * While someone is typing, an error keeps the last good drawing on screen and
 * names the line; a note does not.
 */
export interface DiagramIssue { line: number; message: string; error: boolean }
const ERROR_RE = /could not read|stray end|unclosed subgraph|bad direction|only flowchart|^empty$/
export function diagramIssues(warnings: readonly string[]): DiagramIssue[] {
  return warnings.map((w) => {
    const m = /^line (\d+): ([\s\S]*)$/.exec(w)
    const message = m ? m[2] : w
    return { line: m ? Number(m[1]) : 0, message, error: ERROR_RE.test(message) }
  })
}

/** A label for the starter template: nothing that could end a Mermaid label. */
const word = (s: string): string => s.replace(/["[\]{}()<>|#;`\n]/g, '').trim().slice(0, 40)

/**
 * The flowchart a new diagram block starts with. The four labels come in
 * already translated (the caller's t(); nothing here may call it at module
 * scope), and every label is QUOTED and stripped of the characters that would
 * end one — a translation is data too.
 */
export function starterSource(l: { idea: string; worth: string; yes: string; no: string; plan: string; park: string }): string {
  return [
    'flowchart LR',
    `  A["${word(l.idea)}"] --> B{"${word(l.worth)}"}`,
    `  B -- "${word(l.yes)}" --> C["${word(l.plan)}"]`,
    `  B -- "${word(l.no)}" --> D(["${word(l.park)}"])`,
  ].join('\n')
}
