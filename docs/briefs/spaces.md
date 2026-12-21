# Improvement brief: bento/spaces (spaces/)

_Scouted 2026-12-21 by the cloud coordinator from main @ 2fffc69. A starting point, not gospel: verify against the code._

## What it is today

A Notion/Obsidian-style notes and wiki app where one .bento.html file holds a whole space: a page tree of typed blocks with a reader and an editor, wikilinks and backlinks, tags, a single-schema tracker (board, list, table, gallery, calendar, timeline and workload views), canvas, graph, journal, templates, magic calc lines, footnotes, live CRDT collab and in-file version history. It is deep, careful work. The weak spots are the everyday editing ergonomics, structured paste, multi-block selection, math and diagrams, and flexible databases.

## Maturity

Released as v0.1.0 on 2026-08-03. Everything since then sits in CHANGELOG [Unreleased], about 1,400 lines of it, so a release is badly overdue; releases run only on the release machine via sweep.mjs and release.mjs. The source is about 40k lines in spaces/src, of which editor.ts is 6,916 lines (a god file), render.ts 2,136, agent.ts 1,614, markdown.ts 1,390, model.ts 1,166, todeck.ts 1,140 and styles.css 3,188.

Verified here: `npm ci`, `tsc -b` and `build:single` all succeed. The single-file shell is 424 KB compressed (950 KB raw). `build-spaces-i18n --check` reports 933 strings across 8 locales, all complete.

Works end to end today:
- The page tree, with drag in the sidebar.
- 20+ block types: p, h1–h3, bullet, number, todo, toggle, callout with 5 tones, quote, code highlighted in 8 languages, divider, a content table, pagelink, embed (page or section transclusion with a cycle guard), link card (typed, never fetched), prop (field), view, chart (burndown, burnup, CFD), canvas, image and media (content-addressed and downscaled).
- Markdown shortcuts, the / menu, the [[ picker, ⌘K quick-open/link, ⌘F find and replace, and a formatting bubble with Notion's 9-colour palette.
- Footnotes, #tags (nested), aliases and unlinked mentions, a graph view (pan and pinch), daily journal (⌘⇧J), page templates, `=` calc lines, covers (procedural defaults) and 6 designs plus a dark UI.
- A properties panel on the right.
- One global tracker schema (doc.fields) with 6 field types: text, select, number, date, person, labels.
- View filters as flat condition lists.
- Markdown or Obsidian folder import with wikilinks, ![[embeds]] and GitHub alerts, and a full Markdown round trip.
- Export a page as a space, graft a space under a page, and export a page as a bento/slides deck JSON.
- Reading view and sealed reading copies.
- Live collaboration through the kernel RGA/LWW CRDT, with presence in the tree, a people panel, invites and view-only followers.
- Block and page comments; range comments are NOT built.
- Version history inside the file, password encryption, autosave with recovery and a restore gate, signed self-update, and print.
- A window.bento agent API: validate, outline, stats and patch verbs.
- Touch support for reordering, the status tap and pinch.
- The chrome (top bar, menus, dialogs, panels) has already been ported to slides' and the kernel's primitives.

Built but NOT wired: spaces/src/diagram/mermaid.ts and layout.ts, a Mermaid flowchart parser plus layered layout into slides/kernel shape elements, rigged by test-diagram-mermaid.ts. Per DECISIONS 2026-09-26, "Nothing calls them yet". The inserts.ts table also reserves a 'math' item and a 'diagram' family, but neither has a SPEC, so both are filtered out of the UI.

Rigs: 31 test-spaces-* rigs against slides' 158. The only browser rigs are save, sealed, fields, encrypted and recovery, plus the CDP chrome rig. Nothing covers typing, the / menu, [[ links, markdown shortcuts, drag-reorder or view interaction in a real browser.

## Leader to beat

Notion. Its block editor plus relational databases plus team workspace is the category default.

## Disruptor to beat

Obsidian. It is the one to beat because it already owns the "my notes are my files, local-first, offline, free, no lock-in" story that Bento is also pitching. It has a vast plugin ecosystem (2,000+), and Canvas, Graph and Bases (database views over frontmatter properties) are now core. Anytype (local-first, encrypted, P2P, typed objects) and Capacities (typed objects, polished, but no team plan or real-time collab) are weaker challengers. Both are still maturing or single-user only.

## Leader's strengths

- Relational databases: multiple databases per workspace, each with its own schema; relation, rollup and formula properties; checkbox, url, email, files and status types; linked database views of one source in table, board, calendar, timeline, gallery, list and chart layouts
- A fluid block editor: / menu, drag handles, multi-block selection (Esc, shift-click or drag-select) to move, delete or turn-into in bulk, ⌘⇧↑/↓ to move, ⌘D to duplicate, and Turn into
- Structured paste: pasting from Google Docs, Word, web pages, Markdown or another Notion page yields real headings, lists, tables and to-dos as blocks, and copy out yields Markdown or HTML
- Multi-column layouts (side-by-side columns), synced blocks, a table-of-contents block, breadcrumbs, toggle headings
- Inline and block math (KaTeX), code blocks with Mermaid diagrams, inline mentions of pages, people and dates with reminders
- Sidebar favorites, recents, teamspaces and trash, plus page history and range-anchored comments and suggestions
- Real-time multiplayer with per-page permissions, guest invites and share-to-web publishing
- Notion AI (Q&A over the workspace, writing, autofill of database properties), templates gallery, importers (Confluence, Evernote, Google Docs, CSV)

## Disruptor's strengths

- Local-first plain Markdown files: works offline, no account, no lock-in, and fast at huge vault sizes
- Graph view, backlinks and unlinked mentions, block references and block embeds (![[note#^block]]), aliases
- Properties (frontmatter) plus Bases core plugin for table/card views over notes
- Canvas (infinite whiteboard of notes, cards and media) as a core feature
- A huge plugin and theme ecosystem (Dataview, Excalidraw, Tasks, Advanced Slides), plus a command palette for everything and fully rebindable hotkeys
- Math (MathJax), Mermaid, callouts, footnotes built in; focus on keyboard-first editing and speed
- Free for personal and commercial use; optional paid end-to-end-encrypted Sync and Publish

## Bento's structural edge

- The file IS the app. A space can be mailed, AirDropped or put on a USB stick, and opens and edits in any browser with nothing installed. Obsidian needs the app plus a vault folder, Notion needs an account plus the cloud, and Anytype and Capacities need their app.
- Live collaboration without an account or per-seat pricing: the kernel CRDT with invites and view-only followers. Obsidian has no real-time collab; Capacities has none; Notion charges per member.
- A sealed reading copy is 'publish to web' without a server. It works as an email attachment or any static host, with comments and the editor removed by construction rather than by permission.
- Version history and password encryption live inside the file itself, so they travel with it and no 'Sync' subscription is needed for E2E encryption.
- Signed self-update means a three-year-old file upgrades itself, and the permanent additive format guarantees it still opens.
- Cross-app interop within one suite: a page out as a bento/slides deck today. A diagram block can share slides' and kernel shape geometry, math can share slides' LaTeX→MathML engine, and data can arrive from bento/dash as a snapshot with provenance.
- A first-class agent surface: window.bento validate/outline/patch verbs plus a file harness that agents edit without a server or API key. That beats Notion's API (cloud only) and Obsidian's (plugin only) for offline agent authoring.
- Present a page from the same file, with a live follow-me session. Notion cannot present; Obsidian needs a plugin.

## Gaps vs bento/slides

- Paste pipeline: slides has editor/paste.ts and clipboard.ts. Spaces' only paste handler (editor.ts:2910) handles files. Text and HTML fall through to the contenteditable default, so multi-paragraph Markdown or rich HTML never becomes blocks, and nothing copies blocks out as Markdown or HTML.
- Multi-selection: slides has marquee and shift multi-select with group operations (and #1161 multiselect fx). Spaces has no multi-block selection at all, and Move up/down and Duplicate exist only as block-menu rows (editor.ts:1640-1647) with no keyboard shortcuts.
- Right-click context menu: slides has editor/ctxmenu.ts; spaces has none on blocks, pages or cards.
- Maths: slides ships slides/src/maths (LaTeX, Typst and mhchem to MathML, no fetch). Spaces reserves 'math' in inserts.ts:122 but has no block, inline math or Markdown $$ round trip.
- Present mode, audience window and follow (present.ts, audience.ts, follow.ts in slides; #1160 and #1169 in flight). Spaces only has reading view and a deck-JSON export, which needs a paste into slides.
- i18n: slides has 8 core locales plus 22 language packs (ar, he, fa and ur RTL, ko, ru, nl, pl, tr, vi and more) via the 'Add language…' flow (docs/i18n-packs.md). Spaces has only the 8 core locales, even though it already supports RTL documents (theme.dir).
- Onboarding hints and a HUD (slides editor/hints.ts and hud.ts). Spaces relies on the starter space text alone.
- Rig depth: 158 slides rigs against 31 for spaces, with no real-browser rigs for the editing core (typing, / menu, [[, markdown shortcuts, Enter/Backspace split and merge, drag-reorder, board drag, table keys).
- Image and SVG export of a page or view (slides exportimages.ts and svgexport.ts). Spaces prints and exports Markdown only, with no PNG or SVG of a canvas, board or chart.
- Accessibility: only 2 files use role=. The page tree is a plain ul with no tree keyboard model, and blocks lack roles or labels. There is no a11y rig like #1151 (talk).
- Code quality: editor.ts is a 6.9k-line god file (slides split its editor into ~45 modules under editor/), which makes parallel PRs collide.

## Top gaps, ranked

- 1. STRUCTURED PASTE IN / COPY OUT. Add a pure spaces/src/paste.ts that turns clipboard text/html (Google Docs, Word, Notion, web) or text/plain Markdown into blocks, reusing markdown.ts's parser and sanitize.ts's sanitizeInline, committed as ONE store.commit (one ⌘Z). It splits the current block at the caret and keeps a single-line plain paste inline. Copying a cross-block selection writes text/markdown, text/plain and sanitized text/html. Wire it in editor.ts next to the paste handler at line 2910, which currently handles only files. Rigs: a node rig for the HTML/MD→blocks mapping, including hostile HTML (script, javascript: href, nested tables), plus a browser rig with real clipboard events. Reference slides/src/editor/paste.ts and #1150 (type paste).
- 2. MULTI-BLOCK SELECTION AND KEYBOARD BLOCK OPS. Esc selects the current block; Shift+↑/↓ and shift-click extend; a drag in the gutter does a marquee; ⌘A twice selects all blocks. Group delete, copy, cut, duplicate, indent/outdent, Turn into and drag-move. Add ⌘⇧↑/↓ move block, ⌘D duplicate and ⌘⌥0-9 turn-into. Update openHelp() (editor.ts:4176) and the shortcut sheet. Consider splitting this into spaces/src/blocksel.ts to start shrinking editor.ts. Add a browser rig using trusted input.
- 3. DIAGRAM BLOCK FROM THE ALREADY-BUILT MERMAID ENGINE. Add a 'diagram' SPEC in blocks.ts and the reserved family in inserts.ts:117. Its source is Mermaid text, rendered to SVG through spaces/src/diagram/mermaid.ts and layout.ts (pure, rigged by test-diagram-mermaid.ts, and per DECISIONS 2026-09-26 called by nothing yet). The html fallback is the source as code, so older builds degrade. Round-trip ```mermaid in markdown.ts (renders on GitHub). Have todeck.ts emit real slides shape elements for it, which is better than Notion's or Obsidian's image of a diagram.
- 4. MATH: a math block plus inline $…$. Wire the reserved 'math' insert (inserts.ts:122; mentions.ts CODE_TYPES already excludes math from mention matching). Render LaTeX to MathML with the engine slides ships (slides/src/maths). That needs either a kernel lift or a DECISIONS ruling that permits the import; see kernel_needs. The html fallback is the TeX source. Round-trip $$…$$ and $…$ in markdown.ts, emit maths in todeck.ts, and add a node rig.
- 5. DATABASES BEYOND ONE TRACKER. doc.fields is ONE global schema with 6 types (fields.ts:38). Split into PR-sized steps, each with a DECISIONS entry because the format is permanent: (a) checkbox and url field types; (b) a RELATION field (page→pages, stored as page ids in prop.value with a readable html fallback, a back-relation shown on the target, and filter/group by relation; gantt.ts:48 already notes the relation design); (c) collections/types so a page belongs to a typed set with its own field subset and a view source can be 'pages of type X'. This addresses the Notion gap and Anytype/Capacities' object types; Obsidian Bases cannot do relations.
- 6. EDITING-CORE BROWSER RIGS. Add scripts/test-spaces-editing-browser.mjs, driven by trusted CDP input on the built shell. It should cover markdown shortcuts, Enter/Backspace split and merge, the / menu insert, [[ link pick, ⌘K, drag-reorder in the gutter and the tree, board card drag, table Tab/Enter, and undo granularity of a typing run. Register it in .github/checks/ci-spaces.yml and scripts/lib/test-tiers.mjs (test-ci-registered.ts enforces both). This is the safety net for every other item.
- 7. NAVIGATION SIDEBAR: Favorites, Recents and a page outline. Favorites are reader-local, kept in IndexedDB prefs and not in the document, so a mailed file does not carry your stars. Recents are a per-reader recent-pages list. The outline is a heading TOC in the right panel, with scroll-spy, that floats on wide screens. Optionally add a 'toc' block (with an html fallback of the links). Notion and Obsidian users expect all three.
- 8. NOTION-EXPORT AND OBSIDIAN-PROPERTIES IMPORT. markdown.ts already handles Obsidian wikilinks, ![[embeds]] and alerts. Add: strip Notion's ' <32-hex>' suffix from file and folder names and resolve its relative .md links; turn Notion database CSV into pages with prop blocks plus a view block; map YAML frontmatter keys onto doc.fields where the types are unambiguous (today frontmatter is kept verbatim in a marked block). This is the migration path, 'drop your Notion export folder on the window', and it is the structural edge versus Notion's lock-in.
- 9. PRESENT A PAGE. A fullscreen present mode inside spaces: H1, H2 and dividers split the page into slides (reuse the todeck.ts sectioning rule), with arrow keys, readerNav, a laser and a timer. It also serves as a live 'follow me' for whoever is presenting in a collab session, like slides' follow.ts. Notion cannot present and Obsidian needs a plugin. Coordinate with #1160 and #1169 for patterns only; do not touch slides/.
- 10. LANGUAGE PACKS AND RTL. Port slides' 22 language packs flow (docs/i18n-packs.md) to spaces so the 'Add language…' dialog in about.ts loads signed packs. Verify the RTL chrome (ar, he) in a browser rig, since spaces already supports RTL documents through theme.dir.
- 11. RIGHT-CLICK CONTEXT MENU AND AN A11Y PASS. Add a context menu on blocks, tree rows, board cards and the canvas that mirrors the block menu through spaces/src/menus.ts and the kernel menu (slides ctxmenu.ts is the model). Give the page tree role=tree and treeitem with arrow, Home/End and type-ahead keys; give blocks labels and add landmarks. Add an axe/CDP a11y rig modelled on #1151 (talk).
- 12. BLOCK REFERENCES. Implement #p/<page>/<block> links, which model.ts:758 already admits: a 'copy link to block' item in the block menu, [[Page#^block]] in the picker and in Markdown import (Obsidian syntax), block-level backlinks, and embed of a single block via embed.ts's existing anchor path. This matches Obsidian's ^block refs, which Notion lacks except through synced blocks.
- 13. EXPORT A PAGE OR VIEW AS AN IMAGE OR SVG. Export a canvas, board, timeline or chart as PNG or SVG; slides' exportimages.ts and svgexport.ts are the pattern. Also add an HTML or DOCX export, since Notion users need Word out.
- 14. BREAK UP editor.ts (6,916 lines) into editor/ modules (tree, blockmenu, overlays, views, tables, import) with no behaviour change, guarded by the rigs from item 6. Land it early and alone, because every other PR collides in this file.

## Open PRs in this zone (do not duplicate)

- #1137 'spaces: every menu row is one line, as slides'; descriptions are tooltips' (branch spaces-menu-oneline). It touches spaces/src/editor.ts (+21/-8), menus.ts (+18/-9), designpanel.ts, styles.css, CHANGELOG.md and scripts/test-spaces-chrome.ts. It makes the / menu rows 30px single-line with the markdown trigger in the shortcut slot and descriptions moved to tooltip plus aria-describedby; does the same for every row() in menus.ts (page ⋯, view source and filter, design picker); and adds a muted 'value' slot (design, field type, sort direction). Do not redo / menu row layout or menus.ts row rendering; rebase on it.
- No other open PR touches spaces/ or a test-spaces-* script. This was checked against the files of every open PR via the REST API. #1143 (red-on-base waivers) and the others in the list are in other zones.
- Cross-zone patterns worth borrowing but not colliding with: #1150 type paste (paste pipeline), #1148 type keys/autoformat, #1146 type chrome, #1151 talk a11y, #1140 mail command palette/multiselect/undo, #1160 and #1169 slides audience and present.

## Kernel/server needs (serialized zone)

- A math engine reachable from spaces. slides/src/maths (LaTeX, Typst and mhchem to MathML) lives in the slides zone. Lifting it to kernel/src/maths, or recording a DECISIONS ruling that spaces may import it, is a serialized kernel or cross-zone change needed for the math block (top gap 4).
- Diagram engine completeness (DECISIONS 2026-10-09): connector ends land on the bounding box rather than the outline (borderPoint is missing), and the text element type is not in the kernel (DText is a copy). Both are needed for a polished diagram block. The mermaid and layout modules are themselves kernel candidates.
- Range-anchored comments (README 'Not built yet') need an anchor that survives concurrent edits. That means relative positions over the kernel RGA text in kernel/src/sync/crdt.ts, which is a kernel sync change.
- The language-pack loading and verification path (kernel/src/i18n.ts plus release-side pack publishing) generalised beyond slides, for spaces language packs.
- Per-person roles and invite links ('Fine-grained sharing' in Not built yet) depend on kernel sync session and identity (bento/id, #1154).
- If presenting with follow-me reuses slides' follow mechanism, any shared follow or presence primitive has to be lifted into kernel/src/sync.

## Commands

- cd /home/user/bento/spaces && npm ci
- cd /home/user/bento/spaces && npm run dev   # vite dev server, port 5196 (.claude/launch.json spaces-dev, loopback only)
- cd /home/user/bento/spaces && node_modules/.bin/tsc -b   # typecheck
- cd /home/user/bento/spaces && npm run build:single   # -> spaces/dist-single/Bento_Spaces.bento.html (424 KB compressed, verified)
- cd /home/user/bento/spaces && npm run build:sealtest   # the sealed-test shell used by test-spaces-sealed-browser.mjs
- cd /home/user/bento && python3 -m http.server 5188   # serve-spaces-built config (serves the built shell)
- cd /home/user/bento && node scripts/shell-gate.mjs spaces/dist-single/Bento_Spaces.bento.html   # splice conformance gate
- cd /home/user/bento && node scripts/build-spaces-i18n.mjs   # repack catalogs; --check fails if stale or incomplete
- cd /home/user/bento && node scripts/test-spaces.mjs [name...]   # every spaces node rig the way CI runs them (esbuild-bundles where needed); --manifest checks registration
- cd /home/user/bento && node scripts/test-spaces-model.ts && node scripts/test-spaces-chrome.ts && node scripts/test-spaces-agent.ts && node scripts/test-diagram-mermaid.ts
- cd /home/user/bento && PLAYWRIGHT_MODULE=<path>/playwright/index.mjs node scripts/test-spaces-save-browser.mjs   # also -sealed-, -fields-, -encrypted-, -recovery-browser.mjs (need build:single and build:sealtest first)
- cd /home/user/bento && node scripts/check.mjs --affected   # the required quick check, every change; add --dry-run to see the plan
- cd /home/user/bento && node scripts/check.mjs --affected --red-on-base   # show a new rig row red on base, as PR #1137 did

## Docs to read

- /home/user/bento/CLAUDE.md
- /home/user/bento/AGENTS.md
- /home/user/bento/docs/PLATFORM.md
- /home/user/bento/docs/PARALLEL-WORK.md
- /home/user/bento/docs/DECISIONS.md (spaces entries: 6378 canvas, 6520 table sort, 6954 chart-as-layout, 7087 tags, 7190 filters, 9098-9566 chrome adoption, 9616 templates, 9670 and 9744 Mermaid, 9774 markdown forms, 9822 designs, 10098-10342 copies, history and trail, 11356 top bar; the latest entry, 18657, covers red-on-base rows)
- /home/user/bento/spaces/README.md
- /home/user/bento/spaces/CHANGELOG.md ([Unreleased] is the real feature inventory)
- /home/user/bento/docs/spaces-agents.md
- /home/user/bento/slides/CLAUDE.md (Architecture, plus 'Hard-won details — do not regress' at line 669)
- /home/user/bento/docs/i18n-packs.md
- /home/user/bento/docs/collab-design.md
- /home/user/bento/docs/format.md
- /home/user/bento/.github/checks/ci-spaces.yml
- /home/user/bento/.github/actions/validate-spaces/action.yml
- /home/user/bento/scripts/lib/test-tiers.mjs
- /home/user/bento/scripts/test-spaces.mjs
- /home/user/bento/scripts/test-spaces-chrome.ts
- /home/user/bento/spaces/src/inserts.ts (the reserved 'math' and 'diagram' slots)
- /home/user/bento/spaces/src/diagram/mermaid.ts
- /home/user/bento/slides/src/editor/paste.ts
- /home/user/bento/slides/src/maths/index.ts
