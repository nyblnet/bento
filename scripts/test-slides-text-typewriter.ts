#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Text typewriter planner, pacing, gate, compact round-trip, and wiring (#1111).
//
//   node scripts/test-slides-text-typewriter.ts
//
// WHAT THIS PROVES (DOM-free, fast tier):
//   1. `planTextTypeWriter` plans full character-by-character typing on slide
//      entry, and common-prefix diffing on morphs: extension, mid-sentence
//      change, mid-sentence shrink, identical text, pure prefix truncation,
//      and completely different text;
//   2. Unicode graphemes — emoji, surrogate pairs, ZWJ family emoji, combining
//      marks, CJK — are never torn mid-sequence;
//   3. `planUnitTypeWriter` handles DOM unit streams with structural block
//      breaks (`\n`) and opaque math atoms (`\uFFFC...`) without counting
//      structural breaks as typing beats;
//   4. `resolveTypeWriterSeconds` and `typeWriterTiming` clamp into [TYPE_WRITER_DURATION_MIN, 1] s
//      and cap every run at TYPE_WRITER_MAX_TOTAL (6 s);
//   5. `untrusted.ts` and `compact.ts` preserve `fx.typeWriter` on TextElement
//      and `doc.present.typeWriterSeconds` cleanly;
//   6. `present.ts` and `editor/inspector/animate.ts` wire TextElement
//      typewriter entry, morph, settle, and inspector controls through
//      `texttypewriter.ts`.

import { readFileSync, readdirSync } from 'node:fs'
import { register } from 'node:module'
register('./lib/ts-resolve-hooks.mjs', import.meta.url)

const {
  TYPE_WRITER_DURATION_DEFAULT,
  TYPE_WRITER_DURATION_MIN,
  countsUp,
  TYPE_WRITER_DURATION_MAX,
  TYPE_WRITER_MAX_TOTAL,
  resolveTypeWriterSeconds,
  typeWriterTiming,
  segmentChars,
  commonPrefixUnits,
  planTextTypeWriter,
  planUnitTypeWriter,
} = await import('../slides/src/texttypewriter.ts')
const { sanitizeElement, withDropReport } = await import('../slides/src/untrusted.ts')
const { compactDoc, expandDoc } = await import('../slides/src/compact.ts')
const { defaultText, newDoc } = await import('../slides/src/model.ts')

let checks = 0
let failures = 0
const ok = (cond: boolean, msg: string) => {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const approx = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps

console.log('\n1. plain slide entry and empty input\n')
{
  const p = planTextTypeWriter('Hello')
  ok(p.prefixCount === 0 && p.typeCount === 5 && p.totalCount === 5, `plain entry types all 5 chars (${p.prefixCount}/${p.typeCount}/${p.totalCount})`)
  ok(p.kept.length === 0 && p.typed.join('') === 'Hello', 'kept is empty and typed holds full text')
  ok(approx(p.perChar, TYPE_WRITER_DURATION_DEFAULT) && approx(p.totalDuration, 5 * TYPE_WRITER_DURATION_DEFAULT), `uses default ${TYPE_WRITER_DURATION_DEFAULT} s/char (${p.perChar}, ${p.totalDuration})`)

  const empty = planTextTypeWriter('')
  ok(empty.prefixCount === 0 && empty.typeCount === 0 && empty.totalDuration === 0 && empty.perChar === 0, 'empty text produces zero-duration no-op plan')
}

console.log('\n2. morph common-prefix diffing\n')
{
  const ext = planTextTypeWriter('Hello world', { fromPlainText: 'Hello' })
  ok(ext.prefixCount === 5 && ext.kept.join('') === 'Hello' && ext.typed.join('') === ' world', `extension keeps "Hello" and types " world" (kept=${JSON.stringify(ext.kept.join(''))}, typed=${JSON.stringify(ext.typed.join(''))})`)

  const mid = planTextTypeWriter('Hello bento', { fromPlainText: 'Hello world' })
  ok(mid.prefixCount === 6 && mid.kept.join('') === 'Hello ' && mid.typed.join('') === 'bento' && mid.typeCount === 5, `mid-sentence edit keeps "Hello " and types "bento" (${mid.prefixCount}, ${JSON.stringify(mid.typed.join(''))})`)

  const shrink = planTextTypeWriter('Hello ok', { fromPlainText: 'Hello wonderful world' })
  ok(shrink.prefixCount === 6 && shrink.kept.join('') === 'Hello ' && shrink.typed.join('') === 'ok' && shrink.typeCount === 2, `shrink with edit types "ok" from divergence point (${shrink.prefixCount}, ${JSON.stringify(shrink.typed.join(''))})`)

  const same = planTextTypeWriter('Hello world', { fromPlainText: 'Hello world' })
  ok(same.prefixCount === 11 && same.typeCount === 0 && same.totalDuration === 0, 'identical text needs zero typing')

  const trunc = planTextTypeWriter('Hello', { fromPlainText: 'Hello world' })
  ok(trunc.prefixCount === 5 && trunc.typeCount === 0 && trunc.totalDuration === 0, 'pure prefix truncation keeps all 5 chars with zero typing')

  const diff = planTextTypeWriter('Beta', { fromPlainText: 'Alpha' })
  ok(diff.prefixCount === 0 && diff.typeCount === 4 && diff.typed.join('') === 'Beta', 'totally different text types from char 0')

  const caseDiff = planTextTypeWriter('hello', { fromPlainText: 'Hello' })
  ok(caseDiff.prefixCount === 0 && caseDiff.typeCount === 5, 'common prefix is case-sensitive')
}

console.log('\n3. Unicode, emoji, surrogate pairs, combining marks and CJK\n')
{
  const rockets = segmentChars('🚀✨')
  ok(rockets.length === 2 && rockets[0] === '🚀' && rockets[1] === '✨', `surrogate-pair emoji stay whole (${rockets.length} graphemes)`)

  const zwj = segmentChars('👨‍👩‍👧‍👦!')
  ok(zwj.length === 2 && zwj[0] === '👨‍👩‍👧‍👦' && zwj[1] === '!', `ZWJ family emoji stays one grapheme (${zwj.length})`)

  const comb = segmentChars('cafe\u0301')
  ok(comb.length === 4 && comb[3] === 'e\u0301', `combining accent stays attached to its base letter (${comb.length})`)

  const emojiMorph = planTextTypeWriter('Hi 👋 bento 🎉', { fromPlainText: 'Hi 👋 world' })
  ok(emojiMorph.prefixCount === 5 && emojiMorph.kept.join('') === 'Hi 👋 ' && emojiMorph.typed.join('') === 'bento 🎉' && emojiMorph.typeCount === 7,
    `emoji morph preserves surrogate pair in kept prefix and counts trailing emoji as 1 unit (${emojiMorph.prefixCount}/${emojiMorph.typeCount})`)

  const cjk = planTextTypeWriter('日本語スライド', { fromPlainText: '日本語テスト' })
  ok(cjk.prefixCount === 3 && cjk.kept.join('') === '日本語' && cjk.typed.join('') === 'スライド', 'CJK morph splits cleanly at character boundary')
}

console.log('\n4. unit-key planning with block breaks and math atoms\n')
{
  const isBreak = (k: string) => k === '\n'
  const listMorph = planUnitTypeWriter(
    ['F', 'a', 's', 't', '\n', 'O', 'f', 'f', 'l', 'i', 'n', 'e'],
    { fromKeys: ['F', 'a', 's', 't'], isStructural: isBreak },
  )
  ok(listMorph.prefixKeyCount === 4 && listMorph.typedUnitCount === 7, `new bullet ignores structural newline beat (${listMorph.prefixKeyCount}, ${listMorph.typedUnitCount})`)

  const splitBlock = commonPrefixUnits(['H', 'i', '\n', 'a', 'l', 'l'], ['H', 'i', 'a', 'l', 'l'])
  ok(splitBlock === 2, `block break separates paragraphs in prefix diff (${splitBlock})`)

  const mathKeep = planUnitTypeWriter(
    ['E', ' ', '\uFFFCx+1', ' ', 'n', 'o', 'w'],
    { fromKeys: ['E', ' ', '\uFFFCx+1'], isStructural: isBreak },
  )
  ok(mathKeep.prefixKeyCount === 3 && mathKeep.typedUnitCount === 4, `unchanged math atom stays in prefix (${mathKeep.prefixKeyCount}, ${mathKeep.typedUnitCount})`)

  const mathChange = planUnitTypeWriter(
    ['E', ' ', '\uFFFCx+2'],
    { fromKeys: ['E', ' ', '\uFFFCx+1'], isStructural: isBreak },
  )
  ok(mathChange.prefixKeyCount === 2 && mathChange.typedUnitCount === 1, `changed math atom counts as 1 atomic unit (${mathChange.prefixKeyCount}, ${mathChange.typedUnitCount})`)
}

console.log('\n5. pacing clamp and 6 s duration cap\n')
{
  const MIN = TYPE_WRITER_DURATION_MIN
  ok(TYPE_WRITER_DURATION_DEFAULT === 0.08 && MIN > 0 && MIN <= TYPE_WRITER_DURATION_DEFAULT && TYPE_WRITER_DURATION_MAX === 1 && TYPE_WRITER_MAX_TOTAL === 6,
    `the default pace is 0.08 s and within the bounds (${MIN}–1 s/char, 6 s cap)`)
  ok(resolveTypeWriterSeconds(undefined) === 0.08, 'undefined resolves to 0.08 s')
  ok(resolveTypeWriterSeconds(Number.NaN) === 0.08, 'NaN resolves to 0.08 s')
  ok(resolveTypeWriterSeconds(MIN / 2) === MIN && resolveTypeWriterSeconds(-2) === MIN, `values below ${MIN} clamp to ${MIN} s`)
  ok(resolveTypeWriterSeconds(3.5) === 1, 'values above 1 clamp to 1 s')
  ok(resolveTypeWriterSeconds(0.25) === 0.25, 'in-range values pass through')

  const shortRun = typeWriterTiming(10, 0.25)
  ok(approx(shortRun.perChar, 0.25) && approx(shortRun.totalDuration, 2.5), `10 chars at 0.25 s/char = 2.5 s (${shortRun.totalDuration})`)

  const longRun = typeWriterTiming(500, 0.08)
  ok(approx(longRun.totalDuration, 6) && approx(longRun.perChar, 6 / 500), `500 chars caps at 6 s (${longRun.totalDuration}, ${longRun.perChar})`)

  const slowCap = typeWriterTiming(10, 1)
  ok(approx(slowCap.totalDuration, 6) && approx(slowCap.perChar, 0.6), `10 chars at 1 s/char caps at 6 s (${slowCap.totalDuration}, ${slowCap.perChar})`)

  const zero = typeWriterTiming(0, 0.08)
  ok(zero.perChar === 0 && zero.totalDuration === 0, '0 chars produces 0 duration')
}

console.log('\n5b. the lowest pace is written once\n')
{
  const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
  const schema = JSON.parse(read('schema/slides.json'))
  ok(JSON.stringify(schema).includes(`"typeWriterSeconds":{"type":"number","minimum":${TYPE_WRITER_DURATION_MIN},`), 'schema/slides.json carries the constant')
  const dir = new URL('../slides/src/i18n/', import.meta.url)
  const files = [...readdirSync(dir).filter((f) => f !== 'packed.ts'), ...readdirSync(new URL('packs/', dir)).map((f) => `packs/${f}`)].filter((f) => f.endsWith('.ts'))
  const bad = files.filter((f) => {
    const line = read(`slides/src/i18n/${f}`).split('\n').find((l) => l.includes('Seconds per character for typewriter animations'))
    return !line || (line.match(/\{min\}/g) ?? []).length !== 2 || (line.match(/\{max\}/g) ?? []).length !== 2
  })
  ok(files.length > 20 && bad.length === 0, `the tooltip names the bounds by placeholder in all ${files.length} languages (${bad.join(', ') || 'none missing'})`)
}

console.log('\n5c. one text effect at a time\n')
{
  ok(countsUp({ countUp: true }) && !countsUp({ countUp: true, typeWriter: true }) && !countsUp({ typeWriter: true }) && !countsUp(undefined),
    'count-up runs only without the typewriter')
}

console.log('\n6. untrusted gate and compact round-trip on TextElement\n')
{
  const el = defaultText({ id: 't1', html: '<p>Hello bento</p>', fx: { typeWriter: true } })
  const { result: clean, dropped } = withDropReport(() => sanitizeElement(el))
  ok(clean?.type === 'text' && clean.fx?.typeWriter === true && dropped.length === 0,
    `sanitizeElement keeps fx.typeWriter on TextElement with zero drops (drops=${dropped.length})`)

  const d = newDoc('typewriter test')
  d.present = { typeWriterSeconds: 0.12 }
  d.slides[0].elements = [el]
  const compacted = compactDoc(d)
  const expanded = expandDoc(compacted)
  const rt = expanded.slides[0].elements[0]
  ok(rt.type === 'text' && rt.fx?.typeWriter === true && expanded.present?.typeWriterSeconds === 0.12,
    'compactDoc/expandDoc preserves fx.typeWriter on TextElement and present.typeWriterSeconds')
}

console.log('\n7. runtime and inspector wiring pins\n')
{
  const presentSrc = readFileSync(new URL('../slides/src/present.ts', import.meta.url), 'utf8')
  const animateSrc = readFileSync(new URL('../slides/src/editor/inspector/animate.ts', import.meta.url), 'utf8')
  const stylesSrc = readFileSync(new URL('../slides/src/styles.css', import.meta.url), 'utf8')

  ok(/from '\.\/texttypewriter'/.test(presentSrc), 'present.ts imports pacing and prefix planner from texttypewriter.ts')
  ok(/function runTextTypeWriter\(/.test(presentSrc) && /planUnitTypeWriter\(/.test(presentSrc), 'present.ts implements runTextTypeWriter via planUnitTypeWriter')
  ok(/if \(el\.type === 'text'\) runTextTypeWriter\(/.test(presentSrc), 'runEnterFx dispatches TextElement to runTextTypeWriter')
  ok(/if \(m\.type === 'text'\) runTextTypeWriter\(/.test(presentSrc), 'unmatched morph arrivals dispatch TextElement to runTextTypeWriter')
  ok(/if \(b\.type === 'text' && b\.fx\?\.typeWriter\)/.test(presentSrc), 'matched morphs dispatch TextElement to runTextTypeWriter with fromNode')
  ok(/if \(b\.type === 'code' && b\.fx\?\.typeWriter\)/.test(presentSrc), 'code morph typewriter stays scoped to code elements')
  ok(/\.bento-tw-cursor\s*\{/.test(stylesSrc), 'styles.css styles .bento-tw-cursor')

  ok(/el\.type === 'code' \|\| el\.type === 'text'/.test(animateSrc), 'inspector shows Typewriter toggle for both text and code elements')
  ok(/row\(p, 'Typewriter \(s\)'/.test(animateSrc) && /typeWriterSeconds/.test(animateSrc), 'inspector exposes deck-wide Typewriter (s) pacing field when enabled')
  ok(/Unchanged text stays steady; new text types in while position and size morph\./.test(animateSrc), 'inspector morph hint reflects text typewriter behavior')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
