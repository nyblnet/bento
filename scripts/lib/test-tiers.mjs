// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The test tiers: which CI steps the quick check runs (fast), which the sweep
// adds (full), and which run only with --deep.
//
//   fast   node scripts/check.mjs --affected: the steps a diff reaches, nearest
//          first, inside the time budget. The default for every step.
//   full   node scripts/sweep.mjs (and check.mjs with no --affected): fast plus
//          every entry below marked full.
//   deep   check.mjs --deep: everything, including what needs a toolchain the
//          release machine lacks (Linux desktop packages, Windows, an Android
//          SDK). A full check lists every deep step it did not run as NOT RUN.
//
// The tiers nest (deep ⊃ full ⊃ fast). A step is in the slowest tier any
// explicit entry gives it; with no explicit entry, a rule applies (below); with
// no rule, it is fast. Every entry says why it is not in the faster tier.
//
// THE RULES. A fast step that takes over 5 s on GitHub's runner moves to full
// with a line saying so. Runs on more than one browser engine are full. Never delete or weaken a test to get the quick check green: move it
// here, with its reason, and the sweep keeps running it.
//
// `pin: true` marks a released-surface invariant: when the diff reaches it, the
// quick check runs it whatever its distance and whatever the budget says. These
// are why shipped files do not brick (docs/PLATFORM.md).
//
// `alone: true` (release and full checks): the step runs by itself after every
// other step, because it times something a busy machine slows down.
//
// `sweepEnv` raises a step's depth in the sweep only (more seeds, more steps);
// the quick check runs it as CI's step text says.
//
// Matching: `rig` is a glob on a script the step runs (its basename), `args` a
// regular expression on the step's run text, `job` one on its job id, `needs`
// a provider it needs (browser, build:<app>, ...).

export const TIERS = ['fast', 'full', 'deep']

/** @typedef {{ rig?: string, args?: RegExp, job?: RegExp, tier: 'fast'|'full'|'deep', why: string, pin?: boolean, sweepEnv?: Record<string,string> }} Entry */

/** @type {Entry[]} */
export const ENTRIES = [
  // ---- released-surface invariants: pinned in the quick check
  { rig: 'shell-gate.mjs', tier: 'fast', pin: true, why: 'the splice contract every frozen updater relies on; release.mjs runs the same gate before signing' },
  { rig: 'test-sync.ts', tier: 'fast', pin: true, why: 'CRDT convergence: 300 seeds here, 3000 in the sweep; the whole-value-set fuzz (actors above "h") 60 here, 600 in the sweep', sweepEnv: { SEEDS: '3000', TIE_SEEDS: '600' } },
  { rig: 'test-sync-equiv.ts', tier: 'fast', pin: true, why: 'CRDT baseline vs candidate byte for byte; deeper in the sweep', sweepEnv: { SEEDS: '1000' } },
  { rig: 'test-sync-spaces.ts', tier: 'fast', pin: true, why: 'spaces under the shared CRDT; deeper in the sweep', sweepEnv: { SEEDS: '1000' } },
  { rig: 'test-sync-type.ts', tier: 'fast', pin: true, why: 'type under the shared CRDT; deeper in the sweep', sweepEnv: { SEEDS: '1000' } },
  { rig: 'test-preview.ts', tier: 'fast', pin: true, why: 'the static preview\'s escapes and its remover ordering, written into every save' },
  { rig: 'test-savepurpose.ts', tier: 'fast', pin: true, why: 'which save path writes what: the plaintext-to-disk guards' },
  { rig: 'test-doc-layout.ts', tier: 'fast', pin: true, why: 'the saved document layout and its escapes' },
  { rig: 'test-body-seal.ts', tier: 'fast', pin: true, why: 'the one "body is sealed" predicate every plaintext guard asks' },
  { rig: 'test-gate1.ts', tier: 'fast', pin: true, why: 'the shared gate-1 verifier against the conformance corpus' },
  { rig: 'test-release-history.ts', tier: 'fast', pin: true, why: 'the signed release history only grows' },
  { rig: 'test-packs.ts', tier: 'fast', pin: true, why: 'language packs: the signature and hash-pin chain' },

  // ---- typechecks: the quick check's tsc for every project the diff reaches
  { args: /(?:^|\s)(?:\S*\/)?tsc\s+(?:-b|-p)\b/, tier: 'fast', why: 'the typecheck of a project the diff reaches (slides takes about 6 s on CI; the build would run it anyway)' },

  // ---- the check's own rigs: they name Playwright as data, never launch it
  { rig: 'test-ci-registered.ts', tier: 'fast', why: 'every rig is run by CI and in one tier; it imports the planner, whose text names Playwright' },
  { rig: 'test-check.mjs', tier: 'full', why: 'the planner, tiers, cache, sweep gate, release scope, prerequisites and step time limits, against scratch repositories: 29 to 44 s in the quick check (git in throwaway repos, a YAML parse per plan, real-time limit rows); it is release machinery, so every release check runs it' },
  { rig: 'test-well-known.ts', tier: 'full', why: 'the passkey association files: 5.8 s here (each check runs the script on a throwaway copy)' },

  // ---- the headless loads: one browser boot per app, when its shell is built
  { rig: 'test-slides-save-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for slides: boots the built shell and saves (4 s)' },
  { rig: 'test-spaces-save-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for spaces: boots and saves (4 s)' },
  { rig: 'test-dash-lambda.ts', tier: 'fast', why: 'LET/LAMBDA/array-shaping answers and the .xlsx _xlfn spelling: pure engine, under a second' },
  { rig: 'test-dash-finance-date-fns.ts', tier: 'fast', why: 'the finance/date/regression pack against Excel\'s documented answers, and the HYPERLINK address check: pure engine, under a second' },
  { rig: 'test-dash-hyperlink-browser.mjs', tier: 'full', why: 'one headless boot typing eight HYPERLINK formulas and clicking each refused one four ways: 15 s here, over the 5 s fast budget; test-dash-finance-date-fns.ts holds the safeLink refusal table in the fast tier' },
  { rig: 'test-dash-lambda-browser.mjs', tier: 'fast', why: 'one headless boot typing nine formulas into the built shell (about 4 s); entry is where an empty argument used to be refused' },
  { rig: 'test-dash-perf-browser.mjs', tier: 'full', alone: true, why: 'times large-sheet paths in a browser (about 25 s here: builds and boots three 200k to 500k-cell workbooks); its budgets are generous but it times what a busy machine slows' },
  { rig: 'test-dash-unshared-browser.mjs', tier: 'full', why: 'drives a browser (about 70 s here): some 50 page loads, because each saved file is reopened as a stranger would. The rules are fast rows in test-dash-share-dirty.ts' },
  { args: /test-dash-sync-apart\.ts\s*$/, tier: 'full', why: 'waits for real relay code at the pace its limits allow (about 9 s here); the random lives run in the quick check (--lives)', sweepEnv: { SEEDS: '4000' } },
  { rig: 'test-dash-words-browser.mjs', tier: 'full', why: 'drives a browser (about 10 s here): every button that writes a file, and the crash backup. The rules are fast rows in test-dash-words.ts' },
  { rig: 'test-dash-sheetchart.ts', tier: 'fast', why: 'charts from cells, node only (about 3 s here)' },
  { rig: 'test-dash-sheetchart-browser.mjs', tier: 'full', why: 'drives a browser (about 25 s here): ten page loads, one of 100,000 cells. The rules are fast rows in test-dash-sheetchart.ts' },
  { rig: 'test-dash-excel-docs.ts', tier: 'fast', why: 'every function against Microsoft\'s own examples, node only (about 1 s here)' },
  { rig: 'test-dash-corrected.ts', tier: 'fast', why: 'corrected dataset cells in everything that reads the column, node only (about 1 s here)' },
  { rig: 'test-dash-excelresults-browser.mjs', tier: 'full', why: 'drives a browser (about 12 s here). The answers are fast rows in test-dash-excel-docs.ts' },
  { rig: 'test-dash-restore.ts', tier: 'fast', why: 'work restored after a crash, whole windows against the real relay code (about 12 s here, nearly all of it waiting for frames)' },
  { rig: 'test-dash-restore-browser.mjs', tier: 'full', why: 'drives a browser (about 20 s here), waiting out the backup delay for each crash. The rules are fast rows in test-dash-restore.ts' },
  { rig: 'test-dash-sync-large.ts', tier: 'full', why: 'sends up to 6 MB per person through the real relay code at the pace its limits allow (about 16 s here, nearly all of it waiting)' },
  { rig: 'test-dash-open-any-browser.mjs', tier: 'full', why: 'drives a browser (about 15 s here): 24 page loads, one per damaged or unusual workbook, as a file and through loadDoc' },
  { rig: 'test-dash-together.ts', tier: 'fast', why: 'dash features that share a cell or a formula, node only (under 1 s)' },
  { rig: 'test-dash-together-browser.mjs', tier: 'full', why: 'drives a browser (about 8 s here): dash features drawn in one cell, tables against merges and protection' },
  { rig: 'test-dash-outline.ts', tier: 'fast', why: 'the dash outline model (Data ▸ Group) in node, no browser (0.3 s)' },
  { rig: 'test-dash-outline-browser.mjs', tier: 'full', why: 'drives a browser (about 5 s here): grouping, collapsing and level buttons on a spreadsheet, measured with getBoundingClientRect' },
  { rig: 'test-dash-gate-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for dash: boots behind its gate (2 s)' },
  { rig: 'test-dash-numfmt.ts', tier: 'fast', why: 'Excel number-format codes against TEXT(), in node with no browser (under 1 s)' },
  { rig: 'test-dash-numfmt-browser.mjs', tier: 'full', why: 'drives a browser (about 5 s here): the cell panel\'s Custom… code, its live preview and the painted colour' },
  { rig: 'test-dash-xlsx-grid.ts', tier: 'fast', why: 'xlsx worksheets as spreadsheets, import and export round trip, size guards: about 2.5 s alone (most of it the 200,001-cell guard, written stored rather than deflated to keep it there)' },
  { rig: 'test-dash-xlsx-grid-browser.mjs', tier: 'full', why: 'a browser rig beyond dash\'s one headless load: Import Excel lands a spreadsheet whose =SUM recomputes after an edit, then exports it (3 s alone, 6.7 s in a loaded quick check). The import and export themselves are in test-dash-xlsx-grid.ts (fast)' },
  { rig: 'test-dash-merge.ts', tier: 'fast', why: 'dash merged cells in node (under 1 s): the model, the merge patches, formulas reading covered cells as empty, and the previous build keeping `merges` through a save' },
  { rig: 'test-dash-merge-browser.mjs', tier: 'full', why: 'drives a browser (about 6 s here): merged-cell geometry, selection, arrows, typing, undo and a scrolled-off anchor in the built shell; the rules are fast rows in test-dash-merge.ts' },
  { rig: 'test-dash-placedgrid.ts', tier: 'fast', why: 'placed-table paint and write decisions in node, no browser (0.7 s here)' },
  { rig: 'test-dash-tableize.ts', tier: 'fast', why: 'Format as table / Convert to range decisions in node, no browser (under a second here)' },
  { rig: 'test-dash-tableize-browser.mjs', tier: 'full', why: 'a browser rig beyond dash\'s one headless load: about 5 s here (a typed block, dialogs, undo/redo). Every decision it draws from is a fast row in test-dash-tableize.ts' },
  { rig: 'test-dash-placedgrid-browser.mjs', tier: 'full', why: 'a browser rig beyond dash\'s one headless load: 7 s here (a 100k-row table placed and scrolled, two loads, an Insert dialog). Every decision it draws from is a fast row in test-dash-placedgrid.ts' },
  { rig: 'test-dash-galleryform-browser.mjs', tier: 'full', why: 'a browser rig beyond dash\'s one headless load: gallery and form views driven by mouse and keyboard (about 8 s here). The settings and Submit rules themselves are in test-dash-galleryform.ts (fast)' },
  { rig: 'test-dash-views-browser.mjs', tier: 'full', why: 'a browser rig beyond dash\'s one headless load: table views driven by mouse and keyboard (about 8 s here). The view rules themselves are in test-dash-views.ts (fast)' },
  { rig: 'test-dash-fnhint.ts', tier: 'fast', why: 'pure text rows for in-cell formula help (autocomplete, argument index, F4), no DOM (under 0.2 s)' },
  { rig: 'test-dash-fnassist-browser.mjs', tier: 'full', why: 'drives a browser (about 4 s): the function list, tooltip and F4 in the cell and the formula bar; every text rule it exercises is a fast row in test-dash-fnhint.ts' },
  { rig: 'test-dash-sqlpanel.ts', tier: 'fast', why: 'node only, under 1 s: the SQL panel\'s completion and error position, the live derived table, its one-patch create and its write refusal' },
  { rig: 'test-dash-sqlpanel-browser.mjs', tier: 'full', why: 'drives a browser (about 8 s, two page loads): the SQL panel by real keystrokes; its rules are fast rows in test-dash-sqlpanel.ts' },
  { rig: 'test-dash-goalseek-browser.mjs', tier: 'full', why: 'a browser rig beyond dash\'s one headless load: Goal Seek driven through the Data menu and dialog, about 5 s here; the solver and workbook rows are in test-dash-goalseek.ts (fast)' },
  { rig: 'test-dash-storypresent-browser.mjs', tier: 'full', why: 'the story presenter and its audience pop-up, one file:// load plus the stray-key and Tab rows: about 7 s here, over the fast budget; the notes-never-reach-the-audience and presenting-mutates-nothing guards' },
  { rig: 'test-dash-storypresent.ts', tier: 'fast', why: 'pure node, well under a second: speaker-notes round trip and the presenting key table' },
  { rig: 'test-dash-starter-browser.mjs', tier: 'full', why: 'a browser rig beyond dash\'s one headless load: about 15 page loads (three timed boots, then the tour measured in all nine locales), roughly 45 s here; the starter\'s numbers and size are in test-dash-starter.ts (fast)' },
  { rig: 'test-dash-dedupe.ts', tier: 'fast', why: 'Remove duplicates / Trim whitespace decisions in node, no browser (under 1 s)' },
  { rig: 'test-dash-dedupe-browser.mjs', tier: 'full', why: 'drives a browser (about 4 s here, one page): the dialog, the banner and undo on both sheet kinds; every decision is a fast row in test-dash-dedupe.ts' },
  { rig: 'test-dash-namebox.ts', tier: 'fast', why: 'named ranges UX rules, Name Box grammar and per-entry name sync, in node (about 1 s)' },
  { rig: 'test-dash-namebox-browser.mjs', tier: 'full', why: 'drives a browser through the Name Box and Name Manager (about 8 s); its rules are fast rows in test-dash-namebox.ts' },
  { rig: 'test-type-boot-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for type (3 s)' },
  { rig: 'test-talk-boot-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for talk: boots from file://, posts, reopens its saved copy (2 s)' },
  { rig: 'test-form-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for form: boots the built shell, fills a form copy and imports the sealed response (4 s)' },
  { rig: 'test-draw-boot-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for draw: boots the built shell, saves and reopens (about 3 s)' },
  { rig: 'test-form-browser.mjs', args: /\s--collector\b/, tier: 'full', why: 'the collector\'s slow rows: several windows over one file, a 5,000-response file, and saves that do not finish (about 40 s); the fast step keeps one two-window row' },
  { rig: 'test-form-password-browser.mjs', tier: 'full', why: 'a browser rig beyond form\'s one headless load: the password gate, encrypted saves and the plain form copy, with two 3 s waits on the recovery snapshot (9 s)' },

  { rig: 'test-share-opt-in-browser.mjs', tier: 'full', why: 'about 100 s: three built apps, a fresh browser for each file every Save and Share button writes. The rule itself is in test-share-opt-in.ts (fast)' },
  { rig: 'test-slides-brand-browser.mjs', tier: 'full', why: 'about 33 s here: fourteen page loads (old files with markup or a malformed brand, sync ops, light and dark, save and reopen) and the inspector driven through the file picker. The rules themselves are in test-slides-brand.ts (fast)' },
  { rig: 'test-mail-boot-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for mail, its only one: starts the built shell and opens a hostile message' },
  { rig: 'test-mail-reader-browser.mjs', tier: 'full', why: 'every reader row, on two engines; it took 7 s on CI with fewer rows' },
  { rig: 'test-mail-calendar-browser.mjs', tier: 'full', why: 'the calendar view driven by hand: about 8 s here (including any wait for a test slot), and only a calendar change reaches what it guards' },
  { rig: 'test-mail-cache-browser.mjs', tier: 'full', why: 'two engines, a browser started twice on a disk profile, a 5 s wait for a clear another tab holds up, and 10,000 timed writes' },
  { rig: 'test-dash-presence-browser.mjs', tier: 'full', why: 'two live dash pages over one channel, sorting, switching sheets and following (about 13 s here). The presence gate, throttle and no-doc-write rows are in test-dash-presence.ts (fast)' },
  { rig: 'test-dash-presence.ts', tier: 'fast', why: 'pure presence validation plus two node sessions over BroadcastChannel (about 1 s)' },
  { rig: 'test-mail-outgoing-browser.mjs', tier: 'full', why: 'two engines; every way out of mail driven by hand. The exact check itself is in test-mail-grants.ts (fast)' },
  { rig: 'test-mail-invite-browser.mjs', tier: 'full', why: 'two engines; the card clicked by hand. The rules are in test-mail-invite.ts (fast)' },
  { rig: 'test-dash-links-browser.mjs', tier: 'full', why: 'a dash browser rig beyond its one headless load: two tables driven through the link picker, rollup form and star clicks (about 10 s here). The rules are in test-dash-links.ts (fast)' },
  { rig: 'test-dash-links.ts', tier: 'fast', why: 'the field kinds\' data model and kind changes, no browser (0.6 s)' },
  { rig: 'test-dash-links-oldshell.ts', tier: 'fast', why: 'format additivity for field kinds against two archived dash trees (1.4 s with the refs present)' },
  { rig: 'test-dash-cf-icons.ts', tier: 'fast', why: 'conditional-formatting thresholds (icon sets, top N%, dates) and their .xlsx round trip: pure node, under a second' },
  { rig: 'test-dash-cf-icons-browser.mjs', tier: 'full', why: 'a browser rig beyond dash\'s one headless load: four page loads of the built shell measuring icon svgs and top-10% fills (about 3 s). The thresholds themselves are in test-dash-cf-icons.ts (fast)' },
  { rig: 'test-mail-sanitize-browser.mjs', tier: 'full', why: 'about 17 s here: one page per attack, more than a hundred, so a load cannot be hidden by the next' },

  // ---- convergence rigs with a deeper sweep
  { rig: 'test-dash-sheetsync.ts', tier: 'fast', why: 'dash sheet add/delete/reorder convergence (0.5 s at 40 seeds); deeper in the sweep', sweepEnv: { SEEDS: '400', ACTORS: '4', STEPS: '250' } },

  // ---- platforms: what only a GitHub runner of another kind can run
  { job: /^home-desktop-/, tier: 'deep', why: 'needs Linux with WebKitGTK, TPM and keyring packages (apt), or Windows: the release Mac has neither, so the full check lists it NOT RUN' },
  { job: /^home-android-/, tier: 'deep', why: 'needs Java and the Android SDK (Gradle), absent on the release Mac today: listed NOT RUN until it has them' },
  { job: /^home-ios-/, tier: 'full', why: 'Xcode, Swift and the iOS simulator: macOS only, 8 to 19 min a job' },
  { args: /BENTO_BROWSER=firefox|\s--firefox\b/, tier: 'deep', why: 'Playwright\'s Firefox does not launch on the sweep\'s Mac (macOS 27: launch timeout after sandbox_extension_issue_file_to_process, Operation not permitted; measured 2026-11-28, with and without the agent sandbox); listed NOT RUN; the WebKit and Chromium runs of the same rigs are full' },

  { args: /BENTO_BROWSER=(?:webkit|firefox)|\s--(?:webkit|firefox)\b/, tier: 'full', why: 'a second browser engine' },

  // ---- over 5 s on GitHub's runner (CI run of c5aa4b91, 2026-11-28)
  { rig: 'test-dash-sheetsync-browser.mjs', tier: 'full', why: 'about 6 s here: two pages of one built file meeting on the BroadcastChannel, with settle waits between sheet adds, deletes, reorders and undos. The convergence rows themselves are in test-dash-sheetsync.ts (fast)' },
  { rig: 'test-spaces-chrome.ts', tier: 'full', why: '116 s: spaces chrome in a real browser, every surface' },
  { rig: 'test-home-web-build.mjs', tier: 'full', why: '65 s: builds home/web several ways' },
  { rig: 'test-home-web.mjs', tier: 'full', why: '50 s: home/web in a browser' },
  { rig: 'test-home-bridge.ts', tier: 'full', why: '31 s: the host bridge end to end' },
  { rig: 'test-home-web-offline.mjs', tier: 'full', why: '25 s: home/web offline in a browser' },
  { rig: 'test-home-web-identity.mjs', tier: 'full', why: '88 s here (Chromium; Chrome the same again): the bento/id agent and the identity port in a browser, with the real sign-in host' },
  { rig: 'test-home-served-bytes.mjs', tier: 'full', why: '11 s on a Mac (a real WKWebView, two swiftc builds of the gate-1 port); a 0.1 s skip on the ubuntu runner, so its Swift rows run in home-ios-swift and at the release check' },
  { rig: 'test-home-web-host.mjs', tier: 'full', why: '25 s (Chromium; WebKit 51 s): the library-host security rows in a browser' },
  { rig: 'test-home-web-kill-drill.mjs', tier: 'full', why: '26 s (Chromium; WebKit 25 s): the D5(c) kill-switch drill, infecting a browser on purpose' },
  { rig: 'test-directory-browsers.ts', tier: 'fast', why: 'browser certificates in the directory (4.4 s alone here, 9.6 s inside a local quick check beside nine others; no browser), with the A8 renewal refusals a peer\'s 24-hour revocation bound rests on (section 5b)' },
  { rig: 'test-id-origins.mjs', tier: 'fast', why: 'a static read of every copy of bento/id\'s origins (0.25 s, no browser), with a planted bad input per rule' },
  { rig: 'test-id-local-e2e.mjs', tier: 'full', why: '351 s here: builds slides and bento/home, runs the directory under wrangler dev (restarted for each clock jump) and three browsers through setup, sign-in, a live deck and a deletion' },
  { rig: 'test-home-web-live.mjs', tier: 'full', why: '13 s here (Chromium; WebKit 15 s): bento/home\'s --live build, real and routed sockets in a browser' },
  { rig: 'test-home-web-writeback.mjs', tier: 'full', why: '76 s here (Chromium; WebKit and Firefox in home-web-writeback-engines): bento/home stage 2 saving through a real handle in a browser' },
  { rig: 'test-home-web-apex-crawl.mjs', tier: 'fast', why: 'a static crawl of site-src for anything that moves a person into home.bento.page without a click (under 1 s, no browser), with a planted bad input per rule' },
  { rig: 'test-sync-session.ts', tier: 'full', why: '20 s: the sync session over many seeded schedules' },
  { rig: 'test-bento-check.ts', tier: 'full', why: '18 s: the bento-check CLI against built shells' },
  { rig: 'test-seal-gate.mjs', tier: 'full', why: '16 s: builds the sealed test shell first' },
  { rig: 'test-webext-id.ts', tier: 'full', why: '15 s: the extension\'s identity agent end to end' },
  { rig: 'test-release-channel.mjs', tier: 'full', why: '12 s: rehearses release.mjs with a throwaway key; the sweep a release needs runs it' },
  { rig: 'test-convert.ts', tier: 'full', why: '12 s: PowerPoint round trips' },
  { rig: 'test-stage0-probes.mjs', tier: 'full', why: '10 s: the stage-0 probe pages against a local server' },
  { rig: 'test-media-autoplay.ts', tier: 'full', why: '9 s: media playback across slide changes' },
  { rig: 'test-browser-guard.mjs', tier: 'full', why: '9 s: kills browsers on purpose' },
  { rig: 'test-directory-roster.ts', tier: 'full', why: '9 s: the directory roster over its full matrix' },
  { rig: 'test-directory-g-rows.ts', tier: 'full', why: '7 s here: security\'s option-G rows on the real directory, among them 17 browser keys renewed to their 7-day cap' },
  { rig: 'test-shell-standalone.mjs', tier: 'full', why: '9 s: every app\'s shell in a browser' },
  { rig: 'test-dash-recordcard.ts', tier: 'fast', why: 'the record card\'s editor mapping and its write parity with the grid editor: under 1 s, no browser' },
  { rig: 'test-dash-recordcard-browser.mjs', tier: 'full', why: '8 s here: five page loads of the built dash shell driving the record card by keyboard and mouse; the parity rules are in test-dash-recordcard.ts (fast)' },
  { rig: 'test-sync-large.ts', tier: 'full', alone: true, why: '45 s: whole sessions encrypting and sending 2 MB changes through the real relay code; it waits on the clock, so alone in the release check' },
  { rig: 'test-sync-spaces-session.ts', tier: 'full', why: '9 s: spaces over the sync session, many schedules' },
  { rig: 'test-spaces-mentions.ts', tier: 'full', why: '8 s: mentions across every page shape' },
  { rig: 'test-spaces-trail.ts', tier: 'full', why: '5 s: bundled, then run in four time zones' },
  { rig: 'test-slides-morph-config.ts', tier: 'fast', why: 'morph settings and the blueprint tray in node, no browser (under 0.1 s after a 1 s esbuild bundle): the gate, schema, compact and CRDT rows for el.morph, and the tray and paths-duration rules' },
  { rig: 'test-dash-palette.ts', tier: 'fast', why: 'the command palette\'s registry and matcher in node, no browser (0.3 s): every route lands on a real door, every label is in every catalog' },
  { rig: 'test-dash-palette-browser.mjs', tier: 'full', why: 'drives a browser (about 14 s here): four page loads, the palette run through freeze, insert sheet, find, a greyed row, Escape, an open cell edit and the offline Go live gate; its routes and matching are fast rows in test-dash-palette.ts' },
  { rig: 'test-dash-pagesetup.ts', tier: 'fast', why: 'dash page setup in node, no browser (about 1 s): the field read as untrusted, the printout markup it drives, the Excel header/footer codes and the xlsx mapping' },
  { rig: 'test-dash-pagesetup-browser.mjs', tier: 'full', why: 'drives a browser (about 12 s here): seven print jobs through the real dialog printed to PDF and read back page by page. The rules are in test-dash-pagesetup.ts (fast)' },
  { rig: 'test-slides-morph-tray-browser.mjs', tier: 'full', why: 'drives a browser (about 15 s here): the removed tray measured mid-morph on the starter deck, a looping morph stopped by slide change, Esc and reduced motion, a 600-line morph with paths timed; its layout and duration rules are fast rows in test-slides-morph-config.ts' },
  { rig: 'test-dash-chart-kinds.ts', tier: 'fast', why: 'dash chart types to charts-lite options and back in node, no browser (0.2 s): area, donut, combo, the secondary axis, and an unknown kind kept and drawn as columns' },
  { rig: 'test-dash-chart-kinds-browser.mjs', tier: 'full', why: 'drives a browser (about 8 s here): area, donut, combo and a secondary axis made from a selection and measured in the kernel\'s SVG, with undo and a save and reopen; the mapping itself is fast rows in test-dash-chart-kinds.ts' },
  { rig: 'test-dash-protect.ts', tier: 'fast', why: 'dash protected sheets and ranges in node, no browser (about 1 s): every patch op guarded or exempt through a real Store, plus CRDT rows' },
  { rig: 'test-dash-protect-browser.mjs', tier: 'full', why: 'drives a browser (about 18 s here): typing, paste, Delete, the panel and both dialogs on the built shell; the op-by-op guard table is fast in test-dash-protect.ts' },
  // measured in the quick check itself, four steps at once on the runner (2026-11-28)
  { rig: 'test-tray-index.mjs', tier: 'full', why: '31 to 43 s in the quick check on the runner (4 s alone): builds and indexes a tray of real shells' },
  { rig: 'test-tray-releases.mjs', tier: 'full', why: '20 to 29 s in the quick check on the runner (5 s alone)' },
  // measured in #1007's quick check on the runner (2026-11-28)
  { rig: 'test-identity.ts', tier: 'full', why: '7.3 s in a kernel change\'s quick check on the runner (4 s alone): the identity agent contract over every host shape' },
  { rig: 'test-sync-vouch.ts', tier: 'full', alone: true, why: '36 s (the full-room re-send rows wait for silence, the edit-pacing rows add 5 s and the notice, hello and held-frame rows 7 s more; it was 5 s before them), and its row "a q-stamped op batch is applied" failed once under parallel load (7 of 7 alone): full, and alone in the release check' },
  // A released-surface invariant the quick check could not keep (2026-11-28): its hidden-tab
  // timing row ("the splash is gone within 50 ms of the mount") measured 5 to 12 ms in every
  // sequential CI run and when run first on the runner, but 51 to 164 ms inside the quick
  // check (hidden mount 0.8 to 1.2 s against 0.4 s), whether run last and alone, first and
  // alone, or after a Chrome warm-up. Cause not found. The splice gate (pinned) still checks
  // every built shell per change; this rig runs in the sweep a release requires.
  // ---- dash: Excel's keys (2026-12-21)
  { rig: 'test-dash-excelkeys.ts', tier: 'fast', why: 'the Excel-key rules (AutoSum range, fill-handle reach, named series, ⌘arrow and ⌘End) as pure functions: under 0.2 s, no browser' },
  { rig: 'test-dash-excelkeys-browser.mjs', tier: 'full', why: '21 s here: five fresh page loads driving every Excel key and fill-handle drag with trusted input on both sheet kinds; the rules themselves are fast rows in test-dash-excelkeys.ts' },
  // dash cell checkboxes and dropdown chips (2026-12-21)
  { rig: 'test-dash-checkcell.ts', tier: 'fast', why: 'dash checkbox value semantics, the additive `check` field and its CRDT race, in node with the stub DOM (under 1 s)' },
  { rig: 'test-dash-checkcell-browser.mjs', tier: 'full', why: 'drives a browser against the built dash shell (about 5 s with the boot): the click, Space and Alt+Down gestures; the rules themselves are fast rows in test-dash-checkcell.ts' },
  // dash comment threads (2026-12-21)
  { rig: 'test-dash-comment-oldbuild.ts', tier: 'fast', why: 'comment convergence with a real older build in the room, node only (about 2 s)', sweepEnv: { SEEDS: '600' } },
  { rig: 'test-dash-comment-threads.ts', tier: 'fast', why: 'thread ops, hostile @mention names and the comment CRDT races in node, no browser (under 1 s; SEEDS deepens it in the sweep)', sweepEnv: { SEEDS: '1500' } },
  { rig: 'test-dash-comment-threads-browser.mjs', tier: 'full', why: 'drives a browser (7 s here): comment, Shift+F2, the @ picker, edit, resolve and the Comments panel filters in the built shell. The rules are in test-dash-comment-threads.ts (fast)' },
  { rig: 'test-shell-loader.ts', tier: 'full', alone: true, why: 'its 50 ms hidden-tab splash timing fails inside the quick check on the runner (51 to 164 ms; 5 to 12 ms run alone); the release check runs it, alone' },
  { rig: 'test-dash-sparkline.ts', tier: 'fast', why: 'SPARKLINE option parsing, scaling maths, colour allowlist and xlsx export in node, no browser (0.6 s here)' },
  { rig: 'test-dash-sparkline-browser.mjs', tier: 'full', alone: true, why: 'drives a browser (about 12 s here: five page loads, one a 1000-sparkline sheet and one a 200,000-value series) and times scroll repaints against a baseline, which a busy machine skews: alone in the release check. The maths and the colour rules are fast rows in test-dash-sparkline.ts' },
  { rig: 'test-dash-flashfill.ts', tier: 'fast', why: 'Flash Fill\'s 41-case corpus, refusals and both sheet kinds through a Store, in node (0.3 s)' },
  { rig: 'test-dash-flashfill-browser.mjs', tier: 'full', why: 'drives a browser (about 10 s here): ctrl+E on a spreadsheet and the Data menu on a dataset, measured in the built shell; the engine\'s rows are fast in test-dash-flashfill.ts' },
  { rig: 'test-dash-pivot-showas.ts', tier: 'fast', why: 'pivot Show Values As, date grouping, sort and Top N against hand-computed Excel answers: pure node, under 1 s' },
  { rig: 'test-dash-pivot-showas-browser.mjs', tier: 'full', why: 'drives the pivot field editor in a browser (about 13 s here: two page loads and a save); the numbers it reaches are held in test-dash-pivot-showas.ts (fast)' },
  { rig: 'test-dash-cellhistory.ts', tier: 'fast', why: 'dash cell history and Show changes decisions in node, no browser (under 1 s): the timeline diff, the register-to-presence mapping on the real CRDT, and the change marks' },
  { rig: 'test-dash-cellhistory-browser.mjs', tier: 'full', why: 'drives a browser (8 s alone): eight forced autosave versions (four text, four entries whose format is part of what was typed), two tabs on one file, Version history and the grid marks; its decisions are fast rows in test-dash-cellhistory.ts' },
]

/**
 * Jobs whose steps share one device or one build folder, so even the release
 * check (which otherwise runs every step side by side) runs them in CI's order,
 * one at a time: the iOS simulator rigs drive one booted simulator, and run
 * side by side test-home-snapshot-cover lost its cover check (measured
 * 2026-11-28; it passes run in order).
 */
export const SEQUENTIAL_JOBS = [
  { job: /^home-ios-/, why: 'one simulator and one Xcode derived-data folder' },
]

/** Rules, for steps no entry names. */
export const RULES = [
  { needs: 'browser', tier: 'full', why: 'drives a browser: the quick check boots one shell per built app (the headless loads above); the rest is the sweep\'s' },
]

const globRe = (g) => new RegExp('^' + g.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/\{([^}]+)\}/g, (_, a) => `(?:${a.split(',').join('|')})`) + '$')
const rank = (t) => TIERS.indexOf(t)

/** Does `e` name step `s`? */
export function entryMatches(e, s) {
  if (e.rig && !s.scripts.some((p) => globRe(e.rig).test(p.split('/').pop()))) return false
  if (e.args && !e.args.test(s.run)) return false
  if (e.job && !e.job.test(s.job)) return false
  return !!(e.rig || e.args || e.job)
}

/** A step's tier: { tier, why, pin, sweepEnv, entries } (needs `step.needs` for the rules). */
export function matchTier(s, entries = ENTRIES, rules = RULES) {
  const hits = entries.filter((e) => entryMatches(e, s))
  if (hits.length) {
    const top = hits.reduce((a, b) => (rank(b.tier) > rank(a.tier) ? b : a))
    return { tier: top.tier, why: top.why, pin: hits.some((e) => e.pin) && top.tier === 'fast', alone: hits.some((e) => e.alone), sweepEnv: Object.assign({}, ...hits.map((e) => e.sweepEnv ?? {})), entries: hits }
  }
  const rule = rules.find((r) => (s.needs ?? []).includes(r.needs))
  if (rule) return { tier: rule.tier, why: rule.why, pin: false, sweepEnv: {}, entries: [], rule: true }
  return { tier: 'fast', why: '', pin: false, sweepEnv: {}, entries: [] }
}

/** Is `tier` within a run of `runTier`? */
export const inTier = (tier, runTier) => rank(tier) <= rank(runTier)
