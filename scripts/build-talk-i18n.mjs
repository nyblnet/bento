#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Generates talk/src/i18n/packed.ts from the per-locale catalogs.
//
//   node scripts/build-talk-i18n.mjs           write the packed table
//   node scripts/build-talk-i18n.mjs --check   fail if it is out of date (CI)
//   node scripts/build-talk-i18n.mjs --keys    print the swept keys as JSON
//
// WHY PACK. English-string-as-key means the source sentence is the key in every
// locale, so N plain catalogs store the same English text N times. The packed
// form stores each key ONCE with an array of translations by column.
//
// WHAT THIS REFUSES, in every mode (nothing is written when it does):
//   · a catalog file that is not in LOCALES, or a LOCALES entry with no file.
//     The sibling scripts for type and spaces skip both in silence, and a
//     catalog nobody packs is a translation that ships to no one;
//   · a t() call whose first argument is not a string literal: its key cannot
//     be swept, so no catalog could ever be checked against it;
//   · a key the source uses and a catalog lacks (or leaves empty);
//   · a key a catalog holds and the source no longer uses;
//   · a translation whose {placeholders} are not exactly the key's.
// `--check` adds one more: a packed.ts that is not what this would write.
//
// The key universe is swept from the SOURCE with the TypeScript parser (the
// one talk already installs), never read off a catalog and never matched by a
// regex: a comment that mentions t() is not a call, and a key built from
// literals joined by `+` is one key. Run `npm ci` in talk/ first.
//
// MUTANT (run by hand, 2026-11-30): delete the "Save" line from
// talk/src/i18n/de.ts → `--check` exits 1 with "de: missing 1 key(s)".

import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = join(root, 'talk/src')
const i18nDir = join(srcDir, 'i18n')
const OUT = join(i18nDir, 'packed.ts')

/**
 * Locale columns, in order. English is the key, so it is not a column.
 * THIS is the list; `ls talk/src/i18n/` is the check, and this script fails
 * when the two disagree. Append, never reorder: a stale packed.ts must not be
 * able to shift every translation by one column.
 */
export const LOCALES = ['ja', 'zh-Hans', 'zh-Hant', 'es', 'fr', 'de', 'it', 'pt']

const errors = []
const fail = (msg) => { errors.push(msg) }

// --- the catalog files and LOCALES must be the same set ----------------------
const files = existsSync(i18nDir) ? readdirSync(i18nDir).filter((f) => f.endsWith('.ts') && f !== 'packed.ts') : []
for (const l of LOCALES) if (!files.includes(`${l}.ts`)) fail(`LOCALES names "${l}" but talk/src/i18n/${l}.ts does not exist`)
for (const f of files) {
  if (!LOCALES.includes(f.replace(/\.ts$/, ''))) fail(`talk/src/i18n/${f} is not listed in LOCALES (scripts/build-talk-i18n.mjs), so it would never be packed`)
}

// --- sweep every t('…') in the source ----------------------------------------
let ts
try {
  ts = createRequire(join(root, 'talk/package.json'))('typescript')
} catch {
  console.error('cannot load typescript from talk/node_modules. Run: npm ci --prefix talk')
  process.exit(1)
}

/** The string a key expression spells, or null when it is not all literals. */
function literal(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  if (ts.isParenthesizedExpression(node)) return literal(node.expression)
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const a = literal(node.left)
    const b = literal(node.right)
    return a === null || b === null ? null : a + b
  }
  return null
}

function sweepKeys() {
  const keys = new Set()
  const walkDir = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) { if (full !== i18nDir) walkDir(full); continue }
      if (!entry.name.endsWith('.ts')) continue
      const sf = ts.createSourceFile(full, readFileSync(full, 'utf8'), ts.ScriptTarget.Latest, true)
      const visit = (node) => {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 't') {
          const key = node.arguments.length ? literal(node.arguments[0]) : null
          if (key === null) {
            const { line } = sf.getLineAndCharacterOfPosition(node.getStart())
            fail(`${relative(root, full)}:${line + 1}: t() is called with something other than a string literal, so its key cannot be swept`)
          } else keys.add(key)
        }
        ts.forEachChild(node, visit)
      }
      visit(sf)
    }
  }
  walkDir(srcDir)
  return [...keys].sort()
}

const keys = sweepKeys()

if (process.argv.includes('--keys')) {
  if (errors.length) { console.error(errors.join('\n')); process.exit(1) }
  console.log(JSON.stringify(keys, null, 2))
  process.exit(0)
}

// --- read the catalogs by evaluating them -------------------------------------
const catalogs = {}
for (const loc of LOCALES) {
  if (!files.includes(`${loc}.ts`)) { catalogs[loc] = {}; continue }
  const mod = await import(pathToFileURL(join(i18nDir, `${loc}.ts`)).href)
  const cat = Object.values(mod).find((v) => v && typeof v === 'object')
  if (!cat) { fail(`talk/src/i18n/${loc}.ts does not export a catalog object`); catalogs[loc] = {}; continue }
  catalogs[loc] = cat
}

// --- every catalog holds exactly the source's keys, placeholders intact ------
const holes = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',')
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
const keySet = new Set(keys)
for (const loc of LOCALES) {
  if (!files.includes(`${loc}.ts`)) continue
  const cat = catalogs[loc]
  const missing = keys.filter((k) => !has(cat, k) || typeof cat[k] !== 'string' || !cat[k].length)
  if (missing.length) fail(`${loc}: missing ${missing.length} key(s) the source uses:\n${missing.map((k) => `    ${JSON.stringify(k)}`).join('\n')}`)
  const dead = Object.keys(cat).filter((k) => !keySet.has(k))
  if (dead.length) fail(`${loc}: ${dead.length} key(s) the source no longer uses:\n${dead.map((k) => `    ${JSON.stringify(k)}`).join('\n')}`)
  for (const k of keys) {
    if (typeof cat[k] === 'string' && cat[k].length && holes(cat[k]) !== holes(k)) {
      fail(`${loc}: placeholders differ for ${JSON.stringify(k)}: the key has {${holes(k)}}, the translation {${holes(cat[k])}}`)
    }
  }
}

if (errors.length) {
  console.error(`talk i18n: ${errors.length} problem(s)\n`)
  console.error(errors.map((e) => `  ${e}`).join('\n'))
  process.exit(1)
}

const body = `// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// GENERATED by scripts/build-talk-i18n.mjs — do not edit. Run it after
// changing a catalog or adding a t() string; CI fails if this is out of date.
//
// One row per English key: the key is stored ONCE and the translations follow
// by column, in PACKED_LOCALES order.

export const PACKED_LOCALES = ${JSON.stringify(LOCALES)} as const

export const PACKED: Record<string, ReadonlyArray<string | 0>> = {
${keys.map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(LOCALES.map((l) => catalogs[l][k]))},`).join('\n')}
}
`

if (process.argv.includes('--check')) {
  const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : null
  if (current !== body) {
    console.error('talk/src/i18n/packed.ts is out of date.\nRun: node scripts/build-talk-i18n.mjs')
    process.exit(1)
  }
  console.log(`talk i18n up to date (${keys.length} strings × ${LOCALES.length} locales, all complete)`)
} else {
  writeFileSync(OUT, body)
  console.log(`packed ${keys.length} strings × ${LOCALES.length} locales -> ${relative(root, OUT)}`)
}
