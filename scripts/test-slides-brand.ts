// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// doc.theme.brand: a logo is a picture, held inline, and only a picture.
//
//   slides/node_modules/.bin/esbuild scripts/test-slides-brand.ts --bundle --platform=node --format=esm --outfile=/tmp/b.mjs && node /tmp/b.mjs
//   (run from the repo root)
//
// The deck's brand replaces the editor top bar's mark and wordmark. A logo is
// an image data URI held inline in theme.brand, drawn through an <img>
// (editor/brand.ts). These rows fail if markup is ever accepted (as the value,
// through an asset: ref, inside a non-image data: URI), if an old file carrying
// markup or a malformed brand (a name that is not a string, a brand that is a
// string or an array) does anything but fall back to the default mark, or if
// a gate (Replace from JSON, restore, file open, paste) lets a bad value
// through. The brand must also survive the live sync merge (ops and snapshot),
// a malformed one must arrive by sync harmlessly, the schema must say images
// only, and a branded deck must keep its logo when bento/slides 1.3.1 (the
// released code, extracted from git) opens and saves it.
// The browser half (top bar, inspector, undo, save and reopen) is
// scripts/test-slides-brand-browser.mjs.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isValidRef, isBrandImage, resolveLogo, cleanBrand, BRAND_LOGO_MAX } from '../slides/src/brand.ts'
import { resolveBrand } from '../slides/src/editor/brand.ts'
import { newDoc, type BentoDoc } from '../slides/src/model.ts'
import { parseDocInputReport } from '../slides/src/compactload.ts'
import { gateRestored, guardOpenedDoc } from '../slides/src/restoregate.ts'
import { parseClip } from '../slides/src/editor/clipboard.ts'
import { SyncState } from '../slides/src/sync/crdt.ts'
import { validateDoc } from '../slides/src/validate.ts'
import { shallowFetch } from './lib/ci-fetch.mjs'

let failures = 0
let checks = 0
function ok(cond: unknown, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x))
const ROOT = resolve('.')
if (!existsSync(join(ROOT, 'slides/src/brand.ts'))) throw new Error('run from the repo root')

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
  'asset:a1', // logos are inline; an asset: ref is not one
]
// malformed brands a file or a peer can carry (M-1)
const MALFORMED: Record<string, unknown> = {
  'a name that is an object': { name: { toString: 1 } },
  'a name that is an array': { name: ['a'], logo: PNG },
  'a brand that is a string': 'acme',
  'a brand that is an array': [PNG, 'acme'],
  'a brand that is null': null,
  'a brand that is a number': 7,
}
const withBrand = (brand: unknown, assets?: Record<string, string>): BentoDoc => {
  const d = newDoc() as any
  d.theme.brand = brand
  if (assets) d.assets = assets
  return d
}
const isDefault = (b: { light?: string; dark?: string; name?: string }) => b.light === undefined && b.dark === undefined

console.log('the rule: an inline image data URI, nothing else\n')
ok(isValidRef(PNG) && isValidRef(SVG_URI), 'data:image/png and data:image/svg+xml are valid logo values')
for (const m of MARKUP) ok(!isValidRef(m) && !isBrandImage(m), `raw markup refused: ${JSON.stringify(m.slice(0, 30))}`)
for (const v of NOT_IMAGE) ok(!isValidRef(v), `not an inline image data URI, refused: ${v.slice(0, 34)}`)
ok(!isValidRef(5) && !isValidRef(null) && !isValidRef({}) && !isValidRef(['x']), 'a non-string is refused')
ok(isValidRef('data:image/png;base64,' + 'A'.repeat(BRAND_LOGO_MAX - 22)) && !isValidRef('data:image/png;base64,' + 'A'.repeat(BRAND_LOGO_MAX)),
  `a logo up to ${BRAND_LOGO_MAX} characters is valid, one past it is refused`)

console.log('\nresolving: what the top bar would draw\n')
{
  ok(resolveLogo(PNG) === PNG && resolveLogo(SVG_URI) === SVG_URI, 'an inline image data URI resolves to itself')
  for (const m of [...MARKUP, ...NOT_IMAGE]) ok(resolveLogo(m) === undefined, `resolves to nothing: ${JSON.stringify(m.slice(0, 24))}`)
  const r = resolveBrand(withBrand({ logo: 'asset:mk', name: 'acme' }, { mk: PNG }))
  ok(isDefault(r) && r.name === 'acme', 'an asset: ref resolves to the default mark even when the asset is a picture')
  for (const [name, brand] of Object.entries(MALFORMED)) {
    let threw = ''
    let r2: ReturnType<typeof resolveBrand> | undefined
    try { r2 = resolveBrand(withBrand(brand)) } catch (e) { threw = String(e) }
    ok(!threw && r2 && r2.name === undefined && (isDefault(r2) || r2.light === PNG), `${name}: resolves without throwing, no name${threw ? ' — ' + threw : ''}`)
  }
  ok(JSON.stringify(cleanBrand({ name: { toString: 1 }, logo: PNG, logoDark: MARKUP[0], x: 1 })) === JSON.stringify({ logo: PNG }),
    'cleanBrand keeps only the valid fields')
  ok(['acme', [PNG], null, 7, undefined].every((v) => JSON.stringify(cleanBrand(v)) === '{}'), 'cleanBrand of a non-object is an empty brand')
}

console.log('\nReplace from JSON / loadDoc gate\n')
{
  const live = newDoc()
  for (const m of [...MARKUP, ...NOT_IMAGE]) {
    const r = parseDocInputReport(JSON.stringify(withBrand({ logo: m, name: 'acme' })), { live, fit: false })
    ok(!!r && r.doc.theme.brand?.logo === undefined && r.doc.theme.brand?.name === 'acme' && r.report.dropped.some((x) => x.path === '/theme/brand/logo'),
      `gate drops and reports logo ${JSON.stringify(m.slice(0, 24))}, keeps the name`)
  }
  const good = parseDocInputReport(JSON.stringify(withBrand({ logo: PNG, logoDark: SVG_URI })), { live, fit: false })
  ok(!!good && good.doc.theme.brand?.logo === PNG && good.doc.theme.brand?.logoDark === SVG_URI && !good.doc.assets,
    'good logos pass the gate and stay inline (nothing moved to doc.assets)')
  for (const [name, brand] of Object.entries(MALFORMED)) {
    const r = parseDocInputReport(JSON.stringify(withBrand(brand)), { live, fit: false })
    const b = r?.doc.theme.brand as any
    ok(!!r && (b === undefined || (typeof b === 'object' && !Array.isArray(b) && b.name === undefined)), `gate: ${name} leaves no malformed brand`)
  }
  const odd = parseDocInputReport(JSON.stringify(withBrand({ logo: PNG, name: 7, svg: MARKUP[0] })), { live, fit: false })
  ok(!!odd && odd.doc.theme.brand?.logo === PNG && !('name' in odd.doc.theme.brand!) && !('svg' in odd.doc.theme.brand!),
    'field by field: a bad name and an unknown key go, the good logo stays')
}

console.log('\nrestore gate (recovery banner, Version history)\n')
{
  const live = newDoc()
  for (const m of [MARKUP[0], MARKUP[2], NOT_IMAGE[0], NOT_IMAGE[5], 'asset:k']) {
    const g = gateRestored(JSON.stringify(withBrand({ logo: PNG, logoDark: m, name: 'acme' }, { k: PNG })), live)
    ok(!!g && g.doc.theme.brand?.logoDark === undefined && g.doc.theme.brand?.logo === PNG && g.dropped.some((x) => x.path === '/theme/brand/logoDark'),
      `restore drops logoDark ${JSON.stringify(m.slice(0, 24))} and keeps the picture logo inline`)
  }
  for (const [name, brand] of Object.entries(MALFORMED)) {
    const g = gateRestored(JSON.stringify(withBrand(brand)), live)
    const b = g?.doc.theme.brand as any
    ok(!!g && (b === undefined || (typeof b === 'object' && !Array.isArray(b) && b.name === undefined)), `restore: ${name} leaves no malformed brand`)
  }
}

console.log('\nan old file carrying markup or a malformed brand opens on the default mark\n')
{
  const cases: Record<string, BentoDoc> = {
    'markup logos': withBrand({ logo: MARKUP[0], logoDark: MARKUP[2], name: 'acme' }),
    'an asset: logo': withBrand({ logo: 'asset:k', name: 'acme' }, { k: PNG }),
    ...Object.fromEntries(Object.entries(MALFORMED).map(([k, v]) => [k, withBrand(v)])),
  }
  for (const [name, doc] of Object.entries(cases)) {
    let threw = ''
    try { guardOpenedDoc(doc); validateDoc(doc) } catch (e) { threw = String(e) }
    const r = resolveBrand(doc)
    ok(!threw && (isDefault(r) || r.light === PNG), `${name}: opens (guard + validate) without throwing, default mark${threw ? ' — ' + threw : ''}`)
  }
  const old = cases['markup logos'] as any
  ok(!Object.values(old.assets ?? {}).some((v) => /<svg/i.test(String(v))), 'markup is never moved into doc.assets on open')
  ok(resolveBrand(old).name === 'acme', 'the name still applies beside a refused logo')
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
  docA.theme.brand = { logo: PNG, logoDark: SVG_URI, name: 'acme' }
  b.apply(docB, a.diff(before, docA))
  ok(JSON.stringify(docB.theme.brand) === JSON.stringify(docA.theme.brand), 'a peer applying the ops gets the same inline brand')
  ok(resolveBrand(docB).light === PNG && resolveBrand(docB).name === 'acme', 'and its top bar resolves the same logo and name')

  const c = new SyncState('actorC')
  const docC = clone(base)
  c.adopt(docC)
  c.mergeSnapshot(docC, clone(docA), a.toJSON())
  ok(JSON.stringify(docC.theme.brand) === JSON.stringify(docA.theme.brand), 'a snapshot merge carries the brand')

  const before2 = clone(docA)
  delete docA.theme.brand
  b.apply(docB, a.diff(before2, docA))
  ok(docB.theme.brand === undefined, 'removing the brand reaches the peer')

  // a peer that sends markup or a malformed brand: applied as data, harmless
  for (const [name, brand] of Object.entries({ 'markup logo': { logo: MARKUP[0], name: 'x' }, ...MALFORMED })) {
    const prev = clone(docA)
    ;(docA.theme as any).brand = clone(brand)
    let threw = ''
    try { b.apply(docB, a.diff(prev, docA)) } catch (e) { threw = String(e) }
    let r: ReturnType<typeof resolveBrand> | undefined
    try { r = resolveBrand(docB) } catch (e) { threw ||= String(e) }
    ok(!threw && r && (isDefault(r) || r.light === PNG) && (r.name === undefined || r.name === 'x') && JSON.stringify(cleanBrand(docB.theme.brand)) !== undefined,
      `${name} arriving by a sync op: applied without a throw, the top bar resolves safely${threw ? ' — ' + threw : ''}`)
  }
}

console.log('\nschema: inline images only\n')
{
  const schema = JSON.parse(readFileSync(join(ROOT, 'schema/slides.json'), 'utf8'))
  const brand = schema.$defs?.theme?.properties?.brand
  ok(!!brand, 'schema/slides.json describes theme.brand')
  for (const k of ['logo', 'logoDark']) {
    const p = brand?.properties?.[k]
    const re = new RegExp(p?.pattern ?? '.*')
    ok(!!p?.pattern && re.test(PNG) && !re.test('asset:a') && !re.test(MARKUP[0]) && !re.test(NOT_IMAGE[0]),
      `schema ${k} pattern admits data:image/ only`)
    ok(p?.maxLength === BRAND_LOGO_MAX && !/<svg/i.test(p?.description ?? ''), `schema ${k}: the ${BRAND_LOGO_MAX} cap, no markup offered`)
  }
}

// The released code, not a reconstruction: slides/src and kernel/src at
// v1.3.1 (f090c424), extracted with git archive and bundled. Its open path is
// parseDoc → guardOpenedDoc (main.ts), its save is prepareForSave → docText.
// A tag that cannot be had is a FAILURE, never a skip.
console.log('\nbento/slides 1.3.1 opens and saves a branded deck: the logo stays\n')
{
  const REF = 'f090c424e7c5eff8b8e76166237f2e70ef868a83'
  const git = (...args: string[]) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const has = () => { try { git('cat-file', '-e', `${REF}^{commit}`); return true } catch { return false } }
  if (!has()) {
    try { const why = shallowFetch(ROOT, ['origin', REF]); if (why) console.log(`  (1.3.1 is not in this clone and was not fetched: ${why}. Run: git fetch origin ${REF})`) }
    catch (e) { console.log(`  (fetch of 1.3.1 failed: ${String((e as Error).message).split('\n')[0]})`) }
  }
  ok(has(), 'the 1.3.1 release commit is available')
  if (has()) {
    const dir = mkdtempSync(join(tmpdir(), 'slides-131-'))
    execFileSync('sh', ['-c', `git -C "$1" archive "$2" slides/src kernel/src | tar -x -C "$3"`, 'sh', ROOT, REF, dir])
    const saveSrc = readFileSync(join(dir, 'slides/src/save.ts'), 'utf8')
    ok(/function prepareForSave\(doc: BentoDoc\): BentoDoc \{[^}]*return stampSchema\(pruneUnusedAssets\(adoptBuiltinFonts\(doc\)\)\)\s*\}/.test(saveSrc),
      '1.3.1 save prepares a document as stampSchema(pruneUnusedAssets(adoptBuiltinFonts(doc))), which this row runs')
    writeFileSync(join(dir, 'entry.ts'), [
      "export { parseDoc } from './slides/src/model'",
      "export { guardOpenedDoc } from './slides/src/restoregate'",
      "export { pruneUnusedAssets } from './slides/src/assets'",
      "export { adoptBuiltinFonts } from './slides/src/fonts'",
      "export { stampSchema } from './slides/src/schema'",
      "export { docText } from './kernel/src/save.ts'",
    ].join('\n'))
    execFileSync(join(ROOT, 'slides/node_modules/.bin/esbuild'), [join(dir, 'entry.ts'), '--bundle', '--platform=node', '--format=esm',
      `--outfile=${join(dir, 'old.mjs')}`, '--log-level=error', '--loader:.css=empty'], { env: { ...process.env, NODE_PATH: join(ROOT, 'slides/node_modules') } })
    const old = await import(pathToFileURL(join(dir, 'old.mjs')).href)
    const openSave = (text: string): string => {
      const d = old.parseDoc(text)
      if (!d) throw new Error('1.3.1 parseDoc refused the document')
      old.guardOpenedDoc(d)
      return old.docText(old.stampSchema(old.pruneUnusedAssets(old.adoptBuiltinFonts(d))))
    }
    const brand = { logo: PNG, logoDark: SVG_URI, name: 'acme' }
    const doc = withBrand(brand, { orphan: PNG })
    const once = JSON.parse(openSave(JSON.stringify(doc)))
    const twice = JSON.parse(openSave(JSON.stringify(once)))
    ok(once.assets?.orphan === undefined, 'positive control: 1.3.1 save did prune an unreferenced asset')
    ok(JSON.stringify(once.theme.brand) === JSON.stringify(brand) && JSON.stringify(twice.theme.brand) === JSON.stringify(brand),
      'the inline brand survives 1.3.1 open → save, twice, byte for byte')
    ok(resolveBrand(twice).light === PNG && resolveBrand(twice).dark === SVG_URI, 'and this build still draws it after the round trip')
    // why inline: the same logo parked in doc.assets is lost by 1.3.1's save
    const parked = JSON.parse(openSave(JSON.stringify(withBrand({ logo: 'asset:lg' }, { lg: PNG }))))
    ok(parked.assets?.lg === undefined, 'contrast: a logo kept in doc.assets would be pruned by 1.3.1 (why logos are inline)')
  }
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
