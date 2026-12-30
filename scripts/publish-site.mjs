#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The ONE publish step for bento.page.
//
// `site/` is the assembled deploy tree: AUTHORED sources (landing, guestbook
// page, agents.md, config — tracked in this repo) plus GENERATED artifacts
// (the signed shell, the manifest, the gallery decks, the *.bento.html demos —
// gitignored here, rebuilt by release.mjs / build-example-decks.mjs). This
// script mirrors that tree into the public `bento-site` repo and pushes it, so
// nothing is hand-copied file-by-file and the guestbook / gallery imagery can't
// silently drift between sessions.
//
//   node scripts/publish-site.mjs "commit message"   [--gallery] [--dry] [--app A]
//
//   --gallery   regenerate the gallery decks first (needs a built shell at
//               slides/dist-single/ — run `npm run build:single` or a release).
//   --dry       show what would change; don't commit or push.
//   --app       which app this publish is releasing. Normally read from the
//               marker release.mjs staged; pass it only for a publish that is
//               not following a release.
//
// Destination repo: $BENTO_SITE_DIR, else ../bento-site beside this repo.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { gatePackIndex } from './sign-packs.mjs'
import { walk, plannedDeletions, groupDeletions, supersededPacks, heldChanges } from './site-inventory.mjs'
import { isHeldPage, siteHeld } from './build-site.mjs'
import { stageHostFiles } from './site-routing.mjs'
import { APPS, RELEASE_MARKER, tagFor } from './apps.mjs'
import { appHash, sameApp } from './lib/apphash.mjs'
import { accountMayRelease, activeAccount, mismatchMessage, noOwnerMessage, ownerOfRemote, repoRemote } from './gh-account.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const site = join(root, 'site')
const dest = process.env.BENTO_SITE_DIR
  ? resolve(process.env.BENTO_SITE_DIR)
  : resolve(root, '..', 'bento-site')

const args = process.argv.slice(2)
const dry = args.includes('--dry')
const doGallery = args.includes('--gallery')
const opt = (name) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : null
}
// The commit message is the first BARE argument — and `--app dash` puts a bare
// word in the list too, so the flag's value has to be skipped explicitly or
// `publish-site.mjs --app dash "release dash-v0.2.0"` commits as "dash".
const appFlag = opt('app')
const message = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1] === '--app'))

const die = (m) => { console.error(`✗ ${m}`); process.exit(1) }
const run = (cmd, cmdArgs, opts = {}) =>
  execFileSync(cmd, cmdArgs, { stdio: 'inherit', ...opts })
const capture = (cmd, cmdArgs, opts = {}) =>
  execFileSync(cmd, cmdArgs, { encoding: 'utf8', ...opts }).trim()

// ---- preflight -------------------------------------------------------------
if (!existsSync(join(site, 'index.html'))) die(`no assembled site at ${site} — run release.mjs first`)
if (!existsSync(join(dest, '.git'))) die(`destination is not a git repo: ${dest} (set BENTO_SITE_DIR?)`)
if (!dry && !message) die('a commit message is required (or pass --dry)')

// ---- WHICH APP is this publishing? -----------------------------------------
//
// One release builds one app, and everything below the mirror is per app: the
// tag the GitHub release is created for, the title, the changelog the notes
// come from, and the shell attached to it. Publishing a dash release as slides
// is not a loud failure — it finds slides' existing release for slides' tag,
// reports "already published", and exits 0 having created nothing.
//
// So the app is READ from the tree being published: release.mjs stamps
// site/.bento-release.json with what it staged. `--app` overrides for the
// publishes that follow no release (a landing copy tweak, a pack re-sign), and
// the slides default keeps those behaving exactly as they always have.
const released = (() => {
  try { return JSON.parse(readFileSync(join(site, RELEASE_MARKER), 'utf8')) } catch { return null }
})()
const appKey = appFlag ?? released?.app ?? 'slides'
const app = APPS[appKey]
if (!app) die(`unknown --app "${appKey}". Known: ${Object.keys(APPS).join(', ')}`)
if (appFlag && released?.app && released.app !== appFlag) {
  console.log(`⚠ --app ${appFlag} overrides the staged marker (${released.app} v${released.version})`)
} else if (released) {
  console.log(`• publishing the ${released.app} release staged in site/ (v${released.version})`)
} else {
  console.log(`• no release marker in site/ — publishing as ${appKey} (site-only change?)`)
}

// ---- optional: regenerate the gallery --------------------------------------
if (doGallery) {
  const shell = join(root, 'slides/dist-single/Bento_Slides.bento.html')
  if (!existsSync(shell)) die('--gallery needs a built shell — run `npm run build:single` first')
  console.log('• regenerating gallery decks → site/gallery/')
  run('node', [join(root, 'scripts/build-example-decks.mjs'), join(site, 'gallery')])
}

// ---- gate: example decks MUST embed the shell being published --------------
// The gallery templates, the 404 deck AND the guestbook EMBED the shell, so
// they have to be rebuilt/re-shelled whenever the shell changes (release.mjs
// does this — the guestbook is re-shelled in place, preserving its room). Hash
// the shell's app payload (scripts/lib/apphash.mjs) and refuse to publish if
// any embedded-shell deck carries a different one — otherwise a stale deck
// would ship on top of a fresh shell. A file with NO payload is a refusal too:
// null === null once let this gate pass while comparing nothing.
const shellFile = join(site, 'releases/slides/Bento_Slides.bento.html')
if (existsSync(shellFile)) {
  const shellHash = appHash(readFileSync(shellFile, 'utf8'))
  if (shellHash === null) die(`the release shell carries no runtime payload blocks — cannot check the example decks against it:\n    · ${shellFile.slice(site.length + 1)}`)
  const galleryDir = join(site, 'gallery')
  const decks = [
    ...(existsSync(galleryDir) ? readdirSync(galleryDir).filter((f) => f.endsWith('.bento.html')).map((f) => join(galleryDir, f)) : []),
    join(site, '404.bento.html'),
    join(site, 'guestbook.bento.html'),
  ].filter(existsSync)
  const stale = decks.filter((d) => !sameApp(appHash(readFileSync(d, 'utf8')), shellHash))
  if (stale.length) {
    die(
      'example decks are on a DIFFERENT shell than the release — rebuild them\n' +
      '  with `node scripts/release.mjs` (or `publish-site.mjs … --gallery`) first:\n' +
      stale.map((d) => '    · ' + d.slice(site.length + 1)).join('\n'),
    )
  }
  console.log(`• shell-consistency gate: ${decks.length} example deck(s) embed the released shell ✓`)
}

// ---- gate: the pack index MUST describe the packs being published ----------
// Same principle as the shell: signed bytes are served bytes. The index pins
// each pack's sha256, so a pack rebuilt after signing (or one dropped into the
// directory by hand) would be rejected by every client with an integrity error
// the user cannot act on. Catch it here instead.
const packIndex = join(site, 'releases/slides/packs.json')
const packsDir = join(site, 'releases/slides/packs')
if (existsSync(packIndex)) {
  if (!existsSync(packsDir)) die(`${packIndex.slice(site.length + 1)} exists but there are no packs beside it — re-run release.mjs`)
  try {
    gatePackIndex(packIndex, packsDir)
    console.log('• pack-index gate: every published pack matches its signed hash ✓')
  } catch (e) {
    die(`${e.message}\n  Re-sign with: node scripts/sign-packs.mjs ${packsDir} --out ${packIndex}`)
  }
} else if (existsSync(packsDir) && readdirSync(packsDir).some((f) => f.endsWith('.pack.json'))) {
  // Unsigned packs on the CDN are worse than no packs: nothing would verify
  // them, and a client that fell back to "just fetch it" would be trusting
  // the host. Refuse rather than publish an unverifiable language.
  die(`language packs are staged at ${packsDir.slice(site.length + 1)} but packs.json is MISSING — an unsigned pack must never be published.\n  Fix: node scripts/sign-packs.mjs ${packsDir} --out ${packIndex}`)
}

// ---- the release channel may never go BACKWARDS ----------------------------
//
// `site/` is local staging, and the thing that fills its `releases/` is a
// DIFFERENT process — release.mjs, run from a clean checkout of the tag, per
// RELEASING.md. So an everyday working tree can easily hold a months-old
// manifest while the live site serves something much newer. Mirroring that
// with --delete republishes the old signed shell and manifest on top of the
// new one.
//
// That is not a cosmetic regression. Every shipped deck checks this manifest
// and enforces version monotonicity, so a downgrade takes the whole update
// channel offline for files already in the world, and hands new visitors an
// older app. It is the same lesson as the guestbook deletion above — "this
// build didn't produce it" is not evidence it should be replaced — applied to
// the one artifact nobody can repair from their side.
//
// Caught before it happened: a publish from a tree staged at 1.0.11 while
// bento.page served 1.0.13.
const manifestVersion = (file) => {
  try {
    const outer = JSON.parse(readFileSync(file, 'utf8'))
    return JSON.parse(outer.payload).version ?? null
  } catch { return null }
}
/** semver-ish compare, matching kernel/src/update.ts compareVersions */
const cmpVersion = (a, b) => {
  const pa = String(a).split('.').map(Number)
  const pb = String(b).split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d < 0 ? -1 : 1
  }
  return 0
}
//
// EVERY app's channel, not just the one being released. A release seeds site/
// from the published tree and overwrites only what it built, so the other apps'
// manifests should come back byte-identical — and if one does not, that is
// exactly the stale-tree case this gate exists for, arriving through an app
// nobody was looking at.
for (const [key, a] of Object.entries(APPS)) {
  const local = manifestVersion(join(site, `releases/${a.dir}/manifest.json`))
  const live = manifestVersion(join(dest, `releases/${a.dir}/manifest.json`))
  if (local && live && cmpVersion(local, live) < 0) {
    if (!args.includes('--allow-release-downgrade')) {
      die(
        `this tree would PUBLISH AN OLDER ${key} RELEASE than the one already live:\n` +
        `    staged in site/ : ${local}\n` +
        `    live on the site: ${live}\n` +
        `  Every shipped ${key} file checks this manifest and enforces version\n` +
        `  monotonicity, so publishing ${local} over ${live} breaks updates for\n` +
        `  files already in the world.\n\n` +
        `  Releases are assembled from a clean checkout of the tag (RELEASING.md),\n` +
        `  so this working tree's site/ is simply stale — it is not the release.\n` +
        `  Publish from the release checkout, or refresh site/releases/ from the\n` +
        `  live tree first. Deliberate rollback: --allow-release-downgrade.`,
      )
    }
    console.log(`⚠ publishing ${key} ${local} OVER live ${live} — downgrade allowed explicitly`)
  } else if (local && live && cmpVersion(local, live) > 0) {
    console.log(`• ${key} release channel: ${live} → ${local}`)
  }
}
{
  // The app being released MUST have a signed manifest staged beside its
  // shell. Everything above is a comparison, and a comparison of two absent
  // versions is silent — which is how a release could publish a shell with no
  // manifest at all and read as a clean run.
  const staged = join(site, `releases/${app.dir}/manifest.json`)
  if (released && !existsSync(staged)) {
    die(`site/ carries a ${appKey} release marker but no ${staged.slice(site.length + 1)} — re-run release.mjs (nothing signed it).`)
  }
}

// ---- host routing files (Cloudflare Workers static assets) -----------------
// _headers, _redirects, wrangler.toml and .assetsignore are written into the
// tree HERE, not in release.mjs: --gallery and site-only publishes add .html
// files after a release, and _redirects needs a rule for every one of them.
// This is the one step that sees the exact tree being mirrored. They are
// inert on GitHub Pages and read, never served, by Workers. See
// scripts/site-routing.mjs; scripts/test-site-routing.mjs is the rig.
stageHostFiles(site, root)
console.log('• host routing files staged (_headers, _redirects, wrangler.toml, .assetsignore)')

// ---- mirror site/ → dest (authoritative; never touches dest/.git) ----------
// NEVER DELETE WHAT THIS BUILD DID NOT PRODUCE.
//
// The mirror is authoritative, which is right for generated output — but the
// guestbook DECK is generated only when the gitignored epoch file exists
// (working/guestbook-live/), and releases are built from a clean checkout of
// the tag where it never does. Without this exclusion, every such release
// silently deletes the published deck. That is how the v1.0.12 publish removed
// the live guestbook from bento-site.
//
// The landing page is now written unconditionally (release.mjs), so only the
// deck needs protecting, and only when this build has none to offer.
// The release marker is local staging state (which app this tree is), not site
// content — it must never reach the CDN, and excluding it here also keeps it
// out of the deletion inventory.
const rsyncFlags = ['-a', '--delete', '--exclude', '.git', '--exclude', RELEASE_MARKER]
const excluded = ['.git', RELEASE_MARKER]
if (!existsSync(join(site, 'guestbook.bento.html'))) {
  rsyncFlags.push('--exclude', 'guestbook.bento.html')
  excluded.push('guestbook.bento.html')
  console.log('• no guestbook deck in this build (no local epoch) — leaving the published one untouched')
}

// ---- gate: a publish may not DELETE what is already published --------------
//
// The exclusion above is one hardcoded filename. It is not a mechanism, and
// the failure it patches is general: `site/` is assembled by a process that
// knows about ONE app, and the mirror is authoritative, so anything the
// assembler did not write is removed from the live site.
//
// Measured, not theorised. A cloned `release.mjs --app spaces` staged a spaces
// site and this script mirrored it against a copy of the real bento-site:
// 52 deletions, every existing gate green, nothing refused — including
// `releases/slides/manifest.json`, all 22 signed language packs, the shell,
// `slides/index.html`, all four gallery decks and `guestbook/index.html`.
// Shipped slides files would then 404 on both their launch update check and
// their pack channel, permanently, with no way to repair it from their side.
//
// The existing gates could not catch it because they are FAIL-OPEN: the
// shell-consistency gate and the pack-index gate are both `if (existsSync(…))`
// over a path in `site/`, so an artifact that is *missing* — exactly the
// dangerous case — skips the check rather than tripping it. This gate is
// fail-CLOSED: it inventories the destination, and anything it cannot account
// for stops the publish.
//
// Deletions are singled out from changes deliberately. A changed file is a
// release doing its job, and the manifest downgrade above already guards the
// one change nobody can repair. A deletion is unrecoverable from the client
// side and is never what a publish means to do.
{
  let published
  try {
    published = walk(dest)
  } catch (e) {
    // Fail CLOSED. An unreadable destination is the case where we know least
    // about what we are about to overwrite, so it is the last place to guess.
    die(`cannot inventory the published site at ${dest} — refusing to mirror over it.\n  ${e.message}`)
  }
  const stagedFiles = walk(site)
  // A release retires its own previous language packs by design — their names
  // carry the version. Excusing exactly those keeps the gate meaningful; if it
  // fired on every release, --allow-deletions would become the habit and the
  // one run with real deletions would look like all the others.
  const superseded = supersededPacks(published, stagedFiles)
  if (superseded.length) {
    console.log(`• ${superseded.length} superseded language pack(s) replaced by this build — not counted as deletions`)
  }
  const deletions = plannedDeletions(published, stagedFiles, excluded)
    .filter((p) => !superseded.includes(p))

  if (deletions.length) {
    if (!args.includes('--allow-deletions')) {
      die(
        `this publish would DELETE ${deletions.length} file(s) that are live on bento.page:\n` +
        groupDeletions(deletions).map(([g, n]) => `    · ${g}${n > 1 ? `  (${n} files)` : ''}`).join('\n') +
        '\n\n' +
        `  Full list: ${deletions.slice(0, 40).join(', ')}${deletions.length > 40 ? ', …' : ''}\n\n` +
        `  A publish assembles site/ for ONE app and mirrors it authoritatively,\n` +
        `  so every artifact another app or an earlier build produced is missing\n` +
        `  from site/ and would be removed from the live site. Files already in\n` +
        `  the world check their manifest and pack channel at those paths; a\n` +
        `  deletion takes them offline permanently and cannot be repaired from\n` +
        `  the client side.\n\n` +
        `  If site/ is simply incomplete, rebuild it (release.mjs) or restore the\n` +
        `  missing artifacts from the published tree before publishing.\n` +
        `  Deliberate removal: --allow-deletions.`,
      )
    }
    console.log(`⚠ deleting ${deletions.length} published file(s) — allowed explicitly`)
  } else {
    console.log(`• deletion gate: ${published.length} published file(s), none would be removed ✓`)
  }
}

// ---- gate: while the new pages are held, the published ones stay ----------
//
// Until "site" in site-src/suite.json says "out", no publish changes the start page, the help or
// any other page of the site, nor puts a new one beside them (docs/RELEASING.md). The build leaves
// them alone; this catches a site/ that was assembled by an older checkout or before the last publish.
if (siteHeld()) {
  const moved = heldChanges(walk(dest), walk(site), isHeldPage, (f) => readFileSync(join(site, f)).equals(readFileSync(join(dest, f))))
  if (moved.length) {
    die(
      `the pages of bento.page are held until launch day ("site" in site-src/suite.json), and this publish\n  would touch ${moved.length} of them:\n` +
      moved.slice(0, 20).map((m) => `    · ${m}`).join('\n') + (moved.length > 20 ? '\n    · …' : '') +
      '\n\n  Build site/ again with release.mjs from a commit that has the hold and over the newest published tree.\n' +
      '  A correction of a page that is out there is made in the published tree itself.',
    )
  }
  console.log(`• hold gate: ${walk(dest).filter(isHeldPage).length} published page file(s), all stay as they are ✓`)
}

// ---- the gh account, BEFORE anything is published ------------------------
//
// Publishing has two halves — mirror the site, then create the GitHub
// release — and the second needs gh to be the repo owner's account. Three
// releases running it was not (a job/temp worktree, where the shell's chpwd
// hook selects the work profile), and the failure came AFTER the site was
// live. So: which account is gh, and may it release here? Checked here, with
// nothing mirrored yet; the message names the command to run from ~/personal.
// scripts/gh-account.mjs holds the rule; scripts/test-publish-account.ts the
// cases. --dry skips it (a dry run publishes nothing either way); every real
// publish runs it, because every real publish ends in the release step.
if (!dry) {
  const remote = repoRemote(root, (cmd, a) => capture(cmd, a, { stdio: ['ignore', 'pipe', 'ignore'] }))
  const owner = remote ? ownerOfRemote(remote.url) : null
  const status = (() => { try { return capture('gh', ['auth', 'status'], { stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) { return String(e?.stdout ?? '') + String(e?.stderr ?? '') } })()
  const account = activeAccount(status)
  const allowed = (process.env.BENTO_RELEASE_ACCOUNTS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  // never skip: an owner that cannot be read is a refusal, not a warning
  if (!owner) die(noOwnerMessage(root))
  else if (!accountMayRelease(account, owner, allowed)) {
    die(mismatchMessage({ account, owner, repoRoot: root.startsWith(process.env.HOME ?? '') ? root : '~/personal/bento', cmd: `node scripts/publish-site.mjs ${args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}` }))
  } else console.log(`• gh account: ${account} ✓ (may release on ${owner})`)
}

if (dry) rsyncFlags.push('-n', '-v', '--itemize-changes')
console.log(`• ${dry ? 'DRY-RUN ' : ''}mirroring ${site}/ → ${dest}/`)
run('rsync', [...rsyncFlags, `${site}/`, `${dest}/`])
if (dry) { console.log('\n(dry run — the itemized list above is the pending change set; nothing published)'); process.exit(0) }

// ---- commit + push ---------------------------------------------------------
run('git', ['-C', dest, 'add', '-A'])
const status = capture('git', ['-C', dest, 'status', '--porcelain'])

// An unchanged mirror must NOT end the run. Publishing has two halves — mirror
// the site, then create the GitHub release — and they can fail independently.
// v1.0.12 mirrored and pushed, then `gh release create` failed because the tag
// was not on the remote yet; re-running was supposed to repair that, and could
// not, because this exited here first. The documented "idempotent, safe to
// re-run" property was false in exactly the case anyone would rely on it.
if (!status) {
  console.log('✓ site unchanged — bento-site already up to date')
} else {
  run('git', ['-C', dest, 'commit', '-q', '-m', message])
  run('git', ['-C', dest, 'push', '-q', 'origin', 'HEAD'])
}
const head = capture('git', ['-C', dest, 'rev-parse', '--short', 'HEAD'])
const ver = (() => {
  try {
    const m = JSON.parse(readFileSync(join(dest, `releases/${app.dir}/manifest.json`), 'utf8'))
    return JSON.parse(m.payload).version
  } catch { return '?' }
})()
console.log(`\n✓ published to bento-site @ ${head} (${app.appId} v${ver})`)

// ---- GitHub release --------------------------------------------------------
// Publishing the site makes a version downloadable and self-updatable, but the
// GitHub release is how people who arrive from the repo get the file at all —
// and being a separate manual step in RELEASING.md, it was simply forgotten for
// v1.0.10. Documentation did not prevent that; doing it here does.
//
// Idempotent: an existing release is left alone, and only a missing asset is
// uploaded, so re-running publish is always safe. NOT best-effort — unlike the
// guestbook re-seed below, a failure here is reported loudly and exits non-zero,
// because a silent skip is the exact failure being fixed.
//
// PER APP, all four of them: the shell attached, the tag it is created for, the
// title, and the changelog the notes come from. Reading slides' manifest for
// the version — as this did until dash needed a release path — makes a dash
// publish look up slides' tag, find the release that is already there, print
// "already published" and exit 0 with no dash release created anywhere.
const releaseShell = join(site, `releases/${app.dir}/${app.shell}`)
const tag = tagFor(app, ver)
// The title names the APP, not just the version: this repo ships more than one
// (bento/spaces and bento/dash are starting), and a page titled 'v1.0.12' does
// not say which one the file below it is. v1.0.6 was titled by hand and got
// this right; every release after it went through the automated step below and
// came out as a bare tag, so the convention was lost until the six existing
// releases were retitled on 2026-07-27. The registry is what stops it drifting
// a second time.
const releaseTitle = `${app.label} ${tag}`

const ghAvailable = (() => {
  try { capture('gh', ['auth', 'status'], { stdio: ['ignore', 'pipe', 'pipe'] }); return true }
  catch { return false }
})()

// The GitHub release is created FOR a tag, so the tag must already be on the
// remote. `git push origin vX.Y.Z` comes BEFORE this, not after — the runbook
// used to say otherwise and v1.0.12 hit it.
const tagOnRemote = (() => {
  try { return capture('git', ['ls-remote', '--tags', 'origin', tag]).trim().length > 0 }
  catch { return false }
})()

if (ver === '?') {
  console.warn('⚠ could not read the published version — skipping the GitHub release step')
} else if (!ghAvailable) {
  die(`site is published, but gh is unavailable or unauthenticated — the GitHub release for ${tag} was NOT created.\n  Fix: gh auth login, then:  gh release create ${tag} ${releaseShell} --title ${releaseTitle} --notes-file <notes>`)
} else if (!tagOnRemote) {
  die(`site is published, but ${tag} is not on the remote — the GitHub release cannot be created for a tag that does not exist there.\n  Fix:  git push origin ${tag}\n  then re-run this script; it is safe to re-run.`)
} else {
  const exists = (() => {
    try { capture('gh', ['release', 'view', tag], { stdio: ['ignore', 'pipe', 'pipe'] }); return true }
    catch { return false }
  })()

  if (!exists) {
    // Notes come from the CHANGELOG section for this version, so the release
    // and the file in the repo can never drift apart.
    //
    // This used to degrade silently to a 'See CHANGELOG.md.' pointer when the
    // section could not be found, which is how v1.0.11 shipped with no notes at
    // all while every earlier release carried its entries. A contentless release
    // is the same class of failure as a missing one, so it dies here for the
    // same reason the gh check above does. Publishing is idempotent: fix the
    // CHANGELOG and re-run.
    const notes = (() => {
      // THIS app's changelog, resolved exactly as release.mjs resolves it. The
      // root file is slides' — it says so in its own first line — so a second
      // app reading it would put another product's entries on its release
      // page, or (once versions overlap) find a section that is not its own.
      const clPath = app.changelog
        ?? (existsSync(join(root, `${app.dir}/CHANGELOG.md`)) ? `${app.dir}/CHANGELOG.md` : 'CHANGELOG.md')
      let cl
      try { cl = readFileSync(join(root, clPath), 'utf8') }
      catch (e) { die(`site is published, but ${clPath} could not be read from ${root} — the GitHub release for ${tag} was NOT created.\n  ${e.message}`) }
      const start = cl.indexOf(`## [${ver}]`)
      if (start < 0) {
        die(`site is published, but ${clPath} has no '## [${ver}]' section — the GitHub release for ${tag} was NOT created.\n  Add the section, then re-run: node scripts/publish-site.mjs`)
      }
      const rest = cl.indexOf('\n## [', start + 1)
      const body = cl.slice(cl.indexOf('\n', start) + 1, rest > 0 ? rest : undefined).trim()
      if (!body) {
        die(`site is published, but the '## [${ver}]' section of ${clPath} is empty — the GitHub release for ${tag} was NOT created.`)
      }
      return body
    })()
    const intro = "Download the single file below and open it in any modern browser — it's the document, the viewer and the editor in one. Shipped files self-update through the signed release channel.\n\n"
    const notesFile = join(tmpdir(), `bento-release-${ver}.md`)
    writeFileSync(notesFile, intro + notes)
    run('gh', ['release', 'create', tag, releaseShell, '--title', releaseTitle, '--notes-file', notesFile])
    console.log(`✓ GitHub release ${tag} created with the signed shell attached`)
  } else {
    const assets = (() => {
      try { return capture('gh', ['release', 'view', tag, '--json', 'assets', '-q', '.assets[].name']) }
      catch { return '' }
    })()
    if (!assets.includes(app.shell)) {
      run('gh', ['release', 'upload', tag, releaseShell, '--clobber'])
      console.log(`✓ attached the signed shell to the existing release ${tag}`)
    } else {
      console.log(`✓ GitHub release ${tag} already published`)
    }
  }

  // Assert rather than assume: "publish succeeded" must mean the release is
  // actually there, with the file on it.
  const check = (() => {
    try { return capture('gh', ['release', 'view', tag, '--json', 'assets', '-q', '.assets[].name']) }
    catch { return '' }
  })()
  if (!check.includes(app.shell)) {
    die(`GitHub release ${tag} is missing ${app.shell} after publishing — attach it before announcing.`)
  }
}

// ---- keep the LIVE guestbook daemon on the freshly-published shell ---------
// bento.page/guestbook.bento.html is served by the Cloudflare daemon from KV,
// not from this static tree — so a new shell doesn't reach it until the daemon
// is re-seeded. This round-trips the daemon's own current deck onto the fresh
// shell (walls preserved) and is a no-op when it's already current. Best-effort:
// the script exits 0 on any problem (no key / daemon down), so publish never
// fails on it.
try {
  run('node', [join(root, 'scripts/reseed-guestbook.mjs')])
} catch (e) {
  console.warn(`⚠ guestbook daemon re-seed step errored (non-fatal): ${e.message ?? e}`)
}
