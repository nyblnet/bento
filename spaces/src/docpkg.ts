// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Opening a document PACKAGE — a .docx, an .odt, a Google Docs "web page,
// zipped" download — and reading the XML inside it, with every count bounded.
//
// THE FILE IS HOSTILE until proven otherwise. A .docx is a ZIP of XML parts,
// and somebody mailed it; both layers have well-known ways to take a tab
// down or to read somewhere they should not:
//
//   · A DECOMPRESSION BOMB: an entry that inflates a thousandfold, or one
//     that DECLARES a small size and inflates to gigabytes. The central
//     directory is walked here first, before a byte is inflated, and the
//     package is refused when its entries, their declared sizes or their
//     ratios pass the ceilings below. kernel readZip then inflates each entry
//     with its declared size as a hard cap, so an entry that lies about its
//     size stops at the lie.
//   · PATH TRAVERSAL: `../../x`, `/etc/x`, `C:\x`, a backslash or a NUL in a
//     part name. Nothing here writes a file, but a package that names one is
//     not a document any word processor wrote, and two spellings of one part
//     (`word/../word/document.xml`) are how a reader is made to see a part
//     the author did not. Such a package is refused whole.
//   · ENTITY EXPANSION ("billion laughs") and external entities: the XML
//     reader below refuses any DOCTYPE at all. No word processor writes one
//     into an OOXML or ODF part.
//
// THE XML READER IS OURS, not DOMParser, and that is deliberate: the same
// code then runs in node, where the rig feeds it hostile parts, and in the
// browser, where the import runs — one parser, so the rig tests the answer
// people get. It is a small, linear scanner for the subset these formats use
// (elements, attributes, text, CDATA, comments, processing instructions), with
// the five predefined entities and character references, and nothing else.
//
// Pure: no DOM. `.ts` extensions ON PURPOSE: the node rig imports this module.

import { readZip, ZipError } from '../../kernel/src/convert/zip.ts'

/** The ceilings. A 300-page report with its pictures is far inside all of
 *  them; a crafted package meets one long before the tab is in trouble. */
export const PKG_LIMITS = {
  /** bytes of the package file itself */
  file: 64 * 1024 * 1024,
  /** entries in its central directory (a real .docx has a few dozen) */
  entries: 2000,
  /** declared uncompressed bytes of all entries together */
  total: 256 * 1024 * 1024,
  /** declared uncompressed bytes of one entry */
  entry: 64 * 1024 * 1024,
  /** above this size, an entry may not inflate more than `ratio` times —
   *  and neither may the package as a whole: a thousand small entries that
   *  each stay under the floor are a bomb together */
  ratioFloor: 1024 * 1024,
  ratio: 200,
  /** characters of one XML part read at all */
  xml: 32 * 1024 * 1024,
  /** elements in one XML part, and how deep they nest */
  nodes: 2_000_000,
  depth: 256,
} as const

/** Why a package was refused, in a word the import report can say. */
export type PkgRefusal = 'not-zip' | 'not-document' | 'too-large' | 'unsafe' | 'damaged' | 'encrypted'

export class PkgError extends Error {
  reason: PkgRefusal
  constructor(reason: PkgRefusal, message: string) { super(message); this.name = 'PkgError'; this.reason = reason }
}

/** The parts of a package, by normalised name. A Map: `__proto__` is a legal
 *  part name and an object keyed by it would be a prototype hole. */
export type Parts = Map<string, Uint8Array>

const u16 = (b: Uint8Array, at: number): number => b[at] | (b[at + 1] << 8)
const u32 = (b: Uint8Array, at: number): number => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)) + b[at + 3] * 0x1000000

/** Is this a part name a word processor writes? Relative, forward slashes,
 *  no `.`/`..` segment, no NUL, no drive letter, no backslash. */
export function safePartName(name: string): boolean {
  if (!name || name.length > 1024) return false
  if (/[\\\0]/.test(name) || name.startsWith('/') || /^[A-Za-z]:/.test(name)) return false
  return name.split('/').every((seg, i, all) => seg !== '..' && seg !== '.' && (seg !== '' || i === all.length - 1))
}

/**
 * Walk the central directory and refuse a package that is not one a word
 * processor wrote, BEFORE anything is inflated. Exported for the rig.
 */
export function preflight(bytes: Uint8Array): void {
  if (bytes.length > PKG_LIMITS.file) throw new PkgError('too-large', 'the file is larger than an import takes')
  if (bytes.length < 22) throw new PkgError('not-zip', 'too small to be a package')
  // the end record, searching back over an archive comment
  let eocd = -1
  const min = Math.max(0, bytes.length - 22 - 0xffff)
  for (let i = bytes.length - 22; i >= min; i--) {
    if (u32(bytes, i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new PkgError('not-zip', 'no ZIP central directory')
  const count = u16(bytes, eocd + 10)
  const cdOffset = u32(bytes, eocd + 16)
  // ZIP64 is for archives past 4 GB or 65,535 entries: never a document
  if (count === 0xffff || cdOffset === 0xffffffff) throw new PkgError('too-large', 'a ZIP64 archive')
  if (count > PKG_LIMITS.entries) throw new PkgError('unsafe', `${count} entries`)
  const dec = new TextDecoder()
  const names = new Set<string>()
  // where each entry's bytes start: two entries sharing them is the
  // overlapping-entry bomb (one small deflate stream, inflated once per
  // entry that points at it), and no archiver writes it
  const starts = new Set<number>()
  let total = 0
  let p = cdOffset
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || u32(bytes, p) !== 0x02014b50) throw new PkgError('damaged', 'the central directory is damaged')
    const flags = u16(bytes, p + 8)
    const csize = u32(bytes, p + 20)
    const usize = u32(bytes, p + 24)
    const nameLen = u16(bytes, p + 28)
    const extraLen = u16(bytes, p + 30)
    const commentLen = u16(bytes, p + 32)
    if (p + 46 + nameLen > bytes.length) throw new PkgError('damaged', 'the central directory is damaged')
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen))
    if (flags & 1) throw new PkgError('encrypted', 'an encrypted entry')
    if (!safePartName(name)) throw new PkgError('unsafe', 'an entry names a path outside the package')
    const key = name.toLowerCase()
    if (names.has(key)) throw new PkgError('unsafe', 'two entries share a name')
    names.add(key)
    if (usize > PKG_LIMITS.entry) throw new PkgError('too-large', 'an entry is larger than an import takes')
    if (usize > PKG_LIMITS.ratioFloor && usize > csize * PKG_LIMITS.ratio) throw new PkgError('unsafe', 'an entry inflates like a decompression bomb')
    const start = u32(bytes, p + 42)
    if (starts.has(start)) throw new PkgError('unsafe', 'two entries share their bytes')
    starts.add(start)
    total += usize
    if (total > PKG_LIMITS.total) throw new PkgError('too-large', 'the package inflates past what an import takes')
    p += 46 + nameLen + extraLen + commentLen
  }
  if (total > PKG_LIMITS.ratioFloor && total > bytes.length * PKG_LIMITS.ratio) throw new PkgError('unsafe', 'the package inflates like a decompression bomb')
}

/** Open a package: refuse it, or return its parts. */
export async function openPackage(bytes: Uint8Array): Promise<Parts> {
  preflight(bytes)
  let parts: Map<string, Uint8Array>
  try {
    parts = await readZip(bytes, { maxEntryBytes: PKG_LIMITS.entry })
  } catch (e) {
    if (e instanceof ZipError && /bomb|cap/.test(e.message)) throw new PkgError('unsafe', e.message)
    if (e instanceof ZipError && /encrypted/.test(e.message)) throw new PkgError('encrypted', e.message)
    throw new PkgError('damaged', e instanceof Error ? e.message : String(e))
  }
  const out: Parts = new Map()
  // directories are entries too; they hold nothing to read
  for (const [name, data] of parts) if (!name.endsWith('/')) out.set(name, data)
  return out
}

/** A part as text (UTF-8, its BOM dropped), or undefined. */
export function partText(parts: Parts, name: string): string | undefined {
  const b = parts.get(name)
  if (!b) return undefined
  if (b.length > PKG_LIMITS.xml) throw new PkgError('too-large', `${name} is larger than an import reads`)
  return new TextDecoder().decode(b).replace(/^\uFEFF/, '')
}

/**
 * Where a relationship target points, as a part name — or null when it
 * points outside the package. `base` is the part the reference is in.
 */
export function resolvePart(base: string, target: string): string | null {
  let t = target.split('#')[0]
  try { t = decodeURIComponent(t) } catch { /* keep it as written */ }
  if (!t || /^[a-z][a-z0-9+.-]*:/i.test(t) || t.includes('\\') || t.includes('\0')) return null
  const segs = t.startsWith('/') ? [] : base.split('/').slice(0, -1)
  for (const seg of t.replace(/^\/+/, '').split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') { if (!segs.length) return null; segs.pop(); continue }
    segs.push(seg)
  }
  return segs.length ? segs.join('/') : null
}

// ---- XML ---------------------------------------------------------------------

/** An element: its qualified name as written (`w:p`), attributes, children. */
export interface XEl {
  name: string
  attrs: Map<string, string>
  kids: XNode[]
}
export type XNode = XEl | string

const ENT: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

function decodeEntities(s: string): string {
  if (!s.includes('&')) return s
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,4});/g, (m, e: string) => {
    if (e[0] !== '#') return ENT[e] ?? m
    const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
    // a NUL, a lone surrogate or a code point past Unicode is not text
    return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : ''
  })
}

/**
 * XML text → an element tree. Throws PkgError('unsafe') on a DOCTYPE (entity
 * expansion lives there) and on a part past the node or depth ceiling;
 * PkgError('damaged') on markup that does not close.
 */
export function parseXml(text: string): XEl {
  if (text.length > PKG_LIMITS.xml) throw new PkgError('too-large', 'an XML part is larger than an import reads')
  const root: XEl = { name: '#document', attrs: new Map(), kids: [] }
  const stack: XEl[] = [root]
  // how many elements of each name are open: an end tag that closes none
  // is ignored at once, instead of searched for down the whole stack (a part
  // of nothing but stray end tags under a deep stack was quadratic)
  const open = new Map<string, number>()
  let nodes = 0
  let i = 0
  const n = text.length
  while (i < n) {
    const lt = text.indexOf('<', i)
    if (lt < 0) { pushText(stack[stack.length - 1], text.slice(i)); break }
    if (lt > i) pushText(stack[stack.length - 1], text.slice(i, lt))
    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4)
      if (end < 0) throw new PkgError('damaged', 'an unclosed comment')
      i = end + 3
      continue
    }
    if (text.startsWith('<![CDATA[', lt)) {
      const end = text.indexOf(']]>', lt + 9)
      if (end < 0) throw new PkgError('damaged', 'an unclosed CDATA section')
      const top = stack[stack.length - 1]
      top.kids.push(text.slice(lt + 9, end))
      i = end + 3
      continue
    }
    if (text.startsWith('<!', lt)) {
      // <!DOCTYPE and <!ENTITY: where every entity attack lives. Refused.
      throw new PkgError('unsafe', 'a DOCTYPE declaration')
    }
    if (text.startsWith('<?', lt)) {
      const end = text.indexOf('?>', lt + 2)
      if (end < 0) throw new PkgError('damaged', 'an unclosed processing instruction')
      i = end + 2
      continue
    }
    if (text[lt + 1] === '/') {
      const end = text.indexOf('>', lt + 2)
      if (end < 0) throw new PkgError('damaged', 'an unclosed end tag')
      const name = text.slice(lt + 2, end).trim()
      // close up to the matching element; a stray end tag is ignored. Each
      // element is popped at most once, so this is linear over the part.
      if (open.get(name)) {
        for (;;) {
          const top = stack.pop()!
          open.set(top.name, (open.get(top.name) ?? 1) - 1)
          if (top.name === name) break
        }
      }
      i = end + 1
      continue
    }
    // a start tag: name, attributes, maybe self-closing. Quoted values may
    // hold `>`, so the end is found by walking the attributes.
    let j = lt + 1
    while (j < n && !/[\s/>]/.test(text[j])) j++
    const name = text.slice(lt + 1, j)
    if (!name) throw new PkgError('damaged', 'an empty tag')
    const el: XEl = { name, attrs: new Map(), kids: [] }
    let selfClose = false
    for (;;) {
      while (j < n && /\s/.test(text[j])) j++
      if (j >= n) throw new PkgError('damaged', 'an unclosed start tag')
      if (text[j] === '>') { j++; break }
      if (text[j] === '/' && text[j + 1] === '>') { selfClose = true; j += 2; break }
      const eq = text.indexOf('=', j)
      if (eq < 0) throw new PkgError('damaged', 'an attribute without a value')
      const an = text.slice(j, eq).trim()
      let q = eq + 1
      while (q < n && /\s/.test(text[q])) q++
      const quote = text[q]
      if (quote !== '"' && quote !== "'") throw new PkgError('damaged', 'an unquoted attribute')
      const close = text.indexOf(quote, q + 1)
      if (close < 0) throw new PkgError('damaged', 'an unclosed attribute')
      if (el.attrs.size < 256 && !el.attrs.has(an)) el.attrs.set(an, decodeEntities(text.slice(q + 1, close)))
      j = close + 1
    }
    if (++nodes > PKG_LIMITS.nodes) throw new PkgError('unsafe', 'an XML part with too many elements')
    stack[stack.length - 1].kids.push(el)
    if (!selfClose) {
      if (stack.length > PKG_LIMITS.depth) throw new PkgError('unsafe', 'XML nested too deep')
      stack.push(el)
      open.set(name, (open.get(name) ?? 0) + 1)
    }
    i = j
  }
  const top = root.kids.find((k): k is XEl => typeof k !== 'string')
  if (!top) throw new PkgError('damaged', 'an XML part with no element')
  return top
}

function pushText(into: XEl, raw: string): void {
  if (!raw) return
  into.kids.push(decodeEntities(raw))
}

// ---- reading the tree --------------------------------------------------------

/** The local name, prefix dropped: `w:p` → `p`. */
export const local = (name: string): string => name.slice(name.indexOf(':') + 1)

/** Child elements, optionally only those with this qualified name. */
export function kids(el: XEl | undefined, name?: string): XEl[] {
  if (!el) return []
  const out: XEl[] = []
  for (const k of el.kids) if (typeof k !== 'string' && (!name || k.name === name)) out.push(k)
  return out
}

/** The first child with this qualified name. */
export function kid(el: XEl | undefined, name: string): XEl | undefined {
  if (!el) return undefined
  for (const k of el.kids) if (typeof k !== 'string' && k.name === name) return k
  return undefined
}

/** Every descendant with this qualified name, in document order (bounded by
 *  the parse's own node ceiling). */
export function find(el: XEl | undefined, name: string, out: XEl[] = []): XEl[] {
  if (!el) return out
  for (const k of el.kids) {
    if (typeof k === 'string') continue
    if (k.name === name) out.push(k)
    find(k, name, out)
  }
  return out
}

/** The text an element holds, every descendant's. */
export function textIn(el: XEl | undefined): string {
  if (!el) return ''
  let s = ''
  for (const k of el.kids) s += typeof k === 'string' ? k : textIn(k)
  return s
}

/** A relationships part (`_rels/x.rels`) as id → { target, type, external }. */
export interface Rel { target: string; type: string; external: boolean }
export function readRels(parts: Parts, part: string): Map<string, Rel> {
  const slash = part.lastIndexOf('/')
  const name = `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`
  const out = new Map<string, Rel>()
  const text = partText(parts, name)
  if (!text) return out
  for (const r of kids(parseXml(text))) {
    if (local(r.name) !== 'Relationship') continue
    const id = r.attrs.get('Id')
    if (!id) continue
    out.set(id, {
      target: r.attrs.get('Target') ?? '',
      type: (r.attrs.get('Type') ?? '').replace(/.*\//, ''),
      external: (r.attrs.get('TargetMode') ?? '').toLowerCase() === 'external',
    })
  }
  return out
}

/** A picture this format embeds, by the part's extension. */
export function imageMime(name: string): string | undefined {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  return ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jpe: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' } as Record<string, string>)[ext]
}
