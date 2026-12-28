#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Insert ▸ Icon in node: the vendored icon library and the shape it inserts.
//
//   node scripts/test-slides-iconlib.ts
//
// WHAT THIS PROVES. The generated module is current against the pinned
// lucide-static (a missing package is a FAILURE, never a skip); the licence
// is still the one the shell's NOTICE reproduces, and the NOTICE and
// THIRD_PARTY_NOTICES carry it; the set is sane (size, unique names, every
// category used, ≤ 3 tags); every path is compound (so the line and bezier
// editors decline it and Moveable's box takes the icon), safe for the
// document gate and free of `<` / backticks; the data is parsed lazily; an
// inserted icon is centred, accent-1 by THEME REFERENCE, round-capped and
// ratio-locked; the gate keeps strokeCap/strokeJoin and drops junk; the
// model keys and schema list both; a palette change recolours it; search
// ranks, filters, folds accents and reaches TRANSLATED category names; and
// the library stays inside its size budget, measured with the shell's own
// LZMA settings. The browser half is test-slides-iconlib-browser.mjs.

import { register } from 'node:module'
register('./lib/ts-resolve-hooks.mjs', import.meta.url)
import { execFileSync } from 'node:child_process'
import { isDeepStrictEqual } from 'node:util'
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
let failures = 0, passes = 0
const ok = (c: unknown, msg: string) => { if (c) { passes++; console.log('  ok   ', msg) } else { failures++; console.error('  FAIL ', msg) } }

// 1. generated module current
{
  let out = '', current = false
  try {
    out = execFileSync(process.execPath, [join(ROOT, 'scripts/build-slides-iconlib.mjs'), '--check'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    current = true
  } catch (e) { out = String((e as { stderr?: string }).stderr ?? e) }
  ok(current, `iconlib.generated.ts is current against lucide-static (${out.trim().split('\n').pop()})`)
}

// 2. licence + notices
{
  const pkgPath = join(ROOT, 'slides/node_modules/lucide-static/package.json')
  ok(existsSync(pkgPath), 'lucide-static is installed in slides/node_modules (npm ci in slides/)')
  const pkg = existsSync(pkgPath) ? JSON.parse(readFileSync(pkgPath, 'utf8')) : {}
  ok(pkg.license === 'ISC' && pkg.version === '1.94.0', `lucide-static is ISC at the pinned 1.94.0 (got ${pkg.license} ${pkg.version})`)
  const appPkg = JSON.parse(readFileSync(join(ROOT, 'slides/package.json'), 'utf8'))
  ok(appPkg.devDependencies?.['lucide-static'] === '1.94.0', 'slides/package.json pins lucide-static EXACTLY (no range)')
  const html = readFileSync(join(ROOT, 'slides/index.html'), 'utf8')
  const notice = /<!--\s*\n\s*NOTICE([\s\S]*?)-->/.exec(html)?.[1] ?? ''
  ok(notice.includes('Lucide Icons and Contributors') && notice.includes('ISC License: Permission to use') && notice.includes('Cole Bemis'),
    'the shell NOTICE names Lucide, reproduces the ISC text and credits Feather (Cole Bemis)')
  ok(notice.length > 0 && !notice.includes('--'), 'no "--" inside the NOTICE comment body')
  const tpn = readFileSync(join(ROOT, 'THIRD_PARTY_NOTICES.md'), 'utf8')
  ok(/^### Lucide$/m.test(tpn) && tpn.includes('ISC') && tpn.includes('Cole Bemis'), 'THIRD_PARTY_NOTICES.md has a Lucide section (ISC + Feather MIT)')
}

// i18n.ts reads language packs out of the shell at import: give it an empty one
;(globalThis as unknown as { document: unknown }).document ??= { querySelectorAll: () => [] }
const { ICON_CATS, ICON_DATA } = await import('../slides/src/iconlib.generated.ts')
const lib = await import('../slides/src/iconlib.ts')
const { LIMITS, sanitizeElement } = await import('../slides/src/untrusted.ts')
const { MODEL_KEYS } = await import('../slides/src/modelkeys.generated.ts')
const { starterDoc } = await import('../slides/src/starterdeck.ts')
const { resolveThemeRefs } = await import('../slides/src/palette.ts')
const { isCompoundPath } = await import('../slides/src/editor/lineedit.ts')
const { de } = await import('../slides/src/i18n/de.ts')
const { ja } = await import('../slides/src/i18n/ja.ts')
const { es } = await import('../slides/src/i18n/es.ts')

// 5 (first, before anything parses): lazy
ok(lib.iconsParsed() === false, 'the icon data is NOT parsed at import (nothing at boot)')
const icons = lib.libIcons()
ok(lib.iconsParsed() === true, 'libIcons() parses it on first use')
ok(lib.libIcons() === icons, 'parsed once, cached')

// 3. the set
{
  const names = icons.map((i) => i.name)
  ok(icons.length >= 200 && icons.length <= 320, `200–320 icons (${icons.length})`)
  ok(new Set(names).size === names.length, 'icon names are unique')
  ok(JSON.stringify([...ICON_CATS]) === JSON.stringify(Object.keys(lib.CAT_LABEL)), 'ICON_CATS and CAT_LABEL list the same categories in the same order')
  ok(ICON_CATS.every((c) => icons.some((i) => i.cats.includes(c))), 'every category has icons')
  ok(icons.every((i) => i.cats.length >= 1 && i.cats.every((c) => ICON_CATS.includes(c))), 'every icon sits in at least one known category')
  ok(icons.every((i) => i.tags.length <= 3), 'at most 3 tags per icon (the size budget)')
  for (const n of ['rocket', 'check', 'heart', 'arrow-right', 'house', 'lightbulb', 'chart-pie', 'users']) ok(names.includes(n), `the set includes ${n}`)
}

// 4. path data
{
  const bad = icons.filter((i) => !/^M/.test(i.d) || (i.d.match(/[Mm]/g)?.length ?? 0) < 2 || !isCompoundPath(i.d) ||
    /[<>`]/.test(i.d) || i.d.length > LIMITS.html || !/^[MmLlHhVvCcSsQqTtAaZz0-9\s,.+\-eE]*$/.test(i.d))
  ok(bad.length === 0, `every d starts with M, is compound (≥2 movetos: the line/bezier editors decline it), has no < > \` and passes the gate's path alphabet${bad.length ? ' — ' + bad.map((i) => i.name).join(', ') : ''}`)
  ok(!/[<`]|\$\{/.test(ICON_DATA), 'the generated data holds no "<", backtick or ${ (no </script>, no template break-out)')
  const check = icons.find((i) => i.name === 'check')!
  ok(check.d === 'M20 6L9 17l-5-5M20 6', `a single-subpath icon gets its lone moveto suffix (check: ${check.d})`)
  const up = icons.find((i) => i.name === 'arrow-up')!
  ok(up.d.startsWith('M5 12l7-7'), `a leading relative "m" is made absolute before concatenation (arrow-up: ${up.d})`)
}

// 6. iconElement
const doc = starterDoc()
const rocket = icons.find((i) => i.name === 'rocket')!
const el = lib.iconElement(rocket, doc)
{
  ok(el.type === 'shape' && el.shape === 'path' && JSON.stringify(el.pathBox) === '[0,0,24,24]', 'a path shape in Lucide\'s 24-unit box')
  ok(el.w === 120 && el.h === 120, `a sixth of the short side on 1280×720 (${el.w}×${el.h})`)
  ok(Math.abs(el.x + el.w / 2 - doc.size.width / 2) <= 0.5 && Math.abs(el.y + el.h / 2 - doc.size.height / 2) <= 0.5, `centred on the slide (${el.x},${el.y})`)
  ok(el.strokeWidth === 10 && el.fill === 'transparent', `stroke 2/24 of the size (${el.strokeWidth}), no fill`)
  ok(el.stroke === doc.theme.accent && el.themeRefs?.stroke === 'accent1', `stroke is the accent, BY REFERENCE (${el.stroke}, ${JSON.stringify(el.themeRefs)})`)
  ok(el.strokeCap === 'round' && el.strokeJoin === 'round' && el.keepAspectRatio === true, 'round caps and joins; ratio locked')
  ok(el.name === 'rocket' && el.d === rocket.d, 'named after the icon, drawing its path')
  ok(lib.iconElement(rocket, doc).id !== el.id, 'two inserts get distinct ids')
}

// 7. gate, model keys, schema
{
  ok(isDeepStrictEqual(sanitizeElement(el), el), 'the document gate keeps an icon exactly (strokeCap/strokeJoin included)')
  const junk = sanitizeElement({ ...el, strokeCap: 'x" onload="', strokeJoin: 'miter' }) as Record<string, unknown>
  ok(junk && !('strokeCap' in junk) && junk.strokeJoin === 'miter', 'a strokeCap outside the enum is dropped; a valid strokeJoin kept')
  ok(MODEL_KEYS.element.shape.includes('strokeCap') && MODEL_KEYS.element.shape.includes('strokeJoin'), 'MODEL_KEYS.shape lists strokeCap and strokeJoin')
  const schema = readFileSync(join(ROOT, 'schema/slides.json'), 'utf8')
  ok(schema.includes('"strokeCap"') && schema.includes('"strokeJoin"') && schema.includes('"bevel"'), 'schema/slides.json describes both fields')
}

// 8. theme
{
  const d2 = starterDoc()
  const icon = lib.iconElement(rocket, d2)
  d2.slides[0].elements.push(icon)
  d2.theme.accent = '#123456'
  resolveThemeRefs(d2)
  ok(icon.stroke === '#123456', `a palette change recolours the icon (${icon.stroke})`)
}

// 9. search
{
  const names = (r: Array<{ name: string }>) => r.map((i) => i.name)
  ok(lib.searchIcons('rocket', null)[0]?.name === 'rocket', 'rocket finds rocket first')
  const ar = names(lib.searchIcons('arrow r', null))
  ok(ar[0] === 'arrow-right' && ar.includes('arrow-right-left'), `"arrow r" ranks arrow-right first (${ar.slice(0, 4).join(', ')})`)
  ok(lib.searchIcons('zzqx', null).length === 0, 'nonsense finds nothing')
  // an icon's own (hyphenated) name finds it first: the name Lucide users know
  for (const n of ['arrow-right', 'dollar-sign', 'arrow-up-right']) ok(lib.searchIcons(n, null)[0]?.name === n, `its own name "${n}" finds it first`)
  ok(names(lib.searchIcons('e-mail', null)).includes('mail'), '"e-mail" finds mail')
  const money = icons.filter((i) => i.cats.includes('money')).map((i) => i.name)
  const moneyListed = names(lib.searchIcons('', 'money'))
  ok(moneyListed[0] === 'dollar-sign' && moneyListed.at(-1) === 'landmark' && [...moneyListed].sort().join() === [...money].sort().join(),
    `an empty query in a category lists exactly it, in ITS curated order (${moneyListed.slice(0, 3).join(', ')}…)`)
  ok(ICON_CATS.every((c) => lib.catIcons(c).length === icons.filter((i) => i.cats.includes(c)).length && lib.catIcons(c).every((i) => i.cats.includes(c))), 'every category\'s order lists exactly its icons')
  ok(lib.searchIcons('', null).length === icons.length, 'an empty query lists everything')
  ok(JSON.stringify(names(lib.searchIcons('CAFÉ', null))) === JSON.stringify(names(lib.searchIcons('cafe', null))), 'accents and case fold')
  ok(names(lib.searchIcons('launch', null)).includes('rocket'), 'tags match ("launch" → rocket)')
  ok(lib.searchIcons('heart', 'money').length === 0, 'a category narrows the search')
  // a category's label in another locale: its English key looked up in that catalogue
  const EN: Record<string, string> = {
    arrows: 'Arrows', status: 'Status & alerts', business: 'Business', charts: 'Charts & data', people: 'People & faces',
    communication: 'Communication', devices: 'Devices', files: 'Files & tools', time: 'Time & dates', nature: 'Nature & weather',
    transport: 'Travel & transport', education: 'Education & science', money: 'Money & shopping', security: 'Security', misc: 'Everyday',
  }
  ok(Object.keys(EN).join() === ICON_CATS.join(), 'the rig\'s English labels cover every category')
  const label = (cat: Record<string, string>) => (c: string) => cat[EN[c]] ?? EN[c]
  const geld = lib.searchIcons('geld', null, label(de))
  ok(geld.length > 0 && geld.every((i) => i.cats.includes('money')), `German "geld" finds the money icons through the translated category (${geld.length}; de: ${de['Money & shopping']})`)
  const okane = lib.searchIcons('お金', null, label(ja))
  ok(okane.length > 0 && okane.every((i) => i.cats.includes('money')), `Japanese "お金" finds them by substring of ${ja['Money & shopping']} (${okane.length})`)
  const dinero = lib.searchIcons('dinero', null, label(es))
  ok(dinero.length > 0 && dinero.every((i) => i.cats.includes('money')), `Spanish "dinero" (${dinero.length})`)
  ok(lib.searchIcons('money', null).length >= money.length, 'the English category name works in every locale')
}

// 10. size budget
{
  const lzma = await import(pathToFileURL(join(ROOT, 'slides/node_modules/lzma1/lib/index.js')).href)
  const text = readFileSync(join(ROOT, 'slides/src/iconlib.generated.ts'))
  const n = lzma.compress(text, { level: 9, lc: 3, lp: 0, pb: 0, niceLen: 273, endMarker: false }).length - 13
  console.log(`  info  iconlib.generated.ts: ${text.length} B raw, ${n} B lzma (×1.23 base91 ≈ ${Math.round(n * 1.23)} B in the shell)`)
  ok(n <= 17_000, `the library compresses to ≤ 17,000 B with the shell's LZMA settings (${n})`)
}

console.log(`\n${passes} passed, ${failures} failed`)
if (failures) process.exit(1)
