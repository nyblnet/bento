// GENERATED from kernel/src/gate1.ts by scripts/gen-webext-id.mjs — do not edit.
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// GATE 1: is this file's runtime a genuine Bento release? (bento/connect K5,
// security §13–§18, §36, and the 2026-10-21 grammar ruling.) ONE shared
// implementation for every JavaScript host (the extension, the hosted runtime,
// release tooling). Native hosts (Swift, Kotlin, Rust) port it and must agree
// with it on every row of the conformance corpus in home/fixtures/gate1/.
//
// Two paths, by what the host can do:
//   - verifyServed(): for a host that SERVES the bytes it verified (iOS,
//     Android, desktop, the hosted runtime). It checks the file against the
//     signed release history: ONE release must match EVERY code block, under
//     the grammar below. It answers with the CSP to serve the file under. This
//     is the PRIMARY path, immune to serializer drift (security §17).
//   - verifyStrict(): the file:// fallback, where no CSP can be set. An exact
//     string check against a release's saved skeleton (vault's strict verifier,
//     signed off in security §15). It can only ever hold a RESULT: identity is
//     never exposed in a bare file:// tab (security §16).
//
// "Unknown" is never "tampered": it means "not provably one of ours", and the
// host shows the document without identity, or offers an update. It never
// borrows a pinned CSP for a file it couldn't match.
//
// Pure: no DOM, and WebCrypto for hashing, so it runs in a page, a worker, an
// extension and node alike.

/** A release's pins, as signed into its manifest and its history entry. */
                       
      
                                                                                           
                                                                                                
                                                                     
                     
 
                                                                                         
/**
 * A release MARKED as having a known security problem (the security floor, B5),
 * signed into the history by the release run that ships the fix. `fixed` is that
 * release; `ref` is the advisory id, the only mark text a host ever shows.
 */
                                                                                       
                                                                                               

// --- the scanner ---------------------------------------------------------------

                        
                         
                                                                             
               
                                                                                              
              
                                      
                  
                                                         
               
                                                                                                       
             
                     
                   
                    
                  
                                                                                                       
                    
                
 

/**
 * A start tag's attributes, read the way the HTML tokenizer reads them (security,
 * #825 review). Names are separated by whitespace (tab, LF, FF, CR, space) OR by
 * "/". A quoted value ends the attribute even with no separator after it. Names
 * are case-insensitive, and the FIRST of duplicate names wins. Reading them any
 * other way lets `<script/type="module" type="application/bento+json">` look
 * inert when a browser runs it. `duplicate` and `slash` are reported because
 * Bento never writes either, so a script tag with either is refused outright
 * (markupProblems). Values are taken literally: a browser decodes character
 * references in them, but a literal read can only make a block look EXECUTABLE,
 * never inert (no data type contains "&").
 */
                                                                                                                       
/**
 * ASCII-only case fold: the HTML spec's, and LENGTH-PRESERVING. Never use
 * toLowerCase() on a file and index the original with its offsets: it changes
 * length ('İ' becomes two UTF-16 units). Every İ before a block then shifts the
 * offsets, so a genuine Turkish document reads as unknown and, worse, a <style>
 * close can land late enough to skip over an injected <script>, and a file
 * carrying foreign code reads as genuine (home-desktop, measured).
 */
export const asciiLower = (s        )         => s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32))

const WS = (c                    ) => c === '\t' || c === '\n' || c === '\f' || c === '\r' || c === ' '
export function parseStartTag(html        , i        )                  {
  return html[i] === '<' ? readTag(html, i + 1) : null
}

/**
 * An END tag, read exactly like a start tag. The tokenizer parses attributes in
 * end tags too, quoted values included, and then drops them, so
 * `</p a="><b c='">` ends at its SECOND ">". Skipping an end tag to its first ">"
 * instead read `<b c='">'<script>` as one tag and missed the script after it
 * (both engines ran it). null if `i` isn't "</" and a letter, or it's unterminated.
 */
export function parseEndTag(html        , i        )                  {
  return html[i] === '<' && html[i + 1] === '/' ? readTag(html, i + 2) : null
}

/** A tag's name and attributes, from its name's first character. */
function readTag(html        , at        )                  {
  const m = /^([a-zA-Z][^\t\n\f\r />]*)/.exec(html.slice(at, at + 256))
  if (!m) return null
  const attrs = new Map                ()
  let duplicate = false, slash = false
  let j = at + m[0].length
  while (j < html.length) {
    const c = html[j]
    if (WS(c)) { j++; continue }
    if (c === '/') { slash = true; j++; continue } // a separator, or a self-closing mark
    if (c === '>') return { name: asciiLower(m[1]), attrs, duplicate, slash, end: j + 1 }
    // the name: a leading "=" is part of it; it ends at whitespace, "/", ">" or "="
    let k = j, name = ''
    if (html[k] === '=') { name = '='; k++ }
    while (k < html.length && !WS(html[k]) && html[k] !== '/' && html[k] !== '>' && html[k] !== '=') name += html[k++]
    name = asciiLower(name).replace(/\u0000/g, '�')
    let value = ''
    let p = k
    while (WS(html[p])) p++
    if (html[p] === '=') {
      p++
      while (WS(html[p])) p++
      if (html[p] === '"' || html[p] === "'") {
        const close = html.indexOf(html[p], p + 1)
        if (close < 0) return null
        value = html.slice(p + 1, close)
        k = close + 1
      } else {
        let e = p
        while (e < html.length && !WS(html[e]) && html[e] !== '>') e++
        value = html.slice(p, e)
        k = e
      }
    }
    if (attrs.has(name)) duplicate = true
    else attrs.set(name, value)
    j = k
  }
  return null // unterminated
}

/**
 * ONE walk over the file, in document order, tag by tag, as a browser's
 * tokenizer meets them. Both scanBlocks and markupProblems read it, so the
 * blocks gate1 hashes and the markup it judges come from the SAME reading.
 * Searching for "<script" or "<style" instead finds them where a browser never
 * would: inside another tag's name. In `<meta<style><script>…` a browser sees ONE
 * tag, named "meta<style", and then a real <script> that runs. A search saw a
 * <style> whose close swallowed the script (home-ios, found by a WebKit oracle).
 */
                                                                        
const TAG_NAME = /^[a-z][a-z0-9-]*$/

/**
 * The ids the loader reads its code from. It finds them with
 * document.getElementById, which matches an element of any kind by its id with
 * character references decoded. So gate 1 requires exactly one element in the
 * whole file per code id, compared the same way, and that one is the pinned block.
 */
const CODE_IDS = ['bento-rt', 'bento-rt-css']         
/**
 * Ids that must name exactly one element in the file: the code ids, and the
 * document block (the runtime reads its document by id, while hosts read docId
 * from the block they parse: the two must be the same element).
 */
const UNIQUE_IDS                    = [...CODE_IDS, 'bento-doc']

/**
 * An attribute value with its NUMERIC character references decoded, as a browser
 * decodes them: `&#` then decimal digits, or `&#x`/`&#X` then hex digits, the ";"
 * optional; zero, a surrogate, or past U+10FFFF becomes U+FFFD. (A browser maps
 * 0x80-0x9F through windows-1252; those decode to non-ASCII either way.) Named
 * references are left as written: of the 2,231 in the HTML spec, the only one
 * that decodes to an ASCII letter, digit or "-" is `&fjlig;` ("fj"), and no
 * unique id contains "fj", so a value holding a named reference never equals one,
 * decoded or not (measured against https://html.spec.whatwg.org/entities.json).
 * Exact, then, for the one question it is asked: does this id name a code block?
 */
/**
 * A URL attribute's value as a browser reads it. The tokenizer has already turned
 * a raw NUL into U+FFFD (which the URL parser does NOT trim); then references are
 * decoded and C0 controls and spaces trimmed.
 */
const urlValue = (v        )         => decodeNumericRefs(v.replace(/\u0000/g, '\uFFFD')).replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '')
/** ASCII whitespace trimmed, as a browser trims a token (never JavaScript's wider trim()). */
const asciiTrim = (v        )         => v.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '')
/** A data: URL (scheme ASCII case-insensitive). A named reference leaves "&" in place, so it never passes. */
const isDataUrl = (v        )          => /^data:/i.test(urlValue(v))
/** A same-document reference ("#…") or a data: URL: the only hrefs a <use>/<image> may carry. */
const localRef = (v        )          => urlValue(v).startsWith('#') || isDataUrl(v)

export function decodeNumericRefs(v        )         {
  return v.replace(/&#(?:[xX]([0-9a-fA-F]+)|([0-9]+));?/g, (_m, h                    , d                    ) => {
    const n = h !== undefined ? parseInt(h, 16) : parseInt(d , 10)
    return Number.isFinite(n) && n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '\uFFFD'
  })
}
/** Elements whose content is TEXT to a browser, never tags, up to their real end tag. */
const RAW_TEXT = ['script', 'style', 'textarea', 'title']

/**
 * Where a raw-text element really ends: "</name" (ASCII case-insensitive)
 * followed by whitespace, "/" or ">", as the tokenizer requires. "</scriptx>"
 * is text inside the script, not its end. -1 if it never ends.
 */
function rawTextEnd(lower        , name        , from        )         {
  let at = from
  while ((at = lower.indexOf(`</${name}`, at)) !== -1) {
    const c = lower[at + 2 + name.length]
    if (c === undefined || WS(c) || c === '/' || c === '>') return at
    at += 2
  }
  return -1
}
function walk(html        )       {
  const blocks          = [], problems           = []
  const codeIds = new Map                ()
  const tags             = []
  const lower = asciiLower(html)
  let i = 0
  while ((i = html.indexOf('<', i)) !== -1) {
    if (html.startsWith('<!--', i)) {
      // "<!-->" and "<!--->" are whole (empty) comments to a browser
      if (html.startsWith('<!-->', i)) { i += 5; continue }
      if (html.startsWith('<!--->', i)) { i += 6; continue }
      // a comment ends at "-->" or at "--!>", whichever comes first, as the
      // tokenizer ends it
      const dash = html.indexOf('-->', i + 4), bang = html.indexOf('--!>', i + 4)
      const end = dash < 0 ? bang : bang < 0 ? dash : Math.min(dash, bang)
      if (lower.slice(i + 4, end < 0 ? html.length : end).includes('<script')) problems.push('a comment holds a <script>')
      if (end < 0) { problems.push('an unterminated comment'); break }
      i = end + (end === bang ? 4 : 3); continue
    }
    if (html[i + 1] === '/' && /[a-zA-Z]/.test(html[i + 2] ?? '')) {
      // an end tag: tokenized with the start tag's attribute rules (see parseEndTag)
      const et = parseEndTag(html, i)
      if (!et) { problems.push('an unterminated end tag'); break }
      if (!TAG_NAME.test(et.name)) problems.push(`an end tag named ${JSON.stringify(et.name)}`)
      // a browser drops them, but they move where the tag ends: Bento writes none
      if (et.attrs.size) problems.push(`an end tag </${et.name}> carrying attributes`)
      i = et.end; continue
    }
    if (html.startsWith('</>', i)) { i += 3; continue } // ignored entirely
    // "<![CDATA[" is a bogus comment in HTML but CDATA inside <svg> or <math>,
    // where it ends at "]]>": the same bytes end in two places. Bento writes
    // no "<!" but comments and the doctype.
    if (html[i + 1] === '!' && !lower.startsWith('<!doctype', i)) problems.push('a "<!" that is neither a comment nor the doctype')
    if (html[i + 1] === '/' || html[i + 1] === '!' || html[i + 1] === '?') {
      // a doctype or a bogus comment: it ends at the first ">", quotes or not
      const end = html.indexOf('>', i + 2)
      if (end < 0) { problems.push('an unterminated tag'); break }
      i = end + 1; continue
    }
    if (!/^<[a-zA-Z]/.test(html.slice(i, i + 2))) { i++; continue } // a "<" that starts no tag is text
    const tag = parseStartTag(html, i)
    if (!tag) { problems.push('an unterminated start tag'); break }
    const name = tag.name
    tags.push(tag)
    // Bento writes only plain tag names. Anything else ("meta<style", a NUL, a
    // non-ASCII letter) is a tag a scanner and a browser may read differently.
    if (!TAG_NAME.test(name)) problems.push(`a start tag named ${JSON.stringify(name)}`)
    if (['iframe', 'object', 'embed', 'base'].includes(name)) problems.push(`a <${name}>`)
    // raw text to a browser (noscript too, with scripting on), so a "<!--" in
    // them starts no comment: Bento writes none of these
    if (['xmp', 'noembed', 'noframes', 'noscript', 'plaintext'].includes(name)) problems.push(`a <${name}>`)
    if (name === 'meta' && /^\s*(refresh|content-security-policy)\s*$/i.test(tag.attrs.get('http-equiv') ?? '')) problems.push('a <meta> refresh or CSP')
    // a browser decodes character references before it compares: "&#114;efresh"
    // IS a refresh. Bento writes no "&" in an http-equiv, so any is refused.
    if (name === 'meta' && (tag.attrs.get('http-equiv') ?? '').includes('&')) problems.push('a <meta> http-equiv carrying a character reference')
    if (tag.attrs.has('id')) {
      const id = decodeNumericRefs(tag.attrs.get('id') )
      if (UNIQUE_IDS.includes(id)) codeIds.set(id, (codeIds.get(id) ?? 0) + 1)
    }
    if ([...tag.attrs.keys()].some((n) => n.startsWith('on'))) problems.push(`an on*= attribute on <${name}>`)
    // Markup that reaches the network or sends what a person types, which no
    // genuine file carries (measured across every shell and save, 2026-11-29):
    // a form, a ping, an svg <use>/<image>/<feImage> pointing anywhere but this
    // document or a data: URL, and any <link> but the data: favicon slides writes.
    // NOT a beacon ban: <img>, media, CSS url() and the like still fetch, and are
    // the host CSP's to govern (img-src/media-src).
    if (name === 'form') problems.push('a <form>')
    if (tag.attrs.has('ping')) problems.push(`a ping= attribute on <${name}>`)
    if ((name === 'use' || name === 'image' || name === 'feimage') && ['href', 'xlink:href'].some((n) => tag.attrs.has(n) && !localRef(tag.attrs.get(n) ))) problems.push(`a <${name}> whose href is not "#…" or data:`)
    if (name === 'link' && !(asciiTrim(asciiLower(tag.attrs.get('rel') ?? '')) === 'icon' && isDataUrl(tag.attrs.get('href') ?? ''))) problems.push('a <link> other than a data: icon')
    if (name === 'script' && (tag.duplicate || tag.slash)) problems.push(`a <script> start tag with a ${tag.duplicate ? 'duplicate attribute' : '"/" between attributes'} (Bento writes neither)`)
    if (RAW_TEXT.includes(name)) {
      const close = rawTextEnd(lower, name, tag.end)
      if (close < 0) { problems.push(`an unterminated <${name}>`); break }
      // Text only in HTML. Inside <svg> or <math> the same three elements are
      // FOREIGN content: the tokenizer reads tags there, <title> is an HTML
      // integration point, and <img>, <meta>, <iframe>... break out of <style>.
      // So `<svg><title><iframe src=…>` loads a page that a text reading never
      // sees. Telling which context a tag sits in needs the whole tree builder
      // (integration points, breakout tags, foster parenting), not a token
      // walk, so refuse in EVERY context any "<" that could start markup: one
      // before a letter, "!", "/" or "?". That covers "<script" too. Bento
      // writes none there (a title is serialized with "<" escaped, and its
      // stylesheets hold no "<"), and a "<" before anything else ("a < b",
      // "<3") is text in every context.
      if (name !== 'script' && /<[a-zA-Z!/?]/.test(html.slice(tag.end, close))) problems.push(`a <${name}> holds markup, which is a tag inside <svg> or <math>`)
      if (name === 'textarea' || name === 'title') { i = close; continue }
      const et = parseEndTag(html, close)
      if (!et) { problems.push(`an unterminated </${name}>`); break }
      const get = (n        ) => tag.attrs.has(n) ? tag.attrs.get(n)  : null
      blocks.push({
        tag: name                      , attrs: html.slice(i, tag.end), text: html.slice(tag.end, close),
        tagStart: i, start: tag.end, end: et.end,
        type: get('type'), id: get('id'), src: get('src'), preview: tag.attrs.has('data-bento-preview'),
        duplicate: tag.duplicate, slash: tag.slash,
      })
      i = close; continue // its end tag is judged next, as an end tag
    }
    i = tag.end
  }
  for (const [id, n] of codeIds) if (n > 1) problems.push(`${n} elements carry the id ${id} (exactly one may)`)
  return { blocks, problems, tags }
}

/** Every start tag the walk meets, in document order, read exactly as gate 1 reads them (comments and raw text skipped). */
export function startTags(html        )             {
  return walk(html).tags
}

/** Every <script> and <style> element in the file, with its raw text, in document order. */
export function scanBlocks(html        )          {
  return walk(html).blocks
}

// --- the grammar (security, 2026-10-21) ------------------------------------------

/**
 * A <script> is inert ONLY if its type is exactly one of the data types Bento
 * writes. Everything else is executable: no type, a JavaScript type, "module",
 * an unknown type, a differently cased data type, and ANY src=. An executable
 * script must be exactly the pinned loader or remover by hash, or the file is
 * UNKNOWN. An allowlist, so a type browsers start running tomorrow can't pass as
 * data.
 */
export const DATA_TYPES                      = new Set(['application/bento+json', 'application/bento+lang', 'bento/deflate-b64', 'bento/deflate-b86', 'bento/lzma-b91'])
export const isDataScript = (b       )          => b.tag === 'script' && b.src === null && b.type !== null && DATA_TYPES.has(b.type)

/** Every script that isn't one of Bento's data blocks: each must be the pinned loader or remover. */
export const executableScripts = (blocks         )          => blocks.filter((b) => b.tag === 'script' && !isDataScript(b))

/**
 * Markup a genuine Bento file never carries, anywhere outside a script or style
 * element's own text:
 * - <iframe>, <object>, <embed> or <base>;
 * - <xmp>, <noembed>, <noframes>, <noscript> or <plaintext> (raw text);
 * - a "<!" that is neither a comment nor the doctype (CDATA in <svg>);
 * - a <meta> refresh or CSP;
 * - any on*= attribute;
 * - a comment holding a <script>;
 * - a <style>, <title> or <textarea> holding "<" before a letter, "!", "/"
 *   or "?" (markup, once the element sits inside <svg> or <math>);
 * - a data block containing "<".
 * Bento's data never contains "<": the JSON and language packs escape it, and
 * the b64/b86 alphabets exclude it. That also closes the "<!--<script"
 * double-escape state, where a later close tag doesn't end the element.
 * Returns the problems; [] = none.
 */
export function markupProblems(html        )           {
  const { blocks, problems } = walk(html)
  for (const b of blocks) if (isDataScript(b) && b.text.includes('<')) problems.push(`the ${b.type} block contains "<"`)
  // Defence in depth (home-ios, after #1022): Bento writes no U+0000 anywhere (its JSON
  // escapes control characters; measured: no genuine shell or save carries one), and
  // every tag a UTF-16 misreading of a file could hide carries one.
  if (html.includes('\u0000')) problems.push('a raw NUL character (Bento writes none)')
  return problems
}

// --- hashing ---------------------------------------------------------------------

const enc = new TextEncoder()
async function digest(s        )                      {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)                ))
}
/** sha256 HEX of a string's UTF-8 bytes: the encoding of every `blocks` pin. */
export async function sha256hex(s        )                  {
  return Array.from(await digest(s), (b) => b.toString(16).padStart(2, '0')).join('')
}
/** 'sha256-' + BASE64: the CSP encoding of every `scriptSrc` pin. Never compare it to a hex pin. */
export async function cspHash(s        )                  {
  let bin = ''
  for (const b of await digest(s)) bin += String.fromCharCode(b)
  return `sha256-${btoa(bin)}`
}

/**
 * Check a file against ONE release's pins: no foreign markup, exactly one block
 * per code id with a matching hash, and every executable script exactly the
 * pinned loader or remover. Returns the problems; [] = this release's file.
 */
export async function checkAgainstPins(html        , pins      )                    {
  const problems = [...markupProblems(html)]
  const blocks = scanBlocks(html)
  for (const id of CODE_IDS) {
    const found = blocks.filter((b) => b.id === id)
    if (found.length !== 1) problems.push(`${found.length} #${id} blocks (exactly one expected)`)
    else if ((await sha256hex(found[0].text)) !== pins.blocks[id]) problems.push(`#${id} does not match`)
  }
  const exec = executableScripts(blocks)
  const hashes = await Promise.all(exec.map((s) => sha256hex(s.text)))
  const allowed = new Set([pins.blocks.loader, pins.blocks.remover].filter(Boolean))
  exec.forEach((s, k) => {
    if (s.src !== null || !allowed.has(hashes[k])) problems.push(`an executable script that is neither the pinned loader nor the remover (${s.src !== null ? 'src=' + s.src : s.text.length + 'B'})`)
  })
  const n = (h               ) => hashes.filter((x) => x === h).length
  if (n(pins.blocks.loader) === 0) problems.push('no pinned loader')
  if (n(pins.blocks.loader) > 1) problems.push('more than one loader')
  if (pins.blocks.remover && n(pins.blocks.remover) > 1) problems.push('more than one remover')
  return problems
}

// --- the release history --------------------------------------------------------

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/
export function cmpVersion(a        , b        )         {
  const x = SEMVER.exec(a), y = SEMVER.exec(b)
  if (!x || !y) throw new Error(`gate1: not a version: ${!x ? a : b}`)
  for (let i = 1; i <= 3; i++) { const d = Number(x[i]) - Number(y[i]); if (d) return d }
  return 0
}
const entryOk = (e                          )                    => !!e && typeof e.version === 'string' && SEMVER.test(e.version) &&
  /^[0-9a-f]{64}$/.test(e.sha256 ?? '') && typeof e.at === 'string' && e.pins?.v === 1 && typeof e.pins.blocks === 'object'

/** A history payload's shape problems; [] = well-formed (versions unique, newest first). */
export function historyProblems(h                            )           {
  const p           = []
  if (!h || h.v !== 1) p.push(`version ${h?.v} (expected 1)`)
  if (typeof h?.app !== 'string' || !h.app) p.push('no app')
  if (!Array.isArray(h?.releases)) { p.push('no releases'); return p }
  const seen = new Set        ()
  h.releases.forEach((e, i) => {
    if (!entryOk(e)) { p.push(`entry ${i} is malformed`); return }
    if (seen.has(e.version)) p.push(`version ${e.version} appears twice`)
    seen.add(e.version)
    const prev = h.releases[i - 1]
    if (i > 0 && entryOk(prev) && cmpVersion(prev.version, e.version) <= 0) p.push(`entries are not newest-first at ${e.version}`)
  })
  return [...p, ...floorProblems(h)]
}

const HISTORY_KEYS = ['app', 'v', 'releases', 'unsafe']
const MARK_KEYS = ['version', 'fixed', 'at', 'ref']
const MARK_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/
const MARK_REF = /^[A-Za-z0-9._-]{1,40}$/
export const MAX_MARKS = 256

/**
 * The security floor's grammar (B5): the payload's top-level keys are exactly
 * app, v, releases and an optional `unsafe`, and every mark is exactly
 * {version, fixed, at, ref}, both versions held, fixed newer and itself
 * unmarked, unique, newest-first. STRICT: an unknown key must never silently
 * drop a mark. A release that fixes nothing newer can't be marked, so the
 * newest release is never below the floor.
 */
export function floorProblems(h                            )           {
  const p           = []
  if (!h || typeof h !== 'object') return p
  for (const k of Object.keys(h)) if (!HISTORY_KEYS.includes(k)) p.push(`unknown top-level key ${JSON.stringify(k)}`)
  if (!('unsafe' in h)) return p
  const marks = h.unsafe
  if (!Array.isArray(marks)) { p.push('unsafe is not a list'); return p }
  if (marks.length > MAX_MARKS) { p.push(`more than ${MAX_MARKS} marks`); return p }
  const held = new Set(Array.isArray(h.releases) ? h.releases.map((e) => e?.version) : [])
  const marked = new Set        ()
  for (const m of marks) if (m && typeof m === 'object' && typeof m.version === 'string') marked.add(m.version)
  const seen = new Set        ()
  marks.forEach((m, i) => {
    if (!m || typeof m !== 'object' || Array.isArray(m)) { p.push(`mark ${i} is not an object`); return }
    const keys = Object.keys(m)
    if (keys.length !== MARK_KEYS.length || !MARK_KEYS.every((k) => keys.includes(k))) { p.push(`mark ${i} has keys ${keys.join(',')} (expected ${MARK_KEYS.join(',')})`); return }
    if (typeof m.version !== 'string' || !SEMVER.test(m.version) || typeof m.fixed !== 'string' || !SEMVER.test(m.fixed)) { p.push(`mark ${i} names a malformed version`); return }
    if (!held.has(m.version)) p.push(`mark on ${m.version}, which is not in the history`)
    if (!held.has(m.fixed)) p.push(`mark on ${m.version} is fixed by ${m.fixed}, which is not in the history`)
    if (cmpVersion(m.fixed, m.version) <= 0) p.push(`mark on ${m.version} is fixed by ${m.fixed}, which is not newer`)
    if (marked.has(m.fixed)) p.push(`mark on ${m.version} is fixed by ${m.fixed}, which is itself marked`)
    if (seen.has(m.version)) p.push(`${m.version} is marked twice`)
    seen.add(m.version)
    const prev = marks[i - 1]
    if (i > 0 && typeof prev?.version === 'string' && SEMVER.test(prev.version) && cmpVersion(prev.version, m.version) <= 0) p.push(`marks are not newest-first at ${m.version}`)
    if (typeof m.at !== 'string' || !MARK_AT.test(m.at)) p.push(`mark on ${m.version} has a malformed time`)
    if (typeof m.ref !== 'string' || !MARK_REF.test(m.ref)) p.push(`mark on ${m.version} has a malformed ref`)
  })
  return p
}

/** The mark on `version` in a well-formed history, or null: the release is above the floor. */
export function markOf(h         , version        )                    {
  return h.unsafe?.find((m) => m.version === version) ?? null
}

const same = (a         , b         ) => JSON.stringify(a) === JSON.stringify(b)

/**
 * A HOST's acceptance of an incoming, already signature-verified history, given
 * the newest it holds: ANTI-ROLLBACK. It refuses one that lacks a held entry,
 * changes one, or rolls the newest version back. (With a well-formed history
 * the last is implied by the first, and is kept as defence in depth.)
 */
export function acceptHistory(held                , incoming         , app        )                                               {
  const problems = historyProblems(incoming)
  if (problems.length) return { ok: false, reason: `malformed: ${problems[0]}` }
  if (incoming.app !== app) return { ok: false, reason: `for ${incoming.app}, not ${app}` }
  if (!held) return { ok: true }
  if (!incoming.releases.length || (held.releases.length && cmpVersion(incoming.releases[0].version, held.releases[0].version) < 0)) {
    return { ok: false, reason: 'rollback: its newest release is older than the newest already held' }
  }
  for (const e of held.releases) {
    const there = incoming.releases.find((x) => x.version === e.version)
    if (!there) return { ok: false, reason: `rollback: it lacks ${e.version}, which is already held` }
    if (!same(there, e)) return { ok: false, reason: `${e.version} changed: a history never changes an entry` }
  }
  // a mark is permanent: a replay of the history from before a mark (even at the
  // SAME newest release) must never lift it
  for (const m of held.unsafe ?? []) {
    const there = (incoming.unsafe ?? []).find((x) => x.version === m.version)
    if (!there) return { ok: false, reason: `rollback: it lacks the mark on ${m.version}` }
    if (!same(there, m)) return { ok: false, reason: `${m.version}'s mark changed: a mark is never changed` }
  }
  return { ok: true }
}

/** The ONE entry matching every block of the file, or null (none, or more than one: UNKNOWN). */
export async function matchRelease(history         , html        )                               {
  const rt = scanBlocks(html).filter((b) => b.id === 'bento-rt')
  if (rt.length !== 1) return null
  const rtHash = await sha256hex(rt[0].text)
  const full                 = []
  for (const e of history.releases.filter((x) => x.pins.blocks['bento-rt'] === rtHash)) {
    if ((await checkAgainstPins(html, e.pins)).length === 0) full.push(e)
  }
  return full.length === 1 ? full[0] : null
}

// --- the served path ----------------------------------------------------------------

/**
 * The CSP a host serves a verified document under (security §17/§18, §36a):
 * scripts hash-pinned to the release's loader and remover, plus blob: for the
 * runtime the loader imports; styles 'unsafe-inline' (the sanitizer is the style
 * control); everything else closed. `frameAncestors` is the host's own value.
 */
export function hostPolicy(pins      , frameAncestors = "'none'")         {
  return [
    "default-src 'none'",
    `script-src ${pins.scriptSrc.map((h) => `'${h}'`).join(' ')} blob:`,
    "style-src 'unsafe-inline'",
    'img-src data: blob: https:',
    'media-src data: blob: https:',
    'font-src data: blob:',
    'connect-src https://bento.page https://sync.bento.page wss://sync.bento.page',
    'frame-src https:',
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "worker-src 'none'",
    `frame-ancestors ${frameAncestors}`,
  ].join('; ')
}

                           
                                                                                                                               
                                                                                         
                                          

/**
 * THE served-path gate: is this file one genuine release's? The history must
 * already have passed the release-key signature check and acceptHistory().
 */
export async function verifyServed(html        , history         , opts                              = {})                         {
  const problems = historyProblems(history)
  if (problems.length) return { verdict: 'unknown', reason: `the history is malformed: ${problems[0]}` }
  const release = await matchRelease(history, html)
  if (!release) {
    const markup = markupProblems(html)
    return { verdict: 'unknown', reason: markup.length ? markup[0] : 'no single release matches every block' }
  }
  return { verdict: 'genuine', release, csp: hostPolicy(release.pins, opts.frameAncestors), unsafe: markOf(history, release.version) }
}

/**
 * A served file, judged against EVERY history the host holds. A fresh shell (as
 * New writes it, and as a release publishes it) has an empty document block, so
 * nothing in the file says which app it is: never pick the history by a name read
 * from the file or by a directory name. Exactly one app's history must match;
 * none, or more than one, is UNKNOWN. The verdict names the app that matched.
 */
export async function verifyServedHeld(html        , held           , opts                              = {})                                            {
  const hits                                           = []
  for (const h of held) {
    const v = await verifyServed(html, h, opts)
    if (v.verdict === 'genuine') hits.push({ app: h.app, v })
  }
  if (hits.length === 1) return { ...hits[0].v, app: hits[0].app }
  return { verdict: 'unknown', reason: hits.length ? `${hits.length} held histories match (${hits.map((x) => x.app).join(', ')})` : 'no held history matches' }
}

// --- the strict file:// fallback (vault's strict verifier; security §15) ------------

const CLOSE = '</' + 'script>'
const DOC_ANCHOR = ' id="bento-doc"'
const DOC_OPEN = '<script type="application/bento+json" id="bento-doc">'

/** What the strict check compares against, taken from a GENUINE saved file of a release. */
                                 
                                                                         
                  
                                                                                               
                        
 

function collapse(h        , remover               )                              {
  const count = (n        ) => h.split(n).length - 1
  if (count(DOC_ANCHOR) !== 1) return { refuse: `doc anchor count ${count(DOC_ANCHOR)}` }
  const di = h.indexOf(DOC_ANCHOR), dOpen = h.lastIndexOf('<', di), dTagEnd = h.indexOf('>', di) + 1, dEnd = h.indexOf(CLOSE, di) + CLOSE.length
  if (h.slice(dOpen, dTagEnd) !== DOC_OPEN) return { refuse: 'doc block opening tag altered' }
  if (dEnd < CLOSE.length || h.slice(dTagEnd, dEnd - CLOSE.length).includes('<')) return { refuse: '"<" inside the doc block' }
  h = h.slice(0, dOpen) + '<!--DOC-->' + h.slice(dEnd)
  if (count('data-bento-preview') > 0) {
    if (!remover || count('<script data-bento-preview') !== 1 || count(remover) !== 1) return { refuse: 'remover missing, altered or repeated' }
    const pOpen = h.lastIndexOf('<', h.indexOf('data-bento-preview')), rem = h.indexOf(remover), body = h.slice(pOpen, rem)
    if (/<script/i.test(body)) return { refuse: 'script inside the preview markup' }
    if (/\son[a-z]+\s*=/i.test(body) || /javascript:/i.test(body)) return { refuse: 'handler or javascript: in the preview markup' }
    h = h.slice(0, pOpen) + '<!--PREVIEW-->' + h.slice(rem + remover.length)
  }
  return h.replace(/<title>[^<]*<\/title>/, '<title><!--TITLE--></title>')
}

/** The strict expectation from a GENUINE saved file of a release. */
export function strictExpectedFrom(genuineSave        )                 {
  const at = genuineSave.indexOf('<script data-bento-preview')
  const remover = at < 0 ? null : genuineSave.slice(at, genuineSave.indexOf(CLOSE, at) + CLOSE.length)
  const skeleton = collapse(genuineSave, remover)
  if (typeof skeleton !== 'string') throw new Error(`gate1: the genuine save fails its own strict check: ${skeleton.refuse}`)
  return { skeleton, remover }
}

/**
 * The strict check: each variable span (the doc block, the preview, the title)
 * is type-checked to its exact allowed form and collapsed. Then EVERYTHING else
 * must equal the release's saved skeleton, byte for byte, over the WHOLE string,
 * bound at both ends. That final compare is what's load-bearing: it caught every
 * one of security's adversarial rows (§15). The span guards are defence in
 * depth that let the variable spans legitimately vary.
 */
export function verifyStrict(html        , expected                )                                               {
  const c = collapse(html, expected.remover)
  if (typeof c !== 'string') return { ok: false, reason: c.refuse }
  return c === expected.skeleton ? { ok: true } : { ok: false, reason: 'skeleton differs from the release\'s saved form' }
}
