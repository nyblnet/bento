# Improvement brief: bento/form (form/)

_Scouted 2026-12-21 by the cloud coordinator from main @ 2fffc69. A starting point, not gospel: verify against the code._

## What it is today

A form that is one HTML file: the owner file builds, previews and holds every response; a form copy for people to fill in (no private key); and a shared-device collector. Responses travel as end-to-end sealed envelopes (ECDH P-256 + AES-GCM), as a .bento-response file or a pasted code. The owner file imports them, summarises them with plain bar lists, and exports CSV or a typed bento/dash dataset. On main the builder is still one long column of labelled fields, and fill mode is plain.

## Maturity

Unreleased (0.1.0, "construction site" per README). About 6.5k lines of TS in form/src (main 1462, fill 1180, builder 974, model 703, box 636, resultsview 588, logic 497), 8 locales plus en, 9 rigs (7 node: model/logic/seal/results/dashdoc/box/i18n; 2 browser: test-form-browser.mjs incl. --collector rows on Chromium and WebKit, and test-form-password-browser.mjs). Working end to end today:
- 17 question types plus note: text, paragraph, choice, multi, dropdown, scale, number, date, yesno, rating, ranking (up/down buttons), matrix, time, email, url, phone, consent, with "Other" on choice and multi.
- Multi-page forms with show-when conditions on pages and questions (data only). These hide questions; nothing jumps between pages.
- An optional quiz: practice mode carries the key in the form copy, graded mode keeps it in the owner file.
- Form copy and collector saves. Sealed submit, import of a file or code, de-duplication, and refusal of a response sealed for another form.
- The collector's multi-window lock and merge, very hardened.
- Password (bento/enc) on the owner file.
- Results: Summary tab (bar lists) and Responses tab, mark as test, CSV and dash hand-off.
- Undo/redo, Ctrl+S, theme choice, language picker, Copy JSON / Replace from JSON (the AI round-trip).

Missing:
- No network code at all. The online collection client (box.ts, outbox.ts) is written and tested against a mock, but nothing imports it and the relay has no route for it.
- No signed self-update, no collab, no first-page thumbnail preview, no print, no images or media in questions.
- No page-jump branching, no answer piping, no hidden or URL-prefilled fields, no file upload or signature, no calculated variables, no templates beyond one starter (team picnic sign-up).

## Leader to beat

Google Forms. Microsoft Forms is the close second in M365 shops.

## Disruptor to beat

Tally (tally.so). It beat Typeform on growth with a Notion-like, keyboard-first doc builder and an unlimited free tier that includes logic, calculations, hidden fields and file upload. It is the one to beat on builder speed and on value for money. Typeform stays the reference for the one-question-at-a-time feel and its endings and recall, which #1142 already starts to match.

## Leader's strengths

- Zero-friction start: free, a blank form in one click, everyone already has an account, a link to share
- Section branching: 'go to section based on answer' on choice questions, plus 'after section N continue to…'
- Automatic response summary: pie and bar charts per question, a per-question view, an individual-response pager with prev/next, and 'accepting responses' on/off
- Live link to Google Sheets: responses stream into a spreadsheet, one row per response
- Response validation rules: number ranges, text length, regex, 'select at least/at most/exactly N' on checkboxes
- Quizzes: answer key, points, feedback per answer, release scores later, auto-grading
- File upload to Drive, collecting emails, limiting to one response, pre-filled links via URL params
- Real-time co-editing of the form by several owners, plus templates and a theme picker (header image, colour, font)
- Microsoft Forms adds: Copilot drafting a form from a prompt, Excel sync, Teams polls, a branching overview, NPS and ranking questions with charts

## Disruptor's strengths

- Doc-style builder: type '/' to insert any block, write a form like a Notion page, Markdown-ish shortcuts, paste text and it becomes questions and options
- Generous free tier: unlimited forms and responses, logic and file upload free
- Conditional logic with jumps, show/hide, and calculated fields (sum a price, score a personality, then show the result)
- Answer piping (@mention a previous answer inside a later label), hidden fields filled from URL params, prefill
- Multiple pages with custom endings and redirects. Partial submissions. Signature, payment (Stripe), rating, ranking, matrix and file-upload blocks
- Beautiful defaults with little effort: themes, custom CSS, a cover image, embeds and popups
- Typeform-style one question at a time (Typeform itself: conversational flow, keyboard A/B/C choice and Enter to continue, logic jumps, outcome quizzes, video in questions, multiple endings)

## Bento's structural edge

- End-to-end sealed responses. Google, Microsoft, Typeform and Tally all read every answer on their servers. Here only the owner file can open a response, and a lost collector gives nothing away. This is a real selling point for HR complaints, medical intake, whistleblowing, research ethics and union votes. Surface it in the UI (a 'Only you can read these answers' badge in the form copy, and a key fingerprint the owner can compare).
- Works with no network at all: a form copy emailed as an attachment, on a USB stick, or air-gapped, and a shared-device collector kiosk for fieldwork, clinics and events. None of the leaders does offline collection without a paid app.
- No account for either side: the respondent needs no login and the owner needs no SaaS seat. Unlimited forms and responses forever, which beats Tally's free tier structurally rather than on price.
- The results live in the same file as the questions: one artifact to archive, password-encrypt (bento/enc) or hand to an auditor, with a typed hand-off to bento/dash instead of a cloud Sheets dependency.
- The answer key never leaves the owner file in a graded quiz, so a cheat cannot read it from page source. That is impossible to guarantee on Google Forms and Typeform, where the key ships to the client for instant grading.
- Signed updates and a frozen format: a form built today still opens and still accepts responses in ten years. No vendor can shut it down or paywall it.
- Answers are keyed by id, so translating or renaming a question never corrupts collected data. Multilingual form content (one form, labels per locale, chrome following the reader) is a natural extension that Google lacks entirely.
- A printable paper version of the same form for offline or mixed-mode surveys, whose answers can be keyed back in through the collector. Web-only competitors print badly.

## Gaps vs bento/slides

- Chrome. On main the builder is one long column. #1141 brings slides' layout (outline, canvas, Question/Logic/Form inspector, icon bar, ink Save). After it lands there is still no right-click context menu, no command palette and no multiselect for bulk edit or move.
- No shortcuts sheet or overlay (slides has editor/shortcuts.ts and hints/tips). Shortcuts today are only Ctrl+S, undo/redo and the tab arrows; #1141 adds outline arrows and Alt+Up/Down.
- No first-page preview thumbnail (slides' preview.ts plus kernel registerPreview), so every form, form copy and collector thumbnails as the boot splash in Finder, iOS Files and bento/home. It must never be written for an encrypted owner file.
- No version history UI. Slides has File ▸ Version history over the kernel autosave versions; form uses recovery only.
- No collab or People panel. Slides has a live E2EE session; form ships without collab. That is allowed by PLATFORM §10, but co-editing is a leader feature.
- No signed self-update (PLATFORM §6). main.ts deliberately leaves out the kernel update module.
- No share or present surface. Slides has share.ts, present mode and an audience window. Form could have a 'present results' or live-tally mode and a share sheet that explains how to send the form copy.
- No media: no images or video in questions, options or the header, and no asset store (slides has assets.ts, crop, media).
- No print or export (slides has printpages.ts and exportimages). Form has no print stylesheet for the form, the summary or a single response.
- Polish: the results are text bar lists only, and no charts.ts equivalent is shared. Slides has rich charts with morphs.
- Rigs: 9 versus about 158 for slides. Nothing guards a11y (axe-style), RTL, 320px reflow in the builder, or visual regressions.
- i18n: 8 locales plus en, matching slides' catalogs, but no i18n packs (slides/src/i18n/packs). The pseudo-locale check exists.
- Starter: one demo form versus slides' showcase starter deck that teaches the whole app. There is no template gallery.

## Top gaps, ranked

- 1. Design tab: the theme and one-at-a-time UI in the builder. #1142 adds `theme` (presets THEMES, applyTheme, contrast checks) and `settings.oneAtATime` with NO builder UI. Add a Design section to #1141's Form inspector tab: preset swatches, accent and background pickers that show the contrast verdict inline, font, corners and header style, the one-at-a-time toggle, and a live canvas preview. Files: form/src/builder.ts (post-#1141), form/src/theme.ts, all 8 i18n catalogs plus repack, and test-form-browser rows. Start this only after #1141 and #1142 merge, or stack it on them.
- 2. Branching: jump to page, plus multiple endings. Add data-only jump rules to the format: per page `next` (a page id or 'submit'), and per choice/dropdown/yesno option `goto` evaluated in logic.ts. Add endings: a list of thank-you screens, each with its own showIf, beating settings.confirm. Validate against loops and backward jumps (lint), keep formRev semantics, add a Logic-tab editor and a 'flow' overview list in the outline. Files: model.ts (additive fields plus parseDoc repair), logic.ts visibleIds/path, fill.ts navigation, builder.ts, test-form-logic.ts rows, a DECISIONS entry. This matches Google's 'go to section' and Typeform/Tally logic jumps.
- 3. Results that beat Google's summary. Add an SVG chart per type: bar/donut for choice; a histogram for number, scale and rating; mean, median, NPS and promoter split for a 0-10 scale; average position for ranking; a heatmap for matrix; a timeline of responses per day. Add a filter bar (by answer, by date range, include tests) that applies to the summary, CSV and dash export. Add an individual-response pager with prev/next, search and delete, and a print stylesheet for the summary and for one response. Keep 'never colour alone'. Files: results.ts (pure stats plus filters), resultsview.ts, views.css, test-form-results.ts.
- 4. Recall/piping, hidden fields and prefill. `{{q-id}}` tokens in labels, help, notes and endings resolve to earlier answers at render time through textContent only (slides' `{{field}}` precedent; the model stores the raw token). Add a builder '@' insert that picks an earlier question. Add a `hidden` item type whose value comes from the form copy's URL hash (`#prefill=` or `?name=`, which works on file:// hash), so one form copy serves many campaigns or invitees. Prefill visible questions the same way, plus a 'Copy prefilled link' helper. Files: model.ts, fill.ts, logic.ts, builder.ts; no network.
- 5. Tally-speed builder: '/' quick insert on an empty line or in the canvas, paste multi-line text into an option list to make one option per line, paste a question outline ('1. Question?\n- a\n- b') to create questions, Duplicate page, and multiselect plus a context menu (move to page, require, delete). Add a template gallery on New (event RSVP, NPS feedback, job application, order form, quiz, consent/intake, course evaluation) as fixed documents in a starter module. Files: builder.ts, starter.ts → templates.ts, and i18n for the template chrome (template content stays author text).
- 6. File upload and signature questions, sealed. A `file` item (accept list, max size) and a `signature` item (a pointer-drawn path stored as compact SVG path data). Bytes ride inside the sealed envelope, which needs MAX_RESPONSE_BYTES and size-bucket changes in seal.ts and a frozen-vector review (`v:1` stays readable; maybe an envelope v2 for large payloads). The owner sees thumbnails and downloads each file from Results. Biggest structural win over Google, whose uploads need a Google account and Drive. Requires a DECISIONS entry. Note the collector's MAX_SEALED_BYTES.
- 7. Validation rules and closing. Add 'select at least/at most/exactly N' for multi; min/max length and a pattern for text (a safe regex with a length cap and a timeout guard, or a fixed set of patterns); integer-only numbers; date min/max; and a `closesAt` / 'closed' message in settings, which the form copy honours client-side, with the owner's import flagging late responses. Files: model.ts, logic.ts validate, fill.ts messages, builder inspector, test-form-logic rows.
- 8. First-page thumbnail preview plus a printable paper form. Wire kernel registerPreview (slides/src/preview.ts pattern): a still card of the title, description and first questions for the form copy and the collector. It must be off for an encrypted owner file and must contain no responses; the owner file shows only title and count, or nothing. Separately, add '@media print' plus 'Print blank form…' (boxes to tick, lines to write on) and 'Print my answers' or 'Save a receipt' for the respondent after Submit (Google's 'send me a copy', with no email needed). Files: main.ts, fill.ts, styles/views.css, a new preview.ts, and a shell-gate or preview test.
- 9. Calculated variables and outcomes. Data-only expressions, no code: per-option points into named variables (score, price, outcome tallies), simple sums and products over number answers, used in conditions, endings ('Your total: {{var:price}}') and results columns. Covers Tally calculations and Typeform outcome quizzes. Files: model.ts (a `vars` schema), logic.ts evaluator with bounded ops, builder Logic tab, test-form-logic rows.
- 10. Multilingual form content. Optional per-item `i18n: {de: {label, help, options:{id:label}}}` plus a form-level list of languages. The respondent's language picker (already in the form copy header) then switches content as well as chrome, and answers stay keyed by id, so the results merge across languages. Add a builder 'Translate' view laid out as a side-by-side grid. Beats Google outright and matches Typeform/Tally paid tiers.
- 11. Shortcuts sheet, version history and an a11y rig. A '?' overlay listing every shortcut (as slides' editor/shortcuts.ts does). File ▸ Version history over the kernel autosave versions (restore through store.replaceDoc, undoable; never for an encrypted file). A browser rig that runs an axe-like audit (labels, roles, focus order, 44px targets, forced colours, RTL in ar or he pseudo, 320px reflow) on the builder, fill and results.
- 12. Online collection, the network slice. Wire box.ts and outbox.ts behind an explicit owner opt-in ('Collect online'): the form copy posts sealed envelopes with proof of work, and the owner file pulls and purges. This is BLOCKED on the relay route (server/sync-worker has no /m/{addr} mailbox) and needs a DECISIONS entry, because it ends 'a form never phones home'. Do it only after the serialized server change lands. Signed self-update (PLATFORM §6) belongs to the same 'form gets network code' decision.

## Open PRs in this zone (do not duplicate)

- #1141 (form-chrome) 'bento/form: a builder laid out like bento/slides'. Rewrites form/src/builder.ts (+1068/-208) and adds builder.css and icons.ts. Adds an outline (pages and questions, drag and Alt+Up/Down reorder, To-fix list), a canvas with in-place editing of the selected card and an Add-question menu, an inspector with Question/Logic/Form tabs, and slides' bar (insert tools for 8 types, a menu of every type, Add page, icon undo/redo, ink Save). 40 strings in all 8 catalogs; main.ts +40; 6 rows in test-form-browser.mjs §6b. No format change. Do not redo builder chrome; build on it.
- #1142 (form-fill) 'bento/form: themes, one question at a time, and a polished fill mode'. Adds an optional `theme` to the format (accent, background, font, corners, header; validated in parseDoc), a new form/src/theme.ts with presets (paper, ocean, forest, sunset, ink, mono) and AA contrast checks, and `settings.oneAtATime` (Enter to continue, A-Z picks an option, animated steps). Restyles fill mode with cards, a progress bar, whole-row options and 44px targets. fill.ts +256, views.css, model.ts +89, a DECISIONS entry, 19 model rows and 16 browser rows. Explicitly NO builder UI for the theme or for one-at-a-time, so that is the natural next PR.
- No other open PR touches form/ or the test-form-* rigs; checked the files of every open PR. #1105 (box.ts reaches the relay through the kernel's netFetch) and #1084 (collector never overwrites) are already merged.
- Collision note: #1141 and #1142 both edit main.ts, styles.css, contract.ts, CHANGELOG and all 8 catalogs plus packed.ts. Any new form PR should branch from main after both merge, or stack on them, and rebase its i18n packed.ts by re-running build-form-i18n.mjs rather than hand-merging.

## Kernel/server needs (serialized zone)

- A relay mailbox route for online collection: POST /m/{addr} for append with a proof-of-work stamp, /m/{addr}/ctl for signed config and purge, and an owner read. server/sync-worker has no such route today. The wire is specified at the top of form/src/box.ts, and scripts/lib/mock-mailbox.mjs is the reference. This is a server-zone, serialized change, plus a DECISIONS entry ending 'no network code' for form.
- Signed self-update for form (PLATFORM §6): the kernel update module plus the releases/form manifest path. The manifestUrl is already configured in main.ts but the update module is deliberately not imported. Probably app-zone wiring, but it touches release tooling (scripts/release.mjs, conformance) and the bento.page releases.
- Shared charts: if form's results charts should match slides and dash, a kernel-level small SVG chart helper (bar, donut, histogram) would avoid a third copy. Otherwise keep it app-local.
- Collab for the builder (PLATFORM §5/§9): a kernel SyncHost plus a form DocShape (src/sync/crdt.ts and session.ts). Responses must stay OUT of the CRDT (they are owner-only and sealed); only pages, items and settings converge. The app-side files are small, but it needs kernel review of the shape.
- Larger sealed envelopes for file upload: seal.ts is app-local, but if the envelope gains a v2 for big payloads, and kernel save or recovery size limits matter for the owner file, check the kernel autosave and IndexedDB budgets.
- A first-page preview through kernel registerPreview. It probably already exists for slides; confirm the API is app-agnostic before using it from form.

## Commands

- cd /home/user/bento/form && npm ci
- cd /home/user/bento/form && npm run build   # tsc -b typecheck + vite build
- cd /home/user/bento/form && npx tsc -b   # typecheck only
- cd /home/user/bento/form && npm run build:single   # -> form/dist-single/Bento_Form.bento.html (unsigned local build)
- cd /home/user/bento/form && npm run dev   # vite dev server
- node scripts/test-form-model.ts && node scripts/test-form-logic.ts && node scripts/test-form-seal.ts && node scripts/test-form-results.ts && node scripts/test-form-dashdoc.ts && node scripts/test-form-box.ts && node scripts/test-form-i18n.ts
- node scripts/test-form-browser.mjs   # needs build:single first; PLAYWRIGHT_MODULE=<path>/playwright/index.mjs if playwright is not resolvable (CI pins playwright@1.61.1)
- node scripts/test-form-browser.mjs --collector   # full tier; also BENTO_BROWSER=webkit
- node scripts/test-form-password-browser.mjs   # full tier
- node scripts/build-form-i18n.mjs   # repack src/i18n/packed.ts after editing any catalog; names missing strings
- node scripts/check.mjs --affected   # the quick check every change must pass (--dry-run to see the plan)
- node scripts/check.mjs --red-on-base test-form-browser.mjs   # prove new rows fail on base, as #1141 did
- localStorage['bento-lang']='x-pseudo' then reload   # find strings that missed t()

## Docs to read

- /home/user/bento/form/README.md
- /home/user/bento/form/CHANGELOG.md
- /home/user/bento/form/src/model.ts (header rules 1-7: this IS the format)
- /home/user/bento/form/src/contract.ts (module seams)
- /home/user/bento/form/src/box.ts (top-of-file wire spec for online collection)
- /home/user/bento/docs/DECISIONS.md, the bento/form entries at lines ~17501, ~17771, ~18235 and ~18270 (one format two copies; collector holds only ciphertext; collector never overwrites; window-lock wait)
- /home/user/bento/docs/PLATFORM.md (§1 one file, §2 splice contract, §3 format additivity and docId, §4 save/enc, §6 signed updates, §8 i18n, §10 new-app checklist)
- /home/user/bento/docs/PARALLEL-WORK.md (form/ is its own zone; kernel/ and server/ are serialized)
- /home/user/bento/docs/i18n-packs.md
- /home/user/bento/AGENTS.md
- /home/user/bento/.github/checks/ci-form.yml and /home/user/bento/scripts/lib/test-tiers.mjs (form rows at lines ~70-73)
- /home/user/bento/slides/CLAUDE.md (reference: preview.ts thumbnails, autosave and version history, dynamic {{fields}}, shortcuts, inspector layout)
- /home/user/bento/slides/src/preview.ts, slides/src/editor/shortcuts.ts, slides/src/editor/inspector/ (patterns to copy)
- PR #1141 and #1142 diffs (gh api repos/nyblnet/bento/pulls/1141/files, .../1142/files) before touching builder.ts, fill.ts, model.ts or the catalogs
