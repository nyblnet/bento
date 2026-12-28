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
  // Over the 5 s rule inside a busy quick check, and kept fast deliberately: these are the only rigs
  // that type into a spaces page, editor.ts is where most spaces work lands, and a regression in typing
  // or undo is the one a person meets first. Move them to full if the quick check's budget needs it.
  { rig: 'test-spaces-editing-browser.mjs', tier: 'fast', why: 'typing, undo, markdown, ⏎/⌫, the / menu, [[ and marks under trusted input: 3 s alone, 8 s inside a local quick check beside the build; one Chromium, every wait on a state, a red row costs at most a second (9 s on base); green with 16 copies side by side on 4 cores' },
  // Over the 5 s rule and kept fast on purpose: every rig typed on one side at a time, so a page that
  // threw away the other person's caret, and everything they typed next, reached main unseen.
  { rig: 'test-spaces-remote-edit-browser.mjs', tier: 'fast', why: 'two people typing on one page, trusted keys on two pages of one file: every letter of both, both ways (about 12 s here, most of it the pauses between keys); red on a page rebuilt for each remote edit' },
  { rig: 'test-spaces-remote-edit-browser.mjs', args: /\s--full\b/, tier: 'full', alone: true, why: 'about 3 minutes here: every state a remote edit can interrupt, 160 random edits against a whole redraw, and the cost of a letter on a 2,000-block page (timed, so alone); the typing itself is the fast rows' },
  { rig: 'test-spaces-remote-text.ts', tier: 'fast', why: 'the caret and undo arithmetic under two people typing, in node against the real sync engine (0.4 s)' },
  { rig: 'test-spaces-release.ts', tier: 'fast', why: 'reads four files and the built shell (0.1 s): the release link, the notices, the opening screen and the changelog lead-ins of a shell that cannot be corrected once somebody has it' },
  { rig: 'test-spaces-views-browser.mjs', tier: 'fast', why: '⌘K, ⌘F, block and page drags, the board and both tables under trusted input: 3 s alone, 6.6 s inside a local quick check; one Chromium, every wait on a state (7 s on base); green with 16 copies side by side on 4 cores' },
  { rig: 'test-spaces-trash.ts', tier: 'fast', why: 'the Trash in node, no browser (about 1 s, through the esbuild resolve hooks): every surface leaves a deleted page out, the sealed copy carries none of it, restore/purge/empty, one undo each, CRDT convergence' },
  { rig: 'test-spaces-trash-browser.mjs', tier: 'fast', why: 'the Trash by trusted input on the built shell (about 5 s, one page load): delete from the page menu, the struck link measured, restore in place, one ⌘Z each' },
  { rig: 'test-spaces-ctxmenu.ts', tier: 'fast', why: 'spaces\' right-click rules, tree keys and page duplicate/move in node (under 0.1 s, no browser)' },
  { rig: 'test-spaces-ctxmenu-browser.mjs', tier: 'fast', why: 'spaces\' context menus driven by trusted input in the built shell (about 4 s alone here, 5 s inside a local quick check; one page load); the rules themselves are fast rows in test-spaces-ctxmenu.ts' },
  { rig: 'test-spaces-a11y-browser.mjs', tier: 'fast', why: 'spaces through Chromium\'s accessibility tree: landmarks, the page tree and its keys, names on every control (about 2 s here, one page load)' },
  { rig: 'test-spaces-columns.ts', tier: 'fast', why: 'spaces columns in node: the model operations, widths, Markdown, the older-build path, a CRDT merge and the deck (under 1 s after a 1 s esbuild bundle)' },
  { rig: 'test-spaces-import-browser.mjs', tier: 'fast', why: 'the only end-to-end check of the Notion and Obsidian import: a zip dropped on the built shell, light and dark (about 3 s here)' },
  { rig: 'test-spaces-import-notion.ts', tier: 'fast', why: 'the import plan and the zip reader\'s bounds in node, no browser (under 1 s)' },
  { rig: 'test-spaces-present-browser.mjs', tier: 'fast', why: 'present mode in the built spaces shell, its core rows: the shortcut, the stage filled, →, the laser, Esc back to the same scroll (about 3 s)' },
  { rig: 'test-spaces-present-browser.mjs', args: /\s--full\b/, tier: 'full', why: 'every present-mode row: follow-me across two tabs, a sealed copy in dark and German, a long section, the HUD\'s 2.6 s idle (about 14 s here); the core rows stay fast' },
  { rig: 'test-spaces-export-browser.mjs', tier: 'fast', why: 'spaces\' exports driven from the built shell\'s menus, light and dark, each download opened (4 s alone, 5 s inside a busy quick check): the only proof the PNG holds the whole board and the HTML opens without script or request' },
  { rig: 'test-spaces-export.ts', tier: 'fast', why: 'the HTML and .docx writers against a hostile document, and the package read back (1 s; the interop half skips on CI)' },
  { rig: 'test-spaces-commands.ts', tier: 'fast', why: 'the command registry in plain node, no browser (0.3 s): completeness, every label in every catalogue, ranking and off-rules' },
  { rig: 'test-spaces-palette-browser.mjs', tier: 'fast', why: 'the command palette driven by trusted keys on the built spaces shell (3.3 s here, one browser boot): what a change to the palette, the registry or the editor keymap must not break' },
  { rig: 'test-dash-gate-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for dash: boots behind its gate (2 s)' },
  { rig: 'test-type-boot-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for type (3 s)' },
  { rig: 'test-type-remote-edit-browser.mjs', tier: 'fast', why: 'about 8 s: two people writing in one document. When it broke, what they typed was mixed letter by letter at the top of it' },
  { rig: 'test-type-remote-edit-more-browser.mjs', tier: 'full', why: 'about 110 s here: twenty things an edit from elsewhere must not interrupt, and a 110-page document typed into by turns to compare what a letter costs' },
  { rig: 'test-type-embed-copy-browser.mjs', tier: 'full', why: 'about 6 s: two saved files, a share copy and a second window following a live document; the copies themselves are in test-type-share.ts (fast)' },
  { rig: 'test-type-paste-remote-browser.mjs', tier: 'full', why: 'about 15 s here: two windows of one document, the system clipboard and a mouse drag; the clipboard\'s shapes and the hostile ones are in test-type-fuzz-browser.mjs' },
  { rig: 'test-type-clear-history-browser.mjs', tier: 'full', why: 'about 18 s here: two windows of one document, three real saves searched for deleted words, and a 4 s wait for the recovery copy' },
  { rig: 'test-type-footnote-browser.mjs', tier: 'full', why: 'footnotes inserted, edited and deleted by hand: two page loads, a 40-paragraph document paginated and printed, an IME composition (about 7 s here). The edit rules are in test-type-footnote.ts (fast)' },
  { rig: 'test-type-carets-browser.mjs', tier: 'full', why: 'two tabs of one document over the same-machine channel, a 2.6 s wait for the name flag to fade and forged presence frames (about 12 s); the wire gate itself is test-type-carets.ts (fast)' },
  { rig: 'test-type-focus-browser.mjs', tier: 'full', why: 'about 15 s here: three browser contexts, 40 typed lines past a repagination, screenshot pixel sampling and a reload; the sentence and word rules themselves are in test-type-writing.ts (fast)' },
  { rig: 'test-type-stylecheck-browser.mjs', tier: 'full', why: 'about 9 s here: one page driven through the menu, the tooltip and settings, plus two 50-keystroke latency runs; the linter itself is test-type-prose.ts (fast)' },
  { rig: 'test-type-perf-browser.mjs', tier: 'full', why: 'about 20 s here: loads and types into a 150-page contract, with latency budgets that need a quiet machine; the long-document counters it guards are cheap only end to end' },
  { rig: 'test-type-never-shared-browser.mjs', tier: 'full', why: 'about 27 s here: seven ways to replace the document, each from a file nobody shared and from a live one, and a fresh browser for every file they save' },
  { rig: 'test-type-password-browser.mjs', tier: 'full', why: 'about 15 s: two 4 s waits on the autosave debounce (proving no plaintext reaches IndexedDB) and a 300k-round key derivation per unlock' },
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
  { rig: 'test-talk-scale.mjs', tier: 'full', alone: true, why: 'talk at 10,000 and 50,000 generated messages: builds two talks of 2 and 9.5 MB, boots each twice, and times boot, channel switch, search, post, save, export and tab-to-tab sync against budgets (about 25 s here); it times, so it runs alone' },
  { rig: 'test-talk-keyboard-browser.mjs', tier: 'fast', why: 'the bar and the messages by real keys on the built shell (about 6 s here): where the focus is after a dialog, a pin, a reaction, a message that arrives; one click on Save; a phone and its menus' },
  { rig: 'test-talk-typing-browser.mjs', tier: 'fast', why: 'the worst case of each part (about 5 s here): a channel deleted while somebody writes in it, the edit box with changes above it, a reply showing up in another thread, a first message losing its file' },
  { rig: 'test-talk-typing-browser.mjs', args: /\s--full\b/, tier: 'full', why: 'about three minutes here: two or three tabs of one talk for each field, a change by somebody else after every letter, and it waits for each to arrive' },
  { rig: 'test-talk-sharing-browser.mjs', tier: 'full', why: 'a dozen browser pages in live sessions through the relay code (about 40 s): going live across tabs, a file saved off, stopping, inviting' },

  { rig: 'test-slides-iconlib.ts', tier: 'fast', why: 'the icon library in node: generated data current, licence notices, gate/schema rows for strokeCap/strokeJoin, search, size budget (under 1 s here, mostly the lzma pass)' },
  { rig: 'test-slides-iconlib-browser.mjs', tier: 'full', why: 'drives Chromium for about 10 s here: four page loads (editor, reopened save, reader copy written to disk, phone width) and the click, keyboard, ⌘K, undo and resize paths. The data, search and gate rules are fast rows in test-slides-iconlib.ts' },
  { rig: 'test-slides-together-browser.mjs', tier: 'full', why: 'about 8 s here: the theme gallery, outline, template, layout and accessibility dialogs driven one after another on one deck' },
  { rig: 'test-slides-themes-browser.mjs', tier: 'full', why: 'about 59 s here: nine page loads (a reader copy written to disk, two phone widths, the starter deck, two tabs on one file for the collab check), twelve tile previews per open, the live canvas preview with a 3 s wait past the autosave debounce to prove nothing is written, backdrops (pixels read back after a background pick and Send to back) and the undo, keyboard and ⌘K paths' },
  { rig: 'test-slides-themes.ts', args: /\s--every\b/, tier: 'full', why: 'every pair of the twelve themes round-tripped on three decks and every starter slide drawn in every theme: about 5 s here and growing with the square of the themes. The fast step runs every row, on three partners per theme and a third of the starter slides' },
  { rig: 'test-offline-tabs-browser.mjs', tier: 'full', why: 'about 95 s: five built apps beside a slides tab, each live through the real relay code while offline mode is switched on and off, and a live show. The switch itself is in test-offline.ts (fast)' },
  { rig: 'test-offline-edits.ts', args: /--all/, tier: 'full', alone: true, why: 'about 2 min: rooms with a connection cut or a tab closed at another moment each, slow lines, big decks, relays that refuse, and waits for what is sent again. The ways edits were lost are in the same rig without --all (fast). Run by itself: it measures waits of seconds, and other steps beside it made it red on a loaded machine, on main too, with 40 of 40 rows green alone' },
  { rig: 'test-missing-pictures.ts', args: /--all/, tier: 'full', why: 'about 9 s: it waits to see that a copy does not go on asking. The ways a picture was lost are in the same rig without --all (fast)' },
  { rig: 'test-missing-pictures-browser.mjs', tier: 'full', why: 'drives three built apps in two browsers each, about 25 s. The rules are in test-missing-pictures.ts (fast)' },
  { rig: 'test-unused-pictures-browser.mjs', tier: 'full', why: 'drives two built apps, each with a colleague in another browser, about 60 s. The rules are in test-unused-pictures.ts (fast)' },
  { rig: 'test-deleted-content-browser.mjs', tier: 'full', why: 'about 55 s: five built apps, each saved, shared, invited from and stopped, with every file unpacked. The rules are in test-deleted-content.ts (fast)' },
  { rig: 'test-sharing-tabs-browser.mjs', tier: 'full', why: 'about 90 s: five built apps, each with a file in two or three tabs, through its own buttons. The rules themselves are in test-sharing-tabs.ts (fast)' },
  { rig: 'test-reset-stays-off-browser.mjs', tier: 'full', why: 'about 5 min: three built apps, each with a browser that stores and one that does not, a file in two or three windows and somebody else in the session. The rules are in test-reset-stays-off.ts (fast)' },
  { rig: 'test-recovery-notice-browser.mjs', tier: 'full', why: 'about 40 s: seven built apps, each waiting for the pause before a recovery copy eight times. The rules are in test-autosave.ts (fast)' },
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
  { rig: 'test-mail-nudges.ts', tier: 'fast', why: 'pure node, well under a second: which conversations a follow-up nudge brings up, and the file\'s nudges field' },
  { rig: 'test-mail-nudges-browser.mjs', tier: 'full', why: 'follow-up nudges driven by keys and by hand: about 3 s here. The rules are in test-mail-nudges.ts (fast)' },
  { rig: 'test-mail-together.ts', tier: 'fast', why: 'pure node, well under a second: what one mail feature must know of another in the document (mute and merges, handover and snooze, a server\'s mail and every file written)' },
  { rig: 'test-mail-together-browser.mjs', tier: 'full', why: 'a second browser load for mail, with a JMAP account on the local mock: about 6 s here. The document side is in test-mail-together.ts (fast)' },
  { rig: 'test-mail-picks-browser.mjs', tier: 'full', why: 'four pages and a JMAP mock driven by real keys, about 6 s here; the quick check keeps one headless load for mail (test-mail-boot-browser.mjs, which has the picking, palette and Undo basics), and undo after a sync is in test-mail-together.ts (fast)' },
  { rig: 'test-mail-offline-browser.mjs', tier: 'full', why: 'a browser, two local servers and several real 5 s undo holds: about a minute here. That every request goes through the kernel\'s switch is test-offline.ts (fast)' },
  { rig: 'test-mail-layout-browser.mjs', tier: 'full', why: 'about a minute here: a 5,000-conversation list scrolled to row 2,000 four times, a reload, and ten more windows; the layout is CSS and preferences only mail\'s layout code reaches' },
  { rig: 'test-mail-touch-browser.mjs', tier: 'full', why: 'ten fresh pages on phone and tablet devices, driven by touch with settle waits: about 12 s here; the decisions it rests on are in test-mail-swipe.ts (fast)' },
  { rig: 'test-mail-ctxmenu-browser.mjs', tier: 'full', why: 'a browser rig beyond mail\'s one headless load: right-click, long-press and Shift+F10 menus and the shortcut tips driven by real input, six page loads (about 15 s)' },
  { rig: 'test-mail-richtext-browser.mjs', tier: 'full', why: 'about 42 s here since the fuzz: 26 hostile shapes, each pasted and dropped into its own draft and saved, with a 400 ms wait for a load after each (52 composers), and each reopened as a stored draft. Over the 5 s rule; the pure allowlist rows for the same shapes are in test-mail-richtext.ts (fast)' },
  { rig: 'test-mail-richtext.ts', tier: 'fast', why: 'pure, well under a second: the allowlist and the plain and HTML writers' },
  { rig: 'test-mail-findtime-browser.mjs', tier: 'full', why: 'a second calendar browser rig, driven by keyboard (about 3 s here); only a calendar change reaches it. The arithmetic is in test-mail-findtime.ts (fast)' },
  { rig: 'test-mail-findtime.ts', tier: 'fast', why: 'pure arithmetic under node, well under a second: working hours across zones and clock changes, busy time, slots, the workHours repair' },
  { rig: 'test-mail-quickadd.ts', tier: 'fast', why: 'pure node rows, well under a second: the quick-add parser and the availability slots, reached by any change to them' },
  { rig: 'test-mail-save-browser.mjs', tier: 'full', why: 'the built shell reopened a dozen times with a 2.6 s wait for each autosave and a 600k-round PBKDF2 per seal and unlock, and a 5 s wait on a write that never answers: about 32 s here. The recovery gate itself is in test-mail-model.ts (fast)' },
  { rig: 'test-mail-a11y-browser.mjs', tier: 'full', why: 'a second mail browser load beyond the quick check\'s one: about 4 s here, four pages driven key by key and every element\'s computed motion read twice' },
  { rig: 'test-mail-rules.ts', tier: 'fast', why: 'pure node, well under a second: the rules engine and the format of rules, splits and new-sender screening' },
  { rig: 'test-mail-screener-browser.mjs', tier: 'full', why: 'new-sender screening and the splits driven by hand: about 5 s here. The rules are in test-mail-rules.ts (fast)' },
  { rig: 'test-mail-handover.ts', tier: 'fast', why: 'pure handover and print-text logic under node, well under a second' },
  { rig: 'test-mail-handover-browser.mjs', tier: 'full', why: 'four pages and two saved files driven by hand; the quick check keeps one headless load for mail (test-mail-boot-browser.mjs), and the handover logic is in test-mail-handover.ts (fast)' },
  { rig: 'test-mail-sanitize-browser.mjs', tier: 'full', why: 'about 17 s here: one page per attack, more than a hundred, so a load cannot be hidden by the next' },
  { rig: 'test-mail-mute-browser.mjs', tier: 'full', why: 'a browser rig beyond mail\'s one headless load: mute, block and spam driven by key with two imports (about 3 s); the matching itself is in test-mail-mute.ts (fast)' },
  { rig: 'test-mail-goto-browser.mjs', tier: 'full', why: 'a second headless load of mail, with a real 1.2 s wait for the hint to run out; the quick check keeps one load per app (test-mail-boot-browser.mjs), and the rules are in test-mail-keyseq.ts (fast)' },
  { rig: 'test-mail-meetings-browser.mjs', tier: 'full', why: 'three browser contexts on an installed clock; only a calendar or bar change reaches it, and the rules are in test-mail-meetings.ts (fast)' },
  { rig: 'test-mail-import-limits.ts', tier: 'fast', why: 'pure node, about two seconds: the saved-size estimator against the real serializer, the fit an import keeps, and hostile mbox caps' },
  { rig: 'test-mail-takeout.ts', tier: 'fast', why: 'pure node, about a second: the Takeout label parser, mapping, caps, streaming and dedup' },
  { rig: 'test-mail-takeout-browser.mjs', tier: 'full', why: 'a second headless load of the mail shell (the quick check keeps one, the boot rig); the rules are in test-mail-takeout.ts (fast)' },
  { rig: 'test-mail-quotes.ts', tier: 'fast', why: 'pure node, well under a second: which end of a message folds as trimmed content, and what never does' },
  { rig: 'test-mail-quotes-browser.mjs', tier: 'full', why: 'a second browser load for mail (about 6 s), the folds driven by the keyboard in and out of the frame; the rules are in test-mail-quotes.ts (fast), and the quick check keeps one headless load per app' },
  { rig: 'test-mail-attsniff.ts', tier: 'fast', why: 'pure classification of attachment bytes, well under a second; what a preview may show rests on it' },
  { rig: 'test-mail-attpreview-browser.mjs', tier: 'full', why: 'the attachment preview driven by keyboard in the built shell, about 5 s; the byte rules it relies on are in test-mail-attsniff.ts (fast)' },
  { rig: 'test-mail-trust.ts', tier: 'fast', why: 'pure node, well under a second: which authentication header is believed and when the reader warns, the rules every trust row rests on' },
  { rig: 'test-mail-trust-browser.mjs', tier: 'full', why: 'a browser and a shell build for five messages opened by key; the rules are in test-mail-trust.ts (fast)' },
  { rig: 'test-mail-trackers.ts', tier: 'fast', why: 'pure node, well under a second: which images are trackers and how List-Unsubscribe is read, the rules every reader row rests on' },
  { rig: 'test-mail-jmap-browser.mjs', tier: 'fast', why: 'one engine, about 8 s here: a JMAP account connected in the built shell against the local mock, a saved file reopened without its token, and Send with Undo send (the undo hold jumped with the page clock, not waited out). It guards where a sign-in token may go and that an undone message is never sent, so the quick check runs it' },
  { rig: 'test-mail-speed-browser.mjs', tier: 'full', why: 'about 60 s here: builds a 20,000-message mailbox and times hundreds of keypresses to paint; only a change to the list, the reader or search reaches what it guards' },
  { rig: 'test-mail-snooze.ts', tier: 'fast', why: 'pure node, well under a second: the snooze time parser (DST edges, the viewer zone) and when a conversation comes back' },
  { rig: 'test-mail-snooze-browser.mjs', tier: 'full', why: 'a second browser load for mail, with the page clock driven through a day; the rules it drives are in test-mail-snooze.ts (fast), and the quick check keeps one headless load per app' },
  { rig: 'test-mail-answer.ts', tier: 'fast', why: 'pure node, well under a second: what Answer Reply later stacks and what one Answer and clear changes' },
  { rig: 'test-mail-answer-browser.mjs', tier: 'full', why: 'a second browser load for mail, with a stack of a hundred; the rules it drives are in test-mail-answer.ts (fast), and the quick check keeps one headless load per app' },
  { rig: 'test-mail-search-browser.mjs', tier: 'full', why: 'a second headless load for mail (the quick check keeps one, the boot rig); what a query matches is in test-mail-thread.ts (fast)' },
  { rig: 'test-mail-notes-browser.mjs', tier: 'full', why: 'one engine, a save downloaded and opened again, and typing pauses waited out; the rules are in test-mail-thread.ts and test-mail-model.ts (fast)' },
  { rig: 'test-mail-files-browser.mjs', tier: 'full', why: 'one engine driven by hand, including a 5,000-message mailbox read in slices and timed; the logic is in test-mail-files.ts (fast)' },
  { rig: 'test-mail-people-browser.mjs', tier: 'full', why: 'a second headless load of mail (about 6 s here, five pages at three window widths); the index and its ranking are in test-mail-people.ts (fast), and the quick check keeps one mail load' },
  { rig: 'test-mail-snippets-browser.mjs', tier: 'full', why: 'the composer and the sheet driven by key presses, with a save to a download: a second mail browser load beside the boot rig, the quick check\'s one. The rules are in test-mail-snippets.ts (fast)' },

  // ---- platforms: what only a GitHub runner of another kind can run
  { job: /^home-desktop-/, tier: 'deep', why: 'needs Linux with WebKitGTK, TPM and keyring packages (apt), or Windows: the release Mac has neither, so the full check lists it NOT RUN' },
  { job: /^home-android-/, tier: 'deep', why: 'needs Java and the Android SDK (Gradle), absent on the release Mac today: listed NOT RUN until it has them' },
  { job: /^home-ios-/, tier: 'full', why: 'Xcode, Swift and the iOS simulator: macOS only, 8 to 19 min a job' },
  { args: /BENTO_BROWSER=firefox|\s--firefox\b/, tier: 'deep', why: 'Playwright\'s Firefox does not launch on the sweep\'s Mac (macOS 27: launch timeout after sandbox_extension_issue_file_to_process, Operation not permitted; measured 2026-11-28, with and without the agent sandbox); listed NOT RUN; the WebKit and Chromium runs of the same rigs are full' },

  { args: /BENTO_BROWSER=(?:webkit|firefox)|\s--(?:webkit|firefox)\b/, tier: 'full', why: 'a second browser engine' },

  // ---- over 5 s on GitHub's runner (CI run of c5aa4b91, 2026-11-28)
  { rig: 'test-spaces-chrome.ts', tier: 'full', why: '116 s: spaces chrome in a real browser, every surface' },
  { rig: 'test-spaces-blockops.ts', tier: 'fast', why: 'block selection\'s group operations in node, no browser (about 0.2 s, a 400-page seeded fuzz included): what reaches the file when blocks are moved, nested, duplicated or deleted together' },
  { rig: 'test-spaces-blocksel-browser.mjs', tier: 'full', why: 'drives a browser beyond spaces\' one headless load (about 4 s here, 21 rows of trusted input on the built shell); the selection\'s arithmetic is test-spaces-blockops.ts (fast)' },
  { rig: 'test-spaces-split.ts', tier: 'fast', why: 'kept fast beside its browser rig below: the side-by-side rules in plain node, no build and no browser (0.1 s)' },
  { rig: 'test-spaces-split-browser.mjs', tier: 'full', why: '12 s: side-by-side pages in a real browser — three window sizes, a reload, and a sealed boot pair' },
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
  { rig: 'test-show-reconnect.ts', tier: 'full', why: 'about 8 s: eighteen live shows, each with its connection cut and restored, and it waits on the clock. What the audience holds during a show is in test-show-edits.ts (fast)' },
  { rig: 'test-sync-large.ts', tier: 'full', alone: true, why: '45 s: whole sessions encrypting and sending 2 MB changes through the real relay code; it waits on the clock, so alone in the release check' },
  { rig: 'test-sync-spaces-session.ts', tier: 'full', why: '9 s: spaces over the sync session, many schedules' },
  { rig: 'test-spaces-mentions.ts', tier: 'full', why: '8 s: mentions across every page shape' },
  { rig: 'test-spaces-together-browser.mjs', tier: 'full', why: 'behaviour where two spaces features meet, on the built shell in Chromium (about 15 s)' },
  { rig: 'test-spaces-blockrefs.ts', tier: 'fast', why: 'block references, pure: well under a second, so every spaces change runs it' },
  { rig: 'test-spaces-blockrefs-browser.mjs', tier: 'full', why: 'drives the built shell in Chromium, two themes (about 15 s); the quick check boots one shell per app already' },
  { rig: 'test-spaces-columns-browser.mjs', tier: 'full', why: '8 s in a local quick check (4.4 to 5.2 s alone): spaces columns on the built shell with trusted input, seven gestures each with its undo, a phone width and the older-build render; the model under them is fast in test-spaces-columns.ts' },
  { rig: 'test-spaces-math.ts', tier: 'fast', why: 'under a second: the $…$ rule, the MathML allowlist over the engine\'s fixtures, hostile TeX and its bounds, Markdown and deck exits, and what an older build shows' },
  { rig: 'test-spaces-math-browser.mjs', tier: 'full', why: '11 s here: the built spaces shell twice (light and dark), about sixty trusted keystrokes and clicks with a settle after each. The rules it drives are in test-spaces-math.ts (fast)' },
  { rig: 'test-spaces-date-mentions.ts', tier: 'fast', why: '@-mention tokens, parsing and labels: 0.3 s per timezone, six timezones (2 s)' },
  { rig: 'test-spaces-mentions-browser.mjs', tier: 'full', why: '6 s: the built spaces shell in Chromium, typing @-mentions and running a mocked clock to a reminder' },
  { rig: 'test-spaces-trail.ts', tier: 'full', why: '5 s: bundled, then run in four time zones' },
  { rig: 'test-spaces-paste-browser.mjs', tier: 'full', why: '12 s here: the html paste corpus plus two built spaces shells in Chromium (paste, block-menu copy into a second space, cut, a 20,000-line paste); the pure mapping, the bento flavour gate and the splice are the fast node rig test-spaces-paste.ts' },
  { rig: 'test-spaces-paste.ts', tier: 'fast', why: 'pure, under 0.5 s: Markdown and plain text to blocks, the bento flavour gate, the splice and the cut' },
  { rig: 'test-spaces-field-types.ts', tier: 'fast', why: 'checkbox/url/email/phone fields in node, under 1 s (the app transpiled through ts-resolve-hooks): the hostile-url allowlist and the older-build degradation are format and security rows every change that touches fields must keep' },
  { rig: 'test-spaces-relation.ts', tier: 'fast', why: 'relation and rollup fields in node, under 1 s (the app transpiled through ts-resolve-hooks): the computed way back, dangling ids skipped, and the older-build degradation are format rows every change that touches fields must keep' },
  { rig: 'test-spaces-relation-browser.mjs', tier: 'full', why: 'drives a browser (about 25 s, two themes) on the built shell; its model, rollup, filter and degradation logic are fast rows in test-spaces-relation.ts' },
  { rig: 'test-spaces-collections.ts', tier: 'fast', why: 'page types in node, about 1 s (the app transpiled through ts-resolve-hooks): values never dropped, the older-build parse and the older sync peer are format rows every change that touches the model, fields or sync shape must keep' },
  { rig: 'test-spaces-collections-browser.mjs', tier: 'full', why: 'drives a browser (about 20 s, two themes) on the built shell; the type model, views, Markdown and sync rows are fast rows in test-spaces-collections.ts' },
  { rig: 'test-spaces-formula.ts', tier: 'fast', why: 'formula properties in node, under 1 s per timezone, four zones (the app transpiled through ts-resolve-hooks): the hostile-expression bounds, cycles, timezone-stable date math and the older-build degradation are security and format rows every change that touches fields must keep' },
  { rig: 'test-spaces-formula-browser.mjs', tier: 'full', why: 'drives a browser (about 25 s, two themes) on the built shell; the language, views and degradation are fast rows in test-spaces-formula.ts' },
  { rig: 'test-spaces-field-types-browser.mjs', tier: 'full', why: 'drives a browser (about 20 s, two themes) on the built shell; its value, filter and degradation logic are fast rows in test-spaces-field-types.ts' },
  { rig: 'test-spaces-nav.ts', tier: 'fast', why: 'favorites, recents, outline and toc rules in node, no browser (well under a second)' },
  { rig: 'test-spaces-nav-browser.mjs', tier: 'full', why: 'drives Chromium on two built shells (about 12 s here): stars across reloads and profiles, the outline under real scrolling, a sealed boot; its rules are fast rows in test-spaces-nav.ts' },
  { rig: 'test-spaces-toggle-headings.ts', tier: 'fast', why: 'toggle headings and section folds in node, no browser (under 0.1 s after a 1 s esbuild bundle): the section rule, enter around folds, the Markdown round trip, what an older build sees' },
  { rig: 'test-spaces-toggle-headings-browser.mjs', tier: 'full', why: 'about 7 s here: three page loads (a reload and a fresh profile) driving folds with trusted input; the rules themselves are fast rows in test-spaces-toggle-headings.ts' },
  { rig: 'test-spaces-diagram.ts', tier: 'fast', why: 'the diagram block in node, no browser (about 1 s, the app transpiled through the resolve hooks): stored form, older-build load and save, svg built through a recording document, md, deck and two-replica merge' },
  { rig: 'test-spaces-diagram-browser.mjs', tier: 'full', why: 'drives a browser beyond spaces\' one headless load (about 5 s here): the diagram block inserted, typed, undone, read and themed in the built shell; its rules are in test-spaces-diagram.ts (fast)' },
  { rig: 'test-spaces-word-import-browser.mjs', tier: 'full', why: 'about 5 s here: the built spaces shell in Chromium, eleven drops of generated .docx, .odt, .html and .zip files with undo and redo; what a package means and every bound on it are the fast node rig test-spaces-word-import.ts' },
  { rig: 'test-spaces-word-import.ts', tier: 'fast', why: 'pure, about 1 s: .docx and .odt read on packages the rig writes, and the zip and XML bounds (a 32 MB ratio bomb, an overlapping-entry bomb and a 200 MB swarm inflate to nothing: each is refused from the directory; the stray-end-tag row parses about 25 MB of XML three times)' },
  { rig: 'test-spaces-liveindex.ts', tier: 'fast', why: 'about 1 s with its esbuild bundle, no browser: a kept typing-run index equals a full rebuild over random edit sequences' },
  { rig: 'test-spaces-perf-browser.mjs', tier: 'full', alone: true, why: 'about 45 s here: builds a 5,000-page space (22 MB) into the shell, opens it in Chromium and times boot, switching, typing, search, the board, the graph and undo against budgets. Alone in the release check because it times things a busy machine slows down' },
  { rig: 'test-slides-morph-config.ts', tier: 'fast', why: 'morph settings and the blueprint tray in node, no browser (under 0.1 s after a 1 s esbuild bundle): the gate, schema, compact and CRDT rows for el.morph, and the tray and paths-duration rules' },
  { rig: 'test-slides-a11ycheck-browser.mjs', tier: 'full', why: 'drives Chromium (about 15 s here): every fix with its one undo, a pixel-identical reorder, a German page and a read-only copy; the rules are fast rows in test-slides-a11y.ts' },
  { rig: 'test-slides-sorter-browser.mjs', tier: 'full', why: 'drives a browser (about 30 s here): two page loads and some fifty trusted clicks, drags and keys through the sorter and the sidebar; the move, label and delete rules are fast rows in test-slides-sections.ts' },
  { rig: 'test-slides-templates-browser.mjs', tier: 'full', why: 'drives a browser (about 20 s here): every template applied, measured after fonts load and undone, all six added to a 4:3 deck, a phone viewport and a reader copy; the build and layout rules are fast rows in test-slides-templates.ts' },
  { rig: 'test-slides-autofit-browser.mjs', tier: 'full', why: 'drives a full Chromium session (about 25 s here): typing, a Moveable resize with the real mouse, the inspector and ⌘K, four page loads (open, present, an older build, a reader copy); the fitting, undo, read-only and collab rules are fast rows in test-slides-autofit.ts' },
  { rig: 'test-slides-status-browser.mjs', tier: 'full', why: 'drives a browser (about 15 s here): status chips measured on the thumbnails, the menu, multi-select undo, the assign dialog, the palette, the show, a sync op, a reader and hostile stored values, in light and dark; the rules, gate, audience, undo and collab rows are fast in test-slides-status.ts' },
  { rig: 'test-slides-morph-tray-browser.mjs', tier: 'full', why: 'drives a browser (about 15 s here): the removed tray measured mid-morph on the starter deck, a looping morph stopped by slide change, Esc and reduced motion, a 600-line morph with paths timed; its layout and duration rules are fast rows in test-slides-morph-config.ts' },
  { rig: 'test-slides-suggest-browser.mjs', tier: 'full', why: 'boots the built shell and drives the picker (about 6 s here): palette, apply, undo and redo, the inspector, a 320px window and a read-only reload; the arranging rules themselves are fast rows in test-slides-suggest.ts' },
  { rig: 'test-slides-fontswap-browser.mjs', tier: 'full', why: 'drives a browser (about 12 s here): six page loads, a save and reopen, a reader copy, a long list at desktop and phone width; the swap rules are fast rows in test-slides-fontswap.ts' },
  { rig: 'test-slides-drop-handle-browser.mjs', tier: 'full', why: 'drives a browser (about 5 min here): some two dozen windows, each waiting out the 2.5 s automatic save several times, and reading real files back' },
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
