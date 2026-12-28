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

## Unreleased

- **Two people can change the same text at the same moment.** When somebody
  changed one text in two places at once, as Replace all does, and somebody
  else typed between them, words could be there twice or letters end up in the
  wrong place. Now each change is sent by itself.
- **A picture you delete leaves the file at the next save,** also while undo could
  still bring it back; undo does, and the save after that has it again. Saving no
  longer takes a picture away from somebody else who is in the drawing.
- **The recovery copy in this browser is more dependable.** When the browser had
  closed its store, or could not open it, no copy was kept until you reopened the
  drawing. Now one is kept again soon after. If the drawing is too large for a
  copy, or the device is full, you are told once. Setting a password now also
  deletes the copies and older versions kept in this browser.
- **Two people at once, without getting in each other's way.** A number or a
  name you are typing in the Format panel (or a page's name in its tab) waits
  for you: somebody else's edit neither takes it half typed nor cuts it up, and
  Escape shows the value it has now. Somebody renaming or recolouring the page,
  or adding, moving and deleting other pages, no longer ends your pen stroke,
  eraser, lasso, open shape picker or keyboard connection. Two people typing in
  one label see each other's letters as they come, wherever each types, and the
  caret stays put; closing the label is one undo step, and undoing it takes back
  your letters alone. If the shape or the page you are typing in is deleted,
  your words go on as text on the page (a comment as a comment), and you are
  told. Undo and redo leave alone what somebody else has changed since, and do
  not bring back what they deleted.
- **Present a drawing.** Present (F5, Ctrl/⌘+Enter, the bar or More) turns
  the board into a talk without leaving the file: its frames are the steps,
  in reading order (rows from the top, then left to right), page by page; a
  page without frames is one step, shown whole. Each step is fitted and
  centred with its title on screen, the rest of the board veiled, and the
  camera glides from one to the next (it cuts with reduced motion, and across
  pages). Arrows, Space, Page Up and Down, Backspace, Home, End, a number and
  Enter, a click, or a swipe on a phone move through it; F5 starts at the
  open page's first step and Shift+F5 at the frame in view; L is a laser pointer with a fading trail; Escape puts
  the camera, page and selection back as they were. While presenting nothing
  can edit the drawing, and nothing about the talk is saved in the file.
- **Review comments.** Pin a comment to a shape, a connector or any point of
  the page: select it and press Alt+Shift+C, or pick the Comment tool and click.
  A thread takes replies, can be resolved and reopened, and can be deleted;
  the Comments panel lists every thread by page, unresolved or resolved, and
  takes you to one. A pin stays on its shape as it moves, at the same size at
  every zoom, and when the shape is deleted it stays where the shape last
  was. Comments are saved inside the file, work offline, and are never part
  of the drawing: they are not in an SVG export, the still a saved file
  carries, or a talk. The name on a comment is the one you type once, kept by
  this browser. Adding, answering, resolving and deleting are each one undo
  step. A comment from a file is shown as plain text, never as markup or a
  link.
- **Export for draw.io.** More › Export for draw.io writes every page into one
  `.drawio` file that draw.io and diagrams.net open as it is, a tab per page.
  Shapes keep their kind, box, turn, colours, line, text size, weight and
  alignment; connectors stay glued to their shapes, pinned where they were
  pinned, with their waypoints, route style, line ends and label position.
  Labels go out as plain text, never as markup. Shapes draw.io has no match
  for (sticky notes, frames, UML classes, the network pictures) are drawn as
  the nearest shape it has and come back as themselves when the file is
  imported here again, unless they were changed into another shape in draw.io.
  draw.io routes connectors by its own rules, so a line may take a different
  path there. Labels in draw.io do not wrap: a line break in a label is kept.
- **Import from Visio.** More › Import from Visio… opens a `.vsdx` file, as
  saved by Visio 2013 and later, Lucidchart and most diagram tools, and adds
  its pages to the drawing in one undo step, leaving what is open alone.
  Shapes come in where Visio drew them, turned as they were, as the kind
  their stencil names (rectangles, ellipses, the flowchart and UML shapes,
  and more), with their words and their plain colours, lines and text size.
  Connectors stay glued to the shapes they were glued to, at the same
  connection points. A stencil shape built as a group, such as a server,
  comes in as that one shape; other groups are taken apart into their shapes. What could not
  be brought in is listed: pictures, data fields, links, layers, the file's
  theme, text fields such as dates, background pages and macros (which are
  never run). An older `.vsd` file must first be saved as `.vsdx` in Visio.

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
- **Two tabs of one drawing keep in step, and live collaboration merges
  cleanly.** Open the same file twice and what is drawn in one
  tab appears in the other, through the browser alone. Underneath is the
  suite's shared sync engine, bound to the drawing: a move and a recolour of
  one shape both land, two people typing in one label keep both, z-order,
  pages and connectors merge, and a connector to a shape somebody else
  deleted falls back to the point it was drawn to. Somebody else's change is
  never one of your undo steps, and undo takes back only what you did. A
  label you are typing in and a shape you are dragging carry on when somebody
  else renames or recolours the page, and typing into a label somebody else
  is typing into keeps both people's words. Copy document JSON leaves the
  drawing's sharing keys out. A
  drawing never contacts a server unless the person sharing it says so: a
  drawing that has never been shared is saved that way.
- **Share a drawing live, end to end encrypted.** Share, in the bar, starts a
  live session; then a copy of the file is what brings somebody in. An
  invite copy lets them draw with you while you stay the owner; a view-only
  copy follows every change and can change nothing. The relay that passes
  changes on sees only scrambled data, and the whole drawing stays in each
  person's file. Everybody's pointer, with their name, and what they have
  selected are drawn on the canvas for whoever is on the same page; click
  somebody's face to follow their view. The button shows whether the
  drawing is live, connecting or offline, and how many people are here.
  Your own other tab is you: open your saved copy beside the original and
  it is listed as "You (another tab)", not counted on Share as somebody
  else, and draws no selection ring or pointer.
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
- **PNG export, and pictures that open again as shapes.** Export PNG…
  makes a picture of the whole page, or of the selection when "Selection
  (n items)" is picked (it starts on the page each time), at 1×, 2× or 3×,
  on the page's paper or transparent, drawn by the same code as the canvas. Copy as
  PNG and Copy as SVG put the selection, or the page, on the clipboard. The
  same dialog makes an SVG. A picture is only a picture unless you tick
  "Include the editable drawing": then anyone who gets it can open and edit
  the drawing, including text hidden behind shapes. The box is clear every
  time, and no menu export, copy or script does it unasked. A picture with
  the drawing in it opens with "Add from a picture…", dropped on the window
  or pasted: its items come back editable, with their
  connectors attached, as one undo step. A picture without one
  is said to have none and changes nothing. An SVG always keeps its words as
  readable text, including any behind other shapes. A picture too large for the browser is made smaller, and says so. The
  dialog remembers the scale and background in this browser, never in the file. A PNG or
  SVG is named as a save names the drawing (Q3_plan.png beside
  Q3_plan.bento.html). Dropping a
  file on the window no longer opens it in place of the drawing. Scripts get
  `bento.exportPng()` and `bento.addPicture()`.
- **Scripting.** `window.bento` exposes the document, save, JSON in and out,
  `add`, `connect`, `describe` and `exportSvg`.
- **Turn shapes.** Drag the handle above a shape, with Shift for steps of
  15°, or press `.` and `,` (15°) and `>` and `<` (1°). A turned shape can
  still be resized.
- **Shape a connector.** Drag the small dots on a selected connector to add
  waypoints, drag a waypoint to move it, and double-click it to remove it. By
  keyboard: `E` goes to the next connector, `Shift+W` adds a waypoint, `W`
  picks one, the arrow keys move it and Delete removes it.
- **Build a flowchart without leaving the keyboard or the shape.** A
  selected or hovered shape shows an arrow outside each side. Press one, or
  `Ctrl`+arrow (`Cmd`+arrow on a Mac), and a copy of the shape appears 80 px
  that way, joined by a connector, selected and ready for its label; it is
  one undo step. Hovering an arrow outlines where the copy will go. A spot
  another shape is in is skipped, and a second copy in the same direction
  goes beside the first. Pull an arrow onto a shape to connect to it, or onto
  empty paper to put the copy there. `Alt`+arrow walks to the shape joined in
  that direction. Frames, free text, locked shapes and read-only drawings
  have no arrows; on a touch screen they are larger. On a turned shape each
  arrow adds its copy the way it points, joined from the side that faces it.
  When the copy would land off screen (often, on a phone) the view pans just
  far enough to show it and its open label, zoom unchanged. An Enter pressed
  on the copy's already open label no longer starts it with an empty line,
  and a tap on an arrow keeps that label open. With the canvas focused,
  `Alt`+Left/Right and `Ctrl`/`Cmd`+Left/Right never act as the browser's
  Back or Forward, even when nothing is selected.
- **Drag out to create, and choose what.** Pull a shape's arrow onto empty
  paper and let go: a small picker opens there with eight kinds, the shape's
  own kind first, then the kinds you chose last, then rectangle, decision,
  start or end, ellipse, sticky note and more. Hovering or moving to one
  outlines it at the drop point. Choose with a click, a tap, the arrow keys
  and Enter, or the digits 1 to 8: that shape is added there (its own kind at
  the source's size and look, another kind at its usual size), joined to the
  source, selected with its label open, as one undo step. Escape, Ctrl+Z or a
  press anywhere else cancels and adds nothing. A plain press on an arrow
  still adds a copy at once. The kinds you choose are remembered in this
  browser for every drawing, never in the file. On a phone the picker has
  44 px buttons in two rows and stays on screen, above the bottom bar.
- **Pinch to zoom** on a touch screen. Two fingers also pan. Handles are
  easier to catch with a finger.
- **Find on the canvas, and a minimap.** Ctrl+F (⌘F) while the canvas has
  focus, or Find in the More menu, searches the labels on every page, whatever
  their accents or case, and says "2 of 9". Enter and the arrow keys step
  through the matches in reading order, switching the page when one is on
  another; each is selected and brought into view at a zoom its words can be
  read at, and the others on the page have a ring. Escape returns to the
  canvas with the match still selected. Searching never edits the drawing.
  The minimap shows the whole page and where you are: Alt+Shift+M or its
  button in the zoom bar shows it at the bottom right (it starts hidden, and
  this browser remembers your choice); click or drag on it to go there,
  scroll over it to zoom. It follows the dark theme, and draws freehand
  strokes, pictures and shapes it does not know as light outlines.
- **Import from draw.io.** Opens `.drawio` and `.xml` files, and SVG and PNG
  exports that carry a copy of the diagram. Its pages are added to the drawing
  in one undo step: shapes, connectors still attached, labels, colours and
  corners. A list says what could not be brought in, such as pictures, links
  and shapes this app does not have. Nothing in the file is run or fetched.
- **Paste a Mermaid flowchart, get a diagram.** Text that starts with
  `flowchart` or `graph` is drawn instead of pasted as notes: every bracket
  shape becomes the nearest shape here, links keep their labels, arrows,
  dashes and weight, and subgraphs become frames around their members. It is
  laid out on the spot, on empty paper in view, as one undo step, with no
  network and no AI. "Import Mermaid…" in the menu does the same from a box.
  Labels stay plain text, and a list says what was left out, such as styles,
  clicks and lines it could not read.
- **Auto-layout.** `Shift+L`, or "Auto-layout" in the menu, lays out shapes
  joined by connectors, in layers that follow them: top to bottom or left to
  right, whichever way most of them already run, or the way you choose in the
  menu. With shapes selected it lays out those; with nothing selected, each
  diagram on the page that is not already in order, at its own corner, and a
  flow you laid out neatly by hand is left exactly as it is. A long chain of
  steps snakes into short lines instead of one row running off the screen,
  and the result is brought into view (zooming out if it must, never in).
  Nothing overlaps, shapes joined to nothing, frames and locked shapes stay
  where they are, and a frame grows to hold what was laid out inside it,
  unless it would grow over something that is not in it: then that diagram
  stays as it is and a message says why. One
  undo puts it all back. Pressed again it moves nothing, and pressed in the
  middle of a drag it puts the drag back first.
- **Mind maps that lay themselves out.** "New mind map" in the menu puts a
  central topic in view, ready to type. On a topic, Tab adds a child and
  Enter a sibling, each selected with its label open, so a whole map can be
  typed without the mouse; Shift+Tab goes to the parent, and the "+" beside
  a selected topic adds a child by pointer or finger. The map lays itself
  out as it grows: children in a column to the right, siblings stacked in the
  order they were made and centred on their parent, the root left where it
  is, and a topic widens to hold its words. Each new topic, with the layout
  it causes, is one undo step. Main branches take a colour each, and what
  grows from them shares it. Any shape can start a map ("Add a child topic"
  in the menu). Tab still walks the shapes everywhere else, a walk passes
  through a map without adding to it, and Delete removes only the topic
  selected. Auto-layout leaves a map as it is unless you select it.
- **Import from Excalidraw.** More ▸ Import from Excalidraw… opens a
  `.excalidraw` drawing as a new page, beside the open ones, or puts a
  `.excalidrawlib` library's items on the open page, side by side. Shapes
  copied in Excalidraw can be pasted straight in. Boxes, ellipses, diamonds,
  sticky notes, frames and free text keep their places, turns, colours and
  words; text bound to a shape or an arrow becomes its label; arrows stay
  attached to what they were bound to. Each import is one undo step. Pictures, freehand
  lines, embedded pages, groups and links are left out and listed; the
  hand-drawn font and lines are drawn in this app's own, which is said in
  passing. Nothing in the file is run or fetched.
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
- **Sizes, fill styles and a Sketch look.** The style bar sets a selection
  to S, M, L or XL (line and words together), fills it solid, semi-transparent,
  hatched or not at all, and draws its lines by hand with Sketch: the outline
  wanders a little, the same way every time, while the shape, its connectors
  and what a click hits stay exactly where they were. Each choice is one undo
  step, and also becomes the style of your next shapes; with a tool in hand
  and nothing selected, the bar sets only that. This browser remembers it.
  Hatching and Sketch are in the SVG export too. An older version keeps them
  and draws the shapes plain.
- **Connect shapes without a mouse, and hear how they connect.** Select a
  shape and press Shift+C: the shapes it could connect to are outlined, and a
  cursor sits on the nearest. Tab or the arrow keys move it, Enter connects
  (Shift+Enter the other way round) and selects the shape you connected to,
  so the next Shift+C carries on from there; Escape gives up. Each connector
  is one undo step, and a screen reader hears one sentence per key, such as
  "Connected Start to Validate cart". Press I to hear what a shape is
  connected to and from, or a connector's two ends and its label. The
  outline now also says what each shape is connected from.
- **Smarter connectors.** In a new drawing, elbow connectors go around the
  shapes in their way, and every connector meets a turned shape where it is
  drawn. Your own corners stay where you put them. Existing drawings keep
  their lines until you choose "Re-route the connectors", which is one undo
  step. Older versions open a drawing with the new rules read-only, and may
  draw its connectors differently.
- **A drawing from a newer version cannot replace the open one.** Replace from
  JSON now refuses it, with a reason. Opened as a file, it can be viewed.
- **A Format panel.** What is selected is styled in a panel at the window's
  edge, laid out like bento/slides' own: a line saying what is selected, then
  Arrange, Fill, Outline, Connector and Text, each folding away. Position,
  size and turn can be typed, or dragged by their labels; any colour can be
  picked, beside the named ones; a connector's route is one of three buttons.
  With nothing selected it holds the page's name, its background colour and
  snapping. Its width is dragged and kept, and its chevron shuts it. On a
  phone the Style button is unchanged. Choosing a kind's own colour or route
  stores nothing in the file.
- **The bar looks like the rest of the suite:** the bento/draw wordmark (it
  opens About), each tool's key letter in its corner, and the tool in hand
  marked as bento/slides marks it.
- **Smart guides.** A shape dragged close to another's edge or middle lands
  on it, with a guide drawn where they meet, even off the grid; dragged into
  a row it lands with equal gaps on both sides, or carries on the gap the row
  already has, and the gaps are marked. They line up the shapes' own outlines,
  whatever their line weight. Hold Alt to drop a shape exactly where it is.
- **Freehand ink: pen, highlighter, eraser and lasso.** Press `P` (or the
  Draw button) and draw. A pen's pressure sets the width; with a mouse or a
  finger, slower strokes are wider. Ends taper, and a tap leaves a dot. `M`
  is a wide, see-through highlighter. The bar at the side picks the colour
  and size. `X` is the eraser: drag across strokes to remove them, in one
  undo step; it never takes a shape. `Shift+V` is the lasso: draw around what
  you want selected. A stroke is selected by clicking on its line, moves and
  resizes like a shape, and is in the SVG export and the file's picture.
  Each stroke is one undo step. While a pen is in use, a finger pans instead
  of drawing. Connectors are never routed around ink. An older version shows
  a stroke as a rectangle and keeps it.
- **Pictures.** Paste a screenshot, drop image files on the canvas (they
  land where you drop them, side by side), or choose Shapes → Image…. PNG,
  JPEG, WebP and GIF are kept inside the file; an SVG is cleaned and kept as
  a PNG drawn from it, so nothing in it can run. A picture longer than
  2,048 px is made smaller, and you are told; one too large even then is
  refused. An animated GIF, PNG or WebP keeps moving: it is never
  re-encoded only to be smaller. The same picture added twice is kept once. Resizing keeps a
  picture's proportions, and Shift frees them, cropping it. Double-click to
  give it a caption. Pictures travel with a copy into another drawing, are
  in the SVG export, and are shown as empty frames in the still for file
  managers. A save leaves out pictures nothing uses. Dropping a draw.io file
  on the canvas imports it. Whatever is pasted (a picture, lines of text,
  copied items) lands under the pointer when it is over the canvas, and
  otherwise on the free spot in view nearest its middle, never on top of
  the drawing (and in the middle when the view has no room, never off
  screen). A picture's style bar offers its outline, not a fill, and
  text styles only once it has a caption.
- **Templates, inside the file.** More › Templates… opens a gallery of nine
  starting points with live previews: a flowchart, a swimlane process, an org
  chart, a retrospective, a kanban board, a user journey, a mind map, a system
  architecture and a database diagram. They are made by the app itself, so
  they work offline, and their words are in the language you have chosen. On
  an empty page a template goes on that page, which offers the gallery itself;
  anywhere else it gets a page of its own, named after it. Either way it is
  one undo step, the view moves to show it, and its connectors are glued. The
  arrow keys, a letter and Enter choose one without a mouse.
- **A new welcome drawing.** Its notes are a short tour of what is real today:
  sticky notes and templates, connectors that follow, saving into the file
  and its password, and getting around the paper and its pages. It is in your
  language.
- **A shape library.** Keep any selection as a reusable item (More › Add the
  selection to the library…, or Alt+Shift+L), with a name, and drop it into
  any drawing: click an item to put it on a free spot in view, or drag it
  onto the canvas. The copies come in selected, with their connectors still
  joined, as one undo step. Two shelves, one action apart: "This drawing"
  is saved in the file, so whoever has the file has its items; "My library"
  stays in this browser for every drawing you open here and is never written
  into a file. The panel (the Library button, More › Library, or Alt+L) has
  live thumbnails, a search, names you can edit, and a deleted item can be
  taken back. On a phone it is a sheet from the bottom. Items in a file are
  read with the same care as the drawing itself.
- **Workshop tools for retros and brainstorms.** Under More: a dot vote
  (Shift+D) gives everyone the same number of dots for a page; click a
  sticky note or any shape to add one of yours, Shift-click to take one
  back, and a badge shows each item's total; dragging or pinching over the
  board still moves the view and casts nothing. Ending the vote ranks the
  results; Clear votes is one undo step. Votes are saved in the drawing (one
  count per voter, under a random id this browser keeps) and appear in an
  SVG export only if you choose. A facilitator timer (Shift+T: 1, 3, 5 or 10
  minutes, or your own) counts down in a small pill, pauses, takes another
  minute, and ends with a soft chime and an announcement; it is not saved.
  Cluster by colour lays the selected sticky notes, or all of them, out in
  tidy grids side by side, one per colour, optionally in frames named after
  the colour, clear of other shapes (turned notes by what they cover), in
  one undo step. A vote changes only your own entry on a note: what other
  voters, or a newer version, wrote there is kept as it was. A copy of a voted
  note carries no votes. Older versions keep the votes and do not show them.
- **Not in this version.** No live collaboration, and no importer but
  draw.io's.
- **Not in this version.** No importer but draw.io's.
