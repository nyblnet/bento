// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// doc.theme.brand: a logo is a picture, and only a picture.
//
//   slides/node_modules/.bin/esbuild scripts/test-slides-brand.ts --bundle --platform=node --format=esm --outfile=/tmp/b.mjs && node /tmp/b.mjs
//
// The deck's brand replaces the editor top bar's mark and wordmark. A logo is
// an image data URI, or an asset whose value is one, and the top bar draws it
// through an <img> (editor/brand.ts). Markup is never a logo source. These rows
// fail if markup is ever accepted (as the value, inside an asset, inside a
// non-image data: URI), if an old file carrying markup does anything but fall
// back to the default mark, or if a gate (Replace from JSON, restore, file
// open, paste) lets a bad value through. The brand must also survive the live
// sync merge (ops and snapshot) and the schema must say images only.
// The browser half (top bar, inspector, undo, save and reopen) is
// scripts/test-slides-brand-browser.mjs.
import { readFileSync } from 'node:fs'
import { isValidRef, isBrandImage, resolveLogo, internBrandAssets } from '../slides/src/brand.ts'
import { internAsset, newDoc, type BentoDoc } from '../slides/src/model.ts'
import { parseDocInputReport } from '../slides/src/compactload.ts'
import { gateRestored, guardOpenedDoc } from '../slides/src/restoregate.ts'
import { parseClip } from '../slides/src/editor/clipboard.ts'
import { SyncState } from '../slides/src/sync/crdt.ts'
import { validateDoc } from '../slides/src/validate.ts'

let failures = 0
let checks = 0
function ok(cond: unknown, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x))

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const SVG_URI = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32"/></svg>')
const MARKUP = [
  '<svg viewBox="0 0 32 32"><rect width="32" height="32"/></svg>',
  '  <svg><circle r="4"/></svg>',
  '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>',
  '<SVG onload="x()"></SVG>',
]
const NOT_IMAGE = [
  'data:text/html,<svg onload=x()>',
  'data:application/xml,<svg/>',
  'data:text/xml;base64,PHN2Zy8+',
  'data:image/svg,<svg/>', // not image/svg+xml
  'data:,<svg/>',
  'https://example.invalid/logo.png',
  '//example.invalid/logo.png',
  'javascript:alert(1)',
  'blob:https://example.invalid/1',
]
const withBrand = (brand: unknown, assets?: Record<string, string>): BentoDoc => {
  const d = newDoc() as any
  d.theme.brand = brand
  if (assets) d.assets = assets
  return d
}

console.log('the rule: an image data URI or an asset ref, nothing else\n')
ok(isValidRef(PNG) && isValidRef(SVG_URI) && isValidRef('asset:a1'), 'data:image/png, data:image/svg+xml and asset:<key> are valid logo values')
for (const m of MARKUP) ok(!isValidRef(m) && !isBrandImage(m), `raw markup refused: ${JSON.stringify(m.slice(0, 30))}`)
for (const v of NOT_IMAGE) ok(!isValidRef(v), `not an image data URI, refused: ${v.slice(0, 34)}`)
ok(!isValidRef('asset:a"b') && !isValidRef('asset:') && !isValidRef('asset:<svg>'), 'a malformed asset key is refused')
ok(!isValidRef(5) && !isValidRef(null) && !isValidRef({}) && !isValidRef(['x']), 'a non-string is refused')
ok(!isValidRef('data:image/png;base64,' + 'A'.repeat(4 * 1024 * 1024)), 'a logo over the 4 MB limit is refused')

console.log('\nresolving: what the top bar would draw\n')
{
  const d = withBrand({}, { img: PNG, svg: SVG_URI, mk: MARKUP[0], html: NOT_IMAGE[0], xml: NOT_IMAGE[2] })
  ok(resolveLogo(d, 'asset:img') === PNG && resolveLogo(d, 'asset:svg') === SVG_URI, 'an asset holding an image data URI resolves to it')
  ok(resolveLogo(d, PNG) === PNG, 'an inline image data URI resolves to itself')
  ok(resolveLogo(d, 'asset:mk') === undefined, 'an asset holding raw <svg> markup resolves to NOTHING (default mark)')
  ok(resolveLogo(d, 'asset:html') === undefined && resolveLogo(d, 'asset:xml') === undefined, 'an asset holding markup in a non-image data: URI resolves to nothing')
  ok(resolveLogo(d, 'asset:missing') === undefined, 'a missing asset resolves to nothing')
  for (const m of MARKUP) ok(resolveLogo(d, m) === undefined, `inline markup resolves to nothing: ${JSON.stringify(m.slice(0, 20))}`)
}

console.log('\ninterning: only pictures go into doc.assets\n')
{
  const d = withBrand({ logo: MARKUP[0], logoDark: NOT_IMAGE[0] })
  ok(internBrandAssets(d) === d && d.assets === undefined, 'markup logos are never interned')
  const before = Object.keys(d.assets ?? {}).length
  ok(internAsset(d, MARKUP[0]) === MARKUP[0] && Object.keys(d.assets ?? {}).length === before, 'internAsset passes raw markup through untouched (it interns data: URIs only)')
  const p = withBrand({ logo: PNG })
  const out = internBrandAssets(p)
  const ref = out.theme.brand?.logo ?? ''
  ok(ref.startsWith('asset:') && out.assets?.[ref.slice(6)] === PNG && p.theme.brand?.logo === PNG, 'an inline picture is interned into a copy; the input is untouched')
}

console.log('\nReplace from JSON / loadDoc gate\n')
{
  const live = newDoc()
  for (const m of [...MARKUP, ...NOT_IMAGE]) {
    const r = parseDocInputReport(JSON.stringify(withBrand({ logo: m, name: 'acme' })), { live, fit: false })
    ok(!!r && r.doc.theme.brand?.logo === undefined && r.doc.theme.brand?.name === 'acme' && r.report.dropped.some((x) => x.path === '/theme/brand/logo'),
      `gate drops and reports logo ${JSON.stringify(m.slice(0, 24))}, keeps the name`)
  }
  const r = parseDocInputReport(JSON.stringify(withBrand({ logo: 'asset:mk' }, { mk: MARKUP[0] })), { live, fit: false })
  ok(!!r && resolveLogo(r.doc, r.doc.theme.brand?.logo) === undefined, 'an asset: ref to a markup asset passes the gate but never resolves to a logo')
  const bad = parseDocInputReport(JSON.stringify(withBrand('<svg/>')), { live, fit: false })
  ok(!!bad && bad.doc.theme.brand === undefined && bad.report.dropped.some((x) => x.path === '/theme/brand'), 'a brand that is not an object is dropped and reported')
  const odd = parseDocInputReport(JSON.stringify(withBrand({ logo: PNG, name: 7, svg: MARKUP[0] })), { live, fit: false })
  ok(!!odd && odd.doc.theme.brand?.logo?.startsWith('asset:') && !('name' in odd.doc.theme.brand!) && !('svg' in odd.doc.theme.brand!),
    'field by field: a bad name and an unknown key go, the good logo stays')
}

console.log('\nrestore gate (recovery banner, Version history)\n')
{
  const live = newDoc()
  for (const m of [MARKUP[0], MARKUP[2], NOT_IMAGE[0], NOT_IMAGE[5]]) {
    const g = gateRestored(JSON.stringify(withBrand({ logo: PNG, logoDark: m, name: 'acme' })), live)
    ok(!!g && g.doc.theme.brand?.logoDark === undefined && g.doc.theme.brand?.logo?.startsWith('asset:') && g.dropped.some((x) => x.path === '/theme/brand/logoDark'),
      `restore drops logoDark ${JSON.stringify(m.slice(0, 24))} and keeps the picture logo`)
  }
}

console.log('\nan old file carrying markup opens on the default mark\n')
{
  const old = withBrand({ logo: MARKUP[0], logoDark: MARKUP[2], name: 'acme' }) as any
  let threw = false
  let dropped: unknown[] = []
  try { dropped = guardOpenedDoc(old) } catch { threw = true }
  ok(!threw, 'opening it does not throw')
  ok(resolveLogo(old, old.theme.brand?.logo) === undefined && resolveLogo(old, old.theme.brand?.logoDark) === undefined, 'neither logo resolves: the top bar draws the default mark')
  ok(!Object.values(old.assets ?? {}).some((v) => /<svg/i.test(String(v))), 'the markup is not interned into doc.assets on open')
  ok(Array.isArray(dropped) && old.theme.brand?.name === 'acme', 'the name still applies')
  const v = validateDoc(old)
  ok(!v.findings.some((f) => f.severity === 'error' && /brand/.test(f.path ?? '')), 'validate() raises no error for it')
}

console.log('\npaste: a clip never carries a brand\n')
{
  const clip = parseClip(JSON.stringify({
    __bento: 'clip', kind: 'slides', assets: { mk: MARKUP[0] },
    theme: { brand: { logo: MARKUP[0] } },
    slides: [{ id: 's1', elements: [], theme: { brand: { logo: MARKUP[0] } } }],
  }))
  ok(!!clip && !('theme' in clip) && !JSON.stringify(clip.slides).includes('brand'), 'the pasted payload is rebuilt without theme or brand')
}

console.log('\nlive sync: the brand rides ops and the snapshot merge\n')
{
  const base = newDoc()
  const a = new SyncState('actorA'), b = new SyncState('actorB')
  const docA = clone(base), docB = clone(base)
  a.adopt(docA); b.adopt(docB)
  const before = clone(docA)
  docA.assets = { ...(docA.assets ?? {}), lg: PNG }
  docA.theme.brand = { logo: 'asset:lg', logoDark: SVG_URI, name: 'acme' }
  const ops = a.diff(before, docA)
  b.apply(docB, ops)
  ok(JSON.stringify(docB.theme.brand) === JSON.stringify(docA.theme.brand) && docB.assets?.lg === PNG, 'a peer applying the ops gets the same brand and its asset')
  ok(resolveLogo(docB, docB.theme.brand?.logo) === PNG, 'and its top bar resolves the same logo')

  const c = new SyncState('actorC')
  const docC = clone(base)
  c.adopt(docC)
  c.mergeSnapshot(docC, clone(docA), a.toJSON())
  ok(JSON.stringify(docC.theme.brand) === JSON.stringify(docA.theme.brand) && docC.assets?.lg === PNG, 'a snapshot merge carries the brand and its asset')

  // removing it travels too
  const before2 = clone(docA)
  delete docA.theme.brand
  b.apply(docB, a.diff(before2, docA))
  ok(docB.theme.brand === undefined, 'removing the brand reaches the peer')

  // a peer that sends markup gets the default mark, not the markup
  const before3 = clone(docA)
  docA.theme.brand = { logo: MARKUP[0], name: 'x' }
  b.apply(docB, a.diff(before3, docA))
  ok(resolveLogo(docB, docB.theme.brand?.logo) === undefined, 'a markup logo arriving by sync never resolves to a logo')
}

console.log('\nschema: images only\n')
{
  const schema = JSON.parse(readFileSync('schema/slides.json', 'utf8')) // run from the repo root, as CI does
  const brand = schema.$defs?.theme?.properties?.brand
  ok(!!brand, 'schema/slides.json describes theme.brand')
  for (const k of ['logo', 'logoDark']) {
    const re = new RegExp(brand?.properties?.[k]?.pattern ?? '.*')
    ok(!!brand?.properties?.[k]?.pattern && re.test(PNG) && re.test('asset:a') && !re.test(MARKUP[0]) && !re.test(NOT_IMAGE[0]),
      `schema ${k} pattern admits data:image/ and asset:, refuses markup and other data:`)
    ok(!/<svg/i.test(brand?.properties?.[k]?.description ?? ''), `schema ${k} description does not offer markup`)
  }
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
