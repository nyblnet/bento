# bento/draw

Diagrams and a whiteboard where **one HTML file is the whole drawing**: the
shapes, the viewer, and the editor. Same bargain as the rest of bento: no
account, no server, no sidecar folder.

A drawing is a list of pages, and each page is an unbounded canvas: there is
no page size and no edge. On a page you place shapes (basic and flowchart
sets), sticky notes, frames and free text, and you join them with connectors.
A connector is glued to the shapes at its ends, and its drawn path is
**derived, not stored**: the file keeps the two ends, a routing style and
optional waypoints, and the router works out the line. Move a shape and its
connectors follow, on every machine the same way.

## Status: in development. Not released.

**This directory is a construction site, not a product.** `bento/draw` is an
unreleased first slice. It has no release, no version on
[bento.page](https://bento.page), and no entry in the release registry
(`scripts/apps.mjs`). A file you build from this source is an unsigned local
build: its shell looks for updates at `bento.page/releases/draw/`, where
nothing is published.

What this slice does not have yet, stated plainly:

- **Live collaboration is new and has not met real use.** Share starts a
  session through the relay, and a copy of the file brings somebody in.
  Pointers and the view ride in the kernel's presence selection (see
  `src/presence.ts`) until the kernel has a field for them.
- **Four importers, draw.io's, Mermaid's, Excalidraw's and Visio's, and one
  exporter, to draw.io.** "Export for draw.io" writes every page into a `.drawio` file
  (`src/io/drawio-out.ts`), which the importer reads back as the same drawing;
  draw.io routes the connectors by its own rules, and its labels do not wrap.
  On import, labels become plain text; pictures, links, data fields,
  gradients and hidden layers are left out; a shape this app does not have
  becomes a rectangle. From Excalidraw, freehand lines, embedded pages and
  groups are left out too, and its hand-drawn look is drawn clean. The app
  lists all of it after an import. "Replace from JSON" takes a `bento/draw`
  document. The draw.io and Excalidraw readers have only been tried on files
  written by hand in their formats, never yet on one saved by draw.io or
  Excalidraw themselves. The Mermaid reader takes flowcharts only
  (`flowchart` and `graph`); styles, classes, clicks and link styles are left
  out and listed.
- **Visio.** A `.vsdx`
  (`src/io/vsdx.ts`, through a small ZIP reader in `src/io/zip.ts`) brings in
  shapes by their stencil names, words, plain colours and glued connectors;
  themes, pictures, data, layers and fields are listed as left out, and the
  reader has only been tried on files written by hand in Visio's format.
- **Older drawings keep their older lines.** Under rule set 1, connectors run
  through shapes and meet a turned shape at its upright outline. "Re-route
  the connectors" moves a drawing to rule set 2. Frames cannot be turned.

The document format may still change in ways that do not migrate. It is
developed in the open because the apps share one tree and one kernel, not
because it is ready. If you want the shipped product, that is `slides/`.

## Run it

```sh
cd draw
npm install
npm run dev            # the dev server
npm run build:single   # a local build; not a release
```

`build:single` writes `draw/dist-single/Bento_Draw.bento.html`. Open that file
in a browser: it starts with the welcome drawing. Chrome and Edge on a
computer can save back into the file in place; other browsers download a copy
on each save.

## The model in brief

`src/model.ts` is the format, and its header gives the five rules the shape
follows. In short:

- Everything on a page is one array, `page.shapes`, and array order is
  z-order. Shapes, sticky notes, frames, free text and connectors all live in
  it. A connector is the item whose `kind` is `'edge'`.
- Properties are flat (`x`, `y`, `w`, `h`, `fill`, ...). An item stores only
  what differs from its kind's default.
- A label (`text`) is plain text. It is never HTML and is never parsed as
  HTML.
- A connector stores `from`, `to`, an optional `route` (`'straight'`,
  `'elbow'` or `'curve'`; absent means elbow) and optional waypoints (`pts`).
  An end with `el` is glued to that shape; `side` pins it to the middle of a
  side; `x` and `y` are where the end falls back to if the shape is gone. The
  drawing records which routing rules draw it (`router`).
- Nothing about the viewer is in the file: pan, zoom, the open page and the
  grid toggle belong to the reader.
- A frame's members are computed from positions, never stored.
- A mind-map topic is a shape with `mind: true`; its branches are the
  connectors between two topics, parent to child. Which topic is the root, the
  tree and its direction are read from those, never stored. An older build
  keeps the key and draws the topic as the shape it is.
- Review comments are a doc-level map, `comments`, one entry per message
  keyed by id (`src/comments.ts`). A thread has a page, a point and,
  optionally, the item it is about; a reply names its thread in `parent`.
  Comments are never drawn into the drawing, an export or the still.
- A drawing may keep a shape library (`library`: id → name, items, created),
  its items stored as page items starting at (0, 0) and cleaned on load as a
  page's are (`src/libformat.ts`). The reader's own library stays in the
  browser and never enters the file.
- An item may carry dot votes, `votes`: one whole count per voter id (a
  random id each browser keeps), so votes cast at the same time never
  overwrite each other. A vote's settings and the timer are not in the file.
- Keys this build does not know are kept through load and save. A kind it
  does not know is drawn as a rectangle and saved back unchanged.
- New kinds are added to `src/kinds.ts` without a new document version. An
  older build shows one as a rectangle, with its connectors meeting that
  rectangle, and keeps it. A kind with sides of its own is made from one list
  of steps that gives both its path and its `hull`, the polygon connectors
  meet. **Never give a hull to a kind that has shipped:** it would move the
  connectors of drawings that exist (`test-draw-router.ts` holds the first 21).
- An exported PNG or SVG has no outside references. It carries the items it
  shows only when the person ticks "Include the editable drawing" in the
  export dialog, or a script passes `embed: true` to `bento.exportPng()`: a PNG in an iTXt chunk named `bento/draw`, an SVG in a
  `<metadata>` element (`src/io/embed.ts`). Opening, dropping or pasting it
  adds them back, read as carefully as any file.
- A freehand stroke is a shape of kind `'ink'` whose points are one flat
  list of whole numbers, `ink: [x, y, pressure, ...]`, fitted to its box when
  drawn, so moving or resizing the box moves or scales the stroke.
  `brush: 'highlighter'` draws it wide and see-through; `stroke` and `sw` are
  its colour and width. Its outline (`src/ink.ts`) is computed with
  arithmetic and square roots only, so every engine draws the same bytes.
  Connectors are not routed around ink.
- A picture is an item of kind `image` whose `src` names an entry of the
  drawing's `assets` map. The key is `sha256-` and the hash of the picture's
  bytes, and the value its `data:` URL (PNG, JPEG, WebP or GIF), so the same
  picture is kept once. `src` is never an address. See "Pictures" below.

A small drawing, cut down from the welcome drawing (`src/starter.ts`):

```json
{
  "format": "bento/draw",
  "version": 1,
  "docId": "3f0c6a1e-5d0b-4c7e-9a52-8b1d2e4f6a70",
  "title": "Order flow",
  "router": 2,
  "pages": [
    {
      "id": "p-1",
      "name": "Page 1",
      "shapes": [
        { "id": "stock", "kind": "decision", "x": 96, "y": 312, "w": 152, "h": 104, "text": "In stock?" },
        { "id": "pay", "kind": "process", "x": 344, "y": 328, "w": 152, "h": 72, "text": "Charge card" },
        { "id": "n2", "kind": "sticky", "x": 1048, "y": 72, "w": 176, "h": 176, "fill": "#B5D8FF", "text": "Move the shape: the line follows." },
        {
          "id": "e3", "kind": "edge", "text": "yes",
          "from": { "el": "stock", "side": "right", "x": 248, "y": 364 },
          "to": { "el": "pay", "side": "left", "x": 344, "y": 364 }
        }
      ]
    }
  ]
}
```

**The load contract.** Only a file whose document block is truly empty becomes
a new drawing. Anything else that fails to read is refused, with nothing
changed, because replacing it with a fresh drawing would be a loss the first
save makes permanent. A file made by a newer build (a higher `version` or
`router`) opens read-only.

## Source map

| File | What it holds |
| --- | --- |
| `src/model.ts` | The format: the types, `parseDoc` and the load contract, and the pure actions over a page (move, remove, duplicate, restack, pages, `describe`). |
| `src/kinds.ts` | The built-in kinds: each shape's outline as a pure function of its box, and the defaults an item leaves unsaid. |
| `src/router.ts` | Router 1, and the choice between rule sets: the rules that turn a stored connector into a drawn path. Pure, deterministic, total. |
| `src/router2.ts` | Router 2: turned shapes, and ways around what is in the way. |
| `src/scene.ts` | Routes a page once, outside the canvas (the still, a paste). |
| `src/spatial.ts` | A uniform-grid spatial index: which items are near this box, without scanning every item. |
| `src/images.ts` | Pictures: what may be kept and drawn, the content key, pruning, and their geometry. Pure. |
| `src/imagein.ts` | Pictures coming in (paste, drop, the menu): reading, making smaller, SVG made into PNG, one undo step. |
| `src/svg.ts` | Items to SVG markup. The one renderer, for the canvas and the SVG export, and where escaping is enforced. |
| `src/store.ts` | The open drawing: its events, the selection, and undo that stores changes instead of whole documents. Somebody else's change arrives through `markRemote`/`settleRemote` and the `'remote'` event, and never becomes an undo step. |
| `src/docclass.ts` | How each top-level field is copied and synced: content, identity, mode or capability. |
| `src/sync/` | The suite's sync engine and session, bound to the drawing (`pages` / `shapes` / `text`, frozen), and what the session asks of a drawing. |
| `src/live.ts` | The session wired to the open drawing, dormant until the drawing is shared, and its state in one word. |
| `src/quick.ts` | Quick-connect: where a shape's arrow (or Ctrl+arrow) puts a connected copy, and where Alt+arrow walks. Pure. |
| `src/share.ts` | The copies sharing hands to other people (invite, view-only), projected through the kernel's field table. |
| `src/collab.ts` | The Share button, the faces of who is here, and the Share dialog. |
| `src/presence.ts` | Other people's pointers and selections on the canvas, and following one of them. |
| `src/tabs.ts` | Which "people" are this same browser in another tab: their actor ids, kept in this browser's own storage. |
| `src/comments.ts` | Review comments: the format, its bounds and order, and the pure actions over it. |
| `src/commentsui.ts` | The comment pins over the canvas, a thread's popover, the Comments panel and the Comment tool. |
| `src/drop.ts` | Drag out to create: what the kind picker offers when an arrow is let go on empty paper, and where the chosen shape and its connector go. Pure. |
| `src/droppicker.ts` | That picker: chrome built from constants, keyboard and touch, and the viewer's recent kinds (in the browser, never the file). |
| `src/canvas.ts` | The unbounded canvas seen through a camera, and every gesture on it. Only what is on screen is in the DOM. |
| `src/ink.ts` | Freehand ink with no DOM: the stored point list, its simplification, the outline, and hit, eraser and lasso tests. |
| `src/inktools.ts` | The pen, highlighter, eraser and lasso gestures the canvas hands over to. |
| `src/inkbar.ts` | The drawing tools' bar: tool, colour and size. |
| `src/main.ts` | Boot order, the password gate, the chrome around the canvas, save, and `window.bento`. |
| `src/presentplan.ts` | What a drawing presented as a talk is: its steps in reading order, the camera for each, and the move between them. Pure. |
| `src/present.ts` | Presenting: the layer over the canvas that takes every input, the controls, the veil, the laser. |
| `src/autosave.ts` | The copy the browser keeps between saves, and the gate a restored copy passes through. |
| `src/io/drawio.ts`, `src/io/drawio-out.ts` | Reading a draw.io file, and writing one: the importer's rules are in docs/DECISIONS.md. |
| `src/starter.ts` | The welcome drawing a fresh file opens with: a short tour, in the reader's language. |
| `src/layout.ts` | A layered layout for directed graphs (cycles broken, layers, crossings reduced, positions), and a tidy tree for mind maps: boxes in, corners out. Pure, deterministic, integer. |
| `src/tidy.ts` | "Auto-layout": which shapes move (connected groups not already in order), where they go (long chains snake into lines), and what happens to their connectors, as a plan applied in one edit. |
| `src/io/mermaid.ts` | Reads a Mermaid flowchart into laid-out items and a list of what was lost. |
| `src/autolayout.ts` | The chrome for the Mermaid import and Auto-layout: the dialogs, the paste, `Shift+L`, bringing the result into view, and Auto-layout as a command a registry can list. |
| `src/mindmap.ts` | Mind maps: what a topic and a branch are, adding a child or a sibling, fitting a topic to its label, and laying a map out with `tree`. Pure. |
| `src/mindmap-ui.ts` | The keys (Tab, Enter, Shift+Tab on a topic), the "+" past a selected topic, and the commands behind "New mind map". |
| `src/templates.ts` | The templates: each a small function that builds a drawing, with words through `t()`, fresh ids and fixed coordinates; their thumbnails; and putting one in the drawing as one undo step. |
| `src/gallery.ts` | The templates gallery (the kernel's dialog) and the card an empty page offers it from. |
| `src/i18n.ts` | Facade over the kernel's i18n engine. No catalogs yet. |
| `src/styles.css` | The chrome and canvas styles. |

## Rigs

The node rigs are pure (no browser, no build) and run directly with Node 24:

```sh
node scripts/test-draw-model.ts     # the format and its load contract
node scripts/test-draw-router.ts    # connector routing, with a 2,000-case seeded fuzz
node scripts/test-draw-spatial.ts   # the spatial index against a full scan
node scripts/test-draw-svg.ts       # the SVG writer and its escaping
node scripts/test-draw-store.ts     # the store and change-based undo
node scripts/test-draw-sync.ts      # the sync binding: frozen names, seeded convergence, the remote path
node scripts/test-draw-present.ts   # a drawing presented: the order of its steps and the camera
node scripts/test-draw-comments.ts  # review comments: hostile maps, order, anchors, undo
node scripts/test-draw-drawio-out.ts  # the draw.io export, read back by the importer
node scripts/test-draw-drawio.ts    # reading draw.io files, hostile ones included
node scripts/test-draw-mermaid.ts   # reading Mermaid flowcharts, hostile text included
node scripts/test-draw-layout.ts    # the layout and Auto-layout: golden corners, determinism, no overlaps, what is left be
node scripts/test-draw-mindmap.ts   # the tree layout and mind-map edits: golden corners, determinism, no overlaps
node scripts/test-draw-vsdx.ts      # reading Visio .vsdx files and their ZIP, hostile ones included
node scripts/test-draw-preview.ts   # the still of the first page in a saved file
node scripts/test-draw-templates.ts # the templates and the welcome drawing
node scripts/test-draw-i18n.ts      # every interface string, in every language
node scripts/test-draw-quick.ts     # where a quick-connect copy goes, and that it is one step
node scripts/test-draw-ink.ts       # freehand ink: the stored points, the outline, hostile lists
node scripts/test-draw-images.ts    # pictures: what may be drawn, keys, pruning
node scripts/test-draw-drop.ts      # what the drop picker offers, and where the chosen shape goes
```

The browser rigs drive the built file with Playwright, so build first
(`npm run build:single`) and point `PLAYWRIGHT_MODULE` at a Playwright
install:

```sh
node scripts/test-draw-boot-browser.mjs     # the quick headless load and save round trip
node scripts/test-draw-editor-browser.mjs   # gestures, password, 5,000 shapes, refusals
```

All of them are registered in `.github/actions/validate-draw/action.yml` and
`.github/checks/ci-draw.yml`. `node scripts/check.mjs --affected` runs the
ones a change reaches.

## Pictures

Paste one, drop files on the canvas, or choose Shapes → Image…. Every file is
hostile, so its first bytes, not its name or type, say what it is.

- **What is kept.** PNG, JPEG, WebP and GIF, as `data:` URLs in
  `doc.assets`, keyed by `sha256-` and the hex SHA-256 of the bytes kept. A
  picture longer than 2,048 px is made smaller; one over 1 MB is re-encoded
  when that makes it smaller (a lossless one stays PNG while that is under
  2 MB). A picture that may move (any GIF, an animated PNG or WebP) is
  re-encoded only when it must be, since a canvas keeps its first frame.
  One still over 8 MB is refused. Past 25 MB of pictures in a drawing,
  the person is told the file is getting heavy.
- **SVG is never kept.** It is parsed inert, cleaned by the kernel's
  sanitizer (`kernel/src/svgsafe.ts`, strictest policy), drawn through an
  `<img>` onto a canvas, and kept as that PNG.
- **What is drawn.** `svg.ts` writes one `<image>` whose `href` is a checked
  raster `data:` URL (the export), or on the canvas a `blob:` URL minted from
  one, so a drag does not re-parse megabytes. Anything else, including a
  `src` that is not a key, draws an empty frame. The still in a saved file
  draws every picture as an empty frame: it has a 64 KB budget.
- **What is saved.** A save, and `bento.file()`, leave out every `sha256-`
  asset that no item and no undo or redo step names. A key this build does
  not own is never dropped.
- **Copy and paste** carry the pictures of the copied items. A pasted picture
  is taken only when its bytes hash to its key, and never replaces one kept.

## Connector rules

A drawing names the rules its connectors are drawn by (`router`). A new one
gets 2 (`NEW_ROUTER`). A file that names none gets 1, always, and opening,
editing or saving a file never changes its number. "Re-route the connectors"
in the menu does, as one undo step.

Rule set 2 is **provisional until bento/draw's first release, and frozen from
then on**. It keeps rule set 1's line unless that line runs through a shape,
and then looks for a way around, 10 px outside each shape. It goes around
everything but frames, free text, and a shape it starts or ends inside. Only
elbows go around things. Waypoints stay where they are. Where there is no way
within 600 px, or it meets its limits (40 shapes nearby, 4,000 search steps),
it draws rule set 1's line for that stretch. **The limits are counts and
distances, never time**, so a slow machine draws the same line. The search is
on whole numbers, uses no sine or cosine from the engine, and does not depend
on the order shapes are stored in.

`scripts/lib/draw-golden-routes.json` holds the exact points for
`draw-golden.mjs`. They are checked in node, Chromium and WebKit.

**A drawing from a newer build can be looked at and never edited.** `Store`
asks `frozenBy` (`src/model.ts`) about the drawing a file opens with and every
one that would replace it, so opening locks it, and Replace from JSON,
`bento.loadDoc` and a restore refuse it. Pasting and the draw.io import bring
in items and pages, never a rule number. Builds from before this did not check
Replace from JSON.

## Presenting

Present (F5, Ctrl/⌘+Enter, the bar's button or More) shows the drawing as a
talk. The steps are the frames of each page in reading order, rows from the
top and then left to right, and a page with no frames is one step, shown
whole; an empty page is left out. The order is worked out from where the
frames are, never stored, so every reader of a drawing sees the same talk.
Each step is fitted and centred, with the frame's title on screen and the
rest of the board veiled in its own colour. The camera glides between steps
on one page and cuts across pages or with reduced motion.

Arrows, Space, Page Up and Down, Backspace, Home and End move through it; a
number and Enter jumps; a click goes on; on a phone a swipe goes on or back
and a tap on the left third goes back. F5 (and Ctrl/⌘+Enter, the button and
More) starts at the first step of the page that is open, so a talk can be
picked up on page three; Shift+F5 starts at the frame in view.
L turns on a laser pointer, drawn over the screen and never in the drawing;
F toggles fullscreen. Escape ends it and puts back the page, camera and
selection there were. While presenting, a layer over the canvas takes every
pointer, key, clipboard and drop event, so nothing can edit the drawing.

## Phone width

At 700 px and narrower the chrome changes; wider, it does not. `styles.css`
does it with `d-wide` and `d-narrow`, in a block that has to stay last in the
file. A drawing opens with `Canvas.start()`: as wide as the screen, but never
below 80% (a 14 px label is then 11 px), and shown whole when it fits. That
view is worked out at each opening and never kept. Where the reader moves to
is kept by the browser, as at any width.

It has been checked in Chromium and WebKit at phone sizes, not on a phone.

## Languages

The interface follows the reader, never the file. It is chosen in About and
kept by the browser. Every interface string goes through `t()`, with the
English sentence as its key; a name kept in a table is marked with `msg()`
(`src/msg.ts`) and translated where it is shown. The translations are
machine-drafted and have not been reviewed by native speakers. They are in
`src/i18n/`, and the list of languages is `LOCALES` in
`scripts/build-draw-i18n.mjs`. A new string needs its translation in every
file there, then:

```sh
node scripts/build-draw-i18n.mjs   # repack; names any string a catalog lacks
```

`bento.i18n.setLocale('x-pseudo')` wraps every translated string in ⟦ ⟧, so
one that missed `t()` stands out.

## Scripting: `window.bento`

The page publishes `window.bento` before anything asynchronous happens, so a
script or a test harness can tell at once what state the file is in:

- `{ format, locked: true }`: the drawing is protected and waiting at its
  password.
- `{ format, refused: true }`: the file could not be opened. Nothing was
  changed.
- Otherwise, the open drawing:

| Member | What it does |
| --- | --- |
| `format` | `'bento/draw'`. |
| `doc` | The live document (a getter). |
| `store`, `canvas` | The store and the canvas objects themselves. Internal, and likely to change. |
| `save(picker = false)` | Save the file. `true` asks where to save. |
| `serialize()` | The document as JSON text. |
| `file()` | The whole file as a save would write it now (encrypted, if a password is set). |
| `loadDoc(json)` | Replace the drawing from `bento/draw` JSON text. The file keeps its identity and mode. Throws if the text is not a readable drawing. |
| `importDrawio(blob)` | Add a draw.io file's pages. Resolves to `{ pages, items, lost }`, or `null` if the file was refused. |
| `importMermaid(text)` | Add a Mermaid flowchart to the open page, laid out on empty paper in view, as one undo step. Returns `{ nodes, links, frames, lost }`, or `null` if the text was refused. |
| `autoLayout(dir = 'auto')` | Auto-layout the selection, or with nothing selected the connected groups on the page that are not already in order: `'auto'`, `'TB'`, `'BT'`, `'LR'` or `'RL'` (a direction lays out every group). Returns how many shapes it placed. |
| `autoLayoutCommand` | Auto-layout as a command: `{ id: 'auto-layout', group, en, title(), keys, when(), run() }`. |
| `mindmap.newMap()`, `mindmap.addChild(id)`, `mindmap.addSibling(id)` | A new root topic in view, or a child of (a sibling after) a shape, laid out, selected and open for typing, as one undo step. Returns the new topic's id, or `null`. |
| `describe()` | The drawing as text: each shape and what it connects to. |
| `exportSvg(selectionOnly = false)` | The current page, or the selection, as a standalone SVG document (a string). |
| `add(kind, x, y, text?, extra?)` | Add a shape centred on a page point. Returns its id. |
| `connect(from, to, extra?)` | Connect two shapes, each given as an id or `{ el, side }`. Returns the connector's id. |
| `select(ids)` | Select the items with these ids. |
| `templates.open()` | Open the templates gallery. |
| `templates.insert(id)` | Insert a template (`'flowchart'`, `'swimlane'`, `'org'`, `'retro'`, `'kanban'`, `'journey'`, `'mindmap'`, `'architecture'`, `'erd'`), as the gallery does. Returns `{ pageId, ids }`, or `null` when the drawing is locked. |
| `fit()` | Zoom to show the whole page. |
| `present(at = 0)` | Present from step `at` (0-based), `'here'` for the frame in view, or `'page'` for the open page's first step (what F5 does). Already presenting, go to that step. `false` if there is nothing to present. |
| `presenting()` | The talk under way, `{ step, steps, pageId, frameId, moving, laser }`, or `null`. |
| `presenter` | The presenter itself (`next()`, `prev()`, `go(i)`, `exit()`, `setLaser(on)`). Internal, and likely to change. |
| `stats()` | `{ items, mounted, zoom }` for the current page: how many items it has and how many are in the DOM. |
| `sync` | The live-collaboration session, or `null` for a copy that may send nothing. Internal, and likely to change. |
| `live()` | The live connection in one word: `'off'`, `'connecting'`, `'live'`, `'viewer'` or `'offline'`. |
| `share()` | Open the Share dialog. |
| `updates.version` | The app version baked into this build. |
| `i18n` | The kernel's i18n API. |

```js
const a = bento.add('process', 200, 200, 'Draft')
const b = bento.add('decision', 480, 200, 'Approved?')
bento.connect(a, { el: b, side: 'left' }, { text: 'review' })
bento.fit()
console.log(bento.describe())
```

## Working here

`draw/` is this app's ownership zone. Read `AGENTS.md`, `docs/PLATFORM.md` and
`docs/PARALLEL-WORK.md` first; `kernel/` is a separate, serialized zone. Two
things in this app are part of the format and are treated that way: the JSON
shape in `src/model.ts`, and the routing rules in `src/router.ts` and
`src/router2.ts`. Once a
rule set is released it is never changed, only added to.
