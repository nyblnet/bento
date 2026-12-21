#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Sign the bento/id sign-in host's release list: the list the extension's
// tripwire checks signin.id.bento.page against (scripts/lib/signin-served.mjs).
//
//   node scripts/sign-signin-served.mjs \
//     --out <site>/releases/id-signin/served.json \
//     (--held <published>/releases/id-signin/served.json | --first) \
//     [--withdraw <release time>]... [--key ~/.bento/release-key.json]
//     [--dev [--dir <a sign-in host source dir>] [--origin <origin>]]
//
// The release is server/signin as it is in this checkout. The list lives on
// the RELEASE CHANNEL (https://bento.page/releases/id-signin/served.json),
// never on the host it describes, and is signed with the same offline key and
// envelope as the app manifests and bento/home's list. Publish it BEFORE
// deploying the host: until the deploy, browsers see the previous release,
// which the list still holds; after a deploy with no list, every tripwire warns.
//
// --held is the list currently published, and must exist (starting over at
// serial 1 is a rollback every extension refuses); only the very first list
// passes --first. Its signature is VERIFIED before anything is built on it.
// --withdraw marks an older release (named by its `at`) as withdrawn.
// A release lists only https://signin.id.bento.page from server/signin;
// --dir and --origin are for rehearsals (--dev), which refuse the release key.
//
// Like every release signature, this runs ONLY on the maintainer's machine,
// on an explicit release go. Rigs use throwaway keys.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { defaultKeyPath, envelopeJson, releasePublicKey, signPayload, verifyEnvelope } from './sign-payload.mjs'
import { describeSignin, nextSignin, SIGNIN_DIR, SIGNIN_ORIGIN } from './lib/signin-served.mjs'

const args = process.argv.slice(2)
const opt = (name) => { const i = args.lastIndexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined }
const die = (m) => { console.error(`sign-signin-served: ${m}`); process.exit(2) }
const out = opt('out') ?? die('--out <file> is required')
const keyPath = opt('key') ?? defaultKeyPath()
const dev = args.includes('--dev')
const first = args.includes('--first')
const withdraw = args.flatMap((a, i) => (a === '--withdraw' ? [args[i + 1]] : []))
const named = (n) => (args.includes(`--${n}`) ? [opt(n)] : [])
if ([out, keyPath, ...named('held'), ...named('dir'), ...named('origin'), ...withdraw].some((v) => v == null || v.startsWith('--'))) die('an option is missing its value')
if (first === !!opt('held')) die('pass --held <the published list>, or --first for the very first list (exactly one of them)')
if (first && withdraw.length) die('--withdraw needs a held list')
if (!dev && (opt('dir') || opt('origin'))) die('--dir and --origin are for rehearsals (--dev): a release lists server/signin at https://signin.id.bento.page')

const keyFile = JSON.parse(readFileSync(keyPath, 'utf8'))
const rk = releasePublicKey()
const isRelease = ['kty', 'crv', 'x', 'y'].every((k) => keyFile.public?.[k] === rk[k])
if (!dev && !isRelease) die('--key is not the release key (a rehearsal passes --dev)')
if (dev && isRelease) die('--dev signs with a throwaway key, never the release key')

let held = null
const heldPath = opt('held')
if (heldPath) {
  if (!existsSync(heldPath)) die(`no list at ${heldPath}: a held list must exist (the very first list passes --first instead)`)
  held = verifyEnvelope(readFileSync(heldPath, 'utf8'), isRelease ? rk : keyFile.public) // throws on a bad signature
}

const release = await describeSignin({ dir: opt('dir') ?? SIGNIN_DIR, origin: opt('origin') ?? SIGNIN_ORIGIN })
let list
try { list = nextSignin(held, release, undefined, { withdraw }) } catch (e) { die(e.message) }
const envelope = signPayload(JSON.stringify(list), keyPath)
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, envelopeJson(envelope))
const [origin, site] = Object.entries(release.origins)[0]
console.log(`Signed the sign-in host release list #${list.serial}: ${list.releases.length} release(s), newest with ${Object.keys(site.files).length} served paths at ${origin} → ${out}`)
