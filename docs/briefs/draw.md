# Improvement brief: bento/draw (draw/)

_Scouted 2026-12-21 by the cloud coordinator from main @ 2fffc69. A starting point, not gospel: verify against the code._

## What it is today

An unreleased but solid first slice of a diagram and whiteboard editor. It has pages of unbounded canvas, about 50 shape kinds (basic, flowchart, UML, network, sticky notes, frames, text) and glued connectors whose paths are derived by a frozen-able deterministic router (rule set 2 routes around obstacles). It also has change-based undo, viewport culling with a spatial index (tested at 5,000 to 7,000 items), password encryption, autosave restore, SVG export, draw.io import, a file-manager still, a phone layout and 8 machine-drafted locales. It is single-user only and has no ink, images, grouping, align, context menu, collaboration, presenting or PNG export.

## Maturity

Scaffold or first slice, version 0.1.0, never released. It is not in scripts/apps.mjs (only slides, spaces and dash are), so it has no signed release channel. About 9.4k lines of TS in draw/src: canvas.ts 1509, main.ts 1123, router.ts 601 plus router2.ts 463, io/drawio.ts 598, model.ts 574, svg.ts 541, kinds.ts 402, store.ts 377, styles.css 333, and 8 catalogs of 249 lines. There is no draw/CLAUDE.md. All draw work merged in one burst (#1045, #1063, #1067, #1068, #1072, #1075, #1085, #1086, #1087, from 2026-11-30 to 12-01) and nothing since. What works end to end: boot from the single file with no network requests; place shapes, notes, text and frames; connect by dragging connect dots, with glue, routes (elbow, straight, curve), tips, waypoints by mouse and keyboard, and turned shapes; multi-page with rename, add and delete; marquee, nudge, restack, duplicate, copy and paste between drawings; paste plain text to get one sticky note per line; save in place via FSA or download; password; autosave restore; refusal of unreadable or newer files (frozenBy opens them read-only); Replace from JSON; draw.io import with a list of what was lost; SVG export of page or selection; a text outline as the accessibility alternative; pinch zoom; a 700px phone chrome; an About dialog with a language picker and update check; and window.bento scripting (add, connect, describe, exportSvg). Styling is a floating "Style" bar today; #1139 replaces it with a slides-like Format panel. The `locked` flag exists in the model and is honoured, but no UI sets it. Rigs: 8 pure node rigs (model, router with a 2,000-case fuzz and golden routes, spatial, svg, store, drawio, preview, i18n) and 2 Playwright rigs (boot; editor sections A to P in Chromium plus J, N, O and P in WebKit). Open PRs #1139 and #1147 add sections Q and R.

## Leader to beat

Miro for the whiteboard, with Lucidchart and Visio for structured diagrams. Miro is the category leader by users. Lucid and Visio own professional diagramming (.vsdx is the interchange standard).

## Disruptor to beat

Excalidraw. It is the closest structural rival to Bento: free, no account, local-first, a portable .excalidraw file and PNG/SVG exports that carry the scene, and end-to-end-encrypted share links with the key in the URL fragment. It also has a loved hand-drawn look. In 2026 it added frame presentations with step animations, an Autoshape tool, a bucket fill tool and "Spotlight Me". tldraw is the polish and SDK benchmark (perfect-freehand ink, clone handles, arrow binding), but Excalidraw is the one whose users Bento most directly wins or loses.

## Leader's strengths

- Miro: a huge template gallery (retro, kanban, journey map, org chart, brainstorm) and one-click starting points
- Miro: realtime multiplayer with cursors, follow-me, voting, timer, comments with @mentions, sticky clustering and tagging
- Miro: frames as a presentation, so a board becomes a talk without leaving it
- Miro: images, embeds, docs, tables and mind-map mode with Tab and Enter to build branches
- Lucid: deep shape libraries (AWS, Azure, GCP, UML, BPMN, ERD, network), containers and swimlanes, layers
- Lucid: data-linked diagrams, conditional formatting, auto-layout of org charts and flowcharts, and import from Visio, draw.io and CSV
- Lucid and draw.io: quick-connect arrows on hover that create the next shape already connected, plus smart guides, align and distribute
- Visio: .vsdx as the enterprise interchange format, stencils, data graphics and a print-accurate page layout

## Disruptor's strengths

- Zero friction: open the URL and draw, with no account; files are plain .excalidraw JSON
- A hand-drawn (rough.js) aesthetic that makes diagrams feel informal and approachable
- Keyboard-first: number keys switch tools, Ctrl+Arrow creates the next connected flowchart node, a command palette and on-canvas search
- End-to-end-encrypted live collaboration through a share link (the key is in the URL fragment and the server never sees content)
- PNG and SVG exports embed the scene, so an exported image can be reopened and edited
- Mermaid-to-diagram paste and text-to-diagram
- Community shape libraries (.excalidrawlib) you drop in
- Freehand pen, eraser, lasso, laser pointer, images and frames; frames become presentation slides (Excalidraw+, with 2026 step animations)
- Elbow arrows that auto-route and bind to shapes
- tldraw, the polish benchmark: pressure-sensitive perfect-freehand ink, clone handles to duplicate in a direction, beautiful arrows, S/M/L/XL style presets and fill styles (none, semi, solid, pattern)

## Bento's structural edge

- The file IS the app: a drawing mailed or put on a USB stick opens offline anywhere with its editor and needs no excalidraw.com or miro.com. Excalidraw needs its site or a host app to edit.
- Connector paths are derived by a versioned, frozen, deterministic router (golden routes checked in node, Chromium and WebKit). Lines are identical on every machine and version forever, which neither Excalidraw nor Miro guarantees.
- Collaboration through the kernel's E2EE CRDT relay with a document-held key and signed identity, but with the full drawing in a local file. Excalidraw's shared rooms live on its server, and Miro's on its cloud.
- Password encryption inside the file and a still in file-manager thumbnails, which no competitor has for a local file
- Signed in-file updates: a drawing upgrades its own editor without an account or installer
- A whole-suite play: a drawing can be embedded in or linked from slides, spaces and type documents, all one-file
- Format additivity and refusal guarantees (unknown kinds kept, newer files read-only) make it safe as an archival format, unlike Miro boards that disappear with a subscription
- Deterministic auto-layout and Mermaid import could run fully offline inside the file, with no AI service call

## Gaps vs bento/slides

- No right-click context menu: canvas.ts:201 just calls preventDefault on contextmenu. Slides has editor/ctxmenu.ts.
- No command palette (slides editor/commands.ts) and no keyboard shortcut sheet (slides editor/shortcuts.ts, hints.ts)
- No inspector panel yet; the floating Style bar is being replaced by #1139 (format.ts on the kernel's createPanel)
- No layers or object list panel beyond the read-only outline (slides editor/layers.ts, layerrows.ts)
- No grouping, align or distribute, and no lock or unlock UI. Slides has groups, auto-layout frames and components.
- No collaboration at all: no draw/src/sync facade, no docclass/field map, no presence or cursors, no share or invite (slides sync/, share.ts, editor/presencetoasts.ts; spaces collabui.ts)
- No comments (slides editor/comments.ts)
- No present mode, audience window or laser (slides present.ts, audience.ts, follow.ts)
- No raster export or copy-as-image (slides exportimages.ts); SVG only
- No images or media, and no asset map or blob offload (slides assets.ts, kernel sync/blobs.ts)
- Labels are plain text only: no rich text marks and no font choice (slides editor/richtext.ts, fonts.ts)
- No path, pen or bezier editing and no boolean ops (slides editor/patheditor.ts, beziereditor.ts, booleans.ts)
- No theme or brand tokens; colours are fixed swatches (slides tokens.ts, palette.ts, brand.ts)
- The starter drawing is a small demo; slides' starterdeck.ts is a full showcase and feature tour
- No draw/CLAUDE.md with hard-won details, and no release: absent from scripts/apps.mjs, no published channel, router rule set 2 not yet frozen by a release
- The i18n locale list matches slides' 8, but the catalogs are machine-drafted and unreviewed (as are slides')

## Top gaps, ranked

- 1. Quick-connect flowchart building (the biggest single productivity win against every rival). On hover or selection show four directional arrows on a shape. A click creates a same-kind clone at a fixed gap, already connected and selected, in label-edit mode; a drag drops a picker of recent kinds. Keyboard: Ctrl/Cmd+Arrow creates the next connected node, as Excalidraw does, and Alt+Arrow walks between connected nodes. It reuses connectHandles() (canvas.ts:664) and store.change as one undo step. Files: draw/src/canvas.ts, new draw/src/quick.ts. Add a new editor rig section S. Rebase after #1139 and #1147.
- 2. Freehand ink, highlighter, eraser and lasso. Add a new additive kind 'ink' whose points are stored as integer deltas, relative to the box, in one flat array property. Render it with a deterministic perfect-freehand-style outline in svg.ts (no Math.sin; follow the router's determinism rules) and use the pointer pressure when present. The eraser removes whole strokes; lasso selection uses the spatial index. Pen and stylus input works on touch. Files: kinds.ts, svg.ts, canvas.ts, new draw/src/ink.ts, plus model and svg rigs.
- 3. Right-click context menu, command palette (Ctrl/Cmd+K or /) and a '?' shortcut sheet, all on kernel ui/menu and dialog. Mirror the structure of slides' ctxmenu.ts, commands.ts and shortcuts.ts. Also add number-key tool switching (1 is already 'fit', so pick a scheme and log it in DECISIONS). Files: new draw/src/ctxmenu.ts, commands.ts, shortcuts.ts; canvas.ts:201; i18n catalogs.
- 4. Arrange: align (left, centre, right, top, middle, bottom), distribute evenly, tidy into a grid, match size, group and ungroup, lock and unlock. A group is a flat `group` id property (CRDT-friendly; members computed, like frames). Lock already exists in the model, so this only exposes it. It plugs into #1139's Arrange section once that lands. Files: model.ts actions, canvas.ts, format.ts.
- 5. Images. Paste or drop PNG, JPEG, WebP or GIF; sanitized SVG goes through the kernel's svgsafe. Store images in a doc-level `assets` map, which the kernel CRDT already merges per key and blob-offloads, with a size budget and downscale-on-insert. Add a new 'image' kind; dropping a .drawio file also imports it. It unlocks screenshot annotation, the most common whiteboard job. Files: new draw/src/assets.ts, kinds.ts, svg.ts, main.ts paste handler (main.ts:1038). Read docs/blob-offload.md.
- 6. Live E2EE collaboration (the Excalidraw-killer). Add draw/src/sync/crdt.ts as a facade with shape('pages','shapes','text', maps, DRAW_FIELDS), plus draw/src/docclass.ts (field classes) and a draw/src/sync/session.ts SyncHost facade. Add presence cursors and selection rings, a share dialog using kernel/src/sync/online.ts (mintInvite, startSharing, as spaces/src/share.ts and collabui.ts do), and follow-a-peer. Edge from/to are LWW registers, and the derived routes mean two people never conflict over a line. Needs a test-draw-sync rig for convergence. This is large, so split it into 2 or 3 PRs: shape and docclass first, then transport and UI.
- 7. PNG export, copy-as-PNG and copy-as-SVG to the clipboard, at 1x, 2x and 3x with an optional transparent background. Embed the bento/draw JSON in a PNG tEXt chunk and in SVG metadata, so the existing draw.io-style re-import path can reopen it, matching Excalidraw. Rasterize via the existing svg.ts output in an OffscreenCanvas, with fonts inlined. Files: new draw/src/exportimage.ts, main.ts More menu, io/.
- 8. Present frames as slides. Frames in reading order become steps: zoom-to-frame transitions, arrow keys, a laser pointer, and Esc returns to the canvas. Later, an audience window or follow via sync. This reuses the kernel present conventions where they are app-agnostic; check slides present.ts and audience.ts and do not import from slides/. Files: new draw/src/present.ts.
- 9. Mermaid and text-to-diagram import, plus a deterministic auto-layout ('Tidy up' using layered Sugiyama for flowcharts and a tree layout for mind maps). Paste Mermaid flowchart, graph or sequence text to get shapes, connectors and labels. The layout uses integer maths with order-independent tie-breaks, so it is the same on every machine. All of it is offline in the file, with no AI call. Files: new draw/src/io/mermaid.ts and draw/src/layout.ts; rigs modelled on test-draw-drawio.ts.
- 10. Switching importers: .excalidraw and .excalidrawlib (plain JSON, easy), tldraw .tldr, and a draw.io exporter (round-trip trust). Then .vsdx import (zip plus XML; reuse io/xml.ts and the inflate budget). Follow the 2026-11-30 DECISIONS importer rules: build from empty, report what was lost, one undo step.
- 11. A hand-drawn 'sketch' look as a doc-level or per-item style. Use rough strokes seeded by item id with a fixed PRNG, so it is deterministic and the same in the SVG export. Add a handwriting-style font subset if size allows. Also add tldraw-style S/M/L/XL presets and fill styles (none, semi, solid, hatch). Files: svg.ts, kinds.ts lookOf.
- 12. Mind-map mode and sticky-note power tools: Tab makes a child and Enter makes a sibling, with auto-layout from item 9; sticky clustering by colour or tag; dot-voting; a timer. These are Miro's core workshop features. Files: new draw/src/mindmap.ts.
- 13. Templates gallery, offline and inside the shell: flowchart, swimlane process, org chart, retro, kanban, user journey, cloud architecture and ERD. Also a richer starter drawing that doubles as the feature tour, like slides' starterdeck.ts. Mind the shell-size budget (docs/pr-build-size-design.md).
- 14. Comments pinned to items or canvas points, with resolve and threads. Store them as history-class and sync them via syncHistory as bento/type does. Files: new draw/src/comments.ts and docclass.
- 15. Rich-text labels as marks over character ranges (the bento/type model, per DECISIONS 2026-11-30), with font family choices and lists in labels. Escaping stays in svg.ts.
- 16. A minimap overview and Ctrl+F find-on-canvas that zooms to each match. Keyboard-only connect, announced through the outline's live region, for a11y beyond the outline.
- 17. Release readiness (ops zone, maintainer-coordinated): write draw/CLAUDE.md for hard-won details; add a scripts/apps.mjs entry; freeze router rule set 2 at first release; run the release sweep. Do not do this autonomously without maintainer sign-off.

## Open PRs in this zone (do not duplicate)

- #1139 (branch draw-format-panel), 'a Format panel like slides' inspector, and the bar in the suite's look'. Adds draw/src/format.ts (472 lines, on the kernel's createPanel) with Arrange, Fill, Outline, Connector and Text sections; typed or scrubbed X/Y/W/H/turn values are one undo; swatches plus a colour picker; a page background section when nothing is selected. Restyles the bar with a suite wordmark, key letters and the pressed-tool look. Adds 27 strings to all 8 catalogs and packed.ts, and editor rig section Q. Touches canvas.ts, main.ts, styles.css and the catalogs. Do not build another inspector or format panel; build on it.
- #1147 (branch draw-guides), 'smart guides, edges, middles and equal gaps while dragging'. Adds draw/src/guides.ts (pure box arithmetic) and wiring in canvas.ts, with magenta guides, equal gaps, guides outranking the grid, Shift axis lock and Alt to suspend. Adds rows to test-draw-spatial.ts and editor rig section R. Do not redo snapping or guides.
- Both touch canvas.ts, styles.css, CHANGELOG and test-draw-editor-browser.mjs. New work should branch after they merge, or expect to rebase; new rig sections should start at S. No other open PR touches draw/. Kernel-adjacent PRs #1170 (animation primitives) and #1169 (present-mode perf) are in kernel and slides, which matters if draw's present mode uses kernel anim.ts.

## Kernel/server needs (serialized zone)

- Collaboration probably needs NO kernel change. The kernel CRDT takes a DocShape (kernel/src/sync/crdt.ts:175 shape()) and the session takes a per-app SyncHost; talk and spaces bind theirs in app-side facades. Confirm that kernel/src/sync/online.ts and the relay (server/) accept an unregistered app or format before starting. If they gate by app id, that is a serialized kernel or server PR.
- Images: kernel/src/sync/blobs.ts and the assets/blobs maps are already per-key in shape(). Using kernel svgsafe.ts for SVG images is a read-only dependency.
- Present mode: if draw wants the kernel anim.ts tweening or the audience-window machinery that #1169 and #1170 are changing, wait for those to land. Any new shared present primitive is a kernel-zone PR.
- Release: scripts/apps.mjs registration, the release channel bento.page/releases/draw/, and signing are ops zone (maintainer-coordinated), not for an autonomous session.
- A handwriting font or a shared shape-library format, if wanted across apps, would belong in kernel. Keep it app-local in draw/ first.

## Commands

- Use the pinned Node: .nvmrc says v24.18.0 (the sandbox default is v22, which cannot run the .ts rigs). Run `fnm install && fnm use` or equivalent from the repo root.
- cd draw && npm ci
- cd draw && npm run dev   # vite dev server
- cd draw && node_modules/.bin/tsc -b   # typecheck
- cd draw && npm run build   # tsc -b && vite build
- cd draw && npm run build:single   # writes draw/dist-single/Bento_Draw.bento.html (local unsigned build)
- node scripts/shell-gate.mjs draw/dist-single/Bento_Draw.bento.html
- node scripts/test-draw-model.ts && node scripts/test-draw-router.ts && node scripts/test-draw-spatial.ts && node scripts/test-draw-svg.ts && node scripts/test-draw-store.ts && node scripts/test-draw-drawio.ts && node scripts/test-draw-preview.ts && node scripts/test-draw-i18n.ts
- node scripts/build-draw-i18n.mjs   # repack catalogs after adding strings to all 8 of draw/src/i18n/*.ts
- PLAYWRIGHT_MODULE=<path>/playwright/index.mjs node scripts/test-draw-boot-browser.mjs   # after build:single
- PLAYWRIGHT_MODULE=<path>/playwright/index.mjs node scripts/test-draw-editor-browser.mjs   # sections A to P (Q and R pending in #1139 and #1147)
- BENTO_BROWSER=webkit PLAYWRIGHT_MODULE=... node scripts/test-draw-editor-browser.mjs
- Install Playwright the way CI does: npm install --prefix $SCRATCH/bento-browser --no-package-lock --ignore-scripts playwright@1.61.1 && $SCRATCH/bento-browser/node_modules/.bin/playwright install chromium webkit
- node scripts/check.mjs --affected   # required before every PR; --dry-run shows the plan
- Register new rigs in .github/actions/validate-draw/action.yml or .github/checks/ci-draw.yml, and give each a tier in scripts/lib/test-tiers.mjs (scripts/test-ci-registered.ts enforces this)

## Docs to read

- /home/user/bento/draw/README.md (the status, the model, the connector rules, the window.bento API, the rigs)
- /home/user/bento/draw/CHANGELOG.md (per-app; only draw's own changes go here)
- /home/user/bento/docs/DECISIONS.md: draw entries at lines ~17730 (derived connectors, routing as format, plain-text labels, selection reads the model, frames computed), ~17816 (importer rules), ~18297 (phone opening), ~18317 (adding kinds: never give a hull to a shipped kind), ~18335 (router rule set 2: determinism, count-only limits)
- /home/user/bento/docs/PLATFORM.md (splice contract, docId, additivity, collab §10, signed updates)
- /home/user/bento/docs/PARALLEL-WORK.md (zones; one agent per app zone; kernel serialized; worktrees in .worktrees/)
- /home/user/bento/AGENTS.md
- /home/user/bento/docs/collab-design.md and /home/user/bento/docs/blob-offload.md (before collab or images)
- /home/user/bento/kernel/src/sync/crdt.ts (DocShape and shape()) and /home/user/bento/talk/src/sync/crdt.ts (an example app facade)
- /home/user/bento/spaces/src/share.ts and /home/user/bento/spaces/src/collabui.ts (app-side sharing UI against kernel online.ts)
- /home/user/bento/slides/CLAUDE.md (quality bar; ctxmenu, commands, shortcuts, present, exportimages patterns) and slides/src/editor/{ctxmenu,commands,shortcuts,layers,comments}.ts
- /home/user/bento/docs/i18n-packs.md and /home/user/bento/scripts/build-draw-i18n.mjs (every string goes through t() and into all 8 catalogs)
- /home/user/bento/docs/pr-build-size-design.md (shell-size budget for templates and fonts)
- /home/user/bento/scripts/test-draw-editor-browser.mjs header (sections A to P and their mutants; extend with S onward)
- Open PR diffs #1139 and #1147 (gh api repos/nyblnet/bento/pulls/N/files) before touching canvas.ts or styles.css
- Competitor reference: https://plus.excalidraw.com/changelog (2026 presentation step animations, Autoshape, bucket fill, Spotlight Me) and https://plus.excalidraw.com/roadmap
