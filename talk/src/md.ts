// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Message text → a small tree. NOT markdown-to-HTML.
//
// A message is plain text written by someone else. This module never produces
// markup: it produces DATA (the tree below), and view.ts builds DOM nodes from
// that tree with `textContent`. There is no string of HTML anywhere on the
// path, so there is nothing to sanitise and nothing a message can inject —
// whatever a peer types is, at worst, shown as what they typed.
//
// The subset is what people type in a chat without thinking: **bold**,
// *italic*, ~~strike~~, `code`, fenced code, "> " quotes, "- " lists, and bare
// links. A link is offered only for http, https and mailto; anything else
// (javascript:, data:, file:, a bare word with a colon) stays text.
//
// Pure, DOM-free, and driven directly by scripts/test-talk-md.ts.

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'b' | 'i' | 's'; c: Inline[] }
  | { t: 'code'; v: string }
  | { t: 'link'; href: string; v: string }

export type Block =
  | { t: 'p'; c: Inline[] }
  | { t: 'quote'; c: Inline[] }
  | { t: 'li'; c: Inline[] }
  | { t: 'pre'; v: string }

/** The href a link may carry, or null when the text is not a link we follow. */
export function safeHref(raw: string): string | null {
  const s = raw.trim()
  if (/^https?:\/\/[^\s<>"'`]+$/i.test(s)) return s
  if (/^mailto:[^\s<>"'`]+@[^\s<>"'`]+$/i.test(s)) return s
  return null
}

const URL_RE = /https?:\/\/[^\s<>"'`]+/i

/** Trailing punctuation that belongs to the sentence, not to the address. */
function trimUrl(u: string): string {
  let out = u
  while (/[.,;:!?)\]}'"]$/.test(out)) {
    // keep a closing bracket that has its opener inside the address
    const last = out[out.length - 1]
    if (last === ')' && (out.match(/\(/g)?.length ?? 0) >= (out.match(/\)/g)?.length ?? 0)) break
    out = out.slice(0, -1)
  }
  return out
}

const MARKS: Array<{ open: string; t: 'b' | 'i' | 's' }> = [
  { open: '**', t: 'b' },
  { open: '~~', t: 's' },
  { open: '*', t: 'i' },
  { open: '_', t: 'i' },
]

/** Nesting stops here. A message is short; a pathological one must not recurse
 *  without bound. */
const MAX_DEPTH = 6

export function parseInline(src: string, depth = 0): Inline[] {
  const out: Inline[] = []
  let buf = ''
  const flush = (): void => { if (buf) { out.push({ t: 'text', v: buf }); buf = '' } }
  let i = 0
  while (i < src.length) {
    const rest = src.slice(i)
    // a backslash keeps the next character literal
    if (src[i] === '\\' && i + 1 < src.length && /[\\*_~`]/.test(src[i + 1])) {
      buf += src[i + 1]; i += 2; continue
    }
    // inline code: nothing inside it is interpreted
    if (src[i] === '`') {
      const end = src.indexOf('`', i + 1)
      if (end > i + 1) {
        flush(); out.push({ t: 'code', v: src.slice(i + 1, end) }); i = end + 1; continue
      }
    }
    // a bare link
    if ((src[i] === 'h' || src[i] === 'H') && /^https?:\/\//i.test(rest)) {
      const m = URL_RE.exec(rest)
      const url = m && m.index === 0 ? trimUrl(m[0]) : ''
      const href = url ? safeHref(url) : null
      if (href) { flush(); out.push({ t: 'link', href, v: url }); i += url.length; continue }
    }
    // emphasis
    let matched = false
    if (depth < MAX_DEPTH) {
      for (const { open, t } of MARKS) {
        if (!rest.startsWith(open)) continue
        // an opener must touch the word it opens, and a `_` inside or beside a
        // word (snake_case, __dunder__) is never emphasis
        const after = src[i + open.length]
        if (!after || /\s/.test(after)) continue
        if (open === '_' && (after === '_' || (i > 0 && /[\p{L}\p{N}_]/u.test(src[i - 1])))) continue
        let end = src.indexOf(open, i + open.length + 1)
        while (end >= 0 && /\s/.test(src[end - 1])) end = src.indexOf(open, end + 1)
        if (end < 0) continue
        // in a run of marks (`***`), the LAST pair closes the outer mark, so
        // `**bold and *both***` nests instead of leaving a stray star
        if (open.length === 2) while (src[end + 2] === open[0]) end++
        if (open === '_' && /[\p{L}\p{N}_]/u.test(src[end + 1] ?? '')) continue
        flush()
        out.push({ t, c: parseInline(src.slice(i + open.length, end), depth + 1) })
        i = end + open.length
        matched = true
        break
      }
    }
    if (matched) continue
    buf += src[i]
    i++
  }
  flush()
  return out
}

/** A message's text as blocks, in order. */
export function parse(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const out: Block[] = []
  let para: string[] = []
  const flush = (): void => {
    if (para.length) { out.push({ t: 'p', c: parseInline(para.join('\n')) }); para = [] }
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^```/.test(line)) {
      const end = lines.findIndex((l, j) => j > i && /^```\s*$/.test(l))
      if (end > i) {
        flush()
        out.push({ t: 'pre', v: lines.slice(i + 1, end).join('\n') })
        i = end
        continue
      }
    }
    if (/^>\s?/.test(line) && line.length > 1) { flush(); out.push({ t: 'quote', c: parseInline(line.replace(/^>\s?/, '')) }); continue }
    if (/^[-*]\s+\S/.test(line)) { flush(); out.push({ t: 'li', c: parseInline(line.replace(/^[-*]\s+/, '')) }); continue }
    if (!line.trim()) { flush(); continue }
    para.push(line)
  }
  flush()
  return out
}

/** The text a tree shows, marks dropped — for previews and notifications. */
export function plain(text: string, max = 140): string {
  const walk = (ns: Inline[]): string => ns.map((n) => ('c' in n ? walk(n.c) : n.v)).join('')
  const s = parse(text).map((b) => (b.t === 'pre' ? b.v : walk(b.c))).join(' ').replace(/\s+/g, ' ').trim()
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}
