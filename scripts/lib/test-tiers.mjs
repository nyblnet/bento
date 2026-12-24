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
  { rig: 'test-draw-sync.ts', tier: 'fast', why: 'draw under the shared CRDT and its store\'s remote path: 40 seeds and two in-process tabs in about 3 s; deeper in the sweep', sweepEnv: { DRAW_SYNC_SEEDS: '400' } },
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
  { rig: 'test-draw-excalidraw.ts', tier: 'fast', why: 'pure node, well under a second: the Excalidraw reader\'s mapping, losses and hostile inputs' },

  { rig: 'test-draw-keylink.ts', tier: 'fast', why: 'pure functions of a page (the keyboard connect order, its arrows, the words said), a seeded 300-page fuzz: well under a second' },

  // ---- the headless loads: one browser boot per app, when its shell is built
  { rig: 'test-slides-save-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for slides: boots the built shell and saves (4 s)' },
  { rig: 'test-spaces-save-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for spaces: boots and saves (4 s)' },
  { rig: 'test-dash-gate-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for dash: boots behind its gate (2 s)' },
  { rig: 'test-type-boot-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for type (3 s)' },
  { rig: 'test-talk-boot-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for talk: boots from file://, posts, reopens its saved copy (2 s)' },
  { rig: 'test-form-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for form: boots the built shell, fills a form copy and imports the sealed response, then drives Results (charts, filter, Individual, print emulation) through its controls (about 13 s)' },
  { rig: 'test-draw-quick.ts', tier: 'fast', why: 'bento/draw quick-connect placement: pure, no browser, well under a second' },
  { rig: 'test-draw-mermaid.ts', tier: 'fast', why: 'pure node, about 3 s here with its hostile-text rows (each bounded at 3 s): the Mermaid importer is an untrusted-input surface, so every change to it runs this' },
  { rig: 'test-draw-layout.ts', tier: 'fast', why: 'pure node, under 1 s: the layout and Auto-layout, determinism, no overlaps, and what it leaves be' },
  { rig: 'test-draw-mindmap.ts', tier: 'fast', why: 'pure node, under 1 s: the mind-map tree layout and adds, determinism and no overlaps over 160 random 200-node trees' },
  { rig: 'test-draw-images.ts', tier: 'fast', why: 'draw\'s pictures: what may be drawn into an href, keys, pruning; pure node, under a second' },
  { rig: 'test-draw-present.ts', tier: 'fast', why: 'pure node: the order and camera of a drawing presented as a talk, well under a second' },
  { rig: 'test-draw-comments.ts', tier: 'fast', why: 'pure node: the review comments format, its order and its undo, well under a second' },
  { rig: 'test-draw-drawio-out.ts', tier: 'fast', why: 'the draw.io export held to the draw.io reader, with hostile labels: pure node, well under a second' },
  { rig: 'test-draw-vsdx.ts', tier: 'fast', why: 'the Visio importer and its ZIP reader against hand-built archives, hostile ones included: pure node, about a second (the largest builds 75 MB of pages to pass the budget)' },
  { rig: 'test-draw-workshop.ts', tier: 'fast', why: 'draw dot votes (a file key), the timer and Cluster by colour: pure node, well under a second' },
  { rig: 'test-draw-drop.ts', tier: 'fast', why: 'bento/draw drag-out-to-create: what the kind picker offers and where the chosen shape goes; pure, no browser, well under a second' },
  { rig: 'test-draw-boot-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for draw: boots the built shell, saves and reopens (about 3 s)' },
  { rig: 'test-draw-arrange.ts', tier: 'fast', why: 'draw\'s arrange actions as exact coordinates, pure node and under a second' },
  { rig: 'test-draw-commands.ts', tier: 'fast', why: 'draw\'s one list of commands, pure node and under a second: every printed chord pressed, the menus, the palette\'s order, lock' },
  { rig: 'test-draw-embed.ts', tier: 'fast', why: 'draw\'s picture embedding: pure PNG chunk and SVG metadata functions in node, about 1 s with its inflate bomb' },
  { rig: 'test-draw-ink.ts', tier: 'fast', why: 'draw\'s freehand ink format and outline, node only (about 1 s): a stroke\'s outline is part of how a saved file looks' },
  { rig: 'test-draw-templates.ts', tier: 'fast', why: 'draw\'s templates and welcome drawing, pure node: nine small builds, their routes and thumbnails, and a store undo (well under a second)' },
  { rig: 'test-draw-library.ts', tier: 'fast', why: 'bento/draw shape library: cleaning, insert, free spot, thumbnails, storage; pure node, under a second' },
  { rig: 'test-draw-swap.ts', tier: 'fast', why: 'draw\'s Change shape, pure node and under a second: only the kind changes, frames and locked items refused, one undo step, glued connectors meet the new outline' },
  { rig: 'test-form-browser.mjs', args: /\s--collector\b/, tier: 'full', why: 'the collector\'s slow rows: several windows over one file, a 5,000-response file, and saves that do not finish (about 40 s); the fast step keeps one two-window row' },
  { rig: 'test-form-templates.ts', tier: 'fast', why: 'the template gallery\'s forms against parseDoc, lint and respondentCopy: pure node, well under a second' },
  { rig: 'test-form-a11y-browser.mjs', tier: 'full', why: 'the accessibility audit of every form view in Chromium: Tab walks of each view twice (once under forced colours), a phone, a 320 px screen, right-to-left and two themes (about 40 s); the fast step keeps the shortcuts sheet rows in test-form-browser.mjs' },
  { rig: 'test-form-password-browser.mjs', tier: 'full', why: 'a browser rig beyond form\'s one headless load: the password gate, encrypted saves and the plain form copy, with two 3 s waits on the recovery snapshot (9 s)' },

  { rig: 'test-slides-iconlib.ts', tier: 'fast', why: 'the icon library in node: generated data current, licence notices, gate/schema rows for strokeCap/strokeJoin, search, size budget (under 1 s here, mostly the lzma pass)' },
  { rig: 'test-slides-iconlib-browser.mjs', tier: 'full', why: 'drives Chromium for about 10 s here: four page loads (editor, reopened save, reader copy written to disk, phone width) and the click, keyboard, ⌘K, undo and resize paths. The data, search and gate rules are fast rows in test-slides-iconlib.ts' },
  { rig: 'test-slides-together-browser.mjs', tier: 'full', why: 'about 8 s here: the theme gallery, outline, template, layout and accessibility dialogs driven one after another on one deck' },
  { rig: 'test-slides-themes-browser.mjs', tier: 'full', why: 'about 59 s here: nine page loads (a reader copy written to disk, two phone widths, the starter deck, two tabs on one file for the collab check), twelve tile previews per open, the live canvas preview with a 3 s wait past the autosave debounce to prove nothing is written, backdrops (pixels read back after a background pick and Send to back) and the undo, keyboard and ⌘K paths' },
  { rig: 'test-slides-themes.ts', args: /\s--every\b/, tier: 'full', why: 'every pair of the twelve themes round-tripped on three decks and every starter slide drawn in every theme: about 5 s here and growing with the square of the themes. The fast step runs every row, on three partners per theme and a third of the starter slides' },
  { rig: 'test-share-opt-in-browser.mjs', tier: 'full', why: 'about 200 s beside other rigs: three built apps, a fresh browser for each file every Save and Share button writes, and in slides every way an invite from someone who is not the owner can end. The rule itself is in test-share-opt-in.ts (fast)' },
  { rig: 'test-slides-brand-browser.mjs', tier: 'full', why: 'about 33 s here: fourteen page loads (old files with markup or a malformed brand, sync ops, light and dark, save and reopen) and the inspector driven through the file picker. The rules themselves are in test-slides-brand.ts (fast)' },
  { rig: 'test-slides-outline-browser.mjs', tier: 'full', why: 'about 16 s here: two page loads (an editable deck and a reader copy), the dialog driven through ⌘K, the File menu and ⌘Enter, and every new slide visited for its rendered geometry, plus three timed long pastes and a rich-block deck (code, maths, table, picture) visited slide by slide with an undo/redo round trip. The grammar, build and fit are fast rows in test-slides-outline.ts' },
  { rig: 'test-slides-diagrams-browser.mjs', tier: 'full', why: 'about 15 s here: five page loads (a reader copy written to disk, two phone widths), nine live previews redrawn per open, and the click, undo, keyboard and ⌘K paths. The generator rules themselves are in test-slides-diagrams.ts (fast)' },
  { rig: 'test-mail-boot-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for mail, its only one: starts the built shell and opens a hostile message' },
  { rig: 'test-mail-reader-browser.mjs', tier: 'full', why: 'every reader row, on two engines; it took 7 s on CI with fewer rows' },
  { rig: 'test-mail-calendar-browser.mjs', tier: 'full', why: 'the calendar view driven by hand: about 8 s here (including any wait for a test slot), and only a calendar change reaches what it guards' },
  { rig: 'test-mail-cache-browser.mjs', tier: 'full', why: 'two engines, a browser started twice on a disk profile, a 5 s wait for a clear another tab holds up, and 10,000 timed writes' },
  { rig: 'test-mail-outgoing-browser.mjs', tier: 'full', why: 'two engines; every way out of mail driven by hand. The exact check itself is in test-mail-grants.ts (fast)' },
  { rig: 'test-mail-invite-browser.mjs', tier: 'full', why: 'two engines; the card clicked by hand. The rules are in test-mail-invite.ts (fast)' },
  { rig: 'test-mail-sanitize-browser.mjs', tier: 'full', why: 'about 17 s here: one page per attack, more than a hundred, so a load cannot be hidden by the next' },

  // ---- platforms: what only a GitHub runner of another kind can run
  { job: /^home-desktop-/, tier: 'deep', why: 'needs Linux with WebKitGTK, TPM and keyring packages (apt), or Windows: the release Mac has neither, so the full check lists it NOT RUN' },
  { job: /^home-android-/, tier: 'deep', why: 'needs Java and the Android SDK (Gradle), absent on the release Mac today: listed NOT RUN until it has them' },
  { job: /^home-ios-/, tier: 'full', why: 'Xcode, Swift and the iOS simulator: macOS only, 8 to 19 min a job' },
  { args: /BENTO_BROWSER=firefox|\s--firefox\b/, tier: 'deep', why: 'Playwright\'s Firefox does not launch on the sweep\'s Mac (macOS 27: launch timeout after sandbox_extension_issue_file_to_process, Operation not permitted; measured 2026-11-28, with and without the agent sandbox); listed NOT RUN; the WebKit and Chromium runs of the same rigs are full' },

  { args: /BENTO_BROWSER=(?:webkit|firefox)|\s--(?:webkit|firefox)\b/, tier: 'full', why: 'a second browser engine' },

  // ---- over 5 s on GitHub's runner (CI run of c5aa4b91, 2026-11-28)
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
  { rig: 'test-sync-large.ts', tier: 'full', alone: true, why: '45 s: whole sessions encrypting and sending 2 MB changes through the real relay code; it waits on the clock, so alone in the release check' },
  { rig: 'test-sync-spaces-session.ts', tier: 'full', why: '9 s: spaces over the sync session, many schedules' },
  { rig: 'test-spaces-mentions.ts', tier: 'full', why: '8 s: mentions across every page shape' },
  { rig: 'test-spaces-trail.ts', tier: 'full', why: '5 s: bundled, then run in four time zones' },
  { rig: 'test-slides-morph-config.ts', tier: 'fast', why: 'morph settings and the blueprint tray in node, no browser (under 0.1 s after a 1 s esbuild bundle): the gate, schema, compact and CRDT rows for el.morph, and the tray and paths-duration rules' },
  { rig: 'test-slides-a11ycheck-browser.mjs', tier: 'full', why: 'drives Chromium (about 15 s here): every fix with its one undo, a pixel-identical reorder, a German page and a read-only copy; the rules are fast rows in test-slides-a11y.ts' },
  { rig: 'test-slides-sorter-browser.mjs', tier: 'full', why: 'drives a browser (about 30 s here): two page loads and some fifty trusted clicks, drags and keys through the sorter and the sidebar; the move, label and delete rules are fast rows in test-slides-sections.ts' },
  { rig: 'test-slides-templates-browser.mjs', tier: 'full', why: 'drives a browser (about 20 s here): every template applied, measured after fonts load and undone, all six added to a 4:3 deck, a phone viewport and a reader copy; the build and layout rules are fast rows in test-slides-templates.ts' },
  { rig: 'test-slides-autofit-browser.mjs', tier: 'full', why: 'drives a full Chromium session (about 25 s here): typing, a Moveable resize with the real mouse, the inspector and ⌘K, four page loads (open, present, an older build, a reader copy); the fitting, undo, read-only and collab rules are fast rows in test-slides-autofit.ts' },
  { rig: 'test-slides-status-browser.mjs', tier: 'full', why: 'drives a browser (about 15 s here): status chips measured on the thumbnails, the menu, multi-select undo, the assign dialog, the palette, the show, a sync op, a reader and hostile stored values, in light and dark; the rules, gate, audience, undo and collab rows are fast in test-slides-status.ts' },
  { rig: 'test-slides-morph-tray-browser.mjs', tier: 'full', why: 'drives a browser (about 15 s here): the removed tray measured mid-morph on the starter deck, a looping morph stopped by slide change, Esc and reduced motion, a 600-line morph with paths timed; its layout and duration rules are fast rows in test-slides-morph-config.ts' },
  { rig: 'test-slides-suggest-browser.mjs', tier: 'full', why: 'boots the built shell and drives the picker (about 6 s here): palette, apply, undo and redo, the inspector, a 320px window and a read-only reload; the arranging rules themselves are fast rows in test-slides-suggest.ts' },
  { rig: 'test-slides-fontswap-browser.mjs', tier: 'full', why: 'drives a browser (about 12 s here): six page loads, a save and reopen, a reader copy, a long list at desktop and phone width; the swap rules are fast rows in test-slides-fontswap.ts' },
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
  { rig: 'test-shell-loader.ts', tier: 'full', alone: true, why: 'its 50 ms hidden-tab splash timing fails inside the quick check on the runner (51 to 164 ms; 5 to 12 ms run alone); the release check runs it, alone' },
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
