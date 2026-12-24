# bento/draw — architecture, hard-won details, commands

Loaded only when working under `draw/`. The repo-wide rules (multi-app
coordination, the testing gotchas) are in the root `CLAUDE.md`; the user-facing
description, `window.bento` and the README source map are in `draw/README.md`.
The decisions behind this app are the `bento/draw:` entries of
`docs/DECISIONS.md` (2026-11-30 connectors and routing; 2026-11-30 import;
2026-12-01 phone, shape kinds, rule set 2). **draw is unreleased**: no entry in
`scripts/apps.mjs`, nothing at `bento.page/releases/draw/`. "Frozen after the
first release" below means exactly that: provisional now, immovable then.

## Source map (draw/src/)

- `model.ts` — THE FORMAT. Types, `FORMAT`/`VERSION` (1)/`ROUTER` (2, newest
  rule set this build draws)/`NEW_ROUTER` (2, what a new drawing gets; not a
  synonym for `ROUTER`), `parseDoc` (the load contract), `frozenBy`,
  `keepIdentity`, `frameMembers`, and the pure page actions (move, remove,
  duplicate, `restack`, pages, `describe`). Its header states the five rules.
- `kinds.ts` — the built-in kinds: outline as a pure function of the box, plus
  the defaults an item leaves unsaid. `kindOf` falls back to a rectangle.
  Sets: `basic`, `flow`, `uml`, `net`, `board`. Names are `msg()`-marked.
- `router.ts` — rule set 1, the shared helpers, and `routeEdge(edge, shape,
  router, near)`, which picks the rule set. `router2.ts` — rule set 2
  (`routeEdge2`, `sinCos`, `MARGIN` 10, `FAR` 600, `MAX_NEAR` 40,
  `MAX_STEPS` 4000).
- `scene.ts` — `routerFor(items, router)`: route a page once, outside the
  canvas (the still, a paste). The canvas keeps its own live index.
- `spatial.ts` — `Grid`: uniform-grid spatial hash, cell 256, boxes over 4096
  cells go to an oversize list. An index, never the truth: every answer is
  checked against the stored box and returned in id order.
- `svg.ts` — THE ONE RENDERER: `shapeMarkup`, `edgeMarkup`, `pageSvg`, `esc`,
  `safeColor`. Canvas, SVG export and the file-manager still all use it. No DOM;
  text is measured through a `Measure` the caller passes (`estimate` in rigs).
- `store.ts` — the open drawing: events, selection, change-based undo,
  `replaceDoc`.
- `canvas.ts` — camera, culling, hit testing, every gesture.
- `main.ts` — boot order, password gate, chrome, save, `window.bento`.
- `autosave.ts` — when to write the browser copy, and `gateRestored`.
- `preview.ts` — the still of page 1 written into every unencrypted save
  (`PREVIEW_BUDGET` 64 KB, three tiers: page; shapes without words; title card).
- `io/xml.ts`, `io/drawio.ts` — the draw.io reader (no DOM).
- `starter.ts` (welcome drawing), `i18n.ts` (facade + `CHOICES`), `msg.ts`,
  `i18n/<locale>.ts` (source catalogs), `i18n/packed.ts` (GENERATED),
  `styles.css`.

## The format — rules that must not regress

- **Additive (PLATFORM §3).** Every unknown key on the document, a page and an
  item survives load and save. An unknown `kind` draws as a rectangle and saves
  back unchanged. A new kind is NOT a new `version` (tried: the build before
  the new kinds kept every kind and field through edits, copies, undo, save).
- **One array per page.** `page.shapes` holds shapes, stickies, frames, free
  text and connectors (`kind: 'edge'`); array order is z-order. One child list
  for the sync engine.
- **Flat properties.** Each (item, key) is one LWW register: `x`, `y`, `w`,
  `h`, `fill` are separate keys. A value that must change as a unit (a
  connector end, `pts`) is one key on purpose. An item stores only what
  differs from its kind's default.
- **Labels are plain text.** `text` is never HTML and never parsed as HTML.
  Formatting is per item (`size`, `bold`, `align`, `color`). Future per-range
  formatting is marks over ranges (the bento/type model), never markup.
- **Nothing about the viewer is in the file**: pan, zoom, open page, tool,
  grid/snap. `main.ts` keeps page, cameras and snap in localStorage
  (`VIEW_KEY`), per reader. The phone
  opening view (`Canvas.start()`) is computed each open, never kept.
- **Frames are computed.** `frameMembers`: a shape belongs when its centre is
  inside; a frame belongs when wholly inside. No stored parent (a merge would
  turn "drag out of the frame" into delete+insert and lose a concurrent edit).
- **Identity and mode are the open file's.** `keepIdentity` copies `docId`,
  `readonly`, `template`, `collab` from the live doc onto anything that is not
  a file being opened (Replace from JSON, `loadDoc`, a restored snapshot).

### Connectors: derived, and the router is format

- An edge stores `from`, `to` (`End`: `el` glue, optional `side` or `at`
  fractions, and `x`/`y` fallback kept even when glued), `route`
  (`straight`|`elbow`|`curve`, absent = elbow), `pts` (flat waypoint list),
  tips, `labelAt`. **The drawn path is never stored** (`Routed` lives in
  `model.ts` only as a shared type).
- The document's `router` names the rule set. A file with none gets 1, always,
  never the newest. Opening, editing or saving never changes it; "Re-route the
  connectors" does, as one `changeDoc` undo step.
- **A released rule set is never changed, only added to** (rule set 3 next).
  Rule set 1 is frozen; rule set 2 is provisional until the first release,
  then frozen. What `router2.ts` imports from `router.ts` is frozen with both.
- **Determinism rules** (router.ts/router2.ts headers): pure (no DOM, clock,
  randomness, module state); every coordinate rounded to 2 decimals (`r2`);
  ties by a fixed order; nothing depends on Map order, locale or storage
  order; no engine trig (`sinCos` is a fixed polynomial), square roots only;
  rule set 2 searches on whole hundredths of a px; **limits are counts and
  distances, never time**; total (NaN, zero-size, missing shape, coincident
  ends all return a finite route).
- Rule set 2 keeps rule set 1's line unless it runs through something; with
  nothing in the way and nothing turned the two agree byte for byte. Only
  elbows go around; waypoints stay put; frames, free text and a shape the
  stretch starts/ends inside are not obstacles. Past a limit or with no way,
  that stretch is rule set 1's line. Rule set 1 ignores `rot`.
- `routeEdge` takes the router number and the `near` lookup as REQUIRED
  arguments so no caller can forget them.
- **Never give a `hull` to a kind that has shipped.** It moves the connectors
  of existing drawings under rule set 1. `test-draw-router.ts` hashes the
  routes of the first 21 kinds (made with the pre-hull code) and requires none
  of them to have a hull; hulled kinds' ends must sit within 0.75 px of the
  drawn path. A kind's `path` and `hull` come from the same steps.
- Golden routes: `scripts/lib/draw-golden.mjs` (cases) +
  `draw-golden-routes.json` (answers), checked in node (`test-draw-router.ts`)
  and Chromium + WebKit (editor rig section P). `node
  scripts/test-draw-router.ts --write-golden` rewrites them: allowed only
  before the first release, and LOOK at what it draws first.

### Load contract and frozen files

- `parseDoc`: **only a truly empty block becomes a new drawing** (`err:
  'empty'` → `starterDoc()`). `json`, `format`, `shape` errors are refused:
  `window.bento = { format, refused: true }`, nothing changed. Starting fresh
  on any other failure is a loss the first save makes permanent (mutant G).
- Repairs are only what a drawing cannot work without (ids, finite boxes
  clamped to `LIMIT` 1e7, two ends, even-length `pts`), are position-derived
  and deterministic (`freeId`), and are reported in `repaired`.
- **`frozenBy` is the one check** for "newer than this build" (`version >
  VERSION` or `router > ROUTER`). `Store`'s constructor sets `readOnly` from
  it; `replaceDoc` refuses a frozen doc (the only path by which a whole
  drawing replaces another); `gateRestored` offers no such snapshot. So
  Replace from JSON, `bento.loadDoc` and a restore cannot let a newer drawing
  in. Paste and import bring items and pages, never a rule number.
- Boot (`main.ts`): `configureApp` → `capturePristine()` before ANY DOM
  mutation (saves re-serialise the pristine clone) → theme and `lang`/`dir`
  after it → `window.bento` published before anything async (`locked`,
  `refused`, or the live API). `registerPreview` hands the kernel the still;
  the kernel writes none into an encrypted file.
- A snapshot in IndexedDB is foreign input (every local file:// page shares
  an origin): `gateRestored` runs `parseDoc` + `frozenBy` + `keepIdentity`.

### Text safety (svg.ts)

A drawing string reaches markup only through `esc()` (text) or `safeColor()`
(colours); numbers through `n()`. `kind` and `id` never reach output (a kind
only selects one of our outlines). Path data is ours and still whitelisted. No
`style`, `<foreignObject>`, `<script>`, event attribute or `href` is ever
written; elements are svg, g, path, rect, text, tspan, title, desc. The canvas
sets `innerHTML` only with svg.ts output. Importers build items from empty:
only known kinds, checked colours, bounded numbers, plain text, fresh ids.

## Store: events and the undo contract (store.ts)

- Events are a contract: `'doc'` = THIS person changed the drawing
  (`lastChange: { pageId, ids, order, full }` says what); `'view'` = this tab
  moved (page, selection), never a drawing change; `'dirty'` = unsaved mark.
  `revision` advances on every change; save compares it.
- `change(fn, key?)` edits items on the current page; `changeDoc(fn)` edits
  title, `router` and the page list (never items). Both refuse when
  `readOnly`, return false when nothing changed.
- **Undo stores changes, not documents**: per changed item, JSON before and
  after, plus page order only when it changed. Cost is one `JSON.stringify`
  pass per commit, never per pointer move. Caps: 300 steps, 16 MB. Same `key`
  within 700 ms on the same page with no order change coalesces (arrow
  nudges: mutant C).
- The **shadow** (id → JSON per page as of the last commit) exists before any
  edit, never built at commit time: gestures edit the model in place and call
  `change(() => {})` at the end, so a lazily built "before" compared the drag
  with itself and recorded nothing.
- `orderBefore` is read from the shadow, not the page, so an in-place add is
  recorded with its order and redo can restore it.
- Undo never moves identity or mode: steps touch only `title`, `router`, the
  page list and items. A removed page is stashed whole in its `DocStep`.
- `replaceDoc` drops the history (it belongs to the old drawing).
- **Undo with two people** (`travel`, `travelDoc`): a step takes away only what
  is still as it left it (an item, a page, a comment somebody else has worked
  on since stays: `lastChange.kept`, and main.ts says so), never returns what
  somebody else deleted (`gone`), and moves back only what it moved
  (`orderFor`). A label is taken back letter by letter (`rebaseText`).

## Canvas (canvas.ts)

- **Only what is on screen is in the DOM.** One positioned `<svg>` per item in
  a "world" element whose single CSS transform is the camera. `cull()` mounts
  what `grid.query(viewBox grown by 25% of its larger side)` returns (plus the
  item being edited) and unmounts the rest. Section E: 7,000 items, only the
  visible set mounted (mutant: query `grow(v, 1e9)`).
- **Nothing asks the DOM where anything is.** Hit testing, marquee, snapping
  and handles read the model through `Grid` in page coordinates (that is why
  draw does not use Moveable/Selecto). One conversion each way: `toPage`,
  `toScreen`. Unfilled shapes (frames, outlines) hit on edge and label only.
- Two indexes: `grid` (item bounds: edges grown for stroke and label, frames
  for their title) and `reaches` (the area each rule-set-2 route searched). A
  moved shape wakes every line whose recorded reach it leaves or enters; the
  document is never changed by that (mutant P: skip the wake).
- **A gesture draws; only its end commits.** During a drag the model is edited
  in place and nodes redrawn; release calls one `store.change`; Escape
  (`cancelDrag`) restores originals. Turning, waypoint drags and pinches obey
  the same rule (section J). A pinch moves only the camera.
- **A label being typed is in the model letter by letter** (`takeLabel` →
  `store.typing`, a 'doc' with `lastChange.typing` and no step); closing the
  editor is the one `change`. The sync engine finds what was typed since it last
  looked as ONE run, so typing in a second place flushes first (`beforeinput`).
  A remote change moves the caret by letter id (`textmerge.ts placeEdit`). A
  composition is neither sent nor touched until it ends, nor is typing inside
  a `<…>` or `&…;` until it moves on (`held`): the engine takes that as ONE
  letter, and each key would replace it whole. Its shape or page
  deleted, the same text box goes on over a new free text (`keepWords`).
- **A remote change to the page's own settings is `lastChange.look`**, never
  `full`: paper only. `full` for a remote change on the page shown redraws the
  items (`remount`) and ends nothing; only `rebuild` (another page) ends gestures.
- **A Format panel text field holds the repaint while it has unconfirmed
  typing** (`format.ts textField`): use it for any new text field there. The
  browser fires `change` on a field that is removed, so never commit from that
  event directly.
- `queueCull` runs in `requestAnimationFrame`: in a hidden tab culling never
  runs. Check `document.visibilityState` before calling it broken.
- Input is Pointer Events on the root, with `setPointerCapture` in a try
  (synthetic events have no pointer to capture).

## Phone width

At ≤700 px `styles.css` switches `d-wide`/`d-narrow` in a block that must stay
LAST in the file. Nothing scrolls sideways; what does not fit goes into a menu
(page tabs become a menu). Targets are 44 px. Dropdowns draw their own
control (WebKit draws a native one 23 px tall). Section N, Chromium + WebKit.

## i18n

- The interface follows the reader, never the file. English sentence is the
  key; `t()` only at render time (never in a module-level const); a table's
  English is marked with `msg()` and translated where shown.
- `LOCALES` in `scripts/build-draw-i18n.mjs` is the list of record (ja,
  zh-Hans, zh-Hant, es, fr, de, it, pt). Adding a locale = a catalog file +
  `LOCALES` + an entry in `CHOICES` in `src/i18n.ts`; `test-draw-i18n.ts`
  checks all three agree and reads `LOCALES` from the generator.
- A new string: add `"<English>": "<translation>"` to EVERY
  `src/i18n/<locale>.ts`, then `node scripts/build-draw-i18n.mjs` to regenerate
  `src/i18n/packed.ts` (never hand-edit it; `--check` fails when stale).
  Order inside a catalog is not checked; main's catalogs are alphabetical, and
  parallel branches add their block at the TOP of the map (right after
  `export const xx: Catalog = {`), so a merge keeps both blocks.
- `bento.i18n.setLocale('x-pseudo')` wraps every translated string in ⟦ ⟧;
  sections K and M fail on any chrome string that missed `t()`.

## Rigs

Node rigs (pure, no build): `test-draw-model.ts`, `-router.ts` (2,000-case
seeded fuzz, golden routes, the 21-kind hash), `-spatial.ts` (vs a full scan),
`-svg.ts` (hostile input, strict output checker), `-store.ts`, `-drawio.ts`,
`-preview.ts`, `-i18n.ts`. All are steps in
`.github/actions/validate-draw/action.yml` (after install, `tsc -b`,
`build:single` and the splice gate on `Bento_Draw.bento.html`).

Browser rigs drive the built file (`.github/checks/ci-draw.yml`):
`test-draw-boot-browser.mjs` (fast tier by an explicit `test-tiers.mjs` entry: offline
boot, save, reopen, splice gate) and `test-draw-editor-browser.mjs` (sections
A–P, ~25 s, Chromium; a second step runs `BENTO_BROWSER=webkit`, which runs
only J, N, O, P and is full tier as "a second browser engine").
`DRAW_SECTIONS=JL` runs only those sections by hand; both say what they did
not run. Each section opens the file in its own context with http(s) and
WebSockets blocked and counted. Geometry is measured with
`getBoundingClientRect` or read from the model, never from a style.

**Adding an editor-rig section:**
1. Next letter; add a `WHAT THIS PROVES` paragraph to the header and an
   `if (section('X. name'))` block. On main `section()` matches
   `DRAW_SECTIONS` on the first character only, and WebKit runs ids in the
   literal `'JNOP'`; add yours there (and to the header line and the ci-draw
   step name) if it must hold in WebKit.
2. Add mutants to the header's "Mutations" list: a concrete edit to the
   source, each run and judged by exit code, each turning only your section
   red. Kernel mutants run in a scratch copy of the tree, never in place.
3. **Red on base**: run the new section against a build of the base commit
   (without your feature) and see it fail; a section that is green on base
   proves nothing.
4. A new rig file: a step in `validate-draw/action.yml` (node) or a job in
   `ci-draw.yml` (browser), appended at the end, and a tier in
   `scripts/lib/test-tiers.mjs` if not fast (`test-ci-registered.ts` holds
   every rig to a step and a tier). Never weaken a test to go green: re-tier.

## Commands

```sh
export PATH=/opt/node24/bin:$PATH        # Node 24 (.nvmrc v24.18.0); rigs run .ts directly
cd draw && npm ci && npm run dev         # dev server
npm run build:single --prefix draw       # draw/dist-single/Bento_Draw.bento.html (local, unsigned)
node scripts/test-draw-router.ts         # any node rig, from the repo root
PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node scripts/test-draw-editor-browser.mjs
node scripts/build-draw-i18n.mjs         # after any catalog or t()/msg() change
node scripts/check.mjs --affected        # the per-change check (--dry-run shows the plan)
```

CI installs `playwright@1.61.1` outside the app packages and sets
`PLAYWRIGHT_MODULE`; `check.mjs` uses `PLAYWRIGHT_MODULE` if set, else installs
the pinned build into its cache. Never commit `dist-single/`.

## Merging another draw branch

The 2026-12-21 branches (#1139, #1147 and the `claude/draw-*` PRs) are
combined in #1382, `claude/draw-integration`. Two are unfinished and not in
it: `claude/draw-rich-labels` and `claude/draw-connector-binding`.

Merge magnets (expect conflicts; resolve, do not pick a side):
- `src/i18n/packed.ts` is generated: take either side, then re-run
  `node scripts/build-draw-i18n.mjs`. Never hand-merge it.
- Catalogs (`src/i18n/*.ts`) and other lists (validate-draw steps,
  `test-tiers.mjs` entries) are unioned: keep every branch's block.
- The editor rig's section list. Taken: Q (format panel),
  R (guides), S (quick-connect), T (commands), U (arrange), V (image export),
  W (mermaid), X/Xb (sync/collab), Y (ink), Z (images), AA (present),
  AB (Excalidraw), AC (find/minimap), AD (templates), AE to AN, AQ (the whole
  build), AR to AV (two people at once); AO and AP belong to the two
  unfinished branches. A two-letter id is picked after a comma: `DRAW_SECTIONS=,AQ`. The header's mutant list and
  the WebKit `'JNOP'` set are unioned too.
