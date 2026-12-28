// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A small XML reader for importers: text in, plain objects out.
//
// Imported files are untrusted, so this is deliberately less than XML:
//
//   - It is not a DOM. Nothing it returns can load, run or be inserted.
//   - Entities are the five named ones and numeric ones. A DTD's own entities
//     do not exist here: an internal DTD subset is refused, so nothing can
//     expand, and an external one is never looked at.
//   - It is LINEAR. Every scan moves forward and a missing terminator ends the
//     read at once, so a crafted file cannot make it slow.
//   - It is bounded in depth and in elements, and refuses past either.

export class XmlError extends Error {}
/** Refused for its size (too many elements, nested too deeply), not because
 *  it is malformed: an importer can say "too large" rather than "damaged". */
export class XmlTooBig extends XmlError {}

export interface XmlNode {
  tag: string
  /** a Map, so an attribute called `__proto__` is only a name */
  attrs: Map<string, string>
  kids: XmlNode[]
  text: string
}

export const MAX_DEPTH = 64
export const MAX_NODES = 400_000

const NAMED: ReadonlyMap<string, string> = new Map([['lt', '<'], ['gt', '>'], ['amp', '&'], ['quot', '"'], ['apos', "'"]])

/** Decode entities. An unknown one is left as it was written. `more` adds
 *  names (HTML labels know a few that XML does not). */
export function unescapeXml(s: string, more?: ReadonlyMap<string, string>): string {
  if (!s.includes('&')) return s
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z]{2,8});/g, (whole, name: string) => {
    if (name[0] !== '#') return NAMED.get(name) ?? more?.get(name) ?? whole
    const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
    // not a character (a surrogate half, a control, past the end of Unicode)
    if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) || (code < 32 && code !== 9 && code !== 10 && code !== 13)) return ''
    return String.fromCodePoint(code)
  })
}

const SPACE = /\s/
const NAME_END = /[\s/>=]/

/** Read one start tag at `at` (which is its `<`). */
function startTag(src: string, at: number): { node: XmlNode; next: number; closed: boolean } {
  let i = at + 1
  const word = (): string => {
    const from = i
    while (i < src.length && !NAME_END.test(src[i])) i++
    return src.slice(from, i)
  }
  const skip = (): void => { while (i < src.length && SPACE.test(src[i])) i++ }
  const node: XmlNode = { tag: word(), attrs: new Map(), kids: [], text: '' }
  if (!node.tag) throw new XmlError('a tag has no name')
  for (;;) {
    skip()
    if (i >= src.length) throw new XmlError('a tag is not finished')
    if (src[i] === '>') return { node, next: i + 1, closed: false }
    if (src[i] === '/' && src[i + 1] === '>') return { node, next: i + 2, closed: true }
    const name = word()
    skip()
    if (!name || src[i] !== '=') throw new XmlError('an attribute is malformed')
    i++
    skip()
    const q = src[i]
    if (q !== '"' && q !== "'") throw new XmlError('an attribute value is not quoted')
    const end = src.indexOf(q, i + 1)
    if (end < 0) throw new XmlError('an attribute value is not finished')
    node.attrs.set(name, unescapeXml(src.slice(i + 1, end)))
    i = end + 1
  }
}

/** Step over `<?…?>`, `<!--…-->` and a DOCTYPE with no subset. Returns where
 *  the next thing starts, or `at` unchanged when it is none of those. */
function skipMisc(src: string, at: number): number {
  const past = (mark: string, from: number): number => {
    const end = src.indexOf(mark, from)
    if (end < 0) throw new XmlError('a comment or declaration is not finished')
    return end + mark.length
  }
  if (src.startsWith('<?', at)) return past('?>', at + 2)
  if (src.startsWith('<!--', at)) return past('-->', at + 4)
  if (src.startsWith('<!DOCTYPE', at)) {
    const end = past('>', at)
    if (src.slice(at, end).includes('[')) throw new XmlError('it declares its own entities')
    return end
  }
  return at
}

/** The file's first element, with its attributes and nothing inside it. */
export function rootTag(src: string): XmlNode {
  let i = 0
  for (;;) {
    i = src.indexOf('<', i)
    if (i < 0) throw new XmlError('it holds no element')
    const next = skipMisc(src, i)
    if (next === i) return startTag(src, i).node
    i = next
  }
}

export function parseXml(src: string): XmlNode {
  let root: XmlNode | null = null
  const open: XmlNode[] = []
  let count = 0
  let i = 0
  while (i < src.length) {
    const lt = src.indexOf('<', i)
    const stop = lt < 0 ? src.length : lt
    const top = open[open.length - 1]
    if (top && stop > i) top.text += unescapeXml(src.slice(i, stop))
    if (lt < 0) break
    if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt)
      if (end < 0 || !top) throw new XmlError('a CDATA section is misplaced')
      top.text += src.slice(lt + 9, end)
      i = end + 3
      continue
    }
    const misc = skipMisc(src, lt)
    if (misc !== lt) { i = misc; continue }
    if (src[lt + 1] === '/') {
      const end = src.indexOf('>', lt)
      if (end < 0) throw new XmlError('a closing tag is not finished')
      if (!top || src.slice(lt + 2, end).trim() !== top.tag) throw new XmlError('its tags do not match')
      open.pop()
      i = end + 1
      continue
    }
    const { node, next, closed } = startTag(src, lt)
    if (++count > MAX_NODES) throw new XmlTooBig('it has too many elements')
    if (top) top.kids.push(node)
    else if (root) throw new XmlError('it has more than one root')
    else root = node
    if (!closed) {
      if (open.length >= MAX_DEPTH) throw new XmlTooBig('it is nested too deeply')
      open.push(node)
    }
    i = next
  }
  if (!root || open.length) throw new XmlError('it is not finished')
  return root
}
