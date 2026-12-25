# Improvement brief: bento/type (type/)

_Scouted 2026-12-21 by the cloud coordinator from main @ 2fffc69. A starting point, not gospel: verify against the code._

## What it is today

An unreleased, paginated word processor that runs in a single HTML file. It is aimed at contract and professional writing: deterministic pages, tracked changes, redline and compare, signature chains, citations, math and mail merge. It is deep on that review and typesetting machinery but behind on everyday editing integrity, interop (.docx/.md), accessibility and chrome polish.

## Maturity

Not released. README calls it 'a construction site, not a product'. It has no entry in scripts/apps.mjs and nothing published at bento.page/releases/type/, and CHANGELOG is [Unreleased] only. The format is 'bento/type' v1 (flat block list of TEXT + MARKS, see DECISIONS 2026-08-10). Size: about 20.6k lines in type/src (about 60 TS/CSS files plus cite/, math/, sync/, i18n/), 41 rigs (scripts/test-type-*.ts|mjs, roughly 32 node and 9 browser) against 158 for slides, and 8 bundled UI languages. What works end to end today: contentEditable editing over a model-owned caret (para/h1-3/quote/ul/ol with levels, table cells as blocks, image, caption, toc, math, embed); measured pagination with footnotes, page setup and portrait/landscape; print/PDF through an inert print frame under CSP; tracked changes (track.ts, review.ts) and comments with replies and resolve; snapshot redline, plus compare against another file as a view; a signature chain over JCS+NFC canonical bytes (canon.ts); citations with a BibTeX import and bibliography; cross-references, fields, mail merge, and live cells from embedded Dash sheets; optical margin alignment (micro.ts); autosave and recovery with a restore gate; live collab (BroadcastChannel plus the relay behind a Share popover, block-level presence only); a first-page no-JS preview for thumbnailers; and a can't-open refusal. Known broken (BROKEN classes in scripts/test-type-fuzz-browser.mjs): 'spaces' (edge/double spaces collapsed), 'xbold' (bold across blocks), 'pastesp' and 'pasteN' (paste), and 'table' (caret after Insert ▸ Table). Open PRs #1148 and #1150 target spaces and paste. Missing entirely: .docx import and in-app .docx export, Markdown in/out, password protection or a password gate ('bento/type has no password gate', main.ts around line 113), remote carets, table row/column delete and merged cells, a context menu, a command palette, templates and language packs.

## Leader to beat

Microsoft Word, with Google Docs as the co-leader for real-time collaboration and sharing.

## Disruptor to beat

iA Writer is the one to beat. Its pitch is the same as Bento's (plain files you own, offline, no account, typography first), so Bento has to beat it on its own ground while also doing pages, review and signing. Typst is the secondary challenger on typesetting: math, citations and deterministic layout.

## Leader's strengths

- Word: .docx is the lingua franca. Contracts are exchanged as redlined .docx with Track Changes and comments that round-trip between firms.
- Word: Track Changes with accept/reject per change, Compare documents and Combine, which legal and procurement teams depend on.
- Word: reliable pagination, headers and footers, page numbers, sections with different orientation, columns, styles that cascade, and a navigation pane.
- Word: full tables (insert/delete rows and columns anywhere, merge and split cells, column widths, repeat header row, table styles).
- Word: templates gallery (letters, résumés, reports), mail merge, TOC, citations and bibliography, captions and cross-references, and an equation editor.
- Word: right-click context menus everywhere, the Ribbon plus Tell Me / command search, and keyboard shortcuts for every style.
- Word and Docs: spelling and grammar, Editor suggestions, and now Copilot/Gemini drafting and rewriting.
- Docs: zero-install real-time co-editing with live colored carets and selections, suggestion mode, @mention and assign comments, and version history with named versions.
- Docs: share by link with viewer, commenter or editor roles; it works on any device, including a mobile reader.
- Docs: paste from anywhere keeps structure; Markdown autoformat; export to .docx, PDF, .md and .odt.

## Disruptor's strengths

- iA Writer: Focus Mode (dims everything but the current sentence or paragraph) and typewriter scrolling (the caret line stays vertically centered).
- iA Writer: carefully tuned typography (Duospace/Quattro fonts, measure, line height) and a calm, nearly chrome-free UI.
- iA Writer: plain Markdown files you own, stored where you want, offline, no account, no lock-in.
- iA Writer: Syntax Highlight (adjectives, nouns, verbs) and Style Check (fillers, clichés, redundancies) for editing prose.
- iA Writer: an Authorship feature that marks AI-pasted text versus human-typed text.
- iA Writer: Preview and Templates export to beautifully typeset PDF, .docx and HTML; content blocks transclude files, images and CSV tables.
- iA Writer: a word and character goal and reading time in a minimal status line, and a library with sidebar navigation of headings.
- Typst (secondary): instant incremental typesetting with high-quality math, bibliography (BibTeX and Hayagriva), cross-references and deterministic output, plus real-time collaboration in its web app.

## Bento's structural edge

- The file IS the contract. Tracked changes, comments, redline history and a signature chain (canon.ts) travel inside one emailed .html, with no Word-versus-Docs fidelity loss and no shared drive or account.
- Deterministic pagination: a saved file carries page boxes measured once, and micro.ts guarantees that microtypography never moves a break. 'Page 7, clause 4.2' means the same thing for every reader, which Word cannot promise across machines.
- Verifiable signatures over canonical bytes (RFC 8785 + NFC) inside the document, so a signed agreement can be checked offline years later without a DocuSign account.
- Live cells (live.ts): a number in the prose is bound to a figure in an embedded Dash sheet and cannot drift. Neither Word nor iA Writer has this offline.
- It is offline and owned like iA Writer, but it opens anywhere a browser exists, including phones, with no app install. Recipients need nothing to read, comment or sign.
- Peer collaboration needs no account: BroadcastChannel across tabs plus an E2E relay, owner-keyed rooms and a view-only copy tier (share.ts). This gives Docs-like co-editing without handing the document to a cloud provider.
- Signed self-update: the shell upgrades itself through a signed manifest, so a document never becomes unopenable by an old app version and is never upgraded silently by a vendor.
- Every saved file has a no-JS first-page preview (preview.ts), so a folder of contracts thumbnails as real pages in Finder, QuickLook and Files, which .docx does not do without Office.

## Gaps vs bento/slides

- Release status: slides is released and signed with a real CHANGELOG and a release-registry entry. type has never shipped, has no scripts/apps.mjs entry, and its CHANGELOG is empty.
- Chrome: slides has a three-zone bar, a wordmark File menu, a split Save button, a Settings dialog with a language picker, a shortcuts sheet and one tooltip module. type has an ad hoc bar with icon buttons, a ⋯ menu and an Insert dropdown; open PR #1146 ports slides' arrangement.
- Command palette and context menus: slides has editor/commands.ts and editor/ctxmenu.ts. type has neither, so there is no right-click on tables, images or text and no searchable command list.
- Hints and tips: slides has editor/hints.ts, tips.ts and presence toasts. type has none (#1146 adds hints.ts).
- Inspector: slides has a structured editor/inspector/ directory. type's props.ts is one 613-line panel with Text, Picture, Table and Caption sections.
- Accessibility: about 22 aria/role attributes in type/src against about 240 in slides/src. type has no a11y rig, and its menus, tabs and segmented controls lack roles and arrow-key navigation.
- i18n: slides bundles 8 core languages and has 22 downloadable language packs (docs/i18n-packs.md). type bundles 8 and has no packs.
- Collab: slides has follow mode (follow.ts), presence toasts and the audience window. type shows block-level presence chips only, with no remote carets or selections and no follow.
- Security: slides has password protection and a password gate. type has none, and an encrypted type file lands on the can't-open refusal.
- Interop: slides links to a .pptx importer and exporter (bento.page/convert) and exports images and SVG. type has no .docx import, its .docx export (convert/src/export-docx.ts) is not wired into the app or the convert page, and it has no Markdown in/out.
- Paste and clipboard: slides has editor/clipboard.ts, paste.ts and markdown.ts. type's paste and copy are still known-broken fuzz classes; #1150 adds paste.ts.
- Starter content: slides has starterdeck.ts and blueprints. type has one hard-coded sample MSA in main.ts and no templates.
- Present and share: slides has present mode, the audience window and speaker layout. type has no equivalent reading or publishing view for recipients on phones.
- Rigs: 158 slides rigs against 41 for type. type has no a11y, contrast, keyboard-navigation or collab-UI browser rigs.

## Top gaps, ranked

- 1. Close the remaining editor-integrity fuzz classes (after #1148 and #1150 land; rebase on them, since both rewrite editor.ts and scripts/test-type-fuzz-browser.mjs). Fix 'xbold' so marks apply across a multi-block selection (editor.ts toggle → inline.ts toggleMark per block, one undo step). Fix 'table' so Insert ▸ Table puts the caret in the first cell. Move both to HOLDS. Then add new op classes: list indent/outdent, style change, delete across table cells, undo of paste, and IME composition (compositionstart/end). Every other feature depends on this.
- 2. Word interop, export first. Split a DOM-free light parse entry out of type/src/model.ts (model.ts currently reaches render via xref.ts and features via fields.ts). Then wire File ▸ Export ▸ Word (.docx) in-app using convert/src/docx-write and export-docx.ts. convert/ is another zone, so coordinate or keep that side minimal. Add a rig that round-trips the sample MSA and checks for a fidelity report with no losses for supported features.
- 3. .docx import with tracked changes and comments: add type/src/docx-import.ts. Read the zip with kernel/src/convert/zip.ts and map w:p/w:pStyle → para/h1-3/quote, numbering → ul/ol levels, w:tbl → cell blocks, and w:b/i/u/strike → marks. Map footnotes → doc.footnotes, w:comment → comment threads, and w:ins/w:del → track.ts revisions. Reuse #1150's HTML→blocks mapping where it overlaps. Importing a redlined .docx from opposing counsel without losing the redline is the core use case for a lawyer switching from Word.
- 4. Markdown in/out: Export ▸ Markdown (.md), Copy as Markdown, and open or drop a .md file into a new document (headings, lists, quotes, emphasis, links, footnotes [^n], tables, $math$). This lets iA Writer and Obsidian users move their files in and back out. Keep it in a DOM-free type/src/markdown.ts with a node rig.
- 5. Writing mode to beat iA Writer on its own ground: Focus mode (dim all but the current sentence or paragraph, drawn in the #deco overlay or with a CSS class, never in the model) and typewriter scrolling. Add a 'Draft' view (continuous, unpaginated, comfortable measure) beside 'Page' view, and a word-count goal and reading time in the status pill. Register shortcuts through #1148's labelled registerKey. Add a browser rig that measures with getBoundingClientRect (see the CLAUDE.md testing gotcha).
- 6. Accessibility pass plus a new scripts/test-type-a11y-browser.mjs, modelled on scripts/test-dash-a11y.ts and open PR #1151 (talk a11y). Make the editor role=textbox with aria-multiline and a label. Give the sidebar tabs and the navSeg segmented control tablist/tab roles with arrow keys. Move the Insert, ⋯ and Save menus onto kernel/src/ui/menu.ts with menu roles and roving focus. Add an aria-live status pill, labelled footnote, comment and field markers, visible focus rings, and reduced-motion and forced-colors handling. Register the rig with a tier in scripts/lib/test-tiers.mjs.
- 7. Remote carets and selections in live collab. collab.ts line 99 publishes only {block}. Publish {block, at, to} as model positions, draw colored carets with name flags and translucent selections in the #deco overlay (repositioned after paginate), and add follow-a-collaborator like slides/src/follow.ts. Extend scripts/test-type-reopen-browser.mjs or add a two-page rig over BroadcastChannel.
- 8. Password protection and a password gate: add 'Protect with password…' in the File menu and an unlock gate that publishes {locked} to the shell loader, following slides' wiring onto the kernel encryption in save.ts. Encrypted type files then open instead of hitting the refusal in main.ts. Extend scripts/test-type-sealed-browser.mjs with a password-sealed case (no plaintext in IndexedDB, neutral title, preview vetoed).
- 9. Tables to Word parity: insert and delete a row or column at the caret, delete the table, toggle the header row, column widths (additive CellRef field), and merged cells (additive span fields on CellRef, with renderer, paginate, redline and docx-export support). Add a right-click context menu for table, image and text modelled on slides/src/editor/ctxmenu.ts. Files: props.ts, model.ts CellRef, render.ts and a new ctxmenu.ts.
- 10. Insert by typing: a '/' slash menu on an empty paragraph (heading, list, table, image, math, citation, cross-reference, TOC, page break, embed) plus a command palette (⌘⇧P or ⌘K-style, without colliding with link ⌘K) over features.ts tools, menuItems and #1148's shortcutList(). This beats Craft and Notion insertion speed and Word's Ribbon discovery.
- 11. Templates: File ▸ New from template, built on #1146's File menu. Templates: letter, memo, NDA, MSA, résumé, report with TOC, academic paper with citations and math, and an invoice with live cells. Add a DOM-free templates.ts like slides/src/starterdeck.ts, replacing the hard-coded SAMPLE in main.ts. Each template must parse, paginate and survive a save and reopen in a rig.
- 12. A recipient-friendly reader: a responsive, unpaginated reading view that a view-only copy (share.ts) opens into on narrow screens, with tap-to-comment and a 'Sign' call to action. It reuses canon.ts, so a recipient on a phone can read, comment and sign the contract with no app or account. This answers Docs' share link and Craft's published pages.
- 13. Language packs and i18n parity: adopt slides' pack mechanism (docs/i18n-packs.md) for type and add the missing languages slides ships. Keep scripts/build-type-i18n.mjs --check green, and make sure every new string in PRs 1 to 12 is translated in all 8 catalogs.
- 14. Prose tools to answer iA's Style Check: an optional, offline, local 'Style' pass that flags filler words, repeated words, passive voice and very long sentences as #deco underlines, never stored in the model. Ship English first, with per-locale word lists.

## Open PRs in this zone (do not duplicate)

- #1146 (branch type-chrome): moves the bar to slides' arrangement. Wordmark File menu (Start from scratch, Print, Snapshot, Review, Sign, document actions, About), paragraph style picker plus B/I/U, a Save split button with 'Save a copy…', a Settings dialog (language, theme, name, ⌘,), a keyboard shortcuts sheet (⌘/ or ?), one dark tooltip, chevron panel tabs, a status pill and the phone layout. Adds type/src/appdialogs.ts and hints.ts, rewrites main.ts (+294/-115) and styles.css, and touches all 9 i18n catalogs, about.ts, collab.ts, the boot and fields browser rigs, and DECISIONS.md. Do not duplicate the chrome, Settings, shortcuts sheet or File menu; build on them after merge.
- #1148 (branch type-keys): Markdown-style autoformat ('# ', '## ', '- ', '1. ', '> '), style shortcuts (⌘⌥0-3, ⌘⇧7/8, ⌘⇧X), physical-key matching for ⌥/⇧ shortcuts with an AltGr guard, labelled registerKey, and shortcutList() / bento.shortcuts(). Per its title it also keeps spaces, the fuzz 'spaces' class. Adds type/src/shortcuts.ts and touches editor.ts, features.ts, layout.ts, main.ts, print.ts, registry.ts, styles.css and the fuzz rig (+173). Do not redo autoformat, style shortcuts or the shortcut registry.
- #1150 (branch type-paste): paste and drop go through the model. Multi-paragraph plain text, structured HTML from Word, Google Docs and the web (headings, lists including mso-list, links, marks), tables of at least 2x2 become cell blocks, inline-only paste into headings, cells and captions, and a tracked-document paste becomes one insertion. Copy and cut write text/plain, semantic text/html and application/x-bento-type. Adds type/src/paste.ts (466 lines), editor.ts +230, fuzz rig +500 (the pastesp and pasteN classes). Do not redo paste or copy; reuse its HTML→blocks mapping for .docx import.
- None of the other listed open PRs touch type/. #1151 (talk a11y) is a useful pattern for the a11y PR. All three type PRs touch editor.ts, main.ts and/or scripts/test-type-fuzz-browser.mjs, so a new session should start after they merge or branch from them, and avoid main.ts bar edits until #1146 lands.

## Kernel/server needs (serialized zone)

- First release: adding bento/type to the release registry (scripts/apps.mjs), the release manifest at bento.page/releases/type/ and signing is release-machinery work, serialized and owner-run. It is not for an autonomous session.
- Language packs for type: if the pack build and publish path or the client-side pack verifier is per-app in scripts or the kernel (docs/i18n-packs.md), wiring type into it may touch serialized release and kernel code.
- Password gate: if the kernel's save.ts encryption or unlock-gate API is only reachable through slides-specific glue, a small kernel export may be needed. Check how slides/src/main.ts wires it before assuming app-zone only.
- Remote carets: collab.ts supplies the presence payload today, so this is probably app-zone. If kernel/src/sync/session.ts limits presence shape, size or rate, that change is kernel and serialized.
- .docx import and export: kernel/src/convert/zip.ts already reads and writes zips (read-only use from type is fine). The docx writer lives in the convert/ zone (convert/src/docx-write, export-docx.ts), so wiring it into the convert page is that zone's work, as is any shared reader added there.
- Any shared UI moves (adopting kernel/src/ui/menu.ts or tooltip.ts changes for a11y roles) are kernel-zone if the kernel module itself must change.

## Commands

- cd /home/user/bento/type && npm ci
- cd /home/user/bento/type && npm run dev   # Vite dev server
- cd /home/user/bento/type && node_modules/.bin/tsc -b   # typecheck (what validate-type runs)
- cd /home/user/bento/type && npm run build   # tsc -b && vite build
- cd /home/user/bento/type && npm run build:single   # → type/dist-single/Bento_Type.bento.html (zopfli-compressed shell)
- cd /home/user/bento/type && npm run build:sealtest   # sealed TEST shell for scripts/test-type-sealed-browser.mjs
- cd /home/user/bento && node scripts/shell-gate.mjs type/dist-single/Bento_Type.bento.html   # splice conformance gate
- cd /home/user/bento && node scripts/check.mjs --affected   # the required quick check (add --dry-run to see the plan)
- cd /home/user/bento && node scripts/build-type-i18n.mjs --check   # packed i18n table up to date (drop --check to regenerate)
- cd /home/user/bento && node scripts/test-type-model.ts   # node rigs: test-type-{inline,model,store,redline,print,blocks,layout,image,link,comments,track,toc,xref,fields,cite,math,i18n,chrome,...}.ts, plus test-sync-type.ts
- cd /home/user/bento && PLAYWRIGHT_MODULE=<path>/playwright/index.mjs node scripts/test-type-boot-browser.mjs   # browser rigs: boot, find, cantopen, fields, sealed, printframe, sinks, reopen, fuzz
- cd /home/user/bento && SEEDS=16 STEPS=60 node scripts/test-type-fuzz-browser.mjs   # editor-integrity fuzz; FUZZ_OPS=a,b to target ops, FUZZ_REPLAY='<json>' to replay

## Docs to read

- /home/user/bento/CLAUDE.md
- /home/user/bento/AGENTS.md
- /home/user/bento/type/README.md
- /home/user/bento/type/CHANGELOG.md
- /home/user/bento/docs/PLATFORM.md
- /home/user/bento/docs/PARALLEL-WORK.md
- /home/user/bento/docs/DECISIONS.md (type entries: 2026-08-10 'block stores TEXT + MARKS', 2026-08-15 'sync binding', 2026-09-09 'compare is a VIEW'; plus share/copyCanWrite, restoregate, embed envelope entries)
- /home/user/bento/docs/format.md
- /home/user/bento/docs/collab-design.md
- /home/user/bento/docs/i18n-packs.md
- /home/user/bento/slides/CLAUDE.md (architecture, 'Hard-won details — do not regress')
- /home/user/bento/type/src/editor.ts (header: caret is a model position, structural edits intercepted, undo is ours)
- /home/user/bento/type/src/model.ts and /home/user/bento/type/src/inline.ts (headers)
- /home/user/bento/type/src/features.ts and /home/user/bento/type/src/registry.ts (feature registry)
- /home/user/bento/type/src/main.ts (chrome, LABEL RULE, Insert-is-one-button)
- /home/user/bento/type/src/collab.ts (dormancy rule, presence)
- /home/user/bento/scripts/test-type-fuzz-browser.mjs (HOLDS/BROKEN header)
- /home/user/bento/convert/src/export-docx.ts (why the .docx export is not wired: needs a light parse entry)
- /home/user/bento/.github/actions/validate-type/action.yml and /home/user/bento/.github/checks/ci-type.yml
- /home/user/bento/scripts/lib/test-tiers.mjs
- /home/user/bento/slides/src/editor/ctxmenu.ts, commands.ts, hints.ts and /home/user/bento/slides/src/follow.ts, starterdeck.ts (patterns to port)
- /home/user/bento/scripts/test-dash-a11y.ts (a11y rig pattern)
