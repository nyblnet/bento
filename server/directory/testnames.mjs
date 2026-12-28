#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// A copy of this commit in which bento/id lives on ANOTHER domain, for a
// complete rehearsal on real hosts before the real names are touched
// (RUNBOOK.md, part B). A passkey, a certificate and a log leaf all carry the
// host names, so the names are constants in many files, never a setting.
//
//   node server/directory/testnames.mjs --domain <a domain of yours> --out <new folder>
//
// id.bento.page → id.<domain>, signin.id.bento.page → signin.id.<domain>,
// home.bento.page → home.<domain>, and both Workers get names ending in -test.
// bento.page itself stays: the copy opens really released documents and reads
// the real release channel, and signs nothing. It copies what is COMMITTED,
// never a key file, and refuses bento.page and every name under it: a page
// there could use the real passkeys. Never merge anything back from the copy.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
/** Where the names are code. docs/ and fixtures keep the real ones. */
const DIRS = ['server/directory', 'server/signin', 'kernel/src', 'home/web', 'home/webext/src', 'scripts']
const TEXT = /\.(m?js|ts|html|css|json|toml|md|webmanifest)$/

/** One file's text with the test names in it. */
export const renamed = (text, domain) => text.replaceAll('id.bento.page', `id.${domain}`).replaceAll('home.bento.page', `home.${domain}`)
  .replace(/^name = "(bento-id-(?:directory|signin))"$/m, 'name = "$1-test"')

/** Why `domain` is refused, or ''. */
export function domainProblem(domain) {
  if (typeof domain !== 'string' || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(domain)) return 'not a plain lowercase domain name'
  if (domain === 'bento.page' || domain.endsWith('.bento.page')) return 'the rehearsal never runs under bento.page'
  return ''
}

function main(argv) {
  const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined }
  const domain = opt('--domain'), out = opt('--out')
  if (!domain || !out) { console.log('usage: testnames.mjs --domain <domain> --out <new folder>'); return 2 }
  const why = domainProblem(domain)
  if (why) { console.log(`refused: ${why}`); return 2 }
  const to = resolve(out)
  if (existsSync(to)) { console.log(`refused: ${to} exists`); return 2 }
  mkdirSync(to, { recursive: true })
  execFileSync('tar', ['-x', '-C', to], { input: execFileSync('git', ['-C', ROOT, 'archive', '--format=tar', 'HEAD'], { maxBuffer: 2 ** 31 - 1 }) })
  let files = 0
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const f = join(d, e.name)
      if (e.isDirectory()) { if (e.name !== 'fixtures') walk(f); continue }
      if (!e.isFile() || !TEXT.test(e.name)) continue
      const text = readFileSync(f, 'utf8'), next = renamed(text, domain)
      if (next !== text) { writeFileSync(f, next); files++ }
    }
  }
  for (const d of DIRS) walk(join(to, d))
  console.log(`wrote ${to}: ${files} files name id.${domain}, signin.id.${domain} and home.${domain}. For the rehearsal only`)
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2))
