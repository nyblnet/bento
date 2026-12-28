// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Which pictures go into a file. On its own, so that model.ts can use it without
// everything assets.ts needs.
import { frozenBy, type SpacesDoc } from './model.ts'
import { trashedIds } from './trash.ts'

/**
 * The document as a FILE holds it: without the pictures, clips and faces nothing in it
 * names. The open document keeps them, so undo, here or by somebody else in the session,
 * still finds them, and the next save writes them again.
 *
 * "Names" is any mention of the key anywhere, however it is written, not a list of fields: a
 * field added later must not cost somebody a picture. That takes in the Trash and the version
 * history: a picture an earlier version shows stays as long as that version does, and a
 * view-only copy, which leaves the history out, leaves it out too. The sync state is no
 * mention: it knows the key of every picture there ever was. A picture that is only referred
 * to (`blobs`, its bytes are on their way) goes by the same rule.
 *
 * `forOthers`: a view-only copy or an export. The Trash is there for whoever can bring a page
 * back, so a picture that only a page in it shows does not go along. Nor does it when somebody
 * with such a copy saves it: following live, they get the whole room.
 */
export function withoutUnusedAssets(doc: SpacesDoc, forOthers = doc.readonly === true || doc.collab?.role === 'reader'): SpacesDoc {
  const { assets, collab: _c, blobs, ...rest } = doc as SpacesDoc & { blobs?: Record<string, unknown> }
  // a newer build's space may name them in a way this one does not know
  if ((!assets && !blobs) || frozenBy(doc)) return doc
  if (forOthers && Array.isArray(doc.pages)) { const trash = trashedIds(doc); rest.pages = doc.pages.filter((p) => !trash.has(p.id)) }
  // an asset that is not a picture's bytes may name others
  const json = JSON.stringify([rest, Object.values(assets ?? {}).filter((v) => typeof v !== 'string' || !v.startsWith('data:'))])
  // inside html its signs may be written as entities, and in an address in its own way
  const sign: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '\\"', '#39': "'" }
  const text = json + json.replace(/&(amp|lt|gt|quot|#39);/g, (_, n: string) => sign[n])
  const esc = (k: string) => JSON.stringify(k).slice(1, -1) // (twice and more: a document kept as text inside this one)
  // for others `img1` is not named by `img10` (before it may stand an escaped sign: %3A, \n)
  const whole = (k: string) => new RegExp(`(?:(?<![\\w.~-])|(?<=%[0-9A-Fa-f]{2}|\\\\[nrt]))${k.replace(/\./g, '\\.')}(?![\\w~-])`)
  const named = (k: string) => {
    // (the keys the app makes: written the same everywhere)
    if (/^[\w.~-]+$/.test(k)) return json.includes(k) && (!forOthers || whole(k).test(json))
    // half a character cannot be written in an address: in doubt it stays
    try { return [k, encodeURIComponent(k), encodeURI(k), esc(k), esc(esc(k))].some((x) => text.includes(esc(x))) } catch { return true }
  }
  const out = { ...doc } as Record<string, unknown>
  let less = false
  for (const [field, map] of [['assets', assets], ['blobs', blobs]] as const) {
    if (!map || typeof map !== 'object') continue
    const all = Object.entries(map), kept = all.filter(([k]) => named(k))
    if (kept.length === all.length) continue
    less = true
    if (kept.length) out[field] = Object.fromEntries(kept)
    else delete out[field]
  }
  return less ? out as SpacesDoc : doc
}
