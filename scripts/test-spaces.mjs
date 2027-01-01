#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Run every bento/spaces rig the way CI runs it.
//
//   node scripts/test-spaces.mjs [name…]      # all, or just the ones named
//   node scripts/test-spaces.mjs --manifest   # only check the list is complete
//
// WHY THIS EXISTS. Two of the spaces rigs cannot be handed to node directly:
// store.ts imports './model' without an extension and the kernel transport uses
// parameter properties, neither of which node's strip-only TypeScript loader
// will follow. CI knows that and bundles them through esbuild first. Run one of
// those two by hand and you get ERR_MODULE_NOT_FOUND — a stack trace that looks
// exactly like a broken product and nothing like a missing build step. That has
// already cost one wrong bug report in this repo: a rig that passes in CI was
// written up as a red test.
//
// So the fix is not to bend the app's imports around node. It is to give the
// suite one local entry point that does what CI does, and to make the failure
// legible when it is real.
//
// WHY CI RUNS `--manifest` AND NOT THE WHOLE RUNNER. Every rig below already has
// its own CI step, with its own timezone matrix; running the runner there would
// execute all of them a second time and prove nothing new. What CI cannot get
// anywhere else is the BOOKKEEPING this file does — that a spaces rig on disk is
// listed here, and that it is registered in the workflow. Both failures are
// silent: an unlisted rig never runs locally, an unregistered one never runs in
// CI, and neither shows up as anything but green. `test-spaces.mjs` itself was
// unregistered for weeks, which is the case in point.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ciText } from './lib/ci-files.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const esbuild = join(root, 'slides/node_modules/.bin/esbuild')

// The timezone lists are not decoration. A date test that only runs in one
// timezone has not been run: Kiritimati is UTC+14 and Lord Howe is a half-hour
// DST offset, which is where "add 86,400,000 ms" stops being "add a day".
// Niue is UTC-11, the far western end, and it is the mirror of Kiritimati: a
// date built by parsing an ISO string (UTC midnight) is the PREVIOUS day there
// and the SAME day at +14, so one timezone alone cannot tell a correct
// implementation from a broken one.
const TZS_JOURNAL = ['UTC', 'Europe/Berlin', 'America/Los_Angeles', 'Pacific/Kiritimati', 'Pacific/Niue', 'Australia/Lord_Howe']
const TZS_CALC = ['UTC', 'Europe/Berlin', 'America/Los_Angeles', 'Pacific/Kiritimati']
// The trail's key is a LOCAL day. Kiritimati (UTC+14) and Niue (UTC-11) bracket
// every hour where "which day is it" has two answers, which is the whole bug
// class here.
const TZS_TRAIL = ['UTC', 'Europe/Berlin', 'Pacific/Kiritimati', 'Pacific/Niue']

const RIGS = [
  // The model rig carries the CALENDAR layout's arithmetic now — month grids,
  // day counts, "which month does this open on" — which is date code and
  // therefore timezone code. CI still runs this rig once, in one timezone; the
  // one-line change to that step is queued on the board rather than made here,
  // because ci.yml is the standing conflict magnet and five sibling branches
  // are in flight. Until it lands, THIS is where the matrix lives.
  { name: 'model',   file: 'scripts/test-spaces-model.ts', tzs: TZS_JOURNAL },
  { name: 'agent',   file: 'scripts/test-spaces-agent.ts' },
  { name: 'journal', file: 'scripts/test-spaces-journal.ts', tzs: TZS_JOURNAL },
  { name: 'calc',    file: 'scripts/test-spaces-calc.ts', tzs: TZS_CALC },
  // Same reason as journal and calc: every number this rig asserts is a date
  // or a sum derived from one, and a date bug that only shows east of UTC is
  // exactly what a one-timezone run cannot see.
  { name: 'gantt',   file: 'scripts/test-spaces-gantt.ts', tzs: TZS_JOURNAL },
  { name: 'caret',   file: 'scripts/test-spaces-caret.ts' },
  // block selection's arithmetic: ranges, roots, the group operations
  { name: 'blockops', file: 'scripts/test-spaces-blockops.ts' },
  { name: 'trail',   file: 'scripts/test-spaces-trail.ts', tzs: TZS_TRAIL, bundle: true },
  { name: 'undo',    file: 'scripts/test-spaces-undo.ts', bundle: true },
  { name: 'invite',  file: 'scripts/test-spaces-invite.ts', bundle: true },
  { name: 'copytiers', file: 'scripts/test-spaces-copytiers.ts', bundle: true },
  { name: 'roundtrip', file: 'scripts/test-spaces-roundtrip.ts', bundle: true },
  { name: 'reading', file: 'scripts/test-spaces-reading.ts', bundle: true },
  { name: 'md-strict', file: 'scripts/test-spaces-md-strict.ts', bundle: true },
  // the diagram block: stored form, older builds, svg built safely, md, deck
  { name: 'diagram', file: 'scripts/test-spaces-diagram.ts' },
  { name: 'restore-gate', file: 'scripts/test-spaces-restore-gate.ts', bundle: true },
  { name: 'restore', file: 'scripts/test-spaces-restore.ts', tzs: TZS_TRAIL, bundle: true },
  { name: 'history', file: 'scripts/test-spaces-history.ts', bundle: true },
  { name: 'mentions', file: 'scripts/test-spaces-mentions.ts' },
  // what a clipboard becomes: Markdown, plain text, the bento flavour, the
  // splice and the cut, in node; the html corpus runs in the browser rig below
  { name: 'paste',   file: 'scripts/test-spaces-paste.ts' },
  // checkbox, url, email and phone fields: values, hostile addresses, filters,
  // sort, Markdown, the agent verbs, and what an older build does with them.
  // (Loads the app through scripts/lib/ts-resolve-hooks.mjs itself.)
  { name: 'field-types', file: 'scripts/test-spaces-field-types.ts' },
  // block references: links, embeds and backlinks naming ONE block, and the
  // Obsidian ^id import (the export's rows live in md-strict, which bundles)
  { name: 'blockrefs', file: 'scripts/test-spaces-blockrefs.ts' },
  // the Trash: every surface leaves a deleted page out (loads through the
  // esbuild resolve hooks itself, so node runs it directly)
  { name: 'trash', file: 'scripts/test-spaces-trash.ts' },
  // favorites, recents, the outline and the toc block: the pure half, then
  // the built shell in Chromium (needs build:single and build:sealtest)
  { name: 'nav', file: 'scripts/test-spaces-nav.ts' },
  { name: 'nav-browser', file: 'scripts/test-spaces-nav-browser.mjs' },
  // the right-click rules, the page tree's keys, duplicate and move — pure
  { name: 'ctxmenu', file: 'scripts/test-spaces-ctxmenu.ts' },
  // relation and rollup properties: the ids and their readable form, the way
  // back worked out (never stored), every rollup, filters, sort, a board's
  // columns and drops, Markdown, the agent verbs, and an older build's view
  { name: 'relation', file: 'scripts/test-spaces-relation.ts' },
  // page types (collections): type CRUD, field subsets, values kept behind
  // "More properties", views and relations of a type, Markdown `type:`, the
  // agent verbs, what an older build and an older sync peer do, CRDT merges
  { name: 'collections', file: 'scripts/test-spaces-collections.ts' },
  // formula properties: the language, hostile expressions, cycles, views, the
  // agent verbs, Markdown and an older build. Date arithmetic and a reader's
  // today(), so the trail's zones: Kiritimati and Niue bracket every hour
  // where "which day is it" has two answers, Berlin has a DST night.
  // (Loads the app through scripts/lib/ts-resolve-hooks.mjs itself.)
  { name: 'formula', file: 'scripts/test-spaces-formula.ts', tzs: TZS_TRAIL },
  // columns: the model, the Markdown, the older-build path, the CRDT and the
  // deck (bundled: the exporter reaches the kernel's save modules)
  { name: 'columns', file: 'scripts/test-spaces-columns.ts', bundle: true },
  // toggle headings and section folds: the section rule, ⏎ around folds,
  // Turn into, the Markdown round trip and what an older build sees
  { name: 'toggle-headings', file: 'scripts/test-spaces-toggle-headings.ts', bundle: true },
  // maths: the `$…$` rule (prices stay prose), the engine's MathML read back
  // against an allowlist, hostile TeX, the Markdown and deck exits, and what an
  // older build does with an equation
  { name: 'math',    file: 'scripts/test-spaces-math.ts' },
  // a Notion export and Obsidian frontmatter → pages, fields, views; the zip reader's bounds
  { name: 'import-notion', file: 'scripts/test-spaces-import-notion.ts' },
  // Word, OpenDocument and zipped web pages read into the paste mapping's
  // html tree, on packages built in the rig, hostile ones included
  { name: 'word-import', file: 'scripts/test-spaces-word-import.ts' },
  // the command palette: its registry in node, and the palette itself driven
  // by trusted keys on the built shell
  { name: 'commands', file: 'scripts/test-spaces-commands.ts' },
  { name: 'palette-browser', file: 'scripts/test-spaces-palette-browser.mjs' },
  // @-mentions: date parsing and RELATIVE labels from the reader's own day,
  // and reminders in floating local time — date code, so the journal matrix
  { name: 'date-mentions', file: 'scripts/test-spaces-date-mentions.ts', tzs: TZS_JOURNAL },
  { name: 'size',    file: 'scripts/test-spaces-size.mjs' },
  // Revision tracking has no timezone dependency; the browser rig needs the
  // built spaces shell and Playwright/Chrome (the CI browser job provides both).
  { name: 'save-revisions', file: 'scripts/test-spaces-save-revisions.ts' },
  { name: 'save-browser', file: 'scripts/test-spaces-save-browser.mjs' },
  // every chrome field styled, light and dark — the built shell in Chromium
  { name: 'fields-browser', file: 'scripts/test-spaces-fields-browser.mjs' },
  // the four field types driven with trusted input in the built shell: a box
  // toggled in a cell, a card and the header (one undo each), a url refused
  // and accepted, links safe, light and dark
  { name: 'field-types-browser', file: 'scripts/test-spaces-field-types-browser.mjs' },
  // block selection and the keyboard block operations, trusted input
  { name: 'blocksel-browser', file: 'scripts/test-spaces-blocksel-browser.mjs' },
  // relations driven with trusted input in the built shell: added through the
  // picker, chips that navigate, the way back on the target, a rollup that
  // moves when a box is ticked, a card dragged between project columns
  { name: 'relation-browser', file: 'scripts/test-spaces-relation-browser.mjs' },
  // page types driven with trusted input in the built shell: a type made in
  // the manager, a page of it showing exactly its fields, a view of it, one
  // undo per action, light and dark
  { name: 'collections-browser', file: 'scripts/test-spaces-collections-browser.mjs' },
  // a formula made through "New property" with trusted input: completion,
  // preview, header and table, Due edited live, sort, one undo, light and dark
  { name: 'formula-browser', file: 'scripts/test-spaces-formula-browser.mjs' },
  { name: 'encrypted-browser', file: 'scripts/test-spaces-encrypted-browser.mjs' },
  // columns on the built shell: drag beside, resize, drag out, phone, keys
  { name: 'columns-browser', file: 'scripts/test-spaces-columns-browser.mjs' },
  // the diagram block driven by trusted input in the built shell
  { name: 'diagram-browser', file: 'scripts/test-spaces-diagram-browser.mjs' },
  // the older-copy warning and the recovery-off notice, in the built shell
  { name: 'recovery-browser', file: 'scripts/test-spaces-recovery-browser.mjs' },
  // the editing core under trusted keyboard and mouse, in the built shell:
  // typing and undo, markdown triggers, ⏎/⌫, the / menu, [[, marks, reading
  // view; then ⌘K, ⌘F, block and page drags, the board and both tables
  { name: 'editing-browser', file: 'scripts/test-spaces-editing-browser.mjs' },
  { name: 'views-browser', file: 'scripts/test-spaces-views-browser.mjs' },
  // what exists only where two features meet: one paste, one menu row, one drop
  { name: 'together-browser', file: 'scripts/test-spaces-together-browser.mjs' },
  // who the People list says somebody is, and what can be done with their device, at 1440 and 390 wide
  { name: 'people-browser', file: 'scripts/test-spaces-people-browser.mjs' },
  // equations and inline maths in the built shell: / menu, typing, undo, ⇧⌘E
  { name: 'math-browser', file: 'scripts/test-spaces-math-browser.mjs' },
  // a Notion .zip dropped on the built shell, the report, one undo; a vault folder
  { name: 'import-browser', file: 'scripts/test-spaces-import-browser.mjs' },
  // a sealed space (identity seal or password) on the build:sealtest shell:
  // nothing readable in IndexedDB, no preview, neutral tab title, no notice
  { name: 'sealed-browser', file: 'scripts/test-spaces-sealed-browser.mjs' },
  // the html corpus on Chromium's parser, and paste/copy/cut in the built shell
  { name: 'paste-browser', file: 'scripts/test-spaces-paste-browser.mjs' },
  // copy a link to a block, paste it, follow it; the [[Page#^ picker; a
  // one-block embed — the built shell in Chromium, trusted input
  { name: 'blockrefs-browser', file: 'scripts/test-spaces-blockrefs-browser.mjs' },
  // Move to Trash, the panel, restore in place and one ⌘Z each, by trusted input
  { name: 'trash-browser', file: 'scripts/test-spaces-trash-browser.mjs' },
  // right-click menus with trusted input, and the accessibility tree, on the built shell
  { name: 'ctxmenu-browser', file: 'scripts/test-spaces-ctxmenu-browser.mjs' },
  { name: 'a11y-browser', file: 'scripts/test-spaces-a11y-browser.mjs' },
  // toggle headings and section folds driven with trusted input in the built
  // shell: fold by the chevron, reload, a fresh profile, find, links, ⌘⏎
  { name: 'toggle-headings-browser', file: 'scripts/test-spaces-toggle-headings-browser.mjs' },
  // .docx, .odt, .html and a Google Docs zip dropped on the built shell
  { name: 'word-import-browser', file: 'scripts/test-spaces-word-import-browser.mjs' },
  // present a page: where it splits into slides, and the follow-me token
  { name: 'present', file: 'scripts/test-spaces-present.ts' },
  // …and the show itself in the built shell (`--full` for every row)
  { name: 'present-browser', file: 'scripts/test-spaces-present-browser.mjs' },
  // a page as HTML and as .docx: hostile content escaped, the package's
  // structure, its ZIP read back two ways
  { name: 'export', file: 'scripts/test-spaces-export.ts' },
  // the same exports, and PNG/SVG of a board, triggered from the built shell's
  // own menus in Chromium, the downloads opened and measured
  { name: 'export-browser', file: 'scripts/test-spaces-export-browser.mjs' },
  // @tom ⏎, the chip, one-commit picks, the journal click and a reminder on a
  // mocked clock — the built shell in Chromium, trusted input
  { name: 'mentions-browser', file: 'scripts/test-spaces-mentions-browser.mjs' },
  // drives the BUILT shell in Chrome; self-skips outside CI without one
  { name: 'chrome',  file: 'scripts/test-spaces-chrome.ts' },
  { name: 'split',   file: 'scripts/test-spaces-split.ts' },
  { name: 'split-browser', file: 'scripts/test-spaces-split-browser.mjs' },
  // the typing run keeps the index only when a full rebuild would equal it
  { name: 'liveindex', file: 'scripts/test-spaces-liveindex.ts', bundle: true },
  // two people on one page: a caret kept by letter, undo that takes back only
  // my own step, in node; then real keys on two pages of one file (`--full`
  // for everything they can be in the middle of, `--fuzz`, `--long`)
  { name: 'remote-text', file: 'scripts/test-spaces-remote-text.ts', bundle: true },
  { name: 'remote-edit-browser', file: 'scripts/test-spaces-remote-edit-browser.mjs' },
  // with real files: a template, a dropped space or a copy never lands in
  // another file, and ⌘S takes what is being typed in any field with it
  { name: 'own-file-browser', file: 'scripts/test-spaces-own-file-browser.mjs' },
  // a damaged value is left out and named; the rest opens
  { name: 'sound', file: 'scripts/test-spaces-sound.ts', bundle: true },
  // how long the reader can read what a copy says after a reset
  { name: 'notice-browser', file: 'scripts/test-spaces-notice-browser.mjs' },
  // several people at random for long, over the real relay code: whose letter is gone
  { name: 'live-random', file: 'scripts/test-spaces-live-random.ts' },
  { name: 'typed-stands', file: 'scripts/test-spaces-typed-stands.ts' },
  // what a person wrote in a value that travels whole: at random, and where the note of it goes
  { name: 'ownwords', file: 'scripts/test-ownwords.ts' },
  { name: 'ownwords-file', file: 'scripts/test-ownwords-file.ts' },
  { name: 'typed-stands-browser', file: 'scripts/test-spaces-typed-stands-browser.mjs' },
  // words in a line somebody deleted unseen: shown to their writer, back with one click
  { name: 'lostwords', file: 'scripts/test-spaces-lostwords.ts' },
  { name: 'lost-words-browser', file: 'scripts/test-spaces-lost-words-browser.mjs' },
  { name: 'live-random-browser', file: 'scripts/test-spaces-live-random-browser.mjs' },
  // a harmful value in every place of a full space, and the same from a colleague or an import
  { name: 'values-browser', file: 'scripts/test-spaces-values-browser.mjs' },
  { name: 'values-from-browser', file: 'scripts/test-spaces-values-from-browser.mjs' },
  // the release link, the licence notices and the changelog's lead-ins
  { name: 'release', file: 'scripts/test-spaces-release.ts' },
  // a 5,000-page space in the built shell, against time budgets
  { name: 'perf-browser', file: 'scripts/test-spaces-perf-browser.mjs' },
]

// A rig that exists but is not listed here would never run locally, and the
// silence would look exactly like passing. Discovering the files and comparing
// is two lines; noticing the omission by eye, months later, is not.
const onDisk = readdirSync(join(root, 'scripts'))
  .filter((f) => /^test-spaces-.*\.(ts|mjs)$/.test(f))
  .map((f) => f.replace(/^test-spaces-/, '').replace(/\.(ts|mjs)$/, ''))
const missing = onDisk.filter((n) => !RIGS.some((r) => r.name === n))
if (missing.length) {
  console.error(`these spaces rigs exist but this runner does not list them: ${missing.join(', ')}`)
  console.error('Add them to RIGS (with bundle:true if node cannot load them directly).')
  process.exit(2)
}

// --- the manifest check ------------------------------------------------------
// A rig listed here but absent from the workflow runs locally and never in CI —
// the same silence from the other side. The workflow is read as TEXT on purpose:
// the rigs are invoked several different ways (plain, under a TZ loop, bundled
// through esbuild first), and every one of them names the file.
//
// REGISTRATION IS `--manifest`'s ENTIRE JOB AND NO PART OF THE FULL RUNNER'S,
// so it is asked only in that mode. Both halves of that sentence were wrong here
// once, and each wrong half had its own symptom:
//
//   * With no workflow to read, this printed a warning on stderr and then a
//     success line on stdout claiming all eight rigs were "registered in
//     .github/workflows/ci.yml" — naming the file it had just failed to find.
//     A mode that cannot see the workflow has not done half its job; it has done
//     none of it, so it fails.
//   * The check used to run BEFORE the argv parse, so an unregistered rig exited
//     2 in full-runner mode too — before a single rig ran. A bookkeeping gap
//     withheld all eight rigs from someone who asked for the rigs and never
//     mentioned CI, and told them about CI registration instead. Measured: zero
//     rig-output lines. Found by bento-team-home-ios.
// CI is several files (scripts/lib/ci-files.mjs); spaces' steps live in
// .github/actions/validate-spaces/action.yml, which ci.yml's validate job runs.
const WORKFLOW = '.github/workflows/ci.yml'
const WHERE = 'CI (.github/workflows/ + the validate actions they run)'
const argv = process.argv.slice(2)

if (argv.includes('--manifest')) {
  // The list must be live. If RIGS ever emptied, `unregistered` would be [] and
  // this mode would report a pass over nothing. The on-disk check above already
  // catches that from the other side (every file becomes unlisted), but only
  // while files exist — this makes the floor explicit rather than emergent.
  if (!RIGS.length) {
    console.error('RIGS is empty — this check would pass vacuously. That is the bug, not a pass.')
    process.exit(2)
  }
  if (!existsSync(join(root, WORKFLOW))) {
    console.error(`${WORKFLOW} not found, so registration cannot be checked — and checking it is`)
    console.error('the whole of what --manifest does. Run it from a full checkout.')
    process.exit(2)
  }
  const ci = ciText(root)
  const unregistered = RIGS.filter((r) => !ci.includes(r.file.replace(/^scripts\//, '')))
  if (unregistered.length) {
    console.error(`these spaces rigs are not registered in ${WHERE}: ${unregistered.map((r) => r.name).join(', ')}`)
    console.error('A rig nobody runs is not a rig. Add a step for each to .github/actions/validate-spaces/action.yml, or remove it from RIGS.')
    process.exit(2)
  }
  console.log(`manifest ok — ${RIGS.length} spaces rigs, all listed here and all registered in ${WHERE}`)
  process.exit(0)
}

const only = argv
const picked = only.length ? RIGS.filter((r) => only.includes(r.name)) : RIGS
const unknown = only.filter((n) => !RIGS.some((r) => r.name === n))
if (unknown.length) {
  console.error(`unknown rig(s): ${unknown.join(', ')}`)
  console.error(`known: ${RIGS.map((r) => r.name).join(' ')}`)
  process.exit(2)
}

let tmp = null
function bundled(file) {
  if (!existsSync(esbuild)) {
    console.error(`\nesbuild is missing at ${esbuild}`)
    console.error('This rig has to be bundled before node can load it. Run `npm install` in slides/ first.')
    process.exit(2)
  }
  tmp ??= mkdtempSync(join(tmpdir(), 'bento-spaces-rigs-'))
  const out = join(tmp, `${file.replace(/.*\//, '')}.mjs`)
  const r = spawnSync(esbuild, [file, '--bundle', '--platform=node', '--format=esm', `--outfile=${out}`],
    { cwd: root, encoding: 'utf8' })
  if (r.status !== 0) {
    console.error(r.stderr || r.stdout)
    return null
  }
  return out
}

function run(file, env) {
  const r = spawnSync(process.execPath, [file], { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8' })
  process.stdout.write(r.stdout ?? '')
  if (r.status !== 0) process.stderr.write(r.stderr ?? '')
  return r.status === 0
}

const failed = []
for (const rig of picked) {
  const target = rig.bundle ? bundled(rig.file) : rig.file
  if (!target) { failed.push(rig.name); console.log(`\n=== spaces/${rig.name} — DID NOT BUILD`); continue }
  for (const tz of rig.tzs ?? [null]) {
    console.log(`\n=== spaces/${rig.name}${tz ? ` — ${tz}` : ''}`)
    if (!run(target, tz ? { TZ: tz } : {})) failed.push(tz ? `${rig.name} (${tz})` : rig.name)
  }
}

if (tmp) rmSync(tmp, { recursive: true, force: true })

console.log('')
if (failed.length) {
  console.log(`FAILED: ${failed.join(', ')}`)
  process.exit(1)
}
console.log(`all spaces rigs passed (${picked.map((r) => r.name).join(', ')})`)
