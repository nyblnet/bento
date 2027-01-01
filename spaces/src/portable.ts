// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The two portability exits: a page LEAVES as its own space, and a space
// ARRIVES nested inside this one.
//
// PURE, and deliberately DOM-FREE, for the same reason markdown.ts is: the
// cases that decide whether either direction loses data — an id that collides,
// a link that points outside what travelled, two spaces holding the same image
// under different keys — are cheap to assert in node under
// `scripts/test-spaces-model.ts` and miserable to click through. The browser
// halves (writing a shell, reading a file, sanitizing, committing) live in
// editor.ts and main.ts.
//
// IT DOES NOT SANITIZE. Both directions move html between documents; the
// importer runs `sanitizeInline` over every grafted block before it reaches the
// document, exactly as the Markdown import does. One security gate, in the
// place that already has the tests for it.

// `.ts` extensions ON PURPOSE: node resolves this module directly for the rig.
import { type SpacesDoc, type Page, type Block, repairId, pageAssetKeys, refTarget } from './model.ts'
import { designAssetKeys, designSource } from './designs.ts'
import { esc } from './sanitize.ts'
import { isPageRef } from './embed.ts'
import { allNotes, mergeNotes, renameRefs } from './footnotes.ts'
import { projectForCopy } from '../../kernel/src/docfields.ts'
import { relIds } from './fieldkinds.ts'
import { SPACES_FIELDS } from './docclass.ts'
import { trashedIds, withoutTrash } from './trash.ts'

/** An `<a href="#p/…">` in a block, however many attributes it carries. */
const PAGE_LINK = /<a\s([^>]*?)href="#p\/([^"]*)"([^>]*)>([\s\S]*?)<\/a>/g

/**
 * What a link that no longer has a target becomes.
 *
 * The literal `[[Name]]` the Markdown importer leaves behind, and for the same
 * reason it does: text that still says which page was meant is honest,
 * searchable, exports as correct Markdown, and RE-RESOLVES if the two halves
 * are ever brought back together (planImport resolves `[[wikilinks]]` against
 * the pages a space already has). A silent unlink is a lie about what the file
 * said; a link left pointing at an id that is not in the file is worse — it
 * looks live and goes nowhere, and after an import it can even land on a
 * STRANGER page that happens to hold that id.
 */
function literalLink(name: string, label: string): string {
  const shown = esc(name)
  return label === shown || !label ? `[[${shown}]]` : `[[${shown}|${label}]]`
}

/**
 * The keys of a document's RELATION fields — whose prop values are page ids
 * (relations.ts). Read off the raw schema: this module stays free of fields.ts.
 */
function relationKeys(doc: SpacesDoc): Set<string> {
  const out = new Set<string>()
  const fields = (doc as { fields?: unknown }).fields
  if (Array.isArray(fields)) {
    for (const f of fields) {
      if (f && typeof f === 'object' && (f as { vt?: unknown }).vt === 'relation' && typeof (f as { key?: unknown }).key === 'string') {
        out.add((f as { key: string }).key)
      }
    }
  }
  return out
}

/**
 * A RELATION VALUE IS A LIST OF PAGE REFERENCES, and follows the pages exactly
 * as a link does: an id that travelled takes its new name, and one that did
 * not is DROPPED — the same reason a link to it becomes text: left in, it
 * names nothing here, or, after a graft, a STRANGER page that happens to hold
 * that id. The block's readable html still names every page by title, so
 * nothing the author can read is lost. Returns how many ids changed and how
 * many were dropped; leaves a value it cannot read as ids alone.
 */
function remapRelation(
  b: Block, keys: Set<string>, map: (id: string) => string | null,
): { changed: number; cut: number } {
  if (b.type !== 'prop' || !keys.has(String((b as { key?: unknown }).key ?? ''))) return { changed: 0, cut: 0 }
  const raw = (b as { value?: unknown }).value
  if (!Array.isArray(raw) && typeof raw !== 'string') return { changed: 0, cut: 0 }
  let changed = 0
  let cut = 0
  const next: string[] = []
  for (const id of relIds(raw)) {
    const to = map(id)
    if (to === null) { cut++; continue }
    if (to !== id) changed++
    if (!next.includes(to)) next.push(to)
  }
  if (changed || cut) (b as { value?: unknown }).value = next
  return { changed, cut }
}

/**
 * Rewrite every `#p/<id>` in one block's html.
 *
 * `map` answers with the id the link should carry now, or `null` to make it
 * text. Returns the html and how many of each happened.
 */
function relink(
  html: string,
  map: (target: string) => { id: string } | { text: string },
): { html: string; changed: number; cut: number } {
  let changed = 0
  let cut = 0
  const out = html.replace(PAGE_LINK, (whole, pre: string, target: string, post: string, label: string) => {
    const r = map(target)
    if ('id' in r) {
      if (r.id === target) return whole
      changed++
      return `<a ${pre}href="#p/${esc(r.id)}"${post}>${label}</a>`
    }
    cut++
    return literalLink(r.text, label)
  })
  return { html: out, changed, cut }
}

/** Every asset key a block references (`asset:<key>`). */
function assetKeysOf(b: Block): string[] {
  const out: string[] = []
  for (const v of [b.src, (b as Record<string, unknown>).poster]) {
    if (typeof v === 'string' && v.startsWith('asset:')) out.push(v.slice(6))
  }
  return out
}

const rewriteAssetRefs = (b: Block, map: Map<string, string>): void => {
  for (const k of ['src', 'poster'] as const) {
    const v = (b as Record<string, unknown>)[k]
    if (typeof v === 'string' && v.startsWith('asset:')) {
      const next = map.get(v.slice(6))
      if (next) (b as Record<string, unknown>)[k] = `asset:${next}`
    }
  }
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

// ---------------------------------------------------------------------------
// OUT: a page (and, by choice, its subtree) as its own space
// ---------------------------------------------------------------------------

export interface ExtractStats {
  pages: number
  blocks: number
  assets: number
  /** links that pointed OUT of what travelled, and are now text */
  unlinked: number
}

export interface ExtractOpts {
  /** carry the pages nested under the root as well */
  subtree?: boolean
  /**
   * The new document's id — SUPPLIED, never minted here.
   *
   * A fresh `docId` is not cosmetic. `docId` keys autosave recovery and, with
   * the credentials below, collaboration identity: an extract that kept its
   * parent's id is a FORK of that document, and opening it joins the parent's
   * room and syncs a three-page extract over a two-hundred-page space. The
   * caller passes the value so this stays pure and the rig can assert on it.
   */
  docId: string
  /** ISO stamp for `modified`; the caller owns the clock */
  now?: string
}

/**
 * The pages that travel: `rootId`, plus its descendants when asked.
 *
 * Walks the page tree by `parent`, carrying a visited set — store.ts records
 * why (two people dragging pages onto each other converge on a cycle, and a
 * subtree walk from inside one recurses until the stack gives out).
 */
export function subtreeIds(doc: SpacesDoc, rootId: string, subtree = true): string[] {
  const out = [rootId]
  if (!subtree) return out
  const seen = new Set(out)
  for (let i = 0; i < out.length; i++) {
    const parent = out[i]
    for (const p of doc.pages) {
      if (p.parent === parent && !seen.has(p.id)) { seen.add(p.id); out.push(p.id) }
    }
  }
  // document order, so the extract reads the way the sidebar did
  const order = new Map(doc.pages.map((p, i) => [p.id, i]))
  return out.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
}

/**
 * A page (and its subtree) as a complete, self-contained bento/spaces document.
 *
 * Everything the format guarantees survives: unknown top-level fields, unknown
 * per-page fields and unknown block types are all carried through untouched
 * (PLATFORM §3). The kernel's copy table builds it (tier 'duplicate',
 * docclass.ts). Exactly four things are deliberately NOT carried:
 *
 *   · `collab` — every credential in it. The room, the read key, the writer and
 *     owner private keys and the invite chain are the capability to read and
 *     write the WHOLE space; an extract of three pages that carries them hands
 *     the recipient the other two hundred. The copy paths strip private keys
 *     for reader copies; an extract is a different document, so it keeps none.
 *   · `template` — it re-mints `docId` on every open (model.ts), and a document
 *     that was just given a deliberate identity must keep it.
 *   · the in-file history (`revisions`, `trail`): it records the whole space.
 *   · assets nobody in the extract references. An export that carries the whole
 *     document's images is a copy with pages hidden, not an extract — and the
 *     images are the only thing in a space with real weight.
 *
 * `readonly` IS kept: a reading copy that extracts into an editable file would
 * quietly upgrade what the sender chose.
 */
export function extractSpace(
  doc: SpacesDoc,
  rootId: string,
  opts: ExtractOpts,
): { doc: SpacesDoc; stats: ExtractStats } {
  // THE TRASH STAYS BEHIND. An extract is a file for somebody else, so a
  // deleted subpage, a picture only a deleted page used and a link into one
  // must not travel (trash.ts dropTrash). When the page asked for is itself in
  // the Trash, that is a person exporting the deleted page on purpose: it is
  // taken as it is here and arrives as an ORDINARY page below — carrying its
  // mark across would hand over a file whose every page is deleted.
  const rootBinned = trashedIds(doc).has(rootId)
  const worn = rootBinned ? designSource(doc, rootId) : null
  if (rootBinned) {
    // out of the Trash first, so that whatever ELSE is in it stays behind
    doc = { ...doc, pages: doc.pages.map((p) => {
      if (p.id !== rootId) return p
      const { trashed: _t, parent: _p, ...page } = p
      if (page.design === undefined && worn?.from === 'ancestor' && typeof worn.name === 'string') page.design = worn.name
      return page as Page
    }) }
  }
  doc = withoutTrash(doc)
  const ids = subtreeIds(doc, rootId, opts.subtree !== false)
  const inSet = new Set(ids)
  const titleOf = new Map(doc.pages.map((p) => [p.id, p.title]))
  const pages: Page[] = doc.pages.filter((p) => inSet.has(p.id)).map((p) => clone(p))

  let unlinked = 0
  // A BLOCK LINK (`#p/<page>/<block>`) travels with its PAGE: the block is
  // on that page, so it is in the extract exactly when the page is.
  const target = (raw: string): { id: string } | { text: string } => {
    const at = refTarget(raw, (id) => titleOf.has(id))
    return inSet.has(at.page) ? { id: raw } : { text: titleOf.get(at.page) ?? at.page }
  }
  const rels = relationKeys(doc)

  for (const p of pages) {
    // A DESIGN INHERITED FROM A PAGE THAT DOES NOT TRAVEL is pinned on the page
    // that wore it, BEFORE its parent is cut: a Ledger section's child exported
    // on its own must still look like Ledger, and the section is not in the
    // file to inherit from. A design the page sets itself, or takes from the
    // space (whose `design` travels in the clone below), needs nothing.
    // Only a page whose PARENT is cut: one inside the extract inherits from a
    // page that did travel, pinned or not.
    if (p.design === undefined && (p.id === rootId || !p.parent || !inSet.has(p.parent))) {
      const src = designSource(doc, p.id)
      if (src.from === 'ancestor' && src.pageId && !inSet.has(src.pageId) && typeof src.name === 'string') p.design = src.name
    }
    // the root becomes the home page of its own document, so it has no parent;
    // a child whose parent did not travel is re-homed onto the root rather than
    // left dangling (parseDoc drops such a parent anyway — doing it here keeps
    // the shape the author saw)
    if (p.id === rootId) delete p.parent
    else if (p.parent && !inSet.has(p.parent)) p.parent = rootId
    for (const b of p.blocks) {
      if (b.html) {
        const r = relink(b.html, target)
        b.html = r.html
        unlinked += r.cut
      }
      unlinked += remapRelation(b, rels, (id) => (inSet.has(id) ? id : null)).cut
      if (isPageRef(b) && !inSet.has(String(b.page))) {
        // a pagelink IS its target; with the target gone there is no block left
        // to be, so it becomes the same honest text an inline link becomes.
        //
        // AN EMBED IS THE SAME BLOCK-SHAPED REFERENCE and takes the same
        // treatment — more urgently, if anything: a pagelink whose target
        // stayed behind is a chip that does nothing, while an embed whose
        // target stayed behind is a page's worth of CONTENT that silently is
        // not in the extract. `anchor` goes with it; a section name is
        // meaningless once there is no page to find it on.
        unlinked++
        b.type = 'p'
        b.html = literalLink(titleOf.get(String(b.page)) ?? String(b.page), '')
        delete b.page
        delete b.anchor
        delete b.block
      }
    }
  }

  // ---- assets: only what travelled references ------------------------------
  const used = new Set<string>()
  for (const p of pages) {
    for (const k of pageAssetKeys(p)) used.add(k)
    for (const b of p.blocks) for (const k of assetKeysOf(b)) used.add(k)
  }
  // the templates travel (with the clone below), and so does what they show
  for (const x of Array.isArray(doc.templates) ? doc.templates : []) {
    for (const k of pageAssetKeys(x as unknown as Page)) used.add(k)
    for (const b of Array.isArray(x?.blocks) ? x.blocks : []) for (const k of assetKeysOf(b)) used.add(k)
  }
  // Fonts are the exception, and they are not an exception to the rule: a
  // `@font-face` the theme names is referenced by every page in the document.
  // Dropping it changes how the extract LOOKS, which an export must not do.
  const fonts = (doc.fonts ?? []).filter((f) => (doc.assets ?? {})[f.asset] !== undefined)
  for (const f of fonts) used.add(f.asset)
  // …and so is a face the space's DESIGN embeds: `design`/`designs` travel
  // with the clone below, so the bytes they name must travel too
  for (const k of designAssetKeys(doc)) used.add(k)
  const assets: Record<string, string> = {}
  for (const k of used) {
    const v = (doc.assets ?? {})[k]
    if (v !== undefined) assets[k] = v
  }

  const out: SpacesDoc = {
    // the kernel's copy table, tier 'duplicate' (docfields.ts): a new
    // identity, so docId and collab are RESET (omitted) — every credential in
    // collab is the capability to the WHOLE space — and the rest travels,
    // undeclared keys included
    ...projectForCopy(clone(doc), SPACES_FIELDS, 'duplicate'),
    docId: opts.docId,
    title: titleOf.get(rootId) || doc.title,
    pages,
    // The home page MUST exist in the new file. `homePage()` falls back to
    // pages[0], so a stale `home` would open on whichever page happened to sort
    // first — silently the wrong page, in the one file where the author chose.
    home: rootId,
    ...(Object.keys(assets).length ? { assets } : {}),
    ...(fonts.length ? { fonts } : {}),
    modified: opts.now ?? new Date().toISOString(),
  }
  if (!Object.keys(assets).length) delete out.assets
  if (!fonts.length) delete out.fonts
  // Two things the duplicate tier keeps and an EXTRACT must not, because an
  // extract is a few pages of a space, not the space:
  //   · `template` — it re-mints docId on every open, and this file was just
  //     given a deliberate identity (the kernel's duplicate tier keeps it,
  //     since a duplicated template is still the owner's template);
  //   · the in-file history (class 'history': revisions, trail) — it records
  //     the WHOLE space, so carrying it would hand over the pages left out.
  delete out.template
  for (const [k, cls] of Object.entries(SPACES_FIELDS)) if (cls === 'history') delete out[k]

  return {
    doc: out,
    stats: {
      pages: out.pages.length,
      blocks: out.pages.reduce((n, p) => n + p.blocks.length, 0),
      assets: Object.keys(out.assets ?? {}).length,
      unlinked,
    },
  }
}

// ---------------------------------------------------------------------------
// IN: another space, nested under a page of this one
// ---------------------------------------------------------------------------

export interface GraftStats {
  pages: number
  blocks: number
  /** ids this space already used, so the arriving copy was renamed */
  renamed: number
  /** links inside the import, repointed at the renamed ids */
  relinked: number
  /** links that named nothing in the imported file, and are now text */
  dropped: number
  /** images that travelled (a shared image is stored once, not twice) */
  assets: number
}

export interface GraftPlan {
  pages: Page[]
  /** asset entries to add — already keyed so nothing in the host is overwritten */
  assets: Record<string, string>
  fonts: NonNullable<SpacesDoc['fonts']>
  /** notes to ADD to the host's table — already deconflicted, and the arriving
   *  references already rewritten to match (src/footnotes.ts) */
  footnotes: Record<string, string>
  stats: GraftStats
}

/**
 * Another space's pages, ready to be pushed into this one under `under`.
 *
 * ID POLICY: an arriving id is KEPT when this space does not already use it,
 * and only a collision is renamed — the same rule parseDoc applies to a
 * duplicate within one file (first occurrence keeps the id). Keeping ids where
 * it is safe means a link, a backlink and a future CRDT node key all survive an
 * import that changes nothing; renaming everything unconditionally would churn
 * every id in a file for no reason.
 *
 * A replacement is derived from the BYTES with model.ts's `repairId`, not from
 * `Math.random` and not from `docId` — the reasoning is written beside that
 * function and applies unchanged here: two readers must be able to derive the
 * same answer from the same input, and `docId` moves under `template: true`.
 * Deterministic also means this rig can assert on it.
 *
 * Ids are unique across the WHOLE document and are never reused, so pages and
 * blocks are claimed from ONE namespace.
 */
export function planGraft(
  host: SpacesDoc,
  incoming: SpacesDoc,
  opts: { under?: string } = {},
): GraftPlan {
  // what the sender deleted does not land in this space's Trash, and an import
  // never opens on a deleted page
  incoming = withoutTrash(incoming, { dead: false })
  const taken = new Set<string>()
  for (const p of host.pages) {
    taken.add(p.id)
    for (const b of p.blocks) taken.add(b.id)
  }

  let renamed = 0
  const idMap = new Map<string, string>()
  const claim = (id: string, scope: string, ordinal: number, content: string): string => {
    if (id && !taken.has(id)) { taken.add(id); idMap.set(id, id); return id }
    let salt = 0
    let next = repairId(scope, ordinal, content, salt)
    while (taken.has(next)) next = repairId(scope, ordinal, content, ++salt)
    taken.add(next)
    if (id) { idMap.set(id, next); renamed++ }
    return next
  }

  const pages: Page[] = incoming.pages.map((p) => clone(p))
  // pages first, in pre-order, so a block's owning page id is final before its
  // own replacement is derived from it — parseDoc claims ids the same way
  pages.forEach((p, pi) => {
    const own = p.id
    p.id = claim(own, String(p.parent ?? ''), pi, p.title ?? '')
    p.blocks.forEach((b, bi) => {
      b.id = claim(b.id, p.id, bi, `${b.type}${b.html ?? ''}`)
    })
  })

  const arrived = new Set(incoming.pages.map((p) => p.id))
  const titleOf = new Map(incoming.pages.map((p) => [p.id, p.title]))

  // parents: inside the import they follow the rename; a root page is re-homed
  // under the chosen page of THIS space
  const hostPages = new Set(host.pages.map((p) => p.id))
  const under = opts.under && hostPages.has(opts.under) ? opts.under : undefined
  pages.forEach((p, i) => {
    const parent = incoming.pages[i].parent
    if (parent && arrived.has(parent)) p.parent = idMap.get(parent) ?? parent
    else if (under) p.parent = under
    else delete p.parent
  })

  // ---- links ---------------------------------------------------------------
  let relinked = 0
  let dropped = 0
  // A block link follows BOTH renames — its page's and its block's — or a
  // grafted `[[Plan#^decision]]` would land on the page and lose the block.
  const target = (raw: string): { id: string } | { text: string } => {
    const at = refTarget(raw, (id) => titleOf.has(id))
    if (!arrived.has(at.page)) return { text: titleOf.get(at.page) ?? at.page }
    const pid = idMap.get(at.page) ?? at.page
    return { id: at.block ? `${pid}/${idMap.get(at.block) ?? at.block}` : pid }
  }
  // the relations the ARRIVING space declares: their values are its page ids
  const rels = relationKeys(incoming)
  for (const p of pages) {
    for (const b of p.blocks) {
      if (b.html) {
        const r = relink(b.html, target)
        b.html = r.html
        dropped += r.cut
        relinked += r.changed
      }
      const rr = remapRelation(b, rels, (id) => (arrived.has(id) ? (idMap.get(id) ?? id) : null))
      dropped += rr.cut
      relinked += rr.changed
      // Both kinds of page reference, by the one predicate — an embed grafted
      // into another space that kept pointing at the ORIGINAL space's page id
      // would render "that page is not here" in a document where the page
      // demonstrably is.
      if (isPageRef(b)) {
        const ref = String(b.page)
        if (arrived.has(ref)) {
          const next = idMap.get(ref) ?? ref
          if (next !== ref) { b.page = next; relinked++ }
          // a one-block embed names a block id too, and it may have been renamed
          if (typeof b.block === 'string' && idMap.has(b.block) && idMap.get(b.block) !== b.block) b.block = idMap.get(b.block)
        } else {
          dropped++
          b.type = 'p'
          b.html = literalLink(titleOf.get(ref) ?? ref, '')
          delete b.page
          delete b.anchor
          delete b.block
        }
      }
    }
  }

  // ---- assets --------------------------------------------------------------
  //
  // CONTENT-ADDRESSED IS WHAT MAKES THIS SAFE: assets.ts derives a key from a
  // hash of the bytes, so the same image in two spaces already carries the same
  // key and a merge is a no-op rather than a duplicate. The two ways a key can
  // clash are handled the way internAsset handles them — BYTE-COMPARE on a key
  // hit, and mint a `~n` variant when the bytes differ (a hash collision, or a
  // hand-written file). Trusting the key alone would replace the host's image
  // with the visitor's, silently, in a file the author then mails.
  const assets: Record<string, string> = {}
  const keyMap = new Map<string, string>()
  const inAssets = incoming.assets ?? {}
  const hostAssets = host.assets ?? {}
  const intern = (key: string): void => {
    if (keyMap.has(key)) return
    const bytes = inAssets[key]
    if (bytes === undefined) return           // a reference with no image behind it
    let k = key
    for (let n = 1; ; n++) {
      const held = hostAssets[k] ?? assets[k]
      if (held === undefined) break           // free
      if (held === bytes) { keyMap.set(key, k); return }  // genuinely the same image
      k = `${key}~${n}`
    }
    assets[k] = bytes
    keyMap.set(key, k)
  }
  for (const p of pages) {
    for (const k of pageAssetKeys(p)) intern(k)
    for (const b of p.blocks) for (const k of assetKeysOf(b)) intern(k)
  }

  const haveFont = new Set((host.fonts ?? []).map((f) => `${f.family}|${f.weight ?? ''}|${f.style ?? ''}`))
  const fonts: NonNullable<SpacesDoc['fonts']> = []
  for (const f of incoming.fonts ?? []) {
    if (haveFont.has(`${f.family}|${f.weight ?? ''}|${f.style ?? ''}`)) continue
    intern(f.asset)
    const mapped = keyMap.get(f.asset)
    if (mapped) fonts.push({ ...f, asset: mapped })
  }

  for (const p of pages) {
    // a grafted page's cover follows its bytes to their new key, like any other
    // reference — otherwise a page pasted into another space keeps a cover that
    // points at nothing
    const c = (p as { cover?: unknown }).cover
    if (typeof c === 'string' && c.startsWith('asset:')) {
      const next = keyMap.get(c.slice(6))
      if (next) p.cover = `asset:${next}`
    }
    for (const b of p.blocks) rewriteAssetRefs(b, keyMap)
  }

  // FOOTNOTES FOLLOW THE PAGES THAT REFERENCE THEM, and they follow the same
  // rule the asset keys above follow: a label already held by this space, with
  // a DIFFERENT note behind it, is renamed and the arriving references are
  // rewritten. Without this, grafting a page whose prose says `[^1]` would
  // either answer with the host's own note or leave every reference dangling —
  // and both are silent, which is the class of import loss this app has been
  // bitten by before.
  const footnotes: Record<string, string> = {}
  const incomingNotes = Object.fromEntries(allNotes(incoming))
  if (Object.keys(incomingNotes).length) {
    const hostNotes = Object.fromEntries(allNotes(host))
    const merged = { ...hostNotes }
    const renames = mergeNotes(merged, incomingNotes, new Set(Object.keys(hostNotes)))
    for (const [k, v] of Object.entries(merged)) {
      if (!Object.hasOwn(hostNotes, k)) footnotes[k] = v
    }
    if (renames.size) {
      for (const p of pages) {
        for (const b of p.blocks) {
          if (typeof b.html === 'string') b.html = renameRefs(b.html, renames)
          if (Array.isArray(b.rows)) {
            b.rows = (b.rows as unknown[]).map((r) =>
              Array.isArray(r) ? r.map((c) => (typeof c === 'string' ? renameRefs(c, renames) : c)) : r) as string[][]
          }
        }
      }
    }
  }

  return {
    pages,
    footnotes,
    assets,
    fonts,
    stats: {
      pages: pages.length,
      blocks: pages.reduce((n, p) => n + p.blocks.length, 0),
      renamed,
      relinked,
      dropped,
      assets: Object.keys(assets).length,
    },
  }
}
