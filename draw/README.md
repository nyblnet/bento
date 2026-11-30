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

**Drawing together is wired up.** A drawing uses the suite's shared sync
engine, and the file is the capability: you share a drawing by handing
someone a copy of it.

- Two tabs of one file on the same machine stay in step with no server and
  no network.
- **Start live session** (the Live button in the bar) connects this drawing to
  the relay, end-to-end encrypted: the relay passes sealed changes it cannot
  read. A drawing nobody has started a session on never opens a connection,
  and its saved file does not either.
- **Save an invite copy** makes a file that joins the drawing and can draw,
  under its own device key. **Save a view-only copy** makes one that follows
  the drawing live and cannot change it: it holds no signing key. Only the
  copy that started the session can make invites.
- **Save a reading copy** is the drawing as it is now, locked, with no room.
  **Duplicate as a new drawing** is the same drawing under a new identity.
- Each person's selection is outlined on everyone else's canvas in their
  colour, with their name. The name is yours, kept by your browser, never
  written into the drawing.

What that does not do yet:

- **No live cursors.** Presence carries the page a person is on and what they
  have selected, not where their pointer is.
- **Undo beside other people is last-writer-wins on what it restores.** Undo
  puts back the items your step touched and nothing else, so it never reverts
  a colleague's change to another shape. On the same shape it restores the
  whole item as it was before your step, which overwrites what somebody else
  changed on that item since.
- **Two people moving one shape at the same moment** are settled per
  property: both screens agree, but `x` may come from one person and `y` from
  the other.

What this slice does not have at all, stated plainly:

- **No importers.** It opens `bento/draw` files and nothing else. "Replace
  from JSON" takes a `bento/draw` document.
- **No translated catalogs.** Every UI string goes through `t()`, and the
  interface reads in English only.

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
- Keys this build does not know are kept through load and save. A kind it
  does not know is drawn as a rectangle and saved back unchanged.

A small drawing, cut down from the welcome drawing (`src/starter.ts`):

```json
{
  "format": "bento/draw",
  "version": 1,
  "docId": "3f0c6a1e-5d0b-4c7e-9a52-8b1d2e4f6a70",
  "title": "Order flow",
  "router": 1,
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
| `src/router.ts` | Router 1: the rules that turn a stored connector into a drawn path. Pure, deterministic, total. |
| `src/spatial.ts` | A uniform-grid spatial index: which items are near this box, without scanning every item. |
| `src/svg.ts` | Items to SVG markup. The one renderer, for the canvas and the SVG export, and where escaping is enforced. |
| `src/store.ts` | The open drawing: its events, the selection, and undo that stores changes instead of whole documents. |
| `src/canvas.ts` | The unbounded canvas seen through a camera, and every gesture on it. Only what is on screen is in the DOM. |
| `src/main.ts` | Boot order, the password gate, the chrome around the canvas, save, and `window.bento`. |
| `src/autosave.ts` | The copy the browser keeps between saves, and the gate a restored copy passes through. |
| `src/starter.ts` | The welcome drawing a fresh file opens with. |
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
node scripts/test-draw-sync.ts      # merging: two and three replicas, copies, undo beside a colleague
```

The browser rigs drive the built file with Playwright, so build first
(`npm run build:single`) and point `PLAYWRIGHT_MODULE` at a Playwright
install:

```sh
node scripts/test-draw-boot-browser.mjs     # the quick headless load and save round trip
node scripts/test-draw-editor-browser.mjs   # gestures, password, 5,000 shapes, refusals
node scripts/test-draw-live-browser.mjs     # drawing together: dormant by default, two tabs, undo, the copies
```

All of them are registered in `.github/actions/validate-draw/action.yml` and
`.github/checks/ci-draw.yml`. `node scripts/check.mjs --affected` runs the
ones a change reaches.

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
| `read()` | The document with no sharing keys in it: what a tool should be handed. |
| `session` | The live session, or `null` where the file has none (a reading copy, a file from a newer version). |
| `peers()` | Who else has this drawing open: `{ actor, name, color, at, sel }` each, `at` being a page id and `sel` item ids. |
| `live()` | `'off'`, `'connecting'`, `'open'` or `'closed'`: the relay connection. Same-machine tabs sync while it is `'off'`. |
| `loadDoc(json)` | Replace the drawing from `bento/draw` JSON text. The file keeps its identity and mode. Throws if the text is not a readable drawing. |
| `describe()` | The drawing as text: each shape and what it connects to. |
| `exportSvg(selectionOnly = false)` | The current page, or the selection, as a standalone SVG document (a string). |
| `add(kind, x, y, text?, extra?)` | Add a shape centred on a page point. Returns its id. |
| `connect(from, to, extra?)` | Connect two shapes, each given as an id or `{ el, side }`. Returns the connector's id. |
| `select(ids)` | Select the items with these ids. |
| `fit()` | Zoom to show the whole page. |
| `stats()` | `{ items, mounted, zoom }` for the current page: how many items it has and how many are in the DOM. |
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
shape in `src/model.ts`, and the routing rules in `src/router.ts`. Once a
rule set is released it is never changed, only added to.
