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
- **Not in this version.** No importers from other formats, and the
  interface is in English only.
- **Draw together.** Two tabs of one file on the same machine stay in step
  with no server. "Start live session" connects a drawing to the relay,
  end-to-end encrypted, and a drawing nobody started a session on never opens
  a connection.
- **Copies are how a drawing is shared.** An invite copy joins the drawing
  and can draw; a view-only copy follows it live and cannot change it; a
  reading copy is the drawing as it is now, locked, with no room; and
  "Duplicate as a new drawing" is the same drawing under a new identity.
  "Copy document JSON" hands out the drawing without its sharing keys.
- **See what others hold.** Each person's selection is outlined on everyone
  else's canvas in their colour, with their name. The name is kept by the
  browser and never written into the drawing. There are no live cursors yet.
- **Undo leaves other people's work alone.** Undo puts back only the items
  your own step touched. On a shape somebody else has changed since, it is
  last writer wins on what it restores.
