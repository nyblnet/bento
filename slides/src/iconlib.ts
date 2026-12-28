// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The icon library behind Insert ▸ Icon — pure (no DOM), so node rigs drive it.
//
// The artwork is a curated subset of Lucide (ISC; part derived from Feather,
// MIT), vendored as path data by scripts/build-slides-iconlib.mjs into
// iconlib.generated.ts. It ships inside the shell: no network, ever.
//
// An inserted icon is an ORDINARY `path` shape — not an `svg` element — so it
// carries a theme reference (its stroke follows accent 1), morphs its box and
// colour, resizes with Moveable's box and saves as a few hundred bytes of path
// data. Lucide's round ends and corners come from the shape's `strokeCap` /
// `strokeJoin` fields.
//
// Search is English names and tags plus the TRANSLATED category labels, so
// "geld", "お金" or "dinero" find the money icons; the icon names themselves
// are not translated (≈9k strings across the catalogues for a modest gain).

import { ICON_CATS, ICON_CAT_ORDER, ICON_DATA } from './iconlib.generated'
import { defaultShape, type BentoDoc, type ShapeElement } from './model'
import { paletteOf, setColor } from './palette'
import { t } from './i18n'

export type IconCat = (typeof ICON_CATS)[number]
export interface LibIcon { name: string; cats: IconCat[]; tags: string[]; d: string }

/** English keys, translated at render time; literal t() calls so the i18n gates see them. */
export const CAT_LABEL: Record<IconCat, () => string> = {
  arrows: () => t('Arrows'), status: () => t('Status & alerts'), business: () => t('Business'),
  charts: () => t('Charts & data'), people: () => t('People & faces'), communication: () => t('Communication'),
  devices: () => t('Devices'), files: () => t('Files & tools'), time: () => t('Time & dates'),
  nature: () => t('Nature & weather'), transport: () => t('Travel & transport'),
  education: () => t('Education & science'), money: () => t('Money & shopping'),
  security: () => t('Security'), misc: () => t('Everyday'),
}

/** The English labels — searchable in every locale (`CAT_LABEL` without t()). */
const CAT_EN: Record<IconCat, string> = {
  arrows: 'Arrows', status: 'Status & alerts', business: 'Business', charts: 'Charts & data',
  people: 'People & faces', communication: 'Communication', devices: 'Devices', files: 'Files & tools',
  time: 'Time & dates', nature: 'Nature & weather', transport: 'Travel & transport',
  education: 'Education & science', money: 'Money & shopping', security: 'Security', misc: 'Everyday',
}

let parsed: LibIcon[] | null = null
/** Instrumentation for the rig: the data is parsed on first use, never at boot. */
export const iconsParsed = (): boolean => parsed !== null

export function libIcons(): LibIcon[] {
  return parsed ??= ICON_DATA.split('\n').map((line) => {
    const [name, cats, tags, d] = line.split('|')
    return {
      name,
      cats: cats.split(',').map((i) => ICON_CATS[+i]),
      tags: tags ? tags.split(',') : [],
      d,
    }
  })
}

let byCat: Map<IconCat, LibIcon[]> | null = null
/** A category's icons in its own curated order (the editor's choice of what leads). */
export function catIcons(cat: IconCat): LibIcon[] {
  if (!byCat) {
    const all = libIcons()
    byCat = new Map(ICON_CAT_ORDER.split('|').map((ix, c) => [ICON_CATS[c], ix.split(',').map((i) => all[+i])]))
  }
  return byCat.get(cat) ?? []
}

export const humanName = (n: string): string => n.replace(/-/g, ' ')

/** Lowercase, accents folded (NFKD minus combining marks), trimmed. */
export const normalise = (s: string): string =>
  s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').trim()

const words = (s: string): string[] => normalise(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

interface Index { name: string[]; tags: string[]; cat: string[] }
const indexCache = new WeakMap<LibIcon, Index>()
function indexOf(icon: LibIcon): Index {
  let ix = indexCache.get(icon)
  if (!ix) {
    ix = {
      name: icon.name.split('-'),
      tags: icon.tags.flatMap(words),
      cat: icon.cats.flatMap((c) => words(CAT_EN[c])),
    }
    indexCache.set(icon, ix)
  }
  return ix
}

const hit = (q: string, toks: string[]) => toks.some((w) => w.startsWith(q) || (q.length >= 2 && w.includes(q)))
const prefix = (q: string, toks: string[]) => toks.some((w) => w.startsWith(q))

/**
 * Icons matching `query` (every word must match), best first; within a score,
 * curated order. `cat` narrows to one category. `label` gives a category's
 * label in the viewer's language (substring match, so CJK works unsegmented).
 */
export function searchIcons(query: string, cat: IconCat | null, label: (c: IconCat) => string = (c) => CAT_LABEL[c]()): LibIcon[] {
  const pool = cat ? catIcons(cat) : libIcons()
  // hyphens split too, so an icon's own name ('arrow-right', 'trash-2') finds it
  const q = normalise(query).split(/[\s\-]+/).filter(Boolean)
  if (!q.length) return pool
  const joined = q.join('-')
  const labels = new Map<IconCat, string>()
  const lab = (c: IconCat) => {
    let v = labels.get(c)
    if (v === undefined) labels.set(c, (v = normalise(label(c))))
    return v
  }
  const scored: Array<{ icon: LibIcon; score: number; at: number }> = []
  pool.forEach((icon, at) => {
    const ix = indexOf(icon)
    let score = icon.name === joined ? 100 : 0
    for (const w of q) {
      if (prefix(w, ix.name)) score += 50
      else if (hit(w, ix.name)) score += 30
      else if (hit(w, ix.tags)) score += 20
      else if (hit(w, ix.cat) || icon.cats.some((c) => lab(c).includes(w))) score += 10
      else return
    }
    // a shorter name is the closer match ("arrow r": arrow-right before arrow-right-left)
    scored.push({ icon, score: score - ix.name.length * 0.01, at })
  })
  return scored.sort((a, b) => b.score - a.score || a.at - b.at).map((s) => s.icon)
}

/**
 * The shape an icon inserts as: centred on the slide, a sixth of its short
 * side, stroked in accent 1 (a theme reference, so it recolours with the
 * palette) at Lucide's 2/24 weight. The stroke is slide px like every other
 * shape's — resizing scales the drawing, not the line.
 */
export function iconElement(icon: LibIcon, doc: BentoDoc): ShapeElement {
  const S = Math.round(Math.min(doc.size.width, doc.size.height) / 6)
  const el = defaultShape('path', {
    x: Math.round((doc.size.width - S) / 2), y: Math.round((doc.size.height - S) / 2), w: S, h: S,
    radius: 0, fill: 'transparent', stroke: 'transparent', strokeWidth: S / 12,
    d: icon.d, pathBox: [0, 0, 24, 24],
    strokeCap: 'round', strokeJoin: 'round', keepAspectRatio: true, name: humanName(icon.name),
  })
  setColor(el as unknown as Parameters<typeof setColor>[0], 'stroke', paletteOf(doc).accent1, 'accent1')
  return el
}
