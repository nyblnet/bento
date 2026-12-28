# bento/slides — architecture, hard-won details, commands

Loaded only when working under `slides/`. The repo-wide rules (multi-app
coordination, the testing gotchas) are in the root `CLAUDE.md`. Much of what is
described here now lives in `kernel/src/` (save/splice, autosave, signed update,
anim, charts, i18n, sync), shared by every app.

## Architecture (slides/)

- `src/model.ts` — the `bento/slides` JSON document model. This is the format.
- `src/starterdeck.ts` — the showcase starter deck (what a fresh build opens
  with): four 'sd-tile-*' elements morph through EVERY slide (the id-continuity
  demo) — only the title arrives by 'fade', so nothing interrupts that thread.
  The stats beat used to fade too, on the belief that entrance staggers and
  count-ups needed a non-morph arrival; that has been FALSE since #197 (runMorph
  gives every unpartnered element its fx.enter, and runMorphArrivalCountUps
  counts up anything not carried from the previous slide), and the fade was
  costing the deck its best tile moment — the four scattered tiles collapsing
  into the row of chips. Verified by measurement, not belief: on that morph
  arrival all four tiles travel, 13 elements stagger in, and the count-up runs
  0→100%. Charts slide + hidden pie state demo the bar⇄pie data morph, speaker
  notes double as the feature tour. It is also the reference for how a deck is BUILT:
  every layer named, background/bokeh/furniture/milestones grouped, auto-layout
  frames wherever things line up (logo, anatomy card, stats, panels, cards),
  three components (Key hint, Button — its copies override label or paint —
  and Feature card). Colours are the THEME, not tokens: seven palette slots
  (paper, ink, panel, mist, peach, steel, deep peach) and every shade a
  lightness shift of its family's slot (`accent2 -19%`, alpha kept), so
  re-colouring a slot carries its tints and gradients; `bindTheme` finds each
  shift at build time (FAMILY). Tokens hold only what is not a colour: five
  radii, three borders, three spacings, three shadows, three fonts, the kicker
  size (18 in all).
  `starterDoc()` ends with a derive pass so the shipped doc is a fixed point;
  `scripts/test-slides-starterdeck.ts` guards that and the structure. Gotchas learned
  building it: line shapes take their color from `fill` (not `stroke` — the
  stroke attr is what morphs tween), and the renderer draws lines horizontally
  across the element box (vertical lines = rotation), keep 96px side margins
  (x ≤ 1184 for right-most content).
- `src/decktemplates.ts` + `src/editor/templategallery.ts` — "New from
  template…": six starter decks as compact data (layout + role + md), built on
  demand at the deck's size (`buildTemplate`): `expandDoc` on the template's
  own `tpl-*` layouts (the built-ins re-coloured through `themeRefs`, element
  ids kept, plus the title's `lt-panel`), unfilled placeholders pruned (not the
  image slot), `resolveThemeRefs`, fresh slide ids. No DOM: every text takes
  its slot's height. Use template = `parseDocInputReport(…, { live })` +
  `replaceDoc` (identity, title, meta, present kept); Add its slides =
  `insertSlides` after the current unit, then refs re-derived on the new
  slides only and the ink-baked chart axes/table rules re-inked
  (`inkForDeck`); the LAST inserted slide becomes current, so a second Add
  never splits the first block. Content stays English (DECISIONS 2026-12-21).
  Accessible as shipped: chart `alt` from the data (`chartAlt`), a title slot
  on the template Quote layout (`lq-title`), kicker before title in paint
  order, every text ≥ WCAG contrast — an alpha-carrying built-in literal is
  written opaque, or `resolveThemeRefs` keeps its alpha on the shade. Rigs:
  `test-slides-templates.ts` (gate, validate, fixed point, ids, fonts, a11y) and
  `-browser.mjs` (measured overflow on every template, undo, read-only).
- `src/save.ts` — the self-save trick: clone the document at boot (`capturePristine`),
  swap the `#bento-doc` data block, re-serialize. JSON is `<`-escaped (`\u003c`) so it can
  never contain `</script>`. File System Access API first, download fallback.
- `src/preview.ts` + kernel `registerPreview` — **static first-page preview for
  file-manager thumbnails**. Thumbnailers (iOS Files, macOS QuickLook/Finder,
  bento/home) render HTML with JS OFF, so every deck used to thumbnail as the
  same boot splash. Every save now writes a still render of page one into the
  shell as a plain `[data-bento-preview]` element, followed IMMEDIATELY by a
  parser-blocking `<script data-bento-preview>` that deletes both. The
  thumbnailer keeps the preview (it runs no script); the reader never sees it
  (the remover executes before the browser paints — measured: at removal
  `readyState` is `loading` and `getEntriesByType('paint')` is EMPTY). **NOT
  `<noscript>`** — that was v1 and it does nothing on iOS, whose thumbnailer
  runs no script AND does not render `<noscript>` (probe: red default / green
  from inline script / blue in noscript renders RED). Anything between host and
  remover is markup a browser could paint, so the gate asserts the ordering.
  A QLThumbnailProvider extension does NOT work — registers fine, never
  launches, because iOS owns `public.html`; nor does
  `NSURLThumbnailDictionaryKey`, silently dropped for local files.
  Reuses `renderSlide` with `svgAsImage:true` (svg → one `<img>`,
  media → poster/icon still) + `hidePlaceholders`; `staticize()` strips active
  elements, runtime data-attrs and `on*`, and INLINES the few `.bento-*` rules
  from styles.css (the runtime CSS ships deflated and is never inflated in
  this mode). Fits an unknown viewport with
  `transform:scale(calc(min(100vw,<aspect>vh)/<w>px))` — `<svg><foreignObject>`
  was tried and is MANGLED by QuickLook's WebKit; verify with `qlmanage -t`,
  not Chrome alone (Chrome 150's `--blink-settings=scriptEnabled=false` kills
  `--screenshot`; use CDP `Emulation.setScriptExecutionDisabled`). GOTCHAS:
  never strip `id` from the render — svg gradients/markers paint through
  document-global `url(#…)`; the removal of an existing preview is
  UNCONDITIONAL (replace-never-append: `capturePristine` already holds the last
  save's copy, and a newly-encrypted deck must LOSE its preview).
  **Encrypted decks NEVER get a preview** (`previewAllowed` = no password flag
  AND body is not a `bento/enc` envelope) — a plaintext title slide beside the
  ciphertext is the leak the password exists to prevent. `PREVIEW_BUDGET`
  (64KB, model.ts) tiers the output: full → images dropped for tinted boxes →
  title card. Guards: `scripts/test-preview.ts` + shell-gate's
  preview-carrying-shell invariant. Full rationale in docs/DECISIONS.md.
- `src/autosave.ts` (v0.9.8) — auto-save + local version history, IndexedDB
  (`bento-autosave`, two stores: `recovery` single-latest-per-docId, `versions`
  capped timeline). Editor debounces (2.5s) on `doc` events: writes a recovery
  snapshot (plain doc JSON, NOT the shell) + a throttled version, and — when a
  FSA handle exists — silently rewrites the real file (`writeUpdatedFile`, shows
  a "Saved" tag). On boot `checkRecovery` compares the latest snapshot's
  `docContentKey` (content minus volatile modified/collab fields) to the loaded
  doc; a mismatch shows a Restore/Discard banner. Encrypted decks are NEVER
  snapshotted to IndexedDB (plaintext-to-disk) — their file write-back stays
  encrypted. readonly players skip autosave. Version history UI from File ▸
  Version history…; restore = `store.replaceDoc` (undoable). Keyed by docId, so recovery
  needs a stable docId (saved files) — the fresh-each-load anonymous demo won't
  cross-reload-recover, by design.
- `src/render.ts` — single model→DOM renderer shared by editor canvas, thumbnails, and
  Reveal sections. Elements carry `data-el-id` (editing) and `data-flip-id` (morph).
  **Morph key (v1.0.7)**: `data-flip-id = el.morphId || el.id`. `id` stays the
  stable identity (selection, connector/comment anchors, CRDT node key); the
  DEFAULT morph key is still `id` (the duplicate-a-slide idiom, old files have no
  `morphId`), but an optional `morphId` re-targets the pairing WITHOUT mutating
  `id` — so two independently-created elements on different slides can morph. This
  one line is the whole engine change; everything downstream reads `data-flip-id`.
  Edited in the panel's Morph section (`inspector/animate.ts buildMorphProps`): a
  status line ("Pairs with: Slide 2 · Revenue card", or "this slide uses Fade" +
  Use Morph), the "Morph from the slide before" switch, a "Morph name" field
  (blank = automatic; a rename carries to the partners on the neighbouring
  slides) and a "Morph with" picker (slide before first, by Layers names,
  type-to-filter). Status, switch, layer badge and canvas ghost all read
  `editor/morph.ts morphPartners` — one truth. Keys never collide on one slide
  (present.ts maps by flip id, so same-slide dupes would break pairing).
  **Dynamic fields (v0.9.12, doc-props v1.0.2)**: text resolves `{{page}}`,
  `{{pages}}`, `{{title}}`, `{{date}}`, `{{time}}` plus the document-property
  tokens `{{author}}`, `{{company}}`, `{{subject}}`, `{{event}}` at render time
  (`resolveFields`); page/pages take a zero-pad width (`{{page:2}}`→"06"). The
  doc-props live in optional `doc.meta` (`{author,company,subject,event,keywords}`
  — additive, backward-compatible; old files lack it and tokens resolve empty)
  and are edited in File ▸ Document properties… (its own dialog; title stays
  top-level). `renderSlide` auto-fills `RenderOpts.fields` via `fieldContext(doc,
  slide)` (page = 1-based position among NON-state slides).
  The MODEL stores the raw token; only output is resolved, so inserting/removing
  slides re-numbers everything. Editing gotcha: the canvas renders resolved, but
  `canvas.startTextEdit` swaps the token BACK to raw `el.html` while editing so
  authors edit the field, not the computed value. The starter deck's furniture +
  ghost numerals use `{{page:2}}` (they can't drift). Groundwork for the office
  suite's field/cross-reference system.
- `src/editor/clipboard.ts` (v0.9.9) — system-clipboard copy/paste. Bento content
  is written as JSON tagged `__bento:"clip"` (kind elements|slides) with referenced
  assets/fonts embedded, so it round-trips across decks/tabs; asset-key collisions
  remap. Editor: ⌘C copies selected elements, or the current slide when nothing is
  selected (→ `navigator.clipboard.writeText`); a document `paste` listener handles
  external images (embed as data-URI image element), plain text (→ text element),
  and Bento payloads (insert elements on the current slide / slides after it, fresh
  ids). Pasted slides drop `stateOf`. Guarded to skip when a text field is focused.
  Also v0.9.9: a `?` help overlay (editor.openHelp — shortcuts + tips, topbar ?
  button) and one shared hint for the chrome (editor/hints.ts: on pointer
  only, the title handed back, shortcut chips).
- `src/anim.ts` — in-house animation engine (no GSAP): to/fromTo tweens with
  channels opacity/y/scale/color/strokeDashoffset/attr{}/motionPath, delay/
  repeat/yoyo/ease, per-channel overwrite, killTweensOf/getTweensOf, manual
  clock for tests (window.bento.anim). Transform channels compose via a
  per-element registry that preserves the model's rotate() — call resetXform
  after applyElementFrame or stale y/scale re-emerge on the next tween.
- `src/present.ts` — Reveal.js overlay; slides with `transition:'morph'` morph
  matched `data-flip-id` elements MODEL-driven (both frames are in the doc —
  no DOM measuring): translate+scale about top-left, PowerPoint scale mode.
  Style props (fill/color) tween straight from the model values — including
  gradients (stop colors + line coords tween; solid⇄gradient fabricates/
  collapses a temp gradient; from-colors sampled at matching stop positions). Elements carry `fx` (enter stagger — equal
  `order` = simultaneous, countUp, ken-burns (`fx.ken` dir drift/out/in + zoom %/secs;
  out/in are one-shot settles per slide entry), `loop` dash-march/motion-path), `link`
  (click → slide id) and `group`; slides can set `hover:'focus-group'` (dim other
  groups). Present arrows are handled capture-phase (focus-proof). Editing UI for
  fx/link lives in the panel's "Presenting" section.
  **Reduced motion (v1.0.8)**: a VIEWER/PRESENTER preference (localStorage
  `bento-reduce-motion` 'on'/'off', default = OS `prefers-reduced-motion`),
  never in the doc — mirrors how locale is viewer-scoped. Toggle with `M` or the
  ⏸ speaker-view button (`setReduceMotion`/`toggleReduceMotion`). When on, the
  fx call sites in `slidechanged`/init are gated OFF (no runMorph/runEnterFx/
  runAmbientFx/restartSvgAnimations — elements render at their final frame,
  count-ups show final values) and the `.reduce-motion` overlay class kills
  CSS motion (Reveal section transitions + svg keyframe animations). Toggling
  mid-show re-settles the current slide: kill tweens + applyElementFrame, and
  replay enter/ambient fx if motion came back on. Motion-path loops are edited
  visually on canvas (`editor/patheditor.ts`) — a HYBRID bezier editor built on
  the shared `editor/bezier.ts` core (same exact-cubic engine as the shape-curve
  editor). Waypoints are AUTO by default: their in/out tangents are auto-computed
  (Catmull-Rom, byte-identical to the old `anchorsToPath`) so simple "arc through
  these points" editing needs no handles. Selecting a waypoint REVEALS its bezier
  control handles; dragging one flips that node to MANUAL — its tangents freeze
  (baked from the current auto values, then dragged; smooth mirrors the opposite,
  Alt breaks into a corner) and are stored explicitly, no longer auto-recomputed.
  Untouched waypoints stay auto. Double-click the path inserts via de Casteljau
  `splitSegment` (sub-pixel shape preservation; the 3 involved nodes go manual);
  double-click a node removes it. On open, a path is parsed EXACTLY (no
  re-sampling) and each node classified auto/manual by comparing its handles to
  the Catmull-Rom tangents (legacy Catmull-Rom decks reopen fully auto; a bare
  polyline is all-auto) — so the lossy sample→re-smooth round-trip drift is gone
  and a path is byte-stable across open/save. The stored path is RELATIVE to the
  element's rest position (first anchor = rest position; committing moves the
  element there), serialized as explicit M/C cubics.
  **Variable speed (v0.9.7)**: `fx.loop` motion-path takes `ease` (per-lap tempo,
  panel dropdown) and `speeds[]` (per-anchor multipliers, one per anchor —
  scroll a point in the path editor to set it; badge shows non-1 values). anim.ts
  `samplePath(d, speeds)` warps time→arc-length: locate each anchor's arc-length
  fraction (nearest sample), integrate 1/speed to a time LUT, invert — so the
  element dwells at low-speed anchors and rushes at high ones. Uniform speeds =
  identity (no cost); speeds omitted from the model unless they vary. `speeds`
  stays 1:1 with the waypoints through every insert/remove/split because
  `serializeBezier` emits exactly one on-curve point per node (so anim.ts
  `onCurvePoints` recovers the same anchor list); split interpolates the new
  anchor's speed from its neighbours.
- **Signed writes / read-only tiers (v0.9.18)**: three file modes now, split
  from the old conflated `readonly`. (1) **Presentation package** = `doc.readonly`
  (unchanged: PLAYER file, present-only, collab stripped) — "Save as
  presentation package…". (2) **Read-only live viewer** = `collab.role:'reader'`
  + `writerPriv` stripped — "Save read-only copy…" (shown only when sharing is
  on); boots the editor in a locked state (`store.readOnly` no-ops commit; remote
  ops apply via session's direct state.apply+emit, NOT commit, so live updates
  still land; `editor.enterReaderMode` hides the insert group + Moveable handles,
  shows a pulsing banner; canvas text/cell edits early-return). (3) **Writer**
  (default). ENFORCEMENT is cryptographic, not honour-system: `collab` gains an
  ECDSA P-256 writer keypair (`writerPub` in every copy, `writerPriv` only in
  writers) SEPARATE from the symmetric `key` (read cap). `mintCollab` is ASYNC
  now and the room id COMMITS to the pubkey — `w`+b64url(sha256(pubRaw)) — so the
  blind relay pins the writer key trustlessly (legacy rooms are `r`+random,
  stay permissive). OnlineTransport signs op batches + snapshots (ECDSA over the
  ciphertext `${i}.${d}`); the relay (server/sync-worker) verifies the
  commitment at connect and DROPS any persisted frame lacking a valid sig →
  readers (no priv) can't write. Client signs on the old relay too (extra fields
  ignored) so there was no breakage window; **relay must be `wrangler deploy`d**
  for enforcement (done). Async-mint ripple: `session.ensureCollab` (new docs
  only, never auto-connected), startSharing/rotateKeys/saveAsNewDeck await.
  Full spec + threat model in docs/collab-design.md.
- **File modes (v0.9.0)**: `doc.readonly` = PLAYER file (boots straight into
  the show; exit lands on a minimal card, never the editor; "Save read-only
  copy…" strips collab). Password encryption: the #bento-doc block can hold a
  `bento/enc` envelope (PBKDF2-SHA-256 300k + AES-GCM-256 over the doc JSON) —
  boot shows a password gate; the password is held in memory so ⌘S and
  self-update keep writing encrypted (save.ts serializeAuto/serializeDocInto
  are THE encryption-aware paths; serializeFile stays plain for tooling).
  Splice contract intact: the envelope is still plaintext JSON in the block.
  mintCollab mints switched OFF (`on: false, shared: false`): saving is not
  sharing, and only startSharing switches a deck on, BEFORE a copy to send is
  written (every share action calls goLive() first). A file joins on open only
  if `collab.on` is not false AND SyncSession.shareEligible(): the doc ARRIVED
  carrying collab, or the user shared it this session (enableSharing()). Decks
  saved by v0.9.1–v1.3.2 were minted on:true and still join, shared or not:
  they cannot be told apart, so nothing guesses. "Stop sharing" opts out; Offline mode hard-blocks regardless.
- `src/update.ts` — signed self-update: checks a release manifest at LAUNCH
  by default (localStorage 'bento-auto-check'='off' disables; toggle in
  Preferences (⚙, ⌘,); found updates badge the topbar sync button) and on demand via
  About/topbar (`bento.page`; dev override localStorage 'bento-update-url'),
  verifies ECDSA P-256 signature against the embedded
  PUBLIC_KEY_JWK + sha256 of the fetched shell + version monotonicity, then
  re-splices the current doc into the new shell (`save.serializeWith`) and
  downloads it as a NEW file (original untouched = rollback). APP_VERSION baked
  from package.json via vite define. Private key: `scripts/keygen.mjs` →
  `~/.bento/release-key.json` (offline, NEVER commit/CI); sign releases with
  `scripts/sign-release.mjs`. Docs carry a stable `docId` (uuid, minted at
  creation/load) — identity for future sync/merge; never regenerate it.
  Scripting: `window.bento.updates.{version,check,build,apply}`.
- `src/i18n.ts` + `src/i18n/*.ts` — internationalization: ~1KB t() with
  ENGLISH-STRING-AS-KEY (gettext style; missing key = English fallback),
  {placeholder} interpolation, catalogs compiled in (ja, zh-Hans, zh-Hant, es,
  fr, de, it — 7 locales + English fallback = 8 UI languages);
  locale follows the VIEWER (navigator.language; localStorage 'bento-lang'
  override; picker in Preferences rebuilds the workspace). Language never enters the
  document format. select() localizes DISPLAY labels only (values stay model
  words). GOTCHAS: never call t() in module-level consts (frozen at import —
  translate at render time); keys must match source EXACTLY (validate with the
  extraction/diff script pattern in git history); setLocale('x-pseudo') audits
  unswept strings. New UI strings must be added to ALL catalogs.
- `src/charts.ts` — charts-lite, OUR OWN engine (ECharts removed for size:
  it was 630KB = 47% of the shell; git history has the integration). Same
  3-function API (CHART_PRESETS/mountChart/chartSnapshotSvg) interpreting the
  ECharts option SHAPE (format unchanged): bar/line/pie/scatter, nice-tick
  axes, legend, axis/item tooltips, inside wheel-zoom+drag-pan, transitions
  (same series types = numeric-leaf lerp of the whole option per frame;
  type change bar⇄pie = staged fade+sweep). Pure SVG on anim.ts. Options stay
  PURE JSON (template formatters {b}/{c}/{d}, never functions). Editor
  canvas/thumbs/print use chartSnapshotSvg (cached); present mounts live
  (host exposes `__bentoChart`). Unknown option keys are ignored gracefully —
  exotic ECharts configs degrade, don't crash. Bar/line series data must be
  PLAIN NUMBERS ({value,itemStyle} item objects coerce to 0 — only pie takes
  {name,value}); per-item bar colors unsupported, color by series. New charts
  (＋ Chart, preset switch, table→chart) inherit the deck's palette:
  `applyChartPalette` (model.ts) bakes `option.color` from `doc.theme.chartPalette`
  (optional format field; the starter deck declares peach/steel) or, absent that,
  `deriveChartPalette(accent)` (accent + a cool HSL counterpart, each tinted).
  tableToChart makes ONE series per numeric column (commas/`%` stripped, blanks→0,
  first column = x labels) — and when two columns sit on very different scales
  (or one reads as `%`) it auto-splits them onto a DUAL axis: bars on the left,
  the odd column as a line on a right-hand axis. **Dual y-axis (v0.9.6)**:
  `option.yAxis` may be an ARRAY of two value axes; a series picks one via
  `yAxisIndex` (0/1). renderCartesian computes a range per axis, shares gridline
  rows (2nd axis labels on the right, its own nice scale via `fixedTicks`), and
  honours per-axis `min`/`max` + `axisLabel.formatter` ('{value}%'). **Visual
  text styling**: charts-lite honours `legend.textStyle.fontSize/fontWeight`,
  legend marker size/gap and numeric `top`/`bottom`, x/y
  `axisLabel.fontSize/fontWeight`, axis and split-line widths, and line-series
  `symbolSize`. Legend measurement treats CJK characters as full-width so
  localized series names do not overlap.
  **Visual
  chart editor** (inspector/chart.ts buildChartProps): structured UI over the option —
  Type, Legend + Second-axis toggles, a Series list (name · bar/line · left/right
  axis · colour · remove), per-axis min/max, and an editable categories×series
  data grid (add/remove rows keep xAxis.data + every series.data in lockstep);
  pie gets a slices grid. The raw-JSON textarea stays as the 'Advanced (JSON)'
  escape hatch. **Live table binding (v0.9.8)**: `chart.source={tableId}` links
  a chart to a table — table→chart sets it by default. `model.syncLinkedChart`
  pushes the table's labels+numeric columns into the chart's option IN PLACE
  (data only; styling/axes preserved), and editor `syncLinkedCharts` re-derives
  on the current slide whenever a table changes (signature-guarded against
  loops; each collab replica derives identically from the synced table so no
  extra ops needed). Panel shows a link banner + Unlink. Shapes:
  `strokeStyle` solid/dashed/dotted (legacy `strokeDash` still honoured);
  line shapes have `lineStart`/`lineEnd` tips (arrow/dot/bar) rendered as
  per-instance svg markers (sized in strokeWidth units, endpoints inset);
  line color morphs tween the STROKE attr (lines paint stroke, not fill).
  Elements carry optional `shadow` {x,y,blur,color} — rendered as CSS
  drop-shadow in applyElementFrame (follows alpha shape: rounded corners,
  glyphs, image cutouts); panel offers presets (subtle/soft/elevated/glow),
  non-matching values show as 'custom'. Present-mode Reveal CONTROLS (corner
  arrows) default OFF (doc.present.controls re-enables).
- **Tables (v0.9.3)**: `table` element — a real HTML `<table>` (table-layout
  fixed) rendered by the shared render.ts (`renderTableHtml`), identical in
  editor/thumb/present/print. Model: `columns` fractional weights, `rows` of
  `{cells:[{html,align?,color?,bg?,bold?}]}`, `header` bool, `style` object
  (headerBg/Color, zebra, borderColor/Width, cellPad X/Y, fontSize, color,
  radius). Cells edit on canvas via contentEditable (canvas.ts editCellAt/
  commitCellEdit, mirroring text edit; Tab/Enter navigate, Tab off the end
  appends a row). Column widths drag via `.bento-col-handle` overlays
  (updateTableHandles/startColResize — live DOM update during drag, commit on
  release; needs real-mouse QA like Moveable). Panel: row/col steppers, header
  toggle, style presets (Lined/Zebra/Boxed/Minimal), colours, and a
  table→chart bridge (inspector/table.ts buildTableProps/tableToChart: first column = labels,
  first numeric column = series). Morphs as a BOX (cell content does not
  morph); under collab `rows` is a whole-value LWW register (concurrent
  different-cell edits are last-writer-wins — documented limitation).
- **Media (v0.9.16)**: `media` element (`kind` video|audio) mirrors image.
  HYBRID storage — `src` is a data: URI (embedded, self-contained), an external
  URL/relative path (referenced, small file), or `asset:`; the editor embeds
  picked files and `confirm()`s above `MEDIA_EMBED_BUDGET` (8MB, model.ts),
  offering a URL instead (browser file-pickers give bytes not a path, so
  "reference a local file" isn't possible — the URL field is the escape hatch).
  render.ts: real `<video>`/`<audio>` on canvas+present, a cheap poster/icon
  still in thumbnails (`svgAsImage`). Media is `pointer-events:none` on the
  canvas (gated by the `liveMedia` RenderOpt, present-only) so its native
  controls don't swallow Selecto selection. **Autoplay is NEVER set at render
  time** (would fire on the canvas and in every thumbnail) — present.ts
  `startMediaIn`/`pauseMediaIn` play flagged clips (`data-autoplay="1"`) on
  slide-enter and pause on exit/teardown; browsers need `muted` for video
  autoplay so `defaultMedia` mutes video. Panel 'Source & playback'
  (inspector/media.ts buildMediaProps): embedded/linked status+size, Choose/Replace file, URL,
  controls/autoplay/loop/muted, and (video) fit/corner/poster.
- **Diagram philosophy**: complex diagrams are ordinary Bento elements (rects, texts,
  `path` shapes) with groups — interactivity = linked state slides + morph (filters,
  era sequences), hover = focus-group, motion = fx.loop. Opaque `svg` elements are
  the fallback for geography/static artwork only.
- **Icon library (Insert ▸ Icon)**: `iconlib.ts` (pure) + `editor/iconpicker.ts`.
  ~290 Lucide icons vendored as path data by `scripts/build-slides-iconlib.mjs`
  from the EXACT-pinned `lucide-static` (never hand-edit `iconlib.generated.ts`;
  its NOTICE/licence checks fail loudly). An icon is an ordinary `path` shape
  (accent 1 by `themeRefs`, `strokeCap`/`strokeJoin` round — applied in
  render.ts `strokeEnds` because kernel shapeSvg predates them), made compound
  by a lone trailing moveto so Moveable's box, not the line/bezier editors,
  takes it. The picker's card stops every keydown (the canvas listens on
  document/window). Guards: test-slides-iconlib.ts / -browser.mjs.
- **Interactive states**: `Slide.stateOf` marks a slide as a hidden variant of another
  slide — skipped by linear navigation (← returns to parent, → continues past it),
  reached by element `link`s, morphing when ids are shared. Authoring: select an
  element → "＋ New state linked from this element" in the Presenting panel. States
  live adjacent to their parent and render nested in the sidebar.
- **Slide sorter and sections** (`editor/sorter.ts`, `editor/sectionsui.ts`, pure
  `sections.ts`): G opens a grid over `.ed-centre`. Its tiles are PARENTS only
  (a state is never a tile) and every move goes through `planMove`, which keeps
  units contiguous and labels on parents. `Slide.section` on a parent starts a
  section (docs/DECISIONS.md 2026-12-21). The sorter shares the editor's
  `thumbSel` and current slide, takes its own keys in the CAPTURE phase, and is
  deliberately NOT in `MODAL`, so ⌘Z/⌘S/⌘K/F5 still reach the editor. It
  keeps its own copy of `MODAL` (plus `.ed-cmdk`) — keep the two in step. A
  find chord (⌘F, ⌥⌘F, Ctrl+H) closes the sorter onto the current slide and
  passes through: the find bar lives in the canvas wrap the sorter hides. Each
  action is one `store.commit`; a structural commit clears `thumbSel`, so every
  action reselects by id afterwards (`reselect`). Collapsed sections stay in the
  sidebar DOM (`.ed-sec-collapsed`), so index-based thumb queries still hold.
- **Layouts**: `doc.layouts` (Slide-shaped templates) + built-ins in model.ts.
  Instantiating KEEPS element ids — slides from the same layout share ids, so
  their chrome morphs across transitions (and re-apply-by-lineage stays
  possible). Text `placeholder` prompts render dimmed in the editor and are
  hidden in present/print (`hidePlaceholders` RenderOpt). Picker on the
  New-slide button AND the insert-gaps; "Save slide as layout" + "Apply
  layout" in the slide panel. Apply (model.applyLayout) matches donors by id,
  then by `role` (title/subtitle/body/kicker — Role select in the element
  panel); layout supplies frame+typography, content rides along; layout-owned
  leftovers are dropped UNLESS they are text someone wrote; user extras stay.
- **Slides from outline** (`outline.ts`, pure; `editor/outlinedialog.ts`):
  Markdown / a PowerPoint outline → compact slides (`layout` + `role` + `md`)
  → expandDocWithStats → `wearTheme` → sanitizeSlide, so ids are the layouts'
  own and the slides morph, and they wear the DECK's theme (bg1/tx1/accent1
  bound as themeRefs, bg2/tx2 on the section divider, the theme's faces), not
  the built-ins' white / #1E2A3A / system face. Fit is measured BEFORE the one `'slides'` commit (fonts.ready
  raced 1.5 s) with measure.ts — the instrument validate()'s `text-overflow`
  uses: shrink 8% steps to a floor, then split the body onto continuation
  slides; a title still too long is cut with `…` (full text to the notes).
  The split measures only prefixes that COULD fit (a box holds at most
  h / (size × lineHeight) lines), around the last part's length first —
  measuring every prefix of the remainder was cubic (800 bullets froze the
  tab 93 s). Keep html under the gate's 64 KB (it drops the field whole):
  bodies are built in 8 000-character parts. compact.ts's layOut stacks
  TEXT donors only — code/table/image blocks must bypass it, and do: rich
  blocks (fences, `$$` maths, pipe tables, data: pictures) are placed by
  outline.ts `placeBlock` with fixed `ol-*` ids, one per slide, fitted by
  `fitRich` (both axes; before fitSlides) and interned inside the one commit;
  a linked picture is never fetched (its link goes to the notes); a data
  picture must decode (`decodes`) before it is a block — one unreadable asset
  makes kernel offloadPass throw on every edit. A paste makes slides only after a click in the
  slide list (`inSlideList`: the thumbnails are not focusable) and only when
  `looksLikeOutline` says so; on the canvas the same text is a text box.
  Every built-in colour is a literal AND a theme ref (greys are `tx1 /a`, the
  ink at an alpha — model.ts `GREY`); pass `paletteOf(doc)` as
  `builtinLayouts(size, palette)`'s second argument to get the deck's colours
  (the picker and Start from scratch do; compact.ts still passes none, and the
  boot derive resolves them).
- **Themes** (`src/themes.ts`, dialog `editor/themegallery.ts`): twelve built-in
  themes; `applyTheme` restyles the deck in ONE commit — legacy layout literals
  bound on their own ids, exact-match adoption of OPAQUE palette colours (role
  ordered; only on a deck `galleryStyled` says no theme has styled yet — on a
  styled deck an unbound colour matching the palette is the author's), theme
  fields, charts still on the old chart palette, heading/body
  faces (role title/quote or ≥ 5.5% of the height is a heading), settle, then
  a legibility rescue for text the restyle made unreadable (copies via
  `over`). Polarity: a deck whose slides sit on `tx1` takes the pair swapped.
  Twice is once on every deck (a repeat click is no commit); A → B → A is A
  unless B rescued text, which keeps its readable colour. A tile's preview
  (`previewDoc`) IS the click on a copy of the whole deck — polarity and
  copies' mains are the whole deck's call, never one slide's. No format
  fields (docs/DECISIONS.md 2026-12-21). The gallery (DOM) adds, inside the
  same commit and on each tile's preview, `fitAfterRestyle`: text that fitted
  and overflows after the face swap shrinks (measure.ts, ≤ 30%). The dialog
  runs ⌘Z / ⇧⌘Z / ⌘Y on the store itself and stops them: the editor's undo
  command waits while a `.bkd-overlay` is up.
  **Backdrops (part 2)**: four themes lay up to three locked, full-bleed
  shapes at the BOTTOM of every slide on the page slot (tx1 on an inverted
  deck) or bg2 — ids `theme-backdrop`, `-glow`, `-motif` with
  `role:'backdrop'` (model.ts `BACKDROP_IDS`/`isBackdrop`) are RESERVED and
  theme-owned: a swap replaces or removes them (an author who unlocks and
  edits one loses that on the next theme), a manual slide background ends in
  `redressSlide` (drops or re-lays them), every reorder in `backdropFirst`
  ("back" is just above them: the base is opaque), `layoutElementIds`
  counts them so an undressed `applyLayout` drops
  them rather than paint them over content (pass layouts through
  `dressLayouts` to carry them), and page-size edits call `fitBackdrops`. A backdrop theme also keeps ONE
  layout in `doc.layouts` (`BACKDROP_LAYOUT_ID`, `keepBackdropLayout`) holding
  every backdrop id: builds released before backdrops drop only elements whose
  id some layout holds, and would otherwise lift the opaque backdrop over the
  content on Apply layout. The picker hides it; never remove it as unused.
  Not `slide.background`: a ref flattens a gradient string to one hex.
  **The hover preview is DOM-only** (`canvas.showThemePreview` over the
  surface, fed a `previewDoc` copy): never commit, touch or mutate
  `store.doc` on that path — `Store.foldLocal` folds any unannounced in-place
  mutation into the previous undo step, so a "harmless" write leaks into undo
  and sync.
  Rigs: test-slides-themes.ts, test-slides-themes-browser.mjs.
- **Comments**: `Slide.comments` threads (author/at/text/replies/resolved) —
  saved in the file, editor-only (canvas markers + thread popover via
  editor/comments.ts; never in present/print). Anchors: element id, POINT
  (x/y slide coords — "📍 Comment at a point" arms a one-shot crosshair
  click, Esc cancels), or the slide. Author name in localStorage
  'bento-author'; unresolved threads badge the sidebar thumb. ONE entry
  point: the topbar 💬 tool (C) — armed click on an element anchors there,
  on empty canvas anchors the point; OFF the slide (grey canvas) anchors the WHOLE SLIDE; near-full-slide backdrops never
  capture (a comment on scenery means the spot). While armed, hover previews the pending anchor (amber outline on elements, pin+coords elsewhere); fresh markers pulse. `window.bento.comments()`
  returns the flat typed-anchor list — the entry point for AI agents
  processing flagged issues in a deck.
- **Slide status / assignee**: `Slide.status` (a word; draft/review/done offered)
  and `Slide.owner` (a name). Rules in `src/slidestatus.ts`, UI in
  `editor/slidestatus.ts` (thumb chip via MutationObserver + 'doc', thumb menu
  rows, assign dialog, ⌘K). Editor-only like comments: stripped by audience.ts
  and Save as template; never derived or auto-written (collab). Rigs:
  test-slides-status.ts, test-slides-status-browser.mjs.
- **Hover content is in-slide, not states**: `showOnHover` sets + slide
  `hover:'reveal'` (with a default set) swap content on pointer-over. Editor previews
  one set at a time. Rule of thumb: click → state slide; hover → reveal set.
- **Speaker view (presenter view)**: OUR OWN popup (present.ts openSpeaker) —
  a PowerPoint-style presenter surface: elapsed timer (click resets) + clock,
  current + next slide (renderSlide/svSlide), notes, a **nav bar** (first/prev/
  next/last + live counter), a **black-screen** toggle (`.bento-blackout` over
  the audience overlay), a clickable **thumbnail rail** (all non-state slides,
  current highlighted + scrolled into view), and a lazy **all-slides grid**
  overlay. The popup has its OWN keydown handler (its keys fire in its own
  document) so the presenter drives the whole show from it: ←/→/space/PageUp-Dn,
  Home/End, B (black), G (grid), L (laser pointer), Esc (close grid). The laser
  is local presenter-session state, rendered through a pointer-transparent
  layer, and never enters the document or collaboration model. `L` is handled
  in both audience and speaker documents because popup key events do not cross
  windows. `updateSpeakerControls()`
  refreshes highlight/counter/button-state cheaply on every slidechange; the
  expensive current/next re-render only in `updateSpeaker`. Reveal's notes plugin
  is NOT used (it reloads the URL in an iframe → boots a whole second editor).
  **Layout (`src/speakerlayout.ts`)**: two dividers resize current versus side,
  and next versus notes, with pointer capture and keyboard arrows/Home/End.
  View toggles the two previews, notes and thumbnail rail; a single visible
  content pane fills the content area. Choices live in module memory across
  shows, never in the document or sync. Previews fit their panes using size containers and
  preserve aspect ratio. Tear down the observer/listener on exit or pagehide.
  **Two-window lifecycle (`src/screens.ts`)**: the speaker window OUTLIVES a
  present session. The editor opens it (its own user gesture) via the FAB beside
  the present buttons, or `editor.openSpeakerView()`; present mode ADOPTS the
  existing window (`speakerWindow()`), so "open the notes" and "go fullscreen"
  are two SEPARATE gestures and neither steals the other's activation. That is
  the whole fix for the macOS bug where a popup opened *after* fullscreen got
  trapped in the slides' exclusive fullscreen Space on the wrong monitor — open
  it FIRST, drag it to the second screen, then present (the speaker-notes pane's
  hint says this, and warns on macOS via `isMacOS()`). Present closes a window it
  opened itself on exit; an ADOPTED (editor-owned) window is left open and reset
  to an idle placeholder (`speakerIdleBody`). A 1s poll (`watchSpeaker`) clears
  the ref + fires `onSpeakerWindowChange` when the popup is closed manually.
  `deckReady` gates `deck.getIndices()` reads (the window can open pre-init).
  **Window Management API was REMOVED (v1.0.2)** — no more permission prompt; the
  window opens on the current display and the presenter drags it over. `openingSpeaker`
  still guards `onFsChange` against the fullscreen bounce ending the show.
- **Animation robustness**: slide exit kills tweens AND restores model frames; a
  2.8s wall-clock settle guarantee lands entrances on starved render loops; never
  put entrance tweens on motion-path elements (transform conflict).
- **Other format/runtime features**: `doc.fonts[]` (@font-face from assets at boot);
  PDF export via print CSS (`@page` sized 1600×900, states excluded); state
  "Sync from parent" (id-lineage merge — generators must emit deterministic
  element ids for it and for cross-state morphs); slide deletion cascades states
  and clears inbound links after confirm; `[`/`]` collapse the side panels.
- **Replace fonts** — `src/fontswap.ts` (DOM-free: `fontsInDeck`, `swapFirst`,
  `replaceFonts`, `embeddedTarget`) + `src/editor/fontswap.ts` (the dialog, File
  ▸ Replace fonts… / ⌘K). One commit; bound literals follow their token, '' boxes
  keep inheriting, no chaining. Rules in docs/DECISIONS.md 2026-12-21.
- **Keys are commands**: every keyed editor action is one entry in the
  `commands` list (editor.ts; the type, `dispatch`, `titleFor` and the ⌘K
  palette live in editor/commands.ts). keydown dispatches through it in list
  order; topbar tooltips, the insert buttons' letter badges, the element
  menu's hints and the ? sheet's one-command rows read their keys from it.
  ⌘C, Delete/Backspace, the arrows and Esc stay hand-coded in the keydown
  handler because they branch on canvas state.
- **Find and replace** (⌘F, ⌥⌘F / Ctrl+H): the search is `findreplace.ts`
  (DOM-free, `scripts/test-slides-find.ts`), the bar `editor/findbar.ts`.
  canvas.ts stops keydown at a contenteditable, so ⌘F while a box or cell is
  being edited is taken by a window CAPTURE listener scoped to
  `.ed-stage-scale [contenteditable]` only; everywhere else the `find`
  commands (inField) dispatch it. ⌘G is Find next only inside the bar (it is
  Group on the canvas). Fields and formulas are protected spans, comments are
  find-only, Replace all is one commit. Canvas highlights use the CSS Custom
  Highlight API over the canvas's own text nodes, skipped for a box whose
  html holds a field or a formula (its rendered text differs).
- **Panel accordion**: every `.ed-section` header is retrofitted into a
  collapsible group after each rebuild (panels.applyAccordion) — open state
  persisted per title in localStorage; Presenting/Interactivity/Layout
  default closed. Add new panel content under a section header and the
  accordion picks it up automatically.
- **Check accessibility**: `src/a11y.ts` (pure rules, `checkDeck`; node rig
  test-slides-a11y.ts) + `editor/a11ycheck.ts` (the non-modal pane, fixes as
  one commit each; Add alt text reveals the inspector's `.ed-a11y-alt` by DOM,
  so keep `.ed-tabs [role=tab]` first = Format and the section header/body
  pair). `alt: ""` = reviewed-decorative, absent = unreviewed (DECISIONS
  2026-12-21). Reading order is XY-cut, judged against BOTH readings
  (gutters first: cards, columns; bands first: label/value grids) and the
  nearer one kept — gutters-only flagged every row-major grid and Fix order
  then broke its label/value pairs. Fix order only moves units whose painted
  boxes do not touch — boxes grown by shadow/blur/stroke AND by entrance
  travel and ken-burns zoom; a motion-path element touches everything — and
  keeps entrance sequences, so the slide draws the same. The pane blurs its
  own focus on any press outside it (the canvas takes no focus, and the pane
  keeps keys typed in it), and numbers slides with `a11y.ts slideNumber`,
  the sidebar's rule. `editor/srannounce.ts` is the editor's polite live
  region (slide + selection).
- `src/diagrams.ts` + `src/editor/diagrampicker.ts` — Insert ▸ Diagram (also
  ⌘K "Add a diagram…"): nine SmartArt-style kinds generated as ORDINARY shapes,
  text and connectors. **A diagram is a group, not a type**: every member shares
  `groupId` = a `dg-…` base (model.uid) and a `groupName`; member ids are
  `${base}-n{i}` node, `-t{i}` label, `-c{i}` connector, `-p{i}` extra panel,
  `-axis`. Same base + one more item keeps every id, and n{i}/t{i} survive a
  change of kind, so a regenerated copy morphs (no UI regenerates yet: insert
  always mints a new base). Colours are palette refs whose literal is exactly
  `resolveRef` (no alpha colours — Venn circles and column panels use element
  opacity, and ink is judged on the composite), so derive() after an insert is
  a fixed point; sizes scale by slide AREA (portrait text stays readable) and
  the rig checks five slide shapes for node overlap; connectors
  are routed before return. Labels are emitted in READING order (diagrams.ts
  `readingOrder`, an XY-cut: bands top-first, then gutters start-side, RTL
  mirrored), not index order — layer order is what a screen reader reads, and
  the a11y checker's order rule flagged cycles/timelines; ids stay t{i}. One store.commit per insert. The
  picker is body-mounted (hard-won #9/#10); previews use `dgprev-` ids (hard-won #3).
  Rigs: `test-slides-diagrams.ts` (rules), `-browser.mjs` (the real flow).
- `src/sync/` — **bento-sync live collaboration** (design: docs/collab-design.md).
  `crdt.ts` is the engine (pure data, runs in node too): element node
  identity is the COMPOSITE `slideId U+001F elementId` (elKey) — bare ids
  repeat across slides (the morph idiom), each per-slide copy is its own
  node, the format never sees composite keys, and cross-slide moves diff
  as del+ins (ord never re-parents); state+wire are versioned (SYNC_V:
  `v` in SyncStateJSON, `pv` on frames — pre-v2 saved sync state and
  frames are discarded, the file rejoins as a fresh adopt); per-(node,key)
  LWW regs ordered by (lamport, actor); liveness = births vs tombs (an INS is a
  whole-node ASSIGNMENT — it resurrects by out-stamping the tomb and
  supersedes all older property regs; slide-ins = slide assignment + an
  independent element-ins per member, member processing must NEVER be
  skipped by the slide-level LWW race); pos = fractional base-62 keys
  (keyBetween midstrings, spreadKey for deterministic file adoption);
  dead-window values park in a reg-stamped `stash` and replay on
  resurrection ONLY while their reg is still the winner; element.html is a
  token RGA whose seed = (max(reg,birth).l, contentHash) so concurrent
  first-editors merge — a GENERATION duels plain sets as a unit, rebirths
  void only seeds BELOW their lamport; delivery = per-actor contiguous `s`
  + gap buffer + `pending` for not-yet-known nodes (drain on every liveness
  event AND on txt progress — anchors/deletes can overtake their inserts).
  Convergence rig: `node scripts/test-sync.ts` (SEEDS/STEPS/ACTORS env) —
  run it after ANY crdt.ts change; it caught 15+ ordering bugs. Debug: set
  `globalThis.__dbgEl = '<node-id>'` to trace one node through the gates.
  `session.ts` bridges the store: local commits → debounced (90ms) shadow
  diff → ops; remote ops apply surgically then re-emit the store events the
  editor already listens to (zero editor rewrites). Actor ids are fresh PER
  SESSION INSTANCE (a reloaded tab is a new replica; the engine skips "own"
  ops on apply — a persisted actor id would make relay replay a no-op).
  Same-machine tabs always sync (BroadcastChannel `bento-sync-<docId>`);
  `online.ts` adds the E2EE relay (AES-GCM, key in `doc.collab.key`, ?tok=
  hash-of-key possession proof; replay bookmark is MEMORY-ONLY — it's valid
  only with the CRDT state it was earned with). Credentials are minted AT
  CREATION (session.attach → mintCollab: RANDOM room id, never docId —
  re-share/fork rooms can't collide and the relay learns nothing), dormant
  while `collab.on` is false (absent = true for v0.8.0 files); "Rotate keys" is
  revocation. The FILE is the capability, once the deck is shared: opening a copy auto-joins
  (editor.connectSync joinIfShared). Saves stamp `doc.collab.sync`
  (SyncStateJSON via session.stampInto) so a copy edited OFFLINE rejoins as
  a true fork: restored regs defend its edits, relay replay vv-dedups, and
  a fork `snap` frame carries its state to peers (mergeSnapshot) — merge is
  two-way, verified under partition. hello replies include a `need` (ops
  minted before connecting flow back); onRelayReady re-sends log ops the
  room's replay lacked. "Duplicate as new deck…" (Save ▾) = identity fork:
  new docId + fresh creds, never syncs with its ancestor. Relay:
  `server/sync-worker/` (blind DO, ciphertext-only storage — verified;
  `npx wrangler dev --port 8787` + localStorage 'bento-sync-url' for local
  testing; NEVER pipe wrangler dev through `head` — SIGPIPE kills it).
  **The DO MUST use the WebSocket Hibernation API** (`state.acceptWebSocket` +
  `webSocketMessage`/`webSocketClose` handlers, `getWebSockets()` for fan-out,
  per-socket state via `serializeAttachment`) — plain `server.accept()` keeps
  the invocation alive for the whole connection and throws "Exceeded allowed
  duration in Durable Objects free tier", which silently breaks ALL live
  collab (the bug behind v0.9.7). The relay must be redeployed
  (`wrangler deploy`) for worker changes to take effect — the app shell release
  does NOT touch it. **Keepalive (v1.0.2)**: idle WebSockets get reaped by edge/
  proxy idle timeouts, causing frequent connect/drop churn. The DO sets
  `setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping','pong'))` (a
  fallback `data==='ping'` branch in `onMessage` covers older runtimes), and the
  client (`OnlineTransport`) pings every 25s + reconnects fast if a pong is
  missed. The relay change is backward-compatible (old clients never ping), so
  deploy the relay BEFORE shipping a pinging client or the client would falsely
  reconnect-storm against a non-ponging relay.
  Undo takes back only this copy's own step (store.ts + undodelta.ts): a
  value goes back only if it is still as the step left it, and what the step
  added stays if someone else changed it since (the "Kept because someone
  else changed it" toast). Guard: scripts/test-slides-undo.ts.
  **Fine-grained access v2 (v1.0.3, collab.v=2)**: the room id commits to an
  OWNER pubkey; `mintCollab` mints owner keys; "Invite to edit…" saves a copy
  carrying an owner-signed INVITE keypair (`mintInvite`); each device mints its
  own member key (localStorage `bento-member-<docId>`, never in the file) and
  joins via the owner→invite→member signature chain, verified PER SOCKET by the
  relay (wire params + sig texts in docs/collab-design.md "Phase 1 wire
  format"). Presence carries pub+role → key-bound People panel with per-member
  Remove (owner-signed `rev.${pub}`; client stands down on seeing its own key
  revoked). Reader copies strip ownerPriv+invite+writerPriv. Legacy rooms
  unchanged; deploy the relay BEFORE a client that depends on new verification.
  **Guestbook is a v2 room now**: public deck carries a PUBLIC writer invite
  (anyone writes, individually keyed); the OWNER deck lives in gitignored
  working/guestbook-live/guestbook-owner.bento.html (moderation = open it →
  People → Remove) — but only while the daemon is NOT auto-rolling, since every
  roll re-mints the room and orphans that owner file. It IS auto-rolling for
  launch (wrangler.toml `ROLL_HOURS="0.5"`, cron `*/30`), so moderation is off
  until the cadence goes manual and a fresh pair is re-seeded. Cadence lives in
  server/guestbook-daemon/wrangler.toml, explained in that dir's README — never
  restate the numbers elsewhere; build-guestbook.mjs emits public + owner decks.
  **Share exports** (invite/viewonly/presentonly/template) pass a filename
  suffix and NEVER retain the FSA handle (`writeUpdatedFileAs` opts.keepHandle
  — retaining it made a later ⌘S overwrite the export with the full doc).
- **Canvas slide nav (v1.0.2)**: with NOTHING selected (and not text/cell/path
  editing), arrow keys walk slides and a plain wheel over `.ed-scroll` walks
  slides (threshold 40px + 400ms cooldown so a trackpad swipe = one slide; skips
  when the slide is zoomed/pannable). When an element IS selected, arrows still
  nudge it. `store.goToLinear(±1)` skips interactive states; PageUp/Dn route
  through it too. Wheel hook is `canvas.onSlideNav`; ⌘/ctrl+wheel still zooms.
- **Readable default text (v1.0.2)**: new text/tables get a colour that reads on
  the CURRENT slide — `readableInk(slide.background)` (luminance test, dark bg →
  light ink `#F5F7FA`, else `#1E2A3A`); `editor.newTable()` also flips a dark
  slide's table borders/zebra light. Fixes invisible-on-dark-deck text.
- **Lines, curves & connectors (v1.0.2)** — `editor/lineedit.ts`. A selected
  line/curve is edited with DIRECT handles (not Moveable's box): `LineEditor`
  attaches from `canvas.syncTargets` when a single line/path shape is selected,
  hides Moveable, and shows draggable ENDPOINT handles (line) or ANCHOR handles
  (curve — double-click the body to add a point, a point to remove); dragging the
  body moves the whole thing. Geometry conversions: line ⇄ two endpoints
  (box centre ± ½w along rotation); path ⇄ anchors (pathBox normalised to
  [0,0,w,h], `d` = Catmull-Rom via patheditor's `anchorsToPath`). The overlay is
  `pointer-events:none` with only handles interactive. **Drawing**: the Shape menu's
  Line/Curved line/Connector ARM a draw tool (`canvas.armDraw`) — drag on the
  canvas to draw (a crosshair overlay captures the gesture), click to drop a
  default. **Connectors** are `line` shapes with `from`/`to: {el, side}` refs
  (model.ts `ConnectorEnd`); a connector's end that lands on an element anchors
  to it, and `editor.syncConnectors()` (on the `doc` event, mirrors
  syncLinkedCharts — derive-not-commit, re-renders) recomputes each anchored
  endpoint on the element's border toward the other end whenever anything moves.
  Dragging an endpoint by hand detaches that end. Dangling refs are dropped.
- `src/editor/` — vanilla-TS editor. Moveable + Selecto handle manipulation.
  Interaction modifiers: Shift = keep-ratio resize / axis-locked drag / 15°
  rotate snap; Alt/Option = resize from CENTER (deep-select exempts
  Moveable's control box, so Alt-on-a-handle means center-scale);
  ⌘/Ctrl-drag = duplicate (originals move, copies stay — one undo step;
  Alt on element bodies stays deep-select). Selecto's container/
  dragContainer is the SCROLLER (not the stage) — marquees must be able
  to start on the grey surround, the natural gesture; floating controls
  (FABs/zoombar/chevrons) are exempted in the selecto dragStart guard.
  Pane testing: synthetic drags on Moveable HANDLES don't register at
  all (verified against pre-change code too) — resize behavior needs a
  real mouse. Present: real fullscreen via overlay.requestFullscreen at start +
  F toggle (denied requests degrade to tab-fill — that IS the testing/
  sharing mode). Topbar is responsive by HIDING TEXT rather than
  scrolling — and by MEASURING, not width breakpoints (zoom/OS text scale/
  locale width made px queries clip the bar): editor.ts fitTopbar() steps down
  tier classes while the bar overflows (ed-bar-compact hides labels,
  ed-bar-tight the wordmark, ed-bar-fold folds into menus via
  applyPhoneChrome), driven by a Resize- + MutationObserver on the bar.
  **Below the fold's floor it DOES scroll, and that is not a retreat from the
  above.** Fully folded the bar still needs ~356px — six 44px touch targets,
  the mark and the title — and an iPhone SE (or any iPhone with Display Zoom
  on) is 320px. `.ed-root` is `overflow: hidden` so a wide bar can never become
  document scroll, so the excess was simply CUT OFF: ⋯ — which on a phone
  carries Redo, Comment, Share, the app cluster, Print and the Save and File lists
  — sat at x=356 on a 320px screen and could not be reached at all (measured,
  not inferred). Hiding text is still the strategy and still does all the work;
  scrolling is only the floor beneath it, for the widths where the fold has
  already surrendered everything it has. Consequence to respect: a scroll
  container clips BOTH axes (see hard-won detail 10), so the menus hanging off
  ＋ and ⋯ are `position: fixed` and editor.ts publishes --ed-bar-bottom for
  them, the one thing they cannot read from CSS because it moves with the
  safe-area insets.
  Panel show/hide lives ON the resizer strips as chevron tabs (docked
  flush to the screen edge when collapsed); phones (<700px) boot with
  both panels collapsed (canvas-first; chevrons/[/] bring them back).
  Update chip sits beside the wordmark and exists ONLY when an update
  is found. Present lives as FLOATING buttons at the canvas's BOTTOM-LEFT
  (zoombar owns the right corner): big round FAB = fullscreen present,
  small one BESIDE it (never above — it would cover the slide) =
  tab-fill mode (testing/window-sharing); both call editor.present(
  fromStart, fullscreen) → startPresentation opts.fullscreen. Leaving
  fullscreen (Esc/F/browser UI) ENDS the show — it never drops to
  tab-fill (fullscreenchange listener; tab mode only via the small
  FAB). Touch: our own swipe nav (Reveal touch OFF — it would walk
  into hidden states); swiping past either end exits to the editor.
  Deck PAGE SIZE: presets + custom in the slide panel (doc.size —
  already per-doc in the format); canonical 16:9 = 1280×720 (matches
  the model default; presets use exact-px matching); print @page is
  generated per-deck (width normalised to 1600, height follows
  aspect). Size changes reframe the canvas, never rescale elements.
  FULLSCREEN paints only the fullscreened element's subtree — anything
  body-mounted (chart tooltips!) must reparent into
  document.fullscreenElement while it's active. **The bar's three kinds**
  (DECISIONS 2026-10-30): Save ▾ holds only the ways to SAVE (a copy, a new
  deck, with/without password); the wordmark opens the FILE menu — what acts
  on the document (start from scratch, import, Export: print/PDF ⌘P, images,
  PowerPoint; version history, document properties, compress pictures,
  Advanced: the JSON round-trip; About); the corner app cluster — ⌨ shortcuts
  (?), Help (guide, what's new, ask), ⚙ Preferences (⌘,: appearance,
  language, update check, shrink photos, offline) — is the APP, never the
  document. Print stays a visible bar button too. About is only about. "Live" button popover: name field,
  collaborator list (click follows), join/leave toasts. Deck buttons use
  ONE invisible hit-rect above button+label (hard-won #7) — never put
  `link` on both a rect and its label text (two mismatched hover pills).
  Picking (canvas.ts): Alt/Option-click digs through overlapping elements
  (decided in Moveable's end handlers, so a press on a handle of a small label
  that does not move still digs); ⌘/Ctrl-click selects exactly the element
  under the pointer, inside a group (one 3px dead zone shared with the ⌘-drag
  duplicate, so a wobble is a click, never a hidden copy); Shift-click inside a
  multi-selection's box toggles the element under it; the right-click menu
  lists every element under the pointer ("Select …"). A group is ENTERED by
  ⌘-click, Alt-dig, a member's layer row or — as a frame is — a double-click
  on the whole group (`enteredGroup`; a component copy is a group): clicks and
  Shift-clicks then pick members until the selection leaves the group, and Esc
  steps out a level (frame child → frame → whole group → nothing).
  Alt-HOVER measures from the selection to the element under the pointer
  (measure-geom.ts; an overlay in .ed-stage-scale, pointer-events none,
  inspection only). Fill/stroke colors carry alpha (swatch · hex · % field,
  rgba round-trip; the swatch opens our own colour popover — inspector/
  colorpopover.ts: saturation/hue, opacity, HEX/RGB/HSL/OKLCH, eyedropper,
  theme and on-slide swatches — driving the same hidden colour input as the
  inline row; a linked colour shows its slot name until detached); shapes
  support `fillGradient` (linear, CSS-convention angle, multi-stop;
  `kind:'radial'` + cx/cy/r; aimed by a canvas handle, gradientoverlay.ts) — rendered as per-instance svg `<defs>`
  gradients (unique ids: url(#…) refs are document-global across
  canvas/thumbs/present). Inspector: `panels.ts` is the PropsPanel
  controller (rebuild, tabs, accordion, dispatch, public verbs); each
  section's builders live in `editor/inspector/*.ts` as functions taking the
  panel. Format | Animate | Interact tabs; Format opens with a header-less
  block (align/order toolbar, blend · opacity, W · padlock · H, X Y, rotation,
  radius), then the kind's section, Fill and Stroke (each a stack of layers,
  stacks.ts), Shadow, Blur (optional, added/removed from their header's
  + / −), Auto layout (frames, layout.ts), Layout (layout role, explained)
  and Export at the foot (PNG 1×/2×, SVG, Copy as JSON, contrast, alt text).
  Numeric fields are text spinbuttons: they take arithmetic
  (inspector/numexpr.ts, never eval), show Mixed on a multi-selection (an
  edit there is a per-element delta), and scrub from their label under
  pointer lock, held to their min/max. The side column is Slides | Layers |
  Tokens (tokenspane.ts: design tokens and components) — the ONE home for the
  deck's colours: its Colors group leads with the theme colours as built-in
  tokens (+ adds a palette slot, − removes an optional one; they write the
  palette), then the deck's own; names and values are text that edits in
  place. The slide panel's Theme section only links there; code colours have
  their own section, shown when the deck has code. Binding any field to a
  token or theme colour goes through one picker (inspector/tokenpicker.ts:
  search, Theme first, tokens grouped by dotted name, actions at the foot);
  a bound field shows a pill that reopens it. Both bars' tabs are one icon-tab
  component (controls.ts fitTabNames/iconTab): the chosen tab always shows its
  name, the others all do or none do, and a panel never resizes below the
  width its tabs need (editor.ts panelMin); layer rows carry a
  padlock (`locked`) and an eye (`hidden`); layer rows and
  group rows rename in place (double-click or Rename) — `name` / `groupName`,
  display only. Group (⌘G/⇧⌘G — `groupId`, distinct from presentation
  `group`; click selects the group, Alt-click reaches a member; duplicate,
  paste and ⌘-drag remap groupIds; ungroup drops groupName). Speaker notes
  live in a pane under the canvas (notespane.ts), resized from its top edge. Text editing supports ⌘B/I/U plus markdown
  autoformat (editor/markdown.ts: **bold** *italic* `code` ~~strike~~ and "- "
  bullets collapse as typed — mind contentEditable NBSPs and stale
  Selection offsets after DOM surgery; pasted plain text converts too).
  Escapes: backslash before a marker keeps it literal (stripped at commit);
  ⌘Z immediately after a conversion restores the typed markers (one-shot,
  cleared by the next input). Note markdown.ts carries LITERAL invisible
  chars (NBSP, ZWSP, U+E000) — they don't survive retyping; edit that file
  with line-targeted scripts, not copy-typed strings.
  Sidebar has hover insert-gaps between thumbnails (never between a parent and
  its states); a slide drag lights the gap it will land in as a thick accent
  line (one dragover listener on the list, editor.ts wireThumbDrop). Selecto's continue-select list is synced in syncTargets — stale
  cross-slide shift-click selections were a real bug.

## Hard-won details — do not regress

1. **Moveable in a scaled canvas**: the control box mounts INSIDE `.ed-stage-scale`
   (the `transform: scale()` wrapper) with `rootContainer: document.body`, and
   `moveable.zoom = 1/scale` on relayout. Then all Moveable event coords are in
   slide-local px. Mounting it outside the scaled wrapper gives garbage coordinates.
2. **Don't reset `moveable.target` to an identical array** — gesture listeners re-attach
   a frame later and a drag started in that frame is swallowed (`syncTargets` checks).
3. **`querySelector('[data-el-id=…]')` is ambiguous** — sidebar thumbnails contain the
   same ids as the canvas. Always scope to the surface (`.ed-stage-scale …`).
4. **Never let a literal `</script>` into the bundle** — `save.ts` builds it by
   concatenation; the data block JSON escapes `<`.
5. Reveal's `.reveal-viewport` paints white; the present overlay CSS overrides it black.
6. **Reveal uses `distance < viewDistance`** — `1` mounts only the current section.
   Keep it at least `2` so fade, slide, and zoom have adjacent sections to animate.
7. **svg-element CSS must be scoped** (`render.ts scopeCss`) — svg `<style>` applies
   document-wide, so one diagram's animation/dim rules would leak into every other
   svg on the page (CSS animations with fill modes even beat later static rules).
8. Tiny text labels make unusable click targets when scaled down — interactive
   controls get padded transparent `link` overlay rects, not links on the text itself.
9. **`.ed-topbar`'s z-index is a CEILING, not just an order.** The bar is a flex
   item of `.ed-root`, and a flex item honours z-index even at
   `position: static` — so the value opens a stacking context that caps every
   descendant. At 20 the ⋯ menu's own `z-index: 50` was clamped to 20 and the
   phone-mode panel drawers (z 40) painted straight over it: the menu rendered
   in full, and every click landed on the panel behind it. Raising the MENU can
   never fix this; only the ceiling moves. Same trap for any future chrome that
   must escape the bar. Diagnose with `document.elementsFromPoint()` — the menu
   sat fourth in the stack under its own coordinates.
10. **`overflow-y: auto` also clips HORIZONTALLY.** There is no such thing as
   scrolling one axis while the other still overflows visibly: set either axis
   to a non-`visible` value and the browser computes the other to `auto`. So
   the moment `.ed-topbar.ed-bar-fold .ed-menu` gained `max-height` +
   `overflow-y: auto` (so a long ⋯ menu could scroll), that menu became a
   CLIPPING BOX for everything positioned inside it. Phone chrome demotes whole
   dropdown widgets (Share, Language) into ⋯, and `.ed-share-pop` is a 250px
   popover anchored to its parent's end — inside the 200px menu it hung 55px
   off the left and 69px below, both silently cut, and the properties panel
   underneath showed through the gap so the popover looked interleaved with it.
   A floating child can never escape a scroll container: inside ⋯ these render
   `position: static`, as a section of the list. Anything else demoted into a
   menu must do the same.

- **Slides ships LZMA (2026-11-20)**: `build:single` passes `--codec lzma
  --encoding b91`, so the two payload blocks are `bento/lzma-b91` (raw LZMA1
  in base91), not deflate. Encoder: `lzma1`, a devDependency pinned to an
  EXACT version (the bytes are signed; never a range, never the system `xz`).
  Decoder: `scripts/lib/unlzma.js`, synchronous, inlined into the loader.
  Anything that looks inside a shell goes through `scripts/lib/payload.mjs`
  (`unpack`), which reads all three block types. The zopfli notes below still
  describe the deflate path, which spaces, dash and type use. The loader is
  minified whole; `--loader-source <path>` writes the authored text, which is
  what `test-shell-loader.ts` asserts shape on.
- **Compressed shell (Phase 1)**: `scripts/postbuild-compress.mjs` (runs in
  build:single) deflates runtime JS+CSS into base64 `bento/deflate-b64` script
  blocks with ZOPFLI (same deflate format, packed harder — the loader and every
  saved file are untouched; ~4% off each shell, verified byte-identical through
  Chrome's native `DecompressionStream('deflate-raw')`). `@gfx/zopfli` is a
  devDependency of each APP, and the script resolves it from the caller's cwd
  because scripts/ has no package.json of its own; `ZOPFLI=0` falls back to zlib
  for a local build, never for a release.
  blocks + ~1KB loader (DecompressionStream → blob import; pre-2023 browsers
  get a plain-HTML message). Byte order: chrome → NOTICE → tooling comment →
  PLAINTEXT #bento-doc → splash → payloads last. Shell ~800KB compressed (was 1.33MB before compression).
  The loader's injected `<style>` carries `data-bento-transient` and
  `serializeBody` (kernel/src/save.ts) strips marked nodes from the clone —
  `capturePristine()` clones the LIVE document, so without that the inflated
  CSS was saved back as plaintext and re-appended each boot (+100KB per save,
  forever). Anything injected before the pristine capture must be marked.
  SPLICE CONTRACT (old updaters are frozen code): #bento-doc stays plaintext/
  same id, file survives DOMParser→splice→outerHTML, no stray script-close —
  release.mjs runs a conformance GATE before signing every release.
- **AI round-trip**: the DOCUMENT is the interchange unit (chat AIs can't emit
  1MB+ files). Save → "Copy document JSON" / "Replace from JSON…"
  (File ▸ Advanced; store.replaceDoc, undoable); `window.bento.loadDoc(json)` for scripts; the
  shell carries a Tooling-note comment pointing AIs at #bento-doc + the API.
  Agent harnesses edit files in place, except a shared deck (`collab.sync`
  present): edit it with `scripts/bento-edit.ts` (published as
  bento.page/tools/bento-edit.mjs), which writes the document and its sync
  state together; an in-place edit leaves them disagreeing, and a later open
  can put the old text back. Chat AIs round-trip the JSON. A plain
  save writes the document on ONE line and, when it has pictures, `"assets":`
  LAST on its OWN line (kernel `docText`), so an agent can stop before the
  base64 — the Tooling note says so. No assets = exactly JSON.stringify(doc).

- **Shrink text on overflow (`autofit`, 2026-12-21)**: autofit.ts writes the
  fitted size into `fontSize` inside the user's own step, never from a
  remote or undo/redo event (`Store.announcingLocal`), and renderers must
  never read `autofit`, so older builds draw the fitted size. Guards:
  scripts/test-slides-autofit.ts and test-slides-autofit-browser.mjs.

## Commands

- `npm run dev` (in slides/) — dev server; `.claude/launch.json` has `slides-dev` (:5199)
  and `serve-built` (:5198, serves dist-single).
- `npm run build:single` — the shippable `dist-single/Bento_Slides.bento.html`.
- In-page scripting/testing API: `window.bento` → `{ doc, serialize() }`.

