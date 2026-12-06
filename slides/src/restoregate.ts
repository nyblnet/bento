// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The gate a document kept in THIS BROWSER passes before it replaces the one
// that is open: the "Restore your unsaved changes?" snapshot and every entry
// in Version history.
//
// WHY IT IS A GATE AT ALL. Those snapshots are not the file. They live in
// IndexedDB under the deck's docId, and on file:// every local .bento.html
// shares one origin — so the store is shared too, readable and writable by
// any other local document. A snapshot is therefore foreign input that arrives
// behind the most trusting prompt in the app ("restore YOUR changes"), and it
// used to go straight into store.replaceDoc as raw JSON.
//
// So it is held to what a pasted clip is held to (untrusted.ts rebuilds every
// slide, layout, asset and font key by key; anything unknown or malformed is
// DROPPED, never repaired), and it never brings its own identity or
// capability: the docId, the live-session credentials (`collab`) and the file
// mode (`readonly`) are the OPEN FILE's, whatever the snapshot says. Content
// is restored; who the deck is, which room it syncs with and whether it can be
// edited are not. A snapshot whose content survives the gate but differs from
// the file is still offered — the point is that what it can do is bounded.
//
// Deliberately DOM-free, so the rig runs it in node.

import { MODEL_KEYS } from './modelkeys.generated'
import { FORMAT, parseDoc, type BentoDoc, type Brand, type Slide, type TokenType, type TokenValue } from './model'
import { internBrandAssets, isValidName, isValidRef } from './brand'
import { LIMITS, SLIDE_CHECKS, checkElementProp, sanitizeAssets, sanitizeFonts, sanitizeSlide, withDropReport, withPathSegment, type Dropped } from './untrusted'
import { TOKEN_TYPES, protoName, tokenName } from './tokens'
import { FROM_LIVE } from '../../kernel/src/docfields.ts'

const DOC_KEYS = new Set<string>(MODEL_KEYS.doc)
/** Identity and capability: always the open file's, never the snapshot's. Shared
 *  with the Store's undo/redo (store.ts restore()), which keeps the same set live
 *  so Cmd-Z never resurrects an old docId, a stale sharing flag, or a dropped
 *  read-only mode. Now the kernel list, re-exported here. Its extra `template` is a
 *  no-op for slides: template is written only on the Save-as-template clone, never
 *  on a live editing doc, so there is never a live value to keep — the snapshot's
 *  template is dropped exactly as before (pinned by a rig). */
export { FROM_LIVE }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** A plain value a settings object may hold: a bounded string, a finite
 *  number, a boolean, or a short list of those. Anything else is dropped. */
function plain(v: unknown): boolean {
  if (typeof v === 'string') return v.length <= LIMITS.scalar * 5
  if (typeof v === 'number') return Number.isFinite(v)
  if (typeof v === 'boolean') return true
  if (Array.isArray(v)) return v.length <= 64 && v.every((x) => typeof x !== 'object' && plain(x))
  return false
}

/** Settings objects (theme, meta, present, size) keep plain values, and one
 *  nested level of them (theme.codePalette is a map of colours) — the deepest
 *  any of them goes. Anything deeper or stranger is dropped. */
function plainObject(v: unknown, path: string, dropped: Dropped[], depth = 0): Record<string, unknown> | undefined {
  if (!isObj(v)) { dropped.push({ path, reason: 'not an object — dropped' }); return undefined }
  const out: Record<string, unknown> = {}
  for (const [k, x] of Object.entries(v)) {
    if (k === '__proto__') continue
    if (plain(x)) out[k] = x
    else if (depth === 0 && isObj(x)) { const o = plainObject(x, `${path}/${k}`, dropped, 1); if (o) out[k] = o }
    else dropped.push({ path: `${path}/${k}`, reason: 'not a plain value — dropped' })
  }
  return out
}

/**
 * theme.tokens: deeper than a settings object goes, so it has its own rule.
 * Names must be token names (tokens.ts), values per mode a finite number or a
 * colour the element gate would take for a fill — a bound value is written
 * straight into elements, so a token is a colour at the same trust level.
 */
function tokens(v: unknown, dropped: Dropped[]): BentoDoc['theme']['tokens'] {
  if (!isObj(v) || !isObj(v.set)) { dropped.push({ path: '/theme/tokens', reason: 'not a token set — dropped' }); return undefined }
  const str = (x: unknown) => typeof x === 'string' && x.length <= 64
  const out: NonNullable<BentoDoc['theme']['tokens']> = { set: {} }
  // a mode name is a key of every token's values: never one that reaches into Object.prototype
  const modeName = (x: unknown) => str(x) && !protoName(x as string)
  if (Array.isArray(v.modes) && v.modes.length <= 16 && v.modes.every(modeName)) out.modes = v.modes as string[]
  if (modeName(v.mode)) out.mode = v.mode as string
  for (const [name, tok] of Object.entries(v.set).slice(0, 500)) {
    if (name === '__proto__' || !tokenName(`$${name}`) || !isObj(tok) || !TOKEN_TYPES.includes(tok.type as TokenType) || !isObj(tok.values)) {
      dropped.push({ path: `/theme/tokens/set/${name}`, reason: 'malformed token — dropped' }); continue
    }
    const type = tok.type as TokenType
    const values: Record<string, TokenValue> = {}
    for (const [m, x] of Object.entries(tok.values)) {
      if (protoName(m) || m.length > 64) continue
      const num = typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 1e6
      // each type held to the element rule for the property it is written into
      const ok = type === 'number' || type === 'fontSize' ? num
        : type === 'opacity' ? num && (x as number) >= 0 && (x as number) <= 1
        : type === 'fontFamily' ? checkElementProp('text', 'fontFamily', x)
        : type === 'shadow' ? (isObj(x) ? checkElementProp('shape', 'shadow', x) : { ok: false })
        : checkElementProp('shape', 'fill', x)
      const good = typeof ok === 'boolean' ? ok : ok.ok
      if (good) values[m] = (typeof ok === 'object' && ok.value !== undefined ? ok.value : x) as TokenValue
      else dropped.push({ path: `/theme/tokens/set/${name}/values/${m}`, reason: 'invalid value — dropped' })
    }
    out.set[name] = { type, values }
  }
  return out
}

/**
 * theme.brand: data:image URIs exceed plainObject's 1 KB scalar ceiling and
 * must be held to embedded pictures (brand.ts isValidRef: asset:<key> or
 * data:image/…; never markup, remote URLs or other schemes). Each key is checked individually so one bad field
 * does not cost the others.
 */
function brand(v: unknown, dropped: Dropped[]): Brand | undefined {
  if (!isObj(v)) { dropped.push({ path: '/theme/brand', reason: 'not an object — dropped' }); return undefined }
  const out: Brand = {}
  for (const [k, x] of Object.entries(v)) {
    if (k === '__proto__') continue
    if (!(MODEL_KEYS.themeBrand as readonly string[]).includes(k)) {
      dropped.push({ path: `/theme/brand/${k}`, reason: 'unknown key — dropped' }); continue
    }
    if (k === 'logo' || k === 'logoDark') {
      if (isValidRef(x)) out[k] = x
      else dropped.push({ path: `/theme/brand/${k}`, reason: 'invalid logo — expected asset:<key> or data:image/…' })
    } else if (k === 'name') {
      if (isValidName(x)) out.name = x
      else dropped.push({ path: '/theme/brand/name', reason: 'invalid value — dropped' })
    }
  }
  return Object.keys(out).length ? out : undefined
}

/** Relay blob references: { key, mime, size } and nothing else. */
function blobs(v: unknown, dropped: Dropped[]): BentoDoc['blobs'] {
  if (!isObj(v)) return undefined
  const out: NonNullable<BentoDoc['blobs']> = {}
  for (const [k, b] of Object.entries(v)) {
    if (k === '__proto__' || k.length > LIMITS.scalar) continue
    if (isObj(b) && typeof b.key === 'string' && b.key.length <= LIMITS.scalar && typeof b.mime === 'string' && b.mime.length <= 100 && typeof b.size === 'number' && Number.isFinite(b.size)) {
      out[k] = { key: b.key, mime: b.mime, size: b.size }
    } else dropped.push({ path: `/blobs/${k}`, reason: 'malformed blob reference — dropped' })
  }
  return out
}

/**
 * Gate a snapshot's JSON against the open document. Returns the document to
 * restore (with the live file's identity) and what was dropped, or null when
 * it is not a document at all / has no slide left — then it is never offered.
 */
export function gateRestored(json: string, live: BentoDoc): { doc: BentoDoc; dropped: Dropped[] } | null {
  let raw: unknown
  try { raw = JSON.parse(json) } catch { return null }
  if (!isObj(raw)) return null
  // A snapshot slide with no id is junk, never a slide autosave wrote. parseDoc
  // now MINTS a missing id (so a hand-written FILE still opens), which would
  // turn that junk into a blank slide worth offering — so it is dropped here,
  // first, exactly as sanitizeSlide below always dropped it.
  if (Array.isArray(raw.slides)) raw.slides = raw.slides.filter((s) => isObj(s) && typeof s.id === 'string' && s.id !== '')
  // parseDoc is the format check. A `template` flag makes it mint a new
  // identity and drop collab — harmless here, because identity is replaced
  // with the open file's below either way
  const base = parseDoc(JSON.stringify(raw)) as unknown as Record<string, unknown> | null
  if (!base) return null
  return sanitizeDoc(base, live)
}

const DEFAULT_SIZE = { width: 1280, height: 720 }

/**
 * THE structural gate for a whole document arriving from outside: a restored
 * snapshot (gateRestored, above) and pasted or scripted document JSON
 * (compactload.ts parseDocInputReport — "Replace from JSON…", loadDoc). `base`
 * has already passed parseDoc's format check.
 *
 * Rebuilt in the input's key order: keys outside the format dropped; slides and
 * layouts through sanitizeSlide, assets and fonts through their sanitizers,
 * blob refs shape-checked, settings objects kept to plain values. With `live`,
 * identity and capability (docId, collab, readonly) are the OPEN document's,
 * present or absent, whatever the input says — content is imported, identity
 * is not. Without `live` they are the input's own (no caller relies on that
 * yet; opening a file keeps its own identity by design). Null when no slide
 * survives.
 */
export function sanitizeDoc(base: Record<string, unknown>, live?: BentoDoc): { doc: BentoDoc; dropped: Dropped[] } | null {
  const liveRec = live as unknown as Record<string, unknown> | undefined
  const { result, dropped } = withDropReport(() => {
    const extra: Dropped[] = []
    const out: Record<string, unknown> = {}
    const gated = (list: unknown, where: string) => ((Array.isArray(list) ? list : []) as unknown[])
      .map((x, i) => withPathSegment(where, () => withPathSegment(String(i), () => sanitizeSlide(x))))
      .filter((x): x is Slide => x !== null)
    // walked in the SNAPSHOT's key order, so an honest snapshot comes back
    // byte-identical to what was saved
    for (const key of Object.keys(base)) {
      if (!DOC_KEYS.has(key)) { extra.push({ path: `/${key}`, reason: 'unknown document key — dropped' }); continue }
      if ((FROM_LIVE as readonly string[]).includes(key)) {
        if (liveRec) { if (liveRec[key] !== undefined) out[key] = liveRec[key] } else out[key] = base[key]
        continue
      }
      const v = base[key]
      switch (key) {
        case 'format': out.format = FORMAT; break
        case 'template': break
        case 'slides': out.slides = gated(v, 'slides'); break
        case 'layouts': out.layouts = gated(v, 'layouts'); break
        case 'assets': out.assets = sanitizeAssets(v); break
        case 'fonts': out.fonts = sanitizeFonts(v); break
        case 'blobs': { const b = blobs(v, extra); if (b) out.blobs = b; break }
        case 'title': if (typeof v === 'string' && v.length <= LIMITS.scalar * 5) out.title = v; break
        case 'version': case 'modified': if (typeof v === 'number' || typeof v === 'string') out[key] = v; break
        case 'theme': {
          const { tokens: tk, brand: br, ...rest } = isObj(v) ? v : {} as Record<string, unknown>
          const o = isObj(v) ? plainObject(rest, '/theme', extra) : plainObject(v, '/theme', extra)
          if (o) {
            const g = tk === undefined ? undefined : tokens(tk, extra)
            const b = br === undefined ? undefined : brand(br, extra)
            // back in the input's key order, so an honest snapshot round-trips byte-identical
            out.theme = Object.fromEntries(Object.keys(v as object).flatMap((k) =>
              k === 'tokens' ? (g ? [[k, g]] : [])
                : k === 'brand' ? (b ? [[k, b]] : [])
                  : k in o ? [[k, o[k]]] : []))
          }
          break
        }
        default: { const o = plainObject(v, `/${key}`, extra); if (o) out[key] = o }
      }
    }
    // identity the input left out is still the open document's
    if (liveRec) for (const k of FROM_LIVE) if (!(k in out) && liveRec[k] !== undefined) out[k] = liveRec[k]
    return { out, extra }
  })
  const doc = result.out as unknown as BentoDoc
  if (!Array.isArray(doc.slides) || !doc.slides.length) return null
  if (!doc.size || typeof doc.size.width !== 'number' || typeof doc.size.height !== 'number') doc.size = live?.size ?? { ...DEFAULT_SIZE }
  if (!isObj(doc.theme) && live) doc.theme = live.theme
  return { doc: internBrandAssets(doc), dropped: [...dropped, ...result.extra] }
}

/**
 * The guard a FILE gets when it is opened — booted from its own #bento-doc,
 * unlocked from its password envelope, or opened from disk into the editor.
 * Not the rebuild above: a file may come from a NEWER Bento, and dropping the
 * keys this version does not know would lose them on the next save (PLATFORM:
 * format additivity). So nothing is rebuilt and no key is dropped; only the
 * document-level fields that reach CSS outside the element sanitizers are
 * checked, BY VALUE, in place:
 *  - every slide and layout background, and theme.background (which the save
 *    preview writes straight into a style), by the same colour rule a pasted
 *    slide meets — a value that fails becomes "" (no background), the slide stays;
 *  - doc.fonts through sanitizeFonts: weight/style reach an @font-face rule raw.
 *    (The font SRC is held to embedded bytes in fonts.ts embeddedFontSrc, for
 *    every path.)
 * Identity — docId, collab, readonly — is the file's own and is not touched:
 * opening a shared file must still join its room and find its own history.
 * Returns what was neutralised, for the console.
 */
export function guardOpenedDoc(doc: BentoDoc): Dropped[] {
  const out: Dropped[] = []
  // '' is "no background" already — nothing to clear, nothing to report
  const okBackground = (v: unknown) => v === '' || SLIDE_CHECKS.background(v) !== undefined
  const guard = (list: unknown, where: string) => {
    if (!Array.isArray(list)) return
    list.forEach((s, i) => {
      if (!isObj(s) || !('background' in s) || okBackground(s.background)) return
      s.background = ''
      out.push({ path: `/${where}/${i}/background`, reason: 'not a colour — cleared' })
    })
  }
  guard(doc.slides, 'slides')
  guard(doc.layouts, 'layouts')
  const theme = doc.theme as unknown
  if (isObj(theme) && 'background' in theme && !okBackground(theme.background)) {
    theme.background = ''
    out.push({ path: '/theme/background', reason: 'not a colour — cleared' })
  }
  // theme.tokens under the same rule a restored snapshot gets: values are
  // written straight into elements, and a set that is missing or malformed
  // (an older shell's gate, a hand edit) is normalised rather than crashed on
  if (isObj(theme) && theme.tokens !== undefined) {
    const before = JSON.stringify(theme.tokens)
    const g = tokens(theme.tokens, out)
    if (g && (Object.keys(g.set).length || g.modes?.length)) theme.tokens = g
    else delete theme.tokens
    if (JSON.stringify(theme.tokens) !== before && !out.some((d) => d.path.startsWith('/theme/tokens'))) out.push({ path: '/theme/tokens', reason: 'normalised' })
  }
  if (doc.fonts !== undefined) {
    const after = sanitizeFonts(doc.fonts)
    if (JSON.stringify(after) !== JSON.stringify(doc.fonts)) {
      out.push({ path: '/fonts', reason: 'font entries outside the CSS-value rule — dropped or trimmed' })
    }
    doc.fonts = after
  }
  const interned = internBrandAssets(doc)
  if (interned !== doc) {
    doc.assets = interned.assets
    doc.theme = interned.theme
  }
  return out
}
