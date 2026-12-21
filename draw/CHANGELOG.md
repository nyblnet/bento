# Changelog

All notable changes to **bento/draw**. The app version is baked into every
shell as `APP_VERSION` (from `draw/package.json`) and checked against the
signed release manifest; a shipped file updates itself through that channel.

This file is per-app on purpose. The notes ride inside the **signed** update
manifest and are what someone reads while deciding whether to rewrite their
file, so an app must never describe another app's changes. The repository
root `CHANGELOG.md` is **bento/slides'**; nothing about bento/draw belongs
there.

The format (`bento/draw`, version `1`) is additive: unknown fields are
preserved through load and save. Versions follow `0.MINOR.PATCH` while
pre-1.0.

**draw has not been released.** No version below has been published on
bento.page; the README's status is the authority. The first published version
will say so here.

## [0.1.0] - unreleased

The first slice: one person, one file, diagrams and a whiteboard.

- **One file is the drawing, the viewer and the editor.** Open it in a
  browser, draw, and save. Where the browser can write back to the file the
  save happens in place; elsewhere it downloads a copy.
- **Pages are unbounded canvases.** A drawing is a list of pages, and a page
  has no size and no edge. Scroll to pan, pinch or hold Ctrl to zoom, and fit
  the whole page with one key. Pages can be added, renamed and deleted.
- **Shapes, sticky notes, frames and free text.** A basic set and a flowchart
  set of shapes, sticky notes in several colours, frames that hold whatever
  sits inside them, and free text. Labels are plain text with a size, weight,
  alignment and colour per item.
- **Connectors stay glued, and their path is derived.** A connector attaches
  to the shapes at its ends and follows them when they move. The file stores
  the two ends, a style (straight, elbow or curve) and optional waypoints;
  the routing rules draw the line, the same on every machine, and the drawing
  records which rule set draws it.
- **Large drawings stay light.** Only what is on screen is in the page, and
  hit testing, the marquee and snapping read the model through a spatial
  index, so a drawing of thousands of shapes costs what the visible part
  costs.
- **Undo records changes, not copies.** A drag is one undo step, and a step
  keeps only the items that changed, so undo depth does not shrink as a
  drawing grows.
- **A file that cannot be read is refused, never replaced.** Only a truly
  empty file opens as a new drawing. Small damage is repaired the same way on
  every machine and reported; a file from a newer version opens read-only.
- **Password protection.** A drawing can be encrypted inside its file with a
  password. The password never leaves the device, and there is no way to
  recover a forgotten one.
- **Unsaved work is kept by the browser.** Changes since the last save are
  offered back after a crash or a closed tab. A protected drawing is never
  kept this way.
- **SVG export and a text outline.** Export the page or the selection as a
  standalone SVG, drawn by the same code that draws the canvas. The outline
  lists each shape and what it connects to, as a text alternative to the
  canvas.
- **Paste a list, get notes.** Pasted plain text becomes sticky notes, one
  per line. Copied items paste between drawings.
- **Scripting.** `window.bento` exposes the document, save, JSON in and out,
  `add`, `connect`, `describe` and `exportSvg`.
- **Turn shapes.** Drag the handle above a shape, with Shift for steps of
  15°, or press `.` and `,` (15°) and `>` and `<` (1°). A turned shape can
  still be resized.
- **Shape a connector.** Drag the small dots on a selected connector to add
  waypoints, drag a waypoint to move it, and double-click it to remove it. By
  keyboard: `E` goes to the next connector, `Shift+W` adds a waypoint, `W`
  picks one, the arrow keys move it and Delete removes it.
- **Pinch to zoom** on a touch screen. Two fingers also pan. Handles are
  easier to catch with a finger.
- **Import from draw.io.** Opens `.drawio` and `.xml` files, and SVG and PNG
  exports that carry a copy of the diagram. Its pages are added to the drawing
  in one undo step: shapes, connectors still attached, labels, colours and
  corners. A list says what could not be brought in, such as pictures, links
  and shapes this app does not have. Nothing in the file is run or fetched.
- **A picture in file managers.** A saved file carries a still of its first
  page, which thumbnails and preview panes can show. It is at most about
  64 KB: a large drawing is shown without its words, or as its title. A
  password-protected drawing never has one, and protecting a drawing removes
  the one it had.
- **Eight more languages.** The interface also reads in Japanese, Simplified
  and Traditional Chinese, Spanish, French, German, Italian and Portuguese.
  Pick one in About. The choice belongs to the reader and is never written
  into the file.
- **Made for a phone.** A drawing opens at a size its words can be read at,
  from its top left corner, and "Fit the page" still shows all of it. The bar
  is one row, with the other tools in a menu; pages are a menu, and the
  selection's styling waits behind one button. Everything can be pressed with
  a finger, and nothing scrolls sideways.
- **Thirty more shapes,** for flowcharts, UML, and network and cloud
  diagrams, all drawn for this app. The Shapes menu has four groups and a
  field that finds a shape by its name, its English name or its group.
  Connectors meet their true outlines. By keyboard, choose one and press
  Enter to place it in the middle of the view. Where draw.io has a clear
  match, importing it brings in the shape itself.
- **A right-click menu, a command palette and a shortcuts sheet.** Right-click
  (or hold a finger on) a shape, a connector or empty paper for what it can
  do there: edit, copy, paste, duplicate, order, lock and delete a shape; set
  a connector's route and tips; on the paper, paste, select all, add a shape
  where you clicked and fit the page. Shift+F10 or the menu key opens it for
  the selection, and it is walked with the arrow keys. ⌘K (or /) finds any
  command by name and runs it, and ? lists every shortcut, by group, with a
  field that finds one by its name or its keys. All three, and the keys, read
  one list of commands, so a key the sheet shows is the key that works.
  A right-drag still pans.
- **Lock.** Lock a shape or a connector (⇧⌘L, or the menu) and it cannot be
  moved, resized, turned, edited or deleted until it is unlocked; it can
  still be selected, and a small lock says so.
- **Arrange and group.** Select a few things and right-click for Arrange:
  align their left sides, centres, right sides, tops, middles or bottoms
  (Alt+Shift+A, H, D, W, V, S), distribute them with equal gaps
  (Alt+Shift+X, Y), arrange them in a grid (Alt+Shift+T), or give them the
  same width, height or
  size. A single shape lines up inside its frame. Each is one undo step;
  connectors follow, frames bring what they hold, and locked shapes stay put.
  ⌘G groups and ⇧⌘G ungroups: a click on a member selects the whole group,
  and Ctrl-click or a double-click picks one member. Older versions open a
  grouped drawing and keep its groups.
- **Change shape.** Turn a shape into another kind in place, a rectangle
  into a diamond for "Approved?": right-click it and choose Change shape, then
  a kind from its group (each shown with its outline), or "Find a shape…" to
  search by name; the palette's "Change shape…" opens the same picker. It
  applies to every selected shape at once in one undo step, and keeps the
  text, the colours you chose, the size, the turn and the connectors, which
  now meet the new outline. Frames are never changed, locked shapes are left
  as they are, and so is a shape without words asked to become Text (a note
  says how many); a read-only drawing does not offer it.
- **Tool keys** follow Excalidraw where the letter was free: A also takes the
  connector, beside C and L. 1 and 2 still fit the page and the selection.
- **Keys work from the first press.** The canvas has the focus as soon as
  the drawing opens, and a key pressed with nothing focused, or after a click
  on a toolbar button, still reaches the canvas, so R, Enter or Ctrl+D are
  never silently lost. Adding or choosing a page from a menu or the palette
  leaves the focus on the canvas.
- **The More menu in sections** (File, Insert, Import, Export, Arrange, View,
  Help) and never taller than the window: it scrolls, so its last rows can
  always be reached. Keys are written one way everywhere, at the end of a
  menu row: Ctrl off a Mac, ⌘ only on a Mac, and none on a touch-only device.
- **Smarter connectors.** In a new drawing, elbow connectors go around the
  shapes in their way, and every connector meets a turned shape where it is
  drawn. Your own corners stay where you put them. Existing drawings keep
  their lines until you choose "Re-route the connectors", which is one undo
  step. Older versions open a drawing with the new rules read-only, and may
  draw its connectors differently.
- **A drawing from a newer version cannot replace the open one.** Replace from
  JSON now refuses it, with a reason. Opened as a file, it can be viewed.
- **Not in this version.** No live collaboration, and no importer but
  draw.io's.
