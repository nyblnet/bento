#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Sign an app's release HISTORY (K4): the held history plus this release.
//
//   node scripts/sign-history.mjs --app bento-slides --version 1.2.10 \
//     --shell site/releases/slides/Bento_Slides.bento.html --pins pins.json \
//     [--held site/releases/slides/history.json] [--seed entries.json] \
//     [--key ~/.bento/release-key.json] --out site/releases/slides/history.json \
//     [--mark-unsafe 1.2.9 --ref BSA-2026-01]...
//
// --mark-unsafe <version> (repeatable) MARKS an earlier release as having a
// known security problem that THIS release fixes (the security floor). A host
// that enforces marks (bento/home in a browser; not yet the browser extension
// or the native hosts) then won't start that release's code, and opens its
// files in the newest. Each mark needs an advisory id: one --ref for every
// mark, or one --ref per mark, in order. A mark is permanent and the newest
// release can never be marked. A release that fixed an earlier one can be
// marked by a later release. Unknown arguments and "--flag=value" are refused.
//
// --held is the history currently published. When given, it must exist (a
// missing one would drop its releases and marks, so it is never replaced by
// --seed). Its signature is VERIFIED against
// the release public key before anything is built on it, so a tampered held
// file can't be laundered into a fresh signature. --seed takes the unsigned
// entries backfill-history.mjs produced, for the FIRST history only.
//
// The history only grows (scripts/lib/release-history.mjs nextHistory): a
// release that isn't newer than everything held is refused, as is a changed
// entry for a version already held. Signing uses the same offline key and
// envelope as the manifest (scripts/sign-payload.mjs), and like the manifest
// it is signed ONLY on the maintainer's machine, on an explicit release go.

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { defaultKeyPath, envelopeJson, releasePublicKey, signPayload, verifyEnvelope } from './sign-payload.mjs'
import { nextHistory, historyProblems, cmpVersion, unknownArg, HISTORY_V } from './lib/release-history.mjs'

const args = process.argv.slice(2)
const stray = unknownArg(args, { values: ['app', 'version', 'shell', 'pins', 'held', 'seed', 'key', 'public', 'out', 'mark-unsafe', 'ref'] })
if (stray) { console.error(`sign-history: ${stray}; nothing was signed`); process.exit(2) }
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined }
const need = (name) => { const v = opt(name); if (!v) { console.error(`sign-history: --${name} is required`); process.exit(2) } return v }

const app = need('app'), version = need('version'), shellPath = need('shell'), pinsPath = need('pins'), out = need('out')
const heldPath = opt('held'), seedPath = opt('seed'), keyPath = opt('key') ?? defaultKeyPath()
const all = (name) => args.flatMap((a, i) => (a === `--${name}` ? [args[i + 1]] : []))
const markVersions = all('mark-unsafe'), refs = all('ref')
if (markVersions.some((v) => !v || v.startsWith('--')) || refs.some((r) => !r || r.startsWith('--'))) { console.error('sign-history: --mark-unsafe and --ref each take a value'); process.exit(2) }
if (markVersions.length && !(refs.length === 1 || refs.length === markVersions.length)) { console.error('sign-history: --mark-unsafe needs --ref (one for every mark, or one per mark)'); process.exit(2) }
if (!markVersions.length && refs.length) { console.error('sign-history: --ref without --mark-unsafe'); process.exit(2) }
const publicJwk = opt('public') ? JSON.parse(readFileSync(opt('public'), 'utf8')) : releasePublicKey()

let held = null
if (args.includes('--held') && (!heldPath || heldPath.startsWith('--'))) { console.error('sign-history: --held takes a value; nothing was signed'); process.exit(2) }
if (heldPath && !existsSync(heldPath)) { console.error(`sign-history: --held ${heldPath} does not exist; nothing was signed`); process.exit(1) }
if (heldPath) {
  held = verifyEnvelope(readFileSync(heldPath, 'utf8'), publicJwk) // throws on a bad signature
  const problems = historyProblems(held)
  if (problems.length) { console.error(`sign-history: the held history is malformed: ${problems.join('; ')}`); process.exit(1) }
} else if (seedPath) {
  const entries = JSON.parse(readFileSync(seedPath, 'utf8'))
  entries.sort((a, b) => cmpVersion(b.version, a.version))
  held = { app, v: HISTORY_V, releases: entries }
  const problems = historyProblems(held)
  if (problems.length) { console.error(`sign-history: the seed is malformed: ${problems.join('; ')}`); process.exit(1) }
}

const shell = readFileSync(shellPath)
const entry = {
  version,
  sha256: createHash('sha256').update(shell).digest('hex'),
  at: new Date().toISOString(),
  pins: JSON.parse(readFileSync(pinsPath, 'utf8')),
}

let history
try {
  const at = new Date().toISOString()
  history = nextHistory(app, held, entry, markVersions.map((v, i) => ({ version: v, ref: refs.length === 1 ? refs[0] : refs[i], at })))
} catch (e) {
  console.error(e.message)
  process.exit(1)
}
// signPayload self-verifies against the key file's own public half, as the
// manifest's signing does. The HELD history was verified against the shipped
// release key above, which is the check that guards against laundering.
const envelope = signPayload(JSON.stringify(history), keyPath)
writeFileSync(out, envelopeJson(envelope))
console.log(`Signed ${app} history: ${history.releases.length} release(s), newest ${history.releases[0].version} → ${out}`)
for (const v of markVersions) {
  const m = history.unsafe.find((x) => x.version === v)
  console.log(`  marked unsafe: ${m.version}, fixed by ${m.fixed} (${m.ref})`)
}
