# Improvement brief: bento/slides (slides/)

_Scouted 2026-12-21 by the cloud coordinator from main @ 2fffc69. A starting point, not gospel: verify against the code._

## What it is today

This is the suite's flagship and most mature app: a one-file HTML deck editor and player. It has a Penpot-grade editor (Moveable/Selecto canvas, Format/Animate/Interact inspector, Layers, Tokens, components, auto-layout frames, pen and bezier, boolean ops). Its id-continuity Morph engine goes past Keynote Magic Move, with gradient and chart data morphs. It also has its own charts engine, tables, media, maths and code, a presenter view, E2E-encrypted live collab with signed writer keys, password-sealed decks, signed self-update, autosave with version history, and 8 built-in UI languages plus 22 in-file packs. What it lacks is the "make a good deck fast" layer: themes and templates, outline-to-deck, find/replace, a slide sorter with sections, rehearse timings, an accessibility checker, and audience interaction.

## Maturity

Released at v1.3.2 (release #1134) and LZMA+base91-packed single file. About 35.6k lines of TS in slides/src. The largest files are editor/editor.ts (5.1k), editor/canvas.ts (3.0k), present.ts (2.9k), model.ts (1.8k), starterdeck.ts (1.5k), blueprint.ts (1.3k) and render.ts (1.1k). Each topic has its own module under editor/ and editor/inspector/ (24 inspector modules). Working end to end today: authoring of text, shapes, lines/connectors, pen paths, images with crop, video/audio, tables, charts (bar/line/pie/scatter with live morph), code, LaTeX/Typst/mhchem maths, and embeds; fills, gradients, strokes, shadow and blur stacks; groups, frames, auto layout, components with overrides, design tokens and a 7-slot theme palette with lightness-shift tints; brand logo (#1082). Also working: 9 built-in layouts, save-as-layout and apply-by-role; comments with element/point/slide anchors; dynamic fields ({{page}} and others); a ⌘K command palette in which every keyed action is a command; markdown autoformat; and a system clipboard that round-trips across decks. Presenting covers Reveal-based present with Morph, the fx stagger/countUp/ken-burns/motion-path loops with a visual bezier path editor, interactive state slides, hover-reveal sets, a reduced-motion preference, a presenter view (resizable panes, rail, grid, black screen, laser) that is a separate window outliving the show, print/PDF including click-steps (#1133), PNG/SVG image export, a QR page, and audience follow. Files: self-save, a static first-page preview for thumbnailers, IndexedDB autosave/recovery/version history, signed self-update, presentation-package and read-only-viewer tiers, and AES-sealed decks. Collab: E2E CRDT live sync via a blind relay with ECDSA writer keys and presence/follow. PPTX import and export exist only via convert/ on bento.page (online) or the CLI, by design (DECISIONS 2026-10-05). About 158 slides rigs in scripts/; .github/checks/ci-slides.yml lists 118 steps and validate-slides 91. Missing (verified by grep): find and replace, a slide sorter or grid view in the editor (the grid exists only in the speaker view, key G), slide sections, an outline view, rehearse timings, a theme or template gallery (only one starter deck; built-in layouts hard-code a #FFFFFF background instead of palette refs), an icon library, a deck-level accessibility checker (only a per-element contrast check and alt text; the canvas has zero aria-* attributes and present.ts has 7), recording or narration, and audience polls/Q&A/reactions.

## Leader to beat

Microsoft PowerPoint, with Apple Keynote as the polish and animation benchmark and Google Slides as the real-time collaboration and link-sharing benchmark.

## Disruptor to beat

Gamma. It is the AI-native leader: prompt or document to a finished, themed, responsive deck in a minute, one-click restyle, and publishing as a web page. Bento must beat its time-to-good-deck without its weaknesses: credits, an account, lock-in, and poor PPTX/PDF export fidelity. Pitch is the runner-up to watch on team collaboration, beautiful templates, and viewer analytics.

## Leader's strengths

- Universal .pptx compatibility: the format everyone has to send and receive; export fidelity is the standard
- Designer/Copilot: suggested layouts for the current slide, draft a deck from a prompt or Word doc, rewrite and summarize, speaker-notes generation
- Morph transition plus a deep animation pane (triggers, timing, paths); Keynote Magic Move and buttery polish
- Slide Master/layouts/themes: one-click theme and variant switching across a deck, theme fonts and colors
- Outline view and Slide Sorter with Sections, for restructuring big decks quickly
- Find and Replace (including fonts), spell check, Check Accessibility (missing alt text, reading order, contrast, slide titles)
- Presenter view with Rehearse Timings and Presenter Coach (pace, filler words), live subtitles/translation, Cameo webcam-in-slide, record a narrated slideshow and export to video
- Google Slides: zero-friction share link, comments and assignments, version history, presenting straight from the browser, Q&A during the show
- Icon/stock/3D libraries and SmartArt diagrams built in

## Disruptor's strengths

- Gamma: a prompt, pasted notes or an imported doc become a complete, themed deck in about a minute (outline step, then generate)
- Gamma: card-based responsive layout that never overflows; content reflows when you add text, so there is no pixel fiddling
- Gamma: one-click theme swap restyles everything coherently; a large curated theme set
- Gamma: publishes as a web page or site with a link, embeds and engagement analytics; works on phones
- Gamma: inline AI edits per card (rewrite, shorten, visualize as diagram, generate image)
- Pitch: beautiful templates and defaults, collaborative workspace, slide status and assignments, viewer analytics (who viewed, time per slide), recorded video presentations, multi-presenter handoff
- Weaknesses to exploit: AI-credit metering and paywalls, an account required, cloud-only (no offline), lock-in, PPTX/PDF exports that frequently break formatting, and a card model that does not map to fixed slides

## Bento's structural edge

- The file IS the app: a deck opens offline on any device and can be emailed, archived or put on a USB stick, with no account, credits or vendor lock-in. Gamma and Pitch cannot be opened without their cloud.
- AI with no credits: the document JSON is the interchange unit (Copy document JSON / Replace from JSON, window.bento.loadDoc, compact JSON for agents, bento-edit.ts for shared decks). Any chat AI or agent the user already pays for can write or restyle a deck. A built-in 'paste outline/markdown → themed deck' is deterministic and offline, which Gamma cannot be.
- Morph by id continuity (and morphId) is already deeper than PowerPoint Morph and Keynote Magic Move: gradients, chart bar⇄pie data morphs, count-ups, states, hover-reveal. Path morph (#1162) and typewriter (#1159) extend it further.
- E2E-encrypted live collaboration through a blind relay, with cryptographic writer and reader tiers (ECDSA). Google Slides and Pitch see your content; Bento's relay cannot.
- Password-sealed decks with no preview leak, plus a presentation-package player file and a read-only live viewer. The share tiers are enforced by cryptography, not by honour.
- Signed self-update that re-splices the doc into a new shell as a new file (rollback is the old file), so there are no forced cloud migrations.
- Audience follow via QR over the same E2E relay. Polls, reactions and Q&A on that channel would be private-by-default audience interaction, which Slido/Mentimeter/Pitch cannot offer.
- A static first-page preview means decks thumbnail correctly in Finder, iOS Files and QuickLook with JS off.
- A deck carries its own language packs, fonts and brand, so the viewer's UI language is independent of the deck.

## Gaps vs bento/slides

- Slides is the reference app itself, so this lists where slides falls short of its own bar, with the leader and disruptor as the measure.
- a11y: editor/canvas.ts has zero aria-* attributes and present.ts has only 7. Slide content is not exposed to screen readers in the editor or the show (no live region announcing the slide title and position, no reading-order text). There is no deck-level accessibility checker, only per-element contrast in inspector/contrast.ts and alt text in inspector/export.ts.
- Structure tools: no Find and Replace, no editor slide sorter or grid (the grid exists only in the speaker view), no Sections, no Outline view.
- Design velocity: no theme gallery or one-click restyle. builtinLayouts() in model.ts (lines 1426-1513) hard-codes background '#FFFFFF' / '#1E2A3A' instead of palette refs, so layouts ignore the deck theme. There is a single starter deck and no template picker in 'Start from scratch'.
- Presenting: there are no Rehearse Timings, no per-slide recorded durations and no pace guidance (the speaker view has only elapsed time and a clock). No recording or narration export. No audience polls or Q&A.
- PPTX in/out requires going online to bento.page (by decision), which weakens the offline story for the most common interop path.
- Content libraries: no icon or shape library and no diagram/SmartArt generator (diagrams are hand-built from elements by design).
- Spelling: spellcheck attributes are set only in a few inspector fields; check whether canvas text editing gets the native spellcheck.

## Top gaps, ranked

- 1. Theme gallery and one-click restyle (the Gamma/Keynote headline). Ship about 8 to 12 built-in themes: palette slots, three font roles, radii, plus background treatments. Make builtinLayouts() theme-aware by replacing the hard-coded '#FFFFFF' and '#1E2A3A' with palette refs (paper/ink/deep) so applying a theme recolours every layout-born slide. Add a Themes picker with live thumbnail previews in the slide inspector (editor/inspector/slide.ts) and in 'Start from scratch…'. Files: slides/src/palette.ts, model.ts builtinLayouts, tokens.ts, inspector/slide.ts, i18n. The format change must stay additive; themes are data only. A rig asserts that a theme swap is one undo step and leaves no literal colours behind.
- 2. Outline to deck, offline and deterministic: 'Paste outline / Markdown → slides' (# = section or title slide, ## = slide title, bullets = body, > = quote, image URLs and data URIs = image-left layout, fenced code = code element, $$ = maths). It maps onto the themed layouts with consistent element ids, so a later re-apply morphs. Add an editable Outline view (titles plus bullets, two-way bound to text elements with role title/body). Files: new slides/src/outline.ts (pure, node-testable) plus an editor/outline pane. This beats Gamma's generate step without AI or credits, and an AI assistant can still target it.
- 3. Find and Replace across the deck (⌘F, ⌘⌥F): text elements, table cells, chart labels and titles, speaker notes and comments; match case, whole word, regex; step through hits, selecting the element and navigating to its slide; Replace all as one undo step; also Replace fonts. New editor/find.ts plus a command entry in editor.ts's commands list plus i18n. It must respect dynamic-field raw tokens ({{page}}) and readOnly.
- 4. Slide sorter and Sections: a full-canvas grid view (zoomable thumbnails, marquee and shift multi-select, drag reorder of many slides at once, hide/skip, duplicate, apply layout to many), plus optional named sections (additive `Slide.section` or `doc.sections`) shown collapsible in the sidebar and in the speaker-view rail. It reuses renderSlide thumbnails; mind #1169's thumbnail-rebuild optimisation. Never separate a state slide from its parent.
- 5. Deck accessibility checker plus screen-reader present mode. Checker panel: missing alt text, low contrast (reuse inspector/contrast.ts measureContrast), slides without a title role, reading order (layer order versus visual order), tiny text, colour-only charts, and auto-advance/motion warnings; each finding clicks through to the element with a fix action. Present mode: an aria-live announcement of 'Slide n of m: title', each slide exposed as a labelled region with reading-order text and alt text, and canvas elements given an accessible name from their Layers name. This beats PowerPoint's Check Accessibility because it runs in a plain browser file.
- 6. Rehearse Timings and a pace coach: in the speaker view, a Rehearse mode records time per slide (and per click step) and shows target versus actual. Optionally save the timings into the deck as additive data (coordinate with #1163 auto-advance, whose Slide.autoAdvance could be seeded from rehearsal). Summary at the end: total, the longest slides, and the slides over budget. Files: present.ts speaker, speakerlayout.ts, inspector/slide.ts. No network, so it works on a plane.
- 7. Audience interaction over the existing E2E follow channel: a poll or word-cloud element (results render live as a charts-lite bar chart), emoji reactions and an upvoted Q&A queue in the speaker view, with audience members joining by the existing QR page. Everything stays end-to-end encrypted and needs no account. This is likely a kernel/sync plus relay back-channel change (serialized zone), so land the slides-side element, model and UI first behind a local-only demo, then the transport.
- 8. Record a narrated presentation: in the speaker view, record mic (plus an optional webcam bubble à la PowerPoint Cameo) with getUserMedia/MediaRecorder while presenting, capturing slide-change timestamps. Export a .webm of the audience tab via getDisplayMedia (or the timings plus audio as a playable 'narrated package' that replays slide changes against the audio, which is offline and tiny compared with video). New slides/src/record.ts.
- 9. Offline PPTX import inside the file, as a lazily added, signed 'converter pack' (like the language packs in packs.ts: fetched once, verified, carried in the file) or via bento/home. Today 'Import PowerPoint…' just opens bento.page. This needs a DECISIONS entry because it revisits 2026-10-04 and 2026-10-05; propose it rather than ship it.
- 10. Icon library and quick diagram builders: a curated, size-budgeted SVG icon set as an optional in-file pack, searchable from the insert group and ⌘K, recolourable through theme refs. Plus 'Insert diagram' generators (process/cycle/timeline/org/matrix) that emit ordinary grouped elements with deterministic ids, so they morph and stay editable (matching the existing diagram philosophy).
- 11. Polish of time-to-first-good-slide: 'Suggest layout' for the current slide (a Designer-lite, rule-based ranking of themed layouts against the slide's content counts: n bullets, an image, a chart), and auto-fit text by shrinking on overflow (check editor/shrink.ts coverage) so slides never overflow, matching Gamma's no-fiddling feel.
- 12. Mobile and touch editing pass: phones boot canvas-first with both panels collapsed. Add a bottom-sheet inspector, a long-press context menu and a touch-friendly slide sorter, and verify with the rigs at 320px (see the topbar fold notes in slides/CLAUDE.md).

## Open PRs in this zone (do not duplicate)

- #1170 slides+kernel: new high-level async animation primitives (kernel/src/animate.ts +737, anim.ts snap/onTick/isManual, slides/src/animate.ts re-export, scripts/test-animate.ts). Kernel zone; do not touch anim.ts or animate.ts concurrently.
- #1169 slides+kernel: present-mode perf (lazy-mounting slides in the Present overlay, pausing sidebar SVG thumbnails behind present, avoiding thumbnail rebuilds, a blueprint.ts morph rewrite +292/-190; present.ts +186, render.ts, editor.ts, kernel anim.ts/charts.ts). Any sorter, thumbnail or present work will collide with it.
- #1167 slides: a faster lower bound for typewriter speed (model.ts, present.ts, schema.ts, schema/slides.json one-liners).
- #1166 slides: Canon PR5 remote support (ArrowUp/ArrowDown in present.ts, test-slides-steps.ts).
- #1164 slides: text box style (boxFill/boxStroke/boxStrokeWidth/boxRadius/boxPadding on TextElement; inspector/text.ts, contrast.ts, tokenbind.ts, morph.ts, svgexport.ts, untrusted.ts, schema, all i18n catalogs and packs).
- #1163 slides: auto-advancing standalone slideshow (Slide.autoAdvance, present.autoAdvance/loop; new slides/src/autoadvance.ts; inspector/slide.ts +54; shortcuts.ts; all i18n). Rehearse timings must build on this, not duplicate it.
- #1162 slides: vector point-to-point path morph for Pen/path shapes (new slides/src/pathmorph.ts +721, present.ts +101, editor/morph.ts).
- #1161 slides: Shadow, Blur and Animation options on multi-selection (inspector/effects.ts, animate.ts, shape.ts, fxpreview.ts, panels.ts; prunes the 'Remove shadow' string).
- #1160 slides: audience slide view in a separate window for dual monitors (new audiencewindow.ts, editor.ts Slideshow split-pill menu, a W white-screen key in shortcuts.ts, kernel anim.ts/charts.ts, blueprint.ts, all i18n).
- #1159 slides: typewriter entrance plus common-prefix text morph (new texttypewriter.ts, inspector/animate.ts, controls.ts, all i18n).
- #532 slides: the Assistant, a chat that edits the deck through the bento/home extension (slides/src/editor/assistant/*, exthint.ts, editor.ts, panels.ts, DECISIONS). Do not build a competing in-app AI chat. Outline-to-deck must stay deterministic and non-AI, so it complements rather than duplicates.
- Overlap hotspots: nearly every open slides PR edits slides/src/i18n/*.ts, i18n/packed.ts and i18n/packs/*.ts, .github/actions/validate-slides/action.yml and .github/checks/ci-slides.yml. Expect conflicts there and rebase late. inspector/slide.ts (#1163) and inspector/animate.ts (#1159, #1161) are contested.

## Kernel/server needs (serialized zone)

- Audience polls, reactions and Q&A need a back-channel from audience followers to the presenter on the E2E relay. Today follow is presenter→audience, so this touches kernel sync/follow and probably server/sync-worker (reader-role clients may not write signed frames: design a separate unsigned, rate-limited 'audience' lane or per-audience ephemeral keys). Serialized zone; needs docs/broadcast-design.md and a DECISIONS entry.
- An offline PPTX converter pack or icon pack carried in the file would reuse the signed-pack machinery (kernel/src/update.ts fetchPinned/verifySigned, kernel save readShellBlocks). Generalising 'language pack' into a typed 'content pack' is kernel work and needs a DECISIONS entry reconciling it with 2026-10-04/05.
- A screen-reader present mode and a11y announcements could become a shared kernel a11y helper (live region, focus management) other apps reuse. Optional, but a natural kernel addition.
- #1170 (kernel/src/animate.ts) and #1169 (kernel anim.ts/charts.ts) are in flight. Any animation or chart work that needs kernel changes must wait for them or be serialized behind them.
- Theme presets may want a shared kernel theme vocabulary if spaces, type and dash are to adopt the same themes (suite consistency). Keep the slides-first data in slides/src/palette.ts until a DECISIONS entry moves it.

## Commands

- cd /home/user/bento/slides && npm ci   # once
- cd /home/user/bento/slides && npm run dev   # vite dev server; .claude/launch.json has slides-dev on 127.0.0.1:5199 and serve-built on :5198 serving dist-single
- cd /home/user/bento/slides && npx tsc -b   # typecheck (build runs tsc -b first)
- cd /home/user/bento/slides && npm run build   # tsc -b && vite build
- cd /home/user/bento/slides && npm run build:single   # shippable dist-single/Bento_Slides.bento.html (LZMA + base91 via scripts/postbuild-compress.mjs)
- cd /home/user/bento && node scripts/check.mjs --affected   # THE per-change check (about a minute; fast tier; splice gate, CRDT convergence, build plus headless load); --dry-run shows the plan
- cd /home/user/bento && node scripts/test-slides-starterdeck.ts   # example node rig (starter deck fixed point)
- cd /home/user/bento && node scripts/test-sync.ts   # when touching slides/src/sync/
- cd /home/user/bento && node scripts/build-i18n.mjs   # rebuild slides/src/i18n/packed.ts after catalog edits (verify the exact script against git history and a recent PR such as #1163)
- Browser rigs: node scripts/test-slides-*-browser.mjs (each is listed in .github/checks/ci-slides.yml and .github/actions/validate-slides/action.yml). A new rig must be registered there and tiered in scripts/lib/test-tiers.mjs (scripts/test-ci-registered.ts enforces this).
- In-page API: window.bento.{doc, serialize(), loadDoc(json), comments(), anim (setManual/tick), updates}

## Docs to read

- /home/user/bento/CLAUDE.md
- /home/user/bento/slides/CLAUDE.md (760 lines; especially 'Hard-won details: do not regress' at line 669, the editor section at line 539, present/speaker view at lines 138-186 and 365-402, and i18n at line 238)
- /home/user/bento/docs/PLATFORM.md (splice contract, docId, format additivity)
- /home/user/bento/docs/PARALLEL-WORK.md (ownership zones; kernel serialized)
- /home/user/bento/docs/DECISIONS.md (18.7k lines; grep the slides entries: 2026-10-04/05 PPTX import/export, 2026-10-29 to 10-30 the editor revamp and the bar's three kinds, 2026-11-19/20 the shell diet and LZMA, 2026-11-22 the notes pane, 2026-12-06 brand logo)
- /home/user/bento/docs/format.md
- /home/user/bento/docs/collab-design.md and /home/user/bento/docs/broadcast-design.md (for audience interaction)
- /home/user/bento/docs/i18n-packs.md (catalogs plus in-file packs; every new string goes into the 8 core catalogs and the 22 packs)
- /home/user/bento/convert/CONTRIBUTING.md (PPTX import/export boundaries; scripts/test-convert/boundary.ts forbids apps importing convert/)
- /home/user/bento/slides/src/model.ts (format; builtinLayouts at lines 1426-1513), /home/user/bento/slides/src/palette.ts, /home/user/bento/slides/src/editor/editor.ts (the commands list around line 3900), /home/user/bento/slides/src/editor/commands.ts
- /home/user/bento/.github/checks/ci-slides.yml, /home/user/bento/.github/actions/validate-slides/action.yml, /home/user/bento/scripts/lib/test-tiers.mjs
- Web sources consulted for the competitor read (vendor-written, so treat with caution): [presentations.ai 2026 comparison](https://www.presentations.ai/compare/powerpoint-vs-gamma-vs-presentations-ai), [DEV Community 2026 ranking](https://dev.to/techsifted/best-ai-presentation-tools-in-2026-ranked-for-people-who-actually-have-to-present-3a2k), [Gamma guide](https://gamma.app/explore/content/guides/best-ai-presentation-makers), [Dupple](https://dupple.com/learn/best-presentation-software.md)
