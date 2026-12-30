#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Cut a release for ONE app: build its shell, sign its manifest, and assemble
// the complete static site for bento.page into ./site/.
//
//   node scripts/release.mjs [--app slides|spaces|dash] [--no-build] [--key path] [--out dir]
//                            [--mark-unsafe <version> --ref <advisory id>]...
//                            [--home-web --frame-origin <url> [--home-web-out dir] [--home-web-dev] [--home-web-first] [--home-web-identity] [--home-web-live]]
//
// ONE RELEASE BUILDS ONE APP, and `site/` is mirrored authoritatively — so the
// site is SEEDED from the published tree first and this build overwrites only
// what it produces. That is what keeps a spaces release from deleting slides'
// signed shell, manifest and 22 language packs, which shipped files fetch by
// frozen URL and could never recover. Without a published tree to restore
// from, a release REFUSES (--allow-missing-published for the very first one).
//
// Output (publish ./site/ to GitHub Pages — see docs/RELEASING.md):
//   site/
//     CNAME                                  bento.page
//     index.html                             placeholder landing page
//     <app>/index.html                       live demo (the shell itself)
//     <app>/agents.md                        that app's AI-agent guide
//     releases/<app>/Bento_<App>.bento.html  the download
//     releases/<app>/manifest.json           signed update manifest
//     releases/slides/packs/*.pack.json      language packs (slides only today)
//     releases/slides/packs.json             signed pack index (pins each
//                                            pack's sha256)
//   …plus the shared site — landing, gallery, agent guide, skills, /help, /q,
//   404, guestbook — which is slides-derived and rebuilt only by a slides
//   release; every other app leaves the published copies untouched.
//
// The bytes that get SIGNED are the bytes that get SERVED — everything is
// staged from one local build, so the manifest sha256 always matches the
// shell at releases/. (This is why releases are cut locally, not in CI:
// the signing key never leaves this machine, and there is no risk of a CI
// rebuild producing different bytes than what was signed.)

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spliceDoc } from './guestbook-deck.mjs'
import { gateShell } from './shell-gate.mjs'
import { APPS, RELEASE_MARKER, tagFor } from './apps.mjs'
import { homeWebOptions, homeWebKey, prepareHomeWebOut, publishedHistories, homeWebBuildArgs, servedListCheck, servedListArgs, identityCheck } from './home-web-release.mjs'
import { releasePublicKey, verifyEnvelope } from './sign-payload.mjs'
import { liveHistoryProblem, unknownArg } from './lib/release-history.mjs'
import { siteHeld } from './build-site.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}

// A flag nobody reads must never pass for a successful release (a mark
// misspelt, or written --mark-unsafe=1.2.3, would silently not be signed).
const stray = unknownArg(args, {
  values: ['app', 'key', 'out', 'frame-origin', 'home-web-out', 'mark-unsafe', 'ref', 'site-state'],
  flags: ['no-build', 'print-notes', 'allow-missing-published', 'home-web', 'home-web-dev', 'home-web-first', 'home-web-identity', 'home-web-live'],
})
if (stray) {
  console.error(`✗ ${stray}; nothing was built or signed`)
  process.exit(1)
}

// A rehearsal may look at the other state of the site (scripts/test-release-channel.mjs); a release may not.
const siteState = args.includes('--site-state') ? args[args.indexOf('--site-state') + 1] : null
if (siteState && !args.includes('--out')) { console.error('✗ --site-state is for a rehearsal (--out): a release takes "site" from site-src/suite.json'); process.exit(1) }

// The security floor: earlier releases THIS release fixes, signed into the
// history as unsafe marks (scripts/sign-history.mjs). Checked here, before
// anything is built, and again by the signer against the hosts' grammar.
const markArgs = args.flatMap((a, i) => (a === '--mark-unsafe' || a === '--ref' ? [a, args[i + 1]] : []))
if (markArgs.some((v, i) => i % 2 === 1 && (!v || v.startsWith('--')))) {
  console.error('✗ --mark-unsafe and --ref each take a value')
  process.exit(1)
}
if (markArgs.includes('--mark-unsafe') !== markArgs.includes('--ref')) {
  console.error('✗ --mark-unsafe needs --ref <advisory id> (and --ref needs --mark-unsafe)')
  process.exit(1)
}

const appKey = opt('app', 'slides')
const app = APPS[appKey]
if (!app) {
  console.error(`✗ unknown --app "${appKey}". Known: ${Object.keys(APPS).join(', ')}`)
  process.exit(1)
}

const version = JSON.parse(readFileSync(join(root, `${app.dir}/package.json`), 'utf8')).version

// bento.page/import refuses to build on a slides shell older than
// convert/src/deliver.ts MIN_SHELL_VERSION. A slides release below that floor
// would ship a page that refuses the very release it shipped with, so it is
// stopped here, before anything is built or signed.
if (app.ownsSiteContent) {
  const floor = /export const MIN_SHELL_VERSION = '([\d.]+)'/.exec(
    readFileSync(join(root, 'convert/src/deliver.ts'), 'utf8'))?.[1]
  if (!floor) { console.error('✗ convert/src/deliver.ts has no MIN_SHELL_VERSION'); process.exit(1) }
  if (cmpVer(version, floor) < 0) {
    console.error(`✗ ${app.appId} v${version} is below MIN_SHELL_VERSION ${floor} (convert/src/deliver.ts): bento.page/import would refuse this release`)
    process.exit(1)
  }
}
const shellSrc = join(root, `${app.dir}/dist-single/${app.shell}`)
// Where the site is assembled. `site/` for a real release — publish-site.mjs
// mirrors exactly that path — and `--out` for a rehearsal, so
// scripts/test-release-channel.mjs can drive the REAL pipeline with a
// throwaway key without wiping whatever a maintainer has staged. (The whole
// point of the rig is that it exercises this script rather than a second copy
// of its steps, and the first thing this script does is rmSync the tree.)
const site = opt('out', join(root, 'site'))

/** The live tree, resolved exactly as publish-site.mjs resolves it. */
const published = process.env.BENTO_SITE_DIR
  ? resolve(process.env.BENTO_SITE_DIR)
  : resolve(root, '..', 'bento-site')

// bento/home in the browser (home/web), OPT-IN: --home-web builds it from the
// histories this release leaves in the site, for every published app, into a
// directory OUTSIDE the site (nothing deploys it). It needs the maintainer's
// --frame-origin, which has no default (scripts/home-web-release.mjs).
//
// Order matters. The option refusals come first. Then the output is checked
// (never inside or around the site or the published tree; only the site
// folder itself may be created by then) and emptied, so an earlier development
// or test-key build never survives a later refusal; then the key and esbuild
// are checked; the published histories are checked once the site
// is seeded. All of that is before anything is signed. The one check on an
// input left for after signing is the history this release signs, which
// verifies whenever the signing key is the release key (checked here).
let homeWeb = null
let homeWebKeyFile = null
try {
  homeWeb = homeWebOptions({ args, opt, site })
  if (homeWeb) {
    prepareHomeWebOut({ site, out: homeWeb.out, published })
    homeWeb.devKey = homeWebKey({ keyPath: opt('key', null), releaseKey: releasePublicKey, dev: homeWeb.dev })
    const esbuild = process.env.ESBUILD || join(root, 'slides/node_modules/.bin/esbuild')
    if (!existsSync(esbuild)) throw new Error(`home/web needs esbuild, not found at ${esbuild} (npm ci --prefix slides, or set ESBUILD)`)
    // --home-web-identity: the kernel's pinned directory keys, or nothing is signed
    await identityCheck({ root, opts: homeWeb })
  }
} catch (e) {
  console.error(`✗ ${e.message}`)
  process.exit(1)
}
if (homeWeb?.devKey) {
  homeWebKeyFile = join(mkdtempSync(join(tmpdir(), 'bento-home-web-key-')), 'test-key.json')
  writeFileSync(homeWebKeyFile, JSON.stringify(homeWeb.devKey))
}

// `--print-notes` shows exactly what this release would sign into the manifest,
// then exits. Nothing is built, staged, wiped or signed.
//
// The notes are the one released artifact with no way back: they are inside the
// signed envelope, every shipped file fetches it at launch, and re-signing the
// same version is refused by the monotonicity check. Reading them once, before
// the key is touched, costs a second. (The function declarations below hoist.)
if (args.includes('--print-notes')) {
  const sections = changelogSections()
  console.log(`${app.appId} v${version} — from ${changelogPath()}\n`)
  console.log(releaseNotesString(sections) ?? '(no notes — the changelog has no section for this version)')
  process.exit(0)
}

// RELEASE CHECK GATE. Pull requests merge on the quick check (scripts/check.mjs
// --affected), which runs only what each diff reaches, fast tier. A release
// ships files nobody can recall, so it waits for the release check, run here on
// this machine: every step, in every tier, that the diff since this app's
// previous release tag reaches (node scripts/sweep.mjs --release <app>), or a
// whole full-tier run of the commit. The commit being released must have a
// green one, and the tree must BE that commit (a tracked change since would
// release something nothing checked). The conformance gate below runs on
// every release regardless. A rehearsal (--out, scripts/test-release-channel.mjs)
// signs with a throwaway key and publishes nothing, so it is not held.
if (!args.includes('--out')) {
  const head = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const dirty = execFileSync('git', ['-C', root, 'status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim()
  if (dirty) {
    console.error(`✗ tracked files differ from HEAD (${head.slice(0, 9)}):\n${dirty}\n  The release check checked a commit; release that commit, from a clean checkout of its tag.`)
    process.exit(1)
  }
  const { isGreen, readResult, summaryLine, SWEEPS } = await import('./sweep.mjs')
  const scoped = readResult(head, SWEEPS, `release-${appKey}`)
  if (!isGreen(head, SWEEPS, appKey)) {
    console.error(`✗ ${head.slice(0, 9)} has no green release check for ${appKey} (${summaryLine(scoped ?? readResult(head)).replace(/^sweep: /, '')}).\n` +
      `  Run it first, on this machine:  node scripts/sweep.mjs --release ${appKey} ${head}\n` +
      '  A release waits for it because a shipped file cannot be recalled.')
    process.exit(1)
  }
  console.log(`• ${summaryLine(scoped?.ok ? scoped : readResult(head))}`)
}

if (!args.includes('--no-build')) {
  console.log(`Building ${app.appId} v${version}…`)
  execFileSync('npm', ['run', 'build:single'], { cwd: join(root, app.dir), stdio: 'inherit' })
}

rmSync(site, { recursive: true, force: true })
mkdirSync(site, { recursive: true })

// ---- seed from what is ALREADY PUBLISHED -----------------------------------
//
// `site/` is mirrored authoritatively with `rsync --delete`, so anything this
// build does not stage is DELETED from bento.page. One release builds one app;
// every other app's signed shell, manifest and packs are therefore missing —
// and shipped files fetch those by frozen URL, so removing them takes their
// update and pack channels offline permanently, with no client-side repair.
//
// Measured before this existed: a spaces-shaped `site/` removed 47 live files
// with every gate green (docs/DECISIONS.md, 2026-08-02).
//
// So a release STARTS from the live tree and overwrites what it built. That
// makes "restore every untouched app byte-identically" the default rather than
// a step someone has to remember, and it composes with the publish-time
// deletion gate: this fills the gap, that one refuses if a gap remains.
if (existsSync(published)) {
  cpSync(published, site, { recursive: true, filter: (src) => !src.split('/').includes('.git') })
  const seeded = execFileSync('find', [site, '-type', 'f'], { encoding: 'utf8' }).trim().split('\n').length
  console.log(`• seeded site/ from the published tree (${seeded} files) — this build overwrites what it produces`)
} else if (args.includes('--allow-missing-published')) {
  console.log(`⚠ no published tree at ${published} — building a site with ONLY this app's artifacts`)
} else {
  // Fail CLOSED. Continuing would stage a partial site whose publish deletes
  // every other app; the deletion gate would catch it, but failing here says
  // what to do about it.
  console.error(
    `✗ no published tree at ${published}, so this release cannot restore the apps it is not building.\n` +
    `  Publishing a partial site/ deletes every other app's signed shell, manifest and packs\n` +
    `  from bento.page, and shipped files fetch those by frozen URL.\n\n` +
    `  Clone it beside this repo, or set BENTO_SITE_DIR.\n` +
    `  First release ever, with nothing published yet: --allow-missing-published.`,
  )
  process.exit(1)
}

// LIVE HISTORY GATE. The history this release extends comes from the published
// tree. A clone that lags the live site would sign a history without the later
// releases and marks, so it must hold everything the live one does, checked
// before anything is signed. A rehearsal (--out) publishes nothing and is not held.
if (!args.includes('--out')) {
  const heldFile = join(site, `releases/${app.dir}/history.json`)
  const problem = await liveHistoryProblem({
    app: app.appId,
    heldText: existsSync(heldFile) ? readFileSync(heldFile, 'utf8') : null,
    fetchLive: async () => {
      const r = await fetch(`https://bento.page/releases/${app.dir}/history.json?t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
      return { status: r.status, text: await r.text() }
    },
    verify: (text) => verifyEnvelope(text, releasePublicKey()),
  })
  if (problem) {
    console.error(`✗ ${problem}; nothing has been signed`)
    process.exit(1)
  }
}

mkdirSync(join(site, `releases/${app.dir}`), { recursive: true })
mkdirSync(join(site, app.dir), { recursive: true })

cpSync(shellSrc, join(site, `releases/${app.dir}/${app.shell}`))
// The live demo IS the shell — opening it boots the editor with the starter doc.
cpSync(shellSrc, join(site, `${app.dir}/index.html`))

// The agent guide, at the URL the guides themselves advertise:
// `bento.page/<app>/agents.md`. Stamped with this shell's version so the guide
// declares which feature set it matches (an agent can compare it against a
// document written by a newer shell).
//
// Slides ALSO publishes to the site root — see the ownsSiteContent block below.
// `/agents.md` is referenced by the README and by the harness SKILL.md, which
// people upload to claude.ai as a zip, so it is effectively frozen; this is the
// same compat shape as skills/bento-deck. Both copies come from one source.
if (app.agents && existsSync(join(root, app.agents))) {
  writeFileSync(
    join(site, `${app.dir}/agents.md`),
    readFileSync(join(root, app.agents), 'utf8').replace(/__APP_VERSION__/g, version),
  )
}

// bento/home in the browser: every published app's history, as seeded, must be
// one the home/web build will take (published apps each have one, each
// verifies against the key the build carries), checked BEFORE signing. The app
// being released may have none yet; its new history is checked by the build.
if (homeWeb) {
  let seeded
  try { seeded = publishedHistories(site, APPS, appKey) } catch (e) { console.error(`✗ home/web: ${e.message}`); process.exit(1) }
  if (seeded.length) {
    try {
      execFileSync('node', homeWebBuildArgs({ root, opts: homeWeb, histories: seeded, devKeyFile: homeWebKeyFile, check: true }), { stdio: 'inherit' })
    } catch {
      console.error('✗ home/web: a published history would be refused (above); nothing has been signed')
      process.exit(1)
    }
  }
  // the tripwire's release list: the published one to build on (or --home-web-first), before signing
  try { servedListCheck({ site, opts: homeWeb, releaseKey: releasePublicKey }) } catch (e) { console.error(`✗ home/web: ${e.message}; nothing has been signed`); process.exit(1) }
}

// CONFORMANCE GATE — old updaters are frozen code; every release must
// satisfy the splice contract they rely on. The gate itself lives in
// scripts/shell-gate.mjs (shared with CI, which runs it on every PR build).
gateShell(join(site, `releases/${app.dir}/${app.shell}`))

// PINS GATE (K4, security §18 / §36). Derive the release's pins from its OWN
// bytes, a real file it saved, and boot it under them while driving its UI.
// Any mismatch, any executable inline script in a saved file other than the
// pinned loader and remover, or any refusal beyond the loader's two designed
// fallbacks exits non-zero, and nothing below is signed. It needs Playwright
// and Chromium (PLAYWRIGHT_MODULE, CHROME_PATH). Without them the pins can't be
// checked, so the release stops there too: there's no unchecked path.
const pinsDir = mkdtempSync(join(tmpdir(), 'bento-pins-'))
const pinsPath = join(pinsDir, 'pins.json')
const stagedShell = join(site, `releases/${app.dir}/${app.shell}`)
console.log('• deriving and checking the release pins (derive-pins.mjs)…')
execFileSync('node', [join(root, 'scripts/derive-pins.mjs'), stagedShell, '--out', pinsPath], { stdio: 'inherit' })

const key = opt('key', null)

/**
 * Release notes for the manifest, lifted from this version's CHANGELOG entry.
 *
 * The About dialog renders `release.notes` INLINE when an update is found, so
 * this is what people read while deciding whether to rewrite their file. It
 * used to be empty, which left a bare version number and a link off to GitHub
 * — a context switch, mid-decision, to a developer-facing page, and useless to
 * a deck opened offline from disk.
 *
 * Because it rides in the signed envelope, the notes are as tamper-proof as
 * the shell itself.
 *
 * Kept SHORT on purpose: every shipped file fetches this manifest at launch,
 * so the whole changelog section would be a needless payload. Bold lead-ins
 * only — the headline of each entry — with the full text a link away.
 */
/**
 * Where THIS app's release notes come from.
 *
 * The root CHANGELOG.md is slides' — it says so in its own first line — and its
 * versions are 1.0.x, so a second app releasing 0.1.0 matched nothing and
 * shipped a manifest with no notes at all. Worse, once two apps' version
 * numbers overlap, the fallback stops being empty and starts being WRONG: an
 * app would describe another product's changes to its own users, inside a
 * signed envelope that cannot be re-signed for the same version.
 *
 * So: the registry states it, the `<dir>/CHANGELOG.md` convention covers an app
 * that has not, and the root is the last resort. ONE resolver, used by both the
 * signing path and `--print-notes`, so what a release reports and what it reads
 * cannot drift. `scripts/test-release-apps.mjs` asserts every app resolves to
 * its own file, which is what keeps the last resort unreachable.
 */
function changelogPath() {
  if (app.changelog) return app.changelog
  const byConvention = `${app.dir}/CHANGELOG.md`
  return existsSync(join(root, byConvention)) ? byConvention : 'CHANGELOG.md'
}

function changelogSections() {
  // Every released section, newest first: [{ version, heads }]
  const cl = readFileSync(join(root, changelogPath()), 'utf8')
  const out = []
  const re = /^## \[(\d+\.\d+\.\d+)\][^\n]*$/gm
  const marks = [...cl.matchAll(re)]
  marks.forEach((m, i) => {
    const body = cl.slice(m.index + m[0].length, i + 1 < marks.length ? marks[i + 1].index : undefined)
    const heads = [...body.matchAll(/^- \*\*(.+?)\*\*/gms)].map((h) => h[1].replace(/\s+/g, ' ').trim())
    if (heads.length) out.push({ version: m[1], heads })
  })
  return out
}

// A declaration, not a const arrow: `--print-notes` runs before this point in
// the file and relies on hoisting to reach it (a const would be in the TDZ).
function cmpVer(a, b) {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i]
  return 0
}

/**
 * Release notes for the manifest, in two forms — because shipped files are
 * FROZEN CODE and can only read what they were written to read.
 *
 * `notes` (string) is what every existing file reads: `notes?: string`,
 * rendered with textContent. It cannot be made reader-aware after the fact, so
 * it SPANS the last few releases rather than only this one. Releases land days
 * apart; someone on 1.0.11 who updates to 1.0.13 would otherwise never see
 * what 1.0.12 contained, because the manifest only ever described the newest
 * version. A reader who is merely one version behind sees a little they have
 * seen before — the cheaper of the two errors.
 *
 * `notesFrom` (object, version → lead-ins) is for clients new enough to filter
 * it against their own APP_VERSION and show exactly the versions they skipped.
 * Purely additive: an older file ignores the field entirely.
 */
function releaseNotesString(sections) {
  const SPAN = 3   // this release plus the two before it
  const recent = sections.filter((s) => cmpVer(s.version, version) <= 0).slice(0, SPAN)
  if (!recent.length) return null
  const lines = []
  let total = 0
  const MAX = 6
  for (const sec of recent) {
    for (const h of sec.heads) {
      if (total >= MAX) break
      lines.push(`• ${h}${sec.version === version ? '' : `  (${sec.version})`}`)
      total++
    }
    if (total >= MAX) break
  }
  const all = recent.reduce((n, s) => n + s.heads.length, 0)
  if (all > total) lines.push(`…and ${all - total} more`)
  return lines.join('\n')
}

function releaseNotesByVersion(sections) {
  const SPAN = 6
  const out = {}
  for (const sec of sections.filter((s) => cmpVer(s.version, version) <= 0).slice(0, SPAN)) {
    out[sec.version] = sec.heads.slice(0, 8)
  }
  return Object.keys(out).length ? out : null
}

let sections = []
try { sections = changelogSections() } catch { /* notes are a nicety; never fail a release over them */ }
const notes = sections.length ? releaseNotesString(sections) : null
const notesFrom = sections.length ? releaseNotesByVersion(sections) : null
if (notes) console.log(`  notes   ${notes.split('\n').length} line(s), spanning ${Object.keys(notesFrom ?? {}).slice(0, 3).join(', ')}`)
else console.log('  notes   none — no CHANGELOG entry for this version')
const signArgs = [
  join(root, 'scripts/sign-release.mjs'),
  join(site, `releases/${app.dir}/${app.shell}`),
  '--app', app.appId,
  '--version', version,
  '--url', `https://bento.page/releases/${app.dir}/${app.shell}`,
  '--out', join(site, `releases/${app.dir}/manifest.json`),
]
if (notes) signArgs.push('--notes', notes)
if (notesFrom) signArgs.push('--notes-from', JSON.stringify(notesFrom))
signArgs.push('--pins', pinsPath)
if (key) signArgs.push('--key', key)
execFileSync('node', signArgs, { stdio: 'inherit' })

// THE RELEASE HISTORY (K4): the published history plus this release, signed
// with the same key. The held history came in with the seed from the live
// tree, and sign-history verifies its signature before building on it. The
// FIRST history is seeded by backfilling every earlier signed release from the
// live repository's git history, each shell checked against its own manifest.
{
  const historyPath = join(site, `releases/${app.dir}/history.json`)
  const historyArgs = [join(root, 'scripts/sign-history.mjs'), '--app', app.appId, '--version', version,
    '--shell', stagedShell, '--pins', pinsPath, '--out', historyPath]
  if (existsSync(historyPath)) historyArgs.push('--held', historyPath)
  else if (existsSync(join(published, '.git'))) {
    const seed = join(pinsDir, 'seed.json')
    console.log('• first release history: backfilling every earlier signed release (backfill-history.mjs)…')
    execFileSync('node', [join(root, 'scripts/backfill-history.mjs'), '--site', published, '--dir', app.dir, '--app', app.appId, '--out', seed], { stdio: 'inherit' })
    historyArgs.push('--seed', seed)
  } else {
    console.log('⚠ no published history and no live repository to backfill from: the history starts at this release')
  }
  if (key) historyArgs.push('--key', key)
  historyArgs.push(...markArgs)
  execFileSync('node', historyArgs, { stdio: 'inherit' })
}

// Language packs, for the apps that have a signed channel. build-i18n.mjs and
// sign-packs.mjs are slides-hardcoded end to end (docs/i18n-packs.md), so an
// app without a catalog stages none rather than staging UNSIGNED ones —
// publish-site.mjs refuses those outright, and it is right to.
if (app.packs) {
  // Language packs: every non-core language, emitted from its catalog, staged
  // beside the shell and listed in packs.json — a SIGNED index (same envelope,
  // same offline key as the manifest) that pins each pack's sha256. The index is
  // what "Add language…" reads; nothing is trusted without it.
  // Both steps are no-ops until a pack catalog exists (docs/i18n-packs.md).
  const packsOut = join(site, 'releases/slides/packs')
  // Seeding restored the PREVIOUS release's packs, and this build is about to
  // write its own beside them — leaving two files claiming the same language,
  // which sign-packs refuses outright ("two packs claim \"ar\""). Their whole
  // job is to be superseded, so clear this app's older ones first. Nothing
  // else in the seeded tree is touched: the point of seeding is to preserve
  // what THIS release does not build, and a stale pack of our own is not that.
  if (existsSync(packsOut)) {
    let dropped = 0
    for (const f of readdirSync(packsOut)) {
      const m = /^bento-slides-(\d+\.\d+\.\d+)-.+\.pack\.json$/.exec(f)
      if (m && m[1] !== version) { rmSync(join(packsOut, f)); dropped++ }
    }
    if (dropped) console.log(`• cleared ${dropped} superseded language pack(s) from the seeded tree`)
  }
  execFileSync('node', [join(root, 'scripts/build-i18n.mjs'), '--packs', packsOut], { stdio: 'inherit' })
  const packArgs = [
    join(root, 'scripts/sign-packs.mjs'), packsOut,
    '--out', join(site, 'releases/slides/packs.json'),
    '--version', version,
  ]
  if (key) packArgs.push('--key', key)
  execFileSync('node', packArgs, { stdio: 'inherit' })
} else {
  console.log(`packs: ${app.appId} has no signed pack channel yet — skipped`)
}

writeFileSync(join(site, 'CNAME'), 'bento.page\n')
// The site is fully pre-built static — disable Jekyll so every file is served
// verbatim. Without this, GitHub Pages' Jekyll processes .md files that carry
// YAML front matter (e.g. skills/*/SKILL.md) into .html, 404-ing the .md URL.
writeFileSync(join(site, '.nojekyll'), '')

// ---- the bento.page site itself -------------------------------------------
// Landing, gallery, agent guide, skills, /help, /q, 404 and the guestbook are
// all SLIDES-derived today — the gallery decks and the 404 deck literally
// embed the slides shell. A spaces release must not regenerate them from a
// shell it did not build, so it leaves the seeded copies in place untouched.
// When spaces gets its own landing slot, it gets its own entry here.
// The pages of the suite are the exception: the landing page, one page per app
// and what they share. They embed no shell. They say which apps are out and how
// large each app's file is, read from site-src/suite.json and from the releases/
// this tree now holds, so every app's release builds them again.
// (--slides: the help and the guestbook speak about slides as this release has it)
// Every page offers the file of slides, so a tree that holds no release of slides
// gets no pages: only a rehearsal without the published tree is like that, and
// publish-site.mjs refuses to delete the pages that are out there.
// Until "site" in site-src/suite.json says "out", build-site.mjs writes nothing here
// and the seeded pages stay.
if (existsSync(join(site, `releases/${APPS.slides.dir}/${APPS.slides.shell}`))) {
  execFileSync('node', [join(root, 'scripts/build-site.mjs'), ...(app.ownsSiteContent ? ['--slides'] : []), ...(siteState ? ['--site-state', siteState] : []), site], { stdio: 'inherit' })
} else console.log('pages: not built, this tree holds no release of slides')

if (app.ownsSiteContent) {
  // The gallery — four template decks spliced from the same staged shell
  // (each carries template:true; opening one mints a fresh, independent deck).
  execFileSync('node', [join(root, 'scripts/build-example-decks.mjs'), join(site, 'gallery')], { stdio: 'inherit' })

  // The agent guide at the SITE ROOT — the compat URL. The per-app copy at
  // /slides/agents.md is written above, from the same source; this one exists
  // because the README and the harness SKILL.md point at /agents.md, and that
  // SKILL.md ships inside a zip people upload to claude.ai.
  cpSync(join(site, `${app.dir}/agents.md`), join(site, 'agents.md'))
  // The harness skill (canonical home: the Claude Code plugin at
  // plugins/bento-slides). Published three ways: the raw SKILL.md (curl
  // one-liner), a claude.ai-uploadable zip (must contain bento-slides/SKILL.md,
  // folder-inside-zip), and a compat copy at the old bento-deck URL.
  const skillSrc = join(root, 'plugins/bento-slides/skills/bento-slides/SKILL.md')
  mkdirSync(join(site, 'skills/bento-slides'), { recursive: true })
  cpSync(skillSrc, join(site, 'skills/bento-slides/SKILL.md'))
  mkdirSync(join(site, 'skills/bento-deck'), { recursive: true })
  cpSync(skillSrc, join(site, 'skills/bento-deck/SKILL.md'))
  execFileSync('zip', ['-q', '-X', '-o', 'bento-slides.zip', 'bento-slides/SKILL.md'], { cwd: join(site, 'skills') })

  // /tools/bento-edit.mjs: the supported way to edit a shared deck's file
  // outside Bento (docs/agents.md, File harness). scripts/bento-edit.ts and
  // the engine it uses, bundled into one dependency-free file for Node, so an
  // agent without this repo can fetch and run it.
  const toolEsbuild = process.env.ESBUILD || join(root, 'slides/node_modules/.bin/esbuild')
  if (!existsSync(toolEsbuild)) { console.error(`✗ bento-edit needs esbuild, not found at ${toolEsbuild} (npm ci --prefix slides, or set ESBUILD)`); process.exit(1) }
  mkdirSync(join(site, 'tools'), { recursive: true })
  execFileSync(toolEsbuild, [join(root, 'scripts/bento-edit.ts'), '--bundle', '--platform=node', '--format=esm', '--log-level=warning',
    `--banner:js=// bento-edit ${tagFor(app, version)}: edit a saved bento/slides file outside Bento (MIT; source: scripts/bento-edit.ts)`,
    `--outfile=${join(site, 'tools/bento-edit.mjs')}`], { stdio: 'inherit' })

  // MIT license — travels to the public site repo so the published tree carries it.
  cpSync(join(root, 'LICENSE'), join(site, 'LICENSE'))

  // /schema/slides.json (+ the version-pinned twin) — the document schema, at
  // the URL every saved deck's `$schema` key, the Tooling comment and AGENTS.md
  // advertise (/llms.txt, the agent index beside it, comes from build-site.mjs). The schema
  // is generated from the gate's tables (scripts/build-schema.mjs, pinned by
  // CI); pinned twins of earlier versions stay published because the seed
  // above restores them.
  mkdirSync(join(site, 'schema'), { recursive: true })
  for (const f of readdirSync(join(root, 'schema')).filter((f) => f.endsWith('.json'))) {
    cpSync(join(root, 'schema', f), join(site, 'schema', f))
  }

  // 404 — of course it's a deck (see build-404-deck.mjs; the page itself, which
  // offers it, comes from build-site.mjs).
  execFileSync('node', [join(root, 'scripts/build-404-deck.mjs'), join(site, '404.bento.html')], { stdio: 'inherit' })

  // /convert — one page for every conversion (convert/page + convert/src;
  // nothing uploaded), built into a single page with a hash-based CSP
  // (scripts/build-convert-page.mjs). No shell carries any of it.
  // (while the new pages are held, this one and /q stay as they are published: they have the new look too)
  const held = siteState ? siteState !== 'out' : siteHeld()
  const page = (script, to) => held && existsSync(join(site, to)) ? console.log(`${to}: held, left as published`) : execFileSync('node', [join(root, script), join(site, to)], { stdio: 'inherit' })
  page('scripts/build-convert-page.mjs', 'convert/index.html')
  // /import — kept as a static, script-free redirect to /convert?from=pptx:
  // the slides menu entry and the release announcement link to it.
  mkdirSync(join(site, 'import'), { recursive: true })
  cpSync(join(root, 'site-src/import.html'), join(site, 'import/index.html'))

  // /q — "this QR code is a presentation" (deck lives in the URL fragment).
  page('scripts/build-qr-page.mjs', 'q/index.html')

  // /hello.bento.html — the launch announcement, itself a Bento deck (U1). This
  // is the Show HN link target: opening it boots the editor with the pitch
  // loaded as a live, editable template deck.
  execFileSync('node', [join(root, 'scripts/build-announcement-deck.mjs'), join(site, 'hello.bento.html')], { stdio: 'inherit' })

  // The guestbook LANDING page is an authored source (site-src/guestbook.html), so
  // build-site.mjs writes it on every slides release (--slides above), whether or not
  // an epoch file is here: a release without one once deleted the live page (v1.0.12).

  // The Guestbook DECK (U2) — ships only once an epoch has been minted into
  // working/guestbook-live/ (scripts/build-guestbook.mjs). Kill switch:
  // delete that file and re-release.
  const guestbook = join(root, 'working/guestbook-live/guestbook.bento.html')
  if (existsSync(guestbook)) {
    // RE-SHELL the current epoch onto the freshly-built shell (don't just copy a
    // deck that may embed an old shell). The document — room creds, docId, wall
    // seed — is shell-independent, so re-splicing it into the new shell keeps the
    // SAME live room and walls while updating the runtime. This is why the
    // guestbook never lags a release. (An epoch ROLL, with fresh creds, is a
    // separate deliberate act: scripts/build-guestbook.mjs / the daemon.)
    const freshShell = readFileSync(join(site, 'releases/slides/Bento_Slides.bento.html'), 'utf8')
    const gbHtml = readFileSync(guestbook, 'utf8')
    const m = gbHtml.match(/<script type="application\/bento\+json" id="bento-doc">\s*([\s\S]*?)\s*<\/script>/)
    if (!m) throw new Error('guestbook: no #bento-doc block in working/guestbook-live/')
    const gbDoc = JSON.parse(m[1].replace(/\\u003c/g, '<'))
    const reshelled = spliceDoc(freshShell, gbDoc)
    writeFileSync(guestbook, reshelled) // keep the working epoch file on the fresh shell too
    cpSync(guestbook, join(site, 'guestbook.bento.html'))
    console.log(`guestbook: re-shelled current epoch onto the fresh shell (room ${gbDoc.collab?.room?.split('/').pop() ?? '?'})`)
  } else {
    console.log('guestbook: not armed (working/guestbook-live/ empty) — skipped')
  }
} else {
  console.log(`site content: owned by slides — left as published (${app.appId} release)`)
}

// Which app assembled this tree. publish-site.mjs reads it to name the tag,
// the GitHub release and the shell it attaches — all per app, and all silently
// wrong (or silently skipped) if it guesses slides. See apps.mjs RELEASE_MARKER.
writeFileSync(
  join(site, RELEASE_MARKER),
  JSON.stringify({ app: appKey, appId: app.appId, version, at: new Date().toISOString() }, null, 2) + '\n',
)

// bento/home in the browser: built from the histories the site now holds (this
// release's, plus every published app's from the seed), only when asked.
if (homeWeb) {
  const histories = publishedHistories(site, APPS)
  const devKeyFile = homeWebKeyFile
  console.log(`• home/web: ${homeWeb.dev ? 'DEVELOPMENT ' : ''}build with ${histories.map((h) => h.appId).join(', ')} histories, frame ${homeWeb.frameOrigin} → ${homeWeb.out} (not deployed)`)
  execFileSync('node', homeWebBuildArgs({ root, opts: homeWeb, histories, devKeyFile }), { stdio: 'inherit' })
  // the list the bento/home extension's tripwire checks home.bento.page against, signed
  // into the site: publish the site (and so the list) BEFORE deploying this build
  console.log(`• home/web: signing the bento/home release list${homeWeb.first ? ' (the first)' : ''} → releases/home-web/served.json`)
  execFileSync('node', servedListArgs({ root, site, opts: homeWeb, keyPath: opt('key', null) }), { stdio: 'inherit' })
}

console.log(`\nSite assembled for ${app.appId} v${version}:`)
execFileSync('find', [site, '-type', 'f'], { stdio: 'inherit' })
console.log(
  `\nNext (docs/RELEASING.md):\n` +
  `  git push origin ${tagFor(app, version)}      # the GitHub release is created FOR the tag\n` +
  `  node scripts/publish-site.mjs "release ${tagFor(app, version)}"` +
  (homeWeb ? `\n  # then, and only then, deploy ${homeWeb.out} (the site now carries its release list)` : ''),
)
