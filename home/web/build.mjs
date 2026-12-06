#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Build bento/home in your browser (stage 1): two static sites.
//
//   node home/web/build.mjs --frame-origin https://<frame site> --history <file>... [options]
//
//   --out <dir>              default home/web/dist
//   --library-origin <url>   where the library is served (default https://home.bento.page)
//   --frame-origin <url>     where the frame page is served: a DIFFERENT SITE
//                            from the library. Required; there is no default,
//                            because the domain is the maintainer's to choose.
//   --release-base <url>     the signed release channel (default https://bento.page/releases/)
//   --history <file>         a signed release history to bundle (repeatable;
//                            one per app). REQUIRED: a release passes the
//                            published one of every published app
//                            (scripts/release.mjs --home-web does).
//   --dev                    a DEVELOPMENT build. Only with it may --history be
//                            left out (the frozen slides 1.2.10 history in
//                            home/fixtures/gate1 is bundled instead), --key be
//                            passed, or BENTO_HOME_WEB_MUTANT apply. Without
//                            it each of those REFUSES the build.
//   --key <jwk.json>         TEST SEAM, --dev only: verify with this public key
//                            instead of the release key. Rigs only.
//   --save-cap <bytes>       TEST SEAM, --dev only: the largest save the library
//                            takes from a document (default and ceiling: the
//                            largest file it opens). Rigs only, so the cap has a row.
//   --check                  run every check below and stop: nothing is written.
//   --identity               add the bento/id agent (src/identity.ts): the
//                            library then also talks to the directory and
//                            opens the sign-in host. A PRODUCTION identity
//                            build carries the kernel's pinned directory keys
//                            (kernel/src/directory-keys.ts) and nothing else,
//                            and only for the library at https://home.bento.page:
//                            without pinned keys it is refused ("no pinned
//                            directory keys"). A --dev build may instead pass
//   --directory-keys <json>  --dev only: the directory's public keys, {"<kid>":
//                            "<raw P-256 point, base64url>"}, pinned into the build.
//                            Refused in a production build, with or without
//                            --identity: a production key comes from the kernel.
//                            A --dev --identity build with --directory-keys also
//                            carries the identity PORT: documents in the frame
//                            ask bento/id (whoami, sign, resolve) through a
//                            frozen __bentoIdentity, after the library's own
//                            consent dialog. The frame site of such a build must
//                            be deployed BEFORE its library (the frame accepts a
//                            third port; an older frame refuses every open).
//                            Never in a production build (security ruling ID3, A12).
//   --directory-pq-keys <json>  --dev, with --directory-keys only: TEST post-quantum
//                            directory keys, {"<kid>": {alg, pub}} (the kernel's
//                            parsePqPins). A pin the kernel verifies makes the
//                            port's resolver REQUIRE the directory's seals. A
//                            production identity build pins the kernel's
//                            DIRECTORY_PQ_KEYS (none yet) and nothing else.
//   --live                   --dev only: the frame's connect-src gains exactly one
//                            relay origin (as wss: and https:, the second for its
//                            encrypted blobs), so a document can join its live
//                            session from the frame. The library's policy and
//                            both pages' bytes are unchanged. Off by default:
//                            whether a production build turns it on is the
//                            maintainer's. The frame then declares that relay to
//                            the kernel (window.__bentoHostNet, kernel/src/net.ts
//                            hostRelay; null in every other build). NOTE: no
//                            released shell connects from the frame yet: their
//                            kernels predate the declaration (sandboxed()).
//   --sync-origin <origin>   --live only: that relay (default wss://sync.bento.page,
//                            the shipped one). wss:// or ws:// and an origin only.
//
// Every bundled history must verify against the key the build carries, be for
// an app the library knows, and be the only one for its app; otherwise the
// build refuses (the library would refuse it at runtime anyway, and every file
// of that app with it).
//
// Output:
//   <out>/library/index.html + _headers   the library (home.bento.page), with
//       sw.js, manifest.webmanifest and icons (stage 3: offline.mjs)
//   <out>/frame/frame.html + _headers     the frame page, ONE static path
//   <out>/build.json                      the settings and sizes, for rigs
//
// Every script and style in both pages runs by hash. The _headers files are
// Cloudflare's format (one rule per exact path, no /* rule, so no header is
// ever appended to another: two CSP headers are two policies, both enforced).
// The frame's protection lives in its HEADER (a meta CSP cannot sandbox, and
// cannot set frame-ancestors), so whatever host serves it must send them.
//
// BENTO_HOME_WEB_MUTANT='{"file":"verify.ts","from":"…","to":"…"}' builds a
// mutant for the mutant rig: the build fails unless `from` occurs exactly once.
// An array of such edits is one mutant made of several.

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { libraryPolicyParts, writeOffline, SW_PATH } from './offline.mjs'
// bento/id's origins, written once: the agent (src/identity.ts) bundles the same module
import { DIRECTORY_ORIGIN, HOME_ORIGIN } from '../../scripts/lib/id-origins.mjs'
import { pinnedDirectoryKeys, pinnedDirectoryPqKeys, directoryKeysShape, DIRECTORY_KEYS_MODULE } from '../../scripts/lib/directory-keys-pin.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')

const args = process.argv.slice(2)
const opt = (name, dflt) => { const i = args.lastIndexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt }
const many = (name) => args.flatMap((a, i) => (a === `--${name}` ? [args[i + 1]] : []))
const die = (m) => { console.error(`home/web build: ${m}`); process.exit(2) }

const out = path.resolve(opt('out', path.join(here, 'dist')))
const origin = (u, what) => {
  let x
  try { x = new URL(u) } catch { die(`${what} is not a URL: ${u}`) }
  if (x.origin !== u.replace(/\/$/, '')) die(`${what} must be an origin (scheme, host, port), not ${u}`)
  return x.origin
}
const libraryOrigin = origin(opt('library-origin', HOME_ORIGIN), '--library-origin')
const frameArg = opt('frame-origin')
if (!frameArg) die('--frame-origin is required (the frame site is a separate domain; it is the maintainer\'s to choose)')
const frameOrigin = origin(frameArg, '--frame-origin')
const site = (o) => { const h = new URL(o).hostname; return /^[\d.]+$/.test(h) || h === 'localhost' ? h : h.split('.').slice(-2).join('.') }
if (site(frameOrigin) === site(libraryOrigin)) die(`the frame (${frameOrigin}) must be on a different site from the library (${libraryOrigin})`)
const releaseBase = (() => { const u = opt('release-base', 'https://bento.page/releases/'); try { new URL(u) } catch { die(`--release-base is not a URL: ${u}`) } return u.endsWith('/') ? u : u + '/' })()
const SIGNED_BASE = 'https://bento.page/releases/'
// A production build (no --dev) carries the release key and the published
// histories, and nothing else: each development seam below refuses it.
const dev = args.includes('--dev')
const devOnly = (what) => { if (!dev) die(`${what}: refused in a production build (a development build passes --dev)`) }
if (process.env.BENTO_HOME_WEB_MUTANT) devOnly('BENTO_HOME_WEB_MUTANT is set')
if (opt('key')) devOnly('--key replaces the release key')
const saveCap = opt('save-cap') === undefined ? 0 : Number(opt('save-cap'))
if (opt('save-cap') !== undefined) {
  devOnly('--save-cap lowers the largest save the library takes')
  if (!Number.isInteger(saveCap) || saveCap < 1) die('--save-cap needs a positive whole number of bytes')
}
const histories = many('history')
if (!histories.length) {
  devOnly('no --history: a production build bundles the published history of every published app')
  histories.push(path.join(root, 'home/fixtures/gate1/real/slides-1.2.10/history.json'))
  console.warn('home/web build: bundling the frozen slides 1.2.10 history (development only; a release passes --history)')
}
if (histories.some((h) => !h || h.startsWith('--'))) die('--history needs a file')
const historyTexts = histories.map((f) => fs.readFileSync(f, 'utf8'))
for (const [i, t] of historyTexts.entries()) {
  const e = JSON.parse(t)
  if (typeof e.payload !== 'string' || typeof e.sig !== 'string') die(`${histories[i]} is not a signed envelope`)
}
let key = null
const keyFile = opt('key')
if (keyFile) {
  key = JSON.parse(fs.readFileSync(keyFile, 'utf8'))
  console.warn('home/web build: TEST KEY build (--dev): not for release')
} else {
  // the release key, as home/webext/src/release.js (pinned to kernel's) exports it
  const src = fs.readFileSync(path.join(root, 'home/webext/src/release.js'), 'utf8')
  const m = /export const RELEASE_KEY = (\{[\s\S]*?\n\})/.exec(src)
  if (!m) die('could not read RELEASE_KEY from home/webext/src/release.js')
  key = Function(`return (${m[1]})`)()
}

// Each history must be one the library will take: the runtime's own check
// (signature against this build's key, well formed, an app it knows), and one
// per app.
{
  const { Histories } = await import('./src/verify.ts')
  const hs = new Histories(key, releaseBase, () => Promise.reject(new Error('offline')))
  const seen = new Set()
  for (const [i, t] of historyTexts.entries()) {
    const why = await hs.take(t)
    if (why) die(`${histories[i]}: the library would refuse this history (${why})`)
    const app = JSON.parse(JSON.parse(t).payload).app
    if (seen.has(app)) die(`${histories[i]}: a second history for ${app} (one per app)`)
    seen.add(app)
  }
}

// --- identity (bento/id) ------------------------------------------------------------
// A production identity build pins the KERNEL's directory keys and only those,
// for the library at its one origin. --directory-keys (a file) stays a
// development seam: refused in production, with or without --identity.
const identity = args.includes('--identity')
let directoryKeys = null
let directoryKeySource = null
if (opt('directory-keys')) devOnly('--directory-keys pins directory keys that are not the released ones')
if (identity && !dev && libraryOrigin !== HOME_ORIGIN) die(`--identity: a production identity build is for the library at ${HOME_ORIGIN} only, not ${libraryOrigin}`)
if (identity) {
  const f = opt('directory-keys')
  if (f) {
    directoryKeys = JSON.parse(fs.readFileSync(f, 'utf8'))
    if (!directoryKeysShape(directoryKeys)) die(`${f} is not {"<kid>": "<raw P-256 point, base64url>"}`)
    directoryKeySource = 'file'
    console.warn('home/web build: IDENTITY build with a --directory-keys file (--dev): development only')
  } else {
    let pinned
    try { pinned = await pinnedDirectoryKeys(root) } catch (e) { die(`--identity: ${e.message}`) }
    if (!pinned.keys) die(`--identity: no pinned directory keys (${pinned.none}). A production identity build carries only the kernel's pinned keys${dev ? '; a development build may pass --directory-keys <json>' : ''}`)
    directoryKeys = pinned.keys
    directoryKeySource = DIRECTORY_KEYS_MODULE
  }
} else if (opt('directory-keys')) die('--directory-keys needs --identity')
// the post-quantum pins: the kernel's in production, a TEST file only beside a --directory-keys file
let directoryPqKeys = {}
if (opt('directory-pq-keys')) {
  devOnly('--directory-pq-keys pins post-quantum keys that are not the released ones')
  if (directoryKeySource !== 'file') die('--directory-pq-keys needs --identity --directory-keys (test keys go together)')
  const f = opt('directory-pq-keys')
  const { parsePqPins } = await import(pathToFileURL(path.join(root, 'kernel/src/identityport.ts')).href)
  const pins = parsePqPins(JSON.parse(fs.readFileSync(f, 'utf8')))
  if (!pins) die(`${f} is not {"<kid>": {alg, pub}}`)
  directoryPqKeys = Object.fromEntries(Object.entries(pins).map(([k, v]) => [k, { alg: v.alg, pub: v.pub }]))
} else if (identity && directoryKeySource !== 'file') {
  // production: the kernel's pins (a --dev port build with test keys pins no production key, below)
  try { directoryPqKeys = await pinnedDirectoryPqKeys(root) } catch (e) { die(`--identity: ${e.message}`) }
}
// The identity PORT (security ruling ID3, A9 and A12): documents ask bento/id
// through a third port the frame turns into a frozen `__bentoIdentity`. Only in
// a --dev --identity build pinning a TEST key file, never in a production
// build, until the security floor (B5) exists. Eliminated at build time: a
// production build's library and frame carry none of its code.
const identityPort = identity && dev && directoryKeySource === 'file'
if (identityPort) {
  // a module that is there but unreadable is a broken kernel, never "no production keys": refuse
  let pinned
  try { pinned = await pinnedDirectoryKeys(root) } catch (e) { die(`--identity --dev: the production key module cannot be read, so the test keys cannot be checked against it (${e.message})`) }
  const prod = pinned.keys ? Object.entries(pinned.keys) : []
  for (const [kid, pub] of Object.entries(directoryKeys)) {
    if (prod.some(([k, p]) => k === kid || p === pub)) die(`--identity --dev: the identity port pins test keys only, and ${kid} is a production key (${DIRECTORY_KEYS_MODULE})`)
  }
  // and the post-quantum ones: a port build pins none of the kernel's either
  let prodPq
  try { prodPq = Object.entries(await pinnedDirectoryPqKeys(root)) } catch (e) { die(`--identity --dev: the production post-quantum keys cannot be read (${e.message})`) }
  for (const [kid, pin] of Object.entries(directoryPqKeys)) {
    if (prodPq.some(([k, p]) => k === kid || p.pub === pin.pub)) die(`--identity --dev: the identity port pins test keys only, and ${kid} is a production post-quantum key (${DIRECTORY_KEYS_MODULE})`)
  }
  console.warn('home/web build: IDENTITY PORT build (--dev, test directory keys): documents may ask bento/id; never a release')
  // the port's resolver bundles the ML-DSA verifier home/web/package.json pins (src/pqverify.ts): exactly that version
  const want = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8')).dependencies['@noble/post-quantum']
  const got = (() => { try { return JSON.parse(fs.readFileSync(path.join(here, 'node_modules/@noble/post-quantum/package.json'), 'utf8')).version } catch { return null } })()
  if (got !== want) die(`--identity: @noble/post-quantum ${want} is not installed in home/web (${got ?? 'none'}): npm ci --prefix home/web`)
}

// --- live sessions: --dev only until the maintainer rules on a production default ----
// A document names its relay in its own collab.room (kernel/src/sync/online.ts),
// so the frame's connect-src is what holds it to this one: a document naming any
// other host is refused by the browser. Nothing a document or the library posts
// reaches this setting, and the kernel's localStorage override is unreachable
// from the opaque frame.
// Lifting this refusal is what gives a production frame a relay (its connect-src
// AND its __bentoHostNet declaration follow `live`). Before it is lifted, either
// the release floor for live rooms ships or in-place handle writes are off for
// live opens (export only): see "In-place writes and a relay" in README.md.
const live = args.includes('--live')
if (live) devOnly('--live lets documents join their live session from the frame; a production default is the maintainer\'s ruling')
const syncOrigins = (() => {
  if (!live) { if (opt('sync-origin')) die('--sync-origin needs --live'); return null }
  const u = opt('sync-origin', 'wss://sync.bento.page')
  let x
  try { x = new URL(u) } catch { die(`--sync-origin is not a URL: ${u}`) }
  if (x.protocol !== 'wss:' && x.protocol !== 'ws:') die(`--sync-origin must be wss:// (or ws:// for a local relay), not ${u}`)
  if (x.username || x.password) die(`--sync-origin must not carry userinfo (user@), not ${u}`)
  // The host goes into a CSP source expression verbatim, and a WHATWG URL host
  // keeps '*', ';' and ',' (a wildcard source, or a new directive). Only a plain
  // lowercase DNS name or an IPv4 / bracketed IPv6 literal is a relay host.
  const dnsName = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/
  const ipv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/
  const ipv6 = /^\[[0-9a-f:.]+\]$/
  if (!(dnsName.test(x.hostname) || ipv4.test(x.hostname) || ipv6.test(x.hostname))) die(`--sync-origin host must be a plain DNS name or an IP literal (no '*', ';', ','), not ${u}`)
  if (`${x.protocol}//${x.host}`!== u.replace(/\/$/, '') || !x.hostname) die(`--sync-origin must be an origin (scheme, host, port), not ${u}`)
  const http = (x.protocol === 'wss:' ? 'https://' : 'http://') + x.host
  return { ws: `${x.protocol}//${x.host}`, http }
})()
if (live) console.warn(`home/web build: LIVE build (--dev): documents join their live session through ${syncOrigins.ws}`)

const esbuild = process.env.ESBUILD || path.join(root, 'slides/node_modules/.bin/esbuild')
if (!fs.existsSync(esbuild)) die(`esbuild not found at ${esbuild} (npm ci --prefix slides, or set ESBUILD)`)

// --check: every refusal above, and nothing written. release.mjs runs it on the
// histories already published before it signs anything.
if (args.includes('--check')) {
  console.log(`home/web build: check passed (${histories.length} histor${histories.length === 1 ? 'y' : 'ies'}${dev ? ', development' : ''})`)
  process.exit(0)
}

// --- bundle ---------------------------------------------------------------

const mutant = process.env.BENTO_HOME_WEB_MUTANT ? JSON.parse(process.env.BENTO_HOME_WEB_MUTANT) : null
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-home-web-'))
let srcDir = path.join(here, 'src')
if (mutant) {
  // a copy of src/ beside the real one, so relative imports still resolve
  const copy = path.join(here, `.mutant-src-${process.pid}`)
  fs.rmSync(copy, { recursive: true, force: true })
  fs.cpSync(srcDir, copy, { recursive: true })
  // one edit, or several (an array) that together break one rule
  for (const m of Array.isArray(mutant) ? mutant : [mutant]) {
    const f = path.join(copy, m.file)
    const text = fs.readFileSync(f, 'utf8')
    const n = text.split(m.from).length - 1
    if (n !== 1) { fs.rmSync(copy, { recursive: true, force: true }); die(`mutant: "${m.from}" occurs ${n} times in ${m.file} (exactly one required)`) }
    fs.writeFileSync(f, text.replace(m.from, () => m.to))
  }
  srcDir = copy
  process.on('exit', () => fs.rmSync(copy, { recursive: true, force: true }))
}

const defines = {
  __LIBRARY_ORIGIN__: libraryOrigin,
  __FRAME_URL__: `${frameOrigin}/frame.html`,
  __RELEASE_BASE__: releaseBase,
  __SIGNED_BASE__: SIGNED_BASE,
  __SAVE_CAP__: saveCap,
  __IDENTITY_PORT__: identityPort,
}
function bundle(entry, extra = {}) {
  const outfile = path.join(tmp, path.basename(entry) + '.js')
  const d = { ...defines, ...extra }
  const r = spawnSync(esbuild, [
    path.join(srcDir, entry), '--bundle', '--format=iife', '--minify', '--platform=browser', '--target=es2022',
    '--log-level=error', '--legal-comments=none', `--outfile=${outfile}`,
    ...Object.entries(d).map(([k, v]) => `--define:${k}=${typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v)}`),
  ], { encoding: 'utf8' })
  if (r.status !== 0) die(r.stderr || `esbuild failed on ${entry}`)
  let js = fs.readFileSync(outfile, 'utf8')
  // Inline, so the HTML tokenizer must end the element where we mean it to:
  // no literal close tag (PLATFORM hard-won detail 4), and no "<!--" or
  // "<script", which together put script data into its double-escaped state,
  // where the real close tag no longer ends it. gate 1's own scanner checks
  // the result below. These only ever occur in string and regex literals,
  // where \x3C means the same character.
  js = js.replace(/<\/(script)/gi, '<\\/$1').replace(/<(!--|script)/gi, '\\x3C$1')
  return js.trim()
}
const libJs = bundle(identityPort ? 'main-identity-port.ts' : identity ? 'main-identity.ts' : 'library.ts', { __RELEASE_KEY__: key, __HISTORIES__: historyTexts, ...(identity ? { __DIRECTORY_KEYS__: directoryKeys, __DIRECTORY_PQ_KEYS__: directoryPqKeys } : {}) })
// the frame declares its relay to the kernel (null unless --live, and --live is
// --dev only): the one switch a production relay would have to pass
const frameJs = bundle('frame.ts', { __HOST_RELAY__: live ? syncOrigins.ws : null })
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }))

// --- pages ------------------------------------------------------------------
const sha = (s) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`
let libHtml = fs.readFileSync(path.join(here, 'library.html'), 'utf8')
{
  // the identity line and its style, or nothing at all
  const frag = identity ? fs.readFileSync(path.join(here, 'identity.html'), 'utf8') : ''
  const css = /<style>([\s\S]*?)<\/style>/.exec(frag)?.[1] ?? ''
  libHtml = libHtml.replace('<!--IDENTITY-->\n', () => frag.replace(/<style>[\s\S]*?<\/style>\n?/, ''))
    .replace('</style>', () => css.replace(/^\n/, '') + '</style>')
}
const style = /<style>([\s\S]*?)<\/style>/.exec(libHtml)?.[1]
if (style === undefined) die('library.html has no <style>')

const libraryPolicy = [
  "default-src 'none'",
  `script-src ${sha(libJs)}`,
  `style-src ${sha(style)}`,
  'img-src data:',
  `connect-src ${releaseBase}${identity ? ' ' + DIRECTORY_ORIGIN : ''}`,
  `frame-src ${frameOrigin}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  libraryPolicyParts(libraryOrigin).worker,
  libraryPolicyParts(libraryOrigin).manifest,
  "require-trusted-types-for 'script'",
  libraryPolicyParts(libraryOrigin).trustedTypes,
].join('; ')
// replacer functions: a minified bundle is full of `$`
libHtml = libHtml
  .replace('<!--LIBRARY_CSP-->', () => `<meta http-equiv="Content-Security-Policy" content="${libraryPolicy}">`)
  .replace('<!--LIBRARY_SCRIPT-->', () => `<script>${libJs}</script>`)
const { scanBlocks, markupProblems, startTags } = await import('../../kernel/src/gate1.ts')
const oneScript = (html, js, what) => {
  const scripts = scanBlocks(html).filter((b) => b.tag === 'script')
  if (scripts.length !== 1 || scripts[0].text !== js) die(`${what}: the tokenizer does not see exactly the one script we wrote`)
  // our own page carries one meta CSP and (the library) one web-app manifest link on
  // purpose: it is the app's page, not a document. Anything else gate 1 objects to is refused.
  // The manifest is excused only when, of the <link> ELEMENTS gate 1's own walk meets
  // (never text in a comment or an attribute), the one that is not the data: icon is
  // exactly <link rel="manifest" href="/manifest.webmanifest">.
  const links = startTags(html).filter((t) => t.name === 'link' && !(t.attrs.get('rel') === 'icon' && /^data:/.test(t.attrs.get('href') ?? '')))
  let manifest = links.length === 1 && links[0].attrs.size === 2 && links[0].attrs.get('rel') === 'manifest' && links[0].attrs.get('href') === '/manifest.webmanifest' ? 1 : 0
  const p = markupProblems(html).filter((x) => {
    if (x === 'a <meta> refresh or CSP') return html.split('http-equiv="Content-Security-Policy"').length !== 2
    if (x === 'a <link> other than a data: icon' && manifest) { manifest--; return false }
    return true
  })
  if (p.length) die(`${what}: ${p[0]}`)
}
oneScript(libHtml, libJs, 'library page')

const frameHtml = fs.readFileSync(path.join(here, 'frame.html'), 'utf8').replace('<!--FRAME_SCRIPT-->', () => `<script>${frameJs}</script>`)
oneScript(frameHtml, frameJs, 'frame page')

// The frame's policy: the sandbox directive makes it opaque whoever embeds it
// or navigates to it; frame-ancestors names only the library; no workers; the
// one script is this page's own, and blob: for the verified blocks it writes.
// Document resources follow the served-path policy every host uses
// (kernel/src/gate1.ts hostPolicy), with connect-src narrowed to the release
// channel, plus, in a --live build, the one relay origin (wss: for the session,
// https: for its encrypted blobs; CSP3's https-to-wss matching is not relied on).
// Never the directory.
const framePolicy = [
  'sandbox allow-scripts allow-popups allow-modals',
  "default-src 'none'",
  `script-src ${sha(frameJs)} blob:`,
  "style-src 'unsafe-inline'",
  'img-src data: blob: https:',
  'media-src data: blob: https:',
  'font-src data: blob:',
  `connect-src ${releaseBase}${live ? ` ${syncOrigins.ws} ${syncOrigins.http}` : ''}`,
  'frame-src https:',
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "worker-src 'none'",
  "manifest-src 'none'",
  `frame-ancestors ${libraryOrigin}`,
].join('; ')

const headers = (rules) => rules.map(([p, hs]) => `${p}\n${Object.entries(hs).map(([k, v]) => `  ${k}: ${v}`).join('\n')}`).join('\n') + '\n'
// a meta CSP cannot carry frame-ancestors; the header (a direct visit to /404.html) adds it
const NOT_FOUND_POLICY = "default-src 'none'; base-uri 'none'; form-action 'none'"
const NOT_FOUND_HTML = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${NOT_FOUND_POLICY}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Not found · bento/home</title>
<h1>Not found</h1>
<p>There is no page at this address.</p>
<p><a href="/">Open bento/home</a></p>
`
const common = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-cache',
}
const libraryHeaders = {
  'Content-Security-Policy': `${libraryPolicy}; frame-ancestors 'none'`,
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Origin-Agent-Cluster': '?1',
  ...common,
}
const frameHeaders = { 'Content-Security-Policy': framePolicy, ...common }

fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(path.join(out, 'library'), { recursive: true })
fs.mkdirSync(path.join(out, 'frame'), { recursive: true })
fs.writeFileSync(path.join(out, 'library/index.html'), libHtml)
const offline = writeOffline({ here, libDir: path.join(out, 'library'), libJs, bundle, common })
// The library host answers every path it does not serve with this page and status 404
// (security ruling #956 D1): never index.html, so a link to any other path is not the
// library's code. Script-free, no handler, no shadow root, nothing loaded: the tripwire
// records such a page at an unlisted path quietly. Its header rule names /404.html only;
// a `/*` rule would be appended to every path's headers, the pinned `/` included.
const notFoundHeaders = { 'Content-Security-Policy': `${NOT_FOUND_POLICY}; frame-ancestors 'none'`, ...common }
fs.writeFileSync(path.join(out, 'library/404.html'), NOT_FOUND_HTML)
fs.writeFileSync(path.join(out, 'library/_headers'),
  '# bento/home library: every path it serves. Generated by home/web/build.mjs.\n' +
  '# Unknown paths: serve 404.html with status 404 (never index.html).\n' +
  headers([['/', libraryHeaders], ['/index.html', libraryHeaders], ...offline.rules, ['/404.html', notFoundHeaders]]))
fs.writeFileSync(path.join(out, 'frame/frame.html'), frameHtml)
fs.writeFileSync(path.join(out, 'frame/_headers'),
  '# bento/home frame site: ONE static path. Generated by home/web/build.mjs.\n' +
  '# Serve nothing else on this site, and never a service worker. /frame is listed\n' +
  '# too: a host that serves frame.html without its extension must still send these.\n' +
  headers([['/frame.html', frameHeaders], ['/frame', frameHeaders]]))

const historyBytes = historyTexts.reduce((n, t) => n + Buffer.byteLength(JSON.stringify(t)), 0)
const info = {
  libraryOrigin, frameOrigin, releaseBase, dev, testKey: !!keyFile, saveCap, mutant: mutant ? [].concat(mutant).map((m) => m.from).join(' + ') : null, identity, identityPort,
  // where the pinned directory keys came from (the kernel's module, or a --dev file) and their kids
  ...(identity ? { directoryKeySource, directoryKids: Object.keys(directoryKeys), directoryPqKids: Object.keys(directoryPqKeys) } : {}),
  live, syncOrigin: live ? syncOrigins.ws : null,
  histories: histories.map((h) => path.relative(root, h)),
  bytes: {
    library: Buffer.byteLength(libHtml),
    libraryWithoutHistories: Buffer.byteLength(libHtml) - historyBytes,
    frame: Buffer.byteLength(frameHtml),
    sw: offline.info.swBytes,
  },
  libraryPolicy, framePolicy,
  offline: { build: offline.info.build, cache: offline.info.cache, precache: offline.info.precache },
  // the tripwire's release list (scripts/lib/home-web-served.mjs) lists these as the release's
  // workers: a registered worker no release lists is a mismatch on every visit
  serviceWorkers: [SW_PATH],
}
fs.writeFileSync(path.join(out, 'build.json'), JSON.stringify(info, null, 2) + '\n')
console.log(`home/web: ${path.relative(process.cwd(), out) || '.'} (library ${Math.round(info.bytes.libraryWithoutHistories / 1024)}KB + ${Math.round(historyBytes / 1024)}KB histories, frame ${Math.round(info.bytes.frame / 1024)}KB, worker ${Math.round(info.bytes.sw / 1024)}KB)`)
console.log(`home/web: build ${info.offline.build} (the id a withdrawal in releases/home/status.json names)`)
