#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Asset-pruning rig for bento/slides (#442).
//
//   node scripts/test-slides-assets.ts        (Node ≥ 23.6 strips types natively)
//
// WHAT THIS PROVES. A save writes `pruneUnusedAssets(doc)`, not `doc`. That
// function must drop what nothing refers to and keep EVERYTHING that is
// referred to, in every form the format has — and the two halves are not
// equally easy to get wrong. Dropping too little is the old bug (a deck only
// ever grew; the report was an empty deck of 20 MB). Dropping too much is a
// worse one: an image that vanishes from a file on save, with nothing on
// screen to say so. So the cases below are weighted toward "kept", one per
// reference form, and each is asserted individually rather than as a count —
// a count of six would pass if the wrong six survived.
//
// The prune is pure and runs in node, which is why this rig can exist. The
// facade wiring (slides/src/save.ts) is checked by reading the file, since
// exercising it needs a DOM.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { pruneUnusedAssets, referencedAssetKeys } from '../slides/src/assets.ts'
import { internBrandAssets } from '../slides/src/brand.ts'
import type { BentoDoc } from '../slides/src/model.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const SVG_URI = 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E'
const el = (o: Record<string, unknown>) => ({ id: 'e', x: 0, y: 0, w: 10, h: 10, ...o })
const doc = (o: Partial<BentoDoc>): BentoDoc =>
  ({ format: 'bento/slides', version: 1, title: 't', slides: [], ...o } as unknown as BentoDoc)

console.log('every reference form keeps its asset')
{
  const d = doc({
    assets: {
      'img': PNG, 'poster': PNG, 'vid': PNG, 'svg': '<svg/>',
      'gram': '{}', 'thm': '{}', 'font': PNG, 'layout-img': PNG,
      'embed-view': '<svg/>', 'embed-doc': '{"rows":[]}',
      'brand-logo': SVG_URI, 'brand-logo-dark': PNG,
    },
    theme: {
      background: '#fff', color: '#000', accent: '#f00', fontFamily: 'sans-serif',
      brand: { logo: 'asset:brand-logo', logoDark: 'asset:brand-logo-dark', name: 'acme' },
    },
    slides: [{ id: 's1', elements: [
      el({ id: 'i', type: 'image', src: 'asset:img' }),
      el({ id: 'm', type: 'media', kind: 'video', src: 'asset:vid', poster: 'asset:poster' }),
      el({ id: 'v', type: 'svg', asset: 'svg' }),
      el({ id: 'c', type: 'code', grammarAssetId: 'gram', themeAssetId: 'thm' }),
      // an embed's view and source are both interned by "Capture view…", so a
      // prune that did not know this element would empty every embed on save
      el({ id: 'e', type: 'embed', app: 'bento/dash', view: 'asset:embed-view', doc: 'asset:embed-doc' }),
    ] } as never],
    layouts: [{ id: 'L', elements: [el({ id: 'li', type: 'image', src: 'asset:layout-img' })] } as never],
    fonts: [{ family: 'F', asset: 'font' }],
  })
  const out = pruneUnusedAssets(d)
  ok(out === d, 'nothing to drop → the SAME object comes back (no copy, no allocation)')
  const used = referencedAssetKeys(d)
  for (const k of ['img', 'poster', 'vid', 'svg', 'gram', 'thm', 'font', 'layout-img', 'embed-view', 'embed-doc', 'brand-logo', 'brand-logo-dark']) {
    ok(used.has(k), `referenced: ${k}`)
  }
  ok(used.size === 12, `exactly the twelve referenced keys, no strays (got ${used.size})`)
  // an embed or brand whose logo is INLINE names no asset at all
  const inline = doc({
    assets: { orphan: PNG },
    theme: { background: '#fff', color: '#000', accent: '#f00', fontFamily: 'sans-serif', brand: { logo: SVG_URI, logoDark: PNG } },
    slides: [{ id: 's', elements: [
      el({ id: 'e', type: 'embed', app: 'web', view: '<svg/>', doc: { rows: [] } }) ] } as never],
  })
  ok(pruneUnusedAssets(inline).assets === undefined, 'inline embed and inline brand logo reference nothing; the orphan goes')
}

console.log('\nthe report: delete everything, save, and the deck is empty for real')
{
  const d = doc({
    assets: { a: PNG, b: PNG, c: PNG },
    slides: [{ id: 's1', elements: [el({ id: 'i', type: 'image', src: 'asset:a' })] } as never],
  })
  // the user deletes every slide ("Start from scratch…")
  const emptied = { ...d, slides: [] }
  const out = pruneUnusedAssets(emptied)
  ok(out !== emptied, 'something dropped → a copy comes back, not the live object')
  ok(out.assets === undefined, 'no assets remain, and the empty map is removed rather than left as {}')
  ok(emptied.assets !== undefined && Object.keys(emptied.assets).length === 3, 'the LIVE document still has all three (undo needs them)')
}

console.log('\npartial: only the unreferenced ones go')
{
  const d = doc({
    assets: { keep: PNG, drop1: PNG, drop2: '<svg/>' },
    slides: [{ id: 's1', elements: [el({ id: 'i', type: 'image', src: 'asset:keep' })] } as never],
  })
  const out = pruneUnusedAssets(d)
  ok(!!out.assets && 'keep' in out.assets, 'keep survives')
  ok(!!out.assets && !('drop1' in out.assets) && !('drop2' in out.assets), 'drop1 and drop2 are gone')
  ok(out.assets?.keep === PNG, 'the surviving value is byte-identical')
  ok(out.slides === d.slides, 'slides array is shared, not deep-copied (the prune only touches assets)')
}

console.log('\nblobs follow assets')
{
  const d = doc({
    assets: { keep: PNG, drop: PNG },
    blobs: { keep: { key: 'k', mime: 'image/png', size: 9 }, drop: { key: 'd', mime: 'image/png', size: 9 } },
    slides: [{ id: 's1', elements: [el({ id: 'i', type: 'image', src: 'asset:keep' })] } as never],
  })
  const out = pruneUnusedAssets(d)
  ok(!!out.blobs && 'keep' in out.blobs && !('drop' in out.blobs), 'a blob ref for a dropped asset is dropped too')
  const d2 = doc({ assets: { drop: PNG }, blobs: { drop: { key: 'd', mime: 'image/png', size: 9 } }, slides: [] })
  ok(pruneUnusedAssets(d2).blobs === undefined, 'an emptied blobs map is removed, like assets')
}

console.log('\ninline data: URIs are not assets and are left alone')
{
  const d = doc({
    assets: { orphan: PNG },
    slides: [{ id: 's1', elements: [el({ id: 'i', type: 'image', src: PNG })] } as never],
  })
  const out = pruneUnusedAssets(d)
  ok(out.assets === undefined, 'orphan dropped; the inline image was never an asset ref')
  ok((out.slides[0] as { elements: Array<{ src: string }> }).elements[0].src === PNG, 'the inline src is untouched')
}

console.log('\na document with no assets map is handed back untouched')
{
  const d = doc({ slides: [] })
  ok(pruneUnusedAssets(d) === d, 'no assets → same object')
}

console.log('\nbrand assets are interned into doc.assets and deduplicated')
{
  const SVG = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#123456"/></svg>')
  const already = doc({
    assets: { b: SVG },
    theme: { background: '#fff', color: '#000', accent: '#f00', fontFamily: 'sans-serif', brand: { logo: 'asset:b', name: 'acme' } },
  })
  ok(internBrandAssets(already) === already, 'existing asset:<key> brand logo → same object')

  const inline = doc({
    assets: { existing: PNG, orphan: SVG_URI },
    theme: { background: '#fff', color: '#000', accent: '#f00', fontFamily: 'sans-serif', brand: { logo: SVG, logoDark: PNG, name: 'acme' } },
  })
  const interned = internBrandAssets(inline)
  ok(interned !== inline, 'inline brand logos → returns a shallow copy')
  ok(inline.theme.brand?.logo === SVG, 'original doc is not mutated')
  const logoRef = interned.theme.brand?.logo ?? ''
  ok(logoRef.startsWith('asset:') && interned.assets?.[logoRef.slice(6)] === SVG, 'inline data:image/svg+xml logo is interned into doc.assets')
  ok(interned.theme.brand?.logoDark === 'asset:existing', 'inline data:image logo reuses existing identical asset key')
  // raw markup is never a logo, so it is never interned either
  const MARKUP = '<svg viewBox="0 0 32 32"><rect width="32" height="32"/></svg>'
  const withMarkup = doc({
    theme: { background: '#fff', color: '#000', accent: '#f00', fontFamily: 'sans-serif', brand: { logo: MARKUP, logoDark: 'data:text/html,<svg/>' } },
  })
  ok(internBrandAssets(withMarkup) === withMarkup && withMarkup.assets === undefined,
    'raw <svg> markup and a non-image data: URI are left alone, never interned into doc.assets')
  const pruned = pruneUnusedAssets(interned)
  ok(!!pruned.assets?.[logoRef.slice(6)] && !!pruned.assets?.existing && !pruned.assets?.orphan,
    'after interning + pruning, interned brand assets survive and orphans are dropped')
}

console.log('\nthe facade actually routes through the prune')
{
  const here = dirname(fileURLToPath(import.meta.url))
  const facade = readFileSync(join(here, '../slides/src/save.ts'), 'utf8')
  ok(/function prepareForSave[\s\S]*internBrandAssets\(doc\)/.test(facade),
    'save preparation interns inline brand assets before pruning')
  ok(/function prepareForSave[\s\S]*pruneUnusedAssets\(adoptBuiltinFonts\(doc\)\)/.test(facade),
    'save preparation prunes assets and adopts fonts')
  ok(/export function serializeAuto\([^)]*\)[\s\S]*prepareForSave\(doc\)/.test(facade),
    'serializeAuto uses save preparation')
  ok(/export function serializeFile\([^)]*\)[\s\S]*prepareForSave\(doc\)/.test(facade),
    'serializeFile uses save preparation')
  ok(/saveFile as kernelSaveFile/.test(facade),
    'slides aliases the kernel saveFile')
  ok(/export function saveFile\([^)]*\)[\s\S]*kernelSaveFile\(prepareForSave\(doc\), forcePicker\)/.test(facade),
    'saveFile uses save preparation')
  ok(/export \* from '\.\.\/\.\.\/kernel\/src\/save\.ts'/.test(facade),
    'everything else still comes from the kernel')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
