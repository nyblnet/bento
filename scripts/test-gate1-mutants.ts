#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Mutation check for gate 1's raw-text and comment rules (kernel/src/gate1.ts).
//
//   node scripts/test-gate1-mutants.ts
//
// <style>, <title> and <textarea> are text in HTML but hold TAGS inside <svg>
// or <math>, so gate 1 refuses any "<" in them that could start markup: one
// before a letter, "!", "/" or "?". Comments end at "-->" or "--!>", whichever
// comes first, and the places where "<!--" starts no comment (xmp, noembed,
// noframes, noscript, plaintext, CDATA) are refused. Each mutant below loosens
// or widens one rule in a COPY of kernel/src/gate1.ts, and test-gate1.ts (the corpus in
// home/fixtures/gate1) must then fail. The unmutated copy must pass first
// (positive control), and every mutant must apply to exactly one place, so a
// refactor that moves the code makes this rig fail rather than pass vacuously.

import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync, symlinkSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
let failures = 0, checks = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const RULE = '/<[a-zA-Z!/?]/.test(html.slice(tag.end, close))'
const WHICH = "if (name !== 'script' && /<"
// `row`, when given: a FAIL line must name that corpus row (red ON it, not merely somewhere)
// `and`: further edits applied after the first (each must also occur exactly once)
type Mutant = { name: string; from: string; to: string; row?: string; and?: Array<[string, string]> }
const ID_LINE = "      const id = decodeNumericRefs(tag.attrs.get('id')!)"
const REF_RE = '/&#(?:[xX]([0-9a-fA-F]+)|([0-9]+));?/g'
const MUTANTS: Mutant[] = [
  { name: 'only "<script" counts as markup (the rule before foreign content)', from: RULE, to: RULE.replace('/<[a-zA-Z!/?]/', '/<script/i') },
  { name: '"<!" (a comment or CDATA) is let through', from: RULE, to: RULE.replace('[a-zA-Z!/?]', '[a-zA-Z/?]') },
  { name: '"</" (an end tag) is let through', from: RULE, to: RULE.replace('[a-zA-Z!/?]', '[a-zA-Z!?]') },
  { name: '"<?" (a bogus comment) is let through', from: RULE, to: RULE.replace('[a-zA-Z!/?]', '[a-zA-Z!/]') },
  { name: 'an uppercase tag name is let through', from: RULE, to: RULE.replace('[a-zA-Z!/?]', '[a-z!/?]') },
  { name: '<textarea> is not checked', from: WHICH, to: "if (name !== 'script' && name !== 'textarea' && /<" },
  { name: '<title> is not checked', from: WHICH, to: "if (name !== 'script' && name !== 'title' && /<" },
  { name: '<style> is not checked', from: WHICH, to: "if (name !== 'script' && name !== 'style' && /<" },
  // the other direction: a "<" that starts no markup is text everywhere
  { name: 'every "<" is refused, markup or not', from: RULE, to: RULE.replace('/<[a-zA-Z!/?]/', '/</') },
  // comments end as the tokenizer ends them, and nothing that makes "<!--" text passes
  { name: 'a comment ends only at "-->"', from: "const end = dash < 0 ? bang : bang < 0 ? dash : Math.min(dash, bang)", to: 'const end = dash' },
  { name: '"<![CDATA[" and other "<!" pass', from: "if (html[i + 1] === '!' && !lower.startsWith('<!doctype', i)) problems.push", to: "if (false) problems.push" },
  ...['xmp', 'noembed', 'noframes', 'noscript', 'plaintext'].map((t) => ({
    name: `<${t}> passes`, from: "['xmp', 'noembed', 'noframes', 'noscript', 'plaintext'].includes(name)",
    to: `['xmp', 'noembed', 'noframes', 'noscript', 'plaintext'].filter((t) => t !== '${t}').includes(name)`,
  })),
  // character references (security ruling 998, K1) and the loader's getElementById
  { name: 'an http-equiv carrying "&" passes', row: 'meta-refresh-decimal-ref',
    from: "    if (name === 'meta' && (tag.attrs.get('http-equiv') ?? '').includes('&')) problems.push(", to: "    if (false) problems.push(" },
  { name: 'ids compared as written (no decoding)', row: 'data-block-charref-id', from: ID_LINE, to: "      const id = tag.attrs.get('id')!" },
  { name: 'only script/style blocks counted for a code id', row: 'div-decoy-runtime-id',
    from: "    if (tag.attrs.has('id')) {", to: "    if (RAW_TEXT.includes(name) && tag.attrs.has('id')) {" },
  { name: 'a code id may name two elements', row: 'div-decoy-runtime-id', from: '  for (const [id, n] of codeIds) if (n > 1)', to: '  for (const [id, n] of codeIds) if (n > 2)' },
  { name: 'uppercase hex digits not decoded', row: 'template-hex-ref-css-id', from: REF_RE, to: REF_RE.replace('[0-9a-fA-F]', '[0-9a-f]') },
  { name: 'a numeric reference needs its ";"', row: 'charref-id-no-semicolon', from: REF_RE, to: REF_RE.replace(');?/g', ');/g') },
  { name: 'an invalid reference decodes to "-"', row: 'overflow-ref-id-not-code', from: "String.fromCodePoint(n) : '\\uFFFD'", to: "String.fromCodePoint(n) : '-'" },
  { name: 'bento-doc may name two elements', row: 'second-doc-block-charref', from: "const UNIQUE_IDS: readonly string[] = [...CODE_IDS, 'bento-doc']", to: 'const UNIQUE_IDS: readonly string[] = [...CODE_IDS]' },
  // markup that reaches the network (the allowlist, 2026-11-29)
  { name: 'a <form> passes', row: 'form', from: "    if (name === 'form') problems.push('a <form>')\n", to: '' },
  { name: 'ping= passes', row: 'ping-on-link', from: "    if (tag.attrs.has('ping')) problems.push(", to: "    if (false) problems.push(" },
  { name: 'a <use>/<image> may point anywhere', row: 'svg-use-external', from: "    if ((name === 'use' || name === 'image' || name === 'feimage') && ['href', 'xlink:href'].some((n) => tag.attrs.has(n) && !localRef(tag.attrs.get(n)!))) problems.push(", to: "    if ((name === 'use' || name === 'image' || name === 'feimage') && ['href', 'xlink:href'].some((n) => tag.attrs.has(n) && false && !localRef(tag.attrs.get(n)!))) problems.push(" },
  { name: 'xlink:href is not checked', row: 'svg-use-xlink-external', from: "    if ((name === 'use' || name === 'image' || name === 'feimage') && ['href', 'xlink:href'].some((n) => tag.attrs.has(n) && !localRef(tag.attrs.get(n)!))) problems.push(", to: "    if ((name === 'use' || name === 'image' || name === 'feimage') && ['href'].some((n) => tag.attrs.has(n) && !localRef(tag.attrs.get(n)!))) problems.push(" },
  { name: 'an svg <image> is not checked', row: 'svg-image-external', from: "    if ((name === 'use' || name === 'image' || name === 'feimage') && ['href', 'xlink:href'].some((n) => tag.attrs.has(n) && !localRef(tag.attrs.get(n)!))) problems.push(", to: "    if ((name === 'use' || name === 'feimage') && ['href', 'xlink:href'].some((n) => tag.attrs.has(n) && !localRef(tag.attrs.get(n)!))) problems.push(" },
  { name: 'hrefs read raw (over-refusal)', row: 'svg-use-charref-fragment', from: "const urlValue = (v: string): string => decodeNumericRefs(v.replace(/\\u0000/g, '\\uFFFD')).replace(/^[\\u0000-\\u0020]+|[\\u0000-\\u0020]+$/g, '')", to: "const urlValue = (v: string): string => v.replace(/\\u0000/g, '\\uFFFD').replace(/^[\\u0000-\\u0020]+|[\\u0000-\\u0020]+$/g, '')" },
  { name: 'hrefs not trimmed (over-refusal)', row: 'svg-use-charref-fragment', from: "const urlValue = (v: string): string => decodeNumericRefs(v.replace(/\\u0000/g, '\\uFFFD')).replace(/^[\\u0000-\\u0020]+|[\\u0000-\\u0020]+$/g, '')", to: "const urlValue = (v: string): string => decodeNumericRefs(v.replace(/\\u0000/g, '\\uFFFD'))" },
  // the file-wide NUL refusal (below) would hide this one, so it is judged with that rule off:
  // the URL reading must stand on its own (security, #1024 M1)
  { name: 'a raw NUL trimmed like any C0 (the tokenizer makes it U+FFFD), with the file-wide NUL rule off', row: 'svg-use-nul-before-fragment',
    and: [["  if (html.includes('\\u0000')) problems.push(", "  if (false) problems.push("]], from: "decodeNumericRefs(v.replace(/\\u0000/g, '\\uFFFD')).replace(/^[", to: "decodeNumericRefs(v).replace(/^[" },
  { name: 'an svg <feImage> is not checked', row: 'svg-feimage-external', from: "(name === 'use' || name === 'image' || name === 'feimage') && ['href', 'xlink:href']", to: "(name === 'use' || name === 'image') && ['href', 'xlink:href']" },
  { name: 'any <link> passes', row: 'link-stylesheet', from: "    if (name === 'link' && !(asciiTrim(asciiLower(tag.attrs.get('rel') ?? '')) === 'icon' && isDataUrl(tag.attrs.get('href') ?? ''))) problems.push(", to: "    if (false) problems.push(" },
  { name: 'an icon may load from anywhere', row: 'link-icon-remote', from: "    if (name === 'link' && !(asciiTrim(asciiLower(tag.attrs.get('rel') ?? '')) === 'icon' && isDataUrl(tag.attrs.get('href') ?? ''))) problems.push(", to: "    if (name === 'link' && !(asciiTrim(asciiLower(tag.attrs.get('rel') ?? '')) === 'icon' && true)) problems.push(" },
  { name: 'a data: <link> of any rel passes', row: 'link-stylesheet-data', from: "    if (name === 'link' && !(asciiTrim(asciiLower(tag.attrs.get('rel') ?? '')) === 'icon' && isDataUrl(tag.attrs.get('href') ?? ''))) problems.push(", to: "    if (name === 'link' && !(isDataUrl(tag.attrs.get('href') ?? ''))) problems.push(" },
  { name: 'rel compared case-sensitively (over-refusal)', row: 'link-icon-data-case', from: "    if (name === 'link' && !(asciiTrim(asciiLower(tag.attrs.get('rel') ?? '')) === 'icon' && isDataUrl(tag.attrs.get('href') ?? ''))) problems.push(", to: "    if (name === 'link' && !(asciiTrim((tag.attrs.get('rel') ?? '')) === 'icon' && isDataUrl(tag.attrs.get('href') ?? ''))) problems.push(" },
  { name: 'the data: scheme compared case-sensitively (over-refusal)', row: 'link-icon-data-case', from: "const isDataUrl = (v: string): boolean => /^data:/i.test(urlValue(v))", to: "const isDataUrl = (v: string): boolean => /^data:/.test(urlValue(v))" },
  { name: 'a raw NUL passes', row: 'nul-in-text', from: "  if (html.includes('\\u0000')) problems.push(", to: "  if (false) problems.push(" },
  { name: 'the escaped text \\u0000 is refused too (over-refusal)', row: 'nul-escaped-in-doc', from: "  if (html.includes('\\u0000')) problems.push(", to: "  if (html.includes('\\u0000') || html.includes('\\\\u0000')) problems.push(" },
  { name: 'any "&" in an id is refused (over-refusal: ordinary documents stop opening)', row: 'ampersand-id-not-code',
    from: '      if (UNIQUE_IDS.includes(id))', to: "      if (id.includes('&')) problems.push('an id with a character reference')\n      if (UNIQUE_IDS.includes(id))" },
  // the security floor (B5): unsafe marks in the history (rows in home/fixtures/gate1/floor)
  { name: 'a held mark may be dropped (no mark anti-rollback)', row: 'G3 replay-without-mark',
    from: "    if (!there) return { ok: false, reason: `rollback: it lacks the mark on ${m.version}` }", to: '    if (!there) continue' },
  { name: 'unknown top-level keys pass (a typo drops a mark)', row: 'G2 unknown-top-level-key',
    from: "  for (const k of Object.keys(h)) if (!HISTORY_KEYS.includes(k)) p.push(", to: "  for (const k of Object.keys(h)) if (false) p.push(" },
  { name: 'a mark need not be fixed by a NEWER release', row: 'G2 fixed-not-newer',
    from: "    if (cmpVersion(m.fixed, m.version) <= 0) p.push(", to: "    if (false) p.push(" },
  { name: 'a release named as a fix can never be marked (a bad fix stays unmarkable)', row: 'G3 fix-marked-later',
    from: "    if (seen.has(m.version)) p.push(`${m.version} is marked twice`)", to: "    if (marks.some((x) => x?.version === m.fixed)) p.push('its fix is itself marked')\n    if (seen.has(m.version)) p.push(`${m.version} is marked twice`)" },
  { name: 'markOf finds no mark (every genuine verdict reads unmarked)', row: 'G4 marked-release',
    from: "  return h.unsafe?.find((m) => m.version === version) ?? null", to: '  return null' },
]
// the anchors, for scripts/test-mutant-anchors.mjs (does nothing unless BENTO_MUTANT_ANCHORS)
// @ts-ignore: a .mjs helper
const { anchors } = await import('./lib/mutant-anchors.mjs')
anchors('scripts/test-gate1-mutants.ts', MUTANTS.map((m) => ({ name: m.name, edits: [{ file: 'kernel/src/gate1.ts', from: m.from, to: m.to }, ...(m.and ?? []).map(([from, to]) => ({ file: 'kernel/src/gate1.ts', from, to }))] })))

function tree(): string {
  const d = mkdtempSync(join(tmpdir(), 'gate1-mutant-'))
  // the whole of kernel/src: test-gate1.ts also reads the release key from update.ts
  cpSync(join(root, 'kernel/src'), join(d, 'kernel/src'), { recursive: true })
  mkdirSync(join(d, 'scripts'))
  cpSync(join(root, 'scripts/test-gate1.ts'), join(d, 'scripts/test-gate1.ts'))
  mkdirSync(join(d, 'home/fixtures'), { recursive: true })
  symlinkSync(join(root, 'home/fixtures/gate1'), join(d, 'home/fixtures/gate1'))
  // the apps' sources, for the no-shipped-importer row (G6)
  for (const app of ['slides', 'spaces', 'dash', 'type']) { mkdirSync(join(d, app)); symlinkSync(join(root, app, 'src'), join(d, app, 'src')) }
  return d
}
/** Run the corpus rig in a tree: its exit status, FAIL count and count line. */
function run(d: string) {
  const r = spawnSync(process.execPath, [join(d, 'scripts/test-gate1.ts')], { encoding: 'utf8' })
  const fails = (r.stdout.match(/^ {2}FAIL {2}.*$/gm) ?? [])
  const tail = (r.stdout.match(/\d+\/\d+ checks passed/g) ?? []).pop() ?? `(no count; exit ${r.status}${r.stderr ? ': ' + r.stderr.trim().split('\n').pop() : ''})`
  return { status: r.status, fails, tail }
}

console.log('positive control: the unmutated copy passes test-gate1.ts')
{
  const d = tree()
  const r = run(d)
  ok(r.status === 0 && r.fails.length === 0, `unmutated: ${r.tail}`)
  rmSync(d, { recursive: true, force: true })
}

console.log('\neach mutant must turn test-gate1.ts red')
for (const m of MUTANTS) {
  const d = tree()
  try {
    const p = join(d, 'kernel/src/gate1.ts')
    const src = readFileSync(p, 'utf8')
    const n = src.split(m.from).length - 1
    if (n !== 1) { ok(false, `${m.name}: its anchor occurs ${n} times (expected exactly 1)`); continue }
    let out = src.replace(m.from, m.to)
    let bad = false
    for (const [f, t] of m.and ?? []) {
      const k = out.split(f).length - 1
      if (k !== 1) { ok(false, `${m.name}: an extra anchor occurs ${k} times (expected exactly 1)`); bad = true; break }
      out = out.replace(f, t)
    }
    if (bad) continue
    writeFileSync(p, out)
    const r = run(d)
    const first = r.fails[0]?.replace(/^ {2}FAIL {2}/, '') ?? ''
    // red by a FAIL row, never by a crash: a crash proves nothing about the rule
    const onRow = m.row ? r.fails.filter((l) => l.includes(m.row!)) : r.fails
    ok(r.status !== 0 && onRow.length > 0 && /checks passed/.test(r.tail), `${m.name}: killed by ${r.fails.length} row(s)${m.row ? `, ${onRow.length} on ${m.row}` : ''}${first ? ` (first: ${(onRow[0] ?? first).replace(/^ {2}FAIL {2}/, '').slice(0, 90)})` : ` (${r.tail})`}`)
  } finally { rmSync(d, { recursive: true, force: true }) }
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
