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
  { rig: 'test-dash-typeddays.ts', tier: 'fast', why: 'which typed texts are one day and which are two, node only (under 1 s)' },
  { rig: 'test-dash-cellmove.ts', tier: 'fast', why: 'what follows cells that are cut and pasted, 1,500 random workbooks, node only (about 4 s)' },
  { rig: 'test-dash-cellmove-people.ts', tier: 'fast', why: 'the same while others type, 60 random rooms of two, node only (about 8 s)' },
  { rig: 'test-dash-pivotgrid.ts', tier: 'fast', why: 'a pivot in an .xlsx against the page, 400 random ones, node only (about 8 s)' },
  { rig: 'test-dash-pivotcells.ts', tier: 'fast', why: 'what a pivot reads from cells, 150 random rooms of two who move rows and columns, node only (about 2 s)' },
  { rig: 'test-dash-pivotcells-random.ts', tier: 'fast', why: '400 random lists and pivots of them, after every edit against a plain calculation, node only (about 3 s)' },
  { rig: 'test-dash-cellrules.ts', tier: 'fast', why: 'which cells a conditional format of a spreadsheet paints, 150 random rooms of two who move rows and columns, there and back through Excel, node only (about 2 s)' },
  { rig: 'test-dash-fonts.ts', tier: 'fast', why: 'which names of fonts reach the page, sizes, there and back through Excel, two people at one cell, node only (under 1 s)' },
  { rig: 'test-dash-older.ts', tier: 'fast', why: 'a workbook with the newest fields in the build before it, whose code comes out of git, node only (about 1 s)' },
  { rig: 'test-dash-chance.ts', tier: 'fast', why: 'RAND the same for everybody, INDIRECT and OFFSET after what they read, node only (about 1 s)' },
  { rig: 'test-dash-excel-docs.ts', tier: 'fast', why: 'every function against Microsoft\'s own examples, node only (about 1 s here)' },
  { rig: 'test-dash-corrected.ts', tier: 'fast', why: 'corrected dataset cells in everything that reads the column, node only (about 1 s here)' },
  { rig: 'test-dash-xlsx-live-browser.mjs', tier: 'full', why: 'drives a browser (about 10 s here): the import doors, the marks and typing over them. The answers are fast rows in test-dash-xlsx-live.ts' },
  { rig: 'test-dash-alone.ts', tier: 'fast', why: 'dash, acts on one column with sync against the same acts without it, for the one who does them, a colleague and a newcomer; node only (about 14 s; 75 times the runs at a release)' },
  { rig: 'test-dash-conversions.ts', tier: 'fast', why: 'dash, what each choice of a type or a kind in the menu makes of a column, every pair, against a table written by hand; node only (2 s)' },
  { rig: 'test-dash-one-value.ts', tier: 'fast', why: 'dash sync reads, writes and parks a value of a dataset in one way: reads the source; under a second' },
  { rig: 'test-dash-parked.ts', tier: 'fast', why: 'dash rows, columns and sheets deleted and brought back, by one person and by three: every cell against the last write to it; node only (about 10 s)' },
  { rig: 'test-dash-nothing-blank.ts', tier: 'fast', why: 'dash, what is no number in a column of numbers comes in as the text it is, by each of the five ways in; node only (about 1 s)' },
  { rig: 'test-dash-short-steps.ts', tier: 'fast', why: 'dash, 6,000 random short sequences of two people who change the type and the kind of one column, with undo and redo (300,000 at a release); node only (about 10 s)', sweepEnv: { RUNS: '300000' } },
  { rig: 'test-dash-clash.ts', tier: 'fast', why: 'dash, two write in one place unheard of each other, whole windows against the real relay code: who is told, and who is not (about 20 s, nearly all of it waiting for frames)' },
  { rig: 'test-dash-doors.ts', tier: 'fast', why: 'dash, what was typed around a menu item that the random lives do not press: sharing stopped and started, saved as a new workbook, access reset, copies handed out, a sheet imported, one file open twice, a version put back; whole windows, the real relay code (about 20 s, nearly all of it waiting)' },
  { rig: 'test-dash-put-away.ts', tier: 'fast', why: 'dash, what a person put away before the first share (a row, a column, a sheet, a lookup, a type, a choice, a cell, a note, a comment, names, a measure, a version put back, also in the other of two windows) is in nothing that leaves the window, and comes with an undo only as far as that shows it; 80 s, most of it waiting' },
  { rig: 'test-dash-rest.ts', tier: 'fast', why: 'dash, 1,500 lives of three and four people: nobody goes on answering after the last act, and undo between people case by case; node only (about 15 s)', sweepEnv: { RUNS: '60000' } },
  { rig: 'test-dash-number-texts.ts', tier: 'fast', why: 'dash, a number that a change of type made a text is the number again wherever its column is one of numbers: opened, alone, on the wire, and every two changes of one type by two people; node only (about 5 s)' },
  { rig: 'test-dash-value-age.ts', tier: 'fast', why: 'dash, one row of a dataset, two people, every sequence of up to two acts (three at a release) and the longer ones that were wrong once, a column of each type made text and back, and every way to hear of it: the same value and the same age; node only, in four parts side by side (about 50 s on four processors)', sweepEnv: { ACTS: '3' } },
  { rig: 'test-dash-people.ts', tier: 'fast', why: 'dash with every kind of edit at random, one person with undo and several with files, snapshots and a pretend relay; formulas, tabs, datasets, comments; node only (about 20 s)' },
  { rig: 'test-dash-hostile.ts', tier: 'fast', why: 'dash hears wrong edits, snapshots and saved states, one and hundreds; node only (about 6 s)' },
  { rig: 'test-dash-lines-exact.ts', tier: 'fast', why: 'dash inserts and deletes one after another, every range against a plain positional model; node only (about 2 s)' },
  { rig: 'test-dash-calc.ts', tier: 'fast', why: 'dash one calculation of a workbook for all that show it, kept until it changes by any route, and its cost; node only (about 5 s)' },
  { rig: 'test-dash-hide.ts', tier: 'fast', why: 'dash rows and columns hidden, shown, frozen, on paper and through .xlsx, and the step from Excel\'s kept value to dash\'s; node only (under 1 s)' },
  { rig: 'test-dash-previous-version.ts', tier: 'fast', why: 'dash of sync version 3, the real build, and this one: rooms and files; node only (about 2 s, and a fetch of one commit)' },
  { rig: 'test-dash-sheetfilter.ts', tier: 'fast', why: 'a filter on a dash spreadsheet: what is stored, totals, several people at once, nonsense and size; node only (about 15 s)' },
  { rig: 'test-dash-grow.ts', tier: 'fast', why: 'a table on a spreadsheet grows when somebody types below or beside it, three people in any order; node only (about 3 s)' },
  { rig: 'test-dash-grow-browser.mjs', tier: 'full', why: 'drives the built app (about 15 s): typing, Tab, pasting and filling below a table, two windows at once. The rules are fast rows in test-dash-grow.ts' },
  { rig: 'test-dash-sort-people.ts', tier: 'fast', why: 'a list sorted while others work in it: each value stands in the record it was typed for, three people in any order; node only (about 6 s)' },
  { rig: 'test-dash-sheetfilter-browser.mjs', tier: 'full', why: 'drives the built app (about 15 s here): filtered rows on the screen, saved, opened, and after an older dash has changed the file. The rules are fast rows in test-dash-sheetfilter.ts' },
  { rig: 'test-dash-panes-browser.mjs', tier: 'full', why: 'drives the built app (about 20 s here): frozen panes and hidden rows measured on the screen, selecting by row number, the sign on a large .xlsx. The rules are fast rows in test-dash-hide.ts' },
  { rig: 'test-dash-lines-browser.mjs', tier: 'full', why: 'drives two windows of the built app with real keys (about 45 s here), and after every step each formula on screen against a calculation from nothing. The rules are fast rows in test-dash-lines.ts' },
  { rig: 'test-dash-values-browser.mjs', tier: 'full', why: 'opens a workbook some hundred times, with every field replaced, and every view of it (minutes), which is the point of it' },
  { rig: 'test-dash-values-from-browser.mjs', tier: 'full', why: 'imports two dozen prepared files and opens every view of each (over a minute here), which is the point of it' },
  { rig: 'test-dash-pivotcells-browser.mjs', tier: 'full', why: 'drives a browser: a pivot made from cells with the button, live, its range and headings, 50,000 rows (about 20 s)' },
  { rig: 'test-dash-cellrules-browser.mjs', tier: 'full', why: 'drives a browser: conditional formats as they are drawn, the panel, the clipboard, print, and the time that 10,000 rows take (about 20 s)' },
  { rig: 'test-dash-fonts-browser.mjs', tier: 'full', why: 'drives a browser: how large the letters are and where they stand, rows that grow with them, the panel, print (about 12 s)' },
  { rig: 'test-dash-keys-browser.mjs', tier: 'full', why: 'drives a browser: a new line in a cell and in the bar, and the keys for formats, borders, rows and F4 (about 10 s)' },
  { rig: 'test-dash-notes-browser.mjs', tier: 'full', why: 'drives a browser: notes on cells written, read, copied and cut (about 12 s)' },
  { rig: 'test-dash-excellist-browser.mjs', tier: 'full', why: 'drives a browser: an import by drop and seven exports (about 12 s)' },
  { rig: 'test-dash-drop-browser.mjs', tier: 'full', why: 'drives a browser and waits for the automatic save (about 15 s)' },
  { rig: 'test-dash-carry-browser.mjs', tier: 'full', why: 'drives a browser with real keys and a real clipboard (about 15 s here), which is the point of it' },
  { rig: 'test-dash-typing-browser.mjs', tier: 'full', why: 'drives a browser and types every value with real keys at a person\'s pace (about 45 s here), which is the point of it' },
  { rig: 'test-dash-first-share.ts', tier: 'fast', why: 'a workbook gets its keys when it is first shared, in every window, and never again; node only, about 6 seconds' },
  { rig: 'test-dash-deleted-lines.ts', tier: 'fast', why: 'deleted rows, columns and comments leave no window, and come back whole; node only, about 12 seconds' },
  { rig: 'test-dash-back.ts', tier: 'fast', why: 'an undone row, column or tab goes back beside its neighbours, whoever worked there since; node only, seconds' },
  { rig: 'test-dash-rename.ts', tier: 'fast', why: 'a tab, a dataset and a column get other names, taken ones too, and every number stays; node only, seconds' },
  { rig: 'test-dash-tabclick-browser.mjs', tier: 'full', why: 'a real mouse on every tab from every other one, at both ends' },
  { rig: 'test-dash-rename-browser.mjs', tier: 'full', why: 'two windows with real keys; reads the numbers in the cells of both after a rename, and opens each result again' },
  { rig: 'test-dash-two-typing-browser.mjs', tier: 'full', why: 'drives two windows and types every letter with real keys between a colleague\'s edits (about 60 s here), which is the point of it' },
  { rig: 'test-dash-excelresults-browser.mjs', tier: 'full', why: 'drives a browser (about 12 s here). The answers are fast rows in test-dash-excel-docs.ts' },
  { rig: 'test-dash-restore.ts', tier: 'fast', why: 'work restored after a crash, whole windows against the real relay code (about 12 s here, nearly all of it waiting for frames)' },
  { rig: 'test-dash-restore-browser.mjs', tier: 'full', why: 'drives a browser (about 20 s here), waiting out the backup delay for each crash. The rules are fast rows in test-dash-restore.ts' },
  { rig: 'test-dash-sync-large.ts', tier: 'full', why: 'sends up to 6 MB per person through the real relay code at the pace its limits allow (about 16 s here, nearly all of it waiting)' },
  { rig: 'test-dash-open-any-browser.mjs', tier: 'full', why: 'drives a browser (about 15 s here): 24 page loads, one per damaged or unusual workbook, as a file and through loadDoc' },
  { rig: 'test-dash-together.ts', tier: 'fast', why: 'dash features that share a cell or a formula, node only (under 1 s)' },
  { rig: 'test-dash-together-browser.mjs', tier: 'full', why: 'drives a browser (about 8 s here): dash features drawn in one cell, tables against merges and protection' },
  { rig: 'test-dash-outline.ts', tier: 'fast', why: 'the dash outline model (Data ▸ Group) in node, no browser (0.3 s)' },
  { rig: 'test-dash-outline-browser.mjs', tier: 'full', why: 'drives a browser (about 5 s here): grouping, collapsing and level buttons on a spreadsheet, measured with getBoundingClientRect' },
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
  { rig: 'test-dash-numfmt.ts', tier: 'fast', why: 'Excel number-format codes against TEXT(), in node with no browser (under 1 s)' },
  { rig: 'test-dash-numfmt-browser.mjs', tier: 'full', why: 'drives a browser (about 5 s here): the cell panel\'s Custom… code, its live preview and the painted colour' },
  { rig: 'test-dash-xlsx-grid.ts', tier: 'fast', why: 'xlsx worksheets as spreadsheets, import and export round trip, size guards: about 2.5 s alone (most of it the 200,001-cell guard, written stored rather than deflated to keep it there)' },
  { rig: 'test-dash-xlsx-filter.ts', tier: 'fast', why: 'a filtered worksheet in and out, every kind of condition and files that make no sense: about 2 s alone' },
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
  { rig: 'test-dash-notes.ts', tier: 'fast', why: 'pure node, about three seconds: two people at one cell, and the notes of Excel there and back' },
  { rig: 'test-dash-xlsx-kept.ts', tier: 'fast', why: 'pure node, about a second: durations, whole-number rules and print names there and back' },
  { rig: 'test-dash-sound.ts', tier: 'fast', why: 'pure node, under a second: a damaged value costs that value, and what is left out is named' },
  { rig: 'test-dash-storypresent.ts', tier: 'fast', why: 'pure node, well under a second: speaker-notes round trip and the presenting key table' },
  { rig: 'test-dash-starter-browser.mjs', tier: 'full', why: 'a browser rig beyond dash\'s one headless load: about 15 page loads (three timed boots, then the tour measured in all nine locales), roughly 45 s here; the starter\'s numbers and size are in test-dash-starter.ts (fast)' },
  { rig: 'test-dash-dedupe.ts', tier: 'fast', why: 'Remove duplicates / Trim whitespace decisions in node, no browser (under 1 s)' },
  { rig: 'test-dash-dedupe-browser.mjs', tier: 'full', why: 'drives a browser (about 4 s here, one page): the dialog, the banner and undo on both sheet kinds; every decision is a fast row in test-dash-dedupe.ts' },
  { rig: 'test-dash-namebox.ts', tier: 'fast', why: 'named ranges UX rules, Name Box grammar and per-entry name sync, in node (about 1 s)' },
  { rig: 'test-dash-namebox-browser.mjs', tier: 'full', why: 'drives a browser through the Name Box and Name Manager (about 8 s); its rules are fast rows in test-dash-namebox.ts' },
  { rig: 'test-type-boot-browser.mjs', tier: 'fast', why: 'the quick check\'s headless load for type (3 s)' },
  { rig: 'test-type-remote-edit-browser.mjs', tier: 'fast', why: 'about 13 s: two people writing in one document. When it broke, what they typed was mixed letter by letter at the top of it, or gone with a paragraph the other one deleted' },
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
  { rig: 'test-two-places-browser.mjs', tier: 'full', why: 'drives a browser (about 20 s): two people in one text box, 24 rounds at random, each of them away at times. The rules are in test-sync-two-places.ts (fast)' },
  { args: /test-same-as-alone-browser\.mjs .*--rounds 1 --acts 20$/, tier: 'fast', why: 'about 5 s for one app: one person, live and not. A session that spoils what one person does spoils it the same in every copy, and the rigs that compare copies are green' },
  { args: /test-same-as-alone-browser\.mjs --app \w+(?: --turns| --plant --rounds 6)?$/, tier: 'full', why: 'drives a browser, 400 to 800 random acts for each app and form (1 to 2 min each, up to 7 with three side by side on 4 CPUs). A short run is in the quick check (--rounds 1 --acts 20)' },
  { args: /test-format-orders-browser\.mjs --few/, tier: 'fast', why: 'about 4 s in an empty page, no app is built: two people format one line at once, and what a change of the differ or of spaces\' marks costs shows only here' },
  { args: /test-format-orders-browser\.mjs\s*$/, tier: 'full', why: 'drives a browser (about 20 s): every pair of 42 small edits, also where a change arrives in parts. A part of it is in the quick check (--few, 4 s)' },
  { args: /test-spaces-typed-stands\.ts\s*$/, tier: 'full', why: 'about 20 s: 85 cases, each in eight orders over the real relay code. One order of each is in the quick check (--few, 3 s)' },
  { args: /test-slides-ownwords\.ts --lives 2000/, tier: 'full', why: 'about 3 min: 2,000 lives of two to four people in one deck, and as many in which everybody hears everything at once. 60 of each are in the quick check' },
  { args: /test-ownwords\.ts --lives 4000/, tier: 'full', why: 'about 9 min: 4,000 lives of two to four people at random, and as many in which everybody hears everything at once. 120 of each are in the quick check (25 s)' },
  { rig: 'test-spaces-typed-stands-browser.mjs', tier: 'full', why: 'drives a browser (about 140 s): 11 cases by hand in three orders, two people apart in each. The same cases without the screen are in test-spaces-typed-stands.ts --few (fast)' },
  { rig: 'test-slides-typed-stands-browser.mjs', tier: 'full', why: 'drives a browser (about 140 s): 12 cases by hand in three orders, two people apart in each' },
  { rig: 'test-slides-open-places-browser.mjs', tier: 'full', why: 'drives a browser (about 150 s): 30 cases, places held open by hand while another writes there. The rules without the screen are in test-slides-open-places.ts (fast)' },
  { rig: 'test-type-typed-stands-browser.mjs', tier: 'full', why: 'the same for type: 11 cases (about 140 s)' },
  { rig: 'test-spaces-live-random.ts', tier: 'full', why: 'about 13 s: three people write at random over the real relay code, 60 rounds for each of two seeds. The rules are in test-sync-two-places.ts (fast)' },
  { rig: 'test-recovery-notice-browser.mjs', tier: 'full', why: 'about 40 s: seven built apps, each waiting for the pause before a recovery copy eight times. The rules are in test-autosave.ts (fast)' },
  { rig: 'test-start-share-browser.mjs', tier: 'full', why: 'drives a browser (about 2 min here): three built apps, each opened at five widths in three languages, then begun, changed, saved and opened again' },
  { rig: 'test-share-opt-in-browser.mjs', tier: 'full', why: 'about 200 s beside other rigs: three built apps, a fresh browser for each file every Save and Share button writes, and in slides every way an invite from someone who is not the owner can end. The rule itself is in test-share-opt-in.ts (fast)' },
  { rig: 'test-slides-brand-browser.mjs', tier: 'full', why: 'about 33 s here: fourteen page loads (old files with markup or a malformed brand, sync ops, light and dark, save and reopen) and the inspector driven through the file picker. The rules themselves are in test-slides-brand.ts (fast)' },
  { rig: 'test-slides-outline-browser.mjs', tier: 'full', why: 'about 16 s here: two page loads (an editable deck and a reader copy), the dialog driven through ⌘K, the File menu and ⌘Enter, and every new slide visited for its rendered geometry, plus three timed long pastes and a rich-block deck (code, maths, table, picture) visited slide by slide with an undo/redo round trip. The grammar, build and fit are fast rows in test-slides-outline.ts' },
  { rig: 'test-slides-diagrams-browser.mjs', tier: 'full', why: 'about 15 s here: five page loads (a reader copy written to disk, two phone widths), nine live previews redrawn per open, and the click, undo, keyboard and ⌘K paths. The generator rules themselves are in test-slides-diagrams.ts (fast)' },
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
  { rig: 'test-directory-preflight.ts', tier: 'fast', why: 'pure, under 1 s: the checks before the directory\'s first deploy, each missing or wrong value named, on throwaway keys' },
  { rig: 'test-directory-backup.ts', tier: 'fast', why: 'pure, under 1 s: the directory\'s backup objects, the requests to the bucket and the owner\'s tool, against a stand-in bucket, on throwaway keys' },
  { rig: 'test-directory-backup-writes.ts', tier: 'fast', why: '6 s, no browser: when the directory writes its backup and what waits for it, on the real worker in memory with a bucket that fails in every way' },
  { rig: 'test-directory-restore.ts', tier: 'fast', why: '3 s, no browser: a restore of the backup into an empty directory and the check of the bucket, on the real worker in memory' },
  { rig: 'test-directory-stores.ts', tier: 'fast', why: 'pure, under 1 s: every Durable Object of the directory is made in the EU jurisdiction, in one place; a static scan with planted bad inputs, and the real worker' },
  { rig: 'test-id-origins.mjs', tier: 'fast', why: 'a static read of every copy of bento/id\'s origins (0.25 s, no browser), with a planted bad input per rule' },
  { rig: 'test-id-local-e2e.mjs', tier: 'full', why: '351 s here: builds slides and bento/home, runs the directory under wrangler dev (restarted for each clock jump) and three browsers through setup, sign-in, a live deck and a deletion' },
  { rig: 'test-home-web-live.mjs', tier: 'full', why: '13 s here (Chromium; WebKit 15 s): bento/home\'s --live build, real and routed sockets in a browser' },
  { rig: 'test-home-web-writeback.mjs', tier: 'full', why: '76 s here (Chromium; WebKit and Firefox in home-web-writeback-engines): bento/home stage 2 saving through a real handle in a browser' },
  { rig: 'test-site.mjs', tier: 'fast', why: 'the pages of bento.page as text: links, anchors, app states, foreign requests, sizes; node only (about 2 s)' },
  { rig: 'test-site-browser.mjs', tier: 'full', alone: true, why: 'drives a browser (about a minute here): every page at thirteen sizes, contrast by pixels, keyboard, reduced motion, no JavaScript, and it times the first view, which a busy machine slows. Links, states and sizes are fast rows in test-site.mjs' },
  { rig: 'test-home-web-apex-crawl.mjs', tier: 'fast', why: 'a static crawl of site-src for anything that moves a person into home.bento.page without a click (under 1 s, no browser), with a planted bad input per rule' },
  { rig: 'test-sync-session.ts', tier: 'full', why: '20 s: the sync session over many seeded schedules' },
  { rig: 'test-bento-check.ts', tier: 'full', why: '18 s: the bento-check CLI against built shells' },
  { rig: 'test-seal-gate.mjs', tier: 'full', why: '16 s: builds the sealed test shell first' },
  { rig: 'test-webext-id.ts', tier: 'full', why: '15 s: the extension\'s identity agent end to end' },
  { rig: 'test-release-channel.mjs', tier: 'full', why: '10 to 30 s, slides about a minute: rehearses release.mjs three times with a throwaway key (alone, and over a published tree with the pages held and out); the sweep a release needs runs it' },
  { rig: 'test-convert.ts', tier: 'full', why: '12 s: PowerPoint round trips' },
  { rig: 'test-stage0-probes.mjs', tier: 'full', why: '10 s: the stage-0 probe pages against a local server' },
  { rig: 'test-media-autoplay.ts', tier: 'full', why: '9 s: media playback across slide changes' },
  { rig: 'test-browser-guard.mjs', tier: 'full', why: '9 s: kills browsers on purpose' },
  { rig: 'test-directory-restore-fleet.ts', tier: 'full', why: '24 s: two runs of fifty accounts changing by chance over weeks, lost in the middle of it, restored and compared entry by entry' },
  { rig: 'test-directory-roster.ts', tier: 'full', why: '9 s: the directory roster over its full matrix' },
  { rig: 'test-directory-g-rows.ts', tier: 'full', why: '7 s here: security\'s option-G rows on the real directory, among them 17 browser keys renewed to their 7-day cap' },
  { rig: 'test-shell-standalone.mjs', tier: 'full', why: '9 s: every app\'s shell in a browser' },
  { rig: 'test-dash-recordcard.ts', tier: 'fast', why: 'the record card\'s editor mapping and its write parity with the grid editor: under 1 s, no browser' },
  { rig: 'test-dash-recordcard-browser.mjs', tier: 'full', why: '8 s here: five page loads of the built dash shell driving the record card by keyboard and mouse; the parity rules are in test-dash-recordcard.ts (fast)' },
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
  { rig: 'test-dash-people-browser.mjs', tier: 'full', why: 'the built dash shell in Chromium, people joining on the same-machine channel' },
  { rig: 'test-dash-net-back-browser.mjs', tier: 'full', why: 'two contexts on the built dash shell and the real relay code, one offline until its pause is long (about 15 s, most of it waiting)' },
  { rig: 'test-dash-net-back.ts', tier: 'fast', why: 'dash sessions and the real relay code in one node process, a lost line and the browser saying it is back (about 4 s)' },
  { rig: 'test-dash-keyproof-room.ts', tier: 'fast', why: 'two dash sessions and the real relay code in one node process (about 3 s)' },
  { rig: 'test-spaces-people-browser.mjs', tier: 'full', why: 'the built spaces shell in Chromium, people joining on the same-machine channel' },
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
  { rig: 'test-dash-palette.ts', tier: 'fast', why: 'the command palette\'s registry and matcher in node, no browser (0.3 s): every route lands on a real door, every label is in every catalog' },
  { rig: 'test-dash-palette-browser.mjs', tier: 'full', why: 'drives a browser (about 14 s here): four page loads, the palette run through freeze, insert sheet, find, a greyed row, Escape, an open cell edit and the offline Go live gate; its routes and matching are fast rows in test-dash-palette.ts' },
  { rig: 'test-dash-pagesetup.ts', tier: 'fast', why: 'dash page setup in node, no browser (about 1 s): the field read as untrusted, the printout markup it drives, the Excel header/footer codes and the xlsx mapping' },
  { rig: 'test-dash-pagesetup-browser.mjs', tier: 'full', why: 'drives a browser (about 12 s here): seven print jobs through the real dialog printed to PDF and read back page by page. The rules are in test-dash-pagesetup.ts (fast)' },
  { rig: 'test-slides-morph-tray-browser.mjs', tier: 'full', why: 'drives a browser (about 15 s here): the removed tray measured mid-morph on the starter deck, a looping morph stopped by slide change, Esc and reduced motion, a 600-line morph with paths timed; its layout and duration rules are fast rows in test-slides-morph-config.ts' },
  { rig: 'test-dash-chart-kinds.ts', tier: 'fast', why: 'dash chart types to charts-lite options and back in node, no browser (0.2 s): area, donut, combo, the secondary axis, and an unknown kind kept and drawn as columns' },
  { rig: 'test-dash-chart-kinds-browser.mjs', tier: 'full', why: 'drives a browser (about 8 s here): area, donut, combo and a secondary axis made from a selection and measured in the kernel\'s SVG, with undo and a save and reopen; the mapping itself is fast rows in test-dash-chart-kinds.ts' },
  { rig: 'test-dash-protect.ts', tier: 'fast', why: 'dash protected sheets and ranges in node, no browser (about 1 s): every patch op guarded or exempt through a real Store, plus CRDT rows' },
  { rig: 'test-dash-protect-browser.mjs', tier: 'full', why: 'drives a browser (about 18 s here): typing, paste, Delete, the panel and both dialogs on the built shell; the op-by-op guard table is fast in test-dash-protect.ts' },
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
  { rig: 'test-dash-release.ts', tier: 'fast', why: 'reads five files and the built shell (0.1 s): the release link, the notices, the opening screen and the changelog lead-ins of a shell that cannot be corrected once somebody has it' },
  { rig: 'test-dash-findcells.ts', tier: 'fast', why: 'find and replace on spreadsheets in node, through the real calculation and a Store with its protection (about 2 s, half of it one sheet of 300,000 cells)' },
  { rig: 'test-dash-find-browser.mjs', tier: 'full', why: 'drives a browser (about 25 s): the bar by the keyboard, and 100,000 rows searched and replaced; what is found and written is fast in test-dash-findcells.ts' },
  { rig: 'test-dash-nocopy-browser.mjs', tier: 'full', why: 'drives a browser (about 75 s, most of it the pauses between two automatic saves): a missing or late recovery copy with damage, a dropped workbook and one that is only shown; test-recovery-notice-browser.mjs has the rest, for every app' },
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
